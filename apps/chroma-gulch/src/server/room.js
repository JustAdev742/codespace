// A room: one lobby + one Game + the clients attached to it. Transport-agnostic - a client
// is anything with send(obj). The Node server attaches WebSockets; the browser's solo mode
// attaches itself directly.
import { Game } from '../sim/Game.js';
import { installBots } from '../sim/bots.js';
import { DT, SNAP_EVERY, PHASE, MAX_PLAYERS, PROTOCOL, ROLES, NAME_MAX } from '../shared/constants.js';

const now = () => (typeof performance !== 'undefined' ? performance.now() : Date.now());
let nextId = 1;
const token = () => Array.from({ length: 4 }, () => Math.floor(Math.random() * 0xffffffff).toString(16).padStart(8, '0')).join('');

export class Room {
  constructor(code, opts = {}) {
    this.code = code;
    this.opts = { bots: 0, fillBots: true, debug: false, ...opts };
    this.seats = new Map(); // playerId -> { id, token, client, name }
    this.hostId = null;
    this.emptySince = now();
    this.acc = 0;
    this.last = now();
    this.timer = null;
    this.stats = { ticks: 0, stepMs: 0, maxStepMs: 0, bytes: 0, msgs: 0 };
    this._newGame();
  }
  _newGame() {
    this.game = new Game({ seed: (Math.random() * 0x7fffffff) | 0, fillBots: this.opts.fillBots, debug: this.opts.debug, ...this.opts.game });
    installBots(this.game);
  }
  get humans() { return [...this.seats.values()].filter((s) => s.client); }

  // --- joining ---------------------------------------------------------------
  /** @returns {{ok:true, seat}|{ok:false, error}} */
  join(client, { name, token: tok }) {
    const g = this.game;
    name = String(name || 'Stranger').replace(/[\u0000-\u001f<>]/g, '').trim().slice(0, NAME_MAX) || 'Stranger';
    // returning player?
    if (tok) {
      for (const seat of this.seats.values()) {
        if (seat.token === tok) {
          if (seat.client && seat.client !== client) seat.client.close?.('replaced');
          seat.client = client;
          g.setConnected(seat.id, true);
          this._welcome(seat, true);
          return { ok: true, seat };
        }
      }
    }
    let id;
    if (g.phase === PHASE.LOBBY) {
      if (g.players.size >= MAX_PLAYERS) return { ok: false, error: 'This posse is full (8 riders).' };
      id = 'h' + nextId++;
      g.addPlayer({ id, name });
    } else {
      // a session in progress: a newcomer takes over a bot's saddle
      const bot = g.list().find((p) => p.bot);
      if (!bot) return { ok: false, error: 'That posse has already ridden out. Ask them for the next session.' };
      id = bot.id;
      bot.bot = false; bot.name = name; bot.connected = true; bot.autopilot = false;
      g.rosterDirty = true;
    }
    const seat = { id, token: token(), client, name };
    this.seats.set(id, seat);
    if (!this.hostId || !this.seats.get(this.hostId)?.client) this._setHost(id);
    this._welcome(seat, false);
    this.broadcastLobby();
    return { ok: true, seat };
  }
  _welcome(seat, rejoin) {
    this.emptySince = 0;
    seat.client.send({ t: 'welcome', v: PROTOCOL, id: seat.id, token: seat.token, room: this.code, rejoin });
    seat.client.send(this.game.sync(seat.id));
    seat.client.send(this.lobbyState());
  }
  _setHost(id) {
    this.hostId = id;
    for (const p of this.game.players.values()) p.host = p.id === id;
    this.game.rosterDirty = true;
  }
  leave(client) {
    for (const seat of this.seats.values()) {
      if (seat.client !== client) continue;
      seat.client = null;
      const g = this.game;
      if (g.phase === PHASE.LOBBY) { g.removePlayer(seat.id); this.seats.delete(seat.id); } else g.setConnected(seat.id, false);
      if (this.hostId === seat.id) { const next = this.humans[0]; if (next) this._setHost(next.id); }
      if (!this.humans.length) this.emptySince = now();
      this.broadcastLobby();
      return;
    }
  }

