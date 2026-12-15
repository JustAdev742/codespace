// A room: one lobby + one Game + the clients attached to it. Transport-agnostic - a client
// is anything with send(obj). The Node server attaches WebSockets; the browser's solo mode
// attaches itself directly.
import { Game } from '../sim/Game.js';
import { installBots } from '../sim/bots.js';
import { DT, SNAP_EVERY, PHASE, MAX_PLAYERS, PROTOCOL, ROLES, NAME_MAX } from '../shared/constants.js';
import { plainMessage, text } from '../shared/protocol.js';

const now = () => (typeof performance !== 'undefined' ? performance.now() : Date.now());
let nextId = 1;
/** A seat's token is the only thing that proves a returning client owns it: 128 bits from the system's generator. */
const token = () => Array.from(crypto.getRandomValues(new Uint32Array(4)), (n) => n.toString(16).padStart(8, '0')).join('');
const cleanName = (v) => text(v).replace(/[\u0000-\u001f<>]/g, '').trim().slice(0, NAME_MAX);
/** Ticks in a row that may fail before a session is given up on (half a second). */
const FAULT_LIMIT = 30;

export class Room {
  constructor(code, opts = {}) {
    this.code = code;
    this.opts = { bots: 0, fillBots: true, debug: false, ...opts };
    this.seats = new Map(); // playerId -> { id, token, client, name }
    this.hostId = null;
    this.emptySince = now();
    this.lobbySince = now(); // when the posse last came (back) to the lobby
    this.acc = 0;
    this.last = now();
    this.timer = null;
    this.runs = 0; // each start() counts one; a wake-up from an earlier one finds the count moved on
    this.stats = { ticks: 0, stepMs: 0, maxStepMs: 0, maxStepIn: '', slow: 0, bytes: 0, msgs: 0, faults: 0 }; // slow: steps over 50 ms
    this.faults = 0; // failed ticks in a row
    this.notice = ''; // a line for the lobby, when the room has something to explain
    this._newGame();
  }
  _newGame() {
    this.game = new Game({ seed: (Math.random() * 0x7fffffff) | 0, fillBots: this.opts.fillBots, debug: this.opts.debug, ...this.opts.game });
    installBots(this.game);
  }
  get humans() { return [...this.seats.values()].filter((s) => s.client); }
  /** Whether a seat here is held by this token: a rider who was here, coming back. */
  holds(tok) { if (typeof tok !== 'string' || !tok) return false; for (const s of this.seats.values()) if (s.token === tok) return true; return false; }

