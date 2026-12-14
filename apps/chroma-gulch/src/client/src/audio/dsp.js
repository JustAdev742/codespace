// Sample-level synthesis for pre-rendered buffers: filters, resonators, plucked strings, noise.
// Each render runs once per asset variant and the AudioBuffer is cached, so these favour clarity,
// but every inner loop is a plain typed-array loop with no allocation.

export const TAU = Math.PI * 2;
const LN1000 = 6.907755; // ln(10^3): an exponential that has fallen 60 dB

// The background slice clock. Generator renders call over() between small chunks of work and
// yield when it is true, so a slice lasts about SLICE_MS whether the code is already optimised
// or still running cold (a first render can be 20-50x slower than later ones).
const clockNow = typeof performance !== 'undefined' ? () => performance.now() : () => Date.now();
export const SLICE_MS = 1;
export const slice = { start: Infinity }; // set by the asset scheduler; Infinity = never yield
export const over = () => clockNow() - slice.start > SLICE_MS;
export const SLICE_N = 1024; // samples of per-sample work between over() checks

/** Seeded PRNG (mulberry32), returns [0, 1). Seeded so a variant can be re-rendered identically. */
export function prng(seed = (Math.random() * 4294967296) >>> 0) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
export const bi = (R) => R() * 2 - 1;
export const rr = (R, lo, hi) => lo + R() * (hi - lo);

/** RBJ biquad coefficients. type: lp hp bp (0 dB peak) peak notch. */
export function coef(type, f, q, sr, gainDb = 0) {
  const w = (TAU * Math.min(Math.max(f, 5), sr * 0.45)) / sr;
  const cw = Math.cos(w), al = Math.sin(w) / (2 * q), A = 10 ** (gainDb / 40);
  let b0, b1, b2, a0, a1, a2;
  if (type === 'lp') { b1 = 1 - cw; b0 = b2 = b1 / 2; a0 = 1 + al; a1 = -2 * cw; a2 = 1 - al; }
  else if (type === 'hp') { b1 = -(1 + cw); b0 = b2 = (1 + cw) / 2; a0 = 1 + al; a1 = -2 * cw; a2 = 1 - al; }
  else if (type === 'bp') { b0 = al; b1 = 0; b2 = -al; a0 = 1 + al; a1 = -2 * cw; a2 = 1 - al; }
  else if (type === 'peak') { b0 = 1 + al * A; b1 = -2 * cw; b2 = 1 - al * A; a0 = 1 + al / A; a1 = -2 * cw; a2 = 1 - al / A; }
  else { b0 = 1; b1 = -2 * cw; b2 = 1; a0 = 1 + al; a1 = -2 * cw; a2 = 1 - al; }
  return [b0 / a0, b1 / a0, b2 / a0, a1 / a0, a2 / a0];
}

/**
 * Runs a biquad in place (transposed direct form II). Pass a state array `z` ([0, 0]) to filter
 * a long buffer in chunks across several calls.
 */
export function biquad(x, c, from = 0, to = x.length, z = null) {
  const b0 = c[0], b1 = c[1], b2 = c[2], a1 = c[3], a2 = c[4];
  let z1 = z ? z[0] : 0, z2 = z ? z[1] : 0;
  for (let i = from; i < to; i++) {
    const v = x[i], y = b0 * v + z1;
    z1 = b1 * v - a1 * y + z2;
    z2 = b2 * v - a2 * y;
    x[i] = y;
  }
  if (z) { z[0] = z1; z[1] = z2; }
  return x;
}

/** Applies a list of [type, f, q, gainDb] filters in series. */
export function eq(x, sr, specs) {
  for (const s of specs) biquad(x, coef(s[0], s[1], s[2] ?? 0.707, sr, s[3] ?? 0));
  return x;
}

/** One-pole lowpass in place (`z`: optional [state] for chunked calls). */
export function lp1(x, f, sr, from = 0, to = x.length, z = null) {
  const a = Math.exp((-TAU * f) / sr);
  let y = z ? z[0] : 0;
  for (let i = from; i < to; i++) { y = x[i] + a * (y - x[i]); x[i] = y; }
  if (z) z[0] = y;
  return x;
}
/** One-pole highpass in place. */
export function hp1(x, f, sr, from = 0, to = x.length, z = null) {
  const a = Math.exp((-TAU * f) / sr);
  let y = z ? z[0] : 0;
  for (let i = from; i < to; i++) { y = x[i] + a * (y - x[i]); x[i] -= y; }
  if (z) z[0] = y;
  return x;
}

