// Match rooms. A room owns its players, its seats and, once started, the one
// authoritative simulation. Clients only ever receive role-filtered views and
// only ever send commands, which the simulation validates.
//
// This module knows nothing about sockets: anything with send() and close()
// can be a client, which is how the tests drive it.

import { randomBytes } from "node:crypto";
import { Sim } from "../sim/sim";
import { applyOp } from "../sim/operator";
import { applyCrew } from "../sim/crewcmd";
import { crewView, operatorView } from "../sim/views";
import { computeResult, type MatchResult } from "../sim/scoring";
import { OperatorBot } from "../sim/opbot";
import { DEFAULT_ROOM, crewRolesFor, multiplayerConfig, type RoomSettings } from "../sim/missions";
import { TICK_HZ, type CrewRole, type Difficulty } from "../sim/types";
import { cleanSettings, type ClientMsg, type PlayerInfo, type RoomInfo, type Seat, type ServerMsg } from "../net/protocol";
import type { Actor } from "../sim/state";

export interface Client {
  send(msg: ServerMsg): void;
  close(): void;
}

export interface Player {
  id: string;
  token: string;
  name: string;
  seat: Seat | null;
  ready: boolean;
  client: Client | null;
  disconnectedAt: number;
  /** snapshot bookkeeping */
  sent: Map<string, string>;
  cursor: number;
  seq: number;
  needFull: boolean;
}

export interface RoomOptions {
  now?: () => number;
  /** called once per finished match (the server appends it to the match log) */
  onResult?: (room: Room, result: MatchResult) => void;
  countdownMs?: number;
  /** simulation speed multiplier; only for automated tests (HEIST_SIM_SPEED) */
  speed?: number;
}

const BOT_SKILL: Record<Difficulty, number> = { recruit: 0.3, operator: 0.5, veteran: 0.68, elite: 0.85 };
const CODE_CHARS = "ABCDEFGHJKMNPQRSTUVWXYZ23456789";

export function makeCode(exists: (c: string) => boolean): string {
  for (;;) {
    const b = randomBytes(5);
    let c = "";
    for (let i = 0; i < 5; i++) c += CODE_CHARS[b[i] % CODE_CHARS.length];
    if (!exists(c)) return c;
  }
}

export class Room {
  readonly code: string;
  settings: RoomSettings = { ...DEFAULT_ROOM };
  players = new Map<string, Player>();
  hostId = "";
  phase: RoomInfo["phase"] = "lobby";
  sim: Sim | null = null;
  bot: OperatorBot | null = null;
  result: MatchResult | null = null;
  startsAt = 0;
  emptySince = 0;
  private acc = 0;
  private lastStep = 0;
  private readonly now: () => number;
  private readonly countdownMs: number;
  private opOffline = false;

  constructor(
    code: string,
    private opts: RoomOptions = {},
  ) {
    this.code = code;
    this.now = opts.now ?? Date.now;
    this.countdownMs = opts.countdownMs ?? 5000;
    this.emptySince = this.now();
  }

  // ------------------------------------------------------------ membership
  addPlayer(name: string, client: Client): Player {
    const p: Player = {
      id: "p_" + randomBytes(6).toString("hex"),
      token: randomBytes(24).toString("hex"),
      name,
      seat: null,
      ready: false,
      client,
      disconnectedAt: 0,
      sent: new Map(),
      cursor: 0,
      seq: 0,
      needFull: true,
    };
    if (!this.hostId || !this.players.has(this.hostId)) this.hostId = p.id;
    this.players.set(p.id, p);
    // take the first free seat so a fresh room is one click from playable
    if (this.phase === "lobby") {
      const free = this.freeSeats();
      if (free.length) p.seat = free[0];
    }
    client.send({ t: "welcome", you: p.id, token: p.token });
    this.broadcastRoom();
    return p;
  }

