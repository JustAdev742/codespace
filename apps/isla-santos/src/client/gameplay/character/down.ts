/**
 * Going down: a procedural collapse from any pose to lying on the ground.
 *
 * Character space (x right, y up, facing -z). A body shot from the front falls backward and
 * ends on its back with the head toward +z; shot from behind it falls forward onto its front.
 * The fall turns the whole body about the feet while the knees give way, so the hips drop
 * faster than a stiff plank would; the limbs relax into an untidy rest pose (arms out, one knee
 * up, head rolled aside) rather than a rigid line.
 *
 * This is an animation, not a ragdoll: it ignores walls and slopes (the avatar tilts the lying
 * body to the ground under it). A physical ragdoll is a later upgrade.
 */
import * as THREE from 'three';
import type { BindData, Pose } from './pose';
import { BONE_INDEX as BI, BONES } from './rig';

export interface DownInput {
  /** Seconds since the body started to fall. */
  time: number;
  /** True: falls backward and lies face up. False: falls forward, face down. */
  supine: boolean;
}

/** Seconds from standing to lying. */
export const DOWN_TIME = 0.72;

const X = new THREE.Vector3(1, 0, 0), Y = new THREE.Vector3(0, 1, 0), Z = new THREE.Vector3(0, 0, 1);
const _q = new THREE.Quaternion(), _l = new THREE.Quaternion(), _base = new THREE.Quaternion();
const rx = (a: number) => new THREE.Quaternion().setFromAxisAngle(X, a);
const ry = (a: number) => new THREE.Quaternion().setFromAxisAngle(Y, a);
const rz = (a: number) => new THREE.Quaternion().setFromAxisAngle(Z, a);
const D = Math.PI / 180;

/** Per-bone rotation in the bind frame, applied before the whole-body turn. */
function restPose(supine: boolean): THREE.Quaternion[] {
  const local = BONES.map(() => new THREE.Quaternion());
  const set = (b: number, q: THREE.Quaternion) => local[b]!.copy(q);
  if (supine) {
    // On the back: arms out from the sides and bent, left knee up, head rolled to the right.
    set(BI.spine, rz(3 * D));
    set(BI.chest, rz(5 * D));
    set(BI.neck, ry(-14 * D));
    set(BI.head, ry(-32 * D).multiply(rx(8 * D)));
    set(BI.upperArmL, rz(-38 * D));
    set(BI.forearmL, rz(-38 * D).multiply(rx(34 * D)));
    set(BI.handL, rz(-38 * D).multiply(rx(40 * D)));
    set(BI.upperArmR, rz(20 * D).multiply(rx(6 * D)));
    set(BI.forearmR, rz(48 * D).multiply(rx(18 * D)));
    set(BI.handR, rz(52 * D).multiply(rx(20 * D)));
    // Left knee up with the foot planted (each angle is from the lying body's line, not from
    // the parent bone): the shin comes down as far as the thigh rose, the sole meets the ground.
    set(BI.thighL, rz(-9 * D).multiply(rx(38 * D)));
    set(BI.shinL, rz(-9 * D).multiply(rx(-42 * D)));
    set(BI.footL, rz(-9 * D).multiply(rx(-72 * D)));
    set(BI.toeL, rz(-9 * D).multiply(rx(-72 * D)));
    set(BI.thighR, rz(7 * D).multiply(ry(-18 * D)));
    set(BI.shinR, rz(7 * D).multiply(ry(-24 * D)));
    set(BI.footR, ry(-40 * D).multiply(rx(18 * D)));
    set(BI.toeR, ry(-40 * D).multiply(rx(18 * D)));
  } else {
    // On the front: arms up beside the head, head turned to the left, legs a little apart.
    set(BI.chest, rz(-4 * D));
    set(BI.neck, ry(30 * D));
    set(BI.head, ry(68 * D));
    set(BI.upperArmL, rz(-62 * D));
    set(BI.forearmL, rz(-118 * D));
    set(BI.handL, rz(-124 * D));
    set(BI.upperArmR, rz(48 * D));
    set(BI.forearmR, rz(74 * D));
    set(BI.handR, rz(78 * D));
    set(BI.thighL, rz(-8 * D));
    set(BI.shinL, rz(-8 * D).multiply(rx(-10 * D)));
    set(BI.footL, rz(-8 * D).multiply(rx(48 * D)).multiply(ry(20 * D)));
    set(BI.toeL, rz(-8 * D).multiply(rx(48 * D)).multiply(ry(20 * D)));
    set(BI.thighR, rz(12 * D));
    set(BI.shinR, rz(16 * D).multiply(rx(-6 * D)));
    set(BI.footR, rz(16 * D).multiply(rx(52 * D)).multiply(ry(-24 * D)));
    set(BI.toeR, rz(16 * D).multiply(rx(52 * D)).multiply(ry(-24 * D)));
  }
  return local;
}

const REST = { supine: restPose(true), prone: restPose(false) };

/**
 * Blend `pose` toward lying down. Returns how far down the body is, 0..1 (1 = at rest).
 */
export function applyDown(pose: Pose, bind: BindData, d: DownInput): number {
  const t = Math.min(1, Math.max(0, d.time / DOWN_TIME));
  if (t <= 0) return 0;
  // Gravity-like: slow start, fast finish.
  const fall = t * t * (3 - 2 * t) * (0.55 + 0.45 * t);
  const sign = d.supine ? 1 : -1;
  const angle = (Math.PI / 2) * fall * sign;
  _base.setFromAxisAngle(X, angle);
  const rest = d.supine ? REST.supine : REST.prone;
  // Limbs relax into the rest pose over the second half of the fall.
  const relax = Math.min(1, Math.max(0, (t - 0.25) / 0.75));
  const w = Math.min(1, t * 2.2);
  for (let i = 0; i < rest.length; i++) {
    _l.identity().slerp(rest[i]!, relax);
    _q.copy(_base).multiply(_l);
    pose.rot[i]!.slerp(_q, w);
  }
  // Hands let go: whatever they held, they end half open.
  pose.curl[0] += (0.3 - pose.curl[0]) * w * relax;
  pose.curl[1] += (0.35 - pose.curl[1]) * w * relax;
  // Hips: an arc about the feet whose radius shortens as the knees give way.
  const hipH = bind.joint[BI.hips]!.y;
  const r = hipH * (1 - 0.3 * Math.sin(Math.PI * Math.min(1, t * 1.15)));
  const a = Math.abs(angle);
  const floor = hipH * 0.115;
  const y = Math.max(floor, r * Math.cos(a));
  const z = sign * hipH * 0.98 * Math.sin(a) * (0.75 + 0.25 * fall);
  pose.hips.set(pose.hips.x * (1 - w), pose.hips.y + (y - pose.hips.y) * w, pose.hips.z + (z - pose.hips.z) * w);
  return fall;
}
