// Small things sewn on scraps of cloth: what a knot is offering, readable from the far side of a field.
// Everything here is drawn on a disc one unit across, facing +z.

import type { P3 } from '../sculpt/shape.ts';
import type { CryId } from '../sim/types.ts';
import { leaf, lengthOf, spineOf, through, tube } from './forms.ts';
import { hash } from './noise.ts';
import { mixTint, tint } from './palette.ts';
import { Pattern, type Rgb } from './stitch.ts';

const GAP = 0.03;
const LEN = 0.11;
const FRONT: P3 = [0, 0, 1];

const NIGHT = tint('indigoDeep', 1.15);
const gold = tint('gold', 1.2);
const pale = tint('goldPale', 1.15);
const white = tint('oatPale', 1.0);
const red = tint('madderBright', 1.05);
const blue = tint('indigo', 1.5);
const orange = mixTint('gold', 'madderBright', 0.55, 1.25);
const cloth = tint('indigoDeep', 0.3);

/** A round scrap of dark satin with a gold cord round it. */
function patch(o: Pattern, ground: Rgb): void {
  const r = 0.5;
  const rows = Math.ceil((r * 2) / GAP);
  for (let j = 0; j < rows; j++) {
    const y = -r + (j + 0.5) * GAP;
    const half = Math.sqrt(Math.max(0, r * r - y * y));
    for (let x = -half + ((j & 1) * LEN) / 2; x < half; x += LEN * 0.9) {
      if (Math.abs(x) > half - 0.03) continue;
      const k = 0.8 + 0.4 * hash(o.count * 3);
      o.stitch([x, y, 0], [LEN, 0.008, 0], FRONT, GAP * 1.45, [ground[0] * k, ground[1] * k, ground[2] * k], 0.16, 0.05 + 0.3 * hash(o.count), { a: 0 });
    }
  }
  const n = 34;
  for (let i = 0; i < n; i++) {
    const a = (i / n) * Math.PI * 2;
    o.stitch([Math.cos(a) * r, Math.sin(a) * r, 0.012], [-Math.sin(a) * 0.125, Math.cos(a) * 0.125, 0], FRONT, 0.05, gold, 0.5, 0.02 + (i / n) * 0.5, { a: 0 });
  }
  const mid = o.cloth([0, 0, -0.004], FRONT, cloth, 0.1, { a: 0 });
  const ring = Array.from({ length: 20 }, (_, i) => o.cloth([Math.cos((i / 20) * 6.2832) * r, Math.sin((i / 20) * 6.2832) * r, -0.004], FRONT, cloth, 0.1, { a: 0 }));
  ring.forEach((a, i) => o.tri(mid, a, ring[(i + 1) % 20] as number));
}

const Z = 0.022;

function strip(o: Pattern, pts: readonly P3[], w: number, color: (u: number, v: number) => Rgb, from: number, more: { taper?: boolean; edge?: Rgb; slant?: number; glow?: number; lift?: number } = {}): void {
  const s = spineOf(pts.map(([x, y]): P3 => [x, y, Z + (more.lift ?? 0)]), FRONT);
  leaf(o, {
    ...s,
    wide: more.taper === false ? () => w : (v) => w * (0.5 + 0.5 * Math.sin(Math.min(1, v * 2.4 + 0.1) * Math.PI * 0.5)) * (1 - v) ** 0.62 + 0.004,
    gap: GAP * 0.86,
    len: LEN * 0.92,
    slant: more.slant,
    color,
    glow: () => more.glow ?? 0.5,
    cloth: NIGHT,
    ord: (v) => from + (0.95 - from) * v,
    hold: () => ({ a: 0 }),
    faces: 1,
    edge: more.edge,
    edgeWidth: 0.026,
    steps: 4,
  });
}

