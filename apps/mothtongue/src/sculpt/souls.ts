// The fifteen who live between the field and the far side of the square. Six of them pass a story on, and
// what each of them does to it can be read off their clothes before they open their mouths: the one who
// forgets has tied knots in himself, the one who joins things is wearing two of everything.

import { noise3 } from '../render/noise.ts';
import type { Tint } from '../render/palette.ts';
import type { SoulKey, StrayKey } from '../sim/souls.ts';
import type { Figure } from './figure.ts';
import { F, figureOf, hair, lies, locks, on, overlay, pit, span, torso, type Head, type Look } from './folk.ts';
import { ball, below, blend, both, drum, egg, legs, limb, lump, mix, neck, ring, rough, shapeHang as hang, slab, sleeve, within, without, type Field, type Lump, type P3, type Skin } from './kit.ts';
import { BONE, coatBones, type Frame, type Rest } from './rig.ts';
import { felted, flesh, knitted, leather, metal, straws, timber, wool } from './skins.ts';
import { coin, cord, pole, strap, through } from './sweep.ts';
import { badge, belt, buttons, medal, rope, STRAW, type Trim } from './trim.ts';

type Cuffs = Parameters<typeof sleeve>[3];

const SIDES = ['L', 'R'] as const;
/** Squirrel. */
const FUR: Skin = { ...felted('timber', 1.05), scale: 7 };
export const sleeves = (r: Rest, skin: Skin | readonly [Skin, Skin], size: Cuffs, trim?: Skin): Lump[] =>
  SIDES.flatMap((s, i) => sleeve(r, s, 'color' in skin ? skin : (skin[i] as Skin), { shut: true, ...size }, trim));

/** A forearm with nothing on it, for people who work for a living. */
export const bare = (r: Rest, c: Tint, light: number, thick: number): Lump[] =>
  SIDES.flatMap((s) => {
    const e = r.joint[BONE[`fore${s}`]] as P3;
    const w = r.joint[BONE[`hand${s}`]] as P3;
    const m = mix(e, w, 0.45);
    return [
      lump(limb(e, m, 0.05 * thick, 0.053 * thick), BONE[`fore${s}`], flesh(c, light), 0.03),
      lump(limb(m, w, 0.053 * thick, 0.036 * thick), BONE[`fore${s}`], flesh(c, light), 0.03),
    ];
  });

/** One of each. */
export const oddLegs = (r: Rest, look: Parameters<typeof legs>[1], left: Partial<Parameters<typeof legs>[1]>, right: Partial<Parameters<typeof legs>[1]>): Lump[] => {
  const LEFT: ReadonlySet<number> = new Set([BONE.thighL, BONE.shinL, BONE.footL]);
  return [...legs(r, { ...look, ...left }).filter((l) => LEFT.has(l.bone)), ...legs(r, { ...look, ...right }).filter((l) => !LEFT.has(l.bone))];
};

/** Something wound round the neck. */
export const wrap = (f: Frame, skin: Skin, o: { r?: number; thick?: number; up?: number; tilt?: number; bone?: number } = {}): Lump =>
  lump(pit(ring([0, f.shoulder + (o.up ?? 0.04), 0.02], o.r ?? 0.115, (o.r ?? 0.115) * 0.94, o.thick ?? 0.034, [o.tilt ?? 0.12, 0, 0]), 0.007, 22, 5), o.bone ?? BONE.neck, skin, 0.012);

/** A shawl over the shoulders, coming to a point behind and crossing in front. */
export const shawl = (base: Lump, f: Frame, skin: Skin, o: { front?: number; back?: number; off?: number; top?: number } = {}): Lump =>
  overlay(base, o.off ?? 0.032, (x, y, z) => Math.max(y - (o.top ?? 9), f.shoulder - 0.09 - (z > 0 ? (o.front ?? 0.14) * Math.max(0, 1 - Math.abs(x) / 0.2) : (o.back ?? 0.2) * Math.max(0, 1 - Math.abs(x) / 0.24)) - y), skin, f, 0.4);

export const apron = (base: Lump, f: Frame, skin: Skin, o: { to: number; top?: number; wide?: number; off?: number }): Lump =>
  overlay(base, o.off ?? 0.026, within((_x, y) => o.to - y, (_x, y) => y - (o.top ?? f.hip + 0.13), (_x, _y, z) => 0.05 - z, (x, y) => Math.abs(x) - (o.wide ?? 0.2) - Math.max(0, f.hip - y) * 0.12), skin, f, 0.4);

/** Kept off the face by whatever is on top of it. */
export const under = (h: Head, l: Lump[], top: number): Lump[] => l.map((x) => ({ ...x, d: both(x.d, below(h.f.chin + h.s(top))) }));

/** A thread tied round something, with the ends left up, so that they will remember. */
export const tied = (at: P3, r: number, skin: Skin, bone: number, turn = 0): Trim => ({
  on: (into, _worn, far) => {
    cord(into, (u) => [at[0] + Math.cos(u * 6.283) * r, at[1] + 0.004 * Math.sin(u * 6.283 + turn), at[2] + Math.sin(u * 6.283) * r], 0.0065, skin, bone, { turns: 9, steps: far ? 8 : 18, sides: 5 });
    for (const m of [-1, 1]) {
      const a = turn + m * 0.5;
      pole(into, through([[at[0] + Math.sin(turn) * r, at[1], at[2] + Math.cos(turn) * r], [at[0] + Math.sin(a) * (r + 0.02), at[1] + 0.012, at[2] + Math.cos(a) * (r + 0.02)], [at[0] + Math.sin(a) * (r + 0.036), at[1] - 0.012, at[2] + Math.cos(a) * (r + 0.036)]]), (u) => 0.006 * (1 - u * 0.4), skin, bone, { sides: 4, steps: far ? 2 : 4 });
    }
  },
});

