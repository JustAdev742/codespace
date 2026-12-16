/**
 * RoadNetwork — the island's complete road and rail network, generated from the map spec:
 *
 *   trunk.ts    spec freeways / highways / mountain roads / arterials / collectors as 3-D
 *               alignments (switchbacks, smoothed profiles, bridges, viaducts, tunnels)
 *   interchanges.ts  diamond interchanges (on/off ramps) where freeways pass over major roads
 *   streets.ts  district street candidates by pattern (grid, organic, winding, rural, yards)
 *   graph.ts    planar junction graph (deconfliction, crossings, snapping, connectivity)
 *   lanes.ts    lanes, junction approaches, lane connections and control
 *   rail        the spec railway with its own profile (bridges over water and roads)
 *
 * plus a segment-grid spatial index for nearestRoadPoint / streetName and the terrain grading
 * (grading.ts). Pure data + pure functions: runs in Node, browsers and workers; deterministic
 * for (spec, seed).
 */
import { clamp, type Vec2 } from '../../math/geom2d';
import type { IslandGeo } from '../geo';
import type { MapSpec } from '../spec';
import { buildGraph, type GraphStats } from './graph';
import { addInterchanges, type Interchange } from './interchanges';
import { buildLanes, type LaneStats } from './lanes';
import type { LandMask } from './mask';
import { classifyStructures, coneMax, coneMin, S_GROUND, solveProfile } from './profile';
import type { Lane, RailCrossing, RailLine, RoadEdge, RoadNode } from './roadTypes';
import { fillet } from './router';
import { SegmentGrid, segmentIntersection } from './spatial';
import { generateStreets, type StreetStats } from './streets';
import type { TerrainModel } from './terrain';
import { buildTrunk, resampleKeepEnds, type TrunkBuild } from './trunk';

export interface RoadPoint {
  edge: number;
  /** Arc length along the edge (m). */
  s: number;
  x: number;
  y: number;
  z: number;
  /** Horizontal distance from the query point to the centreline (m). */
  dist: number;
  /** Signed lateral offset of the query point (positive = right of a→b). */
  lateral: number;
}

export interface RoadNetworkStats {
  nodes: number;
  edges: number;
  lanes: number;
  lengthKm: Record<string, number>;
  graph: GraphStats;
  lanesInfo: LaneStats;
  streets: StreetStats;
  /** Diamond interchanges built (freeway, crossing road, position, exit number, ramp lines). */
  interchanges: Interchange[];
}

export class RoadNetwork {
  readonly nodes: RoadNode[];
  readonly edges: RoadEdge[];
  readonly lanes: Lane[];
  readonly rails: RailLine[];
  readonly trunk: TrunkBuild;
  /** Segment index over every edge centreline (owner = edge id, index = segment). */
  readonly index: SegmentGrid;
  /** Segment index over rail centrelines (owner = rail index). */
  readonly railIndex: SegmentGrid;
  readonly stats: RoadNetworkStats;
  readonly timings: Record<string, number>;

  constructor(nodes: RoadNode[], edges: RoadEdge[], lanes: Lane[], rails: RailLine[], trunk: TrunkBuild, stats: RoadNetworkStats, timings: Record<string, number>) {
    this.nodes = nodes;
    this.edges = edges;
    this.lanes = lanes;
    this.rails = rails;
    this.trunk = trunk;
    this.stats = stats;
    this.timings = timings;
    this.index = new SegmentGrid(32, 1 << 17);
    for (const e of edges) {
      const p = e.pts;
      const n = p.length / 3;
      for (let i = 0; i + 1 < n; i++) this.index.add(e.id, i, p[i * 3]!, p[i * 3 + 2]!, p[i * 3 + 3]!, p[i * 3 + 5]!);
    }
    this.railIndex = new SegmentGrid(64);
    rails.forEach((r, ri) => {
      const p = r.pts;
      const n = p.length / 3;
      for (let i = 0; i + 1 < n; i++) this.railIndex.add(ri, i, p[i * 3]!, p[i * 3 + 2]!, p[i * 3 + 3]!, p[i * 3 + 5]!);
    });
  }

