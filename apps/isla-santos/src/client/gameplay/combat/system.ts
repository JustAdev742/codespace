/**
 * On-foot combat: the local player's weapons, and the shot resolver every shooter shares.
 *
 * Runs after the camera each frame (the shot goes where the crosshair is on the frame it is
 * fired):
 * 1. reads the controls (aim, fire, reload, switch) and steps the Loadout;
 * 2. keeps the stance: weapon up while aiming or shooting, lowered to the ready a moment after;
 * 3. fires: a ray from the camera through the crosshair (with the weapon's spread) finds what
 *    the player is aiming at, then the bullet flies from the muzzle to that point, so cover
 *    between the gun and the target stops it even when the camera can see past;
 * 4. applies damage with the same rules as the online server (shared/content/weapons.ts);
 * 5. feeds the player's body (PlayerCombatLink: facing, hold pose, punch), the camera (kick)
 *    and the HUD (crosshair, ammo, hit and damage marks);
 * 6. handles going down and coming back: a few seconds on the ground, then the nearest clinic.
 *
 * NPC shooters call `fire()` with their own muzzle and aim.
 */
import { h } from 'preact';
import * as THREE from 'three';
import {
  AudioToken, UiToken, WorldQueryToken,
  type AudioApi, type Surface, type Vec3Like, type WorldQueryApi,
} from '../../core/contracts';
import type { Context } from '../../core/context';
import { touchFirstDevice } from '../../core/device';
import { registerDebug } from '../../core/debug';
import { EventsToken, Phase, type System } from '../../core/engine';
import type { EventBus } from '../../core/events';
import { InputToken, type Input } from '../../core/input';
import { interactionGroups, Layer, PhysicsToken, type PhysicsWorld, type RAPIER } from '../../physics/physics';
import { CameraToken, RendererToken, SceneToken } from '../../render/renderer';
import { firearms, hitDamage, weaponDef, type WeaponDef } from '../../../shared/content/weapons';
import type { HoldInput } from '../character/hold';
import type { ThirdPersonCamera } from '../player/camera';
import { headingOf } from '../player/movement';
import type { PlayerCombatLink, PlayerSystem } from '../player/player';
import { bloomAfterShot, bloomRecover, pelletDirs, Rng, sampleCone, spreadOf } from './ballistics';
import { CombatFx, type ImpactKind } from './fx';
import type { HitPart } from './hitboxes';
import { CombatHud } from './hud';
import { CombatHudState } from './hudState';
import { FISTS, Loadout, type LoadoutEvent } from './loadout';
import { CombatTargets, type CombatTarget } from './targets';
import type { WeaponModels } from './weaponModels';

export interface ShotEvent {
  /** 'player' or the shooter's target id. */
  source: string;
  weapon: string;
  /** Muzzle position and bullet direction. */
  origin: Vec3Like;
  dir: Vec3Like;
  /** Where it landed, if it hit anything within range. */
  hit: Vec3Like | null;
  /** Target id when a target was hit. */
  target: string | null;
  headshot: boolean;
  killed: boolean;
}

declare module '../../core/events' {
  interface GameEvents {
    /** A firearm was fired (one event per trigger pull; pellets are not listed separately). */
    'combat:shot': ShotEvent;
    /** A target was killed. */
    'combat:kill': { source: string; target: string; weapon: string; headshot: boolean };
  }
}

/** Rays for bullets: the static world, terrain, vehicles and loose objects. */
const SHOT_FILTER = interactionGroups(Layer.Projectile, Layer.Static | Layer.Terrain | Layer.Vehicle | Layer.Debris);
const TAU = Math.PI * 2;
const wrap = (a: number) => {
  a = (a + Math.PI) % TAU;
  return (a < 0 ? a + TAU : a) - Math.PI;
};
const damp = (a: number, b: number, rate: number, dt: number) => b + (a - b) * Math.exp(-rate * dt);
const approach = (v: number, target: number, step: number) => (v < target ? Math.min(target, v + step) : Math.max(target, v - step));

/** Seconds the weapon stays up after the last shot or aim. */
const STANCE_HOLD = 1.1;
/** A punch from start to finish, and when it lands (s). */
const PUNCH_TIME = 0.46;
const PUNCH_LANDS = 0.15;
/** Seconds on the ground before the respawn. */
const DOWN_SECONDS = 6;
/** Health comes back to this while out of trouble, after this long without being hurt. */
const REGEN_TO = 50;
const REGEN_DELAY = 8;
const REGEN_RATE = 3;

interface Trace {
  t: number;
  point: THREE.Vector3;
  normal: THREE.Vector3;
  target: CombatTarget | null;
  part: HitPart;
  collider: RAPIER.Collider | null;
}

/** One bullet (or pellet) to resolve. */
export interface Shot {
  def: WeaponDef;
  /** Muzzle position and unit direction. */
  origin: THREE.Vector3;
  dir: THREE.Vector3;
  maxDist: number;
  /** 'player' or the shooter's target id. */
  source: string;
  /** The shooter's own target, which the bullet passes through. */
  ignore: CombatTarget | null;
  /** Fraction of the weapon's damage this bullet carries (1 / pellets for a shotgun). */
  share: number;
  tracer: boolean;
  /** Play the impact sound (one per trigger pull is enough for pellets). */
  sound: boolean;
}

