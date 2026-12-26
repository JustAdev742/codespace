// What a town is made of, close to: walls of mud and lime with timber let into them, walls of stones out of
// the river, straw roofs somebody has patted into place, and windows with somebody up behind them.
//
// Everything goes on to a `Face`, which is a flat upright place to put things: `s` runs along it to the right
// of whoever is looking at it, `y` runs up it, and `d` comes out of it towards them.

import { LAYER, laid } from '../render/textures.ts';
import { hash, noise3 } from '../render/noise.ts';
import { sheet, thatch, type Block } from './house.ts';
import type { Skinned } from './mesh.ts';
import type { P3, Rgb, Skin } from './shape.ts';
import { metal, rock, straws, timber } from './skins.ts';
import { straw } from './straw.ts';
import { board, cobble, pole, through, type Side } from './sweep.ts';

export const span = (n: number, a: number, b: number): number => a + (b - a) * hash(n);
const mix = (a: number, b: number, t: number): number => a + (b - a) * t;
const clamp1 = (t: number): number => Math.min(1, Math.max(0, t));
const ease = (t: number): number => clamp1(t) ** 2 * (3 - 2 * clamp1(t));
export const tinted = (s: Skin, by: number, warm = 0): Skin => ({ ...s, color: [s.color[0] * by * (1 + warm), s.color[1] * by, s.color[2] * by * (1 - warm)] as Rgb });

/** Limewash, put on with a wide brush every other spring. */
export const lime = (k = 1): Skin => ({ ...rock('lime', 0.86 * k), layer: 'brush', scale: 0.85, rough: 0.9, fuzz: 0.12 });
const DAMP: Skin = { ...rock('mossDark', 1.5), layer: 'brush', scale: 0.85, rough: 0.94, fuzz: 0.1 };
export const OAK = timber('timber', 0.72);
export const DARK = timber('bark', 0.82);
export const GREY = timber('timberPale', 0.6);
export const RIVER = rock('stone', 0.94);
const WASH = rock('lime', 0.72);

export interface Face {
  at(s: number, y: number, d?: number): P3;
  /** Which way it looks, which way is along it, and how long it is. */
  n: P3;
  along: P3;
  long: number;
  yaw: number;
}

/** From here to there, looking to the left of anybody walking it: from left to right, for whoever is looking at it. */
export function faceOf(ax: number, az: number, bx: number, bz: number): Face {
  const long = Math.hypot(bx - ax, bz - az);
  const [dx, dz] = [(bx - ax) / long, (bz - az) / long];
  const n: P3 = [-dz, 0, dx];
  return { at: (s, y, d = 0) => [ax + dx * s + n[0] * d, y, az + dz * s + n[2] * d], n, along: [dx, 0, dz], long, yaw: Math.atan2(n[0], n[2]) };
}
export const UP: P3 = [0, 1, 0];

/** One flat bit of something, glowing if it likes. The corners go round it the way a clock doesn't. */
export function quad(into: Skinned, p: readonly [P3, P3, P3, P3], n: P3, skin: Skin, o: { tone?: number; shade?: number; glow?: number } = {}): void {
  const base = into.position.length / 3;
  const { tone = 1, shade = 0.9, glow = 0 } = o;
  for (const q of p) {
    into.position.push(...q);
    into.normal.push(...n);
    into.color.push(skin.color[0] * tone, skin.color[1] * tone, skin.color[2] * tone);
    into.surf.push(laid(LAYER[skin.layer], skin.way), skin.scale, skin.rough, skin.fuzz);
    into.bake.push(shade, glow);
    into.skinIndex.push(0, 0, 0, 0);
    into.skinWeight.push(1, 0, 0, 0);
  }
  into.index.push(base, base + 1, base + 2, base, base + 2, base + 3);
}

