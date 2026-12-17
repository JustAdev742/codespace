#!/usr/bin/env node
// End-to-end check of the web app's in-browser engine, in a real Chromium or WebKit.
//
//   npm run build:web
//   WAYSTONE_E2E_MODEL=/path/to/Qwen3.5-0.8B-Q4_K_M.gguf npm run test:e2e:web
//   WAYSTONE_E2E_BROWSER=webkit WAYSTONE_E2E_MODEL=… npm run test:e2e:web   (Safari's engine; see e2e/browser.mjs)
//
// It serves dist-web/ the way a host with cross-origin isolation would (COOP and COEP headers),
// replaces the catalog with one whose Pebble Lite (Qwen3.5-0.8B Q4_K_M, the catalog's pinned
// file and SHA-256) is served by the same server, and drives the app's own API inside the page:
//
//   1. the app boots on the in-browser API;
//   2. a copy of the model with one byte changed is downloaded and refused by the SHA-256 check,
//      and its file is deleted;
//   3. the real file is downloaded into the origin private file system and verified as it arrives;
//   4. "Say hello in five words." is answered by llama.cpp in WebAssembly, with the desktop's event
//      sequence and a route card naming the model that answered; a second, longer request in the
//      same conversation shows the answer streaming token by token and gives a steadier speed;
//   5. after a reload the conversation and the model are still there;
//   6. the same two requests again as Safari on an iPhone runs them from a static host: the compat
//      build (no JSPI), one thread (no cross-origin isolation). Skip with WAYSTONE_E2E_COMPAT=0.
//
// In WebKit there is no JSPI, so steps 4 and 5 run the compat build as well; step 1 records
// whether the page is cross-origin isolated instead of requiring it.
//
// Every request the page makes must go to the test server; anything else fails the test.
// The measurements (download speed, load time, tokens per second) are printed at the end, and
// written as JSON to WAYSTONE_E2E_OUT if it is set.
//
// Playwright is not a dependency of the app: CI installs it next to the build (see
// .github/workflows/waystone-web.yml). The model file is not downloaded by this script.

