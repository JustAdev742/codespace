// The one-shot catalogue. Each entry is a recipe the engine plays as a Voice:
//   fn(v, amount, E) builds the sound into v.out; v.at(dt) turns "seconds after the start" into
//   context time and v.pr carries the pitch (opts.pitch, slow-mo, natural spread).
//   bus: 'sfx' (world: spatial, slowed by slow-mo) | 'ui' | 'sting' (2D, never slowed)
//   prio 0 (footsteps) .. 3 (must be heard), cap (same-name voices), ref / max / cull (distance
//   model, metres), rev (reverb send), duck [amount, seconds] (dips music + ambience), vary
//   (random pitch spread in semitones), warm (assets to pre-render in the background).
// Every sound layers several elements and randomises timing, pitch and filtering per play.
import { tone, noise, sample, chime, thump, whoosh } from './synth.js';
import { squawk, tweet, trill, speak, am } from './creatures.js';
import { pluck, strum, piano, perc, jaw, pad, bell, Mono, DRUM_ASSETS } from './instruments.js';
import { THEME, degree } from './music.js';
import {
  CRACK, GOO, SPLAT, CLINK, CREAK, KNOCK, TICK, THUD, CRUNCH, CLANG, PAPER, SHUTTER, SPLASH, POP,
  STROKE, FLUTTER, SIZZLE, STEP, BLOCK, TAMB, BELL, PUTTER, RADIAL, GRAVEL, KSNOTE, PIANO, HOOF,
} from './renders.js';
import { rand, mtof, cents } from './util.js';

const ui = (fn, o) => ({ bus: 'ui', prio: 3, cap: 3, rev: 0.06, vary: 0.08, fn, ...o });
const fx = (fn, o) => ({ bus: 'sfx', prio: 1, cap: 4, rev: 0.12, vary: 0.3, fn, ...o });
const st = (fn, o) => ({ bus: 'sting', prio: 3, cap: 2, rev: 0.22, vary: 0, duck: [0.55, 2], fn, ...o });

// ----------------------------------------------------------------------------- helpers
const T = (v, dt) => v.at(dt);
const randInt = (lo, hi) => lo + ((Math.random() * (hi - lo + 1)) | 0);

/** A legato whistle / harmonica owned by the voice; its oscillators stop dtEnd after the start. */
const lead = (v, kind, dtEnd) => new Mono(v.E, v.out, kind, v, v.t + dtEnd * Math.max(1, v.ts));

/** A gain stage that follows a linear path [[dt, value], ...] (for fades a sample cannot do). */
function fader(v, pts, to = v.out) {
  const g = v.gain(pts[0][1], to);
  g.gain.setValueAtTime(pts[0][1], v.at(pts[0][0]));
  for (let i = 1; i < pts.length; i++) g.gain.linearRampToValueAtTime(pts[i][1], v.at(pts[i][0]));
  return g;
}
/** Playback-rate path for a sample's source: [[dt, rate], ...] (times the voice pitch). */
function ratepath(src, v, pts) {
  src.playbackRate.setValueAtTime(pts[0][1] * v.pr, v.at(pts[0][0]));
  for (let i = 1; i < pts.length; i++) src.playbackRate.linearRampToValueAtTime(pts[i][1] * v.pr, v.at(pts[i][0]));
}

/** Seat / suspension spring: a wobbling triangle "sproing". */
const spring = (v, t, g, f = 320) => tone(v, { t, f, f1: f * 0.9, d: 0.35, g, type: 'triangle', vib: [rand(15, 19), 90, 0] });

/** Straw rustle: dry crackling grains over a soft hiss. */
function straw(v, t, d, g) {
  for (let k = 0; k < 6; k++) noise(v, { t: t + rand(0, d), d: rand(0.02, 0.05), g: g * rand(0.5, 1), type: 'bandpass', f: rand(2500, 6000), q: 1.2 });
  noise(v, { t, d, g: g * 0.5, type: 'highpass', f: 3000, shape: 'swell', color: 'pink' });
}
/** Spur jingle (a rowel spinning): the western "ching". */
function spur(v, t, g) {
  sample(v, TAMB, { t, g, rate: rand(1.3, 1.5) });
  sample(v, TAMB, { t: t + rand(0.06, 0.09), g: g * 0.6, rate: rand(1.5, 1.7) });
}
/** A puff of loose feathers. */
function feathers(v, t, g) {
  noise(v, { t, d: 0.3, g: g * 0.6, color: 'pink', type: 'lowpass', f: 2500, shape: 'swell' });
  sample(v, FLUTTER, { t, g, rate: rand(1.3, 1.7) });
}
/**
 * The heartbreak: two soft whistled notes falling (a little "aww"), the second sagging flat.
 * hi / lo are MIDI notes in the score's key (D).
 */
function sadTag(v, t, g, hi = 81, lo = 77) {
  const f0 = mtof(hi), f1 = mtof(lo);
  tone(v, { t, f: f0, path: [[0, f0 * cents(-45)], [0.035, f0]], d: 0.15, a: 0.02, g, wave: 'whistle', shape: 'hold', r: 0.05 });
  tone(v, { t: t + 0.18, f: f1, f1: f1 * cents(-35), gt: 0.12, gd: 0.4, d: 0.5, a: 0.03, g: g * 0.95, wave: 'whistle', shape: 'hold', r: 0.22, vib: [5.2, 14, 0.15] });
}
/** Rooster crow "cock-a-doodle-doo"; k scales the pitch (0.6 = Don Gallo). */
function crow(v, k = 1, g = 0.32, t0 = 0) {
  const f = rand(560, 620) * k, fk = Math.sqrt(k);
  const syl = [[0, 0.1, 1, 1.15], [0.13, 0.09, 1.25, 1.3], [0.27, 0.12, 1.15, 1.35], [0.43, 0.1, 1.3, 1.25], [0.58, 0.75, 1.45, 1.05]];
  for (const [t, d, a, b] of syl) {
    const long = d > 0.3;
    squawk(v, {
      t: t0 + t, d, g, a: 0.012, r: long ? 0.25 : 0.02, path: [[0, f * a], [d * 0.4, f * b * 1.05], [d, f * b]],
      formants: [[1100 * fk, 3, 1], [2300 * fk, 4, 0.6], [3400 * fk, 5, 0.25]], noise: 0.15, rough: [60 * k, 0.25],
      jitter: long ? [7, f * 0.04] : null,
    });
  }
}
/** A bird's harsh call (shared by the gang sounds). */
function caw(v, t, f, d, g, o = {}) {
  squawk(v, { t, d, g, path: [[0, f], [d * 0.2, f * 1.3], [d, f * 0.95]], formants: [[f * 1.7, 3, 1], [f * 2.8, 4, 0.5]], noise: 0.4, rough: [rand(40, 70), 0.4], ...o });
}

/** Leitmotif steps [from, to) on an instrument from absolute t0 at sd seconds per 16th. */
function motif(v, t0, sd, inst, tonic, mode, from, to, vel, o = {}) {
  const evs = THEME.filter((e) => e[0] >= from && e[0] < to);
  let end = t0;
  for (const [s, , len] of evs) end = Math.max(end, t0 + (s - from + (o.last && s + len >= to ? o.last : len)) * sd);
  const m = inst === 'whistle' || inst === 'harp' ? lead(v, inst, end - v.t + 0.5) : null;
  let prevSlur = false;
  for (const [s, d, len, slur] of evs) {
    const t = t0 + (s - from) * sd, midi = tonic + degree(mode, d + (o.harm || 0));
    const L = (o.last && s + len >= to ? o.last : len) * sd;
    if (m) m.note(t, midi, slur ? L : L - Math.min(0.05, L * 0.2), vel, { slur: prevSlur, hold: !!slur, vib: o.vib });
    else pluck(v, t, inst, midi, vel, L);
    prevSlur = !!slur;
  }
  return end;
}

// ------------------------------------------------------------------------------ footsteps
// amount sets loudness *and* timbre (a sneak is soft-soled and dull); when the caller only
// passes gain, the gain doubles as the softness cue.
function step(surf) {
  return fx((v) => {
    const o = v.opts, soft = o.amount != null ? v.amount : Math.min(1, o.gain ?? 1);
    const g = o.amount != null ? 0.2 + 0.8 * v.amount : 1;
    const dull = soft < 0.6 ? { type: 'lowpass', f: 1500 + 9000 * soft, q: 0.6 } : {};
    sample(v, STEP, { arg: surf, g, t: rand(0, 0.012), rate: rand(0.94, 1.06), ...dull });
    if (surf === 'water' && soft > 0.5) noise(v, { t: 0.04, d: 0.18, g: 0.06, color: 'pink', type: 'bandpass', f: 900, q: 0.8, shape: 'swell' });
  }, { prio: 0, cap: 4, ref: 5, cull: 60, rev: 0.05, vary: 0, warm: [[STEP, surf]] });
}

// ------------------------------------------------------------------------------- emotes
// Gibberish lines (formant speech); creatures.speak gives each role its own voice.
const LAUGH_VOWEL = { tongue: 'i', tail: 'o', eyes: 'eh', scales: 'a' };
const LINES = {
  howdy: () => [{ c: 'h', v: ['a', 'u'], p: [0, 2], d: 0.15 }, { c: 'd', v: 'i', p: [5, 2], d: 0.22 }],
  point: () => [{ c: 'h', v: 'e', p: [4, 6], d: 0.12 }, { c: 'th', v: ['eh', 'a'], p: [7, 3], d: 0.2 }],
  laugh: (role) => Array.from({ length: randInt(4, 5) }, (_, k) => ({ c: 'h', v: LAUGH_VOWEL[role] || 'a', p: [7 - k * 1.2, 6 - k * 1.2], d: 0.085 })),
  shrug: () => [{ v: 'm', p: [0, -2], d: 0.18 }, { c: 'h', v: 'eh', p: [-2, 5], d: 0.24 }],
  cheer: () => [{ v: ['y', 'i'], p: [5, 9], d: 0.2 }, { c: 'h', v: ['a', 'aw'], p: [10, 3], d: 0.34 }],
  accuse: () => [{ c: 'h', v: 'eh', p: [2, 3], d: 0.09, g: 0.8 }, { v: ['y', 'u'], p: [8, 3], d: 0.32, g: 1.3 }],
  sorry: () => [{ c: 's', v: 'aw', p: [3, 1], d: 0.17 }, { v: ['eh', 'i'], p: [0, -3], d: 0.26 }],
  thanks: () => [{ c: 'th', v: 'a', p: [2, 4], d: 0.15 }, { c: 'k', v: ['y', 'a'], p: [3, 0], d: 0.18 }],
};
const emote = (k) => fx((v) => { speak(v, LINES[k](v.role)); }, { prio: 2, cap: 2, ref: 9, rev: 0.1, vary: 0 });