/** A box with nothing on it, for throwing shadows and for being behind things. */
export function crate(into: Skinned, x0: number, x1: number, y0: number, y1: number, z0: number, z1: number, skin: Skin = rock('stone', 0.2), shade = 0.4): void {
  const o = { shade };
  quad(into, [[x0, y0, z1], [x1, y0, z1], [x1, y1, z1], [x0, y1, z1]], [0, 0, 1], skin, o);
  quad(into, [[x1, y0, z0], [x0, y0, z0], [x0, y1, z0], [x1, y1, z0]], [0, 0, -1], skin, o);
  quad(into, [[x1, y0, z1], [x1, y0, z0], [x1, y1, z0], [x1, y1, z1]], [1, 0, 0], skin, o);
  quad(into, [[x0, y0, z0], [x0, y0, z1], [x0, y1, z1], [x0, y1, z0]], [-1, 0, 0], skin, o);
  quad(into, [[x0, y1, z1], [x1, y1, z1], [x1, y1, z0], [x0, y1, z0]], [0, 1, 0], skin, o);
  quad(into, [[x0, y0, z0], [x1, y0, z0], [x1, y0, z1], [x0, y0, z1]], [0, -1, 0], skin, o);
}

export interface Panel {
  s0: number;
  s1: number;
  y0: number;
  y1: number;
  /** For the end of a house: how high it goes at each place along it. */
  top?: (s: number) => number;
  skin?: Skin;
  seed?: number;
  /** How far out it bulges. */
  bulge?: number;
  step?: number;
  /** How high up it the damp has got. */
  damp?: number;
  /** Baked dark: 0 none of the light gets there, 1 all of it. */
  dark?: (s: number, y: number) => number;
  /** Rubbed off, painted over, or stood in front of a fire. */
  tone?: (s: number, y: number) => number;
}

/** Mud and lime, pressed on by hand and never quite flat. */
export function panel(into: Skinned, f: Face, o: Panel): void {
  const { s0, s1, y0, y1, top, skin = lime(), seed = 1, bulge = 0.035, step = 0.3, damp = 0.55, dark, tone } = o;
  const m = Math.max(2, Math.round((s1 - s0) / step) + 1);
  const n = Math.max(2, Math.round((y1 - y0) / step) + 1);
  const base = into.position.length / 3;
  const pts: P3[] = [];
  const nor: [number, number, number][] = [];
  for (let i = 0; i < n; i++)
    for (let j = 0; j < m; j++) {
      const s = mix(s0, s1, j / (m - 1));
      const y = mix(top ? top(s) : y1, y0, i / (n - 1));
      const out = noise3(s * 0.8 + seed, y * 0.9, seed * 1.3) * bulge + noise3(s * 2.9, y * 3.1 + seed, 4) * bulge * 0.3;
      pts.push(f.at(s, y, out));
      nor.push([0, 0, 0]);
      const stain = 0.95 + 0.26 * noise3(s * 1.1 + seed, y * 0.7, 2) + 0.1 * noise3(s * 4.3, y * 1.2 + seed, 7);
      const wet = damp > 0 ? 1 - ease((y + noise3(s * 1.7 + seed, 3, y * 0.6) * 0.34) / damp) : 0;
      const k = stain * (tone ? tone(s, y) : 1);
      for (let c = 0; c < 3; c++) into.color.push(mix(skin.color[c] as number, DAMP.color[c] as number, wet * 0.72) * k * (1 - 0.3 * wet));
      into.surf.push(laid(LAYER[skin.layer], skin.way), skin.scale, skin.rough, skin.fuzz);
      into.bake.push((dark ? dark(s, y) : 1) * mix(1, 0.62, wet), 0);
      into.skinIndex.push(0, 0, 0, 0);
      into.skinWeight.push(1, 0, 0, 0);
    }
  const face = (a: number, b: number, c: number): void => {
    const [p, q, r] = [pts[a] as P3, pts[b] as P3, pts[c] as P3];
    const [ux, uy, uz, vx, vy, vz] = [q[0] - p[0], q[1] - p[1], q[2] - p[2], r[0] - p[0], r[1] - p[1], r[2] - p[2]];
    const g: P3 = [uy * vz - uz * vy, uz * vx - ux * vz, ux * vy - uy * vx];
    if (Math.hypot(...g) < 1e-7) return;
    for (const v of [a, b, c]) for (const c2 of [0, 1, 2] as const) (nor[v] as [number, number, number])[c2] += g[c2];
    into.index.push(base + a, base + b, base + c);
  };
  for (let i = 0; i + 1 < n; i++)
    for (let j = 0; j + 1 < m; j++) {
      const a = i * m + j;
      face(a, a + m, a + 1);
      face(a + 1, a + m, a + m + 1);
    }
  pts.forEach((p, v) => {
    const g = nor[v] as [number, number, number];
    const l = Math.hypot(...g) || 1;
    into.position.push(...p);
    into.normal.push(g[0] / l, g[1] / l, g[2] / l);
  });
}

