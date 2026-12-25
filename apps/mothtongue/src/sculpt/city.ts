// Tenter. It was built by people who had sold a great deal of cloth, to be looked at by people who were bringing more. The
// gate, the hall, the houses with their heads together; what is out along the road to dry; and one front room.
//
// Whatever is only ever in the one place is made in it, in the square's own measure: x is across it, z is towards the gate,
// and y is up from the ground. Whatever there are several of stands on nought, and looks along z.

import { hash, noise3 } from '../render/noise.ts';
import { ARCHWAY, BUCKET, CASEMENT, FRAME, HALL, HEARTH, HERS, HER_DOOR, PLINTH, ROOM, STALL, TOWERS, WALL } from '../sim/city.ts';
import { SIGNS } from '../sim/words/city.ts';
import { sheet } from './house.ts';
import { ball, blend, egg, limb, lump, rough, slab, without, type Lump, type P3, type Rgb, type Skin } from './kit.ts';
import { DARK, GREY, OAK, UP, beam, casement, coping, crate, faceOf, lime, masonry, panel, planks, quad, span, tinted, type Face } from './mason.ts';
import type { Skinned } from './mesh.ts';
import { letters } from './sign.ts';
import { felted, glass, knitted, leather, metal, rock, straws, timber, wool } from './skins.ts';
import { board, cobble, coin, cord, pole, thrown, through } from './sweep.ts';

type Thin = (into: Skinned, plain: boolean) => void;
const TAU = Math.PI * 2;
const mix = (a: number, b: number, t: number): number => a + (b - a) * t;
const flat = (s: Skin): Skin => ({ ...s, layer: 'clay', scale: 1 });
const CHALK = flat(rock('linen', 1.05));
const SOOT = flat(rock('timber', 0.4));
const PALE = timber('timberPale', 0.8);
/** Out of the ground forty miles off, and squared, and paid for. */
const DRESSED = rock('stonePale', 0.62);

/** Cloth, hung up: how far across, and how far down. There are two sides to it. */
function hung(into: Skinned, at: (s: number, t: number) => P3, n: number, m: number, skin: Skin, tone: (s: number, t: number) => number = () => 1, shade: (s: number, t: number) => number = () => 1): void {
  const rows = Array.from({ length: n + 1 }, (_, i) => Array.from({ length: m + 1 }, (_, j) => at(i / n, 1 - j / m)));
  sheet(into, rows, skin, (_p, i, j) => tone(i / n, 1 - j / m), (_p, i, j) => shade(i / n, 1 - j / m));
  sheet(into, [...rows].reverse(), skin, (_p, i, j) => 0.72 * tone(1 - i / n, 1 - j / m), (_p, i, j) => 0.7 * shade(1 - i / n, 1 - j / m));
}

/** Squared stones, in rows, each row standing on the joints of the one below. */
function ashlar(into: Skinned, at: (s: number, y: number) => { c: P3; yaw: number }, o: { s0: number; s1: number; y0: number; y1: number; seed: number; tall?: number; long?: number; /** How much of one there is room for. */ fit?: (a: number, b: number, y: number, h: number) => readonly [number, number]; skip?: (s: number, y: number, half: number) => boolean; skin?: Skin; damp?: number }): void {
  const { s0, s1, y0, y1, seed, tall = 0.36, long = 0.66, fit, skip, skin = DRESSED, damp = 0.5 } = o;
  const rows = Math.round((y1 - y0) / tall);
  const h = (y1 - y0) / rows;
  for (let r = 0; r < rows; r++) {
    const y = y0 + h * (r + 0.5);
    const n = Math.max(1, Math.round((s1 - s0) / long));
    const w = (s1 - s0) / n;
    for (let i = 0; i <= n; i++) {
      const all = [Math.max(s0, s0 + w * (i - (r % 2 ? 0.5 : 0))), Math.min(s1, s0 + w * (i + 1 - (r % 2 ? 0.5 : 0)))] as const;
      const [a, b] = fit?.(...all, y, h / 2) ?? all;
      if (b - a < 0.08) continue;
      const s = (a + b) / 2;
      if (skip?.(s, y, (b - a) / 2)) continue;
      const k = seed * 131 + r * 37 + i;
      const p = at(s, y);
      const wet = 1 - damp * Math.max(0, 1 - (y - y0) / 1.5) * (0.5 + 0.5 * hash(k + 9));
      cobble(into, p.c, [((b - a) / 2) * 1.02, (h / 2) * 1.02, 0.16], tinted(skin, span(k, 0.8, 1.14) * wet, span(k + 3, -0.03, 0.05)), { cut: true, turn: [0, p.yaw, 0], seed: k, sides: ['front'], moss: (q, m) => 1.2 * noise3(q[0] * 1.3 + seed, q[1] * 1.7, q[2] * 1.3) + 0.4 * m[1] - 0.5 });
    }
  }
}

/** Split stone, on a roof, one course over the next. `at` is so far along the eaves, so far up the slope, and so far out from it. */
function slates(into: Skinned, at: (s: number, t: number, out: number) => P3, n: P3, long: number, deep: number, seed: number, plain: boolean, skin: Skin = rock('slate', 0.62)): void {
  if (plain) return quad(into, [at(0, 0, 0), at(long, 0, 0), at(long, deep, 0), at(0, deep, 0)], n, skin);
  const rows = Math.round(deep / 0.27);
  const h = deep / rows;
  quad(into, [at(0, 0, -0.01), at(long, 0, -0.01), at(long, deep, -0.01), at(0, deep, -0.01)], n, skin, { shade: 0.3 });
  for (let r = 0; r < rows; r++) {
    let s = -0.02 - 0.2 * hash(seed + r);
    let i = 0;
    while (s < long) {
      const k = seed * 57 + r * 29 + i++;
      const w = span(k, 0.24, 0.42);
      const [a, b] = [Math.max(0, s + 0.006), Math.min(long, s + w - 0.006)];
      s += w;
      if (b - a < 0.05) continue;
      const slip = hash(k + 7) < 0.05 ? -0.07 : 0;
      const [lo, hi] = [r * h - 0.05 + slip + span(k + 2, -0.014, 0.014), (r + 1) * h + 0.02 + slip];
      const lift = 0.034 + 0.016 * hash(k + 4);
      const tone = span(k + 5, 0.66, 1.24);
      const own = tinted(skin, tone, span(k + 6, -0.06, 0.1));
      quad(into, [at(a, lo, lift), at(b, lo, lift + span(k + 8, -0.008, 0.008)), at(b, hi, 0.006), at(a, hi, 0.006)], n, own, { shade: 0.94 });
      quad(into, [at(a, lo, 0), at(b, lo, 0), at(b, lo, lift), at(a, lo, lift)], [n[0] * 0.3, -0.8, n[2]], own, { shade: 0.5, tone: 0.7 });
    }
  }
}

// ---------------------------------------------------------------- the gate

const SPRING = ARCHWAY.high - ARCHWAY.half;
/** Half as wide as what stands between the towers; how high that goes; and a course sticking out half way. */
const KEEP = { half: 2.5, top: 8.0, band: 4.6 } as const;

