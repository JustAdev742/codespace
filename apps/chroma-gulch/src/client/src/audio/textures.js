// Ambience bed textures. Each is a stereo loop rendered with wrap-around mixing (seamless by
// construction) by a generator that checks the slice clock between small pieces of work and
// yields once a slice has run ~1 ms, so it builds in the background without a hitch.
import { asset } from './assets.js';
import {
  TAU, bi, rr, coef, biquad, svf, partial, chirp, modal, white, adEnv, mixCirc, seamless, lp1,
  over, SLICE_N, noiseFill, normalizeSteps,
} from './dsp.js';

const S = (sr, t) => Math.max(1, Math.round(sr * t));
const pair = (n) => [new Float32Array(n), new Float32Array(n)];
const panGains = (p) => [Math.cos((p + 1) * Math.PI * 0.25), Math.sin((p + 1) * Math.PI * 0.25)];
const CHUNK = SLICE_N; // samples of per-sample work between clock checks

/** A filtered-noise layer with a slow random swell, mixed into both channels (decorrelated). */
function* noiseLayer(L, R2, sr, R, kind, filt, gain, swellHz) {
  for (const [ch, ph] of [[L, R() * TAU], [R2, R() * TAU]]) {
    const ov = S(sr, 0.1), n = ch.length + ov, x = new Float32Array(n), st = [0, 0, 0];
    const cs = filt.map((f) => coef(f[0], f[1], f[2], sr)), zs = filt.map(() => [0, 0]);
    for (let i = 0; i < n; i += CHUNK) {
      const j = Math.min(n, i + CHUNK);
      noiseFill(x, kind, R, i, j, st);
      for (let k = 0; k < cs.length; k++) biquad(x, cs[k], i, j, zs[k]);
      if (over()) yield;
    }
    const y = seamless(x, ov), per = Math.max(1, Math.round((swellHz * ch.length) / sr)); // whole cycles per loop
    for (let i = 0; i < ch.length; i += CHUNK) {
      for (let j = i, e = Math.min(ch.length, i + CHUNK); j < e; j++) ch[j] += y[j] * gain * (0.65 + 0.35 * Math.sin((TAU * per * j) / ch.length + ph));
      if (over()) yield;
    }
  }
}

const normalized = normalizeSteps; // [L, R] to a peak, in clock-checked chunks

/** Night crickets: several individuals chirping in pulse groups, plus a distant field. */
export const CRICKETS = asset('tex.crickets', 1, function* (sr, R) {
  const n = S(sr, 5), [L, Rt] = pair(n);
  for (let c = 0; c < 5; c++) {
    const fc = rr(R, 3900, 5100), pr = rr(R, 28, 40), np = 2 + ((R() * 3) | 0), cr = rr(R, 1.1, 2.6);
    const amp = rr(R, 0.25, 1) ** 1.5, [gl, gr] = panGains(rr(R, -0.9, 0.9)), pulse = new Float32Array(S(sr, 0.018));
    for (let i = 0; i < pulse.length; i++) { const u = i / pulse.length; pulse[i] = Math.sin((TAU * fc * i) / sr) * Math.sin(Math.PI * u) ** 2; }
    for (let t = R() / cr; t < 5; t += (1 / cr) * rr(R, 0.94, 1.06)) {
      for (let p = 0; p < np; p++) {
        const at = S(sr, t + p / pr);
        mixCirc(L, pulse, at, amp * gl);
        mixCirc(Rt, pulse, at, amp * gr);
      }
      if (over()) yield;
    }
  }
  yield* noiseLayer(L, Rt, sr, R, 'white', [['bp', 4500, 6], ['bp', 4500, 6]], 0.25, 0.3);
  return yield* normalized([L, Rt], 0.8);
});

