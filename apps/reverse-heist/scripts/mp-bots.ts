// Headless multiplayer smoke and load test. Opens real WebSocket connections
// to a running server, fills rooms with scripted players, plays matches to the
// end and reports bandwidth, round-trip time and results.
//
//   npm run mp:bots                               one room, operator + 2 crew, default server
//   npm run mp:bots -- --rooms 10 --crew 3         ten rooms at once
//   npm run mp:bots -- --url ws://host:8787/ws --drop   also test reconnection
//   npm run mp:bots -- --seconds 60                 measure for a minute instead of playing to the end
//
// The scripted crew players walk toward real places on the map (the vault,
// the server room) using the same commands a person sends, radio the crew and
// use actions when the server offers them. The scripted operator calls the
// police and locks doors in front of intruders it can see.

import WebSocket from "ws";
import { PROTOCOL_VERSION, type ClientMsg, type RoomInfo, type ServerMsg } from "../src/net/protocol";
import { getMap } from "../src/sim/map/build";

const args = process.argv.slice(2);
const opt = (name: string, def: string) => {
  const i = args.indexOf(`--${name}`);
  return i >= 0 && args[i + 1] && !args[i + 1].startsWith("--") ? args[i + 1] : def;
};
const URL_ = opt("url", `ws://localhost:${process.env.HEIST_SERVER_PORT ?? 8787}/ws`);
const ROOMS = Number(opt("rooms", "1"));
const CREW = Math.max(1, Math.min(5, Number(opt("crew", "2"))));
const DROP = args.includes("--drop");
const TIMEOUT = Number(opt("timeout", "1200")) * 1000;
const SECONDS = Number(opt("seconds", "0"));

interface Stats {
  bytes: number;
  msgs: number;
  snaps: number;
  rtt: number[];
}

class Bot {
  ws!: WebSocket;
  token: string | null = null;
  room: RoomInfo | null = null;
  role: "operator" | "crew" | null = null;
  view: Record<string, any> = {};
  result: ServerMsg | null = null;
  stats: Stats = { bytes: 0, msgs: 0, snaps: 0, rtt: [] };
  private nextId = 1;
  private waiters: { test: (m: ServerMsg) => boolean; done: (m: ServerMsg) => void }[] = [];
  private timer: NodeJS.Timeout | null = null;
  private goal: { f: 0 | 1; x: number; y: number } | null = null;
  private lastAct = 0;

  constructor(
    public name: string,
    public label: string,
  ) {}

  connect(): Promise<void> {
    return new Promise((resolve, reject) => {
      this.ws = new WebSocket(URL_);
      this.ws.on("open", () => {
        this.send({ t: "hello", v: PROTOCOL_VERSION, ...(this.token ? { token: this.token } : {}) });
        resolve();
      });
      this.ws.on("error", reject);
      this.ws.on("message", (raw) => this.onMsg(raw.toString()));
    });
  }

  send(m: ClientMsg) {
    if (this.ws.readyState === WebSocket.OPEN) this.ws.send(JSON.stringify(m));
  }

  wait(test: (m: ServerMsg) => boolean, ms = 15000): Promise<ServerMsg> {
    return new Promise((resolve, reject) => {
      const t = setTimeout(() => reject(new Error(`${this.label}: timed out waiting`)), ms);
      this.waiters.push({
        test,
        done: (m) => {
          clearTimeout(t);
          resolve(m);
        },
      });
    });
  }

  private onMsg(raw: string) {
    this.stats.bytes += raw.length;
    this.stats.msgs++;
    const m = JSON.parse(raw) as ServerMsg;
    switch (m.t) {
      case "welcome":
        this.token = m.token;
        break;
      case "room":
        this.room = m.room;
        break;
      case "start":
        this.role = m.role;
        this.view = {};
        break;
      case "snap":
        this.stats.snaps++;
        this.view = m.full ? { ...m.view } : { ...this.view, ...m.view };
        break;
      case "pong":
        this.stats.rtt.push(Date.now() - m.at);
        break;
      case "result":
        this.result = m;
        break;
      case "error":
        if (!/Countdown cancelled/.test(m.message)) console.log(`  [${this.label}] server says: ${m.message}`);
        break;
    }
    for (const w of [...this.waiters]) {
      if (w.test(m)) {
        this.waiters.splice(this.waiters.indexOf(w), 1);
        w.done(m);
      }
    }
  }

  /** play the seat: a few decisions a second, like a person */
  play() {
    this.timer = setInterval(() => {
      this.send({ t: "ping", at: Date.now() });
      if (this.role === "crew") this.playCrew();
      else if (this.role === "operator") this.playOperator();
    }, 400);
  }

  stop() {
    if (this.timer) clearInterval(this.timer);
  }

