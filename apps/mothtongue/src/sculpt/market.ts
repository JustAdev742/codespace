// Low Carding, on the one day of the week that anybody goes there. The wall with the gap in it, and what has been put up
// for tonight at the other end, and will be down again by the morning, and paid for by somebody else.
//
// Whatever is only ever in the one place is made in it, in the square's own measure: x is across it, z is towards the gap,
// and y is up from the ground.

import { fbm3, hash, noise3 } from '../render/noise.ts';
import { tint } from '../render/palette.ts';
import { BACKCLOTH, GAP, PENS, STAGE, STALL, STEPS, WALL } from '../sim/fairground.ts';
import { sheet } from './house.ts';
import { egg, lump, ring, rough, slab, type Lump, type P3, type Rgb, type Skin } from './kit.ts';
import { DARK, OAK, UP, beam, coping, crate, faceOf, lime, masonry, planks, span, tinted, type Face } from './mason.ts';
import type { Skinned } from './mesh.ts';
import { antlers } from './heights.ts';
import { letters } from './sign.ts';
import { felted, metal, rock, straws, timber, wool } from './skins.ts';
import { straw } from './straw.ts';
import { board, cobble, coin, cord, pole, through } from './sweep.ts';
import { bunting, cot } from './thrums.ts';

type Thin = (into: Skinned, plain: boolean) => void;
const TAU = Math.PI * 2;
const mix = (a: number, b: number, t: number): number => a + (b - a) * t;
const smooth = (t: number): number => {
  const k = Math.min(1, Math.max(0, t));
  return k * k * (3 - 2 * k);
};
const flat = (s: Skin): Skin => ({ ...s, layer: 'clay', scale: 1 });
const CHALK = flat(rock('linen', 1.05));
const PALE = timber('timberPale', 0.8);

/** Cloth, hung up: how far across, and how far down. There are two sides to it. */
function hung(into: Skinned, at: (s: number, t: number) => P3, n: number, m: number, skin: Skin, tone?: (s: number, t: number) => number, shade?: (s: number, t: number) => number): void {
  const rows = Array.from({ length: n + 1 }, (_, i) => Array.from({ length: m + 1 }, (_, j) => at(i / n, 1 - j / m)));
  const [k, d] = [tone ?? ((): number => 1), shade ?? ((): number => 1)];
  sheet(into, rows, skin, (_p, i, j) => k(i / n, 1 - j / m), (_p, i, j) => d(i / n, 1 - j / m));
  sheet(into, [...rows].reverse(), skin, (_p, i, j) => 0.72 * k(1 - i / n, 1 - j / m), (_p, i, j) => 0.7 * d(1 - i / n, 1 - j / m));
}

// ---------------------------------------------------------------- the wall

/** Dry stone, higher than anybody can see over, with room in it for one sheep. */
export const countingWall: Thin = (into, plain) => {
  const { half, high, deep } = WALL;
  const lean = (s: number): number => high - 0.12 + 0.07 * noise3(s * 0.7, 3, 1) + 0.04 * noise3(s * 2.1, 5, 2);
  for (const m of [-1, 1]) {
    const [x0, x1] = m < 0 ? [-half, -GAP.half - 0.16] : [GAP.half + 0.16, half];
    if (plain) {
      crate(into, x0, x1, -0.5, high, GAP.v - deep, GAP.v + deep);
      continue;
    }
    for (const [f, seed] of [[faceOf(x0, GAP.v + deep, x1, GAP.v + deep), 5 + m], [faceOf(x1, GAP.v - deep, x0, GAP.v - deep), 15 + m]] as const)
      masonry(into, f, { s0: 0, s1: f.long, y0: -0.3, y1: high, top: (s) => lean(f.along[0] > 0 ? x0 + s : x1 - s), size: 1.24, seed, green: 0.12, deep: 0.19, tight: 1.13, full: true, trim: true });
    // Up on their edges along the top, like books.
    const f = faceOf(x0, GAP.v, x1, GAP.v);
    coping(into, f, 0, f.long, (s) => lean(x0 + s) + 0.05, { wide: 0.66, thick: 0.17, long: 0.42, seed: 40 + m, bed: deep - 0.15 });
  }
  // One stone either side, stood on end. They were here before the wall was.
  for (const m of [-1, 1]) {
    const x = m * (GAP.half + 0.1);
    if (plain) {
      crate(into, x - 0.17, x + 0.17, -0.5, 2.62, GAP.v - 0.42, GAP.v + 0.42);
      continue;
    }
    const old = rock('stone', 1.02);
    cobble(into, [x + m * 0.02, m > 0 ? 1.12 : 1.05, GAP.v], [0.18, m > 0 ? 1.62 : 1.55, 0.44], old, { seed: 31 + m, cut: true, fine: true, sides: ['front', 'back', 'left', 'right', 'top'], deep: 0.3, turn: [0.01, 0, -m * 0.012], moss: (p, n) => 0.7 * n[1] + noise3(p[0] * 3, p[1] * 1.4, p[2] * 3) - 0.34 });
    // Yan, tan, tethera; and one across for a hand.
    const chalk = faceOf(x - 0.17, GAP.v + 0.46, x + 0.17, GAP.v + 0.46);
    for (let g = 0; g < (m > 0 ? 5 : 3); g++) {
      const [gx, gy] = [0.05 + (g % 2) * 0.13, 1.92 - Math.floor(g / 2) * 0.2 - 0.02 * (g % 2)];
      const stroke = (a: readonly [number, number], b: readonly [number, number]): void => pole(into, through([chalk.at(gx + a[0], gy + a[1], 0), chalk.at(gx + b[0], gy + b[1], 0)]), () => 0.0062, CHALK, 0, { sides: 4, steps: 1 });
      for (let i = 0; i < (m > 0 && g === 4 ? 2 : 4); i++) stroke([i * 0.024, 0.03], [i * 0.024 + span(g * 5 + i, -0.004, 0.004), 0.12]);
      if (!(m > 0 && g === 4)) stroke([-0.012, 0.05], [0.088, 0.1]);
    }
  }
  // What it says over the top of all that, on the back of something else.
  const [a, b] = [GAP.half + 0.42, GAP.half + 2.98];
  for (const x of [a + 0.3, b - 0.32]) board(into, [x, high - 0.4, GAP.v + 0.38], [x + 0.03, high + 0.98, GAP.v + 0.4], [1, 0, 0], 0.09, 0.07, DARK, { steps: 3, seed: x, plain });
  const sign = faceOf(a, GAP.v + 0.46, b, GAP.v + 0.46);
  for (let i = 0; i < 3; i++) board(into, [a + span(i, -0.03, 0.03), high + 0.34 + i * 0.24, GAP.v + 0.45], [b + span(i + 5, -0.05, 0.03), high + 0.36 + i * 0.24, GAP.v + 0.45], UP, 0.232, 0.035, tinted(timber('timber', 0.8), span(i + 9, 0.85, 1.12)), { steps: 5, seed: i, plain });
  if (plain) return;
  letters(into, sign, 'Low Carding', 1.28, high + 0.61, 0.27, 0.034, CHALK, 0.02);
  letters(into, sign, 'one at a time', 1.28, high + 0.335, 0.145, 0.034, CHALK, 0.0115);
  // It has been leaned on, and something has been left.
  for (let i = 0; i < 24; i++) {
    const s = hash(i + 3) < 0.5 ? -1 : 1;
    const x = s * span(i + 40, 1.3, 9);
    straw(into, [[x, 0.0, GAP.v + deep + 0.1], [x + span(i, -0.1, 0.1), span(i + 9, 0.2, 0.42), GAP.v + deep + 0.18], [x + span(i, -0.2, 0.2), span(i + 9, 0.3, 0.5), GAP.v + deep + 0.34]], [0, 0.4, 1], 0.03, felted('moss', 0.8), span(i + 80, 0.7, 1.3), { end: 0.25 });
  }
};

