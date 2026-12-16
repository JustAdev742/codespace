/**
 * Building geometry for streamed cells: every BuildingPlan in a cell becomes walls, roofs and
 * (near the camera) the detail that makes a block read as a street — parapets and copings,
 * cornices, pitched, vaulted and sawtooth roofs, rooftop plant, awnings, sign boards, entrance
 * canopies and balconies. One mesh per cell, drawn with the facade material
 * (materials/facadeMaterial.ts), which paints windows, shopfronts, doors and the rooms behind
 * the glass from the per-vertex data written here. Colliders are untouched: they still come
 * from the plan's boxes.
 *
 * Vertex data (besides position and normal):
 *
 *   fa    u, v, w, class        class is CLS.*; for walls u is metres along the wall, v metres
 *                               above the building's ground line and w the wall length; for
 *                               other surfaces u, v are metres in the surface's own plane
 *   fb    style index, seed, ground floor height, upper floor height
 *   fc    bays, shop units, door position along the wall (−1: none), use + 16 · facing + 64 ·
 *         the sign number of the wall's first shop unit (unit k has number signOf(first, k))
 *   tint  linear RGB of the surface (wall, trim, roof, fabric)
 *
 * Detail by LOD: 0 everything; 1 walls, parapets, roofs, large rooftop plant and shop signs;
 * 2 walls and roofs. Coarser cells and everything beyond the view distance are drawn by the far
 * city (farCityBuild.ts): one box per building part, with the same wall data. Like the other
 * builders: plain typed arrays, no Three.js, so it runs in the cell workers and in Node.
 */
import { hashString, Rng } from '../../../shared/math/rng';
import type { BuildingPart, BuildingPlan, Lot } from '../../../shared/world/gen/cityTypes';
import { insetPolygon } from '../../../shared/world/gen/poly';
import type { WorldCell } from '../../../shared/world/gen/world';
import { CLS, FACING, LAYER, linear, PATTERN, SHOPFRONT, SIGN_COUNT, signOf, styleAt, styleIndex, USE_CODE, type FacadeStyle } from './facadeStyles';
import { MeshBuilder, type MeshData } from './meshBuilder';
import { earClip } from './pavementBuild';

/** Cells coarser than this draw no buildings of their own: the far city (farCityBuild.ts) shows them. */
export const BUILDING_MAX_LOD = 2;

type V3 = [number, number, number];
type RGB = [number, number, number];
type P2 = readonly [number, number];

const UP: V3 = [0, 1, 0];
const DOWN: V3 = [0, -1, 0];

/** Greys for rooftop plant and street-level metalwork (linear). */
const PLANT: RGB = linear(0xb4b8ba);
const DARK_METAL: RGB = linear(0x33373b);
const SLAB: RGB = linear(0xb9b6ae);
const RAIL: RGB = linear(0x2c3034);
const RAIL_GLASS: RGB = linear(0x7f9aa6);
const FIELD: RGB = linear(0x4f7a3a);
/** Awning fabrics (sRGB hex). */
const FABRICS = [0x7a1f1f, 0x1f3d5c, 0x24523a, 0x2b2b2e, 0xc9a227, 0xb5532a, 0x5a2a4a, 0xd9d2c0, 0x1f5a5a];

/** Per-building state shared by every face it emits. */
class Emitter {
  readonly B: MeshBuilder;
  readonly #sN: number;
  readonly #sA: number;
  readonly #sB: number;
  readonly #sC: number;
  readonly #sT: number;
  ox = 0;
  oz = 0;
  style = 0;
  seed = 0;
  gf = 4;
  fl = 3.5;
  ground = 0;

  constructor() {
    this.B = new MeshBuilder({ normal: 3, fa: 4, fb: 4, fc: 4, tint: 3 }, 2048);
    this.#sN = this.B.slot('normal');
    this.#sA = this.B.slot('fa');
    this.#sB = this.B.slot('fb');
    this.#sC = this.B.slot('fc');
    this.#sT = this.B.slot('tint');
  }

