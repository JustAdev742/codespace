// What people have in their hands. Each is held at nought with its business end up, and faces the way they
// are facing. Small enough to be drawn, and most of them are only out for a moment.

import { noise3 } from '../render/noise.ts';
import type { Skinned } from './mesh.ts';
import type { P3, Skin } from './shape.ts';
import { felted, flesh, glass, leather, metal, straws, timber, toned, wool } from './skins.ts';
import { coin, cord, pole, through, type Line } from './sweep.ts';
import { tool } from './tools.ts';
import { sheet } from './house.ts';

export type Held =
  | 'crook' | 'mothnet' | 'mothjar' | 'mug' | 'oar' | 'horn' | 'tankard' | 'spoon' | 'candle' | 'pin' | 'hammer' | 'scroll' | 'stick'
  | 'loaf' | 'bucket' | 'bowl' | 'letter' | 'carrot' | 'cup' | 'baby' | 'knitting' | 'rope'
  | 'pie' | 'needle' | 'ledger' | 'ballad' | 'withy' | 'bodkin' | 'scissors';

type Thin = (into: Skinned, plain: boolean) => void;
const TAU = Math.PI * 2;
const B = 0;
const PEWTER: Skin = { ...metal('stonePale', 0.62), layer: 'brush', scale: 2.2, rough: 0.42 };

/** Something turned on a wheel or a lathe: from here to there, so thick at each height. */
const turned = (into: Skinned, at: P3, high: number, r: (u: number) => number, skin: Skin, plain: boolean, o: { sides?: number; steps?: number; along?: P3; seed?: number; open?: number } = {}): void => {
  const a = o.along ?? [0, 1, 0];
  pole(into, (u) => [at[0] + a[0] * high * u, at[1] + a[1] * high * u, at[2] + a[2] * high * u], r, skin, B, { sides: plain ? 6 : (o.sides ?? 12), steps: plain ? 4 : (o.steps ?? 9), plain, seed: o.seed ?? 1, open: o.open });
};
/** A handle to put fingers through. */
const loop = (c: P3, a: P3, b: P3, u0: number, u1: number): Line => (u) => {
  const t = (u0 + (u1 - u0) * u) * TAU;
  return [c[0] + a[0] * Math.cos(t) + b[0] * Math.sin(t), c[1] + a[1] * Math.cos(t) + b[1] * Math.sin(t), c[2] + a[2] * Math.cos(t) + b[2] * Math.sin(t)];
};

const smoothly = (u: number): number => {
  const k = Math.min(1, Math.max(0, u));
  return k * k * (3 - 2 * k);
};

const CREAM = leather('oatPale', 0.95);

