// What each client is told. Public state is built once per tick and shared; the private
// part is built per player. Hidden information (who the Cuckoo is, which eggs are fake,
// the Cuckoo's poll card) only ever leaves through buildMe() for the player it belongs to.
import { packPlayer, packVehicle, packBird, packEgg, packBody, r2, r3, PF } from '../shared/protocol.js';
import { PROTOCOL, MOUNT, TEAM, PHASE } from '../shared/constants.js';
import { WORLD_SEED } from '../shared/world.js';

export function buildPublic(game) {
  const c = game.crate;
  const eggs = [];
  for (const id of game.eggDirty) { const e = game.eggs.get(id); if (e) eggs.push(packEgg(e)); }
  const pub = [], priv = [];
  for (const ev of game.events) (ev._to !== undefined || ev._not !== undefined ? priv : pub).push(ev);
  return {
    players: game.list().map(packPlayer),
    vehicles: game.vehicles.map(packVehicle),
    birds: game.birds.map(packBird),
    eggs,
    events: pub,
    privEvents: priv,
    g: {
      ph: game.phase, sub: game.sub, t: Math.round(game.phaseT * 10) / 10, st: Math.round(game.subT * 10) / 10,
      day: game.day, ts: game.timeScale, nest: game.nest ? game.nest.id : null,
      crate: [c.count, c.straw, r2(Math.min(c.load, 9)), r2(c.stress)],
      s: game.state,
    },
    roster: game.rosterDirty || game.syncAll ? game.roster() : null,
  };
}

function strip(ev) {
  const o = {};
  for (const k in ev) if (k[0] !== '_') o[k] = ev[k];
  return o;
}

/**
 * Camouflage has to work on a player who rides with the gang exactly as it works on the gang's
 * own birds, and that cannot be left to the client: a chameleon that is part of the ground is
 * simply not sent. Same judgement the sentries use (p.vis), same exceptions - an egg cannot be
 * painted, a rider cannot hide - and at arm's length even a perfect coat is a lizard-shaped lump.
 */
const NEAR2 = 4 * 4;
export function concealedFrom(game, viewer, p) {
  if (!viewer || viewer.team !== TEAM.BIRD || p === viewer || p.team === TEAM.BIRD) return false;
  if (p.mount || p.carry.length || p.dazed > 0) return false;
  if (p.hidden > 0) return true; // colour bomb: gone, wherever the fight is
  const stealth = (game.phase === PHASE.RAID || game.phase === PHASE.BOSS) && game.sub === 'sneak';
  if (!stealth || (p.vis ?? 1) > 0.2) return false;
  const dx = p.body.x - viewer.body.x, dz = p.body.z - viewer.body.z;
  return dx * dx + dz * dz > NEAR2;
}
const unseen = (p) => [p.id, 0, 0, 0, 0, 0, 0, PF.UNSEEN, 100, -1, 0, 0, 0, 0, 0];

/**
 * The Cuckoo's coat is a shade wrong, and the rule is that you have to be close to notice.
 * So that is all the wire carries: further off than this, a viewer is sent the coat an honest
 * chameleon would have mixed on the same ground, and no client can pick the Cuckoo out of a
 * snapshot from across the nest.
 */
export const TELL_R = 7;
const PAINT = 9; // index of the paint colour in a packed player
function tellHiddenFrom(game, viewer) {
  const ck = game.priv.cuckooId ? game.players.get(game.priv.cuckooId) : null;
  if (!ck || ck === viewer || ck.team !== TEAM.POSSE || !ck.paint || ck.paintPlainInt === ck.paintInt) return null;
  const dx = ck.body.x - viewer.body.x, dz = ck.body.z - viewer.body.z;
  return dx * dx + dz * dz > TELL_R * TELL_R ? ck : null;
}

