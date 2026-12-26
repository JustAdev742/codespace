// Everybody she has ever known. There are eight of them up the hill and one at the bottom of it, and each
// has got something on that somebody else up there made for them.

import { noise3 } from '../render/noise.ts';
import type { HomeKey } from '../sim/souls.ts';
import type { Figure } from './figure.ts';
import { F, figureOf, hair, locks, on, overlay, pit, span, torso, type Look } from './folk.ts';
import { ball, below, blend, both, egg, legs, limb, lump, mix, neck, ring, rough, shapeHang as hang, slab, within, without, type Field, type Lump, type P3, type Skin } from './kit.ts';
import { BONE, coatBones, type Frame } from './rig.ts';
import { felted, flesh, knitted, leather, metal, rock, straws, timber, wool } from './skins.ts';
import { apron, bare, hemmed, oddLegs, shawl, sleeves, striped, under, wrap } from './souls.ts';
import { cord, pole, strap, through } from './sweep.ts';
import { belt, buttons, rope, type Trim } from './trim.ts';

const TAU = Math.PI * 2;
const drawn = (on_: Trim['on']): Trim => ({ on: on_ });

/** The lower half of a leather apron, which moves about on its own. */
const flap = (f: Frame, top: number, to: number, wide: number, skin: Skin, seed: number): Lump => {
  const o = { rings: [[top, wide, wide * 0.9, 0.02], [to, wide * 1.2, wide * 1.16, 0.05]] as [number, number, number, number][], folds: [0.008, 0.026] as [number, number], count: 6, seed, hem: () => to + 0.02, hollow: top - 0.08, thick: 0.03 };
  return lump(hang(o, noise3), BONE.hips, skin, 0.012, { bones: coatBones(f, 0.5), whole: hang({ ...o, hollow: undefined }, noise3), keep: undefined } as Partial<Lump>);
};

