/**
 * Diamond interchanges: on/off ramps where a freeway passes over an arterial, highway or
 * collector.
 *
 * Layout per crossing X (freeway tangent f, right normal r; traffic drives on the right):
 *
 *        +f off-ramp  D1 ──taper──┐                 ┌──taper── M1  +f on-ramp
 *                                 └──── T+ ────────┘          (offset +OFF, right of +f)
 *   freeway  ═════════════════════════ X ═══════════════════════════════  →  +f
 *                                 ┌──── T− ────────┐
 *        −f on-ramp  M2 ──taper──┘                 └──taper── D2  −f off-ramp
 *
 * Each side is one path offset from the freeway centreline: it leaves the carriageway at the
 * diverge (or rejoins it at the merge) `reach` metres from X with a smoothstep taper, runs
 * parallel at OFF = freeway half-width + `gap`, and meets the crossing road at a terminal T where
 * the off-ramp ends and the on-ramp starts (one signalised junction per side, the classic
 * diamond). The far side mirrors it for the opposite carriageway.
 *
 * Vertical profile: pinned to the freeway while the two corridors still overlap, to the crossing
 * road at the terminal, grade-limited (7 %) and terrain-following in between. Where the freeway
 * runs on a viaduct through a dense district the ramp stays up beside it and descends only on
 * the final approach (5 % envelope), so the street grid passes under it.
 *
 * A side is built only if both its ramps stay on dry, unrestricted land, cross no other trunk
 * road or the railway, meet the road exactly once at a ground-level terminal away from its other
 * junctions, and solve within the grade limit without tunnels or deep cuts. Interchanges along
 * one freeway are spaced at least `spacing` apart (best-ranked crossing roads first).
 *
 * Output: ramp TrunkLines (class 'ramp', one lane, one-way in travel direction) appended to the
 * trunk build, plus at-grade TrunkCrossing records joining each ramp end to its host, so the
 * graph builder makes the diverge, merge and terminal junctions like any other trunk junction.
 */
import { clamp, type Vec2 } from '../../math/geom2d';
import type { MapSpec } from '../spec';
import { M_BEACH, M_LAKE, M_LAND, M_NEAR_WATER, M_PARK, M_PLAZA, M_RESTRICTED, type LandMask } from './mask';
import { classifyStructures, maxGradeOf, S_BRIDGE, S_GROUND, S_TUNNEL, S_VIADUCT, solveProfile } from './profile';
import { CLASS_PARAMS, carriagewayHalfWidth, type NetClass } from './roadTypes';
import { segmentIntersection } from './spatial';
import type { TerrainModel } from './terrain';
import { resampleKeepEnds, TRUNK_DS, type TrunkBuild, type TrunkCrossing, type TrunkLine } from './trunk';

export const INTERCHANGE_PARAMS = {
  /** Distance (m) from the crossing to the diverge / merge, along the freeway. */
  reach: 380,
  /** Extra reach (m) of the second side's ramps (separate diverge / merge nodes). */
  stagger: 25,
  /** Length (m) of the taper over which a ramp leaves / rejoins the carriageway. */
  taper: 200,
  /** Ramp centreline offset beyond the freeway carriageway edge (m). */
  gap: 18,
  /** Minimum distance (m) between two interchanges along one freeway. */
  spacing: 950,
  /** Ramp design grade (matches CLASS_PARAMS.ramp.maxGrade). */
  maxGrade: 0.07,
  /** Descent envelope (fraction) of ramps leaving an elevated freeway. */
  viaductDescent: 0.05,
  /** Deepest cutting (m) tolerated on a ramp. */
  maxCut: 10,
  /** Terminals keep this far (m) from the crossing road's ends and its other trunk junctions. */
  terminalClear: 45,
  /** Crossing road classes that get interchanges. */
  classes: ['highway', 'arterial', 'collector'] as readonly NetClass[],
} as const;

