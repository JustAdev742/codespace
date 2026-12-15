// REVERSE-HEIST match server: serves the built client and runs authoritative
// multiplayer matches over WebSocket. One process, no database: rooms live in
// memory, finished matches are appended to a JSON-lines log.
//
//   PORT / HEIST_SERVER_PORT  listen port (default 8787)
//   HEIST_STATIC              directory with the built client (default dist/client)
//   HEIST_DATA                directory for the match log and the account files (default data)
//   ALLOWED_ORIGINS           comma-separated origins allowed to open sockets and call the account API (default: any)
//   DATABASE_URL              Postgres connection string: accounts and saves live there instead of in HEIST_DATA
//   DATABASE_SSL              disable | require | verify (default: TLS unless the host is local)
//   TRUST_PROXY               reverse proxies in front, for the client address in rate limits (Render: 1, the default there)
//   SIM_LATENCY_MS            artificial one-way delay on outgoing messages (testing)
//   HEIST_SIM_SPEED           run matches faster than real time, 1-50 (testing only)
//   HEIST_MAX_ROOMS           concurrent rooms before new ones are refused (default 150)

import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { appendFile, mkdir, readFile, stat } from "node:fs/promises";
import { extname, join, normalize, resolve, sep } from "node:path";
import { WebSocketServer, type WebSocket } from "ws";
import { STREAMED, serveMedia } from "./media";
import { Room, makeCode, type Client, type Player } from "./room";
import { PROTOCOL_VERSION, cleanSettings, parseClientMsg, type ServerMsg } from "../net/protocol";
import { DEFAULT_ROOM } from "../sim/missions";
import { openAccounts } from "./accounts";
import type { MatchResult } from "../sim/scoring";

const PORT = Number(process.env.PORT ?? process.env.HEIST_SERVER_PORT ?? 8787);
const STATIC = resolve(process.env.HEIST_STATIC ?? "dist/client");
const DATA = resolve(process.env.HEIST_DATA ?? "data");
const LATENCY = Math.max(0, Number(process.env.SIM_LATENCY_MS ?? 0) || 0);
const SPEED = Math.min(50, Math.max(1, Number(process.env.HEIST_SIM_SPEED ?? 1) || 1));
const ORIGINS = (process.env.ALLOWED_ORIGINS ?? "")
  .split(",")
  .map((s) => s.trim())
  .filter(Boolean);
// a 4-player room costs about 0.4 ms of CPU per 100 ms tick, so one core runs
// roughly 250 of them flat out; the default leaves room for compression and I/O
const MAX_ROOMS = Math.max(1, Number(process.env.HEIST_MAX_ROOMS ?? 150) || 150);
const MAX_PLAYERS = 6;
const STARTED = Date.now();

// accounts, cloud saves and leaderboards (src/server/accounts); rooms do not depend on them
const accounts = openAccounts({
  dataDir: DATA,
  origins: ORIGINS,
  databaseUrl: process.env.DATABASE_URL || undefined,
  databaseSsl: process.env.DATABASE_SSL || undefined,
  trustProxy: process.env.TRUST_PROXY,
  onRender: !!process.env.RENDER,
  log: (...args) => console.log(new Date().toISOString(), ...args),
});

const rooms = new Map<string, Room>();
const byToken = new Map<string, { room: Room; player: Player }>();

function log(...args: unknown[]) {
  console.log(new Date().toISOString(), ...args);
}

async function recordMatch(room: Room, r: MatchResult) {
  const line = {
    at: new Date().toISOString(),
    room: room.code,
    settings: room.settings,
    players: [...room.players.values()].map((p) => ({ name: p.name, seat: p.seat })),
    winner: r.outcome.winner,
    reason: r.outcome.reason,
    duration: Math.round(r.duration),
    lootExtracted: r.crewOps.lootExtracted,
    apprehended: r.apprehended,
    score: r.score,
  };
  try {
    await mkdir(DATA, { recursive: true });
    await appendFile(join(DATA, "matches.jsonl"), JSON.stringify(line) + "\n");
  } catch (e) {
    log("match log write failed", (e as Error).message);
  }
}

function newRoom(): Room {
  const room = new Room(
    makeCode((c) => rooms.has(c)),
    { onResult: (rm, r) => void recordMatch(rm, r), speed: SPEED },
  );
  rooms.set(room.code, room);
  return room;
}

function dropPlayer(room: Room, p: Player) {
  byToken.delete(p.token);
  room.remove(p);
}

// ------------------------------------------------------------------ sockets
function wrap(ws: WebSocket): Client {
  const send = (msg: ServerMsg) => {
    if (ws.readyState !== ws.OPEN) return;
    const data = JSON.stringify(msg);
    if (LATENCY) setTimeout(() => ws.readyState === ws.OPEN && ws.send(data), LATENCY);
    else ws.send(data);
  };
  return { send, close: () => ws.close(4000, "replaced") };
}

