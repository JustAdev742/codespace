// Pieces that every puppet is built from: boots, legs, hands, heads, eyes, weapons.

import { LAYER } from '../render/textures.ts';
import { tint, type Tint } from '../render/palette.ts';
import { noise3 } from '../render/noise.ts';
import { ball, blend, both, drum, egg, limb, ring, rough, slab, type Field, type Lump, type P3, type Rgb, type Skin } from './shape.ts';
import { BONE, EYE, type Frame, type Rest } from './rig.ts';
import { flesh, leather, metal, straws, timber } from './skins.ts';
import { fieldOf, type Skinned } from './mesh.ts';

export const add = (a: P3, b: P3, t = 1): P3 => [a[0] + b[0] * t, a[1] + b[1] * t, a[2] + b[2] * t];
export const mix = (a: P3, b: P3, t: number): P3 => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
const J = (r: Rest, b: keyof typeof BONE): P3 => r.joint[BONE[b]] as P3;

export const lump = (d: Field, bone: number, skin: Skin, k = 0.02, more: Partial<Lump> = {}): Lump => ({ d, bone, skin, k, ...more });

/** Creases pressed across cloth where it bends. */
export const creased = (f: Field, deep: number, tight: number, seed: number): Field =>
  rough(f, (x, y, z) => {
    const w = noise3(x * tight + seed, y * tight * 1.7 + seed * 3, z * tight);
    const v = noise3(x * tight * 2.1 - seed, y * tight * 2.6, z * tight * 2.1 + seed);
    return -(1 - Math.abs(w) * 2.2) * deep - v * deep * 0.35;
  });

export interface LegLook {
  cloth: Skin;
  boot: Skin;
  /** Thickness of the leg and size of the boot, 1 being ordinary. */
  thick?: number;
  boots?: number;
  /** Height the boot comes up to. */
  high?: number;
  wraps?: Skin;
}

export function legs(r: Rest, look: LegLook): Lump[] {
  const out: Lump[] = [];
  const w = look.thick ?? 1;
  const b = look.boots ?? 1;
  for (const s of ['L', 'R'] as const) {
    const m = s === 'L' ? 1 : -1;
    const hip = J(r, `thigh${s}`);
    const knee = J(r, `shin${s}`);
    const ankle = J(r, `foot${s}`);
    const cloth = (f: Field, seed: number): Field => creased(f, 0.007 * w, 13, seed + m);
    out.push(lump(cloth(limb(hip, knee, 0.088 * w, 0.066 * w), 1), BONE[`thigh${s}`], look.cloth, 0.03));
    out.push(lump(cloth(limb(knee, add(ankle, [0, 0.05, 0]), 0.066 * w, 0.058 * w), 5), BONE[`shin${s}`], look.cloth, 0.03));
    if (look.wraps) {
      for (let i = 0; i < 4; i++) {
        const c = mix(knee, ankle, 0.12 + i * 0.2);
        out.push(lump(ring(c, 0.057 * w, 0.057 * w, 0.017, [0.22 * (i % 2 ? 1 : -1), 0, 0.14]), BONE[`shin${s}`], look.wraps, 0.008));
      }
    }
    const top = look.high ?? 0.2;
    const x = ankle[0];
    const sole = 0.045 * b;
    out.push(lump(limb([x, top, 0], [x, 0.1, -0.005], 0.064 * b, 0.058 * b), BONE[`shin${s}`], look.boot, 0.02));
    out.push(lump(ring([x, top, 0], 0.056 * b, 0.056 * b, 0.02, [0.1, 0, 0.1 * m]), BONE[`shin${s}`], look.boot, 0.01));
    const toe: P3 = [x + m * 0.022, sole + 0.012, 0.125 * b];
    out.push(
      lump(
        blend([limb([x, sole + 0.018, -0.03], toe, 0.056 * b, 0.05 * b), egg([x + m * 0.02, sole + 0.02, 0.115 * b], [0.062 * b, 0.05 * b, 0.07 * b])], 0.03),
        BONE[`foot${s}`],
        look.boot,
        0.028,
      ),
    );
    out.push(lump(slab([x + m * 0.012, 0.014, 0.045 * b], [0.05 * b, 0.014, 0.115 * b], 0.013, [0, m * 0.1, 0]), BONE[`foot${s}`], { ...look.boot, color: look.boot.color.map((c) => c * 0.45) as unknown as Rgb }, 0.006));
  }
  return out;
}

