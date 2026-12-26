// The top of the hill: the rock on either side of it, the hut he used to live in, and three houses behind him.
//
// The rock is made where it stands, in the pass's own measure: x is how far on, z how far to the right, and y is
// y. Everything else has its foot at nought and its front towards z, like everything else.

import { noise3 } from '../render/noise.ts';
import { DRAY, FACE, FOLD, HEM, HUT, LEDGES, NORTH, OLD_GATE, gap, ridgeAt, uplandY } from '../sim/upland.ts';
import { blend, drum, egg, limb, lump, ring, rough, slab, smax, without, type Field, type Lump, type P3, type Rgb, type Skin } from './kit.ts';
import { DARK, GREY, OAK, UP, beam, casement, coping, crate, faceOf, lime, masonry, planks, quad, span, tinted } from './mason.ts';
import { fieldOf, type Skinned } from './mesh.ts';
import { letters } from './sign.ts';
import { felted, glass, leather, metal, rock, straws, timber, wool } from './skins.ts';
import { straw } from './straw.ts';
import { board, cobble, coin, cord, pole, through, thrown } from './sweep.ts';
import { cot, wheel } from './thrums.ts';

type Thin = (into: Skinned, plain: boolean) => void;
const TAU = Math.PI * 2;
const mix = (a: number, b: number, t: number): number => a + (b - a) * t;
const smooth = (t: number): number => {
  const k = Math.min(1, Math.max(0, t));
  return k * k * (3 - 2 * k);
};
const flat = (s: Skin): Skin => ({ ...s, layer: 'clay', scale: 1 });

// ---------------------------------------------------------------- rock

/** The ground at the foot of it, all the way along. */
const footings = (q: number): ((s: number) => number) => {
  const list: number[] = [];
  for (let s = -30; s <= 22; s += 0.5) {
    const p = gap(s, q);
    list.push(uplandY(p.x, p.z));
  }
  return (s) => {
    const k = Math.min(list.length - 1.001, Math.max(0, (s + 30) / 0.5));
    const i = Math.floor(k);
    return mix(list[i] as number, list[i + 1] as number, k - i);
  };
};
/** How high it goes, which is never the same for two paces together. */
const crown = (s: number, foot: number, seed: number): number => foot + 12.2 * ridgeAt(s) + (1.5 * noise3(s * 0.19, seed, 1) + 0.8 * noise3(s * 0.5, seed, 4)) * ridgeAt(s) ** 0.5;

const STONE: Skin = { ...rock('stone', 0.92), scale: 1.25, rough: 0.96 };
const MOSS: Skin = { ...felted('moss', 0.72), scale: 1.6 };
/** Old rock is a different colour wherever it is a different shape. */
export const weathered = (p: P3, n: P3, c: [number, number, number]): void => {
  const bed = noise3(p[0] * 0.1, p[1] * 0.9 + p[0] * 0.08, p[2] * 0.2 + 4);
  // Where the wet comes down it, it is black, and always in the same places.
  const wet = Math.max(0, noise3(p[0] * 0.55 + 3, p[1] * 0.05, p[2] * 0.4) - 0.12) * (1 - Math.abs(n[1]));
  const k = (1 + 0.2 * bed) * (0.82 + 0.2 * Math.max(-0.4, n[1])) * (0.94 + 0.2 * noise3(p[0] * 0.8, p[1] * 0.8, p[2] * 0.8)) * (1 - 1.1 * wet);
  const warm = 0.05 * noise3(p[0] * 0.21 + 7, p[1] * 0.3, p[2] * 0.21);
  c[0] *= k * (1 + warm);
  c[1] *= k;
  c[2] *= k * (1 - warm);
};
/** It grows wherever there is something to stand on, and gives up on the way down from there. */
const mossy = (d: Field, much: number, seed: number): Field => (x, y, z) => {
  const over = d(x, y + 0.42, z);
  return Math.max(d(x, y, z) - 0.2, 0.26 - over) + 0.13 * noise3(x * 1.5, y * 1.1 + seed, z * 1.5) - much;
};

/** One of the slabs it is all stacked up out of. Rain has had the corners off. */
const block = (c: P3, half: P3, turn: P3, n: number, round = 0.5): Lump => {
  const d = slab(c, half, Math.min(...half) * round, turn);
  const [reach, a, b] = [Math.hypot(...half) + 0.7, 0.16 * Math.min(1, half[1] * 1.5), 0.045];
  return lump(
    (x, y, z) => {
      const e = d(x, y, z);
      if (e > reach) return e;
      return e + a * noise3(x * 0.62 + n, y * 0.9, z * 0.62) + b * noise3(x * 2.2, y * 2.6 + n, z * 2.2);
    },
    0,
    { ...STONE, color: STONE.color.map((v, i) => v * span(n * 1.7, 0.8, 1.16) * (1 + (i - 1) * span(n * 2.3, -0.05, 0.03))) as unknown as Rgb },
    0.05,
  );
};

/**
 * Course upon course of it, each one a bit thicker or thinner than the last, all of them leaning the same way,
 * because once they were lying down. Nothing goes higher than it is told to.
 */
function stacked(o: { s0: number; s1: number; seed: number; out: 1 | -1; face: (s: number, y: number) => number; foot: (s: number) => number; top: (s: number) => number; not?: (s: number, y: number) => boolean }): Lump[] {
  const l: Lump[] = [];
  let n = o.seed * 97;
  let y = Math.min(o.foot(o.s0), o.foot(o.s1)) - 0.9;
  const lean = 0.045;
  for (let row = 0; y < 18; row++) {
    const h = span(o.seed + row * 3.1, 0.62, 1.7) * (row % 4 === 2 ? 0.6 : 1);
    let s = o.s0 - span(o.seed + row, 0, 2.4);
    while (s < o.s1) {
      n++;
      const wide = h * span(n, 1.35, 3.4);
      const [mid, c] = [s + wide / 2, y + h / 2 + lean * (s + wide / 2)];
      s += wide;
      if (c + h / 2 < o.foot(mid) - 0.25 || c + h * 0.2 > o.top(mid) || o.not?.(mid, c)) continue;
      // How far out this one is standing, and it is never quite square to anybody.
      const at = o.face(mid, c) + o.out * (span(n + 400, -0.45, 0.16) + 0.12 * noise3(mid * 0.3, c * 0.4, o.seed));
      const deep = 2.1;
      l.push(block([mid, c, at + o.out * -deep], [wide / 2 - 0.02, h / 2 - 0.01, deep], [span(n + 7, -0.035, 0.035), span(n + 11, -0.1, 0.1), -lean + span(n + 13, -0.03, 0.03)], n, 0.62));
    }
    y += h;
  }
  // And there is nothing between any of them but more of the same.
  const { face, top, out } = o;
  l.push(lump((s, y, q) => Math.max((q - face(s, y)) * out + 0.62, (y - top(s) + 0.75) * 0.7) * 0.8, 0, { ...STONE, color: STONE.color.map((v) => v * 0.72) as unknown as Rgb }, 0.05));
  return l;
}

