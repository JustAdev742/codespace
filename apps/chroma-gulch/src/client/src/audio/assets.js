// Asset cache: pre-rendered AudioBuffers kept in small variant pools, rendered by time-sliced
// background jobs driven from update(). Offline, a pool's first variant renders on first use. In
// real time a voice renders one on the spot only if its cost is known and fits this frame;
// otherwise the miss is recorded and the engine plays the voice once the buffer exists.
import { prng, slice } from './dsp.js';

/**
 * Declares a renderable asset. render(sr, R, arg) returns Float32Array | [L, R] or an iterator
 * that yields between slices of work and returns one (for renders too big for one frame).
 */
export const asset = (key, variants, render) => ({ key, n: variants, render });

const now = () => (typeof performance !== 'undefined' ? performance.now() : Date.now());
const COLD_MS = 4.5; // assumed cost of a slice never measured (a first render runs unoptimised)

function drain(it) {
  for (;;) { const s = it.next(); if (s.done) return s.value; }
}

export class Assets {
  constructor(E) {
    this.E = E;
    this.pools = new Map(); // key -> AudioBuffer[]
    this.jobs = [];
    this.queued = new Map(); // key -> job
    this.waiters = new Map(); // key -> callbacks waiting for a first variant
    this.syncMs = 0; // worst synchronous (first-use) render so far
    this.bgMs = 0;
    this.cost = new Map(); // asset key -> typical background slice (ms)
    this.full = new Map(); // asset key -> worst whole render seen (ms)
    this.frameSync = 0; // ms of first-use rendering since the last tick (one frame)
    this.syncBudget = 4;
    this.worstSlice = { ms: 0, key: '' }; // the most expensive background slice so far (debug)
    this.sliceMax = new Map(); // asset key -> its most expensive slice (debug)
    this.lastRan = 0; // when a background slice last ran (ms)
    this.missed = null; // while a real-time voice is built: keys it needs that are not rendered yet
  }

  _key(def, arg) { return arg === undefined ? def.key : `${def.key}:${arg}`; }

  has(def, arg) { const p = this.pools.get(this._key(def, arg)); return !!p && p.length > 0; }

  /** A cached variant or null; never renders and queues nothing. */
  cached(def, arg) {
    const p = this.pools.get(this._key(def, arg));
    return p && p.length ? p[(Math.random() * p.length) | 0] : null;
  }

  /**
   * Whether a first-use render of def still fits in this frame. Offline contexts always may; in
   * real time its cost must be known (some variant of it has rendered before: a first render runs
   * unoptimised and can take several times longer than the next).
   */
  canRenderNow(def, budget = this.syncBudget) {
    if (this.E.offline) return true;
    const ms = this.full.get(def.key);
    return ms !== undefined && this.frameSync + ms <= budget;
  }

  /** Whether every key has a variant. */
  ready(keys) { return keys.every((k) => { const p = this.pools.get(k); return !!p && p.length > 0; }); }

  /** Notes that the voice being built needs def/arg, which is not rendered yet, and queues it first. */
  miss(def, arg) {
    const key = this._key(def, arg);
    if (!this.missed.includes(key)) this.missed.push(key);
    this._queue(def, arg, key, 2, def.n);
  }

  /**
   * A random variant. With none yet it renders one now - unless a real-time voice is being built
   * and the render does not fit this frame (or the voice already missed something, so it will be
   * replayed anyway): then the miss is recorded and null returned.
   */
  get(def, arg) {
    const key = this._key(def, arg);
    let pool = this.pools.get(key);
    if (!pool) { pool = []; this.pools.set(key, pool); }
    if (pool.length === 0) {
      const m = this.missed;
      if (m && (m.length || !this.canRenderNow(def))) { this.miss(def, arg); return null; }
      pool.push(this._renderNow(def, arg));
    }
    if (pool.length < def.n) this._queue(def, arg, key, false, def.n); // in use: fill its variants
    return pool.length === 1 ? pool[0] : pool[(Math.random() * pool.length) | 0];
  }

  /** A variant if one is cached, else null (and queue it). Never renders synchronously. */
  peek(def, arg, urgent = false) {
    const key = this._key(def, arg), pool = this.pools.get(key);
    if (pool && pool.length) {
      if (pool.length < def.n) this._queue(def, arg, key, false, def.n);
      return pool[(Math.random() * pool.length) | 0];
    }
    this._queue(def, arg, key, urgent, def.n);
    return null;
  }

  /** Calls cb(buffer) once a variant exists - immediately if cached, else after a background job. */
  want(def, arg, cb, urgent = false) {
    const key = this._key(def, arg), pool = this.pools.get(key);
    if (pool && pool.length) { cb(pool[(Math.random() * pool.length) | 0]); return; }
    if (!this.waiters.has(key)) this.waiters.set(key, []);
    this.waiters.get(key).push(cb);
    this._queue(def, arg, key, urgent, def.n);
  }

