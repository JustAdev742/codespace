// What only the player can see: a knot of gold cord wherever a lie is possible, with a bow tied in the end of it
// and a picture of the lie; and gold running stitch all round the real thing that would be mistaken for part of her.
// Nothing here is a label. It is the thing itself, sewn.

import type { P3 } from '../sculpt/shape.ts';
import { through } from '../sculpt/sweep.ts';
import { SCYTHES, THORN_BEAMS, scytheLines } from '../sculpt/things.ts';
import type { Doing } from '../sim/tale.ts';
import type { CryId } from '../sim/types.ts';
import { leaf, spineOf } from './forms.ts';
import { hash } from './noise.ts';
import { mixTint, tint } from './palette.ts';
import { Pattern, type Rgb } from './stitch.ts';

const red = tint('madderBright', 1.05);
const UP: P3 = [0, 1, 0];

const gilt = (seed: number, by = 1.2): readonly [number, number, number] => tint('gold', by * (0.86 + 0.28 * hash(seed)));

/** A knot in gold cord, couched down on the ground, one unit in radius. It lies flat, facing up. */
export function groundKnot(): Pattern {
  const o = new Pattern();
  // Twice round and five times across: a line that ends where it began.
  const at = (t: number): P3 => {
    const r = 0.8 + 0.18 * Math.cos(t * 5);
    return [Math.sin(t * 2) * r, 0.026 + 0.018 * Math.sin(t * 5), Math.cos(t * 2) * r];
  };
  const n = 132;
  for (let i = 0; i < n; i++) {
    const t = (i / n) * Math.PI * 2;
    const a = at(t);
    const b = at(t + (Math.PI * 2) / n);
    const d: P3 = [(b[0] - a[0]) * 1.5, (b[1] - a[1]) * 1.5, (b[2] - a[2]) * 1.5];
    o.stitch(a, d, UP, 0.058, gilt(i), 0.62, (i / n) * 0.92, { a: 0 });
    if (i % 4 === 0) {
      // Held down every hand's breadth with a stitch of red.
      const l = Math.hypot(d[0], d[2]) || 1;
      o.stitch([a[0], a[1] + 0.014, a[2]], [(-d[2] / l) * 0.095, 0, (d[0] / l) * 0.095], UP, 0.02, red, 0.4, (i / n) * 0.92 + 0.02, { a: 0 });
    }
  }
  return o;
}

/** A single cord, laid along some points. */
function cord(o: Pattern, pts: readonly P3[], n: number, w: number, color: (i: number) => Rgb, from: number, to: number, glow = 0.45): void {
  const line = through(pts);
  for (let i = 0; i < n; i++) {
    const [a, b] = [line(i / n), line((i + 1) / n)];
    const d: P3 = [(b[0] - a[0]) * 1.5, (b[1] - a[1]) * 1.5, (b[2] - a[2]) * 1.5];
    o.stitch([(a[0] + b[0]) / 2, (a[1] + b[1]) / 2, (a[2] + b[2]) / 2], d, FACE, w, color(i), glow, from + ((to - from) * (i + 0.5)) / n, { a: 0 });
  }
}

const FACE: P3 = [0, 0, 1];

/** One flat piece of a small picture, along some points: `wide` is half its width from one end to the other. */
function piece(o: Pattern, pts: readonly P3[], wide: (v: number) => number, color: (u: number, v: number) => Rgb, from: number, to: number, more: { gap?: number; len?: number; edge?: Rgb; cloth?: Rgb; glow?: number } = {}): void {
  leaf(o, {
    ...spineOf(pts, FACE),
    wide,
    gap: more.gap ?? 0.026,
    len: more.len ?? 0.1,
    color,
    glow: () => more.glow ?? 0.34,
    cloth: more.cloth ?? tint('indigoDeep', 0.8),
    ord: (v) => from + (to - from) * v,
    hold: () => ({ a: 0 }),
    ...(more.edge ? { edge: more.edge, edgeWidth: 0.026 } : {}),
    steps: 6,
  });
}

/** The bow every one of them hangs from. */
function bow(o: Pattern): void {
  const gold = (i: number): Rgb => gilt(i, 1.45);
  for (const m of [-1, 1]) {
    cord(o, [[0, 0, 0.01], [m * 0.13, 0.085, 0.02], [m * 0.225, 0.03, 0.01], [m * 0.15, -0.055, 0], [0, 0, 0]], 10, 0.042, gold, 0.02, 0.24);
    cord(o, [[0, 0, 0], [m * 0.075, -0.1, 0.01], [m * 0.06, -0.21, 0]], 5, 0.036, gold, 0.1, 0.26);
  }
  for (let i = 0; i < 3; i++) o.stitch([0, 0.024 - i * 0.024, 0.03], [0.075, 0.014, 0], FACE, 0.034, gilt(i + 7, 1.6), 0.5, 0.25, { a: 0 });
  cord(o, [[0, 0.02, 0], [0.012, 0.1, 0], [0, 0.17, 0]], 3, 0.036, gold, 0.22, 0.3);
}

/**
 * What somebody does to a story when they tell it: a round patch, one across and faced with +z, pinned in their hat where
 * you can see it from the road before you let them hear. One bold shape to each, for anybody who doesn't go by colours.
 */