export const cityGate: Thin = (into, plain) => {
  const { half, v, deep } = ARCHWAY;
  const over = half + 0.2;
  if (plain) {
    for (const m of [-1, 1]) {
      crate(into, m < 0 ? -WALL.half : KEEP.half, m < 0 ? -KEEP.half : WALL.half, -3, WALL.high, v - 0.3, v + 0.4);
      crate(into, m < 0 ? -KEEP.half : half, m < 0 ? -half : KEEP.half, -1, SPRING, v - deep + 0.2, v + deep);
    }
    for (let i = 0; i < 12; i++) {
      const [a, b] = [-over * Math.cos((i / 12) * Math.PI), -over * Math.cos(((i + 1) / 12) * Math.PI)];
      const c = (a + b) / 2;
      crate(into, a, b, SPRING + Math.sqrt(Math.max(0, over * over - c * c)) - 0.1, KEEP.band, v - deep + 0.2, v + deep);
    }
    crate(into, -KEEP.half, KEEP.half, KEEP.band, KEEP.top + 0.4, v - deep + 0.2, v + deep);
    for (const t of TOWERS) {
      pole(into, through([[t.u, -2, v + 0.55], [t.u, t.high, v + 0.55]]), () => t.r, DRESSED, 0, { sides: 12, steps: 1, plain });
      pole(into, through([[t.u, t.high - 0.1, v + 0.55], [t.u, t.high + 2.7, v + 0.55]]), (u) => (t.r + 0.3) * (1 - u) + 0.02, DRESSED, 0, { sides: 12, steps: 1, plain });
    }
    return;
  }
  const out = (a: number, b: number, d: number): Face => faceOf(a, v + d, b, v + d);
  const inn = (a: number, b: number, d: number): Face => faceOf(b, v - d, a, v - d);
  // Either side of it, the old wall, which was there when there was something to keep out.
  const lean = (x: number): number => WALL.high - 0.16 + 0.1 * noise3(x * 0.6, 2, 7);
  for (const m of [-1, 1]) {
    const [a, b] = m < 0 ? [-WALL.half, -KEEP.half] : [KEEP.half, WALL.half];
    masonry(into, out(a, b, 0.42), { s0: 0, s1: b - a, y0: -2.6, y1: WALL.high, top: (s) => lean(a + s), size: 1.5, seed: 61 + m, green: 0.26, deep: 0.2 });
    masonry(into, inn(a, b, 0.42), { s0: 0, s1: b - a, y0: -0.1, y1: WALL.high, top: (s) => lean(b - s), size: 1.5, seed: 65 + m, green: 0.1, deep: 0.2 });
    coping(into, faceOf(a, v, b, v), 0, b - a, (s) => lean(a + s) + 0.04, { wide: 1.02, thick: 0.13, seed: 70 + m, long: 0.9, bed: 0.4 });
  }
  // The front of it, and the back of it, squared.
  const fit = (a: number, b: number, y: number, h: number): readonly [number, number] => {
    // As far as the stones that were cut for it, and a finger's breadth in behind them.
    const up = y - h * 0.4 - SPRING;
    const r = half + (up < 0 ? 0.36 : 0.4);
    const x = up < 0 ? r : up < r ? Math.sqrt(r * r - up * up) : 0;
    const [l, m] = [KEEP.half - x, KEEP.half + x];
    if (x < 0.05 || b <= l || a >= m) return [a, b];
    if (a < l) return [a, l];
    return b > m ? [m, b] : [0, 0];
  };
  for (const [f, seed] of [[out(-KEEP.half, KEEP.half, deep), 5], [inn(-KEEP.half, KEEP.half, deep), 9]] as const) {
    const back = rock('stoneDark', 0.8);
    for (const m of [0, 1]) quad(into, [f.at(m ? KEEP.half + half : 0, -0.6, -0.1), f.at(m ? KEEP.half * 2 : KEEP.half - half, -0.6, -0.1), f.at(m ? KEEP.half * 2 : KEEP.half - half, KEEP.top, -0.1), f.at(m ? KEEP.half + half : 0, KEEP.top, -0.1)], f.n, back, { shade: 0.5 });
    quad(into, [f.at(KEEP.half - half, ARCHWAY.high + 0.02, -0.1), f.at(KEEP.half + half, ARCHWAY.high + 0.02, -0.1), f.at(KEEP.half + half, KEEP.top, -0.1), f.at(KEEP.half - half, KEEP.top, -0.1)], f.n, back, { shade: 0.5 });
    ashlar(into, (s, y) => ({ c: f.at(s, y, -0.16), yaw: f.yaw }), { s0: 0, s1: KEEP.half * 2, y0: -0.5, y1: KEEP.top, seed, fit, skip: (s, y, w) => (seed === 5 && Math.abs(s - KEEP.half) < 1.42 + w * 0.5 && y > 4.86 && y < 5.98) });
    // Whatever shows between those and these is only more of it.
    for (let i = 0; i < 16; i++) {
      const [a, b] = [(i / 16) * Math.PI, ((i + 1) / 16) * Math.PI];
      const ring = (q: number, r: number): P3 => f.at(KEEP.half - Math.cos(q) * r, SPRING + Math.sin(q) * r, -0.1);
      quad(into, [ring(a, half + 0.2), ring(b, half + 0.2), ring(b, half + 0.85), ring(a, half + 0.85)], f.n, back, { shade: 0.5 });
    }
    // Round the opening, in stones that were cut for it and won't go anywhere else.
    for (const m of [-1, 1])
      for (let i = 0; i < 5; i++) {
        const w = i % 2 ? 0.24 : 0.38;
        cobble(into, f.at(KEEP.half + m * (half + w - 0.03), (SPRING / 5) * (i + 0.5) - 0.02, -0.12), [w * 1.03, (SPRING / 10) * 1.06, 0.17], tinted(rock('stonePale', 0.76), span(seed + i + m * 9, 0.86, 1.1), 0.03), { cut: true, turn: [0, f.yaw, 0], seed: seed + i * 3 + m, sides: ['front', 'left', 'right'], fine: true });
      }
    const n = 17;
    for (let i = 0; i < n; i++) {
      const a = ((i + 0.5) / n) * Math.PI;
      const key = i === (n - 1) / 2;
      const long = key ? 0.36 : 0.25;
      const mid = half + long - 0.02;
      cobble(into, f.at(KEEP.half + Math.cos(a) * mid, SPRING + Math.sin(a) * mid, -0.12 + (key ? 0.07 : 0.02)), [((Math.PI * mid) / n / 2) * 1.06, long, 0.17], tinted(rock('stonePale', 0.76), span(seed + i, 0.86, 1.12), 0.03), { cut: true, turn: [0, f.yaw, a - Math.PI / 2], seed: seed + i, sides: ['front', 'foot', 'left', 'right'], fine: key });
    }
    // One course that sticks out, for the rain to come off, and another where it stops.
    for (const [y, w] of [[KEEP.band, 0.1], [KEEP.top + 0.02, 0.16]] as const)
      for (let i = 0; i < 6; i++) cobble(into, f.at((KEEP.half * 2 * (i + 0.5)) / 6, y, w - 0.17), [0.43, 0.095, 0.17], tinted(DRESSED, span(i + seed, 0.9, 1.15)), { cut: true, turn: [0, f.yaw, 0], seed: i + seed * 9 + y, sides: ['front', 'top', 'foot'] });
    // A tooth, and a gap, and a tooth.
    for (let i = 0; i < 4; i++) cobble(into, f.at(0.52 + i * 1.32, KEEP.top + 0.5, -0.17), [0.38, 0.42, 0.2], tinted(DRESSED, span(i + seed + 40, 0.86, 1.12)), { cut: true, turn: [0, f.yaw, 0], seed: i + seed + 40, sides: ['front', 'top', 'left', 'right', 'back'], fine: true });
  }
  quad(into, [[-KEEP.half, KEEP.top + 0.1, v + deep], [KEEP.half, KEEP.top + 0.1, v + deep], [KEEP.half, KEEP.top + 0.1, v - deep], [-KEEP.half, KEEP.top + 0.1, v - deep]], [0, 1, 0], rock('stoneDark', 0.8));
  // Under it, and down both sides of whoever is walking through.
  for (const m of [-1, 1]) {
    const g = half + 0.02;
    const f = m < 0 ? faceOf(-g, v + deep - 0.12, -g, v - deep + 0.12) : faceOf(g, v - deep + 0.12, g, v + deep - 0.12);
    ashlar(into, (s, y) => ({ c: f.at(s, y, -0.15), yaw: f.yaw }), { s0: 0, s1: f.long, y0: -0.3, y1: SPRING, seed: 23 + m, long: 0.5 });
  }
  for (let i = 0; i < 14; i++) {
    const [a, b] = [(i / 14) * Math.PI, ((i + 1) / 14) * Math.PI];
    const c = (a + b) / 2;
    for (let k = 0; k < 3; k++) cobble(into, [Math.cos(c) * (half + 0.13), SPRING + Math.sin(c) * (half + 0.13), v - deep + 0.3 + k * 0.55], [0.225, 0.15, 0.285], tinted(DRESSED, span(i * 3 + k, 0.7, 1.05)), { cut: true, turn: [0, 0, c - Math.PI / 2], seed: i * 5 + k, sides: ['foot'] });
  }
  // One each side, to be looked at. There has never been anybody in them.
  for (const [i, t] of TOWERS.entries()) {
    const [cx, cz] = [t.u, v + 0.55];
    for (let k = 0; k < 18; k++) {
      // Truly round, for once, or it comes out between the stones.
      const [a, b] = [(k / 18) * TAU, ((k + 1) / 18) * TAU];
      const rim = (q: number, y: number): P3 => [cx + Math.sin(q) * (t.r - 0.13), y, cz + Math.cos(q) * (t.r - 0.13)];
      quad(into, [rim(a, -2.4), rim(b, -2.4), rim(b, t.high), rim(a, t.high)], [Math.sin((a + b) / 2), 0, Math.cos((a + b) / 2)], rock('stoneDark', 0.7), { shade: 0.4 });
    }
    // It is let into the wall, so there is a piece out of the back that nobody has bothered with.
    const [from, to] = [-2.36 * t.r, 2.36 * t.r];
    ashlar(into, (s, y) => {
      const a = s / t.r;
      return { c: [cx + Math.sin(a) * (t.r - 0.16), y, cz + Math.cos(a) * (t.r - 0.16)], yaw: a };
    }, { s0: from, s1: to, y0: -2.2, y1: t.high, seed: 31 + i, long: 0.56, damp: 0.6, skip: (s, y, w) => [[3.3, 0.35], [5.9, -0.5]].some(([h, a]) => Math.abs(s - (a as number) * t.r) < 0.13 + w * 0.2 && Math.abs(y - (h as number)) < 0.42) });
    // On the inside of the wall it is only seen from the square, and there it goes straight up.
    ashlar(into, (s, y) => {
      const a = Math.PI + s / t.r;
      return { c: [cx + Math.sin(a) * (t.r - 0.16), y, cz + Math.cos(a) * (t.r - 0.16)], yaw: a };
    }, { s0: -0.86 * t.r, s1: 0.86 * t.r, y0: 0, y1: t.high, seed: 41 + i, long: 0.56, damp: 0.3 });
    for (let k = 0; k < 18; k++) {
      const a = (k / 18) * TAU;
      cobble(into, [cx + Math.sin(a) * (t.r + 0.02), t.high + 0.02, cz + Math.cos(a) * (t.r + 0.02)], [0.3, 0.11, 0.16], tinted(DRESSED, span(k + i * 20, 0.86, 1.14)), { cut: true, turn: [0, a, 0], seed: k + i * 20, sides: ['front', 'foot', 'top'] });
    }
    // Its hat.
    const [wide, high] = [t.r + 0.34, 2.75];
    const slope = Math.hypot(wide, high);
    const n = 14;
    for (let k = 0; k < n; k++) {
      const [a, b] = [(k / n) * TAU, ((k + 1) / n) * TAU];
      const c = (a + b) / 2;
      const rows = Math.round(slope / 0.25);
      for (let r = 0; r < rows; r++) {
        const [lo, hi] = [r / rows - 0.02, (r + 1) / rows];
        const at = (ang: number, u: number, o: number): P3 => {
          const rr = Math.max(0.02, wide * (1 - u) + o);
          return [cx + Math.sin(ang) * rr, t.high + 0.1 + high * u + o * 0.5, cz + Math.cos(ang) * rr];
        };
        const s = tinted(rock('slate', 0.62), span(k * 31 + r + i * 7, 0.68, 1.22), span(k + r * 3, -0.05, 0.1));
        const e = r < rows * 0.7 ? 0.05 : 0.03;
        quad(into, [at(a + 0.01, lo, e), at(b - 0.01, lo, e), at(b, hi, 0), at(a, hi, 0)], [Math.sin(c) * 0.86, 0.5, Math.cos(c) * 0.86], s, { shade: 0.94 });
        quad(into, [at(a, lo, 0), at(b, lo, 0), at(b, lo, e), at(a, lo, e)], [Math.sin(c) * 0.5, -0.8, Math.cos(c) * 0.5], s, { shade: 0.5, tone: 0.7 });
      }
    }
    pole(into, through([[cx, t.high + 2.7, cz], [cx + 0.02, t.high + 3.5, cz]]), (u) => 0.035 * (1 - 0.6 * u), metal('ironWorn', 1), 0, { sides: 6, steps: 3 });
    // A shuttle, for a weathercock. It has rusted pointing at the hall.
    pole(into, through([[cx - 0.02, t.high + 3.34, cz + 0.34], [cx, t.high + 3.35, cz], [cx + 0.02, t.high + 3.34, cz - 0.34]]), (u) => 0.075 * Math.sin(Math.PI * Math.min(1, Math.max(0, u))) + 0.004, metal('ironWorn', 1.15), 0, { sides: 8, steps: 10 });
  }
  // What it is called, over the top; in stone, in case anybody should think of calling it something else.
  const f = out(-1.44, 1.44, deep);
  cobble(into, f.at(1.44, 5.42, -0.13), [1.42, 0.54, 0.15], rock('stonePale', 0.86), { cut: true, turn: [0, f.yaw, 0], seed: 3, sides: ['front', 'top', 'foot', 'left', 'right'], fine: true });
  letters(into, f, SIGNS.gate, 1.44, 5.18, 0.52, 0.035, flat(rock('stoneDark', 0.36)), 0.036);
  letters(into, f, 'please have your name ready', 1.44, 4.98, 0.105, 0.035, flat(rock('stoneDark', 0.36)), 0.0085);
};

// ---------------------------------------------------------------- the hall

