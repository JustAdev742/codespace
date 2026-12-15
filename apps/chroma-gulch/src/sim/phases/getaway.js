// THE GETAWAY: the Golden Egg is loose and the whole Roost wants it back. Carry it across
// the mesa to Skyhook Strip, strap it into the plane, and fly it out through Sundown Pass.
// It has three knocks in it and no more: a throw nobody catches, a hard landing and a fall
// each cost one (with a few seconds' grace between knocks), a trampling costs two, and a crash
// costs them all. Being knocked flat with it does not: it spills at the carrier's feet, whole.
// The posse wins the moment the plane clears the rim.
//
// Nothing here can be won by sitting on it, or by taking it where nobody can follow. The
// plane's wheels are chocked until the egg is aboard, so nobody can fly off, or into the rocks,
// without it. The egg stays on the mesa top, in a rider's arms or out of them, and never rides
// in the buggy. It can be taken out of a rider's arms, and then stays out of them (eggs.js); so
// can a pilot be hauled out of the seat (vehicles.js). What is left to a Cuckoo on the mesa is
// what the brief leaves it: a throw, a snatch, and the stick - if the posse lets it have it.
import { PHASE, TEAM, EGG } from '../../shared/constants.js';
import { BS } from '../../shared/birds.js';
import { TAU, clamp } from '../../shared/math.js';
import { runWorld, debugAction, riders, queueEnd, applyEnd, addInteractor, removeInteractor } from './common.js';
import * as Players from '../players.js';
import * as Eggs from '../eggs.js';
import * as Birds from '../birds.js';
import * as Combat from '../combat.js';
import * as Cuckoo from '../cuckoo.js';
import { updateBoss, findBoss, stagger } from '../boss.js';
import { makeResult } from '../results.js';

const RUN = { move: true, paint: true, interact: true, aim: true };
const BOSS_NAP = 30; // seconds Don Gallo stays down before he comes after his egg
export const GOLD_PEN = 97; // metres from the middle of the mesa: its flat top, all the way round (measured: 98 at the narrowest)
const WAVE_EVERY = 13;
const CHASER_BASE = 3, CHASER_PER_RIDER = 0.6; // five birds after a posse of four, eight after eight
const r1 = (v) => Math.round(v * 10) / 10;

const golden = (game) => { for (const e of game.eggs.values()) if (e.kind === 1) return e; return null; };
function aboard(game, e) {
  if (e.state === EGG.CARGO) return true;
  if (e.state !== EGG.CARRIED || e.holderBird) return false;
  const p = game.players.get(e.holder);
  return !!(p && p.mount && p.mount.id === game.plane.id);
}

/**
 * A turncoat that gets the Golden Egg back to the perch buys the gang time: once. It is the
 * turncoat's one great reversal, not a loop to run the clock out with - the second time it has
 * the egg it has to do what any bird would, and run.
 */
function perchInteractor(game, p) {
  if (game.phase !== PHASE.GETAWAY || p.team !== TEAM.BIRD || !p.carry.length || game.priv.getaway.reperched) return null;
  const h = game.nest.hoard;
  if (Math.hypot(p.body.x - h.x, p.body.z - h.z) > 3.2) return null;
  return {
    key: 'perch', kind: 'stash', id: 0, time: 0.6, prio: 8,
    run: (g, pl) => {
      const e = g.eggs.get(pl.carry[0]);
      if (!e) return false;
      const s = g.nest.eggSpots[0];
      Eggs.setState(g, e, EGG.NEST, { spot: 0, x: s.x, y: s.y, z: s.z });
      e.locked = true; g.priv.getaway.relock = 8; g.priv.getaway.reperched = true;
      g.emit('reperched', { id: pl.id });
      g.note(`${pl.name} put the Golden Egg back on its perch`, 'egg');
      return true;
    },
  };
}

