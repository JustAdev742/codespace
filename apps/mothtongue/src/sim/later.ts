// Straight to a later part of an evening, for looking at it, and for trying things out. Nothing in here is
// anything that couldn't have happened by itself, given an hour and a bit of luck.

import { evening } from './country.ts';
import { rout, standing } from './harm.ts';
import { taleOf, taleOfTheFerry } from './legend.ts';
import { STOPS, tellerOf } from './souls.ts';
import { idle, step } from './step.ts';
import { tell, type Mood, type Size, type Tale, type ThingId } from './tale.ts';
import { arriveWith } from './town.ts';
import type { CryId, Deed, Hero, Intent, Person, World } from './types.ts';

const PROP: Record<CryId, string> = { fire: 'bonfire', wings: 'moon', horns: 'thorn', giant: 'lantern', arms: 'scythes', crows: 'crows' };

const wait = (w: World, seconds: number, hands: (h: Hero) => Partial<Intent> | null = () => ({})): void => {
  const h = w.heroes[0] as Hero;
  for (let i = 0; i < Math.round(seconds * 60); i++) {
    const now = hands(h);
    if (now === null) break;
    step(w, [{ ...idle(h.view), ...now }]);
    w.events.length = 0;
  }
};

/** A night that has already been won: these Cries, each believed by so many, and one man left who fell for all of them. */
export function won(seed: number, cries: readonly (readonly [CryId, number])[]): World {
  const w = evening(seed);
  w.nextBlow = Infinity;
  w.wind.next = Infinity;
  const h = w.heroes[0] as Hero;
  for (const p of w.people) rout(w, p, h);
  wait(w, 3);
  const last = standing(w)[0] as Person;
  cries.forEach(([cry, believed], i) => {
    const who = w.people[(seed + i) % 12] as Person;
    last.spent.push(cry);
    w.record.push({ at: w.t + i, hero: 0, cry, part: 'back', prop: PROP[cry], witness: who.id, witnessName: who.name, heroPos: { ...h.pos, x: h.pos.x + i }, eye: { ...who.pos }, believed, routed: 1 } as Deed);
  });
  h.pos.x = last.pos.x + 2;
  h.pos.z = last.pos.z;
  last.nerve = 0;
  return w;
}

/** And he has been told to go and tell them. */
export function released(seed: number, cries: readonly (readonly [CryId, number])[]): World {
  const w = won(seed, cries);
  let n = 0;
  wait(w, 9, () => (w.phase === 'after' ? null : { ring: n++ % 90 < 4 }));
  return w;
}

/** `fire:3:sour,river` : what there is to say about her, how much of it, and how it is meant. */
export function taleFrom(q: string): Tale {
  return taleOf(
    q.split(',').filter(Boolean).map((s) => {
      const [thing, size, mood] = s.split(':');
      return { thing: thing as ThingId, ...(size ? { size: Number(size) as Size } : {}), ...(mood ? { mood: mood as Mood } : {}) };
    }),
  );
}

/** `at=road&cries=fire:7,wings:4`, `at=gate&said=bull:3:sweet,river`, or `at=gate&deed=ferry&by=marrow,tib,comfit`. */
export function openAt(q: URLSearchParams): World | null {
  const seed = Number(q.get('seed') ?? 3);
  const at = q.get('at');
  if (at === 'road')
    return released(
      seed,
      (q.get('cries') ?? 'fire:7,wings:4').split(',').map((s) => {
        const [id, n] = s.split(':');
        return [id as CryId, Number(n ?? 4)] as const;
      }),
    );
  if (at !== 'gate') return null;
  let tale = q.get('deed') === 'ferry' ? taleOfTheFerry() : taleFrom(q.get('said') ?? 'fire:3');
  for (const key of (q.get('by') ?? '').split(',').filter(Boolean)) {
    const s = STOPS.find((k) => k.key === key);
    if (s) tale = tell(tale, tellerOf(s));
  }
  const w = evening(seed);
  // They all have to have been somewhere.
  wait(w, 0.1);
  return arriveWith(w, tale);
}
