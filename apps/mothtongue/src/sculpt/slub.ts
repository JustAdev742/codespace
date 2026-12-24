// Slubwater, near enough to touch: the wall with one gate in it, the inn across the square, a cottage with a
// door that was made for somebody's grandmother, and the hole in the quay where the boats come in.
//
// All of it is made where it stands. Across is `u`, along the hill and away from the river; up is from the
// cobbles; and towards whoever is looking is `v`, back at the gate and the bridge and the sunrise.

import { noise3 } from '../render/noise.ts';
import { ARCH, BENCH, DOCK, DOOR, GATE, PORT, ROOM, SQUARE, STEPS, YARD, quayAt } from '../sim/valley.ts';
import { WATER } from '../sim/lie.ts';
import { clamp } from '../sim/vec.ts';
import type { Skinned } from './mesh.ts';
import { DARK, GREY, OAK, RIVER, UP, beam, casement, chimney, coping, crate, faceOf, lime, masonry, panel, planks, quad, roof, span, tinted, type Face } from './mason.ts';
import type { P3, Skin } from './shape.ts';
import { felted, metal, rock, straws, timber } from './skins.ts';
import { straw } from './straw.ts';
import { board, cobble, pole, through } from './sweep.ts';
import { letters } from './sign.ts';

type Thin = (into: Skinned, plain: boolean) => void;
const V = GATE.v;
/** The water, from the square. */
const WET = WATER - SQUARE;
const MADDER = timber('madder', 0.62);
const INDIGO = timber('indigo', 0.95);
const IRON = metal('iron', 1.15);
const ROPE = straws('oatDark', 0.62);

// ---------------------------------------------------------------- the wall, and the way in

/** Half the width of the gatehouse, half its depth, and where the arch starts to be round. */
const HOUSE = { wide: 2.5, deep: 0.74, spring: ARCH.high - ARCH.half, floor: 3.34, eave: 4.75, ridge: 6.5 } as const;

const wallTop = (s: number): number => ARCH.wall + noise3(s * 0.6, 3, 1) * 0.09;

export const townWall: Thin = (into, plain) => {
  const { half, deep } = ARCH;
  const [l, r] = [quayAt(V) - 0.5, 11.4];
  const { wide, deep: thick, spring, floor, eave, ridge } = HOUSE;
  if (plain) {
    // Thinner than they are, on the side away from the sun, or a crack of light gets in along the foot of them.
    crate(into, l, -wide, -3.4, ARCH.wall, V, V + deep / 2);
    crate(into, wide, r, -0.6, ARCH.wall, V, V + deep / 2);
    for (const m of [-1, 1]) crate(into, m < 0 ? -wide : half, m < 0 ? -half : wide, -0.6, floor, V - thick + 0.3, V + thick);
    // What is over the arch, in slices; and then the edge of it, stone by stone, because at sunrise that is what is on the wall.
    const over = half + 0.16;
    for (let i = 0; i < 16; i++) {
      const [a, b] = [-over * Math.cos((i / 16) * Math.PI), -over * Math.cos(((i + 1) / 16) * Math.PI)];
      const c = (a + b) / 2;
      crate(into, Math.max(a, -half), Math.min(b, half), spring + Math.sqrt(Math.max(0, over * over - c * c)), floor, V - thick, V + thick);
    }
    const dark = rock('stone', 0.2);
    const slab = (a: P3, b: P3, c: P3, d: P3, n: P3): void => {
      const at = (p: P3, z: number): P3 => [p[0], p[1], z];
      const [f, k] = [V + thick, V - thick];
      quad(into, [at(a, f), at(b, f), at(c, f), at(d, f)], [0, 0, 1], dark);
      quad(into, [at(b, k), at(a, k), at(d, k), at(c, k)], [0, 0, -1], dark);
      quad(into, [at(b, f), at(a, f), at(a, k), at(b, k)], n, dark);
    };
    // Every one of them is a little rounder than it ought to be.
    const worn = (f: number): number => 0.045 * (1 - (2 * (f - Math.floor(f)) - 1) ** 2);
    const [stones, cuts] = [13, 4];
    for (let i = 0; i < stones * cuts; i++) {
      const [a, b] = [(i / (stones * cuts)) * Math.PI, ((i + 1) / (stones * cuts)) * Math.PI];
      const at = (t: number, r: number): P3 => [Math.cos(t) * r, spring + Math.sin(t) * r, 0];
      const [ra, rb] = [half - worn(i / cuts), half - ((i + 1) % cuts ? worn((i + 1) / cuts) : 0)];
      const c = (a + b) / 2;
      slab(at(b, rb), at(a, ra), at(a, half + 0.36), at(b, half + 0.36), [-Math.cos(c), -Math.sin(c), 0]);
    }
    for (const m of [-1, 1])
      for (let i = 0; i < 20; i++) {
        const [a, b] = [(i / 20) * spring, ((i + 1) / 20) * spring];
        const [xa, xb] = [m * (half - 0.8 * worn(i / 4)), m * (half - ((i + 1) % 4 ? 0.8 * worn((i + 1) / 4) : 0))];
        const out = m * (half + 0.12);
        if (m > 0) slab([xb, b, 0], [xa, a, 0], [out, a, 0], [out, b, 0], [-1, 0, 0]);
        else slab([xa, a, 0], [xb, b, 0], [out, b, 0], [out, a, 0], [1, 0, 0]);
      }
    crate(into, -wide - 0.1, wide + 0.1, floor, eave + 0.3, V - thick - 0.1, V + thick + 0.1);
    return roof(into, { long: wide, deep: thick + 0.2, eave, ridge, sag: 0.08, seed: 14, turn: ([x, y, z]) => [x, y, z + V] }, true);
  }
  const out = (a: number, b: number, d: number): Face => faceOf(a, V + d, b, V + d);
  const inn = (a: number, b: number, d: number): Face => faceOf(b, V - d, a, V - d);
  // The two lengths of wall, seen from the road and from the square.
  masonry(into, out(l, -wide, deep / 2), { s0: 0, s1: -wide - l, y0: -3.4, y1: 3.1, top: (s) => wallTop(l + s), size: 1.12, seed: 3, green: 0.24, tide: WET + 0.35, ends: ['left'] });
  masonry(into, inn(l, -wide, deep / 2), { s0: 0, s1: -wide - l, y0: -0.05, y1: 3.1, top: (s) => wallTop(-wide - s), size: 1.08, seed: 4, green: 0.12 });
  masonry(into, out(wide, r, deep / 2), { s0: 0, s1: r - wide, y0: -0.5, y1: 3.1, top: (s) => wallTop(wide + s), size: 1.12, seed: 5, green: 0.26 });
  masonry(into, inn(wide, r, deep / 2), { s0: 0, s1: r - wide, y0: -0.05, y1: 3.1, top: (s) => wallTop(r - s), size: 1.08, seed: 6, green: 0.1 });
  coping(into, faceOf(l - 0.05, V, -wide, V), 0, -wide - l + 0.05, (s) => wallTop(l + s) + 0.05, { wide: deep + 0.2, thick: 0.085, seed: 2, long: 0.7 });
  coping(into, faceOf(wide, V, r, V), 0, r - wide, (s) => wallTop(wide + s) + 0.05, { wide: deep + 0.2, thick: 0.085, seed: 8, long: 0.7 });
  // Where the wall stops, because there is a river.
  masonry(into, faceOf(l, V - deep / 2, l, V + deep / 2), { s0: 0, s1: deep, y0: -3.4, y1: 3.05, size: 1.1, seed: 9, green: 0.3, tide: WET + 0.35 });
  // The gatehouse: a pair of legs, and an arch of stones that were chosen for it.
  const gap = (s: number, y: number, w: number): boolean => {
    const x = s - wide;
    if (y < spring + 0.05) return Math.abs(x) < half + 0.16 + w * 0.7;
    return Math.hypot(x, y - spring) < half + 0.4 + Math.min(w, 0.2);
  };
  for (const [f, seed] of [[out(-wide, wide, thick), 21], [inn(-wide, wide, thick), 27]] as const) {
    const back = rock('stoneDark', 0.92);
    for (const m of [0, 1]) quad(into, [f.at(m ? wide + half : 0, -0.4, -0.04), f.at(m ? wide * 2 : wide - half, -0.4, -0.04), f.at(m ? wide * 2 : wide - half, floor, -0.04), f.at(m ? wide + half : 0, floor, -0.04)], f.n, back, { shade: 0.6 });
    for (let i = 0; i < 10; i++) {
      const [a, b] = [(i / 10) * Math.PI, ((i + 1) / 10) * Math.PI];
      const ring = (t: number, r2: number): P3 => f.at(wide + Math.cos(t) * r2, Math.min(floor, spring + Math.sin(t) * r2), -0.04);
      quad(into, [ring(a, half + 0.02), ring(a, 2.6), ring(b, 2.6), ring(b, half + 0.02)], f.n, back, { shade: 0.6 });
    }
    masonry(into, f, { s0: 0, s1: wide * 2, y0: -0.15, y1: floor, size: 1.12, seed, green: 0.08, skip: gap });
    // Long and short stones up the edge of the opening, and round over the top.
    for (const m of [-1, 1])
      for (let i = 0; i < 5; i++) {
        const w = i % 2 ? 0.24 : 0.34;
        const h = spring / 5;
        cobble(into, f.at(wide + m * (half + w - 0.03), h * (i + 0.5), -0.15 + 0.03), [w * 1.05, (h / 2) * 1.12, 0.17], tinted(rock('stonePale', 0.86), span(seed + i + m * 9, 0.8, 1.12), 0.03), { turn: [0, f.yaw, span(seed + i, -0.03, 0.03)], seed: seed + i * 3 + m, sides: ['front', 'left', 'right'], fine: true });
      }
    const n = 13;
    for (let i = 0; i < n; i++) {
      const a = ((i + 0.5) / n) * Math.PI;
      const key = i === (n - 1) / 2;
      const long = key ? 0.27 : span(seed + i * 7, 0.185, 0.225);
      const mid = half + long - 0.02;
      cobble(into, f.at(wide + Math.cos(a) * mid, spring + Math.sin(a) * mid, -0.15 + (key ? 0.075 : 0.035)), [((Math.PI * mid) / n / 2) * 1.1, long, 0.17], tinted(rock('stonePale', 0.86), span(seed + i, 0.8, 1.14), 0.03), { turn: [0, f.yaw, a - Math.PI / 2], seed: seed + i, sides: ['front', 'foot', 'left', 'right'], fine: true });
    }
  }
  // Under it, and down both sides of whoever is walking through.
  for (const m of [-1, 1]) {
    const g = half + 0.06;
    const f = m < 0 ? faceOf(-g, V + thick - 0.1, -g, V - thick + 0.1) : faceOf(g, V - thick + 0.1, g, V + thick - 0.1);
    masonry(into, f, { s0: 0.2, s1: thick * 2 - 0.42, y0: -0.1, y1: spring, size: 0.92, seed: 33 + m, green: 0.05 });
    const o = m < 0 ? faceOf(-wide, V - thick, -wide, V + thick) : faceOf(wide, V + thick, wide, V - thick);
    masonry(into, o, { s0: 0, s1: thick * 2, y0: -0.1, y1: floor, size: 1.05, seed: 37 + m, green: 0.2 });
  }
  for (let i = 0; i < 11; i++)
    for (let k = 0; k < 4; k++) {
      const a = ((i + (k % 2 ? 0.5 : 0.2)) / 10.7) * Math.PI;
      if (a > Math.PI) continue;
      const z = V - thick + 0.24 + k * 0.33;
      cobble(into, [Math.cos(a) * (half + 0.18), spring + Math.sin(a) * (half + 0.18), z], [0.235, 0.16, 0.2], tinted(rock('stone', 0.8), span(i * 4 + k, 0.72, 1.14)), { turn: [0, 0, a - Math.PI / 2], seed: i * 5 + k, sides: ['foot', 'left', 'right', 'front', 'back'] });
    }
  for (let i = 0; i < 12; i++) {
    const [a, b] = [(i / 12) * Math.PI, ((i + 1) / 12) * Math.PI];
    const at = (t: number, z: number): P3 => [Math.cos(t) * (half + 0.1), spring + Math.sin(t) * (half + 0.1), z];
    const t = (a + b) / 2;
    quad(into, [at(a, V + thick - 0.1), at(b, V + thick - 0.1), at(b, V - thick + 0.1), at(a, V - thick + 0.1)], [-Math.cos(t), -Math.sin(t), 0], rock('stoneDark', 0.8), { shade: 0.5 });
  }
  // The room over it, where somebody is supposed to be keeping a look out.
  for (const m of [1, -1]) {
    const f = m > 0 ? out(-wide - 0.08, wide + 0.08, thick + 0.12) : inn(-wide - 0.08, wide + 0.08, thick + 0.12);
    const w = wide * 2 + 0.16;
    for (let i = 0; i < 7; i++) board(into, f.at(0.24 + (i * (w - 0.48)) / 6, floor - 0.1, -0.3), f.at(0.24 + (i * (w - 0.48)) / 6, floor - 0.1, 0.05 + span(i + m, 0, 0.05)), UP, 0.15, 0.15, DARK, { seed: i + m * 7, steps: 2 });
    panel(into, f, { s0: 0, s1: w, y0: floor, y1: eave + 0.3, seed: 41 + m, damp: 0, dark: (_s, y) => Math.min(1, 0.35 + (eave + 0.25 - y) * 1.3) });
    beam(into, f, [-0.04, floor + 0.08], [w + 0.04, floor + 0.06], 0.22, { proud: 0.06 });
    beam(into, f, [0, eave - 0.02], [w, eave], 0.18, { proud: 0.05 });
    for (const s of [0.08, w * 0.3, w * 0.7, w - 0.08]) beam(into, f, [s, floor + 0.12], [s, eave], 0.17, { proud: 0.045, seed: s * 9 + m });
    for (const k of [-1, 1]) beam(into, f, [w / 2 + k * (w / 2 - 0.2), eave - 0.1], [w / 2 + k * (w * 0.3), floor + 0.22], 0.13, { proud: 0.03, seed: k + m * 5 });
    casement(into, f, w / 2, floor + 0.86, 0.86, 0.72, { glow: m > 0 ? 0.55 : 0.3, shutters: MADDER, bars: [2, 1], seed: 50 + m });
  }
  for (const m of [-1, 1]) {
    const d = thick + 0.12;
    const x = m * (wide + 0.08);
    const f = m > 0 ? faceOf(x, V + d, x, V - d) : faceOf(x, V - d, x, V + d);
    panel(into, f, { s0: 0, s1: d * 2, y0: floor, y1: ridge, top: (s) => eave + 0.1 + (1 - Math.abs(s - d) / d) * (ridge - eave - 0.05), seed: 44 + m, damp: 0 });
    beam(into, f, [0, floor + 0.08], [d * 2, floor + 0.08], 0.22, { proud: 0.06, seed: m });
    beam(into, f, [0, eave], [d * 2, eave], 0.16, { proud: 0.045, seed: m + 3 });
    beam(into, f, [d, eave], [d, ridge - 0.1], 0.14, { proud: 0.04, seed: m + 5 });
  }
  roof(into, { long: wide, deep: thick + 0.2, eave, ridge, sag: 0.08, seed: 14, loose: 260, turn: ([x, y, z]) => [x, y, z + V] }, false);
  // What it is called, for anybody who has come from far enough away not to know.
  const f = out(-wide, wide, thick + 0.12);
  board(into, f.at(1.18, floor + 0.23, 0.12), f.at(wide * 2 - 1.18, floor + 0.21, 0.12), UP, 0.36, 0.05, OAK, { seed: 90, steps: 6 });
  letters(into, f, 'Slubwater', wide, floor + 0.13, 0.23, 0.172, { ...rock('oatPale', 1.0), layer: 'brush' }, 0.02);
};