import { createHash } from 'node:crypto';
import { createReadStream, existsSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { dirname, extname, join, normalize, resolve, sep } from 'node:path';
import { Transform } from 'node:stream';
import { fileURLToPath } from 'node:url';
import { BROWSER, installHint, launchBrowser, STRICT } from './browser.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const root = resolve(here, '../dist-web');
const MODEL_ID = 'qwen3.5-0.8b-q4km';
const TAMPERED_ID = 'qwen3.5-0.8b-q4km-tampered';
const PROMPT = 'Say hello in five words.';
// Long enough to watch the answer stream, short enough to keep the test quick.
const COUNT_PROMPT = 'Count from one to ten in words, separated by commas.';
// The retry spells out the answer it wants. Asked the same way again, a model that answered "1"
// tends to go on with "2", then "3", as if taking turns to count: with the 0.8B model, after an
// answer of "1", the same request got the whole list in 1 of 20 samples, this one in 17 of 20
// (the other 3 were the digits 1 to 10, long enough as well).
const COUNT_AGAIN = 'Write the whole list in one answer: one, two, three, and so on up to ten, in words, separated by commas.';
const MODEL_PATH = resolve(process.env.WAYSTONE_E2E_MODEL ?? join(here, '.models', 'Qwen3.5-0.8B-Q4_K_M.gguf'));
const RUN_COMPAT = process.env.WAYSTONE_E2E_COMPAT !== '0';
const TURN_TIMEOUT_MS = Number(process.env.WAYSTONE_E2E_TURN_TIMEOUT_MS ?? 240_000);

const results = { ok: false, browser: BROWSER, started: new Date().toISOString(), steps: [], measurements: {}, observations: {}, outside_requests: [], page_errors: [], console_errors: [] };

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

// ---- preconditions ----

if (!existsSync(join(root, 'index.html'))) {
  fail(`${root} has no build. Run "npm run build:web" first.`);
  process.exit(1);
}
// The site path the build was made for (WAYSTONE_WEB_BASE, e.g. /codespace/waystone/), read from its page.
const entryScript = /<script[^>]+src="([^"]*?)assets\/[^"]+\.js"/.exec(readFileSync(join(root, 'index.html'), 'utf8'));
const BASE = entryScript && entryScript[1].startsWith('/') ? entryScript[1] : '/';
const manifest = JSON.parse(readFileSync(join(root, '.vite', 'manifest.json'), 'utf8'));
const localChunk = manifest['src/local/index.ts']?.file;
check(localChunk, 'The web build has no chunk for src/local/index.ts (is build.manifest on?).');
const shipped = JSON.parse(readFileSync(join(root, 'catalog.json'), 'utf8'));
const pinned = shipped.models.find((m) => m.id === MODEL_ID);
check(pinned, `The web catalog has no ${MODEL_ID}.`);
if (!existsSync(MODEL_PATH)) {
  fail(`The model file is missing: ${MODEL_PATH}\nSet WAYSTONE_E2E_MODEL, or download the catalog's pinned file:\n  curl -L --fail -o ${join(here, '.models', pinned.file.name)} ${pinned.url}`);
  process.exit(1);
}

// The file must be exactly the catalog's, so that the browser checks it against the real pinned hash.
const size = statSync(MODEL_PATH).size;
check(size === pinned.file.bytes, `${MODEL_PATH} is ${size} bytes; the catalog lists ${pinned.file.bytes}.`);
const localHash = await new Promise((done, failed) => {
  const hash = createHash('sha256');
  createReadStream(MODEL_PATH)
    .on('data', (chunk) => hash.update(chunk))
    .on('end', () => done(hash.digest('hex')))
    .on('error', failed);
});
check(localHash === pinned.file.sha256, `${MODEL_PATH} does not match the catalog's SHA-256 (${localHash} != ${pinned.file.sha256}).`);
step('the test model is the catalog\u2019s pinned file', `${pinned.file.name}, ${size} bytes, sha256 ${localHash.slice(0, 12)}…`);

// One byte changed in the middle of the file: same size, different hash.
const TAMPER_AT = Math.floor(size / 2) + 12_345;

const testCatalog = {
  ...shipped,
  models: [
    { ...pinned, url: '/test-models/pebble-lite.gguf' },
    { ...pinned, id: TAMPERED_ID, name: 'Pebble Lite (tampered copy)', url: '/test-models/pebble-lite-tampered.gguf' },
  ],
};

// ---- the test server ----

const TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.wasm': 'application/wasm',
  '.svg': 'image/svg+xml',
  '.woff2': 'font/woff2',
  '.png': 'image/png',
  '.webmanifest': 'application/manifest+json',
};

const served = [];

function sendModel(req, res, headers, tamper) {
  let start = 0;
  let status = 200;
  const range = req.headers.range;
  const match = range ? /^bytes=(\d+)-$/.exec(range) : null;
  if (match) {
    start = Number(match[1]);
    if (start >= size) {
      res.writeHead(416, { ...headers, 'Content-Range': `bytes */${size}` });
      res.end();
      return;
    }
    status = 206;
    headers['Content-Range'] = `bytes ${start}-${size - 1}/${size}`;
  }
  res.writeHead(status, { ...headers, 'Content-Type': 'application/octet-stream', 'Content-Length': String(size - start), 'Accept-Ranges': 'bytes' });
  let at = start;
  const flip = new Transform({
    transform(chunk, _encoding, callback) {
      if (tamper && TAMPER_AT >= at && TAMPER_AT < at + chunk.length) {
        chunk = Buffer.from(chunk);
        chunk[TAMPER_AT - at] ^= 0xff;
      }
      at += chunk.length;
      callback(null, chunk);
    },
  });
  createReadStream(MODEL_PATH, { start, highWaterMark: 1 << 20 }).pipe(flip).pipe(res);
}

