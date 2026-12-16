/**
 * Debug commands and the overlay for traffic (window.__ISLA__.call(name, ...)).
 *
 *   traffic()                      counts by tier and state, population target, timings
 *   trafficDebug(on)               draw lanes, junction movements, each car's box, path and blocker
 *   trafficDensity(multiplier)     scale the population (0 empties the roads)
 *   trafficAt(x, z, radius = 40, kind)   the cars near a point, nearest first (kind: 'traffic' for
 *                                  cars with a driver, or a tier: 'rail', 'parked', 'physics')
 *   trafficCar(id)                 one car in full (its junction, the signal aspect it faces)
 *   trafficSignals(x, z, r = 80)   signal junctions near a point with every approach's aspect
 *   trafficEnv(night, wet, hours, darken)  force night (0..1), wetness (0..1), hour of day; null =
 *                                  real. `darken` also dims the scene's own lights and sky by hand,
 *                                  to judge lamps before the sky system brings real nights
 *   trafficFill(n)                 exactly n cars on the road at once (null: back to normal)
 *   trafficTiming(reset)           exact mean cost per fixed step and per frame since the reset
 *   trafficPromote(id)             make a light-weight car a physics car
 *   trafficHold(on)                driven physics cars stay physics cars (to watch the pilot)
 *   trafficDisturb(x, z, r)        what an explosion does: every car within r becomes real
 *   trafficParking(scale)          scale kerb parking occupancy and stand the cars again
 *   simulate(seconds)              run the whole game's simulation that long without drawing it,
 *                                  at normal speed whatever the time scale (software rendering
 *                                  manages a few frames a second; tests and screenshots that wait
 *                                  for a signal to change need this)
 *
 * Signal aspects come from shared/world/signals.ts with engine.simTime, as the drivers' do.
 */
import * as THREE from 'three';
import { registerDebug } from '../../core/debug';
import { SceneToken } from '../../render/renderer';
import { CONTROL, CONTROL_NAMES, TURN } from '../../../shared/sim/nav/laneGraph';
import { BLOCK, BLOCK_NAMES, MODE, type Agent } from '../../../shared/sim/traffic/agent';
import { greenRemaining, secondsToGreen, signalAspect, signalPlan, type SignalPlan } from '../../../shared/world/signals';
import { TIER, TIER_NAMES, MODELS, type Car } from './cars';
import type { TrafficSystem } from './system';

const round = (v: number, p = 100) => Math.round(v * p) / p;

const plans = new Map<number, SignalPlan | null>();

function planOf(sys: TrafficSystem, node: number): SignalPlan | null {
  let plan = plans.get(node);
  if (plan === undefined) plans.set(node, (plan = signalPlan(sys.data.roads.edges, sys.data.roads.nodes[node]!)));
  return plan;
}

/** The junction a driver is dealing with: the one it is in, or the one at the end of its lane. */
function junctionOf(sys: TrafficSystem, a: Agent): { node: number; approach: number; conn: number; toStop: number } | null {
  const g = sys.graph;
  if (a.link >= g.laneCount) {
    const c = a.link - g.laneCount;
    return { node: g.connNode[c]!, approach: g.connApproach[c]!, conn: c, toStop: -a.s };
  }
  if (a.next < 0) return null;
  return { node: g.connNode[a.next]!, approach: g.connApproach[a.next]!, conn: a.next, toStop: g.path(a.link).length - a.s - a.front };
}

