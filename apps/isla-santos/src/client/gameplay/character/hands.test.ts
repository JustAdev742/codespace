/**
 * Hands measured from the shipped Meshy assets (real GLBs from public/models/characters):
 * every model gets a hand frame that agrees with its pose, finger joints that close the
 * fingers toward the palm, skin weights that still add up, and a grip on every weapon with
 * the palm on the grip and the knuckles clear of its front.
 */
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/examples/jsm/libs/meshopt_decoder.module.js';
import { clone as cloneSkinned } from 'three/examples/jsm/utils/SkeletonUtils.js';
import { describe, expect, it } from 'vitest';
import { WEAPON_DEFS } from '../../../shared/content/weapons';
import { Animator } from './animator';
import { CHARACTER_ASSETS, characterAsset } from './catalog';
import { KNUCKLE_SLANT, principalAxes } from './hands';
import { makeJointArray, Pose, solveJoints } from './pose';
import { BONE_INDEX } from './rig';
import { analyseSkeletal, SkeletalCharacter, type SkeletalTemplate } from './skeletal';

const dir = fileURLToPath(new URL('../../../../public/models/characters/', import.meta.url));

async function loadTemplate(id: string): Promise<SkeletalTemplate> {
  const buf = readFileSync(`${dir}${id}.glb`);
  const ab = buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength);
  const loader = new GLTFLoader().setMeshoptDecoder(MeshoptDecoder);
  // Node has no image decoder: textures fail to load (logged and skipped); geometry and the
  // skeleton do not.
  (globalThis as { self?: unknown }).self ??= globalThis;
  const origError = console.error, origWarn = console.warn;
  console.error = () => undefined;
  console.warn = () => undefined;
  try {
    const gltf = await loader.parseAsync(ab, '');
    return analyseSkeletal(id, gltf.scene, characterAsset(id));
  } finally {
    console.error = origError;
    console.warn = origWarn;
  }
}

const templates = new Map<string, Promise<SkeletalTemplate>>();
const template = (id: string) => {
  let t = templates.get(id);
  if (!t) templates.set(id, (t = loadTemplate(id)));
  return t;
};

const V = (a: readonly number[]) => new THREE.Vector3(a[0], a[1], a[2]);

/** Character-space positions of the vertices that follow a bone with at least `min` weight. */
function verticesOf(c: SkeletalCharacter, boneIndex: number, min = 0.9): THREE.Vector3[] {
  c.root.updateMatrixWorld(true);
  const out: THREE.Vector3[] = [];
  const p = new THREE.Vector3();
  for (const m of c.meshes) {
    const si = m.geometry.attributes.skinIndex!, sw = m.geometry.attributes.skinWeight!;
    for (let i = 0; i < si.count; i++) {
      let w = 0;
      for (let k = 0; k < 4; k++) if (si.getComponent(i, k) === boneIndex) w += sw.getComponent(i, k);
      if (w < min) continue;
      m.getVertexPosition(i, p);
      out.push(p.applyMatrix4(m.matrixWorld).clone());
    }
  }
  return out;
}

const centroid = (ps: THREE.Vector3[]) => ps.reduce((a, p) => a.add(p), new THREE.Vector3()).multiplyScalar(1 / Math.max(1, ps.length));

describe('principalAxes', () => {
  it('finds the axes of a stretched box', () => {
    // Covariance of points spread 3 : 2 : 1 along a rotated frame.
    const q = new THREE.Quaternion().setFromEuler(new THREE.Euler(0.4, -0.7, 0.2));
    const ax = [new THREE.Vector3(1, 0, 0), new THREE.Vector3(0, 1, 0), new THREE.Vector3(0, 0, 1)].map((v) => v.applyQuaternion(q));
    const cov = [0, 0, 0, 0, 0, 0];
    [9, 4, 1].forEach((s, i) => {
      const a = ax[i]!;
      cov[0] += s * a.x * a.x; cov[1] += s * a.x * a.y; cov[2] += s * a.x * a.z;
      cov[3] += s * a.y * a.y; cov[4] += s * a.y * a.z; cov[5] += s * a.z * a.z;
    });
    const r = principalAxes(cov);
    expect(r.map((x) => x.value)).toEqual([expect.closeTo(9, 6), expect.closeTo(4, 6), expect.closeTo(1, 6)]);
    r.forEach((x, i) => expect(Math.abs(x.axis.dot(ax[i]!))).toBeCloseTo(1, 6));
  });
});

