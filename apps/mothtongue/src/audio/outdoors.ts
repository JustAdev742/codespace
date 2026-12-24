// Everything between the field and the inn that makes a noise: a road, a river, a sunrise, and a town with
// somebody in it who doesn't fit through the door. And what they play down there, when they play.

import { Filter, RATE, between, body, breath, filter, finish, loop, mix, push, ring, silence, thud, type Rand } from './dsp.ts';
import { FLAW, grains, hump, one, punch, type Make, type Recipe } from './stuff.ts';
import { FRIEND, HER, SOULS, bleat, hum, laugh, yell } from './voice.ts';

// ---------------------------------------------------------------- feet

/** A dirt road has less to say than stubble has, and a stone in it now and then. */
const dirt: Make = (r) => {
  const x = silence(0.22);
  thud(x, 0, 170, 78, 0.07, 0.42, 0.02);
  breath(x, r, { at: 0, long: 0.1, gain: 0.55, freq: between(r, 360, 560), q: 0.6, shape: punch });
  breath(x, r, { at: 0.03, long: 0.11, gain: 0.28, freq: between(r, 1300, 2200), q: 0.6, shape: hump });
  grains(x, r, { from: 0.01, to: 0.16, n: 12, gain: 0.32, low: 1100, high: 4200, t60: 0.007 });
  return finish(x, 0.65);
};
/** A boot on a round stone, and the edge of the heel after it. */
const cobble: Make = (r) => {
  const x = silence(0.26);
  const k = between(r, 0.9, 1.12);
  thud(x, 0, 260, 112, 0.06, 0.42, 0.014);
  ring(x, 0, [[530 * k, 0.4, 0.045], [910 * k, 0.38, 0.034], [1630 * k, 0.26, 0.022], [2870 * k, 0.15, 0.014]], 0.8, r);
  breath(x, r, { at: 0, long: 0.022, gain: 0.5, freq: 2600, q: 0.6 });
  breath(x, r, { at: 0.035, long: 0.1, gain: 0.2, freq: between(r, 1200, 1900), q: 0.6, shape: hump });
  return finish(x, 0.7);
};
/** Something that was never a boot. There are two halves to it, and they don't land together. */
const clop: Make = (r) => {
  const x = silence(0.36);
  const second = between(r, 0.075, 0.095);
  for (const [at, g, up] of [[0, 1, 1], [second, 0.7, 1.18]] as const) {
    const k = between(r, 0.95, 1.06) * up;
    ring(x, at, [[610 * k, 0.9, 0.062], [1015 * k, 0.7, 0.044], [1730 * k, 0.45, 0.028], [2600 * k, 0.2, 0.016]], g, r);
    thud(x, at, 330, 160, 0.055, 0.5 * g, 0.012);
    breath(x, r, { at, long: 0.014, gain: 0.45 * g, freq: 3200, q: 0.7 });
  }
  return finish(x, 0.85);
};

// ---------------------------------------------------------------- water