export interface ShotResult {
  hit: boolean;
  point: THREE.Vector3;
  target: CombatTarget | null;
  headshot: boolean;
  killed: boolean;
}

export interface CombatOptions {
  /** Where the player comes back after going down, given where they fell. */
  respawn?: (x: number, z: number) => { x: number; z: number; heading: number; name?: string };
  /** Weapons in hand at the start: 'all' or a list of ids (with ammunition). */
  arsenal?: 'all' | readonly string[];
}

const _camPos = new THREE.Vector3(), _camDir = new THREE.Vector3(), _chest = new THREE.Vector3(), _muzzle = new THREE.Vector3();
const _base = new THREE.Vector3(), _o = new THREE.Vector3(), _aim = new THREE.Vector3(), _md = new THREE.Vector3();
const _v = new THREE.Vector3(), _n = new THREE.Vector3(), _from = new THREE.Vector3(), _end = new THREE.Vector3();
const _pellets: THREE.Vector3[] = [];

export class CombatSystem implements System {
  readonly name = 'combat';
  /** After the camera: shots use this frame's view. */
  readonly phase = Phase.Camera + 50;

  readonly loadout = new Loadout();
  readonly targets = new CombatTargets();
  readonly fx = new CombatFx();
  readonly hud = new CombatHudState();
  /** What the player's body does for combat; PlayerSystem reads it. */
  readonly link: PlayerCombatLink = {
    face: null, hold: null, aimHeading: 0, weaponId: null, aiming: false, aim: 0, aimZoom: 0, scope: false, punch: null,
  };
  /** The player as something NPC shots can hit. */
  readonly playerTarget: CombatTarget;

  #input!: Input;
  #physics!: PhysicsWorld;
  #cam!: THREE.PerspectiveCamera;
  #renderer: THREE.WebGLRenderer | null = null;
  #audio: AudioApi | null = null;
  #world: WorldQueryApi | null = null;
  #events!: EventBus;
  readonly #rng = new Rng(0xc0ffee);
  readonly #loadoutEvents: LoadoutEvent[] = [];
  readonly #hold: HoldInput = { style: 'pistol', weight: 0, raise: 0, yaw: 0, pitch: 0, kick: 0, support: null, supportGrip: 'wrap', stock: null };
  readonly #trace: Trace = { t: 0, point: new THREE.Vector3(), normal: new THREE.Vector3(), target: null, part: 'torso', collider: null };
  readonly #trace2: Trace = { t: 0, point: new THREE.Vector3(), normal: new THREE.Vector3(), target: null, part: 'torso', collider: null };
  readonly #result: ShotResult = { hit: false, point: new THREE.Vector3(), target: null, headshot: false, killed: false };
  readonly #shot: Shot;

  /** Aim blend 0..1 (camera and spread), weapon raise 0..1, hold layer weight 0..1. */
  #aim = 0;
  #raise = 0;
  #weight = 0;
  #kick = 0;
  #bloom = 0;
  #stance = 0;
  #aimPitch = 0;
  #punch = -1;
  #punchLanded = false;
  #punchDef: WeaponDef = FISTS;
  #lastFirearm: string | null = null;
  #sinceHurt = 100;
  #downFor = 0;
  #pain = 0;
  #shotCount = 0;
  /** Test input: aim held until released, the trigger held for a number of frames. */
  readonly #script = { aim: false, fire: 0, reload: false };
  /** The raise the body was drawn with this frame (the pose follows the link a frame later). */
  #shownRaise = 0;
  /** What the crosshair is on this frame: a target (and which part), or the world. */
  readonly #under = { target: null as CombatTarget | null, part: 'torso' as HitPart, distance: Infinity, point: new THREE.Vector3() };
  /** Counters for tests and the debug overlay. */
  readonly stats = { shots: 0, hits: 0, headshots: 0, kills: 0, worldHits: 0, punches: 0 };
  #lastShot: ShotEvent | null = null;
  #weaponHudKey = '';

  constructor(
    readonly player: PlayerSystem,
    readonly camera: ThirdPersonCamera,
    readonly models: WeaponModels,
    readonly opts: CombatOptions = {},
  ) {
    this.#shot = { def: FISTS, origin: new THREE.Vector3(), dir: new THREE.Vector3(), maxDist: 0, source: 'player', ignore: null, share: 1, tracer: false, sound: true };
    const p = this.player;
    this.playerTarget = {
      id: 'player',
      material: 'flesh',
      get alive() {
        return p.alive && !p.vehicle;
      },
      raycast: (o, d, max) => p.avatar.raycast(o, d, max),
      damage: (info) => ({ killed: p.damage(info.amount, info.from, 'shot') }),
      center: (out) => {
        const s = p.snapshot().position;
        return out.set(s.x, s.y + 1.0, s.z);
      },
    };
    this.targets.add(this.playerTarget);
    p.combat = this.link;
  }

