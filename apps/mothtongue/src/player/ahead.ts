// The last evening, played by somebody else as far as the beginning of any part of it, for looking at, for trying
// things out, and for whoever stopped half way and wants to go on. Nothing in it is anything that couldn't have
// happened by itself: it is played, from the beginning, by the same test player as always.

import { bonfire } from '../sim/bonfire.ts';
import { beginAtHome, type First, type Part } from '../sim/first.ts';
import { step } from '../sim/step.ts';
import type { World } from '../sim/types.ts';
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
