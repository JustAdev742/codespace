// What a blow, a ring, or something held up comes to, in a place that has got somebody very large in it. The
// hero doesn't have to know what hill she is on; whoever lives there says what happens.

import type { Blow, Hero, Person, World } from './types.ts';

export interface There {
  /** She has rung it. */
  rung(world: World, h: Hero): void;
  /** She has swung at something that isn't anybody in particular. */
  struck(world: World, h: Hero, reach: number, arc: number, touched: string[]): boolean;
  /** Something that was shouted has gone off, and has got as far as this. */
  swung(world: World, h: Hero, b: Blow, front: number): void;
  /** She has got something small over her head. */
  held(world: World, h: Hero): void;
  /** Whether this one is going to believe it just because somebody else does: how many metres further off they might as well be, or never. */
  sure(world: World, h: Hero, p: Person): number | null;
}
export const THERE: There = { rung: () => undefined, struck: () => false, swung: () => undefined, held: () => undefined, sure: () => 0 };
