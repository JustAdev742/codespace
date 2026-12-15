// Vehicles the posse can ride: the buggy (carries the crate), horses, and the plane.
// This module owns seats, mounting, and what vehicles do to the things around them.
import { MOUNT, TEAM, BTN, CAUSE, EGG, PHASE, HAUL_LOCK } from '../shared/constants.js';
import { makeBuggy, stepBuggy, rightBuggy, buggyPoint, BUGGY } from '../shared/physics/buggy.js';
import { makeHorse, stepHorse, HORSE } from '../shared/physics/horse.js';
import { makePlane, stepPlane, repairPlane, PLANE } from '../shared/physics/plane.js';
import { quatYaw, quatRotate } from '../shared/math.js';
import { WATER_Y, WORLD_HALF } from '../shared/world.js';
import * as Players from './players.js';
import * as Eggs from './eggs.js';
import * as Birds from './birds.js';

export const VF = { OVERTURNED: 1, STUCK: 2, AIRBORNE: 4, WRECKED: 8, ENGINE: 16 };

export function install(game) {
  game.interactors.push(vehicleInteractor);
}

export function resetAll(game) {
  const w = game.world;
  game.vehicles.length = 0;
  const st = w.buggyStart;
  game.buggy = {
    id: 1, kind: MOUNT.BUGGY, s: makeBuggy(st.x, st.z, st.yaw, w), seats: [0, 0, 0, 0], flags: 0,
    overT: 0, wetT: 0, stuckT: 0,
    packA() { return this.s.steer; },
    packB() { return game.crate.load; },
  };
  game.vehicles.push(game.buggy);
  game.horses = w.horseStarts.map((h, i) => ({
    id: 10 + i, kind: MOUNT.HORSE, s: makeHorse(h.x, h.z, Math.PI, w), seats: [0], seatDefs: HORSE.SEATS, flags: 0,
    packA() { return this.s.speed; },
    packB() { return 0; },
    drive() { return { yaw: this.s.yaw, sp: this.s.speed }; },
  }));
  for (const h of game.horses) game.vehicles.push(h);
  const ps = w.planeStart;
  game.plane = {
    id: 2, kind: MOUNT.PLANE, s: makePlane(ps.x, ps.z, ps.yaw, w), seats: [0, 0, 0], seatDefs: PLANE.SEATS, flags: 0, wreckT: 0, wrecked: false,
    packA() { return this.s.thr; },
    packB() { return this.s.speed; },
    drive() { const s = this.s; return { yaw: s.yaw, pi: s.pitch, bk: s.bank, sp: s.speed, th: s.thr, air: s.air ? 1 : 0, cr: s.crash > 0 ? 1 : 0 }; },
  };
  game.vehicles.push(game.plane);
}

/** Riderless horses are led along with the posse: line them up beside a spot. */
export function bringHorses(game, x, z, yaw = 0) {
  let k = 0;
  for (const h of game.horses) {
    if (h.seats[0]) continue;
    const off = (k - 1.5) * 2.4; k++;
    const hx = x + Math.cos(yaw) * off, hz = z - Math.sin(yaw) * off;
    const pos = game.world.resolveCircle({ x: hx, z: hz }, HORSE.RADIUS);
    h.s = makeHorse(pos.x, pos.z, yaw, game.world);
  }
}
/** Stand the plane somewhere, wheels down and engine off. */
export function parkPlane(game, x, z, yaw) {
  const pl = game.plane;
  ejectAll(game, pl, 0);
  for (const e of game.eggs.values()) if (e.state === EGG.CARGO) Eggs.setState(game, e, EGG.LOOSE, { x: pl.s.p[0], y: game.world.heightAt(pl.s.p[0], pl.s.p[2]) + 0.4, z: pl.s.p[2], rest: true });
  pl.s = makePlane(x, z, yaw, game.world);
  pl.wrecked = false; pl.wreckT = 0; pl.flags = 0;
}

/** Put the buggy somewhere, upright and at rest (camp, staging, rescue). */
export function parkBuggy(game, x, z, yaw) {
  const bug = game.buggy;
  for (let i = 0; i < bug.seats.length; i++) if (bug.seats[i]) dismount(game, game.players.get(bug.seats[i]), true);
  bug.s = makeBuggy(x, z, yaw, game.world);
  bug.overT = 0; bug.wetT = 0; bug.flags = 0;
}