  /** A known player came back on a new connection. */
  reattach(p: Player, client: Client) {
    if (p.client && p.client !== client) p.client.close();
    p.client = client;
    p.disconnectedAt = 0;
    p.sent.clear();
    p.needFull = true;
    p.cursor = 0;
    client.send({ t: "welcome", you: p.id, token: p.token });
    this.broadcastRoom();
    if (this.sim && (this.phase === "playing" || this.phase === "ended")) {
      this.sendStart(p);
      this.handBack(p);
      if (this.result) client.send({ t: "result", result: this.result, role: p.seat === "operator" ? "operator" : "crew" });
    }
  }

  disconnect(p: Player) {
    p.client = null;
    p.disconnectedAt = this.now();
    if (this.phase === "countdown") this.cancelCountdown("A player dropped out.");
    if (this.phase === "playing" && this.sim) this.coverFor(p);
    this.broadcastRoom();
  }

  remove(p: Player) {
    this.players.delete(p.id);
    if (p.client) p.client.send({ t: "room", room: null });
    if (this.phase === "playing" && this.sim) this.coverFor(p);
    if (this.hostId === p.id) {
      const next = [...this.players.values()].find((x) => x.client) ?? [...this.players.values()][0];
      this.hostId = next?.id ?? "";
    }
    if (this.phase === "countdown") this.cancelCountdown("A player left.");
    this.broadcastRoom();
  }

  connectedCount() {
    let n = 0;
    for (const p of this.players.values()) if (p.client) n++;
    return n;
  }

  crewSeats(): CrewRole[] {
    return crewRolesFor(this.settings.crewSize);
  }

  freeSeats(): Seat[] {
    const taken = new Set([...this.players.values()].map((p) => p.seat));
    return (["operator", ...this.crewSeats()] as Seat[]).filter((s) => !taken.has(s));
  }

  info(): RoomInfo {
    const seated = new Set([...this.players.values()].map((p) => p.seat));
    return {
      code: this.code,
      phase: this.phase,
      settings: this.settings,
      players: [...this.players.values()].map(
        (p): PlayerInfo => ({ id: p.id, name: p.name, seat: p.seat, ready: p.ready, connected: !!p.client, host: p.id === this.hostId }),
      ),
      crewSeats: this.crewSeats(),
      startsIn: this.phase === "countdown" ? Math.max(0, this.startsAt - this.now()) : null,
      aiSeats: (["operator", ...this.crewSeats()] as Seat[]).filter((s) => !seated.has(s)),
    };
  }

  broadcastRoom() {
    const room = this.info();
    for (const p of this.players.values()) p.client?.send({ t: "room", room });
  }

  // ------------------------------------------------------------ lobby
  handle(p: Player, m: ClientMsg) {
    switch (m.t) {
      case "seat": {
        if (this.phase !== "lobby") return this.err(p, "Seats are locked once the match starts.");
        if (m.seat && m.seat !== "operator" && !this.crewSeats().includes(m.seat)) return this.err(p, "That role is not in this crew.");
        if (m.seat && [...this.players.values()].some((x) => x !== p && x.seat === m.seat)) return this.err(p, "Seat taken.");
        p.seat = m.seat;
        p.ready = false;
        return this.broadcastRoom();
      }
      case "settings": {
        if (p.id !== this.hostId) return this.err(p, "Only the host can change the rules.");
        if (this.phase !== "lobby") return this.err(p, "The match has started.");
        this.settings = cleanSettings(m.settings, this.settings);
        const roles = new Set<Seat>(["operator", ...this.crewSeats()]);
        for (const x of this.players.values()) {
          if (x.seat && !roles.has(x.seat)) x.seat = null;
          x.ready = false;
        }
        return this.broadcastRoom();
      }
      case "ready": {
        if (this.phase === "playing" || this.phase === "ended") return;
        if (!p.seat && m.ready) return this.err(p, "Pick a seat first.");
        p.ready = m.ready;
        if (!m.ready && this.phase === "countdown") this.cancelCountdown(`${p.name} is not ready.`);
        return this.broadcastRoom();
      }
      case "start":
        return this.tryStart(p);
      case "lobby": {
        if (this.phase !== "ended") return;
        if (p.id !== this.hostId) return this.err(p, "Only the host can reset the room.");
        this.phase = "lobby";
        this.sim = null;
        this.bot = null;
        this.result = null;
        for (const x of this.players.values()) x.ready = false;
        return this.broadcastRoom();
      }
      case "op": {
        if (!m.cmd) return p.client?.send({ t: "ack", id: m.id, result: { ok: false, error: "Malformed command." } });
        if (!this.sim || this.phase !== "playing" || p.seat !== "operator")
          return p.client?.send({ t: "ack", id: m.id, result: { ok: false, error: "You are not at the desk." } });
        const result = applyOp(this.sim, m.cmd);
        p.client?.send({ t: "ack", id: m.id, result });
        // reflect the change at once rather than on the next tick
        this.sendSnap(p);
        return;
      }
      case "crew": {
        if (!m.cmd) return p.client?.send({ t: "ack", id: m.id, result: { ok: false, error: "Malformed command." } });
        const me = this.actorFor(p);
        if (!this.sim || this.phase !== "playing" || !me) return p.client?.send({ t: "ack", id: m.id, result: { ok: false, error: "You are not in the crew." } });
        const result = applyCrew(this.sim, me.id, m.cmd);
        p.client?.send({ t: "ack", id: m.id, result });
        return;
      }
    }
  }

