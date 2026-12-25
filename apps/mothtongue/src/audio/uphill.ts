// What it sounds like when somebody nine metres high does anything at all, and he is made of thread, and it is mostly
// breathing in.

import { Filter, RATE, between, breath, finish, ring, silence, thud, type Rand } from './dsp.ts';
import { grains, hump, one, punch, type Make } from './stuff.ts';
import { bleat } from './voice.ts';

/** A good deal of rope and straw, taking the weight of something. It goes in little jerks. */
function ropes(x: Float32Array, r: Rand, o: { from: number; to: number; gain: number; low: number; high: number; tight?: number }): void {
  let t = o.from;
  while (t < o.to) {
    const u = (t - o.from) / (o.to - o.from);
    const f = o.low * (o.high / o.low) ** Math.min(1, Math.max(0, u + between(r, -0.15, 0.15)));
    const g = o.gain * hump(Math.min(1, u * 0.9 + 0.05)) * between(r, 0.5, 1);
    ring(x, t, [[f, g, 0.03], [f * 2.3, g * 0.6, 0.02], [f * 4.1, g * 0.4, 0.013], [f * 7.7, g * 0.22, 0.008]], 1, r);
    t += between(r, 0.6, 1.4) * (o.tight ?? 0.03) * (1.25 - 0.6 * u);
  }
}

/** In, through a nose like a front door. You have as long as this lasts. */
const inward: Make = (r) => {
  const x = silence(1.6);
  const [a, b, c] = [new Filter(220, 0.8), new Filter(520, 1.1), new Filter(1900, 0.7)];
  let slow = 0;
  for (let i = 0; i < x.length; i++) {
    const t = i / RATE;
    const u = Math.min(1, t / 1.32);
    const n = r() * 2 - 1;
    slow += (n - slow) * 0.02;
    const g = u < 1 ? u ** 1.5 : Math.max(0, 1 - (t - 1.32) * 26);
    // Something in there is loose.
    const flap = 0.62 + 0.38 * Math.sign(Math.sin(6.283 * (11 + 9 * u) * t)) * (0.4 + 0.6 * Math.abs(slow) * 9);
    a.tune(190 + 260 * u, 0.8).run(n);
    b.tune(430 + 700 * u, 1.1).run(n);
    c.tune(1500 + 1600 * u * u, 0.7).run(n);
    x[i] = g * (1.25 * a.band * flap + 0.75 * b.band + 0.2 * c.band * u);
  }
  ropes(x, r, { from: 0.1, to: 1.3, gain: 0.1, low: 170, high: 420, tight: 0.05 });
  return finish(x, 0.9);
};

/** The flat of it, coming down on a road. */
const slap: Make = (r) => {
  const x = silence(2.1);
  thud(x, 0, 78, 27, 0.55, 1.25, 0.05);
  thud(x, 0.012, 160, 58, 0.18, 0.7, 0.03);
  breath(x, r, { at: 0, long: 0.24, gain: 1.1, freq: 620, q: 0.5, shape: punch });
  breath(x, r, { at: 0.02, long: 0.7, gain: 0.5, freq: 260, q: 0.5, shape: punch });
  grains(x, r, { from: 0.0, to: 0.12, n: 26, gain: 0.55, low: 700, high: 3600, t60: 0.012 });
  // And everything that was lying about on it, coming down again.
  grains(x, r, { from: 0.32, to: 1.7, n: 44, gain: 0.3, low: 900, high: 3900, fall: 0.9, t60: 0.011 });
  return finish(x, 0.98);
};

/** Him moving, any of him. */
const heavily: Make = (r, n) => {
  const x = silence(1.5);
  ropes(x, r, { from: 0, to: 1.25, gain: 0.55, low: n ? 120 : 82, high: n ? 60 : 210, tight: 0.026 });
  breath(x, r, { at: 0.05, long: 1.2, gain: 0.32, freq: 380, q: 0.5, shape: hump });
  grains(x, r, { from: 0.1, to: 1.2, n: 50, gain: 0.1, low: 1800, high: 5200, t60: 0.004 });
  return finish(x, 0.8);
};

/** Going down: a great many stitches, all at once and in order, and what was holding them out. */
const lessens: Make = (r) => {
  const x = silence(1.7);
  for (let i = 0; i < 150; i++) {
    const u = i / 150;
    const at = 1.35 * u ** 1.25;
    const f = 1500 - 900 * u + 500 * r();
    ring(x, at, [[f, 0.2 * (1 - 0.6 * u), 0.012], [f * 2.4, 0.13 * (1 - 0.6 * u), 0.006]], 1, r);
  }
  const low = new Filter(400, 1.6);
  for (let i = 0; i < x.length; i++) {
    const t = i / RATE;
    const u = Math.min(1, t / 1.5);
    low.tune(620 * (1 - u) ** 1.3 + 120, 1.6).run(r() * 2 - 1);
    x[i] = (x[i] as number) + 0.8 * low.band * hump(Math.min(1, 0.12 + u * 0.88));
  }
  return finish(x, 0.8);
};
/** And coming back. It is the same thread, and it goes in tighter. */
const swells: Make = (r) => {
  const x = silence(1.5);
  ropes(x, r, { from: 0, to: 1.3, gain: 0.42, low: 90, high: 330, tight: 0.021 });
  const low = new Filter(200, 1.4);
  for (let i = 0; i < x.length; i++) {
    const u = Math.min(1, i / RATE / 1.35);
    low.tune(130 + 520 * u, 1.4).run(r() * 2 - 1);
    x[i] = (x[i] as number) + 0.55 * low.band * hump(Math.min(1, u * 0.96));
  }
  return finish(x, 0.8);
};
/** Something about the size of a bucket of water, off the end of a nose. */
const tear: Make = (r) => {
  const x = silence(0.9);
  thud(x, 0, 190, 92, 0.13, 0.9, 0.03);
  breath(x, r, { at: 0, long: 0.3, gain: 0.75, freq: 1500, q: 0.4, shape: punch });
  for (let i = 0; i < 16; i++) thud(x, 0.05 + 0.5 * r() ** 1.5, between(r, 500, 1500), between(r, 1300, 2400), 0.03, 0.16, 0.02);
  return finish(x, 0.75);
};
/** Three weeks old, and she would like to know what is going on. */
const lamb: Make = (_r, n) => {
  const x = bleat(n + 3, true);
  // The same animal, but less of it.
  const k = 1.42 + 0.09 * (n % 3);
  const y = new Float32Array(Math.floor(x.length / k));
  for (let i = 0; i < y.length; i++) {
    const p = i * k;
    const j = Math.floor(p);
    y[i] = (x[j] as number) * (1 - p + j) + ((x[j + 1] ?? 0) as number) * (p - j);
  }
  return y;
};

export const uphill = { inward: one(inward), slap: one(slap, 2), heavily: one(heavily, 2), lessens: one(lessens), swells: one(swells), tear: one(tear, 2), lamb: one(lamb, 4) };