const server = createServer((req, res) => {
  const url = new URL(req.url ?? '/', 'http://localhost');
  // ?coi=0: serve the page as a static host such as GitHub Pages does, without isolation headers.
  const isolated = url.searchParams.get('coi') !== '0';
  const headers = { 'Cache-Control': 'no-store', 'Cross-Origin-Resource-Policy': 'same-origin', 'Cross-Origin-Embedder-Policy': 'require-corp' };
  if (isolated) headers['Cross-Origin-Opener-Policy'] = 'same-origin';
  else delete headers['Cross-Origin-Embedder-Policy'];
  served.push({ path: url.pathname, range: req.headers.range ?? null });
  if (url.pathname === `${BASE}catalog.json`) {
    res.writeHead(200, { ...headers, 'Content-Type': TYPES['.json'] });
    res.end(JSON.stringify(testCatalog));
    return;
  }
  if (url.pathname === '/test-models/pebble-lite.gguf') return sendModel(req, res, headers, false);
  if (url.pathname === '/test-models/pebble-lite-tampered.gguf') return sendModel(req, res, headers, true);
  if (!url.pathname.startsWith(BASE)) {
    res.writeHead(404, headers);
    res.end('not found');
    return;
  }
  let path = normalize(join(root, decodeURIComponent(url.pathname.slice(BASE.length))));
  if (!path.startsWith(root + sep) && path !== root) {
    res.writeHead(403, headers);
    res.end();
    return;
  }
  if (!existsSync(path) || statSync(path).isDirectory()) {
    // The app's own routes (/chat, /models ...) are the single page.
    if (extname(url.pathname) !== '') {
      res.writeHead(404, headers);
      res.end('not found');
      return;
    }
    path = join(root, 'index.html');
  }
  res.writeHead(200, { ...headers, 'Content-Type': TYPES[extname(path)] ?? 'application/octet-stream', 'Content-Length': String(statSync(path).size) });
  createReadStream(path).pipe(res);
});
await new Promise((done) => server.listen(0, '127.0.0.1', done));
const origin = `http://127.0.0.1:${server.address().port}`;

// ---- the browser ----

const browser = await launchBrowser();
if (!browser) {
  fail(installHint());
  server.close();
  process.exit(1);
}
// No service worker: this test measures the engine under the headers its own server sends (and
// without isolation for the compat pass); the worker's offline and update behaviour, and the
// isolation it adds, are tested by e2e/web-pwa.spec.mjs.
const context = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, serviceWorkers: 'block' });
results.browser = browser.label;
step(`browser: ${browser.label}`);
// Privacy: nothing may leave for another host. Anything that tries is recorded and blocked.
await context.route(
  (url) => /^(https?|wss?):$/.test(url.protocol) && url.origin !== origin,
  (route) => {
    results.outside_requests.push(route.request().url());
    return route.abort();
  },
);
const chunkUrl = `${BASE}${localChunk}`;

async function open(path, { compat = false } = {}) {
  const page = await context.newPage();
  page.on('pageerror', (error) => results.page_errors.push(error.message));
  page.on('console', (message) => {
    if (message.type() === 'error') results.console_errors.push(message.text());
  });
  // Safari has no JSPI: without it wllama runs its compat build, as on an iPhone.
  if (compat) {
    await page.addInitScript(() => {
      delete WebAssembly.Suspending;
      if (WebAssembly.Suspending) Object.defineProperty(WebAssembly, 'Suspending', { value: undefined, configurable: true, writable: true });
    });
  }
  await page.exposeFunction('__e2eToken', (text) => process.stdout.write(text));
  await page.goto(`${origin}${path}`);
  return page;
}

/** The app's API inside the page: the same module instance the interface uses. */
async function call(page, path, method = 'GET', body) {
  return page.evaluate(
    async ({ chunkUrl, path, method, body }) => {
      const { localFetch } = await import(chunkUrl);
      const response = await localFetch(path, { method, body: body === undefined ? undefined : JSON.stringify(body) });
      const text = await response.text();
      let parsed = text;
      try {
        parsed = JSON.parse(text);
      } catch {
        // not JSON
      }
      return { status: response.status, body: parsed };
    },
    { chunkUrl, path, method, body },
  );
}

async function bootChecks(page, label) {
  await page.waitForSelector('.setup__title, nav.rail', { timeout: 30_000 });
  check((await page.locator('.gate__title').count()) === 0, `${label}: the app shows its connection screen instead of booting.`);
  const isolated = await page.evaluate(() => crossOriginIsolated);
  const status = await call(page, '/api/status');
  check(status.status === 200 && status.body.capabilities?.platform === 'web', `${label}: /api/status did not come from the in-browser API: ${JSON.stringify(status.body).slice(0, 200)}`);
  return { isolated, status: status.body };
}

