// The score. One leitmotif ("The Ballad of Chroma Gulch") restated per game state in a different
// arrangement, mode and tempo; a 16th-note sequencer scheduled ahead from update(); and
// bar- or beat-quantised crossfades between states.
//
// Every note is a one-shot with a finite envelope, and each arrangement plays through its own
// fader, so a state change can never leave a hung note: the old arrangement stops generating,
// fades out over about a beat and is disposed once its tails have rung out.
import { pluck, strum, piano, perc, jaw, pad, bell, Mono, DRUM_ASSETS } from './instruments.js';
import { KSNOTE, PIANO } from './renders.js';
import { clamp, fin, smooth, rand, pick, chance } from './util.js';

const LOOK = 0.15; // seconds of lookahead
export const MUSIC_STATES = ['silence', 'menu', 'lobby', 'intro', 'trail', 'raid', 'alarm', 'showdown', 'campfire', 'vote', 'boss', 'getaway', 'victory', 'defeat'];

const MODES = { major: [0, 2, 4, 5, 7, 9, 11], minor: [0, 2, 3, 5, 7, 8, 10], phryg: [0, 1, 4, 5, 7, 8, 10] };
/** Semitones above the tonic for a scale degree (0 = tonic, 7 = octave, negative = below). */
export function degree(mode, d) {
  const o = Math.floor(d / 7);
  return MODES[mode][d - o * 7] + 12 * o;
}

// The leitmotif, 8 bars of 16ths: [step, degree, length, slurs-into-next]. Bars 1-2 are the
// call (tonic, a leap of a fifth, a climb to the octave), 3-4 the lonesome falling answer,
// 5-8 the rise that ends on the high tonic. Mode-agnostic: major for the trail, minor for the
// showdown, Phrygian dominant for the boss.
export const THEME = [
  [0, 0, 6], [6, 4, 10],
  [16, 5, 2, 1], [18, 6, 2, 1], [20, 7, 4], [24, 6, 2, 1], [26, 4, 6],
  [32, 3, 6], [38, 2, 2, 1], [40, 1, 4], [44, 2, 2, 1], [46, 1, 2],
  [48, 0, 10], [60, -3, 4],
  [64, 0, 6], [70, 4, 6], [76, 5, 4],
  [80, 7, 6], [86, 6, 2, 1], [88, 5, 4], [92, 4, 4],
  [96, 3, 4], [100, 4, 4], [104, 5, 4], [108, 6, 4],
  [112, 7, 12],
];
const THEME_AT = new Map();
THEME.forEach((e, i) => {
  const prev = THEME[i - 1];
  THEME_AT.set(e[0], { d: e[1], len: e[2], hold: !!e[3], slur: !!(prev && prev[3] && prev[0] + prev[2] === e[0]) });
});

const TRIADS = { M: [0, 4, 7], m: [0, 3, 7], 7: [0, 4, 7, 10] };
// Two chords per bar for the 8-bar theme: [root semitones above the key, quality].
const PROGS = {
  major: [[0, 'M'], [0, 'M'], [9, 'm'], [9, 'm'], [5, 'M'], [7, 'M'], [0, 'M'], [0, 'M'], [0, 'M'], [0, 'M'], [9, 'm'], [9, 'm'], [5, 'M'], [7, '7'], [0, 'M'], [0, 'M']],
  minor: [[0, 'm'], [0, 'm'], [8, 'M'], [8, 'M'], [5, 'm'], [10, 'M'], [0, 'm'], [0, 'm'], [0, 'm'], [0, 'm'], [8, 'M'], [8, 'M'], [5, 'm'], [10, 'M'], [0, 'm'], [0, 'm']],
  phryg: [[0, 'M'], [0, 'M'], [5, 'm'], [5, 'm'], [10, 'm'], [0, 'M'], [0, 'M'], [0, 'M'], [0, 'M'], [0, 'M'], [5, 'm'], [5, 'm'], [10, 'm'], [0, 'M'], [0, 'M'], [0, 'M']],
};

// Channel strips: gain, pan, reverb send, echo send.
const MIX = {
  guitar: { g: 0.55, pan: -0.18, rev: 0.22 },
  bass: { g: 0.62, pan: 0, rev: 0.05 },
  banjo: { g: 0.34, pan: 0.3, rev: 0.16 },
  twang: { g: 0.4, pan: 0.12, rev: 0.28, echo: 0.2 },
  piano: { g: 0.36, pan: 0.22, rev: 0.18 },
  whistle: { g: 0.2, pan: 0.05, rev: 0.36, echo: 0.3 },
  harp: { g: 0.2, pan: -0.1, rev: 0.28, echo: 0.12 },
  pad: { g: 0.2, pan: 0, rev: 0.4 },
  bell: { g: 0.18, pan: 0.3, rev: 0.45, echo: 0.25 },
  jaw: { g: 0.32, pan: -0.25, rev: 0.12 },
  kick: { g: 0.55, pan: 0, rev: 0.04 },
  drums: { g: 0.3, pan: 0.15, rev: 0.12 },
  perc: { g: 0.2, pan: -0.28, rev: 0.12 },
};
const DRUM_LANE = { kick: 'kick', heart: 'kick', tom: 'kick', brush: 'drums', swish: 'drums', clap: 'drums', blockHi: 'drums', blockLo: 'drums', shaker: 'perc', tamb: 'perc', rattle: 'perc' };

