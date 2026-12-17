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
 * title, a job offered by its marker near the spawn, walk, pause and resume, draw a weapon with the keyboard and fire it with the mouse,
 * holster, get into a car with F and drive it. Then the same build on a phone, with fingers only:
 * held upright it is asked to turn; turned, the page rotates and the game fills it (Free Roam and
 * the stick there); upright again mid-game it is asked again; "Play this way" turns the game for
 * a screen that will not rotate, either way round (the stick and a camera drag one way, the
 * stick, the door button, the accelerator and the pause button the other); a back swipe opens the
 * pause menu instead of leaving. The phone builds the city on the page's own thread (no second
 * copy of the island in a worker), and the browser's memory (page and graphics processes) is
 * sampled through the phone pass: past PHONE_MEMORY_MB it fails. Every step is checked through
 * the game's debug API; any failed request, script error or policy violation fails the run too.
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
/**
 * A picture for --shots. Software rendering can take longer than a minute over a busy frame
 * (traffic and people in view); a picture that does not come is noted, not a failed check.
 */
const shot = async (name) => {
  if (!shots) return;
  fs.mkdirSync(shots, { recursive: true });
  await page.screenshot({ path: path.join(shots, `${name}.png`), timeout: 120_000 }).catch((e) => console.log(`note no picture ${name}: ${String(e?.message ?? e).split('\n')[0]}`));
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
  const jobs = await call('missions').catch(() => null);
  check('a job is offered by its marker near the spawn', !!jobs?.offered?.includes('mission:paper_trail') && jobs.markers.includes('job:mission:paper_trail'), jobs ? `offered ${jobs.offered.join(', ') || 'none'}` : 'no mission system');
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
// The same build on a phone, played with fingers only.
// ---------------------------------------------------------------------------------------------
const PHONE = { width: 390, height: 844 };
const WIDE = { width: PHONE.height, height: PHONE.width };
/**
 * The phone pass's ceiling for the page and graphics processes together (anonymous memory, MB,
 * from /proc): iOS closes a tab that holds much more than a gigabyte. On 17 Dec this pass
 * (quality low, 1x pixels) peaked at 817 MB, and the audit at the phone's own settings at
 * 803 MB (docs/PERFORMANCE.md); the build that crashed measured 1,068 MB. The ceiling sits
 * between, with room for the spread from run to run.
 */
const PHONE_MEMORY_MB = 900;

/** Anonymous memory (MB) of this run's Chromium page and GPU processes, from /proc (Linux only). */
function browserMemory() {
  if (process.platform !== 'linux') return null;
  const kids = new Map();
  for (const pid of fs.readdirSync('/proc').filter((d) => /^\d+$/.test(d))) {
    try {
      const ppid = Number(fs.readFileSync(`/proc/${pid}/stat`, 'utf8').replace(/^.*\) /s, '').split(' ')[1]);
      if (!kids.has(ppid)) kids.set(ppid, []);
      kids.get(ppid).push(Number(pid));
    } catch { /* gone */ }
  }
  const mine = [], stack = [process.pid];
  while (stack.length) for (const k of kids.get(stack.pop()) ?? []) (mine.push(k), stack.push(k));
  let renderer = 0, gpu = 0;
  for (const pid of mine) {
    try {
      const cmd = fs.readFileSync(`/proc/${pid}/cmdline`, 'utf8');
      const anon = Number(/RssAnon:\s+(\d+)/.exec(fs.readFileSync(`/proc/${pid}/status`, 'utf8'))?.[1] ?? 0) / 1024;
      if (cmd.includes('--type=renderer')) renderer += anon;
      else if (cmd.includes('--type=gpu-process')) gpu += anon;
    } catch { /* gone */ }
  }
  return { renderer, gpu, sum: renderer + gpu };
}
/** The phone pass's peak, sampled every second. */
let phonePeak = null;
const sampler = setInterval(() => {
  if (!phonePeak) return;
  const m = browserMemory();
  if (m && m.sum > phonePeak.sum) Object.assign(phonePeak, m);
}, 1000);
try {
  page = await open({ viewport: PHONE, hasTouch: true, isMobile: true });
  phonePeak = { renderer: 0, gpu: 0, sum: 0 };
  const cdp = await page.context().newCDPSession(page);
  /** Fingers on the glass, in window pixels; an empty list lifts them all. */
  const fingers = (type, points) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: points.map(([x, y, id = 0]) => ({ x, y, id, radiusX: 8, radiusY: 8, force: 1 })) });
  /**
   * A point of the game as a point on the glass, for each way the game can sit: the page rotated
   * with the phone (no turn); turned clockwise, the game's top edge runs down the window's right
   * edge; turned anticlockwise, up its left edge.
   */
  const GLASS = {
    none: (x, y) => [x, y],
    clockwise: (x, y) => [PHONE.width - y, x],
    anticlockwise: (x, y) => [y, PHONE.height - x],
  };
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
  /** How the game sits: the picture's own size (before any turn) and the stage's turn. */
  const stage = () => page.evaluate(() => {
    const c = document.querySelector('#game canvas'), st = document.getElementById('stage');
    return { w: c.clientWidth, h: c.clientHeight, sideways: st.classList.contains('sideways'), flip: st.classList.contains('flip') };
  });
  /** The stage once the picture has taken the long edge: the canvas is resized at the next frame, seconds away here. */
  const turnedStage = () => until(stage, (s) => s.sideways && s.w === WIDE.width && s.h === WIDE.height, 20_000);
  const asked = async (timeout = 15_000) => !!(await until(() => page.$('[data-screen="turn"]'), (el) => !!el, timeout));
  const answered = async (timeout = 15_000) => !(await until(() => page.$('[data-screen="turn"]'), (el) => !el, timeout));
  /** A thumb in the lower left of the game, pushed up past the ring: the player walks 3 m. */
  const walk = async (glass) => {
    const from = await until(() => call('player'), (p) => p.loaded && p.grounded && !p.settling, 120_000);
    await fingers('touchStart', [glass(150, 290)]);
    await fingers('touchMove', [glass(150, 240)]);
    await fingers('touchMove', [glass(150, 180)]);
    const to = await until(() => call('player'), (p) => Math.hypot(p.position.x - from.position.x, p.position.z - from.position.z) > 3, WALK_WAIT);
    await fingers('touchEnd', []);
    return Math.hypot(to.position.x - from.position.x, to.position.z - from.position.z);
  };

  const t0 = Date.now();
  await page.goto(`http://127.0.0.1:${port}${PREFIX}`);
  await page.waitForFunction(() => window.__ISLA__ && (window.__ISLA__.ready === true || !!window.__ISLA__.error), null, { timeout: 600_000 });
  const bootError = await page.evaluate(() => window.__ISLA__.error);
  check('phone: the game starts', !bootError, bootError ? String(bootError).slice(0, 200) : `${((Date.now() - t0) / 1000).toFixed(0)} s`);
  const startup = (await call('worldInfo')).startup ?? {};
  check('phone: the city is built on the page\'s own thread, with no second copy of the island', startup.worldWorkers === 0, `world workers ${startup.worldWorkers}`);
  const label = await page.evaluate(() => document.getElementById('boot-build')?.textContent ?? '');
  check('phone: the loading screen names the build', /^Build \S+/.test(label), label);
  if (bootError) throw new Error('boot failed on the phone');

  // Held upright: asked to turn, and nothing is turned behind the question.
  const upright = await asked(60_000);
  const v0 = await stage();
  const askText = upright ? await page.locator('[data-screen="turn"]').innerText() : '';
  check('phone: held upright, it is asked to turn sideways', upright && /turn your phone/i.test(askText) && !v0.sideways && v0.w === PHONE.width && v0.h === PHONE.height, `picture ${v0.w} x ${v0.h}`);
  await shot('6-phone-turn');

  // Turned: the page rotates with the phone, the question goes and the game fills the wide window.
  await page.setViewportSize(WIDE);
  const gone = await answered();
  const v1 = await stage();
  check('phone: turned sideways, the question goes and the game fills the screen unturned', gone && !v1.sideways && v1.w === WIDE.width && v1.h === WIDE.height && !!(await page.$('[data-screen="title"]')), `picture ${v1.w} x ${v1.h}`);
  await shot('7-phone-title');
  await press('[data-screen="title"] button:has-text("Free Roam")');
  await until(() => page.$('[data-screen]'), (el) => !el, 20_000);
  const report = await call('ui');
  check('phone: a tap on Free Roam starts the game with on-screen controls', !(await page.$('[data-screen]')) && report.touch === true && report.turn === 'none' && (await page.locator('.touch-layer').isVisible()), `device ${report.device}, turn ${report.turn}`);
  check('phone: the mouse is not captured', await page.evaluate(() => !document.pointerLockElement));
  const strideWide = await walk(GLASS.none);
  check('phone: the stick moves the player', strideWide > 3, `${strideWide.toFixed(1)} m`);

  // Upright again in the middle of play: asked again, and the game waits.
  await page.setViewportSize(PHONE);
  const again = await asked();
  const r1 = await call('ui');
  check('phone: held upright again mid-game, it is asked again and the controls step aside', again && r1.turn === 'upright' && !(await page.$('.touch-layer')), `screens ${r1.screens.join(', ')}`);

  // The screen will not rotate (rotation lock): "Play this way" with the phone's top to the left.
  await press('.turn-way-left');
  const left = await answered();
  const v2 = await turnedStage();
  const r2 = await call('ui');
  check('phone: "Play this way" turns the game to the long edge for a screen that will not rotate', left && v2.sideways && !v2.flip && v2.w === WIDE.width && v2.h === WIDE.height && r2.turn === 'sideways' && (await page.locator('.touch-layer').isVisible()), `picture ${v2.w} x ${v2.h}, turn ${r2.turn}`);
  const strideLeft = await walk(GLASS.clockwise);
  check('phone: turned, the stick reads the thumb the way the player sees it', strideLeft > 3, `${strideLeft.toFixed(1)} m`);
  // A drag anywhere else turns the view.
  const h0 = await viewHeading();
  await fingers('touchStart', [GLASS.clockwise(480, 150)]);
  for (const x of [520, 560, 600, 640]) {
    await fingers('touchMove', [GLASS.clockwise(x, 150)]);
    await sleep(60);
  }
  await fingers('touchEnd', []);
  await sleep(400);
  const turned = Math.atan2(Math.sin((await viewHeading()) - h0), Math.cos((await viewHeading()) - h0));
  check('phone: a drag to the right turns the view to the right', turned > 0.15, `${(turned * 180 / Math.PI).toFixed(0)} degrees`);
  await shot('8-phone-street');

  // The page rotates after all: the turn is dropped. Upright again, the other way round.
  await page.setViewportSize(WIDE);
  await answered();
  await sleep(600);
  const v3 = await stage();
  const dropped = !v3.sideways && v3.w === WIDE.width;
  await page.setViewportSize(PHONE);
  const askedAgain = await asked();
  check('phone: a page that rotates by itself drops the turn, and upright is asked again', dropped && askedAgain, `picture ${v3.w} x ${v3.h}`);
  await press('.turn-way-right');
  const right = await answered();
  const v4 = await turnedStage();
  check('phone: "Play this way" with the top to the right turns the game the other way', right && v4.sideways && v4.flip && v4.w === WIDE.width && v4.h === WIDE.height, `picture ${v4.w} x ${v4.h}${v4.sideways ? ', turned' : ''}${v4.flip ? ', flipped' : ''}`);
  const strideRight = await walk(GLASS.anticlockwise);
  check('phone: turned the other way, the stick still reads the thumb the way the player sees it', strideRight > 3, `${strideRight.toFixed(1)} m`);

  // A car: the door button, then the accelerator.
  const cars = await until(() => call('vehicles'), (v) => v.length > 0 && v.every((c) => c.loaded), 120_000);
  const car = cars[0];
  if (car) {
    const h = car.heading, side = { x: -Math.cos(h), z: -Math.sin(h) };
    await call('teleport', car.position.x + side.x * 1.6, car.position.y + 0.15, car.position.z + side.z * 1.6, h + Math.PI / 2);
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
    await shot('9-phone-driving');
  }

  // The pause button opens the menu, and Resume closes it, under a finger.
  await press('.tc-pause');
  await page.waitForSelector('[data-screen="pause"]', { timeout: 20_000 }).catch(() => undefined);
  const paused = !!(await page.$('[data-screen="pause"]'));
  await shot('10-phone-pause');
  if (paused) await press('[data-screen="pause"] button:has-text("Resume")');
  await until(() => page.$('[data-screen]'), (el) => !el, 20_000);
  check('phone: the pause button opens the menu and Resume closes it', paused && !(await page.$('[data-screen]')));

  // A back swipe (iPhone Safari's edge swipe, a back button) mid-game opens the pause menu.
  const where = page.url();
  await page.goBack({ timeout: 10_000 }).catch(() => undefined);
  const backPaused = !!(await until(() => page.$('[data-screen="pause"]'), (el) => !!el, 20_000));
  check('phone: going back mid-game opens the pause menu and stays in the game', backPaused && page.url() === where, page.url());
  if (backPaused) await press('[data-screen="pause"] button:has-text("Resume")');
  await until(() => page.$('[data-screen]'), (el) => !el, 20_000);
} catch (e) {
  check('phone: the play-through ran to the end', false, e instanceof Error ? e.message.split('\n')[0] : String(e));
}

clearInterval(sampler);
if (phonePeak && phonePeak.sum > 0) {
  check(`phone: the page and graphics stay under ${PHONE_MEMORY_MB} MB`, phonePeak.sum <= PHONE_MEMORY_MB, `peak ${phonePeak.sum.toFixed(0)} MB (page ${phonePeak.renderer.toFixed(0)}, graphics ${phonePeak.gpu.toFixed(0)})`);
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
