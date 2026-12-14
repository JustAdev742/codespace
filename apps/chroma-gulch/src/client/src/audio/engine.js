// Engine core: the node graph (buses, reverb, slow-mo filter, limiter), node bookkeeping, the
// one-shot voice pool (concurrency, stealing, culling) and spatialisation.
//
//   music ─vol─duck─┐                       ┌─ comp ─ softclip ─ master ─ destination
//   amb ───vol─duck─┼─ world ─ slowLP ─ mix ┤
//   sfx ───vol──────┘                       │ (sting and ui buses join the mix after slow-mo)
//   every bus also has a reverb send ─ (slowLP) ─ verb ─ 4 convolver parts ─┘
//
// Nothing heavy happens at construction: the reverb's impulse response and the pink / brown
// noise render as background slices in the first frames after unlock, and the IR is convolved
// in four parts (the later ones delayed) so that each part's main-thread FFT setup (~3 ms)
// lands on its own frame instead of one ~10 ms stall. Oscillator wave tables are built one per
// frame the same way (shape()). Likewise a one-shot never renders its buffers or builds a wave
// table on the spot in real time: a first play that finds one missing is deferred (_defer).
import { clamp, fin, smooth } from './util.js';
import { Assets } from './assets.js';
import { NOISE, IR } from './renders.js';

export const MAX_VOICES = 28;
export const MAX_AMB = 10;
export const MAX_SAME = 4;
export const CULL = 140;
export const REF = 7;

export const VERB_PARTS = 4;
const FRAME_MS = 6; // update() aims to stay under this: background work only fills what is left
// A first play whose buffers are still rendering is replayed when they exist, if within this
// many seconds (stings and other prio-3 sounds may wait longer: late beats missing for those).
const DEFER_MAX = 0.35, DEFER_MAX_IMPORTANT = 1.5;
const REPLAY_MS = 2; // a frame starts no more replays once it has spent this long on them

const taper = (v) => { const x = clamp(fin(v, 0)); return x * x; }; // slider -> gain ("audio taper")
const SHARED = new Map(); // buffers every engine at a sample rate can share (IR, noise)

/** Owns a set of nodes; frees (disconnects) them all once its last source has ended. */
export class Bag {
  constructor(E, kind = 'misc') {
    this.E = E;
    this.kind = kind;
    this.nodes = [];
    this.srcs = [];
    this.live = 0;
    this.end = 0;
    this.freed = false;
    this.onFree = null;
    this.t = 0;
    this.ts = 1;
    this.pr = 1;
    this.out = null;
    E.counts[kind] = (E.counts[kind] || 0) + 1;
    this._ended = () => { if (--this.live <= 0) this.free(); };
  }
  at(dt) { return this.t + dt * this.ts; }
  add(n) { this.nodes.push(n); this.E.nodeCount++; return n; }
  gain(v = 1, to = null) {
    const g = this.add(this.E.ctx.createGain());
    g.gain.value = v;
    if (to) g.connect(to);
    return g;
  }
  filter(type, f, q = 0.707, to = null, gainDb = 0) {
    const b = this.add(this.E.ctx.createBiquadFilter());
    b.type = type;
    b.frequency.value = clamp(f, 10, 22000);
    b.Q.value = q;
    if (gainDb) b.gain.value = gainDb;
    if (to) b.connect(to);
    return b;
  }
  pan(p, to = null) {
    const s = this.add(this.E.ctx.createStereoPanner());
    s.pan.value = clamp(p, -1, 1);
    if (to) s.connect(to);
    return s;
  }
  /** type: 'sine' | 'triangle' | 'sawtooth' | 'square' or a custom shape from E.wave(). */
  osc(type, f, t, stop, to = null) {
    const E = this.E, o = this.add(E.ctx.createOscillator()), shape = E.shape(type);
    if (E.waves[shape]) o.setPeriodicWave(E.waves[shape]); else if (shape !== 'sine') o.type = shape;
    o.frequency.value = clamp(f, 0.01, 22000);
    if (to) o.connect(to);
    this.run(o, t, stop);
    return o;
  }
  src(buffer, t, stop, to = null, rate = 1, loop = false, offset = 0) {
    const s = this.add(this.E.ctx.createBufferSource());
    s.buffer = buffer;
    s.playbackRate.value = rate;
    if (loop) s.loop = true;
    if (to) s.connect(to);
    this.run(s, t, stop, offset);
    return s;
  }
  run(node, t, stop, offset = 0) {
    t = Math.max(0, fin(t, 0));
    stop = Math.max(t, fin(stop, t + 1));
    node.onended = this._ended;
    this.live++;
    this.srcs.push(node);
    if (offset) node.start(t, offset); else node.start(t);
    node.stop(stop);
    if (stop > this.end) this.end = stop;
  }
  /** Reschedules every source to stop at t (sources already done are unaffected). */
  stop(t) {
    t = Math.max(0, t);
    for (const s of this.srcs) { try { s.stop(t); } catch { /* already ended */ } }
    this.end = Math.min(this.end, t);
  }
  free() {
    if (this.freed) return;
    this.freed = true;
    for (const n of this.nodes) { try { n.disconnect(); } catch { /* ignore */ } }
    this.E.nodeCount -= this.nodes.length;
    this.E.counts[this.kind]--;
    this.nodes.length = 0;
    this.srcs.length = 0;
    if (this.onFree) this.onFree(this);
  }
}

