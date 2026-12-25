// The test player for a whole night of it: over the top, and down to whoever has got a fire lit. It is two others, one after
// the other: one of them knows about giants, and the other knows what laughing does.

import type { Hero, Intent, World } from '../sim/types.ts';
import { Camper, type Plans } from './camper.ts';
import { Hiker, type Errand } from './hiker.ts';

export class Rover {
  readonly hike: Hiker;
  readonly camp: Camper;

  constructor(seed: number, errands: readonly Errand[], plans: Plans, who = 0) {
    this.hike = new Hiker(errands.includes('fire') ? errands : [...errands, 'fire']);
    this.camp = new Camper(seed, plans, who);
  }

  play(w: World, h: Hero, dt: number): Intent {
    return w.phase === 'pass' ? this.hike.play(w, h, dt) : this.camp.play(w);
  }
}