/** One leaf of the gate, hung at nought and reaching out along x. The other is the same one seen in a mirror. */
export const gateLeaf = (m: 1 | -1): Thin => (into, plain) => {
  const { half } = ARCH;
  const top = (s: number): number => HOUSE.spring + Math.sqrt(Math.max(0, half ** 2 - Math.min(half, half - s) ** 2)) - 0.03;
  const w = half - 0.015;
  if (plain) {
    for (let i = 0; i < 4; i++) crate(into, Math.min(m * (w * i) / 4, (m * w * (i + 1)) / 4), Math.max((m * w * i) / 4, (m * w * (i + 1)) / 4), 0.04, top((w * (i + 0.5)) / 4), -0.05, 0.05);
    return;
  }
  // Seen from outside, and from in.
  const [f, b] = m > 0 ? [faceOf(0, 0, w, 0), faceOf(w, 0, 0, 0)] : [faceOf(-w, 0, 0, 0), faceOf(0, 0, -w, 0)];
  const at = (s: number): number => top(m > 0 ? s : w - s);
  planks(into, f, 0, w, 0.04, at, 6, tinted(OAK, 0.92), { seed: 5 + m, ledges: [0.42, 1.55], straps: true, studs: true, thick: 0.06, steps: 6 });
  for (const [y, k] of [[0.42, 1], [1.55, 2], [2.2, 3]] as const) beam(into, b, [0.05, y], [w - 0.05, y + 0.01], 0.19, { proud: 0.1, thick: 0.08, skin: DARK, seed: k + m });
  beam(into, b, m > 0 ? [0.1, 0.5] : [w - 0.1, 0.5], m > 0 ? [w - 0.1, 1.5] : [0.1, 1.5], 0.15, { proud: 0.09, thick: 0.06, skin: DARK, seed: 7 + m });
  // An iron ring, worn bright.
  const s = m > 0 ? w - 0.2 : 0.2;
  pole(into, (u) => f.at(s + Math.cos(u * Math.PI * 2) * 0.1, 1.12 + Math.sin(u * Math.PI * 2) * 0.1, 0.1), () => 0.014, metal('ironWorn', 1.1), 0, { sides: 6, steps: 14 });
};

// ---------------------------------------------------------------- the inn

const INN = { u0: -3.1, u1: YARD.u0 - 0.1, v0: -14.8, v1: -7.2, floor: 2.75, jut: 0.3, eave: 5.1, ridge: 8.35 } as const;