  // --- messages ---------------------------------------------------------------
  onMessage(client, m) {
    const seat = [...this.seats.values()].find((s) => s.client === client);
    if (!seat || !m || typeof m.t !== 'string') return;
    const g = this.game;
    switch (m.t) {
      case 'in': g.handleInput(seat.id, m); break;
      case 'act': g.handleAction(seat.id, m); break;
      case 'ping': client.send({ t: 'pong', c: m.c, k: g.tick }); break;
      case 'lobby': this._lobby(seat, m); break;
      default: break;
    }
  }
  _lobby(seat, m) {
    const g = this.game, host = seat.id === this.hostId;
    if (g.phase !== PHASE.LOBBY) return;
    const p = g.players.get(seat.id);
    switch (m.a) {
      case 'role': if (ROLES.includes(m.role)) p.role = m.role; break;
      case 'ready': p.ready = !!m.on; break;
      case 'name': { const n = String(m.name || '').replace(/[\u0000-\u001f<>]/g, '').trim().slice(0, NAME_MAX); if (n) { p.name = n; seat.name = n; } break; }
      case 'bots': if (host) this._setBots(m.n | 0); break;
      case 'start':
        if (host && g.canStart()) { g.start(); }
        break;
      default: return;
    }
    g.rosterDirty = true;
    this.broadcastLobby();
  }
  _setBots(n) {
    const g = this.game;
    const bots = g.list().filter((p) => p.bot);
    const humans = g.players.size - bots.length;
    n = Math.max(0, Math.min(n, MAX_PLAYERS - humans));
    for (let i = bots.length; i > n; i--) g.removePlayer(bots[i - 1].id);
    for (let i = bots.length; i < n; i++) {
      let k = 1; while (g.players.has('bot' + k)) k++;
      g.addPlayer({ id: 'bot' + k, name: BOT_NAMES[(k * 7 + g.seed) % BOT_NAMES.length], bot: true });
    }
  }
  lobbyState() {
    const g = this.game;
    return { t: 'lobby', room: this.code, host: this.hostId, players: g.roster(), phase: g.phase, canStart: g.canStart(), min: g.opts.minPlayers, fill: g.opts.fillBots };
  }
  broadcastLobby() { const s = this.lobbyState(); for (const seat of this.humans) seat.client.send(s); }

  // --- ticking ----------------------------------------------------------------
  start() {
    if (this.timer) return;
    this.last = now();
    this.timer = setInterval(() => this.pump(), 4);
    if (this.timer.unref) this.timer.unref();
  }
  stop() { if (this.timer) clearInterval(this.timer); this.timer = null; }
  pump() {
    const t = now();
    this.acc += Math.min(250, t - this.last);
    this.last = t;
    const stepMs = DT * 1000;
    let n = 0;
    while (this.acc >= stepMs && n < 6) {
      this.acc -= stepMs; n++;
      this.tickOnce();
    }
    if (n === 6) this.acc = 0; // fell behind: drop the backlog rather than spiral
  }
  tickOnce() {
    const g = this.game;
    const wasLobby = g.phase === PHASE.LOBBY;
    if (!wasLobby) {
      const t0 = now();
      g.step(DT);
      const ms = now() - t0;
      this.stats.ticks++; this.stats.stepMs += ms; if (ms > this.stats.maxStepMs) this.stats.maxStepMs = ms;
    }
    if (g.phase === PHASE.LOBBY) {
      if (!wasLobby || g.syncAll) {
        // session just ended: tell everyone, then reset for the next one
        for (const seat of this.humans) seat.client.send(g.sync(seat.id));
        g.flush();
        this.broadcastLobby();
      }
      return;
    }
    if (g.tick % SNAP_EVERY !== 0 && !g.syncAll) return;
    for (const seat of this.humans) {
      const p = g.players.get(seat.id);
      if (g.syncAll || (p && p.needSync)) seat.client.send(g.sync(seat.id));
      const size = seat.client.send(g.snapshot(seat.id));
      if (size) { this.stats.bytes += size; this.stats.msgs++; }
    }
    g.flush();
  }
}

const BOT_NAMES = ['Dusty', 'Pickles', 'Marge', 'Old Tom', 'Clementine', 'Rusty', 'Biscuit', 'Hank', 'Juniper', 'Slim'];

export function makeRoomCode(existing) {
  const A = 'ABCDEFGHJKLMNPQRSTUVWXYZ';
  for (;;) {
    let c = '';
    for (let i = 0; i < 4; i++) c += A[Math.floor(Math.random() * A.length)];
    if (!existing.has(c)) return c;
  }
}
