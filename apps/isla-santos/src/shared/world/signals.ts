/**
 * Traffic signal timing: one pure function of the road network and a clock, shared by whatever
 * draws the lamps and whatever obeys them (traffic, pedestrians, later the server). They can
 * never disagree and need no messages between them.
 *
 * A signalled junction (RoadNode.control === 'signal') has phases: lists of approach indices
 * that get green together (gen/lanes.ts). The plan runs the phases in order; each is green,
 * then amber, then everything is red for a moment. Green time grows with the size of the roads
 * a phase serves. Junctions are offset from each other by a hash of their id, so the city does
 * not switch in unison.
 *
 * Clock: seconds. Single-player uses Engine.simTime (it stops while the game is paused); online
 * play will use the server's time.
 *
 * The plan is five numbers per approach (cycle, offset, greenStart, greenLen, amber), so a lamp
 * shader can work out its own colour from a time uniform with no per-frame work on the CPU:
 *   u = mod(time + offset, cycle) - greenStart, wrapped into [0, cycle)
 *   green while u < greenLen, amber while u < greenLen + amber, otherwise red.
 */
import { CLASS_PARAMS, type RoadEdge, type RoadNode } from './gen/roadTypes';

export type SignalAspect = 'green' | 'amber' | 'red';
/** For people on foot: start crossing, finish crossing but do not start, wait. */
export type WalkAspect = 'walk' | 'clear' | 'stop';

export const AMBER_S = 3.5;
export const ALL_RED_S = 1.5;
/** A walk signal turns to 'clear' this long before the traffic it holds back gets green. */
export const WALK_CLEARANCE_S = 8;

export interface ApproachSignal {
  /** Seconds into the cycle at which this approach turns green. */
  greenStart: number;
  greenLen: number;
}

export interface SignalPlan {
  node: number;
  /** Length of one full cycle, seconds. */
  cycle: number;
  /** Added to the clock before it is taken modulo the cycle. */
  offset: number;
  amber: number;
  allRed: number;
  /** One entry per RoadNode.approaches index. */
  approaches: ApproachSignal[];
}

/** Green seconds for a phase, from the biggest road it serves. */
function greenFor(edges: readonly RoadEdge[], node: RoadNode, phase: readonly number[]): number {
  let lanes = 1, rank = 1;
  for (const i of phase) {
    const ap = node.approaches[i];
    const e = ap && edges[ap.edge];
    if (!ap || !e) continue;
    lanes = Math.max(lanes, ap.dir === 1 ? e.lanesF : e.lanesB);
    rank = Math.max(rank, CLASS_PARAMS[e.cls].rank);
  }
  return Math.min(36, Math.max(12, 8 + 4 * lanes + 3 * Math.max(0, rank - 2)));
}

/** A stable pseudo-random fraction 0..1 for a junction id. */
function hash01(id: number): number {
  let h = (id | 0) * 0x9e3779b1;
  h ^= h >>> 15;
  h = Math.imul(h, 0x85ebca6b);
  h ^= h >>> 13;
  return ((h >>> 0) % 100000) / 100000;
}

/** The timing plan of a junction, or null when it has no signals. Cache it: it never changes. */
export function signalPlan(edges: readonly RoadEdge[], node: RoadNode): SignalPlan | null {
  if (node.control !== 'signal' || node.phases.length === 0) return null;
  const approaches: ApproachSignal[] = node.approaches.map(() => ({ greenStart: 0, greenLen: 0 }));
  let t = 0;
  for (const phase of node.phases) {
    const g = greenFor(edges, node, phase);
    for (const i of phase) {
      const a = approaches[i];
      if (a) {
        a.greenStart = t;
        a.greenLen = g;
      }
    }
    t += g + AMBER_S + ALL_RED_S;
  }
  // An approach no phase serves would wait for ever: let it go with the first phase.
  const first = node.phases[0]!;
  const lead = approaches[first[0] ?? 0];
  for (const a of approaches) {
    if (a.greenLen === 0 && lead) {
      a.greenStart = lead.greenStart;
      a.greenLen = lead.greenLen;
    }
  }
  return { node: node.id, cycle: t, offset: hash01(node.id) * t, amber: AMBER_S, allRed: ALL_RED_S, approaches };
}

/** Seconds since this approach last turned green, in [0, cycle). */
function sinceGreen(plan: SignalPlan, approach: number, timeS: number): number {
  const a = plan.approaches[approach];
  if (!a) return plan.cycle;
  const u = (timeS + plan.offset - a.greenStart) % plan.cycle;
  return u < 0 ? u + plan.cycle : u;
}

/** What the lamp facing this approach shows. */
export function signalAspect(plan: SignalPlan, approach: number, timeS: number): SignalAspect {
  const a = plan.approaches[approach];
  if (!a) return 'red';
  const u = sinceGreen(plan, approach, timeS);
  return u < a.greenLen ? 'green' : u < a.greenLen + plan.amber ? 'amber' : 'red';
}

/** Seconds until this approach is next green (0 while it is green). */
export function secondsToGreen(plan: SignalPlan, approach: number, timeS: number): number {
  const a = plan.approaches[approach];
  if (!a) return Infinity;
  const u = sinceGreen(plan, approach, timeS);
  return u < a.greenLen ? 0 : plan.cycle - u;
}

/** Seconds of green left for this approach (0 when it is not green). */
export function greenRemaining(plan: SignalPlan, approach: number, timeS: number): number {
  const a = plan.approaches[approach];
  if (!a) return 0;
  const u = sinceGreen(plan, approach, timeS);
  return u < a.greenLen ? a.greenLen - u : 0;
}

/**
 * The walk signal for the crossing over the road this approach arrives on. People cross while
 * that approach is held at red; vehicles turning across the crossing from the green phase give
 * way to them.
 */
export function walkAspect(plan: SignalPlan, approach: number, timeS: number): WalkAspect {
  const wait = secondsToGreen(plan, approach, timeS);
  if (wait === 0) return 'stop';
  const a = plan.approaches[approach];
  const u = sinceGreen(plan, approach, timeS);
  // Still amber for the traffic being held: not yet safe to step out.
  if (a && u < a.greenLen + plan.amber + plan.allRed) return 'stop';
  return wait > WALK_CLEARANCE_S ? 'walk' : 'clear';
}
