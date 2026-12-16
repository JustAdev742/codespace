/**
 * Lane-level data for traffic AI: lane ids and centre offsets per edge, the approaches into every
 * junction, lane-to-lane connections through it (with turn types) and its control (signals with
 * two-phase plans, stop signs, all-way stops, yields, priority for freeway/ramp merges).
 *
 * Right-hand traffic. Lane index 0 is the kerbside lane of its carriageway. Movements:
 *   right turns from the kerbside lane into the target's kerbside lane,
 *   left turns from the innermost lane into the target's innermost lane,
 *   straight on from every lane into the same index (extra lanes merge into the last one),
 *   U-turns only at dead ends (every turning circle connects back into the other direction).
 * Then no lane is left out: an entering lane without a movement (the middle lane of a three-lane
 * approach at a T) copies the movement of its nearest neighbour lane, and a leaving lane nobody
 * feeds (the middle lane after a turn) is fed by the movement into its nearest neighbour lane.
 *
 * Freeway ↔ ramp movements (diverges and merges, interchanges.ts) run kerbside lane to kerbside
 * lane only, and never across the median (the other carriageway cannot reach the ramp).
 *
 * Control rules (by road rank, roadTypes.CLASS_PARAMS[cls].rank):
 *   freeway involved                 → priority (the ramp or minor road yields); the node is a
 *                                      'merge' or 'diverge' when a ramp joins or leaves there
 *   ramp terminal on a surface road  → signal (road phase, ramp phase)
 *   top rank ≥ arterial and the second ≥ collector → signal (phases by axis)
 *   one road clearly dominant         → stop for the minor approaches
 *   equal local roads, 4+ arms        → all-way stop
 *   equal local roads, T junction     → stop for the stem
 */
import { leaveAngle } from './graph';
import { CLASS_PARAMS, laneOffsets, type Approach, type Lane, type LaneConnection, type RoadEdge, type RoadNode, type Turn } from './roadTypes';

export interface LaneStats {
  lanes: number;
  connections: number;
  signals: number;
  stops: number;
  allwayStops: number;
  priority: number;
}

export function buildLanes(nodes: RoadNode[], edges: RoadEdge[]): { lanes: Lane[]; stats: LaneStats } {
  const lanes: Lane[] = [];
  for (const e of edges) {
    e.firstLane = lanes.length;
    const offs = laneOffsets({ lanesF: e.lanesF, lanesB: e.lanesB, oneWay: e.oneWay, section: e.section });
    for (const o of offs) lanes.push({ id: lanes.length, edge: e.id, dir: o.dir, index: o.index, offset: o.offset, width: e.section.laneWidth });
  }
  const stats: LaneStats = { lanes: lanes.length, connections: 0, signals: 0, stops: 0, allwayStops: 0, priority: 0 };
  for (const n of nodes) {
    n.approaches = [];
    n.connections = [];
    n.phases = [];
    n.control = 'none';
    // Arms: every incident edge with the direction leaving the node.
    const arms = n.edges.map((id) => {
      const e = edges[id]!;
      const leavesForward = e.a === n.id; // leaving along a→b
      const ang = leaveAngle(e, n.id);
      return {
        e,
        ang,
        // Lanes entering the node from this arm and leaving the node onto it.
        inLanes: lanesOf(e, leavesForward ? -1 : 1),
        outLanes: lanesOf(e, leavesForward ? 1 : -1),
        dirIn: (leavesForward ? -1 : 1) as 1 | -1,
      };
    });
    // Self-loops (an edge from n back to n) contribute two arms; rare, keep both.
    for (const arm of arms) {
      if (!arm.inLanes.length) continue;
      const approach: Approach = { edge: arm.e.id, dir: arm.dirIn, yields: false, stopLine: Math.max(2, n.radius + 1) };
      n.approaches.push(approach);
      // Travel direction when arriving = opposite of the arm's leave direction.
      const inX = -Math.cos(arm.ang), inZ = -Math.sin(arm.ang);
      const k = arm.inLanes.length;
      for (const out of arms) {
        if (!out.outLanes.length) continue;
        const same = out === arm;
        const ox = Math.cos(out.ang), oz = Math.sin(out.ang);
        const cross = inX * oz - inZ * ox, dot = inX * ox + inZ * oz;
        const deg = (Math.atan2(cross, dot) * 180) / Math.PI;
        const m = out.outLanes.length;
        const push = (from: number, to: number) => {
          n.connections.push({ from: arm.inLanes[from]!, to: out.outLanes[to]!, turn });
        };
        let turn: Turn;
        if (!same && (arm.e.cls === 'ramp') !== (out.e.cls === 'ramp') && (arm.e.cls === 'freeway' || out.e.cls === 'freeway')) {
          // Diverge onto / merge from a ramp: kerbside lanes only, never across the median.
          if (Math.abs(deg) >= 40) continue;
          turn = arm.e.cls === 'ramp' ? 'merge' : 'diverge';
          push(0, 0);
          continue;
        }
        if (same) turn = 'uturn';
        else if (arms.length === 2 || Math.abs(deg) < 35) turn = 'straight';
        else if (Math.abs(deg) > 165) turn = 'uturn';
        else turn = deg > 0 ? 'right' : 'left';
        if (turn === 'uturn' && arms.length > 1) continue;
        if (turn === 'right') push(0, 0);
        else if (turn === 'left' || turn === 'uturn') push(k - 1, m - 1);
        else for (let i = 0; i < k; i++) push(i, Math.min(i, m - 1));
      }
    }
    fillLaneGaps(n.connections, arms);
    stats.connections += n.connections.length;
    if (arms.length < 3) continue;
    // Control.
    const ranks = arms.map((a) => CLASS_PARAMS[a.e.cls].rank);
    const sorted = ranks.slice().sort((a, b) => b - a);
    const r1 = sorted[0]!, r2 = sorted[1]!;
    const freeway = arms.some((a) => a.e.cls === 'freeway');
    const ramp = arms.some((a) => a.e.cls === 'ramp');
    const approachArm = (ap: Approach) => arms.find((a) => a.e.id === ap.edge && a.dirIn === ap.dir)!;
    if (freeway) {
      n.control = 'priority';
      for (const ap of n.approaches) ap.yields = !(approachArm(ap).e.cls === 'freeway');
      stats.priority++;
      if (ramp && arms.every((a) => a.e.cls === 'freeway' || a.e.cls === 'ramp')) {
        n.kind = arms.some((a) => a.e.cls === 'ramp' && a.inLanes.length > 0) ? 'merge' : 'diverge';
      }
    } else if (ramp) {
      // Diamond ramp terminal: the crossing road and the ramps take turns.
      n.control = 'signal';
      stats.signals++;
      const a: number[] = [], b: number[] = [];
      n.approaches.forEach((ap, i) => (approachArm(ap).e.cls === 'ramp' ? b : a).push(i));
      n.phases = b.length ? [a, b] : [a];
    } else if (r1 >= 4 && r2 >= 3) {
      n.control = 'signal';
      stats.signals++;
      // Two phases split by axis: the axis of the most important arm and the rest.
      const main = arms[ranks.indexOf(r1)]!.ang;
      const a: number[] = [], b: number[] = [];
      n.approaches.forEach((ap, i) => {
        const d = Math.abs(Math.sin(approachArm(ap).ang - main));
        (d < 0.6 ? a : b).push(i);
      });
      n.phases = b.length ? [a, b] : [a];
    } else if (r1 > r2 || ranks.filter((r) => r === r1).length === 2) {
      // A through road (the two top-rank arms) with minor side roads.
      n.control = 'stop';
      stats.stops++;
      const top = arms.filter((x) => CLASS_PARAMS[x.e.cls].rank === r1);
      for (const ap of n.approaches) ap.yields = !(top.length <= 2 && top.includes(approachArm(ap)));
    } else if (arms.length >= 4) {
      n.control = 'allway_stop';
      stats.allwayStops++;
      for (const ap of n.approaches) ap.yields = true;
    } else {
      // Equal T: the two arms closest to a straight line are the through road; the stem stops.
      n.control = 'stop';
      stats.stops++;
      let bestPair: [number, number] = [0, 1], bestD = -Infinity;
      for (let i = 0; i < arms.length; i++) {
        for (let j = i + 1; j < arms.length; j++) {
          const d = -Math.cos(arms[i]!.ang - arms[j]!.ang); // 1 when opposite
          if (d > bestD) {
            bestD = d;
            bestPair = [i, j];
          }
        }
      }
      for (const ap of n.approaches) {
        const idx = arms.indexOf(approachArm(ap));
        ap.yields = idx !== bestPair[0] && idx !== bestPair[1];
      }
    }
  }
  return { lanes, stats };
}

