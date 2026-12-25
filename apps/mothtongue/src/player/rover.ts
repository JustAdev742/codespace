// The test player for a whole night of it: over the top, and down to whoever has got a fire lit, and on to market in the
// morning. It is three others, one after another: one of them knows about giants, and one knows what laughing does.

import type { Hero, Intent, World } from '../sim/types.ts';
import { Camper, type Plans } from './camper.ts';
import { Fairgoer, GOING, type Going } from './fairgoer.ts';
import { Hiker, type Errand } from './hiker.ts';

export class Rover {
  readonly hike: Hiker;
  readonly camp: Camper;
  readonly fair: Fairgoer;

  constructor(seed: number, errands: readonly Errand[], plans: Plans, who = 0, going: Going = GOING.steady) {
    this.hike = new Hiker(errands.includes('fire') ? errands : [...errands, 'fire']);
    this.camp = new Camper(seed, plans, who);
    this.fair = new Fairgoer(going);
  }

  play(w: World, h: Hero, dt: number): Intent {
    if (w.fair || w.phase === 'road') return this.fair.play(w, h, dt);
    return w.phase === 'pass' ? this.hike.play(w, h, dt) : this.camp.play(w);
  }
}
