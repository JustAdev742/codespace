/**
 * Third-person follow camera, on foot and at the wheel.
 *
 * - Orbits the player with the mouse or right stick; yaw is free, pitch is clamped.
 * - On foot it pivots a little above the shoulders and slightly to the right, and pulls back
 *   as the player speeds up (and widens the view a touch at a sprint).
 * - At the wheel it pivots above the roof, sits further back for longer cars and at speed,
 *   swings back behind the car when the view is left alone, widens with speed, and looks
 *   behind while that control is held.
 * - Never clips into walls or the ground: a sphere is swept from the pivot to the desired
 *   position (ignoring the car being driven); the camera moves in at once when blocked and
 *   eases back out. It stays above the water (there is no underwater view yet).
 * - On a gamepad it drifts back behind a moving player when the stick is left alone.
 * - Getting in or out of a car blends the pivot across instead of jumping.
 * - Aiming a weapon moves in over the right shoulder, narrows the view by the weapon's zoom and
 *   slows the look to match; a telescopic sight goes all the way to the eye. Each shot kicks
 *   the view up: part of the kick stays (the player pulls down against it), part settles back.
 * - Steps aside while any 'camera:override' owner (photo mode, cutscenes, debug fly cam)
 *   is active.
 */
import * as THREE from 'three';
import { token, type Context } from '../../core/context';
import { registerDebug } from '../../core/debug';
import { fovForAspect } from '../../core/device';
import { EventsToken, Phase, type System } from '../../core/engine';
import { InputToken, type Input } from '../../core/input';
import { SettingsToken, type Settings } from '../../core/settings';
import { interactionGroups, Layer, PhysicsToken, RAPIER, type PhysicsWorld } from '../../physics/physics';
import { CameraToken } from '../../render/renderer';

/** What the camera needs to know about the car being driven. */
export interface VehicleView {
  /** Body length and height (m). */
  length: number;
  height: number;
  /** The look-behind control is held. */
  lookBehind: boolean;
  /** The car's own body: the camera's collision sweep ignores it. */
  body: RAPIER.RigidBody | null;
}

export interface CameraTarget {
  /** Feet position to follow, or the car's origin (already interpolated for rendering). */
  position: THREE.Vector3;
  /** Visual root height (smoothed over steps); may differ from position.y. */
  rootY: number;
  /** Body or car facing (0 = north, clockwise). */
  heading: number;
  /** Horizontal speed, m/s. */
  speed: number;
  crouch: number;
  swimming: boolean;
  /** Water surface under the player, if any: the camera stays above it. */
  water: number | null;
  /** Body height of the model (m). */
  height: number;
  /** Set while driving. */
  vehicle: VehicleView | null;
  /** Aiming a weapon, 0..1 (eased by the combat system). */
  aim?: number;
  /** Degrees of field of view the weapon takes away at full aim. */
  aimZoom?: number;
  /** The weapon aims through a telescopic sight: the view goes to the eye. */
  scope?: boolean;
  /** The body is on the ground, 0..1: the view drops and pulls back. */
  down?: number;
}

const BLOCK_FILTER = interactionGroups(Layer.Character, Layer.Static | Layer.Terrain | Layer.Vehicle);
const TAU = Math.PI * 2;
const wrap = (a: number) => {
  a = (a + Math.PI) % TAU;
  return (a < 0 ? a + TAU : a) - Math.PI;
};
const damp = (a: number, b: number, rate: number, dt: number) => b + (a - b) * Math.exp(-rate * dt);
const clamp01 = (x: number) => (x < 0 ? 0 : x > 1 ? 1 : x);

/** Default pitch at the wheel: a little above the car, looking down the road. */
const CAR_PITCH = -0.16;

export class ThirdPersonCamera implements System {
  readonly name = 'camera-follow';
  readonly phase = Phase.Camera;
  /** Orbit angles: yaw like a heading (0 = looking north), pitch up positive. */
  yaw = 0;
  pitch = -0.18;
  target: CameraTarget | null = null;

  #camera!: THREE.PerspectiveCamera;
  #input!: Input;
  #physics!: PhysicsWorld;
  #settings!: Settings;
  readonly #overrides = new Set<string>();
  #distance = 3.4;
  #blockedDistance = Infinity;
  #idleLook = 0;
  #fov = 70;
  readonly #pivot = new THREE.Vector3();
  #pivotY = NaN;
  #ball!: RAPIER.Ball;
  #snap = true;
  /** Driving on the previous frame (a change blends the pivot across). */
  #driving = false;
  /** Offset from the new pivot back to the old one, decaying after getting in or out. */
  readonly #blend = new THREE.Vector3();
  /** Seconds left of swinging behind the car after getting in. */
  #settleBehind = 0;
  /** Recoil still to settle back (rad): added to the view, decays to zero. */
  #recoilPitch = 0;
  #recoilYaw = 0;
  #right = 0.22;