// ------------------------------------------------------------------------------ catalogue
export const SFX = {
  // ---------------------------------------------------------------------------------- UI
  'ui.hover': ui((v) => {
    noise(v, { d: 0.025, g: 0.14, type: 'bandpass', f: 3800, q: 2.5 });
    tone(v, { f: 1850, d: 0.04, g: 0.07, type: 'triangle' });
  }, { cap: 2, rev: 0.02 }),
  'ui.click': ui((v) => {
    sample(v, BLOCK, { arg: 'hi', g: 0.32, rate: 1.25 });
    tone(v, { f: 1500, f1: 1100, d: 0.03, g: 0.08 });
  }),
  'ui.back': ui((v) => {
    sample(v, BLOCK, { arg: 'lo', g: 0.3, rate: 1.1 });
    sample(v, BLOCK, { arg: 'lo', t: 0.06, g: 0.2, rate: 0.95 });
  }),
  'ui.ready': ui((v) => {
    pluck(v, T(v, 0), 'banjo', 69, 0.45, 0.25);
    pluck(v, T(v, 0.08), 'banjo', 74, 0.5, 0.5);
    bell(v, T(v, 0.08), 86, 0.12, 0.6);
  }),
  'ui.error': ui((v) => {
    const lp = v.filter('lowpass', 900, 0.7, v.out);
    for (const [t, f] of [[0, 196], [0.13, 165]]) tone(v, { t, f, d: 0.12, g: 0.22, wave: 'horn', a: 0.004, shape: 'hold', r: 0.04, to: lp });
    sample(v, KNOCK, { g: 0.25, rate: 0.8 });
  }),
  'ui.join': ui((v) => {
    spur(v, 0, 0.25);
    pluck(v, T(v, 0.02), 'guitar', 62, 0.4, 0.3);
    pluck(v, T(v, 0.12), 'guitar', 69, 0.45, 0.6);
  }),
  'ui.leave': ui((v) => {
    spur(v, 0, 0.16);
    pluck(v, T(v, 0.02), 'guitar', 69, 0.38, 0.3);
    pluck(v, T(v, 0.14), 'guitar', 62, 0.38, 0.6);
  }),
  'ui.tick': ui((v) => { sample(v, TICK, { g: 0.32, rate: rand(0.95, 1.05) }); }, { cap: 4, prio: 2 }),
  'ui.countdown': ui((v) => {
    sample(v, BLOCK, { arg: 'hi', g: 0.3 });
    bell(v, T(v, 0), 81, 0.2, 0.5);
  }, { vary: 0 }),
  'ui.phase': ui((v) => {
    whoosh(v, { d: 0.45, f: 300, f1: 2400, g: 0.2 });
    perc(v, T(v, 0.35), 'tom', 0.5);
    strum(v, T(v, 0.36), 'guitar', [50, 57, 62, 66], 0.4, 1, 1.2);
    bell(v, T(v, 0.38), 86, 0.12, 1);
  }, { rev: 0.2, vary: 0 }),
  'ui.objective': ui((v) => {
    pluck(v, T(v, 0), 'banjo', 74, 0.4, 0.15);
    pluck(v, T(v, 0.1), 'banjo', 81, 0.45, 0.5);
    perc(v, T(v, 0.1), 'shaker', 0.3);
  }, { vary: 0 }),
  'ui.prompt': ui((v) => {
    tone(v, { f: 500, f1: 900, d: 0.06, g: 0.15 });
    chime(v, { t: 0.03, f: 1760, d: 0.25, g: 0.06 });
  }, { cap: 2 }),
  'ui.chat': ui((v) => {
    chime(v, { f: rand(2300, 2500), d: 0.3, g: 0.09, ratio: 2.4 });
    sample(v, PAPER, { g: 0.12, rate: 1.2 });
  }, { cap: 2 }),
  'ui.card': ui((v) => {
    sample(v, PAPER, { g: 0.35, rate: rand(0.95, 1.1) });
    sample(v, TICK, { t: 0.07, g: 0.08, rate: 0.7 });
  }),
  'ui.vote': ui((v) => {
    sample(v, KNOCK, { g: 0.4, rate: 1.2 });
    thump(v, { f: 160, f1: 90, d: 0.07, g: 0.2 });
    sample(v, PAPER, { t: 0.02, g: 0.12 });
  }),
  'ui.reveal': ui((v) => {
    whoosh(v, { d: 0.6, f: 200, f1: 3000, g: 0.22 });
    perc(v, T(v, 0.55), 'tom', 0.6);
    perc(v, T(v, 0.55), 'clap', 0.35);
    bell(v, T(v, 0.56), 86, 0.18, 1.2);
    bell(v, T(v, 0.56), 93, 0.12, 1);
  }, { rev: 0.25, vary: 0 }),
  'ui.super_ready': ui((v) => {
    [86, 90, 93, 98].forEach((m, i) => bell(v, T(v, i * 0.06), m, 0.13, 0.8));
    spur(v, 0.2, 0.2);
    noise(v, { d: 0.5, g: 0.05, type: 'highpass', f: 7000, shape: 'swell' });
  }, { rev: 0.25, vary: 0 }),
  'ui.photo': ui((v) => {
    sample(v, SHUTTER, { g: 0.5 });
    tone(v, { t: 0.02, f: 2500, f1: 7000, d: 0.35, g: 0.03 });
  }),

  // ---------------------------------------------------------------------------- movement
  ...Object.fromEntries(['sand', 'grass', 'rock', 'road', 'mud', 'salt', 'forest', 'plank', 'water'].map((s) => [`step.${s}`, step(s)])),
  'jump': fx((v) => {
    whoosh(v, { d: 0.18, f: 500, f1: 1800, g: 0.18 });
    thump(v, { f: 140, f1: 90, d: 0.06, g: 0.22 });
    tone(v, { t: 0.02, f: 300, f1: 700, gd: 0.12, d: 0.12, g: 0.05, type: 'triangle' });
    if (v.role) speak(v, [{ c: 'h', v: 'u', p: [2, 5], d: 0.07, g: 0.6 }]);
  }, { cap: 3 }),
  'land': fx((v, a) => {
    sample(v, THUD, { g: 0.35 + 0.6 * a, rate: rand(0.9, 1.1) * (1.15 - 0.3 * a) });
    noise(v, { t: 0.01, d: 0.15 + 0.3 * a, g: 0.08 + 0.2 * a, color: 'pink', type: 'lowpass', f: 1200 + 1500 * a });
    if (a > 0.6) sample(v, GRAVEL, { t: 0.005, g: 0.3 * a, d: 0.2, loop: true, type: 'bandpass', f: 2500, q: 0.8 });
  }),
  'swim': fx((v) => {
    noise(v, { d: 0.35, g: 0.22, color: 'pink', type: 'bandpass', f: 900, f1: 1600, q: 0.8, shape: 'swell' });
    for (let k = 0; k < 4; k++) tone(v, { t: rand(0.05, 0.3), f: rand(500, 900), f1: rand(1000, 1800), gd: 0.03, d: 0.04, g: 0.05 });
    noise(v, { t: 0.2, d: 0.25, g: 0.1, type: 'lowpass', f: 600, color: 'brown', shape: 'swell' });
  }, { cap: 3 }),
  'daze': fx((v) => {
    sample(v, CLANG, { arg: 'tin', g: 0.25, rate: 1.4 });
    thump(v, { f: 220, f1: 110, d: 0.1, g: 0.3 });
    for (let k = 0; k < 3; k++) trill(v, { t: 0.15 + k * 0.32, n: 2, d: 0.06, gap: 0.09, f0: 2600 + k * 150, f1: 3400, g: 0.09 });
    tone(v, { t: 0.1, f: 600, d: 1, g: 0.05, type: 'triangle', vib: [6, 120, 0.05], shape: 'hold', r: 0.3 });
  }, { prio: 2, cap: 2 }),
  'recover': fx((v) => {
    const shake = am(v, v.out, T(v, 0), T(v, 0.45), 24, 0.9);
    noise(v, { d: 0.25, g: 0.2, type: 'bandpass', f: 1200, q: 0.8, to: shake, shape: 'hold', r: 0.06 });
    tone(v, { t: 0.25, f: 587, d: 0.1, g: 0.08, wave: 'whistle' });
    tone(v, { t: 0.33, f: 880, d: 0.2, g: 0.08, wave: 'whistle' });
  }, { prio: 2, cap: 2 }),

  // ------------------------------------------------------------------------------- paint
  'paint.done': fx((v) => {
    sample(v, SPLAT, { g: 0.75 });
    thump(v, { f: 210, f1: 62, gd: 0.09, d: 0.16, g: 0.45 });
    noise(v, { t: 0.02, d: 0.25, g: 0.08, color: 'pink', type: 'bandpass', f: 700, f1: 300, q: 2 });
    // a D-major-pentatonic shimmer rising out of the splat: the reward chime
    [74, 78, 81, 86, 90, 93].forEach((m, i) => chime(v, { t: 0.07 + i * 0.045, f: mtof(m), d: 0.7 - i * 0.05, g: 0.06, bright: 0.25 }));
    noise(v, { t: 0.08, d: 0.6, g: 0.05, type: 'highpass', f: 8000, shape: 'swell' });
  }, { prio: 2, cap: 2, rev: 0.22, vary: 0.15 }),
  'paint.off': fx((v) => {
    for (let k = 0; k < 9; k++) noise(v, { t: rand(0, 0.45) ** 1.3, d: rand(0.01, 0.03), g: rand(0.08, 0.16), type: 'bandpass', f: rand(2500, 6000), q: 2 });
    sample(v, PAPER, { g: 0.22, rate: 0.8 });
    tone(v, { t: 0.05, f: 900, f1: 500, d: 0.4, g: 0.05, wave: 'whistle' });
  }, { prio: 2 }),
  'paint.bomb': fx((v) => {
    sample(v, THUD, { g: 0.8, rate: 0.6 });
    thump(v, { f: 120, f1: 40, gd: 0.25, d: 0.5, g: 0.6 });
    noise(v, { d: 0.6, g: 0.35, color: 'pink', type: 'lowpass', f: 3500, f1: 400, fd: 0.5 });
    for (let k = 0; k < 3; k++) sample(v, SPLAT, { t: 0.02 + k * rand(0.05, 0.09), g: 0.55 - k * 0.1, rate: rand(0.7, 1.2) });
    [74, 78, 81, 85, 88, 93, 98].forEach((m, i) => chime(v, { t: 0.1 + i * 0.05, f: mtof(m), d: 0.6, g: 0.05 }));
    for (let k = 0; k < 14; k++) noise(v, { t: rand(0.25, 1.1), d: 0.02, g: rand(0.04, 0.09), type: 'bandpass', f: rand(1500, 4000), q: 1.5 });
  }, { prio: 3, cap: 2, ref: 12, rev: 0.25, duck: [0.35, 0.8] }),
  'paint.touchup': fx((v) => {
    noise(v, { d: 0.12, g: 0.15, type: 'bandpass', f: 3500, f1: 1200, q: 3 });
    tone(v, { f: 2600, f1: 1300, d: 0.12, g: 0.04, wave: 'whistle' });
    sample(v, SPLAT, { t: 0.11, g: 0.45, rate: 1.35 });
    chime(v, { t: 0.15, f: mtof(86), d: 0.4, g: 0.05 });
    chime(v, { t: 0.2, f: mtof(93), d: 0.4, g: 0.04 });
  }, { prio: 2 }),

  // -------------------------------------------------------------------------------- eggs
  'egg.pickup': fx((v) => {
    sample(v, CLINK, { g: 0.25, rate: rand(0.95, 1.1) });
    noise(v, { d: 0.12, g: 0.06, type: 'bandpass', f: 3000, q: 1, color: 'pink' });
    tone(v, { t: 0.02, f: 620, f1: 990, gd: 0.07, d: 0.12, g: 0.09, wave: 'whistle' });
  }, { prio: 2 }),
  'egg.deposit': fx((v) => {
    straw(v, 0, 0.25, 0.1);
    sample(v, KNOCK, { t: 0.02, g: 0.25, rate: 1.5 });
    sample(v, CLINK, { t: 0.03, g: 0.2 });
    pluck(v, T(v, 0.06), 'banjo', 81, 0.3, 0.2);
    pluck(v, T(v, 0.13), 'banjo', 86, 0.35, 0.5);
  }, { prio: 2, vary: 0 }),
  'egg.setdown': fx((v) => {
    sample(v, CLINK, { g: 0.18, rate: rand(0.8, 0.9) });
    thump(v, { f: 150, f1: 90, d: 0.05, g: 0.14 });
    noise(v, { d: 0.06, g: 0.05, color: 'pink', type: 'lowpass', f: 2000 });
  }),
  'egg.toss': fx((v) => {
    whoosh(v, { d: 0.35, f: 600, f1: 1800, g: 0.16 });
    const spin = am(v, v.out, T(v, 0), T(v, 0.4), 14, 0.8);
    noise(v, { d: 0.3, g: 0.07, type: 'bandpass', f: 2200, q: 2, to: spin, shape: 'swell' });
    tone(v, { f: 500, f1: 800, d: 0.3, g: 0.04, wave: 'whistle', shape: 'swell' });
  }),
  'egg.catch': fx((v) => {
    noise(v, { d: 0.05, g: 0.2, type: 'lowpass', f: 1600, color: 'pink' });
    thump(v, { f: 180, f1: 110, d: 0.05, g: 0.15 });
    sample(v, CLINK, { t: 0.01, g: 0.15, rate: 1.1 });
    tone(v, { t: 0.04, f: 880, d: 0.12, g: 0.05, wave: 'whistle' });
  }, { prio: 2 }),
  'egg.handoff': fx((v) => {
    whoosh(v, { d: 0.18, f: 800, f1: 1600, g: 0.1 });
    sample(v, CLINK, { t: 0.08, g: 0.16 });
    pluck(v, T(v, 0.1), 'banjo', 74, 0.3, 0.2);
    pluck(v, T(v, 0.17), 'banjo', 78, 0.32, 0.4);
  }, { prio: 2, vary: 0 }),
  // The single most important sound: a brittle snap that rings the shell, a second smaller snap
  // ("crk-crk"), micro-cracks spreading, a wet give, and a tiny two-note sigh. With the smash, the
  // loudest world sound in the game; bright (2-6 kHz, where the score leaves room); ducks the rest.
  'egg.crack': fx((v, a) => {
    const k = 0.55 + 0.45 * a;
    sample(v, CRACK, { g: 1.5 * k, rate: rand(0.94, 1.06) });
    sample(v, CRACK, { t: rand(0.018, 0.032), g: 0.8 * k, rate: rand(1.15, 1.35) });
    thump(v, { t: 0.003, f: 210, f1: 130, gd: 0.04, d: 0.06, g: 0.14 * k });
    sample(v, GOO, { t: rand(0.04, 0.055), g: 0.3 * k, rate: rand(0.9, 1.1) });
    for (let i = 0; i < 2; i++) sample(v, CLINK, { t: rand(0.04, 0.12), g: 0.12 * k, rate: rand(1.3, 1.8) });
    sadTag(v, 0.18, 0.1 + 0.03 * a);
  }, { prio: 3, cap: 4, ref: 18, max: 60, cull: 160, rev: 0.16, duck: [0.4, 0.8], vary: 0 }),
  'egg.smash': fx((v, a) => {
    const k = 0.6 + 0.4 * a;
    sample(v, CRACK, { g: 0.95 * k, rate: rand(0.8, 0.9) });
    sample(v, CRACK, { t: 0.012, g: 0.6 * k, rate: rand(1.1, 1.25) });
    sample(v, SPLAT, { t: 0.02, g: 0.6 * k, rate: rand(0.9, 1.1) });
    sample(v, GOO, { t: 0.05, g: 0.5 * k });
    thump(v, { f: 160, f1: 70, gd: 0.07, d: 0.12, g: 0.45 * k });
    for (let i = 0; i < 6; i++) sample(v, CLINK, { t: rand(0.02, 0.25), g: rand(0.06, 0.16) * k, rate: rand(1.2, 2) });
    sadTag(v, 0.22, 0.12, 77, 74);
  }, { prio: 3, cap: 3, ref: 18, max: 60, cull: 160, rev: 0.18, duck: [0.35, 0.8], vary: 0 }),
  'egg.golden': fx((v) => {
    [74, 78, 81, 85, 88, 93].forEach((m, i) => bell(v, T(v, i * 0.07), m + 12, 0.12, 1.4));
    pad(v, T(v, 0.05), [74, 78, 81, 86], 1.6, 0.18, { a: 0.4, r: 1, lp: 3500, wave: 'soft' });
    noise(v, { d: 1.6, g: 0.06, type: 'highpass', f: 7500, shape: 'swell' });
    sample(v, TAMB, { t: 0.4, g: 0.18, rate: 1.2 });
  }, { prio: 3, cap: 1, ref: 14, rev: 0.35, duck: [0.45, 1.6], vary: 0 }),
  'egg.golden_crack': fx((v) => {
    sample(v, CRACK, { g: 0.95, rate: 0.78 });
    sample(v, CLANG, { arg: 'tin', t: 0.01, g: 0.4, rate: 1.6 });
    for (let i = 0; i < 10; i++) sample(v, CLINK, { t: 0.03 + rand(0, 0.5) ** 1.5, g: rand(0.08, 0.2), rate: rand(1.4, 2.4) });
    thump(v, { f: 110, f1: 45, gd: 0.3, d: 0.6, g: 0.5 });
    sample(v, GOO, { t: 0.08, g: 0.5, rate: 0.8 });
    pad(v, T(v, 0.4), [50, 53, 57], 2.2, 0.2, { lp: 1200 });
    const m = lead(v, 'whistle', 3);
    [[0.45, 81, 0.28], [0.78, 79, 0.28], [1.11, 77, 0.28], [1.44, 76, 0.28], [1.77, 74, 0.95]].forEach(([t, n, d], i) => m.note(T(v, t), n, d, 0.55, { vib: i === 4 ? 26 : 10 }));
  }, { prio: 3, cap: 1, ref: 20, max: 70, cull: 200, rev: 0.3, duck: [0.6, 2.4], vary: 0 }),
  'crate.open': fx((v) => {
    sample(v, CREAK, { g: 0.4, rate: rand(0.9, 1.1) });
    sample(v, KNOCK, { t: 0.3, g: 0.35, rate: 0.9 });
    straw(v, 0.32, 0.3, 0.08);
  }),
  'crate.straw': fx((v) => { straw(v, 0, 0.4, 0.13); }, { cap: 3 }),
  'crate.rattle': fx((v, a) => {
    const n = 2 + Math.round(5 * a);
    for (let i = 0; i < n; i++) sample(v, CLINK, { t: rand(0, 0.25), g: rand(0.1, 0.25) * (0.5 + 0.5 * a), rate: rand(0.85, 1.25) });
    sample(v, KNOCK, { g: 0.2 + 0.25 * a, rate: rand(1.1, 1.4) });
  }, { cap: 3, prio: 2 }),
  // one tick per egg at the campfire tally; the caller raises opts.pitch as the count climbs
  'crate.count': ui((v) => {
    sample(v, CLINK, { g: 0.22 });
    bell(v, T(v, 0.005), 81, 0.14, 0.45);
    sample(v, KNOCK, { g: 0.12, rate: 1.6 });
  }, { prio: 2, cap: 4, vary: 0 }),
  'crate.fake': st((v) => {
    sample(v, KNOCK, { g: 0.6, rate: 0.62 });
    sample(v, KNOCK, { t: 0.16, g: 0.5, rate: 0.55 });
    tone(v, { f: 210, f1: 190, d: 0.35, g: 0.18, type: 'triangle' });
    perc(v, T(v, 0.4), 'blockLo', 0.4);
    pluck(v, T(v, 0.4), 'twang', 50, 0.5, 0.25);
    perc(v, T(v, 0.55), 'blockHi', 0.4);
    pluck(v, T(v, 0.55), 'twang', 51, 0.5, 0.7, { bend: -80 });
  }, { duck: [0.5, 1.2] }),
  'crate.cracked': st((v) => {
    sample(v, CRACK, { g: 0.5, rate: 0.95 });
    const m = lead(v, 'harp', 1.6);
    m.note(T(v, 0.15), 69, 0.25, 0.5);
    m.note(T(v, 0.42), 65, 0.6, 0.5, { vib: 0.3 });
  }, { duck: [0.4, 1] }),
  'crate.missing': st((v) => {
    sample(v, KNOCK, { g: 0.5, rate: 0.5 });
    whoosh(v, { t: 0.05, d: 0.6, f: 400, f1: 900, g: 0.08 });
    pluck(v, T(v, 0.25), 'guitar', 57, 0.4, 0.3);
    pluck(v, T(v, 0.45), 'guitar', 60, 0.45, 0.8);
  }, { duck: [0.4, 1] }),
  'crate.swap': fx((v) => {
    straw(v, 0, 0.3, 0.08);
    sample(v, CLINK, { t: 0.1, g: 0.07, rate: 0.9 });
  }, { prio: 0, cap: 2, ref: 3, cull: 30, rev: 0.02 }),

  // ---------------------------------------------------------------------------- vehicles
  'mount': fx((v) => {
    noise(v, { d: 0.18, g: 0.1, color: 'pink', type: 'bandpass', f: 1500, q: 0.7, shape: 'swell' });
    sample(v, KNOCK, { t: 0.12, g: 0.3, rate: 0.9 });
    spring(v, 0.13, 0.1);
  }),
  'dismount': fx((v) => {
    spring(v, 0, 0.07, 340);
    noise(v, { d: 0.15, g: 0.08, color: 'pink', type: 'bandpass', f: 1500, q: 0.7, shape: 'swell' });
    sample(v, THUD, { t: 0.14, g: 0.35, rate: 1.15 });
  }),
  'buggy.start': fx((v) => {
    for (let k = 0; k < 3; k++) {
      sample(v, PUTTER, { t: k * 0.22, g: 0.35, rate: 0.28, d: 0.18, loop: true, type: 'lowpass', f: 900 });
      noise(v, { t: k * 0.22, d: 0.18, g: 0.06, type: 'bandpass', f: 1800, q: 3, shape: 'hold' });
    }
    sample(v, POP, { t: 0.66, g: 0.4, rate: 0.5 });
    const g = fader(v, [[0.68, 0], [0.72, 0.55], [1.3, 0.45], [1.6, 0]]);
    const s = sample(v, PUTTER, { t: 0.68, g: 1, rate: 0.6, d: 0.95, loop: true, to: g, type: 'lowpass', f: 2200 });
    ratepath(s.s, v, [[0.68, 0.6], [0.95, 1.3], [1.6, 0.7]]);
  }, { prio: 2, ref: 10, cap: 2 }),
  'buggy.stop': fx((v) => {
    const g = fader(v, [[0, 0.45], [0.45, 0.4], [0.9, 0]]);
    const s = sample(v, PUTTER, { g: 1, rate: 0.7, d: 0.92, loop: true, to: g, type: 'lowpass', f: 1600 });
    ratepath(s.s, v, [[0, 0.7], [0.85, 0.22]]);
    noise(v, { t: 0.85, d: 0.3, g: 0.08, type: 'lowpass', f: 900, color: 'pink' });
    sample(v, KNOCK, { t: 0.95, g: 0.25, rate: 0.8 });
    sample(v, CREAK, { t: 1.0, g: 0.18 });
  }, { prio: 2, ref: 10, cap: 2 }),
  'buggy.bump': fx((v, a) => {
    sample(v, THUD, { g: 0.3 + 0.5 * a, rate: rand(0.7, 0.85) });
    sample(v, KNOCK, { t: 0.01, g: 0.2 + 0.3 * a, rate: rand(0.8, 1.1) });
    spring(v, 0.02, 0.05 + 0.08 * a, rand(180, 240));
    for (let i = 0, n = Math.round(1 + 4 * a); i < n; i++) sample(v, CLINK, { t: rand(0.02, 0.18), g: rand(0.06, 0.16) * (0.4 + 0.6 * a), rate: rand(0.9, 1.3) });
    if (a > 0.5) sample(v, CREAK, { t: 0.05, g: 0.2 * a, rate: rand(1, 1.3) });
  }, { cap: 3, ref: 8 }),
  'buggy.crash': fx((v, a) => {
    const k = 0.6 + 0.4 * a;
    sample(v, CRUNCH, { g: 0.9 * k, rate: rand(0.85, 1) });
    sample(v, CLANG, { t: 0.02, g: 0.45 * k, rate: rand(0.9, 1.1) });
    sample(v, THUD, { g: 0.7 * k, rate: 0.6 });
    thump(v, { f: 90, f1: 38, gd: 0.25, d: 0.5, g: 0.5 * k });
    noise(v, { t: 0.05, d: 0.9, g: 0.15, color: 'pink', type: 'lowpass', f: 2000, f1: 500 });
    for (let i = 0; i < 8; i++) sample(v, i % 2 ? KNOCK : CLINK, { t: rand(0.15, 1.1), g: rand(0.05, 0.2), rate: rand(0.9, 1.8) });
    spring(v, 0.3, 0.06, 150);
  }, { prio: 3, cap: 2, ref: 12, rev: 0.2, duck: [0.4, 0.9] }),
  'buggy.overturn': fx((v) => {
    [[0, 1], [0.38, 0.8], [0.7, 0.6], [0.95, 0.4]].forEach(([t, k]) => {
      sample(v, CRUNCH, { t, g: 0.55 * k, rate: rand(0.8, 1.1) });
      sample(v, THUD, { t, g: 0.6 * k, rate: 0.65 });
    });
    sample(v, CLANG, { t: 0.4, g: 0.35 });
    whoosh(v, { d: 0.9, f: 300, f1: 900, g: 0.12 });
    for (let i = 0; i < 6; i++) sample(v, CLINK, { t: rand(0.1, 1.3), g: rand(0.06, 0.15), rate: rand(1, 1.6) });
    let t = 1.2, gap = 0.07; // an upturned wheel freewheeling to a stop
    for (let k = 0; k < 9; k++, t += gap, gap *= 1.16) sample(v, TICK, { t, g: 0.12 * (1 - k / 11), rate: 0.55 });
  }, { prio: 3, cap: 1, ref: 12, rev: 0.2, duck: [0.4, 1.2] }),
  'buggy.flip': fx((v) => {
    whoosh(v, { d: 0.4, f: 400, f1: 1600, g: 0.15 });
    jaw(v, T(v, 0.05), 45, 0.35, 0.5, 3);
    sample(v, THUD, { t: 0.45, g: 0.6, rate: 0.7 });
    sample(v, KNOCK, { t: 0.46, g: 0.35, rate: 0.85 });
    spring(v, 0.47, 0.08, 200);
    for (let i = 0; i < 3; i++) sample(v, CLINK, { t: 0.47 + rand(0, 0.15), g: 0.1, rate: rand(0.9, 1.3) });
  }, { prio: 2, ref: 10, cap: 2 }),
  'buggy.splash': fx((v) => {
    sample(v, SPLASH, { g: 0.85, rate: 0.75 });
    sample(v, SPLASH, { t: 0.05, g: 0.5, rate: 1.05 });
    thump(v, { f: 120, f1: 50, gd: 0.15, d: 0.3, g: 0.45 });
    for (let i = 0; i < 10; i++) tone(v, { t: 0.3 + rand(0, 0.8), f: rand(300, 700), f1: rand(800, 1400), gd: 0.03, d: 0.05, g: rand(0.03, 0.06) });
    sample(v, PUTTER, { t: 0.2, g: 0.2, rate: 0.5, d: 0.5, loop: true, type: 'lowpass', f: 700 });
  }, { prio: 3, cap: 1, ref: 12, rev: 0.2, duck: [0.3, 0.8] }),
  'buggy.horn': fx((v) => {
    for (const t of [0, 0.22]) squawk(v, { t, d: 0.17, path: [[0, 300], [0.03, 345], [0.17, 335]], g: 0.35, wave: 'horn', formants: [[700, 2, 1], [1700, 3, 0.6], [2900, 4, 0.3]], a: 0.01, r: 0.03 });
  }, { prio: 2, cap: 2, ref: 12, vary: 0.1 }),
  'horse.neigh': fx((v) => {
    const f = rand(560, 640);
    squawk(v, { d: 1.15, g: 0.32, a: 0.05, r: 0.3, path: [[0, f * 0.8], [0.12, f * 1.5], [0.4, f * 1.35], [0.8, f * 1.05], [1.15, f * 0.75]], formants: [[900, 3, 1], [1700, 4, 0.7], [2900, 5, 0.35]], jitter: [9, f * 0.12], rough: [45, 0.4], noise: 0.25 });
    noise(v, { t: 1.0, d: 0.35, g: 0.12, color: 'pink', type: 'bandpass', f: 900, q: 1.2, shape: 'swell' });
  }, { prio: 2, cap: 2, ref: 10, rev: 0.18 }),
  'horse.snort': fx((v) => {
    const lips = am(v, v.out, T(v, 0), T(v, 0.6), rand(28, 36), 0.85);
    noise(v, { d: 0.12, g: 0.25, color: 'pink', type: 'bandpass', f: 700, q: 1.5, to: lips, shape: 'hold', r: 0.04 });
    noise(v, { t: 0.2, d: 0.3, g: 0.35, color: 'pink', type: 'bandpass', f: 1000, f1: 600, q: 1.2, to: lips, shape: 'hold', r: 0.1 });
  }, { cap: 2, ref: 8 }),
  'plane.start': fx((v) => {
    for (let k = 0; k < 2; k++) sample(v, RADIAL, { t: k * 0.3, g: 0.35, rate: 0.18, d: 0.25, loop: true, type: 'lowpass', f: 800 });
    sample(v, POP, { t: 0.62, g: 0.5, rate: 0.4 });
    noise(v, { t: 0.62, d: 0.4, g: 0.12, color: 'pink', type: 'lowpass', f: 1200 });
    const g = fader(v, [[0.7, 0], [0.8, 0.5], [2.0, 0.5], [2.3, 0]]);
    const s = sample(v, RADIAL, { t: 0.7, g: 1, rate: 0.35, d: 1.6, loop: true, to: g, type: 'lowpass', f: 2500 });
    ratepath(s.s, v, [[0.7, 0.35], [1.3, 0.7], [2.3, 0.55]]);
  }, { prio: 2, ref: 12, cap: 1 }),
  'plane.touchdown': fx((v) => {
    for (const [t, g] of [[0, 0.18], [0.25, 0.12]]) {
      noise(v, { t, d: 0.12, g, type: 'bandpass', f: 1400, q: 4, shape: 'hold' });
      tone(v, { t, f: 1350, f1: 1150, d: 0.1, g: g * 0.3, type: 'triangle' });
    }
    sample(v, THUD, { g: 0.6, rate: 0.7 });
    sample(v, KNOCK, { t: 0.02, g: 0.3 });
    sample(v, CLANG, { t: 0.03, g: 0.15, rate: 1.3 });
    spring(v, 0.05, 0.06, 160);
    sample(v, GRAVEL, { t: 0.1, g: 0.25, d: 0.8, loop: true, type: 'bandpass', f: 1800, q: 0.7 });
  }, { prio: 2, ref: 12, cap: 1 }),
  'plane.crash': fx((v) => {
    whoosh(v, { d: 0.6, f: 2000, f1: 400, g: 0.2 });
    sample(v, CRUNCH, { t: 0.5, g: 0.95, rate: 0.8 });
    sample(v, CRUNCH, { t: 0.56, g: 0.6, rate: 1.1 });
    sample(v, CLANG, { t: 0.52, g: 0.5, rate: 0.8 });
    sample(v, THUD, { t: 0.5, g: 0.8, rate: 0.5 });
    thump(v, { t: 0.5, f: 80, f1: 32, gd: 0.4, d: 0.8, g: 0.6 });
    noise(v, { t: 0.5, d: 1.4, g: 0.2, color: 'pink', type: 'lowpass', f: 2500, f1: 300 });
    let t = 0.7, gap = 0.07; // the prop winding down: whap-whap-whap
    for (let k = 0; k < 9; k++, t += gap, gap *= 1.22) noise(v, { t, d: 0.05, g: 0.12 * (1 - k / 10), color: 'pink', type: 'bandpass', f: 500, q: 1.5 });
    for (let i = 0; i < 8; i++) sample(v, i % 2 ? KNOCK : CLINK, { t: 0.8 + rand(0, 1.4), g: rand(0.05, 0.18), rate: rand(0.8, 1.6) });
  }, { prio: 3, cap: 1, ref: 16, max: 80, rev: 0.25, duck: [0.5, 1.6] }),
  'plane.stall': fx((v) => {
    const g = fader(v, [[0, 0.5], [0.9, 0.35], [1.3, 0]]);
    const s = sample(v, RADIAL, { g: 1, rate: 0.8, d: 1.3, loop: true, to: g, type: 'lowpass', f: 1800 });
    ratepath(s.s, v, [[0, 0.8], [0.5, 0.5], [1.3, 0.25]]);
    for (const t of [0.35, 0.6, 0.9]) sample(v, POP, { t, g: 0.3, rate: 0.5 });
    tone(v, { t: 0.4, f: 1400, f1: 300, gd: 1.3, d: 1.4, g: 0.07, wave: 'whistle', shape: 'hold', r: 0.3 });
    whoosh(v, { t: 0.3, d: 1.3, f: 900, f1: 350, g: 0.1 });
  }, { prio: 3, cap: 1, ref: 14 }),

  // ------------------------------------------------------------------------------- birds
  'bird.caw.magpie': fx((v) => {
    const f = rand(1100, 1300);
    for (let k = 0, n = randInt(3, 5); k < n; k++) squawk(v, { t: k * rand(0.09, 0.12), d: 0.06, g: 0.3, path: [[0, f], [0.02, f * 1.15], [0.06, f * 0.9]], formants: [[2200, 3, 1], [3600, 4, 0.6]], noise: 0.6, rough: [70, 0.5], a: 0.004, r: 0.02 });
  }, { cap: 3, ref: 10 }),
  'bird.caw.vulture': fx((v) => {
    squawk(v, { d: 0.55, g: 0.34, path: [[0, 230], [0.15, 260], [0.55, 180]], formants: [[700, 2.5, 1], [1400, 3, 0.6], [2600, 4, 0.3]], rough: [38, 0.7], jitter: [11, 15], noise: 0.4, a: 0.03, r: 0.12 });
    noise(v, { t: 0.45, d: 0.4, g: 0.1, type: 'highpass', f: 2500, shape: 'swell' });
  }, { cap: 2, ref: 12 }),
  'bird.caw.heron': fx((v) => {
    squawk(v, { d: 0.42, g: 0.36, path: [[0, 330], [0.06, 300], [0.42, 230]], formants: [[650, 3, 1], [1250, 3, 0.7], [2400, 4, 0.3]], rough: [46, 0.75], noise: 0.25, a: 0.01, r: 0.08 });
  }, { cap: 2, ref: 12 }),
  'bird.caw.rooster': fx((v) => { crow(v); }, { cap: 2, ref: 14, rev: 0.18 }),
  'bird.curious': fx((v) => {
    squawk(v, { d: 0.12, g: 0.18, wave: 'soft', path: [[0, 700], [0.12, 680]], formants: [[1400, 3, 1]], a: 0.02, r: 0.04 });
    tweet(v, { t: 0.16, d: 0.18, g: 0.16, path: [[0, 1300], [0.06, 1200], [0.18, 2100]], h2: 0.15 });
  }, { prio: 2, cap: 2, ref: 10 }),
  'bird.spot': fx((v) => {
    squawk(v, { d: 0.32, g: 0.45, path: [[0, 1300], [0.05, 1900], [0.32, 1400]], formants: [[2100, 3, 1], [3500, 4, 0.6], [1200, 3, 0.4]], rough: [55, 0.4], noise: 0.4, a: 0.005, r: 0.06 });
    tweet(v, { t: 0.34, d: 0.14, g: 0.2, path: [[0, 1800], [0.14, 3200]] });
    for (const [m, g] of [[38, 0.55], [39, 0.5], [45, 0.45]]) piano(v, T(v, 0.02), m, g);
    pad(v, T(v, 0.05), [62, 63, 69], 1.0, 0.22, { a: 0.05, r: 0.4, trem: 0.8, tremHz: 11, lp: 3000 });
    perc(v, T(v, 0.02), 'tom', 0.6);
  }, { prio: 3, cap: 2, ref: 14, max: 60, rev: 0.2, duck: [0.5, 1], vary: 0 }),
  'bird.alarm': fx((v) => {
    for (let k = 0; k < 7; k++) caw(v, rand(0, 1.2), rand(900, 1600), rand(0.12, 0.25), rand(0.15, 0.28));
    for (let k = 0; k < 3; k++) sample(v, FLUTTER, { t: rand(0.1, 1), g: 0.3, rate: rand(0.8, 1.2) });
  }, { prio: 3, cap: 1, ref: 16, max: 60, rev: 0.22, duck: [0.35, 1.4] }),
  'bird.lost': fx((v) => {
    tweet(v, { d: 0.2, g: 0.15, path: [[0, 1700], [0.2, 1200]], h2: 0.1 });
    tweet(v, { t: 0.26, d: 0.28, g: 0.13, path: [[0, 1350], [0.28, 950]], h2: 0.1 });
    sample(v, FLUTTER, { t: 0.35, g: 0.14, rate: 1.2 });
  }, { prio: 2, cap: 2, ref: 10 }),
  'bird.flap': fx((v) => {
    const gap = rand(0.09, 0.13);
    for (let k = 0, n = randInt(2, 4); k < n; k++) noise(v, { t: k * gap * rand(0.9, 1.1), d: 0.08, g: rand(0.18, 0.26), color: 'pink', type: 'lowpass', f: rand(900, 1500), f1: 400, a: 0.02, shape: 'swell' });
  }, { prio: 0, cap: 4, ref: 6 }),
  'bird.peck': fx((v) => {
    sample(v, KNOCK, { g: 0.35, rate: rand(1.8, 2.3) });
    sample(v, TICK, { g: 0.15, rate: rand(0.8, 1.1) });
  }, { prio: 0, cap: 4, ref: 6 }),
  'bird.hurt': fx((v) => {
    const f = rand(1000, 1300);
    squawk(v, { d: 0.22, g: 0.4, path: [[0, f * 1.4], [0.04, f * 1.8], [0.22, f * 0.9]], formants: [[2000, 3, 1], [3300, 4, 0.5]], rough: [60, 0.6], noise: 0.5, a: 0.003 });
    sample(v, THUD, { g: 0.35, rate: 1.3 });
    feathers(v, 0.05, 0.15);
  }, { prio: 2, cap: 3, ref: 9 }),
  'bird.stun': fx((v) => {
    sample(v, CLANG, { arg: 'tin', g: 0.35, rate: 1.1 });
    squawk(v, { t: 0.02, d: 0.15, g: 0.25, path: [[0, 1400], [0.15, 800]], formants: [[2000, 3, 1]], noise: 0.3 });
    for (let k = 0; k < 4; k++) trill(v, { t: 0.25 + k * 0.28, n: 2, d: 0.05, gap: 0.08, f0: 2800 + (k % 2) * 300, f1: 3500, g: 0.08 });
  }, { prio: 2, cap: 2, ref: 9 }),
  'bird.poof': fx((v) => {
    noise(v, { d: 0.35, g: 0.35, color: 'pink', type: 'lowpass', f: 3000, f1: 600, a: 0.005 });
    thump(v, { f: 300, f1: 120, d: 0.08, g: 0.2 });
    sample(v, FLUTTER, { t: 0.03, g: 0.3, rate: 1.5 });
    for (let k = 0; k < 5; k++) noise(v, { t: rand(0.1, 0.6), d: 0.15, g: 0.04, type: 'bandpass', f: rand(3000, 6000), q: 2, shape: 'swell' });
    chime(v, { t: 0.05, f: 1760, d: 0.4, g: 0.05 });
  }, { prio: 2, cap: 3, ref: 10 }),
  'bird.spit': fx((v) => {
    noise(v, { d: 0.03, g: 0.3, type: 'lowpass', f: 1500 });
    thump(v, { f: 380, f1: 160, d: 0.05, g: 0.25 });
    whoosh(v, { t: 0.02, d: 0.25, f: 2500, f1: 1200, g: 0.12, color: 'white' });
    tone(v, { t: 0.02, f: 1800, f1: 900, d: 0.22, g: 0.03, wave: 'whistle' });
  }, { cap: 4, ref: 8 }),
  'bird.gull': fx((v) => {
    for (let k = 0, n = randInt(2, 3); k < n; k++) {
      const f = rand(1300, 1550) * (1 - k * 0.04);
      squawk(v, { t: k * rand(0.22, 0.28), d: 0.2, g: 0.28, wave: 'glottal', path: [[0, f * 0.85], [0.05, f * 1.15], [0.2, f * 0.8]], formants: [[2600, 3, 1], [4000, 4, 0.5]], noise: 0.2, a: 0.01, r: 0.05 });
    }
  }, { cap: 2, ref: 14 }),
  'bird.emu': fx((v) => {
    for (let k = 0; k < 4; k++) {
      const t = k * rand(0.17, 0.21);
      tone(v, { t, f: rand(75, 85), f1: 62, d: 0.25, g: 0.4, a: 0.03 });
      noise(v, { t, d: 0.15, g: 0.08, color: 'brown', type: 'lowpass', f: 300 });
    }
    squawk(v, { t: 0.85, d: 0.12, g: 0.2, wave: 'soft', path: [[0, 300], [0.12, 260]], formants: [[600, 2, 1]], a: 0.02 });
  }, { cap: 2, ref: 12 }),
  // the Cuckoo's signal: two whistled notes from nowhere, a ghost an octave below, all reverb
  'whistle': fx((v) => {
    const m = lead(v, 'whistle', 1.9);
    m.note(T(v, 0.02), 86, 0.36, 0.55, { scoop: -60 });
    m.note(T(v, 0.5), 82, 0.75, 0.5, { scoop: -40, vib: 22 });
    tone(v, { t: 0.5, f: mtof(70) * cents(9), d: 0.8, g: 0.035, wave: 'whistle', a: 0.1, shape: 'hold', r: 0.3 });
  }, { prio: 3, cap: 1, ref: 30, rev: 0.7, duck: [0.3, 1.6], vary: 0 }),

  // ------------------------------------------------------------------------------ combat
  'hit.lash': fx((v) => {
    noise(v, { d: 0.1, g: 0.2, type: 'bandpass', f: 1200, f1: 4000, q: 1.5, shape: 'swell' });
    noise(v, { t: 0.09, d: 0.06, g: 0.35, type: 'bandpass', f: 1800, q: 0.9, color: 'pink' });
    thump(v, { t: 0.09, f: 260, f1: 120, d: 0.08, g: 0.3 });
    tone(v, { t: 0.1, f: 420, f1: 260, d: 0.2, g: 0.06, type: 'triangle', vib: [22, 70, 0] });
  }),
  'hit.sweep': fx((v) => {
    whoosh(v, { d: 0.28, f: 250, f1: 900, g: 0.28, q: 0.8 });
    sample(v, THUD, { t: 0.22, g: 0.55, rate: 0.85 });
  }),
  'hit.shot': fx((v) => {
    noise(v, { d: 0.02, g: 0.4, type: 'highpass', f: 2000 });
    thump(v, { f: 900, f1: 300, gd: 0.03, d: 0.04, g: 0.2 });
    tone(v, { t: 0.02, f: 2600, f1: 1500, d: 0.18, g: 0.05, wave: 'whistle' });
  }),
  'hit.splash': fx((v) => {
    sample(v, SPLAT, { g: 0.55, rate: rand(1.15, 1.35) });
    chime(v, { t: 0.05, f: mtof(rand(84, 90) | 0), d: 0.35, g: 0.05 });
  }),
  'hit.land': fx((v, a) => {
    sample(v, THUD, { g: 0.5 + 0.4 * a, rate: rand(0.9, 1.15) });
    noise(v, { d: 0.035, g: 0.3, type: 'bandpass', f: 2500, q: 0.8 });
    tone(v, { f: 500, f1: 180, gd: 0.06, d: 0.09, g: 0.18, type: 'triangle' });
  }, { prio: 2 }),
  'hurt': fx((v) => {
    sample(v, THUD, { g: 0.4, rate: rand(1, 1.2) });
    speak(v, [{ v: ['o', 'u'], p: [4, -1], d: 0.15, g: 1.2 }], { t: 0.02 });
  }, { prio: 2, cap: 3, vary: 0.15 }),
  'shield': fx((v) => {
    sample(v, CLANG, { g: 0.25, rate: 1.2, type: 'lowpass', f: 3000 });
    tone(v, { f: 220, d: 0.7, g: 0.12, type: 'triangle', vib: [6, 25, 0], a: 0.02 });
    tone(v, { f: 330, d: 0.6, g: 0.08, detune: 8, a: 0.02 });
    whoosh(v, { d: 0.3, f: 600, f1: 2200, g: 0.1 });
  }, { prio: 2, cap: 2 }),
  'heal': fx((v) => {
    [69, 74, 78, 81].forEach((m, i) => chime(v, { t: i * 0.07, f: mtof(m + 12), d: 0.6, g: 0.06 }));
    pad(v, T(v, 0), [62, 66, 69], 0.8, 0.12, { a: 0.15, r: 0.4, lp: 2200, wave: 'soft' });
    noise(v, { d: 0.5, g: 0.03, type: 'highpass', f: 6000, shape: 'swell' });
  }, { prio: 2, cap: 2, rev: 0.25, vary: 0 }),
  'pebble.throw': fx((v) => {
    noise(v, { d: 0.02, g: 0.12, type: 'bandpass', f: 1500, q: 1 });
    whoosh(v, { d: 0.2, f: 900, f1: 2200, g: 0.14, color: 'white' });
  }),
  'pebble.land': fx((v) => {
    let t = 0, g = 0.35, gap = rand(0.08, 0.12);
    for (let k = 0; k < 3; k++, t += gap, gap *= 0.6, g *= 0.55) {
      sample(v, TICK, { t, g, rate: rand(0.6, 0.85) });
      noise(v, { t, d: 0.02, g: g * 0.4, type: 'bandpass', f: 3500, q: 1.5 });
    }
  }, { prio: 0, cap: 4, ref: 6 }),
  'ability.yank': fx((v) => {
    tone(v, { f: 180, f1: 900, gd: 0.25, d: 0.28, g: 0.12, type: 'triangle', vib: [25, 60, 0] });
    noise(v, { t: 0.25, d: 0.05, g: 0.35, type: 'bandpass', f: 2000, q: 0.8 });
    whoosh(v, { t: 0.27, d: 0.25, f: 1800, f1: 500, g: 0.18 });
    jaw(v, T(v, 0.3), 50, 0.25, 0.35, 2);
  }, { prio: 2, cap: 2 }),
  'ability.brace': fx((v) => {
    speak(v, [{ c: 'h', v: 'u', p: [0, -2], d: 0.12 }], { role: 'tail' });
    sample(v, THUD, { t: 0.08, g: 0.6, rate: 0.7 });
    thump(v, { t: 0.08, f: 100, f1: 50, d: 0.2, g: 0.35 });
    sample(v, CREAK, { t: 0.15, g: 0.2, rate: 0.7 });
  }, { prio: 2, cap: 2 }),
  'ability.mark': fx((v) => {
    tone(v, { f: 3000, f1: 4500, d: 0.06, g: 0.05, wave: 'whistle' });
    chime(v, { t: 0.05, f: mtof(93), d: 0.7, g: 0.12, bright: 0.5 });
  }, { prio: 2, cap: 3, vary: 0 }),
  'ability.mend': fx((v) => {
    sample(v, STROKE, { g: 0.35 });
    [74, 78, 81].forEach((m, i) => chime(v, { t: 0.15 + i * 0.08, f: mtof(m + 12), d: 0.5, g: 0.06 }));
  }, { prio: 2, cap: 2, rev: 0.2, vary: 0 }),
  'super.reel': fx((v) => {
    let t = 0, gap = 0.07;
    for (let k = 0; k < 18 && t < 0.9; k++, t += gap, gap = Math.max(0.025, gap * 0.88)) sample(v, TICK, { t, g: 0.25, rate: 0.8 + k * 0.04 });
    whoosh(v, { d: 1, f: 300, f1: 2000, g: 0.15 });
    tone(v, { t: 0.95, f: 160, f1: 600, gd: 0.15, d: 0.5, g: 0.14, type: 'triangle', vib: [14, 90, 0.1] });
    sample(v, THUD, { t: 0.95, g: 0.5, rate: 1.1 });
  }, { prio: 3, cap: 1, rev: 0.2, duck: [0.3, 1.2] }),
  'super.slam': fx((v) => {
    whoosh(v, { d: 0.45, f: 200, f1: 1400, g: 0.22 });
    sample(v, THUD, { t: 0.42, g: 0.95, rate: 0.5 });
    thump(v, { t: 0.42, f: 90, f1: 30, gd: 0.35, d: 0.7, g: 0.7 });
    sample(v, CRUNCH, { t: 0.43, g: 0.5, rate: 0.7 });
    noise(v, { t: 0.43, d: 1, g: 0.2, color: 'pink', type: 'lowpass', f: 1800, f1: 300 });
    for (let i = 0; i < 6; i++) sample(v, TICK, { t: 0.5 + rand(0, 0.7), g: rand(0.05, 0.15), rate: rand(0.5, 0.8) });
    jaw(v, T(v, 0.5), 38, 0.3, 0.6, 3);
  }, { prio: 3, cap: 1, ref: 12, rev: 0.22, duck: [0.45, 1.2] }),
  // Quick Draw plays on the sting bus: it stays crisp while the world slows down around it
  'super.quickdraw.start': st((v) => {
    sample(v, BELL, { g: 0.5, rate: 0.42 });
    whoosh(v, { d: 0.7, f: 2500, f1: 200, g: 0.2 });
    tone(v, { f: 600, f1: 150, gd: 0.7, d: 0.8, g: 0.08, type: 'triangle' });
    const m = lead(v, 'whistle', 2.2);
    m.note(T(v, 0.4), 81, 0.35, 0.6, { scoop: -100 });
    m.note(T(v, 0.8), 86, 0.9, 0.6, { scoop: -150, vib: 30 });
  }, { duck: [0.5, 1.8] }),
  'super.quickdraw.mark': st((v) => {
    sample(v, TICK, { g: 0.35, rate: 1.2 });
    chime(v, { f: mtof(88), d: 0.5, g: 0.14, bright: 0.5 });
  }, { cap: 4, rev: 0.2, duck: null }),
  'super.quickdraw.fire': st((v) => {
    noise(v, { d: 0.06, g: 0.55, type: 'lowpass', f: 3500 });
    thump(v, { f: 300, f1: 80, gd: 0.05, d: 0.12, g: 0.5 });
    tone(v, { t: 0.03, f: rand(2600, 3200), f1: rand(900, 1300), gd: 0.35, d: 0.4, g: 0.06, wave: 'whistle' });
  }, { cap: 4, rev: 0.3, vary: 0.4, duck: [0.25, 0.4] }),
  'super.bomb': fx((v) => {
    sample(v, POP, { g: 0.25, rate: 0.7 });
    sample(v, SIZZLE, { g: 0.3, d: 0.7 });
    tone(v, { t: 0.05, f: 500, f1: 1400, gd: 0.6, d: 0.65, g: 0.06, wave: 'whistle', shape: 'hold', r: 0.1 });
    whoosh(v, { t: 0.1, d: 0.5, f: 500, f1: 1500, g: 0.12 });
  }, { prio: 3, cap: 1 }),
  'hold.tick': ui((v) => {
    sample(v, TICK, { g: 0.3 });
    sample(v, BLOCK, { arg: 'hi', g: 0.08, rate: 1.4 });
  }, { prio: 2, cap: 4, vary: 0 }),
  'hold.win': st((v) => {
    strum(v, T(v, 0), 'guitar', [50, 57, 62, 66, 69], 0.55, 1, 1.5);
    pluck(v, T(v, 0), 'bass', 38, 0.6, 1.2);
    perc(v, T(v, 0), 'kick', 0.6);
    perc(v, T(v, 0), 'clap', 0.4);
    const m = lead(v, 'whistle', 1.6);
    m.note(T(v, 0.05), 81, 0.18, 0.6);
    m.note(T(v, 0.25), 86, 0.8, 0.65, { vib: 22 });
    bell(v, T(v, 0.25), 93, 0.15, 1.2);
  }, { duck: [0.5, 1.4] }),
  'hold.lose': st((v) => {
    pluck(v, T(v, 0), 'guitar', 57, 0.45, 0.5);
    pluck(v, T(v, 0.25), 'guitar', 53, 0.45, 0.9);
    pluck(v, T(v, 0.25), 'bass', 38, 0.5, 0.9);
    perc(v, T(v, 0.25), 'tom', 0.5);
  }, { duck: [0.4, 1.1] }),
  // "Draw!": the bell tolls, a whip cracks, the whistle calls, the band kicks in
  'showdown.start': st((v) => {
    sample(v, BELL, { g: 0.45, rate: 0.42 });
    noise(v, { t: 0.5, d: 0.03, g: 0.5, type: 'highpass', f: 1500 });
    const m = lead(v, 'whistle', 2.5);
    m.note(T(v, 0.6), 74, 0.25, 0.6, { scoop: -120 });
    m.note(T(v, 0.9), 81, 0.25, 0.6, { scoop: -120 });
    m.note(T(v, 1.2), 86, 0.9, 0.7, { scoop: -150, vib: 30 });
    [1.2, 1.3, 1.4, 1.5].forEach((t, i) => perc(v, T(v, t), 'tom', 0.4 + i * 0.1));
    strum(v, T(v, 1.6), 'guitar', [38, 45, 50, 53, 57, 62], 0.7, 1, 1.5);
    pluck(v, T(v, 1.6), 'bass', 38, 0.7, 1.5);
    perc(v, T(v, 1.6), 'kick', 0.8);
    perc(v, T(v, 1.6), 'clap', 0.5);
  }, { duck: [0.6, 2.4] }),
  'showdown.win': st((v) => {
    const sd = 0.1, t0 = T(v, 0);
    motif(v, t0, sd, 'whistle', 74, 'major', 96, 124, 0.8, { last: 10, vib: 26 });
    motif(v, t0, sd, 'harp', 62, 'major', 96, 124, 0.4, { last: 10 });
    [[0, [43, 50, 55, 59, 62]], [0.8, [45, 52, 57, 61, 64]], [1.6, [38, 45, 50, 54, 57, 62]]].forEach(([t, ch], i) => {
      strum(v, T(v, t), 'guitar', ch, i === 2 ? 0.75 : 0.55, 1, i === 2 ? 2.4 : 0.75);
      pluck(v, T(v, t), 'bass', ch[0] < 40 ? ch[0] : ch[0] - 5, 0.65, i === 2 ? 2 : 0.7);
      perc(v, T(v, t), 'kick', 0.7);
    });
    perc(v, T(v, 1.6), 'clap', 0.5);
    bell(v, T(v, 1.62), 86, 0.15, 1.8);
    speak(v, LINES.cheer(), { t: 1.75, g: 0.55, role: 'tail' });
    speak(v, LINES.cheer(), { t: 1.85, g: 0.5, role: 'tongue' });
  }, { duck: [0.6, 3.4] }),
  'showdown.lose': st((v) => {
    const m = lead(v, 'harp', 3.4);
    [[0, 65, 0.4], [0.45, 64, 0.4], [0.9, 63, 0.4], [1.35, 62, 1.5]].forEach(([t, n, d], i) => m.note(T(v, t), n, d, 0.7, { scoop: -80, vib: i === 3 ? 0.45 : 0.1 }));
    [0, 0.45, 0.9].forEach((t) => perc(v, T(v, t), 'tom', 0.35));
    pluck(v, T(v, 1.35), 'bass', 38, 0.6, 1.5);
    jaw(v, T(v, 1.4), 38, 0.35, 1.4, 2);
  }, { duck: [0.6, 3.2] }),

  // -------------------------------------------------------------------------------- boss
  'boss.crow': fx((v) => {
    crow(v, 0.6, 0.42);
    crow(v, 0.302, 0.2);
    noise(v, { d: 1.3, g: 0.06, color: 'brown', type: 'lowpass', f: 400, shape: 'swell' });
  }, { prio: 3, cap: 1, ref: 26, max: 90, cull: 200, rev: 0.4, duck: [0.45, 1.5], vary: 0.15 }),
  'boss.stomp': fx((v) => {
    sample(v, THUD, { g: 0.9, rate: 0.5 });
    thump(v, { f: 70, f1: 32, gd: 0.25, d: 0.45, g: 0.7 });
    sample(v, CRUNCH, { g: 0.3, rate: 0.6 });
    for (let i = 0; i < 4; i++) sample(v, TICK, { t: rand(0.05, 0.4), g: 0.08, rate: rand(0.5, 0.7) });
  }, { prio: 2, cap: 3, ref: 20, max: 80, cull: 180 }),
  'boss.charge': fx((v) => {
    for (let k = 0; k < 4; k++) sample(v, GRAVEL, { t: k * 0.1, g: 0.3, d: 0.08, loop: true, type: 'bandpass', f: 1500, q: 0.8 });
    squawk(v, { t: 0.15, d: 0.5, g: 0.35, path: [[0, 500], [0.2, 750], [0.5, 650]], formants: [[1000, 3, 1], [2000, 4, 0.6]], rough: [40, 0.6], noise: 0.3 });
    whoosh(v, { t: 0.3, d: 0.8, f: 200, f1: 1200, g: 0.25 });
    for (let k = 0; k < 4; k++) sample(v, THUD, { t: 0.4 + k * 0.17, g: 0.4, rate: 0.6 });
  }, { prio: 3, cap: 1, ref: 20, max: 80, cull: 180, duck: [0.25, 1] }),
  'boss.wind': fx((v) => {
    noise(v, { d: 1.6, g: 0.4, color: 'pink', type: 'bandpass', f: 300, f1: 1400, fd: 0.8, q: 0.8, shape: 'swell' });
    noise(v, { t: 0.2, d: 1.2, g: 0.12, type: 'bandpass', f: 1800, f1: 900, q: 6, shape: 'swell' });
    for (let k = 0; k < 3; k++) noise(v, { t: k * 0.35, d: 0.25, g: 0.3, color: 'pink', type: 'lowpass', f: 600, a: 0.05, shape: 'swell' });
  }, { prio: 2, cap: 1, ref: 20, max: 80, cull: 180 }),
  'boss.feather': fx((v) => {
    for (let k = 0, t = 0; k < 5; k++, t += rand(0.05, 0.08)) noise(v, { t, d: 0.12, g: 0.2, type: 'bandpass', f: rand(2500, 3500), f1: rand(900, 1300), q: 2.5 });
  }, { cap: 3, ref: 14 }),
  'boss.hurt': fx((v) => {
    squawk(v, { d: 0.35, g: 0.45, path: [[0, 650], [0.05, 900], [0.35, 480]], formants: [[1000, 3, 1], [2100, 4, 0.6], [3200, 5, 0.3]], rough: [42, 0.7], noise: 0.4 });
    sample(v, THUD, { g: 0.6, rate: 0.7 });
    feathers(v, 0.05, 0.25);
  }, { prio: 3, cap: 2, ref: 22, max: 80, cull: 180 }),
  'boss.phase': fx((v) => {
    whoosh(v, { d: 0.8, f: 150, f1: 2000, g: 0.22 });
    squawk(v, { t: 0.1, d: 0.5, g: 0.3, path: [[0, 420], [0.15, 600], [0.5, 380]], formants: [[900, 3, 1], [1900, 4, 0.5]], rough: [38, 0.7], noise: 0.3 });
    thump(v, { t: 0.75, f: 80, f1: 30, gd: 0.4, d: 0.9, g: 0.6 });
    perc(v, T(v, 0.75), 'tom', 0.8);
    perc(v, T(v, 0.75), 'kick', 0.8);
    for (const m of [38, 39, 44]) piano(v, T(v, 0.75), m, 0.55);
    pad(v, T(v, 0.75), [50, 51, 57, 62], 1.6, 0.25, { a: 0.05, r: 0.8, trem: 0.6, tremHz: 9, lp: 2600 });
  }, { prio: 3, cap: 1, ref: 30, max: 100, cull: 220, rev: 0.3, duck: [0.55, 2], vary: 0 }),
  'boss.shriek': fx((v) => {
    squawk(v, { d: 0.9, g: 0.4, path: [[0, 1400], [0.1, 2300], [0.6, 2100], [0.9, 1500]], formants: [[2500, 3, 1], [4000, 4, 0.6], [1500, 3, 0.4]], rough: [70, 0.5], jitter: [13, 120], noise: 0.5, a: 0.02, r: 0.2 });
  }, { prio: 3, cap: 1, ref: 26, max: 90, cull: 200, duck: [0.3, 1] }),
  'boss.down': fx((v) => {
    squawk(v, { d: 1.4, g: 0.4, path: [[0, 700], [0.2, 820], [1.4, 260]], formants: [[1000, 3, 1], [2000, 4, 0.5]], rough: [35, 0.6], jitter: [7, 30], noise: 0.25, a: 0.02, r: 0.4 });
    sample(v, THUD, { t: 1.45, g: 0.95, rate: 0.45 });
    thump(v, { t: 1.45, f: 75, f1: 28, gd: 0.4, d: 0.9, g: 0.7 });
    sample(v, CRUNCH, { t: 1.46, g: 0.4, rate: 0.6 });
    noise(v, { t: 1.46, d: 1.2, g: 0.18, color: 'pink', type: 'lowpass', f: 1500, f1: 300 });
    for (let k = 0; k < 5; k++) sample(v, FLUTTER, { t: 1.6 + rand(0, 1.4), g: 0.12, rate: rand(0.5, 0.8) });
    bell(v, T(v, 2.4), 86, 0.12, 1.5);
  }, { prio: 3, cap: 1, ref: 30, max: 100, cull: 220, rev: 0.35, duck: [0.6, 2.8], vary: 0 }),

  // ---------------------------------------------------------------------------- campfire
  'camp.sit': fx((v) => {
    noise(v, { d: 0.25, g: 0.1, color: 'pink', type: 'bandpass', f: 1400, q: 0.7, shape: 'swell' });
    sample(v, KNOCK, { t: 0.18, g: 0.35, rate: 0.75 });
    sample(v, CREAK, { t: 0.2, g: 0.15, rate: 0.8 });
  }, { cap: 3, ref: 6 }),
  'camp.accuse': st((v) => {
    for (const [m, g] of [[38, 0.6], [39, 0.5], [50, 0.4]]) piano(v, T(v, 0), m, g);
    perc(v, T(v, 0), 'tom', 0.7);
    pluck(v, T(v, 0), 'twang', 50, 0.6, 0.3);
    pluck(v, T(v, 0.32), 'twang', 51, 0.6, 1.2, { bend: -100, bendT: 0.2 });
    piano(v, T(v, 0.32), 39, 0.6);
    perc(v, T(v, 0.32), 'tom', 0.8);
    pad(v, T(v, 0.35), [62, 63, 69], 1.2, 0.18, { trem: 0.7, tremHz: 10, lp: 2500, a: 0.1 });
  }, { duck: [0.55, 1.8] }),
  'camp.vote_cast': ui((v) => {
    sample(v, KNOCK, { g: 0.35, rate: 1.1 });
    sample(v, BLOCK, { arg: 'lo', t: 0.01, g: 0.15 });
    sample(v, PAPER, { t: 0.03, g: 0.15 });
  }),
  'camp.verdict_out': st((v) => {
    for (let k = 0; k < 10; k++) perc(v, T(v, k * 0.07), 'tom', 0.2 + k * 0.05);
    sample(v, CLANG, { t: 0.72, g: 0.4, rate: 0.5 });
    thump(v, { t: 0.72, f: 90, f1: 40, d: 0.6, g: 0.4 });
    [69, 65, 62].forEach((m, i) => pluck(v, T(v, 0.75 + i * 0.28), 'guitar', m, 0.5, 0.6));
    pad(v, T(v, 0.75), [50, 53, 57], 1.6, 0.2, { lp: 1400 });
    pluck(v, T(v, 0.75), 'bass', 38, 0.6, 1.5);
  }, { duck: [0.6, 2.4] }),
  'camp.verdict_safe': st((v) => {
    for (let k = 0; k < 8; k++) perc(v, T(v, k * 0.07), 'brush', 0.2 + k * 0.04);
    strum(v, T(v, 0.6), 'guitar', [50, 57, 62, 66], 0.5, 1, 1.5);
    const m = lead(v, 'harp', 2.3);
    m.note(T(v, 0.6), 69, 0.3, 0.55, { hold: true });
    m.note(T(v, 0.9), 74, 0.9, 0.55, { slur: true, vib: 0.25 });
    noise(v, { t: 0.55, d: 0.6, g: 0.05, color: 'pink', type: 'bandpass', f: 800, q: 0.6, shape: 'swell' });
  }, { duck: [0.5, 2] }),
  'camp.reveal_cuckoo': st((v) => {
    const m = lead(v, 'whistle', 1.6);
    m.note(T(v, 0), 86, 0.35, 0.55, { scoop: -60 });
    m.note(T(v, 0.45), 82, 0.6, 0.5, { vib: 22 });
    for (const [n, g] of [[38, 0.65], [39, 0.55], [45, 0.5]]) piano(v, T(v, 1.1), n, g);
    perc(v, T(v, 1.1), 'tom', 0.8);
    perc(v, T(v, 1.1), 'kick', 0.7);
    pad(v, T(v, 1.1), [50, 51, 57, 63], 1.6, 0.22, { trem: 0.6, tremHz: 8, lp: 2200, a: 0.05 });
    sample(v, BELL, { t: 1.1, g: 0.3, rate: 0.5 });
    jaw(v, T(v, 1.7), 38, 0.35, 0.8, 3);
  }, { duck: [0.6, 3] }),
  // a Lone Ranger revealed: the posse threw out one of its own, so a deflated "wah-wah"
  'camp.reveal_ranger': st((v) => {
    perc(v, T(v, 0), 'tom', 0.6);
    strum(v, T(v, 0), 'guitar', [50, 57, 62, 66], 0.45, 1, 0.8);
    const m = lead(v, 'harp', 2.4);
    m.note(T(v, 0.5), 64, 0.4, 0.6, { scoop: -90 });
    m.note(T(v, 0.95), 63, 1.0, 0.6, { scoop: -90, vib: 0.4 });
    noise(v, { t: 0.4, d: 0.5, g: 0.06, color: 'pink', type: 'bandpass', f: 1200, f1: 600, q: 0.7 });
    pluck(v, T(v, 0.95), 'bass', 39, 0.5, 1.2);
  }, { duck: [0.55, 2.2] }),
  'camp.poll_open': ui((v) => {
    jaw(v, T(v, 0), 50, 0.25, 0.4, 2);
    [74, 78, 81].forEach((m, i) => pluck(v, T(v, 0.05 + i * 0.12), 'banjo', m, 0.4, 0.2));
    pluck(v, T(v, 0.41), 'banjo', 83, 0.5, 0.6);
    perc(v, T(v, 0.41), 'blockHi', 0.3);
  }, { prio: 2, vary: 0 }),
  'camp.poll_result': ui((v) => {
    for (let k = 0; k < 6; k++) perc(v, T(v, k * 0.06), 'brush', 0.15 + k * 0.05);
    strum(v, T(v, 0.4), 'banjo', [62, 66, 69, 74], 0.5, 1, 1);
    bell(v, T(v, 0.42), 86, 0.14, 1);
    bell(v, T(v, 0.42), 90, 0.1, 1);
  }, { prio: 2, vary: 0 }),

  // ------------------------------------------------------------------------------ emotes
  ...Object.fromEntries(Object.keys(LINES).map((k) => [`emote.${k}`, emote(k)])),

  // ------------------------------------------------------------------------------ stings
  // All in D, built on the leitmotif so they sit inside the score.
  'sting.day': st((v) => {
    const t0 = T(v, 0), sd = 0.125;
    motif(v, t0, sd, 'whistle', 74, 'major', 0, 21, 0.75, { last: 8, vib: 22 });
    [[0, [50, 57, 62, 66]], [1, [43, 50, 55, 59, 62]], [2, [45, 52, 57, 61, 64]], [2.5, [50, 57, 62, 66, 69]]].forEach(([t, ch], i) => {
      strum(v, t0 + t, 'guitar', ch, i === 3 ? 0.55 : 0.42, 1, i === 3 ? 1.4 : 0.9);
      pluck(v, t0 + t, 'bass', [38, 43, 45, 38][i], 0.55, i === 3 ? 1.3 : 0.9);
    });
    for (let k = 0; k < 10; k++) perc(v, t0 + k * 0.25, 'shaker', k % 2 ? 0.15 : 0.25);
    bell(v, t0 + 2.5, 86, 0.12, 1.5);
  }, { duck: [0.6, 3.6] }),
  'sting.dusk': st((v) => {
    const t0 = T(v, 0), sd = 0.16;
    motif(v, t0, sd, 'harp', 62, 'major', 32, 49, 0.6, { last: 9, vib: 0.3 });
    pad(v, t0, [55, 59, 62, 67], 2.6, 0.14, { lp: 1300, a: 0.6, r: 1 });
    pad(v, t0 + 2.56, [50, 54, 57, 62], 1.8, 0.14, { lp: 1200, a: 0.4, r: 1.2 });
    [0, 0.64, 1.28, 1.92].forEach((t, i) => pluck(v, t0 + t, 'guitar', [43, 50, 55, 59][i], 0.35, 1.2));
    pluck(v, t0 + 2.56, 'guitar', 38, 0.4, 2);
  }, { duck: [0.55, 4] }),
  'sting.nightfall': st((v) => {
    const t0 = T(v, 0);
    pad(v, t0, [50, 53, 57, 62], 3.6, 0.18, { lp: 1000, a: 1, r: 1.5 });
    motif(v, t0 + 0.3, 0.2, 'whistle', 74, 'minor', 0, 16, 0.5, { last: 12, vib: 18 });
    [0.3, 1.5, 2.7].forEach((t, i) => bell(v, t0 + t, [86, 81, 77][i], 0.12, 2));
    perc(v, t0 + 0.3, 'tom', 0.35);
    pluck(v, t0 + 0.3, 'bass', 38, 0.5, 3);
  }, { duck: [0.55, 4.2] }),
  'sting.smooth_ride': st((v) => {
    const t0 = T(v, 0), sd = 0.09, seq = [86, 74, 78, 86, 74, 81, 86, 78];
    seq.forEach((m, i) => pluck(v, t0 + i * sd, 'banjo', m, i % 4 === 0 ? 0.5 : 0.38, 0.25));
    strum(v, t0, 'guitar', [50, 57, 62, 66], 0.4, 1, 0.8);
    strum(v, t0 + 0.72, 'guitar', [50, 57, 62, 66, 69], 0.5, 1, 1.2);
    bell(v, t0 + 0.72, 93, 0.15, 1.2);
    bell(v, t0 + 0.81, 98, 0.12, 1.2);
    tone(v, { t: 0.72, f: mtof(86), f1: mtof(93), gd: 0.12, d: 0.3, g: 0.08, wave: 'whistle' });
  }, { duck: [0.5, 2] }),
  'sting.photo_bonus': st((v) => {
    const t0 = T(v, 0);
    sample(v, SHUTTER, { g: 0.45 });
    [74, 78, 81, 86, 90].forEach((m, i) => bell(v, t0 + 0.15 + i * 0.07, m + 12, 0.14, 1));
    strum(v, t0 + 0.15, 'guitar', [50, 57, 62, 66, 69], 0.45, 1, 1.2);
    noise(v, { t: 0.15, d: 0.8, g: 0.04, type: 'highpass', f: 7000, shape: 'swell' });
  }, { duck: [0.5, 2] }),
  'sting.spotted': st((v) => {
    const t0 = T(v, 0);
    for (const [m, g] of [[26, 0.5], [38, 0.6], [39, 0.55], [45, 0.45]]) piano(v, t0, m, g);
    perc(v, t0, 'tom', 0.8);
    perc(v, t0, 'kick', 0.6);
    pad(v, t0 + 0.02, [62, 63, 69, 74], 1.4, 0.24, { a: 0.03, r: 0.5, trem: 0.85, tremHz: 12, lp: 3500 });
    pluck(v, t0 + 0.1, 'twang', 62, 0.5, 1, { bend: -200, bendT: 0.25 });
    tone(v, { t: 0.12, f: mtof(81), f1: mtof(87), gd: 0.5, d: 0.6, g: 0.06, wave: 'whistle' });
  }, { duck: [0.65, 1.5] }),
  'sting.victory': st((v) => {
    const t0 = T(v, 0), sd = 0.11;
    motif(v, t0, sd, 'whistle', 74, 'major', 80, 124, 0.8, { last: 14, vib: 26 });
    motif(v, t0, sd, 'harp', 62, 'major', 80, 124, 0.38, { last: 14 });
    const chords = [[0, [50, 57, 62, 66]], [0.88, [43, 50, 55, 59, 62]], [1.76, [43, 50, 55, 59, 62]], [2.64, [45, 52, 57, 61, 64]], [3.52, [38, 45, 50, 54, 57, 62]]];
    chords.forEach(([t, ch], i) => {
      const fin = i === chords.length - 1;
      strum(v, t0 + t, 'guitar', ch, fin ? 0.75 : 0.5, 1, fin ? 2.6 : 0.8);
      if (i % 2 === 1) strum(v, t0 + t + 0.44, 'guitar', ch.slice(2), 0.3, -1, 0.4); // a light upstroke
      pluck(v, t0 + t, 'bass', fin ? 38 : ch[0] < 44 ? ch[0] : ch[0] - 12, 0.65, fin ? 2.4 : 0.8);
      perc(v, t0 + t, 'kick', 0.7);
      if (!fin) perc(v, t0 + t + 0.44, 'clap', 0.4);
    });
    roll8(v, t0 + 1.76, 1.76, 0.11);
    bell(v, t0 + 3.52, 86, 0.16, 2);
    bell(v, t0 + 3.52, 90, 0.12, 2);
  }, { duck: [0.7, 5.2] }),
  'sting.defeat': st((v) => {
    const t0 = T(v, 0), m = lead(v, 'harp', 4);
    [[0, 65], [0.5, 64], [1.0, 63]].forEach(([t, n]) => m.note(t0 + t, n, 0.42, 0.7, { scoop: -80 }));
    m.note(t0 + 1.5, 62, 1.6, 0.75, { scoop: -80, vib: 0.45 });
    [0, 0.5, 1].forEach((t) => perc(v, t0 + t, 'tom', 0.3));
    pluck(v, t0 + 1.5, 'bass', 38, 0.6, 2);
    jaw(v, t0 + 1.55, 38, 0.35, 1.6, 2);
  }, { duck: [0.7, 3.8] }),
  'sting.cuckoo_wins': st((v) => {
    const t0 = T(v, 0), m = lead(v, 'whistle', 2.8);
    m.note(t0, 86, 0.35, 0.55, { scoop: -60 });
    m.note(t0 + 0.45, 82, 0.6, 0.5, { vib: 20 });
    m.note(t0 + 1.35, 86, 0.3, 0.4, { scoop: -60 });
    m.note(t0 + 1.75, 82, 0.7, 0.35, { vib: 20 });
    pad(v, t0, [38, 50, 51, 57], 3.4, 0.22, { lp: 900, a: 0.8, r: 1.2 });
    for (const [n, g] of [[26, 0.5], [38, 0.55], [39, 0.5]]) piano(v, t0 + 2.6, n, g);
    jaw(v, t0 + 2.65, 38, 0.4, 1, 4);
    perc(v, t0 + 2.6, 'rattle', 0.5);
    sample(v, BELL, { t: 2.6, g: 0.3, rate: 0.45 });
  }, { duck: [0.7, 4.4] }),
  'sting.golden': st((v) => {
    const t0 = T(v, 0);
    [74, 78, 81, 85, 88, 93, 97].forEach((m, i) => bell(v, t0 + i * 0.08, m + 12, 0.13, 2));
    pad(v, t0 + 0.1, [62, 69, 74, 78, 81], 3.2, 0.2, { lp: 4000, a: 0.8, r: 1.4, wave: 'soft' });
    motif(v, t0 + 0.6, 0.14, 'whistle', 86, 'major', 0, 16, 0.55, { last: 12, vib: 24 });
    sample(v, TAMB, { t: 0.6, g: 0.2, rate: 1.2 });
    noise(v, { t: 0.1, d: 2.5, g: 0.04, type: 'highpass', f: 8000, shape: 'swell' });
  }, { duck: [0.6, 4] }),
};