// ------------------------------------------------------------------------ pattern helpers
/** Travis-style fingerpicking: alternating thumb bass on the beats, fingers rolling on the "and"s. */
function travis(A, inst, vel) {
  if (A.pos % 2) return;
  const e = A.pos >> 1, up = A.chordTones(52, 70).slice(-3);
  if (e % 2 === 0) A.pk(inst, e % 4 === 0 ? A.root(40) : A.fifthLow(40), vel, 7);
  else A.pk(inst, up[[2, 1, 2, 0][e >> 1]] ?? up[up.length - 1], vel * 0.72, 6);
}
/** Banjo forward roll in 16ths over the current chord, with the high drone. */
function roll(A, vel) {
  const u = A.chordTones(60, 72), drone = A.key + 24;
  const seq = [drone, u[0], u[1], drone, u[0], u[2] ?? u[1], drone, u[1]];
  A.pk('banjo', seq[A.pos % 8], vel * (A.pos % 4 === 0 ? 1 : 0.75), 3);
}

// ------------------------------------------------------------------------- arrangements
// Each step(A) runs once per 16th; A.pos is 0..15 in the bar, A.bar counts bars from the start
// of the state, A.p holds the smoothed { intensity, danger }.
const ARR = {
  menu: {
    bpm: 82, swing: 0.12, mode: 'major', key: 50, level: 1.0, echo: 0.75,
    warm: { guitar: [40, 70], bass: [36, 52] },
    step(A) {
      const { pos } = A, ph = A.bar % 16;
      travis(A, 'guitar', 0.55);
      if (ph >= 4 && pos === 0) A.pk('bass', A.root(38), 0.6, 12);
      if (ph >= 4 && pos === 8 && chance(0.6)) A.pk('bass', A.fifth(38), 0.45, 6);
      if (ph >= 4 && pos === 0 && ph % 2 === 0) A.pd(A.chordTones(57, 69), 32, 0.16, { lp: 1600 });
      if (ph >= 4) A.th('whistle', 74, (ph - 4) * 16 + pos, 0.8);
      else A.th('harp', 62, ph * 16 + pos + 64, 0.45);
      if (ph >= 8 && pos % 2 === 0) A.dr('shaker', pos % 4 === 2 ? 0.3 : 0.2);
    },
  },

  lobby: {
    bpm: 104, swing: 0.2, mode: 'major', key: 50, level: 1.9, echo: 0.5,
    warm: { guitar: [50, 70], bass: [36, 52], piano: [50, 88] },
    step(A) {
      const { pos } = A, ph = A.bar % 16;
      if (pos === 0) A.pk('bass', A.root(38), 0.7, 3);
      if (pos === 8) A.pk('bass', A.fifth(38), 0.6, 3);
      if (pos === 4 || pos === 12) { A.st('guitar', A.chordTones(54, 67), 0.4, 1, 1.5); A.dr('brush', 0.45); }
      if (pos === 14 && ph % 4 === 3) A.st('guitar', A.chordTones(54, 67), 0.3, -1, 1);
      if (pos % 2 === 0) A.dr('shaker', pos % 4 === 2 ? 0.28 : 0.16);
      if (ph < 8 && (pos === 6 || pos === 14)) for (const m of A.chordTones(62, 74)) A.pn(m, 0.2, 2);
      if (ph >= 8) A.th('piano', 74, (ph - 8) * 16 + pos, 0.45, { oct2: true });
      if (ph % 8 === 7 && pos >= 8 && pos % 2 === 0) A.dr(pos % 4 ? 'blockLo' : 'blockHi', 0.35);
    },
  },

  intro: {
    bpm: 66, mode: 'minor', key: 50, level: 1.7, echo: 1,
    warm: { bass: [36, 52] },
    step(A) {
      const { pos } = A, ph = A.bar % 8;
      if (pos === 0 && ph % 2 === 0) A.pd([50, 57, 64, 65], 32, 0.22, { lp: 1100, a: 1.5, r: 2 });
      if (pos === 0 && ph % 4 === 0) A.pk('bass', 38, 0.55, 30);
      if (pos % 2 === 0 && chance(0.5)) A.bl(pick([74, 77, 81, 84, 86, 88]), rand(0.3, 0.45), 1.2);
      if (pos === 0) A.dr('heart', 0.45);
      if (ph >= 2 && ph < 4) A.th('whistle', 74, (ph - 2) * 16 + pos, 0.45);
      if (pos === 0 && ph === 6) A.dr('tom', 0.5);
    },
  },

  trail: {
    bpm: 80, push: 18, swing: 0.1, mode: 'major', key: 50, level: 1.4, echo: 0.75,
    lp: { guitar: [2200, 9000], banjo: [2500, 9000] },
    warm: { guitar: [40, 70], bass: [36, 52], banjo: [60, 74] },
    step(A) {
      const { pos } = A, i = A.p.intensity, ph = A.bar % 16;
      if (i < 0.75) travis(A, 'guitar', 0.5 + 0.15 * i);
      else {
        if (pos % 4 === 0) A.pk('guitar', pos % 8 === 0 ? A.root(40) : A.fifthLow(40), 0.6, 3);
        if (pos % 4 === 2) A.st('guitar', A.chordTones(52, 69), 0.42, pos % 8 === 2 ? 1 : -1, 2);
      }
      if (pos === 0) A.pk('bass', A.root(38), 0.55 + 0.2 * i, 7);
      if (pos === 8 && i > 0.15) A.pk('bass', A.fifth(38), 0.5, 5);
      if (i > 0.7 && (pos === 4 || pos === 12)) A.pk('bass', A.root(38) + (pos === 4 ? 12 : 7), 0.4, 3);
      if (pos === 0 && A.bar % 2 === 0) A.pd(A.chordTones(57, 69), 32, 0.12 + 0.06 * (1 - i), { lp: 1200 + 1500 * i });
      if (i > 0.3) {
        if (pos === 4 || pos === 12) A.dr('brush', 0.25 + 0.35 * i);
        if (pos % 2 === 0) A.dr('shaker', (0.1 + 0.2 * i) * (pos % 4 === 2 ? 1.3 : 1));
      }
      if (i > 0.55 && ph >= 8) roll(A, 0.25 + 0.3 * (i - 0.55));
      if (i > 0.85 && (pos === 0 || pos === 8 || pos === 14)) A.dr('kick', pos === 14 ? 0.35 : 0.6);
      if (ph >= 8) {
        A.th('whistle', 74, (ph - 8) * 16 + pos, 0.75);
        if (i > 0.75) A.th('harp', 62, (ph - 8) * 16 + pos, 0.5);
      } else if (ph >= 4 && i < 0.5) A.th('harp', 62, (ph - 4) * 16 + pos + 64, 0.35);
    },
  },

  raid: {
    bpm: 76, push: 14, pushBy: 'danger', mode: 'minor', key: 50, level: 1.7, echo: 0.5,
    warm: { banjo: [55, 66], guitar: [67, 78], bass: [36, 40], twang: [45, 64] },
    step(A) {
      const { pos } = A, dg = A.p.danger, ph = A.bar % 8, k = (A.bar % 2) * 16 + pos;
      const OST = { 0: 62, 3: 57, 6: 62, 8: 65, 11: 64, 14: 62, 16: 62, 19: 57, 22: 58, 24: 57, 27: 60, 30: 57 };
      const m = OST[k];
      if (m) {
        A.pk('banjo', m, 0.42 + 0.2 * dg, 2);
        if (dg > 0.45 && chance(0.5 + dg * 0.5)) A.pk('guitar', m + 12, 0.18 + 0.2 * dg, 2);
      }
      const hb = dg > 0.8 ? 4 : dg > 0.45 ? 8 : 16;
      if (pos % hb === 0) A.dr('heart', 0.4 + 0.5 * dg);
      if (pos === 0 && A.bar % 2 === 0) {
        A.pk('bass', 38, 0.55, 30);
        A.pd(dg > 0.55 ? [50, 57, 63, 65] : [50, 57, 65], 32, 0.14 + 0.16 * dg, { lp: 700 + 2800 * dg, trem: dg > 0.55 ? 0.5 : 0, tremHz: 6 + 6 * dg });
      }
      if (pos === 8 && dg > 0.25 && (A.bar % 2 === 1 || dg > 0.6)) A.dr('rattle', 0.3 + 0.4 * dg);
      if (dg > 0.6 && pos % 2 === 0) A.dr(pos % 4 ? 'blockLo' : 'blockHi', 0.12 + 0.25 * (dg - 0.6));
      if (dg < 0.65 && ph >= 4 && ph < 6) A.th('twang', 50, (ph - 4) * 16 + pos, 0.4);
    },
  },

  alarm: {
    bpm: 138, mode: 'phryg', key: 50, level: 0.95, urgent: true, echo: 0.5,
    warm: { bass: [38, 51], twang: [57, 70] },
    step(A) {
      const { pos } = A;
      if (pos % 4 === 0) A.dr('kick', 0.7);
      if (pos === 14) A.dr('tom', 0.5);
      if (pos === 4 || pos === 12) A.dr('clap', 0.55);
      A.dr('shaker', pos % 2 ? 0.14 : 0.26);
      if (pos % 2 === 0) A.pk('bass', pos % 8 === 6 ? 51 : 38, 0.6, 1.5);
      const mot = [62, 63, 62, 63, 62, 0, 57, 0][pos >> 1];
      if (pos % 2 === 0 && mot) A.pk('twang', mot + (A.bar % 4 >= 2 ? 5 : 0), 0.5, 1.5);
      if (pos === 0 && A.bar % 2 === 0) A.pd([62, 63, 69], 32, 0.2, { lp: 3000, trem: 0.8, tremHz: 12 });
    },
  },

  showdown: {
    bpm: 146, push: 14, mode: 'minor', key: 50, level: 1.1, urgent: true, echo: 0.75,
    lp: { guitar: [2000, 9000] },
    warm: { guitar: [50, 66], bass: [36, 52], twang: [57, 76], banjo: [60, 74] },
    step(A) {
      const { pos } = A, i = A.p.intensity, ph = A.bar % 16, b = pos % 4;
      if (pos === 0 || pos === 8) A.dr('kick', 0.75);
      if (i > 0.6 && (pos === 3 || pos === 11 || pos === 14)) A.dr('kick', 0.4);
      if (pos === 4 || pos === 12) { A.dr('brush', 0.6); if (i > 0.35) A.dr('clap', 0.45 + 0.25 * i); }
      if (b < 3) A.st('guitar', A.chordTones(50, 66), [0.32, 0.26, 0.5][b], b === 1 ? -1 : 1, b === 2 ? 2 : 0.7);
      if (pos === 0) A.pk('bass', A.root(38), 0.75, 3);
      if (pos === 8) A.pk('bass', A.fifth(38), 0.65, 3);
      if (i > 0.7 && (pos === 6 || pos === 14)) A.pk('bass', A.root(38) + (pos === 6 ? 2 : -2), 0.45, 2);
      if (ph < 8 && i > 0.2) A.th('twang', 62, ph * 16 + pos, 0.55 + 0.2 * i, { bend: -60 });
      if (ph >= 8 && i > 0.45) A.th('harp', 62, (ph - 8) * 16 + pos, 0.55);
      if (i > 0.65 && ph >= 8) roll(A, 0.2 + 0.25 * i);
      if (i > 0.8 && pos % 2 === 0) A.dr('tamb', pos % 4 ? 0.22 : 0.32);
      if (pos === 12 && A.bar % 4 === 3) A.jw(38, 0.55, 6, 3);
    },
  },

  campfire: {
    bpm: 70, swing: 0.2, mode: 'major', key: 50, level: 1.75, echo: 0.75,
    warm: { guitar: [40, 70], bass: [36, 52] },
    step(A) {
      const { pos } = A, ph = A.bar % 16;
      travis(A, 'guitar', 0.5);
      if (pos === 0) A.pk('bass', A.root(38), 0.5, 12);
      if (ph >= 4 && ph < 8) A.th('harp', 62, (ph - 4) * 16 + pos, 0.6);
      if (ph >= 12) A.th('harp', 62, (ph - 12) * 16 + pos + 64, 0.6);
      if (ph >= 8 && (pos === 4 || pos === 12)) A.dr('swish', 0.25);
      if (pos === 0 && ph % 4 === 0) A.pd(A.chordTones(57, 69), 64, 0.08, { lp: 1000 });
    },
  },

  vote: {
    bpm: 64, mode: 'phryg', key: 50, level: 1.9, echo: 1,
    warm: { guitar: [50, 76], bass: [36, 40] },
    step(A) {
      const { pos } = A, ph = A.bar % 8;
      if (pos % 4 === 0) A.dr(pos % 8 ? 'blockLo' : 'blockHi', 0.3);
      if (pos === 0 && A.bar % 2 === 0) A.pd([38, 45, 63], 32, 0.2, { lp: 900, a: 1.5 });
      if (pos === 0) A.pk('bass', ph === 3 || ph === 7 ? 39 : 38, 0.5, 14);
      const arp = { 0: 50, 6: 57, 10: 63, 14: 54 }[pos];
      if (arp && chance(0.8)) A.pk('guitar', arp + (A.bar % 2 ? 12 : 0), 0.4, 10);
      if (ph >= 4 && ph < 6) A.th('harp', 62, (ph - 4) * 16 + pos, 0.45);
      if (pos === 0 && A.bar % 2 === 1) A.dr('heart', 0.35);
    },
  },

  boss: {
    bpm: 150, push: 16, mode: 'phryg', key: 50, level: 0.95, urgent: true, echo: 0.75,
    warm: { guitar: [40, 66], bass: [36, 62], twang: [45, 64], banjo: [57, 76], piano: [62, 74] },
    step(A) {
      const { pos } = A, i = A.p.intensity, ph = A.bar % 16, k = (ph % 8) * 16 + pos;
      if (pos % 4 === 0) A.dr('kick', 0.8);
      if (pos === 14 || (i > 0.6 && pos === 15)) A.dr('tom', 0.55);
      if (pos === 4 || pos === 12) { A.dr('clap', 0.6); A.dr('brush', 0.5); }
      if (pos % 2 === 0) A.dr('tamb', pos % 4 ? 0.2 : 0.3);
      if (pos % 2 === 0) A.st('guitar', A.chordTones(50, 66), pos % 4 ? 0.36 : 0.52, pos % 4 ? -1 : 1, pos % 4 ? 1 : 1.6);
      if (i > 0.6 && pos % 2 === 1) A.pk('guitar', A.root(40), 0.22, 0.7);
      if (pos % 2 === 0) A.pk('bass', A.root(38) + (pos % 4 === 2 ? 12 : 0), 0.7, 1.6);
      if (pos % 4 === 2) for (const m of A.chordTones(62, 74)) A.pn(m, 0.22, 1.5);
      if (ph < 8) { A.th('whistle', 74, k, 0.8); A.th('twang', 50, k, 0.5); }
      else {
        A.th('harp', 62, k, 0.7);
        if (i > 0.5) A.th('banjo', 62, k, 0.45);
        if (i > 0.75) A.th('whistle', 86, k, 0.45);
      }
      if (pos === 0 && A.bar % 2 === 0) A.pd(A.chordTones(57, 69), 32, 0.16, { lp: 2500 });
      if (pos === 12 && A.bar % 4 === 3) A.jw(38, 0.6, 6, 4);
    },
  },

  getaway: {
    bpm: 118, mode: 'major', key: 52, level: 1.05, echo: 0.75,
    warm: { guitar: [52, 68], bass: [40, 52], banjo: [64, 76] },
    step(A) {
      const { pos } = A, ph = A.bar % 16, k = (ph % 8) * 16 + pos;
      if (pos === 0 || pos === 8) A.dr('kick', 0.45);
      if (pos === 4 || pos === 12) A.dr('brush', 0.4);
      if (pos % 2 === 0) A.dr('shaker', pos % 4 ? 0.12 : 0.22);
      if (pos % 2 === 0) A.st('guitar', A.chordTones(52, 68), pos % 4 ? 0.26 : 0.4, pos % 4 ? -1 : 1, 2);
      if (pos === 0) A.pk('bass', A.root(40), 0.65, 6);
      if (pos === 8) A.pk('bass', A.fifth(40), 0.55, 6);
      if (pos === 0 && A.bar % 2 === 0) A.pd(A.chordTones(59, 71), 32, 0.2, { lp: 2600 });
      if (ph < 8) A.th('whistle', 88, k, 0.8);
      else { A.th('harp', 64, k, 0.6); A.th('whistle', 88, k, 0.5, { harm: 2 }); roll(A, 0.28); }
    },
  },

  victory: {
    bpm: 112, mode: 'major', key: 50, level: 0.9, echo: 0.75,
    warm: { guitar: [38, 70], bass: [36, 52], banjo: [60, 74] },
    step(A) {
      const { pos, bar } = A;
      if (bar < 7) {
        if (pos === 0 || pos === 8) A.dr('kick', 0.7);
        if (pos === 4 || pos === 12) { A.dr('clap', 0.55); A.dr('brush', 0.45); }
        if (pos % 2 === 0) A.dr('shaker', 0.2);
        if (pos % 4 === 0) A.st('guitar', A.chordTones(50, 69), 0.55, 1, 3);
        if (pos % 4 === 2) A.st('guitar', A.chordTones(54, 69), 0.34, -1, 1.5);
        if (pos === 0) A.pk('bass', A.root(38), 0.7, 6);
        if (pos === 8) A.pk('bass', A.fifth(38), 0.6, 6);
        const k = bar < 4 ? bar * 16 + pos : (bar - 4) * 16 + pos + 64;
        A.th('whistle', 74, k, 0.85);
        A.th('harp', 62, k, 0.45, { harm: 2 });
        if (bar >= 4) roll(A, 0.3);
      } else if (bar === 7) {
        A.dr('brush', 0.2 + pos * 0.03);
        if (pos % 2 === 0) A.st('guitar', [45, 49, 52, 55, 57], 0.3 + pos * 0.02, pos % 4 ? -1 : 1, 1);
        if (pos === 12 || pos === 14) A.dr('tom', 0.45 + pos * 0.01);
        A.th('whistle', 74, 112 + pos, 0.9);
      } else if (bar === 8 && pos === 0) {
        A.dr('kick', 0.9); A.dr('tom', 0.7); A.dr('clap', 0.5);
        A.st('guitar', [38, 45, 50, 54, 57, 62, 66], 0.8, 1, 0, 0.02);
        A.pk('bass', 38, 0.8, 0);
        A.pd([50, 54, 57, 62, 66], 24, 0.25, { lp: 3000, r: 2 });
        A.bl(86, 0.4, 2.5);
        A.bl(90, 0.3, 2.5);
      } else if (bar >= 10) {
        // the end-screen loop: a gentle I-IV arpeggio under a soft pad
        const g = bar % 2 ? 5 : 0;
        if (pos % 4 === 0) A.pk('guitar', [50, 57, 62, 66][pos >> 2] + g, pos ? 0.55 : 0.65, 12);
        if (pos === 0) A.pk('bass', 38 + g, 0.55, 14);
        if (pos === 0 && bar % 2 === 0) A.pd([50, 57, 62, 66], 32, 0.17, { lp: 1400, a: 1, r: 1.5 });
      }
    },
  },

  defeat: {
    bpm: 64, mode: 'minor', key: 50, level: 1.2, echo: 1,
    warm: { guitar: [50, 70], bass: [36, 52] },
    step(A) {
      const { pos, bar } = A;
      if (bar < 3) {
        if (pos % 4 === 0) { const t = A.chordTones(50, 65); A.pk('guitar', t[(pos >> 2) % t.length], 0.45, 14); }
        if (pos === 0) { A.pk('bass', A.root(38), 0.5, 14); A.pd(A.chordTones(57, 65), 16, 0.12, { lp: 900 }); }
        A.th('harp', 62, bar * 16 + pos, 0.65);
      } else if (bar === 3) {
        // the cartoon "wah wah wah waaah"
        const wah = { 0: 65, 4: 64, 8: 63 }[pos];
        if (wah) A.ld('harp', wah, 3.5, 0.7, { scoop: -80 });
        if (pos === 12) { A.ld('harp', 62, 14, 0.75, { vib: 0.45 }); A.jw(38, 0.4, 16, 2); }
        if (pos === 0) A.pk('bass', 43, 0.5, 12);
      } else if (bar === 4 && pos === 0) {
        A.pk('bass', 38, 0.7, 0);
        A.pk('guitar', 50, 0.4, 0);
        A.pk('guitar', 57, 0.3, 0);
        A.ld('whistle', 74, 24, 0.35);
      } else if (bar >= 6) {
        // the end-screen loop: a lonely guitar over a dark pad and the odd low D
        if (pos === 0 && bar % 2 === 0) { A.pd([50, 57, 65], 32, 0.17, { lp: 900, a: 2, r: 2 }); A.pk('bass', 38, 0.5, 16); }
        if (pos === 0 || (pos === 8 && chance(0.6))) A.pk('guitar', pick([57, 62, 65, 69]), pos ? 0.45 : 0.55, 16);
      }
    },
  },
};

