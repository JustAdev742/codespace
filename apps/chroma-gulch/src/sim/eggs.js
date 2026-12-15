// Eggs and the crate: the heart of the game. Every egg is in exactly one EGG state and
// every change goes through setState(), which keeps holders, crate slots, nest spots and
// the replication dirty-set consistent.
import { EGG, CAUSE, TEAM, PHASE, MOUNT, TAKEN_LOCK, GRIP_TIME } from '../shared/constants.js';
import { ROLE_DEFS } from '../shared/roles.js';
import { BUGGY, buggyPoint, buggyYaw } from '../shared/physics/buggy.js';
import { WATER_Y } from '../shared/world.js';
import { clamp, clamp01 } from '../shared/math.js';

export const EGG_R = 0.22;
/** Seconds to lift the crate lid and look. The Cuckoo's swap takes exactly as long, and looks the same. */
export const INSPECT_TIME = 0.9;
export const GOLDEN_R = 0.36;
const EGG_GRAVITY = 18;
export const TUNE = {
  LOOSE_CRACK: 6.5, // loose egg impact speed (m/s) that cracks it
  LOOSE_SMASH: 11,
  CARRY_CRACK: 9, // carrier landing speed that cracks what they hold
  CARRY_SMASH: 13.5,
  REACH: 2.1,
  CRATE_REACH: 2.9,
  CATCH_R: 1.6,
  TOSS_SPEED: 6.4, TOSS_UP: 4.4,
  TOSS_CRACK: 4.5, // a thrown egg is not a dropped one: nobody catches it, it cracks - Golden Egg included
  SAFE_LOAD: 1.0, // crate load (g-equivalents) below which nothing happens
  RATTLE_G: 2.2, // g-equivalents per unit of roughness x (speed/10)^2
  STRESS_GAIN: 0.12, // stress per second per g over the safe line
  STRESS_DRAIN: 0.03,
  HIT_CRACK: 2.4, // obstacle impact speed (m/s) that cracks an egg in the crate
  G_CRACK: 3.4, // landing / bottoming-out g that cracks an egg
  GOLDEN_GUARD: 5, // seconds of grace between hits to the Golden Egg
};
const GANG_INDEX = { none: 0, magpie: 1, vulture: 2, heron: 3, rooster: 4 };

export function makeCrate() {
  return { slots: new Array(40).fill(0), count: 0, straw: 0, stress: 0, load: 0, cool: 0, spillCool: 0, cracksToday: 0, lastCause: '', lastDriver: 0 };
}
export function install(game) {
  game.interactors.push(crateInteractor, eggInteractor, handoffInteractor, setDownInteractor, takeInteractor);
}
export function resetAll(game) {
  game.eggs.clear();
  game.nextEggId = 1;
  game.crate = makeCrate();
  game.hoard = [];
}

export function createEgg(game, props) {
  const e = {
    id: game.nextEggId++, state: EGG.LOOSE, hp: 2, kind: 0, gang: 0, fake: false,
    x: 0, y: 0, z: 0, vx: 0, vy: 0, vz: 0, rest: true,
    spot: -1, slot: -1, holder: 0, holderBird: false,
    clutch: false, // belongs to today's nest (counts in a showdown)
    thrower: 0, tossed: false, knocked: false, flight: 0, guard: 0, born: game.time,
    ...props,
  };
  if (e.kind === 1) e.hp = 3;
  game.eggs.set(e.id, e);
  game.eggDirty.add(e.id);
  return e;
}

/** Fill the crate with the posse's starting stake. */
export function seedCrate(game, n) {
  for (let i = 0; i < n; i++) {
    const e = createEgg(game, { gang: 0 });
    setState(game, e, EGG.CRATE);
  }
}

/** Lay the clutch for a nest. Returns the eggs created. */
export function layClutch(game, nest) {
  const out = [];
  const gang = GANG_INDEX[nest.gang] || 0;
  if (nest.final) {
    const s = nest.eggSpots[0];
    const e = createEgg(game, { kind: 1, gang, state: EGG.NEST, spot: 0, x: s.x, y: s.y, z: s.z, clutch: true });
    out.push(e);
    return out;
  }
  const mul = game.rules.clutchMul;
  nest.eggSpots.forEach((s, i) => {
    // half clutch: every other spot; double clutch: two eggs per spot (the second sits beside it)
    if (mul < 1 && i % 2 === 1) return;
    out.push(createEgg(game, { gang, state: EGG.NEST, spot: i, x: s.x, y: s.y, z: s.z, clutch: true }));
    if (mul > 1) out.push(createEgg(game, { gang, state: EGG.NEST, spot: i + 100, x: s.x + 0.35, y: s.y, z: s.z + 0.3, clutch: true }));
  });
  // a bigger posse has more hands: the outlying clutches are fuller, so there is work for everyone
  let extra = Math.round(Math.max(0, game.players.size - CLUTCH_POSSE) * CLUTCH_PER_EXTRA * Math.min(mul, 1));
  const outer = nest.eggSpots.map((s, i) => i).filter((i) => nest.eggSpots[i].clutch !== 0);
  for (let k = 0; extra > 0 && outer.length; k++, extra--) {
    const i = outer[k % outer.length], s = nest.eggSpots[i];
    out.push(createEgg(game, { gang, state: EGG.NEST, spot: i + 200, x: s.x - 0.3, y: s.y, z: s.z + 0.34, clutch: true }));
  }
  return out;
}
const CLUTCH_POSSE = 5, CLUTCH_PER_EXTRA = 3; // the standard clutch suits five; each chameleon beyond that adds three eggs

