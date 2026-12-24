// Whatever is left lying about: the well, the washing, barrels and nets along the quay, and what each of the
// people awake on the road has to sit on and see by. All of it is made with its foot at the origin.

import { hash, noise3 } from '../render/noise.ts';
import { WATER } from '../sim/lie.ts';
import { BRIDGE, humpAt } from '../sim/valley.ts';
import type { Skinned } from './mesh.ts';
import { sheet } from './house.ts';
import { DARK, GREY, OAK, UP, casement, coping, crate, faceOf, masonry, planks, quad, roof, span, tinted, type Face } from './mason.ts';
import type { P3, Skin } from './shape.ts';
import { glass, metal, rock, straws, timber, wool } from './skins.ts';
import { loop, straw } from './straw.ts';
import { board, cobble, coin, cord, pole, through, thrown } from './sweep.ts';
import { letters } from './sign.ts';

type Thin = (into: Skinned, plain: boolean) => void;
const IRON = metal('iron', 1.15);
const ROPE = straws('oatDark', 0.62);
const TAU = Math.PI * 2;
const flat = (c: Skin): Skin => ({ ...c, layer: 'brush', scale: 1.3 });
const mix = (a: number, b: number, t: number): number => a + (b - a) * t;

/** Anything made there, put down here. */
export function put(into: Skinned, make: Thin, plain: boolean, at: P3, yaw = 0, size = 1, tilt = 0): void {
  const from = into.position.length;
  make(into, plain);
  const [s, c, st, ct] = [Math.sin(yaw), Math.cos(yaw), Math.sin(tilt), Math.cos(tilt)];
  const turn = (x: number, y: number, z: number): P3 => {
    [y, z] = [y * ct - z * st, y * st + z * ct];
    return [x * c + z * s, y, -x * s + z * c];
  };
  for (let i = from; i < into.position.length; i += 3) {
    const p = turn(into.position[i]! * size, into.position[i + 1]! * size, into.position[i + 2]! * size);
    const n = turn(into.normal[i]!, into.normal[i + 1]!, into.normal[i + 2]!);
    for (let k = 0; k < 3; k++) [into.position[i + k], into.normal[i + k]] = [p[k]! + at[k]!, n[k]!];
  }
}

/** A wheel, on an axle that runs across. */
function wheel(into: Skinned, c: P3, r: number, skin: Skin, seed: number, plain: boolean): void {
  const at = (a: number, q: number, out = 0): P3 => [c[0] + out, c[1] + Math.cos(a) * q, c[2] + Math.sin(a) * q];
  pole(into, (u) => at(u * TAU, r - 0.034), () => 0.036, skin, 0, { sides: plain ? 4 : 7, steps: plain ? 10 : 24, seed, plain });
  if (plain) return;
  pole(into, (u) => at(u * TAU, r - 0.004), () => 0.013, IRON, 0, { sides: 4, steps: 24 });
  for (let i = 0; i < 8; i++) {
    const a = (i / 8) * TAU + seed;
    pole(into, (u) => at(a, mix(0.03, r - 0.05, u)), (u) => 0.02 - 0.006 * u, tinted(skin, span(seed + i, 0.8, 1.15)), 0, { sides: 5, steps: 2, seed: i });
  }
  pole(into, (u) => at(0, 0, mix(-0.075, 0.075, u)), (u) => 0.04 + 0.03 * Math.sin(u * Math.PI), tinted(skin, 0.8), 0, { sides: 8, steps: 4 });
}

/** Staves and two hoops, open at the top. */
export function tub(into: Skinned, r: number, high: number, skin: Skin, full: Skin | null, plain: boolean, seed = 1): void {
  const wide = (u: number): number => r * (0.8 + 0.2 * u);
  pole(into, (u) => [0, high * u, 0], wide, skin, 0, { sides: plain ? 6 : 12, steps: plain ? 1 : 4, plain, seed });
  if (plain) return;
  for (const u of [0.2, 0.78]) loop(into, (a) => [Math.cos(a) * wide(u) * 1.015, high * u, Math.sin(a) * wide(u) * 1.015], r * 0.05, false, 14);
  coin(into, [0, high * 0.985, 0], UP, r * 0.93, full ?? rock('earthDark', 0.35), 0, 12);
}

// ---------------------------------------------------------------- in the square

export const well: Thin = (into, plain) => {
  const n = 13;
  const r = 0.61;
  for (let c = 0; c < 4; c++)
    for (let i = 0; i < n; i++) {
      const a = ((i + (c % 2) * 0.5) / n) * TAU;
      const k = c * 20 + i;
      cobble(into, [Math.sin(a) * r, -0.05 + c * 0.235 + 0.1, Math.cos(a) * r], [0.185, 0.145, 0.125], tinted(rock('stone', 0.92), span(k, 0.68, 1.18), span(k + 9, -0.06, 0.08)), { turn: [0, a, span(k, -0.07, 0.07)], seed: k, plain, sides: c === 3 ? ['front', 'back', 'top'] : ['front'], moss: (p, m) => 0.1 + noise3(p[0] * 3, p[1] * 3, p[2] * 3) * 1.4 + m[1] * 0.4 - p[1] * 0.5 });
    }
  for (let i = 0; i < 10; i++) {
    const a = (i / 10) * TAU + 0.2;
    cobble(into, [Math.sin(a) * 0.605, 0.91, Math.cos(a) * 0.605], [0.215, 0.055, 0.165], tinted(rock('stonePale', 0.8), span(i + 90, 0.8, 1.12)), { turn: [0, a, 0], seed: i + 70, plain, fine: !plain });
  }
  if (!plain) {
    for (let i = 0; i < 16; i++) {
      const [a, b] = [(i / 16) * TAU, ((i + 1) / 16) * TAU];
      const at = (t: number, y: number, q: number): P3 => [Math.sin(t) * q, y, Math.cos(t) * q];
      quad(into, [at(a, -0.1, 0.69), at(b, -0.1, 0.69), at(b, 0.88, 0.69), at(a, 0.88, 0.69)], [Math.sin((a + b) / 2), 0, Math.cos((a + b) / 2)], rock('stoneDark', 0.92), { shade: 0.6 });
      quad(into, [at(b, 0.3, 0.52), at(a, 0.3, 0.52), at(a, 0.88, 0.52), at(b, 0.88, 0.52)], [-Math.sin((a + b) / 2), 0, -Math.cos((a + b) / 2)], rock('stoneDark', 0.7), { shade: 0.35 });
    }
    coin(into, [0, 0.42, 0], UP, 0.54, glass('indigoDeep', 1.1), 0, 20);
  }
  const oak = tinted(OAK, 0.95);
  for (const m of [-1, 1]) pole(into, through([[m * 0.63, 0.6, 0], [m * 0.645, 1.3, 0.01], [m * 0.64, 2.12, 0]]), () => 0.06, oak, 0, { sides: plain ? 4 : 7, steps: plain ? 1 : 5, plain, seed: m });
  // Shingles, some of which are still there.
  for (const m of [-1, 1])
    for (let k = 0; k < 3; k++) {
      const [z, y] = [m * (0.1 + k * 0.21), 2.42 - k * 0.165];
      for (let i = 0; i < 6; i++) {
        const x = -0.72 + i * 0.29;
        if (!plain && hash(i * 7 + k * 3 + m) < 0.07) continue;
        board(into, [x, y + 0.012 * (i % 2), z - m * 0.13], [x + span(i + k * 9, -0.015, 0.015), y - 0.2, z + m * 0.13], [1, 0, 0], 0.27, 0.028, tinted(GREY, span(i * 3 + k * 5 + m, 0.62, 1.15)), { steps: 1, plain, seed: i + k * 7 });
      }
    }
  pole(into, (u) => [mix(-0.92, 0.92, u), 2.47, 0], () => 0.045, oak, 0, { sides: 6, steps: 4, seed: 8, plain });
  if (plain) return;
  // Round goes the handle, and down goes the bucket.
  pole(into, (u) => [mix(-0.7, 0.72, u), 1.52, 0], () => 0.05, tinted(OAK, 1.15), 0, { sides: 8, steps: 4, seed: 5 });
  pole(into, through([[0.72, 1.52, 0], [0.83, 1.52, 0], [0.86, 1.4, 0.08], [0.87, 1.3, 0.14], [1.0, 1.29, 0.14]]), () => 0.018, IRON, 0, { sides: 6, steps: 12 });
  for (let i = 0; i < 6; i++) loop(into, (a) => [-0.12 + i * 0.035 + a * 0.005, 1.52 + Math.cos(a) * 0.062, Math.sin(a) * 0.062], 0.015, false, 10);
  cord(into, through([[0.08, 1.48, 0.05], [0.08, 1.3, 0.05], [0.08, 1.2, 0.04]]), 0.014, ROPE, 0, { turns: 8, steps: 10 });
  put(into, (i, p) => tub(i, 0.135, 0.24, tinted(OAK, 1.1), glass('indigoDeep', 1.5), p), false, [0.08, 0.92, 0.05], 0.4);
  pole(into, through([[-0.045, 1.14, 0.05], [0.0, 1.21, 0.05], [0.08, 1.235, 0.05], [0.16, 1.21, 0.05], [0.205, 1.14, 0.05]]), () => 0.009, IRON, 0, { sides: 5, steps: 8 });
};

