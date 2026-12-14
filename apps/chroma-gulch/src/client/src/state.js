// The client's picture of the game: latest authoritative data, interpolation buffers for
// everything remote, and prediction for whatever the local player is steering.
import { DT, EGG, MOUNT, BTN } from '../../shared/constants.js';
import { unpackPlayer, unpackVehicle, unpackBird, unpackEgg, unpackBody, PF } from '../../shared/protocol.js';
import { makeBody, stepCharacter, copyBody } from '../../shared/physics/character.js';
import { makeBuggy, stepBuggy, copyBuggy } from '../../shared/physics/buggy.js';
import { makeHorse, stepHorse, copyHorse } from '../../shared/physics/horse.js';
import { makePlane, stepPlane, copyPlane } from '../../shared/physics/plane.js';
import { lerp, lerpAngle, quatSlerp, clamp } from '../../shared/math.js';

const INTERP_TICKS = 6; // render remote entities 100 ms in the past
const MAX_EXTRAP = 8;
const BUF = 14;

function pushBuf(buf, s) {
  buf.push(s);
  if (buf.length > BUF) buf.shift();
}
/** Find the pair of buffered states around `tick`; returns [a, b, t]. */
function bracket(buf, tick) {
  const n = buf.length;
  if (n === 0) return null;
  if (tick <= buf[0].k) return [buf[0], buf[0], 0];
  for (let i = n - 1; i >= 0; i--) {
    if (buf[i].k <= tick) {
      if (i === n - 1) return [buf[i], buf[i], Math.min(tick - buf[i].k, MAX_EXTRAP)]; // past the end: extrapolate by ticks
      const a = buf[i], b = buf[i + 1];
      return [a, b, (tick - a.k) / (b.k - a.k)];
    }
  }
  return [buf[0], buf[0], 0];
}

export class ClientState {
  constructor(world) {
    this.world = world;
    this.myId = null;
    this.you = { role: 'tongue', team: 'posse', cuckoo: 0 };
    this.roster = new Map();
    this.g = { ph: 'lobby', sub: '', t: 0, st: 0, day: 0, ts: 1, nest: null, crate: [0, 0, 0, 0], s: {} };
    this.me = null;
    this.rules = {};
    this.players = new Map();
    this.vehicles = new Map();
    this.birds = new Map();
    this.eggs = new Map();
    this.events = [];
    this.latestTick = 0;
    this.clock = 0; // smoothed estimate of the server tick
    this.gotSnap = false;
    // prediction
    this.body = makeBody(0, 0, world);
    this.prevBody = makeBody(0, 0, world);
    this.pending = [];
    this.seq = 0;
    this.err = [0, 0, 0]; // visual error being blended away
    this.buggy = makeBuggy(0, 0, 0, world);
    this.prevBuggy = makeBuggy(0, 0, 0, world);
    this.driving = false;
    // whichever mount the local player has the reins of: 0, or MOUNT.BUGGY / HORSE / PLANE
    this.steering = 0;
    this.horse = makeHorse(0, 0, 0, world);
    this.prevHorse = makeHorse(0, 0, 0, world);
    this.plane = makePlane(0, 0, 0, world);
    this.prevPlane = makePlane(0, 0, 0, world);
    this.mods = { speed: 1, carry: 0, frozen: false, noJump: false };
    this.aimMode = false;
    this.lobby = null;
    this.result = null;
  }

  /** Forget everything about the session (leaving a room). */
  reset() {
    this.myId = null; this.you = { role: 'tongue', team: 'posse', cuckoo: 0 };
    this.roster.clear(); this.players.clear(); this.vehicles.clear(); this.birds.clear(); this.eggs.clear();
    this.g = { ph: 'lobby', sub: '', t: 0, st: 0, day: 0, ts: 1, nest: null, crate: [0, 0, 0, 0], s: {} };
    this.me = null; this.rules = {}; this.events = []; this.pending = []; this.seq = 0;
    this.latestTick = 0; this.clock = 0; this.gotSnap = false; this.driving = false; this.steering = 0; this.mounted = 0; this.wasMounted = false;
    this.err[0] = this.err[1] = this.err[2] = 0; this.lobby = null; this.result = null; this.photos = new Set(); this.aimMode = false;
  }

