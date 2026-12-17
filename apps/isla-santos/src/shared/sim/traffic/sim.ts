/**
 * Traffic simulation: drivers on the lane graph.
 *
 * Every step each driver works out one acceleration from the things that can hold it back, and
 * the smallest wins:
 *
 *   speed      the limit and the bends ahead (the path's safe speed, scaled by the driver's
 *              temperament), followed with the Intelligent Driver Model's free-road term;
 *   leader     the car ahead on its path, across junctions, with the IDM gap term. Cars on its own
 *              links are found by arc length; anything else whose body is in the swept corridor
 *              ahead (a car cutting in, one crossing in a junction, the player's car, a person,
 *              a wreck) is found geometrically and treated the same way;
 *   junction   until a driver may enter, the stop line is a standing obstacle. Whether it may is
 *              decided here from the junction's control: the signal aspect (shared/world/signals,
 *              the same function that lights the lamps), a full stop at stop signs, first come
 *              first served at all-way stops, gap acceptance against traffic with priority, no
 *              entering while a crossing movement is inside or while there is no room beyond
 *              (never block the box). Left turns across oncoming traffic on a green or from the
 *              main road wait INSIDE the junction, as real drivers do, and clear it when the
 *              oncoming stream stops.
 *
 * Lane changes (for the next turn, or past something slow) and pulling round a stopped obstacle
 * are lateral offsets from the path that ease in over a distance, so the body swings as a car's
 * would. Deadlocks are broken by drivers getting pushy after waiting, then forcing their way
 * through at a crawl; what still cannot move is flagged for removal out of sight.
 *
 * The same driver runs both simulation tiers: a kinematic car is moved here; a physics car
 * (TrafficSim.syncExternal) reports its pose and takes the acceleration and a point to steer for.
 *
 * Pure TypeScript, deterministic, no allocation per step. Runs in Node.
 */
import { signalAspect, signalPlan, type SignalPlan } from '../../world/signals';
import { B_PLAN, CONTROL, TURN, samplePath, projectOnPath, type LaneGraph, type LinkPath, type PathSample } from '../nav/laneGraph';
import { pickWander } from '../nav/route';
import { Agent, BLOCK, DEFAULT_SHAPE, MODE, type CarShape } from './agent';
import { hasKerbParking } from './parking';

/** Something in the world that is not simulated traffic: the player, cars under physics, wrecks. */
export interface Obstacle {
  active: boolean;
  x: number;
  y: number;
  z: number;
  heading: number;
  halfL: number;
  halfW: number;
  vx: number;
  vz: number;
  /** A person on foot (drivers keep further away and sound the horn sooner). */
  person: boolean;
  /** Caller's reference. */
  ref: number;
}

/** A vehicle with its siren on: traffic makes room for it. */
export interface Siren {
  x: number;
  z: number;
  vx: number;
  vz: number;
}

export interface SpawnOptions {
  shape?: CarShape;
  model?: number;
  tag?: number;
  seed?: number;
  /** Initial speed (m/s); default: the safe speed where it starts. */
  speed?: number;
}

export interface TrafficStats {
  /** Cars removed because nothing could unblock them. */
  removedStuck: number;
  /** Lane changes started. */
  laneChanges: number;
  /** Times a driver pulled round an obstacle. */
  passes: number;
  /** Times a driver, tired of waiting, started taking any gap it could find. */
  pushes: number;
  /** Times a driver gave up on the rules and crept through (the last step before `stuck`). */
  forced: number;
}

const B_MAX = 8;
/** Seconds a driver wants between clearing a conflict point and the next car reaching it ... */
const GAP_MARGIN = 1.6;
/** ... and what it settles for once it has started to go. */
const GAP_MARGIN_GOING = 0.5;
/** Least clear distance behind a standing obstacle from which a car can pull out round it. */
const PASS_ROOM = 1.5;
/** The braking (m/s^2) an impatient driver is willing to force on traffic that has priority. */
const PUSH_BRAKE = 3;
const CELL = 32;
const GRID = 4096;
const SMOOTH = (u: number): number => (u <= 0 ? 0 : u >= 1 ? 1 : u * u * (3 - 2 * u));
const ASPECT = { green: 0, amber: 1, red: 2 } as const;

/** Result of projecting a point onto a driver's path ahead. */
interface Ahead {
  /** Distance along the path from the front axle (negative: behind it). */
  along: number;
  /** Signed distance from the path (+ right). */
  lat: number;
  /** Direction of the path there. */
  tx: number;
  tz: number;
}

export class TrafficSim {
  readonly graph: LaneGraph;
  /** Pool: check `alive`. */
  readonly agents: Agent[] = [];
  /** Living agents. */
  count = 0;
  time = 0;
  /** Filled by the caller before step(): entries [0, obstacleCount) are read. */
  readonly obstacles: Obstacle[] = [];
  obstacleCount = 0;
  readonly sirens: Siren[] = [];
  sirenCount = 0;
  /** 0 dry .. 1 soaked: drivers take bends slower and leave more room on a wet road. */
  wetness = 0;
  /** Remove stuck cars at once (headless runs). Otherwise they are only flagged (`stuck`). */
  removeStuck = false;
  /** Called when the simulation removes a car itself. */
  onRemove: ((a: Agent) => void) | null = null;
  readonly stats: TrafficStats = { removedStuck: 0, laneChanges: 0, passes: 0, pushes: 0, forced: 0 };

  readonly #free: number[] = [];
  #nextId = 1;
  readonly #linkHead: Int32Array;
  readonly #nodeHead: Int32Array;
  /** Drivers looking past a short lane at the junction after the next one. */
  readonly #node2Head: Int32Array;
  readonly #gridHead = new Int32Array(GRID).fill(-1);
  #linkNext = new Int32Array(64);
  #nodeNext = new Int32Array(64);
  #node2Next = new Int32Array(64);
  #gridNext = new Int32Array(64);
  /** Links ahead of the driver being decided: its own, then up to four more. */
  readonly #seq = new Int32Array(5);
  #seqN = 0;
  // Result of #movementAt.
  #mConn = -1;
  #mInside = false;
  #mLine = 0;
  readonly #plans = new Map<number, SignalPlan | null>();
  readonly #S: PathSample = { x: 0, y: 0, z: 0, tx: 0, tz: 1, ty: 0, v: 0, seg: 0 };
  readonly #ahead: Ahead = { along: 0, lat: 0, tx: 0, tz: 1 };
  readonly #proj = { s: 0, lat: 0, seg: 0, d2: 0 };
  // Scratch of the constraint search for the agent being decided.
  #acc = 0;
  #step = 0;
  #gapMargin = GAP_MARGIN;

  constructor(graph: LaneGraph) {
    this.graph = graph;
    this.#linkHead = new Int32Array(graph.linkCount).fill(-1);
    this.#nodeHead = new Int32Array(graph.roads.nodes.length).fill(-1);
    this.#node2Head = new Int32Array(graph.roads.nodes.length).fill(-1);
  }

  // --- population ----------------------------------------------------------------------------