export interface Masonry {
  s0: number;
  s1: number;
  y0: number;
  y1: number;
  top?: (s: number) => number;
  size?: number;
  seed?: number;
  skin?: Skin;
  /** Where there isn't any. */
  skip?: (s: number, y: number, half: number) => boolean;
  /** Whether it can be seen from above, or from either end. */
  crown?: boolean;
  ends?: readonly Side[];
  /** How far back each stone goes. */
  deep?: number;
  fine?: boolean;
  /** How much grows on it. */
  green?: number;
  /** Below this it is always wet. */
  tide?: number;
  /** Where somebody has been over it with a bucket of limewash, and how much of that is left. */
  wash?: (s: number, y: number) => number;
  /** Nothing sticks out past either end of it, because round the corner there is another one. */
  trim?: boolean;
  /** How much bigger each of them is than the place there is for it: there is no mortar in some walls, and nobody has left any gaps. */
  tight?: number;
  /** Right up to the top, and a little over. */
  full?: boolean;
  /** What it is all laid in, if that isn't river sand. */
  bed?: Skin;
}

/** Stones out of the river, one at a time, with the dark behind them. */
export function masonry(into: Skinned, f: Face, o: Masonry): void {
  const { s0, s1, y0, y1, top, size = 1, seed = 1, skin = RIVER, skip, crown = false, ends = [], deep = 0.15, fine = false, green = 0.2, tide = -99, wash, trim = false, tight = 1, full = false, bed } = o;
  const high = (s: number): number => (top ? top(s) : y1);
  const moss = (p: P3, n: P3): number => green + 1.5 * noise3(p[0] * 1.9 + seed * 5, p[1] * 2.4, p[2] * 1.9 + seed) + 0.5 * n[1] - 0.42 + (p[1] < tide + 0.5 ? 0.6 : 0);
  // What it is all bedded in: river sand, and not as much lime as the bill said.
  const back: Panel = { s0, s1, y0, y1, skin: bed ?? rock('stoneDark', 0.92), seed, bulge: 0.02, step: 0.7, damp: 0, dark: () => (bed ? 0.72 : 0.62) };
  const inset: Face = { ...f, at: (s, y, d = 0) => f.at(s, y, d - (full ? 0.13 : 0.035)) };
  // Right into the corner, where there is one, so that no daylight comes through it.
  const into2 = trim ? { ...back, s0: s0 - 0.05, s1: s1 + 0.05 } : back;
  if (!skip) panel(into, inset, top ? { ...into2, top: (s) => high(s) - 0.04 } : into2);
  let n = seed * 977 + 13;
  let y = y0;
  while (y < y1 + 0.5) {
    const tall = span(n++, 0.2, 0.31) * size;
    let s = s0 - span(n++, 0, 0.2) * size;
    while (s < s1) {
      let w = span(n++, 0.27, 0.64) * size;
      let cs = s + w / 2;
      // Whatever there is room for, up at the top.
      const h = full ? Math.min(tall, high(cs) + 0.05 * size - y) : tall;
      const cy = y + h / 2 + span(n++, -0.025, 0.025) * size;
      s += w;
      n += 7;
      if (trim) {
        const [a, b] = [Math.max(cs - w / 2, s0 + 0.03), Math.min(cs + w / 2, s1 - 0.03)];
        [cs, w] = [(a + b) / 2, b - a];
        if (w < 0.1 * size) continue;
      }
      if (full ? h < 0.07 * size : cy + h * 0.25 > high(cs)) continue;
      if (cs > s1 + 0.12 * size || skip?.(cs, cy, w / 2)) continue;
      const sides: Side[] = ['front', ...ends];
      if (crown && cy + h * 1.35 > high(cs)) sides.push('top');
      const wet = cy < tide ? 0.55 : 1;
      const own = tinted(skin, span(n + 3, 0.62, 1.2) * wet, span(n + 4, -0.07, 0.1));
      const white = wash ? clamp1(wash(cs, cy)) : 0;
      if (white > 0) own.color = own.color.map((c, i) => mix(c, (WASH.color[i] as number) * span(n + 3, 0.86, 1.08), white)) as unknown as Rgb;
      cobble(into, f.at(cs, cy, -deep + span(n + 1, 0, 0.045) * size), [(w / 2) * 1.24 * tight, (h / 2) * span(n + 2, 1.24, 1.42) * tight, deep], own, {
        turn: [span(n + 5, -0.06, 0.06), f.yaw + span(n + 6, -0.05, 0.05), span(n + 7, -0.09, 0.09)],
        seed: n,
        sides,
        fine,
        moss,
      });
    }
    y += tall;
  }
}

