/**
 * Road meshing for one streamed cell (pure, runs in the cell workers).
 *
 * Ownership rules make cells independent and seamless: a centreline segment belongs to the cell
 * holding its midpoint, a junction / cul-de-sac / pier / portal to the cell holding its point.
 * Cross-sections at shared points are computed identically by every cell (mitred on the mean
 * direction of the two segments; at a two-edge joint on the mean direction of both edges), so
 * ribbons from neighbouring cells meet exactly.
 *
 * Layers (each one draw call per cell):
 *   road    carriageways and junction surfaces. Per vertex: lateral offset u and arc length s
 *           (`lane`), plus the edge's marking parameters (`mark`, `mark2`); the road shader
 *           paints lane lines, centre lines, edge lines, stop bars and crosswalks from them, so
 *           markings cost no geometry and can never z-fight.
 *   walk    sidewalks (raised CURB m) with curb faces, corner pieces around curb returns,
 *           cul-de-sac rings.
 *   struct  bridge / viaduct parapets, fascias and undersides, piers with cap beams, freeway
 *           median barriers, tunnel shells and portal headwalls.
 *
 * Ribbons are trimmed at junctions (by the junction radius) and at cul-de-sacs (where the
 * carriageway meets the bulb circle); junction polygons fill the gap with curb returns
 * (quadratic Béziers between neighbouring arms), so no two road surfaces overlap.
 *
 * Physics output: a trimesh of the surfaces the terrain heightfield does not carry (sidewalk
 * tops and curbs, deck and tunnel carriageways, junctions on decks) and oriented boxes for
 * parapets, barriers, piers and tunnel walls.
 */
import type { RoadEdge, RoadNode } from '../../../shared/world/gen/roadTypes';
import type { WorldCell, WorldData } from '../../../shared/world/gen/world';
import { MeshBuilder, type MeshData } from './meshBuilder';

/** Road meshes exist up to this LOD (coarser cells rely on the far overlay). */
export const ROAD_MAX_LOD = 2;
/** Sidewalk height above the carriageway (m). */
export const CURB = 0.15;
/** Structure dimensions (m). */
const DECK_DEPTH = 1.7;
const PARAPET_H = 1.05;
const PARAPET_T = 0.4;
/** Tunnel tube: clear height above the road and wall / roof thickness (m). */
export const TUBE_H = 6.5;
const TUBE_WALL = 3;

/** Half-width (m) of a tunnel tube's outer shell for a corridor half-width. */
export function tubeOuterHalf(corridorHalf: number): number {
  return corridorHalf + 0.5 + TUBE_WALL;
}

/** Marking flags (must match groundMaterials.ts). */
export const MARK = {
  CenterDouble: 1,
  PaintedMedian: 2,
  InnerYellow: 4,
  OuterWhite: 8,
  OneWay: 16,
  StopBars: 32,
  Crosswalks: 64,
  /** Airport pavements (pavementBuild.ts): runway / taxiway markings, concrete instead of asphalt. */
  Runway: 128,
  Taxiway: 256,
  Concrete: 512,
} as const;

export interface RoadBuildResult {
  meshes: Record<string, MeshData>;
  pieces: number;
  /** Collider boxes, 10 floats each (cx, cy, cz, hx, hy, hz, qx, qy, qz, qw). */
  boxes: number[];
  surfaces: { vertices: Float32Array; indices: Uint32Array } | null;
}

interface Frame {
  x: number;
  y: number;
  z: number;
  /** Unit direction along the edge (a → b). */
  tx: number;
  tz: number;
  /** Lateral scale (mitre) applied to offsets. */
  m: number;
}

interface Arm {
  edge: RoadEdge;
  /** Point on the centreline at the trim distance, and the direction leaving the node. */
  px: number;
  py: number;
  pz: number;
  dx: number;
  dz: number;
  hw: number;
  cw: number;
  angle: number;
}

/** Per-cell mesh builders. */
class Layers {
  readonly road = new MeshBuilder({ normal: 3, lane: 2, mark: 4, mark2: 4 }, 2048);
  readonly walk = new MeshBuilder({ normal: 3 }, 2048);
  readonly struct = new MeshBuilder({ normal: 3 }, 1024);
  readonly tube = new MeshBuilder({ normal: 3 }, 256);
  readonly phys = new MeshBuilder({}, 1024);
  readonly boxes: number[] = [];
  readonly rN = this.road.slot('normal');
  readonly rLane = this.road.slot('lane');
  readonly rMark = this.road.slot('mark');
  readonly rMark2 = this.road.slot('mark2');
  readonly wN = this.walk.slot('normal');
  readonly sN = this.struct.slot('normal');
  readonly tN = this.tube.slot('normal');
  constructor(
    readonly ox: number,
    readonly oz: number,
    readonly visual: boolean,
    readonly physics: boolean,
    readonly lod: number,
  ) {}
}

const fA: Frame = { x: 0, y: 0, z: 0, tx: 1, tz: 0, m: 1 };
const fB: Frame = { x: 0, y: 0, z: 0, tx: 1, tz: 0, m: 1 };

