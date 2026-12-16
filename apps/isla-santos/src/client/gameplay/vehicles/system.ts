/**
 * Vehicles in the world: spawning, simulation, rendering, the local driver's controls, lamps,
 * engine and tyre sounds, and impacts.
 *
 * Fixed steps: VehicleSystem (before physics) applies each car's suspension, tyre and engine
 * forces for this step; VehicleCapture (after physics) records where the step left every car.
 * Rendered frames draw each car between its last two recorded states, so cars move smoothly at
 * any display rate, and pose wheels, lean bodies and light lamps.
 *
 * The local player gets in and out through enter() and exit() (PlayerSystem calls them on the
 * enter key); while driving, this system reads the driving controls itself.
 */
import * as THREE from 'three';
import {
  AudioToken, GameClockToken, WorldQueryToken,
  type AudioApi, type EngineVoice, type GameClockApi, type LoopHandle, type VehicleSnapshot, type WorldQueryApi,
} from '../../core/contracts';
import { token, type Context } from '../../core/context';
import { registerDebug } from '../../core/debug';
import { EngineToken, Phase, type Engine, type System } from '../../core/engine';
import { InputToken, type Input } from '../../core/input';
import { interactionGroups, Layer, PhysicsToken, type PhysicsWorld } from '../../physics/physics';
import { CameraToken, RendererToken, SceneToken } from '../../render/renderer';
import { VEHICLES, vehicleDef, type VehicleDef } from '../../../shared/content/vehicles';
import { LampGlow } from './glow';
import { VehicleLibrary } from './library';
import { NO_DRIVE, VehicleSim, type DriveInput } from './sim';
import { VehicleVisual, type VehicleLook, type WheelPose } from './visual';

const GROUND = interactionGroups(Layer.Vehicle, Layer.Static | Layer.Terrain);
/** Beyond this distance a car is drawn with its low-detail body and wheels. */
const FAR = 38;
/** Running engines that get a voice (nearest first). */
const MAX_VOICES = 4;
const VOICE_RANGE = 70;

export interface SpawnAt {
  x: number;
  z: number;
  heading: number;
  /** Ground height if known; otherwise it is found under the car once the world is there. */
  y?: number;
}

export class Vehicle {
  readonly sim: VehicleSim;
  readonly visual: VehicleVisual;
  /** Who is at the wheel. */
  driver: 'local' | null = null;
  engineOn = false;
  lights = false;
  siren = false;
  horn = false;
  /** 0 pristine .. 1 wrecked. */
  damage = 0;
  /** The driver wants out: brake to a stop first. */
  stopping = false;
  /** Controls applied this step. */
  readonly input: DriveInput = { ...NO_DRIVE };

  // Interpolation between the last two fixed steps.
  readonly prevPos = new THREE.Vector3();
  readonly currPos = new THREE.Vector3();
  readonly prevRot = new THREE.Quaternion();
  readonly currRot = new THREE.Quaternion();
  readonly vel = new THREE.Vector3();
  /** Smoothed body-frame acceleration (m/s², x right, z backward) for the body's lean. */
  readonly accel = new THREE.Vector3();
  readonly look: VehicleLook;
  voice: EngineVoice | null = null;
  squeal: LoopHandle | null = null;
  hornLoop: LoopHandle | null = null;
  sirenLoop: LoopHandle | null = null;
  lastImpact = 0;
  /** Seconds since the last driver got out (the engine is switched off after a while). */
  idle = 0;

  constructor(
    readonly id: string,
    readonly def: VehicleDef,
    world: PhysicsWorld,
    at: Required<SpawnAt>,
  ) {
    this.sim = new VehicleSim(world.world, def, { x: at.x, y: at.y + 0.04, z: at.z, heading: at.heading });
    this.visual = new VehicleVisual(def);
    this.look = {
      wheels: this.sim.wheels.map((): WheelPose => ({ steer: 0, spin: 0, lift: 0 })),
      engine: false, headlights: false, brake: 0, siren: false, accelX: 0, accelZ: 0,
    };
    this.#record(true);
  }

