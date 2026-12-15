// Virtual time for frame-exact capture, installed in the page before any of its own scripts.
//
// Until window.__vt.start() the page runs on the real clock, so it boots, compiles its shaders
// and shows the title screen as it always does. From then on time stands still between frames:
// performance.now(), Date.now(), timers and requestAnimationFrame all answer to
// window.__vt.advance(ms), which runs every timer that falls due, in order, and then one frame.
// However long the software renderer takes to draw it, each captured frame is exactly 1/fps of
// game time after the last.
(() => {
  const real = {
    now: performance.now.bind(performance),
    dateNow: Date.now.bind(Date),
    raf: window.requestAnimationFrame.bind(window),
    caf: window.cancelAnimationFrame.bind(window),
    setTimeout: window.setTimeout.bind(window),
    clearTimeout: window.clearTimeout.bind(window),
    setInterval: window.setInterval.bind(window),
    clearInterval: window.clearInterval.bind(window),
  };
  let on = false, vnow = 0, dateAt = 0, nowAt = 0, seq = 0, nextId = 1e7;
  const timers = new Map(); // virtual id -> { at, every, fn, args, n }
  let frames = new Map(); // virtual id -> fn
  const realIds = new Map(); // real timer id -> virtual id, once converted

  const schedule = (fn, args, delay, every, id = nextId++) => {
    timers.set(id, { at: vnow + Math.max(every ? 1 : 0, Number(delay) || 0), every, fn, args, n: seq++ });
    return id;
  };
  const call = (fn, args) => { if (typeof fn === 'function') fn(...args); else (0, eval)(String(fn)); };

  performance.now = () => (on ? vnow : real.now());
  Date.now = () => (on ? dateAt + (vnow - nowAt) : real.dateNow());

  window.setTimeout = (fn, delay, ...args) => {
    if (on) return schedule(fn, args, delay, 0);
    let id = 0;
    // a timer set on the real clock that falls due after the switch joins the virtual queue
    id = real.setTimeout(() => { if (on) realIds.set(id, schedule(fn, args, 0, 0)); else call(fn, args); }, delay);
    return id;
  };
  window.clearTimeout = (id) => {
    if (timers.delete(id)) return;
    if (realIds.has(id)) { timers.delete(realIds.get(id)); realIds.delete(id); }
    real.clearTimeout(id);
  };
  window.setInterval = (fn, every, ...args) => {
    if (on) return schedule(fn, args, every, Math.max(1, Number(every) || 0));
    let id = 0;
    id = real.setInterval(() => {
      if (!on) { call(fn, args); return; }
      real.clearInterval(id);
      realIds.set(id, schedule(fn, args, every, Math.max(1, Number(every) || 0)));
    }, every);
    return id;
  };
  window.clearInterval = window.clearTimeout;
  window.requestAnimationFrame = (fn) => {
    if (on) { const id = nextId++; frames.set(id, fn); return id; }
    let id = 0;
    id = real.raf((t) => { if (on) { const v = nextId++; frames.set(v, fn); realIds.set(id, v); } else fn(t); });
    return id;
  };
  window.cancelAnimationFrame = (id) => {
    if (frames.delete(id)) return;
    if (realIds.has(id)) { frames.delete(realIds.get(id)); realIds.delete(id); }
    real.caf(id);
  };

  // a macrotask boundary: every microtask the last callback queued (a solo room hands its
  // messages to the page in microtasks) has run before the next callback, as in a browser
  const chan = new MessageChannel();
  const waiting = [];
  chan.port1.onmessage = () => { const r = waiting.shift(); if (r) r(); };
  const settle = () => new Promise((r) => { waiting.push(r); chan.port2.postMessage(0); });

  window.__vt = {
    get on() { return on; },
    get now() { return on ? vnow : real.now(); },
    /** Stop the clock: from here on time moves only when advance() moves it. */
    start() {
      if (on) return vnow;
      vnow = real.now(); nowAt = vnow; dateAt = real.dateNow();
      on = true;
      return vnow;
    },
    /** Move time forward by ms: every timer that falls due, in order, then one frame at the end. */
    async advance(ms, { frame = true } = {}) {
      const end = vnow + Math.max(0, ms);
      for (let guard = 0; guard < 100000; guard++) {
        let next = null;
        for (const [id, t] of timers) if (t.at <= end && (!next || t.at < next[1].at || (t.at === next[1].at && t.n < next[1].n))) next = [id, t];
        if (!next) break;
        const [id, t] = next;
        vnow = Math.max(vnow, t.at);
        if (t.every) { t.at += t.every; t.n = seq++; } else timers.delete(id);
        try { call(t.fn, t.args); } catch (err) { console.error('[vtime] a timer threw', err); }
        await settle();
      }
      vnow = end;
      if (frame) {
        const due = frames;
        frames = new Map();
        for (const fn of due.values()) { try { fn(vnow); } catch (err) { console.error('[vtime] a frame threw', err); } }
        await settle();
      }
      return vnow;
    },
    stats() { return { on, now: vnow, timers: timers.size, frames: frames.size }; },
  };
})();
