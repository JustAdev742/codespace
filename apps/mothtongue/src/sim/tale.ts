// The Tale: the lie that gets there first. A tale is facts and never words: who it was, where, what was
// really there, who is alive that saw it, and from one to three details. Every mouth it goes through
// changes exactly one of them, by a habit anybody can learn to spot.
//
// Nothing in this file is random and nothing in it ever will be. A rumour is only worth aiming if the same
// story, told by the same people, always comes out the same.

import type { PartId } from './types.ts';

export type ThingId =
  | 'goat' | 'bull' | 'king'
  | 'arms' | 'grip' | 'hot'
  | 'fire' | 'wings' | 'church'
  | 'river' | 'strides' | 'hooves'
  | 'giant' | 'crows' | 'unseen'
  // And the other family for each part of her.
  | 'twin' | 'turnip' | 'honest'
  | 'green' | 'gold' | 'pinch'
  | 'iron' | 'tail' | 'rain'
  | 'ghost' | 'frost' | 'dance'
  | 'dead' | 'night' | 'wolf';

/** One is a flicker of a thing. Four is as big as anybody can say it. */
export type Size = 1 | 2 | 3 | 4;
export type Mood = 'sour' | 'plain' | 'sweet';
export type Habit = 'grow' | 'swap' | 'join' | 'sour' | 'sweeten' | 'forget';
export const HABITS: readonly Habit[] = ['grow', 'swap', 'join', 'sour', 'sweeten', 'forget'];
/** And the one that nobody has who has only heard about it: to say it a bit more like it was. */
/** `true` is Pell, once she knows her. `gift` is nobody's habit: it is what happens when she says it was somebody else. */
export type Doing = Habit | 'true' | 'gift';

/** No story is told more often than this between two towns. */
export const TELLINGS = 3;
const FULL = 4;
const MANY = 3;

/** Families, each of them all in the one place on a body. A thing that is swapped becomes the next one round. */
const RINGS: readonly (readonly [PartId, readonly ThingId[]])[] = [
  ['head', ['goat', 'bull', 'king']],
  ['hands', ['arms', 'grip', 'hot']],
  ['back', ['fire', 'wings', 'church']],
  ['feet', ['river', 'strides', 'hooves']],
  ['shadow', ['giant', 'crows', 'unseen']],
  ['head', ['twin', 'turnip', 'honest']],
  ['hands', ['green', 'gold', 'pinch']],
  ['back', ['iron', 'tail', 'rain']],
  ['feet', ['ghost', 'frost', 'dance']],
  ['shadow', ['dead', 'night', 'wolf']],
];
export const PARTS: readonly PartId[] = [...new Set(RINGS.map(([p]) => p))];
export const THINGS: readonly ThingId[] = RINGS.flatMap(([, r]) => r);
export const partOf = (thing: ThingId): PartId => (RINGS.find(([, r]) => r.includes(thing)) as (typeof RINGS)[number])[0];
const familyOf = (thing: ThingId): readonly ThingId[] => (RINGS.find(([, r]) => r.includes(thing)) as (typeof RINGS)[number])[1];

/** What was really there, and somebody alive who could say so. Everything that is ever believed of her keeps hold of one of these. */
export interface Truth {
  /** Which of the things she has done it was. */
  deed: string;
  /** What it really was: a fire, a goat, the moon. */
  prop: string;
  place: string;
  x: number;
  z: number;
  /** When, by the clock of that place. */
  at: number;
  /** Who saw it with their own eyes. */
  witness: string;
  /** What they shouted, if it wasn't what anybody else would have. */
  shout?: string;
}

export interface Detail {
  thing: ThingId;
  part: PartId;
  size: Size;
  mood: Mood;
  /** Said of somebody else first: whoever it was that sewed it on to her. */
  lent: string | null;
  /** Some mouth has already been at it. */
  touched: boolean;
  truth: Truth;
}

/** What it comes to be called when it is somebody's own favourite story, and they put it on to everybody. */
export interface Loan {
  thing: ThingId;
  size: Size;
  truth: Truth;
}

export interface Teller {
  id: string;
  habit: Doing;
  /** Sitting down, with her across the fire from them, and not by the side of a road. */
  fire?: true;
  /** Only those who join have one: the story they always tell, best bit first. */
  story?: readonly Loan[];
}

export interface Telling {
  teller: string;
  habit: Doing;
  fire?: true;
  /** What it came to, when there was nothing there for the habit to do. */
  did: Doing;
  before: readonly Detail[];
  after: readonly Detail[];
  /** Which detail it was: where it was in the story before, and where after. Below nought, it wasn't there. */
  was: number;
  now: number;
  gaps: readonly PartId[];
}