// --- the one place state changes ------------------------------------------------
export function setState(game, e, state, o = {}) {
  // leave the old state
  if (e.state === EGG.CARRIED) {
    if (e.holderBird) { const b = game.birds.find((x) => x.id === e.holder); if (b && b.carry === e.id) b.carry = 0; }
    else { const p = game.players.get(e.holder); if (p) { const i = p.carry.indexOf(e.id); if (i >= 0) p.carry.splice(i, 1); } }
  } else if (e.state === EGG.CRATE) {
    const i = game.crate.slots.indexOf(e.id);
    if (i >= 0) { game.crate.slots[i] = 0; game.crate.count--; }
  } else if (e.state === EGG.HOARD) {
    const i = game.hoard.indexOf(e.id);
    if (i >= 0) game.hoard[i] = 0;
  }
  e.holder = 0; e.holderBird = false; e.slot = -1; e.spot = -1;
  e.state = state;
  switch (state) {
    case EGG.CARRIED:
      e.holder = o.holder; e.holderBird = !!o.bird;
      if (o.bird) { const b = game.birds.find((x) => x.id === o.holder); if (b) b.carry = e.id; }
      else game.players.get(o.holder).carry.push(e.id);
      break;
    case EGG.CRATE: {
      let i = game.crate.slots.indexOf(0);
      if (i < 0) { i = game.crate.slots.length; game.crate.slots.push(0); }
      game.crate.slots[i] = e.id; game.crate.count++; e.slot = i;
      break;
    }
    case EGG.HOARD: {
      let i = game.hoard.indexOf(0);
      if (i < 0) { i = game.hoard.length; game.hoard.push(0); }
      game.hoard[i] = e.id; e.slot = i;
      break;
    }
    case EGG.NEST: e.spot = o.spot; e.x = o.x; e.y = o.y; e.z = o.z; break;
    case EGG.LOOSE:
      e.x = o.x; e.y = o.y; e.z = o.z; e.vx = o.vx || 0; e.vy = o.vy || 0; e.vz = o.vz || 0;
      e.rest = !!o.rest; e.thrower = o.thrower || 0; e.tossed = !!o.tossed; e.knocked = false; e.flight = 0;
      break;
    case EGG.SMASHED: if (o.x !== undefined) { e.x = o.x; e.y = o.y; e.z = o.z; } break;
    case EGG.CARGO: e.slot = o.slot | 0; break;
    default: break;
  }
  game.eggDirty.add(e.id);
}

/** World position of an egg in any state. */
export function eggPos(game, e, out = [0, 0, 0]) {
  switch (e.state) {
    case EGG.CARRIED: {
      if (e.holderBird) { const b = game.birds.find((x) => x.id === e.holder); if (b) { out[0] = b.x; out[1] = b.y + 1; out[2] = b.z; } }
      else { const p = game.players.get(e.holder); if (p) { out[0] = p.body.x + Math.sin(p.body.yaw) * 0.5; out[1] = p.body.y + 0.9; out[2] = p.body.z + Math.cos(p.body.yaw) * 0.5; } }
      return out;
    }
    case EGG.CRATE: return cratePos(game, out);
    case EGG.HOARD: { const h = game.nest ? game.nest.hoard : { x: 0, y: 0, z: 0 }; out[0] = h.x; out[1] = h.y + 0.6; out[2] = h.z; return out; }
    case EGG.CARGO: { const pl = game.plane; if (pl) { out[0] = pl.s.p[0]; out[1] = pl.s.p[1]; out[2] = pl.s.p[2]; } return out; }
    default: out[0] = e.x; out[1] = e.y; out[2] = e.z; return out;
  }
}
export function cratePos(game, out = [0, 0, 0]) { return buggyPoint(game.buggy.s, BUGGY.CRATE, out); }
export const eggList = (game, state) => { const r = []; for (const e of game.eggs.values()) if (e.state === state) r.push(e); return r; };
export const crateEggs = (game) => game.crate.slots.filter((id) => id).map((id) => game.eggs.get(id));

