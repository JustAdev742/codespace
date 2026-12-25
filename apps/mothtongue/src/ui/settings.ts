// What a player has asked for, remembered between visits if the browser is willing.

import { askedFor } from '../game/still.ts';
import { PLAIN as KEYS, understoodKeys, type Binds } from '../input/keys.ts';

export interface Settings {
  /** Each 0 to 10. */
  sound: number;
  music: number;
  look: number;
  /** How big the words are. */
  words: number;
  flip: boolean;
  /** Seeing what they see is something to press once, and then again, instead of something to hold on to. */
  once: boolean;
  /** Nothing is to move that needn't. */
  still: boolean;
  /** Which key does what. */
  keys: Binds;
}

const NAME = 'mothtongue-settings';
/** The words are as big as they were made to be when the bead is here. */
const JUST_SO = 2;
export const wordsAt = (v: number): number => 1 + (v - JUST_SO) * 0.1;
const plain = (): Settings => ({ sound: 8, music: 7, look: 5, words: JUST_SO, flip: false, once: false, still: askedFor(), keys: structuredClone(KEYS) });

/** Whatever was kept, if it still makes any sense; and what it was to begin with, for whatever doesn't. */
export function understoodSettings(v: unknown): Settings {
  const s = (typeof v === 'object' && v !== null ? v : {}) as Partial<Record<keyof Settings, unknown>>;
  const or = plain();
  const n = (k: 'sound' | 'music' | 'look' | 'words'): number => {
    const x = s[k];
    return typeof x === 'number' && x >= 0 && x <= 10 ? Math.round(x) : or[k];
  };
  const b = (k: 'flip' | 'once' | 'still'): boolean => (typeof s[k] === 'boolean' ? (s[k] as boolean) : or[k]);
  return { sound: n('sound'), music: n('music'), look: n('look'), words: n('words'), flip: b('flip'), once: b('once'), still: b('still'), keys: understoodKeys(s.keys) };
}

export function readSettings(): Settings {
  try {
    return understoodSettings(JSON.parse(localStorage.getItem(NAME) ?? '{}'));
  } catch {
    return plain();
  }
}

export function keepSettings(s: Settings): void {
  try {
    localStorage.setItem(NAME, JSON.stringify(s));
  } catch {
    // Then it is for tonight only.
  }
}
