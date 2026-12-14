// Music instruments, shared by the score and the stings. Each takes a "lane": either a Bag (a
// sting's Voice - every note lives in it) or a score channel { E, dest, peek } (each note gets
// its own small Bag that frees itself when the note ends). Lanes with peek never render on
// the spot: an uncached note is skipped and queued, so the sequencer can never cause a hitch.
import { Bag } from './engine.js';
import { KSNOTE, PIANO, KICK, BRUSH, SWISH, SHAKER, CLAP, BLOCK, HEART, TOM, TAMB, RATTLE } from './renders.js';
import { env } from './synth.js';
import { mtof, cents, rand, clamp } from './util.js';

function open(L, t) {
  if (L instanceof Bag) return L;
  const b = new Bag(L.E, 'note');
  b.t = t;
  b.pr = L.E.musicPitch;
  b.out = L.dest;
  return b;
}
function fetch(L, def, arg) {
  if (L.peek) {
    const b = L.E.assets.peek(def, arg);
    if (!b) L.E.jobBoost = true;
    return b;
  }
  return L.E.assets.get(def, arg);
}

/**
 * A pitched note's buffer and the semitones it must be shifted by. Score lanes never render: an
 * uncached note borrows the nearest cached neighbour (resampled; over a few semitones the change
 * in timbre is slight) and queues its own. Sting voices render on first use while it fits this
 * frame, then borrow too; with nothing to borrow the voice is replayed once the note exists.
 */
function note(L, def, argOf, m) {
  const A = L.E.assets, arg = argOf(m);
  if (A.has(def, arg) || (!L.peek && A.canRenderNow(def))) { const b = A.get(def, arg); if (b) return [b, 0]; }
  A.prewarm(def, arg, !L.peek);
  L.E.jobBoost = true;
  for (let d = 1; d <= 7; d++) {
    for (const s of [d, -d]) { const b = A.cached(def, argOf(m + s)); if (b) return [b, s]; }
  }
  // nothing to borrow (the first moments after unlock): a voice being built records the miss and
  // is replayed when the note exists; anything else drops the note rather than hitch a frame
  if (!L.peek && A.missed) A.miss(def, arg);
  return null;
}
const ksArg = (inst) => (k) => `${inst}:${k}`;
const pianoArg = (k) => k;

/** Plucked string note (guitar | banjo | bass | twang). len (s) > 0 damps the string early. */
export function pluck(L, t, inst, midi, vel = 0.8, len = 0, o = {}) {
  const m = Math.round(midi), got = note(L, KSNOTE, ksArg(inst), m);
  if (!got) return null;
  const [buf, shift] = got;
  const b = open(L, t), rate = clamp(b.pr * cents((midi - m - shift) * 100 + rand(-3, 3)), 0.25, 4);
  const g = b.gain(0, b.out), full = buf.duration / rate;
  g.gain.setValueAtTime(0, t);
  g.gain.linearRampToValueAtTime(vel, t + 0.002);
  let stop = t + full;
  if (len > 0 && len < full - 0.05) {
    const rel = clamp(len * 0.35, 0.03, 0.15);
    g.gain.setValueAtTime(vel, t + len);
    g.gain.exponentialRampToValueAtTime(vel * 1e-3, t + len + rel);
    stop = t + len + rel + 0.005;
  }
  const s = b.src(buf, t, stop, g, rate);
  if (o.bend) { s.detune.setValueAtTime(o.bend, t); s.detune.linearRampToValueAtTime(0, t + (o.bendT ?? 0.07)); }
  return s;
}

/** A strum: the chord's strings a few ms apart; dir 1 = down (low to high), -1 = up (softer). */
export function strum(L, t, inst, midis, vel = 0.7, dir = 1, len = 0, spread = 0.011) {
  const n = midis.length;
  for (let i = 0; i < n; i++) {
    const m = dir > 0 ? midis[i] : midis[n - 1 - i];
    pluck(L, t + i * spread * rand(0.75, 1.25), inst, m, vel * (1 - i * 0.04) * (dir > 0 ? 1 : 0.72), len);
  }
}

