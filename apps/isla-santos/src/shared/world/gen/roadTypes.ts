/**
 * Road network data model — shared by world generation, meshing, physics, traffic AI, the map
 * UI and the server. Plain data (numbers, strings, typed arrays) so a built network can be
 * structured-cloned to a Web Worker or serialised.
 *
 * Geometry conventions (docs/CONVENTIONS.md): x = east, z = south, y = up, metres.
 * An edge's centreline is a polyline of [x, y, z] triples; `cum` holds the horizontal arc length
 * at every point. "Right" of a direction (dx, dz) is (-dz, dx): heading north, right is east.
 * Traffic drives on the right.
 */
import type { RoadClass } from '../spec';

/** Spec road classes plus generated kinds: local streets and freeway ramps. */
export type NetClass = RoadClass | 'local' | 'ramp';

/** What carries an edge: earth (cut/fill), a bridge (over water or a gorge), a viaduct, a tunnel. */
export type Structure = 'ground' | 'bridge' | 'viaduct' | 'tunnel';

/** How a junction is controlled (for traffic AI and signage). */
export type JunctionControl = 'none' | 'signal' | 'stop' | 'allway_stop' | 'yield' | 'priority';

export type Turn = 'left' | 'straight' | 'right' | 'uturn' | 'merge' | 'diverge';

/** Node role: a real junction, a dead end, a joint where an edge only changes structure/attributes. */
export type NodeKind = 'junction' | 'end' | 'joint' | 'merge' | 'diverge';

/** Cross-section of a road class (metres). Widths are per side unless stated. */
export interface CrossSection {
  laneWidth: number;
  /** Total width between the two carriageways (barrier, planted median or turn lane). */
  median: number;
  /** Paved shoulder next to the median, per carriageway. */
  innerShoulder: number;
  /** Shoulder or parking lane at the outer edge, per side. */
  outerShoulder: number;
  /** Sidewalk per side (0 for rural roads and freeways). */
  sidewalk: number;
}

/** Design parameters per class. Grades are fractions (0.06 = 6 %). */
export interface ClassParams {
  section: CrossSection;
  /** Design maximum grade of the finished profile. */
  maxGrade: number;
  /** Vertical-curve smoothing window (m) applied to the profile. */
  smoothWindow: number;
  /** Default speed limit (km/h) for generated roads of this class. */
  speedKmh: number;
  /** Default lanes per direction for generated roads of this class. */
  lanes: number;
  /** Embankment / cutting slope used when grading terrain to the road (rise per metre). */
  embankment: number;
  /** How far beyond the corridor the terrain may be graded (m). */
  gradeReach: number;
  /** Clearance (m) of an elevated deck over the ground before it counts as a structure. */
  structureAbove: number;
  /** Depth (m) of cut beyond which the road goes into a tunnel. */
  tunnelBelow: number;
  /** Rank for junction priority / drawing order (higher = more important). */
  rank: number;
}

export const CLASS_PARAMS: Record<NetClass, ClassParams> = {
  freeway: {
    section: { laneWidth: 3.6, median: 4, innerShoulder: 1.2, outerShoulder: 3, sidewalk: 0 },
    maxGrade: 0.06, smoothWindow: 160, speedKmh: 110, lanes: 4, embankment: 0.5, gradeReach: 60,
    structureAbove: 6, tunnelBelow: 22, rank: 7,
  },
  ramp: {
    section: { laneWidth: 3.6, median: 0, innerShoulder: 1, outerShoulder: 2.4, sidewalk: 0 },
    maxGrade: 0.07, smoothWindow: 60, speedKmh: 60, lanes: 1, embankment: 0.5, gradeReach: 40,
    structureAbove: 5, tunnelBelow: 20, rank: 6,
  },
  highway: {
    section: { laneWidth: 3.6, median: 1, innerShoulder: 0, outerShoulder: 2.4, sidewalk: 0 },
    maxGrade: 0.08, smoothWindow: 100, speedKmh: 70, lanes: 1, embankment: 0.55, gradeReach: 50,
    structureAbove: 6, tunnelBelow: 22, rank: 5,
  },
  arterial: {
    section: { laneWidth: 3.4, median: 3, innerShoulder: 0, outerShoulder: 2.4, sidewalk: 4 },
    maxGrade: 0.08, smoothWindow: 70, speedKmh: 50, lanes: 2, embankment: 0.6, gradeReach: 40,
    structureAbove: 5.5, tunnelBelow: 20, rank: 4,
  },
  mountain: {
    section: { laneWidth: 3.4, median: 0.3, innerShoulder: 0, outerShoulder: 1.2, sidewalk: 0 },
    maxGrade: 0.12, smoothWindow: 50, speedKmh: 70, lanes: 1, embankment: 0.7, gradeReach: 45,
    structureAbove: 9, tunnelBelow: 26, rank: 4,
  },
  collector: {
    section: { laneWidth: 3.3, median: 0.3, innerShoulder: 0, outerShoulder: 2.2, sidewalk: 3 },
    maxGrade: 0.1, smoothWindow: 50, speedKmh: 50, lanes: 1, embankment: 0.6, gradeReach: 35,
    structureAbove: 6, tunnelBelow: 20, rank: 3,
  },
  local: {
    section: { laneWidth: 3.1, median: 0, innerShoulder: 0, outerShoulder: 2.2, sidewalk: 2.5 },
    maxGrade: 0.15, smoothWindow: 30, speedKmh: 40, lanes: 1, embankment: 0.7, gradeReach: 25,
    structureAbove: 6, tunnelBelow: 18, rank: 2,
  },
  service: {
    section: { laneWidth: 3, median: 0, innerShoulder: 0, outerShoulder: 0.6, sidewalk: 0 },
    maxGrade: 0.15, smoothWindow: 30, speedKmh: 30, lanes: 1, embankment: 0.7, gradeReach: 20,
    structureAbove: 6, tunnelBelow: 18, rank: 1,
  },
};

