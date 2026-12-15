// End to end: the real server in its own process, on a real port, with real WebSocket clients.
// Nothing here reaches into the game; everything is learned the way a browser learns it.
//
//   npm run test:e2e
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createServer } from 'node:net';
import { existsSync, readdirSync, statSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import WebSocket from 'ws';
import { PROTOCOL, PHASE, SNAP_EVERY } from '../../src/shared/constants.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const freePort = () => new Promise((res, rej) => { const s = createServer(); s.once('error', rej); s.listen(0, '127.0.0.1', () => { const { port } = s.address(); s.close(() => res(port)); }); });

/** Start a server process and wait until it is listening. */
async function boot(env = {}, nodeArgs = []) {
  const port = await freePort();
  const proc = spawn(process.execPath, [...nodeArgs, 'src/server/index.js'], { cwd: ROOT, env: { ...process.env, PORT: String(port), HOST: '127.0.0.1', CG_DEBUG: '1', ...env }, stdio: ['ignore', 'pipe', 'pipe'] });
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
  constructor(url, opts) {
    this.msgs = []; this.closed = null; this.waiters = [];
    this.ws = new WebSocket(url, opts);
    this.deaf = false; // a page that has stopped answering: a shut laptop, a lost network
    this.ws.on('message', (d) => {
      const m = JSON.parse(d.toString());
      if (m.t === 'hb' && !this.deaf) this.send({ t: 'hb' }); // as the game answers it
      this.msgs.push(m);
      this._wake();
    });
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
async function enter(srv, hello, opts) {
  const p = new Peer(srv.ws, opts);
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
  srv = await boot({ CG_MAX_PER_ADDRESS: '60', CG_ROOMS_PER_ADDRESS: '100' }); // every test here comes from one address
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
  // the build compressed it at the best setting, and the server sends that from the first request on
  const scriptFile = path.join(ROOT, 'dist/client', script[1]);
  if (existsSync(`${scriptFile}.br`)) {
    const br = await fetch(`${srv.http}/${script[1]}`, { headers: { 'accept-encoding': 'br' } });
    assert.deepEqual([br.headers.get('content-encoding'), Number(br.headers.get('content-length'))], ['br', statSync(`${scriptFile}.br`).size]);
    await br.arrayBuffer();
    assert.equal((await get(srv, `/${script[1]}.br`)).status, 404, 'the compressed copy is never asked for by name');
  }
  const sheet = /href="([^"]+\.css)"/.exec(home.body);
  assert.ok(sheet && (await get(srv, `/${sheet[1]}`)).status === 200, 'the page names its stylesheet, and it is there');
  for (const font of home.body.matchAll(/rel="preload" as="font"[^>]*href="([^"]+)"/g)) {
    const f = await fetch(`${srv.http}/${font[1]}`);
    assert.deepEqual([f.status, f.headers.get('content-type')], [200, 'font/woff2'], `${font[1]} is there to be preloaded`);
    await f.arrayBuffer();
  }
  // the stylesheet offers each typeface in an older form too, for browsers that want it
  const woff = readdirSync(path.join(ROOT, 'dist/client/assets')).find((n) => n.endsWith('.woff'));
  if (woff) {
    const f = await fetch(`${srv.http}/assets/${woff}`);
    await f.arrayBuffer();
    assert.deepEqual([f.status, f.headers.get('content-type')], [200, 'font/woff'], `${woff} goes as a font`);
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
  assert.equal(back.last('error')?.why, 'replaced', 'and in words first, which a proxy cannot lose the way it can lose a close');
  await second.until((x) => x.last('s'), 'the new window to be fed');
  // a stranger mid-session takes a bot's saddle; a wrong code is a polite no
  const late = track(await enter(srv, { name: 'Latecomer', room: a.room }));
  assert.ok(late.id && /^bot/.test(late.id), 'rides a horse that was already in the posse');
  const lost = track(await enter(srv, { name: 'Lost', room: 'QQQQ' }));
  assert.match(lost.last('error').error, /No posse called QQQQ/);
  const old = track(await enter(srv, { name: 'Old', room: a.room, v: PROTOCOL + 1 }));
  assert.match(old.last('error').error, /out of date/);
  assert.equal(old.last('error').why, 'outdated', 'a refusal says in a word what kind it is, for the page to act on');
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
  const small = await boot({ CG_MAX_ROOMS: '2', CG_MAX_PER_ADDRESS: '5', CG_ROOMS_PER_ADDRESS: '3' });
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

// Behind a proxy every socket comes from the proxy. These servers trust one, which this test plays:
// it writes x-forwarded-for as a proxy would, the visitor's own claims first and the address the
// proxy was reached from last.
const from = (real, forged = '') => ({ headers: { 'x-forwarded-for': forged ? `${forged}, ${real}` : real } });
const roomsUp = async (s) => JSON.parse((await get(s, '/stats')).body).rooms.length;

test('behind a proxy a visitor is the address the proxy wrote, and writing another of their own gets them nowhere', async () => {
  const px = await boot({ CG_TRUST_PROXY: '1', CG_MAX_PER_ADDRESS: '3', CG_DEBUG: '0' });
  const mine = [];
  try {
    for (let i = 0; i < 3; i++) { const p = new Peer(px.ws, from('198.51.100.7', `10.9.8.${i}`)); mine.push(p); await p.ready(); }
    const extra = new Peer(px.ws, from('198.51.100.7', '10.9.8.200')); mine.push(extra);
    await extra.until((x) => x.closed, 'the fourth line from one place to be let go');
    assert.equal(extra.closed.reason, 'crowded');
    assert.match(extra.last('error').error, /Too many riders from one place/);
    const other = await enter(px, { name: 'B', create: true }, from('198.51.100.8', '198.51.100.7')); mine.push(other);
    assert.ok(other.room, 'while somebody else behind the same proxy is let in, whoever they say they are');
  } finally { for (const p of mine) p.close(); await halt(px); }
});

test('every server has a ceiling on lines, and a line that never says which posse it wants is let go', async () => {
  const s = await boot({ CG_MAX_SOCKETS: '3', CG_HELLO_SECONDS: '1' });
  const mine = [];
  try {
    const rider = await enter(s, { name: 'A', create: true }); mine.push(rider);
    const idle = new Peer(s.ws); mine.push(idle); await idle.ready();
    const third = new Peer(s.ws); mine.push(third); await third.ready();
    const fourth = new Peer(s.ws); mine.push(fourth);
    await fourth.until((x) => x.closed, 'the fourth line to be turned away');
    assert.equal(fourth.closed.reason, 'full');
    assert.match(fourth.last('error').error, /valley is full/);
    await idle.until((x) => x.closed, 'the silent line to be let go', 3000);
    assert.deepEqual(idle.closed, { code: 4000, reason: 'quiet' });
    await sleep(300);
    assert.equal(rider.closed, null, 'a rider who said hello in time is not');
    rider.send({ t: 'ping', c: 1 });
    await rider.until((x) => x.last('pong'), 'the rider\'s line to be alive');
    const next = await enter(s, { name: 'B', room: rider.room }); mine.push(next);
    assert.ok(next.id, 'and the places the silent ones held are free again');
  } finally { for (const p of mine) p.close(); await halt(s); }
});

test('one place may have two posses open; an empty lobby closes within the minute, a session waits for its riders', async () => {
  const s = await boot({ CG_TRUST_PROXY: '1', CG_LOBBY_IDLE_SECONDS: '1' });
  const mine = [];
  try {
    const a = await enter(s, { name: 'A', create: true }, from('198.51.100.7')); mine.push(a);
    const b = await enter(s, { name: 'B', create: true }, from('198.51.100.7')); mine.push(b);
    const c = await enter(s, { name: 'C', create: true }, from('198.51.100.7')); mine.push(c);
    assert.ok(a.room && b.room);
    assert.match(c.last('error').error, /Too many posses started from one place/);
    const d = await enter(s, { name: 'D', create: true }, from('198.51.100.9')); mine.push(d);
    assert.ok(d.room, 'somebody else can still start one');
    // b's posse rides out; then everyone leaves both: the lobby has nothing to wait for, the session does
    const b2 = await enter(s, { name: 'B2', room: b.room }, from('198.51.100.7')); mine.push(b2);
    b.lobby('start');
    await b.until((x) => x.phase === PHASE.INTRO, 'the session to begin');
    a.close(); b.close(); b2.close();
    for (let i = 0; i < 60 && (await roomsUp(s)) > 2; i++) await sleep(100);
    assert.equal(await roomsUp(s), 2, 'the empty lobby closed; the session and d\'s lobby did not');
    const late = await enter(s, { name: 'Late', room: a.room }, from('198.51.100.10')); mine.push(late);
    assert.match(late.last('error').error, /No posse called/);
    const back = await enter(s, { name: 'B', room: b.room, token: b.token }, from('198.51.100.7')); mine.push(back);
    assert.equal(back.last('welcome')?.rejoin, true, 'a rider can still ride back into the session');
    const e = await enter(s, { name: 'E', create: true }, from('198.51.100.7')); mine.push(e);
    assert.ok(e.room, 'and with the lobby gone, A\'s place may start another');
  } finally { for (const p of mine) p.close(); await halt(s); }
});

test('guessing codes: twenty different wrong ones from one place, and then no code is right for a while', async () => {
  const s = await boot({ CG_TRUST_PROXY: '1', CG_DEBUG: '0' });
  const mine = [];
  try {
    const host = await enter(s, { name: 'Host', create: true }, from('198.51.100.7')); mine.push(host);
    // somebody retrying the one code they were given counts it once
    const confused = new Peer(s.ws, from('203.0.113.66')); mine.push(confused); await confused.ready();
    const given = host.room === 'QQQA' ? 'QQQB' : 'QQQA';
    for (let i = 0; i < 5; i++) {
      confused.send({ t: 'hello', v: PROTOCOL, name: 'C', room: given });
      await confused.until((x) => x.of('error').length > i, 'a refusal');
    }
    confused.close();
    // a guesser has to try different ones: nineteen more, with a seat token or without
    const codes = [...'ABCDEFGHJKLMNPQRSTUVWXYZ'].map((c) => `QQQ${c}`).filter((c) => c !== host.room && c !== given).slice(0, 19);
    let wrong = 0;
    while (wrong < codes.length) {
      const g = new Peer(s.ws, from('203.0.113.66', `10.0.0.${wrong}`)); mine.push(g); await g.ready();
      for (let i = 0; i < 6 && wrong < codes.length; i++, wrong++) {
        const code = codes[wrong];
        g.send({ t: 'hello', v: PROTOCOL, name: 'G', room: code, ...(wrong % 2 ? { token: 'f'.repeat(32) } : {}) });
        await g.until((x) => x.of('error').length > i, 'a refusal');
        assert.match(g.last('error').error, /^(No posse called|The posse \w+ is gone)/);
      }
    }
    const right = await enter(s, { name: 'G', room: host.room }, from('203.0.113.66')); mine.push(right);
    assert.match(right.last('error')?.error || '', /Too many wrong codes from one place/, 'the right code tells a guesser nothing now');
    const sneaky = await enter(s, { name: 'G', create: true, room: host.room }, from('203.0.113.66')); mine.push(sneaky);
    assert.ok(sneaky.room && sneaky.room !== host.room, 'starting a posse never joins one, so it cannot be used to test a code either');
    const friend = await enter(s, { name: 'Friend', room: host.room }, from('198.51.100.8')); mine.push(friend);
    assert.ok(friend.id, 'and somebody else with the code still gets in');
  } finally { for (const p of mine) p.close(); await halt(s); }
});

test('lines that never say which posse they want: a few from one place at a time, and everybody else still gets in', async () => {
  const s = await boot({ CG_TRUST_PROXY: '1', CG_MAX_ROOMS: '3', CG_DEBUG: '0' });
  const mine = [];
  try {
    // three places open line after line and say nothing, as many as they are let
    for (const who of ['198.51.100.66', '198.51.100.67', '198.51.100.68']) for (let i = 0; i < 12; i++) mine.push(new Peer(s.ws, from(who)));
    await sleep(600);
    const turned = mine.filter((p) => p.last('error')?.why === 'crowded');
    assert.equal(turned.length, 12, 'eight lines from each place wait for their hello; the rest are told no at once');
    assert.ok(turned.every((p) => /Too many riders from one place/.test(p.last('error').error)));
    assert.equal(JSON.parse((await get(s, '/stats')).body).pending, 24);
    const other = await enter(s, { name: 'Other', create: true }, from('203.0.113.9')); mine.push(other);
    assert.ok(other.room, 'and somebody from anywhere else starts a posse as if they were not there');
    const friend = await enter(s, { name: 'Friend', room: other.room }, from('203.0.113.10')); mine.push(friend);
    assert.ok(friend.id);
  } finally { for (const p of mine) p.close(); await halt(s); }
  // and all of them together have a ceiling: past it a new line is told the server is busy, until one goes
  const t = await boot({ CG_TRUST_PROXY: '1', CG_MAX_PENDING: '4' });
  const held = [];
  try {
    for (let i = 0; i < 4; i++) { const p = new Peer(t.ws, from(`198.51.100.${70 + i}`)); held.push(p); await p.ready(); }
    const late = new Peer(t.ws, from('203.0.113.9')); held.push(late);
    await late.until((x) => x.closed, 'the fifth line to be turned away');
    assert.equal(late.last('error').why, 'busy');
    assert.match(late.last('error').error, /Too many riders are arriving at once/);
    held[0].close();
    await sleep(150);
    const next = await enter(t, { name: 'Next', create: true }, from('203.0.113.9')); held.push(next);
    assert.ok(next.room, 'a place is free again the moment one of them goes');
  } finally { for (const p of held) p.close(); await halt(t); }
});

test('a rider with a saddle gets back in even while somebody at the same address has been guessing codes', async () => {
  const s = await boot({ CG_TRUST_PROXY: '1', CG_DEBUG: '0' });
  const mine = [];
  try {
    const host = await enter(s, { name: 'Host', create: true }, from('198.51.100.7')); mine.push(host);
    const rider = await enter(s, { name: 'Rider', room: host.room }, from('203.0.113.66')); mine.push(rider);
    host.lobby('start');
    await rider.until((x) => x.phase === PHASE.INTRO, 'the session to begin');
    rider.close();
    // a neighbour behind the same address (a shared flat, a café) tries twenty codes
    const codes = [...'ABCDEFGHJKLMNPQRSTUVWXYZ'].map((c) => `QQQ${c}`).filter((c) => c !== host.room).slice(0, 20);
    for (let i = 0; i < codes.length; i += 5) {
      const g = new Peer(s.ws, from('203.0.113.66')); mine.push(g); await g.ready();
      for (let k = 0; k < 5; k++) { g.send({ t: 'hello', v: PROTOCOL, name: 'G', room: codes[i + k] }); await g.until((x) => x.of('error').length > k, 'a refusal'); }
    }
    const stranger = await enter(s, { name: 'G', room: host.room }, from('203.0.113.66')); mine.push(stranger);
    assert.equal(stranger.last('error')?.why, 'guessing', 'the right code tells the guesser nothing');
    const back = await enter(s, { name: 'Rider', room: host.room, token: rider.token }, from('203.0.113.66')); mine.push(back);
    assert.equal(back.last('welcome')?.rejoin, true, 'but the rider who was there rides straight back into their saddle');
    assert.equal(back.id, rider.id);
  } finally { for (const p of mine) p.close(); await halt(s); }
});

test('a rider whose line goes silent is asked whether they are still there, and let go if they do not answer: the seat waits, autopilot rides it', async () => {
  const s = await boot({ CG_SILENT_SECONDS: '2' });
  const mine = [];
  try {
    const ps = await posse(s, 3); mine.push(...ps);
    const [a, b, c] = ps;
    // in the lobby a silent line gives its place back
    c.deaf = true;
    await c.until((x) => x.closed, 'the silent lobby line to be let go', 5000);
    assert.deepEqual(c.closed, { code: 4001, reason: 'silent' }, 'not 4000: a page that wakes comes straight back');
    assert.ok(c.of('hb').length >= 1, 'it was asked first');
    await a.until((x) => x.last('lobby').players.length === 2, 'its place in the lobby to go');
    // in a session the saddle waits, with autopilot on it
    a.lobby('start');
    await b.until((x) => x.phase === PHASE.INTRO, 'the intro');
    b.deaf = true;
    await b.until((x) => x.closed, 'the silent rider to be let go', 5000);
    await a.until((x) => x.last('lobby').players.find((q) => q.id === b.id)?.on === false, 'the others to see the saddle empty');
    await sleep(2500);
    assert.equal(a.closed, null, 'a rider who answers is never let go, however little they say otherwise');
    const back = await enter(s, { name: 'B', room: a.room, token: b.token }); mine.push(back);
    assert.equal(back.last('welcome')?.rejoin, true, 'and the one who went quiet rides back into the same saddle');
  } finally { for (const p of mine) p.close(); await halt(s); }
});

test('with the valley full, a lobby nobody is in, or one that has waited too long, gives way to a new posse; a session never does', async () => {
  const s = await boot({ CG_TRUST_PROXY: '1', CG_MAX_ROOMS: '2', CG_LOBBY_MAX_MINUTES: '0.05', CG_LOBBY_IDLE_SECONDS: '600' });
  const mine = [];
  try {
    const a = await enter(s, { name: 'A', create: true }, from('198.51.100.1')); mine.push(a);
    const b = await enter(s, { name: 'B', create: true }, from('198.51.100.2')); mine.push(b);
    b.lobby('start');
    await b.until((x) => x.phase === PHASE.INTRO, 'b\'s session to begin');
    const c = await enter(s, { name: 'C', create: true }, from('198.51.100.3')); mine.push(c);
    assert.equal(c.last('error')?.why, 'full', 'a lobby with somebody in it has its time');
    await sleep(3200); // past CG_LOBBY_MAX_MINUTES
    const c2 = await enter(s, { name: 'C', create: true }, from('198.51.100.3')); mine.push(c2);
    assert.ok(c2.room, 'then it gives way');
    await a.until((x) => x.closed, 'the waiting lobby to be told');
    assert.equal(a.last('error').why, 'closed');
    assert.match(a.last('error').error, /waited in the lobby a long while/);
    assert.equal(b.closed, null, 'the session rides on');
    c2.close();
    await sleep(200);
    const d = await enter(s, { name: 'D', create: true }, from('198.51.100.4')); mine.push(d);
    assert.ok(d.room, 'a lobby nobody is in gives way at once, though it would otherwise wait ten minutes for them');
    assert.equal(await roomsUp(s), 2);
  } finally { for (const p of mine) p.close(); await halt(s); }
});

test('asking again to start a posse, because the first answer was lost, gives back the same posse and saddle', async () => {
  const s = await boot({ CG_MAX_ROOMS: '3', CG_TRUST_PROXY: '1' }); // one posse an address
  const from2 = from('198.51.100.20');
  const mine = [];
  try {
    const word = 'ab'.repeat(16);
    const first = await enter(s, { name: 'A', create: true, nonce: word }); mine.push(first);
    // the page never got that answer: it asks again on a new line, with the same word
    const again = await enter(s, { name: 'A', create: true, nonce: word }); mine.push(again);
    assert.deepEqual([again.room, again.id, again.token, again.last('welcome').rejoin], [first.room, first.id, first.token, true]);
    await first.until((x) => x.closed, 'the line that lost its answer to be let go');
    assert.deepEqual(first.closed, { code: 4000, reason: 'replaced' });
    assert.equal(await roomsUp(s), 1, 'one posse, not a second beside an empty first');
    // and when the line that lost its answer closed before the ask came again (its lobby saddle
    // went with it), the ask still finds the posse it made
    const word2 = 'ef'.repeat(16);
    const lost = await enter(s, { name: 'B', create: true, nonce: word2 }, from2); mine.push(lost);
    lost.close();
    for (let i = 0; i < 50 && JSON.parse((await get(s, '/stats')).body).rooms.some((r) => r.humans); i++) await sleep(20);
    const retry = await enter(s, { name: 'B', create: true, nonce: word2 }, from2); mine.push(retry);
    assert.equal(retry.room, lost.room, 'the same posse');
    assert.equal(await roomsUp(s), 2);
    const other = await enter(s, { name: 'A', create: true, nonce: 'cd'.repeat(16) }); mine.push(other);
    assert.equal(other.last('error')?.why, 'rooms', 'a new word is a new ask, and this address has its posse');
    const odd = await enter(s, { name: 'A', create: true, nonce: 'not a word' }); mine.push(odd);
    assert.equal(odd.last('error')?.why, 'rooms', 'and a word that is not one is no word at all');
  } finally { for (const p of mine) p.close(); await halt(s); }
});

test('a posse asked for the moment a server opens its port is started once the valley is laid out, and its line is answered while it waits', async () => {
  // The port opens before the valley is laid out (a host that wakes a server holds its visitor
  // until then). A line that has not said which posse it wants is let go after a second here: this
  // one has said, and must not be, however long the valley takes. With V8's compilers off it takes
  // several seconds, as it does on a small share of a slow processor. The ask is answered however
  // much the line has said since (it is not charged to the line's budget twice), and a line the
  // answer leaves without a posse has the usual second to find one, like any other.
  const s = await boot({ CG_HELLO_SECONDS: '1', CG_MAX_ROOMS: '1' }, ['--no-opt', '--no-maglev', '--no-sparkplug']);
  // uncompressed, as a browser behind some proxies is: a compressed line's messages are unpacked one
  // at a time, which spreads a flood out, and this one must be counted as fast as it is sent
  const p = new Peer(s.ws, { perMessageDeflate: false }), q = new Peer(s.ws);
  let c = 0, pinging = null;
  try {
    await p.ready(); await q.ready();
    p.send({ t: 'hello', v: PROTOCOL, name: 'Early', create: true });
    p.send({ t: 'ping', c: 0 });
    await p.until((x) => x.last('pong'), 'a pong while it waits', 10000);
    // the second ask is sent once the first is held, so that it is answered after it
    q.send({ t: 'hello', v: PROTOCOL, name: 'Second', create: true });
    // as the page does, but far faster: past the line's budget, which then drops what it says
    pinging = setInterval(() => { for (let i = 0; i < 20; i++) p.send({ t: 'ping', c: ++c }); }, 10);
    await p.until((x) => x.last('welcome') || x.last('error') || x.closed, 'a welcome', 30000);
    assert.ok(p.last('welcome'), `welcomed, not ${JSON.stringify(p.closed || p.last('error'))}`);
    const waiting = p.msgs.slice(0, p.msgs.findIndex((m) => m.t === 'welcome'));
    assert.ok(waiting.some((m) => m.t === 'pong'), 'its pings were answered while it waited');
    assert.match(s.out, /laid out[\s\S]*\[room [A-Z]{4}\] created/, 'the valley first, then the posse');
    // one posse a visitor on a server this small: the second ask is refused, and the line let go a second later
    await q.until((x) => x.closed, 'the refused line let go', 5000);
    assert.ok(['rooms', 'full'].includes(q.last('error')?.why), `refused, not ${JSON.stringify(q.msgs)}`);
    assert.equal(q.closed.reason, 'quiet');
  } finally { clearInterval(pinging); p.close(); q.close(); await halt(s); }
});

test('IPv6: the /56 and the /48 around an address are counted as well, so stepping through /64s does not multiply what one place may do', async () => {
  const s = await boot({ CG_TRUST_PROXY: '1', CG_DEBUG: '0' }); // two posses an address: four a /56, eight a /48
  const mine = [];
  const v6 = (block) => from(`2001:db8:77:${block.toString(16)}::1`); // blocks 0-ff are one /56, 100-1ff the next
  const start = async (block) => { const p = await enter(s, { name: 'P', create: true }, v6(block)); mine.push(p); return p.room ? 'room' : p.last('error').why; };
  try {
    assert.deepEqual([await start(1), await start(1), await start(1)], ['room', 'room', 'rooms'], 'two from a /64');
    assert.deepEqual([await start(2), await start(2), await start(3)], ['room', 'room', 'rooms'], 'four from its /56, even from a /64 that has none');
    assert.deepEqual([await start(0x101), await start(0x102), await start(0x103), await start(0x104), await start(0x201)], ['room', 'room', 'room', 'room', 'rooms'], 'eight from its /48');
    const other = await enter(s, { name: 'Q', create: true }, from('2001:db8:78::1')); mine.push(other);
    assert.ok(other.room, 'the next /48 is somebody else');
    // wrong codes: twenty a /64, forty a /56 - the fifth /64 in a /56 that has tried forty finds the door shut
    const codes = [];
    for (const a of 'ABCDEFGH') for (const b of 'JKLMNP') codes.push(`QQ${a}${b}`);
    const wrong = codes.filter((c) => !mine.some((p) => p.room === c)).slice(0, 40);
    for (let i = 0; i < wrong.length; i++) {
      const g = new Peer(s.ws, v6(0x10 + Math.floor(i / 10))); mine.push(g); await g.ready();
      g.send({ t: 'hello', v: PROTOCOL, name: 'G', room: wrong[i] });
      await g.until((x) => x.last('error'), 'a refusal');
      assert.equal(g.last('error').why, 'nosuch');
      g.close();
    }
    const fresh = await enter(s, { name: 'G', room: other.room }, v6(0x20)); mine.push(fresh);
    assert.equal(fresh.last('error')?.why, 'guessing', 'four /64s used up their /56\'s forty: the right code from a fifth tells it nothing');
    const elsewhere = await enter(s, { name: 'G', room: other.room }, v6(0x120)); mine.push(elsewhere);
    assert.ok(elsewhere.id, 'while the next /56 in the same /48 still has its own allowance');
  } finally { for (const p of mine) p.close(); await halt(s); }
});

test('a setting that makes no sense is reported and replaced by its default, not obeyed', async () => {
  const s = await boot({ CG_HELLO_SECONDS: '0', CG_LOBBY_IDLE_SECONDS: '60s', CG_SILENT_SECONDS: '-5', CG_MAX_ROOMS: 'many' });
  const mine = [];
  try {
    assert.match(s.err, /CG_HELLO_SECONDS="0" makes no sense \(wanted: a number of at least 1\); using 10/);
    assert.match(s.err, /CG_LOBBY_IDLE_SECONDS="60s"/);
    assert.match(s.err, /CG_SILENT_SECONDS="-5"/);
    assert.match(s.err, /CG_MAX_ROOMS="many"/);
    const a = await enter(s, { name: 'A', create: true }); mine.push(a);
    assert.ok(a.room, 'a posse can be started');
    const idle = new Peer(s.ws); mine.push(idle); await idle.ready();
    await sleep(1500);
    assert.equal(idle.closed, null, 'and a new line has its ten seconds to say hello, not none');
  } finally { for (const p of mine) p.close(); await halt(s); }
});

test('/forwarding shows what the proxies wrote only when asked to', async () => {
  const off = await get(srv, '/forwarding');
  assert.ok(!/x-forwarded-for|"peer"/.test(off.body), 'off unless switched on');
  const s = await boot({ CG_TRUST_PROXY: '1', CG_SHOW_FORWARDING: '1', CG_DEBUG: '0' });
  try {
    const r = await get(s, '/forwarding', { headers: { 'x-forwarded-for': '6.6.6.6, 2001:db8:1:2::77', 'cf-connecting-ip': '5.5.5.5' } });
    assert.equal(r.headers.get('cache-control'), 'no-store');
    const f = JSON.parse(r.body);
    assert.equal(f.address, '2001:db8:1:2::77');
    assert.equal(f.key, '2001:db8:1:2::/64');
    assert.deepEqual(f.trust, { hops: 1, header: '' });
    assert.equal(f.headers['cf-connecting-ip'], '5.5.5.5');
    assert.ok(f.names.includes('x-forwarded-for'));
    // a line opened the way the game opens its own is answered the same way, and let go
    const w = new Peer(`${s.ws}?forwarding=1`, { headers: { 'x-forwarded-for': '6.6.6.6, 198.51.100.4' } }); track(w);
    await w.ready();
    await w.until((x) => x.closed, 'the answer, and the line let go');
    const fw = w.last('forwarding');
    assert.equal(fw.address, '198.51.100.4');
    assert.equal(fw.headers['x-forwarded-for'], '6.6.6.6, 198.51.100.4');
    assert.equal(w.closed.code, 1000);
    assert.equal(JSON.parse((await get(s, '/stats')).body).lines, 0, 'it held no place');
  } finally { await halt(s); }
  // switched off, the same line is a line like any other
  const plain = new Peer(`${srv.ws}?forwarding=1`); track(plain);
  await plain.ready();
  plain.send({ t: 'hello', v: PROTOCOL, name: 'Q', create: true });
  await plain.until((x) => x.last('welcome'), 'a welcome');
  assert.equal(plain.of('forwarding').length, 0);
  plain.close();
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