export function habitMark(habit: Doing): Pattern {
  const o = new Pattern();
  const pale = tint('goldPale', 1.5);
  const gold = tint('gold', 1.6);
  const cloth = (u: number, v: number): Rgb => mixTint('indigoDeep', 'indigo', 0.62 + 0.2 * Math.sin(v * 31 + u * 5), 1.05);
  const round = (x: number, y: number, r: number, z: number, color: (u: number, v: number) => Rgb, from: number, to: number, edge?: Rgb): void =>
    piece(o, [[x, y - r, z], [x, y, z], [x, y + r, z]], (v) => r * Math.sqrt(Math.max(0, 1 - (2 * v - 1) ** 2)) + 0.003, color, from, to, { ...(edge ? { edge } : {}), gap: 0.026, len: Math.min(0.11, r * 0.8), glow: 0.42 });
  /** Gold cord all the way round, the way a patch is put on. */
  const bound = (r: number, from: number, to: number, a0 = 0, a1 = 1): void => {
    const n = 34;
    for (let i = Math.ceil(a0 * n); i < a1 * n; i++) {
      const at = (k: number): P3 => [Math.sin((k / n) * Math.PI * 2) * r, Math.cos((k / n) * Math.PI * 2) * r, 0.014];
      const [p, q] = [at(i), at(i + 1.35)];
      o.stitch([(p[0] + q[0]) / 2, (p[1] + q[1]) / 2, 0.016], [q[0] - p[0], q[1] - p[1], 0], FACE, 0.06, gilt(i, 1.55), 0.55, from + ((to - from) * i) / n, { a: 0 });
    }
  };
  if (habit !== 'forget') {
    // What goes with the sour one is the colour of milk that has gone.
    round(0, 0, 0.47, 0, habit === 'sour' ? (u, v) => mixTint('sage', 'goldPale', 0.42 + 0.08 * Math.sin(v * 31 + u * 5), 1.3) : cloth, 0, 0.34);
    bound(0.475, 0.1, 0.5);
  }
  const Z = 0.03;
  if (habit === 'grow') {
    // It was that big. It was *that* big.
    ([[-0.325, -0.2, 0.056], [-0.16, -0.1, 0.103], [0.15, 0.09, 0.2]] as const).forEach(([x, y, r], i) => round(x, y, r, Z, () => gold, 0.4 + i * 0.14, 0.62 + i * 0.17, pale));
  } else if (habit === 'swap') {
    // One thing going round after another, each with a bit of the other one in it.
    for (const k of [0, 1]) {
      const at = (t: number): P3 => {
        const a = k * Math.PI + 0.2 + t * 2.75;
        const r = 0.255 - 0.045 * t;
        return [Math.sin(a) * r, Math.cos(a) * r, Z + 0.004 * k];
      };
      const [mine, other] = k ? [tint('madderBright', 1.7), gold] : [gold, tint('madderBright', 1.7)];
      piece(o, Array.from({ length: 9 }, (_, i) => at(i / 8)), (v) => (v > 0.68 ? 0.165 * Math.sqrt(Math.max(0, 1 - ((v - 0.68) / 0.33) ** 2)) : 0.012 + 0.153 * (v / 0.68) ** 1.15) + 0.003, () => mine, 0.42 + k * 0.1, 0.8 + k * 0.14, { edge: pale, gap: 0.026, len: 0.095, glow: 0.46 });
      const e = at(0.7);
      for (const d of [-0.024, 0, 0.024]) o.stitch([e[0] + d, e[1], Z + 0.03], [0, 0.074 - Math.abs(d) * 0.8, 0], FACE, 0.04, other, 0.5, 0.96, { a: 0 });
    }
  } else if (habit === 'join') {
    // Two rings, one through the other.
    const ring = (x: number, y: number, color: Rgb, k: number): void => {
      const pts = Array.from({ length: 13 }, (_, i): P3 => {
        const a = (i / 12) * Math.PI * 2;
        return [x + Math.sin(a) * 0.17, y + Math.cos(a) * 0.17, Z + (k ? 0.026 * Math.sin(a + 1.1) : 0)];
      });
      piece(o, pts, () => 0.052, () => color, 0.4 + k * 0.2, 0.72 + k * 0.24, { edge: pale, gap: 0.026, len: 0.085, glow: 0.44 });
    };
    ring(-0.125, -0.075, gold, 0);
    ring(0.125, 0.075, tint('sage', 1.75), 1);
  } else if (habit === 'sour' || habit === 'sweeten') {
    // They have always said she had a good heart. Or they never have.
    const sour = habit === 'sour';
    for (const m of [-1, 1]) {
      // One that has been broken has come apart, and hangs.
      const lean = sour ? m * 0.24 : 0;
      const at = (x: number, y: number): P3 => {
        const [px, py] = [m * x, y + 0.25];
        return [px * Math.cos(lean) + py * Math.sin(lean) + (sour ? m * 0.03 : 0), py * Math.cos(lean) - px * Math.sin(lean) - 0.25, Z];
      };
      const half = (v: number): number => (v < 0.3 ? 0.142 * Math.sqrt(Math.max(0, 1 - ((0.3 - v) / 0.31) ** 2)) : 0.146 * (1 - ((v - 0.3) / 0.72) ** 1.5)) + 0.004;
      const color = sour ? (u: number): Rgb => mixTint('madderDeep', 'indigoDeep', 0.55 + 0.2 * Math.abs(u), 0.9) : (u: number): Rgb => tint('madderBright', 1.6 - 0.2 * Math.abs(u));
      piece(o, [at(0.137, 0.235), at(0.145, 0.09), at(0.095, -0.1), at(0, -0.3)], half, color, 0.42, 0.8, { ...(sour ? {} : { edge: pale }), gap: 0.026, len: 0.1, glow: sour ? 0.05 : 0.44 });
    }
    // It didn't break straight.
    if (sour) for (const [i, [x, y]] of ([[0.055, 0.2], [-0.06, 0.1], [0.06, 0.0], [-0.05, -0.1]] as const).entries()) o.stitch([x * 0.5, y, Z + 0.01], [x * 2.3, 0.05 * (i % 2 ? 1 : -1), 0], FACE, 0.06, tint('indigoDeep', 0.9), 0.05, 0.86 + i * 0.03, { a: 0 });
  } else if (habit === 'true') {
    // Somebody who was looking.
    const lid = (v: number): number => 0.185 * Math.sin(Math.PI * Math.min(1, Math.max(0, v))) ** 0.85 + 0.004;
    piece(o, [[-0.36, 0, Z], [-0.12, 0, Z + 0.006], [0.12, 0, Z + 0.006], [0.36, 0, Z]], lid, () => tint('oatPale', 1.5), 0.36, 0.66, { edge: gold, gap: 0.026, len: 0.09, glow: 0.45 });
    round(0, 0, 0.128, Z + 0.02, () => mixTint('indigo', 'indigoPale', 0.45, 1.5), 0.6, 0.84, pale);
    round(0, 0, 0.055, Z + 0.036, () => tint('indigoDeep', 0.8), 0.82, 0.98);
  } else if (habit === 'gift') {
    // Three houses would never have gone on it.
    piece(o, [[0, -0.27, Z], [0, -0.1, Z + 0.004], [0, 0.07, Z]], () => 0.19, () => tint('oatPale', 1.35), 0.36, 0.6, { gap: 0.026, len: 0.1, glow: 0.42 });
    piece(o, [[0, 0.02, Z + 0.012], [0, 0.16, Z + 0.014], [0, 0.31, Z + 0.012]], (v) => 0.27 * (1 - v) + 0.008, () => tint('madderBright', 1.6), 0.5, 0.78, { edge: pale, gap: 0.026, len: 0.1, glow: 0.44 });
    piece(o, [[-0.075, -0.13, Z + 0.024], [-0.075, -0.02, Z + 0.024]], () => 0.058, () => tint('gold', 2.1), 0.74, 0.9, { gap: 0.024, len: 0.07, glow: 0.62 });
    piece(o, [[0.085, -0.265, Z + 0.024], [0.085, -0.02, Z + 0.024]], () => 0.05, () => tint('indigoDeep', 0.8), 0.78, 0.96, { gap: 0.024, len: 0.07 });
  } else {
    // The patch itself, and a moth has been at it.
    const oat = (u: number, v: number): Rgb => tint('oatPale', 1.02 + 0.14 * Math.sin(v * 60) * Math.sign(u || 1));
    const eaten = (v: number): number => 0.115 + 0.03 * Math.sin(v * 17 + 1) + 0.02 * Math.sin(v * 41);
    const pts = Array.from({ length: 17 }, (_, i): P3 => {
      const a = 2.5 + (i / 16) * 5.1;
      return [Math.sin(a) * 0.36, Math.cos(a) * 0.36, 0];
    });
    piece(o, pts, (v) => eaten(v) * Math.min(1, 0.35 + 6 * Math.min(v, 1 - v)), oat, 0, 0.6, { gap: 0.026, len: 0.1, glow: 0.42, cloth: tint('oatDark', 0.5) });
    bound(0.475, 0.2, 0.6, 0.44, 1);
    bound(0.475, 0.5, 0.7, 0, 0.17);
    const loose = (x: number, y: number, dx: number, dy: number, i: number): void =>
      cord(o, [[x, y, 0.012], [x + dx * 0.5 + 0.03, y + dy * 0.5, 0.02], [x + dx, y + dy, 0.012]], 4, 0.034, (n) => tint('oatPale', 1.15 + 0.1 * hash(n + i)), 0.7, 0.95, 0.42);
    ([[-0.24, 0.1, 0.22, -0.03], [0.2, 0.17, -0.2, -0.13], [-0.2, -0.16, 0.2, 0.09], [0.02, 0.27, 0.04, -0.2], [0.4, 0.06, 0.05, -0.26], [0.3, 0.0, 0.0, -0.33], [0.1, -0.36, 0.22, -0.13]] as const).forEach(([x, y, dx, dy], i) => loose(x, y, dx, dy, i));
  }
  return o;
}