/** An arm in a sleeve, from the shoulder to a cuff. */
export function sleeve(r: Rest, s: 'L' | 'R', skin: Skin, size: { top: number; elbow: number; cuff: number; short?: number; fold?: number; shut?: boolean; /** Turned back, so far up. */ band?: number; /** And how many times, more or less. */ roll?: number }, trim?: Skin): Lump[] {
  const m = s === 'L' ? 1 : -1;
  const a = J(r, `arm${s}`);
  const e = J(r, `fore${s}`);
  const h = J(r, `hand${s}`);
  const end = mix(e, h, size.short ?? 0.94);
  // One that stops half way up has been rolled up to get there. Nobody cuts the ends off a shirt.
  if (size.shut && (size.short ?? 1) < 0.4) trim ??= { ...skin, color: skin.color.map((v) => v * 0.93) as unknown as Rgb };
  const deep = size.fold ?? 0.011;
  const out = [
    lump(creased(limb(a, e, size.top, size.elbow), deep, 11, 3 * m), BONE[`arm${s}`], skin, 0.045),
    lump(creased(limb(e, end, size.elbow * 1.02, size.cuff), deep * 1.1, 12, 8 * m), BONE[`fore${s}`], skin, 0.035),
  ];
  const down = r.armDir;
  const tilt: P3 = [0, 0, m * Math.asin(down[0])];
  // An open one stops short at the hem. What is left of a rounded end beyond that would be as thin as paper, and torn.
  if (!size.shut) out.push(lump(drum(add(end, [down[0] * m, down[1], down[2]], 0.106), size.cuff * 1.45, size.cuff * 1.45, 0.1, 0.01, tilt), BONE[`fore${s}`], skin, 0.01, { cut: true }));
  if (trim && size.band) {
    // Turned back once, because it is somebody else's coat.
    const mid = mix(end, e, size.band / Math.hypot(...([0, 1, 2].map((i) => (e[i] as number) - (end[i] as number)))));
    out.push(lump(rough(drum(mid, size.cuff * 1.1 * (size.roll ?? 1), size.cuff * 1.13 * (size.roll ?? 1), size.band, 0.012, tilt), (x, y, z) => 0.005 * noise3(x * 17, y * 17, z * 17)), BONE[`fore${s}`], trim, 0.008));
  } else if (trim) out.push(lump(ring(end, size.cuff * 0.9, size.cuff * 0.9, 0.027, tilt), BONE[`fore${s}`], trim, 0.012));
  if (size.shut) {
    out.push(lump(drum(add(end, [down[0] * m, down[1], down[2]], 0.02), size.cuff * 0.7, size.cuff * 0.7, 0.03, 0.01, tilt), BONE[`fore${s}`], leather('black', 0.7), 0, { dab: true }));
    return out;
  }
  // And you can see a little way up it.
  // The wall of it has to be thick, or it is torn: so it is shallow, and the rest of the way up is only dark.
  const wall = Math.max(0.03, size.cuff - 0.042);
  out.push(lump(drum(add(end, [down[0] * m, down[1], down[2]], 0.02), wall, wall, 0.045, 0.01, tilt), BONE[`fore${s}`], skin, 0.012, { cut: true }));
  out.push(lump(drum(add(end, [down[0] * m, down[1], down[2]], 0.0), size.cuff * 0.72, size.cuff * 0.72, 0.03, 0.01, tilt), BONE[`fore${s}`], { ...skin, color: skin.color.map((v) => v * 0.28) as unknown as Rgb }, 0, { dab: true }));
  return out;
}

/**
 * A clay hand, big enough to act with, and lying the way one does when nobody is doing anything with it. The fingers
 * have got a bend at the bottom and another in the middle, so that it can be opened, or shut, or point at somebody.
 */
