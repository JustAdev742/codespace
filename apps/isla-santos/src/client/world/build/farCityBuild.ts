/**
 * The far city: the buildings of one 1024 m chunk of the island as one small record per
 * building part, drawn as instanced boxes (materials/facadeFar.ts) wherever the streamed cells
 * do not draw the buildings themselves — so every district keeps its rooftops and its skyline
 * out to the horizon for a few megabytes in all.
 *
 * Every part of an ordinary building is a rectangle in plan (measured: 72,847 of the island's
 * 72,855 parts), so a part is a box: centre, axis, half sizes, bottom and top. The record also
 * carries what the facade material needs to paint the same walls as the near mesh
 * (buildingBuild.ts): style, seed, floor heights, the window bays and ground floor units of
 * its two wall lengths, what each wall looks out on, and the wall and roof colours. The far
 * material rebuilds the per-vertex wall data from it; farBoxFaces() below is the same
 * arithmetic in TypeScript, and the unit tests compare it with the near mesh wall by wall.
 *
 * The few buildings that are not boxes (domes, the stadium bowl) come as plain meshes, built by
 * the near builder at its coarsest level.
 *
 * Per instance (64 bytes):
 *
 *   a  float ×4   centre x, centre z (relative to the chunk), bottom y, top y
 *   b  float ×4   unit axis A (x, z), half size along A, half size across it
 *   c  float ×4   ground line y, ground floor height, upper floor height, seed
 *   d  byte ×4    style, bays of the walls along A, bays of the walls across, what the four
 *                 walls look out on (two bits each, FACING.*)
 *   e  byte ×4    ground floor use + 16 · class of the sides, units of a street wall along A,
 *                 units of a street wall across, class of the top + 16 · stands on the ground
 *   f  byte ×4    wall colour (sRGB of colour / 1.1), column of the owner cell in the mask
 *   g  byte ×4    roof colour (same coding), row of the owner cell in the mask
 *
 * Walls are numbered round the ring: 0 looks along −C, 1 along +A, 2 along +C, 3 along −A,
 * where C = (−A.z, A.x). A building belongs to the streaming cell that holds the centroid of
 * its footprint — the cell whose mesh draws it — and that cell's texel in the streamer's mask
 * tells the far material when to leave the building out.
 *
 * Plain typed arrays, no Three.js: runs in the cell workers and in Node.
 */
import type { BuildingPart, BuildingPlan, Lot } from '../../../shared/world/gen/cityTypes';
import type { WorldData } from '../../../shared/world/gen/world';
import { STREAM_CELL } from '../streaming/planner';
import { buildBuildingList, buildingLook, ccw, lotsById, wallFacing, wallLayout, type BuildingLook } from './buildingBuild';
import { CLS, FACING } from './facadeStyles';
import { meshBuffers, type MeshData } from './meshBuilder';
import { FAR_GRID } from './terrainBuild';

/** Cells along one side of a far chunk, and its size (m). */
export const FAR_CHUNK_CELLS = 4;
export const FAR_CHUNK = FAR_CHUNK_CELLS * STREAM_CELL;

/** Cell index of the mask's first texel (the same origin as the streamer's CELL_RANGE). */
export const FAR_ORIGIN = { cx: Math.floor(FAR_GRID.x0 / STREAM_CELL), cz: Math.floor(FAR_GRID.z0 / STREAM_CELL) };
/** Chunks along x and z that cover the island's cells. */
export const FAR_CHUNKS = {
  nx: Math.ceil(Math.floor(((FAR_GRID.nx - 1) * FAR_GRID.spacing) / STREAM_CELL) / FAR_CHUNK_CELLS),
  nz: Math.ceil(Math.floor(((FAR_GRID.nz - 1) * FAR_GRID.spacing) / STREAM_CELL) / FAR_CHUNK_CELLS),
};

/** Colours are stored as sRGB bytes of colour / TINT_RANGE, so tints a little above 1 survive. */
export const TINT_RANGE = 1.1;

/**
 * How far (m) the walls of a part standing on the ground reach below its lowest ground point.
 * Beyond the streamed cells the ground is the far terrain, coarser than the graded ground the
 * buildings stand on, so on a slope a box that stopped at the ground could hover over it.
 */