/** Build the road, sidewalk and structure meshes (lod ≥ 0) and/or physics data of a cell. */
export function buildRoads(world: WorldData, cell: WorldCell, lod: number, physics: boolean): RoadBuildResult {
  const L = new Layers(cell.x0, cell.z0, lod >= 0, physics, lod);
  const net = world.roads;
  let pieces = 0;
  for (const id of cell.edges) {
    const e = net.edges[id]!;
    const na = net.nodes[e.a]!, nb = net.nodes[e.b]!;
    const ta = trimAt(na, e), tb = trimAt(nb, e);
    const mark = markParams(e, na, nb, ta, tb);
    const p = e.pts;
    const n = p.length / 3;
    for (let i = 0; i < n - 1; i++) {
      const mx = (p[i * 3]! + p[i * 3 + 3]!) / 2, mz = (p[i * 3 + 2]! + p[i * 3 + 5]!) / 2;
      if (mx < cell.x0 || mx >= cell.x1 || mz < cell.z0 || mz >= cell.z1) continue;
      const s0 = e.cum[i]!, s1 = e.cum[i + 1]!;
      if (s1 <= ta || s0 >= e.length - tb) continue;
      if (s0 < ta) clipFrame(e, i, ta, fA);
      else frameAt(world, e, i, fA);
      if (s1 > e.length - tb) clipFrame(e, i, e.length - tb, fB);
      else frameAt(world, e, i + 1, fB);
      const sa = Math.max(s0, ta), sb = Math.min(s1, e.length - tb);
      segment(L, world, e, fA, fB, sa, sb, mark);
      pieces++;
    }
    if (e.structure === 'bridge' || e.structure === 'viaduct') piers(L, world, e, cell);
  }
  // Junctions, cul-de-sacs and tunnel portals owned by this cell.
  for (const id of cell.edges) {
    const e = net.edges[id]!;
    for (const nid of [e.a, e.b]) {
      const node = net.nodes[nid]!;
      if (node.x < cell.x0 || node.x >= cell.x1 || node.z < cell.z0 || node.z >= cell.z1) continue;
      // Handle each node once: from its lowest incident edge id present in this cell.
      if (node.edges.some((o) => o < id && cell.edges.includes(o))) continue;
      if (node.culDeSac) bulb(L, world, node);
      else if (node.edges.length >= 3) junction(L, world, node);
      const tunnels = node.edges.filter((o) => net.edges[o]!.structure === 'tunnel').length;
      if (tunnels > 0 && tunnels < node.edges.length) portal(L, world, node);
    }
  }
  const meshes: Record<string, MeshData> = {};
  if (L.visual) {
    const r = L.road.finish();
    if (r) meshes.road = r;
    const w = L.walk.finish();
    if (w) meshes.walk = w;
    const s = L.struct.finish();
    if (s) meshes.struct = s;
    const t = L.tube.finish();
    if (t) meshes.tube = t;
  }
  let surfaces: RoadBuildResult['surfaces'] = null;
  if (physics) {
    const ph = L.phys.finish();
    if (ph) surfaces = { vertices: ph.attributes.position!.array, indices: Uint32Array.from(ph.index) };
  }
  return { meshes, pieces, boxes: L.boxes, surfaces };
}

// ---------------------------------------------------------------------------------------------
// Frames and trims
// ---------------------------------------------------------------------------------------------

/** Distance (m) from a node at which an edge's own ribbon starts. */
export function trimAt(node: RoadNode, e: RoadEdge): number {
  if (node.culDeSac) return Math.min(e.length * 0.45, Math.sqrt(Math.max(0, node.radius * node.radius - e.halfWidth * e.halfWidth)));
  if (node.edges.length >= 3) return Math.min(node.radius, e.length * 0.45);
  return 0;
}

/** Mitred frame at point i; at a two-edge joint the direction is shared with the other edge. */
function frameAt(world: WorldData, e: RoadEdge, i: number, out: Frame): Frame {
  const p = e.pts;
  const n = p.length / 3;
  let dx = 0, dz = 0;
  let sx = 0, sz = 0; // a segment direction for the mitre
  if (i > 0) {
    const ax = p[i * 3]! - p[i * 3 - 3]!, az = p[i * 3 + 2]! - p[i * 3 - 1]!;
    const l = Math.hypot(ax, az) || 1;
    dx += ax / l;
    dz += az / l;
    sx = ax / l;
    sz = az / l;
  }
  if (i < n - 1) {
    const bx = p[i * 3 + 3]! - p[i * 3]!, bz = p[i * 3 + 5]! - p[i * 3 + 2]!;
    const l = Math.hypot(bx, bz) || 1;
    dx += bx / l;
    dz += bz / l;
    sx = bx / l;
    sz = bz / l;
  }
  if (i === 0 || i === n - 1) {
    const node = world.roads.nodes[i === 0 ? e.a : e.b]!;
    if (node.edges.length === 2 && !node.culDeSac) {
      const other = world.roads.edges[node.edges[0] === e.id ? node.edges[1]! : node.edges[0]!]!;
      if (other && other.id !== e.id) {
        const q = other.pts;
        const k = other.a === node.id ? 1 : q.length / 3 - 2;
        let ox = q[k * 3]! - node.x, oz = q[k * 3 + 2]! - node.z; // leaving the node along `other`
        const l = Math.hypot(ox, oz) || 1;
        ox /= l;
        oz /= l;
        // Continue through the node: at e's start, `other` comes in (−o); at e's end it goes out (+o).
        if (i === 0) {
          dx -= ox;
          dz -= oz;
        } else {
          dx += ox;
          dz += oz;
        }
      }
    }
  }
  const l = Math.hypot(dx, dz) || 1;
  out.tx = dx / l;
  out.tz = dz / l;
  const c = out.tx * sx + out.tz * sz;
  out.m = 1 / Math.max(0.55, c || 1);
  out.x = p[i * 3]!;
  out.y = p[i * 3 + 1]!;
  out.z = p[i * 3 + 2]!;
  return out;
}

/** Frame at arc length s inside segment i (no mitre). */
function clipFrame(e: RoadEdge, i: number, s: number, out: Frame): Frame {
  const p = e.pts;
  const s0 = e.cum[i]!, s1 = e.cum[i + 1]!;
  const t = s1 > s0 ? (s - s0) / (s1 - s0) : 0;
  const ax = p[i * 3]!, ay = p[i * 3 + 1]!, az = p[i * 3 + 2]!;
  const bx = p[i * 3 + 3]!, by = p[i * 3 + 4]!, bz = p[i * 3 + 5]!;
  const l = Math.hypot(bx - ax, bz - az) || 1;
  out.tx = (bx - ax) / l;
  out.tz = (bz - az) / l;
  out.m = 1;
  out.x = ax + (bx - ax) * t;
  out.y = ay + (by - ay) * t;
  out.z = az + (bz - az) * t;
  return out;
}