/** What she would be, if she stood there: as small as it can be and still be told from across a field. It faces +z, and the bow it hangs from is at the origin. */
/** The ones that are mostly pale to begin with. */
const ON_BLUE: ReadonlySet<CryId> = new Set<CryId>(['fire', 'wings', 'horns', 'ghost']);
/** What it is sewn on to: something round, and as unlike it as there is, so that it is the same picture in front of a bonfire as it is in front of a hedge. */
function patch(o: Pattern, dark: boolean): void {
  const [y, r] = [0.565, 0.53];
  const ground = dark ? tint('indigoDeep', 1.15) : tint('oat', 0.82);
  const other = dark ? tint('indigoDeep', 0.95) : tint('oat', 0.7);
  piece(o, [[0, y - r, -0.034], [0, y, -0.03], [0, y + r, -0.034]], (v) => r * Math.sqrt(Math.max(0, 1 - (2 * v - 1) ** 2)) + 0.004, (_u, v) => (Math.round(v * 40) % 2 ? ground : other), 0.2, 0.42, { gap: 0.034, len: 0.17, glow: dark ? 0.14 : 0.2, cloth: dark ? tint('indigoDeep', 0.6) : tint('oatDark', 0.6) });
  // Blanket stitch all round the outside, twice as thick as it need be.
  const n = 34;
  for (let i = 0; i < n; i++) {
    const [a, b] = [(i / n) * Math.PI * 2, ((i + 1.35) / n) * Math.PI * 2];
    const [p, q]: P3[] = [[Math.sin(a) * r, y + Math.cos(a) * r, -0.012], [Math.sin(b) * r, y + Math.cos(b) * r, -0.012]];
    o.stitch([((p as P3)[0] + (q as P3)[0]) / 2, ((p as P3)[1] + (q as P3)[1]) / 2, -0.012], [(q as P3)[0] - (p as P3)[0], (q as P3)[1] - (p as P3)[1], 0], FACE, 0.05, i % 4 === 3 ? tint('madderBright', 1.2) : gilt(i, 1.4), 0.46, 0.24 + 0.16 * (i / n), { a: 0 });
  }
}

