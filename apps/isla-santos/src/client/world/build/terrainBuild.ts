/**
 * Terrain meshing for streamed cells and for the whole-island far terrain. Pure functions over
 * WorldData (no Three.js), run in the cell workers and in Node tests.
 *
 * Near cells: a regular grid per 256 m cell at 129 / 65 / 33 / 17 vertices per side (2 / 4 / 8 /
 * 16 m), positions local to the cell's north-west corner, plus a skirt along each edge — a
 * vertical strip hanging below the edge so that neighbouring cells at a different LOD (or the
 * far terrain) never show a crack between them. All cells of one LOD share one index buffer
 * (terrainIndex). Heights are the graded ground (WorldData.groundHeight); next to ground-level
 * road corridors the visual surface is tucked a few centimetres (more at coarse LODs) under the
 * road surface so that road meshes never z-fight or get covered. Physics uses the untouched
 * graded heights.
 *
 * Splat weights: the 8 terrain surface layers of TerrainModel.surfaceWeights, as two RGBA8
 * attributes (splatA = grass, dry grass, dirt, rock; splatB = cliff, sand, mud, urban), with a
 * gravel verge along rural roads and the rail bed.
 *
 * Tunnel portals: where the ground near a tunnel is lower than the tube's roof (the approach
 * cutting runs into the hill), the quads over the tube are left out of the near LODs (0–1) and
 * of the collider, which becomes a trimesh for that cell instead of a heightfield (Rapier's
 * heightfield cannot have holes); the tube's shell and the portal headwall close the gap.
 *
 * Far terrain: one mesh over the whole island at 32 m spacing (absolute coordinates), a little
 * below the true surface so near cells (whose skirts reach below it) always win where both
 * exist; the far material discards fragments inside cells that are drawn as near cells.
 */
import { SURFACE } from '../../../shared/world/gen/terrain';
import type { GradeInfo } from '../../../shared/world/gen/grading';
import type { WorldData } from '../../../shared/world/gen/world';
import { lodResolution, STREAM_CELL } from '../streaming/planner';
import { TUBE_H, tubeOuterHalf } from './roadBuild';

/** Metres the far terrain sits below the true surface (near-cell skirts reach below it). */
export const FAR_DROP = 2;

/** How far (m) the visual terrain is tucked under road surfaces, per LOD. */
const ROAD_TUCK = [0.06, 0.15, 0.35, 0.6];
/** Extra skirt depth (m) per LOD (coarser cells deviate more from the true surface). */
const SKIRT_EXTRA = [0.5, 1, 2.5, 5];

export interface TerrainCellData {
  lod: number;
  /** Grid vertices per side. */
  n: number;
  /** (n² + 4n) × 3, cell-local x/z, absolute y. */
  position: Float32Array;
  /** Unit normals, SNORM8. */
  normal: Int8Array;
  /** Splat weights, UNORM8 (grass, dry grass, dirt, rock) and (cliff, sand, mud, urban). */
  splatA: Uint8Array;
  splatB: Uint8Array;
  minY: number;
  maxY: number;
  /** Own index buffer when the cell has tunnel holes; null → the shared terrainIndex(n). */
  index: Uint16Array | null;
}

/** Terrain collider as a trimesh (cell-local x/z), used where a cell has tunnel holes. */
export interface TerrainTrimesh {
  vertices: Float32Array;
  indices: Uint32Array;
}

/** Static heightfield collider data in Rapier's layout (column-major: index = ix · n + iz). */
export interface HeightfieldData {
  /** Samples per side (spacing 256 / (n − 1)). */
  n: number;
  heights: Float32Array;
  minY: number;
  maxY: number;
}

/** Reusable per-worker scratch (avoid allocating per sample). */
export class TerrainScratch {
  gi: GradeInfo = { h: 0, edgeDist: Infinity, roadY: NaN, rail: false };
  w = new Float32Array(8);
  hv = new Float32Array(0);
  hg = new Float32Array(0);
  edge = new Float32Array(0);
  ensure(size: number): void {
    if (this.hv.length < size) {
      this.hv = new Float32Array(size);
      this.hg = new Float32Array(size);
      this.edge = new Float32Array(size);
    }
  }
}

