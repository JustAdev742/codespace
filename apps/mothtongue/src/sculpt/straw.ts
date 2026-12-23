// Straw. It is raffia really, cut in strips and laid on by hand: a lump of clay underneath to keep the light
// out, and then as many separate straws as anybody had the patience for.

import { hash, noise3 } from '../render/noise.ts';
import { LAYER } from '../render/textures.ts';
import { blend, egg, limb, lump, smax, slab, type Field, type Lump, type P3, type Skin } from './kit.ts';
import type { Skinned } from './mesh.ts';
import { straws } from './skins.ts';
import { pole, type Line } from './sweep.ts';

const span = (n: number, a: number, b: number): number => a + (b - a) * hash(n);
export const RAFFIA = [straws('raffia', 1.02), straws('raffiaPale', 0.86), straws('hay', 0.98), straws('raffia', 0.74)] as const;
/** What is under it, in the dark. */
const UNDER: Skin = { ...straws('raffiaDark', 0.62), scale: 0.85 };
/** Which way a lock of it lies, and how much light it gets: it comes off a fork in locks, not one straw at a time. */
const lock = (x: number, z: number, seed: number): { turn: number; tone: number } => ({ turn: noise3(x * 1.7, seed, z * 1.7) * 2.6, tone: 0.92 + 0.75 * noise3(x * 2.9 + 7, seed + 3, z * 2.9) });

/** One of them: a strip through some points, facing `n`, narrowing to its end. Seen from both sides. */
export function straw(into: Skinned, points: readonly P3[], n: P3, wide: number, skin: Skin, tone: number, o: { foot?: number; end?: number; flat?: boolean } = {}): void {
  const { foot = 0.5, end = 0.3, flat = false } = o;
  const base = into.position.length / 3;
  const last = points.length - 1;
  points.forEach((p, i) => {
    const a = points[Math.max(0, i - 1)] as P3;
    const b = points[Math.min(last, i + 1)] as P3;
    const [tx, ty, tz] = [b[0] - a[0], b[1] - a[1], b[2] - a[2]];
    const s: P3 = [ty * n[2] - tz * n[1], tz * n[0] - tx * n[2], tx * n[1] - ty * n[0]];
    const l = Math.hypot(...s) || 1;
    const u = i / last;
    const w = (wide / 2) * (1 + (end - 1) * u * u);
    for (const m of [1, -1]) {
      into.position.push(p[0] + (s[0] / l) * w * m, p[1] + (s[1] / l) * w * m, p[2] + (s[2] / l) * w * m);
      // Rounded, as far as the light is concerned.
      const [nx, ny, nz] = [n[0] + (s[0] / l) * m * 0.45, n[1] + (s[1] / l) * m * 0.45, n[2] + (s[2] / l) * m * 0.45];
      const k = Math.hypot(nx, ny, nz) || 1;
      into.normal.push(nx / k, ny / k, nz / k);
      into.color.push(skin.color[0] * tone, skin.color[1] * tone, skin.color[2] * tone);
      into.surf.push(LAYER[skin.layer], skin.scale, skin.rough, skin.fuzz);
      into.bake.push(foot + (1 - foot) * Math.min(1, u * 1.6), 0);
      into.skinIndex.push(0, 0, 0, 0);
      into.skinWeight.push(1, 0, 0, 0);
    }
  });
  for (let i = 0; i < last; i++) {
    const v = base + i * 2;
    into.index.push(v, v + 2, v + 1, v + 1, v + 2, v + 3);
    // One that lies on something has nothing to show underneath.
    if (!flat) into.index.push(v, v + 1, v + 2, v + 1, v + 3, v + 2);
  }
}

