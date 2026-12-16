/**
 * The local player: controls → movement model → physical body → animated Meshy body,
 * followed by the third-person camera.
 *
 * Fixed steps (60 Hz, before physics): read the controls relative to the camera, advance the
 * movement model, move the body. Rendered frames: interpolate between the last two fixed
 * positions and animate the body there, so motion is smooth at any display rate. On screen
 * the feet stand on the ground under the body's centre (the animator eases steps).
 *
 * The enter key by a car's door gets in (VehicleSystem then reads the driving controls); in a
 * car it brakes to a stop and gets out by the door, or the other one if that is blocked.
 * While driving, the body is hidden, its collider is off and the camera follows the car.
 *
 * Combat plugs in through `combat` (PlayerCombatLink): while a weapon is up the body faces the
 * aim and strafes, the arms hold the weapon, and the camera moves in over the shoulder. Health
 * and armor live here: damage() takes armor first; at zero health the body falls and stays down
 * until revive().
 *
 * Provides LocalPlayerApi: the HUD reads its snapshot, the online client sends it to the server
 * and applies the server's corrections through teleport().
 */
import * as THREE from 'three';
import type { BootOptions } from '../../boot';
import {
  AudioToken, WorldQueryToken,
  type AudioApi, type LocalPlayerApi, type PlayerSnapshot, type Vec3Like, type VehicleSnapshot, type WorldQueryApi,
} from '../../core/contracts';
import type { Context } from '../../core/context';
import { registerDebug } from '../../core/debug';
import { EngineToken, EventsToken, Phase, type Engine, type System } from '../../core/engine';
import type { EventBus } from '../../core/events';
import { InputToken, type Input } from '../../core/input';
import { interactionGroups, Layer, PhysicsToken, type PhysicsWorld } from '../../physics/physics';
import { SceneToken } from '../../render/renderer';
import { FIRST_SPAWNS } from '../../../shared/services/catalogSpawns';
import type { FootstepEvent } from '../character/animator';
import { DOWN_TIME } from '../character/down';
import type { HoldInput } from '../character/hold';
import type { CharacterLibrary } from '../character/library';
import { VehiclesToken, type Vehicle, type VehicleSystem } from '../vehicles/system';
import { CharacterAvatar } from './avatar';
import type { WeaponModels } from '../combat/weaponModels';
import { BODY } from './body';
import type { CameraTarget, ThirdPersonCamera, VehicleView } from './camera';
import { CharacterMotor } from './motor';
import { createMoveState, gaitOf, modeOf, type MoveIntent, type MoveState } from './movement';

const GROUND_FILTER = interactionGroups(Layer.Character, Layer.Static | Layer.Terrain | Layer.Vehicle);
const TAU = Math.PI * 2;
/** Getting out: the car brakes until it is slower than this (m/s), or for this long (s). */
const EXIT_SPEED = 1.2;
const EXIT_WAIT = 4;
const wrap = (a: number) => {
  a = (a + Math.PI) % TAU;
  return (a < 0 ? a + TAU : a) - Math.PI;
};

declare module '../../core/events' {
  interface GameEvents {
    /** The local player's health reached zero. */
    'player:died': { cause: string };
    /** The local player is back on their feet (respawn). */
    'player:revived': undefined;
    /** The local player was hurt: health points lost and where it came from, if known. */
    'player:hurt': { amount: number; from: Vec3Like | null };
  }
}

/**
 * What combat asks of the player's body each frame. The combat system owns one and updates it
 * after the camera; the player reads it on the next step and frame.
 */
export interface PlayerCombatLink {
  /** Heading to face while a weapon is up (the body strafes), or null. */
  face: number | null;
  /**
   * Upper-body hold layer, or null with empty hands. `yaw` is overwritten each frame from
   * `aimHeading` and the body's facing as drawn.
   */
  hold: HoldInput | null;
  /** World heading and pitch of the aim (rad). */
  aimHeading: number;
  /** Weapon model shown in the hands. */
  weaponId: string | null;
  /** Aiming down the sights (snapshot, camera). */
  aiming: boolean;
  /** Camera: aim blend 0..1, zoom in degrees, telescopic sight. */
  aim: number;
  aimZoom: number;
  scope: boolean;
  /** A punch in progress, 0..1 through it, or null. */
  punch: number | null;
}

