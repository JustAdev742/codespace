/**
 * Hit volumes for an animated character: capsules that follow the posed skeleton, so a shot
 * hits what is drawn (a crouched body is lower, a raised arm can take the bullet).
 *
 * The volumes live in character space (the animator's pose); a ray is brought into that space
 * with the body's position and heading instead of moving every joint into the world. A head
 * hit is a headshot; arms and legs are limbs; everything else is the torso.
 */
import * as THREE from 'three';
import { makeJointArray, solveJoints, type BindData, type Pose } from '../character/pose';
import { BONE_INDEX as BI, type Rig } from '../character/rig';
import { rayCapsule, raySphere } from './ballistics';

export type HitPart = 'head' | 'torso' | 'limb';

export interface BodyHit {
  /** Distance along the ray (m). */
  t: number;
  part: HitPart;
}

interface Capsule {
  a: number;
  b: number;
  r: number;
  part: HitPart;
}

const _o = new THREE.Vector3(), _d = new THREE.Vector3(), _c = new THREE.Vector3();

export class CharacterHitbox {
  /** Joint positions of the last pose (character space). */
  readonly joints = makeJointArray();
  readonly #capsules: Capsule[];
  readonly #headRadius: number;
  /** Head centre above the head joint, along the head bone (m). */
  readonly #headUp: number;
  /** Bounding sphere: centre height above the feet and radius (m), generous. */
  readonly boundsY: number;
  readonly boundsR: number;
  readonly #head = new THREE.Vector3();

  constructor(
    readonly bind: BindData,
    rig: Rig,
  ) {
    const s = rig.dims.height / 1.8;
    const g = Math.min(1.25, Math.max(0.9, rig.dims.girth));
    this.#capsules = [
      { a: BI.hips, b: BI.chest, r: 0.165 * s * g, part: 'torso' },
      { a: BI.chest, b: BI.neck, r: 0.155 * s * g, part: 'torso' },
      { a: BI.upperArmL, b: BI.forearmL, r: 0.058 * s, part: 'limb' },
      { a: BI.forearmL, b: BI.handL, r: 0.048 * s, part: 'limb' },
      { a: BI.upperArmR, b: BI.forearmR, r: 0.058 * s, part: 'limb' },
      { a: BI.forearmR, b: BI.handR, r: 0.048 * s, part: 'limb' },
      { a: BI.thighL, b: BI.shinL, r: 0.088 * s * g, part: 'limb' },
      { a: BI.shinL, b: BI.footL, r: 0.062 * s, part: 'limb' },
      { a: BI.thighR, b: BI.shinR, r: 0.088 * s * g, part: 'limb' },
      { a: BI.shinR, b: BI.footR, r: 0.062 * s, part: 'limb' },
    ];
    const headJoint = bind.joint[BI.head]!;
    const headLen = Math.max(0.16, rig.tips.head[1] - headJoint.y);
    this.#headUp = headLen * 0.52;
    this.#headRadius = headLen * 0.5 + 0.012;
    this.boundsY = rig.dims.height * 0.52;
    this.boundsR = rig.dims.height * 0.72;
  }

  /** Follow a pose (call once per frame before ray tests, or lazily on the first test). */
  update(pose: Pose): void {
    solveJoints(this.bind, pose, this.joints);
    // Head centre: up the head bone from its joint.
    this.#head.set(0, this.#headUp, 0).applyQuaternion(pose.rot[BI.head]!).add(this.joints[BI.head]!);
  }

  /** Head centre in character space (after update). */
  get head(): THREE.Vector3 {
    return this.#head;
  }

  /**
   * Nearest hit of a world-space ray on the body standing at (x, y, z) with `heading`
   * (0 = north, clockwise), within maxDist. Null when it misses.
   */
  raycast(origin: THREE.Vector3, dir: THREE.Vector3, maxDist: number, x: number, y: number, z: number, heading: number): BodyHit | null {
    // Broad phase in world space.
    _c.set(x, y + this.boundsY, z);
    const sph = raySphere(origin, dir, _c, this.boundsR);
    if (sph === null || sph > maxDist) return null;
    // World → character space: character→world is a rotation of −heading about +y.
    const c = Math.cos(heading), s = Math.sin(heading);
    const ox = origin.x - x, oz = origin.z - z;
    _o.set(ox * c + oz * s, origin.y - y, -ox * s + oz * c);
    _d.set(dir.x * c + dir.z * s, dir.y, -dir.x * s + dir.z * c);
    let best = Infinity;
    let part: HitPart = 'torso';
    const h = raySphere(_o, _d, this.#head, this.#headRadius);
    if (h !== null && Math.max(0, h) < best) {
      best = Math.max(0, h);
      part = 'head';
    }
    for (const cap of this.#capsules) {
      const t = rayCapsule(_o, _d, this.joints[cap.a]!, this.joints[cap.b]!, cap.r);
      if (t !== null && t < best) {
        best = t;
        part = cap.part;
      }
    }
    return best <= maxDist ? { t: best, part } : null;
  }
}
