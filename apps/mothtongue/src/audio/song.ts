// How the words of a song sit on the tune. Four beats to a line and three eighths to a beat, and whatever
// people lean on when they say it has to land on one of the four, or nobody will be able to join in.

import { wordsOf } from './voice.ts';

export interface Syllable {
  /** What comes before the vowel, the vowel, and what is left over. */
  on: string;
  vowel: string;
  off: string;
  /** How much anybody would lean on it. */
  weight: number;
  /** Which eighth it falls on, counting from the first beat. The two before that are for running up to it. */
  slot: number;
  /** Which word it is part of. */
  word: number;
}

/** So many eighths of a line come before its first beat. */
export const LEAD = 2;
/** Two bars. */
export const SPAN = 12;

const VOWEL = /[iIeEaAoOuUVY@RWJGK]/;
/** Nobody leans on these. */
const LIGHT = new Set(
  'a an the and but for to of on in at by with as or than that her his she he it its they them we us you i me my had has was were is be been when who from would could can will she’d they’d he’d i’d there’s it’s he’s she’s she’ll it’ll and’s so if up got one all then'.split(' '),
);
/** Leant on at the end and not at the beginning. */
const LATE = new Set(['again', 'instead', 'before', 'among', 'herself', 'himself', 'another', 'about', 'until', 'around', 'behind', 'away', 'aboard']);

/** One word, in as many pieces as it has vowels. */
function split(phones: string): { on: string; vowel: string; off: string }[] {
  const at = [...phones].flatMap((p, i) => (VOWEL.test(p) ? [i] : []));
  if (at.length === 0) return [];
  return at.map((v, n) => {
    const before = n === 0 ? 0 : (at[n - 1] as number) + 1;
    const after = at[n + 1] ?? phones.length;
    // Between two vowels the first of several belongs to the one before, and one by itself to the one after.
    const from = n === 0 ? 0 : v - before > 1 ? before + 1 : before;
    const to = n === at.length - 1 ? phones.length : after - v - 1 > 1 ? v + 2 : v + 1;
    return { on: phones.slice(from, v), vowel: phones[v] as string, off: phones.slice(v + 1, to) };
  });
}

/** Where every syllable of a line goes. */
export function scan(text: string): Syllable[] {
  const spelt = [...text.toLowerCase().replaceAll('*', '').matchAll(/[a-z’']+/g)].map((m) => m[0].replaceAll('\'', '’'));
  const out: Syllable[] = [];
  wordsOf(text).forEach((w, i, all) => {
    const word = spelt[i] ?? '';
    const bits = split(w.phones);
    const lean = bits.length > 1 && LATE.has(word) ? 1 : 0;
    bits.forEach((b, n) => {
      // Whatever it is, if it is the end of the line then it is the word they have all been waiting for.
      const heavy = bits.length === 1 ? !LIGHT.has(word) || i === all.length - 1 : n === lean;
      out.push({ ...b, weight: (heavy ? 1 : 0) + (w.hard && n === lean ? 0.8 : 0), slot: 0, word: i });
    });
  });
  fit(out);
  return out;
}

/** The cheapest way of getting all of them on, in order, by trying every one. */
function fit(s: Syllable[]): void {
  const n = s.length;
  const slots = SPAN;
  if (n === 0) return;
  // A line with more in it than there are eighths gets sung two to an eighth, at the end, by people in a hurry.
  const step = n > slots ? 0.5 : 1;
  const places = Math.round((slots - 1) / step) + 1;
  const at = (k: number): number => k * step - LEAD;
  const cost = (i: number, k: number): number => {
    const { weight } = s[i] as Syllable;
    const p = at(k);
    const beat = p >= 0 && p % 3 === 0;
    let c = beat ? (weight > 0 ? -0.35 * weight : 0.9) : weight * 1.15;
    if (p % 1 !== 0) c += 0.5;
    // The last of them wants to be the last beat, or failing that the one before.
    if (i === n - 1) c += p === 9 ? 0 : p === 6 ? 0.35 : 0.8;
    // And they would sooner not come in late.
    if (i === 0) c += Math.max(0, p) * 0.4;
    return c;
  };
  const missed = (a: number, b: number): number => [0, 3, 6].filter((p) => a < p && p < b).length;
  const best: number[][] = s.map(() => new Array<number>(places).fill(Infinity));
  const from: number[][] = s.map(() => new Array<number>(places).fill(-1));
  for (let k = 0; k < places; k++) (best[0] as number[])[k] = cost(0, k);
  for (let i = 1; i < n; i++)
    for (let k = i; k < places; k++)
      for (let j = i - 1; j < k; j++) {
        const gap = (k - j) * step;
        // Room to breathe comes after something heavy. But a foot that comes down on nothing puts everybody off.
        const c = ((best[i - 1] as number[])[j] as number) + cost(i, k) + (gap > 1 ? (gap - 1) * ((s[i - 1] as Syllable).weight > 0 ? 0.12 : 0.34) : 0) + 0.95 * missed(at(j), at(k));
        if (c < ((best[i] as number[])[k] as number)) {
          (best[i] as number[])[k] = c;
          (from[i] as number[])[k] = j;
        }
      }
  let k = (best[n - 1] as number[]).reduce((b, c, i, all) => (c < (all[b] as number) ? i : b), 0);
  for (let i = n - 1; i >= 0; i--) {
    (s[i] as Syllable).slot = at(k);
    k = (from[i] as number[])[k] as number;
  }
}
