// How much there is to go round. A valley has only so many mouths in it of an evening, and they are all always
// talking about something. A place they never mention goes out. Nothing here is a matter of luck.

/** How it was left with him. */
export type Answer = 'fought' | 'insulted' | 'brother' | 'kinder' | 'alone';

/** How many people have got their mouths open on any given night. */
export const MOUTHS = 12;
/** The weather, prices, and whose fault it was. */
const OTHERS = 3;
/** What is said about him: how big, how rude, how sad, how little, how he used to be there. */
const OF_HIM: Record<Answer, number> = { alone: 6, brother: 5, kinder: 2, insulted: 1, fought: 0 };
/** People stop at the first three houses past a giant. They stay longer at a kind one's; and two old people who have made it up are worth asking after. */
const FROM_HIM: Record<Answer, number> = { alone: 2, brother: 2, kinder: 4, insulted: 1.5, fought: 0 };
/** Whoever stood up to him, or turned out to be his brother, gets talked about for it. */
const FOR_IT: Record<Answer, number> = { alone: 0, brother: 2, kinder: 0, insulted: 0, fought: 2 };
/** One thing that happened there, that didn't happen anywhere else. */
const STORY = 4;

/** Below the first of these it is hard to remember what the place is called. Below the second there isn't a place. */
export const PALE = 3;
export const OUT = 1;

export interface Ledger {
  others: number;
  him: number;
  hem: number;
  her: number;
}

/** Who gets how much of it: how it was left with him, how much of a legend she is, and how many stories the place has of its own. */
export function ledger(answer: Answer | null, fame: number, stories: number): Ledger {
  const how = answer ?? 'alone';
  const w = { others: OTHERS, him: OF_HIM[how], hem: 1 + FROM_HIM[how] + STORY * stories, her: fame + FOR_IT[how] };
  const all = w.others + w.him + w.hem + w.her;
  const of = (n: number): number => (MOUTHS * n) / all;
  return { others: of(w.others), him: of(w.him), hem: of(w.hem), her: of(w.her) };
}

export type Lit = 'lit' | 'pale' | 'out';
export const litBy = (share: number): Lit => (share < OUT ? 'out' : share < PALE ? 'pale' : 'lit');

/** How much of a legend all that is. */
export const fameOf = (said: readonly { size: number }[]): number => said.reduce((n, s) => n + s.size, 0);
