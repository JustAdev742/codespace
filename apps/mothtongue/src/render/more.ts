// The other family of each. A head you could light a window with, a halo, a hedge up both sleeves, gold gloves,
// other people's spoons, a brush, weather, frost, a pair of shoes that won't stop, a plot with a stone on it, the
// end of the day, and a wolf. Those that are on her hang on her like the first lot. Those that follow her about
// have bones of their own, and `legend.ts` puts them where they ought to be.

import type { Baked } from '../sculpt/jobs.ts';
import { BONE } from '../sculpt/rig.ts';
import type { P3 } from '../sculpt/shape.ts';
import { glyph } from '../ui/font.ts';
import { GILT, add, cross, edging, leaf, lengthOf, mix, mul, norm, sat, sparkle, spineOf, sub, through, tube } from './forms.ts';
import { hash, noise3 } from './noise.ts';
import { mixTint, tint } from './palette.ts';
import { between, both, corner, curl, fresh, gild, gloves, handOf, line, mine, panel, piece, type Joint, type Piece } from './pieces.ts';
import type { Hold, Pattern, Rgb } from './stitch.ts';

const NOTHING: P3 = [0, 0, 0];
const round = (a: number, r: number, y: number, z = 0): P3 => [Math.sin(a) * r, y, Math.cos(a) * r + z];
const bump = (v: number, k = 1): number => Math.max(0, Math.sin(Math.PI * v)) ** k;

interface Disc {
  at: P3;
  /** Across it, both ways. It faces x × y. */
  x: P3;
  y: P3;
  r0: number;
  r1: number;
  gap: number;
  len: number;
  /** `r` from nought at the inside to one at the rim. */
  color: (r: number, a: number) => Rgb | null;
  glow?: (r: number, a: number) => number;
  cloth: Rgb;
  ord: (r: number) => number;
  hold: Hold;
  sides?: number;
  /** Whether there is anything on the back. */
  back?: boolean;
}

/** Something round and flat, sewn from the middle outwards. */
export function disc(o: Pattern, d: Disc): void {
  for (const m of d.back ? both : ([1] as const)) {
    const y = mul(d.y, m);
    const n = norm(cross(d.x, y));
    const rows = Math.max(1, Math.round((d.r1 - d.r0) / (d.len * 0.84)));
    const first = o.fresh(12);
    for (let k = 0; k < rows; k++) {
      const s = (k + 0.5) / rows;
      const r = mix(d.r0, d.r1, s);
      const many = Math.max(3, Math.round((r * Math.PI * 2) / d.gap));
      for (let i = 0; i < many; i++) {
        const a = ((i + (k & 1) * 0.5) / many) * Math.PI * 2;
        const c = d.color(s, m * a);
        if (!c) continue;
        const out = add(mul(d.x, Math.cos(a)), y, Math.sin(a));
        const j = 0.9 + 0.2 * hash(o.count * 3 + 1);
        o.thread = first + Math.floor((i / many) * 12);
        o.stitch(add(add(d.at, out, r), n, 0.004), mul(out, d.len * j), n, d.gap * 1.55, [c[0] * j, c[1] * j, c[2] * j], d.glow?.(s, m * a) ?? 0.15, d.ord(s), d.hold);
      }
    }
    o.thread = -1;
    const sides = d.sides ?? 24;
    const ids = [d.r0, d.r1].map((r, k) => Array.from({ length: sides }, (_, i) => o.cloth(add(add(d.at, d.x, Math.cos((i / sides) * Math.PI * 2) * r), y, Math.sin((i / sides) * Math.PI * 2) * r), n, d.cloth, d.ord(k), d.hold)));
    for (let i = 0; i < sides; i++) {
      const [a, b, c, e] = [(ids[0] as number[])[i], (ids[0] as number[])[(i + 1) % sides], (ids[1] as number[])[i], (ids[1] as number[])[(i + 1) % sides]] as [number, number, number, number];
      if (d.r0 > 0.002) o.tri(a, c, b);
      o.tri(b, c, e);
    }
  }
}

/** Daisies, mostly. */
function flower(o: Pattern, at: P3, n: P3, r: number, petals: number, c: Rgb, eye: Rgb, ord: number, hold: Hold, open = 0.35): void {
  const x = norm(cross(Math.abs(n[1]) > 0.8 ? [1, 0, 0] : [0, 1, 0], n));
  const y = cross(n, x);
  for (let i = 0; i < petals; i++) {
    const a = ((i + hash(r * 90 + i) * 0.3) / petals) * Math.PI * 2;
    const d = add(mul(x, Math.cos(a)), y, Math.sin(a));
    leaf(o, {
      ...spineOf([add(at, d, r * 0.14), add(add(at, d, r * 0.6), n, r * open), add(add(at, d, r * 1.02), n, r * open * 0.7)], n),
      wide: (v) => (r * 2.5 * bump(0.12 + 0.8 * v, 0.6)) / petals + 0.0015,
      gap: Math.max(0.0062, r * 0.13), len: Math.max(0.022, r * 0.6), color: (_, v) => (v < 0.3 ? (mul(c, 0.72) as Rgb) : c), glow: () => 0.2,
      cloth: mul(c, 0.4) as Rgb, ord: (v) => ord + 0.05 * v, hold: () => hold, steps: 2,
    });
  }
  curl(o, add(at, n, r * 0.12), n, r * 0.32, eye, ord + 0.05, hold);
}

/** Ivy, or near enough. */
function sprig(o: Pattern, at: P3, d: P3, n: P3, l: number, w: number, c: Rgb, vein: Rgb, ord: number, hold: Hold, fl = 0.02): void {
  leaf(o, {
    ...spineOf([at, add(add(at, d, l * 0.45), n, l * 0.16), add(add(at, d, l), n, -l * 0.04)], n),
    wide: (v) => w * (v < 0.3 ? 0.4 + 2 * v : (1 - (v - 0.3) / 0.7) ** 0.8) + 0.0015,
    cup: -0.25, gap: 0.0088, len: 0.032, slant: 0.62, color: (u, v) => (Math.abs(u) < 0.16 ? vein : v > 0.9 ? vein : c), glow: () => 0.17,
    cloth: mul(c, 0.42) as Rgb, ord: (v) => ord + 0.08 * v, hold: () => hold, flutter: (v) => fl * v * v, steps: 4, gilt: 0.034,
  });
}

// ------------------------------------------------------------------ on her head

/** Where the middle of it is, for turning it round. */
export const TURNIP: P3 = [0, 1.62, 0.012];

/** Somebody hollowed it out, and cut a face in it, and put a candle inside. It is delighted. */
export function turnip(): Piece {
  const o = fresh();
  const [y0, y1] = [1.352, 1.905];
  const cream = mixTint('oatPale', 'goldPale', 0.18, 1.08);
  const skin = tint('oatPale', 0.98);
  const purple = mixTint('madderBright', 'indigo', 0.52, 1.35);
  const plum = mixTint('madder', 'indigoDeep', 0.5, 1.45);
  const root = mixTint('oatDark', 'moss', 0.3, 0.95);
  const flame = tint('goldPale', 1.75);
  const ember = mixTint('gold', 'madderBright', 0.42, 1.35);
  const cut = tint('oatPale', 1.35);
  const R = 0.292;
  const radius = (v: number): number => R * bump(0.07 + 0.86 * v ** 0.94, 0.5) + 0.004;
  /** How far inside a hole that is: less than nought for flesh. */
  const hole = (x: number, y: number): number => {
    let best = -1;
    const has = (d: number): void => void (best = Math.max(best, d));
    for (const m of both) {
      // Eyes, on the slant, because whoever did it had a sense of humour.
      const [ex, ey] = [m * x - 0.112, y - 1.668 + 0.16 * (m * x - 0.112)];
      has(Math.min(ey + 0.012, 0.066 - ey - 1.25 * Math.abs(ex) + 0.004));
    }
    has(Math.min(y - 1.612, 0.046 - (y - 1.612) - 1.5 * Math.abs(x)));
    // And a grin, with three teeth in it.
    const c = 1.476 + 1.5 * x * x;
    const top = c + 0.074 * Math.sqrt(Math.max(0, 1 - (x / 0.205) ** 2));
    let grin = Math.min(y - c, top - y, 0.2 - Math.abs(x));
    const middle = (c + top) / 2;
    if (Math.abs(x - 0.07) < 0.022 || Math.abs(x + 0.07) < 0.022) grin = Math.min(grin, middle - y + 0.004);
    if (Math.abs(x) < 0.023) grin = Math.min(grin, y - middle - 0.004);
    has(grin);
    return best;
  };
  const face = (a: number, v: number): number => (Math.sin(a) > 0.25 ? hole(Math.cos(a) * radius(v) * 1.06, mix(y0, y1, v)) : -1);
  tube(o, {
    path: (v) => [0, mix(y0, y1, v), TURNIP[2]],
    length: y1 - y0,
    radius,
    gap: 0.0118,
    len: 0.027,
    color: (a, v) => {
      const f = face(a, v);
      if (f > 0.011) return flame;
      if (f > 0) return ember;
      if (f > -0.0105) return cut;
      const top = v + 0.05 * noise3(Math.cos(a) * 3, Math.sin(a) * 3, 1) + 0.03 * Math.sin(a * 9);
      if (top > 0.6) return top > 0.82 || Math.sin(a * 23) > 0.72 ? plum : purple;
      if (top > 0.55) return mixTint('madderBright', 'oatPale', 0.55, 1.05);
      return Math.abs(((v * 15) % 1) - 0.5) < 0.09 && noise3(a * 2, v * 30, 4) > 0 ? root : hash(Math.floor(a * 30)) > 0.7 ? skin : cream;
    },
    glow: (a, v) => {
      const f = face(a, v);
      return f > 0.011 ? 1.25 : f > 0 ? 0.75 : f > -0.0105 ? 0.42 : 0.16;
    },
    cloth: mixTint('madderDeep', 'bark', 0.5, 0.6),
    ord: (v) => mix(0.02, 0.56, v),
    hold: () => ({ a: 0 }),
    sides: 26,
    steps: 12,
    gilt: 0.1,
  });
  // Where the lid was cut, and has been put back not quite straight.
  line(o, Array.from({ length: 25 }, (_, i) => round((i / 24) * Math.PI * 2, 0.158, 1.862 + 0.012 * Math.sin((i / 24) * Math.PI * 2 + 1), TURNIP[2])), 0.016, tint('bark', 0.6), 0.02, 0.57, { a: 0 }, [0, 0.8, 0.2], 0.036);
  // A good head of leaves on it. They were eating the rest of the row.
  const greens = [tint('moss', 1.75), mixTint('moss', 'sage', 0.5, 1.45), tint('mossDark', 1.7)];
  for (let i = 0; i < 9; i++) {
    const a = i * 2.39996 + 0.4;
    const out = i < 3 ? 0.4 : i < 6 ? 0.8 : 1.15;
    const l = i < 3 ? 0.36 : i < 6 ? 0.33 : 0.27;
    const d = round(a, 1, 0);
    const from = add([0, 1.872, TURNIP[2]] as P3, d, 0.028);
    const pts: P3[] = [from, add(add(from, [0, 1, 0], l * 0.5), d, l * 0.16 * out), add(add(from, [0, 1, 0], l * 0.86), d, l * 0.5 * out), add(add(from, [0, 1, 0], l * (0.98 - 0.22 * out)), d, l * 0.95 * out)];
    const c = greens[i % 3] as Rgb;
    leaf(o, {
      ...spineOf(pts, add(mul(d, -1), [0, 0.4, 0])),
      // Nothing much of a stalk, and then all frills.
      wide: (v) => (v < 0.3 ? 0.013 + 0.02 * v : 0.066 * bump((v - 0.26) / 0.76, 0.7) * (1 + 0.2 * Math.sin(v * 46))) + 0.003,
      cup: 0.35, gap: 0.0112, len: 0.044, slant: 0.7,
      color: (u, v) => (Math.abs(u) < 0.2 || v < 0.3 ? tint('oatPale', 1.05) : c), glow: () => 0.17,
      cloth: tint('mossDark', 0.55), ord: (v) => 0.6 + 0.35 * v, hold: () => ({ a: 1 + (i % 3) }), flutter: (v) => 0.02 * v * v, steps: 7, gilt: 0.04,
    });
  }
  const stalk: P3 = [0, 1.87, TURNIP[2]];
  return piece(o, [
    [[0, 1.4, 0], BONE.head, [0, 1.95, 0.01], 0.1, [0, 1.4, 0]],
    [stalk, mine(0), [0.12, 2.17, 0.06], 0.42],
    [stalk, mine(0), [-0.12, 2.17, 0.06], 0.42],
    [stalk, mine(0), [0, 2.17, -0.12], 0.42],
  ]);
}

