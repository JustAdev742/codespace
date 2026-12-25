// Up the hill, and over the other side of it. The nine who live in the pass or past it, and eight more who are on
// the drove road because it goes somewhere. The same rule as in the river country: whatever anybody does to a
// story, they have already done to their clothes.

import { hash, noise3 } from '../render/noise.ts';
import type { HillKey } from '../sim/souls.ts';
import type { Figure } from './figure.ts';
import { F, figureOf, hair, lies, locks, on, overlay, pit, span, torso, type Look } from './folk.ts';
import { heroFigure } from './hero.ts';
import { ball, blend, both, drum, egg, legs, limb, lump, mix, neck, ring, rough, within, without, type Lump, type P3, type Skin } from './kit.ts';
import { BONE, type Frame } from './rig.ts';
import { felted, flesh, knitted, leather, metal, rock, straws, timber, wool } from './skins.ts';
import { apron, bare, hemmed, oddLegs, shawl, sleeves, striped, tied, under, wrap } from './souls.ts';
import { board, coin, cord, feather, pole, strap, through } from './sweep.ts';
import { belt, buttons, rope, type Trim } from './trim.ts';

const TAU = Math.PI * 2;
const drawn = (on_: Trim['on']): Trim => ({ on: on_ });
const angle = (x: number, z: number): number => Math.atan2(x, z);
const off = (a: number, b: number): number => Math.abs(Math.atan2(Math.sin(a - b), Math.cos(a - b)));

/** A square of something else, sewn on where the first lot gave out: so far round, so high, so wide and so deep. */
const patch = (base: Lump, f: Frame, a: number, y: number, wide: number, high: number, skin: Skin, by = 0.007): Lump =>
  overlay(base, by, (x, h, z) => Math.max(off(angle(x, z), a) * Math.hypot(x, z) - wide, Math.abs(h - y + 0.02 * Math.sin(x * 40)) - high), skin, f, 0.4, 0.004);

/** Pockets, hanging out. He has been through them. */
const turnedOut = (f: Frame, skin: Skin): Trim =>
  drawn((into, worn, far) => {
    for (const m of [-1, 1]) {
      const p = worn.at(m * 0.75, f.hip - 0.02, 0.012);
      const n = worn.face(p);
      const at = (d: number, o: number, s = 0): P3 => [p[0] + n[0] * o + n[2] * s, p[1] - d, p[2] + n[2] * o - n[0] * s];
      pole(into, through([at(0, 0), at(0.045, 0.02, 0.004), at(0.1, 0.018, -0.006), at(0.135, 0.008, 0.006)]), (u) => 0.03 + 0.014 * Math.sin(u * Math.PI) - 0.012 * u, skin, m > 0 ? BONE.coatFL : BONE.coatFR, { sides: 7, steps: far ? 2 : 6 });
    }
  });

/** What a Mender has on their head: something to keep the pins in. */
const cushion = (h: Parameters<NonNullable<Look['dress']>>[2], skin: Skin): Lump[] => [
  on(pit(rough(egg(h.at(0, 0.95, -0.05), [h.s(0.56), h.s(0.2), h.s(0.56)]), (x, _y, z) => 0.012 * Math.cos(angle(x, z - h.f.stoop) * 8)), 0.006, 16, 3), skin, 0.02),
  on(ring(h.at(0, 0.83, -0.05), h.s(0.42), h.s(0.45), h.s(0.05)), wool('oatDark', 0.8), 0.01),
];
const pins = (h: { at: (x: number, y: number, z: number) => P3; s: (v: number) => number }, seed: number): Trim =>
  drawn((into, _w, far) => {
    for (let i = 0; i < (far ? 6 : 13); i++) {
      const a = i * 2.4 + seed;
      const r = 0.12 + 0.34 * hash(i * 3 + seed);
      const foot = h.at(Math.sin(a) * r, 1.06 - r * 0.22, Math.cos(a) * r - 0.05);
      const lean = 0.08 + 0.3 * hash(i * 5 + seed);
      const long = h.s(0.24 + 0.2 * hash(i * 7 + seed));
      const tip: P3 = [foot[0] + Math.sin(a) * lean * long, foot[1] + long, foot[2] + Math.cos(a) * lean * long];
      pole(into, through([foot, tip]), () => 0.0032, metal('ironWorn', 1.5), BONE.head, { sides: 4, steps: 1 });
      pole(into, through([tip, [tip[0], tip[1] + 0.012, tip[2]]]), (u) => 0.0085 * Math.sin(Math.PI * (0.15 + 0.7 * u)), i % 3 ? wool('oatPale', 1) : wool('rust', 1.3), BONE.head, { sides: 6, steps: 3 });
    }
  });
/** Reels of it, all the way across, and a pair of shears on the end. */
const reels = (f: Frame, m: 1 | -1): Trim =>
  drawn((into, worn, far) => {
    const line = through([worn.at(-m * 0.55, f.shoulder - 0.02, 0.012), worn.at(-m * 0.1, f.shoulder - 0.14, 0.012), worn.at(m * 0.35, f.shoulder - 0.27, 0.012), worn.at(m * 0.8, f.hip + 0.13, 0.014)]);
    strap(into, (a) => {
      const u = a / TAU;
      return u < 0.5 ? line(u * 2) : [line(2 - u * 2)[0] * 0.9, line(2 - u * 2)[1], -Math.abs(line(2 - u * 2)[2]) * 0.9];
    }, 0.038, 0.007, leather('bark', 0.9), BONE.chest, far ? 14 : 28);
    const silk = [wool('rust', 1.15), wool('moss', 1.1), wool('oatPale', 1.0), wool('slate', 1.3), wool('stubble', 1.0), wool('stone', 1.1)];
    for (let i = 0; i < 6; i++) {
      const p = line(0.08 + i * 0.16);
      const n = worn.face(p);
      const c: P3 = [p[0] + n[0] * 0.022, p[1], p[2] + n[2] * 0.022];
      pole(into, through([[c[0], c[1] - 0.026, c[2]], [c[0], c[1] + 0.026, c[2]]]), (u) => (u < 0.12 || u > 0.88 ? 0.021 : 0.018), silk[i] as Skin, BONE.chest, { sides: far ? 5 : 8, steps: far ? 2 : 6 });
    }
  });
/** What it is made of now is mostly what it was mended with. */
const darned = (coat: Lump, f: Frame, seed: number): Lump[] => {
  const bits = [wool('oat', 0.9), knitted('slate', 1.05), wool('moss', 0.95), felted('rust', 0.95), wool('stone', 0.95), knitted('stubbleDark', 1.1), wool('oatDark', 0.95)];
  return Array.from({ length: 11 }, (_, i) => patch(coat, f, -2.6 + i * 0.52 + 0.3 * span(seed + i, -1, 1), f.shoulder - 0.16 - (f.shoulder - 0.36) * hash(seed + i * 3 + 7) * 0.92, 0.055 + 0.04 * hash(seed + i * 5), 0.05 + 0.055 * hash(seed + i * 7), bits[(i * 3 + Math.floor(seed)) % bits.length] as Skin, 0.006 + 0.002 * (i % 3)));
};

