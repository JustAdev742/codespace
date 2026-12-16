/**
 * Cars at the kerb.
 *
 * The bays of a street are a pure function of the road data (shared/sim/traffic/parking.ts),
 * and so is whether a bay is taken, by which model, in which colour: a hash of the world seed,
 * the edge and the bay decides, against an occupancy that depends on the district and the hour
 * (people park where they work by day and where they live at night). So a street looks the same
 * each time the player comes back at the same hour, and nothing is stored.
 *
 * Streets get their parked cars as they come within range of the player, a couple of edges a
 * step, nearest first; streets that fall out of range lose them. A bay the player has emptied
 * (drove the car away, or knocked it out of its place) stays empty for the session, and no car
 * is stood where a real Vehicle already is.
 *
 * A parked car is scenery (one instance in the fleet renderer, a fixed collider near the
 * player) until it is hit or its door is tried; then the traffic system makes it a Vehicle.
 */
import { modelWeights, parkingOccupancy, pickPaint, pickWeighted } from '../../../shared/content/traffic';
import { hasKerbParking, parkingSlots, type ParkingSlot } from '../../../shared/sim/traffic/parking';
import { MODELS, WIDEST } from './cars';
import { CFG } from './config';
import type { TrafficSystem } from './system';

/** Bay key: edge * BAY_KEY + bay index (three rows of up to 4096 bays). */
export const BAY_KEY = 16384;
/** Streets keep their cars until this much beyond the range at which they got them. */
const KEEP_MARGIN = 70;
const NOT = 0, QUEUED = 1, DONE = 2;

export class Parking {
  /** Bays the player has emptied this session. */
  readonly vacated = new Set<number>();
  /** Streets that have their parked cars now. */
  edges = 0;
  /** Scale on the occupancy (debug). */
  scale = 1;

  readonly #sys: TrafficSystem;
  readonly #state: Uint8Array;
  readonly #keep: Uint32Array;
  readonly #dist: Float32Array;
  readonly #done: number[] = [];
  readonly #queue: number[] = [];
  readonly #near: number[] = [];
  readonly #slots: ParkingSlot[] = [];
  readonly #weights: number[] = [];
  #stamp = 0;
  #timer = 0;
  readonly #byDistance = (a: number, b: number): number => this.#dist[b]! - this.#dist[a]!;

  constructor(sys: TrafficSystem) {
    this.#sys = sys;
    const n = sys.data.roads.edges.length;
    this.#state = new Uint8Array(n);
    this.#keep = new Uint32Array(n);
    this.#dist = new Float32Array(n);
  }

  step(dt: number): void {
    const sys = this.#sys;
    if (!sys.player.known) return;
    if ((this.#timer -= dt) <= 0) {
      this.#timer = 0.5;
      this.#sweep();
    }
    // Every model must be ready: which car stands in a bay may not depend on loading order.
    for (let m = 0; m < MODELS.length; m++) if (!sys.fleet.ready(m)) return;
    const queue = this.#queue;
    for (let k = 0; k < CFG.parkEdgesPerStep && queue.length > 0; k++) this.#realise(queue.pop()!);
  }

  /** Nearest distance from a point to an edge's centreline points. */
  #edgeDistance(id: number, x: number, z: number): number {
    const pts = this.#sys.data.roads.edges[id]!.pts;
    let best = Infinity;
    for (let k = 0; k + 2 < pts.length; k += 3) {
      const dx = pts[k]! - x, dz = pts[k + 2]! - z;
      const d2 = dx * dx + dz * dz;
      if (d2 < best) best = d2;
    }
    return Math.sqrt(best);
  }