// --- damage ---------------------------------------------------------------------
const _p = [0, 0, 0];
/**
 * Hurt an egg by `level` steps (intact -> cracked -> smashed). Fakes never crack: they are not eggs.
 * @returns true if the egg changed
 */
export function damageEgg(game, e, level, cause, by = 0) {
  if (e.state === EGG.SMASHED || e.state === EGG.DELIVERED || e.fake) return false;
  if (e.kind === 1) {
    if (e.guard > 0) return false;
    e.guard = TUNE.GOLDEN_GUARD;
    level = Math.min(level, 2);
  }
  e.hp -= level;
  eggPos(game, e, _p);
  const where = { id: e.id, cause, by, x: Math.round(_p[0] * 10) / 10, y: Math.round(_p[1] * 10) / 10, z: Math.round(_p[2] * 10) / 10, gold: e.kind, st: e.state };
  if (e.hp <= 0) {
    e.hp = 0;
    const was = e.state;
    setState(game, e, EGG.SMASHED, { x: _p[0], y: _p[1], z: _p[2] });
    game.emit('eggSmash', where);
    game.note(`${e.kind === 1 ? 'The Golden Egg' : 'An egg'} was smashed (${cause})`, 'egg');
    if (e.kind === 1 && game.onGoldenBroken) game.onGoldenBroken(cause, by);
    if (was === EGG.CRATE) game.crate.cracksToday++;
  } else {
    game.eggDirty.add(e.id);
    game.emit('eggCrack', where);
    if (e.state === EGG.CRATE) game.crate.cracksToday++;
  }
  return true;
}