/** Where they come to have it looked at, on pillars, with room underneath for the ones whose turn it isn't. */
export const clothHall: Thin = (into, plain) => {
  const { v, half, deep, eave } = HALL;
  const front = v + deep;
  const floor = 3.1;
  const ridge = eave + 3.0;
  if (plain) {
    crate(into, -half, half, floor, eave, v - deep, front);
    crate(into, -half, half, 0, floor, v - deep, v - 0.2);
    for (let i = 0; i < 6; i++) crate(into, mix(-half, half - 0.5, i / 5), mix(-half, half - 0.5, i / 5) + 0.5, 0, floor, front - 0.5, front);
    quad(into, [[-half - 0.3, eave, front + 0.35], [half + 0.3, eave, front + 0.35], [half + 0.3, ridge, v], [-half - 0.3, ridge, v]], [0, 0.65, 0.75], DARK);
    return quad(into, [[half + 0.3, eave, v - deep - 0.3], [-half - 0.3, eave, v - deep - 0.3], [-half - 0.3, ridge, v], [half + 0.3, ridge, v]], [0, 0.65, -0.75], DARK);
  }
  const w = half * 2;
  // In under it: a floor, and a wall a good way back, and not much else to be seen.
  quad(into, [[-half, 0.02, v - 0.4], [half, 0.02, v - 0.4], [half, 3.2, v - 0.4], [-half, 3.2, v - 0.4]], [0, 0, 1], rock('stoneDark', 0.7), { shade: 0.34 });
  quad(into, [[-half, floor, front], [-half, floor, v - 0.4], [half, floor, v - 0.4], [half, floor, front]], [0, -1, 0], tinted(DARK, 0.7), { shade: 0.3 });
  for (let i = 0; i < 6; i++) {
    const x = mix(-half + 0.32, half - 0.32, i / 5);
    for (let k = 0; k < 7; k++) cobble(into, [x, 0.2 + k * 0.4, front - 0.3], [k === 0 || k === 6 ? 0.36 : 0.29, 0.206, k === 0 || k === 6 ? 0.36 : 0.29], tinted(DRESSED, span(i * 9 + k, 0.82, 1.12) * (k < 2 ? 0.8 : 1)), { cut: true, turn: [0, span(i + k, -0.02, 0.02), 0], seed: i * 9 + k, sides: ['front', 'left', 'right'] });
    if (i < 5)
      for (const m of [-1, 1]) {
        const g = faceOf(-half, front - 0.12, half, front - 0.12);
        const s = half + x + (m > 0 ? 0.24 : (w - 0.64) / 5 - 0.24);
        beam(into, g, [s, 2.36], [s + m * 0.72, 2.98], 0.17, { proud: 0.03, seed: i * 3 + m });
      }
  }
  // Upstairs. It is all window, because that is what they came for: to see it in a good light.
  const f = faceOf(-half - 0.12, front + 0.16, half + 0.12, front + 0.16);
  const fw = f.long;
  for (let i = 0; i < 21; i++) board(into, f.at(0.2 + (i * (fw - 0.4)) / 20, floor - 0.02, -0.6), f.at(0.2 + (i * (fw - 0.4)) / 20, floor - 0.03, 0.06 + span(i + 7, 0, 0.05)), UP, 0.18, 0.16, DARK, { seed: i + 7, steps: 1 });
  panel(into, f, { s0: 0, s1: fw, y0: floor + 0.05, y1: eave + 0.1, seed: 12, damp: 0.12, skin: lime(0.92), step: 0.42 });
  beam(into, f, [-0.05, floor + 0.13], [fw + 0.05, floor + 0.15], 0.28, { proud: 0.08, seed: 1, steps: 9 });
  beam(into, f, [0, 4.18], [fw, 4.2], 0.16, { proud: 0.05, seed: 2, steps: 9 });
  beam(into, f, [0, 6.42], [fw, 6.4], 0.16, { proud: 0.05, seed: 3, steps: 9 });
  beam(into, f, [0, eave], [fw, eave + 0.01], 0.26, { proud: 0.07, seed: 4, steps: 9 });
  const bays = 9;
  for (let i = 0; i <= bays; i++) beam(into, f, [0.1 + ((fw - 0.2) * i) / bays, floor + 0.2], [0.1 + ((fw - 0.2) * i) / bays, eave], 0.2, { proud: 0.06, seed: i + 20 });
  for (let i = 0; i < bays; i++) {
    const s = 0.1 + ((fw - 0.2) * (i + 0.5)) / bays;
    casement(into, f, s, 5.3, 1.22, 2.0, { bars: [2, 3], seed: 40 + i, glow: i === 2 || i === 6 ? 0.5 : 0.12, sill: true });
    for (const m of [-1, 1]) beam(into, f, [s + m * 0.66, floor + 0.3], [s + m * 0.1, 4.12], 0.12, { proud: 0.035, seed: 60 + i + m });
    for (const m of [-1, 1]) beam(into, f, [s + m * 0.66, eave - 0.14], [s + m * 0.18, 6.5], 0.11, { proud: 0.035, seed: 80 + i + m });
  }
  for (const m of [-1, 1]) {
    const g = m < 0 ? faceOf(-half - 0.12, v - deep, -half - 0.12, front + 0.16) : faceOf(half + 0.12, front + 0.16, half + 0.12, v - deep);
    panel(into, g, { s0: 0, s1: g.long, y0: 0, y1: eave, seed: 90 + m, damp: 0.5, step: 0.6 });
    panel(into, g, { s0: 0, s1: g.long, y0: eave, y1: ridge, top: (s) => eave + (1 - Math.abs(s / g.long - 0.5) * 2) * (ridge - eave), seed: 92 + m, damp: 0, step: 0.5 });
  }
  // The roof, and three that stick out of it to look down the square.
  const drop = Math.hypot(deep + 0.5, ridge - eave);
  const [ry, rz] = [(ridge - eave) / drop, (deep + 0.5) / drop];
  slates(into, (s, t, o) => [-half - 0.35 + s, eave - 0.06 + t * ry + o * rz, front + 0.5 - t * rz + o * ry], [0, rz, ry], w + 0.7, drop, 5, false);
  slates(into, (s, t, o) => [half + 0.35 - s, eave - 0.06 + t * ry + o * rz, v - deep - 0.5 + t * rz - o * ry], [0, rz, -ry], w + 0.7, drop, 6, true);
  for (let i = 0; i < 22; i++) cobble(into, [-half - 0.1 + i * 0.72, ridge + 0.05, v], [0.38, 0.09, 0.17], tinted(rock('stone', 0.7), span(i, 0.8, 1.15)), { cut: true, seed: i, sides: ['front', 'top', 'back'] });
  for (const [i, x] of [-4.6, 0, 4.6].entries()) {
    const big = i === 1;
    const [gw, base, top] = [big ? 1.55 : 1.05, eave + 0.05, big ? ridge + 0.75 : ridge - 0.35];
    const g = faceOf(x - gw, front + 0.2, x + gw, front + 0.2);
    const peak = (s: number): number => base + (1 - Math.abs(s - gw) / gw) * (top - base);
    panel(into, g, { s0: 0, s1: gw * 2, y0: base - 0.1, y1: top, top: peak, seed: 100 + i, damp: 0, step: 0.24, skin: lime(0.95) });
    for (const m of [-1, 1]) board(into, g.at(gw + m * (gw + 0.16), base - 0.12, 0.12), g.at(gw, top + 0.12, 0.12), [0, 1, 0], 0.2, 0.06, DARK, { seed: 110 + i + m, steps: 4 });
    beam(into, g, [gw, base], [gw, top - 0.2], 0.12, { proud: 0.03, seed: 120 + i });
    if (!big) casement(into, g, gw, base + 0.86, 0.58, 0.7, { bars: [1, 1], seed: 130 + i, glow: 0.2 });
    for (const m of [-1, 1]) {
      const long = Math.hypot(gw, top - base);
      const [sx, sy] = [gw / long, (top - base) / long];
      slates(into, (s, t, o) => {
        const [z, d] = [front + 0.3 - s, t];
        return [x + m * (gw + 0.14 - d * sx) + m * o * sy, base - 0.1 + d * sy + o * sx, z];
      }, [m * sy, sx, 0], big ? 2.9 : 2.0, long + 0.12, 140 + i * 2 + m, false);
    }
  }
  // It says so over the middle. It has always been their motto.
  const g = faceOf(-1.5, front + 0.24, 1.5, front + 0.24);
  board(into, g.at(0.5, 8.4, 0.03), g.at(2.5, 8.42, 0.03), UP, 0.62, 0.05, tinted(DARK, 1.1), { seed: 9, steps: 4 });
  letters(into, g, SIGNS.hall, 1.5, 8.24, 0.36, 0.098, CHALK, 0.03);
  // This year's, let down out of the windows, for the look of it.
  const dyed = [wool('rust', 0.95), wool('slate', 1.05), wool('oat', 0.82), wool('moss', 0.95)];
  for (const [i, s] of [1.75, 5.2, 10.6, 13.75].entries()) {
    const [wide, long] = [1.02, span(i + 3, 3.3, 4.4)];
    hung(into, (a, t) => {
      const x = s - wide / 2 + a * wide;
      const fold = 0.07 * Math.sin(a * 13 + i) * (0.4 + 0.6 * t) + 0.04 * noise3(a * 3, t * 4, i);
      return f.at(x, 4.4 - t * long, 0.2 + 0.09 * Math.sin(Math.min(1, t * 9) * 1.57) + fold);
    }, 16, 12, { ...(dyed[i] as Skin), scale: 2.4 }, (a, t) => 0.9 + 0.2 * noise3(a * 4, t * 6, i), (a) => 0.8 + 0.2 * Math.sin(a * 13 + i));
  }
};

// ---------------------------------------------------------------- the houses

interface Tall {
  wide: number;
  floors: readonly number[];
  out: number;
  wall: Skin;
  leaf: Skin;
  /** Where the door is, and whether it is a shop. */
  door: number;
  shop: boolean;
  lit: readonly number[];
  seed: number;
  /** What is hanging out of it. */
  dyed: Skin;
  /** Whose it is. There is only one of them that anybody goes into, so that one has a door that opens, and her window. */
  hers?: boolean;
}

