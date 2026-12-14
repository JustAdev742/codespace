// In-graph building blocks for sound recipes. Every helper takes a "bag" (a Voice, or a music
// Note) that owns the nodes it creates, so the whole sound is freed when its last source ends.
// Bag fields used: E (engine), t (start time), ts (time scale), pr (pitch scale), out (input
// node of the voice), at(dt) -> absolute time.
import { clamp } from './util.js';

const MIN = 1e-5;

/**
 * Amplitude envelope on an AudioParam. Starts and ends at exactly 0, so it never clicks.
 * shape: 'perc' (attack, exponential decay over d) | 'hold' (attack, hold to d, release r) |
 * 'swell' (rise for 55% of d, fall). Returns the time the envelope is silent.
 */
export function env(p, t, a, d, peak, shape = 'perc', r = 0.04) {
  peak = Math.max(MIN * 10, peak);
  a = Math.max(0.0015, a);
  p.setValueAtTime(0, t);
  if (shape === 'swell') {
    p.linearRampToValueAtTime(peak, t + Math.max(a, d * 0.55));
    p.linearRampToValueAtTime(0, t + Math.max(a + 0.005, d));
    return t + d + 0.01;
  }
  p.linearRampToValueAtTime(peak, t + a);
  let end;
  if (shape === 'hold') {
    const rel = Math.max(t + a, t + d - r);
    p.setValueAtTime(peak, rel);
    end = rel + Math.max(0.01, r);
  } else {
    end = t + a + Math.max(0.005, d);
  }
  p.exponentialRampToValueAtTime(Math.max(MIN, peak * 1e-3), end);
  p.linearRampToValueAtTime(0, end + 0.008);
  return end + 0.012;
}

/** Exponential glide f0 -> f1 (both > 0) over d starting at t. */
export function glide(p, t, f0, f1, d) {
  p.setValueAtTime(Math.max(1, f0), t);
  p.exponentialRampToValueAtTime(Math.max(1, f1), t + Math.max(0.002, d));
}

/** Piecewise exponential path: pts = [[dt, value], ...] relative to t (values > 0). */
export function path(p, t, pts) {
  p.setValueAtTime(Math.max(1e-3, pts[0][1]), t + pts[0][0]);
  for (let i = 1; i < pts.length; i++) p.exponentialRampToValueAtTime(Math.max(1e-3, pts[i][1]), t + Math.max(pts[i][0], pts[i - 1][0] + 0.001));
}

/**
 * Oscillator with pitch and amplitude envelopes.
 * o: { t, f, f1 (glide target), gd (glide time), path [[dt, f]], type | wave, d, a, r, g (peak),
 *      shape, to, detune (cents), vib: [rateHz, depthCents, delay] }
 */
export function tone(b, o) {
  const t = b.at(o.t || 0), ts = b.ts, d = (o.d ?? 0.2) * ts, a = (o.a ?? 0.003) * ts, r = (o.r ?? 0.04) * ts;
  const g = b.gain(0, o.to || b.out);
  const end = env(g.gain, t, a, d, o.g ?? 0.4, o.shape, r);
  const osc = b.osc(o.wave ? b.E.wave(o.wave) : o.type || 'sine', o.f * b.pr, t, end + 0.01, g);
  if (o.f1) glide(osc.frequency, t + (o.gt || 0) * ts, o.f * b.pr, o.f1 * b.pr, (o.gd ?? (o.a ?? 0.003) + (o.d ?? 0.2)) * ts);
  if (o.path) path(osc.frequency, t, o.path.map((q) => [q[0] * ts, q[1] * b.pr]));
  if (o.detune) osc.detune.value = o.detune;
  if (o.vib) {
    const lfo = b.osc('sine', o.vib[0], t, end + 0.01, null), lg = b.gain(0, osc.detune);
    lfo.connect(lg);
    lg.gain.setValueAtTime(0, t);
    lg.gain.linearRampToValueAtTime(o.vib[1], t + (o.vib[2] ?? 0.05) * ts + 0.01);
  }
  return { osc, g, end };
}