  /**
   * The ride is over and the posse is back in the lobby. Nothing of the old session is left
   * standing - no snapshot will come to clear it away - but the saddle, the roster and the
   * result are kept. Returns whether there was anything to clear.
   */
  endSession() {
    if (this.g.ph === 'lobby' && !this.players.size && !this.vehicles.size && !this.birds.size && !this.eggs.size) return false;
    this.players.clear(); this.vehicles.clear(); this.birds.clear(); this.eggs.clear();
    this.g = { ph: 'lobby', sub: '', t: 0, st: 0, day: 0, ts: 1, nest: null, crate: [0, 0, 0, 0], s: {} };
    this.me = null; this.pending = []; this.gotSnap = false;
    this.driving = false; this.steering = 0; this.mounted = 0; this.wasMounted = false;
    this.err[0] = this.err[1] = this.err[2] = 0; this.aimMode = false;
    return true;
  }

  // --- authoritative data in ---------------------------------------------------
  applySync(m) {
    if (m.id) this.myId = m.id;
    if (m.you) this.you = m.you;
    this.rules = m.rules || this.rules;
    this.modLabels = m.mods || [];
    this.visited = m.visited || [];
    this.result = m.result || null;
    this.photos = new Set(m.photos || []);
    this._roster(m.roster);
    this.eggs.clear();
    for (const a of m.eggs) { const e = unpackEgg(a, { buf: [] }); this.eggs.set(e.id, e); }
    this.events.push({ e: 'synced' });
  }
  _roster(list) {
    if (!list) return;
    this.roster.clear();
    for (const r of list) this.roster.set(r.id, r);
    // a vote at the fire can change which side we ride with; the roster carries it
    const mine = this.roster.get(this.myId);
    if (mine) { this.you.team = mine.team; this.you.role = mine.role; }
    for (const id of [...this.players.keys()]) if (!this.roster.has(id)) this.players.delete(id);
  }
  applySnapshot(m) {
    const k = m.k;
    if (k <= this.latestTick && this.gotSnap && this.latestTick - k < 600) return; // stale
    this.latestTick = k;
    if (!this.gotSnap || Math.abs(k - this.clock) > 40) this.clock = k;
    this.gotSnap = true;
    this.g = m.g;
    if (m.r) this._roster(m.r);
    const seen = this._seen || (this._seen = new Set());
    seen.clear();
    for (const a of m.p) {
      let p = this.players.get(a[0]);
      if (!p) { p = { id: a[0], buf: [], cur: null }; this.players.set(p.id, p); }
      const s = unpackPlayer(a, { k });
      p.last = s;
      // a chameleon the server will not show us (we ride with the gang and its paint is good): no trail to follow
      if (s.flags & PF.UNSEEN) { p.buf.length = 0; p.unseen = true; continue; }
      p.unseen = false;
      pushBuf(p.buf, s);
    }
    for (const a of m.v) {
      let v = this.vehicles.get(a[0]);
      if (!v) { v = { id: a[0], kind: a[1], buf: [] }; this.vehicles.set(v.id, v); }
      const s = unpackVehicle(a, { k });
      v.last = s;
      pushBuf(v.buf, s);
      seen.add('v' + v.id);
    }
    for (const id of [...this.vehicles.keys()]) if (!seen.has('v' + id)) this.vehicles.delete(id);
    for (const a of m.b) {
      let b = this.birds.get(a[0]);
      if (!b) { b = { id: a[0], buf: [], born: performance.now() }; this.birds.set(b.id, b); }
      const s = unpackBird(a, { k });
      b.last = s; b.kind = s.kind;
      pushBuf(b.buf, s);
      seen.add(b.id);
    }
    for (const id of [...this.birds.keys()]) if (!seen.has(id)) this.birds.delete(id);
    if (m.e) {
      for (const a of m.e) {
        let e = this.eggs.get(a[0]);
        if (!e) { e = { id: a[0], buf: [] }; this.eggs.set(e.id, e); }
        const prev = e.state;
        unpackEgg(a, e);
        if (e.state === EGG.LOOSE) pushBuf(e.buf, { k, x: e.x, y: e.y, z: e.z }); else e.buf.length = 0;
        e.changed = prev !== e.state;
      }
    }
    if (m.ev) for (const ev of m.ev) this.events.push(ev);
    if (m.me) this._reconcile(m.me);
  }

