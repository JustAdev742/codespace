/**
 * Trunk network: the spec's freeways, highways, mountain roads, arterials and collectors turned
 * into buildable 3-D alignments.
 *
 *   1. Horizontal alignment per road class
 *        freeways / highways: tangent–arc alignment (waypoint corners filleted, large radii)
 *        arterials / collectors: Catmull–Rom through the waypoints
 *        mountain roads (and collectors/highways where the ground is too steep): the
 *        grade-constrained router between consecutive waypoints (waypoints stay as anchors),
 *        then filleted so switchbacks become hairpins.
 *      Road ends that stop just short of another (non-freeway) trunk road are extended onto it;
 *      spec T-junctions whose host road was re-routed away from the shared waypoint (switchback
 *      climbs only follow interior waypoints as a corridor) are routed onto the host's alignment.
 *   2. Generated connectors: dangling freeway termini and bridge ends get a routed arterial
 *      onto the nearest reachable trunk road, so the trunk network is one component.
 *   3. Crossings: every pair of trunk alignments is intersected. Freeways never cross anything
 *      at grade — they pass over (and the later interstate over the earlier one); a freeway
 *      terminus meets surface roads at grade. Everything else crosses at grade.
 *   4. Vertical profiles (profile.ts): surface roads first, then junction heights are shared
 *      (pinned) and the profiles re-solved; freeways last, lifted over what they cross, onto
 *      viaducts through dense districts, onto bridges over water with a navigation envelope.
 *   5. Structures per sample: bridge / viaduct / tunnel / ground.
 */
import { clamp, distanceToPolyline, polylineLength, segmentDistSq, smoothPolyline, type Vec2 } from '../../math/geom2d';
import type { IslandGeo } from '../geo';
import type { MapSpec, RoadSpec } from '../spec';
import { M_LAND, M_NEAR_WATER, type LandMask } from './mask';
import { classifyStructures, maxGradeOf, S_BRIDGE, S_TUNNEL, S_VIADUCT, solveProfile } from './profile';
import { CLASS_PARAMS, carriagewayHalfWidth, type NetClass } from './roadTypes';
import { despike, fillet, removeLoops, routeGradeLimited, smoothedTerrain, switchbackClimb } from './router';
import type { TerrainModel } from './terrain';

/** Sample spacing (m) of trunk alignments. */
export const TRUNK_DS = 5;

/** Tunables (exposed for docs and tests). */
export const TRUNK_PARAMS = {
  /** A road end within this distance of another surface trunk road is extended onto it. */
  extendReach: 140,
  /** Freeway deck clearance over a road it crosses (5.5 m headroom + 2 m deck). */
  overpassClearance: 7.5,
  /** Freeways run on viaducts through districts at least this dense. */
  viaductDensity: 0.65,
  viaductHeight: 8.5,
  /** Bridges over the sea / harbor: deck = surface + min(navMax, navBase + navSlope · distance to shore). */
  navBase: 8,
  navSlope: 0.07,
  navMax: 42,
  /** Surface junctions whose two profiles end up further apart than this (m) become overpasses. */
  junctionMismatch: 2.5,
  /** Deck clearance over lakes and reservoirs. */
  lakeClearance: 3.5,
  /** Segments whose straight alignment would need more cut/fill than this are routed. */
  routeIfCutFill: 16,
  /** Search grade of the router as a fraction of the design grade. */
  routeGradeFactor: 0.85,
  /** Leg grade of switchback climbs as a fraction of the design grade (slack absorbs hairpins). */
  legGradeFactor: 0.62,
  /** Blur (m) of the terrain the switchback walker follows. */
  climbBlur: 30,
} as const;

export interface TrunkLine {
  /** Spec road id, or "conn:<n>" for generated connectors. */
  id: string;
  name: string;
  ref: string | null;
  cls: NetClass;
  lanes: number;
  oneWay: boolean;
  speedKmh: number;
  fromSpec: boolean;
  /** Spec order (freeway stacking) — connectors get large numbers. */
  order: number;
  x: Float64Array;
  z: Float64Array;
  y: Float64Array;
  ground: Float64Array;
  /** 1 where the sample is over water. */
  water: Uint8Array;
  /** Structure per sample (profile.ts S_* codes). */
  structure: Uint8Array;
  length: number;
  halfWidth: number;
  info: TrunkInfo;
}

export interface TrunkInfo {
  routedSegments: number;
  /** Hairpins built by the switchback walker. */
  hairpins: number;
  routeMs: number;
  /** Steepest 20 m grade of the natural ground under the final alignment. */
  groundGrade: number;
  /** Steepest 20 m grade of the finished profile. */
  grade: number;
  maxCut: number;
  maxFill: number;
  bridgeM: number;
  viaductM: number;
  tunnelM: number;
}

export interface TrunkCrossing {
  a: number;
  sa: number;
  b: number;
  sb: number;
  x: number;
  z: number;
  /** At-grade junction, or grade-separated (then `upper` is the line on top). */
  atGrade: boolean;
  upper: number;
  /** Sine of the crossing angle (1 = perpendicular). */
  sin: number;
}

export interface TrunkBuild {
  lines: TrunkLine[];
  crossings: TrunkCrossing[];
  ms: Record<string, number>;
}

interface Draft {
  id: string;
  name: string;
  ref: string | null;
  cls: NetClass;
  lanes: number;
  oneWay: boolean;
  speedKmh: number;
  fromSpec: boolean;
  order: number;
  pts: Vec2[];
  /** Arc-length ranges forced to be bridges (spec flags). */
  forcedBridges: Array<[number, number]>;
  routedSegments: number;
  hairpins: number;
  routeMs: number;
}

