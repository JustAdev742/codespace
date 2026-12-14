// Every pre-rendered sound element. Each asset is a recipe for one short buffer; variants come
// from a fresh random seed per render. Times are seconds unless a name says samples.
import { asset } from './assets.js';
import {
  TAU, bi, rr, coef, biquad, eq, hp1, svf, partial, chirp, modal, strike, white, pink,
  adEnv, fade, normalize, softclip, mix, mixCirc, seamless, pluckSteps,
  over, SLICE_N, noiseFill, normalizeSteps, removeDCSteps,
} from './dsp.js';
import { mtof, cents, clamp } from './util.js';

const S = (sr, t) => Math.max(1, Math.round(sr * t)); // seconds -> samples
const buf = (sr, t) => new Float32Array(S(sr, t));

/** Sparse random impulses (grain texture): probability p per sample, skewed amplitudes. */
function sparse(n, R, p, pow = 2) {
  const x = new Float32Array(n);
  for (let i = 0; i < n; i++) if (R() < p) x[i] = (R() < 0.5 ? -1 : 1) * R() ** pow;
  return x;
}
/** A short filtered noise burst. */
function burst(sr, R, dur, type, f, q, attack, t60) {
  const x = white(S(sr, dur), R);
  if (type) biquad(x, coef(type, f, q, sr));
  return adEnv(x, sr, attack, t60);
}

// ---------------------------------------------------------------------------------- noise beds
// (white noise needs no seam and is made directly by the engine; these two are correlated)
function noiseLoop(kind) {
  return asset(`noise.${kind}`, 1, function* (sr, R) {
    const ov = S(sr, 0.05), n = S(sr, 3) + ov, st = [0, 0, 0];
    let x = new Float32Array(n);
    for (let i = 0; i < n; i += SLICE_N) { noiseFill(x, kind, R, i, Math.min(n, i + SLICE_N), st); if (over()) yield; }
    if (kind === 'brown') { // drift out: DC and a sub-audio highpass, chunked like the rest
      yield* removeDCSteps(x);
      const z = [0];
      for (let i = 0; i < n; i += SLICE_N) { hp1(x, 18, sr, i, Math.min(n, i + SLICE_N), z); if (over()) yield; }
    }
    x = seamless(x, ov);
    return yield* normalizeSteps(x, 0.9);
  });
}
export const NOISE = { pink: noiseLoop('pink'), brown: noiseLoop('brown') };

// --------------------------------------------------------------------------- reverb (canyon)
/**
 * Outdoor "canyon" impulse response: sparse early echoes, then a diffuse tail that darkens. The
 * tail decays 60 dB in 2.1 s; it is cut at 1.8 s (by then 50 dB down, well under any mix).
 */
export const IR = asset('ir', 1, function* (sr, R) {
  const n = S(sr, 1.8), L = new Float32Array(n), Rt = new Float32Array(n), pre = S(sr, 0.011);
  [0.013, 0.021, 0.034, 0.05, 0.069, 0.094, 0.123, 0.165].forEach((t, i) => {
    const a = 0.5 * 0.8 ** i;
    L[pre + S(sr, t * rr(R, 0.93, 1.07))] += a * (R() < 0.5 ? -1 : 1);
    Rt[pre + S(sr, t * rr(R, 0.93, 1.07))] += a * (R() < 0.5 ? -1 : 1);
  });
  const r = Math.exp(-6.9078 / (2.1 * sr)), start = pre + S(sr, 0.008), CH = SLICE_N;
  for (const ch of [L, Rt]) {
    let y = 0, a = 0, e = 1;
    for (let c = start; c < n; c += CH) { // in slices: this runs in the background at startup
      for (let i = c, end = Math.min(n, c + CH); i < end; i++) {
        const t = (i - start) / sr;
        if (((i - start) & 63) === 0) a = Math.exp((-TAU * (1000 + 8500 * Math.exp(-t * 1.7))) / sr);
        const w = bi(R) * e * Math.min(1, t / 0.03);
        y = w + a * (y - w);
        ch[i] += y * 0.45;
        e *= r;
      }
      if (over()) yield;
    }
    fade(ch, sr, 0, 250);
  }
  let s = 0;
  for (let c = 0; c < n; c += SLICE_N) {
    for (let i = c, e = Math.min(n, c + SLICE_N); i < e; i++) s += L[i] * L[i] + Rt[i] * Rt[i];
    if (over()) yield;
  }
  const k = Math.sqrt(0.5 / (s / 2)); // unit energy per channel
  for (let c = 0; c < n; c += SLICE_N) {
    for (let i = c, e = Math.min(n, c + SLICE_N); i < e; i++) { L[i] *= k; Rt[i] *= k; }
    if (over()) yield;
  }
  return [L, Rt];
});

