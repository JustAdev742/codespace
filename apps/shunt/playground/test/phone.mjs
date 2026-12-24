// The built playground under thumbs: node playground/test/phone.mjs [folder for pictures]; needs playground/dist (npm run build -w playground).
// Real touch events on five screens, upright and sideways, with a notch and without: nothing lies on top of anything else or outside the
// safe part of the screen, everything is big enough for a finger, and two thumbs drive, slide between the pedals and use every tool.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { serve } from '../../tools/serve.mjs';
let playwright; try { playwright = createRequire(import.meta.url)('playwright'); } catch { playwright = createRequire(execFileSync('npm', ['root', '-g'], { encoding: 'utf8' }).trim() + '/x.js')('playwright'); }
const dist = fileURLToPath(new URL('../dist', import.meta.url)).replace(/\/$/, ''), pictures = process.argv[2], server = await serve(dist, 0, true), browser = await playwright.chromium.launch({ args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });

/** name, width, height, unsafe edges: top, right, bottom, left [CSS px] */
const screens = [['small upright', 320, 568, [0, 0, 0, 0]], ['small sideways', 568, 320, [0, 0, 0, 0]], ['notch upright', 393, 852, [59, 0, 34, 0]], ['notch sideways', 852, 393, [0, 59, 21, 59]], ['tablet', 1024, 768, [0, 0, 0, 0]]];

async function open([name, width, height, [top, right, bottom, left]], query, f) {
  const t = performance.now(), context = await browser.newContext({ viewport: { width, height }, deviceScaleFactor: 1, isMobile: true, hasTouch: true }), page = await context.newPage(), cdp = await context.newCDPSession(page), errors = []; page.setDefaultTimeout(15000);
  page.on('pageerror', e => errors.push(e.message)); page.on('console', m => { if (m.type() === 'error') errors.push(m.text()); }); await cdp.send('Emulation.setSafeAreaInsetsOverride', { insets: { top, right, bottom, left, topMax: top, rightMax: right, bottomMax: bottom, leftMax: left } });
  await page.goto(`http://127.0.0.1:${server.address().port}/?manualclock&${query}`); await page.waitForFunction(() => globalThis.ready, null, { timeout: 60000 });
  const at = async s => { const r = await page.locator(s).first().boundingBox(); assert.ok(r, `${name}: ${s} cannot be seen`); return { ...r, cx: r.x + r.width / 2, cy: r.y + r.height / 2 }; };
  const touch = (type, ...points) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: points.map(([x, y, id]) => ({ x, y, id })) }), tap = async s => {      // done when the browser has made a click of it
    const b = await at(s); await page.evaluate(() => { globalThis.clicked = false; addEventListener('click', () => { globalThis.clicked = true; }, { once: true }); }); await touch('touchStart', [b.cx, b.cy, 9]); await touch('touchEnd'); await page.waitForFunction(() => globalThis.clicked, null, { polling: 20 });
  };
  const run = seconds => page.evaluate(s => { const g = globalThis.game; if (s) g.run(s, null); const v = g.player.vehicle; return { ...v.controls, kmh: v.speed * 3.6, heading: v.yawRate ?? 0, z: v.position.z, x: v.position.x }; }, seconds);
  /** Every visible control: inside the safe part, at least 40 px high and wide, and clear of the others. */
  const tidy = async (what, selectors, least = 40) => {
    const boxes = await page.evaluate(list => list.flatMap(s => [...document.querySelectorAll(s)].filter(e => e.getClientRects().length).map(e => { const r = e.getBoundingClientRect(); return { s: `${s} ${e.getAttribute('aria-label') ?? e.textContent}`, x: r.left, y: r.top, r: r.right, b: r.bottom, text: e.matches('button, .pedal') ? e.scrollWidth - e.clientWidth : 0 }; })), selectors);
    for (const b of boxes) { const where = `${name}, ${what}, ${b.s}: ${JSON.stringify(b)}`; assert.ok(b.x >= left - 0.5 && b.y >= top - 0.5 && b.r <= width - right + 0.5 && b.b <= height - bottom + 0.5, `outside: ${where}`); assert.ok(b.r - b.x >= least && b.b - b.y >= least, `too small: ${where}`); assert.ok(b.text <= 1, `cut off: ${where}`); }
    for (let i = 0; i < boxes.length; ++i) for (let k = i + 1; k < boxes.length; ++k) { const a = boxes[i], b = boxes[k]; assert.ok(a.r <= b.x + 0.5 || b.r <= a.x + 0.5 || a.b <= b.y + 0.5 || b.b <= a.y + 0.5, `${name}, ${what}: ${a.s} and ${b.s} overlap`); } return boxes.length;
  };
  await f({ page, at, touch, tap, run, tidy, name, upright: height > width, middle: { x: left + (width - left - right) / 2, y: top + (height - top - bottom) / 2 } }); assert.deepEqual(errors, []); if (pictures) await page.screenshot({ path: `${pictures}/phone-${name.replace(/\W+/g, '-')}.png` }); await context.close(); console.log(`ok   ${name} (${((performance.now() - t) / 1000).toFixed(1)} s)`);
}
const tool = async (t, label) => { await t.tap('.quick [aria-label=Tools]'); await t.page.waitForSelector('.bar.open'); const n = await t.page.locator('.bar button').evaluateAll((b, label) => b.findIndex(e => e.textContent.includes(label)), label); await t.tap(`.bar button:nth-child(${n + 1})`); assert.equal(await t.page.locator('.bar.open').count(), 0, 'the sheet closes after a choice'); };