  private err(p: Player, message: string) {
    p.client?.send({ t: "error", message });
  }

  private tryStart(p: Player) {
    if (p.id !== this.hostId) return this.err(p, "Only the host can start.");
    if (this.phase !== "lobby") return;
    const players = [...this.players.values()].filter((x) => x.client);
    if (!players.some((x) => x.seat)) return this.err(p, "Somebody has to take a seat.");
    const unseated = players.filter((x) => !x.seat);
    if (unseated.length) return this.err(p, `${unseated.map((x) => x.name).join(", ")} still needs a seat.`);
    const notReady = players.filter((x) => !x.ready && x.id !== p.id);
    if (notReady.length) return this.err(p, `Waiting for ${notReady.map((x) => x.name).join(", ")} to ready up.`);
    p.ready = true;
    this.phase = "countdown";
    this.startsAt = this.now() + this.countdownMs;
    this.broadcastRoom();
  }

  private cancelCountdown(why: string) {
    this.phase = "lobby";
    for (const p of this.players.values()) p.client?.send({ t: "error", message: `Countdown cancelled. ${why}` });
  }

  // ------------------------------------------------------------ match
  private begin() {
    const seats = this.crewSeats().map((role) => {
      const holder = [...this.players.values()].find((x) => x.seat === role);
      return { role, player: holder ? holder.id : null };
    });
    const seed = randomBytes(4).readUInt32LE(0) || 1;
    this.sim = new Sim(multiplayerConfig(this.settings, seats, seed));
    this.bot = new OperatorBot(this.sim, BOT_SKILL[this.settings.difficulty], seed + 1);
    this.opOffline = false;
    this.phase = "playing";
    this.result = null;
    this.acc = 0;
    this.lastStep = this.now();
    for (const p of this.players.values()) {
      p.sent.clear();
      p.needFull = true;
      p.cursor = 0;
      p.seq = 0;
      if (p.client) this.sendStart(p);
      else this.coverFor(p);
    }
    this.broadcastRoom();
  }

  private sendStart(p: Player) {
    if (!this.sim || !p.client) return;
    const me = this.actorFor(p);
    p.client.send({
      t: "start",
      role: p.seat === "operator" ? "operator" : "crew",
      me: me ? me.id : null,
      title: this.sim.cfg.title,
      duration: this.sim.cfg.duration,
      map: this.sim.map.id,
    });
  }

  actorFor(p: Player): Actor | null {
    if (!this.sim || !p.seat || p.seat === "operator") return null;
    return this.sim.actors.find((a) => a.kind === "criminal" && a.seat === p.id) ?? null;
  }

