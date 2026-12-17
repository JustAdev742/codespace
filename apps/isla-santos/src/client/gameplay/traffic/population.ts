/**
 * Who is on the road: how many cars, where they appear, when they go.
 *
 * How many. The quality profile's trafficBudget is the most the machine should carry. Of that,
 * the hour takes its share (rush hours full, the small hours nearly empty) and so does the place:
 * every lane around the player counts its metres weighted by road class and by how busy its
 * district is, and the budget is on the road in full only where that sum reaches CFG.fullArea
 * (a city centre). A country road at the same hour carries a handful of cars.
 *
 * Where. A car appears on a lane picked in proportion to the same weights, at a random point,
 * if the player cannot see that point: outside the view, behind a building, or so far away
 * that a car is a few pixels. The area cars are put in runs ahead of a moving player and the
 * nearest distance grows with speed, so a fast drive down a freeway finds cars ahead in both
 * carriageways, and the ones left behind are taken away to pay for them.
 *
 * When they go. Beyond the area and out of sight (a car still in sight down a long avenue keeps
 * going until it is a few pixels); when there are more than the place and hour call for (unseen);
 * and when the simulation has flagged a car as stuck beyond recovery (unseen as well: the player
 * never watches a car vanish). Taking unseen cars away early and putting new ones in nearer, on
 * streets close to the player, is what keeps the budget where it is seen.
 *
 * At the start and after a jump (respawn, debug teleport) the street is filled at once, without
 * regard to the view: the player has not seen the place yet.
 */
import { CLASS_DENSITY, districtTraffic, modelWeights, pickPaint, pickWeighted, trafficLevel } from '../../../shared/content/traffic';
import { samplePath, type PathSample } from '../../../shared/sim/nav/laneGraph';
import { MODELS, TIER, type Car } from './cars';
import { CFG } from './config';
import type { TrafficSystem } from './system';

const S: PathSample = { x: 0, y: 0, z: 0, tx: 0, tz: 1, ty: 0, v: 0, seg: 0 };
/** Nearest to the player a car is put when the street is filled at once. */
const WARM_MIN = 34;

export class Population {
  /** Cars wanted on the road now, and the weighted lane-metres that number came from. */
  target = 0;
  area = 0;
  level = 1;
  /** Seconds left of filling without regard to the view. */
  warm = 4;
  /** Tried and failed to place a car, by reason (for tuning). */
  readonly rejected = { far: 0, near: 0, seen: 0, taken: 0, model: 0 };

  readonly #sys: TrafficSystem;
  readonly #edges: number[] = [];
  readonly #lanes: number[] = [];
  readonly #cum: number[] = [];
  readonly #weights: number[] = [];
  #total = 0;
  #timer = 0;
  #refresh = 0;
  #rng: number;
  #lastX = NaN;
  #lastZ = NaN;
  #cx = 0;
  #cz = 0;
  #cursor = 0;

  constructor(sys: TrafficSystem) {
    this.#sys = sys;
    this.#rng = (sys.data.seed ^ 0x9e3779b9) | 1;
  }