/**
 * Time-varying zero-delay state-variable filter, in place. fAt(i) gives the cutoff at sample i
 * (sampled every 16 samples). mode: 'lp' | 'bp' (unity peak) | 'hp'.
 */
export function svf(x, sr, fAt, q, mode = 'lp', from = 0, to = x.length) {
  const k = 1 / q;
  let ic1 = 0, ic2 = 0, a1 = 0, a2 = 0, a3 = 0;
  const m = mode === 'lp' ? 0 : mode === 'bp' ? 1 : 2;
  for (let i = from; i < to; i++) {
    if (((i - from) & 15) === 0) {
      const f = Math.min(Math.max(fAt(i), 10), sr * 0.45);
      const g = Math.tan((Math.PI * f) / sr);
      a1 = 1 / (1 + g * (g + k)); a2 = g * a1; a3 = g * a2;
    }
    const v0 = x[i], v3 = v0 - ic2;
    const v1 = a1 * ic1 + a2 * v3, v2 = ic2 + a2 * ic1 + a3 * v3;
    ic1 = 2 * v1 - ic1; ic2 = 2 * v2 - ic2;
    x[i] = m === 0 ? v2 : m === 1 ? k * v1 : v0 - k * v1 - v2;
  }
  return x;
}

/** Adds an exponentially decaying sinusoid via a recursive rotation (cheap, no Math.sin per sample). */
export function partial(out, sr, at, f, amp, t60, phase = 0, maxLen = out.length) {
  if (f <= 0 || f >= sr * 0.45 || amp === 0) return;
  const w = (TAU * f) / sr, r = Math.exp(-LN1000 / (t60 * sr));
  const c = Math.cos(w), s = Math.sin(w);
  let re = Math.cos(phase) * amp, im = Math.sin(phase) * amp;
  const start = Math.max(0, at | 0), n = Math.min(out.length, maxLen, start + Math.ceil(t60 * sr * 1.05));
  for (let i = start; i < n; i++) {
    out[i] += im;
    const nr = (re * c - im * s) * r;
    im = (re * s + im * c) * r;
    re = nr;
  }
}

/** A decaying sine with an exponential pitch glide from f0 to f1 over `glide` seconds. */
export function chirp(out, sr, at, f0, f1, glide, amp, attack, t60) {
  const start = Math.max(0, at | 0), n = Math.min(out.length, start + Math.ceil((attack + t60) * sr));
  const gn = Math.max(1, Math.round(Math.max(1e-4, glide) * sr)), an = Math.max(1, attack * sr);
  const step = Math.exp(Math.log(f1 / f0) / gn), r = Math.exp(-LN1000 / (t60 * sr));
  let ph = 0, env = amp, w = (TAU * f0) / sr;
  for (let i = start, j = 0; i < n; i++, j++) {
    ph += w;
    if (j < gn) w *= step; // exponential glide, one multiply per sample
    if (j < an) out[i] += Math.sin(ph) * env * (j / an);
    else { out[i] += Math.sin(ph) * env; env *= r; }
  }
}

/**
 * Modal synthesis: a bank of two-pole resonators driven by `exc`, added into out at `at`.
 * modes: [{ f, t60, a }]. An impulse of 1 rings each mode at roughly amplitude a.
 */
export function modal(out, sr, at, exc, modes) {
  const start = Math.max(0, at | 0);
  for (const m of modes) {
    if (m.f <= 0 || m.f >= sr * 0.45) continue;
    const w = (TAU * m.f) / sr, r = Math.exp(-LN1000 / (m.t60 * sr));
    const c1 = 2 * r * Math.cos(w), c2 = -r * r, g = m.a * Math.sin(w);
    const n = Math.min(out.length - start, Math.ceil(m.t60 * sr * 1.05) + exc.length);
    let y1 = 0, y2 = 0;
    for (let i = 0; i < n; i++) {
      const y = (i < exc.length ? g * exc[i] : 0) + c1 * y1 + c2 * y2;
      y2 = y1; y1 = y;
      out[start + i] += y;
    }
  }
}

/** A short excitation: n samples of decaying noise (a "strike"). */
export function strike(R, n, tau = 0.25) {
  const e = new Float32Array(Math.max(1, n | 0));
  for (let i = 0; i < e.length; i++) e[i] = bi(R) * Math.exp(-i / Math.max(1, n * tau));
  return e;
}