export function buildSnapshot(game, p, pub) {
  let players = pub.players;
  if (p && p.team === TEAM.BIRD) {
    const list = game.list();
    for (let i = 0; i < list.length; i++) {
      if (!concealedFrom(game, p, list[i])) continue;
      if (players === pub.players) players = pub.players.slice();
      players[i] = unseen(list[i]);
    }
  }
  const far = p ? tellHiddenFrom(game, p) : null;
  if (far) {
    const i = game.order.indexOf(far.id);
    if (i >= 0 && players[i][PAINT] === far.paintInt) {
      if (players === pub.players) players = pub.players.slice();
      const a = players[i].slice(); a[PAINT] = far.paintPlainInt;
      players[i] = a;
    }
  }
  const snap = { t: 's', k: game.tick, p: players, v: pub.vehicles, b: pub.birds, g: pub.g };
  if (pub.eggs.length) snap.e = pub.eggs;
  let ev = pub.events;
  if (pub.privEvents.length && p) {
    let mine = null;
    for (const e of pub.privEvents) {
      const to = e._to, not = e._not;
      const hit = to !== undefined ? (Array.isArray(to) ? to.includes(p.id) : to === p.id) : not !== p.id;
      if (hit) (mine || (mine = [...pub.events])).push(strip(e));
    }
    if (mine) ev = mine;
  }
  if (ev.length) snap.ev = ev;
  if (pub.roster) snap.r = pub.roster;
  if (p) snap.me = buildMe(game, p);
  return snap;
}

function buildMe(game, p) {
  const cd = p.cd;
  const me = {
    a: p.lastSeq, b: packBody(p.body), hp: Math.round(p.shownHp), mh: p.maxHp, sh: Math.round(p.shield),
    su: r2(p.superCharge), pt: p.paint ? Math.round(p.paint.t) : 0, cm: r2(p.camo), vs: r2(p.vis || 0), sn: r2(p.seen), ex: p.exposed ? 1 : 0, li: r2(p.light),
    cd: [r2(Math.max(0, cd.attack)), r2(Math.max(0, cd.ability)), r2(Math.max(0, cd.pebble)), r2(Math.max(0, cd.toss))],
    m: p.mods || [1, 0, 0], pr: p.prompt, c: p.carry,
  };
  if (p.teleported) { me.tp = 1; p.teleported = false; }
  if (p.cuckoo) me.ck = { sw: p.swaps, wh: p.whistleUsed ? 1 : 0, card: p.card, can: p.canSwap ? 1 : 0, fl: r2(Math.max(0, cd.flinch)) };
  if (p.mount && p.mount.seat === 0) {
    const v = game.vehicles.find((x) => x.id === p.mount.id);
    if (v) me.vs = packDriverState(v);
  }
  if (p.priv) me.x = p.priv; // phase-specific private extras
  return me;
}

/** Everything the driver's client needs to re-simulate the vehicle from this exact state. */
function packDriverState(v) {
  const s = v.s;
  const o = { p: s.p.map(r3), q: s.q.map((x) => Math.round(x * 1e5) / 1e5), v: s.v.map(r3), w: s.w.map(r3) };
  if (v.kind === MOUNT.BUGGY) { o.st = r3(s.steer); o.c = s.comp.map(r3); } else if (v.drive) Object.assign(o, v.drive());
  return o;
}

/** Full state for a client that just joined, reconnected, or crossed a phase boundary. */
export function buildSync(game, p) {
  const eggs = [];
  for (const e of game.eggs.values()) eggs.push(packEgg(e));
  const out = {
    t: 'sync', proto: PROTOCOL, id: p ? p.id : null, seed: WORLD_SEED, k: game.tick,
    roster: game.roster(), eggs, rules: game.rules, mods: game.modifiers.map((m) => m.label),
    visited: game.visited, result: game.result, photos: [...(game.priv.photos || [])],
  };
  if (p) {
    out.you = { role: p.role, team: p.team, cuckoo: p.cuckoo && p.team !== 'bird' ? 1 : 0, photos: [...p.photos] };
    if (p.cuckoo) out.you.cuckoo = 1;
  }
  return out;
}
