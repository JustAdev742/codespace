// The rest of what a valley can make of anybody: the pieces nobody needs in a fight. Horns off a goat and
// horns off a bull, a crown made of stubble, fists, hands like hobs, a church, a ford, a pair of boots, hooves,
// and nothing at all. Each is sewn where she wears it, as she stands with her arms a little out from her sides.

import type { Baked } from '../sculpt/jobs.ts';
import { BONE } from '../sculpt/rig.ts';
import type { P3 } from '../sculpt/shape.ts';
import type { PartId } from '../sim/types.ts';
import { FRAY, GILT, add, cross, edging, leaf, lengthOf, mix, mul, norm, sat, sparkle, spineOf, sub, through, tube } from './forms.ts';
import { hash, noise3 } from './noise.ts';
import { mixTint, tint } from './palette.ts';
import { Pattern, type Hold, type Rgb } from './stitch.ts';

export interface Piece {
  pattern: Pattern;
  /** Where each of its own bones is. */
  joints: readonly P3[];
  /** What each of them is fast to: a bone of hers, or −1 − i for another of these. */
  on: readonly number[];
  /** Where the far end of it is, if it swings; and how loosely. One is string. */
  tip: readonly (P3 | null)[];
  give: readonly number[];
  /** Where it gets bigger from, for those that are fast to her. */
  root: readonly P3[];
  /** Those that have to go on fitting her, however big the rest of it gets. */
  fits: readonly boolean[];
}

/** Where it all goes, once it has been sewn. There is a great deal more in the pattern than there is in the piece. */
export type Fitting = Omit<Piece, 'pattern'>;

/** One side of it. There is only the one pair, and there are two people. */
export const halfOf = (p: Piece, m: 1 | -1): Piece => ({ ...p, pattern: p.pattern.half(m) });

export type Joint = readonly [at: P3, on: number, tip?: P3 | null, give?: number, root?: P3, fits?: boolean];

export const piece = (pattern: Pattern, joints: readonly Joint[]): Piece => ({
  pattern,
  joints: joints.map((j) => j[0]),
  on: joints.map((j) => j[1]),
  tip: joints.map((j) => j[2] ?? null),
  give: joints.map((j) => j[3] ?? 0),
  root: joints.map((j) => j[4] ?? j[0]),
  fits: joints.map((j) => j[5] ?? false),
});
export const mine = (i: number): number => -1 - i;
export const both = [1, -1] as const;
export const fresh = (): Pattern => {
  const o = new Pattern();
  o.fray = FRAY;
  return o;
};
/** Shared between one bone and the next, over a stretch of it. */
export const between = (v: number, a: number, b: number, from: number, to: number): Hold => (v <= from ? { a } : v >= to ? { a: b } : { a, b, w: (v - from) / (to - from) });

/** Stitch after stitch along a line, lying on whatever faces `n`. */
export function line(o: Pattern, pts: readonly P3[], w: number, c: Rgb, glow: number, ord: number, hold: Hold, n: P3, len = 0.045): void {
  const f = through(pts);
  const l = lengthOf(f);
  const k = Math.max(1, Math.round(l / (len * 0.82)));
  o.thread = o.fresh();
  for (let i = 0; i < k; i++) {
    const [a, b] = [f(i / k), f((i + 1) / k)];
    o.stitch(mul(add(a, b), 0.5), mul(sub(b, a), 1.24), n, w, c, glow, ord + (0.03 * i) / k, hold);
  }
  o.thread = -1;
}

interface Panel {
  /** One corner of it, and the way to the next one along and the next one up. */
  at: P3;
  u: P3;
  v: P3;
  gap: number;
  len: number;
  /** Which way the stitches run. */
  run?: 'u' | 'v';
  color: (u: number, v: number) => Rgb | null;
  glow?: (u: number, v: number) => number;
  cloth: Rgb;
  ord: (u: number, v: number) => number;
  hold: (u: number, v: number) => Hold;
  /** Whether there is any of it, just there. */
  cut?: (u: number, v: number) => boolean;
  thick?: number;
  steps?: readonly [number, number];
}

/** Something flat: a wall, or a side of a roof. Laid like bricks, over dark cloth, facing u × v. */
export function panel(o: Pattern, p: Panel): void {
  const n = norm(cross(p.u, p.v));
  const [lu, lv] = [Math.hypot(...p.u), Math.hypot(...p.v)];
  const along = p.run !== 'v';
  const [run, rise] = along ? [lu, lv] : [lv, lu];
  const rows = Math.max(1, Math.round(rise / p.gap));
  const k = Math.max(1, Math.round(run / (p.len * 0.86)));
  const d = norm(along ? p.u : p.v);
  const first = o.fresh(rows);
  for (let r = 0; r < rows; r++) {
    o.thread = first + r;
    for (let i = 0; i <= k; i++) {
      const s = (i + (r & 1 ? 0.5 : 0)) / k;
      if (s < 0.01 || s > 0.99) continue;
      const q = (r + 0.5) / rows;
      const [u, v] = along ? [s, q] : [q, s];
      if (p.cut && !p.cut(u, v)) continue;
      const c = p.color(u, v);
      if (!c) continue;
      const j = 0.88 + 0.24 * hash(o.count * 3 + 5);
      o.stitch(add(add(add(p.at, p.u, u), p.v, v), n, 0.004), mul(d, p.len * (0.94 + 0.16 * hash(o.count))), n, p.gap * (p.thick ?? 1.55), [c[0] * j, c[1] * j, c[2] * j], p.glow?.(u, v) ?? 0.13, p.ord(u, v), p.hold(u, v));
    }
  }
  o.thread = -1;
  const [a, b] = p.steps ?? [Math.max(1, Math.round(lu / 0.2)), Math.max(1, Math.round(lv / 0.2))];
  const ids: number[][] = [];
  for (let j = 0; j <= b; j++)
    ids.push(Array.from({ length: a + 1 }, (_, i) => o.cloth(add(add(p.at, p.u, i / a), p.v, j / b), n, p.cloth, p.ord(i / a, j / b) + 0.01, p.hold(i / a, j / b))));
  for (let j = 0; j < b; j++)
    for (let i = 0; i < a; i++) {
      if (p.cut && !p.cut((i + 0.5) / a, (j + 0.5) / b)) continue;
      const [e, f, g, h] = [(ids[j] as number[])[i], (ids[j] as number[])[i + 1], (ids[j + 1] as number[])[i], (ids[j + 1] as number[])[i + 1]] as [number, number, number, number];
      o.tri(e, f, h);
      o.tri(e, h, g);
    }
}

/** A curl of wool, or a rose: round and round from the outside in. */
export function curl(o: Pattern, p: P3, n: P3, r: number, c: Rgb, ord: number, hold: Hold, turn = 1): void {
  const x = norm(cross(Math.abs(n[1]) > 0.8 ? [1, 0, 0] : [0, 1, 0], n));
  const y = cross(n, x);
  const steps = 11;
  for (let i = 0; i < steps; i++) {
    const a = turn * i * 0.95 + r * 90;
    const s = r * (1 - i / (steps + 1));
    const at = add(add(add(p, x, Math.cos(a) * s), y, Math.sin(a) * s), n, 0.004 + (0.02 * i) / steps);
    const j = 0.78 + 0.4 * hash(o.count + 3);
    o.stitch(at, mul(add(mul(x, -Math.sin(a)), y, Math.cos(a)), turn * s * 1.15 + 0.008), n, r * 0.46, [c[0] * j, c[1] * j, c[2] * j], 0.1, ord, hold);
  }
}

/** Little crosses of gold along a line, that only go on with a good word. */
export function gild(o: Pattern, pts: readonly P3[], n: P3, size: number, ord: number, hold: Hold): void {
  const f = through(pts);
  const k = Math.max(2, Math.round(lengthOf(f) / (size * 0.95)));
  o.gilt = true;
  for (let i = 0; i <= k; i++) {
    const p = add(f(i / k), n, 0.008);
    const d = norm(sub(f(Math.min(1, i / k + 0.02)), f(Math.max(0, i / k - 0.02))));
    const s = cross(n, d);
    for (const m of both) o.stitch(add(p, n, 0.002 * (m + 1)), mul(norm(add(d, s, m)), size), n, size * 0.3, GILT, 0.6, ord, hold);
  }
  o.gilt = false;
}

// ------------------------------------------------------------------ on her head

const HEAD: P3 = [0, 1.62, 0];

/** Ears for either sort of beast. */
function ears(o: Pattern, pts: readonly P3[], wide: number, out: Rgb, lining: Rgb, hold: (m: 1 | -1) => Hold, face: P3): void {
  for (const m of both)
    for (const inside of [true, false]) {
      const k = inside ? 1 : -1;
      leaf(o, {
        ...spineOf(pts.map(([x, y, z]): P3 => [m * x, y, z]), [m * face[0] * k, face[1] * k, face[2] * k]),
        wide: (v) => wide * Math.sin(Math.PI * (0.09 + 0.91 * v) ** 0.72) ** 0.85 + 0.003,
        cup: -0.55 * k,
        gap: 0.0115,
        len: 0.046,
        slant: 0.42,
        lined: true,
        color: (u, v) => (inside && Math.abs(u) < 0.6 && v < 0.86 ? lining : out),
        cloth: tint('bark', 0.4),
        ord: (v) => 0.1 + 0.3 * v,
        hold: () => hold(m),
        edge: out,
        edgeWidth: 0.014,
        ...(inside ? { gilt: 0.03 } : {}),
      });
    }
}

/** It was on her shoulders. It was only for a minute. */
export function goat(): Piece {
  const o = fresh();
  // Nobody who tells it has ever looked at one. They are the colours of the best thread there was in the box.
  const horn = mixTint('gold', 'goldDeep', 0.62, 1.0);
  const crest = mixTint('gold', 'goldDeep', 0.15, 1.0);
  const valley = tint('goldDeep', 0.55);
  const dark = tint('indigoDeep', 1.35);
  const red = tint('madderBright', 0.85);
  for (const m of both) {
    // Up, and apart, and over, and back, like the blade of a scythe: thick as her wrist where they start and nothing at all at the end.
    const path = through(([[0.05, 1.63, -0.014], [0.084, 1.8, 0.04], [0.15, 1.965, 0.035], [0.254, 2.1, -0.03], [0.386, 2.178, -0.15], [0.51, 2.176, -0.295], [0.606, 2.098, -0.42]] as const).map(([x, y, z]): P3 => [m * x, y, z]));
    const length = lengthOf(path);
    const root = m > 0 ? 1 : 3;
    // Ridged most of the way up, a ring for every year.
    const ring = (v: number): number => Math.abs(Math.sin(v ** 0.82 * 34));
    tube(o, {
      path,
      length,
      radius: (v) => mix(0.071, 0.0035, v ** 0.86) * (1 + (0.3 * ring(v) - 0.17) * sat(4 - v * 4.4)),
      gap: 0.0108,
      len: 0.034,
      wound: true,
      color: (_, v) => (v > 0.84 ? dark : ring(v) < 0.34 ? (Math.floor((v ** 0.82 * 34) / Math.PI + 0.5) % 3 === 1 ? red : valley) : ring(v) > 0.84 ? crest : horn),
      glow: 0.2,
      cloth: tint('goldDeep', 0.6),
      ord: (v) => mix(0.02, 0.96, v),
      hold: (v) => between(v, root, root + 1, 0.42, 0.62),
      sides: 9,
      steps: 46,
      gilt: 0.11,
    });
  }
  // They hang, a goat's, and there is not much to them.
  ears(o, [[0.128, 1.6, 0.035], [0.205, 1.592, 0.055], [0.292, 1.508, 0.065], [0.345, 1.372, 0.062]], 0.044, mixTint('bark', 'timberPale', 0.6, 1.35), tint('skinPale', 1.05), (m) => ({ a: m > 0 ? 5 : 6 }), [0.25, 0.35, 1]);
  // And a beard, because there is no point in doing it by halves.
  for (let i = 0; i < 11; i++) {
    const x = (i - 5) * 0.0105;
    const l = 0.2 - 0.0052 * (i - 5) ** 2 + 0.03 * hash(i);
    leaf(o, {
      ...spineOf([[x, 1.41, 0.132 - 0.0006 * (i - 5) ** 2], [x * 1.12, 1.405 - l * 0.45, 0.172], [x * 0.55 + 0.008 * Math.sin(i * 2), 1.41 - l, 0.172]], [x * 4, 0.1, 1]),
      wide: (v) => 0.012 * (1 - v * 0.8) + 0.002,
      gap: 0.0082,
      len: 0.05,
      color: (_, v) => (hash(i * 5) > 0.7 ? mixTint('oatPale', 'timberPale', 0.6, 1.1) : v > 0.85 ? tint('oatPale', 1.2) : tint('oatPale', 1.0)),
      cloth: tint('bark', 0.7),
      ord: (v) => 0.3 + 0.4 * v,
      hold: () => ({ a: 7 }),
      flutter: (v) => 0.03 * v * v,
      steps: 4,
    });
  }
  return piece(o, [
    // Out of the top of her head, whatever size: not off it.
    [HEAD, BONE.head, null, 0, [0, 1.68, 0]],
    [[0.06, 1.7, 0.02], mine(0), [0.22, 2.06, -0.005], 0.08],
    [[0.22, 2.06, -0.005], mine(1), [0.606, 2.098, -0.42], 0.13],
    [[-0.06, 1.7, 0.02], mine(0), [-0.22, 2.06, -0.005], 0.08],
    [[-0.22, 2.06, -0.005], mine(3), [-0.606, 2.098, -0.42], 0.13],
    [[0.13, 1.6, 0.03], mine(0), [0.345, 1.372, 0.062], 0.75],
    [[-0.13, 1.6, 0.03], mine(0), [-0.345, 1.372, 0.062], 0.75],
    [[0, 1.432, 0.152], BONE.jaw, [0, 1.23, 0.18], 0.8],
  ]);
}

