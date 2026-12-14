// The authoritative game. Pure simulation: no sockets, no DOM, no timers. The server
// steps it at 60 Hz and ships its snapshots; tests step it as fast as the CPU allows;
// the browser can run it in-page for solo play. Clients only ever send intents.
import { getWorld } from '../shared/world.js';
import { Rng } from '../shared/rng.js';
import { PHASE, TEAM, DT, MAX_PLAYERS, ROLES, DAYS, NAME_MAX } from '../shared/constants.js';
import { BASE_RULES, applyModifiers } from '../shared/rules.js';
import * as Players from './players.js';
import * as Eggs from './eggs.js';
import * as Vehicles from './vehicles.js';
import * as Birds from './birds.js';
import * as Cuckoo from './cuckoo.js';
import { MOUNT } from '../shared/constants.js';
import { PHASES } from './phases/index.js';
import { buildSnapshot, buildSync, buildPublic } from './snapshot.js';

export class Game {
  constructor(opts = {}) {
    this.world = opts.world || getWorld();
    this.seed = opts.seed ?? 1;
    this.rng = new Rng(this.seed);
    this.opts = { fillBots: true, minPlayers: 4, fast: false, ...opts };
    this.tick = 0;
    this.time = 0;
    this.timeScale = 1;
    this.phase = PHASE.LOBBY;
    this.sub = '';
    this.phaseT = 0; // seconds since the phase began
    this.subT = 0;
    this.day = 0;
    this.players = new Map();
    this.order = []; // join order, stable
    this.eggs = new Map();
    this.nextEggId = 1;
    this.eggDirty = new Set();
    this.birds = [];
    this.nextBirdId = 1;
    this.vehicles = [];
    this.projectiles = [];
    this.modifiers = [];
    this.rules = applyModifiers(BASE_RULES, []);
    this.events = [];
    this.nest = null; // the nest being raided today
    this.visited = []; // nest ids already raided
    this.crate = Eggs.makeCrate();
    this.state = {}; // phase-owned public state, replicated as-is
    this.priv = {}; // phase-owned private state, never replicated wholesale
    this.result = null;
    this.interactors = [];
    this.botThink = null; // installed by bots.js
    this.slowT = 0; // real seconds of slow motion left (Quick Draw)
    this.pending = [];
    this.buggyLocked = false;
    this.usedPolls = [];
    this.log = []; // notable moments, for the results screen and for tests
    this._publicCache = null;
    Eggs.install(this);
    Vehicles.install(this);
    Cuckoo.install(this);
  }

  // --- roster ---------------------------------------------------------------
  addPlayer({ id, name, role, bot = false }) {
    if (this.players.size >= MAX_PLAYERS) return null;
    const taken = new Set([...this.players.values()].map((p) => p.role));
    const pick = ROLES.find((r) => !taken.has(r)) || ROLES[this.players.size % ROLES.length];
    const p = Players.createPlayer(this, { id, name: String(name || 'Stranger').slice(0, NAME_MAX), role: ROLES.includes(role) ? role : pick, bot });
    this.players.set(id, p);
    this.order.push(id);
    this.rosterDirty = true;
    if (this.phase !== PHASE.LOBBY) Players.joinMidGame(this, p);
    return p;
  }
  removePlayer(id) {
    const p = this.players.get(id);
    if (!p) return;
    if (this.phase === PHASE.LOBBY) {
      this.players.delete(id);
      this.order = this.order.filter((x) => x !== id);
    } else {
      // mid-session a seat is never vacated: the autopilot keeps the posse whole
      p.connected = false;
      p.autopilot = true;
    }
    this.rosterDirty = true;
  }
  setConnected(id, connected) {
    const p = this.players.get(id);
    if (!p) return;
    p.connected = connected;
    p.autopilot = !connected && !p.bot && this.phase !== PHASE.LOBBY;
    if (connected) { p.inputs.length = 0; p.needSync = true; }
    this.rosterDirty = true;
  }
  list() { return this.order.map((id) => this.players.get(id)); }
  /** Chameleons still riding with the posse (not voted out). */
  posse() { return this.list().filter((p) => p.team === TEAM.POSSE); }
  roster() {
    return this.list().map((p) => ({ id: p.id, name: p.name, role: p.role, team: p.team, bot: p.bot, on: p.connected, ready: p.ready, host: p.host }));
  }