export const inn: Thin = (into, plain) => {
  const { u0, u1, v0, v1, floor, jut, eave, ridge } = INN;
  const mid = (u0 + u1) / 2;
  const half = (u1 - u0) / 2;
  const top = { long: (v1 - v0) / 2 + jut / 2, deep: half + 0.1, eave, ridge, sag: 0.2, seed: 23, loose: 700, turn: ([x, y, z]: P3): P3 => [mid + z, y, (v0 + v1 + jut) / 2 - x] };
  if (plain) {
    crate(into, u0, u1, -0.5, floor, v0, v1);
    crate(into, u0 - 0.08, u1 + 0.08, floor, eave + 0.2, v0, v1 + jut);
    const g = rock('stone', 0.2);
    quad(into, [[u0, eave, v1 + jut], [u1, eave, v1 + jut], [mid, ridge, v1 + jut], [mid, ridge, v1 + jut]], [0, 0, 1], g);
    return roof(into, top, true);
  }
  const front = faceOf(u0, v1, u1, v1);
  const w = u1 - u0;
  // Downstairs. The middle of it is bare, and has just been done.
  masonry(into, front, { s0: 0, s1: w, y0: -0.12, y1: 0.42, size: 0.95, seed: 51, crown: true, deep: 0.2, green: 0.16 });
  panel(into, front, { s0: 0, s1: w, y0: 0.3, y1: floor + 0.05, seed: 52, damp: 0.62, skin: lime(1.08), dark: (_s, y) => Math.min(1, 0.3 + (floor - y) * 1.5) });
  for (const s of [0.09, 1.12, w - 0.86, w - 0.09]) beam(into, front, [s, 0.34], [s, floor], 0.2, { proud: 0.05, seed: s * 5 });
  beam(into, front, [0, 0.44], [w, 0.42], 0.17, { proud: 0.045, seed: 4 });
  casement(into, front, 0.6, 1.62, 0.5, 0.72, { glow: 0.8, bars: [1, 1], seed: 61 });
  casement(into, front, w - 0.47, 1.62, 0.42, 0.72, { glow: 0.8, bars: [1, 1], seed: 62 });
  // Upstairs, leaning out over it to see who has come.
  const up = faceOf(u0 - 0.08, v1 + jut, u1 + 0.08, v1 + jut);
  const uw = w + 0.16;
  for (let i = 0; i < 11; i++) board(into, up.at(0.16 + (i * (uw - 0.32)) / 10, floor - 0.02, -jut - 0.1), up.at(0.16 + (i * (uw - 0.32)) / 10, floor - 0.04, 0.05 + span(i + 70, 0, 0.05)), UP, 0.17, 0.15, DARK, { seed: i + 70, steps: 2 });
  panel(into, up, { s0: 0, s1: uw, y0: floor + 0.05, y1: eave + 0.1, seed: 55, damp: 0 });
  panel(into, up, { s0: 0, s1: uw, y0: eave, y1: ridge, top: (s) => eave + 0.05 + (1 - Math.abs(s - uw / 2) / (uw / 2)) * (ridge - eave + 0.1), seed: 56, damp: 0, dark: (s, y) => Math.min(1, 0.4 + (eave + (1 - Math.abs(s - uw / 2) / (uw / 2)) * (ridge - eave) - y) * 1.2) });
  beam(into, up, [-0.05, floor + 0.14], [uw + 0.05, floor + 0.16], 0.26, { proud: 0.07, seed: 1 });
  beam(into, up, [0, eave], [uw, eave + 0.02], 0.22, { proud: 0.06, seed: 2 });
  beam(into, up, [0, 3.56], [uw, 3.54], 0.13, { proud: 0.03, seed: 3 });
  const posts = [0.1, 0.62, 1.2, 1.95, 2.35, uw - 2.35, uw - 1.95, uw - 1.2, uw - 0.62, uw - 0.1];
  for (const s of posts) beam(into, up, [s, floor + 0.2], [s, eave], s < 0.2 || s > uw - 0.2 ? 0.2 : 0.13, { proud: 0.045, seed: s * 3 });
  for (const m of [-1, 1]) {
    const c = uw / 2;
    beam(into, up, [c + m * 2.62, floor + 0.3], [c + m * 2.12, 3.5], 0.12, { proud: 0.035, seed: 11 + m });
    // The end of the roof: a post, two that lean on it, and a pair of curves because somebody could.
    beam(into, up, [c + m * 1.55, eave + 0.05], [c + m * 0.3, 6.35], 0.15, { proud: 0.04, seed: 13 + m });
    beam(into, up, [c + m * 0.92, eave + 0.05], [c + m * 0.92, 6.95], 0.13, { proud: 0.04, seed: 15 + m });
    beam(into, up, [c + m * 1.9, eave + 0.05], [c + m * 1.9, 5.9], 0.13, { proud: 0.04, seed: 17 + m });
    board(into, up.at(c + m * (uw / 2 + 0.18), eave - 0.02, 0.36), up.at(c + m * 0.02, ridge + 0.1, 0.36), [0, 1, 0], 0.24, 0.06, DARK, { seed: 19 + m, steps: 6 });
  }
  beam(into, up, [uw / 2, eave + 0.05], [uw / 2, ridge - 0.2], 0.17, { proud: 0.05, seed: 21 });
  beam(into, up, [uw / 2 - 1.6, 6.42], [uw / 2 + 1.6, 6.4], 0.16, { proud: 0.045, seed: 22 });
  casement(into, up, uw / 2, 4.22, 1.02, 0.92, { bars: [2, 1], shutters: INDIGO, seed: 63 });
  casement(into, up, 0.91, 4.22, 0.42, 0.86, { bars: [0, 1], glow: 0.7, seed: 64 });
  casement(into, up, uw - 0.91, 4.22, 0.42, 0.86, { bars: [0, 1], seed: 65 });
  casement(into, up, uw / 2 - 0.46, 5.72, 0.4, 0.5, { bars: [1, 0], seed: 66 });
  // The two long sides, one to the lane and one to the yard.
  for (const m of [-1, 1]) {
    const [a, b] = [v0, v1];
    const x = m < 0 ? u0 : u1;
    const f = m < 0 ? faceOf(x, a, x, b) : faceOf(x, b, x, a);
    const g = m < 0 ? faceOf(x - 0.08, a, x - 0.08, b + jut) : faceOf(x + 0.08, b + jut, x + 0.08, a);
    masonry(into, f, { s0: 0, s1: b - a, y0: -0.1, y1: 0.5, size: 1.05, seed: 71 + m, crown: true, deep: 0.18 });
    panel(into, f, { s0: 0, s1: b - a, y0: 0.35, y1: floor + 0.05, seed: 72 + m, damp: 0.7, step: 0.4 });
    panel(into, g, { s0: 0, s1: g.long, y0: floor, y1: eave + 0.2, seed: 74 + m, damp: 0, step: 0.4, dark: (_s, y) => Math.min(1, 0.35 + (eave - y) * 1.1) });
    beam(into, g, [0, floor + 0.12], [g.long, floor + 0.1], 0.24, { proud: 0.06, seed: 23 + m });
    for (let i = 0; i < 8; i++) {
      const s = 0.12 + (i * (g.long - 0.24)) / 7;
      beam(into, g, [s, floor + 0.2], [s, eave + 0.1], 0.15, { proud: 0.045, seed: i + m * 9 });
      if (i < 7) beam(into, f, [0.1 + (i * (f.long - 0.2)) / 6, 0.4], [0.1 + (i * (f.long - 0.2)) / 6, floor], 0.17, { proud: 0.045, seed: i + 30 + m });
    }
    for (const [i, s] of [1.7, 3.9, 6.0].entries()) casement(into, g, m < 0 ? g.long - s : s, 4.12, 0.62, 0.78, { bars: [1, 1], glow: i === 1 ? 0.7 : 0, seed: 80 + i + m });
    casement(into, f, m < 0 ? f.long - 2.5 : 2.5, 1.6, 0.7, 0.8, { bars: [1, 1], glow: 0.75, seed: 85 + m });
  }
  roof(into, top, false);
  chimney(into, u1 - 0.75, -10.4, 6.0, 9.15, 0.42, 91, false);
};

/** The board that hangs out over the square. It is hung on its own, so that it can swing. */
export const innSign: Thin = (into, plain) => {
  if (plain) return crate(into, -0.03, 0.03, -0.78, -0.16, 0.2, 0.98);
  for (const z of [0.28, 0.9]) pole(into, through([[0, 0, z], [0.005, -0.08, z], [0, -0.17, z]]), () => 0.011, IRON, 0, { sides: 5, steps: 4 });
  const oak = tinted(OAK, 1.1);
  board(into, [0, -0.19, 0.17], [0, -0.19, 1.01], UP, 0.07, 0.075, oak, { seed: 3, steps: 3 });
  board(into, [0, -0.8, 0.17], [0, -0.8, 1.01], UP, 0.07, 0.075, oak, { seed: 4, steps: 3 });
  for (const z of [0.2, 0.98]) board(into, [0, -0.8, z], [0, -0.19, z], [0, 0, 1], 0.07, 0.075, oak, { seed: z * 9, steps: 3 });
  // Painted both sides, by the same person, on two different days: a ladle, with the moon in it.
  for (const m of [1, -1]) {
    const f = m > 0 ? faceOf(0.02, 1, 0.02, 0.18) : faceOf(-0.02, 0.18, -0.02, 1);
    const flat = (c: Skin): Skin => ({ ...c, layer: 'brush', scale: 1.3 });
    quad(into, [f.at(0, -0.79), f.at(0.82, -0.79), f.at(0.82, -0.2), f.at(0, -0.2)], f.n, flat(rock('indigo', 1.1)), { shade: 0.9 });
    const disc = (s: number, y: number, r: number, skin: Skin, d: number, squash = 1): void => {
      for (let i = 0; i < 12; i++) {
        const [a, b] = [(i / 12) * Math.PI * 2, ((i + 1) / 12) * Math.PI * 2];
        quad(into, [f.at(s, y, d), f.at(s, y, d), f.at(s + Math.cos(a) * r, y + Math.sin(a) * r * squash, d), f.at(s + Math.cos(b) * r, y + Math.sin(b) * r * squash, d)], f.n, skin, { shade: 1 });
      }
    };
    disc(0.36, -0.56, 0.185, flat(rock('iron', 1.6)), 0.006, 0.62);
    disc(0.36, -0.535, 0.16, flat(rock('indigoDeep', 1)), 0.009, 0.52);
    disc(0.37, -0.54, 0.085, flat(rock('linen', 1.1)), 0.012, 0.62);
    beam(into, f, [0.52, -0.53], [0.72, -0.29], 0.045, { proud: 0.012, thick: 0.01, skin: flat(rock('iron', 1.6)), seed: m });
  }
};
/** What it hangs from, sticking out of the corner of the inn. */
export const SIGN_AT: P3 = [INN.u0 + 0.35, 4.06, INN.v1 + INN.jut + 0.05];

