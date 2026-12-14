// The Cuckoo: a bird in a chameleon suit. Everything it can do that a loyal rider cannot
// lives here, and none of it is ever sent to anyone but the Cuckoo.
//
// SWAP is built so no observer - and no packet - can tell it from an honest look in the
// crate: same duration, same public event, same busy pose, and the egg keeps its id, its
// slot and its crack state. Only a private flag on the server changes.
import { TEAM, BTN } from '../shared/constants.js';
import * as Eggs from './eggs.js';

export const WITNESS_R = 12; // nobody conscious this close to the crate, or it is not "alone"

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

/** Run every tick in phases where the crate is in play. */
export function update(game, dt) {
  const p = hidden(game);
  if (!p) return;
  const can = p.swaps > 0 && !p.mount && p.dazed <= 0 && !p.carry.length && Eggs.nearCrate(game, p) && swappable(game).length > 0 && isAlone(game, p);
  p.canSwap = can;
  if (can && (p.inp.b & BTN.SWAP)) {
    if (p.swapDone) return; // release before going again
    p.swapT += dt;
    if (p.swapT >= Eggs.INSPECT_TIME) { p.swapT = 0; p.swapDone = true; swap(game, p); }
  } else {
    p.swapT = 0;
    if (!(p.inp.b & BTN.SWAP)) p.swapDone = false;
  }
}

function swap(game, p) {
  const pool = swappable(game);
  const intact = pool.filter((e) => e.hp >= 2);
  const e = game.rng.pick(intact.length ? intact : pool);
  // A painted stone: same id, same slot, same look. Nothing about the egg that is ever
  // replicated changes, so no packet is sent and no client can tell.
  e.fake = true;
  p.swaps--;
  p.stats.swaps++;
  p.day.peeks++;
  game.priv.swapsDone = (game.priv.swapsDone || 0) + 1;
  Eggs.repack(game); // it does everything an honest look does
  // what everyone can see: somebody looked in the crate
  game.emit('inspect', { id: p.id });
  const t = Eggs.crateTally(game);
  game.emit('crateInfo', { total: t.total, cracked: t.cracked, straw: game.crate.straw }, { to: p.id });
  game.emit('swapped', { left: p.swaps, fakes: t.fake }, { to: p.id });
  game.note(`${p.name} swapped an egg for a fake`, 'cuckoo');
}

export function fakesInCrate(game) {
  let n = 0;
  for (const e of Eggs.crateEggs(game)) if (e.fake) n++;
  return n;
}