const LOOKS: Record<HomeKey, Look> = {
  // Marl. Forty years of other people's bells, and it has all gone into the arms.
  marl: {
    frame: F(0.86, 1.41, 1.465, 1.74, 0.222, { hipWide: 0.1, arm: 0.63, stoop: 0.05 }),
    skin: 'skinTan',
    light: 1.06,
    hands: 1.34,
    face: { skin: 'skinTan', light: 1.12, width: 1.02, cheeks: 1.0, jaw: 1.2, chin: 1.08, nose: 1.12, noseWide: 1.2, ears: 1.2, brow: 1.45, browColor: 'stone', browTilt: -0.12, blush: 0.6, age: 1.0, mouthWide: 1.1 },
    eyes: { size: 1.0, pupil: 0.98, iris: 'bark' },
    dress: (f, r, h) => {
      const shirt = torso(f, { chest: [0.264, 0.21], waist: [0.232, 0.194], hem: [0.238, 0.2], to: 0.86, fold: 0.032, count: 7, skin: wool('oat', 0.72), seed: 201.3 });
      // Forty years of standing next to that has done to it what it would do to anybody.
      const hide: Skin = { ...leather('bark', 1.3), layer: 'clay', scale: 3.6, rough: 0.5, fuzz: 0.05 };
      const burnt = (s: 'L' | 'R', t: number, k: number, side: number): Lump => {
        const p = mix(r.joint[BONE[`fore${s}`]] as P3, r.joint[BONE[`hand${s}`]] as P3, t);
        return lump(ball([p[0] + side * 0.03, p[1], p[2] + 0.05], k), BONE[`fore${s}`], flesh('skinPale', 0.94), 0.01, { dab: true });
      };
      return {
        body: [
          ...legs(r, { cloth: wool('bark', 1.0), boot: leather('black', 2), boots: 1.28, thick: 1.12, high: 0.3 }),
          shirt,
          ...sleeves(r, wool('oat', 0.72), { top: 0.116, elbow: 0.104, cuff: 0.1, short: 0.1, fold: 0.02 }),
          ...bare(r, 'skinTan', 1.04, 1.36),
          burnt('L', 0.35, 0.034, 1), burnt('L', 0.62, 0.026, -1), burnt('R', 0.3, 0.028, 1), burnt('R', 0.5, 0.04, -1), burnt('R', 0.8, 0.022, 0.4),
          overlay(shirt, 0.032, within((_x, y) => 0.9 - y, (_x, y) => y - f.shoulder + 0.15, (_x, _y, z) => 0.03 - z, (x, y) => Math.abs(x) - (y > f.hip + 0.18 ? 0.15 : 0.25)), hide, f, 0.5),
          // It starts from under the belt. What she has over her knees when she is sitting at the wheel is in `render/lap.ts`.
          flap(f, 0.96, 0.3, 0.25, hide, 9.5),
          belt(f.hip + 0.13, leather('bark', 0.9), { wide: 0.072, thick: 0.018, buckle: metal('ironWorn', 1.1) }),
          wrap(f, wool('rust', 1.0), { r: 0.152, thick: 0.036, up: 0.07, tilt: 0.1 }),
          neck(f, flesh('skinTan', 1.04), 1.3),
          // What she takes hold of things with, when they are too hot for anybody else.
          drawn((into, worn, far) => {
            const c = worn.at(1.15, f.hip + 0.08, 0.03);
            const iron = metal('ironWorn', 0.95);
            for (const m of [-1, 1]) pole(into, through([[c[0], c[1] + 0.05, c[2] + m * 0.028], [c[0] + 0.012, c[1] - 0.12, c[2] - m * 0.006], [c[0] + 0.02, c[1] - 0.26, c[2] - m * 0.032], [c[0] + 0.022, c[1] - 0.33, c[2] - m * 0.008]]), () => 0.0105, iron, BONE.thighL, { sides: far ? 4 : 6, steps: far ? 3 : 8 });
          }),
        ],
        face: [
          // Cropped, since the time it caught.
          ...hair(h, { ...straws('stonePale', 0.86), scale: 6 }, { long: 0.5, wide: 0.985, tight: true }).map((l) => ({ ...l, d: rough(l.d, (x, y, z) => 0.008 * noise3(x * 52, y * 52, z * 52)) })),
          ...[1, -1].map((m) => on(pit(egg(h.at(0.35 * m, 0.46, -0.02), [h.s(0.07), h.s(0.16), h.s(0.12)]), 0.008, 34, m), straws('stonePale', 0.8), 0.02)),
          // A thumb's worth of the last one, on her cheek.
          { ...on(egg(h.at(0.25, 0.3, 0.33), [h.s(0.12), h.s(0.055), h.s(0.12)], [0, 0, 0.6]), flesh('stone', 1.05), 0.004), dab: true },
        ],
      };
    },
  },

  // Batch, who bakes, and who has written something down for the occasion.
  batch: {
    frame: F(0.76, 1.27, 1.32, 1.6, 0.212, { hipWide: 0.112, arm: 0.555, stoop: 0.01 }),
    skin: 'skin',
    light: 1.06,
    flour: 0.5,
    hands: 1.16,
    face: { skin: 'skin', light: 1.12, width: 1.16, cheeks: 1.42, jaw: 1.18, chin: 0.95, nose: 0.95, noseWide: 1.5, noseDrop: -0.2, ears: 1.2, brow: 1.15, browColor: 'oatDark', browTilt: -0.5, blush: 1.35, mouthWide: 1.15 },
    eyes: { size: 0.98, pupil: 1.05, iris: 'indigoPale' },
    dress: (f, r, h) => {
      const shirt = torso(f, { chest: [0.268, 0.23], waist: [0.31, 0.315], hem: [0.308, 0.29], to: 0.58, fold: 0.03, count: 7, belly: 0.1, skin: wool('linen', 0.86), seed: 211.2 });
      return {
        body: [
          ...legs(r, { cloth: wool('slate', 0.95), boot: timber('timberPale', 0.85), boots: 1.14, thick: 1.14, high: 0.1 }),
          shirt,
          ...sleeves(r, wool('linen', 0.86), { top: 0.116, elbow: 0.102, cuff: 0.096, short: 0.12, fold: 0.02 }),
          ...bare(r, 'skin', 1.08, 1.2),
          // As much of a waistcoat as will meet in the middle, which is none of it.
          overlay(shirt, 0.02, within((_x, y) => f.hip + 0.05 - y, (x, y, z) => (z > 0 ? 0.1 + (f.shoulder - y) * 0.12 - Math.abs(x) : -1), (x, y) => Math.abs(x) - 0.2 - Math.max(0, f.shoulder - 0.08 - y)), wool('sage', 0.86), f, 0.4),
          apron(shirt, f, wool('oatPale', 0.92), { to: 0.36, top: f.hip + 0.06, wide: 0.25, off: 0.04 }),
          flap(f, 0.72, 0.28, 0.318, wool('oatPale', 0.92), 21.2),
          rope(f.hip + 0.09, wool('oatPale', 0.8), { thick: 0.014, knot: 0.6, ends: [0.2, 0.15], knots: [], bone: BONE.hips }),
          wrap(f, wool('rust', 1.05), { r: 0.15, thick: 0.034, up: 0.062 }),
          neck(f, flesh('skin', 1.06), 1.4),
        ],
        face: [
          // A cap that has risen.
          on(egg(h.at(0, 0.86, -0.02), [h.s(0.42), h.s(0.16), h.s(0.45)]), wool('oatPale', 0.9), 0.02),
          on(ring(h.at(0, 0.8, -0.03), h.s(0.42), h.s(0.45), h.s(0.075), [0.08, 0, 0.05]), wool('oatPale', 0.95), 0.01),
          on(pit(blend([egg(h.at(0.03, 1.02, -0.07), [h.s(0.53), h.s(0.23), h.s(0.55)]), egg(h.at(0.26, 1.08, -0.1), [h.s(0.36), h.s(0.22), h.s(0.42)], [0, 0, -0.35])], h.s(0.14)), 0.012, 11, 7), wool('oatPale', 1.0), 0.03),
          // And under his nose, two rolls.
          on(limb(h.at(-0.03, 0.275, 0.4), h.at(-0.24, 0.235, 0.35), h.s(0.082), h.s(0.062)), straws('oatDark', 1.05), 0.012),
          on(limb(h.at(0.03, 0.275, 0.4), h.at(0.24, 0.235, 0.35), h.s(0.082), h.s(0.062)), straws('oatDark', 1.05), 0.012),
          on(limb(h.at(-0.24, 0.235, 0.35), h.at(-0.36, 0.32, 0.27), h.s(0.062), h.s(0.03)), straws('oatDark', 1.1), 0.02),
          on(limb(h.at(0.24, 0.235, 0.35), h.at(0.36, 0.32, 0.27), h.s(0.062), h.s(0.03)), straws('oatDark', 1.1), 0.02),
          ...under(h, hair(h, straws('oatDark', 0.95), { long: 0.32, tight: true }), 0.78),
        ],
      };
    },
  },

  // Teasel: eight, and named for her hair.
  teasel: {
    frame: F(0.5, 0.8, 0.85, 1.095, 0.114, { hipWide: 0.06, arm: 0.36, stoop: 0.02 }),
    skin: 'skin',
    light: 1.06,
    face: { skin: 'skin', light: 1.1, width: 1.0, cheeks: 1.2, jaw: 0.86, chin: 0.82, nose: 0.52, noseWide: 0.95, noseDrop: -0.5, ears: 1.3, brow: 0.9, browColor: 'bark', browTilt: 0.3, blush: 0.95, eye: 1.12, mouthWide: 1.25 },
    eyes: { size: 1.28, pupil: 1.05, iris: 'bark' },
    hands: 0.8,
    dress: (f, r, h) => {
      const frock = torso(f, { chest: [0.132, 0.116], waist: [0.136, 0.122], hem: [0.232, 0.214], to: 0.27, fold: 0.046, count: 7, skin: wool('sage', 0.95), seed: 221.7 });
      return {
        body: [
          // One stocking up.
          ...oddLegs(r, { cloth: flesh('skin', 1.0), boot: leather('bark', 0.95), boots: 0.94, thick: 0.58, high: 0.11 }, { cloth: knitted('rust', 1.05), thick: 0.64 }, { wraps: knitted('rust', 1.05) }),
          frock,
          ...sleeves(r, wool('oat', 0.9), { top: 0.056, elbow: 0.052, cuff: 0.052, short: 0.55, fold: 0.01 }),
          ...bare(r, 'skin', 1.02, 0.62),
          // A pocket on the front, with everything in it.
          overlay(frock, 0.022, within((_x, y) => 0.44 - y, (_x, y) => y - 0.56, (_x, _y, z) => 0.03 - z, (x) => Math.abs(x) - 0.085), wool('slate', 1.0), f, 0.34),
          rope(f.hip + 0.075, wool('oatPale', 0.85), { thick: 0.012, knot: 2.7, ends: [0.17, 0.14], knots: [], bone: BONE.hips }),
          wrap(f, knitted('stubble', 1.0), { r: 0.088, thick: 0.024, up: 0.02 }),
          neck(f, flesh('skin', 1.04), 0.68),
        ],
        face: [
          ...hair(h, straws('bark', 1.15), { long: 0.4, fringe: 0.45, tight: true }),
          // It will not lie down. It has been told.
          ...Array.from({ length: 46 }, (_, i) => {
            const y = 1 - ((i + 0.5) / 46) * 1.3;
            const a = i * 2.39996 + 0.5;
            const q = Math.sqrt(Math.max(0, 1 - y * y));
            const d: P3 = [Math.sin(a) * q, y, Math.cos(a) * q];
            if (d[2] > 0.45 && d[1] < 0.62) return null;
            const out = span(i + 2210, 0.56, 0.72);
            const from = h.at(d[0] * 0.32, 0.66 + d[1] * 0.3, -0.06 + d[2] * 0.33);
            const to = h.at(d[0] * out, 0.66 + d[1] * out * 0.92, -0.08 + d[2] * out);
            return on(limb(from, to, h.s(0.098), h.s(0.03)), { ...straws('bark', span(i + 2250, 0.95, 1.4)), way: [to[0] - from[0], to[1] - from[1], to[2] - from[2]] }, 0.014);
          }).filter((l): l is Lump => l !== null),
          // A ribbon, that somebody hoped with.
          on(ring(h.at(0, 0.9, -0.02), h.s(0.41), h.s(0.42), h.s(0.035), [-0.35, 0, 0]), wool('rust', 1.2), 0.004),
        ],
      };
    },
  },

  // Fitch: six. There is a nest on his head. It is a long story, and there was an egg in it.
  fitch: {
    frame: F(0.41, 0.68, 0.73, 0.965, 0.106, { hipWide: 0.056, arm: 0.32, stoop: 0.02 }),
    skin: 'skinTan',
    light: 1.12,
    face: { skin: 'skinTan', light: 1.2, width: 1.08, cheeks: 1.28, jaw: 0.84, chin: 0.72, nose: 0.46, noseWide: 1.05, noseDrop: -0.6, ears: 1.6, brow: 0.8, browColor: 'timber', browTilt: -0.4, blush: 0.85, eye: 1.14, mouthWide: 1.1 },
    eyes: { size: 1.34, pupil: 1.12, iris: 'moss' },
    hands: 0.74,
    dress: (f, r, h) => {
      const jumper = torso(f, { chest: [0.146, 0.13], waist: [0.152, 0.14], hem: [0.17, 0.158], to: 0.3, fold: 0.026, count: 6, belly: 0.012, skin: knitted('oat', 0.86), seed: 231.4 });
      return {
        body: [
          ...oddLegs(r, { cloth: wool('timber', 0.95), boot: leather('bark', 0.9), boots: 0.98, thick: 0.62, high: 0.13 }, {}, { boot: leather('timber', 0.95), high: 0.08 }),
          ...striped(jumper, f, knitted('rust', 0.95)),
          ...sleeves(r, knitted('oat', 0.86), { top: 0.064, elbow: 0.062, cuff: 0.058, short: 0.95, fold: 0.012 }, knitted('rust', 0.95)),
          wrap(f, knitted('oat', 0.8), { r: 0.082, thick: 0.03, up: 0.018 }),
          neck(f, flesh('skinTan', 1.12), 0.66),
          // Dorothy's, mostly.
          drawn((into, worn, far) => {
            for (let i = 0; i < 7; i++) {
              const p = worn.at(-1.3 + i * 0.46, f.hip + 0.02 + 0.24 * ((i * 5) % 7) / 7, 0.006);
              const a = span(i + 2300, -0.8, 0.8);
              pole(into, through([[p[0], p[1], p[2]], [p[0] + Math.sin(a) * 0.026, p[1] + 0.026, p[2] + 0.012], [p[0] + Math.sin(a) * 0.05, p[1] + 0.055, p[2] + 0.01]]), (u) => 0.0075 * Math.sin(0.35 + u * 2.6), straws(i % 2 ? 'ginger' : 'oatPale', 0.95), BONE.chest, { sides: far ? 3 : 5, steps: far ? 2 : 4 });
            }
          }),
        ],
        face: [
          ...under(h, hair(h, straws('timber', 1.1), { long: 0.3, fringe: 0.6, flick: 0.2 }), 0.86),
          on(rough(blend([ring(h.at(0.02, 0.95, -0.04), h.s(0.36), h.s(0.38), h.s(0.105), [0.06, 0, -0.1]), egg(h.at(0.02, 0.88, -0.04), [h.s(0.36), h.s(0.09), h.s(0.38)])], h.s(0.06)), (x, y, z) => 0.012 * noise3(x * 40, y * 40, z * 40)), straws('raffiaDark', 1.0), 0.02),
          ...Array.from({ length: 13 }, (_, i) => {
            const a = i * 2.4;
            const from = h.at(0.02 + Math.sin(a) * 0.36, 0.92 + 0.05 * Math.sin(i * 3), -0.04 + Math.cos(a) * 0.38);
            const t = a + span(i + 2320, 0.7, 1.5);
            return on(limb(from, h.at(0.02 + Math.sin(t) * 0.56, 0.95 + span(i + 2340, -0.06, 0.2), -0.04 + Math.cos(t) * 0.58), h.s(0.034), h.s(0.02)), straws(i % 3 ? 'raffiaDark' : 'stubble', 0.9), 0.004);
          }),
          on(egg(h.at(0.09, 1.06, -0.02), [h.s(0.13), h.s(0.105), h.s(0.12)], [0, 0, 0.4]), rock('oatPale', 0.95), 0.002),
        ],
      };
    },
  },

  // Thole, on the wall. He brings his own cushion, and has given up untying it.
  thole: {
    frame: F(0.68, 1.1, 1.12, 1.39, 0.152, { hipWide: 0.082, arm: 0.53, stoop: 0.15 }),
    skin: 'skin',
    light: 0.98,
    face: { skin: 'skin', light: 1.02, width: 0.96, cheeks: 0.92, jaw: 0.96, chin: 1.3, nose: 1.55, noseWide: 1.55, noseDrop: 0.45, ears: 1.95, brow: 1.7, browColor: 'linen', browTilt: 0.4, blush: 1.15, age: 1.6, mouthWide: 0.95, lips: 0.7 },
    eyes: { size: 0.9, pupil: 0.86, iris: 'indigoPale' },
    dress: (f, r, h) => {
      const shirt = torso(f, { chest: [0.186, 0.166], waist: [0.19, 0.174], hem: [0.206, 0.19], to: 0.58, fold: 0.024, count: 7, belly: 0.03, skin: wool('stone', 1.12), seed: 241.8 });
      return {
        body: [
          ...legs(r, { cloth: wool('stoneDark', 1.05), boot: leather('black', 1.9), boots: 1.1, thick: 0.94, high: 0.2 }),
          shirt,
          ...sleeves(r, wool('stone', 1.12), { top: 0.08, elbow: 0.074, cuff: 0.07, short: 0.85, fold: 0.016 }, wool('stone', 0.95)),
          overlay(shirt, 0.024, within((_x, y) => 0.55 - y, (x, y, z) => (z > 0 ? 0.03 + Math.max(0, y - f.shoulder + 0.22) * 0.42 - Math.abs(x) : -1), (x, y) => Math.abs(x) - 0.16 - Math.max(0, f.shoulder - 0.07 - y)), felted('moss', 0.95), f, 0.36),
          buttons([0, 1, 2].map((i) => [0.17, f.shoulder - 0.25 - i * 0.085] as const), 0.015, metal('ironWorn', 1.1)),
          // The cushion.
          lump(pit(slab([0, f.hip - 0.05, -0.215], [0.15, 0.115, 0.045], 0.05, [0.16, 0, 0.04]), 0.01, 18, 6), BONE.hips, felted('rust', 0.92), 0.012),
          ...[[-1, 1], [1, 1], [1, -1], [-1, -1]].map(([a, b]) => lump(ball([(a as number) * 0.15, f.hip - 0.05 + (b as number) * 0.112, -0.21], 0.024), BONE.hips, wool('stubble', 1.0), 0.006)),
          rope(f.hip + 0.075, wool('stubble', 0.85), { thick: 0.015, knot: 0.2, ends: [0.16, 0.12], knots: [0.96], bone: BONE.hips }),
          wrap(f, knitted('rust', 1.0), { r: 0.13, thick: 0.036, up: 0.058, tilt: 0.12 }),
          neck(f, flesh('skin', 0.98), 0.95),
        ],
        face: [
          on(pit(egg(h.at(0, 0.84, 0.0), [h.s(0.5), h.s(0.18), h.s(0.56)], [0.13, 0, -0.05]), 0.008, 14, 3), wool('stubbleDark', 0.95), 0.02),
          on(egg(h.at(0, 0.735, 0.44), [h.s(0.33), h.s(0.05), h.s(0.22)], [0.2, 0, -0.05]), wool('stubbleDark', 0.82), 0.02),
          on(ball(h.at(0, 1.0, -0.01), h.s(0.045)), wool('stubbleDark', 0.8), 0.006),
          ...under(h, hair(h, straws('linen', 0.95), { long: 0.3, flick: 0.16 }), 0.72),
          ...[1, -1].map((m) => on(pit(limb(h.at(0.31 * m, 0.45, 0.06), h.at(0.29 * m, 0.16, 0.16), h.s(0.08), h.s(0.09)), 0.008, 32, m), straws('linen', 0.92), 0.025)),
        ],
      };
    },
  },

  // Pomfrey: up it. He is mostly ladder himself.
  pomfrey: {
    frame: F(0.96, 1.46, 1.52, 1.79, 0.15, { hipWide: 0.08, arm: 0.68, stoop: 0.07 }),
    skin: 'skin',
    light: 1.04,
    face: { skin: 'skin', light: 1.08, width: 0.92, cheeks: 1.5, jaw: 0.9, chin: 0.9, nose: 1.05, noseWide: 1.2, noseDrop: -0.1, ears: 1.45, brow: 0.8, browColor: 'ginger', browTilt: -0.7, blush: 1.65, mouthWide: 1.0 },
    eyes: { size: 1.1, pupil: 0.9, iris: 'indigoPale' },
    dress: (f, r, h) => {
      const shirt = torso(f, { chest: [0.176, 0.146], waist: [0.164, 0.142], hem: [0.198, 0.178], to: 0.7, fold: 0.026, count: 7, skin: wool('slate', 1.32), seed: 251.5 });
      const red = { ...leather('madderBright', 0.95), rough: 0.34 };
      const knee = (s: 'L' | 'R'): Lump => {
        const k = r.joint[BONE[`shin${s}`]] as P3;
        return lump(ball([k[0], k[1] + 0.02, k[2] + 0.08], 0.085), BONE[`shin${s}`], wool('moss', 0.95), 0.02, { dab: true });
      };
      return {
        body: [
          ...legs(r, { cloth: wool('oatDark', 0.85), boot: leather('timber', 0.8), boots: 1.12, thick: 0.84, high: 0.24 }),
          knee('L'), knee('R'),
          shirt,
          ...sleeves(r, wool('slate', 1.32), { top: 0.076, elbow: 0.068, cuff: 0.066, short: 0.62, fold: 0.014 }),
          ...bare(r, 'skin', 1.04, 0.82),
          overlay(shirt, 0.022, within((_x, y) => f.hip - 0.02 - y, (x, y, z) => (z > 0 ? 0.03 + Math.max(0, y - f.shoulder + 0.3) * 0.3 - Math.abs(x) : -1), (x, y) => Math.abs(x) - 0.15 - Math.max(0, f.shoulder - 0.06 - y)), felted('moss', 0.85), f, 0.36),
          // Three or four that wouldn't go in the basket.
          lump(pit(egg([0, f.hip - 0.02, 0.19], [0.15, 0.1, 0.085]), 0.008, 16, 4), BONE.hips, wool('oatDark', 1.05), 0.02),
          lump(ball([-0.07, f.hip + 0.07, 0.19], 0.04), BONE.hips, red, 0.004),
          lump(ball([0.015, f.hip + 0.085, 0.205], 0.042), BONE.hips, red, 0.004),
          lump(ball([0.09, f.hip + 0.065, 0.185], 0.038), BONE.hips, red, 0.004),
          strapped(f, leather('bark', 1.0)),
          wrap(f, wool('stubble', 1.05), { r: 0.116, thick: 0.03, up: 0.062 }),
          neck(f, flesh('skin', 1.04), 0.8),
        ],
        face: [
          // Straw, wide enough for whatever comes down.
          on(rough(
            hang({ rings: [[f.chin + h.s(0.98), h.s(0.4), h.s(0.42), f.stoop - h.s(0.05)], [f.chin + h.s(0.84), h.s(0.52), h.s(0.55), f.stoop - h.s(0.05)], [f.chin + h.s(0.68), h.s(0.92), h.s(0.98), f.stoop - h.s(0.06)]], folds: [0.002, 0.014], count: 6, seed: 5.4, hem: () => f.chin + h.s(0.72), thick: 0.022 }, noise3),
            (x, y, z) => noise3(x * 9, y * 9, z * 9) * 0.005,
          ), straws('raffia', 0.92), 0.02),
          on(pit(egg(h.at(0, 0.97, -0.05), [h.s(0.42), h.s(0.33), h.s(0.44)]), 0.006, 12, 6), straws('raffia', 1.0), 0.03),
          on(ring(h.at(0, 0.88, -0.05), h.s(0.44), h.s(0.46), h.s(0.04), [0.02, 0, 0.03]), wool('rust', 1.0), 0.006),
          // And one still on its twig, that he hasn't noticed.
          on(ball(h.at(0.42, 1.06, 0.22), h.s(0.15)), red, 0.003),
          ...[[0.3, 1.16, 0.3, 0.7], [0.52, 1.2, 0.16, -0.5], [0.34, 1.2, 0.1, 0.1]].map(([x, y, z, a]) => on(egg(h.at(x as number, y as number, z as number), [h.s(0.15), h.s(0.035), h.s(0.07)], [0.3, a as number, a as number]), felted('moss', 1.2), 0.003)),
          ...under(h, hair(h, straws('ginger', 0.95), { long: 0.28, fringe: 0.5, flick: 0.2 }), 0.8),
        ],
      };
    },
  },

  // Swithin, who can make anything out of wood, including excuses.
  swithin: {
    frame: F(0.84, 1.35, 1.4, 1.675, 0.184, { hipWide: 0.096, arm: 0.585, stoop: 0.04 }),
    skin: 'skinDeep',
    light: 1.3,
    hands: 1.2,
    face: { skin: 'skinDeep', light: 1.42, width: 1.02, cheeks: 1.08, jaw: 1.12, chin: 1.0, nose: 1.0, noseWide: 1.4, ears: 1.1, brow: 1.2, browColor: 'stoneDark', browTilt: -0.35, blush: 0.6, age: 0.7, lips: 1.1 },
    eyes: { size: 1.02, pupil: 1.0, iris: 'bark' },
    dress: (f, r, h) => {
      const shirt = torso(f, { chest: [0.222, 0.184], waist: [0.206, 0.182], hem: [0.238, 0.214], to: 0.64, fold: 0.028, count: 7, belly: 0.02, skin: wool('slate', 1.0), seed: 261.1 });
      const w = r.joint[BONE.handL] as P3;
      const e = r.joint[BONE.foreL] as P3;
      const l = Math.hypot(w[0] - e[0], w[1] - e[1], w[2] - e[2]);
      const on_ = (t: number): P3 => [w[0] + ((w[0] - e[0]) / l) * t, w[1] + ((w[1] - e[1]) / l) * t, w[2] + ((w[2] - e[2]) / l) * t];
      const grey = { ...straws('stoneDark', 1.25), scale: 6 };
      return {
        body: [
          ...legs(r, { cloth: wool('bark', 1.15), boot: leather('timber', 0.75), boots: 1.14, thick: 1.0, high: 0.26 }),
          shirt,
          ...sleeves(r, wool('slate', 1.0), { top: 0.096, elbow: 0.086, cuff: 0.082, short: 0.2, fold: 0.018 }),
          ...bare(r, 'skinDeep', 1.36, 1.12),
          overlay(shirt, 0.022, within((_x, y) => f.hip + 0.04 - y, (x, y, z) => (z > 0 ? 0.035 + Math.max(0, y - f.shoulder + 0.28) * 0.34 - Math.abs(x) : -1), (x, y) => Math.abs(x) - 0.18 - Math.max(0, f.shoulder - 0.07 - y)), wool('stubbleDark', 1.0), f, 0.36),
          overlay(shirt, 0.036, within((_x, y) => 0.6 - y, (_x, y) => y - f.hip - 0.09, (_x, _y, z) => 0.03 - z, (x) => Math.abs(x) - 0.2), leather('timber', 0.8), f, 0.5),
          belt(f.hip + 0.11, leather('bark', 1.0), { wide: 0.05, buckle: metal('ironWorn', 1.0) }),
          // His thumb. He was looking at the nail at the time. It was the last one.
          lump(egg([on_(0.075)[0] - 0.02, on_(0.075)[1], on_(0.075)[2] + 0.055], [0.034, 0.048, 0.036]), BONE.handL, wool('oatPale', 0.98), 0.004),
          chisels(f),
          neck(f, flesh('skinDeep', 1.36), 1.1),
        ],
        face: [
          ...hair(h, grey, { long: 0.46, wide: 1.0, tight: true }).map((q) => ({ ...q, d: rough(q.d, (x, y, z) => 0.009 * noise3(x * 50, y * 50, z * 50)) })),
          on(rough(blend([limb(h.at(-0.26, 0.24, 0.16), h.at(0, 0.02, 0.27), h.s(0.11), h.s(0.14)), limb(h.at(0.26, 0.24, 0.16), h.at(0, 0.02, 0.27), h.s(0.11), h.s(0.14))], h.s(0.06)), (x, y, z) => 0.009 * noise3(x * 44, y * 44, z * 44)), grey, 0.02, BONE.jaw),
          on(limb(h.at(-0.02, 0.28, 0.4), h.at(-0.2, 0.25, 0.34), h.s(0.055), h.s(0.03)), grey, 0.012),
          on(limb(h.at(0.02, 0.28, 0.4), h.at(0.2, 0.25, 0.34), h.s(0.055), h.s(0.03)), grey, 0.012),
          // A pencil, which he is looking for.
          on(limb(h.at(0.36, 0.58, 0.27), h.at(0.45, 0.68, -0.3), h.s(0.036), h.s(0.036)), timber('rust', 1.1), 0.002),
        ],
      };
    },
  },

  // Orrice, inside everything she has ever knitted and not given away.
  orrice: {
    frame: F(0.66, 1.07, 1.1, 1.37, 0.162, { hipWide: 0.09, arm: 0.5, stoop: 0.09 }),
    skin: 'skinPale',
    face: { skin: 'skinPale', light: 1.04, width: 1.04, cheeks: 1.2, jaw: 0.96, chin: 1.12, nose: 1.0, noseWide: 1.05, noseDrop: 0.25, ears: 0.8, brow: 0.8, browColor: 'linen', browTilt: -0.5, blush: 1.25, age: 1.4, mouthWide: 0.95 },
    eyes: { size: 0.96, pupil: 1.0, iris: 'slate' },
    dress: (f, r, h) => {
      const gown = torso(f, { chest: [0.204, 0.184], waist: [0.21, 0.194], hem: [0.33, 0.31], to: 0.1, fold: 0.064, count: 9, belly: 0.02, skin: wool('slate', 0.86), seed: 271.9 });
      const wire = metal('ironWorn', 1.15);
      return {
        body: [
          ...legs(r, { cloth: wool('oat', 0.7), boot: felted('rust', 0.95), boots: 1.08, thick: 0.9, high: 0.12 }),
          gown,
          ...sleeves(r, knitted('sage', 1.0), { top: 0.086, elbow: 0.078, cuff: 0.066, short: 0.92, fold: 0.016 }, knitted('rust', 1.0)),
          apron(gown, f, wool('oatDark', 1.0), { to: 0.26, wide: 0.18 }),
          // Three of them, and the oldest is on top.
          shawl(gown, f, knitted('stubble', 0.86), { front: 0.3, back: 0.42, off: 0.03, top: f.shoulder - 0.02 }),
          shawl(gown, f, knitted('slate', 1.25), { front: 0.2, back: 0.28, off: 0.046, top: f.shoulder - 0.005 }),
          shawl(gown, f, knitted('rust', 1.02), { front: 0.1, back: 0.14, off: 0.062, top: f.shoulder + 0.012 }),
          hemmed(0.13, wool('rust', 0.95), 0.012),
          rope(f.hip + 0.12, wool('oatDark', 0.9), { thick: 0.013, knot: 2.8, ends: [0.2, 0.16], knots: [], bone: BONE.hips }),
          neck(f, flesh('skinPale', 1.0), 0.94),
          // To see the stitches with; and what the stitches are made with, where she can find them.
          drawn((into, _worn, far) => {
            for (const m of [-1, 1]) {
              const c = h.at(0.17 * m, 0.445, 0.475);
              pole(into, (u) => [c[0] + Math.cos(u * TAU) * h.s(0.125), c[1] + Math.sin(u * TAU) * h.s(0.115), c[2] - Math.abs(Math.cos(u * TAU + (m > 0 ? 0 : Math.PI)) + 1) * h.s(0.012)], () => 0.0034, wire, BONE.head, { sides: far ? 3 : 5, steps: far ? 9 : 20 });
              pole(into, through([h.at(0.295 * m, 0.46, 0.45), h.at(0.385 * m, 0.5, 0.2), h.at(0.4 * m, 0.47, -0.02)]), () => 0.0032, wire, BONE.head, { sides: 4, steps: far ? 2 : 6 });
              pole(into, through([h.at(-0.34 * m, 1.36, -0.02), h.at(0.36 * m, 0.92, -0.34)]), () => 0.0062, timber('raffiaPale', 1.0), BONE.head, { sides: 5, steps: 2 });
              const k = h.at(-0.35 * m, 1.37, -0.015);
              pole(into, through([[k[0], k[1] - 0.007, k[2]], [k[0], k[1] + 0.007, k[2]]]), () => 0.0115, timber('rust', 1.1), BONE.head, { sides: 6, steps: 2 });
            }
            pole(into, through([h.at(-0.05, 0.47, 0.475), h.at(0, 0.5, 0.49), h.at(0.05, 0.47, 0.475)]), () => 0.0034, wire, BONE.head, { sides: 4, steps: 4 });
          }),
        ],
        face: [
          ...hair(h, straws('linen', 0.98), { long: 0.36, tight: true }),
          on(pit(blend([egg(h.at(0, 1.12, -0.16), [h.s(0.25), h.s(0.2), h.s(0.24)]), ring(h.at(0, 1.0, -0.13), h.s(0.2), h.s(0.2), h.s(0.06), [-0.3, 0, 0])], h.s(0.05)), 0.008, 26, 3), straws('linen', 1.04), 0.016),
        ],
      };
    },
  },

  // Wherry, who has been across more times than anybody, and has never been anywhere.
  wherry: {
    frame: F(0.9, 1.42, 1.47, 1.75, 0.188, { hipWide: 0.1, arm: 0.63, stoop: 0.03 }),
    skin: 'skinTan',
    light: 1.06,
    hands: 1.18,
    face: { skin: 'skinTan', light: 1.14, width: 0.98, cheeks: 1.02, jaw: 1.1, chin: 1.12, nose: 1.15, noseWide: 1.12, ears: 0.9, brow: 1.25, browColor: 'stoneDark', browTilt: 0.2, blush: 0.55, age: 0.85, mouthWide: 1.12 },
    eyes: { size: 1.04, pupil: 0.94, iris: 'moss' },
    dress: (f, r, h) => {
      const oil = { ...leather('stubbleDark', 0.98), rough: 0.4 };
      const coat = torso(f, { chest: [0.214, 0.178], waist: [0.206, 0.18], hem: [0.292, 0.27], to: 0.44, fold: 0.05, count: 7, skin: oil, seed: 281.6, lap: 0.02 });
      const side = 1;
      return {
        body: [
          ...legs(r, { cloth: wool('slate', 0.85), boot: leather('black', 2.1), boots: 1.3, thick: 1.0, high: 0.5 }),
          coat,
          ...sleeves(r, oil, { top: 0.096, elbow: 0.09, cuff: 0.09, short: 0.22, fold: 0.018, band: 0.05 }),
          ...bare(r, 'skinTan', 1.04, 1.12),
          belt(f.hip + 0.13, leather('bark', 0.95), { wide: 0.05, buckle: metal('ironWorn', 1.15), at: -0.12 }),
          // Enough rope for most things, over the one shoulder and under the other.
          lump(pit(ring([0.0, f.shoulder - 0.21, 0.015], 0.232, 0.205, 0.024, [0.1, 0, 0.72]), 0.006, 30, 2), BONE.chest, straws('oatDark', 0.8), 0.008),
          lump(pit(ring([0.008, f.shoulder - 0.235, 0.015], 0.24, 0.212, 0.024, [0.05, 0, 0.76]), 0.006, 30, 4), BONE.chest, straws('oatDark', 0.68), 0.008),
          wrap(f, knitted('rust', 1.05), { r: 0.142, thick: 0.028, up: 0.034 }),
          lump(pit(limb([-0.05, f.shoulder + 0.03, 0.15], [-0.1, f.shoulder - 0.17, 0.215], 0.038, 0.036), 0.005, 24, 1), BONE.chest, knitted('rust', 1.05), 0.01),
          neck(f, flesh('skinTan', 1.04), 1.05),
          // As thick as the ferry rope, and nearly as old.
          ...[0, 1, 2, 3, 4, 5, 6, 7].map((i) => {
            const u = i / 7;
            const p: P3 = [side * (0.1 + 0.045 * Math.sin(u * 2.6)), f.shoulder + 0.09 - u * 0.4, f.stoop + 0.0 + 0.2 * Math.min(1, u * 2.4)];
            return lump(egg(p, [0.038 - 0.008 * u, 0.04, 0.034 - 0.006 * u], [0, 0, i % 2 ? 0.5 : -0.5]), BONE.chest, straws('stoneDark', i % 2 ? 1.35 : 1.15), 0.008);
          }),
          lump(ring([side * 0.112, f.shoulder - 0.335, f.stoop + 0.2], 0.03, 0.03, 0.012), BONE.chest, wool('rust', 1.1), 0.004),
          lump(limb([side * 0.112, f.shoulder - 0.35, f.stoop + 0.2], [side * 0.118, f.shoulder - 0.43, f.stoop + 0.2], 0.026, 0.012), BONE.chest, straws('stoneDark', 1.3), 0.006),
        ],
        face: [
          // It was a good hat. He got as far as the ribbon.
          on(without(
            rough(hang({ rings: [[f.chin + h.s(1.02), h.s(0.4), h.s(0.42), f.stoop - h.s(0.05)], [f.chin + h.s(0.84), h.s(0.52), h.s(0.56), f.stoop - h.s(0.05)], [f.chin + h.s(0.54), h.s(0.98), h.s(1.04), f.stoop - h.s(0.05)]], folds: [0.002, 0.012], count: 5, seed: 8.6, hem: (a) => f.chin + h.s(0.6) + h.s(0.07) * Math.cos(a * 2 + 1), thick: 0.026 }, noise3), (x, y, z) => noise3(x * 8, y * 8, z * 8) * 0.006),
            bites([[...h.at(-1.0, 0.7, 0.4), h.s(0.42)], ...[-0.9, -0.3, 0.3, 0.9].map((a): P4 => [...h.at(-1.0 + 0.4 * Math.sin(a + 1.95), 0.7, 0.4 + 0.4 * Math.cos(a + 1.95)), h.s(0.125)])]), 0.004,
          ), felted('oatDark', 0.82), 0.012),
          on(pit(egg(h.at(0, 1.0, -0.05), [h.s(0.42), h.s(0.33), h.s(0.45)], [0, 0, 0.06]), 0.01, 10, 6), felted('oatDark', 0.88), 0.03),
          on(ring(h.at(0, 0.89, -0.05), h.s(0.44), h.s(0.465), h.s(0.045), [0.02, 0, 0.05]), wool('rust', 0.95), 0.006),
          ...under(h, hair(h, straws('stoneDark', 1.3), { long: 0.3, tight: true }), 0.82),
        ],
      };
    },
  },
};

