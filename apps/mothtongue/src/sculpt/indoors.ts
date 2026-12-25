// Goody Lovage's kitchen, which is the whole of the house: a hearth, a dresser, a table with one place laid,
// and a row of pegs that a family used to hang its coats on.
//
// Coming in at the door, the fire is to the left, the dresser is to the right, and there is a bowl put out in case.

import { hash } from '../render/noise.ts';
import { DOOR, ROOM, STOOL } from '../sim/valley.ts';
import { sheet } from './house.ts';
import { DARK as OUT_DARK, GREY as OUT_GREY, OAK as OUT_OAK, UP, beam, crate, faceOf, lime, panel, quad, span, tinted, type Face } from './mason.ts';
import type { Skinned } from './mesh.ts';
import type { P3, Skin } from './shape.ts';
import { felted, metal, rock, straws, timber, wool } from './skins.ts';
import { straw } from './straw.ts';
import { board, cobble, cord, pole, through, thrown } from './sweep.ts';

type Thin = (into: Skinned, plain: boolean) => void;
const TAU = Math.PI * 2;
const IRON = metal('iron', 1.15);
/** The same wood as out of doors, looked at from nearer. */
const near = (s: Skin): Skin => ({ ...s, scale: s.scale * 1.8 });
const [OAK, DARK, GREY] = [near(OUT_OAK), near(OUT_DARK), near(OUT_GREY)] as const;
/** Under the ceiling, which is as high as this house goes without a ladder. */
const HIGH = 2.34;
const mix = (a: number, b: number, t: number): number => a + (b - a) * t;
const clamp1 = (t: number): number => Math.min(1, Math.max(0, t));

/** Fired, glazed, and knocked about. */
export const pot = (c: Parameters<typeof rock>[0], k = 1): Skin => ({ ...rock(c, k), layer: 'clay', scale: 2.2, rough: 0.34, fuzz: 0 });
const CRUST: Skin = { ...rock('goldDeep', 0.92), layer: 'felt', scale: 2.4, rough: 0.82, fuzz: 0.25 };
/** Where the knife went in, and it has opened. */
const CRUMB: Skin = { ...rock('stubble', 1.05), layer: 'felt', scale: 3, rough: 0.95, fuzz: 0.3 };

/** Put down at a place, turned round, and tipped back by so much. */
const at = (c: P3, yaw = 0, tilt = 0, size = 1) => (p: P3): P3 => {
  const [x, y0, z0] = [p[0] * size, p[1] * size, p[2] * size];
  const [y, z] = [y0 * Math.cos(tilt) - z0 * Math.sin(tilt), y0 * Math.sin(tilt) + z0 * Math.cos(tilt)];
  return [c[0] + x * Math.cos(yaw) + z * Math.sin(yaw), c[1] + y, c[2] - x * Math.sin(yaw) + z * Math.cos(yaw)];
};

/** A bowl, with whatever is in it. */
export function bowl(into: Skinned, c: P3, r: number, skin: Skin, full: Skin | null, seed = 1): void {
  thrown(into, [[0, 0.004], [r * 0.45, 0], [r * 0.5, r * 0.1], [r * 0.82, r * 0.34], [r, r * 0.72], [r * 1.02, r * 0.76], [r * 0.95, r * 0.74], [r * 0.8, r * 0.44]], skin, { seed, turn: at(c), sides: 20 });
  if (full) thrown(into, [[r * 0.9, r * 0.56], [r * 0.82, r * 0.63], [r * 0.45, r * 0.66], [r * 0.2, r * 0.7], [0, r * 0.68]], full, { seed: seed + 3, turn: at(c), wonky: 0.12, fine: 2 });
}

/** A jug: `k` high, with a handle and something of an opinion. */
export function jug(into: Skinned, c: P3, k: number, skin: Skin, yaw = 0, seed = 1): void {
  const t = at(c, yaw, 0, k);
  thrown(into, [[0, 0.01], [0.24, 0], [0.33, 0.14], [0.38, 0.34], [0.3, 0.6], [0.2, 0.78], [0.23, 0.96], [0.25, 1], [0.21, 0.97], [0.17, 0.78], [0.2, 0.6]], skin, { seed, turn: t, tone: (u) => (u > 0.3 && u < 0.42 ? 0.55 : 1) });
  pole(into, through([t([0.2, 0.86, 0]), t([0.42, 0.88, 0]), t([0.5, 0.66, 0]), t([0.36, 0.42, 0])]), () => 0.045 * k, skin, 0, { sides: 7, steps: 10, seed });
}

/** A loaf. One that is only going to be seen from a quay hasn't been made with quite so much care. */
export function loaf(into: Skinned, c: P3, yaw: number, seed = 1, rough = false): void {
  const t = at(c, yaw);
  // Round on the top, and flat where it sat in the oven.
  const lie = (p: P3): P3 => t([p[1], 0.075 - (p[0] > 0 ? 0.74 : 1.04) * p[0], p[2] * 1.08]);
  thrown(into, [[0, -0.17], [0.034, -0.166], [0.064, -0.144], [0.082, -0.1], [0.088, -0.034], [0.088, 0.034], [0.082, 0.1], [0.064, 0.144], [0.034, 0.166], [0, 0.17]], tinted(CRUST, span(seed, 0.8, 1.1)), { turn: lie, sides: rough ? 11 : 22, fine: rough ? 1 : 2, wonky: 0.05, seed, tone: (_, a) => 0.78 - 0.34 * Math.cos(a) });
  // Three cuts across it with a good knife, open where it has risen.
  for (const a of [-0.088, 0, 0.088]) pole(into, through([t([a - 0.036, 0.136, 0.058]), t([a - 0.012, 0.16, 0.02]), t([a + 0.014, 0.16, -0.022]), t([a + 0.036, 0.138, -0.056])]), (u) => 0.0075 * Math.sin(clamp1(u) * Math.PI) ** 0.75 + 0.0006, CRUMB, 0, rough ? { sides: 5, steps: 5 } : { sides: 9, steps: 12 });
}