  /**
   * Closest centreline point within `maxDist` (m). With `yHint`, decks and streets at other
   * levels (a bridge over a street) are told apart: vertical distance counts double.
   */
  nearestRoadPoint(x: number, z: number, maxDist = 60, yHint?: number): RoadPoint | null {
    let best: RoadPoint | null = null;
    let bestScore = Infinity;
    const r = maxDist;
    this.index.query(x - r, z - r, x + r, z + r, (sg) => {
      const e = this.edges[this.index.owner(sg)]!;
      const i = this.index.index(sg);
      const p = e.pts;
      const ax = p[i * 3]!, ay = p[i * 3 + 1]!, az = p[i * 3 + 2]!;
      const bx = p[i * 3 + 3]!, by = p[i * 3 + 4]!, bz = p[i * 3 + 5]!;
      const dx = bx - ax, dz = bz - az;
      const l2 = dx * dx + dz * dz;
      let t = l2 > 0 ? ((x - ax) * dx + (z - az) * dz) / l2 : 0;
      t = t < 0 ? 0 : t > 1 ? 1 : t;
      const qx = ax + dx * t, qz = az + dz * t, qy = ay + (by - ay) * t;
      const d2 = (x - qx) ** 2 + (z - qz) ** 2;
      if (d2 > r * r) return;
      const score = yHint === undefined ? d2 : d2 + 4 * (yHint - qy) ** 2;
      if (score >= bestScore) return;
      bestScore = score;
      const len = Math.sqrt(l2) || 1;
      const tx = dx / len, tz = dz / len;
      best = {
        edge: e.id, s: e.cum[i]! + (e.cum[i + 1]! - e.cum[i]!) * t, x: qx, y: qy, z: qz, dist: Math.sqrt(d2),
        lateral: (x - qx) * -tz + (z - qz) * tx,
      };
    });
    return best;
  }

  /** Name of the road under / nearest to (x, z) within its corridor (+ margin), or null. */
  streetName(x: number, z: number, margin = 6): string | null {
    const p = this.nearestRoadPoint(x, z, 40);
    if (!p) return null;
    const e = this.edges[p.edge]!;
    return p.dist <= e.corridorHalf + margin ? e.name : null;
  }

  /** True when (x, z) is on a ground-level carriageway (asphalt), excluding sidewalks. */
  onCarriageway(x: number, z: number): RoadEdge | null {
    const p = this.nearestRoadPoint(x, z, 30);
    if (!p) return null;
    const e = this.edges[p.edge]!;
    return p.dist <= e.halfWidth ? e : null;
  }
}

/** Build the whole network. Timings (ms, measured where it runs) are in `timings`. */
export function buildRoadNetwork(spec: MapSpec, geo: IslandGeo, terrain: TerrainModel, mask: LandMask, seed: number): RoadNetwork {
  const timings: Record<string, number> = {};
  let t = nowMs();
  const lap = (k: string) => {
    const n = nowMs();
    timings[k] = n - t;
    t = n;
  };
  const trunk = buildTrunk(spec, geo, terrain, mask);
  lap('trunk');
  const interchanges = addInterchanges(trunk, spec, terrain, mask);
  lap('interchanges');
  const streets = generateStreets({ spec, geo, terrain, mask, seed, trunk });
  lap('streets');
  const graph = buildGraph({ spec, geo, terrain, mask, trunk, streets: streets.lines });
  lap('graph');
  const lanes = buildLanes(graph.nodes, graph.edges);
  lap('lanes');
  const rails = buildRails(spec, terrain, mask, trunk, graph.edges);
  lap('rails');
  const lengthKm: Record<string, number> = {};
  for (const e of graph.edges) lengthKm[e.cls] = (lengthKm[e.cls] ?? 0) + e.length / 1000;
  const stats: RoadNetworkStats = {
    nodes: graph.nodes.length, edges: graph.edges.length, lanes: lanes.lanes.length, lengthKm, graph: graph.stats,
    lanesInfo: lanes.stats, streets: streets.stats, interchanges,
  };
  const net = new RoadNetwork(graph.nodes, graph.edges, lanes.lanes, rails, trunk, stats, timings);
  lap('index');
  return net;
}

// ------------------------------------------------------------------------------------------------
// Railway
// ------------------------------------------------------------------------------------------------