export function vehicleById(game, id) { return game.vehicles.find((v) => v.id === id) || null; }
export const seatDefs = (v) => (v.kind === MOUNT.BUGGY ? BUGGY.SEATS : v.seatDefs);
export function vehiclePoint(v, local, out = [0, 0, 0]) {
  quatRotate(out, v.s.q, local);
  out[0] += v.s.p[0]; out[1] += v.s.p[1]; out[2] += v.s.p[2];
  return out;
}

/** Hauled out of the driving seat, a rider does not get that seat back for a while (HAUL_LOCK). */
export const seatBarred = (game, p, v, seat) => seat === 0 && !!p.noSeat && p.noSeat.v === v.id && p.noSeat.until > game.time;
const holdsGolden = (game, p) => p.carry.some((id) => game.eggs.get(id)?.kind === 1);
export function mount(game, p, v, seat) {
  if (p.mount || v.seats[seat]) return false;
  if (seat === 0 && p.carry.length) return false; // the driver needs both hands
  if (v.kind === MOUNT.BUGGY && holdsGolden(game, p)) return false; // it is carried, or it is strapped into the plane
  if (seatBarred(game, p, v, seat)) return false;
  v.seats[seat] = p.id;
  p.mount = { kind: v.kind, id: v.id, seat };
  p.painting = 0;
  game.emit('mount', { id: p.id, v: v.id, seat });
  return true;
}
export function dismount(game, p, quiet = false) {
  if (!p || !p.mount) return false;
  const v = vehicleById(game, p.mount.id);
  const seat = p.mount.seat;
  if (v) {
    v.seats[seat] = 0;
    const side = seatDefs(v)[seat][0] >= 0 ? 1 : -1;
    const out = vehiclePoint(v, [side * 1.9, 0, seatDefs(v)[seat][2]]);
    p.mount = null;
    Players.placeAt(game, p, out[0], out[2], quatYaw(v.s.q));
    p.teleported = false; // a dismount is continuous enough to interpolate
    const speed = Math.hypot(v.s.v[0], v.s.v[2]);
    if (speed > 8 && !quiet) Players.daze(game, p, 1.2); // bailing out at speed hurts
  } else p.mount = null;
  if (!quiet) game.emit('dismount', { id: p.id });
  return true;
}
export function ejectAll(game, v, dazeSecs = 0) {
  for (let i = 0; i < v.seats.length; i++) {
    const p = game.players.get(v.seats[i]);
    if (!p) continue;
    dismount(game, p, true);
    if (dazeSecs > 0) Players.daze(game, p, dazeSecs);
  }
}

const _pt = [0, 0, 0];
export function update(game, dt) {
  const bug = game.buggy;
  if (bug) updateBuggy(game, bug, dt);
  for (const h of game.horses) updateHorse(game, h, dt);
  if (game.plane) updatePlane(game, game.plane, dt);
  // riders sit where their seat is
  for (const v of game.vehicles) {
    const defs = seatDefs(v), yaw = quatYaw(v.s.q);
    for (let i = 0; i < v.seats.length; i++) {
      const p = game.players.get(v.seats[i]);
      if (!p) { v.seats[i] = 0; continue; }
      vehiclePoint(v, defs[i], _pt);
      const b = p.body;
      b.x = _pt[0]; b.y = _pt[1]; b.z = _pt[2]; b.yaw = yaw + (v.kind === MOUNT.BUGGY && i >= 2 ? Math.PI : 0);
      b.vx = v.s.v[0]; b.vy = v.s.v[1]; b.vz = v.s.v[2]; b.ground = true;
    }
  }
}

