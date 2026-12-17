// The hype trailer's score, as an entry for the soundtrack page (cut.mjs bundles it in place of
// the game's audio module when the shots file names it). Two things live here:
//
//   1. 'trailer': one through-composed arrangement for the game's own music engine, 40 bars at
//      120 BPM, written against the trailer's beat sheet (BEATS in hype.js): the chase it opens
//      on, the Ballad of Chroma Gulch on whistle, the drop, the Cuckoo's Phrygian hush, the boss,
//      the title, a sad trombone, the last strum. Same instruments, same leitmotif as the game.
//   2. designed sounds the game has no use for and a trailer does: a record scratch, a tape
//      rewind, risers, booms and a crash. Synthesised here, nothing sampled.
//
// Bars are counted from 1 as in the beat sheet: bar n starts at 2(n - 1) seconds of film.
import { createAudio } from '../../src/client/src/audio/index.js';
import { addArrangement, PATTERNS } from '../../src/client/src/audio/music.js';

const { travis, roll, PROGS } = PATTERNS;
const half = (p) => (p >= 8 ? 1 : 0);

// a breath of nothing to start from, so the score itself starts without the first-state fade-in
addArrangement('hush', { bpm: 120, mode: 'major', key: 50, level: 0, step() {} });

addArrangement('trailer', {
  bpm: 120, mode: 'major', key: 50, level: 1.6, echo: 0.75,
  warm: { guitar: [38, 70], bass: [36, 52], banjo: [57, 76], twang: [45, 76], piano: [62, 76] },
  step(A) {
    const B = A.bar + 1, p = A.pos;

    // ------------------------------------------------ COLD OPEN: the chase, cut dead on bar 2, beat 2
    if (B === 1 || (B === 2 && p < 4)) {
      A.mode = 'minor'; A.chord = PROGS.minor[(B - 1) * 2 + half(p)];
      if (p % 4 === 0) A.dr('kick', 0.9);
      if (p === 4 || p === 12) { A.dr('clap', 0.65); A.dr('brush', 0.55); }
      A.dr('shaker', p % 2 ? 0.16 : 0.3);
      if (p % 2 === 0) A.pk('bass', p % 4 === 0 ? A.root(38) : A.root(38) + 12, 0.72, 1.5);
      if (p % 2 === 0) A.st('guitar', A.chordTones(50, 66), p % 4 ? 0.32 : 0.5, p % 4 ? -1 : 1, 1);
      roll(A, 0.42);
      A.th('twang', 62, (B - 1) * 16 + p, 0.8, { bend: -60 });
      return;
    }
    if (B < 5) return; // frozen in the air, then the rewind: the designed sounds have it

    // ------------------------------------------------ SETUP: the Ballad, theme bars 1-8 on whistle
    if (B <= 12) {
      A.mode = 'major'; A.chord = PROGS.major[(B - 5) * 2 + half(p)];
      const k = (B - 5) * 16 + p;
      travis(A, 'guitar', 0.5);
      A.th('whistle', 74, k, 0.85);
      if (B >= 7) { if (p === 0) A.pk('bass', A.root(38), 0.55, 10); if (p === 8) A.pk('bass', A.fifth(38), 0.45, 6); }
      if (B >= 9) { roll(A, 0.2); if (p % 2 === 0) A.dr('shaker', p % 4 === 2 ? 0.24 : 0.15); }
      // a hit on each of the posse's names (every three beats)
      const hits = { 9: [0, 12], 10: [8], 11: [4] };
      if ((hits[B] || []).includes(p)) {
        A.dr('kick', 0.95); A.dr('tom', 0.6);
        A.st('guitar', A.chordTones(45, 69), 0.62, 1, 4, 0.01);
        A.pk('bass', A.root(38), 0.7, 6);
      }
      // into the drop: a fill on the toms under the theme's long high note
      if (B === 12 && p >= 8) { A.dr('tom', 0.3 + (p - 8) * 0.07); A.dr('brush', 0.2 + (p - 8) * 0.05); }
      return;
    }

    // ------------------------------------------------ MONTAGE: the drop, theme bars 1-6 on twang
    if (B <= 20) {
      const dark = B === 16; // don't get spotted: the same tune, the chord gone minor
      A.mode = dark ? 'minor' : 'major';
      A.chord = (dark ? PROGS.minor : PROGS.major)[(B - 13) * 2 + half(p)];
      const k = (B - 13) * 16 + p;
      if (B <= 18) {
        const slow = B === 18; // the Quick Draw's slow motion: the drums at half time
        if (slow ? p === 0 : p % 4 === 0) A.dr('kick', 0.88);
        if (!slow && (p === 4 || p === 12)) { A.dr('clap', 0.62); A.dr('brush', 0.55); }
        if (slow && p === 8) { A.dr('clap', 0.75); A.dr('tom', 0.6); A.dr('brush', 0.6); }
        if (!slow && p % 2 === 0) A.dr('tamb', p % 4 ? 0.2 : 0.32);
        if (p % 4 === 0) A.st('guitar', A.chordTones(50, 66), 0.52, 1, slow ? 6 : 1.6);
        if (!slow && p % 4 === 2) A.st('guitar', A.chordTones(54, 66), 0.32, -1, 1);
        if (!slow && p % 2 === 0) A.pk('bass', [A.root(38), A.root(38), A.fifth(38), A.root(38) + 12][(p >> 1) % 4], 0.7, 1.6);
        if (slow && p === 0) A.pk('bass', A.root(38), 0.75, 14);
        if (!slow) roll(A, 0.3);
        A.th('twang', 62, k, 0.74, { bend: -40 });
        if (B >= 15) A.th('whistle', 74, k, 0.5, { harm: 2 });
        if (B === 17 && p >= 12) A.dr('tom', 0.5 + (p - 12) * 0.06);
        if (dark && p === 0) A.pd([62, 65, 69], 16, 0.18, { lp: 2600, trem: 0.7, tremHz: 12 });
      } else if (B === 19) {
        // AND WHATEVER YOU DO...: everything stops but a roll that will not
        if (p === 0) { A.pd(A.chordTones(57, 69), 16, 0.2, { lp: 2400 }); A.pk('bass', A.root(38), 0.6, 16); }
        A.dr('brush', 0.16 + p * 0.032);
        if (p >= 8) A.dr('clap', 0.12 + (p - 8) * 0.055);
        if (p % 4 === 0) A.dr('kick', 0.35 + p * 0.025);
      } else if (p === 0) {
        // ...DON'T DROP THE EGGS: all of it at once, and let it ring
        A.dr('kick', 1); A.dr('tom', 0.9); A.dr('clap', 0.75);
        A.st('guitar', [38, 45, 50, 54, 57, 62, 66], 0.9, 1, 9, 0.008);
        A.pk('bass', 38, 0.9, 12);
        A.pd([50, 54, 57, 62, 66], 12, 0.25, { lp: 3200, r: 1.5 });
        A.bl(86, 0.35, 2.2);
      }
      return;
    }

    // ------------------------------------------------ TWIST: one of you is a bird (Phrygian, the vote's colours)
    if (B <= 26) {
      A.mode = 'phryg'; A.chord = [0, 'M'];
      if (B === 21) {
        if (p === 0) { A.pd([38, 45], 32, 0.15, { lp: 700, a: 1.2, r: 2 }); A.dr('heart', 0.6); }
        if (p === 3) A.dr('heart', 0.4);
        return;
      }
      if (B === 22 && p === 0) {
        // ...IS A BIRD: a cluster of bells that does not belong together, over the low D
        A.bl(86, 0.5, 3.2); A.bl(87, 0.42, 3.2); A.bl(93, 0.3, 3.2); A.bl(74, 0.36, 3.2);
        A.pk('bass', 38, 0.85, 16); A.dr('tom', 0.85); A.dr('kick', 0.9);
      }
      if (p % 4 === 0) A.dr(p % 8 ? 'blockLo' : 'blockHi', 0.34);
      if (p === 0) A.dr('heart', 0.5);
      if (p === 0 && B % 2 === 0) A.pd([38, 45, 51], 32, 0.18, { lp: 900, a: 1.2 });
      if (p === 0 && B !== 22) A.pk('bass', B % 2 ? 39 : 38, 0.52, 14);
      const arp = { 0: 50, 6: 57, 10: 63, 14: 54 }[p];
      if (arp && B >= 23) A.pk('guitar', arp + (B % 2 ? 12 : 0), 0.4, 10);
      if (B >= 23 && B <= 24) A.th('harp', 62, (B - 23) * 16 + p, 0.5);
      if (B >= 25 && (p === 6 || p === 14)) A.dr('tom', 0.45 + (B - 25) * 0.2);
      if (B === 25 && p === 0) A.jw(38, 0.45, 8, 3);
      if (B === 26) { A.dr('brush', 0.15 + p * 0.035); if (p >= 8) A.dr('clap', 0.1 + (p - 8) * 0.065); if (p % 4 === 0) A.dr('kick', 0.4 + p * 0.03); }
      return;
    }

    // ------------------------------------------------ CLIMAX: the boss, the theme in Phrygian, then home to D major
    if (B <= 32) {
      A.mode = 'phryg'; A.chord = PROGS.phryg[((B - 27) % 8) * 2 + half(p)];
      const k = (B - 27) * 16 + p;
      if (B <= 28) {
        // half time: a kick on one, the big snare on three
        if (p === 0) { A.dr('kick', 1); A.pk('bass', A.root(38), 0.85, 8); A.st('guitar', A.chordTones(45, 62), 0.62, 1, 6); A.pd(A.chordTones(57, 69), 16, 0.2, { lp: 2000 }); }
        if (p === 8) { A.dr('clap', 0.85); A.dr('brush', 0.75); A.dr('tom', 0.75); }
        if (p === 12 || p === 14) A.dr('tom', 0.5);
        if (B === 28 && p >= 12) A.dr('tom', 0.55 + (p - 12) * 0.08);
        A.th('twang', 50, k, 0.75, { bend: -60 });
        if (p === 12 && B === 27) A.jw(38, 0.55, 6, 3);
        return;
      }
      if (p % 4 === 0) A.dr('kick', 0.88);
      if (p === 4 || p === 12) { A.dr('clap', 0.66); A.dr('brush', 0.5); }
      if (p === 14) A.dr('tom', 0.55);
      if (p % 2 === 0) A.dr('tamb', p % 4 ? 0.2 : 0.3);
      if (p % 2 === 0) A.st('guitar', A.chordTones(50, 66), p % 4 ? 0.34 : 0.5, p % 4 ? -1 : 1, p % 4 ? 1 : 1.6);
      if (p % 2 === 0) A.pk('bass', A.root(38) + (p % 4 === 2 ? 12 : 0), 0.72, 1.6);
      if (p % 4 === 2) for (const m of A.chordTones(62, 74)) A.pn(m, 0.22, 1.5);
      A.th('whistle', 74, k, 0.82); A.th('twang', 50, k, 0.5);
      if (B >= 31) roll(A, 0.26);
      if (p === 12 && B % 2 === 0) A.jw(38, 0.55, 6, 3);
      return;
    }
    if (B <= 34) {
      // home: D major, the theme's rise (bars 5-6), the whole band, building to the title
      A.mode = 'major'; A.chord = PROGS.major[8 + (B - 33) * 2 + half(p)];
      const k = 64 + (B - 33) * 16 + p;
      if (p % 4 === 0) A.dr('kick', 0.9);
      if (p === 4 || p === 12) { A.dr('clap', 0.7); A.dr('brush', 0.55); }
      if (p % 2 === 0) A.dr('tamb', p % 4 ? 0.22 : 0.34);
      if (p % 4 === 0) A.st('guitar', A.chordTones(50, 69), 0.56, 1, 1.6);
      if (p % 4 === 2) A.st('guitar', A.chordTones(54, 69), 0.36, -1, 1);
      if (p % 2 === 0) A.pk('bass', [A.root(38), A.root(38), A.fifth(38), A.root(38) + 12][(p >> 1) % 4], 0.74, 1.6);
      roll(A, 0.32);
      A.th('whistle', 74, k, 0.9);
      A.th('harp', 62, k, 0.5, { harm: 2 });
      if (p === 0) A.pd(A.chordTones(57, 69), 16, 0.2, { lp: 3000 });
      if (B === 34 && p >= 8) A.dr('tom', 0.4 + (p - 8) * 0.07);
      return;
    }

    // ------------------------------------------------ TITLE: the hit, and the theme's last climb to the high D
    if (B <= 36) {
      A.mode = 'major'; A.chord = PROGS.major[12 + (B - 35) * 2 + half(p)];
      const k = 96 + (B - 35) * 16 + p;
      if (B === 35 && p === 0) {
        A.dr('kick', 1); A.dr('tom', 0.95); A.dr('clap', 0.8);
        A.st('guitar', A.chordTones(43, 71), 0.9, 1, 8, 0.009);
        A.pk('bass', A.root(36), 0.9, 8);
      }
      if (p === 0 || p === 8) A.pd(A.chordTones(55, 71), 8, 0.22, { lp: 2800, a: 0.05, r: 1.2 });
      if (B === 35 && p === 8) { A.pk('bass', A.root(36), 0.75, 8); A.st('guitar', A.chordTones(45, 69), 0.6, 1, 6); }
      if (B === 36 && p === 0) {
        A.dr('kick', 0.8); A.st('guitar', [38, 45, 50, 54, 57, 62, 66], 0.8, 1, 14, 0.012);
        A.pk('bass', 38, 0.85, 14); A.bl(86, 0.3, 3); A.bl(90, 0.22, 3);
      }
      A.th('whistle', 74, k, 1);
      A.th('harp', 62, k, 0.55, { harm: 2 });
      return;
    }

    // ------------------------------------------------ BUTTON: out at 72; a sad trombone after the slam
    if (B === 38) {
      const wah = { 2: [65, 2.6], 5: [64, 2.6], 8: [63, 2.6], 11: [62, 7] }[p];
      if (wah) A.ld('harp', wah[0], wah[1], 0.8, { scoop: -90, vib: p === 11 ? 0.5 : 0 });
      return;
    }

    // ------------------------------------------------ END: one last strum and the whistle's last note
    if (B === 39 && p === 0) {
      A.mode = 'major'; A.chord = [0, 'M'];
      A.st('guitar', [38, 45, 50, 54, 57, 62, 66], 0.75, 1, 24, 0.03);
      A.pk('bass', 38, 0.7, 24);
      A.pd([50, 54, 57, 62, 66], 24, 0.18, { lp: 2200, a: 0.3, r: 2 });
      A.ld('whistle', 74, 24, 0.8, { vib: 0.4 });
      A.bl(86, 0.22, 3);
    }
  },
});