// --------------------------------------------------------------------- plucked strings (KS)
export const KS = {
  guitar: {
    t60: (f) => 3.2 * (98 / f) ** 0.45, bright: 0.52, pick: 0.17, soft: 0.55, peak: 0.6,
    body: [['hp', 70, 0.7], ['peak', 108, 1.4, 5], ['peak', 225, 2.2, 3], ['peak', 1900, 1, 2], ['peak', 4200, 0.8, -5], ['lp', 8000, 0.7]],
  },
  banjo: {
    t60: (f) => 1.1 * (196 / f) ** 0.3, bright: 0.7, pick: 0.09, soft: 0.12, peak: 0.5,
    body: [['hp', 160, 0.7], ['peak', 850, 1.3, 5], ['peak', 2400, 1.6, 6], ['lp', 9000, 0.7]],
  },
  bass: {
    t60: () => 1.5, bright: 0.5, pick: 0.28, soft: 0.8, peak: 0.75, thump: true,
    body: [['peak', 70, 1, 4], ['peak', 600, 1, -3], ['lp', 1800, 0.7]],
  },
  twang: {
    t60: (f) => 2.6 * (110 / f) ** 0.3, bright: 0.86, pick: 0.12, soft: 0.08, peak: 0.55, drive: 1.6,
    body: [['hp', 90, 0.7], ['peak', 1250, 1, 6], ['peak', 2800, 1.4, 3], ['lp', 5600, 0.8]],
  },
};
/** One plucked note; arg "inst:midi". */
export const KSNOTE = asset('ks', 2, function* (sr, R, arg) {
  const [inst, m] = arg.split(':');
  const P = KS[inst] || KS.guitar, f = mtof(+m), t60 = P.t60(f);
  const x = yield* pluckSteps(sr, f, { dur: clamp(t60 * 0.85, 0.6, 2.2), t60, bright: P.bright + rr(R, -0.02, 0.02), pick: P.pick * rr(R, 0.85, 1.15), soft: P.soft }, R);
  if (P.thump) {
    chirp(x, sr, 0, f * 1.5, f, 0.02, 0.55, 0.001, 0.05);
    mix(x, burst(sr, R, 0.01, 'lp', 900, 0.7, 0.0003, 0.006), 0, 0.3);
  }
  yield;
  for (const [type, f, q, db] of P.body) { // the body EQ, in clock-checked chunks
    const c = coef(type, f, q ?? 0.707, sr, db ?? 0), z = [0, 0];
    for (let i = 0; i < x.length; i += SLICE_N) { biquad(x, c, i, Math.min(x.length, i + SLICE_N), z); if (over()) yield; }
  }
  if (P.drive) {
    for (let i = 0; i < x.length; i += SLICE_N) { softclip(x, P.drive, i, Math.min(x.length, i + SLICE_N)); if (over()) yield; }
  }
  return fade(yield* normalizeSteps(x, P.peak), sr, 0.3, 40);
});

/** Honky-tonk piano: two detuned strings of inharmonic partials plus a hammer knock. */
export const PIANO = asset('piano', 1, function* (sr, R, arg) {
  const midi = +arg, f = mtof(midi), dur = clamp(2.2 - (midi - 48) * 0.03, 0.8, 2.2);
  const x = buf(sr, dur), K = Math.max(3, Math.min(12, Math.floor(6000 / f)));
  for (const det of [-1, 1]) {
    const fs = f * cents(det * rr(R, 7, 13));
    for (let k = 1; k <= K; k++) {
      const fk = fs * k * Math.sqrt(1 + 0.0004 * k * k);
      const amp = (k === 1 ? 1 : 0.85 / k ** 1.15) * (k % 7 === 0 ? 0.25 : 1);
      partial(x, sr, 0, fk, amp * 0.5, (dur * 1.1) / (1 + 0.45 * (k - 1)), R() * TAU);
      if (over()) yield;
    }
  }
  mix(x, burst(sr, R, 0.015, 'lp', 2200, 0.7, 0.0003, 0.01), 0, 0.12);
  eq(x, sr, [['hp', 60, 0.7], ['peak', 2500, 1, 3]]);
  return fade(normalize(x, 0.6), sr, 1.5, 40);
});