function updateBuggy(game, bug, dt) {
  const s = bug.s, world = game.world;
  const driver = game.players.get(bug.seats[0]);
  let inp = IDLE;
  if (driver && driver.dazed <= 0) {
    const i = driver.inp;
    inp = { throttle: i.mz, steer: -i.mx, brake: (i.b & BTN.JUMP) !== 0 };
    driver.stats.drove += Math.abs(s.speed) * dt; driver.day.drove += Math.abs(s.speed) * dt;
  }
  stepBuggy(s, inp, dt, world, game.rules);
  Eggs.updateCrate(game, dt);

  // overturned: everyone out, and it needs righting
  const over = s.up < 0.35;
  if (over) {
    if (bug.overT === 0) { ejectAll(game, bug, 1.2); game.emit('overturn', { by: game.crate.lastDriver }); }
    bug.overT += dt;
    if (bug.overT > 14) flip(game); // never soft-lock a session on an abandoned wreck
  } else bug.overT = 0;
  // drowned in the lake: winch it back to the nearest road
  const deep = world.waterDepthAt(s.p[0], s.p[2]) > 1.3 && s.p[1] < WATER_Y + 0.4;
  bug.wetT = deep ? bug.wetT + dt : 0;
  if (bug.wetT > 3.5 || s.p[1] < world.heightAt(s.p[0], s.p[2]) - 3) rescue(game);
  bug.flags = (over ? VF.OVERTURNED : 0) | (s.contact ? 0 : VF.AIRBORNE) | (driver ? VF.ENGINE : 0);

  // what a moving buggy does to things in its way
  const sp = Math.hypot(s.v[0], s.v[2]);
  if (sp > 1.5) {
    for (const e of game.eggs.values()) {
      if (e.state !== EGG.LOOSE || !e.rest) continue;
      const dx = e.x - s.p[0], dz = e.z - s.p[2];
      if (dx * dx + dz * dz < 1.5 * 1.5 && Math.abs(e.y - s.p[1]) < 1.6) Eggs.damageEgg(game, e, 2, CAUSE.STOMP, game.crate.lastDriver);
    }
    for (const p of game.players.values()) {
      if (p.mount || p.dazed > 0) continue;
      for (let c = 0; c < 3; c++) {
        buggyPoint(s, [0, 0, BUGGY.BODY_CIRCLES[c]], _pt);
        const dx = p.body.x - _pt[0], dz = p.body.z - _pt[2], d = Math.hypot(dx, dz);
        if (d < BUGGY.BODY_R + 0.45 && Math.abs(p.body.y - s.p[1]) < 2) {
          const push = BUGGY.BODY_R + 0.5 - d;
          p.body.x += (dx / (d || 1)) * push; p.body.z += (dz / (d || 1)) * push;
          if (sp > 7) Players.daze(game, p, 1.2);
          break;
        }
      }
    }
  }
}
const IDLE = { throttle: 0, steer: 0, brake: false };

const NO_RIDER = { mx: 0, mz: 0, sprint: false, walk: false };
function updateHorse(game, h, dt) {
  const rider = game.players.get(h.seats[0]);
  let inp = NO_RIDER;
  if (rider && rider.dazed <= 0) { const i = rider.inp; inp = { mx: i.mx, mz: i.mz, sprint: (i.b & BTN.SPRINT) !== 0, walk: (i.b & BTN.SNEAK) !== 0 }; }
  const s = h.s;
  stepHorse(s, inp, dt, game.world);
  h.flags = rider ? VF.ENGINE : 0;
  if (s.speed > 3) {
    // hooves and eggs do not mix
    for (const e of game.eggs.values()) {
      if (e.state !== EGG.LOOSE || !e.rest) continue;
      const dx = e.x - s.p[0], dz = e.z - s.p[2];
      if (dx * dx + dz * dz < 0.9 * 0.9 && Math.abs(e.y - s.p[1]) < 1.4) Eggs.damageEgg(game, e, 2, CAUSE.STOMP, rider ? rider.id : 0);
    }
  }
  if (rider && s.hit > 9.5) {
    // pulled up short at a gallop: the rider keeps going
    dismount(game, rider, true);
    Players.daze(game, rider, 1.5);
    game.emit('thrown', { id: rider.id });
  }
}