/** What there is to sit on, beside it. It is a stile as well, if she gets up. */
export const countingStool: Thin = (into, plain) => {
  const old = rock('stone', 0.95);
  board(into, [-0.36, 0.44, 0], [0.36, 0.45, 0.01], [0, 0, 1], 0.4, 0.1, old, { steps: 4, seed: 4, plain });
  for (const x of [-0.22, 0.24]) board(into, [x, -0.2, 0], [x + 0.01, 0.42, 0], [0, 0, 1], 0.32, 0.13, tinted(old, 0.9), { steps: 3, seed: x * 9, plain });
};

// ---------------------------------------------------------------- the stage

/** The front of it is sacks, unpicked and sewn together the other way up; and you can still read some of them. */
const skirt = (into: Skinned): void => {
  const { half, high, v0 } = STAGE;
  const run = (a: P3, b: P3, seed: number): void => {
    const long = Math.hypot(b[0] - a[0], b[2] - a[2]);
    const [dx, dz] = [(b[0] - a[0]) / long, (b[2] - a[2]) / long];
    const wave = (s: number, t: number): number => (0.035 * Math.sin(s * long * 5.1 + seed + Math.sin(s * long * 1.7)) + 0.02 * noise3(s * long * 2, seed, t)) * (0.25 + 0.9 * t);
    hung(into, (s, t) => {
      const [w, o] = [s * long, wave(s, t)];
      return [a[0] + dx * w - dz * o, high - 0.02 - t * (high - 0.05 - 0.04 * Math.abs(noise3(s * long * 1.3, seed, 7))), a[2] + dz * w + dx * o];
    }, Math.round(long / 0.085), 6, { ...wool('oat', 0.62), scale: 2.2 }, (s, t) => (Math.floor(s * long / 0.92 + seed) % 2 ? 1.12 : 0.84) * (0.86 + 0.24 * noise3(s * long, t, seed)) * (1 - 0.3 * t * t), (s, t) => 0.66 + 0.34 * Math.min(1, Math.max(0, 0.6 + 9 * wave(s, t))) - 0.12 * t);
  };
  const s = STEPS[0].half + 0.06;
  run([-half, 0, v0 + 0.03], [-s, 0, v0 + 0.03], 1);
  run([s, 0, v0 + 0.03], [half, 0, v0 + 0.03], 2);
  run([half + 0.02, 0, v0], [half + 0.02, 0, STAGE.v1], 3);
  run([-half - 0.02, 0, STAGE.v1], [-half - 0.02, 0, v0], 4);
  const f = faceOf(-half, v0 + 0.1, half, v0 + 0.1);
  letters(into, f, 'Herself!', 1.9, 0.46, 0.31, 0.01, tinted(flat(rock('madderDeep', 1.2)), 1), 0.028);
  letters(into, f, 'in person, twice daily', 1.9, 0.2, 0.15, 0.01, tinted(flat(rock('timber', 0.4)), 1), 0.0125);
  letters(into, f, 'Drawlatch', half * 2 - 1.9, 0.48, 0.27, 0.01, tinted(flat(rock('timber', 0.4)), 1), 0.022);
  letters(into, f, 'please do not feed the goat', half * 2 - 1.9, 0.21, 0.13, 0.01, tinted(flat(rock('timber', 0.4)), 1), 0.0105);
};