/** One playing one-shot. `out` is the recipe's destination; routing is set up by the engine. */
export class Voice extends Bag {
  constructor(E, name, R, t, pitch, level, o) {
    super(E, R.amb ? 'amb' : 'voice');
    this.name = name;
    this.prio = R.prio ?? 1;
    this.level = level;
    this.amb = !!R.amb;
    this.t = t;
    this.pr = pitch;
    this.ts = 1 / pitch;
    this.amount = clamp(fin(o.amount, 1));
    this.role = o.role;
    this.opts = o;
    this.dying = false;
  }
  kill(fade = 0.04) {
    if (this.dying || this.freed) return;
    this.dying = true;
    const now = this.E.now(), g = this.master.gain;
    g.cancelScheduledValues(now);
    g.setValueAtTime(g.value, now);
    g.linearRampToValueAtTime(0, now + fade);
    this.stop(now + fade + 0.01);
  }
}

const WAVES = {
  whistle: [0, 1, 0.035, 0.012],
  reed: [0, 1, 0.75, 0.55, 0.45, 0.32, 0.24, 0.17, 0.12, 0.09, 0.07, 0.05, 0.04, 0.03],
  jaw: Array.from({ length: 48 }, (_, k) => (k ? Math.sin(Math.PI * k * 0.12) / k : 0)),
  glottal: Array.from({ length: 32 }, (_, k) => (k ? 1 / k ** 1.25 : 0)),
  soft: Array.from({ length: 12 }, (_, k) => (k ? (k % 2 ? 1 : 0.25) / (k * k) : 0)),
  buzz: Array.from({ length: 40 }, (_, k) => (k ? 1 / k : 0)),
  horn: Array.from({ length: 24 }, (_, k) => (k ? (k % 2 ? 1 : 0.3) / k : 0)),
};
// Every oscillator shape, most needed first: the order their wave tables are built after unlock.
const TABLES = ['sine', 'triangle', 'whistle', 'sawtooth', 'glottal', 'buzz', 'reed', 'square', 'horn', 'soft', 'jaw'];

/** Soft clip: linear to 0.8, then a tanh knee that never exceeds ~0.95. */
function clipCurve() {
  const n = 8192, c = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const x = (i / (n - 1)) * 2 - 1, a = Math.abs(x);
    c[i] = Math.sign(x) * (a <= 0.8 ? a : 0.8 + 0.18 * Math.tanh((a - 0.8) / 0.18));
  }
  return c;
}

