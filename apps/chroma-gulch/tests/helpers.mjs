// Shared test rig. Tests drive the real simulation: nothing here stubs a game system.
//
// A "puppet" is a player flagged as a bot in a Game with no bot AI installed, so its input is
// exactly what the test sets on it and nothing else touches it.
import { Game } from '../src/sim/Game.js';
import { installBots } from '../src/sim/bots.js';
import * as Players from '../src/sim/players.js';
import { PHASE, DT, EGG } from '../src/shared/constants.js';
import { buggyYaw } from '../src/shared/physics/buggy.js';

export const ROLE_ORDER = ['tongue', 'tail', 'eyes', 'scales'];

/** A game of `n` puppets named p1..pn. `opts` goes to the Game (seed, forceCuckoo, noCuckoo...). */
export function puppetGame(n = 5, opts = {}) {
  const g = new Game({ seed: 7, debug: true, fillBots: false, minPlayers: Math.min(n, 4), ...opts });
  for (let i = 0; i < n; i++) g.addPlayer({ id: `p${i + 1}`, name: `P${i + 1}`, role: (opts.roles || ROLE_ORDER)[i % 4], bot: true });
  return g;
}
/** A game played end to end by the bot AI. */
export function botGame(n = 5, opts = {}) {
  const g = new Game({ seed: 1, debug: false, fillBots: true, minPlayers: n, ...opts });
  installBots(g);
  return g;
}

export const P = (g, i) => g.players.get(`p${i}`);
export function step(g, secs = DT) { const n = Math.max(1, Math.round(secs / DT)); for (let i = 0; i < n; i++) g.step(); }
/** Step until `pred(g)` holds; returns whether it did within `maxSecs`. */
export function until(g, pred, maxSecs = 60) {
  const n = Math.round(maxSecs / DT);
  for (let i = 0; i < n; i++) { if (pred(g)) return true; g.step(); }
  return !!pred(g);
}
export const dbg = (g, cmd, data = {}, id = g.order[0]) => g.handleAction(id, { a: 'dbg', cmd, ...data });
export const act = (g, id, a, data = {}) => g.handleAction(id, { a, ...data });
export const events = (g, type) => g.events.filter((e) => e.e === type);
/** Set a puppet's held input. Buttons are a bitmask of BTN. */
export function input(p, { b = 0, mx = 0, mz = 0, yaw = null, ax = 0, az = 0 } = {}) { p.inp = { s: 0, mx, mz, yaw, b, ax, az }; }
export const place = (g, p, x, z, yaw) => Players.placeAt(g, p, x, z, yaw);
/** Behind the buggy's tailgate, facing the crate: where the lid opens from. `side` slides along it. */
export function standAtCrate(g, p, side = 0) {
  const s = g.buggy.s, yaw = buggyYaw(s), back = 2.3;
  place(g, p, s.p[0] - Math.sin(yaw) * back + Math.cos(yaw) * side, s.p[2] - Math.cos(yaw) * back - Math.sin(yaw) * side, yaw);
}
/** Put a player `dist` metres from the buggy, off to its left, out of the way. */
export function standOff(g, p, dist, along = 0) {
  const s = g.buggy.s, yaw = buggyYaw(s);
  place(g, p, s.p[0] - Math.cos(yaw) * dist + Math.sin(yaw) * along, s.p[2] + Math.sin(yaw) * dist + Math.cos(yaw) * along);
}

/** Dry ground with nothing solid within `r` of it. */
export function openSpot(g, x, z, r = 0.6) {
  if (g.world.waterDepthAt(x, z) > 0) return false;
  const pos = g.world.resolveCircle({ x, z }, r);
  return Math.hypot(pos.x - x, pos.z - z) < 0.01;
}
/**
 * Two open spots in today's nest, `dist` apart, with a clear line between them - or, with
 * `blocked`, something solid in the way (with `margin`, solid for the whole patch around B).
 * A keeps `clearA` metres from everyone in `avoid` (default: where the posse stands), B `clearB`.
 * Neither is in reeds, which hide a chameleon by themselves. Returns { A, B, yaw } (A looking at B).
 */
export function findLine(g, { dist = 10, blocked = false, margin = 0, avoid = g.list(), clearA = 40, clearB = 20 } = {}) {
  const nest = g.nest, w = g.world;
  const far = (x, z, r) => avoid.every((p) => Math.hypot(p.body.x - x, p.body.z - z) > r);
  for (let r = 0; r < nest.r - 2; r += 3) for (let a = 0; a < 6.28; a += 0.35) {
    const ax = nest.x + Math.sin(a) * r, az = nest.z + Math.cos(a) * r;
    if (!openSpot(g, ax, az) || !far(ax, az, clearA)) continue;
    for (let t = 0; t < 6.28; t += 0.3) {
      const bx = ax + Math.sin(t) * dist, bz = az + Math.cos(t) * dist;
      if (!openSpot(g, bx, bz) || !far(bx, bz, clearB)) continue;
      if (Math.hypot(bx - nest.x, bz - nest.z) > nest.r - 1) continue;
      if (w.sightBlocked(ax, az, bx, bz) !== blocked) continue;
      let solid = true;
      for (let k = 0; k < 8 && solid; k++) solid = !margin || w.sightBlocked(ax, az, bx + Math.sin(k * 0.785) * margin, bz + Math.cos(k * 0.785) * margin);
      if (!solid) continue;
      let reeds = false;
      w.colliderHash.query(bx, bz, 0.1, (c) => { if (c.ghost) reeds = true; });
      w.colliderHash.query(ax, az, 0.1, (c) => { if (c.ghost) reeds = true; });
      if (reeds) continue;
      return { A: { x: ax, z: az }, B: { x: bx, z: bz }, yaw: Math.atan2(bx - ax, bz - az) };
    }
  }
  throw new Error(`no ${blocked ? 'blocked' : 'clear'} ${dist} m line in ${nest.id}`);
}

