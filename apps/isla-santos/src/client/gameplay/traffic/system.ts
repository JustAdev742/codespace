/**
 * Ambient traffic and parked cars: the client side of the living city's roads.
 *
 * The drivers live in src/shared/sim (lane graph + TrafficSim: pure, deterministic, shared with
 * a future server). This system gives them a world to drive in and bodies to drive:
 *
 *   population.ts  who is on the road: how many (quality budget x hour x district), which cars
 *                  in which colours, where they may appear and vanish without being seen
 *   parking.ts     cars at the kerb, the same ones every time the player comes back
 *   fleet.ts       every light-weight car drawn instanced (three tiers of detail)
 *   proxy.ts       colliders for light-weight cars near the player
 *   pilot.ts       an agent driving a physics car through DriveInput
 *   debug.ts       debug commands and the lane/state overlay
 *
 * Tiers (cars.ts). Undisturbed cars are moved along their lanes by the simulation and cost
 * about a microsecond a step. The moment something disturbs one - a collision seen coming a
 * third of a second ahead (so the crash itself is dynamic body against dynamic body and momentum
 * is transferred properly), a contact that was not seen coming, a bullet, the player reaching for
 * the door - it becomes a full Vehicle carrying its speed and turn rate, still driven by the same
 * agent. A driver that was hit stops (the next stage has them get out); one that was only
 * brushed drives on and, after a couple of calm seconds on its lane, goes back on rails. Parked
 * cars that are knocked become driverless physics cars; cars the player has driven are let go
 * of and stay where they are left.
 *
 * Order of systems: this one runs after VehicleSystem in the same phase, so an AI driver's
 * controls are a fixed step old when they are applied, which no one can see.
 *
 * Online: ambient traffic is local to each client in this round (see docs/LIVING_WORLD.md).
 */
import * as THREE from 'three';
import {
  AudioToken, LocalPlayerToken, WorldDataToken, type AudioApi, type LocalPlayerApi,
} from '../../core/contracts';
import type { Context } from '../../core/context';
import { EngineToken, Phase, type Engine, type System } from '../../core/engine';
import { SettingsToken, type Settings } from '../../core/settings';
import { interactionGroups, Layer, PhysicsToken, type PhysicsWorld } from '../../physics/physics';
import { CameraToken, RendererToken, SceneToken } from '../../render/renderer';
import { EdgeGrid } from '../../../shared/sim/nav/edgeGrid';
import { LaneGraph } from '../../../shared/sim/nav/laneGraph';
import { MODE, type Agent } from '../../../shared/sim/traffic/agent';
import { TrafficSim, type Obstacle } from '../../../shared/sim/traffic/sim';
import type { WorldData } from '../../../shared/world/gen/world';
import { LIGHTS_ON, type Conditions } from '../conditions';
import { setPaint } from '../vehicles/paint';
import { NO_DRIVE } from '../vehicles/sim';
import { VehiclesToken, type EngineSource, type Vehicle, type VehicleSystem } from '../vehicles/system';
import { Car, engineRpm, MODELS, TIER } from './cars';
import { CFG } from './config';
import { registerTrafficDebug, type Darkroom, type TrafficOverlay } from './debug';
import { Fleet } from './fleet';
import { Parking } from './parking';
import { drive, report } from './pilot';
import { Population } from './population';
import { createProxy, moveProxy } from './proxy';

const SIGHT_FILTER = interactionGroups(Layer.Projectile, Layer.Static | Layer.Terrain);
/** Cosmetic lean of a car on rails (rad per m/s^2) and its limit. */
const ROLL_GAIN = 0.011;
const DIVE_GAIN = 0.008;
const LEAN_MAX = 0.06;
const LEAN_K = 7;
const TAU = Math.PI * 2;

export interface TrafficOptions {
  /** Density multiplier from the start option (`traffic=<n>`). */
  multiplier: number;
}

export interface TrafficCounters {
  spawned: number;
  despawned: number;
  promoted: number;
  demoted: number;
  reparked: number;
  abandoned: number;
  stuckRemoved: number;
  taken: number;
  parkedMade: number;
}

interface Shot {
  ox: number;
  oz: number;
  hit: boolean;
  hx: number;
  hy: number;
  hz: number;
}

export class TrafficSystem implements System {
  readonly name = 'traffic';
  readonly phase = Phase.PreSimulation;

  data!: WorldData;
  graph!: LaneGraph;
  sim!: TrafficSim;
  grid!: EdgeGrid;
  fleet!: Fleet;
  vehicles!: VehicleSystem;
  physics!: PhysicsWorld;
  conditions!: Conditions;
  settings!: Settings;
  population!: Population;
  parking!: Parking;
  engine!: Engine;
  ctx!: Context;
  camera!: THREE.PerspectiveCamera;

  /** Living cars by tier. */
  readonly rail: Car[] = [];
  readonly parked: Car[] = [];
  readonly phys: Car[] = [];
  /** Cars the player has driven: no longer traffic's, kept where they were left. */
  readonly used: Vehicle[] = [];
  /** Where the player is and how they are moving (their car's, at the wheel). */
  readonly player = { x: 0, y: 0, z: 0, vx: 0, vz: 0, speed: 0, onFoot: true, known: false };
  /** Density multiplier (start option, trafficDensity) and a forced car count (measurements). */
  multiplier: number;
  forcedTarget: number | null = null;
  /** Physics cars with a driver stay physics cars (debug: to watch the pilot drive). */
  keepPhysics = false;
  readonly counters: TrafficCounters = { spawned: 0, despawned: 0, promoted: 0, demoted: 0, reparked: 0, abandoned: 0, stuckRemoved: 0, taken: 0, parkedMade: 0 };
  /** Milliseconds: graph and index build, and smoothed costs per fixed step and per frame. */
  readonly timing = { buildMs: 0, fixedMs: 0, simMs: 0, frameMs: 0, fixedPeak: 0, sumFixed: 0, sumSim: 0, sumFrame: 0, nFixed: 0, nFrame: 0 };
  overlay: TrafficOverlay | null = null;
  /** Debug: a scene darkened by hand to judge lamps in (debug.ts). */
  darkroom: Darkroom | null = null;