/** One built interchange (for stats, docs and tests). */
export interface Interchange {
  freeway: string;
  road: string;
  x: number;
  z: number;
  /** Arc length (m) of the crossing along the freeway. */
  sF: number;
  /** Exit number along the freeway (1 = nearest its first waypoint). */
  exit: number;
  /** Line indices (into TrunkBuild.lines) of the ramps built, two per served carriageway. */
  ramps: number[];
}

/** Land the ramps may use: dry, not a park, beach, plaza, lake, airfield, port or rail yard. */
const RAMP_BLOCKED = M_NEAR_WATER | M_LAKE | M_RESTRICTED | M_PARK | M_BEACH | M_PLAZA;

interface Station {
  s: number;
  x: number;
  z: number;
  /** Lateral offset (m) from the freeway centreline at this station (≥ 0, toward the side). */
  off: number;
}

/**
 * Add diamond interchanges to a finished trunk build (alignments and profiles solved). Appends
 * ramp lines to `build.lines` and their junctions to `build.crossings`; returns what was built.
 */
export function addInterchanges(build: TrunkBuild, spec: MapSpec, terrain: TerrainModel, mask: LandMask): Interchange[] {
  const P = INTERCHANGE_PARAMS;
  const lines = build.lines;
  const nBase = lines.length;
  const rail: Vec2[][] = spec.railways.map((r) => r.points.map((p) => [p[0], p[1]] as Vec2));

  // Candidates: grade-separated crossings with the freeway on top, best crossing roads first.
  const cands = build.crossings
    .filter((c) => {
      if (c.atGrade || c.upper < 0) return false;
      const other = c.upper === c.a ? c.b : c.a;
      return lines[c.upper]!.cls === 'freeway' && P.classes.includes(lines[other]!.cls);
    })
    .map((c) => {
      const fw = c.upper, road = c.upper === c.a ? c.b : c.a;
      return { c, fw, road, sF: fw === c.a ? c.sa : c.sb, sR: fw === c.a ? c.sb : c.sa };
    })
    .sort((p, q) =>
      CLASS_PARAMS[lines[q.road]!.cls].rank - CLASS_PARAMS[lines[p.road]!.cls].rank ||
      q.c.sin - p.c.sin || lines[p.fw]!.order - lines[q.fw]!.order || p.sF - q.sF);

  const placed = new Map<number, number[]>();
  const out: Interchange[] = [];
  for (const k of cands) {
    const fw = lines[k.fw]!, road = lines[k.road]!;
    const { sF, sR } = k;
    if (sF - P.reach - P.stagger - 20 < 0 || sF + P.reach + P.stagger + 20 > fw.length) continue;
    if ((placed.get(k.fw) ?? []).some((s) => Math.abs(s - sF) < P.spacing)) continue;
    if (sR < P.terminalClear || sR > road.length - P.terminalClear) continue;
    const ramps: number[] = [];
    for (const side of [1, -1] as const) {
      const built = buildSide(build, k.fw, k.road, sF, side, terrain, mask, rail);
      if (!built) continue;
      for (const r of built.lines) {
        lines.push(r);
        ramps.push(lines.length - 1);
      }
      const [off, on] = [lines.length - 2, lines.length - 1];
      for (const c of built.joins(off, on)) build.crossings.push(c);
    }
    if (!ramps.length) continue;
    placed.set(k.fw, [...(placed.get(k.fw) ?? []), sF]);
    out.push({ freeway: fw.id, road: road.id, x: k.c.x, z: k.c.z, sF, exit: 0, ramps });
  }
  // Exit numbers in order along each freeway; ramp names and stacking order.
  const byFw = new Map<string, Interchange[]>();
  for (const ic of out) byFw.set(ic.freeway, [...(byFw.get(ic.freeway) ?? []), ic]);
  for (const list of byFw.values()) {
    list.sort((p, q) => p.sF - q.sF);
    list.forEach((ic, i) => {
      ic.exit = i + 1;
      for (const r of ic.ramps) {
        const L = lines[r]!;
        const road = lines.find((l) => l.id === ic.road)!;
        L.name = L.id.endsWith(':off') ? `${L.ref} Exit ${ic.exit}: ${road.name}` : `${road.name} on-ramp to ${L.ref}`;
      }
    });
  }
  for (let i = nBase; i < lines.length; i++) lines[i]!.order = 1e6 + i;
  return out;
}