/** A bright banjo forward roll for n seconds (victory fills). */
function roll8(v, t0, dur, sd) {
  const seq = [86, 74, 78, 86, 74, 81, 86, 78];
  for (let i = 0; i * sd < dur; i++) pluck(v, t0 + i * sd, 'banjo', seq[i % 8], i % 4 === 0 ? 0.32 : 0.24, sd * 2);
}

// ------------------------------------------------------------------------------- the mix
// Level trims from measurement (tools/audio-check.mjs and docs/AUDIO.md). The egg crack and its
// bigger sibling, the smash, are the world sounds meant to reach the limiter; big impacts and
// alarms peak a little under them, stings about 6 dB under (they also duck the score), footsteps
// and UI well below. The handful above 1 lift the quietest textures so they read at all.
const TRIM = {
  'showdown.win': 0.28, 'sting.victory': 0.29, 'showdown.start': 0.3, whistle: 0.35, 'camp.reveal_cuckoo': 0.35,
  'sting.day': 0.37, 'sting.defeat': 0.41, 'showdown.lose': 0.44, 'hold.win': 0.45, 'sting.spotted': 0.46,
  'super.quickdraw.start': 0.48, 'plane.crash': 0.49, 'boss.phase': 0.45, 'sting.dusk': 0.5, 'sting.golden': 0.51,
  'camp.accuse': 0.54, 'boss.stomp': 0.55, 'sting.nightfall': 0.55, 'sting.cuckoo_wins': 0.55, 'buggy.crash': 0.56,
  'step.plank': 0.58, 'super.slam': 0.59, 'boss.down': 0.63, 'camp.reveal_ranger': 0.63, 'camp.verdict_safe': 0.64,
  'ui.reveal': 0.65, land: 0.65, 'step.rock': 0.72, 'ui.phase': 0.77, 'paint.bomb': 0.77, 'crate.cracked': 0.77,
  'bird.spot': 0.77, 'step.road': 0.79, 'step.mud': 0.79, 'step.water': 0.8, 'egg.golden_crack': 0.81,
  'camp.poll_result': 0.81, 'camp.verdict_out': 0.82, 'step.salt': 0.87, 'hold.lose': 0.87, 'step.forest': 0.88,
  'step.grass': 0.89, 'step.sand': 0.94, 'buggy.splash': 0.94,
  'ui.hover': 1.15, swim: 1.15, recover: 1.2, 'egg.toss': 1.4, 'boss.feather': 1.45, 'horse.snort': 1.3,
  'crate.swap': 1.5, 'crate.straw': 1.9, 'pebble.throw': 2.2,
};
for (const [name, g] of Object.entries(TRIM)) SFX[name].level = (SFX[name].level ?? 1) * g;

