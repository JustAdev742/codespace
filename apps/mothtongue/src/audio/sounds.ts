// Everything in the field that makes a noise, made from nothing.
// Iron is never a bell: whatever rings here is cracked, short, and quarrels with itself.

import { Filter, RATE, between, body, breath, dice, ease, filter, finish, loop, mix, pluck, push, ring, silence, thud, type Mode, type Rand } from './dsp.ts';
import { HER, VOICES, hum, voiceOf, yell } from './voice.ts';

type Make = (r: Rand, n: number) => Float32Array;

export interface Recipe {
  make: Make;
  /** How many different ones there are. */
  of: number;
}

const hump = (t: number): number => Math.sin(Math.PI * t) ** 2;
const punch = (t: number): number => Math.min(1, t * 30) * (1 - t) ** 2.2;

/** Lots of little hard things. */
function grains(x: Float32Array, r: Rand, o: { from: number; to: number; n: number; gain: number; low: number; high: number; fall?: number; t60?: number }): void {
  for (let i = 0; i < o.n; i++) {
    const u = r();
    const at = o.from + (o.to - o.from) * u ** 1.4;
    const f = o.low * (o.high / o.low) ** r();
    const g = o.gain * (0.25 + 0.75 * r() ** 2) * (1 - (o.fall ?? 0.6) * u);
    ring(x, at, [[f, g, (o.t60 ?? 0.006) * between(r, 0.6, 1.6)], [f * between(r, 1.4, 2.2), g * 0.6, (o.t60 ?? 0.006) * 0.7]], 1, r);
  }
}

/** The clapper. Heavy iron with a flaw in it. */
const FLAW: readonly Mode[] = [
  [168, 0.62, 0.5], [183, 0.5, 0.42], [311, 0.6, 0.5], [334, 0.52, 0.4], [487, 0.66, 0.44], [529, 0.52, 0.34], [779, 0.56, 0.34], [851, 0.42, 0.27],
  [1163, 0.42, 0.22], [1289, 0.33, 0.2], [1741, 0.28, 0.15], [2333, 0.22, 0.11], [3190, 0.17, 0.085], [4520, 0.11, 0.055], [6230, 0.07, 0.04],
];

function clank(r: Rand, n: number): Float32Array {
  const x = silence(1.5);
  const k = 1 + (n - 1.5) * 0.011;
  const iron = FLAW.map(([f, g, t]): Mode => [f * k * between(r, 0.996, 1.004), g * between(r, 0.75, 1.2) * (f > 420 && f < 1400 ? 1.7 : 1), t * 1.9 * between(r, 0.9, 1.1)]);
  ring(x, 0, iron, 0.42, r);
  // It has a crack, and the two sides of the crack slap together as it moves.
  const low = new Filter(260, 0.6);
  const rasp = new Filter(2300, 0.7);
  for (let i = 0; i < x.length; i++) {
    const s = low.run(x[i] as number).low;
    const open = Math.max(0, s - 0.075) * 6;
    x[i] = (x[i] as number) + rasp.run((r() * 2 - 1) * open).band * 0.8;
  }
  // The hand and the shoulder behind it, and the loose ring it hangs from.
  thud(x, 0, 260, 84, 0.3, 0.85, 0.028);
  breath(x, r, { at: 0, long: 0.03, gain: 0.8, freq: 3200, q: 0.6 });
  ring(x, 0.062 + 0.012 * r(), iron.map(([f, g, t]) => [f * 1.74, g, t * 0.3]), 0.09, r);
  ring(x, 0.118 + 0.02 * r(), iron.map(([f, g, t]) => [f * 1.92, g, t * 0.25]), 0.05, r);
  push(x, 1.7);
  return finish(x, 0.95, 0.2);
}

/** Air going round something heavy and long. */
const whoosh = (low: number, high: number, long: number): Make => (r) => {
  const x = silence(long + 0.03);
  breath(x, r, { at: 0, long, gain: 1, q: 1.3, freq: (t) => low + (high - low) * Math.sin(Math.PI * Math.min(1, t * 1.15)) ** 1.5, shape: (t) => hump(t ** 0.75) });
  breath(x, r, { at: 0, long, gain: 0.5, q: 0.7, freq: low * 0.55, shape: (t) => hump(t ** 0.8) });
  return finish(x, 0.8);
};

const knock = (heavy: boolean): Make => (r) => {
  const x = silence(heavy ? 0.6 : 0.34);
  thud(x, 0, heavy ? 240 : 290, heavy ? 58 : 84, heavy ? 0.24 : 0.14, 0.85, 0.024);
  thud(x, 0, 380, heavy ? 168 : 205, 0.09, 0.6, 0.012);
  breath(x, r, { at: 0, long: 0.055, gain: 1.5, freq: between(r, 1300, 2100), q: 0.7 });
  breath(x, r, { at: 0.002, long: heavy ? 0.16 : 0.1, gain: 1.1, freq: between(r, 620, 900), q: 0.7, shape: punch });
  // Wool, and somebody in it.
  breath(x, r, { at: 0.004, long: heavy ? 0.2 : 0.12, gain: 0.6, freq: 420, q: 0.6, shape: punch });
  ring(x, 0, FLAW.map(([f, g, t]) => [f * 1.62 * between(r, 0.98, 1.02), g, t * 0.32]), heavy ? 0.4 : 0.26, r);
  if (heavy) grains(x, r, { from: 0.05, to: 0.35, n: 16, gain: 0.12, low: 600, high: 3000, t60: 0.02 });
  push(x, 1.8);
  return finish(x, 0.95, 0.05);
};

