// The hype trailer, shot by shot, cut to a beat: 120 BPM, so a beat is half a second and every
// shot is a whole number of beats long (`beats`). The cue sheet is BEATS in hype-score.js; the
// soundtrack is composed to the same grid, so a cut, a word on screen and a hit in the music land
// together. Moments the game decides (the buggy leaving the ground) are marked, and what goes on
// them follows the mark.
//
// As in shots.js, every shot is the running game, staged: a seeded session, bots for the posse,
// the camera placed, now and then a bot's hands. New here: the game's clock can run slower than
// the film's (`speed`: slow motion, and the freeze the camera circles), and the picture has a
// grade of its own (T.look). Nothing is drawn in afterwards but the words.
(() => {
  const B = 0.5; // a beat, in seconds
  const beats = (n) => n * B;
  const POSSE = ['eyes', 'tongue', 'tail', 'scales', 'tongue', 'tail', 'eyes', 'scales'];
  const NAMES = ['Tex', 'Juniper', 'Rusty', 'Marge', 'Slim', 'Biscuit', 'Clementine', 'Pickles'];
  const ROLE = {
    tongue: { color: '#7fc64a', tag: 'The Snatcher', what: 'Steals eggs from five paces.' },
    tail: { color: '#3fa98c', tag: 'The Mule', what: 'Carries two. Takes the hits.' },
    eyes: { color: '#c8b63c', tag: 'The Lookout', what: 'Sees what the birds see.' },
    scales: { color: '#b56fd0', tag: 'The Painter', what: 'Paints the posse into the scenery.' },
  };
  const session = (T, seed, extra = {}) => T.session({ seed, riders: 8, roles: POSSE, names: NAMES, name: NAMES[0], ...extra });
  const yawOf = (q) => Math.atan2(2 * (q[3] * q[1] + q[2] * q[0]), 1 - 2 * (q[0] * q[0] + q[1] * q[1]));
  const wrap = (a) => { while (a > Math.PI) a -= 2 * Math.PI; while (a < -Math.PI) a += 2 * Math.PI; return a; };
  // a bot's turn at the fire, through the same door a player's click comes in by
  const say = (T, id, a, m = {}) => T.g.handleAction(id, { a, ...m });
  const toRaid = async (T, seed, more = 0) => {
    await session(T, seed);
    T.C.net.act('skipIntro');
    await T.ffUntil(() => T.g.phase === 'raid' && T.g.sub === 'sneak', 900, 'the raid');
    if (more) await T.ff(more);
  };
  const nearestBird = (g, x, z) => g.birds.reduce((a, b) => (Math.hypot(b.x - x, b.z - z) < Math.hypot(a.x - x, a.z - z) ? b : a));

  // ------------------------------------------------------------------ the jump
  // Off the ledge east of the mesa: a gentle run-up, then the ground falls away ten metres
  // (found by searching the valley's heightfield for where a buggy at speed leaves the ground).
  const JUMP = { x: 170, z: -460, a: 1.57, run: 24, v: 14.5 };
  const FREEZE_T = beats(5); // the picture stops on the fifth beat, the buggy in the air by then
  const FREEZE_GAP = 7.5, FREEZE_MS = 600; // or sooner, if it is this high or this long in the air
  async function stageJump(T) {
    const g = await session(T, 21);
    T.C.net.act('skipIntro');
    await T.ffUntil(() => g.phase === 'trail' && g.sub === 'travel' && g.buggy.seats[0] && g.buggy.seats.filter(Boolean).length >= 4, 120, 'a full buggy');
    const dx = Math.sin(JUMP.a), dz = Math.cos(JUMP.a), s = g.buggy.s, W = g.world;
    const x0 = JUMP.x - dx * JUMP.run, z0 = JUMP.z - dz * JUMP.run;
    s.p[0] = x0; s.p[2] = z0; s.p[1] = W.heightAt(x0, z0) + 0.85;
    s.q[0] = 0; s.q[1] = Math.sin(JUMP.a / 2); s.q[2] = 0; s.q[3] = Math.cos(JUMP.a / 2);
    s.v[0] = dx * JUMP.v; s.v[1] = 0; s.v[2] = dz * JUMP.v; s.w[0] = s.w[1] = s.w[2] = 0;
    s.af[0] = 0; s.af[1] = 9.81; s.af[2] = 0; s.cv[0] = s.cv[1] = s.cv[2] = 0; s.g = 0;
    // the driver holds the line and keeps the throttle down
    T.hands(g.buggy.seats[0], (inp, p, game) => {
      const err = wrap(JUMP.a - yawOf(game.buggy.s.q));
      inp.mx = -T.clamp(err * 2.2, -1, 1); inp.mz = 1; inp.b = 0;
    });
    T.puppet = true;
    await T.wait(0.1);
    T.time('dusk');
    return g;
  }
  const gapUnder = (g) => { const s = g.buggy.s; return s.p[1] - g.world.heightAt(s.p[0], s.p[2]); };
  // where the camera ends the freeze: in front of the buggy and a little below, the posse against the sky
  const heroCam = (c, yaw, u) => {
    const a = yaw + 0.55 - 0.25 * u, r = 9.4 - 1.0 * u;
    return { p: [c[0] + Math.sin(a) * r, c[1] - 1.7 + 0.2 * u, c[2] + Math.cos(a) * r], at: [c[0], c[1] - 0.35, c[2]], fov: 40 };
  };

  // ------------------------------------------------------------------ meet the posse
  // a rider seen close, from the fire's side of the ring: an arc round the face, pushing in
  const meet = (role, side) => ({
    id: `meet-${role}`, beats: 3, listener: 'camera',
    async setup(T) {
      if (!T.g || T.g.seed !== 21 || T.g.phase !== 'intro') await session(T, 21);
      T.hideMe = true; T.time('morning');
    },
    cards(T) {
      const r = ROLE[role];
      T.slam(r.tag.toUpperCase(), 0, beats(3), { at: '58%', size: 4.0, side, rule: r.color, sub: r.what, subSize: 1.3, subAt: 0.18, from: 1.45 });
    },
    camera(T, t) {
      const p = T.posse().filter((q) => q.role === role)[0], v = T.view(p.id), c = T.C.world.townCamp;
      const dx = c.x - v.pos.x, dz = c.z - v.pos.z, d = Math.hypot(dx, dz), fx = dx / d, fz = dz / d, k = T.ease(t / beats(3));
      const a = (side === 'left' ? 0.5 : -0.5) + (side === 'left' ? -0.26 : 0.26) * k;
      const ca = Math.cos(a), sa = Math.sin(a), ux = fx * ca - fz * sa, uz = fx * sa + fz * ca;
      const r = 2.45 - 0.45 * k, y = v.pos.y;
      // the rider on the third away from the words
      const cx = v.pos.x + ux * r, cz = v.pos.z + uz * r, lx = -ux, lz = -uz, rx = -lz, rz = lx, o = side === 'left' ? -0.5 : 0.5;
      return { p: [cx, y + 1.12, cz], at: [v.pos.x + rx * o, y + 0.98, v.pos.z + rz * o], fov: 34 };
    },
  });

  // The score: the 'trailer' arrangement in hype-score.js on the beat grid from the first frame,
  // and the designed hits, placed by this plan on the cuts and on the marks the shots left (the
  // moment the needle comes off, the egg bursts, the rooster lands). Times are seconds of film.
  const plan = (shots) => {
    const shot = (id) => { const s = shots.find((x) => x.id === id); if (!s) throw new Error(`the score wants a shot called ${id}`); return s; };
    const at = (id) => shot(id).at;
    const mark = (id, m, otherwise) => { const s = shot(id); return s.at + (s.marks[m] ?? otherwise); };
    const hits = [];
    const boom = (t, size = 1) => hits.push([t, 'boom', size]);
    const crash = (t, size = 1) => hits.push([t, 'crash', size]);
    const riser = (t0, t1, size = 1) => hits.push([t0, 'riser', t1, size]);
    const whoosh = (t, size = 0.7, dur = 0.38) => hits.push([t - dur * 0.6, 'whoosh', size, dur]); // loudest on t
    // the freeze: the needle comes off the record; then the tape spools back for the length of the rewind
    hits.push([mark('jump', 'freeze', beats(5)), 'scratch', 1]);
    hits.push([at('rewind'), 'rewind', at('valley') - 0.04, 1]);
    // the posse's names, each on a breath of air
    for (const id of ['meet-tongue', 'meet-tail', 'meet-eyes', 'meet-scales']) whoosh(at(id), 0.55, 0.34);
    // the drop
    riser(at('posse'), at('snatch'), 1); boom(at('snatch'), 1); crash(at('snatch'), 0.9);
    for (const id of ['horse', 'ride', 'showdown', 'brawl']) whoosh(at(id), 0.65, 0.34);
    boom(mark('spotted', 'busted', 1.4) + 0.1, 0.55);
    // the egg
    boom(mark('toss', 'smash', beats(4)), 1.1); crash(mark('toss', 'smash', beats(4)), 0.6);
    // ...is a bird; the painted stone; the beak
    boom(at('secret'), 1);
    boom(mark('tally', 'stone', 1.3), 0.45);
    boom(mark('unmask', 'unmask', 0.35), 0.85);
    // the Roost
    riser(at('unmask') + beats(2), at('roost'), 0.7); boom(at('roost'), 0.9);
    crash(at('glare'), 0.7);
    boom(mark('stomp', 'slam', 1.4), 1.25);
    boom(mark('bossdown', 'down', 0.35), 1.1); crash(mark('bossdown', 'down', 0.35), 0.8);
    // home, the name, and the button's landing
    riser(at('rim') + beats(4), at('title'), 1); boom(at('title'), 1.25); crash(at('title'), 1);
    boom(mark('button', 'land', 1.6), 0.9);
    return { hits: hits.sort((a, b) => a[0] - b[0]) };
  };
  window.__trMeta = {
    bpm: 120, beat: B, title: 'Chroma Gulch - launch trailer', name: 'chroma-gulch-launch-trailer', loudness: -14,
    score: { entry: 'hype-score.js', music: 'trailer', mix: { music: 1, sfx: 1.3, hits: 0.9 }, plan },
  };
  window.__trShots = [
    // ================================================================ COLD OPEN (bars 1-4)
    {
      // In the middle of it: the buggy flat out at the ledge, over it, and the picture stops in
      // mid-air. The camera goes round the frozen moment. "Yep. That's us."
      id: 'jump', beats: 14, listener: 'camera',
      async setup(T) {
        const g = await stageJump(T);
        T.stage = { c0: g.crate.cracksToday, air: -1, vAir: 0, frozen: -1, at: null, from: null };
        T.note('crate', g.crate.count, 'seats', g.buggy.seats.filter(Boolean).length);
      },
      frame(T, t) {
        const g = T.g, st = T.stage, s = g.buggy.s;
        if (st.air < 0 && s.air > 0.05 && gapUnder(g) > 1.2) { st.air = t; st.vAir = T.vt.now; T.marks.air = t; T.note('air at', t.toFixed(2)); }
        if (st.air >= 0 && st.frozen < 0 && (t >= FREEZE_T - 1e-6 || gapUnder(g) > FREEZE_GAP || T.vt.now - st.vAir > FREEZE_MS)) {
          st.frozen = t; T.marks.freeze = t;
          window.__trFreezeMs = T.vt.now - st.vAir; // for the button, which lets the same moment go
          const v = T.vehicle(T.MOUNT.BUGGY);
          st.at = [v.pos.x, v.pos.y + 0.7, v.pos.z]; st.yaw = v.yaw;
          st.from = T.cam ? { p: T.cam.p.slice(), fov: T.cam.fov } : null;
          T.note('frozen at', t.toFixed(2), 'gap', gapUnder(g).toFixed(1), 'cracks so far', g.crate.cracksToday - st.c0);
          T.meme('Yep. That\u2019s us.', t + 0.3, t + 1.75, { size: 3.6, at: '84%' });
          T.meme('You\u2019re probably wondering<br>how we got here.', t + 1.95, beats(14) - 0.05, { size: 3.2, at: '82%' });
        }
        if (st.frozen >= 0) {
          const u = T.smooth((t - st.frozen) / 0.45);
          T.look({ sat: 1 - 0.5 * u, sepia: 0.28 * u, con: 1 + 0.08 * u, bri: 1 - 0.04 * u });
          T.flash(0.55 * Math.max(0, 1 - (t - st.frozen) / 0.16));
        }
      },
      speed(T, t) {
        const st = T.stage;
        if (st.frozen >= 0) return 0;
        if (st.air >= 0) return T.ramp(t - st.air, [[0, 1], [0.2, 0.2]]);
        return 1;
      },
      camera(T, t) {
        const st = T.stage, v = T.vehicle(T.MOUNT.BUGGY);
        if (st.frozen >= 0) {
          // round the frozen buggy from where the camera was, to in front of it, looking up
          const c = st.at, end = heroCam(c, st.yaw, T.ease(Math.min(1, (t - st.frozen) / 3.6)));
          if (!st.from) return end;
          const f = st.from.p, a0 = Math.atan2(f[0] - c[0], f[2] - c[2]), r0 = Math.hypot(f[0] - c[0], f[2] - c[2]);
          const a1 = Math.atan2(end.p[0] - c[0], end.p[2] - c[2]), r1 = Math.hypot(end.p[0] - c[0], end.p[2] - c[2]);
          const k = T.ease(Math.min(1, (t - st.frozen) / 3.6)), a = a0 + wrap(a1 - a0) * k, r = T.lerp(r0, r1, k);
          return { p: [c[0] + Math.sin(a) * r, T.lerp(f[1], end.p[1], k), c[2] + Math.cos(a) * r], at: c, fov: T.lerp(st.from.fov, end.fov, k) };
        }
        if (st.air >= 0) {
          const s = T.camState.hold || (T.camState.hold = { p: T.cam.p.slice() });
          return { p: s.p, at: [v.pos.x, v.pos.y + 0.8, v.pos.z], fov: 40 };
        }
        return T.chase('run', v.pos, v.yaw, { back: -7, side: 6.5, up: 0.6, lookUp: 0.9, ahead: -3, fov: 40, stiff: 5, aimStiff: 9 });
      },
    },
    // the jump, backwards and fast, back to where it started (made from the jump's own frames)
    { id: 'rewind', beats: 2, post: { reverse: 'jump', to: 'freeze' } },

    // ================================================================ SETUP (bars 5-12)
    {
      id: 'valley', beats: 8, listener: 'camera',
      async setup(T) { await session(T, 21); T.hideMe = true; T.time('dawn'); },
      cards(T) { T.caption('Out in Chroma Gulch,<br>the birds keep their eggs close.', 0.35, beats(8) - 0.15, { size: 3.1, at: 'low' }); },
      start(T) { T.fade(1); },
      frame(T, t) { T.fade(1 - T.smooth(t / 0.9)); },
      camera(T, t) {
        return T.path([
          { t: 0, p: [-290, 52, 330], at: [30, 34, -300], fov: 54 },
          { t: beats(8), p: [-266, 60, 293], at: [40, 39, -300], fov: 52 },
        ], t, T.smooth);
      },
    },
    {
      // a sentry at its post, and a chameleon painted into the grass a few strides off its beak:
      // you do not see it until it moves
      id: 'nest', beats: 8, listener: 'camera',
      async setup(T) {
        await toRaid(T, 21, 2);
        T.hideMe = true; T.cones = false;
        const g = T.g, b = nearestBird(g, -414, 139);
        const S = { x: b.x - 3.8, z: b.z - 1.6 }, s = g.players.get('bot1');
        s.hidden = 1.3;
        T.place(s, S.x, S.z, Math.PI / 2);
        T.hands('bot1', (inp) => { inp.mx = 0; inp.mz = 0; inp.b = T.BTN.PAINT; });
        await T.ff(1.6);
        for (const x of g.birds) x.meters.delete('bot1');
        // still, and then creeping: slower than 0.6 m/s a good coat shows nothing at all
        T.hands('bot1', (inp) => { inp.mx = 0; inp.mz = 0; inp.b = 0; });
        T.stage = { b, S, moved: false };
        T.time('dusk');
      },
      frame(T, t) {
        if (!T.stage.moved && t >= 1.0) { T.stage.moved = true; T.hands('bot1', (inp) => { inp.mx = 0.25; inp.mz = 0; inp.b = T.BTN.SNEAK; }); }
      },
      cards(T) { T.caption('Good thing we\u2019re chameleons.', 1.0, beats(8) - 0.15, { size: 4.0, at: 'low' }); },
      camera(T, t) {
        const { b, S } = T.stage, by = T.ground(b.x, b.z), k = T.smooth(t / beats(8));
        return { p: [S.x + 1.5 + 0.5 * k, by + 1.75 - 0.15 * k, b.z + 3.4 - 0.25 * k], at: [S.x + 1.8 + 0.45 * k, by + 0.55, S.z + 0.2], fov: 40 };
      },
    },
    meet('tongue', 'left'),
    meet('tail', 'right'),
    meet('eyes', 'left'),
    meet('scales', 'right'),
    {
      id: 'posse', beats: 4, listener: 'camera',
      async setup(T) { if (!T.g || T.g.seed !== 21 || T.g.phase !== 'intro') await session(T, 21); T.hideMe = true; T.time('morning'); },
      cards(T) { T.slam([['EIGHT OUTLAWS.', 0], ['NO PLAN.', beats(2)]], 0, beats(4), { at: '22%', size: 4.4 }); },
      camera(T, t) {
        const c = T.C.world.townCamp, y = T.ground(c.x, c.z), k = T.ease(t / beats(4));
        const a = 2.25 + 0.3 * k, r = 7.6 - 1.4 * k;
        return { p: [c.x + Math.sin(a) * r, y + 2.4, c.z + Math.cos(a) * r], at: [c.x, y + 0.6, c.z], fov: 46 };
      },
    },

    // ================================================================ MONTAGE (bars 13-20)
    {
      // the Snatcher's tongue, out and back with an egg, from five paces and out of sight
      id: 'snatch', beats: 4, listener: 'camera',
      async setup(T) {
        await toRaid(T, 21, 2);
        T.hideMe = true; T.cones = false;
        const g = T.g, p = g.players.get('bot1');
        // an egg in the nest with open ground on one side of it
        let best = null, bs = -1;
        for (const e of g.eggs.values()) {
          if (e.state !== 0 || e.kind === 1) continue;
          for (let k = 0; k < 12; k++) {
            const a = (k / 12) * Math.PI * 2, x = e.x + Math.sin(a) * 3.6, z = e.z + Math.cos(a) * 3.6;
            const q = g.world.resolveCircle({ x, z }, 0.5);
            if (q.hit || g.world.sightBlocked(x, z, e.x, e.z)) continue;
            const birdD = Math.min(...g.birds.map((b) => Math.hypot(b.x - x, b.z - z)));
            if (birdD > bs) { bs = birdD; best = { e, x, z, a }; }
          }
        }
        if (!best) throw new Error('no egg with room to snatch it');
        // no bird notices: the Snatcher stays solid on screen, not under a Colour Bomb's cover
        T.botHook = (game) => { for (const b of game.birds) b.meters.delete('bot1'); };
        T.place(p, best.x, best.z, Math.atan2(best.e.x - best.x, best.e.z - best.z));
        T.hands('bot1', (inp) => { inp.mx = 0; inp.mz = 0; inp.b = 0; inp.ax = best.e.x; inp.az = best.e.z; });
        await T.wait(0.3);
        T.stage = { ...best, fired: false, got: -1 };
        T.time('dusk');
        T.note('egg', best.e.id, 'bird away', bs.toFixed(1));
      },
      frame(T, t) {
        const st = T.stage, p = T.g.players.get('bot1');
        if (!st.fired && t >= 0.45) { st.fired = true; T.marks.tongue = t; T.hands('bot1', (inp) => { inp.mx = 0; inp.mz = 0; inp.b = T.BTN.ABILITY; inp.ax = st.e.x; inp.az = st.e.z; }); }
        else if (st.fired && t >= 0.6) T.hands('bot1', (inp) => { inp.mx = 0; inp.mz = 0; inp.b = 0; });
        if (st.got < 0 && p.carry.length) { st.got = t; T.note('got it at', t.toFixed(2)); }
      },
      speed(T, t) { return T.ramp(t, [[0.4, 1], [0.5, 0.35], [1.25, 0.35], [1.5, 1]]); },
      cards(T) { T.slam('SNATCH THE EGGS.', 0, beats(4), { at: '20%', size: 5.2 }); },
      camera(T, t) {
        // over the Snatcher's shoulder, low, the nest ahead: the tongue goes away from us, the egg comes back
        const { e, x, z } = T.stage, y = T.ground(x, z), k = T.smooth(t / beats(4));
        const dx = e.x - x, dz = e.z - z, d = Math.hypot(dx, dz), fx = dx / d, fz = dz / d, px = fz, pz = -fx;
        const back = 2.3 - 0.5 * k, side = 0.85;
        return { p: [x - fx * back + px * side, y + 1.3 - 0.1 * k, z - fz * back + pz * side], at: [x + fx * d * 0.62, y + 0.62, z + fz * d * 0.62], fov: 40 };
      },
    },
    {
      // the Painter repaints a partner standing on the red clay
      id: 'paint', beats: 4, listener: 'camera',
      async setup(T) {
        await toRaid(T, 21, 2);
        T.hideMe = true; T.cones = false;
        const g = T.g, P = { x: -370.5, z: 112.5 }, Q = { x: -356, z: 103 };
        T.stage = { P, Q, fired: false, a: -0.95 };
        T.place(g.players.get('bot2'), P.x, P.z, T.stage.a);
        T.place(g.players.get('bot7'), Q.x, Q.z, Math.atan2(P.x - Q.x, P.z - Q.z));
        T.hands('bot2', (inp) => { inp.mx = 0; inp.mz = 0; inp.b = 0; });
        T.hands('bot7', (inp) => { inp.mx = 0; inp.mz = 0; inp.b = 0; inp.ax = P.x; inp.az = P.z; });
        T.time('dusk');
      },
      frame(T, t) {
        const st = T.stage;
        if (!st.fired && t >= 0.15) { st.fired = true; T.hands('bot7', (inp) => { inp.mx = 0; inp.mz = 0; inp.b = T.BTN.ABILITY; inp.ax = st.P.x; inp.az = st.P.z; }); }
        else if (st.fired && t >= 0.4) T.hands('bot7', (inp) => { inp.mx = 0; inp.mz = 0; inp.b = 0; });
      },
      cards(T) { T.slam('BLEND IN.', 0, beats(4), { at: '22%', size: 6 }); },
      camera(T, t) {
        const v = T.view('bot2').pos, gy = T.ground(v.x, v.z), k = T.smooth(t / beats(4));
        const a = T.stage.a + 0.3 * k, r = 2.8 - 0.4 * k;
        return { p: [v.x + Math.sin(a) * r, gy + 1.0, v.z + Math.cos(a) * r], at: [v.x, gy + 0.7, v.z], fov: 40 };
      },
    },
    {
      // a rider on horseback at a gallop, alongside, long lens
      id: 'horse', beats: 2, listener: 'camera',
      async setup(T) {
        const g = await session(T, 21);
        T.C.net.act('skipIntro');
        const ridden = () => g.horses.filter((h) => h.seats[0] && h.s.speed > 2);
        await T.ffUntil(() => g.phase === 'trail' && g.sub === 'travel' && g.buggy.s.p[0] < -140 && ridden().length > 0, 240, 'a rider on the trail');
        // the bots trot along with the buggy; this one is given the spurs
        const h = ridden().sort((a, b) => b.s.speed - a.s.speed)[0];
        T.hands(h.seats[0], (inp) => { inp.b |= T.BTN.SPRINT; });
        await T.wait(1.2);
        T.time('morning');
        T.stage = { id: h.id };
        T.note('horses', g.horses.length, 'ridden', ridden().length, 'rider', h.seats[0], 'speed', h.s.speed.toFixed(1));
      },
      cards(T) { T.slam('RIDE OUT.', 0, beats(2), { at: '84%', size: 6 }); },
      camera(T, t) {
        const h = T.C.entities.vehicles.get(T.stage.id) || T.vehicle(T.MOUNT.HORSE);
        return T.chase('horse', h.pos, h.yaw, { back: -1.6, side: 8, up: 0.8, lookUp: 1.55, ahead: 0.6, fov: 32, stiff: 7, aimStiff: 12 });
      },
    },
    {
      // out of town: the buggy with the crate, low and alongside
      id: 'ride', beats: 2, listener: 'camera',
      async setup(T) {
        const g = await session(T, 21);
        T.C.net.act('skipIntro');
        await T.ffUntil(() => g.phase === 'trail' && g.sub === 'travel' && g.buggy.s.p[0] < -140 && Math.hypot(g.buggy.s.v[0], g.buggy.s.v[2]) > 5, 200, 'the buggy out of town');
        T.puppet = true; T.time('morning');
      },
      camera(T, t) {
        const v = T.vehicle(T.MOUNT.BUGGY);
        return T.chase('bug', v.pos, v.yaw, { back: -7.5 + t * 1.2, side: 3.4, up: 0.7, lookUp: 1.0, ahead: -4, fov: 40, stiff: 3, aimStiff: 7 });
      },
    },
    {
      // the game's own screen from here. Painted to the ground and carrying an egg across a
      // sentry's sweep: the coat hides the rider, nothing hides the egg.
      id: 'spotted', beats: 4, listener: 'camera',
      async setup(T) {
        await toRaid(T, 21, 6);
        const g = T.g, me = T.me, C0 = { x: -429, z: 134 };
        const bird = nearestBird(g, -414, 139);
        let egg = null, bd = 1e9;
        for (const e of g.eggs.values()) { const d = Math.hypot(e.x - C0.x, e.z - C0.z); if (e.state === 0 && d < bd) { bd = d; egg = e; } }
        me.hidden = 99;
        T.place(me, egg.x - 1.0, egg.z - 0.35, Math.atan2(1.0, 0.35));
        T.inputHook = (inp) => { inp.mx = 0; inp.mz = 0; inp.b = T.BTN.INTERACT; };
        await T.until(() => me.carry.length > 0, 120, 'the egg');
        const a = bird.home.yaw - bird.home.arc + 0.32, P = { x: bird.x + Math.sin(a) * 9, z: bird.z + Math.cos(a) * 9 };
        T.place(me, P.x, P.z, a + Math.PI * 0.62);
        T.inputHook = (inp) => { inp.mx = 0; inp.mz = 0; inp.b = me.paint && me.painting === 0 ? 0 : T.BTN.PAINT; };
        await T.until(() => !!me.paint, 120, 'the coat');
        T.inputHook = (inp) => { inp.mx = 0; inp.mz = 0; inp.b = 0; };
        bird.phase = Math.PI - Math.asin(0.3);
        bird.head = bird.home.yaw + bird.home.arc * Math.pow(0.3, 0.55);
        me.hidden = 0;
        for (const b of g.birds) b.meters.delete(me.id);
        const ex = Math.sin(a + Math.PI * 0.62), ez = Math.cos(a + Math.PI * 0.62);
        T.inputHook = (inp) => { inp.b = T.BTN.SNEAK; inp.mx = ex * 0.45; inp.mz = ez * 0.45; };
        // into the sweep, undrawn, so the sentry turns on us a beat and a half in
        await T.wait(0.85);
        T.stage = { alarm: -1, bird };
      },
      frame(T, t) {
        const g = T.g, st = T.stage;
        if (st.alarm < 0 && g.sub === 'busted') {
          st.alarm = t; T.marks.busted = t;
          T.note('busted at', t.toFixed(2));
          T.slam('\u2026OR DO.', t + 0.12, beats(4), { at: '22%', size: 5.4, tilt: -2 });
        }
      },
      cards(T) { T.slam('DON\u2019T GET SPOTTED.', 0, 1.35, { at: '22%', size: 4.6, fout: 0.06 }); },
      camera(T, t) {
        // low behind the sentry's shoulder: its head in the near corner, us out in the open beyond
        const st = T.stage, bv = T.C.entities.birds.get(st.bird.id), mv = T.view(T.C.state.myId);
        const Bp = bv ? bv.pos : { x: st.bird.x, y: T.ground(st.bird.x, st.bird.z), z: st.bird.z }, M = mv.pos;
        const dx = M.x - Bp.x, dz = M.z - Bp.z, d = Math.hypot(dx, dz) || 1, ux = dx / d, uz = dz / d, px = uz, pz = -ux;
        const k = T.smooth(t / beats(4)), back = 2.4 - 0.4 * k, side = -1.0;
        const cx = Bp.x - ux * back + px * side, cz = Bp.z - uz * back + pz * side;
        const cy = Math.max(Bp.y + 1.05, T.ground(cx, cz) + 0.6);
        const ax = Bp.x + ux * d * 0.86, az = Bp.z + uz * d * 0.86;
        return { p: [cx, cy, cz], at: [ax, Bp.y * 0.2 + (M.y + 0.7) * 0.8, az], fov: 27 - 4 * k };
      },
    },
    {
      // the alarm becomes a showdown: the game's own title card
      id: 'showdown', beats: 2, listener: 'game',
      async setup(T) {
        const g = T.g;
        if (!(g && g.phase === 'raid' && g.sub === 'busted')) throw new Error('showdown follows spotted');
        T.hudShot(true);
        T.C.camera.zoom = 1;
        await T.until(() => g.phase === 'showdown', 400, 'the showdown');
        await T.wait(0.35);
      },
    },
    {
      // the thick of the fight, wide and high: the Mule slams the knot of magpies
      id: 'brawl', beats: 2, listener: 'camera',
      async setup(T) {
        const g = T.g, me = T.me;
        if (!(g && g.phase === 'showdown')) throw new Error('brawl follows showdown');
        T.puppet = true;
        const live = () => g.birds.filter((b) => b.state !== 12);
        await T.ffUntil(() => g.subT > 9 && live().length >= 8, 40, 'the thick of the fight');
        const L = live();
        let K = L[0], best = -1;
        for (const b of L) { const n = L.filter((o) => Math.hypot(o.x - b.x, o.z - b.z) < 9).length; if (n > best) { best = n; K = b; } }
        const bug = g.buggy.s.p, d = Math.hypot(bug[0] - K.x, bug[2] - K.z), ux = (bug[0] - K.x) / d, uz = (bug[2] - K.z) / d, px = uz, pz = -ux;
        const at = (a, b) => ({ x: K.x + ux * a + px * b, z: K.z + uz * a + pz * b });
        const face = (q) => Math.atan2(K.x - q.x, K.z - q.z);
        const put = (id, q) => T.place(g.players.get(id), q.x, q.z, face(q));
        for (const p of g.list()) p.superCharge = 0;
        put('bot2', at(2.2, 0.8)); put(me.id, at(11, -2.5)); put('bot7', at(7.5, 3.0));
        put('bot1', at(6.5, 5.0)); put('bot4', at(8.5, 1.2)); put('bot6', at(9.5, 4.2));
        T.hands(me.id, (inp) => { inp.mx = 0; inp.mz = 0; });
        await T.wait(0.2);
        const cx = K.x + ux * 5, cz = K.z + uz * 5, wx = px < 0 ? px : -px, wz = px < 0 ? pz : -pz;
        T.stage = { K: { x: K.x, z: K.z }, c: { x: cx, z: cz }, a0: Math.atan2(wx, wz), fired: false };
        T.note('knot', best, 'birds live', L.length);
      },
      frame(T, t) {
        const st = T.stage, g = T.g;
        if (!st.fired && t >= 0.08) {
          st.fired = true;
          const p = g.players.get('bot2');
          p.superCharge = 1;
          let n = 0;
          T.hands('bot2', (inp) => { if (n++ < 6) inp.b |= T.BTN.SUPER; });
        }
      },
      camera(T, t) {
        const { c, a0 } = T.stage, y = T.ground(c.x, c.z), k = T.smooth(t / beats(2));
        const a = a0 - 0.12 + 0.2 * k, r = 12.5 - 1.5 * k;
        return { p: [c.x + Math.sin(a) * r, y + 6.5 - 0.8 * k, c.z + Math.cos(a) * r], at: [c.x, y + 0.6, c.z], fov: 48 };
      },
    },
    {
      // the Lookout's Quick Draw, from the game's own camera, in the game's own slow motion
      id: 'quickdraw', beats: 4, listener: 'camera',
      async setup(T) {
        const g = T.g, me = T.me;
        if (!(g && g.phase === 'showdown')) throw new Error('quickdraw follows brawl');
        me.superCharge = 1;
        // aim at the nearest four birds still up: the ones the draw will mark
        const L = g.birds.filter((b) => b.state !== 12 && !g.world.sightBlocked(me.body.x, me.body.z, b.x, b.z))
          .sort((a, b) => Math.hypot(a.x - me.body.x, a.z - me.body.z) - Math.hypot(b.x - me.body.x, b.z - me.body.z)).slice(0, 4);
        if (!L.length) throw new Error('no bird in sight to draw on');
        const aim = { x: L.reduce((q, b) => q + b.x, 0) / L.length, z: L.reduce((q, b) => q + b.z, 0) / L.length };
        T.stage = { fired: false, aim };
        T.note('drawing on', L.length, 'at', Math.hypot(aim.x - me.body.x, aim.z - me.body.z).toFixed(1), 'm');
      },
      camera(T, t) {
        const { aim } = T.stage, P = T.view(T.C.state.myId).pos, k = T.smooth(t / beats(4));
        const dx = aim.x - P.x, dz = aim.z - P.z, d = Math.hypot(dx, dz) || 1, ux = dx / d, uz = dz / d, px = uz, pz = -ux;
        // over Tex's shoulder; on the draw the lens snaps in past him onto the birds
        const z = T.ease(Math.min(1, Math.max(0, (t - 0.1) / 0.35)));
        const back = 2.6 - 0.4 * k, side = 1.35;
        return { p: [P.x - ux * back + px * side, P.y + 1.75, P.z - uz * back + pz * side], at: [aim.x, T.ground(aim.x, aim.z) + 0.8, aim.z], fov: 40 - 14 * z };
      },
      frame(T, t) {
        const st = T.stage;
        if (!st.fired && t >= 0.1) {
          st.fired = true; T.marks.draw = t;
          let n = 0;
          T.hands(T.me.id, (inp) => { inp.mx = 0; inp.mz = 0; if (n++ < 6) inp.b |= T.BTN.SUPER; });
        }
        if (Math.abs(t - 1.2) < 0.017) T.note('quick', JSON.stringify(T.me.quick), 'slow', T.g.slowT.toFixed(2));
      },
      cards(T) { T.slam('SHOOT FIRST.', 0, beats(4), { at: '18%', size: 5.2 }); },
    },
    {
      // An egg thrown to nobody in particular, in slow motion, all the way down
      id: 'toss', beats: 8, listener: 'camera',
      async setup(T) {
        await toRaid(T, 21, 2);
        T.hideMe = true; T.cones = false;
        const g = T.g, p = g.players.get('bot2');
        let egg = null;
        for (const e of g.eggs.values()) if (e.state === 0 && e.kind !== 1) { egg = e; break; }
        p.hidden = 99;
        T.place(p, egg.x - 0.9, egg.z, Math.PI / 2);
        T.hands('bot2', (inp) => { inp.mx = 0; inp.mz = 0; inp.b = T.BTN.INTERACT; });
        await T.until(() => p.carry.length > 0, 160, 'the egg in hand');
        // out onto open ground, clear of everyone, facing down the open side
        let spot = null;
        for (let k = 0; k < 24 && !spot; k++) {
          const a = (k / 24) * Math.PI * 2, x = egg.x + Math.sin(a) * 14, z = egg.z + Math.cos(a) * 14;
          let ok = !g.world.resolveCircle({ x, z }, 1).hit;
          for (let s = 1; s <= 8 && ok; s++) { const q = g.world.resolveCircle({ x: x + Math.sin(a) * s, z: z + Math.cos(a) * s }, 0.6); if (q.hit || g.world.waterDepthAt(q.x, q.z) > 0) ok = false; }
          if (ok && Math.min(...g.list().filter((o) => o !== p).map((o) => Math.hypot(o.body.x - x, o.body.z - z))) > 10) spot = { x, z, a };
        }
        if (!spot) throw new Error('nowhere open to throw from');
        T.place(p, spot.x, spot.z, spot.a);
        // seen, solid, and the birds look the other way
        p.hidden = 0;
        T.botHook = (game) => { for (const b of game.birds) b.meters.delete('bot2'); };
        const ax = spot.x + Math.sin(spot.a) * 8, az = spot.z + Math.cos(spot.a) * 8;
        T.hands('bot2', (inp) => { inp.mx = 0; inp.mz = 0; inp.b = 0; inp.ax = ax; inp.az = az; });
        await T.wait(0.3);
        T.stage = { spot, egg: p.carry[p.carry.length - 1], tossed: -1, smash: -1, land: { x: spot.x + Math.sin(spot.a) * 4.2, z: spot.z + Math.cos(spot.a) * 4.2 } };
        T.time('dusk');
      },
      frame(T, t) {
        const g = T.g, st = T.stage, e = g.eggs.get(st.egg);
        if (st.tossed < 0 && t >= 0.22) {
          st.tossed = t; T.marks.toss = t; say(T, 'bot2', 'toss');
          // an egg that had already taken a knock today: this landing finishes it (yolk, not a hairline)
          if (e) e.hp = 1;
        }
        if (st.tossed >= 0 && st.smash < 0 && T.saw('eggSmash')) {
          st.smash = t; T.marks.smash = t; T.shake(0.45);
          T.note('smash at', t.toFixed(2), 'state', e.state, 'hp', e.hp);
          T.slam('DON\u2019T DROP THE EGGS.', t, beats(8) - 0.3, { at: '24%', size: 5.6, tilt: -2 });
        }
        T.fade(T.smooth((t - (beats(8) - 0.45)) / 0.4));
      },
      speed(T, t) {
        const st = T.stage;
        if (st.smash >= 0) return T.ramp(t - st.smash, [[0, 0.35], [0.6, 0.6]]);
        return st.tossed >= 0 ? 0.36 : 1;
      },
      cards(T) { T.slam('AND WHATEVER YOU DO\u2026', 0, 1.9, { at: '84%', size: 4.4, fout: 0.05 }); },
      camera(T, t) {
        // the whole throw from the side: thrower, arc and landing in one frame, the aim drawn
        // half way to the egg so it never leaves the frame; after the smash, in on the yolk
        const st = T.stage, { spot, land } = st, y = T.ground(land.x, land.z), a = spot.a;
        const fx = Math.sin(a), fz = Math.cos(a), px = Math.cos(a), pz = -Math.sin(a);
        const mx = (spot.x + land.x) / 2, mz = (spot.z + land.z) / 2;
        const ev = T.C.entities.eggs.get(st.egg), E = ev && ev.pos;
        let tx = spot.x + fx * 1.2, ty = y + 1.5, tz = spot.z + fz * 1.2;
        if (st.smash >= 0) { tx = land.x; ty = y + 0.45; tz = land.z; }
        else if (st.tossed >= 0 && E) { tx = (mx + E.x) / 2; ty = (y + 1.3 + E.y) / 2; tz = (mz + E.z) / 2; }
        const c = st.cam || (st.cam = { x: tx, y: ty, z: tz, t });
        const r = 1 - Math.exp(-Math.max(0, t - c.t) * 7);
        c.x += (tx - c.x) * r; c.y += (ty - c.y) * r; c.z += (tz - c.z) * r; c.t = t;
        const u = st.smash < 0 ? 0 : T.smooth((t - st.smash) / 1.1), side = 6.2 - 1.8 * u;
        return { p: [mx + px * side + fx * (0.3 + 0.9 * u), y + 1.05 - 0.3 * u, mz + pz * side + fz * (0.3 + 0.9 * u)], at: [c.x, c.y, c.z], fov: 42 - 6 * u };
      },
    },

    // ================================================================ TWIST (bars 21-26)
    {
      // a beat of black, and one line
      id: 'black1', beats: 4, listener: 'camera',
      async setup(T) { if (!T.g) await session(T, 21); },
      start(T) { T.fade(1); T.rec.on = false; },
      cards(T) { T.caption('One of you\u2026', 0.4, beats(4) - 0.05, { size: 4.2, at: 'mid', fin: 0.35, fout: 0.15 }); },
      camera() { return { p: [0, 200, 0], at: [0, 0, 1], fov: 50 }; },
    },
    {
      // the card one rider in eight is dealt. This time it is ours.
      id: 'secret', beats: 4, listener: 'game',
      async setup(T) {
        const g = await session(T, 21);
        T.dbg('cuckoo');
        await T.wait(0.2);
        g.emit('role', { role: T.me.role, cuckoo: 1, posse: g.players.size }, { to: T.me.id });
        await T.wait(0.3);
        T.C.settings.tips = false; T.C.ui.hints.clear(); T.ui(true);
        g.usedPolls.push(...['brakes-or-map', 'paint-or-tongue', 'noon-or-night', 'many-or-padded', 'fakes-or-vote']);
      },
      frame(T, t) {
        const st = T.stage || (T.stage = {});
        if (!st.o) {
          // the Cuckoo's half of the card, its heading near the top, centred and filling the frame
          const col = document.querySelector('.rolecard .cols > div:last-child'), h = col && col.querySelector('h2'), S = 2.2;
          const rc = col && col.getBoundingClientRect(), rh = h && h.getBoundingClientRect();
          if (rc && rh) {
            const cx = ((rc.left + rc.width / 2) / innerWidth) * 100, hy = ((rh.top + rh.height / 2) / innerHeight) * 100;
            st.o = [(cx * S - 50) / (S - 1), (hy * S - 22) / (S - 1), S];
          } else st.o = [70, 10, 1.8];
          T.note('card column at', rc ? `${(rc.left / innerWidth * 100).toFixed(0)}-${(rc.right / innerWidth * 100).toFixed(0)}%` : 'missing');
        }
        const k = T.ease(Math.min(1, Math.max(0, (t - 0.15) / 1.4)));
        T.uiZoom(1 + (st.o[2] - 1) * k, `${st.o[0].toFixed(1)}%`, `${st.o[1].toFixed(1)}%`);
        for (const n of document.querySelectorAll('.rolecard .cols > div:first-child, .rolecard > .row')) n.style.opacity = String(1 - 0.9 * k);
        // the secret's first lines stay; the rest of the column dims under the slam
        const col = document.querySelector('.rolecard .cols > div:last-child');
        if (col) [...col.children].slice(3).forEach((n) => { n.style.opacity = String(1 - 0.75 * k); });
      },
      cards(T) { T.slam('\u2026IS A BIRD.', 0, beats(4), { at: '80%', size: 5.2 }); },
    },
    {
      // the Cuckoo alone with the crate: an egg out, a painted stone in
      id: 'swap', beats: 4, listener: 'camera',
      async setup(T) {
        const g = T.g, me = T.me;
        if (!(g && me && me.cuckoo)) throw new Error('swap follows secret');
        T.uiZoom(1);
        T.C.net.act('skipIntro');
        await T.ffUntil(() => g.phase === 'raid' && g.sub === 'sneak', 900, 'the raid');
        await T.ff(3);
        const s = g.buggy.s, yaw = yawOf(s.q), fx = Math.sin(yaw), fz = Math.cos(yaw);
        const tx = s.p[0] - fx * 2.35, tz = s.p[2] - fz * 2.35;
        const n = g.nest, d = Math.hypot(s.p[0] - n.x, s.p[2] - n.z), vx = (s.p[0] - n.x) / d, vz = (s.p[2] - n.z) / d;
        let k = 0;
        for (const p of g.list()) {
          if (p === me || Math.hypot(p.body.x - tx, p.body.z - tz) > 22) continue;
          T.place(p, s.p[0] + vx * 26 + vz * (k - 1) * 3, s.p[2] + vz * 26 - vx * (k - 1) * 3, Math.atan2(-vx, -vz));
          T.hands(p.id, (inp) => { inp.mx = 0; inp.mz = 0; inp.b = 0; });
          k++;
        }
        T.place(me, tx, tz, yaw);
        T.inputHook = (inp) => { inp.mx = 0; inp.mz = 0; inp.b = 0; };
        await T.wait(0.3);
        T.stage = { held: false, yaw };
        T.note('crate', g.crate.count, 'moved', k);
      },
      frame(T, t) {
        const st = T.stage;
        if (!st.held && t >= 0.05) { st.held = true; T.inputHook = (inp) => { inp.mx = 0; inp.mz = 0; inp.b = T.BTN.SWAP; }; }
        if (Math.abs(t - 1.9) < 0.02) T.note('swaps done', T.g.priv.swapsDone || 0);
      },
      cards(T) { T.slam('SWAP THE EGGS.', 0, beats(4), { at: '18%', size: 5.2 }); },
      camera(T, t) {
        // the Cuckoo's face at the crate's corner, from the side away from the lantern: a look in
        // the crate, to anyone watching
        const M = T.view(T.C.state.myId).pos, yaw = T.stage.yaw, k = T.smooth(t / beats(4));
        const fx = Math.sin(yaw), fz = Math.cos(yaw), px = -Math.cos(yaw), pz = Math.sin(yaw);
        const fwd = 1.0 - 0.1 * k, side = 1.75 - 0.35 * k;
        return { p: [M.x + fx * fwd + px * side, M.y + 1.6 - 0.1 * k, M.z + fz * fwd + pz * side], at: [M.x + fx * 0.55, M.y + 1.0, M.z + fz * 0.55], fov: 44 - 4 * k };
      },
    },
    {
      // that night, the count at the fire: egg by egg, until one of them is a painted stone
      id: 'tally', beats: 4, listener: 'game',
      async setup(T) {
        const g = T.g;
        if (!(g && g.phase === 'raid')) throw new Error('tally follows swap');
        T.inputHook = null;
        T.dbg('skip');
        await T.ffUntil(() => g.phase === 'campfire' && g.sub === 'tally', 30, 'the count');
        T.time('campfire');
        const t = g.state.tally, k = t.eggs.findIndex((e) => e[1] === 2);
        // on to a beat and a bit before the stone turns up
        const at = t.lead + Math.max(0, k) * t.per;
        if (at - g.subT > 1.3) await T.ff(at - g.subT - 1.3 - 0.5);
        T.hudShot();
        const fold = document.querySelector('.camp-sheet .fold');
        if (fold && fold.getAttribute('aria-expanded') === 'true') fold.click();
        T.stage = { at, t0: g.subT };
        T.marks.stone = Math.max(0, at - g.subT);
        T.note('fake at', k, 'of', t.eggs.length, 'stone in', (at - g.subT).toFixed(2));
      },
      frame(T, t) {
        // the game's own count, pushed in on until the painted stone fills the frame
        const st = T.stage;
        if (!st.o) {
          const c = document.querySelector('.camp-stage'), r = c && c.getBoundingClientRect(), S = 1.9;
          if (r) { const cx = ((r.left + r.width / 2) / innerWidth) * 100, cy = ((r.top + r.height / 2) / innerHeight) * 100; st.o = [(cx * S - 50) / (S - 1), (cy * S - 55) / (S - 1), S]; }
          else st.o = [50, 50, 1];
        }
        const k = T.ease(Math.min(1, Math.max(0, (t - 0.15) / 1.0)));
        T.uiZoom(1 + (st.o[2] - 1) * k, `${st.o[0].toFixed(1)}%`, `${st.o[1].toFixed(1)}%`);
      },
    },
    {
      // the rider on the next log has had enough of Tex
      id: 'accuse', beats: 4, listener: 'camera',
      async setup(T) {
        const g = T.g;
        if (!(g && g.phase === 'campfire')) throw new Error('accuse follows tally');
        T.ui(false);
        await T.ffUntil(() => g.sub === 'talk', 20, 'the talk');
        T.time('campfire');
        // whoever sits next to Tex: the fire to one side of them, not between
        const seats = g.state.seats || {}, mine = seats[T.me.id];
        const by = Object.entries(seats).filter(([id]) => id !== T.me.id && id.startsWith('bot'))
          .sort((a, b) => Math.min((a[1] - mine + 8) % 8, (mine - a[1] + 8) % 8) - Math.min((b[1] - mine + 8) % 8, (mine - b[1] + 8) % 8));
        const who = by.length ? by[0][0] : 'bot1';
        T.stage = { fired: false, who };
        T.note('accuser', who, 'seat', seats[who], 'next to', mine);
      },
      frame(T, t) {
        const st = T.stage;
        if (!st.fired && t >= 0.2) {
          st.fired = true; T.marks.point = t;
          say(T, st.who, 'emote', { k: 'accuse' });
          say(T, st.who, 'accuse', { target: T.me.id });
        }
      },
      cards(T) { T.slam('POINT FINGERS.', 0, beats(4), { at: '18%', size: 5.2 }); },
      camera(T, t) {
        // over the accuser's shoulder, along the ring of logs at Tex, the fire glowing to one side
        const J = T.view(T.stage.who).pos, X = T.view(T.C.state.myId).pos, c = T.g.state.camp, k = T.smooth(t / beats(4));
        const dx = J.x - X.x, dz = J.z - X.z, d = Math.hypot(dx, dz) || 1, ux = dx / d, uz = dz / d;
        let px = uz, pz = -ux;
        if (px * (J.x - c[0]) + pz * (J.z - c[1]) < 0) { px = -px; pz = -pz; }
        const back = 1.7 - 0.3 * k, side = 0.85;
        return { p: [J.x + ux * back + px * side, J.y + 1.45, J.z + uz * back + pz * side], at: [X.x * 0.85 + J.x * 0.15, X.y + 0.95, X.z * 0.85 + J.z * 0.15], fov: 38 - 4 * k };
      },
    },
    {
      // the vote goes against Tex, and Tex was never a chameleon
      id: 'unmask', beats: 4, listener: 'camera',
      async setup(T) {
        const g = T.g;
        if (!(g && g.phase === 'campfire' && g.sub === 'vote')) throw new Error('unmask follows accuse');
        for (const id of ['bot1', 'bot2', 'bot3', 'bot4', 'bot5', 'bot6']) say(T, id, 'vote', { yes: 1 });
        T.C.net.act('vote', { yes: 0 });
        await T.wait(0.2);
        T.stage = { cast: false, verdict: -1 };
      },
      frame(T, t) {
        const st = T.stage, g = T.g;
        if (!st.cast && t >= 0.3) { st.cast = true; say(T, 'bot7', 'vote', { yes: 1 }); }
        if (st.verdict < 0 && g.sub === 'verdict') { st.verdict = t; T.marks.unmask = t; T.shake(0.35); T.note('verdict at', t.toFixed(2), JSON.stringify(g.state.verdict)); }
      },
      cards(T) { T.slam('TRUST NOBODY.', 1.0, beats(4), { at: '18%', size: 5.4 }); },
      camera(T, t) {
        const X = T.view(T.C.state.myId).pos, c = T.g.state.camp, k = T.smooth(t / beats(4));
        const dx = c[0] - X.x, dz = c[1] - X.z, d = Math.hypot(dx, dz), ux = dx / d, uz = dz / d, px = uz, pz = -ux;
        const r = 2.7 - 0.6 * k;
        return { p: [X.x + ux * r + px * 0.5, X.y + 1.0, X.z + uz * r + pz * 0.5], at: [X.x, X.y + 0.75, X.z], fov: 36 - 3 * k };
      },
    },

    // ================================================================ CLIMAX (bars 27-34)
    {
      // the third evening: Don Gallo asleep behind the Golden Egg on its dais
      id: 'roost', beats: 4, listener: 'camera',
      async setup(T) {
        const g = await session(T, 21);
        T.C.net.act('skipIntro');
        await T.ffUntil(() => g.phase === 'trail', 60, 'the trail');
        T.dbg('day', { n: 3 });
        await T.ffUntil(() => g.phase === 'boss' && g.sub === 'sneak', 900, 'the Roost');
        const b = g.birds.find((x) => x.kind === 'boss');
        let e = null;
        for (const x of g.eggs.values()) if (x.kind === 1) e = x;
        T.stage = { B: { x: b.x, z: b.z, yaw: b.yaw }, E: { x: e.x, y: e.y, z: e.z } };
        T.hideMe = true; T.time('dusk');
      },
      cards(T) { T.slam([['THREE DAYS.', 0], ['ONE GOLDEN EGG.', beats(2)]], 0, beats(4), { at: '18%', size: 3.7 }); },
      camera(T, t) {
        const { B, E } = T.stage, fx = Math.sin(B.yaw), fz = Math.cos(B.yaw), rx = fz, rz = -fx, k = T.smooth(t / beats(4));
        const d = 3.3 + 0.4 * k, side = -2.4 + 0.8 * k, ay = E.y + 0.35 + 0.6 * k;
        return { p: [E.x + fx * d + rx * side, E.y + 0.55 + 0.2 * k, E.z + fz * d + rz * side], at: [T.lerp(E.x, B.x, 0.35 + 0.2 * k), ay, T.lerp(E.z, B.z, 0.35 + 0.2 * k)], fov: 44 };
      },
    },
    {
      // the posse creeps up; somebody is seen; he wakes
      id: 'gallo', beats: 4, listener: 'camera',
      async setup(T) {
        const g = T.g;
        if (!(g && g.phase === 'boss' && g.sub === 'sneak')) throw new Error('gallo follows roost');
        const b = g.birds.find((x) => x.kind === 'boss');
        const nearest = () => Math.min(...g.list().filter((p) => p.team === 'posse').map((p) => Math.hypot(p.body.x - b.x, p.body.z - b.z)));
        await T.ffUntil(() => nearest() < 30 || g.sub !== 'sneak', 90, 'the posse close');
        if (g.sub !== 'sneak') throw new Error('the ambush came early');
        T.hideMe = true; T.time('dusk');
        T.stage = { B: { x: b.x, z: b.z, yaw: b.yaw }, woke: false };
      },
      frame(T, t) { if (!T.stage.woke && t >= 0.15) { T.stage.woke = true; T.marks.wake = t; T.dbg('skip'); } },
      cards(T) { T.slam('ONE VERY ANGRY ROOSTER.', 0.5, beats(4), { at: '80%', size: 4.0 }); },
      camera(T, t) {
        const { B } = T.stage, fx = Math.sin(B.yaw), fz = Math.cos(B.yaw), rx = fz, rz = -fx, y = T.ground(B.x, B.z), k = T.smooth(t / beats(4));
        const v = [...T.C.entities.birds.values()].find((x) => x.kind === 'boss'), bp = v ? v.pos : { x: B.x, z: B.z };
        const s = T.camState.gallo || (T.camState.gallo = { x: bp.x, z: bp.z });
        s.x = T.lerp(s.x, bp.x, 0.08); s.z = T.lerp(s.z, bp.z, 0.08);
        const d = 8.2 + 0.8 * k, side = -3.6 + 0.5 * k;
        return { p: [B.x + fx * d + rx * side, y + 0.9, B.z + fz * d + rz * side], at: [s.x, y + 2.9 + 0.2 * k, s.z], fov: 46 };
      },
    },
    {
      // the fight: his glare sweeps the floor like a searchlight
      id: 'glare', beats: 4, listener: 'camera',
      async setup(T) {
        const g = T.g;
        if (!(g && g.phase === 'boss')) throw new Error('glare follows gallo');
        await T.ffUntil(() => g.sub === 'fight' && g.subT > 5, 20, 'the fight');
        T.dbg('bosshp', { f: 0.6 });
        T.dbg('act', { n: 'glare' });
        const b = g.birds.find((x) => x.kind === 'boss');
        await T.until(() => b.boss.act === 'glare', 240, 'the glare');
        await T.wait(0.4);
        T.hideMe = false; T.time('dusk');
        T.stage = { b };
      },
      camera(T, t) {
        const b = T.stage.b, a = b.boss.ang, y = T.ground(b.x, b.z), k = T.smooth(t / beats(4));
        return T.chase('glare', { x: b.x, y, z: b.z }, a, { back: 12 - 2 * k, up: 10 - 1.5 * k, side: 3, lookUp: 0, ahead: 12, fov: 50, stiff: 1.6, aimStiff: 1.8 });
      },
    },
    {
      // he leaps and comes down on the floor: the shock rolls out at the lens
      id: 'stomp', beats: 4, listener: 'camera',
      async setup(T) {
        const g = T.g;
        if (!(g && g.phase === 'boss' && g.sub === 'fight')) throw new Error('stomp follows glare');
        const b = g.birds.find((x) => x.kind === 'boss');
        await T.ffUntil(() => b.boss.act === 'idle' || b.boss.act === 'chase', 12, 'the glare to end');
        // he only leaps in the last third of the fight: take him there. The new phase starts with
        // a roar that throws everyone back and calls up his gang, then the forced leap.
        T.dbg('bosshp', { f: 0.3 });
        T.dbg('act', { n: 'slam' });
        await T.until(() => b.boss.act === 'slam', 300, 'the slam');
        T.stage = { b, hit: -1, a: Math.atan2(b.x - g.buggy.s.p[0], b.z - g.buggy.s.p[2]) };
        T.time('dusk');
        T.note('slam from', b.x.toFixed(0), b.z.toFixed(0));
      },
      frame(T, t) {
        const st = T.stage;
        if (st.hit < 0 && T.saw('bossSlam')) { st.hit = t; T.marks.slam = t; T.note('slam at', t.toFixed(2)); }
      },
      speed(T, t) { const st = T.stage; return st.hit >= 0 ? T.ramp(t - st.hit, [[0, 0.3], [0.9, 0.3], [1.3, 1]]) : 1; },
      camera(T, t) {
        const { b, a } = T.stage, v = [...T.C.entities.birds.values()].find((x) => x.kind === 'boss'), bp = v ? v.pos : { x: b.x, y: T.ground(b.x, b.z), z: b.z };
        const s = T.camState.stomp || (T.camState.stomp = { x: bp.x, z: bp.z, y: bp.y });
        s.x = T.lerp(s.x, bp.x, 0.1); s.z = T.lerp(s.z, bp.z, 0.1); s.y = T.lerp(s.y, bp.y, 0.1);
        const r = 13, gy = T.ground(s.x + Math.sin(a + 0.3) * r, s.z + Math.cos(a + 0.3) * r);
        return { p: [s.x - Math.sin(a + 0.3) * r, gy + 0.8, s.z - Math.cos(a + 0.3) * r], at: [s.x, s.y + 2.6, s.z], fov: 50 };
      },
    },
    {
      // down he goes, in a storm of red feathers
      id: 'bossdown', beats: 4, listener: 'camera',
      async setup(T) {
        const g = T.g;
        if (!(g && g.phase === 'boss')) throw new Error('bossdown follows stomp');
        const b = g.birds.find((x) => x.kind === 'boss');
        await T.ffUntil(() => b.boss.act !== 'slam', 6, 'the slam to finish');
        T.stage = { b, down: -1, fired: false };
        T.time('dusk');
      },
      frame(T, t) {
        const st = T.stage;
        if (!st.fired && t >= 0.3) { st.fired = true; T.dbg('skip'); }
        if (st.down < 0 && T.saw('bossDown')) { st.down = t; T.marks.down = t; T.flash(0.35); T.note('down at', t.toFixed(2)); }
        if (st.down >= 0) T.flash(0.35 * Math.max(0, 1 - (t - st.down) / 0.2));
      },
      speed(T, t) { const st = T.stage; return st.down >= 0 ? T.ramp(t - st.down, [[0, 0.25], [1.1, 0.25], [1.6, 0.8]]) : 1; },
      camera(T, t) {
        const b = T.stage.b, v = [...T.C.entities.birds.values()].find((x) => x.kind === 'boss'), bp = v ? v.pos : { x: b.x, y: T.ground(b.x, b.z), z: b.z };
        const s = T.camState.down || (T.camState.down = { x: bp.x, z: bp.z, y: bp.y, a: b.yaw });
        s.x = T.lerp(s.x, bp.x, 0.1); s.z = T.lerp(s.z, bp.z, 0.1); s.y = T.lerp(s.y, bp.y, 0.1);
        const k = T.smooth(t / beats(4)), a = s.a + 0.4 + 0.5 * k, r = 9.5 - 1.5 * k;
        return { p: [s.x + Math.sin(a) * r, s.y + 2.2, s.z + Math.cos(a) * r], at: [s.x, s.y + 2.0, s.z], fov: 46 };
      },
    },
    {
      // the egg aboard, the plane down Skyhook Strip into the sun
      id: 'takeoff', beats: 4, listener: 'camera',
      async setup(T) {
        const g = T.g;
        if (!(g && (g.phase === 'boss' || g.phase === 'getaway'))) throw new Error('takeoff follows bossdown');
        if (g.phase === 'boss') T.dbg('skip');
        await T.ffUntil(() => g.phase === 'getaway', 30, 'the getaway');
        const pl = g.plane;
        await T.ffUntil(() => Math.hypot(pl.s.v[0], pl.s.v[2]) > 14, 150, 'the plane rolling');
        T.hideMe = false; T.time('sunset');
        const p = pl.s.p, v = pl.s.v, sp = Math.hypot(v[0], v[2]), hx = v[0] / sp, hz = v[2] / sp;
        const C = { x: p[0] + hx * 22 - hz * 5, z: p[2] + hz * 22 + hx * 5 };
        T.stage = { C };
      },
      camera(T, t) {
        const { C } = T.stage, v = T.vehicle(T.MOUNT.PLANE), y = T.ground(C.x, C.z), s = T.camState.pan || (T.camState.pan = {});
        const want = [v.pos.x, v.pos.y + 1.0, v.pos.z];
        s.at = s.at ? T.v3(s.at, want, 1 - Math.exp(-8 / T.fps)) : want;
        return { p: [C.x, y + 0.9, C.z], at: s.at, fov: 48 };
      },
    },
    {
      // off the end of the plateau and out over the gulch, the sun dead ahead
      id: 'rim', beats: 8, listener: 'camera',
      async setup(T) {
        const g = T.g;
        if (!(g && g.phase === 'getaway')) throw new Error('rim follows takeoff');
        const pl = g.plane, agl = () => pl.s.p[1] - g.world.heightAt(pl.s.p[0], pl.s.p[2]);
        // the bots' pilot sometimes skims the plateau: this one holds the nose up at full throttle
        // on its heading until it is well clear, then levels out
        const pilot = pl.seats[0];
        if (pilot) T.hands(pilot, (inp) => { const want = agl() < 40 ? 0.22 : 0.04; inp.b |= T.BTN.SPRINT; inp.mx = 0; inp.mz = -T.clamp((want - pl.s.pitch) * 4, -1, 1); });
        let top = 0;
        try {
          await T.ffUntil(() => { top = Math.max(top, agl()); return agl() > 28; }, 40, 'the plane climbing to the edge');
        } catch (err) {
          throw new Error(`${err.message} | plane ${pl.s.p.map((x) => x.toFixed(0)).join(',')} v ${pl.s.v.map((x) => x.toFixed(1)).join(',')} agl ${agl().toFixed(1)} top ${top.toFixed(1)} seats ${JSON.stringify(pl.seats)} sub ${g.sub} phase ${g.phase} egg ${JSON.stringify([...g.eggs.values()].filter((e) => e.kind === 1).map((e) => [e.state, e.holder ?? null]))}`);
        }
        T.hideMe = false; T.time('sunset');
      },
      camera(T, t) {
        const v = T.vehicle(T.MOUNT.PLANE), k = T.smooth(t / beats(8));
        return T.chase('rim', v.pos, v.yaw, { back: 14 + 6 * k, up: 3.5 + 3.5 * k, side: -5, lookUp: -2, ahead: 40, fov: 50, stiff: 2.4, aimStiff: 3 });
      },
    },

    // ================================================================ TITLE (bars 35-36)
    {
      // the plane a speck in the sunset, and the name slammed on
      id: 'title', beats: 8, listener: 'camera',
      async setup(T) {
        const g = T.g;
        if (!(g && g.plane)) throw new Error('title follows rim');
        await T.ff(1.0);
        const v = T.vehicle(T.MOUNT.PLANE);
        T.stage = { p: [v.pos.x + 95, v.pos.y + 6, v.pos.z - 30] };
        T.time('sunset');
      },
      cards(T) { T.endcard({ line: 'A western heist for 4\u20138 friends', stagger: 0.5, fout: 0.25 }, 0, beats(8)); },
      start(T) { T.flash(0.6); },
      frame(T, t) { T.flash(0.6 * Math.max(0, 1 - t / 0.25)); T.fade(0.5 * T.smooth(t / 0.5)); },
      camera(T) {
        const v = T.vehicle(T.MOUNT.PLANE), p = T.stage.p;
        return { p, at: [v.pos.x, v.pos.y + 4, v.pos.z], fov: 46 };
      },
    },

    // ================================================================ BUTTON (bars 37-38)
    {
      // back to the frozen buggy from the opening: it lets go
      id: 'button', beats: 8, listener: 'camera',
      async setup(T) {
        const g = await stageJump(T);
        const st = { c0: g.crate.cracksToday, air: -1, vAir: 0, land: -1, frozenFor: 0 };
        // the leap again, drawn but not kept, to the moment the opening froze on
        const ms = window.__trFreezeMs || 300;
        await T.until(() => { const s = g.buggy.s; if (st.vAir === 0 && s.air > 0.05 && gapUnder(g) > 1.2) st.vAir = T.vt.now; return st.vAir > 0 && T.vt.now - st.vAir >= ms - 1; }, 400, 'the leap');
        const v = T.vehicle(T.MOUNT.BUGGY);
        st.at = [v.pos.x, v.pos.y + 0.7, v.pos.z]; st.yaw = v.yaw;
        st.n0 = g.crate.count;
        T.stage = st;
        T.note('frozen again', 'gap', gapUnder(g).toFixed(1), 'crate', g.crate.count);
      },
      frame(T, t) {
        const g = T.g, st = T.stage;
        // the grade the opening left it in, back to colour as it lets go
        const u = 1 - T.smooth((t - 0.35) / 0.3);
        T.look({ sat: 1 - 0.5 * u, sepia: 0.28 * u, con: 1 + 0.08 * u, bri: 1 - 0.04 * u });
        if (st.land < 0 && t > 0.5 && (g.crate.cracksToday > st.c0 || g.buggy.overT > 0 || g.buggy.s.air <= 0)) {
          st.land = t; T.marks.land = t; T.shake(0.9);
          T.note('landed at', t.toFixed(2), 'cracked', g.crate.cracksToday - st.c0, 'over', g.buggy.overT > 0);
          T.slam('EGGS ARE FRAGILE.', Math.max(t + 0.15, 2.0), beats(8) - 0.2, { at: '20%', size: 5.6 });
        }
      },
      speed(T, t) { return t < 0.5 ? 0 : T.ramp(t - 0.5, [[0, 0.3], [0.4, 1]]); },
      camera(T, t) {
        const st = T.stage, c = st.at, v = T.vehicle(T.MOUNT.BUGGY);
        const hero = heroCam(c, st.yaw, 1);
        // hold the hero angle while it is frozen, then fall with them: the same offset from the
        // buggy, kept off the ground, so the landing comes up at the lens
        const off = [hero.p[0] - c[0], hero.p[1] - c[1], hero.p[2] - c[2]];
        const s = T.camState.btn || (T.camState.btn = { at: hero.at.slice(), p: hero.p.slice() });
        if (t >= 0.5) {
          const want = [v.pos.x + off[0] * 1.15, 0, v.pos.z + off[2] * 1.15];
          want[1] = Math.max(T.ground(want[0], want[2]) + 1.4, v.pos.y + 0.7 + off[1] * 0.6);
          s.p = T.v3(s.p, want, 1 - Math.exp(-7 / T.fps));
          s.at = T.v3(s.at, [v.pos.x, v.pos.y + 0.6, v.pos.z], 1 - Math.exp(-8 / T.fps));
        }
        return { p: s.p, at: s.at, fov: T.lerp(40, 46, T.smooth((t - 0.5) / 1.2)) };
      },
    },

    // ================================================================ END (bars 39-40)
    {
      id: 'endcard', beats: 8, listener: 'camera',
      async setup(T) {
        await session(T, 21);
        T.hideMe = true; T.time('campfire');
      },
      cards(T) {
        T.endcard({ line: 'A western heist for 4\u20138 friends', cta: 'PLAY FREE IN YOUR BROWSER', url: 'chroma-gulch.onrender.com', foot: '4\u20138 players \u00b7 or ride solo with bots', stagger: 0.18, fout: 0.4 }, 0.1, beats(8));
      },
      frame(T, t) { T.look({ bri: 0.45, sat: 0.85 }); T.fade(T.smooth((t - (beats(8) - 0.45)) / 0.45)); },
      camera(T, t) {
        const c = T.C.world.townCamp, y = T.ground(c.x, c.z), a = 0.6 + 0.25 * (t / beats(8)), r = 8.5;
        return { p: [c.x + Math.sin(a) * r, y + 2.2, c.z + Math.cos(a) * r], at: [c.x, y + 0.8, c.z], fov: 44 };
      },
    },
  ];
  for (const s of window.__trShots) if (s.beats && !s.dur) s.dur = beats(s.beats);
})();
