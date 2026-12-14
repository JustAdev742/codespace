// What the game costs on the wire and on the server, measured with real sockets: a server
// process, a posse of clients (and bots to make up the numbers), and a session walked through its
// phases while every byte that arrives is counted.
//
//   node tools/netbench.mjs [--clients 4] [--bots 4] [--secs 15] [--out net.json] [--env NAME=value ...]
//
// Every client sends input sixty times a second, as a browser does, and walks about. Per client
// it reports snapshots a second, the size of a snapshot as written (JSON) and as it crossed the
// wire (TCP bytes, so after permessage-deflate if the server offers it), what the client sent, and
// the round trip of a ping. From the server's /stats it reports the cost of a simulation step, how
// much of a processor the whole server used, and the memory it holds.
import { spawn } from 'node:child_process';
import { createServer } from 'node:net';
import { writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import WebSocket from 'ws';
import { PROTOCOL } from '../src/shared/constants.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const arg = (name, fallback) => { const i = process.argv.indexOf(`--${name}`); return i > 0 ? process.argv[i + 1] : fallback; };
const nClients = Number(arg('clients', 4)), nBots = Number(arg('bots', 4)), secs = Number(arg('secs', 15)), outFile = arg('out', '');
const extraEnv = Object.fromEntries(process.argv.flatMap((a, i) => (a === '--env' ? [process.argv[i + 1].split('=')] : [])));
const say = (s) => process.stdout.write(s + '\n');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const freePort = () => new Promise((res, rej) => { const s = createServer(); s.once('error', rej); s.listen(0, '127.0.0.1', () => { const { port } = s.address(); s.close(() => res(port)); }); });

const port = await freePort();
const proc = spawn(process.execPath, ['src/server/index.js'], { cwd: root, env: { ...process.env, PORT: String(port), HOST: '127.0.0.1', CG_DEBUG: '1', CG_MAX_PER_ADDRESS: '60', ...extraEnv }, stdio: ['ignore', 'pipe', 'pipe'] });
let out = '';
proc.stdout.on('data', (d) => { out += d; });
proc.stderr.on('data', (d) => { out += d; });
for (let i = 0; i < 400 && !/listening/.test(out); i++) await sleep(25);
if (!/listening/.test(out)) { proc.kill(); throw new Error(`the server did not start: ${out}`); }

class Peer {
  constructor() {
    this.n = 0; this.snaps = 0; this.json = 0; this.snapJson = 0; this.last = {}; this.pings = []; this.sent = new Map();
    this.ws = new WebSocket(`ws://127.0.0.1:${port}/ws`);
    this.ws.on('message', (d) => {
      const text = d.toString(), m = JSON.parse(text);
      this.n++; this.json += text.length; this.last[m.t] = m;
      if (m.t === 's') { this.snaps++; this.snapJson += text.length; }
      if (m.t === 'pong' && this.sent.has(m.c)) { this.pings.push(performance.now() - this.sent.get(m.c)); this.sent.delete(m.c); }
    });
    this.ws.on('error', () => {});
  }
  open() { return new Promise((res, rej) => { this.ws.once('open', res); this.ws.once('error', rej); }); }
  send(o) { if (this.ws.readyState === 1) this.ws.send(JSON.stringify(o)); }
  ping() { const c = (this.pc = (this.pc || 0) + 1); this.sent.set(c, performance.now()); this.send({ t: 'ping', c }); }
  /** What a browser sends every frame: here, a rider ambling in slow circles and looking about. */
  input(i) {
    this.seq = (this.seq || 0) + 1;
    const a = this.seq / 200 + i * 1.7, r3 = (v) => Math.round(v * 1000) / 1000;
    this.send({ t: 'in', s: this.seq, mx: r3(Math.sin(a)), mz: r3(Math.cos(a)), yaw: r3(a % 6.283), b: 0, ax: Math.round(Math.sin(a) * 80) / 10, az: Math.round(Math.cos(a) * 80) / 10 });
  }
  get wire() { return this.ws._socket ? this.ws._socket.bytesRead : 0; }
  get wireUp() { return this.ws._socket ? this.ws._socket.bytesWritten : 0; }
  get phase() { return this.last.s ? this.last.s.g.ph : null; }
  get sub() { return this.last.s ? this.last.s.g.sub : null; }
  mark() { this._m = { t: performance.now(), n: this.n, snaps: this.snaps, json: this.json, snapJson: this.snapJson, wire: this.wire, up: this.wireUp }; this.pings = []; }
  since() {
    const m = this._m, dt = (performance.now() - m.t) / 1000, snaps = this.snaps - m.snaps, p = this.pings.slice().sort((a, b) => a - b);
    return { msgsPerSec: (this.n - m.n) / dt, snapsPerSec: snaps / dt, snapJson: snaps ? (this.snapJson - m.snapJson) / snaps : 0, jsonPerSec: (this.json - m.json) / dt, wirePerSec: (this.wire - m.wire) / dt, upPerSec: (this.wireUp - m.up) / dt,
      pingMs: p.length ? p[Math.floor(p.length / 2)] : 0, pingMaxMs: p.length ? p[p.length - 1] : 0 };
  }
}
const until = async (pred, what, ms = 20000) => { const t0 = performance.now(); while (!pred()) { if (performance.now() - t0 > ms) throw new Error(`waited ${ms} ms for ${what}`); await sleep(20); } };
const stats = async () => (await fetch(`http://127.0.0.1:${port}/stats`)).json();

const result = { when: new Date().toISOString(), clients: nClients, bots: nBots, secs, env: extraEnv, phases: [] };
const peers = [];
try {
  for (let i = 0; i < nClients; i++) {
    const p = new Peer();
    await p.open();
    p.send({ t: 'hello', v: PROTOCOL, name: `Rider ${i + 1}`, ...(i ? { room: peers[0].last.welcome.room } : { create: true }) });
    await until(() => p.last.welcome || p.last.error, 'a welcome');
    if (!p.last.welcome) throw new Error(`refused: ${p.last.error.error}`);
    peers.push(p);
  }
  const host = peers[0];
  result.deflate = host.ws.extensions || 'none';
  if (nBots) host.send({ t: 'lobby', a: 'bots', n: nBots });
  await until(() => host.last.lobby && host.last.lobby.players.length === nClients + nBots, 'the lobby to fill');
  host.send({ t: 'lobby', a: 'start' });
  await until(() => host.phase, 'the first snapshot');
  const act = (a, data = {}) => host.send({ t: 'act', a, ...data });
  const dbg = (cmd, data = {}) => act('dbg', { cmd, ...data });
  const phase = (ph, sub) => until(() => host.phase === ph && (!sub || host.sub === sub), `${ph}${sub ? '/' + sub : ''}`);
  const pinger = setInterval(() => { for (const p of peers) p.ping(); }, 250);
  let owed = 0, lastIn = performance.now();
  const walker = setInterval(() => { // 60 a second however coarse the timer is
    const t = performance.now(); owed += (t - lastIn) * 0.06; lastIn = t;
    for (; owed >= 1; owed--) peers.forEach((p, i) => p.input(i));
  }, 8);
  const sample = async (name) => {
    await sleep(1000);
    for (const p of peers) p.mark();
    const s0 = await stats(), t0 = performance.now();
    await sleep(secs * 1000);
    const rows = peers.map((p) => p.since()), s1 = await stats(), dt = performance.now() - t0;
    const avg = (k) => rows.reduce((s, r) => s + r[k], 0) / rows.length, room = s1.rooms[0] || {};
    const row = { name, snapsPerSec: avg('snapsPerSec'), snapJson: avg('snapJson'), jsonPerSec: avg('jsonPerSec'), wirePerSec: avg('wirePerSec'), upPerSec: avg('upPerSec'), pingMs: avg('pingMs'), pingMaxMs: Math.max(...rows.map((r) => r.pingMaxMs)),
      stepMs: room.avgStepMs, maxStepMs: room.maxStepMs, serverCpu: (s1.cpuMs - s0.cpuMs) / dt, rssMB: s1.mem / 1048576, faults: s1.faults, players: room.players };
    result.phases.push(row);
    say(`${name.padEnd(11)} ${row.snapsPerSec.toFixed(1)} snaps/s of ${Math.round(row.snapJson)} B  down ${(row.jsonPerSec / 1024).toFixed(1)} KB/s as JSON -> ${(row.wirePerSec / 1024).toFixed(1)} KB/s on the wire (${(100 * row.wirePerSec / row.jsonPerSec).toFixed(0)}%)  up ${(row.upPerSec / 1024).toFixed(1)} KB/s  ping ${row.pingMs.toFixed(1)} ms (worst ${row.pingMaxMs.toFixed(1)})  server: ${(100 * row.serverCpu).toFixed(1)}% of a core, step ${row.stepMs} ms, rss ${row.rssMB.toFixed(0)} MB`);
  };
  say(`${nClients} clients + ${nBots} bots; extensions: ${result.deflate}`);
  act('skipIntro'); await phase('trail');
  for (const p of peers) p.send({ t: 'act', a: 'dest', nest: 'magpie' }); // where to ride is put to the posse
  await phase('trail', 'travel');
  await sample('trail');
  dbg('skip'); await phase('raid');
  await sample('raid');
  dbg('alarm'); await phase('showdown', 'fight');
  await sample('showdown');
  dbg('win'); await phase('campfire');
  await sample('campfire');
  dbg('day', { n: 3 }); await phase('trail');
  dbg('skip'); await phase('boss');
  dbg('ambush'); await phase('boss', 'fight');
  await sample('boss fight');
  clearInterval(pinger); clearInterval(walker);
  const t = result.phases, mean = (k) => t.reduce((s, r) => s + r[k], 0) / t.length;
  result.mean = { jsonPerSec: mean('jsonPerSec'), wirePerSec: mean('wirePerSec'), upPerSec: mean('upPerSec'), serverCpu: mean('serverCpu') };
  say(`mean of the phases, per client: down ${(result.mean.wirePerSec / 1024).toFixed(1)} KB/s, up ${(result.mean.upPerSec / 1024).toFixed(1)} KB/s on the wire; a 35 minute session sends each player ${(result.mean.wirePerSec * 2100 / 1048576).toFixed(0)} MB. The server used ${(100 * result.mean.serverCpu).toFixed(1)}% of a core for this room.`);
} finally {
  for (const p of peers) { try { p.ws.terminate(); } catch { /* gone */ } }
  proc.kill('SIGTERM');
}
if (outFile) { writeFileSync(outFile, JSON.stringify(result, null, 1)); say(`written to ${outFile}`); }