export class Engine {
  constructor(ctx, settings = {}, catalogue = {}) {
    this.ctx = ctx;
    this.sr = ctx.sampleRate;
    this.offline = typeof ctx.startRendering === 'function';
    this.sfx = catalogue.sfx || {};
    this.loopDefs = catalogue.loops || {};
    this.nodeCount = 0;
    this.counts = {};
    this.assets = new Assets(this);
    this.vol = { master: 0.8, music: 0.6, sfx: 0.9, ambience: 0.7 };
    for (const k in this.vol) this.vol[k] = clamp(fin(settings[k], this.vol[k]));
    this.listener = { x: 0, y: 0, z: 0, yaw: 0, set: false };
    this.voices = [];
    this.ambVoices = [];
    this.loops = new Map();
    this.peakVoices = 0;
    this.slow = 1;
    this.slowTarget = 1;
    this.slowApplied = 1;
    this.duckAmt = 0;
    this.duckUntil = 0;
    this.warned = new Set();
    this.waves = {}; // custom shape -> PeriodicWave
    this.tables = new Set(); // shapes whose wave table this context has built
    this.tableQueue = []; // shapes still to build, one per frame (see shape())
    this.jobBudget = 2; // ms of background rendering per update()
    this.jobBoost = false; // set by the score when a note it needs is not rendered yet
    this.deferred = []; // first plays waiting for their buffers: { name, R, o, keys, since }
    this.deferStats = { deferred: 0, replayed: 0, dropped: 0, worstWait: 0 };
    this.upd = { n: 0, sum: 0, max: 0, last: 0 };
    this.prof = { music: 0, loops: 0, amb: 0, replay: 0, jobs: 0, verb: 0 };
    this.music = null;
    this.amb = null;
    this._onVoiceFree = (v) => {
      const list = v.amb ? this.ambVoices : this.voices, i = list.indexOf(v);
      if (i >= 0) list.splice(i, 1);
    };
    this._graph();
    // the first oscillator of a context builds the sine table whatever its shape: do it here
    this._table('sine');
    if (!this.offline) this.tableQueue = TABLES.filter((k) => !this.tables.has(k));
  }

  now() { return this.ctx.currentTime; }
  get sfxPitch() { return this.slow ** 0.3; }
  get musicPitch() { return this.slow ** 0.25; }
  get musicTempo() { return this.slow ** 0.5; }

  warnOnce(key, msg) {
    if (this.warned.has(key)) return;
    this.warned.add(key);
    if (typeof console !== 'undefined') console.warn(`[audio] ${msg}`);
  }

  _n(node) { this.nodeCount++; return node; }
  _gain(v, to) { const g = this._n(this.ctx.createGain()); g.gain.value = v; if (to) g.connect(to); return g; }

  /** Calls cb(buffer) with a shared asset: now if any engine at this rate has it, else once rendered (urgent). */
  _shared(def, cb) {
    const key = `${def.key}@${this.sr}`;
    if (SHARED.has(key)) { cb(SHARED.get(key)); return; }
    if (this.offline) { SHARED.set(key, this.assets.get(def)); cb(SHARED.get(key)); return; }
    this.assets.want(def, undefined, (buf) => { if (!SHARED.has(key)) SHARED.set(key, buf); cb(SHARED.get(key)); }, true);
  }
  /** A looping noise buffer; pink and brown stand in as white for the first frames after unlock. */
  noise(color = 'white') { return this._noise[color] || this._noise.white; }
  get noiseReady() { return !!(this._noise.pink && this._noise.brown); }
  /** 3 s of white noise (no seam needed: white noise has no memory). */
  _white() {
    const key = `white@${this.sr}`;
    if (!SHARED.has(key)) {
      const n = Math.round(this.sr * 3), b = this.ctx.createBuffer(1, n, this.sr), d = b.getChannelData(0);
      for (let i = 0; i < n; i++) d[i] = (Math.random() * 2 - 1) * 0.9;
      SHARED.set(key, b);
    }
    return SHARED.get(key);
  }

