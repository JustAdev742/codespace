// THE ROOST: the last nest. Don Gallo sleeps behind the Golden Egg's dais with his watch posted
// around him. Creep in close enough unseen and the fight opens with an ambush; get spotted (or let
// somebody whistle) and he wakes with his whole guard at his back. Either way it ends in a
// top-down boss fight - see ../boss.js - and when he drops, the Golden Egg is loose.
import { PHASE, TEAM, EGG } from '../../shared/constants.js';
import { BS } from '../../shared/birds.js';
import { clamp } from '../../shared/math.js';
import { runWorld, FREE, FIGHT, debugAction, riders, queueEnd, applyEnd } from './common.js';
import * as Players from '../players.js';
import * as Eggs from '../eggs.js';
import * as Birds from '../birds.js';
import * as Combat from '../combat.js';
import * as Cuckoo from '../cuckoo.js';
import * as Vehicles from '../vehicles.js';
import { spawnBoss, updateBoss, wake, enrage, findBoss, forceAct, telegraph } from '../boss.js';
import { makeResult } from '../results.js';
import { WHISTLE_FUSE } from './raid.js';

export const AMBUSH_R = 9; // this close to him unseen, and the posse gets the first move
const SNEAK_LIMIT = 100;
const DOWN_TIME = 6;
const r6 = (v) => Math.round(v / 6) * 6;

const golden = (game) => { for (const e of game.eggs.values()) if (e.kind === 1) return e; return null; };

function startFight(game, ambush, by) {
  if (game.sub !== 'sneak') return;
  const f = game.priv.boss, rng = game.rng;
  const n = riders(game).length;
  f.ambush = ambush;
  // the watch becomes his bodyguard; in an ambush most of them never get there
  let keep = ambush ? 1 : clamp(n - 2, 2, 4);
  for (let i = game.birds.length - 1; i >= 0; i--) {
    const b = game.birds[i];
    if (b.kind === 'boss') continue;
    b.meters.clear(); b.alert = 0; b.squawk = 0; b.boost = 0; b.flying = false; b.alt = 0;
    if (b.kind === 'megaGull' || b.kind === 'miniEmu') { b.mode = 'fight'; b.state = BS.CHASE; b.cd = rng.range(0.8, 2); continue; }
    if (keep <= 0) { game.birds.splice(i, 1); continue; }
    keep--;
    Birds.retype(b, keep % 3 === 0 ? 'spitter' : 'pecker');
    b.mode = 'fight'; b.state = BS.CHASE; b.t = 0; b.cd = rng.range(0.8, 2); b.wind = 0;
  }
  const boss = findBoss(game);
  wake(game, boss, ambush);
  telegraph(game, boss); // on the wire with the news that he is awake, not a tick behind it
  game.state.how = ambush ? 'ambush' : 'alarm';
  game.state.by = by ? by.id : 0;
  if (by && !ambush) by.day.spotted++;
  for (const p of game.list()) p.hidden = 0;
  game.emit('bossWake', { ambush: ambush ? 1 : 0, by: by ? by.id : 0 });
  game.note(ambush ? 'The posse ambushed Don Gallo' : 'Don Gallo woke with his guard around him', 'boss');
  game.setSub('fight');
}

function bossDown(game, b) {
  if (game.sub !== 'fight') return;
  b.boss.act = 'down'; b.boss.t = 0; b.boss.dur = 0; b.armor = 0; b.vx = b.vz = 0; b.alt = 0;
  b.state = BS.DOWN;
  telegraph(game, b); // whatever he was in the middle of, it is over
  // the Golden Egg rolls off its perch, gently, toward the way in
  const e = golden(game), nest = game.nest;
  if (e && e.state === EGG.NEST) {
    const x = nest.hoard.x + Math.sin(nest.entry) * 2.6, z = nest.hoard.z + Math.cos(nest.entry) * 2.6;
    Eggs.setState(game, e, EGG.LOOSE, { x, y: game.world.heightAt(x, z) + Eggs.GOLDEN_R, z, rest: true });
  }
  if (e) e.locked = false;
  for (const m of game.birds) if (m.kind !== 'boss' && m.state !== BS.DOWN) Birds.down(game, m);
  game.projectiles.length = 0;
  for (const p of riders(game)) Players.addSuper(game, p, 0.3);
  game.emit('bossDown', { x: Math.round(b.x), z: Math.round(b.z) });
  game.note('Don Gallo went down', 'boss');
  game.setSub('down');
}