/** Daytime cicadas: buzzing pulse trains that swell and fade. */
export const INSECTS = asset('tex.insects', 1, function* (sr, R) {
  const n = S(sr, 6), [L, Rt] = pair(n);
  for (let c = 0; c < 3; c++) {
    const fc = rr(R, 4200, 6200), rate = rr(R, 160, 240), start = R() * 6, len = rr(R, 2.5, 4.5);
    const [gl, gr] = panGains(rr(R, -0.8, 0.8)), amp = rr(R, 0.4, 1);
    const ring = new Float32Array(S(sr, 0.006));
    partial(ring, sr, 0, fc, 1, 0.004, 0);
    for (let t = 0; t < len; t += (1 / rate) * rr(R, 0.97, 1.03)) {
      const u = t / len, env = Math.sin(Math.PI * u) ** 0.7 * (0.8 + 0.2 * Math.sin(TAU * 7 * t));
      const at = S(sr, start + t);
      mixCirc(L, ring, at, amp * env * gl);
      mixCirc(Rt, ring, at, amp * env * gr);
      if (over()) yield;
    }
  }
  yield* noiseLayer(L, Rt, sr, R, 'white', [['bp', 3000, 3]], 0.05, 0.2);
  return yield* normalized([L, Rt], 0.7);
});

/** Marsh frogs: croaks (pulse trains through a throat resonance) and little tree-frog clicks. */
export const FROGS = asset('tex.frogs', 1, function* (sr, R) {
  const n = S(sr, 6), [L, Rt] = pair(n);
  for (let fr = 0; fr < 4; fr++) {
    const f = rr(R, 350, 850), rate = rr(R, 25, 55), [gl, gr] = panGains(rr(R, -0.9, 0.9)), amp = rr(R, 0.4, 1);
    for (let t = R() * 2; t < 6; t += rr(R, 0.8, 2.6)) {
      const reps = R() < 0.5 ? 2 : 1;
      for (let r = 0; r < reps; r++) {
        const np = 4 + ((R() * 7) | 0), croak = new Float32Array(S(sr, np / rate + 0.03)), exc = new Float32Array(croak.length);
        for (let p = 0; p < np; p++) exc[S(sr, p / rate)] = Math.sin(Math.PI * ((p + 0.5) / np));
        modal(croak, sr, 0, exc, [{ f, t60: 0.015, a: 1 }, { f: f * 2.2, t60: 0.01, a: 0.4 }]);
        const at = S(sr, t + r * (np / rate + 0.06));
        mixCirc(L, croak, at, amp * gl);
        mixCirc(Rt, croak, at, amp * gr);
      }
      if (over()) yield;
    }
  }
  for (let k = 0; k < 10; k++) {
    const c = new Float32Array(S(sr, 0.03));
    modal(c, sr, 0, [1], [{ f: rr(R, 2200, 3200), t60: 0.01, a: 1 }]);
    const at = S(sr, R() * 6), [gl, gr] = panGains(rr(R, -1, 1));
    mixCirc(L, c, at, 0.3 * gl);
    mixCirc(Rt, c, at, 0.3 * gr);
  }
  return yield* normalized([L, Rt], 0.8);
});

/** Creek trickle: hundreds of tiny rising bubbles over a soft wash. */
export const CREEK = asset('tex.creek', 1, function* (sr, R) {
  const n = S(sr, 5), [L, Rt] = pair(n), tmp = new Float32Array(S(sr, 0.08));
  for (let b = 0; b < 640; b++) {
    const f0 = 380 + 2600 * R() ** 2.2, t60 = 0.045 * Math.sqrt(1000 / f0);
    tmp.fill(0);
    chirp(tmp, sr, 0, f0, f0 * rr(R, 1.2, 1.6), t60, 1, 0.001, t60);
    const at = S(sr, R() * 5), amp = rr(R, 0.2, 1) * (f0 / 1000) ** -0.3, p = rr(R, -0.8, 0.8);
    const [gl, gr] = panGains(p);
    mixCirc(L, tmp, at, amp * gl);
    mixCirc(Rt, tmp, at, amp * gr);
    if (over()) yield;
  }
  yield* noiseLayer(L, Rt, sr, R, 'pink', [['bp', 1200, 0.8]], 0.5, 0.6);
  return yield* normalized([L, Rt], 0.75);
});