// ---------------------------------------------------------------------------------------------
// Markings
// ---------------------------------------------------------------------------------------------

/** [laneWidth, inner, lanesF + 16·lanesB, flags] and [crossA, crossB, barA, barB] (s values, −1 = none). */
function markParams(e: RoadEdge, na: RoadNode, nb: RoadNode, ta: number, tb: number): { m1: number[]; m2: number[] } {
  const s = e.section;
  let flags = 0;
  let inner = s.median / 2 + s.innerShoulder;
  if (e.oneWay) {
    flags |= MARK.OneWay;
    inner = (e.lanesF * s.laneWidth) / 2 + (s.innerShoulder - s.outerShoulder) / 2;
    if (e.cls === 'ramp' || e.cls === 'freeway' || e.cls === 'highway') flags |= MARK.InnerYellow | MARK.OuterWhite;
  } else {
    switch (e.cls) {
      case 'freeway':
        flags |= MARK.InnerYellow | MARK.OuterWhite;
        break;
      case 'highway':
      case 'mountain':
        flags |= MARK.CenterDouble | MARK.OuterWhite;
        break;
      case 'arterial':
        flags |= MARK.PaintedMedian | MARK.OuterWhite;
        break;
      case 'collector':
        flags |= MARK.CenterDouble;
        break;
      default:
        break;
    }
  }
  const urban = s.sidewalk > 0;
  let crossA = -1, crossB = -1, barA = -1, barB = -1;
  const controlled = (node: RoadNode, dir: 1 | -1) => {
    if (node.kind !== 'junction' || node.edges.length < 3) return false;
    const ap = node.approaches.find((a) => a.edge === e.id && a.dir === dir);
    if (!ap) return false;
    return node.control === 'signal' || ap.yields;
  };
  if (urban && na.kind === 'junction' && na.edges.length >= 3) crossA = ta;
  if (urban && nb.kind === 'junction' && nb.edges.length >= 3) crossB = e.length - tb;
  const apB = nb.approaches.find((a) => a.edge === e.id && a.dir === 1);
  const apA = na.approaches.find((a) => a.edge === e.id && a.dir === -1);
  if (controlled(nb, 1) && apB) barB = e.length - Math.max(apB.stopLine, tb + (crossB >= 0 ? 3.8 : 0.4));
  if (!e.oneWay && controlled(na, -1) && apA) barA = Math.max(apA.stopLine, ta + (crossA >= 0 ? 3.8 : 0.4));
  if (crossA >= 0 || crossB >= 0) flags |= MARK.Crosswalks;
  if (barA >= 0 || barB >= 0) flags |= MARK.StopBars;
  return { m1: [s.laneWidth, inner, e.lanesF + 16 * e.lanesB, flags], m2: [crossA, crossB, barA, barB] };
}

// ---------------------------------------------------------------------------------------------
// Segments: carriageway, sidewalks, deck, barrier, tube
// ---------------------------------------------------------------------------------------------

function segment(L: Layers, world: WorldData, e: RoadEdge, a: Frame, b: Frame, sa: number, sb: number, mark: { m1: number[]; m2: number[] }): void {
  const hw = e.halfWidth, cw = e.corridorHalf;
  const sw = e.section.sidewalk;
  const deck = e.structure === 'bridge' || e.structure === 'viaduct';
  const tunnel = e.structure === 'tunnel';
  if (L.visual) {
    const R = L.road;
    const v0 = roadVertex(L, a, -hw, sa, mark), v1 = roadVertex(L, a, hw, sa, mark);
    const v2 = roadVertex(L, b, hw, sb, mark), v3 = roadVertex(L, b, -hw, sb, mark);
    // left(a) → right(a) → right(b) → left(b) is counter-clockwise seen from above.
    R.quad(v0, v1, v2, v3);
    // Normal = right × along (points up).
    const rx = -a.tz, rz = a.tx;
    const gx = b.x - a.x, gy = b.y - a.y, gz = b.z - a.z;
    let nx = -rz * gy, ny = rz * gx - rx * gz, nz = rx * gy;
    const nl = Math.hypot(nx, ny, nz) || 1;
    nx /= nl;
    ny /= nl;
    nz /= nl;
    if (ny < 0) {
      nx = -nx;
      ny = -ny;
      nz = -nz;
    }
    for (const v of [v0, v1, v2, v3]) R.set(L.rN, v, nx, ny, nz);
  }
  if (L.physics && deck) physQuad(L, a, b, -hw, hw, 0);
  // Tunnels: the floor runs wall to wall (the terrain has a hole around the tube near portals).
  if (L.physics && tunnel) physQuad(L, a, b, -(cw + 0.5), cw + 0.5, 0);
  if (sw > 0) {
    for (const side of [-1, 1]) {
      const u0 = side * hw, u1 = side * cw;
      if (L.visual) {
        // Curb face (faces the carriageway), top, outer face down to below the terrain.
        wallStrip(L, L.walk, L.wN, a, b, u0, 0, CURB, -side);
        topStrip(L, L.walk, L.wN, a, b, u0, u1, CURB);
        if (!deck) wallStrip(L, L.walk, L.wN, a, b, u1, CURB, -0.5, side);
      }
      if (L.physics) {
        physQuad(L, a, b, u0, u1, CURB);
        physWall(L, a, b, u0, 0, CURB);
      }
    }
  }
  if (deck) {
    const top = sw > 0 ? CURB : 0;
    const outer = cw + PARAPET_T;
    for (const side of [-1, 1]) {
      if (L.visual) {
        wallStrip(L, L.struct, L.sN, a, b, side * cw, top, PARAPET_H, -side);
        topStrip(L, L.struct, L.sN, a, b, side * cw, side * outer, PARAPET_H);
        wallStrip(L, L.struct, L.sN, a, b, side * outer, PARAPET_H, -DECK_DEPTH, side);
      }
      if (L.physics) segmentBox(L, a, b, side * (cw + PARAPET_T / 2), top + (PARAPET_H - top) / 2, PARAPET_T / 2, (PARAPET_H - top) / 2 + 0.05);
    }
    if (L.visual) topStrip(L, L.struct, L.sN, a, b, outer, -outer, -DECK_DEPTH, true);
  }
  if (e.cls === 'freeway' && !e.oneWay && e.section.median >= 2 && !tunnel) barrier(L, a, b);
  if (tunnel) tube(L, a, b, cw, sw > 0 ? cw : hw);
}

