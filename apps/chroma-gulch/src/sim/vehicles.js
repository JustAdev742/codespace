// Vehicles the posse can ride: the buggy (carries the crate), horses, and the plane.
// This module owns seats, mounting, and what vehicles do to the things around them.
import { MOUNT, TEAM, BTN, CAUSE, EGG } from '../shared/constants.js';
import { makeBuggy, stepBuggy, rightBuggy, buggyPoint, BUGGY } from '../shared/physics/buggy.js';
import { quatYaw, quatRotate } from '../shared/math.js';
import { WATER_Y } from '../shared/world.js';
import * as Players from './players.js';
import * as Eggs from './eggs.js';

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
  game.horses = [];
  game.plane = null;
  for (const hook of game.vehicleSpawners || []) hook(game);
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

export function mount(game, p, v, seat) {
  if (p.mount || v.seats[seat]) return false;
  if (seat === 0 && p.carry.length) return false; // the driver needs both hands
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
  for (const hook of game.vehicleUpdaters || []) hook(game, dt);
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
    driver.stats.drove += Math.abs(s.speed) * dt;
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
  ejectAll(game, bug, 0);
  bug.s = makeBuggy(n.x, n.z, yaw, w);
  bug.wetT = 0; bug.overT = 0;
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
  if (p.team === TEAM.BIRD) return null;
  const b = p.body;
  let best = null, bd = 1e9, bseat = -1;
  for (const v of game.vehicles) {
    if (v.kind === MOUNT.BUGGY && p.team !== TEAM.POSSE) continue; // the crate rides on it
    if (v.reserved && v.reserved !== p.id) continue;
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
      if (i === 0 && p.carry.length) continue;
      vehiclePoint(v, defs[i], _pt);
      // bias toward the driver's seat a little so an empty buggy gets a driver
      const d = Math.hypot(_pt[0] - b.x, _pt[2] - b.z) - (i === 0 ? 0.6 : 0);
      if (d < bd) { bd = d; best = v; bseat = i; }
    }
  }
  if (!best) return null;
  const v = best, seat = bseat;
  return { key: `m${v.id}s${seat}`, kind: 'mount', id: v.id, time: 0.22, prio: 4, label: seat === 0 ? 'drive' : 'ride', run: (g, pl) => mount(g, pl, v, seat) };
}