/** A dry stalk is a very small stick being broken. */
const stubble: Make = (r) => {
  const x = silence(0.2);
  thud(x, 0, 190, 92, 0.05, 0.2, 0.018);
  breath(x, r, { at: 0, long: 0.12, gain: 0.6, freq: between(r, 480, 760), q: 0.6, shape: punch });
  breath(x, r, { at: 0.012, long: 0.09, gain: 0.35, freq: between(r, 2100, 3400), q: 0.6, shape: punch });
  grains(x, r, { from: 0, to: 0.12, n: 26, gain: 0.7, low: 1700, high: 7200, t60: 0.005 });
  return finish(x, 0.7);
};
/** A boot in standing water: the slap, what it throws up, and a few drops coming down again after. */
const plash: Make = (r) => {
  const x = silence(0.42);
  thud(x, 0, 150, 70, 0.06, 0.26, 0.02);
  breath(x, r, { at: 0, long: 0.09, gain: 0.75, freq: between(r, 900, 1300), q: 0.8, shape: punch });
  breath(x, r, { at: 0.03, long: 0.2, gain: 0.4, freq: between(r, 2300, 3300), q: 0.7, shape: hump });
  // Each drop is a bubble closing: a little note that slides up.
  for (let i = 0; i < 7; i++) {
    const at = 0.05 + 0.3 * r() ** 1.3;
    const f = between(r, 520, 1500);
    thud(x, at, f, f * between(r, 1.25, 1.7), 0.022 + 0.02 * r(), 0.2 * (1 - at), 0.03);
  }
  return finish(x, 0.6);
};
const boards: Make = (r) => {
  const x = silence(0.32);
  const k = between(r, 0.92, 1.09);
  thud(x, 0, 190, 104, 0.09, 0.35, 0.02);
  ring(x, 0, [[214 * k, 0.6, 0.13], [331 * k, 0.4, 0.1], [523 * k, 0.32, 0.07], [887 * k, 0.2, 0.045], [1430 * k, 0.12, 0.03]], 0.8, r);
  breath(x, r, { at: 0, long: 0.03, gain: 0.3, freq: 1800 });
  return finish(x, 0.75);
};
const rustle = (long: number, gain: number): Make => (r) => {
  const x = silence(long + 0.05);
  for (let i = 0; i < 4; i++) breath(x, r, { at: long * (0.05 + 0.22 * i) * between(r, 0.7, 1.2), long: long * between(r, 0.25, 0.5), gain: gain * between(r, 0.5, 1), freq: between(r, 900, 2600), q: 0.7, shape: hump });
  breath(x, r, { at: 0, long, gain: gain * 0.7, freq: 340, q: 0.6, shape: hump });
  return finish(x, 0.6);
};
const landing: Make = (r) => {
  const x = silence(0.45);
  thud(x, 0, 230, 72, 0.17, 0.55, 0.03);
  thud(x, 0.035, 200, 84, 0.1, 0.3, 0.03);
  breath(x, r, { at: 0, long: 0.2, gain: 1.1, freq: 460, q: 0.6, shape: punch });
  grains(x, r, { from: 0, to: 0.22, n: 44, gain: 0.55, low: 1200, high: 6000, t60: 0.006 });
  return finish(x, 0.9);
};

/** Fire goes round in a circle: a low breathing, a hiss, and sticks giving up. */
const blaze: Make = (r) => {
  const x = silence(10);
  const roar = new Filter(230, 0.6);
  const lick = new Filter(520, 0.8);
  const hiss = new Filter(4200, 0.5);
  let a = 0.5;
  let b = 0.5;
  let c = 0;
  let ta = 0.5;
  let tb = 0.5;
  for (let i = 0; i < x.length; i++) {
    if (i % 2400 === 0) ta = 0.25 + 0.75 * r();
    if (i % 1100 === 0) tb = r() ** 1.6;
    a += (ta - a) * 0.0006;
    b += (tb - b) * 0.0016;
    const n = r() * 2 - 1;
    c = c * 0.985 + n * 0.12;
    x[i] = roar.run(c).low * 0.42 * a + lick.run(n).band * 0.24 * b + hiss.run(n).band * (0.03 + 0.03 * b);
  }
  for (let t = 0.05; t < 9.8; t += -Math.log(1 - r()) / 15) {
    const f = between(r, 900, 5200);
    const g = 0.05 + 0.5 * r() ** 5;
    ring(x, t, [[f, g, between(r, 0.006, 0.024)], [f * 1.63, g * 0.6, 0.008], [f * 0.41, g * 0.6, 0.014]], 1.3, r);
  }
  for (let t = 0.6; t < 9.5; t += -Math.log(1 - r()) / 0.75) {
    thud(x, t, 420, 130, 0.05, 0.35, 0.01);
    breath(x, r, { at: t, long: 0.05, gain: 0.55, freq: between(r, 1200, 2600), q: 0.6 });
    grains(x, r, { from: t + 0.01, to: t + 0.25, n: 9, gain: 0.2, low: 1500, high: 6000, t60: 0.008 });
  }
  return finish(loop(x, 0.8), 0.9, 0);
};
const catchFire = (long: number): Make => (r) => {
  const x = silence(long + 0.1);
  const sh = (t: number): number => Math.min(1, t * 9) * (1 - t) ** 1.5;
  breath(x, r, { at: 0, long, gain: 1.1, q: 0.6, kind: 'low', freq: (t) => 180 + 1900 * Math.sin(Math.PI * Math.min(1, t * 1.3)) ** 2 + 120 * t, shape: sh });
  breath(x, r, { at: 0.02, long: long * 0.8, gain: 0.5, q: 0.5, freq: (t) => 2600 - 1400 * t, shape: (t) => hump(t ** 0.6) });
  thud(x, 0, 140, 52, long * 0.6, 0.42, 0.08);
  grains(x, r, { from: 0.05, to: long, n: 46, gain: 0.24, low: 1300, high: 6000, t60: 0.007 });
  push(x, 1.4);
  return finish(x, 0.95, 0.1);
};

const wind: Make = (r, n) => {
  const x = silence(12);
  const a = new Filter();
  const b = new Filter();
  const low = new Filter(130, 0.6);
  let brown = 0;
  for (let i = 0; i < x.length; i++) {
    const t = i / RATE;
    if (i % 64 === 0) {
      const g = Math.sin(t * 0.52 + n * 2) * 0.5 + Math.sin(t * 1.31 + n) * 0.3 + Math.sin(t * 2.9 + n * 5) * 0.12;
      a.tune(420 + 190 * g, 2.6);
      b.tune(860 + 330 * g, 3.4);
    }
    const w = r() * 2 - 1;
    brown = brown * 0.99 + w * 0.09;
    x[i] = a.run(w).band * 0.5 + b.run(w).band * 0.16 + low.run(brown).low * 0.12;
  }
  return finish(loop(x, 2), 0.7, 0);
};