function onSocket(ws: WebSocket) {
  const client = wrap(ws);
  let room: Room | null = null;
  let me: Player | null = null;
  // token bucket: bursts of 60, 40 messages a second sustained
  let tokens = 60;
  let last = Date.now();
  let alive = true;
  ws.on("pong", () => (alive = true));
  const heartbeat = setInterval(() => {
    if (!alive) return ws.terminate();
    alive = false;
    ws.ping();
  }, 15000);

  ws.on("message", (raw, isBinary) => {
    const now = Date.now();
    tokens = Math.min(60, tokens + ((now - last) / 1000) * 40);
    last = now;
    if (tokens < 1) return;
    tokens -= 1;
    if (isBinary) return;
    const m = parseClientMsg(raw.toString());
    if (!m) return client.send({ t: "error", message: "Malformed message." });
    try {
      handle(m);
    } catch (e) {
      // one bad message must never take every other room down with it
      log("message failed", room?.code ?? "-", m.t, (e as Error).stack);
      client.send({ t: "error", message: "The server could not handle that." });
    }
  });

  const handle = (m: NonNullable<ReturnType<typeof parseClientMsg>>) => {
    switch (m.t) {
      case "hello": {
        if (m.v !== PROTOCOL_VERSION) return client.send({ t: "error", message: "Your game is out of date. Reload the page." });
        const found = m.token ? byToken.get(m.token) : undefined;
        if (found && rooms.has(found.room.code) && found.room.players.has(found.player.id)) {
          room = found.room;
          me = found.player;
          room.reattach(me, client);
        } else client.send({ t: "room", room: null });
        return;
      }
      case "ping":
        return client.send({ t: "pong", at: m.at });
      case "create": {
        if (me && room) dropPlayer(room, me);
        if (rooms.size >= MAX_ROOMS) return client.send({ t: "error", message: "The server is full. Try again later." });
        room = newRoom();
        room.settings = cleanSettings(m.settings, DEFAULT_ROOM);
        me = room.addPlayer(m.name, client);
        byToken.set(me.token, { room, player: me });
        log("room created", room.code);
        return;
      }
      case "join": {
        const target = rooms.get(m.code);
        if (!target) return client.send({ t: "error", message: `No room ${m.code}. Check the code.` });
        if (target.phase !== "lobby") return client.send({ t: "error", message: "That match is already under way." });
        if (target.players.size >= MAX_PLAYERS) return client.send({ t: "error", message: "That room is full." });
        if (me && room) dropPlayer(room, me);
        room = target;
        me = room.addPlayer(m.name, client);
        byToken.set(me.token, { room, player: me });
        return;
      }
      case "leave": {
        if (me && room) dropPlayer(room, me);
        me = null;
        room = null;
        return client.send({ t: "room", room: null });
      }
      default:
        if (!room || !me) return client.send({ t: "error", message: "Join a room first." });
        room.handle(me, m);
    }
  };

  ws.on("close", () => {
    clearInterval(heartbeat);
    try {
      if (room && me && me.client === client) room.disconnect(me);
    } catch (e) {
      log("disconnect failed", room?.code ?? "-", (e as Error).stack);
    }
  });
  ws.on("error", () => ws.terminate());
}

// ------------------------------------------------------------------ http
const MIME: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".ico": "image/x-icon",
  ".json": "application/json",
  ".woff": "font/woff",
  ".woff2": "font/woff2",
  ".webmanifest": "application/manifest+json",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".webp": "image/webp",
  ".vtt": "text/vtt; charset=utf-8",
  ".txt": "text/plain; charset=utf-8",
};

const SECURITY_HEADERS = {
  "X-Content-Type-Options": "nosniff",
  "Referrer-Policy": "no-referrer",
  "Content-Security-Policy":
    "default-src 'self'; connect-src 'self' ws: wss:; img-src 'self' data:; style-src 'self' 'unsafe-inline'; font-src 'self' data:; frame-ancestors 'none'",
};