export function white(n, R, amp = 1) {
  const x = new Float32Array(Math.max(1, n | 0));
  for (let i = 0; i < x.length; i++) x[i] = bi(R) * amp;
  return x;
}
/** Fills x[from, to) with white / pink / brown noise; st carries the filter state across chunks. */
export function noiseFill(x, kind, R, from, to, st) {
  if (kind === 'pink') {
    for (let i = from; i < to; i++) {
      const w = bi(R);
      st[0] = 0.99765 * st[0] + w * 0.099046;
      st[1] = 0.963 * st[1] + w * 0.2965164;
      st[2] = 0.57 * st[2] + w * 1.0526913;
      x[i] = (st[0] + st[1] + st[2] + w * 0.1848) * 0.18;
    }
  } else if (kind === 'brown') {
    for (let i = from; i < to; i++) { st[0] = (st[0] + 0.02 * bi(R)) * 0.995; x[i] = st[0] * 3.2; }
  } else for (let i = from; i < to; i++) x[i] = bi(R);
}
/** Generator: scales [L, R] (or one channel) to `peak` in clock-checked chunks; returns it. */
export function* normalizeSteps(x, peak = 0.9) {
  const chans = Array.isArray(x) ? x : [x];
  let p = 0;
  for (const c of chans) {
    for (let a = 0; a < c.length; a += SLICE_N) {
      for (let i = a, e = Math.min(c.length, a + SLICE_N); i < e; i++) { const v = c[i] < 0 ? -c[i] : c[i]; if (v > p) p = v; }
      if (over()) yield;
    }
  }
  if (p > 1e-9) {
    const k = peak / p;
    for (const c of chans) {
      for (let a = 0; a < c.length; a += SLICE_N) {
        for (let i = a, e = Math.min(c.length, a + SLICE_N); i < e; i++) c[i] *= k;
        if (over()) yield;
      }
    }
  }
  return x;
}
/** Pink noise (Paul Kellet's economy filter), roughly unit peak. */
export function pink(n, R) {
  const x = new Float32Array(Math.max(1, n | 0));
  let b0 = 0, b1 = 0, b2 = 0;
  for (let i = 0; i < x.length; i++) {
    const w = bi(R);
    b0 = 0.99765 * b0 + w * 0.099046;
    b1 = 0.963 * b1 + w * 0.2965164;
    b2 = 0.57 * b2 + w * 1.0526913;
    x[i] = (b0 + b1 + b2 + w * 0.1848) * 0.18;
  }
  return x;
}
/** Brown(ish) noise: leaky-integrated white noise. */
export function brown(n, R) {
  const x = new Float32Array(Math.max(1, n | 0));
  let y = 0;
  for (let i = 0; i < x.length; i++) { y = (y + 0.02 * bi(R)) * 0.995; x[i] = y * 3.2; }
  return x;
}

/** Multiplies x in place by an attack-then-exponential-decay envelope starting at `at`. */
export function adEnv(x, sr, attack, t60, at = 0) {
  const a = Math.max(1, attack * sr), r = Math.exp(-LN1000 / (t60 * sr));
  let e = 1;
  for (let i = 0; i < x.length; i++) {
    const j = i - at;
    if (j < 0) { x[i] = 0; continue; }
    if (j < a) x[i] *= j / a;
    else { x[i] *= e; e *= r; }
  }
  return x;
}

/** Short linear fades so a buffer never starts or ends on a click. */
export function fade(x, sr, inMs = 0.5, outMs = 6) {
  const a = Math.min(x.length, Math.round((inMs / 1000) * sr)), b = Math.min(x.length, Math.round((outMs / 1000) * sr));
  for (let i = 0; i < a; i++) x[i] *= i / a;
  for (let i = 0; i < b; i++) x[x.length - 1 - i] *= i / b;
  return x;
}

