import type { PerspectiveCamera } from 'three/webgpu';
import { Quaternion, Vector3, Euler } from 'three/webgpu';
import { BALANCE, WEAPONS } from '../config/balance.ts';
import { DEG, clamp01, damp, lerp, smoothstep } from '../core/math.ts';
import { computeRig, makeRig } from '../sim/aim.ts';
import type { Rig } from '../sim/aim.ts';
import type { Fighter } from '../sim/fighter.ts';
import type { Physics } from '../sim/physics.ts';
import { scopeBlend } from '../sim/weapons.ts';

const C = BALANCE.camera;
const e = new Euler(0, 0, 0, 'YXZ');
const q = new Quaternion();
const p = new Vector3();

export interface CameraOptions { fov: number; shake: number; calm: boolean }

/**
 * Places the camera with the same rig the simulation aims with. It may only add things that keep the
 * crosshair on the same ray: distance along the view, roll and zoom.
 */
export class GameCamera {
  readonly rig: Rig = makeRig();
  fov: number = C.fov;
  /** 0-1, how far the scope has taken over. */
  scope = 0;
  private distance: number = C.hipDistance;
  private glide = 0;
  private down = 0;
  private sprint = 0;
  private trauma = 0;
  private punch = 0;
  private clock = 0;
  /** Blend from another viewpoint, 1 to 0. */
  private blend = 0;
  private blendTime = 1;
  private readonly fromPos = new Vector3();
  private readonly fromTurn = new Quaternion();
  private fromFov = 62;

  shake(amount: number): void { this.trauma = Math.min(1, this.trauma + amount); }
  kick(degrees: number): void { this.punch = Math.min(5, this.punch + degrees); }

  /** Starts the next frames from wherever the camera is now. */
  sweepFrom(camera: PerspectiveCamera, seconds: number): void {
    this.fromPos.copy(camera.position); this.fromTurn.copy(camera.quaternion); this.fromFov = camera.fov;
    this.blend = 1; this.blendTime = Math.max(0.01, seconds);
  }

  snap(): void { this.distance = 99; this.down = 0; }

  update(camera: PerspectiveCamera, physics: Physics, f: Fighter, alpha: number, dt: number, yaw: number, pitch: number, o: CameraOptions): void {
    this.clock += dt;
    const spec = f.weapon ? WEAPONS[f.weapon.id] : null;
    const ads = clamp01(lerp(f.prevAds, f.ads, alpha));
    this.glide = lerp(this.glide, f.motion === 'glide' ? 1 : 0, damp(f.motion === 'glide' ? 8 : 11, dt));
    if (this.glide < 0.002) this.glide = 0;
    this.sprint = lerp(this.sprint, (f.sprinting && f.grounded) || f.motion === 'slide' ? 1 : 0, damp(7, dt));
    this.down = lerp(this.down, f.alive ? 0 : 1, damp(f.alive ? 30 : 3.4, dt));
    this.scope = spec?.scoped && f.alive ? scopeBlend(ads) : 0;

    // Lying as a flat sheet, the view eases up and back to show what happened.
    const eye = lerp(lerp(f.prevEye, f.eye + f.stepOffset, clamp01(alpha)), 1.25, this.down);
    const r = computeRig(physics, {
      x: lerp(f.prevPos.x, f.pos.x, alpha), y: lerp(f.prevPos.y, f.pos.y, alpha), z: lerp(f.prevPos.z, f.pos.z, alpha),
      eye, yaw, pitch: lerp(pitch, -0.62, this.down),
      ads, shoulder: lerp(f.prevShoulderT, f.shoulderT, clamp01(alpha)), glide: Math.max(this.glide, this.down * 0.75), scope: this.scope,
    }, this.rig);

    // Walls push the camera in at once; it drifts back out.
    this.distance = r.distance < this.distance ? r.distance : lerp(this.distance, r.distance, damp(lerp(9, 26, ads), dt));
    const give = r.distance - this.distance;
    camera.position.set(r.cam.x + r.forward.x * give, r.cam.y + r.forward.y * give, r.cam.z + r.forward.z * give);

    this.trauma = Math.max(0, this.trauma - dt * 1.7);
    const t = this.trauma * this.trauma * o.shake * (o.calm ? 0 : 1);
    const roll = t * 0.05 * (Math.sin(this.clock * 47) + 0.6 * Math.sin(this.clock * 83 + 1.3));
    e.set(lerp(pitch, -0.62, this.down), yaw, roll);
    camera.quaternion.setFromEuler(e);

    const base = o.fov;
    const calm = o.calm ? 0 : 1;
    let fov = base + (C.sprintFovAdd * this.sprint * (1 - ads) + C.glideFovAdd * this.glide) * calm;
    if (spec) {
      const target = (spec.adsFov / C.fov) * base;
      fov = spec.scoped ? lerp(lerp(fov, base * 0.8, smoothstep(0, 0.72, ads)), target, this.scope) : lerp(fov, target, smoothstep(0, 1, ads));
    }
    this.punch *= 1 - damp(13, dt);
    fov += this.punch * calm * (1 - this.scope);
    this.fov = fov;

    if (this.blend > 0) {
      this.blend = Math.max(0, this.blend - dt / this.blendTime);
      const k = smoothstep(0, 1, 1 - this.blend);
      camera.position.lerpVectors(this.fromPos, p.copy(camera.position), k);
      camera.quaternion.slerpQuaternions(this.fromTurn, q.copy(camera.quaternion), k);
      this.fov = lerp(this.fromFov, fov, k);
    }
  }
}

export const toRad = DEG;
