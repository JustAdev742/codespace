/**
 * Retargeting the animator onto shipped Meshy assets (real GLBs from public/models/characters).
 *
 * The animator solves IK on a rig built from the asset's own bind skeleton, so after the
 * retarget the asset's joints must sit exactly where the animator put them: feet planted,
 * no sliding, no stretch, for every model and gait.
 */
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/examples/jsm/libs/meshopt_decoder.module.js';
import { describe, expect, it } from 'vitest';
import { Animator } from './animator';
import { makeJointArray, solveJoints } from './pose';
import { CHARACTER_ASSETS, characterAsset } from './catalog';
import { BONE_INDEX, type BoneName } from './rig';
import { analyseSkeletal, MIXAMO_BONES, SkeletalCharacter, baseBoneName } from './skeletal';

const dir = fileURLToPath(new URL('../../../../public/models/characters/', import.meta.url));

async function load(id: string): Promise<SkeletalCharacter> {
  const buf = readFileSync(`${dir}${id}.glb`);
  const ab = buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength);
  const loader = new GLTFLoader().setMeshoptDecoder(MeshoptDecoder);
  // Node has no image decoder: textures fail to load (logged and skipped), geometry and
  // skeleton do not. GLTFLoader reaches for `self.URL` on the way.
  (globalThis as { self?: unknown }).self ??= globalThis;
  const origError = console.error;
  const origWarn = console.warn;
  console.error = () => undefined;
  console.warn = () => undefined;
  try {
    const gltf = await loader.parseAsync(ab, '');
    const t = analyseSkeletal(id, gltf.scene, characterAsset(id));
    return new SkeletalCharacter(t, gltf.scene);
  } finally {
    console.error = origError;
    console.warn = origWarn;
  }
}

function bone(c: SkeletalCharacter, b: BoneName): THREE.Bone {
  return c.bones.find((x) => baseBoneName(x.name) === MIXAMO_BONES[b])!;
}

interface Sample { hips: number; ankleErr: number; kneeErr: number; handErr: number }

/** Run the animator at `speed` and compare asset joints with the animator's joints. */
function run(c: SkeletalCharacter, speed: number, seconds: number): Sample[] {
  const anim = new Animator(c.rig);
  const pos = new THREE.Vector3();
  const vel = new THREE.Vector3();
  const out: Sample[] = [];
  const dt = 1 / 60;
  let v = 0;
  const wp = new THREE.Vector3();
  const fk = makeJointArray();
  for (let f = 0; f < seconds / dt; f++) {
    v = Math.min(speed, v + 9 * dt);
    vel.set(0, 0, -v);
    pos.addScaledVector(vel, dt);
    const pose = anim.update({ dt, position: pos, heading: 0, velocity: vel, grounded: true, swimming: false, crouch: 0, lookYaw: 0, lookPitch: 0 });
    c.applyPose(pose);
    c.root.position.set(0, 0, 0);
    c.root.rotation.y = 0;
    c.root.updateMatrixWorld(true);
    // Animator joints (character space) by forward kinematics.
    const joints = solveJoints(anim.bind, pose, fk);
    const err = (b: BoneName) => bone(c, b).getWorldPosition(wp).distanceTo(joints[BONE_INDEX[b]]!);
    out.push({
      hips: pose.hips.y,
      ankleErr: Math.max(err('footL'), err('footR')),
      kneeErr: Math.max(err('shinL'), err('shinR')),
      handErr: Math.max(err('handL'), err('handR')),
    });
  }
  return out;
}