function roadVertex(L: Layers, f: Frame, u: number, s: number, mark: { m1: number[]; m2: number[] }): number {
  const R = L.road;
  const v = R.v(f.x - f.tz * u * f.m - L.ox, f.y, f.z + f.tx * u * f.m - L.oz);
  R.set(L.rLane, v, u, s);
  R.set(L.rMark, v, mark.m1[0]!, mark.m1[1]!, mark.m1[2]!, mark.m1[3]!);
  R.set(L.rMark2, v, mark.m2[0]!, mark.m2[1]!, mark.m2[2]!, mark.m2[3]!);
  return v;
}

/** Point at lateral offset u (right of the edge direction) and height offset dy, cell-local. */
function at(L: Layers, f: Frame, u: number, dy: number, out: number[]): number[] {
  out[0] = f.x - f.tz * u * f.m - L.ox;
  out[1] = f.y + dy;
  out[2] = f.z + f.tx * u * f.m - L.oz;
  return out;
}

const P0 = [0, 0, 0], P1 = [0, 0, 0], P2 = [0, 0, 0], P3 = [0, 0, 0];

/** Horizontal strip between lateral offsets u0..u1 at height dy (normal up, or down if `down`). */
function topStrip(L: Layers, B: MeshBuilder, nSlot: number, a: Frame, b: Frame, u0: number, u1: number, dy: number, down = false): void {
  at(L, a, u0, dy, P0);
  at(L, a, u1, dy, P1);
  at(L, b, u1, dy, P2);
  at(L, b, u0, dy, P3);
  quadN(B, nSlot, P0, P1, P2, P3, down ? -1 : 1);
}

/** Vertical strip at lateral offset u from height y0 to y1, facing `face` (±1 = right/left of a→b). */
function wallStrip(L: Layers, B: MeshBuilder, nSlot: number, a: Frame, b: Frame, u: number, y0: number, y1: number, face: number): void {
  at(L, a, u, y0, P0);
  at(L, b, u, y0, P1);
  at(L, b, u, y1, P2);
  at(L, a, u, y1, P3);
  quadFacing(B, nSlot, P0, P1, P2, P3, -a.tz * face, a.tx * face);
}

/** Add a quad (4 new vertices) with a flat normal whose y has sign `up` (+1 / −1). */
function quadN(B: MeshBuilder, nSlot: number, p0: number[], p1: number[], p2: number[], p3: number[], up: number): void {
  const ux = p1[0]! - p0[0]!, uy = p1[1]! - p0[1]!, uz = p1[2]! - p0[2]!;
  const vx = p3[0]! - p0[0]!, vy = p3[1]! - p0[1]!, vz = p3[2]! - p0[2]!;
  let nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
  const l = Math.hypot(nx, ny, nz) || 1;
  nx /= l;
  ny /= l;
  nz /= l;
  const flip = ny * up < 0;
  emitQuad(B, nSlot, p0, p1, p2, p3, flip ? -nx : nx, flip ? -ny : ny, flip ? -nz : nz, flip);
}

/** Add a quad whose normal faces the horizontal direction (fx, fz). */
function quadFacing(B: MeshBuilder, nSlot: number, p0: number[], p1: number[], p2: number[], p3: number[], fx: number, fz: number): void {
  const ux = p1[0]! - p0[0]!, uy = p1[1]! - p0[1]!, uz = p1[2]! - p0[2]!;
  const vx = p3[0]! - p0[0]!, vy = p3[1]! - p0[1]!, vz = p3[2]! - p0[2]!;
  let nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
  const l = Math.hypot(nx, ny, nz) || 1;
  nx /= l;
  ny /= l;
  nz /= l;
  const flip = nx * fx + nz * fz < 0;
  emitQuad(B, nSlot, p0, p1, p2, p3, flip ? -nx : nx, flip ? -ny : ny, flip ? -nz : nz, flip);
}

/** Emit p0..p3 with normal n; winding follows the normal (counter-clockwise seen from its side). */
function emitQuad(B: MeshBuilder, nSlot: number, p0: number[], p1: number[], p2: number[], p3: number[], nx: number, ny: number, nz: number, flip: boolean): void {
  const a = B.v(p0[0]!, p0[1]!, p0[2]!), b = B.v(p1[0]!, p1[1]!, p1[2]!), c = B.v(p2[0]!, p2[1]!, p2[2]!), d = B.v(p3[0]!, p3[1]!, p3[2]!);
  for (const v of [a, b, c, d]) B.set(nSlot, v, nx, ny, nz);
  // a → b → c → d is counter-clockwise seen from the side of (p1 − p0) × (p3 − p0); `flip`
  // means the wanted normal is the opposite one.
  if (flip) B.quad(a, d, c, b);
  else B.quad(a, b, c, d);
}

function physQuad(L: Layers, a: Frame, b: Frame, u0: number, u1: number, dy: number): void {
  const P = L.phys;
  at(L, a, u0, dy, P0);
  at(L, a, u1, dy, P1);
  at(L, b, u1, dy, P2);
  at(L, b, u0, dy, P3);
  const i0 = P.v(P0[0]!, P0[1]!, P0[2]!), i1 = P.v(P1[0]!, P1[1]!, P1[2]!), i2 = P.v(P2[0]!, P2[1]!, P2[2]!), i3 = P.v(P3[0]!, P3[1]!, P3[2]!);
  P.quad(i0, i1, i2, i3);
}