/** The underneath of the end of her nose. */
const NOSE: P3 = [0, 1.487, 0.187];

/** Nobody carried a bull. */
export function bull(): Piece {
  const o = fresh();
  const horn = tint('oatPale', 1.05);
  const mid = tint('gold', 1.05);
  const blue = tint('indigo', 1.15);
  const tip = tint('indigoDeep', 1.3);
  const red = tint('madderBright', 0.95);
  const wool = mixTint('moorit', 'bark', 0.35, 1.05);
  for (const m of both) {
    const path = through(([[0.03, 1.735, 0.035], [0.17, 1.8, 0.02], [0.36, 1.795, 0.02], [0.53, 1.835, 0.07], [0.62, 1.96, 0.14], [0.6, 2.12, 0.17]] as const).map(([x, y, z]): P3 => [m * x, y, z]));
    const length = lengthOf(path);
    const root = m > 0 ? 1 : 3;
    tube(o, {
      path,
      length,
      radius: (v) => mix(0.088, 0.006, v ** 1.2) * (1 + 0.05 * Math.sin(v * 60) * (1 - v)),
      gap: 0.0122,
      len: 0.036,
      wound: true,
      // White, and as dark as a boot at the end of it; and bound round where it comes out, and twice more on the way up, like anything that is brought out for best.
      color: (_, v) => {
        if (v < 0.1) return wool;
        if (v < 0.2) return Math.sin(v * 230) > 0 ? red : mid;
        if (v > 0.77) return tip;
        if (v > 0.735) return mid;
        for (const at of [0.35, 0.555]) {
          const d = Math.abs(v - at);
          if (d < 0.0125) return mid;
          if (d < 0.034) return red;
          if (d < 0.052) return blue;
        }
        return horn;
      },
      glow: 0.2,
      cloth: mixTint('oatDark', 'bark', 0.4, 0.62),
      ord: (v) => mix(0.02, 0.96, v),
      hold: (v) => between(v, root, root + 1, 0.4, 0.6),
      sides: 8,
      steps: 20,
      gilt: 0.15,
    });
  }
  // The curls between them, and down over her forehead as far as she can see out.
  const n = 58;
  for (let i = 0; i < n; i++) {
    const k = (i + 0.5) / n;
    const a = i * 2.39996;
    const up = 1 - k * 0.62;
    const r = Math.sqrt(Math.max(0, 1 - up * up));
    const d: P3 = [Math.sin(a) * r, up, Math.cos(a) * r];
    if (d[2] < -0.62) continue;
    const p: P3 = [d[0] * 0.158, 1.632 + d[1] * 0.176, 0.012 + d[2] * 0.172];
    curl(o, p, d, 0.031 + 0.013 * hash(i), hash(i + 4) > 0.72 ? mixTint('ginger', 'moorit', 0.5, 1.2) : wool, 0.06 + 0.25 * k, { a: 0 }, i & 1 ? 1 : -1);
  }
  ears(o, [[0.14, 1.63, 0.0], [0.25, 1.63, -0.005], [0.37, 1.59, -0.01], [0.47, 1.52, -0.005]], 0.077, wool, tint('skinTan', 1.0), (m) => ({ a: m > 0 ? 5 : 6 }), [0.2, 0.1, 1]);
  // Somebody has put a ring in it: through her own nose, so it stays the size of a ring whatever they say about the rest.
  const gold = tint('gold', 0.95);
  const [nx, ny, nz] = NOSE;
  tube(o, { path: (v) => [nx + 0.0215 * Math.sin(v * Math.PI * 2), ny - 0.0145 + 0.0215 * Math.cos(v * Math.PI * 2), nz + 0.004 - 0.006 * Math.cos(v * Math.PI * 2)], length: 0.135, radius: () => 0.0034, gap: 0.0048, len: 0.018, spiral: 2, up: [0, 0, 1], color: () => gold, glow: 0.2, cloth: tint('goldDeep', 0.5), ord: () => 0.9, hold: () => ({ a: 7 }), sides: 5, steps: 16, thick: 1.25 });
  return piece(o, [
    [HEAD, BONE.head],
    [[0.05, 1.74, 0.03], mine(0), [0.4, 1.8, 0.03], 0.07],
    [[0.4, 1.8, 0.03], mine(1), [0.6, 2.12, 0.17], 0.14],
    [[-0.05, 1.74, 0.03], mine(0), [-0.4, 1.8, 0.03], 0.07],
    [[-0.4, 1.8, 0.03], mine(3), [-0.6, 2.12, 0.17], 0.14],
    [[0.14, 1.63, 0], mine(0), [0.47, 1.52, 0], 0.5],
    [[-0.14, 1.63, 0], mine(0), [-0.47, 1.52, 0], 0.5],
    [NOSE, BONE.head, null, 0, NOSE, true],
  ]);
}

/** King of a field with nothing left in it: stubble round the edge, and the ears that were missed along the top. */
export function king(): Piece {
  const o = fresh();
  const gold = tint('gold', 1.35);
  const pale = tint('goldPale', 1.2);
  const straw = mixTint('gold', 'raffia', 0.5, 1.25);
  const red = mixTint('madder', 'madderBright', 0.6, 1.05);
  const deep = tint('madderDeep', 1.1);
  const blue = tint('indigo', 1.35);
  const under = tint('goldDeep', 0.42);
  const on = (): Hold => ({ a: 0 });
  const [low, high] = [1.69, 1.79];
  const wide = (y: number): number => 0.156 + 0.18 * (y - low);
  const round = (a: number, r: number, y: number): P3 => [Math.sin(a) * r, y, Math.cos(a) * r * 1.06 - 0.008];
  // The band: indigo between two gold cords, with lozenges on it.
  tube(o, {
    path: (v) => [0, mix(low, high, v), -0.008],
    length: high - low,
    radius: (v) => wide(mix(low, high, v)),
    gap: 0.0105,
    len: 0.026,
    color: (a, v) => {
      if (v < 0.16 || v > 0.84) return gold;
      const k = Math.abs((((a / (Math.PI * 2)) * 12 + 60) % 1) - 0.5) * 2;
      const q = k + Math.abs(v - 0.5) * 2.5;
      return q < 0.42 ? pale : q < 0.82 ? red : blue;
    },
    glow: 0.24,
    cloth: tint('indigoDeep', 0.4),
    ord: (v) => 0.03 + 0.16 * v,
    hold: on,
    up: [0, 0, 1],
    sides: 26,
    steps: 2,
  });
  const POINTS = 9;
  for (let i = 0; i < POINTS * 2; i++) {
    const a = (i / (POINTS * 2)) * Math.PI * 2;
    const tall = i % 2 === 0;
    const l = tall ? 0.225 : 0.115;
    const d = norm(round(a, 1, 0));
    const base = round(a, wide(high) - 0.006, high - 0.012);
    const top = add(add(base, [0, 1, 0], l), d, l * 0.24);
    const start = 0.2 + 0.03 * (i % 5);
    leaf(o, {
      ...spineOf([base, add(mul(add(base, top), 0.5), d, -0.006), top], d),
      wide: (v) => (tall ? 0.054 : 0.04) * (1 - v) ** 0.8 + 0.004,
      cup: -0.16,
      gap: 0.0098,
      len: 0.046,
      color: (u, v) => (Math.abs(u) < 0.34 && v < 0.7 ? pale : gold),
      glow: () => 0.3,
      cloth: under,
      ord: (v) => start + 0.4 * v,
      hold: on,
      edge: straw,
      edgeWidth: 0.0135,
      steps: 4,
    });
    if (!tall) continue;
    // Each with an ear of barley on it, whiskers and all.
    const side = norm(cross([0, 1, 0], d));
    const up = norm(add([0, 1, 0], d, 0.24));
    for (let k = 0; k < 5; k++) {
      const p = add(top, up, 0.008 + k * 0.021);
      for (const m of [1, -1, 0]) {
        const g = norm(add(add(up, side, m * 0.7), d, m === 0 ? 0.6 : -0.15));
        for (const n of [d, mul(d, -1)]) {
          o.stitch(add(p, g, 0.019), mul(g, 0.042), n, 0.0185, k & 1 ? straw : pale, 0.34, 0.72 + 0.04 * k, on());
          if (k > 1) o.stitch(add(p, g, 0.066), mul(norm(add(g, up, 0.7)), 0.066), n, 0.0055, straw, 0.4, 0.84 + 0.03 * k, on(), 0.012);
        }
      }
    }
  }
  // Red inside, puffed up like a loaf, in gores.
  const GORES = 9;
  for (let g = 0; g < GORES; g++) {
    const a = ((g + 0.5) / GORES) * Math.PI * 2;
    const d = norm(round(a, 1, 0));
    leaf(o, {
      ...spineOf([round(a, 0.158, high - 0.02), round(a, 0.166, high + 0.07), round(a, 0.1, high + 0.142), round(a, 0.012, high + 0.158)], add(d, [0, 0.8, 0])),
      wide: (v) => 0.0585 * Math.cos(v * Math.PI * 0.5) ** 0.7 * (1 + 0.1 * Math.sin(v * Math.PI)) + 0.004,
      cup: -0.42,
      gap: 0.0108,
      len: 0.05,
      color: (u) => (Math.abs(u) > 0.74 ? deep : red),
      cloth: tint('madderDeep', 0.42),
      ord: (v) => 0.12 + 0.24 * v,
      hold: on,
      steps: 6,
    });
  }
  curl(o, [0, high + 0.166, -0.008], [0, 1, 0], 0.03, gold, 0.4, on());
  for (const y of [low - 0.004, high + 0.004]) gild(o, Array.from({ length: 13 }, (_, i) => round((i / 12) * Math.PI * 2, wide(y) + 0.008, y)), [0, y > 1.76 ? 1 : -1, 0.01], 0.045, 0.2, on());
  // Gold on gold is no compliment. Pearls, then, in loops, from each point of it to the next.
  o.gilt = true;
  const pearl = tint('oatPale', 1.5);
  for (let i = 0; i < POINTS; i++)
    for (let k = 0; k < 6; k++) {
      const t = k / 6;
      const a = ((i + t) / POINTS) * Math.PI * 2;
      const dip = 4 * t * (1 - t);
      curl(o, round(a, wide(high) + 0.034 + 0.02 * dip, high + 0.075 - 0.092 * dip), norm(round(a, 1, 0.2)), k === 3 ? 0.029 : 0.0195, pearl, 0.6, on());
    }
  o.gilt = false;
  // It was made for somebody with more head, and it goes where it likes.
  return piece(o, [[[0, low, -0.008], BONE.head, [0.05, 2.02, -0.035], 0.16, [0, 1.7, 0]]]);
}

// ------------------------------------------------------------------ on her hands

/** A hand's own directions: along the fingers, towards the thumb, and out of the palm. */
export function handOf(joints: readonly P3[], m: 1 | -1): { at: P3; d: P3; f: P3; q: P3; elbow: P3 } {
  const at = joints[m > 0 ? BONE.handL : BONE.handR] as P3;
  const elbow = joints[m > 0 ? BONE.foreL : BONE.foreR] as P3;
  const d = norm(sub(at, elbow));
  const f = norm(sub([0, 0, 1], mul(d, d[2])));
  const q = mul(cross(d, f), m);
  return { at, d, f, q, elbow };
}

