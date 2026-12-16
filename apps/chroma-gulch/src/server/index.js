// Chroma Gulch server: serves the built client and hosts game rooms over WebSocket.
//   PORT (default 8080)   HOST (default 0.0.0.0)   CG_DEBUG=1 enables debug actions
//   CG_MAX_ROOMS (40)   CG_ROOMS_PER_ADDRESS (posses one address may have open: 1 below 8 rooms, else 2)
//   CG_MAX_PER_ADDRESS (24 lines)   CG_PENDING_PER_ADDRESS (8 of them not yet in a posse)
//   CG_MAX_PENDING (256 lines not yet in a posse, from everywhere)   CG_MAX_SOCKETS (every line; a backstop)
//     An IPv6 address counts by its /64, and the /56 and /48 around it may hold two and four times as much.
//   CG_HELLO_SECONDS (10) for a new line to say which posse it wants before it is let go
//   CG_SILENT_SECONDS (30) a line in a posse may say nothing, unasked and asked, before it is let go
//   CG_LOBBY_IDLE_SECONDS (60) an empty lobby is kept; a session nobody is in waits five minutes
//   CG_LOBBY_MAX_MINUTES (30) after which a lobby that has not ridden out gives way when the valley is full
//   CG_TRUST_PROXY=n behind n proxies that each add the address they were reached from to x-forwarded-for
//   CG_ADDRESS_HEADER=name a header the edge itself sets to the visitor's address (cf-connecting-ip),
//     used when present; CG_SHOW_FORWARDING=1 serves /forwarding, what the proxies sent, to choose these
//     (and answers a game line opened as /ws?forwarding with the same, as the game's own lines may differ)
//   CG_WS_DEFLATE=0 turns WebSocket compression off (less processor, six times the traffic)
import http from 'node:http';
import { monitorEventLoopDelay } from 'node:perf_hooks';
import { readFile, readdir, stat } from 'node:fs/promises';
import { gzipSync, brotliCompress, constants as zlib } from 'node:zlib';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { WebSocketServer } from 'ws';
import { Room, makeRoomCode } from './room.js';
import { clientAddress, addressKey, addressKeys } from './address.js';
import { buildWorldSoon, worldReady } from '../shared/world.js';
import { PROTOCOL, PHASE } from '../shared/constants.js';
import { plainMessage } from '../shared/protocol.js';

// How late the event loop runs, in one-minute windows: [99th percentile, worst] in ms, newest last.
// A small host that rations its processor shows here first, as the whole server held up at once.
const lag = monitorEventLoopDelay({ resolution: 10 });
lag.enable();
const lagNow = () => [lag.percentile(99), lag.max].map((ns) => Math.max(0, +(ns / 1e6 - 10).toFixed(1))); // its samples include their own 10 ms
const lagLog = [];
setInterval(() => { lagLog.push(lagNow()); if (lagLog.length > 10) lagLog.shift(); lag.reset(); }, 60000).unref();
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../dist/client');
/**
 * A number from the environment. Missing, it is `def`; and so it is when it makes no sense (a
 * word, a zero where a time goes), with a line in the log, rather than a server that closes
 * every line at once or sweeps its rooms every millisecond.
 */
