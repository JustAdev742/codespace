// The last evening, played by somebody else as far as the beginning of any part of it, for looking at, for trying
// things out, and for whoever stopped half way and wants to go on. Nothing in it is anything that couldn't have
// happened by itself: it is played, from the beginning, by the same test player as always.

import { bonfire } from '../sim/bonfire.ts';
import { beginAtHome, type First, type Part } from '../sim/first.ts';
import { step } from '../sim/step.ts';
import type { World } from '../sim/types.ts';
import { theGap } from '../sim/gap.ts';
import { idle } from '../sim/step.ts';
import type { Saying } from '../sim/tale.ts';
import { Hiker, type Errand } from './hiker.ts';
import { Villager, type Errands } from './villager.ts';

export function ahead(to: Part, home: string, seed = 3, errands: Errands = 'helpful', secs = 0): World {
  const w = beginAtHome(bonfire(seed), home);
  const f = w.first as First;
  const mind = new Villager(errands);
  for (let i = 0; i < 60 * 600 && !(f.part === to && f.t >= secs); i++) {
    step(w, [mind.play(w)]);
    w.events.length = 0;
  }
  return w;
}

/** The evening over the top, with so much of it done already: whatever somebody had made up her mind to do up there, and so many seconds of doing it. */
export function overTheTop(seed: number, errands: readonly Errand[], secs = 0, said: readonly Saying[] = [], heroes = 1): World {
  const w = theGap(seed, heroes, [said]);
  const mind = new Hiker(errands);
  for (let i = 0; i < secs * 60 && w.phase === 'pass'; i++) {
    step(w, w.heroes.map((h, k) => (k === 0 ? mind.play(w, h, 1 / 60) : idle(h.view))));
    w.events.length = 0;
  }
  return w;
}
