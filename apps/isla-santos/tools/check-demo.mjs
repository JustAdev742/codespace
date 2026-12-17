#!/usr/bin/env node
/**
 * Plays the hosted single-player demo the way a person does, under the restrictions of the
 * strictest host it is published to, and fails if anything a player would notice is broken.
 *
 *   node tools/check-demo.mjs [--no-build] [--quality low|medium|high|ultra] [--shots <dir>]
 *
 * What the host imposes, reproduced here: the page lives under a nested path and gets no query
 * string; its .glb models are served from elsewhere (/_blob/<id>); and a content security policy
 * allows scripts, styles, fonts, images and workers from the page's own files only, no eval, no
 * connections to other hosts, and no fetch() of blob: or data: addresses.
 *
 * What it does: builds the demo (tools/build-demo.mjs --test-assets), serves it that way on a
 * free port, opens it in Chromium as an ordinary browser (navigator.webdriver hidden, so the
 * title screen and mouse capture behave as they do for a person), then: Free Roam from the
 * title, walk, pause and resume, draw a weapon with the keyboard and fire it with the mouse,
 * holster, get into a car with F and drive it. Then the same build on a phone held upright, with
 * fingers only: the game turns sideways, Free Roam, the stick, a camera drag, the door button and
 * the accelerator. Every step is checked through the game's debug API; any failed request, script
 * error or policy violation fails the run too.
 *
 * Exit code 0 when every check passed, 1 otherwise. The pictures are software-rendered here, so
 * this proves behaviour, not frame rate.
 */
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { chromium } from 'playwright';

const root = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const argv = process.argv.slice(2);
const opt = (k, d) => (argv.includes(k) ? argv[argv.indexOf(k) + 1] : d);
const quality = opt('--quality', 'low');
const shots = opt('--shots', null);
const site = path.join(root, 'dist/demo'), modelDir = path.join(root, 'dist/demo-models');

if (!argv.includes('--no-build')) execFileSync('node', [path.join(root, 'tools/build-demo.mjs'), '--test-assets'], { cwd: root, stdio: 'inherit' });

const PREFIX = '/a/b/';
/**
 * How long a walk of 3 m may take (ms). Behaviour, not speed, is checked: under software
 * rendering a frame takes 0.4 s or more (measured with and without the far city: 0.43 and 0.41 s
 * at quality low), the game simulates at most five 1/60 s steps a frame, and other work on the
 * machine slows it further, so 3 m of walking can take most of a minute.
 */
const WALK_WAIT = 90_000;
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.jpg': 'image/jpeg', '.png': 'image/png', '.webp': 'image/webp', '.woff': 'font/woff', '.woff2': 'font/woff2', '.json': 'application/json' };
const POLICY = [
  "default-src 'none'", "script-src 'self' 'unsafe-inline' 'wasm-unsafe-eval'", "style-src 'self' 'unsafe-inline'",
  "font-src 'self' data:", "img-src 'self' data: blob:", "media-src 'self' data: blob:", "connect-src 'self'",
  "worker-src 'self' blob:", "base-uri 'none'", "form-action 'none'",
].join('; ');

const names = JSON.parse(fs.readFileSync(path.join(modelDir, 'models.json'), 'utf8'));
const modelFetches = new Set();
const server = http.createServer((req, res) => {
  const url = decodeURIComponent((req.url ?? '/').split('?')[0]);
  const head = { 'content-security-policy': POLICY, 'x-content-type-options': 'nosniff' };
  const send = (file, type) => {
    res.writeHead(200, { ...head, 'content-type': type });
    fs.createReadStream(file).pipe(res);
  };
  if (url.startsWith('/_blob/test-')) {
    const file = url.slice('/_blob/test-'.length);
    if (!names[file]) return void res.writeHead(404, head).end('no such model');
    modelFetches.add(file);
    return send(path.join(modelDir, file), 'model/gltf-binary');
  }
  if (!url.startsWith(PREFIX)) return void res.writeHead(404, head).end('outside the page folder');
  const file = path.join(site, url.slice(PREFIX.length) || 'index.html');
  if (!file.startsWith(site) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) return void res.writeHead(404, head).end('missing');
  send(file, TYPES[path.extname(file)] ?? 'application/octet-stream');
});
await new Promise((ok) => server.listen(0, '127.0.0.1', ok));
const port = server.address().port;

