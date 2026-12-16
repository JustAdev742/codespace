import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { DEFAULT_APPEARANCE } from '../../core/contracts';
import { Animator, type FootstepEvent, type LocomotionInput } from './animator';
import { solveJoints, makeJointArray } from './pose';
import { BONE_INDEX, buildRig } from './rig';

const DT = 1 / 60;

function input(over: Partial<LocomotionInput> = {}): LocomotionInput {
  return {
    dt: DT, position: new THREE.Vector3(), heading: 0, velocity: new THREE.Vector3(), grounded: true,
    swimming: false, crouch: 0, lookYaw: 0, lookPitch: 0, ...over,
  };
}

/** World position of a character-space point. */
function toWorld(p: THREE.Vector3, root: THREE.Vector3, rootY: number, heading: number): THREE.Vector3 {
  const c = Math.cos(heading), s = Math.sin(heading);
  // character → world is a rotation of -heading about +y.
  return new THREE.Vector3(root.x + p.x * c - p.z * s, rootY + p.y, root.z + p.x * s + p.z * c);
}

function simulate(opts: { speed: number; seconds: number; heading?: number; turnRate?: number; crouch?: number; settle?: number; accel?: number }) {
  const rig = buildRig(DEFAULT_APPEARANCE);
  const anim = new Animator(rig);
  const steps: FootstepEvent[] = [];
  anim.onFootstep = (e) => steps.push(e);
  const pos = new THREE.Vector3();
  let heading = opts.heading ?? 0;
  const joints = makeJointArray();
  const frames: { ankleErr: number[]; hipsY: number; planted: boolean[]; footWorld: THREE.Vector3[]; heel: THREE.Vector3[]; ball: THREE.Vector3[]; pitch: number[]; nan: boolean }[] = [];
  const heelZ = 0.034 * rig.dims.height;
  const turnFrames = Math.round(opts.seconds / DT);
  for (let i = 0; i < turnFrames + Math.round((opts.settle ?? 0) / DT); i++) {
    if (i < turnFrames) heading += (opts.turnRate ?? 0) * DT;
    // Characters accelerate like the controller does (default 9 m/s²) unless told otherwise.
    const sp = Math.min(opts.speed, (i + 1) * DT * (opts.accel ?? 9));
    const v = new THREE.Vector3(Math.sin(heading), 0, -Math.cos(heading)).multiplyScalar(sp);
    pos.addScaledVector(v, DT);
    const pose = anim.update(input({ position: pos.clone(), heading, velocity: v, crouch: opts.crouch ?? 0 }));
    solveJoints(anim.bind, pose, joints);
    const feet = anim.feet();
    const ankleErr: number[] = [];
    const footWorld: THREE.Vector3[] = [];
    const heels: THREE.Vector3[] = [];
    const balls: THREE.Vector3[] = [];
    for (const f of feet) {
      const foot = BONE_INDEX[f.side === 'L' ? 'footL' : 'footR'];
      const j = joints[foot]!;
      const w = toWorld(j, pos, anim.rootY, heading);
      footWorld.push(w);
      ankleErr.push(w.distanceTo(f.ankle));
      // The parts of the foot that touch the ground: heel (heel strike) and ball (toe-off).
      balls.push(toWorld(joints[BONE_INDEX[f.side === 'L' ? 'toeL' : 'toeR']]!, pos, anim.rootY, heading));
      const heel = new THREE.Vector3(0, -rig.joints.footL[1], heelZ).applyQuaternion(pose.rot[foot]!).add(j);
      heels.push(toWorld(heel, pos, anim.rootY, heading));
    }
    let nan = false;
    for (const q of pose.rot) if (!Number.isFinite(q.x + q.y + q.z + q.w)) nan = true;
    frames.push({ ankleErr, hipsY: pose.hips.y, planted: feet.map((f) => f.planted), footWorld, heel: heels, ball: balls, pitch: feet.map((f) => f.pitch), nan });
  }
  return { anim, steps, frames, rig };
}