/** Straws all over whatever has been sculpted so far. `lie` says which way they run at a place, and how far they stand off. */
function comb(into: Skinned, count: number, seed: number, long: readonly [number, number], wide: readonly [number, number], lie: (p: P3, n: P3, k: number) => { way: P3; off: number; tone?: number } | null): void {
  const have = into.position.length / 3;
  for (let q = 0; q < count; q++) {
    const k = q * 7 + seed;
    const v = Math.min(have - 1, Math.floor(((q + hash(k)) / count) * have));
    const at = (list: number[]): P3 => [list[v * 3] as number, list[v * 3 + 1] as number, list[v * 3 + 2] as number];
    const p = at(into.position);
    const n = at(into.normal);
    const l = lie(p, n, k);
    if (!l) continue;
    // Along the surface, and not through it.
    const d = l.way[0] * n[0] + l.way[1] * n[1] + l.way[2] * n[2];
    const w: P3 = [l.way[0] - n[0] * d, l.way[1] - n[1] * d, l.way[2] - n[2] * d];
    const m = Math.hypot(...w) || 1;
    const far = span(k + 1, long[0], long[1]);
    const point = (u: number, up: number): P3 => [p[0] + (w[0] / m) * far * u + n[0] * up, p[1] + (w[1] / m) * far * u + n[1] * up, p[2] + (w[2] / m) * far * u + n[2] * up];
    straw(into, [point(-0.06, -0.012), point(0.4, 0.016 + l.off * 0.4), point(0.94, 0.006 + l.off)], n, span(k + 2, wide[0], wide[1]), RAFFIA[k % 4] as Skin, span(k + 3, 0.72, 1.24) * (l.tone ?? 1), { foot: 0.5, flat: true });
  }
}

/** Rope round something, a little loose. */
export const loop = (into: Skinned, at: (a: number) => P3, r: number, plain: boolean, steps = 18): void => {
  const line: Line = (u) => at(u * Math.PI * 2);
  pole(into, line, () => r, straws('oatDark', 0.62), 0, { sides: 5, steps, plain, seed: 3 });
};

// ---------------------------------------------------------------- the load on the wain

/** Its top is flat enough to stand on and nobody has raked it straight. */
export function hay(): Lump[] {
  // Fuller than the wagon it is on: it comes out over the rails and sits on them.
  const base = blend([slab([0, 1.48, 0], [2.04, 0.42, 1.0], 0.22), egg([-1.15, 1.78, 0.02], [1.02, 0.27, 1.32]), egg([1.05, 1.78, -0.02], [1.08, 0.27, 1.34]), egg([0, 1.76, 0], [1.5, 0.28, 1.36])], 0.24);
  const loaf: Field = (x, y, z) => {
    const d = base(x, y, z);
    if (d > 0.3 || d < -0.3) return d;
    return smax(d - noise3(x * 1.9, y * 2.1 + 5, z * 1.9) * 0.07 * Math.max(0.25, Math.min(1, (1.96 - y) * 5)), y - 1.905 - noise3(x * 1.9, 0, z * 1.9) * 0.05, 0.08);
  };
  return [lump(loaf, 0, UNDER, 0.05)];
}

export function hayEnds(into: Skinned, plain: boolean): void {
  if (plain) return;
  comb(into, 2500, 11, [0.36, 0.72], [0.02, 0.038], (p, n, k) => {
    if (n[1] < -0.72) return null;
    // On top it lies the way it was forked; down the sides it hangs.
    const side = Math.min(1, Math.max(0, 1.15 - Math.max(0, n[1]) * 1.4));
    const l = lock(p[0], p[2] + p[1] * 0.6, 2);
    const turn = (l.turn + span(k + 5, -0.32, 0.32)) * (1 - side * 0.7);
    return { way: [Math.cos(turn) * (1 - side) + Math.sin(turn) * side, -side * 1.1, Math.sin(turn) * (1 - side) + n[2] * (1 - side) * 0.35], off: hash(k + 6) ** 3 * (0.1 - 0.07 * side) + 0.004, tone: l.tone };
  });
  // Forkfuls that never quite got on, hanging down over the rails.
  for (let i = 0; i < 34; i++) {
    const m = i % 2 ? 1 : -1;
    const x = -2.0 + ((i >> 1) / 16) * 4 + span(i, -0.14, 0.14);
    const n: P3 = [0, 0.25, m];
    const much = 0.6 + 0.8 * hash(i + 77);
    for (let j = 0; j < 13; j++) {
      const k = i * 20 + j;
      const a = x + span(k, -0.13, 0.13);
      const y = span(k + 1, 1.5, 1.74);
      const drop = span(k + 2, 0.16, 0.5) * much;
      const out = span(k + 3, 1.28, 1.37);
      straw(into, [[a, y, m * 1.12], [a + span(k + 4, -0.03, 0.03), y - 0.03, m * (out - 0.03)], [a + span(k + 5, -0.06, 0.06), y - 0.03 - drop * 0.6, m * out], [a + span(k + 6, -0.11, 0.11), y - 0.03 - drop, m * (out - span(k + 7, 0, 0.05))]], n, span(k + 8, 0.02, 0.034), RAFFIA[k % 4] as Skin, span(k + 9, 0.72, 1.25), { foot: 0.6 });
    }
  }
}

