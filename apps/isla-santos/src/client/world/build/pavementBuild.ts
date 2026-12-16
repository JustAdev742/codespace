/**
 * Airport and port pavements (CityPlan.pavements: runways, taxiways, aprons, quays, yards) for
 * one cell: each polygon is clipped to the cell, ear-clipped and laid flat at its surface height
 * (the generator grades the ground under it to that height). They share the road material:
 * runways and taxiways get their markings from the same lane attributes roads use (u across,
 * s along the pavement's long axis; MARK.Runway / MARK.Taxiway), aprons, quays and yards are
 * concrete (MARK.Concrete). Up to ROAD_MAX_LOD; coarser cells and the far terrain paint them
 * from the overlay raster.
 *
 * The same triangles go into the cell's walkable-surface trimesh, so a yard that reaches past
 * the graded ground (over the harbour) is solid where it is drawn.
 */
import type { Pavement } from '../../../shared/world/gen/cityTypes';
import type { WorldCell, WorldData } from '../../../shared/world/gen/world';
import { MeshBuilder, type MeshData } from './meshBuilder';
import { MARK, ROAD_MAX_LOD } from './roadBuild';

/** Height of the pavement surface above its graded ground (m); the road material's polygon offset does the rest. */
const LIFT = 0.03;

export interface PavementBuildResult {
  mesh: MeshData | null;
  /** Cell-local triangles for the walkable-surface trimesh. */
  phys: { vertices: Float32Array; indices: Uint32Array } | null;
}

type P2 = [number, number];

/** Long axis frame of a pavement: start point, unit axis, half-width across, length along. */
interface Frame {
  ox: number;
  oz: number;
  ax: number;
  az: number;
  cu: number;
  halfWidth: number;
  length: number;
}

function frameOf(poly: readonly (readonly [number, number])[]): Frame {
  let best = 0, ax = 1, az = 0;
  for (let i = 0; i < poly.length; i++) {
    const a = poly[i]!, b = poly[(i + 1) % poly.length]!;
    const l = Math.hypot(b[0] - a[0], b[1] - a[1]);
    if (l > best) {
      best = l;
      ax = (b[0] - a[0]) / l;
      az = (b[1] - a[1]) / l;
    }
  }
  // Extents along the axis (s) and across it (u = right of the axis).
  let s0 = Infinity, s1 = -Infinity, u0 = Infinity, u1 = -Infinity;
  for (const p of poly) {
    const s = p[0] * ax + p[1] * az;
    const u = -p[0] * az + p[1] * ax;
    s0 = Math.min(s0, s);
    s1 = Math.max(s1, s);
    u0 = Math.min(u0, u);
    u1 = Math.max(u1, u);
  }
  return { ox: ax * s0, oz: az * s0, ax, az, cu: (u0 + u1) / 2, halfWidth: (u1 - u0) / 2, length: s1 - s0 };
}

/** Sutherland–Hodgman clip of a polygon to an axis-aligned rectangle. */
export function clipToRect(poly: readonly (readonly [number, number])[], x0: number, z0: number, x1: number, z1: number): P2[] {
  let out: P2[] = poly.map((p) => [p[0], p[1]]);
  const planes: Array<[number, number, number]> = [
    [1, 0, x0], // x >= x0
    [-1, 0, -x1], // x <= x1
    [0, 1, z0],
    [0, -1, -z1],
  ];
  for (const [nx, nz, d] of planes) {
    if (out.length === 0) break;
    const input = out;
    out = [];
    for (let i = 0; i < input.length; i++) {
      const a = input[i]!, b = input[(i + 1) % input.length]!;
      const da = a[0] * nx + a[1] * nz - d, db = b[0] * nx + b[1] * nz - d;
      if (da >= 0) out.push(a);
      if (da >= 0 !== db >= 0) {
        const t = da / (da - db);
        out.push([a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t]);
      }
    }
  }
  return out;
}