const LOOKS: Record<SoulKey | StrayKey, Look> = {
  // Gaffer Mump: a sheepskin, a sheep, and a knot in everything that he mustn't forget.
  mump: {
    frame: F(0.74, 1.17, 1.2, 1.475, 0.165, { hipWide: 0.086, arm: 0.56, stoop: 0.13 }),
    skin: 'skinTan',
    face: { skin: 'skinTan', light: 1.12, width: 0.98, cheeks: 1.0, jaw: 0.95, nose: 1.35, noseWide: 1.5, noseDrop: 0.5, ears: 1.85, brow: 1.9, browColor: 'linen', browTilt: -0.75, blush: 1.1, age: 1.3 },
    eyes: { size: 0.96, pupil: 0.8, iris: 'indigoPale' },
    dress: (f, r, h) => {
      const smock = torso(f, { chest: [0.205, 0.178], waist: [0.21, 0.19], hem: [0.292, 0.268], to: 0.36, fold: 0.058, count: 9, belly: 0.02, skin: wool('oatDark', 1.0), seed: 21.4 });
      const red = wool('madderBright', 0.95);
      const wrist = (s: 'L' | 'R', t: number): P3 => mix(r.joint[BONE[`fore${s}`]] as P3, r.joint[BONE[`hand${s}`]] as P3, t);
      return {
        body: [
          // One boot, and one slipper. He has looked.
          ...oddLegs(r, { cloth: wool('bark', 1.1), boot: leather('bark', 0.95), boots: 1.1, thick: 0.92, high: 0.24 }, { wraps: wool('oat', 0.7) }, { boot: felted('rust', 1.0), high: 0.1, boots: 1.02, cloth: wool('oat', 0.6) }),
          smock,
          ...sleeves(r, wool('oatDark', 1.0), { top: 0.088, elbow: 0.082, cuff: 0.084, fold: 0.018 }),
          // The sheepskin, inside out.
          fleece(smock, f),
          rope(f.hip + 0.12, STRAW, { thick: 0.016, knot: 0.35, ends: [0.22, 0.15], knots: [0.4, 0.7, 0.96], bone: BONE.hips }),
          neck(f, flesh('skinTan', 1.1)),
          ...locks(
            [
              [h.at(-0.15, 0.13, 0.22), [-0.055, f.chin - 0.05, f.stoop + 0.09], [-0.02, f.chin - 0.135, f.stoop + 0.095]],
              [h.at(0.15, 0.13, 0.22), [0.055, f.chin - 0.05, f.stoop + 0.09], [0.02, f.chin - 0.135, f.stoop + 0.095]],
              [h.at(0, 0.08, 0.28), [0, f.chin - 0.06, f.stoop + 0.115], [0, f.chin - 0.14, f.stoop + 0.1]],
              // Past the knot it goes its own way.
              [[0, f.chin - 0.135, f.stoop + 0.1], [-0.02, f.chin - 0.18, f.stoop + 0.11], [-0.05, f.chin - 0.235, f.stoop + 0.12]],
              [[0, f.chin - 0.135, f.stoop + 0.1], [0.02, f.chin - 0.18, f.stoop + 0.11], [0.045, f.chin - 0.225, f.stoop + 0.12]],
            ],
            0.043,
            0.02,
            straws('linen', 0.92),
            [BONE.jaw, BONE.jaw],
            lies(f, 0.2),
          ),
          tied([0, f.chin - 0.137, f.stoop + 0.1], 0.036, red, BONE.chest, 0.2),
          tied(wrist('L', 0.98), 0.046, red, BONE.foreL, 1.2),
          tied(wrist('R', 0.96), 0.046, red, BONE.foreR, -1.4),
        ],
        face: [
          on(limb(h.at(-0.02, 0.27, 0.39), h.at(-0.28, 0.1, 0.31), h.s(0.062), h.s(0.022)), straws('linen', 0.98), 0.012),
          on(limb(h.at(0.02, 0.27, 0.39), h.at(0.28, 0.1, 0.31), h.s(0.062), h.s(0.022)), straws('linen', 0.98), 0.012),
          // A hat that was tall. It has been sat on, and he can't think by whom.
          on(rough(drum(h.at(0, 0.86, -0.05), h.s(0.86), h.s(0.82), h.s(0.075), 0.01, [0.05, 0, -0.1]), (x, y, z) => noise3(x * 9, y * 9, z * 9) * 0.02 + 0.04 * Math.max(0, Math.hypot(x, z - f.stoop) - 0.15) * Math.sin(Math.atan2(x, z - f.stoop) * 3)), felted('timber', 0.72), 0.02),
          on(pit(blend([egg(h.at(0, 1.02, -0.06), [h.s(0.43), h.s(0.28), h.s(0.45)]), egg(h.at(0.09, 1.3, -0.12), [h.s(0.33), h.s(0.22), h.s(0.34)], [0, 0, -0.35])], h.s(0.12)), 0.012, 12, 6), felted('timber', 0.76), 0.03),
          on(ring(h.at(0, 0.965, -0.055), h.s(0.44), h.s(0.46), h.s(0.036), [0.05, 0, -0.1]), wool('madderBright', 0.8), 0.006),
          ...under(h, hair(h, straws('linen', 0.86), { long: 0.18, flick: 0.18 }), 0.82),
        ],
      };
    },
  },

  // Mistress Comfit: sweets, ribbons, and the best of everybody. There is gold round every edge of her.
  comfit: {
    frame: F(0.71, 1.15, 1.2, 1.47, 0.176, { hipWide: 0.095, arm: 0.52, stoop: 0.03 }),
    skin: 'skin',
    light: 1.1,
    face: { skin: 'skin', light: 1.12, width: 1.12, cheeks: 1.42, jaw: 1.06, chin: 1.0, nose: 0.7, noseWide: 1.1, noseDrop: -0.4, brow: 0.7, browColor: 'timber', browTilt: -0.55, blush: 1.0, mouthWide: 1.25, lips: 1.2, age: 0.2 },
    eyes: { size: 1.02, pupil: 1.05, iris: 'moss' },
    dress: (f, r, h) => {
      const gown = torso(f, { chest: [0.234, 0.21], waist: [0.236, 0.216], hem: [0.4, 0.374], to: 0.11, fold: 0.078, count: 10, belly: 0.03, skin: wool('slate', 1.0), seed: 17.7 });
      const gilt = wool('gold', 1.05);
      return {
        body: [
          ...legs(r, { cloth: wool('oat', 0.7), boot: leather('bark', 1.0), boots: 1.0, thick: 0.95, high: 0.16 }),
          gown,
          ...sleeves(r, wool('rust', 1.1), { top: 0.1, elbow: 0.086, cuff: 0.07, short: 0.86, fold: 0.016 }, gilt),
          shawl(gown, f, knitted('oatPale', 0.86), { front: 0.17, back: 0.24 }),
          apron(gown, f, wool('oatDark', 0.9), { to: 0.3, wide: 0.19 }),
          wrap(f, knitted('oat', 0.9), { r: 0.13, thick: 0.03 }),
          rope(f.hip + 0.13, gilt, { thick: 0.013, knot: 0.7, ends: [0.32, 0.24], bone: BONE.hips }),
          neck(f, flesh('skin', 1.08), 1.1),
          // Two rows of gold cord round the bottom, because one would have looked as if she had run out.
          hemmed(0.17, gilt, 0.011),
          hemmed(0.215, gilt, 0.008),
          tray(f),
        ],
        face: [
          // A bonnet with a brim you could shelter a family under.
          on(without(pit(blend([egg(h.at(0, 0.66, -0.12), [h.s(0.5), h.s(0.5), h.s(0.52)]), egg(h.at(0, 0.24, -0.16), [h.s(0.4), h.s(0.3), h.s(0.34)])], h.s(0.2)), 0.008, 12, 5), egg(h.at(0, 0.4, 0.36), [h.s(0.36), h.s(0.46), h.s(0.4)]), 0.02), wool('madder', 0.98), 0.01),
          on(rough(without(drum(h.at(0, 0.6, 0.12), h.s(0.76), h.s(0.8), h.s(0.075), 0.014, [1.2, 0, 0]), egg(h.at(0, 0.44, 0.2), [h.s(0.42), h.s(0.5), h.s(0.6)]), 0.01), (x, y) => 0.006 * Math.sin(Math.atan2(x, y - f.chin - h.s(0.6)) * 17)), felted('oatPale', 0.85), 0.012),
          on(ring(h.at(0, 0.6, 0.13), h.s(0.76), h.s(0.8), h.s(0.034), [1.2, 0, 0]), wool('gold', 1.0), 0.006),
          on(ball(h.at(0.03, -0.06, 0.3), h.s(0.09)), wool('goldPale', 0.85), 0.012, BONE.jaw),
          on(egg(h.at(0.2, -0.05, 0.3), [h.s(0.17), h.s(0.09), h.s(0.05)], [0, 0, 0.35]), wool('goldPale', 0.85), 0.012, BONE.jaw),
          on(egg(h.at(-0.15, -0.06, 0.3), [h.s(0.17), h.s(0.09), h.s(0.05)], [0, 0, -0.3]), wool('goldPale', 0.85), 0.012, BONE.jaw),
          ...under(h, hair(h, straws('timber', 1.15), { long: 0.4, fringe: 0.5, tight: true }), 0.9),
        ],
      };
    },
  },

  // Tib: eight, in her aunt's waistcoat and two other people's stockings. The horns are hers.
  tib: {
    frame: F(0.52, 0.83, 0.88, 1.125, 0.118, { hipWide: 0.062, arm: 0.375, stoop: 0.025 }),
    skin: 'skinPale',
    face: { skin: 'skinPale', width: 1.04, cheeks: 1.24, jaw: 0.86, chin: 0.78, nose: 0.5, noseWide: 0.9, noseDrop: -0.6, ears: 1.25, brow: 0.8, browColor: 'ginger', browTilt: 0.35, blush: 1.45, eye: 1.12, mouthWide: 1.2 },
    eyes: { size: 1.26, pupil: 1.02, iris: 'moss' },
    hands: 0.8,
    dress: (f, r, h) => {
      const frock = torso(f, { chest: [0.136, 0.118], waist: [0.138, 0.124], hem: [0.224, 0.206], to: 0.3, fold: 0.044, count: 7, skin: wool('oat', 0.78), seed: 31.1 });
      return {
        body: [
          ...oddLegs(r, { cloth: wool('rust', 1.1), boot: leather('timber', 0.8), boots: 0.92, thick: 0.62, high: 0.1 }, {}, { cloth: wool('slate', 1.15), boot: leather('bark', 0.9) }),
          frock,
          ...sleeves(r, wool('oat', 0.78), { top: 0.058, elbow: 0.052, cuff: 0.052, short: 0.8, fold: 0.01 }),
          overlay(frock, 0.022, within((_x, y) => 0.42 - y, (x, _y, z) => (z > 0 ? 0.03 - Math.abs(x) : -1), (x, y) => Math.abs(x) - 0.13 - Math.max(0, f.shoulder - 0.05 - y)), felted('slate', 0.8), f, 0.34),
          rope(f.hip + 0.07, wool('stubble', 0.9), { thick: 0.012, knot: -0.4, ends: [0.14, 0.1], bone: BONE.hips }),
          neck(f, flesh('skinPale'), 0.7),
        ],
        face: [
          // A cap with horns on, that somebody made for a play. She was the shepherd in it. She swapped.
          on(pit(both(egg(h.at(0, 0.72, -0.05), [h.s(0.42), h.s(0.42), h.s(0.46)]), (_x, y) => h.f.chin + h.s(0.74) - y), 0.005, 24, 2), knitted('timber', 0.78), 0.012),
          // Two of somebody's stockings with hay in, and a button on the end of each. One of them has stopped trying.
          ...[1, -1].flatMap((m) => {
            const [a, c, e] = m > 0 ? [h.at(0.24, 1.0, -0.02), h.at(0.46, 1.2, -0.02), h.at(0.44, 1.52, 0.02)] : [h.at(-0.24, 1.0, -0.02), h.at(-0.52, 1.13, 0.0), h.at(-0.74, 0.86, 0.06)];
            const [sock, heel] = [knitted(m > 0 ? 'oat' : 'stonePale', 0.9), knitted(m > 0 ? 'rust' : 'slate', 1.1)];
            const lumpy = (f: Field): Field => rough(f, (x, y, z) => 0.006 * noise3(x * 30, y * 30, z * 30));
            return [
              on(lumpy(limb(a, c, h.s(0.125), h.s(0.115))), sock, 0.02),
              on(lumpy(limb(c, e, h.s(0.115), h.s(0.075))), sock, 0.02),
              on(ball(e, h.s(0.088)), heel, 0.006),
              on(ring(mix(a, c, 0.2), h.s(0.125), h.s(0.125), h.s(0.026), [0, 0, m * -0.75]), straws('stubble', 0.9), 0.004),
            ];
          }),
          ...under(h, hair(h, straws('ginger', 1.05), { long: 0.34, fringe: 0.7, tight: true }), 0.8),
          // Two plaits, that stick out, whatever anybody does.
          ...[1, -1].flatMap((m) =>
            [0, 1, 2, 3].map((i) => on(egg(h.at((0.38 + i * 0.105) * m, 0.42 - i * 0.055 + i * i * 0.012, -0.12 - i * 0.02), [h.s(0.095 - i * 0.012), h.s(0.075 - i * 0.008), h.s(0.08 - i * 0.008)], [0, 0, m * (i % 2 ? 0.5 : -0.5)]), straws('ginger', 1.1), 0.006, BONE.head)),
          ),
          ...[1, -1].map((m) => on(ring(h.at(0.74 * m, 0.33, -0.19), h.s(0.055), h.s(0.055), h.s(0.03), [0, 0, 1.4]), wool('madderBright', 0.9), 0.004)),
        ],
      };
    },
  },

  // Odo: six, king, and wearing his father.
  odo: {
    frame: F(0.42, 0.7, 0.75, 0.99, 0.108, { hipWide: 0.056, arm: 0.325, stoop: 0.02 }),
    skin: 'skinDeep',
    face: { skin: 'skinDeep', light: 1.65, width: 1.1, cheeks: 1.3, jaw: 0.86, chin: 0.72, nose: 0.45, noseWide: 1.15, ears: 1.35, brow: 0.8, browColor: 'black', browTilt: -0.3, blush: 0.9, eye: 1.12, mouthWide: 1.05 },
    eyes: { size: 1.32, pupil: 1.12, iris: 'bark' },
    hands: 0.74,
    dress: (f, r, h) => {
      const coat = torso(f, { chest: [0.158, 0.142], waist: [0.17, 0.158], hem: [0.222, 0.206], to: 0.12, fold: 0.036, count: 6, belly: 0.015, skin: felted('moss', 1.0), seed: 41.3, lap: 0.01 });
      return {
        body: [
          ...legs(r, { cloth: wool('oatDark', 0.8), boot: leather('bark', 0.9), boots: 0.95, thick: 0.6, high: 0.1 }),
          coat,
          // Turned up four times, and still coming down over his hands.
          ...sleeves(r, felted('moss', 1.0), { top: 0.07, elbow: 0.074, cuff: 0.066, short: 0.9, fold: 0.012 }, wool('oat', 0.8)),
          buttons([0, 1].map((i) => [0.06, f.shoulder - 0.13 - i * 0.11] as const), 0.017),
          wrap(f, knitted('rust', 1.05), { r: 0.094, thick: 0.034, up: 0.022 }),
          neck(f, flesh('skinDeep', 1.55), 0.7),
        ],
        face: [
          ...hair(h, { ...straws('black', 1.9), scale: 6 }, { long: 0.36, wide: 1.06, tight: true }).map((l) => ({ ...l, d: rough(l.d, (x, y, z) => 0.012 * noise3(x * 46, y * 46, z * 46)) })),
          // Barley, plaited. It has been in the wars.
          on(ring(h.at(0, 0.98, -0.05), h.s(0.37), h.s(0.39), h.s(0.06), [0.1, 0, -0.14]), straws('raffia', 0.88), 0.008),
          ...[0, 1, 2, 3, 4, 5].map((i) => {
            const a = (i / 6) * 6.283 + 0.2;
            const lean = i === 4 ? 0.5 : 0.16;
            return on(limb(h.at(Math.sin(a) * 0.37, 1.0 + Math.sin(a) * 0.05, Math.cos(a) * 0.38 - 0.05), h.at(Math.sin(a) * (0.42 + lean * 0.4), 1.27 - (i === 4 ? 0.12 : 0) + Math.sin(a) * 0.05, Math.cos(a) * (0.43 + lean * 0.4) - 0.05), h.s(0.06), h.s(0.022)), straws('goldPale', 0.95), 0.008);
          }),
        ],
      };
    },
  },

  // Sculley: the quiet one. His hat isn't.
  sculley: {
    frame: F(0.93, 1.42, 1.5, 1.765, 0.152, { hipWide: 0.08, arm: 0.61, stoop: 0.05 }),
    skin: 'skinTan',
    face: { skin: 'skinTan', light: 1.22, width: 0.88, cheeks: 0.84, jaw: 0.86, chin: 0.9, nose: 1.3, noseWide: 0.85, noseDrop: 0.2, ears: 1.5, brow: 0.9, browColor: 'timber', browTilt: -0.8, blush: 1.0, chinLight: 1.5, mouthWide: 0.86 },
    eyes: { size: 1.16, pupil: 0.86, iris: 'indigoPale' },
    dress: (f, r, h) => ({
      body: [
        ...legs(r, { cloth: wool('timber', 0.95), boot: leather('black', 2), boots: 1.34, thick: 0.86, high: 0.46 }),
        striped(torso(f, { chest: [0.176, 0.142], waist: [0.164, 0.138], hem: [0.196, 0.176], to: 0.74, fold: 0.022, count: 6, skin: knitted('oat', 0.86), seed: 7.4 }), f, knitted('slate', 0.95)),
        ...sleeves(r, knitted('oat', 0.86), { top: 0.076, elbow: 0.064, cuff: 0.066, short: 0.72, fold: 0.01 }, knitted('slate', 0.95)),
        ...bare(r, 'skinTan', 1.18, 0.86),
        belt(f.hip + 0.12, leather('bark', 1.1), { wide: 0.044, buckle: metal('gold', 1.05), at: 0.2 }),
        wrap(f, knitted('rust', 1.0), { r: 0.108, thick: 0.03 }),
        neck(f, flesh('skinTan', 1.18), 0.82),
      ].flat(),
      face: [
        // An oilskin hat made for somebody else's head, and possibly for somebody else's horse.
        on(rough(
          hang({ rings: [[f.chin + h.s(1.0), h.s(0.42), h.s(0.44), f.stoop - h.s(0.06)], [f.chin + h.s(0.84), h.s(0.5), h.s(0.56), f.stoop - h.s(0.08)], [f.chin + h.s(0.6), h.s(0.84), h.s(1.0), f.stoop - h.s(0.26)]], folds: [0.002, 0.012], count: 5, seed: 7.4, hem: (a) => f.chin + h.s(0.66) - h.s(0.2) * Math.max(0, -Math.cos(a)), hollow: f.chin + h.s(0.8), thick: 0.026 }, noise3),
          (x, y, z) => noise3(x * 7, y * 7, z * 7) * 0.006,
        ), leather('stubble', 0.98), 0.02),
        on(pit(egg(h.at(0, 0.98, -0.07), [h.s(0.5), h.s(0.36), h.s(0.53)]), 0.008, 9, 6), leather('stubble', 1.0), 0.03),
        ...under(h, hair(h, straws('timber', 1.05), { long: 0.22 }), 0.8),
      ],
    }),
  },

  // Marrow: it was bigger than that.
  marrow: {
    frame: F(0.88, 1.5, 1.555, 1.835, 0.246, { hipWide: 0.125, arm: 0.72, stoop: 0.05 }),
    skin: 'skinRuddy',
    hands: 1.55,
    face: { skin: 'skinRuddy', light: 1.04, width: 1.1, cheeks: 1.2, jaw: 1.24, chin: 1.2, nose: 1.0, noseWide: 1.7, ears: 1.3, brow: 1.7, browColor: 'ginger', browTilt: 0.1, blush: 0.9, mouthWide: 1.5 },
    eyes: { size: 0.98, pupil: 0.95, iris: 'moss' },
    dress: (f, r, h) => ({
      body: [
        ...legs(r, { cloth: wool('oatDark', 0.7), boot: leather('black', 2.1), boots: 1.62, thick: 1.42, high: 0.56 }),
        torso(f, { chest: [0.318, 0.258], waist: [0.342, 0.322], hem: [0.33, 0.298], to: 0.7, fold: 0.022, count: 7, belly: 0.07, skin: knitted('slate', 0.62), seed: 6.4 }),
        ...sleeves(r, knitted('slate', 0.62), { top: 0.132, elbow: 0.114, cuff: 0.1, short: 0.62, fold: 0.014 }, knitted('slate', 0.5)),
        ...bare(r, 'skinRuddy', 1.0, 1.55),
        belt(f.hip + 0.12, leather('timber', 0.85), { wide: 0.1, thick: 0.02, buckle: metal('ironWorn', 1.2) }),
        wrap(f, knitted('slate', 0.5), { r: 0.15, thick: 0.05, up: 0.03 }),
        neck(f, flesh('skinRuddy', 1), 1.7),
        // A beard like a doormat, with half of it going the other way. There is more of it underneath, so that nobody sees any jersey.
        lump(pit(egg([0, f.chin - 0.1, f.stoop + 0.178], [0.142, 0.1, 0.052], [-0.32, 0, 0]), 0.006, 34, 5), BONE.jaw, straws('ginger', 0.82), 0.02, { bones: lies(f, 0.15) }),
        ...locks(
          [-2, -1, 0, 1, 2].map((i) => [h.at(i * 0.11, 0.13 + Math.abs(i) * 0.03, 0.26 - Math.abs(i) * 0.05), [i * 0.055, f.chin - 0.06, f.stoop + 0.15 - Math.abs(i) * 0.012], [i * 0.085, f.chin - 0.16 + Math.abs(i) * 0.022, f.stoop + 0.226 - Math.abs(i) * 0.012]] as const),
          0.058,
          0.036,
          straws('ginger', 1.0),
          [BONE.jaw, BONE.jaw],
          lies(f, 0.15),
        ),
      ],
      face: [
        on(limb(h.at(-0.02, 0.28, 0.4), h.at(-0.34, 0.24, 0.3), h.s(0.075), h.s(0.03)), straws('ginger', 1.08), 0.012),
        on(limb(h.at(0.02, 0.28, 0.4), h.at(0.34, 0.24, 0.3), h.s(0.075), h.s(0.03)), straws('ginger', 1.08), 0.012),
        ...[1, -1].map((m) => on(pit(egg(h.at(0.33 * m, 0.28, 0.1), [h.s(0.1), h.s(0.2), h.s(0.16)]), 0.008, 30, 3), straws('ginger', 0.95), 0.03)),
        on(pit(both(egg(h.at(0, 0.72, -0.04), [h.s(0.43), h.s(0.45), h.s(0.47)]), (x, y) => h.f.chin + h.s(0.76) + x * 0.1 - y), 0.005, 20, 2), knitted('mossDark', 1.35), 0.012),
        on(ring(h.at(0, 0.76, -0.03), h.s(0.41), h.s(0.44), h.s(0.07), [0.06, 0, 0.1]), knitted('mossDark', 1.0), 0.01),
      ],
    }),
  },

  // Widow Crake, who keeps the bridge. She isn't saying anything.
  crake: {
    frame: F(0.87, 1.33, 1.42, 1.685, 0.136, { hipWide: 0.076, arm: 0.57, stoop: 0.09 }),
    skin: 'skin',
    face: { skin: 'skin', light: 1.0, width: 0.86, cheeks: 0.8, jaw: 0.86, chin: 0.9, nose: 0.85, noseWide: 0.8, noseDrop: -0.3, ears: 0, brow: 0.7, browColor: 'stone', browTilt: 0.8, blush: 0.5, age: 1.2, mouthWide: 0.62, lips: 0.6 },
    eyes: { size: 1.02, pupil: 0.62, iris: 'stone' },
    dress: (f, r, h) => {
      const gown = torso(f, { chest: [0.174, 0.146], waist: [0.152, 0.138], hem: [0.312, 0.302], to: 0.07, fold: 0.066, count: 9, skin: wool('stoneDark', 1.15), seed: 51.9 });
      return {
        body: [
          ...legs(r, { cloth: wool('black', 1.6), boot: leather('black', 1.6), boots: 0.95, thick: 0.8, high: 0.2 }),
          gown,
          ...sleeves(r, wool('stoneDark', 1.15), { top: 0.07, elbow: 0.056, cuff: 0.05, fold: 0.012 }, wool('indigoDeep', 1.6)),
          // A shawl with all the weight at the bottom of it: it hangs off her in points.
          overlay(gown, 0.03, (x, y, z) => {
            const a = Math.atan2(x, z);
            return f.shoulder - 0.2 - 0.12 * Math.abs(Math.sin(a * 3.5 + 0.6)) - (z < 0 ? 0.16 * Math.max(0, 1 - Math.abs(x) / 0.18) : 0) - y;
          }, knitted('indigoDeep', 1.9), f, 0.5),
          lump(pit(ring([0, f.shoulder + 0.03, 0.03], 0.11, 0.104, 0.03, [0.2, 0, 0]), 0.006, 24, 5), BONE.chest, knitted('indigoDeep', 1.7), 0.016),
          belt(f.hip + 0.13, leather('black', 1.9), { wide: 0.036, buckle: metal('ironWorn', 0.9), at: 0.3 }),
          neck(f, flesh('skin', 0.98), 0.76),
          keys(f),
        ],
        face: [
          // A bonnet like a coal scuttle, and one feather that has given up.
          on(without(pit(blend([egg(h.at(0, 0.7, -0.08), [h.s(0.44), h.s(0.47), h.s(0.5)]), egg(h.at(0, 0.3, -0.14), [h.s(0.38), h.s(0.3), h.s(0.34)])], h.s(0.18)), 0.006, 14, 5), egg(h.at(0, 0.4, 0.42), [h.s(0.31), h.s(0.45), h.s(0.44)]), 0.02), wool('indigoDeep', 1.9), 0.01),
          on(without(egg(h.at(0, 0.8, 0.3), [h.s(0.4), h.s(0.16), h.s(0.2)], [-0.3, 0, 0]), egg(h.at(0, 0.5, 0.4), [h.s(0.33), h.s(0.36), h.s(0.5)]), 0.01), wool('indigoDeep', 1.7), 0.02),
          on(limb(h.at(0.02, 0.04, 0.27), h.at(0.05, -0.2, 0.34), h.s(0.045), h.s(0.06)), wool('indigoDeep', 1.6), 0.012, BONE.jaw),
          on(blend([limb(h.at(0.34, 0.98, -0.1), h.at(0.56, 1.12, -0.22), 0.012, 0.024), limb(h.at(0.56, 1.12, -0.22), h.at(0.72, 0.82, -0.32), 0.024, 0.01)], 0.015), straws('black', 1.7), 0.008, BONE.tail),
          ...under(h, hair(h, straws('stone', 0.95), { long: 0.3, fringe: 0.3, tight: true }), 0.8),
        ],
      };
    },
  },

  // Master Tunnock, of the Walking Church. Nothing he has on was made to go with anything else.
  tunnock: {
    frame: F(0.78, 1.31, 1.365, 1.635, 0.198, { hipWide: 0.105, arm: 0.56, stoop: 0.03 }),
    skin: 'skinRuddy',
    face: { skin: 'skin', light: 1.06, width: 1.12, cheeks: 1.32, jaw: 1.3, chin: 1.35, nose: 0.95, noseWide: 1.45, ears: 1.2, brow: 1.3, browColor: 'timber', browTilt: -0.25, blush: 0.95, mouthWide: 1.35 },
    eyes: { size: 0.98, pupil: 1, iris: 'bark' },
    dress: (f, r, h) => {
      const shirt = torso(f, { chest: [0.258, 0.222], waist: [0.292, 0.292], hem: [0.296, 0.276], to: 0.62, fold: 0.03, count: 7, belly: 0.085, skin: wool('linen', 0.82), seed: 15.2 });
      const patch = (c: Skin, where: Parameters<typeof overlay>[2]): Lump => overlay(shirt, 0.028, within(where, (_x, y) => f.hip + 0.02 - y, (x, y, z) => (z > 0 ? (y - f.shoulder + 0.2) * 0.4 - Math.abs(x) + 0.012 : -1), (x, y) => Math.abs(x) - 0.2 - Math.max(0, f.shoulder - 0.08 - y)), c, f, 0.4, 0.004);
      return {
        body: [
          ...oddLegs(r, { cloth: wool('bark', 1.2), boot: leather('bark', 1), boots: 1.12, thick: 1.12, high: 0.16 }, {}, { cloth: wool('mossDark', 1.2) }),
          shirt,
          ...sleeves(r, [wool('linen', 0.82), wool('slate', 1.05)], { top: 0.11, elbow: 0.092, cuff: 0.08, short: 0.7, fold: 0.018 }),
          ...bare(r, 'skin', 1.02, 1.1),
          // Half a waistcoat, and half of another one, and he will tell you whose.
          patch(wool('rust', 1.1), (x, y) => Math.max(-x, f.hip + 0.27 - y)),
          patch(wool('stubble', 0.95), (x, y) => Math.max(x, f.hip + 0.22 - y)),
          patch(wool('sage', 0.8), (x, y) => Math.max(-x, y - f.hip - 0.27)),
          patch(wool('slate', 0.75), (x, y) => Math.max(x, y - f.hip - 0.22)),
          apron(shirt, f, wool('oatPale', 0.75), { to: 0.36, top: f.hip + 0.06, wide: 0.24, off: 0.04 }),
          lump(hang({ rings: [[0.72, 0.3, 0.29, 0.07], [0.28, 0.315, 0.305, 0.06]], folds: [0.012, 0.03], count: 6, seed: 15.2, hem: () => 0.3, hollow: 0.66, thick: 0.028 }, noise3), BONE.hips, wool('oatPale', 0.75), 0.012, { bones: coatBones(f, 0.5), whole: hang({ rings: [[0.72, 0.3, 0.29, 0.07], [0.28, 0.315, 0.305, 0.06]], folds: [0.012, 0.03], count: 6, seed: 15.2, thick: 0.028 }, noise3) }),
          buttons([0, 1, 2].map((i) => [0.0, f.shoulder - 0.27 - i * 0.075] as const), 0.02),
          // Two scarves, sewn end to end.
          wrap(f, knitted('rust', 1.1), { r: 0.13, thick: 0.034 }),
          lump(pit(limb([0.05, f.shoulder + 0.02, 0.16], [0.11, f.shoulder - 0.2, 0.235], 0.036, 0.034), 0.005, 24, 1), BONE.chest, knitted('rust', 1.1), 0.01),
          lump(pit(limb([-0.05, f.shoulder + 0.02, 0.16], [-0.12, f.shoulder - 0.17, 0.235], 0.036, 0.034), 0.005, 24, 2), BONE.chest, knitted('slate', 1.15), 0.01),
          neck(f, flesh('skin', 1.02), 1.35),
        ],
        face: [
          ...[1, -1].map((m) => on(pit(blend([limb(h.at(0.33 * m, 0.56, 0.02), h.at(0.31 * m, 0.2, 0.14), h.s(0.09), h.s(0.13))], 0.02), 0.01, 30, 3), m > 0 ? straws('ginger', 0.95) : straws('stonePale', 1.05), 0.03)),
          on(limb(h.at(-0.02, 0.275, 0.4), h.at(-0.25, 0.3, 0.32), h.s(0.06), h.s(0.02)), straws('stonePale', 1.05), 0.01),
          on(limb(h.at(0.02, 0.275, 0.4), h.at(0.25, 0.3, 0.32), h.s(0.06), h.s(0.02)), straws('ginger', 1.0), 0.01),
          // What is left of his hair, brought over from the other side.
          ...[0, 1, 2, 3].map((i) => on(limb(h.at(0.3, 0.86 - i * 0.02, -0.16 + i * 0.09), h.at(-0.2, 0.99 - i * 0.01, -0.12 + i * 0.09), h.s(0.04), h.s(0.02)), straws('timber', 0.95), 0.012)),
          on(egg(h.at(0, 0.52, -0.26), [h.s(0.36), h.s(0.24), h.s(0.18)]), straws('timber', 0.95), 0.02),
        ],
      };
    },
  },

  // Goody Lovage: one room, one pot, one door.
  lovage: {
    frame: F(0.69, 1.115, 1.16, 1.42, 0.166, { hipWide: 0.092, arm: 0.5, stoop: 0.04, out: 0.98 }),
    skin: 'skin',
    face: { skin: 'skin', light: 1.1, width: 1.08, cheeks: 1.3, jaw: 1.02, chin: 0.95, nose: 0.75, noseWide: 1.2, noseDrop: -0.2, ears: 0, brow: 0.8, browColor: 'stonePale', browTilt: -0.6, blush: 1.4, age: 0.8, mouthWide: 1.1 },
    eyes: { size: 0.98, pupil: 1.08, iris: 'bark' },
    dress: (f, r, h) => {
      const gown = torso(f, { chest: [0.218, 0.194], waist: [0.226, 0.206], hem: [0.362, 0.342], to: 0.11, fold: 0.07, count: 9, belly: 0.025, skin: wool('moss', 1.05), seed: 61.7 });
      return {
        body: [
          ...legs(r, { cloth: wool('oat', 0.7), boot: leather('timber', 0.75), boots: 1.0, thick: 0.95, high: 0.12 }),
          gown,
          ...sleeves(r, wool('oatPale', 0.78), { top: 0.084, elbow: 0.074, cuff: 0.07, short: 0.34, fold: 0.014 }, wool('oatPale', 0.7)),
          ...bare(r, 'skin', 1.06, 0.92),
          apron(gown, f, wool('oatPale', 0.86), { to: 0.2, wide: 0.21 }),
          overlay(gown, 0.026, within((_x, y) => f.hip + 0.1 - y, (_x, y) => y - f.shoulder + 0.1, (_x, _y, z) => 0.05 - z, (x) => Math.abs(x) - 0.12), wool('oatPale', 0.86), f, 0.4),
          rope(f.hip + 0.13, wool('oatPale', 0.8), { thick: 0.013, knot: Math.PI, ends: [0.24, 0.2], knots: [], bone: BONE.hips }),
          // A pocket, with a cloth in it.
          lump(slab([0.1, f.hip - 0.13, 0.268], [0.052, 0.06, 0.012], 0.012, [-0.1, 0.3, 0]), BONE.coatFL, wool('oatPale', 0.72), 0.012),
          lump(pit(egg([0.1, f.hip - 0.065, 0.268], [0.034, 0.04, 0.014]), 0.006, 30, 2), BONE.coatFL, wool('rust', 1.1), 0.006),
          wrap(f, wool('rust', 1.1), { r: 0.112, thick: 0.026 }),
          neck(f, flesh('skin', 1.06), 1.05),
        ],
        face: [
          // A mob cap, with a frill.
          on(pit(both(egg(h.at(0, 0.84, -0.1), [h.s(0.53), h.s(0.42), h.s(0.54)]), (x, y, z) => h.f.chin + h.s(0.7) - y + (z - f.stoop) * 0.1 + x * 0.04), 0.01, 13, 4), wool('oatPale', 0.92), 0.014),
          on(rough(ring(h.at(0, 0.73, -0.06), h.s(0.45), h.s(0.48), h.s(0.07), [0.1, 0, 0.03]), (x, _y, z) => 0.011 * Math.sin(Math.atan2(x, z - f.stoop) * 21)), wool('oatPale', 0.86), 0.01),
          on(ring(h.at(0, 0.8, -0.07), h.s(0.45), h.s(0.48), h.s(0.03), [0.1, 0, 0.03]), wool('rust', 1.0), 0.005),
          ...under(h, hair(h, straws('stonePale', 1.0), { long: 0.34, flick: 0.12 }), 0.74),
        ],
      };
    },
  },

  // Wick: five, and next to nothing.
  wick: {
    frame: F(0.37, 0.635, 0.69, 0.945, 0.098, { hipWide: 0.05, arm: 0.295, stoop: 0.018 }),
    skin: 'skin',
    face: { skin: 'skin', light: 1.14, width: 1.08, cheeks: 1.26, jaw: 0.8, chin: 0.66, nose: 0.36, noseWide: 0.85, noseDrop: -0.6, ears: 1.2, brow: 0.7, browColor: 'timber', browTilt: -0.35, blush: 1.4, eye: 1.18, mouthWide: 0.82 },
    eyes: { size: 1.44, pupil: 1.2, iris: 'indigo' },
    hands: 0.68,
    dress: (f, r, h) => {
      const smock = torso(f, { chest: [0.12, 0.106], waist: [0.128, 0.116], hem: [0.2, 0.186], to: 0.15, fold: 0.036, count: 7, skin: wool('oat', 0.95), seed: 71.2 });
      return {
        body: [
          ...legs(r, { cloth: wool('oatDark', 0.9), boot: timber('timberPale', 0.85), boots: 0.86, thick: 0.54, high: 0.07 }),
          smock,
          ...sleeves(r, wool('oat', 0.95), { top: 0.05, elbow: 0.047, cuff: 0.048, short: 0.86, fold: 0.009 }),
          // Somebody has crossed a shawl over her and tied it behind, so that she can't lose it.
          overlay(smock, 0.022, (x, y, z) => Math.min(...(z > 0 ? [Math.abs((y - 0.5) * 0.72 - x * 0.7), Math.abs((y - 0.5) * 0.72 + x * 0.7)] : [Math.abs(y - 0.47) * 0.9])) - 0.044, knitted('rust', 1.2), f, 0.3),
          lump(blend([egg([0.028, 0.45, -0.15], [0.05, 0.03, 0.018], [0, 0, 0.4]), egg([-0.028, 0.45, -0.15], [0.05, 0.03, 0.018], [0, 0, -0.4])], 0.01), BONE.spine, knitted('rust', 1.2), 0.008),
          wrap(f, knitted('rust', 1.1), { r: 0.08, thick: 0.024, up: 0.018 }),
          neck(f, flesh('skin', 1.1), 0.62),
        ],
        face: [
          ...hair(h, straws('timber', 0.95), { long: 0.4, fringe: 0.5, tight: true }),
          // All of it pulled up and tied on top, where it goes up in a point, like the thing she is named for.
          on(ring(h.at(0, 1.06, -0.1), h.s(0.095), h.s(0.095), h.s(0.045), [-0.1, 0, 0]), wool('madderBright', 0.95), 0.006),
          ...[0, 1, 2, 3, 4].map((i) => on(blend([limb(h.at(0, 1.05, -0.1), h.at((i - 2) * 0.075, 1.24, -0.12 + (i % 2) * 0.05), h.s(0.075), h.s(0.055)), limb(h.at((i - 2) * 0.075, 1.24, -0.12 + (i % 2) * 0.05), h.at((i - 2) * 0.1 + 0.05, 1.46 - Math.abs(i - 2) * 0.06, -0.17), h.s(0.055), h.s(0.02))], 0.01), straws('timber', 0.9 + 0.08 * i), 0.01, BONE.tail)),
          ...[1, -1].map((m) => on(limb(h.at(0.3 * m, 0.5, 0.1), h.at(0.36 * m, 0.26, 0.12), h.s(0.045), h.s(0.02)), straws('timber', 1.02), 0.01)),
        ],
      };
    },
  },

  // Mother Bannock: three days of bread on the wrong side of a gate.
  bannock: {
    frame: F(0.77, 1.28, 1.33, 1.6, 0.21, { hipWide: 0.112, arm: 0.575, stoop: 0.03 }),
    skin: 'skinTan',
    flour: 0.42,
    hands: 1.2,
    face: { skin: 'skinTan', light: 1.18, width: 1.12, cheeks: 1.3, jaw: 1.22, chin: 1.2, nose: 0.85, noseWide: 1.5, ears: 0.9, brow: 1.1, browColor: 'bark', browTilt: 0.3, blush: 1.2, mouthWide: 1.25, age: 0.5 },
    eyes: { size: 0.94, pupil: 1.0, iris: 'bark' },
    dress: (f, r, h) => {
      const gown = torso(f, { chest: [0.274, 0.234], waist: [0.286, 0.26], hem: [0.41, 0.386], to: 0.12, fold: 0.074, count: 9, belly: 0.05, skin: wool('stubbleDark', 1.1), seed: 81.3 });
      return {
        body: [
          ...legs(r, { cloth: wool('oat', 0.7), boot: leather('bark', 1), boots: 1.1, thick: 1.15, high: 0.14 }),
          gown,
          ...sleeves(r, wool('oatPale', 0.8), { top: 0.12, elbow: 0.108, cuff: 0.104, short: 0.1, fold: 0.02 }),
          ...bare(r, 'skinTan', 1.12, 1.3),
          apron(gown, f, wool('oatPale', 0.95), { to: 0.19, wide: 0.26 }),
          overlay(gown, 0.026, within((_x, y) => f.hip + 0.1 - y, (_x, y) => y - f.shoulder + 0.1, (_x, _y, z) => 0.05 - z, (x) => Math.abs(x) - 0.15), wool('oatPale', 0.95), f, 0.4),
          rope(f.hip + 0.13, wool('oatPale', 0.85), { thick: 0.015, knot: Math.PI, ends: [0.28, 0.22], knots: [], bone: BONE.hips }),
          neck(f, flesh('skinTan', 1.12), 1.35),
        ],
        face: [
          // A kerchief, knotted on top where she can find it.
          on(pit(both(egg(h.at(0, 0.74, -0.05), [h.s(0.44), h.s(0.43), h.s(0.48)]), (_x, y, z) => h.f.chin + h.s(0.72) - y - (z - f.stoop) * 0.1), 0.007, 15, 4), wool('rust', 1.15), 0.012),
          on(ball(h.at(0, 1.1, 0.24), h.s(0.09)), wool('rust', 1.12), 0.02),
          on(egg(h.at(0.16, 1.2, 0.26), [h.s(0.16), h.s(0.085), h.s(0.05)], [0, 0, 0.7]), wool('rust', 1.18), 0.014),
          on(egg(h.at(-0.16, 1.19, 0.26), [h.s(0.16), h.s(0.085), h.s(0.05)], [0, 0, -0.65]), wool('rust', 1.18), 0.014),
          ...under(h, hair(h, straws('bark', 1.3), { long: 0.42, flick: 0.1 }), 0.74),
        ],
      };
    },
  },

  // Joan Clout. She doesn't do feet.
  clout: {
    frame: F(0.91, 1.45, 1.515, 1.775, 0.205, { hipWide: 0.104, arm: 0.635, stoop: 0.02 }),
    skin: 'skinDeep',
    hands: 1.25,
    face: { skin: 'skinDeep', light: 1.2, width: 1.0, cheeks: 1.08, jaw: 1.14, chin: 1.1, nose: 0.9, noseWide: 1.3, ears: 1.1, brow: 1.1, browColor: 'black', browTilt: 0.5, blush: 0.5, lips: 1.2 },
    eyes: { size: 1.02, pupil: 1.0, iris: 'bark' },
    dress: (f, r, h) => {
      const shirt = torso(f, { chest: [0.25, 0.194], waist: [0.21, 0.178], hem: [0.248, 0.22], to: 0.68, fold: 0.03, count: 7, skin: wool('slate', 0.85), seed: 91.9 });
      return {
        body: [
          ...legs(r, { cloth: wool('bark', 1.0), boot: leather('black', 2), boots: 1.2, thick: 1.12, high: 0.32 }),
          shirt,
          ...sleeves(r, wool('slate', 0.85), { top: 0.108, elbow: 0.096, cuff: 0.092, short: 0.06, fold: 0.018 }),
          ...bare(r, 'skinDeep', 1.15, 1.32),
          overlay(shirt, 0.03, within((_x, y) => 0.66 - y, (_x, y) => y - f.shoulder + 0.14, (_x, _y, z) => 0.04 - z, (x, y) => Math.abs(x) - (y > f.hip + 0.16 ? 0.14 : 0.24)), leather('timber', 0.72), f, 0.5),
          lump(hang({ rings: [[0.8, 0.235, 0.21, 0.02], [0.42, 0.27, 0.26, 0.04]], folds: [0.01, 0.028], count: 6, seed: 9.5, hem: () => 0.46, hollow: 0.72, thick: 0.03 }, noise3), BONE.hips, leather('timber', 0.7), 0.012, { bones: coatBones(f, 0.5), whole: hang({ rings: [[0.8, 0.235, 0.21, 0.02], [0.42, 0.27, 0.26, 0.04]], folds: [0.01, 0.028], count: 6, seed: 9.5, thick: 0.03 }, noise3) }),
          belt(f.hip + 0.13, leather('bark', 1.0), { wide: 0.07, thick: 0.016, buckle: metal('ironWorn', 1.1) }),
          // It says what she does do.
          badge(f.shoulder - 0.36, [[[-0.045, 0.055], [-0.056, 0.0], [-0.036, -0.05], [0, -0.066], [0.036, -0.05], [0.056, 0.0], [0.045, 0.055]]], 0.013, metal('ironWorn', 1.2)),
          neck(f, flesh('skinDeep', 1.15), 1.2),
        ],
        face: [
          ...hair(h, { ...straws('black', 2.2), scale: 6 }, { long: 0.48, wide: 1.0, tight: true }).map((l) => ({ ...l, d: rough(l.d, (x, y, z) => 0.008 * noise3(x * 50, y * 50, z * 50)) })),
          on(ring(h.at(0, 0.8, -0.05), h.s(0.42), h.s(0.45), h.s(0.045), [-0.2, 0, 0.04]), wool('rust', 1.1), 0.006),
          on(limb(h.at(0.4, 0.86, -0.2), h.at(0.56, 0.7, -0.3), h.s(0.04), h.s(0.045)), wool('rust', 1.1), 0.008),
        ],
      };
    },
  },

  // Dorcas Peg. Tuesday was four days ago and she still hasn't got it in.
  peg: {
    frame: F(0.82, 1.3, 1.365, 1.625, 0.144, { hipWide: 0.078, arm: 0.57, stoop: 0.045 }),
    skin: 'skinPale',
    face: { skin: 'skinPale', light: 1.0, width: 0.9, cheeks: 0.88, jaw: 0.9, chin: 0.95, nose: 1.15, noseWide: 0.8, noseDrop: -0.3, ears: 1.15, brow: 0.8, browColor: 'timber', browTilt: -0.35, blush: 1.2, age: 0.5, mouthWide: 0.95 },
    eyes: { size: 1.06, pupil: 0.9, iris: 'moss' },
    dress: (f, r, h) => {
      const gown = torso(f, { chest: [0.178, 0.15], waist: [0.156, 0.138], hem: [0.3, 0.28], to: 0.24, fold: 0.062, count: 8, skin: wool('sage', 0.95), seed: 101.3 });
      const wood = timber('timberPale', 1.1);
      return {
        body: [
          ...legs(r, { cloth: wool('rust', 1.05), boot: timber('timber', 0.95), boots: 1.0, thick: 0.78, high: 0.09 }),
          gown,
          ...sleeves(r, wool('oatPale', 0.85), { top: 0.076, elbow: 0.07, cuff: 0.068, short: 0.2, fold: 0.016 }, wool('oatPale', 0.75)),
          ...bare(r, 'skinPale', 1.0, 0.82),
          apron(gown, f, wool('oatDark', 1.05), { to: 0.34, wide: 0.17 }),
          rope(f.hip + 0.13, wool('oatPale', 0.8), { thick: 0.013, knot: 2.6, ends: [0.24, 0.2], knots: [], bone: BONE.hips }),
          pegs(f, wood),
          neck(f, flesh('skinPale', 1), 0.82),
        ],
        face: [
          // A wet towel, or it was, wound up out of the way.
          on(pit(blend([egg(h.at(0, 0.86, -0.08), [h.s(0.46), h.s(0.32), h.s(0.48)]), egg(h.at(0.04, 1.12, -0.12), [h.s(0.3), h.s(0.22), h.s(0.3)])], h.s(0.14)), 0.012, 11, 4), wool('oat', 0.86), 0.014),
          on(ring(h.at(0, 0.78, -0.06), h.s(0.42), h.s(0.45), h.s(0.075), [0.12, 0, 0.1]), wool('oat', 0.95), 0.012),
          on(ball(h.at(0.05, 0.92, 0.36), h.s(0.1)), wool('oat', 0.95), 0.02),
          ...under(h, hair(h, straws('timber', 1.05), { long: 0.26, flick: 0.16 }), 0.76),
          // And one in her mouth.
          on(limb(h.at(0.05, 0.2, 0.34), h.at(0.1, 0.15, 0.56), h.s(0.03), h.s(0.036)), wood, 0.004),
        ],
      };
    },
  },

  // Reeve Ponder keeps the records.
  reeve: {
    frame: F(0.92, 1.42, 1.485, 1.755, 0.168, { hipWide: 0.086, arm: 0.6, stoop: 0.07 }),
    skin: 'skin',
    face: { skin: 'skin', light: 1.02, width: 0.92, cheeks: 0.9, jaw: 1.02, chin: 1.3, nose: 1.4, noseWide: 0.95, noseDrop: 0.1, ears: 1.2, brow: 1.5, browColor: 'stonePale', browTilt: 0.2, blush: 0.7, age: 0.9, mouthWide: 1.0 },
    eyes: { size: 0.98, pupil: 0.9, iris: 'stone' },
    dress: (f, r, h) => {
      const gown = torso(f, { chest: [0.206, 0.172], waist: [0.206, 0.19], hem: [0.328, 0.306], to: 0.09, fold: 0.066, count: 8, belly: 0.03, skin: felted('mossDark', 1.5), seed: 111.7, lap: 0.0 });
      return {
        body: [
          ...legs(r, { cloth: wool('black', 1.9), boot: leather('black', 2), boots: 1, thick: 0.86, high: 0.14 }),
          gown,
          ...sleeves(r, felted('mossDark', 1.5), { top: 0.092, elbow: 0.098, cuff: 0.12, short: 0.9, fold: 0.018 }, FUR),
          // Squirrel. It says squirrel in the record.
          lump(rough(ring([0, f.shoulder + 0.02, 0.01], 0.16, 0.145, 0.05, [0.24, 0, 0]), (x, y, z) => 0.01 * noise3(x * 48, y * 48, z * 48)), BONE.chest, FUR, 0.012),
          overlay(gown, 0.02, within((x, _y, z) => (z > 0 ? Math.abs(x - 0.0) - 0.036 : 1), (_x, y) => y - f.shoulder), FUR, f, 0.5),
          medal(f.hip + 0.24, f.shoulder + 0.01, metal('gold', 1.25)),
          neck(f, flesh('skin', 1)),
        ],
        face: [
          // A tall hat, for looking up things in.
          on(rough(drum(h.at(0, 0.84, -0.04), h.s(0.7), h.s(0.74), h.s(0.05), 0.012, [0.03, 0, 0.04]), (x, y, z) => noise3(x * 8, y * 8, z * 8) * 0.01), felted('black', 2.2), 0.02),
          on(pit(drum(h.at(0.0, 1.16, -0.06), h.s(0.4), h.s(0.42), h.s(0.34), 0.03, [0.03, 0, 0.06]), 0.006, 9, 6), felted('black', 2.4), 0.02),
          on(ring(h.at(0, 0.92, -0.045), h.s(0.42), h.s(0.44), h.s(0.045), [0.03, 0, 0.04]), wool('stubble', 0.95), 0.006),
          ...under(h, hair(h, straws('stonePale', 1), { long: 0.18, flick: 0.22 }), 0.82),
          ...[1, -1].map((m) => on(pit(limb(h.at(0.32 * m, 0.42, 0.04), h.at(0.36 * m, 0.1, 0.1), h.s(0.07), h.s(0.1)), 0.008, 30, m), straws('stonePale', 0.95), 0.02)),
        ],
      };
    },
  },

  // Old Sallow, who is ninety, and has seen better.
  sallow: {
    frame: F(0.62, 1.0, 0.995, 1.255, 0.142, { hipWide: 0.076, arm: 0.5, stoop: 0.23 }),
    skin: 'skin',
    face: { skin: 'skin', light: 1.12, width: 0.98, cheeks: 0.78, jaw: 0.86, chin: 1.35, nose: 1.6, noseWide: 1.2, noseDrop: 0.7, ears: 2.1, brow: 1.5, browColor: 'linen', browTilt: -0.2, blush: 0.9, age: 1.7, mouthWide: 0.8, lips: 0.6 },
    eyes: { size: 0.84, pupil: 0.8, iris: 'indigoPale' },
    dress: (f, r, h) => {
      const nightshirt = torso(f, { chest: [0.17, 0.16], waist: [0.178, 0.166], hem: [0.26, 0.25], to: 0.12, fold: 0.05, count: 8, skin: wool('oat', 0.72), seed: 121.1 });
      return {
        body: [
          ...legs(r, { cloth: wool('oat', 0.6), boot: felted('slate', 0.9), boots: 1.12, thick: 0.7, high: 0.12 }),
          nightshirt,
          ...sleeves(r, wool('oat', 0.72), { top: 0.072, elbow: 0.066, cuff: 0.074, fold: 0.014 }),
          // Four great-granddaughters each knitted a quarter of it.
          ...([[1, 1, 'rust', 1.15], [1, -1, 'stubble', 0.9], [-1, 1, 'slate', 1.1], [-1, -1, 'moss', 1.0]] as const).map(([sx, sz, c, l]) =>
            overlay(nightshirt, 0.034, within((x) => -x * sx, (_x, _y, z) => -(z - 0.03) * sz, (x, y) => f.hip - 0.13 - 0.05 * Math.sin(Math.abs(x) * 9) - y), knitted(c, l), f, 0.4, 0.003),
          ),
          lump(pit(ring([0, f.shoulder + 0.02, 0.06], 0.132, 0.13, 0.042, [0.34, 0, 0]), 0.008, 20, 5), BONE.chest, knitted('rust', 0.95), 0.02),
          neck(f, flesh('skin', 1.08), 0.9),
        ],
        face: [
          // A nightcap. He was fetched.
          on(pit(both(egg(h.at(0, 0.76, -0.05), [h.s(0.41), h.s(0.4), h.s(0.44)]), (x, y) => h.f.chin + h.s(0.8) + x * 0.12 - y), 0.006, 20, 2), knitted('oatPale', 0.92), 0.012),
          on(ring(h.at(0, 0.81, -0.05), h.s(0.375), h.s(0.41), h.s(0.055), [0.02, 0, 0.12]), knitted('rust', 1.1), 0.008),
          on(limb(h.at(-0.05, 1.04, -0.12), h.at(-0.36, 1.06, -0.26), h.s(0.22), h.s(0.14)), knitted('oatPale', 0.9), 0.04, BONE.tail),
          on(limb(h.at(-0.36, 1.06, -0.26), h.at(-0.56, 0.62, -0.28), h.s(0.14), h.s(0.055)), knitted('oatPale', 0.86), 0.02, BONE.tail2),
          on(egg(h.at(-0.6, 0.52, -0.28), [h.s(0.06), h.s(0.09), h.s(0.06)]), knitted('rust', 1.1), 0.01, BONE.tail2),
          ...[1, -1].map((m) => on(pit(egg(h.at(0.33 * m, 0.52, -0.1), [h.s(0.07), h.s(0.12), h.s(0.14)]), 0.012, 34, m), straws('linen', 0.95), 0.012)),
        ],
      };
    },
  },

  // Pell: eleven. From the waist down she is the back half of a horse, and from the waist up she is a hussar, with one arm
  // off somebody else. She was going to give it all back.
  pell: {
    frame: F(0.61, 0.955, 1.01, 1.272, 0.128, { hipWide: 0.086, arm: 0.425, stoop: 0.03 }),
    skin: 'skinPale',
    face: { skin: 'skinPale', light: 0.98, width: 1.0, cheeks: 1.08, jaw: 0.96, chin: 0.9, nose: 0.66, noseWide: 0.95, noseDrop: -0.4, ears: 1.5, brow: 0.95, browColor: 'timber', browTilt: -0.35, blush: 0.9, eye: 1.1, mouthWide: 1.08, lips: 0.7, chinLight: 1.06 },
    eyes: { size: 1.2, pupil: 1.02, iris: 'indigoPale' },
    hands: 0.8,
    dress: (f, r, h) => {
      const hide = felted('oatPale', 0.86);
      const patch = felted('bark', 1.35);
      const jacket = torso(f, { chest: [0.158, 0.134], waist: [0.17, 0.148], hem: [0.222, 0.204], to: 0.47, fold: 0.032, count: 6, skin: felted('slate', 0.86), seed: 61.7, lap: 0.012 });
      const dab = (c: P3, s: P3, bone: number): Lump => lump(egg(c, s), bone, patch, 0, { dab: true });
      const shag = (d: Field, deep: number): Field => rough(d, (x, y, z) => noise3(x * 34, y * 15, z * 34) * deep);
      const [thighL, thighR, shinL, shinR] = [BONE.thighL, BONE.thighR, BONE.shinL, BONE.shinR];
      return {
        body: [
          // Padded, for somebody larger, who was going to be kicked.
          ...legs(r, { cloth: hide, boot: hide, boots: 0.9, thick: 0.98, high: 0.2 }).filter((l) => l.bone !== BONE.footL && l.bone !== BONE.footR),
          dab([0.135, 0.47, 0.07], [0.072, 0.095, 0.075], thighL),
          dab([0.06, 0.31, -0.07], [0.075, 0.075, 0.07], shinL),
          dab([-0.13, 0.36, 0.05], [0.085, 0.1, 0.08], thighR),
          dab([-0.13, 0.33, 0.05], [0.08, 0.08, 0.08], shinR),
          dab([-0.045, 0.23, 0.07], [0.045, 0.05, 0.05], shinR),
          // Feet the size of buckets, with a fringe.
          ...SIDES.flatMap((s, i) => {
            const m = i ? -1 : 1;
            const x = f.hipWide * m;
            const [foot, shin] = [BONE[`foot${s}`], BONE[`shin${s}`]];
            return [
              lump(both(blend([limb([x, 0.125, 0.0], [x + m * 0.006, 0.055, 0.03], 0.052, 0.084), egg([x + m * 0.006, 0.026, 0.04], [0.092, 0.05, 0.112])], 0.03), (_x, y) => 0.004 - y), foot, { ...leather('black', 2.6), scale: 3 }, 0.012),
              lump(shag(blend([ring([x, 0.158, -0.004], 0.062, 0.066, 0.036, [0.1, 0, 0.06 * m]), ring([x, 0.122, 0.004], 0.072, 0.078, 0.026, [0.1, 0, 0.06 * m]), limb([x, 0.13, -0.055], [x + m * 0.012, 0.06, -0.1], 0.04, 0.02)], 0.03), 0.018), shin, straws('oatPale', 0.82), 0.012),
            ];
          }),
          // It was the best part of it. She used to do it with a string.
          lump(shag(blend([limb([0.0, 0.67, -0.135], [0.004, 0.62, -0.232], 0.034, 0.036), limb([0.004, 0.62, -0.232], [0.02, 0.44, -0.262], 0.036, 0.06), limb([0.02, 0.44, -0.262], [0.045, 0.17, -0.228], 0.06, 0.03)], 0.035), 0.02), BONE.hips, straws('stubbleDark', 0.95), 0.012, { bones: coatBones(f, 0.34) }),
          jacket,
          ...sleeves(r, [wool('rust', 1.02), felted('slate', 0.86)], { top: 0.07, elbow: 0.064, cuff: 0.064, short: 0.99, fold: 0.013, band: 0.05 }, wool('stubble', 0.82)),
          // It did up once, all the way to the top.
          lump(pit(ring([0, f.shoulder + 0.036, 0.018], 0.088, 0.082, 0.027, [0.14, 0, 0.05]), 0.005, 26, 3), BONE.chest, wool('rust', 0.86), 0.01),
          braid(f),
          rope(f.hip + 0.075, straws('hay', 0.7), { thick: 0.014, knot: 0.5, ends: [0.17, 0.12], bone: BONE.hips }),
          neck(f, flesh('skinPale'), 0.72),
        ],
        face: [
          // She cut it herself, so that nobody would know her, with the thing that they cut the ropes with.
          ...hair(h, straws('stubble', 0.8), { long: 0.34, fringe: 0.7, tight: true }),
          // Thatch, going round, with the ends of it turned up. None of it in her eyes, or not by much.
          ...Array.from({ length: 34 }, (_, i) => {
            const down = Math.acos(1 - ((i + 0.6) / 34) * 1.3);
            const a = i * 2.399 + 0.5;
            const by = (t: number, to: number, out: number): P3 => h.at(Math.sin(t) * Math.sin(to) * (0.36 + out), 0.645 + Math.cos(t) * (0.35 + out), Math.sin(t) * Math.cos(to) * (0.385 + out) - 0.045);
            const front = Math.cos(a) > 0.3;
            if (front && down > 0.95) return null;
            const long = (front ? 0.36 : 0.5) * span(i, 0.8, 1.2);
            const [from, mid, to] = [by(down, a, 0.0), by(down + long * 0.55, a + 0.16, 0.035), by(down + long, a + 0.3, span(i + 9, 0.05, 0.14))];
            const lock = { ...straws('stubble', span(i + 5, 0.74, 1.04)), way: [to[0] - from[0], to[1] - from[1], to[2] - from[2]] as P3 };
            return on(blend([limb(from, mid, h.s(0.066), h.s(0.056)), limb(mid, to, h.s(0.056), h.s(0.014))], 0.01), lock, 0.009);
          }).filter((l) => l !== null),
          // And the part of it that has never once lain down.
          ...([[0.03, 0.1, 1.27, 0.02, 0.05], [-0.05, -0.1, 1.23, -0.12, 0.045], [0.06, 0.2, 1.17, -0.16, 0.042], [0.0, -0.02, 1.2, -0.24, 0.04]] as const).map(([ax, bx, by, bz, t]) =>
            on(blend([limb(h.at(ax, 0.93, -0.1), h.at((ax + bx) / 2, (0.99 + by) / 2, (bz - 0.12) / 2), h.s(t * 1.25), h.s(t)), limb(h.at((ax + bx) / 2, (0.99 + by) / 2, (bz - 0.12) / 2), h.at(bx, by, bz), h.s(t), h.s(t * 0.28))], 0.01), { ...straws('stubble', 1), way: [bx - ax, by - 0.93, bz + 0.1] }, 0.009),
          ),
        ],
      };
    },
  },
};

