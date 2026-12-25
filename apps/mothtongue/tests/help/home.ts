import { Villager, type Errands } from '../../src/player/villager.ts';
import { bonfire } from '../../src/sim/bonfire.ts';
import { beginAtHome, type First, type Part } from '../../src/sim/first.ts';
import { step } from '../../src/sim/step.ts';
import type { SimEvent, World } from '../../src/sim/types.ts';

export const NAME = 'Harrowmere';
export const atHome = (name = NAME, past: World['past'] = []): World => beginAtHome(bonfire(3), name, past);
export const first = (w: World): First => w.first as First;

export interface Heard {
  t: number;
  part: Part;
  e: SimEvent;
}
/** The whole of it, with somebody at the controls. Stops at a part, or when it has gone on long enough. */
export function evening(w: World, errands: Errands, until: Part = 'away', most = 600): { heard: Heard[]; mind: Villager; t: number } {
  const mind = new Villager(errands);
  const heard: Heard[] = [];
  let t = 0;
  while (t < most && first(w).part !== until) {
    step(w, [mind.play(w)]);
    for (const e of w.events) heard.push({ t, part: first(w).part, e });
    w.events.length = 0;
    t += 1 / 60;
  }
  return { heard, mind, t };
}