/** To the left. A bit of it, behind his lantern, came away all in one piece once, and is as flat as a wall. */
export const northCrag = (): Lump[] => {
  const foot = footings(NORTH + 0.9);
  const g = foot(FACE.s);
  const face = (s: number, y: number): number => NORTH + 0.12 - 0.13 * Math.max(0, y - foot(s));
  // Whatever it came away from is still leaning on the end of it, and there is a course or two along the top.
  const leaning = (s: number): number => g + FACE.top + 1.1 - 1.75 * Math.max(0, Math.abs(s - FACE.s) - FACE.half + 0.2);
  const l = stacked({ s0: -26, s1: 17.5, seed: 3, out: 1, face, foot, top: (s) => Math.max(crown(s, foot(s), 2.2), leaning(s)), not: (s, y) => Math.abs(s - FACE.s) < FACE.half - 0.5 && y < g + FACE.top - 0.9 });
  // There are two cracks in it, and it is waiting.
  const { half, top, s: mid, q: at } = FACE;
  l.push(lump((s, y, q) => {
    const [a, b] = [s - mid, y - g];
    const edge = Math.max(Math.abs(a + 0.4 * noise3(b * 0.5, 3, 1)) - half - 0.2, b - top - 0.2 - 0.55 * noise3(a * 0.4, 8, 2));
    const crack = (off: number): number => 0.09 * smooth(1 - Math.abs(off) / 0.24);
    const cut = crack(b - 4.7 - 0.16 * a - 0.35 * noise3(a * 0.5, 1, 7)) + crack(a - 1.5 + 0.12 * b - 0.3 * noise3(b * 0.6, 4, 7)) * smooth((b - 4.4) / 0.6);
    return smax(q - at + cut + 0.05 * noise3(a * 0.4, b * 0.4, 3) + 0.02 * noise3(a * 1.7, b * 1.7, 5), edge, 0.5) * 0.85;
  }, 0, { ...STONE, color: STONE.color.map((v) => v * 1.06) as unknown as Rgb }, 0.04));
  const all = fieldOf(l);
  return [...l, lump(mossy(all, 0.1, 3), 0, MOSS, 0.02, { dab: true })];
};
/** To the right. Goats have been up it, and before the goats there was water, and that is how there come to be steps. */
export const southCrag = (): Lump[] => {
  const foot = footings(6.2);
  const near = (s: number): number => mix(7.5, 10.2, smooth((17.6 - Math.abs(s)) / 3));
  const l = stacked({ s0: -26, s1: 17.5, seed: 21, out: -1, face: (s, y) => near(s) + 0.14 * Math.max(0, y - foot(s)), foot, top: (s) => crown(s, foot(s), 6.4) });
  let n = 900;
  for (const e of LEDGES) {
    const [mid, half] = [(e.s0 + e.s1) / 2, (e.s1 - e.s0) / 2 + 0.1];
    const [q0, q1] = [e.q0 + 0.02, e.q1 + 0.6];
    // The lid of it, which is what everybody stands on, and is flat.
    const thick = 0.3;
    const d = slab([mid, e.y - thick, (q0 + q1) / 2], [half, thick, (q1 - q0) / 2], 0.13);
    const seed = ++n;
    l.push(lump((x, y, z) => Math.max(d(x, y, z) + 0.1 * noise3(x * 0.9 + seed, y, z * 0.9) * smooth((e.y - 0.06 - y) / 0.2) + 0.012 * noise3(x * 3, y * 3, z * 3 + seed), y - e.y), 0, { ...STONE, color: STONE.color.map((v) => v * span(seed, 0.98, 1.16)) as unknown as Rgb }, 0.04));
    // And what is holding it up.
    let y = e.y - thick * 2;
    while (y > foot(mid) - 0.6) {
      const h = Math.min(y - foot(mid) + 0.9, span(++n, 0.6, 1.25));
      let s = e.s0 - 0.05;
      while (s < e.s1 - 0.1) {
        n++;
        let wide = Math.min(h * span(n, 1.2, 2.8), e.s1 + 0.05 - s);
        if (e.s1 - s - wide < 0.7) wide = e.s1 + 0.05 - s;
        const front = q0 + span(n + 60, 0.06, 0.5);
        l.push(block([s + wide / 2, y - h / 2, front + 1.6], [wide / 2 - 0.01, h / 2 + 0.01, 1.6], [span(n + 7, -0.03, 0.03), span(n + 11, -0.09, 0.09), span(n + 13, -0.04, 0.04)], n, 0.55));
        s += wide;
      }
      y -= h;
    }
    l.push(lump(slab([mid, (e.y + foot(mid)) / 2 - 0.5, (q0 + q1) / 2 + 0.62], [half - 0.22, (e.y - foot(mid)) / 2 + 0.3, (q1 - q0) / 2], 0.1), 0, { ...STONE, color: STONE.color.map((v) => v * 0.72) as unknown as Rgb }, 0.05));
  }
  const all = fieldOf(l);
  return [...l, lump(mossy(all, 0.1, 8), 0, MOSS, 0.02, { dab: true })];
};
export const NORTH_ROOM = { min: [-26.5, -0.8, -11.4] as P3, max: [18, 18.5, -5.6] as P3 };
export const SOUTH_ROOM = { min: [-26.5, -0.8, 5.4] as P3, max: [18, 19.5, 14.2] as P3 };