  /** Splits the IR into VERB_PARTS convolvers; part k hears the send delayed by k parts. */
  _verbSplit(ir) {
    const n = ir.length, seg = Math.ceil(n / VERB_PARTS), sr = ir.sampleRate;
    for (let k = 0; k < VERB_PARTS && k * seg < n; k++) {
      const len = Math.min(seg, n - k * seg), b = this.ctx.createBuffer(ir.numberOfChannels, len, sr);
      for (let c = 0; c < ir.numberOfChannels; c++) b.getChannelData(c).set(ir.getChannelData(c).subarray(k * seg, k * seg + len));
      let head = this.verb;
      if (k) {
        head = this._n(this.ctx.createDelay(Math.max(1, (n / sr) * 1.1)));
        head.delayTime.value = (k * seg) / sr;
        this.verb.connect(head);
      }
      this.verbParts.push({ head, b });
    }
  }
  /** Assigns the next IR part to its convolver (the costly step) and connects it. */
  _verbStep() {
    const t0 = typeof performance !== 'undefined' ? performance.now() : 0;
    const p = this.verbParts.shift(), cv = this._n(this.ctx.createConvolver());
    cv.normalize = false;
    cv.buffer = p.b;
    p.head.connect(cv);
    cv.connect(this.verbOut);
    if (t0) this.prof.verb = Math.max(this.prof.verb, performance.now() - t0);
  }

  /** A custom oscillator shape for Bag.osc (unknown names give 'buzz'). */
  wave(name) { return WAVES[name] ? name : 'buzz'; }

  /**
   * The shape an oscillator gets: `type` once its wave table exists. A table takes ~0.5-1 ms to
   * build the first time a context needs it (Chromium builds even the built-in shapes lazily),
   * so they are built one per frame after unlock. A real-time voice being built that needs one
   * not built yet counts it as a missing buffer (it plays once the table exists); anything else
   * (the score, loops, offline) builds it on the spot.
   */
  shape(type) {
    if (this.tables.has(type)) return type;
    const missed = this.assets.missed;
    if (!missed) { this._table(type); return type; }
    const key = `table:${type}`;
    if (!missed.includes(key)) missed.push(key);
    if (!this.tableQueue.includes(type)) this.tableQueue.unshift(type);
    return 'sine'; // a stand-in: the half-built voice is dropped
  }

  _table(type) {
    if (this.tables.has(type)) return;
    if (WAVES[type]) {
      const im = WAVES[type];
      this.waves[type] = this.ctx.createPeriodicWave(new Float32Array(im.length), Float32Array.from(im));
    } else {
      this.ctx.createOscillator().type = type; // a throwaway node: only the context's table is wanted
    }
    this.tables.add(type);
  }

  /** Whether everything a deferred voice missed (buffers, wave tables) exists now. */
  _has(keys) {
    return keys.every((k) => (k.startsWith('table:') ? this.tables.has(k.slice(6)) : this.assets.ready([k])));
  }