  /** Queue background renders until the pool holds `upto` variants (urgent: see _queue). */
  prewarm(def, arg, urgent = false, upto = def.n) {
    const key = this._key(def, arg), pool = this.pools.get(key);
    if (!pool || pool.length < upto) this._queue(def, arg, key, urgent, upto);
  }

  /**
   * Queues a render. Priority (urgent): 0 / false warm-up, 1 / true urgent (the score's notes,
   * reverb, noise), 2 first (the crack family, a voice waiting to be played). Jobs run highest
   * priority first and first come, first served within one.
   */
  _queue(def, arg, key, urgent, upto) {
    const prio = +urgent || 0;
    let job = this.queued.get(key);
    if (job) {
      job.upto = Math.max(job.upto, Math.min(def.n, upto));
      if (prio <= job.prio) return;
      this.jobs.splice(this.jobs.indexOf(job), 1); // promoted: requeue at its new priority
      job.prio = prio;
    } else {
      job = { def, arg, key, it: null, ms: 0, prio, upto: Math.min(def.n, upto) };
      this.queued.set(key, job);
    }
    let i = this.jobs.length;
    while (i > 0 && this.jobs[i - 1].prio < prio) i--;
    this.jobs.splice(i, 0, job);
  }

  _renderNow(def, arg) {
    const t0 = now();
    slice.start = Infinity; // all at once: no need to yield
    let r = def.render(this.E.sr, prng(), arg);
    if (r && typeof r.next === 'function') r = drain(r);
    const buf = this._toBuffer(r), ms = now() - t0;
    this.syncMs = Math.max(this.syncMs, ms);
    this.frameSync += ms;
    if (ms > (this.full.get(def.key) ?? 0)) this.full.set(def.key, ms);
    return buf;
  }

  _toBuffer(data) {
    const chans = Array.isArray(data) ? data : [data];
    const len = Math.max(1, chans[0].length);
    const b = this.E.ctx.createBuffer(chans.length, len, this.E.sr);
    for (let i = 0; i < chans.length; i++) b.getChannelData(i).set(chans[i].length ? chans[i] : [0]);
    return b;
  }

  /**
   * Runs background jobs for up to budgetMs. A slice is only started if its expected cost still
   * fits; the first one needs only to fit in roomMs, what the frame has left (a slice never
   * measured counts as COLD_MS), so a busy frame starts nothing expensive. If nothing has run
   * for a quarter second the first slice runs regardless, so the queue always moves.
   */
  tick(budgetMs, roomMs = Infinity) {
    this.frameSync = 0;
    if (!this.jobs.length) return;
    const t0 = now(), stalled = t0 - this.lastRan > 250;
    let ran = 0;
    while (this.jobs.length) {
      const j = this.jobs[0], spent = now() - t0, cost = this.cost.get(j.def.key) ?? COLD_MS;
      if (ran ? spent + cost > budgetMs : cost > roomMs && !stalled) break;
      ran++;
      const s0 = now();
      slice.start = s0; // renders yield once this slice has run SLICE_MS
      let data;
      if (!j.it) {
        const r = j.def.render(this.E.sr, prng(), j.arg);
        if (r && typeof r.next === 'function') j.it = r;
        else data = r;
      }
      let done = !j.it;
      if (j.it) {
        const s = j.it.next();
        done = s.done;
        data = s.value;
      }
      const ms = now() - s0;
      slice.start = Infinity;
      j.ms += ms;
      if (ms > this.worstSlice.ms) this.worstSlice = { ms, key: j.key };
      if (ms > (this.sliceMax.get(j.def.key) ?? 0)) this.sliceMax.set(j.def.key, ms);
      // typical slice cost (a moving average, so one GC or JIT pause does not stick)
      const est = this.cost.get(j.def.key);
      this.cost.set(j.def.key, est === undefined ? ms : est * 0.75 + ms * 0.25);
      if (!done) continue;
      if (j.ms > (this.full.get(j.def.key) ?? 0)) this.full.set(j.def.key, j.ms);
      this.jobs.shift();
      this.queued.delete(j.key);
      let pool = this.pools.get(j.key);
      if (!pool) { pool = []; this.pools.set(j.key, pool); }
      if (pool.length < j.def.n) pool.push(this._toBuffer(data));
      const w = this.waiters.get(j.key);
      if (w) { this.waiters.delete(j.key); for (const cb of w) cb(pool[pool.length - 1]); }
      if (pool.length < j.upto) this._queue(j.def, j.arg, j.key, false, j.upto); // next variant, at the back
    }
    if (ran) this.lastRan = now();
    this.bgMs += now() - t0;
  }

  get pending() { return this.jobs.length; }
}