const CONNECTOR_NAMES = ['Gateway Connector', 'Terminal Way', 'Seaward Connector', 'Ridgeback Parkway', 'Calle Portal', 'Bayline Drive', 'Northgate Parkway', 'Westgate Connector'];

export function buildTrunk(spec: MapSpec, geo: IslandGeo, terrain: TerrainModel, mask: LandMask): TrunkBuild {
  const ms: Record<string, number> = {};
  let tp = nowMs();
  const lap = (k: string) => {
    const t = nowMs();
    ms[k] = (ms[k] ?? 0) + (t - tp);
    tp = t;
  };

  // ---- 1. Alignments --------------------------------------------------------------------------
  const extended = extendEnds(spec);
  const drafts: Draft[] = spec.roads.map((r, i) => alignRoad(r, extended[i]!, i, terrain, mask));
  lap('align');
  reattachEnds(spec, extended, drafts, terrain, mask);
  lap('reattach');

  // ---- 2. Connectors for dangling freeway termini and bridge ends ------------------------------
  addConnectors(drafts, terrain, mask);
  lap('connectors');

  // ---- 3. Resample + ground ----------------------------------------------------------------------
  const lines: TrunkLine[] = drafts.map((d) => sampleLine(d, geo, terrain, mask));
  lap('sample');

  // ---- 4. Crossings ------------------------------------------------------------------------------
  const crossings = findCrossings(lines);
  lap('crossings');

  // ---- 5. Profiles -------------------------------------------------------------------------------
  solveProfiles(lines, drafts, crossings, geo, terrain);
  lap('profiles');
  return { lines, crossings, ms };
}

// ------------------------------------------------------------------------------------------------
// Alignment
// ------------------------------------------------------------------------------------------------

/** Extend road ends that stop just short of another surface trunk road onto that road. */
function extendEnds(spec: MapSpec): Vec2[][] {
  const out = spec.roads.map((r) => r.points.map((p) => [p[0], p[1]] as Vec2));
  spec.roads.forEach((r, ri) => {
    if (r.class === 'freeway') return;
    for (const atStart of [true, false]) {
      const pts = out[ri]!;
      const p = atStart ? pts[0]! : pts[pts.length - 1]!;
      let touching = false;
      let best: { d: number; q: Vec2 } | null = null;
      spec.roads.forEach((o, oi) => {
        if (oi === ri) return;
        const d = distanceToPolyline(p[0], p[1], o.points);
        if (d < 2) touching = true;
        if (o.class === 'freeway' || d >= TRUNK_PARAMS.extendReach) return;
        if (!best || d < best.d) best = { d, q: closestPointOnPolyline(p[0], p[1], o.points) };
      });
      const b = best as { d: number; q: Vec2 } | null;
      if (touching || !b) continue;
      if (atStart) pts.unshift(b.q);
      else pts.push(b.q);
    }
  });
  return out;
}

function alignRoad(r: RoadSpec, pts: Vec2[], order: number, terrain: TerrainModel, mask: LandMask): Draft {
  const cls = r.class as NetClass;
  const d: Draft = {
    id: r.id, name: r.name, ref: r.ref ?? null, cls, lanes: r.lanes, oneWay: r.oneWay ?? false, speedKmh: r.speedKmh,
    fromSpec: true, order, pts: [], forcedBridges: [], routedSegments: 0, hairpins: 0, routeMs: 0,
  };
  const P = CLASS_PARAMS[cls];
  let aligned: Vec2[];
  if (cls === 'freeway') aligned = resampleKeepEnds(fillet(pts, 1400, 120, 12), 10);
  else if (cls === 'highway' && !needsRouting(pts, cls, terrain)) aligned = resampleKeepEnds(fillet(pts, 700, 60, 8), 8);
  else if (cls === 'mountain' || ((cls === 'collector' || cls === 'highway') && needsRouting(pts, cls, terrain))) {
    aligned = routeRoad(d, pts, terrain, mask);
  } else aligned = smoothPolyline(densifyMax(pts, 150), 8);
  d.pts = aligned;
  // Spec bridge flags are index ranges of the spec points; find their arc lengths on the alignment.
  if (r.bridges?.length) {
    const sOf = waypointArcLengths(aligned, pts);
    for (const [i0, i1] of r.bridges) {
      const s0 = sOf[clamp(i0, 0, pts.length - 1)]!, s1 = sOf[clamp(i1, 0, pts.length - 1)]!;
      d.forcedBridges.push([Math.min(s0, s1), Math.max(s0, s1)]);
    }
  }
  void P;
  return d;
}

/**
 * A spec road that ends on another road keeps that junction even when the host was re-routed:
 * switchback climbs follow interior waypoints only as a corridor, so the host can pass 100 m or
 * more from the shared waypoint. The dangling end is routed (grade-limited) onto the host point
 * that needs the least development — the smallest max(distance, height difference / grade).
 */
