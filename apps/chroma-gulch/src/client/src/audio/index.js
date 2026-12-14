// Chroma Gulch audio: a fully procedural WebAudio engine (no samples, no downloads). See
// docs/AUDIO.md for the architecture and the catalogue.
//
//   const audio = createAudio({ master, music, sfx, ambience });
//   audio.unlock();           // from a user gesture
//   audio.update(dt);         // every frame
//
// Before unlock every call is a safe no-op: one-shots and loops are dropped (nothing is queued),
// while state the game describes (volumes, listener, music state and params, ambience, slow-mo)
// is remembered and applied the moment the context starts. Nothing here ever throws.
import { Engine } from './engine.js';
import { Music, MUSIC_STATES } from './music.js';
import { Ambience } from './ambience.js';
import { SFX, SOUND_NAMES, CRITICAL, warmList } from './sfx.js';
import { LOOPS, LOOP_NAMES } from './loops.js';
import { clamp, fin } from './util.js';

export { SOUND_NAMES, LOOP_NAMES, MUSIC_STATES };

const VOL_KEYS = ['master', 'music', 'sfx', 'ambience'];
const VOL_DEFAULT = { master: 0.8, music: 0.6, sfx: 0.9, ambience: 0.7 };

/**
 * settings: { master, music, sfx, ambience } (0..1; other keys ignored).
 * deps.context: an AudioContext or OfflineAudioContext to run on instead of creating one
 * (tests render through an OfflineAudioContext this way).
 */
