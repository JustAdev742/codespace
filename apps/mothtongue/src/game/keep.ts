// Which life it is, and how far along it she has got: remembered between one sitting and the next, if the browser is
// willing. The village is only written down as a number. There is nowhere in here that says what it was called.

import type { Part } from '../sim/first.ts';
import { NAMES } from '../sim/words/names.ts';

/** `home` is the last evening there, `dusk` is the road that night, and `night` is any of them after that. */
export type Chapter = 'home' | 'dusk' | 'night';

export interface Kept {
  chapter: Chapter;
  /** How far through the evening, while it is that evening. */
  part: Part;
  /** Which of the forty. */
  home: number;
  seed: number;
}

const NAME = 'mothtongue-life';
const CHAPTERS: readonly Chapter[] = ['home', 'dusk', 'night'];
/** Where anybody can be put down again, if that is where they stopped, and where to put them if it isn't. */
const BACK_TO: Record<Part, Part> = {
  yard: 'yard', evening: 'evening', gather: 'gather', toast: 'toast', lost: 'lost', marl: 'lost', leave: 'leave',
  landing: 'landing', asked: 'landing', crossing: 'crossing', overboard: 'overboard', ashore: 'overboard', away: 'overboard',
};

export function readLife(): Kept | null {
  try {
    const k = JSON.parse(localStorage.getItem(NAME) ?? 'null') as Partial<Kept> | null;
    if (!k || !CHAPTERS.includes(k.chapter as Chapter)) return null;
    const whole = (v: unknown, most: number): number | null => (typeof v === 'number' && Number.isInteger(v) && v >= 0 && v < most ? v : null);
    const home = whole(k.home, NAMES.length);
    if (home === null) return null;
    return { chapter: k.chapter as Chapter, part: BACK_TO[k.part as Part] ?? 'yard', home, seed: whole(k.seed, 1e9) ?? 3 };
  } catch {
    return null;
  }
}

export function keepLife(k: Kept): void {
  try {
    localStorage.setItem(NAME, JSON.stringify(k));
  } catch {
    // Then it is only for as long as the page is open.
  }
}