/** Honky-tonk piano note. */
export function piano(L, t, midi, vel = 0.6, len = 0) {
  const m = Math.round(midi), got = note(L, PIANO, pianoArg, m);
  if (!got) return;
  const [buf, shift] = got;
  const b = open(L, t), rate = b.pr * cents(-shift * 100), g = b.gain(0, b.out), full = buf.duration / rate;
  g.gain.setValueAtTime(0, t);
  g.gain.linearRampToValueAtTime(vel, t + 0.002);
  let stop = t + full;
  if (len > 0 && len < full - 0.05) {
    g.gain.setValueAtTime(vel, t + len);
    g.gain.exponentialRampToValueAtTime(vel * 1e-3, t + len + 0.12);
    stop = t + len + 0.13;
  }
  b.src(buf, t, stop, g, rate);
}

const DRUMS = {
  kick: [KICK], brush: [BRUSH], swish: [SWISH], shaker: [SHAKER], clap: [CLAP], blockHi: [BLOCK, 'hi'],
  blockLo: [BLOCK, 'lo'], heart: [HEART], tom: [TOM], tamb: [TAMB], rattle: [RATTLE],
};
export const DRUM_KINDS = Object.keys(DRUMS);
export const DRUM_ASSETS = Object.values(DRUMS);

/** A percussion hit with slight random pitch/level so repeats never machine-gun. */
export function perc(L, t, kind, vel = 0.7, rate = 1) {
  const d = DRUMS[kind];
  if (!d) return;
  const buf = fetch(L, d[0], d[1]);
  if (!buf) return;
  const b = open(L, t), r = b.pr * rate * rand(0.985, 1.015), g = b.gain(vel * rand(0.92, 1.05), b.out);
  b.src(buf, t, t + buf.duration / r + 0.01, g, r);
}

/** Jaw harp "boi-oi-oing": a buzzy pulse whose mouth resonance sweeps between harmonics. */
export function jaw(L, t, midi, vel = 0.5, dur = 0.6, wobbles = 3) {
  const b = open(L, t), f = mtof(midi) * b.pr, g = b.gain(0, b.out);
  const bp = b.filter('bandpass', f * 4, 12, g), body = b.filter('lowpass', f * 2.5, 0.7, b.gain(0.3, g));
  const end = env(g.gain, t, 0.003, dur, vel, 'perc');
  const osc = b.osc(b.E.wave('jaw'), f, t, end, bp);
  osc.connect(body);
  const fp = bp.frequency, seg = dur / (wobbles + 0.6);
  fp.setValueAtTime(f * 3, t);
  for (let k = 0; k < wobbles; k++) {
    const tk = t + 0.02 + k * seg;
    fp.exponentialRampToValueAtTime(f * (11 - k * 1.5), tk + seg * 0.45);
    fp.exponentialRampToValueAtTime(f * (3.5 + k * 0.4), tk + seg);
  }
  osc.frequency.setValueAtTime(f * 1.02, t);
  osc.frequency.exponentialRampToValueAtTime(f, t + 0.05);
}

/** Soft string pad: detuned saw pairs through a gentle lowpass, slow attack, optional tremolo. */
export function pad(L, t, midis, dur, vel = 0.3, o = {}) {
  const b = open(L, t), a = o.a ?? Math.min(0.8, dur * 0.35), r = o.r ?? Math.min(1.2, dur * 0.5);
  const stop = t + dur + r + 0.05, g = b.gain(0, b.out);
  let head = g;
  if (o.trem) {
    const tr = b.gain(1 - o.trem * 0.5, g), lfo = b.osc('sine', o.tremHz ?? 7, t, stop, null);
    lfo.connect(b.gain(o.trem * 0.5, tr.gain));
    head = tr;
  }
  const lp = b.filter('lowpass', o.lp ?? 1400, 0.6, head), per = vel / Math.sqrt(midis.length * 2);
  for (const m of midis) {
    for (const dc of [-7, 6]) {
      const osc = b.osc(o.wave ? b.E.wave(o.wave) : 'sawtooth', mtof(m) * b.pr, t, stop, lp);
      osc.detune.value = dc + rand(-2, 2);
    }
  }
  const A = g.gain;
  A.setValueAtTime(0, t);
  A.linearRampToValueAtTime(per, t + a);
  A.setValueAtTime(per, t + Math.max(a, dur));
  A.linearRampToValueAtTime(0, t + Math.max(a, dur) + r);
}

