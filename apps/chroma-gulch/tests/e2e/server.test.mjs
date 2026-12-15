// End to end: the real server in its own process, on a real port, with real WebSocket clients.
// Nothing here reaches into the game; everything is learned the way a browser learns it.
//
//   npm run test:e2e
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createServer } from 'node:net';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import WebSocket from 'ws';
import { PROTOCOL, PHASE, SNAP_EVERY } from '../../src/shared/constants.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const freePort = () => new Promise((res, rej) => { const s = createServer(); s.once('error', rej); s.listen(0, '127.0.0.1', () => { const { port } = s.address(); s.close(() => res(port)); }); });

/** Start a server process and wait until it is listening. */
async function boot(env = {}) {
  const port = await freePort();
  const proc = spawn(process.execPath, ['src/server/index.js'], { cwd: ROOT, env: { ...process.env, PORT: String(port), HOST: '127.0.0.1', CG_DEBUG: '1', ...env }, stdio: ['ignore', 'pipe', 'pipe'] });
  const srv = { port, proc, out: '', err: '', exit: null, http: `http://127.0.0.1:${port}`, ws: `ws://127.0.0.1:${port}/ws` };
  proc.stdout.on('data', (d) => { srv.out += d; });
  proc.stderr.on('data', (d) => { srv.err += d; });
  proc.on('exit', (code, signal) => { srv.exit = { code, signal }; });
  for (let i = 0; i < 200 && !/listening/.test(srv.out); i++) { if (srv.exit) throw new Error(`the server exited at once: ${srv.err}`); await sleep(25); }
  assert.match(srv.out, /listening/, 'the server came up');
  return srv;
}
async function halt(srv) {
  if (!srv || srv.exit) return;
  srv.proc.kill('SIGTERM');
  for (let i = 0; i < 150 && !srv.exit; i++) await sleep(20);
}

/** One browser's worth of connection: everything received is kept, and can be waited for. */
class Peer {
  constructor(url) {
    this.msgs = []; this.closed = null; this.waiters = [];
    this.ws = new WebSocket(url);
    this.ws.on('message', (d) => { this.msgs.push(JSON.parse(d.toString())); this._wake(); });
    this.ws.on('close', (code, reason) => { this.closed = { code, reason: reason.toString() }; this._wake(); });
    this.ws.on('error', () => {});
  }
  ready() { return new Promise((res, rej) => { this.ws.once('open', res); this.ws.once('error', rej); }); }
  send(o) { if (this.ws.readyState === 1) this.ws.send(typeof o === 'string' || Buffer.isBuffer(o) ? o : JSON.stringify(o)); }
  act(a, data = {}) { this.send({ t: 'act', a, ...data }); }
  lobby(a, data = {}) { this.send({ t: 'lobby', a, ...data }); }
  of(t) { return this.msgs.filter((m) => m.t === t); }
  last(t) { for (let i = this.msgs.length - 1; i >= 0; i--) if (this.msgs[i].t === t) return this.msgs[i]; return null; }
  get phase() { const s = this.last('s'); return s ? s.g.ph : null; }
  _wake() { for (const w of [...this.waiters]) w(); }
  /** Resolve with the first truthy `pred(this)`; reject after `ms` saying what never came. */
  until(pred, what, ms = 5000) {
    return new Promise((res, rej) => {
      const check = () => { let v; try { v = pred(this); } catch { v = null; } if (!v) return false; done(); res(v); return true; };
      const done = () => { clearTimeout(timer); this.waiters.splice(this.waiters.indexOf(check), 1); };
      const timer = setTimeout(() => { done(); rej(new Error(`waited ${ms} ms for ${what} and it never came (last: ${JSON.stringify(this.msgs.at(-1))?.slice(0, 200)})`)); }, ms);
      this.waiters.push(check);
      check();
    });
  }
  close() { try { this.ws.terminate(); } catch { /* gone */ } }
}
/** Connect and say hello; resolves once the server has welcomed us (or refused). */
async function enter(srv, hello) {
  const p = new Peer(srv.ws);
  await p.ready();
  p.send({ t: 'hello', v: PROTOCOL, ...hello });
  await p.until((x) => x.last('welcome') || x.last('error') || x.closed, 'a welcome or a refusal');
  const w = p.last('welcome');
  if (w) { p.id = w.id; p.token = w.token; p.room = w.room; }
  return p;
}
/** A posse of `n` in a room of their own: the first creates it, the rest join by its code. */
async function posse(srv, n) {
  const host = await enter(srv, { name: 'Rider 1', create: true });
  assert.ok(host.room, 'a room was made');
  const rest = [];
  for (let i = 2; i <= n; i++) rest.push(await enter(srv, { name: `Rider ${i}`, room: host.room }));
  const all = [host, ...rest];
  await Promise.all(all.map((p) => p.until((x) => x.last('lobby')?.players.length === n, `a lobby of ${n}`)));
  return all;
}
const get = async (srv, p, init) => { const r = await fetch(srv.http + p, init); return { status: r.status, type: r.headers.get('content-type') || '', headers: r.headers, body: await r.text() }; };