export const stage: Thin = (into, plain) => {
  const { half, high, v0, v1 } = STAGE;
  if (plain) {
    crate(into, -half, half, 0, high, v1, v0);
    for (const s of STEPS) crate(into, -s.half, s.half, 0, s.high, s.v1, s.v0);
    for (const m of [-1, 1]) pole(into, through([[m * (BACKCLOTH.half + 0.14), 0, BACKCLOTH.v - 0.05], [m * (BACKCLOTH.half + 0.1), high + BACKCLOTH.top + 0.35, BACKCLOTH.v - 0.05]]), () => 0.06, PALE, 0, { sides: 4, steps: 1, plain });
    pole(into, through([[-BACKCLOTH.half - 0.35, high + BACKCLOTH.top + 0.06, BACKCLOTH.v], [BACKCLOTH.half + 0.35, high + BACKCLOTH.top + 0.02, BACKCLOTH.v]]), () => 0.045, PALE, 0, { sides: 4, steps: 1, plain });
    return;
  }
  // From the front to the back, so that nobody trips on one.
  const n = 26;
  const w = (half * 2) / n;
  for (let i = 0; i < n; i++) {
    const x = -half + w * (i + 0.5);
    const joint = mix(v1 + 1.4, v0 - 1.4, hash(i + 3));
    const own = tinted(timber('timberPale', 0.62), span(i + 60, 0.74, 1.16), span(i + 80, -0.05, 0.08));
    board(into, [x, high - 0.022 + span(i, -0.006, 0.006), v1], [x, high - 0.022, joint - 0.006], [1, 0, 0], w - 0.012, 0.045, own, { steps: 3, seed: i });
    board(into, [x, high - 0.022, joint + 0.006], [x, high - 0.022 + span(i + 9, -0.006, 0.006), v0 + 0.05], [1, 0, 0], w - 0.012, 0.045, tinted(own, 0.95), { steps: 3, seed: i + 40 });
    for (const z of [v0 - 0.1, joint + 0.08, joint - 0.08, v1 + 0.1]) coin(into, [x + 0.05, high + 0.003, z], [0, 1, 0], 0.011, metal('iron', 0.8), 0, 6);
  }
  board(into, [-half, high - 0.1, v0 + 0.02], [half, high - 0.1, v0 + 0.02], UP, 0.13, 0.05, DARK, { steps: 8, seed: 5 });
  skirt(into);
  for (const [i, s] of STEPS.entries()) {
    for (let k = 0; k < 2; k++) board(into, [-s.half, s.high - 0.025, mix(s.v1, s.v0, 0.25 + k * 0.5)], [s.half, s.high - 0.025, mix(s.v1, s.v0, 0.25 + k * 0.5)], [0, 0, 1], 0.245, 0.05, tinted(PALE, span(i * 3 + k, 0.7, 0.95)), { steps: 4, seed: i * 2 + k });
    board(into, [-s.half, s.high * 0.5 - 0.02, s.v0 - 0.03], [s.half, s.high * 0.5 - 0.02, s.v0 - 0.03], UP, s.high - 0.06, 0.03, tinted(OAK, 0.7), { steps: 4, seed: i + 20 });
    for (const m of [-1, 1]) board(into, [m * (s.half - 0.02), s.high * 0.5 - 0.02, s.v1], [m * (s.half - 0.02), s.high * 0.5 - 0.02, s.v0], UP, s.high - 0.05, 0.04, tinted(OAK, 0.8), { steps: 2, seed: i + m + 30 });
  }
  // What the cloth hangs on; and four ropes, one of them to something that is nothing to do with it.
  const top = high + BACKCLOTH.top;
  for (const m of [-1, 1]) {
    const x = m * (BACKCLOTH.half + 0.13);
    pole(into, through([[x, -0.2, BACKCLOTH.v - 0.05], [x + 0.02, 2.2, BACKCLOTH.v - 0.06], [x - m * 0.03, top + 0.42, BACKCLOTH.v - 0.05]]), (u) => 0.062 - 0.02 * u, PALE, 0, { sides: 9, steps: 10, seed: m });
    cord(into, through([[x, top + 0.1, BACKCLOTH.v - 0.05], [x + m * 1.2, top * 0.5, BACKCLOTH.v - 0.9], [x + m * 2.1, 0.02, BACKCLOTH.v - 1.6]]), 0.013, straws('raffiaDark', 0.9), 0, { turns: 60, strands: 3, steps: 60, sides: 4 });
    pole(into, through([[x + m * 2.02, 0.2, BACKCLOTH.v - 1.55], [x + m * 2.14, -0.15, BACKCLOTH.v - 1.63]]), () => 0.022, OAK, 0, { sides: 6, steps: 1 });
    for (let k = 0; k < 4; k++) pole(into, (u) => [x + Math.cos(u * TAU) * 0.062, top + 0.03 + k * 0.024 + u * 0.02, BACKCLOTH.v - 0.05 + Math.sin(u * TAU) * 0.062], () => 0.012, straws('raffiaDark', 0.9), 0, { sides: 5, steps: 12 });
  }
  pole(into, through([[-BACKCLOTH.half - 0.36, top + 0.07, BACKCLOTH.v], [0, top - 0.02, BACKCLOTH.v], [BACKCLOTH.half + 0.36, top + 0.04, BACKCLOTH.v]]), () => 0.043, PALE, 0, { sides: 9, steps: 14, seed: 8 });
  // A bucket, for the part with the fire in it.
  board(into, [-half + 0.5, high + 0.02, v1 + 1.0], [-half + 0.9, high + 0.02, v1 + 1.02], [0, 0, 1], 0.4, 0.03, OAK, { steps: 2, seed: 3 });
};

