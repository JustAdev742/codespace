// One night after another: what is said of her goes with her, and it is still there when the page has been shut.

import { beforeEach, expect, test } from 'vitest';
import { keepLife, readLife, understood, type Kept } from '../src/game/keep.ts';
import { Camper } from '../src/player/camper.ts';
import type { Country } from '../src/sim/country.ts';
import { duskRoad } from '../src/sim/country.ts';
import { joins, leaves } from '../src/sim/join.ts';
import type { Life } from '../src/sim/legend.ts';
import { arriveWith } from '../src/sim/town.ts';
import { Hiker } from '../src/player/hiker.ts';
import { Fairgoer, GOING } from '../src/player/fairgoer.ts';
import { afterwards, byMorning, mostly, remember, sinceTheFerry, tonight, unheardOf, whereNext } from '../src/sim/nights.ts';
import { step } from '../src/sim/step.ts';
import type { Hero, World } from '../src/sim/types.ts';
import { reelOf } from '../src/sim/unravel.ts';
import { NAMES } from '../src/sim/words/names.ts';

/** Somebody's browser. */
const drawer = new Map<string, string>();
beforeEach(() => {
  drawer.clear();
  Object.assign(globalThis, { localStorage: { getItem: (k: string) => drawer.get(k) ?? null, setItem: (k: string, v: string) => void drawer.set(k, v) } });
});
const country = (w: World): Country => w.country as Country;

/** Until breakfast. */
function through(w: World, players: readonly Camper[], most = 500): World {
  for (let i = 0; i < most * 60 && w.phase !== 'over'; i++) {
    step(w, players.map((p) => p.play(w)));
    if (w.events.some((e) => e.type === 'men')) players.forEach((p, n) => p.shown((w.heroes[n] as Hero).view));
    w.events.length = 0;
  }
  return w;
}
const night = (k: Kept, heroes: number): World => {
  const w = tonight(k, heroes);
  return through(w, w.heroes.map((h) => new Camper(k.seed + h.id, { does: ['laugh', 'pour', 'laugh'], hurry: true }, h.id, h.view)));
};
const shut = (k: Kept): Kept => {
  keepLife(k);
  return readLife() as Kept;
};

/** Nobody really stays in the one valley for more than two of them. This is what it would be like if somebody did. */
const round = (k: Kept): Kept => ({ ...k, nights: k.nights % 2 });

test('four nights, with the page shut in between, and everything anybody said is still there, with whoever saw it', () => {
  let k: Kept = { ...unheardOf(3), chapter: 'dusk', part: 'away', home: 7, lives: [] };
  const dusk = duskRoad(k.seed);
  remember(dusk, k);
  // What the road always makes of it.
  arriveWith(dusk, sinceTheFerry().tales[0]!);
  through(dusk, [new Camper(1, { does: [] })]);
  expect(country(dusk).life[0]).toEqual(sinceTheFerry());
  const next = (w: World, seed: number): void => {
    k = shut({ ...k, ...afterwards(w, k, seed), chapter: 'night' });
  };
  next(dusk, 5);
  expect([k.nights, k.fires, whereNext(k)]).toEqual([0, 0, 'fire']);
  expect(mostly(k.lives[0])).toBe('bull');

  // By a fire; and then with some men, and one who runs; and then a friend turns up, so there is a fire; and then they don't.
  const seen: string[] = [];
  for (const [heroes, seed] of [[1, 6], [1, 9], [2, 12], [1, 14]] as const) {
    const w = tonight(round(k), heroes);
    seen.push(country(w).camp ? 'fire' : 'road');
    if (seen.length === 4) {
      // Whoever it was hasn't stopped being anybody. If they sit down again, they are who they were.
      expect(country(w).absent).toEqual(k.lives[1]);
      break;
    }
    if (country(w).camp) expect([country(w).camp?.night, country(w).camp?.was]).toEqual([k.fires, mostly(k.lives[0])]);
    const so = k.nights;
    next(night(round(k), heroes), seed);
    k = { ...k, nights: so + 1 };
    expect(k.lives.length).toBe(heroes);
  }
  expect(seen).toEqual(['fire', 'road', 'fire', 'road']);
  expect([k.nights, k.fires, k.two]).toEqual([3, 2, true]);
  expect(k.knows).toBe(2);

  const [her, them] = k.lives as [Life, Life];
  expect(her.known.length).toBe(4);
  expect(them.known.length).toBe(1);
  expect(new Set(her.tales.map((t) => t.id)).size).toBe(her.tales.length);
  for (const life of [her, them])
    for (const here of life.known)
      for (const s of here.said) {
        const from = life.tales.find((t) => t.id === s.tale);
        expect(from, s.tale).toBeDefined();
        expect([s.truth.witness, s.truth.place, s.truth.prop].every((v) => v.length > 0)).toBe(true);
      }
  // And it can all still be unpicked.
  expect(reelOf(her)?.first.details.length).toBeGreaterThan(0);
  // But nowhere in the whole of it does it say where she is from.
  for (const name of NAMES) expect(drawer.get('mothtongue-life')).not.toContain(name);
}, 60_000);