// --- carrying -------------------------------------------------------------------
/** One more egg has been in this player's arms: the session's tally and the day's (which breaks a tied poll). */
export function creditCarry(p) { p.stats.carried++; p.stats.carriedToday++; p.day.carried++; }
export const capacity = (p) => (p.team === TEAM.BIRD ? 1 : ROLE_DEFS[p.role].carry);
/** Seconds this rider must still keep their hands off this egg: it was taken out of their arms, or thrown away. */
export function handsOff(game, p, e) {
  const h = p.handsOff;
  return h && h.egg === e.id && h.until > game.time ? h.until - game.time : 0;
}
/** Hands off, for TAKEN_LOCK - and for twice as long each time it happens to the same rider with the same egg. */
function barFrom(game, p, e) {
  const n = p.handsOff && p.handsOff.egg === e.id ? p.handsOff.n + 1 : 1;
  const t = TAKEN_LOCK * 2 ** Math.min(n - 1, 3);
  p.handsOff = { egg: e.id, until: game.time + t, n };
  return t;
}
export function canCarry(game, p, e) {
  if (p.dazed > 0 || p.mount) return false;
  if (handsOff(game, p, e) > 0) return false;
  if (e.kind === 1) return p.carry.length === 0;
  if (p.carry.some((id) => game.eggs.get(id).kind === 1)) return false;
  return p.carry.length < capacity(p);
}
export function pickUp(game, p, e) {
  if (!canCarry(game, p, e)) return false;
  const from = e.state;
  if (from !== EGG.NEST && from !== EGG.LOOSE && from !== EGG.HOARD && from !== EGG.CRATE) return false;
  setState(game, e, EGG.CARRIED, { holder: p.id });
  creditCarry(p);
  game.emit('pickup', { id: p.id, egg: e.id, from });
  if (game.onEggTaken) game.onEggTaken(p, e, from);
  return true;
}
export function deposit(game, p) {
  const id = p.carry[0];
  if (!id) return false;
  const e = game.eggs.get(id);
  if (e.kind === 1) return false; // the Golden Egg never rides in the crate
  setState(game, e, EGG.CRATE);
  p.stats.delivered++; p.day.banked++;
  game.emit('deposit', { id: p.id, egg: e.id, n: game.crate.count });
  if (game.onEggDeposited) game.onEggDeposited(p, e);
  return true;
}
/** Put an egg down gently at the carrier's feet: no damage. */
export function setDown(game, p) {
  const id = p.carry[p.carry.length - 1];
  if (!id) return false;
  const e = game.eggs.get(id), b = p.body;
  const x = b.x + Math.sin(b.yaw) * 0.7, z = b.z + Math.cos(b.yaw) * 0.7;
  setState(game, e, EGG.LOOSE, { x, y: game.world.heightAt(x, z) + radius(e), z, rest: true });
  game.emit('setdown', { id: p.id, egg: e.id });
  return true;
}
export function handOff(game, p, to) {
  const id = p.carry[p.carry.length - 1];
  if (!id) return false;
  const e = game.eggs.get(id);
  if (!canCarry(game, to, e)) return false;
  setState(game, e, EGG.CARRIED, { holder: to.id });
  creditCarry(to);
  game.emit('handoff', { from: p.id, to: to.id, egg: e.id });
  return true;
}
/** Lob the egg forward. Lands hard enough to crack unless somebody catches it. */
export function toss(game, p) {
  if (p.cd.toss > 0 || p.dazed > 0 || p.mount) return false;
  const id = p.carry[p.carry.length - 1];
  if (!id) return false;
  const e = game.eggs.get(id), b = p.body;
  if ((e.grip || 0) > game.time) { game.emit('nope', { why: 'You have only just got hold of it' }, { to: p.id }); return false; }
  const yaw = p.aimYaw;
  const sx = Math.sin(yaw), sz = Math.cos(yaw);
  setState(game, e, EGG.LOOSE, {
    x: b.x + sx * 0.6, y: b.y + 1.0, z: b.z + sz * 0.6,
    vx: sx * TUNE.TOSS_SPEED + b.vx * 0.5, vy: TUNE.TOSS_UP, vz: sz * TUNE.TOSS_SPEED + b.vz * 0.5, thrower: p.id, tossed: true,
  });
  p.cd.toss = 0.5;
  p.stats.dropped++;
  game.emit('toss', { id: p.id, egg: e.id });
  return true;
}
/** Everything the player holds falls where they stand (dazed, mounted, thrown out...). */
export function dropAll(game, p, cause) {
  for (const id of [...p.carry]) fumble(game, p, game.eggs.get(id), cause, 0);
}
function fumble(game, p, e, cause, pop = 1.2) {
  const b = p.body;
  const a = game.rng.range(0, Math.PI * 2);
  setState(game, e, EGG.LOOSE, { x: b.x + Math.sin(a) * 0.4, y: b.y + 0.9, z: b.z + Math.cos(a) * 0.4, vx: Math.sin(a) * pop, vy: pop, vz: Math.cos(a) * pop, thrower: p.id });
  p.stats.dropped++;
  game.emit('fumble', { id: p.id, egg: e.id, cause });
}
export function onCarrierLanding(game, p, impact) {
  const f = Math.sqrt(game.rules.fragility);
  if (impact < TUNE.CARRY_CRACK / f) return;
  const level = impact > TUNE.CARRY_SMASH / f ? 2 : 1;
  for (const id of [...p.carry]) damageEgg(game, game.eggs.get(id), level, CAUSE.FALL, p.id);
}
export function onCarrierHit(game, p, dmg) {
  if (!p.carry.length) return;
  const chance = clamp(dmg / 36, 0.3, 0.92) * (p.brace ? 0.35 : 1);
  if (game.rng.chance(chance)) fumble(game, p, game.eggs.get(p.carry[p.carry.length - 1]), CAUSE.HIT);
}
const radius = (e) => (e.kind === 1 ? GOLDEN_R : EGG_R);
/**
 * The Golden Egg, thrown, and nobody caught it. Whatever it cost the egg (nothing, inside the
 * grace between knocks), whoever in the posse threw it keeps their hands off it for a while -
 * or three quick throws by one rider would be the whole of the last day.
 */
function threwAway(game, e) {
  if (e.kind !== 1 || !e.tossed || !e.thrower) return;
  const p = game.players.get(e.thrower);
  // (a turncoat is the gang's now: the posse's answer to it is a lash across the back, not a rule)
  if (!p || p.team === TEAM.BIRD) return;
  game.emit('butterfingers', { id: p.id, t: barFrom(game, p, e) });
}