// ------------------------------------------------------------------ designed sounds
// Each takes the context, where to send it, when, and how big. Deterministic noise.
const noiseCache = new WeakMap();
function noise(ctx) {
  let b = noiseCache.get(ctx);
  if (b) return b;
  const n = ctx.sampleRate * 4;
  b = ctx.createBuffer(2, n, ctx.sampleRate);
  let s = 0x2545f491;
  for (let c = 0; c < 2; c++) {
    const d = b.getChannelData(c);
    for (let i = 0; i < n; i++) { s ^= s << 13; s ^= s >>> 17; s ^= s << 5; d[i] = ((s >>> 0) / 4294967296) * 2 - 1; }
  }
  noiseCache.set(ctx, b);
  return b;
}
function noiseSrc(ctx, t, dur) {
  const s = ctx.createBufferSource();
  s.buffer = noise(ctx); s.loop = true;
  s.start(t, (t * 7.3) % 3); s.stop(t + dur);
  return s;
}
const node = (ctx, kind, set = {}) => {
  const n = kind === 'gain' ? ctx.createGain() : kind === 'filter' ? ctx.createBiquadFilter() : ctx.createOscillator();
  for (const [k, v] of Object.entries(set)) { if (n[k] instanceof AudioParam) n[k].value = v; else n[k] = v; }
  return n;
};
/** An envelope on a gain: [[time, value, 'lin'|'exp'|'set'], ...]. */
function env(g, keys) {
  g.gain.setValueAtTime(0, 0);
  for (const [t, v, how] of keys) {
    if (how === 'set') g.gain.setValueAtTime(v, t);
    else if (how === 'exp') g.gain.exponentialRampToValueAtTime(Math.max(1e-4, v), t);
    else g.gain.linearRampToValueAtTime(v, t);
  }
}
let room = null;
/** A big dry-ish hall for the hits to ring in. */
function verb(ctx, out) {
  if (room && room.ctx === ctx) return room.in;
  const len = Math.round(ctx.sampleRate * 2.8), ir = ctx.createBuffer(2, len, ctx.sampleRate);
  let s = 0x1b873593;
  for (let c = 0; c < 2; c++) {
    const d = ir.getChannelData(c);
    for (let i = 0; i < len; i++) { s ^= s << 13; s ^= s >>> 17; s ^= s << 5; d[i] = (((s >>> 0) / 4294967296) * 2 - 1) * Math.pow(1 - i / len, 3.2); }
  }
  const cv = ctx.createConvolver(); cv.buffer = ir;
  const inp = node(ctx, 'gain', { gain: 0.5 }), lp = node(ctx, 'filter', { type: 'lowpass', frequency: 5200 });
  inp.connect(cv); cv.connect(lp); lp.connect(out);
  room = { ctx, in: inp };
  return inp;
}

