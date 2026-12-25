// What a place looks like that somebody has only heard about. There are seven of them, and they are as big as anybody
// could wish, and every one of them is wrong. They are done the way a house is done on a sampler: a good many windows,
// and a door in the middle, and then whatever it was that they were quite sure of.
//
// Metres, on nought, with the front of it to the front.

import type { P3 } from '../sculpt/shape.ts';
import type { HouseId } from '../sim/hill.ts';
import { add, cross, leaf, mix, mul, norm, sat, spineOf, sub, tube } from './forms.ts';
import { disc } from './more.ts';
import { hash } from './noise.ts';
import { mixTint, tint } from './palette.ts';
import { both, curl, line, panel } from './pieces.ts';
import { Pattern, type Hold, type Rgb } from './stitch.ts';

const TAU = Math.PI * 2;
/** Wool, and not silk: how far it is from one row to the next, and how long a stitch is. */
const G = 0.1;
const L = 0.36;
const H: Hold = { a: 0 };
/** How far down it goes, because nobody has told them that it was on a hill. */
const FOOT = -1.1;

const GOLD = tint('gold', 0.92);
const PALE = mixTint('goldPale', 'gold', 0.25, 1.06);
const DEEP = tint('goldDeep', 1.25);
const CREAM = mixTint('oatPale', 'goldPale', 0.22, 1.06);
const RED = mixTint('madder', 'madderBright', 0.5, 1.08);
const WINE = tint('madderDeep', 1.2);
const BLUE = tint('indigo', 1.25);
const DARK = tint('indigoDeep', 1.0);
const PANE = mixTint('goldPale', 'oatPale', 0.2, 1.55);
const UNDER = tint('goldDeep', 0.42);

/** What there is at a place on a wall, if it isn't only wall: so far along from the middle of it, and so far up. */
type Mark = (x: number, y: number) => Rgb | null;

const ordOf = (y: number, top: number): number => 0.03 + 0.92 * sat((y + 0.4) / (top + 0.4));

/** Four rows to a course, and gold ones and cream ones to stand at the corners. */
function brick(x: number, y: number, w: number): Rgb {
  const course = Math.floor((y + 40) / 0.4);
  const edge = Math.min(x, w - x);
  if (edge < (course & 1 ? 0.62 : 0.34)) return course & 1 ? CREAM : PALE;
  const joint = (((x + 40) / 0.95 + (course & 1) * 0.5) % 1) < 0.12 || (y + 40) % 0.4 < 0.1;
  return joint ? DEEP : hash(course * 13 + Math.floor((x + 40) / 0.95 + (course & 1) * 0.5)) > 0.8 ? PALE : GOLD;
}

interface Wall { at: P3; u: P3; h: number; top: number; marks?: readonly Mark[]; cut?: (x: number, y: number) => boolean; len?: number; plain?: Rgb }
function wall(o: Pattern, { at, u, h, top, marks = [], cut, len = L, plain }: Wall): void {
  const w = Math.hypot(...u);
  const lit = (a: number, b: number): Rgb | null => {
    for (const m of marks) {
      const c = m((a - 0.5) * w, at[1] + b * h);
      if (c) return c;
    }
    return null;
  };
  panel(o, {
    at, u, v: [0, h, 0], gap: G, len, color: (a, b) => lit(a, b) ?? plain ?? brick(a * w, at[1] + b * h, w), glow: (a, b) => (lit(a, b) === PANE ? 0.7 : 0.14), cloth: UNDER,
    ord: (_, b) => ordOf(at[1] + b * h, top), hold: () => H, ...(cut ? { cut: (a: number, b: number) => cut((a - 0.5) * w, at[1] + b * h) } : {}),
    steps: [Math.max(2, Math.round(w / (cut ? 0.25 : 1.6))), Math.max(1, Math.round(h / (cut ? 0.25 : 1.6)))],
  });
}