export interface PlayerOptions {
  /** Character model id (catalog.ts). */
  modelId: string;
  /** Spawn point (feet) and facing; y is a hint, the player settles onto the ground. */
  spawn: { x: number; z: number; yHint: number; heading: number };
}

/** Spawn from `?spawn=x,z[,heading]`, else the first story spawn (Plaza de los Santos). */
export function spawnFromParams(params: URLSearchParams): PlayerOptions['spawn'] {
  const raw = params.get('spawn');
  if (raw) {
    const [x, z, h] = raw.split(',').map(Number);
    if (Number.isFinite(x) && Number.isFinite(z)) return { x: x!, z: z!, yHint: 60, heading: Number.isFinite(h) ? h! : 0 };
  }
  const s = FIRST_SPAWNS[0]!;
  return { x: s.position[0], z: s.position[1], yHint: s.yHint, heading: s.heading };
}

const _fwd = new THREE.Vector3();

export class PlayerSystem implements System, LocalPlayerApi {
  readonly name = 'player';
  readonly phase = Phase.PreSimulation;

  readonly move: MoveState;
  avatar!: CharacterAvatar;
  motor: CharacterMotor | null = null;

  #engine!: Engine;
  #input!: Input;
  #physics!: PhysicsWorld;
  #world: WorldQueryApi | null = null;
  #audio: AudioApi | null = null;
  #vehicles: VehicleSystem | null = null;
  #scene!: THREE.Scene;
  /** The car the player is driving. */
  #car: Vehicle | null = null;
  #stopTime = 0;
  #enterFrame = -1;
  #enterRequest = false;
  #carSnapshot: VehicleSnapshot | undefined;
  readonly #carView: VehicleView = { length: 4.5, height: 1.5, lookBehind: false, body: null };
  readonly #prev = new THREE.Vector3();
  readonly #curr = new THREE.Vector3();
  readonly #render = new THREE.Vector3();
  #prevHeading = 0;
  #crouch = 0;
  #health = 100;
  #armor = 0;
  /** Seconds since the player went down; negative while alive. */
  #downTime = -1;
  #downSupine = true;
  #events: EventBus | null = null;
  /** Set by the combat system. */
  combat: PlayerCombatLink | null = null;
  /** Weapon models for the player's hands (set before init). */
  weapons: WeaponModels | undefined;
  /** Waiting for the world's colliders under the spawn before physics takes over. */
  #settling = true;
  #settleTime = 0;
  #pendingSpawn: { x: number; y: number | null; z: number; heading: number } | null = null;
  #jumpFrame = -1;
  #crouchFrame = -1;
  readonly #intent: MoveIntent = { x: 0, z: 0, sprint: false, walk: false, jump: false, crouchToggle: false };
  readonly #snapshot: PlayerSnapshot = {
    position: { x: 0, y: 0, z: 0 }, heading: 0, velocity: { x: 0, y: 0, z: 0 }, mode: 'onfoot', gait: 0,
    crouched: false, aiming: false, weapon: null, health: 100, armor: 0, vehicle: null,
  };

  constructor(
    readonly library: CharacterLibrary,
    readonly camera: ThirdPersonCamera,
    readonly opts: PlayerOptions,
  ) {
    this.move = createMoveState(opts.spawn.heading);
    this.#pendingSpawn = { x: opts.spawn.x, y: null, z: opts.spawn.z, heading: opts.spawn.heading };
    // Until the player is placed, the camera (and world streaming around it) look at the spawn.
    this.#prev.set(opts.spawn.x, opts.spawn.yHint, opts.spawn.z);
    this.#curr.copy(this.#prev);
    this.#render.copy(this.#prev);
  }

  init(ctx: Context): void {
    this.#engine = ctx.get(EngineToken);
    this.#input = ctx.get(InputToken);
    this.#physics = ctx.get(PhysicsToken);
    this.#world = ctx.tryGet(WorldQueryToken) ?? null;
    this.#audio = ctx.tryGet(AudioToken) ?? null;
    this.#vehicles = ctx.tryGet(VehiclesToken) ?? null;
    this.#scene = ctx.get(SceneToken);
    this.#events = ctx.get(EventsToken);

    this.avatar = new CharacterAvatar(this.library, this.opts.modelId, {
      ground: (x, z, yHint) => this.groundAt(x, z, yHint),
      onFootstep: (e) => this.#footstep(e),
      weapons: this.weapons,
    });
    this.avatar.setVisible(false);
    this.#scene.add(this.avatar.root);
    const s = this.opts.spawn;
    this.motor = new CharacterMotor(this.#physics, { x: s.x, y: s.yHint, z: s.z }, this.move);
    this.camera.snapBehind(s.heading);
    this.#syncCameraTarget();

    registerDebug('player', () => {
      const p = this.snapshot();
      return { ...p, position: { ...p.position }, velocity: { ...p.velocity }, grounded: this.move.grounded, settling: this.#settling, model: this.opts.modelId, loaded: this.avatar.loaded };
    });
    registerDebug('teleport', (x: number, y: number, z: number, heading?: number) => {
      this.teleport({ x, y, z }, heading);
      return true;
    });
    registerDebug('respawn', (x: number, z: number, heading?: number) => {
      this.#abandonCar();
      this.#beginSpawn(x, z, heading ?? this.move.heading);
      return true;
    });
    /** Drive the player from tests: intent in world space for `frames` fixed steps. */
    registerDebug('playerIntent', (x: number, z: number, sprint = false, frames = 60, jump = false, crouch = false) => {
      this.#scripted = { x, z, sprint, frames, jump, crouch };
      return true;
    });
    /** Press the enter key from tests: get in the nearest car, or out of this one. */
    registerDebug('enterVehicle', () => {
      this.#enterRequest = true;
      return true;
    });
  }

  /** The car the player drives, if any. */
  get vehicle(): Vehicle | null {
    return this.#car;
  }

  #scripted: { x: number; z: number; sprint: boolean; frames: number; jump: boolean; crouch: boolean } | null = null;

  /** Walkable height under (x, z), searching down from yHint. */
  groundAt(x: number, z: number, yHint: number): number | null {
    const hit = this.#physics.raycast({ x, y: yHint + 0.6, z }, { x: 0, y: -1, z: 0 }, 3, GROUND_FILTER, this.motor?.body.body);
    if (hit) return hit.point.y;
    return null;
  }

  // --- fixed step ------------------------------------------------------------------------

  fixedUpdate(dt: number): void {
    const motor = this.motor;
    if (!motor) return;
    if (this.#settling) {
      this.#settle(dt);
      return;
    }
    const enter = this.#enterPressed() && this.alive;
    if (this.#car) {
      this.#ride(enter, dt);
      return;
    }
    if (enter && this.#tryEnter()) return;
    const s = this.move;
    this.#readIntent();
    const feet = motor.body.feet;
    const water = this.#world?.waterLevel(feet.x, feet.z) ?? null;
    this.#prev.copy(this.#curr);
    this.#prevHeading = s.heading;
    motor.step(this.#intent, water, dt);
    this.#curr.set(feet.x, motor.body.grounded && !s.swimming ? this.#feetOnGround(feet) : feet.y, feet.z);
    // Fell out of the world (no collider below): put the player back on the ground.
    if (feet.y < -200) this.#respawnHere();
  }

  /**
   * Where the feet stand on screen: the ground under the body's centre, which on a slope is
   * a little below the flat-bottomed body (it rests on its uphill rim). Over an edge, with
   * the ground far below the centre, the body's own height.
   */
  #feetOnGround(feet: Vec3Like): number {
    const hit = this.#physics.raycast({ x: feet.x, y: feet.y + 0.3, z: feet.z }, { x: 0, y: -1, z: 0 }, 0.3 + BODY.snapDown, GROUND_FILTER, this.motor?.body.body);
    return hit && hit.normal.y > 0.6 ? Math.min(feet.y, hit.point.y) : feet.y;
  }

  #readIntent(): void {
    const intent = this.#intent;
    const input = this.#input;
    const frame = this.#engine.frame;
    const scripted = this.#scripted;
    if (scripted) {
      intent.x = scripted.x;
      intent.z = scripted.z;
      intent.sprint = scripted.sprint;
      intent.walk = false;
      // Jump and crouch toggle fire on the first scripted step only.
      intent.jump = scripted.jump;
      intent.crouchToggle = scripted.crouch;
      scripted.jump = scripted.crouch = false;
      if (--scripted.frames <= 0) this.#scripted = null;
      intent.face = this.alive ? (this.combat?.face ?? null) : null;
      if (!this.alive) intent.x = intent.z = 0;
      return;
    }
    if (this.camera.overridden || !input.gameplayEnabled || !this.alive) {
      intent.x = intent.z = 0;
      intent.sprint = intent.walk = intent.jump = intent.crouchToggle = false;
      intent.face = null;
      return;
    }
    intent.face = this.combat?.face ?? null;
    const mx = input.axis('moveX'), my = input.axis('moveY');
    // Camera-relative: forward is where the camera looks.
    const yaw = this.camera.yaw;
    const fx = Math.sin(yaw), fz = -Math.cos(yaw);
    const rx = Math.cos(yaw), rz = Math.sin(yaw);
    let x = fx * my + rx * mx, z = fz * my + rz * mx;
    const len = Math.hypot(x, z);
    if (len > 1) {
      x /= len;
      z /= len;
    }
    intent.x = x;
    intent.z = z;
    intent.sprint = input.down('sprint');
    intent.walk = input.down('walk');
    // Edges are latched for the whole frame: take each press once even if the frame runs
    // several fixed steps.
    intent.jump = input.pressed('jump') && this.#jumpFrame !== frame;
    if (intent.jump) this.#jumpFrame = frame;
    intent.crouchToggle = input.pressed('crouch') && this.#crouchFrame !== frame;
    if (intent.crouchToggle) this.#crouchFrame = frame;
  }

  // --- vehicles --------------------------------------------------------------------------

  /** The enter key, taken once per frame however many fixed steps the frame runs. */
  #enterPressed(): boolean {
    const input = this.#input, frame = this.#engine.frame;
    let pressed = this.#enterRequest;
    this.#enterRequest = false;
    if (!pressed && this.#enterFrame !== frame && input.gameplayEnabled && !this.camera.overridden) pressed = input.pressed('enterVehicle');
    if (pressed) this.#enterFrame = frame;
    return pressed;
  }

  /** Get in the car whose door is within reach, if there is one. */
  #tryEnter(): boolean {
    const vehicles = this.#vehicles;
    if (!vehicles || this.#health <= 0 || this.move.swimming) return false;
    const f = this.motor!.body.feet;
    const v = vehicles.nearestDoor(f.x, f.y, f.z);
    if (!v) return false;
    vehicles.enter(v);
    this.#car = v;
    this.#stopTime = 0;
    this.#scripted = null;
    const s = this.move;
    s.vx = s.vy = s.vz = 0;
    s.speed = 0;
    s.crouched = false;
    this.motor!.body.setEnabled(false);
    this.avatar.setVisible(false);
    this.#prev.copy(v.currPos);
    this.#curr.copy(v.currPos);
    return true;
  }

  /** A fixed step at the wheel: the car drives itself from the controls (VehicleSystem). */
  #ride(enter: boolean, dt: number): void {
    const v = this.#car!;
    const vehicles = this.#vehicles!;
    if (vehicles.driving !== v) {
      // The car was taken away (despawned): stand where it was.
      this.#car = null;
      this.#standAt({ x: v.currPos.x, y: v.currPos.y, z: v.currPos.z, heading: v.heading });
      return;
    }
    if (enter) v.stopping = true;
    if (v.stopping) {
      this.#stopTime += dt;
      if (Math.abs(v.sim.speed) < EXIT_SPEED || this.#stopTime > EXIT_WAIT) {
        const spot = vehicles.exitCar();
        this.#car = null;
        if (spot) this.#standAt(spot);
        return;
      }
    }
    // The player's position follows the car (world streaming, the network, the map).
    this.#prev.copy(this.#curr);
    this.#curr.copy(v.currPos);
    if (v.currPos.y < -200) {
      // Fell out of the world: leave the car behind and put the player back on the ground.
      const { x, z } = v.currPos, heading = v.heading;
      this.#abandonCar();
      vehicles.despawn(v);
      this.#pendingSpawn = { x, y: null, z, heading };
      this.#settling = true;
      this.#settleTime = 0;
    }
  }

  /** On foot again at a point beside the car; the camera slides across rather than snapping. */
  #standAt(p: { x: number; y: number; z: number; heading: number }): void {
    this.motor!.body.setEnabled(true);
    this.#place(p.x, p.y + 0.02, p.z, p.heading, false);
  }

  /** Out of the car at once, without placing the body (teleports and respawns place it). */
  #abandonCar(): void {
    if (!this.#car) return;
    this.#vehicles?.exitCar();
    this.#car = null;
    this.motor?.body.setEnabled(true);
  }

  /**
   * Appear at (x, z) once the world there has streamed in. Until then the player's reported
   * position and the camera are already there, so streaming and the view follow.
   */
  #beginSpawn(x: number, z: number, heading: number): void {
    this.#pendingSpawn = { x, y: null, z, heading };
    this.#settling = true;
    this.#settleTime = 0;
    const y = (this.#world?.groundHeight(x, z) ?? this.#curr.y) + 1.2;
    this.#prev.set(x, y, z);
    this.#curr.copy(this.#prev);
    this.#render.copy(this.#prev);
    this.avatar.setVisible(false);
    this.camera.snapBehind(heading);
  }

  /** Hold the player above the spawn until the world under it has colliders, then drop in. */
  #settle(dt: number): void {
    const p = this.#pendingSpawn;
    if (!p) {
      this.#settling = false;
      return;
    }
    this.#settleTime += dt;
    const world = this.#world;
    const ready = !world?.isReady || world.isReady(p.x, p.z, 24) || this.#settleTime > 20;
    if (!ready) return;
    let y = p.y;
    if (y === null) {
      const top = (world?.groundHeight(p.x, p.z) ?? 0) + 60;
      y = this.#rayDown(p.x, p.z, top) ?? world?.surfaceBelow(p.x, top, p.z) ?? world?.groundHeight(p.x, p.z) ?? 0;
    }
    this.#place(p.x, y + 0.02, p.z, p.heading);
    this.#pendingSpawn = null;
    this.#settling = false;
  }

  #rayDown(x: number, z: number, top: number): number | null {
    const hit = this.#physics.raycast({ x, y: top, z }, { x: 0, y: -1, z: 0 }, 400, GROUND_FILTER, this.motor?.body.body);
    return hit ? hit.point.y : null;
  }

  #place(x: number, y: number, z: number, heading: number, snapCamera = true): void {
    this.motor!.place({ x, y, z }, heading);
    this.#prev.set(x, y, z);
    this.#curr.set(x, y, z);
    this.#render.set(x, y, z);
    this.#prevHeading = heading;
    this.avatar.reset({ x, y, z }, heading);
    this.avatar.setVisible(true);
    if (snapCamera) this.camera.snapBehind(heading);
  }

  #respawnHere(): void {
    const f = this.motor!.body.feet;
    this.#pendingSpawn = { x: f.x, y: null, z: f.z, heading: this.move.heading };
    this.#settling = true;
    this.#settleTime = 0;
  }

  // --- rendered frame -------------------------------------------------------------------------

  lateUpdate(dt: number, alpha: number): void {
    if (!this.motor) return;
    if (this.#car) {
      this.#followCar(this.#car);
      return;
    }
    const s = this.move;
    const r = this.#render.lerpVectors(this.#prev, this.#curr, this.#settling ? 1 : alpha);
    this.#crouch += ((s.crouched ? 1 : 0) - this.#crouch) * (1 - Math.exp(-10 * dt));
    const heading = this.#prevHeading + wrap(s.heading - this.#prevHeading) * alpha;
    const look = this.camera.overridden ? { yaw: 0, pitch: 0 } : { yaw: wrap(this.camera.yaw - heading), pitch: this.camera.pitch * 0.6 };
    if (this.#downTime >= 0) this.#downTime += dt;
    const combat = this.alive ? this.combat : null;
    const hold = combat?.hold ?? null;
    if (hold) hold.yaw = wrap(combat!.aimHeading - heading);
    if (!this.#settling) {
      this.avatar.update(dt, {
        position: r,
        heading,
        velocity: { x: s.vx, y: s.vy, z: s.vz },
        grounded: s.grounded,
        swimming: s.swimming,
        crouch: this.#crouch,
        // The head turns toward the camera's view only within a natural range.
        lookYaw: Math.abs(look.yaw) < 1.9 ? look.yaw : 0,
        lookPitch: look.pitch,
        hold,
        punch: combat?.punch ?? null,
        weapon: combat?.weaponId ?? null,
        down: this.#downTime >= 0 ? { time: this.#downTime, supine: this.#downSupine } : null,
      });
      // Through a telescopic sight the camera sits at the eye: the body would fill the view.
      this.avatar.setVisible(!(combat?.scope && combat.aim > 0.8));
    }
    this.#syncCameraTarget();
  }

  /**
   * The camera follows the car as drawn this frame (VehicleSystem, registered before this
   * system in the same phase, has already placed it).
   */
  #followCar(v: Vehicle): void {
    const root = v.visual.root;
    this.#render.copy(root.position);
    const t = this.#cameraTarget();
    t.position.copy(root.position);
    t.rootY = root.position.y;
    _fwd.set(0, 0, -1).applyQuaternion(root.quaternion);
    t.heading = Math.atan2(_fwd.x, -_fwd.z);
    t.speed = Math.abs(v.sim.speed);
    t.crouch = 0;
    t.swimming = false;
    t.water = this.#world?.waterLevel(root.position.x, root.position.z) ?? null;
    t.height = 1.8;
    const view = this.#carView;
    view.length = v.def.body.length;
    view.height = v.def.body.height;
    view.lookBehind = this.#input.gameplayEnabled && this.#input.down('lookBehind');
    view.body = v.sim.body;
    t.vehicle = view;
    this.camera.target = t;
  }

  #cameraTarget(): CameraTarget {
    return this.camera.target ?? {
      position: new THREE.Vector3(), rootY: 0, heading: 0, speed: 0, crouch: 0, swimming: false, water: null, height: 1.8, vehicle: null,
    };
  }

  #syncCameraTarget(): void {
    const t = this.#cameraTarget();
    t.position.copy(this.#render);
    t.rootY = this.avatar?.rootY(this.#render.y) ?? this.#render.y;
    t.heading = this.move.heading;
    t.speed = this.move.speed;
    t.crouch = this.#crouch;
    t.swimming = this.move.swimming;
    t.water = this.#world?.waterLevel(this.#render.x, this.#render.z) ?? null;
    t.height = this.avatar?.height ?? 1.8;
    t.vehicle = null;
    const combat = this.alive ? this.combat : null;
    t.aim = combat?.aim ?? 0;
    t.aimZoom = combat?.aimZoom ?? 0;
    t.scope = combat?.scope ?? false;
    t.down = this.#downTime < 0 ? 0 : Math.min(1, this.#downTime / DOWN_TIME);
    this.camera.target = t;
  }

  #footstep(e: FootstepEvent): void {
    const audio = this.#audio;
    if (!audio) return;
    const surface = this.move.swimming ? 'water' : (this.#world?.surfaceType?.(e.position.x, e.position.z) ?? 'concrete');
    audio.play(e.kind === 'land' ? 'land' : 'footstep', { position: e.position, surface, intensity: e.intensity });
  }

  // --- LocalPlayerApi -----------------------------------------------------------------------

  snapshot(): PlayerSnapshot {
    const s = this.move;
    const p = this.#snapshot;
    const car = this.#car;
    if (car && this.#vehicles) {
      p.position.x = car.currPos.x;
      p.position.y = car.currPos.y;
      p.position.z = car.currPos.z;
      p.heading = car.heading;
      p.velocity.x = car.vel.x;
      p.velocity.y = car.vel.y;
      p.velocity.z = car.vel.z;
      p.mode = this.#health <= 0 ? 'dead' : 'vehicle';
      p.gait = 0;
      p.crouched = false;
      p.aiming = false;
      p.weapon = null;
      p.health = this.#health;
      p.armor = this.#armor;
      p.vehicle = this.#carSnapshot = this.#vehicles.snapshot(car, this.#carSnapshot);
      return p;
    }
    p.vehicle = null;
    // Waiting to appear somewhere: report that place, so the world streams around it.
    const f = this.#settling && this.#pendingSpawn ? this.#curr : (this.motor?.body.feet ?? this.#curr);
    p.position.x = f.x;
    p.position.y = f.y;
    p.position.z = f.z;
    p.heading = s.heading;
    p.velocity.x = s.vx;
    p.velocity.y = s.grounded ? 0 : s.vy;
    p.velocity.z = s.vz;
    p.mode = this.#health <= 0 ? 'dead' : modeOf(s);
    p.gait = gaitOf(s.speed);
    p.crouched = s.crouched;
    p.health = this.#health;
    p.armor = this.#armor;
    const combat = this.alive ? this.combat : null;
    p.aiming = combat?.aiming ?? false;
    p.weapon = combat?.weaponId ?? null;
    return p;
  }

  teleport(position: Vec3Like, heading?: number): void {
    const car = this.#car;
    if (car) {
      // Corrections and teleports while driving move the car.
      car.place({ x: position.x, y: position.y, z: position.z, heading: heading ?? car.heading });
      this.#prev.copy(car.currPos);
      this.#curr.copy(car.currPos);
      return;
    }
    if (!this.motor) {
      this.#pendingSpawn = { x: position.x, y: position.y, z: position.z, heading: heading ?? this.move.heading };
      return;
    }
    this.#place(position.x, position.y, position.z, heading ?? this.move.heading);
    this.#settling = false;
    this.#pendingSpawn = null;
  }

  setHealth(health: number, armor?: number): void {
    const was = this.#health;
    this.#health = Math.max(0, Math.min(100, health));
    if (armor !== undefined) this.#armor = Math.max(0, Math.min(100, armor));
    if (was > 0 && this.#health <= 0) this.#goDown(null, 'server');
    else if (was <= 0 && this.#health > 0) this.#getUp();
  }

  // --- health --------------------------------------------------------------------------------

  get alive(): boolean {
    return this.#health > 0;
  }

  get health(): number {
    return this.#health;
  }

  get armor(): number {
    return this.#armor;
  }

  /** Seconds since the player went down, or -1 while alive. */
  get downTime(): number {
    return this.#downTime;
  }

  /**
   * Hurt the player: armor absorbs first, the rest comes off health. `from` is where it came
   * from (the attacker), for the fall direction and the HUD's damage indicator. Returns true
   * if this killed the player.
   */
  damage(amount: number, from: Vec3Like | null = null, cause = 'shot'): boolean {
    if (!this.alive || amount <= 0) return false;
    const absorbed = Math.min(this.#armor, amount);
    this.#armor -= absorbed;
    this.#health = Math.max(0, this.#health - (amount - absorbed));
    this.#events?.emit('player:hurt', { amount, from });
    if (this.#health > 0) return false;
    this.#goDown(from, cause);
    return true;
  }

  /** Add armor (pickups, shops), up to 100. */
  addArmor(points: number): void {
    this.#armor = Math.max(0, Math.min(100, this.#armor + points));
  }

  /** Heal up to 100. */
  heal(points: number): void {
    if (this.alive) this.#health = Math.min(100, this.#health + points);
  }

  #goDown(from: Vec3Like | null, cause: string): void {
    this.#downTime = 0;
    // Shot from the front: fall backward. From behind: fall forward.
    if (from) {
      const f = this.motor?.body.feet ?? this.#curr;
      const h = this.move.heading;
      this.#downSupine = (from.x - f.x) * Math.sin(h) + (from.z - f.z) * -Math.cos(h) >= 0;
    } else this.#downSupine = true;
    this.#scripted = null;
    if (this.#car) this.#car.stopping = true;
    this.#events?.emit('player:died', { cause });
  }

  #getUp(): void {
    this.#downTime = -1;
    this.#events?.emit('player:revived');
  }

  /**
   * Back on their feet with full health: where they fell, or at `spot` (a hospital), settling
   * onto the ground there once the world has streamed in.
   */
  revive(spot?: { x: number; z: number; heading: number }): void {
    this.#health = 100;
    this.#armor = 0;
    if (spot) {
      this.#abandonCar();
      this.#beginSpawn(spot.x, spot.z, spot.heading);
    }
    this.#getUp();
  }

  dispose(): void {
    this.motor?.dispose();
    this.motor = null;
    this.avatar?.dispose();
  }
}

/** Player options for this boot: model from `?character=<id>`, spawn from `?spawn=`. */
export function playerOptions(boot: BootOptions): PlayerOptions {
  return { modelId: boot.params.get('character') ?? 'protag-m', spawn: spawnFromParams(boot.params) };
}