/** Thin, because they are taxed on the front; and every floor of it further out than the one below, because they aren't taxed on that. */
const tall = (o: Tall): Thin => (into, plain) => {
  const { wide: w, floors, out, wall, leaf, door, shop, lit, seed, dyed, hers = false } = o;
  const hx = w / 2;
  const levels = floors.reduce<number[]>((l, h) => [...l, (l.at(-1) as number) + h], [0]);
  const eave = levels.at(-1) as number;
  const z = (i: number): number => out * i;
  const last = floors.length - 1;
  const ridge = eave + w * 0.62;
  const back = -3.2;
  if (plain) {
    floors.forEach((_, i) => crate(into, -hx, hx, levels[i] as number, levels[i + 1] as number, back, z(i)));
    for (const m of [-1, 1]) quad(into, [[m * (hx + 0.2), eave - 0.1, m > 0 ? z(last) + 0.3 : back], [m * (hx + 0.2), eave - 0.1, m > 0 ? back : z(last) + 0.3], [0, ridge, m > 0 ? back : z(last) + 0.3], [0, ridge, m > 0 ? z(last) + 0.3 : back]], [m * 0.75, 0.65, 0], DARK);
    return quad(into, [[-hx, eave, z(last)], [hx, eave, z(last)], [0, ridge, z(last)], [0, ridge, z(last)]], [0, 0, 1], DARK);
  }
  const s0 = 0;
  floors.forEach((h, i) => {
    const y = levels[i] as number;
    const f = faceOf(-hx, z(i), hx, z(i));
    if (i > 0) {
      // Whatever the floor is standing on, sticking out; and the dark in between.
      for (let k = 0; k < 9; k++) board(into, f.at(0.12 + (k * (w - 0.24)) / 8, y - 0.03, -out - 0.1), f.at(0.12 + (k * (w - 0.24)) / 8, y - 0.04, 0.05 + span(seed + k + i, 0, 0.05)), UP, 0.16, 0.14, DARK, { seed: seed + k + i * 9, steps: 1 });
      quad(into, [[-hx, y + 0.03, z(i - 1) - 0.1], [hx, y + 0.03, z(i - 1) - 0.1], [hx, y + 0.03, z(i)], [-hx, y + 0.03, z(i)]], [0, -1, 0], tinted(DARK, 0.75), { shade: 0.34 });
    }
    if (i === 0) masonry(into, f, { s0, s1: w, y0: -0.15, y1: 0.45, size: 1.05, seed, crown: true, deep: 0.18, green: 0.16, skip: (s, _y, q) => Math.abs(s - door) < 0.5 + q * 0.7 });
    const plaster = { y1: y + h + 0.05, seed: seed + i, damp: i === 0 ? 0.6 : 0.06, skin: wall, step: 0.34, dark: (_s: number, q: number): number => Math.min(1, 0.36 + (y + h - q) * 1.4) };
    const gap = hers && i === 0;
    const [ga, gb] = [door - HER_DOOR.half, door + HER_DOOR.half];
    const parts: readonly (readonly [number, number])[] = gap ? [[0, ga], [gb, w]] : [[0, w]];
    for (const [a, b] of parts) {
      panel(into, f, { s0: a, s1: b, y0: i === 0 ? 0.3 : y + 0.05, ...plaster });
      beam(into, f, [a > 0 ? a : -0.04, y + (i === 0 ? 0.46 : 0.13)], [b < w ? b : w + 0.04, y + (i === 0 ? 0.45 : 0.15)], i === 0 ? 0.16 : 0.25, { proud: 0.07, seed: seed + i, steps: 5 });
    }
    if (gap) {
      // As far in as anybody has ever seen, from out here; and she has got the fire lit.
      panel(into, f, { s0: ga, s1: gb, y0: 1.98, ...plaster });
      const [deep, up, lit_] = [-1.3, 2.06, tinted(wall, 0.8, 0.12)];
      quad(into, [f.at(ga, 0, deep), f.at(gb, 0, deep), f.at(gb, up, deep), f.at(ga, up, deep)], f.n, lit_, { shade: 0.6, glow: 0.24 });
      quad(into, [f.at(ga, 0, 0.03), f.at(ga, 0, deep), f.at(ga, up, deep), f.at(ga, up, 0.03)], [1, 0, 0], lit_, { shade: 0.5, glow: 0.1 });
      quad(into, [f.at(gb, 0, deep), f.at(gb, 0, 0.03), f.at(gb, up, 0.03), f.at(gb, up, deep)], [-1, 0, 0], lit_, { shade: 0.5, glow: 0.1 });
      quad(into, [f.at(ga, 0.05, 0.03), f.at(gb, 0.05, 0.03), f.at(gb, 0.05, deep), f.at(ga, 0.05, deep)], UP, tinted(OAK, 1.1), { shade: 0.55, glow: 0.05 });
      quad(into, [f.at(ga, 1.99, deep), f.at(gb, 1.99, deep), f.at(gb, 1.99, 0.03), f.at(ga, 1.99, 0.03)], [0, -1, 0], DARK, { shade: 0.4 });
    }
    beam(into, f, [0, y + h - 0.07], [w, y + h - 0.06], 0.18, { proud: 0.05, seed: seed + i + 5, steps: 5 });
    const mid = y + (i === 0 ? 0 : h * 0.52);
    const posts = i === 0 ? [0.1, door - 0.6, door + 0.6, w - 0.1] : [0.1, w * 0.27, w * 0.5, w * 0.73, w - 0.1];
    for (const s of posts) if (s > 0.05 && s < w - 0.05) beam(into, f, [s, y + 0.2], [s, y + h - 0.1], s < 0.2 || s > w - 0.2 ? 0.2 : 0.14, { proud: 0.05, seed: seed + s * 7 + i });
    if (i > 0) {
      beam(into, f, [0, mid - 0.62], [w, mid - 0.6], 0.12, { proud: 0.035, seed: seed + i + 9 });
      // It is what everybody does with the corners.
      for (const m of [-1, 1]) {
        const c = m < 0 ? 0.1 : w - 0.1;
        beam(into, f, [c, y + h - 0.2], [c - m * w * 0.15, mid - 0.54], 0.12, { proud: 0.034, seed: seed + i * 3 + m });
        if (i % 2 === seed % 2) beam(into, f, [w * 0.5 + m * 0.1, y + 0.26], [w * 0.5 + m * (w * 0.2), mid - 0.68], 0.1, { proud: 0.03, seed: seed + i * 5 + m });
      }
      for (const [k, s] of [w * 0.385, w * 0.615].entries()) casement(into, f, s, mid + 0.12, w * 0.19, h * 0.44, { bars: [1, 2], glow: lit.includes(i * 2 + k) ? 0.72 : 0, shutters: i === 1 || i === last ? leaf : undefined, seed: seed + i * 4 + k } as Parameters<typeof casement>[6]);
      return;
    }
    // The door; and beside it whatever they do for a living, with the front of it let down for a counter.
    if (!hers) planks(into, faceOf(-hx, -0.06, hx, -0.06), door - 0.46, door + 0.46, 0.02, () => 1.96, 5, leaf, { seed: seed + 3, ledges: [0.4, 1.5], straps: true, thick: 0.06, off: 0.07 });
    board(into, f.at(door - 0.6, 2.03, 0.04), f.at(door + 0.6, 2.04, 0.04), UP, 0.17, 0.2, OAK, { seed: seed + 8, steps: 3 });
    cobble(into, f.at(door, 0.0, 0.24), [0.62, 0.1, 0.26], rock('stone', 0.86), { cut: true, seed: seed + 6, sides: ['front', 'top', 'left', 'right'], fine: true });
    const at = door < hx ? (door + 0.6 + w) / 2 : (door - 0.6) / 2;
    if (shop) {
      const wide = 1.7;
      quad(into, [f.at(at - wide / 2, 0.98, 0.012), f.at(at + wide / 2, 0.98, 0.012), f.at(at + wide / 2, 2.0, 0.012), f.at(at - wide / 2, 2.0, 0.012)], f.n, tinted(DARK, 0.4), { shade: 0.3, glow: 0.05 });
      for (const m of [-1, 0, 1]) beam(into, f, [at + (m * wide) / 2, 0.9], [at + (m * wide) / 2, 2.06], 0.1, { proud: 0.05, seed: seed + m });
      board(into, f.at(at - wide / 2, 0.94, 0.26), f.at(at + wide / 2, 0.95, 0.27), [0, 0, 1], 0.5, 0.045, leaf, { seed: seed + 11, steps: 4 });
      for (let k = 0; k < 5; k++) {
        const own = [wool('stone', 0.95), wool('rust', 0.9), wool('oat', 0.9), wool('slate', 1.0), wool('moss', 0.95)][(k + seed) % 5] as Skin;
        pole(into, through([f.at(at - 0.62 + k * 0.31, 1.045, 0.1), f.at(at - 0.6 + k * 0.31, 1.05, 0.44)]), () => span(seed + k, 0.07, 0.092), { ...own, scale: 3 }, 0, { sides: 9, steps: 3, seed: k });
      }
    } else if (hers) casement(into, f, CASEMENT.v - HERS.v + hx, (CASEMENT.sill + CASEMENT.top) / 2, CASEMENT.half * 2, CASEMENT.top - CASEMENT.sill, { bars: [2, 2], glow: 0.62, seed: seed + 21 });
    else casement(into, f, at, 1.42, Math.min(0.9, (w - 1.4) * 0.5), 0.92, { bars: [2, 2], glow: 0.6, shutters: leaf, seed: seed + 21 });
  });
  // The point of it, and where it all goes up on a rope.
  const f = faceOf(-hx - 0.02, z(last), hx + 0.02, z(last));
  const gw = f.long / 2;
  panel(into, f, { s0: 0, s1: gw * 2, y0: eave - 0.05, y1: ridge, top: (s) => eave + (1 - Math.abs(s - gw) / gw) * (ridge - eave), seed: seed + 31, damp: 0, skin: wall, step: 0.3, dark: (s, y) => Math.min(1, 0.4 + (eave + (1 - Math.abs(s - gw) / gw) * (ridge - eave) - y)) });
  beam(into, f, [gw, eave], [gw, ridge - 0.25], 0.15, { proud: 0.045, seed: seed + 32 });
  beam(into, f, [gw * 0.42, eave + (ridge - eave) * 0.4], [gw * 1.58, eave + (ridge - eave) * 0.4], 0.14, { proud: 0.04, seed: seed + 33 });
  for (const m of [-1, 1]) {
    beam(into, f, [gw + m * gw * 0.72, eave + 0.05], [gw + m * 0.12, eave + (ridge - eave) * 0.62], 0.12, { proud: 0.034, seed: seed + 34 + m });
    board(into, f.at(gw + m * (gw + 0.2), eave - 0.14, 0.3), f.at(gw, ridge + 0.12, 0.3), [0, 1, 0], 0.24, 0.06, DARK, { seed: seed + 36 + m, steps: 5 });
    const long = Math.hypot(hx + 0.2, ridge - eave);
    const [sx, sy] = [(hx + 0.2) / long, (ridge - eave) / long];
    slates(into, (s, t, q) => [m * (hx + 0.2 - t * sx) + m * q * sy, eave - 0.1 + t * sy + q * sx, m > 0 ? z(last) + 0.34 - s : back + s], [m * sy, sx, 0], z(last) + 0.34 - back, long, seed + 40 + m, false);
    // Round the side, where they haven't gone to so much trouble. It is a floor at a time there as well.
    floors.forEach((h, i) => {
      const [y, d] = [levels[i] as number, z(i)];
      const side = m < 0 ? faceOf(-hx, back, -hx, d) : faceOf(hx, d, hx, back);
      const long = side.long;
      const at = (s: number): number => (m < 0 ? s : long - s);
      const own = seed + 44 + m * 3 + i * 7;
      panel(into, side, { s0: 0, s1: long, y0: i === 0 ? 0 : y + 0.02, y1: y + h + 0.1, seed: own, damp: 0, step: 0.7, skin: wall, dark: () => 0.62 });
      if (i === 0) return;
      beam(into, side, [0, y + 0.1], [long, y + 0.11], 0.2, { proud: 0.05, seed: own, steps: 3 });
      beam(into, side, [0, y + h - 0.02], [long, y + h - 0.01], 0.15, { proud: 0.045, seed: own + 1, steps: 3 });
      for (const s of [0.1, 0.36, 0.66]) beam(into, side, [at(s * long), y + 0.18], [at(s * long), y + h - 0.08], 0.13, { proud: 0.04, seed: own + 2 + s * 9 });
      beam(into, side, [at(long - 0.08), y + 0.18], [at(long - 0.08), y + h - 0.08], 0.17, { proud: 0.045, seed: own + 5 });
      const lean = (i + (m > 0 ? 1 : 0)) % 2 === 0;
      beam(into, side, [at((lean ? 0.36 : 0.62) * long), y + 0.22], [at((lean ? 0.13 : 0.4) * long), y + h - 0.14], 0.1, { proud: 0.032, seed: own + 6 });
      if (i === (m > 0 ? 1 : 2)) casement(into, side, at(0.82 * long), y + h * 0.56, 0.5, 0.72, { bars: [1, 1], glow: 0.5, seed: own + 8 });
    });
  }
  casement(into, f, gw * 0.6, eave + 0.62, 0.42, 0.56, { bars: [1, 1], seed: seed + 50 });
  board(into, f.at(gw, eave + (ridge - eave) * 0.62, -0.2), f.at(gw + 0.02, eave + (ridge - eave) * 0.63, 0.92), UP, 0.17, 0.13, DARK, { seed: seed + 51, steps: 2 });
  cord(into, through([f.at(gw, eave + (ridge - eave) * 0.58, 0.8), f.at(gw + 0.03, eave - 1.4, 0.82), f.at(gw, eave - 3.0, 0.8)]), 0.014, straws('raffiaDark', 0.9), 0, { turns: 26, strands: 2, steps: 26, sides: 4 });
  // A pole out of a window, with something over it that wanted airing.
  const s = seed % 2 ? w * 0.385 : w * 0.615;
  const y = (levels[2] as number) + 0.62;
  const g = faceOf(-hx, z(2), hx, z(2));
  pole(into, through([g.at(s, y, -0.1), g.at(s + 0.04, y + 0.12, 1.3)]), () => 0.022, PALE, 0, { sides: 6, steps: 3, seed });
  const long = 1.7;
  for (const m of [-1, 1])
    hung(into, (a, t) => {
      const p = g.at(s, y, 0.22 + a * 0.86);
      const fold = 0.05 * Math.sin(a * 15 + seed) * t;
      return [p[0] + m * (0.03 + 0.05 * t) + fold, p[1] + 0.05 + 0.08 * a - t * long * (m > 0 ? 1 : 0.72), p[2]];
    }, 12, 6, { ...dyed, scale: 2.4 }, (a, t) => 0.86 + 0.24 * noise3(a * 5, t * 4, seed));
};

export const tallOne = tall({ wide: 4.9, floors: [2.7, 2.35, 2.2, 2.0], out: 0.34, wall: lime(0.92), leaf: timber('rust', 0.62), door: 1.0, shop: true, lit: [2, 5], seed: 210, dyed: wool('slate', 1.1) });
/** Hers. It is the same as next door but one, only that the shop has been a front room for thirty years. */
export const tallHers = tall({ wide: 4.9, floors: [2.7, 2.35, 2.2, 2.0], out: 0.34, wall: lime(0.92), leaf: timber('rust', 0.62), door: HER_DOOR.v - HERS.v + 2.45, shop: false, lit: [2, 5], seed: 211, dyed: wool('slate', 1.1), hers: true });
export const tallTwo = tall({ wide: 5.1, floors: [2.6, 2.3, 2.15], out: 0.36, wall: { ...lime(0.86), color: lime(0.86).color.map((c, i) => c * [1.05, 0.92, 0.76][i as 0]) as unknown as Rgb }, leaf: timber('slate', 0.62), door: 4.0, shop: false, lit: [3], seed: 331, dyed: wool('rust', 0.95) });
export const tallThree = tall({ wide: 4.7, floors: [2.75, 2.3, 2.2, 1.95], out: 0.3, wall: { ...lime(0.8), color: lime(0.8).color.map((c, i) => c * [0.9, 0.94, 0.92][i as 0]) as unknown as Rgb }, leaf: timber('moss', 0.62), door: 2.35, shop: false, lit: [4, 7], seed: 452, dyed: wool('oat', 0.86) });

// ---------------------------------------------------------------- what the place is called after