/** Little notes that slide up: bubbles closing. */
function drops(x: Float32Array, r: Rand, o: { from: number; to: number; n: number; gain: number; low: number; high: number }): void {
  for (let i = 0; i < o.n; i++) {
    const at = o.from + (o.to - o.from) * r() ** 1.3;
    const f = o.low * (o.high / o.low) ** r();
    thud(x, at, f, f * between(r, 1.2, 1.75), 0.02 + 0.035 * r(), o.gain * between(r, 0.3, 1), 0.03);
  }
}
/** The river at night: a long way across, not very deep, and always just about to say something. */
const river: Make = (r) => {
  const x = silence(13);
  const low = new Filter(310, 0.5);
  const mid = new Filter(820, 0.6);
  const top = new Filter(2600, 0.5);
  let a = 0.5;
  let b = 0.5;
  let ta = 0.5;
  let tb = 0.5;
  for (let i = 0; i < x.length; i++) {
    if (i % 9000 === 0) ta = 0.35 + 0.65 * r();
    if (i % 3600 === 0) tb = r() ** 1.4;
    a += (ta - a) * 0.00016;
    b += (tb - b) * 0.0005;
    if (i % 64 === 0) mid.tune(640 + 520 * b, 0.7);
    const n = r() * 2 - 1;
    x[i] = low.run(n).band * 0.5 * a + mid.run(n).band * 0.24 * b + top.run(n).band * (0.02 + 0.05 * b * b);
  }
  // Round stones, and against the bank.
  drops(x, r, { from: 0, to: 12.6, n: 105, gain: 0.13, low: 260, high: 900 });
  for (let t = 0.8; t < 12; t += between(r, 1.1, 2.6)) breath(x, r, { at: t, long: between(r, 0.4, 0.8), gain: between(r, 0.15, 0.4), freq: (u) => 420 + 420 * u, q: 0.9, shape: hump });
  // It is all over there, on the other side of some reeds.
  filter(x, 'low', 2300, 0.6);
  return finish(loop(x, 1.4), 0.7, 0);
};
/** All of somebody, going in. */
const splash: Make = (r) => {
  const x = silence(1.5);
  thud(x, 0, 190, 55, 0.22, 0.6, 0.04);
  breath(x, r, { at: 0, long: 0.35, gain: 1.6, freq: (t) => 900 - 350 * t, q: 0.6, shape: punch });
  breath(x, r, { at: 0.03, long: 1, gain: 0.75, freq: (t) => 2900 - 1500 * t, q: 0.5, shape: (t) => Math.min(1, t * 12) * (1 - t) ** 2 });
  drops(x, r, { from: 0.12, to: 1.3, n: 34, gain: 0.34, low: 380, high: 1500 });
  return finish(x, 0.9, 0.2);
};
/** Somebody has thrown a bucket of water over her, and she was alight. */
const douse: Make = (r) => {
  const x = silence(2.3);
  breath(x, r, { at: 0, long: 0.32, gain: 0.9, freq: (t) => 700 + 1500 * t, q: 0.7, shape: hump });
  thud(x, 0.26, 230, 70, 0.16, 0.5, 0.03);
  breath(x, r, { at: 0.26, long: 0.34, gain: 1.4, freq: (t) => 1300 - 500 * t, q: 0.5, shape: punch });
  const f = new Filter(5200, 0.5);
  const from = Math.round(0.3 * RATE);
  let g = 0;
  let to = 1;
  for (let i = from; i < x.length; i++) {
    const t = (i - from) / RATE;
    if (i % 700 === 0) to = 0.45 + 0.55 * r();
    g += (to - g) * 0.006;
    x[i] = (x[i] as number) + f.run(r() * 2 - 1).band * 0.95 * g * Math.min(1, t * 20) * Math.exp(-t * 2.1);
  }
  drops(x, r, { from: 0.35, to: 2, n: 30, gain: 0.25, low: 420, high: 1700 });
  return finish(x, 0.9, 0.25);
};
/** Something hot, and something wet, and not much of either. */
const hiss: Make = (r) => {
  const x = silence(1.1);
  breath(x, r, { at: 0, long: 1, gain: 1, freq: (t) => 5600 - 2200 * t, q: 0.6, shape: (t) => Math.min(1, t * 40) * (1 - t) ** 2.4 });
  grains(x, r, { from: 0.02, to: 0.8, n: 40, gain: 0.3, low: 2400, high: 7000, t60: 0.004 });
  return finish(x, 0.6, 0.1);
};
/** A well, changing its mind. */
const gurgle: Make = (r) => {
  const x = silence(2.2);
  for (let i = 0; i < 26; i++) {
    const u = i / 26;
    const at = 0.02 + 1.75 * u ** 0.85 + 0.02 * r();
    const f = (520 - 330 * u) * between(r, 0.85, 1.2);
    thud(x, at, f * 1.5, f, 0.09 + 0.05 * r(), 0.55 * (1 - 0.5 * u), 0.03);
    breath(x, r, { at, long: 0.09, gain: 0.3, freq: f * 2.2, q: 3, shape: hump });
  }
  // And the last of it, all at once.
  breath(x, r, { at: 1.5, long: 0.55, gain: 1.1, freq: (t) => 300 + 900 * t, q: 4, shape: hump });
  body(x, [[190, 5, 0.6], [410, 5, 0.4]], 0.7);
  return finish(x, 0.8, 0.1);
};

// ---------------------------------------------------------------- the end of the night

