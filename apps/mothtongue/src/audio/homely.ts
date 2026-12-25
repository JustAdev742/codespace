// What there was to hear before there was anything to be frightened of: a wheel, wet clay, a hen, a ferry. And the
// noise a thread makes, coming out of a cloth, which is the noise of all of that stopping.

import { Filter, RATE, between, breath, filter, finish, loop, ring, silence, thud, type Rand } from './dsp.ts';
import { FLAW, grains, hump, one, punch, type Make } from './stuff.ts';
import { bleat, cluck } from './voice.ts';

/** How long it takes the wheel to go round. */
const ROUND = (Math.PI * 2) / 2.85;

/** Oak on oak on grease. There is one place where it has always caught. */
const potter: Make = (r) => {
  const cross = 0.4;
  const x = silence(ROUND * 3 + cross);
  const low = new Filter(105, 0.8);
  const mid = new Filter(330, 0.9);
  for (let i = 0; i < x.length; i++) {
    const u = (i / RATE / ROUND) * Math.PI * 2;
    const n = r() * 2 - 1;
    x[i] = low.run(n).band * (0.62 + 0.3 * Math.sin(u)) + mid.run(n).band * (0.09 + 0.07 * Math.sin(u + 1.9));
  }
  for (let k = 0; k < 4; k++) {
    const at = k * ROUND + 0.31;
    thud(x, at, 170, 96, 0.08, 0.5, 0.02);
    ring(x, at + 0.012, [[410, 0.16, 0.03], [905, 0.08, 0.02]], 1, r);
    thud(x, at + ROUND * 0.52, 140, 88, 0.06, 0.24, 0.02);
    // And somewhere under it something wants oil.
    breath(x, r, { at: at + ROUND * 0.7, long: 0.26, gain: 0.05, freq: (t) => 1180 + 160 * t, q: 14, shape: hump });
  }
  return finish(loop(x, cross), 0.6, 0);
};

/** Two hands, going nowhere, and all of it going past them. */
const slick: Make = (r) => {
  const cross = 0.5;
  const x = silence(ROUND * 2 + cross);
  const wet = new Filter(1500, 0.8);
  const top = new Filter(3900, 0.6);
  let g = 0.5;
  let to = 0.5;
  for (let i = 0; i < x.length; i++) {
    const u = (i / RATE / ROUND) * Math.PI * 2;
    if (i % 2600 === 0) to = 0.3 + 0.7 * r();
    g += (to - g) * 0.0009;
    if (i % 64 === 0) wet.tune(1250 + 500 * Math.sin(u + 0.7) + 420 * g, 0.9);
    const n = r() * 2 - 1;
    x[i] = wet.run(n).band * (0.16 + 0.24 * g) + top.run(n).band * 0.07 * g;
  }
  // It lets go of a thumb, and gets hold of it again.
  for (let i = 0; i < 15; i++) {
    const at = 0.1 + i * 0.3 + 0.16 * r();
    const f = between(r, 280, 620);
    thud(x, at, f, f * between(r, 1.3, 1.9), 0.035, 0.09 * between(r, 0.4, 1), 0.02);
  }
  filter(x, 'low', 5200, 0.6);
  return finish(loop(x, cross), 0.5, 0);
};

/** Bronze, going from where it was to where it is going to be. */
const pour: Make = (r) => {
  const x = silence(7.5);
  // The door, and a long iron spoon.
  breath(x, r, { at: 0.02, long: 0.5, gain: 0.5, freq: (t) => 420 + 500 * t, q: 5, shape: hump });
  ring(x, 0.5, FLAW.map(([f, g, t]) => [f * 1.6, g * 0.35, t * 0.3] as const), 0.5, r);
  const roar = new Filter(200, 0.6);
  const edge = new Filter(900, 0.5);
  const fizz = new Filter(5600, 0.6);
  let wob = 0.5;
  let to = 0.5;
  for (let i = 0; i < x.length; i++) {
    const t = i / RATE;
    if (i % 1900 === 0) to = r();
    wob += (to - wob) * 0.0011;
    const on = Math.min(1, Math.max(0, (t - 0.7) / 0.9)) * Math.min(1, Math.max(0, (7.3 - t) / 2.9)) ** 1.5;
    if (i % 64 === 0) roar.tune(170 + 190 * on + 80 * wob, 0.6);
    const n = r() * 2 - 1;
    x[i] = (x[i] as number) + on * (roar.run(n).low * (0.62 + 0.3 * wob) + edge.run(n).band * 0.2 * wob + fizz.run(n).band * 0.1 * wob * wob);
  }
  for (let i = 0; i < 46; i++) {
    const at = 1.1 + 4.4 * r();
    thud(x, at, between(r, 90, 170), between(r, 60, 90), 0.12, 0.2 * r(), 0.03);
  }
  grains(x, r, { from: 1.2, to: 6.6, n: 130, gain: 0.28, low: 2600, high: 7600, t60: 0.004, fall: 0.8 });
  return finish(x, 0.85, 0.5);
};
/** Whatever it is, it is getting smaller, and it doesn't like it. */
const tink: Make = (r) => {
  const x = silence(0.4);
  const k = between(r, 0.82, 1.3);
  ring(x, 0, [[1330 * k, 0.4, 0.09], [2210 * k, 0.6, 0.075], [3470 * k, 0.4, 0.05], [5230 * k, 0.22, 0.03]], 0.8, r);
  breath(x, r, { at: 0, long: 0.012, gain: 0.3, freq: 5200, q: 0.7 });
  return finish(x, 0.5, 0.05);
};

