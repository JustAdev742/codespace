/**
 * Skinned characters from glTF assets (Meshy-generated, Mixamo skeleton), driven by the
 * procedural Animator.
 *
 * The animator works on its own 21-bone rig (rig.ts) and outputs a Pose: per bone, a
 * character-space rotation relative to the bind pose, plus the hips position. To drive an
 * asset we
 *   1. build that Rig from the asset's own bind skeleton, so limb lengths, hip height and bind
 *      directions are the asset's (IK then places the asset's ankles exactly), and
 *   2. retarget every frame: a mapped bone's world rotation is the pose delta applied to its
 *      bind world rotation, converted to the bone's local space. Bones without a counterpart
 *      keep their bind local rotation (head top, hand and toe ends) or blend their neighbours
 *      (Spine1 sits between the animator's spine and chest).
 *
 * Asset frame: the asset is turned to face -z and scaled to the catalogue height, with the
 * origin on the ground between the feet, so the instance root's local space is character
 * space (see rig.ts).
 */
import * as THREE from 'three';
import { buildHand, poseHand, type HandBones, type HandBuild } from './hands';
import { BONES, BONE_INDEX, type BoneName, type Rig, type RigDims, type V3 } from './rig';
import type { Pose } from './pose';

/** Mixamo bone names (without the 'mixamorig' prefix) for each animator bone. */
export const MIXAMO_BONES: Record<BoneName, string> = {
  hips: 'Hips', spine: 'Spine', chest: 'Spine2', neck: 'Neck', head: 'Head',
  clavicleL: 'LeftShoulder', upperArmL: 'LeftArm', forearmL: 'LeftForeArm', handL: 'LeftHand',
  clavicleR: 'RightShoulder', upperArmR: 'RightArm', forearmR: 'RightForeArm', handR: 'RightHand',
  thighL: 'LeftUpLeg', shinL: 'LeftLeg', footL: 'LeftFoot', toeL: 'LeftToeBase',
  thighR: 'RightUpLeg', shinR: 'RightLeg', footR: 'RightFoot', toeR: 'RightToeBase',
};

/** Strip the Mixamo prefix in any of the forms exporters and GLTFLoader leave it. */
export function baseBoneName(name: string): string {
  return name.replace(/^mixamorig\d*[:_]?/i, '');
}

export interface SkeletalSpec {
  /** Standing height (m) the asset is scaled to. */
  height: number;
  /** 0 masculine .. 1 feminine (animator style only). */
  fem: number;
  /** Girth multiplier; widens the arm swing so hands clear the hips. */
  girth: number;
}

/** Per-bone retarget plan; index-aligned with the skinned mesh's skeleton.bones. */
interface BonePlan {
  /** Animator bone driving this one, -1 none (keep bind local), -2 halfway spine→chest, -3 a finger joint (posed by Pose.curl). */
  src: number;
  /** Index of the parent bone in skeleton.bones, or -1 when the parent is not a bone. */
  parent: number;
  /** Bind world rotation in character space. */
  bindWorld: THREE.Quaternion;
  bindLocal: THREE.Quaternion;
  /** Character-space world rotation of a non-bone parent (static). */
  parentStatic: THREE.Quaternion;
}

/** Everything shared by the instances of one asset. */
export interface SkeletalTemplate {
  readonly id: string;
  readonly scene: THREE.Object3D;
  readonly rig: Rig;
  readonly spec: SkeletalSpec;
  /** Asset → character space: rotation about +y, uniform scale, then offset. */
  readonly frame: { yaw: number; scale: number; offset: THREE.Vector3 };
  /** Mesh-space culling sphere generous enough for any pose. */
  readonly sphere: THREE.Sphere;
  readonly plans: BonePlan[];
  /** Parent-first order over skeleton.bones. */
  readonly order: Int16Array;
  readonly hipsIndex: number;
  /** Bind local position of the hips bone. */
  readonly hipsBind: THREE.Vector3;
  /** Inverse of the hips' parent world matrix in character space. */
  readonly hipsParentInv: THREE.Matrix4;
  readonly triangles: number;
  /** Finger joints added to the left and right hand (hands.ts); null where a hand kept its single bone. */
  readonly hands: [HandBones | null, HandBones | null];
  /** How each hand was measured (tests, debugging). */
  readonly handReports: [HandBuild['report'], HandBuild['report']];
}