async function installAndWait(page, id) {
  const started = Date.now();
  const response = await call(page, `/api/models/${id}/install`, 'POST');
  check(response.status === 202, `install ${id} answered ${response.status}: ${JSON.stringify(response.body)}`);
  let lastShown = -1;
  for (;;) {
    await page.waitForTimeout(500);
    const models = await call(page, '/api/models');
    const view = models.body.find((m) => m.id === id);
    const download = view?.download;
    if (download && download.state === 'downloading') {
      const pct = Math.floor((download.received / download.total) * 10) * 10;
      if (pct !== lastShown) {
        lastShown = pct;
        console.log(`   ${id}: ${pct}%`);
      }
    }
    if (view?.installed || (download && ['failed', 'cancelled'].includes(download.state))) return { view, seconds: (Date.now() - started) / 1000 };
    check(Date.now() - started < 600_000, `the download of ${id} did not finish in 10 minutes`);
  }
}

/** The files in the app's model folder; by name where the browser cannot list a folder. */
async function opfsFiles(page) {
  return page.evaluate(
    async (names) => {
      const out = [];
      const root = await navigator.storage.getDirectory();
      let dir;
      try {
        dir = await root.getDirectoryHandle('models');
      } catch {
        return out;
      }
      if (typeof dir.entries === 'function') {
        for await (const [name, handle] of dir.entries()) if (handle.kind === 'file') out.push({ name, size: (await handle.getFile()).size });
        return out;
      }
      for (const name of names) {
        try {
          out.push({ name, size: (await (await dir.getFileHandle(name)).getFile()).size });
        } catch {
          // not there
        }
      }
      return out;
    },
    [`${MODEL_ID}.gguf`, `${TAMPERED_ID}.gguf`],
  );
}

async function storedRecord(page, id) {
  return page.evaluate(
    (id) =>
      new Promise((done, failed) => {
        const request = indexedDB.open('waystone');
        request.onerror = () => failed(request.error);
        request.onsuccess = () => {
          const db = request.result;
          const get = db.transaction('models').objectStore('models').get(id);
          get.onsuccess = () => {
            done(get.result ? { sha256: get.result.sha256, bytes: get.result.bytes } : null);
            db.close();
          };
          get.onerror = () => failed(get.error);
        };
      }),
    id,
  );
}

/** One turn, read from the event stream as it arrives, with the time of each event. */
async function turn(page, conversationId, text) {
  const stopper = setTimeout(() => {
    console.log(`\n   (no answer after ${TURN_TIMEOUT_MS / 1000} s: stopping the turn)`);
    void call(page, `/api/conversations/${conversationId}/stop`, 'POST').catch(() => undefined);
  }, TURN_TIMEOUT_MS);
  process.stdout.write('   answer: ');
  try {
    return await page.evaluate(
      async ({ chunkUrl, conversationId, text }) => {
        const { localFetch } = await import(chunkUrl);
        const t0 = performance.now();
        const response = await localFetch(`/api/conversations/${conversationId}/turn`, { method: 'POST', body: JSON.stringify({ text }) });
        if (!response.ok || !response.body) return { status: response.status, events: [], error: await response.text() };
        const reader = response.body.getReader();
        const decoder = new TextDecoder();
        const events = [];
        let buffer = '';
        for (;;) {
          const { done, value } = await reader.read();
          if (done) break;
          buffer += decoder.decode(value, { stream: true });
          let end;
          while ((end = buffer.indexOf('\n\n')) !== -1) {
            const frame = buffer.slice(0, end);
            buffer = buffer.slice(end + 2);
            const data = frame
              .split('\n')
              .filter((line) => line.startsWith('data: '))
              .map((line) => line.slice(6))
              .join('\n');
            if (!data) continue;
            const event = JSON.parse(data);
            events.push({ t: performance.now() - t0, event });
            if (event.type === 'text') void window.__e2eToken(event.text);
          }
        }
        return { status: response.status, events };
      },
      { chunkUrl, conversationId, text },
    );
  } finally {
    clearTimeout(stopper);
    process.stdout.write('\n');
  }
}