let srv;
const peers = [];
const track = (list) => { peers.push(...[].concat(list)); return list; };
before(async () => {
  if (!existsSync(path.join(ROOT, 'dist/client/index.html'))) {
    await new Promise((res, rej) => { const b = spawn(process.execPath, ['tools/build.mjs'], { cwd: ROOT, stdio: 'ignore' }); b.on('exit', (c) => (c === 0 ? res() : rej(new Error('the client did not build')))); });
  }
  srv = await boot({ CG_MAX_PER_ADDRESS: '60' });
});
after(async () => { for (const p of peers) p.close(); await halt(srv); });

test('the server answers over HTTP: the game, its health, its numbers - and nothing it should not', async () => {
  assert.deepEqual(await get(srv, '/healthz').then((r) => [r.status, r.body]), [200, 'ok']);
  const home = await get(srv, '/');
  assert.equal(home.status, 200);
  assert.match(home.type, /text\/html/);
  assert.match(home.body, /Chroma Gulch/);
  assert.equal(home.headers.get('x-content-type-options'), 'nosniff');
  assert.equal(home.headers.get('cache-control'), 'no-cache', 'the page itself is never stale');
  const csp = home.headers.get('content-security-policy') || '';
  assert.match(csp, /script-src 'self'(;|$)/, 'the page runs its own script and nobody else\'s');
  assert.ok(!/unsafe-inline|unsafe-eval/.test(csp), 'and nothing typed into it can become script or style');
  const script = /src="([^"]+\.js)"/.exec(home.body);
  assert.ok(script, 'the page names its script');
  assert.match(script[1], /-[0-9A-Z]{8}\.js$/, 'by a name made from its contents');
  const js = await get(srv, script[1].startsWith('/') ? script[1] : `/${script[1]}`);
  assert.equal(js.status, 200);
  assert.match(js.type, /javascript/);
  assert.ok(js.body.length > 100000, 'and the script is the game');
  assert.match(js.headers.get('cache-control'), /max-age=31536000, immutable/, 'a file named after its contents can be kept for good');
  assert.match(js.headers.get('content-encoding') || '', /^(br|gzip)$/, 'and it travels compressed');
  const sheet = /href="([^"]+\.css)"/.exec(home.body);
  assert.ok(sheet && (await get(srv, `/${sheet[1]}`)).status === 200, 'the page names its stylesheet, and it is there');
  for (const font of home.body.matchAll(/rel="preload" as="font"[^>]*href="([^"]+)"/g)) {
    const f = await fetch(`${srv.http}/${font[1]}`);
    assert.deepEqual([f.status, f.headers.get('content-type')], [200, 'font/woff2'], `${font[1]} is there to be preloaded`);
    await f.arrayBuffer();
  }
  // last week's script is gone, and asking for it does not get you this week's page dressed up as a script
  for (const gone of ['/app.js', '/app-00000000.js', '/assets/none-AAAAAAAA.woff2']) {
    const r = await get(srv, gone);
    assert.equal(r.status, 404, `${gone} is not there`);
    assert.ok(!/Chroma Gulch/.test(r.body));
  }
  // a room link is the app too
  assert.match((await get(srv, '/ABCD')).body, /Chroma Gulch/);
  const head = await fetch(srv.http + '/', { method: 'HEAD' });
  assert.deepEqual([head.status, (await head.text()).length], [200, 0]);
  // things that used to be able to hurt
  assert.equal((await get(srv, '/%E0%A4%A')).status, 400, 'a malformed URL is a bad request, not an unhandled rejection');
  assert.equal((await get(srv, '/', { method: 'POST' })).status, 405);
  for (const sneaky of ['/..%2f..%2fpackage.json', '/%2e%2e/%2e%2e/package.json', '/..%5c..%5cpackage.json', '/%00', '/assets/..%2f..%2f..%2fpackage.json']) {
    const r = await get(srv, sneaky);
    assert.ok(!/"chroma-gulch"/.test(r.body), `${sneaky} did not leave the client folder`);
  }
  // the licences of the works by others that every player is sent travel with them, readable as text
  const lic = await get(srv, '/licenses.txt');
  assert.deepEqual([lic.status, lic.type], [200, 'text/plain; charset=utf-8']);
  for (const work of ['three.js', 'The MIT License', 'Rye', 'Zilla Slab']) assert.ok(lic.body.includes(work), `the licences name ${work}`);
  assert.equal(lic.body.split('SIL Open Font License, Version 1.1').length - 1 >= 2, true, 'both typefaces carry the OFL');
  const stats = JSON.parse((await get(srv, '/stats')).body);
  assert.ok(Array.isArray(stats.rooms) && stats.mem > 0 && stats.faults === 0);
});

