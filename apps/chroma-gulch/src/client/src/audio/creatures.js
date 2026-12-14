// Creature voices, shared by the catalogue and the ambience: chameleon gibberish (formant
// synthesis, one timbre per role), bird squawks and songbird syllables, owls and coyotes.
import { env, path, noise } from './synth.js';
import { rand, semis, clamp } from './util.js';

/** Multiplicative tremolo/roughness: returns a gain node (feeding `to`) swinging between 1-depth and 1. */
export function am(v, to, t, stop, rate, depth) {
  const g = v.gain(1 - depth / 2, to), lfo = v.osc('sine', rate, t, stop, null);
  lfo.connect(v.gain(depth / 2, g.gain));
  return g;
}

/**
 * Harsh bird call: a buzzy source following a pitch path through a formant bank, with optional
 * roughness (AM), pitch jitter and breath noise. o: { t, d, path [[dt, f]], g, a, r, shape,
 * formants [[f, q, gain]], rough [rate, depth], jitter [rate, hz], noise, wave, to }
 */
export function squawk(v, o) {
  const ts = v.ts, t = v.at(o.t || 0), d = o.d * ts;
  const amp = v.gain(0, o.to || v.out);
  const end = env(amp.gain, t, (o.a ?? 0.008) * ts, d, o.g ?? 0.4, o.shape || 'hold', (o.r ?? 0.05) * ts);
  const head = o.rough ? am(v, amp, t, end, o.rough[0], o.rough[1]) : amp;
  const bank = (o.formants || [[1800, 3, 1], [3000, 5, 0.5]]).map(([f, q, g]) => v.filter('bandpass', f * v.pr, q, v.gain(g * 2.2, head)));
  const osc = v.osc(v.E.wave(o.wave || 'buzz'), o.path[0][1] * v.pr, t, end, null);
  path(osc.frequency, t, o.path.map((p) => [p[0] * ts, p[1] * v.pr]));
  for (const bp of bank) osc.connect(bp);
  if (o.jitter) {
    const j = v.osc('sine', o.jitter[0], t, end, null);
    j.connect(v.gain(o.jitter[1] * v.pr, osc.frequency));
  }
  if (o.noise) {
    const ng = v.gain(o.noise, null);
    v.src(v.E.noise('white'), t, end, ng, 1, true, rand(0, 2));
    for (const bp of bank) ng.connect(bp);
  }
  return end;
}

/** Pure songbird syllable: a sine following a fast pitch path. */
export function tweet(v, o) {
  const ts = v.ts, t = v.at(o.t || 0), d = o.d * ts;
  const g = v.gain(0, o.to || v.out);
  const end = env(g.gain, t, (o.a ?? 0.004) * ts, d, o.g ?? 0.2, o.shape || 'hold', (o.r ?? 0.015) * ts);
  const osc = v.osc('sine', o.path[0][1] * v.pr, t, end, g);
  path(osc.frequency, t, o.path.map((p) => [p[0] * ts, p[1] * v.pr]));
  if (o.h2) {
    const g2 = v.gain(o.h2, g), o2 = v.osc('sine', o.path[0][1] * 2 * v.pr, t, end, g2);
    path(o2.frequency, t, o.path.map((p) => [p[0] * ts, p[1] * 2 * v.pr]));
  }
  return end;
}

/** A trill: n syllables of the same shape in quick succession. */
export function trill(v, o) {
  let t = o.t || 0;
  for (let i = 0; i < o.n; i++) {
    const k = 1 + (o.drift || 0) * i, f0 = o.f0 * k, f1 = o.f1 * k;
    tweet(v, { t, d: o.d, g: (o.g ?? 0.15) * (1 - i * (o.fade || 0) / o.n), path: [[0, f0], [o.d, f1]], to: o.to });
    t += o.gap * rand(0.92, 1.08);
  }
  return t;
}

/** Owl hoot: soft sine with a breathy onset and a little pitch sag. */
export function hoot(v, t, f, d, g, to) {
  tweet(v, { t, d, g, a: 0.04, r: 0.08, path: [[0, f * 0.97], [0.05, f], [d, f * 0.94]], to });
  noise(v, { t, d: d * 0.6, g: g * 0.15, type: 'bandpass', f: f * 2, q: 2, a: 0.03, shape: 'swell', color: 'pink', to });
}

/** Coyote howl: a rising-falling formant voice with vibrato, plus a couple of yips. */
export function howl(v, t, to) {
  const base = rand(480, 620);
  squawk(v, { t, d: 1.6, g: 0.22, a: 0.25, r: 0.4, wave: 'soft', path: [[0, base], [0.5, base * 1.6], [1.1, base * 1.5], [1.6, base * 1.1]], formants: [[base * 2, 2, 1], [base * 4, 3, 0.4]], jitter: [5.5, base * 0.03], to });
  for (let k = 0; k < 3; k++) tweet(v, { t: t + 1.75 + k * rand(0.13, 0.18), d: 0.08, g: 0.12, path: [[0, base * 1.4], [0.04, base * 1.9], [0.08, base * 1.5]], to });
}