const results = [];
const check = (name, pass, detail = '') => {
  results.push({ name, pass: !!pass, detail });
  console.log(`${pass ? 'ok  ' : 'FAIL'} ${name}${detail ? `  (${detail})` : ''}`);
};

const browser = await chromium.launch({ args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist', '--disable-blink-features=AutomationControlled', '--autoplay-policy=no-user-gesture-required'] });
const failedRequests = [], scriptErrors = [], violations = new Set();
/** A page of a new browser context, with everything that goes wrong on it recorded. */
async function open(options) {
  const context = await browser.newContext({ deviceScaleFactor: 1, ...options });
  const pg = await context.newPage();
  await pg.exposeFunction('__policyViolation', (v) => violations.add(v));
  await pg.addInitScript((q) => {
    document.addEventListener('securitypolicyviolation', (e) => window.__policyViolation(`${e.violatedDirective} blocked ${String(e.blockedURI).slice(0, 80)}`));
    try { localStorage.setItem('isla-santos.settings.v1', JSON.stringify({ quality: q })); } catch { /* storage may be refused */ }
  }, quality);
  pg.on('response', (r) => { if (r.status() >= 400) failedRequests.push(`${r.status()} ${r.url()}`); });
  pg.on('requestfailed', (r) => failedRequests.push(`${r.url().slice(0, 120)} ${r.failure()?.errorText ?? ''}`));
  pg.on('pageerror', (e) => scriptErrors.push(e.message));
  pg.on('console', (m) => { if (m.type() === 'error') scriptErrors.push(m.text().slice(0, 300)); });
  return pg;
}
/** The page being played: the desktop one first, then the phone. */
let page = await open({ viewport: { width: 1280, height: 720 } });

const call = (name, ...args) => page.evaluate(([n, a]) => window.__ISLA__.call(n, ...a), [name, args]);
const sleep = (ms) => page.waitForTimeout(ms);
/** Poll `read` until `done(value)` or the time is up; returns the last value. */
async function until(read, done, timeoutMs, everyMs = 500) {
  const t0 = Date.now();
  let v = await read();
  while (!done(v) && Date.now() - t0 < timeoutMs) {
    await sleep(everyMs);
    v = await read();
  }
  return v;
}
const shot = async (name) => {
  if (!shots) return;
  fs.mkdirSync(shots, { recursive: true });
  await page.screenshot({ path: path.join(shots, `${name}.png`) });
};
const buttons = (screen) => page.$$eval(`[data-screen="${screen}"] button`, (bs) => bs.map((b) => b.childNodes[0]?.textContent?.trim() ?? ''));

try {
  const t0 = Date.now();
  await page.goto(`http://127.0.0.1:${port}${PREFIX}`);
  await page.waitForFunction(() => window.__ISLA__ && (window.__ISLA__.ready === true || !!window.__ISLA__.error), null, { timeout: 600_000 });
  const bootError = await page.evaluate(() => window.__ISLA__.error);
  check('the game starts', !bootError, bootError ? String(bootError).slice(0, 200) : `${((Date.now() - t0) / 1000).toFixed(0)} s, quality ${quality}`);
  if (bootError) throw new Error('boot failed');

  // Title screen.
  await page.waitForSelector('[data-screen="title"]', { timeout: 60_000 });
  const title = await buttons('title');
  check('title screen offers Free Roam and no online mode', title.includes('Free Roam') && !title.some((b) => /online/i.test(b)), title.join(' | '));
  await shot('1-title');
  await page.click('[data-screen="title"] button:has-text("Free Roam")');
  await until(() => page.$('[data-screen]'), (el) => !el, 20_000);
  check('Free Roam closes the menu', !(await page.$('[data-screen]')));
  check('the mouse is captured for looking around', await page.evaluate(() => !!document.pointerLockElement));

  // Walk.
  const start = await until(() => call('player'), (p) => p.loaded && p.grounded && !p.settling, 120_000);
  check('the player stands on the ground with its model loaded', start.loaded && start.grounded && start.mode === 'onfoot', `mode ${start.mode}, y ${start.position.y.toFixed(1)}`);
  await page.keyboard.down('KeyW');
  // A generous wait: software rendering on a busy machine runs a frame in half a second or more,
  // and the game simulates at most five steps a frame, so it runs slow motion here (WALK_WAIT).
  const walked = await until(() => call('player'), (p) => Math.hypot(p.position.x - start.position.x, p.position.z - start.position.z) > 3, WALK_WAIT);
  await page.keyboard.up('KeyW');
  const stride = Math.hypot(walked.position.x - start.position.x, walked.position.z - start.position.z);
  check('W walks the player forward', stride > 3, `${stride.toFixed(1)} m`);
  await shot('2-street');

  // Pause and resume.
  await page.keyboard.press('Escape');
  await page.waitForSelector('[data-screen="pause"]', { timeout: 20_000 }).catch(() => undefined);
  const pause = await buttons('pause').catch(() => []);
  check('Esc opens the pause menu without entries that restart the page', pause.includes('Resume') && !pause.some((b) => /online|title screen/i.test(b)), pause.join(' | '));
  await shot('3-pause');
  await page.click('[data-screen="pause"] button:has-text("Resume")').catch(() => undefined);
  await until(() => page.$('[data-screen]'), (el) => !el, 20_000);
  check('Resume returns to the game', !(await page.$('[data-screen]')));
  await sleep(1500);

  // Weapons: keyboard to draw, mouse to fire, keyboard to holster.
  const armed = await call('combat');
  check('the player owns the arsenal', armed.owned.length >= 7, `${armed.owned.length} weapons`);
  // 2 steps to the next weapon; the first ones may be hand weapons, so step on to a gun.
  let drawn = armed;
  for (let i = 0; i < 8 && !(drawn.weapon !== 'weapon:fists' && drawn.mag > 0); i++) {
    const was = drawn.weapon;
    await page.keyboard.press('Digit2');
    drawn = await until(() => call('combat'), (c) => c.weapon !== was && c.weapon === c.target, 20_000);
  }
  check('2 steps through the weapons to a gun', drawn.weapon !== 'weapon:fists' && drawn.mag > 0, `${drawn.weapon}, ${drawn.mag} rounds`);
  const shotsBefore = drawn.stats?.shots ?? 0;
  await page.mouse.move(640, 300);
  await page.mouse.down();
  const fired = await until(() => call('combat'), (c) => (c.stats?.shots ?? 0) > shotsBefore, 20_000, 250);
  await page.mouse.up();
  check('the left mouse button fires it', (fired.stats?.shots ?? 0) > shotsBefore, `${(fired.stats?.shots ?? 0) - shotsBefore} shots, ${fired.mag} left in the magazine`);
  await shot('4-weapon');
  await page.keyboard.press('KeyX');
  const holstered = await until(() => call('combat'), (c) => c.weapon === 'weapon:fists', 30_000);
  check('X holsters it', holstered.weapon === 'weapon:fists', holstered.weapon);

  // A car: stand at the driver's door of the first one, F, then drive.
  const cars = await until(() => call('vehicles'), (v) => v.length > 0 && v.every((c) => c.loaded), 120_000);
  check('the demo cars are parked and loaded', cars.length >= 3 && cars.every((c) => c.loaded), cars.map((c) => c.model).join(', '));
  const car = cars[0];
  if (car) {
    // The driver's door is on the car's left: 1.6 m to the left of its centre.
    const h = car.heading, left = { x: -Math.cos(h), z: -Math.sin(h) };
    await call('teleport', car.position.x + left.x * 1.6, car.position.y + 0.15, car.position.z + left.z * 1.6, h + Math.PI / 2);
    await until(() => call('player'), (p) => p.grounded && !p.settling, 30_000);
    await page.keyboard.press('KeyF');
    const seated = await until(() => call('player'), (p) => p.mode === 'vehicle', 45_000);
    check('F gets into the car', seated.mode === 'vehicle', `mode ${seated.mode}`);
    await page.keyboard.down('KeyW');
    const moving = await until(() => call('vehicles'), (v) => Math.abs(v.find((c) => c.id === car.id)?.speed ?? 0) > 3, 45_000);
    await page.keyboard.up('KeyW');
    const speed = Math.abs(moving.find((c) => c.id === car.id)?.speed ?? 0);
    check('W drives it', speed > 3, `${(speed * 3.6).toFixed(0)} km/h`);
    await shot('5-driving');
  }

  // The people kit: its two models from the store, kit.json and textures from the page folder.
  const people = await call('peopleLineup', 4, 1, 'idle');
  check('the people kit builds residents', people.people?.length === 4, `${people.people?.length ?? 0} people in ${people.ms} ms`);
  await shot('6-people');
  await call('peopleClear');

  // The player, three cars, six weapons and the two people models at least.
  check('models come from the separate store', modelFetches.size >= 12, `${modelFetches.size} of ${Object.keys(names).length} fetched`);
} catch (e) {
  check('the play-through ran to the end', false, e instanceof Error ? e.message.split('\n')[0] : String(e));
}
await page.context().close();

// ---------------------------------------------------------------------------------------------
// The same build on a phone held upright, played with fingers only.
// ---------------------------------------------------------------------------------------------
const PHONE = { width: 390, height: 844 };
try {
  page = await open({ viewport: PHONE, hasTouch: true, isMobile: true });
  const cdp = await page.context().newCDPSession(page);
  /** Fingers on the glass, in window pixels; an empty list lifts them all. */
  const fingers = (type, points) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: points.map(([x, y, id = 0]) => ({ x, y, id, radiusX: 8, radiusY: 8, force: 1 })) });
  /** A point of the turned game as a point on the glass: the game's top edge runs down the window's right edge. */
  const glass = (x, y) => [PHONE.width - y, x];
  const centre = async (selector) => {
    const box = await page.locator(selector).first().boundingBox();
    if (!box) throw new Error(`${selector} is not on the page`);
    return [box.x + box.width / 2, box.y + box.height / 2];
  };
  const press = async (selector, ms = 120) => {
    await fingers('touchStart', [await centre(selector)]);
    await sleep(ms);
    await fingers('touchEnd', []);
  };
  const viewHeading = async () => {
    const c = await call('camera');
    return Math.atan2(c.pivot.x - c.position.x, -(c.pivot.z - c.position.z));
  };

  const t0 = Date.now();
  await page.goto(`http://127.0.0.1:${port}${PREFIX}`);
  await page.waitForFunction(() => window.__ISLA__ && (window.__ISLA__.ready === true || !!window.__ISLA__.error), null, { timeout: 600_000 });
  const bootError = await page.evaluate(() => window.__ISLA__.error);
  check('phone: the game starts', !bootError, bootError ? String(bootError).slice(0, 200) : `${((Date.now() - t0) / 1000).toFixed(0)} s`);
  if (bootError) throw new Error('boot failed on the phone');

  await page.waitForSelector('[data-screen="title"]', { timeout: 60_000 });
  const view = await page.evaluate(() => {
    const c = document.querySelector('#game canvas');
    return { w: c.clientWidth, h: c.clientHeight, sideways: document.getElementById('stage').classList.contains('sideways') };
  });
  check('phone: held upright, the game is turned to its long edge', view.sideways && view.w === PHONE.height && view.h === PHONE.width, `picture ${view.w} x ${view.h}`);
  await shot('6-phone-title');
  await press('[data-screen="title"] button:has-text("Free Roam")');
  await until(() => page.$('[data-screen]'), (el) => !el, 20_000);
  const report = await call('ui');
  check('phone: a tap on Free Roam starts the game with on-screen controls', !(await page.$('[data-screen]')) && report.touch === true && report.turn === 'sideways' && (await page.locator('.touch-layer').isVisible()), `device ${report.device}, turn ${report.turn}`);
  check('phone: the mouse is not captured', await page.evaluate(() => !document.pointerLockElement));

  // The stick: a thumb in the lower left as the player sees it, pushed up past the ring.
  const start = await until(() => call('player'), (p) => p.loaded && p.grounded && !p.settling, 120_000);
  await fingers('touchStart', [glass(150, 290)]);
  await fingers('touchMove', [glass(150, 240)]);
  await fingers('touchMove', [glass(150, 180)]);
  const walked = await until(() => call('player'), (p) => Math.hypot(p.position.x - start.position.x, p.position.z - start.position.z) > 3, WALK_WAIT);
  await fingers('touchEnd', []);
  const stride = Math.hypot(walked.position.x - start.position.x, walked.position.z - start.position.z);
  check('phone: the stick moves the player', stride > 3, `${stride.toFixed(1)} m`);

  // A drag anywhere else turns the view.
  const h0 = await viewHeading();
  await fingers('touchStart', [glass(480, 150)]);
  for (const x of [520, 560, 600, 640]) {
    await fingers('touchMove', [glass(x, 150)]);
    await sleep(60);
  }
  await fingers('touchEnd', []);
  await sleep(400);
  const turned = Math.atan2(Math.sin((await viewHeading()) - h0), Math.cos((await viewHeading()) - h0));
  check('phone: a drag to the right turns the view to the right', turned > 0.15, `${(turned * 180 / Math.PI).toFixed(0)} degrees`);
  await shot('7-phone-street');

  // A car: the door button, then the accelerator.
  const cars = await until(() => call('vehicles'), (v) => v.length > 0 && v.every((c) => c.loaded), 120_000);
  const car = cars[0];
  if (car) {
    const h = car.heading, left = { x: -Math.cos(h), z: -Math.sin(h) };
    await call('teleport', car.position.x + left.x * 1.6, car.position.y + 0.15, car.position.z + left.z * 1.6, h + Math.PI / 2);
    await until(() => call('player'), (p) => p.grounded && !p.settling, 30_000);
    await sleep(600);
    await press('.tc-door', 200);
    const seated = await until(() => call('player'), (p) => p.mode === 'vehicle', 45_000);
    check('phone: the door button gets into the car', seated.mode === 'vehicle', `mode ${seated.mode}`);
    await until(() => page.$('.touch-layer.tc-vehicle'), (el) => !!el, 20_000);
    await fingers('touchStart', [await centre('.tc-main')]);
    const moving = await until(() => call('vehicles'), (v) => Math.abs(v.find((c) => c.id === car.id)?.speed ?? 0) > 3, 45_000);
    await fingers('touchEnd', []);
    const speed = Math.abs(moving.find((c) => c.id === car.id)?.speed ?? 0);
    check('phone: the accelerator drives it', speed > 3, `${(speed * 3.6).toFixed(0)} km/h`);
    await shot('8-phone-driving');
  }

  // The pause button opens the menu, and Resume closes it, under a finger.
  await press('.tc-pause');
  await page.waitForSelector('[data-screen="pause"]', { timeout: 20_000 }).catch(() => undefined);
  const paused = !!(await page.$('[data-screen="pause"]'));
  await shot('9-phone-pause');
  if (paused) await press('[data-screen="pause"] button:has-text("Resume")');
  await until(() => page.$('[data-screen]'), (el) => !el, 20_000);
  check('phone: the pause button opens the menu and Resume closes it', paused && !(await page.$('[data-screen]')));
} catch (e) {
  check('phone: the play-through ran to the end', false, e instanceof Error ? e.message.split('\n')[0] : String(e));
}

check('no failed requests', failedRequests.length === 0, failedRequests.slice(0, 5).join(' ; '));
check('no script errors', scriptErrors.length === 0, [...new Set(scriptErrors)].slice(0, 5).join(' ; '));
// A validation library probes for eval once inside a try/catch and carries on without it.
const serious = [...violations].filter((v) => !/^script-src\S* blocked eval$/.test(v));
check('no policy violations', serious.length === 0, serious.slice(0, 5).join(' ; '));

await browser.close();
server.close();
const failed = results.filter((r) => !r.pass);
console.log(failed.length ? `\n${failed.length} of ${results.length} checks FAILED` : `\nall ${results.length} checks passed`);
process.exit(failed.length ? 1 : 0);