/** What has come off it since: one lying on another, and grass on both of them. */
export const boulders = (seed: number): Lump[] => {
  const l: Lump[] = [];
  const big = (c: P3, half: P3, turn: P3, n: number): void => {
    const one = rough(slab(c, half, Math.min(...half) * 0.62, turn), (x, y, z) => 0.075 * noise3(x * 1.7 + n, y * 1.7, z * 1.7) + 0.02 * noise3(x * 5, y * 5, z * 5 + n));
    l.push(lump(one, 0, { ...STONE, color: STONE.color.map((v) => v * span(n, 0.86, 1.12)) as unknown as Rgb }, 0.03));
    l.push(lump(mossy(one, -0.03, n), 0, MOSS, 0.02, { dab: true }));
  };
  big([0, 0.42, 0], [span(seed, 0.8, 1.15), 0.62, span(seed + 1, 0.62, 0.9)], [0.12, span(seed + 2, 0, 3), 0.1], seed + 3);
  big([span(seed + 4, 0.7, 1.0), 0.2, span(seed + 5, -0.5, 0.6)], [0.48, 0.36, 0.42], [0.1, span(seed + 6, 0, 3), -0.2], seed + 7);
  big([span(seed + 8, -0.9, -0.6), 0.1, span(seed + 9, -0.7, 0.4)], [0.36, 0.26, 0.4], [-0.1, span(seed + 10, 0, 3), 0.1], seed + 11);
  return l;
};

/** Everybody who has ever got up here has put one on it. */
export const cairn: Thin = (into, plain) => {
  if (plain) return thrown(into, [[0.62, -0.1], [0.5, 0.35], [0.3, 0.8], [0.14, 1.12], [0, 1.2]], STONE, { plain: true, sides: 6 });
  let n = 0;
  for (let j = 0; j < 6; j++) {
    const r = 0.52 * (1 - j / 6.6);
    const many = Math.max(1, Math.round(r * 13));
    for (let i = 0; i < many; i++) {
      const a = (i / many) * TAU + j * 1.1;
      const k = span(++n, 0.85, 1.25);
      cobble(into, [Math.sin(a) * r, 0.06 + j * 0.2, Math.cos(a) * r], [0.2 * k, 0.12 * k, 0.155 * k], tinted(rock('stone', 0.95), span(n + 40, 0.8, 1.2)), { turn: [span(n, -0.2, 0.2), a, span(n + 9, -0.2, 0.2)], seed: n, sides: ['front', 'top', 'left', 'right'], fine: false });
    }
  }
  cobble(into, [0.01, 1.26, 0], [0.13, 0.1, 0.11], rock('stonePale', 1.05), { turn: [0.1, 0.4, 0.12], seed: 77, fine: true });
};

// ---------------------------------------------------------------- where he used to live

const BONE = { ...leather('oatPale', 0.9), rough: 0.5, scale: 3 };
/** From before he was any trouble to anybody. Whatever had them had finished with them. */
export function antlers(into: Skinned, at: P3, wide: number, high: number, plain: boolean): void {
  for (const m of [-1, 1]) {
    const beam_ = through([[at[0] + m * 0.07, at[1], at[2] + 0.05], [at[0] + m * wide * 0.52, at[1] + high * 0.16, at[2] + 0.2], [at[0] + m * wide * 0.92, at[1] + high * 0.5, at[2] + 0.2], [at[0] + m * wide * 0.9, at[1] + high * 0.84, at[2] + 0.1], [at[0] + m * wide * 0.7, at[1] + high, at[2] + 0.06]]);
    pole(into, beam_, (u) => 0.034 * (1 - u) ** 0.6 + 0.006, BONE, 0, { sides: plain ? 4 : 8, steps: plain ? 5 : 20, plain, seed: m + 3 });
    for (const [u, long, lean, on] of [[0.12, 0.32, 0.5, 0.75], [0.34, 0.36, 0.1, 0.45], [0.56, 0.34, -0.25, 0.25], [0.74, 0.26, -0.45, 0.1]] as const) {
      const a = beam_(u);
      pole(into, through([a, [a[0] + m * lean * long * 0.5, a[1] + long * 0.5, a[2] + on * long * 0.7], [a[0] + m * lean * long * 0.6, a[1] + long, a[2] + on * long * 0.6]]), (v) => 0.022 * (1 - v) ** 0.7 + 0.004, BONE, 0, { sides: plain ? 3 : 7, steps: plain ? 2 : 8, plain, seed: u });
    }
  }
}