/** Never let go of anything in its life. */
export function grip(joints: readonly P3[]): Piece {
  const o = fresh();
  const skin = tint('skinTan', 1.35);
  const pale = tint('skinPale', 1.2);
  const crease = tint('skinDeep', 0.95);
  const red = tint('madderBright', 1.0);
  const gold = tint('gold', 1.3);
  const blue = tint('indigo', 1.4);
  const cream = tint('oatPale', 1.05);
  const under = tint('skinDeep', 0.3);
  const list: Joint[] = [];
  // As big as hams, to begin with.
  const F = 1.56;
  for (const m of both) {
    const { at, d, f, q, elbow } = handOf(joints, m);
    const [hand, arm] = m > 0 ? [0, 1] : [2, 3];
    const go = (a: number, b: number, c: number): P3 => add(add(add(at, d, a * F), f, b * F), q, c * F);
    // The arm: rope under the skin, wound the way a rope is, and getting thicker the whole way down.
    const upper = add(elbow, d, 0.02);
    const wrist = go(0.012, 0, 0);
    const long = Math.hypot(...sub(wrist, upper));
    tube(o, {
      path: (v) => add(upper, sub(wrist, upper), v),
      length: long,
      radius: (v) => mix(0.078, 0.14, v ** 1.4) * (1 + 0.05 * Math.sin(v * 11)),
      gap: 0.0148,
      len: 0.074,
      spiral: 5.2,
      color: (a) => {
        const k = (((a / (Math.PI * 2)) * 6 + 60) % 1);
        return k < 0.3 ? red : k < 0.44 ? cream : k < 0.84 ? blue : cream;
      },
      glow: 0.17,
      cloth: tint('indigoDeep', 0.35),
      ord: (v) => 0.02 + 0.3 * v,
      hold: () => ({ a: arm }),
      sides: 10,
      steps: 5,
    });
    // A cuff, rolled back out of the way.
    tube(o, { path: (v) => go(-0.03 + 0.062 * v, 0, 0), length: 0.062 * F, radius: (v) => (0.1 + 0.026 * Math.sin(v * Math.PI)) * F, gap: 0.0145, len: 0.036, color: (_, v) => (v > 0.36 && v < 0.64 ? red : gold), glow: 0.26, cloth: tint('goldDeep', 0.42), ord: () => 0.34, hold: () => ({ a: hand }), sides: 14, steps: 3, gilt: 0.05 });
    // The back of it, and the heel.
    tube(o, {
      path: through([go(0.02, 0, 0.012), go(0.08, 0, -0.004), go(0.15, 0, 0.004), go(0.19, 0, 0.022)]),
      length: 0.18 * F,
      radius: (v) => mix(0.088, 0.112, sat(v * 1.6)) * (v > 0.86 ? 0.9 : 1) * F,
      gap: 0.0148,
      len: 0.06,
      up: q,
      squash: 0.72,
      color: (a, v) => (Math.sin(a * 5 + v * 4) > 0.9 ? crease : skin),
      glow: 0.2,
      cloth: under,
      ord: (v) => 0.36 + 0.2 * v,
      hold: () => ({ a: hand }),
      sides: 12,
      steps: 5,
    });
    // Four fingers, shut, and a thumb across them that isn't going anywhere either.
    const finger = (b: number, r: number, k: number, from: number): void => {
      const path = through([go(0.145, b * 0.94, -0.052 * k), go(0.208, b, -0.036 * k), go(0.238, b, 0.028 * k), go(0.2, b * 0.98, 0.094 * k), go(0.13, b * 0.94, 0.108 * k), go(0.085, b * 0.9, 0.076 * k)]);
      const length = lengthOf(path);
      tube(o, {
        path,
        length,
        radius: (v) => F * r * (1 - 0.13 * Math.abs(Math.sin(v * Math.PI * 3)) - (v > 0.93 ? 0.2 : 0)),
        gap: 0.0136,
        len: 0.053,
        color: (a, v) => (v < 0.1 ? pale : Math.abs(Math.sin(v * Math.PI * 3)) > 0.965 ? crease : Math.sin(a * 2 + 1) > 0.94 ? pale : skin),
        glow: 0.21,
        cloth: under,
        ord: (v) => from + 0.24 * v,
        hold: () => ({ a: hand }),
        up: f,
        sides: 9,
        steps: 12,
      });
      // Knuckles, and each of them has been in an argument.
      curl(o, go(0.186, b, -0.076 * k), norm(add(mul(q, -1), d, 0.5)), 0.038, red, 0.62, { a: hand });
    };
    [-0.081, -0.028, 0.027, 0.079].forEach((b, i) => finger(b, [0.0315, 0.0345, 0.035, 0.0325][i] as number, 1, 0.6 + 0.03 * i));
    const thumb = through([go(0.045, 0.095, 0.02), go(0.105, 0.142, 0.055), go(0.168, 0.11, 0.115), go(0.196, 0.035, 0.139), go(0.19, -0.02, 0.139)]);
    tube(o, { path: thumb, length: lengthOf(thumb), radius: (v) => F * 0.0385 * (1 - 0.1 * Math.abs(Math.sin(v * Math.PI * 2)) - (v > 0.92 ? 0.22 : 0)), gap: 0.0138, len: 0.055, color: (a, v) => (v > 0.84 && Math.sin(a) > 0.2 ? pale : skin), glow: 0.21, cloth: under, ord: (v) => 0.74 + 0.22 * v, hold: () => ({ a: hand }), up: f, sides: 9, steps: 9 });
    list.push([at, m > 0 ? BONE.handL : BONE.handR], [elbow, m > 0 ? BONE.foreL : BONE.foreR]);
  }
  return piece(o, list);
}

/** How much of it goes up her arms. The rest goes over the shoulder, and on up the side of the hood. */
export const CLIMBS = 0.62;

/**
 * How it gets on to her. In at the cuffs, round and round the sleeves, three threads to an arm, over the shoulders,
 * and up to wherever it is wanted. It lies on whatever she has on, so it is laid by feeling for that from outside.
 */
export function climb(like: Baked, joints: readonly P3[]): Piece {
  const o = fresh();
  o.fray = 0.15;
  const holds = holdsOf(like);
  const I = like.index;
  const plies = [mixTint('gold', 'goldDeep', 0.35, 1.05), tint('madderBright', 0.95), tint('indigoPale', 0.95)];
  const sides = new Map<number, number[]>([[1, []], [-1, []]]);
  for (let t = 0; t < I.length; t += 3) {
    const [a, b, c] = [I[t] as number, I[t + 1] as number, I[t + 2] as number];
    const x = (like.position[a * 3] as number) + (like.position[b * 3] as number) + (like.position[c * 3] as number);
    const y = like.position[a * 3 + 1] as number;
    if (y < 0.75 || [a, b, c].some((i) => (holds[i] as Hold).a === BONE.weapon)) continue;
    if (x > -0.1) (sides.get(1) as number[]).push(t);
    if (x < 0.1) (sides.get(-1) as number[]).push(t);
  }
  /** The first of her there is, coming in from there. */
  const feel = (m: number, from: P3, d: P3, far: number): { p: P3; n: P3; hold: Hold } | null => {
    let best = far;
    let hit: { p: P3; n: P3; hold: Hold } | null = null;
    for (const t of sides.get(m) as number[]) {
      const ids = [I[t] as number, I[t + 1] as number, I[t + 2] as number] as const;
      const a = corner(like.position, ids[0]);
      const e1 = sub(corner(like.position, ids[1]), a);
      const e2 = sub(corner(like.position, ids[2]), a);
      const p = cross(d, e2);
      const det = e1[0] * p[0] + e1[1] * p[1] + e1[2] * p[2];
      if (Math.abs(det) < 1e-9) continue;
      const s = sub(from, a);
      const u = (s[0] * p[0] + s[1] * p[1] + s[2] * p[2]) / det;
      if (u < 0 || u > 1) continue;
      const q = cross(s, e1);
      const v = (d[0] * q[0] + d[1] * q[1] + d[2] * q[2]) / det;
      if (v < 0 || u + v > 1) continue;
      const l = (e2[0] * q[0] + e2[1] * q[1] + e2[2] * q[2]) / det;
      if (l < 0 || l >= best) continue;
      const n = norm(add(add(mul(corner(like.normal, ids[0]), 1 - u - v), corner(like.normal, ids[1]), u), corner(like.normal, ids[2]), v));
      if (n[0] * d[0] + n[1] * d[1] + n[2] * d[2] > 0) continue;
      best = l;
      hit = { p: add(from, d, l), n, hold: holds[ids[u + v < 0.5 ? 0 : u > v ? 1 : 2]] as Hold };
    }
    return hit;
  };
  for (const m of both) {
    const [arm, fore, hand] = (m > 0 ? [BONE.armL, BONE.foreL, BONE.handL] : [BONE.armR, BONE.foreR, BONE.handR]).map((i) => joints[i] as P3) as [P3, P3, P3];
    const bone = through([hand, mul(add(hand, fore), 0.5), fore, mul(add(fore, arm), 0.5), arm]);
    plies.forEach((c, k) => {
      const lay: { p: P3; n: P3; hold: Hold; ord: number }[] = [];
      const put = (h: { p: P3; n: P3; hold: Hold } | null, ord: number): void => {
        if (h) lay.push({ ...h, ord });
      };
      const N = 40;
      for (let i = 0; i <= N; i++) {
        const v = i / N;
        const at = bone(0.1 + 0.86 * v);
        const along = norm(sub(bone(0.12 + 0.86 * v), bone(0.08 + 0.86 * v)));
        // Up and out is where the shoulder is, so that is where all three of them have to be by the end of it.
        const out = norm(cross(along, [0, 0, m]));
        const front = norm(cross(out, along));
        const a = ((1 - v) * 2.1 + (k / 3) * (1 - v) + (k - 1) * 0.07 * v) * Math.PI * 2 * m;
        const d = add(mul(out, Math.cos(a)), front, Math.sin(a));
        const s = Math.sign(out[0] * m + out[1]) || 1;
        put(feel(m, add(at, d, 0.17 * s), mul(d, -s), 0.17), 0.02 + CLIMBS * 0.96 * v);
      }
      for (let i = 1; i <= 14; i++) {
        const v = i / 14;
        const t = 0.2 + 1.08 * v;
        const d: P3 = [m * Math.cos(t), Math.sin(t), 0];
        const mid: P3 = [m * mix(0.12, 0.004, Math.min(1, v * 1.5)), mix(1.27, 1.56, Math.min(1, v * 1.3)), mix(0.02 + (k - 1) * 0.06, 0.03 + (k - 1) * 0.028, v)];
        put(feel(m, add(mid, d, 0.42), mul(d, -1), 0.42), CLIMBS + (0.97 - CLIMBS) * v);
      }
      // Two threads to a ply, one half a stitch behind the other.
      for (const w of [-1, 1]) {
        o.thread = o.fresh();
        for (let i = 0; i + 1 < lay.length; i++) {
          const [p, q] = [lay[i], lay[i + 1]] as [(typeof lay)[number], (typeof lay)[number]];
          const step = sub(q.p, p.p);
          const l = Math.hypot(...step);
          // Round the inside of the arm there is nothing to feel for.
          if (l > 0.12 || l < 0.004) continue;
          const n = norm(add(p.n, q.n));
          const side = norm(cross(n, step));
          const j = 0.9 + 0.2 * hash(i * 3 + k * 50 + w);
          const parts = Math.max(1, Math.round(l / 0.036));
          for (let e = 0; e < parts; e++)
            o.stitch(add(add(add(p.p, step, (e + 0.5 + 0.2 * w) / parts), side, 0.0062 * w), n, 0.0085), mul(step, 1.12 / parts), n, 0.0145, [c[0] * j, c[1] * j, c[2] * j], k === 0 ? 0.5 : 0.2, p.ord, p.hold);
        }
        o.thread = -1;
      }
      let had: [number, number] | null = null;
      lay.forEach((q, i) => {
        const next = lay[i + 1] ?? (lay[i - 1] as typeof q);
        const step = sub(next.p, q.p);
        const far = Math.hypot(...step) > 0.12;
        const side = norm(cross(q.n, step));
        const now: [number, number] = [-1, 1].map((w) => o.cloth(add(add(q.p, side, 0.0125 * w * (i + 1 < lay.length ? 1 : -1)), q.n, 0.003), q.n, mul(c, 0.3) as Rgb, q.ord, q.hold)) as [number, number];
        if (had) {
          o.tri(had[0], now[0], had[1]);
          o.tri(had[1], now[0], now[1]);
        }
        had = far ? null : now;
      });
    });
  }
  return piece(o, joints.map((j, i): Joint => [j, i, null, 0, j]));
}

/** How many little flames there are on each arm. */
const WICKS = 9;