/** Start the session and stand at the morning of day one (trail, choosing a nest). */
export function toTrail(g) {
  if (g.phase === PHASE.LOBBY) g.start();
  if (g.phase === PHASE.INTRO) dbg(g, 'skip');
  return g;
}
/** ...and on to the stealth raid at `nestId` (default: the first on offer). */
export function toRaid(g, nestId) {
  toTrail(g);
  if (nestId) {
    for (const p of g.posse()) act(g, p.id, 'dest', { nest: nestId });
    until(g, () => g.sub !== 'plan', 30);
  }
  dbg(g, 'skip');
  return g;
}
export function toShowdown(g, nestId) {
  toRaid(g, nestId);
  dbg(g, 'alarm');
  until(g, () => g.phase === PHASE.SHOWDOWN, 10);
  return g;
}
/** Leave the nest quietly with `banked` clutch eggs in the crate, and sit down at the fire (talk). */
export function toCampfire(g, { nestId, banked = 4, stage = 'talk' } = {}) {
  if (g.phase !== PHASE.RAID) toRaid(g, nestId);
  if (banked) dbg(g, 'bank', { n: banked });
  dbg(g, 'skip');
  until(g, () => g.phase === PHASE.CAMPFIRE, 10);
  if (stage !== 'tally') until(g, () => g.sub === stage || g.phase !== PHASE.CAMPFIRE, 120);
  return g;
}
/** Everyone eligible votes `side`, and the night ends. Returns the poll result. */
export function finishCampfire(g, side = 'a') {
  until(g, () => g.sub === 'poll' || g.phase !== PHASE.CAMPFIRE, 200);
  const votes = typeof side === 'function' ? side : () => side;
  for (const p of g.posse()) act(g, p.id, 'poll', { side: votes(p) });
  until(g, () => g.sub === 'result', 40);
  const result = g.state.result;
  until(g, () => g.phase !== PHASE.CAMPFIRE, 30);
  return result;
}

/** Every structural invariant of the egg system. Throws with a description of the first one broken. */
export function checkEggs(g) {
  const fail = (m) => { throw new Error(`egg invariant: ${m} (phase ${g.phase}/${g.sub}, t=${g.time.toFixed(2)})`); };
  let inCrate = 0;
  for (const e of g.eggs.values()) {
    if (e.state < EGG.NEST || e.state > EGG.DELIVERED) fail(`egg ${e.id} has no state`);
    if (e.hp < 0 || e.hp > 3) fail(`egg ${e.id} hp ${e.hp}`);
    if ((e.state === EGG.SMASHED) !== (e.hp <= 0)) fail(`egg ${e.id} state ${e.state} with hp ${e.hp}`);
    if (e.state === EGG.CRATE) { inCrate++; if (g.crate.slots[e.slot] !== e.id) fail(`egg ${e.id} is not in the crate slot it claims`); }
    if (e.state === EGG.HOARD && g.hoard[e.slot] !== e.id) fail(`egg ${e.id} is not in the hoard slot it claims`);
    if (e.state === EGG.CARRIED) {
      if (e.holderBird) { const b = g.birds.find((x) => x.id === e.holder); if (!b || b.carry !== e.id) fail(`egg ${e.id} carried by a bird that is not holding it`); }
      else { const p = g.players.get(e.holder); if (!p || !p.carry.includes(e.id)) fail(`egg ${e.id} carried by a player that is not holding it`); }
    }
    if (e.kind === 1 && e.state === EGG.CRATE) fail('the Golden Egg is in the crate');
  }
  if (inCrate !== g.crate.count) fail(`crate count ${g.crate.count} but ${inCrate} eggs are in it`);
  if (g.crate.slots.filter((x) => x).length !== g.crate.count) fail('crate slots disagree with the crate count');
  for (const id of g.crate.slots) if (id && (!g.eggs.has(id) || g.eggs.get(id).state !== EGG.CRATE)) fail(`crate slot holds ${id}, which is not a crated egg`);
  for (const p of g.players.values()) {
    for (const id of p.carry) { const e = g.eggs.get(id); if (!e || e.state !== EGG.CARRIED || e.holder !== p.id || e.holderBird) fail(`${p.id} holds ${id}, which does not agree`); }
    if (new Set(p.carry).size !== p.carry.length) fail(`${p.id} holds the same egg twice`);
  }
  for (const b of g.birds) if (b.carry) { const e = g.eggs.get(b.carry); if (!e || e.state !== EGG.CARRIED || !e.holderBird || e.holder !== b.id) fail(`bird ${b.id} holds ${b.carry}, which does not agree`); }
}
export { Players, PHASE, DT, EGG };