const Y_AXIS = new THREE.Vector3(0, 1, 0);

function findSkinned(root: THREE.Object3D): THREE.SkinnedMesh[] {
  const out: THREE.SkinnedMesh[] = [];
  root.traverse((o) => {
    if ((o as THREE.SkinnedMesh).isSkinnedMesh) out.push(o as THREE.SkinnedMesh);
  });
  return out;
}

/**
 * Analyse a loaded asset (its scene at the identity, not yet in the world): skeleton mapping,
 * the frame that puts it in character space, the animator rig and the retarget plan.
 */
export function analyseSkeletal(id: string, scene: THREE.Object3D, spec: SkeletalSpec): SkeletalTemplate {
  scene.position.set(0, 0, 0);
  scene.quaternion.identity();
  scene.scale.setScalar(1);
  scene.updateMatrixWorld(true);
  const meshes = findSkinned(scene);
  if (meshes.length === 0) throw new Error(`${id}: no skinned mesh`);
  // The asset's own bones; the hands step below adds finger joints after them.
  const assetBones = meshes[0]!.skeleton.bones;
  const byName = new Map(assetBones.map((b, i) => [baseBoneName(b.name), i]));
  const boneOf = (b: BoneName): THREE.Bone => {
    const i = byName.get(MIXAMO_BONES[b]);
    if (i === undefined) throw new Error(`${id}: missing bone ${MIXAMO_BONES[b]}`);
    return assetBones[i]!;
  };
  const optional = (name: string): THREE.Bone | null => {
    const i = byName.get(name);
    return i === undefined ? null : assetBones[i]!;
  };

  // Bind-pose mesh bounds in scene space (skinned positions).
  const bounds = new THREE.Box3();
  let triangles = 0;
  for (const m of meshes) {
    m.computeBoundingBox();
    bounds.union(m.boundingBox!.clone().applyMatrix4(m.matrixWorld));
    const g = m.geometry;
    triangles += (g.index ? g.index.count : g.attributes.position!.count) / 3;
  }
  const sceneHeight = bounds.max.y - bounds.min.y;
  if (!(sceneHeight > 0)) throw new Error(`${id}: empty bounds`);

  const wp = (b: THREE.Object3D) => b.getWorldPosition(new THREE.Vector3());
  // Facing: toes point forward. Turn the asset so forward is -z, snapped to a quarter turn.
  const fwd = new THREE.Vector3()
    .add(wp(boneOf('toeL')).sub(wp(boneOf('footL'))))
    .add(wp(boneOf('toeR')).sub(wp(boneOf('footR'))));
  const rawYaw = Math.PI - Math.atan2(fwd.x, fwd.z);
  const yaw = Math.round(rawYaw / (Math.PI / 2)) * (Math.PI / 2);
  const scale = spec.height / sceneHeight;
  const rotY = new THREE.Quaternion().setFromAxisAngle(Y_AXIS, yaw);
  const feetMid = wp(boneOf('footL')).add(wp(boneOf('footR'))).multiplyScalar(0.5);
  const offset = new THREE.Vector3(feetMid.x, bounds.min.y, feetMid.z).applyQuaternion(rotY).multiplyScalar(-scale);
  const frameMatrix = new THREE.Matrix4().compose(offset, rotY, new THREE.Vector3(scale, scale, scale));
  const toChar = (p: THREE.Vector3) => p.applyMatrix4(frameMatrix);

  // Character's left must end up on -x: a mirrored asset would animate inside out.
  const leftArm = toChar(wp(boneOf('upperArmL')));
  const rightArm = toChar(wp(boneOf('upperArmR')));
  if (!(leftArm.x < rightArm.x)) throw new Error(`${id}: left/right bones are mirrored`);

  // --- animator rig --------------------------------------------------------------------
  const joints = {} as Record<BoneName, V3>;
  for (const b of BONES) {
    const p = toChar(wp(boneOf(b)));
    joints[b] = [p.x, p.y, p.z];
  }
  const H = spec.height;
  const v = (a: V3) => new THREE.Vector3(...a);
  const dist = (a: V3, b: V3) => v(a).distanceTo(v(b));
  const tipOr = (bone: THREE.Bone | null, from: V3, dirFrom: V3, len: number, min: number, max: number): V3 => {
    if (bone) {
      const p = toChar(wp(bone));
      const d = p.distanceTo(v(from));
      if (d >= min && d <= max) return [p.x, p.y, p.z];
    }
    const dir = v(from).sub(v(dirFrom)).normalize().multiplyScalar(len).add(v(from));
    return [dir.x, dir.y, dir.z];
  };
  const headTop = optional('HeadTop_End');
  const tips = {
    head: headTop ? ((p) => [p.x, p.y, p.z] as V3)(toChar(wp(headTop))) : ([joints.head[0], H, joints.head[2]] as V3),
    handL: tipOr(optional('LeftHandMiddle4'), joints.handL, joints.forearmL, 0.1 * H, 0.06 * H, 0.13 * H),
    handR: tipOr(optional('RightHandMiddle4'), joints.handR, joints.forearmR, 0.1 * H, 0.06 * H, 0.13 * H),
    toeL: tipOr(optional('LeftToe_End'), joints.toeL, joints.footL, 0.04 * H, 0.01 * H, 0.09 * H),
    toeR: tipOr(optional('RightToe_End'), joints.toeR, joints.footR, 0.04 * H, 0.01 * H, 0.09 * H),
  };
  const dims: RigDims = {
    height: H,
    fem: spec.fem,
    girth: spec.girth,
    belly: Math.max(0, (spec.girth - 1.05) / 0.25),
    upperArm: dist(joints.upperArmL, joints.forearmL),
    forearm: dist(joints.forearmL, joints.handL),
    hand: dist(joints.handL, tips.handL),
    thigh: dist(joints.thighL, joints.shinL),
    shin: dist(joints.shinL, joints.footL),
    ankleHeight: (joints.footL[1] + joints.footR[1]) / 2,
    footLength: Math.abs(tips.toeL[2] - joints.footL[2]) + 0.034 * H,
    hipHalfWidth: Math.abs(joints.thighR[0] - joints.thighL[0]) / 2,
    shoulderHalfWidth: Math.abs(joints.upperArmR[0] - joints.upperArmL[0]) / 2,
  };
  // Where the hanging hands pass: the widest pelvis/thigh surface between 40 and 56 % of the
  // height, per side. Arm vertices are skipped by their dominant joint (A-posed assets hold
  // their hands in that band).
  const armBones = new Set<number>();
  for (const name of ['LeftArm', 'RightArm']) {
    const top = optional(name);
    top?.traverse((o) => {
      const i = assetBones.indexOf(o as THREE.Bone);
      if (i >= 0) armBones.add(i);
    });
  }
  const handClear: [number, number] = [0, 0];
  const vtx = new THREE.Vector3();
  for (const m of meshes) {
    const pos = m.geometry.attributes.position!;
    const si = m.geometry.attributes.skinIndex!;
    const sw = m.geometry.attributes.skinWeight!;
    for (let i = 0; i < pos.count; i++) {
      let best = 0, bestW = -1;
      for (let c = 0; c < 4; c++) {
        const w = sw.getComponent(i, c);
        if (w > bestW) { bestW = w; best = si.getComponent(i, c); }
      }
      if (armBones.has(best)) continue;
      m.getVertexPosition(i, vtx);
      toChar(vtx.applyMatrix4(m.matrixWorld));
      if (vtx.y < 0.4 * H || vtx.y > 0.56 * H) continue;
      const side = vtx.x < 0 ? 0 : 1;
      handClear[side] = Math.max(handClear[side], Math.abs(vtx.x));
    }
  }
  dims.handClear = handClear;

  // --- hands -----------------------------------------------------------------------------
  // Measure each hand from the mesh and give it finger joints. Only meshes on the first
  // mesh's skeleton take part (every shipped asset has one mesh).
  const skinned = meshes.filter((m) => m.skeleton === meshes[0]!.skeleton);
  const builds = ([0, 1] as const).map((side) =>
    buildHand({
      id, side, meshes: skinned, hand: boneOf(side === 0 ? 'handL' : 'handR'), forearm: boneOf(side === 0 ? 'forearmL' : 'forearmR'),
      frame: frameMatrix, rotation: rotY, height: H,
    }),
  ) as [HandBuild, HandBuild];
  for (const side of [0, 1] as const) {
    const f = builds[side].frame;
    if (!builds[side].report.measured) continue;
    // The measured fingertip replaces the asset's hand-end bone, which generators misplace.
    const tip: V3 = [f.wrist[0] + f.dir[0] * f.length, f.wrist[1] + f.dir[1] * f.length, f.wrist[2] + f.dir[2] * f.length];
    if (side === 0) tips.handL = tip;
    else tips.handR = tip;
  }
  dims.hand = dist(joints.handL, tips.handL);
  const rig: Rig = { dims, joints, tips, hands: [builds[0].frame, builds[1].frame] };
  const fingerBones = new Set<number>();
  for (const b of builds) {
    if (!b.bones) continue;
    for (const i of b.bones.finger) fingerBones.add(i);
    if (b.bones.thumb >= 0) fingerBones.add(b.bones.thumb);
  }

  // --- retarget plan ---------------------------------------------------------------------
  const bones = meshes[0]!.skeleton.bones;
  const srcOf = new Map<THREE.Bone, number>();
  for (const b of BONES) srcOf.set(boneOf(b), BONE_INDEX[b]);
  const spine1 = optional('Spine1');
  const index = new Map(bones.map((b, i) => [b, i]));
  const tmpQ = new THREE.Quaternion();
  const plans: BonePlan[] = bones.map((bone, i) => {
    const parentIdx = bone.parent ? (index.get(bone.parent as THREE.Bone) ?? -1) : -1;
    const bindWorld = rotY.clone().multiply(bone.getWorldQuaternion(tmpQ));
    const parentStatic = new THREE.Quaternion();
    if (parentIdx < 0 && bone.parent) parentStatic.copy(rotY).multiply(bone.parent.getWorldQuaternion(tmpQ));
    else if (parentIdx < 0) parentStatic.copy(rotY);
    let src = srcOf.get(bone) ?? -1;
    if (src < 0 && bone === spine1) src = -2;
    if (fingerBones.has(i)) src = -3;
    return { src, parent: parentIdx, bindWorld, bindLocal: bone.quaternion.clone(), parentStatic };
  });
  // Parent-first order.
  const depth = (i: number): number => {
    let d = 0;
    for (let p = plans[i]!.parent; p >= 0; p = plans[p]!.parent) d++;
    return d;
  };
  const order = Int16Array.from(bones.map((_, i) => i).sort((a, b) => depth(a) - depth(b)));

  const hips = boneOf('hips');
  const hipsIndex = index.get(hips)!;
  const hipsParentWorld = hips.parent ? hips.parent.matrixWorld.clone() : new THREE.Matrix4();
  const hipsParentInv = frameMatrix.clone().multiply(hipsParentWorld).invert();

  // Culling sphere in the first mesh's local (post-skinning) space, which is where three
  // tests it: around the bind bounds, large enough for raised arms and long strides.
  const local = meshes[0]!.boundingBox!;
  const sphere = new THREE.Sphere(local.getCenter(new THREE.Vector3()), (local.max.y - local.min.y) * 0.8);

  return {
    id, scene, rig, spec, frame: { yaw, scale, offset }, sphere, plans, order,
    hipsIndex, hipsBind: hips.position.clone(), hipsParentInv, triangles,
    hands: [builds[0].bones, builds[1].bones], handReports: [builds[0].report, builds[1].report],
  };
}