/**
 * Build the off-ramp and on-ramp of one side (side = +1: right of the freeway's direction of
 * digitisation, serving that carriageway; −1: the other carriageway). Null if any check fails.
 */
function buildSide(
  build: TrunkBuild, fwIdx: number, roadIdx: number, sF: number, side: 1 | -1,
  terrain: TerrainModel, mask: LandMask, rail: readonly Vec2[][],
): { lines: [TrunkLine, TrunkLine]; joins: (off: number, on: number) => TrunkCrossing[] } | null {
  const P = INTERCHANGE_PARAMS;
  const lines = build.lines;
  const fw = lines[fwIdx]!, road = lines[roadIdx]!;
  const rampLayout = { lanesF: 1, lanesB: 0, oneWay: true, section: CLASS_PARAMS.ramp.section };
  const rampHalf = carriagewayHalfWidth(rampLayout);
  const OFF = fw.halfWidth + P.gap;
  // The far side diverges / merges a little further out, so no two ramps share a freeway node.
  const reach = side === 1 ? P.reach : P.reach + P.stagger;
  const s0 = sF - reach, s1 = sF + reach;

  // ---- offset path along the freeway ---------------------------------------------------------
  const path: Station[] = [];
  const n = Math.ceil((s1 - s0) / TRUNK_DS);
  for (let i = 0; i <= n; i++) {
    const s = s0 + ((s1 - s0) * i) / n;
    const f = frameAt(fw, s);
    const off = OFF * Math.min(smoothstep((s - s0) / P.taper), smoothstep((s1 - s) / P.taper));
    // Right normal of the tangent (tx, tz) is (−tz, tx).
    path.push({ s, x: f.x - f.tz * off * side, z: f.z + f.tx * off * side, off });
  }

  // ---- terminal: the one place the path meets the crossing road -------------------------------
  const hits: Array<{ k: number; t: number; sRoad: number; x: number; z: number }> = [];
  const dsR = road.length / (road.x.length - 1);
  for (let k = 0; k + 1 < path.length; k++) {
    const a = path[k]!, b = path[k + 1]!;
    for (let j = 0; j + 1 < road.x.length; j++) {
      const h = segmentIntersection(a.x, a.z, b.x, b.z, road.x[j]!, road.z[j]!, road.x[j + 1]!, road.z[j + 1]!);
      if (!h) continue;
      hits.push({ k, t: h[0], sRoad: (j + h[1]) * dsR, x: a.x + (b.x - a.x) * h[0], z: a.z + (b.z - a.z) * h[0] });
    }
  }
  if (hits.length !== 1) return null;
  const T = hits[0]!;
  const sT = path[T.k]!.s + (path[T.k + 1]!.s - path[T.k]!.s) * T.t;
  // Full offset at the terminal (both tapers complete), on a ground-level stretch of the road.
  if (sT < s0 + P.taper + 20 || sT > s1 - P.taper - 20) return null;
  if (T.sRoad < P.terminalClear || T.sRoad > road.length - P.terminalClear) return null;
  const iR = Math.round(T.sRoad / dsR);
  for (let i = Math.max(0, iR - 4); i <= Math.min(road.x.length - 1, iR + 4); i++) if (road.structure[i] !== S_GROUND) return null;
  for (const c of build.crossings) {
    if (c.a !== roadIdx && c.b !== roadIdx) continue;
    if (c.a === fwIdx || c.b === fwIdx) continue;
    const s = c.a === roadIdx ? c.sa : c.sb;
    if (Math.abs(s - T.sRoad) < P.terminalClear) return null;
  }

  // Split at T: A = [s0 .. T], B = [T .. s1] (digitisation order).
  const tPt: Vec2 = [T.x, T.z];
  const A: Vec2[] = path.slice(0, T.k + 1).map((p) => [p.x, p.z] as Vec2);
  A.push(tPt);
  const B: Vec2[] = [tPt, ...path.slice(T.k + 1).map((p) => [p.x, p.z] as Vec2)];
  // Side +1 serves the carriageway running s0 → s1: off-ramp A, on-ramp B. Side −1 serves the
  // other one: off-ramp B reversed (from s1 to T), on-ramp A reversed (from T to s0).
  const offPts = side === 1 ? A : B.slice().reverse();
  const onPts = side === 1 ? B : A.slice().reverse();
  const sDiverge = side === 1 ? s0 : s1, sMerge = side === 1 ? s1 : s0;

  // ---- checks on the plan ----------------------------------------------------------------------
  for (const pts of [offPts, onPts]) {
    for (const p of pts) {
      const m = mask.at(p[0], p[1]);
      if (!(m & M_LAND) || m & RAMP_BLOCKED) return null;
    }
    if (crossesOthers(pts, lines, fwIdx, roadIdx, rail, tPt)) return null;
  }

  // ---- lines with profiles ---------------------------------------------------------------------
  const fwY = (s: number) => lerpAt(fw.y, fw.length, s);
  const roadY = lerpAt(road.y, road.length, T.sRoad);
  const elevated = fw.structure[sampleIdx(fw, sDiverge)] === S_VIADUCT && fw.structure[sampleIdx(fw, sMerge)] === S_VIADUCT;
  // Station along the freeway of every point of the ramp (for the overlap pin): project the
  // resampled points back onto the path's arc-length parametrisation.
  const make = (pts: Vec2[], fromFreeway: boolean): TrunkLine | null => {
    const res = resampleKeepEnds(pts, TRUNK_DS);
    const m = res.length;
    const len = polyLen(res);
    const ds = len / (m - 1);
    const x = new Float64Array(m), z = new Float64Array(m), ground = new Float64Array(m);
    const lo = new Float64Array(m).fill(-Infinity), hi = new Float64Array(m).fill(Infinity);
    for (let i = 0; i < m; i++) {
      x[i] = res[i]![0];
      z[i] = res[i]![1];
      ground[i] = terrain.height(x[i]!, z[i]!);
    }
    // Overlap with the freeway corridor near the diverge / merge: ride on the freeway profile.
    for (let i = 0; i < m; i++) {
      const st = nearestStation(path, x[i]!, z[i]!);
      const yF = fwY(st.s);
      if (st.off < fw.halfWidth + rampHalf + 2) {
        lo[i] = yF;
        hi[i] = yF;
      } else if (elevated) {
        // Beside a viaduct: stay up, descend toward the terminal on a gentle envelope.
        const toT = fromFreeway ? (m - 1 - i) * ds : i * ds;
        lo[i] = Math.min(yF, roadY + P.viaductDescent * toT);
      }
    }
    const start = fromFreeway ? fwY(sDiverge) : roadY;
    const end = fromFreeway ? roadY : fwY(sMerge);
    const y = solveProfile({ ds, ground, lo, hi, maxGrade: P.maxGrade, smoothWindow: CLASS_PARAMS.ramp.smoothWindow, start, end });
    if (Math.abs(y[0]! - start) > 0.05 || Math.abs(y[m - 1]! - end) > 0.05) return null;
    const grade = maxGradeOf(y, ds);
    if (grade > P.maxGrade + 0.004) return null;
    const water = new Uint8Array(m);
    const structure = classifyStructures(y, ground, water, ds, {
      above: CLASS_PARAMS.freeway.structureAbove, below: CLASS_PARAMS.ramp.tunnelBelow, elevatedKind: S_VIADUCT,
      mergeGap: 60, minLength: 30, minTunnel: 60,
    });
    let maxCut = 0, maxFill = 0, vi = 0;
    for (let i = 0; i < m; i++) {
      if (structure[i] === S_TUNNEL) return null;
      if (structure[i] === S_VIADUCT || structure[i] === S_BRIDGE) vi += ds;
      else {
        maxCut = Math.max(maxCut, ground[i]! - y[i]!);
        maxFill = Math.max(maxFill, y[i]! - ground[i]!);
      }
    }
    if (maxCut > P.maxCut) return null;
    const dir = compass(fromFreeway ? res[1]![0] - res[0]![0] : res[m - 1]![0] - res[m - 2]![0], fromFreeway ? res[1]![1] - res[0]![1] : res[m - 1]![1] - res[m - 2]![1]);
    const ref = fw.ref ? `${fw.ref} ${dir}` : `${fw.name} ${dir}`;
    return {
      // Named once the interchange's exit number is known (addInterchanges).
      id: `ramp:${fw.id}:${road.id}:${side > 0 ? 'a' : 'b'}:${fromFreeway ? 'off' : 'on'}`,
      name: '',
      ref, cls: 'ramp', lanes: 1, oneWay: true, speedKmh: CLASS_PARAMS.ramp.speedKmh, fromSpec: false, order: 0,
      x, z, y, ground, water, structure, length: len, halfWidth: rampHalf,
      info: {
        routedSegments: 0, hairpins: 0, routeMs: 0, groundGrade: maxGradeOf(ground, ds), grade, maxCut, maxFill,
        bridgeM: 0, viaductM: vi, tunnelM: 0,
      },
    };
  };
  const offLine = make(offPts, true);
  const onLine = offLine && make(onPts, false);
  if (!offLine || !onLine) return null;

  const D = offPts[0]!, M = onPts[onPts.length - 1]!;
  const joins = (off: number, on: number): TrunkCrossing[] => [
    { a: fwIdx, sa: sDiverge, b: off, sb: 0, x: D[0], z: D[1], atGrade: true, upper: -1, sin: 0 },
    { a: roadIdx, sa: T.sRoad, b: off, sb: offLine.length, x: T.x, z: T.z, atGrade: true, upper: -1, sin: 1 },
    { a: roadIdx, sa: T.sRoad, b: on, sb: 0, x: T.x, z: T.z, atGrade: true, upper: -1, sin: 1 },
    { a: fwIdx, sa: sMerge, b: on, sb: onLine.length, x: M[0], z: M[1], atGrade: true, upper: -1, sin: 0 },
  ];
  return { lines: [offLine, onLine], joins };
}