test('five friends: one makes the posse, four join by its code, and they ride out into the same world', async () => {
  const ps = track(await posse(srv, 5));
  const [host, b] = ps;
  assert.match(host.room, /^[A-HJ-NP-Z]{4}$/);
  assert.equal(new Set(ps.map((p) => p.id)).size, 5);
  assert.equal(new Set(ps.map((p) => p.token)).size, 5);
  for (const p of ps) assert.deepEqual([p.last('lobby').room, p.last('lobby').host, p.last('lobby').phase], [host.room, host.id, PHASE.LOBBY]);
  // the lobby is shared
  b.lobby('role', { role: 'eyes' });
  b.lobby('ready', { on: true });
  await host.until((x) => { const me = x.last('lobby').players.find((q) => q.id === b.id); return me.role === 'eyes' && me.ready; }, 'the host to see the guest pick and ready up');
  b.lobby('start');
  await sleep(150);
  assert.equal(host.last('lobby').phase, PHASE.LOBBY, 'a guest cannot start');
  host.lobby('start');
  await Promise.all(ps.map((p) => p.until((x) => x.phase === PHASE.INTRO, 'the intro')));
  // exactly one of five is told it is the Cuckoo, and only by its own socket
  const told = ps.map((p) => p.of('sync').at(-1).you.cuckoo);
  assert.equal(told.filter((x) => x === 1).length, 1);
  const ck = ps[told.indexOf(1)];
  for (const p of ps) if (p !== ck) assert.ok(!JSON.stringify(p.msgs).includes('"cuckoo":1'), 'no honest client has been sent the word');
  host.act('dbg', { cmd: 'skip' });
  await Promise.all(ps.map((p) => p.until((x) => x.phase === PHASE.TRAIL, 'the trail')));
  // twenty snapshots a second, the same ticks to everyone, the same public world
  for (const p of ps) p.msgs.length = 0;
  await sleep(1000);
  const counts = ps.map((p) => p.of('s').length);
  for (const n of counts) assert.ok(n >= 15 && n <= 25, `about twenty snapshots in a second (${counts})`);
  const tick = Math.min(...ps.map((p) => p.last('s').k));
  const at = ps.map((p) => p.of('s').find((s) => s.k === tick));
  assert.ok(at.every(Boolean) && tick % SNAP_EVERY === 0);
  const pub = (s) => JSON.stringify([s.p, s.v, s.b, s.g]);
  for (const s of at) assert.equal(pub(s), pub(at[0]));
  // input goes up, movement comes down - to the one who pressed the key and to everyone watching
  const row = (peer, id) => peer.last('s').p.find((q) => q[0] === id);
  const start = row(host, b.id).slice(1, 4);
  for (let s = 1; s <= 60; s++) { b.send({ t: 'in', s, mx: 0, mz: 1, yaw: 0, b: 0, ax: 0, az: 0 }); await sleep(16); }
  await sleep(200);
  const moved = (peer) => { const r = row(peer, b.id); return Math.hypot(r[1] - start[0], r[3] - start[2]); };
  assert.ok(moved(host) > 2 && moved(b) > 2, `the walker moved ${moved(host).toFixed(1)} m on the host's screen`);
  assert.ok(Math.abs(moved(host) - moved(ps[3])) < 0.8, 'and everybody watching saw the same walk');
  assert.ok(b.last('s').me.a >= 55, 'the server says which of our inputs it has caught up to');
  // chat reaches everyone, as text
  host.act('chat', { text: '<b>howdy</b>' });
  const heard = await b.until((x) => x.of('s').flatMap((s) => s.ev || []).find((e) => e.e === 'chat'), 'the chat line');
  assert.deepEqual([heard.id, heard.text], [host.id, '<b>howdy</b>']);
  // ping
  host.send({ t: 'ping', c: 9 });
  assert.equal((await host.until((x) => x.last('pong'), 'a pong')).c, 9);
  for (const p of ps) p.close();
});