export function hand(r: Rest, s: 'L' | 'R', skin: Skin, size = 1): Lump[] {
  const m = s === 'L' ? 1 : -1;
  const b = BONE[`hand${s}`];
  const f = BONE[`fore${s}`];
  const at = J(r, `hand${s}`);
  const d: P3 = [r.armDir[0] * m, r.armDir[1], r.armDir[2]];
  // Out from the back of the hand, and across it towards the thumb.
  const back: P3 = [-d[1] * m, d[0] * m, 0];
  const go = (along: number, out: number, fwd: number): P3 => [
    at[0] + (d[0] * along + back[0] * out) * size,
    at[1] + (d[1] * along + back[1] * out) * size,
    at[2] + (d[2] * along + fwd) * size,
  ];
  const z = size;
  const lean = m * Math.atan2(r.armDir[0], -r.armDir[1]);
  const pale: Skin = { ...skin, layer: 'brush', scale: 0.6, rough: 0.34, fuzz: 0.02, color: skin.color.map((v, i) => Math.min(0.9, v * ([1.16, 1.12, 1.1][i] as number) + 0.03)) as unknown as Rgb };
  /** On the last joint of one of them, from here to there; `up` is roughly which way it looks. */
  const nail = (from: P3, to: P3, up: P3, r: number, bone: number, much: number): void => {
    // Not through a glove.
    if (skin.layer !== 'clay') return;
    const l = Math.hypot(to[0] - from[0], to[1] - from[1], to[2] - from[2]);
    const v: P3 = [(to[0] - from[0]) / l, (to[1] - from[1]) / l, (to[2] - from[2]) / l];
    const dot = up[0] * v[0] + up[1] * v[1] + up[2] * v[2];
    const n0: P3 = [up[0] - v[0] * dot, up[1] - v[1] * dot, up[2] - v[2] * dot];
    const nl = Math.hypot(...n0);
    const n: P3 = [n0[0] / nl, n0[1] / nl, n0[2] / nl];
    const s: P3 = [v[1] * n[2] - v[2] * n[1], v[2] * n[0] - v[0] * n[2], v[0] * n[1] - v[1] * n[0]];
    const c = add(add(to, v, -r * 0.12), n, r * much);
    const [a, h, w] = [r * 0.92, r * 0.44, r * 0.74];
    out.push(lump((x, y, zz) => {
      const [px, py, pz] = [x - c[0], y - c[1], zz - c[2]];
      const [q, t, u] = [(px * v[0] + py * v[1] + pz * v[2]) / a, (px * n[0] + py * n[1] + pz * n[2]) / h, (px * s[0] + py * s[1] + pz * s[2]) / w];
      const k = Math.hypot(q, t, u);
      const g = Math.hypot(q / a, t / h, u / w);
      return g < 1e-9 ? -h : (k * (k - 1)) / g;
    }, bone, pale, 0));
  };
  const out: Lump[] = [
    lump(limb(go(-0.14, 0, 0), go(0.01, 0, 0), 0.036 * z, 0.031 * z), f, skin, 0.02),
    lump(blend([egg(go(0.048, 0.003, 0), [0.029 * z, 0.052 * z, 0.044 * z], [0, 0, lean]), limb(go(0.022, -0.006, 0.02), go(0.072, 0, 0.021), 0.025 * z, 0.021 * z), limb(go(0.022, -0.006, -0.018), go(0.068, 0, -0.023), 0.024 * z, 0.019 * z)], 0.018), b, skin, 0.02),
  ];
  for (let i = 0; i < 4; i++) {
    const w = [0.0385, 0.0128, -0.0126, -0.0372][i] as number;
    const len = [0.95, 1.07, 1, 0.8][i] as number;
    const from = [0.088, 0.093, 0.09, 0.08][i] as number;
    const fat = (i === 3 ? 0.0112 : 0.0127) * z;
    const k0 = go(from, 0.005, w);
    const k1 = go(from + 0.041 * len, 0.0005, w * 1.12);
    const k2 = go(from + 0.066 * len, -0.0095 * len, w * 1.2);
    const k3 = go(from + 0.086 * len, -0.024 * len, w * 1.25);
    const [low, high] = i === 0 ? [BONE[`index${s}`], BONE[`hook${s}`]] : [BONE[`tips${s}`], BONE[`curl${s}`]];
    out.push(
      lump(ball(k0, fat * 1.22), b, skin, 0.006),
      lump(limb(k0, k1, fat * 1.04, fat * 0.92), low, skin, 0.0025),
      // Thickest at the joints, and hardly anything at the end.
      lump(blend([ball(go(from + 0.041 * len, 0.0022, w * 1.12), fat * 0.95), limb(k1, k2, fat * 0.93, fat * 0.84), ball(k2, fat * 0.9), limb(k2, k3, fat * 0.87, fat * 0.72)], 0.003), high, skin, 0.0025),
    );
    // Outwards, for the end of a finger that is a little bent.
    nail(k2, k3, back, fat * 0.76, high, 0.64);
    if (i === 0) [r.joint[low], r.joint[high]] = [k0, k1];
  }
  [r.joint[BONE[`tips${s}`]], r.joint[BONE[`curl${s}`]]] = [go(0.09, 0.005, -0.012), go(0.131, 0.0005, -0.014)];
  const t0 = go(0.024, -0.009, 0.033);
  const t1 = go(0.061, -0.02, 0.06);
  const t2 = go(0.094, -0.034, 0.063);
  out.push(lump(limb(t0, t1, 0.0205 * z, 0.0146 * z), b, skin, 0.014), lump(blend([ball(t1, 0.0152 * z), limb(t1, mix(t1, t2, 0.5), 0.0136 * z, 0.0143 * z), limb(mix(t1, t2, 0.5), t2, 0.0143 * z, 0.0112 * z)], 0.004), b, skin, 0.004));
  // The other way round from the rest of them, which is the whole use of it.
  nail(t1, t2, [back[0] * 0.5, back[1] * 0.5, 0.86], 0.0122 * z, b, 0.72);
  return out;
}