export const FAR_SKIRT = 3;

/** A building that is not made of boxes, as a plain mesh (positions relative to the chunk). */
export interface FarExtra {
  /** The cell that owns the building. */
  cx: number;
  cz: number;
  mesh: MeshData;
}

export interface FarChunkData {
  kx: number;
  kz: number;
  /** World position of the chunk's corner; instance and mesh positions are relative to it. */
  x0: number;
  z0: number;
  /** Instances (building parts). */
  count: number;
  a: Float32Array;
  b: Float32Array;
  c: Float32Array;
  d: Uint8Array;
  e: Uint8Array;
  f: Uint8Array;
  g: Uint8Array;
  /** Vertical extent of the instances, and how far they reach beyond the chunk's square (m). */
  minY: number;
  maxY: number;
  overhang: number;
  extras: FarExtra[];
  /** Buildings in the chunk. */
  buildings: number;
  ms: number;
}

/** World x of the west edge of chunk column kx (and the same for z). */
export function farChunkOrigin(kx: number, kz: number): { x0: number; z0: number } {
  return { x0: (FAR_ORIGIN.cx + kx * FAR_CHUNK_CELLS) * STREAM_CELL, z0: (FAR_ORIGIN.cz + kz * FAR_CHUNK_CELLS) * STREAM_CELL };
}

function now(): number {
  return typeof performance !== 'undefined' ? performance.now() : Date.now();
}

type P2 = readonly [number, number];

/** A rectangle's frame: centre, unit axis A along its first side, half sizes along A and across. */
interface Frame {
  ox: number;
  oz: number;
  ax: number;
  az: number;
  ha: number;
  hc: number;
}

/** The frame of a counter-clockwise ring when it is a rectangle (to 5 % of its sides), else null. */
function frameOf(fp: readonly P2[]): Frame | null {
  if (fp.length !== 4) return null;
  const [p0, p1, p2, p3] = fp as [P2, P2, P2, P2];
  const e0x = p1[0] - p0[0], e0z = p1[1] - p0[1], e1x = p2[0] - p1[0], e1z = p2[1] - p1[1];
  const a = Math.hypot(e0x, e0z), c = Math.hypot(e1x, e1z);
  if (a < 0.05 || c < 0.05 || Math.abs(e0x * e1x + e0z * e1z) > 0.05 * a * c) return null;
  // The fourth corner must close the rectangle.
  const qx = p0[0] + e1x, qz = p0[1] + e1z;
  if (Math.hypot(qx - p3[0], qz - p3[1]) > 0.05 * Math.max(a, c)) return null;
  return { ox: (p0[0] + p1[0] + p2[0] + p3[0]) / 4, oz: (p0[1] + p1[1] + p2[1] + p3[1]) / 4, ax: e0x / a, az: e0z / a, ha: a / 2, hc: c / 2 };
}

function usable(p: BuildingPart): boolean {
  return p.footprint.length >= 3 && p.y1 - p.y0 >= 0.3;
}

/** How far a far box rises above the eaves so that it keeps the bulk of the real roof (m). */
function roofLift(part: BuildingPart, F: Frame, L: BuildingLook): number {
  const short = Math.min(F.ha, F.hc), long = Math.max(F.ha, F.hc);
  switch (part.roof) {
    case 'gable':
    case 'hip':
    case 'pyramid':
      return 0.5 * short * L.S.pitch;
    case 'curved':
      return 0.6 * Math.min(short * 0.5, 14);
    case 'sawtooth': {
      const w = (2 * long) / Math.max(2, Math.round((2 * long) / 8));
      return 0.5 * Math.min(3, w * 0.42);
    }
    default:
      return 0;
  }
}

/** sRGB byte of a linear colour / TINT_RANGE. */
function tintByte(v: number): number {
  const c = Math.min(1, Math.max(0, v / TINT_RANGE));
  const s = c <= 0.0031308 ? c * 12.92 : 1.055 * c ** (1 / 2.4) - 0.055;
  return Math.round(s * 255);
}

