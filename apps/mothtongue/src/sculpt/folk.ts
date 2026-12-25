// The twelve who came out tonight, and the Herald. Each is meant to be known by their outline.

import { hash, noise3 } from '../render/noise.ts';
import type { Tint } from '../render/palette.ts';
import type { Figure } from './figure.ts';
import { badge, belt, buttons, isTrim, medal, rope, STRAW, wornBy, type Piece } from './trim.ts';
import { tool, type Tool } from './tools.ts';
import { ball, blend, both, below, drum, egg, eyes, filled, hand, head, legs, limb, lump, neck, over, ring, rough, shapeHang as hang, slab, sleeve, weapon, within, without, type Face, type Field, type Hang, type Lump, type P3, type Skin } from './kit.ts';
import { BONE, coatBones, restOf, type Frame, type Rest } from './rig.ts';
import { felted, flesh, knitted, leather, metal, straws, toned, wool } from './skins.ts';
import type { Rgb } from './shape.ts';

export interface Torso {
  /** Half width and depth at the chest, the waist and the hem. */
  chest: readonly [number, number];
  waist: readonly [number, number];
  hem: readonly [number, number];
  /** Height of the hem, and how deep the folds are there. */
  to: number;
  fold: number;
  count?: number;
  /** How far the belly sits forward. */
  belly?: number;
  skin: Skin;
  seed: number;
  /** A front that laps over. */
  lap?: number;
}

/** Shirt, robe or skirts: one piece of cloth from the shoulders down. */
export function torso(f: Frame, o: Torso): Lump {
  const waist = f.hip + 0.13;
  const b = o.belly ?? 0;
  const s = f.stoop;
  const CLOTH: Hang = {
    rings: [
      [f.shoulder + 0.045, f.wide * 0.66, o.chest[1] * 0.62, s * 0.62],
      [f.shoulder - 0.03, f.wide * 1.16, o.chest[1] * 0.93, s * 0.55],
      [f.shoulder - (f.shoulder - waist) * 0.5, o.chest[0], o.chest[1], s * 0.4 + b * 0.35],
      [waist, o.waist[0], o.waist[1], s * 0.12 + b],
      [Math.min(waist - 0.05, f.hip - 0.02), (o.waist[0] + o.hem[0]) / 2, (o.waist[1] + o.hem[1]) / 2, b * 0.6],
      [o.to, o.hem[0], o.hem[1], b * 0.15 - 0.01],
    ],
    folds: [0.004, o.fold],
    count: o.count ?? 7,
    seed: o.seed,
    hem: (a) => o.to + 0.018 * Math.sin(a * 3 + o.seed) + 0.012 * Math.sin(a * 7 + o.seed * 2),
    hollow: Math.max(o.to + 0.16, o.to + (f.hip - o.to) * 0.5),
    thick: 0.028,
  };
  const cloth = hang(CLOTH, noise3);
  const lap = o.lap;
  const d: Field =
    lap === undefined
      ? cloth
      : (x, y, z) => {
          const v = cloth(x, y, z);
          if (v > 0.1 || z < 0) return v;
          return v - 0.018 * Math.max(0, Math.min(1, (lap + (f.shoulder - y) * 0.06 - x) / 0.016));
        };
  return lump(d, BONE.hips, o.skin, 0.02, { bones: coatBones(f, Math.max(0.25, f.hip + 0.1 - o.to)), whole: filled(CLOTH, noise3) });
}

/** A garment cut from the one beneath it. */
export const overlay = (base: Lump, by: number, where: Field, skin: Skin, f: Frame, loose: number, k = 0.012): Lump => lump(over(base.d, by, where), BONE.hips, skin, k, { bones: coatBones(f, loose), whole: over(base.whole ?? base.d, by, where) });

export const pit = (f: Field, deep: number, tight: number, seed: number): Field => rough(f, (x, y, z) => noise3(x * tight + seed, y * tight, z * tight - seed) * deep);

export interface Head {
  f: Frame;
  at: (x: number, y: number, z: number) => P3;
  s: (v: number) => number;
}
export const headOf = (f: Frame): Head => {
  const h = f.crown - f.chin;
  return { f, at: (x, y, z) => [x * h, f.chin + y * h, f.stoop + z * h], s: (v) => v * h };
};
export const on = (d: Field, skin: Skin, k = 0.012, bone: number = BONE.head): Lump => lump(d, bone, skin, k);

export const span = (n: number, a: number, b: number): number => a + (b - a) * hash(n);

/** Hair: a cap of it, leaving the face open, and a row of fat locks laid on over that, each ending where it likes. */
export function hair(h: Head, skin: Skin, o: { long?: number; fringe?: number; wide?: number; tight?: boolean; flick?: number } = {}): Lump[] {
  const w = o.wide ?? 1;
  const long = o.long ?? 0.3;
  const face = egg(h.at(0, 0.32, 0.42), [h.s(0.31), h.s(0.42 - (o.fringe ?? 0) * 0.1), h.s(0.34)]);
  const mop = rough(
    blend([egg(h.at(0, 0.68, -0.06), [h.s(0.42) * w, h.s(0.41), h.s(0.45)]), egg(h.at(0, long + 0.1, -0.16), [h.s(0.38) * w, h.s(0.36), h.s(0.33)])], h.s(0.2)),
    (x, y, z) => {
      const a = Math.atan2(x, z - h.f.stoop);
      return -0.011 * Math.abs(Math.sin(a * 11 + noise3(x * 9, y * 5, z * 9) * 4)) + 0.006;
    },
  );
  const all = [on(without(mop, face, 0.02), o.tight ? skin : toned(skin, 0.7), 0.008)];
  if (o.tight) return all;
  const n = 11;
  const flick = o.flick ?? 0.1;
  for (let i = 0; i < n; i++) {
    const seed = i * 7 + h.f.crown * 97;
    // Round the back, from in front of one ear to in front of the other.
    const a = Math.PI + (i / (n - 1) - 0.5) * 4.2 + span(seed, -0.08, 0.08);
    const [x, z] = [Math.sin(a) * w, Math.cos(a)];
    const lie = span(seed + 1, -0.07, 0.07);
    const end = long + span(seed + 2, -0.16, 0.02);
    const out = flick * span(seed + 3, 0.3, 1.5);
    const at = [
      h.at(x * 0.27, 0.96, z * 0.3 - 0.07),
      h.at(x * 0.42 + lie * 0.4, 0.66, z * 0.44 - 0.08),
      h.at(x * 0.43 + lie, (0.5 + end) / 2, z * 0.42 - 0.13),
      h.at(x * (0.43 + out) + lie * 1.5, end, z * (0.4 + out) - 0.14),
    ] as const;
    const fat = span(seed + 4, 0.085, 0.115);
    const wool = toned(skin, span(seed + 5, 0.82, 1.22));
    at.slice(1).forEach((q, j) => all.push(on(without(limb(at[j] as P3, q, h.s(fat * ([0.7, 1, 0.95][j] as number)), h.s(fat * ([1, 0.95, 0.35][j] as number))), face, 0.015), { ...wool, way: [q[0] - (at[j] as P3)[0], q[1] - (at[j] as P3)[1], q[2] - (at[j] as P3)[2]] }, 0.007)));
  }
  return all;
}