const NO_PILOT_GROUND = { pitch: 0, turn: 0, up: false, down: true, brake: true };
const NO_PILOT_AIR = { pitch: 0, turn: 0, up: false, down: false, brake: false };
function updatePlane(game, pl, dt) {
  const s = pl.s, world = game.world;
  const pilot = game.players.get(pl.seats[0]);
  if (pl.wrecked) {
    // a wreck is hauled back onto its wheels after a while: nobody is ever stranded for good
    pl.wreckT += dt;
    if (pl.wreckT > 20) { pl.wrecked = false; repairPlane(s, world); game.emit('planeFixed', {}); }
    pl.flags = VF.WRECKED;
    return;
  }
  let inp = s.air ? NO_PILOT_AIR : NO_PILOT_GROUND;
  if (pilot && pilot.dazed <= 0) {
    const i = pilot.inp;
    inp = { pitch: -i.mz, turn: -i.mx, up: (i.b & BTN.SPRINT) !== 0, down: (i.b & BTN.SNEAK) !== 0, brake: (i.b & BTN.JUMP) !== 0 };
    if (game.planeChocked && !s.air) {
      // the getaway: the wheels stay chocked until the Golden Egg is aboard (phases/getaway.js)
      if (inp.up && game.time - (pilot.chockAt ?? -99) > 4) { pilot.chockAt = game.time; game.emit('nope', { why: 'The wheels are chocked until the Golden Egg is aboard' }, { to: pilot.id }); }
      inp = NO_PILOT_GROUND;
    }
    pilot.stats.flew = (pilot.stats.flew || 0) + s.speed * dt;
  }
  const wasAir = s.air;
  stepPlane(s, inp, dt, world);
  if (s.crash > 0) { crashPlane(game, pl, pilot); return; }
  if (!wasAir && s.air) game.emit('takeoff', { by: pilot ? pilot.id : 0 });
  if (wasAir && !s.air) {
    const hard = s.sink > PLANE.SINK_HARD;
    game.emit('touchdown', { sink: Math.round(s.sink * 10) / 10, hard: hard ? 1 : 0, by: pilot ? pilot.id : 0 });
    if (hard) {
      // a heavy landing is felt by everything aboard
      for (const e of [...game.eggs.values()]) if (e.state === EGG.CARGO) Eggs.damageEgg(game, e, 1, CAUSE.LANDING, pilot ? pilot.id : 0);
      for (const id of pl.seats) { const p = game.players.get(id); if (p) for (const eid of [...p.carry]) Eggs.damageEgg(game, game.eggs.get(eid), 1, CAUSE.LANDING, pilot ? pilot.id : 0); }
      game.note(`${pilot ? pilot.name : 'Somebody'} put the plane down hard`, 'plane');
    }
  }
  // the valley rim
  const lim = WORLD_HALF - 14;
  if (Math.abs(s.p[0]) > lim || Math.abs(s.p[2]) > lim) {
    if (!game.onPlaneOut || game.onPlaneOut(pl) === false) {
      // the high winds over the rim turn it back
      s.p[0] = Math.max(-lim, Math.min(lim, s.p[0])); s.p[2] = Math.max(-lim, Math.min(lim, s.p[2]));
      s.yaw = Math.atan2(-s.p[0], -s.p[2]);
    }
  }
  pl.flags = (s.air ? VF.AIRBORNE : 0) | (pilot || s.thr > 0.05 ? VF.ENGINE : 0) | (s.stall > 0.3 ? VF.STUCK : 0);
}
function crashPlane(game, pl, pilot) {
  const s = pl.s;
  pl.wrecked = true; pl.wreckT = 0; pl.flags = VF.WRECKED;
  const by = pilot ? pilot.id : 0;
  game.emit('planeCrash', { x: Math.round(s.p[0]), y: Math.round(s.p[1]), z: Math.round(s.p[2]), by });
  game.note(`${pilot ? pilot.name : 'Somebody'} crashed the plane`, 'plane');
  // nothing fragile survives a crash - least of all the Golden Egg
  for (const e of [...game.eggs.values()]) {
    if (e.state !== EGG.CARGO) continue;
    e.guard = 0; e.hp = Math.min(e.hp, 1);
    Eggs.damageEgg(game, e, 1, CAUSE.PLANE_CRASH, by);
  }
  for (const id of pl.seats) {
    const p = game.players.get(id);
    if (!p) continue;
    for (const eid of [...p.carry]) { const e = game.eggs.get(eid); e.guard = 0; e.hp = Math.min(e.hp, 1); Eggs.damageEgg(game, e, 1, CAUSE.PLANE_CRASH, by); }
  }
  ejectAll(game, pl, 3);
}

/**
 * Pull whoever is at the wheel (or the stick) out of a vehicle that is standing still.
 * The posse's answer to a driver nobody trusts.
 */
export function haulOut(game, p) {
  if (p.mount || p.dazed > 0 || p.team !== TEAM.POSSE || game.time - (p.lastHaul ?? -99) < HAUL_LOCK) return false;
  for (const v of game.vehicles) {
    const d = game.players.get(v.seats[0]);
    if (!d || d === p) continue;
    if (Math.hypot(v.s.p[0] - p.body.x, v.s.p[2] - p.body.z) > 4.2 || Math.abs(v.s.p[1] - p.body.y) > 3) continue;
    if (Math.hypot(v.s.v[0], v.s.v[2]) > 1.5 || (v.kind === MOUNT.PLANE && v.s.air)) continue;
    p.lastHaul = game.time;
    dismount(game, d, true);
    d.noMount = game.time + 4;
    d.noSeat = { v: v.id, until: game.time + HAUL_LOCK };
    // hauling a pilot out does not make anybody the pilot: the stick goes to a third rider
    if (v.kind === MOUNT.PLANE) p.noSeat = { v: v.id, until: game.time + HAUL_LOCK };
    d.busy = 0.8;
    game.emit('hauled', { id: d.id, by: p.id, v: v.id, plane: v.kind === MOUNT.PLANE ? 1 : 0 });
    game.note(`${p.name} hauled ${d.name} out of the ${v.kind === MOUNT.BUGGY ? 'buggy' : v.kind === MOUNT.PLANE ? 'plane' : 'saddle'}`, 'social');
    return true;
  }
  return false;
}

