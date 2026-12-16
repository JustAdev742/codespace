/**
 * Third-person follow camera.
 *
 * - Orbits the player with the mouse or right stick; yaw is free, pitch is clamped.
 * - Pivots a little above the shoulders and slightly to the right, and pulls back as the
 *   player speeds up (and widens the view a touch at a sprint).
 * - Never clips into walls or the ground: a sphere is swept from the pivot to the desired
 *   position; the camera moves in at once when blocked and eases back out. It stays above
 *   the water while the player swims (there is no underwater view yet).
 * - On a gamepad it drifts back behind a moving player when the stick is left alone.
 * - Steps aside while any 'camera:override' owner (photo mode, cutscenes, debug fly cam)
 *   is active.
 */
import * as THREE from 'three';
import { token, type Context } from '../../core/context';
import { registerDebug } from '../../core/debug';
import { EventsToken, Phase, type System } from '../../core/engine';
import { InputToken, type Input } from '../../core/input';
import { SettingsToken, type Settings } from '../../core/settings';
import { interactionGroups, Layer, PhysicsToken, RAPIER, type PhysicsWorld } from '../../physics/physics';
import { CameraToken } from '../../render/renderer';

export interface CameraTarget {
  /** Feet position to follow (already interpolated for rendering). */
  position: THREE.Vector3;
  /** Visual root height (smoothed over steps); may differ from position.y. */
  rootY: number;
  /** Body facing (0 = north, clockwise). */
  heading: number;
  /** Horizontal speed, m/s. */
  speed: number;
  crouch: number;
  swimming: boolean;
  /** Water surface under the player, if any: the camera stays above it. */
  water: number | null;
  /** Body height of the model (m). */
  height: number;
}

const BLOCK_FILTER = interactionGroups(Layer.Character, Layer.Static | Layer.Terrain | Layer.Vehicle);
const TAU = Math.PI * 2;
const wrap = (a: number) => {
  a = (a + Math.PI) % TAU;
  return (a < 0 ? a + TAU : a) - Math.PI;
};
const damp = (a: number, b: number, rate: number, dt: number) => b + (a - b) * Math.exp(-rate * dt);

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
      return { position: { x: c.x, y: c.y, z: c.z }, pivot: { x: this.#pivot.x, y: this.#pivot.y, z: this.#pivot.z }, yaw: this.yaw, pitch: this.pitch, distance: Math.min(this.#distance, this.#blockedDistance), overridden: this.overridden };
    });
  }

  /** True while another camera owns the view; gameplay ignores movement input meanwhile. */
  get overridden(): boolean {
    return this.#overrides.size > 0;
  }

  /** Put the camera behind a heading at once (spawns, teleports). */
  snapBehind(heading: number): void {
    this.yaw = heading;
    this.pitch = -0.18;
    this.#snap = true;
  }

  lateUpdate(dt: number): void {
    const t = this.target;
    if (!t || this.overridden) return;
    const input = this.#input;

    // --- orbit ---------------------------------------------------------------------------
    const look = input.gameplayEnabled ? input.lookDelta() : { x: 0, y: 0 };
    this.yaw = wrap(this.yaw + look.x);
    this.pitch = THREE.MathUtils.clamp(this.pitch - look.y, -1.25, 0.75);
    const looking = Math.abs(look.x) + Math.abs(look.y) > 1e-5;
    this.#idleLook = looking ? 0 : this.#idleLook + dt;
    if (input.lastDevice === 'gamepad' && t.speed > 1.2 && this.#idleLook > 1.2 && !t.swimming) {
      // Drift back behind the player, faster at speed.
      const rate = 0.6 + Math.min(1.4, t.speed * 0.2);
      this.yaw = wrap(this.yaw + wrap(t.heading - this.yaw) * (1 - Math.exp(-rate * dt)));
      this.pitch = damp(this.pitch, -0.2, 0.8, dt);
    }

    // --- pivot ---------------------------------------------------------------------------
    const scale = t.height / 1.8;
    // Swimming, the body floats with the chest at the surface: look at the head, just above it.
    const pivotHeight = (t.swimming ? 1.73 : 1.58 - 0.5 * t.crouch) * scale;
    // The pivot follows the smoothed visual root, so stairs do not shake the view.
    const py = t.rootY + pivotHeight;
    this.#pivotY = this.#snap || Number.isNaN(this.#pivotY) ? py : damp(this.#pivotY, py, 14, dt);
    const right = 0.22;
    const cy = Math.cos(this.yaw), sy = Math.sin(this.yaw);
    this.#pivot.set(t.position.x + cy * right, this.#pivotY, t.position.z + sy * right);

    // --- distance --------------------------------------------------------------------------
    const run = THREE.MathUtils.clamp((t.speed - 1.6) / 5.4, 0, 1);
    let want = (3.2 + 1.0 * run - 0.5 * t.crouch + (t.swimming ? 0.6 : 0)) * Math.max(0.85, scale);
    // Looking down from above pulls in a little; looking up from below pushes out.
    want *= 1 - 0.15 * Math.max(0, -this.pitch - 0.6);
    this.#distance = this.#snap ? want : damp(this.#distance, want, 3, dt);

    // Direction from the pivot back to the camera.
    const cp = Math.cos(this.pitch), spch = Math.sin(this.pitch);
    const fx = sy * cp, fy = spch, fz = -cy * cp;
    const dist = this.#distance;
    const hit = this.#physics.world.castShape(
      this.#pivot, { x: 0, y: 0, z: 0, w: 1 }, { x: -fx, y: -fy, z: -fz }, this.#ball,
      0, dist, true, RAPIER.QueryFilterFlags.EXCLUDE_SENSORS, BLOCK_FILTER,
    );
    const free = hit ? Math.max(0.35, hit.time_of_impact - 0.05) : dist;
    // Blocked: move in at once; clear: ease back out.
    this.#blockedDistance = this.#snap || free < this.#blockedDistance ? free : damp(this.#blockedDistance, free, 4, dt);
    const d = Math.min(dist, this.#blockedDistance);

    const cam = this.#camera;
    cam.position.set(this.#pivot.x - fx * d, this.#pivot.y - fy * d, this.#pivot.z - fz * d);
    if (t.water !== null && cam.position.y < t.water + 0.3) cam.position.y = t.water + 0.3;
    cam.up.set(0, 1, 0);
    cam.lookAt(this.#pivot.x + fx, this.#pivot.y + fy, this.#pivot.z + fz);

    // --- field of view ---------------------------------------------------------------------
    const baseFov = this.#settings.values.fov;
    const fov = baseFov + 5 * THREE.MathUtils.clamp((t.speed - 4.5) / 2.5, 0, 1);
    this.#fov = this.#snap ? fov : damp(this.#fov, fov, 3, dt);
    if (Math.abs(cam.fov - this.#fov) > 0.01) {
      cam.fov = this.#fov;
      cam.updateProjectionMatrix();
    }
    this.#snap = false;
  }
}

export const FollowCameraToken = token<ThirdPersonCamera>('follow-camera');