/** Where the middle of it is when it is where it should be, and where it comes down round when she has to stand there and pretend. */
export const HALO: P3 = [0, 1.665, -0.225];
export const SLIPPED: P3 = [0, 1.585, 0.02];

/** She never told a lie, and this is what you get: a plate behind your head that everybody can see from the road. */
export function honest(): Piece {
  const o = fresh();
  const gold = tint('gold', 1.35);
  const pale = tint('goldPale', 1.4);
  const deep = mixTint('gold', 'goldDeep', 0.6, 1.1);
  const red = tint('madderBright', 0.95);
  const blue = tint('indigo', 1.4);
  const hold: Hold = { a: 0 };
  const [x, y]: [P3, P3] = [[1, 0, 0], [0, 1, 0]];
  disc(o, {
    at: HALO, x, y, r0: 0.176, r1: 0.286, gap: 0.0108, len: 0.029, back: true, sides: 36,
    // Red and blue lozenges between two gold borders, like the good plate.
    color: (r, a) => {
      if (r < 0.2 || r > 0.8) return pale;
      const k = Math.abs((((a / (Math.PI * 2)) * 16 + 32) % 1) - 0.5) * 2;
      const q = k + Math.abs(r - 0.5) * 2.6;
      return q < 0.5 ? pale : q < 0.86 ? (Math.floor((a / (Math.PI * 2)) * 16 + 32) % 2 ? red : blue) : gold;
    },
    glow: (r) => (r < 0.2 || r > 0.8 ? 0.5 : 0.32),
    cloth: tint('goldDeep', 0.45), ord: (r) => 0.05 + 0.4 * r, hold,
  });
  for (const [r, w] of [[0.176, 0.011], [0.288, 0.013]] as const)
    tube(o, { path: (v) => add(HALO, [Math.sin(v * Math.PI * 2) * r, Math.cos(v * Math.PI * 2) * r, 0]), length: r * Math.PI * 2, radius: () => w, gap: 0.0098, len: 0.034, spiral: 26, color: (a) => (Math.sin(a * 2) > 0 ? gold : deep), glow: 0.42, cloth: tint('goldDeep', 0.45), ord: (v) => 0.03 + 0.4 * v, hold: () => hold, sides: 5, steps: 34, guides: false });
  // Straight ones and wavy ones, turn about, the way they do the sun on an inn.
  const RAYS = 24;
  for (let i = 0; i < RAYS; i++) {
    const a = ((i + 0.5) / RAYS) * Math.PI * 2;
    const d: P3 = [Math.sin(a), Math.cos(a), 0];
    const s: P3 = [Math.cos(a), -Math.sin(a), 0];
    const long = i % 2 === 0 ? 0.128 : 0.088;
    const w = i % 2 === 0 ? 0 : 0.013;
    const p = (k: number, b: number): P3 => add(add(HALO, d, 0.294 + long * k), s, w * b);
    leaf(o, {
      ...spineOf([p(0, 0), p(0.35, 1), p(0.7, -1), p(1, 0.4)], [0, 0, 1]),
      wide: (v) => 0.0185 * (1 - v) ** 0.85 + 0.0016, gap: 0.0088, len: 0.036, color: () => (i % 2 ? gold : pale), glow: () => 0.5,
      cloth: tint('goldDeep', 0.45), ord: (v) => 0.5 + 0.4 * v + 0.05 * (i % 3), hold: () => hold, steps: 3,
    });
    if (i % 2 === 0) curl(o, p(1.12, 0), [0, 0, 1], 0.012, pale, 0.95, hold);
    // And further than that, for somebody they were glad to see coming.
    o.gilt = true;
    const from = i % 2 === 0 ? 1.28 : 1.34;
    for (const k of [0, 1]) o.stitch(p(from + 0.3 * k, 0), mul(d, long * 0.24), [0, 0, 1], 0.012 - 0.003 * k, GILT, 0.6, 0.9 + 0.05 * k, hold);
    o.gilt = false;
  }
  gild(o, Array.from({ length: 21 }, (_, i): P3 => add(HALO, [Math.sin((i / 20) * Math.PI * 2) * 0.232, Math.cos((i / 20) * Math.PI * 2) * 0.232, 0.006])), [0, 0, 1], 0.03, 0.4, hold);
  return piece(o, [[HALO, BONE.head, [0, 2.1, -0.225], 0.3, [0, 1.62, -0.2]]]);
}

// ------------------------------------------------------------------ on her hands

/** Anything she touches. It began at the ends of her fingers and has got as far as her shoulders. */
export function green(like: Baked, joints: readonly P3[]): Piece {
  const o = fresh();
  const moss = tint('moss', 1.7);
  const dark = tint('mossDark', 1.55);
  const sage = mixTint('sage', 'moss', 0.35, 1.45);
  const vein = mixTint('goldPale', 'moss', 0.35, 1.3);
  const bark = mixTint('bark', 'moss', 0.35, 1.25);
  const petals = [tint('oatPale', 1.25), tint('madderBright', 1.15), tint('indigoPale', 1.35), tint('goldPale', 1.25)];
  const eyes = [tint('gold', 1.35), tint('crow', 0.8), tint('goldPale', 1.4), tint('madderBright', 1.0)];
  gloves(o, like, joints, {
    top: 0.24, row: 0.028, gap: 0.0085,
    color: (u, at, p) => (u > 0.2 + 0.03 * noise3(p[0] * 30, p[1] * 30, 2) ? null : Math.sin(at * 5 + u * 30) > 0.86 ? vein : u > 0.13 ? dark : moss),
    glow: (u) => 0.26 - 0.5 * u, under: () => tint('mossDark', 0.6),
  });
  const list: Joint[] = joints.map((j, i): Joint => [j, i, null, 0, j]);
  for (const m of both) {
    const { at, d, q, elbow } = handOf(joints, m);
    const [ARM, FORE] = m > 0 ? [BONE.armL, BONE.foreL] : [BONE.armR, BONE.foreR];
    const shoulder = joints[ARM] as P3;
    const bone = through([add(at, d, 0.0), mul(add(at, elbow), 0.5), elbow, mul(add(elbow, shoulder), 0.5), add(shoulder, [m * 0.03, 0.03, 0])]);
    const hold = (v: number): Hold => between(v, FORE, ARM, 0.42, 0.58);
    /** Somewhere on the outside of her sleeve, that far up it and that far round. */
    const on = (v: number, a: number, off: number): { p: P3; n: P3; up: P3 } => {
      const c = bone(v);
      const up = norm(sub(bone(Math.min(1, v + 0.03)), bone(Math.max(0, v - 0.03))));
      const s = norm(cross(up, [0, 0, 1]));
      const n = add(mul(s, Math.cos(a)), cross(s, up), Math.sin(a));
      return { p: add(c, n, mix(0.082, 0.112, sat(v * 1.3)) + off), n, up };
    };
    for (let k = 0; k < 3; k++) {
      const turn = (v: number): number => (k / 3) * Math.PI * 2 + v * 8.5 * m;
      const path = (v: number): P3 => on(0.02 + 0.95 * v, turn(v), 0.004 + 0.012 * Math.sin(v * 17 + k)).p;
      tube(o, { path, length: 1.25, radius: (v) => mix(0.0125, 0.0065, v), gap: 0.0088, len: 0.05, spiral: 14, color: (a) => (Math.sin(a) > 0.3 ? moss : bark), glow: 0.15, cloth: tint('mossDark', 0.5), ord: (v) => 0.12 + 0.6 * v, hold: (v) => hold(0.02 + 0.95 * v), sides: 5, steps: 30, guides: false });
      for (let i = 0; i < 9; i++) {
        const v = (i + 0.35 + k * 0.33) / 9.6;
        const { p, n, up } = on(0.02 + 0.95 * v, turn(v), 0.012);
        const side = norm(cross(n, up));
        const way = norm(add(add(mul(up, 0.55), side, i & 1 ? 0.8 : -0.8), n, 0.42));
        sprig(o, p, way, n, 0.092 + 0.04 * hash(i * 3 + k), 0.037 + 0.012 * hash(i + k * 5), hash(i * 7 + k) > 0.66 ? sage : i & 1 ? moss : dark, vein, 0.16 + 0.6 * v, hold(0.02 + 0.95 * v));
      }
    }
    for (let i = 0; i < 7; i++) {
      const v = [0.06, 0.1, 0.2, 0.37, 0.55, 0.74, 0.92][i] as number;
      const { p, n } = on(v, [1.2, 3.6, 5.4, 2.1, 0.4, 1.9, 0.9][i] as number, 0.03);
      const c = (i + (m > 0 ? 0 : 2)) % 4;
      flower(o, p, n, 0.046 + 0.014 * hash(i + m), c === 1 ? 5 : 8, petals[c] as Rgb, eyes[c] as Rgb, 0.5 + 0.4 * v, hold(v));
    }
    // One of them has got away, and is feeling about for something else to hold on to.
    const bones = list.length;
    const from = add(at, q, -0.04);
    const pts: P3[] = [from, add(from, [m * 0.05, -0.13, 0.03]), add(from, [m * 0.02, -0.27, 0.06]), add(from, [m * 0.09, -0.35, 0.05])];
    tube(o, { path: through(pts), length: 0.38, radius: (v) => mix(0.008, 0.0035, v), gap: 0.007, len: 0.04, spiral: 16, color: () => moss, glow: 0.18, cloth: tint('mossDark', 0.5), ord: (v) => 0.6 + 0.3 * v, hold: () => ({ a: bones }), sides: 4, steps: 9, guides: false });
    for (let i = 0; i < 4; i++) sprig(o, through(pts)(0.3 + 0.2 * i), norm([m * (i & 1 ? 1 : -0.6), -0.4, 0.5]), [0, 0.3, 1], 0.07, 0.028, i & 1 ? sage : moss, vein, 0.72 + 0.05 * i, { a: bones });
    flower(o, pts[3] as P3, [m * 0.5, -0.5, 0.6], 0.036, 6, petals[2] as Rgb, eyes[2] as Rgb, 0.93, { a: bones });
    list.push([from, m > 0 ? BONE.foreL : BONE.foreR, pts[3], -0.85]);
  }
  // Somebody has moved in.
  const nest: P3 = [(joints[BONE.armR] as P3)[0] - 0.045, (joints[BONE.armR] as P3)[1] + 0.105, 0.01];
  const home: Hold = { a: BONE.armR, b: BONE.chest, w: 0.4 };
  tube(o, { path: (v) => add(nest, round(v * Math.PI * 2, 0.058, 0)), length: 0.37, radius: () => 0.024, gap: 0.0088, len: 0.06, spiral: 9, color: (a) => (Math.sin(a * 3) > 0.2 ? tint('raffiaDark', 1.25) : tint('bark', 1.25)), glow: 0.13, cloth: tint('bark', 0.5), ord: () => 0.82, hold: () => home, up: [0, 1, 0], sides: 7, steps: 16, guides: false });
  for (let i = 0; i < 3; i++) for (const n of [[0, 1, 0.2], [0, 0.4, 1], [0, 0.4, -1]] as P3[]) curl(o, add(add(nest, round(i * 2.1, 0.022, 0.018)), n, 0.012), norm(n), 0.02, tint('indigoPale', 1.45), 0.9, home);
  return piece(o, list);
}

