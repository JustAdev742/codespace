import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { DEFAULT_APPEARANCE } from '../../core/contracts';
import { weaponDef } from '../../../shared/content/weapons';
import { Animator, type LocomotionInput } from './animator';
import type { HoldInput } from './hold';
import { makeJointArray, solveJoints } from './pose';
import { BONE_INDEX, buildRig } from './rig';

const DT = 1 / 60;

function holdFor(id: string, over: Partial<HoldInput> = {}): HoldInput {
  const d = weaponDef(id)!;
  return {
    style: d.hold === 'pistol' ? 'pistol' : 'rifle', weight: 1, raise: 1, yaw: 0, pitch: 0, kick: 0,
    grip: d.grip, support: d.support, supportGrip: d.supportGrip, stock: d.stock, ...over,
  };
}

function run(hold: HoldInput, frames = 30, over: Partial<LocomotionInput> = {}) {
  const rig = buildRig(DEFAULT_APPEARANCE);
  const anim = new Animator(rig);
  const inp: LocomotionInput = {
    dt: DT, position: new THREE.Vector3(), heading: 0, velocity: new THREE.Vector3(), grounded: true,
    swimming: false, crouch: 0, lookYaw: 0, lookPitch: 0, hold, ...over,
  };
  for (let i = 0; i < frames; i++) anim.update(inp);
  const joints = solveJoints(anim.bind, anim.pose, makeJointArray());
  return { anim, rig, joints };
}

/** A weapon-frame point in character space. */
function at(m: THREE.Matrix4, p: readonly [number, number, number]): THREE.Vector3 {
  return new THREE.Vector3(...p).applyMatrix4(m);
}