/** A row of flat stones along the top of something. If it stands by itself, `bed` is half as thick as what they are laid in. */
export function coping(into: Skinned, f: Face, s0: number, s1: number, y: number | ((s: number) => number), o: { wide?: number; thick?: number; seed?: number; skin?: Skin; long?: number; off?: number; bed?: number } = {}): void {
  const { wide = 0.42, thick = 0.09, seed = 3, skin = rock('stonePale', 0.8), long = 0.62, off = 0, bed = 0 } = o;
  let n = seed * 331 + 5;
  const moss = (p: P3, m: P3): number => 1.4 * noise3(p[0] * 1.6 + seed, p[1], p[2] * 1.6) + 0.3 * m[1] - 0.12;
  // Rubble and sand, or there is sky under every one of them.
  const under = (s: number): number => (typeof y === 'number' ? y : y(s));
  if (bed > 0)
    for (let s = s0; s < s1 - 0.01; s += 0.4) {
      const e = Math.min(s1, s + 0.4);
      for (const m of [1, -1]) {
        const [a, b] = m > 0 ? [s, e] : [e, s];
        quad(into, [f.at(a, under(a) - 0.4, off + m * bed), f.at(b, under(b) - 0.4, off + m * bed), f.at(b, under(b) - 0.01, off + m * bed), f.at(a, under(a) - 0.01, off + m * bed)], [f.n[0] * m, 0, f.n[2] * m], rock('stoneDark', 0.78), { shade: 0.5 });
      }
    }
  for (let s = s0; s < s1 - 0.05; ) {
    const w = Math.min(span(n++, 0.7, 1.25) * long, s1 - s);
    const c = s + w / 2;
    const at = typeof y === 'number' ? y : y(c);
    const tip = typeof y === 'number' ? 0 : Math.atan2(y(c + 0.1) - y(c - 0.1), 0.2);
    cobble(into, f.at(c, at, off + span(n++, -0.02, 0.02)), [w / 2 + 0.012, thick * span(n++, 0.85, 1.2), wide / 2 + span(n++, -0.02, 0.03)], tinted(skin, span(n++, 0.74, 1.14), span(n++, -0.04, 0.08)), {
      turn: [span(n++, -0.03, 0.03), f.yaw + span(n++, -0.03, 0.03), tip + span(n++, -0.02, 0.02)],
      seed: n,
      sides: ['top', 'front', 'back', 'left', 'right', 'foot'],
      moss,
      deep: 0.5,
      cut: true,
    });
    s += w;
  }
}