/** What she touches. She has touched her sleeves, by the look of it. */
export function gold(like: Baked, joints: readonly P3[]): Piece {
  const o = fresh();
  const pale = tint('goldPale', 1.65);
  const bright = tint('gold', 1.55);
  const deep = tint('goldDeep', 1.35);
  const [HAND, TOP] = [0.36, 0.74];
  gloves(o, like, joints, {
    top: TOP, gap: 0.0078,
    color: (u, at, p, h) => {
      const edge = HAND + 0.03 * Math.sin(at * 4 + 1) + 0.03 * noise3(p[0] * 14, p[1] * 14, p[2] * 14);
      if (u < edge) return u > edge - 0.022 ? pale : Math.sin(at * 2 + u * 5) > 0.35 ? (h > 0.8 ? pale : bright) : h > 0.35 ? deep : bright;
      // Past there it has gone up the weave, a thread at a time.
      const vein = Math.abs(Math.sin(at * 2.5 + 2.6 * noise3(p[0] * 9, p[1] * 9, p[2] * 9 + 5)));
      return vein < 0.26 * (1 - (u - edge) / (TOP - edge)) + 0.03 ? (h > 0.5 ? pale : bright) : null;
    },
    glow: (u) => (u < HAND ? 0.42 : 0.55), under: (u, i) => {
      if (u < HAND + 0.02) return tint('goldDeep', 0.62);
      // The sleeve is still whatever colour it was.
      const own = corner(like.color, i);
      return [own[0] * 0.66, own[1] * 0.62, own[2] * 0.56];
    },
  });
  const list: Joint[] = joints.map((j, i): Joint => [j, i, null, 0, j]);
  for (const m of both) {
    const { at, d, f, q } = handOf(joints, m);
    const [hand, fore] = m > 0 ? [BONE.handL, BONE.foreL] : [BONE.handR, BONE.foreR];
    // Bits of it in the air.
    const air = list.length;
    list.push([at, hand, add(at, d, 0.2), 0.5]);
    for (let i = 0; i < 16; i++) {
      const a = i * 2.39996;
      const p = add(add(add(at, d, -0.1 + 0.32 * hash(i * 3 + m)), f, Math.cos(a) * (0.1 + 0.07 * hash(i))), q, Math.sin(a) * (0.1 + 0.07 * hash(i)));
      const s = 0.016 + 0.024 * hash(i * 7);
      for (const e of [[0, 1, 0], [1, 0, 0], [0, 0, 1]] as P3[]) for (const n of [[0, 0, 1], [1, 0, 0]] as P3[]) if (Math.abs(e[0] * n[0] + e[2] * n[2]) < 0.5) o.stitch(p, mul(e, e[1] ? s * 1.7 : s), n, 0.0055, GILT, 1.3, 0.75 + 0.2 * hash(i), { a: air }, 0.03);
    }
    // Two rings of it, stitched, for hands that somebody was glad of.
    for (const [back, r] of [[0.075, 0.074], [0.24, 0.092]] as const) {
      const c = add(at, d, -back);
      const way = (v: number): P3 => add(mul(f, Math.cos(v * Math.PI * 2)), q, Math.sin(v * Math.PI * 2));
      edging(o, (v) => add(c, way(v), r), (v) => norm(add(mul(d, -0.6), way(v), 1)), (v) => norm(add(way(v), d, 0.7)), 0.09, () => 0.3, () => ({ a: fore }), tint('oatPale', 1.5));
    }
    // And whatever was on the ends of her sleeves.
    for (let i = 0; i < 4; i++) {
      const a = (i / 4) * Math.PI * 2 + 0.5;
      const from = add(add(add(at, d, -0.06), f, Math.cos(a) * 0.082), q, Math.sin(a) * 0.082);
      const l = 0.07 + 0.045 * hash(i + m * 3);
      const b = list.length;
      const end = add(from, [0, -l, 0]);
      line(o, [from, mul(add(from, end), 0.5), end], 0.0052, bright, 0.4, 0.55, { a: b }, [0, 0, 1], 0.02);
      disc(o, { at: add(end, [0, -0.024, 0]), x: [0, 1, 0], y: [i & 1 ? 0.8 : 1, 0, 0.5], r0: 0, r1: 0.026, gap: 0.0072, len: 0.013, back: true, sides: 10, color: (r) => (r > 0.6 ? deep : pale), glow: () => 0.6, cloth: tint('goldDeep', 0.6), ord: () => 0.6, hold: { a: b } });
      list.push([from, fore, add(end, [0, -0.05, 0]), -0.8]);
    }
  }
  return piece(o, list);
}

/** They were like that when she found them. */
export function pinch(joints: readonly P3[]): Piece {
  const o = fresh();
  const red = mixTint('madder', 'madderBright', 0.65, 1.15);
  const deep = tint('madderDeep', 1.15);
  const goldy = tint('gold', 1.4);
  const pale = tint('goldPale', 1.4);
  const silver = mixTint('stonePale', 'indigoPale', 0.35, 1.45);
  const shade = mixTint('stone', 'indigoPale', 0.4, 1.0);
  const cream = tint('oatPale', 1.2);
  const blue = tint('indigo', 1.45);
  const list: Joint[] = [];
  const spoon = (p: P3, l: number, h: Hold, ord: number, fork = false): void => {
    // Down by the handle, which is how you would if you had been in a hurry.
    tube(o, { path: (v) => add(p, [0, -l * v, 0]), length: l, radius: (v) => (v < 0.14 ? 0.0088 : 0.0052), gap: 0.0062, len: 0.03, color: (a) => (Math.sin(a) > 0 ? silver : shade), glow: 0.32, cloth: tint('stoneDark', 0.7), ord: () => ord, hold: () => h, sides: 5, steps: 3, guides: false });
    if (fork) for (const k of [-1, 0, 1]) leaf(o, { ...spineOf([add(p, [k * 0.004, -l * 0.98, 0]), add(p, [k * 0.013, -l - 0.018, 0.004]), add(p, [k * 0.012, -l - 0.056, 0])], [0, 0, 1]), wide: () => 0.0045, gap: 0.006, len: 0.024, color: () => silver, glow: () => 0.36, cloth: tint('stoneDark', 0.7), ord: () => ord + 0.05, hold: () => h, steps: 2 });
    else leaf(o, { ...spineOf([add(p, [0, -l * 0.96, 0]), add(p, [0, -l - 0.035, 0.007]), add(p, [0, -l - 0.066, 0])], [0, 0, 1]), wide: (v) => 0.023 * bump(0.12 + 0.82 * v, 0.6) + 0.002, cup: 0.5, gap: 0.0066, len: 0.024, color: (u) => (Math.abs(u) > 0.62 ? shade : silver), glow: () => 0.36, cloth: tint('stoneDark', 0.7), ord: () => ord + 0.05, hold: () => h, steps: 4 });
  };
  const key = (p: P3, h: Hold, ord: number): void => {
    tube(o, { path: (v) => add(p, [Math.sin(v * Math.PI * 2) * 0.021, -0.021 + Math.cos(v * Math.PI * 2) * 0.021, 0]), length: 0.132, radius: () => 0.0055, gap: 0.0062, len: 0.022, color: () => goldy, glow: 0.36, cloth: tint('goldDeep', 0.5), ord: () => ord, hold: () => h, sides: 5, steps: 12, guides: false });
    tube(o, { path: (v) => add(p, [0, -0.043 - 0.088 * v, 0]), length: 0.088, radius: () => 0.0055, gap: 0.0062, len: 0.026, color: () => pale, glow: 0.36, cloth: tint('goldDeep', 0.5), ord: () => ord, hold: () => h, sides: 5, steps: 3, guides: false });
    for (const k of [0, 1]) for (const n of [1, -1]) o.stitch(add(p, [0.014, -0.106 - 0.018 * k, 0]), [0.026, 0, 0], [0, 0, n], 0.013, goldy, 0.4, ord, h);
  };
  const watch = (p: P3, h: Hold, ord: number): void => {
    const c = add(p, [0, -0.042, 0]);
    disc(o, { at: c, x: [1, 0, 0], y: [0, 1, 0], r0: 0, r1: 0.04, gap: 0.0068, len: 0.014, back: true, sides: 14, color: (r) => (r > 0.74 ? goldy : cream), glow: (r) => (r > 0.74 ? 0.36 : 0.3), cloth: tint('goldDeep', 0.5), ord: () => ord, hold: h });
    for (const n of both) {
      o.stitch(add(c, [0, 0.01, 0.008 * n]), [0, 0.024, 0], [0, 0, n], 0.005, tint('crow', 0.9), 0, ord + 0.05, h);
      o.stitch(add(c, [0.007 * n, -0.004, 0.008 * n]), [0.018 * n, -0.01, 0], [0, 0, n], 0.005, tint('crow', 0.9), 0, ord + 0.05, h);
    }
  };
  // The other one of a pair. He has been looking for it all morning.
  const sock = (p: P3, h: Hold, ord: number): void => {
    const path = through([p, add(p, [0, -0.07, 0]), add(p, [0, -0.115, 0.008]), add(p, [0, -0.135, 0.05]), add(p, [0, -0.13, 0.082])]);
    tube(o, { path, length: 0.21, radius: (v) => (v > 0.88 ? 0.016 : 0.0225), gap: 0.0078, len: 0.022, up: [1, 0, 0], color: (_, v) => (v < 0.13 ? cream : Math.floor(v * 11) % 2 ? red : blue), glow: 0.18, cloth: tint('indigoDeep', 0.5), ord: () => ord, hold: () => h, sides: 7, steps: 9, guides: false });
  };
  const buttons = (p: P3, h: Hold, ord: number): void => {
    for (let k = 0; k < 4; k++) disc(o, { at: add(p, [0, -0.014 - 0.031 * k, 0]), x: [0, 1, 0], y: [1, 0, k & 1 ? 0.5 : -0.4], r0: 0, r1: 0.0155, gap: 0.0058, len: 0.0105, back: true, sides: 8, color: (r) => (r > 0.45 ? ([red, blue, cream, goldy][k] as Rgb) : pale), glow: () => 0.24, cloth: tint('bark', 0.6), ord: () => ord, hold: h });
  };
  for (const m of both) {
    const { at, d, f, q } = handOf(joints, m);
    const cuff = list.length;
    const [hand, fore] = m > 0 ? [BONE.handL, BONE.foreL] : [BONE.handR, BONE.foreR];
    list.push([at, fore]);
    // Cuffs with a great deal of room in them.
    const path = (v: number): P3 => add(at, d, 0.028 - 0.135 * v);
    tube(o, {
      path, length: 0.135, radius: (v) => 0.112 + 0.028 * bump(v, 0.7) - 0.022 * v, gap: 0.0118, len: 0.034,
      color: (a, v) => (v < 0.13 || v > 0.87 ? goldy : Math.floor((a / (Math.PI * 2)) * 14 + 28) % 2 ? red : deep),
      glow: 0.2, cloth: tint('madderDeep', 0.42), ord: (v) => 0.04 + 0.3 * v, hold: () => ({ a: cuff }), sides: 14, steps: 4, gilt: 0.06,
    });
    // Two that haven't quite gone in yet.
    for (const [k, a] of [[0, 0.7], [1, 2.2]] as const) {
      const out = add(mul(f, Math.cos(a)), q, Math.sin(a));
      const root = add(add(at, d, -0.03), out, 0.1);
      const way = norm(add(mul(d, -0.75), out, 0.8));
      tube(o, { path: (v) => add(root, way, 0.1 * v), length: 0.1, radius: (v) => 0.0052 + 0.004 * v, gap: 0.006, len: 0.03, color: () => silver, glow: 0.34, cloth: tint('stoneDark', 0.7), ord: () => 0.42 + 0.03 * k, hold: () => ({ a: cuff }), sides: 5, steps: 3, guides: false });
    }
    const WHAT = m > 0 ? (['spoon', 'watch', 'key', 'sock', 'spoon'] as const) : (['key', 'fork', 'buttons', 'spoon', 'watch'] as const);
    WHAT.forEach((what, i) => {
      const a = ((i + 0.2) / WHAT.length) * Math.PI * 2;
      const out = add(mul(f, Math.cos(a)), q, Math.sin(a));
      const from = add(add(at, d, 0.02), out, 0.108);
      const b = list.length;
      const h: Hold = { a: b };
      const l = 0.055 + 0.075 * hash(i * 5 + m);
      const end = add(from, [0, -l, 0]);
      const chain = what === 'watch';
      line(o, [from, mul(add(from, end), 0.5), end], chain ? 0.0085 : 0.005, chain ? goldy : cream, 0.3, 0.46 + 0.05 * i, h, [0, 0, 1], chain ? 0.014 : 0.024);
      line(o, [from, mul(add(from, end), 0.5), end], chain ? 0.0085 : 0.005, chain ? goldy : cream, 0.3, 0.46 + 0.05 * i, h, [1, 0, 0], chain ? 0.014 : 0.024);
      const ord = 0.5 + 0.09 * i;
      if (what === 'spoon') spoon(end, 0.1, h, ord);
      else if (what === 'fork') spoon(end, 0.095, h, ord, true);
      else if (what === 'key') key(end, h, ord);
      else if (what === 'watch') watch(end, h, ord);
      else if (what === 'sock') sock(end, h, ord);
      else buttons(end, h, ord);
      list.push([from, hand, add(end, [0, -0.11, 0]), -0.9]);
    });
  }
  return piece(o, list);
}