const window = (cx: number, y0: number, half: number, tall: number): Mark => (x, y) => {
  const [dx, dy] = [Math.abs(x - cx), y - y0];
  const spring = tall - half;
  const r = dy > spring ? Math.hypot(dx, dy - spring) : dx;
  if (dy < -0.17 || r > half + 0.17) return null;
  if (dy < 0 || r > half) return CREAM;
  return dx < 0.07 || Math.abs((dy % 0.62) - 0.31) < 0.055 ? BLUE : PANE;
};
const door = (cx: number, half: number, tall: number): Mark => (x, y) => {
  const dx = Math.abs(x - cx);
  const spring = tall - half;
  const r = y > spring ? Math.hypot(dx, y - spring) : dx;
  if (r > half + 0.24) return null;
  if (r > half) return CREAM;
  if (dx < 0.06) return WINE;
  if (Math.abs(dx - 0.2) < 0.1 && Math.abs(y - tall * 0.45) < 0.1) return PALE;
  return Math.abs((y % 1.1) - 0.55) < 0.06 ? DEEP : RED;
};
/** A row of diamonds, which is what there is on the ones that they have got at home. */
const band = (y0: number, s = 0.3): Mark => (x, y) => {
  const [a, b] = [Math.abs((((x + 40) / (s * 2)) % 1) - 0.5) * 2, Math.abs(y - y0) / s];
  return b > 1.15 ? null : b > 0.98 ? CREAM : a + b < 0.42 ? PALE : a + b < 0.92 ? RED : BLUE;
};
/** Drawn out on squares, by somebody who counts. */
const drawn = (rows: readonly string[], cx: number, y0: number, s: number, ink: Readonly<Record<string, Rgb>>): Mark => (x, y) => {
  const c = Math.floor((x - cx) / s + (rows[0]?.length ?? 0) / 2);
  const r = rows.length - 1 - Math.floor((y - y0) / s);
  return ink[rows[r]?.[c] ?? ' '] ?? null;
};

function roof(o: Pattern, x: number, z0: number, z1: number, eave: number, ridge: number, top: number): void {
  const mid = (z0 + z1) / 2;
  const long = 2 * x + 0.9;
  for (const m of both) {
    const z = m > 0 ? Math.max(z0, z1) + 0.42 : Math.min(z0, z1) - 0.42;
    const pitch: P3 = [0, ridge - eave + 0.32, mid - z];
    const l = Math.hypot(...pitch);
    panel(o, {
      at: [(-m * long) / 2, eave - 0.3, z], u: [m * long, 0, 0], v: pitch, gap: G * 1.06, len: 0.32, run: 'v', thick: 1.7,
      color: (a, b) => {
        const row = Math.floor((b * l) / 0.34);
        const tile = ((a * long) / 0.42 + (row & 1) * 0.5 + 40) % 1;
        if (b * l < 0.2 || (1 - b) * l < 0.2) return PALE;
        return (b * l) % 0.34 < 0.07 || tile < 0.13 ? WINE : hash(row * 31 + Math.floor((a * long) / 0.42 + (row & 1) * 0.5)) > 0.86 ? mixTint('madderBright', 'gold', 0.3, 1.05) : RED;
      },
      glow: () => 0.15, cloth: tint('madderDeep', 0.42), ord: (_, b) => ordOf(eave + b * (ridge - eave), top), hold: () => H, steps: [Math.max(2, Math.round(long / 1.4)), 3],
    });
    // Gold along the bottom of it, in points.
    const n = Math.round(long / 0.5);
    for (let i = 0; i < n; i++) {
      const at: P3 = [((i + 0.5) / n - 0.5) * long, eave - 0.36, z + m * 0.02];
      leaf(o, { ...spineOf([at, add(at, [0, -0.24, 0]), add(at, [0, -0.46, 0])], [0, 0, m]), wide: (v) => 0.2 * (1 - v) + 0.03, gap: G, len: 0.2, color: () => PALE, glow: () => 0.2, cloth: UNDER, ord: () => ordOf(eave, top), hold: () => H, steps: 2 });
    }
  }
  line(o, [[-long / 2, ridge + 0.04, mid], [long / 2, ridge + 0.04, mid]], 0.2, PALE, 0.22, ordOf(ridge, top), H, [0, 1, 0], 0.3);
}

