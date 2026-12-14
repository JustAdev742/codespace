// THE SHOWDOWN: the alarm is up and the stealth raid becomes a top-down brawl over the
// clutch. Eggs in the crate are the posse's; eggs in the hoard (and in a beak) are the gang's;
// eggs still lying in the outlying clutches are anybody's, and both sides run for them.
// Hold the lion's share for long enough and the nest is yours - but nobody fights with an
// egg in their arms, and a dropped egg is a cracked egg.
import { PHASE, TEAM, EGG, CAUSE } from '../../shared/constants.js';
import { BS } from '../../shared/birds.js';
import { runWorld, FIGHT, debugAction, finishNest, addInteractor, removeInteractor, reportFakes } from './common.js';
import * as Eggs from '../eggs.js';
import * as Birds from '../birds.js';
import * as Combat from '../combat.js';
import * as Cuckoo from '../cuckoo.js';

export const GRACE = 15; // the scramble: seconds before either side's hold starts to count
const RUSH_AT = 2;
export const MUSTER = 4; // seconds the gang spends flocking to the hoard before it fights
const END_TIME = 4.5;
const HOLD_DECAY = 1.5; // a broken hold drains this many times faster than it built
const HOARD_REACH = 3.1;
const SIT_R = 3.4; // the sitter keeps the hoard shut while she is this close to it and on her feet

/** The hoard is sat on: nobody lifts an egg from under her. Knock her down, or draw her off it. */
export function hoardSatOn(game) {
  const h = game.nest.hoard;
  for (const b of game.birds) {
    if (b.kind !== 'sitter' || b.state === BS.DOWN || b.stun > 0) continue;
    if (Math.hypot(b.x - h.x, b.z - h.z) < SIT_R) return true;
  }
  return false;
}

/** Posse can lift eggs back out of the hoard; a turncoat can stash what it grabbed. */
function hoardInteractor(game, p) {
  if (game.phase !== PHASE.SHOWDOWN || game.sub !== 'fight' || p.mount || !game.nest) return null;
  const h = game.nest.hoard;
  if (Math.hypot(p.body.x - h.x, p.body.z - h.z) > HOARD_REACH) return null;
  if (p.team === TEAM.BIRD) {
    if (!p.carry.length) return null;
    return {
      key: 'stash', kind: 'stash', id: 0, time: 0.4, prio: 8, canRepeat: true,
      run: (g, pl) => {
        const e = g.eggs.get(pl.carry[pl.carry.length - 1]);
        if (!e) return false;
        Eggs.setState(g, e, EGG.HOARD);
        g.emit('hoarded', { b: 0, id: pl.id, egg: e.id });
        return true;
      },
    };
  }
  const id = game.hoard.find((x) => x);
  const e = id ? game.eggs.get(id) : null;
  if (!e || !Eggs.canCarry(game, p, e)) return null;
  if (hoardSatOn(game)) return { key: 'sat', kind: 'locked', id: 0, time: 1e9, prio: 5, label: 'sat on' };
  return { key: 'hoard', kind: 'pickup', id: e.id, time: 0.6, prio: 5, canRepeat: true, run: (g, pl) => (hoardSatOn(g) ? false : Eggs.pickUp(g, pl, e)) };
}

function conclude(game, winner, why) {
  if (game.sub !== 'fight') return;
  const st = game.state, f = game.priv.fight;
  f.winner = winner;
  st.winner = winner; st.why = why;
  game.slowT = 0;
  if (winner === 'posse') {
    game.emit('showdownWon', { why });
    game.note(`The posse won the showdown at ${game.nest.name}`, 'fight');
    for (const b of game.birds) { b.wind = 0; b.stun = 0; if (b.carry) { const e = game.eggs.get(b.carry); if (e) Eggs.setState(game, e, EGG.LOOSE, { x: b.x, y: b.y + 0.4, z: b.z, rest: true }); } }
  } else {
    // routed: the gang takes back half of what the posse lifted from this nest, and the crate
    // gets a kicking on the way out
    for (const p of game.list()) if (p.team !== TEAM.BIRD) Eggs.dropAll(game, p, CAUSE.ROUT);
    const mine = Eggs.crateEggs(game).filter((e) => e.clutch);
    game.rng.shuffle(mine);
    const lost = Math.ceil(mine.length / 2);
    for (let i = 0; i < lost; i++) Eggs.removeEgg(game, mine[i]);
    f.lost = lost;
    st.lost = lost;
    if (game.crate.count > 0) Eggs.crackInCrate(game, 1, CAUSE.ROUT, 0, false);
    game.emit('showdownLost', { why, lost });
    game.note(`The posse was run off ${game.nest.name} and lost ${lost} egg${lost === 1 ? '' : 's'}`, 'fight');
  }
  game.setSub(winner === 'posse' ? 'won' : 'lost');
}