// ------------------------------------------------------------------ on her back

/** Up out of the back of her coat, down, out behind, and up at the end with the white on it. */
const BRUSH: readonly P3[] = [[0, 0.98, -0.175], [0, 1.0, -0.33], [0, 0.86, -0.55], [0, 0.69, -0.82], [0, 0.68, -1.11], [0, 0.86, -1.36], [0, 1.1, -1.46]];

/** It says what it thinks. */
export function tail(): Piece {
  const o = fresh();
  const red = mixTint('madderBright', 'ginger', 0.45, 1.25);
  const flame = mixTint('madderBright', 'gold', 0.4, 1.25);
  const deep = mixTint('madder', 'moorit', 0.4, 1.15);
  const white = tint('oatPale', 1.3);
  const black = mixTint('crow', 'madderDeep', 0.3, 1.2);
  const path = through(BRUSH);
  const long = lengthOf(path);
  const fat = (v: number): number => 0.03 + 0.142 * bump(0.02 + 0.93 * v ** 0.92, 0.75);
  const N = BRUSH.length - 1;
  const hold = (v: number): Hold => {
    const u = Math.min(N - 1.001, v * N);
    const i = Math.floor(u);
    return u - i < 0.5 ? (i === 0 ? { a: 0 } : { a: i - 1, b: i, w: 0.5 + (u - i) }) : i + 1 < N ? { a: i, b: i + 1, w: u - i - 0.5 } : { a: i };
  };
  const dye = (v: number, a: number, h: number): Rgb => {
    const w = v + 0.045 * Math.sin(a * 5) + 0.03 * h;
    return w > 0.79 ? white : w > 0.71 ? black : Math.sin(a) < -0.45 ? (h > 0.5 ? flame : white) : h > 0.76 ? flame : h < 0.24 ? deep : red;
  };
  tube(o, { path, length: long, radius: (v) => fat(v) * 0.74, gap: 0.0148, len: 0.075, color: (a, v) => mul(dye(v, a, hash(Math.floor(a * 9))), 0.82) as Rgb, glow: 0.16, cloth: mixTint('madderDeep', 'bark', 0.5, 0.5), ord: (v) => 0.02 + 0.8 * v, hold, sides: 10, steps: 24 });
  const COUNT = 190;
  for (let i = 0; i < COUNT; i++) {
    const v = 0.015 + 0.955 * ((i + 0.5) / COUNT);
    const a = i * 2.39996;
    const c = path(v);
    const t = norm(sub(path(Math.min(1, v + 0.02)), path(Math.max(0, v - 0.02))));
    const s = norm(cross(t, [1, 0, 0]));
    const n = add(mul([1, 0, 0], Math.cos(a)), s, -Math.sin(a));
    const r = fat(v);
    const h = hash(i * 7);
    const l = 0.13 + 0.09 * h;
    const from = add(c, n, r * 0.66);
    const color = dye(v + 0.02, n[1] < -0.45 ? -Math.PI / 2 : Math.PI / 2, h);
    leaf(o, {
      ...spineOf([from, add(add(from, t, l * 0.5), n, r * 0.34), add(add(from, t, l), n, r * (0.44 + 0.2 * h))], n),
      wide: (u) => 0.021 * bump(0.16 + 0.82 * u, 0.7) + 0.0015, cup: -0.3, gap: 0.0098, len: 0.052, color: (u) => (Math.abs(u) > 0.6 ? (mul(color, 0.8) as Rgb) : color), glow: () => 0.19,
      cloth: mul(color, 0.42) as Rgb, ord: () => 0.04 + 0.9 * v, hold: () => hold(Math.min(1, v + 0.05)), flutter: (u) => 0.025 * u * u, steps: 3, ...(i % 3 === 0 ? { gilt: 0.03 } : {}),
    });
  }
  return piece(o, BRUSH.slice(0, N).map((p, i): Joint => [p, i === 0 ? BONE.hips : mine(i - 1), BRUSH[i + 1], i === 0 ? 0.12 : 0.36 + 0.09 * i, p]));
}

/** How many strings of drops there are, and which bone is the other thing it does. */
export const DROPS = 26;
/** Where it hangs, and how much of the ground it is over. */
export const CLOUD: P3 = [0, 2.36, -0.06];
export const [CLOUD_X, CLOUD_Z] = [0.4, 0.27];

/** It came in when she came in. Its bones: itself, and then the drops, and then a bit of temper. */
export function rain(): Piece {
  const o = fresh();
  const pale = mixTint('oatPale', 'indigoPale', 0.25, 1.15);
  const mid = mixTint('indigoPale', 'stonePale', 0.45, 0.95);
  const dark = mixTint('slate', 'indigo', 0.5, 1.05);
  const under = tint('indigoDeep', 0.75);
  const lobes: readonly (readonly [number, number, number, number])[] = [[0, 0.06, 0, 0.215], [0.24, -0.005, 0.02, 0.17], [-0.25, 0.0, -0.01, 0.18], [0.41, -0.045, 0, 0.115], [-0.42, -0.04, 0.02, 0.12], [0.1, 0.0, 0.17, 0.155], [-0.12, -0.01, 0.16, 0.14], [0.12, 0.0, -0.17, 0.15], [-0.13, 0.01, -0.16, 0.15]];
  const inside = (p: P3, not: number): boolean => lobes.some(([x, y, z, r], i) => i !== not && Math.hypot(p[0] - x, (p[1] - y) / 0.86, p[2] - z) < r * 0.93);
  lobes.forEach(([x, y, z, r], k) => {
    const many = Math.round((4 * r * r) / (0.036 * 0.036));
    for (let i = 0; i < many; i++) {
      const up = 1 - (2 * (i + 0.5)) / many;
      const s = Math.sqrt(1 - up * up);
      const a = i * 2.39996 + k;
      const d: P3 = [Math.sin(a) * s, up, Math.cos(a) * s];
      const p: P3 = [x + d[0] * r, y + d[1] * r * 0.86, z + d[2] * r];
      if (inside(p, k)) continue;
      const h = p[1] / 0.2 + 0.22 * hash(i * 3 + k);
      curl(o, add(CLOUD, p), d, 0.033 + 0.013 * hash(i + k), h > 0.55 ? pale : h > -0.05 ? mid : dark, 0.05 + 0.55 * hash(i * 5 + k), { a: 0 }, i & 1 ? 1 : -1);
    }
    const [U, W] = [12, 7];
    const ids = Array.from({ length: W + 1 }, (_, j) => Array.from({ length: U }, (_2, i) => {
      const [b, a] = [(j / W) * Math.PI, (i / U) * Math.PI * 2];
      const d: P3 = [Math.sin(b) * Math.sin(a), Math.cos(b), Math.sin(b) * Math.cos(a)];
      return o.cloth(add(CLOUD, [x + d[0] * r * 0.97, y + d[1] * r * 0.83, z + d[2] * r * 0.97]), d, d[1] > 0 ? (mul(mid, 0.45) as Rgb) : under, 0.05 + 0.5 * hash(k), { a: 0 });
    }));
    for (let j = 0; j < W; j++)
      for (let i = 0; i < U; i++) {
        const [a, b, c, d] = [(ids[j] as number[])[i], (ids[j] as number[])[(i + 1) % U], (ids[j + 1] as number[])[i], (ids[j + 1] as number[])[(i + 1) % U]] as [number, number, number, number];
        o.tri(a, c, b);
        o.tri(b, c, d);
      }
  });
  for (let k = 0; k < DROPS; k++)
    for (let i = 0; i < 4; i++) {
      const p: P3 = [0.07 * (hash(k * 5 + i) - 0.5), -0.2 * i, 0.07 * (hash(k * 3 + i) - 0.5)];
      const l = 0.042 + 0.016 * hash(k + i * 3);
      // Something in the middle of it, or it is only a loop.
      const c = i & 1 ? pale : tint('indigoPale', 1.6);
      const ord = 0.62 + 0.3 * hash(k + i);
      const [foot, tip] = [-1, 1].map((e) => o.cloth(add(p, [0, e * l * (e > 0 ? 1.5 : 0.62), 0]), [0, e, 0], mul(c, 0.7) as Rgb, ord, { a: 1 + k })) as [number, number];
      const belly = [0, 1, 2, 3].map((q) => {
        const n: P3 = [Math.sin(q * 1.5708), 0, Math.cos(q * 1.5708)];
        return o.cloth(add(p, [n[0] * 0.0105, -l * 0.16, n[2] * 0.0105]), n, mul(c, 0.8) as Rgb, ord, { a: 1 + k });
      });
      for (let q = 0; q < 4; q++) {
        const [a, b] = [belly[q], belly[(q + 1) % 4]] as [number, number];
        o.tri(a, b, tip);
        o.tri(b, a, foot);
      }
      for (let q = 0; q < 4; q++) {
        const n: P3 = [Math.sin(q * 1.5708), 0, Math.cos(q * 1.5708)];
        o.stitch(add(p, [n[0] * 0.006, l * 0.36, n[2] * 0.006]), [-n[0] * 0.009, l * 1.9, -n[2] * 0.009], n, 0.0092, c, 0.5, ord, { a: 1 + k });
      }
    }
  // It has a lining. They do say.
  const rim = (v: number): P3 => [Math.sin(v * Math.PI * 2) * 0.47, -0.075 + 0.03 * Math.cos(v * Math.PI * 14), Math.cos(v * Math.PI * 2) * 0.3];
  edging(o, (v) => add(CLOUD, rim(v)), (v) => norm([Math.sin(v * Math.PI * 2) * 0.55, -1, Math.cos(v * Math.PI * 2) * 0.55]), (v) => norm([Math.sin(v * Math.PI * 2), 0.2, Math.cos(v * Math.PI * 2)]), 0.075, () => 0.45, () => ({ a: 0 }));
  // It has only ever hit a hen.
  const bolt: P3[] = [[0.02, 0, 0], [-0.075, -0.16, 0], [0.03, -0.17, 0], [-0.06, -0.36, 0]];
  for (let i = 0; i < 3; i++) {
    const [p, q] = [bolt[i] as P3, bolt[i + 1] as P3];
    leaf(o, { ...spineOf([p, mul(add(p, q), 0.5), q], [0, 0, 1]), wide: (v) => (i === 2 ? 0.026 * (1 - v) : 0.027) + 0.002, gap: 0.0088, len: 0.036, color: () => tint('goldPale', 1.8), glow: () => 1.5, cloth: tint('gold', 0.8), ord: () => 0.96, hold: () => ({ a: 1 + DROPS }), steps: 2 });
  }
  return piece(o, [[CLOUD, BONE.chest, [0, 3.1, -0.06], 0.42, [0, 1.5, 0]], ...Array.from({ length: DROPS + 1 }, (): Joint => [NOTHING, BONE.hips])]);
}

