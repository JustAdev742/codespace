// The trailer, shot by shot, in the order it plays. Each shot sets up its own moment of a real
// session (a fixed seed, bots for the posse, fast-forwarded to the moment), then says where the
// camera is and what is written on screen. See stage.js for the helpers (window.__tr).
//
// Every shot is the running game: the valley, the characters, the birds and what they do, the
// HUD where it shows, and every sound the game asked for. Staged means placed, as on a film set:
// the camera, the time of day, where a rider stands, now and then a bot's hands (drive into that
// rock). Nothing is drawn in afterwards but the words.
(() => {
  const POSSE = ['eyes', 'tongue', 'tail', 'scales', 'tongue', 'tail', 'eyes', 'scales'];
  const NAMES = ['Tex', 'Juniper', 'Rusty', 'Marge', 'Slim', 'Biscuit', 'Clementine', 'Pickles'];
  const ROLE = {
    tongue: { color: '#7fc64a', tag: 'The Snatcher', what: 'Snatches an egg without stepping into view.' },
    tail: { color: '#3fa98c', tag: 'The Mule', what: 'Carries two eggs at once. Takes the hits.' },
    eyes: { color: '#c8b63c', tag: 'The Lookout', what: 'Sees exactly where every bird is looking.' },
    scales: { color: '#b56fd0', tag: 'The Painter', what: 'Repaints a partner from a distance.' },
  };
  const session = (T, seed, extra = {}) => T.session({ seed, riders: 8, roles: POSSE, names: NAMES, name: NAMES[0], ...extra });
  const buggyYaw = (q) => Math.atan2(2 * (q[3] * q[1] + q[2] * q[0]), 1 - 2 * (q[0] * q[0] + q[1] * q[1]));
  // a bot's turn at the fire, through the same door a player's click comes in by
  const say = (T, id, a, m = {}) => T.g.handleAction(id, { a, ...m });
  const toRaid = async (T, seed, more = 0) => {
    await session(T, seed);
    T.C.net.act('skipIntro');
    await T.ffUntil(() => T.g.phase === 'raid' && T.g.sub === 'sneak', 900, 'the raid');
    if (more) await T.ff(more);
  };

  // a rider seen close, from the fire's side of the ring: an arc round the face, pushing in
  const closeUp = (role, side) => ({
    id: `meet-${role}`, dur: 2.5, listener: 'camera',
    async setup(T) {
      if (!T.g || T.g.seed !== 21 || T.g.phase !== 'intro') { await session(T, 21); }
      T.hideMe = true; T.time('morning');
    },
    cards(T) { T.nameplate({ name: role.toUpperCase(), tag: ROLE[role].tag, what: ROLE[role].what, color: ROLE[role].color, side, top: '57%' }, 0.25, 2.5); },
    camera(T, t) {
      // the ring faces the fire: the camera stands between, a little off the line of the face
      const p = T.posse().filter((q) => q.role === role)[0], v = T.view(p.id), c = T.C.world.townCamp;
      const dx = c.x - v.pos.x, dz = c.z - v.pos.z, d = Math.hypot(dx, dz), fx = dx / d, fz = dz / d;
      const a = (side === 'left' ? 0.55 : -0.55) + (side === 'left' ? -0.32 : 0.32) * T.ease(t / 2.5);
      const ca = Math.cos(a), sa = Math.sin(a), ux = fx * ca - fz * sa, uz = fx * sa + fz * ca;
      const r = 2.25 - 0.35 * T.ease(t / 2.5), y = v.pos.y;
      // aim beside the face, so the rider stands on the third away from the words
      const cx = v.pos.x + ux * r, cz = v.pos.z + uz * r, lx = -ux, lz = -uz, rx = -lz, rz = lx, k = side === 'left' ? -0.34 : 0.34;
      return { p: [cx, y + 1.05, cz], at: [v.pos.x + rx * k, y + 0.82, v.pos.z + rz * k], fov: 34 };
    },
  });


  window.__trShots = [
    // ------------------------------------------------------------ I. the valley
    {
      id: 'open', dur: 6, listener: 'camera',
      async setup(T) { await session(T, 21); T.hideMe = true; T.time('dawn'); },
      cards(T) { T.caption('Out in the gulch,<br>the birds keep their eggs close.', 1.7, 5.8, { size: 3.1, at: 'low' }); },
      start(T) { T.fade(1); },
      frame(T, t) { T.fade(1 - T.smooth(t / 1.6)); },
      camera(T, t) {
        return T.path([
          { t: 0, p: [-290, 52, 330], at: [30, 34, -300], fov: 54 },
          { t: 6, p: [-262, 62, 286], at: [40, 40, -300], fov: 52 },
        ], t, T.smooth);
      },
    },
    {
      // A sentry at its post, and a chameleon painted into the grass a few strides off its beak,
      // creeping past. The coat goes on out of the bird's sight (a second of the Colour Bomb's
      // cover), so the shot opens on a still, painted chameleon, not a bird that has seen it.
      id: 'nest', dur: 4.6, listener: 'camera',
      async setup(T) {
        await toRaid(T, 21, 2);
        T.hideMe = true; T.cones = false;
        const g = T.g, near = (b) => Math.hypot(b.x + 414, b.z - 139);
        const b = g.birds.reduce((a, x) => (near(x) < near(a) ? x : a));
        const S = { x: b.x - 3.8, z: b.z - 1.6 }, s = g.players.get('bot1');
        s.hidden = 1.3;
        T.place(s, S.x, S.z, Math.PI / 2);
        T.hands('bot1', (inp) => { inp.mx = 0; inp.mz = 0; inp.b = T.BTN.PAINT; });
        await T.ff(1.6);
        for (const x of g.birds) x.meters.delete('bot1');
        // slower than 0.6 m/s a good coat shows nothing at all (Birds.senseIntruders)
        T.hands('bot1', (inp) => { inp.mx = 0.25; inp.mz = 0; inp.b = T.BTN.SNEAK; });
        T.stage = { b, S };
        T.time('dusk');
      },
      cards(T) { T.caption('Not close enough.', 2.0, 4.5, { size: 4.2, at: 'low' }); },
      camera(T, t) {
        const { b, S } = T.stage, by = T.ground(b.x, b.z), k = T.smooth(t / 4.6);
        return { p: [S.x + 1.5 + 0.5 * k, by + 1.75 - 0.15 * k, b.z + 3.4 - 0.25 * k], at: [S.x + 1.8 + 0.45 * k, by + 0.55, S.z + 0.2], fov: 40 };
      },
    },
    // ------------------------------------------------------------ meet the posse
    {
      id: 'posse', dur: 3.2, listener: 'camera',
      async setup(T) { await session(T, 21); T.hideMe = true; T.time('morning'); },
      cards(T) { T.caption('Meet the posse.', 0.5, 3.2, { size: 3.4, at: 'high' }); },
      camera(T, t) {
        const c = T.C.world.townCamp, y = T.ground(c.x, c.z);
        const a = 2.2 + 0.35 * T.ease(t / 3.2), r = 7.4 - 1.2 * T.ease(t / 3.2);
        return { p: [c.x + Math.sin(a) * r, y + 2.6, c.z + Math.cos(a) * r], at: [c.x, y + 0.6, c.z], fov: 44 };
      },
    },
    closeUp('tongue', 'left'),
    closeUp('tail', 'right'),
    closeUp('eyes', 'left'),
    closeUp('scales', 'right'),

    // ------------------------------------------------------------ II. the trail
    {
      // out of town on the first morning: the buggy with the crate, the rest on horseback behind
      id: 'ride', dur: 4.2, listener: 'camera',
      async setup(T) {
        await session(T, 21);
        T.C.net.act('skipIntro');
        const g = T.g;
        await T.ffUntil(() => g.phase === 'trail' && g.sub === 'travel' && g.buggy.s.p[0] < -140 && Math.hypot(g.buggy.s.v[0], g.buggy.s.v[2]) > 5, 200, 'the buggy out of town');
        T.puppet = true; T.time('morning');
      },
      cards(T) { T.caption('Haul them home across the gulch.', 0.6, 4.0, { size: 3.3, at: 'low' }); },
      camera(T, t) {
        const v = T.vehicle(T.MOUNT.BUGGY);
        return T.chase('bug', v.pos, v.yaw, { back: -8.5 + t * 0.5, side: 3.6, up: 0.9, lookUp: 1.0, ahead: -4.5, fov: 42, stiff: 2.5, aimStiff: 6 });
      },
    },
    {
      // the same morning, a driver who has other ideas: straight down the street and into the rock
      id: 'crash', dur: 4.4, listener: 'camera',
      async setup(T) {
        await session(T, 21);
        T.C.net.act('skipIntro');
        const g = T.g, R = { x: -16, z: 414 }, W = { x: -36, z: 401.5 };
        await T.ffUntil(() => g.phase === 'trail' && g.sub === 'travel' && g.buggy.seats[0] && g.buggy.seats.filter(Boolean).length >= 4, 120, 'a full buggy');
        const driver = g.buggy.seats[0];
        T.hands(driver, (inp, p, game) => {
          const s = game.buggy.s, q = s.q;
          const yaw = Math.atan2(2 * (q[3] * q[1] + q[2] * q[0]), 1 - 2 * (q[0] * q[0] + q[1] * q[1]));
          const tg = s.p[0] < W.x - 3 ? W : R;
          let err = Math.atan2(tg.x - s.p[0], tg.z - s.p[2]) - yaw;
          while (err > Math.PI) err -= 2 * Math.PI;
          while (err < -Math.PI) err += 2 * Math.PI;
          inp.mx = -T.clamp(err * 1.9, -1, 1); inp.mz = 1; inp.b = 0;
        });
        T.puppet = true; // whoever has the wheel, the hands above are on it
        await T.ffUntil(() => g.buggy.s.p[0] > -58, 40, 'the run at the rock');
        T.stage = { R, c0: g.crate.cracksToday, hit: -1, n0: g.crate.count };
        T.note('crate', g.crate.count, 'straw', g.crate.straw, 'driver', driver);
        T.time('morning');
      },
      frame(T, t) {
        const g = T.g, st = T.stage;
        if (st.hit < 0 && (g.crate.cracksToday > st.c0 || g.buggy.overT > 0)) {
          st.hit = t; T.marks.hit = t; T.shake(0.75);
          T.caption('EGGS ARE FRAGILE.', t + 0.12, 4.4, { size: 5.4, at: 'high', fin: 0.12, spread: true });
          T.note('hit at', t.toFixed(2), 'cracked', g.crate.cracksToday - st.c0, 'over', g.buggy.overT > 0);
        }
      },
      camera(T, t) {
        const R = T.stage.R, y = T.ground(R.x, R.z), k = T.smooth(t / 4.4);
        return { p: [R.x + 6.5 - 1.0 * k, y + 1.9 - 0.2 * k, R.z - 11.5 + 1.6 * k], at: [R.x - 4.5 + 1.5 * k, y + 1.7, R.z - 2.5 + 0.8 * k], fov: 44 };
      },
    },

    // ------------------------------------------------------------ III. the raid
    {
      // a Painter out of the gang's sight repaints a partner standing on the red clay
      id: 'paint', dur: 3.6, listener: 'camera',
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
        if (!st.fired && t >= 0.55) { st.fired = true; T.hands('bot7', (inp) => { inp.mx = 0; inp.mz = 0; inp.b = T.BTN.ABILITY; inp.ax = st.P.x; inp.az = st.P.z; }); }
        else if (st.fired && t >= 0.8) T.hands('bot7', (inp) => { inp.mx = 0; inp.mz = 0; inp.b = 0; });
        if (Math.abs(t - 1.5) < 0.02) { const p = T.g.players.get('bot2'); T.note('painted', !!p.paint, 'camo', (p.camo || 0).toFixed(2), 'vis', (p.vis || 0).toFixed(2)); }
      },
      cards(T) { T.caption('Paint yourself into the ground.', 1.3, 3.5, { size: 3.6, at: 'low' }); },
      camera(T, t) {
        const v = T.view('bot2').pos, gy = T.ground(v.x, v.z), k = T.smooth(t / 3.6);
        const a = T.stage.a + 0.25 * k, r = 2.7 - 0.3 * k;
        return { p: [v.x + Math.sin(a) * r, gy + 1.05, v.z + Math.cos(a) * r], at: [v.x, gy + 0.72, v.z], fov: 40 };
      },
    },
    {
      // the real HUD from here. Our rider, painted to the ground, carries an egg out of a side
      // clutch across a sentry's sweep: the coat hides the rider, nothing hides the egg.
      id: 'spotted', dur: 7, listener: 'game',
      async setup(T) {
        await toRaid(T, 21, 6);
        const g = T.g, me = T.me, C0 = { x: -429, z: 134 };
        const near = (b) => Math.hypot(b.x + 414, b.z - 139);
        const bird = g.birds.reduce((a, x) => (near(x) < near(a) ? x : a));
        let egg = null, bd = 1e9;
        for (const e of g.eggs.values()) { const d = Math.hypot(e.x - C0.x, e.z - C0.z); if (e.state === 0 && d < bd) { bd = d; egg = e; } }
        // out of everyone's sight while the egg is lifted and the coat goes on
        me.hidden = 99;
        T.place(me, egg.x - 1.0, egg.z - 0.35, Math.atan2(1.0, 0.35));
        T.inputHook = (inp) => { inp.mx = 0; inp.mz = 0; inp.b = T.BTN.INTERACT; };
        await T.until(() => me.carry.length > 0, 120, 'the egg');
        const a = bird.home.yaw - bird.home.arc + 0.32, P = { x: bird.x + Math.sin(a) * 9, z: bird.z + Math.cos(a) * 9 };
        T.place(me, P.x, P.z, a + Math.PI * 0.62);
        T.inputHook = (inp) => { inp.mx = 0; inp.mz = 0; inp.b = me.paint && me.painting === 0 ? 0 : T.BTN.PAINT; };
        await T.until(() => !!me.paint, 120, 'the coat');
        T.inputHook = (inp) => { inp.mx = 0; inp.mz = 0; inp.b = 0; };
        // the sentry's sweep, set to be on its way round towards us as the shot opens
        const dir = Math.atan2(P.x - bird.x, P.z - bird.z), off = () => { let d = bird.head - dir; while (d > Math.PI) d -= 2 * Math.PI; while (d < -Math.PI) d += 2 * Math.PI; return Math.abs(d); };
        bird.phase = Math.PI - Math.asin(0.3);
        bird.head = bird.home.yaw + bird.home.arc * Math.pow(0.3, 0.55);
        me.hidden = 0;
        for (const b of g.birds) b.meters.delete(me.id);
        const ex = Math.sin(a + Math.PI * 0.62), ez = Math.cos(a + Math.PI * 0.62);
        T.inputHook = (inp) => { inp.b = T.BTN.SNEAK; inp.mx = ex * 0.45; inp.mz = ez * 0.45; };
        T.C.camera.yaw = Math.atan2(bird.x - P.x, bird.z - P.z) - 0.35;
        T.stage = { alarm: -1, bird };
        T.hudShot();
        // in closer than the default boom, as a player leaning in would (mouse wheel and drag)
        T.C.camera.zoom = 0.68; T.C.camera.pitch = 0.26;
        T.note('egg', egg.id, 'carry', me.carry.length, 'painted', !!me.paint, 'bird', bird.id, 'head off', off().toFixed(2));
      },
      frame(T, t) {
        const g = T.g, st = T.stage;
        if (st.alarm < 0 && g.sub === 'busted') {
          st.alarm = t; T.marks.busted = t; T.cutAt = t + 1.7;
          T.note('busted at', t.toFixed(2));
          T.caption('Get spotted\u2026', t + 0.2, t + 1.7, { size: 3.2, at: 'mid', fout: 0.2 });
        }
      },
      cards(T) { T.caption('But an egg won\u2019t take paint.', 0.3, 2.2, { size: 2.7, at: 'mid' }); },
    },
    {
      // the alarm becomes a showdown: the game's own title card, from the game's own camera
      id: 'showdown', dur: 2.8, listener: 'game',
      async setup(T) {
        const g = T.g;
        if (!(g && g.phase === 'raid' && g.sub === 'busted')) throw new Error('showdown follows spotted');
        T.hudShot(true);
        T.C.camera.zoom = 1;
        await T.until(() => g.phase === 'showdown', 400, 'the showdown');
      },
    },
    {
      // the thick of the fight, wide and high on the sunward side: the Mule slams the knot of
      // magpies, our Lookout draws on five of them, and the Painter hides the posse in the dirt
      id: 'brawl', dur: 5.4, listener: 'camera',
      async setup(T) {
        const g = T.g, me = T.me;
        if (!(g && g.phase === 'showdown')) throw new Error('brawl follows showdown');
        T.puppet = true;
        const live = () => g.birds.filter((b) => b.state !== 12);
        await T.ffUntil(() => g.subT > 9 && live().length >= 8, 40, 'the thick of the fight');
        // the knot: the bird with the most of its gang about it
        const L = live();
        let K = L[0], best = -1;
        for (const b of L) { const n = L.filter((o) => Math.hypot(o.x - b.x, o.z - b.z) < 9).length; if (n > best) { best = n; K = b; } }
        const bug = g.buggy.s.p, d = Math.hypot(bug[0] - K.x, bug[2] - K.z), ux = (bug[0] - K.x) / d, uz = (bug[2] - K.z) / d, px = uz, pz = -ux;
        const at = (a, b) => ({ x: K.x + ux * a + px * b, z: K.z + uz * a + pz * b });
        const face = (q) => Math.atan2(K.x - q.x, K.z - q.z);
        const put = (id, q) => T.place(g.players.get(id), q.x, q.z, face(q));
        // nobody fires a super but on cue
        for (const p of g.list()) p.superCharge = 0;
        put('bot2', at(2.2, 0.8)); // the Mule, in among them
        put(me.id, at(11, -2.5)); // the Lookout, a fair way off with a clear line
        put('bot7', at(7.5, 3.0)); // the Painter, with company to hide
        put('bot1', at(6.5, 5.0)); put('bot4', at(8.5, 1.2)); put('bot6', at(9.5, 4.2));
        // the Lookout stands its ground and shoots from where it stands
        T.hands(me.id, (inp) => { inp.mx = 0; inp.mz = 0; });
        await T.wait(0.2);
        const cx = K.x + ux * 6, cz = K.z + uz * 6;
        // look across the line of the cast, from its western (sunward) side
        const wx = px < 0 ? px : -px, wz = px < 0 ? pz : -pz;
        T.stage = { K: { x: K.x, z: K.z }, c: { x: cx, z: cz }, a0: Math.atan2(wx, wz), n: best, cues: [[0.5, 'bot2'], [1.9, me.id], [3.5, 'bot7']], fired: 0 };
        T.note('knot', best, 'birds live', L.length, 'at', K.x.toFixed(0), K.z.toFixed(0));
      },
      frame(T, t) {
        const st = T.stage, g = T.g;
        while (st.fired < st.cues.length && t >= st.cues[st.fired][0]) {
          const id = st.cues[st.fired][1], p = g.players.get(id);
          st.fired++;
          if (!p) continue;
          p.superCharge = 1;
          let n = 0;
          const still = id === g.players.get(T.C.state.myId)?.id;
          T.hands(id, (inp) => { if (still) { inp.mx = 0; inp.mz = 0; } if (n++ < 6) inp.b |= T.BTN.SUPER; });
        }
        if (Math.abs(t - 2.6) < 0.02) T.note('quick', JSON.stringify(T.me.quick), 'slow', g.slowT.toFixed(2));
      },
      camera(T, t) {
        const { c, a0 } = T.stage, y = T.ground(c.x, c.z), k = T.smooth(t / 5.4);
        // the dusk sun sits in the west: stand on that side and the fight is lit to the lens
        const a = a0 - 0.22 + 0.44 * k, r = 15.5 - 2.5 * k;
        return { p: [c.x + Math.sin(a) * r, y + 8.5 - 1.2 * k, c.z + Math.cos(a) * r], at: [c.x, y + 0.6, c.z], fov: 46 };
      },
    },

    // ------------------------------------------------------------ IV. the Cuckoo
    {
      // the card one rider in eight is dealt in Dusty Fork. This time it is ours.
      id: 'secret', dur: 3.4, listener: 'game',
      async setup(T) {
        const g = await session(T, 21);
        T.dbg('cuckoo'); // the part goes to us instead of the rider the dice chose
        await T.wait(0.2);
        g.emit('role', { role: T.me.role, cuckoo: 1, posse: g.players.size }, { to: T.me.id });
        await T.wait(0.3);
        T.C.settings.tips = false; T.C.ui.hints.clear(); T.ui(true);
        // tonight's question, dealt from a deck with one card left in it
        g.usedPolls.push(...['brakes-or-map', 'paint-or-tongue', 'noon-or-night', 'many-or-padded', 'fakes-or-vote']);
      },
      // the whole card for a beat, then in on the secret as the rest of the card falls away
      frame(T, t) {
        const k = T.ease(Math.min(1, Math.max(0, (t - 0.7) / 2.5)));
        T.uiZoom(1 + 0.55 * k, '100%', '13%');
        for (const n of document.querySelectorAll('.rolecard .cols > div:first-child, .rolecard > .row')) n.style.opacity = String(1 - 0.9 * k);
      },
    },
    {
      // the Cuckoo's own view: the posse gone in on foot, the buggy left at the edge of the nest
      id: 'swap', dur: 3.8, listener: 'game',
      async setup(T) {
        const g = T.g, me = T.me;
        if (!(g && me && me.cuckoo)) throw new Error('swap follows secret');
        T.C.net.act('skipIntro');
        await T.ffUntil(() => g.phase === 'raid' && g.sub === 'sneak', 900, 'the raid');
        await T.ff(3);
        const s = g.buggy.s, yaw = buggyYaw(s.q), fx = Math.sin(yaw), fz = Math.cos(yaw);
        const tx = s.p[0] - fx * 2.35, tz = s.p[2] - fz * 2.35;
        // whoever hung back at the buggy has wandered off: out past it, away from the nest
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
        T.hudShot();
        T.C.camera.yaw = yaw + 0.5; T.C.camera.zoom = 0.62; T.C.camera.pitch = 0.3;
        T.stage = { held: false, k, crate: g.crate.count };
        T.note('crate', g.crate.count, 'moved', k, 'seats', JSON.stringify(g.buggy.seats));
      },
      frame(T, t) {
        const st = T.stage;
        if (!st.held && t >= 0.5) { st.held = true; T.inputHook = (inp) => { inp.mx = 0; inp.mz = 0; inp.b = T.BTN.SWAP; }; }
        if (Math.abs(t - 2.5) < 0.02) T.note('swaps done', T.g.priv.swapsDone || 0, 'fakes', T.g.crate && T.g.priv.swapsDone);
      },
      cards(T) { T.caption('Alone with the crate…', 0.15, 1.55, { size: 3.0, at: '33%', fout: 0.3 }); },
    },

    // ------------------------------------------------------------ V. the campfire
    {
      // that night, by the fire, before anybody has opened the crate
      id: 'camp', dur: 2.4, listener: 'camera',
      async setup(T) {
        const g = T.g;
        if (!(g && g.phase === 'raid')) throw new Error('camp follows swap');
        T.inputHook = null;
        T.dbg('skip');
        await T.ffUntil(() => g.phase === 'campfire', 30, 'the campfire');
        const c = g.state.camp, b = g.buggy.s.p, dir = Math.atan2(b[0] - c[0], b[2] - c[1]); // camp is [x, z]
        T.stage = { c: { x: c[0], z: c[1] }, dir };
        T.time('campfire'); // night has fallen by the time the lid comes off
        T.note('camp', c, 'sub', g.sub, 'subT', g.subT.toFixed(2), 'tally', JSON.stringify(g.state.tally.eggs));
      },
      cards(T) { T.caption('Every night, the crate gets counted.', 0.2, 2.4, { size: 3.2, at: 'low', fout: 0.2 }); },
      camera(T, t) {
        // from across the fire, the buggy behind the ring
        const { c, dir } = T.stage, y = T.ground(c.x, c.z), k = T.smooth(t / 2.4);
        const a = dir + Math.PI + 0.35 - 0.12 * k, r = 7.2 - 1.3 * k;
        return { p: [c.x + Math.sin(a) * r, y + 1.5 - 0.15 * k, c.z + Math.cos(a) * r], at: [c.x, y + 0.75, c.z], fov: 42 };
      },
    },
    {
      // the count, as the game shows it: egg by egg, until one of them is a painted stone
      id: 'tally', dur: 8, listener: 'game',
      async setup(T) {
        const g = T.g;
        if (!(g && g.phase === 'campfire' && g.sub === 'tally')) throw new Error('tally follows camp');
        T.hudShot();
        // the evidence table folded away, as a player can, so the count and the fire carry the shot
        const fold = document.querySelector('.camp-sheet .fold');
        if (fold && fold.getAttribute('aria-expanded') === 'true') fold.click();
        const t = g.state.tally, k = t.eggs.findIndex((e) => e[1] === 2);
        // stop a beat and a half after the stone turns up
        T.cutAt = Math.max(2.4, t.lead + Math.max(0, k) * t.per + 1.7 - g.subT);
        T.note('fake at', k, 'of', t.eggs.length, 'subT', g.subT.toFixed(2), 'cut', T.cutAt.toFixed(2));
      },
    },
    {
      // Juniper has had enough of Marge. The posse votes, and our Cuckoo votes with it.
      id: 'vote', dur: 6.5, listener: 'game',
      async setup(T) {
        const g = T.g;
        if (!(g && g.phase === 'campfire')) throw new Error('vote follows tally');
        await T.ffUntil(() => g.sub === 'talk', 20, 'the talk');
        say(T, 'bot1', 'emote', { k: 'accuse' });
        say(T, 'bot1', 'accuse', { target: 'bot3' });
        await T.until(() => g.sub === 'vote', 30, 'the vote');
        await T.wait(0.3);
        T.hudShot();
        // yes from the Cuckoo first, then the rest of the fire, one by one
        T.stage = { votes: [[0.5, null, 1], [0.85, 'bot2', 1], [1.15, 'bot3', 0], [1.4, 'bot4', 1], [1.7, 'bot5', 0], [1.95, 'bot6', 1], [2.2, 'bot7', 1]], i: 0, verdict: -1 };
      },
      frame(T, t) {
        const st = T.stage, g = T.g;
        while (st.i < st.votes.length && t >= st.votes[st.i][0]) {
          const [, id, yes] = st.votes[st.i++];
          if (id) say(T, id, 'vote', { yes }); else T.C.net.act('vote', { yes });
        }
        if (st.verdict < 0 && g.sub === 'verdict') { st.verdict = t; T.cutAt = t + 2.8; T.note('verdict at', t.toFixed(2), JSON.stringify(g.state.verdict)); }
      },
    },
    {
      // and before bed, the would-you-rather that sets tomorrow's rule
      id: 'poll', dur: 3.8, listener: 'game',
      async setup(T) {
        const g = T.g;
        if (!(g && g.phase === 'campfire')) throw new Error('poll follows vote');
        T.C.net.act('campReady', { on: true });
        await T.ffUntil(() => g.sub === 'poll', 30, 'the poll');
        await T.wait(0.4);
        T.hudShot();
        const card = T.me.card;
        T.stage = { side: card ? card.want : 'b', cast: false };
        T.note('poll', g.state.poll && g.state.poll.id, 'card', JSON.stringify(card));
      },
      frame(T, t) {
        const st = T.stage;
        if (!st.cast && t >= 1.1) { st.cast = true; T.C.net.act('poll', { side: st.side }); }
      },
    },

    // ------------------------------------------------------------ VI. the Roost
    {
      // the third evening: Don Gallo asleep behind the Golden Egg on its dais, the sun going down
      id: 'roost', dur: 4.4, listener: 'camera',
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
        T.note('boss', b.x.toFixed(1), b.z.toFixed(1), 'yaw', b.yaw.toFixed(2), 'egg', e.x.toFixed(1), e.y.toFixed(1), e.z.toFixed(1));
      },
      cards(T) { T.caption('Three days. One Golden Egg.', 0.9, 4.4, { size: 3.6, at: 'high' }); },
      camera(T, t) {
        // low beside the dais, the egg big in the frame and Don Gallo asleep over its shoulder;
        // a slow drift round it, the focus moving from the egg to him
        const { B, E } = T.stage, fx = Math.sin(B.yaw), fz = Math.cos(B.yaw), rx = fz, rz = -fx, k = T.smooth(t / 4.4);
        const d = 3.3 + 0.5 * k, side = -2.4 + 1.1 * k;
        const bx = B.x, bz = B.z, ay = E.y + 0.35 + 0.9 * k;
        return { p: [E.x + fx * d + rx * side, E.y + 0.55 + 0.25 * k, E.z + fz * d + rz * side], at: [T.lerp(E.x, bx, 0.35 + 0.3 * k), ay, T.lerp(E.z, bz, 0.35 + 0.3 * k)], fov: 44 };
      },
    },
    {
      // the posse creeps up; somebody is seen; he wakes
      id: 'gallo', dur: 3.0, listener: 'camera',
      async setup(T) {
        const g = T.g;
        if (!(g && g.phase === 'boss' && g.sub === 'sneak')) throw new Error('gallo follows roost');
        const b = g.birds.find((x) => x.kind === 'boss');
        const nearest = () => Math.min(...g.list().filter((p) => p.team === 'posse').map((p) => Math.hypot(p.body.x - b.x, p.body.z - b.z)));
        await T.ffUntil(() => nearest() < 30 || g.sub !== 'sneak', 90, 'the posse close');
        if (g.sub !== 'sneak') throw new Error('the ambush came early');
        T.hideMe = true; T.time('dusk');
        T.stage = { B: { x: b.x, z: b.z, yaw: b.yaw }, woke: false };
        T.note('nearest', nearest().toFixed(1));
      },
      frame(T, t) {
        if (!T.stage.woke && t >= 0.5) { T.stage.woke = true; T.dbg('skip'); }
      },
      cards(T) { T.caption('And one very angry rooster.', 1.2, 3.0, { size: 3.4, at: 'low', fout: 0.25 }); },
      camera(T, t) {
        const { B } = T.stage, fx = Math.sin(B.yaw), fz = Math.cos(B.yaw), rx = fz, rz = -fx, y = T.ground(B.x, B.z), k = T.smooth(t / 3.0);
        const v = [...T.C.entities.birds.values()].find((x) => x.kind === 'boss'), bp = v ? v.pos : { x: B.x, z: B.z };
        const s = T.camState.gallo || (T.camState.gallo = { x: bp.x, z: bp.z });
        s.x = T.lerp(s.x, bp.x, 0.08); s.z = T.lerp(s.z, bp.z, 0.08);
        const d = 9 + 1.2 * k, side = -4.2 + 0.6 * k;
        return { p: [B.x + fx * d + rx * side, y + 1.2, B.z + fz * d + rz * side], at: [s.x, y + 2.7 + 0.3 * k, s.z], fov: 44 };
      },
    },
    {
      // the fight at the Roost: his glare sweeps the floor like a searchlight
      id: 'glare', dur: 4.6, listener: 'camera',
      async setup(T) {
        const g = T.g;
        if (!(g && g.phase === 'boss')) throw new Error('glare follows gallo');
        await T.ffUntil(() => g.sub === 'fight' && g.subT > 5, 20, 'the fight');
        T.dbg('bosshp', { f: 0.6 });
        T.dbg('act', { n: 'glare' });
        const b = g.birds.find((x) => x.kind === 'boss');
        await T.until(() => b.boss.act === 'glare', 240, 'the glare');
        T.hideMe = false; T.time('dusk');
        T.stage = { b };
        T.note('glare from', b.x.toFixed(0), b.z.toFixed(0), 'ang', b.boss.ang.toFixed(2), 'phase', b.boss.phase);
      },
      camera(T, t) {
        // high behind his shoulder, down the beam
        const b = T.stage.b, a = b.boss.ang, y = T.ground(b.x, b.z), k = T.smooth(t / 4.6);
        return T.chase('glare', { x: b.x, y, z: b.z }, a, { back: 13 - 2 * k, up: 11 - 1.5 * k, side: 3, lookUp: 0, ahead: 13, fov: 50, stiff: 1.4, aimStiff: 1.6 });
      },
    },
    {
      // he is down, the egg is aboard, and the plane goes down Skyhook Strip into the sunset
      id: 'takeoff', dur: 4.4, listener: 'camera',
      async setup(T) {
        const g = T.g;
        if (!(g && g.phase === 'boss')) throw new Error('takeoff follows glare');
        T.dbg('skip');
        await T.ffUntil(() => g.phase === 'getaway', 30, 'the getaway');
        const pl = g.plane;
        await T.ffUntil(() => Math.hypot(pl.s.v[0], pl.s.v[2]) > 12, 150, 'the plane rolling');
        T.hideMe = false; T.time('sunset');
        const p = pl.s.p, v = pl.s.v, sp = Math.hypot(v[0], v[2]), hx = v[0] / sp, hz = v[2] / sp;
        // a spot beside the strip, 26 m on from where she is now, 6 m off to the left
        const C = { x: p[0] + hx * 26 - hz * 6, z: p[2] + hz * 26 + hx * 6 };
        T.stage = { C, hx, hz };
        T.note('plane', p.map((x) => x.toFixed(0)).join(','), 'speed', sp.toFixed(1), 'seats', JSON.stringify(pl.seats));
      },
      camera(T, t) {
        // planted by the strip: she comes at the lens, goes by and climbs away into the sun
        const { C } = T.stage, v = T.vehicle(T.MOUNT.PLANE), y = T.ground(C.x, C.z), s = T.camState.pan || (T.camState.pan = {});
        const want = [v.pos.x, v.pos.y + 1.0, v.pos.z];
        s.at = s.at ? T.v3(s.at, want, 1 - Math.exp(-7 / T.fps)) : want;
        return { p: [C.x, y + 1.0, C.z], at: s.at, fov: 46 };
      },
    },
    {
      // off the end of the plateau and out over the gulch, the sun dead ahead
      id: 'rim', dur: 4.8, listener: 'camera',
      async setup(T) {
        const g = T.g;
        if (!(g && g.phase === 'getaway')) throw new Error('rim follows takeoff');
        const pl = g.plane, agl = () => pl.s.p[1] - g.world.heightAt(pl.s.p[0], pl.s.p[2]);
        await T.ffUntil(() => agl() > 28, 40, 'the plane climbing to the edge');
        T.hideMe = false; T.time('sunset');
        T.note('plane', pl.s.p.map((x) => x.toFixed(0)).join(','), 'agl', agl().toFixed(1));
      },
      cards(T) { T.caption('Fly it out of the valley.', 0.7, 4.8, { size: 3.4, at: 'low' }); },
      camera(T, t) {
        const v = T.vehicle(T.MOUNT.PLANE), k = T.smooth(t / 4.8);
        return T.chase('rim', v.pos, v.yaw, { back: 15 + 4 * k, up: 4 + 3 * k, side: -5, lookUp: -2, ahead: 40, fov: 50, stiff: 2.4, aimStiff: 3 });
      },
    },

    // ------------------------------------------------------------ the title
    {
      // the plane a speck in the sunset, and the name
      id: 'logo', dur: 7, listener: 'camera',
      async setup(T) {
        const g = T.g;
        if (!(g && g.plane)) throw new Error('logo follows rim');
        await T.ff(1.2);
        const v = T.vehicle(T.MOUNT.PLANE);
        T.stage = { p: [v.pos.x + 95, v.pos.y + 6, v.pos.z - 30] };
        T.time('sunset');
      },
      cards(T) { T.logo(0.7, 6.4, { line: 'Steal the eggs. Mind the bumps. Trust nobody.', foot: 'A western heist for 4–8 friends', fout: 0.8 }); },
      frame(T, t) { T.fade(0.38 * T.smooth(t / 1.2) + 0.62 * T.smooth((t - 5.9) / 1.0)); },
      camera(T, t) {
        const v = T.vehicle(T.MOUNT.PLANE), p = T.stage.p;
        return { p, at: [v.pos.x, v.pos.y + 4, v.pos.z], fov: 46 };
      },
    },
  ];
})();