interface Hall { w: number; d: number; eave: number; ridge: number; top?: number; front: readonly Mark[]; side?: readonly Mark[]; back?: readonly Mark[]; z?: number; len?: number }
function hall(o: Pattern, { w, d, eave, ridge, top = ridge, front, side = [], back = front, z = 0, len }: Hall): void {
  const [x, f, b] = [w / 2, z + d / 2, z - d / 2];
  const h = eave - FOOT;
  const more = len ? { len } : {};
  wall(o, { at: [-x, FOOT, f], u: [w, 0, 0], h, top, marks: front, ...more });
  wall(o, { at: [x, FOOT, b], u: [-w, 0, 0], h, top, marks: back });
  wall(o, { at: [x, FOOT, f], u: [0, 0, -d], h, top, marks: side });
  wall(o, { at: [-x, FOOT, b], u: [0, 0, d], h, top, marks: side });
  for (const m of both)
    wall(o, { at: [m * x, eave, m > 0 ? f : b], u: [0, 0, -m * d], h: ridge - eave, top, marks: [window(0, eave + (ridge - eave) * 0.2, 0.3, 0.9)], cut: (s, y) => Math.abs(s) < (d / 2) * (1.03 - (y - eave) / (ridge - eave)) });
  roof(o, x, b, f, eave, ridge, top);
}

/** Something that stands up by itself, and is the same from the back. */
function shape(o: Pattern, c: P3, w: number, h: number, top: number, is: (x: number, y: number) => Rgb | null, fine = 0.6): void {
  for (const m of both)
    panel(o, {
      at: [c[0] - (m * w) / 2, c[1], c[2] + m * 0.07], u: [m * w, 0, 0], v: [0, h, 0], gap: G * fine, len: L * fine * 0.62, color: (a, b) => is((a - 0.5) * w * m, b * h), glow: () => 0.2, cloth: UNDER,
      ord: (_, b) => ordOf(c[1] + b * h, top), hold: () => H, cut: (a, b) => is((a - 0.5) * w * m, b * h) !== null, steps: [Math.round(w / 0.16), Math.round(h / 0.16)],
    });
}

function crown(o: Pattern, at: P3, r: number, top: number): void {
  const n = 9;
  for (let i = 0; i < n; i++) {
    const [a, b] = [(i / n) * TAU, ((i + 1) / n) * TAU];
    const [p, q] = [[at[0] + Math.sin(a) * r, at[1], at[2] + Math.cos(a) * r] as P3, [at[0] + Math.sin(b) * r, at[1], at[2] + Math.cos(b) * r] as P3];
    const u = sub(q, p);
    for (const m of both) panel(o, { at: m > 0 ? p : q, u: mul(u, m), v: [0, 0.75, 0], gap: G * 0.8, len: 0.24, color: (s, v) => (v < 0.2 || v > 0.8 ? PALE : Math.hypot((s - 0.5) * 1.6, v - 0.5) < 0.24 ? RED : GOLD), glow: () => 0.3, cloth: UNDER, ord: () => ordOf(at[1], top), hold: () => H, steps: [2, 1] });
    const mid = mul(add(p, q), 0.5);
    const out = norm([mid[0] - at[0], 0, mid[2] - at[2]]);
    const root: P3 = [mid[0], at[1] + 0.68, mid[2]];
    leaf(o, {
      ...spineOf([root, add(add(root, [0, 0.62, 0]), out, 0.1), add(add(root, [0, 1.35, 0]), out, 0.34)], out), wide: (v) => 0.44 * r * (1 - v ** 1.3) + 0.03, gap: G * 0.8, len: 0.24, edge: CREAM, edgeWidth: 0.05,
      color: (_, v) => (v > 0.72 ? PALE : GOLD), glow: () => 0.3, cloth: UNDER, ord: (v) => ordOf(at[1] + 0.7 + v, top), hold: () => H, steps: 5,
    });
    const tip = add(add(root, [0, 1.42, 0]), out, 0.36);
    curl(o, tip, out, 0.17, RED, ordOf(at[1] + 2, top), H, 1);
    curl(o, add(tip, out, -0.03), mul(out, -1), 0.17, RED, ordOf(at[1] + 2, top), H, -1);
  }
}