/** Growable instance store. */
class Store {
  n = 0;
  a = new Float32Array(4 * 256);
  b = new Float32Array(4 * 256);
  c = new Float32Array(4 * 256);
  d = new Uint8Array(4 * 256);
  e = new Uint8Array(4 * 256);
  f = new Uint8Array(4 * 256);
  g = new Uint8Array(4 * 256);

  add(): number {
    if ((this.n + 1) * 4 > this.a.length) {
      const grow = <T extends Float32Array | Uint8Array>(old: T): T => {
        const next = new (old.constructor as new (n: number) => T)(old.length * 2);
        next.set(old);
        return next;
      };
      this.a = grow(this.a);
      this.b = grow(this.b);
      this.c = grow(this.c);
      this.d = grow(this.d);
      this.e = grow(this.e);
      this.f = grow(this.f);
      this.g = grow(this.g);
    }
    return this.n++ * 4;
  }
}

/** Build the far records of chunk (kx, kz). */
export function buildFarChunk(world: WorldData, kx: number, kz: number): FarChunkData {
  const t0 = now();
  const { x0, z0 } = farChunkOrigin(kx, kz);
  const S = new Store();
  const extras: FarExtra[] = [];
  let minY = Infinity, maxY = -Infinity, overhang = 0, buildings = 0;
  for (let j = 0; j < FAR_CHUNK_CELLS; j++) {
    for (let i = 0; i < FAR_CHUNK_CELLS; i++) {
      const cx = FAR_ORIGIN.cx + kx * FAR_CHUNK_CELLS + i, cz = FAR_ORIGIN.cz + kz * FAR_CHUNK_CELLS + j;
      const cell = world.cell(cx, cz);
      if (cell.buildings.length) {
        const lots = lotsById(cell.lots);
        const mi = cx - FAR_ORIGIN.cx, mj = cz - FAR_ORIGIN.cz;
        for (const b of cell.buildings) {
          buildings++;
          const lot = b.lot ? (lots.get(b.lot) ?? null) : null;
          const frames = b.parts.map((p) => (usable(p) ? frameOf(ccw(p.footprint)) : null));
          if (b.parts.some((p, k) => usable(p) && !frames[k])) {
            // Not a stack of boxes: the near builder's coarsest mesh stands in.
            const mesh = buildBuildingList([b], lots, x0, z0, 2);
            if (mesh) extras.push({ cx, cz, mesh });
            continue;
          }
          const L = buildingLook(b);
          b.parts.forEach((part, k) => {
            const F = frames[k];
            if (!F) return;
            const o = S.add();
            addPart(S, o, b, part, F, L, lot, x0, z0, mi, mj);
            const r = Math.hypot(F.ha, F.hc);
            overhang = Math.max(overhang, x0 - (F.ox - r), F.ox + r - (x0 + FAR_CHUNK), z0 - (F.oz - r), F.oz + r - (z0 + FAR_CHUNK));
            if (S.a[o + 2]! < minY) minY = S.a[o + 2]!;
            if (S.a[o + 3]! > maxY) maxY = S.a[o + 3]!;
          });
        }
      }
      world.releaseCell(cx, cz);
    }
  }
  const n = S.n;
  return {
    kx, kz, x0, z0,
    count: n,
    a: S.a.slice(0, n * 4), b: S.b.slice(0, n * 4), c: S.c.slice(0, n * 4),
    d: S.d.slice(0, n * 4), e: S.e.slice(0, n * 4), f: S.f.slice(0, n * 4), g: S.g.slice(0, n * 4),
    minY: n ? minY : 0, maxY: n ? maxY : 0, overhang: Math.max(0, overhang),
    extras, buildings, ms: now() - t0,
  };
}