/** Which bones of hers a corner of her own surface is fast to: the two that matter. */
export function holdsOf(b: Baked): Hold[] {
  return Array.from({ length: b.position.length / 3 }, (_, i) => {
    let [x, y, p, q] = [0, 0, -1, -1];
    for (let k = 0; k < 4; k++) {
      const [j, w] = [b.skinIndex[i * 4 + k] as number, b.skinWeight[i * 4 + k] as number];
      if (w > p) [y, q, x, p] = [x, p, j, w];
      else if (w > q) [y, q] = [j, w];
    }
    return { a: x, b: y, w: q > 0 ? q / (p + q) : 0 };
  });
}
export const corner = (a: Float32Array, i: number): P3 => [a[i * 3] as number, a[i * 3 + 1] as number, a[i * 3 + 2] as number];

/** What somebody's hands are said to be made of, from the fingertips back. */
interface Glove {
  /** How far up it goes, in metres; and how long and how far apart the stitches are. */
  top: number;
  row?: number;
  gap?: number;
  /** `at` is how far round. */
  color: (up: number, at: number, p: P3, h: number) => Rgb | null;
  glow: (up: number, at: number, p: P3) => number;
  /** So far up from the fingertips, and over which corner of whatever they have on already. */
  under: (up: number, i: number) => Rgb;
}

/** Sewn over her own hands, so that they do whatever hers do. The bones are her own. */
export function gloves(o: Pattern, like: Baked, joints: readonly P3[], g: Glove): void {
  const holds = holdsOf(like);
  const ARM = new Set<number>([BONE.armL, BONE.foreL, BONE.handL, BONE.armR, BONE.foreR, BONE.handR]);
  for (let i = BONE.indexL; i <= BONE.curlR; i++) ARM.add(i);
  const frames = [handOf(joints, 1), handOf(joints, -1)] as const;
  /** How far up from the fingertips, in metres. */
  const up = (p: P3): number => {
    const h = p[0] > 0 ? frames[0] : frames[1];
    const hand = -(sub(p, h.at)[0] * h.d[0] + sub(p, h.at)[1] * h.d[1] + sub(p, h.at)[2] * h.d[2]);
    return hand + 0.225;
  };
  const gap = g.gap ?? 0.0074;
  const row = g.row ?? 0.03;
  const I = like.index;
  const lanes = new Map<number, { ord: number; sew: () => void }[]>();
  let debt = 0;
  const ids2 = new Map<number, number>();
  const TOP = g.top;
  const ordOf = (u: number): number => 0.03 + 0.93 * sat(u / TOP);
  const cloth = (i: number): number => {
    const had = ids2.get(i);
    if (had !== undefined) return had;
    const p = corner(like.position, i);
    const n = corner(like.normal, i);
    const u = up(p);
    const id = o.cloth(add(p, n, 0.0035), n, g.under(u, i), ordOf(u), holds[i] as Hold);
    ids2.set(i, id);
    return id;
  };
  for (let t = 0; t < I.length; t += 3) {
    const ids = [I[t] as number, I[t + 1] as number, I[t + 2] as number] as const;
    if (!ids.every((i) => ARM.has((holds[i] as Hold).a) && (holds[i] as Hold).a !== BONE.weapon)) continue;
    const [a, b, c] = ids.map((i) => corner(like.position, i)) as [P3, P3, P3];
    const [ua, ub, uc] = [up(a), up(b), up(c)];
    if (Math.min(ua, ub, uc) > TOP) continue;
    o.tri(cloth(ids[0]), cloth(ids[1]), cloth(ids[2]));
    const lo = Math.min(ua, ub, uc);
    const hi = Math.max(ua, ub, uc);
    for (let k = Math.ceil(lo / row); k * row < hi; k++) {
      const y = k * row;
      const ends: P3[] = [];
      for (const [p, q, hp, hq] of [[a, b, ua, ub], [b, c, ub, uc], [c, a, uc, ua]] as const) if (hp <= y !== hq <= y) ends.push(add(p, sub(q, p), (y - hp) / (hq - hp)));
      const [e0, e1] = ends;
      if (!e0 || !e1) continue;
      const l = Math.hypot(...sub(e1, e0));
      debt += l / gap;
      while (debt >= 1) {
        debt -= 1;
        const nn = norm(add(add(corner(like.normal, ids[0]), corner(like.normal, ids[1])), corner(like.normal, ids[2])));
        const h = a[0] > 0 ? frames[0] : frames[1];
        const down = norm(sub(h.d, mul(nn, h.d[0] * nn[0] + h.d[1] * nn[1] + h.d[2] * nn[2])));
        const p = add(add(e0, sub(e1, e0), hash(o.count + lanes.size * 7 + t)), down, row * (0.5 * (hash(t + k) - 0.5)));
        const u = up(p);
        const at = Math.atan2(sub(p, h.at)[0] * h.q[0] + sub(p, h.at)[1] * h.q[1] + sub(p, h.at)[2] * h.q[2], sub(p, h.at)[2]);
        const c0 = g.color(u, at, p, hash(t + k * 5));
        if (!c0) continue;
        const glow = g.glow(u, at, p);
        const hold = holds[ids[((k % 3) + 3) % 3] as number] as Hold;
        const key = (a[0] > 0 ? 100 : 0) + Math.floor((at / (Math.PI * 2) + 0.5) * 26);
        const list = lanes.get(key) ?? [];
        if (list.length === 0) lanes.set(key, list);
        const j = 0.88 + 0.26 * hash(t * 3 + k);
        list.push({ ord: ordOf(u), sew: () => o.stitch(add(p, nn, 0.006), mul(down, row * 1.5), nn, gap * 1.9, [c0[0] * j, c0[1] * j, c0[2] * j], glow, ordOf(u), hold) });
      }
    }
  }
  for (const l of lanes.values()) {
    o.thread = o.fresh();
    for (const q of l.sort((x, y) => x.ord - y.ord)) q.sew();
  }
  o.thread = -1;
}

/**
 * Hands that have been in the fire so long they have stopped noticing: the same colours a poker goes, from
 * the fingertips back. Sewn over her own hands, so that they do whatever hers do. Her bones, and then a bone for each flame.
 */
export function hot(like: Baked, joints: readonly P3[]): Piece {
  const o = fresh();
  // White, straw, orange, cherry, and then the black it was before.
  const heat: readonly Rgb[] = [tint('goldPale', 1.7), tint('gold', 1.5), mixTint('gold', 'madderBright', 0.5, 1.45), tint('madderBright', 1.15), tint('madderDeep', 1.0), tint('madderDeep', 0.5)];
  // Each colour runs up into the next in tongues.
  const lick = (u: number, at: number, p: P3): number => u - 0.05 * (0.5 + 0.5 * Math.sin(at * 3 + u * 9)) - 0.03 * noise3(p[0] * 20, p[1] * 20, p[2] * 20);
  const TOP = 0.62;
  const ordOf = (u: number): number => 0.03 + 0.93 * sat(u / TOP);
  const frames = [handOf(joints, 1), handOf(joints, -1)] as const;
  gloves(o, like, joints, {
    top: TOP,
    color: (u, at, p) => heat[Math.min(5, Math.max(0, Math.floor(lick(u, at, p) / 0.1)))] as Rgb,
    glow: (u, at, p) => Math.max(0.1, 1.05 - lick(u, at, p) * 1.9),
    under: (u) => mul(heat[Math.min(5, Math.max(0, Math.floor(u / 0.11)))] as Rgb, 0.42) as Rgb,
  });
  // Sparks, of the sort that people are pleased to see.
  for (const m of both) {
    const { at, d, f, q } = m > 0 ? frames[0] : frames[1];
    for (let i = 0; i < 9; i++) {
      const a = i * 2.39996;
      const out = 0.12 + 0.07 * hash(i * 3 + m);
      sparkle(o, add(add(add(at, d, 0.14 - 0.045 * i), f, Math.cos(a) * out), q, Math.sin(a) * out), [0, 0, 1], 0.06 + 0.035 * hash(i * 5 + m), 0.4, { a: m > 0 ? BONE.handL : BONE.handR }, tint('oatPale', 1.6));
    }
  }
  // Little flames along the top of them, all of which burn upwards whatever her hands are doing.
  const bones = joints.length;
  const list: Joint[] = joints.map((j, i): Joint => [j, i, null, 0, j]);
  for (const m of both) {
    const { at, d, f, q } = m > 0 ? frames[0] : frames[1];
    for (let i = 0; i < WICKS; i++) {
      const far = [0.12, 0.09, 0.05, 0.0, -0.06, -0.12, -0.18, -0.25, -0.33][i] as number;
      const p = add(add(add(at, d, far), f, [0.03, -0.035, 0.01, 0.03, -0.03, 0.025, -0.02, 0.03, -0.01][i] as number), q, -0.03);
      const a = bones + (m > 0 ? 0 : WICKS) + i;
      const l = [0.24, 0.27, 0.32, 0.27, 0.29, 0.23, 0.24, 0.19, 0.17][i] as number;
      const bend = i & 1 ? 1 : -1;
      for (const [k, w, c, c2, z] of [[1, 0.042, heat[2], heat[3], 0], [0.62, 0.026, heat[0], heat[1], 0.016]] as const) {
        const pts: P3[] = [p, [p[0] + bend * 0.02 * k, p[1] + l * 0.34 * k, p[2] + z], [p[0] - bend * 0.022 * k, p[1] + l * 0.7 * k, p[2] + z], [p[0] + bend * 0.014 * k, p[1] + l * k, p[2] + z]];
        leaf(o, {
          ...spineOf(pts, [0, 0, 1]),
          wide: (v) => w * Math.sin(Math.min(1, v / 0.28 + 0.35) * 1.5708) * (v < 0.28 ? 1 : (1 - (v - 0.28) / 0.72) ** 0.9) + 0.002,
          cup: 0.2,
          gap: 0.0105,
          len: 0.05,
          color: (u, v) => (Math.max(Math.abs(u), v) < 0.55 ? (c as Rgb) : (c2 as Rgb)),
          glow: () => (k === 1 ? 0.8 : 1.25),
          cloth: mixTint('madderBright', 'gold', 0.3, 0.6),
          ord: (v) => Math.min(0.97, ordOf(0.19 - far) + 0.12 * v),
          hold: () => ({ a }),
          flutter: (v) => 0.05 * v * v,
          steps: 5,
          ...(k === 1 ? { gilt: 0.02 } : {}),
        });
      }
      list.push([p, far > -0.08 ? (m > 0 ? BONE.handL : BONE.handR) : m > 0 ? BONE.foreL : BONE.foreR, add(p, [0, 1, 0], l), 2]);
    }
  }
  return piece(o, list);
}

// ------------------------------------------------------------------ on her back