/** Round and round, in the middle of everything, saying the same thing on both sides. */
export const signpost: Thin = (into, plain) => {
  pole(into, through([[0, -0.5, 0], [0.02, 0.8, 0], [-0.02, 2.0, 0.01], [0.0, 2.72, 0]]), (u) => 0.082 - 0.022 * u, tinted(GREY, 0.9), 0, { sides: plain ? 5 : 9, steps: plain ? 2 : 9, plain, seed: 4 });
  const arm = (y: number, yaw: number, text: string, tone: number, slope: number, long: number): void => {
    const [s, c] = [Math.sin(yaw), Math.cos(yaw)];
    const at = (d: number, up: number, off = 0): P3 => [s * d + c * off, y + up + d * slope, c * d - s * off];
    board(into, at(-0.12, 0), at(long, 0), UP, 0.2, 0.036, tinted(GREY, tone), { steps: plain ? 1 : 5, plain, seed: y * 7 });
    // Sharpened, so that nobody can say they weren't told which way.
    board(into, at(long - 0.02, 0), at(long + 0.11, 0), UP, 0.11, 0.034, tinted(GREY, tone * 0.95), { steps: 1, plain, seed: y * 5 });
    if (plain) return;
    const f = (m: 1 | -1): Face => ({ at: (q, up, d = 0) => at(m > 0 ? q : long - q, up, -m * (0.031 + d)), n: [-c * m, 0, s * m], along: [s * m, 0, c * m], long, yaw: 0 });
    for (const m of [1, -1] as const) letters(into, f(m), text, long / 2, -0.055, 0.105, 0.004, flat(rock('linen', 1.05)), 0.0085);
  };
  arm(2.44, -0.35, 'Low Carding', 1.0, 0.02, 0.92);
  arm(2.18, 0.42, 'Tenter', 0.82, -0.05, 0.66);
  arm(1.91, 2.35, 'Fullerfall', 0.62, 0.09, 0.8);
  if (!plain) for (let i = 0; i < 7; i++) cobble(into, [Math.cos(i * 0.9) * 0.16, 0.02, Math.sin(i * 0.9) * 0.16], [0.09, 0.07, 0.08], tinted(rock('stone', 0.8), span(i, 0.7, 1.1)), { turn: [0, i, 0.2], seed: i });
};

/** What a line of washing hangs from, at the end that isn't a house. */
export const linePost: Thin = (into, plain) => {
  pole(into, through([[0, -0.1, 0], [0.015, 1.1, 0], [0, 2.26, 0]]), (u) => 0.055 - 0.014 * u, tinted(GREY, 0.95), 0, { sides: plain ? 4 : 7, steps: plain ? 1 : 6, plain, seed: 2 });
  pole(into, (u) => [0, 2.0, mix(-0.2, 0.2, u)], () => 0.024, tinted(GREY, 0.8), 0, { sides: 5, steps: 2, plain });
};

/** So long is the line, from the hook on the house to the post. */
export const LINE_LONG = 4.32;
const LINE_SAG = 0.1;

