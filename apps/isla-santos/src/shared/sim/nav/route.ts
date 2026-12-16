/**
 * Where to drive: weighted wandering for ambient cars and A* routes between places.
 *
 * Wandering picks the next movement at the end of the lane a car is on. Ambient traffic should
 * look like it is going somewhere, so the weights keep cars on the bigger roads (arterials,
 * collectors, highways), let a few explore local streets, keep them out of dead ends and service
 * alleys, and send a sensible share on and off the freeway at interchanges.
 *
 * Routes are planned over lanes (A* with travel time as the cost): a route is the list of links
 * to follow, and a lane change shows up as two consecutive lanes of the same carriageway, so the
 * lane to be in for the next turn falls out of the search.
 *
 * Pure TypeScript, no allocation per wander pick.
 */
import type { NetClass } from '../../world/gen/roadTypes';
import { CONTROL, TURN, type LaneGraph } from './laneGraph';

/** How attractive each road class is to a wandering car. */
export const WANDER_CLASS: Record<NetClass, number> = {
  freeway: 2.2, ramp: 0.9, highway: 2.4, arterial: 3, mountain: 0.8, collector: 2.2, local: 0.55, service: 0.08,
};
/** A movement from the lane the car is already in beats one that needs a lane change. */
const OWN_LANE = 2.5;
/** Preference by turn kind (index = TURN). */
const WANDER_TURN = [2.6, 0.9, 1.25, 1, 1, 0.55];

/** Weight of taking connector `c` for a wandering car (0 = never). */
export function wanderWeight(g: LaneGraph, c: number): number {
  if (g.laneClosed[g.connTo[c]!]) return 0;
  const from = g.edgeOf(g.connFrom[c]!), to = g.edgeOf(g.connTo[c]!);
  let w = WANDER_CLASS[to.cls] * WANDER_TURN[g.connTurn[c]!]!;
  if (to.roadId === from.roadId) w *= 1.6;
  // A lane that only leads to a turning circle: for the few who live there.
  // A stub with no room to turn round properly: nobody.
  if (g.connTurn[c] !== TURN.uturn && g.isDeadEnd(g.connTo[c]!)) w *= g.laneLength[g.connTo[c]!]! < 45 ? 0.0005 : 0.1;
  return w;
}

/**
 * Pick the next connector for a car on `lane`. With `anyLane`, movements from the other lanes of
 * the carriageway count too (the car will change lanes for them). `u` is a uniform random number
 * in [0, 1). Returns a connector id, or -1 at a lane with no way on.
 */
export function pickWander(g: LaneGraph, lane: number, anyLane: boolean, u: number): number {
  let first = lane, count = 1;
  if (anyLane) {
    const e = g.edgeOf(lane);
    first = g.laneDir[lane] === 1 ? e.firstLane : e.firstLane + e.lanesF;
    count = g.laneDir[lane] === 1 ? e.lanesF : e.lanesB;
  }
  let total = 0;
  for (let l = first; l < first + count; l++) {
    for (let i = g.outStart[l]!; i < g.outStart[l + 1]!; i++) total += wanderWeight(g, g.outConn[i]!) * (l === lane ? OWN_LANE : 1);
  }
  if (total <= 0) return -1;
  let r = u * total, last = -1;
  for (let l = first; l < first + count; l++) {
    for (let i = g.outStart[l]!; i < g.outStart[l + 1]!; i++) {
      const c = g.outConn[i]!;
      const w = wanderWeight(g, c) * (l === lane ? OWN_LANE : 1);
      if (w <= 0) continue;
      last = c;
      r -= w;
      if (r <= 0) return c;
    }
  }
  return last;
}

/** Seconds a movement costs a route beyond its length. */
const TURN_COST = [1, 6, 3, 12, 2, 2];
const CONTROL_COST = [0, 10, 5, 6, 3, 2];
const LANE_CHANGE_COST = 2.5;
const V_MAX = 31;

/** A* over lanes. Reusable; one search at a time. */
export class RoutePlanner {
  readonly #g: LaneGraph;
  readonly #cost: Float32Array;
  readonly #prev: Int32Array;
  /** Connector taken into a lane, or -1 for a lane change (or the start). */
  readonly #via: Int32Array;
  readonly #state: Uint8Array;
  readonly #touched: number[] = [];
  readonly #heap: number[] = [];
  /** Priority of each heap entry (cost so far + estimate), parallel to #heap. */
  readonly #keys: number[] = [];
  /** Lanes expanded by the last search. */
  expanded = 0;