/** Somebody's idea of a hen: so far along, and so far up, out of three metres or so. */
function hen(x: number, y: number): Rgb | null {
  const e = (cx: number, cy: number, rx: number, ry: number, turn = 0): number => {
    const [dx, dy] = [x - cx, y - cy];
    const [c, s] = [Math.cos(turn), Math.sin(turn)];
    return Math.hypot((dx * c + dy * s) / rx, (dy * c - dx * s) / ry);
  };
  if (e(1.62, 2.42, 0.13, 0.13) < 1) return DARK;
  if (y < 0.72) return Math.abs(x + 0.22 - 0.1 * y) < 0.09 || Math.abs(x - 0.38 - 0.1 * y) < 0.09 || (y < 0.14 && (Math.abs(x + 0.1) < 0.36 || Math.abs(x - 0.52) < 0.36)) ? RED : null;
  // The comb, and what hangs down in front, and her beak.
  if (e(1.35, 2.9, 0.16, 0.2) < 1 || e(1.6, 2.94, 0.15, 0.22) < 1 || e(1.82, 2.84, 0.13, 0.17) < 1 || e(1.78, 2.06, 0.12, 0.2) < 1) return RED;
  if (x > 1.8 && x < 2.24 && Math.abs(y - 2.42) < (2.24 - x) * 0.36) return PALE;
  // Her wing, a row at a time.
  const w = e(-0.12, 1.5, 0.95, 0.5, 0.12);
  if (w < 1) return w > 0.84 ? CREAM : Math.floor((x + 4 - y * 0.4) / 0.24) & 1 ? GOLD : DEEP;
  const neck = x > 0.55 && x < 1.75 && Math.abs(y - (1.35 + (x - 0.55) * 0.92)) < 0.5 - (x - 0.55) * 0.12;
  if (e(1.55, 2.4, 0.38, 0.4) < 1 || neck || e(0.1, 1.45, 1.4, 0.82) < 1) return (Math.floor((x + 8) / 0.3) + Math.floor((y + 8) / 0.22) * 2) % 5 === 0 ? RED : CREAM;
  for (let i = 0; i < 5; i++) if (e(-1.5 - 0.09 * i, 2.16 - 0.2 * i, 0.64, 0.13, 2.36 + 0.16 * i) < 1) return i & 1 ? RED : GOLD;
  return null;
}

/** Looking out over the half of the door that is shut. */
const HORSE = [
  '      hh    ',
  '     hhhh   ',
  '    mhhhhh  ',
  '   mmhhehhh ',
  '   mmhhhhhhh',
  '  mmhhhhhhhh',
  '  mmhhhhnhh ',
  '  mhhhhh    ',
  ' mmhhhhh    ',
  ' mhhhhhh    ',
  ' mhhhhhhh   ',
];