/** The sun is about to come up, and everything with wings has an opinion. */
const dawn: Make = (r) => {
  const x = silence(16);
  const whistle = (at: number, long: number, from: number, to: number, g: number, wave = 0): void => {
    const s = Math.round(at * RATE);
    const n = Math.round(long * RATE);
    let p = 0;
    for (let i = 0; i < n && s + i < x.length; i++) {
      const u = i / n;
      p += (from + (to - from) * u + wave * Math.sin(u * 30)) / RATE;
      x[s + i] = (x[s + i] as number) + Math.sin(p * 6.283) * hump(u ** 0.8) * g;
    }
  };
  // Two blackbirds, taking turns not to listen to one another.
  for (const [home, g, first] of [[2050, 0.5, 0.4], [1720, 0.26, 2.3]] as const)
    for (let t = first; t < 14.2; t += between(r, 2.6, 4.4)) {
      let at = t;
      const notes = 3 + Math.floor(r() * 3);
      for (let k = 0; k < notes; k++) {
        const f = home * between(r, 0.82, 1.35);
        const long = between(r, 0.11, 0.26);
        whistle(at, long, f, f * between(r, 0.86, 1.2), g * between(r, 0.6, 1), 60);
        at += long + between(r, 0.02, 0.09);
      }
      // It always spoils it at the end.
      for (let k = 0; k < 4; k++) whistle(at + k * 0.045, 0.04, home * between(r, 1.7, 2.3), home * between(r, 1.4, 2), g * 0.3);
    }
  // Sparrows, in the thatch, about breakfast.
  for (let c = 0; c < 4; c++) {
    const f = between(r, 3300, 4500);
    for (let t = r() * 2; t < 15; t += between(r, 0.3, 1.5)) whistle(t, 0.06, f * between(r, 1, 1.25), f * between(r, 0.75, 0.95), 0.12 * between(r, 0.4, 1));
  }
  // And a pigeon, who has been told.
  for (const t of [1.2, 6.9, 12.1])
    for (const [at, long, k] of [[0, 0.26, 0.94], [0.34, 0.62, 1.1], [1.02, 0.42, 1], [1.6, 0.22, 0.97], [1.9, 0.24, 0.97]] as const) {
      whistle(t + at, long, 436 * k, 420 * k, 0.34, 9);
      breath(x, r, { at: t + at, long, gain: 0.1, freq: 460, q: 3, shape: hump });
    }
  return finish(loop(x, 1), 0.6, 0);
};
/** Down by the water, before that. */
const frogs: Make = (r) => {
  const x = silence(10);
  for (let c = 0; c < 4; c++) {
    const f = between(r, 640, 980);
    const g = between(r, 0.25, 0.9);
    const rate = between(r, 27, 36);
    for (let t = r() * 1.6; t < 9.2; t += between(r, 0.8, 2.4)) {
      const n = 7 + Math.floor(r() * 7);
      for (let k = 0; k < n; k++) ring(x, t + k / rate, [[f * (1 + 0.012 * k), 0.5, 0.03], [f * 2.05, 0.22, 0.02]], g * Math.min(1, 0.3 + k * 0.16) * (k > n - 3 ? 0.6 : 1), r);
    }
  }
  return finish(loop(x, 0.6), 0.5, 0);
};
const sheep: Make = (r, n) => {
  const x = silence(1.15);
  mix(x, bleat(n), 0, 1);
  // Another one, further off, agrees.
  if (n === 2) mix(x, bleat(n + 4), between(r, 0.35, 0.45), 0.3);
  return finish(x, 0.7, 0.05);
};

// ---------------------------------------------------------------- the town