  /** Remember where the last physics step left the car. */
  #record(reset = false): void {
    const b = this.sim.body;
    const p = b.translation(), r = b.rotation(), v = b.linvel();
    if (reset) {
      this.currPos.set(p.x, p.y, p.z);
      this.currRot.set(r.x, r.y, r.z, r.w);
    }
    this.prevPos.copy(this.currPos);
    this.prevRot.copy(this.currRot);
    this.currPos.set(p.x, p.y, p.z);
    this.currRot.set(r.x, r.y, r.z, r.w);
    if (reset) {
      this.prevPos.copy(this.currPos);
      this.prevRot.copy(this.currRot);
      this.vel.set(v.x, v.y, v.z);
      this.accel.set(0, 0, 0);
    }
  }

  capture(dt: number): void {
    this.#record();
    const v = this.sim.body.linvel();
    // Acceleration in the body frame, smoothed over about a tenth of a second.
    const ax = (v.x - this.vel.x) / dt, ay = (v.y - this.vel.y) / dt, az = (v.z - this.vel.z) / dt;
    this.vel.set(v.x, v.y, v.z);
    const inv = _q.copy(this.currRot).invert();
    _v.set(ax, ay, az).applyQuaternion(inv);
    const k = 1 - Math.exp(-dt / 0.1);
    // A crash is not a lean: clamp before smoothing.
    this.accel.x += (THREE.MathUtils.clamp(_v.x, -15, 15) - this.accel.x) * k;
    this.accel.z += (THREE.MathUtils.clamp(_v.z, -15, 15) - this.accel.z) * k;
  }

  /** Put the car somewhere at rest. */
  place(at: Required<SpawnAt>): void {
    this.sim.teleport({ x: at.x, y: at.y + 0.04, z: at.z, heading: at.heading });
    this.#record(true);
  }

  /** World position of a body-frame point, at the last physics step. */
  toWorld(x: number, y: number, z: number, out = new THREE.Vector3()): THREE.Vector3 {
    return out.set(x, y, z).applyQuaternion(this.currRot).add(this.currPos);
  }

  /** Heading (0 = north, clockwise). */
  get heading(): number {
    return this.sim.heading;
  }

  dispose(): void {
    this.voice?.stop();
    this.squeal?.stop(0.1);
    this.hornLoop?.stop(0.05);
    this.sirenLoop?.stop(0.2);
    this.visual.dispose();
    this.sim.dispose();
  }
}

const _q = new THREE.Quaternion();
const _v = new THREE.Vector3();

interface PendingSpawn {
  vehicle: Vehicle | null;
  modelId: string;
  at: SpawnAt;
  resolve: (v: Vehicle) => void;
}

export class VehicleSystem implements System {
  readonly name = 'vehicles';
  readonly phase = Phase.PreSimulation;
  readonly library = new VehicleLibrary();
  readonly glow = new LampGlow();
  readonly vehicles: Vehicle[] = [];
  /** The car the local player drives. */
  driving: Vehicle | null = null;

  #engine!: Engine;
  #input!: Input;
  #physics!: PhysicsWorld;
  #scene!: THREE.Scene;
  #camera!: THREE.PerspectiveCamera;
  #renderer: THREE.WebGLRenderer | null = null;
  #audio: AudioApi | null = null;
  #clock: GameClockApi | null = null;
  #world: WorldQueryApi | null = null;
  #next = 1;
  readonly #pending: PendingSpawn[] = [];
  readonly #byCollider = new Map<number, Vehicle>();
  #lightsFrame = -1;
  #sirenFrame = -1;
  #scripted: { input: DriveInput; frames: number } | null = null;
  #time = 0;