  private playCrew() {
    const v = this.view;
    if (!v.team) return;
    const me = v.team.find((m: any) => m.id === v.me);
    if (!me || me.status !== "active") return;
    const map = getMap();
    const now = Date.now();
    // take the first useful action the server offers, otherwise keep walking
    const useful = (v.actions as any[]).find((a) => ["grabLoot", "crackVault", "download", "hack", "badge", "breach"].includes(a.type));
    if (!me.action && useful && now - this.lastAct > 3000) {
      this.lastAct = now;
      this.send({ t: "crew", id: this.nextId++, cmd: { type: "act", act: useful.type, ref: useful.ref, arg: useful.arg } });
      return;
    }
    if (me.action) return;
    const carrying = me.loot > 0 || me.drive;
    if (!this.goal || (!me.moving && v.routeAt >= v.route.length)) {
      let place: { f: 0 | 1; x: number; y: number } | null = null;
      if (carrying) {
        // back out the way the crew came in: the nearest entry point outside
        const e = [...map.entries].sort((a, b) => Math.hypot(a.spawn[0] - me.x, a.spawn[1] - me.y) - Math.hypot(b.spawn[0] - me.x, b.spawn[1] - me.y))[0];
        place = { f: e.floor as 0 | 1, x: e.spawn[0] + 0.5, y: e.spawn[1] + 0.5 };
      } else {
        const it = map.interacts.find((i) => i.kind === (v.objective.kind === "datacore" ? "datacore" : "loot"));
        if (it && it.access.length) {
          const tile = it.access[0];
          place = { f: it.floor as 0 | 1, x: (tile % map.W) + 0.5, y: Math.floor(tile / map.W) + 0.5 };
        }
      }
      if (place) {
        this.goal = place;
        this.send({ t: "crew", id: this.nextId++, cmd: { type: "move", f: place.f, x: place.x, y: place.y, mode: "sneak" } });
      }
    }
    if (carrying && v.canLeave) this.send({ t: "crew", id: this.nextId++, cmd: { type: "leave" } });
    if (Math.random() < 0.01) this.send({ t: "crew", id: this.nextId++, cmd: { type: "chat", text: "Moving up." } });
  }

  private playOperator() {
    const v = this.view;
    if (!v.tracks) return;
    if (v.tracks.length && !v.police?.called) this.send({ t: "op", id: this.nextId++, cmd: { type: "police" } });
  }

  async drop() {
    this.ws.terminate();
    await new Promise((r) => setTimeout(r, 1500));
    await this.connect();
  }
}

async function runRoom(n: number) {
  const host = new Bot(`Desk${n}`, `room${n}/operator`);
  await host.connect();
  host.send({ t: "create", name: host.name, settings: { crewSize: Math.max(2, CREW), duration: 300 } });
  const roomMsg = (await host.wait((m) => m.t === "room" && !!m.room)) as Extract<ServerMsg, { t: "room" }>;
  const code = roomMsg.room!.code;
  const crew: Bot[] = [];
  for (let i = 0; i < CREW; i++) {
    const b = new Bot(`Crew${n}_${i}`, `room${n}/crew${i}`);
    await b.connect();
    b.send({ t: "join", code, name: b.name });
    await b.wait((m) => m.t === "room" && !!m.room?.players.some((p) => p.name === b.name && p.seat));
    b.send({ t: "ready", ready: true });
    crew.push(b);
  }
  await host.wait((m) => m.t === "room" && !!m.room && m.room.players.filter((p) => p.ready).length >= CREW);
  host.send({ t: "start" });
  await host.wait((m) => m.t === "start", 20000);
  const all = [host, ...crew];
  all.forEach((b) => b.play());
  const started = Date.now();
  if (DROP) {
    setTimeout(async () => {
      console.log(`  room ${code}: dropping ${crew[0].label} for 1.5 s`);
      await crew[0].drop();
      const back = await crew[0].wait((m) => m.t === "snap" && m.full, 10000).then(
        () => true,
        () => false,
      );
      console.log(`  room ${code}: ${crew[0].label} reconnected with a full snapshot: ${back}`);
    }, 8000);
  }
  if (SECONDS > 0) await new Promise((r) => setTimeout(r, SECONDS * 1000));
  else await Promise.all(all.map((b) => b.wait((m) => m.t === "result", TIMEOUT)));
  all.forEach((b) => b.stop());
  const secs = (Date.now() - started) / 1000;
  const r = host.result as Extract<ServerMsg, { t: "result" }> | null;
  // bytes as JSON after decompression, and as they actually crossed the network
  const kb = (b: Bot) => (b.stats.bytes / 1024 / secs).toFixed(1);
  const wire = (b: Bot) => (((b.ws as unknown as { _socket?: { bytesRead: number } })._socket?.bytesRead ?? 0) / 1024 / secs).toFixed(1);
  const rate = (b: Bot) => (b.stats.snaps / secs).toFixed(1);
  const rtt = all.flatMap((b) => b.stats.rtt).sort((a, b) => a - b);
  const outcome = r ? `${r.result.outcome.winner} (${r.result.outcome.reason}) in ${Math.round(r.result.duration)} game-s` : "measured";
  console.log(
    `room ${code}: ${outcome} / ${secs.toFixed(0)} s real · ` +
      `operator ${kb(host)} KB/s JSON, ${wire(host)} KB/s on the wire (${rate(host)} snaps/s) · crew ${crew.map(kb).join("/")} KB/s JSON, ${crew.map(wire).join("/")} on the wire · ` +
      `rtt p50 ${rtt[Math.floor(rtt.length / 2)] ?? "-"} ms, p95 ${rtt[Math.floor(rtt.length * 0.95)] ?? "-"} ms`,
  );
  all.forEach((b) => b.ws.close());
  return r ? r.result.outcome.winner : "measured";
}

(async () => {
  console.log(`${ROOMS} room(s), 1 operator + ${CREW} crew each, against ${URL_}`);
  const results = await Promise.allSettled(Array.from({ length: ROOMS }, (_, i) => runRoom(i + 1)));
  const failed = results.filter((r) => r.status === "rejected");
  for (const f of failed) console.error("FAILED:", (f as PromiseRejectedResult).reason?.message ?? f);
  console.log(`${results.length - failed.length}/${results.length} rooms finished`);
  process.exit(failed.length ? 1 : 0);
})();
