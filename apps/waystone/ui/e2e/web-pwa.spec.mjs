#!/usr/bin/env node
// End-to-end check of the installable web app in a real Chromium or WebKit: the manifest and
// icons, the service worker (offline, cross-origin isolation, updates) and the phone layout.
//
//   VITE_BASE=/ npm run build:web   (or a sub-path, such as VITE_BASE=/codespace/app/)
//   WAYSTONE_E2E_MODEL=/path/to/Qwen3.5-0.8B-Q4_K_M.gguf npm run test:e2e:pwa
//   WAYSTONE_E2E_BROWSER=webkit … npm run test:e2e:pwa   (Safari's engine; see e2e/browser.mjs)
//
// The server behaves like GitHub Pages: static files under the base path, Cache-Control
// max-age=600 with ETags, no COOP/COEP headers, and the site's 404 page, with status 404, for an
// address that has no file. When the app lives in a sub-folder of a site (/codespace/app/), that
// is the site's own 404.html as scripts/pages-site.mjs writes it, which
// sends addresses inside the app to the app's start page; at a site's root it is the app's
// 404.html. The script:
//
//   1. opens the app; the service worker stores this version, takes over the page and reloads it
//      once, after which the page is cross-origin isolated (several threads for llama.cpp);
//   2. checks the manifest, the icons and the iPhone tags under the base path, and that Chromium
//      finds the app installable;
//   3. installs the 0.8B model through the first-run screen and asks a question in the composer;
//   4. goes offline (the browser's offline mode and a server that refuses every connection),
//      reloads the conversation's address, checks that it opens and reads as before, and asks
//      another question;
//   5. "deploys" a second build, presses "Check for updates" in Settings, waits for "Update ready",
//      presses "Reload now" and checks that the new version runs, only its cache is left, unchanged
//      files were not downloaded again, and the model and the conversation are still there;
//   6. simulates the on-screen keyboard and checks that the composer sits right above it;
//   7. crashes the renderer while a model loads (what iOS does to a tab that asks for too much
//      memory) and checks that the next start says the model did not fit (Chromium only);
//   8. as Safari on an iPhone, opens an address of the site outside the app (a plain "Page not
//      found", no worker), then an address inside the app before any worker exists (the site
//      answers with its 404 page) and checks the app starts and shows the Add to Home Screen
//      hint, which stays away after "Not now";
//   9. with little memory and storage reported, checks that the Models page explains both before
//      a download;
//  10. takes screenshots at 390x844 with an iPhone's safe-area insets (status bar 47 px, home
//      indicator 34 px; Chromium only, WebKit's are taken without them) into
//      e2e/results/screens/ (screens-webkit/ for WebKit, screens-chromium-portable/ for
//      WAYSTONE_E2E_PORTABLE=1).
//
// Every request the page makes must go to the test server; anything else fails the test.
// In WebKit, what was only verified in Chromium is recorded under "observations" instead of
// required: isolation through the worker's headers and the order of a worker hand-over.

import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { createReadStream, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { dirname, extname, join, normalize, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { notFoundPage } from '../scripts/pages-site.mjs';
import { BROWSER, CDP, installHint, launchBrowser, OFFLINE_MODE, RUN_NAME, STRICT } from './browser.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const uiRoot = resolve(here, '..');
const v1Root = resolve(uiRoot, 'dist-web');
const MODEL_ID = 'qwen3.5-0.8b-q4km';
const MODEL_PATH = resolve(process.env.WAYSTONE_E2E_MODEL ?? join(here, '.models', 'Qwen3.5-0.8B-Q4_K_M.gguf'));
const TURN_TIMEOUT_MS = Number(process.env.WAYSTONE_E2E_TURN_TIMEOUT_MS ?? 240_000);
const SCREENS = join(here, 'results', RUN_NAME === 'chromium' ? 'screens' : `screens-${RUN_NAME}`);
const IPHONE_SAFARI = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_6 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/26.0 Mobile/15E148 Safari/604.1';
// Appended to every PNG the test server sends: bytes after the image's end, which decoders ignore.
const REENCODED = Buffer.from('re-encoded by the test server, as a CDN may');
const INSETS = { top: 47, bottom: 34, left: 0, right: 0 };

const results = { ok: false, browser: BROWSER, started: new Date().toISOString(), steps: [], skipped: [], measurements: {}, observations: {}, screens: [], outside_requests: [], page_errors: [], console_errors: [], offline_server_hits: [] };

/** A step this browser cannot run: said, recorded, not failed. */
function skip(name, why) {
  results.skipped.push(`${name}: ${why}`);
  console.log(`skip - ${name} (${why})`);
}

function step(name, detail = '') {
  results.steps.push(detail ? `${name}: ${detail}` : name);
  console.log(`ok - ${name}${detail ? ` (${detail})` : ''}`);
}

function check(condition, message) {
  if (!condition) throw new Error(message);
}

function fail(message) {
  console.error(`\nnot ok - ${message}`);
  process.exitCode = 1;
}

// A step that never finishes fails the run instead of holding a CI job.
const LIMIT_MS = Number(process.env.WAYSTONE_E2E_LIMIT_MS ?? 15 * 60_000);
setTimeout(() => {
  fail(`the test did not finish within ${Math.round(LIMIT_MS / 60_000)} minutes`);
  process.exit(1);
}, LIMIT_MS).unref();

// ---- preconditions ----

if (!existsSync(join(v1Root, 'index.html')) || !existsSync(join(v1Root, 'sw.js'))) {
  fail(`${v1Root} has no web build with a service worker. Run "VITE_BASE=/ npm run build:web" first.`);
  process.exit(1);
}
const v1Html = readFileSync(join(v1Root, 'index.html'), 'utf8');
const entryScript = /<script[^>]+src="([^"]*?)assets\/[^"]+\.js"/.exec(v1Html);
const BASE = entryScript && entryScript[1].startsWith('/') ? entryScript[1] : '/';
const swVersion = (root) => /"version":\s*"([0-9a-f]+)"/.exec(readFileSync(join(root, 'sw.js'), 'utf8'))?.[1];
const V1 = swVersion(v1Root);
check(V1, 'dist-web/sw.js carries no version.');

const shipped = JSON.parse(readFileSync(join(v1Root, 'catalog.json'), 'utf8'));
const pinned = shipped.models.find((m) => m.id === MODEL_ID);
check(pinned, `The web catalog has no ${MODEL_ID}.`);
if (!existsSync(MODEL_PATH)) {
  fail(`The model file is missing: ${MODEL_PATH}\nSet WAYSTONE_E2E_MODEL, or download the catalog's pinned file:\n  curl -L --fail -o ${join(here, '.models', pinned.file.name)} ${pinned.url}`);
  process.exit(1);
}
const size = statSync(MODEL_PATH).size;
check(size === pinned.file.bytes, `${MODEL_PATH} is ${size} bytes; the catalog lists ${pinned.file.bytes}.`);
// Only the pinned model, served by the test server (the browser still checks the pinned SHA-256).
const testCatalog = { ...shipped, models: [{ ...pinned, url: '/test-models/pebble-lite.gguf' }] };

// The site around the app. GitHub Pages answers a missing address with the 404.html at the root
// of the whole site: for an app in a sub-folder (/codespace/app/), the page scripts/pages-site.mjs
// writes for the site (/codespace/); for an app at the root of its site, the app's own copy.
const SITE_BASE = BASE === '/' ? '/' : BASE.replace(/[^/]+\/$/, '');
const site404 = BASE === '/' ? null : Buffer.from(notFoundPage({ siteBase: SITE_BASE, appBase: BASE }));

// ---- the next version, built the same way with another build label ----

const v2Root = mkdtempSync(join(tmpdir(), 'waystone-next-'));
try {
  execFileSync(process.execPath, [join(uiRoot, 'node_modules/vite/bin/vite.js'), 'build', '--mode', 'web', '--outDir', v2Root, '--emptyOutDir', '--logLevel', 'warn'], {
    cwd: uiRoot,
    env: { ...process.env, VITE_BASE: BASE, WAYSTONE_BUILD_ID: 'e2e-next' },
    stdio: ['ignore', 'ignore', 'inherit'],
  });
} catch (error) {
  rmSync(v2Root, { recursive: true, force: true });
  throw error;
}
const V2 = swVersion(v2Root);
check(V2 && V2 !== V1, `The second build has the same version as the first (${V2}).`);
step('built the next version to deploy later', `${V1} -> ${V2}`);

// ---- a server like GitHub Pages ----

const TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.webmanifest': 'application/manifest+json',
  '.wasm': 'application/wasm',
  '.svg': 'image/svg+xml',
  '.woff2': 'font/woff2',
  '.png': 'image/png',
};