/** A timber let into a wall, from one place on it to another. */
export function beam(into: Skinned, f: Face, a: readonly [number, number], b: readonly [number, number], wide: number, o: { proud?: number; thick?: number; skin?: Skin; seed?: number; steps?: number } = {}): void {
  const { proud = 0.035, thick = 0.12, skin = DARK, seed = a[0] * 7 + b[1] * 3, steps = 5 } = o;
  const d = proud - thick / 2;
  const up: P3 = Math.abs(b[1] - a[1]) > Math.abs(b[0] - a[0]) ? f.along : UP;
  board(into, f.at(a[0], a[1], d), f.at(b[0], b[1], d), up, wide, thick, skin, { seed, steps });
}

const DIM: Skin = { ...rock('indigoDeep', 0.7), layer: 'brush', scale: 0.7, rough: 0.16, fuzz: 0 };
/** Horn, or oiled linen, with a tallow candle on the other side of it. */
const LIT: Skin = { ...rock('ginger', 1.5), layer: 'brush', scale: 0.8, rough: 0.5, fuzz: 0 };

/** A window, with somebody behind it or not. */
export function casement(into: Skinned, f: Face, s: number, y: number, wide: number, high: number, o: { glow?: number; shutters?: Skin; bars?: readonly [number, number]; sill?: boolean; seed?: number; skin?: Skin; off?: number } = {}): void {
  const { glow = 0, shutters, bars = [1, 1], sill = true, seed = s * 5 + y, skin = OAK, off = 0.045 } = o;
  const [a, b, lo, hi] = [s - wide / 2, s + wide / 2, y - high / 2, y + high / 2];
  // Brightest low down in the middle, where the candle is.
  for (let i = 0; i < 4; i++)
    for (let j = 0; j < 4; j++) {
      const at = (p: number, q: number): P3 => f.at(mix(a, b, p / 4), mix(lo, hi, q / 4), off + 0.006);
      const near = 1 - Math.hypot((i + 0.5) / 4 - 0.5, ((j + 0.5) / 4 - 0.35) * 0.9) * 1.15;
      quad(into, [at(i, j), at(i + 1, j), at(i + 1, j + 1), at(i, j + 1)], f.n, glow ? LIT : DIM, { shade: 0.8, glow: glow * (0.55 + 1.5 * Math.max(0, near)), tone: glow ? 0.75 + 0.5 * near : span(seed + i * 5 + j, 0.7, 1.3) });
    }
  const thick = 0.1;
  const bar = (p: readonly [number, number], q: readonly [number, number], w: number, proud: number, k: number): void => beam(into, f, p, q, w, { proud: off + proud, thick: proud + 0.02, skin, seed: seed + k, steps: 2 });
  bar([a - 0.04, lo - 0.02], [a - 0.04, hi + 0.02], thick, 0.09, 1);
  bar([b + 0.04, lo - 0.02], [b + 0.04, hi + 0.02], thick, 0.09, 2);
  bar([a - 0.11, hi + 0.04], [b + 0.11, hi + 0.04], thick, 0.1, 3);
  bar([a - 0.11, lo - 0.04], [b + 0.11, lo - 0.04], thick, sill ? 0.17 : 0.1, 4);
  for (let i = 1; i <= bars[0]; i++) bar([mix(a, b, i / (bars[0] + 1)), lo], [mix(a, b, i / (bars[0] + 1)), hi], 0.045, 0.05, 5 + i);
  for (let i = 1; i <= bars[1]; i++) bar([a, mix(lo, hi, i / (bars[1] + 1))], [b, mix(lo, hi, i / (bars[1] + 1))], 0.04, 0.045, 9 + i);
  if (!shutters) return;
  for (const m of [-1, 1]) {
    const hinge = m < 0 ? a - 0.1 : b + 0.1;
    for (let i = 0; i < 3; i++) {
      const c = hinge + m * (wide / 6) * (i + 0.5);
      beam(into, f, [c, lo + span(seed + i + m, -0.02, 0.02)], [c, hi + span(seed + i + m + 9, -0.02, 0.02)], wide / 6 - 0.01, { proud: off + 0.07, thick: 0.035, skin: tinted(shutters, span(seed + i * 3 + m, 0.8, 1.2)), seed: seed + i * 7 + m, steps: 3 });
    }
    for (const u of [0.2, 0.8]) beam(into, f, [hinge, mix(lo, hi, u)], [hinge + (m * wide) / 2, mix(lo, hi, u)], 0.07, { proud: off + 0.095, thick: 0.03, skin: tinted(shutters, 0.8), seed: seed + u, steps: 2 });
  }
}