/** A family's washing, from one end of the line to the other. Nought is the line itself. */
export const washing: Thin = (into, plain) => {
  const rope = (x: number): number => -LINE_SAG * 4 * (x / LINE_LONG) * (1 - x / LINE_LONG);
  if (!plain) cord(into, (u) => [u * LINE_LONG, rope(u * LINE_LONG) + 0.012, 0], 0.011, ROPE, 0, { turns: 60, steps: 60 });
  /** Some cloth: how far across it goes and how far down, and where the sides of it are by then. */
  const cloth = (x: number, long: number, side: (v: number) => readonly [number, number], skin: Skin, seed: number, drop = 0): void => {
    const [cols, rows] = plain ? [2, 2] : [7, 8];
    const at = (i: number, j: number, m: number): P3 => {
      const v = j / rows;
      const [a, b] = side(v);
      const q = x + mix(a, b, i / cols);
      // It hangs in folds, which are deepest between the pegs and lower down.
      const fold = Math.sin((q - x) * 17 + seed) * 0.026 * (0.35 + v) + Math.sin((q - x) * 7 + seed * 2) * 0.03 * v;
      return [q, rope(q) - drop - v * long - 0.012 * Math.abs(Math.sin((q - x) * 9)) * (1 - v), fold + m * 0.006];
    };
    for (const m of [1, -1]) {
      const all = Array.from({ length: rows + 1 }, (_, j) => Array.from({ length: cols + 1 }, (_, i) => at(m > 0 ? i : cols - i, j, m)));
      sheet(into, all, skin, (p) => 0.86 + 0.22 * noise3(p[0] * 9 + seed, p[1] * 4, seed), (p) => 0.62 + 0.38 * Math.min(1, 0.6 + Math.abs(p[2]) * 12));
    }
  };
  const linen: Skin = { ...wool('linen', 1.05), layer: 'weave', scale: 6, fuzz: 0.35 };
  cloth(0.22, 1.02, () => [0, 1.12], linen, 1);
  // Somebody's shirt, up by its tail, giving in.
  cloth(1.5, 0.62, (v) => [0.03 - 0.03 * v, 0.5 + 0.03 * v], tinted(linen, 0.94, 0.02), 2);
  cloth(1.36, 0.5, (v) => [0.12 - 0.05 * v, 0.27 - 0.05 * v], tinted(linen, 0.9, 0.02), 3, 0.56);
  cloth(1.74, 0.5, (v) => [0.12 + 0.05 * v, 0.26 + 0.05 * v], tinted(linen, 0.92, 0.02), 4, 0.56);
  // Whoever these belong to, everybody knows.
  cloth(2.18, 0.34, () => [0, 0.66], { ...wool('oat', 0.98), scale: 6 }, 5);
  cloth(2.18, 0.46, (v) => [0.02 + 0.03 * v, 0.29 - 0.02 * v], { ...wool('oat', 0.94), scale: 6 }, 6, 0.33);
  cloth(2.18, 0.46, (v) => [0.37 + 0.02 * v, 0.64 - 0.03 * v], { ...wool('oat', 0.95), scale: 6 }, 7, 0.33);
  // One child's.
  cloth(3.0, 0.44, (v) => [0.05 - 0.05 * v, 0.33 + 0.05 * v], { ...wool('slate', 0.95), scale: 6 }, 8);
  // And a pair of stockings, for best.
  for (const k of [0, 1]) cloth(3.52 + k * 0.21, 0.56, (v) => [0, v < 0.82 ? 0.125 - 0.03 * v : 0.19], { ...wool('rust', 1.05), scale: 7 }, 9 + k);
  if (plain) return;
  for (const x of [0.28, 0.78, 1.28, 1.55, 1.98, 2.22, 2.52, 2.8, 3.07, 3.32, 3.55, 3.76]) board(into, [x, rope(x) + 0.035, 0], [x, rope(x) - 0.045, 0], [1, 0, 0], 0.02, 0.026, tinted(GREY, 1.25), { steps: 1, seed: x });
};

/** Two wheels, two legs and a pair of handles. The straw in it is not part of it. */
export const handcart: Thin = (into, plain) => {
  const wood = tinted(OAK, 1.02);
  for (let i = 0; i < 5; i++) board(into, [-0.38 + i * 0.19, 0.56, -0.82], [-0.38 + i * 0.19, 0.57, 0.82], [1, 0, 0], 0.182, 0.036, tinted(wood, span(i, 0.78, 1.15)), { steps: plain ? 1 : 3, plain, seed: i });
  for (const m of [-1, 1]) {
    pole(into, through([[m * 0.4, 0.5, -1.02], [m * 0.42, 0.52, 0.0], [m * 0.4, 0.62, 0.95], [m * 0.33, 0.74, 1.5]]), (u) => 0.034 - 0.008 * u, wood, 0, { sides: plain ? 4 : 7, steps: plain ? 3 : 10, plain, seed: m });
    for (const y of [0.72, 0.9]) board(into, [m * 0.49, y, -0.84], [m * 0.5, y + 0.01, 0.84], [m * -0.12, 1, 0], 0.13, 0.026, tinted(wood, span(y * 9 + m, 0.75, 1.1)), { steps: plain ? 1 : 3, plain, seed: y + m });
    for (const z of [-0.8, 0, 0.8]) board(into, [m * 0.52, 0.52, z], [m * 0.545, 1.0, z], [0, 0, 1], 0.05, 0.032, tinted(wood, 0.8), { steps: 1, plain, seed: z + m });
    wheel(into, [m * 0.6, 0.42, -0.14], 0.42, tinted(OAK, 0.88), 3 + m, plain);
    pole(into, (u) => [m * 0.37, mix(0.54, 0.0, u), 0.78], () => 0.026, wood, 0, { sides: 5, steps: 2, plain });
  }
  pole(into, (u) => [mix(-0.66, 0.66, u), 0.42, -0.14], () => 0.03, IRON, 0, { sides: 6, steps: 2, plain });
};

/** Something to tie a boat to, with a rope still round it. */
export const mooring: Thin = (into, plain) => {
  pole(into, through([[0, -0.4, 0], [0.015, 0.3, 0.01], [0, 0.72, 0]]), (u) => 0.115 - 0.012 * u, tinted(DARK, 1.2), 0, { sides: plain ? 5 : 10, steps: plain ? 1 : 6, plain, seed: 6 });
  if (plain) return;
  coin(into, [0, 0.72, 0], UP, 0.104, tinted(GREY, 0.7), 0, 10);
  for (let i = 0; i < 4; i++) cord(into, (u) => [Math.cos(u * TAU) * (0.128 + 0.003 * i), 0.32 + i * 0.043 + 0.02 * Math.sin(u * TAU + i), Math.sin(u * TAU) * (0.128 + 0.003 * i)], 0.02, ROPE, 0, { turns: 10, steps: 22 });
  // What is left of it is on the ground, going round.
  cord(into, (u) => { const a = u * TAU * 3.4; const r = 0.42 - 0.075 * (u * 3.4); return [0.34 + Math.cos(a) * r, 0.02 + 0.012 * Math.sin(a * 2), 0.18 + Math.sin(a) * r]; }, 0.019, ROPE, 0, { turns: 60, steps: 90 });
};

/** A net over the rail of the dock, where it has been drying since the last time it was wanted. */
export const netOnRail: Thin = (into, plain) =>
  net(into, (u, v) => {
    const x = (u - 0.5) * 2.1;
    const y = 0.93 - 0.05 * Math.sin(u * 9) - v * (0.86 + 0.1 * Math.sin(u * 5 + 1));
    const foot = Math.max(0, v - 0.86) * 2.2;
    return [x + 0.03 * Math.sin(v * 9 + u * 4), Math.max(0.03, y), 0.07 + 0.05 * Math.sin(u * 21) * v + 0.04 * Math.sin(u * 8 + v * 3) + foot];
  }, plain);

/** Wicker, with the river's idea of breakfast in it. */
export const creel: Thin = (into, plain) => {
  const reed = straws('raffiaDark', 0.66);
  const wide = (u: number): number => 0.24 + 0.05 * Math.sin(u * 2.6);
  if (plain) return pole(into, (u) => [0, 0.32 * u, 0], wide, reed, 0, { sides: 6, steps: 1, plain });
  for (let i = 0; i < 9; i++) cord(into, (u) => [Math.cos(u * TAU) * wide(i / 8), 0.02 + i * 0.036, Math.sin(u * TAU) * wide(i / 8)], 0.024, tinted(reed, span(i, 0.8, 1.2)), 0, { turns: 18, steps: 36, strands: 2, sides: 3 });
  coin(into, [0, 0.17, 0], UP, 0.25, rock('earthDark', 0.5), 0, 12);
  for (let i = 0; i < 9; i++) {
    const a = i * 2.4;
    const r = 0.13 * Math.sqrt(i / 9);
    const c: P3 = [Math.cos(a) * r, 0.24 + 0.016 * i, Math.sin(a) * r];
    const w = i * 1.3;
    const side: Skin = { ...metal('stonePale', span(i, 0.75, 1.1)), layer: 'brush', scale: 3 };
    pole(into, (u) => [c[0] + Math.cos(w) * (u - 0.5) * 0.34, c[1] + 0.05 * Math.sin(u * 3), c[2] + Math.sin(w) * (u - 0.5) * 0.34], (u) => 0.036 * Math.sin(Math.PI * Math.min(1, u * 1.12 + 0.06)) ** 0.7 + (u > 0.93 ? 0.02 : 0.002), side, 0, { sides: 6, steps: 8, seed: i });
  }
};