/**
 * Build the terrain of cell (cx, cz) at `lod`, and optionally its 2 m physics collider
 * (sampled once when lod is 0): a heightfield, or a trimesh with holes at tunnel portals.
 */
export function buildTerrainCell(
  world: WorldData,
  cx: number,
  cz: number,
  lod: number,
  physics: boolean,
  scratch: TerrainScratch,
): { mesh: TerrainCellData | null; field: HeightfieldData | null; trimesh: TerrainTrimesh | null } {
  const x0 = cx * STREAM_CELL, z0 = cz * STREAM_CELL;
  let mesh: TerrainCellData | null = null;
  let field: HeightfieldData | null = null;
  let trimesh: TerrainTrimesh | null = null;
  if (lod >= 0) {
    const n = lodResolution(lod);
    const s = STREAM_CELL / (n - 1);
    const m = n + 2; // with a one-sample ring for normals
    scratch.ensure(m * m);
    const { hv, hg, edge } = scratch;
    const gi = scratch.gi;
    const tuck = ROAD_TUCK[lod]!;
    const reach = Math.max(1, s);
    for (let j = 0; j < m; j++) {
      const z = z0 + (j - 1) * s;
      for (let i = 0; i < m; i++) {
        const x = x0 + (i - 1) * s;
        world.grading.info(x, z, gi);
        const k = j * m + i;
        hg[k] = gi.h;
        let h = gi.h;
        if (gi.edgeDist <= reach && gi.roadY === gi.roadY) h = Math.min(h, gi.roadY - tuck);
        hv[k] = h;
        edge[k] = gi.rail ? -1 : gi.edgeDist;
      }
    }
    mesh = assembleTerrain(world, x0, z0, lod, n, s, hv, edge, scratch.w);
    if (lod <= HOLE_MAX_LOD) {
      const holes = tunnelHoles(world, x0, z0, n, s, hv, m, 1);
      if (holes) mesh.index = terrainIndex(n, holes);
    }
    if (physics && lod === 0) ({ field, trimesh } = terrainCollider(world, x0, z0, n, s, hg, m, 1));
  }
  if (physics && !field && !trimesh) {
    const n = lodResolution(0);
    const s = STREAM_CELL / (n - 1);
    scratch.ensure(n * n);
    const g = scratch.hg;
    for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) g[j * n + i] = world.groundHeight(x0 + i * s, z0 + j * s);
    ({ field, trimesh } = terrainCollider(world, x0, z0, n, s, g, n, 0));
  }
  return { mesh, field, trimesh };
}

/**
 * The collider for a 2 m height grid (h[(j + off) · stride + i + off], i along x, j along z):
 * Rapier heightfield (column-major) normally, a trimesh without the tunnel-hole quads otherwise.
 */
function terrainCollider(world: WorldData, x0: number, z0: number, n: number, s: number, h: Float32Array, stride: number, off: number): { field: HeightfieldData | null; trimesh: TerrainTrimesh | null } {
  const holes = tunnelHoles(world, x0, z0, n, s, h, stride, off);
  if (holes) {
    const vertices = new Float32Array(n * n * 3);
    for (let j = 0; j < n; j++) {
      for (let i = 0; i < n; i++) {
        const o = (j * n + i) * 3;
        vertices[o] = i * s;
        vertices[o + 1] = h[(j + off) * stride + i + off]!;
        vertices[o + 2] = j * s;
      }
    }
    const grid = terrainIndex(n, holes, false);
    return { field: null, trimesh: { vertices, indices: Uint32Array.from(grid) } };
  }
  const heights = new Float32Array(n * n);
  let lo = Infinity, hi = -Infinity;
  for (let i = 0; i < n; i++) {
    for (let j = 0; j < n; j++) {
      const v = h[(j + off) * stride + i + off]!;
      heights[i * n + j] = v;
      if (v < lo) lo = v;
      if (v > hi) hi = v;
    }
  }
  return { field: { n, heights, minY: lo, maxY: hi }, trimesh: null };
}