test('a friend who gets up from one fire and sits down at another is still whoever they were', () => {
  const k: Kept = { ...unheardOf(5), chapter: 'night', part: 'yard', home: 1, lives: [sinceTheFerry(), { ...sinceTheFerry(), hero: 1 }] };
  const w = tonight(k);
  expect(joins(w)).toBe(true);
  expect(country(w).life[1]).toEqual(k.lives[1]);
  expect(country(w).absent).toBeNull();
  expect(leaves(w)).toBe(true);
  expect(country(w).life.length).toBe(1);
  expect(afterwards(w, k, 1).lives).toEqual(k.lives);
});

test('whatever is in the drawer, there is either a life in it or there isn’t', () => {
  for (const s of ['', '{', '[]', 'null', '7', '{"chapter":"night"}', '{"chapter":"noon","home":3}', '{"chapter":"home","home":40}', '{"chapter":"home","home":-1}', '{"chapter":"home","home":"3"}']) {
    drawer.set('mothtongue-life', s);
    expect(readLife(), s).toBeNull();
  }
  // From before anybody wrote down what was said.
  const old = understood({ chapter: 'night', part: 'away', home: 3, seed: 8 }) as Kept;
  expect(old.lives).toEqual([sinceTheFerry()]);
  expect([old.nights, old.seed, old.part]).toEqual([0, 8, 'overboard']);
  // Somebody has been at it with a pencil.
  const good: Kept = { ...old, nights: 4, fires: 2, lives: [sinceTheFerry()] };
  expect(understood(JSON.parse(JSON.stringify(good)))).toEqual(good);
  const bad = JSON.parse(JSON.stringify(good)) as { lives: { tales: { first: { thing: string }[] }[] }[] };
  bad.lives[0]!.tales[0]!.first[0]!.thing = 'sausage';
  expect(understood(bad)?.lives).toEqual([sinceTheFerry()]);
  expect(understood({ ...good, nights: -2, practice: 1e99, knows: NaN })).toMatchObject({ nights: 0, practice: 0, knows: 0 });
});

test('the third night is the hill, in whatever she left the valley wearing; and it is one long day on the other side of it, wherever the page was shut', () => {
  let k: Kept = { ...unheardOf(3), chapter: 'night', part: 'yard', home: 7, lives: [sinceTheFerry()], nights: 2, fires: 1, practice: 2, knows: 1 };
  expect(whereNext({ ...k, nights: 1 })).toBe('road');
  expect(whereNext(k)).toBe('hills');
  // Unless she would sooner stop another night. It is only the one, and the page can be shut in the middle of it.
  const stops = shut({ ...k, lingers: true });
  expect([whereNext(stops), country(tonight(stops)).camp?.night]).toEqual(['fire', 1]);
  expect(whereNext({ ...stops, ...afterwards(tonight(stops), stops, 9) })).toBe('hills');
  const w = tonight(k);
  expect(w.phase).toBe('pass');
  expect(w.heroes[0]!.said).toEqual(k.lives[0]!.known.at(-1)!.said);

  // Over it, by way of sitting down to talk to somebody.
  const hiker = new Hiker(['insulted', 'fire']);
  const camper = new Camper(4, { does: ['laugh', 'send', 'laugh'], hurry: true }, 0, w.heroes[0]!.view);
  let shutAt: Kept | null = null;
  for (let i = 0; i < 400 * 60 && !shutAt; i++) {
    step(w, [w.phase === 'pass' ? hiker.play(w, w.heroes[0]!, 1 / 60) : camper.play(w)]);
    if (w.events.some((e) => e.type === 'fire' && e.act === 'morning')) shutAt = shut({ ...k, ...byMorning(w, k) });
    w.events.length = 0;
  }
  expect(shutAt?.over).toMatchObject({ giant: 'insulted', hem: 'lit', hers: null });
  expect(shutAt?.over?.stories.length).toBeGreaterThan(0);
  expect([shutAt?.nights, shutAt?.fires, whereNext(shutAt!)]).toEqual([2, 2, 'market']);

  // The next time anybody looks it is the same morning, and the same story has got there.
  k = shutAt as Kept;
  const m = tonight(k);
  expect(country(m).tales).toEqual(k.over!.tales);
  expect(country(m).day).toBeLessThan(0.75);
  const going = new Fairgoer(GOING.shy);
  for (let i = 0; i < 330 * 60 && m.phase !== 'over'; i++) {
    step(m, [going.play(m, m.heroes[0]!, 1 / 60)]);
    m.events.length = 0;
  }
  expect(m.phase).toBe('over');
  k = shut({ ...k, ...afterwards(m, k, 11) });
  expect(k.over).toMatchObject({ giant: 'insulted', hem: 'lit', hers: false });
  // And from there all of the roads go to the one place.
  expect([k.nights, k.fires, whereNext(k)]).toEqual([3, 2, 'city']);
  expect(k.lives[0]!.known.map((q) => q.town)).toEqual(['Slubwater', 'Low Carding']);
  expect(k.lives[0]!.craft).toContain('poses');
});