const _world: THREE.Quaternion[] = [];
const _p = new THREE.Quaternion();
const _inv = new THREE.Quaternion();
const _hips = new THREE.Vector3();

/**
 * One character instance. `root` is placed at the character's ground position with
 * rotation.y = -heading; the asset hangs under it in a fixed frame.
 */
export class SkeletalCharacter {
  readonly root = new THREE.Group();
  readonly frame = new THREE.Group();
  readonly meshes: THREE.SkinnedMesh[];
  readonly bones: THREE.Bone[];
  readonly rig: Rig;
  #disposed = false;

  constructor(
    readonly template: SkeletalTemplate,
    /** A clone of template.scene (SkeletonUtils.clone) owned by this instance. */
    scene: THREE.Object3D,
  ) {
    this.root.name = `character:${template.id}`;
    this.rig = template.rig;
    const { yaw, scale, offset } = template.frame;
    this.frame.rotation.y = yaw;
    this.frame.scale.setScalar(scale);
    this.frame.position.copy(offset);
    this.frame.add(scene);
    this.root.add(this.frame);
    this.meshes = findSkinned(scene);
    this.bones = this.meshes[0]!.skeleton.bones;
    for (const m of this.meshes) {
      m.castShadow = true;
      m.receiveShadow = true;
      m.boundingSphere = template.sphere;
    }
  }