function setting(name, def, min = 0, max = Infinity) {
  const raw = process.env[name];
  if (raw === undefined || raw.trim() === '') return def;
  const v = Number(raw);
  if (Number.isFinite(v) && v >= min && v <= max) return v;
  console.warn(`[server] ${name}=${JSON.stringify(raw)} makes no sense (wanted: a number ${max === Infinity ? `of at least ${min}` : `from ${min} to ${max}`}); using ${def}`);
  return def;
}
const count = (name, def, min = 1, max = Infinity) => Math.floor(setting(name, def, min, max));
const PORT = count('PORT', 8080, 0, 65535);
const HOST = process.env.HOST || '0.0.0.0';
const DEBUG = process.env.CG_DEBUG === '1';
const MAX_ROOMS = count('CG_MAX_ROOMS', 40);
const ROOMS_PER_ADDRESS = count('CG_ROOMS_PER_ADDRESS', MAX_ROOMS < 8 ? 1 : 2); // posses one address may have open at once
const MAX_PER_ADDRESS = count('CG_MAX_PER_ADDRESS', 24); // lines from one address: a household of eight, with room to reconnect
// The game says which posse it wants the moment its line opens, so a rider's line is pending for
// a split second. Anything that stays pending is not a rider, and the allowance keeps a few
// addresses from filling the server with lines that say nothing.
const PENDING_PER_ADDRESS = count('CG_PENDING_PER_ADDRESS', Math.min(8, MAX_PER_ADDRESS)); // a household all coming back at once
const MAX_PENDING = count('CG_MAX_PENDING', 256);
const MAX_SOCKETS = count('CG_MAX_SOCKETS', MAX_PENDING + MAX_ROOMS * 8); // the pending ones and every saddle: reached only if set lower
const HELLO_MS = setting('CG_HELLO_SECONDS', 10, 1) * 1000;
const SILENT_MS = setting('CG_SILENT_SECONDS', 30, 2) * 1000;
const LOBBY_IDLE_MS = setting('CG_LOBBY_IDLE_SECONDS', 60, 1) * 1000; // an empty lobby has nothing to come back to
const LOBBY_MAX_MS = setting('CG_LOBBY_MAX_MINUTES', 30, 0.02) * 60 * 1000;
const SESSION_IDLE_MS = 5 * 60 * 1000; // a session nobody is in waits this long for its riders
// Behind a proxy every socket comes from the proxy, so the visitor's address is read from what the
// proxies wrote (see address.js): CG_TRUST_PROXY says how many of them there are.
const TRUST = { hops: count('CG_TRUST_PROXY', 0, 0, 16), header: (process.env.CG_ADDRESS_HEADER || '').trim().toLowerCase() };
const SHOW_FORWARDING = process.env.CG_SHOW_FORWARDING === '1';
const BAD_HELLOS = 6; // wrong codes one socket may try before it is hung up on
// and one address in a while (its /56 and /48 twice and four times that): a code is four letters,
// and the only key to a posse
const WRONG_CODES = 20, WRONG_CODE_MS = 10 * 60 * 1000;
const MIME = { '.txt': 'text/plain; charset=utf-8', '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.json': 'application/json', '.woff2': 'font/woff2', '.woff': 'font/woff', '.png': 'image/png', '.svg': 'image/svg+xml', '.ico': 'image/x-icon', '.map': 'application/json', '.webmanifest': 'application/manifest+json' };
const TEXT = new Set(['.html', '.js', '.css', '.json', '.svg', '.txt', '.webmanifest']);

// esbuild names the script, the stylesheet and the fonts after their contents, so a name that
// has such a hash can be kept by the browser for good: a changed file is a new name
const HASHED = /-[0-9A-Z]{8}\.(?:js|css|woff2?)$/;
// the page runs its own script, styles and fonts and talks to its own server; nothing typed into a
// name or the chat can be made to run as script
const CSP = "default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data: blob:; font-src 'self'; connect-src 'self' ws: wss:; object-src 'none'; base-uri 'none'; form-action 'none'";

const rooms = new Map();
const cache = new Map();