  /** Which streets are in range now: queue the new ones, clear the ones left behind. */
  #sweep(): void {
    const sys = this.#sys, p = sys.player, edges = sys.data.roads.edges;
    const near = this.#near, state = this.#state, keep = this.#keep, queue = this.#queue;
    const stamp = ++this.#stamp;
    near.length = 0;
    sys.grid.query(p.x, p.z, CFG.parkRange + KEEP_MARGIN, near);
    let queued = false;
    for (let i = 0; i < near.length; i++) {
      const id = near[i]!;
      if (state[id] === NOT && !hasKerbParking(edges[id]!)) continue;
      const d = this.#edgeDistance(id, p.x, p.z);
      if (d > CFG.parkRange + KEEP_MARGIN) continue;
      keep[id] = stamp;
      this.#dist[id] = d;
      if (state[id] === NOT && d < CFG.parkRange) {
        state[id] = QUEUED;
        queue.push(id);
        queued = true;
      }
    }
    // Nearest street last, so pop() takes it first.
    if (queued || queue.length > 1) {
      for (let i = queue.length - 1; i >= 0; i--) {
        const id = queue[i]!;
        if (keep[id] === stamp) continue;
        state[id] = NOT;
        queue.splice(i, 1);
      }
      queue.sort(this.#byDistance);
    }
    // Streets out of range lose their cars.
    const done = this.#done;
    let dropped = false;
    for (let i = done.length - 1; i >= 0; i--) {
      const id = done[i]!;
      if (keep[id] === stamp) continue;
      state[id] = NOT;
      done[i] = done[done.length - 1]!;
      done.pop();
      dropped = true;
    }
    if (dropped) {
      const parked = sys.parked;
      for (let i = parked.length - 1; i >= 0; i--) {
        const car = parked[i]!;
        if (state[car.slotEdge] !== DONE) sys.remove(car);
      }
    }
    this.edges = done.length;
  }

  /** Stand the cars of one street. */
  #realise(id: number): void {
    const sys = this.#sys, data = sys.data;
    this.#state[id] = DONE;
    this.#done.push(id);
    this.edges = this.#done.length;
    const slots = this.#slots;
    slots.length = 0;
    if (parkingSlots(sys.graph, id, slots, WIDEST, data.seed) === 0) return;
    const e = data.roads.edges[id]!;
    const district = data.geo.district(e.district);
    const occupancy = parkingOccupancy(district.archetype, district.density, sys.conditions.hours(), e.cls) * this.scale;
    const weights = this.#weights;
    const sum = modelWeights(district.archetype, district.wealth, weights);
    const vehicles = sys.vehicles.vehicles;
    for (let i = 0; i < slots.length; i++) {
      const slot = slots[i]!;
      if (slot.u >= occupancy) continue;
      const key = id * BAY_KEY + slot.index;
      if (this.vacated.has(key)) continue;
      // Not where a real car already stands (the player's, one left about, one just knocked out of this bay).
      let clear = true;
      for (let k = 0; k < vehicles.length && clear; k++) {
        const q = vehicles[k]!.currPos;
        clear = (q.x - slot.x) ** 2 + (q.z - slot.z) ** 2 > 20;
      }
      if (!clear || sys.reserved(slot.x, slot.z)) continue;
      const model = pickWeighted(weights, sum, slot.um);
      const paint = pickPaint(MODELS[model]!.id, slot.up);
      // Most drivers leave the wheels straight; some leave them turned.
      const t = (slot.up * 977) % 1;
      const steer = t < 0.3 ? (t / 0.3 - 0.5) * 0.7 : 0;
      sys.addParked(model, paint, slot.x, data.groundHeight(slot.x, slot.z), slot.z, slot.heading, Math.atan(slot.slope), key, id, steer);
    }
  }

  /** Does this street have its parked cars now? */
  has(edge: number): boolean {
    return this.#state[edge] === DONE;
  }

  /** Forget every street's cars (debug: they are stood again within a second or two). */
  reset(): void {
    const sys = this.#sys;
    for (let i = sys.parked.length - 1; i >= 0; i--) sys.remove(sys.parked[i]!);
    this.#state.fill(NOT);
    this.#done.length = 0;
    this.#queue.length = 0;
    this.edges = 0;
    this.#timer = 0;
  }
}