  _reconcile(me) {
    this.me = me;
    const m = me.m;
    this.mods.speed = m[0]; this.mods.carry = m[1]; this.mods.frozen = !!m[2]; this.mods.noJump = m[1] > 0;
    // drop acknowledged inputs
    const pend = this.pending;
    let i = 0;
    while (i < pend.length && pend[i].s <= me.a) i++;
    if (i) pend.splice(0, i);
    const mine = this.players.get(this.myId);
    const mount = mine && mine.last ? mine.last.mountKind : 0;
    const seat = mine && mine.last ? mine.last.seat : 0;
    const steering = seat === 0 && me.vs && (mount === MOUNT.BUGGY || mount === MOUNT.HORSE || mount === MOUNT.PLANE) ? mount : 0;
    const driving = steering === MOUNT.BUGGY;
    const dt = DT * (this.g.ts || 1);
    const same = steering === this.steering;
    if (driving) {
      const b = this.buggy, vs = me.vs;
      const ox = b.p[0], oy = b.p[1], oz = b.p[2];
      b.p[0] = vs.p[0]; b.p[1] = vs.p[1]; b.p[2] = vs.p[2];
      b.q[0] = vs.q[0]; b.q[1] = vs.q[1]; b.q[2] = vs.q[2]; b.q[3] = vs.q[3];
      b.v[0] = vs.v[0]; b.v[1] = vs.v[1]; b.v[2] = vs.v[2];
      b.w[0] = vs.w[0]; b.w[1] = vs.w[1]; b.w[2] = vs.w[2];
      b.steer = vs.st; for (let j = 0; j < 4; j++) b.comp[j] = vs.c[j];
      for (const p of pend) stepBuggy(b, driveInput(p), dt, this.world, this.rules);
      if (same) this._absorb(ox - b.p[0], oy - b.p[1], oz - b.p[2]);
      else { copyBuggy(this.prevBuggy, b); this._zeroErr(); }
    } else if (steering === MOUNT.HORSE) {
      const h = this.horse, vs = me.vs;
      const ox = h.p[0], oy = h.p[1], oz = h.p[2];
      setPQV(h, vs); h.yaw = vs.yaw; h.speed = vs.sp;
      for (const p of pend) stepHorse(h, horseInput(p), dt, this.world);
      if (same) this._absorb(ox - h.p[0], oy - h.p[1], oz - h.p[2]);
      else { copyHorse(this.prevHorse, h); this._zeroErr(); }
    } else if (steering === MOUNT.PLANE) {
      const pl = this.plane, vs = me.vs;
      const ox = pl.p[0], oy = pl.p[1], oz = pl.p[2];
      setPQV(pl, vs); pl.yaw = vs.yaw; pl.pitch = vs.pi; pl.bank = vs.bk; pl.speed = vs.sp; pl.thr = vs.th; pl.air = !!vs.air; pl.crash = vs.cr ? 1 : 0;
      for (const p of pend) stepPlane(pl, planeInput(p), dt, this.world);
      if (same) this._absorb(ox - pl.p[0], oy - pl.p[1], oz - pl.p[2]);
      else { copyPlane(this.prevPlane, pl); this._zeroErr(); }
    } else if (!mount) {
      const b = this.body;
      const ox = b.x, oy = b.y, oz = b.z;
      unpackBody(me.b, b);
      for (const p of pend) stepCharacter(b, this._charInput(p), dt, this.world, this.mods);
      if (me.tp || this.steering || this.wasMounted) { this._zeroErr(); copyBody(this.prevBody, b); }
      else this._absorb(ox - b.x, oy - b.y, oz - b.z);
    } else {
      // passenger: ride along; keep the body roughly in place for when we step off
      unpackBody(me.b, this.body);
      copyBody(this.prevBody, this.body);
      this._zeroErr();
    }
    this.driving = driving;
    this.steering = steering;
    this.wasMounted = !!mount;
    this.mounted = mount;
  }
  _zeroErr() { this.err[0] = this.err[1] = this.err[2] = 0; }
  /** Fold a correction into a visual offset that is blended out, so fixes never pop. */
  _absorb(dx, dy, dz) {
    const e = this.err;
    e[0] += dx; e[1] += dy; e[2] += dz;
    const mag = Math.hypot(e[0], e[1], e[2]);
    if (mag > (this.steering === MOUNT.PLANE ? 9 : 4)) { e[0] = e[1] = e[2] = 0; } // too far off to hide: just snap
  }
  _charInput(p) {
    return { mx: p.mx, mz: p.mz, yaw: this.aimMode ? p.yaw : null, jump: (p.b & BTN.JUMP) !== 0, sprint: (p.b & BTN.SPRINT) !== 0 && !this.mods.carry, sneak: (p.b & BTN.SNEAK) !== 0 };
  }