async function thumbs(t) {
  const { at, touch, tap, run, tidy, page, name } = t; assert.equal(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth), 0, 'the page scrolls sideways');
  // ---- the menu, by finger only
  const drive = await at('.menu .go .solid'); assert.ok(drive.y + drive.height <= page.viewportSize().height); await tap('.menu .choices button[data-id=hatch]'); assert.equal(await page.evaluate(() => globalThis.game.player.choice.id), 'hatch'); await tap('.menu .go .solid'); await run(0.05); assert.ok(await page.evaluate(() => !globalThis.game.menu.open));
  assert.equal(await tidy('driving', ['.quick button', '.pedal', '.track', '.dash'], 30), 5 + 3 + 1 + 1);
  // ---- two thumbs at once
  const gas = await at('.pedal.gas'), stop = await at('.pedal.stop'), hand = await at('.pedal.hand'), track = await at('.track'), G = [gas.cx, gas.y + 15, 1], T = d => [track.cx + d, track.cy, 2];
  await touch('touchStart', G); let r = await run(2); assert.ok(r.throttle === 1 && r.kmh > 25, `${name}: throttle ${JSON.stringify(r)}`);
  await touch('touchStart', G, T(0)); await touch('touchMove', G, T(-track.width / 2)); r = await run(0.8); assert.ok(r.steer === 1 && r.throttle === 1, `${name}: full left ${JSON.stringify(r)}`);
  await touch('touchMove', G, T(-track.width)); await touch('touchMove', G, T(0)); r = await run(0.1); assert.ok(Math.abs(r.steer) < 0.05, `${name}: the middle of the track is straight on, also after sliding past its end ${JSON.stringify(r)}`);
  await touch('touchMove', G, T(track.width / 5)); r = await run(0.1); assert.ok(r.steer < -0.2 && r.steer > -0.8, `${name}: a little to the right ${JSON.stringify(r)}`);
  await touch('touchMove', [gas.cx, gas.y + gas.height * 0.85, 1], T(0)); r = await run(0.5); assert.ok(r.throttle > 0.2 && r.throttle < 0.6, `${name}: light throttle ${JSON.stringify(r)}`);
  await touch('touchMove', [stop.cx, stop.y + 10, 1], T(0)); r = await run(0.5); assert.ok(r.brake === 1 && r.throttle === 0, `${name}: from throttle to brake ${JSON.stringify(r)}`);
  await touch('touchMove', [hand.cx, hand.cy, 1], T(0)); r = await run(0.2); assert.ok(r.handbrake === 1 && r.brake === 0, `${name}: to the handbrake ${JSON.stringify(r)}`);
  await touch('touchEnd'); r = await run(0.3); assert.ok(!r.handbrake && !r.brake && !r.throttle && !r.steer, `${name}: hands off ${JSON.stringify(r)}`);
  await touch('touchStart', G); await run(0.2); await touch('touchCancel'); await page.waitForFunction(() => !document.querySelector('.pedal.on'), null, { polling: 20 }); r = await run(0.3); assert.equal(r.throttle, 0, `${name}: the system took the finger away`);      // the browser does not say when it has delivered this one
  await touch('touchStart', [stop.cx, stop.y + 10, 1]); r = await run(4); assert.ok(r.kmh < -3, `${name}: braking at a standstill reverses ${JSON.stringify(r)}`); await touch('touchEnd');
  // ---- buttons, sheet and panels
  await tool(t, 'Manual gears'); await tidy('manual gears', ['.quick button', '.pedal', '.track', '.shifts button', '.dash'], 30); await tap('.quick [aria-label=Reset]'); await tap('.shifts [aria-label="Gear up"]'); assert.equal((await run(0.05)).gear, 2); await tool(t, 'Manual gears');
  await t.tap('.quick [aria-label=Tools]'); assert.ok(await tidy('tools', ['.quick button', '.bar button']) >= 5 + 10); await tap('#view'); assert.equal(await page.locator('.bar.open').count(), 0, 'a touch elsewhere closes the sheet');
  for (const [label, panel] of [['Telemetry', '.telemetry'], ['Tuning', '.tuning']]) { await tool(t, label); await run(0.05); await tidy(label, ['.quick button', panel]); assert.ok(await page.evaluate(p => { const e = document.querySelector(p); return e.scrollWidth <= e.clientWidth; }, panel), `${name}: ${label} is too wide`); await tap(`${panel} [aria-label=Close]`); assert.equal(await page.locator(`${panel}.hidden`).count(), 1); }
  await tap('.quick [aria-label="Slow motion"]'); await run(0.8); assert.equal(await page.evaluate(() => globalThis.game.rate), 0.2); await tap('.quick [aria-label="Slow motion"]'); await tap('.quick [aria-label=Camera]'); assert.equal(await page.evaluate(() => globalThis.game.rig.mode), 'close');
  await tool(t, 'Replay'); await run(0.05); assert.equal(await page.locator('.pads.hidden').count(), 1); await tidy('replay', ['.quick button', '.replay select', '.replay input', '.replay button'], 34); await tap('.replay .quiet'); await run(0.05); assert.equal(await page.locator('.pads.hidden').count(), 0);
}
const checks = screens.map(s => () => open(s, 'car=coupe&place=strip', thumbs));
checks.push(() => open(['side by side', ...screens[2].slice(1)], 'drive&car=sedan&place=versus', async t => {
  await t.page.waitForFunction(() => globalThis.game.session.versus); await t.run(3); await t.tidy('side by side', ['.quick button', '.versus']); assert.equal(await t.page.locator('.pads.hidden').count(), 1);
  // Both cars stand in the picture, above the table.
  const table = await t.at('.versus'), cars = await t.page.evaluate(() => { const g = globalThis.game, p = g.player.view.root.position, c = g.stage.camera; return [0, 5.4].map(z => { const q = p.clone(); q.z += z; q.project(c); return [(q.x + 1) / 2 * innerWidth, (1 - q.y) / 2 * innerHeight]; }); }); for (const [x, y] of cars) assert.ok(x > 20 && x < 373 && y > 110 && y < table.y, `side by side: a car at ${x.toFixed(0)}, ${y.toFixed(0)}`);
}));
checks.push(() => open(['fingers and keys', ...screens[3].slice(1)], 'drive&car=pickup&place=course', async t => {      // a key puts the layout for a keyboard back, a finger the one for thumbs
  const touches = () => t.page.evaluate(() => document.documentElement.classList.contains('touch')); assert.ok(await touches()); await t.page.keyboard.press('KeyC'); assert.ok(!(await touches())); assert.equal(await t.page.locator('.pads.hidden').count(), 1); await t.touch('touchStart', [t.middle.x, t.middle.y, 1]); await t.touch('touchEnd'); assert.ok(await touches());
  await t.touch('touchStart', [(await t.at('.pedal.gas')).cx, (await t.at('.pedal.gas')).y + 10, 1]); await t.page.evaluate(() => dispatchEvent(new Event('blur'))); assert.equal((await t.run(0.3)).throttle, 0, 'a page without the focus lets go of the pedal'); await t.touch('touchEnd');
}));
const two = async () => { for (let f; (f = checks.shift()); ) await f(); }; await Promise.all([two(), two()]);
await browser.close(); server.close(); console.log('PHONE CHECKS PASSED');