/** Something picked in June and hung upside down until it is wanted. */
function bunch(into: Skinned, c: P3, long: number, leaf: Skin, seed: number, flower?: Skin): void {
  const stalk = tinted(leaf, 0.7, 0.1);
  for (let i = 0; i < 15; i++) {
    const a = i * 2.4 + seed;
    const r = 0.015 + 0.075 * Math.sqrt(hash(i + seed));
    const [x, z] = [Math.cos(a), Math.sin(a)];
    const l = long * span(i + seed * 3, 0.62, 1.05);
    const along = through([[c[0] + x * 0.008, c[1] + 0.05, c[2] + z * 0.008], [c[0] + x * 0.01, c[1] - 0.05, c[2] + z * 0.01], [c[0] + x * r * 0.55, c[1] - l * 0.55, c[2] + z * r * 0.55], [c[0] + x * r, c[1] - l, c[2] + z * r]]);
    straw(into, [along(0), along(0.34), along(0.67), along(1)], [x, 0.2, z], 0.007, stalk, span(i + seed, 0.7, 1.2), { end: 0.5 });
    // Leaves all the way up it, curling in as they dry.
    for (let j = 0; j < 7; j++) {
      const p = along(0.42 + 0.58 * ((j + hash(i * 9 + j)) / 7));
      const t = a + j * 2.1;
      const w = span(i * 7 + j + seed, 0.028, 0.055);
      const [ox, oz] = [Math.cos(t), Math.sin(t)];
      straw(into, [p, [p[0] + ox * w * 0.6, p[1] - 0.012, p[2] + oz * w * 0.6], [p[0] + ox * w, p[1] - 0.04, p[2] + oz * w]], [ox * 0.3, 0.9, oz * 0.3], 0.021, leaf, span(i * 5 + j, 0.62, 1.25), { foot: 0.7, end: 0.35 });
    }
    if (flower && i % 2) {
      const tip = along(1);
      for (let j = 0; j < 4; j++) thrown(into, [[0, 0], [0.011, 0.006], [0.008, 0.02], [0, 0.024]], flower, { turn: at([tip[0] + 0.012 * Math.cos(j * 2.4), tip[1] - 0.004 + j * 0.016, tip[2] + 0.012 * Math.sin(j * 2.4)], j), sides: 6, fine: 1, wonky: 0.3, seed: i + j });
    }
  }
  cord(into, (u) => [c[0] + 0.016 * Math.cos(u * TAU * 2), c[1] - 0.03 + 0.02 * u, c[2] + 0.016 * Math.sin(u * TAU * 2)], 0.006, wool('madderBright', 0.9), 0, { turns: 3, steps: 22, sides: 5 });
}

/** A cloth hanging from two places, in folds. `s` runs along the face and `d` out of it. */
function curtain(into: Skinned, f: Face, s0: number, s1: number, top: number, long: number, skin: Skin, hem: Skin, seed: number): void {
  const [n, m] = [9, 12];
  const row = (y: number, i: number): P3[] =>
    Array.from({ length: m + 1 }, (_, j) => {
      const k = j / m;
      const fall = i / n;
      const drawn = 1 - 0.12 * Math.sin(fall * Math.PI);
      const fold = Math.sin(k * 17 + seed + fall * 0.8) * (0.014 + 0.016 * fall);
      return f.at(mix(s0, s1, 0.5 + (k - 0.5) * drawn), y - 0.02 * fall * Math.sin(k * 5 + seed), 0.1 + fold);
    });
  const rows = Array.from({ length: n + 1 }, (_, i) => row(top - (long * i) / n, i));
  sheet(into, rows, skin, (_p, i, j) => (i >= n - 1 ? 0 : 1) * span(i * 3 + j, 0.92, 1.08) + (i >= n - 1 ? hem.color[0] / Math.max(skin.color[0], 1e-3) : 0), (_p, _i, j) => 0.72 + 0.28 * Math.sin((j / m) * 17 + seed));
}