/** One room, and he could touch all of it at once. Out of whatever was lying about, with some of the hill put back on top. */
export const hut: Thin = (into, plain) => {
  const [hx, hz, eave, ridge] = [HUT.hs, HUT.hq, 1.62, 2.4];
  const four = [faceOf(-hx, hz, hx, hz), faceOf(hx, hz, hx, -hz), faceOf(hx, -hz, -hx, -hz), faceOf(-hx, -hz, -hx, hz)] as const;
  const up = (s: number): number => eave + (ridge - eave) * Math.max(0, 1 - Math.abs(s / (hx * 2) - 0.5) * 2) ** 0.85;
  const top = (x: number): number => up(x + hx) + 0.12 - 0.05 * Math.cos(x * 1.4);
  if (plain) {
    crate(into, -hx, hx, -0.4, eave, -hz, hz);
    for (let i = 0; i < 4; i++) crate(into, mix(-hx - 0.15, -0.1, i / 4), mix(hx + 0.15, 0.1, i / 4), mix(eave - 0.05, ridge + 0.1, i / 4), mix(eave - 0.05, ridge + 0.1, (i + 1) / 4), -hz - 0.15, hz + 0.15);
    return antlers(into, [0, 2.08, hz + 0.06], 0.75, 0.92, true);
  }
  const door = { s: 0.72, wide: 0.72, high: 1.42 };
  four.forEach((f, i) => {
    const gable = i % 2 === 0;
    quad(into, [f.at(0, -0.4, -0.07), f.at(f.long, -0.4, -0.07), f.at(f.long, eave, -0.07), f.at(0, eave, -0.07)], f.n, rock('stoneDark', 0.3), { shade: 0.4 });
    if (gable) quad(into, [f.at(0, eave, -0.07), f.at(f.long, eave, -0.07), f.at(f.long * 0.55, ridge, -0.07), f.at(f.long * 0.45, ridge, -0.07)], f.n, rock('stoneDark', 0.3), { shade: 0.4 });
    masonry(into, f, { s0: 0, s1: f.long, y0: -0.35, y1: gable ? ridge : eave, top: gable ? up : undefined, size: 0.92, seed: 90 + i, green: 0.24, skip: (s, y, w) => i === 0 && y < door.high + 0.14 && Math.abs(s - door.s) < door.wide / 2 + w * 0.5 });
  });
  const f = four[0];
  // It opens inwards, because there is somebody sitting in the way.
  for (const m of [-1, 1]) beam(into, f, [door.s + m * (door.wide / 2 + 0.03), -0.1], [door.s + m * (door.wide / 2 + 0.02), door.high], 0.11, { proud: 0.05, thick: 0.16, skin: OAK, seed: m + 4 });
  beam(into, f, [door.s - 0.52, door.high + 0.08], [door.s + 0.56, door.high + 0.05], 0.16, { proud: 0.08, thick: 0.24, skin: OAK, seed: 8 });
  planks(into, f, door.s - door.wide / 2, door.s + door.wide / 2, 0.02, () => door.high, 3, tinted(timber('slate', 0.62), 1), { seed: 12, ledges: [0.35, 1.1], off: -0.1, straps: true });
  casement(into, f, 1.72, 1.12, 0.42, 0.4, { glow: 0, bars: [1, 0], seed: 14, sill: true });
  // What he wants for it. It was put up by the parish, and then he had it to himself.
  const [bs, by] = [1.56, 1.6];
  board(into, f.at(bs - 0.52, by + 0.05, 0.1), f.at(bs + 0.5, by + 0.02, 0.1), UP, 0.44, 0.035, tinted(GREY, 1.0), { steps: 3, seed: 16 });
  const chalk = flat(rock('linen', 1.08));
  letters(into, f, 'Toll: a penny', bs - 0.01, by + 0.085, 0.1, 0.128, chalk, 0.0075);
  letters(into, f, 'Ugly: two', bs - 0.01, by - 0.075, 0.1, 0.128, chalk, 0.0075);
  antlers(into, [0, 2.08, hz + 0.06], 0.75, 0.92, false);
  board(into, [-0.13, 2.02, hz + 0.06], [0.13, 2.03, hz + 0.06], UP, 0.24, 0.05, OAK, { steps: 2, seed: 21 });
  // Turf. It needs cutting.
  const sod: Skin = { ...felted('moss', 0.72), scale: 1.8 };
  const [n, m] = [15, 8];
  const base = into.position.length / 3;
  for (let i = 0; i <= n; i++)
    for (let j = 0; j <= m; j++) {
      const x = mix(-hx - 0.24, hx + 0.24, i / n);
      const z = mix(-hz - 0.2, hz + 0.2, j / m);
      const lip = Math.max(0, Math.abs(x) - hx * 0.9) * 0.8;
      const y = top(Math.max(-hx, Math.min(hx, x))) + 0.06 * noise3(x * 2.4, 3, z * 2.4) - lip * 1.1;
      const e = 0.05;
      const dx = (top(Math.max(-hx, Math.min(hx, x + e))) - top(Math.max(-hx, Math.min(hx, x - e)))) / (2 * e);
      const l = Math.hypot(dx, 1, 0.1 * z);
      into.position.push(x, y, z);
      into.normal.push(-dx / l, 1 / l, (0.1 * z) / l);
      const t = 0.82 + 0.3 * noise3(x * 1.7, 5, z * 1.7);
      into.color.push(sod.color[0] * t, sod.color[1] * t, sod.color[2] * t);
      into.surf.push(0, sod.scale, sod.rough, sod.fuzz);
      into.bake.push(0.9, 0);
      into.skinIndex.push(0, 0, 0, 0);
      into.skinWeight.push(1, 0, 0, 0);
    }
  for (let i = 0; i < n; i++)
    for (let j = 0; j < m; j++) {
      const a = base + i * (m + 1) + j;
      into.index.push(a, a + 1, a + m + 2, a, a + m + 2, a + m + 1);
    }
  for (let i = 0; i < 150; i++) {
    const a = i < 90 ? (i % 2 ? 1 : -1) * (hz + 0.17) : span(i + 7, -hz, hz);
    const x = span(i + 300, -hx - 0.2, hx + 0.2);
    const y = top(Math.max(-hx, Math.min(hx, x))) - Math.max(0, Math.abs(x) - hx * 0.9) * 0.88;
    const h = span(i + 480, 0.1, 0.26);
    const out = i < 90 ? Math.sign(a) * 0.1 : 0;
    straw(into, [[x, y - 0.05, a], [x + 0.02, y + h * 0.5, a + out * 0.6], [x + span(i, -0.08, 0.08), y + h * (i < 90 ? 0.55 : 1), a + out * 1.5]], [0, 0.6, Math.sign(a) || 1], 0.026, felted('moss', 0.85), span(i + 7, 0.7, 1.35), { end: 0.2 });
  }
  // A stone to sit on, from when he only needed the one.
  cobble(into, f.at(2.62, 0.2, 0.42), [0.27, 0.24, 0.24], rock('stone', 0.9), { seed: 31, turn: [0.05, 0.4, 0], fine: true });
};