// ---------------------------------------------------------------- a truss of hay

export function bale(): Lump[] {
  const box = slab([0, 0.42, 0], [0.58, 0.41, 0.43], 0.05);
  // It bulges either side of the string.
  const tied: Field = (x, y, z) => box(x, y, z) + 0.045 * Math.exp(-(((Math.abs(x) - 0.27) / 0.06) ** 2)) - 0.03 * noise3(x * 4, y * 4, z * 4);
  return [lump(tied, 0, UNDER, 0.03)];
}

export function baleEnds(into: Skinned, plain: boolean): void {
  if (!plain)
    comb(into, 900, 41, [0.26, 0.5], [0.019, 0.033], (p, n, k) => {
      if (n[1] < -0.5) return null;
      const end = Math.abs(n[0]) > 0.7;
      const l = lock(p[0] * 1.6 + p[1] * 2, p[2] * 1.6, 9);
      return end ? { way: [0, span(k + 5, -1, 0.4), span(k + 6, -1, 1)], off: span(k + 7, 0.02, 0.09), tone: l.tone } : { way: [1, span(k + 5, -0.13, 0.13) + l.turn * 0.16, span(k + 6, -0.13, 0.13) + l.turn * 0.16], off: 0.004 + hash(k + 7) ** 4 * 0.07, tone: l.tone };
    });
  for (const x of [-0.27, 0.27])
    loop(into, (a) => {
      // Round a box, so with four corners to it.
      const [c, s] = [Math.cos(a), Math.sin(a)];
      const k = (Math.abs(c) ** 5 + Math.abs(s) ** 5) ** (-1 / 5);
      return [x + 0.012 * Math.sin(a * 3), 0.42 + s * k * 0.385, c * k * 0.405];
    }, 0.017, plain, 24);
}

// ---------------------------------------------------------------- a stook

const SHEAVES = 8;

/** What is in the middle of it, where nobody can see. */
export function stook(): Lump[] {
  return [lump(blend([limb([0, 0.0, 0], [0, 0.86, 0], 0.4, 0.13), limb([0, 0.86, 0], [0, 1.06, 0], 0.13, 0.15)], 0.08), 0, straws('stubbleDark', 0.62), 0.03)];
}

/** A little brighter than the straw, and never yellow: by the moon yellow is green. */
const EAR = straws('raffia', 1.14);
/** How fat an ear is, from where it joins the stalk to its tip: rows of grain, one above the other. */
const GRAIN = [0, 0.92, 0.7, 1, 0.66, 0.74, 0] as const;