/** A frame, with hooks all round the inside of it. It is what the hooks are called, as well. */
export const tenterFrame: Thin = (into, plain) => {
  const { half, foot, top } = FRAME;
  const wood = tinted(GREY, 0.95);
  for (const m of [-1, 1]) {
    board(into, [m * half, -0.35, 0], [m * (half - 0.01), top + 0.16, 0], [1, 0, 0], 0.1, 0.1, wood, { steps: 6, seed: m + 3, plain });
    board(into, [m * half, 1.72, -0.05], [m * (half - 0.03), -0.12, -0.86], [1, 0, 0], 0.075, 0.06, tinted(wood, 0.88), { steps: 4, seed: m + 7, plain });
  }
  for (const [y, k] of [[foot - 0.07, 1], [top + 0.05, 2]] as const) board(into, [-half - 0.14, y, 0.0], [half + 0.14, y + 0.012, 0.0], UP, 0.095, 0.085, tinted(wood, 1.06), { steps: 6, seed: k, plain });
  if (plain) return;
  const nail = metal('ironWorn', 1.1);
  const hook = (p: P3, q: P3): void => pole(into, through([p, mixed(p, q, 0.6), [q[0], q[1], q[2] + 0.03]]), (u) => 0.0055 * (1 - 0.5 * u), nail, 0, { sides: 4, steps: 3 });
  for (let i = 0; i < 13; i++) {
    const x = mix(-half + 0.1, half - 0.1, i / 12);
    hook([x, top + 0.02, 0.045], [x, top - 0.035, 0.05]);
    hook([x, foot - 0.03, 0.045], [x, foot + 0.03, 0.05]);
  }
  for (let i = 0; i < 9; i++) {
    const y = mix(foot + 0.12, top - 0.12, i / 8);
    for (const m of [-1, 1]) hook([m * (half - 0.045), y, 0.045], [m * (half - 0.09), y, 0.05]);
  }
};
const mixed = (a: P3, b: P3, t: number): P3 => [mix(a[0], b[0], t), mix(a[1], b[1], t), mix(a[2], b[2], t)];

// ---------------------------------------------------------------- standing about in the square

const PIECE = rock('stonePale', 0.78);
/** It is going to be marble. So far it is going to be boots. */
export function plinthBoots(): Lump[] {
  const l: Lump[] = [];
  for (const m of [-1, 1]) {
    const [x, y, z] = [m * 0.36, PLINTH.high, m * 0.08 - 0.06];
    const leg = limb([x, y + 0.2, z - 0.1], [x + m * 0.02, y + 0.98, z - 0.14], 0.24, 0.29);
    const toe = egg([x + m * 0.05, y + 0.14, z + 0.24], [0.23, 0.17, 0.4], [0, m * 0.14, 0]);
    // It stops where he got to.
    const cut = slab([x, y + 1.42 + m * 0.1, z], [0.6, 0.44, 0.6], 0.03, [0.12 * m, 0, -0.2 * m]);
    l.push(lump(rough(without(blend([leg, toe, egg([x, y + 0.13, z - 0.14], [0.22, 0.14, 0.24])], 0.09), cut, 0.02), (a, b, c) => 0.012 * noise3(a * 22, b * 22, c * 22) + 0.007 * Math.sin(b * 60 + a * 18)), 0, PIECE, 0.01));
    for (let i = 0; i < 4; i++) l.push(lump(ball([x + (i % 2 ? 0.05 : -0.05) * (1 + i * 0.1), y + 0.4 + i * 0.13, z + 0.12 - i * 0.008], 0.034), 0, PIECE, 0.012));
  }
  return l;
}
export const plinth: Thin = (into, plain) => {
  const { h, high } = PLINTH;
  if (plain) return crate(into, -h, h, 0, high, -h, h);
  for (let r = 0; r < 3; r++)
    for (let i = 0; i < 4; i++) {
      const a = (i * Math.PI) / 2;
      const e = r === 0 ? h : r === 2 ? h - 0.02 : h - 0.14;
      const [y, k] = [[0.13, 0.13], [0.6, 0.35], [1.05, 0.1]][r] as [number, number];
      for (const m of [-1, 1]) {
        const s = m * e * 0.5;
        cobble(into, [Math.sin(a) * (e - 0.16) + Math.cos(a) * s, y, Math.cos(a) * (e - 0.16) - Math.sin(a) * s], [e * 0.505, k, 0.17], tinted(DRESSED, span(r * 9 + i * 2 + m, 0.9, 1.1)), { cut: true, turn: [0, a, 0], seed: r * 9 + i * 2 + m, sides: ['front', 'top'], fine: true });
      }
    }
  quad(into, [[-h, high - 0.01, h], [h, high - 0.01, h], [h, high - 0.01, -h], [-h, high - 0.01, -h]], [0, 1, 0], DRESSED);
  // What he stands on to do it, and what he does it with.
  for (const m of [-1, 1]) for (const z of [-1.02, 1.12]) pole(into, through([[m * 1.28, -0.1, z], [m * 1.25, 1.9, z * 0.98], [m * 1.27, 3.5, z]]), () => 0.042, PALE, 0, { sides: 7, steps: 4, seed: m + z });
  for (const [y, z] of [[1.72, 1.1], [1.74, -1.0], [3.1, 1.08]] as const) pole(into, through([[-1.5, y, z], [1.5, y + 0.03, z]]), () => 0.034, PALE, 0, { sides: 6, steps: 3, seed: y });
  for (let i = 0; i < 2; i++) board(into, [-1.45, 1.8, 0.94 + i * 0.26], [1.45, 1.81, 0.95 + i * 0.26], [0, 0, 1], 0.24, 0.035, tinted(PALE, 0.85 + i * 0.1), { steps: 5, seed: i });
  pole(into, through([[0.72, 1.86, 1.0], [0.98, 1.87, 1.12]]), () => 0.02, OAK, 0, { sides: 6, steps: 2 });
  pole(into, through([[0.66, 1.87, 0.92], [0.74, 1.87, 1.08]]), () => 0.045, metal('iron', 1.1), 0, { sides: 6, steps: 2 });
  const f = faceOf(-h, h - 0.12, h, h - 0.12);
  letters(into, f, 'Herself', h, 0.62, 0.24, 0.05, SOOT, 0.02);
  letters(into, f, 'to be continued', h, 0.42, 0.105, 0.05, SOOT, 0.0095);
};

/** Four posts and a lid. `stripe` is what it is striped with. */
const booth = (into: Skinned, plain: boolean, stripe: Skin, front: Skin): void => {
  const { half, deep, high } = STALL;
  if (plain) {
    crate(into, -half, half, 0, high, -deep, deep);
    for (const m of [-1, 1]) for (const z of [-deep - 0.5, deep]) pole(into, through([[m * (half + 0.05), 0, z], [m * (half + 0.05), z > 0 ? 2.15 : 2.5, z]]), () => 0.04, OAK, 0, { sides: 4, steps: 1, plain });
    return crate(into, -half - 0.25, half + 0.25, 2.24, 2.34, -deep - 0.6, deep + 0.35);
  }
  const f = faceOf(-half, deep, half, deep);
  planks(into, f, 0, f.long, 0.03, () => high - 0.05, 11, front, { seed: 4, thick: 0.03 });
  for (const m of [-1, 1]) planks(into, m > 0 ? faceOf(half, deep, half, -deep) : faceOf(-half, -deep, -half, deep), 0, deep * 2, 0.03, () => high - 0.05, 4, tinted(front, 0.9), { seed: 14 + m, thick: 0.03 });
  for (let i = 0; i < 4; i++) board(into, [-half - 0.08, high - 0.02, -deep + (i + 0.5) * 0.25], [half + 0.08, high - 0.02 + span(i, -0.004, 0.004), -deep + (i + 0.5) * 0.25], [0, 0, 1], 0.243, 0.045, tinted(PALE, span(i + 3, 0.7, 0.95)), { steps: 5, seed: i });
  for (const m of [-1, 1]) for (const z of [-deep - 0.5, deep]) pole(into, through([[m * (half + 0.05), -0.1, z], [m * (half + 0.06), 1, z], [m * (half + 0.04), z > 0 ? 2.16 : 2.5, z]]), () => 0.036, OAK, 0, { sides: 8, steps: 5, seed: m + z });
  const reach = half + 0.24;
  const fall = (s: number): number => 0.08 * Math.sin(s * Math.PI);
  const band = (s: number): boolean => Math.floor(s * 11) % 2 === 0;
  for (const on of [true, false]) {
    const skin = { ...(on ? stripe : wool('oat', 0.88)), scale: 2.6 };
    for (let k = 0; k < 11; k++) {
      if (band((k + 0.5) / 11) !== on) continue;
      const s = (a: number): number => (k + a) / 11;
      hung(into, (a, t) => [mix(-reach, reach, s(a)), mix(2.5, 2.12, t) - fall(s(a)) - 0.05 * Math.sin(t * Math.PI), mix(-deep - 0.62, deep + 0.36, t)], 3, 9, skin, (a, t) => 0.94 + 0.12 * noise3(s(a) * 9, t * 3, 2));
      hung(into, (a, t) => [mix(-reach, reach, s(a)), 2.12 - fall(s(a)) - t * (0.19 + 0.05 * Math.sin(a * Math.PI)), deep + 0.36 + 0.02 * Math.sin(s(a) * 31) * t], 4, 2, skin);
    }
  }
};

/** Oatmeal, with a hood, in three sizes. They sell more of the middle one. */
export const coatStall: Thin = (into, plain) => {
  booth(into, plain, wool('rust', 0.92), tinted(timber('rust', 0.55), 1));
  const { half, deep, high } = STALL;
  if (plain) return;
  pole(into, through([[-half - 0.05, 1.98, deep - 0.06], [half + 0.05, 1.99, deep - 0.06]]), () => 0.02, PALE, 0, { sides: 6, steps: 4 });
  const coat = (x: number, y: number, z: number, k: number, seed: number): void => {
    const own = { ...wool('oat', span(seed, 0.82, 1.0)), scale: 4 };
    // A bell of cloth with a fold in it, and two sleeves with nobody in them, and a hood hanging down behind.
    const n = 16;
    hung(into, (a, t) => {
      const ang = a * TAU + 0.3;
      const r = k * (0.075 + 0.15 * t ** 0.8) * (1 + 0.16 * Math.sin(ang * 5 + seed) * t);
      return [x + Math.sin(ang) * r * 1.15, y - k * 0.62 * t, z + Math.cos(ang) * r * 0.72];
    }, n, 6, own, (_a, t) => 0.92 + 0.1 * t);
    for (const m of [-1, 1]) pole(into, through([[x + m * k * 0.08, y - k * 0.03, z], [x + m * k * 0.2, y - k * 0.2, z + 0.01], [x + m * k * 0.22, y - k * 0.42, z + 0.02]]), (u) => k * (0.055 + 0.012 * u), own, 0, { sides: 7, steps: 5, seed });
    pole(into, through([[x, y + k * 0.11, z - k * 0.02], [x, y - k * 0.02, z - k * 0.06], [x, y - k * 0.14, z - k * 0.13]]), (u) => k * (0.09 * Math.sin(Math.PI * (0.2 + 0.7 * u)) + 0.012), tinted(own, 0.92), 0, { sides: 8, steps: 6, seed });
    pole(into, (u) => [x + Math.sin(u * TAU) * k * 0.155, y - k * 0.29, z + Math.cos(u * TAU) * k * 0.115], () => k * 0.016, wool('rust', 1.1), 0, { sides: 5, steps: 14 });
    pole(into, through([[x, y + k * 0.1, z], [x, 1.99, deep - 0.06]]), () => 0.004, metal('ironWorn', 1), 0, { sides: 4, steps: 1 });
  };
  for (let i = 0; i < 6; i++) coat(mix(-half + 0.2, half - 0.2, i / 5), 1.82 - 0.05 * (i % 2), deep - 0.06, [1.0, 0.72, 1.0, 0.86, 0.72, 1.0][i] as number, i + 3);
  // And folded, for whoever knows what size they are.
  for (let i = 0; i < 4; i++) for (let k = 0; k < 3 - (i % 2); k++) board(into, [-half + 0.34 + i * 0.66, high + 0.04 + k * 0.07, -0.26], [-half + 0.35 + i * 0.66, high + 0.04 + k * 0.07, 0.12], [1, 0, 0], 0.42, 0.066, { ...wool('oat', span(i * 3 + k, 0.8, 1.0)), scale: 4 }, { steps: 3, seed: i * 3 + k });
  const sign = faceOf(-0.95, deep + 0.4, 0.95, deep + 0.4);
  board(into, [-0.95, 2.42, deep + 0.37], [0.95, 2.43, deep + 0.37], UP, 0.34, 0.035, tinted(timber('timber', 0.8), 0.9), { steps: 4, seed: 8 });
  for (const m of [-1, 1]) board(into, [m * 0.8, 2.0, deep + 0.34], [m * 0.8, 2.56, deep + 0.35], [1, 0, 0], 0.05, 0.03, OAK, { steps: 2, seed: m });
  letters(into, sign, SIGNS.coat, 0.95, 2.33, 0.21, 0.02, CHALK, 0.0165);
  letters(into, faceOf(-half, deep + 0.036, half, deep + 0.036), 'also in small', half, 0.5, 0.16, 0.02, CHALK, 0.012);
};