function physWall(L: Layers, a: Frame, b: Frame, u: number, y0: number, y1: number): void {
  const P = L.phys;
  at(L, a, u, y0, P0);
  at(L, b, u, y0, P1);
  at(L, b, u, y1, P2);
  at(L, a, u, y1, P3);
  const i0 = P.v(P0[0]!, P0[1]!, P0[2]!), i1 = P.v(P1[0]!, P1[1]!, P1[2]!), i2 = P.v(P2[0]!, P2[1]!, P2[2]!), i3 = P.v(P3[0]!, P3[1]!, P3[2]!);
  P.quad(i0, i1, i2, i3);
}

/** Collider box along a segment at lateral offset u, centred dy above the deck. */
function segmentBox(L: Layers, a: Frame, b: Frame, u: number, dy: number, hu: number, hy: number): void {
  const ax = a.x - a.tz * u, az = a.z + a.tx * u, bx = b.x - b.tz * u, bz = b.z + b.tx * u;
  const len = Math.hypot(bx - ax, bz - az);
  if (len < 0.05) return;
  pushBox(L.boxes, (ax + bx) / 2 - L.ox, (a.y + b.y) / 2 + dy, (az + bz) / 2 - L.oz, len / 2 + 0.1, hy, hu, Math.atan2(-(bz - az), bx - ax), Math.atan2(b.y - a.y, len));
}

/** Oriented box: local +x rotated by yaw about +y (yaw = atan2(−dz, dx)), pitched about local z. */
export function pushBox(out: number[], cx: number, cy: number, cz: number, hx: number, hy: number, hz: number, yaw: number, pitch = 0): void {
  const sy = Math.sin(yaw / 2), cy2 = Math.cos(yaw / 2), sp = Math.sin(pitch / 2), cp = Math.cos(pitch / 2);
  out.push(cx, cy, cz, hx, hy, hz, sy * sp, sy * cp, cy2 * sp, cy2 * cp);
}

/** Freeway median: a concrete safety-shape barrier along the centreline. */
function barrier(L: Layers, a: Frame, b: Frame): void {
  if (L.visual && L.lod <= 1) {
    const S = L.struct, n = L.sN;
    // Profile: base half-width 0.3, top half-width 0.12, height 0.85.
    for (const side of [-1, 1]) {
      at(L, a, side * 0.3, 0, P0);
      at(L, b, side * 0.3, 0, P1);
      at(L, b, side * 0.12, 0.85, P2);
      at(L, a, side * 0.12, 0.85, P3);
      quadFacing(S, n, P0, P1, P2, P3, -a.tz * side, a.tx * side);
    }
    topStrip(L, S, n, a, b, -0.12, 0.12, 0.85);
  }
  if (L.physics) segmentBox(L, a, b, 0, 0.45, 0.25, 0.45);
}

/** Tunnel shell around a segment: inner walls and ceiling (inside faces), thick outer box. */
function tube(L: Layers, a: Frame, b: Frame, cw: number, floorFrom: number): void {
  const wi = cw + 0.5, wo = wi + TUBE_WALL;
  if (L.visual) {
    const T = L.tube, n = L.tN;
    // Floor strips between the paved corridor and the walls.
    for (const side of [-1, 1]) topStrip(L, T, n, a, b, side * floorFrom, side * wi, 0);
    for (const side of [-1, 1]) {
      wallStrip(L, T, n, a, b, side * wi, -0.5, TUBE_H, -side);
      wallStrip(L, T, n, a, b, side * wo, -1.5, TUBE_H + 1, side);
    }
    topStrip(L, T, n, a, b, -wi, wi, TUBE_H, true);
    topStrip(L, T, n, a, b, -wo, wo, TUBE_H + 1);
  }
  if (L.physics) {
    for (const side of [-1, 1]) segmentBox(L, a, b, side * (wi + 0.5), TUBE_H / 2, 0.5, TUBE_H / 2 + 0.5);
    segmentBox(L, a, b, 0, TUBE_H + 0.5, wi + 1, 0.5);
  }
}

/** Piers under bridge and viaduct decks, every `spacing` m of arc length, owned by position. */
function piers(L: Layers, world: WorldData, e: RoadEdge, cell: WorldCell): void {
  const spacing = e.structure === 'viaduct' ? 34 : 42;
  const first = 12;
  if (e.length < first * 2) return;
  const count = Math.max(1, Math.round((e.length - 2 * first) / spacing));
  const step = (e.length - 2 * first) / count;
  const pt = { x: 0, y: 0, z: 0, tx: 0, tz: 0 };
  for (let k = 0; k <= count; k++) {
    const s = first + k * step;
    edgePoint(e, s, pt);
    if (pt.x < cell.x0 || pt.x >= cell.x1 || pt.z < cell.z0 || pt.z >= cell.z1) continue;
    const top = pt.y - DECK_DEPTH;
    let ground = world.groundHeight(pt.x, pt.z);
    const water = world.waterLevel(pt.x, pt.z);
    if (water !== null && ground < water) ground = Math.min(ground, water - 0.5);
    if (top - ground < 1.5) continue;
    const yaw = Math.atan2(-pt.tz, pt.tx);
    const cw = e.corridorHalf + PARAPET_T;
    // Cap beam across the deck, columns under it.
    const capH = 0.9;
    const cols = cw > 14 ? 3 : cw > 7 ? 2 : 1;
    const rx = -pt.tz, rz = pt.tx;
    if (L.visual && L.lod <= 2) {
      boxMesh(L.struct, L.sN, pt.x - L.ox, top - capH / 2, pt.z - L.oz, 1.1, capH / 2, cw * 0.92, yaw);
      for (let c = 0; c < cols; c++) {
        const u = cols === 1 ? 0 : (c / (cols - 1) - 0.5) * 2 * cw * 0.62;
        const h = top - capH - ground;
        boxMesh(L.struct, L.sN, pt.x + rx * u - L.ox, ground + h / 2, pt.z + rz * u - L.oz, 0.8, h / 2 + 0.3, 0.8, yaw);
      }
    }
    if (L.physics) {
      for (let c = 0; c < cols; c++) {
        const u = cols === 1 ? 0 : (c / (cols - 1) - 0.5) * 2 * cw * 0.62;
        const h = top - capH - ground;
        pushBox(L.boxes, pt.x + rx * u - L.ox, ground + h / 2, pt.z + rz * u - L.oz, 0.8, h / 2 + 0.3, 0.8, yaw);
      }
    }
  }
}