  _graph() {
    const c = this.ctx;
    this._noise = { white: this._white() };
    for (const k of ['pink', 'brown']) this._shared(NOISE[k], (b) => { this._noise[k] = b; });
    this.masterGain = this._gain(taper(this.vol.master), c.destination);
    this.clip = this._n(c.createWaveShaper());
    this.clip.curve = clipCurve();
    this.clip.oversample = '2x';
    this.clip.connect(this.masterGain);
    this.comp = this._n(c.createDynamicsCompressor());
    this.comp.threshold.value = -6;
    this.comp.knee.value = 6;
    this.comp.ratio.value = 10;
    this.comp.attack.value = 0.003;
    this.comp.release.value = 0.2;
    this.comp.connect(this.clip);
    this.mix = this._gain(1, this.comp);
    this.slowLP = this._n(c.createBiquadFilter());
    this.slowLP.type = 'lowpass';
    this.slowLP.frequency.value = 22000;
    this.slowLP.connect(this.mix);
    this.world = this._gain(1, this.slowLP);
    this.verbOut = this._gain(1, this.mix);
    this.verb = this._gain(1); // reverb input: every bus's send
    this.verbParts = [];
    this.slowLP2 = this._n(c.createBiquadFilter());
    this.slowLP2.type = 'lowpass';
    this.slowLP2.frequency.value = 22000;
    this.slowLP2.connect(this.verb);
    this.worldVerb = this._gain(1, this.slowLP2);
    this._shared(IR, (ir) => {
      this._verbSplit(ir);
      if (this.offline) while (this.verbParts.length) this._verbStep();
    });

    const bus = (volKey, dry, wet, duck, slowmo) => {
      const b = { volKey, slowmo, vols: [], ducks: [] };
      b.in = this._gain(1);
      b.rev = this._gain(1);
      for (const [head, dest] of [[b.in, dry], [b.rev, wet]]) {
        const v = this._gain(taper(this.vol[volKey]));
        head.connect(v);
        b.vols.push(v);
        if (duck) { const d = this._gain(1, dest); v.connect(d); b.ducks.push(d); } else v.connect(dest);
      }
      return b;
    };
    this.bus = {
      music: bus('music', this.world, this.worldVerb, true, true),
      amb: bus('ambience', this.world, this.worldVerb, true, true),
      sfx: bus('sfx', this.world, this.worldVerb, false, true),
      sting: bus('sfx', this.mix, this.verb, false, false),
      ui: bus('sfx', this.mix, this.verb, false, false),
    };
    const l = c.listener;
    if (l.upX) { l.upX.value = 0; l.upY.value = 1; l.upZ.value = 0; l.forwardX.value = 0; l.forwardY.value = 0; l.forwardZ.value = 1; }
    else if (l.setOrientation) l.setOrientation(0, 0, 1, 0, 1, 0);
  }

  // ------------------------------------------------------------------------------ mixing
  setVolumes(v) {
    if (!v) return;
    const now = this.now();
    for (const k of ['master', 'music', 'sfx', 'ambience']) if (v[k] !== undefined) this.vol[k] = clamp(fin(v[k], this.vol[k]));
    this.masterGain.gain.setTargetAtTime(taper(this.vol.master), now, 0.05);
    for (const b of Object.values(this.bus)) for (const g of b.vols) g.gain.setTargetAtTime(taper(this.vol[b.volKey]), now, 0.05);
  }

  /** Dip music + ambience by `amount` for `seconds` (overlapping ducks take the deepest). */
  duck(amount = 0.5, seconds = 1.2) {
    const now = this.now();
    amount = clamp(fin(amount, 0.5));
    seconds = clamp(fin(seconds, 1.2), 0.05, 30);
    if (now < this.duckUntil) amount = Math.max(amount, this.duckAmt);
    this.duckAmt = amount;
    this.duckUntil = Math.max(this.duckUntil, now + seconds);
    for (const b of [this.bus.music, this.bus.amb]) {
      for (const d of b.ducks) {
        d.gain.cancelScheduledValues(now);
        d.gain.setTargetAtTime(1 - amount, now, 0.04);
        d.gain.setTargetAtTime(1, this.duckUntil, 0.3);
      }
    }
  }

  setSlowMo(scale) { this.slowTarget = clamp(fin(scale, 1), 0.1, 1); }

  _applySlow(now, dt) {
    this.slow += (this.slowTarget - this.slow) * smooth(dt, 0.18);
    if (Math.abs(this.slow - this.slowTarget) < 0.002) this.slow = this.slowTarget;
    if (Math.abs(this.slow - this.slowApplied) < 0.001) return;
    this.slowApplied = this.slow;
    const f = this.slow >= 0.999 ? 22000 : clamp(20000 * this.slow ** 2.6, 350, 20000);
    this.slowLP.frequency.setTargetAtTime(f, now, 0.04);
    this.slowLP2.frequency.setTargetAtTime(f, now, 0.04);
    // a dreamier world: more reverb on its send only, so UI and stings stay exactly as they were
    this.worldVerb.gain.setTargetAtTime(1 + (1 - this.slow) * 0.8, now, 0.1);
  }