  readonly #pool: Car[] = [];
  readonly #byVehicle = new Map<Vehicle, Car>();
  readonly #byAgent: (Car | null)[] = [];
  readonly #byProxy = new Map<number, Car>();
  readonly #shots: Shot[] = [];
  #nShots = 0;
  readonly #impacts: { vehicle: Vehicle; strength: number }[] = [];
  readonly #horns: Car[] = [];
  readonly #voices = new Map<Car, EngineSource>();
  #audio: AudioApi | null = null;
  #localPlayer: LocalPlayerApi | null = null;
  #renderer: THREE.WebGLRenderer | null = null;
  #nextId = 1;
  #proxyCursor = 0;
  #liftCursor = 0;
  #evictTimer = 5;
  #usedTimer = 2;
  readonly #off: (() => void)[] = [];
  readonly #P = { x: 0, y: 0, z: 0, tx: 0, tz: 1 };
  readonly #ray = { x: 0, y: 0, z: 0 };
  readonly #dir = { x: 0, y: 0, z: 0 };

  constructor(opts: TrafficOptions) {
    this.multiplier = opts.multiplier;
  }

  init(ctx: Context): void {
    this.ctx = ctx;
    this.engine = ctx.get(EngineToken);
    this.physics = ctx.get(PhysicsToken);
    this.camera = ctx.get(CameraToken);
    this.settings = ctx.get(SettingsToken);
    this.vehicles = ctx.get(VehiclesToken);
    this.conditions = this.vehicles.conditions;
    this.data = ctx.get(WorldDataToken);
    this.#renderer = ctx.tryGet(RendererToken) ?? null;
    this.#audio = ctx.tryGet(AudioToken) ?? null;

    const t0 = performance.now();
    this.graph = new LaneGraph(this.data.roads);
    // Movements through junctions at grade follow the graded ground between the roads they join.
    this.graph.setHeightSource((x, z) => this.data.groundHeight(x, z));
    this.sim = new TrafficSim(this.graph);
    this.grid = new EdgeGrid(this.data.roads, 128);
    this.timing.buildMs = performance.now() - t0;

    this.fleet = new Fleet(ctx.get(SceneToken), this.vehicles.library, MODELS);
    this.population = new Population(this);
    this.parking = new Parking(this);
    this.vehicles.materialise = (x, y, z, reach) => this.materialise(x, y, z, reach);
    this.vehicles.onPlaced = (v) => this.#makeWay(v);

    const events = this.engine.events;
    this.#off.push(
      events.on('combat:shot', (e) => {
        const s = this.#shots[this.#nShots] ?? (this.#shots[this.#nShots] = { ox: 0, oz: 0, hit: false, hx: 0, hy: 0, hz: 0 });
        this.#nShots++;
        s.ox = e.origin.x;
        s.oz = e.origin.z;
        s.hit = e.hit !== null && e.target === null;
        if (e.hit) {
          s.hx = e.hit.x;
          s.hy = e.hit.y;
          s.hz = e.hit.z;
        }
      }),
      events.on('vehicle:impact', (e) => {
        if (this.#byVehicle.has(e.vehicle)) this.#impacts.push({ vehicle: e.vehicle, strength: e.strength });
      }),
      events.on('vehicle:taken', (e) => {
        const car = this.#byVehicle.get(e.vehicle);
        if (!car) return;
        // The player has the wheel: the driver lets go (the next stage pulls them out of the car).
        this.counters.taken++;
        this.#release(car);
      }),
    );
    registerTrafficDebug(this);
  }

  // --- cars -----------------------------------------------------------------------------------