/** Long loose hair or a beard, as a bundle of locks. */
export function locks(points: readonly (readonly [P3, P3, P3])[], r0: number, r1: number, skin: Skin, bones: readonly [number, number], hung?: Lump['bones']): Lump[] {
  const more = hung ? { bones: hung } : {};
  return points.flatMap(([a, b, c], i) => [
    lump(pit(limb(a, b, r0, (r0 + r1) * 0.55), 0.004, 40, i), bones[0], skin, 0.012, more),
    lump(pit(limb(b, c, (r0 + r1) * 0.55, r1), 0.004, 40, i + 9), bones[1], skin, 0.012, more),
  ]);
}
/** One end of a beard is on somebody's chin, and the other is lying on their chest, and they can nod as much as they like. */
export const lies = (f: Frame, long: number): Lump['bones'] => (_x, y, _z, give) => {
  const k = Math.max(0, Math.min(1, (f.chin + 0.02 - y) / long));
  const w = k * k * (3 - 2 * k);
  give(BONE.jaw, 1 - w);
  give(BONE.chest, w);
};

export interface Look {
  frame: Frame;
  face: Face;
  skin: Tint;
  light?: number;
  hands?: number;
  eyes?: { size?: number; pupil?: number; iris?: Tint };
  dress: (f: Frame, r: Rest, h: Head) => { body: Piece[]; face?: Lump[] };
  weapon?: Tool | 'club' | 'horn';
  mud?: number;
  flour?: number;
}

export const F = (hip: number, shoulder: number, chin: number, crown: number, wide: number, more: Partial<Frame> = {}): Frame => ({ hip, shoulder, chin, crown, wide, hipWide: 0.088, arm: (shoulder - hip) * 1.13, stoop: 0.03, ...more });

function twin(cap: Tint, other: Tint): Look {
  return {
    frame: F(0.76, 1.22, 1.285, 1.545, 0.168, { hipWide: 0.092, arm: 0.54 }),
    skin: 'skin',
    face: { skin: 'skin', width: 1.14, cheeks: 1.28, jaw: 1.1, nose: 0.62, noseWide: 1.3, ears: 1.5, brow: 0.9, browColor: 'timber', blush: 1.15, mouthWide: 1.15 },
    eyes: { size: 1.05, pupil: 0.95, iris: 'indigoPale' },
    weapon: 'fork',
    dress: (f, r, h) => ({
      body: [
        ...legs(r, { cloth: wool('oatDark', 0.62), boot: leather('bark', 0.9), boots: 1.1, thick: 1.12, high: 0.2 }),
        torso(f, { chest: [0.212, 0.172], waist: [0.225, 0.198], hem: [0.262, 0.236], to: 0.56, fold: 0.036, belly: 0.03, skin: wool('mossDark', 1.15), seed: 6.1, lap: 0.02 }),
        ...sleeve(r, 'L', wool('mossDark', 1.15), { top: 0.086, elbow: 0.072, cuff: 0.07, shut: true }, wool(other, 0.8)),
        ...sleeve(r, 'R', wool('mossDark', 1.15), { top: 0.086, elbow: 0.072, cuff: 0.07, shut: true }, wool(other, 0.8)),
        belt(f.hip + 0.11, leather('bark', 0.95), { wide: 0.044, buckle: metal('ironWorn', 0.9), at: -0.05 }),
        lump(pit(ring([0, f.shoulder + 0.045, 0.022], 0.108, 0.1, 0.038, [0.12, 0, 0]), 0.008, 22, 4), BONE.neck, knitted(cap, 0.9), 0.012),
        neck(f, flesh('skin')),
      ],
      face: [
        on(pit(both(egg(h.at(0, 0.7, -0.04), [h.s(0.44), h.s(0.42), h.s(0.47)]), (x, y, z) => h.f.chin + h.s(0.7) - y + z * 0.12 + x * 0.05), 0.004, 20, 2), knitted(cap, 0.95), 0.01),
        on(ring(h.at(0, 0.72, -0.03), h.s(0.415), h.s(0.45), h.s(0.075), [0.12, 0, -0.05]), knitted(cap, 0.75), 0.01),
        // Where whoever knitted it cast off, and couldn't be bothered with a bobble.
        on(pit(limb(h.at(0.02, 1.06, -0.07), h.at(0.1, 1.3, -0.13), h.s(0.075), h.s(0.055)), 0.006, 34, 3), knitted(cap, 0.8), 0.03),
        ...hair(h, straws('timber', 0.95), { long: 0.34 }).map((l) => ({ ...l, d: both(l.d, below(h.f.chin + h.s(0.68))) })),
      ],
    }),
  };
}