/** Something with a great deal of cloth in it. */
const wingbeat = (long: number, deep: number): Make => (r) => {
  const x = silence(long + 0.1);
  thud(x, 0.03, deep * 3.4, deep * 1.15, long * 0.6, 0.6, 0.07);
  breath(x, r, { at: 0.01, long: long * 0.7, gain: 1.5, freq: (t) => 420 - 210 * t, q: 0.9, shape: punch });
  breath(x, r, { at: 0, long, gain: 1.2, kind: 'low', q: 0.7, freq: (t) => 1500 * (1 - t) ** 2 + 170, shape: (t) => Math.min(1, t * 14) * (1 - t) ** 1.7 });
  breath(x, r, { at: 0.02, long: long * 0.5, gain: 0.5, freq: 2300, q: 0.6, shape: punch });
  // Feathers are cloth too: a rattle along the edge.
  for (let i = 0; i < 7; i++) breath(x, r, { at: 0.03 + i * 0.024, long: 0.03, gain: 0.25 * (1 - i / 9), freq: between(r, 1500, 3500), q: 1.2 });
  push(x, 1.3);
  return finish(x, 0.95, 0.1);
};

/** Antlers meeting something that didn't expect them. */
const thock: Make = (r) => {
  const x = silence(0.55);
  const k = between(r, 0.94, 1.06);
  thud(x, 0, 260, 92, 0.18, 0.6, 0.025);
  ring(x, 0, [[290 * k, 0.8, 0.13], [447 * k, 0.8, 0.11], [713 * k, 0.75, 0.09], [1130 * k, 0.6, 0.06], [1870 * k, 0.4, 0.04]], 1, r);
  ring(x, 0.035, [[331 * k, 0.5, 0.07], [802 * k, 0.35, 0.05]], 0.5, r);
  breath(x, r, { at: 0, long: 0.05, gain: 0.6, freq: 2100 });
  breath(x, r, { at: 0.04, long: 0.4, gain: 0.35, freq: (t) => 900 - 500 * t, q: 0.8, shape: hump });
  push(x, 1.6);
  return finish(x, 0.95, 0.05);
};
/** An animal with somewhere to be. */
const snort: Make = (r) => {
  const x = silence(0.55);
  for (const [at, long, g] of [[0, 0.2, 1], [0.2, 0.3, 0.8]] as const) {
    breath(x, r, { at, long, gain: 0.9 * g, freq: 640, q: 2, shape: (t) => punch(t) * (0.7 + 0.3 * Math.sin(t * 60)) });
    breath(x, r, { at, long, gain: 0.7 * g, freq: 1750, q: 1.6, shape: (t) => punch(t) * (0.6 + 0.4 * Math.sin(t * 74)) });
  }
  return finish(x, 0.8, 0.05);
};

/** A foot, or a fist. It doesn't matter which. */
const boom: Make = (r) => {
  const x = silence(2);
  thud(x, 0, 150, 36, 1.05, 0.85, 0.08);
  thud(x, 0.004, 420, 98, 0.42, 0.9, 0.035);
  breath(x, r, { at: 0, long: 1.1, gain: 2.4, kind: 'low', q: 0.6, freq: (t) => 1500 * (1 - t) ** 3 + 130, shape: (t) => Math.min(1, t * 60) * (1 - t) ** 2.2 });
  breath(x, r, { at: 0, long: 0.6, gain: 1.5, freq: (t) => 620 - 330 * t, q: 0.7, shape: punch });
  breath(x, r, { at: 0, long: 0.07, gain: 1, freq: 1900, q: 0.5 });
  grains(x, r, { from: 0.06, to: 1.2, n: 110, gain: 0.5, low: 500, high: 4200, t60: 0.014 });
  push(x, 2.1);
  return finish(x, 0.98, 0.3);
};

const slashes: Make = (r) => {
  const x = silence(0.62);
  for (let i = 0; i < 6; i++) {
    const at = i * 0.066 + 0.012 * r();
    const f = between(r, 1000, 1900);
    breath(x, r, { at, long: 0.13, gain: 0.75, q: 1.8, freq: (t) => f * (0.6 + 1.1 * Math.sin(Math.PI * t)), shape: hump });
    ring(x, at + 0.06, [[between(r, 2400, 3900), 0.05, 0.05], [between(r, 4100, 5600), 0.03, 0.03]], 1, r);
  }
  return finish(x, 0.85, 0.05);
};

/** One bird with one opinion. */
function caw(r: Rand, into: Float32Array, at: number, gain: number): void {
  const long = between(r, 0.24, 0.4);
  const f0 = between(r, 470, 640);
  const rough = between(r, 68, 95);
  const a = new Filter(1250 * between(r, 0.9, 1.1), 2.4);
  const b = new Filter(2350 * between(r, 0.92, 1.1), 2.2);
  let p = 0;
  const s = Math.round(at * RATE);
  const n = Math.round(long * RATE);
  for (let i = 0; i < n && s + i < into.length; i++) {
    const t = i / n;
    p += (f0 * (1.08 + 0.12 * Math.sin(Math.PI * t) - 0.28 * t * t)) / RATE;
    if (p >= 1) p -= 1;
    const saw = p * 2 - 1 + (r() * 2 - 1) * 0.55;
    const am = 0.55 + 0.45 * Math.sin((i / RATE) * rough * 6.283);
    const env = Math.min(1, t * 16) * Math.min(1, (1 - t) * 5);
    into[s + i] = (into[s + i] as number) + (a.run(saw).band * 0.8 + b.run(saw).band * 0.65 + saw * 0.06) * am * env * gain;
  }
}
const flapping = (long: number, birds: number, caws: number): Make => (r) => {
  const x = silence(long + 0.2);
  for (let b = 0; b < birds; b++) {
    const from = r() * long * 0.25;
    const rate = between(r, 9, 14);
    const f = between(r, 380, 900);
    for (let t = from; t < long; t += 1 / rate) {
      const g = (1 - t / long) ** 0.7 * between(r, 0.4, 1) * Math.min(1, (t - from) * 8 + 0.4);
      breath(x, r, { at: t, long: 0.055, gain: 0.5 * g, freq: (u) => f * (1.5 - u), q: 0.8, shape: hump });
      if (r() < 0.3) breath(x, r, { at: t + 0.01, long: 0.02, gain: 0.16 * g, freq: 3400, q: 0.7 });
    }
  }
  for (let i = 0; i < caws; i++) caw(r, x, r() * long * 0.65, between(r, 0.35, 0.8));
  return finish(x, 0.9, 0.2);
};
const oneCaw: Make = (r) => {
  const x = silence(0.95);
  caw(r, x, 0, 1);
  if (r() < 0.6) caw(r, x, 0.42, 0.8);
  return finish(x, 0.8, 0.02);
};