/** An ear of it, nodding: from its stalk, over its shoulder, to its tip. */
function ear(into: Skinned, from: P3, over: P3, to: P3, out: P3, wide: number, skin: Skin, tone: number, foot: number): void {
  const base = into.position.length / 3;
  const last = GRAIN.length - 1;
  const at = (u: number, i: 0 | 1 | 2): number => from[i] * (1 - u) ** 2 + over[i] * 2 * u * (1 - u) + to[i] * u * u;
  GRAIN.forEach((fat, i) => {
    const u = i / last;
    const [a, b] = [Math.max(0, u - 0.1), Math.min(1, u + 0.1)];
    const t: P3 = [at(b, 0) - at(a, 0), at(b, 1) - at(a, 1), at(b, 2) - at(a, 2)];
    const s: P3 = [t[1] * out[2] - t[2] * out[1], t[2] * out[0] - t[0] * out[2], t[0] * out[1] - t[1] * out[0]];
    const sl = Math.hypot(...s) || 1;
    const f: P3 = [s[1] * t[2] - s[2] * t[1], s[2] * t[0] - s[0] * t[2], s[0] * t[1] - s[1] * t[0]];
    const fl = Math.hypot(...f) || 1;
    for (let k = 0; k < 4; k++) {
      const [c, d] = [[1, 0, -1, 0][k] as number, [0, 1, 0, -1][k] as number];
      const n: P3 = [(s[0] / sl) * c + (f[0] / fl) * d, (s[1] / sl) * c + (f[1] / fl) * d, (s[2] / sl) * c + (f[2] / fl) * d];
      // The rows on one side of it come between the rows on the other.
      const r = (wide / 2) * (d ? 0.74 * (GRAIN[Math.max(0, i - 1)] as number) + 0.12 * Math.sign(fat) : fat);
      into.position.push(at(u, 0) + n[0] * r, at(u, 1) + n[1] * r, at(u, 2) + n[2] * r);
      into.normal.push(...n);
      const shade = tone * (0.72 + 0.4 * (d ? 1 : fat));
      into.color.push(skin.color[0] * shade, skin.color[1] * shade, skin.color[2] * shade);
      into.surf.push(LAYER[skin.layer], skin.scale, skin.rough, skin.fuzz);
      into.bake.push(foot + (1 - foot) * Math.min(1, 0.35 + u), 0);
      into.skinIndex.push(0, 0, 0, 0);
      into.skinWeight.push(1, 0, 0, 0);
    }
  });
  for (let i = 0; i < last; i++)
    for (let k = 0; k < 4; k++) {
      const [a, b] = [base + i * 4 + k, base + i * 4 + ((k + 1) % 4)];
      if (i > 0) into.index.push(a, a + 4, b);
      if (i < last - 1) into.index.push(b, a + 4, b + 4);
      else into.index.push(b, a + 4, b + 4);
    }
}

/** Sheaves stood on their ends to dry, leaning on one another, each tied round the middle and heavy at the top. */
export function stookEnds(into: Skinned, plain: boolean): void {
  if (!plain)
    for (let s = 0; s < SHEAVES; s++) {
      const a = (s / SHEAVES) * Math.PI * 2 + span(s, -0.12, 0.12);
      const lean = span(s + 9, 0.92, 1.12);
      for (let j = 0; j < 30; j++) {
        const k = s * 40 + j;
        const b = a + span(k, -0.42, 0.42);
        const at = (r: number, y: number, by = 0): P3 => [Math.cos(b + by) * r, y, Math.sin(b + by) * r];
        const n: P3 = [Math.cos(b), 0.35, Math.sin(b)];
        const deep = hash(k + 1);
        const foot = span(k + 2, 0.4, 0.62) * lean;
        // The ones in the middle stand up, and the ones round the outside hang over.
        const flare = 0.03 + 0.41 * Math.sqrt(hash(k + 4));
        const tall = span(k + 3, 1.3, 1.44) + 0.14 * (1 - flare / 0.44);
        const by = span(k + 5, -0.2, 0.2);
        const skin = RAFFIA[k % 4] as Skin;
        const tone = span(k + 6, 0.66, 1.2) * (0.75 + 0.3 * deep);
        const waist = at(0.13 + 0.055 * deep, 0.86, by * 0.3);
        const heavy = j % 2 === 1;
        const neck = at(0.05 + flare * 0.62, (tall + 0.96) / 2 + 0.06, by * 0.7);
        straw(into, [at(foot, -0.02), at(foot * 0.55 + 0.05, 0.46), waist, heavy ? neck : at(0.06 + flare * 0.8, tall - 0.1, by)], n, span(k + 7, 0.032, 0.05), skin, tone, { foot: 0.55, end: heavy ? 0.5 : 0.24, flat: true });
        const nod = flare * span(k + 8, 0.1, 0.62);
        if (heavy) ear(into, neck, at(0.06 + flare * 0.95, tall + 0.05, by), at(0.08 + flare * 1.25 + nod * 0.2, tall + 0.02 - nod, by * 1.15), [n[0], 0.2, n[2]], span(k + 10, 0.05, 0.066), EAR, span(k + 9, 0.78, 1.24), 0.55);
      }
    }
  loop(into, (a) => [Math.cos(a) * 0.205, 0.86 + 0.02 * Math.sin(a * 2 + 1), Math.sin(a) * 0.205], 0.022, plain);
}