/** A compressed copy the build left beside a file (app.js.br), if it was made from this version of it. */
async function beside(file, mtime) {
  const st = await stat(file).catch(() => null);
  return st && st.isFile() && st.mtimeMs >= mtime ? readFile(file) : null;
}
/** A file of the built client, read once and kept with its compressed forms until it changes on disk. */
async function load(file) {
  const mtime = (await stat(file)).mtimeMs;
  let entry = cache.get(file);
  if (entry && entry.mtime === mtime) return entry;
  const raw = await readFile(file);
  const ext = path.extname(file);
  const text = TEXT.has(ext);
  // a production build compresses its text at the best settings (tools/build.mjs), which spares
  // a small host seconds of processor at every start; a file without them is compressed here
  const [br, zip] = text ? await Promise.all([beside(file + '.br', mtime), beside(file + '.gz', mtime)]) : [null, null];
  entry = { raw, zip: text ? zip || gzipSync(raw) : null, br, mtime, type: MIME[ext] || 'application/octet-stream' };
  cache.set(file, entry);
  // brotli at its best setting takes a second or two for the script, so it is done off to the side: gzip serves until it is ready
  if (text && !br) brotliCompress(raw, { params: { [zlib.BROTLI_PARAM_QUALITY]: 11, [zlib.BROTLI_PARAM_SIZE_HINT]: raw.length } }, (err, out) => { if (!err && cache.get(file) === entry) entry.br = out; });
  return entry;
}
const COMPRESSED = /\.(?:br|gz)$/i;
/** Read the whole client before the first visitor asks for it. */
async function warm(dir = ROOT) {
  for (const d of await readdir(dir, { withFileTypes: true }).catch(() => [])) {
    const file = path.join(dir, d.name);
    if (d.isDirectory()) await warm(file); else if (!COMPRESSED.test(d.name)) await load(file).catch(() => {});
  }
}

async function serveStatic(req, res) {
  let url;
  try { url = decodeURIComponent((req.url || '/').split('?')[0]); } catch { res.writeHead(400, { 'content-type': 'text/plain' }); res.end('Bad request'); return; }
  if (req.method !== 'GET' && req.method !== 'HEAD') { res.writeHead(405, { allow: 'GET, HEAD' }); res.end(); return; }
  if (url === '/healthz') { res.writeHead(200, { 'content-type': 'text/plain' }); res.end('ok'); return; }
  if (url === '/stats') {
    // A room's code is the only key to it, so a server on the open internet says how its rooms
    // are doing and not which they are; with CG_DEBUG on (a server of one's own) it names them.
    const out = [...rooms.values()].map((r) => ({ ...(DEBUG ? { room: r.code } : {}), phase: r.game.phase, day: r.game.day, players: r.game.players.size, humans: r.humans.length, avgStepMs: r.stats.ticks ? +(r.stats.stepMs / r.stats.ticks).toFixed(4) : 0, maxStepMs: +r.stats.maxStepMs.toFixed(3), maxStepIn: r.stats.maxStepIn, slowSteps: r.stats.slow, avgSnapBytes: r.stats.msgs ? Math.round(r.stats.bytes / r.stats.msgs) : 0, faults: r.stats.faults }));
    const cpu = process.cpuUsage();
    res.writeHead(200, { 'content-type': 'application/json' }); res.end(JSON.stringify({ rooms: out, sockets: wss.clients.size, lines: lines.size, pending, deflate: [...wss.clients].filter((c) => String(c.extensions).includes('permessage-deflate')).length, lagMs: { now: lagNow(), minutes: lagLog }, faults, mem: process.memoryUsage().rss, cpuMs: Math.round((cpu.user + cpu.system) / 1000), upS: Math.round(process.uptime()) }));
    return;
  }
  if (url === '/forwarding' && SHOW_FORWARDING) {
    res.writeHead(200, { 'content-type': 'application/json', 'cache-control': 'no-store' });
    res.end(JSON.stringify(forwarding(req), null, 1));
    return;
  }
  // the compressed copies are sent in place of the files they were made from, never asked for by name
  if (COMPRESSED.test(url)) { res.writeHead(404, { 'content-type': 'text/plain', 'cache-control': 'no-store' }); res.end('Not found'); return; }
  if (url.endsWith('/')) url += 'index.html';
  let file = path.join(ROOT, path.normalize(url));
  if (url.includes('\0') || !file.startsWith(ROOT + path.sep)) { res.writeHead(403); res.end(); return; }
  try {
    const st = await stat(file).catch(() => null);
    if (!st || !st.isFile()) {
      // a room link like /ABCD loads the app; a file that is not there (last week's script, say) is simply not there
      if (path.extname(url)) { res.writeHead(404, { 'content-type': 'text/plain', 'cache-control': 'no-store' }); res.end('Not found'); return; }
      file = path.join(ROOT, 'index.html');
    }
    const entry = await load(file);
    const page = file.endsWith('index.html'), accepts = req.headers['accept-encoding'] || '';
    const enc = entry.br && /\bbr\b/.test(accepts) ? 'br' : entry.zip && /\bgzip\b/.test(accepts) ? 'gzip' : '';
    const body = enc === 'br' ? entry.br : enc === 'gzip' ? entry.zip : entry.raw;
    res.writeHead(200, {
      'content-type': entry.type, 'content-length': body.length, 'x-content-type-options': 'nosniff', 'referrer-policy': 'no-referrer',
      'cache-control': page ? 'no-cache' : HASHED.test(file) ? 'public, max-age=31536000, immutable' : 'public, max-age=3600',
      ...(page ? { 'content-security-policy': CSP } : {}),
      ...(entry.zip ? { vary: 'accept-encoding' } : {}), ...(enc ? { 'content-encoding': enc } : {}),
    });
    res.end(req.method === 'HEAD' ? undefined : body);
  } catch {
    res.writeHead(404, { 'content-type': 'text/plain' }); res.end('Not found. Run `npm run build` first.');
  }
}