/** One breath, and the light is out. */
const puff: Make = (r) => {
  const x = silence(0.55);
  breath(x, r, { at: 0, long: 0.24, gain: 1.2, freq: (t) => 1300 - 500 * t, q: 0.7, shape: hump });
  breath(x, r, { at: 0.12, long: 0.4, gain: 0.3, freq: 4600, q: 0.6, shape: (t) => Math.min(1, t * 8) * (1 - t) ** 2 });
  return finish(x, 0.6, 0.05);
};
/** Two leaves of oak with somebody's shoulder behind each. */
const oak: Make = (r) => {
  const x = silence(1.7);
  for (const [base, g] of [[118, 1], [151, 0.7]] as const) {
    let t = 0.03 + 0.05 * r();
    while (t < 1.15) {
      const u = t / 1.15;
      ring(x, t, [[base * 2.1, 0.5, 0.05], [base * 3.7, 0.5, 0.03], [base * 6.3, 0.3, 0.016], [base * 11, 0.14, 0.008]], g * (0.3 + 0.7 * hump(u)), r);
      t += between(r, 0.85, 1.15) / (24 + 46 * hump(u));
    }
  }
  thud(x, 1.2, 180, 62, 0.24, 0.8, 0.03);
  breath(x, r, { at: 1.2, long: 0.2, gain: 0.7, freq: 520, q: 0.6, shape: punch });
  ring(x, 1.21, FLAW.map(([f, m, t]) => [f * 2.4, m, t * 0.16]), 0.12, r);
  return finish(x, 0.85, 0.1);
};
const slam: Make = (r) => {
  const x = silence(0.8);
  thud(x, 0, 240, 74, 0.2, 0.9, 0.022);
  ring(x, 0, [[188, 0.7, 0.16], [297, 0.6, 0.12], [512, 0.5, 0.08], [905, 0.35, 0.045], [1660, 0.2, 0.025]], 1, r);
  breath(x, r, { at: 0, long: 0.06, gain: 0.7, freq: 1700, q: 0.6 });
  // The latch, twice.
  for (const at of [0.05, 0.13]) ring(x, at, FLAW.map(([f, m, t]) => [f * 3.1, m, t * 0.12]), 0.16, r);
  push(x, 1.5);
  return finish(x, 0.95, 0.05);
};
/** Whatever it is has gone into the doorway, and the doorway has noticed. */
const wedge: Make = (r) => {
  const x = silence(0.95);
  thud(x, 0, 230, 82, 0.18, 0.9, 0.025);
  ring(x, 0, [[242, 0.7, 0.13], [371, 0.6, 0.1], [640, 0.5, 0.07], [1130, 0.35, 0.04]], 1, r);
  breath(x, r, { at: 0, long: 0.06, gain: 0.6, freq: 1500, q: 0.6 });
  // Dust, and the lintel, and a bit of the thatch.
  let t = 0.1;
  while (t < 0.5) {
    ring(x, t, [[between(r, 260, 330), 0.4, 0.03], [between(r, 700, 900), 0.3, 0.015]], hump((t - 0.05) / 0.5), r);
    t += between(r, 0.7, 1.3) / 48;
  }
  grains(x, r, { from: 0.1, to: 0.85, n: 40, gain: 0.16, low: 900, high: 4200, t60: 0.008 });
  push(x, 1.4);
  return finish(x, 0.95, 0.08);
};
/** Pulling. The house comes a little of the way too. */
const strain: Make = (r, n) => {
  const x = silence(0.62);
  let t = 0;
  const f = 190 + 26 * n;
  while (t < 0.44) {
    const u = t / 0.44;
    ring(x, t, [[f, 0.5, 0.045], [f * 2.4, 0.45, 0.024], [f * 4.3, 0.25, 0.012]], 0.35 + 0.65 * u, r);
    t += between(r, 0.85, 1.2) / (34 + 78 * u);
  }
  thud(x, 0.45, 200, 90, 0.09, 0.5, 0.02);
  grains(x, r, { from: 0.4, to: 0.6, n: 12, gain: 0.2, low: 900, high: 3600, t60: 0.008 });
  return finish(x, 0.8, 0.05);
};
/** A cork, but the size of a person. */
const pop: Make = (r) => {
  const x = silence(0.8);
  thud(x, 0, 130, 520, 0.07, 0.8, 0.02);
  thud(x, 0.03, 420, 95, 0.16, 0.8, 0.03);
  breath(x, r, { at: 0, long: 0.05, gain: 0.8, freq: 900, q: 1.2 });
  breath(x, r, { at: 0.05, long: 0.3, gain: 0.5, freq: (t) => 900 - 500 * t, q: 0.7, shape: punch });
  grains(x, r, { from: 0.08, to: 0.7, n: 30, gain: 0.2, low: 700, high: 3600, t60: 0.01 });
  push(x, 1.4);
  return finish(x, 0.95, 0.05);
};
const knuckles: Make = (r) => {
  const x = silence(0.95);
  for (const [at, g] of [[0, 0.8], [0.2, 0.9], [0.41, 1]] as const) {
    const k = between(r, 0.96, 1.05);
    thud(x, at, 260, 118, 0.07, 0.6 * g, 0.014);
    ring(x, at, [[214 * k, 0.7, 0.11], [343 * k, 0.6, 0.08], [606 * k, 0.45, 0.05], [1190 * k, 0.25, 0.025]], g, r);
  }
  return finish(x, 0.9, 0.05);
};
/** The water-gate: a windlass that hasn't been oiled since it was put in, and a great deal of iron going up. */
const chain: Make = (r) => {
  const x = silence(2.7);
  for (let t = 0.02; t < 2.1; t += between(r, 0.062, 0.084)) {
    const k = between(r, 0.92, 1.1);
    ring(x, t, FLAW.map(([f, m, d]) => [f * 2.7 * k, m, d * 0.1]), 0.55 * between(r, 0.6, 1), r);
    ring(x, t + 0.021, FLAW.map(([f, m, d]) => [f * 3.6 * k, m, d * 0.07]), 0.3, r);
  }
  let t = 0;
  while (t < 2.1) {
    ring(x, t, [[between(r, 170, 215), 0.5, 0.05], [between(r, 430, 520), 0.35, 0.026]], 0.4 + 0.5 * hump(t / 2.1), r);
    t += between(r, 0.8, 1.2) / 38;
  }
  breath(x, r, { at: 0.2, long: 2, gain: 0.5, freq: (u) => 500 + 300 * u, q: 0.5, shape: hump });
  thud(x, 2.14, 170, 58, 0.26, 0.95, 0.03);
  ring(x, 2.14, FLAW.map(([f, m, d]) => [f * 1.9, m, d * 0.26]), 0.4, r);
  drops(x, r, { from: 0.4, to: 2.5, n: 26, gain: 0.2, low: 420, high: 1500 });
  push(x, 1.4);
  return finish(x, 0.92, 0.15);
};
/** Everything on the dresser. None of it was any good. */
const crocks: Make = (r) => {
  const x = silence(1.3);
  for (let i = 0; i < 13; i++) {
    const at = i === 0 ? 0 : 0.03 + 0.8 * r() ** 1.6;
    const g = i === 0 ? 1 : between(r, 0.25, 0.7);
    const k = between(r, 0.8, 1.6);
    // Baked clay is no more a bell than anything else is.
    ring(x, at, [[1130 * k, 0.5, 0.05], [1870 * k, 0.5, 0.04], [2940 * k, 0.4, 0.03], [4350 * k, 0.3, 0.02]], g, r);
    breath(x, r, { at, long: 0.03, gain: 0.5 * g, freq: 3400 * k, q: 0.6 });
  }
  grains(x, r, { from: 0.05, to: 1.1, n: 70, gain: 0.32, low: 1800, high: 6500, t60: 0.013 });
  return finish(x, 0.85, 0.08);
};
/** The bottom of a boat finding the bottom of a river. */
const aground: Make = (r) => {
  const x = silence(1.6);
  thud(x, 0, 150, 52, 0.3, 0.8, 0.05);
  const f = new Filter(420, 1.4);
  let g = 0;
  for (let i = 0; i < x.length; i++) {
    const t = i / RATE;
    if (i % 900 === 0) g = 0.3 + 0.7 * r();
    if (i % 64 === 0) f.tune(300 + 260 * g, 1.6);
    x[i] = (x[i] as number) + f.run(r() * 2 - 1).band * (0.7 + 0.3 * Math.sin(t * 90)) * g * 0.8 * Math.max(0, 1 - t / 1.1) * Math.min(1, t * 20);
  }
  ring(x, 0.9, [[210, 0.6, 0.16], [330, 0.5, 0.12], [570, 0.3, 0.07]], 0.7, r);
  drops(x, r, { from: 0.2, to: 1.4, n: 18, gain: 0.25, low: 300, high: 1000 });
  return finish(x, 0.9, 0.1);
};
/** Straw, a great deal of it, all over the square. */
const straws: Make = (r) => {
  const x = silence(1.2);
  thud(x, 0, 190, 80, 0.14, 0.5, 0.03);
  breath(x, r, { at: 0, long: 0.9, gain: 1.2, freq: (t) => 2300 - 1100 * t, q: 0.5, shape: (t) => Math.min(1, t * 9) * (1 - t) ** 1.8 });
  grains(x, r, { from: 0, to: 1, n: 130, gain: 0.4, low: 1600, high: 7000, t60: 0.005 });
  ring(x, 0.02, [[270, 0.5, 0.09], [450, 0.4, 0.06]], 0.6, r);
  return finish(x, 0.85, 0.08);
};
/** Wet washing, let go of. */
const sheet: Make = (r) => {
  const x = silence(0.95);
  for (const [at, g] of [[0, 1], [0.17, 0.7], [0.33, 0.45]] as const) {
    breath(x, r, { at, long: 0.11, gain: 1.2 * g, freq: 520, q: 0.7, shape: punch });
    breath(x, r, { at, long: 0.05, gain: 0.7 * g, freq: 2100, q: 0.6 });
  }
  breath(x, r, { at: 0.35, long: 0.5, gain: 0.5, freq: (t) => 1200 - 700 * t, q: 0.6, shape: hump });
  return finish(x, 0.8, 0.05);
};
/** A wooden spoon in a clay bowl, and nothing left out. */
const spoon: Make = (r) => {
  const x = silence(0.85);
  const f = new Filter(1500, 2.2);
  for (let i = 0; i < x.length; i++) {
    const t = i / RATE;
    if (t > 0.42) break;
    if (i % 64 === 0) f.tune(1150 + 900 * Math.sin(t * 7.5), 2);
    x[i] = f.run(r() * 2 - 1).band * hump(t / 0.42) * (0.7 + 0.3 * Math.sin(t * 160)) * 0.6;
  }
  ring(x, 0.44, [[760, 0.5, 0.05], [1310, 0.4, 0.035], [2240, 0.2, 0.02]], 0.7, r);
  if (r() < 0.7) ring(x, 0.6, [[820, 0.5, 0.04], [1420, 0.4, 0.03]], 0.35, r);
  return finish(x, 0.6, 0.05);
};
/** The bench takes her weight. It has had practice. */
const bench: Make = (r) => {
  const x = silence(0.6);
  thud(x, 0, 170, 88, 0.12, 0.6, 0.02);
  breath(x, r, { at: 0, long: 0.2, gain: 0.5, freq: 480, q: 0.6, shape: punch });
  let t = 0.08;
  while (t < 0.4) {
    ring(x, t, [[312, 0.4, 0.03], [716, 0.3, 0.016]], hump((t - 0.05) / 0.38), r);
    t += between(r, 0.8, 1.2) / 44;
  }
  return finish(x, 0.7, 0.05);
};