export const RAIL_PARAMS = {
  maxGrade: 0.035, smoothWindow: 240, ds: 5, halfWidth: 6, overRoad: 7.5, underRoad: 7.5, above: 6, below: 18,
  /** A street crossing becomes a level crossing when the rail is within this band of the road (m, rail − road). */
  levelUp: 2.5,
  levelDown: -4,
  /** A tail of the spec alignment whose ground rises this far (m) above the steepest climbable line is cut off. */
  tailCut: 12,
  /** Buffer-stop run-out kept before the cut (m). */
  tailKeep: 40,
} as const;

/**
 * The spec railway with its own vertical profile. The alignment is the spec polyline filleted to
 * large radii; heights come from the same Lipschitz solver as the roads (3.5 % ruling grade),
 * with decks over water and over the low trunk roads it crosses.
 *
 * Where the spec alignment runs into terrain a railway cannot climb (the north end of the main
 * line ends on the flank of the Monte Corona range, ~300 m above Palomino Valley over 700 m),
 * the line is cut back to a buffer stop at the foot of the slope — the reference map shows the
 * line ending in the valley — instead of forcing an infeasible end height (which used to turn
 * the whole profile into one straight ramp).
 */
function buildRails(spec: MapSpec, terrain: TerrainModel, mask: LandMask, trunk: TrunkBuild, edges: readonly RoadEdge[]): RailLine[] {
  const out: RailLine[] = [];
  for (const r of spec.railways) {
    let pts = resampleKeepEnds(fillet(r.points as Vec2[], 900, 200, 10), RAIL_PARAMS.ds);
    pts = trimSteepTail(pts, terrain, mask);
    const n = pts.length;
    const ground = new Float64Array(n);
    const water = new Uint8Array(n);
    const lo = new Float64Array(n).fill(-Infinity);
    const force = new Uint8Array(n);
    for (let i = 0; i < n; i++) {
      const [x, z] = pts[i]!;
      const wl = mask.isDry(x, z) ? null : terrain.waterLevelAt(x, z);
      if (wl !== null) {
        water[i] = 1;
        ground[i] = wl;
        lo[i] = wl + 6;
      } else ground[i] = terrain.height(x, z);
    }
    // Over the trunk roads it crosses at grade.
    const grid = new SegmentGrid(64);
    for (let i = 0; i + 1 < n; i++) grid.add(0, i, pts[i]![0], pts[i]![1], pts[i + 1]![0], pts[i + 1]![1]);
    for (const L of trunk.lines) {
      for (let j = 0; j + 1 < L.x.length; j++) {
        const ax = L.x[j]!, az = L.z[j]!, bx = L.x[j + 1]!, bz = L.z[j + 1]!;
        grid.query(Math.min(ax, bx), Math.min(az, bz), Math.max(ax, bx), Math.max(az, bz), (sg) => {
          const i = grid.index(sg);
          const p = pts[i]!, q = pts[i + 1]!;
          const den = (q[0] - p[0]) * (bz - az) - (q[1] - p[1]) * (bx - ax);
          if (Math.abs(den) < 1e-9) return;
          const tt = ((ax - p[0]) * (bz - az) - (az - p[1]) * (bx - ax)) / den;
          const uu = ((ax - p[0]) * (q[1] - p[1]) - (az - p[1]) * (q[0] - p[0])) / den;
          if (tt < 0 || tt > 1 || uu < 0 || uu > 1) return;
          const roadY = L.y[j]! + (L.y[j + 1]! - L.y[j]!) * uu;
          const roadLow = L.structure[j] === S_GROUND && roadY - L.ground[j]! < 5;
          const span = Math.ceil((L.halfWidth + 12) / RAIL_PARAMS.ds);
          if (!roadLow) return; // elevated road: under or over its deck, decided with the streets
          for (let k = Math.max(0, i - span); k <= Math.min(n - 1, i + 1 + span); k++) {
            lo[k] = Math.max(lo[k]!, roadY + RAIL_PARAMS.overRoad);
            force[k] = 1;
          }
        });
      }
    }
    const len = polylineLen(pts);
    const ds = len / (n - 1);
    // The ends are not pinned: a terminus may sit on a low embankment when a bridge is near.
    const solve = (l: Float64Array, h?: Float64Array) =>
      solveProfile({ ds, ground, lo: l, hi: h, maxGrade: RAIL_PARAMS.maxGrade, smoothWindow: RAIL_PARAMS.smoothWindow });
    let y = solve(lo);
    // Street crossings (see planCrossings): level crossings where the line can meet the road,
    // rail bridges where the hard constraints lift it, covered cuttings where they hold it down.
    // Elevated trunk decks join the decision: the line passes under them, or over them when the
    // streets around already hold it up.
    const cross = crossingsWith(pts, grid, edges, (e) => (!e.trunk && e.structure === 'ground') || (e.trunk && (e.structure === 'bridge' || e.structure === 'viaduct')));
    for (const c of cross) c.deck = edges[c.edge]!.trunk;
    const plan = planCrossings(cross, y, lo, new Float64Array(n).fill(Infinity), ds, n);
    const force2 = Uint8Array.from(force);
    for (let k = 0; k < n; k++) if (plan.over[k]) force2[k] = 1;
    const under = plan.under;
    const mode = plan.mode;
    if (cross.length) y = solve(plan.lo, plan.hi);
    const structure = classifyStructures(y, ground, water, ds, {
      above: RAIL_PARAMS.above, below: RAIL_PARAMS.below, elevatedKind: 2, mergeGap: 80, minLength: 40, minTunnel: 80,
    }, force2);
    // Covered cuttings under streets: the street's graded ground passes over the line.
    for (let k = 0; k < n; k++) if (under[k] && structure[k] === 0) structure[k] = 3;
    const p3 = new Float64Array(n * 3);
    const cum = new Float64Array(n);
    for (let i = 0; i < n; i++) {
      p3[i * 3] = pts[i]![0];
      p3[i * 3 + 1] = y[i]!;
      p3[i * 3 + 2] = pts[i]![1];
      if (i) cum[i] = cum[i - 1]! + Math.hypot(pts[i]![0] - pts[i - 1]![0], pts[i]![1] - pts[i - 1]![1]);
    }
    const crossings: RailCrossing[] = cross.map((c, ci) => {
      const dy = railAt(y, c.i, c.t) - c.roadY;
      return {
        s: cum[c.i]! + (cum[c.i + 1]! - cum[c.i]!) * c.t, x: c.x, z: c.z, edge: c.edge,
        kind: mode[ci] === 1 ? 'over' : mode[ci] === 2 ? 'under' : 'level', dy,
      };
    });
    // Ground-level and tunnelled trunk roads crossing the line (the rail bridges the low ones).
    for (const c of crossingsWith(pts, grid, edges, (e) => e.trunk && (e.structure === 'ground' || e.structure === 'tunnel'))) {
      const dy = railAt(y, c.i, c.t) - c.roadY;
      crossings.push({ s: cum[c.i]! + (cum[c.i + 1]! - cum[c.i]!) * c.t, x: c.x, z: c.z, edge: c.edge, kind: dy > 0 ? 'over' : 'under', dy });
    }
    crossings.sort((a, b) => a.s - b.s);
    out.push({ id: r.id, name: r.name, tracks: r.tracks, halfWidth: RAIL_PARAMS.halfWidth, pts: p3, cum, length: cum[n - 1]!, structure, crossings });
  }
  return out;
}