/** What the proxies in front wrote about a request, and who the server takes the visitor to be: to choose CG_TRUST_PROXY and CG_ADDRESS_HEADER by. */
function forwarding(req) {
  const address = clientAddress(req, TRUST);
  const said = Object.fromEntries(Object.entries(req.headers).filter(([k]) => /forward|real-ip|client-ip|connecting-ip|true-client|^cf-|^x-render|^via$/.test(k)));
  return { peer: req.socket.remoteAddress, headers: said, names: Object.keys(req.headers), trust: TRUST, address, key: addressKey(address), keys: addressKeys(address) };
}

// The first request a server is handed, and when: a host that wakes a sleeping server for a
// visitor holds them until it passes the request on. Its own health check usually comes first,
// so the first request from anyone else is logged too, with when its answer was sent: what the
// host took and what the server took, told apart.
let firstAsked = false, firstVisit = false;
const since = () => (performance.now() / 1000).toFixed(1);
const server = http.createServer((req, res) => {
  const path = (req.url || '').split('?')[0].slice(0, 60);
  if (!firstAsked) { firstAsked = true; console.log(`[server] first request ${since()} s after start: ${req.method} ${path}`); }
  if (!firstVisit && path !== '/healthz') {
    firstVisit = true;
    const at = since();
    res.once('finish', () => console.log(`[server] first visitor's request ${at} s after start: ${req.method} ${path}, answered by ${since()} s`));
  }
  serveStatic(req, res).catch(() => { try { res.writeHead(500); res.end(); } catch { /* the response had already gone */ } });
});
// Snapshots are twenty a second and each one repeats most of the last, so a compressor that
// remembers the previous message (context takeover) takes a client's download from about
// 36 KB/s to about 6 (tools/netbench.mjs, eight players). It costs the server roughly as much
// processor again as the whole room did without it, and something over 100 KB of memory per
// socket with this 4 KB window; a host short of processor and not of bandwidth sets CG_WS_DEFLATE=0.
const DEFLATE = process.env.CG_WS_DEFLATE !== '0';
const wss = new WebSocketServer({
  server, path: '/ws', maxPayload: 4096,
  perMessageDeflate: DEFLATE ? {
    threshold: 256, // lobby chatter and pongs go out as they are
    zlibDeflateOptions: { level: 3, memLevel: 7 },
    serverMaxWindowBits: 12,
    concurrencyLimit: 16,
  } : false,
});