export interface Face {
  skin: Tint;
  light?: number;
  /** Everything here is 1 for a plain face. */
  width?: number;
  jaw?: number;
  chin?: number;
  cheeks?: number;
  nose?: number;
  noseWide?: number;
  noseDrop?: number;
  brow?: number;
  browColor?: Tint;
  /** Heights of the outer ends of the brows, negative for worried. */
  browTilt?: number;
  lips?: number;
  ears?: number;
  /** Lifts the mouth and chin out of the shade. */
  chinLight?: number;
  eye?: number;
  age?: number;
  /** Whether it has got as far as the forehead. */
  lined?: boolean;
  blush?: number;
  mouthWide?: number;
}

/** A head of clay: skull, jaw, nose and brows, with a mouth that opens. Eyes are set in separately. */
export function head(r: Rest, f: Frame, o: Face): Lump[] {
  const h = f.crown - f.chin;
  const c = J(r, 'head');
  const zc = f.stoop;
  const at = (x: number, y: number, z: number): P3 => [x * h, f.chin + y * h, zc + z * h];
  const wide = o.width ?? 1;
  const jaw = o.jaw ?? 1;
  const cheeks = o.cheeks ?? 1;
  const skin = flesh(o.skin, o.light ?? 1);
  // A deep hood puts the bottom of a face in the dark, and the dark looks like a beard.
  const lower = flesh(o.skin, (o.light ?? 1) * (o.chinLight ?? 1));
  const warm: Skin = { ...skin, color: skin.color.map((v, i) => v * ([1.12, 0.74, 0.7][i] as number)) as unknown as Rgb };
  const dark: Skin = { ...leather('madderDeep', 0.35), rough: 0.4 };
  const H = BONE.head;
  const s = (v: number): number => v * h;
  const old = o.age ?? 0;
  const nose = o.nose ?? 1;
  const nw = o.noseWide ?? 1;
  const drop = o.noseDrop ?? 0;
  const e = o.eye ?? 1;
  const mw = o.mouthWide ?? 1;
  const list: Lump[] = [
    lump(egg(at(0, 0.66, -0.04), [s(0.35) * wide, s(0.36), s(0.4)]), H, skin, 0.02),
    lump(egg(at(0, 0.4, 0.06), [s(0.31) * wide, s(0.3), s(0.3)]), H, skin, s(0.18)),
    lump(egg(at(0.185 * wide, 0.36, 0.2), [s(0.13) * cheeks, s(0.125) * cheeks, s(0.12)]), H, skin, s(0.12)),
    lump(egg(at(-0.185 * wide, 0.36, 0.2), [s(0.13) * cheeks, s(0.125) * cheeks, s(0.12)]), H, skin, s(0.12)),
    // The jaw, which moves.
    lump(egg(at(0, 0.13, 0.12), [s(0.215) * jaw, s(0.12), s(0.2)]), BONE.jaw, lower, s(0.12)),
    lump(ball(at(0, 0.07, 0.24), s(0.085) * (o.chin ?? 1)), BONE.jaw, lower, s(0.1)),
    // Upper lip and lower.
    lump(limb(at(-0.1 * mw, 0.235, 0.315), at(0.1 * mw, 0.235, 0.315), s(0.036), s(0.036)), H, lower, s(0.07)),
    lump(limb(at(-0.085 * mw, 0.155, 0.31), at(0.085 * mw, 0.155, 0.31), s(0.042), s(0.042)), BONE.jaw, { ...warm, color: warm.color.map((v) => v * 0.86) as unknown as Rgb }, s(0.045)),
    // Nose.
    lump(limb(at(0, 0.52, 0.31), at(0, 0.38 - drop * 0.1, 0.36 + nose * 0.09), s(0.045), s(0.062) * nw), H, skin, s(0.055)),
    lump(ball(at(0, 0.365 - drop * 0.12, 0.37 + nose * 0.105), s(0.066) * nw * (0.85 + nose * 0.15)), H, warm, s(0.03)),
    lump(ball(at(0.055 * nw, 0.355 - drop * 0.08, 0.345 + nose * 0.06), s(0.042) * nw), H, warm, s(0.03)),
    lump(ball(at(-0.055 * nw, 0.355 - drop * 0.08, 0.345 + nose * 0.06), s(0.042) * nw), H, warm, s(0.03)),
    // Sockets.
    lump(ball(at(0.168, 0.53, 0.39), s(0.1) * e), H, skin, s(0.06), { cut: true }),
    lump(ball(at(-0.168, 0.53, 0.39), s(0.1) * e), H, skin, s(0.06), { cut: true }),
    // Lower lids, slack in old faces.
    lump(limb(at(0.1, 0.45 - old * 0.01, 0.335), at(0.24, 0.47 - old * 0.02, 0.29), s(0.026 + old * 0.012), s(0.022)), H, skin, s(0.04)),
    lump(limb(at(-0.1, 0.45 - old * 0.01, 0.335), at(-0.24, 0.47 - old * 0.02, 0.29), s(0.026 + old * 0.012), s(0.022)), H, skin, s(0.04)),
    // Mouth: a slot with dark clay inside it.
    lump(egg(at(0, 0.195, 0.3), [s(0.118) * mw, s(0.021), s(0.17)]), H, skin, s(0.012), { cut: true }),
    lump(egg(at(0, 0.195, 0.19), [s(0.13) * mw, s(0.03), s(0.125)]), H, dark, 0, { dab: true }),
  ];
  const ear = o.ears ?? 1;
  for (const m of ear > 0 ? [1, -1] : []) {
    const c0 = at(0.345 * wide * m, 0.43, -0.03);
    list.push(lump(egg(c0, [s(0.045), s(0.105) * ear, s(0.072) * ear], [0, m * 0.45, m * -0.12]), H, warm, s(0.03)));
    list.push(lump(egg(add(c0, [m * s(0.045), 0.002, s(0.012)]), [s(0.03), s(0.062) * ear, s(0.036) * ear], [0, m * 0.45, 0]), H, warm, s(0.02), { cut: true }));
  }
  const brow = o.brow ?? 1;
  const bs: Skin = o.browColor ? straws(o.browColor) : skin;
  const tilt = o.browTilt ?? 0;
  for (const m of [1, -1])
    list.push(lump(limb(at(0.075 * m, 0.655 - tilt * 0.05, 0.345), at(0.26 * m, 0.655 + tilt * 0.05, 0.27), s(0.036) * brow, s(0.022) * brow), BONE.brow, bs, s(0.03)));
  if (old > 0) {
    // Pressed in with the side of a thumb, all of it to the same depth, whatever shape the face is under it. Anything
    // thinner than that and the clay doesn't know which side of the line it is on, and it comes out as a crack.
    const lines: Lump[] = [];
    const face = fieldOf(list);
    const crease = (line: readonly (readonly [number, number])[], wide: number, deep: number): void => {
      const p = line.map(([x, y]): P3 => {
        const [px, py, pz] = at(x, y, 0.62);
        let z = pz;
        for (let i = 0; i < 48 && z > f.stoop; i++) {
          const d = face(px, py, z);
          if (d < 0.0004) break;
          z -= Math.max(0.0006, d * 0.8);
        }
        return [px, py, z + s(wide) - s(deep) * Math.min(1.35, 0.35 + 0.75 * old)];
      });
      for (let i = 1; i < p.length; i++) lines.push(lump(limb(p[i - 1] as P3, p[i] as P3, s(wide), s(wide)), H, skin, s(0.014), { cut: true }));
    };
    if (o.lined !== false) for (const y of [0.775, 0.86]) crease([-0.18, -0.06, 0.06, 0.18].map((x) => [x, y + 0.012 * Math.cos(x * 9)] as const), 0.036, 0.0085);
    const out = Math.max(0.165, 0.118 * mw + 0.05);
    for (const m of [1, -1]) crease([[0.108 * m, 0.385], [(0.041 + out * 0.62) * m, 0.315], [out * m, 0.225]], 0.036, 0.0125);
    list.push(...lines);
  }
  if (o.blush) {
    const pink: Skin = { ...skin, color: skin.color.map((v, i) => v * ([1.16, 0.62, 0.58][i] as number)) as unknown as Rgb };
    for (const m of [1, -1]) list.push(lump(ball(at(0.205 * m * wide, 0.36, 0.33), s(0.075) * o.blush), H, pink, 0, { dab: true }));
  }
  void c;
  return list;
}