// ---------------------------------------------------------------- the yard, with everybody in it

const yardTop = (u: number): number => 3.2 + noise3(u * 0.5, 9, 2) * 0.06;

export const yard: Thin = (into, plain) => {
  const [v, back] = [-7.2, -7.65];
  const [a, b, r] = [YARD.door - YARD.wide / 2, YARD.door + YARD.wide / 2, 11.6];
  if (plain) {
    crate(into, INN.u1, a, -0.5, 3.2, back, v);
    crate(into, b, r, -0.5, 3.2, back, v);
    return crate(into, a, b, 2.72, 3.34, back - 0.05, v + 0.12);
  }
  const f = faceOf(INN.u1, v, r, v);
  const [sa, sb, w] = [a - INN.u1, b - INN.u1, r - INN.u1];
  for (const [s0, s1, seed] of [[0, sa, 1], [sb, w, 2]] as const) {
    // Lime has been slapped on some of it, and has mostly come off again.
    const wash = (s: number, y: number): number => (seed === 2 ? 1.25 * noise3(s * 0.7 + 3, y * 0.8, 6) + 0.62 - Math.abs(y - 1.75) * 0.62 - Math.max(0, sb + 0.8 - s) : 0);
    masonry(into, f, { s0, s1, y0: -0.1, y1: 3.2, top: (s) => (seed === 1 ? 3.2 : yardTop(INN.u1 + s)), size: 1.06, seed: 100 + seed, green: 0.14, wash });
    coping(into, faceOf(INN.u1 + s0, (v + back) / 2, INN.u1 + s1, (v + back) / 2), 0, s1 - s0, (s) => yardTop(INN.u1 + s0 + s) + 0.05, { wide: 0.66, seed: 5 + seed, long: 0.66 });
  }
  // The frame of the big door, which carts have been hitting for as long as there have been carts.
  for (const s of [sa - 0.02, sb + 0.02]) {
    beam(into, f, [s, -0.05], [s, 2.86], 0.24, { proud: 0.12, thick: 0.4, skin: OAK, seed: s });
    cobble(into, f.at(s, 0.16, 0.1), [0.2, 0.24, 0.2], rock('stone', 0.8), { seed: s * 3, sides: ['front', 'top', 'left', 'right'], turn: [0, f.yaw, 0.05] });
  }
  beam(into, f, [sa - 0.34, 2.98], [sb + 0.34, 2.96], 0.34, { proud: 0.13, thick: 0.42, skin: OAK, seed: 9, steps: 8 });
  // A small roof over it, to keep the rain off whoever is waiting to be let in.
  for (let i = 0; i < 4; i++) {
    const s = sa - 0.1 + (i * (sb - sa + 0.2)) / 3;
    board(into, f.at(s, 3.62, -0.1), f.at(s, 3.2, 0.72), UP, 0.1, 0.09, DARK, { seed: 20 + i, steps: 3 });
    board(into, f.at(s, 2.72, 0.12), f.at(s, 3.24, 0.62), UP, 0.09, 0.08, DARK, { seed: 25 + i, steps: 3 });
  }
  for (let i = 0; i < 150; i++) {
    const k = i + 1300;
    const s = sa - 0.32 + span(k, 0, 1) * (sb - sa + 0.64);
    const t = Math.floor(span(k + 1, 0, 4)) / 4;
    const at = (u: number, lift: number): P3 => f.at(s + span(k + 2, -0.08, 0.08) * u, 3.72 - (t + u * 0.42) * 0.52 + lift, -0.1 + (t + u * 0.42) * 0.96);
    straw(into, [at(0, 0.02), at(0.5, 0.05), at(1, 0.0)], [0, 0.86, 0.5], 0.1, tinted(straws(i % 3 ? 'stubble' : 'raffiaDark', 0.8), span(k + 3, 0.6, 1.2)), 1, { foot: 0.6, end: 0.5 });
  }
};

/** Both leaves of it, shut. There is a light on the other side, and it gets out wherever it can. */
export const yardDoor: Thin = (into, plain) => {
  const [a, b, v] = [YARD.door - YARD.wide / 2, YARD.door + YARD.wide / 2, -7.36];
  if (plain) return crate(into, a, b, 0.03, 2.8, v - 0.04, v + 0.04);
  const f = faceOf(a, v, b, v);
  const mid = YARD.wide / 2;
  quad(into, [f.at(0, 0, -0.12), f.at(mid * 2, 0, -0.12), f.at(mid * 2, 2.84, -0.12), f.at(0, 2.84, -0.12)], f.n, { ...rock('hay', 1.5), layer: 'brush' }, { glow: 1.5, shade: 0.5 });
  for (const m of [0, 1]) {
    const [s0, s1] = m ? [mid + 0.022, mid * 2 - 0.02] : [0.02, mid - 0.022];
    const n = 5;
    const w = (s1 - s0) / n;
    // Boards that have shrunk, so that there is a crack between any two of them.
    for (let i = 0; i < n; i++) beam(into, f, [s0 + w * (i + 0.5), 0.07 + span(i + m * 9, 0, 0.03)], [s0 + w * (i + 0.5) + span(i + m * 7, -0.008, 0.008), 2.78], w - span(i + m * 5, 0.012, 0.03), { proud: 0.03, thick: 0.05, skin: tinted(timber('timber', 0.62), span(i + m * 3, 0.8, 1.2)), seed: i + m * 11, steps: 6 });
    for (const y of [0.4, 1.45, 2.45]) {
      beam(into, f, [s0 + 0.02, y], [s1 - 0.02, y + 0.01], 0.17, { proud: 0.075, thick: 0.05, skin: DARK, seed: y + m });
      const from = m ? s1 : s0;
      const to = m ? s0 : s1;
      pole(into, through([f.at(from, y, 0.085), f.at(from + (to - from) * 0.4, y, 0.09), f.at(from + (to - from) * 0.8, y + 0.01, 0.085)]), (u) => 0.024 - 0.012 * u, IRON, 0, { sides: 5, steps: 8 });
    }
    beam(into, f, m ? [s1 - 0.1, 0.5] : [s0 + 0.1, 0.5], m ? [s0 + 0.1, 1.38] : [s1 - 0.1, 1.38], 0.14, { proud: 0.06, thick: 0.04, skin: DARK, seed: 31 + m });
  }
  pole(into, (u) => f.at(mid + 0.2 + Math.cos(u * Math.PI * 2) * 0.085, 1.16 + Math.sin(u * Math.PI * 2) * 0.085, 0.1), () => 0.013, metal('ironWorn', 1.2), 0, { sides: 6, steps: 14 });
};

// ---------------------------------------------------------------- a cottage, with a low door

const COT = { front: ROOM.u0 - 0.35, back: ROOM.u1 + 0.35, v0: ROOM.v0 - 0.4, v1: ROOM.v1 + 0.4, eave: 2.3, ridge: 4.75 } as const;
const cotRoof = { long: (COT.v1 - COT.v0) / 2, deep: (COT.back - COT.front) / 2, eave: COT.eave, ridge: COT.ridge, sag: 0.2, seed: 37, loose: 620, turn: ([x, y, z]: P3): P3 => [(COT.front + COT.back) / 2 - z, y, (COT.v0 + COT.v1) / 2 + x] } as const;