// Every line is counted under its address's keys (address.js): all of them against
// MAX_PER_ADDRESS, and those not yet in a posse against PENDING_PER_ADDRESS as well. A line the
// server lets go counts for nothing from that moment, not from when the far end finishes closing.
class Tally {
  constructor() { this.m = new Map(); }
  get(key) { return this.m.get(key) || 0; }
  add(keys, d) { for (const { key } of keys) { const n = this.get(key) + d; if (n > 0) this.m.set(key, n); else this.m.delete(key); } }
  /** Whether a key already holds its share: `limit` for an address, more for a block of them. */
  full(keys, limit) { return keys.some(({ key, scale }) => this.get(key) >= limit * scale); }
}
const lines = new Set(); // every line let in and not yet let go
const linesBy = new Tally(), pendingBy = new Tally();
let pending = 0;
const wrongCodes = new Map(); // address key -> { codes, since }: the different codes asked for that led nowhere
let faults = 0; // messages whose handling threw: each one is a bug to find, none of them stops the server
function fault(where, err) { if (++faults <= 20) console.error(`[server] ${where} failed:`, err); }
const TURNED_AWAY = {
  crowded: 'Too many riders from one place. Close a tab or two and try again.',
  busy: 'Too many riders are arriving at once. Try again in a moment.',
  full: 'The valley is full right now. Try again shortly.',
};
const SPARED = 'This posse waited in the lobby a long while without riding out, and the valley needed the room. Start a new one when everyone is ready.';

/** Past its budget an address is refused every code, right or wrong, so guessing tells it nothing. */
function guessing(keys) {
  const t = Date.now();
  return keys.some(({ key, scale }) => { const w = wrongCodes.get(key); return !!w && t - w.since < WRONG_CODE_MS && w.codes.size >= WRONG_CODES * scale; });
}
/** A guesser has to try different codes; somebody retrying one they were given counts it once. */
function missed(keys, code) {
  const t = Date.now();
  for (const { key, scale } of keys) {
    let w = wrongCodes.get(key);
    if (!w || t - w.since >= WRONG_CODE_MS) wrongCodes.set(key, (w = { codes: new Set(), since: t }));
    if (w.codes.size < WRONG_CODES * scale) w.codes.add(code);
  }
}
/** A lobby nobody is in keeps nobody's seat: it is nobody's posse any more, and the first to give way. */
const emptyLobby = (r) => r.game.phase === PHASE.LOBBY && !r.humans.length;
function tooManyRooms(keys) {
  return keys.some(({ key, scale }) => {
    let n = 0;
    for (const r of rooms.values()) if (r.owners.has(key) && !emptyLobby(r)) n++;
    return n >= ROOMS_PER_ADDRESS * scale;
  });
}
/**
 * With the valley full, a posse that is not riding gives way to a new one: an empty lobby (the
 * longest empty), or else one that has sat in the lobby for LOBBY_MAX_MS (the longest there).
 * A session is never closed for somebody else.
 */
function roomToSpare() {
  const t = performance.now();
  let pick = null, best = -Infinity;
  for (const r of rooms.values()) {
    if (r.game.phase !== PHASE.LOBBY) continue;
    const empty = !r.humans.length, waited = t - r.lobbySince;
    if (!empty && waited < LOBBY_MAX_MS) continue;
    const score = empty ? 1e15 + (t - r.emptySince) : waited;
    if (score > best) { best = score; pick = r; }
  }
  return pick;
}
function closeRoom(r, why, error) {
  for (const seat of r.humans) { seat.client.send({ t: 'error', why, error }); seat.client.close(why); }
  r.stop();
  rooms.delete(r.code);
  console.log(`[room ${r.code}] closed (${why})`);
}
/**
 * The posse a starter's one-off word made, and the saddle it gave them if it is still theirs (in
 * a lobby a saddle goes with the line that held it): the answer to the first ask was lost.
 */