/**
 * Adds an arrangement of its own under a new name: the trailer's score is one (tools/trailer).
 * The game never calls this. Pattern helpers come along for it to use.
 */
/** A new music state, for tools that score something other than the game (the trailer). */
export function addArrangement(name, def) {
  if (ARR[name] || name === 'silence') throw new Error(`music: an arrangement called "${name}" exists`);
  ARR[name] = def;
  MUSIC_STATES.push(name);
}
export const PATTERNS = { travis, roll, THEME, PROGS };

// ------------------------------------------------------------------- one running state
class Arr {
  constructor(M, name, def, t, fadeIn) {
    this.M = M;
    this.E = M.E;
    this.name = name;
    this.def = def;
    this.mode = def.mode;
    this.key = def.key;
    this.nextT = t;
    this.s = 0;
    this.nodes = [];
    this.lanes = {};
    this.monos = {};
    this.p = M.p;
    const E = this.E;
    this.out = this._g(0, E.bus.music.in);
    this.revOut = this._g(0, E.bus.music.rev);
    this.echoOut = this._g(0, M.echoIn);
    this.t0 = t;
    this.fadeIn = Math.max(0.01, fadeIn);
    const lvl = def.level ?? 0.85;
    this.faders = [[this.out, lvl], [this.revOut, lvl], [this.echoOut, lvl / 0.85]];
    for (const [g, v] of this.faders) {
      g.gain.setValueAtTime(0, t);
      g.gain.linearRampToValueAtTime(v, t + this.fadeIn);
    }
    M.echo.delayTime.setTargetAtTime(clamp((def.echo ?? 0.75) * (60 / def.bpm), 0.05, 1.9), t, 0.05);
  }
  _g(v, to) { const g = this.E.ctx.createGain(); g.gain.value = v; if (to) g.connect(to); this.nodes.push(g); this.E.nodeCount++; return g; }