  /** Who sits at the operator's desk right now: a connected human, or the bot. */
  private humanOperator(): Player | null {
    for (const p of this.players.values()) if (p.seat === "operator" && p.client) return p;
    return null;
  }

  /** A player dropped mid-match: the AI keeps their seat warm. */
  private coverFor(p: Player) {
    const sim = this.sim;
    if (!sim || this.phase !== "playing") return;
    const a = this.actorFor(p);
    if (a && a.controller === "human") {
      a.controller = "ai";
      (a.mind as { taskKey?: string }).taskKey = "";
      sim.radio("Crew", `${a.name} lost signal. Running on the plan.`, "system");
    }
    if (p.seat === "operator" && !this.humanOperator() && !this.opOffline) {
      this.opOffline = true;
      sim.emit("warn", "system", "Operator console offline. Automated monitoring engaged.");
    }
  }

  /** A player is back: give them their seat again. */
  private handBack(p: Player) {
    const sim = this.sim;
    if (!sim || this.phase !== "playing") return;
    const a = this.actorFor(p);
    if (a && a.controller === "ai" && a.status !== "apprehended" && a.status !== "escaped") {
      a.controller = "human";
      sim.stop(a);
      sim.radio("Crew", `${a.name} is back on comms.`, "system");
    }
    if (p.seat === "operator" && this.opOffline) {
      this.opOffline = false;
      sim.emit("notice", "system", "Operator console back online.");
    }
  }

  /** Advance real time. Called by the server's timer (10 Hz is plenty). */
  tick() {
    const now = this.now();
    if (this.phase === "countdown" && now >= this.startsAt) this.begin();
    if (this.phase !== "playing" || !this.sim) return;
    const sim = this.sim;
    this.acc += Math.min(1000, now - this.lastStep) * (this.opts.speed ?? 1);
    this.lastStep = now;
    const stepMs = 1000 / TICK_HZ;
    let stepped = false;
    while (this.acc >= stepMs && !sim.outcome) {
      this.acc -= stepMs;
      if (!this.humanOperator()) this.bot?.tick();
      sim.step();
      stepped = true;
    }
    if (stepped) for (const p of this.players.values()) this.sendSnap(p);
    if (sim.outcome && !this.result) {
      this.result = computeResult(sim);
      this.phase = "ended";
      for (const p of this.players.values()) {
        this.sendSnap(p);
        p.client?.send({ t: "result", result: this.result, role: p.seat === "operator" ? "operator" : "crew" });
        p.ready = false;
      }
      this.opts.onResult?.(this, this.result);
      this.broadcastRoom();
    }
  }

  /** Send a player their role's view: only the keys that changed. */
  sendSnap(p: Player) {
    const sim = this.sim;
    if (!sim || !p.client || !p.seat) return;
    let view: Record<string, unknown>;
    let incremental: string;
    if (p.seat === "operator") {
      const v = operatorView(sim, p.cursor);
      if (v.events.length) p.cursor = v.events[v.events.length - 1].id;
      view = v as unknown as Record<string, unknown>;
      incremental = "events";
    } else {
      const a = this.actorFor(p);
      if (!a) return;
      const v = crewView(sim, a.id, p.cursor);
      if (v.msgs.length) p.cursor = v.msgs[v.msgs.length - 1].id;
      view = v as unknown as Record<string, unknown>;
      incremental = "msgs";
    }
    const full = p.needFull;
    const out: Record<string, unknown> = {};
    for (const [k, val] of Object.entries(view)) {
      if (k === incremental) {
        if (full || (val as unknown[]).length) out[k] = val;
        continue;
      }
      const json = JSON.stringify(val);
      if (full || p.sent.get(k) !== json) {
        out[k] = val;
        p.sent.set(k, json);
      }
    }
    p.needFull = false;
    p.client.send({ t: "snap", seq: ++p.seq, full, view: out });
  }
}