describe('skeletal retarget (shipped Meshy assets)', () => {
  it('every catalogue model loads with a sane rig', async () => {
    for (const a of CHARACTER_ASSETS) {
      const c = await load(a.id);
      const d = c.rig.dims;
      expect(d.height).toBeCloseTo(a.height, 5);
      // Hip joint (thigh) between 45 % and 56 % of the height; feet on the ground.
      const hip = c.rig.joints.thighL[1] / d.height;
      expect(hip).toBeGreaterThan(0.45);
      expect(hip).toBeLessThan(0.56);
      expect(c.rig.joints.toeL[1]).toBeLessThan(0.08);
      // Character space: facing -z (toes ahead of ankles), left on -x.
      expect(c.rig.joints.toeL[2]).toBeLessThan(c.rig.joints.footL[2]);
      expect(c.rig.joints.upperArmL[0]).toBeLessThan(0);
      expect(d.handClear![0]).toBeGreaterThan(d.hipHalfWidth);
    }
  });

  it('asset joints follow the animator exactly (walk, run, sprint)', async () => {
    const c = await load('protag-f');
    for (const speed of [1.4, 4.4, 7]) {
      const s = run(c, speed, 4).slice(60);
      const maxAnkle = Math.max(...s.map((x) => x.ankleErr));
      const maxKnee = Math.max(...s.map((x) => x.kneeErr));
      expect(maxAnkle, `ankle error at ${speed} m/s`).toBeLessThan(0.002);
      expect(maxKnee, `knee error at ${speed} m/s`).toBeLessThan(0.002);
      // Arms hang from the chest, which Spine1's blend moves by a few millimetres.
      expect(Math.max(...s.map((x) => x.handErr)), `hand error at ${speed} m/s`).toBeLessThan(0.02);
    }
  });

  it('keeps the pelvis up through every gait on every model', async () => {
    // Generated skeletons have shorter legs and higher ankles than the body the gait table
    // was tuned on; the gait scales to the leg (Froude) and balances the stance so the hips
    // never sink into a crouch. Lowest pelvis height over the cycle, as a share of standing.
    // (Feet with a low ankle and a short lever to the ball, such as senior-m's loafers, gain
    // little height rolling onto the toes and run a little lower: 0.87.)
    for (const a of CHARACTER_ASSETS) {
      const c = await load(a.id);
      const bind = c.rig.joints.hips[1];
      for (const speed of [1.4, 2.2, 3.2, 4.4, 7]) {
        const s = run(c, speed, 4).slice(90);
        const min = Math.min(...s.map((x) => x.hips)) / bind;
        expect(min, `${a.id} at ${speed} m/s`).toBeGreaterThan(0.86);
      }
    }
  });

  it('both feet take equal turns: every model, speed and frame rate, also after the speed changes', async () => {
    // A foot that missed its turn (it was in the air when its time came, or its time moved with
    // the speed) used to be dragged until it was left behind, stepped late and missed the next
    // turn too: a limp with one long and one short stance, and hips that sank for the long one.
    // Speed, acceleration (m/s²) and seconds to hold; the last second and a half of each hold
    // is measured as the settled gait.
    const profile: [number, number, number][] = [[2.2, 9, 4], [5, 4, 3], [1.4, 6, 4.5], [7, 12, 3], [3.2, 20, 3], [0, 8, 1.5], [4.4, 30, 3], [7, 30, 3], [1.4, 30, 4.5]];
    for (const a of CHARACTER_ASSETS) {
      const c = await load(a.id);
      const bind = c.rig.joints.hips[1];
      for (const hz of [30, 60, 144]) {
        const anim = new Animator(c.rig);
        const pos = new THREE.Vector3(), vel = new THREE.Vector3();
        const dt = 1 / hz;
        let v = 0, time = 0, lowest = 1;
        const was = [true, true], since = [0, 0];
        for (const [target, acc, hold] of profile) {
          const label = `${a.id} at ${hz} Hz, ${target} m/s`;
          const stance: number[][] = [[], []];
          let settled = -1, low = 1;
          for (;;) {
            v = v < target ? Math.min(target, v + acc * dt) : Math.max(target, v - acc * dt);
            if (v === target && settled < 0) settled = time;
            vel.set(0, 0, -v);
            pos.addScaledVector(vel, dt);
            const pose = anim.update({ dt, position: pos, heading: 0, velocity: vel, grounded: true, swimming: false, crouch: 0, lookYaw: 0, lookPitch: 0 });
            time += dt;
            lowest = Math.min(lowest, pose.hips.y / bind);
            const steady = settled >= 0 && time - settled > 1.5;
            if (steady) low = Math.min(low, pose.hips.y / bind);
            anim.feet().forEach((f, k) => {
              if (f.planted === was[k]) return;
              if (!f.planted && steady && since[k]! - settled > 1.2) stance[k]!.push(time - since[k]!);
              was[k] = f.planted;
              since[k] = time;
            });
            if (settled >= 0 && time - settled >= hold) break;
          }
          if (target === 0) continue;
          const all = [...stance[0]!, ...stance[1]!];
          expect(stance[0]!.length, `${label}: left steps`).toBeGreaterThan(0);
          expect(stance[1]!.length, `${label}: right steps`).toBeGreaterThan(0);
          // Stances differ by the frame they start and end on, or by a twentieth of a stance
          // where frames are short (a slow walk at 144 Hz is still settling by 3 frames in 87).
          const spread = Math.max(...all) - Math.min(...all), mean = all.reduce((x, y) => x + y, 0) / all.length;
          expect(spread, `${label}: stance times differ by ${(spread * hz).toFixed(1)} frames of ${(mean * hz).toFixed(1)}`).toBeLessThan(Math.max(2.5 / hz, 0.05 * mean));
          expect(low, `${label}: settled pelvis`).toBeGreaterThan(0.85);
        }
        // The changes themselves: a sudden start or stop may dip the hips for a step, not drop them.
        expect(lowest, `${a.id} at ${hz} Hz: lowest pelvis through the changes`).toBeGreaterThan(0.72);
      }
    }
  });
});