// ------------------------------------------------------------------ on her feet

/** How many footprints she can be sorry for at once. */
export const PRINTS = 12;

/** One frond of it, flat on the ground, with everything that grows off a frond. */
function fern(o: Pattern, a: number, r0: number, r1: number, c: Rgb, tip: Rgb, w: number, ord: (s: number) => number, hold: Hold): void {
  const d: P3 = [Math.sin(a), 0, Math.cos(a)];
  const s: P3 = [d[2], 0, -d[0]];
  const up: P3 = [0, 1, 0];
  const n = Math.max(3, Math.round((r1 - r0) / 0.05));
  o.thread = o.fresh();
  for (let i = 0; i < n; i++) {
    const k = (i + 0.5) / n;
    const at = add(add(mul(d, mix(r0, r1, k)), up, 0.012), s, 0.02 * Math.sin(k * 5 + a * 3));
    o.stitch(at, mul(d, ((r1 - r0) / n) * 1.25), up, w * (1.25 - 0.6 * k), k > 0.7 ? tip : c, 0.42, ord(k), hold);
    const l = (r1 - r0) * 0.3 * bump(0.12 + 0.86 * k, 0.8);
    for (const m of both) {
      const way = norm(add(mul(d, 0.62), s, m));
      const long = Math.max(0.03, l);
      for (let j = 0; j < Math.max(1, Math.round(long / 0.055)); j++) o.stitch(add(add(at, way, 0.03 + j * 0.05), up, 0.002), mul(way, 0.06), up, w * 0.8, j ? tip : c, 0.4, ord(k) + 0.03, hold);
    }
  }
  o.thread = -1;
}

/** Wherever she treads. Its bones: what is round her now, where she has been, and what it has done to her boots. */
export function frost(joints: readonly P3[]): Piece {
  const o = fresh();
  o.fray = 0.2;
  const ice = mixTint('oatPale', 'indigoPale', 0.3, 1.45);
  const white = tint('oatPale', 1.55);
  const blue = tint('indigoPale', 1.6);
  const hold: Hold = { a: 0 };
  for (let i = 0; i < 11; i++) {
    const a = ((i + 0.3 * hash(i)) / 11) * Math.PI * 2;
    fern(o, a, 0.14, 0.72 + 0.3 * hash(i * 3 + 1), i & 1 ? ice : white, blue, 0.021, (k) => 0.05 + 0.75 * k, hold);
    // A star on the end of each, on a kind morning.
    sparkle(o, round(a, 0.8 + 0.3 * hash(i * 3 + 1), 0.016), [0, 1, 0], 0.15, 0.8, hold);
  }
  // It stands up in it, here and there, and you would know about it if you sat down.
  const spike = (p: P3, d: P3, l: number, w: number, h: Hold, ord: number): void => leaf(o, { ...spineOf([p, add(p, d, l * 0.5), add(p, d, l)], Math.abs(d[1]) > 0.7 ? [0.3, 0, 1] : [0, 1, 0.2]), wide: (v) => w * (1 - v) ** 0.9 + 0.0015, cup: -0.6, gap: 0.0088, len: 0.036, color: (u) => (u > 0.1 ? white : blue), glow: () => 0.36, cloth: tint('indigoPale', 0.8), ord: (v) => ord + 0.08 * v, hold: () => h, steps: 2 });
  for (let i = 0; i < 26; i++) {
    const a = i * 2.39996;
    const r = 0.3 + 0.62 * Math.sqrt(hash(i * 7));
    const p = round(a, r, 0);
    for (const k of [0, 1, 2]) spike(add(p, round(a + k * 2, 0.02, 0)), norm([Math.sin(a + k * 2.1) * 0.35, 1, Math.cos(a + k * 2.1) * 0.35]), (0.075 + 0.08 * hash(i + k)) * (k ? 0.7 : 1), 0.0135, hold, 0.4 + 0.4 * r);
  }
  for (let k = 0; k < PRINTS; k++) {
    const h: Hold = { a: 1 + k };
    leaf(o, { ...spineOf([[0, 0.014, -0.125], [0, 0.016, 0], [0, 0.014, 0.14]], [0, 1, 0]), wide: (v) => (v < 0.36 ? 0.04 : 0.053) * bump(0.1 + 0.82 * v, 0.35), gap: 0.0128, len: 0.05, color: (u) => (Math.abs(u) > 0.62 ? ice : white), glow: () => 0.36, cloth: tint('indigoPale', 0.7), ord: () => 0.3, hold: () => h, steps: 3 });
    sparkle(o, [0, 0.022, 0], [0, 1, 0], 0.13, 0.5, h);
    for (let i = 0; i < 8; i++) fern(o, ((i + 0.5) / 8) * Math.PI * 2, i % 4 === 0 || i % 4 === 3 ? 0.14 : 0.07, 0.24 + 0.09 * hash(i + k * 3), ice, blue, 0.016, () => 0.5, h);
  }
  const list: Joint[] = Array.from({ length: 1 + PRINTS }, (): Joint => [NOTHING, BONE.hips]);
  for (const m of both) {
    const ankle = joints[m > 0 ? BONE.footL : BONE.footR] as P3;
    const h: Hold = { a: list.length };
    for (let i = 0; i < 13; i++) {
      const a = (i / 13) * Math.PI * 2;
      spike(add(ankle, round(a, 0.074, 0.055, 0.01)), norm([Math.sin(a) * 0.75, i & 1 ? 0.7 : 0.3, Math.cos(a) * 0.75]), 0.075 + 0.05 * hash(i * 3 + m), 0.015, h, 0.2);
    }
    for (let i = 0; i < 12; i++) curl(o, add(ankle, round((i / 12) * Math.PI * 2, 0.078, 0.03 + 0.03 * (i & 1), 0.01)), round((i / 12) * Math.PI * 2, 1, 0.2), 0.026, i & 1 ? white : ice, 0.15, h);
    list.push([ankle, m > 0 ? BONE.footL : BONE.footR, null, 0, [ankle[0], 0, ankle[2]]]);
  }
  return piece(o, list);
}