// ---------------------------------------------------------------- thread and cloth

/** A thread that has had enough. */
const snap: Make = (r) => {
  const x = silence(0.16);
  const f = between(r, 620, 1150);
  pluck(x, 0, f, r, { gain: 1, long: 0.13, bright: 0.8, where: 0.1 });
  breath(x, r, { at: 0, long: 0.012, gain: 1, freq: 5200, q: 0.6 });
  return finish(x, 0.7, 0.05);
};
/** A needle going in, over and over. */
const stitching = (long: number, from: number, to: number): Make => (r) => {
  const x = silence(long + 0.12);
  let t = 0;
  while (t < long) {
    const u = t / long;
    const rate = from + (to - from) * u;
    const g = between(r, 0.5, 1);
    breath(x, r, { at: t, long: 0.035, gain: 0.34 * g, q: 1.4, freq: (k) => 1500 + 1700 * u + 1200 * k, shape: hump });
    ring(x, t + 0.024, [[between(r, 1700, 2100) * (1 + 0.5 * u), 0.2 * g, 0.018], [between(r, 3100, 3900), 0.1 * g, 0.01]], 1, r);
    t += (1 / rate) * between(r, 0.85, 1.15);
  }
  return finish(x, 0.6, 0.04);
};
/** The same thread being pulled out again. */
const ripping = (long: number): Make => (r) => {
  const x = silence(long + 0.1);
  let t = 0;
  while (t < long) {
    const u = t / long;
    ring(x, t, [[between(r, 800, 1250) * (1 + 1.1 * u), 0.3, 0.02], [between(r, 2400, 3300), 0.16, 0.01]], between(r, 0.4, 1), r);
    t += between(r, 0.6, 1.4) / (24 + 30 * u);
  }
  breath(x, r, { at: 0, long, gain: 0.35, q: 1.2, freq: (u) => 1100 + 2300 * u, shape: hump });
  return finish(x, 0.55, 0.04);
};
/** A great deal of linen, going past. */
const linen = (long: number, out: boolean): Make => (r) => {
  const x = silence(long);
  const f = new Filter(1900, 0.6);
  const g = new Filter(420, 0.7);
  let p = 0;
  for (let i = 0; i < x.length; i++) {
    const t = i / x.length;
    p += (out ? 60 - 34 * t : 24 + 40 * t) / RATE;
    const n = r() * 2 - 1;
    const weave = 0.55 + 0.45 * Math.sin(p * 6.283) ** 2;
    if (i % 64 === 0) f.tune(1300 + 1500 * Math.sin(Math.PI * t), 0.6);
    x[i] = (f.run(n).band * weave * 0.7 + g.run(n).band * 0.5) * Math.sin(Math.PI * Math.min(1, t * 1.02)) ** 1.3;
  }
  return finish(x, 0.6, 0.05);
};
/** One thread taking everybody's weight. */
const tighten: Make = (r) => {
  const x = silence(1.3);
  const f1 = new Filter(700, 3);
  const f2 = new Filter(1500, 3);
  let p = 0;
  let q = 0;
  for (let i = 0; i < x.length; i++) {
    const t = i / RATE;
    const u = Math.min(1, t / 0.75);
    const f = 146.8 * 2 ** (u * u * 0.98 + 0.012 * Math.sin(t * 39));
    p = (p + f / RATE) % 1;
    q = (q + (f * 1.4983) / RATE) % 1;
    if (i % 64 === 0) {
      f1.tune(420 + 900 * u, 2.5);
      f2.tune(1200 + 1700 * u, 2.5);
    }
    const creak = 0.65 + 0.35 * Math.sin(t * (30 + 60 * u) * 6.283);
    const s = (p * 2 - 1) * 0.6 + (q * 2 - 1) * 0.3 * u + (r() * 2 - 1) * 0.12;
    x[i] = (f1.run(s).band + f2.run(s).band * 0.7) * creak * (0.18 + 0.82 * u * u) * Math.min(1, t * 18);
  }
  return finish(x, 0.65, 0.12);
};

// ---------------------------------------------------------------- people, and the things they knock over

const brass: Make = (r, n) => {
  // One man, one horn, no lessons.
  const x = silence(2.1);
  const notes = n === 0 ? ([[0, 0.42, 220], [0.46, 1.25, 293.7]] as const) : ([[0, 0.24, 293.7], [0.27, 0.24, 293.7], [0.54, 0.95, 392]] as const);
  const f = new Filter();
  const g = new Filter(1150, 1.6);
  notes.forEach(([at, long, freq], k) => {
    let p = 0;
    const s = Math.round(at * RATE);
    const c = Math.round(long * RATE);
    const last = k === notes.length - 1;
    for (let i = 0; i < c && s + i < x.length; i++) {
      const t = i / RATE;
      const u = i / c;
      // He finds the note, holds it, and loses it.
      const slip = -0.11 * Math.exp(-t * 26) + (last ? -0.034 - 0.09 * Math.max(0, u - 0.78) * 4 + (u > 0.6 && u < 0.68 ? 0.33 : 0) : 0);
      p = (p + (freq * (1 + slip + 0.006 * Math.sin(t * 34)) * between(r, 0.995, 1.005)) / RATE) % 1;
      const env = Math.min(1, t * 22) * Math.min(1, (long - t) * 14) * (0.8 + 0.2 * Math.sin(t * 34));
      if (i % 32 === 0) f.tune(500 + 2300 * env * (1 - 0.35 * u), 1.1);
      const saw = p * 2 - 1;
      const v = f.run(Math.tanh(saw * 1.8) + (r() * 2 - 1) * 0.06).low;
      x[s + i] = (x[s + i] as number) + (v + g.run(v).band * 0.7) * env * 0.6;
    }
  });
  push(x, 1.5);
  return finish(x, 0.9, 0.05);
};