// --- loose eggs -----------------------------------------------------------------
const _pos = { x: 0, z: 0, hit: null };
export function updateLoose(game, dt) {
  const world = game.world, f = Math.sqrt(game.rules.fragility);
  for (const e of game.eggs.values()) {
    if (e.guard > 0) e.guard -= dt;
    if (e.state !== EGG.LOOSE || e.rest) continue;
    e.flight += dt;
    e.vy -= EGG_GRAVITY * dt;
    e.x += e.vx * dt; e.y += e.vy * dt; e.z += e.vz * dt;
    if (e.kind === 1 && game.goldPen) {
      // the rim of the mesa: thrown or spilled, it comes down on the top, not at the bottom of the cliff
      const pen = game.goldPen, dx = e.x - pen[0], dz = e.z - pen[1], d = Math.hypot(dx, dz);
      if (d > pen[2]) {
        e.x = pen[0] + (dx / d) * pen[2]; e.z = pen[1] + (dz / d) * pen[2];
        const out = (e.vx * dx + e.vz * dz) / d;
        if (out > 0) { e.vx -= (dx / d) * out; e.vz -= (dz / d) * out; }
      }
    }
    const r = radius(e);
    // caught in the air by a teammate with a free hand
    if (e.flight > 0.12) {
      let caught = null;
      for (const p of game.players.values()) {
        if (p.id === e.thrower && e.flight < 0.45) continue;
        if (p.team === TEAM.BIRD || !canCarry(game, p, e)) continue;
        const b = p.body, dx = b.x - e.x, dy = b.y + 0.9 - e.y, dz = b.z - e.z;
        if (dx * dx + dy * dy + dz * dz < TUNE.CATCH_R * TUNE.CATCH_R) { caught = p; break; }
      }
      if (caught) {
        setState(game, e, EGG.CARRIED, { holder: caught.id });
        creditCarry(caught);
        game.emit('catch', { id: caught.id, egg: e.id, from: e.thrower });
        continue;
      }
    }
    // A thrown egg is not a dropped one: whatever it lands on, it was thrown. And one flight is
    // one knock at most - an egg that cracks against a rock does not crack again on the ground
    // under it - so what a fumble or a bad throw costs can be read off the egg.
    const crackAt = e.knocked ? Infinity : (e.tossed ? TUNE.TOSS_CRACK : TUNE.LOOSE_CRACK) / f;
    _pos.x = e.x; _pos.z = e.z;
    world.resolveCircle(_pos, r, e.y - r);
    if (_pos.hit) {
      const nx = _pos.x - e.x, nz = _pos.z - e.z, nl = Math.hypot(nx, nz) || 1;
      const into = (e.vx * nx + e.vz * nz) / nl;
      if (into < 0) {
        if (-into > crackAt) { damageEgg(game, e, -into > TUNE.LOOSE_SMASH / f ? 2 : 1, CAUSE.DROP, e.thrower); e.knocked = true; threwAway(game, e); }
        e.vx -= (nx / nl) * into * 1.3; e.vz -= (nz / nl) * into * 1.3;
      }
      e.x = _pos.x; e.z = _pos.z;
      if (e.state !== EGG.LOOSE) continue;
    }
    const ground = world.heightAt(e.x, e.z);
    const water = world.waterDepthAt(e.x, e.z) > 0.35;
    const floor = (water ? WATER_Y - 0.08 : ground) + r;
    if (e.y <= floor) {
      const impact = -e.vy;
      e.y = floor;
      if (!water && impact > crackAt) {
        damageEgg(game, e, impact > TUNE.LOOSE_SMASH / f ? 2 : 1, CAUSE.DROP, e.thrower);
        threwAway(game, e);
        if (e.state !== EGG.LOOSE) continue;
        e.knocked = true;
      }
      e.vy = impact > 1.6 && !water ? impact * 0.22 : 0;
      const fr = water ? 0.4 : 0.62;
      e.vx *= fr; e.vz *= fr;
      if (!water && e.vy === 0) {
        // roll gently downhill on real slopes, otherwise settle
        const n = world.normalAt(e.x, e.z);
        if (n[1] < 0.93) { e.vx += n[0] * 9 * dt; e.vz += n[2] * 9 * dt; }
      }
      if (e.vy === 0 && Math.hypot(e.vx, e.vz) < 0.3) { e.vx = 0; e.vz = 0; e.rest = true; }
    }
    if (!world.inBounds(e.x, e.z, 12)) { e.x = clamp(e.x, -620, 620); e.z = clamp(e.z, -620, 620); e.vx = 0; e.vz = 0; }
    game.eggDirty.add(e.id);
  }
}

// --- the crate ------------------------------------------------------------------
/**
 * Turn the buggy's ride into egg damage. Two channels, both shown on the HUD gauge:
 *  - stress: rough ground at speed and hard cornering fill a meter; full meter = one crack.
 *  - impacts: crashes, hard landings and rollovers crack eggs outright.
 */