/** There was a wall on either side of it once. Nobody took the gate, because of what it weighed. */
export const oldGate: Thin = (into, plain) => {
  const [half, high] = [OLD_GATE.half, OLD_GATE.high];
  const post = 0.21;
  for (const m of [-1, 1]) {
    const x = m * (half + post);
    if (plain) {
      crate(into, x - post, x + post, -0.4, high + 0.05, -post, post);
      continue;
    }
    const four = [faceOf(x - post, post, x + post, post), faceOf(x + post, post, x + post, -post), faceOf(x + post, -post, x - post, -post), faceOf(x - post, -post, x - post, post)];
    crate(into, x - post + 0.05, x + post - 0.05, -0.4, high - 0.1 - (m > 0 ? 0 : 0.32), -post + 0.05, post - 0.05);
    four.forEach((f, i) => masonry(into, f, { s0: 0, s1: f.long, y0: -0.35, y1: high - 0.03 - (m > 0 ? 0 : 0.32), size: 1.15, seed: 60 + i + m * 7, green: 0.2 }));
    cobble(into, [x, high + 0.06 - (m > 0 ? 0 : 0.32), 0], [post + 0.06, 0.1, post + 0.06], rock('stonePale', 0.85), { seed: 66 + m, fine: true });
    if (m > 0) cobble(into, [x, high + 0.3, 0], [0.16, 0.17, 0.16], rock('stonePale', 0.95), { seed: 68, fine: true });
    // What used to be the wall.
    for (let i = 0; i < 7; i++) cobble(into, [m * (half + 0.62 + i * 0.27), 0.42 - i * 0.075, span(i + m, -0.14, 0.14)], [0.24, 0.2 - i * 0.012, 0.2], tinted(rock('stone', 0.9), span(i + 70, 0.8, 1.15)), { seed: 70 + i + m, turn: [0, span(i, -0.4, 0.4), m * -0.2], moss: () => 0.35 });
  }
  // Down off one hinge, and rusted to the other.
  const iron = tinted(metal('iron', 1.35), 1, 0.16);
  const drop = (x: number): number => -0.028 * (x + half);
  const bar = (a: P3, b: P3, r: number, n: number): void => pole(into, through([a, b]), () => r, tinted(iron, span(n, 0.8, 1.2), span(n + 5, -0.02, 0.16)), 0, { sides: plain ? 4 : 7, steps: plain ? 1 : 3, plain, seed: n });
  for (const [y, r] of [[0.22, 0.024], [1.02, 0.02], [1.7, 0.024]] as const) bar([-half + 0.02, y + drop(-half), 0], [half - 0.04, y + drop(half), 0], r, y);
  const many = 9;
  for (let i = 0; i < many; i++) {
    const x = mix(-half + 0.05, half - 0.07, i / (many - 1));
    const tall = 1.78 + 0.2 * Math.sin((i / (many - 1)) * Math.PI);
    bar([x, 0.12 + drop(x), 0.004], [x, tall + drop(x), 0.004], i === 0 || i === many - 1 ? 0.026 : 0.0165, i + 3);
    if (!plain) pole(into, through([[x, tall + drop(x) - 0.01, 0.004], [x, tall + 0.05 + drop(x), 0.004], [x, tall + 0.15 + drop(x), 0.004]]), (u) => 0.03 * Math.sin(Math.min(1, 0.2 + u * 0.8) * Math.PI) + 0.002, iron, 0, { sides: 4, steps: 4, seed: i });
  }
  if (plain) return;
  // Whoever made it was pleased with it.
  for (let i = 0; i < many - 1; i++) {
    const x = mix(-half + 0.05, half - 0.07, (i + 0.5) / (many - 1));
    const s = i % 2 ? 1 : -1;
    pole(into, (u) => {
      const a = u * TAU * 1.35;
      const r = 0.092 * (1 - 0.72 * u);
      return [x + s * Math.cos(a) * r, 1.36 + drop(x) + Math.sin(a) * r * 1.25 - 0.02, 0.012];
    }, () => 0.0095, iron, 0, { sides: 5, steps: 16 });
  }
  for (const y of [0.3, 1.62]) coin(into, [-half - 0.02, y, 0.03], [0.4, 0, 1], 0.04, metal('ironWorn', 1.1), 0, 8);
  pole(into, through([[half - 0.03, 0.98 + drop(half), 0.03], [half + 0.03, 0.96 + drop(half), 0.05], [half + 0.1, 0.94, 0.03]]), () => 0.012, iron, 0, { sides: 5, steps: 4 });
  // Bindweed. It is the only thing that has gone through it for years.
  for (let i = 0; i < 26; i++) {
    const x = span(i + 90, -half, half);
    const y = span(i + 120, 0.05, 0.55) ** 1.2;
    straw(into, [[x, y, 0.02], [x + span(i, -0.05, 0.05), y + 0.09, 0.07], [x + span(i + 40, -0.09, 0.09), y + 0.1, 0.12]], [0, 0.3, 1], 0.035, felted('moss', 0.9), span(i, 0.7, 1.3), { end: 0.3 });
  }
};

/** Wool, going to be sold, and going to be told what is wrong with it. The horse has been taken round the other side of the hill to eat. */
export const drayWool = (): Lump[] => {
  const l: Lump[] = [];
  const sack = (c: P3, half: P3, n: number, turn: P3 = [0, 0, 0]): void => {
    const skin = wool(n % 3 === 0 ? 'oatPale' : 'oat', span(n, 0.78, 0.98));
    l.push(lump(rough(slab(c, half, Math.min(...half) * 0.72, turn), (x, y, z) => 0.03 * noise3(x * 3 + n, y * 4, z * 3) + 0.012 * noise3(x * 11, y * 9, z * 11 + n)), 0, { ...skin, scale: 3.2 }, 0.02));
    for (const m of [-1, 1]) l.push(lump(egg([c[0] + m * half[0] * 0.86, c[1] + half[1] * 0.75, c[2] + half[2] * 0.6], [0.09, 0.075, 0.08], [0, 0, m * 0.6]), 0, { ...skin, scale: 3.2 }, 0.05));
  };
  let n = 0;
  for (const [x, z] of [[-1.5, 0.52], [0, 0.54], [1.5, 0.5], [-1.48, -0.54], [0.03, -0.52], [1.46, -0.54]] as const) sack([x, 1.33, z], [0.76, 0.33, 0.53], ++n, [0, span(n, -0.04, 0.04), 0]);
  for (const [x, z] of [[-1.35, 0.0], [0.0, 0.02], [1.38, -0.02]] as const) sack([x, 1.88, z], [0.7, 0.315, 1.02], ++n, [0, span(n, -0.03, 0.03), 0]);
  return l;
};
export const dray: Thin = (into, plain) => {
  const [hx, hz, deck] = [DRAY.hs, DRAY.hq, 1.0];
  if (plain) {
    crate(into, -hx, hx, deck - 0.12, 2.12, -hz + 0.06, hz - 0.06);
    crate(into, hx, hx + 0.8, 0, DRAY.step, -0.6, 0.6);
    for (const x of [-1.5, 1.45]) for (const m of [-1, 1]) wheel(into, [m * (hz + 0.05), 0.55, x], 0.55, x + m, true, false, true);
    return;
  }
  const oak = timber('timberPale', 0.66);
  for (let i = 0; i < 7; i++) board(into, [-hx, deck, -hz + (i + 0.5) * (hz * 2 / 7)], [hx, deck + span(i, -0.01, 0.01), -hz + (i + 0.5) * (hz * 2 / 7)], [0, 0, 1], hz * 2 / 7 - 0.01, 0.05, tinted(oak, span(i + 3, 0.8, 1.15)), { steps: 5, seed: i });
  for (const x of [-1.9, -0.6, 0.7, 1.95]) board(into, [x, deck - 0.09, -hz], [x, deck - 0.09, hz], [1, 0, 0], 0.13, 0.12, DARK, { steps: 3, seed: x });
  for (const m of [-1, 1]) {
    board(into, [-hx, deck + 0.06, m * (hz - 0.02)], [hx, deck + 0.07, m * (hz - 0.02)], UP, 0.14, 0.05, tinted(DARK, 1.1), { steps: 5, seed: m });
    for (let i = 0; i < 5; i++) board(into, [-hx + 0.12 + i * 1.06, deck - 0.05, m * (hz + 0.02)], [-hx + 0.1 + i * 1.07, deck + 0.78, m * (hz + 0.12)], [1, 0, 0], 0.08, 0.055, oak, { steps: 3, seed: i + m });
    for (const x of [-1.5, 1.45]) {
      wheel(into, [m * (hz + 0.05), 0.55, x], 0.55, x + m, false, false, true);
      board(into, [x - 0.3, 0.72, m * (hz - 0.28)], [x + 0.3, 0.74, m * (hz - 0.28)], UP, 0.16, 0.12, DARK, { steps: 2, seed: x + m + 9 });
    }
    pole(into, through([[-hx + 0.1, 0.9, m * 0.44], [-hx - 0.7, 0.62, m * 0.42], [-hx - 1.75, 0.1, m * 0.36]]), (u) => 0.05 - 0.012 * u, oak, 0, { sides: 7, steps: 7, seed: m });
  }
  for (const x of [-1.5, 1.45]) pole(into, through([[x, 0.55, -hz], [x, 0.55, hz]]), () => 0.055, DARK, 0, { sides: 7, steps: 3 });
  // Rope over the lot, twice, and a knot that was somebody else's idea.
  for (const x of [-1.45, -0.1, 1.35]) cord(into, through([[x, deck + 0.05, hz + 0.05], [x + 0.03, 1.62, hz + 0.0], [x + 0.02, 2.14, hz * 0.82], [x, 2.215, 0], [x - 0.02, 2.14, -hz * 0.82], [x - 0.03, 1.62, -hz], [x, deck + 0.05, -hz - 0.05]]), 0.019, straws('oatDark', 0.8), 0, { turns: 26, steps: 60, strands: 2, sides: 5 });
  // The box they all get up on it by.
  const [x0, x1, h] = [hx + 0.02, hx + 0.8, DRAY.step];
  crate(into, x0 + 0.03, x1 - 0.03, 0, h - 0.05, -0.57, 0.57);
  for (const f of [faceOf(x0, 0.6, x1, 0.6), faceOf(x1, 0.6, x1, -0.6), faceOf(x1, -0.6, x0, -0.6)]) {
    for (let j = 0; j < 4; j++) beam(into, f, [0, 0.13 + j * 0.255], [f.long, 0.13 + j * 0.255 + span(j, -0.01, 0.01)], 0.235, { proud: 0.0, thick: 0.035, skin: tinted(oak, span(j + f.long * 9, 0.75, 1.15)), seed: j + 30, steps: 3 });
    for (const s of [0.06, f.long - 0.06]) beam(into, f, [s, 0], [s, h - 0.03], 0.09, { proud: 0.03, thick: 0.04, skin: DARK, seed: s, steps: 3 });
  }
  for (let j = 0; j < 4; j++) board(into, [x0, h - 0.02, -0.45 + j * 0.3], [x1 + 0.03, h - 0.02, -0.45 + j * 0.3], [0, 0, 1], 0.29, 0.04, tinted(oak, span(j + 50, 0.85, 1.15)), { steps: 2, seed: j });
  letters(into, faceOf(x1, 0.6, x1, -0.6), 'Wool', 0.6, 0.5, 0.17, 0.045, flat(rock('linen', 0.95)), 0.012);
};