/**
 * True if the polyline crosses a railway or any trunk line other than its freeway, or meets the
 * crossing road anywhere but at the terminal `t`.
 */
function crossesOthers(pts: readonly Vec2[], lines: readonly TrunkLine[], fwIdx: number, roadIdx: number, rail: readonly Vec2[][], t: Vec2): boolean {
  let minX = Infinity, minZ = Infinity, maxX = -Infinity, maxZ = -Infinity;
  for (const p of pts) {
    minX = Math.min(minX, p[0]);
    maxX = Math.max(maxX, p[0]);
    minZ = Math.min(minZ, p[1]);
    maxZ = Math.max(maxZ, p[1]);
  }
  const hit = (qx: ArrayLike<number>, qz: ArrayLike<number>, count: number, skipNear: Vec2 | null): boolean => {
    for (let j = 0; j + 1 < count; j++) {
      const cx = qx[j]!, cz = qz[j]!, dx = qx[j + 1]!, dz = qz[j + 1]!;
      if (Math.max(cx, dx) < minX || Math.min(cx, dx) > maxX || Math.max(cz, dz) < minZ || Math.min(cz, dz) > maxZ) continue;
      for (let i = 0; i + 1 < pts.length; i++) {
        const a = pts[i]!, b = pts[i + 1]!;
        const h = segmentIntersection(a[0], a[1], b[0], b[1], cx, cz, dx, dz);
        if (!h) continue;
        if (skipNear) {
          const x = a[0] + (b[0] - a[0]) * h[0], z = a[1] + (b[1] - a[1]) * h[0];
          if (Math.hypot(x - skipNear[0], z - skipNear[1]) < 1) continue;
        }
        return true;
      }
    }
    return false;
  };
  for (let li = 0; li < lines.length; li++) {
    if (li === fwIdx) continue;
    const L = lines[li]!;
    if (hit(L.x, L.z, L.x.length, li === roadIdx ? t : null)) return true;
  }
  for (const r of rail) {
    const xs = r.map((p) => p[0]), zs = r.map((p) => p[1]);
    if (hit(xs, zs, r.length, null)) return true;
  }
  return false;
}