/** Indoors: a floor, three walls and a fire, and as much as would go in on top of that. */
export const cottageRoom: Thin = (into, plain) => {
  const { u0, u1, v0, v1 } = ROOM;
  if (plain) return;
  const smoke = lime(0.92);
  // Right into the corners, and darker the nearer it is to the ceiling, where forty winters of fire have gone.
  const over = 0.08;
  const sooty = (y: number): number => 1 - 0.42 * clamp1((y - 1.55) / (HIGH - 1.55)) ** 1.5;

  // Flags, laid by somebody's grandfather and lifted by somebody's mother.
  let n = 1700;
  for (let v = v0; v < v1 - 0.05; ) {
    const deep = Math.min(span(n++, 0.42, 0.66), v1 - v);
    for (let u = u0 - 0.36 * (v > DOOR.v - 0.7 && v < DOOR.v + 0.4 ? 1 : 0); u < u1 - 0.05; ) {
      const w = Math.min(span(n++, 0.45, 0.85), u1 - u);
      cobble(into, [u + w / 2, -0.012, v + deep / 2], [w / 2 + 0.028, 0.05, deep / 2 + 0.028], tinted(rock('stone', 0.78), span(n++, 0.7, 1.15), 0.05), { sides: ['top'], seed: n, turn: [span(n++, -0.01, 0.01), 0, span(n++, -0.01, 0.01)], fine: true });
      u += w;
    }
    v += deep;
  }
  quad(into, [[u0 - 0.3, 0.016, v1], [u1, 0.016, v1], [u1, 0.016, v0], [u0 - 0.3, 0.016, v0]], UP, { ...rock('stoneDark', 1.15), layer: 'earth' }, { shade: 0.7 });

  // The front wall, from behind, with the door in the middle of it.
  const f = faceOf(u0, v1, u0, v0);
  const [a, b] = [v1 - (DOOR.v + DOOR.wide / 2), v1 - (DOOR.v - DOOR.wide / 2)];
  const dark = (_s: number, y: number): number => sooty(y);
  panel(into, f, { s0: -over, s1: a, y0: 0, y1: HIGH + over, seed: 171, damp: 0.25, skin: smoke, dark });
  panel(into, f, { s0: b, s1: v1 - v0 + over, y0: 0, y1: HIGH + over, seed: 172, damp: 0.25, skin: smoke, dark });
  panel(into, f, { s0: a, s1: b, y0: DOOR.high, y1: HIGH + over, seed: 173, damp: 0, skin: smoke, dark });
  for (const s of [a - 0.06, b + 0.06]) beam(into, f, [s, 0], [s, DOOR.high + 0.02], 0.13, { proud: 0.05, skin: OAK, seed: s });
  beam(into, f, [a - 0.2, DOOR.high + 0.09], [b + 0.2, DOOR.high + 0.08], 0.17, { proud: 0.06, skin: OAK, seed: 8 });

  // A window as deep as the wall, and the morning in it.
  const [wl, wr, wlo, whi] = [0.3, 0.8, 1.1, 1.68];
  for (let i = 0; i < 4; i++)
    for (let j = 0; j < 5; j++) {
      const p = (x: number, y: number): P3 => f.at(mix(wl, wr, x / 4), mix(wlo, whi, y / 5), 0.006);
      const high = (j + 0.5) / 5;
      const sky: Skin = { ...rock('oatPale'), color: [mix(0.8, 0.44, high), mix(0.62, 0.44, high), mix(0.43, 0.56, high)], layer: 'brush', scale: 0.8, rough: 0.5 };
      quad(into, [p(i, j), p(i + 1, j), p(i + 1, j + 1), p(i, j + 1)], f.n, sky, { shade: 0.9, glow: 0.5 - 0.2 * high, tone: span(i * 7 + j, 0.92, 1.08) });
    }
  // The hill across the river, one roof, and somebody's chimney.
  const out = (x: number, y: number): P3 => f.at(mix(wl, wr, x), mix(wlo, whi, y), 0.009);
  const hill = (x: number): number => 0.3 + 0.13 * Math.sin(x * 3.1 + 0.4);
  const far: Skin = { ...rock('moss'), color: [0.2, 0.21, 0.17], layer: 'felt', scale: 1.4, rough: 1 };
  for (let i = 0; i < 6; i++) quad(into, [out(i / 6, 0), out((i + 1) / 6, 0), out((i + 1) / 6, hill((i + 1) / 6)), out(i / 6, hill(i / 6))], f.n, far, { shade: 0.9, glow: 0.24, tone: span(i + 70, 0.9, 1.1) });
  const roofAt = (x: number, y: number): P3 => f.at(mix(wl, wr, x), mix(wlo, whi, y), 0.012);
  quad(into, [roofAt(0.56, 0.26), roofAt(0.84, 0.26), roofAt(0.79, 0.4), roofAt(0.61, 0.4)], f.n, { ...far, color: [0.24, 0.17, 0.1] }, { shade: 0.9, glow: 0.22 });
  quad(into, [roofAt(0.73, 0.38), roofAt(0.76, 0.38), roofAt(0.76, 0.47), roofAt(0.73, 0.47)], f.n, { ...far, color: [0.2, 0.17, 0.15] }, { shade: 0.9, glow: 0.2 });
  const wood = tinted(OAK, 1.1);
  beam(into, f, [wl - 0.03, wlo - 0.03], [wl - 0.03, whi + 0.03], 0.075, { proud: 0.05, thick: 0.09, skin: wood, seed: 31 });
  beam(into, f, [wr + 0.03, wlo - 0.03], [wr + 0.03, whi + 0.03], 0.075, { proud: 0.05, thick: 0.09, skin: wood, seed: 32 });
  beam(into, f, [wl - 0.09, whi + 0.05], [wr + 0.09, whi + 0.05], 0.09, { proud: 0.07, thick: 0.11, skin: wood, seed: 33 });
  beam(into, f, [(wl + wr) / 2, wlo], [(wl + wr) / 2, whi], 0.038, { proud: 0.03, thick: 0.05, skin: wood, seed: 34 });
  beam(into, f, [wl, (wlo + whi) / 2 + 0.05], [wr, (wlo + whi) / 2 + 0.05], 0.034, { proud: 0.03, thick: 0.05, skin: wood, seed: 35 });
  board(into, f.at(wl - 0.13, wlo - 0.05, 0.1), f.at(wr + 0.13, wlo - 0.05, 0.1), f.n, 0.24, 0.05, wood, { seed: 36 });
  // Two halves of a tablecloth, on a string.
  const gingham = wool('rust', 0.95);
  for (const [s0, s1, k] of [[wl - 0.1, wl + 0.11, 0], [wr - 0.11, wr + 0.1, 2]] as const) curtain(into, f, s0, s1, whi + 0.02, 0.5, gingham, wool('oatPale', 0.9), k);
  pole(into, through([f.at(wl - 0.16, whi + 0.03, 0.11), f.at((wl + wr) / 2, whi + 0.022, 0.115), f.at(wr + 0.16, whi + 0.03, 0.11)]), () => 0.008, wood, 0, { sides: 5, steps: 6 });
  // Something on the sill that has been told it is a geranium.
  {
    const c = f.at(0.6, wlo - 0.02, 0.12);
    thrown(into, [[0, 0], [0.045, 0], [0.06, 0.09], [0.068, 0.1], [0.055, 0.1], [0, 0.085]], pot('madder', 0.75), { turn: at(c), sides: 12, fine: 2 });
    for (let i = 0; i < 24; i++) {
      const t = i * 2.4;
      const h = span(i + 9, 0.1, 0.23);
      const r = span(i + 5, 0.02, 0.085);
      const tip: P3 = [c[0] + Math.cos(t) * r, c[1] + h, c[2] + Math.sin(t) * r];
      straw(into, [[c[0], c[1] + 0.08, c[2]], [c[0] + Math.cos(t) * r * 0.5, c[1] + h * 0.75, c[2] + Math.sin(t) * r * 0.5], tip], [Math.cos(t), 0.5, Math.sin(t)], 0.007, felted('moss', 0.9), 1, { end: 0.8 });
      thrown(into, [[0, 0.002], [0.026, 0], [0.024, 0.005], [0, 0.007]], tinted(felted('sage', 0.8), span(i, 0.7, 1.2)), { turn: at(tip, t, span(i + 3, -0.7, 0.7)), sides: 8, fine: 1, wonky: 0.35, seed: i });
      if (i % 6 === 0) for (let j = 0; j < 5; j++) thrown(into, [[0, 0], [0.016, 0.006], [0.011, 0.02], [0, 0.023]], felted('madderBright', 0.95), { turn: at([tip[0] + 0.018 * Math.cos(j * 2.4), tip[1] + 0.03 + 0.008 * (j % 3), tip[2] + 0.018 * Math.sin(j * 2.4)], j), sides: 6, fine: 1, wonky: 0.3, seed: i + j });
    }
  }
  // Onions, on a string.
  for (let i = 0; i < 11; i++) {
    const c = f.at(0.99 + (i % 2 ? 0.035 : -0.035), 2.02 - i * 0.078, 0.075 + (i % 3) * 0.012);
    const k = span(i + 40, 0.85, 1.12);
    thrown(into, [[0, -0.046], [0.02, -0.045], [0.047, -0.018], [0.045, 0.014], [0.018, 0.036], [0.007, 0.06], [0.002, 0.075]], { ...rock(i % 4 === 3 ? 'oatDark' : 'ginger', 0.62), layer: 'clay', rough: 0.36 }, { turn: at(c, i, span(i, -0.35, 0.35), k), sides: 14, seed: i, tone: (_u, t) => 0.86 + 0.22 * Math.cos(t * 7) });
  }
  cord(into, through([f.at(0.99, 2.14, 0.05), f.at(1.0, 1.6, 0.06), f.at(0.99, 1.2, 0.06)]), 0.009, straws('oatDark', 0.7), 0, { turns: 26, strands: 3, steps: 50, sides: 5 });

  // Five pegs, at the heights of five people, and one shawl.
  const rail = 1.62;
  board(into, f.at(2.42, rail, 0.045), f.at(3.46, rail + 0.01, 0.045), UP, 0.1, 0.035, wood, { seed: 77 });
  for (let i = 0; i < 5; i++) {
    const p = f.at(2.52 + i * 0.21, rail - 0.005, 0.06);
    pole(into, through([p, [p[0] + 0.05, p[1] + 0.012, p[2]], [p[0] + 0.085, p[1] + 0.03, p[2]]]), (u) => 0.0125 - 0.003 * u + (u > 0.9 ? 0.006 : 0), GREY, 0, { sides: 7, steps: 5, seed: i });
  }
  {
    // The shawl: gathered where the peg is, and wider the further down it goes.
    const [c, top] = [2.73, rail + 0.03];
    const m = 18;
    const rows = Array.from({ length: 12 }, (_, i) => {
      const t = i / 11;
      const wide = 0.025 + 0.2 * t ** 0.7;
      return Array.from({ length: m + 1 }, (_q, j) => {
        const k = j / m;
        const x = (k - 0.5) * 2;
        const ends = 0.16 * (1 - Math.abs(x)) * t;
        const fold = Math.sin(k * 19 + 1.2 * t) * 0.022 * (0.3 + t);
        return f.at(c + x * wide, top - 0.78 * t + ends - 0.16 * t, 0.1 + 0.035 * Math.sin(Math.min(1, t * 2.4) * 1.57) * (1 - x * x) + fold);
      });
    });
    sheet(into, rows, knit('indigo', 0.95), (_p, i, j) => (i > 9 ? 1.7 : i % 4 === 2 ? 1.25 : 1) * span(i * 5 + j, 0.94, 1.06), (_p, i, j) => (0.66 + 0.34 * Math.sin((j / m) * 19 + (1.2 * i) / 11)) * (0.6 + 0.4 * Math.min(1, i / 4)));
    for (let j = 0; j <= m; j++) {
      const [x, y, z] = (rows[11] as P3[])[j] as P3;
      straw(into, [[x, y + 0.01, z], [x + 0.004, y - 0.03, z], [x, y - 0.07, z + span(j, -0.01, 0.01)]], [1, 0, 0], 0.012, wool('oatPale', 0.9), span(j, 0.85, 1.1), { foot: 0.9, end: 0.6 });
    }
  }
  // And a broom, standing on its head for luck.
  {
    const [p, q] = [f.at(3.34, 0.04, 0.3), f.at(3.42, 1.32, 0.07)];
    pole(into, through([p, [mix(p[0], q[0], 0.5), 0.68, mix(p[2], q[2], 0.5) + 0.01], q]), () => 0.0135, timber('timberPale', 0.8), 0, { sides: 8, steps: 10, seed: 5 });
    for (let i = 0; i < 58; i++) {
      const t = i * 2.4;
      const r = 0.03 + 0.07 * Math.sqrt(hash(i + 3));
      const l = span(i, 0.24, 0.34);
      straw(into, [[q[0], q[1] - 0.06, q[2]], [q[0] + Math.cos(t) * r * 0.5, q[1] + l * 0.45, q[2] + Math.sin(t) * r * 0.5], [q[0] + Math.cos(t) * r, q[1] + l, q[2] + Math.sin(t) * r]], [Math.cos(t), 0.2, Math.sin(t)], 0.012, straws('stubble', 0.8), span(i + 7, 0.7, 1.15), { end: 0.6 });
    }
    cord(into, (u) => [q[0] + 0.027 * Math.cos(u * TAU * 3), q[1] + 0.01 + u * 0.035, q[2] + 0.027 * Math.sin(u * TAU * 3)], 0.007, wool('madder', 1), 0, { turns: 4, steps: 30, sides: 5 });
  }

  // To the left of whoever has just come in, the fire; to the right, everything else.
  const l = faceOf(u0, v0, u1, v0);
  const r = faceOf(u1, v1, u0, v1);
  panel(into, l, { s0: -over, s1: u1 - u0 + over, y0: 0, y1: HIGH + over, seed: 174, damp: 0.25, skin: smoke, dark });
  panel(into, r, { s0: -over, s1: u1 - u0 + over, y0: 0, y1: HIGH + over, seed: 175, damp: 0.25, skin: smoke, dark });
  hearth(into, l, u0, v0);
  dresser(into, r);

  quad(into, [[u0 - 0.1, HIGH + 0.05, v0 - 0.1], [u1, HIGH + 0.05, v0 - 0.1], [u1, HIGH + 0.05, v1 + 0.1], [u0 - 0.1, HIGH + 0.05, v1 + 0.1]], [0, -1, 0], rock('black', 1.2), { shade: 0.3 });
  // Boards overhead, and the beams, which are where everybody bangs their head who has got that far.
  for (let i = 0; i < 11; i++) {
    const u = u0 + ((i + 0.5) / 11) * (u1 - u0);
    board(into, [u, HIGH + 0.02, v0 - 0.05], [u, HIGH + 0.02, v1 + 0.05], [1, 0, 0], (u1 - u0) / 11 - 0.006, 0.03, tinted(DARK, span(i, 0.6, 0.86)), { seed: 90 + i, steps: 3 });
  }
  for (let i = 0; i < 4; i++) board(into, [u0 - 0.02, 2.24, v0 + 0.45 + i * 0.9], [u1, 2.25, v0 + 0.45 + i * 0.9], UP, 0.17, 0.15, DARK, { seed: 50 + i, steps: 6 });
  bunch(into, [7.5, 2.17, v0 + 1.35], 0.4, felted('sage', 0.62), 3, felted('indigoPale', 0.8));
  bunch(into, [7.86, 2.17, v0 + 1.36], 0.34, felted('stubbleDark', 0.75), 11);
  bunch(into, [7.2, 2.17, v0 + 3.15], 0.36, felted('moss', 0.8), 17, felted('madder', 0.95));

  // A table, one stool, and a bowl put out in case.
  const t = TABLE;
  for (let i = 0; i < 3; i++) board(into, [t[0] - 0.55, t[1], t[2] - 0.24 + i * 0.24], [t[0] + 0.55, t[1], t[2] - 0.24 + i * 0.24], [0, 0, 1], 0.232, 0.045, tinted(GREY, 1.1), { seed: 60 + i, steps: 4 });
  for (const [x, z] of [[-0.46, -0.26], [0.46, -0.26], [-0.46, 0.26], [0.46, 0.26]] as const) board(into, [t[0] + x, 0, t[2] + z], [t[0] + x * 0.94, 0.68, t[2] + z * 0.94], [1, 0, 0], 0.07, 0.07, GREY, { seed: x + z, steps: 3 });
  for (const z of [-0.27, 0.27]) board(into, [t[0] - 0.46, 0.61, t[2] + z], [t[0] + 0.46, 0.61, t[2] + z], UP, 0.1, 0.03, GREY, { seed: z * 9, steps: 3 });
  laid(into, t);
  const s: P3 = [STOOL.u, STOOL.high, STOOL.v];
  thrown(into, [[0, -0.02], [0.15, -0.022], [0.165, 0.004], [0.15, 0.022], [0, 0.016]], tinted(GREY, 1.05), { turn: at(s), sides: 16, fine: 2, wonky: 0.06, seed: 3 });
  for (let i = 0; i < 3; i++) {
    const k = i * (TAU / 3) + 0.4;
    pole(into, through([[s[0] + Math.cos(k) * 0.17, 0, s[2] + Math.sin(k) * 0.17], [s[0] + Math.cos(k) * 0.09, 0.41, s[2] + Math.sin(k) * 0.09]]), (u) => 0.016 + 0.006 * Math.sin(u * 3), GREY, 0, { sides: 7, steps: 4, seed: i });
  }
  // A rug made out of everybody's old stockings, wound round and round.
  const rings: readonly Skin[] = [wool('madder', 0.8), wool('oatmeal', 0.8), wool('indigo', 0.95), wool('goldDeep', 0.85), wool('oatPale', 0.75), wool('madder', 0.72)];
  rings.forEach((skin, i) => {
    const q = 0.055 + i * 0.062;
    cord(into, (u) => [8.42 + Math.cos(u * TAU) * (q + 0.16), 0.045, -0.62 + Math.sin(u * TAU) * q], 0.036, skin, 0, { turns: 10 + i * 7, strands: 3, steps: 26 + i * 11, sides: 5 });
  });
};