function assembleTerrain(
  world: WorldData,
  x0: number,
  z0: number,
  lod: number,
  n: number,
  s: number,
  hv: Float32Array,
  edge: Float32Array,
  w: Float32Array,
): TerrainCellData {
  const m = n + 2;
  const count = n * n + 4 * n;
  const position = new Float32Array(count * 3);
  const normal = new Int8Array(count * 3);
  const splatA = new Uint8Array(count * 4);
  const splatB = new Uint8Array(count * 4);
  const terrain = world.terrain;
  let minY = Infinity, maxY = -Infinity;
  for (let j = 0; j < n; j++) {
    for (let i = 0; i < n; i++) {
      const k = (j + 1) * m + (i + 1);
      const h = hv[k]!;
      const v = j * n + i;
      position[v * 3] = i * s;
      position[v * 3 + 1] = h;
      position[v * 3 + 2] = j * s;
      if (h < minY) minY = h;
      if (h > maxY) maxY = h;
      const nx = hv[k - 1]! - hv[k + 1]!, ny = 2 * s, nz = hv[k - m]! - hv[k + m]!;
      const inv = 1 / Math.sqrt(nx * nx + ny * ny + nz * nz);
      normal[v * 3] = Math.round(nx * inv * 127);
      normal[v * 3 + 1] = Math.round(ny * inv * 127);
      normal[v * 3 + 2] = Math.round(nz * inv * 127);
      const x = x0 + i * s, z = z0 + j * s;
      terrain.surfaceWeights(x, z, h, ny * inv, w);
      verge(w, edge[k]!);
      packSplat(w, splatA, splatB, v);
    }
  }
  // Skirts: north (j = 0), south (j = n − 1), west (i = 0), east (i = n − 1).
  for (let e = 0; e < 4; e++) {
    let lo = Infinity, hi = -Infinity;
    for (let t = 0; t < n; t++) {
      const v = edgeVertex(e, t, n);
      const y = position[v * 3 + 1]!;
      if (y < lo) lo = y;
      if (y > hi) hi = y;
    }
    const depth = 1.5 + FAR_DROP + SKIRT_EXTRA[lod]! + 0.12 * (hi - lo);
    for (let t = 0; t < n; t++) {
      const v = edgeVertex(e, t, n);
      const sv = n * n + e * n + t;
      position[sv * 3] = position[v * 3]!;
      const y = position[v * 3 + 1]! - depth;
      position[sv * 3 + 1] = y;
      position[sv * 3 + 2] = position[v * 3 + 2]!;
      if (y < minY) minY = y;
      normal[sv * 3] = normal[v * 3]!;
      normal[sv * 3 + 1] = normal[v * 3 + 1]!;
      normal[sv * 3 + 2] = normal[v * 3 + 2]!;
      for (let c = 0; c < 4; c++) {
        splatA[sv * 4 + c] = splatA[v * 4 + c]!;
        splatB[sv * 4 + c] = splatB[v * 4 + c]!;
      }
    }
  }
  return { lod, n, position, normal, splatA, splatB, minY, maxY, index: null };
}

/** Grid vertex index of the t-th vertex along edge e (0 north, 1 south, 2 west, 3 east). */
function edgeVertex(e: number, t: number, n: number): number {
  switch (e) {
    case 0:
      return t;
    case 1:
      return (n - 1) * n + t;
    case 2:
      return t * n;
    default:
      return t * n + (n - 1);
  }
}