/** One person who has seen it before you have. */
const gaspOne: Make = (_r, n) => yell(SOULS[n] ?? SOULS[0]!, 'gasp', n + 2);
/** The whole square, all at once, and none of them meaning to. */
const oohs: Make = (r, n) => {
  const x = silence(1.7);
  for (let i = 0; i < 9; i++) mix(x, yell(SOULS[(i * 4 + n * 7) % SOULS.length]!, 'ooh', i + n), 0.02 + 0.2 * r(), between(r, 0.4, 0.95));
  return finish(x, 0.65, 0.1);
};
const cheers: Make = (r, n) => {
  const x = silence(2);
  for (let i = 0; i < 11; i++) mix(x, yell(SOULS[(i * 4 + n * 7) % SOULS.length]!, 'cheer', i + n), 0.3 * r() ** 1.5, between(r, 0.4, 0.95));
  for (let i = 0; i < 26; i++) breath(x, r, { at: 0.35 + 1.3 * r(), long: 0.04, gain: between(r, 0.2, 0.6), freq: between(r, 900, 1900), q: 1.1 });
  return finish(x, 0.75, 0.2);
};
const laughs: Make = (r, n) => {
  const x = silence(2);
  for (let i = 0; i < 6; i++) mix(x, laugh(SOULS[(i * 4 + n * 5 + 1) % SOULS.length]!, i + n * 3), 0.1 + 0.6 * r(), between(r, 0.35, 0.9));
  return finish(x, 0.65, 0.15);
};
/** A room full of people who are all in the middle of telling somebody. */
const snug: Make = (r) => {
  const x = silence(12);
  for (let i = 0; i < 40; i++) {
    const w = SOULS[(i * 7) % SOULS.length]!;
    if (w.pitch > 260) continue;
    const h = hum(w.pitch * between(r, 0.9, 1.4), between(r, 0.12, 0.3), 1, i + 90, (['A', 'O', 'e', 'I', 'V'] as const)[i % 5]);
    const at = r() * 11;
    for (let k = 0; k < 5; k++) mix(x, h, at + k * between(r, 0.15, 0.23), between(r, 0.3, 1));
  }
  for (let i = 0; i < 3; i++) mix(x, laugh(SOULS[[4, 5, 10][i] as number]!, i), 1.4 + i * 3.7, 0.5);
  // Mugs.
  for (let t = 0.7; t < 11; t += between(r, 0.6, 1.9)) {
    thud(x, t, 230, 110, 0.07, 0.4, 0.014);
    ring(x, t, [[420, 0.3, 0.05], [890, 0.2, 0.03]], 0.8, r);
  }
  filter(x, 'low', 2200, 0.6);
  return finish(loop(x, 0.8), 0.6, 0);
};

