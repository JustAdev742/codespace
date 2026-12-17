// Plays the game by touch in Chromium's emulation of phones and a tablet, with real touch events
// sent through the DevTools protocol, and checks what each step should do: the stick walks, runs
// and creeps, and a thumb landing by the edge does not push it; a drag on the right looks around;
// a second finger works the top buttons while a thumb holds the stick; the buttons jump, paint,
// attack (a tap too quick for a frame included), drive, ride and fly; an aimed throw dragged back
// is called off; chat, emotes, the pause menu and the campfire work, and a tap on the valley puts
// the chat away; a finger on a title or lobby too tall for the screen scrolls it, wherever it lands
// but a button, and a tap on the map marks a spot; an upright phone is asked to turn by a card that holds the focus; the banner and
// the longest tips cover no panel and no button; and at the campfire, as the Cuckoo, the top
// buttons, the chat, the vote and the stage's buttons can be seen and tapped, a finger coming
// back after the keyboard keeps the chat open with what was typed, a mouse after the finger keeps
// the keyboard in the chat, and the finger's first tap after the mouse clicks nothing the touch
// layout moved under it, but does press a button it lands just past the edge of; a first finger
// that drags leaves a key free to press what has the focus, and a mouse press on Send leaves a
// finger free to put the chat away.
// It starts its own server unless given --url, and fails the run if any check fails.
//   node tools/touch.mjs                                            # two phones and an iPad held both ways, every step
//   node tools/touch.mjs --device "Pixel 7 landscape" --steps raid,fight --shots out/touch
// Device names are Playwright's. Frames come from a software renderer here, slowly, so the waits
// are on conditions, not on a clock.
import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import { createServer } from 'node:net';
import { mkdirSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { BTN } from '../src/shared/constants.js';

const require = createRequire(import.meta.url);
const { chromium, devices } = require('playwright');
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

const argv = process.argv.slice(2);
const opt = (name) => { const i = argv.indexOf(`--${name}`); return i >= 0 ? argv[i + 1] : undefined; };
const many = (name) => argv.flatMap((a, i) => (a === `--${name}` ? [argv[i + 1]] : []));
const DEVICES = many('device').length ? many('device') : ['Galaxy S9+ landscape', 'iPhone 13 landscape', 'iPad (gen 7) landscape', 'iPad (gen 7)'];
const STEPS = (opt('steps') || 'stick,look,jump,portrait,drive,ride,fly,raid,fight,chat,emote,pause,camp').split(',');
const SHOTS = opt('shots');
if (SHOTS) mkdirSync(SHOTS, { recursive: true });

// Copies of the longest tips each moment can show (src/client/src/ui/ui.js, the touch wording):
// a tip that fits these fits the rest.
const LONG_TIPS = {
  raid: 'Paint only matches the ground you took it from: step onto a different colour and repaint. Movement shows through any coat: keep still, or push the stick gently to creep, while a bird looks your way. Pebble turns heads.',
  fight: 'Hold Attack to go for the nearest bird, or drag from it to aim; your ability aims the same way. Get enough of the clutch into the crate and keep it there: the nest is yours.',
  fly: 'Hold Throttle + to open the throttle. Roll until the airspeed reads lift-off, then pull the stick down to raise the nose; push it sideways to bank. Land slow, wings level, throttle closed.',
};

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const freePort = () => new Promise((resolve, reject) => { const s = createServer(); s.once('error', reject); s.listen(0, '127.0.0.1', () => { const { port } = s.address(); s.close(() => resolve(port)); }); });

async function startServer() {
  const port = await freePort();
  const child = spawn(process.execPath, ['src/server/index.js'], { cwd: root, env: { ...process.env, PORT: String(port), HOST: '127.0.0.1', CG_DEBUG: '1' }, stdio: ['ignore', 'pipe', 'pipe'] });
  child.stderr.resume();
  await new Promise((resolve, reject) => {
    const t = setTimeout(() => reject(new Error('the server did not start')), 15000);
    child.stdout.on('data', (d) => { if (/listening|http:\/\//i.test(String(d))) { clearTimeout(t); resolve(); } });
    child.once('exit', (code) => { clearTimeout(t); reject(new Error(`the server exited with ${code}`)); });
  });
  return { url: `http://127.0.0.1:${port}`, stop: () => child.kill() };
}

const results = [];

async function play(devName, url) {
  const dev = devices[devName];
  if (!dev) throw new Error(`Playwright has no device called "${devName}"`);
  const c = (name, ok, detail = '') => { results.push({ dev: devName, name, ok: !!ok }); console.log(`${ok ? 'ok  ' : 'FAIL'} ${devName}: ${name}${detail ? ` (${detail})` : ''}`); };
  const browser = await chromium.launch({ args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
  const ctx = await browser.newContext({ ...dev, deviceScaleFactor: 1 });
  const page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  const cdp = await ctx.newCDPSession(page);
  const slug = devName.replace(/[^a-z0-9]+/gi, '-').toLowerCase();
  let n = 0;
  const shot = async (name) => { if (SHOTS) await page.screenshot({ path: `${SHOTS}/${slug}-${String(++n).padStart(2, '0')}-${name}.png` }); };
  const ev = (fn, arg) => page.evaluate(fn, arg);
  // n frames of the page: touch moves are handed to the page once a frame, and a slow frame merges the moves it spans
  const frames = (n = 2) => ev((k) => new Promise((resolve) => { const f = (left) => (left ? requestAnimationFrame(() => f(left - 1)) : resolve()); f(k); }), n);
  const until = async (fn, ms, what, arg) => {
    const t0 = Date.now();
    while (Date.now() - t0 < ms) { if (await ev(fn, arg)) return true; await sleep(150); }
    throw new Error(`timed out waiting for ${what}`);
  };
  const touch = (type, points) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: points.map((p) => ({ x: p.x, y: p.y, id: p.id ?? 0, radiusX: 6, radiusY: 6, force: 1 })) });
  // one finger from (x0,y0) to (x1,y1) over ms, held there for hold ms, then lifted
  async function drag(id, x0, y0, x1, y1, ms = 300, hold = 0) {
    await touch('touchStart', [{ x: x0, y: y0, id }]);
    const steps = Math.max(2, Math.round(ms / 30));
    for (let i = 1; i <= steps; i++) { await touch('touchMove', [{ x: x0 + ((x1 - x0) * i) / steps, y: y0 + ((y1 - y0) * i) / steps, id }]); await sleep(ms / steps); }
    const t0 = Date.now();
    while (Date.now() - t0 < hold) { await touch('touchMove', [{ x: x1 + (Math.random() - 0.5) * 0.5, y: y1, id }]); await sleep(60); }
    await touch('touchEnd', []);
  }
  const tapAt = async (x, y, holdMs = 90) => { await touch('touchStart', [{ x, y, id: 7 }]); await sleep(holdMs); await touch('touchEnd', []); };
  const btnBox = (id) => ev((id) => { const el = document.querySelector(`.tb[data-b="${id}"]`); if (!el || el.hidden) return null; const r = el.getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2, label: el.querySelector('.lab').textContent }; }, id);
  const stick = () => ev(() => { const t = window.__cg.touch; return { rx: t.stick.rx, ry: t.stick.ry, r: t.stick.r }; });
  const status = () => ev(() => { const c = window.__cg; const L = c.entities.local; return { ph: c.state.g.ph, sub: c.state.g.sub, mode: c.touch.mode, pos: L && L.ok ? [L.x, L.y, L.z] : null, yaw: c.camera.yaw }; });
  const dbg = (cmd, data = {}) => ev(([cmd, data]) => window.__cg.net.act('dbg', { cmd, ...data }), [cmd, data]);
  const flat = (a, b) => (a && b ? Math.hypot(b[0] - a[0], b[2] - a[2]) : 0);
  const closeCards = () => ev(() => { const ui = window.__cg.ui; for (let i = 0; i < 5 && ui.modal; i++) ui.closeOverlay(true); });
  // a screen too tall for the phone scrolls under a finger laid on its words, not only on a button: a rule on #ui once let
  // every other touch fall through to the valley behind, and the title and lobby could not be scrolled at all
  const fingerScroll = async (name) => {
    const m = await ev((name) => {
      const el = window.__cg.ui[name].el, H = innerHeight;
      el.scrollTop = 0;
      const tag = (e) => (e ? e.tagName.toLowerCase() + (typeof e.className === 'string' && e.className ? `.${e.className.trim().split(/\s+/).join('.')}` : '') : 'nothing');
      // a point on a panel, low enough for a long drag up, and clear of every control (a finger there is not a tap on anything)
      const controls = [...el.querySelectorAll('button, input, select, textarea, a, label, .card, .choice')].map((k) => k.getBoundingClientRect()).filter((r) => r.width > 0);
      const near = (x, y) => controls.some((r) => x > r.left - 8 && x < r.right + 8 && y > r.top - 8 && y < r.bottom + 8);
      const spots = [];
      for (const k of el.querySelectorAll('.panel, .tagline')) {
        const r = k.getBoundingClientRect();
        if (r.width) for (let fy = 0.05; fy < 1; fy += 0.1) for (let fx = 0.05; fx < 1; fx += 0.1) {
          const x = r.left + r.width * fx, y = r.top + r.height * fy;
          if (x > 4 && x < innerWidth - 4 && y > H * 0.3 && y < H * 0.9 && !near(x, y)) spots.push({ x, y });
        }
      }
      spots.sort((a, b) => Math.abs(a.y - H * 0.65) - Math.abs(b.y - H * 0.65));
      const at = spots[0] || null;
      return { over: el.scrollHeight - el.clientHeight, at, on: at ? tag(document.elementFromPoint(at.x, at.y)) : '', H };
    }, name);
    if (m.over <= 1) { c(`the ${name} fits the screen`, true); return; }
    const reach = m.at ? Math.min(m.at.y - 8, m.H * 0.35) : 0;
    if (m.at) { await drag(5, m.at.x, m.at.y, m.at.x, m.at.y - reach, 300); await sleep(500); }
    const y = await ev((name) => { const el = window.__cg.ui[name].el, t = el.scrollTop; el.scrollTop = 0; return t; }, name);
    // it follows the finger (less the few pixels a browser waits before it calls a touch a scroll), or reaches the end
    c(`a finger on the ${name} away from its buttons scrolls it`, m.at && y >= Math.min(m.over, reach * 0.4), m.at ? `${Math.round(y)} px for a ${Math.round(reach)} px drag, of ${m.over}; the finger was on ${m.on}` : 'no bare spot of a panel low enough to put a finger on');
  };
  // what the tip (as shown, or holding the given text) overlaps
  const tipHits = (text) => ev((text) => {
    const t = window.__cg.ui.tipEl, was = [t.textContent, t.hidden];
    if (text) { t.textContent = text; t.hidden = false; }
    const box = (e) => e.getBoundingClientRect();
    const out = [];
    if (!t.hidden) {
      const tb = box(t);
      for (const q of ['.hud-top', '.hud-score', '.hud-boss', '.hud-eye', '.hud-cuckoo', '.hud-posse', '.hud-crate', '.camo', '.prompt', '.hud-left', '.hud-side', '.hud-plane', '.tbar', '.tb', '.tstick']) {
        for (const e of document.querySelectorAll(q)) {
          if (e.closest('[hidden]') || getComputedStyle(e).display === 'none') continue;
          const b = box(e);
          const w = Math.min(tb.right, b.right) - Math.max(tb.left, b.left), h = Math.min(tb.bottom, b.bottom) - Math.max(tb.top, b.top);
          if (b.width > 1 && b.height > 1 && w > 0.5 && h > 0.5) out.push(`${q}${e.dataset.b ? `[${e.dataset.b}]` : ''} ${w.toFixed(0)}x${h.toFixed(0)}`);
        }
      }
    }
    t.textContent = was[0]; t.hidden = was[1];
    return out;
  }, text);
  // what the banner column (the banner, the score, the boss's bar) runs under
  const bannerHits = () => ev(() => {
    const vis = (e) => !e.closest('[hidden]') && getComputedStyle(e).display !== 'none' && getComputedStyle(e).visibility !== 'hidden';
    const out = [];
    for (const q of ['.hud-top', '.hud-score', '.hud-boss']) {
      for (const a of document.querySelectorAll(q)) {
        if (!vis(a)) continue;
        const ra = a.getBoundingClientRect();
        if (ra.width < 2) continue;
        for (const q2 of ['.tbar', '.hud-posse', '.hud-crate']) {
          for (const b of document.querySelectorAll(q2)) {
            if (!vis(b)) continue;
            const rb = b.getBoundingClientRect();
            const w = Math.min(ra.right, rb.right) - Math.max(ra.left, rb.left), h = Math.min(ra.bottom, rb.bottom) - Math.max(ra.top, rb.top);
            if (rb.width > 1 && w > 0.5 && h > 0.5) out.push(`${q} under ${q2} ${w.toFixed(0)}x${h.toFixed(0)}`);
          }
        }
      }
    }
    return out;
  });
  const bannerCheck = async (moment) => { const hits = await bannerHits(); c(`the banner in the ${moment} runs under nothing`, hits.length === 0, hits.join(', ')); };
  // whether a tap at the middle of each match would land on it: nothing drawn over it, and on the screen.
  // seen: for what lets taps through (a chat line), whether it is drawn on top there
  const reachable = (sel, seen = false) => ev(([sel, seen]) => [...document.querySelectorAll(sel)].filter((e) => !e.closest('[hidden]') && e.getBoundingClientRect().width > 0).map((e) => {
    const r = e.getBoundingClientRect(), x = r.x + r.width / 2, y = r.y + r.height / 2;
    const was = e.style.pointerEvents;
    if (seen) e.style.pointerEvents = 'auto';
    const hit = document.elementFromPoint(x, y);
    e.style.pointerEvents = was;
    return { name: e.getAttribute('aria-label') || e.textContent.trim().slice(0, 24), ok: !!hit && e.contains(hit), x, y, over: hit ? (e.contains(hit) ? '' : hit.className || hit.tagName) : 'off the screen' };
  }), [sel, seen]);
  const tipCheck = async (moment) => {
    const shown = await tipHits(null);
    c(`the tip on screen in the ${moment} covers nothing`, shown.length === 0, shown.join(', '));
    const longest = await tipHits(LONG_TIPS[moment]);
    c(`the longest ${moment} tip covers nothing`, longest.length === 0, longest.join(', '));
  };

  try {
    await page.goto(`${url}/?debug=1`);
    await until(() => !!window.__cg && window.__cg.ui.screen === 'menu', 60000, 'the title screen');
    const boot = await ev(() => ({ touch: document.documentElement.classList.contains('touch'), phone: document.documentElement.classList.contains('phone'), q: window.__cg.settings.quality, W: innerWidth, H: innerHeight }));
    const phone = Math.min(boot.W, boot.H) < 520;
    c('the touch controls come on by themselves', boot.touch);
    c(phone ? 'the phone layout comes on' : 'no phone layout on a tablet', boot.phone === phone);
    c(phone ? 'a phone starts on low graphics' : 'a tablet keeps its graphics', phone ? boot.q === 'low' : boot.q !== 'low', boot.q);
    await shot('title');
    await fingerScroll('menu');
    await page.getByRole('button', { name: 'Ride solo with bots' }).tap();
    await until(() => window.__cg.ui.screen === 'lobby', 20000, 'the lobby');
    await sleep(300);
    await fingerScroll('lobby');
    await ev(() => window.__cg.net.lobby('role', { role: 'tongue' })); // the Tongue's Yank is aimed and thrown, from above
    await sleep(300);
    await page.getByRole('button', { name: 'Ride out' }).tap();
    await until(() => window.__cg.ui.screen === 'game' && window.__cg.state.gotSnap, 30000, 'the game');
    for (let i = 0; i < 8 && (await ev(() => window.__cg.state.g.ph)) === 'intro'; i++) { await dbg('skip'); await sleep(800); }
    await closeCards();
    await until(() => window.__cg.state.g.ph === 'trail', 20000, 'the trail');
    await until(() => !!document.querySelector('button.mk.nest:not([disabled])'), 20000, 'the plan map');
    await sleep(500);
    const pin = await ev(() => { const r = document.querySelector('button.mk.nest:not([disabled]) .pin').getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; });
    await tapAt(pin.x, pin.y, 80);
    const voted = await until(() => { const c = window.__cg, v = c.state.g.s && c.state.g.s.votes; return !!v && v[c.state.myId] != null; }, 8000, 'the vote').catch(() => false);
    c('a tap on a nest on the map votes for it', voted);
    await until(() => window.__cg.state.g.sub !== 'plan' && window.__cg.touch.mode === 'walk', 60000, 'the ride to start');
    await sleep(1500);
    await shot('trail');
    await bannerCheck('trail');

    if (STEPS.includes('stick')) {
      const s = await stick();
      // a thumb landing hard by the left edge holds still until it moves
      const { H: sh } = await ev(() => ({ H: innerHeight }));
      const e0 = (await status()).pos;
      await touch('touchStart', [{ x: 6, y: sh - s.r, id: 1 }]);
      await sleep(900);
      const edge = await ev(() => ({ x: window.__cg.input.touch.x, z: window.__cg.input.touch.z }));
      const e1 = (await status()).pos;
      for (let i = 1; i <= 6; i++) { await touch('touchMove', [{ x: 6 + (s.r * 0.8 * i) / 6, y: sh - s.r, id: 1 }]); await sleep(30); }
      const pushed = await ev(() => window.__cg.input.touch.x);
      // and while that thumb holds the stick, a second finger opens the map
      const map = await ev(() => { const r = document.querySelector('.tsys[aria-label="Valley map"]').getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; });
      await touch('touchStart', [{ x: 6 + s.r * 0.8, y: sh - s.r, id: 1 }, { x: map.x, y: map.y, id: 2 }]);
      await sleep(80);
      await touch('touchEnd', [{ x: map.x, y: map.y, id: 2 }]); // a touchEnd that names a finger lifts that one alone
      const mapped = await until(() => window.__cg.ui.map.open, 4000, 'the map').catch(() => false);
      // a phone call (the page loses the focus) lets go of the stick, on the screen too
      await ev(() => window.dispatchEvent(new Event('blur')));
      await sleep(200);
      const rest = await ev(() => { const st = document.querySelector('.tstick'); return st.classList.contains('rest') && !st.classList.contains('running') && /translate\(0(\.0)?px, 0(\.0)?px\)/.test(st.querySelector('.knob').style.transform) && window.__cg.input.touch.x === 0; });
      await touch('touchEnd', []);
      c('a thumb landing by the edge does not push the stick', Math.abs(edge.x) < 0.01 && Math.abs(edge.z) < 0.01 && flat(e0, e1) < 0.3, `${edge.x.toFixed(2)}, ${edge.z.toFixed(2)}; ${flat(e0, e1).toFixed(2)} m`);
      c('then a slide right pushes it right', pushed > 0.3, pushed.toFixed(2));
      c('a second finger opens the map while a thumb holds the stick', mapped);
      c('losing the focus lets go of the stick and draws it at rest', rest);
      // and a tap on the sheet away from the pins marks a spot for the posse (the same rule on #ui once swallowed it)
      const spot = await ev(() => {
        const sh = document.querySelector('.mapview .sheet'), r = sh.getBoundingClientRect();
        for (let fy = 0.25; fy <= 0.75; fy += 0.05) for (let fx = 0.25; fx <= 0.75; fx += 0.05) {
          const x = r.x + r.width * fx, y = r.y + r.height * fy, e = document.elementFromPoint(x, y);
          if (y > 0 && y < innerHeight && e && sh.contains(e) && !e.closest('.mk, button')) return { x, y, n: sh.querySelectorAll('.mk.ping').length };
        }
        return null;
      });
      if (spot) await tapAt(spot.x, spot.y, 80);
      const marked = spot ? await until((n) => document.querySelectorAll('.mapview .sheet .mk.ping').length > n, 4000, 'the mark', spot.n).catch(() => false) : false;
      c('a tap on the map away from the pins marks a spot', marked, spot ? '' : 'no bare spot of the sheet under a finger');
      await ev(() => window.__cg.ui.map.close());
      await sleep(400);
      const p0 = (await status()).pos;
      await drag(1, s.rx, s.ry, s.rx, s.ry - s.r, 250, 2000);
      const p1 = (await status()).pos;
      c('a firm push on the stick walks', flat(p0, p1) > 4, `${flat(p0, p1).toFixed(1)} m`);
      const run = drag(1, s.rx, s.ry, s.rx, s.ry - s.r * 1.5, 250, 2500);
      const ran = await until(() => (window.__cg.input.touch.held & 2) && document.querySelector('.tstick').classList.contains('running'), 8000, 'running').catch(() => false);
      c('a push past the ring runs', ran);
      await run;
    }
    if (STEPS.includes('look')) {
      const { W, H } = await ev(() => ({ W: innerWidth, H: innerHeight }));
      const y0 = (await status()).yaw;
      await drag(3, W * 0.6, H * 0.4, W * 0.6 + 120, H * 0.4, 400);
      await sleep(300);
      const y1 = (await status()).yaw;
      const turned = Math.abs(Math.atan2(Math.sin(y1 - y0), Math.cos(y1 - y0)));
      c('a drag on the right turns the camera', turned > 0.3, `${turned.toFixed(2)} rad for 120 px`);
    }
    if (STEPS.includes('jump')) {
      const a = await btnBox('A');
      c('the big button says Jump on foot', a && a.label === 'Jump', a && a.label);
      const y0 = (await status()).pos[1];
      await tapAt(a.x, a.y, 120);
      let top = y0;
      for (let i = 0; i < 10; i++) { await sleep(70); top = Math.max(top, (await status()).pos[1]); }
      c('Jump jumps', top - y0 > 0.6, `${(top - y0).toFixed(2)} m`);
    }
    if (STEPS.includes('portrait')) {
      await page.setViewportSize({ width: dev.viewport.height, height: dev.viewport.width });
      const asked = await until(() => !document.querySelector('.trotate').hidden, phone ? 6000 : 1500, 'the card').catch(() => false);
      await shot('upright');
      c(phone ? 'an upright phone is asked to turn' : 'an upright tablet is not asked to turn', asked === phone);
      if (phone && asked) {
        await sleep(300);
        const modal = await ev(() => { const r = document.querySelector('.trotate'); return { aria: r.getAttribute('aria-modal') === 'true', focus: r.contains(document.activeElement) && /upright/.test(document.activeElement.textContent), bar: !!document.querySelector('.tbar').closest('[inert]'), canvas: window.__cg.canvas.inert }; });
        c('the card holds the focus and puts the rest out of reach', modal.aria && modal.focus && modal.bar && modal.canvas, JSON.stringify(modal));
      }
      await page.setViewportSize(dev.viewport);
      await until(() => document.querySelector('.trotate').hidden, 6000, 'the card to go').catch(() => c('the card goes when the phone turns', false));
    }

    // the vehicles: a debug hop beside a free one, hold Use, then the stick
    for (const [step, kind, want, word] of [['drive', 1, 'drive', 'Drive'], ['ride', 2, 'ride', 'Ride'], ['fly', 3, 'fly', 'Fly']]) {
      if (!STEPS.includes(step)) continue;
      const v = await ev((kind) => { for (const v of window.__cg.entities.vehicles.values()) if (v.kind === kind && !(v.seats && v.seats[0])) return { x: v.pos.x, z: v.pos.z }; return null; }, kind);
      if (!v) { c(`a free vehicle to ${step}`, false); continue; }
      await dbg('tp', { x: v.x + 2.2, z: v.z + 0.6 });
      // the button that names this vehicle (the last one's word can linger until the hop lands)
      const use = await until((word) => [...document.querySelectorAll('.tb')].some((el) => !el.hidden && el.querySelector('.lab').textContent === word), 8000, `the ${word} button`, word)
        .then(() => ev((word) => { for (const el of document.querySelectorAll('.tb')) if (!el.hidden && el.querySelector('.lab').textContent === word) { const r = el.getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2, label: word }; } return null; }, word))
        .catch(() => null);
      c(`Use says ${word} beside it`, !!use);
      if (!use) continue;
      await touch('touchStart', [{ x: use.x, y: use.y, id: 4 }]);
      const aboard = await until((want) => window.__cg.touch.mode === want, 8000, `the ${step} controls`, want).catch(() => false);
      await touch('touchEnd', []);
      c(`holding ${word} takes the seat`, aboard);
      if (!aboard) continue;
      await sleep(600);
      const s = await stick();
      const p0 = (await status()).pos;
      if (step === 'fly') {
        const a = await btnBox('A');
        await touch('touchStart', [{ x: a.x, y: a.y, id: 6 }]);
        await sleep(2500);
        await touch('touchEnd', []);
      }
      await drag(1, s.rx, s.ry, s.rx, s.ry + (step === 'fly' ? s.r * 0.7 : -s.r * 0.95), 250, step === 'fly' ? 4000 : 2500);
      const p1 = (await status()).pos;
      if (step === 'fly') {
        c('the plane takes off and climbs', flat(p0, p1) > 30 && p1[1] - p0[1] > 5, `${flat(p0, p1).toFixed(0)} m flown, ${(p1[1] - p0[1]).toFixed(0)} m up`);
        await tipCheck('fly');
      } else {
        // a still buggy or horse goes nowhere; how far a moving one gets here depends on how slowly the software renderer
        // draws the device's screen (an iPad's: 7-11 m, a phone's: about 20)
        c(`the stick ${step === 'drive' ? 'drives the buggy' : 'rides the horse'}`, flat(p0, p1) > 4, `${flat(p0, p1).toFixed(1)} m`);
        const off = await btnBox('B1');
        c('Use says Step down', off && off.label === 'Step down', off && off.label);
        if (off) {
          await touch('touchStart', [{ x: off.x, y: off.y, id: 4 }]);
          const down = await until(() => window.__cg.touch.mode === 'walk', 8000, 'stepping down').catch(() => false);
          await touch('touchEnd', []);
          c('holding Step down puts the rider on foot', down);
        }
      }
    }

    if (STEPS.includes('raid') || STEPS.includes('fight')) {
      for (let i = 0; i < 6 && (await ev(() => window.__cg.state.g.ph)) !== 'raid'; i++) { await closeCards(); await dbg('skip'); await sleep(1500); }
      await until(() => window.__cg.state.g.ph === 'raid' && window.__cg.state.g.sub === 'sneak' && window.__cg.touch.mode === 'sneak', 60000, 'the raid');
      await sleep(1500);
      await shot('raid');
    }
    if (STEPS.includes('raid')) {
      const a = await btnBox('A');
      c('in a nest the big button says Paint', a && a.label === 'Paint', a && a.label);
      await tipCheck('raid');
      const s = await stick();
      const creep = drag(1, s.rx, s.ry, s.rx, s.ry - s.r * 0.4, 250, 2000);
      const crept = await until((bit) => (window.__cg.input.touch.held & bit) && document.querySelector('.tstick').classList.contains('creeping'), 8000, 'creeping', BTN.SNEAK).catch(() => false);
      c('a gentle push creeps', crept);
      await creep;
      await touch('touchStart', [{ x: a.x, y: a.y, id: 5 }]);
      const painting = await until((bit) => (window.__cg.input.touch.held & bit) && !document.querySelector('.camo').hidden, 8000, 'paint', BTN.PAINT).catch(() => false);
      await shot('paint');
      await touch('touchEnd', []);
      c('holding Paint paints', painting);
    }
    if (STEPS.includes('fight')) {
      for (let i = 0; i < 8 && (await ev(() => window.__cg.state.g.ph)) !== 'showdown'; i++) {
        const ph = await ev(() => window.__cg.state.g.ph);
        if (ph === 'raid') await dbg('alarm'); else { await closeCards(); await dbg('skip'); }
        await sleep(1800);
      }
      await until(() => window.__cg.state.g.ph === 'showdown' && /^(fight|brawl)$/.test(window.__cg.touch.mode), 60000, 'the showdown');
      await sleep(1500);
      await shot('fight');
      const a = await btnBox('A');
      c('in a fight the big button says Attack', a && a.label === 'Attack', a && a.label);
      await tipCheck('fight');
      // the Tongue's Yank, aimed by a drag and dragged back onto its button: nothing is thrown
      const y = (await ev(() => window.__cg.touch.mode === 'fight' && window.__cg.state.g.sub === 'fight')) ? await btnBox('B2') : null;
      if (y) {
        await until(() => window.__cg.state.me.cd[1] <= 0, 12000, 'the ability').catch(() => {});
        const cd1 = await ev(() => window.__cg.state.me.cd[1]);
        await touch('touchStart', [{ x: y.x, y: y.y, id: 5 }]);
        for (let i = 1; i <= 5; i++) { await touch('touchMove', [{ x: y.x - 12 * i, y: y.y - 8 * i, id: 5 }]); await sleep(40); }
        await frames(); // out, as far as a thumb would take it, before it comes back
        for (let i = 4; i >= 0; i--) { await touch('touchMove', [{ x: y.x - 12 * i, y: y.y - 8 * i, id: 5 }]); await sleep(40); }
        await frames();
        const marked = await ev(() => document.querySelector('.tb[data-b="B2"]').classList.contains('cancel'));
        const live = await ev(() => window.__cg.touch.mode === 'fight');
        await touch('touchEnd', []);
        await sleep(1200);
        const cd2 = await ev(() => window.__cg.state.me.cd[1]);
        if (live) c(`${y.label}, dragged out and back onto its button, is called off`, marked && cd2 <= cd1, `marked ${marked}, cooldown ${cd1.toFixed(2)} then ${cd2.toFixed(2)}`);
        else console.log(`skip ${devName}: the fight ended during the ${y.label} check`);
      } else console.log(`skip ${devName}: no fight seen from above to throw in`);
      const cd0 = await ev(() => window.__cg.state.me.cd[0]);
      await tapAt(a.x, a.y, 150);
      const hit = await until((cd0) => window.__cg.state.me.cd[0] > cd0, 5000, 'the attack', cd0).catch(() => false);
      c('a tap on Attack attacks', hit);
      const top = await ev(() => window.__cg.touch.mode === 'fight');
      if (top) {
        // down and up with no frame between them
        await until(() => window.__cg.state.me.cd[0] <= 0, 5000, 'the cooldown').catch(() => {});
        await touch('touchStart', [{ x: a.x, y: a.y, id: 5 }]);
        await touch('touchEnd', []);
        const quick = await until(() => window.__cg.state.me.cd[0] > 0, 5000, 'the quick attack').catch(() => false);
        c('a tap too quick for a frame still attacks', quick);
      }
      await bannerCheck('fight');
    }
    if (STEPS.includes('chat')) {
      await page.getByRole('button', { name: 'Chat' }).tap();
      await until(() => window.__cg.ui.hud.chatOpen, 5000, 'the chat box');
      await page.keyboard.type('howdy from a phone');
      await page.getByRole('button', { name: 'Send' }).tap();
      const said = await until(() => [...document.querySelectorAll('.hud-chat .line')].some((l) => /howdy from a phone/.test(l.textContent)), 6000, 'the line').catch(() => false);
      c('Chat, typing and Send post a line', said);
      await page.getByRole('button', { name: 'Chat' }).tap();
      await until(() => window.__cg.ui.hud.chatOpen, 5000, 'the chat box');
      await page.keyboard.type('half a thought');
      const { W: cw, H: ch } = await ev(() => ({ W: innerWidth, H: innerHeight }));
      await tapAt(cw * 0.62, ch * 0.45, 80);
      const away = await until(() => !window.__cg.ui.hud.chatOpen, 4000, 'the chat to go').catch(() => false);
      await page.getByRole('button', { name: 'Chat' }).tap();
      await until(() => window.__cg.ui.hud.chatOpen, 5000, 'the chat box');
      const kept = await ev(() => document.querySelector('.hud-chat input').value);
      await ev(() => window.__cg.ui.hud.closeChat(false));
      c('a tap on the valley puts the chat away and keeps what was typed', away && kept === 'half a thought', `${away}, "${kept}"`);
    }
    if (STEPS.includes('emote')) {
      await page.getByRole('button', { name: 'Emotes' }).tap();
      await until(() => !document.querySelector('.emotes').hidden, 5000, 'the emotes');
      await shot('emotes');
      const em = await ev(() => { const r = document.querySelector('.emotes .emote').getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; });
      const under = await ev((em) => { const e = document.elementFromPoint(em.x, em.y); return e ? `${e.tagName}.${e.className}` : 'nothing'; }, em);
      await tapAt(em.x, em.y, 80);
      const closed = await until(() => document.querySelector('.emotes').hidden, 5000, 'the emotes to close').catch(() => false);
      c('a tap on an emote sends it and closes the list', closed, closed ? '' : `under the finger: ${under}`);
    }
    if (STEPS.includes('pause')) {
      await page.getByRole('button', { name: 'Pause menu' }).tap();
      await until(() => !!window.__cg.ui.modal, 5000, 'the pause menu');
      await page.getByRole('button', { name: /Settings/ }).first().tap();
      const size = await until(() => [...document.querySelectorAll('label')].some((l) => /Touch buttons/.test(l.textContent)), 5000, 'the settings').catch(() => false);
      await shot('settings');
      c('Settings has the size of the touch buttons', size);
      await closeCards();
    }
    if (STEPS.includes('camp')) {
      // the Cuckoo has the most to fit at the fire: a secret card as well. The card is dealt as the fire is lit, so turn first.
      if ((await ev(() => window.__cg.state.g.ph)) !== 'campfire') await dbg('cuckoo');
      for (let i = 0; i < 10 && (await ev(() => window.__cg.state.g.ph)) !== 'campfire'; i++) { await closeCards(); await dbg('skip'); await sleep(1800); }
      await until(() => window.__cg.state.g.ph === 'campfire', 60000, 'the campfire');
      const dealt = await until(() => !!(window.__cg.state.me && window.__cg.state.me.ck && window.__cg.state.me.ck.card), 5000, 'the Cuckoo\'s card').then(() => true, () => false);
      c('at the campfire the Cuckoo is dealt a card', dealt);
      const seen = new Set();
      for (let k = 0; k < 4; k++) {
        await sleep(2000);
        if ((await ev(() => window.__cg.state.g.ph)) !== 'campfire') break; // the fire is over: morning
        const st = await ev(() => ({ sub: window.__cg.state.g.sub, bar: !document.querySelector('.tbar').hidden, mode: window.__cg.touch.mode, over: (() => { const s = document.querySelector('.campui'); return s ? Math.max(0, s.scrollWidth - s.clientWidth) : 0; })() }));
        if (!seen.has(st.sub)) {
          seen.add(st.sub);
          if (st.sub === 'talk') await ev(() => window.__cg.ui.hud.chatLine('Marge', 'I saw Slim by the nest, twice', '#e9b93a'));
          await shot(`camp-${st.sub}`);
          c(`at the campfire (${st.sub}) the stick is put away and the top buttons stay`, st.mode === 'off' && st.bar, `${st.mode}, bar ${st.bar}`);
          c(`at the campfire (${st.sub}) nothing runs off the side`, st.over === 0, `${st.over} px`);
          const bar = await reachable('.tsys');
          c(`at the campfire (${st.sub}) the top buttons can be tapped`, bar.length === 4 && bar.every((b) => b.ok), bar.filter((b) => !b.ok).map((b) => `${b.name} under ${b.over}`).join(', '));
          // the stage's own buttons show without scrolling (the poll's two cards may share the work)
          const stage = await ev(() => {
            const box = document.querySelector('.camp-stage').getBoundingClientRect();
            return [...document.querySelectorAll('.camp-stage button')].filter((b) => !b.closest('[hidden]') && b.getBoundingClientRect().width > 0).map((b) => {
              const r = b.getBoundingClientRect(), w = Math.min(r.right, box.right, innerWidth) - Math.max(r.left, box.left, 0), h = Math.min(r.bottom, box.bottom, innerHeight) - Math.max(r.top, box.top, 0);
              return { name: b.getAttribute('aria-label') || b.textContent.trim().slice(0, 28), shown: Math.max(0, w) * Math.max(0, h) / (r.width * r.height) };
            });
          });
          const hidden = stage.filter((b) => b.shown < 0.6);
          c(`at the campfire (${st.sub}) the stage's buttons show`, hidden.length === 0, hidden.map((b) => `${b.name} ${(b.shown * 100).toFixed(0)}%`).join(', '));
          if (st.sub === 'talk' && dealt) {
            // the secret card is on screen with the rest, and covers none of it
            const card = await ev(() => {
              const el = document.querySelector('.camp-secret');
              if (!el || el.hidden || !el.getBoundingClientRect().width) return { shown: false };
              const r = el.getBoundingClientRect();
              const hits = [...document.querySelectorAll('.camp-stage button, .evidence .act button, .tbar .tb, .hud-chat .line')].filter((b) => !b.closest('[hidden]') && b.getBoundingClientRect().width > 0).filter((b) => {
                const q = b.getBoundingClientRect();
                return Math.min(r.right, q.right) - Math.max(r.left, q.left) > 2 && Math.min(r.bottom, q.bottom) - Math.max(r.top, q.top) > 2;
              }).map((b) => b.getAttribute('aria-label') || b.textContent.trim().slice(0, 24));
              return { shown: true, on: r.left >= -1 && r.right <= innerWidth + 1 && r.top >= -1 && r.bottom <= innerHeight + 1, box: `${Math.round(r.left)},${Math.round(r.top)} ${Math.round(r.width)}x${Math.round(r.height)}`, hits };
            });
            c('at the campfire the Cuckoo\'s card shows', card.shown && card.on, card.shown ? card.box : 'hidden');
            c('at the campfire the Cuckoo\'s card covers nothing', card.shown && card.hits.length === 0, (card.hits || []).join(', '));
          }
          if (st.sub === 'talk') {
            const line = await reachable('.hud-chat .line', true);
            c('at the campfire a chat line can be read', line.length > 0 && line[line.length - 1].ok, line.length ? line[line.length - 1].over : 'no line');
            const votes = await reachable('.evidence .act button');
            // the column stays on the sheet however narrow it is (the rows below scroll up to it, as rows do)
            c('at the campfire the vote column shows on the sheet', votes.some((b) => b.ok), votes.map((b) => `${b.name}${b.ok ? '' : ` under ${b.over}`}`).join(', ') || 'no vote buttons');
            // a keyboard on the same screen (a tablet's, a touchscreen laptop's): Enter opens the chat in the fire's column,
            // and a finger scrolling the talk brings the touch layout back, which takes the chat home and must not drop what
            // was being typed
            await ev(() => document.activeElement && document.activeElement.blur());
            await page.keyboard.press('Enter');
            const keys = await until(() => window.__cg.ui.hud.chatOpen && !window.__cg.touch.on, 5000, 'the chat from the keyboard').then(() => true, () => false);
            await page.keyboard.type('half a thought at the fire');
            const talk = await ev(() => { const r = document.querySelector('.hud-chat').getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; });
            await drag(3, talk.x, talk.y, talk.x, talk.y + 30, 240);
            await frames(3);
            const after = await ev(() => { const i = document.querySelector('.hud-chat input'); return { open: window.__cg.ui.hud.chatOpen, typing: document.activeElement === i, text: i.value, touch: window.__cg.touch.on }; });
            c('at the campfire a finger after the keyboard keeps the chat open and what was typed', keys && after.open && after.typing && after.text === 'half a thought at the fire' && after.touch, JSON.stringify({ keys, ...after }));
            // a mouse after the finger: a press on the chat being typed in takes it back into the fire's column, keyboard and all
            const field = await ev(() => { const r = document.querySelector('.hud-chat input').getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; });
            await page.mouse.click(field.x, field.y);
            await frames(3);
            await page.keyboard.type(' and more');
            const mouse = await ev(() => { const i = document.querySelector('.hud-chat input'); return { touch: window.__cg.touch.on, open: window.__cg.ui.hud.chatOpen, typing: document.activeElement === i, text: i.value, inColumn: !!i.closest('.campui') }; });
            c('at the campfire a mouse on the chat after a finger keeps the keyboard in it', !mouse.touch && mouse.open && mouse.typing && mouse.text === 'half a thought at the fire and more' && mouse.inColumn, JSON.stringify(mouse));
            // then a finger again, on a rider's Vote button: the tap that brings the touch layout back clicks nothing that
            // layout put under the finger (held upright, it moves the sheet to the top of the column), and the chat it puts
            // away keeps what was typed. What the tap asks of the game is held back, and only looked at.
            const aim = await ev(() => {
              for (const b of document.querySelectorAll('.evidence .act button')) {
                if (b.hidden) continue;
                b.scrollIntoView({ block: 'center', inline: 'nearest' });
                const r = b.getBoundingClientRect();
                if (r.width > 0 && r.top > 0 && r.bottom < innerHeight && document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2) === b) return { x: r.left + r.width / 2, y: r.top + r.height / 2, name: b.getAttribute('aria-label') };
              }
              return null;
            });
            if (aim) {
              await ev(() => {
                const n = window.__cg.net;
                window.__held = { acts: [], clicks: [] }; n.__act = n.act; n.act = (a) => window.__held.acts.push(a);
                window.__heldClick = (e) => { const b = e.target.closest && e.target.closest('button'); window.__held.clicks.push(b ? b.getAttribute('aria-label') || b.textContent.trim().slice(0, 28) : e.target.tagName); };
                document.addEventListener('click', window.__heldClick, true);
              });
              await tapAt(aim.x, aim.y, 80);
              await frames(4);
              await sleep(300);
              const held = await ev(() => {
                const n = window.__cg.net; n.act = n.__act; delete n.__act;
                document.removeEventListener('click', window.__heldClick, true);
                return { ...window.__held, touch: window.__cg.touch.on, open: window.__cg.ui.hud.chatOpen };
              });
              c('at the campfire the first tap after the mouse clicks nothing the touch layout moved under it', held.touch && held.clicks.every((n) => n === aim.name), JSON.stringify({ aimed: aim.name, ...held }));
              await ev(() => window.__cg.ui.hud.openChat());
              const back = await ev(() => document.querySelector('.hud-chat input').value);
              c('at the campfire that tap puts the chat away and keeps what was typed', !held.open && back === 'half a thought at the fire and more', JSON.stringify({ open: held.open, back }));
            } else c('at the campfire a Vote button to tap after the mouse', false, 'none in view');
            await ev(() => window.__cg.ui.hud.closeChat(false));
            // What the game is asked to do in the next steps is held back, and only looked at.
            const hold = () => ev(() => { const n = window.__cg.net; window.__held = []; n.__act = n.act; n.act = (a) => window.__held.push(a); });
            const release = () => ev(() => { const n = window.__cg.net; n.act = n.__act; delete n.__act; return window.__held; });
            // The first tap after the mouse, just past the edge of a rider's Vote button: the browser gives a finger a little
            // reach past a control's edge, and gives this one the button. Where the touch layout leaves the button where it
            // was, the tap presses it; where it moves it, the tap presses nothing at all.
            await ev(() => window.__cg.touch.setOn(false));
            await frames(3);
            const edge = await ev(() => {
              for (const b of document.querySelectorAll('.evidence .act button')) {
                if (b.hidden) continue;
                b.scrollIntoView({ block: 'center', inline: 'nearest' });
                const was = b.getBoundingClientRect();
                if (!(was.width > 0 && was.top > 40 && was.bottom < innerHeight - 40)) continue;
                const t = window.__cg.touch; t.setOn(true); const moved = b.getBoundingClientRect(); t.setOn(false);
                b.scrollIntoView({ block: 'center', inline: 'nearest' });
                const r = b.getBoundingClientRect();
                return { x: r.left + r.width / 2, y: r.bottom + 3, name: b.getAttribute('aria-label'), stays: Math.abs(moved.left - was.left) < 1 && Math.abs(moved.top - was.top) < 1 };
              }
              return null;
            });
            if (edge) {
              await hold();
              await tapAt(edge.x, edge.y, 80);
              await frames(3); await sleep(300);
              const acts = await release();
              c(`at the campfire a first tap just past a Vote button's edge ${edge.stays ? 'presses it, as the browser gave it the finger' : 'presses nothing, as the touch layout moved it'}`,
                edge.stays ? acts.length === 1 && acts[0] === 'accuse' : acts.length === 0, JSON.stringify({ aimed: edge.name, stays: edge.stays, acts }));
            } else c('at the campfire a Vote button to tap past the edge of', false, 'none in view');
            // A first finger that drags the column, and makes no click, then Enter on the focused "I've said my piece": the
            // key presses it (the tap that brings the touch layout in does nothing else, and a drag is no tap)
            await ev(() => window.__cg.touch.setOn(false));
            await frames(3);
            const from = await ev(() => {
              const b = [...document.querySelectorAll('.evidence .act button')].find((k) => !k.hidden && k.getBoundingClientRect().width > 0);
              if (!b) return null;
              b.scrollIntoView({ block: 'center', inline: 'nearest' });
              const r = b.getBoundingClientRect();
              return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
            });
            if (from) {
              await hold();
              await drag(4, from.x, from.y, from.x, Math.max(20, from.y - 140), 300);
              await sleep(150);
              const focused = await ev(() => { const b = [...document.querySelectorAll('.camp-stage button')].find((k) => /said my piece/.test(k.textContent)); if (b) b.focus(); return !!b && document.activeElement === b; });
              await page.keyboard.press('Enter');
              await sleep(300);
              const acts = await release();
              c('at the campfire a first finger that drags, then Enter on the focused ready button: the key presses it', focused && acts.includes('campReady'), JSON.stringify({ focused, acts }));
            } else c('at the campfire a Vote button to drag from', false, 'none in view');
            // A mouse press on the chat's Send button (it takes no mousedown, so the field keeps the keyboard), then a finger
            // away from the chat: the finger puts the chat away, and what was typed waits for it to open again
            await ev(() => { window.__cg.touch.setOn(true); window.__cg.ui.hud.openChat(); });
            await frames(3);
            await page.keyboard.type('keep me');
            const send = await ev(() => { const b = document.querySelector('.hud-chat .chatrow button'); const r = b && b.getBoundingClientRect(); return r && r.width > 0 ? { x: r.left + r.width / 2, y: r.top + r.height / 2 } : null; });
            if (send) {
              await page.mouse.move(send.x, send.y); await page.mouse.down(); await sleep(60); await page.mouse.up();
              await frames(3); await sleep(300);
              const bare = await ev(() => { const t = document.querySelector('.camp-sheet h3'); t.scrollIntoView({ block: 'center', inline: 'nearest' }); const r = t.getBoundingClientRect(); return { x: r.left + 6, y: r.top + r.height / 2 }; });
              await tapAt(bare.x, bare.y, 80);
              await frames(3); await sleep(300);
              const after = await ev(() => ({ open: window.__cg.ui.hud.chatOpen, typing: window.__cg.ui.hud.typing, touch: window.__cg.touch.on }));
              await ev(() => window.__cg.ui.hud.openChat());
              const draft = await ev(() => document.querySelector('.hud-chat input').value);
              c('at the campfire a mouse press on Send, then a finger away from the chat: the finger puts the chat away and keeps what was typed', !after.open && !after.typing && after.touch && draft === 'keep me', JSON.stringify({ ...after, draft }));
            } else c('at the campfire the chat\'s Send button to press', false, 'not shown');
            await ev(() => { window.__cg.ui.hud.closeChat(false); window.__cg.touch.setOn(true); }); // the touch layout, for the steps after
          }
        }
        if (k < 3) await dbg('skip');
      }
    }
  } catch (err) {
    c('played every step', false, err.message);
    await shot('failed').catch(() => {});
  } finally {
    c('no script errors', errors.length === 0, [...new Set(errors)].slice(0, 3).join(' | '));
    await browser.close();
  }
}

const server = opt('url') ? { url: opt('url'), stop() {} } : await startServer();
try {
  for (const d of DEVICES) await play(d, server.url);
} finally {
  server.stop();
}
const failed = results.filter((r) => !r.ok);
console.log(`\n${results.length - failed.length} of ${results.length} checks passed on ${DEVICES.length} device${DEVICES.length === 1 ? '' : 's'}`);
process.exitCode = failed.length ? 1 : 0;
