// A posse played on a server over real sockets, for as long as a session lasts, to see what its
// riders get. One rider who never touches a key opens the posse; walkers join it by code and send
// input sixty times a second, ambling in circles as a browser's rider might; bots fill the rest.
//
//   node tools/soak.mjs [host] [--minutes 45] [--walkers 0] [--out dist/soak] [--quiet] [--lobby]
//
// The host is chroma-gulch.onrender.com unless one is named (localhost:8080 for a server of your
// own, over plain HTTP). The first rider pings every 2 s, as the page does, for the round trip;
// every walker times the gap between one snapshot and the next. Every 15 s the tool reads the
// server's /stats: the phase, the cost of a step, how late the server's loop ran, memory.
// --quiet reads /stats only at the start and the end, so that nothing but the game's own lines
// reaches the server in between: whether a session alone keeps awake a host that sleeps when
// nobody calls. The summary says whether the server process at the end is the one from the start.
// --lobby stays in the lobby: no walkers, no bots, no ride.
// A line that drops is opened again with its saddle, as the page does, and counted.
// Written to the --out folder: timeline.ndjson (every 15 s) and summary.json.
// Behind a proxy, HTTPS_PROXY is used (CONNECT); one that re-signs TLS needs its CA in
// NODE_EXTRA_CA_CERTS.
import fs from 'node:fs';
import http from 'node:http';
import https from 'node:https';
import tls from 'node:tls';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import WebSocket from 'ws';
import { PROTOCOL } from '../src/shared/constants.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const args = process.argv.slice(2);
const opt = (name, d) => { const i = args.indexOf(name); return i >= 0 && i + 1 < args.length ? args[i + 1] : d; };
const HOST = args[0] && !args[0].startsWith('--') ? args[0] : 'chroma-gulch.onrender.com';
const LOCAL = /^(localhost|127\.)/.test(HOST);
const QUIET = args.includes('--quiet');
const LOBBY = args.includes('--lobby');
const MAX_MIN = +opt('--minutes', 45) || 45;
const WALKERS = LOBBY ? 0 : Math.max(0, Math.min(7, +opt('--walkers', 0) || 0));
const OUT = path.resolve(opt('--out', path.join(root, 'dist', 'soak'))) + path.sep;
fs.mkdirSync(OUT, { recursive: true });

const T0 = Date.now();
const sec = () => +((Date.now() - T0) / 1000).toFixed(1);
const line = (o) => fs.appendFileSync(OUT + 'timeline.ndjson', JSON.stringify({ s: sec(), ...o }) + '\n');
const say = (...a) => fs.writeSync(1, `[${sec()}s] ${a.join(' ')}\n`);
fs.writeFileSync(OUT + 'timeline.ndjson', '');

const proxyUrl = LOCAL ? '' : process.env.HTTPS_PROXY || process.env.https_proxy || '';
const proxy = proxyUrl ? new URL(proxyUrl) : null;
class Tunnel extends https.Agent {
  createConnection(o, cb) {
    if (!proxy) return super.createConnection(o, cb);
    const target = `${o.host}:${o.port || 443}`;
    const req = http.request({ host: proxy.hostname, port: proxy.port, method: 'CONNECT', path: target, headers: { host: target } });
    req.once('connect', (res, sock) => (res.statusCode === 200 ? cb(null, tls.connect({ socket: sock, servername: o.host })) : cb(new Error(`the proxy answered ${res.statusCode} for ${target}`))));
    req.once('error', cb);
    req.end();
    return undefined;
  }
}
const agent = LOCAL ? undefined : new Tunnel({ keepAlive: true });
const url = (p) => `${LOCAL ? 'ws' : 'wss'}://${HOST}${p}`;
const get = (p) => new Promise((resolve) => {
  const t = Date.now();
  const [host, port] = HOST.split(':');
  (LOCAL ? http : https).get({ host, port, path: p, agent, headers: { 'cache-control': 'no-cache' } }, (res) => {
    let body = ''; res.setEncoding('utf8'); res.on('data', (d) => { body += d; });
    res.on('end', () => { try { resolve({ ms: Date.now() - t, status: res.statusCode, json: JSON.parse(body) }); } catch { resolve({ ms: Date.now() - t, status: res.statusCode, text: body.slice(0, 200) }); } });
  }).on('error', (e) => resolve({ ms: Date.now() - t, error: e.message }));
});

const S = { wire: 0, token: null, room: null, started: false, ended: false, closes: [], reconnects: 0, bytes: 0, msgs: 0, types: {}, rtts: [], errors: [], extensions: '', phases: [] };
const W = [];
let ws = null, pingT = null, pid = 0, done = false;
const pings = new Map();