/** A net, over anything there is to put it over, with its corks along the edge. `at` is where it would lie flat. */
export function net(into: Skinned, at: (u: number, v: number) => P3, plain: boolean): void {
  if (plain) return sheet(into, Array.from({ length: 4 }, (_, j) => Array.from({ length: 4 }, (_, i) => at(i / 3, j / 3))), TWINE);
  // Every string of it goes across on the slant and there is another going the other way.
  const [wide, slant] = [18, 0.45];
  for (const m of [1, -1])
    for (let i = m > 0 ? -Math.floor(wide * slant) : 0; i <= (m > 0 ? wide : wide * (1 + slant)); i++) {
      const u = (v: number): number => i / wide + m * slant * v;
      // Only as far as there is any net.
      const [p, q] = [-i / wide / (m * slant), (1 - i / wide) / (m * slant)];
      const [from, to] = [Math.max(0, Math.min(p, q)), Math.min(1, Math.max(p, q))];
      if (to - from < 0.03) continue;
      pole(into, (t) => at(Math.min(1, Math.max(0, u(from + (to - from) * t))), from + (to - from) * t), () => 0.0058, tinted(TWINE, span(i + m * 40, 0.75, 1.2)), 0, { sides: 3, steps: Math.max(2, Math.round((to - from) * 12)), seed: i });
    }
  cord(into, (t) => at(t, 1), 0.011, tinted(TWINE, 0.8), 0, { turns: 22, steps: 40, sides: 4 });
  cord(into, (t) => at(t, 0), 0.011, tinted(TWINE, 0.8), 0, { turns: 22, steps: 40, sides: 4 });
  for (let i = 0; i < 9; i++) {
    const p = at((i + 0.5) / 9, 1);
    thrown(into, [[0, -0.036], [0.03, -0.03], [0.036, 0], [0.03, 0.03], [0, 0.036]], tinted({ ...rock('raffiaDark', 0.95), rough: 0.95 }, span(i, 0.75, 1.2)), { sides: 9, fine: 1, seed: i, turn: ([x, y, z]) => [p[0] + y, p[1] + x - 0.004, p[2] + z] });
  }
}
const TWINE: Skin = { ...wool('raffiaDark', 0.82), layer: 'straw', scale: 5, rough: 0.98, fuzz: 0.4 };

/** A rowing boat with its face in the mud. Long ways is `z`. */
export const keelUp = (long: number, half: number, high: number, skin: Skin, band: Skin): Thin => (into, plain) => {
  const n = plain ? 6 : 14;
  const rows = 5;
  const wide = (t: number): number => half * Math.max(0.03, 1 - Math.abs(t) ** 2.3) ** 0.62;
  const at = (j: number, u: number, m: number): P3 => {
    const t = -1 + (2 * j) / n;
    const a = u * Math.PI * 0.5;
    const top = high * (1 - 0.22 * t * t);
    return [m * wide(t) * Math.sin(a) ** 0.75, top * Math.cos(a) ** 0.8 + 0.02, t * long * (1 - 0.06 * Math.cos(a))];
  };
  for (const m of [-1, 1])
    for (let k = 0; k < rows; k++)
      for (let j = 0; j < n; j++) {
        // Each strake is lapped over the next one, whichever way up she is.
        const lap = 1 + 0.03 * (k % 2 ? 1 : 0.4);
        const c = [at(j, k / rows, m), at(j + 1, k / rows, m), at(j + 1, (k + 1) / rows, m), at(j, (k + 1) / rows, m)].map(([x, y, z]) => [x * lap, y, z] as P3) as [P3, P3, P3, P3];
        const mid = (k + 0.5) / rows;
        quad(into, m < 0 ? (c.reverse() as [P3, P3, P3, P3]) : c, [m * Math.sin(mid * 1.57), Math.cos(mid * 1.57) + 0.1, 0], { ...(k === rows - 1 ? band : skin), way: [0, 0, 1] }, { tone: span(k * 5 + m * 3, 0.76, 1.16), shade: 0.95 - 0.25 * mid });
      }
  if (plain) return;
  board(into, [0, high * 0.8, -long * 0.96], [0, high * 0.8, long * 0.96], UP, 0.05, 0.07, tinted(OAK, 0.9), { steps: 8, seed: 3 });
  pole(into, (u) => { const t = -1 + 2 * u; return [0, high * (1 - 0.22 * t * t) + 0.03, t * long * 0.93]; }, () => 0.032, tinted(OAK, 0.9), 0, { sides: 5, steps: 14 });
};

/** Somebody has been meaning to finish this since the spring. */
export const trestleBoat: Thin = (into, plain) => {
  put(into, keelUp(1.55, 0.6, 0.42, timber('rust', 0.8), timber('linen', 0.7)), plain, [0, 0.6, 0]);
  for (const z of [-0.8, 0.8]) {
    for (const m of [-1, 1]) for (const k of [-1, 1]) pole(into, (u) => [m * mix(0.42, 0.6, u), mix(0.6, 0, u), z + k * mix(0.02, 0.2, u)], () => 0.03, tinted(GREY, span(z + m + k, 0.7, 1)), 0, { sides: plain ? 4 : 6, steps: 2, plain });
    board(into, [-0.62, 0.62, z], [0.62, 0.62, z], UP, 0.1, 0.07, tinted(GREY, 0.85), { steps: 2, plain, seed: z });
  }
  if (plain) return;
  put(into, (i, p) => tub(i, 0.13, 0.2, tinted(OAK, 0.8), rock('black', 0.9), p), false, [0.75, 0, 0.35], 1);
  pole(into, through([[0.76, 0.12, 0.34], [0.74, 0.3, 0.3], [0.7, 0.42, 0.24]]), () => 0.013, tinted(GREY, 1.1), 0, { sides: 5, steps: 4 });
};

// ---------------------------------------------------------------- along the road