  // --- prediction -------------------------------------------------------------
  /** Advance the local simulation one tick with this input; returns the message to send. */
  predict(inp) {
    inp.s = ++this.seq;
    this.pending.push(inp);
    if (this.pending.length > 90) this.pending.shift();
    const dt = DT * (this.g.ts || 1);
    if (this.steering === MOUNT.BUGGY) {
      copyBuggy(this.prevBuggy, this.buggy);
      stepBuggy(this.buggy, driveInput(inp), dt, this.world, this.rules);
    } else if (this.steering === MOUNT.HORSE) {
      copyHorse(this.prevHorse, this.horse);
      stepHorse(this.horse, horseInput(inp), dt, this.world);
    } else if (this.steering === MOUNT.PLANE) {
      copyPlane(this.prevPlane, this.plane);
      stepPlane(this.plane, planeInput(inp), dt, this.world);
    } else if (!this.mounted) {
      copyBody(this.prevBody, this.body);
      stepCharacter(this.body, this._charInput(inp), dt, this.world, this.mods);
    }
    // corrections fade out over ~120 ms
    const e = this.err, k = 0.86;
    e[0] *= k; e[1] *= k; e[2] *= k;
    return { t: 'in', s: inp.s, mx: round3(inp.mx), mz: round3(inp.mz), yaw: inp.yaw === null ? null : round3(inp.yaw), b: inp.b, ax: Math.round(inp.ax * 10) / 10, az: Math.round(inp.az * 10) / 10 };
  }