/** What there is of it from outside, all but the wall at the back. */
export const cottage: Thin = (into, plain) => {
  const { front, back, v0, v1, eave, ridge } = COT;
  const { v, wide, high } = DOOR;
  const [d0, d1] = [v - wide / 2, v + wide / 2];
  if (plain) {
    crate(into, front, ROOM.u0, -0.4, eave + 0.1, v0, d0);
    crate(into, front, ROOM.u0, -0.4, eave + 0.1, d1, v1);
    crate(into, front, ROOM.u0, high, eave + 0.1, d0, d1);
    crate(into, front, back, -0.4, eave + 0.1, v0, ROOM.v0);
    crate(into, front, back, -0.4, eave + 0.1, ROOM.v1, v1);
    return roof(into, cotRoof, true);
  }
  // From the square: left to right is from the washing to the garden.
  const f = faceOf(front, v0, front, v1);
  const [s0, s1, w] = [d0 - v0, d1 - v0, v1 - v0];
  const dark = (_s: number, y: number): number => Math.min(1, 0.34 + (eave - 0.12 - y) * 1.5);
  const coat = lime(1.0);
  panel(into, f, { s0: 0, s1: s0, y0: 0.2, y1: eave + 0.2, seed: 111, dark, skin: coat });
  panel(into, f, { s0: s1, s1: w, y0: 0.2, y1: eave + 0.2, seed: 112, dark, skin: coat });
  panel(into, f, { s0, s1, y0: high, y1: eave + 0.2, seed: 113, dark, skin: coat, damp: 0 });
  masonry(into, f, { s0: 0, s1: s0 - 0.1, y0: -0.1, y1: 0.36, size: 0.9, seed: 114, crown: true, deep: 0.19, green: 0.2 });
  masonry(into, f, { s0: s1 + 0.1, s1: w, y0: -0.1, y1: 0.36, size: 0.9, seed: 115, crown: true, deep: 0.19, green: 0.2 });
  // Where the lime has come away, and what was under it all the time.
  masonry(into, f, { s0: 0.05, s1: 0.7, y0: 0.36, y1: 1.25, top: (s) => 1.15 - s * 1.0, size: 0.72, seed: 116, deep: 0.11, green: 0.1 });
  // The way in: as thick as the wall, and not as high as anybody.
  for (const m of [0, 1]) {
    const s = m ? s1 : s0;
    quad(into, m ? [f.at(s, 0, -0.35), f.at(s, 0, 0.02), f.at(s, high, 0.02), f.at(s, high, -0.35)] : [f.at(s, 0, 0.02), f.at(s, 0, -0.35), f.at(s, high, -0.35), f.at(s, high, 0.02)], [0, 0, m ? -1 : 1], coat, { shade: 0.62 });
    beam(into, f, [s + (m ? 0.075 : -0.075), 0], [s + (m ? 0.07 : -0.07), high + 0.06], 0.16, { proud: 0.07, thick: 0.18, skin: OAK, seed: 120 + m });
  }
  beam(into, f, [s0 - 0.24, high + 0.13], [s1 + 0.26, high + 0.1], 0.2, { proud: 0.09, thick: 0.44, skin: OAK, seed: 122, steps: 5 });
  quad(into, [f.at(s0, high + 0.01, 0.02), f.at(s0, high + 0.01, -0.35), f.at(s1, high + 0.01, -0.35), f.at(s1, high + 0.01, 0.02)], [0, -1, 0], OAK, { shade: 0.5 });
  cobble(into, f.at((s0 + s1) / 2, 0.01, -0.1), [wide / 2 + 0.13, 0.055, 0.32], rock('stonePale', 0.78), { turn: [0, f.yaw, 0.01], seed: 9, sides: ['front', 'top', 'left', 'right'], fine: true });
  casement(into, f, w - 0.86, 1.36, 0.6, 0.6, { glow: 0.75, bars: [1, 1], shutters: MADDER, seed: 121 });
  casement(into, f, 0.86, 1.42, 0.44, 0.5, { glow: 0.75, bars: [1, 0], seed: 123 });
  // Something in a pot on the sill of it.
  for (let i = 0; i < 3; i++) {
    const c = f.at(w - 1.08 + i * 0.22, 1.12, 0.19);
    pole(into, through([[c[0], c[1] - 0.09, c[2]], [c[0], c[1] + 0.02, c[2]]]), (u) => 0.045 + 0.02 * u, { ...rock('madder', 0.6), layer: 'clay' }, 0, { sides: 8, steps: 2 });
    for (let j = 0; j < 9; j++) {
      const a = j * 2.4 + i;
      const h = span(j + i * 11, 0.1, 0.2);
      straw(into, [c, [c[0] + Math.cos(a) * 0.05, c[1] + h * 0.7, c[2] + Math.sin(a) * 0.05], [c[0] + Math.cos(a) * 0.1, c[1] + h, c[2] + Math.sin(a) * 0.1]], [Math.cos(a), 0.4, Math.sin(a)], 0.03, j % 3 ? felted('sage', 0.8) : felted('madderBright', 0.75), span(j, 0.8, 1.2), { end: j % 3 ? 0.4 : 1.3 });
    }
  }
  // The two ends.
  for (const m of [-1, 1]) {
    const z = m < 0 ? v0 : v1;
    const e = m < 0 ? faceOf(back, z, front, z) : faceOf(front, z, back, z);
    const c = e.long / 2;
    panel(into, e, { s0: 0, s1: e.long, y0: 0.15, y1: eave, seed: 130 + m, skin: coat });
    panel(into, e, { s0: 0, s1: e.long, y0: eave - 0.05, y1: ridge, top: (s) => eave + 0.05 + (1 - Math.abs(s - c) / c) * (ridge - eave), seed: 132 + m, damp: 0, skin: coat });
    masonry(into, e, { s0: 0, s1: e.long, y0: -0.1, y1: 0.36, size: 0.95, seed: 134 + m, crown: true, deep: 0.17, green: 0.25 });
    beam(into, e, [0, eave], [e.long, eave + 0.02], 0.17, { proud: 0.05, seed: 136 + m });
    beam(into, e, [c, eave], [c, ridge - 0.3], 0.15, { proud: 0.045, seed: 138 + m });
    for (const k of [-1, 1]) beam(into, e, [c + k * 1.5, eave + 0.05], [c + k * 0.12, ridge - 0.95], 0.13, { proud: 0.04, seed: 140 + m + k * 3 });
    casement(into, e, c - m * 0.7, 1.4, 0.5, 0.56, { glow: 0.7, bars: [1, 1], seed: 142 + m });
  }
  roof(into, cotRoof, false);
  chimney(into, back - 0.75, COT.v0 + 0.9, 3.4, 5.75, 0.34, 151, false);
};

/** The wall at the back, which has to be taken away whenever anybody wants to see in. */
export const cottageBack: Thin = (into, plain) => {
  const { back, v0, v1, eave } = COT;
  if (plain) return crate(into, ROOM.u1, back, -0.4, eave + 0.1, v0, v1);
  const f = faceOf(back, v1, back, v0);
  panel(into, f, { s0: 0, s1: v1 - v0, y0: 0.1, y1: eave + 0.2, seed: 160, damp: 0.8 });
  const g = faceOf(ROOM.u1, ROOM.v0, ROOM.u1, ROOM.v1);
  panel(into, g, { s0: 0, s1: ROOM.v1 - ROOM.v0, y0: 0, y1: 2.35, seed: 161, damp: 0.3 });
};