export function createAudio(settings = {}, deps = {}) {
  let ctx = (deps && deps.context) || null, E = null, failed = false;
  const mem = { vols: {}, listener: null, music: null, musicOpts: {}, musicParam: {}, amb: null, slow: 1 };
  for (const k of VOL_KEYS) mem.vols[k] = clamp(fin(settings && settings[k], VOL_DEFAULT[k]));
  const warned = new Set();
  const warn = (key, msg, err) => {
    if (warned.has(key)) return;
    warned.add(key);
    try { console.warn(`[audio] ${msg}`, err || ''); } catch { /* no console */ }
  };
  const guard = (name, fn, fallback) => (...args) => {
    try { return fn(...args); } catch (err) { warn(`err:${name}`, `${name}() failed`, err); return fallback; }
  };
  const running = () => !!E && (E.offline || ctx.state === 'running');

  function boot() {
    if (!ctx) {
      const AC = globalThis.AudioContext || globalThis.webkitAudioContext;
      if (!AC) { failed = true; warn('noctx', 'WebAudio is not available'); return; }
      try { ctx = new AC({ latencyHint: 'interactive' }); } catch { ctx = new AC(); }
    }
    E = new Engine(ctx, mem.vols, { sfx: SFX, loops: LOOPS });
    E.music = new Music(E);
    E.amb = new Ambience(E);
    // state the game described before the first gesture
    if (mem.listener) E.setListener(...mem.listener);
    if (mem.slow !== 1) E.setSlowMo(mem.slow);
    if (mem.amb) E.amb.set(mem.amb);
    E.music.param(mem.musicParam);
    if (mem.music) E.music.set(mem.music, { ...mem.musicOpts, immediate: true });
    // Nothing renders here (unlock runs inside a click and must not stall it): the crack family
    // jumps the background queue, everything else follows in slices of a couple of ms per frame.
    // An offline test context renders on first use instead.
    if (!E.offline) {
      for (const [def, arg, upto] of warmList()) E.assets.prewarm(def, arg, false, upto);
      for (const [def, arg] of CRITICAL) E.assets.prewarm(def, arg, 2, 1);
    }
  }

  const api = {
    unlock: guard('unlock', () => {
      if (failed) return;
      if (!E) boot();
      if (!E || E.offline || ctx.state === 'running' || ctx.state === 'closed') return;
      const p = ctx.resume();
      if (p && p.catch) p.catch(() => {});
      // iOS Safari only unmutes a context that plays something inside the gesture
      const s = ctx.createBufferSource();
      s.buffer = ctx.createBuffer(1, 1, ctx.sampleRate);
      s.connect(ctx.destination);
      s.start();
    }),

    get ready() { return running(); },

    setVolumes: guard('setVolumes', (v) => {
      if (!v) return;
      for (const k of VOL_KEYS) if (v[k] !== undefined) mem.vols[k] = clamp(fin(v[k], mem.vols[k]));
      if (E) E.setVolumes(mem.vols);
    }),

    setListener: guard('setListener', (x, y, z, yaw) => {
      mem.listener = [x, y, z, yaw];
      if (E) E.setListener(x, y, z, yaw);
    }),

    /**
     * Plays a one-shot; returns true if a voice started, or will within a few frames (a first play
     * waiting for its buffers to render); false: culled, stolen out, or not unlocked yet.
     */
    play: guard('play', (name, opts) => {
      if (!SFX[name]) { warn(`name:${name}`, `unknown sound "${name}"`); return false; }
      if (!running()) return false;
      const n = E.deferStats.deferred;
      return !!E.spawn(name, SFX[name], opts || {}) || E.deferStats.deferred > n;
    }, false),

    loop: guard('loop', (id, name, params) => {
      if (!LOOPS[name]) { warn(`loop:${name}`, `unknown loop "${name}"`); return; }
      if (!running()) return;
      E.loop(id, name, params || {});
    }),

    stopLoop: guard('stopLoop', (id, fade = 0.25) => { if (E) E.stopLoop(id, fade); }),

    setMusic: guard('setMusic', (state, opts) => {
      if (!MUSIC_STATES.includes(state)) { warn(`music:${state}`, `unknown music state "${state}"`); return; }
      mem.music = state;
      mem.musicOpts = { ...(opts || {}) };
      if (mem.musicOpts.intensity !== undefined) mem.musicParam.intensity = mem.musicOpts.intensity;
      if (E) E.music.set(state, opts || {});
    }),

    setMusicParam: guard('setMusicParam', (p) => {
      if (!p) return;
      for (const k of ['intensity', 'danger']) if (p[k] !== undefined) mem.musicParam[k] = p[k];
      if (E) E.music.param(p);
    }),

    setAmbience: guard('setAmbience', (p) => {
      if (!p) return;
      mem.amb = { ...(mem.amb || {}), ...p };
      if (E) E.amb.set(p);
    }),

    setSlowMo: guard('setSlowMo', (scale) => {
      mem.slow = clamp(fin(scale, 1), 0.1, 1);
      if (E) E.setSlowMo(mem.slow);
    }),

    duck: guard('duck', (amount = 0.5, seconds = 1.2) => { if (running()) E.duck(amount, seconds); }),

    update: guard('update', (dt) => { if (running()) E.update(dt); }),

    suspend: guard('suspend', () => {
      if (E && !E.offline && ctx.state === 'running') { const p = ctx.suspend(); if (p && p.catch) p.catch(() => {}); }
    }),

    resume: guard('resume', () => {
      if (E && !E.offline && ctx.state !== 'running' && ctx.state !== 'closed') { const p = ctx.resume(); if (p && p.catch) p.catch(() => {}); }
    }),

    stats: guard('stats', () => (E ? E.stats() : { voices: 0, loops: 0, cpuHint: 0 }), { voices: 0, loops: 0, cpuHint: 0 }),

    // ---- extras (debugging and tests) ----
    get context() { return ctx; },
    get engine() { return E; },
    /** { state, playing, bar } of the score. */
    musicInfo: guard('musicInfo', () => (E ? E.music.info : null), null),
    /** Pending background renders (0 once everything is warm). */
    pending: guard('pending', () => (E ? E.assets.pending : 0), 0),
  };
  return api;
}