  setListener(x, y, z, yaw) {
    const L = this.listener, nx = fin(x, L.x), ny = fin(y, L.y), nz = fin(z, L.z), nyaw = fin(yaw, L.yaw);
    const jump = !L.set || Math.hypot(nx - L.x, ny - L.y, nz - L.z) > 12;
    L.x = nx; L.y = ny; L.z = nz; L.yaw = nyaw; L.set = true;
    const l = this.ctx.listener, now = this.now(), fx = Math.sin(nyaw), fz = Math.cos(nyaw);
    if (l.positionX) {
      const set = (p, v) => { if (jump) p.setValueAtTime(v, now); else p.setTargetAtTime(v, now, 0.02); };
      set(l.positionX, nx); set(l.positionY, ny); set(l.positionZ, nz);
      set(l.forwardX, fx); set(l.forwardY, 0); set(l.forwardZ, fz);
    } else if (l.setPosition) {
      l.setPosition(nx, ny, nz);
      l.setOrientation(fx, 0, fz, 0, 1, 0);
    }
  }

  /** A PannerNode owned by `bag` at (x, y, z). */
  panner(bag, x, y, z, ref = REF, maxD = 10000) {
    const p = bag.add(this.ctx.createPanner());
    p.panningModel = 'equalpower';
    p.distanceModel = 'inverse';
    p.refDistance = ref;
    p.maxDistance = maxD;
    p.rolloffFactor = 1;
    if (p.positionX) { p.positionX.value = x; p.positionY.value = y; p.positionZ.value = z; } else p.setPosition(x, y, z);
    return p;
  }

  distTo(x, y, z) { const L = this.listener; return Math.hypot(x - L.x, y - L.y, z - L.z); }

  // ----------------------------------------------------------------------------- voices
  _admit(name, R, prio, level) {
    const list = R.amb ? this.ambVoices : this.voices, cap = R.cap ?? MAX_SAME, max = R.amb ? MAX_AMB : MAX_VOICES;
    let same = 0, oldest = null, alive = 0;
    for (const v of list) {
      if (v.dying) continue;
      alive++;
      if (v.name === name) { same++; if (!oldest || v.t < oldest.t) oldest = v; }
    }
    if (same >= cap) { oldest.kill(0.04); alive--; }
    if (alive < max) return true;
    const now = this.now();
    let victim = null, worst = Infinity;
    for (const v of list) {
      if (v.dying) continue;
      const rem = clamp((v.end - now) / Math.max(0.05, v.end - v.t));
      const score = v.prio * 10 + v.level * (0.25 + rem);
      if (score < worst) { worst = score; victim = v; }
    }
    if (victim && worst > prio * 10 + level * 1.25) return false; // everything playing matters more
    if (victim) victim.kill(0.04);
    return true;
  }