/** Which colour it is there. It was done in an afternoon, from what somebody had heard, by somebody who paints carts. */
function scene(x: number, y: number): Rgb {
  const c = (name: Parameters<typeof tint>[0], k: number): Rgb => tint(name, k) as unknown as Rgb;
  const over = (a: Rgb, b: Rgb, t: number): Rgb => [mix(a[0], b[0], t), mix(a[1], b[1], t), mix(a[2], b[2], t)];
  const stroke = 0.12 * noise3(x * 1.3, y * 9, 2) + 0.07 * noise3(x * 3.1, y * 21, 5);
  const edge = (d: number, soft = 0.035): number => smooth(0.5 - d / (2 * soft));
  const h = y / BACKCLOTH.top;
  // Late, and going to be late for some time.
  let at = over(c('rust', 1.35), c('stubble', 1.1), smooth((h - 0.42) / 0.12 + stroke));
  at = over(at, c('slate', 1.5), smooth((h - 0.52) / 0.2 + stroke * 1.4));
  at = over(at, c('indigo', 1.35), smooth((h - 0.7) / 0.22 + stroke * 1.4));
  for (let i = 0; i < 26; i++) {
    const [sx, sy] = [span(i + 5, -4.1, 4.1), span(i + 45, 2.55, 3.45)];
    const r = span(i + 9, 0.025, 0.05);
    at = over(at, c('oatPale', 1.05), edge(Math.max(Math.abs(x - sx) + Math.abs(y - sy) * 0.6, 0) - r, 0.02) * 0.85);
  }
  // Three hills; whoever it was could do hills.
  const hill = (base: number, up: number, f: number, seed: number): number => base + up * (0.6 * Math.sin(x * f + seed) + 0.4 * Math.sin(x * f * 2.3 + seed * 3));
  const far = y - hill(1.72, 0.22, 0.62, 1.3);
  at = over(at, over(c('slate', 1.0), c('indigoPale', 0.55), 0.4 + stroke * 2), edge(far));
  const mid = y - hill(1.3, 0.26, 0.8, 4.2);
  at = over(at, over(c('sage', 0.95), c('moss', 1.0), 0.45 + stroke * 2.4), edge(mid));
  at = over(at, c('mossDark', 0.9), edge(Math.abs(mid) - 0.022, 0.03) * 0.8);
  // Hedges, all going the way hedges go in a picture.
  for (const k of [-3.4, -1.6, 0.5, 2.3, 3.7]) at = over(at, c('mossDark', 1.1), edge(Math.abs(x - k - (1.2 - y) * 0.9) - 0.028, 0.03) * edge(mid + 0.05) * 0.75);
  const near = y - hill(0.72, 0.13, 1.1, 2.1);
  at = over(at, over(c('moss', 1.15), c('stubbleDark', 1.0), 0.35 + stroke * 2.2), edge(near));
  // The river, and what is on it.
  const bank = 0.44 + 0.07 * Math.sin(x * 1.5) + 0.02 * Math.sin(x * 5);
  const water = Math.abs(y - bank) - 0.2 - 0.03 * Math.sin(x * 2.2 + 1);
  at = over(at, over(c('indigoPale', 0.95), c('slate', 1.7), 0.5 + 0.5 * Math.sin(y * 44 + Math.sin(x * 3.3) * 2.4)), edge(water));
  at = over(at, c('oatPale', 1.0), edge(Math.abs(water) - 0.014, 0.02) * 0.6);
  // Low, and to the right of the middle, so that it is behind nobody.
  const [bx, by] = [x - 2.35, y - 0.6];
  const hull = Math.max(by - 0.03 - bx * bx * 0.16, -by - 0.16 + bx * bx * 0.2, Math.abs(bx) - 0.62);
  at = over(at, c('timber', 0.75), edge(hull, 0.025));
  // A goat, by somebody who had been told about one.
  const [gx, gy] = [x - 2.3, y - 0.92];
  const body = Math.hypot(gx / 0.23, gy / 0.14) - 1;
  const legs = Math.max(Math.abs(Math.abs(gx) - 0.14) - 0.026, gy, -gy - 0.27);
  const head = Math.hypot((gx + 0.27) / 0.1, (gy - 0.17) / 0.1) - 1;
  at = over(at, c('oatPale', 1.12), Math.max(edge(body * 0.14, 0.022), edge(legs, 0.02), edge(head * 0.1, 0.022)));
  const horn = Math.min(Math.abs(Math.hypot(gx + 0.17, gy - 0.3) - 0.12) - 0.022 + (gx + 0.17 > 0.06 ? 1 : 0), 9);
  at = over(at, c('timber', 0.5), edge(horn, 0.02) * (gy > 0.22 ? 1 : 0));
  const crown = Math.max(Math.abs(gx + 0.28) - 0.09, gy - 0.4 - 0.05 * Math.abs(((gx + 0.28) * 34) % 2 - 1), 0.27 - gy);
  at = over(at, c('gold', 1.0), edge(crown, 0.018));
  // Sheep. It is Low Carding. Nobody would have come in if there hadn't been any sheep.
  for (let i = 0; i < 15; i++) {
    const [sx, sy] = [span(i + 105, -4.1, 1.2), span(i + 145, 0.86, 1.18)];
    const d = Math.hypot((x - sx) / 0.085, (y - sy) / 0.055) - 1;
    at = over(at, c('timber', 0.4), edge(Math.hypot((x - sx + 0.09) / 0.03, (y - sy - 0.012) / 0.028) * 0.03 - 0.03, 0.014));
    at = over(at, c('oatPale', 1.05), edge(d * 0.06, 0.016) * edge(mid + 0.1));
  }
  return over(at, [at[0] * 0.8, at[1] * 0.78, at[2] * 0.74], 0.5 + 0.5 * noise3(x * 0.8 + 9, y * 0.8, 3));
}
export const backcloth: Thin = (into, plain) => {
  const { half, top, v } = BACKCLOTH;
  const y0 = STAGE.high + 0.03;
  const billow = (x: number, y: number): number => (0.05 * Math.sin(x * 1.9 + 0.8 * Math.sin(y * 1.1)) + 0.03 * noise3(x * 1.3, y * 0.7, 4) + 0.016 * Math.sin(x * 9 + y)) * (1 - 0.75 * (y / top) ** 2);
  const [n, m] = plain ? [18, 5] : [186, 76];
  const base = into.position.length / 3;
  hung(into, (s, t) => {
    const [x, y] = [mix(-half, half, s), (1 - t) * top];
    // It hangs from rings, and between the rings it hangs from nothing.
    const sag = 0.045 * Math.abs(Math.sin(((x + half) / 0.725) * Math.PI)) * smooth((y / top - 0.8) / 0.2);
    return [x, y0 + y - sag, v + billow(x, y)];
  }, n, m, { ...rock('lime', 1), layer: 'brush', scale: 0.5, rough: 0.86, fuzz: 0.12 }, undefined, (s, t) => 0.8 + 0.2 * Math.min(1, 0.6 + 5 * billow(mix(-half, half, s), (1 - t) * top)));
  if (plain) return;
  // Painted on the one side. On the other it is a sail.
  const many = (n + 1) * (m + 1);
  for (let i = 0; i < many; i++) {
    const c = scene(into.position[(base + i) * 3] as number, (into.position[(base + i) * 3 + 1] as number) - y0);
    for (let k = 0; k < 3; k++) into.color[(base + i) * 3 + k] = c[k as 0];
  }
  const sail = tint('oat', 0.6);
  for (let i = many; i < many * 2; i++) for (let k = 0; k < 3; k++) into.color[(base + i) * 3 + k] = (sail[k as 0] as number) * 0.9;
  for (let i = 0; i <= 12; i++) {
    const x = mix(-half + 0.02, half - 0.02, i / 12);
    pole(into, (u) => [x, y0 + top - 0.005 + Math.cos(u * TAU) * 0.055, v + Math.sin(u * TAU) * 0.055], () => 0.008, metal('ironWorn', 1.0), 0, { sides: 5, steps: 14 });
  }
};