/** Neck, for joining a head to a collar. */
export const neck = (f: Frame, skin: Skin, thick = 1): Lump =>
  lump(limb([0, f.shoulder - 0.06, f.stoop * 0.5], [0, f.chin + 0.05, f.stoop * 0.9], 0.062 * thick, 0.056 * thick), BONE.neck, skin, 0.03);

/**
 * One row of them, all in a piece, up inside the top lip, where nobody would know. The bottom edge goes part of the
 * way down with the jaw, so that a mouth that is laughing has some and a mouth that is shut has not. It would be a yawn otherwise.
 */
function teeth(out: Skinned, f: Frame): void {
  const h = f.crown - f.chin;
  const from = out.position.length / 3;
  const across = 28;
  // How high each row of it is, how far back, and how much of it goes with the jaw.
  const rows = [[0.262, 0.012, 0], [0.236, 0, 0.12], [0.212, 0, 0.34], [0.2, 0.006, 0.44]] as const;
  const c = tint('bone', 0.98);
  for (const [y, back, goes] of rows)
    for (let i = 0; i <= across; i++) {
      const u = i / across - 0.5;
      const x = u * 0.19;
      // Seven of them, with a line between each and the next, and the ends of them rounded.
      const gap = Math.abs(Math.cos(u * Math.PI * 7)) ** 8;
      const long = Math.hypot(x * 7, 1);
      out.position.push(x * h, f.chin + (y + (goes > 0.4 ? 0.007 * gap : 0)) * h, f.stoop + (0.306 - 3.6 * x * x - back) * h);
      out.normal.push((x * 7) / long, 0, 1 / long);
      out.color.push(...(c.map((v) => v * (1 - 0.5 * gap)) as unknown as Rgb));
      out.surf.push(LAYER.brush, 1, 0.34, 0);
      out.bake.push(0.8, 0);
      out.skinIndex.push(BONE.head, BONE.jaw, 0, 0);
      out.skinWeight.push(1 - goes, goes, 0, 0);
    }
  for (let j = 0; j < rows.length - 1; j++)
    for (let i = 0; i < across; i++) {
      const a = from + j * (across + 1) + i;
      out.index.push(a, a + across + 1, a + 1, a + 1, a + across + 1, a + across + 2);
    }
}