  /** Deterministic for a given world and sequence of calls; never Math.random. */
  #random(): number {
    let x = this.#rng;
    x ^= x << 13;
    x ^= x >>> 17;
    x ^= x << 5;
    this.#rng = x;
    return (x >>> 0) / 4294967296;
  }

  /** Cars with a driver, in either moving tier. */
  get count(): number {
    return this.#sys.sim.count;
  }

  step(dt: number): void {
    if ((this.#timer -= dt) > 0) return;
    this.#timer = CFG.populationPeriod;
    const sys = this.#sys, p = sys.player;
    if (!p.known) return;
    // The first fill waits for the car models: an empty street must not use up the grace period.
    let ready = true;
    for (let m = 0; m < MODELS.length && ready; m++) ready = sys.fleet.ready(m);
    if (ready) this.warm = Math.max(0, this.warm - CFG.populationPeriod);
    // A jump: the player is suddenly somewhere else.
    if (Number.isFinite(this.#lastX) && Math.hypot(p.x - this.#lastX, p.z - this.#lastZ) > 45) {
      this.warm = 4;
      this.#refresh = 0;
    }
    this.#lastX = p.x;
    this.#lastZ = p.z;

    // The area in question runs ahead of a moving player.
    const lead = Math.min(CFG.leadMax, p.speed * CFG.leadSeconds);
    const inv = p.speed > 0.5 ? lead / p.speed : 0;
    this.#cx = p.x + p.vx * inv;
    this.#cz = p.z + p.vz * inv;
    if ((this.#refresh -= CFG.populationPeriod) <= 0) {
      this.#refresh = 1.2;
      this.#survey();
    }

    this.level = trafficLevel(sys.conditions.hours());
    const budget = sys.settings.quality.trafficBudget * sys.multiplier;
    this.target = sys.forcedTarget ?? Math.round(budget * this.level * Math.min(1, this.area / CFG.fullArea));

    this.#cull();
    const want = this.target - this.count;
    if (want <= 0 || this.#total <= 0) return;
    const warm = this.warm > 0 || sys.forcedTarget !== null;
    // Filling at once is allowed many more tries than topping up.
    // A fast player leaves a thin ring where cars may appear (far enough ahead, still in the
    // area): more tries, or the road ahead empties while cars behind are taken away.
    let tries = warm ? 60 : 10 + Math.floor(p.speed / 2), made = 0;
    const most = warm ? Math.min(want, 24) : Math.min(want, CFG.spawnPerPass);
    while (tries-- > 0 && made < most) if (this.#place(warm)) made++;
  }

  /**
   * Distance at which a lane gets half its plain share of new cars. Nearness matters to a player
   * on foot or in slow traffic; at speed the cars must go far ahead, so the bias fades out.
   */
  get #nearScale(): number {
    return CFG.nearScale + CFG.nearScalePerSpeed * this.#sys.player.speed;
  }

  /** The lanes around the area's centre and what each is worth. */
  #survey(): void {
    const sys = this.#sys, g = sys.graph, edges = g.roads.edges;
    const list = this.#edges, lanes = this.#lanes, cum = this.#cum;
    list.length = 0;
    lanes.length = 0;
    cum.length = 0;
    sys.grid.query(this.#cx, this.#cz, CFG.spawnMax, list);
    const r2 = CFG.spawnMax * CFG.spawnMax;
    let area = 0, total = 0;
    for (let i = 0; i < list.length; i++) {
      const e = edges[list[i]!]!;
      const cls = CLASS_DENSITY[e.cls];
      if (cls <= 0) continue;
      // The part of the edge that lies in the area, by its centreline points.
      const pts = e.pts;
      let inside = 0, n = 0, dsum = 0;
      for (let k = 0; k + 2 < pts.length; k += 3, n++) {
        const dx = pts[k]! - this.#cx, dz = pts[k + 2]! - this.#cz, d2 = dx * dx + dz * dz;
        if (d2 < r2) {
          inside++;
          dsum += Math.sqrt(d2);
        }
      }
      if (inside === 0) continue;
      const w = cls * districtTraffic(sys.data.geo.district(e.district).density) * e.length * (inside / n);
      // Streets near the player get more of the new cars than their length alone gives them:
      // that is where cars are seen. (How many there are still follows the whole area.)
      const dm = dsum / inside / this.#nearScale;
      const near = w / (1 + dm * dm);
      const count = e.lanesF + e.lanesB;
      for (let k = 0; k < count; k++) {
        const lane = e.firstLane + k;
        if (g.laneClosed[lane] || g.laneLength[lane]! < 16) continue;
        area += w;
        total += near;
        lanes.push(lane);
        cum.push(total);
      }
    }
    this.#total = total;
    this.area = area;
  }

  /** Take away cars that are out of the area, surplus or stuck - where no one is looking. */
  #cull(): void {
    const sys = this.#sys, p = sys.player;
    const rail = sys.rail;
    let over = this.count - this.target;
    const force = sys.forcedTarget !== null;
    // A share of the cars each pass: all of them within a second.
    const n = Math.min(rail.length, Math.max(8, Math.ceil(rail.length / 5)));
    for (let k = 0; k < n && rail.length > 0; k++) {
      const car = rail[this.#cursor++ % rail.length]!;
      const a = car.agent!;
      const d = Math.hypot(car.x - p.x, car.z - p.z);
      const dc = Math.hypot(car.x - this.#cx, car.z - this.#cz);
      let go = false;
      if (dc > CFG.despawn) go = d > CFG.sight || this.warm > 0 || sys.hidden(car.x, car.y + 0.8, car.z, d);
      else if (dc > CFG.keepHidden + CFG.keepHiddenPerSpeed * p.speed) go = sys.hidden(car.x, car.y + 0.8, car.z, d);
      else if (a.stuck && d > 30 && sys.hidden(car.x, car.y + 0.8, car.z, d)) {
        go = true;
        sys.counters.stuckRemoved++;
      } else if (over > 0 && (force || (d > 40 && sys.hidden(car.x, car.y + 0.8, car.z, d)))) go = true;
      if (!go) continue;
      sys.remove(car);
      sys.counters.despawned++;
      over--;
    }
    if (this.#cursor > 1 << 20) this.#cursor = 0;
    // Traffic cars under physics that have wandered right out of the area go as well.
    const phys = sys.phys;
    for (let i = phys.length - 1; i >= 0; i--) {
      const car = phys[i]!;
      if (!car.agent || !car.vehicle) continue;
      const q = car.vehicle.currPos;
      const d = Math.hypot(q.x - p.x, q.z - p.z);
      if (d > CFG.despawn || (car.agent.stuck && d > 60 && sys.hidden(q.x, q.y + 0.8, q.z, d))) {
        sys.remove(car);
        sys.counters.despawned++;
      }
    }
  }

  /** Try one random spot. */
  #place(warm: boolean): boolean {
    const sys = this.#sys, g = sys.graph, p = sys.player;
    const cum = this.#cum;
    // A lane in proportion to its worth (binary search over the running totals).
    const r = this.#random() * this.#total;
    let lo = 0, hi = cum.length - 1;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (cum[mid]! > r) hi = mid;
      else lo = mid + 1;
    }
    const lane = this.#lanes[lo]!;
    const path = g.path(lane);
    const s = 7 + this.#random() * Math.max(0, path.length - 14);
    samplePath(path, s, 0, S);
    const dc = Math.hypot(S.x - this.#cx, S.z - this.#cz);
    if (dc > CFG.spawnMax) {
      this.rejected.far++;
      return false;
    }
    const d = Math.hypot(S.x - p.x, S.z - p.z);
    if (d < (warm ? WARM_MIN : CFG.spawnMin + CFG.spawnPerSpeed * p.speed)) {
      this.rejected.near++;
      return false;
    }
    if (!warm && !sys.hidden(S.x, S.y + 0.8, S.z, d)) {
      this.rejected.seen++;
      return false;
    }
    const e = g.edgeOf(lane);
    const district = sys.data.geo.district(e.district);
    const weights = this.#weights;
    const sum = modelWeights(district.archetype, district.wealth, weights);
    const model = pickWeighted(weights, sum, this.#random());
    if (!sys.fleet.ready(model)) {
      this.rejected.model++;
      return false;
    }
    const paint = pickPaint(MODELS[model]!.id, this.#random());
    const car = sys.addRail(lane, s, model, paint, (this.#random() * 0x7fffffff) | 0);
    if (!car) {
      this.rejected.taken++;
      return false;
    }
    return true;
  }

  /** Take every traffic car off the road (debug, measurements). */
  clear(): void {
    const sys = this.#sys;
    for (let i = sys.rail.length - 1; i >= 0; i--) sys.remove(sys.rail[i]!);
    for (let i = sys.phys.length - 1; i >= 0; i--) {
      const car: Car = sys.phys[i]!;
      if (car.agent && car.tier === TIER.physics) sys.remove(car);
    }
  }
}
