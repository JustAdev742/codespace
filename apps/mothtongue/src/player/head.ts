// One head, whatever it has got for hands: at home, in the field, and on the road after that.

import { percept } from '../sim/percept.ts';
import type { Hero, Intent, World } from '../sim/types.ts';
import { SKILLS, Tester } from './tester.ts';
import { Villager, type Errands } from './villager.ts';
import { Wayfarer, type Manner } from './wayfarer.ts';

export abstract class Head {
  readonly mind: Tester;
  /** Who takes over when the fighting is done. */
  readonly feet: Wayfarer;
  /** And who there was before there was any. */
  readonly home: Villager;

  constructor(seed: number, skill: keyof typeof SKILLS, view: number, mercy = true, manner: Manner | Errands = 'listen') {
    const errands = manner === 'straight' || manner === 'helpful' || manner === 'slow';
    this.mind = new Tester(seed, SKILLS[skill], view, mercy);
    this.feet = new Wayfarer(errands ? 'listen' : manner);
    this.home = new Villager(errands ? manner : 'helpful');
  }

  /** What it would like to do about whatever is in front of it. */
  protected think(world: World, dt: number): Intent {
    if (world.first) return this.home.play(world);
    if (world.country?.open) return this.feet.play(world);
    return this.mind.play(percept(world, world.heroes[0] as Hero), dt);
  }
  /** It is only looking at something, and will thank everybody not to move the camera. */
  protected watching(world: World): boolean {
    return !world.first && !world.country?.open && this.mind.watching;
  }
}
