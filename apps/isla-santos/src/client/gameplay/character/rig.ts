/**
 * Humanoid rig: bone hierarchy and bind-pose joint positions derived from a
 * CharacterAppearance (height, build, body type) with standard anthropometric proportions.
 *
 * Conventions (shared by the mesh builder, the animator and IK):
 * - Character space: origin on the ground between the feet, +y up, facing -z (north at
 *   heading 0), the character's right hand on +x.
 * - Bind pose is a relaxed A-pose (arms 40 degrees from vertical) and every bone's bind
 *   orientation is the identity, so a pose is simply a world-space rotation per bone.
 *
 * Pure math: no three.js, so it is testable in Node and shareable with workers.
 */
import type { CharacterAppearance } from '../../core/contracts';

export const BONES = [
  'hips', 'spine', 'chest', 'neck', 'head',
  'clavicleL', 'upperArmL', 'forearmL', 'handL',
  'clavicleR', 'upperArmR', 'forearmR', 'handR',
  'thighL', 'shinL', 'footL', 'toeL',
  'thighR', 'shinR', 'footR', 'toeR',
] as const;
export type BoneName = (typeof BONES)[number];
export const BONE_INDEX: Record<BoneName, number> = Object.fromEntries(BONES.map((b, i) => [b, i])) as Record<BoneName, number>;

export const PARENT: Record<BoneName, BoneName | null> = {
  hips: null, spine: 'hips', chest: 'spine', neck: 'chest', head: 'neck',
  clavicleL: 'chest', upperArmL: 'clavicleL', forearmL: 'upperArmL', handL: 'forearmL',
  clavicleR: 'chest', upperArmR: 'clavicleR', forearmR: 'upperArmR', handR: 'forearmR',
  thighL: 'hips', shinL: 'thighL', footL: 'shinL', toeL: 'footL',
  thighR: 'hips', shinR: 'thighR', footR: 'shinR', toeR: 'footR',
};

export type V3 = [number, number, number];

/** Arm angle from vertical in the bind pose. */
export const ARM_BIND_ANGLE = (40 * Math.PI) / 180;

export interface RigDims {
  /** Standing height (m). */
  height: number;
  /** 0 = masculine .. 1 = feminine proportions. */
  fem: number;
  /** Girth multiplier (thin 0.86 .. heavy 1.3). */
  girth: number;
  /** Extra belly volume 0..1 from heavier builds. */
  belly: number;
  upperArm: number;
  forearm: number;
  hand: number;
  thigh: number;
  shin: number;
  /** Ankle height above the sole. */
  ankleHeight: number;
  footLength: number;
  /** Lateral distance of each hip joint from the midline. */
  hipHalfWidth: number;
  /** Lateral distance of each shoulder joint from the midline. */
  shoulderHalfWidth: number;
  /**
   * Measured from a mesh (generated assets): how far from the midline the widest hip or thigh
   * surface sits where the hanging hands pass, per side (L, R). The animator spreads the arms
   * just enough for the wrists to clear it. Absent for procedural bodies (built-in estimate).
   */
  handClear?: [number, number];
}

/** One hand in the bind pose (character space), measured from a mesh (hands.ts). */
export interface HandFrame {
  /** The wrist joint. */
  wrist: V3;
  /** Unit vector from the wrist along the fingers. */
  dir: V3;
  /** Unit vector out of the palm. */
  palm: V3;
  /** Unit vector toward the thumb's side, square to both. */
  thumb: V3;
  /** Wrist joint to the longest fingertip (m). */
  length: number;
  /**
   * The middle of the palm, at half its thickness, just behind the knuckles: a held grip sits
   * against the palm here and the closing fingers wrap its far side.
   */
  centre: V3;
  /** Half the palm's thickness at `centre` (m). */
  halfThickness: number;
  /** From `centre` forward along `dir` to the line of the knuckles (m). */
  toKnuckles: number;
  /** The thumb was found standing out from the hand (otherwise its side comes from the pose). */
  thumbFound: boolean;
}

export interface Rig {
  dims: RigDims;
  /** Bind-pose joint position of every bone (character space). */
  joints: Record<BoneName, V3>;
  /** End points of terminal bones (head top, hand tips, toe tips) for limb lengths. */
  tips: { head: V3; handL: V3; handR: V3; toeL: V3; toeR: V3 };
  /** Left and right hand as modelled (generated assets); absent for procedural bodies. */
  hands?: [HandFrame, HandFrame];
}

const lerp = (a: number, b: number, t: number) => a + (b - a) * t;