/**
 * Filtered noise burst. o: { t, d, a, r, g, shape, color ('white'|'pink'|'brown'), type, f, f1,
 * fd (sweep time), fpath [[dt, f]], q, type2, f2, q2, to }
 */
export function noise(b, o) {
  const t = b.at(o.t || 0), ts = b.ts, d = (o.d ?? 0.15) * ts, a = (o.a ?? 0.002) * ts, r = (o.r ?? 0.04) * ts;
  const g = b.gain(0, o.to || b.out);
  let head = g;
  if (o.type2) head = b.filter(o.type2, o.f2 * b.pr, o.q2 ?? 0.7, head);
  if (o.type) {
    const f = b.filter(o.type, o.f * b.pr, o.q ?? 1, head);
    if (o.f1) glide(f.frequency, t, o.f * b.pr, o.f1 * b.pr, (o.fd ?? o.d ?? 0.15) * ts);
    if (o.fpath) path(f.frequency, t, o.fpath.map((q) => [q[0] * ts, q[1] * b.pr]));
    head = f;
  }
  const end = env(g.gain, t, a, d, o.g ?? 0.3, o.shape, r);
  const buf = b.E.noise(o.color || 'white');
  b.src(buf, t, end + 0.01, head, o.rate ?? 1, true, Math.random() * (buf.duration - 0.2));
  return { g, end };
}

/**
 * Plays a cached asset variant. o: { t, g, rate, arg, to, type, f, q, d (cut off after d s), loop,
 * lazy (never render on the spot: if no variant is cached yet, queue one and play nothing - for
 * the repeating events of loops, where skipping the first hit or two is inaudible) }
 */
export function sample(b, def, o = {}) {
  const buf = o.lazy && !b.E.offline ? b.E.assets.peek(def, o.arg, true) : b.E.assets.get(def, o.arg);
  if (!buf) return null;
  const t = b.at(o.t || 0), rate = clamp((o.rate ?? 1) * b.pr, 0.05, 16), lvl = o.g ?? 1;
  const g = b.gain(lvl, o.to || b.out);
  const head = o.type ? b.filter(o.type, o.f, o.q ?? 0.7, g) : g;
  let end = o.loop ? t + (o.d ?? 1) * b.ts : t + buf.duration / rate;
  if (o.d && t + o.d * b.ts < end) end = t + o.d * b.ts;
  if (o.d) {
    g.gain.setValueAtTime(lvl, Math.max(t, end - 0.04));
    g.gain.linearRampToValueAtTime(0, end);
  }
  const s = b.src(buf, t, end + 0.01, head, rate, !!o.loop, o.loop ? Math.random() * buf.duration : 0);
  return { g, end, s };
}

/** A soft bell / glass tone: a sine with an inharmonic upper partial, both decaying. */
export function chime(b, o) {
  const f = o.f, d = o.d ?? 0.6, g = o.g ?? 0.2;
  tone(b, { t: o.t, f, d, g, a: o.a ?? 0.002, to: o.to, detune: o.detune });
  tone(b, { t: o.t, f: f * (o.ratio ?? 2.76), d: d * 0.4, g: g * (o.bright ?? 0.35), a: 0.001, to: o.to, detune: o.detune });
}

/** Wet "thwup": a sine thump with a fast downward glide (impacts, splats, kicks). */
export function thump(b, o) {
  return tone(b, { t: o.t, f: o.f ?? 160, f1: o.f1 ?? 55, gd: o.gd ?? 0.08, d: o.d ?? 0.14, g: o.g ?? 0.5, a: o.a ?? 0.002, to: o.to });
}

/** Whoosh: band-passed noise sweeping f -> f1 under a swell envelope. */
export function whoosh(b, o) {
  return noise(b, { t: o.t, d: o.d ?? 0.3, color: o.color || 'pink', type: 'bandpass', f: o.f ?? 400, f1: o.f1 ?? 1600, q: o.q ?? 1.2, g: o.g ?? 0.3, shape: 'swell', to: o.to });
}