  /**
   * Starts a one-shot from recipe R (see sfx.js). Returns the Voice or null (culled, stolen out,
   * nothing to play, or deferred: see _defer). Spatial when opts has any of x / y / z.
   */
  spawn(name, R, o = {}, since = 0) {
    // a first play of this sound is already waiting for its buffers: this one would land on it
    if (this.deferred.length && this.deferred.some((d) => d.name === name)) return null;
    const spatial = o.x != null || o.y != null || o.z != null, L = this.listener;
    let x = 0, y = 0, z = 0, d = 0;
    if (spatial) {
      x = fin(o.x, L.x); y = fin(o.y, L.y); z = fin(o.z, L.z);
      d = Math.hypot(x - L.x, y - L.y, z - L.z);
      if (d > (R.cull ?? CULL)) return null; // too far: create nothing
    }
    const ref = R.ref ?? REF, maxD = R.max ?? 10000;
    const dg = spatial ? ref / (ref + (Math.min(Math.max(d, ref), maxD) - ref)) : 1;
    const gain = clamp(fin(o.gain, 1), 0, 4) * (R.level ?? 1), level = gain * dg, prio = R.prio ?? 1;
    if (level < 1e-4) return null;
    if (!this._admit(name, R, prio, level)) return null;
    const bus = this.bus[R.bus || (R.amb ? 'amb' : 'sfx')] || this.bus.sfx;
    const t = this.now() + 0.006 + clamp(fin(o.delay, 0), 0, 30);
    // R.vary: natural per-play pitch spread (semitones) so repeats never sound identical
    const spread = R.vary ? 2 ** (((Math.random() * 2 - 1) * R.vary) / 12) : 1;
    const pitch = clamp(fin(o.pitch, 1), 0.1, 8) * (bus.slowmo ? this.sfxPitch : 1) * spread;
    const v = new Voice(this, name, R, t, pitch, level, o);
    v.master = v.gain(gain);
    v.out = v.master;
    const rev = R.rev ?? 0.12;
    if (spatial) {
      let head = v.master;
      if (d > 15) { head = v.filter('lowpass', clamp(20000 * Math.exp(-(d - 15) / 55), 1800, 20000), 0.5); v.master.connect(head); }
      head.connect(this.panner(v, x, y, z, ref, maxD)).connect(bus.in);
      if (rev > 0) v.master.connect(v.gain(rev * (0.6 + 0.6 * clamp(d / 40)) * Math.sqrt(dg), bus.rev));
    } else {
      v.master.connect(bus.in);
      if (rev > 0) v.master.connect(v.gain(rev, bus.rev));
    }
    // in real time, buffers this voice needs that are not rendered yet are collected, not rendered
    const A = this.assets, outer = A.missed, missed = (A.missed = this.offline ? null : []);
    try {
      R.fn(v, v.amount, this);
    } catch (err) {
      A.missed = outer;
      v.stop(this.now());
      v.free();
      // a recipe may trip over a layer that was skipped for a missing buffer: that is a deferral
      if (missed && missed.length) return this._defer(name, R, o, missed, since);
      this.warnOnce(`err:${name}`, `sound "${name}" failed: ${err && err.message}`);
      return null;
    }
    A.missed = outer;
    if (missed && missed.length) { v.stop(this.now()); v.free(); return this._defer(name, R, o, missed, since); }
    if (v.live === 0) { v.free(); return null; }
    v.onFree = this._onVoiceFree;
    (v.amb ? this.ambVoices : this.voices).push(v);
    // the cap is on voices that are sounding: one fading out for the 40 ms after it was stolen is not counted
    if (!v.amb) { let alive = 0; for (const x of this.voices) if (!x.dying) alive++; this.peakVoices = Math.max(this.peakVoices, alive); }
    if (R.duck) this.duck(R.duck[0], R.duck[1]);
    return v;
  }

  /**
   * A first play that needs buffers not rendered yet: rather than render them on the spot (a
   * frame hitch) the partial voice is dropped, the renders jump the background queue and the
   * sound is played complete a few frames later. One waiting play per name (a burst of first
   * footsteps must not land together); ambience events are simply skipped.
   */
  _defer(name, R, o, keys, since) {
    if (R.amb) return null;
    // opts copied: a caller may reuse (and move) one opts object every frame
    this.deferred.push({ name, R, o: { ...o }, keys, since: since || this.now() });
    this.deferStats.deferred++;
    this.jobBoost = true;
    return null;
  }

  /**
   * Replays deferred first plays whose buffers now exist (or drops them once too late). Each
   * replay builds a whole voice (a big sting ~1-3 ms), so once a frame has spent REPLAY_MS on
   * them the rest wait for the next frame.
   */
  _replay(now, clock) {
    const list = this.deferred, S = this.deferStats, t0 = clock();
    this.deferred = [];
    for (const d of list) {
      const wait = now - d.since;
      if (wait > ((d.R.prio ?? 1) >= 3 ? DEFER_MAX_IMPORTANT : DEFER_MAX)) { S.dropped++; continue; }
      if (clock() - t0 > REPLAY_MS || !this._has(d.keys)) { this.deferred.push(d); continue; }
      S.replayed++;
      S.worstWait = Math.max(S.worstWait, wait);
      this.spawn(d.name, d.R, { ...d.o, delay: Math.max(0, fin(d.o.delay, 0) - wait) }, d.since);
    }
    if (this.deferred.length) this.jobBoost = true;
  }