/** Lateral layout of one edge, derived from its class, lane counts and section. */
export interface EdgeLayout {
  lanesF: number;
  lanesB: number;
  oneWay: boolean;
  section: CrossSection;
}

/** Half-width (m) of the paved carriageway (lanes + median + shoulders/parking). */
export function carriagewayHalfWidth(l: EdgeLayout): number {
  const s = l.section;
  if (l.oneWay) return (l.lanesF * s.laneWidth + s.innerShoulder + s.outerShoulder) / 2;
  const side = Math.max(l.lanesF, l.lanesB) * s.laneWidth + s.innerShoulder + s.outerShoulder;
  return side + s.median / 2;
}

/** Half-width (m) of the whole corridor: carriageway plus sidewalks. */
export function corridorHalfWidth(l: EdgeLayout): number {
  return carriagewayHalfWidth(l) + l.section.sidewalk;
}

/**
 * Signed lateral offsets (positive = right of a→b) of every lane centre: forward lanes first
 * (index 0 = kerbside), then backward lanes (index 0 = kerbside of the b→a carriageway).
 */
export function laneOffsets(l: EdgeLayout): Array<{ dir: 1 | -1; index: number; offset: number }> {
  const s = l.section;
  const out: Array<{ dir: 1 | -1; index: number; offset: number }> = [];
  if (l.oneWay) {
    // Carriageway spans [-H, H] with the inner shoulder on the left and the outer one on the
    // right, so the lanes' right edge sits at H - outerShoulder.
    const total = l.lanesF * s.laneWidth;
    const right = total / 2 + (s.innerShoulder - s.outerShoulder) / 2;
    for (let i = 0; i < l.lanesF; i++) out.push({ dir: 1, index: i, offset: right - s.laneWidth * (i + 0.5) });
    return out;
  }
  const inner = s.median / 2 + s.innerShoulder;
  for (let i = 0; i < l.lanesF; i++) out.push({ dir: 1, index: i, offset: inner + s.laneWidth * (l.lanesF - 1 - i + 0.5) });
  for (let i = 0; i < l.lanesB; i++) out.push({ dir: -1, index: i, offset: -(inner + s.laneWidth * (l.lanesB - 1 - i + 0.5)) });
  return out;
}

export interface RoadNode {
  id: number;
  x: number;
  y: number;
  z: number;
  kind: NodeKind;
  /** Incident edge ids, sorted clockwise by the direction the edge leaves the node. */
  edges: number[];
  control: JunctionControl;
  /** Radius (m) of the junction box; edges get their normal cross-section beyond it. */
  radius: number;
  /** Dead end with a turnaround bulb (cul-de-sac); `radius` is the bulb radius. */
  culDeSac: boolean;
  /** Lanes entering the junction, one entry per incoming carriageway. */
  approaches: Approach[];
  /** Lane-to-lane movements through the junction. */
  connections: LaneConnection[];
  /** Signal phases: each is a list of approach indices that get green together. */
  phases: number[][];
}

export interface Approach {
  edge: number;
  /** Travel direction along the edge when entering this node (+1: the node is the edge's `b`). */
  dir: 1 | -1;
  /** Must stop (stop/all-way stop) or yield (priority junctions, merges) before entering. */
  yields: boolean;
  /** Distance (m) of the stop line from the node centre, measured along the edge. */
  stopLine: number;
}

export interface LaneConnection {
  /** Lane id entering the junction. */
  from: number;
  /** Lane id leaving the junction. */
  to: number;
  turn: Turn;
}