/** An iron basket of coals, going over. */
const crash: Make = (r) => {
  const x = silence(1.4);
  for (const [at, g, k] of [[0, 1, 1], [0.13, 0.55, 1.23], [0.24, 0.4, 0.91], [0.42, 0.25, 1.4], [0.6, 0.14, 1.11]] as const) {
    ring(x, at + 0.02 * r(), FLAW.map(([f, m, t]) => [f * 2.3 * k * between(r, 0.97, 1.03), m, t * 0.4]), 0.35 * g, r);
    thud(x, at, 190, 70, 0.14, 0.55 * g, 0.02);
    breath(x, r, { at, long: 0.05, gain: 0.5 * g, freq: 2600, q: 0.6 });
  }
  grains(x, r, { from: 0.1, to: 1.2, n: 60, gain: 0.2, low: 900, high: 5200, t60: 0.012 });
  push(x, 1.4);
  return finish(x, 0.9, 0.1);
};
const splinter: Make = (r) => {
  const x = silence(0.9);
  for (let i = 0; i < 9; i++) {
    const at = i === 0 ? 0 : 0.03 + 0.4 * r() ** 1.5;
    const g = i === 0 ? 1 : between(r, 0.2, 0.6);
    const k = between(r, 0.8, 1.5);
    ring(x, at, [[370 * k, 0.6, 0.06], [810 * k, 0.5, 0.04], [1530 * k, 0.4, 0.025], [2900 * k, 0.25, 0.014]], g, r);
    breath(x, r, { at, long: 0.04, gain: 0.5 * g, freq: 2400 * k, q: 0.6 });
  }
  thud(x, 0, 220, 92, 0.2, 0.55, 0.03);
  grains(x, r, { from: 0.05, to: 0.8, n: 45, gain: 0.22, low: 900, high: 5000, t60: 0.012 });
  push(x, 1.5);
  return finish(x, 0.95, 0.05);
};
/** A stick arriving somewhere it wasn't meant to. */
const stuckIn: Make = (r) => {
  const x = silence(0.4);
  const k = between(r, 0.9, 1.15);
  thud(x, 0, 210, 96, 0.11, 0.5, 0.02);
  ring(x, 0, [[412 * k, 0.6, 0.12], [688 * k, 0.55, 0.09], [1210 * k, 0.4, 0.055], [2050 * k, 0.2, 0.03]], 1, r);
  // It goes on shaking after he has let go.
  for (let i = 0; i < 6; i++) ring(x, 0.05 + i * 0.027, [[412 * k, 0.12 * (1 - i / 7), 0.03]], 1, r);
  breath(x, r, { at: 0, long: 0.09, gain: 0.4, freq: 700, q: 0.6, shape: punch });
  return finish(x, 0.8, 0.05);
};
const creak: Make = (r) => {
  const x = silence(0.34);
  let t = 0;
  const f = between(r, 380, 560);
  while (t < 0.27) {
    ring(x, t, [[f, 0.5, 0.018], [f * 2.3, 0.4, 0.012], [f * 4.1, 0.2, 0.006]], 0.4 + 0.6 * hump(t / 0.28), r);
    t += between(r, 0.8, 1.2) / (62 + 110 * (t / 0.27));
  }
  return finish(x, 0.6, 0.04);
};
const mudfall: Make = (r) => {
  const x = silence(0.5);
  thud(x, 0, 210, 82, 0.15, 0.6, 0.03);
  breath(x, r, { at: 0, long: 0.24, gain: 1.5, q: 2.2, freq: (t) => 420 + 700 * t, shape: punch });
  ring(x, 0, FLAW.map(([f, g, t]) => [f, g, t * 0.14]), 0.18, r);
  return finish(x, 0.9, 0.05);
};
const heave: Make = (r) => {
  const x = silence(0.5);
  ring(x, 0, FLAW.map(([f, g, t]) => [f * 2.1, g, t * 0.2]), 0.12, r);
  // Iron dragged over iron.
  let t = 0.01;
  while (t < 0.26) {
    ring(x, t, [[between(r, 1500, 2700), 0.14, 0.02], [between(r, 3300, 4700), 0.08, 0.012]], hump(t / 0.28), r);
    t += 0.0055;
  }
  breath(x, r, { at: 0.02, long: 0.3, gain: 0.3, freq: 1100, q: 0.7, shape: hump });
  return finish(x, 0.65, 0.05);
};

/** All of them breathing in at once. */
const gasps: Make = (r, n) => {
  const x = silence(0.75);
  for (let i = 0; i < 9; i++) mix(x, yell(voiceOf((i * 5 + n * 3) % VOICES.length), 'gasp', i + n), 0.13 * r(), between(r, 0.5, 1));
  return finish(x, 0.6, 0.05);
};
/** And all of them wishing they hadn't. */
const dismay: Make = (r, n) => {
  const x = silence(1.5);
  for (let i = 0; i < 7; i++) {
    const w = voiceOf((i * 3 + n * 5) % VOICES.length);
    const h = hum(w.pitch * between(r, 1.3, 1.75), between(r, 0.7, 1.15), 1, i * 7 + n, i % 2 ? 'O' : 'A');
    mix(x, h, 0.05 + 0.22 * r(), between(r, 0.4, 0.9));
  }
  return finish(x, 0.65, 0.1);
};
const cough: Make = (r) => {
  const x = silence(0.7);
  for (const at of [0, 0.24]) {
    breath(x, r, { at, long: 0.13, gain: 0.9, freq: 760, q: 1.4, shape: punch });
    breath(x, r, { at, long: 0.12, gain: 0.7, freq: 1500, q: 1.3, shape: punch });
    thud(x, at + 0.005, 190, 120, 0.08, 0.4, 0.03);
  }
  return finish(x, 0.6, 0.05);
};