  play(name, opts) {
    const R = this.sfx[name];
    if (!R) { this.warnOnce(`name:${name}`, `unknown sound "${name}"`); return null; }
    return this.spawn(name, R, opts || {});
  }

  // ------------------------------------------------------------------------------ loops
  loop(id, name, params = {}) {
    const key = String(id);
    let L = this.loops.get(key);
    if (L && L.name !== name) { L.stop(0.15); this.loops.delete(key); L = null; }
    if (!L) {
      const Def = this.loopDefs[name];
      if (!Def) { this.warnOnce(`loop:${name}`, `unknown loop "${name}"`); return; }
      L = new Def(this, name, params);
      this.loops.set(key, L);
    }
    L.set(params);
  }
  stopLoop(id, fade = 0.25) {
    const key = String(id), L = this.loops.get(key);
    if (!L) return;
    this.loops.delete(key);
    L.stop(clamp(fin(fade, 0.25), 0.01, 10));
  }

  // ----------------------------------------------------------------------------- frame
  update(dt) {
    const clock = typeof performance !== 'undefined' ? () => performance.now() : () => 0;
    const t0 = clock(), P = this.prof;
    dt = clamp(fin(dt, 1 / 60), 0, 0.5);
    const now = this.now();
    this._applySlow(now, dt);
    if (this.music) this.music.update(now, dt);
    const t1 = clock();
    for (const L of this.loops.values()) L.tick(now, dt);
    const t2 = clock();
    if (this.amb) this.amb.update(now, dt);
    const ta = clock();
    if (this.deferred.length) this._replay(now, clock);
    const t3 = clock();
    // Background work: a reverb part's setup alone in a frame; else maybe one oscillator wave
    // table, then renders - a small slice per frame, a bigger one while the score is waiting on
    // notes, and only what still fits in the frame.
    if (this.offline) this.assets.tick(Infinity);
    else if (this.verbParts.length && t3 - t0 < 2) this._verbStep();
    else {
      let spent = t3 - t0;
      if (this.tableQueue.length && spent < 2) {
        const type = this.tableQueue.shift();
        if (!this.tables.has(type)) { this._table(type); spent = clock() - t0; }
      }
      const room = FRAME_MS - spent;
      this.assets.tick(Math.min(this.jobBoost ? 5 : this.jobBudget, Math.max(0, room)), room);
    }
    this.jobBoost = false;
    const t4 = clock();
    // Safety net: a voice whose sources should long have ended is freed even if onended was lost.
    for (const list of [this.voices, this.ambVoices]) {
      for (let i = list.length - 1; i >= 0; i--) if (list[i].end < now - 2) list[i].free();
    }
    if (t0) {
      const ms = clock() - t0, u = this.upd;
      u.n++; u.sum += ms; u.last = ms;
      if (ms > u.max) u.max = ms;
      // worst cost per part (ms), for the debug overlay
      P.music = Math.max(P.music, t1 - t0); P.loops = Math.max(P.loops, t2 - t1);
      P.amb = Math.max(P.amb, ta - t2); P.replay = Math.max(P.replay, t3 - ta); P.jobs = Math.max(P.jobs, t4 - t3);
    }
  }

  stats() {
    const u = this.upd, avg = u.n ? u.sum / u.n : 0;
    return {
      voices: this.voices.length,
      ambVoices: this.ambVoices.length,
      loops: this.loops.size,
      notes: this.counts.note || 0,
      nodes: this.nodeCount,
      peakVoices: this.peakVoices,
      cpuHint: clamp(this.nodeCount / 900 + avg / 4),
      updateMs: +avg.toFixed(3),
      updateMaxMs: +u.max.toFixed(3),
      jobs: this.assets.pending,
      deferred: { waiting: this.deferred.length, ...this.deferStats },
      firstUseRenderMs: +this.assets.syncMs.toFixed(2),
      worstMs: { ...this.prof },
      worstSlice: { ...this.assets.worstSlice },
    };
  }
}