/** Canvas, on a hoop, on a pole. Whoever did the hills was asked to do a face as well. */
export const canvasMoon: Thin = (into, plain) => {
  const [r, up] = [0.72, 1.46];
  pole(into, through([[0.02, 0.0, -0.02], [0, 0.6, -0.03], [0, up + r * 0.6, -0.03]]), () => 0.03, PALE, 0, { sides: plain ? 4 : 8, steps: plain ? 1 : 6, plain, seed: 2 });
  for (const a of [0, 2.1, 4.2]) board(into, [0, 0.34, -0.02], [Math.sin(a) * 0.36, 0.01, Math.cos(a) * 0.36 - 0.02], UP, 0.05, 0.035, OAK, { steps: 2, seed: a, plain });
  const [n, m] = plain ? [10, 2] : [44, 9];
  const face: P3[][] = Array.from({ length: n + 1 }, (_, i) => Array.from({ length: m + 1 }, (_, j) => {
    const [a, d] = [-(i / n) * TAU, Math.max(1e-3, (j / m) * r)];
    return [Math.sin(a) * d, up + Math.cos(a) * d, 0.035 * (1 - (d / r) ** 2) + 0.008 * noise3(Math.sin(a) * d * 5, Math.cos(a) * d * 5, 1)] as P3;
  }));
  const white: Skin = { ...rock('stubble', 1.35), layer: 'brush', scale: 0.8, rough: 0.8, fuzz: 0.1 };
  // It was gold to begin with, and then it was left out.
  const tone = (p: P3): number => 0.86 + 0.24 * fbm3(p[0] * 2.2, p[1] * 2.2, 3, 3) - 0.24 * smooth((Math.hypot(p[0], p[1] - up) / r - 0.75) / 0.25);
  sheet(into, face, white, tone);
  sheet(into, [...face].reverse().map((row) => row.map(([x, y, z]) => [x, y, z - 0.02] as P3)), { ...wool('oat', 0.55), scale: 2.4 }, () => 0.8);
  if (plain) return;
  pole(into, (u) => [Math.sin(u * TAU) * (r + 0.006), up + Math.cos(u * TAU) * (r + 0.006), -0.004], () => 0.017, timber('timber', 0.8), 0, { sides: 6, steps: 60 });
  const dark = flat(rock('timber', 0.36));
  const line = (points: readonly P3[], w: number, steps = 12): void => pole(into, through(points), (u) => w * (0.45 + 0.75 * Math.sin(Math.min(1, u * 1.15) * Math.PI) ** 0.5), dark, 0, { sides: 5, steps });
  const z = 0.036;
  // Asleep, or being tactful.
  for (const m2 of [-1, 1]) {
    line([[m2 * 0.37, up + 0.14, z - 0.012], [m2 * 0.25, up + 0.075, z], [m2 * 0.13, up + 0.13, z]], 0.0125);
    for (let k = 0; k < 4; k++) line([[m2 * (0.17 + k * 0.055), up + 0.09 - 0.012 * (1.5 - Math.abs(k - 1.5)), z], [m2 * (0.165 + k * 0.066), up + 0.045 - 0.014 * (1.5 - Math.abs(k - 1.5)), z]], 0.006, 3);
    line([[m2 * 0.42, up + 0.3, z - 0.018], [m2 * 0.26, up + 0.35, z - 0.008], [m2 * 0.11, up + 0.28, z]], 0.011);
    coin(into, [m2 * 0.4, up - 0.12, z - 0.014], [m2 * 0.12, 0, 1], 0.085, flat(rock('rust', 1.35)), 0, 18);
  }
  line([[0.03, up + 0.13, z], [0.075, up - 0.03, z + 0.004], [0.0, up - 0.065, z]], 0.011);
  line([[-0.2, up - 0.21, z - 0.004], [-0.02, up - 0.285, z], [0.17, up - 0.2, z - 0.004]], 0.015);
  line([[-0.07, up - 0.355, z - 0.008], [0.06, up - 0.35, z - 0.008]], 0.008, 4);
};