function addPart(S: Store, o: number, b: BuildingPlan, part: BuildingPart, F: Frame, L: BuildingLook, lot: Lot | null, x0: number, z0: number, mi: number, mj: number): void {
  const crane = b.kind === 'crane';
  // A part standing on the ground carries the ground floor (as in buildingBuild.ts).
  const grounded = part.y0 <= b.groundY + 0.6;
  const cxA = -F.az, czA = F.ax;
  // Outward normals of walls 0..3 and the middle of each wall.
  const normals: P2[] = [[-cxA, -czA], [F.ax, F.az], [cxA, czA], [-F.ax, -F.az]];
  let facing = 0;
  for (let w = 0; w < 4; w++) {
    const n = normals[w]!;
    const half = w % 2 === 0 ? F.hc : F.ha;
    const f = crane ? FACING.Street : wallFacing(lot, F.ox + n[0] * half, F.oz + n[1] * half, n[0], n[1]);
    facing |= f << (2 * w);
  }
  const along = wallLayout(L.S, 2 * F.ha, FACING.Street, grounded, L.use);
  const across = wallLayout(L.S, 2 * F.hc, FACING.Street, grounded, L.use);
  S.a[o] = F.ox - x0;
  S.a[o + 1] = F.oz - z0;
  S.a[o + 2] = part.y0 - (grounded ? FAR_SKIRT : 0);
  S.a[o + 3] = part.y1 + (crane ? 0 : roofLift(part, F, L));
  S.b[o] = F.ax;
  S.b[o + 1] = F.az;
  S.b[o + 2] = F.ha;
  S.b[o + 3] = F.hc;
  S.c[o] = b.groundY;
  S.c[o + 1] = L.gf;
  S.c[o + 2] = L.fl;
  S.c[o + 3] = L.seed;
  const sideCls = crane ? CLS.Metal : CLS.Wall;
  let topCls: number = CLS.RoofFlat;
  let top = L.tints.roof;
  if (crane || part.roof === 'dome') {
    topCls = CLS.Metal;
    top = L.tints.metal;
  } else if (part.roof === 'gable' || part.roof === 'hip' || part.roof === 'pyramid' || part.roof === 'curved' || part.roof === 'sawtooth') {
    topCls = CLS.RoofPitched;
    top = L.tints.pitched;
  }
  const side = crane ? L.tints.metal : L.tints.wall;
  S.d[o] = L.style;
  S.d[o + 1] = Math.min(255, crane ? 0 : along.bays);
  S.d[o + 2] = Math.min(255, crane ? 0 : across.bays);
  S.d[o + 3] = facing;
  S.e[o] = (crane ? 0 : L.use) + 16 * sideCls;
  S.e[o + 1] = Math.min(255, crane ? 0 : along.units);
  S.e[o + 2] = Math.min(255, crane ? 0 : across.units);
  S.e[o + 3] = topCls + 16 * (grounded ? 1 : 0);
  S.f[o] = tintByte(side[0]);
  S.f[o + 1] = tintByte(side[1]);
  S.f[o + 2] = tintByte(side[2]);
  S.f[o + 3] = mi;
  S.g[o] = tintByte(top[0]);
  S.g[o + 1] = tintByte(top[1]);
  S.g[o + 2] = tintByte(top[2]);
  S.g[o + 3] = mj;
}

/** Every transferable buffer of a far chunk. */
export function farChunkTransfers(d: FarChunkData): ArrayBuffer[] {
  const out: ArrayBuffer[] = [d.a.buffer, d.b.buffer, d.c.buffer, d.d.buffer, d.e.buffer, d.f.buffer, d.g.buffer] as ArrayBuffer[];
  for (const x of d.extras) meshBuffers(x.mesh, out);
  return [...new Set(out)];
}

// ---------------------------------------------------------------------------------------------
// The far material's vertex arithmetic, in TypeScript (tests compare it with the near mesh)
// ---------------------------------------------------------------------------------------------

/** One corner of a far box face, as the far material hands it to the facade shader. */
export interface FarVertex {
  /** Position relative to the chunk. */
  position: [number, number, number];
  fa: [number, number, number, number];
}

export interface FarFace {
  normal: [number, number, number];
  /** Wall number 0..3, or −1 for the top. */
  wall: number;
  fb: [number, number, number, number];
  fc: [number, number, number, number];
  tint: [number, number, number];
  corners: FarVertex[];
}

function tintOf(bytes: Uint8Array, o: number): [number, number, number] {
  const f = (v: number): number => {
    const c = v / 255;
    return (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4) * TINT_RANGE;
  };
  return [f(bytes[o]!), f(bytes[o + 1]!), f(bytes[o + 2]!)];
}