/** Hers, all of them. She has had four hundred so far. */
export const teethStall: Thin = (into, plain) => {
  booth(into, plain, wool('slate', 0.95), tinted(timber('slate', 0.55), 1));
  const { half, deep, high } = STALL;
  if (plain) return;
  for (let t = 0; t < 3; t++) {
    const x = -half + 0.4 + t * 0.62;
    board(into, [x, high + 0.03, -0.22], [x, high + 0.05, 0.3], [1, 0, 0], 0.54, 0.03, tinted(OAK, 0.8), { steps: 2, seed: t });
    quad(into, [[x - 0.24, high + 0.055, 0.28], [x + 0.24, high + 0.055, 0.28], [x + 0.24, high + 0.055, -0.2], [x - 0.24, high + 0.055, -0.2]], [0, 1, 0], { ...felted('indigoDeep', 1.3), scale: 4 });
    for (let i = 0; i < 26; i++) {
      const [a, b] = [x - 0.19 + (i % 7) * 0.063 + span(i + t * 30, -0.008, 0.008), -0.15 + Math.floor(i / 7) * 0.115 + span(i + t * 31, -0.01, 0.01)];
      const k = t === 2 ? 1.7 : 1;
      if (t === 2 && i % 2) continue;
      cobble(into, [a, high + 0.072 + 0.006 * k, b], [0.011 * k, 0.013 * k, 0.017 * k], flat(rock('bone', span(i, 0.8, 1.05))), { seed: i + t * 40, sides: ['front', 'top', 'left', 'right'] });
    }
  }
  // Pies. The very ones.
  for (let i = 0; i < 4; i++) {
    const [x, y, z] = [half - 0.36 + 0.04 * (i % 2), high + 0.05 + i * 0.085, -0.02 + 0.03 * (i % 2)];
    thrown(into, [[0.01, 0], [0.125, 0.002], [0.155, 0.045], [0.16, 0.052], [0.12, 0.074], [0.01, 0.084]], { ...rock('stubble', 0.84), layer: 'clay', rough: 0.7 }, { sides: 14, fine: 1, seed: i, turn: ([px, py, pz]) => [x + px, y + py, z + pz] });
  }
  const sign = faceOf(-1.1, deep + 0.4, 1.1, deep + 0.4);
  board(into, [-1.1, 2.42, deep + 0.37], [1.1, 2.41, deep + 0.37], UP, 0.34, 0.035, tinted(timber('timber', 0.8), 0.86), { steps: 4, seed: 18 });
  for (const m of [-1, 1]) board(into, [m * 0.95, 2.0, deep + 0.34], [m * 0.95, 2.56, deep + 0.35], [1, 0, 0], 0.05, 0.03, OAK, { steps: 2, seed: m });
  letters(into, sign, SIGNS.teeth, 1.1, 2.32, 0.21, 0.02, CHALK, 0.0165);
  letters(into, faceOf(-half, deep + 0.036, half, deep + 0.036), SIGNS.pie, half, 0.5, 0.18, 0.02, CHALK, 0.0135);
};

/** High, so that he needn't bend; and turned so that everybody has to go round it. */
export const clerksDesk: Thin = (into, plain) => {
  const wood = timber('bark', 0.86);
  if (plain) return crate(into, -0.62, 0.62, 0, 0.98, -0.36, 0.36);
  for (const x of [-0.54, 0.54]) for (const z of [-0.28, 0.28]) board(into, [x, 0, z], [x * 0.98, 0.94, z * 0.98], [1, 0, 0], 0.075, 0.075, wood, { steps: 3, seed: x * 9 + z });
  const f = faceOf(-0.58, 0.3, 0.58, 0.3);
  planks(into, f, 0, 1.16, 0.3, () => 0.92, 5, tinted(wood, 0.9), { seed: 5, thick: 0.03 });
  for (const m of [-1, 1]) planks(into, m > 0 ? faceOf(0.56, 0.28, 0.56, -0.28) : faceOf(-0.56, -0.28, -0.56, 0.28), 0, 0.56, 0.3, () => 0.92, 3, tinted(wood, 0.85), { seed: 8 + m, thick: 0.03 });
  for (let i = 0; i < 3; i++) board(into, [-0.64, 0.95 + 0.024 * (2 - i) - 0.0, -0.24 + i * 0.24], [0.64, 0.95 + 0.024 * (2 - i), -0.24 + i * 0.24], [0, 0.1, 1], 0.235, 0.035, tinted(wood, 1.1 + 0.06 * i), { steps: 4, seed: i });
  // The book. It is a long way through it, and it has got the same word all the way down.
  const page = { ...rock('linen', 0.98), layer: 'clay' as const };
  board(into, [-0.02, 1.012, -0.24], [-0.02, 0.99, 0.2], [1, 0, 0], 0.72, 0.03, leather('rust', 0.8), { steps: 3, seed: 2 });
  for (const m of [-1, 1]) board(into, [-0.02 + m * 0.17, 1.045, -0.21], [-0.02 + m * 0.17, 1.022, 0.17], [1, 0, 0], 0.325, 0.05, page, { steps: 3, seed: 4 + m });
  for (let i = 0; i < 22; i++) {
    const m = i < 11 ? -1 : 1;
    const z = -0.17 + (i % 11) * 0.03;
    if (m > 0 && i > 18) break;
    pole(into, through([[-0.02 + m * 0.17 - 0.11, 1.073 - 0.06 * (z + 0.21), z], [-0.02 + m * 0.17 - 0.03, 1.074 - 0.06 * (z + 0.21), z + 0.004], [-0.02 + m * 0.17 + 0.05 + 0.03 * hash(i), 1.073 - 0.06 * (z + 0.21), z]]), () => 0.0026, SOOT, 0, { sides: 3, steps: 3 });
  }
  thrown(into, [[0.01, 0], [0.04, 0.002], [0.05, 0.03], [0.026, 0.055], [0.03, 0.066]], leather('indigoDeep', 1.6), { sides: 12, fine: 2, seed: 2, turn: ([x, y, z]) => [0.47 + x, 1.0 + y, -0.1 + z] });
  pole(into, through([[-0.5, 1.0, -0.12], [-0.5, 1.13, -0.12]]), () => 0.022, flat(rock('linen', 0.95)), 0, { sides: 8, steps: 3 });
  // A rope to stand behind.
  for (const [x, z] of [[-0.78, 0.98], [0.78, 0.98]] as const) {
    pole(into, through([[x, 0, z], [x + 0.01, 0.92, z]]), (u) => (u > 0.92 ? 0.034 : 0.02), PALE, 0, { sides: 8, steps: 9, seed: x });
    thrown(into, [[0.01, 0.05], [0.05, 0.05], [0.14, 0.02], [0.15, 0]], tinted(OAK, 0.8), { sides: 12, fine: 1, seed: x, turn: ([a, b, c]) => [x + a, b, z + c] });
  }
  cord(into, through([[-0.78, 0.86, 0.98], [0, 0.6, 1.0], [0.78, 0.86, 0.98]]), 0.016, straws('raffiaDark', 1), 0, { turns: 22, strands: 3, steps: 30, sides: 5 });
};

/** The ten of them clubbed together. */
export const theirBanner: Thin = (into, plain) => {
  const [half, top] = [1.25, 3.15];
  for (const m of [-1, 1]) pole(into, through([[m * half, -0.05, 0], [m * (half + 0.02), 1.6, 0.01], [m * (half - 0.02), top + 0.2, 0]]), () => 0.026, PALE, 0, { sides: plain ? 4 : 7, steps: plain ? 1 : 5, plain, seed: m });
  hung(into, (s, t) => {
    const x = mix(-half, half, s);
    return [x, top - 0.09 * Math.sin(s * Math.PI) - t * 0.82 - 0.03 * Math.sin(s * 23), 0.07 * Math.sin(s * 7 + t) * Math.sin(s * Math.PI)];
  }, plain ? 6 : 30, plain ? 1 : 8, { ...wool('oat', 0.92), scale: 2.6 }, (s, t) => 0.95 + 0.1 * noise3(s * 6, t * 3, 5));
  if (plain) return;
  // Round the way it bends; or it would be through it.
  const f: Face = { ...faceOf(-half, 0, half, 0), at: (s, y, d = 0) => [s - half, y - 0.09 * Math.sin((s / (half * 2)) * Math.PI), 0.07 * Math.sin((s / (half * 2)) * 7 + (top - y) / 0.82) * Math.sin((s / (half * 2)) * Math.PI) + d] };
  letters(into, f, 'We Were There', half, 2.68, 0.27, 0.012, flat(rock('rust', 0.7)), 0.021);
  letters(into, f, '(we ran away)', half, 2.45, 0.12, 0.012, SOOT, 0.0105);
};

/** Wherever anything has ever happened there is one of these. */
export const stoodSign: Thin = (into, plain) => {
  board(into, [0, -0.3, 0], [0.02, 1.02, 0], [1, 0, 0], 0.075, 0.06, tinted(GREY, 0.95), { steps: 4, seed: 3, plain });
  board(into, [-0.36, 0.86, 0.045], [0.38, 0.875, 0.045], UP, 0.32, 0.028, tinted(timber('timberPale', 0.72), 1), { steps: 4, seed: 5, plain });
  if (plain) return;
  const f = faceOf(-0.36, 0.06, 0.38, 0.06);
  letters(into, f, 'Stood Here', 0.37, 0.88, 0.094, 0.006, SOOT, 0.0088);
  letters(into, f, 'ha’penny', 0.37, 0.75, 0.08, 0.006, SOOT, 0.0075);
};

// ---------------------------------------------------------------- somebody's front room

/** Where the string goes: right the way round, over the top of everything, on nails. */
const STRING_Y = 2.12;

