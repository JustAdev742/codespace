/**
 * Small IK and frame helpers for procedural animation (character space, metres).
 */
import * as THREE from 'three';

const _m = new THREE.Matrix4();
const _a0 = new THREE.Vector3(), _r0 = new THREE.Vector3(), _c0 = new THREE.Vector3();
const _a1 = new THREE.Vector3(), _r1 = new THREE.Vector3(), _c1 = new THREE.Vector3();
const _b0 = new THREE.Matrix4(), _b1 = new THREE.Matrix4();

/**
 * Rotation taking a bind frame to a target frame. Each frame is a primary axis (the bone
 * direction) and a reference direction (bend or twist reference) orthogonalised against it.
 */
export function frameRotation(bindAxis: THREE.Vector3, bindRef: THREE.Vector3, axis: THREE.Vector3, ref: THREE.Vector3, out: THREE.Quaternion): THREE.Quaternion {
  orthoBasis(bindAxis, bindRef, _a0, _r0, _c0);
  orthoBasis(axis, ref, _a1, _r1, _c1);
  _b0.makeBasis(_a0, _r0, _c0);
  _b1.makeBasis(_a1, _r1, _c1);
  // R = B1 * B0^T
  _m.copy(_b0).transpose();
  _m.premultiply(_b1);
  return out.setFromRotationMatrix(_m);
}

function orthoBasis(axis: THREE.Vector3, ref: THREE.Vector3, a: THREE.Vector3, r: THREE.Vector3, c: THREE.Vector3): void {
  a.copy(axis).normalize();
  r.copy(ref).addScaledVector(a, -ref.dot(a));
  if (r.lengthSq() < 1e-10) {
    // Reference parallel to the axis: pick any perpendicular.
    r.set(Math.abs(a.y) < 0.9 ? 0 : 1, Math.abs(a.y) < 0.9 ? 1 : 0, 0).addScaledVector(a, -(Math.abs(a.y) < 0.9 ? a.y : a.x));
  }
  r.normalize();
  c.crossVectors(a, r);
}

const _dir = new THREE.Vector3(), _pole = new THREE.Vector3();

/**
 * Two-bone IK: given a root joint, a target for the end joint, the two segment lengths and a
 * pole direction (where the middle joint should point), writes the middle joint and the
 * reachable end position. Returns how far the target was out of reach (m, 0 if reachable).
 */
export function solveTwoBone(root: THREE.Vector3, target: THREE.Vector3, l1: number, l2: number, pole: THREE.Vector3, outMid: THREE.Vector3, outEnd: THREE.Vector3): number {
  _dir.subVectors(target, root);
  let d = _dir.length();
  const maxD = (l1 + l2) * 0.9995;
  const minD = Math.abs(l1 - l2) + 1e-4;
  const excess = Math.max(0, d - maxD);
  if (d < 1e-6) _dir.set(0, -1, 0);
  else _dir.divideScalar(d);
  d = Math.min(maxD, Math.max(minD, d));
  const a = (l1 * l1 - l2 * l2 + d * d) / (2 * d);
  const h = Math.sqrt(Math.max(0, l1 * l1 - a * a));
  _pole.copy(pole).addScaledVector(_dir, -pole.dot(_dir));
  if (_pole.lengthSq() < 1e-10) _pole.set(0, 0, -1).addScaledVector(_dir, -_dir.z * -1);
  _pole.normalize();
  outMid.copy(root).addScaledVector(_dir, a).addScaledVector(_pole, h);
  outEnd.copy(root).addScaledVector(_dir, d);
  return excess;
}

/** Quaternion from yaw (about +y), pitch (about +x) and roll (about -z, forward axis), applied yaw→pitch→roll. */
export function yawPitchRoll(yaw: number, pitch: number, roll: number, out: THREE.Quaternion): THREE.Quaternion {
  _e.set(pitch, yaw, roll, 'YXZ');
  return out.setFromEuler(_e);
}
const _e = new THREE.Euler();

export function damp(current: number, target: number, rate: number, dt: number): number {
  return target + (current - target) * Math.exp(-rate * dt);
}

export function smoothstep01(t: number): number {
  const x = Math.min(1, Math.max(0, t));
  return x * x * (3 - 2 * x);
}

/** Wrap an angle to (-PI, PI]. */
export function wrapAngle(a: number): number {
  a = (a + Math.PI) % (2 * Math.PI);
  if (a < 0) a += 2 * Math.PI;
  return a - Math.PI;
}