/** Glass eyes with lids of clay, as separate little domes so that the pupil has a clean edge. */
export function eyes(out: Skinned, r: Rest, f: Frame, o: { size?: number; pupil?: number; iris?: Tint; lid: Rgb }): void {
  teeth(out, f);
  const h = f.crown - f.chin;
  const rad = EYE * h * (o.size ?? 1);
  // As big as anybody can have them without looking surprised: from across a square there is nothing else to an eye.
  const pupil = 0.56 * (o.pupil ?? 1);
  // Not as white as all that, or by firelight there would be a lamp in there.
  const white = tint('bone', 0.6);
  const glint = tint('bone', 1.05);
  const iris = tint(o.iris ?? 'bark', 0.9);
  const black = tint('black', 0.35);
  for (const side of ['L', 'R'] as const) {
    const m = side === 'L' ? 1 : -1;
    const c = J(r, `eye${side}`);
    const cx = c[0];
    const cy = c[1];
    const cz = c[2] + (EYE * h - rad) * 0.62;
    // Rings from the middle of the pupil outwards. A repeated angle makes a hard edge.
    const rings: [number, Rgb][] = [
      [0.0, black],
      [pupil * 0.62, black],
      [pupil * 0.62, iris],
      [pupil, iris],
      [pupil * 1.03, white],
      [0.95, white],
      [1.45, white],
      [2.1, white],
    ];
    const n = 18;
    const base = out.position.length / 3;
    for (const [a, col] of rings)
      for (let i = 0; i < n; i++) {
        const t = (i / n) * Math.PI * 2;
        const nx = Math.sin(a) * Math.cos(t);
        const ny = Math.sin(a) * Math.sin(t);
        const nz = Math.cos(a);
        out.position.push(cx + nx * rad, cy + ny * rad, cz + nz * rad);
        out.normal.push(nx, ny, nz);
        out.color.push(...col);
        out.surf.push(LAYER.brush, 0.6, 0.16, 0);
        // A lit window in each eye, so that they read by firelight.
        out.bake.push(0.55 + 0.45 * Math.max(0, nz), 0);
        out.skinIndex.push(BONE[`eye${side}`], 0, 0, 0);
        out.skinWeight.push(1, 0, 0, 0);
      }
    for (let j = 0; j < rings.length - 1; j++)
      for (let i = 0; i < n; i++) {
        const a = base + j * n + i;
        const b = base + j * n + ((i + 1) % n);
        out.index.push(a, a + n, b, b, a + n, b + n);
      }
    // And one that has been painted on, which can be seen in the dark.
    const spot = out.position.length / 3;
    for (let i = 0; i < 8; i++) {
      const t = ((i - 1) / 7) * Math.PI * 2;
      const [ax, ay] = i === 0 ? [-0.19, 0.17] : [-0.19 + 0.1 * Math.cos(t), 0.17 + 0.115 * Math.sin(t)];
      const v: P3 = [Math.sin(ax) * Math.cos(ay), Math.sin(ay), Math.cos(ax) * Math.cos(ay)];
      out.position.push(cx + v[0] * rad * 1.012, cy + v[1] * rad * 1.012, cz + v[2] * rad * 1.012);
      out.normal.push(...v);
      out.color.push(...glint);
      out.surf.push(LAYER.brush, 0.6, 0.2, 0);
      out.bake.push(1, 0.3);
      out.skinIndex.push(BONE[`eye${side}`], 0, 0, 0);
      out.skinWeight.push(1, 0, 0, 0);
      if (i > 0) out.index.push(spot, spot + i, spot + (i === 7 ? 1 : i + 1));
    }
    // The lower one, which doesn't go anywhere.
    {
      const low = out.position.length / 3;
      const [across, down] = [12, 4];
      for (let j = 0; j <= down; j++)
        for (let i = 0; i <= across; i++) {
          const t = (i / across) * Math.PI;
          const a = 0.3 + (0.62 + 0.52 * (1 - Math.sin(t)) - 0.3 + 0.14) * (j / down);
          const v: P3 = [Math.sin(a) * Math.cos(t), -Math.cos(a), Math.sin(a) * Math.sin(t)];
          const r2 = rad * (j === down ? 1.03 : 1.065);
          out.position.push(cx + v[0] * r2, cy + v[1] * r2, cz + v[2] * r2);
          out.normal.push(...v);
          const shade = j === down ? 0.84 : 0.97;
          out.color.push(o.lid[0] * shade, o.lid[1] * shade, o.lid[2] * shade);
          out.surf.push(LAYER.clay, 1.9, 0.6, 0.15);
          out.bake.push(0.78, 0);
          out.skinIndex.push(BONE.head, 0, 0, 0);
          out.skinWeight.push(1, 0, 0, 0);
        }
      for (let j = 0; j < down; j++)
        for (let i = 0; i < across; i++) {
          const a = low + j * (across + 1) + i;
          out.index.push(a, a + across + 1, a + 1, a + 1, a + across + 1, a + across + 2);
        }
    }
    // The lid: a cap over the top of the ball, turned forward to close.
    const lb = out.position.length / 3;
    const lr = rad * 1.09;
    const rows = 8;
    for (let j = 0; j <= rows; j++)
      for (let i = 0; i <= n; i++) {
        const t = (i / n) * Math.PI * 2;
        // Further down at the back, so that there is still some of it there when it has come round to the front.
        const a = (j / rows) * (1.5 + 0.55 * Math.max(0, -Math.sin(t)));
        const nx = Math.sin(a) * Math.cos(t);
        const ny = Math.cos(a);
        const nz = Math.sin(a) * Math.sin(t);
        out.position.push(cx + nx * lr, cy + ny * lr, cz + nz * lr);
        out.normal.push(nx, ny, nz);
        const shade = j === rows ? 0.55 : 0.94;
        out.color.push(o.lid[0] * shade, o.lid[1] * shade, o.lid[2] * shade);
        out.surf.push(LAYER.clay, 1.9, 0.6, 0.15);
        out.bake.push(0.8, 0);
        out.skinIndex.push(BONE[`lid${side}`], 0, 0, 0);
        out.skinWeight.push(1, 0, 0, 0);
      }
    for (let j = 0; j < rows; j++)
      for (let i = 0; i < n; i++) {
        const a = lb + j * (n + 1) + i;
        out.index.push(a, a + 1, a + n + 1, a + 1, a + n + 2, a + n + 1);
      }
    // And what grows along the edge of it. When they are shut it is all there is to say that they are eyes.
    const lash = out.position.length / 3;
    for (let i = 0; i <= n / 2; i++) {
      const t = (i / n) * Math.PI * 2;
      const thick = 0.03 + 0.055 * Math.sin(t) ** 0.5;
      for (const [a, r] of [[1.5 - thick * 0.5, 1.1], [1.5 + thick, 1.115]] as const) {
        const v: P3 = [Math.sin(a) * Math.cos(t), Math.cos(a), Math.sin(a) * Math.sin(t)];
        out.position.push(cx + v[0] * rad * r, cy + v[1] * rad * r, cz + v[2] * rad * r);
        out.normal.push(...v);
        out.color.push(...tint('bark', 0.3));
        out.surf.push(LAYER.brush, 0.6, 0.7, 0);
        out.bake.push(0.8, 0);
        out.skinIndex.push(BONE[`lid${side}`], 0, 0, 0);
        out.skinWeight.push(1, 0, 0, 0);
      }
      if (i < n / 2) out.index.push(lash + i * 2, lash + i * 2 + 2, lash + i * 2 + 1, lash + i * 2 + 1, lash + i * 2 + 2, lash + i * 2 + 3);
    }
    void m;
  }
}