function reattachEnds(spec: MapSpec, extended: Vec2[][], drafts: Draft[], terrain: TerrainModel, mask: LandMask): void {
  const macro = { height: (x: number, z: number) => terrain.macroHeight(x, z) };
  const blocked = (x: number, z: number) => {
    const m = mask.at(x, z);
    return (m & M_LAND) === 0 || (m & M_NEAR_WATER) !== 0;
  };
  spec.roads.forEach((r, ri) => {
    const d = drafts[ri]!;
    if (d.cls === 'freeway') return;
    const sp = extended[ri]!;
    for (const atStart of [true, false]) {
      const specEnd = atStart ? sp[0]! : sp[sp.length - 1]!;
      const p = atStart ? d.pts[0]! : d.pts[d.pts.length - 1]!;
      for (let oi = 0; oi < spec.roads.length; oi++) {
        if (oi === ri || spec.roads[oi]!.class === 'freeway') continue;
        if (distanceToPolyline(specEnd[0], specEnd[1], extended[oi]!) >= 2) continue;
        const host = drafts[oi]!;
        if (distanceToPolyline(p[0], p[1], host.pts) < 3) break;
        const g = CLASS_PARAMS[d.cls].maxGrade * TRUNK_PARAMS.routeGradeFactor;
        const hp = macro.height(p[0], p[1]);
        let target: Vec2 | null = null;
        let cost = Infinity;
        for (const q of host.pts) {
          const dist = Math.hypot(q[0] - p[0], q[1] - p[1]);
          if (dist > 900) continue;
          const c = Math.max(dist, Math.abs(macro.height(q[0], q[1]) - hp) / g);
          if (c < cost) {
            cost = c;
            target = q;
          }
        }
        if (!target) break;
        const res = routeGradeLimited(p[0], p[1], target[0], target[1], macro, {
          cell: 20, maxGrade: g, margin: 300, blocked, turnCost: [0, 6, 20, 70, 200],
        });
        const link = res && polylineLength(res.points) < cost * 2.5 + 200 ? fillet(res.points, 80, 9, 4) : [p, target];
        if (res) d.routeMs += res.ms;
        link[0] = p;
        link[link.length - 1] = target;
        const linkPts = resampleKeepEnds(link, 6);
        if (atStart) {
          const shift = polylineLength(linkPts);
          d.pts = [...linkPts.reverse(), ...d.pts.slice(1)];
          for (const b of d.forcedBridges) {
            b[0] += shift;
            b[1] += shift;
          }
        } else d.pts = [...d.pts, ...linkPts.slice(1)];
        d.routedSegments++;
        break;
      }
    }
  });
}

/** Would a straight (smoothed) alignment of this road need excessive cut/fill somewhere? */
function needsRouting(pts: readonly Vec2[], cls: NetClass, terrain: TerrainModel): boolean {
  for (let i = 0; i + 1 < pts.length; i++) if (segmentNeedsRouting(pts[i]!, pts[i + 1]!, cls, terrain)) return true;
  return false;
}

function segmentNeedsRouting(a: Vec2, b: Vec2, cls: NetClass, terrain: TerrainModel): boolean {
  const len = Math.hypot(b[0] - a[0], b[1] - a[1]);
  const n = Math.max(2, Math.ceil(len / 10) + 1);
  const ground = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    const t = i / (n - 1);
    ground[i] = terrain.height(a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t);
  }
  const h = solveProfile({ ds: len / (n - 1), ground, maxGrade: CLASS_PARAMS[cls].maxGrade, smoothWindow: 0 });
  let worst = 0;
  for (let i = 0; i < n; i++) worst = Math.max(worst, Math.abs(h[i]! - ground[i]!));
  return worst > TRUNK_PARAMS.routeIfCutFill;
}

/**
 * Route every waypoint-to-waypoint segment that needs it; fillet the joined path into curves.
 * Runs of consecutive climbs that need much more length than the distance (|Δh| / grade above
 * 1.3 × distance, all in the same direction) are developed by the switchback walker on blurred
 * terrain, from their low end, inside a corridor around the waypoints; the other segments go
 * through the grade-constrained A* router (or stay straight where the ground allows).
 */