  /** Apply an animator pose (character space) to the asset's skeleton. */
  applyPose(pose: Pose): void {
    const { plans, order } = this.template;
    while (_world.length < plans.length) _world.push(new THREE.Quaternion());
    for (let k = 0; k < order.length; k++) {
      const i = order[k]!;
      const plan = plans[i]!;
      const bone = this.bones[i]!;
      const parentWorld = plan.parent >= 0 ? _world[plan.parent]! : plan.parentStatic;
      const world = _world[i]!;
      // Finger joints are set from Pose.curl after this pass; nothing below them is mapped.
      if (plan.src === -3) continue;
      if (plan.src === -1) {
        world.multiplyQuaternions(parentWorld, plan.bindLocal);
        bone.quaternion.copy(plan.bindLocal);
        continue;
      }
      if (plan.src === -2) _p.copy(pose.rot[BONE_INDEX.spine]!).slerp(pose.rot[BONE_INDEX.chest]!, 0.5);
      else _p.copy(pose.rot[plan.src]!);
      world.multiplyQuaternions(_p, plan.bindWorld);
      bone.quaternion.multiplyQuaternions(_inv.copy(parentWorld).invert(), world);
    }
    const hips = this.bones[this.template.hipsIndex]!;
    hips.position.copy(_hips.copy(pose.hips).applyMatrix4(this.template.hipsParentInv));
    const hands = this.template.hands;
    if (hands[0]) poseHand(this.bones, hands[0], pose.curl[0]);
    if (hands[1]) poseHand(this.bones, hands[1], pose.curl[1]);
  }

  /** Bind pose (debug, thumbnails). */
  resetPose(): void {
    for (let i = 0; i < this.bones.length; i++) this.bones[i]!.quaternion.copy(this.template.plans[i]!.bindLocal);
    this.bones[this.template.hipsIndex]!.position.copy(this.template.hipsBind);
  }

  dispose(): void {
    if (this.#disposed) return;
    this.#disposed = true;
    this.root.removeFromParent();
    // Geometry, materials and textures belong to the template (shared by all instances).
    for (const m of this.meshes) m.skeleton.dispose();
  }
}
