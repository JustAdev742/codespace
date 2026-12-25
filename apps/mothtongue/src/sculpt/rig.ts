// The armature inside every puppet. Bones are named, and every one of them points the same way at
// rest, so posing a puppet means saying where a joint is and how far it has turned.

import type { P3 } from './shape.ts';

export const BONE = {
  hips: 0, spine: 1, chest: 2, neck: 3, head: 4, jaw: 5, brow: 6, eyeL: 7, eyeR: 8,
  armL: 9, foreL: 10, handL: 11, armR: 12, foreR: 13, handR: 14,
  thighL: 15, shinL: 16, footL: 17, thighR: 18, shinR: 19, footR: 20,
  coatFL: 21, coatFR: 22, coatBL: 23, coatBR: 24, tail: 25, weapon: 26, lidL: 27, lidR: 28, tail2: 29,
  // The first finger, which is for pointing with, and the end of it; and the other three, which go about together.
  indexL: 30, hookL: 31, tipsL: 32, curlL: 33, indexR: 34, hookR: 35, tipsR: 36, curlR: 37,
} as const;
export type BoneName = keyof typeof BONE;
export const BONES = Object.keys(BONE).length;
/** Whose hand a finger is on; and everything else is on what it is on. */
export const handBone = (b: number): number => (b < BONE.indexL ? b : b < BONE.indexR ? BONE.handL : BONE.handR);

export interface Rest {
  joint: P3[];
  /** Lengths, for reaching with. */
  upper: number;
  fore: number;
  thigh: number;
  shin: number;
  ankle: number;
  /** Which way an arm hangs at rest, left side. */
  armDir: P3;
}

export interface Frame {
  /** Height of the hip joints, the shoulders, the bottom of the head and the crown. */
  hip: number;
  shoulder: number;
  chin: number;
  crown: number;
  /** Half the width between the shoulders and between the hips. */
  wide: number;
  hipWide: number;
  arm: number;
  /** How far forward the head is carried. */
  stoop: number;
  /** How far out they hold their arms, if they have to. It is that or have their sleeves grow into their skirts. */
  out?: number;
}

/** How big an eye is, for how high the face is. */
export const EYE = 0.092;
export const ARM_OUT = 0.66;

export function restOf(f: Frame): Rest {
  const j: P3[] = [];
  const put = (b: BoneName, x: number, y: number, z: number): void => {
    j[BONE[b]] = [x, y, z];
  };
  const upper = f.arm * 0.52;
  const fore = f.arm * 0.48;
  const out = f.out ?? ARM_OUT;
  const dir: P3 = [Math.sin(out), -Math.cos(out), 0.04];
  const ankle = 0.085;
  const knee = ankle + (f.hip - ankle) * 0.49;
  const s = f.stoop;
  put('hips', 0, f.hip + 0.04, 0);
  put('spine', 0, f.hip + (f.shoulder - f.hip) * 0.4, s * 0.15);
  put('chest', 0, f.hip + (f.shoulder - f.hip) * 0.72, s * 0.45);
  put('neck', 0, f.shoulder + (f.chin - f.shoulder) * 0.4, s * 0.8);
  const face = f.crown - f.chin;
  put('head', 0, f.chin + face * 0.08, s);
  put('jaw', 0, f.chin + face * 0.3, s - 0.01);
  put('brow', 0, f.chin + face * 0.62, s + face * 0.34);
  // The middle of the ball, or it would roll about in there.
  put('eyeL', face * 0.17, f.chin + face * 0.53, s + face * (0.33 - EYE * 0.62));
  put('eyeR', -face * 0.17, f.chin + face * 0.53, s + face * (0.33 - EYE * 0.62));
  for (const [side, m] of [['L', 1], ['R', -1]] as const) {
    const sx = m * f.wide;
    const sy = f.shoulder - 0.035;
    const sz = s * 0.62;
    put(`arm${side}`, sx, sy, sz);
    put(`fore${side}`, sx + m * dir[0] * upper, sy + dir[1] * upper, sz + dir[2] * upper);
    put(`hand${side}`, sx + m * dir[0] * f.arm, sy + dir[1] * f.arm, sz + dir[2] * f.arm);
    put(`thigh${side}`, m * f.hipWide, f.hip, 0);
    put(`shin${side}`, m * f.hipWide, knee, 0.012);
    put(`foot${side}`, m * f.hipWide, ankle, 0);
  }
  put('coatFL', f.hipWide * 0.9, f.hip + 0.03, 0.08);
  put('coatFR', -f.hipWide * 0.9, f.hip + 0.03, 0.08);
  put('coatBL', f.hipWide * 0.9, f.hip + 0.03, -0.08);
  put('coatBR', -f.hipWide * 0.9, f.hip + 0.03, -0.08);
  put('tail', 0, f.crown, s - 0.1);
  put('tail2', 0, f.crown - 0.04, s - 0.24);
  j[BONE.lidL] = j[BONE.eyeL] as P3;
  j[BONE.lidR] = j[BONE.eyeR] as P3;
  put('weapon', 0, 0, 0);
  // Wherever the fingers are, the hand will say when it is made. Until it is they are in there somewhere.
  for (const s of ['L', 'R'] as const) for (const b of ['index', 'hook', 'tips', 'curl'] as const) j[BONE[`${b}${s}`]] = j[BONE[`hand${s}`]] as P3;
  return { joint: j, upper, fore, thigh: f.hip - knee, shin: knee - ankle, ankle, armDir: dir };
}

/** Shares a hanging coat between the hips and its four corners. */
export function coatBones(f: Frame, loose: number): (x: number, y: number, z: number, give: (bone: number, weight: number) => void) => void {
  const waist = f.hip + 0.1;
  return (x, y, z, give) => {
    const down = Math.max(0, Math.min(1, (waist - y) / loose));
    const s = down * down * (3 - 2 * down);
    const up = Math.max(0, Math.min(1, (y - waist) / (f.shoulder - waist)));
    give(BONE.hips, (1 - s) * Math.max(0, 1 - up * 2.4));
    give(BONE.spine, (1 - s) * Math.max(0, 1 - Math.abs(up - 0.42) * 2.6));
    give(BONE.chest, (1 - s) * Math.max(0, Math.min(1, up * 2.2 - 0.75)));
    const l = Math.max(0, Math.min(1, 0.5 + x * 3.4));
    const b = Math.max(0, Math.min(1, 0.5 - z * 3.4));
    give(BONE.coatFL, s * l * (1 - b));
    give(BONE.coatFR, s * (1 - l) * (1 - b));
    give(BONE.coatBL, s * l * b);
    give(BONE.coatBR, s * (1 - l) * b);
  };
}