/**
 * Cut an alignment's tail where the ground climbs faster than the ruling grade allows: U is the
 * highest grade-limited line that never rises above the ground (coneMin of the ground); where
 * the ground stands more than `tailCut` above U all the way to the end, the line would need a
 * long tunnel or an impossible climb, so it ends `tailKeep` before that point. Same for the head.
 */
function trimSteepTail(pts: Vec2[], terrain: TerrainModel, mask: LandMask): Vec2[] {
  const n = pts.length;
  if (n < 3) return pts;
  const ground = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    const [x, z] = pts[i]!;
    ground[i] = mask.isDry(x, z) ? terrain.height(x, z) : terrain.waterLevelAt(x, z) ?? terrain.height(x, z);
  }
  const ds = polylineLen(pts) / (n - 1);
  const U = new Float64Array(ground);
  coneMin(U, RAIL_PARAMS.maxGrade * ds);
  const keep = Math.round(RAIL_PARAMS.tailKeep / ds);
  let i1 = n - 1;
  while (i1 > 0 && ground[i1]! - U[i1]! > RAIL_PARAMS.tailCut) i1--;
  let i0 = 0;
  while (i0 < i1 && ground[i0]! - U[i0]! > RAIL_PARAMS.tailCut) i0++;
  if (i1 < n - 1) i1 = Math.max(i0 + 1, i1 - keep);
  if (i0 > 0) i0 = Math.min(i1 - 1, i0 + keep);
  return i0 === 0 && i1 === n - 1 ? pts : pts.slice(i0, i1 + 1);
}