/** Gravel/dirt verge beside rural roads and on the rail bed (edge < 0 marks the rail bed). */
function verge(w: Float32Array, edgeDist: number): void {
  let t: number;
  if (edgeDist === -1) t = 0.9;
  else {
    if (edgeDist > 3 || w[SURFACE.Urban]! > 0.5) return;
    t = 0.55 * (1 - Math.max(0, edgeDist) / 3);
  }
  for (let c = 0; c < 8; c++) w[c] = w[c]! * (1 - t);
  w[SURFACE.Dirt] = w[SURFACE.Dirt]! + t;
}

function packSplat(w: Float32Array, a: Uint8Array, b: Uint8Array, v: number): void {
  for (let c = 0; c < 4; c++) {
    a[v * 4 + c] = Math.round(Math.min(1, Math.max(0, w[c]!)) * 255);
    b[v * 4 + c] = Math.round(Math.min(1, Math.max(0, w[c + 4]!)) * 255);
  }
}

/**
 * Index buffer shared by every cell of a LOD: the grid (diagonals alternate in a checkerboard so
 * slopes do not all lean one way) and the four skirts, all counter-clockwise seen from outside.
 */
/**
 * Grid (+ skirt) triangles for an n × n cell, quads in checkerboard diagonals. `holes` (one flag
 * per quad, j · (n − 1) + i) leaves quads out; `skirts` false gives the bare grid (colliders).
 */
export function terrainIndex(n: number, holes: Uint8Array | null = null, skirts = true): Uint16Array {
  let holeCount = 0;
  if (holes) for (let q = 0; q < holes.length; q++) holeCount += holes[q]!;
  const quads = (n - 1) * (n - 1) - holeCount + (skirts ? 4 * (n - 1) : 0);
  const out = new Uint16Array(quads * 6);
  let o = 0;
  const tri = (a: number, b: number, c: number) => {
    out[o++] = a;
    out[o++] = b;
    out[o++] = c;
  };
  for (let j = 0; j < n - 1; j++) {
    for (let i = 0; i < n - 1; i++) {
      if (holes && holes[j * (n - 1) + i]) continue;
      const a = j * n + i, b = (j + 1) * n + i, c = b + 1, d = a + 1;
      if ((i + j) & 1) {
        tri(a, b, d);
        tri(b, c, d);
      } else {
        tri(a, b, c);
        tri(a, c, d);
      }
    }
  }
  if (!skirts) return out;
  const base = n * n;
  for (let e = 0; e < 4; e++) {
    for (let t = 0; t < n - 1; t++) {
      const T0 = edgeVertex(e, t, n), T1 = edgeVertex(e, t + 1, n);
      const B0 = base + e * n + t, B1 = B0 + 1;
      if (e === 0 || e === 3) {
        tri(T0, T1, B0);
        tri(T1, B1, B0);
      } else {
        tri(T0, B0, T1);
        tri(T1, B0, B1);
      }
    }
  }
  return out;
}

// ---------------------------------------------------------------------------------------------
// Tunnel portals
// ---------------------------------------------------------------------------------------------

/** Ground closer than this (m) above a tube's roof is cut away; quads within this of a portal stay. */
const HOLE_ROOF_CLEARANCE = 1;
const HOLE_PORTAL_MARGIN = 0.6;
/** Visual LODs that get holes (coarser cells keep the hillside closed over far portals). */
export const HOLE_MAX_LOD = 1;

interface TunnelRun {
  pts: Float64Array;
  /** Half-width of the tube's outer footprint less a margin: quad centres inside it are cut. */
  reach: number;
  x0: number;
  z0: number;
  x1: number;
  z1: number;
}

const tunnelRuns = new WeakMap<WorldData, TunnelRun[]>();

function tunnelsOf(world: WorldData): TunnelRun[] {
  let list = tunnelRuns.get(world);
  if (list) return list;
  list = [];
  for (const e of world.roads.edges) {
    if (e.structure !== 'tunnel') continue;
    const reach = tubeOuterHalf(e.corridorHalf) - 0.5;
    let x0 = Infinity, z0 = Infinity, x1 = -Infinity, z1 = -Infinity;
    for (let i = 0; i < e.pts.length; i += 3) {
      x0 = Math.min(x0, e.pts[i]!);
      x1 = Math.max(x1, e.pts[i]!);
      z0 = Math.min(z0, e.pts[i + 2]!);
      z1 = Math.max(z1, e.pts[i + 2]!);
    }
    list.push({ pts: e.pts, reach, x0: x0 - reach, z0: z0 - reach, x1: x1 + reach, z1: z1 + reach });
  }
  tunnelRuns.set(world, list);
  return list;
}