/** Two edges going past each other, and a thread that was in between. */
const snip: Make = (r) => {
  const x = silence(0.34);
  const k = between(r, 0.94, 1.08);
  // Open; and then shut, which is the shorter of the two.
  breath(x, r, { at: 0, long: 0.09, gain: 0.16, freq: (t) => (3100 + 1500 * t) * k, q: 3.2, shape: hump });
  breath(x, r, { at: 0.12, long: 0.075, gain: 0.5, freq: (t) => (3600 + 3000 * t) * k, q: 2.6, shape: (t) => t ** 1.6 });
  grains(x, r, { from: 0.125, to: 0.195, n: 16, gain: 0.2, low: 2600, high: 6400, t60: 0.004 });
  ring(x, 0.196, [[1720 * k, 0.5, 0.018], [2890 * k, 0.45, 0.014], [4630 * k, 0.3, 0.01]], 0.8, r);
  thud(x, 0.198, 420, 240, 0.024, 0.28, 0.01);
  return finish(x, 0.6, 0.03);
};

/** A block of pear wood, on a peg, against another one. */
const tock: Make = (r) => {
  const x = silence(0.2);
  const k = between(r, 0.9, 1.14);
  breath(x, r, { at: 0, long: 0.05, gain: 0.2, freq: 1700 * k, q: 1.6, shape: hump });
  ring(x, 0.045, [[640 * k, 0.8, 0.036], [1210 * k, 0.5, 0.024], [2140 * k, 0.26, 0.014], [3300 * k, 0.1, 0.01]], 0.9, r);
  thud(x, 0.045, 260, 190, 0.03, 0.22, 0.012);
  return finish(x, 0.6, 0.02);
};
/** Leant on, until it gives. */
const squash: Make = (r) => {
  const x = silence(1.3);
  for (let i = 0; i < 26; i++) {
    const u = i / 26;
    const at = 0.02 + 0.95 * u;
    breath(x, r, { at, long: 0.05, gain: 1.5 * (0.35 + 0.65 * u) * between(r, 0.5, 1), freq: between(r, 260, 420) + 240 * u, q: 2.4, shape: hump });
    if (r() < 0.5) thud(x, at, between(r, 190, 300), between(r, 240, 420), 0.03, 0.3 * u, 0.02);
  }
  thud(x, 0.98, 120, 62, 0.16, 0.6, 0.03);
  breath(x, r, { at: 0.98, long: 0.12, gain: 0.5, freq: 480, q: 0.7, shape: punch });
  return finish(x, 0.8, 0.1);
};
/** And let go of again. */
const suck: Make = (r) => {
  const x = silence(0.46);
  breath(x, r, { at: 0, long: 0.27, gain: 0.8, freq: (t) => 360 + 1500 * t * t, q: 3.4, shape: (t) => t * t * (1 - t) * 6 });
  thud(x, 0.25, 210, 620, 0.05, 0.7, 0.03);
  breath(x, r, { at: 0.25, long: 0.06, gain: 0.35, freq: 1900, q: 0.8 });
  return finish(x, 0.6, 0.04);
};

/** Somebody has put down a basket with more in it than there should be. */
const apples: Make = (r) => {
  const x = silence(1.2);
  breath(x, r, { at: 0, long: 0.2, gain: 0.5, freq: 900, q: 0.6, shape: punch });
  for (let i = 0; i < 6; i++) breath(x, r, { at: 0.02 + 0.03 * i, long: 0.03, gain: 0.4 * r(), freq: between(r, 1500, 2900), q: 6, shape: hump });
  for (let i = 0; i < 17; i++) {
    const at = 0.01 + 0.95 * (i / 17) ** 1.9;
    const g = 0.75 * (1 - (0.8 * i) / 17) * between(r, 0.5, 1);
    const f = between(r, 170, 290);
    thud(x, at, f * 1.5, f, 0.055, g, 0.012);
    ring(x, at, [[f * 3.1, 0.2 * g, 0.018]], 1, r);
  }
  return finish(x, 0.8, 0.12);
};
/** Something that weighs what a child does, put down by somebody who has been told to mind it. */
const iron: Make = (r) => {
  const x = silence(0.8);
  thud(x, 0, 112, 48, 0.24, 0.9, 0.03);
  breath(x, r, { at: 0, long: 0.14, gain: 0.6, freq: 300, q: 0.6, shape: punch });
  ring(x, 0.004, FLAW.map(([f, g, t]) => [f * between(r, 0.99, 1.01), g * 0.5 * Math.min(1, 500 / f), t * 0.42] as const), 0.42, r);
  grains(x, r, { from: 0.01, to: 0.28, n: 14, gain: 0.25, low: 900, high: 3200, t60: 0.007 });
  filter(x, 'low', 3400, 0.6);
  return finish(x, 0.85, 0.1);
};

