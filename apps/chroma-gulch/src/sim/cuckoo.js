// The Cuckoo: a bird in a chameleon suit. Everything it can do that a loyal rider cannot
// lives here, and none of it is ever sent to anyone but the Cuckoo.
//
// SWAP is built so that no observer - and no packet - can tell it from an honest look in the
// crate. It is not a second mechanism that imitates the first: it IS the crate's "look inside"
// hold, on another button, with a different last line. Same place to stand, same prompt, same
// clock, same busy pose, same public event at the same point in the same tick; the egg keeps
// its id, its slot and its crack state, and even the dice it rolls are its own, so the rest of
// the world plays out exactly as it would have. Only a private flag on the server changes.
import { TEAM, BTN } from '../shared/constants.js';
import { Rng } from '../shared/rng.js';
import * as Eggs from './eggs.js';

export const WITNESS_R = 12; // nobody conscious this close to the crate, or it is not "alone"

export function install(game) {
  game.slyPeek = { btn: BTN.SWAP, ok: canSwap, run: swap };
  game.slyRng = new Rng((game.seed ^ 0x51ed270b) >>> 0);
}

export function findCuckoo(game) {
  const id = game.priv.cuckooId;
  return id ? game.players.get(id) || null : null;
}
/** The Cuckoo still wearing the suit (not yet voted out). */
export function hidden(game) {
  const c = findCuckoo(game);
  return c && c.team === TEAM.POSSE ? c : null;
}

/** Each morning the Cuckoo gets its day's sleight of hand (plus any card it won at the fire). */
export function newDay(game) {
  const c = hidden(game);
  if (!c) return;
  c.swaps = game.rules.cuckooSwaps + (c.bonusSwaps || 0);
  c.bonusSwaps = 0;
  c.whistleUsed = false;
}

export function isAlone(game, p) {
  const bug = game.buggy;
  for (const id of bug.seats) if (id && id !== p.id) return false;
  const c = Eggs.cratePos(game);
  for (const o of game.players.values()) {
    if (o === p || o.dazed > 0) continue;
    if (Math.hypot(o.body.x - c[0], o.body.z - c[2]) < WITNESS_R) return false;
  }
  return true;
}
const swappable = (game) => Eggs.crateEggs(game).filter((e) => !e.fake && e.kind !== 1);
/** May this player make a swap right now, given that the crate lid is theirs to lift? */
function canSwap(game, p) {
  return p.cuckoo && p.team === TEAM.POSSE && p.swaps > 0 && swappable(game).length > 0 && isAlone(game, p);
}

/** Run every tick in phases where the crate is in play: keeps the Cuckoo's own HUD honest. */
export function update(game) {
  const p = hidden(game);
  if (!p) return;
  const c = p.cand;
  p.canSwap = !!(c && c.alt && c.alt.ok(game, p));
}

function swap(game, p) {
  const pool = swappable(game);
  const intact = pool.filter((e) => e.hp >= 2);
  const e = game.slyRng.pick(intact.length ? intact : pool);
  // A painted stone: same id, same slot, same look. Nothing about the egg that is ever
  // replicated changes, so no packet is sent and no client can tell.
  e.fake = true;
  p.swaps--;
  p.stats.swaps++;
  game.priv.swapsDone = (game.priv.swapsDone || 0) + 1;
  // and then everything an honest look does, done by the honest look itself
  Eggs.inspectCrate(game, p);
  game.emit('swapped', { left: p.swaps, fakes: Eggs.crateTally(game).fake }, { to: p.id });
  game.note(`${p.name} swapped an egg for a fake`, 'cuckoo');
  return true;
}

export function fakesInCrate(game) {
  let n = 0;
  for (const e of Eggs.crateEggs(game)) if (e.fake) n++;
  return n;
}