// --------------------------------------------------------------------------------- percussion
/** Soft felt kick: sine with a fast pitch drop and a muffled beater click. */
export const KICK = asset('kick', 3, function* (sr, R) {
  const x = buf(sr, 0.45), f0 = rr(R, 95, 120), f1 = rr(R, 44, 52);
  const kg = Math.exp(-1 / (0.04 * sr)), ka = Math.exp(-1 / (0.16 * sr)), att = 0.002 * sr;
  let ph = 0, glide = 1, amp = 1; // exponentials as per-sample products (cheap even unoptimised)
  for (let c = 0; c < x.length; c += SLICE_N) {
    for (let i = c, e = Math.min(x.length, c + SLICE_N); i < e; i++) {
      ph += (TAU * (f1 + (f0 - f1) * glide)) / sr;
      x[i] = Math.sin(ph) * amp * (i < att ? i / att : 1);
      glide *= kg;
      amp *= ka;
    }
    if (over()) yield;
  }
  mix(x, burst(sr, R, 0.008, 'lp', 2500, 0.7, 0.0003, 0.006), 0, 0.25);
  softclip(x, 1.3);
  return fade(normalize(x, 0.9), sr, 0, 20);
});
/** Brush tap on a snare: wiry noise with a short buzz. */
export const BRUSH = asset('brush', 4, (sr, R) => {
  const x = burst(sr, R, 0.2, 'bp', rr(R, 2800, 3800), 0.8, 0.001, rr(R, 0.08, 0.11));
  const w = burst(sr, R, 0.2, 'hp', 4500, 0.7, 0.002, 0.15);
  mix(x, w, 0, 0.35);
  return fade(normalize(x, 0.7), sr, 0.2, 10);
});
/** Brush swish: slow-attack sweep. */
export const SWISH = asset('swish', 2, (sr, R) => {
  const x = pink(S(sr, 0.4), R);
  svf(x, sr, (i) => 2400 + 2200 * (i / x.length), 1.1, 'bp');
  adEnv(x, sr, 0.11, 0.2);
  return fade(normalize(x, 0.6), sr, 0, 20);
});
/** Shaker: a cloud of tiny bead clicks. */
export const SHAKER = asset('shaker', 4, (sr, R) => {
  const x = sparse(S(sr, 0.13), R, 0.12, 1.5);
  biquad(x, coef('hp', rr(R, 4500, 6000), 0.7, sr));
  biquad(x, coef('lp', 12000, 0.7, sr));
  adEnv(x, sr, rr(R, 0.008, 0.016), rr(R, 0.05, 0.08));
  return fade(normalize(x, 0.6), sr, 0, 8);
});
/** Hand clap: a few noise bursts a few ms apart, then a short room tail. */
export const CLAP = asset('clap', 4, (sr, R) => {
  const x = buf(sr, 0.3), fc = rr(R, 1100, 1500);
  for (let k = 0, t = 0; k < 4; k++, t += rr(R, 0.007, 0.011)) mix(x, burst(sr, R, 0.012, 'bp', fc, 1.3, 0.0002, 0.006), S(sr, t), k === 3 ? 1 : 0.6);
  mix(x, burst(sr, R, 0.25, 'bp', fc * 1.1, 0.9, 0.001, 0.12), S(sr, 0.03), 0.35);
  return fade(normalize(x, 0.7), sr, 0, 10);
});
/** Woodblock; arg 'hi' | 'lo'. */
export const BLOCK = asset('block', 2, (sr, R, arg) => {
  const x = buf(sr, 0.18), f = (arg === 'lo' ? 720 : 1050) * rr(R, 0.98, 1.02);
  modal(x, sr, 0, strike(R, S(sr, 0.0012), 0.3), [{ f, t60: 0.08, a: 1 }, { f: f * 2.57, t60: 0.04, a: 0.4 }, { f: f * 4.42, t60: 0.025, a: 0.2 }]);
  return fade(normalize(x, 0.8), sr, 0, 10);
});
/** Heartbeat "lub-dub". */
export const HEART = asset('heart', 2, (sr, R) => {
  const x = buf(sr, 0.6);
  chirp(x, sr, 0, 70, 46, 0.08, 1, 0.012, 0.16);
  chirp(x, sr, S(sr, rr(R, 0.17, 0.2)), 64, 44, 0.08, 0.65, 0.012, 0.13);
  biquad(x, coef('lp', 400, 0.7, sr));
  return fade(normalize(x, 0.9), sr, 0, 20);
});
/** Low tom / frame drum. */
export const TOM = asset('tom', 3, (sr, R) => {
  const x = buf(sr, 0.7), f = rr(R, 98, 108);
  chirp(x, sr, 0, f * 1.35, f, 0.05, 1, 0.002, 0.45);
  modal(x, sr, 0, strike(R, S(sr, 0.002), 0.3), [{ f: f * 1.59, t60: 0.2, a: 0.35 }, { f: f * 2.14, t60: 0.14, a: 0.2 }]);
  mix(x, burst(sr, R, 0.05, 'bp', 900, 0.8, 0.0005, 0.03), 0, 0.2);
  return fade(normalize(x, 0.85), sr, 0, 30);
});
/** Tambourine: shimmering inharmonic jingles. */
export const TAMB = asset('tamb', 3, (sr, R) => {
  const x = buf(sr, 0.35);
  for (let hit = 0; hit < 2; hit++) {
    const at = S(sr, hit * rr(R, 0.006, 0.012));
    for (let k = 0; k < 9; k++) partial(x, sr, at, rr(R, 5200, 11000), rr(R, 0.1, 0.25), rr(R, 0.08, 0.22), R() * TAU);
  }
  mix(x, burst(sr, R, 0.08, 'hp', 7000, 0.7, 0.0005, 0.05), 0, 0.4);
  return fade(normalize(x, 0.5), sr, 0, 20);
});
/** Rattlesnake-style shaker buzz for the raid. */
export const RATTLE = asset('rattle', 3, (sr, R) => {
  const x = white(S(sr, 0.6), R), rate = rr(R, 48, 62);
  for (let i = 0; i < x.length; i++) {
    const t = i / sr, ph = (t * rate) % 1;
    x[i] *= Math.exp(-ph * 9) * Math.min(1, t / 0.12) * Math.max(0, 1 - t / 0.6);
  }
  biquad(x, coef('hp', 3500, 0.7, sr));
  biquad(x, coef('peak', 6500, 1.5, sr, 4));
  return fade(normalize(x, 0.5), sr, 0, 20);
});
/** Brass hand bell (the nest alarm) with the classic bell partial series. */
export const BELL = asset('bell', 3, function* (sr, R) {
  const x = buf(sr, 1.8), f = rr(R, 1240, 1300);
  const ratios = [0.5, 1, 1.183, 1.506, 2, 2.514, 2.662, 3.011, 4.166];
  const amps = [0.3, 1, 0.5, 0.35, 0.55, 0.25, 0.2, 0.15, 0.08];
  const t60s = [1.8, 1.5, 1.2, 1.0, 0.8, 0.55, 0.5, 0.4, 0.25];
  for (let i = 0; i < ratios.length; i++) {
    partial(x, sr, 0, f * ratios[i] * rr(R, 0.998, 1.002), amps[i], t60s[i], R() * TAU);
    if (over()) yield;
  }
  mix(x, burst(sr, R, 0.004, 'hp', 3000, 0.7, 0.0001, 0.003), 0, 0.5);
  return fade(normalize(x, 0.7), sr, 0.3, 60);
});