/** Shears, hung up by the handle, points in the air, so that from the front it is all arms. */
export const shearRack: Thin = (into, plain) => {
  for (const m of [-1, 1]) {
    board(into, [m * 0.78, 0, 0], [m * 0.76, 1.0, 0], [1, 0, 0], 0.07, 0.06, OAK, { steps: 3, seed: m, plain });
    board(into, [m * 0.77, 0.03, -0.26], [m * 0.77, 0.03, 0.26], UP, 0.07, 0.07, DARK, { steps: 2, seed: m + 4, plain });
  }
  for (const y of [0.52, 0.94]) board(into, [-0.84, y, 0], [0.84, y + 0.015, 0], UP, 0.075, 0.05, tinted(OAK, 0.9), { steps: 5, seed: y * 7, plain });
  const steel = { ...metal('iron', 1.5), rough: 0.34 };
  for (let i = 0; i < 7; i++) {
    const t = i / 6 - 0.5;
    const [x, lean] = [t * 1.34, t * 1.15 + span(i, -0.05, 0.05)];
    const at = (side: number, up: number, z = 0): P3 => {
      const [c, s] = [Math.cos(lean), Math.sin(lean)];
      return [x + side * c + up * s, 0.62 + up * c - side * s, 0.045 + (i % 2) * 0.012 + z];
    };
    for (const m of [-1, 1]) {
      // One long blade each side, and a bow of the same steel between them, that wants them open.
      pole(into, through([at(m * 0.03, -0.24), at(m * 0.078, -0.1), at(m * 0.055, 0.12), at(m * 0.032, 0.26)]), () => 0.0125, steel, 0, { sides: plain ? 4 : 7, steps: plain ? 2 : 9, plain });
      board(into, at(m * 0.036, 0.24, m * 0.004), at(m * 0.007, 0.98, m * 0.004), [Math.cos(lean), -Math.sin(lean), 0], 0.062, 0.009, steel, { steps: plain ? 1 : 4, seed: i + m, plain });
    }
    pole(into, (u) => at(Math.cos(Math.PI * (1 + u)) * 0.032, -0.24 + Math.sin(Math.PI * (1 + u)) * 0.05), () => 0.0125, steel, 0, { sides: plain ? 4 : 7, steps: plain ? 3 : 8, plain });
    if (!plain) pole(into, (u) => at(0.09 * Math.cos(u * TAU), 0.02 + u * 0.03, 0.02 * Math.sin(u * TAU)), () => 0.009, wool('rust', 1.1), 0, { sides: 5, steps: 14 });
  }
};

/** Somebody has lent it. He would like it back in the one piece. */
export const stageHorns: Thin = (into, plain) => {
  pole(into, through([[0.02, 0, 0], [0, 1.0, 0], [0.01, 1.98, 0]]), () => 0.032, PALE, 0, { sides: plain ? 4 : 8, steps: plain ? 1 : 6, plain, seed: 6 });
  for (const a of [0.5, 2.6, 4.7]) board(into, [0, 0.4, 0], [Math.sin(a) * 0.38, 0.01, Math.cos(a) * 0.38], UP, 0.05, 0.035, OAK, { steps: 2, seed: a, plain });
  board(into, [0, 1.74, 0.03], [0, 2.08, 0.03], [1, 0, 0], 0.24, 0.045, DARK, { steps: 4, seed: 7, plain });
  antlers(into, [0, 1.94, 0.02], 0.64, 0.8, plain);
  if (plain) return;
  cord(into, through([[-0.1, 1.86, 0.06], [0, 1.8, 0.075], [0.1, 1.87, 0.06]]), 0.008, straws('raffiaPale', 0.9), 0, { turns: 9, strands: 3, steps: 18, sides: 4 });
  // Its ticket.
  board(into, [0.0, 1.8, 0.09], [0.015, 1.62, 0.1], [1, 0, 0], 0.1, 0.004, { ...rock('linen', 0.95), layer: 'clay' }, { steps: 2, seed: 2 });
};

// ---------------------------------------------------------------- the stall