let siteRoot = v1Root;
let offline = false;
const served = [];
// Step 5 holds one request for the catalog this long, to keep the old worker busy.
let holdCatalogMs = 0;
const held = [];

function sendModel(req, res) {
  let start = 0;
  let status = 200;
  const headers = { 'Accept-Ranges': 'bytes', 'Content-Type': 'application/octet-stream' };
  const match = req.headers.range ? /^bytes=(\d+)-$/.exec(req.headers.range) : null;
  if (match) {
    start = Number(match[1]);
    status = 206;
    headers['Content-Range'] = `bytes ${start}-${size - 1}/${size}`;
  }
  res.writeHead(status, { ...headers, 'Content-Length': String(size - start) });
  createReadStream(MODEL_PATH, { start, highWaterMark: 1 << 20 }).pipe(res);
}

function handle(req, res) {
  const url = new URL(req.url ?? '/', 'http://localhost');
  if (offline) {
    // No network: the connection just fails.
    results.offline_server_hits.push(url.pathname);
    req.socket.destroy();
    return;
  }
  served.push({ path: url.pathname, root: siteRoot === v1Root ? 'v1' : 'v2', status: 0 });
  const record = served.at(-1);
  if (url.pathname === '/test-models/pebble-lite.gguf') return sendModel(req, res);
  const notFound = () => {
    record.status = 404;
    res.writeHead(404, { 'Content-Type': 'text/plain' });
    res.end('404: not found');
  };
  // Like GitHub Pages: an address of the site with no file gets the site's 404 page, status 404.
  const sitePage404 = () => {
    const page = site404 ?? (existsSync(join(siteRoot, '404.html')) ? readFileSync(join(siteRoot, '404.html')) : null);
    if (!page) return notFound();
    record.status = 404;
    record.page404 = true;
    res.writeHead(404, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'max-age=600' });
    res.end(page);
  };
  if (!url.pathname.startsWith(BASE)) return url.pathname.startsWith(SITE_BASE) ? sitePage404() : notFound();
  let rel = decodeURIComponent(url.pathname.slice(BASE.length));
  if (rel === '' || rel.endsWith('/')) rel += 'index.html';
  const path = normalize(join(siteRoot, rel));
  if (!path.startsWith(siteRoot + sep) || !existsSync(path) || statSync(path).isDirectory()) return sitePage404();
  // PNG files go out changed, as Render's CDN sends them (Cloudflare Polish recompresses them):
  // the worker must install a version whose images are not the build's bytes.
  const body = rel === 'catalog.json' ? Buffer.from(JSON.stringify(testCatalog)) : rel.endsWith('.png') ? Buffer.concat([readFileSync(path), REENCODED]) : readFileSync(path);
  const etag = `"${createHash('sha1').update(body).digest('hex')}"`;
  const headers = { 'Cache-Control': 'max-age=600', ETag: etag, 'Content-Type': TYPES[extname(path)] ?? 'application/octet-stream' };
  if (req.headers['if-none-match'] === etag) {
    record.status = 304;
    res.writeHead(304, headers);
    res.end();
    return;
  }
  record.status = 200;
  record.bytes = body.length;
  res.writeHead(200, { ...headers, 'Content-Length': String(body.length) });
  res.end(body);
}