interface StreetCross {
  /** Rail segment i → i + 1 at parameter t. */
  i: number;
  t: number;
  edge: number;
  roadY: number;
  /** Corridor half-width of the road (m). */
  half: number;
  x: number;
  z: number;
  /** An elevated trunk deck: no level crossing, the rail passes under or over it. */
  deck?: boolean;
}

/**
 * Choose level / over / under for every street crossing so that one grade-limited profile meets
 * them all. Works on the feasible band of the profile: LO (coneMax of the lower bounds) and HI
 * (coneMin of the upper bounds), starting from the hard constraints (water, trunk roads, the
 * fixed ends) and tightened as decisions are made:
 *   1. crossings the band already holds above the road (LO > road) must be rail bridges, those
 *      it holds below (HI < road) covered cuttings — repeated until nothing changes, since every
 *      new bridge ramp can lift its neighbours;
 *   2. the rest become level crossings in order of how close the unconstrained profile runs to
 *      the road (closest first), each pinning the band at the road height; a crossing the pins
 *      already made infeasible becomes a bridge or cutting instead.
 * Every decision is checked against the band before it is taken, so the final profile meets all
 * of them; `conflicts` counts crossings that no mode could satisfy (expected 0).
 */
function planCrossings(
  cross: readonly StreetCross[], y0: Float64Array, lo: Float64Array, hi: Float64Array, ds: number, n: number,
): { mode: Int8Array; lo: Float64Array; hi: Float64Array; over: Uint8Array; under: Uint8Array; conflicts: number } {
  const step = RAIL_PARAMS.maxGrade * ds;
  const LO = Float64Array.from(lo), HI = Float64Array.from(hi);
  const loC = Float64Array.from(LO), hiC = Float64Array.from(HI);
  coneMax(loC, step);
  coneMin(hiC, step);
  const over = new Uint8Array(n), under = new Uint8Array(n);
  const mode = new Int8Array(cross.length).fill(-1);
  let conflicts = 0;
  const raiseFloor = (k0: number, k1: number, v: number) => {
    for (let k = k0; k <= k1; k++) LO[k] = Math.max(LO[k]!, v);
    for (let k = 0; k < n; k++) loC[k] = Math.max(loC[k]!, v - step * (k < k0 ? k0 - k : k > k1 ? k - k1 : 0));
  };
  const lowerCeiling = (k0: number, k1: number, v: number) => {
    for (let k = k0; k <= k1; k++) HI[k] = Math.min(HI[k]!, v);
    for (let k = 0; k < n; k++) hiC[k] = Math.min(hiC[k]!, v + step * (k < k0 ? k0 - k : k > k1 ? k - k1 : 0));
  };
  const band = (c: StreetCross): [number, number] => [railAt(loC, c.i, c.t), railAt(hiC, c.i, c.t)];
  /** Take mode m for crossing ci if the band allows it; returns false when it does not. */
  const take = (ci: number, m: number): boolean => {
    const c = cross[ci]!;
    if (m === 0) {
      if (c.deck) return false;
      const [a, b] = band(c);
      if (a > c.roadY + 0.02 || b < c.roadY - 0.02) return false;
      raiseFloor(c.i, c.i + 1, c.roadY - 0.02);
      lowerCeiling(c.i, c.i + 1, c.roadY + 0.02);
    } else {
      const [k0, k1] = crossSpan(c, m, ds, n);
      const v = m === 1 ? c.roadY + RAIL_PARAMS.overRoad : c.roadY - RAIL_PARAMS.underRoad;
      for (let k = k0; k <= k1; k++) if (m === 1 ? hiC[k]! < v : loC[k]! > v) return false;
      if (m === 1) raiseFloor(k0, k1, v);
      else lowerCeiling(k0, k1, v);
      // Over: a deck (forced elevated). Under a street: a covered cutting. Under a deck: open line.
      if (m === 1) for (let k = k0; k <= k1; k++) over[k] = 1;
      else if (!c.deck) for (let k = k0; k <= k1; k++) under[k] = 1;
    }
    mode[ci] = m;
    return true;
  };
  // 1. Forced by the band.
  for (let changed = true; changed; ) {
    changed = false;
    cross.forEach((c, ci) => {
      if (mode[ci] !== -1) return;
      const [a, b] = band(c);
      // A deck forces the rail over it once the band no longer fits beneath.
      const m = c.deck
        ? a > c.roadY - RAIL_PARAMS.underRoad ? 1 : -1
        : a > c.roadY + 0.02 ? 1 : b < c.roadY - 0.02 ? 2 : -1;
      if (m < 0) return;
      if (!take(ci, m)) {
        mode[ci] = 0; // nothing fits: leave it level and count it
        conflicts++;
      }
      changed = true;
    });
  }
  // 2. Level where possible, closest first.
  const order = cross.map((_, ci) => ci).filter((ci) => mode[ci] === -1);
  order.sort((p, q) => Math.abs(railAt(y0, cross[p]!.i, cross[p]!.t) - cross[p]!.roadY) - Math.abs(railAt(y0, cross[q]!.i, cross[q]!.t) - cross[q]!.roadY) || p - q);
  for (const ci of order) {
    if (cross[ci]!.deck ? take(ci, 2) : take(ci, 0)) continue;
    const c = cross[ci]!;
    const [a] = band(c);
    if (take(ci, c.deck || a > c.roadY ? 1 : 2)) continue;
    mode[ci] = 0;
    conflicts++;
  }
  return { mode, lo: LO, hi: HI, over, under, conflicts };
}