export default {
  enter(game) {
    const nest = game.nest, rules = game.rules, a = nest.arena;
    game.buggyLocked = true;
    const fighters = game.list().filter((p) => p.team !== TEAM.BIRD).length;
    Birds.toShowdown(game, nest, fighters);
    // the gang's own clutch goes under the sitter with the rest of the hoard
    for (const e of [...game.eggs.values()]) if (e.clutch && e.state === EGG.NEST && Eggs.inCentralClutch(game, e)) Eggs.setState(game, e, EGG.HOARD);
    const c = Eggs.clutchCount(game);
    const target = Math.max(1, Math.min(Math.ceil(c.total * rules.holdShare), c.total - c.smashed));
    for (const p of game.list()) { p.leaving = false; p.hidden = 0; }
    const alarm = game.priv.alarm || { how: 'seen', by: 0 };
    game.priv.fight = { holdP: 0, holdB: 0, lost: 0, winner: '', opts: { ...FIGHT, arena: [a.x, a.z, a.r] }, ctx: { hoard: nest.hoard, crate: [0, 0, 0], arena: a, runnersMaySteal: true } };
    game.state = {
      total: c.total, target, p: c.crate, b: c.bird, f: c.field + c.loose, hp: 0, hb: 0, limit: rules.showdownTime, hold: rules.holdTime, grace: GRACE, muster: MUSTER,
      how: alarm.how, by: alarm.by, arena: [a.x, a.z, a.r],
    };
    reportFakes(game, 'fight');
    game.sub = 'fight';
    addInteractor(game, hoardInteractor);
    game.debugSkip = () => conclude(game, 'posse', 'debug');
    game.debugCmd = (cmd) => {
      if (cmd === 'win') conclude(game, 'posse', 'debug');
      else if (cmd === 'lose') conclude(game, 'birds', 'debug');
      else return false;
      return true;
    };
  },
  exit(game) { removeInteractor(game, hoardInteractor); game.debugCmd = null; game.slowT = 0; },

  update(game, dt) {
    const f = game.priv.fight, st = game.state, rules = game.rules;
    runWorld(game, dt, f.opts);
    Combat.update(game, dt, 'fight');
    Combat.runPending(game, dt);
    Cuckoo.update(game, dt);
    if (game.sub !== 'fight') {
      // the losers clear out: birds scatter from a won nest, and stand crowing over a lost one
      const a = game.nest.arena;
      for (const b of game.birds) {
        if (b.state === BS.DOWN) continue;
        if (f.winner === 'posse') { Birds.moveToward(game, b, b.x + (b.x - a.x) * 4 + 1, b.z + (b.z - a.z) * 4 + 1, b.def.run * 1.2, dt, 0.5); b.head = b.yaw; b.state = BS.RETURN; } else { b.vx = b.vz = 0; b.state = BS.IDLE; }
        Birds.settle(game, b);
      }
      Birds.updateProjectiles(game, dt);
      if (game.subT >= END_TIME) finishNest(game, { outcome: f.winner === 'posse' ? 'won' : 'lost', lost: f.lost });
      return;
    }
    Eggs.cratePos(game, f.ctx.crate);
    f.ctx.muster = MUSTER - game.subT;
    Birds.updateCombat(game, dt, f.ctx);

    const c = Eggs.clutchCount(game);
    st.p = c.crate; st.b = c.bird; st.f = c.field + c.loose; st.sat = hoardSatOn(game) ? 1 : 0;
    // smashed eggs lower the bar, so a hold is always possible
    const target = Math.max(1, Math.min(Math.ceil(c.total * rules.holdShare), c.total - c.smashed));
    st.target = target;
    // the posse is within a couple of eggs of winning: every bird that can run goes for the crate
    f.ctx.rush = c.crate >= target - RUSH_AT;
    st.rush = f.ctx.rush ? 1 : 0;
    if (game.subT > GRACE) {
      f.holdP = c.crate >= target ? f.holdP + dt : Math.max(0, f.holdP - dt * HOLD_DECAY);
      f.holdB = c.bird >= target ? f.holdB + dt : Math.max(0, f.holdB - dt * HOLD_DECAY);
    }
    st.hp = Math.round((f.holdP / rules.holdTime) * 100) / 100;
    st.hb = Math.round((f.holdB / rules.holdTime) * 100) / 100;
    if (f.holdP >= rules.holdTime) return conclude(game, 'posse', 'hold');
    if (f.holdB >= rules.holdTime) return conclude(game, 'birds', 'hold');
    if (c.total - c.smashed === 0) return conclude(game, 'birds', 'smashed');
    if (game.subT >= rules.showdownTime) return conclude(game, c.crate > c.bird ? 'posse' : 'birds', 'time');
  },

  actions: {
    dbg: debugAction,
    toss: Combat.ACTIONS.toss,
    pebble: Combat.ACTIONS.pebble,
    flinch: Combat.ACTIONS.flinch,
    faint: Combat.ACTIONS.faint,
  },
};