function edgePoint(e: RoadEdge, s: number, out: { x: number; y: number; z: number; tx: number; tz: number }): void {
  const n = e.cum.length;
  let lo = 0, hi = n - 1;
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1;
    if (e.cum[mid]! <= s) lo = mid;
    else hi = mid;
  }
  const p = e.pts;
  const seg = e.cum[hi]! - e.cum[lo]!;
  const t = seg > 0 ? Math.min(1, Math.max(0, (s - e.cum[lo]!) / seg)) : 0;
  const dx = p[hi * 3]! - p[lo * 3]!, dz = p[hi * 3 + 2]! - p[lo * 3 + 2]!;
  const l = Math.hypot(dx, dz) || 1;
  out.tx = dx / l;
  out.tz = dz / l;
  out.x = p[lo * 3]! + dx * t;
  out.y = p[lo * 3 + 1]! + (p[hi * 3 + 1]! - p[lo * 3 + 1]!) * t;
  out.z = p[lo * 3 + 2]! + dz * t;
}

/** A box mesh (24 vertices, flat normals); local +x along yaw (= atan2(−dz, dx)). */
export function boxMesh(B: MeshBuilder, nSlot: number, cx: number, cy: number, cz: number, hx: number, hy: number, hz: number, yaw: number): void {
  const c = Math.cos(yaw), s = Math.sin(yaw);
  // Local axes in world: X = (c, 0, −s), Z = (s, 0, c).
  const corner = (ix: number, iy: number, iz: number, out: number[]) => {
    const lx = ix * hx, lz = iz * hz;
    out[0] = cx + lx * c + lz * s;
    out[1] = cy + iy * hy;
    out[2] = cz - lx * s + lz * c;
    return out;
  };
  const q0 = [0, 0, 0], q1 = [0, 0, 0], q2 = [0, 0, 0], q3 = [0, 0, 0];
  // +x / −x faces
  for (const sx of [-1, 1]) {
    corner(sx, -1, -1, q0);
    corner(sx, -1, 1, q1);
    corner(sx, 1, 1, q2);
    corner(sx, 1, -1, q3);
    quadFacing(B, nSlot, q0, q1, q2, q3, c * sx, -s * sx);
  }
  for (const sz of [-1, 1]) {
    corner(-1, -1, sz, q0);
    corner(1, -1, sz, q1);
    corner(1, 1, sz, q2);
    corner(-1, 1, sz, q3);
    quadFacing(B, nSlot, q0, q1, q2, q3, s * sz, c * sz);
  }
  for (const sy of [-1, 1]) {
    corner(-1, sy, -1, q0);
    corner(1, sy, -1, q1);
    corner(1, sy, 1, q2);
    corner(-1, sy, 1, q3);
    quadN(B, nSlot, q0, q1, q2, q3, sy);
  }
}

// ---------------------------------------------------------------------------------------------
// Junctions and cul-de-sacs
// ---------------------------------------------------------------------------------------------

function arms(world: WorldData, node: RoadNode): Arm[] {
  const out: Arm[] = [];
  const pt = { x: 0, y: 0, z: 0, tx: 0, tz: 0 };
  for (const id of node.edges) {
    const e = world.roads.edges[id]!;
    const t = trimAt(node, e);
    const fromA = e.a === node.id;
    edgePoint(e, fromA ? t : e.length - t, pt);
    const dx = fromA ? pt.tx : -pt.tx, dz = fromA ? pt.tz : -pt.tz;
    out.push({ edge: e, px: pt.x, py: pt.y, pz: pt.z, dx, dz, hw: e.halfWidth, cw: e.corridorHalf, angle: Math.atan2(dz, dx) });
  }
  out.sort((a, b) => a.angle - b.angle);
  return out;
}

/** Junction surface (fan from the centre) with curb returns, sidewalk corners and curb faces. */
function junction(L: Layers, world: WorldData, node: RoadNode): void {
  const A = arms(world, node);
  if (A.length < 2) return;
  const ring: number[][] = []; // boundary points [x, y, z] (world), increasing angle
  const corners: Array<{ inner: number[][]; outer: number[][] | null }> = [];
  for (let k = 0; k < A.length; k++) {
    const a = A[k]!, b = A[(k + 1) % A.length]!;
    const ar = [a.px - a.dz * a.hw, a.py, a.pz + a.dx * a.hw]; // right of a (faces b)
    const al = [a.px + a.dz * a.hw, a.py, a.pz - a.dx * a.hw];
    const bl = [b.px + b.dz * b.hw, b.py, b.pz - b.dx * b.hw]; // left of b (faces a)
    ring.push(al, ar);
    const inner = curbReturn(ar, a.dx, a.dz, bl, b.dx, b.dz);
    for (let i = 1; i < inner.length - 1; i++) ring.push(inner[i]!);
    let outer: number[][] | null = null;
    const swA = a.cw - a.hw, swB = b.cw - b.hw;
    if (swA > 0.3 || swB > 0.3) {
      const ao = [a.px - a.dz * a.cw, a.py, a.pz + a.dx * a.cw];
      const bo = [b.px + b.dz * b.cw, b.py, b.pz - b.dx * b.cw];
      outer = outerCorner(ao, a.dx, a.dz, bo, b.dx, b.dz, inner.length);
    }
    corners.push({ inner, outer });
  }
  const onDeck = node.y - world.groundHeight(node.x, node.z) > 0.6;
  if (L.visual) {
    const R = L.road;
    const c = R.v(node.x - L.ox, node.y, node.z - L.oz);
    junctionVertex(L, c);
    const first = c + 1;
    for (const p of ring) junctionVertex(L, R.v(p[0]! - L.ox, p[1]!, p[2]! - L.oz));
    const n = ring.length;
    for (let i = 0; i < n; i++) R.tri(c, first + ((i + 1) % n), first + i);
    for (const cr of corners) {
      // Curb face along the return, facing the junction centre.
      for (let i = 0; i + 1 < cr.inner.length; i++) {
        const p = cr.inner[i]!, q = cr.inner[i + 1]!;
        P0[0] = p[0]! - L.ox; P0[1] = p[1]!; P0[2] = p[2]! - L.oz;
        P1[0] = q[0]! - L.ox; P1[1] = q[1]!; P1[2] = q[2]! - L.oz;
        P2[0] = P1[0]; P2[1] = q[1]! + CURB; P2[2] = P1[2];
        P3[0] = P0[0]; P3[1] = p[1]! + CURB; P3[2] = P0[2];
        quadFacing(L.walk, L.wN, P0, P1, P2, P3, node.x - (p[0]! + q[0]!) / 2, node.z - (p[2]! + q[2]!) / 2);
      }
      if (cr.outer) cornerPiece(L, cr.inner, cr.outer, node);
    }
  }
  if (L.physics) {
    if (onDeck) {
      const P = L.phys;
      const c = P.v(node.x - L.ox, node.y, node.z - L.oz);
      const first = c + 1;
      for (const p of ring) P.v(p[0]! - L.ox, p[1]!, p[2]! - L.oz);
      for (let i = 0; i < ring.length; i++) P.tri(c, first + ((i + 1) % ring.length), first + i);
    }
    for (const cr of corners) if (cr.outer) cornerPhys(L, cr.inner, cr.outer);
  }
}