/** Ear clipping of a simple polygon (either winding); returns index triples. */
export function earClip(poly: readonly P2[]): number[] {
  const n = poly.length;
  if (n < 3) return [];
  let area = 0;
  for (let i = 0; i < n; i++) {
    const a = poly[i]!, b = poly[(i + 1) % n]!;
    area += a[0] * b[1] - b[0] * a[1];
  }
  const sign = area >= 0 ? 1 : -1;
  const idx = Array.from({ length: n }, (_, i) => i);
  const out: number[] = [];
  const cross = (a: P2, b: P2, c: P2) => ((b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0])) * sign;
  let guard = 0;
  while (idx.length > 3 && guard++ < n * n) {
    let clipped = false;
    for (let k = 0; k < idx.length; k++) {
      const ia = idx[(k + idx.length - 1) % idx.length]!, ib = idx[k]!, ic = idx[(k + 1) % idx.length]!;
      const a = poly[ia]!, b = poly[ib]!, c = poly[ic]!;
      if (cross(a, b, c) <= 1e-9) continue;
      let inside = false;
      for (const j of idx) {
        if (j === ia || j === ib || j === ic) continue;
        const p = poly[j]!;
        if (cross(a, b, p) >= 0 && cross(b, c, p) >= 0 && cross(c, a, p) >= 0) {
          inside = true;
          break;
        }
      }
      if (inside) continue;
      out.push(ia, ib, ic);
      idx.splice(k, 1);
      clipped = true;
      break;
    }
    if (!clipped) break; // degenerate remainder (collinear points from clipping)
  }
  if (idx.length === 3) out.push(idx[0]!, idx[1]!, idx[2]!);
  return out;
}

function flags(p: Pavement): number {
  switch (p.kind) {
    case 'runway':
      return MARK.Runway;
    case 'taxiway':
      return MARK.Taxiway;
    case 'yard':
      return 0; // asphalt, no markings
    default:
      return MARK.Concrete;
  }
}

export function buildPavements(world: WorldData, cell: WorldCell, lod: number, physics: boolean): PavementBuildResult {
  const list = world.city?.pavements ?? [];
  const visual = lod >= 0 && lod <= ROAD_MAX_LOD;
  if (!list.length || (!visual && !physics)) return { mesh: null, phys: null };
  const B = visual ? new MeshBuilder({ normal: 3, lane: 2, mark: 4, mark2: 4 }, 64) : null;
  const pv: number[] = [];
  const pi: number[] = [];
  for (const p of list) {
    const poly = clipToRect(p.poly, cell.x0, cell.z0, cell.x1, cell.z1);
    if (poly.length < 3) continue;
    const tris = earClip(poly);
    if (!tris.length) continue;
    const y = p.y + LIFT;
    if (B) {
      const f = frameOf(p.poly);
      const sN = B.slot('normal'), sL = B.slot('lane'), sM = B.slot('mark'), sM2 = B.slot('mark2');
      const base = B.vertexCount;
      const fl = flags(p);
      for (const q of poly) {
        const v = B.v(q[0] - cell.x0, y, q[1] - cell.z0);
        const rx = q[0] - f.ox, rz = q[1] - f.oz;
        B.set(sN, v, 0, 1, 0);
        B.set(sL, v, -rx * f.az + rz * f.ax - f.cu, rx * f.ax + rz * f.az);
        B.set(sM, v, 0, f.halfWidth, 0, fl);
        B.set(sM2, v, f.length, 0, -1, -1);
      }
      for (let t = 0; t < tris.length; t += 3) upTri(B, poly, base, tris[t]!, tris[t + 1]!, tris[t + 2]!);
    }
    if (physics) {
      const base = pv.length / 3;
      for (const q of poly) pv.push(q[0] - cell.x0, p.y, q[1] - cell.z0);
      for (let t = 0; t < tris.length; t += 3) pi.push(base + tris[t]!, base + tris[t + 1]!, base + tris[t + 2]!);
    }
  }
  return {
    mesh: B && B.vertexCount ? B.finish() : null,
    phys: pi.length ? { vertices: Float32Array.from(pv), indices: Uint32Array.from(pi) } : null,
  };
}

/** Triangle facing +y (counter-clockwise seen from above, where +z points down the screen). */
function upTri(B: MeshBuilder, poly: readonly P2[], base: number, a: number, b: number, c: number): void {
  const pa = poly[a]!, pb = poly[b]!, pc = poly[c]!;
  const ny = (pb[1] - pa[1]) * (pc[0] - pa[0]) - (pb[0] - pa[0]) * (pc[1] - pa[1]);
  if (ny >= 0) B.tri(base + a, base + b, base + c);
  else B.tri(base + a, base + c, base + b);
}