/** Indoors: a floor, three walls and a fire, and as much as would go in on top of that. */
export const cottageRoom: Thin = (into, plain) => {
  const { u0, u1, v0, v1 } = ROOM;
  if (plain) return;
  const high = 2.34;
  const smoke = lime(0.92);
  // Flags, laid by somebody's grandfather and lifted by somebody's mother.
  let n = 1700;
  for (let v = v0; v < v1 - 0.05; ) {
    const deep = Math.min(span(n++, 0.42, 0.66), v1 - v);
    for (let u = u0 - 0.36 * (v > DOOR.v - 0.7 && v < DOOR.v + 0.4 ? 1 : 0); u < u1 - 0.05; ) {
      const w = Math.min(span(n++, 0.45, 0.85), u1 - u);
      cobble(into, [u + w / 2, -0.035, v + deep / 2], [w / 2 + 0.02, 0.05, deep / 2 + 0.02], tinted(rock('stone', 0.78), span(n++, 0.75, 1.15), 0.05), { sides: ['top'], seed: n, turn: [span(n++, -0.01, 0.01), 0, span(n++, -0.01, 0.01)], fine: true });
      u += w;
    }
    v += deep;
  }
  quad(into, [[u0, -0.03, v1], [u1, -0.03, v1], [u1, -0.03, v0], [u0, -0.03, v0]], UP, rock('earthDark', 0.6), { shade: 0.5 });
  // The front wall, from behind, with the door in the middle of it.
  const f = faceOf(u0, v1, u0, v0);
  const [a, b] = [v1 - (DOOR.v + DOOR.wide / 2), v1 - (DOOR.v - DOOR.wide / 2)];
  panel(into, f, { s0: 0, s1: a, y0: 0, y1: high, seed: 171, damp: 0.25, skin: smoke });
  panel(into, f, { s0: b, s1: v1 - v0, y0: 0, y1: high, seed: 172, damp: 0.25, skin: smoke });
  panel(into, f, { s0: a, s1: b, y0: DOOR.high, y1: high, seed: 173, damp: 0, skin: smoke });
  for (const s of [a - 0.06, b + 0.06]) beam(into, f, [s, 0], [s, DOOR.high + 0.02], 0.13, { proud: 0.05, skin: OAK, seed: s });
  beam(into, f, [a - 0.2, DOOR.high + 0.09], [b + 0.2, DOOR.high + 0.08], 0.17, { proud: 0.06, skin: OAK, seed: 8 });
  // To the left of whoever has just come in, the fire; to the right, everything else.
  const l = faceOf(u0, v0, u1, v0);
  const r = faceOf(u1, v1, u0, v1);
  const soot = (s: number, y: number): number => 1 - 0.62 * Math.max(0, 1 - Math.hypot((s - 2.2) / 0.75, (y - 1.75) / 0.9));
  panel(into, l, { s0: 0, s1: u1 - u0, y0: 0, y1: high, seed: 174, damp: 0.25, skin: smoke, tone: soot });
  panel(into, r, { s0: 0, s1: u1 - u0, y0: 0, y1: high, seed: 175, damp: 0.25, skin: smoke });
  // The hearth.
  for (const m of [-1, 1]) for (let i = 0; i < 4; i++) cobble(into, l.at(2.2 + m * 0.66, 0.16 + i * 0.31, 0.17), [0.17, 0.165, 0.2], tinted(rock('stone', 0.78), span(i + m * 5, 0.75, 1.15)), { sides: ['front', 'left', 'right', 'top'], seed: i + m * 9, turn: [0, 0, span(i + m, -0.05, 0.05)] });
  board(into, l.at(1.28, 1.36, 0.2), l.at(3.12, 1.37, 0.2), UP, 0.2, 0.42, DARK, { seed: 41, steps: 6 });
  quad(into, [l.at(1.68, 0, 0.035), l.at(2.72, 0, 0.035), l.at(2.72, 1.28, 0.035), l.at(1.68, 1.28, 0.035)], l.n, rock('black', 1.3), { shade: 0.5 });
  for (let i = 0; i < 5; i++) pole(into, through([l.at(1.95 + i * 0.12, 0.06 + (i % 2) * 0.07, 0.12 + (i % 3) * 0.08), l.at(2.3 + i * 0.07, 0.1 + (i % 2) * 0.07, 0.34 - (i % 3) * 0.07)]), () => 0.045, timber('bark', 0.4), 0, { sides: 6, steps: 3, seed: i });
  quad(into, [l.at(1.9, 0.03, 0.12), l.at(2.5, 0.03, 0.12), l.at(2.5, 0.05, 0.42), l.at(1.9, 0.05, 0.42)].reverse() as unknown as [P3, P3, P3, P3], UP, { ...rock('madderBright', 1.2), layer: 'brush' }, { glow: 2.2 });
  // A pot big enough for a family that has all moved out.
  const pot = l.at(2.2, 0.62, 0.32);
  pole(into, through([[pot[0], 0.42, pot[2]], [pot[0], 0.62, pot[2]], [pot[0], 0.86, pot[2]]]), (u) => 0.13 + 0.15 * Math.sin(Math.PI * Math.min(1, u * 1.1 + 0.12)), metal('iron', 0.7), 0, { sides: 14, steps: 8 });
  pole(into, through([[pot[0] - 0.24, 0.84, pot[2]], [pot[0], 1.16, pot[2]], [pot[0] + 0.24, 0.84, pot[2]]]), () => 0.012, IRON, 0, { sides: 5, steps: 10 });
  // The beams, which are where everybody bangs their head who has got that far.
  for (let i = 0; i < 4; i++) board(into, [u0, 2.22, v0 + 0.45 + i * 0.9], [u1, 2.24, v0 + 0.45 + i * 0.9], UP, 0.17, 0.15, DARK, { seed: 50 + i, steps: 6 });
  quad(into, [[u0, high, v0], [u1, high, v0], [u1, high, v1], [u0, high, v1]], [0, -1, 0], tinted(OAK, 0.6), { shade: 0.5 });
  // The dresser, with every plate she owns.
  for (const y of [0.62, 1.12, 1.55]) board(into, r.at(1.0, y, 0.16), r.at(2.7, y, 0.16), [0, 0, 1], 0.32, 0.045, OAK, { seed: y * 9, steps: 4 });
  for (const s of [1.0, 2.7]) board(into, r.at(s, 0, 0.16), r.at(s, 1.75, 0.16), [0, 0, 1], 0.32, 0.05, OAK, { seed: s * 9, steps: 4 });
  for (let i = 0; i < 6; i++) {
    const c = r.at(1.2 + i * 0.26, 1.12 + 0.15, 0.09);
    const skin = { ...rock(i % 3 ? 'oatPale' : 'indigoPale', 0.8), layer: 'clay' as const, rough: 0.35 };
    pole(into, through([c, [c[0], c[1] + 0.02, c[2] - 0.022]]), () => 0.115, skin, 0, { sides: 12, steps: 1, seed: i });
  }
  for (let i = 0; i < 5; i++) {
    const c = r.at(1.25 + i * 0.3, 1.58, 0.16);
    pole(into, through([c, [c[0], c[1] + 0.12, c[2]]]), () => 0.045, { ...rock(i % 2 ? 'madder' : 'oatmeal', 0.75), layer: 'clay', rough: 0.4 }, 0, { sides: 9, steps: 2, seed: i });
  }
  // A table, one stool, and a bowl put out in case.
  const t: P3 = [8.75, 0.7, 1.05];
  for (let i = 0; i < 3; i++) board(into, [t[0] - 0.55, t[1], t[2] - 0.24 + i * 0.24], [t[0] + 0.55, t[1], t[2] - 0.24 + i * 0.24], [0, 0, 1], 0.232, 0.045, GREY, { seed: 60 + i, steps: 4 });
  for (const [x, z] of [[-0.46, -0.26], [0.46, -0.26], [-0.46, 0.26], [0.46, 0.26]] as const) board(into, [t[0] + x, 0, t[2] + z], [t[0] + x * 0.94, 0.68, t[2] + z * 0.94], [1, 0, 0], 0.07, 0.07, GREY, { seed: x + z, steps: 3 });
  const bowl = { ...rock('oatmeal', 0.85), layer: 'clay' as const, rough: 0.4 };
  pole(into, through([[t[0] - 0.12, 0.73, t[2] - 0.05], [t[0] - 0.12, 0.8, t[2] - 0.05]]), (u) => 0.05 + 0.055 * u, bowl, 0, { sides: 12, steps: 3 });
  // Onions, on a string, and a shawl on a nail.
  for (let i = 0; i < 7; i++) {
    const c = f.at(b + 0.55 + (i % 2) * 0.07, 1.95 - i * 0.11, 0.1);
    pole(into, through([[c[0], c[1] - 0.05, c[2]], [c[0], c[1] + 0.05, c[2]]]), (u) => 0.02 + 0.04 * Math.sin(Math.PI * u), { ...rock('ginger', 0.8), layer: 'clay', rough: 0.4 }, 0, { sides: 8, steps: 5, seed: i });
  }
};

/** The door itself, hung at nought and opening inwards: it reaches out along x. */
export const cottageDoor: Thin = (into, plain) => {
  const w = DOOR.wide - 0.03;
  if (plain) return crate(into, 0, w, 0.04, DOOR.high - 0.03, -0.03, 0.03);
  const f = faceOf(0, 0, w, 0);
  planks(into, f, 0, w, 0.05, () => DOOR.high - 0.03, 4, MADDER, { seed: 8, thick: 0.045 });
  const b = faceOf(w, 0, 0, 0);
  for (const y of [0.35, 1.3]) beam(into, b, [0.04, y], [w - 0.04, y], 0.14, { proud: 0.07, thick: 0.05, skin: tinted(MADDER, 0.7), seed: y });
  pole(into, through([f.at(w - 0.1, 0.96, 0.04), f.at(w - 0.1, 0.94, 0.09), f.at(w - 0.17, 0.93, 0.095)]), () => 0.012, metal('ironWorn', 1.2), 0, { sides: 5, steps: 5 });
};

/** Room for two to sit outside in the morning. */
export const bench: Thin = (into, plain) => {
  const { u, v, high } = BENCH;
  if (plain) return crate(into, u - 0.17, u + 0.17, 0, high, v - 0.78, v + 0.78);
  board(into, [u, high - 0.03, v - 0.82], [u + 0.01, high - 0.025, v + 0.82], [1, 0, 0], 0.34, 0.06, GREY, { seed: 5, steps: 6 });
  for (const m of [-1, 1]) cobble(into, [u, 0.17, v + m * 0.55], [0.15, 0.2, 0.14], rock('stone', 0.82), { seed: m + 3, turn: [0, m * 0.2, 0.04] });
};

// ---------------------------------------------------------------- the quay

const quayFace = (): Face => faceOf(quayAt(-7.4), -7.4, quayAt(V), V);