function routeRoad(d: Draft, pts: Vec2[], terrain: TerrainModel, mask: LandMask): Vec2[] {
  const P = CLASS_PARAMS[d.cls];
  const macro = { height: (x: number, z: number) => terrain.macroHeight(x, z) };
  const path: Vec2[] = [pts[0]!];
  let dir: number | undefined;
  const blocked = (x: number, z: number) => {
    const m = mask.at(x, z);
    return (m & M_LAND) === 0 || (m & M_NEAR_WATER) !== 0;
  };
  const gR = P.maxGrade * TRUNK_PARAMS.routeGradeFactor;
  const gLeg = P.maxGrade * TRUNK_PARAMS.legGradeFactor;
  const H = pts.map((p) => macro.height(p[0], p[1]));
  const segLen = (i: number) => Math.hypot(pts[i + 1]![0] - pts[i]![0], pts[i + 1]![1] - pts[i]![1]);
  const steep = (i: number) => Math.abs(H[i + 1]! - H[i]!) / gR > 1.3 * segLen(i);
  const astar = (a: Vec2, b: Vec2, startDir: number | undefined, margin: number): Vec2[] | null => {
    const res = routeGradeLimited(a[0], a[1], b[0], b[1], macro, {
      cell: d.cls === 'mountain' ? 30 : 20, maxGrade: gR, margin, blocked, startDir, maxExpansions: 1_500_000,
    });
    if (!res) return null;
    d.routedSegments++;
    d.routeMs += res.ms;
    dir = res.endDir;
    return res.points;
  };
  const push = (seg: readonly Vec2[]) => {
    for (let k = 1; k < seg.length; k++) path.push(seg[k]!);
  };
  let i = 0;
  while (i + 1 < pts.length) {
    if (steep(i)) {
      const up = H[i + 1]! > H[i]!;
      let j = i;
      while (j + 2 < pts.length && steep(j + 1) && H[j + 2]! > H[j + 1]! === up) j++;
      const fwd = pts.slice(i, j + 2);
      const guide = up ? fwd : fwd.slice().reverse();
      const climb = Math.abs(H[j + 1]! - H[i]!);
      const dist = polylineLength(guide);
      const halfWidth = clamp((35 * climb) / gLeg / Math.max(dist, 1), 200, 650);
      let minX = Infinity, minZ = Infinity, maxX = -Infinity, maxZ = -Infinity;
      for (const p of guide) {
        minX = Math.min(minX, p[0]);
        maxX = Math.max(maxX, p[0]);
        minZ = Math.min(minZ, p[1]);
        maxZ = Math.max(maxZ, p[1]);
      }
      const pad = halfWidth + TRUNK_PARAMS.climbBlur * 4 + 300;
      const t0 = nowMs();
      const field = smoothedTerrain(macro, minX - pad, minZ - pad, maxX + pad, maxZ + pad, 10, TRUNK_PARAMS.climbBlur);
      const res = switchbackClimb(guide, field, {
        grade: gLeg, halfWidth, hairpinRadius: d.cls === 'mountain' ? 12 : 11, blocked,
      });
      d.routeMs += nowMs() - t0;
      if (res.reached) {
        d.routedSegments += j - i + 1;
        d.hairpins += res.hairpins;
        // The walker hands over within grade reach of the high end; route that last stretch.
        const top = guide[guide.length - 1]!;
        const q = res.points[res.points.length - 1]!;
        const gap = Math.hypot(top[0] - q[0], top[1] - q[1]);
        const approach = gap > 40 ? astar(q, top, undefined, 250) : null;
        const walk = [...res.points, ...(approach ?? [q, top]).slice(1)];
        const seg = up ? walk : walk.reverse();
        push(seg);
        const n = seg.length;
        dir = Math.atan2(seg[n - 1]![1] - seg[n - 2]![1], seg[n - 1]![0] - seg[n - 2]![0]);
        i = j + 1;
        continue;
      }
    }
    const a = pts[i]!, b = pts[i + 1]!;
    let seg: Vec2[] | null = null;
    if (d.cls === 'mountain' || segmentNeedsRouting(a, b, d.cls, terrain)) {
      const needLen = Math.abs(H[i + 1]! - H[i]!) / gR;
      seg = astar(a, b, dir, clamp((needLen - segLen(i)) * 0.3, 300, 1100));
    }
    if (!seg) {
      seg = [a, b];
      dir = Math.atan2(b[1] - a[1], b[0] - a[0]);
    }
    push(seg);
    i++;
  }
  const maxR = d.cls === 'mountain' ? 110 : d.cls === 'highway' ? 220 : 80;
  return resampleKeepEnds(fillet(despike(removeLoops(path)), maxR, 9, 4), 6);
}

/** Arc length on `line` of the point nearest to each waypoint (monotone along the line). */
function waypointArcLengths(line: readonly Vec2[], waypoints: readonly Vec2[]): number[] {
  const cum = cumulative(line);
  const out: number[] = [];
  let from = 0;
  for (const w of waypoints) {
    let best = Infinity, bestS = cum[from]!, bestI = from;
    for (let i = from; i + 1 < line.length; i++) {
      const a = line[i]!, b = line[i + 1]!;
      const { d2, t } = segmentDistSq(w[0], w[1], a[0], a[1], b[0], b[1]);
      if (d2 < best) {
        best = d2;
        bestS = cum[i]! + t * (cum[i + 1]! - cum[i]!);
        bestI = i;
      }
    }
    out.push(bestS);
    from = bestI;
  }
  return out;
}

// ------------------------------------------------------------------------------------------------
// Connectors
// ------------------------------------------------------------------------------------------------

function addConnectors(drafts: Draft[], terrain: TerrainModel, mask: LandMask): void {
  const macro = { height: (x: number, z: number) => terrain.macroHeight(x, z) };
  const blocked = (x: number, z: number) => {
    const m = mask.at(x, z);
    return (m & M_LAND) === 0 || (m & M_NEAR_WATER) !== 0;
  };
  const touches = (p: Vec2, self: Draft) => drafts.some((o) => o !== self && distanceToPolyline(p[0], p[1], o.pts) < 3);
  let n = 0;
  const joined = new Set<string>();
  const base = drafts.slice();
  for (const d of base) {
    const isBridge = d.forcedBridges.length > 0;
    if (d.cls !== 'freeway' && !isBridge) continue;
    for (const atStart of [true, false]) {
      const p = atStart ? d.pts[0]! : d.pts[d.pts.length - 1]!;
      if (touches(p, d)) continue;
      // Candidate targets: closest points on other surface trunk roads, nearest first.
      const cands: Array<{ dist: number; q: Vec2; o: Draft }> = [];
      for (const o of drafts) {
        if (o === d || o.cls === 'freeway') continue;
        const q = closestPointOnPolyline(p[0], p[1], o.pts);
        const dist = Math.hypot(q[0] - p[0], q[1] - p[1]);
        if (dist < 1600) cands.push({ dist, q, o });
      }
      cands.sort((a, b) => a.dist - b.dist);
      for (const c of cands.slice(0, 4)) {
        const key = [d.id, c.o.id].sort().join('|');
        if (joined.has(key)) break;
        const res = routeGradeLimited(p[0], p[1], c.q[0], c.q[1], macro, {
          cell: 20, maxGrade: CLASS_PARAMS.arterial.maxGrade * 0.8, margin: 300, blocked,
          turnCost: [0, 6, 20, 70, 200],
        });
        if (!res) continue;
        const len = polylineLength(res.points);
        if (len > c.dist * 2.2 + 200) continue;
        joined.add(key);
        const name = CONNECTOR_NAMES[n % CONNECTOR_NAMES.length]!;
        drafts.push({
          id: `conn:${n}`, name, ref: null, cls: 'arterial', lanes: 2, oneWay: false, speedKmh: 60, fromSpec: false,
          order: 1000 + n, pts: resampleKeepEnds(fillet(res.points, 160, 12, 5), 6), forcedBridges: [],
          routedSegments: 1, hairpins: 0, routeMs: res.ms,
        });
        n++;
        break;
      }
    }
  }
}