// ---------------------------------------------------------------- the night

const owl: Make = (r) => {
  const x = silence(2.6);
  for (const [at, long, f] of [[0, 0.32, 392], [0.62, 0.12, 372], [0.8, 1.15, 384]] as const) {
    const s = Math.round(at * RATE);
    const n = Math.round(long * RATE);
    let p = 0;
    for (let i = 0; i < n; i++) {
      const t = i / RATE;
      const u = i / n;
      p += (f * (1 + 0.012 * Math.sin(t * 40) * Math.min(1, u * 2) - 0.05 * u * u)) / RATE;
      x[s + i] = (x[s + i] as number) + (Math.sin(p * 6.283) + 0.16 * Math.sin(p * 12.566) + 0.05 * (r() * 2 - 1)) * hump(u ** 0.7) * 0.7;
    }
  }
  return finish(x, 0.6, 0.1);
};
const crickets: Make = (r) => {
  const x = silence(9);
  for (let c = 0; c < 3; c++) {
    const f = between(r, 4100, 4800);
    const g = between(r, 0.3, 1);
    for (let t = r(); t < 8.8; t += between(r, 0.62, 0.7))
      for (let k = 0; k < 3; k++) {
        const s = Math.round((t + k * 0.042) * RATE);
        for (let i = 0; i < 700; i++) if (s + i < x.length) x[s + i] = (x[s + i] as number) + Math.sin((i / RATE) * f * 6.283) * hump(i / 700) * g * 0.4;
      }
  }
  return finish(loop(x, 0.6), 0.5, 0);
};
/** A crowd that thinks it is whispering. */
const mutters: Make = (r) => {
  const x = silence(9);
  for (let i = 0; i < 26; i++) {
    const w = voiceOf(i % 12);
    const h = hum(w.pitch * between(r, 0.8, 1.1), between(r, 0.12, 0.3), 1, i, (['A', 'O', 'e', 'I', 'V'] as const)[i % 5]);
    const at = r() * 8.2;
    for (let k = 0; k < 4; k++) mix(x, h, at + k * between(r, 0.16, 0.24), between(r, 0.3, 0.9));
  }
  filter(x, 'low', 1400, 0.6);
  return finish(loop(x, 0.6), 0.6, 0);
};
/** Somebody's dog, somebody's shutter, and a whole street wanting to know. */
const town: Make = (r) => {
  const x = silence(6.5);
  const bark = (at: number, f: number, g: number): void => {
    const n = Math.round(0.17 * RATE);
    const s = Math.round(at * RATE);
    let p = 0;
    for (let i = 0; i < n; i++) {
      const u = i / n;
      p += (f * (0.75 + 0.7 * Math.sin(Math.PI * Math.min(1, u * 1.25)) - 0.2 * u)) / RATE;
      // Mostly throat.
      const y = ((p % 1) * 2 - 1) * 0.6 + (r() * 2 - 1) * 0.5;
      x[s + i] = (x[s + i] as number) + y * hump(Math.min(1, u * 1.15) ** 0.6) * g;
    }
  };
  bark(0.05, 330, 0.55);
  bark(0.34, 350, 0.6);
  bark(1.12, 320, 0.5);
  bark(2.1, 520, 0.22);
  bark(2.32, 540, 0.24);
  bark(3.7, 335, 0.35);
  for (const [at, g] of [[0.5, 0.5], [1.02, 0.35], [1.62, 0.5], [2.02, 0.3], [2.75, 0.45], [3.3, 0.3], [4.2, 0.3]] as const) {
    const k = between(r, 0.8, 1.2);
    thud(x, at, 210 * k, 120 * k, 0.07, 0.5 * g, 0.02);
    ring(x, at, [[340 * k, 0.5, 0.07], [610 * k, 0.4, 0.05], [1090 * k, 0.3, 0.03]], g, r);
  }
  // More of them all the time, and none of them saying anything you could swear to.
  for (let i = 0; i < 34; i++) {
    const w = voiceOf((i * 5) % 12);
    const at = 0.7 + 4.6 * (i / 34) ** 0.75 + 0.3 * r();
    for (let k = 0; k < 3; k++) mix(x, hum(w.pitch * between(r, 0.95, 1.4), between(r, 0.12, 0.26), 1, i * 3 + k, (['A', 'O', 'e', 'I', 'V'] as const)[(i + k) % 5]), at + k * between(r, 0.15, 0.22), between(r, 0.2, 0.5));
  }
  filter(x, 'low', 1500, 0.6);
  filter(x, 'high', 190, 0.6);
  for (let i = 0; i < x.length; i++) x[i] = (x[i] as number) * Math.min(1, (1 - i / x.length) * 4);
  return finish(x, 0.6, 0.4);
};
const flutter: Make = (r) => {
  const x = silence(0.9);
  for (let t = 0; t < 0.8; t += 1 / between(r, 26, 34)) breath(x, r, { at: t, long: 0.024, gain: 0.6 * hump(t / 0.85), freq: between(r, 1700, 2900), q: 0.9, shape: hump });
  return finish(x, 0.5, 0.05);
};

// ---------------------------------------------------------------- what the ballad is played on