/** Position and unit tangent of a trunk line at arc length s (tangent blended between samples). */
function frameAt(L: TrunkLine, s: number): { x: number; z: number; tx: number; tz: number } {
  const n = L.x.length;
  const ds = L.length / (n - 1);
  const f = clamp(s / ds, 0, n - 1);
  const i = Math.min(n - 2, Math.floor(f));
  const t = f - i;
  const tan = (k: number) => {
    const a = Math.max(0, k - 1), b = Math.min(n - 1, k + 1);
    const dx = L.x[b]! - L.x[a]!, dz = L.z[b]! - L.z[a]!;
    const l = Math.hypot(dx, dz) || 1;
    return [dx / l, dz / l] as const;
  };
  const t0 = tan(i), t1 = tan(i + 1);
  let tx = t0[0] + (t1[0] - t0[0]) * t, tz = t0[1] + (t1[1] - t0[1]) * t;
  const l = Math.hypot(tx, tz) || 1;
  tx /= l;
  tz /= l;
  return { x: L.x[i]! + (L.x[i + 1]! - L.x[i]!) * t, z: L.z[i]! + (L.z[i + 1]! - L.z[i]!) * t, tx, tz };
}

function lerpAt(a: Float64Array, length: number, s: number): number {
  const n = a.length;
  const f = clamp((s / length) * (n - 1), 0, n - 1);
  const i = Math.min(n - 2, Math.floor(f));
  return a[i]! + (a[i + 1]! - a[i]!) * (f - i);
}