// ------------------------------------------------------------------------------------------------
// Sampling
// ------------------------------------------------------------------------------------------------

function sampleLine(d: Draft, geo: IslandGeo, terrain: TerrainModel, mask: LandMask): TrunkLine {
  const pts = d.pts;
  const total = polylineLength(pts);
  const n = Math.max(2, Math.round(total / TRUNK_DS) + 1);
  const ds = total / (n - 1);
  const x = new Float64Array(n), z = new Float64Array(n);
  // Walk the polyline once.
  let seg = 0, segStart = 0;
  let segLen = Math.hypot(pts[1]![0] - pts[0]![0], pts[1]![1] - pts[0]![1]);
  for (let i = 0; i < n; i++) {
    const s = Math.min(total, i * ds);
    while (seg < pts.length - 2 && segStart + segLen < s) {
      segStart += segLen;
      seg++;
      segLen = Math.hypot(pts[seg + 1]![0] - pts[seg]![0], pts[seg + 1]![1] - pts[seg]![1]);
    }
    const t = segLen > 0 ? clamp((s - segStart) / segLen, 0, 1) : 0;
    x[i] = pts[seg]![0] + (pts[seg + 1]![0] - pts[seg]![0]) * t;
    z[i] = pts[seg]![1] + (pts[seg + 1]![1] - pts[seg]![1]) * t;
  }
  const ground = new Float64Array(n);
  const water = new Uint8Array(n);
  for (let i = 0; i < n; i++) {
    const wx = x[i]!, wz = z[i]!;
    // Exact land test only near water; the mask answers everywhere else.
    if (!mask.isDry(wx, wz) && !geo.isLand(wx, wz)) {
      water[i] = 1;
      ground[i] = geo.waterBodyAt(wx, wz)?.surface ?? 0;
    } else ground[i] = terrain.height(wx, wz);
  }
  const lanesHalf = carriagewayHalfWidth({ lanesF: d.lanes, lanesB: d.oneWay ? 0 : d.lanes, oneWay: d.oneWay, section: CLASS_PARAMS[d.cls].section });
  return {
    id: d.id, name: d.name, ref: d.ref, cls: d.cls, lanes: d.lanes, oneWay: d.oneWay, speedKmh: d.speedKmh, fromSpec: d.fromSpec,
    order: d.order, x, z, y: new Float64Array(ground), ground, water, structure: new Uint8Array(n), length: total, halfWidth: lanesHalf,
    info: { routedSegments: d.routedSegments, hairpins: d.hairpins, routeMs: d.routeMs, groundGrade: maxGradeOf(ground, ds), grade: 0, maxCut: 0, maxFill: 0, bridgeM: 0, viaductM: 0, tunnelM: 0 },
  };
}

// ------------------------------------------------------------------------------------------------
// Crossings
// ------------------------------------------------------------------------------------------------