describe('procedural locomotion', () => {
  it('walks with alternating planted feet that reach their targets', () => {
    const { steps, frames, rig } = simulate({ speed: 1.4, seconds: 6 });
    expect(frames.some((f) => f.nan)).toBe(false);
    const walkSteps = steps.filter((s) => s.kind === 'step');
    // ~0.93 cycles/s → ~1.86 steps/s.
    expect(walkSteps.length).toBeGreaterThan(9);
    expect(walkSteps.length).toBeLessThan(13);
    for (let i = 1; i < walkSteps.length; i++) expect(walkSteps[i]!.side).not.toBe(walkSteps[i - 1]!.side);
    // Walking always keeps at least one foot on the ground.
    expect(frames.slice(30).every((f) => f.planted[0] || f.planted[1])).toBe(true);
    // Planted feet are reached exactly; swinging feet may end a few cm short of a
    // forward reach (the leg is then simply straight).
    const planted = frames.slice(30).flatMap((f) => f.ankleErr.filter((_, s) => f.planted[s]));
    const swinging = frames.slice(30).flatMap((f) => f.ankleErr.filter((_, s) => !f.planted[s]));
    expect(Math.max(...planted)).toBeLessThan(0.006);
    expect(Math.max(...swinging)).toBeLessThan(0.06);
    // Pelvis stays near standing height (bob and stride drop only).
    const hipsBind = rig.joints.hips[1];
    for (const f of frames.slice(30)) {
      expect(f.hipsY).toBeGreaterThan(hipsBind - 0.11);
      expect(f.hipsY).toBeLessThan(hipsBind + 0.03);
    }
  });

  it('keeps planted feet fixed in the world (no foot sliding)', () => {
    for (const speed of [1.4, 4.4]) {
      const { frames } = simulate({ speed, seconds: 4 });
      let maxSlide = 0;
      for (let i = 31; i < frames.length; i++) {
        for (let s = 0; s < 2; s++) {
          if (!frames[i]!.planted[s] || !frames[i - 1]!.planted[s]) continue;
          // The ankle rolls over heel and ball; the point on the ground never slides.
          const p0 = frames[i - 1]!.pitch[s]!, p1 = frames[i]!.pitch[s]!;
          const key = p0 >= 0 && p1 >= 0 ? 'heel' : p0 <= 0 && p1 <= 0 ? 'ball' : null;
          if (!key) continue;
          const a = frames[i]![key][s]!, b = frames[i - 1]![key][s]!;
          maxSlide = Math.max(maxSlide, Math.hypot(a.x - b.x, a.z - b.z));
        }
      }
      expect(maxSlide).toBeLessThan(0.004);
    }
  });

  it('runs with a flight phase and sprints with longer strides', () => {
    const run = simulate({ speed: 4.4, seconds: 4 });
    expect(run.frames.slice(60).some((f) => !f.planted[0] && !f.planted[1])).toBe(true);
    const sprint = simulate({ speed: 7, seconds: 4 });
    const runSteps = run.steps.filter((s) => s.kind === 'step').length;
    const sprintSteps = sprint.steps.filter((s) => s.kind === 'step').length;
    // Sprint: faster cadence but far less than proportionally (longer strides).
    expect(sprintSteps).toBeGreaterThan(runSteps);
    expect(sprintSteps / runSteps).toBeLessThan(7 / 4.4);
    const sprintPlanted = sprint.frames.slice(60).flatMap((f) => f.ankleErr.filter((_, s) => f.planted[s]));
    expect(Math.max(...sprintPlanted)).toBeLessThan(0.006);
    // Hips stay high while sprinting (no collapse).
    expect(Math.min(...sprint.frames.slice(60).map((f) => f.hipsY))).toBeGreaterThan(sprint.rig.joints.hips[1] - 0.16);
  });

  it('steps to correct the feet when turning on the spot', () => {
    const { steps, anim } = simulate({ speed: 0, seconds: 2, turnRate: Math.PI / 2, settle: 1.5 });
    expect(steps.filter((s) => s.kind === 'scuff').length).toBeGreaterThan(2);
    // After the turn the feet settle, planted, close to the rest stance under the hips.
    const feet = anim.feet();
    expect(feet.every((f) => f.planted)).toBe(true);
    const gap = feet[0]!.origin.distanceTo(feet[1]!.origin);
    expect(gap).toBeGreaterThan(0.1);
    expect(gap).toBeLessThan(0.35);
  });

  it('recovers when launched into a sprint instantly', () => {
    const { frames } = simulate({ speed: 7, seconds: 2, accel: 1e6 });
    expect(frames.some((f) => f.nan)).toBe(false);
    const late = frames.slice(30).flatMap((f) => f.ankleErr.filter((_, s) => f.planted[s]));
    expect(Math.max(...late)).toBeLessThan(0.006);
  });

  it('stands still without stepping', () => {
    const { steps, frames } = simulate({ speed: 0, seconds: 3 });
    expect(steps.length).toBe(0);
    expect(frames.every((f) => f.planted[0] && f.planted[1])).toBe(true);
  });

  it('crouch-walks lower without losing the feet', () => {
    const { frames, rig } = simulate({ speed: 1.3, seconds: 4, crouch: 1 });
    const hipsBind = rig.joints.hips[1];
    expect(frames.at(-1)!.hipsY).toBeLessThan(hipsBind - 0.15);
    expect(Math.max(...frames.slice(60).flatMap((f) => f.ankleErr.filter((_, s) => f.planted[s])))).toBeLessThan(0.006);
  });
});