  lane(name) {
    let L = this.lanes[name];
    if (L) return L;
    const E = this.E, cfg = { ...MIX[name], ...(this.def.mix && this.def.mix[name]) }, inp = this._g(cfg.g ?? 0.4);
    let head = inp, lp = null;
    const range = this.def.lp && this.def.lp[name];
    if (range) {
      lp = E.ctx.createBiquadFilter();
      lp.type = 'lowpass';
      lp.frequency.value = range[1];
      this.nodes.push(lp); E.nodeCount++;
      inp.connect(lp);
      head = lp;
    }
    const pan = E.ctx.createStereoPanner();
    pan.pan.value = cfg.pan ?? 0;
    this.nodes.push(pan); E.nodeCount++;
    head.connect(pan);
    pan.connect(this.out);
    if (cfg.rev) pan.connect(this._g(cfg.rev, this.revOut));
    if (cfg.echo) pan.connect(this._g(cfg.echo, this.echoOut));
    L = this.lanes[name] = { E, dest: inp, peek: !E.offline, lp, range };
    return L;
  }
  mono(kind) { return this.monos[kind] || (this.monos[kind] = new Mono(this.E, this.lane(kind).dest, kind)); }

  // --- pattern API (times in 16th steps) ---
  pk(inst, midi, vel, len = 0, off = 0, o) { pluck(this.lane(inst), this.t + off * this.sd, inst, midi, vel, len * this.sd, o); }
  st(inst, midis, vel, dir = 1, len = 0, spread) { strum(this.lane(inst), this.t, inst, midis, vel, dir, len * this.sd, spread); }
  dr(kind, vel, off = 0) { perc(this.lane(DRUM_LANE[kind] || 'drums'), this.t + off * this.sd, kind, vel); }
  pn(midi, vel, len = 0) { piano(this.lane('piano'), this.t, midi, vel, len * this.sd); }
  jw(midi, vel, len, wob) { jaw(this.lane('jaw'), this.t, midi, vel, len * this.sd, wob); }
  pd(midis, len, vel, o) { pad(this.lane('pad'), this.t, midis, len * this.sd, vel, o); }
  bl(midi, vel, dur) { bell(this.lane('bell'), this.t, midi, vel, dur); }
  ld(kind, midi, len, vel, o) { this.mono(kind).note(this.t, midi, len * this.sd, vel, o); }
  /** Plays the leitmotif note at theme step k (if one starts there) on an instrument. */
  th(inst, tonic, k, vel, o = {}) {
    const ev = THEME_AT.get(k);
    if (!ev) return;
    const midi = tonic + degree(this.mode, ev.d + (o.harm || 0));
    if (inst === 'whistle' || inst === 'harp') {
      const gap = ev.hold && !o.harm ? 0 : Math.min(0.06, ev.len * this.sd * 0.2);
      this.ld(inst, midi, ev.len - gap / this.sd, vel, { slur: ev.slur && !o.harm, hold: ev.hold && !o.harm, scoop: o.scoop });
    } else if (inst === 'piano') {
      this.pn(midi, vel, ev.len);
      if (o.oct2) this.pn(midi - 12, vel * 0.6, ev.len);
    } else this.pk(inst, midi, vel, ev.len, 0, o.bend ? { bend: o.bend } : undefined);
  }
  chordTones(lo, hi) {
    const c = this.chord, r = this.key + c[0], ivs = TRIADS[c[1]], out = [];
    for (let m = lo; m <= hi; m++) if (ivs.includes((((m - r) % 12) + 12) % 12)) out.push(m);
    return out;
  }
  root(base = 38) { const r = this.key + this.chord[0]; return base + ((((r - base) % 12) + 12) % 12); }
  fifth(base = 38) { const f = this.root(base) + 7; return f - base >= 12 ? f - 12 : f; }
  fifthLow(base = 40) { const f = this.root(base) + 7; return f > base + 12 ? f - 12 : f; }