// ---------------------------------------------------------------- what they play down there

/** Two reeds that don't quite agree, in a box with a lung in it. */
const squeeze = (freq: number): Make => (r) => {
  const x = silence(2.2);
  const p = [0, 0.3, 0.7];
  const off = [1, 1.0062, 0.5];
  const g = [0.62, 0.55, 0.3];
  const lp = new Filter(1800 + freq * 2.2, 0.7);
  for (let i = 0; i < x.length; i++) {
    const t = i / RATE;
    const lung = 0.9 + 0.1 * Math.sin(t * 6.283 * 2.1 + 0.6);
    let s = 0;
    for (let k = 0; k < 3; k++) {
      p[k] = ((p[k] as number) + (freq * (off[k] as number) * (1 - 0.02 * Math.exp(-t * 30))) / RATE) % 1;
      const u = p[k] as number;
      // A reed is a gap that opens and shuts: bright on one side of it and not on the other.
      s += (u < 0.42 ? Math.sin((u / 0.42) * Math.PI) * 1.5 - 0.6 : -0.36 + 0.12 * (r() - 0.5)) * (g[k] as number);
    }
    x[i] = lp.run(s + (r() * 2 - 1) * 0.035).low * Math.min(1, t * 26) * lung;
  }
  body(x, [[430, 3, 0.35], [980, 2.6, 0.5], [2100, 2.4, 0.42]], 0.55);
  return finish(x, 0.7, 0.06);
};
/** A washtub, with a hand's depth of water left in it. */
const tub: Make = (r, n) => {
  const x = silence(0.7);
  thud(x, 0, 190, 66 + n * 7, 0.34, 0.9, 0.04);
  ring(x, 0, [[132, 0.5, 0.2], [207, 0.36, 0.15], [318, 0.22, 0.1], [540, 0.12, 0.06]], 1, r);
  breath(x, r, { at: 0, long: 0.05, gain: 0.5, freq: 520, q: 0.6 });
  drops(x, r, { from: 0.05, to: 0.35, n: 3, gain: 0.12, low: 300, high: 700 });
  return finish(x, 0.9, 0.04);
};
/** Somebody has got hold of the spoons. */
const spoons: Make = (r) => {
  const x = silence(0.16);
  for (const [at, g] of [[0, 1], [0.031, 0.6]] as const) {
    const k = between(r, 0.95, 1.06);
    ring(x, at, [[1480 * k, 0.6, 0.028], [2370 * k, 0.5, 0.02], [3900 * k, 0.3, 0.012]], g, r);
    breath(x, r, { at, long: 0.012, gain: 0.4 * g, freq: 4200, q: 0.7 });
  }
  return finish(x, 0.8, 0.02);
};