/** Three legs, so that it will stand on anything. So will she. */
export const stool: Thin = (into, plain) => {
  const w = timber('timberPale', 0.8);
  thrown(into, [[0.05, 0.355], [0.185, 0.362], [0.2, 0.385], [0.19, 0.415], [0, 0.41]], w, { plain, sides: plain ? 7 : 18, seed: 3, wonky: 0.03 });
  for (let i = 0; i < 3; i++) {
    const a = i * 2.094 + 0.4;
    pole(into, through([[Math.sin(a) * 0.1, 0.37, Math.cos(a) * 0.1], [Math.sin(a) * 0.2, -0.06, Math.cos(a) * 0.2]]), (u) => 0.021 + 0.004 * u, w, 0, { sides: plain ? 4 : 7, steps: plain ? 1 : 3, plain, seed: i });
  }
};

// ---------------------------------------------------------------- behind him

const FADED = { slate: timber('slate', 0.62), moss: timber('sage', 0.6), rust: timber('rust', 0.62) } as const;
const peats = (into: Skinned, at: (s: number, y: number, d?: number) => P3, s0: number, s1: number, seed: number, plain: boolean): void => {
  const w = (s1 - s0) / 4;
  const skin = { ...felted('timber', 0.42), scale: 2.4 };
  for (let j = 0; j < (plain ? 1 : 5); j++) for (let i = 0; i < 4; i++) {
    if (j === 4 && i !== 1) continue;
    const c = at(s0 + w * (i + 0.5) + span(seed + i + j * 5, -0.02, 0.02), 0.08 + j * 0.15, 0.17);
    cobble(into, c, [w * 0.46, 0.07, 0.13], tinted(skin, span(seed + i * 3 + j, 0.75, 1.25)), { seed: seed + i + j * 7, plain, sides: ['front', 'top', 'left', 'right'], turn: [0, 0, 0] });
  }
};