/** Boards side by side, held together by two more across the back of them. */
export function planks(into: Skinned, f: Face, s0: number, s1: number, y0: number, top: (s: number) => number, n: number, skin: Skin, o: { seed?: number; ledges?: readonly number[]; thick?: number; straps?: boolean; studs?: boolean; off?: number; steps?: number } = {}): void {
  const { seed = 1, ledges = [], thick = 0.05, straps = false, studs = false, off = 0, steps = 4 } = o;
  const w = (s1 - s0) / n;
  for (let i = 0; i < n; i++) {
    const c = s0 + w * (i + 0.5);
    beam(into, f, [c, y0 + span(seed + i, 0, 0.03)], [c, top(c) - span(seed + i + 30, 0, 0.02)], w - 0.008, { proud: off + thick / 2 + span(seed + i + 60, -0.006, 0.006), thick, skin: tinted(skin, span(seed + i * 3, 0.78, 1.18), span(seed + i * 5, -0.05, 0.06)), seed: seed + i * 11, steps });
  }
  for (const y of ledges) beam(into, f, [s0 + 0.02, y], [s1 - 0.02, y + 0.01], 0.15, { proud: off + thick / 2 + 0.05, thick: 0.05, skin: tinted(skin, 0.86), seed: seed + y * 9, steps: 4 });
  if (straps)
    for (const y of ledges) {
      const iron = metal('iron', 1.1);
      const d = off + thick / 2 + 0.078;
      pole(into, through([f.at(s0, y, d), f.at(mix(s0, s1, 0.35), y + 0.004, d + 0.004), f.at(mix(s0, s1, 0.72), y, d), f.at(mix(s0, s1, 0.8), y + 0.05, d), f.at(mix(s0, s1, 0.76), y + 0.075, d)]), (u) => 0.021 - 0.011 * u, iron, 0, { sides: 5, steps: 12 });
    }
  if (studs)
    for (const y of ledges)
      for (let i = 0; i < n; i++) {
        const p = f.at(s0 + w * (i + 0.5), y + 0.01, off + thick / 2 + 0.088);
        pole(into, through([p, [p[0] + f.n[0] * 0.012, p[1], p[2] + f.n[2] * 0.012]]), () => 0.02, metal('iron', 1.3), 0, { sides: 6, steps: 1 });
      }
}

// ---------------------------------------------------------------- straw roofs

export interface Roof extends Block {
  /** Turns it round, and puts it somewhere. */
  turn: (p: P3) => P3;
  /** How many loose straws there are on each slope of it. */
  loose?: number;
  /** Which slopes anybody ever sees: 1 is the one towards its own front. */
  slopes?: readonly (1 | -1)[];
}

const REED = straws('stubble', 0.72);
const LOOSE = [straws('stubble', 0.74), straws('stubbleDark', 1.2), straws('raffiaDark', 0.8), straws('stubble', 0.62)] as const;

/** The top of a roof, at so far along it and so far down it: nought is the ridge and one is the eave. */
function skinOfRoof(o: Block, x: number, t: number, side: number): { p: P3; n: P3; down: P3 } {
  const steep = Math.hypot(o.deep, o.ridge - o.eave);
  const [nz, ny] = [(o.ridge - o.eave) / steep, o.deep / steep];
  const thick = (o.thick ?? 0.4) * (0.78 + 0.32 * Math.sin(Math.PI * clamp1((1 - t + 0.16) / 1.1)));
  const u = x / (o.long + (o.out ?? 0.42));
  const y0 = o.ridge - t * (o.ridge - o.eave) + ny * thick;
  const z0 = t * o.deep + nz * thick;
  const n = noise3(x * 0.9 + o.seed, y0 * 0.8, side * z0 * 0.9 + o.seed) * 0.1;
  const drop = o.sag * (1 - u * u) * Math.max(0, (y0 - o.eave) / (o.ridge - o.eave));
  return { p: [x, y0 - drop + n * 0.7, side * (z0 + n)], n: [0, ny, side * nz], down: [0, -nz, side * ny] };
}

