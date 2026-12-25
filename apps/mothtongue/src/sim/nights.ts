// One night after another. Whatever is said of them goes with them. Whatever they look like, because of it, stays
// where it was said.

import { FIRST_NIGHT, campNight, type Before } from './camp.ts';
import { cutFrom, freshCost, type Cost } from './cost.ts';
import { evening, soul, type Country } from './country.ts';
import { lastDay, type So } from './days.ts';
import { sitsDown } from './drove.ts';
import { LEAST, theGap } from './gap.ts';
import type { Hem } from './hem.ts';
import type { Past } from './past.ts';
import { freshLife, taleOfTheFerry, type Life } from './legend.ts';
import { nameFor, strongest } from './sayings.ts';
import { HOME, STOPS, idOf, tellerOf, type SoulKey } from './souls.ts';
import { arrive, missing, tell, type Tale, type ThingId } from './tale.ts';
import type { Answer } from './talk.ts';
import type { World } from './types.ts';
import { beside } from './valley.ts';

/** What there is to show for having gone over the top, once somebody has. */
export interface Over {
  /** What became of the one who sat there. */
  giant: Answer;
  /** How many windows there were, the last time she looked round, and everything they have got to talk about in there. */
  hem: Hem['lit'];
  stories: Hem['stories'];
  /** What the drovers had made of it by the morning: one for each of them who went. */
  tales: Tale[];
  /** Which of the two of them it turned out to be. Until they have been asked, it is nobody's business. */
  hers: boolean | null;
}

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
  over: Over | null;
  /** What it has all come to, once she has been to see. */
  cost: Cost | null;
  /** Which of the forty she comes from, for whoever keeps count of that. */
  home?: number;
  /** She could be over the hill by now, and has said she'll stop here another night. */
  lingers?: boolean;
  /** Whoever there was before her, if there was anybody: the last of them last. */
  past?: readonly Past[];
}

export const unheardOf = (seed: number): Nights => ({ seed, nights: 0, fires: 0, practice: 0, knows: 0, two: false, lives: [], over: null, cost: null });

/** What she mostly is, in the last place anybody told her what she was. */
export const mostly = (l: Life | undefined): ThingId | null => strongest(l?.known.at(-1)?.said ?? [])[0]?.thing ?? null;

/** Where tonight is going to be: round a fire; or with only some men, and one who runs; or up the hill, and down the other side of it, once; or it isn't night any more. */
export type Where = 'fire' | 'road' | 'hills' | 'market' | 'city';
export function whereNext(n: Nights, heroes = 1): Where {
  if (n.over?.hers === null) return 'market';
  // Everybody goes there in the end. It is where all the roads go.
  if (n.over || n.cost) return 'city';
  // There is only so long that anybody can go on being famous in the one valley, unless they like it there.
  if (n.nights >= 2 && !n.lingers) return 'hills';
  return heroes > 1 || n.nights % 2 === 0 ? 'fire' : 'road';
}

/** Everything there has been of either of them so far. Whoever isn't here tonight hasn't stopped having been. */
export function remember(world: World, n: Nights): void {
  since(world, n);
  const c = world.country;
  if (!c) return;
  const lives = structuredClone(n.lives);
  const of = (id: number): Life | null => lives.find((l) => l.hero === id) ?? null;
  c.life = world.heroes.map((h) => of(h.id) ?? freshLife(h.id));
  c.absent = world.heroes.length < 2 ? of(1) : null;
  for (const h of world.heroes) h.craft = [...(c.life.find((l) => l.hero === h.id)?.craft ?? [])];
}

/** It is all happening after whatever it is happening after. */
export function since(world: World, n: Nights): World {
  world.past = n.past ?? [];
  return world;
}

const asBefore = (n: Nights): Before => ({ night: n.fires, practice: n.practice, knows: n.knows, was: mostly(n.lives[0]), two: n.two });
/** What anybody has to know to begin any of the last of it. */
const so = (n: Nights): So => ({ seed: n.seed, kept: n.cost ?? freshCost(n.lives), lives: n.lives, before: asBefore(n), hem: n.over?.hem ?? 'lit', home: n.home ?? 0 });

export function tonight(n: Nights, heroes = 1): World {
  const before = asBefore(n);
  const made: Record<Where, () => World> = {
    fire: () => campNight(n.seed, before, heroes),
    road: () => evening(n.seed, heroes),
    // Whatever they were calling her when she left is what she goes up there as.
    hills: () => theGap(n.seed, heroes, Array.from({ length: heroes }, (_, i) => n.lives.find((l) => l.hero === i)?.known.at(-1)?.said ?? []), before),
    // That fire has been counted.
    market: () => marketDay(n.seed, n.over?.tales, heroes, n.over?.hem, n.over ?? {}, { ...before, night: Math.max(0, n.fires - 1) }),
    city: () => lastDay(so(n), heroes),
  };
  const world = made[whereNext(n, heroes)]();
  remember(world, n);
  return world;
}