/** Rail samples a crossing constrains: the road corridor plus run-out (bridges) or margin (cuttings). */
function crossSpan(c: StreetCross, mode: number, ds: number, n: number): [number, number] {
  const span = Math.ceil((c.half + (mode === 1 ? 8 : 3)) / ds);
  return [Math.max(0, c.i - span), Math.min(n - 1, c.i + 1 + span)];
}

function railAt(y: Float64Array, i: number, t: number): number {
  return y[i]! + (y[i + 1]! - y[i]!) * t;
}

/**
 * Crossings of the rail alignment with the road edges that pass `filter`, in order along the
 * rail. Edge segments are tested against a grid of the rail's own segments.
 */
function crossingsWith(pts: readonly Vec2[], railGrid: SegmentGrid, edges: readonly RoadEdge[], filter: (e: RoadEdge) => boolean): StreetCross[] {
  const out: StreetCross[] = [];
  for (const e of edges) {
    if (!filter(e)) continue;
    const p = e.pts;
    for (let k = 0; k + 1 < p.length / 3; k++) {
      const cx = p[k * 3]!, cz = p[k * 3 + 2]!, dx = p[k * 3 + 3]!, dz = p[k * 3 + 5]!;
      railGrid.query(Math.min(cx, dx), Math.min(cz, dz), Math.max(cx, dx), Math.max(cz, dz), (sg) => {
        const i = railGrid.index(sg);
        const [ax, az] = pts[i]!, [bx, bz] = pts[i + 1]!;
        const hit = segmentIntersection(ax, az, bx, bz, cx, cz, dx, dz);
        if (!hit) return;
        const [t, u] = hit;
        // Segment joints can report the same crossing twice.
        if (out.some((c) => c.edge === e.id && Math.abs(c.i + c.t - i - t) < 0.5)) return;
        out.push({ i, t, edge: e.id, roadY: p[k * 3 + 1]! + (p[k * 3 + 4]! - p[k * 3 + 1]!) * u, half: e.corridorHalf, x: ax + (bx - ax) * t, z: az + (bz - az) * t });
      });
    }
  }
  return out.sort((a, b) => a.i + a.t - (b.i + b.t));
}

function polylineLen(pts: readonly Vec2[]): number {
  let s = 0;
  for (let i = 1; i < pts.length; i++) s += Math.hypot(pts[i]![0] - pts[i - 1]![0], pts[i]![1] - pts[i - 1]![1]);
  return s;
}

function nowMs(): number {
  return typeof performance !== 'undefined' ? performance.now() : Date.now();
}

export { clamp };