function open() {
  const t = Date.now();
  ws = new WebSocket(url('/ws'), { agent, perMessageDeflate: true });
  ws.on('open', () => {
    ws._wireTimer = setInterval(() => { if (ws._socket) ws._wireSeen = ws._socket.bytesRead; }, 1000);
    S.extensions = ws.extensions;
    say(`line open in ${Date.now() - t} ms, extensions: "${ws.extensions}"`);
    ws.send(JSON.stringify(S.token ? { t: 'hello', v: PROTOCOL, name: 'Soak', room: S.room, token: S.token, create: false } : { t: 'hello', v: PROTOCOL, name: 'Soak', create: true }));
    pingT = setInterval(() => { const c = ++pid; pings.set(c, Date.now()); if (pings.size > 8) pings.delete(pings.keys().next().value); ws.send(JSON.stringify({ t: 'ping', c })); }, 2000);
  });
  ws.on('message', (data) => {
    S.bytes += data.length; S.msgs++;
    let m; try { m = JSON.parse(data); } catch { return; }
    S.types[m.t] = (S.types[m.t] || 0) + 1;
    if (m.t === 'hb') { ws.send(JSON.stringify({ t: 'hb' })); return; } // "still there?", answered as the page does
    if (m.t === 'pong') { const t0 = pings.get(m.c); if (t0) { pings.delete(m.c); S.rtts.push([sec(), Date.now() - t0]); } return; }
    if (m.t === 's') { S.started = true; return; }
    if (m.t === 'welcome') {
      const again = !!S.token; S.token = m.token; S.room = m.room;
      say(`${again ? 'back in' : 'made'} posse ${m.room}${m.rejoin ? ' (rejoined)' : ''}`);
      if (!again && !LOBBY) {
        for (let i = 0; i < WALKERS; i++) walker(i);
        // the walkers take their saddles first: invited bots fill what is left
        const wait = setInterval(() => {
          if (W.filter((w) => w.id).length < WALKERS) return;
          clearInterval(wait);
          ws.send(JSON.stringify({ t: 'lobby', a: 'bots', n: 7 - WALKERS }));
          setTimeout(() => ws.send(JSON.stringify({ t: 'lobby', a: 'start' })), 1500);
          say(`${WALKERS} walkers in, ${7 - WALKERS} bots invited, riding out`);
        }, 250);
      }
    } else if (m.t === 'error') { S.errors.push([sec(), m.msg || m.message || JSON.stringify(m).slice(0, 120)]); say('error:', JSON.stringify(m).slice(0, 160)); }
    else if (m.t === 'lobby' && S.started && m.phase === 'lobby') { if (!S.ended) say('back in the lobby: the session is over'); S.ended = true; }
  });
  ws.on('close', (code, reason) => {
    clearInterval(pingT);
    S.wire += (ws._socket && ws._socket.bytesRead) || ws._wireSeen || 0;
    clearInterval(ws._wireTimer); ws._wireCounted = true;
    S.closes.push([sec(), code, String(reason)]);
    say(`line closed ${code} ${reason}`);
    if (!done && !S.ended && Date.now() - T0 < MAX_MIN * 60000 && code !== 4000) { S.reconnects++; setTimeout(open, 1500); }
  });
  ws.on('error', (e) => { S.errors.push([sec(), e.message]); say('line error:', e.message); });
}

/** A rider in a browser who ambles in circles: input sixty times a second, "still there?" answered. */
function walker(i) {
  const st = { i, id: null, token: null, snaps: 0, bytes: 0, closes: [], errors: [], reconnects: 0, lastSnap: 0, gaps: { over75: 0, over100: 0, over150: 0, over250: 0, max: 0 }, win: { over100: 0, max: 0 } };
  W.push(st);
  let seq = 0, inT = null;
  const r3 = (v) => Math.round(v * 1000) / 1000;
  const go = () => {
    const w = new WebSocket(url('/ws'), { agent: LOCAL ? undefined : new Tunnel(), perMessageDeflate: true });
    w.on('open', () => {
      st.lastSnap = 0;
      w.send(JSON.stringify({ t: 'hello', v: PROTOCOL, name: `Walker ${i + 1}`, room: S.room, ...(st.token ? { token: st.token } : {}) }));
      clearInterval(inT);
      inT = setInterval(() => {
        seq++; const a = seq / 200 + i * 1.7;
        if (w.readyState === 1) w.send(JSON.stringify({ t: 'in', s: seq, mx: r3(Math.sin(a)), mz: r3(Math.cos(a)), yaw: r3(a % 6.283), b: 0, ax: Math.round(Math.sin(a) * 80) / 10, az: Math.round(Math.cos(a) * 80) / 10 }));
      }, 1000 / 60);
    });
    w.on('message', (d) => {
      st.bytes += d.length;
      let m; try { m = JSON.parse(d); } catch { return; }
      if (m.t === 'hb') { w.send('{"t":"hb"}'); return; }
      if (m.t === 's') {
        st.snaps++;
        const tt = performance.now();
        if (st.lastSnap) {
          const gap = tt - st.lastSnap, G = st.gaps;
          if (gap > 75) G.over75++;
          if (gap > 100) { G.over100++; st.win.over100++; }
          if (gap > 150) G.over150++;
          if (gap > 250) G.over250++;
          if (gap > G.max) G.max = Math.round(gap);
          if (gap > st.win.max) st.win.max = Math.round(gap);
        }
        st.lastSnap = tt;
      } else if (m.t === 'welcome') { st.id = m.id; st.token = m.token; }
      else if (m.t === 'error') { st.errors.push([sec(), m.why || m.error]); say(`walker ${i + 1} refused:`, m.why, m.error); }
    });
    w.on('close', (c) => {
      clearInterval(inT); st.closes.push([sec(), c]);
      if (!S.ended && !done && Date.now() - T0 < MAX_MIN * 60000 && c !== 4000) { st.reconnects++; setTimeout(go, 1500); }
    });
    w.on('error', () => {});
    st.ws = w;
  };
  go();
}