test('a dropped connection keeps its saddle; the token brings the rider back, and a second window takes the seat from the first', async () => {
  const ps = track(await posse(srv, 2));
  const [a, b] = ps;
  a.lobby('start');
  await a.until((x) => x.phase === PHASE.INTRO, 'the intro');
  a.act('dbg', { cmd: 'skip' });
  await b.until((x) => x.phase === PHASE.TRAIL, 'the trail');
  // b has been playing for a while: its inputs are numbered into the thousands
  for (let s = 5000; s < 5010; s++) b.send({ t: 'in', s, mx: 0, mz: 0, yaw: 0, b: 0, ax: 0, az: 0 });
  await b.until((x) => x.last('s').me.a >= 5009, 'the server to catch up on them');
  b.close();
  await a.until((x) => x.last('lobby').players.find((q) => q.id === b.id)?.on === false, 'the others to see the empty chair');
  assert.equal(a.last('lobby').players.length, 4, 'two riders and two bots: the seat is still there');
  // back, as a reloaded page would come: same room, same token, inputs numbered from one
  const back = track(await enter(srv, { name: 'whoever', room: a.room, token: b.token }));
  assert.deepEqual([back.last('welcome').rejoin, back.id, back.token], [true, b.id, b.token]);
  await a.until((x) => x.last('lobby').players.find((q) => q.id === b.id)?.on === true, 'the chair to fill again');
  await back.until((x) => x.last('s'), 'snapshots to resume');
  const before = back.last('s').p.find((q) => q[0] === b.id).slice(1, 4);
  for (let s = 1; s <= 40; s++) { back.send({ t: 'in', s, mx: 1, mz: 0, yaw: 0, b: 0, ax: 0, az: 0 }); await sleep(16); }
  await sleep(150);
  const now = back.last('s').p.find((q) => q[0] === b.id);
  assert.ok(Math.hypot(now[1] - before[0], now[3] - before[2]) > 1.2, 'and is obeyed from the first key');
  // the same token again, from another window
  const second = track(await enter(srv, { room: a.room, token: b.token }));
  assert.equal(second.id, b.id);
  await back.until((x) => x.closed, 'the first window to be let go');
  assert.deepEqual(back.closed, { code: 4000, reason: 'replaced' }, 'told on purpose, so that it does not come straight back');
  await second.until((x) => x.last('s'), 'the new window to be fed');
  // a stranger mid-session takes a bot's saddle; a wrong code is a polite no
  const late = track(await enter(srv, { name: 'Latecomer', room: a.room }));
  assert.ok(late.id && /^bot/.test(late.id), 'rides a horse that was already in the posse');
  const lost = track(await enter(srv, { name: 'Lost', room: 'QQQQ' }));
  assert.match(lost.last('error').error, /No posse called QQQQ/);
  const old = track(await enter(srv, { name: 'Old', room: a.room, v: PROTOCOL + 1 }));
  assert.match(old.last('error').error, /out of date/);
  for (const p of [a, second, late, lost, old]) p.close();
});