export interface RoadEdge {
  id: number;
  a: number;
  b: number;
  cls: NetClass;
  /** Street name (original), e.g. "Calloway Avenue" or "Interstate 3 — Crosstown Freeway". */
  name: string;
  /** Route shield ("I-3", "SR-9") or null. */
  ref: string | null;
  /** Spec road id for trunk roads (also generated trunk connectors), "st:<district>:<n>" for streets. */
  roadId: string;
  /** True for the spec's trunk network (and generated trunk connectors/ramps). */
  trunk: boolean;
  /** District at the edge midpoint. */
  district: string;
  structure: Structure;
  oneWay: boolean;
  /** Lanes in the a→b and b→a directions. */
  lanesF: number;
  lanesB: number;
  section: CrossSection;
  /** Half-width of the paved carriageway and of the full corridor (with sidewalks). */
  halfWidth: number;
  corridorHalf: number;
  speedKmh: number;
  /** Centreline: [x, y, z] per point. */
  pts: Float64Array;
  /** Horizontal arc length (m) at each point. */
  cum: Float64Array;
  length: number;
  /** Lanes of this edge are ids firstLane .. firstLane + lanesF + lanesB - 1 (forward first). */
  firstLane: number;
  /** Steepest grade along the edge over 20 m windows (fraction). */
  maxGrade: number;
}

export interface Lane {
  id: number;
  edge: number;
  dir: 1 | -1;
  /** 0 = kerbside lane in its travel direction. */
  index: number;
  /** Signed offset of the lane centre from the centreline, positive = right of a→b. */
  offset: number;
  width: number;
}

/** A railway corridor with its graded profile (rendered and graded like a road). */
export interface RailLine {
  id: string;
  name: string;
  tracks: number;
  /** Half-width of the track bed (m). */
  halfWidth: number;
  pts: Float64Array;
  cum: Float64Array;
  length: number;
  /** Structure per point (index into STRUCTURES). */
  structure: Uint8Array;
  /** Every place a road crosses the line, in order along it. */
  crossings: RailCrossing[];
}

/**
 * A road crossing the railway: 'level' (at grade — the rail meets the road surface; gates and
 * signals for trains belong here), 'over' (the rail bridges the road) or 'under' (the rail runs
 * beneath the road in a short covered cutting or the road is elevated).
 */
export interface RailCrossing {
  /** Arc length along the rail (m). */
  s: number;
  x: number;
  z: number;
  /** Road edge id. */
  edge: number;
  kind: 'level' | 'over' | 'under';
  /** Rail height minus road height at the crossing (m). */
  dy: number;
}

export const STRUCTURES: readonly Structure[] = ['ground', 'bridge', 'viaduct', 'tunnel'];

/** Number of points of an edge. */
export function edgePointCount(e: RoadEdge): number {
  return e.pts.length / 3;
}

/**
 * Position on an edge at horizontal arc length `s` (clamped) with a lateral offset (positive =
 * right of a→b). Writes into `out` and returns it; also writes the unit tangent (a→b).
 */
export function edgePointAt(
  e: RoadEdge,
  s: number,
  lateral: number,
  out: { x: number; y: number; z: number; tx: number; tz: number },
): { x: number; y: number; z: number; tx: number; tz: number } {
  const n = e.cum.length;
  const p = e.pts;
  if (s <= 0 || n < 2) return writePoint(p, 0, 1, 0, lateral, out);
  if (s >= e.length) return writePoint(p, n - 2, n - 1, 1, lateral, out);
  // Binary search for the segment containing s.
  let lo = 0, hi = n - 1;
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1;
    if (e.cum[mid]! <= s) lo = mid;
    else hi = mid;
  }
  const seg = e.cum[hi]! - e.cum[lo]!;
  return writePoint(p, lo, hi, seg > 0 ? (s - e.cum[lo]!) / seg : 0, lateral, out);
}

function writePoint(
  p: Float64Array,
  i: number,
  j: number,
  t: number,
  lateral: number,
  out: { x: number; y: number; z: number; tx: number; tz: number },
): { x: number; y: number; z: number; tx: number; tz: number } {
  const ax = p[i * 3]!, ay = p[i * 3 + 1]!, az = p[i * 3 + 2]!;
  const bx = p[j * 3]!, by = p[j * 3 + 1]!, bz = p[j * 3 + 2]!;
  let tx = bx - ax, tz = bz - az;
  const len = Math.hypot(tx, tz) || 1;
  tx /= len;
  tz /= len;
  out.tx = tx;
  out.tz = tz;
  out.x = ax + (bx - ax) * t - tz * lateral;
  out.z = az + (bz - az) * t + tx * lateral;
  out.y = ay + (by - ay) * t;
  return out;
}