/** He once carried a church. It was a she, and it was a bell; and it was only as far as the next field. */
export function church(): Piece {
  const o = fresh();
  const wall = mixTint('oatPale', 'stonePale', 0.35, 1.0);
  const quoin = tint('oatPale', 1.15);
  const joint = mixTint('stone', 'indigoPale', 0.35, 1.0);
  const red = mixTint('madder', 'madderBright', 0.62, 1.1);
  const deep = tint('madderDeep', 1.25);
  const blue = tint('indigo', 1.35);
  const night = tint('indigo', 0.8);
  const gold = tint('gold', 1.35);
  const pane = tint('goldPale', 1.6);
  const under = tint('indigoDeep', 0.34);
  const PACK = 0;
  const pack = (): Hold => ({ a: PACK });
  const [Z0, Z1] = [-0.235, -0.575];
  const [FLOOR, EAVES, RIDGE] = [0.84, 1.26, 1.56];
  const WIDE = 0.5;
  const TOWER = 0.165;
  const [T0, T1] = [-0.225, -0.63];
  const TOP = 1.93;
  const ordOf = (y: number): number => 0.03 + 0.66 * sat((y - FLOOR) / (TOP - FLOOR));
  /** Walls with a course of blue now and then, and a lit window wherever there is one. */
  const windows = (list: readonly (readonly [number, number, number, number])[], w: number, h: number) => (u: number, v: number): 'pane' | 'lead' | 'frame' | null => {
    for (const [cu, v0, half, tall] of list) {
      const x = (u - cu) * w;
      const y = (v - v0) * h;
      const top = tall - half;
      const over = y > top ? Math.hypot(x, (y - top) * 0.9) : Math.abs(x);
      if (y < -0.026 || over > half + 0.024 || y > tall + 0.03) continue;
      if (y < 0 || over > half) return 'frame';
      return Math.abs(x) < 0.0075 || Math.abs((y % 0.062) - 0.031) < 0.0068 ? 'lead' : 'pane';
    }
    return null;
  };
  const side = (at: P3, u: P3, h: number, list: readonly (readonly [number, number, number, number])[]): void => {
    const w = Math.hypot(...u);
    const lit = windows(list, w, h);
    panel(o, {
      at, u, v: [0, h, 0], gap: 0.0165, len: 0.066,
      color: (a, b) => {
        const k = lit(a, b);
        if (k) return k === 'pane' ? pane : k === 'lead' ? night : quoin;
        const course = Math.floor((b * h) / 0.066);
        const brick = (((a * w) / 0.12 + (course & 1) * 0.5 + 40) % 1) < 0.1;
        return a * w < 0.028 || (1 - a) * w < 0.028 ? (course & 1 ? quoin : joint) : brick || (b * h) % 0.066 < 0.0135 ? joint : wall;
      },
      glow: (a, b) => (lit(a, b) === 'pane' ? 0.95 : 0.15),
      cloth: under,
      ord: (_, b) => ordOf(at[1] + b * h),
      hold: pack,
    });
  };
  const H = EAVES - FLOOR;
  // Back and front of it, with the tower in the middle, and the two ends.
  const NAVE: readonly (readonly [number, number, number, number])[] = [[0.18, 0.3, 0.036, 0.19], [0.82, 0.3, 0.036, 0.19]];
  side([WIDE, FLOOR, Z1], [-2 * WIDE, 0, 0], H, NAVE);
  side([-WIDE, FLOOR, Z0], [2 * WIDE, 0, 0], H, []);
  for (const m of both) {
    const x = m * WIDE;
    const deepness = Z0 - Z1;
    side(m > 0 ? [x, FLOOR, Z0] : [x, FLOOR, Z1], [0, 0, m > 0 ? -deepness : deepness], H, [[0.5, 0.28, 0.05, 0.24]]);
    // The gable over it.
    panel(o, {
      at: m > 0 ? [x, EAVES, Z0] : [x, EAVES, Z1], u: [0, 0, m > 0 ? -deepness : deepness], v: [0, RIDGE - EAVES, 0], gap: 0.0165, len: 0.066,
      color: (a, b) => (Math.hypot((a - 0.5) * deepness, (b - 0.3) * 0.3) < 0.036 ? pane : (b * 0.3) % 0.066 < 0.0135 ? joint : wall),
      cut: (a, b) => Math.abs(a - 0.5) * 2 < 1.02 - b,
      cloth: under, ord: (_, b) => ordOf(EAVES + b * 0.3), hold: pack, steps: [6, 6],
    });
  }
  // The roof: red tiles, each course lapped over the one below, and a cord along the ridge.
  const zr = (Z0 + Z1) / 2;
  for (const m of both) {
    const z = m > 0 ? Z0 + 0.035 : Z1 - 0.035;
    const long = 2 * WIDE + 0.07;
    const pitch: P3 = [0, RIDGE + 0.012 - EAVES + 0.03, zr - z];
    const l = Math.hypot(...pitch);
    panel(o, {
      at: [m > 0 ? -long / 2 : long / 2, EAVES - 0.03, z], u: [m > 0 ? long : -long, 0, 0], v: pitch, gap: 0.0172, len: 0.05, run: 'v', thick: 1.75,
      color: (a, b) => {
        const row = Math.floor((b * l) / 0.054);
        const tile = ((a * long) / 0.062 + (row & 1) * 0.5 + 40) % 1;
        return (b * l) % 0.054 < 0.011 || tile < 0.12 ? deep : hash(row * 31 + Math.floor((a * long) / 0.062 + (row & 1) * 0.5)) > 0.84 ? mixTint('madderBright', 'gold', 0.25, 1.1) : red;
      },
      glow: () => 0.17, cloth: tint('madderDeep', 0.4), ord: (_, b) => ordOf(EAVES + b * 0.3) + 0.04, hold: pack,
      cut: (a) => Math.abs(a - 0.5) * long > TOWER - 0.03,
      steps: [12, 2],
    });
    const eave = [-1, -0.36, 0.36, 1].map((k): P3 => [k * (long / 2), EAVES - 0.034, z + m * 0.004]);
    gild(o, eave.slice(0, 2), [0, 0.3, m], 0.05, 0.4, pack());
    gild(o, eave.slice(2), [0, 0.3, m], 0.05, 0.4, pack());
  }
  for (const m of both) line(o, [[m * (TOWER - 0.01), RIDGE + 0.02, zr], [m * (WIDE + 0.04), RIDGE + 0.02, zr]], 0.034, gold, 0.3, 0.46, pack(), [0, 1, 0]);
  // The tower. A door in the back of it, a round window over that, and a bell at the top, which doesn't work.
  const TH = TOP - FLOOR;
  const door = (u: number, v: number): boolean => {
    const [x, y] = [(u - 0.5) * 2 * TOWER, v * TH];
    return y < 0.17 ? Math.abs(x) < 0.074 : Math.hypot(x, y - 0.17) < 0.074;
  };
  const belfry = (w: number) => (u: number, v: number): boolean => {
    const [x, y] = [(u - 0.5) * w, v * TH - 0.86];
    return y > 0 && (y < 0.1 ? Math.abs(x) < 0.062 : Math.hypot(x, y - 0.1) < 0.062);
  };
  const tower = (at: P3, u: P3, front: boolean): void => {
    const w = Math.hypot(...u);
    const open = belfry(w);
    panel(o, {
      at, u, v: [0, TH, 0], gap: 0.0158, len: 0.062,
      color: (a, b) => {
        const [x, y] = [(a - 0.5) * w, b * TH];
        if (front && door(a, b)) return Math.abs((y % 0.1) - 0.05) < 0.0095 ? gold : Math.abs((x * 40) % 1) < 0.2 ? deep : red;
        if (front && door(0.5 + (a - 0.5) * 0.8, b * 0.9)) return quoin;
        if (open(0.5 + (a - 0.5) * 0.74, (b * TH - 0.02) / TH)) return quoin;
        if (front) {
          const r = Math.hypot(x, y - 0.5);
          if (r < 0.09) return r > 0.072 ? quoin : r < 0.018 ? red : Math.abs(Math.sin(Math.atan2(y - 0.5, x) * 3)) < 0.22 ? night : pane;
        }
        const course = Math.floor(y / 0.066);
        if (Math.abs(y - 0.76) < 0.014 || y > TH - 0.03) return quoin;
        return Math.abs(x) > w / 2 - 0.026 ? (course & 1 ? quoin : joint) : y % 0.066 < 0.0135 || ((x / 0.11 + (course & 1) * 0.5 + 40) % 1) < 0.1 ? joint : wall;
      },
      glow: (a, b) => (front && Math.hypot((a - 0.5) * w, b * TH - 0.5) < 0.072 ? 0.95 : 0.15),
      cut: (a, b) => !open(a, b),
      cloth: under, ord: (_, b) => ordOf(FLOOR + b * TH), hold: pack, steps: [9, 27],
    });
  };
  tower([TOWER, FLOOR, T1], [-2 * TOWER, 0, 0], true);
  tower([-TOWER, FLOOR, T0], [2 * TOWER, 0, 0], false);
  tower([TOWER, FLOOR, T0], [0, 0, T1 - T0], false);
  tower([-TOWER, FLOOR, T1], [0, 0, T0 - T1], false);
  const mz = (T0 + T1) / 2;
  tube(o, { path: (v) => [0, FLOOR + 0.99 - 0.14 * v, mz], length: 0.14, radius: (v) => 0.018 + 0.05 * sat(v * 1.1) ** 1.8 + (v > 0.86 ? 0.014 : 0), gap: 0.0115, len: 0.042, color: (_, v) => (v > 0.8 ? gold : tint('goldDeep', 1.5)), glow: 0.32, cloth: tint('goldDeep', 0.45), ord: () => 0.62, hold: () => ({ a: 4 }), sides: 10, steps: 5 });
  // Up it goes: blue slates, eight sides to it, a gold cord down every corner, and a cock on the top that has never been right.
  const APEX = 2.82;
  const spire = (v: number): Hold => (v < 0.34 ? between(v, PACK, 1, 0.02, 0.2) : v < 0.66 ? between(v, 1, 2, 0.34, 0.5) : between(v, 2, 3, 0.66, 0.8));
  const radius = (v: number): number => 0.226 * (1 - v) ** 1.06 + 0.036 * (1 - sat(v * 9)) + 0.007;
  tube(o, {
    path: (v) => [0, mix(TOP - 0.01, APEX, v), mz],
    length: APEX - TOP,
    radius: (v) => radius(v),
    gap: 0.0155,
    len: 0.046,
    color: (a, v) => {
      const eighth = Math.abs((((a / (Math.PI * 2)) * 8 + 40.5) % 1) - 0.5) * 2;
      if (eighth > 0.9 - 0.12 * v) return gold;
      const row = Math.floor(v * 19);
      return (v * 19) % 1 < 0.22 ? night : row % 5 === 2 ? tint('indigoPale', 1.0) : blue;
    },
    glow: 0.17,
    cloth: under,
    ord: (v) => mix(0.66, 0.95, v),
    hold: spire,
    sides: 16,
    steps: 16,
    gilt: 0.17,
  });
  const top: P3 = [0, APEX, mz];
  tube(o, { path: (v) => add(top, [0, 1, 0], -0.02 + 0.16 * v), length: 0.16, radius: (v) => 0.007 + 0.024 * Math.max(0, Math.sin(v * Math.PI * 2.4)) * (v < 0.42 ? 1 : 0), gap: 0.0085, len: 0.034, color: () => gold, glow: 0.4, cloth: tint('goldDeep', 0.5), ord: () => 0.95, hold: () => ({ a: 3 }), sides: 7, steps: 8 });
  // The cock: a body, a tail, a comb and a beak.
  const bird = (pts: readonly P3[], w: (v: number) => number, c: Rgb): void => leaf(o, { ...spineOf(pts.map((p) => add(add(top, [0, 0.14, 0]), p)), [0, 0, 1]), wide: w, gap: 0.0088, len: 0.034, color: () => c, glow: () => 0.42, cloth: tint('goldDeep', 0.5), ord: () => 0.965, hold: () => ({ a: 3 }), steps: 4 });
  bird([[-0.1, 0.045, 0], [-0.02, 0.02, 0], [0.055, 0.062, 0], [0.075, 0.115, 0]], (v) => 0.026 + 0.02 * Math.sin(v * Math.PI), gold);
  for (let k = 0; k < 4; k++) bird([[-0.07, 0.04, 0], [-0.13, 0.08 + 0.022 * k, 0], [-0.165 + 0.018 * k, 0.03 + 0.055 * k, 0]], (v) => 0.013 * (1 - v * 0.6), k & 1 ? red : gold);
  bird([[0.058, 0.118, 0], [0.078, 0.15, 0], [0.096, 0.138, 0]], () => 0.012, red);
  bird([[0.085, 0.112, 0], [0.125, 0.1, 0]], (v) => 0.012 * (1 - v), tint('goldPale', 1.4));
  // Rope: over each shoulder, and round the middle, as anybody would tie on a church.
  const rope = tint('raffiaDark', 1.3);
  const strand = tint('raffiaPale', 1.05);
  const tie = (pts: readonly P3[], hold: Hold): void => {
    const path = through(pts);
    const length = lengthOf(path);
    tube(o, { path, length, radius: () => 0.0205, gap: 0.0098, len: 0.042, spiral: 26, color: (a) => (Math.sin(a * 3) > 0 ? rope : strand), glow: 0.14, cloth: tint('raffiaDark', 0.35), ord: () => 0.05, hold: () => hold, sides: 7, steps: Math.round(length / 0.05), up: [0.2, 0.3, 1] });
  };
  for (const m of both) tie([[m * 0.13, 1.18, -0.24], [m * 0.15, 1.38, -0.17], [m * 0.165, 1.435, -0.01], [m * 0.16, 1.34, 0.14], [m * 0.17, 1.16, 0.2], [m * 0.24, 0.98, 0.16], [m * 0.31, 0.95, -0.02], [m * 0.28, 0.96, -0.2]], { a: 5 });
  tie([[-0.27, 1.1, 0.1], [-0.16, 1.09, 0.2], [0, 1.085, 0.235], [0.16, 1.09, 0.2], [0.27, 1.1, 0.1]], { a: 5 });
  const back: P3 = [0, 1.12, -0.21];
  return piece(o, [
    [back, BONE.chest, [0, 1.95, -0.42], 0.1],
    [[0, TOP, mz], mine(0), [0, 2.24, mz], 0.14],
    [[0, 2.24, mz], mine(1), [0, 2.53, mz], 0.2],
    [[0, 2.53, mz], mine(2), [0, 2.95, mz], 0.26],
    [[0, FLOOR + 0.99, mz], mine(0), [0, FLOOR + 0.8, mz], 0.7],
    [back, BONE.chest, null, 0, [0, 1.2, 0], true],
  ]);
}