  init(ctx: Context): void {
    this.#engine = ctx.get(EngineToken);
    this.#input = ctx.get(InputToken);
    this.#physics = ctx.get(PhysicsToken);
    this.#scene = ctx.get(SceneToken);
    this.#camera = ctx.get(CameraToken);
    this.#renderer = ctx.tryGet(RendererToken) ?? null;
    this.#audio = ctx.tryGet(AudioToken) ?? null;
    this.#clock = ctx.tryGet(GameClockToken) ?? null;
    this.#world = ctx.tryGet(WorldQueryToken) ?? null;
    this.#scene.add(this.glow.points);
    this.#physics.onContactForce((e) => this.#impact(e.collider1(), e.collider2(), e.maxForceMagnitude()));

    registerDebug('vehicles', () => this.vehicles.map((v) => ({
      id: v.id, model: v.def.id, driver: v.driver, speed: +v.sim.speed.toFixed(2), gear: v.sim.powertrain.gear,
      rpm: Math.round(v.sim.powertrain.rpm), position: { x: +v.currPos.x.toFixed(2), y: +v.currPos.y.toFixed(2), z: +v.currPos.z.toFixed(2) },
      heading: +v.heading.toFixed(3), loaded: v.visual.loaded, lights: v.lights, damage: +v.damage.toFixed(2),
    })));
    registerDebug('spawnVehicle', (modelId: string, x: number, z: number, heading = 0) => {
      void this.spawn(modelId, { x, z, heading });
      return true;
    });
    /** Drive the local player's car from tests for `frames` fixed steps. */
    registerDebug('vehicleIntent', (throttle = 0, brake = 0, steer = 0, handbrake = false, frames = 60) => {
      this.#scripted = { input: { throttle, brake, steer, handbrake }, frames };
      return true;
    });
  }

  // --- spawning ------------------------------------------------------------------------------