const SEWN: Record<HouseId, (o: Pattern) => void> = {
  // "There was a great big wall, all the way round it!"
  orrices(o) {
    hall(o, { w: 5.2, d: 3.7, eave: 3.5, ridge: 6, front: [door(0, 0.55, 2.3), window(-1.7, 1.15, 0.36, 1.3), window(1.7, 1.15, 0.36, 1.3), band(3.0, 0.24)], side: [window(0, 1.15, 0.36, 1.3)] });
    const [x, h] = [4.9, 3.1];
    const teeth = (s: number, y: number): boolean => y < h - 0.62 || Math.floor((s + 40) / 0.72) % 2 === 0;
    const way = (s: number, y: number): boolean => y > 2.25 || Math.hypot(s, Math.max(0, y - 1.25) * 1.1) > 1.1;
    for (let i = 0; i < 4; i++) {
      const [c, s] = [Math.cos((i * Math.PI) / 2), Math.sin((i * Math.PI) / 2)];
      const on = (a: number, y: number, d: number): P3 => [a * c + d * s, y, d * c - a * s];
      const cut = (a: number, y: number): boolean => teeth(a, y) && (i > 0 || way(a, y));
      const arch: Mark = (a, y) => (i === 0 && y < 2.6 && Math.hypot(a, Math.max(0, y - 1.25) * 1.05) < 1.42 ? CREAM : null);
      const [p, q] = [on(-x, FOOT, x), on(x, FOOT, x)];
      wall(o, { at: p, u: sub(q, p), h: h - FOOT, top: 6, marks: [arch, band(1.95, 0.22)], cut });
      const [e, f] = [on(x - 0.3, FOOT, x - 0.34), on(-x + 0.3, FOOT, x - 0.34)];
      wall(o, { at: e, u: sub(f, e), h: h - FOOT, top: 6, cut: (a, y) => cut(-a, y) });
    }
  },
  // "They'd a king. They'd two."
  empty(o) {
    hall(o, { w: 6.4, d: 4, eave: 3.9, ridge: 6.6, top: 11.5, front: [door(0, 0.8, 2.9), window(-1.9, 1.3, 0.4, 1.7), window(1.9, 1.3, 0.4, 1.7), band(3.42, 0.26)], side: [window(0, 1.3, 0.4, 1.7)] });
    for (const m of both) {
      const [x, z, r, h] = [m * 3.7, 1.2, 1.25, 7.6];
      tube(o, {
        path: (v) => [x, mix(FOOT, h, v), z], length: h - FOOT, radius: () => r, gap: G, len: L, spiral: 0, up: [0, 0, 1], sides: 16, steps: 12, guides: false,
        color: (a, v) => {
          const y = mix(FOOT, h, v);
          const s = (((a + Math.PI * 3) % TAU) - Math.PI) * r;
          return window(0, 4.2, 0.36, 1.9)(s, y) ?? band(6.7, 0.24)(s, y) ?? band(3.3, 0.24)(s, y) ?? (Math.floor((s + 40) / 0.5 + y * 0.9) & 1 ? GOLD : PALE);
        },
        glow: 0.16, cloth: UNDER, ord: (v) => ordOf(mix(FOOT, h, v), 11.5), hold: () => H,
      });
      crown(o, [x, h - 0.05, z], 1.35, 11.5);
    }
  },
  // "And every one of them was seven foot tall."
  swithins(o) {
    hall(o, { w: 4.9, d: 3.9, eave: 7.4, ridge: 10.8, front: [door(0, 0.72, 4.5), window(-1.65, 1.5, 0.32, 2.9), window(1.65, 1.5, 0.32, 2.9), window(-1.25, 5.3, 0.34, 1.6), window(0, 5.3, 0.34, 1.6), window(1.25, 5.3, 0.34, 1.6), band(4.98, 0.2)], side: [window(0, 1.5, 0.32, 2.9), window(0, 5.3, 0.34, 1.6)] });
    // A handle on the door that you would have to be lifted up to.
    for (const m of both) curl(o, [m * 0.3, 2.3, 2.02], [0, 0, 1], 0.2, PALE, ordOf(2.3, 10.8), H, m);
  },
  // "And it never once rained."
  bakery(o) {
    hall(o, { w: 6, d: 4, eave: 3.5, ridge: 6.2, top: 11, front: [door(0, 0.55, 2.3), window(-1.95, 1.1, 0.44, 1.4), window(1.95, 1.1, 0.44, 1.4), band(3.02, 0.24)], side: [window(0, 1.1, 0.4, 1.3)] });
    const c: P3 = [0, 8.9, 0];
    line(o, [[0, 6.1, 0], [0, 7.7, 0]], 0.2, DEEP, 0.2, ordOf(6.8, 11), H, [0, 0, 1], 0.3);
    disc(o, { at: c, x: [1, 0, 0], y: [0, 1, 0], r0: 0, r1: 1.18, gap: 0.075, len: 0.2, back: true, sides: 30, color: (r, a) => (r > 0.86 ? RED : r > 0.78 ? PALE : Math.sin(a * 3) > 0 ? GOLD : PALE), glow: () => 0.5, cloth: UNDER, ord: () => ordOf(8.9, 11), hold: H });
    for (let i = 0; i < 16; i++) {
      const a = (i / 16) * TAU;
      const d: P3 = [Math.sin(a), Math.cos(a), 0];
      const s: P3 = [Math.cos(a), -Math.sin(a), 0];
      const [from, far] = [add(c, d, 1.24), i & 1 ? 0.85 : 1.3];
      const wave = i & 1 ? 0.16 : 0;
      leaf(o, { ...spineOf([from, add(add(from, d, far * 0.5), s, wave), add(from, d, far)], [0, 0, 1]), wide: (v) => 0.23 * (1 - v ** 1.5) + 0.02, gap: 0.07, len: 0.2, color: () => (i & 1 ? RED : PALE), glow: () => 0.45, cloth: UNDER, ord: (v) => ordOf(9.4 + v, 11), hold: () => H, steps: 4 });
    }
    // It has got a face, and it is very pleased.
    for (const m of both) for (const z of both) {
      line(o, [[m * 0.62, 9.12, z * 0.03], [m * 0.42, 9.0, z * 0.03], [m * 0.2, 9.12, z * 0.03]], 0.09, DARK, 0.1, ordOf(9.9, 11), H, [0, 0, z], 0.12);
      if (m > 0) line(o, [[-0.45, 8.6, z * 0.03], [-0.2, 8.42, z * 0.03], [0.2, 8.42, z * 0.03], [0.45, 8.6, z * 0.03]], 0.09, WINE, 0.1, ordOf(9.9, 11), H, [0, 0, z], 0.12);
    }
  },
  // "And a hen-house the size of a church. I've measured it."
  hens(o) {
    const slats: Mark = (x, y) => (Math.abs(x) < 2.6 ? null : Math.abs(((x + 40) % 0.72) - 0.36) < 0.05 ? DEEP : y > 4.4 ? PALE : null);
    hall(o, { w: 8.4, d: 5, eave: 4.9, ridge: 8.4, top: 11.8, front: [door(0, 0.62, 2.0), window(-2.6, 1.6, 0.5, 2.2), window(2.6, 1.6, 0.5, 2.2), band(4.36, 0.28), slats], side: [window(-1.1, 1.6, 0.4, 2), window(1.1, 1.6, 0.4, 2)] });
    // How they get in.
    panel(o, { at: [-0.62, FOOT + 0.7, 5.3], u: [1.24, 0, 0], v: [0, 0.7, -2.85], gap: G, len: 0.3, color: (_, v) => ((v * 9) % 1 < 0.3 ? RED : PALE), glow: () => 0.15, cloth: UNDER, ord: () => 0.05, hold: () => H, steps: [2, 3] });
    shape(o, [0, 8.3, 0], 4.6, 3.3, 11.8, hen);
  },
  // "And they all had a horse each!"
  tholes(o) {
    const arches: Mark[] = [];
    for (let i = 0; i < 4; i++) {
      const cx = (i - 1.5) * 2.15;
      const flip = i & 1;
      arches.push(
        drawn(flip ? HORSE.map((r) => [...r].reverse().join('')) : HORSE, cx, 1.3, 0.135, { h: i % 3 === 0 ? CREAM : i % 3 === 1 ? tint('rust', 1.15) : PALE, m: i % 3 === 1 ? CREAM : RED, e: DARK, n: WINE }),
        (x, y) => {
          const dx = Math.abs(x - cx);
          const r = y > 2.2 ? Math.hypot(dx, y - 2.2) : dx;
          if (r > 0.98) return null;
          if (r > 0.82) return CREAM;
          return y < 1.3 ? (Math.abs(y - 0.7) < dx * 0.75 - 0.02 ? RED : Math.abs(y - 1.24) < 0.08 ? PALE : WINE) : DARK;
        },
      );
    }
    hall(o, { w: 9, d: 4, eave: 3.9, ridge: 6.6, front: [...arches, band(3.55, 0.22)], back: [band(3.55, 0.22)], side: [window(0, 1.2, 0.4, 1.5)], len: 0.2 });
    // And one on the roof, for luck.
    const up = (x: number, y: number): Rgb | null => {
      const c = Math.floor(x / 0.2 + 6);
      const k = HORSE[HORSE.length - 1 - Math.floor(y / 0.2)]?.[c];
      return !k || k === ' ' ? null : k === 'm' ? RED : k === 'e' ? DARK : k === 'n' ? WINE : PALE;
    };
    shape(o, [0, 6.5, 0], 2.6, 2.3, 8.8, up);
  },
  // "And a bellfounder, with a voice like an angel."
  foundry(o) {
    const top = 11.5;
    const h = 8.6;
    // It is a bell. It would be.
    const r = (y: number): number => {
      const k = sat(y / h);
      return y < 0.35 ? 4.3 : 4.3 - 1.75 * sat((k - 0.04) / 0.42) ** 0.62 - 0.35 * sat((k - 0.4) / 0.4) - (k > 0.8 ? 2.1 * ((k - 0.8) / 0.2) ** 2.1 : 0);
    };
    tube(o, {
      path: (v) => [0, mix(FOOT, h, v), 0], length: h - FOOT, radius: (v) => Math.max(0.12, r(mix(FOOT, h, v))), gap: G * 1.15, len: L * 1.1, sides: 26, steps: 26, guides: false,
      color: (a, v) => {
        const y = mix(FOOT, h, v);
        const round = ((a + Math.PI * 3) % TAU) - Math.PI;
        const x = round * r(y);
        const far = x - Math.round(round / (TAU / 5)) * (TAU / 5) * r(y);
        return door(0, 0.95, 3.1)(x, y) ?? (Math.abs(round) > 0.5 ? window(0, 1.5, 0.42, 1.9)(far, y) : null) ?? window(0, 5.1, 0.34, 1.4)(far, y) ?? band(4.3, 0.28)(x, y) ?? band(7.0, 0.22)(x, y)
          ?? (Math.abs(y - 0.4) < 0.16 || Math.abs(y - 3.78) < 0.1 || Math.abs(y - 4.82) < 0.1 ? CREAM : Math.floor((x + 60) / 0.55 + y * 0.6) % 3 === 0 ? PALE : GOLD);
      },
      glow: 0.18, cloth: UNDER, ord: (v) => ordOf(mix(FOOT, h, v), top), hold: () => H,
    });
    tube(o, { path: (v) => [Math.cos(v * Math.PI) * 0.62, h - 0.1 + Math.sin(v * Math.PI) * 0.85, 0], length: 2.3, radius: () => 0.17, gap: 0.08, len: 0.2, color: () => PALE, glow: 0.25, cloth: UNDER, ord: () => ordOf(h + 0.5, top), hold: () => H, sides: 7, steps: 9, guides: false });
    // And they are all quite sure about the wings.
    for (const m of both) for (let row = 0; row < 2; row++) for (let i = 0; i < 7 - row; i++) {
      const k = i / (6 - row);
      const root: P3 = [m * (2.0 + 0.55 * k), 5.0 + 1.35 * k - row * 0.12, -0.7 + row * 0.22];
      const a = mix(-0.5, 1.02, k) + row * 0.05;
      const long = mix(2.3, 4.6, k ** 0.8) * (row ? 0.62 : 1);
      const d: P3 = [m * Math.cos(a), Math.sin(a), -0.12];
      leaf(o, {
        ...spineOf([root, add(add(root, d, long * 0.55), [0, 0.3 * (1 - k), 0]), add(add(root, d, long), [m * 0.1, -0.2, 0])], [0, 0, 1]), wide: (v) => 0.42 * Math.sin(Math.PI * Math.min(1, 0.16 + v * 0.86)) ** 0.6 + 0.02,
        gap: 0.085, len: 0.3, slant: 0.5, edge: PALE, edgeWidth: 0.05, color: (u, v) => (Math.abs(u) < 0.14 ? PALE : v > 0.78 ? (row ? RED : BLUE) : row ? CREAM : (i & 1) === 0 ? CREAM : PALE), glow: () => 0.24, cloth: UNDER, ord: (v) => ordOf(root[1] + v * d[1] * long, top), hold: () => H, steps: 7,
      });
    }
  },
};
void cross;

/** One of them, by what the painted one that isn't there would have been. */
export function golden(id: HouseId): Pattern {
  const o = new Pattern();
  o.fray = 0;
  SEWN[id](o);
  return o;
}
/** How big it is, all round and up: near enough. */
export const GOLDEN: Readonly<Record<HouseId, readonly [round: number, tall: number]>> = {
  orrices: [7, 6.2], empty: [6, 11.5], swithins: [4, 11], bakery: [4.5, 11], hens: [6, 11.8], tholes: [6, 9], foundry: [7.5, 11.5],
};
