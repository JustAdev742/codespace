// One night after another. Whatever is said of them goes with them. Whatever they look like, because of it, stays
// where it was said.

import { campNight } from './camp.ts';
import { evening, type Country } from './country.ts';
import { freshLife, taleOfTheFerry, type Life } from './legend.ts';
import { nameFor, strongest } from './sayings.ts';
import { STOPS, tellerOf, type SoulKey } from './souls.ts';
import { arrive, missing, tell, type ThingId } from './tale.ts';
import type { World } from './types.ts';

/** All there is to remember of one of them by the next. */
export interface Nights {
  /** Which night it is going to be. */
  seed: number;
  /** How many there have been since the ferry, and how many of those were spent round a fire. */
  nights: number;
  fires: number;
  /** How often Pell has shouted, and how many of the fires she was at. */
  practice: number;
  knows: number;
  /** There were two of them, last time. */
  two: boolean;
  /** Everything that has ever been said of either of them. */
  lives: Life[];
}

export const unheardOf = (seed: number): Nights => ({ seed, nights: 0, fires: 0, practice: 0, knows: 0, two: false, lives: [] });

/** What she mostly is, in the last place anybody told her what she was. */
export const mostly = (l: Life | undefined): ThingId | null => strongest(l?.known.at(-1)?.said ?? [])[0]?.thing ?? null;

/** Whether tonight has a fire in it. By herself it is every other night; and in between there are only some men, and one who runs. */
export const hasFire = (n: Nights, heroes = 1): boolean => heroes > 1 || n.nights % 2 === 0;

/** Everything there has been of either of them so far. Whoever isn't here tonight hasn't stopped having been. */
export function remember(world: World, n: Nights): void {
  const c = world.country;
  if (!c) return;
  const lives = structuredClone(n.lives);
  const of = (id: number): Life | null => lives.find((l) => l.hero === id) ?? null;
  c.life = world.heroes.map((h) => of(h.id) ?? freshLife(h.id));
  c.absent = world.heroes.length < 2 ? of(1) : null;
  for (const h of world.heroes) h.craft = [...(c.life.find((l) => l.hero === h.id)?.craft ?? [])];
}

export function tonight(n: Nights, heroes = 1): World {
  const before = { night: n.fires, practice: n.practice, knows: n.knows, was: mostly(n.lives[0]), two: n.two };
  const world = hasFire(n, heroes) ? campNight(n.seed, before, heroes) : evening(n.seed, heroes);
  remember(world, n);
  return world;
}

/** What there is to remember once that has happened as well. `seed` is the next one. */
export function afterwards(world: World, n: Nights, seed: number): Nights {
  const c = world.country as Country;
  return {
    seed,
    nights: n.nights + (c.dusk ? 0 : 1),
    fires: c.camp ? c.camp.night + 1 : n.fires,
    practice: world.pell?.practice ?? n.practice,
    knows: world.pell?.knows ?? n.knows,
    two: c.camp ? world.heroes.length > 1 : n.two,
    lives: structuredClone(c.absent ? [...c.life, c.absent] : c.life),
  };
}

/** For anybody who has come up out of the river, and has nothing to show for it: what the road always makes of that. */
export function sinceTheFerry(): Life {
  const by: readonly SoulKey[] = ['marrow', 'tib', 'comfit'];
  const tale = STOPS.filter((s) => by.includes(s.key as SoulKey)).reduce((t, s) => tell(t, tellerOf(s)), taleOfTheFerry());
  const said = strongest(arrive(tale, 'Slubwater'));
  return { ...freshLife(0), tales: [tale], known: [{ town: 'Slubwater', name: nameFor(said), said, gaps: missing(tale) }] };
}