/** The old man's sheepskin: over the shoulders, open down the front, and half way down his back. */
function fleece(base: Lump, f: Frame): Lump {
  const l = overlay(
    base,
    0.05,
    within(
      (x, y, z) => f.shoulder - 0.3 - 0.07 * (z < 0 ? 1 - Math.abs(x) / 0.26 : 0) + 0.018 * Math.sin(x * 40 + z * 31) - y,
      (x, y, z) => (z > 0.02 ? 0.05 + (f.shoulder - y) * 0.2 - Math.abs(x) : -1),
    ),
    { ...felted('oat', 0.95), scale: 6 },
    f,
    0.5,
    0.02,
  );
  return { ...l, d: rough(l.d, (x, y, z) => 0.016 * noise3(x * 24, y * 24, z * 24) + 0.009 * noise3(x * 52, y * 52, z * 52)) };
}

/** Every other hand's breadth in another colour. */
export const striped = (l: Lump, f: Frame, skin: Skin): Lump[] => [l, overlay(l, 0.004, (_x, y) => Math.abs((((y - f.hip) / 0.105) % 1 + 1) % 1 - 0.5) * 0.105 - 0.024, skin, f, 0.36, 0.003)];

/** A cord laid round the bottom of a skirt, wherever the folds have taken it. */
export const hemmed = (y: number, skin: Skin, r: number): Trim => ({
  on: (into, worn, far) => {
    const n = far ? 30 : 84;
    cord(into, (u) => worn.at(u * 6.2832, y, r * 0.6), r, skin, BONE.hips, { turns: 26, steps: n, sides: 5 });
  },
});