const TABLE: P3 = [8.18, 0.7, 1.2];
/** The bowl out of the middle of it. It isn't always there: sometimes there is somebody to give it to. */
export const laidBowl: Thin = (into, plain) => {
  if (plain) return;
  const t = TABLE;
  const top = t[1] + 0.022;
  const c: P3 = [t[0] - 0.22, top + 0.006, t[2] + 0.02];
  bowl(into, c, 0.13, pot('indigoPale', 0.72), { ...rock('oatmeal', 1.12), layer: 'clay', scale: 7, rough: 0.55 }, 5);
};

/** And the spoon in it. */
export const laidSpoon: Thin = (into, plain) => {
  if (plain) return;
  const t = TABLE;
  const c: P3 = [t[0] - 0.22, t[1] + 0.028, t[2] + 0.02];
  // Standing up by itself, which is how you can tell it is hers.
  pole(into, through([[c[0] + 0.02, c[1] + 0.05, c[2] + 0.01], [c[0] + 0.05, c[1] + 0.17, c[2] + 0.03], [c[0] + 0.075, c[1] + 0.27, c[2] + 0.045]]), (u) => 0.0075 + 0.004 * u, timber('timberPale', 0.95), 0, { sides: 7, steps: 6, seed: 2 });
};

/** Breakfast, for one. It was never for her. */
function laid(into: Skinned, t: P3): void {
  const top = t[1] + 0.022;
  const cloth = wool('linen', 0.92);
  const rows = Array.from({ length: 7 }, (_, i) =>
    Array.from({ length: 9 }, (_q, j) => {
      const [x, z] = [mix(-0.5, 0.02, j / 8), mix(-0.44, 0.44, i / 6)];
      const off = Math.max(0, Math.abs(z) - 0.355);
      return [t[0] + x, top + 0.006 - off * 0.9 + 0.004 * Math.sin(x * 20 + z * 9), t[2] + z - Math.sign(z) * off * 0.8] as P3;
    }),
  );
  sheet(into, rows, cloth, (_p, i, j) => (j === 1 || j === 7 || i === 1 || i === 5 ? 0.62 : 1), () => 0.96);
  loaf(into, [t[0] - 0.12, top, t[2] + 0.27], 0.25, 7);
  jug(into, [t[0] - 0.44, top, t[2] + 0.19], 0.22, pot('oatmeal', 0.72), 2.2, 4);
}