export interface Tale {
  id: string;
  /** Which hero it is about. */
  who: number;
  deed: string;
  place: string;
  /** Who set off with it. */
  carrier: string;
  /** What they thought they saw. */
  first: readonly Detail[];
  details: readonly Detail[];
  /** Where something used to be, before somebody forgot it. */
  gaps: readonly PartId[];
  tellings: readonly Telling[];
}

/** The biggest of them, or whichever of the biggest was said first. −1 if there is none that will do. */
function biggest(ds: readonly Detail[], will: (d: Detail) => boolean = () => true): number {
  let best = -1;
  ds.forEach((d, i) => {
    if (will(d) && (best < 0 || d.size > (ds[best] as Detail).size)) best = i;
  });
  return best;
}

/** And the smallest: of two alike, the one that was said last is the one that slips the mind. */
function smallest(ds: readonly Detail[]): number {
  let least = 0;
  ds.forEach((d, i) => {
    if (d.size <= (ds[least] as Detail).size) least = i;
  });
  return least;
}

/** What it would be if it were the next thing: never something the story has got in it already. */
export function next(thing: ThingId, not: readonly ThingId[] = []): ThingId | null {
  const f = familyOf(thing);
  const at = f.indexOf(thing);
  for (let k = 1; k < f.length; k++) {
    const t = f[(at + k) % f.length] as ThingId;
    if (!not.includes(t)) return t;
  }
  return null;
}

export const begin = (o: { id: string; who: number; deed: string; place: string; carrier: string; details: readonly Detail[] }): Tale => {
  // Whatever was biggest is what anybody starts with.
  const details = o.details
    .map((d, i) => ({ d, i }))
    .sort((a, b) => b.d.size - a.d.size || a.i - b.i)
    .slice(0, MANY)
    .map(({ d }) => ({ ...d }));
  return { ...o, first: details, details, gaps: [], tellings: [] };
};

/** How it looked to whoever was there, before anybody told it. Null, and it was never said of her at all. */
export const asSeen = (t: Tale, d: Detail): Detail | null =>
  d.lent ? null : (t.first.find((f) => f.truth.prop === d.truth.prop && f.truth.deed === d.truth.deed && f.part === d.part) ?? null);

/** Whether anybody still wants to hear it, or they all have. */
export const fresh = (t: Tale): boolean => t.tellings.length < TELLINGS;