  tempo() {
    const d = this.def, by = d.pushBy || 'intensity';
    return (d.bpm + (d.push || 0) * this.p[by]) * this.E.musicTempo;
  }
  step() {
    const d = this.def, sd = 60 / this.tempo() / 4;
    this.pos = this.s % 16;
    this.bar = (this.s / 16) | 0;
    this.t = this.nextT;
    this.sd = sd;
    this.chord = PROGS[d.prog || this.mode][(this.bar % 8) * 2 + (this.pos >= 8 ? 1 : 0)];
    for (const L of Object.values(this.lanes)) {
      if (L.lp) L.lp.frequency.setTargetAtTime(L.range[0] + (L.range[1] - L.range[0]) * this.p.intensity, this.t, 0.2);
    }
    try { d.step(this); } catch (err) { this.E.warnOnce(`music:${this.name}`, `music "${this.name}" step failed: ${err && err.message}`); }
    const sw = d.swing || 0, pair = (this.pos >> 1) & 1;
    this.nextT += sd * (sw ? (pair ? 1 - sw : 1 + sw) : 1);
    this.s++;
  }
  /** Fell behind (tab hidden, long frame): jump the grid forward silently, keeping 8th parity. */
  skipTo(now) {
    const sd = 60 / this.tempo() / 4;
    let n = Math.ceil((now - this.nextT) / sd);
    if (n % 2) n++;
    this.s += n;
    this.nextT += n * sd;
  }
  boundary(pend, now) {
    const pos = this.s % 16;
    if (pend.quant === 'now') return true;
    if (pos === 0) return true;
    return pos % 4 === 0 && (pend.quant === 'beat' || now - pend.since > 2.2);
  }
  idle(now) { for (const m of Object.values(this.monos)) if (m.awake && now > m.until + 1.2) m.sleep(now); }
  stop(t, fade) {
    // If still fading in, pin the ramp's value at t first so cancelling it cannot jump.
    const u = clamp((t - this.t0) / this.fadeIn);
    for (const [g, v] of this.faders) {
      g.gain.cancelScheduledValues(t);
      g.gain.setValueAtTime(v * u, t);
      g.gain.setTargetAtTime(0, t, fade / 4);
    }
    for (const m of Object.values(this.monos)) m.sleep(t + fade);
    this.dead = t + fade + 3;
  }
  dispose() {
    for (const n of this.nodes) { try { n.disconnect(); } catch { /* ignore */ } }
    this.E.nodeCount -= this.nodes.length;
    this.nodes.length = 0;
  }
}