// ----------------------------------------------------------------------------- egg & crate
/**
 * The egg crack: a stress tick, a brittle snap that rings the shell's modes, then a train of
 * micro-cracks spreading out with growing gaps. The goo and the sad two-note tag are layered live.
 */
export const CRACK = asset('crack', 6, function* (sr, R) {
  const x = buf(sr, 0.42), t0 = S(sr, rr(R, 0.0025, 0.005)), shell = rr(R, 1750, 2300);
  modal(x, sr, 0, strike(R, S(sr, 0.0006), 0.3), [{ f: rr(R, 3800, 4600), t60: 0.006, a: 0.35 }]);
  if (over()) yield;
  modal(x, sr, t0, strike(R, S(sr, 0.0015), 0.3), [
    { f: shell, t60: rr(R, 0.03, 0.05), a: 0.9 }, { f: shell * rr(R, 1.55, 1.7), t60: 0.032, a: 0.6 },
    { f: shell * rr(R, 2.2, 2.5), t60: 0.022, a: 0.45 }, { f: shell * rr(R, 3, 3.4), t60: 0.015, a: 0.3 },
    { f: rr(R, 5200, 6800), t60: 0.009, a: 0.35 },
  ]);
  if (over()) yield;
  const b = white(S(sr, 0.005), R);
  hp1(b, 1500, sr);
  mix(x, adEnv(b, sr, 0.0001, 0.0035), t0, 0.9);
  // the crackle that makes it an egg: a quick train of brittle micro-fractures, spreading out
  let t = t0 + S(sr, rr(R, 0.005, 0.01)), gap = rr(R, 0.003, 0.006), amp = 0.8;
  const K = 8 + ((R() * 6) | 0);
  for (let k = 0; k < K && t < x.length; k++) {
    const m = white(S(sr, rr(R, 0.0006, 0.002)), R);
    biquad(m, coef('bp', rr(R, 2200, 7500), rr(R, 1.5, 4), sr));
    mix(x, adEnv(m, sr, 0.00005, rr(R, 0.0015, 0.004)), t, amp * rr(R, 1.6, 3));
    if (R() < 0.55) modal(x, sr, t, [amp * 0.5], [{ f: shell * rr(R, 0.9, 1.7), t60: 0.012, a: 0.6 }]);
    t += S(sr, gap * rr(R, 0.7, 1.3));
    gap *= rr(R, 1.15, 1.4);
    amp *= rr(R, 0.75, 0.9);
    if (over()) yield;
  }
  hp1(x, 450, sr);
  if (over()) yield;
  return fade(normalize(x, 0.95), sr, 0, 30);
});
/** Yolk squelch: a falling wet resonance with a couple of bubble pops. */
export const GOO = asset('goo', 4, function* (sr, R) {
  const x = pink(S(sr, 0.4), R), f0 = rr(R, 1000, 1300), f1 = rr(R, 240, 320);
  if (over()) yield;
  svf(x, sr, (i) => f0 * (f1 / f0) ** Math.min(1, i / (sr * 0.22)), 3.5, 'bp');
  if (over()) yield;
  adEnv(x, sr, 0.005, rr(R, 0.2, 0.28));
  for (let k = 0; k < 2 + ((R() * 2) | 0); k++) chirp(x, sr, S(sr, rr(R, 0.04, 0.25)), rr(R, 300, 500), rr(R, 700, 1100), 0.03, rr(R, 0.15, 0.3), 0.002, 0.04);
  chirp(x, sr, 0, 140, 90, 0.05, 0.35, 0.003, 0.08);
  return fade(normalize(x, 0.8), sr, 1, 20);
});
/** Paint splat: a wet lowpass sweep, a body "thwup", gloopy bubbles and a few spatter drops. */
export const SPLAT = asset('splat', 5, function* (sr, R) {
  const x = white(S(sr, 0.45), R), f0 = rr(R, 5000, 7000);
  if (over()) yield;
  svf(x, sr, (i) => 350 + f0 * Math.exp(-i / (sr * 0.05)), 1.2, 'lp');
  if (over()) yield;
  adEnv(x, sr, 0.0015, rr(R, 0.16, 0.2));
  chirp(x, sr, 0, rr(R, 220, 260), 70, 0.07, 0.9, 0.002, 0.12);
  for (let k = 0; k < 3; k++) chirp(x, sr, S(sr, rr(R, 0.05, 0.2)), rr(R, 250, 400), rr(R, 600, 900), 0.035, rr(R, 0.12, 0.22), 0.003, 0.05);
  if (over()) yield;
  for (let k = 0; k < 5; k++) mix(x, burst(sr, R, 0.006, 'bp', rr(R, 3000, 6000), 2, 0.0002, 0.003), S(sr, rr(R, 0.04, 0.22)), rr(R, 0.1, 0.3));
  return fade(normalize(x, 0.9), sr, 0.5, 25);
});
/** Egg-on-egg clink in the crate: small, hollow, ceramic. */
export const CLINK = asset('clink', 6, (sr, R) => {
  const x = buf(sr, 0.12), f = rr(R, 2400, 3600);
  modal(x, sr, 0, strike(R, S(sr, 0.0006), 0.3), [{ f, t60: rr(R, 0.025, 0.045), a: 1 }, { f: f * 1.48, t60: 0.025, a: 0.5 }, { f: f * 2.06, t60: 0.015, a: 0.3 }, { f: f * 2.9, t60: 0.01, a: 0.2 }]);
  return fade(normalize(x, 0.8), sr, 0, 8);
});
/** Wood creak: stick-slip pulses whose rate sweeps, through wooden resonances. */
export const CREAK = asset('creak', 4, (sr, R) => {
  const dur = rr(R, 0.25, 0.5), x = buf(sr, dur), exc = new Float32Array(x.length);
  const r0 = rr(R, 140, 260), r1 = r0 * rr(R, 0.6, 1.6);
  for (let t = 0.01; t < dur - 0.02;) {
    const u = t / dur, rate = r0 + (r1 - r0) * u;
    exc[S(sr, t)] = Math.sin(Math.PI * u) * rr(R, 0.6, 1);
    t += (1 / rate) * rr(R, 0.85, 1.15);
  }
  const f = rr(R, 420, 700);
  modal(x, sr, 0, exc, [{ f, t60: 0.012, a: 1 }, { f: f * 2.1, t60: 0.008, a: 0.6 }, { f: f * 3.6, t60: 0.005, a: 0.35 }]);
  return fade(normalize(x, 0.8), sr, 2, 15);
});
/** Hollow wooden knock (crate, planks, buggy chassis). */
export const KNOCK = asset('knock', 4, (sr, R) => {
  const x = buf(sr, 0.22), f = rr(R, 170, 290);
  modal(x, sr, 0, strike(R, S(sr, 0.0015), 0.3), [{ f, t60: 0.09, a: 1 }, { f: f * 2.35, t60: 0.05, a: 0.55 }, { f: f * 3.9, t60: 0.03, a: 0.3 }, { f: f * 5.6, t60: 0.02, a: 0.15 }]);
  mix(x, burst(sr, R, 0.004, 'bp', 2500, 0.8, 0.0001, 0.002), 0, 0.3);
  return fade(normalize(x, 0.9), sr, 0, 10);
});
/** Small bright tick (ratchets, clocks, counters). */
export const TICK = asset('tick', 3, (sr, R) => {
  const x = buf(sr, 0.06), f = rr(R, 2200, 2800);
  modal(x, sr, 0, strike(R, S(sr, 0.0005), 0.3), [{ f, t60: 0.014, a: 1 }, { f: f * 1.8, t60: 0.009, a: 0.5 }, { f: f * 3.1, t60: 0.005, a: 0.3 }]);
  return fade(normalize(x, 0.8), sr, 0, 5);
});