/** Rushen's, by the well. */
export const hem0 = cot({
  id: 'hens', size: HEM.houses[0], eave: 1.95, ridge: 3.35, seed: 1210, coat: lime(0.9), door: { s: -0.6, skin: FADED.rust, high: 1.74, wide: 0.86 }, chimney: -1.75, sag: 0.24,
  front: [{ s: 0.95, wide: 0.52, high: 0.52, shutters: FADED.rust }, { s: -1.85, wide: 0.42, high: 0.46 }],
  more: (into, f, plain) => {
    peats(into, f.at, 3.05, 4.2, 1214, plain);
    if (plain) return;
    // One for the horse, one for the sheep, and one for best.
    for (let i = 0; i < 3; i++) thrown(into, [[0.1, 0], [0.13, 0.12], [0.145, 0.26], [0.135, 0.262], [0.1, 0.05], [0, 0.045]], timber('timberPale', 0.7 + 0.1 * i), { seed: i + 4, wonky: 0.05, sides: 12, turn: ([x, y, z]) => { const c = f.at(4.62 + i * 0.3, 0.0, 0.26 + 0.06 * (i % 2)); return [c[0] + x, c[1] + y, c[2] + z]; } });
  },
});
/** Colley's. There is a good deal of hurdle about. */
export const hem1 = cot({
  id: 'hens', size: HEM.houses[1], eave: 1.9, ridge: 3.3, seed: 1240, coat: null, door: { s: 0.7, skin: FADED.moss, high: 1.74, wide: 0.88 }, chimney: 1.55, sag: 0.18,
  front: [{ s: -0.7, wide: 0.52, high: 0.52, shutters: FADED.moss }],
  more: (into, f, plain) => {
    if (plain) return;
    // Withies, standing up in the corner in the order they were cut.
    for (let i = 0; i < 26; i++) {
      const s = 0.16 + (i % 9) * 0.05 + span(i, -0.015, 0.015);
      const d = 0.1 + Math.floor(i / 9) * 0.05;
      pole(into, through([f.at(s, -0.03, d + 0.22), f.at(s + 0.02, 0.9, d + 0.08), f.at(s + span(i + 5, -0.1, 0.16), span(i + 9, 1.65, 2.2), d)]), (u) => 0.0125 * (1 - 0.7 * u), tinted(timber(i % 3 ? 'moss' : 'rust', 0.9), span(i + 3, 0.75, 1.2)), 0, { sides: 5, steps: 5, seed: i });
    }
    hurdleAt(into, (x, y, z) => f.at(1.15 + x * 0.85, y * 0.98 + 0.0, 0.36 - y * 0.26 + z), 7);
  },
});
/** The one at the end. It is Bede's, when he is in it. */
export const hem2 = cot({
  id: 'hens', size: HEM.houses[2], eave: 1.85, ridge: 3.15, seed: 1270, coat: lime(0.82), door: { s: 0.1, skin: FADED.slate, high: 1.7, wide: 0.84 }, chimney: -1.35, sag: 0.3, loose: 380,
  front: [{ s: 1.35, wide: 0.46, high: 0.48, shutters: FADED.slate }, { s: -1.3, wide: 0.44, high: 0.46 }],
  more: (into, f, plain) => {
    if (plain) return;
    // His boots. He has gone without them.
    for (const m of [-1, 1]) {
      const at = f.at(1.62 + m * 0.085, 0, 0.42);
      thrown(into, [[0.05, 0], [0.058, 0.05], [0.05, 0.12], [0.06, 0.27], [0.05, 0.265], [0.02, 0.2]], leather('bark', 0.95), { seed: m + 5, sides: 10, turn: ([x, y, z]) => [at[0] + x, y, at[2] + z] });
      pole(into, through([[at[0], 0.035, at[2]], [at[0] + 0.02 * m, 0.04, at[2] + 0.13]]), (u) => 0.05 - 0.012 * u, leather('bark', 0.95), 0, { sides: 7, steps: 3 });
    }
    for (let i = 0; i < 60; i++) {
      const [x, t] = [span(i + 1290, -1.9, 1.9), span(i + 1390, 0.05, 0.8)];
      const y = 3.15 + 0.3 - t * 1.35 - 0.3 * (1 - (x / 2.3) ** 2) * (1 - t);
      const z = t * 1.72 + 0.2;
      const h = span(i + 1480, 0.12, 0.28);
      straw(into, [[x, y - 0.06, z], [x + 0.02, y + h * 0.6, z + 0.06], [x + span(i, -0.1, 0.1), y + h, z + 0.14]], [0, 0.5, 1], 0.028, felted('mossDark', 1.3), span(i + 7, 0.7, 1.25), { end: 0.2 });
    }
  },
});

/** Over one, and under one, six feet long. */
function hurdleAt(into: Skinned, at: (x: number, y: number, z: number) => P3, seed: number, plain = false): void {
  const [wide, high, posts] = [1.8, 1.08, 7];
  const skin = timber('raffiaDark', 0.72);
  for (let i = 0; i < posts; i++) {
    const x = (i / (posts - 1)) * wide;
    pole(into, through([at(x, -0.12, 0), at(x, high * 0.5, 0), at(x + span(seed + i, -0.02, 0.02), high + span(seed + i + 9, 0.02, 0.14), 0)]), () => 0.021, tinted(timber('timberPale', 0.62), span(i + seed, 0.8, 1.15)), 0, { sides: plain ? 3 : 6, steps: plain ? 1 : 3, plain, seed: i });
  }
  const rows = plain ? 3 : 17;
  for (let j = 0; j < rows; j++) {
    const y = 0.07 + (j / (rows - 1)) * (high - 0.13);
    const side = j % 2 ? 1 : -1;
    pole(into, (u) => {
      const x = -0.05 + u * (wide + 0.1);
      return at(x, y + 0.012 * Math.sin(x * 5 + j), side * 0.031 * Math.cos((x / wide) * (posts - 1) * Math.PI));
    }, () => (plain ? 0.05 : 0.0185), tinted(skin, span(seed + j * 3, 0.72, 1.3), span(j, -0.08, 0.1)), 0, { sides: plain ? 3 : 5, steps: plain ? 1 : 24, plain, seed: j });
  }
}
export const hurdle: Thin = (into, plain) => hurdleAt(into, (x, y, z) => [x - 0.9, y, z], 3, plain);