function describe(sys: TrafficSystem, car: Car): Record<string, unknown> {
  const g = sys.graph;
  const a = car.agent, v = car.vehicle;
  const pos = v ? v.currPos : car;
  const out: Record<string, unknown> = {
    id: car.id, tier: TIER_NAMES[car.tier], model: MODELS[car.model]!.id, paint: car.paint,
    x: round(pos.x), y: round(pos.y), z: round(pos.z), heading: round(v ? v.heading : car.heading, 1000),
    speed: round(v ? v.sim.speed : car.speed), proxy: car.proxy !== null, vehicle: v ? v.id : null, driver: v ? v.driver : a ? 'rail' : null,
  };
  if (car.slot >= 0) out.bay = car.slot;
  if (a) {
    const lane = a.link < g.laneCount ? a.link : g.connFrom[a.link - g.laneCount]!;
    const e = g.edgeOf(lane);
    Object.assign(out, {
      agent: a.id, block: BLOCK_NAMES[a.block], mode: a.mode === MODE.halt ? 'halt' : 'drive', waitT: round(a.waitT, 10),
      v0: round(a.v0), accel: round(a.a), lat: round(a.lat), link: a.link, s: round(a.s, 10), inJunction: a.link >= g.laneCount,
      edge: e.id, road: e.name, cls: e.cls, limit: round(g.laneSpeed[lane]!, 10),
      blinker: a.blinker, braking: a.braking, horn: a.hornT > 0, panic: a.panicT > 0, stuck: a.stuck, external: a.external,
      blocker: a.blocker,
    });
    const j = junctionOf(sys, a);
    if (j) {
      const control = g.nodeControl[j.node]!;
      out.node = j.node;
      out.control = CONTROL_NAMES[control];
      out.approach = j.approach;
      out.toStop = round(j.toStop);
      out.turn = g.connTurn[j.conn];
      if (control === CONTROL.signal) {
        const plan = planOf(sys, j.node);
        if (plan) {
          const t = sys.engine.simTime;
          out.aspect = signalAspect(plan, j.approach, t);
          out.toGreen = round(secondsToGreen(plan, j.approach, t), 10);
          out.greenLeft = round(greenRemaining(plan, j.approach, t), 10);
        }
      }
    }
  }
  return out;
}

function summary(sys: TrafficSystem): Record<string, unknown> {
  const blocks: Record<string, number> = {};
  for (const n of BLOCK_NAMES) blocks[n] = 0;
  let moving = 0, speed = 0, stopped = 0, stuck = 0, halted = 0, panic = 0, proxies = 0, n = 0;
  for (const a of sys.sim.agents) {
    if (!a.alive) continue;
    n++;
    blocks[BLOCK_NAMES[a.block]!]!++;
    speed += a.v;
    if (a.v > 0.5) moving++;
    else stopped++;
    if (a.stuck) stuck++;
    if (a.mode === MODE.halt) halted++;
    if (a.panicT > 0) panic++;
  }
  for (const car of sys.rail) if (car.proxy) proxies++;
  let parkedProxies = 0;
  for (const car of sys.parked) if (car.proxy) parkedProxies++;
  let ai = 0, loose = 0;
  for (const car of sys.phys) {
    if (car.agent) ai++;
    else loose++;
  }
  const T = sys.timing, pop = sys.population, q = sys.settings.quality;
  return {
    counts: { rail: sys.rail.length, parked: sys.parked.length, physics: sys.phys.length, physicsDriven: ai, physicsLoose: loose, used: sys.used.length, railProxies: proxies, parkedProxies, vehicles: sys.vehicles.vehicles.length },
    drivers: { total: n, moving, stopped, halted, panic, stuck, meanSpeed: n ? round(speed / n) : 0, blocks },
    population: { target: pop.target, area: Math.round(pop.area), level: round(pop.level), budget: q.trafficBudget, multiplier: sys.multiplier, forced: sys.forcedTarget, warm: round(pop.warm, 10), rejected: { ...pop.rejected }, parkedStreets: sys.parking.edges, vacatedBays: sys.parking.vacated.size },
    conditions: { hours: round(sys.conditions.hours()), night: round(sys.conditions.night()), wetness: round(sys.conditions.wetness()) },
    timing: {
      buildMs: round(T.buildMs, 10), fixedMs: round(T.fixedMs, 1000), simMs: round(T.simMs, 1000), frameMs: round(T.frameMs, 1000), fixedPeakMs: round(T.fixedPeak, 100),
      meanFixedMs: T.nFixed ? round(T.sumFixed / T.nFixed, 10000) : 0, meanSimMs: T.nFixed ? round(T.sumSim / T.nFixed, 10000) : 0, meanFrameMs: T.nFrame ? round(T.sumFrame / T.nFrame, 10000) : 0,
      fixedSteps: T.nFixed, frames: T.nFrame,
    },
    graph: { ...sys.graph.stats },
    fleet: { ...sys.fleet.stats },
    sim: { ...sys.sim.stats },
    counters: { ...sys.counters },
  };
}

