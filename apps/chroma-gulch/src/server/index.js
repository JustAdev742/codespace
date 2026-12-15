// Chroma Gulch server: serves the built client and hosts game rooms over WebSocket.
//   PORT (default 8080)   HOST (default 0.0.0.0)   CG_DEBUG=1 enables debug actions
//   CG_MAX_ROOMS (40)   CG_MAX_SOCKETS (16 a room, at least 64)   CG_MAX_PER_ADDRESS (24 sockets)
//   CG_ROOMS_PER_ADDRESS (2)   CG_LOBBY_IDLE_SECONDS (60; a session nobody is in waits five minutes)
//   CG_HELLO_SECONDS (15) for a new line to say which posse it wants before it is let go
//   CG_TRUST_PROXY=n behind n proxies that each add the address they were reached from to x-forwarded-for
//   CG_ADDRESS_HEADER=name a header the edge itself sets to the visitor's address (cf-connecting-ip),
//     used when present; CG_SHOW_FORWARDING=1 serves /forwarding, what the proxies sent, to choose these
//   CG_WS_DEFLATE=0 turns WebSocket compression off (less processor, six times the traffic)
import http from 'node:http';
import { readFile, readdir, stat } from 'node:fs/promises';
import { gzipSync, brotliCompress, constants as zlib } from 'node:zlib';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { WebSocketServer } from 'ws';
import { Room, makeRoomCode } from './room.js';
import { clientAddress, addressKey } from './address.js';
import { getWorld } from '../shared/world.js';
import { PROTOCOL, PHASE } from '../shared/constants.js';
import { plainMessage } from '../shared/protocol.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../dist/client');
const PORT = Number(process.env.PORT || 8080);
const HOST = process.env.HOST || '0.0.0.0';
const DEBUG = process.env.CG_DEBUG === '1';
const MAX_ROOMS = Number(process.env.CG_MAX_ROOMS || 40);
const MAX_SOCKETS = Number(process.env.CG_MAX_SOCKETS || Math.max(64, MAX_ROOMS * 16)); // eight riders a room, and as many again coming and going
const MAX_PER_ADDRESS = Number(process.env.CG_MAX_PER_ADDRESS || 24); // sockets from one address: a household of eight, with room to reconnect
const ROOMS_PER_ADDRESS = Number(process.env.CG_ROOMS_PER_ADDRESS || 2); // posses one address may have open at once
const LOBBY_IDLE_MS = Number(process.env.CG_LOBBY_IDLE_SECONDS || 60) * 1000; // an empty lobby has nothing to come back to
const SESSION_IDLE_MS = 5 * 60 * 1000; // a session nobody is in waits this long for its riders
const HELLO_MS = Number(process.env.CG_HELLO_SECONDS || 15) * 1000;
// Behind a proxy every socket comes from the proxy, so the visitor's address is read from what the
// proxies wrote (see address.js): CG_TRUST_PROXY says how many of them there are.
const TRUST = { hops: Math.max(0, Math.floor(Number(process.env.CG_TRUST_PROXY) || 0)), header: (process.env.CG_ADDRESS_HEADER || '').trim().toLowerCase() };
const SHOW_FORWARDING = process.env.CG_SHOW_FORWARDING === '1';
const BAD_HELLOS = 6; // wrong codes one socket may try before it is hung up on
// and one address in a while: a code is four letters, and the only key to a posse
const WRONG_CODES = 20, WRONG_CODE_MS = 10 * 60 * 1000;
const MIME = { '.txt': 'text/plain; charset=utf-8', '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.json': 'application/json', '.woff2': 'font/woff2', '.woff': 'font/woff', '.png': 'image/png', '.svg': 'image/svg+xml', '.ico': 'image/x-icon', '.map': 'application/json' };
const TEXT = new Set(['.html', '.js', '.css', '.json', '.svg', '.txt']);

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
    const out = [...rooms.values()].map((r) => ({ ...(DEBUG ? { room: r.code } : {}), phase: r.game.phase, day: r.game.day, players: r.game.players.size, humans: r.humans.length, avgStepMs: r.stats.ticks ? +(r.stats.stepMs / r.stats.ticks).toFixed(4) : 0, maxStepMs: +r.stats.maxStepMs.toFixed(3), avgSnapBytes: r.stats.msgs ? Math.round(r.stats.bytes / r.stats.msgs) : 0, faults: r.stats.faults }));
    const cpu = process.cpuUsage();
    res.writeHead(200, { 'content-type': 'application/json' }); res.end(JSON.stringify({ rooms: out, sockets: wss.clients.size, faults, mem: process.memoryUsage().rss, cpuMs: Math.round((cpu.user + cpu.system) / 1000), upS: Math.round(process.uptime()) }));
    return;
  }
  if (url === '/forwarding' && SHOW_FORWARDING) {
    // what the proxies in front wrote about this request, to choose CG_TRUST_PROXY and CG_ADDRESS_HEADER by
    const address = clientAddress(req, TRUST);
    const said = Object.fromEntries(Object.entries(req.headers).filter(([k]) => /forward|real-ip|client-ip|connecting-ip|true-client|^cf-|^x-render|^via$/.test(k)));
    res.writeHead(200, { 'content-type': 'application/json', 'cache-control': 'no-store' });
    res.end(JSON.stringify({ peer: req.socket.remoteAddress, headers: said, names: Object.keys(req.headers), trust: TRUST, address, key: addressKey(address) }, null, 1));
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

const server = http.createServer((req, res) => { serveStatic(req, res).catch(() => { try { res.writeHead(500); res.end(); } catch { /* the response had already gone */ } }); });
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

const perAddress = new Map(); // address key -> open sockets
const wrongCodes = new Map(); // address key -> { codes, since }: the different codes asked for that led nowhere
let live = 0; // sockets let in and not yet closed: what the ceiling counts
let faults = 0; // messages whose handling threw: each one is a bug to find, none of them stops the server
function fault(where, err) { if (++faults <= 20) console.error(`[server] ${where} failed:`, err); }
/** Past its budget an address is refused every code, right or wrong, so guessing tells it nothing. */
function guessing(key) { const w = wrongCodes.get(key); return !!w && Date.now() - w.since < WRONG_CODE_MS && w.codes.size >= WRONG_CODES; }
/** A guesser has to try different codes; somebody retrying one they were given counts it once. */
function missed(key, code) {
  const t = Date.now();
  let w = wrongCodes.get(key);
  if (!w || t - w.since >= WRONG_CODE_MS) wrongCodes.set(key, (w = { codes: new Set(), since: t }));
  if (w.codes.size < WRONG_CODES) w.codes.add(code);
}
function roomsOf(key) { let n = 0; for (const r of rooms.values()) if (r.owner === key) n++; return n; }

wss.on('connection', (ws, req) => {
  ws.on('error', () => {});
  const key = addressKey(clientAddress(req, TRUST));
  // A line the server will not take is told why and let go, and counts for nothing: neither the
  // ceiling nor its address's share hold a place for it while it closes. It is cut off soon after,
  // as the far end need never answer the close.
  const crowded = (perAddress.get(key) || 0) >= MAX_PER_ADDRESS;
  if (crowded || live >= MAX_SOCKETS) {
    try {
      ws.send(JSON.stringify({ t: 'error', error: crowded ? 'Too many riders from one place. Close a tab or two and try again.' : 'The valley is full right now. Try again shortly.' }));
      ws.close(4000, crowded ? 'crowded' : 'full');
    } catch { /* gone already */ }
    setTimeout(() => ws.terminate(), 2000).unref();
    return;
  }
  live++;
  perAddress.set(key, (perAddress.get(key) || 0) + 1);
  let room = null, badHellos = 0;
  let budget = 240, lastRefill = Date.now(); // simple token bucket against message floods
  const client = {
    send(obj) {
      if (ws.readyState !== 1) return 0;
      const s = JSON.stringify(obj);
      ws.send(s);
      return s.length;
    },
    close(reason) { try { ws.close(4000, reason); } catch { /* already closed */ } },
  };
  const refuse = (error) => { client.send({ t: 'error', error }); if (++badHellos >= BAD_HELLOS) client.close('refused'); };
  // the game says which posse it wants the moment its line opens: a line that has not found one
  // by now is not a rider, and would only hold a place that a rider could have
  const quiet = setTimeout(() => { if (!room) client.close('quiet'); }, HELLO_MS);
  ws.on('message', (data) => {
    const t = Date.now();
    budget = Math.min(240, budget + ((t - lastRefill) / 1000) * 160); lastRefill = t;
    if (--budget < 0) return;
    let m;
    try { m = JSON.parse(data.toString()); } catch { return; }
    if (!plainMessage(m)) return;
    try {
      if (m.t !== 'hello') { if (room) room.onMessage(client, m); return; }
      if (room) return;
      if (m.v !== PROTOCOL) { refuse('Your game is out of date. Refresh the page.'); return; }
      // starting a posse never names one: it would be a way to find out whether a code is in use
      let code = m.create ? '' : (typeof m.room === 'string' ? m.room : '').toUpperCase().replace(/[^A-Z]/g, '').slice(0, 4);
      if (code && guessing(key)) { refuse('Too many wrong codes from one place. Wait a few minutes and try again.'); return; }
      let r = code ? rooms.get(code) : null;
      if (code && !r) {
        missed(key, code);
        // a seat token for a room that is not here is a rider coming back, not a mistyped code:
        // the room went with a restart, or closed after everybody had been away for a while
        refuse(typeof m.token === 'string' && m.token ? `The posse ${code} is gone: the server was restarted, or everyone was away long enough for it to close. Start a new one.` : `No posse called ${code}. Check the code, or start a new one.`);
        return;
      }
      if (!r) {
        if (rooms.size >= MAX_ROOMS) { refuse('The valley is full right now. Try again shortly.'); return; }
        if (roomsOf(key) >= ROOMS_PER_ADDRESS) { refuse('Too many posses started from one place. Join one of them with its code, or try again in a minute.'); return; }
        code = makeRoomCode(rooms);
        r = new Room(code, { debug: DEBUG });
        r.owner = key;
        rooms.set(code, r);
        r.start();
        console.log(`[room ${code}] created (${rooms.size} rooms)`);
      }
      const res = r.join(client, { name: m.name, token: m.token });
      if (!res.ok) { refuse(res.error); return; }
      room = r;
    } catch (err) { fault(`a '${m.t}' message`, err); }
  });
  ws.on('close', () => {
    clearTimeout(quiet);
    live--;
    const left = (perAddress.get(key) || 1) - 1;
    if (left > 0) perAddress.set(key, left); else perAddress.delete(key);
    try { if (room) room.leave(client); } catch (err) { fault('leaving a room', err); }
  });
});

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
  const note = JSON.stringify({ t: 'error', error: RESTART });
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

getWorld(); // build the valley once, before the first room needs it
warm().catch(() => {}); // and have the client compressed before the first visitor asks for it
server.listen(PORT, HOST, () => console.log(`Chroma Gulch listening on http://${HOST === '0.0.0.0' ? 'localhost' : HOST}:${PORT}${DEBUG ? ' (debug)' : ''}`));