type P4 = [number, number, number, number];
/** Teeth, seen from above: where, and how wide. */
const bites = (at: readonly P4[]): Field => (x, _y, z) => Math.min(...at.map(([a, , c, r]) => Math.hypot(x - a, z - c) - r));

/** What holds up a pouch with apples in it. */
const strapped = (f: Frame, skin: Skin): Trim => ({
  on: (into, worn, far) => {
    const n = far ? 14 : 28;
    strap(into, (a) => {
      const u = a / TAU;
      // Up the front, over the one shoulder, and down his back to the other hip.
      const y = f.hip + 0.04 + Math.sin(u * Math.PI) * (f.shoulder - f.hip + 0.02);
      return worn.at(-0.95 + u * (Math.PI * 1.35), Math.min(y, f.shoulder + 0.02), 0.026);
    }, 0.036, 0.008, skin, BONE.chest, n);
  },
});

/** Three chisels and a rule, in a row, in a pocket. */
const chisels = (f: Frame): Trim => ({
  on: (into, worn, far) => {
    for (let i = 0; i < 4; i++) {
      const p = worn.at(-0.62 + i * 0.13, f.hip - 0.02, 0.05);
      const s = i === 3 ? timber('raffia', 0.95) : timber(i % 2 ? 'rust' : 'timberPale', 1.0);
      pole(into, through([[p[0], p[1] - 0.05, p[2]], [p[0], p[1] + 0.06, p[2] + 0.004], [p[0] + 0.004, p[1] + 0.115 + 0.012 * (i % 2), p[2]]]), (u) => (u > 0.5 ? 0.013 : 0.0085), s, BONE.spine, { sides: far ? 4 : 7, steps: far ? 2 : 6 });
    }
  },
});

void both;
void below;
void locks;
void cord;

export const HOME_LOOKS = LOOKS;
export const homeFigure = (key: HomeKey): Figure => ({ ...figureOf(LOOKS[key], 70 + Object.keys(LOOKS).indexOf(key)), keen: 0.84 });