/** What she sells, on a board on a ribbon round her neck: jars, twists, and sticks of something striped. */
const tray = (f: Frame): Trim => ({
  on: (into, _worn, far) => {
    const [y, z] = [f.hip + 0.16, 0.42];
    const wood = timber('timberPale', 1.05);
    const C = BONE.spine;
    const steps = far ? 1 : 3;
    const box: P3[] = [[-0.24, y, z - 0.12], [0.24, y, z - 0.12], [0.24, y - 0.012, z + 0.15], [-0.24, y - 0.012, z + 0.15]];
    for (let i = 0; i < 5; i++) {
      const k = z - 0.1 + i * 0.056;
      pole(into, through([[-0.24, y, k], [0, y - 0.004, k], [0.24, y, k]]), () => 0.018, wood, C, { sides: 5, steps });
    }
    for (let i = 0; i < 4; i++) cord(into, through([box[i] as P3, mix(box[i] as P3, box[(i + 1) % 4] as P3, 0.5), box[(i + 1) % 4] as P3].map((p) => [p[0], p[1] + 0.022, p[2]] as P3)), 0.012, wool('gold', 1.05), C, { turns: 8, steps: far ? 5 : 14, sides: 5 });
    for (const m of [-1, 1]) strap(into, (a) => {
      // Up over the shoulder and down again behind the edge of the tray.
      const u = a / 6.2832;
      const p = through([[0.2 * m, y + 0.02, z - 0.1], [0.17 * m, f.shoulder - 0.1, 0.24], [0.11 * m, f.shoulder + 0.045, 0.06], [0.125 * m, f.shoulder + 0.05, 0.03], [0.175 * m, f.shoulder - 0.08, 0.235], [0.215 * m, y + 0.02, z - 0.11]])(u);
      return p;
    }, 0.026, 0.006, wool('gold', 1.0), C, far ? 14 : 26);
    const jar = (x: number, zz: number, h2: number, c: Skin): void => {
      pole(into, (u) => [x, y + 0.02 + h2 * u, zz], (u) => 0.038 * (u < 0.08 ? 0.8 : u < 0.72 ? 1 : 0.74), c, C, { sides: far ? 6 : 10, steps: far ? 3 : 8 });
      pole(into, (u) => [x, y + 0.02 + h2 * (0.94 + u * 0.14), zz], () => 0.031, wool('oatPale', 0.95), C, { sides: far ? 5 : 9, steps: 2 });
    };
    jar(-0.17, z + 0.02, 0.105, leather('madderBright', 1.05));
    jar(-0.075, z + 0.055, 0.085, leather('goldPale', 1.0));
    jar(0.17, z + 0.0, 0.11, leather('indigoPale', 1.05));
    for (let i = 0; i < 6; i++) {
      const a = span(i + 7, -0.35, 0.35);
      const x = 0.06 + (i % 3) * 0.026;
      cord(into, through([[x, y + 0.02, z + 0.02 + (i % 2) * 0.03], [x + a * 0.08, y + 0.1, z + 0.02 + (i % 2) * 0.03], [x + a * 0.2, y + 0.17, z + 0.03]]), 0.0095, i % 2 ? leather('madderBright', 1.1) : leather('oatPale', 1.0), C, { turns: 5, steps: far ? 3 : 9, sides: 5 });
    }
    // Ribbons, off the front of it.
    for (let i = 0; i < 5; i++) {
      const x = -0.2 + i * 0.1;
      const c = ([wool('madderBright', 1), wool('goldPale', 0.9), wool('indigoPale', 1.05), wool('oatPale', 0.95), wool('madder', 1.1)] as const)[i] as Skin;
      const long = 0.16 + 0.07 * (i % 2);
      pole(into, through([[x, y - 0.01, z + 0.165], [x + 0.012, y - long * 0.5, z + 0.185], [x - 0.008, y - long, z + 0.17]]), (u) => 0.0125 * (1 - 0.3 * u), c, C, { sides: 4, steps: far ? 2 : 5 });
    }
  },
});