const MAKE: Record<Held, Thin> = {
  crook: (into, plain) => tool(into, 'crook', 3.1, plain ? 2 : 0),

  // For moths. It has never caught one.
  mothnet: (into, plain) => {
    pole(into, through([[0, -0.3, 0], [0.004, 0.2, 0.002], [-0.003, 0.7, 0]]), (u) => 0.0125 - 0.003 * u, timber('timberPale', 1), B, { sides: plain ? 4 : 7, steps: plain ? 2 : 8, plain });
    const r = 0.15;
    const c: P3 = [0, 0.7 + r, 0];
    cord(into, loop(c, [r, 0, 0], [0, r, 0], 0, 1), plain ? 0.012 : 0.008, timber('bark', 1.2), B, { turns: 0, strands: 1, steps: plain ? 10 : 24, sides: 5 });
    if (plain) return;
    // Gauze: ribs of it, blowing out behind.
    for (let i = 0; i < 11; i++) {
      const a = (i / 11) * TAU;
      cord(into, (u) => {
        const k = r * (1 - u * u * 0.96);
        return [Math.cos(a) * k + 0.03 * u * Math.sin(i), c[1] + Math.sin(a) * k - 0.05 * u, -0.34 * u];
      }, 0.0036, wool('linen', 1.05), B, { turns: 0, strands: 1, steps: 8, sides: 3 });
    }
    for (let j = 1; j < 7; j++) {
      const u = j / 7;
      const k = r * (1 - u * u * 0.96);
      cord(into, loop([0, c[1] - 0.05 * u, -0.34 * u], [k, 0, 0], [0, k, 0], 0, 1), 0.0032, wool('linen', 1.0), B, { turns: 0, strands: 1, steps: 14, sides: 3 });
    }
  },

  // Three of them, going round and round, and a cloth over the top with a string on.
  mothjar: (into, plain) => {
    turned(into, [0, -0.075, 0], 0.17, (u) => 0.066 * (u < 0.06 ? 0.86 : u < 0.76 ? 1 : 0.8), { ...glass('goldPale', 1.05) }, plain);
    turned(into, [0, 0.088, 0], 0.028, (u) => 0.058 - 0.012 * u, wool('oatPale', 0.95), plain, { steps: 3 });
    if (!plain) {
      cord(into, loop([0, 0.088, 0], [0.057, 0, 0], [0, 0, 0.057], 0, 1), 0.005, wool('madder', 1), B, { turns: 10, steps: 18, sides: 4 });
      for (let i = 0; i < 3; i++) {
        const a = i * 2.1 + 0.4;
        const p: P3 = [Math.sin(a) * 0.068, -0.02 + i * 0.03, Math.cos(a) * 0.068];
        for (const m of [-1, 1]) coin(into, [p[0] + Math.cos(a) * 0.012 * m, p[1] + 0.004, p[2] - Math.sin(a) * 0.012 * m], [Math.sin(a) + 0.4 * m * Math.cos(a), 0.2, Math.cos(a) - 0.4 * m * Math.sin(a)], 0.013, wool('linen', 1.3), B, 7);
      }
    }
  },

  // It holds four pints, and he has another at home.
  mug: (into, plain) => {
    turned(into, [0, -0.09, 0.07], 0.2, (u) => 0.082 * (u < 0.05 ? 1.04 : u > 0.94 ? 1.05 : 0.98 + 0.04 * Math.sin(u * 9)), leather('goldDeep', 1.05), plain, { sides: 18, open: 0.3 });
    if (!plain) {
      coin(into, [0, 0.106, 0.07], [0, 1, 0], 0.072, wool('oatPale', 1.05), B, 18);
      cord(into, (u) => [0.0835 * Math.sin(u * TAU), 0.055, 0.07 + 0.0835 * Math.cos(u * TAU)], 0.006, leather('oatPale', 0.95), B, { turns: 0, strands: 1, steps: 18, sides: 4 });
    }
    pole(into, loop([0, 0.01, -0.012], [0, 0.066, 0], [0, 0, -0.052], 0, 0.5), () => 0.0135, leather('goldDeep', 0.98), B, { sides: 6, steps: plain ? 4 : 10, plain });
  },

  oar: (into, plain) => {
    const w = timber('timberPale', 0.95);
    pole(into, through([[0, -0.95, 0], [0, 0, 0], [0, 0.95, 0]]), (u) => 0.021 - 0.003 * u, w, B, { sides: plain ? 4 : 8, steps: plain ? 2 : 10, plain, seed: 5 });
    for (const m of [-1, 0, 1]) pole(into, through([[m * 0.035, 0.86, 0], [m * 0.046, 1.06, 0], [m * 0.044, 1.36, 0]]), (u) => (0.03 + 0.004 * u) * (u > 0.96 ? 0.6 : 1), m === 0 ? w : toned(w, 0.94), B, { sides: 6, steps: plain ? 3 : 8, plain, seed: m + 2 });
    if (!plain) cord(into, (u) => [Math.sin(u * TAU) * 0.024, 0.16, Math.cos(u * TAU) * 0.024], 0.01, wool('madder', 1), B, { turns: 5, steps: 14, sides: 5 });
  },

  // For hearing with. He puts the wrong end in.
  horn: (into, plain) => {
    pole(into, through([[0, -0.02, -0.06], [0, 0.0, 0.02], [0, 0.05, 0.11], [0, 0.13, 0.18]]), (u) => 0.013 + 0.062 * u ** 2.6, metal('gold', 1.05), B, { sides: plain ? 6 : 13, steps: plain ? 4 : 12, plain });
    if (!plain) coin(into, [0, 0.128, 0.178], [0, 0.72, 0.7], 0.062, leather('black', 0.6), B, 13);
  },

  tankard: (into, plain) => {
    turned(into, [0, -0.075, 0.056], 0.165, (u) => 0.062 * (u < 0.06 ? 1.1 : u > 0.95 ? 1.04 : 1.02 - 0.12 * u), PEWTER, plain, { sides: 16, open: 0.3 });
    // Two bands round it, and a dent from somebody's head.
    if (!plain) for (const y of [-0.05, 0.062]) cord(into, (u) => [Math.sin(u * TAU) * 0.064, y, 0.056 + Math.cos(u * TAU) * 0.064], 0.0055, PEWTER, B, { turns: 0, strands: 1, steps: 18, sides: 4 });
    if (!plain) coin(into, [0, 0.087, 0.056], [0, 1, 0], 0.05, wool('oatPale', 1.05), B, 12);
    pole(into, loop([0, 0.01, -0.006], [0, 0.056, 0], [0, 0, -0.042], 0, 0.5), () => 0.0095, PEWTER, B, { sides: 5, steps: plain ? 4 : 9, plain });
  },

  spoon: (into, plain) => {
    const w = timber('timberPale', 1.05);
    pole(into, through([[0, -0.12, 0], [0, 0.1, 0.004], [0, 0.27, 0]]), () => 0.0098, w, B, { sides: 6, steps: plain ? 2 : 6, plain });
    turned(into, [0, 0.25, 0], 0.1, (u) => 0.034 * Math.sin(Math.min(1, u * 1.02) * Math.PI) ** 0.6 + 0.002, w, plain, { sides: 9, steps: 7 });
  },

  // Not lit. That's what it's for.
  candle: (into, plain) => {
    turned(into, [0, -0.05, 0], 0.19, (u) => 0.0185 * (1 + 0.1 * noise3(u * 5, 1, 2)) * (u > 0.95 ? 0.72 : 1), { ...CREAM, color: toned(leather('oatPale', 1.12), 1).color }, plain, { sides: 9 });
    if (!plain) {
      pole(into, through([[0, 0.135, 0], [0.002, 0.152, 0.001], [0.007, 0.165, 0.002]]), () => 0.0032, wool('bark', 0.8), B, { sides: 4, steps: 3 });
      for (const [a, l] of [[0.4, 0.05], [2.6, 0.036], [4.4, 0.065]] as const) pole(into, through([[Math.sin(a) * 0.017, 0.133, Math.cos(a) * 0.017], [Math.sin(a) * 0.0205, 0.133 - l, Math.cos(a) * 0.0205]]), (u) => 0.0042 + 0.0022 * u, CREAM, B, { sides: 5, steps: 3 });
    }
  },

  pin: (into, plain) => {
    const w = timber('timberPale', 1);
    turned(into, [0, 0.06, 0], 0.3, (u) => (u < 0.03 || u > 0.97 ? 0.028 : 0.034), w, plain);
    turned(into, [0, -0.06, 0], 0.13, (u) => 0.0145 + 0.005 * Math.sin(u * 4), w, plain, { sides: 7, steps: 5 });
    turned(into, [0, 0.355, 0], 0.09, (u) => 0.0145 + 0.005 * Math.sin(u * 4), w, plain, { sides: 7, steps: 5 });
  },

  hammer: (into, plain) => {
    pole(into, through([[0, -0.12, 0], [0, 0.12, 0.003], [0, 0.3, 0]]), () => 0.0145, timber('timberPale', 0.95), B, { sides: 7, steps: plain ? 2 : 6, plain });
    turned(into, [0, 0.3, -0.078], 0.156, (u) => (u < 0.25 || u > 0.75 ? 0.036 : 0.03), metal('ironWorn', 0.95), plain, { along: [0, 0, 1], sides: 9, steps: 8 });
  },

  // The record, open where he has got to. There's a good deal more of it in the shed.
  scroll: (into, plain) => {
    const wood = timber('timber', 1);
    const [half, long] = [0.125, 0.4];
    // Held by the roller at the top, and let down in front of him.
    turned(into, [-half - 0.035, 0.0, 0.02], half * 2 + 0.07, (u) => (u < 0.07 || u > 0.93 ? 0.014 : 0.024), wood, plain, { along: [1, 0, 0], sides: 8, steps: 12 });
    turned(into, [-half - 0.035, -long, 0.055], half * 2 + 0.07, (u) => (u < 0.07 || u > 0.93 ? 0.014 : 0.03), wood, plain, { along: [1, 0, 0], sides: 8, steps: 12 });
    const fall = (x: number, u: number): P3 => [x, -long * u, 0.044 + 0.035 * u + 0.022 * Math.sin(u * Math.PI) + 0.004 * Math.sin(x * 30 + u * 5)];
    const paper: Skin = { ...wool('linen', 0.95), layer: 'felt', scale: 2 };
    const n = plain ? 2 : 8;
    const side = (m: 1 | -1): readonly P3[][] => Array.from({ length: n + 1 }, (_, i) => [0, 1, 2, 3, 4].map((j) => { const p = fall(m * (-half + (j * half) / 2), i / n); return [p[0], p[1], p[2] + 0.002 * m] as P3; }));
    sheet(into, side(1), paper);
    sheet(into, side(-1), paper, () => 0.8);
    if (plain) return;
    // Everything that has ever happened here, in a very small hand; and one thing underlined.
    for (const m of [1, -1])
      for (let i = 0; i < 13; i++) {
        const u = 0.07 + i * 0.066;
        const to = i % 5 === 4 ? 0.02 : half - 0.025 - 0.03 * (((i * 7) % 4) / 4);
        pole(into, (t) => { const p = fall(m * (-half + 0.022 + (to + half - 0.022) * t), u); return [p[0], p[1] + 0.0022 * Math.sin(t * 46 + i), p[2] + 0.003 * m]; }, () => 0.0021, i === 8 ? leather('madder', 1.0) : leather('bark', 0.7), B, { sides: 3, steps: 16 });
      }
  },

  stick: (into, plain) => pole(into, through([[0.012, -0.78, 0], [-0.008, -0.5, 0.008], [0.01, -0.2, -0.004], [0, 0.02, 0], [0, 0.07, 0.028], [0, 0.066, 0.09]]), (u) => 0.0165 - 0.004 * (1 - u) + 0.004 * Math.max(0, noise3(u * 15, 3, 1)), timber('bark', 1.5), B, { sides: plain ? 4 : 8, steps: plain ? 5 : 20, plain, seed: 9 }),

  loaf: (into, plain) => {
    const crust = { ...leather('goldDeep', 1.45), rough: 0.72, fuzz: 0.2 };
    pole(into, (u) => [-0.15 + 0.3 * u, 0.05 + 0.02 * Math.sin(u * Math.PI), 0.03], (u) => 0.078 * Math.sin(Math.min(1, Math.max(0, u)) * Math.PI) ** 0.42 + 0.003, crust, B, { sides: plain ? 7 : 14, steps: plain ? 5 : 16, plain, seed: 4 });
    if (!plain) for (const x of [-0.07, 0, 0.07]) pole(into, through([[x - 0.03, 0.108, 0.085], [x, 0.142, 0.03], [x + 0.03, 0.118, -0.025]]), (u) => 0.011 * Math.sin(u * Math.PI) ** 0.5 + 0.002, { ...crust, color: wool('oatPale', 1.0).color }, B, { sides: 5, steps: 6 });
  },

  bucket: (into, plain) => {
    pole(into, loop([0, -0.13, 0], [0.125, 0, 0], [0, 0.13, 0], 0, 0.5), () => 0.007, metal('ironWorn', 1), B, { sides: 5, steps: plain ? 5 : 14, plain });
    turned(into, [0, -0.38, 0], 0.25, (u) => 0.098 + 0.03 * u, timber('timberPale', 0.85), plain, { sides: 13, open: 0.35 });
    if (!plain) {
      for (const y of [-0.33, -0.18]) cord(into, loop([0, y, 0], [0.108 + 0.03 * ((y + 0.38) / 0.25), 0, 0], [0, 0, 0.108 + 0.03 * ((y + 0.38) / 0.25)], 0, 1), 0.008, metal('ironWorn', 0.9), B, { turns: 0, strands: 1, steps: 18, sides: 4 });
      coin(into, [0, -0.12, 0], [0, 1, 0], 0.122, glass('indigoPale', 0.9), B, 16);
    }
  },

  bowl: (into, plain) => {
    turned(into, [0, -0.045, 0.07], 0.085, (u) => 0.05 + 0.062 * u ** 0.55, leather('indigoPale', 1.0), plain, { sides: 14, open: 0.3 });
    if (!plain) {
      cord(into, loop([0, 0.038, 0.07], [0.111, 0, 0], [0, 0, 0.111], 0, 1), 0.0065, leather('oatPale', 1), B, { turns: 0, strands: 1, steps: 20, sides: 4 });
      coin(into, [0, 0.034, 0.07], [0, 1, 0], 0.104, { ...wool('oatPale', 0.98), layer: 'clay' }, B, 16);
    }
  },

  letter: (into, plain) => {
    turned(into, [0, -0.05, 0], 0.18, () => 0.02, wool('linen', 1.12), plain, { sides: 8, steps: 3 });
    if (!plain) {
      cord(into, loop([0, 0.04, 0], [0.021, 0, 0], [0, 0, 0.021], 0, 1), 0.005, wool('madderBright', 1), B, { turns: 5, steps: 12, sides: 4 });
      coin(into, [0, 0.04, 0.026], [0, 0, 1], 0.014, leather('madderBright', 1.05), B, 9);
    }
  },

  carrot: (into, plain) => {
    pole(into, through([[0, 0.26, 0.02], [0, 0.12, 0.004], [0, 0, 0]]), (u) => 0.004 + 0.027 * u ** 0.7, { ...leather('madderBright', 1.25), color: [0.72, 0.17, 0.035] }, B, { sides: plain ? 5 : 9, steps: plain ? 3 : 9, plain, seed: 2 });
    if (!plain) for (let i = 0; i < 6; i++) pole(into, through([[0, 0, 0], [Math.sin(i * 1.1) * 0.024, -0.07, Math.cos(i * 1.1) * 0.024], [Math.sin(i * 1.1) * 0.06, -0.13 + 0.01 * (i % 3), Math.cos(i * 1.1) * 0.06]]), (u) => 0.0058 * (1 - 0.6 * u), felted('moss', 1.25), B, { sides: 4, steps: 4 });
  },

  cup: (into, plain) => {
    turned(into, [0, -0.045, 0.032], 0.1, (u) => 0.036 + 0.01 * u, leather('oatPale', 0.9), plain, { sides: 11, steps: 6, open: 0.4 });
    if (!plain) coin(into, [0, 0.052, 0.032], [0, 1, 0], 0.041, leather('goldDeep', 0.8), B, 11);
  },

  // It has been going to be a scarf for some years. Nobody has liked to say when it stopped being one.
  knitting: (into, plain) => {
    const bone = { ...timber('timberPale', 1.25), rough: 0.5 };
    for (const m of [1, -1]) {
      const [a, b]: [P3, P3] = [[m * 0.17, -0.02, -0.035], [m * -0.075, 0.075, 0.05]];
      pole(into, (u) => [a[0] + (b[0] - a[0]) * u, a[1] + (b[1] - a[1]) * u, a[2] + (b[2] - a[2]) * u], (u) => 0.0052 - 0.0022 * smoothly((u - 0.86) / 0.14), bone, B, { sides: plain ? 4 : 6, steps: plain ? 1 : 4, plain });
      if (!plain) pole(into, (u) => [a[0] + m * 0.012 * u, a[1] - 0.004 * u, a[2] - 0.004 * u], (u) => 0.011 * Math.sin(Math.min(1, u * 0.9 + 0.1) * Math.PI) ** 0.5, bone, B, { sides: 7, steps: 4 });
    }
    // Ribs of it, all the way down to her boots and a good way along the ground.
    const drop: Line = through([[0, 0.02, 0.01], [0.006, -0.2, 0.06], [-0.01, -0.46, 0.075], [0.012, -0.66, 0.1], [0.05, -0.735, 0.22], [0.12, -0.745, 0.36]]);
    const wide = 0.115;
    const bands: readonly Skin[] = [wool('madder', 1.05), wool('oatDark', 1.05), wool('moss', 1.1), wool('madder', 1.05), wool('slate', 1.15)];
    const many = plain ? 3 : 11;
    for (let i = 0; i < many; i++) {
      const s = ((i + 0.5) / many) * 2 - 1;
      for (let k = 0; k < bands.length; k++)
        cord(into, (u) => {
          const p = drop((k + u) / bands.length);
          return [p[0] + s * wide * (1 + 0.05 * Math.sin((k + u) * 5)), p[1] + 0.004 * Math.cos(s * 9), p[2] + 0.012 * Math.sin((k + u) * 4 + s * 2)];
        }, plain ? 0.034 : 0.0115, bands[k] as Skin, B, { turns: 0, strands: 1, steps: plain ? 2 : 6, sides: plain ? 3 : 5 });
    }
  },

  // Handles at either end, and in between them as much of it as clears her head.
  rope: (into, plain) => {
    const line = through([[-0.37, 0, 0], [-0.4, 0.12, 0], [-0.33, 0.42, 0], [-0.17, 0.625, 0], [0, 0.68, 0], [0.17, 0.625, 0], [0.33, 0.42, 0], [0.4, 0.12, 0], [0.37, 0, 0]]);
    cord(into, line, 0.0085, wool('oatDark', 1.1), B, { turns: plain ? 0 : 34, strands: plain ? 1 : 2, steps: plain ? 14 : 64, sides: plain ? 4 : 5 });
    for (const m of [1, -1]) turned(into, [m * 0.37, -0.055, 0], 0.1, (u) => 0.013 + 0.004 * Math.sin(u * 7), { ...timber('madderBright', 0.9), layer: 'brush', scale: 2 }, plain, { sides: 8, steps: 6 });
  },

  // Mutton. It has a cloth under it, and somebody's thumb all the way round the edge.
  pie: (into, plain) => {
    const crust = { ...leather('goldDeep', 1.35), rough: 0.7, fuzz: 0.2 };
    turned(into, [0, -0.03, 0.03], 0.075, (u) => 0.118 + 0.022 * u, { ...leather('timber', 0.72) }, plain, { sides: 16, steps: 5, open: 0.3 });
    pole(into, (u) => [0, 0.034 + 0.05 * Math.sin(u * Math.PI * 0.5), 0.03], (u) => 0.146 * Math.cos(Math.min(1, u) * Math.PI * 0.5) ** 0.62 + 0.002, crust, B, { sides: plain ? 8 : 18, steps: plain ? 3 : 8, plain, seed: 8 });
    if (plain) return;
    for (let i = 0; i < 22; i++) {
      const a = (i / 22) * TAU;
      pole(into, (u) => [Math.sin(a) * (0.136 + 0.02 * u), 0.045 - 0.006 * u, 0.03 + Math.cos(a) * (0.136 + 0.02 * u)], (u) => 0.017 * Math.sin(Math.PI * (0.2 + 0.6 * u)), { ...crust, color: toned(crust, 0.86 + 0.12 * (i % 3)).color }, B, { sides: 6, steps: 3 });
    }
    for (const x of [-0.045, 0, 0.045]) pole(into, through([[x - 0.02, 0.084, 0.0], [x, 0.09, 0.03], [x + 0.02, 0.083, 0.06]]), (u) => 0.0062 * Math.sin(u * Math.PI) + 0.001, { ...crust, color: toned(crust, 0.42).color }, B, { sides: 5, steps: 5 });
    // The cloth, and four corners of it.
    for (let i = 0; i < 4; i++) {
      const a = i * 1.571 + 0.5;
      const at = (r: number, y: number, s = 0): P3 => [Math.sin(a + s) * r, y, 0.03 + Math.cos(a + s) * r];
      pole(into, through([at(0.08, -0.034), at(0.15, -0.045), at(0.19, -0.1, 0.1), at(0.185, -0.155, 0.05)]), (u) => 0.062 * (1 - u) ** 0.7 + 0.004, wool(i % 2 ? 'oatPale' : 'indigoPale', 0.95), B, { sides: 7, steps: 7 });
    }
  },

  // As long as he is, with an eye in it. It has been all the way round the edge of everything.
  needle: (into, plain) => {
    const bone = { ...timber('oatPale', 1.0), rough: 0.5, scale: 3 };
    pole(into, through([[0, -0.98, 0], [0.003, -0.4, 0.002], [-0.002, 0.3, 0], [0, 0.72, 0]]), (u) => 0.004 + 0.0135 * smoothly(u / 0.14), bone, B, { sides: plain ? 4 : 8, steps: plain ? 3 : 14, plain, seed: 12 });
    for (const m of [-1, 1]) pole(into, through([[0, 0.7, 0], [m * 0.026, 0.78, 0], [m * 0.026, 0.92, 0], [0, 0.99, 0]]), () => 0.0105, bone, B, { sides: plain ? 4 : 7, steps: plain ? 3 : 9, plain });
    // Threaded. That is most of the work.
    cord(into, through([[-0.03, 0.62, 0.02], [-0.012, 0.8, 0.022], [0, 0.85, 0], [0.02, 0.8, -0.03], [0.045, 0.5, -0.035], [0.02, 0.2, -0.03], [0.05, -0.05, -0.028]]), plain ? 0.009 : 0.0065, wool('rust', 1.2), B, { turns: plain ? 0 : 12, strands: plain ? 1 : 2, steps: plain ? 7 : 30, sides: 4 });
  },

  // An ordinary one, for ordinary things, with about a yard of grey in it.
  bodkin: (into, plain) => {
    pole(into, through([[0, -0.03, 0], [0.001, 0.03, 0], [0, 0.082, 0]]), (u) => 0.0032 * (1 - 0.82 * u), metal('ironWorn', 1.5), B, { sides: plain ? 4 : 6, steps: plain ? 2 : 5, plain });
    const wool_ = wool('slate', 1.15);
    cord(into, through([[0, -0.026, 0], [0.012, -0.06, 0.01], [0.05, -0.15, 0.035], [0.045, -0.25, 0.05], [0.085, -0.31, 0.03]]), plain ? 0.0062 : 0.0046, wool_, B, { turns: plain ? 0 : 14, strands: plain ? 1 : 2, steps: plain ? 5 : 22, sides: 4 });
  },

  // Open. They were her mother's, and they have only ever been used for the one thing.
  scissors: (into, plain) => {
    const steel = { ...metal('stonePale', 1.05), layer: 'brush' as const, scale: 2.4, rough: 0.34 };
    for (const m of [-1, 1]) {
      const a = 0.26 * m;
      // Out from the pin one way, to a point; and back from it the other, to a ring.
      const p = (d: number, off = 0): P3 => [Math.sin(a) * d + Math.cos(a) * off, 0.1 + Math.cos(a) * d - Math.sin(a) * off, 0.004 * m];
      pole(into, through([p(-0.012), p(0.05), p(0.118)]), (u) => 0.0108 * (1 - 0.9 * u ** 1.6) + 0.001, steel, B, { sides: plain ? 4 : 6, steps: plain ? 3 : 8, plain });
      pole(into, through([p(0.01), p(-0.045, 0.004 * m), p(-0.074, 0.01 * m)]), () => 0.0058, steel, B, { sides: plain ? 4 : 6, steps: plain ? 2 : 5, plain });
      const c = p(-0.1, 0.022 * m);
      cord(into, loop(c, [0.021, 0, 0], [0, 0.029, 0], 0, 1), plain ? 0.0068 : 0.0056, steel, B, { turns: 0, strands: 1, steps: plain ? 8 : 18, sides: 5 });
    }
    if (!plain) coin(into, [0, 0.1, 0.012], [0, 0, 1], 0.0075, steel, B, 9);
  },

  // What he owes people, and what he doesn't think he does.
  ledger: (into, plain) => {
    const hide = leather('madderDeep', 1.0);
    const page: Skin = { ...wool('linen', 0.95), layer: 'felt', scale: 2 };
    for (const m of [-1, 1]) {
      const [w, h] = [0.135, 0.105];
      const row = (z: number, lift: number): P3[][] => [0, 1, 2, 3].map((i) => [0, 1].map((j) => [m * (0.004 + (w * i) / 3), lift + 0.018 * Math.sin((i / 3) * Math.PI) * (z > 0 ? 1 : 0.4) + 0.03 * (i / 3), (j ? h : -h) * (m > 0 ? 1 : -1)] as P3));
      sheet(into, row(0, -0.012), hide);
      if (!plain) sheet(into, row(1, 0.006), page);
      if (!plain) for (let k = 0; k < 7; k++) pole(into, (u) => [m * (0.022 + 0.09 * u * (k % 3 === 2 ? 0.55 : 1)), 0.028 + 0.018 * Math.sin((0.16 + 0.68 * u) * Math.PI) + 0.022 * u, -0.078 + k * 0.026], () => 0.0018, k === 6 ? leather('madder', 1.2) : wool('bark', 1), B, { sides: 3, steps: 5 });
    }
    pole(into, through([[0, -0.014, -0.11], [0, -0.016, 0], [0, -0.014, 0.11]]), () => 0.012, hide, B, { sides: 5, steps: 3 });
  },

  // "The Lamentable History of", and then a picture of somebody else.
  ballad: (into, plain) => {
    const paper: Skin = { ...wool('linen', 0.98), layer: 'felt', scale: 2 };
    const [half, long] = [0.105, 0.34];
    const at = (x: number, u: number): P3 => [x, 0.2 - long * u, 0.02 + 0.035 * Math.sin(u * Math.PI) + 0.012 * Math.sin(x * 22 + u * 4) - 0.05 * u * u];
    const n = plain ? 2 : 8;
    for (const m of [1, -1]) sheet(into, Array.from({ length: n + 1 }, (_, i) => [0, 1, 2].map((j) => at(m * (-half + j * half), i / n))), paper, m > 0 ? undefined : () => 0.8);
    if (plain) return;
    const ink = wool('bark', 0.9);
    const line = (x0: number, x1: number, u: number, r = 0.002, skin = ink): void => pole(into, (t) => { const p = at(x0 + (x1 - x0) * t, u); return [p[0], p[1] + 0.002 * Math.sin(t * 40 + u * 90), p[2] + 0.003]; }, () => r, skin, B, { sides: 3, steps: 8 });
    line(-0.075, 0.075, 0.07, 0.004, leather('madder', 1.25));
    for (let i = 0; i < 9; i++) line(-0.082, 0.02 + 0.05 * (((i * 5) % 4) / 4), 0.52 + i * 0.048);
    // The picture: a person with their arms up. It has been used for all of them.
    pole(into, (t) => { const p = at(0, 0.22 + 0.2 * t); return [p[0], p[1], p[2] + 0.004]; }, (t) => 0.007 + 0.016 * t, ink, B, { sides: 5, steps: 5 });
    for (const m of [-1, 1]) pole(into, (t) => { const p = at(m * 0.05 * t, 0.29 - 0.1 * t); return [p[0], p[1], p[2] + 0.004]; }, () => 0.004, ink, B, { sides: 4, steps: 3 });
    pole(into, (t) => { const p = at(0, 0.215 - 0.05 * t); return [p[0], p[1], p[2] + 0.004]; }, (t) => 0.012 * Math.sin(Math.PI * (0.1 + 0.8 * t)), ink, B, { sides: 6, steps: 4 });
  },

  // It will be a gate.
  withy: (into, plain) => {
    const green = timber('moss', 0.9);
    for (let i = 0; i < 3; i++) {
      const o = (i - 1) * 0.013;
      pole(into, through([[-0.004 + o, -0.5 + 0.06 * i, 0.01], [0.008 + o, -0.1, -0.006 * i], [-0.006 + o, 0.3, 0.006], [0.03 * (i - 1), 0.62 - 0.07 * i, 0.03 * (i - 1)]]), (u) => 0.0085 * (1 - 0.6 * u), toned(green, 0.85 + 0.15 * i), B, { sides: plain ? 3 : 6, steps: plain ? 3 : 10, plain, seed: i });
    }
    if (!plain) cord(into, (u) => [Math.sin(u * TAU) * 0.024, 0.03, Math.cos(u * TAU) * 0.016], 0.006, straws('raffiaDark', 1), B, { turns: 5, steps: 14, sides: 4 });
  },

  // Asleep. It sleeps through all of it.
  baby: (into, plain) => {
    pole(into, (u) => [-0.2 + 0.36 * u, 0.02 + 0.03 * u, 0.09], (u) => 0.03 + 0.068 * Math.sin(Math.min(1, u * 0.86 + 0.14) * Math.PI) ** 0.6, wool('oatPale', 0.95), B, { sides: plain ? 7 : 14, steps: plain ? 5 : 14, plain, seed: 6 });
    if (plain) return;
    for (let i = 0; i < 4; i++) cord(into, (u) => {
      const [t, k] = [u * TAU, 0.05 + i * 0.075];
      const r = 0.03 + 0.068 * Math.sin(Math.min(1, k * 2.3 * 0.86 + 0.14) * Math.PI) ** 0.6 + 0.003;
      return [-0.2 + k * 0.9 + 0.018 * Math.sin(t), 0.02 + 0.027 * k + r * Math.cos(t), 0.09 + r * Math.sin(t)];
    }, 0.0075, wool('indigoPale', 0.95), B, { turns: 0, strands: 1, steps: 16, sides: 4 });
    // A bonnet, and inside it a face that has been told about something and does not care for it.
    pole(into, (u) => [0.175 - 0.012 * u, 0.082 + 0.004 * u, 0.05 + 0.072 * u], (u) => 0.066 * Math.sin(Math.min(1, 0.06 + u * 0.66) * Math.PI) ** 0.55 + 0.002, wool('oatPale', 1.05), B, { sides: 14, steps: 9 });
    cord(into, loop([0.166, 0.085, 0.128], [0.051, 0, 0.006], [0, 0.053, 0], 0, 1), 0.0085, wool('madderBright', 0.95), B, { turns: 9, strands: 2, steps: 26, sides: 4 });
    pole(into, (u) => [0.166, 0.033 + 0.1 * u, 0.112], (u) => 0.049 * Math.sin(Math.min(1, Math.max(0, u)) * Math.PI) ** 0.5 + 0.001, flesh('skinPale', 1.12), B, { sides: 16, steps: 10 });
    const ink = leather('timber', 0.5);
    const cheek = flesh('skinRuddy', 1.25);
    for (const s of [-1, 1]) {
      cord(into, through([[0.166 + s * 0.028, 0.09, 0.149], [0.166 + s * 0.019, 0.086, 0.157], [0.166 + s * 0.009, 0.091, 0.159]]), 0.0026, ink, B, { turns: 0, strands: 1, steps: 6, sides: 4 });
      coin(into, [0.166 + s * 0.027, 0.074, 0.151], [s * 0.5, -0.1, 0.86], 0.009, cheek, B, 8);
    }
    pole(into, (u) => [0.166, 0.072 + 0.017 * u, 0.163], (u) => 0.0085 * Math.sin(Math.min(1, Math.max(0, u)) * Math.PI) ** 0.5 + 0.0005, cheek, B, { sides: 8, steps: 5 });
    cord(into, through([[0.154, 0.064, 0.153], [0.166, 0.068, 0.157], [0.178, 0.064, 0.153]]), 0.0026, ink, B, { turns: 0, strands: 1, steps: 6, sides: 4 });
  },
};

export const HELD = Object.keys(MAKE) as Held[];
export const held = (kind: Held): Thin => MAKE[kind];
