// Systems that run in every playable phase.
import * as Players from '../players.js';
import * as Vehicles from '../vehicles.js';
import * as Eggs from '../eggs.js';
import * as Birds from '../birds.js';
import * as Cuckoo from '../cuckoo.js';
import { TEAM, PHASE } from '../../shared/constants.js';

/** Step movement, vehicles and loose eggs. `opts` is passed to Players.updatePlayers. */
export function runWorld(game, dt, opts) {
  Players.updatePlayers(game, dt, opts);
  Vehicles.update(game, dt);
  Eggs.updateLoose(game, dt);
}
export const FREE = { move: true, paint: true, interact: true, aim: false };
export const FIGHT = { move: true, paint: true, interact: true, aim: true, arena: null };
export const STILL = { move: false, paint: false, interact: false, aim: false };

/** Majority winner of a { voterId: choice } map; ties go to `tiebreak(choices)`. */
export function tally(votes, choices, tiebreak) {
  const count = new Map(choices.map((c) => [c, 0]));
  for (const v of Object.values(votes)) if (count.has(v)) count.set(v, count.get(v) + 1);
  let best = -1, top = [];
  for (const [c, n] of count) { if (n > best) { best = n; top = [c]; } else if (n === best) top.push(c); }
  return { winner: top.length === 1 ? top[0] : tiebreak(top), counts: Object.fromEntries(count), tied: top.length > 1 };
}
export const voters = (game) => game.list().filter((p) => p.team === TEAM.POSSE);

/**
 * "Count the fakes" (a poll rule): at every stop of the day the crate says how many painted
 * stones are in it. The number is public and so is the moment, which is the point: it pins a swap
 * to one stretch of the day, and the posse knows who was near the crate in it.
 * `stop`: 'dawn' | 'nest' | 'fight'. (The campfire counts the crate out in full anyway.)
 */
export function reportFakes(game, stop) {
  if (!game.rules.fakeCount) return;
  const n = Cuckoo.fakesInCrate(game);
  game.state.fakes = n;
  game.emit('fakeReport', { n, stop });
  game.note(`Crate check (${stop}): ${n} fake${n === 1 ? '' : 's'} inside`, 'egg');
}

/** Debug-only shortcuts used by tests and tooling; off unless the Game was created with debug:true. */
export function debugAction(game, p, m) {
  if (!game.opts.debug) return false;
  if (m.cmd === 'skip' && game.debugSkip) game.debugSkip();
  else if (m.cmd === 'tp' && Number.isFinite(m.x) && Number.isFinite(m.z)) Players.placeAt(game, p, m.x, m.z);
  else if (m.cmd === 'super') p.superCharge = 1;
  else if (m.cmd === 'cuckoo' && game.phase !== PHASE.LOBBY) {
    // hand the Cuckoo's part to this player, or with {id} to somebody else
    const c = game.players.get(m.id) || p;
    for (const o of game.players.values()) if (o.cuckoo) { o.cuckoo = false; o.swaps = 0; o.card = null; o.canSwap = false; }
    c.cuckoo = true; c.skew = c.skew || 1; c.team = TEAM.POSSE; c.swaps = game.rules.cuckooSwaps; c.whistleUsed = false;
    game.priv.cuckooId = c.id; game.syncAll = true; game.rosterDirty = true;
  }
  else if (m.cmd === 'day' && game.phase !== PHASE.LOBBY) {
    // straight to the morning of day n (1..DAYS), crate and roles as they stand
    game.day = Math.max(1, Math.min(9, Math.floor(Number.isFinite(m.n) ? m.n : 1))) - 1;
    game.nextDay();
    game.setPhase(PHASE.TRAIL);
  }
  else if (game.debugCmd && game.debugCmd(m.cmd, m, p) !== false) return true;
  else return false;
  return true;
}

/** Phase-scoped interactors: add on enter, remove on exit. */
export function addInteractor(game, fn) { if (!game.interactors.includes(fn)) game.interactors.push(fn); }
export function removeInteractor(game, fn) { const i = game.interactors.indexOf(fn); if (i >= 0) game.interactors.splice(i, 1); }

/** Everyone who is not flying with the gang: the posse and any Lone Rangers. */
export const riders = (game) => game.list().filter((p) => p.team !== TEAM.BIRD);
export function nearBuggy(game, p, r) {
  const b = game.buggy.s.p;
  return Math.hypot(p.body.x - b[0], p.body.z - b[2]) < r;
}

/**
 * The posse is done with a nest: stow what made it back to the buggy, leave the rest to the
 * gang, strike the set and make camp.
 * @param res { outcome: 'clean' | 'sweep' | 'dawn' | 'won' | 'lost', lost?: number }
 */
export function finishNest(game, res) {
  const nest = game.nest, bp = game.buggy.s.p;
  let stowed = 0;
  if (res.outcome !== 'lost') stowed = Eggs.stowCarried(game, { x: bp[0], z: bp[2], r: 18 });
  const c = Eggs.clutchCount(game);
  Birds.clear(game);
  Eggs.sweepField(game);
  game.pending.length = 0; game.slowT = 0;
  for (const p of game.list()) { p.leaving = false; p.hidden = 0; p.quick = null; p.brace = false; p.dazed = 0; p.hp = p.maxHp; p.fakeDmg = 0; }
  if (!game.visited.includes(nest.id)) game.visited.push(nest.id);
  // nobody the wiser: a raid that never raised the alarm is worth more than its eggs
  const clean = (res.outcome === 'clean' || res.outcome === 'sweep') && !game.priv.alarm;
  if (clean) game.priv.cleanRaids = (game.priv.cleanRaids || 0) + 1;
  game.priv.dayResult = {
    nest: nest.id, name: nest.name, outcome: res.outcome, haul: c.crate, clutch: c.total, smashed: c.smashed, lost: res.lost || 0, stowed,
    alarm: game.priv.alarm || null, clean,
  };
  game.note(`${nest.name}: the posse left with ${c.crate} of ${c.total} eggs (${res.outcome})`, 'day');
  game.setPhase(PHASE.CAMPFIRE);
}

/**
 * Session-ending events can fire deep inside a tick (an egg breaking mid-physics), so they
 * are parked here and applied at the top of the next update.
 */
export function queueEnd(game, result) { if (!game.priv.pendingEnd) game.priv.pendingEnd = result; }
export function applyEnd(game) {
  const r = game.priv.pendingEnd;
  if (!r) return false;
  game.priv.pendingEnd = null;
  game.endSession(r);
  return true;
}