export default {
  enter(game) {
    const nest = game.nest, w = game.world, rules = game.rules;
    game.buggyLocked = false;
    const strip = w.airstrips.find((a) => a.id === 'roost');
    // whatever is left of the guard clears off; the old rooster lies where he fell
    for (let i = game.birds.length - 1; i >= 0; i--) if (game.birds[i].kind !== 'boss') game.birds.splice(i, 1);
    game.projectiles.length = 0;
    const arena = { x: w.mesa.x, z: w.mesa.z, r: w.mesa.r - 5 };
    game.priv.getaway = { arena, wave: 6, waves: 0, relock: 0, nap: BOSS_NAP, ctx: { hoard: nest.hoard, crate: [0, 0, 0], arena: null, runnersMaySteal: false } };
    game.planeChocked = true;
    game.goldPen = [w.mesa.x, w.mesa.z, GOLD_PEN];
    game.state = { limit: rules.getawayTime, strip: [strip.ax, strip.az, strip.bx, strip.bz], egg: null, map: rules.planeMap ? 1 : 0, nap: BOSS_NAP, boss: null };
    game.sub = 'run';
    for (const p of game.list()) {
      p.hidden = 0; p.leaving = false;
      // the old rooster is down: the posse gets its second wind for the run to the plane
      if (p.team !== TEAM.BIRD) { p.dazed = 0; p.hp = p.maxHp; p.fakeDmg = 0; }
    }
    game.emit('secondWind', {});
    addInteractor(game, perchInteractor);
    game.onGoldenBroken = () => queueEnd(game, makeResult(game, 'cuckoo', 'golden-broken'));
    game.onPlaneOut = (pl) => {
      const e = golden(game);
      if (!e || e.hp <= 0 || !aboard(game, e) || pl.wrecked) return false;
      if (e.state === EGG.CARRIED) { const p = game.players.get(e.holder); const i = p.carry.indexOf(e.id); if (i >= 0) p.carry.splice(i, 1); }
      Eggs.setState(game, e, EGG.DELIVERED);
      game.note('The Golden Egg was flown out of the valley', 'end');
      queueEnd(game, makeResult(game, 'posse', 'golden-out'));
      return true;
    };
    game.debugSkip = () => {
      // tests: put the egg aboard and the plane over the rim
      const e = golden(game);
      if (e && e.state !== EGG.SMASHED) { Eggs.setState(game, e, EGG.CARGO, { slot: 0 }); game.onPlaneOut(game.plane); }
    };
    game.debugCmd = (cmd) => {
      if (cmd === 'smash') { const e = golden(game); if (e) { e.guard = 0; e.hp = 1; Eggs.damageEgg(game, e, 1, 'drop', 0); } } else if (cmd === 'timeout') game.subT = 1e9;
      else return false;
      return true;
    };
  },
  exit(game) { removeInteractor(game, perchInteractor); game.onPlaneOut = null; game.onGoldenBroken = null; game.debugCmd = null; game.slowT = 0; game.planeChocked = false; game.goldPen = null; },

  update(game, dt) {
    if (applyEnd(game)) return;
    const g = game.priv.getaway, st = game.state, rules = game.rules, nest = game.nest;
    runWorld(game, dt, RUN);
    Combat.update(game, dt, 'fight');
    Combat.runPending(game, dt);
    Cuckoo.update(game, dt);

    const e = golden(game);
    if (g.relock > 0) { g.relock -= dt; if (g.relock <= 0 && e) e.locked = false; }
    if (e) {
      const pos = Eggs.eggPos(game, e, [0, 0, 0]);
      st.egg = [e.state, r1(pos[0]), r1(pos[2]), e.hp, e.state === EGG.CARRIED && !e.holderBird ? e.holder : 0, aboard(game, e) ? 1 : 0];
    }
    game.planeChocked = !(e && aboard(game, e));

    // the chase: a fresh pair from the Roost every few seconds, as long as the egg is on the ground
    g.wave -= dt;
    const inAir = game.plane.s.air;
    if (g.wave <= 0 && !inAir) {
      g.wave = WAVE_EVERY;
      // the chase is as big as the posse it is after. Birds on the floor count: knocking them
      // down buys a breather, it does not call up more
      let n = 0;
      for (const b of game.birds) if (b.kind !== 'boss') n++;
      const cap = clamp(Math.round(CHASER_BASE + riders(game).length * CHASER_PER_RIDER), 5, 9);
      let took = 0;
      for (let i = 0; i < 2 && n < cap; i++, n++, took++) {
        const a = game.rng.range(0, TAU);
        const b = Birds.addBird(game, 'pecker', nest.x + Math.sin(a) * 6, nest.z + Math.cos(a) * 6, { gang: nest.gang, yaw: a, mode: 'fight' });
        b.nest = nest; b.state = BS.CHASE; b.cd = 1.2;
      }
      // announced only when somebody actually takes wing; the first time is the news, the rest are reinforcements
      if (took) { game.emit('pursuit', { n: took, first: g.waves ? 0 : 1 }); g.waves++; }
    }
    Eggs.cratePos(game, g.ctx.crate);
    Birds.updateCombat(game, dt, g.ctx);

    // Don Gallo sleeps it off, then comes for his egg
    const boss = findBoss(game);
    if (boss) {
      if (boss.boss.act === 'down') {
        g.nap -= dt;
        st.nap = Math.max(0, Math.ceil(g.nap));
        Birds.settle(game, boss);
        if (g.nap <= 0) {
          boss.hp = boss.maxHp * 0.3; boss.boss.phase = 3; boss.boss.act = 'idle'; boss.boss.cd = 1; boss.boss.enraged = true;
          boss.state = BS.CHASE;
          boss.onDown = (gm, b) => {
            // floored again: he is down for a while, and it takes a real beating to floor him the next time
            b.hp = b.maxHp * 0.12;
            if (b.boss.act === 'stagger') return; // already on the floor: one fall, one announcement
            stagger(gm, b, 9);
            gm.emit('bossDown', { x: Math.round(b.x), z: Math.round(b.z), again: 1 });
          };
          game.emit('bossUp', {});
          game.note('Don Gallo got back up', 'boss');
        }
      } else if (!inAir) updateBoss(game, boss, dt, g.arena);
      else { Birds.settle(game, boss); st.boss = null; } // he stands and watches it go: no warning is left painted on the mesa
    }

    if (game.subT >= rules.getawayTime && !inAir) {
      game.note('The posse ran out of time on the mesa', 'end');
      queueEnd(game, makeResult(game, 'birds', 'grounded'));
    }
  },

  actions: {
    dbg: debugAction,
    toss: Combat.ACTIONS.toss,
    pebble: Combat.ACTIONS.pebble,
    flinch: Combat.ACTIONS.flinch,
    faint: Combat.ACTIONS.faint,
  },
};
export { riders, Players };