/** A light in a cage, hanging from whatever is above it. Nought is where the flame is. */
export const cage: Thin = (into, plain) => {
  if (plain) return;
  pole(into, (u) => [0, mix(-0.15, -0.12, u), 0], (u) => 0.1 - 0.012 * u, IRON, 0, { sides: 8, steps: 1 });
  pole(into, (u) => [0, mix(0.13, 0.22, u), 0], (u) => 0.115 * (1 - u) + 0.022, IRON, 0, { sides: 8, steps: 3 });
  for (let i = 0; i < 4; i++) {
    const a = (i / 4) * TAU + 0.785;
    pole(into, (u) => [Math.cos(a) * 0.085, mix(-0.13, 0.14, u), Math.sin(a) * 0.085], () => 0.009, IRON, 0, { sides: 4, steps: 1 });
  }
  loop(into, (a) => [Math.cos(a) * 0.04, 0.26 + Math.sin(a) * 0.04, 0], 0.008, false, 10);
  pole(into, (u) => [0, mix(-0.12, -0.05, u), 0], () => 0.028, { ...wool('linen'), layer: 'clay', fuzz: 0.1 }, 0, { sides: 7, steps: 1 });
};

/** A bent stick with a hook on it, as high as whatever is to hang there. */
export const lampPost = (high: number): Thin => (into, plain) => {
  const top = high + 0.62;
  pole(into, through([[-0.3, -0.4, 0], [-0.32, high * 0.5, 0.02], [-0.27, top - 0.16, 0], [-0.13, top, 0], [0.02, top - 0.06, 0]]), (u) => 0.046 - 0.024 * u, tinted(GREY, 0.82), 0, { sides: plain ? 4 : 7, steps: plain ? 4 : 14, plain, seed: 11 });
  if (plain) return;
  pole(into, through([[0.0, top - 0.05, 0], [0.012, top - 0.16, 0], [0, high + 0.28, 0]]), () => 0.008, IRON, 0, { sides: 4, steps: 4 });
  put(into, cage, plain, [0, high, 0], 0.3);
  for (let i = 0; i < 5; i++) cobble(into, [-0.3 + Math.cos(i * 1.3) * 0.13, 0.0, Math.sin(i * 1.3) * 0.13], [0.09, 0.075, 0.08], tinted(rock('stone', 0.75), span(i, 0.7, 1.1)), { turn: [0, i, 0.2], seed: i });
};

/** An iron arm out of the wall, and a light on the end of it, for anybody who is late. Nought is where it goes into the stone, at the height of the flame. */
export const GATE_LAMP = 0.46;
export const gateLamp: Thin = (into, plain) => {
  if (plain) return;
  const out = GATE_LAMP;
  pole(into, through([[0, 0.5, -0.06], [0, 0.52, out * 0.5], [0, 0.55, out], [0, 0.5, out + 0.07]]), (u) => 0.019 - 0.006 * u, IRON, 0, { sides: 6, steps: 9 });
  pole(into, through([[0, 0.12, -0.04], [0, 0.2, 0.12], [0, 0.37, 0.2], [0, 0.52, 0.33]]), () => 0.012, IRON, 0, { sides: 5, steps: 8 });
  crate(into, -0.05, 0.05, 0.04, 0.6, -0.05, 0.022, IRON, 0.9);
  for (let i = 0; i < 4; i++) {
    const y = 0.525 - i * 0.066;
    const turn = (i % 2) * (Math.PI / 2);
    loop(into, (a) => [Math.cos(turn) * Math.cos(a) * 0.017, y + Math.sin(a) * 0.04, out + Math.sin(turn) * Math.cos(a) * 0.017], 0.006, false, 8);
  }
  put(into, cage, plain, [0, 0, out], 0.4);
};

/** What is left of a tree, with rings in the top. `high` is where the lantern goes. */
export const stump = (high: number, r: number, lit: boolean): Thin => (into, plain) => {
  const bark = timber('bark', 0.95);
  pole(into, through([[0, -0.2, 0], [0.01, high * 0.5, 0], [0, high, 0]]), (u) => r * (1.32 - 0.34 * Math.sqrt(u)), bark, 0, { sides: plain ? 6 : 12, steps: plain ? 1 : 6, plain, seed: 3 });
  if (plain) return;
  coin(into, [0, high, 0], UP, r * 0.98, timber('raffia', 0.55), 0, 14);
  for (const k of [0.3, 0.55, 0.78]) loop(into, (a) => [Math.cos(a) * r * k, high + 0.004, Math.sin(a) * r * k], 0.004, false, 14);
  if (lit) put(into, cage, plain, [0, high + 0.15, 0], 0.5);
};

/** A stone with jars on it: a candle end in each, and whatever came to look. */
export const jars: Thin = (into, plain) => {
  cobble(into, [0, 0.03, 0], [0.46, 0.13, 0.3], tinted(rock('stone', 0.86), 1), { plain, fine: !plain, seed: 12, moss: (p, n) => noise3(p[0] * 4, 3, p[2] * 4) * 1.5 + n[1] * 0.2 });
  if (plain) return;
  JARS.forEach(([x, z, s], i) => {
    const clay: Skin = { ...glass('sage', 0.62), rough: 0.2 };
    pole(into, (u) => [x, 0.14 + u * 0.2 * s, z], (u) => 0.05 * s * (u < 0.7 ? 1 : u < 0.86 ? 0.9 : 1.1), clay, 0, { sides: 9, steps: 7, seed: i });
    loop(into, (a) => [x + Math.cos(a) * 0.055 * s, 0.14 + 0.165 * s, z + Math.sin(a) * 0.055 * s], 0.007, false, 10);
  });
};
/** Where each of the jars is, and how big. */
export const JARS = [[0, 0, 1.1], [-0.2, 0.08, 0.86], [0.21, 0.06, 0.95], [0.08, -0.15, 0.8], [-0.14, -0.13, 1]] as const;

/** Nine stones, and a fire that has been kept small so nobody will ask whose it is. */
export const hearthRing: Thin = (into, plain) => {
  for (let i = 0; i < 9; i++) {
    const a = (i / 9) * TAU;
    cobble(into, [Math.cos(a) * 0.4, 0.05, Math.sin(a) * 0.4], [0.13, 0.1, 0.11], tinted(rock('stoneDark', 0.9), span(i, 0.6, 1.2)), { turn: [0, -a, span(i, -0.2, 0.2)], seed: i, plain });
  }
  const char = timber('black', 1.2);
  if (!plain) for (let i = 0; i < 6; i++) {
    const a = i * 1.07 + 0.3;
    pole(into, through([[Math.cos(a) * 0.36, 0.03, Math.sin(a) * 0.36], [Math.cos(a) * 0.17, 0.16, Math.sin(a) * 0.17], [Math.cos(a) * -0.03, 0.31, Math.sin(a) * -0.03]]), (u) => 0.042 - 0.012 * u, i % 2 ? char : timber('bark', 0.7), 0, { sides: 6, steps: 4, seed: i });
  }
};