export function updateCrate(game, dt) {
  const crate = game.crate, bug = game.buggy, s = bug.s, T = TUNE;
  if (crate.cool > 0) crate.cool -= dt;
  if (crate.spillCool > 0) crate.spillCool -= dt;
  const speed = Math.abs(s.speed);
  const rough = s.contact ? game.world.roughnessAt(s.p[0], s.p[2]) : 0;
  const rattle = rough * (speed / 10) * (speed / 10);
  const load = s.gPeak + rattle * T.RATTLE_G;
  crate.load += (load - crate.load) * (load > crate.load ? 0.5 : 0.06);
  const driver = bug.seats[0] ? game.players.get(bug.seats[0]) : null;
  if (driver) crate.lastDriver = driver.id;
  if (crate.count === 0) { crate.stress = 0; return; }
  const frag = game.rules.fragility / game.rules.cratePadding;
  // anyone loyal riding in the back steadies the crate with their hands
  let steady = 0;
  for (let i = 2; i < 4; i++) { const r = game.players.get(bug.seats[i]); if (r && !r.cuckoo && r.dazed <= 0) steady++; }
  crate.steady = steady;
  const over = (load - T.SAFE_LOAD) * (1 - 0.22 * steady);
  if (over > 0) {
    const add = over * T.STRESS_GAIN * frag * dt;
    crate.stress += add;
    if (driver) driver.stats.driveStress += add;
  } else crate.stress = Math.max(0, crate.stress - T.STRESS_DRAIN * dt);

  if (crate.cool <= 0) {
    const hit = s.hit * Math.sqrt(frag), g = s.gPeak * Math.sqrt(frag);
    let n = 0, cause = CAUSE.JOLT, mag = 0;
    if (hit > T.HIT_CRACK) { n = hit > 9 ? 3 : hit > 5 ? 2 : 1; cause = CAUSE.CRASH; mag = s.hit; }
    else if (g > T.G_CRACK && s.hit < 0.5) { n = g > 6.5 ? 2 : 1; cause = CAUSE.JOLT; mag = s.gPeak; }
    if (n) { crackInCrate(game, n, cause, mag); crate.cool = 0.7; }
  }
  while (crate.stress >= 1) { crate.stress -= 1; crackInCrate(game, 1, CAUSE.JOLT, load); }

  // a buggy on its side spills eggs
  if (s.up < 0.2 && crate.spillCool <= 0 && crate.count > 0) {
    crate.spillCool = 1.2;
    const n = Math.min(crate.count, 1 + game.rng.int(3));
    const cp = cratePos(game);
    const eggs = crateEggs(game);
    game.rng.shuffle(eggs);
    for (let i = 0; i < n; i++) {
      const a = game.rng.range(0, Math.PI * 2);
      setState(game, eggs[i], EGG.LOOSE, { x: cp[0] + Math.sin(a) * 0.8, y: cp[1] + 0.3, z: cp[2] + Math.cos(a) * 0.8, vx: Math.sin(a) * 2.2 + s.v[0] * 0.3, vy: 1.5, vz: Math.cos(a) * 2.2 + s.v[2] * 0.3, thrower: 0 });
    }
    game.emit('spill', { n, by: crate.lastDriver });
    game.note(`The buggy went over and spilled ${n} egg${n > 1 ? 's' : ''}`, 'egg');
  }
}
export function crackInCrate(game, n, cause, mag = 0, blame = true) {
  const crate = game.crate;
  crate.lastCause = cause;
  let cracked = 0;
  for (let i = 0; i < n; i++) {
    if (crate.straw > 0) { crate.straw--; game.emit('strawSaved', { left: crate.straw }); continue; }
    const real = crateEggs(game).filter((e) => !e.fake);
    const intact = real.filter((e) => e.hp >= 2);
    const pool = intact.length ? intact : real;
    if (!pool.length) break;
    if (damageEgg(game, game.rng.pick(pool), 1, cause, crate.lastDriver)) cracked++;
  }
  if (cracked) {
    const d = blame ? game.players.get(crate.lastDriver) : null;
    if (d) d.day.cracks += cracked;
    game.emit('crateHit', { n: cracked, cause, mag: Math.round(mag * 10) / 10, by: d ? d.id : 0 });
    game.note(`${cracked} egg${cracked > 1 ? 's' : ''} cracked in the crate (${cause})${d ? ` with ${d.name} driving` : ''}`, 'egg');
  }
  return cracked;
}
/** Public crate numbers. Never includes which eggs are fake. */
export function crateTally(game) {
  let intact = 0, cracked = 0, fake = 0;
  for (const e of crateEggs(game)) { if (e.fake) fake++; else if (e.hp >= 2) intact++; else cracked++; }
  return { total: game.crate.count, intact, cracked, fake };
}