  /**
   * A flat convex polygon facing `n`. `uv` gives the surface coordinates of a point (default:
   * its position in the surface's own plane, the same frame the material derives from the
   * normal); `w` goes to fa.z and `fc` to the wall data.
   */
  face(pts: readonly V3[], n: V3, cls: number, tint: RGB, uv?: (p: V3) => readonly [number, number], w = 0, fc?: readonly [number, number, number, number]): void {
    const k = pts.length;
    if (k < 3) return;
    // Orientation: make the winding agree with the normal.
    const a = pts[0]!, b = pts[1]!, c = pts[2]!;
    const gx = (b[1] - a[1]) * (c[2] - a[2]) - (b[2] - a[2]) * (c[1] - a[1]);
    const gy = (b[2] - a[2]) * (c[0] - a[0]) - (b[0] - a[0]) * (c[2] - a[2]);
    const gz = (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
    const flip = gx * n[0] + gy * n[1] + gz * n[2] < 0;
    const B = this.B;
    const first = B.vertexCount;
    let tx = 1, ty = 0, tz = 0, bx = 0, by = 0, bz = 1;
    // Level surfaces use the world axes, everything else its level line and its slope line
    // (the facade material derives the same frame from the normal).
    if (!uv && Math.abs(n[1]) <= 0.999) {
      const l = Math.hypot(n[0], n[2]) || 1;
      tx = -n[2] / l;
      ty = 0;
      tz = n[0] / l;
      bx = ty * n[2] - tz * n[1];
      by = tz * n[0] - tx * n[2];
      bz = tx * n[1] - ty * n[0];
    }
    for (const p of pts) {
      const x = p[0] - this.ox, z = p[2] - this.oz;
      const v = B.v(x, p[1], z);
      B.set(this.#sN, v, n[0], n[1], n[2]);
      if (uv) {
        const q = uv(p);
        B.set(this.#sA, v, q[0], q[1], w, cls);
      } else B.set(this.#sA, v, x * tx + p[1] * ty + z * tz, x * bx + p[1] * by + z * bz, w, cls);
      B.set(this.#sB, v, this.style, this.seed, this.gf, this.fl);
      if (fc) B.set(this.#sC, v, fc[0], fc[1], fc[2], fc[3]);
      else B.set(this.#sC, v, 0, 0, -1, 0);
      B.set(this.#sT, v, tint[0], tint[1], tint[2]);
    }
    for (let i = 1; i + 1 < k; i++) {
      if (flip) B.tri(first, first + i + 1, first + i);
      else B.tri(first, first + i, first + i + 1);
    }
  }

  /** The same polygon seen from both sides. */
  face2(pts: readonly V3[], n: V3, cls: number, tint: RGB, uv?: (p: V3) => readonly [number, number], w = 0): void {
    this.face(pts, n, cls, tint, uv, w);
    this.face(pts, [-n[0], -n[1], -n[2]], cls, tint, uv, w);
  }

  /**
   * A box given by its base centre (x, z), half sizes along the axis (ax, az) and across it,
   * and its vertical range. `top` picks the class of the lid (default: the same as the sides).
   */
  box(cx: number, cz: number, ax: number, az: number, hu: number, hv: number, y0: number, y1: number, cls: number, tint: RGB, top = cls, topTint = tint, bottom = false): void {
    const vx = -az, vz = ax;
    const c: P2[] = [
      [cx - ax * hu - vx * hv, cz - az * hu - vz * hv],
      [cx + ax * hu - vx * hv, cz + az * hu - vz * hv],
      [cx + ax * hu + vx * hv, cz + az * hu + vz * hv],
      [cx - ax * hu + vx * hv, cz - az * hu + vz * hv],
    ];
    const ns: V3[] = [[-vx, 0, -vz], [ax, 0, az], [vx, 0, vz], [-ax, 0, -az]];
    for (let i = 0; i < 4; i++) {
      const p = c[i]!, q = c[(i + 1) % 4]!;
      this.face([[p[0], y0, p[1]], [q[0], y0, q[1]], [q[0], y1, q[1]], [p[0], y1, p[1]]], ns[i]!, cls, tint);
    }
    this.face(c.map((p) => [p[0], y1, p[1]] as V3), UP, top, topTint);
    if (bottom) this.face(c.map((p) => [p[0], y0, p[1]] as V3), DOWN, cls, tint);
  }
}

export function buildBuildings(cell: WorldCell, lod: number): MeshData | null {
  if (lod < 0 || lod > BUILDING_MAX_LOD || !cell.buildings.length) return null;
  return buildBuildingList(cell.buildings, lotsById(cell.lots), cell.x0, cell.z0, lod);
}

/** The lots of a cell by id (a building names its lot). */
export function lotsById(lots: readonly Lot[]): Map<string, Lot> {
  const out = new Map<string, Lot>();
  for (const l of lots) out.set(l.id, l);
  return out;
}

/** The mesh of a hand-picked list of buildings, with positions relative to (ox, oz). */
export function buildBuildingList(buildings: readonly BuildingPlan[], lots: ReadonlyMap<string, Lot>, ox: number, oz: number, lod: number): MeshData | null {
  const E = new Emitter();
  E.ox = ox;
  E.oz = oz;
  for (const b of buildings) emitBuilding(E, b, b.lot ? (lots.get(b.lot) ?? null) : null, lod);
  return E.B.finish();
}

// ---------------------------------------------------------------------------------------------
// One building
// ---------------------------------------------------------------------------------------------

export interface Tints {
  wall: RGB;
  trim: RGB;
  roof: RGB;
  pitched: RGB;
  metal: RGB;
}

/** What every face of a building shares: its style, the numbers the material hashes, its colours. */
export interface BuildingLook {
  /** Index of the style (styleAt()). */
  style: number;
  S: FacadeStyle;
  seed: number;
  /** Ground floor and upper floor heights as the material uses them (m). */
  gf: number;
  fl: number;
  tints: Tints;
  /** USE_CODE of the ground floor. */
  use: number;
}

/** The look of a building. The far city draws the same numbers, so a building keeps its colours at any distance. */
export function buildingLook(b: BuildingPlan): BuildingLook {
  const style = styleIndex(b.styleId, b.kind);
  const S = styleAt(style);
  const rng = new Rng(hashString(b.id));
  // A multiple of 1/1024 survives the trip through a float attribute exactly, so the material
  // derives the same per-building choices (balcony columns) as this builder.
  const seed = Math.floor(rng.next() * 1024) / 1024;
  const shade = rng.range(0.93, 1.05);
  const pick = (list: readonly number[]): RGB => {
    const c = linear(list[Math.floor(rng.next() * list.length) % list.length]!);
    return [c[0] * shade, c[1] * shade, c[2] * shade];
  };
  const tints: Tints = { wall: pick(S.tints), trim: linear(S.trim), roof: pick(S.roofTints), pitched: pick(S.pitchedTints), metal: linear(S.metal) };
  return { style, S, seed, gf: Math.max(2.2, b.groundFloorH), fl: Math.max(2.2, b.floorH), tints, use: USE_CODE[b.groundFloor] ?? 0 };
}

function emitBuilding(E: Emitter, b: BuildingPlan, lot: Lot | null, lod: number): void {
  const L = buildingLook(b);
  const S = L.S, T = L.tints, use = L.use;
  E.style = L.style;
  E.seed = L.seed;
  E.gf = L.gf;
  E.fl = L.fl;
  E.ground = b.groundY;
  const isCrane = b.kind === 'crane';
  b.parts.forEach((part, pi) => {
    const fp = ccw(part.footprint);
    if (fp.length < 3 || part.y1 - part.y0 < 0.3) return;
    // A part standing on the ground carries the ground floor; one standing on another part
    // (a tower on its podium) does not.
    const grounded = part.y0 <= b.groundY + 0.6;
    if (isCrane) {
      for (let i = 0; i < fp.length; i++) {
        const p = fp[i]!, q = fp[(i + 1) % fp.length]!;
        const n = outward(p, q);
        E.face([[p[0], part.y0, p[1]], [q[0], part.y0, q[1]], [q[0], part.y1, q[1]], [p[0], part.y1, p[1]]], n, CLS.Metal, T.metal);
      }
      E.face(fp.map((p) => [p[0], part.y1, p[1]] as V3), UP, CLS.Metal, T.metal);
      E.face(fp.map((p) => [p[0], part.y0, p[1]] as V3), DOWN, CLS.Metal, T.metal);
      return;
    }
    const walls = emitWalls(E, b, S, T, part, fp, lot, grounded, use, pi === 0);
    // Roof and street detail draw from their own generators, seeded by the building and the
    // part, and always draw the same numbers whatever the LOD: a building keeps its rooftop
    // plant and its shop signs when it changes LOD.
    const h = hashString(b.id);
    emitRoof(E, b, S, T, part, fp, new Rng((h + 0x9e3779b1 * (pi + 1)) >>> 0), lod);
    if (lod <= 1 && grounded) emitStreetDetail(E, b, S, T, walls, new Rng((h ^ (0x85ebca6b * (pi + 1))) >>> 0), use, lod);
    if (lod === 0 && S.balcony > 0 && grounded && (b.kind === 'midrise' || b.kind === 'lowrise' || b.kind === 'estate')) emitBalconies(E, b, S, T, part, walls);
  });
}

/** A footprint as a counter-clockwise ring in (x, z) (positive signed area). */
export function ccw(fp: ReadonlyArray<P2>): P2[] {
  let a = 0;
  for (let i = 0; i < fp.length; i++) {
    const p = fp[i]!, q = fp[(i + 1) % fp.length]!;
    a += p[0] * q[1] - q[0] * p[1];
  }
  return a >= 0 ? fp.slice() : fp.slice().reverse();
}

/** Outward unit normal of side p → q of a counter-clockwise ring. */
function outward(p: P2, q: P2): V3 {
  const dx = q[0] - p[0], dz = q[1] - p[1];
  const l = Math.hypot(dx, dz) || 1;
  return [dz / l, 0, -dx / l];
}

/**
 * What a wall looks out on: the lot side its normal meets first decides. A side on a road is
 * a street front; any other side is a party wall when the wall stands on it and a secondary
 * front (yard, alley) when there is room in between. Buildings without a lot (landmarks) show
 * a street front all round.
 */
export function wallFacing(lot: Lot | null, mx: number, mz: number, nx: number, nz: number): number {
  if (!lot) return FACING.Street;
  let best = Infinity, tag = -1;
  const P = lot.poly;
  for (let k = 0; k < P.length; k++) {
    const a = P[k]!, c = P[(k + 1) % P.length]!;
    const ex = c[0] - a[0], ez = c[1] - a[1];
    const den = nx * ez - nz * ex;
    if (Math.abs(den) < 1e-9) continue;
    const dx = a[0] - mx, dz = a[1] - mz;
    const t = (dx * ez - dz * ex) / den;
    const s = (dx * nz - dz * nx) / den;
    if (t >= -0.05 && s >= -0.02 && s <= 1.02 && t < best) {
      best = t;
      tag = lot.tags[k] ?? -1;
    }
  }
  if (best === Infinity) return FACING.Secondary;
  if (tag >= 0) return FACING.Street;
  return best < 1.2 ? FACING.Party : FACING.Secondary;
}

interface Wall {
  p: P2;
  q: P2;
  len: number;
  n: V3;
  facing: number;
  bays: number;
  units: number;
  doorU: number;
  /** Sign number of the wall's first shop unit; the others follow by signOf(). */
  sign: number;
  /** Width of one bay / one shop unit (m). */
  bayW: number;
  unitW: number;
}

/** Target width (m) of a ground floor unit by use; 0 where the ground floor has none. */
function unitTarget(use: number): number {
  switch (use) {
    case USE_CODE.shop:
    case USE_CODE.restaurant:
      return 6;
    case USE_CODE.office_lobby:
    case USE_CODE.hotel_lobby:
    case USE_CODE.bank:
    case USE_CODE.civic:
    case USE_CODE.transport:
      return 5;
    case USE_CODE.industrial:
      return 9;
    default:
      return 0;
  }
}

/**
 * How a wall `len` long (m) is divided: window bays between its solid ends, and ground floor
 * units (shops, lobbies) where it is a street front standing on the ground.
 */
export function wallLayout(S: FacadeStyle, len: number, facing: number, grounded: boolean, use: number): { span: number; bays: number; units: number } {
  const span = len - 2 * S.edge;
  const bays = S.pattern === PATTERN.None || span < 1.2 ? 0 : Math.max(1, Math.round(span / S.bay));
  const target = grounded && facing === FACING.Street ? unitTarget(use) : 0;
  const units = target > 0 && span >= 2.4 ? Math.max(1, Math.round(span / target)) : use === USE_CODE.garage && grounded && facing === FACING.Street ? 1 : 0;
  return { span, bays, units };
}

function emitWalls(E: Emitter, b: BuildingPlan, S: FacadeStyle, T: Tints, part: BuildingPart, fp: P2[], lot: Lot | null, grounded: boolean, use: number, first: boolean): Wall[] {
  const walls: Wall[] = [];
  const n = fp.length;
  // The wall that carries the entrance: the street wall of the first part nearest to it.
  let doorWall = -1, doorDist = Infinity, doorAt = -1;
  const hb = hashString(b.id);
  for (let i = 0; i < n; i++) {
    const p = fp[i]!, q = fp[(i + 1) % n]!;
    const len = Math.hypot(q[0] - p[0], q[1] - p[1]);
    if (len < 0.05) continue;
    const nr = outward(p, q);
    const facing = wallFacing(lot, (p[0] + q[0]) / 2, (p[1] + q[1]) / 2, nr[0], nr[2]);
    const { span, bays, units } = wallLayout(S, len, facing, grounded, use);
    const sign = new Rng((hb ^ Math.imul(0x27d4eb2f, i + 1)) >>> 0).int(0, SIGN_COUNT - 1);
    walls.push({ p, q, len, n: nr, facing, bays, units, doorU: -1, sign, bayW: bays > 0 ? span / bays : 0, unitW: units > 0 ? span / units : 0 });
    if (first && grounded && facing === FACING.Street && len >= 3) {
      const ux = (q[0] - p[0]) / len, uz = (q[1] - p[1]) / len;
      const u = (b.entrance[0] - p[0]) * ux + (b.entrance[1] - p[1]) * uz;
      const uc = Math.min(len - 1.4, Math.max(1.4, u));
      const d = Math.hypot(p[0] + ux * uc - b.entrance[0], p[1] + uz * uc - b.entrance[1]);
      if (d < doorDist) {
        doorDist = d;
        doorWall = walls.length - 1;
        doorAt = uc;
      }
    }
  }
  if (doorWall >= 0 && use !== USE_CODE.none && use !== USE_CODE.garage) walls[doorWall]!.doorU = doorAt;
  const g = b.groundY;
  for (const w of walls) {
    const { p, q } = w;
    const fc = [w.bays, w.units, w.doorU, use + 16 * w.facing + 64 * w.sign] as const;
    const ux = (q[0] - p[0]) / w.len, uz = (q[1] - p[1]) / w.len;
    E.face(
      [[p[0], part.y0, p[1]], [q[0], part.y0, q[1]], [q[0], part.y1, q[1]], [p[0], part.y1, p[1]]], w.n, CLS.Wall, T.wall,
      (v) => [(v[0] - p[0]) * ux + (v[2] - p[1]) * uz, v[1] - g], w.len, fc,
    );
  }
  return walls;
}

// ---------------------------------------------------------------------------------------------
// Roofs
// ---------------------------------------------------------------------------------------------

/** A rectangle's frame: centre, long axis A, short axis C and their half sizes. */
interface RectFrame {
  ox: number;
  oz: number;
  ax: number;
  az: number;
  cx: number;
  cz: number;
  ha: number;
  hc: number;
}

function rectFrame(fp: P2[]): RectFrame | null {
  if (fp.length !== 4) return null;
  const [p0, p1, p2, p3] = fp as [P2, P2, P2, P2];
  const e0x = p1[0] - p0[0], e0z = p1[1] - p0[1], e1x = p2[0] - p1[0], e1z = p2[1] - p1[1];
  const a = Math.hypot(e0x, e0z), c = Math.hypot(e1x, e1z);
  if (a < 0.5 || c < 0.5 || Math.abs(e0x * e1x + e0z * e1z) > 0.05 * a * c) return null;
  const ox = (p0[0] + p1[0] + p2[0] + p3[0]) / 4, oz = (p0[1] + p1[1] + p2[1] + p3[1]) / 4;
  return a >= c
    ? { ox, oz, ax: e0x / a, az: e0z / a, cx: e1x / c, cz: e1z / c, ha: a / 2, hc: c / 2 }
    : { ox, oz, ax: e1x / c, az: e1z / c, cx: e0x / a, cz: e0z / a, ha: c / 2, hc: a / 2 };
}

/** Point of a rect frame: `a` along the long axis, `c` across it, at height y. */
function at(F: RectFrame, a: number, c: number, y: number): V3 {
  return [F.ox + F.ax * a + F.cx * c, y, F.oz + F.az * a + F.cz * c];
}

function emitRoof(E: Emitter, b: BuildingPlan, S: FacadeStyle, T: Tints, part: BuildingPart, fp: P2[], rng: Rng, lod: number): void {
  const F = rectFrame(fp);
  const y1 = part.y1;
  const detail = lod <= 1;
  switch (part.roof) {
    case 'gable':
    case 'hip':
    case 'pyramid':
      if (F) {
        pitchedRoof(E, S, T, F, y1, part.roof === 'gable' ? 'gable' : 'hip', detail);
        if (lod === 0 && (b.kind === 'house' || b.kind === 'estate' || b.kind === 'farmhouse')) chimney(E, S, T, F, y1, rng);
        return;
      }
      break;
    case 'curved':
      if (F) {
        vaultRoof(E, T, F, y1, lod);
        return;
      }
      break;
    case 'sawtooth':
      if (F) {
        sawtoothRoof(E, T, F, y1);
        return;
      }
      break;
    case 'dome':
      domeRoof(E, T, fp, y1, lod);
      return;
    case 'none':
      bowl(E, T, fp, part.y0, y1);
      return;
    default:
      break;
  }
  flatRoof(E, b, S, T, part, fp, F, rng, lod);
}

function flatRoof(E: Emitter, b: BuildingPlan, S: FacadeStyle, T: Tints, part: BuildingPart, fp: P2[], F: RectFrame | null, rng: Rng, lod: number): void {
  const y1 = part.y1;
  const n = fp.length;
  const height = y1 - b.groundY;
  const area = polyArea(fp);
  // Small masts and many-sided drums get a plain lid.
  const plain = lod >= 2 || area < 12 || n > 8 || S.parapet <= 0;
  const cap = (ring: P2[], y: number, cls: number, tint: RGB): void => {
    if (ring.length === 4) {
      E.face(ring.map((p) => [p[0], y, p[1]] as V3), UP, cls, tint);
      return;
    }
    const tris = earClip(ring as Array<[number, number]>);
    for (let t = 0; t < tris.length; t += 3) {
      E.face([ring[tris[t]!]!, ring[tris[t + 1]!]!, ring[tris[t + 2]!]!].map((p) => [p[0], y, p[1]] as V3), UP, cls, tint);
    }
  };
  cap(fp, y1, CLS.RoofFlat, T.roof);
  if (part.roof === 'spire') spire(E, T, fp, y1, Math.max(6, Math.min(60, height * 0.14)));
  if (plain) return;
  const ph = S.parapet;
  const thick = Math.min(0.35, Math.sqrt(area) * 0.06);
  const inner = insetPolygon(fp, new Array<number>(n).fill(thick));
  const g = b.groundY;
  if (inner) {
    for (let i = 0; i < n; i++) {
      const p = fp[i]!, q = fp[(i + 1) % n]!, pi = inner[i]!, qi = inner[(i + 1) % n]!;
      const nr = outward(p, q);
      const len = Math.hypot(q[0] - p[0], q[1] - p[1]);
      if (len < 0.05) continue;
      const ux = (q[0] - p[0]) / len, uz = (q[1] - p[1]) / len;
      // Outer face continues the wall; coping on top; plastered inner face.
      E.face([[p[0], y1, p[1]], [q[0], y1, q[1]], [q[0], y1 + ph, q[1]], [p[0], y1 + ph, p[1]]], nr, CLS.Blank, T.wall, (v) => [(v[0] - p[0]) * ux + (v[2] - p[1]) * uz, v[1] - g]);
      E.face([[p[0], y1 + ph, p[1]], [q[0], y1 + ph, q[1]], [qi[0], y1 + ph, qi[1]], [pi[0], y1 + ph, pi[1]]], UP, CLS.Trim, T.trim);
      E.face([[pi[0], y1, pi[1]], [qi[0], y1, qi[1]], [qi[0], y1 + ph, qi[1]], [pi[0], y1 + ph, pi[1]]], [-nr[0], 0, -nr[2]], CLS.Trim, T.trim);
    }
  }
  if (lod === 0 && S.cornice > 0 && height > 5) cornice(E, T, fp, y1, S.cornice);
  if (part.roof === 'helipad' && F) helipad(E, T, F, y1 + ph + 0.4);
  else if (F) roofPlant(E, b, T, F, y1, ph, rng, lod, height, area);
}

/** A projecting band round the top of the wall. */
function cornice(E: Emitter, T: Tints, fp: P2[], y1: number, proj: number): void {
  const n = fp.length;
  const out = insetPolygon(fp, new Array<number>(n).fill(-proj));
  if (!out) return;
  const y0 = y1 - 0.2, yt = y1 + 0.32;
  for (let i = 0; i < n; i++) {
    const p = fp[i]!, q = fp[(i + 1) % n]!, po = out[i]!, qo = out[(i + 1) % n]!;
    const nr = outward(p, q);
    E.face([[p[0], y0, p[1]], [q[0], y0, q[1]], [qo[0], y0, qo[1]], [po[0], y0, po[1]]], DOWN, CLS.Trim, T.trim);
    E.face([[po[0], y0, po[1]], [qo[0], y0, qo[1]], [qo[0], yt, qo[1]], [po[0], yt, po[1]]], nr, CLS.Trim, T.trim);
    E.face([[po[0], yt, po[1]], [qo[0], yt, qo[1]], [q[0], yt, q[1]], [p[0], yt, p[1]]], UP, CLS.Trim, T.trim);
  }
}

/** Lift machinery, condensers and masts on a flat roof. */
function roofPlant(E: Emitter, b: BuildingPlan, T: Tints, F: RectFrame, y1: number, parapet: number, rng: Rng, lod: number, height: number, area: number): void {
  if (area < 70 || b.kind === 'house' || b.kind === 'garage' || b.kind === 'estate' || b.kind === 'farmhouse' || b.kind === 'container_stack') return;
  const ha = F.ha - 1.6, hc = F.hc - 1.6;
  if (ha < 2 || hc < 2) return;
  if (b.kind === 'tower' || height > 60) {
    // Plant floor set back from the edge, then masts on the tallest.
    const pu = ha * rng.range(0.45, 0.62), pv = hc * rng.range(0.45, 0.62), ph = rng.range(3.2, 5);
    E.box(F.ox, F.oz, F.ax, F.az, pu, pv, y1, y1 + ph, CLS.Blank, T.wall, CLS.RoofFlat, T.roof);
    if (lod === 0 && height > 110) {
      const masts = rng.int(1, 2);
      for (let k = 0; k < masts; k++) {
        const a = rng.range(-pu * 0.6, pu * 0.6), c = rng.range(-pv * 0.6, pv * 0.6);
        const o = at(F, a, c, 0);
        E.box(o[0], o[2], F.ax, F.az, 0.16, 0.16, y1 + ph, y1 + ph + rng.range(8, 22), CLS.Metal, DARK_METAL);
      }
    }
    return;
  }
  // Stair bulkhead near a corner.
  const sa = rng.chance(0.5) ? 1 : -1, sc = rng.chance(0.5) ? 1 : -1;
  if (ha > 3.5 && hc > 3) {
    const o = at(F, sa * (ha - 1.9), sc * (hc - 1.5), 0);
    E.box(o[0], o[2], F.ax, F.az, 1.8, 1.4, y1, y1 + 2.7, CLS.Blank, T.wall, CLS.RoofFlat, T.roof);
  }
  if (lod > 0) return;
  // Condensers in a row along the other side.
  const count = Math.max(1, Math.min(6, Math.floor(area / 110)));
  const step = Math.min(3.2, (2 * ha - 4) / count);
  for (let k = 0; k < count; k++) {
    const a = -sa * (ha - 1.4) + sa * (k + 0.5) * step, c = -sc * (hc - 1.2) * rng.range(0.6, 1);
    if (Math.abs(a) > ha || Math.abs(c) > hc) continue;
    const o = at(F, a, c, 0);
    const h = rng.range(0.9, 1.5);
    E.box(o[0], o[2], F.ax, F.az, rng.range(0.6, 1), rng.range(0.45, 0.7), y1 + 0.12, y1 + 0.12 + h, CLS.Metal, PLANT);
  }
  void parapet;
}

/** Raised round deck with its marking. */
function helipad(E: Emitter, T: Tints, F: RectFrame, y: number): void {
  const R = Math.min(F.ha, F.hc) * 0.72;
  if (R < 5) return;
  const N = 20;
  const ring: V3[] = [];
  for (let i = 0; i < N; i++) {
    const a = (i / N) * Math.PI * 2;
    ring.push([F.ox + Math.cos(a) * R, y, F.oz + Math.sin(a) * R]);
  }
  E.face(ring, UP, CLS.Helipad, T.roof, (p) => [p[0] - F.ox, p[2] - F.oz], R);
  for (let i = 0; i < N; i++) {
    const p = ring[i]!, q = ring[(i + 1) % N]!;
    const mx = (p[0] + q[0]) / 2 - F.ox, mz = (p[2] + q[2]) / 2 - F.oz;
    const l = Math.hypot(mx, mz) || 1;
    E.face([[p[0], y - 0.5, p[2]], [q[0], y - 0.5, q[2]], q, p], [mx / l, 0, mz / l], CLS.Trim, SLAB);
  }
  E.face(ring.map((p) => [p[0], y - 0.5, p[2]] as V3), DOWN, CLS.Trim, SLAB);
}

/** Gable or hip roof over a rectangle, with overhanging eaves, fascias and soffits. */
function pitchedRoof(E: Emitter, S: FacadeStyle, T: Tints, F: RectFrame, y1: number, kind: 'gable' | 'hip', detail: boolean): void {
  const pitch = S.pitch;
  const o = detail ? 0.45 : 0;
  const rise = F.hc * pitch;
  const ye = y1 - o * pitch, yr = y1 + rise;
  const k = Math.hypot(1, pitch);
  const nC = (s: number): V3 => [(F.cx * pitch * s) / k, 1 / k, (F.cz * pitch * s) / k];
  const nA = (s: number): V3 => [(F.ax * pitch * s) / k, 1 / k, (F.az * pitch * s) / k];
  const A: V3 = [F.ax, 0, F.az], C: V3 = [F.cx, 0, F.cz];
  const neg = (v: V3): V3 => [-v[0], -v[1], -v[2]];
  const fasc = 0.18;
  if (kind === 'gable') {
    const og = detail ? 0.3 : 0;
    for (const s of [1, -1]) {
      const r0 = at(F, -F.ha - og, 0, yr), r1 = at(F, F.ha + og, 0, yr);
      const e1 = at(F, F.ha + og, s * (F.hc + o), ye), e0 = at(F, -F.ha - og, s * (F.hc + o), ye);
      E.face([r0, r1, e1, e0], nC(s), CLS.RoofPitched, T.pitched);
      if (detail) {
        // Fascia along the eave and the soffit behind it.
        E.face([e0, e1, [e1[0], ye - fasc, e1[2]], [e0[0], ye - fasc, e0[2]]], s > 0 ? C : neg(C), CLS.Trim, T.trim);
        E.face([at(F, -F.ha - og, s * F.hc, ye - 0.02), at(F, F.ha + og, s * F.hc, ye - 0.02), [e1[0], ye - 0.02, e1[2]], [e0[0], ye - 0.02, e0[2]]], DOWN, CLS.Trim, T.trim);
      }
    }
    for (const s of [1, -1]) {
      // Gable end wall and the barge boards along the rake.
      E.face([at(F, s * F.ha, -F.hc, y1), at(F, s * F.ha, F.hc, y1), at(F, s * F.ha, 0, yr)], s > 0 ? A : neg(A), CLS.Blank, T.wall);
      if (detail) {
        for (const c of [1, -1]) {
          const r = at(F, s * (F.ha + og), 0, yr), e = at(F, s * (F.ha + og), c * (F.hc + o), ye);
          E.face([r, e, [e[0], e[1] - fasc, e[2]], [r[0], r[1] - fasc, r[2]]], s > 0 ? A : neg(A), CLS.Trim, T.trim);
        }
      }
    }
    return;
  }
  // Hip: the ridge is shorter than the roof by its half width at each end.
  const hr = Math.max(0, F.ha - F.hc);
  for (const s of [1, -1]) {
    const r0 = at(F, -hr, 0, yr), r1 = at(F, hr, 0, yr);
    const e1 = at(F, F.ha + o, s * (F.hc + o), ye), e0 = at(F, -F.ha - o, s * (F.hc + o), ye);
    E.face(hr > 0.01 ? [r0, r1, e1, e0] : [r0, e1, e0], nC(s), CLS.RoofPitched, T.pitched);
    const t = at(F, s * hr, 0, yr);
    const f0 = at(F, s * (F.ha + o), -F.hc - o, ye), f1 = at(F, s * (F.ha + o), F.hc + o, ye);
    E.face([t, f0, f1], nA(s), CLS.RoofPitched, T.pitched);
    if (detail) {
      E.face([e0, e1, [e1[0], ye - fasc, e1[2]], [e0[0], ye - fasc, e0[2]]], s > 0 ? C : neg(C), CLS.Trim, T.trim);
      E.face([f0, f1, [f1[0], ye - fasc, f1[2]], [f0[0], ye - fasc, f0[2]]], s > 0 ? A : neg(A), CLS.Trim, T.trim);
    }
  }
  if (detail) {
    // One soffit ring under the eaves.
    const outer = [at(F, -F.ha - o, -F.hc - o, ye - 0.02), at(F, F.ha + o, -F.hc - o, ye - 0.02), at(F, F.ha + o, F.hc + o, ye - 0.02), at(F, -F.ha - o, F.hc + o, ye - 0.02)];
    const inner = [at(F, -F.ha, -F.hc, ye - 0.02), at(F, F.ha, -F.hc, ye - 0.02), at(F, F.ha, F.hc, ye - 0.02), at(F, -F.ha, F.hc, ye - 0.02)];
    for (let i = 0; i < 4; i++) E.face([outer[i]!, outer[(i + 1) % 4]!, inner[(i + 1) % 4]!, inner[i]!], DOWN, CLS.Trim, T.trim);
  }
}

function chimney(E: Emitter, S: FacadeStyle, T: Tints, F: RectFrame, y1: number, rng: Rng): void {
  if (S.pitch < 0.2 || F.hc < 3) return;
  const a = (rng.chance(0.5) ? 1 : -1) * F.ha * rng.range(0.25, 0.6), c = (rng.chance(0.5) ? 1 : -1) * F.hc * rng.range(0.15, 0.4);
  const o = at(F, a, c, 0);
  const top = y1 + F.hc * S.pitch + 0.7;
  E.box(o[0], o[2], F.ax, F.az, 0.45, 0.4, y1 - 0.2, top, CLS.Blank, T.wall, CLS.Trim, DARK_METAL);
}

/** Barrel vault across the short side (hangars, the station, the terminal). */
function vaultRoof(E: Emitter, T: Tints, F: RectFrame, y1: number, lod: number): void {
  const N = lod === 0 ? 14 : lod === 1 ? 10 : 6;
  const rise = Math.min(F.hc * 0.5, 14);
  const R = (F.hc * F.hc + rise * rise) / (2 * rise);
  const yc = y1 + rise - R;
  const phi0 = Math.asin(Math.min(1, F.hc / R));
  const pt = (a: number, i: number): V3 => {
    const phi = -phi0 + (2 * phi0 * i) / N;
    return at(F, a, R * Math.sin(phi), yc + R * Math.cos(phi));
  };
  for (let i = 0; i < N; i++) {
    const m = -phi0 + (2 * phi0 * (i + 0.5)) / N;
    const n: V3 = [F.cx * Math.sin(m), Math.cos(m), F.cz * Math.sin(m)];
    const s0 = R * (-phi0 + (2 * phi0 * i) / N), s1 = R * (-phi0 + (2 * phi0 * (i + 1)) / N);
    const p0 = pt(-F.ha, i), p1 = pt(F.ha, i), p2 = pt(F.ha, i + 1), p3 = pt(-F.ha, i + 1);
    const a0 = -F.ha, a1 = F.ha;
    const uvs = new Map<V3, [number, number]>([[p0, [a0, s0]], [p1, [a1, s0]], [p2, [a1, s1]], [p3, [a0, s1]]]);
    E.face([p0, p1, p2, p3], n, CLS.RoofPitched, T.pitched, (p) => uvs.get(p)!);
  }
  for (const s of [1, -1]) {
    // End walls: a fan from the middle of the chord.
    const fan: V3[] = [];
    for (let i = 0; i <= N; i++) fan.push(pt(s * F.ha, i));
    const mid = at(F, s * F.ha, 0, y1);
    for (let i = 0; i < N; i++) E.face([mid, fan[i]!, fan[i + 1]!], [F.ax * s, 0, F.az * s], CLS.Blank, T.wall);
  }
}

/** Factory roof: sloped teeth with a glazed upright face. */
function sawtoothRoof(E: Emitter, T: Tints, F: RectFrame, y1: number): void {
  const count = Math.max(2, Math.round((2 * F.ha) / 8));
  const w = (2 * F.ha) / count;
  const h = Math.min(3, w * 0.42);
  const k = Math.hypot(w, h);
  for (let i = 0; i < count; i++) {
    const a0 = -F.ha + i * w, a1 = a0 + w;
    const n: V3 = [(-F.ax * h) / k, w / k, (-F.az * h) / k];
    E.face([at(F, a0, -F.hc, y1), at(F, a0, F.hc, y1), at(F, a1, F.hc, y1 + h), at(F, a1, -F.hc, y1 + h)], n, CLS.RoofPitched, T.pitched);
    E.face([at(F, a1, -F.hc, y1), at(F, a1, F.hc, y1), at(F, a1, F.hc, y1 + h), at(F, a1, -F.hc, y1 + h)], [F.ax, 0, F.az], CLS.Glass, RAIL_GLASS);
    for (const s of [1, -1]) E.face([at(F, a0, s * F.hc, y1), at(F, a1, s * F.hc, y1), at(F, a1, s * F.hc, y1 + h)], [F.cx * s, 0, F.cz * s], CLS.Blank, T.wall);
  }
}

/** Dome over a many-sided drum. */
function domeRoof(E: Emitter, T: Tints, fp: P2[], y1: number, lod: number): void {
  const n = fp.length;
  let cx = 0, cz = 0;
  for (const p of fp) {
    cx += p[0];
    cz += p[1];
  }
  cx /= n;
  cz /= n;
  let R = 0;
  for (const p of fp) R += Math.hypot(p[0] - cx, p[1] - cz);
  R /= n;
  const rings = lod === 0 ? 7 : lod === 1 ? 5 : 3;
  const H = R * 0.92;
  const pt = (i: number, r: number): V3 => {
    const p = fp[i % n]!;
    const t = (r / rings) * (Math.PI / 2);
    const k = Math.cos(t);
    return [cx + (p[0] - cx) * k, y1 + H * Math.sin(t), cz + (p[1] - cz) * k];
  };
  for (let r = 0; r < rings; r++) {
    for (let i = 0; i < n; i++) {
      const a = pt(i, r), c = pt(i + 1, r), d = pt(i + 1, r + 1), e = pt(i, r + 1);
      const mx = (a[0] + c[0]) / 2 - cx, mz = (a[2] + c[2]) / 2 - cz;
      const t = ((r + 0.5) / rings) * (Math.PI / 2);
      const l = Math.hypot(mx, mz) || 1;
      const nr: V3 = [(mx / l) * Math.cos(t), Math.sin(t), (mz / l) * Math.cos(t)];
      E.face(r === rings - 1 ? [a, c, e] : [a, c, d, e], nr, CLS.Metal, T.metal);
    }
  }
}

/** Tapering mast above a flat roof. */
function spire(E: Emitter, T: Tints, fp: P2[], y1: number, h: number): void {
  const n = fp.length;
  let cx = 0, cz = 0;
  for (const p of fp) {
    cx += p[0];
    cz += p[1];
  }
  cx /= n;
  cz /= n;
  const k = polyArea(fp) > 40 ? 0.25 : 1;
  for (let i = 0; i < n; i++) {
    const p = fp[i]!, q = fp[(i + 1) % n]!;
    const a: V3 = [cx + (p[0] - cx) * k, y1, cz + (p[1] - cz) * k], c: V3 = [cx + (q[0] - cx) * k, y1, cz + (q[1] - cz) * k];
    const nr = outward(p, q);
    E.face([a, c, [cx, y1 + h, cz]], [nr[0] * 0.98, 0.2, nr[2] * 0.98], CLS.Metal, T.metal);
  }
}

/** An open bowl (the stadium): stands falling from the rim to a pitch. */
function bowl(E: Emitter, T: Tints, fp: P2[], y0: number, y1: number): void {
  const n = fp.length;
  const rim = insetPolygon(fp, new Array<number>(n).fill(3)), field = insetPolygon(fp, new Array<number>(n).fill(36));
  if (!rim || !field) {
    E.face(fp.map((p) => [p[0], y1, p[1]] as V3), UP, CLS.RoofFlat, T.roof);
    return;
  }
  const yf = y0 + 2;
  for (let i = 0; i < n; i++) {
    const j = (i + 1) % n;
    E.face([[fp[i]![0], y1, fp[i]![1]], [fp[j]![0], y1, fp[j]![1]], [rim[j]![0], y1, rim[j]![1]], [rim[i]![0], y1, rim[i]![1]]], UP, CLS.Trim, T.trim);
    const a: V3 = [rim[i]![0], y1, rim[i]![1]], c: V3 = [rim[j]![0], y1, rim[j]![1]], d: V3 = [field[j]![0], yf, field[j]![1]], e: V3 = [field[i]![0], yf, field[i]![1]];
    const nr = outward(fp[i]!, fp[j]!);
    const run = 33, drop = y1 - yf, k = Math.hypot(run, drop);
    E.face([a, c, d, e], [(-nr[0] * drop) / k, run / k, (-nr[2] * drop) / k], CLS.Trim, SLAB);
  }
  const tris = earClip(field as Array<[number, number]>);
  for (let t = 0; t < tris.length; t += 3) {
    E.face([field[tris[t]!]!, field[tris[t + 1]!]!, field[tris[t + 2]!]!].map((p) => [p[0], yf, p[1]] as V3), UP, CLS.Trim, FIELD);
  }
}

function polyArea(fp: readonly P2[]): number {
  let a = 0;
  for (let i = 0; i < fp.length; i++) {
    const p = fp[i]!, q = fp[(i + 1) % fp.length]!;
    a += p[0] * q[1] - q[0] * p[1];
  }
  return Math.abs(a) / 2;
}

// ---------------------------------------------------------------------------------------------
// Street level: awnings, signs, canopies
// ---------------------------------------------------------------------------------------------

function emitStreetDetail(E: Emitter, b: BuildingPlan, S: FacadeStyle, T: Tints, walls: Wall[], rng: Rng, use: number, lod: number): void {
  const g = b.groundY;
  const gf = E.gf;
  const retail = use === USE_CODE.shop || use === USE_CODE.restaurant;
  for (const w of walls) {
    if (w.facing !== FACING.Street) continue;
    const ux = (w.q[0] - w.p[0]) / w.len, uz = (w.q[1] - w.p[1]) / w.len;
    const nx = w.n[0], nz = w.n[2];
    // Point on the wall plane at `u` metres along it, pushed `out` metres off the wall.
    const P = (u: number, out: number, y: number): V3 => [w.p[0] + ux * u + nx * out, y, w.p[1] + uz * u + nz * out];
    if (retail && w.units > 0 && gf >= 3.6) {
      for (let k = 0; k < w.units; k++) {
        const u0 = S.edge + k * w.unitW + SHOPFRONT.pier, u1 = S.edge + (k + 1) * w.unitW - SHOPFRONT.pier;
        if (u1 - u0 < 1.6) continue;
        const yTop = g + gf - SHOPFRONT.fascia;
        const awning = rng.chance(S.awning), fabricI = rng.int(0, FABRICS.length - 1), sign = signOf(w.sign, k);
        if (awning && lod === 0) {
          // Fabric awning with a valance; drawn from both sides (people walk under it).
          const fabric = linear(FABRICS[fabricI]!);
          const reach = 1.25, drop = 0.5, val = 0.22;
          const a = P(u0, 0.02, yTop - 0.05), c = P(u1, 0.02, yTop - 0.05), d = P(u1, reach, yTop - drop), e = P(u0, reach, yTop - drop);
          const kk = Math.hypot(reach, drop - 0.05);
          const n: V3 = [(nx * (drop - 0.05)) / kk, reach / kk, (nz * (drop - 0.05)) / kk];
          const uvA = (p: V3): [number, number] => [(p[0] - w.p[0]) * ux + (p[2] - w.p[1]) * uz, yTop - p[1]];
          E.face2([a, c, d, e], n, CLS.Awning, fabric, uvA);
          E.face2([e, d, [d[0], d[1] - val, d[2]], [e[0], e[1] - val, e[2]]], w.n, CLS.Awning, fabric, uvA);
        }
        signBoard(E, w, P, u0, u1, g + gf - SHOPFRONT.fascia / 2, sign, lod === 0);
      }
    }
    // Entrance canopy for lobbies, banks and civic buildings.
    if (lod === 0 && w.doorU >= 0 && (use === USE_CODE.office_lobby || use === USE_CODE.hotel_lobby || use === USE_CODE.bank || use === USE_CODE.civic || use === USE_CODE.transport) && gf >= 3.6) {
      const half = Math.min(3.4, w.len / 2 - 0.6, w.doorU - 0.3, w.len - w.doorU - 0.3);
      if (half > 1.4) {
        const reach = use === USE_CODE.hotel_lobby ? 4.2 : 2.6, yc = g + Math.min(gf - 0.75, 3.6), th = 0.2;
        const a = P(w.doorU - half, 0, yc), c = P(w.doorU + half, 0, yc), d = P(w.doorU + half, reach, yc), e = P(w.doorU - half, reach, yc);
        const lower = (p: V3): V3 => [p[0], p[1] - th, p[2]];
        E.face([a, c, d, e], UP, CLS.Trim, DARK_METAL);
        E.face([a, c, d, e].map(lower), DOWN, CLS.Trim, T.trim);
        E.face([e, d, lower(d), lower(e)], w.n, CLS.Trim, DARK_METAL);
        E.face([a, e, lower(e), lower(a)], [-ux, 0, -uz], CLS.Trim, DARK_METAL);
        E.face([c, d, lower(d), lower(c)], [ux, 0, uz], CLS.Trim, DARK_METAL);
        if (use === USE_CODE.hotel_lobby) {
          for (const s of [-1, 1]) {
            const o = P(w.doorU + s * (half - 0.3), reach - 0.3, 0);
            E.box(o[0], o[2], ux, uz, 0.1, 0.1, g, yc - th, CLS.Metal, DARK_METAL);
          }
        }
      }
    }
  }
}

/**
 * A shop's sign: a board across the whole unit in the sign's own background colour, with the
 * lettering (a 4 : 1 cell of the sign atlas) in the middle. The surface coordinate runs from 0
 * to 1 across the lettering and beyond it on the board either side, where the material repeats
 * the cell's edge. Text must read left to right from the street and u runs right to left seen
 * from outside, so the board's left edge is its high-u end.
 */
function signBoard(E: Emitter, w: Wall, P: (u: number, out: number, y: number) => V3, u0: number, u1: number, yc: number, sign: number, box: boolean): void {
  const width = u1 - u0;
  if (width < 1.3) return;
  const sw = Math.min(width - 0.2, 0.62 * 4), hh = sw / 8;
  const over = width / 2 / sw;
  const left = u1, right = u0;
  const q0 = P(left, 0.1, yc - hh), q1 = P(right, 0.1, yc - hh), q2 = P(right, 0.1, yc + hh), q3 = P(left, 0.1, yc + hh);
  const uvS = new Map<V3, [number, number]>([[q0, [0.5 - over, 0]], [q1, [0.5 + over, 0]], [q2, [0.5 + over, 1]], [q3, [0.5 - over, 1]]]);
  E.face([q0, q1, q2, q3], w.n, CLS.Sign, [1, 1, 1], (p) => uvS.get(p)!, sign);
  if (!box) return;
  const ux = (w.q[0] - w.p[0]) / w.len, uz = (w.q[1] - w.p[1]) / w.len;
  const r0 = P(left, 0, yc - hh), r1 = P(right, 0, yc - hh), r2 = P(right, 0, yc + hh), r3 = P(left, 0, yc + hh);
  E.face([q3, q2, r2, r3], UP, CLS.Metal, DARK_METAL);
  E.face([q0, q1, r1, r0], DOWN, CLS.Metal, DARK_METAL);
  E.face([q0, q3, r3, r0], [ux, 0, uz], CLS.Metal, DARK_METAL);
  E.face([q1, q2, r2, r1], [-ux, 0, -uz], CLS.Metal, DARK_METAL);
}

// ---------------------------------------------------------------------------------------------
// Balconies
// ---------------------------------------------------------------------------------------------

function emitBalconies(E: Emitter, b: BuildingPlan, S: FacadeStyle, T: Tints, part: BuildingPart, walls: Wall[]): void {
  const g = b.groundY;
  const k = S.balcony;
  const off = Math.floor(E.seed * k);
  const glassRail = S.wall === LAYER.Cladding || S.wall === LAYER.Concrete;
  const floors = Math.floor((part.y1 - g - E.gf) / E.fl + 0.01);
  const depth = 1.25, th = 0.16, rail = 1.05;
  let budget = 220;
  for (const w of walls) {
    if (w.facing !== FACING.Street || w.bays <= 0 || w.bayW < 2.2) continue;
    const ux = (w.q[0] - w.p[0]) / w.len, uz = (w.q[1] - w.p[1]) / w.len;
    const nx = w.n[0], nz = w.n[2];
    const P = (u: number, out: number, y: number): V3 => [w.p[0] + ux * u + nx * out, y, w.p[1] + uz * u + nz * out];
    for (let col = 0; col < w.bays; col++) {
      if ((col + off) % k !== 0) continue;
      const u0 = S.edge + col * w.bayW + w.bayW * 0.1, u1 = S.edge + (col + 1) * w.bayW - w.bayW * 0.1;
      for (let r = 0; r < floors; r++) {
        if (--budget < 0) return;
        const y = g + E.gf + r * E.fl;
        const a = P(u0, 0, y), c = P(u1, 0, y), d = P(u1, depth, y), e = P(u0, depth, y);
        const lower = (p: V3): V3 => [p[0], p[1] - th, p[2]];
        const raise = (p: V3): V3 => [p[0], p[1] + rail, p[2]];
        E.face([a, c, d, e], UP, CLS.Trim, SLAB);
        E.face([a, c, d, e].map(lower), DOWN, CLS.Trim, T.trim);
        E.face([e, d, lower(d), lower(e)], w.n, CLS.Trim, T.trim);
        E.face([a, e, lower(e), lower(a)], [-ux, 0, -uz], CLS.Trim, T.trim);
        E.face([c, d, lower(d), lower(c)], [ux, 0, uz], CLS.Trim, T.trim);
        // Rails: front and both sides; fa = (metres along the rail, height above the slab).
        const cls = glassRail ? CLS.Glass : CLS.Railing;
        const tint = glassRail ? RAIL_GLASS : RAIL;
        const along = (o: V3) => (p: V3): [number, number] => [Math.hypot(p[0] - o[0], p[2] - o[2]), p[1] - y];
        E.face2([e, d, raise(d), raise(e)], w.n, cls, tint, along(e), rail);
        E.face2([a, e, raise(e), raise(a)], [-ux, 0, -uz], cls, tint, along(a), rail);
        E.face2([c, d, raise(d), raise(c)], [ux, 0, uz], cls, tint, along(c), rail);
      }
    }
  }
}