/** They were somebody else's, too, and nobody asked what had become of her. */
export function dance(joints: readonly P3[]): Piece {
  const o = fresh();
  const red = tint('madderBright', 1.2);
  const deep = mixTint('madder', 'madderDeep', 0.4, 1.25);
  const goldy = tint('gold', 1.4);
  const cream = tint('oatPale', 1.25);
  const under = tint('madderDeep', 0.45);
  const list: Joint[] = [];
  for (const m of both) {
    const [ankle, shin] = [joints[m > 0 ? BONE.footL : BONE.footR] as P3, joints[m > 0 ? BONE.shinL : BONE.shinR] as P3];
    const base = list.length;
    const [foot, leg, bow, trail] = [base, base + 1, base + 2, base + 3];
    const s = (x: number, y: number, z: number): P3 => [ankle[0] + m * x, y, z];
    // White stockings, with ribbon up them, over and under.
    tube(o, {
      path: through([s(0, 0.1, 0.0), s(0, 0.24, 0.0), s(0, 0.46, 0.01)]), length: 0.36, radius: (v) => mix(0.062, 0.089, v ** 0.8), gap: 0.0118, len: 0.038,
      color: (a, v) => {
        const t = v * 5.2;
        const k = Math.min(Math.abs((((a / Math.PI + t) % 2) + 2) % 2 - 1), Math.abs((((a / Math.PI - t) % 2) + 2) % 2 - 1));
        return k < 0.17 ? red : k < 0.24 ? deep : cream;
      },
      glow: 0.2, cloth: tint('oatDark', 0.5), ord: (v) => 0.36 + 0.34 * v, hold: (v) => between(v, foot, leg, 0.1, 0.45), sides: 11, steps: 8,
    });
    const path = through([s(0, 0.105, -0.098), s(0, 0.085, -0.045), s(0, 0.078, 0.04), s(0.004, 0.058, 0.15), s(0.01, 0.04, 0.25), s(0.014, 0.058, 0.325), s(0.016, 0.115, 0.36)]);
    tube(o, {
      path, length: lengthOf(path), radius: (v) => (v < 0.1 ? mix(0.045, 0.069, v / 0.1) : v < 0.42 ? 0.071 : mix(0.071, 0.009, ((v - 0.42) / 0.58) ** 0.85)), gap: 0.0108, len: 0.042, up: [1, 0, 0], squash: 0.9,
      color: (a, v) => (v > 0.9 ? goldy : Math.abs(v - 0.42) < 0.035 ? goldy : v > 0.45 && Math.sin(a * 6) > 0.82 ? deep : red), glow: 0.24, cloth: under,
      ord: (v) => 0.03 + 0.3 * v, hold: () => ({ a: foot }), sides: 11, steps: 16,
    });
    tube(o, { path: (v) => s(0, 0.055 - 0.052 * v, -0.075), length: 0.055, radius: (v) => mix(0.034, 0.022, v), gap: 0.0098, len: 0.026, color: (_, v) => (v > 0.7 ? goldy : deep), glow: 0.24, cloth: under, ord: () => 0.03, hold: () => ({ a: foot }), sides: 8, steps: 2, guides: false });
    // A gold edge round the top of each, and a bow the size of a cabbage on the back of the heel.
    tube(o, { path: (v) => add(s(0, 0.135, -0.012), [Math.sin(v * Math.PI * 2) * 0.073, 0.014 * Math.cos(v * Math.PI * 2), Math.cos(v * Math.PI * 2) * 0.079]), length: 0.48, radius: () => 0.0115, gap: 0.0088, len: 0.03, spiral: 22, color: () => goldy, glow: 0.36, cloth: tint('goldDeep', 0.5), ord: () => 0.34, hold: () => ({ a: foot }), sides: 5, steps: 14, guides: false });
    const knot = s(0, 0.2, -0.092);
    // And a frill, and a star on the toe, if she is wanted at the wedding.
    edging(o, (v) => add(s(0, 0.158, -0.008), [Math.sin(v * Math.PI * 2) * 0.08, 0, Math.cos(v * Math.PI * 2) * 0.086]), (v) => norm([Math.sin(v * Math.PI * 2), 0.35, Math.cos(v * Math.PI * 2)]), (v) => norm([Math.sin(v * Math.PI * 2) * 0.35, 1, Math.cos(v * Math.PI * 2) * 0.35]), 0.08, () => 0.4, () => ({ a: foot }));
    sparkle(o, s(0.016, 0.135, 0.375), norm([0, 0.3, 1]), 0.105, 0.4, { a: foot });
    for (const k of both) {
      leaf(o, { ...spineOf([knot, add(knot, [k * 0.075, 0.062, -0.045]), add(knot, [k * 0.135, 0.02, -0.06]), add(knot, [k * 0.03, -0.012, -0.04])], [0, 0.35, -1]), wide: (v) => 0.034 * bump(0.1 + 0.8 * v, 0.6) + 0.002, gap: 0.0092, len: 0.036, color: (u) => (Math.abs(u) > 0.76 ? deep : red), glow: () => 0.25, cloth: under, ord: () => 0.74, hold: () => ({ a: bow }), flutter: (v) => 0.012 * v, steps: 6, gilt: 0.026 });
      leaf(o, { ...spineOf([knot, add(knot, [k * 0.05, -0.05, -0.09]), add(knot, [k * 0.085, -0.075, -0.2]), add(knot, [k * 0.07, -0.13, -0.3])], [0, 1, -0.4]), wide: (v) => 0.016 + 0.012 * v, gap: 0.0092, len: 0.04, color: (u, v) => (v > 0.92 ? goldy : Math.abs(u) > 0.7 ? deep : red), glow: () => 0.25, cloth: under, ord: (v) => 0.78 + 0.16 * v, hold: () => ({ a: trail }), flutter: (v) => 0.05 * v * v, steps: 6 });
    }
    curl(o, add(knot, [0, 0, -0.02]), [0, 0.2, -1], 0.024, goldy, 0.76, { a: bow });
    const floor: P3 = [ankle[0], 0, ankle[2]];
    list.push([ankle, m > 0 ? BONE.footL : BONE.footR, null, 0, floor], [shin, m > 0 ? BONE.shinL : BONE.shinR, null, 0, floor], [knot, mine(leg), add(knot, [0, 0.03, -0.09]), 0.4], [knot, mine(leg), add(knot, [0, -0.13, -0.3]), 0.85]);
  }
  return piece(o, list);
}

// ------------------------------------------------------------------ and where her shadow ought to be

/** How far behind her it stands. */
export const STONE = 0.92;

/** It was a lovely do. Its bones: the ground, and the stone. */
export function dead(): Piece {
  const o = fresh();
  const [RX, RZ] = [0.52, 0.84];
  const Z = -0.3;
  const plot: Hold = { a: 0 };
  const grass = [tint('moss', 1.55), tint('mossDark', 1.5), mixTint('moss', 'sage', 0.5, 1.35)];
  // The turf has been put back, and patted.
  for (let i = -13; i <= 13; i++) {
    const x = i * 0.0385;
    const half = RZ * Math.sqrt(Math.max(0, 1 - (x / RX) ** 2));
    o.thread = o.fresh();
    for (let z = -half + 0.05 * hash(i); z < half; z += 0.068) {
      const lift = 0.02 + 0.05 * bump(0.5 + (0.5 * x) / RX, 1.2) * bump(0.5 + (0.5 * z) / RZ, 1.2);
      const c = grass[Math.floor(hash(i * 13 + z * 40) * 3)] as Rgb;
      o.stitch([x, lift, Z + z], [0.02 * (hash(z * 60) - 0.5), 0.016, 0.092], [0, 1, 0], 0.045, c, 0.14, 0.08 + 0.4 * hash(i + z * 9), plot);
    }
  }
  o.thread = -1;
  const [A, B] = [16, 3];
  const ids = Array.from({ length: B + 1 }, (_, j) => Array.from({ length: A }, (_2, i) => {
    const [k, a] = [j / B, (i / A) * Math.PI * 2];
    return o.cloth([Math.sin(a) * RX * k, 0.012 + 0.05 * (1 - k * k), Z + Math.cos(a) * RZ * k], [0, 1, 0], tint('mossDark', 0.55), 0.1 + 0.3 * k, plot);
  }));
  for (let j = 0; j < B; j++) for (let i = 0; i < A; i++) {
    const [a, b, c, d] = [(ids[j] as number[])[i], (ids[j] as number[])[(i + 1) % A], (ids[j + 1] as number[])[i], (ids[j + 1] as number[])[(i + 1) % A]] as [number, number, number, number];
    if (j) o.tri(a, c, b);
    o.tri(b, c, d);
  }
  // Everybody brought something.
  const kinds: readonly (readonly [Rgb, Rgb, number])[] = [[tint('oatPale', 1.3), tint('gold', 1.4), 9], [tint('madderBright', 1.15), tint('crow', 0.8), 5], [tint('indigoPale', 1.4), tint('goldPale', 1.3), 6], [tint('goldPale', 1.25), tint('madderBright', 1.0), 7]];
  for (let i = 0; i < 30; i++) {
    const a = ((i + 0.4 * hash(i)) / 30) * Math.PI * 2;
    const [c, eye, petals] = kinds[(i * 7 + (i >> 2)) % 4] as (typeof kinds)[number];
    const p: P3 = [Math.sin(a) * RX * (1 + 0.05 * hash(i * 3)), 0, Z + Math.cos(a) * RZ * (1 + 0.04 * hash(i * 5))];
    const tall = 0.07 + 0.075 * hash(i * 11);
    const top = add(p, [Math.sin(a) * 0.03, tall, Math.cos(a) * 0.03]);
    for (const n of [[0, 0, 1], [1, 0, 0]] as P3[]) o.stitch(mul(add(p, top), 0.5), mul(sub(top, p), 1.1), n, 0.0105, grass[i % 3] as Rgb, 0.15, 0.4, plot);
    const from = add(p, [0, 0.01, 0]);
    sprig(o, from, norm([Math.sin(a + 1), 0.8, Math.cos(a + 1)]), [Math.sin(a), 0.5, Math.cos(a)], 0.068, 0.018, grass[(i + 1) % 3] as Rgb, grass[2] as Rgb, 0.42, plot);
    flower(o, top, norm([Math.sin(a) * 0.55, 1, Math.cos(a) * 0.55 - 0.25]), 0.044 + 0.02 * hash(i * 9), petals, c, eye, 0.5 + 0.3 * hash(i * 2), plot, 0.4);
  }
  // Paid for by subscription.
  const [W, H, T] = [0.54, 0.84, 0.115];
  const slab: Hold = { a: 1 };
  const stone = mixTint('stonePale', 'oatPale', 0.35, 1.02);
  const joint = mixTint('stone', 'indigoPale', 0.3, 0.95);
  const moss = mixTint('moss', 'sage', 0.4, 1.25);
  const ord = (v: number): number => 0.1 + 0.6 * v;
  const top = (u: number): number => 1 - 0.26 * (1 - Math.sqrt(Math.max(0, 1 - (2 * u - 1) ** 2)));
  for (const m of both) {
    panel(o, {
      at: [-m * (W / 2), -0.06, m * (T / 2)], u: [m * W, 0, 0], v: [0, H, 0], gap: 0.0152, len: 0.056,
      color: (u, v) => {
        const edge = Math.min(u * W, (1 - u) * W, (top(u) - v) * H);
        return v * H < 0.16 + 0.05 * noise3(u * 7, 1, m) ? (hash(Math.floor(u * 40) + Math.floor(v * 60) * 7) > 0.45 ? moss : joint) : edge < 0.05 && edge > 0.03 ? joint : hash(Math.floor(v * 50) * 3 + Math.floor(u * 9)) > 0.8 ? joint : stone;
      },
      cut: (u, v) => v < top(u), cloth: tint('stoneDark', 0.55), ord: (_, v) => ord(v), hold: () => slab, steps: [12, 14], glow: () => 0.17,
    });
    // HERE LIES. Well, somebody has to say it.
    const size = 0.0092;
    const write = (text: string, y: number): void => {
      const wide = [...text].reduce((s, ch) => s + glyph(ch).width + 3.4, -3.4) * size;
      let x = -wide / 2;
      for (const ch of text) {
        const g = glyph(ch);
        for (const q of g.strokes) if (q.length > 1) for (let i = 0; i + 1 < q.length; i++) {
          const [a, b] = [q[i], q[i + 1]] as [readonly [number, number], readonly [number, number]];
          const on = (p: readonly [number, number]): P3 => [m * (x + p[0] * size), y + p[1] * size, m * (T / 2 + 0.013)];
          const [p, e] = [on(a), on(b)];
          const l = Math.hypot(...sub(e, p));
          const parts = Math.max(1, Math.round(l / 0.03));
          for (let k = 0; k < parts; k++) o.stitch(add(p, sub(e, p), (k + 0.5) / parts), mul(sub(e, p), 1.35 / parts), [0, 0, m], 0.0165, tint('madderBright', 1.05), 0.3, 0.8, slab);
        }
        x += (g.width + 3.4) * size;
      }
    };
    write('HERE', 0.485);
    write('LIES', 0.295);
  }
  // The thickness of it, all the way up one side, over, and down the other.
  const rim = Array.from({ length: 19 }, (_, i): P3 => {
    const u = i / 18;
    const w = 0.5 - 0.5 * Math.cos(u * Math.PI);
    return [(w - 0.5) * W, -0.06 + top(w) * H, 0];
  });
  const edge: P3[] = [[-W / 2, -0.06, 0], [-W / 2, 0.28, 0], ...rim, [W / 2, 0.28, 0], [W / 2, -0.06, 0]];
  for (let i = 0; i + 1 < edge.length; i++) {
    const [p, q] = [edge[i] as P3, edge[i + 1] as P3];
    const d = sub(q, p);
    const n = norm(cross(d, [0, 0, 1]));
    const out: P3 = n[1] < 0 || (Math.abs(n[1]) < 0.1 && n[0] * p[0] < 0) ? (mul(n, -1) as P3) : n;
    const l = Math.hypot(...d);
    for (let k = 0; k < 7; k++) for (let e = 0; e < Math.max(1, Math.round(l / 0.05)); e++) {
      const parts = Math.max(1, Math.round(l / 0.05));
      o.stitch(add(add(p, d, (e + 0.5) / parts), [0, 0, ((k + 0.5) / 7 - 0.5) * T]), mul(d, 1.2 / parts), out, 0.026, k & 1 ? stone : joint, 0.16, ord((p[1] + 0.06) / H), slab);
    }
    const c = [[p, -1], [p, 1], [q, -1], [q, 1]].map(([b, s]) => o.cloth(add(b as P3, [0, 0, ((s as number) * T) / 2]), out, tint('stoneDark', 0.55), ord(((b as P3)[1] + 0.06) / H), slab)) as [number, number, number, number];
    const right = cross(sub(add(p, [0, 0, T]), p), d);
    if (right[0] * out[0] + right[1] * out[1] > 0) { o.tri(c[0], c[1], c[2]); o.tri(c[1], c[3], c[2]); } else { o.tri(c[0], c[2], c[1]); o.tri(c[1], c[2], c[3]); }
  }
  // And a wreath on the corner of it, that has slipped.
  const hung: P3 = [-0.215, 0.775, 0];
  for (let i = 0; i < 22; i++) {
    const a = (i / 22) * Math.PI * 2;
    const n: P3 = [0, 0.1, -1];
    const p = add(hung, [Math.sin(a) * 0.092, Math.cos(a) * 0.092, -T / 2 - 0.03]);
    sprig(o, p, norm([Math.cos(a) + 0.5 * Math.sin(a), -Math.sin(a) + 0.5 * Math.cos(a), -0.3]), n, 0.072, 0.022, grass[i % 3] as Rgb, grass[2] as Rgb, 0.84, slab, 0.008);
    if (i % 4 === 0) flower(o, add(p, n, 0.015), n, 0.034, 6, (kinds[(i / 4) % 4] as (typeof kinds)[number])[0], (kinds[(i / 4) % 4] as (typeof kinds)[number])[1], 0.88, slab);
  }
  return piece(o, [[NOTHING, BONE.hips], [NOTHING, BONE.hips]]);
}

