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
 * holster, get into a car with F and drive it. Every step is checked through the game's debug
 * API; any failed request, script error or policy violation fails the run too.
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
const page = await (await browser.newContext({ viewport: { width: 1280, height: 720 }, deviceScaleFactor: 1 })).newPage();
const failedRequests = [], scriptErrors = [], violations = new Set();
await page.exposeFunction('__policyViolation', (v) => violations.add(v));
await page.addInitScript((q) => {
  document.addEventListener('securitypolicyviolation', (e) => window.__policyViolation(`${e.violatedDirective} blocked ${String(e.blockedURI).slice(0, 80)}`));
  try { localStorage.setItem('isla-santos.settings.v1', JSON.stringify({ quality: q })); } catch { /* storage may be refused */ }
}, quality);
page.on('response', (r) => { if (r.status() >= 400) failedRequests.push(`${r.status()} ${r.url()}`); });
page.on('requestfailed', (r) => failedRequests.push(`${r.url().slice(0, 120)} ${r.failure()?.errorText ?? ''}`));
page.on('pageerror', (e) => scriptErrors.push(e.message));
page.on('console', (m) => { if (m.type() === 'error') scriptErrors.push(m.text().slice(0, 300)); });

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
  const walked = await until(() => call('player'), (p) => Math.hypot(p.position.x - start.position.x, p.position.z - start.position.z) > 3, 30_000);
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

  // The player, three cars and six weapons at least.
  check('models come from the separate store', modelFetches.size >= 10, `${modelFetches.size} of ${Object.keys(names).length} fetched`);
} catch (e) {
  check('the play-through ran to the end', false, e instanceof Error ? e.message.split('\n')[0] : String(e));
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