/**
 * The buggy's horn. Everyone hears it and everyone is told who leaned on it. On the trail that
 * is all it is. Beside a nest every bird within earshot turns to look and the nearest come over:
 * a way to draw eyes off a friend across the yard - or an "accident" to argue about at the fire.
 */
export const HORN_REST = 6; // seconds before the same hand may sound it at a nest again
const HORN_EARSHOT = 48;
const sneaking = (game) => (game.phase === PHASE.RAID || game.phase === PHASE.BOSS) && game.sub === 'sneak';
export function soundHorn(game, p, v = game.buggy) {
  p.lastHorn = game.time;
  const x = v.s.p[0], z = v.s.p[2], nest = sneaking(game);
  if (nest) {
    Birds.rouse(game, x, z, HORN_EARSHOT, 6);
    p.day.horns++;
    game.note(`${p.name} sounded the horn at ${game.nest.name}`, 'social');
  }
  game.emit('horn', { id: p.id, x: Math.round(x), z: Math.round(z), nest: nest ? 1 : 0 });
  return true;
}
/** Nobody drives during a raid, but anyone in the posse can lean in over the door. */
function hornInteractor(game, p) {
  if (p.team !== TEAM.POSSE || p.carry.length || !sneaking(game) || game.time - (p.lastHorn ?? -99) < HORN_REST) return null;
  const s = game.buggy.s, yaw = quatYaw(s.q);
  const dx = p.body.x - s.p[0], dz = p.body.z - s.p[2];
  const ahead = dx * Math.sin(yaw) + dz * Math.cos(yaw);
  if (ahead < 0 || dx * dx + dz * dz > 3 * 3 || Math.abs(s.p[1] - p.body.y) > 3 || (game.buggy.flags & VF.OVERTURNED)) return null;
  return { key: 'horn', kind: 'horn', id: game.buggy.id, time: 1.1, prio: 3, run: (g, pl) => soundHorn(g, pl) };
}

export function flip(game) {
  const bug = game.buggy;
  rightBuggy(bug.s, game.world);
  bug.overT = 0;
  game.emit('flipped', {});
}
export function rescue(game) {
  const bug = game.buggy, w = game.world;
  const n = w.nav.nodes[w.nearestNavNode(bug.s.p[0], bug.s.p[2])];
  const yaw = quatYaw(bug.s.q);
  const aboard = bug.seats.map((id) => game.players.get(id)).filter(Boolean);
  ejectAll(game, bug, 0);
  bug.s = makeBuggy(n.x, n.z, yaw, w);
  bug.wetT = 0; bug.overT = 0;
  // whoever went in with it is fished out with it, not left treading water in the middle of the lake
  aboard.forEach((p, i) => {
    const a = yaw + (i % 2 ? -1 : 1) * (Math.PI / 2 + (i >> 1) * 0.7);
    Players.placeAt(game, p, n.x + Math.sin(a) * 3, n.z + Math.cos(a) * 3, yaw);
  });
  // being fished out of a lake is not gentle on the cargo
  if (game.crate.count) Eggs.crackInCrate(game, 1, CAUSE.CRASH, 0);
  game.emit('rescued', { x: Math.round(n.x), z: Math.round(n.z) });
}