/** Something round to sit on, that was a barrel. */
export const keg: Thin = (into, plain) => {
  const oak = timber('timber', 0.78);
  const wide = (u: number): number => 0.17 + 0.035 * Math.sin(u * Math.PI);
  pole(into, (u) => [0, 0.42 * u, 0], wide, oak, 0, { sides: plain ? 6 : 12, steps: plain ? 2 : 7, plain, seed: 7 });
  if (plain) return;
  coin(into, [0, 0.42, 0], UP, 0.168, tinted(oak, 1.15), 0, 12);
  for (const u of [0.12, 0.32, 0.68, 0.88]) loop(into, (a) => [Math.cos(a) * wide(u) * 1.02, 0.42 * u, Math.sin(a) * wide(u) * 1.02], 0.011, false, 14);
};

/** Everything anybody on the road could want, and a roof over it that has been a sail. The lantern hangs off the front. */
export const pedlarCart: Thin = (into, plain) => {
  const wood = timber('slate', 0.7);
  crate(into, -0.5, 0.5, 0.56, 0.98, -0.78, 0.78, tinted(OAK, 0.8), 0.6);
  for (const m of [-1, 1]) {
    for (let k = 0; k < 3; k++) board(into, [m * 0.52, 0.62 + k * 0.14, -0.82], [m * 0.52, 0.625 + k * 0.14, 0.82], UP, 0.132, 0.026, tinted(wood, span(k + m * 3, 0.75, 1.2)), { steps: plain ? 1 : 3, plain, seed: k + m });
    for (const z of [-0.8, 0.8]) board(into, [m * 0.52, 0.5, z], [m * 0.52, 1.1, z], [0, 0, 1], 0.07, 0.05, timber('goldDeep', 0.8), { steps: 1, plain, seed: z });
    wheel(into, [m * 0.6, 0.4, 0.1], 0.4, timber('rust', 0.85), 5 + m, plain);
    pole(into, through([[m * 0.4, 0.56, -0.8], [m * 0.4, 0.42, -1.2], [m * 0.36, 0.1, -1.6]]), () => 0.03, OAK, 0, { sides: plain ? 4 : 6, steps: 5, plain });
  }
  for (let k = 0; k < 3; k++) for (const m of [-1, 1]) board(into, [-0.52, 0.62 + k * 0.14, m * 0.82], [0.52, 0.62 + k * 0.14, m * 0.82], UP, 0.132, 0.026, tinted(wood, span(k + m * 7, 0.75, 1.2)), { steps: 1, plain, seed: k + m });
  // The tilt: three hoops, and cloth over them, in stripes.
  const [n, m] = plain ? [4, 1] : [12, 10];
  const at = (i: number, j: number, off: number): P3 => {
    const a = Math.PI * (i / n);
    const z = mix(-0.86, 0.86, j / m);
    const sag = 0.035 * Math.abs(Math.sin((j / m) * Math.PI * 2)) * Math.sin(a);
    return [Math.cos(a) * (0.55 - off), 1.02 + Math.sin(a) * (0.56 - off - sag), z];
  };
  for (const inner of [false, true]) {
    const rows = Array.from({ length: m + 1 }, (_, j) => Array.from({ length: n + 1 }, (_, i) => at(inner ? i : n - i, j, inner ? 0.012 : 0)));
    if (plain && inner) continue;
    for (let j = 0; j < m; j++) sheet(into, [rows[j]!, rows[j + 1]!].reverse(), { ...wool(j % 2 ? 'rust' : 'oat', inner ? 0.55 : 0.95), scale: 5 }, (p) => 0.85 + 0.25 * noise3(p[0] * 6, p[1] * 6, p[2] * 6), () => (inner ? 0.45 : 0.95));
  }
  if (plain) return;
  // Pans, and ribbons, and one very small bell with no tongue in it.
  for (let i = 0; i < 4; i++) {
    const z = -0.55 + i * 0.34;
    const y = 0.98 - (i % 2) * 0.07;
    coin(into, [0.6, y - 0.16, z], [1, 0, 0], 0.085 + 0.018 * (i % 3), metal(i % 2 ? 'ginger' : 'ironWorn', 1.1), 0, 14);
    board(into, [0.6, y - 0.08, z], [0.6, y + 0.1, z], [0, 0, 1], 0.024, 0.014, IRON, { steps: 1, seed: i });
  }
  const silk = ['gold', 'madderBright', 'indigoPale', 'linen', 'gold', 'madderBright'] as const;
  silk.forEach((c, i) => {
    const x = -0.36 + i * 0.145;
    const long = span(i + 40, 0.42, 0.72);
    straw(into, [[x, 1.0 + 0.5 * Math.sqrt(Math.max(0, 1 - (x / 0.55) ** 2)), 0.88], [x + 0.02, 1.0 + 0.5 * Math.sqrt(Math.max(0, 1 - (x / 0.55) ** 2)) - long * 0.5, 0.93], [x - 0.02, 1.0 + 0.5 * Math.sqrt(Math.max(0, 1 - (x / 0.55) ** 2)) - long, 0.9]], [0, 0, 1], 0.034, { ...wool(c, 1.0), layer: 'brush' }, 1, { foot: 1, end: 0.9 });
  });
};

/** Where somebody sits up all night in case anybody wants to go over the bridge, and charges them for waking her. */
export const tollHut: Thin = (into, plain) => {
  const [hx, hz, eave, ridge] = [0.74, 0.79, 1.95, 2.52];
  // It throws less than it might, or there is a piece of it on the wall of the town with nothing on the river to say why.
  if (plain) return crate(into, -hx, hx, 0, 1.1, -hz, hz);
  const wood = timber('timber', 0.62);
  const sides = [faceOf(-hx, hz, hx, hz), faceOf(hx, hz, hx, -hz), faceOf(hx, -hz, -hx, -hz), faceOf(-hx, -hz, -hx, hz)];
  sides.forEach((f, i) => planks(into, f, 0, f.long, 0, (s) => (i % 2 ? eave + 0.05 : eave + (ridge - eave) * (1 - Math.abs(s / f.long - 0.5) * 2)), 7, wood, { seed: i * 20 + 5, steps: 3 }));
  for (const [x, z] of [[-hx, hz], [hx, hz], [hx, -hz], [-hx, -hz]] as const) board(into, [x, -0.2, z], [x, eave + 0.08, z], [1, 0, 0], 0.1, 0.1, tinted(DARK, 1.1), { steps: 4, seed: x + z });
  roof(into, { long: hz, deep: hx + 0.04, eave, ridge, sag: 0.05, seed: 71, loose: 60, thick: 0.3, out: 0.2, turn: ([x, y, z]) => [z, y, -x] }, false);
  const f = sides[0] as Face;
  casement(into, f, hx, 1.44, 0.62, 0.56, { glow: 0, bars: [1, 1], shutters: timber('rust', 0.8), seed: 73, off: 0.075 });
  // A shelf, for the money, and a plate that has something to say about it.
  board(into, f.at(0.36, 1.08, 0.16), f.at(1.12, 1.08, 0.16), [0, 0, 1], 0.26, 0.04, tinted(OAK, 1.2), { steps: 2, seed: 4 });
  for (const s of [0.46, 1.0]) board(into, f.at(s, 0.88, 0.07), f.at(s, 1.07, 0.24), [1, 0, 0], 0.045, 0.045, OAK, { steps: 1, seed: s });
  board(into, f.at(0.3, 0.62, 0.08), f.at(1.18, 0.62, 0.08), UP, 0.27, 0.03, tinted(GREY, 1.05), { steps: 2, seed: 9 });
  letters(into, f, 'One penny', hx, 0.635, 0.085, 0.11, flat(rock('linen', 1.05)), 0.007);
  letters(into, f, 'Dead: two', hx, 0.515, 0.085, 0.11, flat(rock('linen', 1.05)), 0.007);
};