/** The keys to a bridge. There is no lock on it. */
const keys = (f: Frame): Trim => ({
  on: (into, worn, far) => {
    const at = worn.at(-0.75, f.hip + 0.1, 0.03);
    const iron = metal('ironWorn', 1.05);
    const B = BONE.coatFR;
    cord(into, (u) => [at[0] + 0.034 * Math.sin(u * 6.283), at[1] - 0.034 + 0.034 * Math.cos(u * 6.283), at[2] + 0.004], 0.0055, iron, B, { turns: 0, strands: 1, steps: far ? 8 : 16, sides: 4 });
    for (let i = 0; i < 4; i++) {
      const [x, z] = [at[0] - 0.026 + i * 0.018, at[2] + 0.008 + (i % 2) * 0.01];
      const long = 0.1 + 0.03 * ((i * 7) % 3);
      pole(into, through([[x, at[1] - 0.06, z], [x + (i - 1.5) * 0.008, at[1] - 0.06 - long, z]]), () => 0.006, iron, B, { sides: 4, steps: 2 });
      pole(into, through([[x + (i - 1.5) * 0.008, at[1] - 0.052 - long, z], [x + (i - 1.5) * 0.008 + 0.028, at[1] - 0.052 - long, z]]), () => 0.011, iron, B, { sides: 4, steps: 1 });
    }
  },
});