/** What there is to see of a fire, in somebody's hearth: `s` along the wall, and `d` out from it. */
export function inTheGrate(into: Skinned, l: Face, s: number, d: number, size = 1): void {
  // It has been raked over, and there is a good deal left in it.
  for (let i = 0; i < 26; i++) {
    const t = i * 2.4;
    const q = 0.27 * size * Math.sqrt(hash(i + 61));
    const c = l.at(s + Math.cos(t) * q * 1.25, 0.03 + 0.07 * (1 - q / (0.27 * size)), d + Math.sin(t) * q * 0.62);
    const hot = hash(i + 17);
    const skin: Skin = hot > 0.36 ? { ...rock('ginger', 0.9), color: [0.62, 0.05 + 0.09 * hot, 0.008], layer: 'brush', rough: 1, glow: 0.7 + 1.3 * hot } : { ...rock('black', 2.4), rough: 0.95 };
    thrown(into, [[0, -0.02], [0.045, -0.01], [0.055, 0.02], [0.03, 0.045], [0, 0.05]], skin, { turn: at(c, i, span(i, -0.5, 0.5), span(i + 5, 0.6, 1.15)), sides: 7, fine: 1, wonky: 0.5, seed: i });
  }
  for (const m of [-1, 1]) {
    // Two dogs to hold it in, and the logs across them.
    const [a, b, c, e, f] = [l.at(s + m * 0.36 * size, 0.13, d - 0.2 * size), l.at(s + m * 0.36 * size, 0.13, d + 0.17 * size), l.at(s + m * 0.36 * size, 0, d + 0.16 * size), l.at(s + m * 0.36 * size, 0.18, d + 0.17 * size), l.at(s + m * 0.36 * size, 0.32, d + 0.16 * size)];
    board(into, a, b, l.along, 0.03, 0.03, IRON, { seed: m, steps: 3 });
    pole(into, through([c, e, f]), (u) => 0.015 + (u > 0.88 ? 0.012 : 0), IRON, 0, { sides: 6, steps: 9 });
  }
  for (const [x, y, z, k, seed] of [[0, 0.2, -0.06, 0.42, 1], [0.03, 0.2, 0.07, 0.4, 2], [-0.02, 0.29, 0, 0.38, 3]] as const) {
    const lie = through([l.at(s + (x - k) * size, y - 0.01, d + z * size), l.at(s + x * size, y + 0.012, d + (z + 0.015) * size), l.at(s + (x + k) * size, y, d + (z - 0.01) * size)]);
    pole(into, lie, (u) => (0.058 - 0.004 * u) * size, { ...timber('bark', 0.6), scale: 2.6 }, 0, { sides: 9, steps: 7, seed });
  }
}