/** Music-box / celesta bell. */
export function bell(L, t, midi, vel = 0.3, dur = 1.2) {
  const b = open(L, t), f = mtof(midi) * b.pr;
  for (const [ratio, gain, d] of [[1, 1, dur], [3.98, 0.25, dur * 0.35], [2.76, 0.12, dur * 0.25]]) {
    const g = b.gain(0, b.out), end = env(g.gain, t, 0.002, d, vel * gain, 'perc');
    b.osc('sine', f * ratio, t, end, g);
  }
}

/**
 * A legato monophonic voice that persists across a phrase: 'whistle' (sine + breath + delayed
 * vibrato) or 'harp' (harmonica reed with tremolo, bends and breath). Notes glide when slurred.
 * Sleeps (stops its oscillators) after a pause and wakes on the next note.
 */
export class Mono {
  constructor(E, dest, kind, bag = null, stopAt = 0) {
    this.E = E;
    this.dest = dest;
    this.kind = kind;
    this.bag = bag;
    this.ownBag = !bag;
    this.stopAt = stopAt; // a sting's voice knows when its phrase ends
    this.awake = false;
    this.until = 0;
    this.srcs = [];
  }
  _wake(t) {
    const E = this.E, b = this.ownBag ? new Bag(E, 'note') : this.bag, far = this.stopAt > t ? this.stopAt : t + 600;
    this.b = b;
    this.amp = b.gain(0, this.dest);
    const run = (n) => { this.srcs.push(n); return n; };
    if (this.kind === 'whistle') {
      this.osc = run(b.osc(E.wave('whistle'), 880, t, far, this.amp));
      this.vib = b.gain(0, this.osc.detune);
      run(b.osc('sine', rand(5, 5.8), t, far, this.vib));
      this.bp = b.filter('bandpass', 880, 9, b.gain(0.07, this.amp));
      run(b.src(E.noise('white'), t, far, this.bp, 1, true, rand(0, 2)));
    } else {
      const trem = b.gain(0.85, this.amp);
      this.vib = b.gain(0, trem.gain);
      run(b.osc('sine', rand(5.4, 6), t, far, this.vib));
      const lp = b.filter('lowpass', 2600, 0.8, trem), pk = b.filter('peaking', 1150, 1.2, lp, 5);
      this.osc = run(b.osc(E.wave('reed'), 300, t, far, pk));
      this.bp = b.filter('bandpass', 1500, 2, b.gain(0.05, lp));
      run(b.src(E.noise('white'), t, far, this.bp, 1, true, rand(0, 2)));
    }
    this.awake = true;
    this.until = t;
  }
  /** o: { slur (glide from the previous note), hold (slurs into the next: no release), scoop (cents), vib } */
  note(t, midi, dur, vel = 0.7, o = {}) {
    if (this.awake && t > this.until + 1.2) this.sleep(this.until + 0.3);
    if (!this.awake) this._wake(t - 0.02);
    const pr = this.ownBag ? this.E.musicPitch : this.bag.pr, f = mtof(midi) * pr, fr = this.osc.frequency;
    const legato = o.slur && t - this.until < 0.06, A = this.amp.gain, harp = this.kind === 'harp';
    const level = vel * (harp ? 0.9 : 1);
    if (legato) {
      fr.setTargetAtTime(f, t, 0.016);
      A.setTargetAtTime(level, t, 0.02);
    } else {
      fr.setTargetAtTime(f * cents(o.scoop ?? (harp ? -55 : -35)), Math.max(0, t - 0.012), 0.004);
      fr.setTargetAtTime(f, t + 0.006, harp ? 0.045 : 0.028);
      A.setTargetAtTime(level, t, harp ? 0.018 : 0.012);
    }
    if (this.bp) this.bp.frequency.setTargetAtTime(harp ? f * 3 : f, t, 0.02);
    const V = this.vib.gain, depth = o.vib ?? (harp ? 0.22 : 18);
    V.setTargetAtTime(0, t, 0.02);
    if (dur > 0.3) V.setTargetAtTime(depth, t + Math.min(0.25, dur * 0.4), 0.12);
    if (!o.hold) A.setTargetAtTime(0, t + Math.max(0.03, dur - 0.02), harp ? 0.04 : 0.03);
    this.until = t + dur;
  }
  sleep(t) {
    if (!this.awake) return;
    this.awake = false;
    t = Math.max(t, this.E.now());
    this.amp.gain.setTargetAtTime(0, t, 0.03);
    for (const s of this.srcs) { try { s.stop(t + 0.25); } catch { /* ended */ } }
    this.srcs = [];
  }
}
