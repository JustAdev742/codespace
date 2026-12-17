// Accessibility, checked the same way every time. One ride is taken from the title screen to
// the results with the keyboard alone. At every stop the page is audited against the WCAG A
// and AA rules, and the keyboard is asked to do what a mouse would do there.
//
//   node tools/a11y.mjs [--url http://host:port] [--shots dir]
//
// The rule audit is @accesslint/core, run inside the page: it finds what rules can find (names,
// roles, contrast, landmarks). Everything else in this file is what rules cannot find: where
// the keyboard is, where it is allowed to go, whether the control it lands on does its job,
// and whether a small window can still reach every control, with the mouse wheel too.
//
// It starts its own server unless given --url, and fails the run if any check fails. The
// phases between the stops are skipped with the debug commands; every choice a player makes
// on the way is made by pressing keys.
import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import { createServer } from 'node:net';
import { mkdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const require = createRequire(import.meta.url);
const { chromium } = require('playwright');
const engine = readFileSync(require.resolve('@accesslint/core/iife'), 'utf8');
const arg = (name, fallback) => { const i = process.argv.indexOf(`--${name}`); return i > 0 ? process.argv[i + 1] : fallback; };
const shots = arg('shots', '');
const say = (s) => process.stdout.write(s + '\n');

const freePort = () => new Promise((resolve, reject) => { const s = createServer(); s.once('error', reject); s.listen(0, '127.0.0.1', () => { const { port } = s.address(); s.close(() => resolve(port)); }); });
async function boot() {
  const port = await freePort();
  const child = spawn(process.execPath, ['src/server/index.js'], { cwd: root, env: { ...process.env, PORT: String(port), HOST: '127.0.0.1', CG_DEBUG: '1' }, stdio: ['ignore', 'pipe', 'pipe'] });
  await new Promise((resolve, reject) => {
    const t = setTimeout(() => reject(new Error('the server did not start')), 15000);
    child.stdout.on('data', (d) => { if (/listening|http:\/\//i.test(String(d))) { clearTimeout(t); resolve(); } });
    child.once('exit', (code) => { clearTimeout(t); reject(new Error(`the server exited with ${code}`)); });
  });
  return { url: `http://127.0.0.1:${port}`, stop: () => child.kill() };
}

const checks = [];
let audited = 0;
const check = (what, ok, detail = '') => { checks.push({ what, ok: !!ok, detail }); say(`${ok ? '  ok  ' : '  FAIL'}  ${what}${detail && !ok ? `\n          ${detail}` : ''}`); return !!ok; };
const stop = (name) => say(`\n${name}`);

const act = (page, a, data = {}) => page.evaluate(([a, data]) => window.__cg.net.act(a, data), [a, data]);
const dbg = (page, cmd, data = {}) => act(page, 'dbg', { cmd, ...data });
const phase = (page, ph, sub, timeout = 90000) => page.waitForFunction(([ph, sub]) => { const g = window.__cg.state.g; return g.ph === ph && (!sub || g.sub === sub); }, [ph, sub], { timeout });
const press = async (page, key, wait = 0) => { await page.keyboard.press(key); if (wait) await page.waitForTimeout(wait); };

/** What has the keyboard, and where on the page it sits. */
const focus = (page) => page.evaluate(() => {
  const a = document.activeElement, u = window.__cg.ui;
  if (!a || a === document.body) return { none: true, name: '(nothing)', cls: '', tag: '' };
  const lab = a.id ? document.querySelector(`label[for="${a.id}"]`) : null;
  const name = (a.getAttribute('aria-label') || (lab && lab.textContent) || a.textContent || '').replace(/\s+/g, ' ').trim();
  return { none: false, name, tag: a.tagName.toLowerCase(), type: a.type || '', cls: String(a.className || ''), pressed: a.getAttribute('aria-pressed'),
    inCard: !!(u.modal && u.modal.contains(a)), inMap: u.map.el.contains(a), inResults: u.results.el.contains(a), inLobby: u.lobby.el.contains(a), inMenu: u.menu.el.contains(a) };
});
/** Tab until the keyboard is on something that passes the test; null if it never gets there. */
async function tabTo(page, test, max = 40) {
  for (let i = 0; i < max; i++) { await page.keyboard.press('Tab'); const f = await focus(page); if (!f.none && test(f)) return f; }
  return null;
}
/** The card on top, as assistive technology is told about it. */
const card = (page) => page.evaluate(() => {
  const m = window.__cg.ui.modal;
  if (!m) return null;
  const by = m.getAttribute('aria-labelledby'), title = by ? document.getElementById(by) : null, a = document.activeElement;
  return { role: m.getAttribute('role'), modal: m.getAttribute('aria-modal'), name: title ? title.textContent.replace(/\s+/g, ' ').trim() : '', inside: m.contains(a), on: a ? a.textContent.replace(/\s+/g, ' ').trim() : '' };
});
const inert = (page) => page.evaluate(() => document.querySelectorAll('[inert]').length);
const isDialog = (c, name) => !!c && c.role === 'dialog' && c.modal === 'true' && c.inside && (name instanceof RegExp ? name.test(c.name) : c.name === name);

/** Wait for whatever is sliding or fading in to arrive: a card caught half faded-in has no contrast to measure. */
const settle = (page) => page.waitForFunction(() => document.getAnimations().every((a) => { const t = a.effect && a.effect.getComputedTiming(); return a.playState !== 'running' || !t || t.iterations === Infinity; }), null, { timeout: 3000 }).catch(() => {});
/** Every WCAG A and AA rule the engine knows, against the page as it stands, at rest. */
async function audit(page, state) {
  await settle(page);
  const found = await page.evaluate(() => { const A = window.AccessLint; if (A.clearAllCaches) A.clearAllCaches(); return A.runAudit(document).violations.map((v) => ({ rule: v.ruleId, impact: v.impact, at: v.selector, message: v.message, html: String(v.html || '').slice(0, 120) })); });
  audited++;
  check(`${state}: no rule violations`, found.length === 0, found.map((v) => `[${v.impact}] ${v.rule} at ${v.at}: ${v.message} ${v.html}`).join('\n          '));
  if (shots) await page.screenshot({ path: path.join(shots, `${String(audited).padStart(2, '0')}-${state.replace(/[^a-z0-9]+/gi, '-').toLowerCase()}.png`) });
}

const SIZES = [[1280, 577, 'a short laptop window'], [1366, 641, 'a 1366x768 screen less the browser'], [1024, 600, 'a netbook'], [640, 360, '1280x720 at 200% zoom']];
/** In a small window the screen must scroll rather than clip: its top on screen, its last control reachable, nothing off to the side. */
async function smallWindows(page, state) {
  for (const [w, h, what] of SIZES) {
    await page.setViewportSize({ width: w, height: h });
    await page.waitForTimeout(250);
    const m = await page.evaluate(() => {
      const el = window.__cg.ui[window.__cg.ui.screen].el, box = el.getBoundingClientRect();
      const seen = (k) => k.getClientRects().length > 0;
      el.scrollTop = 0;
      const top = Math.min(...[...el.querySelectorAll('.panel, .logo')].filter(seen).map((k) => k.getBoundingClientRect().top));
      const controls = [...el.querySelectorAll('button, input, select, a[href]')].filter(seen);
      el.scrollTop = el.scrollHeight;
      const bottom = Math.max(...controls.map((k) => k.getBoundingClientRect().bottom));
      const r = { top: Math.round(top - box.top), under: Math.round(bottom - box.bottom), sideways: el.scrollWidth - el.clientWidth, page: document.documentElement.scrollWidth - window.innerWidth, tall: el.scrollHeight, room: el.clientHeight };
      el.scrollTop = 0;
      return r;
    });
    check(`${state} at ${w}x${h} (${what}): ${m.tall > m.room ? 'scrolls' : 'fits'}, nothing clipped`, m.top >= 0 && m.under <= 1 && m.sideways <= 1 && m.page <= 1, JSON.stringify(m));
    // a script can always scroll it; a player has the wheel, over the words rather than a button. A rule on #ui once let the
    // wheel fall through those words to the valley behind, and the check above never noticed
    if (m.tall > m.room + 1) {
      const at = await page.evaluate(() => {
        const el = window.__cg.ui[window.__cg.ui.screen].el;
        el.scrollTop = 0;
        const b = [...el.querySelectorAll('.panel h2, .panel h3, .panel p, .tagline')].map((k) => k.getBoundingClientRect()).find((r) => r.width > 0 && r.top >= 0 && r.bottom <= window.innerHeight);
        if (!b) return null;
        const x = b.x + Math.min(b.width / 2, 60), y = b.y + b.height / 2, e = document.elementFromPoint(x, y);
        return { x, y, on: e ? e.tagName.toLowerCase() + (typeof e.className === 'string' && e.className ? `.${e.className.trim().split(/\s+/).join('.')}` : '') : 'nothing' };
      });
      let y = 0;
      if (at) {
        await page.mouse.move(at.x, at.y);
        await page.mouse.wheel(0, 200);
        await page.waitForFunction(() => window.__cg.ui[window.__cg.ui.screen].el.scrollTop > 0, null, { timeout: 2000 }).catch(() => {});
        y = await page.evaluate(() => { const el = window.__cg.ui[window.__cg.ui.screen].el, t = el.scrollTop; el.scrollTop = 0; return t; });
      }
      check(`${state} at ${w}x${h}: the mouse wheel over its words scrolls it`, y > 0, at ? `${Math.round(y)} px; the wheel was over ${at.on}` : 'no words on screen to put the pointer on');
    }
  }
  await page.setViewportSize({ width: 1280, height: 720 });
  await page.waitForTimeout(250);
}

/** At the campfire in the same small windows, and one held upright: no panel covers another (the tally sheet, the Cuckoo's
 *  card, the stage, the banner, the chat), with the column scrolled to its top and to its foot; nothing runs off the side;
 *  the mouse reaches every Vote button and every card on the stage; and the talk's newest line can be read. These panels
 *  once covered each other in any window under about 1000x600. Then: a new line in the talk moves nothing under the pointer,
 *  the Vote column pinned to a narrow sheet stays under its own heading, the emote menu opens over the panels, and a window
 *  held upright has the stage before the sheet in the page as on screen. The fire's clock stops while the window changes shape. */
/** Held upright, the fire's panels stand in one column that scrolls. Scrolled down to the sheet, with the talk across the
 *  column's top and the chat full (each new line drops the oldest), new lines move nothing: the browser once held a chat
 *  line still on screen by scrolling the whole column, a line at a time, under a click aimed at a Vote button. And a click
 *  on the fold of the tally sheet leaves the fold under the pointer, so a second click folds it back. */
async function campfireColumn(page, where) {
  const m = await page.evaluate(async () => {
    const q = (sel) => document.querySelector(sel), col = q('.campui'), talk = q('.camp-talk'), hud = window.__cg.ui.hud;
    const frame = () => new Promise((r) => window.requestAnimationFrame(() => window.requestAnimationFrame(r)));
    for (let i = 0; i < 32; i++) hud.chatLine('Rusty', `Line ${i}: I saw somebody by the crate`);
    await frame();
    const t = talk.getBoundingClientRect(), c = col.getBoundingClientRect();
    col.scrollTop += t.top - c.top + t.height / 2;
    await frame();
    const scrolled = col.scrollTop, mark = () => [q('.camp-stage'), q('.camp-sheet'), q('.evidence .act button:not([hidden])')].map((k) => (k ? k.getBoundingClientRect().top : 0)), was = mark();
    for (let i = 0; i < 3; i++) { hud.chatLine('Marge', `And another thing, ${i}`); await frame(); }
    const now = mark(), out = { scrolled, after: col.scrollTop, moved: Math.max(...now.map((y, i) => Math.abs(y - was[i]))) };
    col.scrollTop = 0;
    const f = q('.camp-sheet .fold');
    f.scrollIntoView({ block: 'nearest' });
    const r = f.getBoundingClientRect();
    out.fold = { x: r.left + r.width / 2, y: r.top + r.height / 2 };
    return out;
  });
  check(`${where}: scrolled to the sheet, new chat lines move nothing`, m.scrolled > 0 && m.after === m.scrolled && m.moved < 0.5, JSON.stringify({ scrolled: m.scrolled, after: m.after, moved: m.moved }));
  // the fold, from the top of the column, from a column scrolled down to it and from one scrolled to its end: folding there
  // takes away what was below the fold, and the column was once pulled down under the pointer, the second click landing on
  // a poll card (and later only part of the way back, when what was left was shorter than the screen)
  for (const from of ['top', 'scrolled', 'end']) {
    const at = await page.evaluate((from) => {
      const col = document.querySelector('.campui'), f = document.querySelector('.camp-sheet .fold');
      col.scrollTop = 0;
      if (from === 'scrolled') col.scrollTop += f.getBoundingClientRect().top - col.getBoundingClientRect().top - 12;
      else if (from === 'end') col.scrollTop = col.scrollHeight;
      else f.scrollIntoView({ block: 'nearest' });
      const r = f.getBoundingClientRect();
      return { x: r.left + r.width / 2, y: r.top + r.height / 2, scrollTop: col.scrollTop };
    }, from);
    const fold = () => page.evaluate(([x, y]) => {
      const f = document.querySelector('.camp-sheet .fold'), e = document.elementFromPoint(x, y);
      return { open: f.getAttribute('aria-expanded'), under: !!e && (e === f || f.contains(e)), scrollTop: document.querySelector('.campui').scrollTop };
    }, [at.x, at.y]);
    await page.mouse.click(at.x, at.y);
    await page.waitForTimeout(150);
    const folded = await fold();
    await page.mouse.click(at.x, at.y);
    await page.waitForTimeout(150);
    const back = await fold();
    check(`${where}: the tally sheet's fold stays under the pointer${{ top: '', scrolled: ' with the column scrolled down to it', end: ' with the column scrolled to its end' }[from]}, and a second click opens the sheet again`,
      folded.open === 'false' && folded.under && back.open === 'true' && back.under, JSON.stringify({ scrolledTo: at.scrollTop, folded, back }));
    // the sheet left open, whatever the clicks did, so that a fold that failed here does not hide the Vote buttons from what follows
    await page.evaluate(() => { const f = document.querySelector('.camp-sheet .fold'); if (f.getAttribute('aria-expanded') === 'false') f.click(); });
  }
  // the chat opened from the keyboard with its field out of sight: the column scrolls to show it, and goes back when the
  // chat closes, so the pointer is over what it was over before Enter
  const end = await page.evaluate(() => { const col = document.querySelector('.campui'); if (document.activeElement) document.activeElement.blur(); col.scrollTop = col.scrollHeight; return col.scrollTop; });
  await press(page, 'Enter', 200);
  const opened = await page.evaluate(() => ({ open: window.__cg.ui.hud.chatOpen, scrollTop: document.querySelector('.campui').scrollTop }));
  await page.keyboard.type('just looking');
  await press(page, 'Escape', 200);
  const closed = await page.evaluate(() => ({ open: window.__cg.ui.hud.chatOpen, scrollTop: document.querySelector('.campui').scrollTop }));
  check(`${where}: the chat opened with the column scrolled to its foot shows its field, and closing it puts the column back`,
    opened.open && !closed.open && Math.abs(closed.scrollTop - end) <= 1, JSON.stringify({ end, opened, closed }));
  // what the fire shows changing under a resting pointer: riders saying they are ready in the talk, picks coming in at the
  // poll. Each once pushed the rest of the column down a line or more, and a click aimed at one rider's Vote, or at the
  // second card, landed on the rider above, or on the first card
  const still = await page.evaluate(async () => {
    const st = window.__cg.state, s = st.g.s, me = st.myId;
    const frame = () => new Promise((r) => window.requestAnimationFrame(() => window.requestAnimationFrame(r)));
    const tops = () => [...document.querySelectorAll('.camp-sheet .fold, .evidence .act button:not([hidden]), .camp-stage .choice, .camp-stage .slot')].map((k) => k.getBoundingClientRect().top);
    const others = [...st.roster.values()].filter((r) => r.id !== me && (st.g.sub === 'talk' || r.team === 'posse')).map((r) => r.id); // only the posse picks
    const was = tops();
    let moved = 0, steps = 0;
    const look = async () => { await frame(); steps++; moved = Math.max(moved, ...tops().map((y, i) => Math.abs(y - was[i]))); };
    if (st.g.sub === 'talk') {
      const saved = s.ready;
      for (let i = 1; i <= others.length; i++) { s.ready = others.slice(0, i); await look(); }
      s.ready = saved; await frame();
      return { sub: 'talk', moved, steps };
    }
    const saved = s.pollVotes, votes = {};
    for (const side of ['a', 'b']) for (const id of others) { votes[id] = side; s.pollVotes = { ...saved, ...votes }; await look(); }
    s.pollVotes = saved; await frame();
    return { sub: 'poll', moved, steps };
  });
  check(`${where}: ${still.sub === 'talk' ? 'riders saying they are ready move' : 'picks coming in, and changing sides, move'} nothing under the pointer`, still.steps > 0 && still.moved < 0.5, JSON.stringify(still));
  await page.evaluate(() => { document.querySelector('.campui').scrollTop = 0; });
}

const bannerAt = new Map(); // window size -> the banner's height at the talk
async function campfireWindows(page, state) {
  await page.evaluate(() => {
    window.__cg.net.local.stop();
    const hud = window.__cg.ui.hud;
    hud.chatLine('Rusty', 'I saw somebody by the crate before the birds came'); hud.chatLine('Marge', 'Not me. I was on the horse the whole way');
  });
  for (const [w, h, what] of [...SIZES, [600, 800, 'a window held upright'], [360, 640, 'a phone-sized window held upright']]) {
    await page.setViewportSize({ width: w, height: h });
    await page.waitForTimeout(250);
    const m = await page.evaluate(() => {
      const q = (sel) => document.querySelector(sel), col = q('.campui');
      const els = { sheet: q('.camp-sheet'), card: q('.camp-secret'), stage: q('.camp-stage'), banner: q('.hud-topwrap'), chat: q('.hud-chat') };
      const seen = (k) => !!k && k.getClientRects().length > 0;
      // what is drawn of a panel: its box, cut by every ancestor that clips it (a sheet that scrolls, the column)
      const drawn = (k) => {
        if (!seen(k)) return null;
        const r = k.getBoundingClientRect(); let l = r.left, t = r.top, rr = r.right, b = r.bottom;
        for (let a = k.parentElement; a; a = a.parentElement) {
          const cs = window.getComputedStyle(a);
          if (cs.overflowX !== 'visible' || cs.overflowY !== 'visible') { const ar = a.getBoundingClientRect(); l = Math.max(l, ar.left); t = Math.max(t, ar.top); rr = Math.min(rr, ar.right); b = Math.min(b, ar.bottom); }
        }
        return rr - l >= 1 && b - t >= 1 ? { l, t, r: rr, b } : null;
      };
      const names = Object.keys(els), overlaps = new Set();
      for (const end of [0, 1]) {
        col.scrollTop = end ? col.scrollHeight : 0;
        const bx = names.map((n) => drawn(els[n]));
        for (let i = 0; i < names.length; i++) for (let j = i + 1; j < names.length; j++) {
          const a = bx[i], b = bx[j];
          if (a && b && Math.min(a.r, b.r) - Math.max(a.l, b.l) > 1 && Math.min(a.b, b.b) - Math.max(a.t, b.t) > 1) overlaps.add(`${names[i]} and ${names[j]}`);
        }
      }
      col.scrollTop = 0;
      const sideways = col.scrollWidth - col.clientWidth, wide = document.documentElement.scrollWidth - window.innerWidth;
      const reach = (k) => {
        k.scrollIntoView({ block: 'nearest', inline: 'nearest' });
        const r = k.getBoundingClientRect(), e = document.elementFromPoint(r.left + r.width / 2, r.top + Math.min(r.height / 2, 12));
        return !!e && (e === k || k.contains(e));
      };
      const buttons = [...document.querySelectorAll('.evidence .act button, .camp-stage .choice, .camp-stage .btn')].filter(seen);
      const missed = buttons.filter((k) => !reach(k)).map((k) => (k.getAttribute('aria-label') || k.textContent).trim().slice(0, 32));
      els.sheet.scrollTop = 0; els.sheet.scrollLeft = 0; els.stage.scrollTop = 0; col.scrollTop = 0;
      // a line takes no pointer, so give it one for the test: whatever the point then finds is what is drawn over it
      const line = q('.hud-chat .log').lastElementChild;
      let read = false;
      if (line) {
        line.scrollIntoView({ block: 'nearest' });
        const r = line.getBoundingClientRect();
        line.style.pointerEvents = 'auto';
        const e = document.elementFromPoint(r.left + 8, r.top + r.height / 2);
        line.style.pointerEvents = '';
        read = !!e && line.contains(e) && r.top >= 0 && r.bottom <= window.innerHeight;
      }
      col.scrollTop = 0;
      // a new line in the talk moves nothing under the pointer: in a window held upright each one once pushed the stage
      // and the sheet down a line, under a click aimed at someone's Vote
      const tops = () => [els.stage, els.sheet, q('.evidence .act button:not([hidden])')].map((k) => (k ? k.getBoundingClientRect().top : 0));
      const was = tops();
      window.__cg.ui.hud.chatLine('Hank', 'One more thing about that crate, and then I am done');
      const still = tops().every((t, i) => Math.abs(t - was[i]) < 0.5);
      // pinned to the side of a sheet narrower than its table, the Vote column stays under its own heading and at the
      // sheet's edge, scrolled either way: no other heading over it, no count beside it
      const act = q('.evidence tbody td.act'), vhead = q('.evidence thead th:last-child'), pinned = window.getComputedStyle(act).position === 'sticky';
      let voteCol = true;
      for (const x of [0, els.sheet.scrollWidth]) {
        els.sheet.scrollLeft = x;
        const a = act.getBoundingClientRect(), v = vhead.getBoundingClientRect(), edge = els.sheet.getBoundingClientRect().left + els.sheet.clientLeft + els.sheet.clientWidth;
        if (Math.abs(a.left - v.left) > 1 || Math.abs(a.right - v.right) > 1 || (pinned && a.right < edge - 1)) voteCol = false;
      }
      els.sheet.scrollLeft = 0;
      // held upright, the window draws the night's business above the sheet: the page, and so Tab, goes the same way
      const upright = window.matchMedia('(orientation: portrait) and (max-width: 900px)').matches;
      const order = !!(els.stage.compareDocumentPosition(els.sheet) & window.Node.DOCUMENT_POSITION_FOLLOWING) && els.stage.getBoundingClientRect().top < els.sheet.getBoundingClientRect().top;
      // the emote menu (B) opens over the fire's panels
      window.__cg.ui.toggleEmotes(true);
      const emotes = [...document.querySelectorAll('.emotes .emote')];
      const hit = emotes.filter((k) => { const r = k.getBoundingClientRect(), e = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2); return !!e && (e === k || k.contains(e)); }).length;
      window.__cg.ui.toggleEmotes(false);
      return { overlaps: [...overlaps], sideways, wide, buttons: buttons.length, missed, card: seen(els.card), read, inColumn: col.contains(els.chat), still, voteCol, pinned, upright, order, emotes: `${hit}/${emotes.length}`, allEmotes: hit === emotes.length && hit > 0 };
    });
    check(`${state} at ${w}x${h} (${what}): no panel covers another${m.card ? ', the Cuckoo\'s card included' : ''}, nothing off the side, and the mouse reaches all ${m.buttons} of its buttons`,
      !m.overlaps.length && m.sideways <= 0 && m.wide <= 0 && !m.missed.length && m.buttons > 0, JSON.stringify(m));
    check(`${state} at ${w}x${h}: the talk's newest line can be read, in the campfire's column`, m.read && m.inColumn, JSON.stringify({ read: m.read, inColumn: m.inColumn }));
    check(`${state} at ${w}x${h}: a new line in the talk moves nothing under the pointer, and the Vote column${m.pinned ? ', pinned to the side,' : ''} stays under its own heading`, m.still && m.voteCol, JSON.stringify({ still: m.still, voteCol: m.voteCol }));
    check(`${state} at ${w}x${h}: the emote menu opens over the fire's panels, every emote in reach of the mouse`, m.allEmotes, m.emotes);
    // the banner says what part of the night it is, and the column starts below it: it keeps one height all night
    const banner = await page.evaluate(() => Math.round(document.querySelector('.hud-top').getBoundingClientRect().height * 10) / 10);
    const key = `${w}x${h}`;
    if (!bannerAt.has(key)) bannerAt.set(key, banner);
    else check(`${state} at ${w}x${h}: the banner is as tall as it was at the talk, so nothing below it has moved`, Math.abs(banner - bannerAt.get(key)) < 0.5, `talk ${bannerAt.get(key)} px, now ${banner} px`);
    if (m.upright) check(`${state} at ${w}x${h}: the stage comes before the sheet in the page, as it is drawn, so Tab takes it first`, m.order);
    if (m.upright) await campfireColumn(page, `${state} at ${w}x${h}`);
  }
  await page.setViewportSize({ width: 1280, height: 720 });
  await page.waitForTimeout(250);
  await page.evaluate(() => window.__cg.net.local.start());
}

const server = arg('url', '') ? { url: arg('url', ''), stop() {} } : await boot();
const browser = await chromium.launch({ args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
const errors = [];
try {
  if (shots) mkdirSync(shots, { recursive: true });
  const page = await browser.newPage({ viewport: { width: 1280, height: 720 }, deviceScaleFactor: 1 });
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
  await page.goto(`${server.url}/?q=low&mute=1&name=Ada&debug=1`);
  await page.waitForFunction(() => window.__cg && window.__cg.ui.screen === 'menu', null, { timeout: 120000 });
  await page.evaluate(engine);
  const me = () => page.evaluate(() => window.__cg.state.myId);
  let f, c;

  // --- the title screen -------------------------------------------------------------
  stop('Title');
  await audit(page, 'title');
  await smallWindows(page, 'title');
  f = await tabTo(page, (x) => x.name === 'Settings');
  check('Tab reaches "Settings"', f);
  await press(page, 'Enter', 200);
  c = await card(page);
  check('Enter opens it as a named dialog with the keyboard inside', isDialog(c, 'Settings'), JSON.stringify(c));
  await audit(page, 'settings');
  const stops = [];
  for (let i = 0; i < 25; i++) { await page.keyboard.press('Tab'); stops.push(await focus(page)); }
  const behind = stops.filter((x) => !x.none && !x.inCard), within = new Set(stops.filter((x) => x.inCard).map((x) => x.name));
  check(`25 presses of Tab reach ${within.size} controls of the card and nothing behind it`, behind.length === 0 && within.size >= 5, `behind the card: ${behind.map((x) => x.name).join(', ')}`);
  f = await tabTo(page, (x) => x.type === 'range' && x.name === 'Field of view');
  const slider = () => page.evaluate(() => { const a = document.activeElement, out = a.parentElement.querySelector('output'); return { says: a.getAttribute('aria-valuetext'), shown: out ? out.textContent : null }; });
  const was = f ? await slider() : null;
  await press(page, 'ArrowRight');
  const now = f ? await slider() : null;
  check('a slider says its value as it is written beside it', f && now.says === now.shown && now.says !== was.says && /\d/.test(now.says), JSON.stringify([was, now]));
  await press(page, 'ArrowLeft');
  await press(page, 'Escape', 200);
  f = await focus(page);
  check('Escape closes the card and hands the keyboard back to "Settings"', !(await card(page)) && f.name === 'Settings' && f.inMenu && (await inert(page)) === 0, JSON.stringify(f));
  f = await tabTo(page, (x) => x.name === 'How to play');
  await press(page, 'Enter', 200);
  c = await card(page);
  check('"How to play" opens with the keyboard on its one button', isDialog(c, 'How to play') && c.on === 'Got it', JSON.stringify(c));
  await audit(page, 'how to play');
  await press(page, 'Enter', 200);
  f = await focus(page);
  check('Enter closes it and hands the keyboard back', !(await card(page)) && f.name === 'How to play' && f.inMenu, JSON.stringify(f));

  // --- the lobby ----------------------------------------------------------------------
  stop('Lobby');
  f = await tabTo(page, (x) => x.name === 'Ride solo with bots');
  check('Tab reaches "Ride solo with bots"', f);
  await press(page, 'Enter');
  await page.waitForFunction(() => window.__cg.ui.screen === 'lobby' && window.__cg.state.myId, null, { timeout: 60000 });
  await page.waitForTimeout(500);
  f = await focus(page);
  check('the lobby takes the keyboard when it opens, and not on a button', f.inLobby && f.tag !== 'button', JSON.stringify(f));
  await audit(page, 'lobby');
  await smallWindows(page, 'lobby');
  f = await tabTo(page, (x) => x.cls.includes('card') && x.name.startsWith('Tail'));
  check('Tab reaches the chameleon cards', f);
  await press(page, 'Space', 400);
  const role = await page.evaluate(() => (window.__cg.state.lobby.players.find((p) => p.id === window.__cg.state.myId) || {}).role);
  check('Space on a card picks that chameleon, and the card says it is picked', role === 'tail' && (await focus(page)).pressed === 'true', `role ${role}`);
  // the stepper counts the bots that will ride, the ones waiting to fill an empty saddle included
  const bots = () => page.evaluate(() => Number(document.querySelector('.lobby .bots output').textContent));
  const before = await bots();
  f = await tabTo(page, (x) => x.name === 'Invite a bot rider');
  await press(page, 'Enter', 400);
  check('Enter on "Invite a bot rider" adds one', f && (await bots()) === before + 1, `${before} -> ${await bots()}`);
  f = await tabTo(page, (x) => x.name === 'Ride out');
  check('Tab reaches "Ride out"', f);
  await press(page, 'Enter');

  // --- the role card and the plan map ---------------------------------------------------
  stop('Role card');
  await page.waitForFunction(() => window.__cg.ui.screen === 'game' && window.__cg.ui.modal, null, { timeout: 60000 });
  await page.waitForTimeout(400);
  c = await card(page);
  check('the role card is a named dialog with the keyboard on "Saddle up"', isDialog(c, /\S/) && c.on === 'Saddle up', JSON.stringify(c));
  await audit(page, 'role card');
  await press(page, 'Enter');
  await page.waitForFunction(() => window.__cg.ui.map.open && window.__cg.state.g.ph === 'trail', null, { timeout: 60000 });
  await page.waitForTimeout(500);

  stop('Plan map');
  const myVote = () => page.evaluate(() => (window.__cg.state.g.s.votes || {})[window.__cg.state.myId] ?? null);
  f = await focus(page);
  check('the keyboard is on the map, not on a nest', f.cls.includes('mappanel'), JSON.stringify(f));
  await press(page, 'Space'); await press(page, 'Enter', 300);
  check('a key still on its way down picks no nest', (await myVote()) === null, `voted ${await myVote()}`);
  await audit(page, 'plan map');
  const nests = new Set();
  for (let i = 0; i < 6; i++) { await page.keyboard.press('Tab'); const x = await focus(page); if (x.cls.includes('nest')) nests.add(x.name); }
  check(`Tab walks the nests on offer (${nests.size})`, nests.size >= 2, [...nests].join(' | '));
  f = await tabTo(page, (x) => x.cls.includes('nest'));
  await press(page, 'Enter', 500);
  const voted = await page.evaluate((id) => { const n = id && window.__cg.ui.ctx.world.nests.find((x) => x.id === id); return n ? n.name : null; }, await myVote());
  check('Enter on a nest votes for it', f && voted && f.name.startsWith(voted), `on "${f && f.name}", voted ${voted}`);
  await phase(page, 'trail', 'travel');
  await page.waitForTimeout(800);

  // --- in the saddle: the HUD and the pause card -----------------------------------------
  stop('Trail and pause');
  check('the map folds itself when the posse rides, and leaves nothing out of reach', !(await page.evaluate(() => window.__cg.ui.map.open)) && (await inert(page)) === 0);
  await audit(page, 'trail HUD');
  await press(page, 'Escape', 300);
  c = await card(page);
  check('Escape pauses: a named dialog, the keyboard on the way back', isDialog(c, 'Hold your horses') && c.on === 'Back to the valley', JSON.stringify(c));
  await audit(page, 'pause');
  f = await tabTo(page, (x) => x.inCard && x.name === 'Settings');
  await press(page, 'Enter', 200);
  check('Settings opens from the pause card', f && isDialog(await card(page), 'Settings'));
  await press(page, 'Escape', 200);
  check('and Escape returns to the pause card, not to the game', isDialog(await card(page), 'Hold your horses'));
  f = await tabTo(page, (x) => x.inCard && x.name === 'How to play');
  await press(page, 'Enter', 200);
  const help = await card(page);
  await press(page, 'Enter', 200);
  check('"How to play" opens from the pause card and returns to it', f && isDialog(help, 'How to play') && isDialog(await card(page), 'Hold your horses'));
  f = await tabTo(page, (x) => x.inCard && x.name === 'Leave the posse');
  await press(page, 'Enter', 200);
  c = await card(page);
  check('leaving asks first, with the keyboard on "Stay"', f && isDialog(c, /\?$/) && c.on === 'Stay', JSON.stringify(c));
  await audit(page, 'leave card');
  await press(page, 'Enter', 200);
  check('"Stay" returns to the pause card with the ride still on', isDialog(await card(page), 'Hold your horses') && (await page.evaluate(() => window.__cg.ui.screen)) === 'game');
  await press(page, 'Escape', 200);
  check('Escape closes the pause card and leaves nothing out of reach', !(await card(page)) && (await inert(page)) === 0);

  // --- the raid and the showdown: the HUD only, the play needs hands ------------------------
  stop('Raid and showdown');
  await dbg(page, 'skip'); await phase(page, 'raid');
  await page.waitForTimeout(2500);
  await page.evaluate(() => { const u = window.__cg.ui; u.closeOverlay(true); u.map.close(); });
  await audit(page, 'raid HUD');
  await dbg(page, 'alarm'); await phase(page, 'showdown', 'fight');
  await page.waitForTimeout(1500);
  await audit(page, 'showdown HUD');

  // --- the campfire ----------------------------------------------------------------------------
  stop('Campfire');
  // ride this fire as the Cuckoo: the Cuckoo's own card is the panel most likely to crowd the others
  await dbg(page, 'cuckoo');
  await dbg(page, 'win'); await phase(page, 'campfire', 'talk');
  await page.waitForTimeout(600);
  await audit(page, 'campfire, talking');
  await campfireWindows(page, 'the campfire talk');
  f = await tabTo(page, (x) => x.name.startsWith('Call a vote on '));
  check('Tab reaches a "Call a vote on ..." button', f, 'the game kept Tab for itself');
  await press(page, 'Enter');
  const called = await phase(page, 'campfire', 'vote', 8000).then(() => true, () => false);
  // the moment the vote comes up, a click from a pointer left resting where the talk's buttons were presses nothing:
  // the vote's own buttons take the place of the talk's, and a click meant for "I've said my piece" cast a vote. The
  // rider who calls a vote has voted to throw out, so a click on "Let them stay" that got through would show
  const fresh = await (await page.waitForFunction(() => {
    const b = [...document.querySelectorAll('.camp-stage .btn')].find((k) => /Let them stay/.test(k.textContent)), r = b && b.getBoundingClientRect();
    return r && r.width > 0 ? { x: r.left + r.width / 2, y: r.top + r.height / 2 } : null;
  }, null, { timeout: 3000 })).jsonValue();
  await page.mouse.click(fresh.x, fresh.y);
  await page.waitForTimeout(300);
  const early = await page.evaluate(() => { const v = window.__cg.state.g.s.vote; return v ? v.votes[window.__cg.state.myId] ?? null : 'the vote is over'; });
  check('A click the moment the vote comes up changes nothing: a pointer resting there was aiming at the talk', early === 1, `my vote: ${early} (1 is the caller's own, to throw out)`);
  check('Enter calls the vote, and does not open the chat box', called && (await focus(page)).tag !== 'input', JSON.stringify(await focus(page)));
  await page.waitForTimeout(400);
  await audit(page, 'campfire, voting');
  f = await tabTo(page, (x) => x.name.startsWith('Let them stay'));
  await press(page, 'Space', 500);
  const mine = await page.evaluate(() => { const v = window.__cg.state.g.s.vote; return v ? v.votes[window.__cg.state.myId] : 'the vote is over'; });
  check('Space on "Let them stay" casts that vote, and the button says so', f && mine === 0 && (await focus(page)).pressed === 'true', `my vote: ${mine}`);
  await page.waitForFunction(() => { const g = window.__cg.state.g; return g.ph === 'campfire' && (g.sub === 'talk' || g.sub === 'poll'); }, null, { timeout: 90000 });
  if (await page.evaluate(() => window.__cg.state.g.sub === 'talk')) await dbg(page, 'skip');
  await phase(page, 'campfire', 'poll');
  await page.waitForTimeout(600);
  await audit(page, 'campfire, the poll');
  await campfireWindows(page, 'the campfire poll');
  f = await tabTo(page, (x) => x.cls.includes('choice'));
  await press(page, 'Enter', 500);
  const side = await page.evaluate(() => (window.__cg.state.g.s.pollVotes || {})[window.__cg.state.myId] ?? null);
  check('Enter on a would-you-rather card picks it, and the card says so', f && (side === 'a' || side === 'b') && (await focus(page)).pressed === 'true', `my side: ${side}`);

  // --- the last day, and how the ride ended ---------------------------------------------------------
  stop('The Roost and the results');
  await dbg(page, 'day', { n: 3 }); await phase(page, 'trail');
  await dbg(page, 'skip'); await phase(page, 'boss');
  await page.waitForTimeout(1500);
  await page.evaluate(() => { const u = window.__cg.ui; u.closeOverlay(true); u.map.close(); });
  await audit(page, 'the Roost HUD');
  await dbg(page, 'ambush'); await phase(page, 'boss', 'fight');
  await dbg(page, 'skip'); await phase(page, 'getaway');
  await page.waitForTimeout(1500);
  await audit(page, 'getaway HUD');
  await dbg(page, 'skip'); await phase(page, 'ending');
  await page.waitForFunction(() => window.__cg.ui.results.open, null, { timeout: 60000 });
  await page.waitForTimeout(1500);
  f = await focus(page);
  check('the results take the keyboard, on "Ride again"', f.inResults && f.name === 'Ride again', JSON.stringify(f));
  await audit(page, 'results');
  const reach = await page.evaluate(() => { const u = window.__cg.ui; return { others: [...u.root.children].filter((el) => el !== u.results.el && !el.inert).length, canvas: u.ctx.canvas.inert }; });
  check('everything behind the results is out of reach', reach.others === 0 && reach.canvas, JSON.stringify(reach));
  const walk = [];
  for (let i = 0; i < 12; i++) { await page.keyboard.press('Tab'); walk.push(await focus(page)); }
  check('Tab stays within the results', walk.every((x) => x.none || x.inResults) && walk.some((x) => x.name === 'Leave'), walk.filter((x) => !x.none && !x.inResults).map((x) => x.name).join(', '));
  f = await tabTo(page, (x) => x.name === 'Ride again');
  await press(page, 'Enter');
  const again = await page.waitForFunction(() => window.__cg.ui.screen === 'lobby', null, { timeout: 20000 }).then(() => true, () => false);
  await page.waitForTimeout(400);
  f = await focus(page);
  check('Enter on "Ride again" brings the posse back to the lobby, keyboard and all', again && f.inLobby && (await inert(page)) === 0 && (await me()) !== null, JSON.stringify(f));
} catch (err) {
  errors.push(`the walk stopped: ${err.stack || err.message}`);
} finally {
  await browser.close();
  server.stop();
}
const failed = checks.filter((x) => !x.ok);
say(`\n${checks.length} checks, ${failed.length} failed; ${audited} states audited against the rules.`);
if (failed.length) say(`failed:\n  ${failed.map((x) => x.what).join('\n  ')}`);
if (errors.length) say(`errors:\n  ${errors.join('\n  ')}`);
process.exitCode = failed.length || errors.length ? 1 : 0;