export const HILL_LOOKS: Record<Exclude<HillKey, 'lark'>, Look> = {
  // Ounce, who sells pies to whoever is waiting, and has been told what is wrong with them.
  ounce: {
    frame: F(0.72, 1.17, 1.212, 1.488, 0.19, { hipWide: 0.1, arm: 0.53, stoop: 0.05 }),
    skin: 'skin',
    light: 1.04,
    flour: 0.35,
    hands: 1.12,
    face: { skin: 'skin', light: 1.1, width: 1.12, cheeks: 1.36, jaw: 1.16, chin: 1.12, nose: 1.0, noseWide: 1.35, noseDrop: 0.1, ears: 0.9, brow: 1.1, browColor: 'stone', browTilt: 0.12, blush: 1.15, age: 1.0, mouthWide: 1.2 },
    eyes: { size: 0.98, pupil: 0.95, iris: 'moss' },
    dress: (f, r, h) => {
      const gown = torso(f, { chest: [0.24, 0.214], waist: [0.252, 0.236], hem: [0.42, 0.392], to: 0.1, fold: 0.086, count: 11, belly: 0.04, skin: wool('moss', 0.92), seed: 301.4 });
      return {
        body: [
          ...legs(r, { cloth: wool('oat', 0.7), boot: leather('bark', 0.95), boots: 1.08, thick: 0.95, high: 0.16 }),
          gown,
          ...sleeves(r, wool('moss', 0.92), { top: 0.104, elbow: 0.094, cuff: 0.088, short: 0.16, fold: 0.018 }),
          ...bare(r, 'skin', 1.04, 1.14),
          shawl(gown, f, knitted('rust', 0.95), { front: 0.2, back: 0.22 }),
          apron(gown, f, wool('oatPale', 0.86), { to: 0.26, wide: 0.23, off: 0.034 }),
          // The last one that burnt. She put it to some use.
          patch(gown, f, 0.55, 0.5, 0.05, 0.055, wool('slate', 1.0), 0.04),
          rope(f.hip + 0.13, wool('oatPale', 0.8), { thick: 0.014, knot: -0.5, ends: [0.24, 0.18], bone: BONE.hips }),
          neck(f, flesh('skin', 1.02), 1.12),
        ],
        face: [
          // Tied under her chin, with a point at the back for the rain to run off.
          on(pit(without(blend([egg(h.at(0, 0.68, -0.07), [h.s(0.5), h.s(0.46), h.s(0.52)]), egg(h.at(0, 0.24, -0.12), [h.s(0.45), h.s(0.34), h.s(0.4)]), limb(h.at(0, 0.5, -0.45), h.at(0.04, 0.02, -0.72), h.s(0.2), h.s(0.05))], h.s(0.18)), egg(h.at(0, 0.38, 0.46), [h.s(0.35), h.s(0.43), h.s(0.5)]), 0.02), 0.007, 14, 6), wool('slate', 1.05), 0.016),
          on(limb(h.at(-0.3, 0.12, 0.2), h.at(0, -0.1, 0.3), h.s(0.09), h.s(0.07)), wool('slate', 1.0), 0.014, BONE.jaw),
          on(limb(h.at(0.3, 0.12, 0.2), h.at(0, -0.1, 0.3), h.s(0.09), h.s(0.07)), wool('slate', 1.0), 0.014, BONE.jaw),
          on(ball(h.at(0, -0.11, 0.33), h.s(0.095)), wool('slate', 1.1), 0.012, BONE.jaw),
          on(limb(h.at(0.02, -0.12, 0.34), h.at(0.2, -0.42, 0.36), h.s(0.07), h.s(0.055)), wool('slate', 1.12), 0.012, BONE.jaw),
          on(limb(h.at(-0.02, -0.12, 0.34), h.at(-0.13, -0.38, 0.38), h.s(0.07), h.s(0.05)), wool('slate', 1.08), 0.012, BONE.jaw),
          // And what gets out.
          on(limb(h.at(-0.12, 0.86, 0.34), h.at(0.2, 0.74, 0.42), h.s(0.06), h.s(0.04)), straws('stonePale', 0.9), 0.016),
        ],
      };
    },
  },

  // Grutch. This is all there ever was of him. It is mostly eyebrows.
  grutch: {
    frame: F(0.6, 1.045, 1.06, 1.425, 0.178, { hipWide: 0.096, arm: 0.57, stoop: 0.1 }),
    skin: 'skinTan',
    light: 1.04,
    hands: 1.3,
    face: { skin: 'skinTan', light: 1.1, width: 1.12, cheeks: 1.05, jaw: 1.34, chin: 1.3, nose: 1.7, noseWide: 1.65, noseDrop: 0.35, ears: 1.65, brow: 2.4, browColor: 'bark', browTilt: 0.7, blush: 1.0, age: 1.35, mouthWide: 1.35, lips: 1.1 },
    eyes: { size: 0.94, pupil: 0.86, iris: 'stubble' },
    dress: (f, r, h) => {
      const shirt = torso(f, { chest: [0.206, 0.186], waist: [0.232, 0.226], hem: [0.25, 0.232], to: 0.52, fold: 0.03, count: 7, belly: 0.06, skin: wool('oat', 0.72), seed: 311.7 });
      const coat = torso(f, { chest: [0.236, 0.21], waist: [0.262, 0.244], hem: [0.318, 0.29], to: 0.3, fold: 0.05, count: 8, belly: 0.035, skin: felted('slate', 0.98), seed: 312.2 });
      return {
        body: [
          ...legs(r, { cloth: wool('bark', 1.1), boot: leather('bark', 0.8), boots: 1.36, thick: 1.0, high: 0.24, wraps: wool('oatDark', 0.8) }),
          shirt,
          // Open down the front since the last button went. All the others are still there.
          { ...coat, d: without(coat.d, (x, y, z) => Math.max(Math.abs(x) - 0.055 - Math.max(0, f.shoulder - y) * 0.16, -z), 0.02) },
          ...sleeves(r, felted('slate', 0.98), { top: 0.094, elbow: 0.09, cuff: 0.1, fold: 0.018 }),
          patch(coat, f, 1.2, f.hip + 0.12, 0.05, 0.06, wool('stubbleDark', 1.05)),
          patch(coat, f, -2.4, f.hip - 0.06, 0.07, 0.05, wool('moss', 1.0)),
          wrap(f, knitted('rust', 1.0), { r: 0.13, thick: 0.042, up: 0.05, tilt: 0.16 }),
          belt(f.hip + 0.06, leather('bark', 1.1), { wide: 0.07, thick: 0.018, buckle: metal('ironWorn', 1.3) }),
          neck(f, flesh('skinTan', 1.0), 1.2),
          // What he takes: a bag of it, and a hole in the bag.
          drawn((into, worn, far) => {
            const p = worn.at(-1.0, f.hip - 0.05, 0.05);
            const hide = leather('timber', 0.8);
            pole(into, through([[p[0], p[1] + 0.09, p[2]], [p[0], p[1] + 0.03, p[2]], [p[0], p[1] - 0.07, p[2]], [p[0], p[1] - 0.11, p[2]]]), (u) => 0.022 + 0.056 * Math.sin(Math.min(1, u * 1.15) * 2.6), hide, BONE.coatFR, { sides: far ? 6 : 10, steps: far ? 4 : 9 });
            cord(into, (u) => [p[0] + 0.03 * Math.cos(u * TAU), p[1] + 0.065, p[2] + 0.03 * Math.sin(u * TAU)], 0.007, wool('oat', 0.8), BONE.coatFR, { turns: 6, steps: far ? 6 : 14, sides: 4 });
            for (const m of [-1, 1]) for (let i = 0; i < 3; i++) {
              const q = worn.at(m * (0.2 + i * 0.035), f.shoulder - 0.12 - i * 0.12, 0.026);
              coin(into, q, worn.face(q), 0.022, metal('ironWorn', 1.35), BONE.chest, far ? 6 : 10);
            }
          }),
        ],
        face: [
          // Whiskers, going out sideways.
          ...[1, -1].map((m) => on(pit(blend([egg(h.at(0.36 * m, 0.24, 0.08), [h.s(0.12), h.s(0.22), h.s(0.16)]), limb(h.at(0.38 * m, 0.2, 0.06), h.at(0.66 * m, 0.1, 0.0), h.s(0.13), h.s(0.03))], h.s(0.08)), 0.01, 40, m), straws('timber', 1.05), 0.016)),
          // A hat, for being looked up to in. There is a hole through it, and he has never said who.
          on(rough(drum(h.at(0, 0.87, -0.06), h.s(0.66), h.s(0.68), h.s(0.055), 0.01, [0.06, 0, 0.05]), (x, _y, z) => 0.012 * Math.sin(3 * angle(x, z - f.stoop) + 1)), felted('bark', 0.92), 0.014),
          on(without(pit(rough(drum(h.at(0.03, 1.29, -0.1), h.s(0.42), h.s(0.44), h.s(0.42), 0.02, [0.08, 0, 0.09]), (x, y, z) => 0.022 * noise3(x * 9, y * 7, z * 9) + 0.02 * Math.sin((y - f.crown) * 60)), 0.008, 14, 9), limb(h.at(-0.9, 1.42, 0.12), h.at(0.9, 1.33, -0.02), h.s(0.115), h.s(0.115)), 0.004), felted('bark', 0.8), 0.018),
          on(ring(h.at(0.005, 0.97, -0.07), h.s(0.43), h.s(0.45), h.s(0.055), [0.06, 0, 0.05]), wool('rust', 0.8), 0.008),
          ...under(h, hair(h, straws('timber', 0.95), { long: 0.12, flick: 0.2 }), 0.84),
        ],
      };
    },
  },

  // Nettle: ten, in her brother's boots. The lamb has got its own bottle.
  nettle: {
    frame: F(0.585, 0.935, 0.985, 1.242, 0.124, { hipWide: 0.066, arm: 0.42, stoop: 0.02 }),
    skin: 'skinDeep',
    light: 1.2,
    face: { skin: 'skinDeep', light: 1.26, width: 1.0, cheeks: 1.14, jaw: 0.9, chin: 0.9, nose: 0.62, noseWide: 1.15, noseDrop: -0.4, ears: 1.2, brow: 1.1, browColor: 'black', browTilt: 0.42, blush: 0.6, eye: 1.1, mouthWide: 1.15 },
    eyes: { size: 1.24, pupil: 1.02, iris: 'bark' },
    hands: 0.86,
    dress: (f, r, h) => {
      const jersey = torso(f, { chest: [0.15, 0.134], waist: [0.16, 0.142], hem: [0.178, 0.16], to: 0.44, fold: 0.026, count: 6, skin: knitted('stubble', 0.92), seed: 321.9 });
      return {
        body: [
          ...oddLegs(r, { cloth: wool('bark', 1.25), boot: leather('timber', 0.72), boots: 1.3, thick: 0.72, high: 0.2 }, { wraps: wool('oat', 0.85) }, {}),
          ...striped(jersey, f, knitted('slate', 1.0)),
          ...sleeves(r, knitted('stubble', 0.92), { top: 0.064, elbow: 0.06, cuff: 0.066, short: 0.5, fold: 0.012 }),
          ...bare(r, 'skinDeep', 1.2, 0.72),
          belt(f.hip + 0.05, straws('oatDark', 0.8), { wide: 0.03, thick: 0.012 }),
          wrap(f, knitted('rust', 1.05), { r: 0.092, thick: 0.03, up: 0.03, tilt: 0.2 }),
          neck(f, flesh('skinDeep', 1.2), 0.7),
          drawn((into, worn, far) => {
            // On a string, so that she can't put it down anywhere.
            const p = worn.at(0.95, f.hip - 0.02, 0.035);
            pole(into, through([[p[0], p[1] - 0.07, p[2]], [p[0], p[1] + 0.02, p[2]], [p[0], p[1] + 0.05, p[2]], [p[0], p[1] + 0.085, p[2]]]), (u) => (u < 0.55 ? 0.03 : u < 0.75 ? 0.018 : 0.013), { ...leather('oatPale', 0.95) }, BONE.hips, { sides: far ? 6 : 10, steps: far ? 4 : 10 });
            strap(into, (a) => {
              const u = a / TAU;
              return through([worn.at(0.95, f.hip + 0.06, 0.03), worn.at(0.2, f.shoulder - 0.12, 0.012), worn.at(-0.75, f.shoulder + 0.02, 0.012), worn.at(-2.4, f.shoulder - 0.1, 0.012), worn.at(2.2, f.hip + 0.12, 0.014), worn.at(0.95, f.hip + 0.06, 0.03)])(u);
            }, 0.018, 0.005, leather('bark', 1.1), BONE.chest, far ? 12 : 26);
          }),
        ],
        face: [
          // She did it herself, with the shears.
          ...hair(h, straws('black', 2.6), { long: 0.34, fringe: 0.2, flick: 0.26, wide: 1.02 }),
        ],
      };
    },
  },

  // Tup, who walks sheep to Low Carding and news back again, and has generally got there with fewer of both.
  tup: {
    frame: F(0.9, 1.44, 1.478, 1.758, 0.205, { hipWide: 0.095, arm: 0.62, stoop: 0.055 }),
    skin: 'skinTan',
    face: { skin: 'skinTan', light: 1.08, width: 0.98, cheeks: 0.95, jaw: 1.06, chin: 1.0, nose: 1.3, noseWide: 1.2, noseDrop: 0.25, ears: 1.35, brow: 1.3, browColor: 'stubbleDark', browTilt: -0.55, blush: 0.9, age: 0.85, mouthWide: 1.05 },
    eyes: { size: 0.98, pupil: 0.9, iris: 'slate' },
    mud: 1.2,
    dress: (f, r, h) => {
      const coat = torso(f, { chest: [0.228, 0.19], waist: [0.22, 0.186], hem: [0.33, 0.3], to: 0.34, fold: 0.062, count: 9, lap: 0.03, skin: wool('timber', 0.98), seed: 331.3 });
      const red = wool('madderBright', 0.9);
      const wrist = (s: 'L' | 'R', t: number): P3 => mix(r.joint[BONE[`fore${s}`]] as P3, r.joint[BONE[`hand${s}`]] as P3, t);
      return {
        body: [
          ...legs(r, { cloth: wool('slate', 0.95), boot: leather('bark', 0.86), boots: 1.18, thick: 1.0, high: 0.34 }),
          coat,
          ...sleeves(r, wool('timber', 0.98), { top: 0.096, elbow: 0.086, cuff: 0.092, fold: 0.018 }),
          // Bed.
          lump(pit(limb([0.2, f.shoulder + 0.02, -0.12], [-0.2, f.hip + 0.12, -0.2], 0.074, 0.07), 0.008, 18, 3), BONE.chest, felted('rust', 0.86), 0.012),
          lump(limb([0.12, f.shoulder - 0.05, 0.14], [-0.17, f.hip + 0.16, 0.13], 0.02, 0.02), BONE.chest, leather('bark', 0.9), 0.02),
          patch(coat, f, 0.9, f.hip - 0.2, 0.06, 0.07, wool('moss', 0.95)),
          turnedOut(f, wool('oatPale', 0.9)),
          rope(f.hip + 0.12, straws('oatDark', 0.8), { thick: 0.016, knot: 0.3, ends: [0.2, 0.14], knots: [0.5, 0.9], bone: BONE.hips }),
          wrap(f, wool('sage', 0.8), { r: 0.128, thick: 0.032, up: 0.055 }),
          neck(f, flesh('skinTan', 1.0), 1.05),
          tied(wrist('L', 0.98), 0.05, red, BONE.foreL, 0.6),
          tied(wrist('R', 0.97), 0.05, red, BONE.foreR, -0.8),
        ],
        face: [
          on(limb(h.at(-0.02, 0.265, 0.38), h.at(-0.3, 0.16, 0.3), h.s(0.07), h.s(0.03)), straws('stubbleDark', 1.0), 0.012),
          on(limb(h.at(0.02, 0.265, 0.38), h.at(0.3, 0.16, 0.3), h.s(0.07), h.s(0.03)), straws('stubbleDark', 1.0), 0.012),
          // As wide as a gate, and about as flat.
          on(rough(drum(h.at(0, 0.85, -0.04), h.s(1.02), h.s(0.98), h.s(0.055), 0.012, [0.05, 0, 0.03]), (x, _y, z) => 0.03 * Math.sin(2 * angle(x, z - f.stoop) + 0.7) * Math.min(1, Math.hypot(x, z - f.stoop) / 0.2)), felted('bark', 1.1), 0.014),
          on(pit(egg(h.at(0, 0.98, -0.06), [h.s(0.44), h.s(0.22), h.s(0.46)]), 0.012, 13, 2), felted('bark', 1.05), 0.024),
          on(ring(h.at(0, 0.92, -0.055), h.s(0.445), h.s(0.465), h.s(0.036), [0.05, 0, 0.03]), red, 0.006),
          ...under(h, hair(h, straws('stubbleDark', 0.95), { long: 0.2, tight: false, flick: 0.12 }), 0.82),
        ],
      };
    },
  },

  // Rushen, who draws the water.
  rushen: {
    frame: F(0.83, 1.31, 1.358, 1.632, 0.16, { hipWide: 0.088, arm: 0.575, stoop: 0.035 }),
    skin: 'skinPale',
    face: { skin: 'skinPale', light: 1.02, width: 0.94, cheeks: 0.92, jaw: 0.96, chin: 0.98, nose: 1.06, noseWide: 0.85, noseDrop: 0.2, ears: 1.1, brow: 0.9, browColor: 'stubble', browTilt: -0.42, blush: 1.1, age: 0.6 },
    eyes: { size: 1.06, pupil: 0.96, iris: 'indigoPale' },
    dress: (f, r, h) => {
      const gown = torso(f, { chest: [0.19, 0.162], waist: [0.172, 0.156], hem: [0.31, 0.288], to: 0.14, fold: 0.07, count: 9, skin: wool('rust', 0.82), seed: 341.1 });
      return {
        body: [
          ...legs(r, { cloth: wool('oat', 0.7), boot: timber('timberPale', 0.8), boots: 1.04, thick: 0.86, high: 0.1 }),
          gown,
          ...sleeves(r, wool('rust', 0.82), { top: 0.084, elbow: 0.076, cuff: 0.074, short: 0.12, fold: 0.014 }),
          ...bare(r, 'skinPale', 1.0, 0.94),
          apron(gown, f, wool('oatDark', 0.95), { to: 0.34, wide: 0.17, top: f.shoulder - 0.1 }),
          rope(f.hip + 0.14, wool('oatDark', 0.8), { thick: 0.013, knot: 2.7, ends: [0.26, 0.2], bone: BONE.hips }),
          wrap(f, wool('stone', 0.9), { r: 0.1, thick: 0.022, up: 0.03 }),
          neck(f, flesh('skinPale', 0.98), 0.86),
          patch(gown, f, -0.9, 0.42, 0.05, 0.06, wool('slate', 1.0)),
        ],
        face: [
          ...hair(h, straws('raffiaDark', 1.0), { long: 0.5, fringe: 0.35, tight: true }),
          // Up out of the bucket.
          on(pit(egg(h.at(0.02, 1.04, -0.22), [h.s(0.24), h.s(0.2), h.s(0.24)]), 0.012, 26, 4), straws('raffiaDark', 1.1), 0.02),
          on(ring(h.at(0, 0.78, -0.06), h.s(0.425), h.s(0.46), h.s(0.05), [0.22, 0, 0]), wool('slate', 1.0), 0.008),
          on(limb(h.at(-0.36, 0.5, 0.22), h.at(-0.42, 0.12, 0.2), h.s(0.05), h.s(0.02)), straws('raffiaDark', 1.1), 0.014),
        ],
      };
    },
  },

  // Colley makes hurdles, and is generally wearing some of one.
  colley: {
    frame: F(0.8, 1.31, 1.352, 1.63, 0.206, { hipWide: 0.096, arm: 0.6, stoop: 0.075 }),
    skin: 'skin',
    hands: 1.16,
    face: { skin: 'skin', light: 1.06, width: 1.06, cheeks: 1.05, jaw: 1.1, chin: 1.0, nose: 1.15, noseWide: 1.45, noseDrop: 0.05, ears: 1.4, brow: 1.5, browColor: 'stone', browTilt: -0.28, blush: 1.05, age: 1.0 },
    eyes: { size: 0.96, pupil: 0.95, iris: 'bark' },
    dress: (f, r, h) => {
      const shirt = torso(f, { chest: [0.23, 0.196], waist: [0.232, 0.21], hem: [0.25, 0.226], to: 0.56, fold: 0.03, count: 7, belly: 0.03, skin: wool('oat', 0.8), seed: 351.8 });
      const withy = (n: number): Trim =>
        drawn((into, _w, far) => {
          for (let i = 0; i < n; i++) {
            const m = i % 2 ? 1 : -1;
            const a = h.at(0.4 * m, 0.5 + 0.05 * i, 0.1);
            const b = h.at((0.5 + 0.1 * i) * m, 1.1 + 0.12 * i, -0.5 - 0.1 * i);
            pole(into, through([a, mix(a, b, 0.5).map((v, k) => v + (k === 1 ? 0.03 : 0)) as unknown as P3, b]), (u) => 0.0065 * (1 - 0.6 * u), timber('moss', 0.95), BONE.head, { sides: 5, steps: far ? 2 : 6 });
          }
        });
      return {
        body: [
          ...legs(r, { cloth: wool('slate', 0.9), boot: leather('bark', 0.9), boots: 1.16, thick: 1.04, high: 0.26 }),
          shirt,
          ...sleeves(r, wool('oat', 0.8), { top: 0.1, elbow: 0.09, cuff: 0.086, short: 0.24, fold: 0.018 }),
          ...bare(r, 'skin', 1.0, 1.16),
          overlay(shirt, 0.02, within((_x, y) => f.hip + 0.0 - y, (x, y, z) => (z > 0 ? 0.075 + (f.shoulder - y) * 0.1 - Math.abs(x) : -1), (x, y) => Math.abs(x) - 0.19 - Math.max(0, f.shoulder - 0.08 - y)), felted('moss', 0.8), f, 0.4),
          apron(shirt, f, leather('timber', 0.72), { to: 0.42, wide: 0.24, off: 0.034 }),
          belt(f.hip + 0.12, leather('bark', 0.95), { wide: 0.05, thick: 0.014, buckle: metal('ironWorn', 1.1) }),
          neck(f, flesh('skin', 1.0), 1.15),
          withy(3),
        ],
        face: [
          // Two halves of a beard. The gate goes in between.
          ...[1, -1].map((m) => on(pit(blend([egg(h.at(0.17 * m, 0.04, 0.24), [h.s(0.17), h.s(0.18), h.s(0.15)]), limb(h.at(0.18 * m, 0.0, 0.25), h.at(0.3 * m, -0.38, 0.32), h.s(0.13), h.s(0.03))], h.s(0.07)), 0.009, 34, m), straws('stonePale', 0.86), 0.012, BONE.jaw)),
          on(limb(h.at(-0.02, 0.265, 0.385), h.at(-0.26, 0.13, 0.3), h.s(0.06), h.s(0.045)), straws('stonePale', 0.92), 0.012),
          on(limb(h.at(0.02, 0.265, 0.385), h.at(0.26, 0.13, 0.3), h.s(0.06), h.s(0.045)), straws('stonePale', 0.92), 0.012),
          // Woven it himself. It keeps some of the rain off some of him.
          on(rough(drum(h.at(0, 0.88, -0.05), h.s(0.72), h.s(0.7), h.s(0.05), 0.01, [0.04, 0, -0.06]), (x, _y, z) => 0.007 * Math.sin(angle(x, z - f.stoop) * 22) * Math.sin(Math.hypot(x, z - f.stoop) * 120)), straws('raffiaDark', 0.86), 0.012),
          on(rough(drum(h.at(0, 1.03, -0.06), h.s(0.42), h.s(0.42), h.s(0.16), 0.02, [0.04, 0, -0.06]), (x, y, z) => 0.007 * Math.sin(angle(x, z - f.stoop) * 18) * Math.sin(y * 190)), straws('raffiaDark', 0.8), 0.016),
          ...under(h, hair(h, straws('stonePale', 0.8), { long: 0.3, tight: true }), 0.82),
        ],
      };
    },
  },

  // Bede. He used to count them in at night, and nobody has told the rest of him that he has stopped.
  bede: {
    frame: F(0.79, 1.25, 1.282, 1.548, 0.152, { hipWide: 0.082, arm: 0.565, stoop: 0.115 }),
    skin: 'skinPale',
    face: { skin: 'skinPale', light: 1.0, width: 0.95, cheeks: 0.86, jaw: 0.92, chin: 1.0, nose: 1.25, noseWide: 1.15, noseDrop: 0.45, ears: 1.8, brow: 1.8, browColor: 'linen', browTilt: -0.7, blush: 0.9, age: 1.5 },
    eyes: { size: 0.96, pupil: 0.85, iris: 'indigoPale' },
    mud: 0.3,
    dress: (f, r, h) => {
      const shift = torso(f, { chest: [0.186, 0.16], waist: [0.196, 0.178], hem: [0.292, 0.272], to: 0.24, fold: 0.062, count: 9, skin: wool('oat', 0.86), seed: 361.6 });
      const slate = wool('slate', 1.1);
      return {
        body: [
          // No shoes. He would only have to find them again.
          ...legs(r, { cloth: flesh('skinPale', 0.96), boot: flesh('skinPale', 1.0), boots: 0.8, thick: 0.56, high: 0.04 }),
          ...striped(shift, f, wool('slate', 0.9)),
          ...sleeves(r, wool('oat', 0.86), { top: 0.08, elbow: 0.078, cuff: 0.088, short: 0.82, fold: 0.016 }),
          wrap(f, knitted('stubble', 0.9), { r: 0.108, thick: 0.03, up: 0.05, tilt: 0.2 }),
          neck(f, flesh('skinPale', 0.96), 0.8),
          ...locks(
            [
              [h.at(-0.15, 0.13, 0.22), [-0.06, f.chin - 0.06, f.stoop + 0.1], [-0.07, f.chin - 0.24, f.stoop + 0.11]],
              [h.at(0.15, 0.13, 0.22), [0.06, f.chin - 0.06, f.stoop + 0.1], [0.05, f.chin - 0.27, f.stoop + 0.11]],
              [h.at(0, 0.08, 0.28), [0, f.chin - 0.07, f.stoop + 0.125], [0.005, f.chin - 0.35, f.stoop + 0.115]],
            ],
            0.05,
            0.016,
            straws('linen', 0.95),
            [BONE.jaw, BONE.jaw],
            lies(f, 0.3),
          ),
        ],
        face: [
          on(limb(h.at(-0.02, 0.27, 0.39), h.at(-0.27, 0.08, 0.31), h.s(0.062), h.s(0.03)), straws('linen', 0.98), 0.012),
          on(limb(h.at(0.02, 0.27, 0.39), h.at(0.27, 0.08, 0.31), h.s(0.062), h.s(0.03)), straws('linen', 0.98), 0.012),
          // It was a stocking. It is asleep as well.
          on(ring(h.at(0, 0.76, -0.04), h.s(0.44), h.s(0.47), h.s(0.075), [0.08, 0, 0.08]), wool('oat', 0.9), 0.01),
          on(pit(egg(h.at(0.02, 0.9, -0.07), [h.s(0.42), h.s(0.25), h.s(0.44)]), 0.01, 16, 3), slate, 0.02),
          on(pit(blend([limb(h.at(0.06, 1.06, -0.1), h.at(0.42, 0.98, -0.2), h.s(0.24), h.s(0.16)), limb(h.at(0.42, 0.98, -0.2), h.at(0.56, 0.45, -0.22), h.s(0.16), h.s(0.1)), limb(h.at(0.56, 0.45, -0.22), h.at(0.54, 0.05, -0.16), h.s(0.1), h.s(0.06))], h.s(0.08)), 0.01, 18, 5), slate, 0.02),
          ...under(h, hair(h, straws('linen', 0.9), { long: 0.12, flick: 0.14 }), 0.76),
        ],
      };
    },
  },

  // Hask and Ivy. They walk the edge of it, and say what was there.
  hask: {
    frame: F(0.93, 1.46, 1.508, 1.79, 0.166, { hipWide: 0.086, arm: 0.64, stoop: 0.085 }),
    skin: 'skinDeep',
    light: 1.16,
    face: { skin: 'skinDeep', light: 1.24, width: 0.88, cheeks: 0.82, jaw: 1.0, chin: 1.2, nose: 1.2, noseWide: 0.95, noseDrop: 0.15, ears: 1.25, brow: 1.2, browColor: 'stonePale', browTilt: -0.4, blush: 0.4, age: 1.0 },
    eyes: { size: 1.0, pupil: 0.92, iris: 'bark' },
    dress: (f, r, h) => {
      const coat = torso(f, { chest: [0.19, 0.16], waist: [0.186, 0.164], hem: [0.29, 0.262], to: 0.2, fold: 0.056, count: 8, skin: wool('oatDark', 0.92), seed: 371.2 });
      return {
        body: [
          ...legs(r, { cloth: wool('bark', 1.05), boot: leather('bark', 0.9), boots: 1.12, thick: 0.86, high: 0.3, wraps: wool('oat', 0.8) }),
          coat,
          ...darned(coat, f, 3),
          ...sleeves(r, [wool('oatDark', 0.92), knitted('slate', 1.0)], { top: 0.084, elbow: 0.076, cuff: 0.08, fold: 0.016 }),
          wrap(f, knitted('stubbleDark', 1.05), { r: 0.112, thick: 0.034, up: 0.05 }),
          neck(f, flesh('skinDeep', 1.14), 0.94),
          reels(f, 1),
          pins(h, 4),
        ],
        face: [...cushion(h, wool('rust', 0.92)), ...under(h, hair(h, straws('stonePale', 0.9), { long: 0.28, tight: true }), 0.8)],
      };
    },
  },
  ivy: {
    frame: F(0.735, 1.165, 1.208, 1.48, 0.182, { hipWide: 0.1, arm: 0.53, stoop: 0.045 }),
    skin: 'skin',
    face: { skin: 'skin', light: 1.08, width: 1.08, cheeks: 1.2, jaw: 1.04, chin: 0.92, nose: 0.78, noseWide: 1.2, noseDrop: -0.1, ears: 1.0, brow: 0.9, browColor: 'stone', browTilt: -0.3, blush: 1.0, age: 0.9 },
    eyes: { size: 1.02, pupil: 0.98, iris: 'slate' },
    dress: (f, r, h) => {
      const coat = torso(f, { chest: [0.226, 0.202], waist: [0.23, 0.212], hem: [0.36, 0.334], to: 0.22, fold: 0.07, count: 9, belly: 0.02, skin: wool('oat', 0.76), seed: 381.7 });
      return {
        body: [
          ...legs(r, { cloth: wool('slate', 0.9), boot: leather('timber', 0.8), boots: 1.08, thick: 0.98, high: 0.24 }),
          coat,
          ...darned(coat, f, 17),
          ...sleeves(r, [knitted('moss', 1.0), wool('oat', 0.76)], { top: 0.096, elbow: 0.086, cuff: 0.086, fold: 0.016 }),
          wrap(f, knitted('rust', 0.95), { r: 0.13, thick: 0.034, up: 0.045 }),
          neck(f, flesh('skin', 1.0), 1.05),
          reels(f, -1),
          pins(h, 9),
        ],
        face: [...cushion(h, wool('rust', 0.86)), ...under(h, hair(h, straws('stone', 0.95), { long: 0.2, flick: 0.12 }), 0.8)],
      };
    },
  },

  // Old Yarrow has the fire on the drove road, and has been told a great many things beside it.
  yarrow: {
    frame: F(0.78, 1.225, 1.262, 1.535, 0.186, { hipWide: 0.092, arm: 0.57, stoop: 0.12 }),
    skin: 'skinTan',
    face: { skin: 'skinTan', light: 1.06, width: 1.02, cheeks: 1.0, jaw: 1.02, chin: 1.1, nose: 1.4, noseWide: 1.4, noseDrop: 0.35, ears: 1.5, brow: 1.7, browColor: 'stonePale', browTilt: -0.5, blush: 1.1, age: 1.35 },
    eyes: { size: 0.95, pupil: 0.9, iris: 'moss' },
    dress: (f, r, h) => {
      const smock = torso(f, { chest: [0.22, 0.19], waist: [0.226, 0.204], hem: [0.31, 0.286], to: 0.36, fold: 0.056, count: 9, belly: 0.025, skin: wool('oat', 0.76), seed: 391.5 });
      const red = wool('madderBright', 0.9);
      const wrist = (s: 'L' | 'R', t: number): P3 => mix(r.joint[BONE[`fore${s}`]] as P3, r.joint[BONE[`hand${s}`]] as P3, t);
      // One end over his shoulder, and the other end is where the dog is.
      const plaid = overlay(smock, 0.036, (x, y, z) => Math.abs(y - (f.hip + 0.2) - x * 1.35 * (z > 0 ? 1 : 0.8)) - 0.13, wool('moss', 0.86), f, 0.34);
      return {
        body: [
          ...legs(r, { cloth: wool('bark', 1.1), boot: leather('bark', 0.92), boots: 1.14, thick: 0.98, high: 0.22, wraps: wool('oatDark', 0.8) }),
          smock,
          plaid,
          { ...plaid, d: both(plaid.d, (_x, y) => Math.abs((((y * 9) % 1) + 1) % 1 - 0.5) - 0.1), skin: wool('stubble', 0.95) },
          ...sleeves(r, wool('oat', 0.76), { top: 0.094, elbow: 0.088, cuff: 0.09, fold: 0.018 }),
          turnedOut(f, wool('oatPale', 0.9)),
          neck(f, flesh('skinTan', 0.98), 1.05),
          tied(wrist('L', 0.98), 0.047, red, BONE.foreL, 0.6),
          tied(wrist('L', 0.86), 0.049, red, BONE.foreL, -0.7),
          tied(wrist('R', 0.96), 0.047, red, BONE.foreR, -0.8),
          drawn((into, _w, far) => {
            // It has gone out. It went out in the spring.
            const bone = BONE.jaw;
            const a = h.at(0.12, 0.17, 0.36);
            const b = h.at(0.2, 0.06, 0.62);
            pole(into, through([a, mix(a, b, 0.5), b]), () => 0.007, timber('timberPale', 0.9), bone, { sides: 5, steps: far ? 1 : 4 });
            pole(into, through([[b[0], b[1] - 0.012, b[2]], [b[0], b[1] + 0.05, b[2] + 0.006]]), (u) => 0.018 + 0.006 * u, timber('bark', 0.9), bone, { sides: far ? 5 : 8, steps: 3 });
          }),
        ],
        face: [
          on(pit(blend([egg(h.at(0, 0.02, 0.22), [h.s(0.26), h.s(0.16), h.s(0.18)]), egg(h.at(0, 0.16, 0.12), [h.s(0.36), h.s(0.12), h.s(0.22)])], h.s(0.08)), 0.01, 36, 3), straws('stonePale', 0.86), 0.012, BONE.jaw),
          on(rough(drum(h.at(0, 0.84, -0.03), h.s(0.92), h.s(0.88), h.s(0.055), 0.012, [0.1, 0, -0.08]), (x, _y, z) => 0.05 * Math.sin(2 * angle(x, z - f.stoop) - 0.9) * Math.min(1, Math.hypot(x, z - f.stoop) / 0.22)), felted('timber', 0.8), 0.014),
          on(pit(blend([egg(h.at(0, 1.0, -0.06), [h.s(0.42), h.s(0.24), h.s(0.44)]), egg(h.at(-0.14, 1.14, -0.1), [h.s(0.24), h.s(0.13), h.s(0.28)])], h.s(0.1)), 0.012, 13, 8), felted('timber', 0.74), 0.022),
          on(ring(h.at(0, 0.91, -0.045), h.s(0.43), h.s(0.45), h.s(0.036), [0.1, 0, -0.08]), red, 0.006),
          ...under(h, hair(h, straws('stonePale', 0.82), { long: 0.2, flick: 0.14 }), 0.82),
        ],
      };
    },
  },

  // Fell has got a cart. It used to be a smaller cart.
  fell: {
    frame: F(0.85, 1.41, 1.45, 1.775, 0.25, { hipWide: 0.118, arm: 0.64, stoop: 0.03 }),
    skin: 'skin',
    light: 1.04,
    hands: 1.3,
    face: { skin: 'skin', light: 1.08, width: 1.16, cheeks: 1.4, jaw: 1.3, chin: 1.1, nose: 1.2, noseWide: 1.5, noseDrop: -0.1, ears: 1.3, brow: 1.35, browColor: 'ginger', browTilt: -0.45, blush: 1.2, mouthWide: 1.35, age: 0.6 },
    eyes: { size: 0.96, pupil: 1.0, iris: 'moss' },
    dress: (f, r, h) => {
      const coat = torso(f, { chest: [0.31, 0.262], waist: [0.346, 0.342], hem: [0.4, 0.38], to: 0.42, fold: 0.05, count: 9, belly: 0.1, lap: 0.02, skin: wool('slate', 0.92), seed: 401.9 });
      return {
        body: [
          ...legs(r, { cloth: wool('oatDark', 0.9), boot: leather('bark', 0.86), boots: 1.46, thick: 1.2, high: 0.36 }),
          coat,
          ...sleeves(r, wool('slate', 0.92), { top: 0.126, elbow: 0.112, cuff: 0.126, fold: 0.022 }),
          belt(f.hip + 0.05, leather('timber', 0.9), { wide: 0.085, thick: 0.02, buckle: metal('ironWorn', 1.35) }),
          wrap(f, knitted('rust', 0.95), { r: 0.17, thick: 0.05, up: 0.06 }),
          neck(f, flesh('skin', 1.0), 1.4),
          // Each of them a bit bigger than the last.
          drawn((into, worn, far) => {
            for (let i = 0; i < 6; i++) {
              const p = worn.at(0.06, f.hip + 0.13 + i * 0.075 + i * i * 0.004, 0.012);
              coin(into, p, worn.face(p), 0.013 + 0.0072 * i, timber('raffia', 0.86), i > 2 ? BONE.chest : BONE.spine, far ? 6 : 12);
            }
          }),
        ],
        face: [
          on(pit(blend([egg(h.at(0, 0.06, 0.2), [h.s(0.36), h.s(0.2), h.s(0.22)]), egg(h.at(0, -0.12, 0.24), [h.s(0.3), h.s(0.2), h.s(0.2)]), egg(h.at(0.3, 0.2, 0.08), [h.s(0.12), h.s(0.22), h.s(0.18)]), egg(h.at(-0.3, 0.2, 0.08), [h.s(0.12), h.s(0.22), h.s(0.18)])], h.s(0.1)), 0.011, 36, 3), straws('ginger', 0.8), 0.012, BONE.jaw),
          on(limb(h.at(-0.02, 0.27, 0.4), h.at(-0.3, 0.18, 0.32), h.s(0.075), h.s(0.05)), straws('ginger', 0.86), 0.012),
          on(limb(h.at(0.02, 0.27, 0.4), h.at(0.3, 0.18, 0.32), h.s(0.075), h.s(0.05)), straws('ginger', 0.86), 0.012),
          // One hat was not enough hat.
          on(pit(rough(drum(h.at(0, 0.98, -0.07), h.s(0.5), h.s(0.52), h.s(0.18), 0.03, [0.06, 0, 0]), (x, y, z) => 0.02 * noise3(x * 8, y * 8, z * 8)), 0.01, 14, 6), felted('stubbleDark', 0.9), 0.02),
          on(pit(egg(h.at(0, 1.2, -0.09), [h.s(0.62), h.s(0.16), h.s(0.64)]), 0.014, 12, 6), felted('stubbleDark', 0.96), 0.03),
          ...under(h, hair(h, straws('ginger', 0.74), { long: 0.2, tight: true }), 0.82),
        ],
      };
    },
  },

  // Dagget buys wool for Tenter. He has never been shown any that he liked.
  dag: {
    frame: F(0.93, 1.46, 1.51, 1.785, 0.15, { hipWide: 0.08, arm: 0.635, stoop: 0.075 }),
    skin: 'skinPale',
    face: { skin: 'skinPale', light: 0.98, width: 0.86, cheeks: 0.76, jaw: 0.9, chin: 1.12, nose: 1.35, noseWide: 0.7, noseDrop: 0.55, ears: 1.05, brow: 1.0, browColor: 'black', browTilt: 0.6, blush: 0.4, age: 0.9, mouthWide: 0.86 },
    eyes: { size: 0.94, pupil: 0.8, iris: 'stubble' },
    dress: (f, r, h) => {
      const coat = torso(f, { chest: [0.176, 0.15], waist: [0.164, 0.146], hem: [0.262, 0.24], to: 0.16, fold: 0.046, count: 9, lap: -0.03, skin: wool('black', 3.2), seed: 411.4 });
      const fur: Skin = { ...felted('timber', 0.8), scale: 7 };
      return {
        body: [
          ...legs(r, { cloth: wool('black', 3), boot: leather('black', 2.4), boots: 0.98, thick: 0.8, high: 0.3 }),
          coat,
          ...sleeves(r, wool('black', 3.2), { top: 0.076, elbow: 0.068, cuff: 0.076, fold: 0.012 }, fur),
          lump(pit(ring([0, f.shoulder + 0.045, 0.02], 0.128, 0.122, 0.052, [0.14, 0, 0]), 0.016, 30, 5), BONE.chest, fur, 0.014),
          overlay(coat, 0.02, within((_x, y) => 0.2 - y, (_x, y) => y - 0.26), fur, f, 0.4),
          belt(f.hip + 0.13, leather('stubbleDark', 0.7), { wide: 0.032, thick: 0.01, buckle: metal('ironWorn', 1.3) }),
          neck(f, flesh('skinPale', 0.94), 0.84),
          buttons([[0.02, f.shoulder - 0.12], [0.02, f.shoulder - 0.19], [0.02, f.shoulder - 0.26], [0.02, f.shoulder - 0.33]], 0.011, metal('iron', 1.5)),
          drawn((into, worn, far) => {
            // For weighing it. One side is heavier than the other before he starts.
            const p = worn.at(0.85, f.hip + 0.12, 0.04);
            const iron = metal('ironWorn', 1.25);
            pole(into, through([[p[0], p[1], p[2]], [p[0], p[1] - 0.1, p[2] + 0.02]]), () => 0.004, iron, BONE.coatFL, { sides: 4, steps: 1 });
            const c: P3 = [p[0], p[1] - 0.1, p[2] + 0.02];
            pole(into, through([[c[0], c[1] + 0.02, c[2] - 0.085], [c[0], c[1], c[2]], [c[0], c[1] - 0.02, c[2] + 0.085]]), () => 0.005, iron, BONE.coatFL, { sides: 4, steps: 2 });
            for (const m of [-1, 1]) {
              const e: P3 = [c[0], c[1] - 0.02 * m, c[2] + 0.085 * m];
              for (const q of [-1, 1]) pole(into, through([e, [e[0] + 0.026 * q, e[1] - 0.09, e[2]]]), () => 0.0022, iron, BONE.coatFL, { sides: 3, steps: 1 });
              pole(into, through([[e[0], e[1] - 0.088, e[2]], [e[0], e[1] - 0.102, e[2]]]), (u) => 0.034 * (1 - u * 0.5), iron, BONE.coatFL, { sides: far ? 6 : 10, steps: 2 });
            }
            // It hangs off him, here and there.
            for (let i = 0; i < 7; i++) {
              const q = worn.at(-2.4 + i * 0.8, 0.2, 0.004);
              pole(into, through([q, [q[0] + 0.006, q[1] - 0.06, q[2]], [q[0] - 0.004, q[1] - 0.12 - 0.04 * hash(i), q[2] + 0.004]]), (u) => 0.0042 * (1 - 0.6 * u), wool('black', 3), i % 2 ? BONE.coatBL : BONE.coatBR, { sides: 4, steps: far ? 1 : 4 });
            }
          }),
        ],
        face: [
          // Buttoned down over both ears, so that he can say he hasn't heard.
          on(without(pit(blend([egg(h.at(0, 0.72, -0.07), [h.s(0.47), h.s(0.4), h.s(0.5)]), egg(h.at(0.34, 0.3, -0.02), [h.s(0.13), h.s(0.24), h.s(0.17)]), egg(h.at(-0.34, 0.3, -0.02), [h.s(0.13), h.s(0.24), h.s(0.17)])], h.s(0.12)), 0.006, 15, 4), egg(h.at(0, 0.36, 0.48), [h.s(0.34), h.s(0.44), h.s(0.46)]), 0.014), felted('black', 3), 0.014),
          on(pit(ring(h.at(0, 0.82, -0.05), h.s(0.46), h.s(0.49), h.s(0.075), [0.16, 0, 0]), 0.014, 30, 6), fur, 0.012),
        ],
      };
    },
  },

  // Mab and her geese. One of them can't walk, she says. It can.
  mab: {
    frame: F(0.71, 1.14, 1.186, 1.46, 0.166, { hipWide: 0.092, arm: 0.52, stoop: 0.03 }),
    skin: 'skinRuddy',
    light: 1.05,
    face: { skin: 'skinRuddy', light: 1.08, width: 1.06, cheeks: 1.3, jaw: 1.0, chin: 0.9, nose: 0.72, noseWide: 1.1, noseDrop: -0.35, ears: 0.9, brow: 0.8, browColor: 'raffiaDark', browTilt: -0.5, blush: 0.7, mouthWide: 1.25 },
    eyes: { size: 1.08, pupil: 1.08, iris: 'moss' },
    dress: (f, r, h) => {
      const gown = torso(f, { chest: [0.212, 0.19], waist: [0.206, 0.19], hem: [0.37, 0.346], to: 0.13, fold: 0.078, count: 10, skin: wool('sage', 0.92), seed: 421.3 });
      const gilt = wool('gold', 1.0);
      const white = felted('linen', 1.02);
      return {
        body: [
          ...legs(r, { cloth: wool('oat', 0.75), boot: leather('timber', 0.8), boots: 1.0, thick: 0.9, high: 0.16 }),
          gown,
          ...sleeves(r, wool('sage', 0.92), { top: 0.092, elbow: 0.08, cuff: 0.07, short: 0.8, fold: 0.016 }, gilt),
          apron(gown, f, wool('oatPale', 0.88), { to: 0.32, wide: 0.18 }),
          shawl(gown, f, knitted('stubble', 0.92), { front: 0.14, back: 0.2 }),
          hemmed(0.19, gilt, 0.01),
          rope(f.hip + 0.13, gilt, { thick: 0.012, knot: -0.7, ends: [0.28, 0.2], bone: BONE.hips }),
          neck(f, flesh('skinRuddy', 1.0), 0.95),
          // Under one arm, taking an interest.
          lump(rough(blend([egg([0.25, f.hip + 0.17, 0.04], [0.105, 0.11, 0.19]), egg([0.26, f.hip + 0.19, -0.16], [0.06, 0.055, 0.12], [0.3, 0, 0])], 0.05), (x, y, z) => 0.006 * noise3(x * 30, y * 20, z * 30)), BONE.spine, white, 0.01),
          lump(limb([0.25, f.hip + 0.21, 0.17], [0.235, f.hip + 0.39, 0.265], 0.046, 0.03), BONE.spine, white, 0.02),
          lump(limb([0.235, f.hip + 0.39, 0.265], [0.225, f.hip + 0.44, 0.3], 0.03, 0.036), BONE.spine, white, 0.014),
          lump(limb([0.223, f.hip + 0.436, 0.325], [0.216, f.hip + 0.415, 0.4], 0.021, 0.012), BONE.spine, leather('ginger', 1.05), 0.004),
          drawn((into, _w, far) => {
            for (const m of [-1, 1]) coin(into, [0.225 + 0.033 * m, f.hip + 0.452, 0.312], [m, 0.1, 0.2], 0.0075, leather('black', 1), BONE.spine, 6);
            for (let i = 0; i < (far ? 3 : 7); i++) feather(into, through([[0.3, f.hip + 0.2 - i * 0.018, 0.1 - i * 0.03], [0.345, f.hip + 0.17 - i * 0.02, -0.02 - i * 0.03], [0.33, f.hip + 0.14 - i * 0.018, -0.13 - i * 0.03]]), (u) => 0.026 * Math.sin(Math.PI * (0.12 + 0.8 * u)), [1, 0.3, 0], felted('linen', 0.9 + 0.05 * (i % 2)), BONE.spine, 0.2);
          }),
        ],
        face: [
          on(rough(drum(h.at(0, 0.84, -0.06), h.s(0.74), h.s(0.74), h.s(0.045), 0.01, [-0.12, 0, 0.04]), (x, _y, z) => 0.006 * Math.sin(angle(x, z - f.stoop) * 24)), straws('raffia', 0.86), 0.012),
          on(egg(h.at(0, 0.97, -0.09), [h.s(0.43), h.s(0.24), h.s(0.45)]), straws('raffia', 0.8), 0.016),
          on(ring(h.at(0, 0.9, -0.08), h.s(0.435), h.s(0.455), h.s(0.04), [-0.12, 0, 0.04]), gilt, 0.006),
          ...[-0.28, 0.02, 0.3].map((x, i) => on(ball(h.at(x, 0.96, 0.36 - Math.abs(x) * 0.3), h.s(0.075)), felted(i === 1 ? 'oatPale' : 'stubble', 1.05), 0.008)),
          ...under(h, hair(h, straws('raffiaDark', 0.95), { long: 0.22, fringe: 0.4, flick: 0.16 }), 0.82),
        ],
      };
    },
  },

  // Quill, who sells songs, and has made most of them out of two others.
  quill: {
    frame: F(0.87, 1.385, 1.432, 1.708, 0.168, { hipWide: 0.086, arm: 0.605, stoop: 0.035 }),
    skin: 'skinTan',
    face: { skin: 'skinTan', light: 1.12, width: 0.94, cheeks: 0.98, jaw: 0.94, chin: 1.08, nose: 1.1, noseWide: 0.9, noseDrop: -0.15, ears: 1.2, brow: 1.1, browColor: 'black', browTilt: -0.35, blush: 0.8, mouthWide: 1.3 },
    eyes: { size: 1.06, pupil: 1.0, iris: 'moss' },
    dress: (f, r, h) => {
      const coat = torso(f, { chest: [0.196, 0.166], waist: [0.18, 0.158], hem: [0.274, 0.252], to: 0.46, fold: 0.05, count: 8, skin: wool('rust', 0.95), seed: 431.6 });
      const [a, b] = [wool('rust', 0.95), wool('moss', 1.0)];
      return {
        body: [
          ...oddLegs(r, { cloth: wool('oat', 0.85), boot: leather('bark', 0.95), boots: 1.04, thick: 0.86, high: 0.34 }, {}, { cloth: wool('slate', 1.05), boot: leather('timber', 0.85), high: 0.2 }),
          coat,
          // The other half of somebody else's.
          overlay(coat, 0.005, (x, y) => x + 0.012 * Math.sin(y * 40), b, f, 0.36, 0.004),
          ...sleeves(r, [a, b], { top: 0.086, elbow: 0.076, cuff: 0.086, fold: 0.014 }),
          belt(f.hip + 0.13, leather('bark', 1.0), { wide: 0.036, thick: 0.012, slope: 0.12, buckle: metal('ironWorn', 1.2) }),
          belt(f.hip + 0.09, leather('timber', 0.95), { wide: 0.03, thick: 0.016, slope: -0.14 }),
          wrap(f, knitted('stubble', 0.95), { r: 0.114, thick: 0.028, up: 0.006 }),
          // Under his chin, so that everybody gets the words.
          wrap(f, wool('slate', 1.1), { r: 0.117, thick: 0.024, up: 0.034, tilt: 0.12 }),
          neck(f, flesh('skinTan', 1.02), 0.9),
          drawn((into, worn, far) => {
            // A penny each. They have been pinned on in the order he wrote them.
            for (let i = 0; i < 8; i++) {
              const at = worn.at(-0.75 + (i % 4) * 0.48, f.hip + 0.02 - 0.12 * Math.floor(i / 4), 0.012);
              const n = worn.face(at);
              const lean = 0.2 * Math.sin(i * 2.3);
              const s: P3 = [n[2], 0, -n[0]];
              const bone = at[0] > 0 ? BONE.coatFL : BONE.coatFR;
              const p = (x: number, y: number, o: number): P3 => [at[0] + s[0] * (x + lean * 0.3 * y) + n[0] * o, at[1] + y, at[2] + s[2] * (x + lean * 0.3 * y) + n[2] * o];
              board(into, p(0, 0.066, 0.004), p(0, -0.062, 0.02), s, 0.082, 0.005, leather('linen', 0.98 - 0.06 * (i % 3)), { bone, steps: far ? 1 : 3, seed: i });
              if (far) continue;
              // A picture of somebody at the top, and under it what they did.
              const ink = { ...leather('black', 1.2), rough: 0.9 };
              pole(into, through([p(-0.004, 0.012, 0.016), p(0, 0.03, 0.0145), p(0.003, 0.048, 0.013)]), (u) => 0.0085 - 0.004 * u, ink, bone, { sides: 5, steps: 3 });
              for (const m of [-1, 1]) board(into, p(m * 0.005, 0.034, 0.0135), p(m * 0.022, 0.05 - 0.012 * (i % 2), 0.0125), [0, 1, 0], 0.005, 0.002, ink, { bone, steps: 1 });
              for (let k = 0; k < 4; k++) board(into, p(-0.03, -0.006 - k * 0.0125, 0.0165 + k * 0.0014), p(0.03 - 0.014 * ((i + k) % 3), -0.006 - k * 0.0125, 0.0165 + k * 0.0014), [0, 1, 0], 0.0042, 0.002, ink, { bone, steps: 1 });
            }
          }),
        ],
        face: [
          on(rough(drum(h.at(0, 0.84, -0.05), h.s(0.7), h.s(0.66), h.s(0.05), 0.01, [0.03, 0, 0.1]), (x, _y, z) => 0.022 * Math.sin(2 * angle(x, z - f.stoop))), felted('moss', 0.76), 0.012),
          on(pit(egg(h.at(0, 0.98, -0.07), [h.s(0.41), h.s(0.2), h.s(0.43)]), 0.01, 15, 2), felted('moss', 0.72), 0.018),
          // And the other one.
          on(rough(drum(h.at(0.03, 1.11, -0.08), h.s(0.58), h.s(0.56), h.s(0.04), 0.01, [-0.05, 0, -0.12]), (x, _y, z) => 0.016 * Math.sin(3 * angle(x, z - f.stoop))), felted('rust', 0.72), 0.01),
          on(pit(egg(h.at(0.02, 1.22, -0.09), [h.s(0.34), h.s(0.18), h.s(0.36)]), 0.01, 15, 7), felted('rust', 0.68), 0.016),
          ...under(h, hair(h, straws('black', 2.4), { long: 0.1, fringe: 0.3, flick: 0.2 }), 0.82),
          on(limb(h.at(-0.02, 0.26, 0.375), h.at(-0.24, 0.3, 0.32), h.s(0.032), h.s(0.014)), straws('black', 2.2), 0.008),
          on(limb(h.at(0.02, 0.26, 0.375), h.at(0.24, 0.3, 0.32), h.s(0.032), h.s(0.014)), straws('black', 2.2), 0.008),
        ],
      };
    },
  },

  // Tethera, on the gate. Everything that goes through it is one more or one fewer.
  tether: {
    frame: F(0.745, 1.21, 1.25, 1.522, 0.204, { hipWide: 0.102, arm: 0.545, stoop: 0.05 }),
    skin: 'skinTan',
    hands: 1.12,
    face: { skin: 'skinTan', light: 1.08, width: 1.1, cheeks: 1.12, jaw: 1.28, chin: 1.14, nose: 0.95, noseWide: 1.5, noseDrop: 0.1, ears: 1.15, brow: 1.5, browColor: 'bark', browTilt: 0.2, blush: 0.9, age: 1.1, mouthWide: 1.1 },
    eyes: { size: 0.96, pupil: 0.9, iris: 'bark' },
    dress: (f, r, h) => {
      const coat = torso(f, { chest: [0.25, 0.218], waist: [0.25, 0.23], hem: [0.356, 0.334], to: 0.26, fold: 0.066, count: 9, belly: 0.03, skin: wool('stubbleDark', 0.9), seed: 441.2 });
      return {
        body: [
          ...legs(r, { cloth: wool('oat', 0.7), boot: leather('bark', 0.86), boots: 1.16, thick: 1.0, high: 0.26 }),
          coat,
          ...sleeves(r, wool('stubbleDark', 0.9), { top: 0.106, elbow: 0.096, cuff: 0.096, fold: 0.018 }),
          wrap(f, wool('moss', 0.85), { r: 0.142, thick: 0.036, up: 0.05 }),
          belt(f.hip + 0.12, leather('bark', 0.92), { wide: 0.056, thick: 0.015, buckle: metal('ironWorn', 1.2) }),
          neck(f, flesh('skinTan', 1.0), 1.2),
          drawn((into, worn, far) => {
            // Twenty of them, on a string, from one shoulder to the other hip. One of them is missing.
            const line = through([worn.at(0.75, f.shoulder - 0.0, 0.016), worn.at(0.32, f.shoulder - 0.13, 0.018), worn.at(-0.25, f.shoulder - 0.25, 0.018), worn.at(-0.85, f.hip + 0.13, 0.02)]);
            pole(into, line, () => 0.005, straws('oatDark', 0.8), BONE.chest, { sides: 4, steps: far ? 4 : 12 });
            for (let i = 0; i < 20; i++) {
              if (i === 13) continue;
              const u = 0.03 + i * 0.049;
              const [p, q] = [line(u - 0.018), line(u + 0.018)];
              pole(into, through([p, q]), (v) => 0.0175 * Math.sin(Math.PI * (0.12 + 0.76 * v)) ** 0.6, i % 5 === 4 ? timber('rust', 1.1) : timber('raffia', 0.86), BONE.chest, { sides: far ? 5 : 8, steps: far ? 2 : 4 });
            }
            // And cords with knots in, one for each gate she has been on.
            for (let i = 0; i < 6; i++) {
              const p = worn.at(-0.5 + i * 0.2, f.hip + 0.1, 0.03);
              const long = 0.24 + 0.1 * hash(i + 3);
              pole(into, through([p, [p[0] * 1.06, p[1] - long * 0.5, p[2] + 0.02], [p[0] * 1.08, p[1] - long, p[2] + 0.024]]), () => 0.0062, i % 2 ? wool('oat', 0.9) : wool('rust', 0.95), i > 2 ? BONE.coatFL : BONE.coatFR, { sides: 5, steps: far ? 2 : 5 });
              for (let j = 0; j < 4; j++) {
                const y = p[1] - long * (0.28 + j * 0.2);
                pole(into, through([[p[0] * 1.06, y + 0.012, p[2] + 0.018], [p[0] * 1.06, y - 0.012, p[2] + 0.019]]), (v) => 0.0135 * Math.sin(Math.PI * (0.1 + 0.8 * v)), i % 2 ? wool('oat', 0.95) : wool('rust', 1.0), i > 2 ? BONE.coatFL : BONE.coatFR, { sides: 5, steps: 3 });
              }
            }
          }),
        ],
        face: [
          on(pit(rough(drum(h.at(0, 0.9, -0.06), h.s(0.48), h.s(0.5), h.s(0.15), 0.03, [0.06, 0, 0]), (x, y, z) => 0.016 * noise3(x * 8, y * 8, z * 8)), 0.01, 14, 3), knitted('slate', 0.95), 0.018),
          on(egg(h.at(0, 1.06, -0.07), [h.s(0.45), h.s(0.13), h.s(0.47)]), knitted('slate', 1.0), 0.02),
          ...under(h, hair(h, straws('bark', 1.2), { long: 0.3, tight: true }), 0.82),
          on(limb(h.at(-0.38, 0.46, 0.12), h.at(-0.42, 0.62, -0.2), h.s(0.03), h.s(0.028)), rock('linen', 1.1), 0.004),
        ],
      };
    },
  },

  // Flint and Hale, who are of the Plain. That is what it looks like, so that is what it is.
  flint: {
    frame: F(0.83, 1.31, 1.358, 1.632, 0.162, { hipWide: 0.088, arm: 0.575, stoop: 0.015 }),
    skin: 'skinTan',
    face: { skin: 'skinTan', light: 1.06, width: 0.96, cheeks: 0.94, jaw: 1.04, chin: 1.02, nose: 0.98, noseWide: 1.0, ears: 1.05, brow: 1.0, browColor: 'stone', browTilt: 0, blush: 0.5, age: 0.8, mouthWide: 0.95 },
    eyes: { size: 1.02, pupil: 0.95, iris: 'slate' },
    mud: 0.4,
    dress: (f, r, h) => {
      const gown = torso(f, { chest: [0.186, 0.162], waist: [0.178, 0.16], hem: [0.262, 0.244], to: 0.13, fold: 0.03, count: 6, skin: wool('stone', 0.9), seed: 451.5 });
      return {
        body: [
          ...legs(r, { cloth: wool('stone', 0.8), boot: leather('stoneDark', 1.5), boots: 1.02, thick: 0.86, high: 0.16 }),
          gown,
          ...sleeves(r, wool('stone', 0.9), { top: 0.084, elbow: 0.076, cuff: 0.07, fold: 0.01 }),
          overlay(gown, 0.03, within((_x, y) => f.shoulder - 0.17 - y, (x) => Math.abs(x) - 0.4), wool('stonePale', 0.86), f, 0.2),
          neck(f, flesh('skinTan', 1.0), 0.9),
        ],
        face: [
          // The same hat. They were bought the same day.
          on(drum(h.at(0, 0.85, -0.05), h.s(0.76), h.s(0.76), h.s(0.042), 0.01, [0.05, 0, 0]), felted('stone', 0.76), 0.012),
          on(drum(h.at(0, 0.97, -0.06), h.s(0.4), h.s(0.42), h.s(0.15), 0.02, [0.05, 0, 0]), felted('stone', 0.72), 0.016),
          ...under(h, hair(h, straws('stone', 1.1), { long: 0.34, tight: true }), 0.82),
          on(pit(ball(h.at(0, 0.36, -0.52), h.s(0.18)), 0.007, 30, 4), straws('stone', 1.02), 0.012),
        ],
      };
    },
  },
  hale: {
    frame: F(0.89, 1.41, 1.458, 1.738, 0.192, { hipWide: 0.092, arm: 0.61, stoop: 0.015 }),
    skin: 'skinDeep',
    light: 1.18,
    face: { skin: 'skinDeep', light: 1.24, width: 1.0, cheeks: 0.98, jaw: 1.1, chin: 1.04, nose: 1.05, noseWide: 1.25, ears: 1.1, brow: 1.1, browColor: 'black', browTilt: 0, blush: 0.4, age: 0.7, mouthWide: 0.98 },
    eyes: { size: 1.02, pupil: 0.96, iris: 'bark' },
    mud: 0.4,
    dress: (f, r, h) => {
      const coat = torso(f, { chest: [0.214, 0.18], waist: [0.208, 0.18], hem: [0.27, 0.246], to: 0.3, fold: 0.028, count: 6, lap: 0.0, skin: wool('stone', 0.84), seed: 461.3 });
      return {
        body: [
          ...legs(r, { cloth: wool('stoneDark', 1.4), boot: leather('stoneDark', 1.4), boots: 1.08, thick: 0.96, high: 0.18 }),
          coat,
          ...sleeves(r, wool('stone', 0.84), { top: 0.094, elbow: 0.084, cuff: 0.08, fold: 0.01 }),
          wrap(f, wool('stonePale', 0.9), { r: 0.118, thick: 0.022, up: 0.03, tilt: 0.06 }),
          neck(f, flesh('skinDeep', 1.16), 1.04),
        ],
        face: [
          on(drum(h.at(0, 0.85, -0.05), h.s(0.8), h.s(0.8), h.s(0.045), 0.01, [0.03, 0, 0]), felted('stone', 0.72), 0.012),
          on(drum(h.at(0, 0.98, -0.06), h.s(0.41), h.s(0.43), h.s(0.16), 0.02, [0.03, 0, 0]), felted('stone', 0.68), 0.016),
          ...under(h, hair(h, straws('black', 2.2), { long: 0.3, tight: true }), 0.82),
          on(pit(egg(h.at(0, 0.06, 0.2), [h.s(0.32), h.s(0.12), h.s(0.18)]), 0.006, 36, 3), straws('black', 2.2), 0.012, BONE.jaw),
        ],
      };
    },
  },

  // Docket has the gate at Tenter. He has written down everybody who ever came in at it, and has never had to look up.
  docket: {
    frame: F(0.7, 1.13, 1.172, 1.45, 0.206, { hipWide: 0.108, arm: 0.52, stoop: 0.05 }),
    skin: 'skinPale',
    hands: 0.92,
    face: { skin: 'skinPale', light: 1.0, width: 1.12, cheeks: 1.26, jaw: 1.14, chin: 0.84, nose: 0.62, noseWide: 1.15, noseDrop: -0.35, ears: 1.25, brow: 0.8, browColor: 'ginger', browTilt: 0.2, blush: 0.6 },
    eyes: { size: 0.9, pupil: 0.84, iris: 'moss' },
    dress: (f, r, h) => {
      const shirt = torso(f, { chest: [0.236, 0.206], waist: [0.262, 0.244], hem: [0.272, 0.254], to: 0.5, fold: 0.03, count: 9, belly: 0.05, skin: wool('oatPale', 0.86), seed: 451.3 });
      const rust = wool('rust', 0.92);
      const ink = wool('indigoDeep', 1.1);
      const wrist = (s: 'L' | 'R', t: number): P3 => mix(r.joint[BONE[`fore${s}`]] as P3, r.joint[BONE[`hand${s}`]] as P3, t);
      return {
        body: [
          ...legs(r, { cloth: wool('stoneDark', 0.9), boot: leather('bark', 1.0), boots: 0.98, thick: 1.02, high: 0.12 }),
          shirt,
          overlay(shirt, 0.02, (x, y, z) => Math.max(f.hip - 0.08 - y + 0.05 * Math.max(0, z) * 4, y - f.shoulder - 0.02, z > 0 ? 0.012 + 0.34 * Math.max(0, y - f.shoulder + 0.13) - Math.abs(x) : -1), rust, f, 0.4),
          ...sleeves(r, wool('oatPale', 0.86), { top: 0.088, elbow: 0.074, cuff: 0.064, fold: 0.013 }),
          // Over the cuffs, to save them.
          ...(['L', 'R'] as const).map((s) => lump(rough(limb(wrist(s, 0.16), wrist(s, 0.92), 0.114, 0.094), (_x, y) => 0.005 * Math.sin(y * 90)), BONE[`fore${s}`], ink, 0.01)),
          wrap(f, felted('linen', 0.94), { r: 0.112, thick: 0.02, up: 0.03 }),
          neck(f, flesh('skinPale', 0.98), 1.1),
          buttons(Array.from({ length: 6 }, (_, i) => [0.0, f.shoulder - 0.17 - i * 0.062] as const), 0.0125, timber('bark', 1.2)),
          drawn((into, worn, far) => {
            // On a string, so that nobody can walk off with it.
            const p = worn.at(0.62, f.hip + 0.06, 0.02);
            pole(into, through([worn.at(0.05, f.hip + 0.13, 0.022), worn.at(0.32, f.hip + 0.05, 0.026), p]), () => 0.0044, wool('oat', 0.9), BONE.hips, { sides: 4, steps: far ? 4 : 9 });
            pole(into, through([[p[0], p[1] + 0.02, p[2]], [p[0] + 0.004, p[1] - 0.04, p[2] + 0.006]]), (u) => (u < 0.55 ? 0.012 : u > 0.99 ? 0.012 : 0.026), timber('timberPale', 0.9), BONE.hips, { sides: far ? 5 : 9, steps: far ? 4 : 9 });
          }),
          drawn((into, worn, far) => {
            // One for names, and one for everything else.
            for (const m of [-1, 1] as const) {
              const [p, q] = [h.at(m * 0.5, 0.6, 0.34), h.at(m * 0.53, 0.66, -0.36)];
              pole(into, through([p, q]), (u) => (u < 0.01 ? 0.0024 : 0.0074), m > 0 ? timber('madder', 0.9) : timber('timberPale', 1.0), BONE.head, { sides: 6, steps: far ? 2 : 8 });
            }
            // Round his neck, with a cork in.
            const y = f.shoulder - 0.27;
            const w = worn.at(0.06, y, 0.036);
            for (const m of [-1, 1]) pole(into, through([worn.at(0.5 * m, f.shoulder - 0.03, 0.012), worn.at(0.3 * m, f.shoulder - 0.14, 0.014), [w[0], y + 0.036, w[2] - 0.004]]), () => 0.0044, wool('oat', 0.85), BONE.chest, { sides: 4, steps: far ? 3 : 8 });
            pole(into, through([[w[0], y - 0.034, w[2]], [w[0], y + 0.034, w[2] - 0.004]]), (u) => (u < 0.01 ? 0.024 : u < 0.62 ? 0.032 : 0.016), leather('indigo', 1.1), BONE.chest, { sides: far ? 6 : 11, steps: far ? 3 : 8 });
            pole(into, through([[w[0], y + 0.03, w[2] - 0.004], [w[0], y + 0.052, w[2] - 0.004]]), () => 0.013, timber('timberPale', 1.0), BONE.chest, { sides: far ? 5 : 8, steps: 2 });
          }),
        ],
        face: [
          // It keeps the glare off. There is no glare. It is generally raining.
          on(ring(h.at(0, 0.75, -0.03), h.s(0.435), h.s(0.465), h.s(0.036), [-0.16, 0, 0]), leather('bark', 1.2), 0.008),
          on(both(drum(h.at(0, 0.8, 0.1), h.s(0.5), h.s(0.74), h.s(0.05), 0.012, [-0.12, 0, 0]), without((_x, _y, z) => h.at(0, 0, 0.16)[2] - z, egg(h.at(0, 0.66, -0.05), [h.s(0.43), h.s(0.5), h.s(0.46)]), 0.004)), leather('moss', 1.15), 0.01),
          // What there is of it is over his ears.
          ...[-1, 1].map((m) => on(pit(blend([egg(h.at(m * 0.43, 0.47, -0.08), [h.s(0.12), h.s(0.17), h.s(0.22)]), ball(h.at(m * 0.5, 0.4, -0.22), h.s(0.1))], h.s(0.05)), 0.008, 38, 3 + m), straws('ginger', 0.9), 0.012)),
          on(pit(egg(h.at(0, 0.34, -0.42), [h.s(0.3), h.s(0.14), h.s(0.11)]), 0.007, 38, 5), straws('ginger', 0.85), 0.014),
        ],
      };
    },
  },

  // Mistress Tack is from Fullerfall. What she sews on stays on, and she has come down here to see about a hem.
  tack: {
    frame: F(0.73, 1.16, 1.204, 1.478, 0.2, { hipWide: 0.108, arm: 0.545, stoop: 0.05 }),
    skin: 'skinDeep',
    hands: 1.12,
    face: { skin: 'skinDeep', light: 1.12, width: 1.1, cheeks: 1.16, jaw: 1.16, chin: 1.06, nose: 0.98, noseWide: 1.5, noseDrop: 0.05, ears: 1.05, brow: 1.1, browColor: 'stonePale', browTilt: -0.1, blush: 0.4, age: 1.0 },
    eyes: { size: 1.0, pupil: 0.96, iris: 'bark' },
    dress: (f, r, h) => {
      const smock = torso(f, { chest: [0.244, 0.214], waist: [0.25, 0.23], hem: [0.35, 0.33], to: 0.3, fold: 0.06, count: 9, belly: 0.03, skin: wool('oat', 0.86), seed: 461.9 });
      const cord_ = leather('bark', 0.95);
      const reel = [wool('oatPale', 1.05), wool('slate', 1.2), wool('rust', 1.1), wool('moss', 1.05), wool('stone', 1.1), wool('oatPale', 1.0), wool('bark', 1.5)];
      return {
        body: [
          ...legs(r, { cloth: wool('moss', 0.72), boot: leather('timber', 0.86), boots: 1.12, thick: 1.0, high: 0.2 }),
          smock,
          ...bare(r, 'skinDeep', 1.08, 1.14),
          ...sleeves(r, wool('oat', 0.86), { top: 0.104, elbow: 0.1, cuff: 0.094, short: 0.34, fold: 0.018 }),
          apron(smock, f, felted('slate', 0.86), { to: 0.36, top: f.shoulder - 0.12, wide: 0.19, off: 0.03 }),
          patch(smock, f, 0.0, f.hip - 0.06, 0.15, 0.085, felted('slate', 1.02), 0.045),
          belt(f.hip + 0.13, cord_, { wide: 0.032, thick: 0.012, buckle: metal('ironWorn', 1.2) }),
          neck(f, flesh('skinDeep', 1.05), 1.15),
          drawn((into, worn, far) => {
            // Standing up in the pocket like eggs.
            for (let i = 0; i < 7; i++) {
              const p = worn.at(-0.5 + i * 0.167, f.hip + 0.026, 0.054);
              const y = p[1] + 0.008 * hash(i);
              pole(into, through([[p[0], y - 0.03, p[2]], [p[0], y + 0.036, p[2] + 0.004]]), () => 0.0178, reel[i] as Skin, BONE.hips, { sides: far ? 6 : 10, steps: far ? 1 : 5 });
              pole(into, through([[p[0], y + 0.03, p[2] + 0.004], [p[0], y + 0.043, p[2] + 0.004]]), (u) => (u < 0.01 ? 0.014 : u > 0.99 ? 0.006 : 0.0235), timber('timberPale', 1.0), BONE.hips, { sides: far ? 6 : 10, steps: far ? 3 : 4 });
            }
            // The shears, down one side, and they are for coats a good deal bigger than any of these.
            const s = worn.at(1.5, f.hip + 0.12, 0.03);
            for (const m of [-1, 1]) {
              pole(into, through([[s[0], s[1], s[2] + 0.012 * m], [s[0] + 0.012, s[1] - 0.17, s[2] + 0.024 * m], [s[0] + 0.01, s[1] - 0.36, s[2] + 0.002 * m]]), (u) => 0.013 * (1 - 0.72 * u), metal('ironWorn', 1.25), BONE.hips, { sides: far ? 4 : 7, steps: far ? 4 : 9 });
              pole(into, (u) => [s[0] + 0.004, s[1] + 0.045 + Math.cos(u * TAU) * 0.04, s[2] + 0.036 * m + Math.sin(u * TAU) * 0.03], () => 0.0085, metal('ironWorn', 1.1), BONE.hips, { sides: 5, steps: far ? 8 : 16 });
            }
          }),
          drawn((into, _w, far) => {
            // Up on her forehead. She can never find them.
            for (const m of [-1, 1] as const) {
              const c = h.at(m * 0.175, 0.86, 0.49);
              pole(into, (u) => [c[0] + Math.sin(u * TAU) * 0.033, c[1] + Math.cos(u * TAU) * 0.027, c[2] - Math.cos(u * TAU) * 0.014 - Math.abs(Math.sin(u * TAU)) * 0.006 * m * m], () => 0.0052, metal('ironWorn', 1.3), BONE.head, { sides: 6, steps: far ? 8 : 18 });
            }
          }),
        ],
        face: [
          // Short, so that it doesn't get in anything.
          ...hair(h, straws('stonePale', 0.82), { long: 0.04, tight: true, wide: 0.97 }),
          on(ring(h.at(0, 0.83, -0.02), h.s(0.44), h.s(0.47), h.s(0.03), [-0.2, 0, 0]), leather('bark', 1.0), 0.006),
        ],
      };
    },
  },

  // Enid.
  enid: {
    frame: F(0.655, 1.055, 1.096, 1.362, 0.166, { hipWide: 0.1, arm: 0.49, stoop: 0.12 }),
    skin: 'skinPale',
    light: 1.04,
    hands: 1.2,
    face: { skin: 'skinPale', light: 1.02, width: 1.02, cheeks: 1.02, jaw: 0.92, chin: 0.96, nose: 0.96, noseWide: 1.2, noseDrop: 0.1, ears: 1.15, brow: 0.7, browColor: 'stonePale', browTilt: -0.5, blush: 0.95, age: 1.4, lined: false },
    eyes: { size: 1.0, pupil: 1.02, iris: 'slate' },
    dress: (f, r, h) => {
      const gown = torso(f, { chest: [0.2, 0.18], waist: [0.208, 0.196], hem: [0.32, 0.302], to: 0.12, fold: 0.062, count: 11, belly: 0.024, skin: wool('oat', 0.92), seed: 471.1 });
      const wool_ = knitted('slate', 1.0);
      return {
        body: [
          ...legs(r, { cloth: wool('oat', 0.8), boot: felted('rust', 0.86), boots: 1.14, thick: 0.48, high: 0.1 }),
          gown,
          // Her good cardigan. It has been good for thirty years.
          overlay(gown, 0.022, (x, y, z) => Math.max(f.hip + 0.035 - y, y - f.shoulder - 0.02, z > 0 ? 0.03 + 0.12 * Math.max(0, f.shoulder - 0.1 - y) - Math.abs(x) : -1), wool_, f, 0.4),
          ...sleeves(r, wool_, { top: 0.088, elbow: 0.084, cuff: 0.074, fold: 0.014 }, knitted('slate', 0.82)),
          patch(gown, f, 0.72, f.hip + 0.1, 0.05, 0.05, knitted('slate', 0.86), 0.034),
          wrap(f, knitted('oatDark', 1.0), { r: 0.118, thick: 0.03, up: 0.02 }),
          neck(f, flesh('skinPale', 1.0), 0.92),
          buttons([[0.14, f.shoulder - 0.13], [0.165, f.shoulder - 0.195], [0.19, f.shoulder - 0.26], [0.215, f.shoulder - 0.325]], 0.0115, timber('timberPale', 1.0)),
          drawn((into, worn, far) => {
            // It used to go round her head twice. There's not the weight in it now.
            const [p, q, s] = [worn.at(0.62, f.shoulder - 0.06, 0.022), worn.at(0.44, f.shoulder - 0.18, 0.026), worn.at(0.4, f.shoulder - 0.32, 0.026)];
            const line = through([h.at(0.3, 0.3, -0.34), h.at(0.46, 0.02, -0.06), p, q, s]);
            cord(into, line, 0.021, straws('linen', 0.98), BONE.chest, { turns: 9, strands: 3, steps: far ? 14 : 40, sides: far ? 4 : 6 });
            const e = line(1);
            pole(into, through([[e[0], e[1] + 0.012, e[2]], [e[0], e[1] - 0.012, e[2]]]), () => 0.0165, wool('madder', 0.9), BONE.chest, { sides: 7, steps: 2 });
            for (let i = 0; i < (far ? 2 : 6); i++) pole(into, through([[e[0], e[1] - 0.008, e[2]], [e[0] + 0.012 * Math.sin(i * 2.1), e[1] - 0.06 - 0.02 * hash(i), e[2] + 0.01 * Math.cos(i * 2.1)]]), (u) => 0.0062 * (1 - 0.75 * u), straws('linen', 1.0), BONE.chest, { sides: 4, steps: 2 });
            // And what has got out of it.
            for (let i = 0; i < (far ? 3 : 9); i++) {
              const m = i % 2 ? 1 : -1;
              const k = hash(i * 5 + 2);
              pole(into, through([h.at(m * (0.28 + 0.1 * k), 0.92, 0.06 - 0.3 * k), h.at(m * (0.46 + 0.05 * k), 0.66, 0.14 - 0.3 * k), h.at(m * (0.5 + 0.12 * k), 0.36 + 0.2 * k, 0.16 - 0.3 * k)]), (u) => 0.003 * (1 - 0.6 * u), straws('linen', 1.0), BONE.head, { sides: 4, steps: 5 });
            }
          }),
        ],
        face: [
          on(rough(without(egg(h.at(0, 0.62, -0.08), [h.s(0.42), h.s(0.43), h.s(0.45)]), egg(h.at(0, 0.36, 0.42), [h.s(0.4), h.s(0.46), h.s(0.38)]), 0.02), (x, y, z) => -0.0036 * Math.abs(Math.sin(Math.atan2(x, y - 1.24) * 9 + z * 8))), straws('linen', 0.95), 0.01),
        ],
      };
    },
  },
};

export function hillFigure(key: HillKey): Figure {
  if (key === 'lark') return heroFigure('after');
  return { ...figureOf(HILL_LOOKS[key], 90 + Object.keys(HILL_LOOKS).indexOf(key)), keen: 0.84 };
}