  #alloc(model: number, paint: string | null): Car {
    const car = this.#pool.pop() ?? new Car();
    car.id = this.#nextId++;
    car.alive = true;
    car.model = model;
    car.paint = paint;
    setPaint(_v4, paint).toArray(car.rgba);
    car.agent = null;
    car.vehicle = null;
    car.proxy = null;
    car.slot = car.slotEdge = -1;
    car.lift = car.liftTarget = 0;
    car.speed = car.accel = car.steer = car.curvature = car.spin = 0;
    car.roll = car.rollV = car.dive = car.diveV = 0;
    car.braking = false;
    car.blink = 0;
    car.calm = car.haltT = car.restT = car.unseenT = 0;
    car.hitT = -1e9;
    car.horn = null;
    car.gear = 1;
    return car;
  }

  #list(tier: number): Car[] {
    return tier === TIER.rail ? this.rail : tier === TIER.parked ? this.parked : this.phys;
  }

  #enlist(car: Car, tier: number): void {
    const list = this.#list(tier);
    car.tier = tier;
    car.index = list.length;
    list.push(car);
  }

  #delist(car: Car): void {
    const list = this.#list(car.tier);
    const last = list.pop()!;
    if (last !== car) {
      list[car.index] = last;
      last.index = car.index;
    }
    car.index = -1;
  }

  /** Put a car on a lane (population). Null when the spot is taken. */
  addRail(lane: number, s: number, model: number, paint: string | null, seed: number, speed?: number): Car | null {
    const m = MODELS[model]!;
    const a = this.sim.spawn(lane, s, speed === undefined ? { shape: m.shape, model, seed } : { shape: m.shape, model, seed, speed });
    if (!a) return null;
    const car = this.#alloc(model, paint);
    car.agent = a;
    this.#byAgent[a.index] = car;
    this.#fromAgent(car, a);
    car.px = car.x; car.py = car.y; car.pz = car.z; car.pheading = car.heading; car.ppitch = car.pitch;
    this.#enlist(car, TIER.rail);
    this.counters.spawned++;
    return car;
  }

  /** Stand a car in a parking bay (parking). */
  addParked(model: number, paint: string | null, x: number, y: number, z: number, heading: number, pitch: number, slot: number, edge: number, steer: number): Car {
    const car = this.#alloc(model, paint);
    car.x = car.px = x; car.y = car.py = y; car.z = car.pz = z;
    car.heading = car.pheading = heading;
    car.pitch = car.ppitch = pitch;
    car.steer = steer;
    car.slot = slot;
    car.slotEdge = edge;
    this.#enlist(car, TIER.parked);
    this.counters.parkedMade++;
    return car;
  }

  /** Take a car out of the world altogether. */
  remove(car: Car): void {
    if (!car.alive) return;
    if (car.agent) {
      this.#byAgent[car.agent.index] = null;
      this.sim.remove(car.agent);
      car.agent = null;
    }
    if (car.vehicle) {
      this.#byVehicle.delete(car.vehicle);
      this.vehicles.despawn(car.vehicle);
      car.vehicle = null;
    }
    this.#dropProxy(car);
    this.#quiet(car);
    this.#delist(car);
    car.alive = false;
    this.#pool.push(car);
  }

  /** The player has this car now: stop managing it, leave the Vehicle where it is. */
  #release(car: Car): void {
    const v = car.vehicle;
    if (car.agent) {
      this.#byAgent[car.agent.index] = null;
      this.sim.remove(car.agent);
      car.agent = null;
    }
    if (v) {
      this.#byVehicle.delete(v);
      v.hazard = false;
      v.indicator = 0;
      v.horn = false;
      if (!this.used.includes(v)) this.used.push(v);
      car.vehicle = null;
    }
    this.#quiet(car);
    this.#delist(car);
    car.alive = false;
    this.#pool.push(car);
  }

  #quiet(car: Car): void {
    car.horn?.stop(0.05);
    car.horn = null;
    const i = this.#horns.indexOf(car);
    if (i >= 0) this.#horns.splice(i, 1);
    this.#voices.delete(car);
  }

  #dropProxy(car: Car): void {
    const body = car.proxy;
    if (!body) return;
    for (let i = 0; i < body.numColliders(); i++) this.#byProxy.delete(body.collider(i).handle);
    this.physics.world.removeRigidBody(body);
    car.proxy = null;
  }

  #makeProxy(car: Car): void {
    const body = createProxy(this.physics.world, MODELS[car.model]!.def, car.tier === TIER.rail, car.x, car.y, car.z, car.heading, car.pitch);
    for (let i = 0; i < body.numColliders(); i++) this.#byProxy.set(body.collider(i).handle, car);
    car.proxy = body;
  }

  /** Pose and motion of a car on rails from its agent. */
  #fromAgent(car: Car, a: Agent): void {
    car.x = a.px;
    car.y = a.py + car.lift;
    car.z = a.pz;
    car.heading = a.heading;
    car.pitch = Math.atan(a.slope);
    car.speed = a.v;
    car.accel = a.a;
    car.steer = a.steer;
    car.curvature = a.curvature;
    car.braking = a.braking;
    car.blink = a.mode === MODE.halt ? 2 : a.blinker;
  }

  /** The car a Vehicle belongs to, if traffic manages it. */
  carOf(v: Vehicle): Car | null {
    return this.#byVehicle.get(v) ?? null;
  }

  // --- tiers ----------------------------------------------------------------------------------

  /**
   * Turn a light-weight car into a full physics car where it is, moving as it was. A traffic
   * car keeps its driver, who from now on drives through DriveInput.
   */
  promote(car: Car): Vehicle | null {
    if (car.tier === TIER.physics) return car.vehicle;
    const m = MODELS[car.model]!;
    const a = car.agent;
    let y = car.y;
    const g = this.vehicles.groundUnder(m.def, car.x, car.z, car.heading, car.y + 1.4);
    if (g !== null && Math.abs(g - y) < 0.7) y = g;
    this.#dropProxy(car);
    const v = this.vehicles.spawnNow(m.id, { x: car.x, z: car.z, heading: car.heading, y });
    v.visual.setPaint(car.paint);
    const speed = a ? a.v : 0;
    v.launchAt(car.x, y, car.z, car.heading, car.pitch, speed, speed * car.curvature);
    v.driver = a ? 'ai' : null;
    v.engineOn = a !== null;
    v.lights = a !== null && this.conditions.night() > LIGHTS_ON;
    this.#quiet(car);
    this.#delist(car);
    this.#enlist(car, TIER.physics);
    car.vehicle = v;
    car.calm = car.restT = car.haltT = 0;
    this.#byVehicle.set(v, car);
    if (car.slot >= 0) this.parking.vacated.add(car.slot);
    this.counters.promoted++;
    return v;
  }

  /** A calm physics car goes back on rails, from exactly where it is. */
  #demote(car: Car): void {
    const v = car.vehicle!, a = car.agent!;
    const p = v.currPos;
    this.sim.pursuit(a, 0.05, this.#P);
    this.sim.releaseExternal(a);
    car.x = car.px = a.px;
    car.z = car.pz = a.pz;
    car.lift = Math.max(-0.5, Math.min(0.5, p.y - this.#P.y));
    car.liftTarget = 0;
    car.y = car.py = p.y;
    car.heading = car.pheading = v.heading;
    car.pitch = car.ppitch = Math.atan(a.slope);
    car.spin = v.sim.wheels[0]!.spin;
    car.roll = car.rollV = car.dive = car.diveV = 0;
    car.speed = a.v;
    this.#byVehicle.delete(v);
    this.vehicles.despawn(v);
    car.vehicle = null;
    this.#delist(car);
    this.#enlist(car, TIER.rail);
    this.counters.demoted++;
  }

  /** The driver gives up on the car (overturned, knocked off the road): it is a wreck now. */
  #abandon(car: Car): void {
    const v = car.vehicle!;
    if (car.agent) {
      this.#byAgent[car.agent.index] = null;
      this.sim.remove(car.agent);
      car.agent = null;
    }
    v.driver = null;
    v.horn = false;
    v.indicator = 0;
    v.hazard = true;
    Object.assign(v.input, NO_DRIVE);
    car.restT = 0;
    this.counters.abandoned++;
  }

  /** A parked car that was promoted but never moved goes back to being scenery. */
  #repark(car: Car): void {
    if (!this.parking.has(car.slotEdge)) {
      // Its street has lost its parked cars meanwhile.
      this.remove(car);
      return;
    }
    const v = car.vehicle!;
    this.#byVehicle.delete(v);
    this.vehicles.despawn(v);
    car.vehicle = null;
    this.#delist(car);
    this.#enlist(car, TIER.parked);
    this.parking.vacated.delete(car.slot);
    this.counters.reparked++;
  }

  /**
   * Make real cars of the light-weight ones whose doors are within reach of a point (called by
   * VehicleSystem.nearestDoor before it looks for a door).
   */
  materialise(x: number, y: number, z: number, reach: number): void {
    const visit = (list: Car[]) => {
      for (let i = list.length - 1; i >= 0; i--) {
        const car = list[i]!;
        const dx = x - car.x, dz = z - car.z;
        if (dx * dx + dz * dz > 49 || Math.abs(y - car.y) > 2.5) continue;
        const m = MODELS[car.model]!;
        const seat = m.def.body.seats[0]!;
        const sh = Math.sin(car.heading), ch = Math.cos(car.heading);
        // Door points: beside the driver's seat on either side (as VehicleSystem.doorPoint).
        const side = m.halfW + 0.45;
        for (const k of SIDES) {
          const px = car.x + ch * side * k - sh * seat.z, pz = car.z + sh * side * k + ch * seat.z;
          if (Math.hypot(px - x, pz - z) < reach + 0.2) {
            this.promote(car);
            break;
          }
        }
      }
    };
    visit(this.rail);
    visit(this.parked);
  }

  /** Will a car that has been asked for stand here? (Kerb parking keeps the spot free.) */
  reserved(x: number, z: number): boolean {
    return this.vehicles.reserved(x, z, 5.5);
  }

  /** A car has been put into the world by someone else: light-weight cars in its place go. */
  #makeWay(v: Vehicle): void {
    const p = v.currPos;
    const reach = v.def.body.length / 2 + 0.6;
    for (const list of [this.rail, this.parked]) {
      for (let i = list.length - 1; i >= 0; i--) {
        const car = list[i]!;
        const m = MODELS[car.model]!;
        if (Math.hypot(car.x - p.x, car.z - p.z) < reach + m.halfL) {
          if (car.slot >= 0) this.parking.vacated.add(car.slot);
          this.remove(car);
        }
      }
    }
  }

  /** Something violent happened here (an explosion): every car within the radius becomes real. */
  disturb(x: number, z: number, radius: number): number {
    let n = 0;
    for (const list of [this.rail, this.parked]) {
      for (let i = list.length - 1; i >= 0; i--) {
        const car = list[i]!;
        if (Math.hypot(car.x - x, car.z - z) < radius) {
          this.promote(car);
          n++;
        }
      }
    }
    this.sim.alarm(x, z, radius * 3, 10);
    return n;
  }

  /**
   * True when the player cannot see a point: beyond sight, outside the view, or behind a
   * building. `d` is its distance from the player.
   */
  hidden(x: number, y: number, z: number, d: number): boolean {
    if (d > CFG.sight) return true;
    if (!this.fleet.inView(x, y, z, 5)) return true;
    const cam = this.camera.position;
    const dir = this.#dir;
    dir.x = x - cam.x; dir.y = y - cam.y; dir.z = z - cam.z;
    const len = Math.hypot(dir.x, dir.y, dir.z);
    if (len < 8) return false;
    dir.x /= len; dir.y /= len; dir.z /= len;
    const hit = this.physics.raycast(cam, dir, len - 3, SIGHT_FILTER);
    return hit !== null;
  }

  // --- fixed step -------------------------------------------------------------------------------

  fixedUpdate(dt: number): void {
    const t0 = performance.now();
    const sim = this.sim;
    const now = this.engine.simTime;
    this.#readPlayer();
    this.#contacts(now);
    this.#gunfire();
    this.#knocks(now);

    // Physics cars tell the simulation where they are; everything that is not traffic is an obstacle.
    for (const car of this.phys) if (car.agent && car.vehicle) report(car.vehicle, car.agent, sim, MODELS[car.model]!);
    this.#obstacles();
    sim.wetness = this.conditions.wetness();
    const t1 = performance.now();
    sim.step(dt, now);
    const t2 = performance.now();

    // Cars on rails take their new pose; colliders follow.
    for (let i = 0; i < this.rail.length; i++) {
      const car = this.rail[i]!, a = car.agent!;
      car.px = car.x; car.py = car.y; car.pz = car.z; car.pheading = car.heading; car.ppitch = car.pitch;
      car.lift += (car.liftTarget - car.lift) * Math.min(1, dt * 2.5);
      this.#fromAgent(car, a);
      car.spin = (car.spin + (a.v * dt) / MODELS[car.model]!.def.body.rear.radius) % TAU;
      if (car.proxy) moveProxy(car.proxy, car.x, car.y, car.z, car.heading, car.pitch);
    }
    for (let i = this.phys.length - 1; i >= 0; i--) {
      const car = this.phys[i]!;
      if (car.agent) this.#watchDriver(car, dt, now);
      else this.#watchLoose(car, dt);
    }
    this.#predict();
    this.#proxies();
    this.#lifts();
    this.population.step(dt);
    this.parking.step(dt);
    this.#housekeeping(dt);

    const t3 = performance.now();
    const T = this.timing;
    T.fixedMs += (t3 - t0 - T.fixedMs) * 0.03;
    T.simMs += (t2 - t1 - T.simMs) * 0.03;
    T.sumFixed += t3 - t0;
    T.sumSim += t2 - t1;
    T.nFixed++;
    if (t3 - t0 > T.fixedPeak) T.fixedPeak = t3 - t0;
  }

  #readPlayer(): void {
    const p = this.player;
    this.#localPlayer ??= this.ctx.tryGet(LocalPlayerToken) ?? null;
    const snap = this.#localPlayer?.snapshot();
    if (snap) {
      p.x = snap.position.x; p.y = snap.position.y; p.z = snap.position.z;
      p.vx = snap.velocity.x; p.vz = snap.velocity.z;
      p.onFoot = snap.mode !== 'vehicle';
    } else {
      const c = this.camera.position;
      p.x = c.x; p.y = c.y; p.z = c.z;
      p.vx = p.vz = 0;
      p.onFoot = false;
    }
    p.speed = Math.hypot(p.vx, p.vz);
    p.known = true;
  }

  /** A dynamic body touched a stand-in collider: that car is a physics car from now on. */
  #contacts(now: number): void {
    const list = this.physics.collisions;
    if (list.length === 0 || this.#byProxy.size === 0) return;
    for (let i = 0; i < list.length; i++) {
      const c = list[i]!;
      if (!c.started) continue;
      const car = this.#byProxy.get(c.handle1) ?? this.#byProxy.get(c.handle2);
      if (!car || car.tier === TIER.physics) continue;
      this.promote(car);
      car.hitT = now;
    }
  }

  /** Shots: everyone nearby takes fright; a car that was hit becomes real (and its driver flees). */
  #gunfire(): void {
    for (let k = 0; k < this.#nShots; k++) {
      const s = this.#shots[k]!;
      this.sim.alarm(s.ox, s.oz, 55, 9);
      if (!s.hit) continue;
      for (const list of [this.rail, this.parked]) {
        for (let i = list.length - 1; i >= 0; i--) {
          const car = list[i]!;
          if (!car.proxy || Math.abs(s.hy - car.y - 0.8) > 1.6) continue;
          const m = MODELS[car.model]!;
          const dx = s.hx - car.x, dz = s.hz - car.z;
          const sh = Math.sin(car.heading), ch = Math.cos(car.heading);
          if (Math.abs(dx * sh - dz * ch) < m.halfL + 0.25 && Math.abs(dx * ch + dz * sh) < m.halfW + 0.25) {
            this.promote(car);
            if (car.agent) car.agent.panicT = Math.max(car.agent.panicT, 12);
          }
        }
      }
    }
    this.#nShots = 0;
  }

  /** Crashes reported by the vehicle system: the driver of a car that was hit stops. */
  #knocks(now: number): void {
    const list = this.#impacts;
    for (let i = 0; i < list.length; i++) {
      const car = this.#byVehicle.get(list[i]!.vehicle);
      if (!car) continue;
      car.hitT = now;
      car.calm = 0;
      const a = car.agent;
      if (a && a.mode !== MODE.halt && a.panicT <= 0) {
        a.mode = MODE.halt;
        car.haltT = CFG.haltSeconds * (1 + a.random());
      }
    }
    list.length = 0;
  }

  /** The player, their car, wrecks, cars left about: what drivers must not drive into. */
  #obstacles(): void {
    const sim = this.sim, obs = sim.obstacles;
    let n = 0;
    const next = (): Obstacle => obs[n] ?? (obs[n] = { active: true, x: 0, y: 0, z: 0, heading: 0, halfL: 0, halfW: 0, vx: 0, vz: 0, person: false, ref: 0 });
    let sirens = 0;
    for (const v of this.vehicles.vehicles) {
      if (v.siren) {
        const s = sim.sirens[sirens] ?? (sim.sirens[sirens] = { x: 0, z: 0, vx: 0, vz: 0 });
        s.x = v.currPos.x; s.z = v.currPos.z; s.vx = v.vel.x; s.vz = v.vel.z;
        sirens++;
      }
      const car = this.#byVehicle.get(v);
      if (car?.agent) continue; // the simulation knows it as an agent
      const o = next();
      o.active = true;
      o.x = v.currPos.x; o.y = v.currPos.y; o.z = v.currPos.z;
      o.heading = v.heading;
      o.halfL = v.def.body.length / 2;
      o.halfW = v.def.body.width / 2;
      o.vx = v.vel.x; o.vz = v.vel.z;
      o.person = false;
      o.ref = n;
      n++;
    }
    const p = this.player;
    if (p.onFoot && p.known) {
      const o = next();
      o.active = true;
      o.x = p.x; o.y = p.y; o.z = p.z;
      o.heading = 0;
      o.halfL = o.halfW = 0.35;
      o.vx = p.vx; o.vz = p.vz;
      o.person = true;
      o.ref = n;
      n++;
    }
    sim.obstacleCount = n;
    sim.sirenCount = sirens;
  }

  /** A traffic car under physics: drive it; stop after a crash; back on rails when all is calm. */
  #watchDriver(car: Car, dt: number, now: number): void {
    const v = car.vehicle!, a = car.agent!, m = MODELS[car.model]!;
    if (v.driver !== 'ai') {
      // Someone else has the wheel (the player took the car).
      this.#release(car);
      return;
    }
    drive(v, a, this.sim, m);
    v.lights = this.conditions.night() > LIGHTS_ON;
    const up = upOf(v);
    const upright = up > 0.92;
    // How well the car sits on its lane.
    this.sim.pursuit(a, 0.05, this.#P);
    const hx = Math.sin(v.heading), hz = -Math.cos(v.heading);
    const along = hx * this.#P.tx + hz * this.#P.tz;
    if (a.mode === MODE.halt) {
      car.haltT -= dt;
      if (car.haltT <= 0 && Math.abs(v.sim.speed) < 0.6) {
        // Shaken, not stirred: if the car is still more or less on the road, the driver carries on.
        if (upright && Math.abs(a.lat) < 2.6 && along > 0.6) {
          a.mode = MODE.drive;
          a.waitT = 0;
          car.calm = 0;
        } else this.#abandon(car);
      }
      return;
    }
    if (!upright || Math.abs(a.lat) > 7 || along < -0.2) {
      // Rolled over, or knocked right off its lane: after a moment the driver gives up.
      if ((car.restT += dt) > 3.5) this.#abandon(car);
      return;
    }
    car.restT = 0;
    const calm = now - car.hitT > 2 && v.sim.grounded === 4 && Math.abs(a.lat) < 0.55 && along > 0.985 && !this.#threatened(v);
    car.calm = calm ? car.calm + dt : 0;
    if (car.calm > CFG.calmSeconds && !this.keepPhysics) this.#demote(car);
  }

  /** A driverless physics car: the player's once driven, back to its bay if never moved, gone when far and unseen. */
  #watchLoose(car: Car, dt: number): void {
    const v = car.vehicle!;
    if (v.used || v.driver === 'local') {
      this.#release(car);
      return;
    }
    const p = v.currPos;
    const still = Math.abs(v.sim.speed) < 0.08 && v.vel.lengthSq() < 0.01;
    car.restT = still ? car.restT + dt : 0;
    if (car.restT < 2.5) return;
    if (car.slot >= 0) {
      const moved = Math.hypot(p.x - car.x, p.z - car.z);
      let dh = v.heading - car.heading;
      dh -= Math.round(dh / TAU) * TAU;
      if (moved < 0.3 && Math.abs(dh) < 0.06 && upOf(v) > 0.99 && !this.#threatened(v)) {
        this.#repark(car);
        return;
      }
    }
    const pl = this.player;
    const d = Math.hypot(p.x - pl.x, p.z - pl.z);
    if (d > CFG.wreckRange && car.restT > 6 && this.hidden(p.x, p.y + 0.8, p.z, d)) this.remove(car);
  }

  /** Is a moving car that traffic does not drive (the player's above all) close to this one? */
  #threatened(v: Vehicle): boolean {
    const p = v.currPos;
    for (const o of this.vehicles.vehicles) {
      if (o === v) continue;
      const car = this.#byVehicle.get(o);
      if (car?.agent && o.sim.grounded === 4 && upOf(o) > 0.95) continue; // orderly traffic
      const dx = o.currPos.x - p.x, dz = o.currPos.z - p.z;
      const reach = 7 + Math.abs(o.sim.speed) * 0.8;
      if (dx * dx + dz * dz < reach * reach && (Math.abs(o.sim.speed) > 0.8 || o.driver === 'local')) return true;
    }
    return false;
  }

  /**
   * Collisions seen coming: any physics car moving towards a light-weight one makes it real a
   * moment before they touch, so the crash is between two dynamic bodies.
   */
  #predict(): void {
    const vehicles = this.vehicles.vehicles;
    if (this.#byProxy.size === 0) return;
    for (let k = 0; k < vehicles.length; k++) {
      const t = vehicles[k]!;
      const tvx = t.vel.x, tvz = t.vel.z;
      const tv = Math.hypot(tvx, tvz);
      if (tv < 0.35) continue;
      const tp = t.currPos, th = t.heading;
      const thL = t.def.body.length / 2, thW = t.def.body.width / 2;
      const reach = 8 + tv * CFG.predictHorizon;
      for (let pass = 0; pass < 2; pass++) {
        const list = pass === 0 ? this.rail : this.parked;
        for (let i = list.length - 1; i >= 0; i--) {
          const car = list[i]!;
          if (!car.proxy) continue;
          const dx = car.x - tp.x, dz = car.z - tp.z;
          const r = reach + car.speed * CFG.predictHorizon;
          if (dx * dx + dz * dz > r * r || Math.abs(car.y - tp.y) > 2.5) continue;
          const m = MODELS[car.model]!;
          const cvx = Math.sin(car.heading) * car.speed, cvz = -Math.cos(car.heading) * car.speed;
          for (let s = 0; s <= 3; s++) {
            const tt = (s * CFG.predictHorizon) / 3;
            if (boxesOverlap(
              tp.x + tvx * tt, tp.z + tvz * tt, th, thL, thW,
              car.x + cvx * tt, car.z + cvz * tt, car.heading, m.halfL + CFG.predictMargin, m.halfW + CFG.predictMargin,
            )) {
              this.promote(car);
              break;
            }
          }
        }
      }
    }
  }

  /** Stand-in colliders exist near the player only: a few cars are looked at each step. */
  #proxies(): void {
    const p = this.player;
    // Where the player will be in a second matters as much as where they are.
    const ax = p.x + p.vx, az = p.z + p.vz;
    const check = (car: Car) => {
      const d = Math.min(Math.hypot(car.x - p.x, car.z - p.z), Math.hypot(car.x - ax, car.z - az));
      if (car.proxy) {
        if (d > CFG.proxyRangeOut) this.#dropProxy(car);
      } else if (d < CFG.proxyRange && Math.abs(car.y - p.y) < 25) this.#makeProxy(car);
    };
    const total = this.rail.length + this.parked.length;
    if (total === 0) return;
    // Every car on rails four times a second, every parked car about once a second.
    const n = Math.min(total, 8 + Math.ceil(total / 50));
    for (let k = 0; k < n; k++) {
      const i = this.#proxyCursor++ % total;
      check(i < this.rail.length ? this.rail[i]! : this.parked[i - this.rail.length]!);
    }
    if (this.#proxyCursor >= total * 1024) this.#proxyCursor = 0;
  }

  /**
   * The lane paths follow the centreline's profile; the road surface under a lane can sit a
   * few centimetres off it (crossfall, junction grading). Near the player the difference is
   * measured now and then and eased in, so wheels sit on the road.
   */
  #lifts(): void {
    const n = this.rail.length;
    if (n === 0) return;
    const car = this.rail[this.#liftCursor++ % n]!;
    if (this.#liftCursor >= n * 1024) this.#liftCursor = 0;
    const a = car.agent!;
    const p = this.player;
    if (Math.hypot(car.x - p.x, car.z - p.z) > 140) return;
    const g = this.graph;
    const lane = a.link < g.laneCount ? a.link : g.connFrom[a.link - g.laneCount]!;
    if (g.edgeOf(lane).structure !== 'ground') {
      car.liftTarget = 0;
      return;
    }
    const ground = this.data.groundHeight(car.x, car.z);
    car.liftTarget = Math.max(-0.4, Math.min(0.4, ground - a.py));
  }

  #housekeeping(dt: number): void {
    const p = this.player;
    if ((this.#evictTimer -= dt) <= 0) {
      this.#evictTimer = 8;
      // Lane geometry is built on demand and dropped again far behind the player.
      this.graph.evict(p.x, p.z, 900);
    }
    if ((this.#usedTimer -= dt) <= 0) {
      this.#usedTimer = 2;
      const used = this.used;
      for (let i = used.length - 1; i >= 0; i--) if (!this.vehicles.vehicles.includes(used[i]!)) used.splice(i, 1);
      // Too many cars left about: the oldest go, far away and out of sight.
      for (let i = 0; used.length > CFG.keepUsed && i < used.length; i++) {
        const v = used[i]!;
        if (v.driver) continue;
        const d = Math.hypot(v.currPos.x - p.x, v.currPos.z - p.z);
        if (d > 160 && this.hidden(v.currPos.x, v.currPos.y + 0.8, v.currPos.z, d)) {
          this.vehicles.despawn(v);
          used.splice(i, 1);
          break;
        }
      }
    }
  }

  // --- rendered frames ------------------------------------------------------------------------

  lateUpdate(dt: number, alpha: number): void {
    const t0 = performance.now();
    const fleet = this.fleet;
    const night = this.conditions.night();
    const lit = night > LIGHTS_ON;
    fleet.lodBias = this.settings.quality.lodBias;
    fleet.begin(this.camera, this.#renderer?.domElement.height ?? 720, dt, night);
    const h = Math.min(dt, 1 / 30);
    const rail = this.rail;
    for (let i = 0; i < rail.length; i++) {
      const car = rail[i]!;
      // The body leans on its springs: outwards in a bend, back under power, forward under brakes.
      const rollT = clamp(ROLL_GAIN * car.speed * car.speed * car.curvature, -LEAN_MAX, LEAN_MAX);
      const diveT = clamp(DIVE_GAIN * car.accel, -LEAN_MAX, LEAN_MAX);
      car.rollV += (LEAN_K * LEAN_K * (rollT - car.roll) - 2 * LEAN_K * car.rollV) * h;
      car.roll += car.rollV * h;
      car.diveV += (LEAN_K * LEAN_K * (diveT - car.dive) - 2 * LEAN_K * car.diveV) * h;
      car.dive += car.diveV * h;
      let dh = car.heading - car.pheading;
      if (dh > Math.PI) dh -= TAU;
      else if (dh < -Math.PI) dh += TAU;
      const x = car.px + (car.x - car.px) * alpha, y = car.py + (car.y - car.py) * alpha, z = car.pz + (car.z - car.pz) * alpha;
      const heading = car.pheading + dh * alpha, pitch = car.ppitch + (car.pitch - car.ppitch) * alpha;
      fleet.add(car.model, x, y, z, heading, pitch, car.dive, car.roll, car.steer, car.spin, car.rgba, 0, lit ? 2.4 : 0.8, car.braking ? 1 : 0, car.blink);
      if (lit) fleet.pool(car.model, x, y, z, heading, pitch);
    }
    const parked = this.parked;
    for (let i = 0; i < parked.length; i++) {
      const car = parked[i]!;
      fleet.add(car.model, car.x, car.y, car.z, car.heading, car.pitch, 0, 0, car.steer, 0, car.rgba, 0, 0, 0, 0);
    }
    // Traffic under physics keeps its beam on the road (its body and halos are VehicleVisual's).
    const phys = this.phys;
    for (let i = 0; i < phys.length; i++) {
      const car = phys[i]!, v = car.vehicle;
      if (!v || !v.lights || !v.engineOn || v.driver === 'local') continue;
      const root = v.visual.root;
      _fwd.set(0, 0, -1).applyQuaternion(root.quaternion);
      fleet.pool(car.model, root.position.x, root.position.y, root.position.z, Math.atan2(_fwd.x, -_fwd.z), Math.asin(clamp(_fwd.y, -1, 1)));
    }
    fleet.end();
    this.#sounds();
    this.overlay?.update();
    this.darkroom?.apply();
    const T = this.timing;
    const ms = performance.now() - t0;
    T.frameMs += (ms - T.frameMs) * 0.05;
    T.sumFrame += ms;
    T.nFrame++;
  }

  /** Horns, and engines offered for the few engine voices. */
  #sounds(): void {
    const audio = this.#audio;
    if (!audio) return;
    const cam = this.camera.position;
    const rail = this.rail;
    const horns = this.#horns;
    for (let i = 0; i < rail.length; i++) {
      const car = rail[i]!, a = car.agent!;
      const dx = car.x - cam.x, dz = car.z - cam.z;
      const d2 = dx * dx + dz * dz;
      car.sound.x = car.x; car.sound.y = car.y + 0.6; car.sound.z = car.z;
      if (d2 < CFG.voiceRange * CFG.voiceRange) {
        const m = MODELS[car.model]!;
        car.throttle = car.accel > 0.15 ? Math.min(1, 0.15 + car.accel / 3) : 0;
        car.rpm += (engineRpm(m.def, car.speed, car.throttle, car) - car.rpm) * 0.25;
        let src = this.#voices.get(car);
        if (!src) this.#voices.set(car, (src = { key: car, def: m.def, position: car.sound, rpm: 0, throttle: 0, speed: 0 }));
        src.rpm = car.rpm;
        src.throttle = car.throttle;
        src.speed = car.speed;
        this.vehicles.offerEngine(src);
      } else if (this.#voices.size > 0) this.#voices.delete(car);
      const wants = a.hornT > 0 && d2 < CFG.hornRange * CFG.hornRange;
      if (wants && !car.horn && horns.length < CFG.maxHorns) {
        car.horn = audio.loop('horn', { position: car.sound, volume: 0.8 });
        horns.push(car);
      } else if (!wants && car.horn) {
        car.horn.stop(0.05);
        car.horn = null;
        horns.splice(horns.indexOf(car), 1);
      }
      car.horn?.set({ position: car.sound });
    }
  }

  dispose(): void {
    for (const off of this.#off) off();
    this.vehicles.materialise = null;
    this.vehicles.onPlaced = null;
    for (const list of [this.rail, this.parked, this.phys]) for (const car of [...list]) this.remove(car);
    this.overlay?.dispose();
    this.darkroom?.set(0);
    this.fleet.dispose();
  }
}

const _v4 = new THREE.Vector4();
const _fwd = new THREE.Vector3();
const SIDES = [-1, 1] as const;

function clamp(x: number, lo: number, hi: number): number {
  return x < lo ? lo : x > hi ? hi : x;
}

/** How upright a car is: the y of its up axis (1 on its wheels, 0 on its side). */
function upOf(v: Vehicle): number {
  const q = v.currRot;
  return 1 - 2 * (q.x * q.x + q.z * q.z);
}

/** Do two rectangles (centre, heading, half length, half width) overlap, seen from above? */
export function boxesOverlap(ax: number, az: number, ah: number, aL: number, aW: number, bx: number, bz: number, bh: number, bL: number, bW: number): boolean {
  const dx = bx - ax, dz = bz - az;
  const afx = Math.sin(ah), afz = -Math.cos(ah), bfx = Math.sin(bh), bfz = -Math.cos(bh);
  for (let k = 0; k < 4; k++) {
    const ux = k === 0 ? afx : k === 1 ? -afz : k === 2 ? bfx : -bfz;
    const uz = k === 0 ? afz : k === 1 ? afx : k === 2 ? bfz : bfx;
    const ra = aL * Math.abs(afx * ux + afz * uz) + aW * Math.abs(-afz * ux + afx * uz);
    const rb = bL * Math.abs(bfx * ux + bfz * uz) + bW * Math.abs(-bfz * ux + bfx * uz);
    if (Math.abs(dx * ux + dz * uz) > ra + rb) return false;
  }
  return true;
}