describe('HoldSolver', () => {
  for (const id of ['weapon:viper_9mm', 'weapon:warden_45', 'weapon:hornet_smg', 'weapon:breaker_12', 'weapon:tern_ar', 'weapon:longreach_308']) {
    it(`${id}: both hands reach the weapon and it points along the aim`, () => {
      const { anim } = run(holdFor(id));
      const m = anim.weapon!;
      expect(m).not.toBeNull();
      const s = anim.holdSolver!;
      expect(s.miss[1]).toBeLessThan(0.005);
      expect(s.miss[0]).toBeLessThan(0.005);
      // The right palm is within a few centimetres of the grip (the palm sits on its right side).
      expect(s.palms[1]!.distanceTo(at(m, [0, 0, 0]))).toBeLessThan(0.05);
      // Barrel along the aim (straight ahead).
      const fwd = new THREE.Vector3(0, 0, -1).transformDirection(m);
      expect(fwd.dot(new THREE.Vector3(0, 0, -1))).toBeGreaterThan(0.99);
    });
  }

  it('the posed skeleton matches the IK: the wrist joint is where the solver put it', () => {
    const { anim, joints } = run(holdFor('weapon:tern_ar'));
    const s = anim.holdSolver!;
    // Palm = wrist joint moved along the hand; recompute from FK and compare.
    const wristR = joints[BONE_INDEX.handR]!;
    expect(wristR.distanceTo(s.palms[1]!)).toBeLessThan(0.12);
    expect(wristR.distanceTo(s.palms[1]!)).toBeGreaterThan(0.04);
  });

  it('a shouldered stock sits at the right shoulder', () => {
    const { anim, joints } = run(holdFor('weapon:tern_ar'));
    const butt = at(anim.weapon!, weaponDef('weapon:tern_ar')!.stock!);
    const shoulder = joints[BONE_INDEX.upperArmR]!;
    expect(butt.distanceTo(shoulder)).toBeLessThan(0.12);
  });

  it('aiming up and to the side turns the weapon and keeps the hands on it', () => {
    for (const [yaw, pitch] of [[0.5, 0.4], [-0.4, -0.5], [0, 0.9]] as const) {
      const { anim } = run(holdFor('weapon:hornet_smg', { yaw, pitch }));
      const m = anim.weapon!;
      const fwd = new THREE.Vector3(0, 0, -1).transformDirection(m);
      const want = new THREE.Vector3(Math.sin(yaw) * Math.cos(pitch), Math.sin(pitch), -Math.cos(yaw) * Math.cos(pitch));
      expect(fwd.dot(want)).toBeGreaterThan(0.99);
      expect(anim.holdSolver!.miss[1]).toBeLessThan(0.01);
    }
  });

  it('lowered, the muzzle points down', () => {
    for (const id of ['weapon:viper_9mm', 'weapon:tern_ar']) {
      const { anim } = run(holdFor(id, { raise: 0 }));
      const fwd = new THREE.Vector3(0, 0, -1).transformDirection(anim.weapon!);
      expect(fwd.y).toBeLessThan(-0.5);
    }
  });

  it('kick lifts the muzzle and the layer is off at weight 0', () => {
    const calm = run(holdFor('weapon:warden_45')).anim.weapon!.clone();
    const kicked = run(holdFor('weapon:warden_45', { kick: 1 })).anim.weapon!;
    const up0 = new THREE.Vector3(0, 0, -1).transformDirection(calm).y;
    const up1 = new THREE.Vector3(0, 0, -1).transformDirection(kicked).y;
    expect(up1).toBeGreaterThan(up0 + 0.15);
    expect(run(holdFor('weapon:warden_45', { weight: 0 })).anim.weapon).toBeNull();
  });

  it('walking with a weapon keeps the pose finite and the hands on it', () => {
    const { anim } = run(holdFor('weapon:tern_ar', { raise: 1 }), 120, { velocity: new THREE.Vector3(0, 0, -1.6) });
    for (const q of anim.pose.rot) expect(Number.isFinite(q.x + q.y + q.z + q.w)).toBe(true);
    expect(anim.holdSolver!.miss[1]).toBeLessThan(0.01);
  });
  it('hands hang loosely, close on a weapon by its weight, and make fists for a punch', () => {
    const rig = buildRig(DEFAULT_APPEARANCE);
    const base: LocomotionInput = { dt: DT, position: new THREE.Vector3(), heading: 0, velocity: new THREE.Vector3(), grounded: true, swimming: false, crouch: 0, lookYaw: 0, lookPitch: 0 };
    const idle = new Animator(rig);
    for (let i = 0; i < 30; i++) idle.update(base);
    expect(idle.pose.curl[0]).toBeGreaterThan(0.15);
    expect(idle.pose.curl[0]).toBeLessThan(0.35);
    expect(idle.pose.curl[1]).toBeCloseTo(idle.pose.curl[0], 5);
    // Running closes them further; swimming opens them flat.
    const runner = new Animator(rig);
    const pos = new THREE.Vector3();
    for (let i = 0; i < 120; i++) runner.update({ ...base, position: pos.set(0, 0, -i * DT * 6), velocity: new THREE.Vector3(0, 0, -6) });
    expect(runner.pose.curl[1]).toBeGreaterThan(idle.pose.curl[1] + 0.15);
    const swimmer = new Animator(rig);
    for (let i = 0; i < 120; i++) swimmer.update({ ...base, grounded: false, swimming: true });
    expect(swimmer.pose.curl[1]).toBeLessThan(0.08);
    // Holding: the right hand on the grip, the left by its kind of support; half drawn, halfway.
    const held = run(holdFor('weapon:tern_ar')).anim.pose.curl;
    expect(held[1]).toBeCloseTo(0.86, 2);
    expect(held[0]).toBeCloseTo(0.62, 2);
    expect(run(holdFor('weapon:hornet_smg')).anim.pose.curl[0]).toBeCloseTo(0.85, 2);
    const half = run(holdFor('weapon:viper_9mm', { weight: 0.5 })).anim.pose.curl;
    expect(half[1]).toBeGreaterThan(idle.pose.curl[1] + 0.2);
    expect(half[1]).toBeLessThan(0.86 - 0.2);
    // A punch at the moment of the strike: both fists.
    const boxer = new Animator(rig);
    boxer.update({ ...base, punch: 0.36 });
    expect(boxer.pose.curl[0]).toBeCloseTo(1, 5);
    expect(boxer.pose.curl[1]).toBeCloseTo(1, 5);
  });

  it('weaponInHand matches the solver at full weight and stays in the hand while blending', () => {
    const { anim, joints } = run(holdFor('weapon:tern_ar'));
    const m = new THREE.Matrix4();
    expect(anim.weaponInHand(m)).toBe(true);
    const full = anim.weapon!;
    expect(at(m, [0, 0, 0]).distanceTo(at(full, [0, 0, 0]))).toBeLessThan(0.005);
    expect(at(m, [0, 0, -0.5]).distanceTo(at(full, [0, 0, -0.5]))).toBeLessThan(0.01);
    // Half weight: the weapon is not where the full-weight solve put it, but the grip is still
    // at the same place relative to the right hand joint.
    const half = run(holdFor('weapon:viper_9mm', { weight: 0.5 }));
    const h = new THREE.Matrix4();
    expect(half.anim.weaponInHand(h)).toBe(true);
    const wrist = half.joints[BONE_INDEX.handR]!;
    const grip = at(h, [0, 0, 0]);
    expect(grip.distanceTo(wrist)).toBeGreaterThan(0.03);
    expect(grip.distanceTo(wrist)).toBeLessThan(0.14);
    void joints;
  });
});