// ----------------------------------------------------------------------- impacts & materials
/** Body thud (landing, falls, punches). */
export const THUD = asset('thud', 4, (sr, R) => {
  const x = buf(sr, 0.32);
  chirp(x, sr, 0, rr(R, 110, 140), rr(R, 50, 60), 0.09, 1, 0.002, 0.16);
  mix(x, burst(sr, R, 0.12, 'lp', 600, 0.7, 0.001, 0.07), 0, 0.5);
  mix(x, burst(sr, R, 0.03, 'bp', 1300, 1, 0.0003, 0.015), 0, 0.25);
  return fade(normalize(x, 0.9), sr, 0, 20);
});
/** Wood crunch with splinters (crashes). */
export const CRUNCH = asset('crunch', 3, (sr, R) => {
  const x = buf(sr, 0.7);
  chirp(x, sr, 0, 120, 55, 0.1, 0.8, 0.002, 0.2);
  for (let k = 0; k < 10; k++) {
    const at = S(sr, rr(R, 0, 0.35) ** 1.5), f = rr(R, 160, 520);
    modal(x, sr, at, strike(R, S(sr, 0.001), 0.3), [{ f, t60: rr(R, 0.03, 0.08), a: rr(R, 0.3, 0.8) }, { f: f * 2.4, t60: 0.03, a: 0.3 }]);
  }
  for (let k = 0; k < 24; k++) mix(x, burst(sr, R, 0.008, 'bp', rr(R, 1800, 5500), 1.5, 0.0002, rr(R, 0.002, 0.005)), S(sr, rr(R, 0, 0.45)), rr(R, 0.3, 1.2));
  return fade(normalize(x, 0.9), sr, 0, 40);
});
/** Sheet-metal clang (buggy panels, the plane); arg 'tin' gives a small cup. */
export const CLANG = asset('clang', 3, (sr, R, arg) => {
  const tin = arg === 'tin', x = buf(sr, tin ? 0.6 : 1), f = tin ? rr(R, 1150, 1350) : rr(R, 380, 520);
  const ratios = [1, 2.32, 4.25, 5.4, 6.8, 8.9];
  modal(x, sr, 0, strike(R, S(sr, 0.0012), 0.3), ratios.map((r, i) => ({ f: f * r * rr(R, 0.99, 1.01), t60: (tin ? 0.35 : 0.65) / (1 + i * 0.35), a: 1 / (1 + i * 0.5) })));
  return fade(normalize(x, 0.7), sr, 0, 30);
});
/** Card flick / paper: a fluttering noise flick and a crisp tap. */
export const PAPER = asset('paper', 3, (sr, R) => {
  const x = white(S(sr, 0.2), R), rate = rr(R, 35, 55);
  for (let i = 0; i < x.length; i++) x[i] *= 0.5 + 0.5 * Math.sin((TAU * rate * i) / sr);
  biquad(x, coef('bp', rr(R, 2600, 3600), 0.6, sr));
  adEnv(x, sr, 0.01, 0.07);
  mix(x, burst(sr, R, 0.01, 'bp', 4500, 1.2, 0.0002, 0.004), S(sr, rr(R, 0.06, 0.09)), 0.9);
  return fade(normalize(x, 0.7), sr, 0.5, 10);
});
/** Old box-camera shutter and a magnesium flash "fwump". */
export const SHUTTER = asset('shutter', 2, (sr, R) => {
  const x = buf(sr, 0.45);
  modal(x, sr, 0, strike(R, S(sr, 0.0005), 0.3), [{ f: rr(R, 2800, 3300), t60: 0.006, a: 1 }, { f: rr(R, 1150, 1300), t60: 0.04, a: 0.25 }]);
  modal(x, sr, S(sr, rr(R, 0.05, 0.07)), strike(R, S(sr, 0.0005), 0.3), [{ f: rr(R, 2200, 2600), t60: 0.006, a: 0.7 }]);
  const p = pink(S(sr, 0.4), R);
  svf(p, sr, (i) => 400 + 1400 * Math.exp(-i / (sr * 0.1)), 0.8, 'lp');
  adEnv(p, sr, 0.03, 0.22);
  mix(x, p, S(sr, 0.01), 0.6);
  return fade(normalize(x, 0.8), sr, 0, 20);
});
/** Water splash: a noisy slap, scattered droplets and a low plop. */
export const SPLASH = asset('splash', 4, function* (sr, R) {
  const x = burst(sr, R, 0.6, 'bp', rr(R, 1200, 1800), 0.6, 0.003, rr(R, 0.2, 0.3));
  chirp(x, sr, 0, rr(R, 180, 220), 80, 0.06, 0.7, 0.002, 0.12);
  if (over()) yield;
  for (let k = 0; k < 30; k++) chirp(x, sr, S(sr, rr(R, 0.02, 0.45) ** 1.3), rr(R, 1200, 3500), rr(R, 1600, 4500), 0.01, rr(R, 0.05, 0.18), 0.001, rr(R, 0.01, 0.03));
  return fade(normalize(x, 0.85), sr, 0.5, 40);
});
/** Campfire pop / twig snap. */
export const POP = asset('pop', 4, (sr, R) => {
  const x = buf(sr, 0.15);
  modal(x, sr, 0, strike(R, S(sr, 0.0005), 0.3), [{ f: rr(R, 900, 2400), t60: 0.01, a: 1 }, { f: rr(R, 3000, 5000), t60: 0.005, a: 0.5 }]);
  mix(x, burst(sr, R, 0.1, 'hp', 2500, 0.7, 0.001, 0.05), 0, 0.25);
  return fade(normalize(x, 0.8), sr, 0, 10);
});
/** A wet paint-brush stroke. */
export const STROKE = asset('stroke', 4, function* (sr, R) {
  const d = rr(R, 0.22, 0.32), x = white(S(sr, d), R), fa = rr(R, 1100, 1500), fb = rr(R, 2600, 3400);
  svf(x, sr, (i) => fa + (fb - fa) * Math.sin(Math.PI * (i / x.length)), 1.2, 'bp');
  if (over()) yield;
  for (let i = 0; i < x.length; i++) x[i] *= Math.sin(Math.PI * (i / x.length)) ** 1.5;
  if (over()) yield;
  const w = pink(x.length, R);
  svf(w, sr, () => rr(R, 500, 900), 4, 'bp');
  if (over()) yield;
  mix(x, adEnv(w, sr, 0.04, 0.2), 0, 0.5);
  mix(x, sparse(x.length, R, 0.004, 1), 0, 0.15);
  return fade(normalize(x, 0.7), sr, 2, 15);
});
/** Rapid wing flutter (feathers). */
export const FLUTTER = asset('flutter', 3, (sr, R) => {
  const x = buf(sr, 0.4), rate = rr(R, 16, 24);
  for (let t = 0; t < 0.32; t += (1 / rate) * rr(R, 0.9, 1.1)) {
    mix(x, burst(sr, R, 0.03, 'lp', rr(R, 700, 1500), 0.8, 0.004, 0.015), S(sr, t), (1 - t / 0.4) * rr(R, 0.6, 1));
  }
  return fade(normalize(x, 0.7), sr, 0, 15);
});
/** Fuse sizzle (paint bomb). */
export const SIZZLE = asset('sizzle', 1, function* (sr, R) {
  const x = new Float32Array(S(sr, 1.2));
  for (let c = 0; c < x.length; c += SLICE_N) {
    for (let i = c, e = Math.min(x.length, c + SLICE_N); i < e; i++) x[i] = bi(R) * (0.35 + (R() < 0.01 ? 2.5 : 0));
    if (over()) yield;
  }
  biquad(x, coef('hp', 3000, 0.7, sr));
  if (over()) yield;
  biquad(x, coef('peak', 6000, 1.2, sr, 4));
  return fade(normalize(x, 0.6), sr, 20, 60);
});