// ---------------------------------------------------------------- over the water

/** The bridge, with nought at the water. The road runs along `z`, and the road itself is not part of it. */
export const stoneBridge: Thin = (into, plain) => {
  const { half, x, z } = BRIDGE;
  const long = 7.5;
  /** How high the road is here, from the water. */
  const road = (s: number): number => Math.max(-7.05, humpAt(x, z + s)) - WATER;
  const rail = (s: number): number => road(s) + 0.74 + noise3(s * 1.4, 3, 9) * 0.05;
  const arch = { r: 2.55, y: -0.62 };
  const under = (s: number, y: number, w: number): boolean => y < arch.y + Math.sqrt(Math.max(0, arch.r * arch.r - (Math.abs(s) - w * 0.4) ** 2)) + 0.16 && Math.abs(s) < arch.r + 0.12;
  if (plain) {
    for (let i = 0; i < 15; i++) {
      const [a, b] = [-long + i, -long + i + 1];
      const c = (a + b) / 2;
      const foot = Math.abs(c) < arch.r ? arch.y + Math.sqrt(arch.r ** 2 - c * c) : -2;
      for (const m of [-1, 1]) crate(into, m < 0 ? -half - 0.28 : half, m < 0 ? -half : half + 0.28, foot, rail(c), a, b);
    }
    return;
  }
  for (const m of [-1, 1]) {
    const o = m * (half + 0.3);
    const outer = m > 0 ? faceOf(o, long, o, -long) : faceOf(o, -long, o, long);
    const inner = m > 0 ? faceOf(m * half, -long, m * half, long) : faceOf(m * half, long, m * half, -long);
    // Along the face, and along the road.
    const out = (s: number): number => (m > 0 ? long - s : s - long);
    const ins = (s: number): number => (m > 0 ? s - long : long - s);
    masonry(into, outer, { s0: 0, s1: long * 2, y0: -1.4, y1: 3.4, top: (s) => rail(out(s)) - 0.05, size: 1.12, seed: 40 + m, green: 0.26, tide: 0.3, skip: (s, y, w) => under(out(s), y, w) });
    masonry(into, inner, { s0: 0, s1: long * 2, y0: 0.55, y1: 3.4, top: (s) => rail(ins(s)) - 0.05, size: 0.98, seed: 44 + m, green: 0.1, skip: (s, y) => y < road(ins(s)) - 0.62 });
    coping(into, inner, 0, long * 2, (s) => rail(ins(s)), { wide: 0.42, thick: 0.13, seed: 50 + m, skin: rock('stonePale', 0.8), long: 0.62, off: -0.15 });
    // Behind the stones, so that nobody can see through the joints: what they are bedded in.
    for (let i = 0; i < 30; i++) {
      const [a, b] = [-long + i * 0.5, -long + i * 0.5 + 0.5];
      const c = (a + b) / 2;
      const foot = Math.abs(c) < arch.r ? arch.y + Math.sqrt(arch.r ** 2 - c * c) : -1.4;
      for (const [d, n] of [[o - m * 0.09, m], [m * (half + 0.08), -m]] as const) {
        const q: [P3, P3, P3, P3] = [[d, foot, n > 0 ? b : a], [d, foot, n > 0 ? a : b], [d, rail(c) - 0.05, n > 0 ? a : b], [d, rail(c) - 0.05, n > 0 ? b : a]];
        quad(into, q, [n, 0, 0], rock('stoneDark', 0.5), { shade: 0.5 });
      }
    }
    // The ring of the arch, cut to fit, all of it leaning on all of it.
    const n = 15;
    for (let i = 0; i < n; i++) {
      const a = ((i + 0.5) / n) * Math.PI;
      cobble(into, [o - m * 0.1, arch.y + Math.sin(a) * (arch.r + 0.17), Math.cos(a) * (arch.r + 0.17)], [0.2, 0.225, 0.3], tinted(rock('stonePale', 0.78), span(i + 200 + m, 0.74, 1.14)), { turn: [-(a - Math.PI / 2), 0, 0], seed: i + m * 40, fine: true, moss: (p) => 0.7 - p[1] * 1.2 + noise3(p[0], p[1] * 3, p[2] * 3) });
    }
  }
  // The roof of it, from a boat.
  for (let i = 0; i < 14; i++) {
    const [a, b] = [(i / 14) * Math.PI, ((i + 1) / 14) * Math.PI];
    const at = (t: number, q: number): P3 => [q, arch.y + Math.sin(t) * arch.r, Math.cos(t) * arch.r];
    const t = (a + b) / 2;
    const w = half + 0.3;
    quad(into, [at(a, w), at(a, -w), at(b, -w), at(b, w)], [0, -Math.sin(t), -Math.cos(t)], tinted(rock('stone', 0.7), span(i, 0.7, 1.1)), { shade: 0.6 });
  }
};

/** A stake in the ground, with others like it. */
export const stake: Thin = (into, plain) => {
  pole(into, through([[0, -0.3, 0], [0.015, 0.5, 0.01], [-0.01, 1.02, 0]]), (u) => 0.052 - 0.01 * u, tinted(GREY, 0.8), 0, { sides: plain ? 4 : 6, steps: plain ? 1 : 4, plain, seed: 2 });
};

/** A heap of straw that has been in an accident. */
export const spiltStraw: Thin = (into, plain) => {
  if (plain) return;
  for (let i = 0; i < 260; i++) {
    const a = hash(i) * TAU;
    const r = 1.35 * Math.sqrt(hash(i + 400));
    const h = 0.26 * Math.max(0, 1 - r / 1.1) ** 1.4;
    const [x, z] = [Math.cos(a) * r, Math.sin(a) * r];
    const w = hash(i + 800) * TAU;
    const l = span(i + 900, 0.2, 0.48);
    straw(into, [[x - Math.cos(w) * l * 0.5, h + 0.012, z - Math.sin(w) * l * 0.5], [x, h + 0.03 + 0.03 * hash(i + 70), z], [x + Math.cos(w) * l * 0.5, h + 0.014, z + Math.sin(w) * l * 0.5]], UP, span(i + 20, 0.014, 0.026), straws(i % 3 ? 'hay' : 'raffia', 0.86), span(i + 40, 0.7, 1.15), { flat: true });
  }
};

// ---------------------------------------------------------------- round the boatmen's fire, when there is somebody to tell about