  init(ctx: Context): void {
    this.#input = ctx.get(InputToken);
    this.#physics = ctx.get(PhysicsToken);
    this.#cam = ctx.get(CameraToken);
    this.#renderer = ctx.tryGet(RendererToken) ?? null;
    this.#audio = ctx.tryGet(AudioToken) ?? null;
    this.#world = ctx.tryGet(WorldQueryToken) ?? null;
    this.#events = ctx.get(EventsToken);
    ctx.get(SceneToken).add(this.fx.root);
    ctx.tryGet(UiToken)?.registerHudWidget('combat', () => h(CombatHud, { s: this.hud }));

    const arsenal = this.opts.arsenal;
    if (arsenal === 'all') this.giveAll();
    else if (arsenal) for (const id of arsenal) this.give(id);

    this.#events.on('player:hurt', ({ from }) => {
      this.#sinceHurt = 0;
      this.#pain = 1;
      if (from) {
        const s = this.player.snapshot().position;
        this.hud.markHurt(wrap(headingOf(from.x - s.x, from.z - s.z) - this.camera.yaw));
      }
      this.#audio?.play('impact', { position: this.player.snapshot().position, volume: 0.5, surface: 'grass', intensity: 0.6 });
    });
    this.#events.on('player:died', () => {
      this.#downFor = 0;
      const s = this.player.snapshot().position;
      const where = this.opts.respawn?.(s.x, s.z).name;
      this.hud.down.value = where ? `Waking up at ${where}` : '';
      this.#script.aim = false;
      this.#script.fire = 0;
    });
    this.#events.on('player:revived', () => {
      this.hud.down.value = null;
      this.hud.hurt.value = [];
      this.#pain = 0;
    });

    registerDebug('combat', () => this.debugState());
    /** Give a weapon with ammunition, or the whole arsenal when no id is passed. */
    registerDebug('combatGive', (id?: string, rounds?: number) => {
      if (id) this.give(id, rounds);
      else this.giveAll();
      return this.loadout.owned.map((d) => d.id);
    });
    /** Put a weapon in the hands at once (tests) or through the holster and draw. */
    registerDebug('combatSelect', (id: string, instant = true) => {
      if (!this.loadout.has(id)) return false;
      if (instant) this.loadout.equipNow(id);
      else this.loadout.select(id, this.#loadoutEvents);
      return true;
    });
    /**
     * Work the controls from tests: `aim` stays as set until changed, `fire` holds the trigger
     * for `frames` frames (default 1: one pull), `reload` presses reload once.
     */
    registerDebug('combatInput', (o: { aim?: boolean; fire?: boolean; reload?: boolean; frames?: number }) => {
      const sc = this.#script;
      if (o.aim !== undefined) sc.aim = o.aim;
      if (o.fire !== undefined) sc.fire = o.fire ? Math.max(1, o.frames ?? 1) : 0;
      if (o.reload) sc.reload = true;
      return true;
    });
    /** Turn the view so the crosshair is on a world point (call again after a few frames to converge). */
    registerDebug('combatAimAt', (x: number, y: number, z: number) => {
      const c = this.#cam.position;
      const dx = x - c.x, dy = y - c.y, dz = z - c.z;
      this.camera.yaw = Math.atan2(dx, -dz);
      this.camera.pitch = Math.atan2(dy, Math.hypot(dx, dz));
      return { yaw: this.camera.yaw, pitch: this.camera.pitch };
    });
    registerDebug('combatHurt', (amount: number, fromX?: number, fromZ?: number) => {
      const s = this.player.snapshot().position;
      return this.player.damage(amount, fromX !== undefined && fromZ !== undefined ? { x: fromX, y: s.y + 1, z: fromZ } : null, 'debug');
    });
    registerDebug('combatTargets', () => [...this.targets.all()].map((t) => {
      const c = t.center(new THREE.Vector3());
      return { id: t.id, alive: t.alive, material: t.material, x: c.x, y: c.y, z: c.z };
    }));
  }

  // --- inventory -----------------------------------------------------------------------------

  /**
   * Add a weapon with `rounds` in reserve (default: four magazines). On a computer its model loads
   * now, so drawing it never waits. A phone loads it the first time it is drawn instead
   * (WeaponModels.instance): six preloaded weapons were 72 MB of decoded images at start and
   * 96 MB of graphics memory, a large part of what made an iPhone close the page.
   */
  give(id: string, rounds?: number): void {
    const def = weaponDef(id);
    if (!def) return;
    this.loadout.give(id, rounds ?? def.magazine * 4);
    if (!touchFirstDevice()) void this.models.load(id);
  }

  giveAll(): void {
    for (const def of firearms()) this.give(def.id);
    this.give('weapon:sap');
  }

  // --- the frame -----------------------------------------------------------------------------

  lateUpdate(dt: number): void {
    const p = this.player, input = this.#input, loadout = this.loadout;
    const snap = p.snapshot();
    const onFoot = p.alive && !p.vehicle && snap.mode !== 'swimming' && snap.mode !== 'dead';
    const live = onFoot && input.gameplayEnabled && !this.camera.overridden;

    // --- controls ----------------------------------------------------------------------------
    let aimHeld = false, fireHeld = false, firePressed = false, reloadPressed = false, meleePressed = false;
    const sc = this.#script;
    if ((sc.aim || sc.fire > 0 || sc.reload) && onFoot) {
      aimHeld = sc.aim;
      fireHeld = firePressed = sc.fire > 0;
      if (sc.fire > 0) sc.fire--;
      reloadPressed = sc.reload;
      sc.reload = false;
    } else if (live) {
      aimHeld = input.down('aim');
      fireHeld = input.down('fire');
      firePressed = input.pressed('fire');
      reloadPressed = input.pressed('reload');
      meleePressed = input.pressed('melee');
      if (input.pressed('nextWeapon')) loadout.cycle(1, this.#loadoutEvents);
      if (input.pressed('prevWeapon')) loadout.cycle(-1, this.#loadoutEvents);
      if (input.pressed('holster')) {
        const target = loadout.target;
        if (target !== FISTS) {
          this.#lastFirearm = target.id;
          loadout.select(FISTS.id, this.#loadoutEvents);
        } else if (this.#lastFirearm && loadout.has(this.#lastFirearm)) loadout.select(this.#lastFirearm, this.#loadoutEvents);
        else if (loadout.owned.length) loadout.select(loadout.owned[0]!.id, this.#loadoutEvents);
      }
    }
    const def = loadout.current;
    const firearm = def.hold !== 'melee';
    aimHeld = aimHeld && firearm;
    // With empty hands (or a sap) the fire and melee controls both punch.
    if (!firearm && meleePressed) firePressed = true;

    // --- stance ------------------------------------------------------------------------------
    if (firearm && onFoot && (aimHeld || fireHeld || firePressed)) this.#stance = STANCE_HOLD;
    else this.#stance = Math.max(0, this.#stance - dt);
    const up = firearm && onFoot && (aimHeld || this.#stance > 0);
    this.#aim = damp(this.#aim, aimHeld && onFoot ? 1 : 0, 16, dt);
    if (this.#aim < 0.002) this.#aim = 0;
    const reloading = loadout.state === 'reloading';
    this.#raise = approach(this.#raise, up ? (reloading ? 0.45 : 1) : 0, dt * (up ? 9 : 3.5));
    let weight = 0;
    if (firearm && onFoot) weight = loadout.state === 'drawing' ? loadout.progress : loadout.state === 'holstering' ? 1 - loadout.progress : 1;
    this.#weight = onFoot ? damp(this.#weight, weight, 22, dt) : 0;

    // --- loadout -----------------------------------------------------------------------------
    const events = this.#loadoutEvents;
    // Ready once the weapon is up in the pose on screen, so the shot leaves the muzzle as drawn.
    const ready = onFoot && (!firearm || this.#shownRaise > 0.72) && this.#punch < 0;
    loadout.step(dt, { fire: fireHeld, firePressed, reload: reloadPressed, ready }, events);
    // An empty magazine reloads by itself once the last shot has cycled.
    if (firearm && onFoot && loadout.state === 'idle' && loadout.rounds === 0 && loadout.reserveRounds > 0 && loadout.cooldown <= 0) loadout.startReload(events);
    this.#viewRay();
    for (const e of events) this.#onLoadout(e);
    events.length = 0;

    // --- punch in progress -------------------------------------------------------------------
    if (this.#punch >= 0) {
      this.#punch += dt;
      if (!this.#punchLanded && this.#punch >= PUNCH_LANDS) {
        this.#punchLanded = true;
        if (onFoot) this.#landPunch(this.#punchDef);
      }
      if (this.#punch >= PUNCH_TIME || !onFoot) this.#punch = -1;
    }

    // --- settle ------------------------------------------------------------------------------
    this.#kick *= Math.exp(-9 * dt);
    if (this.#kick < 0.002) this.#kick = 0;
    this.#bloom = bloomRecover(def, this.#bloom, dt);

    // --- the body ----------------------------------------------------------------------------
    const link = this.link;
    const punching = this.#punch >= 0;
    this.#aimAtCrosshair(snap.position);
    link.face = up || punching ? (punching ? this.camera.yaw : link.aimHeading) : null;
    link.aiming = this.#aim > 0.5;
    link.aim = this.#aim;
    link.aimZoom = def.aimZoom;
    link.scope = !!def.scope;
    link.punch = punching ? this.#punch / PUNCH_TIME : null;
    if (firearm && this.#weight > 0.001) {
      const h = this.#hold;
      h.style = def.hold === 'pistol' ? 'pistol' : 'rifle';
      h.weight = this.#weight;
      h.raise = this.#raise;
      h.pitch = this.#aimPitch;
      h.kick = this.#kick;
      h.grip = def.grip;
      h.support = def.support;
      h.supportGrip = def.supportGrip;
      h.stock = def.stock;
      link.hold = h;
      link.weaponId = def.id;
      this.#shownRaise = this.#raise;
    } else {
      link.hold = null;
      link.weaponId = null;
      this.#shownRaise = 0;
    }

    // --- health ------------------------------------------------------------------------------
    this.#sinceHurt += dt;
    if (p.alive && p.health < REGEN_TO && this.#sinceHurt > REGEN_DELAY) p.heal(Math.min(REGEN_TO - p.health, REGEN_RATE * dt));
    if (!p.alive) {
      this.#downFor += dt;
      if (this.#downFor >= DOWN_SECONDS) this.#respawn();
    }
    this.#pain = Math.max(0, this.#pain - dt * 1.6);

    // --- effects and HUD ---------------------------------------------------------------------
    const height = this.#renderer?.domElement.height ?? 720;
    this.fx.setView(height, this.#cam.fov);
    this.fx.update(dt);
    this.#updateHud(def, firearm, up, onFoot);
  }

  /** This frame's camera position and view direction. */
  #viewRay(): void {
    const cam = this.#cam;
    cam.updateMatrixWorld();
    _camPos.setFromMatrixPosition(cam.matrixWorld);
    cam.getWorldDirection(_camDir);
  }

  /**
   * Where the crosshair points, and from the shoulder: the heading and pitch the weapon is
   * held at. Looks through the player's own body and anything between the camera and it.
   */
  #aimAtCrosshair(pos: Vec3Like): void {
    const scale = this.player.avatar.height / 1.8;
    _chest.set(pos.x, pos.y + (1.42 - 0.45 * (this.player.move.crouched ? 1 : 0)) * scale, pos.z);
    const start = Math.max(0.1, _v.subVectors(_chest, _camPos).dot(_camDir));
    _o.copy(_camPos).addScaledVector(_camDir, start);
    const far = 120;
    const under = this.#under;
    if (this.#traceRay(_o, _camDir, far, this.playerTarget, this.#trace)) {
      _aim.copy(this.#trace.point);
      under.target = this.#trace.target;
      under.part = this.#trace.part;
      under.distance = this.#trace.t + start;
    } else {
      _aim.copy(_o).addScaledVector(_camDir, far);
      under.target = null;
      under.distance = Infinity;
    }
    under.point.copy(_aim);
    _v.subVectors(_aim, _chest);
    const horiz = Math.hypot(_v.x, _v.z);
    // Something right in front of the body (a wall at arm's length): keep to the view direction.
    if (horiz < 1.2) {
      this.link.aimHeading = this.camera.yaw;
      this.#aimPitch = Math.asin(THREE.MathUtils.clamp(_camDir.y, -1, 1));
      return;
    }
    this.link.aimHeading = headingOf(_v.x, _v.z);
    this.#aimPitch = Math.atan2(_v.y, horiz);
  }

  #onLoadout(e: LoadoutEvent): void {
    const pos = this.player.snapshot().position;
    switch (e.kind) {
      case 'shot':
        this.#playerShot(e.weapon);
        break;
      case 'melee':
        this.#punch = 0;
        this.#punchLanded = false;
        this.#punchDef = e.weapon;
        this.stats.punches++;
        break;
      case 'dry':
        this.#audio?.play('empty_click', { position: pos });
        break;
      case 'reloadStart':
      case 'reloadRound':
        this.#audio?.play('reload', { position: pos, pitch: e.kind === 'reloadRound' ? 1.25 : 1 });
        break;
      default:
    }
  }

  // --- shooting ------------------------------------------------------------------------------

  /** Nearest thing along a ray: the world or a target. */
  #traceRay(origin: THREE.Vector3, dir: THREE.Vector3, maxDist: number, ignore: CombatTarget | null, out: Trace): boolean {
    const w = this.#physics.raycast(origin, dir, maxDist, SHOT_FILTER);
    const limit = w ? w.toi : maxDist;
    const th = this.targets.raycast(origin, dir, limit, ignore);
    if (th) {
      out.t = th.t;
      out.point.copy(origin).addScaledVector(dir, th.t);
      out.normal.copy(dir).negate();
      out.target = th.target;
      out.part = th.part;
      out.collider = null;
      return true;
    }
    if (w) {
      out.t = w.toi;
      out.point.set(w.point.x, w.point.y, w.point.z);
      out.normal.set(w.normal.x, w.normal.y, w.normal.z);
      out.target = null;
      out.part = 'torso';
      out.collider = w.collider;
      return true;
    }
    return false;
  }

  /** The player pulled the trigger: aim through the crosshair, fire from the muzzle. */
  #playerShot(def: WeaponDef): void {
    const p = this.player, s = p.move;
    const snap = p.snapshot();
    const scale = p.avatar.height / 1.8;
    _chest.set(snap.position.x, snap.position.y + (1.42 - 0.45 * (s.crouched ? 1 : 0)) * scale, snap.position.z);
    // Muzzle: the drawn weapon's, unless the barrel pokes through a wall: then fire from the body.
    if (!p.avatar.weaponPoint(def.muzzle[0], def.muzzle[1], def.muzzle[2], _muzzle)) _muzzle.copy(_chest).addScaledVector(_camDir, 0.5);
    _v.subVectors(_muzzle, _chest);
    const reach = _v.length();
    if (reach > 1e-3 && this.#physics.raycast(_chest, _v.multiplyScalar(1 / reach), reach, SHOT_FILTER)) _muzzle.copy(_chest);

    const spread = spreadOf(def, this.#aim, s.speed, this.#bloom, s.crouched, !s.grounded);
    sampleCone(_camDir, spread, this.#rng, _base);
    const pellets = def.listing.pellets > 1 ? pelletDirs(def, _base, this.#rng, _pellets) : null;
    const count = pellets ? def.listing.pellets : 1;
    const start = Math.max(0.1, _v.subVectors(_chest, _camPos).dot(_camDir));
    const range = def.listing.range;
    this.#shotCount++;
    const tracerShot = def.tracerEvery > 0 && this.#shotCount % def.tracerEvery === 0;

    let anyTarget: CombatTarget | null = null, head = false, killed = false, anyHit = false;
    const hitPoint = _end;
    const shot = this.#shot;
    shot.def = def;
    shot.source = 'player';
    shot.ignore = this.playerTarget;
    shot.share = 1 / count;
    for (let i = 0; i < count; i++) {
      const d = pellets ? pellets[i]! : _base;
      // 1. What the crosshair is on, looking past the player's own body.
      _o.copy(_camPos).addScaledVector(d, start);
      const seen = this.#traceRay(_o, d, range, this.playerTarget, this.#trace);
      if (seen) _aim.copy(this.#trace.point);
      else _aim.copy(_o).addScaledVector(d, range);
      // 2. The bullet, from the muzzle to that point.
      _md.subVectors(_aim, _muzzle);
      const len = _md.length();
      if (len < 1e-3) continue;
      _md.multiplyScalar(1 / len);
      shot.origin.copy(_muzzle);
      shot.dir.copy(_md);
      shot.maxDist = seen ? len + 0.35 : len;
      shot.tracer = pellets ? i % 3 === 0 : tracerShot;
      shot.sound = i === 0;
      const r = this.#resolve(shot, seen ? this.#trace : null);
      if (r.hit) {
        anyHit = true;
        if (i === 0 || r.target) hitPoint.copy(r.point);
      }
      if (r.target) {
        anyTarget = r.target;
        head ||= r.headshot;
        killed ||= r.killed;
      }
    }

    // Flash, sound, recoil.
    if (!p.avatar.weaponForward(_v)) _v.copy(_camDir);
    this.fx.muzzleFlash(_muzzle, _v, def.kick);
    this.#audio?.play(def.sound, { position: _muzzle });
    const steady = (s.crouched ? 0.8 : 1) * (this.#aim > 0.5 ? 0.85 : 1);
    this.camera.kick(def.recoilPitch * steady * this.#rng.range(0.85, 1.15), def.recoilYaw * steady * this.#rng.range(-1, 1));
    this.#kick = Math.min(1, this.#kick + def.kick);
    this.#bloom = bloomAfterShot(def, this.#bloom);
    this.#stance = STANCE_HOLD;

    this.stats.shots++;
    if (anyTarget) {
      this.stats.hits++;
      if (head) this.stats.headshots++;
      if (killed) this.stats.kills++;
      this.hud.markHit(killed ? 'kill' : head ? 'head' : 'hit');
    } else if (anyHit) this.stats.worldHits++;
    const ev: ShotEvent = {
      source: 'player', weapon: def.id,
      origin: { x: _muzzle.x, y: _muzzle.y, z: _muzzle.z }, dir: { x: _base.x, y: _base.y, z: _base.z },
      hit: anyHit ? { x: hitPoint.x, y: hitPoint.y, z: hitPoint.z } : null,
      target: anyTarget?.id ?? null, headshot: head, killed,
    };
    this.#lastShot = ev;
    this.#events.emit('combat:shot', ev);
  }

  /**
   * Fire one bullet for a non-player shooter: from `origin` along `dir`, with flash and sound.
   * Returns what it hit.
   */
  fire(def: WeaponDef, origin: THREE.Vector3, dir: THREE.Vector3, source: string, ignore: CombatTarget | null): ShotResult {
    const shot = this.#shot;
    shot.def = def;
    shot.origin.copy(origin);
    shot.dir.copy(dir);
    shot.maxDist = def.listing.range;
    shot.source = source;
    shot.ignore = ignore;
    shot.share = 1;
    shot.tracer = true;
    shot.sound = true;
    const r = this.#resolve(shot, null);
    this.fx.muzzleFlash(origin, dir, def.kick);
    this.#audio?.play(def.sound, { position: origin });
    this.#events.emit('combat:shot', {
      source, weapon: def.id, origin: { x: origin.x, y: origin.y, z: origin.z }, dir: { x: dir.x, y: dir.y, z: dir.z },
      hit: r.hit ? { x: r.point.x, y: r.point.y, z: r.point.z } : null, target: r.target?.id ?? null, headshot: r.headshot, killed: r.killed,
    });
    return r;
  }

  /**
   * Resolve one bullet: trace it, hurt what it hits, draw the tracer and the impact. `seen` is
   * what the shooter's sight line found: if the bullet's own path narrowly misses that (the
   * muzzle is offset from the eye), the sighted hit stands.
   */
  #resolve(shot: Shot, seen: Trace | null): ShotResult {
    const res = this.#result;
    res.hit = false;
    res.target = null;
    res.headshot = false;
    res.killed = false;
    let tr: Trace | null = null;
    if (this.#traceRay(shot.origin, shot.dir, shot.maxDist, shot.ignore, this.#trace2)) tr = this.#trace2;
    else if (seen) tr = seen;
    if (!tr) {
      res.point.copy(shot.origin).addScaledVector(shot.dir, shot.maxDist);
      if (shot.tracer) this.fx.tracer(shot.origin, res.point);
      return res;
    }
    res.hit = true;
    res.point.copy(tr.point);
    if (shot.tracer) this.fx.tracer(shot.origin, tr.point);
    const distance = tr.point.distanceTo(shot.origin);
    if (tr.target) {
      const target = tr.target;
      const headshot = tr.part === 'head';
      const limb = tr.part === 'limb';
      const amount = hitDamage(shot.def.listing, headshot, distance) * shot.share * (limb ? 0.75 : 1);
      _from.copy(shot.origin);
      const out = target.damage({
        amount, part: tr.part, headshot, point: tr.point, dir: shot.dir, weapon: shot.def, source: shot.source, from: _from, distance,
      });
      res.target = target;
      res.headshot = headshot;
      res.killed = out.killed;
      this.fx.impact(tr.point, _n.copy(shot.dir).negate(), target.material === 'flesh' ? 'flesh' : target.material === 'wood' ? 'wood' : 'metal');
      if (shot.sound) {
        this.#audio?.play('impact', { position: tr.point, surface: target.material === 'flesh' ? 'grass' : target.material === 'wood' ? 'wood' : 'metal', intensity: 0.7, volume: target.material === 'metal' ? 1 : 0.6 });
      }
      if (out.killed) this.#events.emit('combat:kill', { source: shot.source, target: target.id, weapon: shot.def.id, headshot });
      return res;
    }
    // The world.
    const kind = this.#surfaceKind(tr);
    const groups = tr.collider ? tr.collider.collisionGroups() >>> 16 : 0;
    const vehicle = (groups & Layer.Vehicle) !== 0;
    const water = this.#world?.waterLevel(tr.point.x, tr.point.z) ?? null;
    if (water !== null && tr.point.y < water - 0.02 && shot.origin.y > water && shot.dir.y < -1e-4) {
      // Went into the water first: splash where it broke the surface.
      const t = (shot.origin.y - water) / -shot.dir.y;
      _v.copy(shot.origin).addScaledVector(shot.dir, t);
      this.fx.impact(_v, _n.set(0, 1, 0), 'water');
      if (shot.sound) this.#audio?.play('splash', { position: _v, volume: 0.4 });
      res.point.copy(_v);
      return res;
    }
    this.fx.impact(tr.point, tr.normal, kind, !vehicle && kind !== 'dirt' && kind !== 'water');
    if (shot.sound) this.#audio?.play('impact', { position: tr.point, surface: kind === 'metal' ? 'metal' : kind === 'wood' ? 'wood' : kind === 'dirt' ? 'dirt' : 'concrete', intensity: 0.5, volume: 0.7 });
    if (vehicle && tr.collider) {
      // A nudge, so cars feel hit.
      const body = tr.collider.parent();
      if (body && body.isDynamic()) {
        const k = Math.min(60, shot.def.listing.damage * 1.5) * shot.share;
        body.applyImpulseAtPoint({ x: shot.dir.x * k, y: shot.dir.y * k, z: shot.dir.z * k }, tr.point, true);
      }
    }
    return res;
  }

  #surfaceKind(tr: Trace): ImpactKind {
    const groups = tr.collider ? tr.collider.collisionGroups() >>> 16 : 0;
    if (groups & Layer.Vehicle) return 'metal';
    // Ground-like faces take the ground's surface; walls are masonry.
    if (tr.normal.y > 0.6 || groups & Layer.Terrain) {
      const s: Surface = this.#world?.surfaceType?.(tr.point.x, tr.point.z) ?? 'concrete';
      if (s === 'grass' || s === 'dirt' || s === 'sand') return 'dirt';
      if (s === 'wood') return 'wood';
      if (s === 'metal') return 'metal';
      if (s === 'water') return 'water';
    }
    return 'concrete';
  }

  // --- melee ---------------------------------------------------------------------------------

  #landPunch(def: WeaponDef): void {
    const p = this.player;
    const snap = p.snapshot();
    const h = p.move.heading;
    _o.set(snap.position.x, snap.position.y + 1.3 * (p.avatar.height / 1.8), snap.position.z);
    _v.set(Math.sin(h), 0, -Math.cos(h));
    const reach = def.reach ?? 1.4;
    const target = this.targets.inReach(_o, _v, reach + 0.35, 1.0, this.playerTarget);
    if (!target) return;
    target.center(_end);
    _end.y = _o.y;
    // The blow lands on the near side of the target.
    _end.addScaledVector(_v, -0.18);
    _from.copy(_o);
    const out = target.damage({
      amount: def.listing.damage, part: 'torso', headshot: false, point: _end, dir: _v, weapon: def, source: 'player', from: _from, distance: _end.distanceTo(_o),
    });
    this.#audio?.play('punch', { position: _end, intensity: def === FISTS ? 0.6 : 1 });
    if (target.material === 'flesh') this.fx.impact(_end, _n.copy(_v).negate(), 'flesh');
    this.stats.hits++;
    if (out.killed) this.stats.kills++;
    this.hud.markHit(out.killed ? 'kill' : 'hit');
    if (out.killed) this.#events.emit('combat:kill', { source: 'player', target: target.id, weapon: def.id, headshot: false });
  }

  // --- going down ----------------------------------------------------------------------------

  #respawn(): void {
    const p = this.player;
    const s = p.snapshot().position;
    const spot = this.opts.respawn?.(s.x, s.z);
    this.loadout.equipNow(FISTS.id);
    this.#stance = 0;
    this.#raise = 0;
    this.#weight = 0;
    this.#aim = 0;
    this.#sinceHurt = 100;
    p.revive(spot);
  }

  // --- HUD -----------------------------------------------------------------------------------

  #updateHud(def: WeaponDef, firearm: boolean, up: boolean, onFoot: boolean): void {
    const hud = this.hud, loadout = this.loadout;
    const scope = !!def.scope && this.#aim > 0.8;
    const kind = !onFoot ? 'none' : scope ? 'scope' : firearm && (up || this.#aim > 0.05) ? 'cross' : 'none';
    if (hud.crosshair.value !== kind) hud.crosshair.value = kind;
    // Red on a living body within the weapon's range.
    const u = this.#under;
    const hot = kind !== 'none' && u.target !== null && u.target.material === 'flesh' && u.distance <= def.listing.range;
    if (hud.hot.value !== hot) hud.hot.value = hot;
    if (kind === 'cross') {
      const s = this.player.move;
      const spread = spreadOf(def, this.#aim, s.speed, this.#bloom, s.crouched, !s.grounded);
      const h = this.#renderer?.domElement.clientHeight ?? 720;
      const px = (Math.tan(spread) / Math.tan(THREE.MathUtils.degToRad(this.#cam.fov) / 2)) * (h / 2);
      hud.setGap(Math.max(3, Math.min(90, px + 2)));
    }
    const pain = Math.round(this.#pain * 20) / 20;
    if (hud.pain.value !== pain) hud.pain.value = pain;

    // Weapon panel: only when something changed.
    const state = loadout.state === 'reloading' ? 'reloading' : loadout.state === 'idle' ? 'ready' : 'switching';
    const shown = loadout.state === 'holstering' ? loadout.target : def;
    const melee = shown.hold === 'melee';
    const mag = melee ? 0 : (loadout.mag.get(shown.id) ?? 0);
    const reserve = melee || !shown.listing.ammo ? 0 : (loadout.reserve.get(shown.listing.ammo) ?? 0);
    const progress = state === 'ready' ? 1 : Math.round(loadout.progress * 20) / 20;
    const visible = onFoot && (shown !== FISTS || loadout.state !== 'idle');
    const key = visible ? `${shown.id}|${mag}|${reserve}|${state}|${progress}` : '';
    if (key !== this.#weaponHudKey) {
      this.#weaponHudKey = key;
      hud.weapon.value = visible ? { name: shown.listing.name, mag, magSize: shown.magazine, reserve, melee, state, progress } : null;
    }
  }

  debugState(): Record<string, unknown> {
    const l = this.loadout;
    const muzzle = this.player.avatar.weaponPoint(l.current.muzzle[0], l.current.muzzle[1], l.current.muzzle[2], _v) ? { x: _v.x, y: _v.y, z: _v.z } : null;
    this.#viewRay();
    return {
      muzzle,
      view: { x: _camPos.x, y: _camPos.y, z: _camPos.z, dx: _camDir.x, dy: _camDir.y, dz: _camDir.z },
      weapon: l.current.id, target: l.target.id, state: l.state, mag: l.rounds, reserve: Number.isFinite(l.reserveRounds) ? l.reserveRounds : -1,
      owned: l.owned.map((d) => d.id),
      aim: +this.#aim.toFixed(3), raise: +this.#raise.toFixed(3), weight: +this.#weight.toFixed(3), kick: +this.#kick.toFixed(3), bloom: +this.#bloom.toFixed(4),
      aiming: this.link.aiming, face: this.link.face, aimHeading: this.link.aimHeading, aimPitch: this.#aimPitch,
      punch: this.#punch, stats: { ...this.stats }, lastShot: this.#lastShot, fx: this.fx.stats,
      crosshair: this.hud.crosshair.value, gap: this.hud.gap,
      under: { target: this.#under.target?.id ?? null, part: this.#under.target ? this.#under.part : null, distance: Number.isFinite(this.#under.distance) ? this.#under.distance : -1, x: this.#under.point.x, y: this.#under.point.y, z: this.#under.point.z },
      health: this.player.health, armor: this.player.armor, alive: this.player.alive,
      downFor: this.player.alive ? 0 : this.#downFor, targets: this.targets.size,
      modelsLoaded: l.owned.filter((d) => d.model && this.models.loaded(d.id)).map((d) => d.id),
    };
  }

  dispose(): void {
    this.fx.dispose();
    this.player.combat = null;
  }
}