  /**
   * Add a car. Without a height it waits for the ground under it (the world streams in around
   * the player), then settles onto its wheels; the returned promise resolves once it exists.
   * Callable before the engine starts.
   */
  spawn(modelId: string, at: SpawnAt): Promise<Vehicle> {
    const def = vehicleDef(modelId);
    if (!def) return Promise.reject(new Error(`unknown vehicle ${modelId}`));
    return new Promise((resolve) => {
      const p: PendingSpawn = { vehicle: null, modelId, at, resolve };
      // Before init (registration time) every spawn waits for the first fixed step.
      if (!this.#physics || !this.#tryPlace(p)) this.#pending.push(p);
    });
  }

  #tryPlace(p: PendingSpawn): boolean {
    const def = vehicleDef(p.modelId)!;
    let y = p.at.y;
    if (y === undefined) {
      const world = this.#world;
      if (world?.isReady && !world.isReady(p.at.x, p.at.z, 12)) return false;
      const g = this.groundUnder(def, p.at.x, p.at.z, p.at.heading);
      if (g === null) return false;
      y = g;
    }
    const v = new Vehicle(`v${this.#next++}`, def, this.#physics, { ...p.at, y });
    this.vehicles.push(v);
    for (let i = 0; i < v.sim.body.numColliders(); i++) this.#byCollider.set(v.sim.body.collider(i).handle, v);
    this.#scene.add(v.visual.root);
    this.library.load(def).then((t) => v.visual.setTemplate(t)).catch((e: unknown) => console.error(`[vehicles] ${def.body.file} failed to load`, e));
    p.resolve(v);
    return true;
  }

  /** Highest ground under the car's four wheels, or null if there is none yet. */
  groundUnder(def: VehicleDef, x: number, z: number, heading: number, top?: number): number | null {
    const b = def.body;
    const c = Math.cos(heading), s = Math.sin(heading);
    let best: number | null = null;
    const from = top ?? (this.#world ? this.#world.groundHeight(x, z) + 40 : 40);
    for (const [wx, wz] of [[-b.front.halfTrack, b.front.z], [b.front.halfTrack, b.front.z], [-b.rear.halfTrack, b.rear.z], [b.rear.halfTrack, b.rear.z]] as const) {
      // Body frame to world: heading turns -z (forward) to (sin h, -cos h).
      const px = x + wx * c - wz * s, pz = z + wx * s + wz * c;
      const hit = this.#physics.raycast({ x: px, y: from, z: pz }, { x: 0, y: -1, z: 0 }, from + 400, GROUND);
      if (hit) best = best === null ? hit.point.y : Math.max(best, hit.point.y);
    }
    return best;
  }

  despawn(v: Vehicle): void {
    const i = this.vehicles.indexOf(v);
    if (i < 0) return;
    if (this.driving === v) this.driving = null;
    for (let k = 0; k < v.sim.body.numColliders(); k++) this.#byCollider.delete(v.sim.body.collider(k).handle);
    this.vehicles.splice(i, 1);
    v.dispose();
  }

  // --- getting in and out ------------------------------------------------------------------

  /** Where the driver's door is (beside the driver's seat, on the ground). */
  doorPoint(v: Vehicle, side: -1 | 1 = -1, out = new THREE.Vector3()): THREE.Vector3 {
    const seat = v.def.body.seats[0]!;
    return v.toWorld(side * (v.def.body.width / 2 + 0.45), 0, seat.z, out);
  }

  /** The car whose driver's door is nearest to a point, within reach. */
  nearestDoor(x: number, y: number, z: number, reach = 2.6): Vehicle | null {
    let best: Vehicle | null = null, bestD = reach;
    for (const v of this.vehicles) {
      if (v.driver) continue;
      for (const side of [-1, 1] as const) {
        const d = this.doorPoint(v, side, _v);
        const dist = Math.hypot(d.x - x, d.z - z);
        if (dist < bestD && Math.abs(d.y - y) < 2) {
          best = v;
          bestD = dist;
        }
      }
    }
    return best;
  }

  enter(v: Vehicle): void {
    if (this.driving) this.exitCar();
    v.driver = 'local';
    v.engineOn = true;
    v.idle = 0;
    v.stopping = false;
    if (!v.lights) v.lights = this.#isNight();
    this.driving = v;
    this.#audio?.play('car_door', { position: this.doorPoint(v) });
  }

  /**
   * Leave the car: returns where the driver stands (the driver's door, or the other side if
   * that one is blocked) and which way they face.
   */
  exitCar(): { x: number; y: number; z: number; heading: number } | null {
    const v = this.driving;
    if (!v) return null;
    v.driver = null;
    v.horn = false;
    v.stopping = false;
    this.driving = null;
    let spot = this.doorPoint(v, -1);
    if (this.#blocked(v, spot)) {
      const other = this.doorPoint(v, 1);
      if (!this.#blocked(v, other)) spot = other;
    }
    const ground = this.#physics.raycast({ x: spot.x, y: spot.y + 1.6, z: spot.z }, { x: 0, y: -1, z: 0 }, 4, GROUND);
    this.#audio?.play('car_door', { position: spot });
    return { x: spot.x, y: ground ? ground.point.y : spot.y, z: spot.z, heading: v.heading };
  }

  #blocked(v: Vehicle, p: THREE.Vector3): boolean {
    // Anything solid between the seat and the door point, at chest height.
    const seat = v.def.body.seats[0]!;
    const from = v.toWorld(seat.x, seat.y + 0.4, seat.z, new THREE.Vector3());
    const to = new THREE.Vector3(p.x, from.y, p.z);
    const dir = to.clone().sub(from);
    const len = dir.length();
    dir.divideScalar(len || 1);
    const hit = this.#physics.raycast(from, dir, len, interactionGroups(Layer.Character, Layer.Static | Layer.Terrain | Layer.Vehicle), v.sim.body);
    return hit !== null;
  }

  // --- simulation --------------------------------------------------------------------------

  fixedUpdate(dt: number): void {
    if (this.#pending.length) {
      for (let i = 0; i < this.#pending.length; ) {
        if (this.#tryPlace(this.#pending[i]!)) this.#pending.splice(i, 1);
        else i++;
      }
    }
    for (const v of this.vehicles) {
      if (v.driver === 'local') this.#readDriver(v);
      else Object.assign(v.input, NO_DRIVE);
      v.sim.step(v.input, dt, v.driver !== null);
      if (!v.driver && v.engineOn && (v.idle += dt) > 45) v.engineOn = false;
    }
  }

  #readDriver(v: Vehicle): void {
    if (v.stopping) {
      // Getting out: brake to a stop (in reverse the pedals swap, so press the other one).
      const reversing = v.sim.powertrain.gear === -1;
      v.input.throttle = reversing ? 1 : 0;
      v.input.brake = reversing ? 0 : 1;
      v.input.handbrake = false;
      v.horn = false;
      return;
    }
    const s = this.#scripted;
    if (s) {
      Object.assign(v.input, s.input);
      if (--s.frames <= 0) this.#scripted = null;
      return;
    }
    const input = this.#input;
    if (!input.gameplayEnabled) {
      Object.assign(v.input, NO_DRIVE);
      return;
    }
    v.input.throttle = input.axis('throttle');
    v.input.brake = input.axis('brake');
    v.input.steer = input.axis('steer');
    v.input.handbrake = input.down('handbrake');
    v.horn = input.down('horn');
    // Toggles take each press once even when a frame runs several fixed steps.
    const frame = this.#engine.frame;
    if (input.pressed('headlights') && this.#lightsFrame !== frame) {
      this.#lightsFrame = frame;
      v.lights = !v.lights;
    }
    if (input.pressed('siren') && this.#sirenFrame !== frame && v.def.role === 'police') {
      this.#sirenFrame = frame;
      v.siren = !v.siren;
    }
  }

  #isNight(): boolean {
    const h = this.#clock?.timeOfDay();
    return h !== undefined && (h < 6.5 || h > 19.5);
  }

  /** A hard knock: sound, and a little damage. */
  #impact(c1: number, c2: number, force: number): void {
    const v = this.#byCollider.get(c1) ?? this.#byCollider.get(c2);
    if (!v || this.#time - v.lastImpact < 0.18) return;
    v.lastImpact = this.#time;
    // Contact force events start at 25 g x mass; a wall at town speed is about 10x that.
    const strength = Math.min(1, force / (v.def.mass * 250));
    v.damage = Math.min(1, v.damage + strength * 0.08);
    this.#audio?.play('impact', { position: v.currPos, intensity: 0.25 + 0.75 * strength });
    if (strength > 0.55) this.#audio?.play('glass', { position: v.currPos, volume: strength });
  }

  // --- rendered frames -----------------------------------------------------------------------

  update(dt: number): void {
    this.#time += dt;
  }

  lateUpdate(dt: number, alpha: number): void {
    const cam = this.#camera.position;
    const glow = this.glow;
    glow.setView(this.#renderer?.domElement.height ?? 720, this.#camera.fov);
    glow.begin();
    for (const v of this.vehicles) {
      const root = v.visual.root;
      root.position.lerpVectors(v.prevPos, v.currPos, alpha);
      root.quaternion.slerpQuaternions(v.prevRot, v.currRot, alpha);
      const look = v.look;
      for (let i = 0; i < v.sim.wheels.length; i++) {
        const w = v.sim.wheels[i]!, pose = look.wheels[i] as WheelPose;
        const h = w.front ? v.def.front : v.def.rear;
        pose.steer = w.steer;
        pose.spin = w.spin;
        pose.lift = w.grounded ? w.compression - (w.length - h.bumpTravel) : -(w.length - h.bumpTravel);
      }
      look.engine = v.engineOn;
      look.headlights = v.engineOn && v.lights;
      look.brake = v.driver ? v.sim.brake : 0;
      look.siren = v.siren;
      look.accelX = v.accel.x;
      look.accelZ = v.accel.z;
      const dist = root.position.distanceTo(cam);
      v.visual.setDetail(dist > FAR ? 'far' : 'full');
      v.visual.update(dt, look, glow, cam);
    }
    glow.end();
    this.#sounds();
  }

  #sounds(): void {
    const audio = this.#audio;
    if (!audio) return;
    const cam = this.#camera.position;
    // Voices for the nearest running engines; the driven car always has one.
    const running = this.vehicles
      .filter((v) => v.engineOn && (v === this.driving || v.currPos.distanceTo(cam) < VOICE_RANGE))
      .sort((a, b) => (a === this.driving ? -1 : b === this.driving ? 1 : a.currPos.distanceTo(cam) - b.currPos.distanceTo(cam)))
      .slice(0, MAX_VOICES);
    for (const v of this.vehicles) {
      const voiced = running.includes(v);
      if (!voiced && v.voice) {
        v.voice.stop();
        v.voice = null;
      }
      if (voiced) {
        const e = v.def.engine;
        v.voice ??= audio.engine({ kind: e.sound, cylinders: e.cylinders, idleRpm: e.idleRpm, redline: e.redlineRpm, volume: e.volume });
        let slip = 0;
        for (const w of v.sim.wheels) slip = Math.max(slip, w.grounded ? w.slip : 0);
        v.voice.update({ position: v.visual.root.position, rpm: v.sim.powertrain.rpm, throttle: v.sim.throttle, speed: Math.abs(v.sim.speed), slip: Math.min(1, slip / 8) });
      }
      // Tyres: squeal with sliding, quietly at first.
      let slide = 0;
      for (const w of v.sim.wheels) if (w.grounded) slide = Math.max(slide, w.slip);
      const squeal = Math.min(1, Math.max(0, (slide - 2.2) / 6)) * Math.min(1, Math.abs(v.sim.speed) / 3 + (v.sim.throttle > 0.5 ? 1 : 0));
      if (squeal > 0.02 && v.currPos.distanceTo(cam) < 80) {
        v.squeal ??= audio.loop('tyre_squeal', { position: v.visual.root.position, volume: 0 });
        v.squeal.set({ position: v.visual.root.position, volume: squeal, pitch: 0.9 + 0.2 * squeal });
      } else if (v.squeal) {
        v.squeal.stop(0.25);
        v.squeal = null;
      }
      if (v.horn && !v.hornLoop) v.hornLoop = audio.loop('horn', { position: v.visual.root.position });
      else if (!v.horn && v.hornLoop) {
        v.hornLoop.stop(0.05);
        v.hornLoop = null;
      }
      v.hornLoop?.set({ position: v.visual.root.position });
      if (v.siren && !v.sirenLoop) v.sirenLoop = audio.loop('siren_wail', { position: v.visual.root.position });
      else if (!v.siren && v.sirenLoop) {
        v.sirenLoop.stop(0.3);
        v.sirenLoop = null;
      }
      v.sirenLoop?.set({ position: v.visual.root.position });
    }
  }

  // --- views for the HUD and the network ---------------------------------------------------

  snapshot(v: Vehicle, out?: VehicleSnapshot): VehicleSnapshot {
    const s = out ?? {
      netId: v.id, modelId: v.def.id, seat: 0, position: { x: 0, y: 0, z: 0 }, rotation: [0, 0, 0, 1], velocity: { x: 0, y: 0, z: 0 },
      steer: 0, throttle: 0, brake: 0, rpm: 0, redline: v.def.engine.redlineRpm, gear: 1, lights: false, siren: false, damage: 0, tuning: null,
    };
    s.netId = v.id;
    s.modelId = v.def.id;
    s.position.x = v.currPos.x; s.position.y = v.currPos.y; s.position.z = v.currPos.z;
    s.rotation[0] = v.currRot.x; s.rotation[1] = v.currRot.y; s.rotation[2] = v.currRot.z; s.rotation[3] = v.currRot.w;
    s.velocity.x = v.vel.x; s.velocity.y = v.vel.y; s.velocity.z = v.vel.z;
    s.steer = v.sim.steer;
    s.throttle = v.sim.throttle;
    s.brake = v.sim.brake;
    s.rpm = v.sim.powertrain.rpm;
    s.redline = v.def.engine.redlineRpm;
    s.gear = v.sim.powertrain.gear;
    s.lights = v.lights;
    s.siren = v.siren;
    s.damage = v.damage;
    return s;
  }

  dispose(): void {
    for (const v of [...this.vehicles]) this.despawn(v);
    this.glow.dispose();
  }
}

/** Records every car's state after the physics step. */
export class VehicleCapture implements System {
  readonly name = 'vehicles-capture';
  readonly phase = Phase.PostPhysics;
  constructor(readonly vehicles: VehicleSystem) {}
  fixedUpdate(dt: number): void {
    for (const v of this.vehicles.vehicles) v.capture(dt);
  }
}

export const VehiclesToken = token<VehicleSystem>('vehicles');

/** Every catalogue car once, for the test range's car park. */
export function showroomModels(): string[] {
  return Object.keys(VEHICLES).filter((id) => id !== 'halden_civica_starter' && id !== 'brisa_sereno_lx');
}