/**
 * Quads of a cell's n × n grid (spacing s; heights h[(j + off) · stride + i + off]) that would
 * block a tunnel: the quad centre lies inside a tube's outer footprint, projects onto the tunnel
 * between its portals (not onto the approach road in front of them), and the ground there is
 * lower than the tube's roof plus a clearance. Returns one flag per quad (index j · (n − 1) + i)
 * or null when the cell has none — then the heightfield / shared index are used as usual.
 */
export function tunnelHoles(world: WorldData, x0: number, z0: number, n: number, s: number, h: Float32Array, stride: number, off: number): Uint8Array | null {
  const size = STREAM_CELL;
  let holes: Uint8Array | null = null;
  for (const t of tunnelsOf(world)) {
    if (t.x1 < x0 || t.x0 > x0 + size || t.z1 < z0 || t.z0 > z0 + size) continue;
    const p = t.pts;
    const last = p.length / 3 - 2;
    for (let k = 0; k <= last; k++) {
      const ax = p[k * 3]!, ay = p[k * 3 + 1]!, az = p[k * 3 + 2]!;
      const bx = p[k * 3 + 3]!, by = p[k * 3 + 4]!, bz = p[k * 3 + 5]!;
      const dx = bx - ax, dz = bz - az;
      const len2 = dx * dx + dz * dz;
      if (len2 < 1e-6) continue;
      const len = Math.sqrt(len2);
      const i0 = Math.max(0, Math.floor((Math.min(ax, bx) - t.reach - x0) / s - 0.5));
      const i1 = Math.min(n - 2, Math.ceil((Math.max(ax, bx) + t.reach - x0) / s - 0.5));
      const j0 = Math.max(0, Math.floor((Math.min(az, bz) - t.reach - z0) / s - 0.5));
      const j1 = Math.min(n - 2, Math.ceil((Math.max(az, bz) + t.reach - z0) / s - 0.5));
      for (let j = j0; j <= j1; j++) {
        const cz = z0 + (j + 0.5) * s;
        for (let i = i0; i <= i1; i++) {
          const q = j * (n - 1) + i;
          if (holes && holes[q]) continue;
          const cx = x0 + (i + 0.5) * s;
          let u = ((cx - ax) * dx + (cz - az) * dz) / len2;
          // Not past the portals: the approach road's own ground stays.
          if (k === 0 && u * len < HOLE_PORTAL_MARGIN) continue;
          if (k === last && (1 - u) * len < HOLE_PORTAL_MARGIN) continue;
          u = Math.min(1, Math.max(0, u));
          const px = ax + dx * u - cx, pz = az + dz * u - cz;
          if (px * px + pz * pz > t.reach * t.reach) continue;
          const floor = ay + (by - ay) * u;
          const r0 = (j + off) * stride + i + off, r1 = r0 + stride;
          const h00 = h[r0]!, h10 = h[r0 + 1]!, h01 = h[r1]!, h11 = h[r1 + 1]!;
          const lo = Math.min(h00, h10, h01, h11), hi = Math.max(h00, h10, h01, h11);
          if (lo >= floor + TUBE_H + 1 + HOLE_ROOF_CLEARANCE || hi <= floor - 3) continue;
          holes ??= new Uint8Array((n - 1) * (n - 1));
          holes[q] = 1;
        }
      }
    }
  }
  return holes;
}

// ---------------------------------------------------------------------------------------------
// Far terrain
// ---------------------------------------------------------------------------------------------