// ------------------------------------------------------------------- chameleon gibberish
const ROLES = {
  tongue: { f0: 330, fs: 1.22, speed: 0.78, wave: 'glottal', g: 0.9 }, // bright & quick
  tail: { f0: 118, fs: 0.84, speed: 1.2, wave: 'buzz', rough: [34, 0.45], g: 1.1 }, // low & gruff
  eyes: { f0: 215, fs: 1.04, speed: 0.9, wave: 'glottal', nasal: true, g: 0.9 }, // nasal & precise
  scales: { f0: 262, fs: 1.1, speed: 1.08, wave: 'soft', vib: 28, g: 1.25 }, // soft & melodic
};
const VOW = {
  a: [800, 1250, 2600], e: [480, 1900, 2600], i: [300, 2300, 3000], o: [480, 850, 2500], u: [340, 750, 2400],
  aw: [650, 1000, 2500], eh: [600, 1750, 2500], m: [260, 1300, 2500], y: [280, 2200, 3000],
};
const CONS = {
  h: ['bandpass', 1500, 0.7, 0.05, 0.25], s: ['highpass', 4500, 0.7, 0.07, 0.35], sh: ['bandpass', 2600, 1.2, 0.07, 0.35],
  th: ['bandpass', 5000, 1, 0.05, 0.2], t: ['highpass', 3000, 0.7, 0.012, 0.5], k: ['bandpass', 2200, 1.5, 0.015, 0.5],
  d: ['bandpass', 1500, 1, 0.01, 0.35], p: ['lowpass', 1200, 0.7, 0.012, 0.45],
};

/**
 * Speaks gibberish syllables in the voice of v.role. sylls: [{ c consonant, v vowel | [v0, v1],
 * p [semis0, semis1], d seconds, g }]. Returns the end time.
 */
export function speak(v, sylls, o = {}) {
  const R = ROLES[v.role] || ROLES[o.role] || ROLES.tongue, ts = v.ts;
  const sp = R.speed * ts, t0 = v.at(o.t || 0);
  let total = 0.04;
  for (const s of sylls) total += s.d * sp + (CONS[s.c] ? CONS[s.c][3] * ts : 0) + 0.03 * sp;
  const stop = t0 + total + 0.15;
  const amp = v.gain(0, o.to || v.out);
  let head = amp;
  if (R.rough) head = am(v, amp, t0, stop, R.rough[0], R.rough[1]);
  if (R.nasal) head = v.filter('peaking', 1050 * v.pr, 4, head, 8);
  const osc = v.osc(v.E.wave(R.wave), R.f0 * v.pr, t0, stop, null);
  if (R.vib) { const l = v.osc('sine', 5.6, t0, stop, null); l.connect(v.gain(R.vib, osc.detune)); }
  const fs = R.fs * v.pr, F = [0, 1, 2].map((i) => {
    const bp = v.filter('bandpass', VOW.a[i] * fs, [5, 9, 12][i], v.gain([1.6, 1.1, 0.6][i] * (R.nasal && i === 0 ? 0.6 : 1), head));
    osc.connect(bp);
    return bp;
  });
  const A = amp.gain, fr = osc.frequency, base = R.f0 * v.pr * semis(rand(-0.6, 0.6));
  A.setValueAtTime(0, t0);
  let t = t0 + 0.02;
  for (const s of sylls) {
    const c = CONS[s.c], g = (s.g ?? 1) * 0.32 * R.g * (o.g ?? 1);
    if (c) {
      const [type, f, q, cd, cg] = c, ct = (t - t0) / ts;
      noise(v, { t: ct + (o.t || 0), d: cd, g: g * cg, type, f, q, a: 0.003, shape: 'hold', r: 0.01, to: o.to || v.out });
      t += cd * ts;
    }
    const d = s.d * sp, v0 = Array.isArray(s.v) ? s.v[0] : s.v, v1 = Array.isArray(s.v) ? s.v[1] : s.v;
    const p0 = base * semis(s.p[0] + rand(-0.3, 0.3)), p1 = base * semis(s.p[1] + rand(-0.3, 0.3));
    fr.setTargetAtTime(p0, t, 0.012);
    fr.setTargetAtTime(p1, t + d * 0.3, d * 0.35);
    F.forEach((bp, i) => {
      bp.frequency.setTargetAtTime(VOW[v0][i] * fs, t, 0.012);
      if (v1 !== v0) bp.frequency.setTargetAtTime(VOW[v1][i] * fs, t + d * 0.35, d * 0.25);
    });
    const att = s.c === 'm' || v0 === 'm' ? 0.03 : 0.012;
    A.setTargetAtTime(g * (v0 === 'm' ? 0.55 : 1), t, att / 3);
    A.setTargetAtTime(0, t + Math.max(att, d - 0.04), 0.018);
    t += d + 0.03 * sp;
  }
  A.setTargetAtTime(0, t, 0.02);
  return clamp(t + 0.12, t0, stop);
}