function findCrossings(lines: TrunkLine[]): TrunkCrossing[] {
  const out: TrunkCrossing[] = [];
  // Segment grid over all lines (entries: line index, segment index).
  const CELL = 64;
  const grid = new Map<number, number[]>();
  const key = (ix: number, iz: number) => (ix + 512) * 4096 + (iz + 512);
  lines.forEach((L, li) => {
    for (let i = 0; i + 1 < L.x.length; i++) {
      const ix0 = Math.floor(Math.min(L.x[i]!, L.x[i + 1]!) / CELL), ix1 = Math.floor(Math.max(L.x[i]!, L.x[i + 1]!) / CELL);
      const iz0 = Math.floor(Math.min(L.z[i]!, L.z[i + 1]!) / CELL), iz1 = Math.floor(Math.max(L.z[i]!, L.z[i + 1]!) / CELL);
      for (let iz = iz0; iz <= iz1; iz++) {
        for (let ix = ix0; ix <= ix1; ix++) {
          const k = key(ix, iz);
          let cell = grid.get(k);
          if (!cell) grid.set(k, (cell = []));
          cell.push(li, i);
        }
      }
    }
  });
  const found: TrunkCrossing[] = [];
  const seen = new Set<number>();
  lines.forEach((A, a) => {
    const dsA = A.length / (A.x.length - 1);
    for (let i = 0; i + 1 < A.x.length; i++) {
      const ax0 = A.x[i]!, az0 = A.z[i]!, ax1 = A.x[i + 1]!, az1 = A.z[i + 1]!;
      const ix0 = Math.floor(Math.min(ax0, ax1) / CELL), ix1 = Math.floor(Math.max(ax0, ax1) / CELL);
      const iz0 = Math.floor(Math.min(az0, az1) / CELL), iz1 = Math.floor(Math.max(az0, az1) / CELL);
      seen.clear();
      for (let iz = iz0; iz <= iz1; iz++) {
        for (let ix = ix0; ix <= ix1; ix++) {
          const cell = grid.get(key(ix, iz));
          if (!cell) continue;
          for (let k = 0; k < cell.length; k += 2) {
            const b = cell[k]!, j = cell[k + 1]!;
            if (b <= a) continue;
            const sk = b * 100000 + j;
            if (seen.has(sk)) continue;
            seen.add(sk);
            const B = lines[b]!;
            const hit = segIntersect(ax0, az0, ax1, az1, B.x[j]!, B.z[j]!, B.x[j + 1]!, B.z[j + 1]!);
            if (!hit) continue;
            const sb = (j + hit.u) * (B.length / (B.x.length - 1));
            found.push({ a, sa: (i + hit.t) * dsA, b, sb, x: hit.x, z: hit.z, atGrade: true, upper: -1, sin: hit.sin });
          }
        }
      }
    }
  });
  // End touches (T-junctions) that the proper test can miss by a hair.
  const boxes = lines.map((l) => {
    let minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity;
    for (let i = 0; i < l.x.length; i++) {
      minX = Math.min(minX, l.x[i]!); maxX = Math.max(maxX, l.x[i]!);
      minZ = Math.min(minZ, l.z[i]!); maxZ = Math.max(maxZ, l.z[i]!);
    }
    return { minX: minX - 5, maxX: maxX + 5, minZ: minZ - 5, maxZ: maxZ + 5 };
  });
  lines.forEach((L, li) => {
    for (const end of [0, L.x.length - 1]) {
      const px = L.x[end]!, pz = L.z[end]!;
      const sEnd = end === 0 ? 0 : L.length;
      lines.forEach((O, oi) => {
        if (oi === li) return;
        const bx = boxes[oi]!;
        if (px < bx.minX || px > bx.maxX || pz < bx.minZ || pz > bx.maxZ) return;
        if (found.some((f) => (f.a === li || f.b === li) && (f.a === oi || f.b === oi) && Math.hypot(f.x - px, f.z - pz) < 8)) return;
        const near = nearestOnLine(O, px, pz);
        if (near.d > 3) return;
        if (li < oi) found.push({ a: li, sa: sEnd, b: oi, sb: near.s, x: px, z: pz, atGrade: true, upper: -1, sin: 1 });
        else found.push({ a: oi, sa: near.s, b: li, sb: sEnd, x: px, z: pz, atGrade: true, upper: -1, sin: 1 });
      });
    }
  });
  // Dedupe hits closer than 8 m on the same pair (shared waypoints hit two segments).
  for (const f of found) if (!out.some((o) => o.a === f.a && o.b === f.b && Math.hypot(o.x - f.x, o.z - f.z) < 8)) out.push(f);
  for (const c of out) {
    const A = lines[c.a]!, B = lines[c.b]!;
    const nearEnd = (L: TrunkLine, s: number) => s < 40 || s > L.length - 40;
    if (A.cls === 'freeway' && B.cls === 'freeway') {
      c.atGrade = false;
      c.upper = A.order > B.order ? c.a : c.b;
    } else if (A.cls === 'freeway' || B.cls === 'freeway') {
      const fw = A.cls === 'freeway' ? c.a : c.b;
      const sFw = fw === c.a ? c.sa : c.sb;
      if (nearEnd(lines[fw]!, sFw)) c.atGrade = true;
      else {
        c.atGrade = false;
        c.upper = fw;
      }
    } else c.atGrade = true;
  }
  return out;
}

function segIntersect(ax: number, az: number, bx: number, bz: number, cx: number, cz: number, dx: number, dz: number): { t: number; u: number; x: number; z: number; sin: number } | null {
  const rx = bx - ax, rz = bz - az, sx = dx - cx, sz = dz - cz;
  const den = rx * sz - rz * sx;
  if (Math.abs(den) < 1e-9) return null;
  const qx = cx - ax, qz = cz - az;
  const t = (qx * sz - qz * sx) / den;
  const u = (qx * rz - qz * rx) / den;
  if (t < 0 || t > 1 || u < 0 || u > 1) return null;
  const sin = Math.abs(den) / (Math.hypot(rx, rz) * Math.hypot(sx, sz));
  return { t, u, x: ax + rx * t, z: az + rz * t, sin };
}

function nearestOnLine(L: TrunkLine, px: number, pz: number): { d: number; s: number } {
  let best = Infinity, bestS = 0;
  const ds = L.length / (L.x.length - 1);
  for (let i = 0; i + 1 < L.x.length; i++) {
    const { d2, t } = segmentDistSq(px, pz, L.x[i]!, L.z[i]!, L.x[i + 1]!, L.z[i + 1]!);
    if (d2 < best) {
      best = d2;
      bestS = (i + t) * ds;
    }
  }
  return { d: Math.sqrt(best), s: bestS };
}

// ------------------------------------------------------------------------------------------------
// Profiles
// ------------------------------------------------------------------------------------------------