export function registerTrafficDebug(sys: TrafficSystem): void {
  registerDebug('traffic', () => summary(sys));
  registerDebug('trafficDebug', (on: unknown) => {
    const want = on === undefined ? sys.overlay === null : !!on;
    if (want && !sys.overlay) sys.overlay = new TrafficOverlay(sys);
    else if (!want && sys.overlay) {
      sys.overlay.dispose();
      sys.overlay = null;
    }
    return sys.overlay !== null;
  });
  registerDebug('trafficDensity', (multiplier: unknown) => {
    const m = Number(multiplier);
    if (Number.isFinite(m) && m >= 0) sys.multiplier = Math.min(4, m);
    return { multiplier: sys.multiplier, budget: sys.settings.quality.trafficBudget };
  });
  registerDebug('trafficAt', (x: unknown, z: unknown, radius: unknown, kind: unknown) => {
    const px = Number(x), pz = Number(z), r = radius === undefined || radius === null ? 40 : Number(radius);
    const found: { d: number; car: Car }[] = [];
    for (const list of [sys.rail, sys.parked, sys.phys]) {
      for (const car of list) {
        // 'traffic': cars with a driver; a tier name: that tier; nothing: every car.
        if (kind === 'traffic' ? !car.agent : typeof kind === 'string' && TIER_NAMES[car.tier] !== kind) continue;
        const p = car.vehicle ? car.vehicle.currPos : car;
        const d = Math.hypot(p.x - px, p.z - pz);
        if (d <= r) found.push({ d, car });
      }
    }
    found.sort((a, b) => a.d - b.d);
    return found.slice(0, 120).map((f) => ({ d: round(f.d, 10), ...describe(sys, f.car) }));
  });
  registerDebug('trafficCar', (id: unknown) => {
    for (const list of [sys.rail, sys.parked, sys.phys]) for (const car of list) if (car.id === Number(id)) return describe(sys, car);
    return null;
  });
  registerDebug('trafficSignals', (x: unknown, z: unknown, radius: unknown) => {
    const px = Number(x), pz = Number(z), r = radius === undefined ? 80 : Number(radius);
    const t = sys.engine.simTime;
    const out: Record<string, unknown>[] = [];
    for (const node of sys.data.roads.nodes) {
      if (node.control !== 'signal') continue;
      const d = Math.hypot(node.x - px, node.z - pz);
      if (d > r) continue;
      const plan = planOf(sys, node.id);
      if (!plan) continue;
      out.push({
        node: node.id, x: round(node.x), z: round(node.z), d: round(d, 10), cycle: plan.cycle,
        approaches: node.approaches.map((_, i) => ({ aspect: signalAspect(plan, i, t), toGreen: round(secondsToGreen(plan, i, t), 10), greenLeft: round(greenRemaining(plan, i, t), 10) })),
      });
    }
    return out.sort((a, b) => (a.d as number) - (b.d as number));
  });
  registerDebug('trafficEnv', (night: unknown, wetness: unknown, hours: unknown, darken: unknown) => {
    const o = sys.conditions.override;
    const num = (v: unknown) => (v === null || v === undefined || v === '' ? null : Number(v));
    o.night = num(night);
    o.wetness = num(wetness);
    o.hours = num(hours);
    // Until the sky system brings real nights, lamps are judged in a scene darkened by hand.
    const amount = darken ? Math.max(0, Math.min(1, o.night ?? 0)) : 0;
    if (amount > 0) (sys.darkroom ??= new Darkroom(sys.ctx.get(SceneToken))).set(amount);
    else if (sys.darkroom) {
      sys.darkroom.set(0);
      sys.darkroom = null;
    }
    return { hours: sys.conditions.hours(), night: sys.conditions.night(), wetness: sys.conditions.wetness(), darkened: amount };
  });
  registerDebug('trafficFill', (n: unknown) => {
    sys.forcedTarget = n === null || n === undefined ? null : Math.max(0, Math.floor(Number(n)));
    return { forced: sys.forcedTarget };
  });
  registerDebug('trafficTiming', (reset: unknown) => {
    const T = sys.timing;
    const out = {
      drivers: sys.sim.count, rail: sys.rail.length, parked: sys.parked.length, physics: sys.phys.length,
      meanFixedMs: T.nFixed ? T.sumFixed / T.nFixed : 0, meanSimMs: T.nFixed ? T.sumSim / T.nFixed : 0, meanFrameMs: T.nFrame ? T.sumFrame / T.nFrame : 0,
      fixedSteps: T.nFixed, frames: T.nFrame,
    };
    if (reset) T.sumFixed = T.sumSim = T.sumFrame = T.nFixed = T.nFrame = T.fixedPeak = 0;
    return out;
  });
  registerDebug('trafficPromote', (id: unknown) => {
    for (const list of [sys.rail, sys.parked]) for (const car of list) if (car.id === Number(id)) return sys.promote(car)?.id ?? null;
    return null;
  });
  registerDebug('trafficHold', (on: unknown) => (sys.keepPhysics = !!on));
  registerDebug('trafficDisturb', (x: unknown, z: unknown, r: unknown) => sys.disturb(Number(x), Number(z), r === undefined ? 12 : Number(r)));
  registerDebug('simulate', (seconds: unknown) => {
    // The engine's own frame loop with the renderer switched off: every system still runs its
    // fixed steps and per-frame updates, nothing is drawn. It runs at normal speed whatever the
    // time scale, so a test can freeze the game between calls (setTimeScale(0)) and advance it
    // only here: then nothing depends on how many real frames the machine manages meanwhile.
    const engine = sys.engine;
    const render = engine.find('render');
    const was = render?.enabled, scale = engine.timeScale;
    if (render) render.enabled = false;
    engine.timeScale = 1;
    const frames = Math.max(1, Math.round((Number(seconds) || 0) * 12));
    const t0 = engine.simTime;
    try {
      for (let i = 0; i < frames; i++) engine.step(5 / 60);
    } finally {
      engine.timeScale = scale;
      if (render) render.enabled = was;
    }
    return round(engine.simTime - t0, 1000);
  });
  registerDebug('trafficParking', (scale: unknown) => {
    const s = Number(scale);
    if (Number.isFinite(s) && s >= 0) sys.parking.scale = s;
    sys.parking.reset();
    return { scale: sys.parking.scale };
  });
}