export function peakOf(x) {
  let p = 0;
  for (let i = 0; i < x.length; i++) { const v = x[i] < 0 ? -x[i] : x[i]; if (v > p) p = v; }
  return p;
}
/** Scales a buffer (or [L, R]) so its peak is `peak`. */
export function normalize(x, peak = 0.9) {
  const chans = Array.isArray(x) ? x : [x];
  let p = 0;
  for (const c of chans) p = Math.max(p, peakOf(c));
  if (p > 1e-9) for (const c of chans) { const k = peak / p; for (let i = 0; i < c.length; i++) c[i] *= k; }
  return x;
}
export function softclip(x, drive = 1.5, from = 0, to = x.length) {
  const k = Math.tanh(drive);
  for (let i = from; i < to; i++) x[i] = Math.tanh(x[i] * drive) / k;
  return x;
}
export function removeDC(x) {
  let m = 0;
  for (let i = 0; i < x.length; i++) m += x[i];
  m /= x.length;
  for (let i = 0; i < x.length; i++) x[i] -= m;
  return x;
}
/** Generator: removeDC in clock-checked chunks (for long buffers rendered in the background). */
export function* removeDCSteps(x) {
  let m = 0;
  for (let a = 0; a < x.length; a += SLICE_N) {
    for (let i = a, e = Math.min(x.length, a + SLICE_N); i < e; i++) m += x[i];
    if (over()) yield;
  }
  m /= x.length;
  for (let a = 0; a < x.length; a += SLICE_N) {
    for (let i = a, e = Math.min(x.length, a + SLICE_N); i < e; i++) x[i] -= m;
    if (over()) yield;
  }
  return x;
}
/** dst[at + i] += src[i] * gain, clipped to dst. */
export function mix(dst, src, at = 0, gain = 1) {
  const s = Math.max(0, at | 0), n = Math.min(src.length, dst.length - s);
  for (let i = 0; i < n; i++) dst[s + i] += src[i] * gain;
  return dst;
}
/**
 * Makes a looping buffer seamless: x has `overlap` extra samples at the end, which are
 * equal-power crossfaded into the start; returns the trimmed loop.
 */
export function seamless(x, overlap) {
  const n = x.length - overlap, out = x.subarray(0, n);
  for (let i = 0; i < overlap; i++) {
    const t = i / overlap;
    out[i] = x[i] * Math.sin(t * Math.PI * 0.5) + x[n + i] * Math.cos(t * Math.PI * 0.5);
  }
  return out;
}

/** Wrap-around add so loop textures are seamless by construction. */
export function mixCirc(dst, src, at, gain = 1) {
  const L = dst.length;
  let j = ((at | 0) % L + L) % L;
  for (let i = 0; i < src.length; i++) { dst[j] += src[i] * gain; if (++j === L) j = 0; }
  return dst;
}

/**
 * Extended Karplus-Strong plucked string. o: { dur, t60 (fundamental), bright 0.5..0.95 (loop
 * filter), pick 0..0.5 (pluck position comb), soft 0..1 (excitation lowpass) }. Tuned with a
 * fractional-delay allpass, so pitch is accurate without resampling.
 */
export function pluck(sr, f, o, R) {
  const it = pluckSteps(sr, f, o, R);
  for (;;) { const s = it.next(); if (s.done) return s.value; }
}
/** pluck() as a generator that yields every 32k samples (for background renders). */
export function* pluckSteps(sr, f, o, R) {
  const S = o.bright ?? 0.5, t60 = o.t60 ?? 1.5;
  const P = sr / f, base = P - (1 - S);
  const N = Math.max(2, Math.floor(base - 0.1));
  const d = base - N, C = (1 - d) / (1 + d);
  const g = 10 ** (-3 / (t60 * f));
  const len = Math.max(1, Math.floor((o.dur ?? 1.5) * sr));
  const out = new Float32Array(len), line = new Float32Array(N);
  for (let i = 0; i < N; i++) line[i] = bi(R);
  const soft = o.soft ?? 0.5;
  if (soft > 0) {
    const a = Math.min(0.97, soft * 0.92);
    for (let pass = 0; pass < 2; pass++) { let y = 0; for (let i = 0; i < N; i++) { y = line[i] + a * (y - line[i]); line[i] = y; } }
  }
  const pk = Math.max(1, Math.round((o.pick ?? 0.15) * N));
  for (let i = N - 1; i >= pk; i--) line[i] -= line[i - pk];
  removeDC(line);
  let idx = 0, prev = 0, apx = 0, apy = 0;
  for (let c = 0; c < len; c += SLICE_N) {
    for (let n = c, end = Math.min(len, c + SLICE_N); n < end; n++) {
      const x = line[idx];
      out[n] = x;
      const lv = S * x + (1 - S) * prev;
      prev = x;
      const ap = C * lv + apx - C * apy;
      apx = lv; apy = ap;
      line[idx] = ap * g;
      if (++idx === N) idx = 0;
    }
    if (c + SLICE_N < len && over()) yield;
  }
  return out;
}
