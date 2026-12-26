// What there is of somebody once there is nobody left who met them: what they put on a statue, what gets skipped to, and
// what people say when they have dropped something on their foot. It is worked out from how it ended and from nothing
// else, so the same life always leaves the same one behind it. Nobody in here has any idea what really happened, and it
// has never once stopped them.

import type { Cost, Leg } from './cost.ts';
import type { Hem } from './hem.ts';
import type { Nights } from './nights.ts';
import { nameFor, strongest } from './sayings.ts';
import type { Answer } from './talk.ts';
import type { Loan, Mood, Saying, Size, ThingId, Truth } from './tale.ts';
import type { PartId, World } from './types.ts';

/** One thing that was said of her, and is still being said. */
export interface Left {
  thing: ThingId;
  part: PartId;
  size: Size;
  mood: Mood;
  /** What it was, for the one or two people who had it off somebody who was there. */
  truth: Truth;
  /** Somebody stood up in front of everybody once and said so. It made no difference. */
  owned: boolean;
  /** Whose it is now. Null, and it is still hers. */
  to: string | null;
}

export interface Past {
  /** The number on the last day of it. No two of them have got the same one. */
  seed: number;
  /** Which of the two coats it was. */
  as: 0 | 1;
  /** What she is called, by now. Null, and she isn't. */
  name: string | null;
  /** All of it, the most of it first. */
  left: Left[];
  /** Somebody asked her if it could stop there, and she said that it could. */
  stays: boolean;
  /** There were two of them. */
  two: boolean;
  hem: Hem['lit'];
  giant: Answer | null;
}

/** No world has got room for more of them than this. After that they are only names of roads. */
export const REMEMBERED = 4;

const FINISHED: Leg = 'over';
/** Whether there is anything to be born after. */
export const finished = (n: Pick<Nights, 'cost'> | null | undefined): boolean => n?.cost?.leg === FINISHED;

/** The next one comes after all of these, the last of them last. */
export const pastsOf = (n: Nights): readonly Past[] => n.past ?? [];
/** Which of the two of them is next to be somebody. */
export const wears = (past: readonly Past[]): 0 | 1 => (past.at(-1)?.as === 0 ? 1 : 0);

export function pastOf(n: Nights): Past {
  const c = n.cost as Cost;
  const to = (part: PartId): string | null => c.given.find((g) => g.part === part)?.to ?? null;
  const left = strongest(c.pieces.map((p) => p.said)).map((s): Left => ({
    thing: s.thing, part: s.part, size: s.size, mood: s.mood, truth: { ...s.truth }, owned: c.pieces.some((p) => p.said === s && p.off), to: to(s.part),
  }));
  return { seed: n.seed, as: wears(pastsOf(n)), name: nameFor(said(left.filter((l) => l.to === null))), left, stays: c.stays === true, two: n.two, hem: n.over?.hem ?? 'lit', giant: n.over?.giant ?? null };
}
/** Everybody there has been before whoever is born after that. */
export const after = (n: Nights): Past[] => (finished(n) ? [...pastsOf(n), pastOf(n)].slice(-REMEMBERED) : [...pastsOf(n)]);

/** The one they are all on about. */
export const before = (w: Pick<World, 'past'>): Past | null => w.past.at(-1) ?? null;
/** And the one before that, if there was one. People go on swearing by somebody for a good while after they have forgotten what it was about. */
export const longBefore = (w: Pick<World, 'past'>): Past | null => w.past.at(-2) ?? before(w);

/** What is still said of her; and what is said of somebody else, that was. */
export const hers = (p: Past): Left[] => p.left.filter((l) => l.to === null);
export const theirs = (p: Past): Left[] => p.left.filter((l) => l.to !== null);
/** Whether that is one of the things she was. A horn is a horn. */
export const sheWas = (w: Pick<World, 'past'>, thing: ThingId): boolean => {
  const p = before(w);
  return p !== null && hers(p).some((l) => l.thing === thing || (l.thing === 'goat' && thing === 'bull'));
};
/** Whoever borrows a bit from somebody else’s story borrows hers, if there was ever a her; and swears it was their own uncle who saw it. */
export const hersFirst = (w: Pick<World, 'past'>, own: readonly Loan[]): readonly Loan[] => {
  const p = before(w);
  const [one] = own;
  return p && one ? [...hers(p).map((l): Loan => ({ thing: l.thing, size: l.size > 2 ? 2 : l.size, truth: { ...one.truth, prop: 'her' } })), ...own] : own;
};

/** The same, as anybody would wear it. */
export const said = (left: readonly Left[]): Saying[] => left.map((l) => ({ thing: l.thing, part: l.part, size: l.size, mood: l.mood, lent: null, touched: true, truth: l.truth, town: 'Slubwater', tale: 'before' }));
/** What they have got her up as. There is always one thing more than there was any need for, and never more than she can lift. */
export const worn = (p: Past): Saying[] => said(hers(p));

/** What it is that everybody is humming. If there is nothing left of her to sing about, it is only what they always did. */
export const tuneOf = (past: readonly Past[]): ThingId | null => {
  const p = past.at(-1);
  return p ? (hers(p)[0]?.thing ?? null) : null;
};

/** How much of her there is to look at: nothing much, a decent size, and then as much as they could get up the hill. */
export type Stature = 'small' | 'plain' | 'great';
export const statureOf = (p: Past): Stature => {
  const n = hers(p).length;
  return n === 0 ? 'small' : n < 3 ? 'plain' : 'great';
};

/** What became of the goat, by now: whether they have still got horns on her, and what somebody's gran always said about that. */
export type Goat = 'theirs' | 'owned' | 'sworn' | 'lost';
export function goatOf(p: Past): Goat {
  const g = p.left.find((l) => l.truth.prop === 'goat');
  return !g ? 'lost' : g.to !== null ? 'theirs' : g.owned ? 'owned' : 'sworn';
}