/** They only sell the one thing, and they only say what it is. */
export const woolStall: Thin = (into, plain) => {
  const { hu, hv, high } = STALL;
  // Its front is towards the middle of the square: made facing z, and turned when it is put there.
  if (plain) {
    crate(into, -hv, hv, 0, high, -hu, hu);
    for (const m of [-1, 1]) for (const z of [-hu - 0.5, hu]) pole(into, through([[m * (hv + 0.06), 0, z], [m * (hv + 0.06), z > 0 ? 2.1 : 2.45, z]]), () => 0.04, OAK, 0, { sides: 4, steps: 1, plain });
    crate(into, -hv - 0.25, hv + 0.25, 2.2, 2.3, -hu - 0.6, hu + 0.35);
    return;
  }
  const f = faceOf(-hv, hu, hv, hu);
  planks(into, f, 0, f.long, 0.04, () => high - 0.05, 12, tinted(timber('slate', 0.5), 1), { seed: 4, thick: 0.03 });
  for (const m of [-1, 1]) {
    const side = m > 0 ? faceOf(hv, hu, hv, -hu) : faceOf(-hv, -hu, -hv, hu);
    planks(into, side, 0, side.long, 0.04, () => high - 0.05, 4, tinted(timber('slate', 0.46), 1), { seed: 14 + m, thick: 0.03 });
  }
  for (let i = 0; i < 4; i++) board(into, [-hv - 0.08, high - 0.02, -hu + 0.02 + (i + 0.5) * 0.235], [hv + 0.08, high - 0.02 + span(i, -0.004, 0.004), -hu + 0.02 + (i + 0.5) * 0.235], [0, 0, 1], 0.228, 0.045, tinted(PALE, span(i + 3, 0.7, 0.95)), { steps: 5, seed: i });
  for (const m of [-1, 1]) for (const z of [-hu - 0.5, hu]) pole(into, through([[m * (hv + 0.06), -0.1, z], [m * (hv + 0.07), 1, z], [m * (hv + 0.05), z > 0 ? 2.14 : 2.5, z]]), () => 0.036, OAK, 0, { sides: 8, steps: 5, seed: m + z });
  // Unbleached. They saw no reason to bleach it.
  const reach = hv + 0.24;
  const fall = (s: number): number => 0.09 * Math.sin(s * Math.PI) ;
  hung(into, (s, t) => {
    const x = mix(-reach, reach, s);
    const z = mix(-hu - 0.62, hu + 0.34, t);
    return [x, mix(2.5, 2.1, t) - fall(s) - 0.05 * Math.sin(t * Math.PI) + 0.012 * noise3(x * 3, z * 3, 5), z];
  }, 30, 12, { ...wool('oat', 0.86), scale: 2.6 }, (s, t) => 0.94 + 0.12 * noise3(s * 5, t * 3, 2));
  hung(into, (s, t) => {
    const x = mix(-reach, reach, s);
    return [x, 2.1 - fall(s) - t * (0.2 + 0.035 * Math.abs(Math.sin(s * 9 * Math.PI))), hu + 0.34 + 0.02 * Math.sin(s * 31) * t];
  }, 54, 3, { ...wool('oat', 0.8), scale: 2.6 });
  // Fleeces, rolled, inside out, the way they are meant to be; and one that isn't, to show you.
  const grey = [wool('oatPale', 0.9), wool('stone', 0.95), wool('oat', 0.95), wool('moorit', 1.3), wool('oatPale', 0.82), wool('stoneDark', 1.15)];
  for (let i = 0; i < 6; i++) {
    const [x, z, r] = [mix(-hv + 0.22, hv - 0.24, i / 5), -0.08 + 0.07 * (i % 2), span(i, 0.15, 0.18)];
    const own = grey[i] as Skin;
    pole(into, (u) => {
      const a = u * TAU * 2.6;
      const d = r * (1 - 0.86 * u);
      return [x + Math.cos(a) * d, high + r * 0.98 + Math.sin(a) * d * 0.95, z + 0.12 + 0.03 * u];
    }, (u) => 0.042 - 0.012 * u, { ...own, scale: 5 }, 0, { sides: 6, steps: 34, seed: i });
    pole(into, through([[x, high + r * 0.95, z - 0.17], [x, high + r, z + 0.11]]), (u) => r * (0.92 + 0.08 * Math.sin(u * 3)), { ...tinted(own, 0.92), scale: 4 }, 0, { sides: 14, steps: 4, seed: i + 3 });
    cord(into, (u) => [x + Math.cos(u * TAU) * (r + 0.012), high + r * 0.98 + Math.sin(u * TAU) * (r + 0.012), z - 0.02], 0.007, straws('raffiaDark', 1), 0, { turns: 18, strands: 2, steps: 24, sides: 4 });
  }
  const sign: Face = faceOf(-0.82, hu + 0.37, 0.82, hu + 0.37);
  board(into, [-0.84, 2.2, hu + 0.34], [0.84, 2.21, hu + 0.34], UP, 0.3, 0.035, tinted(timber('timber', 0.8), 0.95), { steps: 4, seed: 8 });
  letters(into, sign, 'Wool', 0.82, 2.1, 0.2, 0.02, CHALK, 0.0155);
  letters(into, faceOf(-hv, hu + 0.04, hv, hu + 0.04), 'some of it is grey', hv, 0.52, 0.17, 0.02, CHALK, 0.0125);
};

/** What is in it is what it says is in it. */
export function woolBale(): Lump[] {
  const skin = { ...wool('oat', 0.86), scale: 3.4 };
  const l: Lump[] = [lump(rough(slab([0, 0.235, 0], [0.42, 0.25, 0.52], 0.15), (x, y, z) => 0.026 * noise3(x * 4, y * 4, z * 4) + 0.01 * noise3(x * 13, y * 11, z * 13)), 0, skin)];
  for (const x of [-1, 1]) for (const z of [-1, 1]) l.push(lump(egg([x * 0.37, 0.4, z * 0.46], [0.07, 0.06, 0.07]), 0, skin, 0.05));
  for (const z of [-0.2, 0.22]) l.push(lump(ring([0, 0.235, z], 0.43, 0.262, 0.012, [Math.PI / 2, 0, 0]), 0, straws('raffiaDark', 0.9), 0.012));
  return l;
}

// ---------------------------------------------------------------- round about it