/** Gut over a wooden box. */
const gut = (freq: number): Make => (r) => {
  const long = Math.min(2.6, 1.1 + 160 / freq);
  const x = silence(long);
  pluck(x, 0, freq, r, { gain: 1, long, bright: 0.42, where: 0.21 });
  breath(x, r, { at: 0, long: 0.008, gain: 0.35, freq: 2400, q: 0.6 });
  body(x, [[118, 4, 0.5], [236, 5, 0.55], [415, 5, 0.35], [790, 4, 0.22]], 0.75);
  return finish(x, 0.85, 0.12);
};
/** Two fiddles that learnt it from different people. */
const bowed = (freq: number, rasp: number): Make => (r) => {
  const x = silence(2.2);
  for (const [off, g, late] of [[1, 1, 0], [1.0045, 0.7, 0.012]] as const) {
    let p = 0;
    let jit = 0;
    const lp = new Filter(1500 + freq * 2.6, 0.7);
    for (let i = 0; i < x.length; i++) {
      const t = Math.max(0, i / RATE - late);
      if (i % 40 === 0) jit = jit * 0.92 + (r() - 0.5) * 0.0011;
      const vib = 0.0055 * Math.sin(t * 34 + off * 7) * Math.min(1, Math.max(0, t - 0.16) * 3);
      p += (freq * off * (1 + jit + vib - 0.018 * Math.exp(-t * 34))) / RATE;
      if (p >= 1) p -= 1;
      const bite = 1 + 0.6 * Math.exp(-t * 26);
      const s = p * 2 - 1 + (r() * 2 - 1) * (0.09 + 0.1 * rasp) * bite;
      x[i] = (x[i] as number) + lp.run(s).low * g * Math.min(1, t * 26) * (0.86 + 0.14 * Math.sin(t * 34));
    }
  }
  body(x, [[285, 5, 0.7], [460, 6, 0.6], [890, 4, 0.35], [2700, 2, 0.3 + 0.4 * rasp]], 0.35);
  if (rasp > 0.3) push(x, 1 + rasp);
  return finish(x, 0.7, 0.06);
};
/** A bone with holes in it. */
const pipe = (freq: number): Make => (r) => {
  const x = silence(2.2);
  let p = 0;
  const f = new Filter(freq * 1.02, 5);
  const g = new Filter(freq * 2.6, 1.2);
  for (let i = 0; i < x.length; i++) {
    const t = i / RATE;
    const vib = 0.007 * Math.sin(t * 31) * Math.min(1, Math.max(0, t - 0.2) * 2.4);
    p += (freq * (1 + vib - 0.03 * Math.exp(-t * 40))) / RATE;
    const n = r() * 2 - 1;
    const on = Math.min(1, t * 30);
    x[i] = (Math.sin(p * 6.283) + 0.24 * Math.sin(p * 12.566) + 0.09 * Math.sin(p * 18.85) + f.run(n).band * 0.7 + g.run(n).band * (0.12 + 0.5 * Math.exp(-t * 34))) * on * (0.9 + 0.1 * Math.sin(t * 31));
  }
  return finish(x, 0.6, 0.06);
};
/** A cow's horn, blown by somebody very cross. */
const reed = (freq: number): Make => (r) => {
  const x = silence(2.2);
  let p = 0;
  const a = new Filter(620, 2.4);
  const b = new Filter(1280, 2.2);
  const lp = new Filter(2400, 0.7);
  for (let i = 0; i < x.length; i++) {
    const t = i / RATE;
    p += (freq * (1 + 0.004 * Math.sin(t * 29) - 0.05 * Math.exp(-t * 28)) * (1 + (r() - 0.5) * 0.004)) / RATE;
    if (p >= 1) p -= 1;
    const w = p < 0.32 ? 1 : -0.47;
    const s = lp.run(w + (r() * 2 - 1) * 0.05).low;
    x[i] = (s * 0.4 + a.run(s).band * 0.7 + b.run(s).band * 0.45) * Math.min(1, t * 24);
  }
  push(x, 1.5);
  return finish(x, 0.7, 0.06);
};
/** A wheel, two strings, and a loose bridge that buzzes. It goes round for ever. */
const wheel: Make = (r) => {
  const x = silence(6.6);
  const strings = [[73.42, 0.8], [110, 0.6], [146.83, 0.75], [147.4, 0.45], [220, 0.22]] as const;
  const p = strings.map(() => r());
  const lp = new Filter(1700, 0.7);
  for (let i = 0; i < x.length; i++) {
    const t = i / RATE;
    let s = 0;
    for (let k = 0; k < strings.length; k++) {
      const [f, g] = strings[k] as readonly [number, number];
      p[k] = ((p[k] as number) + (f * (1 + 0.0016 * Math.sin(t * (1.1 + k * 0.37) + k))) / RATE) % 1;
      s += ((p[k] as number) * 2 - 1) * g;
    }
    s += (r() * 2 - 1) * 0.12;
    x[i] = lp.run(s).low * (0.88 + 0.12 * Math.sin(t * 6.283 * 1.35));
  }
  body(x, [[190, 4, 0.5], [430, 4, 0.5], [980, 3, 0.3]], 0.35);
  return finish(loop(x, 0.6), 0.6, 0);
};
/** The buzzing bridge by itself: a kick of the wheel. */
const buzz: Make = (r) => {
  const x = silence(0.2);
  let p = 0;
  const f = new Filter(1500, 1.5);
  const g = new Filter(3200, 1.4);
  for (let i = 0; i < x.length; i++) {
    const t = i / RATE;
    p = (p + 146.83 / RATE) % 1;
    const s = p < 0.12 ? 1 : p < 0.2 ? -0.8 : 0.04 * (r() * 2 - 1);
    x[i] = (f.run(s).band + g.run(s).band * 0.7) * Math.min(1, t * 90) * Math.exp(-t * 17);
  }
  return finish(x, 0.6, 0.02);
};

const skin = (deep: boolean): Make => (r, n) => {
  const x = silence(deep ? 0.75 : 0.2);
  if (deep) {
    thud(x, 0, 210, 79 + n * 2, 0.42, 0.8, 0.03);
    ring(x, 0, [[158, 0.42, 0.26], [226, 0.34, 0.19], [331, 0.26, 0.14], [472, 0.16, 0.09]], 1, r);
    breath(x, r, { at: 0, long: 0.04, gain: 0.6, freq: 780, q: 0.6 });
  } else {
    ring(x, 0, [[410, 0.5, 0.05], [735, 0.5, 0.04], [1190, 0.4, 0.03], [2100, 0.25, 0.02]], 0.8, r);
    breath(x, r, { at: 0, long: 0.03, gain: 0.5, freq: 2900, q: 0.6 });
  }
  return finish(x, 0.9, 0.03);
};
/** Everybody's left boot. */
const stamp: Make = (r) => {
  const x = silence(0.5);
  for (let i = 0; i < 9; i++) {
    const at = 0.028 * r();
    thud(x, at, between(r, 190, 260), between(r, 82, 118), 0.12, between(r, 0.25, 0.45), 0.02);
    breath(x, r, { at, long: 0.07, gain: 0.55, freq: between(r, 420, 1300), q: 0.6, shape: punch });
  }
  push(x, 1.3);
  return finish(x, 0.9, 0.05);
};
const claps: Make = (r) => {
  const x = silence(0.3);
  for (let i = 0; i < 8; i++) breath(x, r, { at: 0.024 * r(), long: between(r, 0.03, 0.07), gain: between(r, 0.3, 0.8), freq: between(r, 900, 1900), q: 1.1 });
  return finish(x, 0.75, 0.03);
};