function junctionVertex(L: Layers, v: number): void {
  const R = L.road;
  R.set(L.rN, v, 0, 1, 0);
  R.set(L.rLane, v, 0, 0);
  R.set(L.rMark, v, 0, 0, 0, 0);
  R.set(L.rMark2, v, -1, -1, -1, -1);
}

/** Curb return from p (leaving along d1) to q (leaving along d2): quadratic Bézier samples, p..q inclusive. */
function curbReturn(p: number[], d1x: number, d1z: number, q: number[], d2x: number, d2z: number): number[][] {
  const X = lineMeet(p, d1x, d1z, q, d2x, d2z);
  const out: number[][] = [];
  if (!X) {
    out.push(p, q);
    return out;
  }
  const N = 6;
  for (let i = 0; i <= N; i++) {
    const t = i / N, u = 1 - t;
    out.push([u * u * p[0]! + 2 * u * t * X[0]! + t * t * q[0]!, u * p[1]! + t * q[1]!, u * u * p[2]! + 2 * u * t * X[1]! + t * t * q[2]!]);
  }
  return out;
}

/** Outer sidewalk corner: polyline p → X → q resampled to `count` points (straight if no meet). */
function outerCorner(p: number[], d1x: number, d1z: number, q: number[], d2x: number, d2z: number, count: number): number[][] {
  const X = lineMeet(p, d1x, d1z, q, d2x, d2z);
  const out: number[][] = [];
  for (let i = 0; i < count; i++) {
    const t = count > 1 ? i / (count - 1) : 0;
    const y = p[1]! + (q[1]! - p[1]!) * t;
    if (!X) out.push([p[0]! + (q[0]! - p[0]!) * t, y, p[2]! + (q[2]! - p[2]!) * t]);
    else if (t < 0.5) out.push([p[0]! + (X[0]! - p[0]!) * t * 2, y, p[2]! + (X[1]! - p[2]!) * t * 2]);
    else out.push([X[0]! + (q[0]! - X[0]!) * (t * 2 - 1), y, X[1]! + (q[2]! - X[1]!) * (t * 2 - 1)]);
  }
  return out;
}

/**
 * Where the line through p along −d1 meets the line through q along −d2 (both curb lines
 * extended back towards the node). Null when nearly parallel or when the meeting point lies
 * ahead of either corner (arms more than 180° apart: a straight edge is better there).
 */
function lineMeet(p: number[], d1x: number, d1z: number, q: number[], d2x: number, d2z: number): [number, number] | null {
  const den = d1x * d2z - d1z * d2x;
  if (Math.abs(den) < 0.08) return null;
  const rx = q[0]! - p[0]!, rz = q[2]! - p[2]!;
  const t = (rx * d2z - rz * d2x) / den;
  const u = (rx * d1z - rz * d1x) / den;
  if (t > 0.5 || u > 0.5 || t < -40 || u < -40) return null;
  return [p[0]! + d1x * t, p[2]! + d1z * t];
}

/** Sidewalk piece between the curb return (inner) and the outer corner, raised CURB. */
function cornerPiece(L: Layers, inner: number[][], outer: number[][], node: RoadNode): void {
  const W = L.walk;
  for (let i = 0; i + 1 < inner.length; i++) {
    const a = inner[i]!, b = inner[i + 1]!, c = outer[i + 1]!, d = outer[i]!;
    P0[0] = a[0]! - L.ox; P0[1] = a[1]! + CURB; P0[2] = a[2]! - L.oz;
    P1[0] = b[0]! - L.ox; P1[1] = b[1]! + CURB; P1[2] = b[2]! - L.oz;
    P2[0] = c[0]! - L.ox; P2[1] = c[1]! + CURB; P2[2] = c[2]! - L.oz;
    P3[0] = d[0]! - L.ox; P3[1] = d[1]! + CURB; P3[2] = d[2]! - L.oz;
    quadN(W, L.wN, P0, P1, P2, P3, 1);
    // Outer face down into the ground.
    const o0 = [P3[0], P3[1], P3[2]], o1 = [P2[0], P2[1], P2[2]], o2 = [P2[0], c[1]! - 0.5, P2[2]], o3 = [P3[0], d[1]! - 0.5, P3[2]];
    quadFacing(W, L.wN, o0, o1, o2, o3, (c[0]! + d[0]!) / 2 - node.x, (c[2]! + d[2]!) / 2 - node.z);
  }
}