// ---------------------------------------------------------------- things held

const W = BONE.weapon;
const UP: P3 = [0, 1, 0];
const pole = (from: number, to: number, r0: number, r1: number, seed: number, skin = timber('timber')): Lump =>
  lump(
    rough(limb([0, from, 0], [0, to, 0], r0, r1), (x, y, z) => noise3(x * 30 + seed, y * 4 + seed, z * 30) * 0.004 + Math.sin(y * 5 + seed) * 0.002),
    W,
    { ...skin, way: UP },
    0.01,
  );

/** Weapons stand upright at the origin, gripped at zero, business end up. The thin ones are in `tools.ts`. */
export function weapon(kind: 'club' | 'horn', seed = 0): Lump[] {
  const iron = metal('ironWorn', 0.75);
  if (kind === 'club') {
    const w: Skin = { ...timber('bark', 1.25), way: UP };
    return [
      pole(-0.24, 0.3, 0.026, 0.034, seed, w),
      lump(rough(limb([0, 0.25, 0], [0.01, 0.76, 0], 0.036, 0.088), (x, y, z) => noise3(x * 14 + seed, y * 12, z * 14) * 0.016), W, w, 0.04),
      lump(ball([0.05, 0.6, 0.05], 0.038), W, w, 0.03),
      lump(ball([-0.05, 0.71, -0.04], 0.042), W, w, 0.03),
      lump(ring([0, 0.5, 0], 0.062, 0.062, 0.012), W, iron, 0.004),
    ];
  }
  // A long brass horn, held at the mouthpiece.
  const brass = { ...metal('gold', 1.05), rough: 0.26 };
  return [
    lump(limb([0, 0.0, 0], [0, 0.55, 0.0], 0.013, 0.021), W, brass, 0.01),
    lump(both(rough(limb([0, 0.55, 0], [0, 0.86, 0], 0.02, 0.105), () => 0), (_x, y) => y - 0.86), W, brass, 0.03),
    lump(ball([0, 0.95, 0], 0.105), W, brass, 0.03, { cut: true }),
    lump(ring([0, 0.86, 0], 0.103, 0.103, 0.009), W, brass, 0.006),
    lump(ring([0, 0.0, 0], 0.016, 0.016, 0.008), W, brass, 0.004),
    lump(ring([0, 0.4, 0], 0.02, 0.02, 0.009), W, brass, 0.004),
  ];
}