/** The hill, the gable and the wall, saying it back. */
const field: Make = (r, n) => {
  const x = silence(2.4);
  let lp = 0;
  for (let i = 0; i < x.length; i++) {
    const t = i / RATE;
    const k = 0.5 * Math.exp(-t * 1.6) + 0.02;
    lp += ((r() * 2 - 1) - lp) * k;
    x[i] = lp * Math.exp(-t * 3.1) * ease(t / 0.02) * 0.5;
  }
  // The gable, the far wall, and the hill last of all.
  for (const [at, g] of [[0.052, 0.8], [0.083, 0.5], [0.171, 0.5], [0.39, 0.55], [0.43, 0.35], [0.71, 0.3]] as const) {
    const s = Math.round((at + 0.006 * n + 0.003 * r()) * RATE);
    const w = 20 + Math.round(at * 260);
    for (let i = 0; i < w; i++) x[s + i] = (x[s + i] as number) + (g * hump(i / w) * 5) / w ** 0.6;
  }
  return finish(x, 0.9, 0.3);
};

/** The notes that get made; anything else is one of these, hurried or slowed by a semitone or so. */
export const GUT = [38, 41, 45, 48, 50, 53, 55, 57, 60, 62, 64, 66, 69, 71, 74, 76, 79, 81] as const;
export const LONG = [50, 53, 57, 60, 62, 64, 67, 69, 72, 74, 76, 79, 81] as const;
const hz = (m: number): number => 440 * 2 ** ((m - 69) / 12);

const one = (make: Make, of = 1): Recipe => ({ make, of });

export const RECIPES = {
  clank: one(clank, 5),
  swing: { of: 3, make: (r, n) => ([whoosh(210, 640, 0.27), whoosh(240, 760, 0.25), whoosh(170, 560, 0.36)][n] as Make)(r, n) } as Recipe,
  hit: one(knock(false), 4),
  heavy: one(knock(true), 3),
  step: one(stubble, 8),
  plash: one(plash, 5),
  board: one(boards, 4),
  cloth: one(rustle(0.28, 0.7), 4),
  roll: one(rustle(0.5, 0.9), 2),
  land: one(landing, 3),
  blaze: one(blaze),
  flame: one(catchFire(1), 3),
  fwoomp: one(catchFire(0.5), 2),
  wind: one(wind, 2),
  wing: one(wingbeat(0.62, 62), 3),
  lift: one(wingbeat(0.9, 48), 2),
  thock: one(thock, 3),
  snort: one(snort, 2),
  boom: one(boom, 3),
  slashes: one(slashes, 3),
  caw: one(oneCaw, 5),
  birds: one(flapping(1.5, 7, 5), 2),
  peck: one(flapping(0.5, 5, 2), 3),
  snap: one(snap, 6),
  sew: one(stitching(0.5, 30, 46), 2),
  sewing: one(stitching(1.7, 22, 30), 2),
  rip: one(ripping(0.5), 3),
  linenIn: one(linen(1.9, false)),
  linenOut: one(linen(1.5, true)),
  tighten: one(tighten),
  horn: one(brass, 2),
  crash: one(crash, 2),
  splinter: one(splinter, 2),
  stick: one(stuckIn, 4),
  creak: one(creak, 4),
  mud: one(mudfall, 2),
  heave: one(heave, 2),
  gasps: one(gasps, 3),
  dismay: one(dismay, 3),
  cough: one(cough, 2),
  owl: one(owl),
  crickets: one(crickets),
  mutters: one(mutters),
  flutter: one(flutter, 2),
  town: one(town),
  field: one(field, 2),
  gut: { of: GUT.length, make: (r, n) => gut(hz(GUT[n] as number))(r, n) } as Recipe,
  fiddle: { of: LONG.length, make: (r, n) => bowed(hz(LONG[n] as number), 0.15)(r, n) } as Recipe,
  scrape: { of: LONG.length, make: (r, n) => bowed(hz(LONG[n] as number), 0.9)(r, n) } as Recipe,
  pipe: { of: LONG.length, make: (r, n) => pipe(hz(LONG[n] as number))(r, n) } as Recipe,
  reed: { of: LONG.length, make: (r, n) => reed(hz(LONG[n] as number))(r, n) } as Recipe,
  choir: { of: LONG.length, make: (_r, n) => hum(hz(LONG[n] as number), 1.6, 6, n + 5, n % 2 ? 'O' : 'A') } as Recipe,
  wheel: one(wheel),
  buzz: one(buzz, 2),
  dum: one(skin(true), 3),
  tek: one(skin(false), 3),
  stamp: one(stamp, 3),
  claps: one(claps, 3),
  flee: { of: 26, make: (_r, n) => yell(voiceOf(n >> 1), 'flee', n) } as Recipe,
  hup: { of: 13, make: (_r, n) => yell(voiceOf(n), 'hup', n) } as Recipe,
  hah: { of: 13, make: (_r, n) => yell(voiceOf(n), 'hah', n) } as Recipe,
  oof: { of: 13, make: (_r, n) => yell(voiceOf(n), 'oof', n) } as Recipe,
  ugh: { of: 3, make: (_r, n) => yell(HER, 'oof', n) } as Recipe,
  huff: { of: 3, make: (_r, n) => yell(HER, 'hup', n + 4) } as Recipe,
} satisfies Record<string, Recipe>;

export type Name = keyof typeof RECIPES;
export const NAMES = Object.keys(RECIPES) as Name[];

export function bake(name: Name, n: number): Float32Array {
  let seed = 7 + n * 101;
  for (const ch of name) seed = (seed * 31 + ch.charCodeAt(0)) % 1_000_003;
  return RECIPES[name].make(dice(seed), n);
}