  // --- interpolation ----------------------------------------------------------
  /** Advance the render clock. Call once per frame with real seconds elapsed. */
  advance(dtSec) {
    this.clock += dtSec * 60;
    const lead = this.latestTick - this.clock;
    if (Math.abs(lead) > 40) this.clock = this.latestTick;
    else this.clock += lead * 0.08; // gently track the newest snapshot
    this.renderTick = this.clock - INTERP_TICKS;
  }
  samplePlayer(p, out) {
    const br = bracket(p.buf, this.renderTick);
    if (!br) return null;
    const [a, b, t] = br;
    if (a === b) {
      const ex = t * DT;
      out.x = a.x + a.vx * ex; out.y = a.y; out.z = a.z + a.vz * ex; out.yaw = a.yaw;
    } else {
      // a mount/dismount or teleport is a cut, not a slide
      const jump = Math.abs(b.x - a.x) + Math.abs(b.z - a.z) > 12 || a.mountKind !== b.mountKind;
      const u = jump ? 1 : t;
      out.x = lerp(a.x, b.x, u); out.y = lerp(a.y, b.y, u); out.z = lerp(a.z, b.z, u); out.yaw = lerpAngle(a.yaw, b.yaw, u);
    }
    const s = t > 0.5 ? b : a;
    out.flags = s.flags; out.hp = s.hp; out.paint = s.paint; out.cover = s.cover; out.mountKind = s.mountKind; out.mountId = s.mountId; out.seat = s.seat; out.aim = s.aim;
    out.vx = s.vx; out.vz = s.vz;
    return out;
  }
  sampleVehicle(v, out) {
    const br = bracket(v.buf, this.renderTick);
    if (!br) return null;
    const [a, b, t] = br;
    if (a === b) {
      const ex = t * DT;
      out.p[0] = a.p[0] + a.v[0] * ex; out.p[1] = a.p[1] + a.v[1] * ex; out.p[2] = a.p[2] + a.v[2] * ex;
      out.q[0] = a.q[0]; out.q[1] = a.q[1]; out.q[2] = a.q[2]; out.q[3] = a.q[3];
    } else {
      const jump = Math.abs(b.p[0] - a.p[0]) + Math.abs(b.p[2] - a.p[2]) > 14;
      const u = jump ? 1 : t;
      out.p[0] = lerp(a.p[0], b.p[0], u); out.p[1] = lerp(a.p[1], b.p[1], u); out.p[2] = lerp(a.p[2], b.p[2], u);
      quatSlerp(out.q, a.q, b.q, u);
    }
    const s = t > 0.5 ? b : a;
    out.v = s.v; out.a = s.a; out.b = s.b; out.flags = s.flags; out.seats = s.seats; out.kind = v.kind;
    return out;
  }
  sampleBird(bd, out) {
    const br = bracket(bd.buf, this.renderTick);
    if (!br) return null;
    const [a, b, t] = br;
    const u = a === b ? 0 : t;
    out.x = lerp(a.x, b.x, u); out.y = lerp(a.y, b.y, u); out.z = lerp(a.z, b.z, u);
    out.yaw = lerpAngle(a.yaw, b.yaw, u); out.head = lerpAngle(a.head, b.head, u);
    const s = u > 0.5 ? b : a;
    out.state = s.state; out.alert = lerp(a.alert, b.alert, u); out.hp = s.hp; out.flags = s.flags; out.carry = s.carry; out.sight = s.sight; out.kind = s.kind;
    return out;
  }
  sampleEgg(e, out) {
    const br = bracket(e.buf, this.renderTick);
    if (!br) { out[0] = e.x; out[1] = e.y; out[2] = e.z; return out; }
    const [a, b, t] = br;
    const u = a === b ? 0 : t;
    out[0] = lerp(a.x, b.x, u); out[1] = lerp(a.y, b.y, u); out[2] = lerp(a.z, b.z, u);
    return out;
  }
  /** Local player's rendered position (predicted, sub-tick interpolated, error-smoothed). */
  localPose(alpha, out) {
    const a = this.prevBody, b = this.body, e = this.err;
    out.x = lerp(a.x, b.x, alpha) + e[0]; out.y = lerp(a.y, b.y, alpha) + e[1]; out.z = lerp(a.z, b.z, alpha) + e[2];
    out.yaw = lerpAngle(a.yaw, b.yaw, alpha);
    return out;
  }
  localBuggy(alpha, out) {
    const a = this.prevBuggy, b = this.buggy, e = this.err;
    out.p[0] = lerp(a.p[0], b.p[0], alpha) + e[0]; out.p[1] = lerp(a.p[1], b.p[1], alpha) + e[1]; out.p[2] = lerp(a.p[2], b.p[2], alpha) + e[2];
    quatSlerp(out.q, a.q, b.q, alpha);
    return out;
  }
  /** The mount the local player is steering, predicted. Returns null when not steering `kind`. */
  localVehicle(kind, alpha, out) {
    if (kind !== this.steering) return null;
    const a = kind === MOUNT.BUGGY ? this.prevBuggy : kind === MOUNT.HORSE ? this.prevHorse : this.prevPlane;
    const b = kind === MOUNT.BUGGY ? this.buggy : kind === MOUNT.HORSE ? this.horse : this.plane;
    const e = this.err;
    out.p[0] = lerp(a.p[0], b.p[0], alpha) + e[0]; out.p[1] = lerp(a.p[1], b.p[1], alpha) + e[1]; out.p[2] = lerp(a.p[2], b.p[2], alpha) + e[2];
    quatSlerp(out.q, a.q, b.q, alpha);
    out.s = b;
    return out;
  }
  drainEvents() { const e = this.events; this.events = []; return e; }
  name(id) { const r = this.roster.get(id); return r ? r.name : '???'; }
  get phase() { return this.g.ph; }
}

const round3 = (v) => Math.round(v * 1000) / 1000;
function driveInput(p) { return { throttle: p.mz, steer: -p.mx, brake: (p.b & BTN.JUMP) !== 0 }; }
function horseInput(p) { return { mx: p.mx, mz: p.mz, sprint: (p.b & BTN.SPRINT) !== 0, walk: (p.b & BTN.SNEAK) !== 0 }; }
function planeInput(p) { return { pitch: -p.mz, turn: -p.mx, up: (p.b & BTN.SPRINT) !== 0, down: (p.b & BTN.SNEAK) !== 0, brake: (p.b & BTN.JUMP) !== 0 }; }
function setPQV(s, vs) {
  s.p[0] = vs.p[0]; s.p[1] = vs.p[1]; s.p[2] = vs.p[2];
  s.q[0] = vs.q[0]; s.q[1] = vs.q[1]; s.q[2] = vs.q[2]; s.q[3] = vs.q[3];
  s.v[0] = vs.v[0]; s.v[1] = vs.v[1]; s.v[2] = vs.v[2];
}
export { clamp };