  /**
   * Put a car on a link at arc length s. Returns null when another car is in the way.
   * The link must be a lane (cars are not born inside junctions).
   */
  spawn(link: number, s: number, opts: SpawnOptions = {}): Agent | null {
    const g = this.graph;
    if (link >= g.laneCount || g.laneClosed[link]) return null;
    const path = g.path(link);
    const shape = opts.shape ?? DEFAULT_SHAPE;
    s = Math.max(shape.wheelbase + shape.rear + 0.2, Math.min(path.length - shape.front - 1, s));
    if (!(s > 0) || s > path.length) return null;
    if (!this.isFree(link, s, shape.length + 6)) return null;
    let a: Agent;
    const idx = this.#free.pop();
    if (idx !== undefined) a = this.agents[idx]!;
    else {
      a = new Agent(this.agents.length);
      this.agents.push(a);
      if (this.agents.length > this.#linkNext.length) {
        const grow = (old: Int32Array) => {
          const n = new Int32Array(old.length * 2);
          n.set(old);
          return n;
        };
        this.#linkNext = grow(this.#linkNext);
        this.#nodeNext = grow(this.#nodeNext);
        this.#node2Next = grow(this.#node2Next);
        this.#gridNext = grow(this.#gridNext);
      }
    }
    a.alive = true;
    a.id = this.#nextId++;
    a.model = opts.model ?? 0;
    a.tag = opts.tag ?? 0;
    a.length = shape.length;
    a.width = shape.width;
    a.wheelbase = shape.wheelbase;
    a.front = shape.front;
    a.rear = shape.rear;
    a.origin = shape.origin;
    a.rng = ((opts.seed ?? a.id * 2654435761) | 0) || 1;
    for (let i = 0; i < 4; i++) a.random();
    // Temperament: most keep close to the limit, a few dawdle, a few push on.
    const t = (a.random() + a.random() + a.random()) / 3;
    a.speedFactor = 0.86 + 0.28 * t;
    a.aMax = (1.25 + 0.9 * a.random()) * shape.power;
    a.bComf = 1.9 + 0.7 * a.random();
    a.headway = 1.05 + 0.7 * a.random();
    a.gap0 = 1.9 + 0.7 * a.random();
    a.patience = 3.5 + 4 * a.random();
    a.link = link;
    a.s = s;
    a.seg = 0;
    a.next = a.next2 = -1;
    a.jNode = -1;
    a.wantLane = -1;
    a.route = null;
    a.routeAt = 0;
    a.lat = a.latFrom = a.latTo = 0;
    a.latU = 1;
    a.passLeft = 0;
    a.a = 0;
    a.arriveT = Infinity;
    a.stopDone = false;
    a.amber = 0;
    a.granted = a.committed = false;
    a.mode = MODE.drive;
    a.block = BLOCK.none;
    a.waitT = 0;
    a.pushy = 0;
    a.hornT = a.hornCooldown = 0;
    a.blinker = 0;
    a.braking = false;
    a.panicT = a.yieldT = 0;
    a.stuck = false;
    a.external = false;
    a.latWant = 0;
    a.leadGap = Infinity;
    a.blocker = -1;
    // a.iLink, iNode, iNode2, iCell are left as they are: a driver taken off the road and put on
    // again since the last step is still at the head of the lists it was in, and the next #index()
    // clears those heads through these fields. Reset here, a stale head would survive and the
    // driver, listed again on the same lane or cell, would point at itself (an endless walk).
    a.laneTimer = a.random();
    const smp = samplePath(path, s, 0, this.#S);
    a.seg = smp.seg;
    // A speed the driver could have arrived at: able to stop at the end of the lane (a red
    // light, a stop sign) and behind the car ahead without braking harder than it likes to.
    let v = opts.speed ?? smp.v * a.speedFactor * 0.9;
    const ease = 0.8 * a.bComf;
    if (this.graph.nodeControl[this.graph.laneEnd[link]!] !== CONTROL.none) v = Math.min(v, Math.sqrt(2 * ease * Math.max(0, path.length - s - a.front - 2)));
    for (const b of this.agents) {
      if (!b.alive || b === a || b.link !== link || b.s <= s) continue;
      const gap = b.s - b.wheelbase - b.rear - s - a.front - a.gap0;
      v = Math.min(v, Math.sqrt(b.v * b.v + 2 * ease * Math.max(0, gap)), b.v + Math.max(0, gap) / a.headway);
    }
    a.v = v;
    a.v0 = a.v;
    a.x = smp.x;
    a.y = smp.y;
    a.z = smp.z;
    a.rx = smp.x - smp.tx * a.wheelbase;
    a.rz = smp.z - smp.tz * a.wheelbase;
    a.slope = smp.ty;
    a.steer = 0;
    a.curvature = 0;
    this.#pose(a);
    this.#chooseNext(a);
    this.count++;
    return a;
  }

  remove(a: Agent): void {
    if (!a.alive) return;
    a.alive = false;
    a.route = null;
    this.#free.push(a.index);
    this.count--;
  }

  /** True when no car is within `clear` metres of arc length s on a lane link (or on the links feeding and following it, near its ends). */
  isFree(link: number, s: number, clear: number): boolean {
    const g = this.graph;
    for (const b of this.agents) {
      if (!b.alive) continue;
      if (b.link === link) {
        if (Math.abs(b.s - s) < clear) return false;
      } else if (b.link >= g.laneCount) {
        // In a junction and heading for this lane, or just leaving it.
        const c = b.link - g.laneCount;
        if (g.connTo[c] === link && s < clear) return false;
        if (g.connFrom[c] === link && g.path(link).length - s < clear) return false;
      } else if (b.next >= 0 && g.connTo[b.next] === link && g.path(b.link).length - b.s + s < clear) return false;
    }
    return true;
  }

  /** Give a car a route (link ids from RoutePlanner.plan, starting with its current lane). */
  setRoute(a: Agent, route: number[] | null): void {
    a.route = route;
    a.routeAt = 0;
    if (route) {
      const at = route.indexOf(a.link);
      a.routeAt = at < 0 ? 0 : at;
    }
    this.#chooseNext(a);
  }

  /** Frighten every driver within `radius` (gunfire, an explosion): they speed away for a while. */
  alarm(x: number, z: number, radius: number, seconds: number): number {
    let n = 0;
    const r2 = radius * radius;
    for (const a of this.agents) {
      if (!a.alive || a.mode !== MODE.drive) continue;
      const dx = a.px - x, dz = a.pz - z;
      if (dx * dx + dz * dz > r2) continue;
      a.panicT = Math.max(a.panicT, seconds * (0.7 + 0.6 * a.random()));
      n++;
    }
    return n;
  }

  /** Visit every living agent whose body origin is within r of (x, z). */
  forEachNear(x: number, z: number, r: number, visit: (a: Agent, d2: number) => void): void {
    const r2 = r * r;
    for (const a of this.agents) {
      if (!a.alive) continue;
      const dx = a.px - x, dz = a.pz - z;
      const d2 = dx * dx + dz * dz;
      if (d2 <= r2) visit(a, d2);
    }
  }

  // --- stepping ------------------------------------------------------------------------------

  step(dt: number, time: number): void {
    this.time = time;
    this.#step++;
    this.#index();
    const agents = this.agents;
    for (let i = 0; i < agents.length; i++) {
      const a = agents[i]!;
      if (a.alive) this.#decide(a, dt);
    }
    for (let i = 0; i < agents.length; i++) {
      const a = agents[i]!;
      if (!a.alive) continue;
      this.#move(a, dt);
      if (a.stuck && this.removeStuck) {
        this.stats.removedStuck++;
        this.onRemove?.(a);
        this.remove(a);
      }
    }
  }

  /**
   * A car driven by physics reports where its front axle is and how fast it goes; the driver keeps
   * deciding (`a`, `v0`, pursuit()) but the simulation no longer moves it. Call before step().
   */
  syncExternal(a: Agent, frontX: number, frontZ: number, y: number, heading: number, v: number): void {
    a.external = true;
    a.x = frontX;
    a.z = frontZ;
    a.y = y;
    a.heading = heading;
    a.v = v;
    const fx = Math.sin(heading), fz = -Math.cos(heading);
    a.rx = frontX - fx * a.wheelbase;
    a.rz = frontZ - fz * a.wheelbase;
    a.px = a.rx + fx * a.origin;
    a.pz = a.rz + fz * a.origin;
    a.py = y;
  }

  /** Hand a physics car back to the simulation where it stands (it eases back onto its path). */
  releaseExternal(a: Agent): void {
    if (!a.external) return;
    a.external = false;
    a.latFrom = a.lat;
    a.latTo = 0;
    a.latU = 0;
    a.latDist = Math.max(10, Math.abs(a.lat) * 5);
    a.passLeft = 0;
  }

  /**
   * The point on the driver's path `lookahead` metres ahead of its front axle (with its lateral
   * intent), for steering a physics car towards.
   */
  pursuit(a: Agent, lookahead: number, out: { x: number; y: number; z: number; tx: number; tz: number }): void {
    const g = this.graph;
    this.#sequence(a);
    let k = 0, s = a.s + lookahead;
    let path = g.path(a.link);
    while (s > path.length && k + 1 < this.#seqN) {
      s -= path.length;
      path = g.path(this.#seq[++k]!);
    }
    const smp = samplePath(path, Math.min(s, path.length), k === 0 ? a.seg : 0, this.#S);
    // A car on rails eases along its lateral plan. A physics car's own offset is a measurement,
    // not a plan: it steers for the offset its controller asks for (the lane centre by default).
    const lat = a.external ? a.latWant : this.#latAhead(a, lookahead);
    out.x = smp.x - smp.tz * lat;
    out.y = smp.y;
    out.z = smp.z + smp.tx * lat;
    out.tx = smp.tx;
    out.tz = smp.tz;
  }

  // --- indices -------------------------------------------------------------------------------

  #index(): void {
    const g = this.graph, agents = this.agents, L = g.laneCount;
    for (let i = 0; i < agents.length; i++) {
      const a = agents[i]!;
      if (a.iLink >= 0) this.#linkHead[a.iLink] = -1;
      if (a.iNode >= 0) this.#nodeHead[a.iNode] = -1;
      if (a.iNode2 >= 0) this.#node2Head[a.iNode2] = -1;
      if (a.iCell >= 0) this.#gridHead[a.iCell] = -1;
      a.iLink = a.iNode = a.iNode2 = a.iCell = -1;
    }
    for (let i = 0; i < agents.length; i++) {
      const a = agents[i]!;
      if (!a.alive) continue;
      a.iLink = a.link;
      this.#linkNext[i] = this.#linkHead[a.link]!;
      this.#linkHead[a.link] = i;
      let node = -1;
      if (a.link >= L) node = g.connNode[a.link - L]!;
      else if (a.next >= 0 && g.path(a.link).length - a.s < 110) node = g.connNode[a.next]!;
      if (node >= 0) {
        a.iNode = node;
        this.#nodeNext[i] = this.#nodeHead[node]!;
        this.#nodeHead[node] = i;
        // The junction after a short lane is watched from further back.
        if (a.next2 >= 0) {
          const n2 = g.connNode[a.next2]!;
          if (n2 !== node) {
            a.iNode2 = n2;
            this.#node2Next[i] = this.#node2Head[n2]!;
            this.#node2Head[n2] = i;
          }
        }
      }
      const cell = cellKey(Math.floor(a.px / CELL), Math.floor(a.pz / CELL));
      a.iCell = cell;
      this.#gridNext[i] = this.#gridHead[cell]!;
      this.#gridHead[cell] = i;
    }
  }

  /**
   * Rebuild the spatial lists and check them: every walk ends, and every living driver is in the
   * list of its link and of its cell. Null when sound, else what is wrong. For tests: step() keeps
   * the lists itself.
   */
  checkIndex(): string | null {
    this.#index();
    const agents = this.agents, n = agents.length;
    // How often `want` is in the list at head[key]; -1 when the walk does not end, -2 when the
    // list holds a driver that is gone or (link lists) is on another link.
    const walk = (head: Int32Array, next: Int32Array, key: number, want: number, link: boolean): number => {
      let steps = 0, seen = 0;
      for (let i = head[key]!; i >= 0; i = next[i]!) {
        if (++steps > n) return -1;
        const b = agents[i]!;
        if (!b.alive || (link && b.link !== key)) return -2;
        if (i === want) seen++;
      }
      return seen;
    };
    for (let i = 0; i < n; i++) {
      const a = agents[i]!;
      if (!a.alive) continue;
      const inLink = walk(this.#linkHead, this.#linkNext, a.link, i, true);
      if (inLink === -1) return `endless list on link ${a.link}`;
      if (inLink === -2) return `the list of link ${a.link} holds a driver that is not on it`;
      if (inLink !== 1) return `driver ${a.id} listed ${inLink} times on link ${a.link}`;
      const inCell = walk(this.#gridHead, this.#gridNext, a.iCell, i, false);
      if (inCell === -1) return `endless list in cell ${a.iCell}`;
      if (inCell !== 1) return `driver ${a.id} listed ${inCell} times in its cell`;
      if (a.iNode >= 0 && walk(this.#nodeHead, this.#nodeNext, a.iNode, i, false) !== 1) return `driver ${a.id} not listed once at node ${a.iNode}`;
      if (a.iNode2 >= 0 && walk(this.#node2Head, this.#node2Next, a.iNode2, i, false) !== 1) return `driver ${a.id} not listed once at node ${a.iNode2} ahead`;
    }
    return null;
  }

  /** Fill #seq with the links ahead of the driver: its own, then those it has decided on. */
  #sequence(a: Agent): void {
    const g = this.graph, L = g.laneCount, seq = this.#seq;
    let n = 0;
    seq[n++] = a.link;
    let lane = -1;
    if (a.link < L) {
      if (a.next >= 0) {
        seq[n++] = L + a.next;
        lane = g.connTo[a.next]!;
      }
    } else lane = g.connTo[a.link - L]!;
    if (lane >= 0) {
      seq[n++] = lane;
      if (a.next2 >= 0 && g.connFrom[a.next2] === lane) {
        seq[n++] = L + a.next2;
        if (n < 5) seq[n++] = g.connTo[a.next2]!;
      }
    }
    this.#seqN = n;
  }

  /**
   * The movement a driver makes at `node`, where it is on it and how far its nose is from that
   * junction's stop line. Results in #mConn (-1: none), #mInside, #mLine.
   */
  #movementAt(b: Agent, node: number): void {
    const g = this.graph, L = g.laneCount;
    this.#mConn = -1;
    this.#mInside = false;
    if (b.link >= L) {
      const cb = b.link - L;
      if (g.connNode[cb] === node) {
        this.#mConn = cb;
        this.#mInside = true;
        this.#mLine = 0;
      } else if (b.next2 >= 0 && g.connNode[b.next2] === node) {
        this.#mConn = b.next2;
        this.#mLine = g.path(b.link).length - b.s + g.path(g.connTo[cb]!).length - b.front;
      }
      return;
    }
    if (b.next < 0) return;
    if (g.connNode[b.next] === node) {
      this.#mConn = b.next;
      this.#mLine = g.path(b.link).length - b.s - b.front;
    } else if (b.next2 >= 0 && g.connNode[b.next2] === node) {
      this.#mConn = b.next2;
      this.#mLine = g.path(b.link).length - b.s + g.path(L + b.next).length + g.path(g.connTo[b.next]!).length - b.front;
    }
  }

  // --- deciding ------------------------------------------------------------------------------

  #decide(a: Agent, dt: number): void {
    const g = this.graph;
    a.hornT = Math.max(0, a.hornT - dt);
    a.hornCooldown = Math.max(0, a.hornCooldown - dt);
    a.panicT = Math.max(0, a.panicT - dt);
    a.yieldT = Math.max(0, a.yieldT - dt);
    if (a.mode === MODE.halt) {
      a.a = -a.bComf * 2;
      a.v0 = 0;
      a.braking = true;
      a.block = BLOCK.none;
      a.blinker = 0;
      return;
    }
    const L = g.laneCount;
    const path = g.path(a.link);
    const onLane = a.link < L;
    const remaining = path.length - a.s;
    this.#sequence(a);
    const seq = this.#seq, seqN = this.#seqN;

    // --- target speed: the limit and the bends ahead, at this driver's pace ------------------
    const panic = a.panicT > 0;
    const pace = a.speedFactor * (panic ? 1.45 : 1) * (1 - 0.12 * this.wetness);
    const here = samplePath(path, a.s, a.seg, this.#S);
    a.seg = here.seg;
    let v0 = here.v;
    let dist = remaining;
    for (let k = 1; k < seqN && dist < 90; k++) {
      const pk = g.path(seq[k]!);
      const reach = Math.sqrt(pk.v[0]! ** 2 + 2 * B_PLAN * dist);
      if (reach < v0) v0 = reach;
      dist += pk.length;
    }
    if (seqN === 1 && onLane) {
      // Nowhere to go from this lane (its movements lead into a closed stub): stop short of the
      // end, with room left to change into a lane that goes somewhere.
      v0 = Math.min(v0, Math.sqrt(2 * B_PLAN * Math.max(0, remaining - (a.wantLane >= 0 ? 18 : 2))));
    }
    v0 *= pace;
    if (a.passLeft > 0 || (a.latU < 1 && a.latTo !== 0)) v0 = Math.min(v0, 5);
    if (a.pushy === 2) v0 = Math.min(v0, 3);
    a.v0 = v0;
    const aMax = a.aMax * (panic ? 1.8 : 1);
    // Free road: IDM below the target speed, a firm but comfortable correction above it.
    this.#acc = a.v <= v0 ? aMax * (1 - (a.v / Math.max(v0, 0.5)) ** 4) : Math.max(-3, (v0 - a.v) / 0.5);
    a.block = BLOCK.none;
    a.blocker = -1;
    a.leadGap = Infinity;
    a.leadV = 0;
    const look = Math.max(25, a.v * 4 + (a.v * a.v) / 5 + 15);

    this.#followLinks(a, remaining, look);
    this.#scanNear(a, Math.min(look, 34));
    if (this.obstacleCount > 0) this.#scanObstacles(a, look);
    if (this.sirenCount > 0) this.#makeRoom(a);
    this.#junction(a, onLane, remaining);

    let acc = this.#acc;
    if (acc < -B_MAX) acc = -B_MAX;
    a.a = acc;
    a.braking = acc < -0.7 || (a.v < 0.3 && a.block !== BLOCK.none);

    // --- indicators --------------------------------------------------------------------------
    let blink = 0;
    const turnConn = onLane ? (a.next >= 0 && remaining < 45 ? a.next : -1) : a.link - L;
    if (turnConn >= 0) {
      const t = g.connTurn[turnConn]!;
      blink = t === TURN.left || t === TURN.uturn ? -1 : t === TURN.right || t === TURN.diverge ? 1 : 0;
    }
    if (a.latU < 1 && Math.abs(a.latTo - a.latFrom) > 1) blink = a.latTo > a.latFrom ? 1 : -1;
    a.blinker = blink;

    // --- waiting, horn, getting round things, getting pushy -------------------------------------
    const b = a.block, b0 = b;
    // (Impatience lasts until the driver is through the junction that caused it: see #move.)
    if (a.v < 0.3) a.waitT += dt;
    else if (a.v > 1.2) {
      a.waitT = 0;
      if (b0 !== BLOCK.cross && b0 !== BLOCK.gap && b0 !== BLOCK.exit && !a.granted) a.pushy = 0;
    }
    if ((b === BLOCK.obstacle || b === BLOCK.person) && a.v < 1 && a.hornCooldown <= 0 && a.waitT > (b === BLOCK.person ? 0.6 : 1.8)) {
      a.hornT = 0.35 + 0.6 * a.random();
      a.hornCooldown = 3 + 6 * a.random();
    }
    if (a.waitT > a.patience && a.passLeft <= 0 && a.latU >= 1 && onLane && !a.external && (b === BLOCK.obstacle || b === BLOCK.person || (b === BLOCK.leader && this.#isDead(a.blocker)))) {
      if ((this.#step + a.index) % 20 === 0) this.#tryPass(a);
    }
    if (b === BLOCK.cross || b === BLOCK.gap || b === BLOCK.exit) {
      if (a.waitT > 40 && a.pushy < 2) {
        a.pushy = 2;
        this.stats.forced++;
      } else if (a.waitT > 16 && a.pushy < 1) {
        a.pushy = 1;
        this.stats.pushes++;
      }
    }
    if ((a.waitT > 75 && b !== BLOCK.leader && b !== BLOCK.signal && b !== BLOCK.none) || a.waitT > 160) a.stuck = true;
    else if (b === BLOCK.leader && a.waitT > 25 && a.blocker >= 0) {
      // Two cars each in the other's way (junction arms that overlap): the later one gives up.
      const o = this.agents[a.blocker]!;
      if (o.block === BLOCK.leader && o.blocker === a.index && o.id < a.id) a.stuck = true;
    }
    if (a.waitT === 0) a.stuck = false;

    // --- lane changes ---------------------------------------------------------------------------
    if (onLane && (a.laneTimer -= dt) <= 0) {
      a.laneTimer = 0.35 + 0.25 * a.random();
      this.#considerLanes(a, remaining);
    }
  }

  /** A blocker that will not move on by itself: a halted car, or one flagged stuck. */
  #isDead(index: number): boolean {
    const b = index >= 0 ? this.agents[index] : undefined;
    return !!b && b.alive && (b.mode === MODE.halt || b.stuck || (b.external && b.v < 0.5 && b.waitT > 4));
  }

  /** Apply one IDM constraint: a thing `gap` metres ahead moving at `vLead` along the path. */
  #constrain(a: Agent, gap: number, vLead: number, s0: number, kind: number, ref: number): void {
    if (gap < a.leadGap && kind < BLOCK.signal) {
      a.leadGap = gap;
      a.leadV = vLead;
    }
    const v = a.v;
    const aMax = a.aMax;
    const dv = v - vLead;
    const sStar = s0 + Math.max(0, v * a.headway * (1 + 0.3 * this.wetness) + (v * dv) / (2 * Math.sqrt(aMax * a.bComf)));
    const gg = gap < 0.05 ? 0.05 : gap;
    const ratio = sStar / gg;
    const free = v <= a.v0 ? 1 - (v / Math.max(a.v0, 0.5)) ** 4 : 0;
    let acc = aMax * (free - ratio * ratio);
    if (vLead < 0.5) {
      // Something standing (a stop line, the tail of a queue). The IDM overreacts when such a
      // thing appears inside its desired gap (a light changing, a car pulling out): brake at the
      // rate that stops the car short of it, and only a little harder, never as hard as the gap
      // term alone asks. (The constant-acceleration heuristic of Kesting, Treiber and Helbing.)
      const need = -(v * v) / (2 * Math.max(0.1, gap - 0.5 * s0));
      if (acc < need) {
        const soft = 0.35 * a.bComf;
        acc = need + soft * Math.tanh((acc - need) / soft);
      }
    }
    if (acc < this.#acc) {
      this.#acc = acc;
      // Only something that really slows the car counts as what blocks it.
      if (acc < 0.2 * aMax || v < 0.5) {
        a.block = kind;
        a.blocker = ref;
      }
    }
  }

  /** Cars ahead on the driver's own links. */
  #followLinks(a: Agent, remaining: number, look: number): void {
    const g = this.graph, agents = this.agents, seq = this.#seq;
    let best = Infinity, bestV = 0, bestI = -1;
    for (let i = this.#linkHead[a.link]!; i >= 0; i = this.#linkNext[i]!) {
      const b = agents[i]!;
      if (b === a || !b.alive) continue;
      if (b.s < a.s || (b.s === a.s && b.index > a.index)) continue;
      const gap = b.s - b.wheelbase - b.rear - a.s - a.front;
      if (Math.abs(b.lat - this.#latAhead(a, Math.max(0, gap))) > (a.width + b.width) * 0.5 + 0.3) continue;
      if (gap < best) {
        best = gap;
        bestV = b.v;
        bestI = i;
      }
    }
    let dist = remaining;
    for (let k = 1; k < this.#seqN && dist < look; k++) {
      const nl = seq[k]!;
      for (let i = this.#linkHead[nl]!; i >= 0; i = this.#linkNext[i]!) {
        const b = agents[i]!;
        if (!b.alive || b === a) continue;
        const gap = dist + b.s - b.wheelbase - b.rear - a.front;
        if (Math.abs(b.lat - this.#latAhead(a, Math.max(0, gap))) > (a.width + b.width) * 0.5 + 0.3) continue;
        if (gap < best) {
          best = gap;
          bestV = b.v;
          bestI = i;
        }
      }
      dist += g.path(nl).length;
    }
    if (bestI >= 0) this.#constrain(a, best, bestV, a.gap0, BLOCK.leader, bestI);
  }

  /** The driver's lateral offset by the time it has driven d metres. */
  #latAhead(a: Agent, d: number): number {
    if (a.latU >= 1) return a.passLeft > 0 && d > a.passLeft + 2 ? 0 : a.lat;
    return a.latFrom + (a.latTo - a.latFrom) * SMOOTH(Math.min(1, a.latU + d / a.latDist));
  }

  /**
   * Project a point onto the path ahead of the driver being decided (#seq), from its front axle
   * up to `range`. False when the point is not near the path.
   */
  #projectAhead(a: Agent, qx: number, qz: number, range: number): boolean {
    const g = this.graph, out = this.#ahead, seq = this.#seq;
    let best = 64; // squared distance beyond which the point is nowhere near the path
    let found = false;
    let base = -a.s; // arc length of the current link's start, measured from the front axle
    for (let hop = 0; hop < this.#seqN; hop++) {
      const p = g.path(seq[hop]!);
      let i = hop === 0 ? Math.max(0, Math.min(p.n - 2, a.seg)) : 0;
      for (; i + 1 < p.n; i++) {
        const s0 = base + p.s[i]!;
        if (s0 > range) break;
        const ax = p.x[i]!, az = p.z[i]!, dx = p.x[i + 1]! - ax, dz = p.z[i + 1]! - az;
        const l2 = dx * dx + dz * dz;
        if (l2 < 1e-8) continue;
        let t = ((qx - ax) * dx + (qz - az) * dz) / l2;
        t = t < 0 ? 0 : t > 1 ? 1 : t;
        const ex = qx - (ax + dx * t), ez = qz - (az + dz * t);
        const d2 = ex * ex + ez * ez;
        if (d2 < best) {
          best = d2;
          found = true;
          const len = Math.sqrt(l2);
          out.along = s0 + len * t;
          out.lat = ((qx - ax) * -dz + (qz - az) * dx) / len;
          out.tx = dx / len;
          out.tz = dz / len;
        }
      }
      base += p.length;
      if (base > range) break;
    }
    return found;
  }

  /** Is `link` one of the links ahead that #followLinks covers (and not a loop that folds back on itself)? */
  #onSequence(link: number): boolean {
    const g = this.graph, seq = this.#seq;
    for (let k = 0; k < this.#seqN; k++) {
      if (seq[k] !== link) continue;
      // A turnaround loop passes close to the lanes it joins: check bodies there geometrically too.
      return !(k > 0 && link >= g.laneCount && g.connTurn[link - g.laneCount] === TURN.uturn);
    }
    return false;
  }

  /** Other cars whose bodies are in the corridor ahead without being on the driver's links. */
  #scanNear(a: Agent, range: number): void {
    const agents = this.agents, g = this.graph;
    const r = range + 3;
    const cx0 = Math.floor((a.x - r) / CELL), cx1 = Math.floor((a.x + r) / CELL);
    const cz0 = Math.floor((a.z - r) / CELL), cz1 = Math.floor((a.z + r) / CELL);
    const out = this.#ahead;
    // On a turnaround loop the car ahead on the lane it left can be in the way again.
    const looping = a.link >= g.laneCount && g.connTurn[a.link - g.laneCount] === TURN.uturn;
    for (let cz = cz0; cz <= cz1; cz++) {
      for (let cx = cx0; cx <= cx1; cx++) {
        for (let i = this.#gridHead[cellKey(cx, cz)]!; i >= 0; i = this.#gridNext[i]!) {
          const b = agents[i]!;
          if (b === a || !b.alive) continue;
          if (b.link === a.link ? !looping || b.s > a.s : this.#onSequence(b.link)) continue;
          const dx = b.px - a.x, dz = b.pz - a.z;
          if (dx * dx + dz * dz > r * r) continue;
          if (Math.abs(b.py - a.y) > 4) continue;
          if (!this.#projectAhead(a, b.px, b.pz, range)) continue;
          if (out.along <= 0) continue;
          const fx = Math.sin(b.heading), fz = -Math.cos(b.heading);
          const cos = fx * out.tx + fz * out.tz, sin = fx * out.tz - fz * out.tx;
          const across = b.width * 0.5 * Math.abs(cos) + b.length * 0.5 * Math.abs(sin);
          const gap = out.along - a.front - (b.length * 0.5 * Math.abs(cos) + b.width * 0.5 * Math.abs(sin));
          // Where will my own body be, sideways, by the time my nose gets there?
          if (Math.abs(out.lat - this.#latAhead(a, Math.max(0, gap))) > a.width * 0.5 + across + 0.3) continue;
          this.#constrain(a, gap, Math.max(0, b.v * cos), a.gap0, BLOCK.leader, i);
        }
      }
    }
  }

  /** The player, cars under physics, wrecks, people: brake for them, swerve from a car coming head-on. */
  #scanObstacles(a: Agent, look: number): void {
    const L = this.graph.laneCount;
    const out = this.#ahead;
    const r = look + 6;
    for (let k = 0; k < this.obstacleCount; k++) {
      const o = this.obstacles[k]!;
      if (!o.active) continue;
      const dx = o.x - a.x, dz = o.z - a.z;
      if (dx * dx + dz * dz > r * r || Math.abs(o.y - a.y) > 4) continue;
      if (!this.#projectAhead(a, o.x, o.z, look)) continue;
      if (out.along <= -a.wheelbase) continue;
      const fx = Math.sin(o.heading), fz = -Math.cos(o.heading);
      const cos = fx * out.tx + fz * out.tz, sin = fx * out.tz - fz * out.tx;
      const across = o.halfW * Math.abs(cos) + o.halfL * Math.abs(sin);
      const margin = o.person ? 0.7 : 0.35;
      const gap = out.along - a.front - (o.halfL * Math.abs(cos) + o.halfW * Math.abs(sin));
      if (gap < -1.5) continue; // alongside or behind the front bumper: nothing to brake for
      if (Math.abs(out.lat - this.#latAhead(a, Math.max(0, gap))) > a.width * 0.5 + across + margin) continue;
      const vAlong = o.vx * out.tx + o.vz * out.tz;
      this.#constrain(a, gap, Math.max(0, vAlong), o.person ? 3 : 4.2, o.person ? BLOCK.person : BLOCK.obstacle, k);
      // Coming straight at this car: swerve to the kerb, brake hard, sound the horn.
      if (!o.person && vAlong < -4 && gap > 0 && gap / (a.v - vAlong) < 2.6 && a.passLeft <= 0 && a.latU >= 1 && a.link < L) {
        const room = this.#roomRight(a);
        if (room > 0.5) {
          a.latFrom = a.lat;
          a.latTo = Math.min(room, 2.2);
          a.latU = 0;
          a.latDist = Math.max(6, a.v * 1.2);
          a.passLeft = 25;
        }
        a.panicT = Math.max(a.panicT, 4);
        if (a.hornCooldown <= 0) {
          a.hornT = 1.2;
          a.hornCooldown = 4;
        }
      }
    }
  }

  /** Free width (m) to the right of the car inside its carriageway. */
  #roomRight(a: Agent): number {
    const g = this.graph;
    if (a.link >= g.laneCount) return 0;
    const lane = g.roads.lanes[a.link]!;
    const e = g.edgeOf(a.link);
    const centre = lane.dir === 1 ? lane.offset : -lane.offset;
    // The parking lane at the kerb is not room: cars stand there.
    const kerb = hasKerbParking(e) ? e.section.outerShoulder : 0;
    return e.halfWidth - kerb - centre - a.width * 0.5 - 0.3 - a.lat;
  }

  /** Free width (m) to the left: up to the median if there is one, else across the other lanes. */
  #roomLeft(a: Agent): number {
    const g = this.graph;
    if (a.link >= g.laneCount) return 0;
    const lane = g.roads.lanes[a.link]!;
    const e = g.edgeOf(a.link);
    const centre = lane.dir === 1 ? lane.offset : -lane.offset;
    const limit = e.oneWay || e.section.median < 1 ? -e.halfWidth : e.section.median * 0.5;
    return centre - limit - a.width * 0.5 - 0.3 + a.lat;
  }

  /** Pull over and slow down for a siren coming up from behind. */
  #makeRoom(a: Agent): void {
    const fx = Math.sin(a.heading), fz = -Math.cos(a.heading);
    for (let k = 0; k < this.sirenCount; k++) {
      const s = this.sirens[k]!;
      const dx = a.px - s.x, dz = a.pz - s.z;
      const d2 = dx * dx + dz * dz;
      if (d2 > 80 * 80) continue;
      const sv = Math.hypot(s.vx, s.vz);
      if (sv < 2) continue;
      // Ahead of the siren and going the same way.
      const ahead = (dx * s.vx + dz * s.vz) / sv;
      if (ahead < -3 || (fx * s.vx + fz * s.vz) / sv < 0.3) continue;
      a.yieldT = 2.5;
    }
    if (a.yieldT <= 0) return;
    if (a.link < this.graph.laneCount && a.latU >= 1 && a.passLeft <= 0) {
      const room = Math.min(1.5, this.#roomRight(a));
      if (room > 0.4 && a.lat < room - 0.2) {
        a.latFrom = a.lat;
        a.latTo = a.lat + room;
        a.latU = 0;
        a.latDist = Math.max(8, a.v * 2);
        a.passLeft = 40;
      }
    }
    // Slow to a crawl, as if something stood a little way ahead.
    this.#constrain(a, 6 + a.v * 1.5, 0, 2, BLOCK.emergency, -1);
  }

  // --- junctions -----------------------------------------------------------------------------

  #aspect(node: number, approach: number): number {
    let plan = this.#plans.get(node);
    if (plan === undefined) {
      plan = signalPlan(this.graph.roads.edges, this.graph.roads.nodes[node]!);
      this.#plans.set(node, plan);
    }
    if (!plan || approach < 0) return ASPECT.green;
    const asp = signalAspect(plan, approach, this.time);
    return asp === 'green' ? ASPECT.green : asp === 'amber' ? ASPECT.amber : ASPECT.red;
  }

  /** Rank of a movement in the junction's pecking order (higher goes first). */
  #rank(conn: number): number {
    const g = this.graph;
    const ctl = g.nodeControl[g.connNode[conn]!]!;
    const t = g.connTurn[conn]!;
    const left = t === TURN.left || t === TURN.uturn;
    if (ctl === CONTROL.allway_stop) return 1;
    if (ctl === CONTROL.signal) return left ? 1 : 2;
    return g.connYields[conn] ? (left ? 1 : 2) : left ? 3 : 4;
  }

  /** Does b go before a at their junction? */
  #before(b: Agent, cb: number, a: Agent, ca: number): boolean {
    const rb = this.#rank(cb), ra = this.#rank(ca);
    if (rb !== ra) return rb > ra;
    const node = this.graph.connNode[cb]!;
    const tb = b.jNode === node ? b.arriveT : Infinity, ta = a.jNode === node ? a.arriveT : Infinity;
    if (tb !== ta) return tb < ta;
    return b.id < a.id;
  }

  /** May this approaching driver claim its movement at all (signal, stop sign)? */
  #allowed(b: Agent, cb: number): boolean {
    if (b.panicT > 0 || b.pushy === 2) return true;
    const g = this.graph;
    const node = g.connNode[cb]!;
    const ctl = g.nodeControl[node]!;
    if (ctl === CONTROL.signal) {
      const asp = this.#aspect(node, g.connApproach[cb]!);
      return asp === ASPECT.green || (asp === ASPECT.amber && b.jNode === node && b.amber === 1);
    }
    if (ctl === CONTROL.allway_stop || (ctl === CONTROL.stop && g.connYields[cb])) return b.jNode === node && b.stopDone;
    return true;
  }

  /** Left turn across traffic with equal right of way: enter and wait in the middle. */
  #waitsInside(conn: number): boolean {
    const g = this.graph;
    if (g.connTurn[conn] !== TURN.left) return false;
    const ctl = g.nodeControl[g.connNode[conn]!]!;
    return ctl === CONTROL.signal || (!g.connYields[conn] && ctl !== CONTROL.allway_stop && ctl !== CONTROL.none);
  }

  /** Point the junction fields at `node` (fresh when the driver turns to a new junction). */
  #attend(a: Agent, node: number): void {
    if (a.jNode === node) return;
    a.jNode = node;
    a.arriveT = Infinity;
    a.stopDone = false;
    a.amber = 0;
    a.granted = a.committed = false;
  }

  #junction(a: Agent, onLane: boolean, remaining: number): void {
    const g = this.graph, L = g.laneCount;
    if (onLane) {
      const c = a.next;
      if (c < 0) return;
      const node = g.connNode[c]!;
      this.#attend(a, node);
      // A driver that has decided to go and is moving off does not change its mind for a
      // gap that has become a little tight: only for one that is really closing.
      this.#gapMargin = a.granted && a.v > 0.3 ? GAP_MARGIN_GOING : GAP_MARGIN;
      a.granted = false;
      if (!g.nodeManaged[node]) {
        a.granted = true;
        return;
      }
      const jn = g.junction(node);
      const distLine = remaining - a.front;
      let why = this.#approachLine(a, c, node, distLine, jn.back[c - jn.base]!);
      // Two junctions with no room for a car to wait between them are one manoeuvre: do not enter
      // the first unless the second can be entered too, or the car would stand across the first.
      // (Not for ever: two signals that never agree would starve the driver.)
      if (why === BLOCK.none && a.granted && !a.committed && a.next2 >= 0 && a.panicT <= 0 && a.pushy < 2 && a.waitT < 30) {
        const n2 = g.connNode[a.next2]!;
        if (g.nodeManaged[n2]) {
          const j2 = g.junction(n2);
          const between = g.path(g.connTo[c]!).length;
          if (between - j2.back[a.next2 - j2.base]! < a.length + 1.5) {
            const w2 = this.#mayEnter(a, a.next2, distLine + g.path(L + c).length + between, true);
            if (w2 !== BLOCK.none) {
              why = w2;
              a.granted = false;
            }
          }
        }
      }
      if (why !== BLOCK.none) this.#constrain(a, distLine - Math.max(0.5, jn.back[c - jn.base]!), 0, 0.3, why, -1);
      return;
    }
    // Inside a junction: hold before a crossing movement that goes first.
    const c = a.link - L;
    const stopAt = this.#insideStop(a, c);
    if (stopAt < Infinity) this.#constrain(a, stopAt - a.s - a.front - 0.4, 0, 0.3, BLOCK.cross, -1);
    // The next junction comes straight after a short lane: deal with it from here.
    if (a.next2 >= 0) {
      const node = g.connNode[a.next2]!;
      if (!g.nodeManaged[node]) return;
      // Only once clear of the crossing movements of this one.
      if (stopAt < Infinity) return;
      this.#attend(a, node);
      this.#gapMargin = a.granted && a.v > 0.3 ? GAP_MARGIN_GOING : GAP_MARGIN;
      a.granted = false;
      const jn = g.junction(node);
      const back = jn.back[a.next2 - jn.base]!;
      const distLine = remaining + g.path(g.connTo[c]!).length - a.front;
      const why = this.#approachLine(a, a.next2, node, distLine, back);
      if (why !== BLOCK.none) this.#constrain(a, distLine - Math.max(0.5, back), 0, 0.3, why, -1);
    }
  }

  /**
   * The driver is `distLine` metres (nose to line) from the stop line of `node`, which it wants
   * to cross on connector c. Returns BLOCK.none when it need not brake for the line (too far to
   * matter yet, or free to go: then a.granted is set), else why it must stop there.
   */
  #approachLine(a: Agent, c: number, node: number, distLine: number, back: number): number {
    const g = this.graph;
    const ctl = g.nodeControl[node]!;
    const mustStop = ctl === CONTROL.allway_stop || (ctl === CONTROL.stop && g.connYields[c] === 1);
    // Order of arrival. At a stop sign that is the moment of standing at the line (the second car
    // of a queue has not arrived yet, however long it has been waiting behind the first).
    if (!mustStop && distLine < back + 8 && a.arriveT === Infinity) a.arriveT = this.time;
    // Too far away to matter yet.
    if (distLine - back > (a.v * a.v) / (2 * a.bComf) + a.v * 1.6 + 10) return BLOCK.none;
    if (mustStop && !a.stopDone && a.v < 0.25 && distLine < back + 3) {
      a.stopDone = true;
      a.arriveT = this.time;
    }
    const why = a.committed ? BLOCK.none : this.#mayEnter(a, c, distLine);
    if (why === BLOCK.none) {
      a.granted = true;
      // Past the point where it could still stop: it goes whatever changes.
      if (distLine - Math.max(0.5, back) < (a.v * a.v) / (2 * 4.5)) a.committed = true;
    }
    return why;
  }

  /**
   * Whether the driver may cross the stop line now: BLOCK.none, or the reason it may not (the
   * caller turns the stop line into a standing obstacle).
   */
  #mayEnter(a: Agent, c: number, distLine: number, chained = false): number {
    const g = this.graph, agents = this.agents;
    const node = g.connNode[c]!;
    const ctl = g.nodeControl[node]!;
    const yields = g.connYields[c] === 1;
    const force = a.pushy === 2;
    // 1. Control.
    if (a.panicT <= 0) {
      if (ctl === CONTROL.signal) {
        const asp = this.#aspect(node, g.connApproach[c]!);
        if (asp === ASPECT.red || (chained && asp === ASPECT.amber)) return BLOCK.signal;
        if (asp === ASPECT.amber) {
          // Decide once: go only if stopping would take a hard brake.
          if (a.amber === 0) a.amber = distLine < (a.v * a.v) / (2 * 3.2) ? 1 : 2;
          if (a.amber === 2) return BLOCK.signal;
        } else if (!chained) a.amber = 0;
      } else if (!force && !chained && (ctl === CONTROL.allway_stop || (ctl === CONTROL.stop && yields)) && !a.stopDone) {
        return BLOCK.stopSign;
      }
    }
    if (force) return BLOCK.none;
    const jn = g.junction(node);
    const k = jn.k, ci = c - jn.base;
    const waitInside = this.#waitsInside(c);
    const from = g.connFrom[c]!;
    // 2. Other drivers at this junction (those dealing with it now, then those looking ahead to it).
    for (let pass = 0; pass < 2; pass++) {
      for (let i = pass === 0 ? this.#nodeHead[node]! : this.#node2Head[node]!; i >= 0; i = pass === 0 ? this.#nodeNext[i]! : this.#node2Next[i]!) {
        const b = agents[i]!;
        if (b === a || !b.alive) continue;
        this.#movementAt(b, node);
        const cb = this.#mConn;
        if (cb < 0) continue;
        const bi = cb - jn.base;
        if (this.#mInside) {
          if (cb === c) {
            // Do not queue into the junction behind someone waiting to turn.
            if (waitInside && b.v < 1.5) return BLOCK.cross;
            continue;
          }
          if (g.connFrom[cb] === from) continue;
          if (jn.at[bi * k + ci]! < 0) continue;
          // Clear once its tail is out of my way.
          if (b.s - b.wheelbase - b.rear > jn.zout[bi * k + ci]!) continue;
          // A left-turner waiting in the middle for me to pass does not hold me up.
          if (this.#waitsInside(cb) && b.s + b.front < jn.zin[bi * k + ci]! + 0.6 && b.mode === MODE.drive && this.#before(a, c, b, cb)) continue;
          return BLOCK.cross;
        }
        if (g.connFrom[cb] === from) continue;
        const atA = jn.at[ci * k + bi]!;
        if (atA < 0) continue;
        if (!this.#allowed(b, cb)) continue;
        const bLine = this.#mLine;
        // About to cross the line with leave to go: as good as inside.
        if (b.jNode === node && b.granted && (b.committed || bLine < jn.back[bi]! + 2.5) && !(this.#waitsInside(cb) && this.#before(a, c, b, cb))) return BLOCK.cross;
        if (waitInside) continue; // sort it out in the middle
        if (!this.#before(b, cb, a, c)) continue;
        if (a.pushy >= 1) {
          // Tired of waiting: take any gap that the other can make room for without braking hard.
          if (bLine + jn.zin[bi * k + ci]! < (b.v * b.v) / (2 * PUSH_BRAKE) + b.v * 0.7) return BLOCK.gap;
          continue;
        }
        if (b.block === BLOCK.leader && b.v < 2) continue; // stuck in a queue, not coming
        if (b.v < 0.5 && bLine < jn.back[bi]! + 6) {
          // Waiting at its line and ahead of me in the order. If it cannot go, I do not wait for it.
          if (b.block === BLOCK.exit || b.stuck) continue;
          return BLOCK.gap;
        }
        // Gap acceptance: will it reach where we meet before I am clear?
        const tMe = timeToCover(a.v, distLine + jn.zout[ci * k + bi]! + a.length, a.aMax);
        const tB = (bLine + jn.zin[bi * k + ci]!) / Math.max(b.v, 2);
        if (tB < tMe + this.#gapMargin) return BLOCK.gap;
      }
    }
    // 3. Room beyond the junction (never block the box).
    if (jn.conflicts[ci]! > 0 && !this.#exitFree(a, c, node)) return BLOCK.exit;
    return BLOCK.none;
  }

  /** Is there room for this car in the lane its movement leads into? */
  #exitFree(a: Agent, c: number, node: number): boolean {
    const g = this.graph, L = g.laneCount, agents = this.agents;
    const to = g.connTo[c]!;
    let free = Infinity, vLast = 0;
    for (let i = this.#linkHead[to]!; i >= 0; i = this.#linkNext[i]!) {
      const b = agents[i]!;
      if (!b.alive) continue;
      const rear = b.s - b.wheelbase - b.rear;
      if (rear < free) {
        free = rear;
        vLast = b.v;
      }
    }
    if (free === Infinity) {
      // An empty lane has room, unless it is so short that the queue of the junction after it
      // (on the driver's way) reaches back through it.
      const len = g.path(to).length;
      vLast = 10;
      if (len < 14 && a.next2 >= 0 && g.connFrom[a.next2] === to) {
        const via = L + a.next2;
        for (let i = this.#linkHead[via]!; i >= 0; i = this.#linkNext[i]!) {
          const b = agents[i]!;
          if (!b.alive) continue;
          const rear = len + b.s - b.wheelbase - b.rear;
          if (rear < free) {
            free = rear;
            vLast = b.v;
          }
        }
      }
    }
    for (let i = this.#nodeHead[node]!; i >= 0; i = this.#nodeNext[i]!) {
      const b = agents[i]!;
      if (b === a || !b.alive || b.link < L) continue;
      if (g.connTo[b.link - L] === to) free -= b.length + 2;
    }
    const need = (a.length + 1.5) * (a.pushy >= 1 ? 0.4 : 1);
    return free >= need || (vLast > 4 && free > 1);
  }

  /** Arc length on the driver's connector before which it must hold for a movement that goes first, or Infinity. */
  #insideStop(a: Agent, c: number): number {
    if (a.pushy === 2) return Infinity;
    const g = this.graph, agents = this.agents;
    const node = g.connNode[c]!;
    const jn = g.junction(node);
    const k = jn.k, ci = c - jn.base;
    if (jn.conflicts[ci] === 0) return Infinity;
    const from = g.connFrom[c]!;
    const nose = a.s + a.front;
    let stopAt = Infinity;
    for (let pass = 0; pass < 2; pass++) {
      for (let i = pass === 0 ? this.#nodeHead[node]! : this.#node2Head[node]!; i >= 0; i = pass === 0 ? this.#nodeNext[i]! : this.#node2Next[i]!) {
        const b = agents[i]!;
        if (b === a || !b.alive) continue;
        this.#movementAt(b, node);
        const cb = this.#mConn;
        if (cb < 0 || cb === c || g.connFrom[cb] === from) continue;
        const bi = cb - jn.base;
        const atA = jn.at[ci * k + bi]!;
        if (atA < 0) continue;
        // Where my nose has to stay to be out of its way. Past that already: keep going.
        const holdA = jn.zin[ci * k + bi]!;
        if (nose > holdA + 1 || holdA >= stopAt) continue;
        const atB = jn.at[bi * k + ci]!;
        if (this.#mInside) {
          if (b.s - b.wheelbase - b.rear > jn.zout[bi * k + ci]!) continue; // it is clear of my path
          if (b.s + b.front >= jn.zin[bi * k + ci]! + 0.6) {
            stopAt = holdA; // it is in the way already
            continue;
          }
          // Both heading for the point: the higher rank goes; equals go by who is nearer in time.
          const rb = this.#rank(cb), ra = this.#rank(c);
          if (rb > ra) stopAt = holdA;
          else if (rb === ra) {
            const tb = (atB - b.s) / Math.max(b.v, 1), ta = (atA - a.s) / Math.max(a.v, 1);
            if (tb < ta || (tb === ta && b.id < a.id)) stopAt = holdA;
          }
          continue;
        }
        // Approaching: only traffic that goes before me and is really coming.
        if (!this.#allowed(b, cb) || !this.#before(b, cb, a, c)) continue;
        if (b.v < 2 && (b.block === BLOCK.leader || b.block === BLOCK.exit || b.block === BLOCK.cross)) continue;
        if (a.pushy >= 1) {
          if (this.#mLine + jn.zin[bi * k + ci]! < (b.v * b.v) / (2 * PUSH_BRAKE) + b.v * 0.7) stopAt = holdA;
          continue;
        }
        const tMe = timeToCover(a.v, jn.zout[ci * k + bi]! - a.s + a.wheelbase + a.rear, a.aMax);
        const tB = (this.#mLine + jn.zin[bi * k + ci]!) / Math.max(b.v, 2);
        if (tB < tMe + 1.6) stopAt = holdA;
      }
    }
    return stopAt;
  }

  // --- lanes ---------------------------------------------------------------------------------

  /** Pick the next movement on entering a lane (or after changing plans). */
  #chooseNext(a: Agent): void {
    const g = this.graph, L = g.laneCount;
    if (a.link >= L) return;
    a.wantLane = -1;
    const early = a.next2 >= 0 && g.connFrom[a.next2] === a.link ? a.next2 : -1;
    a.next2 = -1;
    if (a.route) {
      // Follow the route: the next connector, or a lane change first.
      const r = a.route;
      let at = a.routeAt;
      while (at < r.length && r[at] !== a.link) at++;
      if (at < r.length) {
        a.routeAt = at;
        let j = at + 1;
        while (j < r.length && r[j]! < L) j++; // lanes in a row = lane changes
        if (j < r.length) {
          a.next = r[j]! - L;
          const from = g.connFrom[a.next]!;
          if (from !== a.link) a.wantLane = from;
          // A short lane after it: the movement beyond is part of the same manoeuvre.
          if (j + 2 < r.length && r[j + 2]! >= L && g.laneLength[r[j + 1]!]! < 45) a.next2 = r[j + 2]! - L;
          return;
        }
      }
      a.route = null; // arrived (or lost): wander on
    }
    if (early >= 0) a.next = early;
    else {
      const len = g.path(a.link).length - a.s;
      const u = a.random();
      let c = pickWander(g, a.link, len > 50, u);
      // This lane goes nowhere: one of its neighbours has to.
      if (c < 0) c = pickWander(g, a.link, true, u);
      if (c >= 0 && g.connFrom[c] !== a.link) {
        a.wantLane = g.connFrom[c]!;
        // Until the change is made the car has no movement of its own (it may never make it).
        if (!g.laneExits(a.link)) c = -1;
      }
      a.next = c;
    }
    this.#lookPast(a);
  }

  /** If the lane after the next junction is short, decide now what to do at the end of it. */
  #lookPast(a: Agent): void {
    const g = this.graph;
    a.next2 = -1;
    if (a.next < 0) return;
    const lane = g.connTo[a.next]!;
    if (g.laneLength[lane]! < 45) a.next2 = pickWander(g, lane, false, a.random());
  }

  #considerLanes(a: Agent, remaining: number): void {
    const g = this.graph;
    if (a.latU < 1 || a.passLeft > 0 || a.external) return;
    if (a.wantLane >= 0 && a.wantLane !== a.link) {
      // Needed for the next turn.
      const adj = g.laneIndex[a.wantLane]! > g.laneIndex[a.link]! ? g.laneLeft[a.link]! : g.laneRight[a.link]!;
      if (adj >= 0 && remaining > 14 && this.#changeLane(a, adj, remaining < 60)) {
        if (a.link === a.wantLane) a.wantLane = -1;
        // A car that had to leave a lane with no way on picks its movement now.
        if (a.next < 0) this.#chooseNext(a);
        return;
      }
      if (remaining < 22 + 6 * a.v * 0.3 && g.laneExits(a.link)) {
        // Not going to make it: take a movement this lane has.
        const c = pickWander(g, a.link, false, a.random());
        a.next = c;
        a.wantLane = -1;
        a.route = null;
        this.#lookPast(a);
      }
      return;
    }
    // Past something slow: only when held up well below the wanted speed with road left.
    if (a.block !== BLOCK.leader && a.block !== BLOCK.obstacle) return;
    if (a.v > 0.75 * a.v0 || remaining < 45 || a.leadGap > Math.max(30, a.v * 3) || a.leadGap < 4.5) return;
    const blocker = a.block === BLOCK.leader ? this.agents[a.blocker] : undefined;
    // A queue at a junction is not something to overtake unless its head is dead.
    if (blocker && blocker.block !== BLOCK.leader && blocker.block !== BLOCK.none && blocker.block !== BLOCK.obstacle && !this.#isDead(a.blocker) && a.waitT < 8) return;
    for (const adj of [g.laneLeft[a.link]!, g.laneRight[a.link]!]) {
      if (adj < 0) continue;
      const before = a.link;
      if (this.#changeLane(a, adj, false, a.leadGap + 10)) {
        // Keep the same way on if the new lane offers it, otherwise choose again.
        const target = a.next >= 0 ? g.connTo[a.next]! : -1;
        let keep = -1;
        for (let i = g.outStart[adj]!; i < g.outStart[adj + 1]!; i++) {
          const c = g.outConn[i]!;
          if (target >= 0 && g.laneEdge[g.connTo[c]!] === g.laneEdge[target]) keep = c;
        }
        void before;
        if (a.route) a.wantLane = g.connFrom[a.next]!;
        else {
          a.next = keep >= 0 ? keep : pickWander(g, adj, false, a.random());
          a.wantLane = -1;
          this.#lookPast(a);
        }
        return;
      }
    }
  }

  /**
   * Move into the neighbouring lane if there is a safe gap (and, when `minAhead` is given, at
   * least that much free road in it). The car changes link at once and eases over.
   */
  #changeLane(a: Agent, adj: number, urgent: boolean, minAhead = 0): boolean {
    const g = this.graph, agents = this.agents;
    const p = g.path(adj);
    const hit = projectOnPath(p, a.x, a.z, this.#proj);
    const s = hit.s;
    if (s < a.wheelbase + a.rear || s > p.length - 8) return false;
    let gapF = Infinity, gapB = Infinity, vF = 0, vB = 0;
    // Cars on the target lane. The lists are a step old: one that moved into the lane from its
    // other side a moment ago is still on that neighbour's list, so look there as well.
    const far = g.laneLeft[adj] === a.link ? g.laneRight[adj]! : g.laneLeft[adj]!;
    for (let pass = 0; pass < 2; pass++) {
      const list = pass === 0 ? adj : far;
      if (list < 0) continue;
      for (let i = this.#linkHead[list]!; i >= 0; i = this.#linkNext[i]!) {
        const b = agents[i]!;
        if (!b.alive || b.link !== adj || b === a) continue;
        if (b.s >= s) {
          const gap = b.s - b.wheelbase - b.rear - s - a.front;
          if (gap < gapF) {
            gapF = gap;
            vF = b.v;
          }
        } else {
          const gap = s - a.wheelbase - a.rear - b.s - b.front;
          if (gap < gapB) {
            gapB = gap;
            vB = b.v;
          }
        }
      }
    }
    const k = urgent ? 0.6 : 1;
    if (gapF < Math.max(2, (a.v - vF) * 2 * k + 2) || gapF < minAhead) return false;
    if (gapB < Math.max(2.5, ((vB - a.v) * 2.5 + 0.4 * vB) * k + 2)) return false;
    // Cars about to enter the lane just behind, and things that are not traffic.
    if (s < 14) {
      for (let i = g.inStart[adj]!; i < g.inStart[adj + 1]!; i++) if (this.#linkHead[g.laneCount + g.inConn[i]!]! >= 0) return false;
    }
    for (let o = 0; o < this.obstacleCount; o++) {
      const ob = this.obstacles[o]!;
      if (!ob.active) continue;
      const dx = ob.x - a.x, dz = ob.z - a.z;
      if (dx * dx + dz * dz > 40 * 40) continue;
      const q = projectOnPath(p, ob.x, ob.z, this.#proj);
      if (Math.abs(q.lat) < a.width * 0.5 + Math.max(ob.halfW, ob.halfL) + 0.4 && q.s - s > -(a.length + 5) && q.s - s < Math.max(minAhead, a.v * 2 + 9)) return false;
    }
    // Go: change link, keep the body where it is, ease the offset to zero.
    const hit2 = projectOnPath(p, a.x, a.z, this.#proj);
    a.link = adj;
    a.s = hit2.s;
    a.seg = hit2.seg;
    a.latFrom = a.lat = hit2.lat;
    a.latTo = 0;
    a.latU = 0;
    a.latDist = Math.max(urgent ? 10 : 14, a.v * (urgent ? 2.2 : 3));
    a.jNode = -1;
    this.stats.laneChanges++;
    return true;
  }

  /** Stopped behind something that will not move: pull round it if the way is clear. */
  #tryPass(a: Agent): void {
    const g = this.graph, agents = this.agents;
    let ox: number, oz: number, oHead: number, halfL: number, halfW: number;
    if (a.block === BLOCK.leader) {
      const b = agents[a.blocker];
      if (!b) return;
      ox = b.px; oz = b.pz; oHead = b.heading; halfL = b.length * 0.5; halfW = b.width * 0.5;
    } else {
      const o = this.obstacles[a.blocker];
      if (!o) return;
      ox = o.x; oz = o.z; oHead = o.heading; halfL = o.halfL; halfW = o.halfW;
    }
    if (!this.#projectAhead(a, ox, oz, 30)) return;
    const along = this.#ahead.along, lat = this.#ahead.lat;
    const fx = Math.sin(oHead), fz = -Math.cos(oHead);
    const cos = fx * this.#ahead.tx + fz * this.#ahead.tz, sin = fx * this.#ahead.tz - fz * this.#ahead.tx;
    const across = halfW * Math.abs(cos) + halfL * Math.abs(sin);
    const extAlong = halfL * Math.abs(cos) + halfW * Math.abs(sin);
    const passDist = along + extAlong + a.wheelbase + a.rear + 2.5;
    // Too close behind it to swing out without touching (a real driver would back up first).
    const room = along - a.front - extAlong;
    if (room < PASS_ROOM) return;
    // Must be done before the junction.
    if (passDist + 6 > g.path(a.link).length - a.s) return;
    const clear = a.width * 0.5 + across + 0.75;
    const left = lat - clear, right = lat + clear;
    // Prefer the left (the overtaking side); the right only if there is carriageway there.
    for (const target of [left, right]) {
      if (target < 0 ? -target > this.#roomLeft(a) + 0.01 : target > this.#roomRight(a) + 0.01) continue;
      if (!this.#corridorClear(a, target, passDist + 12)) continue;
      a.latFrom = a.lat;
      a.latTo = target;
      a.latU = 0;
      // Out by the time the nose reaches it: on full lock when it stands close behind.
      a.latDist = Math.max(2.4, room * 0.95);
      a.passLeft = passDist + a.latDist * 0.2;
      this.stats.passes++;
      return;
    }
  }

  /** Nothing in the way (and nothing coming) along the path shifted sideways by `offset`. */
  #corridorClear(a: Agent, offset: number, dist: number): boolean {
    const agents = this.agents, out = this.#ahead;
    const fx = Math.sin(a.heading), fz = -Math.cos(a.heading);
    for (let i = 0; i < agents.length; i++) {
      const b = agents[i]!;
      if (b === a || !b.alive || (a.block === BLOCK.leader && i === a.blocker)) continue;
      const dx = b.px - a.x, dz = b.pz - a.z;
      const d2 = dx * dx + dz * dz;
      if (d2 > 130 * 130) continue;
      const bx = Math.sin(b.heading), bz = -Math.cos(b.heading);
      const oncoming = bx * fx + bz * fz < -0.4;
      const reach = oncoming ? dist + b.v * 6 + 10 : dist;
      if (d2 > (reach + 6) * (reach + 6)) continue;
      if (!this.#projectAhead(a, b.px, b.pz, reach)) continue;
      if (out.along < -(a.wheelbase + a.rear + 3)) continue;
      if (Math.abs(out.lat - offset) < (a.width + b.width) * 0.5 + 0.5) return false;
    }
    for (let k = 0; k < this.obstacleCount; k++) {
      const o = this.obstacles[k]!;
      if (!o.active || (a.block !== BLOCK.leader && k === a.blocker)) continue;
      const dx = o.x - a.x, dz = o.z - a.z;
      if (dx * dx + dz * dz > (dist + 8) * (dist + 8)) continue;
      if (!this.#projectAhead(a, o.x, o.z, dist)) continue;
      if (out.along < -(a.wheelbase + a.rear + 2)) continue;
      if (Math.abs(out.lat - offset) < a.width * 0.5 + Math.max(o.halfW, o.halfL) + 0.5) return false;
    }
    return true;
  }

  // --- moving --------------------------------------------------------------------------------

  #move(a: Agent, dt: number): void {
    const g = this.graph, L = g.laneCount;
    let ds = 0;
    if (a.external) {
      // Physics moved the car: find where on its path the front axle is now.
      const p = g.path(a.link);
      const hit = this.#projectFrom(p, a.x, a.z, a.seg);
      ds = Math.max(0, hit.s - a.s);
      a.s = Math.max(a.s, hit.s);
      a.seg = hit.seg;
      a.lat = hit.lat;
      a.latFrom = a.latTo = a.lat;
      a.latU = 1;
    } else {
      const v1 = Math.max(0, a.v + a.a * dt);
      ds = (a.v + v1) * 0.5 * dt;
      a.v = v1;
      a.s += ds;
      // Lateral offset: eases with distance driven, so a standing car does not slide sideways.
      if (a.latU < 1) {
        a.latU = Math.min(1, a.latU + ds / a.latDist);
        a.lat = a.latFrom + (a.latTo - a.latFrom) * SMOOTH(a.latU);
      } else if (a.passLeft > 0) {
        a.passLeft -= ds;
        if (a.passLeft <= 0 && a.lat !== 0) {
          a.latFrom = a.lat;
          a.latTo = 0;
          a.latU = 0;
          a.latDist = Math.max(9, a.v * 2.2);
        }
      }
    }
    // Onto the next link(s).
    let path = g.path(a.link);
    while (a.s >= path.length) {
      let nl: number;
      if (a.link < L) {
        if (a.next < 0) {
          a.s = path.length;
          a.v = 0;
          a.stuck = true;
          break;
        }
        nl = L + a.next;
        a.next = -1;
      } else {
        nl = g.connTo[a.link - L]!;
      }
      a.s -= path.length;
      a.link = nl;
      a.seg = 0;
      path = g.path(nl);
      // Out of the junction: a fresh lane, a fresh decision, patience restored.
      if (nl < L) {
        a.pushy = 0;
        this.#chooseNext(a);
      }
    }
    if (a.external) return;
    const smp = samplePath(path, a.s, a.seg, this.#S);
    a.seg = smp.seg;
    const fx = smp.x - smp.tz * a.lat, fz = smp.z + smp.tx * a.lat;
    const mx = fx - a.x, mz = fz - a.z;
    a.x = fx;
    a.z = fz;
    a.y = smp.y;
    a.slope = smp.ty;
    // Drag the rear axle behind the front one.
    let dx = fx - a.rx, dz = fz - a.rz;
    let d = Math.hypot(dx, dz);
    if (d < 1e-4) {
      dx = smp.tx;
      dz = smp.tz;
      d = 1;
    }
    const oldH = a.heading;
    a.rx = fx - (dx / d) * a.wheelbase;
    a.rz = fz - (dz / d) * a.wheelbase;
    this.#pose(a);
    if (ds > 1e-4) {
      // Front wheels point where the front axle is going.
      const hx = Math.sin(a.heading), hz = -Math.cos(a.heading);
      const m = Math.hypot(mx, mz) || 1;
      const steer = Math.atan2((hx * mz - hz * mx) / m, (hx * mx + hz * mz) / m);
      a.steer += (Math.max(-0.65, Math.min(0.65, steer)) - a.steer) * Math.min(1, dt * 12);
      let dh = a.heading - oldH;
      if (dh > Math.PI) dh -= 2 * Math.PI;
      else if (dh < -Math.PI) dh += 2 * Math.PI;
      a.curvature += (dh / ds - a.curvature) * Math.min(1, dt * 8);
    }
  }

  /** Projection onto a path, searching forward from a segment hint (for cars moved by physics). */
  #projectFrom(p: LinkPath, x: number, z: number, hint: number): { s: number; lat: number; seg: number } {
    const out = this.#proj;
    let best = Infinity;
    const i0 = Math.max(0, Math.min(p.n - 2, hint - 1));
    for (let i = i0; i + 1 < p.n && i < i0 + 12; i++) {
      const ax = p.x[i]!, az = p.z[i]!, dx = p.x[i + 1]! - ax, dz = p.z[i + 1]! - az;
      const l2 = dx * dx + dz * dz;
      if (l2 < 1e-8) continue;
      const raw = ((x - ax) * dx + (z - az) * dz) / l2;
      const t = raw < 0 ? 0 : raw > 1 ? 1 : raw;
      const ex = x - (ax + dx * t), ez = z - (az + dz * t);
      const d2 = ex * ex + ez * ez;
      if (d2 < best) {
        best = d2;
        const len = Math.sqrt(l2);
        out.s = p.s[i]! + len * (i === p.n - 2 && raw > 1 ? raw : t);
        out.lat = ((x - ax) * -dz + (z - az) * dx) / len;
        out.seg = i;
      }
    }
    return out;
  }

  /** Body origin and heading from the two axles. */
  #pose(a: Agent): void {
    const dx = a.x - a.rx, dz = a.z - a.rz;
    const d = Math.hypot(dx, dz) || 1;
    a.heading = Math.atan2(dx / d, -dz / d);
    a.px = a.rx + (dx / d) * a.origin;
    a.pz = a.rz + (dz / d) * a.origin;
    a.py = a.y - a.slope * (a.wheelbase - a.origin);
  }
}

function cellKey(cx: number, cz: number): number {
  return (Math.imul(cx, 73856093) ^ Math.imul(cz, 19349663)) & (GRID - 1);
}

/** Seconds to cover d metres from speed v, accelerating at a. */
function timeToCover(v: number, d: number, a: number): number {
  if (d <= 0) return 0;
  return (-v + Math.sqrt(v * v + 2 * a * d)) / a;
}
