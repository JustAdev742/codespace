/**
 * Pose representation shared by the animator and the model.
 *
 * Every bone's bind orientation is the identity (see rig.ts), so a pose is one
 * character-space rotation per bone plus the hips position. Joint positions follow by
 * forward kinematics from the bind offsets.
 */
import * as THREE from 'three';
import { BONES, BONE_INDEX, PARENT, type BoneName, type Rig } from './rig';

export const BONE_COUNT = BONES.length;
const PARENT_INDEX: Int8Array = Int8Array.from(BONES.map((b) => (PARENT[b] ? BONE_INDEX[PARENT[b]!] : -1)));

export class Pose {
  /** Character-space rotation of every bone (BONES order). */
  readonly rot: THREE.Quaternion[] = BONES.map(() => new THREE.Quaternion());
  /** Character-space position of the hips joint. */
  readonly hips = new THREE.Vector3();
  /** How closed each hand is (left, right): 0 flat as modelled, 1 a fist. */
  readonly curl: [number, number] = [0, 0];

  copy(o: Pose): this {
    for (let i = 0; i < BONE_COUNT; i++) this.rot[i]!.copy(o.rot[i]!);
    this.hips.copy(o.hips);
    this.curl[0] = o.curl[0];
    this.curl[1] = o.curl[1];
    return this;
  }

  /** Blend toward another pose (t = 0 keeps this pose). */
  blend(o: Pose, t: number): this {
    if (t <= 0) return this;
    if (t >= 1) return this.copy(o);
    for (let i = 0; i < BONE_COUNT; i++) this.rot[i]!.slerp(o.rot[i]!, t);
    this.hips.lerp(o.hips, t);
    this.curl[0] += (o.curl[0] - this.curl[0]) * t;
    this.curl[1] += (o.curl[1] - this.curl[1]) * t;
    return this;
  }

  get(bone: BoneName): THREE.Quaternion {
    return this.rot[BONE_INDEX[bone]]!;
  }
}

/** Bind-pose data in three.js form, computed once per rig. */
export class BindData {
  /** Bind joint positions (character space). */
  readonly joint: THREE.Vector3[];
  /** Offset of every joint from its parent's joint (bind, character space). */
  readonly offset: THREE.Vector3[];
  readonly parent: Int8Array = PARENT_INDEX;

  constructor(readonly rig: Rig) {
    this.joint = BONES.map((b) => new THREE.Vector3(...rig.joints[b]));
    this.offset = BONES.map((_, i) => {
      const p = PARENT_INDEX[i]!;
      return p < 0 ? this.joint[i]!.clone() : this.joint[i]!.clone().sub(this.joint[p]!);
    });
  }

  j(bone: BoneName): THREE.Vector3 {
    return this.joint[BONE_INDEX[bone]]!;
  }
}

/**
 * Forward kinematics: posed joint positions (character space) for a pose. Bones are listed
 * parent-first in BONES, so one pass suffices.
 */
export function solveJoints(bind: BindData, pose: Pose, out: THREE.Vector3[]): THREE.Vector3[] {
  for (let i = 0; i < BONE_COUNT; i++) {
    const p = bind.parent[i]!;
    if (p < 0) out[i]!.copy(pose.hips);
    else out[i]!.copy(bind.offset[i]!).applyQuaternion(pose.rot[p]!).add(out[p]!);
  }
  return out;
}

export function makeJointArray(): THREE.Vector3[] {
  return BONES.map(() => new THREE.Vector3());
}