/** Lake lapping: slow sloshing swells with a soft lap against the shore on each one. */
export const LAP = asset('tex.lap', 1, function* (sr, R) {
  const n = S(sr, 7), [L, Rt] = pair(n);
  yield* noiseLayer(L, Rt, sr, R, 'brown', [['lp', 500, 0.7]], 0.6, 0.4);
  for (let t = R(); t < 7; t += rr(R, 1.2, 2.4)) {
    const lap = white(S(sr, 0.35), R);
    svf(lap, sr, (i) => 700 + 900 * Math.exp(-i / (sr * 0.08)), 0.9, 'bp');
    adEnv(lap, sr, rr(R, 0.03, 0.07), rr(R, 0.15, 0.25));
    chirp(lap, sr, 0, rr(R, 110, 140), 70, 0.08, 0.3, 0.01, 0.1);
    const [gl, gr] = panGains(rr(R, -0.7, 0.7)), at = S(sr, t);
    mixCirc(L, lap, at, gl * rr(R, 0.5, 1));
    mixCirc(Rt, lap, at, gr * rr(R, 0.5, 1));
    if (over()) yield;
  }
  return yield* normalized([L, Rt], 0.75);
});

/** Campfire: a low flickering roar, a bed of fine crackle and the odd louder snap. */
export const FIRE = asset('tex.fire', 1, function* (sr, R) {
  const n = S(sr, 5), [L, Rt] = pair(n);
  yield* noiseLayer(L, Rt, sr, R, 'brown', [['lp', 380, 0.7]], 0.5, 1.7);
  const crack = new Float32Array(S(sr, 0.006));
  for (let k = 0; k < 160; k++) {
    const r = Math.exp(-1 / (sr * rr(R, 0.0003, 0.0012)));
    for (let i = 0, e = 1; i < crack.length; i++, e *= r) crack[i] = bi(R) * e;
    biquad(crack, coef('bp', rr(R, 1500, 6000), 1.2, sr));
    const at = S(sr, R() * 5), a = R() ** 3 * 1.5, [gl, gr] = panGains(rr(R, -0.6, 0.6));
    mixCirc(L, crack, at, a * gl);
    mixCirc(Rt, crack, at, a * gr);
    if (over()) yield;
  }
  for (let k = 0; k < 7; k++) {
    const snap = new Float32Array(S(sr, 0.04));
    modal(snap, sr, 0, [1], [{ f: rr(R, 800, 2200), t60: 0.012, a: 1 }, { f: rr(R, 2500, 4500), t60: 0.006, a: 0.5 }]);
    const at = S(sr, R() * 5), [gl, gr] = panGains(rr(R, -0.6, 0.6));
    mixCirc(L, snap, at, 0.8 * gl);
    mixCirc(Rt, snap, at, 0.8 * gr);
  }
  return yield* normalized([L, Rt], 0.8);
});

/** Leaves and grass moving in the wind: overlapping rustle grains with density swells. */
export const RUSTLE = asset('tex.rustle', 1, function* (sr, R) {
  const n = S(sr, 6), [L, Rt] = pair(n), g = new Float32Array(S(sr, 0.09));
  for (let k = 0; k < 520; k++) {
    if (over()) yield;
    const t = R() * 6, dens = 0.5 + 0.5 * Math.sin(TAU * (t / 6) * 2 + 1.3);
    if (R() > 0.25 + 0.75 * dens) continue;
    const d = rr(R, 0.02, 0.08), m = S(sr, d);
    for (let i = 0; i < g.length; i++) { const u = i / m; g[i] = u < 1 ? bi(R) * 4 * u * (1 - u) : 0; } // parabolic grain
    biquad(g, coef('bp', rr(R, 2500, 6500), 0.8, sr));
    const [gl, gr] = panGains(rr(R, -1, 1)), a = rr(R, 0.2, 1);
    mixCirc(L, g, S(sr, t), a * gl);
    mixCirc(Rt, g, S(sr, t), a * gr);
  }
  for (const ch of [L, Rt]) {
    const z = [0];
    for (let i = 0; i < n; i += CHUNK) { lp1(ch, 9000, sr, i, Math.min(n, i + CHUNK), z); if (over()) yield; }
  }
  return yield* normalized([L, Rt], 0.7);
});