/** How many times it is folded, and how far it is from one fold to the next. */
export const FOLDS = 9;
export const FOLD = 0.27;

/** The end of the day, and she is wearing it out. It lies along −z, and every fold of it is a bone. */
export function nightfall(): Piece {
  const o = fresh();
  const long = (FOLDS - 1) * FOLD;
  const deep = mixTint('indigoDeep', 'indigo', 0.35, 1.05);
  const blue = tint('indigo', 1.2);
  const dusk = mixTint('indigo', 'madder', 0.42, 1.3);
  const goldy = tint('goldPale', 1.6);
  const silver = mixTint('oatPale', 'indigoPale', 0.25, 1.5);
  const hold = (z: number): Hold => {
    const u = Math.min(FOLDS - 1.001, Math.max(0, -z / FOLD));
    const i = Math.floor(u);
    return { a: i, b: i + 1, w: u - i };
  };
  /** How far out it goes on each side. */
  const half = (v: number): number => 0.17 + 0.62 * Math.sin(Math.min(1, v * 1.12) * 1.45) * (v > 0.86 ? Math.sqrt(Math.max(0.02, 1 - ((v - 0.86) / 0.14) ** 2 * 0.72)) : 1);
  const lift = (x: number, v: number): number => 0.024 + 0.02 * (0.5 + 0.5 * Math.sin(x * 15 + v * 5)) * v;
  const lanes = 41;
  const first = o.fresh(lanes * 2 + 1);
  for (let i = -lanes; i <= lanes; i++) {
    o.thread = first + i + lanes;
    const x = i * 0.0205;
    for (let z = 0.03 * (i & 1) + 0.04 * hash(i); z < long; z += 0.088) {
      const v = z / long;
      const w = half(v);
      if (Math.abs(x) > w) continue;
      const out = Math.max(Math.abs(x) / w, v ** 3);
      const near = noise3(x * 3, z * 3, 2);
      o.stitch([x, lift(x, v), -z], [0, 0, 0.104], [0, 1, 0], 0.031, out > 0.93 ? goldy : out > 0.86 ? dusk : near > 0.12 ? blue : deep, out > 0.93 ? 0.42 : 0.17, 0.04 + 0.72 * v, hold(-z));
    }
  }
  o.thread = -1;
  const [A, B] = [8, 20];
  const ids = Array.from({ length: B + 1 }, (_, j) => Array.from({ length: A + 1 }, (_2, i) => {
    const v = j / B;
    const x = ((i / A) * 2 - 1) * half(v);
    return o.cloth([x, lift(x, v) - 0.008, -v * long], [0, 1, 0], tint('indigoDeep', 0.62), 0.04 + 0.72 * v, hold(-v * long));
  }));
  for (let j = 0; j < B; j++) for (let i = 0; i < A; i++) {
    const [a, b, c, d] = [(ids[j] as number[])[i], (ids[j] as number[])[i + 1], (ids[j + 1] as number[])[i], (ids[j + 1] as number[])[i + 1]] as [number, number, number, number];
    o.tri(a, b, c);
    o.tri(b, d, c);
  }
  // Stars, and it matters which.
  const star = (x: number, v: number, s: number, c: Rgb): void => {
    const p: P3 = [x, lift(x, v) + 0.012, -v * long];
    for (let k = 0; k < 4; k++) {
      const a = (k / 4) * Math.PI;
      o.stitch(add(p, [0, 0.0012 * k, 0]), [Math.sin(a) * s * (k & 1 ? 0.62 : 1), 0, Math.cos(a) * s * (k & 1 ? 0.62 : 1)], [0, 1, 0], s * 0.17, c, 1.15, 0.12 + 0.72 * v, hold(-v * long));
    }
  };
  for (let i = 0; i < 46; i++) {
    const v = 0.1 + 0.84 * ((i + 0.5) / 46);
    const x = ((i * 0.618) % 1) * 2 - 1;
    // Not in the way of the ones that are something.
    if (v > 0.5 && v < 0.82 && x < 0.1) continue;
    star(x * half(v) * 0.82, v, 0.035 + 0.045 * hash(i * 3) ** 2, i % 3 ? silver : goldy);
  }
  const plough: readonly (readonly [number, number])[] = [[-0.6, 0.55], [-0.44, 0.585], [-0.29, 0.6], [-0.15, 0.635], [-0.13, 0.735], [0.05, 0.755], [0.085, 0.65]];
  const at = ([x, v]: readonly [number, number]): P3 => [x, lift(x, v) + 0.009, -v * long];
  for (const [a, b] of [[0, 1], [1, 2], [2, 3], [3, 4], [4, 5], [5, 6], [6, 3]] as const) {
    const [p, q] = [at(plough[a] as readonly [number, number]), at(plough[b] as readonly [number, number])];
    line(o, [p, mul(add(p, q), 0.5), q], 0.0075, silver, 0.7, 0.62, hold(mul(add(p, q), 0.5)[2]), [0, 1, 0], 0.04);
  }
  for (const p of plough) star(p[0], p[1], 0.095, goldy);
  // And the moon, on its back.
  const m: P3 = [0.36, 0, -0.42 * long];
  for (let i = 0; i < 30; i++) for (let k = 0; k < 3; k++) {
    const a = -1.95 + (3.9 * i) / 29;
    const r0 = 0.15;
    const thick = 0.075 * bump(0.03 + (0.94 * i) / 29, 0.8);
    const r = r0 - thick * ((k + 0.5) / 3);
    const p: P3 = [m[0] + Math.sin(a) * r, 0, m[2] + Math.cos(a) * r];
    o.stitch([p[0], lift(p[0], -p[2] / long) + 0.012, p[2]], mul([Math.cos(a), 0, -Math.sin(a)], 0.032), [0, 1, 0], 0.016 + 0.1 * thick, k ? silver : goldy, 0.95, 0.5, hold(p[2]));
  }
  // Bound, down both sides, for an evening that people were sorry to see the end of.
  for (const m of both) edging(o, (v) => [m * half(v * 0.94 + 0.03), lift(half(v), v) + 0.006, -(v * 0.94 + 0.03) * long], () => [m, 0, -0.25], () => [0, 1, 0], 0.09, (v) => 0.05 + 0.72 * v, (v) => hold(-(v * 0.94 + 0.03) * long));
  // A fringe to it, which is what sweeps up.
  for (let i = 0; i <= 60; i++) {
    const x = ((i / 60) * 2 - 1) * half(1) * 0.98;
    o.stitch([x, 0.03, -long - 0.03], [0.012 * (hash(i) - 0.5), 0, 0.085], [0, 1, 0], 0.013, i % 4 ? goldy : silver, 0.6, 0.86, hold(-long), 0.02);
  }
  return piece(o, Array.from({ length: FOLDS }, (_, i): Joint => [[0, 0, -i * FOLD], BONE.hips]));
}

/** Every bone it has: where, and what it is fast to. */
export const WOLF: readonly (readonly [P3, number])[] = [
  [[0, 0.72, -0.4], -1], [[0, 0.75, 0.18], 0], [[0, 0.83, 0.34], 1], [[0, 0.99, 0.5], 2], [[0, 0.945, 0.57], 3],
  [[0.088, 0.68, 0.23], 1], [[0.092, 0.37, 0.21], 5], [[-0.088, 0.68, 0.23], 1], [[-0.092, 0.37, 0.21], 7],
  [[0.09, 0.68, -0.4], 0], [[0.1, 0.42, -0.33], 9], [[-0.09, 0.68, -0.4], 0], [[-0.1, 0.42, -0.33], 11],
  [[0, 0.75, -0.52], 0], [[0, 0.56, -0.72], 13],
];

