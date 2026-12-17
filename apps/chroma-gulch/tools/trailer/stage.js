// The trailer's stage hand, loaded into the running game page once its title screen is up
// (after vtime.js has made time stand still between frames). It owns nothing of the game: it
// sets up sessions in the page's own solo room, places the camera, puts words on screen and
// writes down every sound the game asks for, so the soundtrack can be rendered afterwards in
// step with the pictures. Shots (shots.js) are written against window.__tr.
(() => {
  const C = window.__cg, vt = window.__vt;
  const { director, camera, engine, entities, state, net, audio, ui, sky, world } = C;
  const MOUNT = { NONE: 0, BUGGY: 1, HORSE: 2, PLANE: 3 };
  const TAU = Math.PI * 2;
  const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
  const lerp = (a, b, k) => a + (b - a) * k;
  const smooth = (k) => { k = clamp(k, 0, 1); return k * k * (3 - 2 * k); };
  const ease = (k) => { k = clamp(k, 0, 1); return k < 0.5 ? 4 * k * k * k : 1 - Math.pow(-2 * k + 2, 3) / 2; };
  const v3 = (a, b, k) => [lerp(a[0], b[0], k), lerp(a[1], b[1], k), lerp(a[2], b[2], k)];

  // ---------------------------------------------------------------- the picture
  const css = document.createElement('style');
  css.textContent = `
    html.tr-clean #ui { visibility: hidden !important; }
    #tr { position: fixed; inset: 0; pointer-events: none; z-index: 50; overflow: hidden; font-family: var(--body); }
    #tr .tr-bars { position: absolute; left: 0; right: 0; height: 0; background: #000; }
    #tr .tr-bars.tr-top { top: 0; } #tr .tr-bars.tr-bot { bottom: 0; }
    #tr .tr-fade { position: absolute; inset: 0; background: #0d0806; opacity: 0; }
    #tr .tr-card { position: absolute; left: 0; right: 0; text-align: center; opacity: 0; will-change: opacity, transform; }
    #tr .tr-line { font-family: var(--display); color: var(--paper); letter-spacing: 0.05em; line-height: 1.05;
      text-shadow: 0 3px 0 var(--wood-2), 0 6px 0 rgba(0, 0, 0, 0.35), 0 0 34px rgba(0, 0, 0, 0.55); }
    #tr .tr-small { font-family: var(--body); font-weight: 600; color: var(--paper); letter-spacing: 0.32em; text-transform: uppercase;
      text-shadow: 0 2px 0 rgba(0, 0, 0, 0.55), 0 0 18px rgba(0, 0, 0, 0.7); }
    #tr .tr-rule { display: block; height: 3px; margin: 0.9rem auto; background: linear-gradient(90deg, transparent, var(--paper) 18%, var(--paper) 82%, transparent); opacity: 0.8; }
    #tr .tr-name { position: absolute; text-align: left; opacity: 0; }
    #tr .tr-name .tr-nm { font-family: var(--display); font-size: 4.6rem; line-height: 0.95; letter-spacing: 0.04em; color: var(--paper);
      text-shadow: 0 4px 0 var(--wood-2), 0 8px 0 rgba(0, 0, 0, 0.35), 0 0 30px rgba(0, 0, 0, 0.5); }
    #tr .tr-name .tr-bar { height: 6px; width: 0; margin: 0.55rem 0 0.7rem; border-radius: 3px; box-shadow: 0 2px 0 rgba(0, 0, 0, 0.45); }
    #tr .tr-name .tr-what { font-family: var(--body); font-weight: 600; font-size: 1.7rem; color: var(--paper); letter-spacing: 0.02em; max-width: 34rem; line-height: 1.25;
      text-shadow: 0 2px 0 rgba(0, 0, 0, 0.6), 0 0 16px rgba(0, 0, 0, 0.75); }
    #tr .tr-name .tr-tag { font-family: var(--body); font-weight: 600; font-size: 1.15rem; letter-spacing: 0.3em; text-transform: uppercase; opacity: 0.92;
      text-shadow: 0 2px 0 rgba(0, 0, 0, 0.6), 0 0 14px rgba(0, 0, 0, 0.8); }
    #tr .tr-poster { position: absolute; left: 50%; top: 50%; width: 30rem; padding: 2.2rem 2.2rem 2rem; color: var(--ink); text-align: center; opacity: 0;
      background: radial-gradient(ellipse at 30% 20%, #f7e9c2, var(--paper) 45%, var(--paper-2) 85%, var(--paper-3));
      box-shadow: 0 24px 60px rgba(0, 0, 0, 0.6), inset 0 0 50px rgba(107, 70, 48, 0.35); border-radius: 4px; }
    #tr .tr-poster .tr-wanted { font-family: var(--display); font-size: 4.4rem; line-height: 1; letter-spacing: 0.06em; color: var(--ink); }
    #tr .tr-poster .tr-sub { font-family: var(--body); font-weight: 600; letter-spacing: 0.34em; font-size: 1rem; margin: 0.4rem 0 1rem; text-transform: uppercase; }
    #tr .tr-poster .tr-mug { width: 12rem; height: 12rem; margin: 0 auto 1rem; border: 5px solid var(--ink); display: grid; place-items: center;
      font-family: var(--display); font-size: 8rem; color: var(--ink); background: radial-gradient(circle, #e9d3a0, #cfae6c); }
    #tr .tr-poster .tr-crime { font-family: var(--display); font-size: 1.9rem; line-height: 1.1; }
    #tr .tr-poster .tr-fine { font-family: var(--body); font-size: 1.05rem; margin-top: 0.8rem; color: var(--ink-2); }
    #tr .logo { font-size: 9.6rem; }
    #tr .tr-flash { position: absolute; inset: 0; background: #fff8ea; opacity: 0; }
    #tr .tr-slam { position: absolute; left: 0; right: 0; text-align: center; font-family: var(--display); color: var(--paper); line-height: 1; letter-spacing: 0.035em; opacity: 0;
      text-shadow: 0 0.05em 0 var(--wood-2), 0 0.1em 0 rgba(0, 0, 0, 0.4), 0 0 0.45em rgba(0, 0, 0, 0.6); white-space: nowrap; }
    #tr .tr-slam .tr-w { display: inline-block; will-change: transform, opacity; }
    #tr .tr-slamrule { height: 0.11em; width: 100%; margin-top: 0.12em; border-radius: 0.05em; transform: scaleX(0); transform-origin: inherit; box-shadow: 0 0.04em 0 rgba(0, 0, 0, 0.4); }
    #tr .tr-slamsub { font-family: var(--body); font-weight: 600; letter-spacing: 0.3em; text-transform: uppercase; margin-top: 0.8rem; opacity: 0;
      text-shadow: 0 2px 0 rgba(0, 0, 0, 0.6), 0 0 16px rgba(0, 0, 0, 0.8); }
    #tr .tr-meme { position: absolute; left: 6%; right: 6%; text-align: center; font-family: var(--body); font-weight: 600; color: #fff; line-height: 1.15; opacity: 0;
      text-shadow: -2px -2px 0 #000, 2px -2px 0 #000, -2px 2px 0 #000, 2px 2px 0 #000, 0 3px 0 #000, 0 0 14px rgba(0, 0, 0, 0.85); }
    #tr .tr-end { position: absolute; left: 0; right: 0; top: 50%; text-align: center; opacity: 0; }
    #tr .tr-end .logo { font-size: 8.6rem; }
    #tr .tr-endline { font-family: var(--body); font-weight: 600; color: var(--paper); font-size: 1.55rem; letter-spacing: 0.3em; text-transform: uppercase; margin-top: 1.2rem;
      text-shadow: 0 2px 0 rgba(0, 0, 0, 0.55), 0 0 18px rgba(0, 0, 0, 0.7); }
    #tr .tr-cta { display: inline-block; font-family: var(--display); color: var(--ink); background: var(--paper); font-size: 2.3rem; letter-spacing: 0.06em; padding: 0.55rem 1.6rem 0.45rem; margin-top: 2.1rem;
      border-radius: 6px; box-shadow: 0 5px 0 var(--wood-2), 0 10px 30px rgba(0, 0, 0, 0.5); }
    #tr .tr-url { font-family: var(--body); font-weight: 600; color: var(--paper); font-size: 2.4rem; letter-spacing: 0.04em; margin-top: 1.3rem;
      text-shadow: 0 2px 0 rgba(0, 0, 0, 0.55), 0 0 18px rgba(0, 0, 0, 0.7); }
    #tr .tr-endfoot { font-family: var(--body); font-weight: 600; color: var(--paper); font-size: 1.1rem; letter-spacing: 0.28em; text-transform: uppercase; margin-top: 1.1rem; opacity: 0.9;
      text-shadow: 0 2px 0 rgba(0, 0, 0, 0.55), 0 0 18px rgba(0, 0, 0, 0.7); }
    #tr .tr-grain { position: absolute; inset: 0; opacity: 0.05; mix-blend-mode: overlay;
      background-image: repeating-radial-gradient(circle at 17% 32%, #fff 0 1px, transparent 1px 3px); }
  `;
  document.head.append(css);
  const root = document.createElement('div');
  root.id = 'tr';
  root.innerHTML = '<div class="tr-bars tr-top"></div><div class="tr-bars tr-bot"></div><div class="tr-fade"></div>';
  document.body.append(root);
  const barsT = root.querySelector('.tr-bars.tr-top'), barsB = root.querySelector('.tr-bars.tr-bot'), fadeEl = root.querySelector('.tr-fade');

  const el = (html) => { const d = document.createElement('div'); d.innerHTML = html.trim(); const n = d.firstElementChild; root.append(n); return n; };

  // ---------------------------------------------------------------- the sound log
  // Every call the game makes on its sound engine, stamped with the shot's clock. Nothing reaches
  // the real engine (the page is mute): the soundtrack is rendered offline from this log.
  const rec = { on: false, t0: 0, calls: [], listener: 'game', cam: null };
  const logged = ['play', 'loop', 'stopLoop', 'setListener', 'setAmbience', 'setSlowMo', 'duck', 'setMusic', 'setMusicParam'];
  const pass = {};
  for (const name of logged) {
    pass[name] = audio[name];
    audio[name] = (...args) => {
      if (rec.on && !(name === 'setListener' && rec.listener !== 'game')) rec.calls.push([T.filmNow(), name, JSON.parse(JSON.stringify(args))]);
      return name === 'play' ? true : undefined;
    };
  }

  // ---------------------------------------------------------------- the camera
  // A shot's camera runs after the views have been posed for the frame and before the director
  // places the game's own camera, so it can frame whatever moved this frame.
  const T = {
    C, vt, MOUNT, TAU, clamp, lerp, smooth, ease, v3,
    shot: null, t: 0, frameNo: 0, fps: 30, cam: null, camState: {}, cards: [], rec,
    get g() { return net.local ? net.local.game : null; },
    get me() { const g = T.g; return g ? g.players.get(state.myId) : null; },
  };
  window.__tr = T;
  const origUpdate = entities.update.bind(entities);
  T.cones = null; // force the birds' sight cones on or off (they show when the local rider is the Eyes)
  entities.update = (dt, alpha) => {
    if (T.cones !== null) entities.showCones = T.cones;
    origUpdate(dt, alpha);
    if (T.hideMe) { const v = entities.players.get(state.myId); if (v) { v.model.root.visible = false; if (v.ring) v.ring.g.visible = false; } }
    if (T.shot && T.shot.camera) {
      let c = T.shot.camera(T, T.t, dt);
      if (c && T.trauma > 0) {
        // a hand-held jolt: smooth noise, strongest just after the hit
        const k = T.trauma * T.trauma, n = (f, o) => Math.sin(T.t * f + o) * 0.6 + Math.sin(T.t * f * 2.3 + o * 1.7) * 0.4;
        c = { ...c, p: [c.p[0] + n(31, 1) * 0.35 * k, c.p[1] + n(37, 2) * 0.3 * k, c.p[2] + n(29, 3) * 0.35 * k], at: [c.at[0] + n(23, 4) * 0.5 * k, c.at[1] + n(27, 5) * 0.4 * k, c.at[2] + n(21, 6) * 0.5 * k] };
        T.trauma = Math.max(0, T.trauma - (1 / T.fps) * 1.4);
      }
      director.debugCam = c ? { x: c.p[0], y: c.p[1], z: c.p[2], tx: c.at[0], ty: c.at[1], tz: c.at[2], fov: c.fov || 50 } : null;
      T.cam = c;
    } else director.debugCam = null;
  };
  // the sound follows the camera when the camera is the shot's own
  const origFrame = director.frame.bind(director);
  director.frame = (dt, playing) => {
    origFrame(dt, playing);
    if (rec.on && rec.listener === 'camera') {
      const p = engine.camera.position, d = T.dir();
      rec.calls.push([T.filmNow(), 'setListener', [p.x, p.y, p.z, Math.atan2(d[0], d[2])]]);
    }
  };
  T.dir = () => { const e = engine.camera.matrixWorld.elements; return [-e[8], -e[9], -e[10]]; };
  // what the game has told the page since the shot began, by name, so a shot can cue on it
  // (the page hands each event on and forgets it in the same frame)
  T.seen = [];
  const origEvent = director.event.bind(director);
  director.event = (ev) => { if (rec.on) T.seen.push({ e: ev.e, t: T.t }); origEvent(ev); };
  T.saw = (name) => T.seen.some((x) => x.e === name);

  /** Catmull-Rom through keyed camera positions: keys [{t, p, at, fov}], times in seconds. */
  T.path = (keys, t, k = (x) => x) => {
    const n = keys.length;
    if (t <= keys[0].t) return { p: keys[0].p, at: keys[0].at, fov: keys[0].fov };
    if (t >= keys[n - 1].t) return { p: keys[n - 1].p, at: keys[n - 1].at, fov: keys[n - 1].fov };
    let i = 0; while (i < n - 2 && t > keys[i + 1].t) i++;
    const a = keys[Math.max(0, i - 1)], b = keys[i], c = keys[i + 1], d = keys[Math.min(n - 1, i + 2)];
    const u = k((t - b.t) / (c.t - b.t));
    const cr = (p0, p1, p2, p3) => p1.map((_, j) => {
      const P0 = p0[j], P1 = p1[j], P2 = p2[j], P3 = p3[j], u2 = u * u, u3 = u2 * u;
      return 0.5 * ((2 * P1) + (-P0 + P2) * u + (2 * P0 - 5 * P1 + 4 * P2 - P3) * u2 + (-P0 + 3 * P1 - 3 * P2 + P3) * u3);
    });
    return { p: cr(a.p, b.p, c.p, d.p), at: cr(a.at, b.at, c.at, d.at), fov: lerp(b.fov || 50, c.fov || 50, u) };
  };
  /** A camera that keeps its distance behind something moving, smoothed like a camera operator would. */
  T.chase = (key, pos, yaw, o) => {
    const s = T.camState[key] || (T.camState[key] = { p: null, at: null });
    const back = o.back ?? 8, up = o.up ?? 3, side = o.side ?? 0, lookUp = o.lookUp ?? 1, ahead = o.ahead ?? 2;
    const fx = Math.sin(yaw), fz = Math.cos(yaw);
    const want = [pos.x - fx * back + fz * side, pos.y + up, pos.z - fz * back - fx * side];
    const gy = world.heightAt(want[0], want[2]) + 1.2;
    if (want[1] < gy) want[1] = gy;
    const at = [pos.x + fx * ahead, pos.y + lookUp, pos.z + fz * ahead];
    const k = o.snap || !s.p ? 1 : 1 - Math.exp(-(o.stiff ?? 4) * (1 / T.fps));
    s.p = s.p ? v3(s.p, want, k) : want;
    s.at = s.at ? v3(s.at, at, o.snap || !s.at ? 1 : 1 - Math.exp(-(o.aimStiff ?? 10) * (1 / T.fps))) : at;
    return { p: s.p, at: s.at, fov: o.fov || 50 };
  };
  T.ground = (x, z) => world.heightAt(x, z);
  T.trauma = 0;
  T.shake = (a) => { T.trauma = Math.min(1, T.trauma + a); };
  /** Pin the time of day, at once (no sky transition carried in from before the shot). */
  T.time = (name) => { director.debugTime = name; director._time = name; sky.name = null; sky.setTime(name, 0); };
  /** The game's own camera, turned to follow the local rider's heading as a player's mouse would. */
  T.followYaw = (rate = 1.4, dt = 1 / T.fps) => {
    const L = entities.local;
    if (!L.ok) return;
    const want = L.mount ? null : (L.speed > 0.6 ? L.yaw : null);
    if (want === null) return;
    let d = want - camera.yaw;
    while (d > Math.PI) d -= TAU;
    while (d < -Math.PI) d += TAU;
    camera.yaw += d * (1 - Math.exp(-rate * dt));
  };

  // ---------------------------------------------------------------- who is where
  T.views = () => [...entities.players.entries()].filter(([id]) => id !== state.myId).map(([, v]) => v);
  T.view = (id) => entities.players.get(id);
  T.vehicle = (kind) => { for (const v of entities.vehicles.values()) if (v.kind === kind) return v; return null; };
  T.vehicles = (kind) => [...entities.vehicles.values()].filter((v) => v.kind === kind);
  T.birds = () => [...entities.birds.values()];
  T.list = () => T.g.list();
  T.posse = () => T.g.list().filter((p) => p.id !== state.myId && p.team === 'posse');
  /** Put a rider somewhere (the sim's own placement: clear of rocks, on the ground). */
  T.place = (p, x, z, yaw) => {
    const b = p.body, pos = T.g.world.resolveCircle({ x, z }, 0.45);
    b.x = pos.x; b.z = pos.z; b.y = T.g.world.heightAt(pos.x, pos.z);
    b.vx = b.vy = b.vz = 0; b.ground = true;
    if (yaw !== undefined) b.yaw = yaw;
    p.teleported = true;
  };

  // ---------------------------------------------------------------- sessions
  let RoomClass = null;
  /** Wait, a frame at a time, for something to come true (frames are not captured). */
  T.until = async (fn, maxFrames = 600, what = 'a condition') => {
    for (let i = 0; i < maxFrames; i++) { if (fn()) return true; await vt.advance(1000 / T.fps); }
    if (fn()) return true;
    throw new Error(`waited ${maxFrames} frames for ${what}`);
  };
  T.wait = async (secs) => { for (let i = 0, n = Math.round(secs * T.fps); i < n; i++) await vt.advance(1000 / T.fps); };
  /**
   * A fresh session in the page's own room, from a fixed seed, so that a shot comes out the same
   * on every run. opts: { seed, riders (total, 4..8), roles: [role for me, then each bot], name }
   */
  T.session = async (opts) => {
    if (!RoomClass) {
      C.actions.solo('Trailer');
      await T.until(() => net.local, 60, 'the first room');
      RoomClass = net.local.constructor;
    }
    net.close();
    state.lobby = null;
    director.reset();
    const room = new RoomClass('SOLO', { debug: true, game: { seed: opts.seed } });
    net.connectLocal(room, { name: opts.name || 'Trailer' });
    await T.until(() => ui.screen === 'lobby' && state.myId && room.game.players.has(state.myId), 120, 'the lobby');
    room._setBots((opts.riders || 4) - 1);
    const g = room.game, roles = opts.roles || [];
    g.list().forEach((p, i) => { if (roles[i]) p.role = roles[i]; if (opts.names && opts.names[i] && p.bot) p.name = opts.names[i]; });
    g.rosterDirty = true; room.broadcastLobby();
    await vt.advance(1000 / T.fps);
    C.actions.start();
    await T.until(() => ui.screen === 'game' && state.me && state.gotSnap, 300, 'the session to begin');
    T.installPuppet(g);
    ui.hints.clear();
    return g;
  };
  /** Move the session on without drawing it: n seconds of simulation, as fast as it will go. */
  // While nothing is drawn the page sends no keys, so the local rider is handed to the bots'
  // brain on the server for the duration (as a rider who drops out is) and given back after.
  const autopilot = (on) => { const me = T.me; if (me) me.autopilot = on; };
  T.ff = async (secs) => {
    const room = net.local, n = Math.round(secs * 60);
    const r = engine.render.bind(engine);
    autopilot(true);
    for (let i = 0; i < n; i++) {
      try { room.tickOnce(); } catch (err) { console.error('[trailer] tick failed', err); }
      if (i % 30 === 29) await Promise.resolve();
    }
    // a few undrawn frames for the views to catch up with where everything now is
    autopilot(false);
    engine.render = () => {};
    try { await T.wait(0.5); } finally { engine.render = r; }
    state.events.length = 0;
  };
  /** Run the session until fn() is true, without drawing. */
  T.ffUntil = async (fn, maxSecs = 600, what = 'a condition') => {
    const room = net.local, r = engine.render.bind(engine);
    autopilot(true);
    for (let i = 0; i < maxSecs * 60; i++) {
      if (i % 30 === 0) { await Promise.resolve(); if (fn()) break; }
      try { room.tickOnce(); } catch (err) { console.error('[trailer] tick failed', err); }
    }
    autopilot(false);
    engine.render = () => {};
    try { await T.wait(0.4); } finally { engine.render = r; }
    state.events.length = 0;
    if (!fn()) throw new Error(`ran ${maxSecs} s of session waiting for ${what}`);
  };
  T.dbg = (cmd, data = {}) => net.act('dbg', { cmd, ...data });

  // ---------------------------------------------------------------- the puppet
  // The local rider is played by the bots' own brain: each tick the brain decides for it as for
  // any bot, and the page sends that as the rider's input. The server takes it like anyone's
  // keys, and the page predicts it like anyone's keys, so the game's own camera and HUD follow a
  // rider who plays properly.
  T.puppet = false;
  let puppetInp = null;
  T.BTN = { JUMP: 1, SPRINT: 2, SNEAK: 4, PAINT: 8, INTERACT: 16, ATTACK: 32, ABILITY: 64, SUPER: 128, BRAKE: 256, THROTTLE_UP: 512, THROTTLE_DOWN: 1024, SWAP: 4096 };
  /** Take a bot's hands: fn(inp, p, game, dt) runs on its input every tick after its brain. */
  T.overrides = new Map();
  T.hands = (id, fn) => { if (fn) T.overrides.set(id, fn); else T.overrides.delete(id); };
  T.installPuppet = (g) => {
    if (g.__trPuppet) return;
    g.__trPuppet = true;
    const think = g.botThink;
    g.botThink = (game, dt) => {
      const me = game.players.get(state.myId);
      if (!T.puppet || !me || me.autopilot) think(game, dt);
      else {
        const held = me.inp;
        me.autopilot = true;
        try { think(game, dt); } finally { me.autopilot = false; }
        puppetInp = me.inp; me.inp = held;
      }
      // staging: a shot may take a bot's hands after its brain has decided (drive into that rock)
      for (const [id, fn] of T.overrides) {
        const p = game.players.get(id);
        if (!p) continue;
        // a bot's hands, or (puppet) the keys the page is about to send for the local rider
        const inp = p.bot || p.autopilot ? p.inp : p === me && T.puppet && puppetInp ? puppetInp : null;
        if (inp) { try { fn(inp, p, game, dt); } catch (err) { console.error('[trailer] hands', err); } }
      }
      if (T.botHook) { try { T.botHook(game, dt); } catch (err) { console.error('[trailer] bot hook', err); } }
    };
  };
  const origInput = director.input.bind(director);
  director.input = () => {
    const inp = origInput();
    if (T.puppet && puppetInp) { inp.mx = puppetInp.mx; inp.mz = puppetInp.mz; inp.b = puppetInp.b; inp.yaw = puppetInp.yaw; inp.ax = puppetInp.ax; inp.az = puppetInp.az; }
    if (T.inputHook) T.inputHook(inp);
    return inp;
  };

  // ---------------------------------------------------------------- words on screen
  /** A card lives from t0 to t1 (shot seconds), fading in and out; update(k, local t) poses it. */
  T.card = (node, t0, t1, o = {}) => {
    const c = { node, t0, t1, fin: o.fin ?? 0.45, fout: o.fout ?? 0.45, pose: o.pose || null };
    T.cards.push(c);
    return c;
  };
  T.caption = (text, t0, t1, o = {}) => {
    const size = o.size || 4.2, at = o.at || 'low';
    const top = at === 'mid' ? '50%' : at === 'high' ? '16%' : at === 'low' ? '74%' : at; // or a height of its own, '34%'
    const n = el(`<div class="tr-card" style="top:${top}; transform: translateY(-50%)">
      ${o.kicker ? `<div class="tr-small" style="font-size:${o.kickerSize || 1.25}rem; margin-bottom:0.7rem">${o.kicker}</div>` : ''}
      <div class="tr-line" style="font-size:${size}rem">${text}</div>
      ${o.sub ? `<div class="tr-small" style="font-size:${o.subSize || 1.2}rem; margin-top:0.9rem">${o.sub}</div>` : ''}</div>`);
    return T.card(n, t0, t1, { ...o, pose: (node, k, lt) => {
      const drift = o.drift ?? 14;
      node.style.transform = `translateY(-50%) translateY(${(1 - smooth(k)) * drift}px) scale(${1 + (o.grow ?? 0.035) * (lt / Math.max(0.1, t1 - t0))})`;
      node.style.letterSpacing = o.spread ? `${(0.05 + 0.04 * smooth(lt / (t1 - t0))).toFixed(3)}em` : '';
    } });
  };
  /** A character's name, its colour and a line on what it does, set against one side of the frame. */
  T.nameplate = (o, t0, t1) => {
    const side = o.side || 'left';
    const n = el(`<div class="tr-name" style="${side}: 7%; top: ${o.top || '58%'}; text-align:${side}">
      <div class="tr-tag" style="color:${o.color}">${o.tag || ''}</div>
      <div class="tr-nm">${o.name}</div>
      <div class="tr-bar" style="background:${o.color}; ${side === 'right' ? 'margin-left:auto' : ''}"></div>
      <div class="tr-what" style="${side === 'right' ? 'margin-left:auto' : ''}">${o.what}</div></div>`);
    const bar = n.querySelector('.tr-bar');
    return T.card(n, t0, t1, { fin: 0.35, fout: 0.4, pose: (node, k, lt) => {
      const dx = (1 - ease(Math.min(1, lt / 0.6))) * (side === 'left' ? -40 : 40);
      node.style.transform = `translateX(${dx}px)`;
      bar.style.width = `${Math.round(ease(Math.min(1, Math.max(0, lt - 0.15) / 0.7)) * 15)}rem`;
    } });
  };
  T.logo = (t0, t1, o = {}) => {
    const n = el(`<div class="tr-card" style="top: 50%; transform: translateY(-50%)">
      <h1 class="logo"><span class="chroma">Chroma</span> Gulch</h1>
      ${o.line ? `<div class="tr-small" style="font-size:1.45rem; margin-top:1.6rem">${o.line}</div>` : ''}
      ${o.foot ? `<div class="tr-small" style="font-size:1.05rem; margin-top:1.1rem; opacity:0.85">${o.foot}</div>` : ''}</div>`);
    return T.card(n, t0, t1, { fin: o.fin ?? 0.8, fout: o.fout ?? 0.6, pose: (node, k, lt) => {
      node.style.transform = `translateY(-50%) scale(${(1.06 - 0.06 * ease(Math.min(1, lt / 1.6))).toFixed(4)})`;
    } });
  };
  T.poster = (o, t0, t1) => {
    const n = el(`<div class="tr-poster"><div class="tr-wanted">${o.head || 'WANTED'}</div><div class="tr-sub">${o.sub || ''}</div>
      <div class="tr-mug">${o.mug || '?'}</div><div class="tr-crime">${o.crime || ''}</div><div class="tr-fine">${o.fine || ''}</div></div>`);
    return T.card(n, t0, t1, { fin: 0.3, fout: 0.4, pose: (node, k, lt) => {
      const drop = 1 - ease(Math.min(1, lt / 0.5));
      node.style.transform = `translate(-50%, -50%) rotate(${(-3 + drop * -8).toFixed(2)}deg) scale(${(1 + drop * 0.35).toFixed(3)})`;
    } });
  };
  /** Letterbox bars (fraction of the height) and a fade to black (0..1). */
  T.bars = (f) => { const h = `${(f * 100).toFixed(2)}vh`; barsT.style.height = h; barsB.style.height = h; };
  T.fade = (a) => { fadeEl.style.opacity = String(clamp(a, 0, 1)); };
  T.clearCards = () => { for (const c of T.cards) c.node.remove(); T.cards = []; };
  const poseCards = () => {
    for (const c of T.cards) {
      const t = T.t;
      let a = 0;
      if (t >= c.t0 && t <= c.t1) a = Math.min(c.fin > 0 ? (t - c.t0) / c.fin : 1, c.fout > 0 ? (c.t1 - t) / c.fout : 1, 1);
      c.node.style.opacity = String(smooth(a));
      if (c.pose && a > 0) c.pose(c.node, a, t - c.t0);
    }
  };

  // CSS animations and transitions in the game's own HUD run on the compositor's clock, which
  // virtual time does not reach: hold each one and move it on by hand, a frame at a time.
  const heldAnims = new WeakMap();
  const stepAnimations = (ms) => {
    for (const a of document.getAnimations()) {
      let s = heldAnims.get(a);
      if (!s) { s = { t: Number(a.currentTime) || 0 }; heldAnims.set(a, s); try { a.pause(); } catch { /* gone */ } }
      s.t += ms;
      try { a.currentTime = s.t; } catch { /* gone */ }
    }
  };

  // ---------------------------------------------------------------- film time and speed
  // A shot may run the game slower than the film (slow motion) or stop it (a freeze the camera
  // still moves through). Film time, T.t, always moves 1/fps a frame; the game's clock moves
  // speed/fps. Sounds are stamped on film time, so the soundtrack stays with the pictures.
  T.sp = 1; T.vAt = 0;
  T.filmNow = () => {
    const v = (vt.now - T.vAt) / 1000, k = T.sp > 1e-6 ? v / T.sp : 0;
    return +(T.t + Math.min(1 / T.fps, Math.max(0, k))).toFixed(4);
  };
  /** Speed through keyed points [[t, speed], ...], eased between them: a speed ramp. */
  T.ramp = (t, keys) => {
    if (t <= keys[0][0]) return keys[0][1];
    for (let i = 1; i < keys.length; i++) if (t <= keys[i][0]) { const [a, va] = keys[i - 1], [b, vb] = keys[i]; return lerp(va, vb, smooth((t - a) / (b - a))); }
    return keys[keys.length - 1][1];
  };

  // ---------------------------------------------------------------- the look
  // The picture goes through a filter of its own: a sideways blur for whip pans (an SVG blur
  // with no vertical spread), and a grade (saturation, contrast, brightness, warmth). The
  // interface goes through the same one; the trailer's words do not.
  root.insertAdjacentHTML('beforeend', '<div class="tr-flash"></div><svg width="0" height="0" style="position:absolute" aria-hidden="true">' +
    '<filter id="tr-whip" x="-3%" y="0" width="106%" height="100%" color-interpolation-filters="sRGB"><feGaussianBlur stdDeviation="0 0"/></filter></svg>');
  const flashEl = root.querySelector('.tr-flash'), whip = root.querySelector('#tr-whip feGaussianBlur');
  const view = document.getElementById('view');
  T.look = (o = {}) => {
    const blur = o.blur || 0, parts = [];
    whip.setAttribute('stdDeviation', `${blur.toFixed(2)} ${(blur * 0.06).toFixed(2)}`);
    if (blur > 0.05) parts.push('url(#tr-whip)');
    if (o.sat !== undefined && o.sat !== 1) parts.push(`saturate(${o.sat.toFixed(3)})`);
    if (o.con !== undefined && o.con !== 1) parts.push(`contrast(${o.con.toFixed(3)})`);
    if (o.bri !== undefined && o.bri !== 1) parts.push(`brightness(${o.bri.toFixed(3)})`);
    if (o.sepia) parts.push(`sepia(${o.sepia.toFixed(3)})`);
    const f = parts.join(' ');
    for (const n of [view, document.getElementById('ui')]) if (n) n.style.filter = f;
  };
  /** A white flash over everything but the words, 0..1. Used once or twice a trailer, never in a run. */
  T.flash = (a) => { flashEl.style.opacity = String(clamp(a, 0, 1)); };

  // ---------------------------------------------------------------- words that hit
  const backOut = (k) => { const c = 1.9; k = clamp(k, 0, 1) - 1; return 1 + (c + 1) * k * k * k + c * k * k; };
  const topOf = (at) => (at === 'mid' ? '50%' : at === 'high' ? '18%' : at === 'low' ? '76%' : at);
  /**
   * Words slammed onto the frame: in hard (scaled down from big, a touch of overshoot), out in a
   * tenth of a second. words: a string, or [[text, at], ...] to land word by word on the beat
   * (at: seconds from t0), all on one line.
   */
  T.slam = (words, t0, t1, o = {}) => {
    const list = typeof words === 'string' ? [[words, 0]] : words;
    // side: 'left' or 'right' sets the words against that edge of the frame, beside a face
    const edge = o.side === 'left' ? 'text-align:left; left:7%; right:auto; transform-origin:0 50%;' : o.side === 'right' ? 'text-align:right; right:7%; left:auto; transform-origin:100% 50%;' : '';
    const n = el(`<div class="tr-slam" style="top:${topOf(o.at || 'mid')}; font-size:${o.size || 7}rem; ${o.color ? `color:${o.color};` : ''} ${edge}">
      ${list.map(([w]) => `<span class="tr-w">${w}</span>`).join(' ')}
      ${o.rule ? `<div class="tr-slamrule" style="background:${o.rule}"></div>` : ''}
      ${o.sub ? `<div class="tr-slamsub" style="font-size:${o.subSize || 1.5}rem">${o.sub}</div>` : ''}</div>`);
    const spans = [...n.querySelectorAll('.tr-w')], sub = n.querySelector('.tr-slamsub'), rule = n.querySelector('.tr-slamrule');
    const from = o.from ?? 1.7, tilt = o.tilt ?? 0;
    return T.card(n, t0, t1, { fin: 0.001, fout: o.fout ?? 0.1, pose: (node, k, lt) => {
      spans.forEach((s, i) => {
        const u = lt - list[i][1];
        if (u < 0) { s.style.opacity = '0'; return; }
        const q = clamp(u / 0.11, 0, 1);
        s.style.opacity = String(Math.min(1, u / 0.035));
        s.style.transform = `scale(${(from + (1 - from) * backOut(q)).toFixed(4)})`;
      });
      if (sub) sub.style.opacity = String(smooth((lt - (o.subAt ?? 0.25)) / 0.2));
      if (rule) rule.style.transform = `scaleX(${ease(clamp((lt - 0.06) / 0.25, 0, 1)).toFixed(4)})`;
      // the whole line settles with a slow push, and a jolt the moment each word lands
      const lastLand = Math.max(...list.map(([, a]) => a).filter((a) => a <= lt), 0), j = Math.max(0, 0.12 - (lt - lastLand)) / 0.12;
      const jx = Math.sin(lt * 97) * 6 * j, jy = Math.cos(lt * 83) * 5 * j;
      node.style.transform = `translate(${jx.toFixed(1)}px, calc(-50% + ${jy.toFixed(1)}px)) rotate(${tilt}deg) scale(${(1 + (o.push ?? 0.04) * (lt / Math.max(0.1, t1 - t0))).toFixed(4)})`;
    } });
  };
  /** Plain white words with a black edge, lower middle: a meme's caption over a frozen frame. */
  T.meme = (text, t0, t1, o = {}) => {
    const n = el(`<div class="tr-meme" style="top:${topOf(o.at || '80%')}; font-size:${o.size || 3.2}rem">${text}</div>`);
    return T.card(n, t0, t1, { fin: o.fin ?? 0.08, fout: o.fout ?? 0.12, pose: (node) => { node.style.transform = 'translateY(-50%)'; } });
  };
  /** The end card: the name, a line, and where to play. */
  T.endcard = (o, t0, t1) => {
    const n = el(`<div class="tr-end">
      <h1 class="logo"><span class="chroma">Chroma</span> Gulch</h1>
      ${o.line ? `<div class="tr-endline">${o.line}</div>` : ''}
      ${o.cta ? `<div class="tr-cta">${o.cta}</div>` : ''}
      ${o.url ? `<div class="tr-url">${o.url}</div>` : ''}
      ${o.foot ? `<div class="tr-endfoot">${o.foot}</div>` : ''}</div>`);
    const parts = [...n.children];
    return T.card(n, t0, t1, { fin: 0.001, fout: o.fout ?? 0.6, pose: (node, k, lt) => {
      parts.forEach((p, i) => {
        const u = lt - (o.stagger ?? 0.22) * i, q = clamp(u / 0.35, 0, 1);
        p.style.opacity = String(smooth(u / 0.18));
        p.style.transform = i === 0 ? `scale(${(1.25 - 0.25 * backOut(clamp(u / 0.3, 0, 1))).toFixed(4)})` : `translateY(${((1 - ease(q)) * 18).toFixed(1)}px)`;
      });
      node.style.transform = `translateY(-50%) scale(${(1 + 0.025 * (lt / Math.max(0.1, t1 - t0))).toFixed(4)})`;
    } });
  };

  // ---------------------------------------------------------------- shots
  T.ui = (on) => document.documentElement.classList.toggle('tr-clean', !on);
  /** A push-in on the game's own interface: scale s about a point of the frame ('64%', '14%'). */
  T.uiZoom = (s, ox = '50%', oy = '50%') => {
    const u = document.getElementById('ui');
    if (!u) return;
    u.style.transformOrigin = `${ox} ${oy}`;
    u.style.transform = s === 1 ? '' : `scale(${s.toFixed(4)})`;
  };
  /** The game's own HUD, without the first-session tips or the toasts left over from before the shot. */
  T.hudShot = (keepTitles = false) => {
    C.settings.tips = false; ui.hints.clear(); ui.closeOverlay(true);
    if (!keepTitles) ui.hud.reset();
    T.ui(true);
  };
  /** Set up a shot (nothing captured). */
  T.begin = async (shot) => {
    T.shot = null; T.t = 0; T.cutAt = null; T.marks = {}; T.camState = {}; T.clearCards(); T.hideMe = false; T.puppet = false; T.inputHook = null; T.botHook = null; T.trauma = 0; T.cones = null; T.overrides.clear();
    T.bars(0); T.fade(0); T.ui(false); T.uiZoom(1); T.look({}); T.flash(0); T.sp = 1;
    director.debugTime = null; director.debugCam = null;
    if (shot.setup) await shot.setup(T);
    T.shot = shot;
    if (shot.cards) shot.cards(T);
    rec.calls = []; rec.listener = shot.listener || (shot.camera ? 'camera' : 'game');
    rec.t0 = vt.now; T.vAt = vt.now; rec.on = true; T.seen = [];
    if (shot.start) shot.start(T);
  };
  /** One captured frame: the shot's script for this moment, then 1/fps of game time. */
  T.step = async () => {
    const shot = T.shot, dt = 1 / T.fps;
    if (T.cutAt !== null && T.t >= T.cutAt - 1e-6) return false;
    if (shot.frame) shot.frame(T, T.t, dt);
    poseCards();
    // the game's clock for this frame: slower than the film's in slow motion, stopped in a freeze.
    // The sound engine gets the game's own slow-motion treatment (deeper, duller, more room).
    const sp = shot.speed ? Math.max(0, shot.speed(T, T.t)) : 1;
    if (rec.on && shot.slowSound !== false && Math.abs(Math.max(0.35, Math.min(1, sp)) - Math.max(0.35, Math.min(1, T.sp))) > 0.01) {
      rec.calls.push([+T.t.toFixed(4), 'setSlowMo', [sp >= 0.999 ? 1 : Math.max(0.35, sp)]]);
    }
    T.sp = sp; T.vAt = vt.now;
    stepAnimations((1000 / T.fps) * sp);
    await vt.advance((1000 / T.fps) * sp);
    T.t += dt; T.frameNo++;
    return T.t;
  };
  T.end = () => {
    rec.on = false; const calls = rec.calls; rec.calls = []; T.shot = null;
    if (T.sp < 0.999) calls.push([+T.t.toFixed(4), 'setSlowMo', [1]]);
    T.sp = 1; T.look({}); T.flash(0);
    return calls;
  };
  T.errors = [];
  T.notes = [];
  T.note = (...a) => T.notes.push(a.map((x) => (typeof x === 'string' ? x : JSON.stringify(x))).join(' '));
  window.addEventListener('error', (e) => T.errors.push(String(e.message)));
})();