const hz = (m: number): number => 440 * 2 ** ((m - 69) / 12);

/** `long` is the notes that instruments with any breath in them are made in. */
export const outdoors = (long: readonly number[]) =>
  ({
    dirt: one(dirt, 6),
    cobble: one(cobble, 6),
    clop: one(clop, 5),
    river: one(river),
    dawn: one(dawn),
    frogs: one(frogs),
    sheep: one(sheep, 3),
    splash: one(splash, 2),
    douse: one(douse),
    hiss: one(hiss, 2),
    gurgle: one(gurgle),
    puff: one(puff, 2),
    oak: one(oak),
    slam: one(slam),
    wedge: one(wedge, 2),
    strain: one(strain, 4),
    pop: one(pop),
    knuckles: one(knuckles, 2),
    chain: one(chain),
    crocks: one(crocks, 2),
    aground: one(aground),
    straws: one(straws),
    sheet: one(sheet),
    spoon: one(spoon, 4),
    bench: one(bench),
    gaspOne: one(gaspOne, SOULS.length),
    oohs: one(oohs, 3),
    cheers: one(cheers, 2),
    laughs: one(laughs, 3),
    chuckle: one((_r, n) => laugh(n % 2 ? FRIEND : HER, 5 + n), 2),
    snug: one(snug),
    squeeze: { of: long.length, make: (r, n) => squeeze(hz(long[n] as number))(r, n) } as Recipe,
    tub: one(tub, 3),
    spoons: one(spoons, 3),
  }) satisfies Record<string, Recipe>;