// --- interactors ----------------------------------------------------------------
function nearCrate(game, p) {
  const bug = game.buggy;
  if (!bug || Math.abs(bug.s.speed) > 2.5 || bug.s.up < 0.5) return false;
  const c = cratePos(game, _p);
  return Math.hypot(p.body.x - c[0], p.body.z - c[2]) < TUNE.CRATE_REACH && Math.abs(p.body.y - c[1]) < 2.5;
}
export { nearCrate };
function crateInteractor(game, p) {
  if (p.mount || !game.buggy) return null;
  if (!nearCrate(game, p)) return null;
  if (p.carry.length) {
    if (p.team !== TEAM.POSSE) return null; // Lone Rangers and turncoats cannot touch the crate
    if (game.eggs.get(p.carry[0]).kind === 1) return null;
    return { key: 'crate', kind: 'deposit', id: 0, time: 0.45, prio: 8, canRepeat: true, run: deposit };
  }
  if (p.team !== TEAM.POSSE) return null;
  // beside the buggy, E climbs aboard; at the tailgate, where the crate is, E lifts its lid
  // (the Cuckoo's swap rides on this very prompt: see cuckoo.js)
  return { key: 'peek', kind: 'inspect', id: 0, time: INSPECT_TIME, prio: atTailgate(game, p) ? 4.5 : 2, run: inspectCrate, alt: p.cuckoo ? game.slyPeek : null };
}
/** Standing behind the buggy, within its width: the spot you open the crate from. */
export function atTailgate(game, p) {
  const s = game.buggy.s, yaw = buggyYaw(s);
  const dx = p.body.x - s.p[0], dz = p.body.z - s.p[2];
  const lz = dx * Math.sin(yaw) + dz * Math.cos(yaw), lx = dx * Math.cos(yaw) - dz * Math.sin(yaw);
  return lz < -BUGGY.HALF[2] + 0.1 && Math.abs(lx) < BUGGY.HALF[0] + 0.7;
}
export function inspectCrate(game, p) {
  const t = crateTally(game);
  // what anyone would see by lifting the lid: how many eggs, and how many are visibly cracked
  game.emit('crateInfo', { total: t.total, cracked: t.cracked, straw: game.crate.straw }, { to: p.id });
  game.emit('inspect', { id: p.id });
  p.day.peeks++;
  repack(game);
  return true;
}
/** Lifting the lid and settling the eggs back into the straw takes the rattle out of the crate. */
export function repack(game) { game.crate.stress *= 0.25; }
function eggInteractor(game, p) {
  if (p.mount) return null;
  if (p.team === TEAM.BIRD && game.phase !== PHASE.SHOWDOWN && game.phase !== PHASE.GETAWAY) return null; // a turncoat only handles eggs in a fight
  const b = p.body;
  let best = null, bd = TUNE.REACH * TUNE.REACH, off = null;
  for (const e of game.eggs.values()) {
    if ((e.state !== EGG.NEST && e.state !== EGG.LOOSE) || e.locked) continue;
    if (e.state === EGG.LOOSE && !e.rest && Math.hypot(e.vx, e.vy, e.vz) > 3) continue;
    const dx = e.x - b.x, dz = e.z - b.z, d = dx * dx + dz * dz;
    if (d >= bd || Math.abs(e.y - b.y) >= 2.2) continue;
    if (canCarry(game, p, e)) { bd = d; best = e; } else if (handsOff(game, p, e) > 0) off = e;
  }
  if (!best) return off ? handsOffPrompt(game, p, off) : null;
  const e = best;
  return { key: 'egg' + e.id, kind: e.kind === 1 ? 'golden' : 'pickup', id: e.id, time: e.state === EGG.NEST ? 0.5 : 0.28, prio: 5, canRepeat: true, run: (g, pl) => pickUp(g, pl, e) };
}
function handoffInteractor(game, p) {
  if (!p.carry.length || p.mount) return null;
  const b = p.body, e = game.eggs.get(p.carry[p.carry.length - 1]);
  let best = null, bd = 2.3 * 2.3;
  for (const o of game.players.values()) {
    if (o === p || o.team === TEAM.BIRD || o.mount || !canCarry(game, o, e)) continue;
    const dx = o.body.x - b.x, dz = o.body.z - b.z, d = dx * dx + dz * dz;
    if (d > bd) continue;
    // must be roughly facing them
    if (Math.sin(b.yaw) * dx + Math.cos(b.yaw) * dz < Math.sqrt(d) * 0.3) continue;
    bd = d; best = o;
  }
  if (!best) return null;
  return { key: 'hand' + best.id, kind: 'handoff', id: 0, time: 0.25, prio: 6, label: best.name, run: (g, pl) => handOff(g, pl, best) };
}
/**
 * Take an egg out of somebody else's arms. Slow and plain to see, but it means nobody can
 * hold an egg hostage - and it gives a light-fingered rider one more thing to explain.
 */