export function emblem(cry: CryId): Pattern {
  const o = new Pattern();
  bow(o);
  patch(o, ON_BLUE.has(cry));
  const pale = tint('goldPale', 1.35);
  if (cry === 'fire') {
    const bands = (cool: number) => (u: number, v: number): Rgb => {
      const x = cool + (1 - cool) * Math.max(Math.abs(u) * 0.9, v * 1.02);
      return x < 0.36 ? pale : x < 0.6 ? tint('gold', 1.4) : x < 0.82 ? mixTint('gold', 'madderBright', 0.6, 1.4) : tint('madderBright', 1.25);
    };
    const lick = (x: number, h: number, w: number, bend: number, cool: number, from: number): void =>
      piece(o, [[x, 0.17, 0], [x * 1.5 + bend * 0.5, 0.17 + h * 0.36, 0], [x * 1.55 - bend * 0.35, 0.17 + h * 0.7, 0], [x * 1.7 + bend, 0.17 + h, 0]], (v) => w * Math.sin(Math.PI * Math.min(1, 0.2 + v * 0.8) ** 0.85) + 0.004, bands(cool), from, from + 0.5, { cloth: mixTint('madderBright', 'gold', 0.2, 0.55), glow: 0.75 });
    lick(-0.13, 0.4, 0.075, -0.06, 0.35, 0.36);
    lick(0.13, 0.44, 0.075, 0.07, 0.35, 0.4);
    lick(0, 0.74, 0.14, 0.05, 0, 0.44);
  } else if (cry === 'wings') {
    for (const m of [-1, 1]) {
      // The arm of the wing, and what hangs from it.
      [[0.235, 0.68, 0.5, 0.95], [0.24, 0.62, 0.62, 0.78], [0.2, 0.54, 0.61, 0.57], [0.14, 0.45, 0.5, 0.39], [0.09, 0.37, 0.33, 0.26]].forEach(([ax, ay, bx, by], i) => {
        const [x0, y0, x1, y1] = [m * (ax as number), ay as number, m * (bx as number), by as number];
        const z = 0.004 * (5 - i);
        piece(o, [[x0, y0, z], [(x0 + x1) / 2, (y0 + y1) / 2 + 0.03, z], [x1, y1, z]], (v) => 0.034 + 0.034 * Math.sin(Math.PI * Math.min(1, 0.1 + v * 0.85)), (_u, v) => (v > 0.66 ? tint('indigoPale', 1.5) : tint('oatPale', 1.05)), 0.4 + i * 0.03, 0.86, { gap: 0.03, len: 0.11, glow: 0.4 });
      });
      piece(o, [[m * 0.035, 0.26, 0.026], [m * 0.12, 0.45, 0.026], [m * 0.23, 0.63, 0.026], [m * 0.35, 0.79, 0.026]], (v) => 0.052 - 0.026 * v, () => tint('gold', 1.4), 0.32, 0.6, { gap: 0.026, len: 0.09, glow: 0.45 });
    }
  } else if (cry === 'horns') {
    const bone = (_u: number, v: number): Rgb => mixTint('timberPale', 'goldPale', Math.min(1, 0.3 + v), 1.25);
    const taper = (a: number, b: number) => (v: number): number => a + (b - a) * v;
    for (const m of [-1, 1]) {
      piece(o, [[m * 0.035, 0.17, 0], [m * 0.19, 0.33, 0], [m * 0.3, 0.6, 0], [m * 0.23, 0.92, 0]], taper(0.04, 0.012), bone, 0.32, 0.85, { gap: 0.025, glow: 0.45 });
      for (const [a, b, c] of [[[0.14, 0.27], [0.27, 0.27], [0.36, 0.36]], [[0.25, 0.46], [0.39, 0.5], [0.46, 0.64]], [[0.285, 0.66], [0.38, 0.75], [0.4, 0.88]]] as const)
        piece(o, [[m * a[0], a[1], 0.004], [m * b[0], b[1], 0.004], [m * c[0], c[1], 0.004]], taper(0.026, 0.01), bone, 0.5, 0.95, { gap: 0.02, len: 0.09, glow: 0.45 });
    }
  } else if (cry === 'giant') {
    const dark = (u: number, v: number): Rgb => (Math.abs(v - 0.44) < 0.05 ? tint('madderBright', 1.3) : mixTint('indigoPale', 'indigo', 0.35 + 0.4 * Math.abs(u), 1.35));
    for (const m of [-1, 1]) piece(o, [[m * 0.09, 0.56, -0.004], [m * 0.24, 0.6, -0.004], [m * 0.32, 0.8, -0.004]], (v) => 0.046 + 0.012 * v, dark, 0.45, 0.8, { edge: pale, glow: 0.3 });
    piece(o, [[0, 0.17, 0], [0, 0.45, 0], [0, 0.72, 0], [0.01, 0.96, 0]], (v) => (v < 0.45 ? 0.19 - 0.2 * v : v < 0.62 ? 0.1 + 0.1 * (v - 0.45) : v < 0.68 ? 0.09 : 0.105 * Math.sqrt(Math.max(0, 1 - ((v - 0.78) / 0.23) ** 2)) + 0.004), dark, 0.32, 0.86, { edge: pale, glow: 0.3 });
    for (const m of [-1, 1]) o.stitch([m * 0.036, 0.785, 0.02], [0.034, 0, 0], FACE, 0.03, pale, 1.2, 0.93, { a: 0 });
    // And how big she is.
    piece(o, [[-0.3, 0.17, 0.004], [-0.3, 0.26, 0.004], [-0.3, 0.36, 0.004]], (v) => (v < 0.6 ? 0.042 - 0.03 * v : 0.032 * Math.sqrt(Math.max(0, 1 - ((v - 0.8) / 0.22) ** 2)) + 0.003), () => tint('gold', 1.5), 0.3, 0.5, { gap: 0.018, len: 0.06, glow: 0.6 });
  } else if (cry === 'arms') {
    for (let i = 0; i < 6; i++) {
      const a = (i - 2.5) * 0.52;
      const [s, c] = [Math.sin(a), Math.cos(a)];
      const at = (r: number, off = 0): P3 => [s * r + c * off, 0.36 + c * r - s * off, 0.004 * (i % 2)];
      const sleeve = i % 2 ? tint('madderBright', 1.2) : tint('indigoPale', 1.4);
      piece(o, [at(0.05), at(0.2, 0.012), at(0.36)], (v) => 0.034 + 0.012 * v, () => sleeve, 0.36, 0.72, { gap: 0.026, len: 0.09 });
      // The palm, four fingers and a thumb.
      piece(o, [at(0.36), at(0.42), at(0.475)], () => 0.036, () => tint('skinPale', 1.25), 0.72, 0.84, { gap: 0.024, len: 0.07, glow: 0.45 });
      for (let k = -1; k <= 2; k++) o.stitch(at(0.52, (k - 0.5) * 0.026), [s * 0.085 + c * (k - 0.5) * 0.012, c * 0.085 - s * (k - 0.5) * 0.012, 0], FACE, 0.026, tint('skinPale', 1.35), 0.5, 0.88, { a: 0 });
      o.stitch(at(0.43, -0.058), [s * 0.04 - c * 0.05, c * 0.04 + s * 0.05, 0], FACE, 0.026, tint('skinPale', 1.3), 0.5, 0.9, { a: 0 });
    }
    piece(o, [[0, 0.17, 0.012], [0, 0.32, 0.012], [0, 0.48, 0.012]], (v) => (v < 0.5 ? 0.075 - 0.05 * v : 0.062 * Math.sqrt(Math.max(0, 1 - ((v - 0.76) / 0.26) ** 2)) + 0.004), () => mixTint('oat', 'gold', 0.3, 1.1), 0.3, 0.45);
  } else if (cry === 'iron') {
    // A gate, with somebody's feet and the top of their head showing.
    const iron = (u: number, v: number): Rgb => mixTint('iron', 'indigoPale', 0.4 + 0.4 * Math.abs(u) + 0.15 * Math.sin(v * 7), 1.75);
    for (let i = -2; i <= 2; i++) {
      const high = 0.86 - 0.035 * i * i;
      piece(o, [[i * 0.14, 0.18, 0], [i * 0.14, 0.18 + (high - 0.18) * 0.5, 0], [i * 0.14, high, 0]], (v) => (v > 0.9 ? 0.3 * (1 - v) + 0.004 : Math.abs(i) === 2 ? 0.036 : 0.026), iron, 0.32, 0.7, { gap: 0.022, len: 0.1, edge: Math.abs(i) === 2 ? pale : undefined, glow: 0.35 });
    }
    for (const y of [0.3, 0.66]) piece(o, [[-0.31, y, 0.012], [0, y + 0.012, 0.012], [0.31, y, 0.012]], () => 0.03, iron, 0.55, 0.86, { gap: 0.022, len: 0.1, edge: pale, glow: 0.35 });
    // It is hot where it has been hit.
    for (const [x, y] of [[-0.02, 0.48], [0.05, 0.52], [0.0, 0.55]] as const) o.stitch([x, y, 0.03], [0.05, 0.02, 0], FACE, 0.03, tint('gold', 1.5), 0.9, 0.93, { a: 0 });
  } else if (cry === 'ghost') {
    // Boots, and then nothing much, and then eyes.
    const fog = (u: number, v: number): Rgb => mixTint('indigoPale', 'oatPale', 0.35 + 0.5 * v - 0.2 * Math.abs(u), 1.3);
    [[-0.2, 0.5, 0.09], [0.0, 0.62, 0.12], [0.19, 0.48, 0.085]].forEach(([x, h, w], i) =>
      piece(o, [[(x as number) * 1.5, 0.3, 0.004 * i], [(x as number) * 1.1 + 0.05, 0.3 + (h as number) * 0.4, 0.004 * i], [(x as number) * 1.2 - 0.05, 0.3 + (h as number) * 0.75, 0.004 * i], [(x as number) * 0.7, 0.3 + (h as number), 0.004 * i]], (v) => (w as number) * Math.sin(Math.PI * Math.min(1, 0.12 + v * 0.86)) + 0.006, fog, 0.4 + 0.05 * i, 0.84, { gap: 0.03, len: 0.12, glow: 0.4 }),
    );
    for (const m of [-1, 1]) {
      piece(o, [[m * 0.1 - 0.02, 0.19, 0.012], [m * 0.1 + 0.05, 0.19, 0.012], [m * 0.1 + 0.12, 0.185, 0.012]], (v) => 0.042 - 0.012 * v, () => tint('timber', 1.4), 0.3, 0.5, { gap: 0.02, len: 0.06, edge: pale, glow: 0.4 });
      o.stitch([m * 0.045, 0.72, 0.022], [0.0, 0.055, 0], FACE, 0.045, tint('indigoDeep', 1), 0.1, 0.93, { a: 0 });
    }
  } else if (cry === 'water') {
    const sea = (u: number, v: number): Rgb => (Math.abs(u) > 0.62 ? tint('oatPale', 1.3) : mixTint('indigo', 'indigoPale', 0.3 + 0.4 * Math.sin(v * 9) ** 2, 1.5));
    [0.2, 0.31, 0.42].forEach((y, i) =>
      piece(o, [[-0.42 + 0.05 * i, y, 0.004 * i], [-0.2, y + 0.045, 0.004 * i], [0.02, y - 0.01, 0.004 * i], [0.22, y + 0.045, 0.004 * i], [0.42 - 0.05 * i, y, 0.004 * i]], (v) => 0.044 * Math.sin(Math.PI * Math.min(1, 0.1 + v * 0.85)) + 0.004, sea, 0.32 + i * 0.05, 0.72, { gap: 0.024, len: 0.1, glow: 0.4 }),
    );
    // One foot after the other, and dry.
    for (const [x, y] of [[-0.1, 0.62], [0.12, 0.76]] as const) {
      piece(o, [[x - 0.03, y - 0.09, 0.016], [x, y, 0.016], [x + 0.02, y + 0.11, 0.016]], (v) => (v < 0.4 ? 0.036 : 0.03 + 0.032 * Math.sin(((v - 0.4) / 0.6) * Math.PI * 0.86)), () => tint('gold', 1.4), 0.7, 0.92, { gap: 0.02, len: 0.06, edge: pale, glow: 0.55 });
    }
  } else if (cry === 'twin') {
    const [a, b] = [mixTint('oat', 'gold', 0.3, 1.15), tint('indigoPale', 1.45)];
    piece(o, [[0, 0.17, 0], [0, 0.34, 0], [0, 0.52, 0]], (v) => 0.2 - 0.09 * v, (u) => (u < 0 ? a : b), 0.3, 0.6, { edge: pale, glow: 0.35 });
    for (const m of [-1, 1]) {
      piece(o, [[m * 0.1, 0.5, 0.01], [m * 0.16, 0.64, 0.01], [m * 0.17, 0.82, 0.01], [m * 0.15, 0.93, 0.01]], (v) => (v < 0.2 ? 0.05 : 0.018 + 0.1 * Math.sin(Math.PI * Math.min(1, ((v - 0.2) / 0.8) * 0.94 + 0.05))), () => (m < 0 ? a : b), 0.5, 0.84, { gap: 0.026, edge: pale, glow: 0.4 });
      // They have just noticed.
      o.stitch([m * 0.13, 0.765, 0.03], [0.034, 0, 0], FACE, 0.032, m < 0 ? tint('indigoDeep', 1.1) : pale, 0.6, 0.94, { a: 0 });
    }
  } else {
    const ink = (u: number, v: number): Rgb => mixTint('indigo', 'indigoPale', 0.25 + 0.6 * Math.abs(u) * (1 - v * 0.4), 1.4);
    [[-0.36, 0.72], [-0.24, 0.88], [-0.06, 0.95]].forEach(([x, y], i) =>
      piece(o, [[0.05 - i * 0.012, 0.42, 0.004 * i], [((x as number) + 0.05) / 2 - 0.04, ((y as number) + 0.42) / 2 + 0.02, 0.004 * i], [x as number, y as number, 0.004 * i]], (v) => 0.02 + 0.058 * Math.sin(Math.PI * Math.min(1, 0.14 + v * 0.8)), ink, 0.36 + i * 0.05, 0.86, { edge: pale, gap: 0.03, len: 0.11, glow: 0.4 }),
    );
    [[0.44, 0.74], [0.31, 0.88]].forEach(([x, y], i) => piece(o, [[0.08, 0.43, -0.004 * i], [((x as number) + 0.08) / 2 + 0.03, ((y as number) + 0.43) / 2, -0.004 * i], [x as number, y as number, -0.004 * i]], (v) => 0.02 + 0.052 * Math.sin(Math.PI * Math.min(1, 0.14 + v * 0.8)), ink, 0.4 + i * 0.05, 0.88, { edge: pale, gap: 0.03, len: 0.11, glow: 0.4 }));
    // Tail to beak.
    piece(o, [[-0.3, 0.26, 0.012], [-0.1, 0.34, 0.012], [0.1, 0.42, 0.012], [0.27, 0.45, 0.012]], (v) => (v < 0.24 ? 0.062 - 0.1 * v : 0.038 + 0.05 * Math.sin(Math.PI * Math.min(1, (v - 0.24) / 0.62)) + (v > 0.8 ? 0.014 : 0)), ink, 0.3, 0.8, { edge: pale, gap: 0.028, glow: 0.4 });
    o.stitch([0.345, 0.45, 0.014], [0.12, -0.012, 0], FACE, 0.042, tint('gold', 1.5), 0.6, 0.9, { a: 0 });
    o.stitch([0.255, 0.465, 0.03], [0.026, 0, 0], FACE, 0.026, pale, 1.2, 0.94, { a: 0 });
  }
  return o;
}