async function serveStatic(req: IncomingMessage, res: ServerResponse) {
  const url = new URL(req.url ?? "/", "http://x");
  let rel: string;
  try {
    rel = decodeURIComponent(url.pathname);
  } catch {
    res.writeHead(400, { "Content-Type": "text/plain" }).end("Bad request.");
    return;
  }
  if (rel.endsWith("/")) rel += "index.html";
  const path = normalize(join(STATIC, rel));
  if (path !== STATIC && !path.startsWith(STATIC + sep)) {
    res.writeHead(403).end();
    return;
  }
  let file = path;
  let size = -1;
  try {
    const st = await stat(file);
    if (st.isDirectory()) file = join(file, "index.html");
    else size = st.size;
  } catch {
    // client-side routes fall back to the app shell
    file = join(STATIC, "index.html");
  }
  // video streams in byte ranges (the trailer); kept a day like the models
  if (size >= 0 && STREAMED[extname(file).toLowerCase()]) {
    serveMedia(req, res, file, size, { ...SECURITY_HEADERS, "Cache-Control": "public, max-age=86400" });
    return;
  }
  try {
    const body = await readFile(file);
    const ext = extname(file);
    res.writeHead(200, {
      "Content-Type": MIME[ext] ?? "application/octet-stream",
      // hashed bundles never change; the character and prop models are large and change rarely, so they are kept a day
      "Cache-Control": file.includes(`${sep}assets${sep}`) ? "public, max-age=31536000, immutable" : file.includes(`${sep}characters${sep}`) || file.includes(`${sep}props${sep}`) ? "public, max-age=86400" : "no-cache",
      ...SECURITY_HEADERS,
    });
    res.end(req.method === "HEAD" ? undefined : body);
  } catch {
    res.writeHead(404, { "Content-Type": "text/plain" }).end("The client has not been built. Run npm run build.");
  }
}

const server = createServer((req, res) => {
  const url = req.url ?? "/";
  if (accounts.owns(url)) {
    void accounts.handle(req, res);
    return;
  }
  if (url === "/api/health") {
    let players = 0;
    for (const r of rooms.values()) players += r.connectedCount();
    res.writeHead(200, { "Content-Type": "application/json", "Cache-Control": "no-store" });
    res.end(JSON.stringify({ ok: true, protocol: PROTOCOL_VERSION, rooms: rooms.size, players, uptime: Math.round((Date.now() - STARTED) / 1000) }));
    return;
  }
  if (url.startsWith("/api/room/")) {
    const code = url.slice("/api/room/".length).toUpperCase();
    const r = rooms.get(code);
    res.writeHead(r ? 200 : 404, { "Content-Type": "application/json", "Cache-Control": "no-store" });
    res.end(JSON.stringify(r ? { code: r.code, phase: r.phase, players: r.players.size } : { error: "not found" }));
    return;
  }
  if (req.method !== "GET" && req.method !== "HEAD") {
    res.writeHead(405).end();
    return;
  }
  serveStatic(req, res).catch((e) => {
    log("request failed", req.url, (e as Error).message);
    if (!res.headersSent) res.writeHead(500, { "Content-Type": "text/plain" });
    res.end();
  });
});

// Snapshots are repetitive JSON, so per-message compression with a shared
// window cuts the bytes on the wire several times over.
const wss = new WebSocketServer({
  noServer: true,
  maxPayload: 16 * 1024,
  perMessageDeflate: {
    threshold: 256,
    zlibDeflateOptions: { level: 4, memLevel: 7 },
    serverMaxWindowBits: 13,
    clientNoContextTakeover: true,
  },
});
server.on("upgrade", (req, socket, head) => {
  let pathname = "";
  try {
    pathname = new URL(req.url ?? "/", "http://x").pathname;
  } catch {
    /* unparseable target: refused below */
  }
  if (pathname !== "/ws") return socket.destroy();
  if (ORIGINS.length && !ORIGINS.includes(req.headers.origin ?? "")) return socket.destroy();
  wss.handleUpgrade(req, socket, head, (ws) => onSocket(ws));
});

// one clock for every room
setInterval(() => {
  for (const room of rooms.values()) {
    try {
      room.tick();
    } catch (e) {
      log("room tick failed", room.code, (e as Error).stack);
    }
  }
}, 50);

// housekeeping: forget lobby players who never came back, then empty rooms
setInterval(() => {
  const now = Date.now();
  for (const room of rooms.values()) {
    for (const p of [...room.players.values()]) {
      if (!p.client && room.phase === "lobby" && now - p.disconnectedAt > 60_000) dropPlayer(room, p);
    }
    if (room.connectedCount() === 0) {
      if (!room.emptySince) room.emptySince = now;
      if (now - room.emptySince > 120_000) {
        for (const p of room.players.values()) byToken.delete(p.token);
        rooms.delete(room.code);
        log("room closed", room.code);
      }
    } else room.emptySince = 0;
  }
}, 10_000);

server.listen(PORT, () => log(`REVERSE-HEIST server on :${PORT} (static ${STATIC})${SPEED > 1 ? `, simulation at ${SPEED}x for testing` : ""}`));
void accounts.start();

for (const sig of ["SIGINT", "SIGTERM"] as const) {
  process.on(sig, () => {
    log("shutting down");
    for (const room of rooms.values()) for (const p of room.players.values()) p.client?.send({ t: "error", message: "The server is restarting." });
    wss.close();
    void accounts.close().catch(() => {});
    server.close(() => process.exit(0));
    setTimeout(() => process.exit(0), 2000).unref();
  });
}
