#!/usr/bin/env -S npx tsx
// Runs a mixture-of-experts model too large for 32-bit WebAssembly in Chromium, with the pager build of wllama
// (engine/build-web-engine.sh): the model's files go into a file input, the page builds the parts that
// src/local/gguf-resplit.ts plans from header bytes and slices of those files (nothing is copied), and wllama
// loads them with the experts and Qwen4's n-gram table read from the files on demand (moe_disk).
//
//   WAYSTONE_E2E_MOE_FILES=/m/Qwen4-35B-A3B-UD-IQ2_XXS-00001-of-00002.gguf,/m/Qwen4-35B-A3B-UD-IQ2_XXS-00002-of-00002.gguf \
//   WAYSTONE_E2E_PAGER_WASM=/out/wllama-pager.wasm \
//   npx tsx e2e/web-big-moe.mts [cacheMiB=512] [threads=4] [maxTokens=16]
//
// Prints each phase, every token as it arrives and a JSON summary: load time, first token, tokens per second, and the
// peak resident memory of all the browser's processes. Measures the model's speed in this browser on this machine:
// with the files not in the operating system's cache, the disk sets the pace.
import { createServer } from 'node:http';
import { open, readFile } from 'node:fs/promises';
import { execSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { parseGguf, planResplit } from '../src/local/gguf-resplit.ts';

const require = createRequire(import.meta.url);
const { chromium } = require('playwright');

const CACHE_MIB = Number(process.argv[2] ?? 512);
const THREADS = Number(process.argv[3] ?? 4);
const MAX_TOKENS = Number(process.argv[4] ?? 64);
const CTX = 2048;
const FILES = (process.env.WAYSTONE_E2E_MOE_FILES ?? '').split(',').filter(Boolean);
const WASM = process.env.WAYSTONE_E2E_PAGER_WASM ?? '';
if (FILES.length === 0 || !WASM) {
  console.error('Set WAYSTONE_E2E_MOE_FILES (the model files, comma-separated, in split order) and WAYSTONE_E2E_PAGER_WASM.');
  process.exit(2);
}
const ESM = fileURLToPath(new URL('../node_modules/@wllama/wllama/esm', import.meta.url));
const PROMPT = 'Explain in three sentences why the sky is blue.';

const srcs = [];
for (let i = 0; i < FILES.length; i++) {
  const h = await open(FILES[i], 'r');
  srcs.push(await parseGguf(async (s, e) => { const b = Buffer.alloc(e - s); const { bytesRead } = await h.read(b, 0, e - s, s); return new Uint8Array(b.buffer, b.byteOffset, bytesRead); }, i));
  await h.close();
}
const plan = planResplit(srcs, 'model-web').map((p) => ({ name: p.name, header: Buffer.from(p.header).toString('base64'), pieces: p.pieces, size: p.size }));

const PAGE = `<!doctype html><meta charset="utf-8"><input type="file" id="f" multiple>
<script type="module">
import { Wllama } from '/wllama/index.js';
const b64 = (s) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));
window.run = async (plan, opts) => {
  const files = [...document.getElementById('f').files].sort((a, b) => a.name.localeCompare(b.name));
  const parts = plan.map((p) => new File([b64(p.header), ...p.pieces.map((x) => 'zeros' in x ? new Uint8Array(x.zeros) : files[x.file].slice(x.start, x.end))], p.name));
  const sizesOk = parts.every((f, i) => f.size === plan[i].size);
  const logs = [];
  const say = (...a) => { const t = a.map(String).join(' '); logs.push(t); console.log(t); };
  const logger = { debug: () => {}, log: say, info: say, warn: (...a) => say('WARN', ...a), error: (...a) => say('ERROR', ...a) };
  console.log('PHASE parts ready ' + parts.length + ' sizesOk=' + sizesOk);
  const w = new Wllama({ default: '/wasm/wllama-pager.wasm' }, { logger, suppressNativeLog: false });
  const t0 = performance.now();
  await w.loadModel(parts, { n_ctx: opts.ctx, n_threads: opts.threads, n_gpu_layers: 0, n_parallel: 1, jinja: true, moe_disk: true, moe_cache_mib: opts.cache, n_ubatch: 16, n_batch: 512 });
  const loadMs = performance.now() - t0;
  console.log('PHASE loaded in ' + Math.round(loadMs) + ' ms, threads ' + w.getNumThreads());
  window.__w = w;
  const out = { sizesOk, loadMs, multithread: w.isMultithread(), threads: w.getNumThreads(), logs };
  for (const turn of opts.turns) {
    let text = '', first = 0, n = 0;
    const t1 = performance.now();
    await w.createChatCompletion({ messages: [{ role: 'user', content: turn }], stream: true, max_tokens: opts.maxTokens, temperature: 0, top_k: 1, chat_template_kwargs: { enable_thinking: false },
      onData: (c) => { const d = c.choices?.[0]?.delta?.content; if (d) { if (!first) { first = performance.now(); console.log('PHASE first token after ' + Math.round(first - t1) + ' ms'); } text += d; n++; console.log('TOK ' + n + ' ' + Math.round(performance.now() - t1) + ' ' + JSON.stringify(d)); } } });
    const end = performance.now();
    out[turn] = { text, chunks: n, firstMs: first - t1, totalMs: end - t1, tokPerSec: n > 1 ? (n - 1) / ((end - first) / 1000) : 0 };
  }
  return out;
};
window.ready = true;
</script>`;

const types: Record<string, string> = { '.js': 'text/javascript', '.wasm': 'application/wasm', '.map': 'application/json' };
const server = createServer(async (req, res) => {
  const headers = { 'Cross-Origin-Opener-Policy': 'same-origin', 'Cross-Origin-Embedder-Policy': 'require-corp', 'Cross-Origin-Resource-Policy': 'same-origin' };
  try {
    const url = new URL(req.url ?? '/', 'http://x');
    if (url.pathname === '/') { res.writeHead(200, { ...headers, 'Content-Type': 'text/html' }); res.end(PAGE); return; }
    if (url.pathname === '/wasm/wllama-pager.wasm') { res.writeHead(200, { ...headers, 'Content-Type': 'application/wasm' }); res.end(await readFile(WASM)); return; }
    if (url.pathname.startsWith('/wllama/') && !url.pathname.includes('..') && !url.pathname.includes('%')) {
      const p = ESM + url.pathname.slice('/wllama'.length);
      const ext = p.slice(p.lastIndexOf('.'));
      res.writeHead(200, { ...headers, 'Content-Type': types[ext] ?? 'application/octet-stream' }); res.end(await readFile(p)); return;
    }
    res.writeHead(404, headers); res.end();
  } catch { res.writeHead(404); res.end(); }
});
await new Promise<void>((r) => server.listen(18333, '127.0.0.1', () => r()));

const rss = () => {
  try {
    // resident memory of the browser's processes, in MiB
    const out = execSync("ps -eo rss,cmd | grep -i 'chrom' | grep -v grep | awk '{s+=$1} END {print s}'").toString().trim();
    return Math.round(Number(out) / 1024);
  } catch { return -1; }
};
let peak = 0;
const sampler = setInterval(() => { peak = Math.max(peak, rss()); }, 1000);

const browser = await chromium.launch({ args: ['--enable-features=SharedArrayBuffer'] });
const page = await browser.newPage();
const consoleLines: string[] = [];
const t0 = Date.now();
page.on('console', (m: { text: () => string }) => { const t = m.text(); consoleLines.push(t); process.stdout.write(`[${((Date.now() - t0) / 1000).toFixed(1)}s] ${t.slice(0, 300)}\n`); });
page.on('pageerror', (e: Error) => consoleLines.push('PAGEERROR ' + e.message));
await page.goto('http://127.0.0.1:18333/');
await page.waitForFunction(() => (window as unknown as { ready?: boolean }).ready === true);
await page.setInputFiles('#f', FILES);
const started = Date.now();
let result;
try {
  result = await page.evaluate(([p, o]: [unknown, unknown]) => (window as unknown as { run: (a: unknown, b: unknown) => Promise<unknown> }).run(p, o), [plan, { cache: CACHE_MIB, threads: THREADS, ctx: CTX, maxTokens: MAX_TOKENS, turns: [PROMPT] }] as [unknown, unknown]);
} catch (e) {
  result = { error: String(e) };
}
clearInterval(sampler);
const summary = { cacheMiB: CACHE_MIB, threads: THREADS, ctx: CTX, wallS: (Date.now() - started) / 1000, peakBrowserRssMiB: peak, result, console: consoleLines.slice(-40) };
console.log(JSON.stringify(summary, null, 1));
await browser.close();
server.close();