export const quay: Thin = (into, plain) => {
  const d = DOCK;
  const bed = WET - 0.65;
  const f = quayFace();
  const at = (v: number): number => ((v + 7.4) / (V + 7.4)) * f.long;
  const [n0, n1] = [at(d.v0), at(d.v1)];
  if (plain) {
    // Only what stands up throws anything: the rail, and whoever leans on it.
    for (const [a, b, c, e] of [[-10.1, STEPS.u1, d.v0 - 0.12, d.v0 - 0.04], [-10.1, d.u1, d.v1 + 0.06, d.v1 + 0.14]] as const) crate(into, a, b, 0.72, 0.8, c, e);
    return;
  }
  // The edge of the square, down to the water.
  for (const [s0, s1, seed] of [[0, n0 - 0.1, 1], [n1 + 0.1, f.long, 2]] as const) {
    masonry(into, f, { s0, s1, y0: bed, y1: 0, size: 1.3, seed: 200 + seed, green: 0.2, tide: WET + 0.3 });
    coping(into, f, s0, s1, 0.0, { wide: 0.62, thick: 0.1, seed: 11 + seed, long: 0.85, off: -0.22 });
  }
  // The bite: two long arms, and the end of it.
  const nose = 0.36;
  const arms: [Face, number, number, number][] = [
    [faceOf(-10.2, d.v0, d.u1, d.v0), nose, 0, 3],
    [faceOf(d.u1, d.v1, -10.2, d.v1), 0, nose, 4],
    [faceOf(d.u1, d.v0, d.u1, d.v1), 0, 0, 5],
    // The outsides of the arms.
    [faceOf(quayAt(d.v0) + 0.2, d.v0 - 0.5, -10.2, d.v0 - 0.5), 0, nose, 6],
    [faceOf(-10.2, d.v1 + 0.5, quayAt(d.v1) + 0.2, d.v1 + 0.5), nose, 0, 7],
  ];
  // And their ends, which are what gets hit: one big stone on top of another, right across.
  for (const [v, seed] of [[d.v0 - 0.5, 8], [d.v1, 9]] as const) {
    const g = faceOf(-10.2, v, -10.2, v + 0.5);
    crate(into, -10.16, -10.2 + nose + 0.1, bed, -0.06, v + 0.04, v + 0.46, rock('stoneDark', 0.5), 0.5);
    for (let y = bed, i = 0; y < -0.1; i++) {
      const h = Math.min(span(seed * 31 + i, 0.27, 0.36), Math.max(0.2, -0.04 - y));
      const wet = y + h / 2 < WET + 0.3 ? 0.55 : 1;
      cobble(into, g.at(0.25, y + h / 2, -nose / 2 + 0.03), [0.31, (h / 2) * 1.32, nose / 2 + 0.05], tinted(RIVER, span(seed * 7 + i, 0.72, 1.12) * wet, span(seed + i * 3, -0.06, 0.08)), {
        turn: [span(seed + i, -0.03, 0.03), g.yaw + span(seed + i * 5, -0.05, 0.05), span(seed + i * 9, -0.04, 0.04)],
        seed: seed * 50 + i,
        sides: ['front', 'left', 'right'],
        moss: { skin: felted('moss', 0.6), at: (p) => 1.4 * noise3(p[0] * 1.9 + seed, p[1] * 2.4, p[2] * 1.9) - 0.2 + (p[1] < WET + 0.8 ? 0.5 : 0) },
      });
      y += h;
    }
  }
  for (const [g, s0, off, seed] of arms) masonry(into, g, { s0, s1: g.long - off, y0: bed, y1: 0, size: 1.15, seed: 200 + seed, green: 0.2, tide: WET + 0.3, trim: true });
  coping(into, faceOf(-10.24, d.v0 - 0.24, d.u1, d.v0 - 0.24), 0, d.u1 + 10.24, 0.0, { wide: 0.58, thick: 0.1, seed: 21, long: 0.8 });
  coping(into, faceOf(-10.24, d.v1 + 0.24, d.u1, d.v1 + 0.24), 0, d.u1 + 10.24, 0.0, { wide: 0.58, thick: 0.1, seed: 22, long: 0.8 });
  coping(into, faceOf(d.u1 + 0.22, d.v0 + d.landing, d.u1 + 0.22, d.v1), 0, d.v1 - d.v0 - d.landing, 0.0, { wide: 0.5, thick: 0.1, seed: 23, long: 0.7 });
  // Down to the landing.
  const low = d.floor - SQUARE;
  const { u0, u1, n } = STEPS;
  const inner = d.v0 + d.landing;
  for (let k = 0; k < n; k++) {
    const y = low + ((k + 1) / n) * -low;
    const u = u0 + ((k + 0.5) / n) * (u1 - u0);
    // Packed underneath with whatever was left over, so that there is no looking through it.
    crate(into, u - (u1 - u0) / n / 2 - 0.02, u1, bed, y - 0.13, d.v0, inner, rock('stoneDark', 0.55), 0.55);
    // Each of them has a dip in the middle from four hundred years of herring.
    for (let i = 0; i < 2; i++) cobble(into, [u + 0.02, y - 0.14, d.v0 + 0.34 + i * 0.66], [(u1 - u0) / n / 2 + 0.09, 0.15, 0.36], tinted(rock('stone', 0.85), span(k * 3 + i, 0.75, 1.15) * (y < WET + 0.7 ? 0.62 : 1)), { sides: ['top', 'left', 'front', 'back', 'right'], seed: k + i * 7, turn: [0, span(k + i, -0.03, 0.03), span(k * 2 + i, -0.02, 0.02)], fine: true });
  }
  const side = faceOf(-9.4, inner, u0, inner);
  masonry(into, side, { s0: 0, s1: side.long, y0: bed, y1: low + 0.3, top: (s) => (-9.4 + s > d.slip ? low + 0.32 : low + 0.32 - (d.slip + 9.4 - s) * 0.9), size: 1, seed: 211, crown: true, ends: ['back', 'left', 'right'], green: 0.25, tide: WET + 0.4 });
  const stair = faceOf(u0, inner + 0.12, u1, inner + 0.12);
  masonry(into, stair, { s0: 0, s1: u1 - u0, y0: bed, y1: 0.12, size: 1, seed: 212, green: 0.15, tide: WET + 0.4 });
  masonry(into, faceOf(u1, inner - 0.06, u0, inner - 0.06), { s0: 0, s1: u1 - u0, y0: low, y1: 0.12, size: 0.95, seed: 213, green: 0.05 });
  coping(into, faceOf(u0, inner + 0.03, u1 + 0.2, inner + 0.03), 0, u1 - u0 + 0.2, 0.16, { wide: 0.32, thick: 0.08, seed: 24, long: 0.7 });
  // A rail to lean on, round the edge of it: posts, and a rope that everybody ties things to.
  const run = (pts: readonly (readonly [number, number])[], seed: number): void => {
    pts.forEach(([u, v], i) => {
      board(into, [u, -0.05, v], [u + span(seed + i, -0.03, 0.03), 0.92, v + span(seed + i + 5, -0.03, 0.03)], [1, 0, 0], 0.13, 0.12, GREY, { seed: seed + i, steps: 3 });
      const q = pts[i + 1];
      if (!q) return;
      board(into, [u, 0.8, v], [q[0], 0.8, q[1]], UP, 0.1, 0.055, GREY, { seed: seed + i + 20, steps: 4 });
      const sag = (t: number): P3 => [u + (q[0] - u) * t, 0.46 - 0.09 * Math.sin(Math.PI * t), v + (q[1] - v) * t];
      pole(into, sag, () => 0.017, ROPE, 0, { sides: 5, steps: 6, seed: i });
    });
  };
  run([[-10.0, d.v0 - 0.08], [-8.6, d.v0 - 0.08], [-7.2, d.v0 - 0.08], [-5.8, d.v0 - 0.08], [-4.2, d.v0 - 0.08]], 300);
  run([[-10.0, d.v1 + 0.1], [-8.5, d.v1 + 0.1], [-7.0, d.v1 + 0.1], [-5.4, d.v1 + 0.1], [-3.85, d.v1 + 0.1], [-3.85, 1.0], [-3.85, -0.3]], 320);
};

/** What is meant to go up and down in the mouth of the dock: oak bars with iron on their feet. Its own foot is at nought. */
/** The flat part at the bottom, where the boats are unloaded, which has never been asked to hold up a church. */
export const landing: Thin = (into, plain) => {
  if (plain) return;
  const d = DOCK;
  const low = d.floor - SQUARE;
  crate(into, d.slip - 0.1, STEPS.u0 + 0.1, WET - 0.65, low - 0.14, d.v0, d.v0 + d.landing, rock('stoneDark', 0.5), 0.55);
  for (let i = 0; i < 10; i++) {
    const u = -8.95 + (i % 5) * 0.56 + 0.2;
    const y = u > d.slip ? low : low + ((WATER + 0 - d.floor) * (d.slip - u)) / 0.75;
    cobble(into, [u, Math.max(low - 1.1, y) - 0.11, d.v0 + 0.34 + Math.floor(i / 5) * 0.66], [0.31, 0.13, 0.36], tinted(rock('stone', 0.6), span(i + 40, 0.75, 1.15)), { sides: ['top', 'front', 'left', 'right'], seed: i + 40, turn: [0, 0, u > d.slip ? 0 : 0.55] });
  }
};

export const portcullis: Thin = (into, plain) => {
  const { u, v0, v1 } = PORT;
  const high = 1.0 - (WET + PORT.stuck) + 0.75;
  if (plain) {
    for (let i = 0; i < 7; i++) crate(into, u - 0.04, u + 0.04, 0, high, v0 + 0.14 + (i * (v1 - v0 - 0.28)) / 6 - 0.045, v0 + 0.14 + (i * (v1 - v0 - 0.28)) / 6 + 0.045);
    for (const y of [0.3, 0.95, 1.6]) crate(into, u - 0.03, u + 0.03, y, y + 0.1, v0, v1);
    return;
  }
  for (let i = 0; i < 7; i++) {
    const v = v0 + 0.14 + (i * (v1 - v0 - 0.28)) / 6;
    board(into, [u, 0.0, v], [u, high, v + span(i, -0.01, 0.01)], [0, 0, 1], 0.1, 0.09, tinted(OAK, 0.85), { seed: i, steps: 5 });
    pole(into, through([[u, 0.12, v], [u, 0.0, v], [u, -0.16, v]]), (t) => 0.06 * (1 - t) + 0.004, IRON, 0, { sides: 4, steps: 3 });
  }
  for (const y of [0.32, 0.98, 1.64]) for (const m of [-1, 1]) board(into, [u + m * 0.06, y, v0 + 0.02], [u + m * 0.06, y, v1 - 0.02], UP, 0.11, 0.05, tinted(OAK, 0.72), { seed: y * 5 + m, steps: 5 });
};