test('a client that sends rubbish, or floods, or lies, hurts nobody but itself', async () => {
  const ps = track(await posse(srv, 2));
  const [a, b] = ps;
  a.lobby('start');
  await a.until((x) => x.phase === PHASE.INTRO, 'the intro');
  a.act('dbg', { cmd: 'skip' });
  await b.until((x) => x.phase === PHASE.TRAIL, 'the trail');
  const vandal = track(await enter(srv, { name: 'Vandal', room: a.room }));
  assert.ok(vandal.id);
  const spike = '{"toString":null,"valueOf":null}';
  for (const raw of [
    'not json', '', '[]', 'null', '42', '{"t":5}', '{"t":"act","a":"__proto__"}', '{"t":"act","a":"constructor"}', '{"t":"act","a":"toString"}',
    `{"t":"in","s":${spike},"mx":${spike},"b":${spike}}`, `{"t":"act","a":"emote","k":${spike}}`, `{"t":"act","a":"chat","text":${spike}}`, `{"t":"lobby","a":"name","name":${spike}}`,
    `{"t":"act","a":"dbg","cmd":"cuckoo","id":${spike}}`, `{"t":"hello","v":${PROTOCOL},"name":${spike},"room":${spike},"token":${spike}}`, '{"t":"act","a":"vote","yes":true}', '{"t":"act","a":"swap"}',
    '{"t":"act","a":"poll","side":"a"}', '{"t":"in","s":1e308,"mx":1e308,"mz":-1e308,"yaw":1e308,"ax":1e308,"az":1e308,"b":4294967295}', '{"__proto__":{"t":"act"},"t":"act","a":"haul"}',
  ]) vandal.send(raw);
  vandal.send(Buffer.from([0, 255, 254, 1, 2, 3]));
  await sleep(300);
  assert.equal(vandal.closed, null, 'rubbish is ignored, not punished');
  assert.equal((await get(srv, '/healthz')).status, 200);
  // a flood: thousands of messages in a burst are mostly dropped, and the room does not slow down for anyone else
  a.msgs.length = 0;
  for (let i = 0; i < 4000; i++) vandal.act('chat', { text: `spam ${i}` });
  for (let i = 0; i < 4000; i++) vandal.send({ t: 'in', s: 100 + i, mx: 1, mz: 1, yaw: 0, b: 0, ax: 0, az: 0 });
  await sleep(1000);
  const n = a.of('s').length;
  assert.ok(n >= 15 && n <= 25, `the others still get their twenty snapshots a second (${n})`);
  const spam = a.of('s').flatMap((s) => s.ev || []).filter((e) => e.e === 'chat');
  assert.ok(spam.length <= 3, `chat is rate-limited: ${spam.length} of 4000 lines got through`);
  // a frame bigger than any real message closes that socket, and only that socket
  vandal.send(JSON.stringify({ t: 'act', a: 'chat', text: 'x'.repeat(8000) }));
  await vandal.until((x) => x.closed, 'the oversized frame to end the connection');
  assert.equal(vandal.closed.code, 1009);
  await sleep(200);
  a.msgs.length = 0;
  await sleep(300);
  assert.ok(a.of('s').length >= 4 && b.last('s'), 'and the session goes on');
  const stats = JSON.parse((await get(srv, '/stats')).body);
  assert.equal(stats.faults, 0, 'not one of those messages made a handler throw');
  assert.ok(stats.rooms.every((r) => r.faults === 0));
  assert.equal(srv.exit, null);
  for (const p of ps) p.close();
});