/** Four walls, and what is on them, all facing in. Nobody has moved anything since they started coming to look at it. */
export const herRoom: Thin = (into, plain) => {
  const { u0, u1, v0, v1, high } = ROOM;
  if (plain) return;
  const wash = lime(0.98);
  // Boards, scrubbed white down the middle, where everybody has walked.
  const n = 23;
  for (let i = 0; i < n; i++) {
    const z = mix(v0, v1, (i + 0.5) / n);
    const w = (v1 - v0) / n;
    const cut = mix(u0 + 1.2, u1 - 1.2, hash(i + 3));
    const own = tinted(timber('timberPale', 0.6), span(i + 9, 0.74, 1.1) * (1 + 0.24 * Math.exp(-(((z + 2.7) / 0.9) ** 2))), span(i + 19, -0.04, 0.06));
    board(into, [u0 - 0.05, -0.02, z], [cut - 0.005, -0.02, z], [0, 0, 1], w - 0.008, 0.04, own, { steps: 4, seed: i });
    board(into, [cut + 0.005, -0.02, z], [u1 + 0.05, -0.02, z], [0, 0, 1], w - 0.008, 0.04, tinted(own, 0.95), { steps: 4, seed: i + 40 });
  }
  quad(into, [[u0, -0.05, v1], [u1, -0.05, v1], [u1, -0.05, v0], [u0, -0.05, v0]], [0, 1, 0], tinted(DARK, 0.4), { shade: 0.3 });
  const near = faceOf(u0, v0, u1, v0);
  const far = faceOf(u1, v1, u0, v1);
  const front = faceOf(u0, v1, u0, v0);
  const end = faceOf(u1, v0, u1, v1);
  for (const [i, f] of [near, far, end].entries()) panel(into, f, { s0: 0, s1: f.long, y0: 0, y1: high, seed: 300 + i, damp: 0.24, step: 0.3, skin: wash, dark: (s, y) => Math.min(1, 0.5 + (high - y) * 0.9) * Math.min(1, 0.62 + Math.min(s, f.long - s) * 0.7) });
  // The one with the square on the other side of it: a door, and a window with a seat, round which there is a wall.
  const [ds, ws] = [v1 - HER_DOOR.v, v1 - CASEMENT.v];
  const bits: readonly (readonly [number, number, number, number])[] = [
    [0, ds - HER_DOOR.half, 0, high], [ds - HER_DOOR.half, ds + HER_DOOR.half, HER_DOOR.high, high], [ds + HER_DOOR.half, ws - CASEMENT.half, 0, high],
    [ws - CASEMENT.half, ws + CASEMENT.half, 0, CASEMENT.sill], [ws - CASEMENT.half, ws + CASEMENT.half, CASEMENT.top, high], [ws + CASEMENT.half, front.long, 0, high],
  ];
  for (const [a, b, lo, hi] of bits) panel(into, front, { s0: a, s1: b, y0: lo, y1: hi, seed: 320, damp: 0.2, step: 0.26, bulge: 0, skin: wash, dark: (_s, y) => Math.min(1, 0.5 + (high - y) * 0.9) });
  // No two of them quite meet, and there is a good deal of daylight out there.
  for (const [f, a, b] of [[near, -0.3, near.long + 0.3], [far, -0.3, far.long + 0.3], [end, -0.3, end.long + 0.3], [front, -0.3, ds - HER_DOOR.half - 0.2], [front, ws + CASEMENT.half + 0.2, front.long + 0.3]] as const)
    quad(into, [f.at(a, -0.1, -0.05), f.at(b, -0.1, -0.05), f.at(b, high + 0.2, -0.05), f.at(a, high + 0.2, -0.05)], f.n, wash, { shade: 0.4 });
  // How thick it is, seen in the window.
  const deep = 0.34;
  const hole = (s: number, y: number, d: number): P3 => front.at(s, y, -d);
  const [wa, wb, lo, hi] = [ws - CASEMENT.half, ws + CASEMENT.half, CASEMENT.sill, CASEMENT.top];
  quad(into, [hole(wa, lo, 0), hole(wa, lo, deep), hole(wa, hi, deep), hole(wa, hi, 0)], [0, 0, -1], wash, { shade: 0.86 });
  quad(into, [hole(wb, lo, deep), hole(wb, lo, 0), hole(wb, hi, 0), hole(wb, hi, deep)], [0, 0, 1], wash, { shade: 0.86 });
  quad(into, [hole(wa, hi, 0), hole(wa, hi, deep), hole(wb, hi, deep), hole(wb, hi, 0)], [0, -1, 0], wash, { shade: 0.6 });
  board(into, hole(wa - 0.06, lo + 0.015, deep / 2 - 0.03), hole(wb + 0.06, lo + 0.02, deep / 2 - 0.03), [1, 0, 0], deep + 0.12, 0.045, tinted(OAK, 1.1), { steps: 4, seed: 6 });
  for (const s of [wa + 0.03, ws, wb - 0.03]) board(into, hole(s, lo, deep - 0.04), hole(s, hi, deep - 0.04), [0, 0, 1], s === ws ? 0.045 : 0.07, 0.05, tinted(OAK, 0.9), { steps: 3, seed: s });
  for (const y of [lo + 0.05, (lo + hi) / 2, hi - 0.03]) board(into, hole(wa, y, deep - 0.04), hole(wb, y, deep - 0.04), UP, y > lo + 0.1 && y < hi - 0.1 ? 0.03 : 0.065, 0.045, tinted(OAK, 0.9), { steps: 3, seed: y });
  // A candle in a saucer, on the end of the sill, for anybody who wants to look in.
  const stub = (p: P3): P3 => { const q = hole(ws - 0.4, lo + 0.04, 0.13); return [q[0] + p[0], q[1] + p[1], q[2] + p[2]]; };
  thrown(into, [[0.03, 0], [0.062, 0.006], [0.07, 0.018], [0.066, 0.019], [0.03, 0.01], [0.004, 0.009]], flat(rock('stonePale', 0.8)), { sides: 14, fine: 2, seed: 3, turn: stub });
  thrown(into, [[0.03, 0.008], [0.025, 0.014], [0.0205, 0.03], [0.021, 0.1], [0.019, 0.112], [0.011, 0.106], [0.003, 0.104]], flat(rock('oatPale', 1.02)), { sides: 12, fine: 2, seed: 5, turn: stub });
  pole(into, through([stub([0, 0.1, 0]), stub([0.002, 0.118, 0.001]), stub([0.005, 0.127, 0.002])]), () => 0.0022, SOOT, 0, { sides: 4, steps: 2 });
  // The door, shut. There are marks on the back of it, up one side, with names; but they are other people's children.
  const [da, db] = [ds - HER_DOOR.half, ds + HER_DOOR.half];
  planks(into, front, da, db, 0.02, () => HER_DOOR.high, 5, timber('moss', 0.62), { seed: 31, ledges: [0.36, 1.5], thick: 0.05, off: -0.1, straps: true });
  for (const s of [da - 0.05, db + 0.05]) beam(into, front, [s, 0], [s, HER_DOOR.high + 0.06], 0.11, { proud: 0.035, seed: s });
  beam(into, front, [da - 0.12, HER_DOOR.high + 0.07], [db + 0.12, HER_DOOR.high + 0.08], 0.13, { proud: 0.045, seed: 3 });
  for (let i = 0; i < 9; i++) pole(into, through([front.at(da - 0.09, 0.72 + i * 0.093 + 0.02 * hash(i), 0.038), front.at(da - 0.02, 0.72 + i * 0.093 + 0.02 * hash(i), 0.038)]), () => 0.004, SOOT, 0, { sides: 4, steps: 1 });
  // Overhead, and low: he had to mind his head, whoever he was.
  quad(into, [[u0, high, v0], [u1, high, v0], [u1, high, v1], [u0, high, v1]], [0, -1, 0], tinted(DARK, 1.3), { shade: 0.5 });
  for (let i = 0; i < 5; i++) board(into, [mix(u0 + 0.5, u1 - 0.5, i / 4), high - 0.08, v0], [mix(u0 + 0.5, u1 - 0.5, i / 4) + 0.02, high - 0.09, v1], UP, 0.17, 0.15, DARK, { steps: 5, seed: i + 60 });
  // The hearth, and what is over it.
  const hs = HEARTH.v - v0;
  quad(into, [end.at(hs - 0.56, 0, 0.02), end.at(hs + 0.56, 0, 0.02), end.at(hs + 0.56, 1.14, 0.02), end.at(hs - 0.56, 1.14, 0.02)], end.n, rock('black', 0.6), { shade: 0.22 });
  for (const m of [-1, 1]) for (let k = 0; k < 4; k++) cobble(into, end.at(hs + m * 0.68, 0.14 + k * 0.28, 0.1), [0.15, 0.145, 0.2], tinted(rock('stone', 0.86), span(k + m * 5, 0.8, 1.12)), { cut: true, turn: [0, end.yaw, 0], seed: k + m * 7, sides: ['front', 'left', 'right'], fine: true });
  board(into, end.at(hs - 0.95, 1.22, 0.14), end.at(hs + 0.95, 1.23, 0.14), UP, 0.17, 0.32, tinted(OAK, 0.9), { steps: 5, seed: 71 });
  board(into, end.at(hs - 1.05, 1.33, 0.16), end.at(hs + 1.05, 1.335, 0.16), [1, 0, 0], 0.36, 0.045, tinted(OAK, 1.1), { steps: 5, seed: 72 });
  cobble(into, end.at(hs, -0.005, 0.42), [0.92, 0.05, 0.36], rock('stone', 0.8), { cut: true, turn: [0, end.yaw, 0], seed: 74, sides: ['front', 'top'], fine: true });
  // Forty-one of them. Nobody has ever brought anything else.
  const plum = glass('madderDeep', 0.62);
  const lid = wool('oat', 0.95);
  const jar = (p: P3, k: number): void => {
    const s = span(k, 0.92, 1.1);
    thrown(into, [[0.012, 0], [0.043, 0.002], [0.047, 0.03], [0.047, 0.088], [0.036, 0.1]], plum, { sides: 9, fine: 1, seed: k, turn: ([x, y, z]) => [p[0] + x * s, p[1] + y * s, p[2] + z * s] });
    thrown(into, [[0.054, 0.082], [0.045, 0.1], [0.04, 0.112], [0.004, 0.117]], tinted(lid, span(k + 5, 0.8, 1.12), span(k + 6, -0.08, 0.08)), { sides: 9, fine: 1, seed: k + 3, turn: ([x, y, z]) => [p[0] + x * s, p[1] + y * s, p[2] + z * s] });
  };
  let many = 0;
  for (let i = 0; i < 9; i++) jar(end.at(hs - 0.92 + i * 0.22 + span(i, -0.02, 0.02), 1.36, 0.14 + span(i + 3, -0.03, 0.05)), many++);
  for (const y of [1.18, 1.56]) {
    const [a, b] = [near.long - 2.9, near.long - 0.12];
    board(into, near.at(a, y, 0.12), near.at(b, y + 0.006, 0.12), [0, 0, 1], 0.24, 0.032, tinted(OAK, 1.0), { steps: 5, seed: y });
    for (const s of [a + 0.3, b - 0.4]) board(into, near.at(s, y - 0.02, 0.02), near.at(s, y - 0.2, 0.015), [1, 0, 0], 0.045, 0.05, OAK, { steps: 1, seed: s });
    for (let i = 0; i < 16; i++) jar(near.at(mix(a + 0.12, b - 0.1, i / 15) + span(many, -0.02, 0.02), y + 0.017, 0.12 + span(many + 9, -0.035, 0.045)), many++);
  }
  // Her bag, by the door, where she could find it in the dark.
  board(into, front.at(ds + 0.86, 1.62, 0.02), front.at(ds + 0.87, 1.62, 0.1), UP, 0.035, 0.03, OAK, { steps: 1, seed: 1 });
  pole(into, (u) => front.at(ds + 0.86 + Math.cos(Math.PI * u) * 0.1, 1.4 + Math.sin(Math.PI * u) * 0.21, 0.09), () => 0.009, leather('bark', 1.1), 0, { sides: 5, steps: 12 });
  pole(into, through([front.at(ds + 0.67, 1.27, 0.12), front.at(ds + 0.86, 1.25, 0.13), front.at(ds + 1.05, 1.27, 0.12)]), (u) => 0.05 + 0.085 * Math.sin(Math.PI * u) ** 0.5, leather('bark', 1.25), 0, { sides: 12, steps: 12, seed: 5 });
  // Wool, right the way round the room; and there is a knot in it for each of them. You would have to count.
  const line = through([front.at(0.02, STRING_Y, 0.03), front.at(front.long - 0.02, STRING_Y - 0.01, 0.03), near.at(0.03, STRING_Y, 0.03), near.at(near.long - 0.03, STRING_Y - 0.01, 0.03), end.at(0.03, STRING_Y, 0.03), end.at(end.long - 0.03, STRING_Y - 0.01, 0.03), far.at(0.03, STRING_Y, 0.03), far.at(far.long - 0.03, STRING_Y - 0.02, 0.03)]);
  const walls = [front, near, end, far];
  const all = walls.reduce((s, f) => s + f.long, 0);
  const at = (d: number): P3 => {
    let s = d;
    for (const f of walls) {
      if (s <= f.long) {
        const span_ = 0.86;
        const k = (s % span_) / span_;
        return f.at(Math.min(f.long - 0.02, Math.max(0.02, s)), STRING_Y - 0.075 * Math.sin(k * Math.PI), 0.028);
      }
      s -= f.long;
    }
    return far.at(far.long - 0.02, STRING_Y, 0.028);
  };
  void line;
  const red = wool('rust', 1.1);
  const steps = 230;
  for (let i = 0; i < steps; i++) pole(into, through([at((i / steps) * all), at(((i + 1) / steps) * all)]), () => 0.0038, wool('oat', 0.95), 0, { sides: 3, steps: 1 });
  for (let i = 0; i < 211; i++) {
    const p = at(((i + 0.5) / 211) * all * 0.985);
    const one = i === 16;
    // Each of them with an end left on it.
    pole(into, through([[p[0], p[1] + 0.012, p[2]], [p[0], p[1] - 0.012, p[2]]]), () => 0.0095, one ? wool('linen', 1.1) : tinted(red, span(i, 0.8, 1.2), span(i + 2, -0.1, 0.1)), 0, { sides: 5, steps: 1 });
    pole(into, through([[p[0], p[1] - 0.01, p[2]], [p[0] + 0.008 * Math.sin(i * 2.2), p[1] - 0.05 - 0.018 * hash(i), p[2] + 0.004]]), () => 0.0032, one ? wool('linen', 1.1) : red, 0, { sides: 3, steps: 1 });
  }
  // What she sits on: it has been a good bucket, and it is upside down.
  const pail = (p: P3): P3 => [BUCKET.u + p[0], p[1], BUCKET.v + p[2]];
  thrown(into, [[0.1, 0.0], [0.142, 0.002], [0.136, 0.12], [0.128, 0.24], [0.12, 0.322], [0.112, 0.334], [0.004, 0.33]], timber('timberPale', 0.7), { sides: 22, fine: 2, seed: 12, turn: pail, tone: (_u, a) => 0.86 + 0.22 * hash(Math.floor((a / TAU) * 11) + 5) });
  for (const [y, r] of [[0.055, 0.143], [0.27, 0.13]] as const) pole(into, (u) => pail([Math.cos(u * TAU) * r, y, Math.sin(u * TAU) * r]), () => 0.0075, metal('ironWorn', 0.9), 0, { sides: 5, steps: 22 });
  // And what there is to offer anybody, on the box that the candles come in.
  const box: P3 = [16.12, 0.24, -3.62];
  crate(into, box[0] - 0.24, box[0] + 0.24, 0, box[1], box[2] - 0.17, box[2] + 0.17, timber('timber', 0.75), 0.62);
  hung(into, (s, t) => { const x = mix(-0.27, 0.27, s); const over = Math.max(0, Math.abs(t - 0.5) - 0.32) / 0.18; return [box[0] + x, box[1] + 0.006 - 0.12 * over ** 1.4 - 0.004 * Math.sin(s * 19) * over, box[2] + (t < 0.5 ? -1 : 1) * Math.min(Math.abs(t - 0.5) / 0.32, 1) * 0.176 + (t < 0.5 ? -1 : 1) * 0.012 * over]; }, 12, 14, wool('oatPale', 0.86), (s) => (Math.abs(s - 0.12) < 0.03 || Math.abs(s - 0.88) < 0.03 ? 0.55 : 1));
  const set = (dx: number, dz: number, s = 1, turned = 0) => (p: P3): P3 => { const [c, n] = [Math.cos(turned), Math.sin(turned)]; return [box[0] + dx + (p[0] * c + p[2] * n) * s, box[1] + 0.008 + p[1] * s, box[2] + dz + (p[2] * c - p[0] * n) * s]; };
  const pot = set(0.09, 0.03, 1, 2.5);
  const brown = glass('moorit', 0.8);
  thrown(into, [[0.05, 0.0], [0.078, 0.016], [0.09, 0.055], [0.078, 0.095], [0.046, 0.112], [0.05, 0.117], [0.03, 0.126], [0.01, 0.129], [0.013, 0.143], [0.002, 0.148]], brown, { sides: 20, fine: 2, seed: 4, turn: pot });
  pole(into, through([pot([0.075, 0.045, 0]), pot([0.115, 0.06, 0]), pot([0.13, 0.098, 0]), pot([0.152, 0.112, 0])]), (u) => mix(0.02, 0.0105, u), brown, 0, { sides: 8, steps: 8 });
  pole(into, (u) => pot([-0.076 - 0.05 * Math.sin(u * Math.PI), 0.028 + 0.072 * u, 0]), () => 0.0085, brown, 0, { sides: 7, steps: 10 });
  for (const [dx, dz, k] of [[-0.05, -0.085, 1], [-0.16, -0.03, 2]] as const) {
    const cup = set(dx, dz, 1, k * 2.1);
    thrown(into, [[0.02, 0.0], [0.03, 0.008], [0.037, 0.034], [0.039, 0.056], [0.035, 0.056], [0.031, 0.03], [0.002, 0.024]], flat(rock('linen', 0.9)), { sides: 14, fine: 2, seed: k, turn: cup });
    pole(into, (u) => cup([-0.036 - 0.018 * Math.sin(u * Math.PI), 0.014 + 0.03 * u, 0]), () => 0.004, flat(rock('linen', 0.9)), 0, { sides: 5, steps: 7 });
  }
  // The one that is open. It is the same one it always is.
  const open = set(-0.09, 0.085, 1.06);
  thrown(into, [[0.012, 0], [0.043, 0.002], [0.047, 0.03], [0.047, 0.08], [0.039, 0.096], [0.034, 0.094], [0.036, 0.078], [0.002, 0.074]], plum, { sides: 14, fine: 2, seed: 8, turn: open });
  pole(into, through([open([0.01, 0.06, 0.0]), open([0.055, 0.15, 0.012])]), () => 0.0042, metal('ironWorn', 1.3), 0, { sides: 5, steps: 2 });
  // A mat, where there was going to be a chair.
  thrown(into, [[0.02, 0.016], [0.3, 0.017], [0.62, 0.014], [0.66, 0.004]], knitted('slate', 1.0), { sides: 26, fine: 2, seed: 9, turn: ([x, y, z]) => [15.5 + x * 1.35, y + 0.005, -3.7 + z], tone: (u) => (Math.floor(u * 9) % 2 ? 1.25 : 0.8) });
};