  // --- intents ---------------------------------------------------------------
  handleInput(id, msg) {
    const p = this.players.get(id);
    if (!p || typeof msg !== 'object') return;
    Players.queueInput(p, msg);
  }
  handleAction(id, msg) {
    const p = this.players.get(id);
    if (!p || !msg || typeof msg.a !== 'string') return false;
    const fn = GLOBAL_ACTIONS[msg.a] || (PHASES[this.phase].actions && PHASES[this.phase].actions[msg.a]);
    if (!fn) return false;
    return fn(this, p, msg) !== false;
  }

  // --- flow ------------------------------------------------------------------
  canStart() { return this.phase === PHASE.LOBBY && (this.players.size >= this.opts.minPlayers || this.opts.fillBots); }
  start() {
    if (this.phase !== PHASE.LOBBY) return false;
    if (this.opts.fillBots) {
      let n = 1;
      while (this.players.size < this.opts.minPlayers) {
        const id = `bot${n++}`;
        if (!this.players.has(id)) this.addPlayer({ id, name: BOT_NAMES[(n + this.seed) % BOT_NAMES.length], bot: true });
      }
    }
    if (this.players.size < this.opts.minPlayers) return false;
    this.day = 1;
    this.visited = [];
    this.modifiers = [];
    this.result = null;
    this.log = [];
    this.priv = {};
    this.usedPolls = [];
    this.pending = [];
    this.slowT = 0; this.timeScale = 1;
    this.buggyLocked = false;
    this.birds.length = 0; this.projectiles.length = 0;
    this.rules = applyModifiers(BASE_RULES, []);
    Players.assignCuckoo(this);
    Eggs.resetAll(this);
    Vehicles.resetAll(this);
    for (const p of this.players.values()) Players.resetForSession(this, p);
    Eggs.seedCrate(this, this.rules.startEggs);
    this.setPhase(PHASE.INTRO);
    return true;
  }
  setPhase(phase, sub = '') {
    const prev = PHASES[this.phase];
    if (prev && prev.exit) prev.exit(this);
    this.phase = phase;
    this.sub = sub;
    this.phaseT = 0;
    this.subT = 0;
    this.state = {};
    this.syncAll = true; // every client gets a full egg/roster resync at a phase boundary
    this.emit('phase', { phase, day: this.day });
    const next = PHASES[phase];
    if (next.enter) next.enter(this);
  }
  setSub(sub) { this.sub = sub; this.subT = 0; this.emit('sub', { sub }); }
  /** Rebuild the day's rules from the active modifiers. */
  refreshRules() { this.rules = applyModifiers(BASE_RULES, this.modifiers); }
  nextDay() {
    this.day++;
    this.nest = null;
    for (const p of this.players.values()) Players.resetForDay(this, p);
  }
  endSession(result) {
    this.result = result;
    this.setPhase(PHASE.ENDING);
  }
  backToLobby() {
    const prev = PHASES[this.phase];
    if (prev && prev.exit) prev.exit(this);
    this.phase = PHASE.LOBBY; this.sub = ''; this.phaseT = 0; this.day = 0;
    this.birds.length = 0; this.projectiles.length = 0; this.slowT = 0; this.timeScale = 1; this.buggyLocked = false;
    for (const id of [...this.order]) {
      const p = this.players.get(id);
      if (p.bot || (!p.connected && !p.bot)) { this.players.delete(id); this.order = this.order.filter((x) => x !== id); } else { p.ready = false; p.team = TEAM.POSSE; p.cuckoo = false; }
    }
    this.rosterDirty = true; this.syncAll = true;
    this.emit('phase', { phase: PHASE.LOBBY, day: 0 });
  }

