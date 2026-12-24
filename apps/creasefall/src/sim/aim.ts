import { BALANCE } from '../config/balance.ts';
import { clamp01, dot, forwardOf, hypot, lerp, rightOf, smoothstep, vec } from '../core/math.ts';
import type { Vec3 } from '../core/math.ts';
import type { Physics } from './physics.ts';

const C = BALANCE.camera;

export interface RigInput {
  /** Feet. */
  x: number; y: number; z: number;
  eye: number;
  yaw: number;
  pitch: number;
  ads: number;
  shoulder: number;
  glide: number;
  /** 1 when aiming a scoped weapon: the camera moves to the eye. */
  scope: number;
}

export interface Rig {
  /** Camera position. */
  readonly cam: Vec3;
  readonly forward: Vec3;
  /** Head point the camera orbits. Always inside the body, so never inside a wall. */
  readonly pivot: Vec3;
  /** Where shots leave from, inside the body's radius. */
  readonly muzzle: Vec3;
  /** Distance from the shoulder point to the camera, after collision. */
  distance: number;
  /** Distance the camera would take with nothing in the way. */
  wanted: number;
}

export const makeRig = (): Rig => ({
  cam: vec(), forward: vec(), pivot: vec(), muzzle: vec(), distance: 0, wanted: 0,
});

const side = vec();
const dir = vec();

/**
 * Over-the-shoulder rig. The simulation uses it to find what the crosshair covers and the renderer
 * uses it to place the camera, so what you aim at is what you hit.
 *
 * The camera sits at the end of two sphere casts from the head: out to the shoulder, then back.
 * Every point it can reach was swept from inside the body, so it cannot end up in or behind a wall.
 */
export function computeRig(physics: Physics, r: RigInput, out: Rig): Rig {
  const f = forwardOf(out.forward, r.yaw, r.pitch);
  const right = rightOf(side, r.yaw);
  const pivot = out.pivot;
  pivot.x = r.x; pivot.y = r.y + r.eye; pivot.z = r.z;

  const sideOffset = lerp(C.hipSide, C.adsSide, r.ads) * r.shoulder * (1 - r.glide * 0.8) * (1 - r.scope);
  const upOffset = lerp(lerp(C.hipUp, C.adsUp, r.ads), C.glideUp, r.glide) * (1 - r.scope);
  dir.x = right.x * sideOffset;
  dir.y = upOffset;
  dir.z = right.z * sideOffset;
  const reach = hypot(dir.x, dir.y, dir.z);
  const cam = out.cam;
  if (reach > 1e-4) {
    dir.x /= reach; dir.y /= reach; dir.z /= reach;
    const go = physics.probeCast(pivot, dir, reach);
    cam.x = pivot.x + dir.x * go;
    cam.y = pivot.y + dir.y * go;
    cam.z = pivot.z + dir.z * go;
  } else {
    cam.x = pivot.x; cam.y = pivot.y; cam.z = pivot.z;
  }

  let wanted = lerp(lerp(C.hipDistance, C.adsDistance, smoothstep(0, 1, r.ads)), C.glideDistance, r.glide);
  // Looking up from the ground pulls the camera in instead of scraping it along the floor.
  wanted *= lerp(1, 0.72, clamp01(r.pitch / 1.1));
  wanted *= 1 - r.scope;
  dir.x = -f.x; dir.y = -f.y; dir.z = -f.z;
  const back = physics.probeCast(cam, dir, wanted);
  cam.x += dir.x * back;
  cam.y += dir.y * back;
  cam.z += dir.z * back;
  out.distance = back;
  out.wanted = wanted;

  const m = out.muzzle;
  const ms = 0.2 * r.shoulder;
  m.x = r.x + right.x * ms;
  m.y = r.y + r.eye - 0.2;
  m.z = r.z + right.z * ms;
  return out;
}

/** Distance along the view ray at which it passes the body, so aiming ignores what is behind. */
export function rayStart(rig: Rig): number {
  const dx = rig.pivot.x - rig.cam.x, dy = rig.pivot.y - rig.cam.y, dz = rig.pivot.z - rig.cam.z;
  return Math.max(0, dot(rig.forward, { x: dx, y: dy, z: dz }) + 0.1);
}