// ------------------------------------------------------------------ on her feet

/** How many waves there are round her, how many rings on the water, and how many fish. */
export const WAVES = 13;
export const RINGS = 3;
export const FISH = 3;

/** The river, come with her. Its bones: the rings, then the waves, then the fish; each stood at the middle of nothing, looking at +z. */
export function river(): Piece {
  const o = fresh();
  const dark = tint('indigo', 0.95);
  const blue = tint('indigo', 1.55);
  const pale = tint('indigoPale', 1.3);
  const foam = tint('oatPale', 1.25);
  const gold = tint('gold', 1.35);
  const red = tint('madderBright', 1.15);
  const cloth = tint('indigoDeep', 0.42);
  // It comes at her, and thinks better of it, and goes by on both sides. Every row is the way some of it went.
  const POST = 0.235;
  const ring = (r: number): number => (r < 0.56 ? 0 : r < 0.86 ? 1 : 2);
  const across = (way: number, z: number): number => {
    let x = Math.max(way, POST * 0.6);
    for (let i = 0; i < 7; i++) x = Math.max(way, way + (POST * POST * x) / Math.max(0.03, x * x + z * z));
    return x;
  };
  const ahead = (way: number): number => 0.98 * Math.sqrt(Math.max(0, 1 - (way / 0.94) ** 2));
  const behind = (way: number): number => 1.62 * Math.sqrt(Math.max(0, 1 - (way / 0.94) ** 2)) ** 0.8;
  const lift = (x: number, z: number): number => 0.02 + 0.02 * (0.5 + 0.5 * Math.sin(Math.hypot(x, z * 0.8) * 17));
  const out = (x: number, z: number): number => 0.04 + 0.86 * Math.min(1, Math.hypot(x, z * (z < 0 ? 0.68 : 1)) / 1.12);
  const ROWS = 41;
  for (const m of both)
    for (let j = 0; j < ROWS; j++) {
      const way = 0.012 + j * 0.0215;
      // No two of them get as far as each other.
      const [front, back] = [ahead(way) * (0.84 + 0.2 * hash(j * 7 + (m > 0 ? 3 : 5))), behind(way) * (0.7 + 0.36 * hash(j * 11 + (m > 0 ? 1 : 9)))];
      const n = Math.max(2, Math.round((front + back) / 0.084));
      o.thread = o.fresh();
      for (let i = 0; i < n; i++) {
        const z = mix(front, -back, (i + (j & 1) * 0.5) / n);
        const [x0, x1] = [across(way, z + 0.03), across(way, z - 0.03)];
        const x = (x0 + x1) / 2;
        const r = Math.hypot(x, z);
        const d = norm([m * (x1 - x0), lift(x1, z - 0.03) - lift(x0, z + 0.03), -0.06]);
        // White where it has been made to go round, and light on the rest of it in broken lines.
        const lit = noise3(z * 2.6, way * 13, m * 3);
        const c = r < POST + 0.075 && z > -0.12 ? foam : lit > 0.3 && j % 3 !== 0 ? pale : lit < -0.34 ? dark : j % 4 === 0 ? dark : blue;
        const v = 0.86 + 0.28 * hash(o.count);
        o.stitch([m * x, lift(x, z), z], mul(d, 0.098), [0, 1, 0], 0.032, [c[0] * v, c[1] * v, c[2] * v], c === foam ? 0.4 : 0.17, out(x, z), { a: ring(r) });
      }
    }
  o.thread = -1;
  const [WIDE, LONG] = [11, 18];
  for (const m of both) {
    const ids = Array.from({ length: WIDE + 1 }, (_, j) => {
      const way = 0.004 + (0.85 * j) / WIDE;
      return Array.from({ length: LONG + 1 }, (_, i) => {
        const z = mix(ahead(way) * 0.86, -behind(way) * 0.74, i / LONG);
        const x = across(way, z);
        return o.cloth([m * x, lift(x, z) - 0.009, z], [0, 1, 0], cloth, out(x, z), { a: ring(Math.hypot(x, z)) });
      });
    });
    for (let j = 0; j < WIDE; j++)
      for (let i = 0; i < LONG; i++) {
        const [a, b] = [(ids[j] as number[])[i] as number, (ids[j] as number[])[i + 1] as number];
        const [c, d] = [(ids[j + 1] as number[])[i] as number, (ids[j + 1] as number[])[i + 1] as number];
        if (m > 0) {
          o.tri(a, c, d);
          o.tri(a, d, b);
        } else {
          o.tri(a, d, c);
          o.tri(a, b, d);
        }
      }
  }
  // Waves, standing up and curling over, the way they are in church windows.
  for (let i = 0; i < WAVES; i++) {
    const a = RINGS + i;
    const start = 0.2 + 0.4 * ((i * 0.618) % 1);
    const big = 0.86 + 0.3 * hash(i + 2);
    const lean = (hash(i * 3) - 0.5) * 0.08;
    const pts: P3[] = [[0, 0, -0.04], [lean * 0.3, 0.13 * big, -0.012], [lean * 0.7, 0.245 * big, 0.05], [lean, 0.29 * big, 0.135], [lean, 0.248 * big, 0.2]];
    leaf(o, {
      ...spineOf(pts, [0, 0.35, 1]),
      wide: (v) => mix(0.155, 0.105, sat(v * 1.5)) * (v > 0.6 ? 1 - 0.55 * ((v - 0.6) / 0.4) ** 1.6 : 1),
      cup: -0.16,
      gap: 0.0155,
      len: 0.07,
      color: (u, v) => {
        const band = v + 0.1 * u * u;
        return band > 0.84 ? foam : band > 0.72 ? pale : Math.abs(((band * 7.2) % 1) - 0.5) < 0.12 ? pale : band > 0.3 ? blue : dark;
      },
      glow: (_, v) => (v > 0.84 ? 0.42 : 0.17),
      cloth,
      ord: (v) => start + 0.32 * v,
      hold: () => ({ a }),
      flutter: (v) => 0.012 * v * v,
      edge: pale,
      edgeWidth: 0.017,
      steps: 7,
      gilt: 0.036,
    });
    // Drops off the end of it, tied on with a knot.
    for (let k = 0; k < 7; k++) {
      const u = (k - 3) / 3;
      const p: P3 = [lean + u * 0.075, 0.236 * big - 0.03 * (k & 1), 0.215 + 0.014 * (k & 1)];
      for (let q = 0; q < 2; q++) o.stitch(p, q ? [0.03, 0, 0] : [0, 0.034, 0], [0, 0.3, 1], 0.025, foam, 0.42, start + 0.34, { a });
    }
  }
  for (let i = 0; i < FISH; i++) {
    const a = RINGS + WAVES + i;
    const [c, e] = i === 1 ? [gold, red] : [red, gold];
    leaf(o, { ...spineOf([[0, 0, 0.13], [0, 0.006, 0.03], [0, 0, -0.09]], [1, 0.12, 0]), wide: (v) => 0.046 * Math.sin(Math.PI * (0.1 + 0.86 * v)) ** 0.8 + 0.002, cup: -0.5, gap: 0.0092, len: 0.034, slant: 0.7, color: (_, v) => (v < 0.17 ? tint('goldPale', 1.3) : Math.abs(((v * 6) % 1) - 0.5) < 0.17 ? e : c), glow: () => 0.36, cloth: tint('madderDeep', 0.5), ord: (v) => 0.72 + 0.1 * v, hold: () => ({ a }), steps: 6 });
    for (const m of both) leaf(o, { ...spineOf([[0, 0, -0.082], [0, m * 0.045, -0.15]], [1, 0, 0]), wide: (v) => 0.012 + 0.018 * v, gap: 0.0092, len: 0.036, color: () => e, glow: () => 0.36, cloth: tint('madderDeep', 0.5), ord: () => 0.84, hold: () => ({ a }), steps: 2 });
    for (const m of both) o.stitch([m * 0.031, 0.01, 0.1], [0, 0.014, 0], [m, 0, 0.3], 0.013, tint('crow', 0.5), -0.01, 0.84, { a });
  }
  const nothing: P3 = [0, 0, 0];
  return piece(o, Array.from({ length: RINGS + WAVES + FISH }, (): Joint => [nothing, BONE.hips]));
}

/** Seven fields to a step. They were somebody else's boots. */
export function strides(joints: readonly P3[]): Piece {
  const o = fresh();
  const red = mixTint('madder', 'madderBright', 0.72, 1.12);
  const deep = tint('madderDeep', 1.15);
  const gold = tint('gold', 1.35);
  const pale = tint('goldPale', 1.35);
  const blue = tint('indigo', 1.4);
  const sole = tint('bark', 0.9);
  const under = tint('madderDeep', 0.42);
  const list: Joint[] = [];
  for (const m of both) {
    const [ankle, shin] = [joints[m > 0 ? BONE.footL : BONE.footR] as P3, joints[m > 0 ? BONE.shinL : BONE.shinR] as P3];
    const [foot, leg, toe] = m > 0 ? [0, 1, 2] : [3, 4, 5];
    const s = (x: number, y: number, z: number): P3 => [ankle[0] + m * x, y, z];
    // The leg of it, wrinkled at the ankle.
    tube(o, {
      path: through([s(0, 0.07, -0.005), s(0, 0.2, 0.0), s(0, 0.4, 0.01)]),
      length: 0.33,
      radius: (v) => mix(0.088, 0.108, v) * (1 + 0.08 * Math.sin(v * 34) * (1 - v)),
      gap: 0.0128,
      len: 0.05,
      color: (a, v) => (Math.sin(v * 34) < -0.55 && v < 0.55 ? deep : Math.sin(a * 4 + 0.7) > 0.965 ? gold : red),
      glow: 0.19,
      cloth: under,
      ord: (v) => 0.36 + 0.3 * v,
      hold: (v) => between(v, foot, leg, 0.1, 0.4),
      sides: 12,
      steps: 8,
    });
    // Turned over at the top as wide as a bucket, and pinked.
    const TEETH = 9;
    for (let i = 0; i < TEETH; i++) {
      const a = (i / TEETH) * Math.PI * 2;
      const d: P3 = [Math.sin(a), 0, Math.cos(a)];
      leaf(o, {
        ...spineOf([add(s(0, 0.395, 0.01), d, 0.1), add(s(0, 0.418, 0.01), d, 0.152), add(s(0, 0.35, 0.01), d, 0.19), add(s(0, 0.255, 0.01), d, 0.212)], add(d, [0, 0.5, 0])),
        wide: (v) => (v < 0.7 ? mix(0.044, 0.079, v / 0.7) : 0.079 * (1 - ((v - 0.7) / 0.3) ** 1.5)) + 0.003,
        cup: -0.14,
        gap: 0.0125,
        len: 0.05,
        color: (u, v) => (v > 0.66 && Math.abs(u) < 0.36 ? pale : v < 0.24 ? deep : i % 2 ? blue : mixTint('indigo', 'indigoPale', 0.4, 1.3)),
        glow: () => 0.2,
        cloth: tint('indigoDeep', 0.4),
        ord: (v) => 0.66 + 0.24 * v,
        hold: () => ({ a: leg }),
        flutter: (v) => 0.012 * v * v,
        edge: gold,
        edgeWidth: 0.017,
        steps: 6,
        gilt: 0.036,
      });
    }
    // The foot: a good long one, that turns up at the end and has a bobble on it.
    const path = through([s(0, 0.075, -0.105), s(0, 0.08, -0.03), s(0.002, 0.075, 0.09), s(0.01, 0.07, 0.24), s(0.02, 0.105, 0.38), s(0.028, 0.22, 0.455), s(0.03, 0.325, 0.4), s(0.028, 0.31, 0.325)]);
    const length = lengthOf(path);
    tube(o, {
      path,
      length,
      radius: (v) => (v < 0.08 ? mix(0.05, 0.078, v / 0.08) : v < 0.4 ? 0.082 : mix(0.082, 0.013, ((v - 0.4) / 0.6) ** 0.8)),
      gap: 0.0122,
      len: 0.05,
      up: [1, 0, 0],
      color: (a, v) => (Math.sin(a) < -2 ? deep : v > 0.8 ? gold : v > 0.42 && Math.abs(((v * 15) % 1) - 0.5) < 0.17 ? gold : v < 0.12 ? deep : red),
      glow: 0.2,
      cloth: under,
      ord: (v) => 0.04 + 0.32 * v,
      hold: (v) => between(v, foot, toe, 0.56, 0.72),
      sides: 11,
      steps: 20,
    });
    const end = s(0.028, 0.292, 0.315);
    for (let i = 0; i < 16; i++) {
      const y = 1 - (i + 0.5) / 8;
      const r = Math.sqrt(1 - y * y);
      const d: P3 = [Math.sin(i * 2.4) * r, y, Math.cos(i * 2.4) * r];
      o.stitch(add(end, d, 0.034), mul(d, 0.064), norm(cross(d, [0.3, 1, 0.2])), 0.026, i % 3 ? pale : red, 0.42, 0.38, { a: toe });
    }
    // Soles you could cross a county in.
    tube(o, { path: through([s(0, 0.018, -0.115), s(0, 0.016, 0.03), s(0.004, 0.016, 0.2), s(0.012, 0.026, 0.29)]), length: 0.41, radius: (v) => 0.089 * Math.sin(Math.PI * (0.14 + 0.78 * v)) ** 0.42, gap: 0.0125, len: 0.05, squash: 0.24, up: [0, 1, 0], color: (a) => (Math.abs(Math.sin(a)) < 0.3 ? gold : sole), glow: 0.14, cloth: tint('bark', 0.4), ord: (v) => 0.02 + 0.14 * v, hold: () => ({ a: foot }), sides: 12, steps: 7 });
    // And whoever they were made for had put how many on the side.
    const n: P3 = [m, 0, 0];
    const face = (y: number, z: number): P3 => s(0.112, y, z);
    line(o, [face(0.37, 0.05), face(0.372, -0.032)], 0.02, pale, 0.5, 0.8, { a: leg }, n, 0.03);
    line(o, [face(0.37, -0.032), face(0.3, 0.004), face(0.235, 0.018)], 0.02, pale, 0.5, 0.82, { a: leg }, n, 0.03);
    list.push([ankle, m > 0 ? BONE.footL : BONE.footR, null, 0, [ankle[0], 0, ankle[2]]]);
    list.push([shin, m > 0 ? BONE.shinL : BONE.shinR, null, 0, [ankle[0], 0, ankle[2]]]);
    list.push([s(0.012, 0.09, 0.27), mine(foot), s(0.028, 0.31, 0.42), 0.34]);
  }
  return piece(o, list);
}