let lastSnaps = 0, lastSnapAt = Date.now(), lastPhase = '';
async function poll() {
  const r = await get('/stats');
  if (!r.json) { line({ stats: null, r }); say('stats failed:', JSON.stringify(r)); return; }
  const st = r.json;
  const snaps = W.reduce((n, w) => n + w.snaps, 0), now = Date.now();
  const walkSnapRate = W.length ? +((snaps - lastSnaps) / W.length / ((now - lastSnapAt) / 1000)).toFixed(1) : null;
  lastSnaps = snaps; lastSnapAt = now;
  const gapWin = W.map((w) => [w.win.over100, w.win.max]);
  for (const w of W) w.win = { over100: 0, max: 0 };
  line({ statsMs: r.ms, stats: st, walkSnapRate, gapWin });
  const room = (st.rooms || []).find((x) => x.humans >= 1) || (st.rooms || [])[0];
  if (room) {
    const ph = `${room.phase} day ${room.day}`;
    if (ph !== lastPhase) { lastPhase = ph; S.phases.push([sec(), ph]); say(`${ph}: step avg ${room.avgStepMs} max ${room.maxStepMs} in ${room.maxStepIn}, slow ${room.slowSteps}, lag ${JSON.stringify(st.lagMs.now)}, lines ${st.sockets}, rss ${Math.round(st.mem / 1e6)} MB, snapshots a second at each walker ${walkSnapRate}`); }
  }
}

function pct(a, p) { const s = [...a].sort((x, y) => x - y); return s.length ? s[Math.min(s.length - 1, Math.floor(p * s.length))] : null; }
async function finish() {
  if (done) return; done = true;
  clearInterval(pollT); clearInterval(watchT);
  try { ws.close(1000, 'done'); } catch { /* already gone */ }
  for (const w of W) { try { w.ws.close(1000, 'done'); } catch { /* already gone */ } }
  await new Promise((r) => setTimeout(r, 1500)); // let the lines close before the last look
  const last = await get('/stats');
  const lastAt = Date.now();
  const elapsed = (lastAt - T0) / 1000;
  const r = S.rtts.map((x) => x[1]);
  const wire = S.wire + (ws && !ws._wireCounted ? (ws._socket && ws._socket.bytesRead) || ws._wireSeen || 0 : 0); // bytes off the socket: compressed frames and TLS
  const upBefore = first.json ? first.json.upS : null, upAfter = last.json ? last.json.upS : null;
  const summary = {
    host: HOST, quiet: QUIET, lobby: LOBBY, minutes: +(elapsed / 60).toFixed(1), room: S.room, ended: S.ended, phases: S.phases, closes: S.closes, reconnects: S.reconnects, errors: S.errors,
    // one process from start to end: up for as long again as passed between the two answers, give or
    // take (a server woken by the first ask answers it many seconds after it was sent)
    server: { upBefore, upAfter, sameProcess: upBefore != null && upAfter != null ? upAfter >= upBefore + (lastAt - firstAt) / 1000 - 10 : null },
    extensions: S.extensions, msgs: S.msgs, bytesIn: S.bytes, wireBytesIn: wire, wireKbPerMin: +(wire / 1024 / (elapsed / 60)).toFixed(1), kbPerMinIn: +(S.bytes / 1024 / (elapsed / 60)).toFixed(1), types: S.types,
    rttMs: { n: r.length, p50: pct(r, 0.5), p95: pct(r, 0.95), p99: pct(r, 0.99), max: r.length ? Math.max(...r) : null },
    walkers: W.map((w) => ({ i: w.i, id: w.id, snaps: w.snaps, gaps: w.gaps, kbIn: Math.round(w.bytes / 1024), closes: w.closes, errors: w.errors, reconnects: w.reconnects })),
    lastStats: last.json || last,
  };
  fs.writeFileSync(OUT + 'summary.json', JSON.stringify(summary, null, 1));
  say('summary:', JSON.stringify({ ...summary, lastStats: undefined, phases: summary.phases.length }));
  setTimeout(() => process.exit(0), 500);
}

const first = await get('/stats');
const firstAt = Date.now();
say(first.json ? `server up ${first.json.upS} s, ${first.json.rooms.length} posses, ${first.json.sockets} lines` : `no /stats: ${JSON.stringify(first)}`);
open();
const pollT = QUIET ? null : setInterval(poll, 15000);
const watchT = setInterval(() => { if (S.ended || Date.now() - T0 > MAX_MIN * 60000) finish(); }, 1000);
process.on('SIGTERM', finish);
process.on('SIGINT', finish);