/** The same story, the way this one tells it. */
export function tell(t: Tale, by: Teller): Tale {
  if (!fresh(t)) return t;
  const ds = t.details.map((d) => ({ ...d }));
  const has = (): ThingId[] => ds.map((d) => d.thing);
  let gaps = [...t.gaps];
  let did: Doing = by.habit;
  let was = -1;
  let now = -1;

  const swap = (i: number): boolean => {
    const d = ds[i] as Detail;
    const to = next(d.thing, has());
    if (!to) return false;
    d.thing = to;
    d.touched = true;
    did = 'swap';
    was = now = i;
    return true;
  };
  const grow = (i: number): boolean => {
    const d = ds[i] as Detail;
    if (d.size >= FULL) return false;
    d.size = (d.size + 1) as Size;
    d.touched = true;
    did = 'grow';
    was = now = i;
    return true;
  };
  /** Nobody ever passed a story on without doing something to it. */
  const anyway = (): void => {
    const i = biggest(ds);
    if (grow(i) || swap(i)) return;
    // Full size, and every other thing it could be is in there too. Then it is the next one down.
    const j = biggest(ds, (d) => d.size < FULL);
    if (j >= 0) grow(j);
  };

  switch (by.habit) {
    case 'grow':
      anyway();
      break;
    case 'swap':
      if (!swap(biggest(ds))) anyway();
      break;
    case 'join': {
      const l = ds.length < MANY ? by.story?.find((s) => !ds.some((d) => d.part === partOf(s.thing))) : undefined;
      if (!l) anyway();
      else {
        now = ds.push({ thing: l.thing, part: partOf(l.thing), size: l.size, mood: 'plain', lent: by.id, touched: false, truth: l.truth }) - 1;
        gaps = gaps.filter((p) => p !== partOf(l.thing));
      }
      break;
    }
    case 'sour':
    case 'sweeten': {
      const mood: Mood = by.habit === 'sour' ? 'sour' : 'sweet';
      // Whatever nobody has laid a finger on yet, and failing that, whatever isn't already how they like it.
      let i = biggest(ds, (d) => !d.touched && d.mood !== mood);
      if (i < 0) i = biggest(ds, (d) => d.mood !== mood);
      if (i < 0) anyway();
      else {
        Object.assign(ds[i] as Detail, { mood, touched: true });
        was = now = i;
      }
      break;
    }
    case 'forget': {
      // They can lose the thread of it, but they never forget there was somebody.
      if (ds.length < 2) anyway();
      else {
        was = smallest(ds);
        const [lost] = ds.splice(was, 1) as [Detail];
        if (!ds.some((d) => d.part === lost.part)) gaps.push(lost.part);
      }
      break;
    }
    case 'gift': {
      // The best of it goes to somebody who could do with it. If that was all there was, then somebody was there, and nobody saw who.
      was = biggest(ds);
      const d = ds[was] as Detail;
      if (ds.length < 2) {
        Object.assign(d, { thing: 'unseen', part: partOf('unseen'), size: 1, mood: 'plain', lent: null, touched: true } satisfies Partial<Detail>);
        now = was;
      } else {
        ds.splice(was, 1);
        if (!ds.some((e) => e.part === d.part)) gaps.push(d.part);
      }
      break;
    }
    case 'true': {
      // One step back towards how it was: whatever is somebody else's, then whatever it has been turned into,
      // then however big it has got, and then why. After that it can only be less of a story than it was.
      const seen = (d: Detail): Detail | null => asSeen(t, d);
      const wrong = [
        (d: Detail): boolean => d.lent !== null,
        (d: Detail): boolean => seen(d) !== null && (seen(d) as Detail).thing !== d.thing && !has().includes((seen(d) as Detail).thing),
        (d: Detail): boolean => seen(d) !== null && (seen(d) as Detail).size < d.size,
        (d: Detail): boolean => d.mood !== 'plain',
        (d: Detail): boolean => d.size > 1,
      ];
      const step = wrong.findIndex((w) => ds.some(w));
      const i = step < 0 ? (ds.length > 1 ? smallest(ds) : 0) : biggest(ds, wrong[step] as (d: Detail) => boolean);
      const d = ds[i] as Detail;
      was = now = i;
      if (step === 0 || (step < 0 && ds.length > 1)) {
        // It comes off clean. There was never anything there.
        ds.splice(i, 1);
        now = -1;
      } else if (step === 1) Object.assign(d, { thing: (seen(d) as Detail).thing, touched: true });
      else if (step === 2 || step === 4) Object.assign(d, { size: (d.size - 1) as Size, touched: true });
      else if (step === 3) Object.assign(d, { mood: 'plain', touched: true });
      break;
    }
  }
  const telling: Telling = { teller: by.id, habit: by.habit, ...(by.fire ? { fire: true as const } : {}), did, before: t.details, after: ds, was, now, gaps };
  return { ...t, details: ds, gaps, tellings: [...t.tellings, telling] };
}

/** The last thing anybody said about her, taken back. It is as if they had never opened their mouth. */
export function unsay(t: Tale): Tale {
  const last = t.tellings.at(-1);
  if (!last) return t;
  const tellings = t.tellings.slice(0, -1);
  return { ...t, details: last.before, gaps: tellings.at(-1)?.gaps ?? [], tellings };
}

/** Everybody on the road, one after another, for as long as anybody will listen. */
export const passOn = (t: Tale, by: readonly Teller[]): Tale => by.reduce(tell, t);

/** Something a whole town believes. It lasts for as long as they go on saying it. */
export interface Saying extends Detail {
  town: string;
  /** The story it came in: everything the Unravelling needs, and everything the end will. */
  tale: string;
}

/** What a town makes of it: for each part of her, the strongest thing that has arrived. */
export function arrive(t: Tale, town: string): Saying[] {
  const out: Saying[] = [];
  for (const part of PARTS) {
    const i = biggest(t.details, (d) => d.part === part);
    if (i >= 0) out.push({ ...(t.details[i] as Detail), town, tale: t.id });
  }
  return out;
}

/** Where there used to be something, and nothing else has been put there since. */
export const missing = (t: Tale): PartId[] => t.gaps.filter((p) => !t.details.some((d) => d.part === p));

/** Everything about a body that anybody could see. Two bodies are the same if this is. */
export const looks = (said: readonly Detail[], gaps: readonly PartId[]): string =>
  [...said]
    .sort((a, b) => PARTS.indexOf(a.part) - PARTS.indexOf(b.part))
    .map((d) => `${d.part}:${d.thing}${d.size}${d.mood === 'plain' ? '' : d.mood === 'sour' ? '-' : '+'}${d.lent ? '&' : ''}`)
    .concat(gaps.length > 0 ? [`gone:${[...gaps].sort().join(',')}`] : [])
    .join(' ');