// --- darkroom ------------------------------------------------------------------------------------

const NIGHT_SKY = new THREE.Color(0.012, 0.016, 0.03);

/**
 * Debug only: dims every light in the scene that is not a car's, and the sky and haze with them.
 * Nothing in the game uses it; night comes from EnvironmentToken.
 */
export class Darkroom {
  readonly #scene: THREE.Scene;
  readonly #lights = new Map<THREE.Light, number>();
  readonly #hidden: THREE.Object3D[] = [];
  #amount = 0;

  constructor(scene: THREE.Scene) {
    this.#scene = scene;
  }

  set(amount: number): void {
    this.#amount = amount;
    for (const o of this.#scene.children) {
      const light = o as THREE.Light;
      if (!light.isLight || light.name === 'headlights') continue;
      if (!this.#lights.has(light)) this.#lights.set(light, light.intensity);
    }
    for (const [light, base] of this.#lights) light.intensity = base * (1 - 0.95 * amount);
    if (amount <= 0) {
      for (const o of this.#hidden) o.visible = true;
      this.#hidden.length = 0;
      this.#lights.clear();
    }
  }

  /** Every frame, after the sky system has set its colours. */
  apply(): void {
    if (this.#amount <= 0) return;
    const scene = this.#scene;
    const fog = scene.fog as THREE.FogExp2 | null;
    fog?.color.lerp(NIGHT_SKY, this.#amount);
    if ((scene.background as THREE.Color | null)?.isColor) (scene.background as THREE.Color).lerp(NIGHT_SKY, this.#amount);
    // A sky dome would shine through: hide it while it is dark.
    for (const o of scene.children) {
      const mat = (o as THREE.Mesh).material as THREE.Material | undefined;
      if (mat && mat.name === 'sky-dome' && this.#amount > 0.5 && o.visible) {
        o.visible = false;
        if (!this.#hidden.includes(o)) this.#hidden.push(o);
      }
    }
  }
}

// --- overlay -------------------------------------------------------------------------------------

const BLOCK_COLOR: readonly (readonly [number, number, number])[] = [
  [0.9, 0.95, 1], // none
  [1, 0.85, 0.1], // leader
  [1, 0.3, 0.7], // obstacle
  [1, 0.3, 0.7], // person
  [1, 0.1, 0.1], // signal
  [1, 0.5, 0.05], // stop sign
  [0.8, 0.2, 1], // cross traffic
  [0.5, 0.3, 1], // gap
  [0.2, 0.5, 1], // exit not clear
  [0.1, 1, 1], // emergency
];

class Lines {
  readonly mesh: THREE.LineSegments;
  readonly pos: Float32Array;
  readonly col: Float32Array;
  n = 0;
  readonly #cap: number;

  constructor(cap: number, order: number) {
    this.#cap = cap;
    this.pos = new Float32Array(cap * 6);
    this.col = new Float32Array(cap * 6);
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(this.pos, 3).setUsage(THREE.DynamicDrawUsage));
    geo.setAttribute('color', new THREE.BufferAttribute(this.col, 3).setUsage(THREE.DynamicDrawUsage));
    this.mesh = new THREE.LineSegments(geo, new THREE.LineBasicMaterial({ vertexColors: true, depthTest: false, transparent: true, toneMapped: false }));
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = order;
    this.mesh.name = 'traffic-debug';
  }

  line(ax: number, ay: number, az: number, bx: number, by: number, bz: number, r: number, g: number, b: number): void {
    if (this.n >= this.#cap) return;
    const o = this.n++ * 6;
    const p = this.pos, c = this.col;
    p[o] = ax; p[o + 1] = ay; p[o + 2] = az; p[o + 3] = bx; p[o + 4] = by; p[o + 5] = bz;
    c[o] = c[o + 3] = r; c[o + 1] = c[o + 4] = g; c[o + 2] = c[o + 5] = b;
  }

  commit(): void {
    const geo = this.mesh.geometry;
    geo.setDrawRange(0, this.n * 2);
    geo.attributes.position!.needsUpdate = true;
    geo.attributes.color!.needsUpdate = true;
  }

  dispose(): void {
    this.mesh.removeFromParent();
    this.mesh.geometry.dispose();
    (this.mesh.material as THREE.Material).dispose();
  }
}

/** Lanes and junction movements near the player, and every driver's box, path and blocker. */
export class TrafficOverlay {
  readonly #sys: TrafficSystem;
  readonly #lanes = new Lines(60000, 9000);
  readonly #cars = new Lines(6000, 9001);
  readonly #edges: number[] = [];
  readonly #P = { x: 0, y: 0, z: 0, tx: 0, tz: 1 };
  #lx = NaN;
  #lz = NaN;

  constructor(sys: TrafficSystem) {
    this.#sys = sys;
    const scene = sys.ctx.get(SceneToken);
    scene.add(this.#lanes.mesh, this.#cars.mesh);
  }

  #path(link: number, r: number, g: number, b: number, lift: number): void {
    const p = this.#sys.graph.path(link);
    const L = this.#lanes;
    for (let i = 0; i + 1 < p.n; i++) L.line(p.x[i]!, p.y[i]! + lift, p.z[i]!, p.x[i + 1]!, p.y[i + 1]! + lift, p.z[i + 1]!, r, g, b);
    // An arrow head at the end shows which way the lane runs.
    if (p.n >= 2) {
      const i = p.n - 1;
      const dx = p.x[i]! - p.x[i - 1]!, dz = p.z[i]! - p.z[i - 1]!;
      const l = Math.hypot(dx, dz) || 1;
      const ux = dx / l, uz = dz / l;
      L.line(p.x[i]!, p.y[i]! + lift, p.z[i]!, p.x[i]! - ux * 1.2 - uz * 0.6, p.y[i]! + lift, p.z[i]! - uz * 1.2 + ux * 0.6, r, g, b);
      L.line(p.x[i]!, p.y[i]! + lift, p.z[i]!, p.x[i]! - ux * 1.2 + uz * 0.6, p.y[i]! + lift, p.z[i]! - uz * 1.2 - ux * 0.6, r, g, b);
    }
  }

  #rebuildLanes(x: number, z: number): void {
    const sys = this.#sys, g = sys.graph, edges = g.roads.edges;
    const L = this.#lanes;
    L.n = 0;
    const list = this.#edges;
    list.length = 0;
    sys.grid.query(x, z, 110, list);
    for (const id of list) {
      const e = edges[id]!;
      for (let k = 0; k < e.lanesF + e.lanesB; k++) {
        const lane = e.firstLane + k;
        if (g.laneClosed[lane]) {
          this.#path(lane, 0.5, 0.05, 0.05, 0.3);
          continue;
        }
        this.#path(lane, 0.1, 0.75, 0.3, 0.3);
        for (let i = g.outStart[lane]!; i < g.outStart[lane + 1]!; i++) {
          const c = g.outConn[i]!;
          if (!g.usable(c)) continue;
          const turn = g.connTurn[c];
          if (turn === TURN.left) this.#path(g.laneCount + c, 1, 0.55, 0.1, 0.34);
          else if (turn === TURN.right) this.#path(g.laneCount + c, 0.1, 0.8, 0.9, 0.34);
          else if (turn === TURN.uturn) this.#path(g.laneCount + c, 0.9, 0.2, 0.9, 0.34);
          else this.#path(g.laneCount + c, 0.75, 0.75, 0.75, 0.34);
        }
      }
    }
    L.commit();
    this.#lx = x;
    this.#lz = z;
  }

  update(): void {
    const sys = this.#sys, p = sys.player;
    if (!(Math.hypot(p.x - this.#lx, p.z - this.#lz) < 35)) this.#rebuildLanes(p.x, p.z);
    const C = this.#cars;
    C.n = 0;
    const box = (x: number, y: number, z: number, h: number, hl: number, hw: number, r: number, g: number, b: number) => {
      const fx = Math.sin(h), fz = -Math.cos(h), rx = Math.cos(h), rz = Math.sin(h);
      const ax = x + fx * hl + rx * hw, az = z + fz * hl + rz * hw, bx = x + fx * hl - rx * hw, bz = z + fz * hl - rz * hw;
      const cx = x - fx * hl - rx * hw, cz = z - fz * hl - rz * hw, dx = x - fx * hl + rx * hw, dz = z - fz * hl + rz * hw;
      C.line(ax, y, az, bx, y, bz, r, g, b);
      C.line(bx, y, bz, cx, y, cz, r, g, b);
      C.line(cx, y, cz, dx, y, dz, r, g, b);
      C.line(dx, y, dz, ax, y, az, r, g, b);
      // The diagonal to the front corners marks the nose.
      C.line(x, y, z, ax, y, az, r, g, b);
      C.line(x, y, z, bx, y, bz, r, g, b);
    };
    const drawn = (car: Car) => {
      const a = car.agent, v = car.vehicle;
      const m = MODELS[car.model]!;
      const q = v ? v.currPos : car;
      const h = v ? v.heading : car.heading;
      if (Math.hypot(q.x - p.x, q.z - p.z) > 220) return;
      if (!a) {
        box(q.x, q.y + 1.6, q.z, h, m.halfL, m.halfW, car.tier === TIER.parked ? 0.35 : 0.9, car.tier === TIER.parked ? 0.4 : 0.9, car.tier === TIER.parked ? 0.5 : 0.2);
        return;
      }
      const col = a.stuck ? ([1, 0, 0] as const) : a.panicT > 0 ? ([1, 1, 1] as const) : BLOCK_COLOR[a.block]!;
      box(q.x, q.y + 1.6, q.z, h, m.halfL, m.halfW, col[0], col[1], col[2]);
      if (car.proxy || v) C.line(q.x, q.y + 1.6, q.z, q.x, q.y + (v ? 3.4 : 2.4), q.z, v ? 1 : 0.4, v ? 0.2 : 1, 0.4);
      // Where it is going: the next thirty metres of its path.
      let lx = a.x, ly = a.y + 0.5, lz = a.z;
      for (let d = 6; d <= 30; d += 6) {
        sys.sim.pursuit(a, d, this.#P);
        C.line(lx, ly, lz, this.#P.x, this.#P.y + 0.5, this.#P.z, col[0] * 0.8, col[1] * 0.8, col[2] * 0.8);
        lx = this.#P.x; ly = this.#P.y + 0.5; lz = this.#P.z;
      }
      // What holds it up.
      if (a.blocker >= 0) {
        if (a.block === BLOCK.leader) {
          const o = sys.sim.agents[a.blocker];
          if (o?.alive) C.line(q.x, q.y + 1.6, q.z, o.px, o.py + 1.6, o.pz, 1, 0.85, 0.1);
        } else if (a.block === BLOCK.obstacle || a.block === BLOCK.person) {
          const o = sys.sim.obstacles[a.blocker];
          if (o) C.line(q.x, q.y + 1.6, q.z, o.x, o.y + 1, o.z, 1, 0.3, 0.7);
        }
      }
    };
    for (const car of sys.rail) drawn(car);
    for (const car of sys.phys) drawn(car);
    for (const car of sys.parked) if (car.proxy) drawn(car);
    C.commit();
  }

  dispose(): void {
    this.#lanes.dispose();
    this.#cars.dispose();
  }
}