  init(ctx: Context): void {
    this.#camera = ctx.get(CameraToken);
    this.#input = ctx.get(InputToken);
    this.#physics = ctx.get(PhysicsToken);
    this.#settings = ctx.get(SettingsToken);
    this.#ball = new RAPIER.Ball(0.22);
    ctx.get(EventsToken).on('camera:override', ({ owner, active }) => {
      if (active) this.#overrides.add(owner);
      else this.#overrides.delete(owner);
      if (!active) this.#snap = true;
    });
    registerDebug('camera', () => {
      const c = this.#camera.position;
      return {
        position: { x: c.x, y: c.y, z: c.z }, pivot: { x: this.#pivot.x, y: this.#pivot.y, z: this.#pivot.z }, yaw: this.yaw, pitch: this.pitch,
        distance: Math.min(this.#distance, this.#blockedDistance), fov: this.#camera.fov, driving: this.#driving, overridden: this.overridden,
      };
    });
  }

  /** True while another camera owns the view; gameplay ignores movement input meanwhile. */
  get overridden(): boolean {
    return this.#overrides.size > 0;
  }

  /**
   * A shot kicked the view: `pitch` up and `yaw` sideways (rad). 45% stays in the orbit, the
   * rest springs back within a fraction of a second.
   */
  kick(pitch: number, yaw: number): void {
    this.pitch = Math.min(0.75, this.pitch + pitch * 0.45);
    this.yaw = wrap(this.yaw + yaw * 0.45);
    this.#recoilPitch += pitch * 0.55;
    this.#recoilYaw += yaw * 0.55;
  }

  /** Put the camera behind a heading at once (spawns, teleports). */
  snapBehind(heading: number): void {
    this.yaw = heading;
    this.pitch = this.target?.vehicle ? CAR_PITCH : -0.18;
    this.#snap = true;
  }

  lateUpdate(dt: number): void {
    const t = this.target;
    if (!t || this.overridden) return;
    const input = this.#input;
    const car = t.vehicle;
    const oldPivot = _old.copy(this.#pivot);
    const switched = !this.#snap && !!car !== this.#driving;
    if (car && !this.#driving) this.#settleBehind = 1.4;
    this.#driving = !!car;

    // --- orbit ---------------------------------------------------------------------------
    const aim = car ? 0 : clamp01(t.aim ?? 0);
    const scope = aim * (t.scope ? 1 : 0);
    const down = car ? 0 : clamp01(t.down ?? 0);
    const baseFov = this.#settings.values.fov;
    const aimFov = Math.max(8, baseFov - (t.aimZoom ?? 0) * aim);
    // Zoomed in, the same hand movement turns the view less, so the target moves the same on screen.
    const sens = Math.tan(THREE.MathUtils.degToRad(aimFov) / 2) / Math.tan(THREE.MathUtils.degToRad(baseFov) / 2);
    const raw = input.gameplayEnabled ? input.lookDelta() : { x: 0, y: 0 };
    const look = { x: raw.x * sens, y: raw.y * sens };
    this.yaw = wrap(this.yaw + look.x);
    this.pitch = THREE.MathUtils.clamp(this.pitch - look.y, car ? -0.95 : -1.25, car ? 0.45 : aim > 0.5 ? 1.1 : 0.75);
    const settle = Math.exp(-11 * dt);
    this.#recoilPitch *= settle;
    this.#recoilYaw *= settle;
    const looking = Math.abs(look.x) + Math.abs(look.y) > 1e-5;
    this.#idleLook = looking ? 0 : this.#idleLook + dt;
    if (car) {
      // Swing back behind the car: just after getting in, or once the view is left alone
      // while it moves (faster at speed). Reversing keeps the view behind the car.
      this.#settleBehind = looking ? 0 : Math.max(0, this.#settleBehind - dt);
      const settling = this.#settleBehind > 0;
      if (settling || (this.#idleLook > 1 && t.speed > 2)) {
        const rate = settling ? 3 : 1.1 + Math.min(2.4, t.speed * 0.09);
        this.yaw = wrap(this.yaw + wrap(t.heading - this.yaw) * (1 - Math.exp(-rate * dt)));
        this.pitch = damp(this.pitch, CAR_PITCH, settling ? 3 : 1, dt);
      }
    } else if (input.lastDevice !== 'keyboard' && t.speed > 1.2 && this.#idleLook > 1.2 && !t.swimming && aim < 0.05 && down < 0.05) {
      // Drift back behind the player, faster at speed (a controller or a touch screen: the
      // thumb that would turn the view is often busy; a mouse always has the view in hand).
      const rate = 0.6 + Math.min(1.4, t.speed * 0.2);
      this.yaw = wrap(this.yaw + wrap(t.heading - this.yaw) * (1 - Math.exp(-rate * dt)));
      this.pitch = damp(this.pitch, -0.2, 0.8, dt);
    }
    // Looking behind turns the view for as long as it is held, without moving the orbit.
    const behind = !!car?.lookBehind;
    const yaw = behind ? wrap(t.heading + Math.PI) : wrap(this.yaw + this.#recoilYaw);
    const pitch = behind ? CAR_PITCH : Math.min(1.2, this.pitch + this.#recoilPitch);

    // --- pivot ---------------------------------------------------------------------------
    const scale = t.height / 1.8;
    let py: number;
    if (car) {
      // Above the roof, so the car sits a little below the middle of the view.
      py = t.rootY + car.height + 0.45;
    } else {
      // Swimming, the body floats with the chest at the surface: look at the head, just above it.
      py = t.rootY + (t.swimming ? 1.73 : 1.58 - 0.5 * t.crouch) * scale;
      // Through a sight the view sits at the eye; with the body on the ground it drops to it.
      py += (0.04 - 0.02 * t.crouch) * scale * scope;
      py += (0.55 - (py - t.rootY)) * down;
    }
    // The pivot follows the smoothed visual root, so stairs and bumps do not shake the view.
    this.#pivotY = this.#snap || switched || Number.isNaN(this.#pivotY) ? py : damp(this.#pivotY, py, car ? 10 : 14, dt);
    const cy = Math.cos(yaw), sy = Math.sin(yaw);
    // Over the right shoulder, further out while aiming (and at the eye through a sight); never
    // through a wall the player is standing against.
    let right = car ? 0 : (0.22 + 0.3 * aim) * (1 - 0.72 * scope) * (1 - down);
    if (right > 0.05) {
      const side = this.#physics.raycast({ x: t.position.x, y: this.#pivotY, z: t.position.z }, { x: cy, y: 0, z: sy }, right + 0.3, BLOCK_FILTER);
      if (side) right = Math.max(0, Math.min(right, side.toi - 0.3));
    }
    this.#right = this.#snap ? right : right < this.#right ? right : damp(this.#right, right, 12, dt);
    right = this.#right;
    this.#pivot.set(t.position.x + cy * right, this.#pivotY, t.position.z + sy * right);
    // Getting in or out: start from where the pivot was and slide across.
    if (switched) this.#blend.copy(oldPivot).sub(this.#pivot);
    if (this.#snap) this.#blend.set(0, 0, 0);
    this.#blend.multiplyScalar(Math.exp(-7 * dt));
    this.#pivot.add(this.#blend);

    // --- distance --------------------------------------------------------------------------
    let want: number;
    if (car) {
      want = 0.78 * car.length + 1.7 + 1.6 * clamp01(t.speed / 40);
    } else {
      const run = clamp01((t.speed - 1.6) / 5.4);
      want = (3.2 + 1.0 * run - 0.5 * t.crouch + (t.swimming ? 0.6 : 0)) * Math.max(0.85, scale);
      // Aiming: in close behind the shoulder; a sight: at the eye. On the ground: back off.
      want += (1.25 * Math.max(0.85, scale) - want) * aim;
      want *= 1 - scope;
      want += 1.6 * down;
    }
    // Looking down from above pulls in a little; looking up from below pushes out.
    want *= 1 - 0.15 * Math.max(0, -pitch - 0.6);
    this.#distance = this.#snap ? want : damp(this.#distance, want, car ? 2 : aim > 0.01 || this.#distance < want - 1 ? 12 : 3, dt);

    // Direction from the pivot back to the camera.
    const cp = Math.cos(pitch), spch = Math.sin(pitch);
    const fx = sy * cp, fy = spch, fz = -cy * cp;
    const dist = this.#distance;
    const hit = this.#physics.world.castShape(
      this.#pivot, { x: 0, y: 0, z: 0, w: 1 }, { x: -fx, y: -fy, z: -fz }, this.#ball,
      0, dist, true, RAPIER.QueryFilterFlags.EXCLUDE_SENSORS, BLOCK_FILTER, undefined, car?.body ?? undefined,
    );
    const free = hit ? Math.max(Math.min(0.35, dist), hit.time_of_impact - 0.05) : dist;
    // Blocked: move in at once; clear: ease back out.
    this.#blockedDistance = this.#snap || free < this.#blockedDistance ? free : damp(this.#blockedDistance, free, 4, dt);
    const d = Math.min(dist, this.#blockedDistance);

    const cam = this.#camera;
    cam.position.set(this.#pivot.x - fx * d, this.#pivot.y - fy * d, this.#pivot.z - fz * d);
    if (t.water !== null && cam.position.y < t.water + 0.3) cam.position.y = t.water + 0.3;
    cam.up.set(0, 1, 0);
    cam.lookAt(this.#pivot.x + fx, this.#pivot.y + fy, this.#pivot.z + fz);

    // --- field of view ---------------------------------------------------------------------
    const fov = car
      ? baseFov + 10 * clamp01((t.speed - 15) / 35)
      : aimFov + 5 * clamp01((t.speed - 4.5) / 2.5) * (1 - aim);
    this.#fov = this.#snap ? fov : damp(this.#fov, fov, aim > 0.01 || this.#fov < fov - 4 ? 14 : 3, dt);
    // An upright screen is narrow: widen the view so it still shows enough to the sides.
    const shown = fovForAspect(this.#fov, cam.aspect);
    if (Math.abs(cam.fov - shown) > 0.01) {
      cam.fov = shown;
      cam.updateProjectionMatrix();
    }
    this.#snap = false;
  }
}

const _old = new THREE.Vector3();

export const FollowCameraToken = token<ThirdPersonCamera>('follow-camera');