/** Ladder-backed, with a rush seat. She had them off her mother. */
export const plainChair: Thin = (into, plain) => {
  const wood = timber('timber', 0.8);
  for (const m of [-1, 1]) {
    pole(into, through([[m * 0.19, 0, 0.19], [m * 0.195, 0.45, 0.185]]), () => 0.02, wood, 0, { sides: plain ? 4 : 8, steps: plain ? 1 : 4, plain, seed: m });
    pole(into, through([[m * 0.17, 0, -0.18], [m * 0.17, 0.45, -0.17], [m * 0.165, 0.98, -0.235]]), (u) => (u > 0.97 ? 0.012 : 0.02), wood, 0, { sides: plain ? 4 : 8, steps: plain ? 2 : 8, plain, seed: m + 4 });
    for (const y of [0.16, 0.28]) pole(into, through([[m * 0.19, y, 0.18], [m * 0.17, y, -0.17]]), () => 0.011, wood, 0, { sides: plain ? 3 : 6, steps: 1, plain });
  }
  for (const [y, z] of [[0.2, 0.185], [0.33, 0.185], [0.22, -0.175]] as const) pole(into, through([[-0.19, y, z], [0.19, y, z]]), () => 0.011, wood, 0, { sides: plain ? 3 : 6, steps: 1, plain });
  for (let i = 0; i < 3; i++) {
    const y = 0.6 + i * 0.145;
    const z = -0.19 - (y - 0.45) * 0.12;
    pole(into, through([[-0.165, y, z], [0, y + 0.012, z - 0.03], [0.165, y, z]]), () => 0.03, tinted(wood, 1.06), 0, { sides: plain ? 3 : 6, steps: plain ? 1 : 5, plain, seed: i });
  }
  // Rushes, wound round and round, from each corner in to the middle.
  const rush = straws('stubble', 0.86);
  if (plain) return crate(into, -0.21, 0.21, 0.42, 0.46, -0.19, 0.21);
  for (let i = 0; i < 9; i++) {
    const r = 0.205 * (1 - i / 9.5);
    pole(into, (u) => {
      const a = u * 4;
      const [k, t] = [Math.floor(a) % 4, a % 1];
      const c: readonly (readonly [number, number])[] = [[-1, 1], [1, 1], [1, -1], [-1, -1]];
      const [p, q] = [c[k] as readonly [number, number], c[(k + 1) % 4] as readonly [number, number]];
      return [mix(p[0], q[0], t) * r, 0.452 - 0.0016 * i + 0.003 * Math.sin(u * 60 + i), 0.005 + mix(p[1], q[1], t) * r * 0.92];
    }, () => 0.0125, tinted(rush, span(i, 0.86, 1.14)), 0, { sides: 5, steps: 24, seed: i });
  }
};

/** From one knob to the other, in front of anybody who had been thinking about it; and a card. */
export const chairRope: Thin = (into, plain) => {
  if (plain) return;
  cord(into, through([[-0.2, 0.66, -0.17], [-0.24, 0.6, 0.12], [-0.16, 0.5, 0.24], [0, 0.47, 0.255], [0.16, 0.5, 0.24], [0.24, 0.6, 0.12], [0.2, 0.66, -0.17]]), 0.012, wool('madder', 0.8), 0, { turns: 26, strands: 3, steps: 44, sides: 5 });
  for (const m of [-1, 1]) for (let k = 0; k < 3; k++) pole(into, (u) => [m * 0.17 + Math.cos(u * TAU) * 0.028, 0.64 + k * 0.018 + u * 0.012, -0.19 + Math.sin(u * TAU) * 0.028], () => 0.0085, wool('madder', 0.8), 0, { sides: 4, steps: 10 });
  board(into, [-0.075, 0.4, 0.27], [0.075, 0.405, 0.27], UP, 0.09, 0.006, { ...rock('linen', 1.0), layer: 'clay' }, { steps: 1, seed: 4 });
  letters(into, faceOf(-0.075, 0.275, 0.075, 0.275), 'sat here', 0.075, 0.39, 0.028, 0.002, SOOT, 0.0024);
  // Somebody has been in and lit it.
  pole(into, through([[0.06, 0.462, 0.0], [0.062, 0.462 + 0.075, 0.0]]), (u) => (u < 0.1 ? 0.034 : 0.021), flat(rock('linen', 0.98)), 0, { sides: 9, steps: 6, seed: 3 });
};

/** One of a pair, hung on its edge, at the side of the window. */
export const herShutter: Thin = (into, plain) => {
  const [w, h] = [CASEMENT.half, CASEMENT.top - CASEMENT.sill];
  if (plain) return crate(into, 0, w, 0, h, -0.02, 0.02);
  const f = faceOf(0, 0.0, w, 0.0);
  planks(into, f, 0.005, w - 0.005, 0, () => h, 4, timber('moss', 0.62), { seed: 7, thick: 0.03, ledges: [0.16, h - 0.16] });
  planks(into, faceOf(w, -0.0, 0, -0.0), 0.005, w - 0.005, 0, () => h, 4, timber('moss', 0.56), { seed: 9, thick: 0.03 });
  coin(into, [w - 0.07, h * 0.5, 0.035], [0, 0, 1], 0.03, metal('ironWorn', 1.1), 0, 10);
};

/** And her door, which hangs on its left hand side, if you are stood outside of it. */
export const herLeaf: Thin = (into, plain) => {
  const w = HER_DOOR.half * 2 - 0.03;
  if (plain) return crate(into, 0, w, 0.03, 1.97, -0.03, 0.03);
  planks(into, faceOf(0, 0, w, 0), 0, w, 0.03, () => 1.97, 5, timber('rust', 0.62), { seed: 213, ledges: [0.4, 1.5], straps: true, thick: 0.05 });
  planks(into, faceOf(w, 0, 0, 0), 0, w, 0.03, () => 1.97, 5, timber('rust', 0.5), { seed: 214, thick: 0.05 });
};