test('a whole session over the wire: three days, the Roost, the getaway, the result on every screen, and round again', async () => {
  const ps = track(await posse(srv, 3));
  const [host] = ps;
  const all = (pred, what, ms) => Promise.all(ps.map((p) => p.until(pred, what, ms)));
  host.lobby('start');
  await all((x) => x.phase === PHASE.INTRO, 'the intro');
  host.act('dbg', { cmd: 'skip' });
  await all((x) => x.phase === PHASE.TRAIL, 'the trail');
  // day one, the short way: to the nest, out again with eggs, round the fire
  host.act('dbg', { cmd: 'skip' });
  await all((x) => x.phase === PHASE.RAID, 'the raid');
  host.act('dbg', { cmd: 'bank', n: 6 });
  host.act('dbg', { cmd: 'skip' });
  await all((x) => x.phase === PHASE.CAMPFIRE, 'the campfire', 9000);
  await all((x) => x.last('s').g.crate[0] === 11, 'the crate count to reach every screen');
  for (let i = 0; i < 6 && host.phase === PHASE.CAMPFIRE && host.last('s').g.sub !== 'poll'; i++) { host.act('dbg', { cmd: 'skip' }); await sleep(250); }
  await all((x) => x.last('s').g.sub === 'poll', 'the poll');
  for (const p of ps) p.act('poll', { side: 'a' });
  await all((x) => Object.keys(x.last('s').g.s.pollVotes || {}).length === 3, 'three public votes');
  await all((x) => x.phase === PHASE.TRAIL && x.last('s').g.day === 2, 'the second morning', 20000);
  assert.equal(new Set(ps.map((p) => JSON.stringify(p.of('sync').at(-1).mods))).size, 1, 'the rule the poll set reached everyone the same');
  assert.equal(host.of('sync').at(-1).mods.length, 1);
  // the last day
  host.act('dbg', { cmd: 'day', n: 3 });
  await all((x) => x.phase === PHASE.TRAIL && x.last('s').g.day === 3, 'the last morning');
  host.act('dbg', { cmd: 'skip' });
  await all((x) => x.phase === PHASE.BOSS, 'the Roost');
  host.act('dbg', { cmd: 'skip' });
  await all((x) => x.last('s').g.sub === 'fight', 'the fight');
  await sleep(2200); // his roar: he cannot be hurt while it lasts
  host.act('dbg', { cmd: 'skip' });
  await all((x) => x.phase === PHASE.GETAWAY, 'the getaway', 12000);
  host.act('dbg', { cmd: 'skip' });
  await all((x) => x.phase === PHASE.ENDING, 'the ending');
  for (const p of ps) {
    const r = (await p.until((x) => x.of('sync').at(-1)?.result, 'the result')).result ?? p.of('sync').at(-1).result;
    assert.deepEqual([r.winner, r.reason], ['posse', 'golden-out']);
    assert.equal(r.players.length, 4, 'three riders and the bot that filled the fourth saddle');
  }
  // everybody has seen enough: back to the lobby together, bots gone, ready to go again
  for (const p of ps) p.act('again');
  await all((x) => x.last('lobby').phase === PHASE.LOBBY && x.last('lobby').players.length === 3, 'the lobby');
  assert.deepEqual(host.last('lobby').players.map((q) => [q.bot, q.ready, q.on]), [[false, false, true], [false, false, true], [false, false, true]]);
  host.lobby('start');
  await all((x) => x.msgs.slice(-30).some((m) => m.t === 's' && m.g.ph === PHASE.INTRO && m.g.day === 1), 'a second session to begin');
  for (const p of ps) p.close();
  assert.equal(JSON.parse((await get(srv, '/stats')).body).faults, 0);
});

test('limits: so many rooms, so many sockets from one place, so many wrong guesses - and then a polite no', async () => {
  const small = await boot({ CG_MAX_ROOMS: '2', CG_MAX_PER_ADDRESS: '5' });
  const mine = [];
  try {
    const a = await enter(small, { name: 'A', create: true }); mine.push(a);
    const b = await enter(small, { name: 'B', create: true }); mine.push(b);
    assert.ok(a.room && b.room && a.room !== b.room);
    const c = await enter(small, { name: 'C', create: true }); mine.push(c);
    assert.match(c.last('error').error, /valley is full/);
    // the same socket may try again, a few times
    for (let i = 0; i < 4; i++) c.send({ t: 'hello', v: PROTOCOL, name: 'C', room: 'ZZZZ' });
    await c.until((x) => x.of('error').length >= 5, 'five refusals');
    assert.equal(c.closed, null);
    c.send({ t: 'hello', v: PROTOCOL, name: 'C', room: 'ZZZY' });
    await c.until((x) => x.closed, 'the sixth wrong guess to end the call');
    assert.deepEqual(c.closed, { code: 4000, reason: 'refused' });
    // five sockets from one address is this server's limit: the sixth is told so and hung up on
    const d = await enter(small, { name: 'D', room: a.room }); mine.push(d);
    const e = await enter(small, { name: 'E', room: a.room }); mine.push(e);
    const f = await enter(small, { name: 'F', room: a.room }); mine.push(f);
    assert.ok(d.id && e.id && f.id, 'five at once is fine (the closed one does not count)');
    const g = new Peer(small.ws); mine.push(g);
    await g.until((x) => x.closed, 'the sixth socket to be turned away');
    assert.match(g.last('error').error, /Too many riders from one place/);
    assert.equal(g.closed.reason, 'crowded');
    f.close();
    await sleep(150);
    const h = await enter(small, { name: 'H', room: a.room }); mine.push(h);
    assert.ok(h.id, 'and a place frees up when somebody leaves');
    assert.equal(small.exit, null);
  } finally { for (const p of mine) p.close(); await halt(small); }
});

