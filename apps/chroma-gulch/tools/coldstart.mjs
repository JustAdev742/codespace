// How long a visitor waits on a server that has just been started, as on a host that starts it
// for them (Render's free plan wakes a sleeping service for its first request and holds that
// request until the port is open).
//
//   node tools/coldstart.mjs [--app .] [--port 8160] [--cpu 0.15] [--runs 3]
//
// It starts the server, asks for the page every 25 ms until it is answered, then fetches what a
// browser fetches next (script, stylesheet, fonts, icon) all at once, then starts a posse over a
// WebSocket; every time is counted from the start. --cpu holds the server to that share of one
// processor, handed out 15 ms in every 100 as Render does: it needs root and Linux's cgroup v1
// (/sys/fs/cgroup/cpu). --app runs another copy of the game, an older one to compare with.
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import WebSocket from 'ws';
import { PROTOCOL } from '../src/shared/constants.js';

const here = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const args = process.argv.slice(2);
const opt = (name, d) => { const i = args.indexOf(name); return i >= 0 && i + 1 < args.length ? args[i + 1] : d; };
const APP = path.resolve(opt('--app', here));
const PORT = +opt('--port', 8160);
const CPU = +opt('--cpu', 0);
const RUNS = +opt('--runs', 3);
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
// a server that opens its port before laying the valley out says when it has
const SLICED = fs.readFileSync(path.join(APP, 'src/server/index.js'), 'utf8').includes('buildWorldSoon');

const get = (p) => new Promise((resolve) => {
  http.get({ host: '127.0.0.1', port: PORT, path: p, headers: { 'accept-encoding': 'br, gzip' } }, (res) => {
    res.resume(); res.on('end', () => resolve(res.statusCode));
  }).on('error', () => resolve(0));
});

async function once() {
  let group = null;
  const env = { ...process.env, PORT: String(PORT) };
  let child;
  const t0 = performance.now();
  if (CPU > 0) {
    group = `/sys/fs/cgroup/cpu/coldstart${PORT}`;
    fs.mkdirSync(group, { recursive: true });
    fs.writeFileSync(`${group}/cpu.cfs_period_us`, '100000');
    fs.writeFileSync(`${group}/cpu.cfs_quota_us`, String(Math.round(CPU * 100000)));
    child = spawn('sh', ['-c', `echo $$ > ${group}/cgroup.procs; exec "${process.execPath}" src/server/index.js`], { cwd: APP, env });
  } else child = spawn(process.execPath, ['src/server/index.js'], { cwd: APP, env });
  const at = {};
  const since = () => Math.round(performance.now() - t0);
  let out = '';
  child.stdout.on('data', (d) => {
    out += d;
    if (!at.listening && /listening/.test(out)) at.listening = since();
    if (!at.valley && /laid out/.test(out)) at.valley = since();
  });
  while ((await get('/')) !== 200) await wait(25);
  at.page = since();
  const html = fs.readFileSync(path.join(APP, 'dist/client/index.html'), 'utf8');
  const files = [...html.matchAll(/(?:src|href)="([^"]+)"/g)].map((m) => '/' + m[1].replace(/^\//, ''));
  await Promise.all(files.map(get));
  at.files = since();
  await new Promise((resolve, reject) => {
    const ws = new WebSocket(`ws://127.0.0.1:${PORT}/ws`);
    ws.on('open', () => ws.send(JSON.stringify({ t: 'hello', v: PROTOCOL, name: 'Early', create: true })));
    ws.on('message', (d) => { if (JSON.parse(d).t === 'welcome') { at.posse = since(); ws.close(); resolve(); } });
    ws.on('error', reject);
  });
  if (SLICED) for (const end = performance.now() + 30000; !at.valley && performance.now() < end;) await wait(50);
  child.kill('SIGTERM');
  await new Promise((r) => child.on('exit', r));
  if (group) fs.rmdirSync(group);
  return at;
}

for (let i = 0; i < RUNS; i++) {
  const at = await once();
  console.log(`run ${i + 1}: port open ${at.listening} ms, page ${at.page} ms, its files ${at.files} ms, a posse ${at.posse} ms${at.valley ? `, valley laid out ${at.valley} ms` : ''}`);
}