function cornerPhys(L: Layers, inner: number[][], outer: number[][]): void {
  const P = L.phys;
  for (let i = 0; i + 1 < inner.length; i++) {
    const a = inner[i]!, b = inner[i + 1]!, c = outer[i + 1]!, d = outer[i]!;
    const i0 = P.v(a[0]! - L.ox, a[1]! + CURB, a[2]! - L.oz), i1 = P.v(b[0]! - L.ox, b[1]! + CURB, b[2]! - L.oz);
    const i2 = P.v(c[0]! - L.ox, c[1]! + CURB, c[2]! - L.oz), i3 = P.v(d[0]! - L.ox, d[1]! + CURB, d[2]! - L.oz);
    P.quad(i0, i1, i2, i3);
  }
}

/** Cul-de-sac bulb: disc of the node radius (fan), sidewalk ring and curb around the far side. */
function bulb(L: Layers, world: WorldData, node: RoadNode): void {
  const A = arms(world, node);
  const a = A[0];
  if (!a) return;
  const R0 = node.radius;
  const sw = a.cw - a.hw;
  const ar = Math.atan2(a.pz + a.dx * a.hw - node.z, a.px - a.dz * a.hw - node.x);
  let al = Math.atan2(a.pz - a.dx * a.hw - node.z, a.px + a.dz * a.hw - node.x);
  if (al <= ar) al += Math.PI * 2;
  const N = 16;
  const ring: number[][] = [];
  for (let i = 0; i <= N; i++) {
    const t = ar + ((al - ar) * i) / N;
    ring.push([node.x + Math.cos(t) * R0, node.y, node.z + Math.sin(t) * R0]);
  }
  if (L.visual) {
    const Rb = L.road;
    const c = Rb.v(node.x - L.ox, node.y, node.z - L.oz);
    junctionVertex(L, c);
    const first = c + 1;
    // Arm corners first (left, right), then the arc from right around to left.
    const left = [a.px + a.dz * a.hw, a.py, a.pz - a.dx * a.hw];
    const pts = [left, ...ring];
    for (const p of pts) junctionVertex(L, Rb.v(p[0]! - L.ox, p[1]!, p[2]! - L.oz));
    for (let i = 0; i < pts.length; i++) Rb.tri(c, first + ((i + 1) % pts.length), first + i);
    if (sw > 0.3) {
      const outer = ring.map((p) => {
        const dx = p[0]! - node.x, dz = p[2]! - node.z;
        const l = Math.hypot(dx, dz) || 1;
        return [p[0]! + (dx / l) * sw, p[1]!, p[2]! + (dz / l) * sw];
      });
      cornerPiece(L, ring, outer, node);
      for (let i = 0; i + 1 < ring.length; i++) {
        const p = ring[i]!, q = ring[i + 1]!;
        P0[0] = p[0]! - L.ox; P0[1] = p[1]!; P0[2] = p[2]! - L.oz;
        P1[0] = q[0]! - L.ox; P1[1] = q[1]!; P1[2] = q[2]! - L.oz;
        P2[0] = P1[0]; P2[1] = q[1]! + CURB; P2[2] = P1[2];
        P3[0] = P0[0]; P3[1] = p[1]! + CURB; P3[2] = P0[2];
        quadFacing(L.walk, L.wN, P0, P1, P2, P3, node.x - (p[0]! + q[0]!) / 2, node.z - (p[2]! + q[2]!) / 2);
      }
    }
  }
  if (L.physics && sw > 0.3) {
    const outer = ring.map((p) => {
      const dx = p[0]! - node.x, dz = p[2]! - node.z;
      const l = Math.hypot(dx, dz) || 1;
      return [p[0]! + (dx / l) * sw, p[1]!, p[2]! + (dz / l) * sw];
    });
    cornerPhys(L, ring, outer);
  }
}

// ---------------------------------------------------------------------------------------------
// Tunnel portals
// ---------------------------------------------------------------------------------------------

/** Portal headwall where a tunnel edge starts at `node`. */
function portal(L: Layers, world: WorldData, node: RoadNode): void {
  for (const id of node.edges) {
    const e = world.roads.edges[id]!;
    if (e.structure !== 'tunnel') continue;
    const pt = { x: 0, y: 0, z: 0, tx: 0, tz: 0 };
    const fromA = e.a === node.id;
    edgePoint(e, fromA ? 0 : e.length, pt);
    const dx = fromA ? pt.tx : -pt.tx, dz = fromA ? pt.tz : -pt.tz; // into the tunnel
    const yaw = Math.atan2(-dz, dx);
    const wi = e.corridorHalf + 0.5, wo = wi + TUBE_WALL;
    const wing = wo + 5;
    const y = node.y;
    const rx = -dz, rz = dx;
    const t = 1.2; // wall thickness along the axis
    const cx = node.x + dx * t * 0.5, cz = node.z + dz * t * 0.5;
    // Side piers from the opening to the wing ends, the lintel above the opening.
    for (const side of [-1, 1]) {
      const u = side * (wi + wing) / 2;
      const hw = (wing - wi) / 2;
      if (L.visual) boxMesh(L.struct, L.sN, cx + rx * u - L.ox, y + 2.5, cz + rz * u - L.oz, t / 2, 6.5, hw, yaw);
      if (L.physics) pushBox(L.boxes, cx + rx * u - L.ox, y + 2.5, cz + rz * u - L.oz, t / 2, 6.5, hw, yaw);
    }
    if (L.visual) boxMesh(L.struct, L.sN, cx - L.ox, y + TUBE_H + 2.25, cz - L.oz, t / 2, 2.25, wi, yaw);
    if (L.physics) pushBox(L.boxes, cx - L.ox, y + TUBE_H + 2.25, cz - L.oz, t / 2, 2.25, wi, yaw);
  }
}