/** You could hear her coming from the bridge. */
export function hooves(joints: readonly P3[]): Piece {
  const o = fresh();
  const horn = mixTint('crow', 'indigo', 0.35, 1.1);
  const shine = tint('indigoPale', 0.75);
  const gold = tint('gold', 1.45);
  const bay = mixTint('moorit', 'ginger', 0.4, 1.25);
  const dark = tint('bark', 0.95);
  const cream = tint('oatPale', 1.2);
  const straw = tint('goldPale', 1.05);
  const red = tint('madderBright', 1.1);
  const list: Joint[] = [];
  for (const m of both) {
    const [ankle, shin] = [joints[m > 0 ? BONE.footL : BONE.footR] as P3, joints[m > 0 ? BONE.shinL : BONE.shinR] as P3];
    const [foot, leg] = m > 0 ? [0, 1] : [2, 3];
    const at = (x: number, y: number, z: number): P3 => [ankle[0] + x, y, z];
    const c = 0.034;
    tube(o, { path: (v) => at(0, 0.002 + 0.03 * v, c), length: 0.03, radius: () => 0.137, gap: 0.0115, len: 0.02, color: () => gold, glow: 0.42, cloth: tint('goldDeep', 0.5), ord: () => 0.03, hold: () => ({ a: foot }), sides: 18, steps: 1, gilt: 0.03 });
    tube(o, {
      path: (v) => at(0, 0.022 + 0.15 * v, c),
      length: 0.145,
      radius: (v) => mix(0.131, 0.086, v ** 0.9),
      gap: 0.0118,
      len: 0.046,
      color: (a) => (Math.sin(a * 2 + 0.5) > 0.86 ? shine : horn),
      glow: 0.15,
      cloth: tint('crow', 0.4),
      ord: (v) => 0.05 + 0.16 * v,
      hold: () => ({ a: foot }),
      sides: 16,
      steps: 2,
    });
    tube(o, { path: through([at(0, 0.13, 0.005), at(0, 0.28, 0.0), at(0, 0.5, 0.01)]), length: 0.37, radius: (v) => mix(0.074, 0.094, v), gap: 0.0122, len: 0.05, spiral: 0.6, color: (a, v) => (v < 0.3 ? cream : noise3(a * 2, v * 7, m) > 0.35 ? dark : bay), glow: 0.16, cloth: tint('bark', 0.45), ord: (v) => 0.2 + 0.3 * v, hold: (v) => between(v, foot, leg, 0.05, 0.3), sides: 10, steps: 6 });
    // A frill, over the top of that, for one that people come to see.
    edging(o, (v) => at(Math.sin(v * Math.PI * 2) * 0.098, 0.322, Math.cos(v * Math.PI * 2) * 0.098 + 0.002), (v) => norm([Math.sin(v * Math.PI * 2), 0.75, Math.cos(v * Math.PI * 2)]), (v) => norm([Math.sin(v * Math.PI * 2), -0.6, Math.cos(v * Math.PI * 2)]), 0.085, () => 0.5, () => ({ a: leg }));
    // Feathers: two rows of them, down over the top of the hoof, and out.
    for (let row = 0; row < 2; row++)
      for (let i = 0; i < 15; i++) {
        const a = ((i + row * 0.5) / 15) * Math.PI * 2;
        const back = 0.5 - 0.5 * Math.cos(a);
        const d: P3 = [Math.sin(a), 0, Math.cos(a)];
        const top = at(0, 0.292 - row * 0.05, 0.002);
        // Short in front, where there is a hoof to be proud of, and down to the ground behind.
        const l = 0.092 + 0.2 * back + 0.024 * hash(i * 3 + row);
        leaf(o, {
          ...spineOf([add(top, d, 0.074), add(add(top, d, 0.116), [0, -l * 0.42, 0]), add(add(top, d, 0.128 + 0.068 * back), [0, -l * 0.94, 0])], add(d, [0, 0.35, 0])),
          wide: (v) => 0.026 * Math.sin(Math.PI * (0.22 + 0.76 * v)) ** 0.8 + 0.002,
          cup: -0.2,
          gap: 0.0092,
          len: 0.052,
          color: (u) => (Math.abs(u) > 0.7 ? straw : hash(i * 7 + row) > 0.8 ? straw : cream),
          glow: () => 0.2,
          cloth: tint('bark', 0.6),
          ord: (v) => 0.3 + 0.1 * row + 0.2 * v,
          hold: () => ({ a: foot }),
          flutter: (v) => 0.022 * v * v,
          steps: 3,
        });
      }
    list.push([ankle, m > 0 ? BONE.footL : BONE.footR, null, 0, [ankle[0], 0, ankle[2]]]);
    list.push([shin, m > 0 ? BONE.shinL : BONE.shinR, null, 0, [ankle[0], 0, ankle[2]], true]);
  }
  // Nobody has the feet without the other end as well: up and out of the back of her coat, and down nearly to the ground.
  const tail: readonly P3[] = [[0, 0.98, -0.2], [0, 1.09, -0.33], [0, 0.97, -0.47], [0, 0.68, -0.53], [0, 0.3, -0.5]];
  const T = 4;
  const tailHold = (v: number): Hold => (v < 0.3 ? between(v, T, T + 1, 0.14, 0.3) : v < 0.62 ? between(v, T + 1, T + 2, 0.36, 0.58) : between(v, T + 2, T + 3, 0.66, 0.86));
  for (let i = 0; i < 24; i++) {
    const a = i * 2.39996;
    const r = 0.052 * Math.sqrt((i + 0.5) / 24);
    const [x, y] = [Math.sin(a) * r, Math.cos(a) * r];
    const long = 0.86 + 0.28 * hash(i);
    const pts = tail.map(([, py, pz], k): P3 => {
      const open = [0.55, 0.8, 1.25, 1.75, 1.2][k] as number;
      const q = k === 4 ? long : 1;
      return [x * open * 1.35, py * (k === 4 ? 1 : 1) - (k === 4 ? (q - 1) * 0.5 : 0) + y * open * 0.6, pz + y * open * 0.8];
    });
    leaf(o, {
      ...spineOf(pts, [x * 9, y * 9, -1]),
      wide: (v) => 0.027 * Math.sin(Math.PI * (0.18 + 0.8 * v)) ** 0.7 * (1 + 0.4 * v) + 0.002,
      cup: -0.2,
      gap: 0.0102,
      len: 0.07,
      color: (u, v) => (hash(i * 5) > 0.72 ? straw : hash(i * 5) > 0.44 ? dark : Math.abs(u) < 0.3 && v > 0.3 ? mixTint('ginger', 'oatPale', 0.4, 1.2) : bay),
      glow: () => 0.17,
      cloth: tint('bark', 0.55),
      ord: (v) => 0.5 + 0.46 * v,
      hold: tailHold,
      flutter: (v) => 0.05 * v * v,
      steps: 11,
    });
  }
  // Done up at the top with a ribbon, for the show.
  const knot: P3 = [0, 1.085, -0.345];
  tube(o, { path: through([[0, 1.055, -0.275], [0, 1.09, -0.335], [0, 1.065, -0.4]]), length: 0.14, radius: () => 0.066, gap: 0.0108, len: 0.034, color: (_, v) => (Math.abs(v - 0.5) < 0.2 ? gold : red), glow: 0.26, cloth: tint('madderDeep', 0.45), ord: () => 0.55, hold: () => ({ a: T }), sides: 11, steps: 4, gilt: 0.045 });
  for (const m of both) {
    leaf(o, { ...spineOf([knot, add(knot, [m * 0.11, 0.075, -0.05]), add(knot, [m * 0.15, 0.02, -0.075]), add(knot, [m * 0.03, 0.0, -0.05])], [0, 0.3, -1]), wide: (v) => 0.034 * Math.sin(Math.PI * (0.12 + 0.76 * v)) + 0.004, gap: 0.0102, len: 0.04, color: () => red, glow: () => 0.28, cloth: tint('madderDeep', 0.45), ord: (v) => 0.6 + 0.1 * v, hold: () => ({ a: T }), edge: gold, edgeWidth: 0.0125, steps: 7 });
    leaf(o, { ...spineOf([knot, add(knot, [m * 0.07, -0.1, -0.075]), add(knot, [m * 0.115, -0.26, -0.07])], [0, 0.3, -1]), wide: (v) => 0.02 + 0.016 * v, gap: 0.0102, len: 0.04, color: () => red, glow: () => 0.28, cloth: tint('madderDeep', 0.45), ord: (v) => 0.66 + 0.1 * v, hold: () => ({ a: T, b: T + 1, w: 0.4 }), flutter: (v) => 0.04 * v * v, edge: gold, edgeWidth: 0.0125, steps: 4 });
  }
  list.push(
    [tail[0] as P3, BONE.hips, tail[1], 0.1, tail[0]],
    [tail[1] as P3, mine(4), tail[2], 0.5],
    [tail[2] as P3, mine(5), tail[3], 0.8],
    [tail[3] as P3, mine(6), tail[4], 0.9],
  );
  return piece(o, list);
}

// ------------------------------------------------------------------ and nobody at all

/**
 * Nobody has seen her arrive. What there is of her is what a tailor puts in first and pulls out last: one long
 * running stitch, round and round, to show where a person would go. On her own bones. `over` is how thick whatever is
 * already there is, if there is anything: it has been tacked, then, and nobody has been back to finish it.
 */