/** Half a trunk, flat side up. It has been sat on for so long that it has dips in it. */
export const log = (long: number, r: number): Thin => (into, plain) => {
  const bark = timber('bark', 0.92);
  const dip = (u: number): number => 0.012 * Math.sin(u * 11) + 0.01 * Math.sin(u * 5 + 1);
  pole(into, through([[-long / 2, r * 0.9, 0.02], [-long * 0.17, r * 0.94, -0.015], [long * 0.2, r * 0.92, 0.012], [long / 2, r * 0.96, -0.01]]), (u) => r * (1.02 - 0.08 * u + 0.03 * Math.sin(u * 17)), bark, 0, { sides: plain ? 6 : 14, steps: plain ? 2 : 16, plain, seed: long * 3 });
  const [a, b]: [P3, P3] = [[-long / 2 + 0.02, r * 1.82, 0], [long / 2 - 0.02, r * 1.84, 0]];
  board(into, a, b, [0, 0, 1], r * 1.62, 0.07, tinted({ ...timber('raffia', 0.55), scale: 2.6 }, 1), { steps: plain ? 1 : 12, plain, seed: 5 });
  if (plain) return;
  for (const m of [-1, 1]) {
    const at = m * (long / 2 + r * 0.42);
    coin(into, [at, r * 0.94, 0], [m, 0.04, 0], r * 0.8, timber('raffia', 0.5), 0, 16);
    for (const k of [0.25, 0.47, 0.66]) loop(into, (t) => [at + m * 0.003, r * 0.94 + Math.sin(t) * r * k, Math.cos(t) * r * k], 0.004, false, 14);
  }
  // Somewhere to hang a mug.
  pole(into, through([[long * 0.27, r * 1.3, -r * 0.7], [long * 0.29, r * 1.6, -r * 1.35], [long * 0.3, r * 2.1, -r * 1.6]]), (u) => 0.042 - 0.018 * u, bark, 0, { sides: 7, steps: 5, seed: 8 });
  coin(into, [long * 0.3, r * 2.12, -r * 1.6], [0.1, 0.9, -0.3], 0.025, timber('raffia', 0.5), 0, 8);
  for (let i = 0; i < 5; i++) cobble(into, [mix(-0.42, 0.42, i / 4) * long, dip(i) + 0.01, (i % 2 ? 1 : -1) * r * 0.95], [0.06, 0.035, 0.05], tinted(rock('stoneDark', 0.9), span(i + 60, 0.7, 1.2)), { seed: i + 20, turn: [0, i, 0] });
};

/** How high up the middle of it is, whatever is hung there, and how far across. */
export const HUNG = { y: 2.34, r: 1.0 } as const;
/** What the nets are dried on. Four oars and a spar; and tonight there is something else on it. */
export const rack: Thin = (into, plain) => {
  const grey = tinted(GREY, 1.05);
  const top = 3.62;
  const foot = (m: number, z: number): P3 => [m * 1.62, -0.25, z];
  for (const m of [-1, 1]) {
    for (const z of [-0.62, 0.62]) {
      const lean: P3 = [m * 1.42, top + 0.2 + (z > 0 ? 0.1 : 0), -z * 0.09];
      // They are oars. The blades are up in the air.
      pole(into, through([foot(m, z), [m * 1.5, top * 0.5, z * 0.45], lean]), (u) => 0.038 - 0.008 * u, tinted(grey, span(m * 3 + z, 0.8, 1.15)), 0, { sides: plain ? 5 : 8, steps: plain ? 1 : 8, plain, seed: m + z });
      if (z > 0) board(into, [lean[0] - m * 0.01, lean[1] - 0.1, lean[2]], [lean[0] - m * 0.045, lean[1] + 0.62, lean[2] - 0.05], [1, 0.05, 0], 0.17, 0.028, tinted(grey, 0.92), { steps: plain ? 1 : 4, plain, seed: m * 7 });
    }
    if (plain) continue;
    for (let i = 0; i < 4; i++) cord(into, (u) => [m * 1.43 + Math.cos(u * TAU) * 0.085, top - 0.05 + i * 0.03 + 0.03 * Math.sin(u * TAU + i), Math.sin(u * TAU) * 0.085], 0.0125, ROPE, 0, { turns: 7, steps: 18 });
  }
  const spar = through([[-1.92, top + 0.03, 0.0], [-0.6, top - 0.035, 0.01], [0.7, top - 0.03, -0.01], [1.9, top + 0.02, 0.0]]);
  pole(into, spar, (u) => 0.043 + 0.008 * Math.sin(u * 3), tinted(grey, 0.9), 0, { sides: plain ? 5 : 9, steps: plain ? 2 : 14, plain, seed: 11 });
  if (plain) return;
  const rim = (a: number, r = HUNG.r + 0.02): P3 => [Math.sin(a) * r, HUNG.y + Math.cos(a) * r, 0];
  const tie = (from: P3, a: number, sag = 0): void => {
    const to = rim(a);
    cord(into, through([from, [(from[0] + to[0]) / 2, (from[1] + to[1]) / 2 - sag, 0.012], to]), 0.0115, ROPE, 0, { turns: 14, steps: 14 });
    // Round the edge of it, twice.
    for (const k of [-0.028, 0.02]) cord(into, (u) => { const p = rim(a + k, HUNG.r + 0.012 + Math.cos(u * TAU) * 0.062); return [p[0], p[1], Math.sin(u * TAU) * 0.062]; }, 0.0105, ROPE, 0, { turns: 5, steps: 12 });
  };
  for (const [u, a] of [[0.33, -0.46], [0.485, -0.05], [0.64, 0.4]] as const) tie(spar(u), a);
  for (const m of [-1, 1]) {
    tie([m * 1.475, 2.16, 0.24], m * 1.62, 0.02);
    tie([m * 1.55, 1.0, 0.4], m * 2.42, 0.03);
  }
  // Half of what is usually there, pushed along out of the way.
  net(into, (u, v) => {
    const x = -1.9 + 0.62 * u + 0.05 * Math.sin(v * 7 + u * 3);
    const y = top + 0.055 - 0.02 * Math.sin(u * 6) - v * (1.35 + 0.24 * Math.sin(u * 4 + 1));
    return [x - 0.05 * v, y, 0.06 + 0.09 * Math.sin(u * 13 + v * 2) * (0.35 + v) + 0.05 * v];
  }, false);
};

/** Stoneware, with a finger-hole. Nought is where a hand goes round it. */
export const flagon: Thin = (into, plain) => {
  const clay: Skin = { ...glass('raffiaDark', 0.62), rough: 0.34 };
  thrown(into, [[0, -0.2], [0.07, -0.198], [0.086, -0.17], [0.092, -0.1], [0.082, -0.03], [0.05, 0.02], [0.03, 0.05], [0.028, 0.085], [0.037, 0.096], [0.035, 0.106], [0.024, 0.1], [0.02, 0.07]], clay, { sides: plain ? 7 : 18, plain, seed: 4, tone: (u) => (u > 0.5 ? 0.62 : 1) });
  if (plain) return;
  pole(into, through([[0.03, 0.07, 0], [0.085, 0.066, 0], [0.1, 0.02, 0], [0.074, -0.022, 0]]), () => 0.0125, tinted(clay, 0.75), 0, { sides: 7, steps: 9 });
};