/** The fold, where it stands. The front of it is as wide as a path, because somebody uses it as one. */
export const fold: Thin = (into, plain) => {
  const { s0, s1, q, back, thick, high } = FOLD;
  const g = (s: number, z: number): number => { const p = gap(s, z); return uplandY(p.x, p.z); };
  const top = Math.max(g(s0, q), g(s1, q), g((s0 + s1) / 2, q)) + high;
  const foot = Math.min(g(s0, q), g(s1, q), g(s0, back), g(s1, back)) - 0.4;
  // From here to here: how thick, how high, and which side anybody will ever see.
  const walls: readonly { a: readonly [number, number]; b: readonly [number, number]; wide: number; y: number; size: number; way?: readonly [number, number] }[] = [
    { a: [s0 - 0.3, q], b: [s1 + 0.3, q], wide: thick, y: top, size: 1.0 },
    { a: [s0, back], b: [s0, q - thick], wide: 0.3, y: top - 0.35, size: 1.12 },
    { a: [s1, back], b: [s1, q - thick], wide: 0.3, y: top - 0.35, size: 1.12 },
    { a: [s0 - 0.3, back], b: [s1 + 0.3, back], wide: 0.3, y: top - 0.5, size: 1.2 },
  ];
  walls.forEach((w, i) => {
    const [dx, dz] = [w.b[0] - w.a[0], w.b[1] - w.a[1]];
    const l = Math.hypot(dx, dz);
    const [nx, nz] = [(-dz / l) * w.wide, (dx / l) * w.wide];
    const box = [Math.min(w.a[0], w.b[0]) - Math.abs(nx), Math.max(w.a[0], w.b[0]) + Math.abs(nx), Math.min(w.a[1], w.b[1]) - Math.abs(nz), Math.max(w.a[1], w.b[1]) + Math.abs(nz)] as const;
    if (plain) return crate(into, box[0], box[1], foot, w.y, box[2], box[3]);
    crate(into, box[0] + 0.07, box[1] - 0.07, foot, w.y - 0.08, box[2] + 0.07, box[3] - 0.07);
    const four = [faceOf(box[0], box[3], box[1], box[3]), faceOf(box[1], box[3], box[1], box[2]), faceOf(box[1], box[2], box[0], box[2]), faceOf(box[0], box[2], box[0], box[3])];
    four.forEach((f, k) => {
      const at = f.at(f.long / 2, 0, 0.1);
      const lo = Math.max(foot, Math.min(g(f.at(0, 0)[0], f.at(0, 0)[2]), g(at[0], at[2]), g(f.at(f.long, 0)[0], f.at(f.long, 0)[2])) - 0.3);
      if (f.long < 1.2 && i > 0) return;
      masonry(into, f, { s0: 0, s1: f.long, y0: lo, y1: w.y - 0.1, size: w.size, seed: 1310 + i * 5 + k, green: 0.24 });
    });
    const along = i === 1 || i === 2 ? (four[1] as (typeof four)[0]) : (four[0] as (typeof four)[0]);
    // Laid flat on the front one, for walking on. On end on the rest of them, for not.
    const wide = w.wide * 2 + 0.06;
    if (i === 0) coping(into, along, 0, along.long, w.y - 0.09, { wide, thick: 0.1, seed: 1340, skin: rock('stonePale', 0.86), long: 0.7, off: -w.wide, bed: 0.03 });
    else for (let k = 0; k < Math.floor(along.long / 0.17); k++) cobble(into, along.at(0.1 + k * 0.17, w.y + 0.02, -w.wide), i === 1 || i === 2 ? [w.wide + 0.03, 0.15, 0.08] : [0.08, 0.15, w.wide + 0.03], tinted(rock('stone', 0.95), span(k + i * 40, 0.75, 1.2)), { seed: k + i * 40, turn: [0, 0, i === 3 ? 0.16 : 0], sides: ['front', 'back', 'top', 'left', 'right'] });
  });
  // Two steps up and a hand on the top.
  const [a, b, z] = [s0 + 2.4, s0 + 3.6, q + thick];
  const up = top - 0.85;
  if (plain) return crate(into, a, b, foot, up, z, z + 0.8);
  crate(into, a + 0.06, b - 0.06, foot, up - 0.1, z, z + 0.74);
  for (const f of [faceOf(a, z + 0.8, b, z + 0.8), faceOf(b, z + 0.8, b, z), faceOf(a, z, a, z + 0.8)]) masonry(into, f, { s0: 0, s1: f.long, y0: foot + 0.3, y1: up - 0.06, size: 1.0, seed: 1350 + f.long * 3, green: 0.3 });
  coping(into, faceOf(a, z + 0.8, b, z + 0.8), 0, b - a, up - 0.08, { wide: 0.84, thick: 0.09, seed: 1356, skin: rock('stonePale', 0.92), long: 0.62, off: -0.4, bed: 0.02 });
  const low = mix(foot + 0.4, up, 0.55);
  cobble(into, [b + 0.34, low - 0.14, z + 0.34], [0.36, 0.2, 0.36], rock('stone', 0.95), { seed: 1360, fine: true });
  cobble(into, [b + 0.36, low - 0.5, z + 0.36], [0.4, 0.26, 0.4], rock('stone', 0.8), { seed: 1361 });
};

/** For Low Carding's sheep, and for whoever has come about them. */
export const trough: Thin = (into, plain) => {
  const [hx, hz, high] = [0.85, 0.27, 0.42];
  if (plain) return crate(into, -hx, hx, -0.2, high, -hz, hz);
  const s = rock('stone', 0.9);
  cobble(into, [0, 0.1, 0], [hx, 0.36, hz], s, { seed: 5, sides: ['front', 'back', 'left', 'right'], fine: true, cut: true });
  for (const m of [-1, 1]) {
    board(into, [-hx, high - 0.02, m * (hz - 0.05)], [hx, high - 0.01, m * (hz - 0.05)], [0, 0, 1], 0.11, 0.08, tinted(s, 1.1), { steps: 6, seed: m });
    board(into, [m * (hx - 0.05), high - 0.02, -hz], [m * (hx - 0.05), high - 0.02, hz], [1, 0, 0], 0.11, 0.08, tinted(s, 1.08), { steps: 3, seed: m + 4 });
  }
};

/** What it was. It wants mending. */
export const leftBoot = (): Lump[] => {
  const up = limb([0, 0.3, -0.14], [0.01, 0.62, -0.19], 0.15, 0.17);
  const foot = blend([egg([0.01, 0.15, 0.17], [0.16, 0.14, 0.21]), egg([0, 0.2, -0.1], [0.14, 0.17, 0.17]), up], 0.1);
  const worn = rough(foot, (x, y, z) => 0.012 * noise3(x * 9, y * 13, z * 9));
  const open = without(worn, limb([0.01, 0.52, -0.19], [0.02, 0.9, -0.2], 0.115, 0.14), 0.02);
  const cuff = ring([0.012, 0.66, -0.19], 0.165, 0.175, 0.026, [0.1, 0, 0.05]);
  return [
    lump(open, 0, leather('timber', 0.95), 0.012),
    lump(slab([0.01, 0.028, 0.06], [0.155, 0.03, 0.29], 0.03), 0, leather('timber', 0.45), 0.01),
    lump(slab([0, 0.05, -0.17], [0.13, 0.055, 0.09], 0.02), 0, leather('timber', 0.42), 0.01),
    lump(cuff, 0, leather('timber', 0.7), 0.012),
    lump(ring([0.005, 0.33, -0.1], 0.165, 0.18, 0.017, [-0.35, 0, 0]), 0, leather('gold', 0.8), 0.006),
  ];
};
/** And she had only wanted sixpence for it. */
export const pieDish = (): Lump[] => {
  const top = rough(egg([0, 0.6, 0], [0.235, 0.085, 0.235]), (x, y, z) => 0.008 * noise3(x * 14, y * 9, z * 14));
  return [
    lump(drum([0, 0.25, 0], 0.24, 0.24, 0.25, 0.04), 0, timber('bark', 1.2), 0.02),
    lump(drum([0, 0.555, 0], 0.225, 0.225, 0.055, 0.02), 0, glass('slate', 1.2), 0.01),
    lump(top, 0, straws('hay', 0.9), 0.012),
    lump(limb([0, 0.68, 0], [0.02, 0.76, 0.01], 0.032, 0.022), 0, straws('hay', 0.8), 0.02),
  ];
};