export const designed = {
  /** The low boom of a trailer hit: a sub drop, a knock, and a tail in the hall. */
  boom(ctx, out, t, size = 1) {
    const rv = verb(ctx, out);
    const sub = node(ctx, 'osc', { type: 'sine' }), sg = node(ctx, 'gain');
    sub.frequency.setValueAtTime(115, t); sub.frequency.exponentialRampToValueAtTime(34, t + 0.55);
    env(sg, [[t, 0, 'set'], [t + 0.006, 0.95 * size], [t + 1.4 + size, 0.001, 'exp']]);
    sub.connect(sg); sg.connect(out); sub.start(t); sub.stop(t + 3 + size);
    const body = node(ctx, 'osc', { type: 'triangle' }), bg = node(ctx, 'gain');
    body.frequency.setValueAtTime(82, t); body.frequency.exponentialRampToValueAtTime(41, t + 0.3);
    env(bg, [[t, 0, 'set'], [t + 0.004, 0.42 * size], [t + 0.7, 0.001, 'exp']]);
    body.connect(bg); bg.connect(out); body.connect(rv); body.start(t); body.stop(t + 1);
    const n = noiseSrc(ctx, t, 3), lp = node(ctx, 'filter', { type: 'lowpass', frequency: 2600 }), ng = node(ctx, 'gain');
    lp.frequency.setValueAtTime(3800, t); lp.frequency.exponentialRampToValueAtTime(300, t + 0.5);
    env(ng, [[t, 0, 'set'], [t + 0.002, 0.55 * size], [t + 0.25, 0.04 * size, 'exp'], [t + 2.6, 0.001, 'exp']]);
    n.connect(lp); lp.connect(ng); ng.connect(out); ng.connect(rv);
  },
  /** A cymbal-ish wash on a downbeat. */
  crash(ctx, out, t, size = 1) {
    const rv = verb(ctx, out);
    const n = noiseSrc(ctx, t, 3.2), hp = node(ctx, 'filter', { type: 'highpass', frequency: 4200 }), bp = node(ctx, 'filter', { type: 'bandpass', frequency: 8800, Q: 0.9 }), g = node(ctx, 'gain');
    env(g, [[t, 0, 'set'], [t + 0.003, 0.3 * size], [t + 0.3, 0.12 * size, 'exp'], [t + 2.9, 0.001, 'exp']]);
    n.connect(hp); hp.connect(bp); bp.connect(g); g.connect(out); g.connect(rv);
  },
  /** Noise rising through a narrowing band, and a saw under it, cut off dead at t1. */
  riser(ctx, out, t0, t1, size = 1) {
    const d = t1 - t0, n = noiseSrc(ctx, t0, d + 0.05), bp = node(ctx, 'filter', { type: 'bandpass', Q: 3.5 }), g = node(ctx, 'gain');
    bp.frequency.setValueAtTime(260, t0); bp.frequency.exponentialRampToValueAtTime(7500, t1);
    env(g, [[t0, 0.002, 'set'], [t1 - 0.03, 0.34 * size, 'exp'], [t1, 0]]);
    n.connect(bp); bp.connect(g); g.connect(out);
    const o = node(ctx, 'osc', { type: 'sawtooth' }), lp = node(ctx, 'filter', { type: 'lowpass', frequency: 2400 }), og = node(ctx, 'gain');
    o.frequency.setValueAtTime(98, t0); o.frequency.exponentialRampToValueAtTime(784, t1);
    env(og, [[t0, 0.001, 'set'], [t1 - 0.03, 0.07 * size, 'exp'], [t1, 0]]);
    o.connect(lp); lp.connect(og); og.connect(out); o.start(t0); o.stop(t1 + 0.02);
  },
  /** A needle dragged across the record: zzzip-zip. */
  scratch(ctx, out, t, size = 1) {
    const o = node(ctx, 'osc', { type: 'sawtooth' }), n = noiseSrc(ctx, t, 0.4), bp = node(ctx, 'filter', { type: 'bandpass', Q: 2.2 }), lp = node(ctx, 'filter', { type: 'lowpass', frequency: 6500 }), g = node(ctx, 'gain'), og = node(ctx, 'gain', { gain: 0.35 });
    o.frequency.setValueAtTime(1500, t);
    o.frequency.exponentialRampToValueAtTime(260, t + 0.075);
    o.frequency.exponentialRampToValueAtTime(1000, t + 0.115);
    o.frequency.exponentialRampToValueAtTime(150, t + 0.24);
    bp.frequency.setValueAtTime(4200, t);
    bp.frequency.exponentialRampToValueAtTime(850, t + 0.075);
    bp.frequency.exponentialRampToValueAtTime(2900, t + 0.115);
    bp.frequency.exponentialRampToValueAtTime(500, t + 0.24);
    env(g, [[t, 0, 'set'], [t + 0.004, 0.75 * size], [t + 0.07, 0.55 * size], [t + 0.09, 0.18 * size], [t + 0.12, 0.65 * size], [t + 0.27, 0.001, 'exp']]);
    o.connect(og); og.connect(lp); n.connect(bp); bp.connect(lp); lp.connect(g); g.connect(out);
    o.start(t); o.stop(t + 0.32);
  },
  /** A tape spooled back at speed: a warbling squeal that climbs, and the clunk of the stop. */
  rewind(ctx, out, t0, t1, size = 1) {
    const d = t1 - t0, o = node(ctx, 'osc', { type: 'sawtooth' }), lfo = node(ctx, 'osc', { type: 'sine', frequency: 21 }), depth = node(ctx, 'gain');
    o.frequency.setValueAtTime(260, t0); o.frequency.exponentialRampToValueAtTime(2300, t1);
    depth.gain.setValueAtTime(30, t0); depth.gain.linearRampToValueAtTime(260, t1);
    lfo.connect(depth); depth.connect(o.frequency);
    const lp = node(ctx, 'filter', { type: 'lowpass', frequency: 3200 }), g = node(ctx, 'gain'), trem = node(ctx, 'gain', { gain: 0.5 }), tl = node(ctx, 'osc', { type: 'square', frequency: 15 }), tg = node(ctx, 'gain', { gain: 0.5 });
    tl.connect(tg); tg.connect(trem.gain);
    env(g, [[t0, 0, 'set'], [t0 + 0.08, 0.16 * size], [t1 - 0.05, 0.22 * size], [t1, 0]]);
    o.connect(lp); lp.connect(trem); trem.connect(g); g.connect(out);
    const n = noiseSrc(ctx, t0, d + 0.05), bp = node(ctx, 'filter', { type: 'bandpass', Q: 1.4 }), ng = node(ctx, 'gain');
    bp.frequency.setValueAtTime(900, t0); bp.frequency.exponentialRampToValueAtTime(5200, t1);
    env(ng, [[t0, 0, 'set'], [t0 + 0.1, 0.14 * size], [t1 - 0.05, 0.2 * size], [t1, 0]]);
    n.connect(bp); bp.connect(ng); ng.connect(out);
    for (const x of [o, lfo, tl]) { x.start(t0); x.stop(t1 + 0.02); }
    // the stop: a dull knock
    const k = node(ctx, 'osc', { type: 'sine' }), kg = node(ctx, 'gain');
    k.frequency.setValueAtTime(140, t1); k.frequency.exponentialRampToValueAtTime(60, t1 + 0.08);
    env(kg, [[t1, 0, 'set'], [t1 + 0.003, 0.5 * size], [t1 + 0.14, 0.001, 'exp']]);
    k.connect(kg); kg.connect(out); k.start(t1); k.stop(t1 + 0.2);
  },
  /** Air past the lens. */
  whoosh(ctx, out, t, size = 1, dur = 0.45) {
    const n = noiseSrc(ctx, t, dur + 0.05), bp = node(ctx, 'filter', { type: 'bandpass', Q: 1.1 }), g = node(ctx, 'gain');
    bp.frequency.setValueAtTime(500, t); bp.frequency.exponentialRampToValueAtTime(2600, t + dur * 0.6); bp.frequency.exponentialRampToValueAtTime(900, t + dur);
    env(g, [[t, 0, 'set'], [t + dur * 0.6, 0.22 * size], [t + dur, 0.001, 'exp']]);
    n.connect(bp); bp.connect(g); g.connect(out);
  },
};

export { createAudio };