  constructor(g: LaneGraph) {
    this.#g = g;
    this.#cost = new Float32Array(g.laneCount);
    this.#prev = new Int32Array(g.laneCount);
    this.#via = new Int32Array(g.laneCount);
    this.#state = new Uint8Array(g.laneCount);
  }

  /**
   * Fastest route from the start of lane `from` to lane `to`: link ids in driving order (lanes
   * and connectors; two lanes in a row mean a lane change), or null when there is none.
   */
  plan(from: number, to: number, maxExpand = 200000): number[] | null {
    const g = this.#g, nodes = g.roads.nodes;
    for (const l of this.#touched) this.#state[l] = 0;
    this.#touched.length = 0;
    this.#heap.length = 0;
    this.#keys.length = 0;
    this.expanded = 0;
    const goal = nodes[g.laneStart[to]!]!;
    const h = (l: number) => {
      const n = nodes[g.laneEnd[l]!]!;
      return Math.hypot(n.x - goal.x, n.z - goal.z) / V_MAX;
    };
    const open = (l: number, cost: number, prev: number, via: number) => {
      if (this.#state[l] === 2 || (this.#state[l] === 1 && this.#cost[l]! <= cost)) return;
      if (this.#state[l] === 0) this.#touched.push(l);
      this.#state[l] = 1;
      this.#cost[l] = cost;
      this.#prev[l] = prev;
      this.#via[l] = via;
      this.#push(l, cost + h(l));
    };
    open(from, 0, -1, -1);
    while (this.#heap.length) {
      const l = this.#pop();
      if (this.#state[l] === 2) continue;
      this.#state[l] = 2;
      if (l === to) return this.#unwind(to);
      if (++this.expanded > maxExpand) return null;
      const base = this.#cost[l]! + g.laneLength[l]! / g.laneSpeed[l]!;
      for (let i = g.outStart[l]!; i < g.outStart[l + 1]!; i++) {
        const c = g.outConn[i]!;
        if (g.laneClosed[g.connTo[c]!]) continue;
        open(g.connTo[c]!, base + TURN_COST[g.connTurn[c]!]! + CONTROL_COST[g.nodeControl[g.connNode[c]!]!]! * (g.connYields[c] || g.nodeControl[g.connNode[c]!] === CONTROL.signal ? 1 : 0.2), l, c);
      }
      // Lane changes need some road to happen on.
      if (g.laneLength[l]! > 30) {
        if (g.laneLeft[l]! >= 0) open(g.laneLeft[l]!, this.#cost[l]! + LANE_CHANGE_COST, l, -1);
        if (g.laneRight[l]! >= 0) open(g.laneRight[l]!, this.#cost[l]! + LANE_CHANGE_COST, l, -1);
      }
    }
    return null;
  }

  #unwind(to: number): number[] {
    const out: number[] = [];
    for (let l = to; l >= 0; l = this.#prev[l]!) {
      out.push(l);
      if (this.#via[l]! >= 0) out.push(this.#g.connLink(this.#via[l]!));
    }
    return out.reverse();
  }

  #push(l: number, prio: number): void {
    const heap = this.#heap, keys = this.#keys;
    let i = heap.length;
    heap.push(l);
    keys.push(prio);
    while (i > 0) {
      const p = (i - 1) >> 1;
      if (keys[p]! <= prio) break;
      heap[i] = heap[p]!;
      keys[i] = keys[p]!;
      i = p;
    }
    heap[i] = l;
    keys[i] = prio;
  }

  #pop(): number {
    const heap = this.#heap, keys = this.#keys;
    const top = heap[0]!;
    const last = heap.pop()!, lastKey = keys.pop()!;
    const n = heap.length;
    if (n > 0) {
      let i = 0;
      for (;;) {
        let c = 2 * i + 1;
        if (c >= n) break;
        if (c + 1 < n && keys[c + 1]! < keys[c]!) c++;
        if (keys[c]! >= lastKey) break;
        heap[i] = heap[c]!;
        keys[i] = keys[c]!;
        i = c;
      }
      heap[i] = last;
      keys[i] = lastKey;
    }
    return top;
  }
}