/** A roof near enough to pick straws out of. */
export function roof(into: Skinned, o: Roof, plain: boolean): void {
  const { turn, loose = 420, slopes = [1, -1] } = o;
  thatch(into, o, turn, !plain);
  if (plain) return;
  const home = turn([0, 0, 0]);
  const one = (v: P3): P3 => {
    const a = turn(v);
    return [a[0] - home[0], a[1] - home[1], a[2] - home[2]];
  };
  const end = o.long + (o.out ?? 0.42);
  const deep = o.thick ?? 0.4;
  // The ends of it, where every reed has been cut off square and has frayed since.
  for (const gable of [1, -1])
    for (const side of slopes)
      for (let i = 0; i < Math.round(Math.hypot(o.deep, o.ridge - o.eave) * 62); i++) {
        const k = i * 11 + o.seed * 73 + side * 401 + gable * 1009 + 5000;
        const t = span(k, 0.0, 1.12);
        const e = span(k + 1, 0.04, 0.86) ** 0.8;
        const { p, n, down } = skinOfRoof(o, gable * end, t, side);
        const x = gable * (end - deep * 0.5 * Math.max(0, e - 0.4) ** 2 * 2.4 - 0.03);
        const long = span(k + 2, 0.07, 0.17);
        const sink = deep * (1 - e);
        const at = (u: number, sag: number): P3 => turn([x + gable * long * u, p[1] - n[1] * sink + down[1] * long * 0.55 * u - sag, p[2] - n[2] * sink + down[2] * long * 0.55 * u]);
        const out = turn([gable * 0.55, 0.5, side * 0.6]);
        straw(into, [at(0, 0), at(0.6, 0.004), at(1, 0.025)], [out[0] - home[0], out[1] - home[1], out[2] - home[2]], span(k + 4, 0.014, 0.03), LOOSE[k % 4] as Skin, span(k + 5, 0.5, 1.05), { foot: 0.6, end: 0.55 });
      }
  for (const side of slopes) {
    // Hanging off the edge of it, all along.
    const lip = 1.13;
    for (let i = 0; i < Math.round(end * 2 * 24); i++) {
      const k = i * 5 + o.seed * 131 + side * 7 + 20;
      const x = mix(-end, end, hash(k));
      const { p, n, down } = skinOfRoof(o, x, lip - span(k + 1, 0, 0.1), side);
      const long = span(k + 2, 0.22, 0.44);
      const lay = span(k + 3, -0.06, 0.06);
      const at = (u: number, lift: number, sagging: number): P3 => turn([p[0] + lay * u, p[1] + down[1] * long * u + n[1] * lift - sagging, p[2] + down[2] * long * u + n[2] * lift]);
      straw(into, [at(0, 0.02, 0), at(0.55, 0.0, 0.02), at(1, -0.05, 0.08)], one(n), span(k + 4, 0.022, 0.045), LOOSE[k % 4] as Skin, span(k + 5, 0.68, 1.12), { foot: 0.7, end: 0.45 });
    }
    // And lying about on it.
    for (let i = 0; i < loose * 2.4; i++) {
      const k = i * 7 + o.seed * 57 + side * 991 + 1000;
      const x = mix(-end + 0.05, end - 0.05, hash(k));
      const t = span(k + 1, 0.12, 1.0);
      const { p, n, down } = skinOfRoof(o, x, t, side);
      const long = span(k + 2, 0.4, 0.85);
      const lay = noise3(x * 0.8, t * 3, o.seed) * 0.34 + span(k + 3, -0.05, 0.05);
      const at = (u: number, lift: number): P3 => turn([p[0] + lay * long * u, p[1] + down[1] * long * u + n[1] * lift, p[2] + down[2] * long * u + n[2] * lift]);
      straw(into, [at(0, 0.0), at(0.5, 0.03), at(1, 0.01)], one(n), span(k + 4, 0.018, 0.036), LOOSE[(k + 1) % 4] as Skin, span(k + 5, 0.7, 1.12), { foot: 0.72, end: 0.4, flat: true });
    }
  }
  // Along the top another layer, cut in scallops, and pinned down with hazel.
  const scallop = (x: number): number => 0.62 + 0.13 * Math.abs(Math.sin((x * Math.PI) / 0.62));
  const rows: P3[][] = [];
  const tip = end - deep * 0.34;
  const n = Math.max(10, Math.round((tip * 2) / 0.155));
  const steep = Math.hypot(o.deep, o.ridge - o.eave);
  const over = (x: number, metres: number, side: number, lift: number): P3 => {
    const { p, n: m } = skinOfRoof(o, x, metres / steep, side);
    return turn([p[0], p[1] + m[1] * lift, p[2] + m[2] * lift]);
  };
  for (let i = 0; i <= n; i++) {
    const x = mix(-tip, tip, i / n);
    const s = scallop(x);
    rows.push([over(x, s, 1, 0.0), over(x, s - 0.02, 1, 0.055), over(x, 0.3, 1, 0.075), over(x, 0.02, 1, 0.1), over(x, 0.02, -1, 0.1), over(x, 0.3, -1, 0.075), over(x, s - 0.02, -1, 0.055), over(x, s, -1, 0.0)]);
  }
  sheet(into, rows, REED, (p, i) => 0.86 + 0.34 * noise3(p[0] * 2.3, p[1] * 2, p[2] * 2.3 + i), (_p, i, j) => (j === 0 || j === 7 || i === 0 || i === n ? 0.45 : 1));
  const hazel = timber('timber', 0.8);
  for (const side of slopes) {
    for (const m of [0.16, 0.5]) pole(into, (u) => over(mix(-tip + 0.06, tip - 0.06, u), m, side, 0.088), () => 0.014, hazel, 0, { sides: 4, steps: Math.round(end * 3) });
    const each = 0.62;
    for (let x = -tip + 0.08; x < tip - each; x += each) {
      pole(into, (u) => over(x + each * u, mix(0.16, 0.5, u), side, 0.095), () => 0.011, hazel, 0, { sides: 4, steps: 3 });
      pole(into, (u) => over(x + each * u, mix(0.5, 0.16, u), side, 0.1), () => 0.011, hazel, 0, { sides: 4, steps: 3 });
    }
  }
}