function startedWith(nonce) {
  for (const r of rooms.values()) {
    if (r.nonce !== nonce) continue;
    for (const seat of r.seats.values()) if (seat.nonce === nonce) return { r, seat };
    return { r, seat: null };
  }
  return null;
}

wss.on('connection', (ws, req) => {
  ws.on('error', () => {});
  const keys = addressKeys(clientAddress(req, TRUST));
  // A line the server will not take is told why and let go, and counts for nothing: it is cut off
  // soon after, as the far end need never answer the close.
  const no = linesBy.full(keys, MAX_PER_ADDRESS) || pendingBy.full(keys, PENDING_PER_ADDRESS) ? 'crowded' : pending >= MAX_PENDING ? 'busy' : lines.size >= MAX_SOCKETS ? 'full' : '';
  if (no) {
    try { ws.send(JSON.stringify({ t: 'error', why: no, error: TURNED_AWAY[no] })); ws.close(4000, no); } catch { /* gone already */ }
    setTimeout(() => ws.terminate(), 2000).unref();
    return;
  }
  if (SHOW_FORWARDING && /[?&]forwarding(=|&|$)/.test(req.url || '')) {
    // the same as /forwarding, for a line opened the way the game opens its own
    try { ws.send(JSON.stringify({ t: 'forwarding', ...forwarding(req) })); ws.close(1000, 'forwarding'); } catch { /* gone already */ }
    setTimeout(() => ws.terminate(), 2000).unref();
    return;
  }
  const line = { state: 'pending', heard: Date.now(), room: null, send: null, hangUp: null };
  lines.add(line); linesBy.add(keys, 1); pending++; pendingBy.add(keys, 1);
  const release = () => {
    if (line.state === 'gone') return;
    if (line.state === 'pending') { pending--; pendingBy.add(keys, -1); }
    linesBy.add(keys, -1);
    lines.delete(line);
    line.state = 'gone';
  };
  /** The server lets the line go: what it held is free at once, and it is cut off if it does not answer the close. */
  line.hangUp = (code, reason) => {
    release();
    try { ws.close(code, reason); } catch { /* closed already */ }
    setTimeout(() => ws.terminate(), 2000).unref();
  };
  let badHellos = 0;
  let budget = 240, lastRefill = Date.now(); // simple token bucket against message floods
  const client = {
    send(obj) {
      if (ws.readyState !== 1) return 0;
      const s = JSON.stringify(obj);
      ws.send(s);
      return s.length;
    },
    close(reason) { line.hangUp(4000, reason); },
  };
  line.send = client.send;
  // `why` is a word the game acts on: a refusal that may pass keeps the rider's saddle, one that will not lets it go
  const refuse = (why, error) => { client.send({ t: 'error', why, error }); if (++badHellos >= BAD_HELLOS) client.close('refused'); };
  // the game says which posse it wants the moment its line opens: a line that has not found one
  // in this long is not a rider, and would only hold a place that a rider could have
  let quiet = 0;
  const giveTime = () => { clearTimeout(quiet); quiet = setTimeout(() => { if (line.state === 'pending') client.close('quiet'); }, HELLO_MS); };
  giveTime();
  /** What a line says, once it has passed the budget and been read. */
  const handle = (m) => {
    try {
      if (m.t !== 'hello') {
        if (line.room) line.room.onMessage(client, m);
        // a line waiting for its posse is answered too: the page lets a line go that answers nothing
        else if (m.t === 'ping') client.send({ t: 'pong', c: Number.isFinite(m.c) ? m.c : 0 });
        return;
      }
      if (line.room) return;
      if (m.v !== PROTOCOL) { refuse('outdated', 'Your game is out of date. Refresh the page.'); return; }
      const token = typeof m.token === 'string' ? m.token : '';
      // starting a posse never names one: it would be a way to find out whether a code is in use
      let code = m.create ? '' : (typeof m.room === 'string' ? m.room : '').toUpperCase().replace(/[^A-Z]/g, '').slice(0, 4);
      if (!code && !worldReady()) {
        // A posse asked for before the valley is laid out (this server has only just started) is
        // started when it is: the line has said what it wants, and is answered meanwhile. The ask
        // was paid for when it came, so it is not charged to the line's budget again. Answered
        // with a refusal (the valley full, say), the line has the usual time to find a posse.
        clearTimeout(quiet);
        if (!line.waiting) {
          line.waiting = true;
          buildWorldSoon().then(() => {
            line.waiting = false;
            if (stopping || line.state !== 'pending') return; // gone, or the server is closing: no posse now
            handle(m);
            if (line.state === 'pending') giveTime();
          });
        }
        return;
      }
      let r = code ? rooms.get(code) : null;
      // a rider with a saddle here is let back in, whatever else their address has been up to
      if (code && !r?.holds(token) && guessing(keys)) { refuse('guessing', 'Too many wrong codes from one place. Wait a few minutes and try again.'); return; }
      if (code && !r) {
        missed(keys, code);
        // a seat token for a room that is not here is a rider coming back, not a mistyped code:
        // the room went with a restart, or closed after everybody had been away for a while
        if (token) refuse('gone', `The posse ${code} is gone: the server was restarted, or everyone was away long enough for it to close. Start a new one.`);
        else refuse('nosuch', `No posse called ${code}. Check the code, or start a new one.`);
        return;
      }
      let seatToken = token, nonce = '';
      if (!r) {
        // A starter's one-off word comes with the ask. Asked again with the same word (the
        // answer to the first was lost on the way), the server gives back the posse and the
        // saddle it made then, not a second posse that would leave the first one standing empty.
        nonce = typeof m.nonce === 'string' && /^[0-9a-f]{32}$/.test(m.nonce) ? m.nonce : '';
        const again = nonce && startedWith(nonce);
        if (again) { r = again.r; seatToken = again.seat?.token || ''; }
        else {
          if (tooManyRooms(keys)) { refuse('rooms', 'Too many posses started from one place. Join one of them with its code, or try again in a minute.'); return; }
          if (rooms.size >= MAX_ROOMS) { const spare = roomToSpare(); if (spare) closeRoom(spare, 'closed', SPARED); }
          if (rooms.size >= MAX_ROOMS) { refuse('full', TURNED_AWAY.full); return; }
          code = makeRoomCode(rooms);
          r = new Room(code, { debug: DEBUG });
          r.owners = new Set(keys.map((k) => k.key));
          r.nonce = nonce;
          rooms.set(code, r);
          r.start();
          console.log(`[room ${code}] created (${rooms.size} rooms)`);
        }
      }
      const res = r.join(client, { name: m.name, token: seatToken });
      if (!res.ok) { refuse(res.why, res.error); return; }
      if (nonce) res.seat.nonce = nonce;
      line.room = r;
      line.state = 'joined';
      pending--; pendingBy.add(keys, -1);
    } catch (err) { fault(`a '${m.t}' message`, err); }
  };
  const onMessage = (data) => {
    // let go, or the server is closing and has said so: nothing it says counts now
    if (line.state === 'gone' || stopping) return;
    const t = Date.now();
    line.heard = t;
    budget = Math.min(240, budget + ((t - lastRefill) / 1000) * 160); lastRefill = t;
    if (--budget < 0) return;
    let m;
    try { m = JSON.parse(data.toString()); } catch { return; }
    if (!plainMessage(m) || m.t === 'hb') return; // 'hb': still here, the answer to the server asking
    handle(m);
  };
  ws.on('message', onMessage);
  ws.on('close', () => {
    clearTimeout(quiet);
    release();
    try { if (line.room) line.room.leave(client); } catch (err) { fault('leaving a room', err); }
  });
});

