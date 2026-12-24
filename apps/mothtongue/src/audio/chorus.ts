// What they are singing in the inn. They have got hold of the tune already, and between them most of the words.

import type { ThingId } from '../sim/tale.ts';
import type { VerseOf } from '../sim/town.ts';
import { LEAD, SPAN, scan } from './song.ts';
import { BAR, EIGHTH, REFRAIN, midi, phraseOf, sounding, type Mood, type Phrase } from './tune.ts';
import { SOULS, sing, type Singer } from './voice.ts';

/** One line of it. `thing` is what the verse is about; the first and the last of them are about nothing but singing. */
export interface SungLine {
  text: string;
  thing: ThingId | null;
  /** Which half of the tune. */
  half: 0 | 1;
  /** The first time round, or the last. */
  last: boolean;
  mood: Mood;
}

/** Whereabouts in the song that is: which verse, and which half of it. */
export function lineIn(song: readonly VerseOf[], text: string): { verse: number; line: SungLine } | null {
  const verse = song.findIndex((v) => v.lines.includes(text));
  const v = song[verse];
  if (!v) return null;
  return { verse, line: { text, thing: v.thing, half: v.lines[0] === text ? 0 : 1, last: verse === song.length - 1, mood: v.mood } };
}

/** The notes of one line: twelve eighths of them, and whatever was going on just before. */
export function tuneOf(l: Pick<SungLine, 'thing' | 'half' | 'last'>): { notes: Phrase['notes']; from: number; octave: number } {
  if (l.thing === null) return { notes: REFRAIN, from: ((l.last ? 2 : 0) + l.half) * 2 * BAR, octave: 0 };
  const p = phraseOf(l.thing);
  return { notes: p.notes, from: l.half * 2 * BAR, octave: p.octave };
}

/** Somewhere a person can sing it, whoever wrote it. */
const settle = (m: number, low: number, high: number): number => {
  let n = m;
  while (n > high) n -= 12;
  while (n < low) n += 12;
  return n;
};

const who = (i: number): (typeof SOULS)[number] => SOULS[i] as (typeof SOULS)[number];
/** Two who can, one who can't, a woman who drowns them out, and somebody who only knows the ends of the lines. */
const SINGERS: readonly (Singer & { low: number; high: number })[] = [
  { voice: who(5), up: 0, off: -8, late: 0.012, gain: 1, low: 45, high: 62 },
  { voice: who(4), up: 0, off: 11, late: -0.012, gain: 0.8, low: 45, high: 62 },
  { voice: who(10), up: 0, off: 6, late: 0.02, gain: 0.7, low: 57, high: 74 },
  { voice: who(7), up: 0, off: -24, late: 0.045, gain: 0.7, low: 48, high: 65 },
];

/** How high up the scale the tune is at each syllable, for anybody who would like to see it. */
export function stepsOf(l: SungLine): { word: number; slot: number; step: number }[] {
  const t = tuneOf(l);
  const long = t.notes.reduce((n, [, k]) => n + k, 0);
  return scan(l.text).map((s) => ({ word: s.word, slot: s.slot, step: sounding(t.notes, (t.from + Math.floor(s.slot) + long) % long) }));
}

/** Everybody in the inn, on one line of it. */
export function chorus(l: SungLine): Float32Array {
  const t = tuneOf(l);
  const line = scan(l.text);
  const long = t.notes.reduce((n, [, k]) => n + k, 0);
  const note = (slot: number): number => midi(sounding(t.notes, (t.from + Math.floor(slot) + long) % long), l.mood, t.octave);
  let seed = 11;
  for (const ch of l.text) seed = (seed * 31 + ch.charCodeAt(0)) % 100_003;
  const out = SINGERS.map((s, i) => sing([s], line, (slot) => settle(note(slot), s.low, s.high), { eighth: EIGHTH, lead: LEAD, span: SPAN, seed: seed + i * 5 }));
  const sum = out[0] as Float32Array;
  for (let i = 0; i < sum.length; i++) sum[i] = out.reduce((n, x, k) => n + (x[i] as number) * (SINGERS[k] as Singer).gain, 0) * 0.32;
  return sum;
}