/** The far terrain grid: aligned to the 256 m cells, covering the terrain model's bounds. */
export const FAR_GRID = { spacing: 32, x0: -8192, z0: -8960, nx: 513, nz: 545 } as const;

export interface FarTerrainData {
  position: Float32Array;
  normal: Int8Array;
  splatA: Uint8Array;
  splatB: Uint8Array;
  index: Uint32Array;
  minY: number;
  maxY: number;
}

/** Whole-island terrain at 32 m (absolute coordinates); deep-sea quads are left out. */
export function buildFarTerrain(world: WorldData): FarTerrainData {
  const { spacing: s, x0, z0, nx, nz } = FAR_GRID;
  const count = nx * nz;
  const h = new Float32Array(count);
  for (let j = 0; j < nz; j++) for (let i = 0; i < nx; i++) h[j * nx + i] = world.groundHeight(x0 + i * s, z0 + j * s) - FAR_DROP;
  const position = new Float32Array(count * 3);
  const normal = new Int8Array(count * 3);
  const splatA = new Uint8Array(count * 4);
  const splatB = new Uint8Array(count * 4);
  const w = new Float32Array(8);
  let minY = Infinity, maxY = -Infinity;
  for (let j = 0; j < nz; j++) {
    for (let i = 0; i < nx; i++) {
      const v = j * nx + i;
      const y = h[v]!;
      position[v * 3] = x0 + i * s;
      position[v * 3 + 1] = y;
      position[v * 3 + 2] = z0 + j * s;
      if (y < minY) minY = y;
      if (y > maxY) maxY = y;
      const l = h[j * nx + Math.max(0, i - 1)]!, r = h[j * nx + Math.min(nx - 1, i + 1)]!;
      const u = h[Math.max(0, j - 1) * nx + i]!, d = h[Math.min(nz - 1, j + 1) * nx + i]!;
      const ex = l - r, ey = 2 * s, ez = u - d;
      const inv = 1 / Math.sqrt(ex * ex + ey * ey + ez * ez);
      normal[v * 3] = Math.round(ex * inv * 127);
      normal[v * 3 + 1] = Math.round(ey * inv * 127);
      normal[v * 3 + 2] = Math.round(ez * inv * 127);
      world.terrain.surfaceWeights(x0 + i * s, z0 + j * s, y + FAR_DROP, ey * inv, w);
      packSplat(w, splatA, splatB, v);
    }
  }
  const idx: number[] = [];
  const DEEP = -24;
  for (let j = 0; j < nz - 1; j++) {
    for (let i = 0; i < nx - 1; i++) {
      const a = j * nx + i, b = (j + 1) * nx + i, c = b + 1, d = a + 1;
      if (h[a]! < DEEP && h[b]! < DEEP && h[c]! < DEEP && h[d]! < DEEP) continue;
      if ((i + j) & 1) idx.push(a, b, d, b, c, d);
      else idx.push(a, b, c, a, c, d);
    }
  }
  return { position, normal, splatA, splatB, index: Uint32Array.from(idx), minY, maxY };
}

// ---------------------------------------------------------------------------------------------
// Far overlay: roads, sidewalks, paved areas and the railway painted into a texture so the far
// terrain shows the street grid (near cells draw real road meshes instead).
// ---------------------------------------------------------------------------------------------

/** Overlay raster: 8 m texels over the far grid's extent. */
export const OVERLAY = { texel: 8, x0: -8192, z0: -8960, w: 2048, h: 2176 } as const;

/**
 * RGBA8: R = asphalt coverage (carriageways, runways), G = concrete (sidewalks, aprons),
 * B = rail ballast, A = 255. Coverage is anti-aliased by distance to the segment.
 */