// A line in a posse that has gone quiet is asked whether it is still there, and one that does not
// answer is let go: its saddle goes to autopilot in a session, or back to the lobby, and frees its
// place. The game pings every two seconds while it can; a tab the browser has put in the
// background answers the asking from its message handler, which the browser still runs. A laptop
// that was shut, a network that went away, a line held open only to hold a place: none answer.
setInterval(() => {
  const t = Date.now();
  for (const line of lines) {
    if (line.state !== 'joined') continue;
    const quiet = t - line.heard;
    if (quiet > SILENT_MS) line.hangUp(4001, 'silent'); // not 4000: the game comes straight back when it can
    else if (quiet > SILENT_MS / 3) line.send({ t: 'hb' });
  }
}, Math.max(250, SILENT_MS / 6)).unref();

// Retire rooms nobody has been in for a while: a session waits for its riders to come back, and
// a lobby, which keeps nobody's seat when they leave, has nothing to wait for.
setInterval(() => {
  const t = performance.now();
  for (const [code, r] of rooms) {
    const idle = r.game.phase === PHASE.LOBBY ? LOBBY_IDLE_MS : SESSION_IDLE_MS;
    if (r.emptySince && t - r.emptySince > idle) { r.stop(); rooms.delete(code); console.log(`[room ${code}] closed (idle)`); }
  }
  const now = Date.now();
  for (const [key, w] of wrongCodes) if (now - w.since >= WRONG_CODE_MS) wrongCodes.delete(key);
}, Math.min(15000, Math.max(250, LOBBY_IDLE_MS / 2))).unref();