const MAKE: Record<CryId, (o: Pattern) => void> = {
  fire(o) {
    patch(o, NIGHT);
    const c = (u: number, v: number): Rgb => {
      const x = Math.abs(u) + v * 0.6;
      return x < 0.42 ? pale : x < 0.8 ? gold : x < 1.05 ? orange : red;
    };
    strip(o, [[-0.17, -0.31, 0], [-0.25, -0.1, 0], [-0.17, 0.06, 0], [-0.27, 0.21, 0]], 0.1, c, 0.4, { glow: 0.95 });
    strip(o, [[0.17, -0.31, 0], [0.25, -0.12, 0], [0.18, 0.02, 0], [0.29, 0.17, 0]], 0.1, c, 0.4, { glow: 0.95 });
    strip(o, [[0, -0.33, 0], [0.06, -0.08, 0], [-0.05, 0.15, 0], [0.06, 0.4, 0]], 0.15, c, 0.45, { glow: 1.05, lift: 0.01 });
  },
  wings(o) {
    patch(o, NIGHT);
    for (const m of [1, -1]) {
      for (let i = 0; i < 5; i++) {
        const a = 0.95 - i * 0.46;
        const l = 0.36 - i * 0.022;
        const b: P3 = [m * (0.06 + 0.02 * i), 0.05 - i * 0.045, 0];
        strip(o, [b, [b[0] + m * Math.cos(a) * l * 0.55, b[1] + Math.sin(a) * l * 0.55 + 0.02, 0], [b[0] + m * Math.cos(a) * l, b[1] + Math.sin(a) * l, 0]], 0.052, (_, v) => (v > 0.72 ? blue : white), 0.4 + i * 0.05, { glow: 0.55, lift: i * 0.003 });
      }
    }
    strip(o, [[0, -0.26, 0], [0, 0.02, 0], [0, 0.2, 0]], 0.05, () => gold, 0.42, { glow: 0.6, lift: 0.016 });
  },
  horns(o) {
    patch(o, NIGHT);
    const branch = (pts: [number, number][], r: number, from: number): void => {
      const path = through(pts.map(([x, y]): P3 => [x, y, Z]));
      tube(o, { path, length: lengthOf(path), radius: (v) => r * (1 - 0.55 * v), gap: GAP * 0.7, len: LEN * 0.7, color: (_, v) => (Math.sin(v * 17) > 0.6 ? red : pale), glow: 0.6, cloth: NIGHT, ord: (v) => from + (0.95 - from) * v, hold: () => ({ a: 0 }), sides: 5, steps: 5, up: FRONT });
    };
    for (const m of [1, -1]) {
      const s = (x: number, y: number): [number, number] => [m * x, y];
      branch([s(0.03, -0.34), s(0.06, -0.14), s(0.23, 0.02), s(0.29, 0.22), s(0.23, 0.39)], 0.034, 0.4);
      branch([s(0.07, -0.13), s(0.09, 0.05), s(0.06, 0.22)], 0.024, 0.55);
      branch([s(0.2, 0.0), s(0.32, 0.04), s(0.41, 0.15)], 0.022, 0.6);
      branch([s(0.27, 0.14), s(0.17, 0.2), s(0.13, 0.33)], 0.02, 0.65);
    }
  },
  giant(o) {
    patch(o, tint('gold', 0.62));
    const dark = tint('indigoDeep', 0.9);
    // A very large hood, and a very small person.
    strip(o, [[0.05, -0.42, 0], [0.05, -0.05, 0], [0.05, 0.42, 0]], 0.31, (u) => (Math.abs(u) > 0.8 ? blue : dark), 0.4, { glow: 0.18 });
    for (const m of [1, -1]) for (let i = 0; i < 3; i++) o.stitch([0.05 + m * 0.075, 0.1 + i * 0.018, Z + 0.03], [0.075, 0, 0], FRONT, 0.026, pale, 2.4, 0.8, { a: 0 });
    strip(o, [[-0.27, -0.4, 0], [-0.27, -0.27, 0], [-0.27, -0.12, 0]], 0.055, () => white, 0.6, { glow: 0.7, lift: 0.02 });
  },
  arms(o) {
    patch(o, NIGHT);
    for (let i = 0; i < 9; i++) {
      const a = Math.PI * (0.02 + (i / 8) * 0.96);
      const c = Math.cos(a);
      const s = Math.sin(a);
      const y = -0.16;
      strip(o, [[c * 0.06, y + s * 0.06, 0], [c * 0.22, y + s * 0.22, 0], [c * 0.36, y + s * 0.38, 0]], 0.027, (_, v) => (v > 0.72 ? pale : Math.sin(v * 22) > 0 ? white : i % 2 ? red : blue), 0.42 + 0.02 * i, { taper: false, glow: 0.55 });
      for (const f of [-0.5, 0, 0.5]) o.stitch([c * 0.4 + Math.cos(a + f) * 0.03, y + s * 0.42 + Math.sin(a + f) * 0.03, Z + 0.012], [Math.cos(a + f) * 0.075, Math.sin(a + f) * 0.075, 0], FRONT, 0.026, pale, 0.8, 0.9, { a: 0 });
    }
    strip(o, [[0, -0.42, 0], [0, -0.22, 0], [0, 0.0, 0]], 0.09, () => gold, 0.45, { glow: 0.6, lift: 0.016 });
  },
  crows(o) {
    patch(o, tint('stubble', 0.55));
    const black = tint('crow', 1.4);
    const sheen = tint('indigo', 1.1);
    for (const m of [1, -1])
      for (let i = 0; i < 4; i++) {
        const a = 0.72 - i * 0.42;
        const l = 0.4 - i * 0.03;
        strip(o, [[m * 0.04, 0.02 - i * 0.03, 0], [m * (0.04 + Math.cos(a) * l * 0.5), 0.05 + Math.sin(a) * l * 0.5, 0], [m * (0.04 + Math.cos(a) * l), Math.sin(a) * l, 0]], 0.055, (_, v) => (v > 0.6 ? sheen : black), 0.42 + i * 0.04, { glow: 0.12, lift: 0.004 * i });
      }
    strip(o, [[0, 0.24, 0], [0, 0.02, 0], [0, -0.36, 0]], 0.085, () => black, 0.42, { glow: 0.12, lift: 0.018 });
    strip(o, [[0, 0.2, 0], [0, 0.28, 0], [0, 0.4, 0]], 0.038, () => red, 0.7, { glow: 0.8, lift: 0.024 });
    for (const m of [1, -1]) o.stitch([m * 0.032, 0.19, Z + 0.034], [0.034, 0, 0], FRONT, 0.024, pale, 1.8, 0.85, { a: 0 });
  },
};

export function emblem(cry: CryId): Pattern {
  const o = new Pattern();
  MAKE[cry](o);
  return o;
}

/** A knot in gold cord, couched down on the ground, one unit in radius. It lies flat, facing up. */
export function groundKnot(): Pattern {
  const o = new Pattern();
  const up: P3 = [0, 1, 0];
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
    const k = 0.9 + 0.2 * hash(i);
    const c = tint('gold', 1.15 * k);
    o.stitch(a, d, up, 0.052, c, 0.62, (i / n) * 0.92, { a: 0 });
    if (i % 4 === 0) {
      // Held down every hand's breadth with a stitch of red.
      const l = Math.hypot(d[0], d[2]) || 1;
      o.stitch([a[0], a[1] + 0.014, a[2]], [(-d[2] / l) * 0.095, 0, (d[0] / l) * 0.095], up, 0.02, red, 0.4, (i / n) * 0.92 + 0.02, { a: 0 });
    }
  }
  return o;
}