/** What it runs in, and the wheel that is meant to raise it. */
export const portFrame: Thin = (into, plain) => {
  const { u, v0, v1 } = PORT;
  if (plain) {
    for (const v of [v0 - 0.05, v1 + 0.05]) crate(into, u - 0.13, u + 0.13, WET - 0.4, 2.3, v - 0.1, v + 0.1);
    return crate(into, u - 0.13, u + 0.13, 2.12, 2.36, v0 - 0.4, v1 + 0.4);
  }
  for (const v of [v0 - 0.06, v1 + 0.06]) for (const m of [-1, 1]) board(into, [u + m * 0.13, WET - 0.7, v], [u + m * 0.13, 2.34, v], [0, 0, 1], 0.2, 0.11, OAK, { seed: v + m * 3, steps: 8 });
  for (const m of [-1, 1]) board(into, [u + m * 0.13, 2.26, v0 - 0.42], [u + m * 0.13, 2.28, v1 + 0.4], UP, 0.2, 0.12, OAK, { seed: 5 + m, steps: 6 });
  // The windlass.
  pole(into, through([[u, 2.42, v0 - 0.3], [u, 2.43, (v0 + v1) / 2], [u, 2.42, v1 + 0.3]]), () => 0.085, tinted(OAK, 1.1), 0, { sides: 9, steps: 6 });
  for (const v of [v0 + 0.5, v1 - 0.5]) {
    pole(into, (t) => [u + Math.cos(t * 25) * 0.1, 2.42 + Math.sin(t * 25) * 0.1, v - 0.12 + t * 0.24], () => 0.02, ROPE, 0, { sides: 5, steps: 40 });
    pole(into, through([[u + 0.1, 2.42, v], [u + 0.1, 1.6, v]]), () => 0.017, ROPE, 0, { sides: 5, steps: 4 });
  }
  const c: P3 = [u, 2.42, v1 + 0.42];
  for (let i = 0; i < 6; i++) {
    const a = (i / 6) * Math.PI * 2;
    pole(into, through([c, [c[0] + Math.cos(a) * 0.52, c[1] + Math.sin(a) * 0.52, c[2]]]), () => 0.022, GREY, 0, { sides: 5, steps: 2, seed: i });
  }
  pole(into, (t) => [c[0] + Math.cos(t * Math.PI * 2) * 0.4, c[1] + Math.sin(t * Math.PI * 2) * 0.4, c[2]], () => 0.026, OAK, 0, { sides: 6, steps: 22 });
};

/** The log that is in it, which came down on Tuesday and has not been anybody's job since. */
export const portLog: Thin = (into, plain) => {
  pole(into, through([[PORT.u - 1.5, WET + 0.12, 0.2], [PORT.u - 0.2, WET + 0.5, 0.75], [PORT.u + 0.9, WET + 0.95, 1.25]]), (u) => 0.21 - 0.07 * u + 0.02 * Math.sin(u * 20), timber('bark', 0.7), 0, { sides: plain ? 6 : 11, steps: 10, plain, seed: 5 });
  if (plain) return;
  for (const [a, b] of [[[PORT.u - 0.7, WET + 0.4, 0.6], [PORT.u - 0.85, WET + 1.05, 0.95]], [[PORT.u + 0.4, WET + 0.75, 1.0], [PORT.u + 0.35, WET + 1.25, 0.55]]] as [P3, P3][]) pole(into, through([a, b]), (u) => 0.07 - 0.045 * u, timber('bark', 0.7), 0, { sides: 6, steps: 4 });
};

/** Everybody's breakfast. The boat lies along x, with its middle at nought and the water at nought. */
export const breadBoat: Thin = (into, plain) => {
  const long = 2.3;
  const wide = (t: number): number => 0.78 * Math.max(0.02, 1 - Math.abs(t) ** 2.4) ** 0.62;
  const sheer = (t: number): number => 0.42 + 0.3 * t * t;
  const n = 14;
  const hull = timber('indigo', 0.8);
  const inside = tinted(GREY, 0.8);
  // Three strakes a side, each lapped over the one below it, and the same again from inside.
  for (const m of [-1, 1])
    for (let k = 0; k < 3; k++) {
      const row = (j: number, a: number, inner: boolean): P3 => {
        const t = -1 + (2 * j) / n;
        const u = (k + a) / 3;
        const y = -0.3 + (sheer(t) + 0.3) * u;
        const w = wide(t) * (0.45 + 0.55 * u ** 0.6) + (inner ? -0.05 : a === 0 ? 0.028 : 0);
        return [t * long * (0.9 + 0.1 * u), y, m * w];
      };
      for (let j = 0; j < n; j++) {
        const out: [P3, P3, P3, P3] = [row(j, 0, false), row(j + 1, 0, false), row(j + 1, 1, false), row(j, 1, false)];
        const ins: [P3, P3, P3, P3] = [row(j + 1, 0, true), row(j, 0, true), row(j, 1, true), row(j + 1, 1, true)];
        const tone = span(k * 3 + m, 0.8, 1.15) * (k === 2 ? 1.25 : 1);
        quad(into, m > 0 ? out : (out.reverse() as [P3, P3, P3, P3]), [0, 0.25, m], { ...(k === 2 ? timber('goldDeep', 0.8) : hull), way: [1, 0, 0] }, { tone, shade: 0.9 });
        if (!plain) quad(into, m > 0 ? ins : (ins.reverse() as [P3, P3, P3, P3]), [0, 0.5, -m], { ...inside, way: [1, 0, 0] }, { tone, shade: 0.55 });
      }
    }
  if (plain) return;
  // Boards to stand on, which are above the river, because the river can't tell the inside of a boat from the outside.
  const deck = 0.075;
  const edge = (t: number, m: number): P3 => {
    const u = (deck + 0.3) / (sheer(t) + 0.3);
    return [t * long * (0.9 + 0.1 * u), deck, m * (wide(t) * (0.45 + 0.55 * u ** 0.6) + 0.004)];
  };
  for (let j = 0; j < n; j++) {
    const [a, b] = [-1 + (2 * j) / n, -1 + (2 * (j + 1)) / n];
    quad(into, [edge(a, 1), edge(b, 1), edge(b, -1), edge(a, -1)], UP, { ...inside, way: [1, 0, 0] }, { tone: span(j + 71, 0.82, 1.12), shade: 0.62 });
  }
  for (const m of [-1, 1]) pole(into, (u) => { const t = -1 + 2 * u; return [t * long, sheer(t), m * wide(t)]; }, () => 0.035, tinted(OAK, 1.1), 0, { sides: 6, steps: 18, seed: m });
  for (const m of [-1, 1]) board(into, [m * long * 0.97, -0.25, 0], [m * long * 1.05, sheer(1) + 0.16, 0], [1, 0, 0], 0.11, 0.09, OAK, { seed: m, steps: 4 });
  for (const x of [-1.05, 1.2]) board(into, [x, 0.24, -0.7], [x, 0.24, 0.7], [1, 0, 0], 0.24, 0.05, GREY, { seed: x, steps: 3 });
  // Loaves, in rows, under a cloth that doesn't cover them.
  const crust = { ...rock('goldDeep', 0.86), layer: 'clay' as const, rough: 0.8, fuzz: 0.2 };
  const flour = { ...rock('oatPale', 0.95), layer: 'clay' as const, rough: 0.95 };
  const loaf = (x: number, y: number, z: number, turn: number, i: number): void => {
    const [cx, cz] = [Math.cos(turn), -Math.sin(turn)];
    const at = (a: number, up: number, b: number): P3 => [x + a * cx - b * cz, y + up, z + a * cz + b * cx];
    pole(into, (u) => at(-0.17 + 0.34 * u, 0.075, 0), (u) => 0.088 * Math.sin(clamp(u, 0, 1) * Math.PI) ** 0.42 + 0.003, tinted(crust, span(i + 60, 0.68, 1.12)), 0, { sides: 9, steps: 8, seed: i });
    for (const a of [-0.085, 0, 0.085]) pole(into, through([at(a - 0.035, 0.143, 0.05), at(a, 0.169, 0), at(a + 0.035, 0.148, -0.045)]), (u) => 0.013 * Math.sin(clamp(u, 0, 1) * Math.PI) ** 0.5 + 0.001, flour, 0, { sides: 4, steps: 4 });
  };
  // As many as go in side by side, and then the ones there wasn't room for.
  for (let i = 0; i < 15; i++) loaf(-0.62 + Math.floor(i / 3) * 0.36, deck, -0.38 + (i % 3) * 0.38 + span(i, -0.02, 0.02), span(i + 9, -0.16, 0.16), i);
  for (let i = 0; i < 6; i++) loaf(-0.44 + Math.floor(i / 2) * 0.38 + span(i + 5, -0.03, 0.03), deck + 0.135, -0.19 + (i % 2) * 0.38, 1.57 + span(i + 3, -0.3, 0.3), i + 20);
};