/** Rows of it, straight across, as if she were in the cavalry. One and a half of them have come off. */
const braid = (f: Frame): Trim => ({
  on: (into, worn, far) => {
    const old = { ...straws('stubble', 0.84), scale: 5 };
    [0, 1, 2, 3].forEach((i) => {
      const y = f.shoulder - 0.075 - i * 0.062;
      const half = 0.088 - i * 0.008;
      const from = i === 2 ? 0.1 : -1;
      const line = through([-1, -0.5, 0, 0.5, 1].filter((u) => u >= from).map((u) => worn.at(Math.asin(Math.max(-0.95, Math.min(0.95, (u * half) / 0.15))), y + 0.004 * Math.sin(u * 5 + i), 0.008)));
      cord(into, line, 0.0085, old, BONE.chest, { turns: 7, steps: far ? 6 : 16, sides: 5 });
      for (const m of i === 2 ? [1] : [-1, 1]) coin(into, worn.at(Math.asin((m * half) / 0.15), y, 0.014), worn.face(worn.at(Math.asin((m * half) / 0.15), y, 0.014)), 0.013, metal('ironWorn', 1.1), BONE.chest, far ? 6 : 10);
    });
    // And the thread it was hanging by.
    pole(into, through([worn.at(-0.35, f.shoulder - 0.2, 0.008), worn.at(-0.38, f.shoulder - 0.235, 0.012), worn.at(-0.33, f.shoulder - 0.27, 0.012)]), () => 0.0035, old, BONE.chest, { sides: 4, steps: far ? 3 : 7 });
  },
});

/** Along her apron string, where she can get at them. */
const pegs = (f: Frame, wood: Skin): Trim => ({
  on: (into, worn, far) => {
    for (let i = 0; i < 9; i++) {
      const a = -1.05 + i * 0.262;
      const p = worn.at(a, f.hip + 0.12, 0.02);
      const lean = span(i + 30, -0.012, 0.012);
      pole(into, through([[p[0] + lean, p[1] + 0.045, p[2]], [p[0], p[1], p[2]], [p[0] - lean, p[1] - 0.05, p[2]]]), (u) => 0.0098 * (u < 0.16 ? 1.25 : 1 - 0.25 * u), wood, BONE.spine, { sides: 5, steps: far ? 2 : 4 });
    }
  },
});

export const SOUL_LOOKS = LOOKS;
export function soulFigure(key: SoulKey | StrayKey): Figure {
  // People come up closer to these than anybody ever did to a recruit.
  return { ...figureOf(LOOKS[key], 40 + Object.keys(LOOKS).indexOf(key)), keen: 0.84 };
}
