// Chroma Gulch server: serves the built client and hosts game rooms over WebSocket.
//   PORT (default 8080)   HOST (default 0.0.0.0)   CG_DEBUG=1 enables debug actions
import http from 'node:http';
import { readFile, stat } from 'node:fs/promises';
import { gzipSync } from 'node:zlib';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { WebSocketServer } from 'ws';
import { Room, makeRoomCode } from './room.js';
import { getWorld } from '../shared/world.js';
import { PROTOCOL } from '../shared/constants.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../dist/client');
const PORT = Number(process.env.PORT || 8080);
const HOST = process.env.HOST || '0.0.0.0';
const DEBUG = process.env.CG_DEBUG === '1';
const MAX_ROOMS = Number(process.env.CG_MAX_ROOMS || 40);
const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.json': 'application/json', '.woff2': 'font/woff2', '.png': 'image/png', '.svg': 'image/svg+xml', '.ico': 'image/x-icon', '.map': 'application/json' };

const rooms = new Map();
const cache = new Map();

async function serveStatic(req, res) {
  let url = decodeURIComponent((req.url || '/').split('?')[0]);
  if (url === '/healthz') { res.writeHead(200, { 'content-type': 'text/plain' }); res.end('ok'); return; }
  if (url === '/stats') {
    const out = [...rooms.values()].map((r) => ({ room: r.code, phase: r.game.phase, day: r.game.day, players: r.game.players.size, humans: r.humans.length, avgStepMs: r.stats.ticks ? +(r.stats.stepMs / r.stats.ticks).toFixed(4) : 0, maxStepMs: +r.stats.maxStepMs.toFixed(3), avgSnapBytes: r.stats.msgs ? Math.round(r.stats.bytes / r.stats.msgs) : 0 }));
    res.writeHead(200, { 'content-type': 'application/json' }); res.end(JSON.stringify({ rooms: out, mem: process.memoryUsage().rss }));
    return;
  }
  if (url.endsWith('/')) url += 'index.html';
  let file = path.join(ROOT, path.normalize(url));
  if (!file.startsWith(ROOT)) { res.writeHead(403); res.end(); return; }
  try {
    const st = await stat(file).catch(() => null);
    if (!st || !st.isFile()) file = path.join(ROOT, 'index.html'); // room links like /ABCD load the app
    const key = file;
    let entry = cache.get(key);
    const mtime = (await stat(file)).mtimeMs;
    if (!entry || entry.mtime !== mtime) {
      const raw = await readFile(file);
      const ext = path.extname(file);
      const zip = ['.html', '.js', '.css', '.json', '.svg'].includes(ext) ? gzipSync(raw) : null;
      entry = { raw, zip, mtime, type: MIME[ext] || 'application/octet-stream' };
      cache.set(key, entry);
    }
    const gz = entry.zip && /\bgzip\b/.test(req.headers['accept-encoding'] || '');
    res.writeHead(200, { 'content-type': entry.type, 'cache-control': file.endsWith('index.html') ? 'no-cache' : 'public, max-age=3600', ...(gz ? { 'content-encoding': 'gzip' } : {}) });
    res.end(gz ? entry.zip : entry.raw);
  } catch {
    res.writeHead(404, { 'content-type': 'text/plain' }); res.end('Not found. Run `npm run build` first.');
  }
}

const server = http.createServer((req, res) => { serveStatic(req, res); });
const wss = new WebSocketServer({ server, path: '/ws', maxPayload: 4096 });

wss.on('connection', (ws) => {
  let room = null;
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
  ws.on('message', (data) => {
    const t = Date.now();
    budget = Math.min(240, budget + ((t - lastRefill) / 1000) * 160); lastRefill = t;
    if (--budget < 0) return;
    let m;
    try { m = JSON.parse(data.toString()); } catch { return; }
    if (!m || typeof m !== 'object') return;
    if (m.t === 'hello') {
      if (room) return;
      if (m.v !== PROTOCOL) { client.send({ t: 'error', error: 'Your game is out of date. Refresh the page.' }); return; }
      let code = String(m.room || '').toUpperCase().replace(/[^A-Z]/g, '').slice(0, 4);
      let r = code ? rooms.get(code) : null;
      if (code && !r && !m.create) { client.send({ t: 'error', error: `No posse called ${code}. Check the code, or start a new one.` }); return; }
      if (!r) {
        if (rooms.size >= MAX_ROOMS) { client.send({ t: 'error', error: 'The valley is full right now. Try again shortly.' }); return; }
        code = makeRoomCode(rooms);
        r = new Room(code, { debug: DEBUG });
        rooms.set(code, r);
        r.start();
        console.log(`[room ${code}] created (${rooms.size} rooms)`);
      }
      const res = r.join(client, { name: m.name, token: m.token });
      if (!res.ok) { client.send({ t: 'error', error: res.error }); return; }
      room = r;
      return;
    }
    if (room) room.onMessage(client, m);
  });
  ws.on('close', () => { if (room) room.leave(client); });
  ws.on('error', () => {});
});

// retire rooms nobody has been in for a while
setInterval(() => {
  const t = performance.now();
  for (const [code, r] of rooms) {
    if (r.emptySince && t - r.emptySince > 5 * 60 * 1000) { r.stop(); rooms.delete(code); console.log(`[room ${code}] closed (idle)`); }
  }
}, 30000).unref();

getWorld(); // build the valley once, before the first room needs it
server.listen(PORT, HOST, () => console.log(`Chroma Gulch listening on http://${HOST === '0.0.0.0' ? 'localhost' : HOST}:${PORT}${DEBUG ? ' (debug)' : ''}`));