test('a server on the open internet does not give its rooms away: /stats counts them but does not name them', async () => {
  const pub = await boot({ CG_DEBUG: '0' });
  const mine = [];
  try {
    const a = await enter(pub, { name: 'A', create: true }); mine.push(a);
    assert.match(a.room, /^[A-HJ-NP-Z]{4}$/);
    const r = await get(pub, '/stats');
    const stats = JSON.parse(r.body);
    assert.equal(stats.rooms.length, 1, 'the room is counted');
    assert.ok(!r.body.includes(`"${a.room}"`), 'its code is nowhere in the answer');
    assert.ok(stats.rooms.every((x) => !('room' in x)));
  } finally { for (const p of mine) p.close(); await halt(pub); }
});

test('a host that stops the server: every rider is told why before the line drops, the process leaves cleanly, and the next server knows a rider coming back from a stranger', async () => {
  const first = await boot();
  const mine = [];
  try {
    const ps = await posse(first, 2); mine.push(...ps);
    const [a, b] = ps;
    a.lobby('start');
    await b.until((x) => x.phase === PHASE.INTRO, 'the intro');
    const quiet = new Peer(first.ws); mine.push(quiet); // a socket that has not said hello yet
    await quiet.ready();
    first.proc.kill('SIGTERM');
    for (const p of ps) {
      await p.until((x) => x.closed, 'the line to drop');
      assert.match(p.last('error').error, /being restarted/, 'told so in a sentence');
      assert.deepEqual(p.closed, { code: 4000, reason: 'restart' }, 'and hung up on on purpose, so that the page does not sit there riding back');
    }
    await quiet.until((x) => x.closed, 'the quiet socket to be closed as well');
    for (let i = 0; i < 150 && !first.exit; i++) await sleep(20);
    assert.deepEqual(first.exit, { code: 0, signal: null }, 'gone by its own hand, with nothing for the host to kill');
    assert.match(first.out, /SIGTERM: closing 1 rooms and 3 sockets/);
    assert.ok(!/failed|Error|Unhandled/i.test(first.err), `nothing on stderr: ${first.err.slice(0, 400)}`);
    // the server that takes its place has never heard of the posse
    const next = await boot();
    try {
      const back = await enter(next, { name: 'Rider 1', room: a.room, token: a.token }); mine.push(back);
      assert.match(back.last('error').error, new RegExp(`^The posse ${a.room} is gone: the server was restarted`), 'a rider coming back with a seat is told what became of it');
      const stranger = await enter(next, { name: 'Stranger', room: a.room }); mine.push(stranger);
      assert.match(stranger.last('error').error, new RegExp(`^No posse called ${a.room}`), 'a code with no seat behind it is still just a wrong code');
      const again = await enter(next, { name: 'Rider 1', create: true }); mine.push(again);
      assert.ok(again.room && again.last('welcome').rejoin === false, 'and a new posse can be made at once');
    } finally { await halt(next); }
  } finally { for (const p of mine) p.close(); await halt(first); }
});

test('the server shuts down when asked, and never fell over while all of this was going on', async () => {
  assert.equal(srv.exit, null, 'still up after everything above');
  assert.ok(!/failed|Error|Unhandled/i.test(srv.err), `nothing on stderr: ${srv.err.slice(0, 400)}`);
  await halt(srv);
  assert.deepEqual(srv.exit, { code: 0, signal: null }, 'gone, with a clean exit');
});