function vehicleInteractor(game, p) {
  if (p.mount) {
    const v = vehicleById(game, p.mount.id);
    if (v && v.kind === MOUNT.PLANE && v.s.air) return null; // no stepping out of a flying plane by accident
    return { key: 'off', kind: 'dismount', id: p.mount.id, time: 0.22, prio: 9, run: (g, pl) => dismount(g, pl) };
  }
  const gang = p.team === TEAM.BIRD; // a found-out Cuckoo may still borrow a horse to keep up, and nothing else
  const cargo = gang ? null : planeCargo(game, p);
  // an egg in the arms goes into the basket; lifting one back out is done from the tail, where
  // the basket is - anywhere else alongside, a free seat comes first (see the end of this)
  if (cargo && (cargo.kind === 'load' || atBasket(game.plane, p.body))) return cargo;
  if (game.buggyLocked) return cargo || hornInteractor(game, p); // nobody saddles up in the middle of a raid
  if ((p.noMount || 0) > game.time) return cargo;
  const b = p.body;
  let best = null, bd = 1e9, bseat = -1;
  for (const v of game.vehicles) {
    if (v.kind === MOUNT.BUGGY && (p.team !== TEAM.POSSE || holdsGolden(game, p))) continue; // the crate rides on it, and the Golden Egg never does
    if (gang && v.kind !== MOUNT.HORSE) continue;
    if (v.kind === MOUNT.PLANE && v.wrecked) continue; // nobody climbs into a wreck
    const dx = v.s.p[0] - b.x, dz = v.s.p[2] - b.z;
    const reach = v.kind === MOUNT.PLANE ? 5 : 3.6;
    if (dx * dx + dz * dz > reach * reach || Math.abs(v.s.p[1] - b.y) > 3) continue;
    if (v.kind === MOUNT.BUGGY && (v.flags & VF.OVERTURNED)) {
      if (Math.hypot(v.s.v[0], v.s.v[2]) > 1.5) continue;
      return { key: 'flip', kind: 'flip', id: v.id, time: 2.4, prio: 7, run: (g) => flip(g) };
    }
    if (Math.hypot(v.s.v[0], v.s.v[2]) > 4) continue;
    const defs = seatDefs(v);
    for (let i = 0; i < v.seats.length; i++) {
      if (v.seats[i]) continue;
      if (i === 0 && (p.carry.length || seatBarred(game, p, v, i))) continue;
      vehiclePoint(v, defs[i], _pt);
      // bias toward the driver's seat a little so an empty buggy gets a driver
      const d = Math.hypot(_pt[0] - b.x, _pt[2] - b.z) - (i === 0 ? 0.6 : 0);
      if (d < bd) { bd = d; best = v; bseat = i; }
    }
  }
  if (!best) return cargo;
  const v = best, seat = bseat;
  return { key: `m${v.id}s${seat}`, kind: 'mount', id: v.id, time: 0.22, prio: 4, label: seat === 0 ? 'drive' : 'ride', run: (g, pl) => mount(g, pl, v, seat) };
}
/** Standing at the tail of the plane, behind the last seat: within arm's reach of the egg basket. */
function atBasket(pl, b) {
  const yaw = quatYaw(pl.s.q);
  const along = (b.x - pl.s.p[0]) * Math.sin(yaw) + (b.z - pl.s.p[2]) * Math.cos(yaw);
  return along < (PLANE.SEATS[2][2] + PLANE.CARGO[2]) / 2;
}

/** Strap the Golden Egg into the plane, or lift it back out. */
function planeCargo(game, p) {
  const pl = game.plane;
  if (!pl || pl.wrecked || pl.s.air || pl.s.speed > 2) return null;
  const b = p.body;
  if (Math.hypot(pl.s.p[0] - b.x, pl.s.p[2] - b.z) > 5 || Math.abs(pl.s.p[1] - b.y) > 3) return null;
  const held = p.carry.length ? game.eggs.get(p.carry[0]) : null;
  if (held && held.kind === 1) {
    return {
      key: 'load', kind: 'load', id: pl.id, time: 0.8, prio: 9,
      run: (g, pl2) => { Eggs.setState(g, held, EGG.CARGO, { slot: 0 }); g.emit('loaded', { id: pl2.id, egg: held.id }); g.note(`${pl2.name} strapped the Golden Egg into the plane`, 'egg'); return true; },
    };
  }
  if (!p.carry.length) {
    let cargo = null;
    for (const e of game.eggs.values()) if (e.state === EGG.CARGO) { cargo = e; break; }
    if (cargo && !pl.seats[0]) {
      return {
        key: 'unload', kind: 'unload', id: pl.id, time: 1.1, prio: 3,
        run: (g, pl2) => { if (!Eggs.canCarry(g, pl2, cargo)) return false; Eggs.setState(g, cargo, EGG.CARRIED, { holder: pl2.id }); g.emit('unloaded', { id: pl2.id, egg: cargo.id }); return true; },
      };
    }
  }
  return null;
}