/** Water, under a plank, looking for a way in. */
const lap: Make = (r) => {
  const x = silence(0.95);
  const n = 2 + Math.floor(r() * 2);
  for (let i = 0; i < n; i++) {
    const at = 0.03 + i * between(r, 0.2, 0.3);
    const f = between(r, 190, 330);
    thud(x, at, f, f * 1.55, 0.09, 0.42 * (1 - 0.25 * i), 0.05);
    thud(x, at + 0.02, 98, 82, 0.13, 0.4 * (1 - 0.25 * i), 0.04);
    breath(x, r, { at, long: 0.22, gain: 0.34, freq: (t) => 760 - 260 * t, q: 1.1, shape: hump });
  }
  return finish(x, 0.6, 0.1);
};

/** Hers. */
const heart: Make = (r) => {
  const x = silence(0.8);
  thud(x, 0.01, 74, 44, 0.2, 1, 0.03);
  breath(x, r, { at: 0.01, long: 0.09, gain: 0.2, freq: 130, q: 0.8, shape: hump });
  thud(x, 0.27, 88, 52, 0.15, 0.62, 0.025);
  filter(x, 'low', 210, 0.7);
  return finish(x, 0.95, 0.1);
};

/** A foot, where there used to be some ground. */
const linen: Make = (r) => {
  const x = silence(0.3);
  thud(x, 0, 96, 60, 0.07, 0.34, 0.02);
  breath(x, r, { at: 0, long: 0.16, gain: 0.5, freq: between(r, 300, 430), q: 0.6, shape: hump });
  // The weave, giving.
  grains(x, r, { from: 0.01, to: 0.2, n: 22, gain: 0.11, low: 1500, high: 3400, t60: 0.004, fall: 0.4 });
  breath(x, r, { at: 0.05, long: 0.16, gain: 0.13, freq: 2300, q: 0.7, shape: hump });
  return finish(x, 0.5, 0.04);
};
/** A rope on grass, and two feet that were nearly late for it. */
const skip: Make = (r) => {
  const x = silence(0.42);
  breath(x, r, { at: 0, long: 0.05, gain: 0.8, freq: between(r, 1200, 1700), q: 0.8, shape: punch });
  thud(x, 0, 200, 120, 0.04, 0.3, 0.012);
  for (const at of [0.17, 0.2]) {
    thud(x, at, 150, 84, 0.06, 0.42, 0.018);
    breath(x, r, { at, long: 0.07, gain: 0.3, freq: 520, q: 0.6 });
  }
  return finish(x, 0.6, 0.05);
};

/** One thread, all the way out: over one, under one, over one, under one, and then there isn't any more of it. */
const draw = (long: number): Make => (r: Rand) => {
  const x = silence(long + 0.45);
  let t = 0.02;
  while (t < long) {
    const u = t / long;
    const g = (0.18 + 0.5 * u) * between(r, 0.6, 1);
    ring(x, t, [[between(r, 1900, 2700) + 900 * u, g, 0.006], [between(r, 3800, 5200), g * 0.5, 0.004]], 0.6, r);
    t += (0.034 - 0.024 * u) * between(r, 0.7, 1.3);
  }
  breath(x, r, { at: 0, long, gain: 0.32, freq: (u) => 900 + 1900 * u * u, q: 1.6, shape: (u) => u * u });
  breath(x, r, { at: long, long: 0.07, gain: 0.6, freq: 2400, q: 0.8, shape: punch });
  thud(x, long, 150, 90, 0.06, 0.35, 0.02);
  return finish(x, 0.6, 0.12);
};

export const homely = {
  potter: one(potter),
  slick: one(slick),
  tock: one(tock, 5),
  squash: one(squash, 2),
  suck: one(suck, 2),
  pour: one(pour),
  tink: one(tink, 5),
  snip: one(snip, 2),
  iron: one(iron, 3),
  skip: one(skip, 3),
  cluck: one((_r, n) => cluck(n), 6),
  apples: one(apples, 2),
  goat: one((_r, n) => bleat(n, true), 4),
  draw: { of: 3, make: (r: Rand, n: number) => draw([0.7, 1.1, 2.6][n] as number)(r, n) },
  linen: one(linen, 6),
  lap: one(lap, 4),
  heart: one(heart),
};