// --------------------------------------------------------------------------- sequencer
export class Music {
  constructor(E) {
    this.E = E;
    this.state = 'silence';
    this.cur = null;
    this.pend = null;
    this.old = [];
    this.p = { intensity: 0, danger: 0 };
    this.tp = { intensity: 0, danger: 0 };
    const c = E.ctx, n = (x) => { E.nodeCount++; return x; };
    // Shared tape-style echo: the canyon slap behind the whistle and twang.
    this.echoIn = n(c.createGain());
    this.echo = n(c.createDelay(2));
    this.echo.delayTime.value = 0.55;
    const fb = n(c.createGain()), lp = n(c.createBiquadFilter()), wet = n(c.createGain());
    fb.gain.value = 0.34;
    lp.type = 'lowpass';
    lp.frequency.value = 2600;
    wet.gain.value = 0.5;
    this.echoIn.connect(this.echo);
    this.echo.connect(lp);
    lp.connect(fb);
    fb.connect(this.echo);
    lp.connect(wet);
    wet.connect(E.bus.music.in);
    wet.connect(E.bus.music.rev);
  }

  set(state, opts = {}) {
    if (opts.intensity !== undefined) this.tp.intensity = clamp(fin(opts.intensity, 0));
    if (state !== 'silence' && !ARR[state]) { this.E.warnOnce(`music:${state}`, `unknown music state "${state}"`); return; }
    const target = this.pend ? this.pend.state : this.cur ? this.cur.name : 'silence';
    if (state === target && !opts.immediate) return;
    this.state = state;
    if (this.cur && this.cur.name === state && !opts.immediate) { this.pend = null; return; }
    this.prewarm(state, true);
    const now = this.E.now();
    if (!this.cur || state === 'silence' || opts.immediate) {
      this.pend = { state };
      this._switch(now + 0.03, opts.immediate || state === 'silence' ? (state === 'silence' && !opts.immediate ? 1.5 : 0.35) : 0.3, !this.cur ? 0.3 : 0.05);
    } else {
      const def = ARR[state];
      this.pend = { state, quant: def.urgent ? 'beat' : 'bar', since: now };
    }
  }
  param(o) {
    if (!o) return;
    if (o.intensity !== undefined) this.tp.intensity = clamp(fin(o.intensity, this.tp.intensity));
    if (o.danger !== undefined) this.tp.danger = clamp(fin(o.danger, this.tp.danger));
  }