const server = createServer((req, res) => {
  if (holdCatalogMs > 0 && !offline && new URL(req.url ?? '/', 'http://localhost').pathname === `${BASE}catalog.json`) {
    const hold = { ms: holdCatalogMs, answered: false };
    holdCatalogMs = 0;
    held.push(hold);
    setTimeout(() => {
      hold.answered = true;
      handle(req, res);
    }, hold.ms);
    return;
  }
  handle(req, res);
});
await new Promise((done) => server.listen(0, '127.0.0.1', done));
const origin = `http://127.0.0.1:${server.address().port}`;
const appUrl = `${origin}${BASE}`;

// ---- the browser ----

const browser = await launchBrowser();
if (!browser) {
  fail(installHint());
  server.close();
  rmSync(v2Root, { recursive: true, force: true });
  process.exit(1);
}
mkdirSync(SCREENS, { recursive: true });

async function newPhone(options = {}) {
  const context = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true, ...options });
  await context.route(
    (url) => /^(https?|wss?):$/.test(url.protocol) && url.origin !== origin,
    (route) => {
      results.outside_requests.push(route.request().url());
      return route.abort();
    },
  );
  const page = await context.newPage();
  page.on('pageerror', (error) => results.page_errors.push(String(error)));
  page.on('console', (message) => {
    if (message.type() === 'error') results.console_errors.push(`${message.text()} (${message.location().url})`);
  });
  return { context, page };
}

/** An iPhone's safe areas. Set again before every screenshot: the override belongs to the page's
 *  renderer, and the isolated page (COOP) runs in a new one after the first reload. Chromium
 *  only (DevTools protocol); elsewhere this returns null and the page has no insets. */
async function phoneInsets(page) {
  if (!CDP) return null;
  // The session stays open: closing it would drop the override.
  const cdp = await page.context().newCDPSession(page);
  await cdp.send('Emulation.setSafeAreaInsetsOverride', { insets: INSETS });
  return page.evaluate(() => {
    const probe = document.createElement('div');
    probe.style.cssText = 'position:fixed;padding-top:env(safe-area-inset-top);padding-bottom:env(safe-area-inset-bottom)';
    document.body.append(probe);
    const style = getComputedStyle(probe);
    const insets = { top: style.paddingTop, bottom: style.paddingBottom };
    probe.remove();
    return insets;
  });
}

async function shot(page, name, what) {
  const file = join(SCREENS, `${name}.png`);
  const insets = await phoneInsets(page);
  if (insets) check(insets.top === `${INSETS.top}px` && insets.bottom === `${INSETS.bottom}px`, `safe-area insets not applied for ${name}: ${JSON.stringify(insets)}`);
  await page.waitForTimeout(400);
  await page.screenshot({ path: file });
  results.screens.push({ file: relative(uiRoot, file).split(sep).join('/'), what: insets ? what : `${what} (no safe-area insets in this browser)` });
}

/** Evaluate, retrying while the page navigates (the service worker reloads it once). */
async function settle(page, fn, arg, timeoutMs, what) {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    try {
      const value = await page.evaluate(fn, arg);
      if (value) return value;
    } catch {
      // The page is between documents.
    }
    if (Date.now() > deadline) throw new Error(`timed out waiting for ${what}`);
    await page.waitForTimeout(250);
  }
}

const workerStatus = (page) =>
  page.evaluate(
    () =>
      new Promise((resolve) => {
        const channel = new MessageChannel();
        channel.port1.onmessage = (event) => resolve(event.data);
        navigator.serviceWorker.controller.postMessage({ type: 'status' }, [channel.port2]);
        setTimeout(() => resolve(null), 3000);
      }),
  );

async function ask(page, text) {
  const before = await page.locator('article.msg--assistant:not(.msg--live)').count();
  await page.locator('.composer__area').fill(text);
  await page.locator('.composer__send').click();
  const started = Date.now();
  await page.waitForFunction((n) => document.querySelectorAll('article.msg--assistant:not(.msg--live)').length > n && !document.querySelector('.composer__stop'), before, { timeout: TURN_TIMEOUT_MS });
  const answer = (await page.locator('article.msg--assistant:not(.msg--live)').last().innerText()).trim();
  return { ms: Date.now() - started, answer };
}