  step(dt = DT) {
    if (this.slowT > 0) { this.slowT -= dt; this.timeScale = 0.35; } else this.timeScale = 1;
    const sdt = dt * this.timeScale;
    this.tick++;
    this.time += sdt;
    this.phaseT += sdt;
    this.subT += sdt;
    this.sdt = sdt;
    if (this.botThink) this.botThink(this, dt);
    const ph = PHASES[this.phase];
    if (ph.update) ph.update(this, sdt, dt);
    this._publicCache = null;
  }

  // --- output ----------------------------------------------------------------
  emit(type, data = {}, opts = null) {
    const ev = { e: type, ...data };
    if (opts) { if (opts.to !== undefined) ev._to = opts.to; if (opts.not !== undefined) ev._not = opts.not; }
    this.events.push(ev);
    return ev;
  }
  note(text, kind = 'info') { this.log.push({ t: Math.round(this.time), day: this.day, kind, text }); }
  /** Per-client snapshot. Private data for `id` only; nobody else's secrets. */
  snapshot(id) {
    if (!this._publicCache) this._publicCache = buildPublic(this);
    return buildSnapshot(this, this.players.get(id), this._publicCache);
  }
  sync(id) { return buildSync(this, this.players.get(id)); }
  /** Call after snapshots for a tick have been built for every client. */
  flush() {
    this.events.length = 0;
    this.eggDirty.clear();
    this.syncAll = false;
    this.rosterDirty = false;
    for (const p of this.players.values()) p.needSync = false;
  }
}

const BOT_NAMES = ['Dusty', 'Pickles', 'Marge', 'Old Tom', 'Clementine', 'Rusty', 'Biscuit', 'Hank', 'Juniper', 'Slim'];

/** Actions valid in any phase. Each validates everything; the client is never trusted. */
const GLOBAL_ACTIONS = {
  chat(g, p, m) {
    if (typeof m.text !== 'string') return false;
    const text = m.text.replace(/[\u0000-\u001f]/g, ' ').trim().slice(0, 140);
    if (!text || g.time - (p.lastChat || -9) < 0.4) return false;
    p.lastChat = g.time;
    g.emit('chat', { id: p.id, text });
  },
  emote(g, p, m) {
    const k = String(m.k || '');
    if (!Players.EMOTES.includes(k) || g.time - (p.lastEmote || -9) < 0.6) return false;
    p.lastEmote = g.time;
    g.emit('emote', { id: p.id, k });
  },
  /** Pull the driver or pilot out of a stopped vehicle. */
  haul(g, p) { return Vehicles.haulOut(g, p); },
  /**
   * The buggy's horn. Everyone hears who is at the wheel - and so does a nest: near one, the
   * birds turn to look. A way to draw eyes off a friend, or an "accident" to argue about later.
   */
  horn(g, p) {
    if (!p.mount || p.mount.seat !== 0 || g.time - (p.lastHorn || -9) < 0.45) return false;
    const v = g.vehicles.find((x) => x.id === p.mount.id);
    if (!v || v.kind !== MOUNT.BUGGY) return false;
    p.lastHorn = g.time;
    const x = v.s.p[0], z = v.s.p[2];
    if ((g.phase === PHASE.RAID || g.phase === PHASE.BOSS) && g.sub === 'sneak') Birds.rouse(g, x, z, 48, 6);
    g.emit('horn', { id: p.id, x: Math.round(x), z: Math.round(z) });
  },
  ping(g, p, m) {
    if (g.time - (p.lastPing || -9) < 1.2 || !Number.isFinite(m.x) || !Number.isFinite(m.z)) return false;
    p.lastPing = g.time;
    g.emit('ping', { id: p.id, x: Math.round(m.x), z: Math.round(m.z), k: String(m.k || 'look').slice(0, 8) });
  },
};

export { DAYS };