  _switch(t, fadeOut, fadeIn) {
    const pend = this.pend;
    this.pend = null;
    if (this.cur) {
      this.cur.stop(t, fadeOut);
      this.old.push(this.cur);
      this.cur = null;
    }
    if (pend && pend.state !== 'silence') this.cur = new Arr(this, pend.state, ARR[pend.state], t, fadeIn);
  }

  update(now, dt) {
    this.p.intensity += (this.tp.intensity - this.p.intensity) * smooth(dt, 0.6);
    this.p.danger += (this.tp.danger - this.p.danger) * smooth(dt, 0.35);
    if (this.E.offline) { this.p.intensity = this.tp.intensity; this.p.danger = this.tp.danger; }
    const horizon = now + LOOK;
    if (this.cur && this.cur.nextT < now - 0.25) this.cur.skipTo(now);
    let guard = 0;
    while (this.cur && this.cur.nextT < horizon && guard++ < 64) {
      const a = this.cur;
      if (this.pend && a.boundary(this.pend, now)) {
        const beat = 60 / a.tempo();
        this._switch(a.nextT, clamp(beat * 1.5, 0.35, 1.1), 0.02);
        continue;
      }
      a.step();
    }
    if (this.cur) this.cur.idle(now);
    for (let i = this.old.length - 1; i >= 0; i--) {
      if (now > this.old[i].dead) { this.old[i].dispose(); this.old.splice(i, 1); }
    }
  }

  /** Queue background renders of every note a state uses (current state first). */
  prewarm(state, urgent = false) {
    const def = ARR[state];
    if (!def) return;
    const A = this.E.assets, sc = MODES[def.mode];
    for (const [inst, [lo, hi]] of Object.entries(def.warm || {})) {
      for (let m = lo; m <= hi; m++) {
        if (!sc.includes((((m - def.key) % 12) + 12) % 12)) continue;
        if (inst === 'piano') A.prewarm(PIANO, m, urgent); else A.prewarm(KSNOTE, `${inst}:${m}`, urgent);
      }
    }
    for (const [d, arg] of DRUM_ASSETS) A.prewarm(d, arg, urgent);
    if (urgent) this.E.jobBoost = true;
  }

  get info() { return { state: this.state, playing: this.cur ? this.cur.name : 'silence', bar: this.cur ? this.cur.bar : 0 }; }
}