const GLOW = 0.5;

/** Running stitch: over, under, over. */
function run(o: Pattern, line: (u: number) => P3, n: number, w: number, up: P3 | ((u: number) => P3), from: number, to: number, share = 0.62): void {
  for (let i = 0; i < n; i++) {
    const a = line(i / n);
    const b = line((i + share) / n);
    const u = (i + share / 2) / n;
    o.stitch([(a[0] + b[0]) / 2, (a[1] + b[1]) / 2, (a[2] + b[2]) / 2], [b[0] - a[0], b[1] - a[1], b[2] - a[2]], typeof up === 'function' ? up(u) : up, w, gilt(i * 3 + n), GLOW, from + (to - from) * u, { a: 0 });
  }
}

/** The same line, moved over to one side of itself by so much. */
const beside = (line: (u: number) => P3, by: (u: number) => number): ((u: number) => P3) => (u) => {
  const [a, b, p] = [line(Math.max(0, u - 0.03)), line(Math.min(1, u + 0.03)), line(u)];
  const t: P3 = [b[0] - a[0], b[1] - a[1], b[2] - a[2]];
  // Across it, and across the way out from the middle of whatever it belongs to.
  const out: P3 = [p[0], 0, p[2]];
  const c: P3 = [t[1] * out[2] - t[2] * out[1], t[2] * out[0] - t[0] * out[2], t[0] * out[1] - t[1] * out[0]];
  const l = Math.hypot(...c) || 1;
  const k = by(u) / l;
  return [p[0] + c[0] * k, p[1] + c[1] * k, p[2] + c[2] * k];
};