export function rigDims(a: CharacterAppearance): RigDims {
  const fem = a.bodyType === 'feminine' ? 1 : 0;
  const height = lerp(1.62, 1.94, a.height) - fem * 0.1;
  const H = height;
  const girth = lerp(0.86, 1.3, a.build) * lerp(1, 0.93, fem);
  return {
    height,
    fem,
    girth,
    belly: Math.max(0, (a.build - 0.55) / 0.45),
    upperArm: 0.172 * H,
    forearm: 0.148 * H,
    hand: 0.102 * H,
    thigh: 0.245 * H,
    shin: 0.24 * H,
    ankleHeight: 0.043 * H,
    footLength: 0.152 * H,
    hipHalfWidth: lerp(0.05, 0.057, fem) * H * lerp(0.95, 1.08, a.build),
    shoulderHalfWidth: lerp(0.112, 0.1, fem) * H * lerp(0.96, 1.06, a.build),
  };
}

export function buildRig(a: CharacterAppearance): Rig {
  const d = rigDims(a);
  const H = d.height;
  const ankleY = d.ankleHeight;
  const kneeY = ankleY + d.shin;
  const hipY = kneeY + d.thigh;
  const sx = Math.sin(ARM_BIND_ANGLE), sy = -Math.cos(ARM_BIND_ANGLE);
  const shoulderY = 0.815 * H;
  const joints = {} as Record<BoneName, V3>;
  joints.hips = [0, hipY + 0.012 * H, 0.004 * H];
  joints.spine = [0, 0.6 * H, 0.002 * H];
  joints.chest = [0, 0.7 * H, 0.004 * H];
  joints.neck = [0, 0.83 * H, 0.012 * H];
  joints.head = [0, 0.873 * H, 0.008 * H];
  for (const side of [-1, 1] as const) {
    const s = side < 0 ? 'L' : 'R';
    const shoulder: V3 = [side * d.shoulderHalfWidth, shoulderY, 0.008 * H];
    const elbow: V3 = [shoulder[0] + side * sx * d.upperArm, shoulder[1] + sy * d.upperArm, shoulder[2] + 0.004 * H];
    const wrist: V3 = [elbow[0] + side * sx * d.forearm, elbow[1] + sy * d.forearm, elbow[2] - 0.006 * H];
    joints[`clavicle${s}` as BoneName] = [side * 0.018 * H, 0.81 * H, 0.0];
    joints[`upperArm${s}` as BoneName] = shoulder;
    joints[`forearm${s}` as BoneName] = elbow;
    joints[`hand${s}` as BoneName] = wrist;
    const hx = side * d.hipHalfWidth;
    joints[`thigh${s}` as BoneName] = [hx, hipY, 0.004 * H];
    joints[`shin${s}` as BoneName] = [hx * 0.93, kneeY, -0.008 * H];
    joints[`foot${s}` as BoneName] = [hx * 0.9, ankleY, 0.004 * H];
    joints[`toe${s}` as BoneName] = [hx * 0.92, 0.012 * H, -0.09 * H];
  }
  const handTip = (s: 'L' | 'R'): V3 => {
    const side = s === 'L' ? -1 : 1;
    const w = joints[`hand${s}`];
    return [w[0] + side * sx * d.hand, w[1] + sy * d.hand, w[2] - 0.004 * H];
  };
  const toeTip = (s: 'L' | 'R'): V3 => {
    const t = joints[`toe${s}`];
    return [t[0], t[1] - 0.004 * H, t[2] - 0.05 * H];
  };
  return {
    dims: d,
    joints,
    tips: { head: [0, H, 0.004 * H], handL: handTip('L'), handR: handTip('R'), toeL: toeTip('L'), toeR: toeTip('R') },
  };
}

/** Bind-pose vector from a bone's joint to its child joint (or tip). */
export function boneVector(rig: Rig, bone: BoneName): V3 {
  const child: Partial<Record<BoneName, BoneName>> = {
    hips: 'spine', spine: 'chest', chest: 'neck', neck: 'head',
    clavicleL: 'upperArmL', upperArmL: 'forearmL', forearmL: 'handL',
    clavicleR: 'upperArmR', upperArmR: 'forearmR', forearmR: 'handR',
    thighL: 'shinL', shinL: 'footL', footL: 'toeL', thighR: 'shinR', shinR: 'footR', footR: 'toeR',
  };
  const j = rig.joints[bone];
  const c = child[bone];
  const end = c ? rig.joints[c] : bone === 'head' ? rig.tips.head : bone === 'handL' ? rig.tips.handL : bone === 'handR' ? rig.tips.handR : bone === 'toeL' ? rig.tips.toeL : rig.tips.toeR;
  return [end[0] - j[0], end[1] - j[1], end[2] - j[2]];
}
