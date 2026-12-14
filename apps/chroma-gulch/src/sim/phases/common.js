// Systems that run in every playable phase.
import * as Players from '../players.js';
import * as Vehicles from '../vehicles.js';
import * as Eggs from '../eggs.js';
import { TEAM } from '../../shared/constants.js';

/** Step movement, vehicles and loose eggs. `opts` is passed to Players.updatePlayers. */
export function runWorld(game, dt, opts) {
  Players.updatePlayers(game, dt, opts);
  Vehicles.update(game, dt);
  Eggs.updateLoose(game, dt);
}
export const FREE = { move: true, paint: true, interact: true, aim: false };
export const FIGHT = { move: true, paint: true, interact: true, aim: true };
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

/** Debug-only shortcuts used by tests and tooling; off unless the Game was created with debug:true. */
export function debugAction(game, p, m) {
  if (!game.opts.debug) return false;
  if (m.cmd === 'skip' && game.debugSkip) game.debugSkip();
  else if (m.cmd === 'tp' && Number.isFinite(m.x) && Number.isFinite(m.z)) Players.placeAt(game, p, m.x, m.z);
  else if (m.cmd === 'super') p.superCharge = 1;
  else return false;
  return true;
}