describe('hands (shipped Meshy assets)', () => {
  it('measures every hand: fingers out along the arm, palm down or toward the body, thumb forward', async () => {
    for (const a of CHARACTER_ASSETS) {
      const t = await template(a.id);
      const hands = t.rig.hands!;
      for (const side of [0, 1] as const) {
        const h = hands[side], rep = t.handReports[side];
        const label = `${a.id} ${side === 0 ? 'left' : 'right'}`;
        expect(rep.measured, `${label}: ${rep.reason ?? ''}`).toBe(true);
        const d = V(h.dir), palm = V(h.palm), thumb = V(h.thumb);
        // Orthonormal, right-handed for the right hand and mirrored for the left.
        expect(d.length()).toBeCloseTo(1, 5);
        expect(Math.abs(d.dot(palm))).toBeLessThan(1e-5);
        expect(Math.abs(d.dot(thumb))).toBeLessThan(1e-5);
        expect(Math.abs(palm.dot(thumb))).toBeLessThan(1e-5);
        // Fingers continue the forearm (within 35 degrees), away from the body.
        const fore = V(t.rig.joints[side === 0 ? 'handL' : 'handR']).sub(V(t.rig.joints[side === 0 ? 'forearmL' : 'forearmR'])).normalize();
        expect(d.dot(fore), `${label} fingers along the forearm`).toBeGreaterThan(Math.cos((35 * Math.PI) / 180));
        // Palm: down, or toward the body for arms that hang; never up or away.
        const medial = side === 0 ? 1 : -1;
        expect(palm.y * -1 + palm.x * medial * 0.5, `${label} palm faces down or in`).toBeGreaterThan(0.5);
        // Thumbs point ahead of the body (the character faces -z).
        expect(thumb.z, `${label} thumb forward`).toBeLessThan(-0.5);
        // An adult hand is about 10.5 % of the height from the wrist to the fingertip. The
        // rigger sets the wrist joint above a watch or a band, which adds up to 3 % (jogger-f).
        expect(h.length / a.height, `${label} length`).toBeGreaterThan(0.085);
        expect(h.length / a.height, `${label} length`).toBeLessThan(0.14);
        // Where both rules apply they agree on which way the palm faces.
        if (rep.agree !== null) expect(rep.agree, `${label}: pose and thumb agree`).toBe(true);
        // The fingers were found apart in the mesh: at least three of them, a believable length.
        expect(rep.pieces, `${label} separate fingers`).toBeGreaterThanOrEqual(3);
        expect(rep.fingers / a.height, `${label} finger length`).toBeGreaterThan(0.035);
        expect(rep.fingers / a.height, `${label} finger length`).toBeLessThan(0.056);
        expect(t.hands[side], `${label} got finger joints`).not.toBeNull();
        expect(t.hands[side]!.thumb, `${label} got a thumb joint`).toBeGreaterThanOrEqual(0);
        // The middle of the palm: between the wrist and the knuckles, inside the hand.
        const c = V(h.centre).sub(V(h.wrist));
        expect(c.dot(d) / h.length, `${label} palm centre along the hand`).toBeGreaterThan(0.2);
        expect(c.dot(d) / h.length, `${label} palm centre along the hand`).toBeLessThan(0.45);
        expect(Math.abs(c.dot(palm)), `${label} palm centre depth`).toBeLessThan(0.035);
        expect(Math.abs(c.dot(thumb)), `${label} palm centre across`).toBeLessThan(0.03);
        expect(h.halfThickness, `${label} palm thickness`).toBeGreaterThan(0.007);
        expect(h.halfThickness, `${label} palm thickness`).toBeLessThan(0.022);
        expect(h.toKnuckles, `${label} centre to knuckles`).toBeGreaterThan(0.022);
        expect(h.toKnuckles, `${label} centre to knuckles`).toBeLessThan(0.04);
      }
    }
  });

  it('keeps the bind pose and whole skin weights after adding the joints', async () => {
    for (const a of CHARACTER_ASSETS) {
      const t = await template(a.id);
      const c = new SkeletalCharacter(t, cloneSkinned(t.scene));
      const m = c.meshes[0]!;
      const sw = m.geometry.attributes.skinWeight!, si = m.geometry.attributes.skinIndex!;
      let worst = 0;
      for (let i = 0; i < sw.count; i++) {
        const sum = sw.getX(i) + sw.getY(i) + sw.getZ(i) + sw.getW(i);
        worst = Math.max(worst, Math.abs(sum - 1));
        for (let k = 0; k < 4; k++) expect(si.getComponent(i, k)).toBeLessThan(c.bones.length);
      }
      // 8-bit weights: the vertices this module rewrote sum exactly; the rest within two steps.
      expect(worst, `${a.id} weight sums`).toBeLessThan(2.5 / 255);
      // In the bind pose (the template, scene at the identity) every bone times its inverse
      // bind matrix is the same transform: the new joints leave the bind pose untouched.
      const tm = t.scene.getObjectByProperty('isSkinnedMesh', true) as THREE.SkinnedMesh;
      t.scene.updateMatrixWorld(true);
      const first = new THREE.Matrix4().multiplyMatrices(tm.skeleton.bones[0]!.matrixWorld, tm.skeleton.boneInverses[0]!);
      const other = new THREE.Matrix4();
      for (let b = 0; b < tm.skeleton.bones.length; b++) {
        other.multiplyMatrices(tm.skeleton.bones[b]!.matrixWorld, tm.skeleton.boneInverses[b]!);
        let dev = 0;
        for (let k = 0; k < 16; k++) dev = Math.max(dev, Math.abs(other.elements[k]! - first.elements[k]!));
        expect(dev, `${a.id} bone ${tm.skeleton.bones[b]!.name}`).toBeLessThan(1e-4);
      }
      // 28 asset bones plus up to four per hand; instances carry the same set.
      expect(tm.skeleton.bones.length).toBeGreaterThanOrEqual(28 + 6);
      expect(c.bones.length).toBe(tm.skeleton.bones.length);
    }
  });

  it('closes the fingers into a fist against the palm and leaves the palm alone', async () => {
    for (const a of CHARACTER_ASSETS) {
      const t = await template(a.id);
      const c = new SkeletalCharacter(t, cloneSkinned(t.scene));
      const pose = new Pose();
      pose.hips.set(...t.rig.joints.hips);
      for (const side of [0, 1] as const) {
        const hb = t.hands[side]!, h = t.rig.hands![side];
        const label = `${a.id} ${side === 0 ? 'left' : 'right'}`;
        const centre = V(h.centre), d = V(h.dir), palm = V(h.palm);
        const handBone = t.plans.findIndex((p) => p.src === (side === 0 ? BONE_INDEX.handL : BONE_INDEX.handR));
        pose.curl[0] = pose.curl[1] = 0;
        c.applyPose(pose);
        const tipOpen = centroid(verticesOf(c, hb.finger[2]));
        const thumbOpen = centroid(verticesOf(c, hb.thumb));
        const palmOpen = centroid(verticesOf(c, handBone, 0.95));
        pose.curl[side] = 1;
        c.applyPose(pose);
        const tipFist = centroid(verticesOf(c, hb.finger[2]));
        const thumbFist = centroid(verticesOf(c, hb.thumb));
        const palmFist = centroid(verticesOf(c, handBone, 0.95));
        // Open: the fingertips lie ahead of the knuckles, near the palm's own plane.
        const open = tipOpen.clone().sub(centre);
        expect(open.dot(d), `${label} open fingertips ahead`).toBeGreaterThan(h.toKnuckles + 0.03);
        // Fist: they come back to the middle of the palm, on its palm side, having travelled
        // most of a finger's length.
        const fist = tipFist.clone().sub(centre);
        expect(fist.dot(palm), `${label} fist: fingertips on the palm side`).toBeGreaterThan(0.004);
        expect(fist.dot(palm), `${label} fist: fingertips at the palm, not beyond`).toBeLessThan(0.05);
        expect(Math.abs(fist.dot(d)), `${label} fist: fingertips back at the palm's middle`).toBeLessThan(0.03);
        expect(tipFist.distanceTo(tipOpen), `${label} fingertip travel`).toBeGreaterThan(0.05);
        // The thumb turns in toward the palm with them.
        expect(thumbFist.clone().sub(thumbOpen).dot(palm), `${label} thumb closes toward the palm`).toBeGreaterThan(0.004);
        // The palm itself does not move.
        expect(palmFist.distanceTo(palmOpen), `${label} palm`).toBeLessThan(1e-4);
      }
    }
  });

  it('holds every weapon with the palm on the grip and the knuckles clear of its front', async () => {
    const guns = WEAPON_DEFS.filter((w) => w.hold !== 'melee');
    expect(guns.length).toBeGreaterThanOrEqual(6);
    const joints = makeJointArray();
    for (const a of CHARACTER_ASSETS) {
      const t = await template(a.id);
      const hands = t.rig.hands!;
      for (const w of guns) {
        const label = `${a.id} ${w.id}`;
        const anim = new Animator(t.rig);
        const inp = {
          dt: 1 / 60, position: new THREE.Vector3(), heading: 0, velocity: new THREE.Vector3(), grounded: true, swimming: false, crouch: 0, lookYaw: 0, lookPitch: 0,
          hold: { style: w.hold === 'pistol' ? 'pistol' : 'rifle', weight: 1, raise: 1, yaw: 0, pitch: 0, kick: 0, grip: w.grip, support: w.support, supportGrip: w.supportGrip, stock: w.stock } as const,
        };
        for (let i = 0; i < 20; i++) anim.update(inp);
        const solver = anim.holdSolver!;
        expect(solver.miss[1], `${label} right hand reaches`).toBeLessThan(0.004);
        solveJoints(anim.bind, anim.pose, joints);
        const m = anim.weapon!;
        const origin = new THREE.Vector3().setFromMatrixPosition(m);
        const wr = new THREE.Vector3(1, 0, 0).transformDirection(m), wu = new THREE.Vector3(0, 1, 0).transformDirection(m), wf = new THREE.Vector3(0, 0, -1).transformDirection(m);
        // The grip's own axes: up the grip, and out of its front face.
        const g = wu.clone().multiplyScalar(Math.cos(w.grip.angle)).addScaledVector(wf, Math.sin(w.grip.angle));
        const f = wf.clone().multiplyScalar(Math.cos(w.grip.angle)).addScaledVector(wu, -Math.sin(w.grip.angle));
        // The right hand as posed.
        const h = hands[1], rot = anim.pose.rot[BONE_INDEX.handR]!;
        const dirP = V(h.dir).applyQuaternion(rot), palmP = V(h.palm).applyQuaternion(rot), thumbP = V(h.thumb).applyQuaternion(rot);
        const centreP = V(h.centre).sub(V(h.wrist)).applyQuaternion(rot).add(joints[BONE_INDEX.handR]!);
        const knuckles = centreP.clone().addScaledVector(dirP, h.toKnuckles).sub(origin);
        // Palm faces the grip from its right side, with the palm's surface on the grip's side.
        expect(palmP.dot(wr), `${label} palm faces the grip`).toBeLessThan(-0.995);
        expect(centreP.clone().sub(origin).dot(wr) - h.halfThickness, `${label} palm on the grip's side`).toBeCloseTo(w.grip.half, 2);
        // Knuckles lie along the grip, just clear of its front face: the fingers leave them
        // square to the grip.
        expect(knuckles.dot(f), `${label} knuckles clear of the grip's front`).toBeGreaterThan(w.grip.front + 0.003);
        expect(knuckles.dot(f), `${label} knuckles close to the grip's front`).toBeLessThan(w.grip.front + 0.016);
        const line = thumbP.clone().multiplyScalar(Math.cos(KNUCKLE_SLANT)).addScaledVector(dirP, Math.sin(KNUCKLE_SLANT));
        expect(line.dot(g), `${label} knuckle line along the grip`).toBeGreaterThan(0.995);
        // The left hand reaches its support (long weapons slide it back for short arms) and
        // faces the weapon.
        expect(solver.miss[0], `${label} left hand reaches`).toBeLessThan(0.012);
        const palmL = V(hands[0].palm).applyQuaternion(anim.pose.rot[BONE_INDEX.handL]!);
        if (w.supportGrip === 'under') expect(palmL.dot(wu), `${label} left palm under the weapon`).toBeGreaterThan(0.6);
        else expect(palmL.dot(wr), `${label} left palm faces the weapon`).toBeGreaterThan(0.85);
        // Both hands are closed on it.
        expect(anim.pose.curl[1], `${label} right hand closed`).toBeGreaterThan(0.8);
        expect(anim.pose.curl[0], `${label} left hand closed`).toBeGreaterThan(0.55);
      }
    }
  });
});