function checkTurn(label, result, { minTexts = 1 } = {}) {
  check(result.status === 200, `${label}: the turn answered ${result.status}: ${result.error ?? ''}`);
  const events = result.events;
  const types = events.map((e) => e.event.type);
  const last = events.at(-1)?.event;
  check(last?.type === 'done', `${label}: the turn ended with ${JSON.stringify(last).slice(0, 300)}`);
  check(types.slice(0, 2).join(',') === 'user,plan', `${label}: the turn did not start with user, plan: ${types.slice(0, 6).join(',')}`);
  const stage = types.indexOf('stage');
  check(stage > 1, `${label}: no stage event`);
  const texts = events.filter((e) => e.event.type === 'text');
  check(texts.length >= minTexts, `${label}: expected the answer in at least ${minTexts} text events, got ${texts.length}`);
  const firstText = texts[0].t;
  const lastText = texts.at(-1).t;
  if (minTexts > 1) {
    // Streamed, not delivered at the end: the pieces arrive over time, the first well before the last.
    const distinct = new Set(texts.map((e) => Math.round(e.t))).size;
    check(distinct >= Math.min(minTexts, 5) && lastText - firstText > 50, `${label}: the text did not arrive token by token (${distinct} distinct times over ${Math.round(lastText - firstText)} ms)`);
  }
  const checks = events.filter((e) => e.event.type === 'check').map((e) => e.event.check);
  check(checks.length >= 1 && checks.every((c) => c.name === 'complete'), `${label}: expected only the completeness check, got ${JSON.stringify(checks)}`);
  const message = last.message;
  check(message && message.role === 'assistant' && message.content.trim().length > 0, `${label}: no answer was stored`);
  const card = message.route;
  check(card?.answered_by?.model_id === MODEL_ID, `${label}: the route card does not name ${MODEL_ID}: ${JSON.stringify(card?.answered_by)}`);
  // The phone app classifies each request (src/local/classify.ts) and says so on the card.
  check(card.local === true && card.classified === true && typeof card.kind === 'string', `${label}: the route card does not say it ran on this device after classifying the request: ${JSON.stringify({ local: card.local, classified: card.classified, kind: card.kind })}`);
  const stageInfo = card.stages.at(-1);
  check(stageInfo.gen_tps > 0 && stageInfo.completion_tokens > 0, `${label}: the route card has no speed: ${JSON.stringify(stageInfo)}`);
  const loadingEvent = types.includes('loading');
  return {
    answer: message.content,
    title: last.conversation.title,
    events: types.reduce((acc, type) => ((acc[type] = (acc[type] ?? 0) + 1), acc), {}),
    loaded_in_turn: loadingEvent,
    load_ms: card.stages[0].load_ms,
    time_to_first_text_ms: Math.round(firstText),
    streaming_ms: Math.round(lastText - firstText),
    total_ms: Math.round(events.at(-1).t),
    prompt_tokens: stageInfo.prompt_tokens,
    completion_tokens: stageInfo.completion_tokens,
    gen_tps: stageInfo.gen_tps,
    prompt_tps: stageInfo.prompt_tps,
    text_events: texts.length,
    verified: card.verified,
    outcome: stageInfo.outcome,
    notes: card.notes,
  };
}

/** Ask for the count until the answer is long enough to show streaming (at most three times):
 *  the 0.8B model, sampling as the desktop does, sometimes answers it with a single word. Every
 *  attempt stays in the conversation, so the caller gets them all, each with what was asked. */
async function countTurn(page, conversationId, label) {
  const attempts = [];
  for (let i = 0; i < 3; i++) {
    const prompt = i === 0 ? COUNT_PROMPT : COUNT_AGAIN;
    const result = await turn(page, conversationId, prompt);
    try {
      const checked = checkTurn(label, result, { minTexts: 8 });
      attempts.push({ prompt, answer: checked.answer });
      return { count: checked, attempts };
    } catch (error) {
      const short = result.events.at(-1)?.event?.message?.content ?? '';
      attempts.push({ prompt, answer: short, failed: String(error instanceof Error ? error.message : error) });
      if (i === 2) throw error;
      console.log(`   (too short to show streaming: "${short.trim()}"; asking again)`);
    }
  }
  throw new Error('unreachable');
}