/** A chimney you could stand in, a fire that hasn't been out since her wedding, and a pot for nine. */
function hearth(into: Skinned, l: Face, u0: number, v0: number): void {
  const out = 0.36;
  const [s0, s1, i0, i1, top] = [1.26, 3.14, 1.66, 2.74, 1.22];
  const g = faceOf(u0, v0 + out, u0 + 4, v0 + out);
  // Two piers of whatever the river had that was square.
  for (const [a, b, seed] of [[s0, i0, 301], [i1, s1, 333]] as const) {
    const mid = l.at((a + b) / 2, 0, out / 2);
    crate(into, mid[0] - (b - a) / 2 + 0.035, mid[0] + (b - a) / 2 - 0.035, 0, top, v0, v0 + out - 0.035, rock('stoneDark', 0.8), 0.6);
    for (let y = 0, i = 0; y < top - 0.06; i++) {
      const h = Math.min(span(seed + i, 0.17, 0.27), top - y);
      const split = i % 2 ? span(seed + i * 3, 0.35, 0.65) : 0;
      const parts = split ? [[a, mix(a, b, split)], [mix(a, b, split), b]] as const : [[a, b]] as const;
      parts.forEach(([p, q], j) => {
        const k = seed + i * 5 + j;
        cobble(into, l.at((p + q) / 2, y + h / 2, out / 2 + span(k, -0.012, 0.012)), [(q - p) / 2 + 0.008, h / 2 + 0.008, out / 2 + 0.012], tinted(rock('stone', 0.9), span(k + 3, 0.68, 1.14), span(k + 4, -0.04, 0.09)), { sides: ['front', 'left', 'right'], seed: k, turn: [0, span(k + 7, -0.03, 0.03), span(k + 8, -0.02, 0.02)], fine: true });
      });
      y += h;
    }
  }
  const soot = (s: number, y: number): number => (1 - 0.6 * Math.max(0, 1 - Math.hypot((s - 2.2) / 0.62, (y - 1.42) / 0.95))) * (1 - 0.42 * clamp1((y - 1.55) / 0.79) ** 1.5);
  panel(into, g, { s0, s1, y0: top + 0.12, y1: HIGH + 0.08, seed: 303, skin: lime(0.9), damp: 0, tone: soot });
  for (const [s, from, to, seed] of [[s0, 0, out, 308], [s1, out, 0, 309]] as const) panel(into, faceOf(u0 + s, v0 + from, u0 + s, v0 + to), { s0: -0.02, s1: out + 0.02, y0: top + 0.1, y1: HIGH + 0.08, seed, skin: lime(0.9), damp: 0 });
  quad(into, [l.at(i0, 0, 0.04), l.at(i1, 0, 0.04), l.at(i1, top + 0.1, 0.04), l.at(i0, top + 0.1, 0.04)], l.n, rock('black', 1.5), { shade: 0.5 });
  // The beam over it, and the shelf over that: five cups, and which of them has been used.
  board(into, l.at(s0 - 0.06, top + 0.06, out * 0.55), l.at(s1 + 0.06, top + 0.07, out * 0.55), UP, 0.22, out + 0.16, DARK, { seed: 41, steps: 7 });
  board(into, l.at(s0 - 0.12, top + 0.2, out * 0.62), l.at(s1 + 0.12, top + 0.205, out * 0.62), l.n, out + 0.26, 0.045, OAK, { seed: 42, steps: 7 });
  for (let i = 0; i < 5; i++) {
    const c = l.at(1.62 + i * 0.15, top + 0.224, out + 0.02);
    const k = 1 - i * 0.09;
    thrown(into, [[0, 0], [0.034, 0], [0.042, 0.05], [0.046, 0.085], [0.038, 0.083], [0.032, 0.03]], pot(i === 0 ? 'indigoPale' : 'oatmeal', 0.72), { turn: at(c, i, 0, k), sides: 12, fine: 2, seed: i });
  }
  {
    const c = l.at(2.78, top + 0.224, out + 0.01);
    thrown(into, [[0, 0], [0.062, 0], [0.07, 0.012], [0.03, 0.02], [0.02, 0.045], [0.026, 0.055], [0, 0.05]], IRON, { turn: at(c), sides: 12, fine: 2 });
    pole(into, through([[c[0], c[1] + 0.045, c[2]], [c[0] + 0.003, c[1] + 0.16, c[2]]]), (u) => 0.016 - 0.003 * u, { ...wool('oatPale', 1.05), layer: 'clay', rough: 0.4 }, 0, { sides: 9, steps: 5 });
    jug(into, l.at(2.98, top + 0.224, out), 0.2, pot('madder', 0.66), 0.8, 9);
  }
  // It has been raked over, and there is a good deal left in it.
  for (let i = 0; i < 26; i++) {
    const t = i * 2.4;
    const q = 0.27 * Math.sqrt(hash(i + 61));
    const c = l.at(2.2 + Math.cos(t) * q * 1.25, 0.03 + 0.07 * (1 - q / 0.27), 0.23 + Math.sin(t) * q * 0.62);
    const hot = hash(i + 17);
    const skin: Skin = hot > 0.36 ? { ...rock('ginger', 0.9), color: [0.62, 0.05 + 0.09 * hot, 0.008], layer: 'brush', rough: 1, glow: 0.7 + 1.3 * hot } : { ...rock('black', 2.4), rough: 0.95 };
    thrown(into, [[0, -0.02], [0.045, -0.01], [0.055, 0.02], [0.03, 0.045], [0, 0.05]], skin, { turn: at(c, i, span(i, -0.5, 0.5), span(i + 5, 0.6, 1.15)), sides: 7, fine: 1, wonky: 0.5, seed: i });
  }
  for (const m of [-1, 1]) {
    // Two dogs to hold it in, and the logs across them.
    const c = l.at(2.2 + m * 0.36, 0, 0.23);
    board(into, [c[0], 0.13, c[2] - 0.2], [c[0], 0.13, c[2] + 0.17], [1, 0, 0], 0.03, 0.03, IRON, { seed: m, steps: 3 });
    pole(into, through([[c[0], 0, c[2] + 0.16], [c[0], 0.18, c[2] + 0.17], [c[0], 0.32, c[2] + 0.16]]), (u) => 0.015 + (u > 0.88 ? 0.012 : 0), IRON, 0, { sides: 6, steps: 9 });
  }
  for (const [x, y, z, k, seed] of [[0, 0.2, 0.17, 0.42, 1], [0.03, 0.2, 0.3, 0.4, 2], [-0.02, 0.29, 0.23, 0.38, 3]] as const) pole(into, through([l.at(2.2 + x - k, y - 0.01, z), l.at(2.2 + x, y + 0.012, z + 0.015), l.at(2.2 + x + k, y, z - 0.01)]), (u) => 0.05 + 0.006 * Math.sin(u * 5 + seed), tinted(timber('bark', 0.7), 0.8), 0, { sides: 9, steps: 7, seed });
  // A pot big enough for a family that has all moved out.
  const c = l.at(2.2, 0.5, 0.24);
  thrown(into, [[0, 0], [0.12, 0.012], [0.22, 0.09], [0.255, 0.2], [0.235, 0.32], [0.195, 0.385], [0.22, 0.415], [0.215, 0.43], [0.19, 0.42], [0.18, 0.37], [0.205, 0.3]], metal('iron', 0.72), { turn: at(c), sides: 22, wonky: 0.02 });
  thrown(into, [[0.2, 0.335], [0.12, 0.345], [0, 0.35]], { ...rock('oatmeal', 1.05), layer: 'clay', scale: 5, rough: 0.6 }, { turn: at(c), sides: 14, fine: 2, wonky: 0.02 });
  for (let i = 0; i < 3; i++) pole(into, through([[c[0] + Math.cos(i * 2.1) * 0.13, c[1] + 0.05, c[2] + Math.sin(i * 2.1) * 0.13], [c[0] + Math.cos(i * 2.1) * 0.17, c[1] - 0.05, c[2] + Math.sin(i * 2.1) * 0.17]]), (u) => 0.022 - 0.006 * u, metal('iron', 0.72), 0, { sides: 7, steps: 3 });
  pole(into, through([[c[0] - 0.215, c[1] + 0.4, c[2]], [c[0] - 0.17, c[1] + 0.56, c[2]], [c[0], c[1] + 0.64, c[2]], [c[0] + 0.17, c[1] + 0.56, c[2]], [c[0] + 0.215, c[1] + 0.4, c[2]]]), () => 0.011, IRON, 0, { sides: 6, steps: 16 });
  cord(into, (u) => [c[0], mix(c[1] + 0.63, top + 0.06, u), c[2]], 0.014, IRON, 0, { turns: 0, strands: 1, beads: 5, steps: 22, sides: 6 });
}