const LOOKS: Record<number, Look> = {
  // Corporal Maud: a kettle helmet, a chest like a chest of drawers, and a sash she was given for something.
  0: {
    frame: F(0.79, 1.3, 1.36, 1.63, 0.198, { hipWide: 0.1, arm: 0.57 }),
    skin: 'skinRuddy',
    face: { skin: 'skinRuddy', width: 1.08, cheeks: 1.16, jaw: 1.22, chin: 1.2, nose: 0.8, noseWide: 1.18, brow: 1.15, browColor: 'bark', browTilt: 0.5, blush: 0.8, age: 0.55 },
    eyes: { size: 0.94, pupil: 0.9, iris: 'bark' },
    weapon: 'billhook',
    dress: (f, r, h) => {
      const coat = torso(f, { chest: [0.252, 0.205], waist: [0.25, 0.212], hem: [0.292, 0.262], to: 0.52, fold: 0.04, count: 7, belly: 0.03, skin: wool('slate', 0.63), seed: 1.7, lap: 0.03 });
      return {
      body: [
        ...legs(r, { cloth: wool('oatDark', 0.7), boot: leather('black', 1.8), boots: 1.16, thick: 1.2, high: 0.3 }),
        coat,
        ...sleeve(r, 'L', wool('slate', 0.63), { top: 0.098, elbow: 0.082, cuff: 0.082, shut: true }, wool('rust', 0.9)),
        ...sleeve(r, 'R', wool('slate', 0.63), { top: 0.098, elbow: 0.082, cuff: 0.082, shut: true }, wool('rust', 0.9)),
        belt(f.hip + 0.12, leather('bark', 1.1), { wide: 0.066, thick: 0.014, slope: 0.006, buckle: metal('gold', 1.15) }),
        // The sash.
        overlay(coat, 0.028, (x, y) => Math.abs((y - f.hip - 0.31) * 0.76 - x * 0.65) - 0.05, knitted('rust', 1.06), f, 0.36),
        lump(blend([limb([-0.21, f.hip + 0.12, 0.1], [-0.262, f.hip - 0.12, 0.13], 0.03, 0.04)], 0.02), BONE.coatFR, knitted('rust', 1.06), 0.012),
        lump(pit(ring([0, f.shoulder + 0.04, 0.02], 0.115, 0.108, 0.036, [0.1, 0, 0]), 0.006, 26, 7), BONE.neck, wool('oat', 0.7), 0.012),
        buttons([0, 1, 2].map((i) => [0.26 + i * 0.02, f.shoulder - 0.1 - i * 0.09] as const), 0.021),
        neck(f, flesh('skinRuddy'), 1.2),
      ],
      face: [
        on(both(egg(h.at(0, 0.73, -0.04), [h.s(0.47), h.s(0.47), h.s(0.5)]), (_x, y) => h.f.chin + h.s(0.78) - y), metal('ironWorn', 0.9), 0.01),
        on(pit(drum(h.at(0, 0.78, -0.03), h.s(0.72), h.s(0.52), h.s(0.055), 0.008, [0.05, 0, 0.03]), 0.006, 9, 5), metal('ironWorn', 0.82), 0.02),
        on(ball(h.at(0.22, 1.12, 0.2), h.s(0.16)), metal('ironWorn'), 0.03),
        ...hair(h, straws('bark', 0.9), { long: 0.4 }).map((l) => ({ ...l, d: both(l.d, below(h.f.chin + h.s(0.74))) })),
      ].map((l, i) => (i === 2 ? { ...l, cut: true } : l)),
      };
    },
  },

  // Perkin: seventeen, all neck, in his grandfather's helmet.
  1: {
    frame: F(0.89, 1.345, 1.43, 1.69, 0.14, { hipWide: 0.076, arm: 0.58, stoop: 0.045 }),
    skin: 'skinPale',
    face: { skin: 'skinPale', width: 0.92, cheeks: 0.82, jaw: 0.82, chin: 0.72, nose: 0.92, noseWide: 0.85, ears: 1.75, brow: 0.75, browColor: 'hay', browTilt: -0.7, blush: 1, eye: 1.08 },
    eyes: { size: 1.18, pupil: 0.86, iris: 'indigoPale' },
    hands: 1.12,
    weapon: 'fork',
    dress: (f, r, h) => {
      const shirt = torso(f, { chest: [0.165, 0.128], waist: [0.152, 0.126], hem: [0.212, 0.184], to: 0.62, fold: 0.034, count: 6, skin: wool('linen', 0.72), seed: 8.8 });
      return {
      body: [
        ...legs(r, { cloth: wool('timber', 0.75), boot: leather('timber', 0.62), boots: 1.18, thick: 0.76, high: 0.16, wraps: wool('oat', 0.62) }),
        shirt,
        ...sleeve(r, 'L', wool('linen', 0.72), { top: 0.072, elbow: 0.056, cuff: 0.066, short: 0.8, shut: true }),
        ...sleeve(r, 'R', wool('linen', 0.72), { top: 0.072, elbow: 0.056, cuff: 0.066, short: 0.8, shut: true }),
        // A jerkin two sizes too wide.
        overlay(shirt, 0.03, within((_x, y) => f.hip - 0.0 - y, (x, y, z) => (z > 0 ? 0.045 - Math.abs(x) - (y - f.shoulder + 0.22) * 0.12 : -1), (x, y) => Math.abs(x) - 0.155 - Math.max(0, f.shoulder - 0.06 - y)), felted('rust', 0.69), f, 0.4),
        rope(f.hip + 0.13, STRAW, { thick: 0.016, knot: 0.1, ends: [0.17, 0.12], bone: BONE.hips }),
        neck(f, flesh('skinPale'), 0.82),
      ],
      face: [
        on(without(both(egg(h.at(0, 0.72, -0.03), [h.s(0.55), h.s(0.6), h.s(0.58)]), (x, y, z) => h.f.chin + h.s(0.66) - y + (z - h.f.stoop) * -0.05 + x * 0.12), egg(h.at(0, 0.5, 0), [h.s(0.46), h.s(0.5), h.s(0.49)]), 0.01), metal('ironWorn', 0.8), 0),
        on(ring(h.at(0, 0.675, -0.03), h.s(0.53), h.s(0.56), h.s(0.055), [0.05, 0, -0.12]), metal('ironWorn', 0.65), 0.01),
        on(slab(h.at(0, 0.6, 0.52), [h.s(0.045), h.s(0.13), h.s(0.035)], 0.006, [0.1, 0, 0]), metal('ironWorn', 0.8), 0.01),
        on(ball(h.at(0, 1.27, -0.03), h.s(0.06)), metal('gold', 0.8), 0.01),
        ...hair(h, straws('hay', 0.95), { long: 0.34 }).map((l) => ({ ...l, d: both(l.d, below(h.f.chin + h.s(0.68))) })),
      ],
      };
    },
  },

  // Old Dunstan: bent like a question, and most of him is beard.
  2: {
    frame: F(0.75, 1.16, 1.17, 1.43, 0.156, { hipWide: 0.082, arm: 0.56, stoop: 0.2 }),
    skin: 'skin',
    face: { skin: 'skin', light: 0.95, width: 0.98, cheeks: 0.92, jaw: 0.95, nose: 1.5, noseWide: 1.3, noseDrop: 0.8, ears: 1.6, brow: 1.7, browColor: 'linen', browTilt: 0.1, blush: 0.9, age: 1.5 },
    eyes: { size: 0.88, pupil: 0.9, iris: 'indigoPale' },
    weapon: 'rake',
    dress: (f, r, h) => ({
      body: [
        ...legs(r, { cloth: wool('oatDark', 0.6), boot: leather('bark', 0.8), boots: 1.08, thick: 0.86, high: 0.17, wraps: wool('linen', 0.55) }),
        torso(f, { chest: [0.186, 0.168], waist: [0.176, 0.158], hem: [0.244, 0.226], to: 0.44, fold: 0.046, count: 7, skin: wool('sage', 0.62), seed: 11.2, lap: -0.01 }),
        ...sleeve(r, 'L', wool('sage', 0.62), { top: 0.078, elbow: 0.068, cuff: 0.078, shut: true }),
        ...sleeve(r, 'R', wool('sage', 0.62), { top: 0.078, elbow: 0.068, cuff: 0.078, shut: true }),
        rope(f.hip + 0.13, STRAW, { thick: 0.017, knot: -0.75, slope: 0.02 }),
        neck(f, flesh('skin')),
        // The beard goes down inside the belt.
        ...locks(
          [
            [h.at(-0.16, 0.14, 0.2), [-0.07, f.chin - 0.12, f.stoop + 0.07], [-0.05, f.hip + 0.24, 0.155]],
            [h.at(0.16, 0.14, 0.2), [0.07, f.chin - 0.12, f.stoop + 0.07], [0.045, f.hip + 0.2, 0.15]],
            [h.at(0, 0.08, 0.27), [0, f.chin - 0.12, f.stoop + 0.1], [0.005, f.hip + 0.1, 0.165]],
            [h.at(-0.26, 0.24, 0.06), [-0.1, f.chin - 0.07, f.stoop + 0.03], [-0.085, f.hip + 0.32, 0.13]],
            [h.at(0.26, 0.24, 0.06), [0.1, f.chin - 0.07, f.stoop + 0.03], [0.09, f.hip + 0.33, 0.13]],
          ],
          0.052,
          0.022,
          straws('linen', 0.95),
          [BONE.jaw, BONE.chest],
        ),
      ],
      face: [
        // Moustaches.
        on(limb(h.at(-0.02, 0.27, 0.39), h.at(-0.26, 0.12, 0.3), h.s(0.06), h.s(0.02)), straws('linen', 1), 0.012),
        on(limb(h.at(0.02, 0.27, 0.39), h.at(0.26, 0.12, 0.3), h.s(0.06), h.s(0.02)), straws('linen', 1), 0.012),
        // Straw hat, chewed.
        on(
          rough(drum(h.at(0, 0.83, -0.06), h.s(0.98), h.s(0.46), h.s(0.12), 0.01, [-0.06, 0, 0.07]), (x, y, z) => {
            const a = Math.atan2(x, z - f.stoop);
            const out = Math.hypot(x, z - f.stoop);
            return noise3(x * 12, y * 12, z * 12) * 0.012 + Math.max(0, out - 0.17) * (0.25 + 0.35 * Math.abs(Math.sin(a * 9)) ** 4);
          }),
          straws('hay', 0.82),
          0.02,
        ),
        on(pit(egg(h.at(0.01, 0.98, -0.08), [h.s(0.42), h.s(0.3), h.s(0.44)]), 0.01, 16, 6), straws('hay', 0.86), 0.03),
        on(ring(h.at(0, 0.95, -0.075), h.s(0.42), h.s(0.44), h.s(0.045), [-0.06, 0, 0.07]), wool('rust', 0.78), 0.006),
        ...hair(h, straws('linen', 0.85), { long: 0.2 }).map((l) => ({ ...l, d: both(l.d, below(h.f.chin + h.s(0.8))) })),
      ],
    }),
  },

  // Tobit: very nearly a priest.
  3: {
    frame: F(0.82, 1.345, 1.41, 1.67, 0.166, { arm: 0.57 }),
    skin: 'skinTan',
    face: { skin: 'skinTan', light: 1.05, width: 1.06, cheeks: 1.1, jaw: 1, chin: 0.9, nose: 1.05, noseWide: 1.05, brow: 0.85, browColor: 'bark', browTilt: -0.6, ears: 1.2, lips: 1.1, blush: 0.5 },
    eyes: { size: 1.06, pupil: 0.95, iris: 'moss' },
    weapon: 'crook',
    dress: (f, r, h) => ({
      body: [
        ...legs(r, { cloth: wool('bark', 0.9), boot: leather('timber', 0.8), boots: 1, thick: 0.9, high: 0.13 }),
        torso(f, { chest: [0.214, 0.178], waist: [0.24, 0.226], hem: [0.312, 0.292], to: 0.17, fold: 0.066, count: 8, belly: 0.045, skin: wool('bark', 1.5), seed: 4.4 }),
        ...sleeve(r, 'L', wool('bark', 1.5), { top: 0.092, elbow: 0.092, cuff: 0.12, short: 0.86, fold: 0.018, shut: true }),
        ...sleeve(r, 'R', wool('bark', 1.5), { top: 0.092, elbow: 0.092, cuff: 0.12, short: 0.86, fold: 0.018, shut: true }),
        // Cowl, down: a roll of it round his neck, and the rest slumped down his back, coming to a point.
        lump(pit(ring([0, f.shoulder + 0.035, -0.005], 0.15, 0.135, 0.052, [0.24, 0, 0]), 0.012, 14, 5), BONE.chest, wool('timber', 0.62), 0.02),
        lump(
          rough(within((x, y, z) => limb([0, f.shoulder - 0.05, 0], [0.014, f.shoulder - 0.3, 0], 0.158, 0.03)(x, y, (z + 0.155 - (y - f.shoulder) * 0.12) * 2.3) * 0.62), (x, y) => 0.013 * Math.sin((y - 3.4 * x * x) * 66 + 0.6)),
          BONE.chest,
          wool('timber', 0.62),
          0.012,
        ),
        neck(f, flesh('skinTan')),
        // Three knots: one for each of the things he has promised, and he has forgotten two of them.
        rope(f.hip + 0.125, straws('linen', 0.92), { thick: 0.02, ends: [0.4, 0.3], knots: [0.62, 0.8, 0.97] }),
        // Somebody he can't name.
        medal(f.shoulder - 0.25, f.shoulder, metal('gold', 1.1)),
      ],
      face: [
        // A tonsure, only partly on purpose.
        on(rough(ring(h.at(0, 0.72, -0.07), h.s(0.36), h.s(0.38), h.s(0.13), [0.08, 0, 0]), (x, y, z) => -0.01 * Math.abs(Math.sin(Math.atan2(x, z - f.stoop) * 13)) + noise3(x * 30, y * 30, z * 30) * 0.006), straws('bark', 1), 0.01),
        on(egg(h.at(0, 0.5, -0.24), [h.s(0.34), h.s(0.26), h.s(0.18)]), straws('bark', 0.95), 0.02),
      ],
    }),
  },

  // Ansel: here because Sorrel is.
  4: {
    frame: F(0.87, 1.36, 1.43, 1.69, 0.158, { arm: 0.57 }),
    skin: 'skin',
    face: { skin: 'skin', light: 1.04, width: 0.94, cheeks: 0.92, jaw: 0.92, chin: 1.05, nose: 1, noseWide: 0.85, brow: 0.8, browColor: 'black', browTilt: -0.3, blush: 0.7 },
    eyes: { size: 1.06, pupil: 1, iris: 'moss' },
    weapon: 'fork',
    dress: (f, r, h) => {
      const shirt = torso(f, { chest: [0.196, 0.152], waist: [0.166, 0.138], hem: [0.232, 0.208], to: 0.66, fold: 0.034, count: 8, skin: wool('oat', 0.72), seed: 2.2 });
      return {
      body: [
        ...legs(r, { cloth: wool('slate', 0.42), boot: leather('madderDeep', 0.9), boots: 1.0, thick: 0.86, high: 0.38 }),
        shirt,
        ...sleeve(r, 'L', wool('oat', 0.72), { top: 0.092, elbow: 0.08, cuff: 0.06, short: 0.94, fold: 0.017, shut: true }, wool('linen', 0.8)),
        ...sleeve(r, 'R', wool('oat', 0.72), { top: 0.092, elbow: 0.08, cuff: 0.06, short: 0.94, fold: 0.017, shut: true }, wool('linen', 0.8)),
        overlay(shirt, 0.03, within((_x, y) => f.hip + 0.09 - y, (x, y, z) => (z > 0 ? (y - f.shoulder + 0.16) * 0.55 - Math.abs(x) : -1), (x, y) => Math.abs(x) - 0.16 - Math.max(0, f.shoulder - 0.07 - y)), felted('slate', 0.83), f, 0.4),
        buttons([0, 1, 2].map((i) => [0.02, f.shoulder - 0.21 - i * 0.068] as const), 0.018),
        // A kerchief, tied with care.
        lump(pit(ring([0, f.shoulder + 0.05, 0.022], 0.088, 0.086, 0.028, [0.2, 0, 0]), 0.007, 22, 4), BONE.neck, wool('rust', 1.12), 0.012),
        lump(limb([0.01, f.shoulder + 0.03, 0.115], [0.05, f.shoulder - 0.08, 0.152], 0.025, 0.014), BONE.chest, wool('rust', 1.12), 0.012),
        lump(limb([-0.01, f.shoulder + 0.03, 0.115], [-0.035, f.shoulder - 0.06, 0.152], 0.022, 0.012), BONE.chest, wool('rust', 1.12), 0.012),
        neck(f, flesh('skin'), 0.95),
      ],
      face: [
        on(pit(egg(h.at(0.06, 0.95, -0.05), [h.s(0.55), h.s(0.2), h.s(0.54)], [0, 0, -0.22]), 0.012, 14, 2), felted('rust', 0.81), 0.02),
        on(ring(h.at(0, 0.82, -0.05), h.s(0.375), h.s(0.42), h.s(0.055), [0.05, 0, -0.1]), felted('rust', 0.67), 0.012),
        // The feather, which came off something better dressed.
        on(blend([limb(h.at(-0.36, 0.9, 0.05), h.at(-0.56, 1.42, -0.22), 0.016, 0.03), limb(h.at(-0.56, 1.42, -0.22), h.at(-0.5, 1.8, -0.62), 0.03, 0.012)], 0.02), straws('goldPale', 0.9), 0.008, BONE.tail),
        on(limb(h.at(-0.01, 0.265, 0.37), h.at(-0.2, 0.245, 0.31), h.s(0.036), h.s(0.012)), straws('black', 1.6), 0.008),
        on(limb(h.at(0.01, 0.265, 0.37), h.at(0.2, 0.245, 0.31), h.s(0.036), h.s(0.012)), straws('black', 1.6), 0.008),
        on(egg(h.at(0, 0.03, 0.27), [h.s(0.04), h.s(0.055), h.s(0.03)]), straws('black', 1.6), 0.01, BONE.jaw),
        ...hair(h, straws('black', 1.7), { long: 0.3 }).map((l) => ({ ...l, d: both(l.d, below(h.f.chin + h.s(0.84))) })),
      ],
      };
    },
  },

  // Nan Thrupp: buried three husbands and is not impressed.
  5: {
    frame: F(0.68, 1.12, 1.165, 1.43, 0.176, { hipWide: 0.095, arm: 0.5, stoop: 0.06 }),
    skin: 'skinRuddy',
    face: { skin: 'skinRuddy', light: 1.06, width: 1.1, cheeks: 1.3, jaw: 1.16, chin: 1.25, nose: 1.05, noseWide: 1.35, brow: 1, browColor: 'stonePale', browTilt: 0.35, blush: 1.25, age: 1.2, mouthWide: 0.9 },
    eyes: { size: 0.86, pupil: 0.95, iris: 'bark' },
    weapon: 'crook',
    dress: (f, r, h) => {
      const gown = torso(f, { chest: [0.232, 0.205], waist: [0.248, 0.226], hem: [0.382, 0.356], to: 0.13, fold: 0.07, count: 9, belly: 0.03, skin: wool('rust', 0.9), seed: 7.7 });
      return {
      body: [
        ...legs(r, { cloth: wool('bark', 0.9), boot: leather('bark', 0.75), boots: 1.05, thick: 1, high: 0.18 }),
        gown,
        ...sleeve(r, 'L', wool('oatDark', 0.8), { top: 0.092, elbow: 0.078, cuff: 0.074, short: 0.8, shut: true }, wool('linen', 0.7)),
        ...sleeve(r, 'R', wool('oatDark', 0.8), { top: 0.092, elbow: 0.078, cuff: 0.074, short: 0.8, shut: true }, wool('linen', 0.7)),
        // Apron.
        overlay(gown, 0.026, within((_x, y) => 0.21 - y, (_x, y) => y - f.hip - 0.13, (_x, _y, z) => 0.06 - z, (x, y) => Math.abs(x) - 0.2 - (f.hip - y) * 0.12), wool('linen', 0.72), f, 0.4),
        rope(f.hip + 0.13, wool('linen', 0.78), { thick: 0.013, knot: Math.PI, ends: [0.26, 0.2], knots: [], bone: BONE.hips }),
        // A shawl, crossed.
        overlay(gown, 0.034, (x, y, z) => f.shoulder - 0.1 - (z > 0 ? 0.13 * Math.max(0, 1 - Math.abs(x) / 0.2) : 0.1 * Math.max(0, 1 - Math.abs(x) / 0.25)) - y, knitted('sage', 0.66), f, 0.4),
        lump(pit(ring([0, f.shoulder + 0.04, 0.035], 0.14, 0.125, 0.034, [0.1, 0, 0]), 0.006, 22, 5), BONE.chest, knitted('sage', 0.6), 0.02),
        neck(f, flesh('skinRuddy'), 1.15),
      ],
      face: [
        on(without(pit(blend([egg(h.at(0, 0.62, -0.08), [h.s(0.47), h.s(0.49), h.s(0.52)]), egg(h.at(0, 0.18, -0.1), [h.s(0.4), h.s(0.3), h.s(0.36)])], h.s(0.2)), 0.008, 13, 5), blend([egg(h.at(0, 0.4, 0.4), [h.s(0.33), h.s(0.42), h.s(0.42)])], 0.02), 0.02), wool('slate', 0.88), 0.01),
        on(ball(h.at(0.02, -0.04, 0.3), h.s(0.08)), wool('slate', 0.88), 0.02),
        on(limb(h.at(0.03, -0.05, 0.32), h.at(0.22, -0.25, 0.42), h.s(0.05), h.s(0.075)), wool('slate', 0.88), 0.012),
        on(limb(h.at(0, -0.05, 0.32), h.at(-0.14, -0.28, 0.42), h.s(0.05), h.s(0.07)), wool('slate', 0.88), 0.012),
      ],
      };
    },
  },

  6: twin('rust', 'slate'),
  7: twin('slate', 'rust'),

  // Big Bram: very strong and very sorry.
  8: {
    frame: F(0.93, 1.6, 1.655, 1.9, 0.262, { hipWide: 0.125, arm: 0.78, stoop: 0.08 }),
    skin: 'skin',
    hands: 1.5,
    face: { skin: 'skin', light: 0.94, width: 1.06, cheeks: 1.05, jaw: 1.3, chin: 1.3, nose: 0.9, noseWide: 1.5, ears: 1.35, brow: 1.4, browColor: 'bark', browTilt: -0.45, blush: 0.6 },
    eyes: { size: 0.86, pupil: 1, iris: 'bark' },
    weapon: 'club',
    dress: (f, r, h) => {
      const shirt = torso(f, { chest: [0.33, 0.262], waist: [0.336, 0.318], hem: [0.342, 0.31], to: 0.68, fold: 0.036, count: 7, belly: 0.065, skin: wool('oatDark', 0.78), seed: 5.5 });
      return {
      body: [
        ...legs(r, { cloth: wool('mossDark', 1), boot: leather('black', 1.9), boots: 1.42, thick: 1.5, high: 0.32 }),
        shirt,
        // Sleeves rolled above the elbow, and arms like other people's legs.
        ...sleeve(r, 'L', wool('oatDark', 0.78), { top: 0.138, elbow: 0.118, cuff: 0.116, short: 0.06, fold: 0.018, shut: true }),
        ...sleeve(r, 'R', wool('oatDark', 0.78), { top: 0.138, elbow: 0.118, cuff: 0.116, short: 0.06, fold: 0.018, shut: true }),
        ...(['L', 'R'] as const).flatMap((s) => {
          const e = r.joint[BONE[`fore${s}`]] as P3;
          const w = r.joint[BONE[`hand${s}`]] as P3;
          return [lump(pit(limb(e, [e[0] + (w[0] - e[0]) * 0.5, e[1] + (w[1] - e[1]) * 0.5, e[2] + 0.01], 0.09, 0.094), 0.004, 14, 1), BONE[`fore${s}`], flesh('skin', 0.94), 0.04), lump(pit(limb([e[0] + (w[0] - e[0]) * 0.5, e[1] + (w[1] - e[1]) * 0.5, e[2] + 0.01], w, 0.094, 0.06), 0.004, 14, 2), BONE[`fore${s}`], flesh('skin', 0.94), 0.04)];
        }),
        // A smith's apron, bib and skirt.
        overlay(shirt, 0.03, within((_x, y) => 0.67 - y, (_x, y) => y - f.shoulder + 0.13, (_x, _y, z) => 0.04 - z, (x, y) => Math.abs(x) - (y > f.hip + 0.16 ? 0.155 : 0.27)), leather('timber', 0.62), f, 0.5),
        lump(hang({ rings: [[0.76, 0.27, 0.25, 0.03], [0.44, 0.3, 0.29, 0.05]], folds: [0.01, 0.03], count: 6, seed: 5.5, hem: () => 0.48, hollow: 0.7, thick: 0.03 }, noise3), BONE.hips, leather('timber', 0.6), 0.012, { bones: coatBones(f, 0.5) }),
        belt(f.hip + 0.13, leather('bark', 1.0), { wide: 0.085, thick: 0.018, slope: 0.012, buckle: metal('ironWorn', 1) }),
        badge(f.shoulder - 0.13, [-1, 1].map((m) => [[m * 0.128, -0.035], [m * 0.13, 0.02], [m * 0.126, 0.075], [m * 0.118, 0.125]] as const), 0.017, leather('timber', 0.8)),
        neck(f, flesh('skin', 0.94), 1.9),
      ],
      face: [
        on(rough(egg(h.at(0, 0.12, 0.17), [h.s(0.31), h.s(0.21), h.s(0.24)]), (x, y, z) => -0.009 * Math.abs(Math.sin(x * 130 + noise3(x * 20, y * 20, z * 20) * 2))), straws('bark', 0.8), 0.01, BONE.jaw),
        on(limb(h.at(-0.2, 0.25, 0.29), h.at(0.2, 0.25, 0.29), h.s(0.055), h.s(0.055)), straws('bark', 0.8), 0.02),
        on(egg(h.at(0, 0.195, 0.4), [h.s(0.1), h.s(0.028), h.s(0.1)]), leather('madderDeep', 0.3), 0.006),
      ].map((l, i) => (i === 2 ? { ...l, cut: true } : l)),
      };
    },
  },

  // Jessop, straight from the mill, with the mill still on him.
  9: {
    frame: F(0.8, 1.29, 1.35, 1.615, 0.166, { arm: 0.55, stoop: 0.05 }),
    skin: 'skinPale',
    flour: 0.6,
    face: { skin: 'skinPale', width: 1, cheeks: 1, jaw: 0.95, nose: 1.15, noseWide: 1.1, brow: 1.1, browColor: 'linen', browTilt: -0.2, age: 0.7, blush: 1.3 },
    eyes: { size: 1, pupil: 0.9, iris: 'stone' },
    weapon: 'flail',
    dress: (f, r, h) => ({
      body: [
        ...legs(r, { cloth: wool('bark', 0.9), boot: leather('oatDark', 0.8), boots: 1.05, thick: 0.98, high: 0.17 }),
        torso(f, { chest: [0.208, 0.17], waist: [0.206, 0.182], hem: [0.292, 0.262], to: 0.38, fold: 0.054, count: 7, belly: 0.02, skin: wool('slate', 0.9), seed: 9.4 }),
        ...sleeve(r, 'L', wool('slate', 0.9), { top: 0.086, elbow: 0.078, cuff: 0.086, short: 0.84, fold: 0.016, shut: true }),
        ...sleeve(r, 'R', wool('slate', 0.9), { top: 0.086, elbow: 0.078, cuff: 0.086, short: 0.84, fold: 0.016, shut: true }),
        rope(f.hip + 0.125, straws('oatDark', 0.95), { thick: 0.017, knot: 0.55, ends: [0.22, 0.16], bone: BONE.coatFL }),
        // A sack, over his shoulders.
        lump(pit(hang({ rings: [[f.shoulder + 0.07, 0.11, 0.11, 0.03], [f.shoulder - 0.0, 0.2, 0.17, 0.02], [f.shoulder - 0.12, 0.262, 0.212, 0.012]], folds: [0.004, 0.02], count: 6, seed: 6.6, hollow: f.shoulder - 0.02 }, noise3), 0.005, 15, 3), BONE.chest, wool('oatmeal', 0.95), 0.014),
        // The one good thing he has on, and it is to keep the dust out.
        lump(pit(ring([0, f.shoulder + 0.075, 0.02], 0.098, 0.092, 0.03, [0.12, 0, 0]), 0.005, 22, 5), BONE.chest, knitted('gold', 0.8), 0.014),
        neck(f, flesh('skinPale')),
      ],
      face: [
        // A miller's cap, collapsed.
        on(pit(blend([egg(h.at(-0.05, 0.98, -0.1), [h.s(0.58), h.s(0.2), h.s(0.56)], [0, 0, 0.2]), egg(h.at(-0.42, 0.86, -0.14), [h.s(0.24), h.s(0.2), h.s(0.3)])], h.s(0.2)), 0.014, 13, 2), wool('oat', 0.8), 0.02),
        on(ring(h.at(0, 0.8, -0.05), h.s(0.375), h.s(0.415), h.s(0.065), [0.04, 0, 0.06]), wool('oatDark', 0.85), 0.012),
        ...hair(h, straws('stonePale', 0.9), { long: 0.3 }).map((l) => ({ ...l, d: both(l.d, below(h.f.chin + h.s(0.82))) })),
      ],
    }),
  },

  // Wilf: eighteen, and knitted for.
  10: {
    frame: F(0.95, 1.475, 1.56, 1.82, 0.142, { hipWide: 0.076, arm: 0.63, stoop: 0.07 }),
    skin: 'skinPale',
    face: { skin: 'skinPale', light: 0.96, width: 0.86, cheeks: 0.76, jaw: 0.84, chin: 0.9, nose: 1.75, noseWide: 0.95, noseDrop: 0.3, ears: 1.35, brow: 0.85, browColor: 'madder', browTilt: -0.9, blush: 1.2 },
    eyes: { size: 1.12, pupil: 0.84, iris: 'moss' },
    weapon: 'fork',
    dress: (f, r, h) => ({
      body: [
        ...legs(r, { cloth: wool('slate', 0.62), boot: leather('timber', 0.7), boots: 1.12, thick: 0.72, high: 0.15 }),
        torso(f, { chest: [0.162, 0.13], waist: [0.148, 0.124], hem: [0.202, 0.182], to: 0.74, fold: 0.03, count: 6, skin: wool('timber', 0.85), seed: 3.9, lap: 0.0 }),
        ...sleeve(r, 'L', wool('timber', 0.85), { top: 0.07, elbow: 0.054, cuff: 0.054, short: 0.82, shut: true }),
        ...sleeve(r, 'R', wool('timber', 0.85), { top: 0.07, elbow: 0.054, cuff: 0.054, short: 0.82, shut: true }),
        belt(f.hip + 0.13, leather('bark', 1.1), { wide: 0.038, buckle: metal('gold', 0.9), at: -0.3 }),
        // The scarf. She started it in spring and nobody told her to stop.
        ...[0, 1, 2].map((i) => lump(pit(ring([0, f.shoulder + 0.02 + i * 0.045, 0.026 + i * 0.006], 0.118 - i * 0.008, 0.112 - i * 0.006, 0.036, [0.12 - i * 0.14, 0, 0.1 - i * 0.12]), 0.006, 22, i), BONE.neck, knitted(i === 1 ? 'goldDeep' : 'madder', i === 1 ? 1.2 : 0.95), 0.008)),
        ...[0, 1, 2, 3, 4].map((i) => lump(pit(limb([0.055 + i * 0.004, f.shoulder + 0.02 - i * 0.14, 0.142 + i * 0.006], [0.06 + i * 0.004, f.shoulder - 0.11 - i * 0.14, 0.148 + i * 0.006], 0.036, 0.037), 0.005, 24, i), i < 2 ? BONE.chest : BONE.coatFL, knitted(i % 2 ? 'goldDeep' : 'madder', i % 2 ? 1.2 : 0.95), 0.006)),
        neck(f, flesh('skinPale'), 0.8),
      ],
      face: [
        on(pit(both(egg(h.at(0, 0.74, -0.05), [h.s(0.4), h.s(0.4), h.s(0.44)]), (_x, y) => h.f.chin + h.s(0.72) - y), 0.005, 20, 2), knitted('moss', 1), 0.012),
        on(ring(h.at(0, 0.73, -0.05), h.s(0.37), h.s(0.41), h.s(0.06), [0.06, 0, 0.04]), knitted('timberPale', 0.85), 0.01),
        on(limb(h.at(0, 1.02, -0.1), h.at(0.1, 1.2, -0.42), h.s(0.25), h.s(0.15)), knitted('moss', 1), 0.05, BONE.tail),
        on(limb(h.at(0.1, 1.2, -0.42), h.at(0.22, 0.86, -0.78), h.s(0.15), h.s(0.07)), knitted('moss', 0.95), 0.02, BONE.tail2),
        // Tied off, with the ends left hanging.
        ...[-1, 0, 1].map((i) => on(limb(h.at(0.215, 0.87, -0.78), h.at(0.24 + i * 0.07, 0.62 + Math.abs(i) * 0.05, -0.83), h.s(0.045), h.s(0.03)), knitted('timberPale', 0.85), 0.012, BONE.tail2)),
        ...hair(h, straws('ginger', 1), { long: 0.17, flick: 0.2 }).map((l) => ({ ...l, d: both(l.d, below(h.f.chin + h.s(0.72))) })),
      ],
    }),
  },

  // Sorrel: the only one of them who can fight.
  11: {
    frame: F(0.87, 1.345, 1.415, 1.67, 0.156, { arm: 0.56 }),
    skin: 'skinDeep',
    face: { skin: 'skinDeep', light: 1.15, width: 0.96, cheeks: 1.02, jaw: 0.92, chin: 0.95, nose: 0.85, noseWide: 1.1, brow: 0.95, browColor: 'black', browTilt: 0.55, blush: 0.5, lips: 1.2 },
    eyes: { size: 1.08, pupil: 1.05, iris: 'bark' },
    weapon: 'rake',
    dress: (f, r, h) => ({
      body: [
        ...legs(r, { cloth: wool('bark', 1.1), boot: leather('timber', 0.75), boots: 1.02, thick: 0.95, high: 0.36, wraps: undefined }),
        torso(f, { chest: [0.188, 0.152], waist: [0.158, 0.136], hem: [0.256, 0.23], to: 0.55, fold: 0.05, count: 7, skin: wool('moss', 0.95), seed: 12.5, lap: 0.02 }),
        ...sleeve(r, 'L', wool('oat', 0.76), { top: 0.08, elbow: 0.07, cuff: 0.07, short: 0.66, fold: 0.016, shut: true }, wool('oat', 0.7)),
        ...sleeve(r, 'R', wool('oat', 0.76), { top: 0.08, elbow: 0.07, cuff: 0.07, short: 0.66, fold: 0.016, shut: true }, wool('oat', 0.7)),
        belt(f.hip + 0.13, leather('timber', 0.9), { wide: 0.052, slope: -0.02, buckle: metal('gold', 1.1) }),
        on(pit(slab([-0.18, f.hip + 0.05, 0.05], [0.04, 0.055, 0.06], 0.025), 0.004, 20, 1), leather('timber', 0.7), 0.01, BONE.hips),
        neck(f, flesh('skinDeep', 1.15), 0.9),
      ],
      face: [
        ...hair(h, straws('black', 2.1), { long: 0.4, fringe: 0.6, wide: 1.04, tight: true }),
        // One long plait, brought forward out of the way of the rake.
        ...[0, 1, 2, 3, 4, 5, 6].map((i) => on(pit(egg([0.075 + 0.055 * Math.sin(i * 0.5 + 0.4), f.chin + 0.05 - i * 0.062, 0.02 + i * 0.024 - Math.max(0, i - 4) * 0.006], [0.036 - i * 0.0016, 0.042, 0.033], [0, 0, i % 2 ? 0.5 : -0.5]), 0.004, 40, i), straws('black', 2.1), 0.008, i < 2 ? BONE.head : i < 5 ? BONE.chest : BONE.chest)),
        on(ring([0.11, f.chin + 0.05 - 6.4 * 0.062, 0.155], 0.02, 0.02, 0.012), wool('rust', 1.23), 0.004, BONE.chest),
        on(ring(h.at(0, 0.8, -0.05), h.s(0.42), h.s(0.45), h.s(0.03), [-0.2, 0, 0]), wool('rust', 1.06), 0.006),
      ],
    }),
  },

  // The Herald: a voice, and enough man to hold it up.
  12: {
    frame: F(0.92, 1.455, 1.525, 1.79, 0.188, { arm: 0.6, stoop: 0.02 }),
    skin: 'skinPale',
    face: { skin: 'skinPale', light: 0.98, width: 0.98, cheeks: 1.08, jaw: 1.08, chin: 1.15, nose: 1.25, noseWide: 0.95, noseDrop: -0.3, brow: 0.9, browColor: 'timber', browTilt: -0.15, blush: 1.1, age: 0.4, mouthWide: 1.1 },
    eyes: { size: 0.96, pupil: 0.95, iris: 'indigoPale' },
    weapon: 'horn',
    dress: (f, r, h) => {
      const shirt = torso(f, { chest: [0.236, 0.226], waist: [0.206, 0.206], hem: [0.282, 0.262], to: 0.6, fold: 0.05, count: 9, belly: 0.055, skin: wool('linen', 0.95), seed: 10.1 });
      return {
      body: [
        ...legs(r, { cloth: wool('madder', 0.85), boot: leather('black', 2), boots: 1.05, thick: 0.92, high: 0.42 }),
        shirt,
        ...sleeve(r, 'L', wool('indigo', 1.15), { top: 0.118, elbow: 0.082, cuff: 0.062, fold: 0.02, shut: true }, wool('linen', 1)),
        ...sleeve(r, 'R', wool('indigo', 1.15), { top: 0.118, elbow: 0.082, cuff: 0.062, fold: 0.02, shut: true }, wool('linen', 1)),
        // A tabard, half and half, with somebody's idea of an ear on it.
        ...[1, -1].map((m) =>
          overlay(shirt, 0.03, within((x, y) => 0.7 + 0.035 * Math.cos(x * 60) - y, (x) => (m > 0 ? -x : x), (x, y) => Math.abs(x) - 0.17 - Math.max(0, f.hip + 0.2 - y) * 0.12), wool(m > 0 ? 'madder' : 'indigo', m > 0 ? 1 : 1.15), f, 0.4, 0.004),
        ),
        badge(f.hip + 0.34, [
          [[-0.012, -0.1], [-0.038, -0.07], [-0.058, -0.01], [-0.052, 0.055], [-0.008, 0.095], [0.042, 0.082], [0.062, 0.035], [0.046, -0.012], [0.02, -0.045], [0.014, -0.085], [-0.012, -0.1]],
          [[0.03, 0.04], [0.004, 0.056], [-0.022, 0.034], [-0.014, 0.004], [0.004, -0.018], [-0.004, -0.044]],
        ], 0.014, felted('goldPale', 0.95)),
        belt(f.hip + 0.14, leather('black', 2), { wide: 0.05, buckle: metal('gold', 1.15) }),
        lump(rough(ring([0, f.shoulder + 0.055, 0.02], 0.13, 0.13, 0.034, [0.06, 0, 0]), (x, _y, z) => 0.014 * Math.sin(Math.atan2(x, z) * 16)), BONE.neck, wool('linen', 1.1), 0.01),
        neck(f, flesh('skinPale'), 1.1),
      ],
      face: [
        on(pit(egg(h.at(0, 0.86, -0.04), [h.s(0.44), h.s(0.36), h.s(0.47)]), 0.006, 16, 3), felted('indigo', 0.95), 0.02),
        on(rough(drum(h.at(0.02, 0.84, -0.04), h.s(0.84), h.s(0.8), h.s(0.04), 0.012, [-0.1, 0, -0.2]), (x, y, z) => noise3(x * 6, y * 6, z * 6) * 0.018), felted('indigo', 0.85), 0.03),
        on(ring(h.at(0, 0.92, -0.04), h.s(0.42), h.s(0.45), h.s(0.045), [-0.05, 0, -0.1]), wool('gold', 0.95), 0.006),
        // The plume has its own opinions.
        ...[0, 1, 2, 3, 4, 5].map((i) => {
          const p = (t: number): P3 => h.at(-0.36 - 0.36 * Math.sin(t * 1.5), 1.0 + t * 1.25 - t * t * 0.5, -0.1 - t * t * 0.85);
          return on(rough(limb(p(i / 5), p((i + 1) / 5), h.s(0.15 + 0.09 * Math.sin((i / 5) * 3)), h.s(0.15 + 0.09 * Math.sin(((i + 1) / 5) * 3) - (i === 5 ? 0.08 : 0))), (x, y, z) => 0.012 * Math.sin(y * 90 + x * 60 + noise3(x * 20, y * 20, z * 20) * 2)), straws('madderBright', 0.85), 0.02, i < 3 ? BONE.tail : BONE.tail2);
        }),
        on(limb(h.at(-0.015, 0.27, 0.39), h.at(-0.27, 0.32, 0.31), h.s(0.04), h.s(0.01)), straws('timber', 1.1), 0.008),
        on(limb(h.at(0.015, 0.27, 0.39), h.at(0.27, 0.32, 0.31), h.s(0.04), h.s(0.01)), straws('timber', 1.1), 0.008),
        // It takes him an hour every morning.
        ...hair(h, straws('hay', 1.05), { long: 0.2, flick: 0.24, wide: 1.06 }).map((l) => ({ ...l, d: both(l.d, below(h.f.chin + h.s(0.86))) })),
      ],
      };
    },
  },
};