try {
  // 1. Boot, cross-origin isolated (multi-thread available).
  let page = await open(BASE);
  const boot = await bootChecks(page, 'isolated page');
  results.observations.isolated_with_server_headers = boot.isolated;
  if (STRICT) check(boot.isolated === true, 'The page is not cross-origin isolated: check the COOP/COEP headers.');
  step('the app boots on the in-browser API', `${boot.isolated ? 'cross-origin isolated' : 'NOT cross-origin isolated despite the COOP/COEP headers (recorded)'}, ${boot.status.engine.runtime}`);

  // 2. A tampered copy is refused.
  const tampered = await installAndWait(page, TAMPERED_ID);
  check(!tampered.view.installed, 'The tampered copy was installed.');
  check(tampered.view.download?.state === 'failed', `The tampered copy ended as ${tampered.view.download?.state}.`);
  check(/^Integrity check failed: .* does not match the catalog's SHA-256 and was deleted$/.test(tampered.view.download.message), `Unexpected message: ${tampered.view.download.message}`);
  const afterTamper = await opfsFiles(page);
  check(!afterTamper.some((f) => f.name.startsWith(TAMPERED_ID)), `The tampered file is still stored: ${JSON.stringify(afterTamper)}`);
  check((await storedRecord(page, TAMPERED_ID)) === null, 'The tampered copy has an install record.');
  step('a copy with one byte changed is refused by the SHA-256 check and deleted', `${tampered.seconds.toFixed(1)} s, "${tampered.view.download.message}"`);

  // 3. The real file installs.
  const before = served.filter((s) => s.path === '/test-models/pebble-lite.gguf').length;
  const install = await installAndWait(page, MODEL_ID);
  check(install.view.installed && install.view.verified, `The model did not install: ${JSON.stringify(install.view.download)}`);
  const files = await opfsFiles(page);
  const stored = files.find((f) => f.name === `${MODEL_ID}.gguf`);
  check(stored?.size === size, `The stored file is ${stored?.size} bytes, not ${size}.`);
  const record = await storedRecord(page, MODEL_ID);
  check(record?.sha256 === pinned.file.sha256 && record.bytes === size, `The install record does not carry the verified hash: ${JSON.stringify(record)}`);
  const requests = served.filter((s) => s.path === '/test-models/pebble-lite.gguf').slice(before);
  check(requests.length === 1 && requests[0].range === null, `Unexpected model requests: ${JSON.stringify(requests)}`);
  results.measurements.download = { bytes: size, seconds: install.seconds, mb_per_s: Math.round((size / 1048576 / install.seconds) * 10) / 10 };
  step('the model downloads into the private file system and its SHA-256 is verified in the browser', `${install.seconds.toFixed(1)} s, ${results.measurements.download.mb_per_s} MB/s, computed ${record.sha256.slice(0, 12)}…`);

  // 4. A real answer, streamed.
  const conversation = await call(page, '/api/conversations', 'POST', { studio: 'chat' });
  check(conversation.status === 201, `Creating a conversation answered ${conversation.status}.`);
  const first = checkTurn('isolated page', await turn(page, conversation.body.id, PROMPT));
  check(first.loaded_in_turn, 'The first turn did not load the model.');
  check(first.title === PROMPT, `The conversation title is "${first.title}".`);
  const status = await call(page, '/api/status');
  step('llama.cpp answers in the browser', `"${first.answer.trim()}", load ${first.load_ms} ms, first text after ${first.time_to_first_text_ms} ms, ${status.body.engine.runtime}`);
  const { count, attempts: countAttempts } = await countTurn(page, conversation.body.id, 'isolated page, second turn');
  check(!count.loaded_in_turn && count.load_ms === 0, 'The second turn loaded the model again.');
  check(count.title === PROMPT, 'The second turn changed the title.');
  const wasmServed = ['wllama.wasm', 'wllama-compat.wasm'].filter((name) => served.some((s) => s.path === `${BASE}wllama/${name}`));
  results.measurements.main = { runtime: status.body.engine.runtime, isolated: boot.isolated, wasm: wasmServed.join(', ') || 'none', hello: first, count, count_attempts: countAttempts.length };
  step('the answer streams token by token', `${count.text_events} text events over ${count.streaming_ms} ms, ${count.completion_tokens} tokens at ${count.gen_tps} tokens/s, prompt ${count.prompt_tps} tokens/s`);

  // 5. Everything is still there after a reload.
  const modelRequests = served.filter((s) => s.path.startsWith('/test-models/')).length;
  await page.reload();
  await bootChecks(page, 'reloaded page');
  const list = await call(page, '/api/conversations');
  check(list.body.some((c) => c.id === conversation.body.id && c.title === PROMPT), 'The conversation is not listed after the reload.');
  const detail = await call(page, `/api/conversations/${conversation.body.id}`);
  const kept = detail.body.messages.map((m) => [m.role, m.content]);
  const expected = [['user', PROMPT], ['assistant', first.answer], ...countAttempts.flatMap((attempt) => [['user', attempt.prompt], ['assistant', attempt.answer]])];
  check(JSON.stringify(kept) === JSON.stringify(expected), `The conversation after the reload: ${JSON.stringify(kept)}`);
  check(detail.body.messages[1].route?.answered_by?.model_id === MODEL_ID, 'The stored answer lost its route card.');
  const models = await call(page, '/api/models');
  check(models.body.find((m) => m.id === MODEL_ID)?.installed, 'The model is not installed after the reload.');
  check(served.filter((s) => s.path.startsWith('/test-models/')).length === modelRequests, 'The reload downloaded the model again.');
  step('the conversation and the model are kept after a reload', `${kept.length} messages`);
  await page.close();

  // 6. As an iPhone runs it from a static host: compat build, one thread.
  if (RUN_COMPAT) {
    page = await open(`${BASE}?coi=0`, { compat: true });
    const phone = await bootChecks(page, 'compat page');
    check(phone.isolated === false, 'The ?coi=0 page is cross-origin isolated.');
    const compatBefore = served.filter((s) => s.path === `${BASE}wllama/wllama-compat.wasm`).length;
    const second = await call(page, '/api/conversations', 'POST', { studio: 'chat' });
    const hello = checkTurn('compat page', await turn(page, second.body.id, PROMPT));
    const phoneStatus = await call(page, '/api/status');
    check(served.filter((s) => s.path === `${BASE}wllama/wllama-compat.wasm`).length > compatBefore, 'The compat build was not loaded.');
    check(/compat build, one thread/.test(phoneStatus.body.engine.runtime), `The engine reports: ${phoneStatus.body.engine.runtime}`);
    const { count: counted, attempts: compatAttempts } = await countTurn(page, second.body.id, 'compat page, second turn');
    results.measurements.compat_single_thread = { runtime: phoneStatus.body.engine.runtime, hello, count: counted, count_attempts: compatAttempts.length };
    step('the compat build answers on one thread without cross-origin isolation', `"${hello.answer.trim()}", load ${hello.load_ms} ms; ${counted.completion_tokens} tokens at ${counted.gen_tps} tokens/s, prompt ${counted.prompt_tps} tokens/s`);
    await page.close();
  }

  check(results.outside_requests.length === 0, `The page tried to reach other hosts: ${results.outside_requests.join(', ')}`);
  check(results.page_errors.length === 0, `Uncaught errors in the page: ${results.page_errors.join(' | ')}`);
  step('no request left the test server, no uncaught errors');
  results.ok = true;
} catch (error) {
  fail(error instanceof Error ? error.message : String(error));
} finally {
  await browser.close().catch(() => undefined);
  server.close();
  results.finished = new Date().toISOString();
  console.log(`\n${JSON.stringify({ ok: results.ok, browser: results.browser, measurements: results.measurements, observations: results.observations, console_errors: results.console_errors.slice(0, 20) }, null, 2)}`);
  if (process.env.WAYSTONE_E2E_OUT) writeFileSync(process.env.WAYSTONE_E2E_OUT, `${JSON.stringify(results, null, 2)}\n`);
}