/**
 * Give every lane of an approach a movement and every lane of an exit a feed, when some lane of
 * that approach (exit) has one: a missing lane copies the movements of its nearest lane (ties go
 * to the kerbside lane).
 */
function fillLaneGaps(conns: LaneConnection[], arms: ReadonlyArray<{ inLanes: number[]; outLanes: number[] }>): void {
  if (!conns.length) return;
  const n0 = conns.length;
  const nearest = (lanes: number[], has: (l: number) => boolean, i: number): number => {
    for (let d = 1; d < lanes.length; d++) {
      if (i - d >= 0 && has(lanes[i - d]!)) return lanes[i - d]!;
      if (i + d < lanes.length && has(lanes[i + d]!)) return lanes[i + d]!;
    }
    return -1;
  };
  const from = new Set<number>(), to = new Set<number>();
  for (const c of conns) {
    from.add(c.from);
    to.add(c.to);
  }
  for (const arm of arms) {
    arm.inLanes.forEach((lane, i) => {
      if (from.has(lane)) return;
      const src = nearest(arm.inLanes, (l) => from.has(l), i);
      if (src < 0) return;
      for (let c = 0; c < n0; c++) if (conns[c]!.from === src) conns.push({ from: lane, to: conns[c]!.to, turn: conns[c]!.turn });
    });
  }
  const n1 = conns.length;
  for (let c = n0; c < n1; c++) to.add(conns[c]!.to);
  for (const arm of arms) {
    arm.outLanes.forEach((lane, i) => {
      if (to.has(lane)) return;
      const src = nearest(arm.outLanes, (l) => to.has(l), i);
      if (src < 0) return;
      for (let c = 0; c < n1; c++) if (conns[c]!.to === src) conns.push({ from: conns[c]!.from, to: lane, turn: conns[c]!.turn });
    });
  }
}

/** Lane ids of an edge in one travel direction, kerbside first. */
export function lanesOf(e: RoadEdge, dir: 1 | -1): number[] {
  const out: number[] = [];
  if (dir === 1) for (let i = 0; i < e.lanesF; i++) out.push(e.firstLane + i);
  else for (let i = 0; i < e.lanesB; i++) out.push(e.firstLane + e.lanesF + i);
  return out;
}

export type { LaneConnection };