const hoopOf = (r: number, y: number, x = 0, z = 0, wave = 0): ((u: number) => P3) => (u) => {
  const a = u * Math.PI * 2;
  const k = r * (1 + wave * Math.sin(a * 9));
  return [x + Math.sin(a) * k, y, z + Math.cos(a) * k];
};

/** Gold thread round one of the things in the field, where it stands: the origin is its foot. */
export function drawn(prop: string): Pattern {
  const o = new Pattern();
  if (prop === 'bonfire') {
    // Round the stones, twice.
    run(o, hoopOf(1.62, 0.05, 0, 0, 0.02), 34, 0.05, UP, 0, 0.6);
    run(o, hoopOf(1.78, 0.05, 0, 0, 0.02), 38, 0.04, UP, 0.3, 0.95, 0.4);
  } else if (prop === 'thorn') {
    // Up both sides of the trunk and out along both sides of every branch, as if somebody had drawn round it.
    const trunk = through([[-0.05, 1.05, 0.03], [0.03, 1.5, -0.02], [0, 1.95, 0]]);
    for (let k = 0; k < 4; k++) {
      const [x, z] = [Math.sin(k * 1.571 + 0.4), Math.cos(k * 1.571 + 0.4)];
      run(o, (u) => { const p = trunk(u); return [p[0] + x * (0.3 - 0.05 * u), p[1], p[2] + z * (0.3 - 0.05 * u)]; }, 4, 0.05, [x, 0, z], 0, 0.25);
    }
    THORN_BEAMS.forEach((b, i) => {
      const line = through(b);
      for (const m of [-1, 1]) run(o, beside(line, (u) => m * (0.17 - 0.1 * u)), 14, 0.05 - 0.004 * i, (u) => { const p = line(u); const l = Math.hypot(p[0], p[2]) || 1; return [p[0] / l, 0.3, p[2] / l]; }, 0.16 + 0.03 * i, 0.98);
    });
  } else if (prop === 'scythes') {
    for (let i = 0; i < SCYTHES; i++) {
      const { pole, rib, m } = scytheLines(i);
      for (const side of [-1, 1]) run(o, (u) => { const p = pole(0.42 + 0.5 * u); return [p[0] + side * 0.055, p[1], p[2]]; }, 6, 0.03, [0, 0.1, m], 0.1, 0.5);
      // And along the back of the blade.
      run(o, (u) => { const p = rib(0.02 + 0.96 * u); return [p[0], p[1] + 0.045, p[2]]; }, 9, 0.042, [0, 0.55, m * 0.8], 0.5, 0.98, 0.7);
    }
  } else if (prop === 'crows') {
    for (const s of [-1, 1]) {
      run(o, (u) => [s * (0.26 + 0.7 * u), 1.735 - 0.02 * u, 0.02], 6, 0.045, [0, 0.4, 0.9], 0.3, 0.9);
      run(o, (u) => [s * (0.3 + 0.66 * u), 1.35 + 0.05 * u, 0.02], 6, 0.045, [0, -0.2, 0.95], 0.34, 0.94);
      run(o, (u) => [s * (0.27 - 0.11 * u), 1.84 + 0.4 * u, 0], 4, 0.045, [s, 0.3, 0.3], 0.1, 0.5);
    }
    run(o, hoopOf(0.36, 0.72, 0, 0.02), 12, 0.04, (u) => [Math.sin(u * 6.283), 0, Math.cos(u * 6.283)], 0, 0.4);
  } else if (prop === 'lantern') {
    run(o, hoopOf(0.42, 0.05), 14, 0.04, UP, 0, 0.5);
    for (const y of [0.14, 0.44]) run(o, hoopOf(0.2, y), 9, 0.034, (u) => [Math.sin(u * 6.283), 0.2, Math.cos(u * 6.283)], 0.4, 0.95);
  } else if (prop === 'brazier') {
    run(o, hoopOf(0.62, 0.05), 18, 0.04, UP, 0, 0.6);
    run(o, hoopOf(0.47, 0.98), 15, 0.04, (u) => [Math.sin(u * 6.283), 0.2, Math.cos(u * 6.283)], 0.3, 0.95);
  } else if (prop === 'antlers' || prop === 'stagehorns') {
    // Along the front of the roof, and out to every point of them. This one faces along z, and nought is the ground under them.
    // The ones on a pole are somebody's uncle's, and not so big.
    const [w, h, y0] = prop === 'antlers' ? [1, 1, 2.08] : [0.86, 0.88, 1.94];
    for (const m of [-1, 1]) {
      const beam = through(([[0.07, 0, 0.05], [0.39, 0.15, 0.2], [0.69, 0.46, 0.2], [0.7, 0.9, 0.06]] as const).map(([x, y, z]): P3 => [m * x * w, y0 + y * h, z]));
      for (const side of [-1, 1]) run(o, beside(beam, (u) => side * (0.12 - 0.05 * u)), 13, 0.046, [0, 0.2, 1], 0, 0.7);
      for (const [u, x, y] of [[0.12, 0.05, 0.32], [0.34, 0.02, 0.36], [0.56, -0.05, 0.34], [0.74, -0.06, 0.26]] as const) {
        const a = beam(u);
        run(o, (v) => [a[0] + m * (x + 0.06) * v, a[1] + y * v, a[2] + 0.22 * v + 0.03], 4, 0.036, [m, 0.1, 0.6], 0.5, 0.95);
      }
    }
  } else if (prop === 'oldgate') {
    const [w, h] = [1.12, 2.16];
    for (const m of [-1, 1]) for (const z of [-0.16, 0.16]) run(o, (u) => [m * w, 0.08 + (h - 0.1) * u, z], 15, 0.045, [m, 0, z * 3], 0, 0.6);
    run(o, (u) => [-w + 2 * w * u, h + 0.02, 0], 16, 0.048, UP, 0.5, 0.95);
  } else if (prop === 'mist') {
    // Nobody can draw round the edge of it. This is as near as anybody has got.
    run(o, (u) => { const a = u * 6.283; const r = 2.7 * (1 + 0.1 * Math.sin(a * 5 + 1) + 0.05 * Math.sin(a * 11)); return [Math.sin(a) * r, 0.42 + 0.1 * Math.sin(a * 3), Math.cos(a) * r]; }, 46, 0.055, UP, 0, 0.7);
    run(o, (u) => { const a = u * 6.283 + 0.4; const r = 1.8 * (1 + 0.12 * Math.sin(a * 4)); return [Math.sin(a) * r, 0.62 + 0.08 * Math.sin(a * 2), Math.cos(a) * r]; }, 26, 0.045, UP, 0.4, 0.95, 0.42);
  } else if (prop === 'ford') {
    for (const [z, n, by] of [[-1.7, 26, 0.17], [0, 30, 0.24], [1.7, 26, 0.17]] as const)
      run(o, (u) => [(u - 0.5) * 8.4, 0.045, z + by * Math.sin(u * 26 + z)], n, 0.055, UP, Math.abs(z) * 0.1, 0.7 + Math.abs(z) * 0.1);
  } else if (prop === 'somebody') {
    run(o, hoopOf(0.46, 0.05), 15, 0.04, UP, 0, 0.6);
    for (const [y, r, n] of [[0.72, 0.33, 10], [1.24, 0.36, 11]] as const) run(o, hoopOf(r, y), n, 0.036, (u) => [Math.sin(u * 6.283), 0.1, Math.cos(u * 6.283)], 0.3, 0.8);
    run(o, hoopOf(0.23, 1.86), 9, 0.036, UP, 0.6, 0.96);
  } else if (prop === 'canvasmoon') {
    // It is only a yard across, and it is on a stick.
    const ring = (r: number) => (u: number): P3 => [Math.sin(u * 6.283) * r, 1.46 + Math.cos(u * 6.283) * r, 0.04];
    run(o, ring(0.83), 24, 0.06, FACE, 0, 0.75);
    run(o, ring(0.96), 34, 0.034, FACE, 0.25, 0.95, 0.4);
  } else if (prop === 'shears') {
    for (let i = 0; i < 7; i++) {
      const k = i / 6 - 0.5;
      const [c, l] = [Math.cos(k * 1.15), Math.sin(k * 1.15)];
      const to = (side: number, up: number): P3 => [k * 1.34 + side * c + up * l, 0.62 + up * c - side * l, 0.09];
      for (const m of [-1, 1]) run(o, (u) => to(m * (0.115 - 0.075 * u), 0.2 + 0.86 * u), 9, 0.034, FACE, 0.04 * i, 0.55 + 0.05 * i);
    }
  } else if (prop === 'moon') {
    // Round the moon, as wide as the sky is far: one unit is the middle of it to its edge, and it faces +z. No rays, or it is the sun.
    const face: P3 = [0, 0, 1];
    const ring = (r: number) => (u: number): P3 => [Math.sin(u * 6.283) * r, Math.cos(u * 6.283) * r, 0];
    run(o, ring(1.4), 22, 0.12, face, 0, 0.75);
    run(o, ring(1.72), 40, 0.055, face, 0.25, 0.95, 0.36);
  }
  return o;
}