// A host stops the server with SIGTERM (a deploy, a restart, `docker stop`); Ctrl-C is SIGINT.
// Sessions live in this process and end with it, so everybody in one is told so in a sentence
// before the line drops: otherwise they watch "riding back…" until the next server says it has
// never heard of their posse. And as process 1 in a container, Node without a handler does not
// stop on SIGTERM at all - the host waits out its grace period and kills it.
const RESTART = 'The server is being restarted, and a session cannot outlast it. Give it a moment, then start a new posse.';
let stopping = false;
function shutdown(signal) {
  if (stopping) return;
  stopping = true;
  console.log(`[server] ${signal}: closing ${rooms.size} rooms and ${wss.clients.size} sockets`);
  const note = JSON.stringify({ t: 'error', why: 'restart', error: RESTART });
  for (const ws of wss.clients) {
    try { if (ws.readyState === 1) ws.send(note); ws.close(4000, 'restart'); } catch { /* it had gone already */ }
  }
  for (const r of rooms.values()) { try { r.stop(); } catch (err) { fault('stopping a room', err); } }
  wss.close();
  server.close(() => process.exit(0));
  server.closeIdleConnections();
  setTimeout(() => process.exit(0), 2000).unref(); // a socket that never answers the close does not keep the process
}
process.on('SIGTERM', () => shutdown('SIGTERM'));
process.on('SIGINT', () => shutdown('SIGINT'));

warm().catch(() => {}); // have the client's files in hand before the first visitor asks for them
// The port opens first. The valley, most of the start-up, is laid out after it a slice at a time,
// so that a host which wakes this server for a visitor, and holds them until the port is open,
// does not hold them for that too. A posse started sooner waits for the rest of it (getWorld).
server.listen(PORT, HOST, () => {
  console.log(`Chroma Gulch listening on http://${HOST === '0.0.0.0' ? 'localhost' : HOST}:${PORT}${DEBUG ? ' (debug)' : ''}`);
  buildWorldSoon().then(() => console.log(`[server] the valley is laid out, ${(performance.now() / 1000).toFixed(1)} s after start`));
});