/** Stones piled up a chimney's width, with a pot on top. */
export function chimney(into: Skinned, x: number, z: number, from: number, to: number, wide: number, seed: number, plain: boolean): void {
  if (plain) return crate(into, x - wide, x + wide, from, to, z - wide, z + wide);
  const w = wide;
  const four: [number, number, number, number][] = [[-w, w, w, w], [w, w, w, -w], [w, -w, -w, -w], [-w, -w, -w, w]];
  four.forEach(([ax, az, bx, bz], i) => masonry(into, faceOf(x + ax, z + az, x + bx, z + bz), { s0: 0, s1: w * 2, y0: from, y1: to, size: 0.78, seed: seed + i, deep: 0.1, green: 0.1 }));
  coping(into, faceOf(x - w - 0.06, z, x + w + 0.06, z), 0, w * 2 + 0.12, to + 0.04, { wide: w * 2 + 0.16, thick: 0.07, long: 0.5, seed, skin: rock('stone', 0.86) });
  const pot = { ...rock('madder', 0.55), layer: 'clay' as const, rough: 0.8 };
  pole(into, through([[x, to + 0.08, z], [x + 0.01, to + 0.24, z], [x, to + 0.42, z + 0.01]]), (u) => 0.15 - 0.05 * u + (u > 0.85 ? 0.03 : 0), pot, 0, { sides: 10, steps: 5, seed });
}