export default {
  enter(game) {
    const nest = game.nest, rules = game.rules, w = game.world;
    game.buggyLocked = true;
    const [gold] = Eggs.layClutch(game, nest);
    gold.locked = true; // nobody lifts it from under him
    Birds.spawnForNest(game, nest);
    Vehicles.bringHorses(game, nest.staging.x + Math.cos(nest.staging.yaw) * 8, nest.staging.z - Math.sin(nest.staging.yaw) * 8, nest.staging.yaw);
    const boss = spawnBoss(game, nest, riders(game).length);
    boss.onDown = (g, b) => bossDown(g, b);
    // the plane waits at Skyhook Strip, unless somebody already flew it up here
    const strip = w.airstrips.find((a) => a.id === 'roost'), pl = game.plane;
    const here = !pl.s.air && !pl.wrecked && Math.hypot(pl.s.p[0] - w.mesa.x, pl.s.p[2] - w.mesa.z) < w.mesa.r - 11 && pl.s.p[1] > w.mesa.top - 3;
    if (!here) Vehicles.parkPlane(game, strip.ax + (strip.bx - strip.ax) * 0.07, strip.az + (strip.bz - strip.az) * 0.07, strip.heading);
    const arena = { x: nest.x, z: nest.z, r: nest.r + 6 };
    game.priv.boss = { arena, ambush: false, opts: { ...FIGHT, arena: [arena.x, arena.z, arena.r] }, ctx: { hoard: nest.hoard, crate: [0, 0, 0], arena, runnersMaySteal: false } };
    game.priv.fuse = 0;
    for (const p of game.list()) {
      p.leaving = false; p.hidden = 0; p.whistleUsed = false;
      if (p.team === TEAM.BIRD) Players.placeAt(game, p, nest.hoard.x + 4, nest.hoard.z + 3);
    }
    game.state = { limit: SNEAK_LIMIT, arena: [arena.x, arena.z, arena.r], boss: null, tod: rules.timeOfDay, how: '', by: 0, time: rules.bossTime };
    game.sub = 'sneak';
    game.onAlarm = (bird, p) => startFight(game, false, p);
    game.onGoldenBroken = () => queueEnd(game, makeResult(game, 'cuckoo', 'golden-broken'));
    game.debugSkip = () => {
      if (game.sub === 'sneak') startFight(game, false, null);
      else if (game.sub === 'fight') { const b = findBoss(game); b.invuln = 0; b.hp = 1; Birds.damageBird(game, b, 50, {}); } else game.subT = 1e9;
    };
    game.debugCmd = (cmd, m, p) => {
      if (cmd === 'ambush') startFight(game, true, p);
      else if (cmd === 'bosshp') { const b = findBoss(game); b.hp = b.maxHp * clamp(+m.f || 0.5, 0.01, 1); }
      else if (cmd === 'act') { const b = findBoss(game); if (b) forceAct(b, typeof m.n === 'string' ? m.n : ''); } else return false;
      return true;
    };
  },
  exit(game) { game.onAlarm = null; game.debugCmd = null; game.slowT = 0; },

  update(game, dt) {
    if (applyEnd(game)) return;
    const f = game.priv.boss, rules = game.rules;
    if (game.sub === 'sneak') {
      runWorld(game, dt, FREE);
      Combat.update(game, dt, 'raid');
      Combat.runPending(game, dt);
      Cuckoo.update(game, dt);
      Birds.updateStealth(game, dt);
      if (game.sub !== 'sneak') return;
      if (game.priv.fuse > 0) { game.priv.fuse -= dt; if (game.priv.fuse <= 0) return startFight(game, false, null); }
      const boss = findBoss(game);
      for (const p of riders(game)) {
        if (p.dazed > 0 || Math.hypot(p.body.x - boss.x, p.body.z - boss.z) > AMBUSH_R) continue;
        return startFight(game, true, p);
      }
      if (game.subT >= SNEAK_LIMIT) startFight(game, false, null);
      return;
    }
    runWorld(game, dt, f.opts);
    Combat.update(game, dt, 'fight');
    Combat.runPending(game, dt);
    Cuckoo.update(game, dt);
    const boss = findBoss(game);
    if (game.sub === 'down') {
      if (boss) Birds.settle(game, boss);
      if (game.subT >= DOWN_TIME) game.setPhase(PHASE.GETAWAY);
      return;
    }
    Eggs.cratePos(game, f.ctx.crate);
    Birds.updateCombat(game, dt, f.ctx);
    if (!boss) return;
    updateBoss(game, boss, dt, f.arena);
    if (game.subT > rules.bossTime) enrage(game, boss);
  },

  actions: {
    dbg: debugAction,
    toss: Combat.ACTIONS.toss,
    pebble: Combat.ACTIONS.pebble,
    flinch: Combat.ACTIONS.flinch,
    faint: Combat.ACTIONS.faint,
    whistle(game, p) {
      if (game.sub !== 'sneak' || !p.cuckoo || p.team !== TEAM.POSSE || p.whistleUsed || p.dazed > 0 || game.priv.fuse > 0) return false;
      p.whistleUsed = true;
      game.priv.fuse = WHISTLE_FUSE;
      game.priv.whistles = (game.priv.whistles || 0) + 1;
      Birds.rouse(game, game.nest.x, game.nest.z, 200, 12);
      game.emit('whistle', { x: r6(p.body.x), z: r6(p.body.z), t: WHISTLE_FUSE });
      game.note(`${p.name} whistled for the gang`, 'cuckoo');
    },
  },
};