function solveProfiles(lines: TrunkLine[], drafts: Draft[], crossings: TrunkCrossing[], geo: IslandGeo, terrain: TerrainModel): void {
  const P = TRUNK_PARAMS;
  const sampleOf = (L: TrunkLine, s: number) => clamp(Math.round((s / L.length) * (L.x.length - 1)), 0, L.x.length - 1);
  const dsOf = (L: TrunkLine) => L.length / (L.x.length - 1);
  const bounds = lines.map((L, li) => {
    const n = L.x.length;
    const lo = new Float64Array(n).fill(-Infinity);
    const hi = new Float64Array(n).fill(Infinity);
    const force = new Uint8Array(n);
    const d = drafts[li]!;
    const g = CLASS_PARAMS[L.cls].maxGrade;
    // Water: lakes get a low deck, the sea/harbor a navigation envelope rising from each shore.
    const distShore = shoreDistances(L.water, dsOf(L));
    for (let i = 0; i < n; i++) {
      if (!L.water[i]) continue;
      const wb = geo.waterBodyAt(L.x[i]!, L.z[i]!);
      if (wb && wb.surface > 1) lo[i] = wb.surface + P.lakeClearance;
      else lo[i] = (wb?.surface ?? 0) + Math.min(P.navMax, P.navBase + Math.min(P.navSlope, g) * distShore[i]!);
    }
    // Spec bridge flags: elevated at least a few metres over the ground.
    for (const [s0, s1] of d.forcedBridges) {
      for (let i = sampleOf(L, s0); i <= sampleOf(L, s1); i++) {
        force[i] = 1;
        if (!L.water[i]) lo[i] = Math.max(lo[i]!, L.ground[i]! + (i === 0 || i === n - 1 ? 0 : 3));
      }
    }
    // Ends sit on the ground (dead ends and junctions alike; junctions are re-pinned below).
    const start = L.water[0] ? undefined : L.ground[0]!;
    const end = L.water[n - 1] ? undefined : L.ground[n - 1]!;
    return { lo, hi, force, start: start as number | undefined, end: end as number | undefined };
  });

  const solve = (li: number) => {
    const L = lines[li]!;
    const B = bounds[li]!;
    const P2 = CLASS_PARAMS[L.cls];
    L.y = solveProfile({ ds: dsOf(L), ground: L.ground, lo: B.lo, hi: B.hi, maxGrade: P2.maxGrade, smoothWindow: P2.smoothWindow, start: B.start, end: B.end });
  };

  // Surface roads: at-grade junctions sit on the natural ground, shared by both roads.
  const surface = lines.map((_, i) => i).filter((i) => lines[i]!.cls !== 'freeway');
  for (const c of crossings) {
    if (!c.atGrade) continue;
    const A = lines[c.a]!, B = lines[c.b]!;
    if (A.cls === 'freeway' || B.cls === 'freeway') continue;
    const ia = sampleOf(A, c.sa), ib = sampleOf(B, c.sb);
    if (A.water[ia] || B.water[ib]) continue;
    const h = terrain.height(c.x, c.z);
    pin(bounds[c.a]!, A, ia, h);
    pin(bounds[c.b]!, B, ib, h);
  }
  for (const li of surface) solve(li);

  // Junctions the profiles could not honour (grade limits on steep ground pull the two roads
  // apart): the roads pass each other instead, the higher one on a bridge with road clearance
  // over the lower. A road end cannot pass over anything, so T-junctions stay at grade.
  const lifted = new Set<number>();
  for (const c of crossings) {
    if (!c.atGrade) continue;
    const A = lines[c.a]!, B = lines[c.b]!;
    if (A.cls === 'freeway' || B.cls === 'freeway') continue;
    if (c.sa < 1 || c.sa > A.length - 1 || c.sb < 1 || c.sb > B.length - 1) continue;
    const ya = A.y[sampleOf(A, c.sa)]!, yb = B.y[sampleOf(B, c.sb)]!;
    if (Math.abs(ya - yb) <= P.junctionMismatch) continue;
    c.atGrade = false;
    c.upper = ya > yb ? c.a : c.b;
    const U = lines[c.upper]!, D = c.upper === c.a ? B : A;
    const sU = c.upper === c.a ? c.sa : c.sb, sD = c.upper === c.a ? c.sb : c.sa;
    const deck = D.y[sampleOf(D, sD)]! + P.overpassClearance;
    const span = (D.halfWidth + 8) / Math.max(0.3, c.sin) + 6;
    const BU = bounds[c.upper]!;
    for (let i = sampleOf(U, sU - span); i <= sampleOf(U, sU + span); i++) {
      BU.hi[i] = Infinity;
      BU.lo[i] = Math.max(deck, U.water[i] ? BU.lo[i]! : -Infinity);
      BU.force[i] = 1;
    }
    lifted.add(c.upper);
  }
  for (const li of lifted) solve(li);

  // Pass 3: freeways in spec order; later interstates go over earlier ones.
  const freeways = lines.map((_, i) => i).filter((i) => lines[i]!.cls === 'freeway').sort((p, q) => lines[p]!.order - lines[q]!.order);
  for (const li of freeways) {
    const L = lines[li]!;
    const B = bounds[li]!;
    const n = L.x.length;
    const ds = dsOf(L);
    // Viaducts through dense districts.
    for (let i = 0; i < n; i++) {
      const dist = geo.districtAt(L.x[i]!, L.z[i]!);
      if (dist.density >= P.viaductDensity && !L.water[i]) {
        B.lo[i] = Math.max(B.lo[i]!, L.ground[i]! + P.viaductHeight);
        B.force[i] = 1;
      }
    }
    for (const c of crossings) {
      if (c.a !== li && c.b !== li) continue;
      const other = c.a === li ? c.b : c.a;
      const O = lines[other]!;
      const sMine = c.a === li ? c.sa : c.sb;
      const sOther = c.a === li ? c.sb : c.sa;
      if (c.atGrade) {
        // Freeway terminus meeting a surface road: the junction sits on the surface road.
        const h = O.y[sampleOf(O, sOther)]!;
        if (sMine < L.length / 2) B.start = h;
        else B.end = h;
        continue;
      }
      if (c.upper !== li) continue;
      const deck = O.y[sampleOf(O, sOther)]! + P.overpassClearance;
      const span = (O.halfWidth + 10) / Math.max(0.3, c.sin) + 10;
      const i0 = sampleOf(L, sMine - span), i1 = sampleOf(L, sMine + span);
      for (let i = i0; i <= i1; i++) {
        B.lo[i] = Math.max(B.lo[i]!, deck);
        B.force[i] = 1;
      }
    }
    void ds;
    solve(li);
  }

  // Structures and stats.
  lines.forEach((L, li) => {
    const P2 = CLASS_PARAMS[L.cls];
    const ds = dsOf(L);
    const elevatedKind = L.cls === 'freeway' || L.cls === 'ramp' ? S_VIADUCT : S_BRIDGE;
    L.structure = classifyStructures(L.y, L.ground, L.water, ds, {
      above: P2.structureAbove, below: P2.tunnelBelow, elevatedKind, mergeGap: 60, minLength: 30, minTunnel: 60,
    }, bounds[li]!.force);
    let maxCut = 0, maxFill = 0, br = 0, vi = 0, tu = 0;
    for (let i = 0; i < L.x.length; i++) {
      const k = L.structure[i]!;
      if (k === S_BRIDGE) br += ds;
      else if (k === S_VIADUCT) vi += ds;
      else if (k === S_TUNNEL) tu += ds;
      else {
        const dh = L.y[i]! - L.ground[i]!;
        maxFill = Math.max(maxFill, dh);
        maxCut = Math.max(maxCut, -dh);
      }
    }
    L.info.grade = maxGradeOf(L.y, ds);
    L.info.maxCut = maxCut;
    L.info.maxFill = maxFill;
    L.info.bridgeM = br;
    L.info.viaductM = vi;
    L.info.tunnelM = tu;
  });
}