export function buildFarOverlay(world: WorldData): Uint8Array {
  const { texel, x0, z0, w: W, h: H } = OVERLAY;
  const out = new Uint8Array(W * H * 4);
  for (let i = 3; i < out.length; i += 4) out[i] = 255;
  const stamp = (ax: number, az: number, bx: number, bz: number, half: number, ch: number, soft: number) => {
    const minX = Math.max(0, Math.floor((Math.min(ax, bx) - half - x0) / texel) - 1);
    const maxX = Math.min(W - 1, Math.ceil((Math.max(ax, bx) + half - x0) / texel) + 1);
    const minZ = Math.max(0, Math.floor((Math.min(az, bz) - half - z0) / texel) - 1);
    const maxZ = Math.min(H - 1, Math.ceil((Math.max(az, bz) + half - z0) / texel) + 1);
    const dx = bx - ax, dz = bz - az;
    const l2 = dx * dx + dz * dz;
    for (let pz = minZ; pz <= maxZ; pz++) {
      const z = z0 + (pz + 0.5) * texel;
      for (let px = minX; px <= maxX; px++) {
        const x = x0 + (px + 0.5) * texel;
        let t = l2 > 0 ? ((x - ax) * dx + (z - az) * dz) / l2 : 0;
        t = t < 0 ? 0 : t > 1 ? 1 : t;
        const d = Math.hypot(ax + dx * t - x, az + dz * t - z);
        const cov = Math.min(1, Math.max(0, (half - d) / soft + 0.5));
        if (cov <= 0) continue;
        const o = (pz * W + px) * 4 + ch;
        const v = Math.round(cov * 255);
        if (v > out[o]!) out[o] = v;
      }
    }
  };
  for (const e of world.roads.edges) {
    if (e.structure === 'tunnel') continue;
    const p = e.pts;
    for (let i = 0; i + 5 < p.length; i += 3) {
      // Narrow streets would vanish below a texel: keep at least ~0.7 texel of width.
      stamp(p[i]!, p[i + 2]!, p[i + 3]!, p[i + 5]!, Math.max(e.halfWidth, texel * 0.36), 0, texel);
      if (e.corridorHalf > e.halfWidth + 0.5) stamp(p[i]!, p[i + 2]!, p[i + 3]!, p[i + 5]!, e.corridorHalf, 1, texel);
    }
  }
  for (const r of world.roads.rails) {
    const p = r.pts;
    for (let i = 0; i + 5 < p.length; i += 3) {
      if (r.structure[i / 3] === 3) continue;
      stamp(p[i]!, p[i + 2]!, p[i + 3]!, p[i + 5]!, 3.2, 2, texel);
    }
  }
  if (world.city) {
    for (const pv of world.city.pavements) {
      if (pv.kind === 'yard') continue;
      fillPoly(out, pv.poly, pv.kind === 'apron' || pv.kind === 'quay' ? 1 : 0);
    }
  }
  return out;
}

function fillPoly(out: Uint8Array, poly: ReadonlyArray<readonly [number, number]>, ch: number): void {
  const { texel, x0, z0, w: W, h: H } = OVERLAY;
  let minZ = Infinity, maxZ = -Infinity;
  for (const p of poly) {
    minZ = Math.min(minZ, p[1]);
    maxZ = Math.max(maxZ, p[1]);
  }
  const pz0 = Math.max(0, Math.floor((minZ - z0) / texel)), pz1 = Math.min(H - 1, Math.ceil((maxZ - z0) / texel));
  const xs: number[] = [];
  for (let pz = pz0; pz <= pz1; pz++) {
    const z = z0 + (pz + 0.5) * texel;
    xs.length = 0;
    for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
      const a = poly[i]!, b = poly[j]!;
      if (a[1] > z !== b[1] > z) xs.push(a[0] + ((z - a[1]) / (b[1] - a[1])) * (b[0] - a[0]));
    }
    xs.sort((a, b) => a - b);
    for (let k = 0; k + 1 < xs.length; k += 2) {
      const px0 = Math.max(0, Math.ceil((xs[k]! - x0) / texel - 0.5)), px1 = Math.min(W - 1, Math.floor((xs[k + 1]! - x0) / texel - 0.5));
      for (let px = px0; px <= px1; px++) out[(pz * W + px) * 4 + ch] = 255;
    }
  }
}
