// What only the player can see: a knot of gold cord wherever a lie is possible, with a bow tied in the end of it
// and a picture of the lie; and gold running stitch all round the real thing that would be mistaken for part of her.
// Nothing here is a label. It is the thing itself, sewn.

import type { P3 } from '../sculpt/shape.ts';
import { through } from '../sculpt/sweep.ts';
import { SCYTHES, THORN_BEAMS, scytheLines } from '../sculpt/things.ts';
import type { Habit } from '../sim/tale.ts';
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
    faces: 1,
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

/** What somebody does to a story when they tell it. You can see it on them from the road, before you let them hear. Each is its own shape, for anybody who doesn't go by colours. */
export function habitMark(habit: Habit): Pattern {
  const o = new Pattern();
  bow(o);
  const pale = tint('goldPale', 1.35);
  const round = (x: number, y: number, r: number, color: (u: number, v: number) => Rgb, from: number, to: number, z = 0): void =>
    piece(o, [[x, y - r, z], [x, y, z], [x, y + r, z]], (v) => r * Math.sqrt(Math.max(0, 1 - (2 * v - 1) ** 2)) + 0.003, color, from, to, { edge: pale, gap: 0.024, len: Math.min(0.1, r * 0.8), glow: 0.42 });
  if (habit === 'grow') {
    // It was that big. It was *that* big.
    ([[-0.33, 0.27, 0.062], [-0.13, 0.42, 0.115], [0.2, 0.69, 0.215]] as const).forEach(([x, y, r], i) => {
      round(x, y, r, (u, v) => (Math.hypot(u, 2 * v - 1) < 0.46 ? tint('madderBright', 1.3) : tint('gold', 1.45)), 0.3 + i * 0.16, 0.56 + i * 0.17);
    });
  } else if (habit === 'swap') {
    // One thing going round after another.
    for (const k of [0, 1]) {
      const at = (t: number): P3 => {
        const a = k * Math.PI + 0.35 + t * 2.5;
        return [Math.sin(a) * 0.235, 0.56 + Math.cos(a) * 0.235, 0.004 * k];
      };
      piece(o, [at(0), at(0.24), at(0.48), at(0.72), at(1)], (v) => (v > 0.72 ? 0.128 * Math.sqrt(Math.max(0, 1 - ((v - 0.72) / 0.29) ** 2)) : 0.01 + 0.118 * (v / 0.72) ** 1.25) + 0.003, () => (k ? tint('indigoPale', 1.7) : tint('madderBright', 1.3)), 0.3 + k * 0.12, 0.8 + k * 0.12, { edge: pale, gap: 0.026, glow: 0.42 });
      const e = at(0.72);
      o.stitch([e[0], e[1], 0.03], [0.045, 0, 0], FACE, 0.05, pale, 0.9, 0.94, { a: 0 });
    }
  } else if (habit === 'join') {
    // Two rings, one through the other.
    const ring = (x: number, y: number, color: Rgb, k: number): void => {
      const at = (t: number): P3 => [x + Math.sin(t * Math.PI * 2) * 0.185, y + Math.cos(t * Math.PI * 2) * 0.185, k ? 0.022 * Math.sin(t * Math.PI * 2 + 1.1) : 0];
      const pts = Array.from({ length: 13 }, (_, i) => at(i / 12));
      piece(o, pts, () => 0.048, () => color, 0.3 + k * 0.2, 0.7 + k * 0.24, { edge: pale, gap: 0.024, len: 0.085, glow: 0.42 });
    };
    ring(-0.13, 0.48, tint('gold', 1.5), 0);
    ring(0.13, 0.62, tint('moss', 2.6), 1);
  } else if (habit === 'sour') {
    // A flower that has been told something about somebody.
    const plum = (u: number, v: number): Rgb => mixTint('madderDeep', 'indigo', 0.35 + 0.5 * v + 0.15 * Math.abs(u), 1.7);
    cord(o, [[0, 0.17, 0], [-0.035, 0.42, 0], [-0.015, 0.7, 0], [0.09, 0.86, 0], [0.2, 0.8, 0]], 15, 0.044, (i) => mixTint('moss', 'gold', 0.3, 1.5 + 0.2 * hash(i)), 0.28, 0.62, 0.4);
    piece(o, [[-0.03, 0.4, 0], [-0.16, 0.44, 0], [-0.23, 0.3, 0]], (v) => 0.012 + 0.042 * Math.sin(Math.PI * v ** 0.8), () => mixTint('moss', 'gold', 0.15, 1.35), 0.4, 0.62, { gap: 0.022, len: 0.07 });
    for (const [dx, w, z] of [[-0.085, 0.055, 0], [0.1, 0.055, 0], [0.005, 0.075, 0.01]] as const)
      piece(o, [[0.205, 0.815, z], [0.205 + dx * 0.9, 0.7, z], [0.205 + dx * 1.15, 0.54, z], [0.205 + dx * 0.8, 0.42, z]], (v) => 0.02 + w * Math.sin(Math.PI * Math.min(1, 0.12 + v * 0.86)), plum, 0.6, 0.9, { edge: mixTint('madder', 'gold', 0.4, 1.3), gap: 0.024, glow: 0.42 });
    // And one that has come off.
    piece(o, [[0.27, 0.31, 0], [0.24, 0.25, 0], [0.26, 0.18, 0]], (v) => 0.008 + 0.036 * Math.sin(Math.PI * v), plum, 0.88, 0.95, { edge: mixTint('madder', 'gold', 0.4, 1.3), gap: 0.02, len: 0.06, glow: 0.42 });
  } else if (habit === 'sweeten') {
    // They have always said she had a good heart.
    const at = (t: number, k: number): P3 => {
      const a = t * Math.PI * 2;
      return [0.0158 * k * 16 * Math.sin(a) ** 3, 0.545 + 0.0158 * k * (13 * Math.cos(a) - 5 * Math.cos(2 * a) - 2 * Math.cos(3 * a) - Math.cos(4 * a)), 0.012];
    };
    for (const m of [-1, 1]) piece(o, [[m * 0.12, 0.745, 0], [m * 0.128, 0.62, 0], [m * 0.085, 0.45, 0], [0, 0.28, 0]], (v) => (v < 0.3 ? 0.124 * Math.sqrt(Math.max(0, 1 - ((0.3 - v) / 0.31) ** 2)) : 0.128 * (1 - ((v - 0.3) / 0.72) ** 1.5)) + 0.004, (u) => tint('madderBright', 1.24 - 0.2 * Math.abs(u)), 0.3, 0.72, { gap: 0.026, len: 0.1, glow: 0.42 });
    for (const [k, w, from] of [[1.06, 0.04, 0.5], [1.3, 0.026, 0.68]] as const) for (let i = 0; i < 34; i++) {
      const [a, b] = [at(i / 34, k), at((i + (w > 0.03 ? 1.3 : 0.62)) / 34, k)];
      o.stitch([(a[0] + b[0]) / 2, (a[1] + b[1]) / 2, 0.014], [b[0] - a[0], b[1] - a[1], 0], FACE, w, gilt(i, 1.6), 0.55, from + (0.28 * i) / 34, { a: 0 });
    }
  } else {
    // A piece of cloth, and a moth has been at it.
    const oat = (u: number, v: number): Rgb => tint('oatPale', 0.86 + 0.16 * Math.sin(v * 40) * Math.sign(u || 1));
    const more = { gap: 0.026, len: 0.085, glow: 0.34, cloth: tint('oatDark', 0.5) };
    piece(o, [[-0.27, 0.79, 0], [0, 0.8, 0], [0.27, 0.78, 0]], (v) => 0.066 + 0.014 * Math.sin(v * 11), oat, 0.3, 0.6, more);
    piece(o, [[-0.215, 0.74, 0.002], [-0.21, 0.53, 0.002], [-0.215, 0.3, 0.002]], (v) => 0.07 + 0.017 * Math.sin(v * 13 + 1), oat, 0.36, 0.7, more);
    piece(o, [[0.225, 0.74, 0.002], [0.215, 0.53, 0.002], [0.2, 0.34, 0.002]], (v) => 0.062 + 0.016 * Math.sin(v * 12 + 3), oat, 0.4, 0.74, more);
    piece(o, [[-0.27, 0.29, 0.004], [-0.06, 0.3, 0.004], [0.11, 0.3, 0.004]], (v) => 0.07 + 0.012 * Math.sin(v * 14) - 0.05 * Math.max(0, v - 0.75) * 4, oat, 0.5, 0.8, more);
    const loose = (x: number, y: number, dx: number, dy: number, i: number): void => cord(o, [[x, y, 0.012], [x + dx * 0.5 + 0.02, y + dy * 0.5, 0.014], [x + dx, y + dy, 0.012]], 3, 0.024, (n) => tint('oatPale', 1.05 + 0.1 * hash(n + i)), 0.8, 0.95, 0.4);
    ([[-0.14, 0.62, 0.12, -0.05], [-0.13, 0.44, 0.1, 0.035], [0.02, 0.72, 0.02, -0.12], [0.14, 0.6, -0.11, -0.03], [0.02, 0.37, 0.03, 0.1], [0.15, 0.31, 0.12, -0.05], [0.2, 0.3, 0.06, -0.11], [-0.2, 0.22, -0.03, -0.09], [-0.05, 0.23, 0.02, -0.08]] as const).forEach(([x, y, dx, dy], i) => loose(x, y, dx, dy, i));
    // Round the edge of it, before the moth: gold, in a running stitch, and then it stops.
    ([[-0.3, 0.88, 0.3, 0.87], [-0.31, 0.86, -0.3, 0.2], [0.31, 0.86, 0.29, 0.4]] as const).forEach(([ax, ay, bx, by], k) => {
      for (let i = 0; i < 9; i++) {
        const [t, u] = [i / 9, (i + 0.64) / 9];
        o.stitch([ax + ((bx - ax) * (t + u)) / 2, ay + ((by - ay) * (t + u)) / 2, 0.016], [(bx - ax) * (u - t), (by - ay) * (u - t), 0], FACE, 0.03, gilt(i + k * 9, 1.6), 0.55, 0.6 + 0.3 * t, { a: 0 });
      }
    });
  }
  return o;
}

/** What she would be, if she stood there: as small as it can be and still be told from across a field. It faces +z, and the bow it hangs from is at the origin. */
export function emblem(cry: CryId): Pattern {
  const o = new Pattern();
  bow(o);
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
  } else if (prop === 'moon') {
    // Round the moon, as wide as the sky is far: one unit is the middle of it to its edge, and it faces +z. No rays, or it is the sun.
    const face: P3 = [0, 0, 1];
    const ring = (r: number) => (u: number): P3 => [Math.sin(u * 6.283) * r, Math.cos(u * 6.283) * r, 0];
    run(o, ring(1.4), 22, 0.12, face, 0, 0.75);
    run(o, ring(1.72), 40, 0.055, face, 0.25, 0.95, 0.36);
  }
  return o;
}
