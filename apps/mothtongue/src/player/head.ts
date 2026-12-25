// One head, whatever it has got for hands: at home, in the field, and on the road after that.

import { percept } from '../sim/percept.ts';
import type { Wants } from '../sim/reckon.ts';
import type { Hero, Intent, World } from '../sim/types.ts';
import { Camper, type Plans } from './camper.ts';
import { Fairgoer, type Going } from './fairgoer.ts';
import { Goer } from './goer.ts';
import { Hiker, type Errand } from './hiker.ts';
import { SKILLS, Tester } from './tester.ts';
import { Villager, type Errands } from './villager.ts';
import { Wayfarer, type Manner } from './wayfarer.ts';

export abstract class Head {
  readonly mind: Tester;
  /** Who takes over when the fighting is done. */
  readonly feet: Wayfarer;
  /** And who there was before there was any. */
  readonly home: Villager;
  /** And what she does if there is company. */
  company: Camper;
  /** And who goes over the top. */
  hike = new Hiker(['kinder', 'bede', 'fire']);

  /** And who goes to market in the morning. */
  fair = new Fairgoer();

  /** And who goes all the way back again. */
  last = new Goer();

  constructor(seed: number, skill: keyof typeof SKILLS, view: number, mercy = true, manner: Manner | Errands = 'listen') {
    const errands = manner === 'straight' || manner === 'helpful' || manner === 'slow';
    this.mind = new Tester(seed, SKILLS[skill], view, mercy);
    this.feet = new Wayfarer(errands ? 'listen' : manner);
    this.home = new Villager(errands ? manner : 'helpful');
    this.company = new Camper(seed, { does: ['laugh', 'pour', null], skill: SKILLS[skill], after: errands ? 'listen' : manner, mercy }, 0, view);
  }
  /** What to do about it, the next time she is looked at across a fire. */
  plan(p: Plans): void {
    this.company = new Camper(1, p, 0, 0);
  }

  /** What to do about whoever is in the way up there. */
  over(errands: readonly Errand[]): void {
    this.hike = new Hiker(errands);
  }

  /** And how much it minds being beaten at being itself. */
  out(how: Going): void {
    this.fair = new Fairgoer(how);
  }

  /** And what it would keep of any of it, if anybody asked. */
  back(wants: Wants): void {
    this.last = new Goer(wants);
  }

  /** Somebody else has turned the picture round. */
  protected shown(yaw: number): void {
    this.mind.shown(yaw);
    this.company.shown(yaw);
  }

  /** What it would like to do about whatever is in front of it. */
  protected think(world: World, dt: number): Intent {
    if (world.cost) return this.last.play(world, world.heroes[0] as Hero, dt);
    if (world.first) return this.home.play(world);
    if (world.fair || (world.upland && world.phase === 'road')) return this.fair.play(world, world.heroes[0] as Hero, dt);
    if (world.upland && !world.country?.camp) return this.hike.play(world, world.heroes[0] as Hero, dt);
    if (world.country?.camp) return this.company.play(world);
    if (world.country?.open) return this.feet.play(world);
    return this.mind.play(percept(world, world.heroes[0] as Hero), dt);
  }
  /** It is only looking at something, and will thank everybody not to move the camera. */
  protected watching(world: World): boolean {
    if (world.country?.camp) return !world.country.open && this.company.watching;
    return !world.first && !world.upland && !world.country?.open && this.mind.watching;
  }
}