/**
 * The five faces of instance i exactly as materials/facadeFar.ts computes them per vertex
 * (keep the two in step). Unit box corners are (±1, 0 or 1, ±1) in (along A, up, along C).
 */
export function farBoxFaces(d: FarChunkData, i: number): FarFace[] {
  const o = i * 4;
  const cx = d.a[o]!, cz = d.a[o + 1]!, y0 = d.a[o + 2]!, y1 = d.a[o + 3]!;
  const ax = d.b[o]!, az = d.b[o + 1]!, ha = d.b[o + 2]!, hc = d.b[o + 3]!;
  const ground = d.c[o]!, gf = d.c[o + 1]!, fl = d.c[o + 2]!, seed = d.c[o + 3]!;
  const style = d.d[o]!, baysA = d.d[o + 1]!, baysC = d.d[o + 2]!, facings = d.d[o + 3]!;
  const use = d.e[o]! % 16, sideCls = Math.floor(d.e[o]! / 16), unitsA = d.e[o + 1]!, unitsC = d.e[o + 2]!;
  const topCls = d.e[o + 3]! % 16, grounded = Math.floor(d.e[o + 3]! / 16) > 0;
  const mi = d.f[o + 3]!, mj = d.g[o + 3]!;
  const ccx = -az, ccz = ax;
  const at = (a: number, y: number, c: number): [number, number, number] => [cx + ax * a * ha + ccx * c * hc, y0 + (y1 - y0) * y, cz + az * a * ha + ccz * c * hc];
  const fb: [number, number, number, number] = [style, seed, gf, fl];
  const faces: FarFace[] = [];
  // Wall w: local normal (na, nc), and the corners in the order (start bottom, end bottom, end top, start top).
  const walls: Array<{ na: number; nc: number }> = [{ na: 0, nc: -1 }, { na: 1, nc: 0 }, { na: 0, nc: 1 }, { na: -1, nc: 0 }];
  walls.forEach((w, wi) => {
    const alongA = w.na === 0;
    const len = 2 * (alongA ? ha : hc);
    const half = alongA ? ha : hc;
    const facing = Math.floor(facings / 2 ** (2 * wi)) % 4;
    const bays = alongA ? baysA : baysC;
    const units = facing === FACING.Street && grounded ? (alongA ? unitsA : unitsC) : 0;
    const corners: FarVertex[] = [];
    for (const [s, y] of [[-1, 0], [1, 0], [1, 1], [-1, 1]] as const) {
      // s runs along the wall's direction d = (−n.z, n.x): wall 0 → +A, 1 → +C, 2 → −A, 3 → −C.
      const a = wi === 0 ? s : wi === 2 ? -s : w.na;
      const c = wi === 1 ? s : wi === 3 ? -s : w.nc;
      const p = at(a, y, c);
      // u as the far shader writes it from the unit corner.
      const u = wi === 0 ? half * (1 + a) : wi === 1 ? half * (1 + c) : wi === 2 ? half * (1 - a) : half * (1 - c);
      corners.push({ position: p, fa: [u, p[1] - ground, len, sideCls] });
    }
    faces.push({ normal: [ax * w.na + ccx * w.nc, 0, az * w.na + ccz * w.nc], wall: wi, fb, fc: [bays, units, -1, use + 16 * facing], tint: tintOf(d.f, o), corners });
  });
  const cellX = (mi + FAR_ORIGIN.cx) * STREAM_CELL - d.x0, cellZ = (mj + FAR_ORIGIN.cz) * STREAM_CELL - d.z0;
  const top: FarVertex[] = [];
  for (const [a, c] of [[-1, -1], [1, -1], [1, 1], [-1, 1]] as const) {
    const p = at(a, 1, c);
    top.push({ position: p, fa: [p[0] - cellX, p[2] - cellZ, 0, topCls] });
  }
  faces.push({ normal: [0, 1, 0], wall: -1, fb, fc: [0, 0, -1, 0], tint: tintOf(d.g, o), corners: top });
  return faces;
}