/** Nobody has asked her about it, and it is certainly not her place to say. */
export function wolf(): Piece {
  const o = fresh();
  const grey = mixTint('indigoPale', 'stone', 0.45, 0.92);
  const dark = mixTint('indigoDeep', 'iron', 0.45, 1.35);
  const pale = mixTint('stonePale', 'oatPale', 0.45, 1.05);
  const black = tint('crow', 0.75);
  const red = tint('madderBright', 1.2);
  const under = mixTint('indigoDeep', 'iron', 0.5, 0.55);
  const coat = (n: number, h: number): Rgb => (n > 0.5 ? (h > 0.6 ? grey : dark) : n < -0.35 ? pale : h > 0.82 ? pale : h < 0.2 ? dark : grey);
  /** A tube of wolf: which side of it is up is worked out as it goes. */
  const part = (pts: readonly P3[], radius: (v: number) => number, hold: (v: number) => Hold, ord: (v: number) => number, color: (n: number, h: number, v: number) => Rgb = coat, gap = 0.0148, len = 0.058, sides = 10, steps = 8): void => {
    const path = through(pts);
    const up: P3 = [1, 0, 0];
    tube(o, {
      path, length: lengthOf(path), radius, gap, len, up, sides, steps, guides: false, hold, ord, glow: 0.17, cloth: under,
      color: (a, v) => {
        const dir = norm(sub(path(Math.min(1, v + 0.02)), path(Math.max(0, v - 0.02))));
        const side = norm(cross(dir, up));
        const n = add(mul(side, Math.cos(a)), cross(side, dir), Math.sin(a));
        return color(n[1], hash(Math.floor(a * 12) + Math.floor(v * 24) * 5), v);
      },
    });
  };
  /** And whatever sticks out of it, which is most of it. */
  const tuft = (p: P3, d: P3, n: P3, l: number, c: Rgb, h: Hold, ord: number, w = 0.019): void => leaf(o, { ...spineOf([p, add(add(p, d, l * 0.55), n, l * 0.16), add(add(p, d, l), n, l * 0.1)], n), wide: (v) => w * bump(0.2 + 0.78 * v, 0.7) + 0.0015, cup: -0.3, gap: 0.0098, len: 0.048, color: (u) => (Math.abs(u) > 0.6 ? (mul(c, 0.78) as Rgb) : c), glow: () => 0.18, cloth: mul(c, 0.4) as Rgb, ord: () => ord, hold: () => h, flutter: (v) => 0.018 * v * v, steps: 3 });
  part([[0, 0.7, -0.55], [0, 0.735, -0.42], [0, 0.725, -0.14], [0, 0.7, 0.14], [0, 0.74, 0.33]], (v) => (v < 0.12 ? mix(0.06, 0.124, v / 0.12) : v < 0.45 ? mix(0.124, 0.112, (v - 0.12) / 0.33) : v < 0.75 ? mix(0.112, 0.162, (v - 0.45) / 0.3) : mix(0.162, 0.118, (v - 0.75) / 0.25)), (v) => between(v, 0, 1, 0.3, 0.7), (v) => 0.05 + 0.4 * v, coat, 0.0152, 0.066, 12, 12);
  part([[0, 0.76, 0.2], [0, 0.86, 0.36], [0, 0.975, 0.49]], (v) => mix(0.132, 0.092, v), (v) => (v < 0.5 ? between(v, 1, 2, 0.1, 0.4) : between(v, 2, 3, 0.6, 0.95)), (v) => 0.4 + 0.2 * v);
  // The head of it: a skull, a long way of nose, and what is kept underneath.
  part([[0, 0.985, 0.42], [0, 1.015, 0.5], [0, 1.0, 0.59], [0, 0.965, 0.68], [0, 0.95, 0.785], [0, 0.945, 0.825]], (v) => (v < 0.3 ? mix(0.055, 0.094, v / 0.3) : v < 0.52 ? mix(0.094, 0.066, (v - 0.3) / 0.22) : mix(0.066, 0.034, (v - 0.52) / 0.48)), () => ({ a: 3 }), (v) => 0.56 + 0.2 * v, (n, h, v) => (v > 0.4 && n < 0.25 ? pale : v > 0.5 && n > 0.75 ? dark : coat(n + 0.1, h)), 0.0108, 0.036, 11, 12);
  part([[0, 0.93, 0.56], [0, 0.912, 0.67], [0, 0.915, 0.775]], (v) => mix(0.038, 0.019, v), () => ({ a: 4 }), () => 0.7, () => pale, 0.0098, 0.034, 8, 4);
  curl(o, [0, 0.957, 0.842], [0, 0.35, 1], 0.026, black, 0.78, { a: 3 });
  curl(o, [0, 0.968, 0.83], [0, 0.9, 0.5], 0.022, black, 0.78, { a: 3 });
  leaf(o, { ...spineOf([[0, 0.934, 0.68], [0.006, 0.934, 0.775], [0.018, 0.888, 0.812], [0.022, 0.838, 0.806]], [0, 1, 0.25]), wide: (v) => 0.0215 * bump(0.24 + 0.68 * v, 0.5), cup: 0.3, gap: 0.0082, len: 0.034, color: (u) => (Math.abs(u) < 0.14 ? tint('madderDeep', 1.4) : red), glow: () => 0.3, cloth: tint('madderDeep', 0.7), ord: () => 0.76, hold: () => ({ a: 4 }), flutter: (v) => 0.012 * v, steps: 5 });
  for (const m of both) {
    for (let i = 0; i < 5; i++) leaf(o, { ...spineOf([[m * (0.036 - 0.003 * i), 0.935, 0.665 + 0.03 * i], [m * (0.037 - 0.003 * i), 0.918, 0.668 + 0.03 * i], [m * (0.036 - 0.003 * i), i === 3 ? 0.89 : 0.905, 0.67 + 0.03 * i]], [m, 0, 0.2]), wide: (v) => 0.0095 * (1 - v) + 0.0012, gap: 0.0062, len: 0.02, color: () => tint('oatPale', 1.6), glow: () => 0.4, cloth: tint('oatDark', 0.7), ord: () => 0.79, hold: () => ({ a: 3 }), steps: 2 });
    const eye: P3 = [m * 0.053, 1.018, 0.628];
    const out = norm([m * 0.8, 0.28, 0.62]);
    curl(o, add(eye, out, -0.004), out, 0.021, black, 0.8, { a: 3 });
    o.stitch(add(eye, out, 0.008), [m * -0.012, -0.004, 0.018], out, 0.0125, tint('goldPale', 1.8), 1.5, 0.9, { a: 3 });
    o.stitch(add(eye, out, 0.0115), [0, 0.012, -0.002], out, 0.005, black, -0.02, 0.91, { a: 3 });
    o.stitch(add(eye, [0, 0.021, -0.002]), [m * 0.022, 0.014, -0.03], out, 0.012, dark, 0.05, 0.8, { a: 3 });
    for (const inside of [true, false]) leaf(o, { ...spineOf([[m * 0.05, 1.068, 0.485], [m * 0.066, 1.125, 0.478], [m * 0.07, 1.182, 0.462]], [m * (inside ? 0.45 : -0.45), 0, inside ? 1 : -1]), wide: (v) => 0.036 * (1 - v) ** 0.75 + 0.002, cup: inside ? -0.4 : 0.4, lined: true, gap: 0.0088, len: 0.036, color: (u, v) => (inside && Math.abs(u) < 0.6 && v < 0.8 ? tint('skinPale', 0.95) : v > 0.75 ? dark : grey), cloth: under, ord: (v) => 0.72 + 0.1 * v, hold: () => ({ a: 3 }), steps: 3 });
    // Legs, and something to put on the end of them.
    const [fa, fb, ha, hb] = m > 0 ? [5, 6, 9, 10] : [7, 8, 11, 12];
    part([[m * 0.085, 0.76, 0.22], [m * 0.095, 0.6, 0.235], [m * 0.093, 0.4, 0.215]], (v) => mix(0.088, 0.046, v ** 0.7), (v) => between(v, fa, fb, 0.75, 1), () => 0.12, coat, 0.0142, 0.05, 9, 4);
    part([[m * 0.093, 0.42, 0.215], [m * 0.094, 0.24, 0.22], [m * 0.095, 0.07, 0.235], [m * 0.096, 0.042, 0.29]], (v) => (v > 0.78 ? 0.04 : 0.0355), () => ({ a: fb }), () => 0.1, (_, h) => (h > 0.7 ? grey : pale), 0.0128, 0.046, 8, 6);
    part([[m * 0.082, 0.76, -0.42], [m * 0.1, 0.6, -0.4], [m * 0.103, 0.42, -0.33]], (v) => mix(0.108, 0.052, v ** 0.8), (v) => between(v, ha, hb, 0.78, 1), () => 0.12, coat, 0.0142, 0.05, 9, 4);
    part([[m * 0.103, 0.44, -0.33], [m * 0.103, 0.3, -0.45], [m * 0.101, 0.22, -0.49], [m * 0.1, 0.07, -0.46], [m * 0.1, 0.042, -0.4]], (v) => (v < 0.45 ? mix(0.05, 0.031, v / 0.45) : v > 0.82 ? 0.04 : 0.034), () => ({ a: hb }), () => 0.1, (_, h, v) => (v > 0.5 && h < 0.7 ? pale : grey), 0.0128, 0.046, 8, 8);
    for (const [x, y, z, b] of [[0.096, 0.03, 0.325, fb], [0.1, 0.03, -0.365, hb]] as const) for (const k of [-1, 0, 1]) curl(o, [m * x + k * 0.021, y, z - 0.008 * Math.abs(k)], norm([k * 0.3, 0.5, 1]), 0.0175, k ? pale : grey, 0.06, { a: b });
  }
  for (let i = 0; i < 66; i++) {
    const v = hash(i * 3 + 1);
    const a = i * 2.39996;
    const r = mix(0.148, 0.098, v);
    const c: P3 = [0, mix(0.79, 0.955, v), mix(0.24, 0.47, v)];
    const d: P3 = [Math.cos(a), Math.sin(a) * 0.82, -Math.sin(a) * 0.58];
    tuft(add(c, d, r * 0.86), norm(add(mul(d, 0.35), [0, -0.55, -0.72])), d, 0.13 + 0.05 * hash(i), d[1] > 0.35 ? (i & 1 ? dark : grey) : d[1] < -0.2 ? pale : i % 3 ? grey : dark, v < 0.5 ? { a: 1, b: 2, w: v * 2 } : { a: 2, b: 3, w: (v - 0.5) * 1.2 }, 0.5 + 0.25 * v);
  }
  for (let i = 0; i < 34; i++) {
    const v = (i + 0.5) / 34;
    const s = i & 1 ? 1 : -1;
    tuft([s * 0.03 * (1 + hash(i)), 0.83 + 0.018 * bump(v), mix(0.24, -0.48, v)], norm([s * 0.2, -0.05, -1]), norm([s * 0.35, 1, 0]), 0.12, i % 3 ? dark : grey, between(1 - v, 0, 1, 0.3, 0.7), 0.4);
    tuft([s * (0.06 + 0.04 * hash(i * 3)), 0.6 + 0.03 * v, mix(0.24, -0.4, v)], norm([s * 0.3, -0.5, -0.8]), norm([s, -0.4, 0]), 0.09, i % 3 ? pale : grey, between(1 - v, 0, 1, 0.3, 0.7), 0.3);
  }
  // Somebody's dog, then. It has a collar on.
  {
    const [c, up] = [[0, 0.845, 0.335] as P3, norm([0, 0.62, -0.78])];
    const way = (v: number): P3 => add([Math.cos(v * Math.PI * 2), 0, 0], up, Math.sin(v * Math.PI * 2));
    edging(o, (v) => add(c, way(v), 0.172), (v) => norm(add([0, 0.5, 0.62], way(v), 0.7)), way, 0.075, () => 0.5, () => ({ a: 1, b: 2, w: 0.6 }));
  }
  const brush = through([[0, 0.75, -0.5], [0, 0.68, -0.64], [0, 0.52, -0.77], [0, 0.34, -0.86], [0, 0.25, -0.87]]);
  const fat = (v: number): number => 0.03 + 0.05 * bump(0.1 + 0.82 * v, 0.7);
  tube(o, { path: brush, length: lengthOf(brush), radius: fat, gap: 0.0142, len: 0.06, color: (a, v) => (v > 0.82 ? black : Math.sin(a * 3) > 0.2 ? grey : dark), glow: 0.16, cloth: under, ord: (v) => 0.1 + 0.6 * v, hold: (v) => between(v, 13, 14, 0.3, 0.6), sides: 8, steps: 8, guides: false });
  for (let i = 0; i < 52; i++) {
    const v = 0.03 + 0.94 * ((i + 0.5) / 52);
    const t = norm(sub(brush(Math.min(1, v + 0.03)), brush(Math.max(0, v - 0.03))));
    const s = norm(cross(t, [1, 0, 0]));
    const n = add(mul([1, 0, 0], Math.cos(i * 2.39996)), s, Math.sin(i * 2.39996));
    tuft(add(brush(v), n, fat(v) * 0.7), norm(add(t, n, 0.24)), n, 0.12, v > 0.8 ? black : i % 3 ? grey : i & 1 ? dark : pale, between(v, 13, 14, 0.3, 0.6), 0.2 + 0.6 * v);
  }
  return piece(o, WOLF.map(([p]): Joint => [p, BONE.hips]));
}