function sampleIdx(L: TrunkLine, s: number): number {
  return clamp(Math.round((s / L.length) * (L.x.length - 1)), 0, L.x.length - 1);
}

/** Path station nearest to (x, z), with its arc length and offset interpolated. */
function nearestStation(path: readonly Station[], x: number, z: number): { s: number; off: number } {
  let best = Infinity, bs = 0, bo = 0;
  for (let k = 0; k + 1 < path.length; k++) {
    const a = path[k]!, b = path[k + 1]!;
    const dx = b.x - a.x, dz = b.z - a.z;
    const l2 = dx * dx + dz * dz;
    const t = l2 > 0 ? clamp(((x - a.x) * dx + (z - a.z) * dz) / l2, 0, 1) : 0;
    const d2 = (a.x + dx * t - x) ** 2 + (a.z + dz * t - z) ** 2;
    if (d2 < best) {
      best = d2;
      bs = a.s + (b.s - a.s) * t;
      bo = a.off + (b.off - a.off) * t;
    }
  }
  return { s: bs, off: bo };
}

function smoothstep(u: number): number {
  const t = clamp(u, 0, 1);
  return t * t * (3 - 2 * t);
}

function polyLen(pts: readonly Vec2[]): number {
  let s = 0;
  for (let i = 1; i < pts.length; i++) s += Math.hypot(pts[i]![0] - pts[i - 1]![0], pts[i]![1] - pts[i - 1]![1]);
  return s;
}

/** Compass letter of a travel direction (x = east, z = south). */
function compass(dx: number, dz: number): 'N' | 'S' | 'E' | 'W' {
  if (Math.abs(dx) >= Math.abs(dz)) return dx >= 0 ? 'E' : 'W';
  return dz >= 0 ? 'S' : 'N';
}