export const SOUND_NAMES = Object.keys(SFX);

/** First in the background queue after unlock (ready within a few frames): the egg crack is never late. */
export const CRITICAL = [[CRACK], [GOO], [CLINK], [THUD]];

/** Assets rendered in the background after unlock, so first plays rarely have to wait for one. */
export function warmList() {
  const list = [], seen = new Set();
  const add = (def, arg, upto) => { const k = `${def.key}:${arg}`; if (!seen.has(k)) { seen.add(k); list.push([def, arg, upto]); } };
  // the crack and its family first: they must never wait
  for (const d of [CRACK, GOO, CLINK, SPLAT, THUD, KNOCK, TICK, CREAK]) add(d);
  // what loops start with (they wait a frame or two for these rather than render on the spot)
  for (const d of [PUTTER, GRAVEL, RADIAL, STROKE, BELL, TAMB, POP]) add(d);
  for (const k of ['soft', 'hard', 'wood', 'water']) add(HOOF, k);
  // One variant of a plucked note every 3 semitones: a sting played before its exact notes exist
  // borrows a neighbour at most a semitone away (the exact note then renders for next time).
  for (const [inst, lo, hi] of [['guitar', 38, 74], ['banjo', 62, 88], ['bass', 33, 50], ['twang', 50, 65]]) {
    for (let m = lo; m <= hi; m += 3) add(KSNOTE, `${inst}:${m}`, 1);
  }
  for (const m of [26, 38, 39, 44, 45, 50]) add(PIANO, m, 1);
  for (const R of Object.values(SFX)) for (const [d, a] of R.warm || []) add(d, a);
  for (const d of [CRUNCH, PAPER, SHUTTER, SPLASH, FLUTTER, SIZZLE]) add(d);
  add(CLANG); add(CLANG, 'tin'); add(BLOCK, 'hi'); add(BLOCK, 'lo');
  for (const [d, a] of DRUM_ASSETS) add(d, a, 1); // stings hit drums too
  return list;
}