let exitCode = 0;
let current = null;
try {
  const { context, page } = await newPhone();
  current = page;
  results.browser = browser.label;
  step(`browser: ${browser.label}`);
  let loads = 0;
  page.on('load', () => loads++);
  // The page's own documents: who served each one, and with which policy headers.
  const documents = [];
  page.on('response', (response) => {
    if (!response.request().isNavigationRequest() || response.frame() !== page.mainFrame()) return;
    const headers = response.headers();
    documents.push({ url: response.url(), status: response.status(), worker: response.fromServiceWorker(), coop: headers['cross-origin-opener-policy'] ?? null, coep: headers['cross-origin-embedder-policy'] ?? null });
  });

  // 1. The first visit. The page opens without the service worker; the worker stores this
  //    version, takes over, and the page reloads once (when idle) to be cross-origin isolated.
  const firstLoad = Date.now();
  await page.goto(appUrl);
  await page.locator('.setup__title, .topbar').first().waitFor({ timeout: 30_000 });
  // The first page is served by the site alone: no worker yet, so not isolated (one thread).
  const firstPaint = await page.evaluate(() => ({ isolated: window.crossOriginIsolated, controlled: !!navigator.serviceWorker.controller })).catch(() => null);
  results.measurements.first_paint = firstPaint;
  // Chromium: the reload must make the page isolated. Elsewhere the reload must happen once (the
  // app marks it done); whether it isolated the page is recorded.
  if (STRICT) await settle(page, () => window.crossOriginIsolated && !!navigator.serviceWorker.controller && sessionStorage.getItem('waystone.isolationReload') === 'done', null, 90_000, 'the page to be cross-origin isolated');
  else await settle(page, () => !!navigator.serviceWorker.controller && sessionStorage.getItem('waystone.isolationReload') === 'done', null, 90_000, 'the worker to take over and the page to reload once');
  await page.locator('.setup__title').waitFor({ timeout: 30_000 });
  const registration = await page.evaluate(async () => {
    const reg = await navigator.serviceWorker.ready;
    return { scope: reg.scope, script: reg.active?.scriptURL ?? null, isolated: window.crossOriginIsolated, sharedMemory: typeof SharedArrayBuffer === 'function', isolationUnavailable: localStorage.getItem('waystone.isolationUnavailable') !== null };
  });
  results.observations.isolated_by_worker_headers = registration.isolated;
  results.observations.shared_memory = registration.sharedMemory;
  results.observations.app_remembers_isolation_unavailable = registration.isolationUnavailable;
  check(registration.scope === appUrl && registration.script === `${appUrl}sw.js`, `registration: ${JSON.stringify(registration)}`);
  if (STRICT) check(registration.sharedMemory, `registration: ${JSON.stringify(registration)}`);
  // The app's page as the worker serves it (a fetch of an address inside the app is not a
  // navigation, so ask for the page itself).
  const headers = await page.evaluate(async (url) => {
    const response = await fetch(url);
    return { coop: response.headers.get('cross-origin-opener-policy'), coep: response.headers.get('cross-origin-embedder-policy'), corp: response.headers.get('cross-origin-resource-policy'), csp: response.headers.get('content-security-policy') };
  }, appUrl);
  results.measurements.documents = documents.slice();
  if (STRICT) {
    check(documents.length === 2 && !documents[0].worker && documents[0].coop === null, `the first document should come from the site without isolation headers: ${JSON.stringify(documents)}`);
    check(documents[1].worker && documents[1].coop === 'same-origin' && documents[1].coep === 'require-corp', `the reloaded document should come from the worker with COOP/COEP: ${JSON.stringify(documents)}`);
  }
  const stored = await workerStatus(page);
  check(stored && stored.version === V1 && stored.stored === stored.total, `worker status: ${JSON.stringify(stored)}`);
  check(loads === 2, `expected the first load and one reload, saw ${loads} loads`);
  results.measurements.first_visit = { stored_files: stored.total, wasm: stored.wasm, isolated: registration.isolated, settled_after_ms: Date.now() - firstLoad, loads };
  step(
    registration.isolated ? 'the service worker stored this version and the page reloaded once into isolation' : 'the service worker stored this version and the page reloaded once, NOT isolated (recorded; llama.cpp runs on one thread)',
    `${stored.total} files with the ${stored.wasm} llama.cpp build; settled after ${((Date.now() - firstLoad) / 1000).toFixed(1)} s, ${loads} page loads`,
  );

  const head = await page.evaluate(() => ({
    manifest: document.querySelector('link[rel="manifest"]')?.href ?? null,
    appleIcon: document.querySelector('link[rel="apple-touch-icon"]')?.href ?? null,
    capable: document.querySelector('meta[name="apple-mobile-web-app-capable"]')?.content ?? null,
    statusBar: document.querySelector('meta[name="apple-mobile-web-app-status-bar-style"]')?.content ?? null,
    title: document.querySelector('meta[name="apple-mobile-web-app-title"]')?.content ?? null,
    viewport: document.querySelector('meta[name="viewport"]')?.content ?? '',
    csp: document.querySelector('meta[http-equiv="Content-Security-Policy"]')?.content ?? null,
  }));
  check(head.manifest === `${appUrl}manifest.webmanifest`, `manifest link: ${head.manifest}`);
  check(head.appleIcon === `${appUrl}icons/apple-touch-icon.png`, `apple-touch-icon: ${head.appleIcon}`);
  check(head.capable === 'yes' && head.statusBar === 'default' && head.title === 'Waystone', `iPhone tags: ${JSON.stringify(head)}`);
  check(head.viewport.includes('viewport-fit=cover'), 'The viewport does not cover the safe areas.');
  check(headers.coop === 'same-origin' && headers.coep === 'require-corp' && headers.corp === 'same-origin' && headers.csp === head.csp, `headers added by the worker: ${JSON.stringify(headers)}`);
  const manifest = await page.evaluate(async (url) => (await fetch(url)).json(), head.manifest);
  check(manifest.name === 'Waystone' && manifest.start_url === BASE && manifest.scope === BASE && manifest.id === BASE && manifest.display === 'standalone', `manifest: ${JSON.stringify(manifest)}`);
  const iconUrls = [...manifest.icons.map((icon) => new URL(icon.src, appUrl).href), head.appleIcon];
  const icons = await page.evaluate(
    async (list) =>
      Promise.all(
        list.map(async (src) => {
          const response = await fetch(src);
          const blob = await response.blob();
          const bitmap = await createImageBitmap(blob);
          return { src, status: response.status, type: blob.type, width: bitmap.width, height: bitmap.height };
        }),
      ),
    iconUrls,
  );
  for (const [i, icon] of icons.entries()) {
    const expected = i < manifest.icons.length ? Number(manifest.icons[i].sizes.split('x')[0]) : 180;
    check(icon.status === 200 && icon.type === 'image/png' && icon.width === expected && icon.height === expected, `icon ${icon.src}: ${JSON.stringify(icon)}`);
  }
  // The worker stored them from the site, under the base path.
  for (const url of [head.manifest, ...iconUrls]) {
    const path = new URL(url).pathname;
    check(served.some((hit) => hit.path === path && hit.status === 200), `${path} was never served by the site`);
  }
  let installable = 'not checked (Chromium only)';
  if (CDP) {
    const cdp = await context.newCDPSession(page);
    const appManifest = await cdp.send('Page.getAppManifest');
    check(appManifest.errors.length === 0, `Chromium reports manifest errors: ${JSON.stringify(appManifest.errors)}`);
    const installability = await cdp.send('Page.getInstallabilityErrors');
    results.measurements.installability_errors = installability.installabilityErrors;
    check(installability.installabilityErrors.length === 0, `Chromium does not find the app installable: ${JSON.stringify(installability.installabilityErrors)}`);
    installable = 'Chromium: installable, no manifest errors';
  } else {
    skip("Chromium's installability check", 'needs the DevTools protocol');
  }
  step('manifest, icons and iPhone tags load from the base path', `${BASE}manifest.webmanifest: start_url and scope ${manifest.start_url}, display ${manifest.display}; ${icons.length} PNG icons at their sizes, sent changed as a CDN may; ${installable}`);
  await shot(page, '01-first-run', 'First-run screen, 390x844, safe-area insets 47/34');

  // 3. Install the model through the first-run screen, then ask in the composer.
  const installStarted = Date.now();
  await page.getByRole('button', { name: /^Install/ }).first().click();
  await page.getByRole('button', { name: 'Start using Waystone' }).and(page.locator(':not([disabled])')).waitFor({ timeout: 180_000 });
  results.measurements.install_ms = Date.now() - installStarted;
  step('installed the model from the first-run screen', `${(size / 1e6).toFixed(0)} MB in ${(results.measurements.install_ms / 1000).toFixed(1)} s, checked against the pinned SHA-256`);
  await page.getByRole('button', { name: 'Start using Waystone' }).click();
  // The first-run screen closes as soon as the choice is shown, which is before the browser's
  // database has stored it; leaving the page in between would lose it. Wait for both.
  await page.locator('.setup__title').waitFor({ state: 'detached', timeout: 30_000 });
  await settle(
    page,
    () =>
      new Promise((resolve) => {
        const open = indexedDB.open('waystone');
        open.onerror = () => resolve(false);
        open.onsuccess = () => {
          const db = open.result;
          try {
            const get = db.transaction('meta', 'readonly').objectStore('meta').get('settings');
            get.onsuccess = () => resolve(get.result?.value?.onboarded === true);
            get.onerror = () => resolve(false);
          } catch {
            resolve(false);
          } finally {
            db.close();
          }
        };
      }),
    null,
    30_000,
    'the first-run choice to be stored',
  );
  await page.goto(`${appUrl}chat/new`);
  const first = await ask(page, 'Say hello in five words.');
  const conversationUrl = page.url();
  check(/\/chat\/[^/]+$/.test(new URL(conversationUrl).pathname) && !conversationUrl.endsWith('/new'), `conversation address: ${conversationUrl}`);
  results.measurements.online_answer = first;
  step('answered online', `${(first.ms / 1000).toFixed(1)} s: "${first.answer.split('\n')[0].slice(0, 60)}"`);
  await shot(page, '02-chat', 'A conversation');

  // 4. Offline: a server that answers nothing, and the browser's offline mode where the tests can
  // use it (not in WebKit, see browser.mjs).
  if (OFFLINE_MODE) await context.setOffline(true);
  offline = true;
  await page.goto(conversationUrl);
  await page.locator('article.msg--user').first().waitFor({ timeout: 30_000 });
  results.observations.browser_offline_mode = OFFLINE_MODE;
  const offlineView = await page.evaluate(() => ({
    online: navigator.onLine,
    controlled: !!navigator.serviceWorker.controller,
    isolated: window.crossOriginIsolated,
    user: [...document.querySelectorAll('article.msg--user')].map((el) => el.innerText.trim()),
    answers: [...document.querySelectorAll('article.msg--assistant')].map((el) => el.innerText.trim()),
  }));
  // navigator.onLine is recorded, not required: headless Chromium may keep it true while the
  // emulated network is off. The server refusing every connection is what makes this offline.
  results.measurements.offline_navigator_online = offlineView.online;
  check(offlineView.controlled, 'The offline page is not served by the worker.');
  check(offlineView.user.some((text) => text.includes('Say hello in five words.')), `The question is not shown offline: ${JSON.stringify(offlineView.user)}`);
  check(offlineView.answers.length >= 1 && offlineView.answers[0].length > 0, 'The answer is not shown offline.');
  step('offline: the conversation opens and reads as before', `${OFFLINE_MODE ? '' : "server refusing every connection, without Playwright's offline mode; "}crossOriginIsolated ${offlineView.isolated}, ${offlineView.user.length} question, ${offlineView.answers.length} answer`);
  await shot(page, '03-offline-chat', 'The same conversation, reloaded with no network');
  const second = await ask(page, 'Name one colour.');
  results.measurements.offline_answer = second;
  step('offline: answered a new question with the stored model and engine', `${(second.ms / 1000).toFixed(1)} s: "${second.answer.split('\n')[0].slice(0, 60)}"`);
  // Network-first files (the catalog and the icons) and the browser's own check of sw.js are
  // tried and fail; nothing else may go to the network.
  const appHits = results.offline_server_hits.filter((path) => path !== `${BASE}catalog.json` && path !== `${BASE}sw.js` && !(path.startsWith(`${BASE}icons/`) && path.endsWith('.png')));
  check(appHits.length === 0, `requests reached the server while offline: ${appHits.join(', ')}`);
  results.measurements.offline_requests_tried = results.offline_server_hits.length;
  offline = false;
  if (OFFLINE_MODE) await context.setOffline(false);

  // 5. A new version is deployed; the app finds it, offers it, and switches when asked.
  await page.goto(`${appUrl}settings`);
  await page.getByRole('heading', { name: 'This app', exact: true }).waitFor({ timeout: 30_000 });
  const checkButton = page.getByRole('button', { name: 'Check for updates' });
  await page.waitForFunction(() => [...document.querySelectorAll('button')].some((button) => button.textContent === 'Check for updates' && !button.disabled), null, { timeout: 30_000 });
  await shot(page, '04-settings', 'Settings, with the web app section');
  // Let the browser's own check on opening the page see the current version first.
  await page.waitForTimeout(3_000);
  siteRoot = v2Root;
  const deployedAt = served.length;
  await checkButton.click();
  await page.locator('.webbanner--update').waitFor({ timeout: 90_000 });
  await shot(page, '05-update-ready', '"Update ready" after a new version was deployed');
  const requestedForUpdate = served.slice(deployedAt).filter((hit) => hit.root === 'v2');
  const fetchedForUpdate = requestedForUpdate.filter((hit) => hit.status === 200).map((hit) => hit.path);
  // A slow switch: the old worker is still answering a request (the catalog, which the server
  // holds for 8 s) when "Reload now" is pressed, and the browser lets it finish before the new
  // worker takes over. The page has to wait as well: a reload before the new worker serves it
  // would open the old version, whose files the new worker deletes as it takes over.
  holdCatalogMs = 8_000;
  await page.evaluate((url) => {
    const before = navigator.serviceWorker.controller;
    window.addEventListener('pagehide', () => sessionStorage.setItem('e2e.unloadedUnder', navigator.serviceWorker.controller === before ? 'old worker' : 'new worker'));
    void fetch(url).catch(() => undefined);
  }, `${appUrl}catalog.json`);
  for (const until = Date.now() + 10_000; held.length === 0; ) {
    check(Date.now() < until, 'the catalog request to hold never arrived');
    await new Promise((done) => setTimeout(done, 50));
  }
  const pressedAt = Date.now();
  await page.locator('.webbanner--update').getByRole('button', { name: 'Reload now' }).click();
  // The page reloads once the new worker has taken over, into the new code, which names its build
  // in Settings. Only the page is watched meanwhile: messages to the old worker would keep it busy
  // as well.
  await settle(page, () => document.readyState === 'complete' && document.body.innerText.includes('(e2e-next)'), null, 60_000, `version ${V2} to take over`);
  const switchMs = Date.now() - pressedAt;
  const unloadedUnder = await page.evaluate(() => sessionStorage.getItem('e2e.unloadedUnder'));
  check(unloadedUnder === 'new worker', `"Reload now" reloaded the page while the ${unloadedUnder ?? 'unknown'} served it`);
  // Chromium lets the old worker finish the request it is answering before the new one takes
  // over; other browsers may hand over earlier, which the app copes with either way.
  results.observations.old_worker_finished_before_switch = held[0].answered;
  if (STRICT) check(held[0].answered, 'the page switched before the old worker finished its request');
  await page.getByRole('heading', { name: 'This app', exact: true }).waitFor({ timeout: 30_000 });
  const takenOver = await workerStatus(page);
  check(takenOver?.version === V2, `the worker after the update: ${JSON.stringify(takenOver)}`);
  const after = await page.evaluate(async () => ({
    caches: (await caches.keys()).filter((key) => key.startsWith('waystone-app:')),
    version: document.body.innerText.includes('(e2e-next)'),
  }));
  check(after.caches.length === 1 && after.caches[0].endsWith(':' + (await workerStatus(page)).version), `caches after the update: ${JSON.stringify(after.caches)}`);
  check(after.version, 'Settings does not show the new build.');
  const refetchedWasm = requestedForUpdate.map((hit) => hit.path).filter((path) => path.endsWith('.wasm'));
  check(refetchedWasm.length === 0, `unchanged files were downloaded again: ${refetchedWasm.join(', ')}`);
  const updateBytes = requestedForUpdate.reduce((sum, hit) => sum + (hit.bytes ?? 0), 0);
  results.measurements.update = { from: V1, to: V2, requests: requestedForUpdate.length, files_downloaded: fetchedForUpdate.length, bytes_downloaded: updateBytes, wasm_requested: refetchedWasm.length, downloaded: fetchedForUpdate, old_worker_busy_ms: held[0].ms, switch_ms: switchMs };
  step('updated in place after "Reload now"', `${V1} -> ${V2}; ${fetchedForUpdate.length} changed files fetched (${(updateBytes / 1048576).toFixed(2)} MB), llama.cpp not downloaded again; one cache left`);
  step('a slow switch waits for the new worker instead of reloading into the old version', `old worker busy for ${held[0].ms / 1000} s${held[0].answered ? '' : ' (handed over before it finished)'}; the page reloaded under the new worker ${(switchMs / 1000).toFixed(1)} s after "Reload now"`);
  await page.goto(conversationUrl);
  await page.locator('article.msg--assistant').nth(1).waitFor({ timeout: 30_000 });
  await page.goto(`${appUrl}models`);
  await page.getByRole('heading', { name: 'On this device', exact: true }).first().waitFor({ timeout: 30_000 });
  const installed = await page.locator('.modelcard--installed').count();
  check(installed === 1, `installed models after the update: ${installed}`);
  step('the model and the conversation survived the update', 'conversation with 2 answers, 1 installed model');
  await shot(page, '06-models', 'Models after the update');

  // 6. More screens for the layout: privacy, library and code (desktop-only notes), keyboard.
  await page.goto(`${appUrl}privacy`);
  await page.getByRole('heading', { name: 'What Waystone does and does not do' }).waitFor({ timeout: 30_000 });
  const statement = await page.locator('.statement li').allInnerTexts();
  check(statement.length === 4 && statement[1].includes('huggingface.co') && statement[2].includes('no third-party CDN'), `privacy statement: ${JSON.stringify(statement)}`);
  await shot(page, '07-privacy', 'Privacy');
  await page.goto(`${appUrl}library`);
  await page.getByText('A library of documents needs the desktop app.').waitFor({ timeout: 30_000 });
  await shot(page, '08-library', 'Library: documents need the desktop app');
  await page.goto(`${appUrl}code/new`);
  await page.getByText('Project folders, running code and the coding agent need the desktop app.').waitFor({ timeout: 30_000 });
  await shot(page, '09-code', 'Code studio without folders');
  await page.goto(conversationUrl);
  await page.locator('.composer__area').waitFor();
  await phoneInsets(page);
  // The keyboard, as Safari reports it: the visible part shrinks by 336 px and the page does not.
  await page.evaluate(() => {
    const vv = window.visualViewport;
    Object.defineProperty(vv, 'height', { configurable: true, get: () => 508 });
    Object.defineProperty(vv, 'offsetTop', { configurable: true, get: () => 0 });
    vv.dispatchEvent(new Event('resize'));
  });
  await page.locator('.composer__area').focus();
  await page.waitForTimeout(300);
  const keyboard = await page.evaluate(() => {
    const composer = document.querySelector('.composer').getBoundingClientRect();
    const nav = document.querySelector('.bottomnav');
    const answers = document.querySelectorAll('article.msg--assistant');
    const last = answers[answers.length - 1].querySelector('.msg__foot') ?? answers[answers.length - 1];
    const lastRect = last.getBoundingClientRect();
    return {
      keyboard: document.documentElement.hasAttribute('data-keyboard'),
      composerTop: Math.round(composer.top),
      composerBottom: Math.round(composer.bottom),
      navShown: !!nav && getComputedStyle(nav).display !== 'none',
      lastAnswerBottom: Math.round(lastRect.bottom),
    };
  });
  check(keyboard.keyboard && !keyboard.navShown && keyboard.composerBottom <= 508 && keyboard.composerBottom >= 470, `with the keyboard open: ${JSON.stringify(keyboard)}`);
  check(keyboard.lastAnswerBottom <= keyboard.composerTop, `the newest answer is hidden behind the composer: ${JSON.stringify(keyboard)}`);
  results.measurements.keyboard = keyboard;
  step('with the keyboard open the composer sits right above it', `composer ends at ${keyboard.composerBottom} px of 508 visible; newest answer still in view; navigation hidden`);
  await shot(page, '10-keyboard', 'Composer with the on-screen keyboard open (simulated: 508 px visible)');

  // The system ends the page while a model loads (what iOS does to a tab that asks for too much
  // memory): here the renderer is crashed on purpose, so the page cannot say goodbye. Closing a
  // page is not the same (the app clears its mark on pagehide), so this needs Chromium.
  if (CDP) {
    await page.goto(`${appUrl}chat/new`);
    await page.locator('.composer__area').fill('Say hello in five words.');
    await page.locator('.composer__send').click();
    await page.waitForFunction(() => localStorage.getItem('waystone.loading') !== null, null, { timeout: 30_000 });
    const crashed = new Promise((done, reject) => {
      page.once('crash', done);
      setTimeout(() => reject(new Error('the page did not crash')), 15_000);
    });
    const killer = await context.newCDPSession(page);
    // The command never answers: the renderer it would answer from is gone.
    void killer.send('Page.crash').catch(() => undefined);
    await crashed;
    const reopened = await context.newPage();
    current = reopened;
    reopened.on('pageerror', (error) => results.page_errors.push(String(error)));
    await reopened.goto(`${appUrl}chat`);
    const notice = reopened.locator('.webbanner--caution');
    await notice.waitFor({ timeout: 30_000 });
    const noticeText = await notice.innerText();
    check(noticeText.includes(`${pinned.name} did not fit in memory`), `crash notice: ${noticeText}`);
    await shot(reopened, '11-crash-notice', 'After the page was killed while loading a model');
    await notice.getByRole('link', { name: 'Open Models' }).click();
    await reopened.getByRole('heading', { name: 'On this device', exact: true }).first().waitFor({ timeout: 30_000 });
    check((await reopened.locator('.webbanner--caution').count()) === 0, 'The crash notice stayed after "Open Models".');
    step('a page killed while loading a model is reported on the next start', `"${noticeText.split('\n')[0]}"; Open Models dismisses it`);
  } else {
    skip('a page killed while loading a model is reported on the next start', 'crashing the page needs the DevTools protocol');
  }
  await context.close();

  // Safari on an iPhone, before the app is installed.
  const iphone = await newPhone({ userAgent: IPHONE_SAFARI });
  current = iphone.page;
  if (site404) {
    // An address of the site outside the app: a plain "Page not found", and no worker is
    // installed (the app's 27 MB stay out of every mistyped address).
    const missing = await iphone.page.goto(`${origin}${SITE_BASE}no-such-page`);
    check(missing.status() === 404, `the site answered ${missing.status()} for a missing page`);
    await iphone.page.getByRole('heading', { name: 'Page not found' }).waitFor({ timeout: 30_000 });
    await iphone.page.waitForTimeout(1_000);
    const outside = await iphone.page.evaluate(async () => ({ url: location.pathname, workers: (await navigator.serviceWorker.getRegistrations()).length }));
    check(outside.url.endsWith('/no-such-page') && outside.workers === 0, `a missing page outside the app: ${JSON.stringify(outside)}`);
    step("an address outside the app gets the site's plain 404 page", `status ${missing.status()}, no service worker`);
  }
  // An address inside the app, as a Home Screen app can open on its first start (it has storage
  // of its own, so no worker yet): the site has no file there and answers with its 404 page, which
  // starts the app (in a sub-folder, by sending the browser to the app's start page).
  const deepLink = await iphone.page.goto(`${appUrl}chat`, { waitUntil: 'commit' });
  check(deepLink.status() === 404, `the site answered ${deepLink.status()} for an address inside the app`);
  await iphone.page.locator('.setup__title').waitFor({ timeout: 30_000 });
  if (STRICT) await settle(iphone.page, () => window.crossOriginIsolated && !!navigator.serviceWorker.controller && sessionStorage.getItem('waystone.isolationReload') === 'done', null, 90_000, 'the worker on the iPhone-like page');
  else await settle(iphone.page, () => !!navigator.serviceWorker.controller && sessionStorage.getItem('waystone.isolationReload') === 'done', null, 90_000, 'the worker on the iPhone-like page');
  const landed = await iphone.page.evaluate(() => ({ path: location.pathname, isolated: window.crossOriginIsolated }));
  check(landed.path.startsWith(BASE), `the app opened at ${landed.path}`);
  step("opened at an address inside the app with no worker yet: the site's 404 page starts the app, and the worker takes over", `status ${deepLink.status()}, then ${landed.path}${landed.isolated ? ', isolated' : ', not isolated'}`);
  await iphone.page.locator('.webbanner--install').waitFor({ timeout: 30_000 });
  // Nothing stays hidden under the hint: scrolled to its end, the first-run screen's last button
  // is clear of it and can be tapped.
  // The screen grows as the catalog and the device's details arrive: scroll to the end until it
  // stops growing (a single scroll after a fixed wait raced it in WebKit).
  let lastHeight = -1;
  for (let i = 0; i < 20; i += 1) {
    await iphone.page.waitForTimeout(300);
    const height = await iphone.page.evaluate(() => {
      const screen = document.querySelector('.setup');
      screen.scrollTop = screen.scrollHeight;
      return screen.scrollHeight;
    });
    if (height === lastHeight) break;
    lastHeight = height;
  }
  await iphone.page.waitForTimeout(300);
  const reach = await iphone.page.getByRole('button', { name: 'Look around without a model' }).evaluate((button) => {
    const box = button.getBoundingClientRect();
    const hit = document.elementFromPoint(box.left + box.width / 2, box.top + box.height / 2);
    return { reachable: !!hit && button.contains(hit), button_bottom: Math.round(box.bottom), hint_top: Math.round(document.querySelector('.webbanners').getBoundingClientRect().top) };
  });
  results.measurements.install_hint = reach;
  check(reach.reachable, `the install hint covers the first-run screen's last button: ${JSON.stringify(reach)}`);
  await shot(iphone.page, '12-install-hint', 'Safari on an iPhone, not installed: the Add to Home Screen hint');
  await iphone.page.getByRole('button', { name: 'Not now' }).click();
  await iphone.page.reload();
  await iphone.page.locator('.setup__title').waitFor({ timeout: 30_000 });
  check((await iphone.page.locator('.webbanner--install').count()) === 0, 'The hint came back after "Not now".');
  step('the install hint shows in Safari on an iPhone, covers nothing, and stays away after "Not now"', `last button ends at ${reach.button_bottom} px, the hint starts at ${reach.hint_top} px`);

  // A device with little memory and little storage left, simulated: the browser reports 1 GB of
  // memory (so a model may use 512 MB) and lets the site store 700 MB, then 400 MB. The Models
  // page says so before anything is downloaded.
  await iphone.context.addInitScript(() => {
    Object.defineProperty(Navigator.prototype, 'deviceMemory', { configurable: true, get: () => 1 });
    StorageManager.prototype.estimate = async () => ({ quota: Number(sessionStorage.getItem('e2e.quotaMb') ?? '700') * 1048576, usage: 0 });
  });
  await iphone.page.getByRole('button', { name: 'Look around without a model' }).click();
  // The choice is stored before the first-run screen goes; leaving earlier would lose it.
  await iphone.page.locator('.setup__title').waitFor({ state: 'detached', timeout: 30_000 });
  await iphone.page.goto(`${appUrl}models`);
  const smallCard = () => iphone.page.locator('.modelcard').first();
  await smallCard().getByText('This model is probably too large for this device').waitFor({ timeout: 30_000 });
  check(await smallCard().locator('.install .btn').isEnabled(), 'Install should stay possible for a model that may not fit in memory.');
  await smallCard().locator('.install').scrollIntoViewIfNeeded();
  await shot(iphone.page, '13-too-large', 'A model larger than the memory the browser allows (simulated: 1 GB reported)');
  await iphone.page.evaluate(() => sessionStorage.setItem('e2e.quotaMb', '400'));
  await iphone.page.reload();
  const storageNote = smallCard().getByText(/^Not enough storage: this file needs 533 MB and the browser lets Waystone store about 400 MB more\./);
  await storageNote.waitFor({ timeout: 30_000 });
  check(await smallCard().locator('.install .btn').isDisabled(), 'Install should be off when the file does not fit in the storage left.');
  await smallCard().locator('.install').scrollIntoViewIfNeeded();
  await shot(iphone.page, '14-low-storage', 'Not enough storage left for a model (simulated: 400 MB left)');
  step('little memory or storage is explained before a download', 'too large for 512 MB: a caution, Install still possible; 400 MB of storage left: "Not enough storage", Install off');
  await iphone.context.close();

  check(results.outside_requests.length === 0, `requests to other hosts: ${results.outside_requests.join(', ')}`);
  check(results.page_errors.length === 0, `page errors: ${results.page_errors.join(' | ')}`);
  step('no request left the test server', `${served.length} requests served`);
  results.ok = true;
} catch (error) {
  fail(error instanceof Error ? (error.stack ?? error.message) : String(error));
  exitCode = 1;
  if (current && !current.isClosed()) {
    // What the screen showed when it failed.
    await current.screenshot({ path: join(SCREENS, 'failure.png') }).catch(() => undefined);
    const seen = await current.evaluate(() => ({ url: location.href, text: document.body.innerText.slice(0, 1500) })).catch(() => null);
    if (seen) console.error(`at ${seen.url}:\n${seen.text}`);
  }
} finally {
  await browser.close();
  server.close();
  rmSync(v2Root, { recursive: true, force: true });
  results.finished = new Date().toISOString();
  if (results.console_errors.length) console.log(`console errors: ${results.console_errors.join(' | ')}`);
  console.log(JSON.stringify({ ok: results.ok, browser: results.browser, measurements: results.measurements, observations: results.observations, skipped: results.skipped }, null, 2));
  if (process.env.WAYSTONE_E2E_OUT) writeFileSync(process.env.WAYSTONE_E2E_OUT, `${JSON.stringify(results, null, 2)}\n`);
  if (exitCode) process.exitCode = exitCode;
}