function pin(B: { lo: Float64Array; hi: Float64Array; start?: number; end?: number }, L: TrunkLine, i: number, h: number): void {
  if (i === 0) B.start = h;
  else if (i === L.x.length - 1) B.end = h;
  B.lo[i] = h;
  B.hi[i] = h;
}

/** Distance (m) along the line from each water sample to the nearest land sample. */
function shoreDistances(water: Uint8Array, ds: number): Float64Array {
  const n = water.length;
  const d = new Float64Array(n).fill(Infinity);
  let last = -Infinity;
  for (let i = 0; i < n; i++) {
    if (!water[i]) last = i;
    d[i] = (i - last) * ds;
  }
  last = Infinity;
  for (let i = n - 1; i >= 0; i--) {
    if (!water[i]) last = i;
    d[i] = Math.min(d[i]!, (last - i) * ds);
  }
  for (let i = 0; i < n; i++) if (!Number.isFinite(d[i]!)) d[i] = n * ds;
  return d;
}

// ------------------------------------------------------------------------------------------------
// Helpers
// ------------------------------------------------------------------------------------------------

export function closestPointOnPolyline(x: number, z: number, pts: readonly Vec2[]): Vec2 {
  let best = Infinity;
  let q: Vec2 = pts[0]!;
  for (let i = 0; i + 1 < pts.length; i++) {
    const a = pts[i]!, b = pts[i + 1]!;
    const { d2, t } = segmentDistSq(x, z, a[0], a[1], b[0], b[1]);
    if (d2 < best) {
      best = d2;
      q = [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
    }
  }
  return q;
}

function cumulative(pts: readonly Vec2[]): number[] {
  const out = [0];
  for (let i = 1; i < pts.length; i++) out.push(out[i - 1]! + Math.hypot(pts[i]![0] - pts[i - 1]![0], pts[i]![1] - pts[i - 1]![1]));
  return out;
}

/** Uniform resample at about `step` metres, keeping both endpoints exactly. */
/**
 * Split long segments so no segment exceeds `maxLen`. Catmull–Rom through waypoints with very
 * unequal spacing overshoots (a 100 m stub next to a 2.6 km leg loops back on itself); evenly
 * spaced control points keep the spline on the waypoint polyline.
 */
function densifyMax(pts: readonly Vec2[], maxLen: number): Vec2[] {
  const out: Vec2[] = [pts[0]!];
  for (let i = 0; i + 1 < pts.length; i++) {
    const a = pts[i]!, b = pts[i + 1]!;
    const k = Math.max(1, Math.ceil(Math.hypot(b[0] - a[0], b[1] - a[1]) / maxLen));
    for (let j = 1; j <= k; j++) out.push([a[0] + ((b[0] - a[0]) * j) / k, a[1] + ((b[1] - a[1]) * j) / k]);
  }
  return out;
}

export function resampleKeepEnds(pts: readonly Vec2[], step: number): Vec2[] {
  if (pts.length < 2) return pts.slice();
  const cum = cumulative(pts);
  const total = cum[cum.length - 1]!;
  const n = Math.max(1, Math.round(total / step));
  const out: Vec2[] = [];
  let seg = 0;
  for (let i = 0; i <= n; i++) {
    const s = (i / n) * total;
    while (seg < pts.length - 2 && cum[seg + 1]! < s) seg++;
    const a = pts[seg]!, b = pts[seg + 1]!;
    const len = cum[seg + 1]! - cum[seg]!;
    const t = len > 0 ? clamp((s - cum[seg]!) / len, 0, 1) : 0;
    out.push([a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t]);
  }
  out[0] = pts[0]!;
  out[out.length - 1] = pts[pts.length - 1]!;
  return out;
}

function nowMs(): number {
  return typeof performance !== 'undefined' ? performance.now() : Date.now();
}