/** Where it is all taken to, and comes back from as less. Anybody could have told them; so nobody did. */
export const woolHouse = cot({
  id: 'hens', size: { hx: 5.1, hz: 2.3 }, eave: 3.05, ridge: 5.0, seed: 1410, coat: null, door: { s: -1.7, skin: timber('slate', 0.6), high: 1.95, wide: 1.5 }, chimney: 3.6, sag: 0.2,
  front: [{ s: 1.2, wide: 0.6, high: 0.62, shutters: timber('slate', 0.6) }, { s: 3.2, wide: 0.6, high: 0.62, shutters: timber('slate', 0.6) }, { s: -3.9, wide: 0.5, high: 0.55 }],
  more: (into, f, plain) => {
    // The beam it goes up on.
    const s = 3.4;
    board(into, f.at(s, 2.96, -0.3), f.at(s, 3.02, 1.05), UP, 0.17, 0.14, DARK, { steps: 3, seed: 2, plain });
    if (plain) return;
    coin(into, f.at(s, 2.86, 0.9), [1, 0, 0], 0.1, metal('ironWorn', 1), 0, 14);
    cord(into, through([f.at(s, 2.9, 0.96), f.at(s + 0.02, 1.9, 0.98), f.at(s, 1.02, 0.94)]), 0.014, straws('raffiaDark', 1), 0, { turns: 30, strands: 3, steps: 40, sides: 5 });
    pole(into, (u) => f.at(s + 0.07 * Math.sin(u * 4.2), 1.0 - 0.09 * Math.cos(u * 4.2) - 0.08, 0.94), () => 0.014, metal('iron', 1.1), 0, { sides: 6, steps: 12 });
    letters(into, f, 'Wool', 6.3, 2.36, 0.4, 0.06, CHALK, 0.03);
  },
});
export const lowHouse = cot({
  id: 'hens', size: { hx: 2.6, hz: 1.95 }, eave: 2.2, ridge: 3.75, seed: 1440, coat: lime(0.86), door: { s: 0.5, skin: timber('rust', 0.6), high: 1.76, wide: 0.88 }, chimney: -1.6, sag: 0.2,
  front: [{ s: -1.1, wide: 0.54, high: 0.54, shutters: timber('rust', 0.6), lit: 0.4 }, { s: 1.8, wide: 0.44, high: 0.46 }],
});
export const lowInn = cot({
  id: 'hens', size: { hx: 3.5, hz: 2.1 }, eave: 2.6, ridge: 4.35, seed: 1470, coat: lime(0.78), door: { s: 0.2, skin: timber('sage', 0.6), high: 1.85, wide: 1.0 }, chimney: 2.5, sag: 0.26,
  front: [{ s: -1.5, wide: 0.62, high: 0.6, shutters: timber('sage', 0.6), lit: 0.6 }, { s: 1.9, wide: 0.62, high: 0.6, shutters: timber('sage', 0.6), lit: 0.6 }],
  more: (into, f, plain) => {
    // Its sign has a sheep on it. It has had other things on it.
    const s = 3.5 + 0.2;
    beam(into, f, [s - 0.02, 2.3], [s + 0.02, 2.32], 0.1, { proud: 0.05, seed: 3 });
    board(into, f.at(s + 0.9, 2.42, 0.02), f.at(s + 0.9, 2.44, 0.95), UP, 0.07, 0.06, DARK, { steps: 2, seed: 5, plain });
    board(into, f.at(s + 0.9, 1.85, 0.16), f.at(s + 0.9, 1.86, 0.9), UP, 0.66, 0.04, timber('indigoDeep', 1.2), { steps: 2, seed: 6, plain });
  },
});

/** Little flags, from the corners of the one end to the corners of the other. */
export const fairFlags: Thin = (into, plain) => {
  if (plain) return;
  const top = STAGE.high + BACKCLOTH.top + 0.3;
  bunting(into, [-BACKCLOTH.half - 0.1, top, BACKCLOTH.v], [-11.7, 3.3, -6.4], 0.45, 11);
  bunting(into, [BACKCLOTH.half + 0.1, top, BACKCLOTH.v], [12.4, 3.0, -8.6], 0.5, 12);
  bunting(into, [-11.6, 3.2, 1.2], [-GAP.half - 0.1, 2.75, GAP.v - 0.3], 0.7, 13);
  bunting(into, [GAP.half + 0.1, 2.8, GAP.v - 0.3], [13.2, 2.9, 3.4], 0.75, 14);
};

/** What has been dropped since Tuesday. They have each got it down as somebody else's turn. */
export const fairLitter: Thin = (into, plain) => {
  if (plain) return;
  const [dry, old] = [straws('raffia', 0.74), straws('stubbleDark', 1.0)];
  // Along the front of the pens, under the stage's skirt, round the stall, in at the gap; and wherever it has blown to.
  const heaps = [[PENS.u0 - 0.8, -1.4, 0.7, 4.6], [0, STAGE.v0 + 0.5, 4.6, 0.45], [STALL.u + 1.4, STALL.v, 0.8, 2.2], [0, GAP.v - 1.4, 2.2, 1.2], [0, -2.2, 7.6, 5.4], [-4.6, -4, 4.4, 4.6]] as const;
  for (let i = 0; i < 170; i++) {
    const [u, v, a, b] = heaps[i % heaps.length] as (typeof heaps)[number];
    const [x, z] = [u + a * span(i * 7 + 1, -1, 1), v + b * span(i * 7 + 2, -1, 1)];
    const way = span(i * 7 + 3, 0, TAU);
    const many = 3 + Math.floor(hash(i * 7 + 4) * 5);
    for (let k = 0; k < many; k++) {
      const turn = way + span(i * 31 + k * 5, -0.9, 0.9);
      const long = span(i * 31 + k * 5 + 1, 0.1, 0.26);
      const [cx, cz] = [x + span(i * 31 + k * 5 + 2, -0.12, 0.12), z + span(i * 31 + k * 5 + 3, -0.12, 0.12)];
      const [dx, dz] = [Math.cos(turn) * long, Math.sin(turn) * long];
      straw(into, [[cx - dx, 0.012, cz - dz], [cx, 0.02 + 0.02 * hash(i + k), cz], [cx + dx, 0.012, cz + dz]], [0, 1, 0.1], span(i * 31 + k * 5 + 4, 0.012, 0.021), k % 3 ? dry : old, span(i + k * 11, 0.7, 1.15), { flat: true, foot: 0.8, end: 0.7 });
    }
  }
};

/** A pole at each of the corners that hasn't got a house on it. */
export const mayPost: Thin = (into, plain) => pole(into, through([[0, -0.2, 0], [0.02, 1.6, 0], [0, 3.35, 0.01]]), (u) => 0.05 - 0.012 * u, PALE, 0, { sides: plain ? 4 : 8, steps: plain ? 1 : 6, plain, seed: 3 });