/** The dresser, with every plate she owns. */
function dresser(into: Skinned, r: Face): void {
  const [s0, s1] = [1.0, 2.7];
  const deep = 0.32;
  // Planked at the back, so that the plates have something to be seen against.
  for (let i = 0; i < 6; i++) board(into, r.at(mix(s0, s1, (i + 0.5) / 6), 0.62, 0.03), r.at(mix(s0, s1, (i + 0.5) / 6), 1.78, 0.03), r.along, (s1 - s0) / 6 - 0.008, 0.025, tinted(OAK, span(i, 0.55, 0.75)), { seed: i + 3, steps: 3 });
  for (const y of [0.72, 1.16, 1.56]) board(into, r.at(s0, y, y < 1 ? deep / 2 + 0.05 : deep * 0.36), r.at(s1, y, y < 1 ? deep / 2 + 0.05 : deep * 0.36), r.n, y < 1 ? deep + 0.1 : deep * 0.72, 0.042, OAK, { seed: y * 9, steps: 5 });
  board(into, r.at(s0 - 0.08, 1.84, deep * 0.4), r.at(s1 + 0.08, 1.85, deep * 0.4), r.n, deep * 0.95, 0.055, OAK, { seed: 4, steps: 5 });
  for (const s of [s0, s1]) {
    board(into, r.at(s, 0.72, deep * 0.36), r.at(s, 1.84, deep * 0.36), r.n, deep * 0.72, 0.05, OAK, { seed: s * 9, steps: 4 });
    board(into, r.at(s, 0, deep / 2 + 0.05), r.at(s, 0.72, deep / 2 + 0.05), r.n, deep + 0.06, 0.05, OAK, { seed: s * 7, steps: 3 });
  }
  // Two cupboard doors, one of which has never shut.
  for (const [a, b, off] of [[s0 + 0.04, (s0 + s1) / 2 - 0.01, 0], [(s0 + s1) / 2 + 0.01, s1 - 0.04, 0.02]] as const) {
    const w = (b - a) / 3;
    for (let i = 0; i < 3; i++) board(into, r.at(a + w * (i + 0.5), 0.07, deep + 0.05 + off), r.at(a + w * (i + 0.5), 0.68, deep + 0.05 + off * 1.6), r.along, w - 0.008, 0.028, tinted(OAK, span(i + a, 0.82, 1.1)), { seed: i + a * 9, steps: 3 });
    const k = r.at(off ? a + 0.06 : b - 0.06, 0.45, deep + 0.075 + off);
    thrown(into, [[0, 0], [0.01, 0], [0.008, 0.012], [0.02, 0.022], [0.012, 0.036], [0, 0.038]], pot('oatPale', 0.8), { turn: (p) => [k[0] + p[0], k[1] + p[2], k[2] - p[1]], sides: 9, fine: 1 });
  }
  const plate = (s: number, y: number, k: number, skin: Skin, ring: number, seed: number): void => {
    const c = r.at(s, y + 0.12 * k, 0.085);
    // Leaning back on the boards, with its face to the room.
    const turn = (p: P3): P3 => [c[0] + p[0] * k, c[1] + p[2] * k * 0.98, c[2] - p[1] * k * 0.98 + p[2] * k * 0.2];
    thrown(into, [[0.118, 0.002], [0.122, 0.012], [0.112, 0.014], [0.08, 0.004], [0.07, 0.001], [0, 0.003]], skin, { turn, sides: 20, fine: 2, seed, tone: (u) => (u > 0.32 && u < 0.52 ? ring : 1) });
  };
  for (let i = 0; i < 6; i++) plate(s0 + 0.18 + i * 0.268, 1.18, 1, pot(i % 3 === 1 ? 'indigoPale' : 'oatPale', i % 3 === 1 ? 0.72 : 0.84), i % 3 === 1 ? 1.5 : 0.42, i);
  for (let i = 0; i < 4; i++) plate(s0 + 0.2 + i * 0.24, 1.58, 0.82, pot(i % 2 ? 'madder' : 'oatmeal', 0.74), 1.6, i + 20);
  jug(into, r.at(s1 - 0.32, 1.582, 0.12), 0.2, pot('indigoPale', 0.68), 0.5, 3);
  jug(into, r.at(s1 - 0.12, 1.582, 0.12), 0.15, pot('oatmeal', 0.72), 0.2, 6);
  for (let i = 0; i < 3; i++) bowl(into, r.at(s0 + 0.32, 0.742 + i * 0.035, 0.2), 0.12 - i * 0.004, pot(i === 1 ? 'madder' : 'oatmeal', 0.72), null, i + 30);
  thrown(into, [[0, 0], [0.09, 0], [0.12, 0.05], [0.125, 0.14], [0.1, 0.21], [0.075, 0.23], [0.085, 0.245], [0.03, 0.262], [0.02, 0.285], [0, 0.29]], pot('ginger', 0.5), { turn: at(r.at(s1 - 0.38, 0.742, 0.2)), sides: 16, tone: (u) => (u > 0.62 ? 0.75 : 1) });
}

const knit = (c: Parameters<typeof rock>[0], k = 1): Skin => ({ ...wool(c, k), layer: 'knit', scale: 4.2 });