/** The iron Tongue: the clapper of a big bell. Gripped at zero by its loop, ball end up. */
/** Or one that is made of wood, and has been painted by somebody who had it described to them. */
export function tongue(prop = false): Lump[] {
  // Black where it was cast, brown where the rain has been at it, and grey where it has been hitting things.
  const iron: Skin = prop ? { ...timber('timberPale', 0.95), scale: 3.2 } : { ...metal('iron', 0.9), rough: 0.6, scale: 1.7 };
  const worn: Skin = prop ? { ...leather('slate', 1.7), rough: 0.5, scale: 1.4 } : { ...metal('iron', 2.1), rough: 0.46, scale: 1.7 };
  const grip = leather(prop ? 'madder' : 'bark', prop ? 1.3 : 0.8);
  const pit = (f: Field, k = 1): Field => rough(f, (x, y, z) => (noise3(x * 26, y * 22, z * 26) * 0.0045 + noise3(x * 70, y * 70, z * 70) * 0.0018 + 0.004 * noise3(x * 9 + 3, y * 9, z * 9)) * k);
  return [
    lump(pit(ring([0, -0.1, 0], 0.052, 0.074, 0.019, [0, 0, 1.57])), W, worn, 0.014),
    lump(pit(limb([0, 0, 0], [0, 0.62, 0], 0.022, 0.034)), W, iron, 0.022),
    lump(ring([0, 0.0, 0], 0.026, 0.026, 0.013), W, iron, 0.008),
    // Something to hold it by that isn't as cold.
    lump(rough(limb([0, 0.05, 0], [0, 0.27, 0], 0.03, 0.033), (x, y, z) => 0.0035 * Math.sin(y * 190 + Math.atan2(x, z)) + 0.002 * noise3(x * 40, y * 40, z * 40)), W, grip, 0.006),
    lump(pit(limb([0, 0.58, 0], [0, 0.73, 0], 0.038, 0.074)), W, iron, 0.045),
    lump(pit(egg([0, 0.82, 0], [0.146, 0.152, 0.146]), 0.8), W, worn, 0.04),
    lump(pit(limb([0, 0.92, 0], [0, 1.055, 0], 0.058, 0.038)), W, iron, 0.034),
    // The crack.
    prop
      ? lump(slab([0.118, 0.84, 0.035], [0.06, 0.13, 0.009], 0.002, [0.2, 0.3, 0.1]), W, leather('black', 1), 0, { dab: true })
      : lump(slab([0.128, 0.84, 0.035], [0.055, 0.14, 0.005], 0.002, [0.2, 0.3, 0.1]), W, iron, 0.004, { cut: true }),
  ];
}