// ------------------------------------------------------------------------------ footsteps
/** Footstep by surface (arg). Small creatures: light, quick, two-part heel/toe. */
export const STEP = asset('step', 6, function* (sr, R, surf) {
  const x = buf(sr, 0.26), toe = S(sr, rr(R, 0.03, 0.055));
  const crunch = (at, dur, f, q, p, g, t60) => {
    const c = sparse(S(sr, dur), R, p, 1.2);
    biquad(c, coef('bp', f, q, sr));
    mix(x, adEnv(c, sr, 0.003, t60), at, g);
  };
  switch (surf) {
    case 'grass':
      chirp(x, sr, 0, 120, 70, 0.03, 0.3, 0.003, 0.04);
      mix(x, burst(sr, R, 0.16, 'hp', rr(R, 2200, 3200), 0.6, 0.008, 0.1), 0, 0.5);
      crunch(toe, 0.08, 3500, 1, 0.01, 0.6, 0.04);
      break;
    case 'rock': {
      const f = rr(R, 700, 1100);
      modal(x, sr, 0, strike(R, S(sr, 0.0008), 0.3), [{ f, t60: 0.03, a: 0.9 }, { f: f * 1.9, t60: 0.02, a: 0.5 }, { f: f * 3.2, t60: 0.012, a: 0.3 }]);
      crunch(S(sr, 0.004), 0.06, 3200, 0.9, 0.02, 1.2, 0.03);
      modal(x, sr, toe, strike(R, S(sr, 0.0006), 0.3), [{ f: f * 1.2, t60: 0.02, a: 0.4 }]);
      break;
    }
    case 'road':
      chirp(x, sr, 0, 130, 70, 0.04, 0.6, 0.002, 0.05);
      mix(x, burst(sr, R, 0.1, 'lp', 1200, 0.7, 0.002, 0.05), 0, 0.5);
      crunch(toe, 0.07, 1800, 0.8, 0.03, 0.8, 0.04);
      break;
    case 'mud': {
      const m = pink(S(sr, 0.22), R), f0 = rr(R, 280, 360);
      svf(m, sr, (i) => f0 + 600 * Math.sin(Math.PI * Math.min(1, i / (sr * 0.16))), 3.2, 'bp');
      mix(x, adEnv(m, sr, 0.01, 0.16), 0, 1);
      chirp(x, sr, S(sr, rr(R, 0.1, 0.14)), rr(R, 380, 450), rr(R, 850, 1000), 0.025, 0.35, 0.002, 0.03);
      break;
    }
    case 'salt':
      chirp(x, sr, 0, 120, 70, 0.03, 0.25, 0.002, 0.03);
      crunch(0, 0.09, rr(R, 3800, 5200), 0.8, 0.03, 1.4, 0.05);
      crunch(toe, 0.06, rr(R, 4200, 6000), 0.9, 0.02, 0.8, 0.035);
      break;
    case 'forest':
      chirp(x, sr, 0, 110, 65, 0.03, 0.35, 0.003, 0.05);
      crunch(0, 0.12, rr(R, 2200, 3400), 0.7, 0.02, 1, 0.07);
      if (R() < 0.35) modal(x, sr, toe, strike(R, S(sr, 0.0005), 0.3), [{ f: rr(R, 1600, 2800), t60: 0.012, a: 0.7 }]);
      break;
    case 'plank': {
      const f = rr(R, 180, 250);
      modal(x, sr, 0, strike(R, S(sr, 0.0012), 0.3), [{ f, t60: 0.09, a: 1 }, { f: f * 2.3, t60: 0.05, a: 0.5 }, { f: f * 3.9, t60: 0.03, a: 0.25 }]);
      mix(x, burst(sr, R, 0.004, 'bp', 2400, 1, 0.0001, 0.002), 0, 0.25);
      modal(x, sr, toe, strike(R, S(sr, 0.0008), 0.3), [{ f: f * 1.1, t60: 0.05, a: 0.35 }]);
      break;
    }
    case 'water':
      mix(x, burst(sr, R, 0.2, 'bp', rr(R, 1100, 1700), 0.7, 0.004, 0.11), 0, 0.8);
      chirp(x, sr, 0, rr(R, 170, 210), 90, 0.05, 0.4, 0.003, 0.07);
      for (let k = 0; k < 8; k++) chirp(x, sr, S(sr, rr(R, 0.01, 0.15)), rr(R, 600, 1800), rr(R, 900, 2600), 0.01, rr(R, 0.05, 0.15), 0.001, 0.015);
      break;
    default: // sand
      chirp(x, sr, 0, 140, 80, 0.03, 0.3, 0.002, 0.05);
      crunch(S(sr, 0.002), 0.12, rr(R, 1400, 2200), 0.9, 0.06, 1, rr(R, 0.06, 0.09));
      crunch(toe, 0.08, rr(R, 1600, 2400), 0.9, 0.05, 0.5, 0.05);
  }
  if (over()) yield;
  const peaks = { sand: 0.42, grass: 0.4, rock: 0.55, road: 0.5, mud: 0.5, salt: 0.45, forest: 0.45, plank: 0.6, water: 0.5 };
  return fade(normalize(x, peaks[surf] ?? 0.45), sr, 0.2, 10);
});
/** Hoof hit; arg 'hard' (rock/road/salt) | 'wood' | 'soft' | 'water'. */
export const HOOF = asset('hoof', 4, (sr, R, kind) => {
  const x = buf(sr, 0.25);
  if (kind === 'hard') {
    const f = rr(R, 650, 950);
    modal(x, sr, 0, strike(R, S(sr, 0.001), 0.3), [{ f, t60: 0.04, a: 1 }, { f: f * 1.7, t60: 0.03, a: 0.5 }, { f: f * 2.9, t60: 0.015, a: 0.25 }]);
    chirp(x, sr, 0, 150, 80, 0.03, 0.4, 0.002, 0.05);
  } else if (kind === 'wood') {
    const f = rr(R, 150, 220);
    modal(x, sr, 0, strike(R, S(sr, 0.0015), 0.3), [{ f, t60: 0.1, a: 1 }, { f: f * 2.4, t60: 0.05, a: 0.5 }]);
  } else if (kind === 'water') {
    mix(x, burst(sr, R, 0.2, 'bp', 1300, 0.7, 0.003, 0.1), 0, 0.8);
    chirp(x, sr, 0, 160, 80, 0.05, 0.6, 0.003, 0.08);
  } else {
    chirp(x, sr, 0, rr(R, 120, 150), 55, 0.05, 1, 0.002, 0.09);
    const c = sparse(S(sr, 0.08), R, 0.04, 1.2);
    biquad(c, coef('bp', 1600, 0.8, sr));
    mix(x, adEnv(c, sr, 0.003, 0.05), 0, 0.6);
  }
  return fade(normalize(x, 0.8), sr, 0, 10);
});

