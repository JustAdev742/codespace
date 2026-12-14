#!/usr/bin/env node
// Audio verification harness. Bundles src/client/src/audio with esbuild, loads it into headless
// Chromium and:
//   1. checks the catalogue against the spec and the API's no-throw / no-op guarantees,
//   2. renders every one-shot through an OfflineAudioContext (levels, NaN, length, tail) and
//      re-plays the ones that must vary to prove two plays are never identical,
//   3. renders every loop with a parameter sweep and every music state for 20 s (plus a
//      trail -> raid -> showdown -> silence transition that must end in silence), then the
//      ambience of every biome by day and night and a check that each ambience param works,
//   4. runs the real-time engine: first plays on a fresh engine (they must not hitch, and must
//      wait for nothing once the warm-up list has rendered) and a busy scene (update() cost,
//      voices, nodes, play() cost),
//   5. dumps a few WAVs and inspects their spectra and envelopes.
// Usage (from apps/chroma-gulch):  node tools/audio-check.mjs [--quick] [--table] [--only a,b,c]
// Exits non-zero on any failure. Output goes to AUDIO_CHECK_OUT (default: the scratchpad).
import { build } from 'esbuild';
import { createRequire } from 'node:module';
import { execSync } from 'node:child_process';
import { mkdirSync, writeFileSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const OUT = process.env.AUDIO_CHECK_OUT || '/tmp/claude-0/s/907240678720/scratchpad/audio';
const args = process.argv.slice(2);
const QUICK = args.includes('--quick');
const ONLY = (args[args.indexOf('--only') + 1] || '').split(',').filter((s) => args.includes('--only') && s);
// --only takes sound / loop / state names and the sections slowmo, transition, ambience, dumps, cold, busy
const want = (name) => !ONLY.length || ONLY.includes(name);

// ------------------------------------------------------------------- the spec, verbatim
const SPEC_SOUNDS = `
ui.hover ui.click ui.back ui.ready ui.error ui.join ui.leave ui.tick ui.countdown ui.phase ui.objective ui.prompt ui.chat ui.card ui.vote ui.reveal ui.super_ready ui.photo
step.sand step.grass step.rock step.road step.mud step.salt step.forest step.plank step.water jump land swim daze recover
paint.done paint.off paint.bomb paint.touchup
egg.pickup egg.deposit egg.setdown egg.toss egg.catch egg.handoff egg.crack egg.smash egg.golden egg.golden_crack crate.open crate.straw crate.rattle crate.count crate.fake crate.cracked crate.missing crate.swap
mount dismount buggy.start buggy.stop buggy.bump buggy.crash buggy.overturn buggy.flip buggy.splash buggy.horn horse.neigh horse.snort plane.start plane.touchdown plane.crash plane.stall
bird.caw.magpie bird.caw.vulture bird.caw.heron bird.caw.rooster bird.curious bird.spot bird.alarm bird.lost bird.flap bird.peck bird.hurt bird.stun bird.poof bird.spit bird.gull bird.emu whistle
hit.lash hit.sweep hit.shot hit.splash hit.land hurt shield heal pebble.throw pebble.land ability.yank ability.brace ability.mark ability.mend super.reel super.slam super.quickdraw.start super.quickdraw.mark super.quickdraw.fire super.bomb hold.tick hold.win hold.lose showdown.start showdown.win showdown.lose
boss.crow boss.stomp boss.charge boss.wind boss.feather boss.hurt boss.phase boss.shriek boss.down
camp.sit camp.accuse camp.vote_cast camp.verdict_out camp.verdict_safe camp.reveal_cuckoo camp.reveal_ranger camp.poll_open camp.poll_result
emote.howdy emote.point emote.laugh emote.shrug emote.cheer emote.accuse emote.sorry emote.thanks
sting.day sting.dusk sting.nightfall sting.smooth_ride sting.photo_bonus sting.spotted sting.victory sting.defeat sting.cuckoo_wins sting.golden
`.trim().split(/\s+/);
const SPEC_LOOPS = 'buggy.engine buggy.roll buggy.skid horse.gallop plane.engine plane.wind paint.brush hold.channel showdown.hold alarm.bell'.split(' ');
const SPEC_STATES = 'silence menu lobby intro trail raid alarm showdown campfire vote boss getaway victory defeat'.split(' ');
// sounds that must differ from play to play (the spec names footsteps, pecks and cracks)
const MUST_VARY = (n) => /^(step\.|bird\.|emote\.|hit\.)/.test(n) || ['egg.crack', 'egg.smash', 'crate.rattle', 'buggy.bump', 'land', 'hurt', 'jump', 'pebble.land', 'pebble.throw', 'egg.pickup', 'egg.setdown', 'paint.done', 'boss.stomp', 'boss.feather'].includes(n);

// ------------------------------------------------------------------------ in-page library
function lib() {
  const SR = 48000, Q = 128;
  const SETTINGS = { master: 0.8, music: 0.6, sfx: 0.9, ambience: 0.7 };
  const A_ = () => window.ChromaAudio;
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  /** A seeded stand-in for Math.random (mulberry32). */
  const mulberry = (seed) => {
    let s = seed >>> 0;
    return () => {
      s = (s + 0x6d2b79f5) >>> 0;
      let t = Math.imul(s ^ (s >>> 15), 1 | s);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  };
  /** Runs fn with Math.random seeded, so two renders draw the same per-play variation. */
  async function seeded(seed, fn) {
    const orig = Math.random;
    Math.random = mulberry(seed);
    try { return await fn(); } finally { Math.random = orig; }
  }

  function fft(re, im) {
    const n = re.length;
    for (let i = 1, j = 0; i < n; i++) {
      let bit = n >> 1;
      for (; j & bit; bit >>= 1) j ^= bit;
      j ^= bit;
      if (i < j) { [re[i], re[j]] = [re[j], re[i]]; [im[i], im[j]] = [im[j], im[i]]; }
    }
    for (let len = 2; len <= n; len <<= 1) {
      const a = (-2 * Math.PI) / len, wr = Math.cos(a), wi = Math.sin(a);
      for (let i = 0; i < n; i += len) {
        let cr = 1, ci = 0;
        for (let k = 0; k < len / 2; k++) {
          const ur = re[i + k], ui = im[i + k];
          const vr = re[i + k + len / 2] * cr - im[i + k + len / 2] * ci, vi = re[i + k + len / 2] * ci + im[i + k + len / 2] * cr;
          re[i + k] = ur + vr; im[i + k] = ui + vi;
          re[i + k + len / 2] = ur - vr; im[i + k + len / 2] = ui - vi;
          const nr = cr * wr - ci * wi; ci = cr * wi + ci * wr; cr = nr;
        }
      }
    }
  }
  const mono = (buf) => {
    const L = buf.getChannelData(0), R = buf.numberOfChannels > 1 ? buf.getChannelData(1) : L, m = new Float32Array(L.length);
    for (let i = 0; i < m.length; i++) m[i] = 0.5 * (L[i] + R[i]);
    return m;
  };

  /** Levels, NaNs, clipping, audible span, tail. Seconds in, seconds out. */
  function analyze(buf, t0 = 0, t1 = buf.duration) {
    const L = buf.getChannelData(0), R = buf.numberOfChannels > 1 ? buf.getChannelData(1) : L;
    const from = Math.round(t0 * SR), to = Math.min(L.length, Math.round(t1 * SR));
    let peak = 0, nan = 0, clip = 0;
    for (let i = from; i < to; i++) {
      const a = L[i], b = R[i];
      if (!Number.isFinite(a) || !Number.isFinite(b)) { nan++; continue; }
      const m = Math.max(Math.abs(a), Math.abs(b));
      if (m > peak) peak = m;
      if (m >= 0.999) clip++;
    }
    const absAt = (i) => Math.max(Math.abs(L[i]) || 0, Math.abs(R[i]) || 0);
    const thrOn = Math.max(peak * 0.05, 1e-4), thrOff = Math.max(peak * 0.001, 2e-5);
    let on = -1, off = -1;
    for (let i = from; i < to; i++) if (absAt(i) > thrOn) { on = i; break; }
    for (let i = to - 1; i >= from; i--) if (absAt(i) > thrOff) { off = i; break; }
    let s = 0, n = 0;
    if (on >= 0) for (let i = on; i <= off; i++) { const a = L[i] || 0, b = R[i] || 0; s += a * a + b * b; n += 2; }
    let ts = 0, tn = 0;
    for (let i = Math.max(from, to - Math.round(0.25 * SR)); i < to; i++) { const a = L[i] || 0, b = R[i] || 0; ts += a * a + b * b; tn += 2; }
    // loudest 50 ms window: catches "a click with nothing behind it" that a span RMS would not
    const W = Math.round(0.05 * SR), hop = Math.round(0.01 * SR);
    let rms50 = 0;
    for (let s0 = from; s0 + W <= to; s0 += hop) {
      let e = 0;
      for (let i = s0; i < s0 + W; i++) { const a = L[i] || 0, b = R[i] || 0; e += a * a + b * b; }
      rms50 = Math.max(rms50, Math.sqrt(e / (2 * W)));
    }
    return {
      peak, nan, clip, rms: n ? Math.sqrt(s / n) : 0, rms50, onset: on < 0 ? -1 : (on - from) / SR,
      dur: on < 0 ? 0 : (off - on) / SR, end: off < 0 ? 0 : (off - from) / SR, tail: tn ? Math.sqrt(ts / tn) : 0,
    };
  }

  /** Average power spectrum: centroid and the share of energy below 250 Hz / 250-2k / above 2k. */
  function spectrum(buf, t0 = 0, t1 = buf.duration) {
    const x = mono(buf), N = 4096, from = Math.round(t0 * SR), to = Math.min(x.length, Math.round(t1 * SR));
    const P = new Float64Array(N / 2), re = new Float64Array(N), im = new Float64Array(N);
    let frames = 0;
    for (let s = from; s < to; s += N) {
      const n = Math.min(N, to - s); // a short last (or only) frame is windowed and zero-padded
      if (n < 256 || (frames && n < N / 2)) break;
      for (let i = 0; i < N; i++) { re[i] = i < n ? x[s + i] * (0.5 - 0.5 * Math.cos((2 * Math.PI * i) / (n - 1))) : 0; im[i] = 0; }
      fft(re, im);
      for (let k = 0; k < N / 2; k++) P[k] += re[k] * re[k] + im[k] * im[k];
      frames++;
    }
    let tot = 0, wsum = 0, low = 0, mid = 0, high = 0;
    for (let k = 1; k < N / 2; k++) {
      const f = (k * SR) / N, p = P[k];
      tot += p; wsum += p * f;
      if (f < 250) low += p; else if (f < 2000) mid += p; else high += p;
    }
    return { frames, centroid: tot ? wsum / tot : 0, low: tot ? low / tot : 0, mid: tot ? mid / tot : 0, high: tot ? high / tot : 0 };
  }

  /** Energy between f0 and f1 Hz, and in all, of one short window (Hann, zero-padded to 4096). */
  function bandEnergy(buf, t0, t1, f0, f1) {
    const x = mono(buf), N = 4096, from = Math.round(t0 * SR), n = Math.min(N, Math.round((t1 - t0) * SR));
    const re = new Float64Array(N), im = new Float64Array(N);
    for (let i = 0; i < n; i++) re[i] = (x[from + i] || 0) * (0.5 - 0.5 * Math.cos((2 * Math.PI * i) / (n - 1)));
    fft(re, im);
    let band = 0, all = 0;
    for (let k = 1; k < N / 2; k++) {
      const f = (k * SR) / N, p = re[k] * re[k] + im[k] * im[k];
      all += p;
      if (f >= f0 && f < f1) band += p;
    }
    return { band, all };
  }

  /** Onset count by spectral flux with an adaptive threshold. */
  function onsets(buf, t0 = 0, t1 = buf.duration) {
    const x = mono(buf), N = 1024, H = 512, from = Math.round(t0 * SR), to = Math.min(x.length, Math.round(t1 * SR));
    const re = new Float64Array(N), im = new Float64Array(N), flux = [];
    let prev = new Float64Array(N / 2);
    for (let s = from; s + N <= to; s += H) {
      for (let i = 0; i < N; i++) { re[i] = x[s + i] * (0.5 - 0.5 * Math.cos((2 * Math.PI * i) / (N - 1))); im[i] = 0; }
      fft(re, im);
      const mag = new Float64Array(N / 2);
      let f = 0;
      for (let k = 0; k < N / 2; k++) { mag[k] = Math.log1p(1000 * Math.hypot(re[k], im[k])); f += Math.max(0, mag[k] - prev[k]); }
      flux.push(f);
      prev = mag;
    }
    const W = Math.round((0.25 * SR) / H), gap = Math.round((0.06 * SR) / H);
    let count = 0, lastAt = -1e9;
    for (let i = 1; i < flux.length - 1; i++) {
      let m = 0, n = 0;
      for (let j = Math.max(0, i - W); j < Math.min(flux.length, i + W); j++) { m += flux[j]; n++; }
      m /= n;
      if (flux[i] > m * 1.5 + 2 && flux[i] >= flux[i - 1] && flux[i] >= flux[i + 1] && i - lastAt >= gap) { count++; lastAt = i; }
    }
    return count;
  }

  /** 16-bit stereo WAV as base64. */
  function wav(buf, t0 = 0, t1 = buf.duration) {
    const L = buf.getChannelData(0), R = buf.numberOfChannels > 1 ? buf.getChannelData(1) : L;
    const from = Math.round(t0 * SR), to = Math.min(L.length, Math.round(t1 * SR)), n = to - from;
    const dv = new DataView(new ArrayBuffer(44 + n * 4));
    const str = (o, s) => { for (let i = 0; i < s.length; i++) dv.setUint8(o + i, s.charCodeAt(i)); };
    str(0, 'RIFF'); dv.setUint32(4, 36 + n * 4, true); str(8, 'WAVE'); str(12, 'fmt ');
    dv.setUint32(16, 16, true); dv.setUint16(20, 1, true); dv.setUint16(22, 2, true); dv.setUint32(24, SR, true);
    dv.setUint32(28, SR * 4, true); dv.setUint16(32, 4, true); dv.setUint16(34, 16, true); str(36, 'data'); dv.setUint32(40, n * 4, true);
    for (let i = 0; i < n; i++) {
      dv.setInt16(44 + i * 4, Math.max(-1, Math.min(1, L[from + i])) * 32767, true);
      dv.setInt16(46 + i * 4, Math.max(-1, Math.min(1, R[from + i])) * 32767, true);
    }
    const bytes = new Uint8Array(dv.buffer);
    let bin = '';
    for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
    return btoa(bin);
  }

  /** An offline engine; step() callbacks run every `step` seconds of render time. */
  function offline(dur) {
    const ctx = new OfflineAudioContext(2, Math.round(dur * SR), SR);
    const A = A_().createAudio(SETTINGS, { context: ctx });
    A.unlock();
    A.setListener(0, 1.6, 0, 0);
    return { ctx, A };
  }
  async function render(ctx, A, dur, step, onStep) {
    if (onStep) {
      const q = Math.max(1, Math.round((step * SR) / Q)) * Q, n = Math.floor((dur * SR) / q);
      for (let k = 1; k < n; k++) {
        const t = (k * q) / SR;
        ctx.suspend(t).then(() => { try { onStep(t, k); A.update(q / SR); } finally { ctx.resume(); } });
      }
    }
    return ctx.startRendering();
  }

  // Engines at one sample rate share their noise and reverb buffers, rendered by the first one.
  // Render them from a fixed seed, so every run of this harness hears the same ones.
  { const orig = Math.random; Math.random = mulberry(7); try { offline(0.01); } finally { Math.random = orig; } }

  window.T = {
    names() { const C = A_(); return { sounds: C.SOUND_NAMES, loops: C.LOOP_NAMES, states: C.MUSIC_STATES }; },

    /** API guarantees: no-ops before unlock, warn-once on unknown names, culling, caps. */
    async api() {
      const C = A_(), out = {};
      const warns = [], orig = console.warn;
      console.warn = (...a) => warns.push(a.join(' '));
      try {
        const A = C.createAudio({ master: 0.5 });
        let threw = false;
        try {
          A.play('egg.crack', { x: 1, y: 2, z: 3 }); A.loop('a', 'buggy.engine', { rpm: 1 }); A.stopLoop('a');
          A.setMusic('trail'); A.setMusicParam({ intensity: 1 }); A.setAmbience({ biome: 'grass' }); A.setSlowMo(0.3);
          A.duck(); A.update(0.016); A.suspend(); A.resume(); A.setListener(0, 0, 0, 0); A.setVolumes({ music: 0.2 });
          A.stats();
        } catch { threw = true; }
        out.preUnlockNoThrow = !threw;
        out.preUnlockNoContext = A.context === null && A.ready === false && A.stats().voices === 0;
        A.play('no.such.sound'); A.play('no.such.sound'); A.loop('x', 'no.such.loop', {}); A.setMusic('no.such.state');
        out.unknownWarnOnce = warns.filter((w) => w.includes('no.such.sound')).length === 1 && warns.some((w) => w.includes('no.such.loop')) && warns.some((w) => w.includes('no.such.state'));
        let threw2 = false;
        try { A.play(undefined); A.play('egg.crack', { x: NaN, gain: Infinity, pitch: -1, delay: 'x' }); A.loop(null, 'buggy.roll', null); } catch { threw2 = true; }
        out.badArgsNoThrow = !threw2;
      } finally { console.warn = orig; }

      // offline engine: remembered state, culling, caps, voice limit, slow-mo
      const ctx = new OfflineAudioContext(2, SR * 2, SR);
      const B = C.createAudio({}, { context: ctx });
      B.setMusic('trail', { intensity: 0.5 });
      B.setAmbience({ biome: 'lake', water: 1 });
      B.unlock();
      out.rememberedMusic = B.musicInfo().state === 'trail' && B.ready === true;
      B.setListener(0, 0, 0, 0);
      out.cullFar = B.play('step.sand', { x: 100, y: 0, z: 0 }) === false && B.play('egg.crack', { x: 0, y: 0, z: 141 }) === true && B.play('bird.peck', { x: 141, y: 0, z: 0 }) === false;
      for (let i = 0; i < 10; i++) B.play('bird.peck', { x: 1, y: 0, z: 1 });
      const E = B.engine;
      out.sameNameCap = E.voices.filter((v) => v.name === 'bird.peck' && !v.dying).length <= 4;
      const many = C.SOUND_NAMES.filter((n) => !n.startsWith('sting.'));
      for (let i = 0; i < 60; i++) B.play(many[i % many.length]);
      out.voiceLimit = E.voices.filter((v) => !v.dying).length <= 28;
      out.peakVoices = E.peakVoices;
      B.setSlowMo(0.35);
      for (let i = 0; i < 40; i++) B.update(1 / 60);
      out.slowMo = E.slow < 0.4 && E.slowApplied < 0.4 && E.sfxPitch < 0.8 && E.musicTempo < 0.7;
      B.setSlowMo(1);
      for (let i = 0; i < 80; i++) B.update(1 / 60);
      out.slowMoBack = E.slow > 0.99;
      return out;
    },

    /** One-shot in a fresh engine with reverb, as it would play in the game. */
    async oneShot(name, dur, opts) {
      const { ctx, A } = offline(dur);
      const nodes0 = A.engine.nodeCount;
      const ok = A.play(name, { ...(opts || {}), delay: 0.05 });
      const buf = await render(ctx, A, dur);
      await sleep(5);
      const r = analyze(buf);
      r.ok = ok;
      r.leftVoices = A.engine.voices.length;
      r.leakNodes = A.engine.nodeCount - nodes0;
      r.centroid = spectrum(buf, Math.max(0, r.onset), Math.max(0.1, r.onset + Math.min(r.dur, 1.5) + 0.1)).centroid;
      r.attack = spectrum(buf, Math.max(0, r.onset - 0.002), Math.max(0.1, r.onset + 0.06)).centroid;
      return r;
    },

    /**
     * A one-shot's peak with the limiter bypassed: the mix's own level hierarchy (the limiter
     * squeezes every loud sound towards the same ceiling, so peaks after it barely differ).
     */
    async rawPeak(name, dur) {
      const { ctx, A } = offline(dur), E = A.engine;
      E.mix.disconnect();
      E.mix.connect(E.masterGain);
      A.play(name, { delay: 0.05 });
      return analyze(await render(ctx, A, dur)).peak;
    },

    /**
     * "Audible over everything": the crack at the busiest moment - showdown at full intensity,
     * full wind, the buggy at full throttle and a boss stomp landing with it. Rendered twice with
     * the same random draws (the crack draws from its own), with and without the crack, so the
     * two differ only from the crack on: how far it lifts the mix, 2-6 kHz and overall. (Not to
     * the bit: Chromium sums a node's inputs in an order that varies per run, ~1e-7 apart.)
     */
    async crackOverMix() {
      const one = (withCrack) => seeded(2024, async () => {
        const dur = 3.5, { ctx, A } = offline(dur);
        A.setMusic('showdown', { intensity: 1 });
        A.setAmbience({ biome: 'desert', wind: 1 });
        let hit = false;
        const buf = await render(ctx, A, dur, 0.02, (t) => {
          A.loop('buggy', 'buggy.engine', { x: 0, y: 0.6, z: 2.5, rpm: 1, load: 1, speed: 14 });
          if (hit || t < 2.5) return;
          hit = true;
          A.play('boss.stomp', { x: 3, y: 0, z: 7 });
          if (!withCrack) return;
          const r = Math.random;
          Math.random = mulberry(77);
          try { A.play('egg.crack', { x: 0.8, y: 1, z: 1.5 }); } finally { Math.random = r; }
        });
        return buf;
      });
      const a = await one(false), b = await one(true);
      const L = a.getChannelData(0), M = b.getChannelData(0);
      let i0 = 0;
      while (i0 < L.length && Math.abs(L[i0] - M[i0]) < 1e-4) i0++; // the crack's first sample
      const t0 = i0 / SR, w = 0.06, ea = bandEnergy(a, t0, t0 + w, 2000, 6000), eb = bandEnergy(b, t0, t0 + w, 2000, 6000);
      const dB = (p, q) => 10 * Math.log10(q / Math.max(1e-20, p)), an = analyze(b);
      return { at: t0, band: dB(ea.band, eb.band), all: dB(ea.all, eb.all), peak: an.peak, clip: an.clip, nan: an.nan };
    },

    /**
     * Slow-mo must darken and slow the world but leave UI (and stings) untouched. Both renders of
     * a sound draw the same random numbers, so they differ only by slow-mo.
     */
    async slowmo() {
      const one = (name, slow) => seeded(1234, async () => {
        const { ctx, A } = offline(2.5);
        if (slow < 1) A.setSlowMo(slow);
        const buf = await render(ctx, A, 2.5, 0.02, (t) => { if (t >= 1 && t < 1.02) A.play(name); });
        const a = analyze(buf, 1, 2.5), s = spectrum(buf, 1 + Math.max(0, a.onset), 1 + Math.max(0.1, a.onset + 0.5));
        return { centroid: s.centroid, high: s.high, peak: a.peak };
      });
      const out = {};
      for (const n of ['hit.shot', 'egg.crack', 'ui.click']) {
        const a = await one(n, 1), b = await one(n, 0.35);
        out[n] = { normal: a.centroid, slow: b.centroid, ratio: b.centroid / a.centroid, high: b.high / Math.max(1e-9, a.high), peak: b.peak / a.peak };
      }
      return out;
    },

    /**
     * Indoors must muffle the outside: the town's beds alone (no random calls), then one call
     * from outside placed the same way in both renders.
     */
    async indoors() {
      const one = (indoors) => seeded(99, async () => {
        const dur = 11, { ctx, A } = offline(dur), E = A.engine;
        A.setAmbience({ biome: 'town', wind: 0.5, indoors });
        E.amb.events = []; // no scheduled calls: only the one placed below
        let fired = false;
        const buf = await render(ctx, A, dur, 0.05, (t) => {
          if (fired || t < 8) return;
          fired = true;
          // the same call in both renders: reseeded so its placement and variant match
          const r = Math.random;
          Math.random = mulberry(4242);
          try { E.amb._spawn({ name: 'amb.sign', dist: [12, 12] }); } finally { Math.random = r; }
        });
        const beds = analyze(buf, 2.5, 8), call = analyze(buf, 8, dur);
        return { beds, bedSpec: spectrum(buf, 2.5, 8), call, callSpec: spectrum(buf, 8, dur) };
      });
      return { out: await one(0), in: await one(1) };
    },

    /** Two plays of one name in one engine, reverb off, compared sample by sample. */
    async variation(name) {
      const dur = 5.2, { ctx, A } = offline(dur);
      A.engine.verbOut.gain.value = 0;
      A.play(name, { delay: 0.05 });
      A.play(name, { delay: 2.65 });
      const buf = await render(ctx, A, dur);
      const L = buf.getChannelData(0), off = Math.round(2.6 * SR);
      let same = true, d = 0, e = 0;
      for (let i = 0; i < off; i++) {
        const a = L[i], b = L[i + off] || 0;
        if (a !== b) same = false;
        d += (a - b) * (a - b); e += a * a + b * b;
      }
      return { identical: same, diff: e ? Math.sqrt((2 * d) / e) : 0 };
    },

    async loop(name, sweepSrc) {
      const sweep = (0, eval)(sweepSrc), dur = 5.5, { ctx, A } = offline(dur);
      const nodes0 = A.engine.nodeCount;
      let loops = 0, maxNodes = 0;
      const buf = await render(ctx, A, dur, 0.04, (t) => {
        if (t < 3) A.loop('L', name, sweep(t / 3, t));
        else if (t < 3.05) A.stopLoop('L', 0.25);
        loops = Math.max(loops, A.stats().loops);
        maxNodes = Math.max(maxNodes, A.engine.nodeCount - nodes0);
      });
      await sleep(5);
      const r = analyze(buf, 0, 3), tail = analyze(buf, 4.9, 5.5);
      r.tailPeak = tail.peak;
      r.spec = spectrum(buf, 0.2, 3);
      r.maxNodes = maxNodes;
      r.loops = loops;
      r.leakNodes = A.engine.nodeCount - nodes0;
      return r;
    },

    async music(state, dur, ctl) {
      const { ctx, A } = offline(dur);
      A.setMusic(state, { intensity: 0.5 });
      const buf = await render(ctx, A, dur, 0.05, (t) => ctl && ctl(A, t));
      const r = analyze(buf);
      r.spec = spectrum(buf, 0.5, dur);
      r.onsets = onsets(buf, 0, dur);
      // the ~20 s piece against its quiet loop (which starts after bar 9 / bar 5 of the piece)
      if (state === 'victory' || state === 'defeat') { r.early = analyze(buf, 0.5, 12).rms; r.late = analyze(buf, dur - 8, dur).rms; }
      r.nodes = A.engine.nodeCount;
      return r;
    },

    async transition() {
      const dur = 26, { ctx, A } = offline(dur), marks = [];
      A.setMusic('trail', { intensity: 0.3 });
      const buf = await render(ctx, A, dur, 0.05, (t) => {
        if (t < 7) A.setMusicParam({ intensity: t / 7 });
        else if (t < 7.06) { A.setMusic('raid'); marks.push(['raid', t]); }
        else if (t < 14) A.setMusicParam({ danger: (t - 7) / 7 });
        else if (t < 14.06) { A.setMusic('showdown', { intensity: 0.8 }); marks.push(['showdown', t]); }
        else if (t >= 20 && t < 20.06) { A.setMusic('silence'); marks.push(['silence', t]); }
      });
      await sleep(5);
      const r = analyze(buf, 0, 20);
      r.after = analyze(buf, 24.5, 26).peak; // nothing may hang on after "silence"
      r.seg = [analyze(buf, 1, 7).rms, analyze(buf, 8.5, 14).rms, analyze(buf, 15.5, 20).rms];
      r.marks = marks;
      r.notesLeft = A.engine.counts.note || 0;
      return r;
    },

    /**
     * The world bed for one description: levels, spectrum, beds and the events it scheduled.
     * o.seed: the same random draws on both sides of a comparison; o.only: keep only these
     * scheduled calls ([] = the beds alone), so a random call cannot decide a comparison.
     */
    async ambience(p, dur, o = {}) {
      const go = async () => {
        const { ctx, A } = offline(dur), E = A.engine, events = {}, spawn = E.spawn.bind(E);
        E.spawn = (name, R, opts) => {
          const v = spawn(name, R, opts);
          if (v && R.amb) events[name.slice(4)] = (events[name.slice(4)] || 0) + 1;
          return v;
        };
        if (o.only) E.amb.events = E.amb.events.filter((e) => o.only.includes(e.name));
        A.setAmbience(p);
        const buf = await render(ctx, A, dur, 0.05, () => {});
        const r = analyze(buf, 2.5, dur); // once the beds have faded in
        r.spec = spectrum(buf, 2.5, dur);
        r.events = events;
        r.beds = Object.fromEntries(Object.entries(E.amb.beds).map(([k, S]) => [k, S.lvl || 0])); // bed -> gain
        return r;
      };
      return o.seed ? seeded(o.seed, go) : go();
    },

    /** Renders and returns { wav (base64), analysis } for the WAV dumps. */
    async dump(kind, name, dur) {
      const { ctx, A } = offline(dur);
      let buf;
      if (kind === 'sound') { A.play(name, { delay: 0.05 }); buf = await render(ctx, A, dur); }
      else { A.setMusic(name, { intensity: 0.6 }); buf = await render(ctx, A, dur, 0.05, () => {}); }
      const a = analyze(buf), s = spectrum(buf, Math.max(0, a.onset), dur);
      return { wav: wav(buf), peak: a.peak, rms: a.rms, dur: a.dur, centroid: s.centroid, low: s.low, mid: s.mid, high: s.high, onsets: onsets(buf, 0, dur) };
    },

    /**
     * First plays on a fresh real-time engine, and the warm-up list's coverage: every buffer the
     * catalogue asks for must be warmed after unlock (a plucked / piano note may instead have a
     * warmed neighbour a semitone away to borrow), so after warm-up no first play waits.
     */
    async cold(names) {
      const C = A_(), used = new Set();
      { // what the catalogue asks the cache for: every sound six times, amounts and roles varied
        const { A } = offline(1), E = A.engine, as = E.assets, get = as.get.bind(as);
        as.get = (def, arg) => { used.add(as._key(def, arg)); return get(def, arg); };
        for (const n of C.SOUND_NAMES) {
          for (let k = 0; k < 6; k++) {
            A.play(n, { gain: 0.5, amount: k / 5, role: ['tongue', 'tail', 'eyes', 'scales'][k % 4] });
            for (const v of [...E.voices, ...E.ambVoices]) v.free();
          }
        }
      }
      const A = C.createAudio(SETTINGS);
      A.unlock();
      while (!A.ready) await sleep(1);
      const E = A.engine, warm = new Set([...E.assets.queued.keys(), ...E.assets.pools.keys()]);
      const near = (k) => { // a note with a warmed neighbour a semitone away
        const m = /^(ks:\w+:|piano:)(\d+)$/.exec(k);
        return !!m && [-1, 1].some((d) => warm.has(m[1] + (+m[2] + d)));
      };
      const uncovered = [...used].filter((k) => !warm.has(k) && !near(k));
      // first plays right after ready: nothing rendered yet, so they wait for their buffers
      const plays = [], started = new Set(), spawn = E.spawn.bind(E);
      E.spawn = (n, R, o, s) => { const v = spawn(n, R, o, s); if (v) started.add(n); return v; };
      for (const n of names) {
        const p0 = performance.now(), ok = A.play(n, { x: 2, y: 0, z: 2 });
        plays.push([n, performance.now() - p0, ok]);
      }
      let umax = 0;
      for (let k = 0; k < 120; k++) {
        await sleep(16);
        const u0 = performance.now();
        A.update(0.016);
        umax = Math.max(umax, performance.now() - u0);
      }
      const st = A.stats().deferred, important = names.filter((n) => (E.sfx[n].prio ?? 1) >= 3);
      await A.context.close();
      return { used: used.size, warm: warm.size, uncovered, plays, st, umax, missing: important.filter((n) => !started.has(n)), started: [...started] };
    },

    /** The real-time engine in a busy scene: music, ambience, 3 loops, 60 one-shots. */
    async busy(seconds) {
      const C = A_(), A = C.createAudio(SETTINGS);
      const t0 = performance.now();
      A.unlock();
      while (!A.ready && performance.now() - t0 < 3000) await sleep(1);
      const readyMs = performance.now() - t0;
      const ctx = A.context, ct0 = ctx.currentTime;
      A.setMusic('trail', { intensity: 0.4 });
      A.setAmbience({ biome: 'grass', night: 0.3, wind: 0.6, water: 0.5, fire: 0.4 });
      const pool = C.SOUND_NAMES.filter((n) => !n.startsWith('sting.'));
      // 36 one-shots spread over the scene plus a brawl burst of 24 inside 0.4 s (voice stealing)
      const shots = [], pick = (k) => (k % 6 === 0 ? 'egg.crack' : k % 4 === 0 ? 'step.sand' : pool[(Math.random() * pool.length) | 0]);
      for (let k = 0; k < 36; k++) shots.push({ at: 0.3 + Math.random() * (seconds - 1), name: pick(k) });
      for (let k = 0; k < 24; k++) shots.push({ at: seconds * 0.5 + Math.random() * 0.4, name: pick(k + 1) });
      shots.sort((a, b) => a.at - b.at);
      const upd = [], plays = [], ctrl = [];
      // control: a fixed, allocation-free ~0.5 ms workload timed every frame next to update(), so
      // the report shows how noisy this machine's frame timing is without any audio work at all
      const work = (k) => { let x = 0; for (let i = 0; i < k; i++) x += Math.sin(i * 1e-3); return x; };
      let wn = 20000;
      for (let k = 0; k < 40; k++) work(wn);
      { const c0 = performance.now(); work(wn); wn = Math.round(wn * (0.5 / Math.max(0.05, performance.now() - c0))); }
      let peak = 0, peakNodes = 0, hitches = 0, last = performance.now();
      const start = last;
      while (performance.now() - start < seconds * 1000) {
        await sleep(16);
        const now = performance.now(), dt = (now - last) / 1000, el = (now - start) / 1000;
        last = now;
        A.setListener(Math.sin(el * 0.3) * 20, 1.6, Math.cos(el * 0.3) * 20, el * 0.3);
        A.loop('bug.eng', 'buggy.engine', { rpm: 0.3 + 0.6 * Math.abs(Math.sin(el)), load: Math.sin(el * 2) > 0 ? 0.9 : 0.1, speed: 10, x: 5, y: 0, z: 5 });
        A.loop('bug.roll', 'buggy.roll', { speed: 10, surface: ['sand', 'rock', 'plank'][((el / 3) | 0) % 3], rattle: (el % 5) / 5, x: 5, y: 0, z: 5 });
        A.loop('horse', 'horse.gallop', { speed: 4 + 6 * Math.abs(Math.sin(el * 0.5)), surface: 'sand', x: -8, y: 0, z: 3 });
        if (el > 3 && el < 3.05) A.setMusic('raid');
        if (el > 3) A.setMusicParam({ danger: Math.min(1, (el - 3) / 3) });
        if (el > 6.5 && el < 6.55) A.setMusic('showdown', { intensity: 0.8 });
        if (el > 8 && el < 8.05) A.setSlowMo(0.35);
        if (el > 9 && el < 9.05) A.setSlowMo(1);
        while (shots.length && shots[0].at <= el) {
          const s = shots.shift(), a = Math.random() * 6.28, d = 3 + Math.random() * 35;
          const p0 = performance.now();
          A.play(s.name, { x: Math.sin(a) * d, y: 0, z: Math.cos(a) * d, amount: Math.random() });
          plays.push([s.name, performance.now() - p0]);
        }
        const u0 = performance.now();
        A.update(dt);
        const ms = performance.now() - u0;
        upd.push(ms);
        if (ms > 8) hitches++;
        const c0 = performance.now();
        work(wn);
        ctrl.push(performance.now() - c0);
        const st = A.stats();
        peak = Math.max(peak, st.peakVoices); // sounding voices (st.voices also counts ones fading out after being stolen)
        peakNodes = Math.max(peakNodes, st.nodes);
      }
      const wall = (performance.now() - start) / 1000, audio = ctx.currentTime - ct0;
      for (const id of ['bug.eng', 'bug.roll', 'horse']) A.stopLoop(id, 0.2);
      A.setMusic('silence');
      const st = A.stats();
      let bytes = 0; // pre-rendered buffers held by this engine, and by asset family (ks, piano...)
      const fam = new Map();
      for (const [key, pool] of A.engine.assets.pools) {
        for (const b of pool) { const n = b.length * b.numberOfChannels * 4, f = key.split(':')[0]; bytes += n; fam.set(f, (fam.get(f) || 0) + n); }
      }
      const cacheTop = [...fam].sort((a, b) => b[1] - a[1]).slice(0, 3).map(([f, n]) => `${f} ${(n / 1048576).toFixed(1)}`).join(', ');
      const sorted = [...upd].sort((a, b) => a - b), worstPlay = plays.reduce((m, p) => (p[1] > m[1] ? p : m), ['', 0]);
      const cs = [...ctrl].sort((a, b) => a - b);
      const res = {
        readyMs, frames: upd.length, updAvg: upd.reduce((a, b) => a + b, 0) / upd.length, updP95: sorted[Math.floor(sorted.length * 0.95)],
        updP99: sorted[Math.floor(sorted.length * 0.99)], ctrlMed: cs[cs.length >> 1], ctrlMax: cs[cs.length - 1], ctrlOver8: cs.filter((x) => x > 8).length,
        updMax: sorted[sorted.length - 1], hitches, peakVoices: Math.max(peak, st.peakVoices), peakNodes, endNodes: st.nodes, pending: st.jobs,
        played: plays.length, playMaxMs: worstPlay[1], playMaxName: worstPlay[0], firstUseRenderMs: st.firstUseRenderMs, clockRatio: audio / wall, sampleRate: ctx.sampleRate,
        baseLatency: ctx.baseLatency, worstMs: st.worstMs, worstSlice: st.worstSlice, bgMs: A.engine.assets.bgMs,
        deferred: st.deferred, cacheMB: bytes / 1048576, cacheTop,
      };
      await ctx.close();
      return res;
    },
  };
}

// ----------------------------------------------------------------------------- the run
const rows = [];
let fails = 0;
const fmt = (x, d = 3) => (typeof x === 'number' ? (Math.abs(x) >= 100 ? x.toFixed(0) : x.toFixed(d)) : String(x));
function check(group, name, ok, detail) {
  rows.push([group, name, ok ? 'PASS' : 'FAIL', detail]);
  if (!ok) fails++;
}
const say = (s) => process.stdout.write(`${s}\n`);

function loadPlaywright() {
  const require = createRequire(import.meta.url);
  try { return require('playwright'); } catch { /* fall through to the global install */ }
  const root = execSync('npm root -g', { encoding: 'utf8' }).trim();
  return require(join(root, 'playwright'));
}

async function main() {
  mkdirSync(OUT, { recursive: true });
  const bundlePath = join(OUT, 'audio-bundle.js');
  await build({ entryPoints: [join(ROOT, 'src/client/src/audio/index.js')], bundle: true, format: 'iife', globalName: 'ChromaAudio', target: 'es2022', outfile: bundlePath, logLevel: 'error' });
  const { chromium } = loadPlaywright();
  const browser = await chromium.launch();
  const page = await browser.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  await page.setContent('<!doctype html><title>audio-check</title>');
  await page.addScriptTag({ content: readFileSync(bundlePath, 'utf8') });
  await page.addScriptTag({ content: `(${lib.toString()})();` });
  const T = (fn, ...a) => page.evaluate(([f, x]) => window.T[f](...x), [fn, a]);
  const t0 = Date.now();

  // 1. catalogue + API -------------------------------------------------------------------
  const names = await T('names');
  const missing = SPEC_SOUNDS.filter((n) => !names.sounds.includes(n)), extra = names.sounds.filter((n) => !SPEC_SOUNDS.includes(n));
  check('catalogue', 'SOUND_NAMES', !missing.length, `${names.sounds.length} names; missing: ${missing.join(' ') || 'none'}; extra: ${extra.join(' ') || 'none'}`);
  const ml = SPEC_LOOPS.filter((n) => !names.loops.includes(n)), ms = SPEC_STATES.filter((n) => !names.states.includes(n));
  check('catalogue', 'LOOP_NAMES', !ml.length, `${names.loops.length} loops; missing: ${ml.join(' ') || 'none'}`);
  check('catalogue', 'MUSIC_STATES', !ms.length, `${names.states.length} states; missing: ${ms.join(' ') || 'none'}`);
  const api = await T('api');
  for (const [k, v] of Object.entries(api)) if (typeof v === 'boolean') check('api', k, v, '');
  say(`catalogue + api checked (${((Date.now() - t0) / 1000).toFixed(1)} s)`);

  // 2. one-shots ---------------------------------------------------------------------------
  const sounds = names.sounds.filter(want);
  const shotRows = [];
  for (const n of sounds) {
    const dur = n.startsWith('sting.') || n === 'egg.golden_crack' || n === 'boss.down' ? 9 : 6;
    const r = await T('oneShot', n, dur);
    const ok = r.ok && r.nan === 0 && r.clip === 0 && r.peak >= 0.02 && r.peak <= 1 && r.rms50 >= 0.004 && r.dur >= 0.02 && r.dur <= dur - 0.3 && r.tail < 2e-4 && r.leftVoices === 0;
    shotRows.push([n, r]);
    if (!ok) check('one-shot', n, false, `played=${r.ok} peak=${fmt(r.peak)} rms50=${fmt(r.rms50, 4)} dur=${fmt(r.dur, 2)}s tail=${r.tail.toExponential(1)} nan=${r.nan} clip=${r.clip} voicesLeft=${r.leftVoices}`);
  }
  if (shotRows.length) {
    const passed = shotRows.filter(([n]) => !rows.some((x) => x[1] === n && x[2] === 'FAIL')).length;
    const peaks = shotRows.map(([, r]) => r.peak), durs = shotRows.map(([, r]) => r.dur);
    check('one-shot', `all ${shotRows.length} rendered`, passed === shotRows.length, `${passed}/${shotRows.length} pass; peak ${fmt(Math.min(...peaks))}..${fmt(Math.max(...peaks))}; audible ${fmt(Math.min(...durs), 2)}..${fmt(Math.max(...durs), 2)} s`);
    const leaks = shotRows.filter(([, r]) => r.leakNodes !== 0).map(([n, r]) => `${n}:${r.leakNodes}`);
    check('one-shot', 'nodes freed after play', leaks.length === 0, leaks.length ? leaks.slice(0, 8).join(' ') : 'every voice disconnected its nodes');
  }
  const crack = shotRows.find(([n]) => n === 'egg.crack');
  if (crack) {
    // The mix's hierarchy is judged before the limiter: after it every loud sound sits near the
    // same ceiling. The crack's quietest of 3 renders against each world sound close to it.
    const near = shotRows.filter(([n, r]) => n !== 'egg.crack' && !n.startsWith('sting.') && r.peak > 0.8 * crack[1].peak).map(([n]) => n);
    const durOf = (n) => (n === 'egg.golden_crack' || n === 'boss.down' ? 9 : 6);
    let crackRaw = Infinity;
    for (let k = 0; k < 3; k++) crackRaw = Math.min(crackRaw, await T('rawPeak', 'egg.crack', 3));
    const louder = [];
    for (const n of near) { const p = await T('rawPeak', n, durOf(n)); if (p >= crackRaw) louder.push(`${n} ${fmt(p)}`); }
    check('one-shot', 'egg.crack stands out', crack[1].peak >= 0.3 && crack[1].attack > 2000 && louder.length <= 3,
      `peak ${fmt(crack[1].peak)} after the limiter, ${fmt(crackRaw)} before it; louder world sfx before it: ${louder.join(', ') || 'none'} (of ${near.length} within 2 dB after it); attack centroid ${fmt(crack[1].attack, 0)} Hz, whole ${fmt(crack[1].centroid, 0)} Hz`);
    // "audible over everything", measured: the busiest moment with and without the crack
    const mix = await T('crackOverMix');
    check('one-shot', 'egg.crack over a busy mix', mix.nan === 0 && mix.clip === 0 && mix.band >= 6,
      `showdown at full intensity, full wind, the buggy flat out and a boss stomp with it: the crack (at ${fmt(mix.at, 3)} s) lifts 2-6 kHz by ${fmt(mix.band, 1)} dB over its first 60 ms; full-band level ${mix.all >= 0 ? '+' : ''}${fmt(mix.all, 1)} dB (the limiter dips the rest under it)`);
  }
  say(`one-shots rendered (${((Date.now() - t0) / 1000).toFixed(1)} s)`);
  if (want('slowmo')) {
    // world: lower (pitch x0.73 at 0.35) and duller (low-pass); UI: the same sound, sample for sample
    const sm = await T('slowmo'), d = (k) => `${k} ${fmt(sm[k].normal, 0)}->${fmt(sm[k].slow, 0)} Hz`;
    const darker = (k) => sm[k].ratio < 0.8 && sm[k].high < 0.5, same = (k) => Math.abs(sm[k].ratio - 1) < 0.02 && Math.abs(sm[k].peak - 1) < 0.02;
    check('api', 'slow-mo darkens world, not UI', darker('hit.shot') && darker('egg.crack') && same('ui.click'),
      `${d('hit.shot')} (highs x${fmt(sm['hit.shot'].high, 2)}), ${d('egg.crack')} (highs x${fmt(sm['egg.crack'].high, 2)}), ${d('ui.click')} (peak x${fmt(sm['ui.click'].peak, 3)})`);
  }

  // variation
  const vary = sounds.filter(MUST_VARY), same = [];
  let minDiff = Infinity;
  for (const n of vary) {
    const r = await T('variation', n);
    if (r.identical || r.diff < 0.05) same.push(`${n}(${fmt(r.diff)})`);
    minDiff = Math.min(minDiff, r.diff);
  }
  if (vary.length) check('variation', `${vary.length} must-vary sounds`, same.length === 0, same.length ? `identical/too similar: ${same.join(' ')}` : `no two plays alike; smallest normalised difference ${fmt(minDiff)}`);
  say(`variation checked (${((Date.now() - t0) / 1000).toFixed(1)} s)`);

  // 3. loops -------------------------------------------------------------------------------
  // (source strings: they run inside the page; u = 0..1 over the first 3 s, t = seconds)
  const sweeps = {
    'buggy.engine': '(u, t) => ({ rpm: 0.1 + 0.9 * u, load: t < 2.2 ? 0.95 : 0.05, speed: 20 * u, x: 4, y: 0, z: 4 + 6 * u })',
    'buggy.roll': "(u) => ({ speed: 2 + 14 * u, surface: ['sand', 'grass', 'rock', 'road', 'mud', 'salt', 'forest', 'plank', 'water'][Math.min(8, (u * 9) | 0)], rattle: u, x: 3, y: 0, z: 3 })",
    'buggy.skid': '(u) => ({ amount: Math.sin(Math.PI * u) })',
    'horse.gallop': "(u) => ({ speed: 1 + 11 * u, surface: u < 0.5 ? 'sand' : u < 0.75 ? 'rock' : 'plank', x: -3, y: 0, z: 2 })",
    'plane.engine': '(u) => ({ throttle: u, speed: 50 * u, altitude: 200 * u })',
    'plane.wind': '(u) => ({ speed: 80 * u })',
    'paint.brush': '(u) => ({ progress: u })',
    'hold.channel': '(u) => ({ progress: u })',
    'showdown.hold': "(u) => ({ side: u < 0.5 ? 'posse' : 'bird', progress: u })",
    'alarm.bell': '() => ({ x: 0, y: 3, z: 12 })',
  };
  for (const n of names.loops.filter(want)) {
    const r = await T('loop', n, sweeps[n] || '() => ({})');
    const ok = r.nan === 0 && r.clip === 0 && r.peak > 0.01 && r.peak <= 1 && r.rms > 0.002 && r.tailPeak < 1e-3 && r.leakNodes === 0;
    check('loop', n, ok, `peak ${fmt(r.peak)} rms ${fmt(r.rms, 4)} centroid ${fmt(r.spec.centroid, 0)} Hz, ${r.maxNodes} nodes max, after stop ${r.tailPeak.toExponential(1)}, leaked ${r.leakNodes}`);
  }
  say(`loops rendered (${((Date.now() - t0) / 1000).toFixed(1)} s)`);

  // music ----------------------------------------------------------------------------------
  const ctl = {
    trail: '(A, t) => A.setMusicParam({ intensity: Math.min(1, t / 16) })',
    raid: '(A, t) => A.setMusicParam({ danger: Math.min(1, t / 16) })',
    showdown: '(A, t) => A.setMusicParam({ intensity: Math.min(1, t / 16) })',
    boss: '(A, t) => A.setMusicParam({ intensity: Math.min(1, t / 16) })',
  };
  const mdur = QUICK ? 10 : 20;
  for (const s of names.states.filter(want)) {
    const end = s === 'victory' || s === 'defeat'; // long enough to reach the quiet loop
    const r = await page.evaluate(([st, d, c]) => window.T.music(st, d, c ? eval(c) : null), [s, end ? 34 : mdur, ctl[s] || null]);
    const bands = [r.spec.low, r.spec.mid, r.spec.high].filter((x) => x > 0.03).length;
    let ok, detail;
    if (s === 'silence') { ok = r.peak < 1e-4 && r.nan === 0; detail = `peak ${r.peak.toExponential(1)}`; }
    else {
      ok = r.nan === 0 && r.clip === 0 && r.peak > 0.05 && r.peak <= 1 && r.rms > 0.01 && bands >= 2;
      if (end && !(r.late < 0.7 * r.early)) ok = false;
      detail = `peak ${fmt(r.peak)} rms ${fmt(r.rms, 4)} bands L/M/H ${fmt(r.spec.low, 2)}/${fmt(r.spec.mid, 2)}/${fmt(r.spec.high, 2)} centroid ${fmt(r.spec.centroid, 0)} Hz onsets ${r.onsets}${r.early ? `, piece ${fmt(r.early, 3)} -> loop ${fmt(r.late, 3)} rms` : ''}`;
    }
    check('music', s, ok, detail);
  }
  if (want('transition')) {
    const tr = await T('transition');
    check('music', 'trail>raid>showdown>silence', tr.nan === 0 && tr.clip === 0 && tr.after < 1e-4 && tr.seg.every((x) => x > 0.01), `segment rms ${tr.seg.map((x) => fmt(x, 3)).join(' / ')}, after silence peak ${tr.after.toExponential(1)}, notes still alive ${tr.notesLeft}`);
  }
  say(`music rendered (${((Date.now() - t0) / 1000).toFixed(1)} s)`);

  // ambience: every biome by day and night, then each param must audibly do its job ------------
  if (want('ambience')) {
    const adur = QUICK ? 10 : 16, base = { wind: 0.5, water: 0, fire: 0, altitude: 0, indoors: 0 };
    const amb = (p, o) => T('ambience', { ...base, ...p }, adur, o || {});
    const evs = (r) => Object.entries(r.events).map(([k, n]) => (n > 1 ? `${k}x${n}` : k)).join(' ') || 'none';
    const beds = (r) => Object.entries(r.beds).filter(([, g]) => g >= 0.005).map(([k, g]) => `${k} ${g.toFixed(2)}`).join(', ') || '(wind only)';
    const bed = (r, k) => r.beds[k] || 0;
    for (const biome of ['desert', 'grass', 'forest', 'marsh', 'lake', 'mesa', 'town', 'nest']) {
      for (const night of [0, 1]) {
        const r = await amb({ biome, night, water: biome === 'lake' || biome === 'marsh' ? 0.8 : 0 });
        const ok = r.nan === 0 && r.clip === 0 && r.rms > 0.002 && r.peak < 0.5;
        check('ambience', `${biome} ${night ? 'night' : 'day'}`, ok, `peak ${fmt(r.peak)} rms ${fmt(r.rms, 4)} centroid ${fmt(r.spec.centroid, 0)} Hz; beds ${beds(r)}; events ${evs(r)}`);
      }
    }
    // Each param against its absence: both renders draw the same random numbers and carry only
    // the calls that param drives (the fire's pops), so a random owl cannot decide the result.
    const pair = async (name, lo, hi, test, why, o) => {
      const a = await amb(lo, o), b = await amb(hi, o), ok = a.nan === 0 && b.nan === 0 && b.clip === 0 && test(a, b);
      check('ambience', name, ok, `${why(a, b)}`);
    };
    const ratio = (a, b) => b.rms / Math.max(1e-6, a.rms);
    await pair('wind 0 -> 1', { biome: 'desert', wind: 0 }, { biome: 'desert', wind: 1 }, (a, b) => ratio(a, b) > 1.5, (a, b) => `rms x${fmt(ratio(a, b), 2)}`, { seed: 11, only: [] });
    await pair('water 0 -> 1 (lake)', { biome: 'lake' }, { biome: 'lake', water: 1 }, (a, b) => ratio(a, b) > 1.5, (a, b) => `rms x${fmt(ratio(a, b), 2)}, lap ${fmt(bed(a, 'lap'), 3)} -> ${fmt(bed(b, 'lap'), 3)}, creek ${fmt(bed(a, 'creek'), 3)} -> ${fmt(bed(b, 'creek'), 3)}`, { seed: 12, only: [] });
    // pops: ~0.5 a second at fire 1, so ~8 expected in the render; 3 or more proves they are scheduled
    await pair('fire 0 -> 1', { biome: 'desert', night: 1 }, { biome: 'desert', night: 1, fire: 1 }, (a, b) => ratio(a, b) > 1.5 && (b.events.pop || 0) >= 3, (a, b) => `rms x${fmt(ratio(a, b), 2)}, ${b.events.pop || 0} pops`, { seed: 13, only: ['amb.pop'] });
    await pair('altitude 0 -> 1', { biome: 'grass' }, { biome: 'grass', altitude: 1 }, (a, b) => ratio(a, b) > 1.3, (a, b) => `rms x${fmt(ratio(a, b), 2)}, low band ${fmt(a.spec.low, 2)} -> ${fmt(b.spec.low, 2)}`, { seed: 14, only: [] });
    { // indoors: random calls would decide a bed-vs-bed comparison, so the beds are compared
      // without them, and one call from outside is placed the same way in both renders
      const io = await T('indoors'), a = io.out, b = io.in, x = (p, q) => q / Math.max(1e-9, p);
      // the outside's share of the bed: what is above 250 Hz (the room tone is all below it)
      const outside = (r) => r.beds.rms * Math.sqrt(r.bedSpec.mid + r.bedSpec.high);
      const ok = [a, b].every((r) => r.beds.nan === 0 && r.call.nan === 0 && r.call.clip === 0)
        && b.bedSpec.centroid < 0.6 * a.bedSpec.centroid && b.beds.rms < 0.5 * a.beds.rms && outside(b) < 0.3 * outside(a)
        && b.callSpec.centroid < 0.6 * a.callSpec.centroid && b.call.rms50 < 0.35 * a.call.rms50;
      check('ambience', 'indoors 0 -> 1 (town)', ok, `beds: centroid ${fmt(a.bedSpec.centroid, 0)} -> ${fmt(b.bedSpec.centroid, 0)} Hz, rms x${fmt(x(a.beds.rms, b.beds.rms), 2)} (above 250 Hz x${fmt(x(outside(a), outside(b)), 2)}); a creaking sign outside: centroid ${fmt(a.callSpec.centroid, 0)} -> ${fmt(b.callSpec.centroid, 0)} Hz, loudest 50 ms x${fmt(x(a.call.rms50, b.call.rms50), 2)}`);
    }
    await pair('day -> night (grass)', { biome: 'grass' }, { biome: 'grass', night: 1 }, (a, b) => bed(a, 'insects') > 3 * bed(b, 'insects') && bed(b, 'crickets') > 3 * bed(a, 'crickets'), (a, b) => `insects ${fmt(bed(a, 'insects'), 3)} -> ${fmt(bed(b, 'insects'), 3)}, crickets ${fmt(bed(a, 'crickets'), 3)} -> ${fmt(bed(b, 'crickets'), 3)}, centroid ${fmt(a.spec.centroid, 0)} -> ${fmt(b.spec.centroid, 0)} Hz`);
    say(`ambience rendered (${((Date.now() - t0) / 1000).toFixed(1)} s)`);
  }

  // 4. WAV dumps -----------------------------------------------------------------------------
  const dumps = [['sound', 'egg.crack', 1.5, 'crack.wav'], ['sound', 'paint.done', 2, 'paint_done.wav'], ['music', 'trail', 12, 'trail_12s.wav'], ['music', 'showdown', 12, 'showdown_12s.wav']];
  const dumpRows = [];
  if (want('dumps')) {
    for (const [kind, name, dur, file] of dumps) {
      const r = await T('dump', kind, name, dur);
      writeFileSync(join(OUT, file), Buffer.from(r.wav, 'base64'));
      dumpRows.push([file, r]);
    }
  }

  // 5. real-time: first plays on a fresh engine, then a busy scene ----------------------------
  if (want('cold')) {
    const heavy = ['showdown.win', 'sting.victory', 'sting.day', 'boss.phase', 'hold.win', 'showdown.start', 'camp.verdict_out', 'ui.join', 'egg.crack', 'step.sand'];
    const c = await T('cold', heavy), worst = c.plays.reduce((m, p) => (p[1] > m[1] ? p : m), ['', 0]);
    check('realtime', 'warm-up coverage', c.uncovered.length === 0, `${c.used} buffers used by the catalogue, ${c.warm} warmed after unlock; not covered: ${c.uncovered.join(' ') || 'none'}`);
    // all at once right after ready: a worst case. Important (prio 3) sounds must all play; an
    // ordinary one may be dropped if its buffers would make it more than ~0.35 s late
    const S = c.st, skipped = heavy.filter((n) => !c.started.includes(n));
    check('realtime', 'first plays (cold engine)', worst[1] < 8 && !c.missing.length && S.waiting === 0 && c.plays.every((p) => p[2]),
      `${c.plays.length} heavy sounds right after ready: worst play() ${fmt(worst[1], 2)} ms (${worst[0]}), ${S.deferred} waited for buffers (worst ${fmt(S.worstWait * 1000, 0)} ms), ${S.replayed} played late, dropped: ${skipped.join(' ') || 'none'}; update() max ${fmt(c.umax, 2)} ms`);
  }
  let busy = null;
  if (want('busy')) {
    busy = await T('busy', QUICK ? 5 : 10);
    check('realtime', 'unlock -> ready', busy.readyMs < 400, `${fmt(busy.readyMs, 1)} ms`);
    const W = busy.worstMs;
    // Frame budget: average under 2.5 ms; p99 under the engine's own 6 ms per-frame target (in the
    // first seconds after unlock, renders may fill a frame up to it while a sound or the score
    // waits for a buffer); at most one frame in ~500 over 8 ms. A single long frame is tolerated
    // because this machine stalls now and then with no audio work at all (the control workload's
    // own worst frame is printed alongside to show it).
    check('realtime', 'update() cost', busy.updAvg < 2.5 && busy.updP99 < 6 && busy.hitches <= Math.max(1, Math.floor(busy.frames / 500)), `avg ${fmt(busy.updAvg)} ms, p95 ${fmt(busy.updP95)} ms, p99 ${fmt(busy.updP99)} ms, max ${fmt(busy.updMax)} ms over ${busy.frames} frames (${busy.hitches} over 8 ms)`);
    check('realtime', 'update() worst parts', true, `music ${fmt(W.music, 2)}, loops ${fmt(W.loops, 2)}, ambience ${fmt(W.amb, 2)}, background renders ${fmt(W.jobs, 2)} ms (${fmt(busy.bgMs, 0)} ms in total; worst slice ${fmt(busy.worstSlice.ms, 2)} ms ${busy.worstSlice.key}), one reverb part's setup ${fmt(W.verb ?? 0, 2)} ms`);
    check('realtime', 'machine noise (control)', true, `a fixed ${fmt(busy.ctrlMed, 2)} ms workload timed each frame: max ${fmt(busy.ctrlMax, 2)} ms, ${busy.ctrlOver8} frames over 8 ms`);
    check('realtime', 'voices', busy.peakVoices <= 28, `peak ${busy.peakVoices} one-shot voices, ${busy.played} plays`);
    check('realtime', 'nodes', busy.peakNodes < 1500, `peak ${busy.peakNodes} live AudioNodes, ${busy.endNodes} at the end, ${busy.pending} renders still queued; ${fmt(busy.cacheMB, 1)} MB of buffers cached (MB: ${busy.cacheTop})`);
    check('realtime', 'play() cost', busy.playMaxMs < 8, `worst ${fmt(busy.playMaxMs, 2)} ms (${busy.playMaxName}); worst first-use render ${fmt(busy.firstUseRenderMs, 2)} ms`);
    const D = busy.deferred;
    check('realtime', 'first plays (busy)', D.dropped === 0, `${D.deferred} waited for their buffers (worst ${fmt(D.worstWait * 1000, 0)} ms), ${D.replayed} played, ${D.dropped} dropped`);
    check('realtime', 'audio clock', busy.clockRatio > 0.95, `context advanced ${fmt(busy.clockRatio)} s per wall second at ${busy.sampleRate} Hz`);
  }
  check('page', 'no uncaught errors', errors.length === 0, errors.slice(0, 3).join(' | ') || 'none');
  await browser.close();

  // ---------------------------------------------------------------------------- report
  say('');
  const w = [10, 30, 5];
  say(`${'group'.padEnd(w[0])} ${'check'.padEnd(w[1])} ${'res'.padEnd(w[2])} detail`);
  say('-'.repeat(120));
  for (const [g, n, r, d] of rows) say(`${g.padEnd(w[0])} ${n.padEnd(w[1])} ${r.padEnd(w[2])} ${d}`);
  if (dumpRows.length) {
    say('');
    say(`WAV dumps in ${OUT}:`);
    for (const [f, r] of dumpRows) say(`  ${f.padEnd(18)} peak ${fmt(r.peak)} rms ${fmt(r.rms, 4)} audible ${fmt(r.dur, 2)} s centroid ${fmt(r.centroid, 0)} Hz bands L/M/H ${fmt(r.low, 2)}/${fmt(r.mid, 2)}/${fmt(r.high, 2)} onsets ${r.onsets}`);
  }
  if (shotRows.length && args.includes('--table')) {
    say('');
    for (const [n, r] of shotRows) say(`  ${n.padEnd(24)} peak ${fmt(r.peak)} rms ${fmt(r.rms, 4)} audible ${fmt(r.dur, 2)} s centroid ${fmt(r.centroid, 0)} Hz`);
  }
  const total = rows.length;
  say('');
  say(`${total - fails} passed, ${fails} failed (${((Date.now() - t0) / 1000).toFixed(1)} s)`);
  process.exit(fails ? 1 : 0);
}

main().catch((err) => { console.error(err); process.exit(2); });