export const FOLK_COUNT = Object.keys(LOOKS).length;

/** Dressed, and made ready to be sculpted. `id` is only so that no two of them are marked the same. */
export function figureOf(look: Look, id: number): Figure {
  const f = look.frame;
  const r = restOf(f);
  const h = headOf(f);
  const skin = flesh(look.skin, look.light ?? 1);
  const { body: pieces, face } = look.dress(f, r, h);
  const body = pieces.filter((p): p is Lump => !isTrim(p));
  const flour = look.flour ?? 0;
  const held = look.weapon;
  // How far up the mud comes, on somebody that high.
  const splash = 0.34 * Math.min(1, f.hip / 0.8);
  return {
    frame: f,
    rest: r,
    body,
    face: [...head(r, f, { ...look.face, light: look.light }), ...(face ?? [])],
    hands: [...hand(r, 'L', skin, (look.hands ?? 1) * 1.1), ...hand(r, 'R', skin, (look.hands ?? 1) * 1.1)],
    weapon: held === 'club' || held === 'horn' ? weapon(held, id * 3.7) : [],
    tool: (into, care) => {
      if (held && held !== 'club' && held !== 'horn') tool(into, held, id * 3.7, care);
    },
    coarse: 1.32,
    extra: (out, far) => {
      eyes(out, r, f, { ...look.eyes, lid: skin.color.map((v) => v * 0.92) as unknown as Rgb });
      const worn = wornBy(body);
      for (const p of pieces) if (isTrim(p)) p.on(out, worn, far);
    },
    tone: (p, n, c) => {
      const mud = Math.max(0, Math.min(1, (splash - p[1] + noise3(p[0] * 7 + id, p[1] * 3, p[2] * 7) * 0.16) / 0.36)) * (look.mud ?? 0.7);
      const pot = 1 + noise3(p[0] * 3.1 + id * 5, p[1] * 2.3, p[2] * 3.1) * 0.2;
      const white = flour * Math.max(0, n[1] * 0.6 + 0.25 + noise3(p[0] * 9, p[1] * 9, p[2] * 9) * 0.6);
      const mudC: Rgb = [0.07, 0.048, 0.033];
      for (let i = 0; i < 3; i++) {
        let v = (c[i] as number) * pot;
        v += ((mudC[i as 0 | 1 | 2] as number) - v) * mud;
        v += (0.74 - v) * Math.min(0.7, white) * 0.62;
        c[i] = v;
      }
    },
  };
}

export const folkFigure = (id: number): Figure => figureOf(LOOKS[id] as Look, id);