// ---------------------------------------------------------------------- loop source textures
/** Dense gravel crackle for tyres and skids (loops seamlessly). */
export const GRAVEL = asset('gravel', 1, function* (sr, R) {
  const x = new Float32Array(S(sr, 2));
  for (let k = 0; k < 1400; k++) {
    const g = white(S(sr, rr(R, 0.0003, 0.0012)), R);
    biquad(g, coef('bp', rr(R, 1500, 6000), 1.4, sr));
    mixCirc(x, adEnv(g, sr, 0.00005, 0.0008), S(sr, R() * 2), rr(R, 0.2, 1) ** 2);
    if ((k & 15) === 15 && over()) yield;
  }
  return normalize(x, 0.8);
});
/**
 * Engine firing pulses at 20 Hz (playbackRate sets the rpm): each a combustion pop ringing the
 * exhaust, with cycle-to-cycle jitter and the odd weak stroke for a characterful putter.
 */
export const PUTTER = asset('putter', 1, function* (sr, R) {
  const base = 20, cycles = 48, periods = [];
  let total = 0;
  for (let k = 0; k < cycles; k++) { const p = (sr / base) * rr(R, 0.96, 1.04); periods.push(p); total += p; }
  const x = new Float32Array(Math.round(total)), pop = buf(sr, 0.02);
  for (let i = 0; i < pop.length; i++) { const t = i / sr; pop[i] = (1 - Math.exp(-t / 0.0002)) * Math.exp(-t / 0.0018); }
  let pos = 0;
  for (let k = 0; k < cycles; k++) {
    const a = R() < 0.06 ? rr(R, 0.25, 0.5) : rr(R, 0.8, 1.15);
    mixCirc(x, pop, pos, a);
    const ring = new Float32Array(S(sr, 0.05));
    modal(ring, sr, 0, [a], [{ f: rr(R, 140, 170), t60: 0.03, a: 0.5 }, { f: rr(R, 390, 430), t60: 0.02, a: 0.25 }]);
    mixCirc(x, ring, pos, 1);
    const h = white(S(sr, 0.006), R);
    mixCirc(x, adEnv(h, sr, 0.0002, 0.004), pos, 0.12 * a);
    pos += periods[k];
    if (over()) yield;
  }
  yield* removeDCSteps(x);
  return yield* normalizeSteps(x, 0.9);
});
/** Radial aero engine: 7 cylinders, smoother pulses with a per-cylinder accent pattern, 60 Hz. */
export const RADIAL = asset('radial', 1, function* (sr, R) {
  const base = 60, cycles = 84, accents = Array.from({ length: 7 }, () => rr(R, 0.75, 1.1)), periods = [];
  let total = 0;
  for (let k = 0; k < cycles; k++) { const p = (sr / base) * rr(R, 0.985, 1.015); periods.push(p); total += p; }
  const x = new Float32Array(Math.round(total)), pop = buf(sr, 0.012);
  for (let i = 0; i < pop.length; i++) { const t = i / sr; pop[i] = (1 - Math.exp(-t / 0.0004)) * Math.exp(-t / 0.0025); }
  let pos = 0;
  for (let k = 0; k < cycles; k++) {
    const a = accents[k % 7] * rr(R, 0.92, 1.08);
    mixCirc(x, pop, pos, a);
    const ring = new Float32Array(S(sr, 0.03));
    modal(ring, sr, 0, [a], [{ f: rr(R, 220, 250), t60: 0.02, a: 0.4 }]);
    mixCirc(x, ring, pos, 1);
    pos += periods[k];
    if (over()) yield;
  }
  yield* removeDCSteps(x);
  return yield* normalizeSteps(x, 0.9);
});