/** How things stand, with whatever anybody has owned up to since. */
export function soFar(world: World, n: Nights): Nights {
  if (!world.cost) return n;
  const cost = structuredClone(world.cost.kept);
  const lives = structuredClone(n.lives);
  for (const p of cost.pieces) if (p.off && !n.cost?.pieces.find((q) => q.said.part === p.said.part)?.off) cutFrom(lives, p);
  return { ...n, cost, lives };
}
/** Wherever it is that she is off to next. `to` is a part of her, if it is somebody she has got to see about that. */
export const onward = (n: Nights, heroes: number, to: string | null = null): World => since(lastDay(so(n), heroes, to), n);


/** She has slept on it, and it is the same day that it was going to be anyway. */
export function byMorning(world: World, n: Nights): Nights {
  const up = world.upland;
  const c = world.country as Country;
  if (!up) return n;
  return {
    ...afterwards(world, n, n.seed),
    nights: n.nights,
    over: { giant: up.answer ?? 'alone', hem: up.hem.lit, stories: structuredClone(up.hem.stories), tales: structuredClone(c.tales), hers: null },
  };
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
    cost: n.cost,
    // One more night is one more night.
    lingers: false,
    ...(n.past ? { past: n.past } : {}),
    two: c.camp ? world.heroes.length > 1 : n.two,
    lives: structuredClone(c.absent ? [...c.life, c.absent] : c.life),
    over: world.upland && world.fair ? { giant: world.upland.answer ?? 'alone', hem: world.upland.hem.lit, stories: structuredClone(world.upland.hem.stories), tales: structuredClone(c.tales), hers: world.fair.won !== 1 } : n.over,
  };
}

/** For anybody who has come up out of the river, and has nothing to show for it: what the road always makes of that. */
export function sinceTheFerry(): Life {
  const by: readonly SoulKey[] = ['marrow', 'tib', 'comfit'];
  const tale = STOPS.filter((s) => by.includes(s.key as SoulKey)).reduce((t, s) => tell(t, tellerOf(s)), taleOfTheFerry());
  const said = strongest(arrive(tale, 'Slubwater'));
  // And whoever it was that gave her some breakfast afterwards.
  return { ...freshLife(0), firsthand: [idOf('lovage')], tales: [tale], known: [{ town: 'Slubwater', name: nameFor(said), said, gaps: missing(tale) }] };
}

/** The next morning, and in sight of the gap in the wall, and this is what has got there first. */
export function marketDay(seed = 3, tales: readonly Tale[] = [taleOfTheFerry(0)], heroes = 1, hem: Over['hem'] = 'lit', over: Partial<Over> = {}, before: Before = FIRST_NIGHT): World {
  const w = theGap(seed, heroes, [], before);
  const c = w.country as NonNullable<World['country']>;
  const up = w.upland as NonNullable<World['upland']>;
  Object.assign(up, { answer: over.giant ?? 'kinder', settled: 1, lamb: 'home', far: 1 });
  Object.assign(up.grutch, { k: LEAST, act: 'sit' });
  up.hem.lit = hem;
  up.hem.stories = structuredClone(over.stories ?? []);
  sitsDown(w);
  const camp = c.camp as NonNullable<typeof c.camp>;
  Object.assign(camp, { part: 'up', t: 6, slept: true });
  camp.once.push('up');
  c.tales = w.heroes.map((h, i) => ({ ...((tales[i] ?? tales[0]) as Tale), who: h.id }));
  c.tale = c.tales[0] as Tale;
  w.phase = 'road';
  w.phaseT = 9;
  c.open = true;
  c.far = HOME - 18;
  c.day = 0.68;
  for (const k of camp.round) soul(w, k).act = 'gone';
  w.heroes.forEach((h, n) => {
    const at = beside(51, -0.5 + n * 1.3);
    Object.assign(h, { state: 'move', st: 0, mien: null, yaw: at.yaw, view: at.yaw, said: [] });
    h.pos = { x: at.x, y: w.ground(at.x, at.z), z: at.z };
    h.dry = { ...h.pos };
  });
  const p = soul(w, 'pell');
  const at = beside(50, 1.1);
  Object.assign(p, { act: 'stand', eyes: null });
  p.pos = { x: at.x, y: w.ground(at.x, at.z), z: at.z };
  return w;
}