export function unseen(shape: Baked, joints: readonly P3[], over = 0): Piece {
  const o = fresh();
  o.fray = 0.6;
  const pale = tint('oatPale', 1.3);
  const chalk = tint('indigoPale', 1.35);
  const red = tint('madderBright', 1.05);
  const holds = holdsOf(shape);
  const I = shape.index;
  const none = new Set<number>([BONE.weapon]);
  const arm = (h: Hold): 0 | 1 | -1 => (h.a >= BONE.armL && h.a <= BONE.handL ? 1 : h.a >= BONE.armR && h.a <= BONE.handR ? -1 : 0);
  /** Which way round, and how far along, for whatever part of her it is. */
  const where = (p: P3, m: 0 | 1 | -1): { far: number; round: number } => {
    if (m === 0) return { far: p[1], round: Math.atan2(p[0], p[2]) };
    const [a, b] = [joints[m > 0 ? BONE.armL : BONE.armR] as P3, joints[m > 0 ? BONE.handL : BONE.handR] as P3];
    const d = norm(sub(b, a));
    const q = sub(p, a);
    const u = norm(cross(d, [0, 0, 1]));
    const w = cross(u, d);
    return { far: 2 + q[0] * d[0] + q[1] * d[1] + q[2] * d[2], round: Math.atan2(q[0] * u[0] + q[1] * u[1] + q[2] * u[2], q[0] * w[0] + q[1] * w[1] + q[2] * w[2]) };
  };
  const row = 0.088;
  for (let t = 0; t < I.length; t += 3) {
    const ids = [I[t] as number, I[t + 1] as number, I[t + 2] as number] as const;
    const hs = ids.map((i) => holds[i] as Hold);
    if (hs.some((h) => none.has(h.a))) continue;
    const m = arm(hs[0] as Hold);
    if (hs.some((h) => arm(h) !== m)) continue;
    const at = ids.map((i) => corner(shape.position, i)) as [P3, P3, P3];
    const w = at.map((p) => where(p, m)) as [ReturnType<typeof where>, ReturnType<typeof where>, ReturnType<typeof where>];
    const nn = norm(add(add(corner(shape.normal, ids[0]), corner(shape.normal, ids[1])), corner(shape.normal, ids[2])));
    // Round her, in rows; and down her, in seams.
    const cut = (f: readonly [number, number, number], g: readonly [number, number, number], lines: (lo: number, hi: number) => number[], dash: (level: number) => number, len: number, c: Rgb, width: number): void => {
      const [lo, hi] = [Math.min(...f), Math.max(...f)];
      for (const y of lines(lo, hi)) {
        const ends: { p: P3; g: number }[] = [];
        for (const [i, j] of [[0, 1], [1, 2], [2, 0]] as const) {
          if (f[i] <= y === f[j] <= y) continue;
          const k = (y - f[i]) / (f[j] - f[i]);
          ends.push({ p: add(at[i], sub(at[j], at[i]), k), g: g[i] + (g[j] - g[i]) * k });
        }
        const [e0, e1] = ends;
        if (!e0 || !e1 || Math.abs(e0.g - e1.g) > 1.2) continue;
        // One dash for every so much of the way round, wherever its middle falls.
        const step = dash(y);
        const [a, b] = e0.g < e1.g ? [e0, e1] : [e1, e0];
        for (let k = Math.ceil(a.g / step - 0.5); (k + 0.5) * step < b.g; k++) {
          const s = ((k + 0.5) * step - a.g) / (b.g - a.g);
          if (s < 0 || s > 1) continue;
          const p = add(a.p, sub(b.p, a.p), s);
          const d = norm(sub(b.p, a.p));
          if (over > 0 && p[1] > 1.36) continue;
          const ord = 0.05 + 0.9 * sat(p[1] / 1.8) * (0.8 + 0.2 * hash(k + t));
          o.stitch(add(p, nn, 0.004 + over), mul(d, over > 0 ? len * 1.25 : len), nn, over > 0 ? width * 1.4 : width, c, 0.5, ord, hs[0] as Hold, 0.004);
          // One in three of them has been gone over, crosswise, by somebody who thought well of whoever it wasn't.
          if ((k + Math.round(y / step)) % 3 !== 0) continue;
          o.gilt = true;
          const e = cross(nn, d);
          for (const s of both) o.stitch(add(p, nn, 0.011 + over + 0.002 * s), mul(norm(add(d, e, s)), len * 0.95), nn, width * 1.1, GILT, 0.6, ord, hs[0] as Hold, 0.004);
          o.gilt = false;
        }
      }
    };
    const far = w.map((q) => q.far) as [number, number, number];
    const round = w.map((q) => q.round) as [number, number, number];
    const near = Math.hypot(at[0][0] - (m ? 0 : 0), at[0][2]);
    const about = m ? 0.075 : Math.max(0.08, near);
    if (Math.abs(nn[1]) < 0.93 || m) cut(far, round, (lo, hi) => Array.from({ length: 60 }, (_, k) => (k + 0.5) * row).filter((y) => y > lo && y <= hi), () => (Math.PI * 2) / Math.max(5, Math.round((about * Math.PI * 2) / 0.105)), 0.062, pale, 0.0115);
    if (Math.max(...round) - Math.min(...round) < 1.5) cut(round, far, (lo, hi) => (m ? [-1.2, 1.9] : [-2.6, -1.57, -0.62, 0.62, 1.57, 2.6]).filter((y) => y > lo && y <= hi), () => 0.092, 0.058, m ? chalk : red, 0.0125);
  }
  if (over > 0) return piece(o, joints.map((j, i): Joint => [j, i, null, 0, j]));
  // The edge of the hood, where her face would be. There is one, and it is looking at you.
  const rim = Array.from({ length: 15 }, (_, i): P3 => {
    const a = (i / 14) * Math.PI * 2;
    return [Math.sin(a) * 0.092, 1.5 + Math.cos(a) * 0.122, 0.168 + 0.012 * Math.cos(a)];
  });
  const at = { a: BONE.head };
  for (let i = 0; i < 14; i++) {
    const [p, q] = [rim[i] as P3, rim[i + 1] as P3];
    o.stitch(mul(add(p, q), 0.5), mul(sub(q, p), 0.78), [0, 0, 1], 0.0155, red, 0.6, 0.92, at);
  }
  for (const m of both) for (const k of both) o.stitch([m * 0.036, 1.545, 0.158], [0.017, 0.017 * k, 0], [0, 0, 1], 0.0085, pale, 0.9, 0.97, at);
  return piece(o, joints.map((j, i): Joint => [j, i, null, 0, j]));
}

/** How many of those there are to go round. */
export const SEAMS = 12;
/** And how long each of them is, before anybody pulls it. */
export const SEAM = 2.2;

/** A road, done in running stitch by somebody in a hurry: over, and under, and over. From nothing to there along z, each on its own bone. */
export function seam(): Piece {
  const o = fresh();
  o.fray = 0.2;
  const plies = [mixTint('madder', 'madderBright', 0.7, 1.15), tint('madderBright', 1.25), tint('gold', 1.3)];
  for (let i = 0; i < SEAMS; i++)
    tube(o, {
      // Up out of the ground, along, and straight back down into it.
      path: (v) => [0, 0.062 * Math.min(1, 7 * Math.sin(Math.PI * v)) - 0.036, v * SEAM],
      length: SEAM,
      radius: () => 0.021,
      gap: 0.0115,
      len: 0.13,
      up: [0, 1, 0],
      spiral: 26,
      color: (a) => plies[Math.floor((((a / (Math.PI * 2)) % 1) + 1) * 3) % 3] as Rgb,
      glow: 0.24,
      cloth: tint('madderDeep', 0.4),
      ord: () => 0.01,
      hold: () => ({ a: i }),
      sides: 6,
      steps: 12,
    });
  return piece(o, Array.from({ length: SEAMS }, (): Joint => [[0, 0, 0], BONE.hips]));
}

// ------------------------------------------------------------------ and what somebody forgot

/** Where something was, before it slipped somebody's mind: the holes the needle made, and a few ends nobody has cut off. */
export function ends(part: PartId, joints: readonly P3[]): Piece {
  const o = fresh();
  o.fray = 0.2;
  const colors = [tint('madderBright', 1.05), tint('gold', 1.3), tint('indigoPale', 1.2), tint('oatPale', 1.2)];
  const list: Joint[] = [];
  const strand = (from: P3, d: P3, l: number, i: number, bone: number): void => {
    // Out through the cloth, and then it remembers which way down is.
    const n = norm(d);
    const kink = (k: number): P3 => [0.03 * Math.sin(i * 3.1 + k * 2.2), 0, 0.03 * Math.cos(i * 2.3 + k * 1.7)];
    const pts: P3[] = [from, add(add(from, n, 0.05), [0, 0.012, 0]), add(add(add(from, n, 0.085), [0, -0.34 * l, 0]), kink(1)), add(add(add(from, n, 0.095), [0, -0.7 * l, 0]), kink(2)), add(add(add(from, n, 0.08), [0, -l, 0]), kink(3))];
    const path = through(pts);
    const length = lengthOf(path);
    const a = list.length;
    const c = colors[i % colors.length] as Rgb;
    tube(o, { path, length, radius: () => 0.0036, gap: 0.0058, len: 0.03, spiral: 52, color: () => c, glow: 0.3, cloth: mul(c, 0.4) as Rgb, ord: (v) => 0.05 + 0.85 * v, hold: () => ({ a }), sides: 4, steps: 14, thick: 1.5 });
    // Where it was cut it has come apart into what it was made of.
    const [q, e] = [pts[4] as P3, sub(pts[4] as P3, pts[3] as P3)];
    for (let k = 0; k < 4; k++) {
      const out: P3 = [0.55 * Math.sin(k * 1.6 + i), 0, 0.55 * Math.cos(k * 1.6 + i)];
      const go = mul(norm(add(norm(e), out)), 0.034 + 0.012 * hash(k + i));
      o.stitch(add(q, go, 0.45), go, norm(cross(go, [0.2, 0.1, 1])), 0.0048, c, 0.3, 0.95, { a });
    }
    list.push([from, bone, pts[4], 0.95]);
  };
  /** A row of crosses with half of them out. */
  const holes = (pts: readonly P3[], n: P3, bone: number): void => {
    const f = through(pts);
    const a = list.length;
    list.push([f(0.5), bone]);
    const k = Math.round(lengthOf(f) / 0.042);
    for (let i = 0; i <= k; i++) {
      if (hash(i * 3 + bone) > 0.62) continue;
      const d = norm(sub(f(Math.min(1, i / k + 0.03)), f(Math.max(0, i / k - 0.03))));
      const s = cross(n, d);
      const c = colors[(i * 3) % 4] as Rgb;
      o.stitch(add(f(i / k), n, 0.006), mul(norm(add(d, s, i & 1 ? 1 : -1)), 0.042), n, 0.0105, c, 0.3, 0.04, { a });
      if (i % 3 === 0) o.stitch(add(f(i / k), n, 0.008), mul(norm(add(d, s, i & 1 ? -1 : 1)), 0.042), n, 0.0105, c, 0.3, 0.05, { a });
    }
  };
  if (part === 'head') {
    const ring = Array.from({ length: 9 }, (_, i): P3 => [Math.sin((i / 8) * Math.PI * 2) * 0.142, 1.715, Math.cos((i / 8) * Math.PI * 2) * 0.15 - 0.01]);
    holes(ring, [0, 0.8, 0.1], BONE.head);
    // Anywhere but over her eyes.
    for (let i = 0; i < 7; i++) {
      const a = (0.21 + (0.58 * i) / 6) * Math.PI * 2;
      strand([Math.sin(a) * 0.142, 1.715, Math.cos(a) * 0.15 - 0.01], [Math.sin(a), 0.3, Math.cos(a)], 0.2 + 0.16 * hash(i), i, BONE.head);
    }
  } else if (part === 'hands') {
    for (const m of both) {
      const { at, d, f, q } = handOf(joints, m);
      const b = m > 0 ? BONE.foreL : BONE.foreR;
      for (let i = 0; i < 4; i++) {
        const a = (i / 4) * Math.PI * 2 + 0.4;
        const out = add(mul(f, Math.cos(a)), q, Math.sin(a));
        strand(add(add(at, d, -0.05), out, 0.066), out, 0.18 + 0.16 * hash(i + m), i, b);
      }
    }
  } else if (part === 'back') {
    for (const m of both) holes([[m * 0.16, 1.32, -0.185], [m * 0.17, 1.2, -0.225], [m * 0.12, 1.06, -0.245]], [m * 0.3, 0.1, -1], BONE.chest);
    for (let i = 0; i < 8; i++) strand([(i & 1 ? 1 : -1) * (0.1 + 0.02 * i * 0.5), 1.3 - 0.032 * i, -0.2 - 0.005 * i], [i & 1 ? 0.4 : -0.4, 0.1, -1], 0.24 + 0.2 * hash(i), i, BONE.chest);
  } else if (part === 'feet') {
    for (let i = 0; i < 10; i++) {
      const a = (i / 10) * Math.PI * 2 + 0.3;
      const [x, z] = [Math.sin(a), Math.cos(a)];
      strand([x * 0.33, 0.36, z * 0.3 - 0.02], [x, 0, z], 0.25 + 0.05 * hash(i), i, z < 0 ? (x > 0 ? BONE.coatBL : BONE.coatBR) : x > 0 ? BONE.coatFL : BONE.coatFR);
    }
  } else {
    // Her shadow has come away at the heel, and is held on by two or three.
    for (const m of both) for (let i = 0; i < 4; i++) strand([m * 0.09 + 0.02 * (i - 1.5), 0.05, -0.1], [0.3 * (i - 1.5), 0, -1], 0.05, i, m > 0 ? BONE.footL : BONE.footR);
  }
  return piece(o, list);
}