export const TAKE_REACH = 2.2, TAKE_TIME = 1.1;
function takeInteractor(game, p) {
  if (p.mount || p.carry.length || p.team === TEAM.BIRD) return null;
  const b = p.body;
  let best = null, bd = TAKE_REACH * TAKE_REACH, off = null;
  for (const o of game.players.values()) {
    if (o === p || !o.carry.length || o.mount) continue;
    const dx = o.body.x - b.x, dz = o.body.z - b.z, d = dx * dx + dz * dz;
    if (d > bd || Math.sin(b.yaw) * dx + Math.cos(b.yaw) * dz < Math.sqrt(d) * 0.3) continue;
    const e = game.eggs.get(o.carry[o.carry.length - 1]);
    if (!canCarry(game, p, e)) { if (handsOff(game, p, e) > 0) off = e; continue; }
    bd = d; best = o;
  }
  if (!best) return off ? handsOffPrompt(game, p, off) : null;
  // Taking an ordinary egg stays out of the way of everything else there is to do. Taking the
  // Golden Egg does not: beside the plane it must come before climbing aboard, or a rider
  // could keep it for good by standing next to a wing.
  const golden = game.eggs.get(best.carry[best.carry.length - 1]).kind === 1;
  return {
    key: 'take' + best.id, kind: 'take', id: 0, time: TAKE_TIME, prio: golden ? 6 : 1.5, label: best.name,
    run: (g, pl) => {
      const id = best.carry[best.carry.length - 1];
      const e = id ? g.eggs.get(id) : null;
      if (!e || !canCarry(g, pl, e)) return false;
      setState(g, e, EGG.CARRIED, { holder: pl.id });
      creditCarry(pl);
      e.grip = g.time + GRIP_TIME;
      g.emit('handoff', { from: best.id, to: pl.id, egg: e.id, taken: 1, gold: e.kind, lock: barFrom(g, best, e) });
      if (e.kind === 1) g.note(`${pl.name} took the Golden Egg out of ${best.name}'s arms`, 'social');
      return true;
    },
  };
}
/** Not an action: the reason there is none. The egg in reach was taken off this rider a moment ago. */
function handsOffPrompt(game, p, e) {
  return { key: 'off' + e.id, kind: 'handsoff', id: e.id, time: 1e9, prio: 1.4, label: String(Math.ceil(handsOff(game, p, e))) };
}
function setDownInteractor(game, p) {
  if (!p.carry.length || p.mount) return null;
  return { key: 'down', kind: 'setdown', id: 0, time: 0.4, prio: 1, run: setDown };
}

/**
 * Eggs in the arms of posse members who made it back to the buggy are stowed when a raid ends.
 * `near` (optional {x, z, r}) is how close "made it back" is; anyone further drops theirs.
 * @returns how many eggs were stowed
 */
export function stowCarried(game, near = null) {
  let n = 0;
  for (const p of game.players.values()) {
    const ok = p.team === TEAM.POSSE && (!near || Math.hypot(p.body.x - near.x, p.body.z - near.z) < near.r);
    if (!ok) { dropAll(game, p, CAUSE.DROP); continue; }
    for (const id of [...p.carry]) {
      const e = game.eggs.get(id);
      if (e.kind === 1) continue;
      setState(game, e, EGG.CRATE);
      p.stats.delivered++; p.day.banked++;
      n++;
    }
  }
  return n;
}
/** Take an egg out of the world altogether (a fake on the fire, a clutch egg the gang took back). */
export function removeEgg(game, e) {
  setState(game, e, EGG.SMASHED);
  game.eggs.delete(e.id);
  game.eggDirty.delete(e.id);
  game.emit('eggGone', { id: e.id });
}
/** Leaving a nest: whatever is not in the crate (or on the plane) stays behind with the gang. */
export function sweepField(game) {
  for (const p of game.players.values()) p.carry.length = 0;
  for (const b of game.birds) b.carry = 0;
  for (const e of [...game.eggs.values()]) {
    if (e.state === EGG.CRATE || e.state === EGG.CARGO || e.state === EGG.DELIVERED) { e.clutch = false; continue; }
    game.eggs.delete(e.id);
  }
  game.hoard = [];
  game.syncAll = true;
}
/** Eggs of today's clutch, by where they are. */
/** Does this egg lie in the gang's own nest - the central clutch under the sitter - rather than an outlying one? */
export function inCentralClutch(game, e) {
  const s = game.nest && game.nest.eggSpots[e.spot % 100];
  return !s || s.clutch === 0;
}
/**
 * Where today's clutch stands. `crate`: the posse's. `bird`: the gang's - in the hoard, in the
 * central nest, or in a beak. `field`: still lying in an outlying clutch, anybody's to take.
 */
export function clutchCount(game) {
  const c = { total: 0, crate: 0, bird: 0, field: 0, loose: 0, carried: 0, smashed: 0 };
  for (const e of game.eggs.values()) {
    if (!e.clutch) continue;
    c.total++;
    if (e.state === EGG.CRATE) c.crate++;
    else if (e.state === EGG.HOARD) c.bird++;
    else if (e.state === EGG.NEST) { if (inCentralClutch(game, e)) c.bird++; else c.field++; }
    else if (e.state === EGG.LOOSE) c.loose++;
    else if (e.state === EGG.CARRIED) {
      const h = e.holderBird ? null : game.players.get(e.holder);
      if (e.holderBird || (h && h.team === TEAM.BIRD)) c.bird++; else c.carried++;
    }
    else if (e.state === EGG.SMASHED) c.smashed++;
  }
  return c;
}
export { GANG_INDEX, MOUNT, clamp01 };