  // --- joining ---------------------------------------------------------------
  /** @returns {{ok:true, seat}|{ok:false, why, error}} `why` is a word the client can act on */
  join(client, hello) {
    const g = this.game;
    const name = cleanName(hello?.name) || 'Stranger';
    const tok = typeof hello?.token === 'string' ? hello.token : '';
    // returning player?
    if (tok) {
      for (const seat of this.seats.values()) {
        if (seat.token !== tok) continue;
        if (seat.client && seat.client !== client) {
          // said in words before the line is let go: a proxy may lose the close, and a window that
          // thinks its line merely dropped comes back for the saddle (a tug of war between two)
          seat.client.send({ t: 'error', why: 'replaced', error: 'You took this saddle up in another window, so this one has let go of it.' });
          seat.client.close?.('replaced');
        }
        if (!g.players.has(seat.id)) { this.seats.delete(seat.id); break; } // the game let this rider go: come in as a new arrival
        seat.client = client;
        g.setConnected(seat.id, true);
        this._ensureHost();
        this._welcome(seat, true);
        this.broadcastLobby();
        return { ok: true, seat };
      }
    }
    let id;
    if (g.phase === PHASE.LOBBY) {
      if (g.players.size >= MAX_PLAYERS) return { ok: false, why: 'posse-full', error: 'This posse is full (8 riders).' };
      id = 'h' + nextId++;
      g.addPlayer({ id, name });
    } else {
      // a session in progress: a newcomer takes over a bot's saddle
      const bot = g.list().find((p) => p.bot);
      if (!bot) return { ok: false, why: 'ridden', error: 'That posse has already ridden out. Ask them for the next session.' };
      id = bot.id;
      bot.bot = false; bot.fill = false; bot.name = name; bot.autopilot = false;
      g.setConnected(id, true);
    }
    const seat = { id, token: token(), client, name };
    this.seats.set(id, seat);
    this._ensureHost();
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
  /** The reins are always with somebody who is here: whoever has them, or the longest-seated rider. */
  _ensureHost() {
    const here = this.seats.get(this.hostId)?.client ? this.hostId : this.humans[0]?.id ?? null;
    this._setHost(here);
  }
  leave(client) {
    for (const seat of this.seats.values()) {
      if (seat.client !== client) continue;
      seat.client = null;
      const g = this.game;
      if (g.phase === PHASE.LOBBY) { g.removePlayer(seat.id); this.seats.delete(seat.id); } else g.setConnected(seat.id, false);
      this._ensureHost();
      if (!this.humans.length) this.emptySince = now();
      this.broadcastLobby();
      return;
    }
  }
  /**
   * Back in the lobby the game keeps the riders who are still connected and the bots the host
   * invited: the bots that filled empty saddles go home, and so do the empty chairs. The seats
   * have to agree with it, or a token would lead to a rider who no longer exists.
   */
  _reconcile() {
    const g = this.game;
    for (const seat of [...this.seats.values()]) {
      if (g.players.has(seat.id)) continue;
      // somebody is still at this seat: give them their rider back. Nobody is: strike it.
      if (seat.client && g.phase === PHASE.LOBBY && g.addPlayer({ id: seat.id, name: seat.name })) continue;
      if (seat.client) { seat.client.send({ t: 'error', why: 'unseated', error: 'The posse rode on without you. Join again with the same code.' }); seat.client.close?.('unseated'); }
      this.seats.delete(seat.id);
    }
    this._ensureHost();
    if (!this.humans.length && !this.emptySince) this.emptySince = now();
  }

  // --- messages ---------------------------------------------------------------
  onMessage(client, m) {
    if (!plainMessage(m)) return;
    const seat = [...this.seats.values()].find((s) => s.client === client);
    if (!seat) return;
    const g = this.game;
    switch (m.t) {
      case 'in': g.handleInput(seat.id, m); break;
      // nothing in the lobby is an action: the game's clock is stopped there and nothing it emitted would be heard
      case 'act': if (g.phase !== PHASE.LOBBY) g.handleAction(seat.id, m); break;
      case 'ping': client.send({ t: 'pong', c: Number.isFinite(m.c) ? m.c : 0, k: g.tick }); break;
      case 'lobby': this._lobby(seat, m); break;
      default: break;
    }
  }
  _lobby(seat, m) {
    const g = this.game, host = seat.id === this.hostId;
    if (g.phase !== PHASE.LOBBY) return;
    const p = g.players.get(seat.id);
    if (!p) { this._reconcile(); this.broadcastLobby(); return; }
    switch (m.a) {
      case 'role': if (!ROLES.includes(m.role)) return; p.role = m.role; break;
      case 'ready': p.ready = !!m.on; break;
      case 'name': { const n = cleanName(m.name); if (!n) return; p.name = n; seat.name = n; break; }
      case 'bots': if (!host || !Number.isFinite(m.n)) return; this._setBots(Math.trunc(m.n)); break;
      case 'start':
        if (!host || !g.canStart()) return;
        this.notice = '';
        g.start();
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
    const st = { t: 'lobby', room: this.code, host: this.hostId, players: g.roster(), phase: g.phase, canStart: g.canStart(), min: g.opts.minPlayers, fill: g.opts.fillBots };
    if (this.notice) st.notice = this.notice;
    return st;
  }
  broadcastLobby() { const s = this.lobbyState(); for (const seat of this.humans) seat.client.send(s); }

  // --- ticking ----------------------------------------------------------------
  /**
   * The room wakes when its next step is due, sixty times a second, and not between: on a host that
   * rations the processor in slices, every wake-up spent finding nothing to do is time a step had to
   * wait for. A wake-up that comes late runs the steps that fell due (pump), and the next is timed
   * from what is left over, so the late ones do not add up.
   */
  start() {
    if (this.timer) return;
    this.last = now();
    const run = ++this.runs;
    const wake = () => {
      if (run !== this.runs) return; // stopped, or stopped and started again, since this was set
      try { this.pump(); } finally {
        // even if something in the step threw past its own guard: a room whose clock stopped would hang every rider in it
        if (run === this.runs) {
          this.timer = setTimeout(wake, Math.max(1, DT * 1000 - this.acc));
          if (this.timer.unref) this.timer.unref();
        }
      }
    };
    this.timer = setTimeout(wake, DT * 1000);
    if (this.timer.unref) this.timer.unref();
  }
  stop() { if (this.timer) clearTimeout(this.timer); this.timer = null; this.runs++; }
  pump() {
    const t = now();
    this.acc += Math.min(250, t - this.last);
    this.last = t;
    const stepMs = DT * 1000;
    let n = 0;
    while (this.acc >= stepMs && n < 6) {
      this.acc -= stepMs; n++;
      try { this.tickOnce(); this.faults = 0; } catch (err) { this._fault(err); }
    }
    if (n === 6) this.acc = 0; // fell behind: drop the backlog rather than spiral
  }
  /**
   * A tick threw. That is a bug in the game, and it must cost as little as it can: the tick is
   * dropped, and a session that cannot tick at all is called off and its riders walked back to
   * the lobby with an apology. Without this, one room's bug stopped every room on the server.
   */
  _fault(err) {
    if (++this.stats.faults <= 5) console.error(`[room ${this.code}] tick ${this.game.tick} failed in ${this.game.phase}/${this.game.sub}:`, err);
    if (++this.faults >= FAULT_LIMIT) this.abandon('That ride broke down on the trail and had to be called off. Sorry, partners. Saddle up and go again.');
  }
  /** Call the session off: a new game, the same riders in the same seats, everyone in the lobby. */
  abandon(notice = '') {
    const old = this.game;
    this._newGame();
    const g = this.game;
    g.tick = old.tick + 1000; // clients drop anything older than the last snapshot they saw
    for (const seat of [...this.seats.values()]) {
      if (!seat.client) { this.seats.delete(seat.id); continue; }
      g.addPlayer({ id: seat.id, name: seat.name, role: old.players.get(seat.id)?.role });
    }
    this.faults = 0;
    this.notice = notice;
    this.lobbySince = now();
    this._ensureHost();
    for (const seat of this.humans) seat.client.send(g.sync(seat.id));
    g.flush();
    this.broadcastLobby();
  }
  tickOnce() {
    const g = this.game;
    const wasLobby = g.phase === PHASE.LOBBY;
    if (!wasLobby) {
      const ph = g.phase, sub = g.sub, t0 = now();
      g.step(DT);
      const ms = now() - t0;
      this.stats.ticks++; this.stats.stepMs += ms;
      if (ms > 50) this.stats.slow++;
      if (ms > this.stats.maxStepMs) { this.stats.maxStepMs = ms; this.stats.maxStepIn = sub ? `${ph}/${sub}` : ph; }
    }
    if (g.phase === PHASE.LOBBY) {
      if (!wasLobby || g.syncAll) {
        // session just ended: tell everyone, then reset for the next one
        if (!wasLobby) this.lobbySince = now();
        this._reconcile();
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

/**
 * A posse's code is the only key to it, so it comes from the system's generator like a seat's
 * token, not from Math.random, whose next numbers can be worked out from earlier ones. 24 letters
 * (no I or O, which read as 1 and 0); a byte of 240 or more is skipped, since 256 is not a multiple
 * of 24 and those would make the first letters likelier.
 */
export function makeRoomCode(existing) {
  const A = 'ABCDEFGHJKLMNPQRSTUVWXYZ';
  const bytes = new Uint8Array(16);
  for (;;) {
    crypto.getRandomValues(bytes);
    let c = '';
    for (const b of bytes) if (b < 240 && c.length < 4) c += A[b % 24];
    if (c.length === 4 && !existing.has(c)) return c;
  }
}
