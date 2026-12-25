// What they are singing in the inn. They have got hold of the tune already, and between them most of the words.

import { THINGS, type ThingId } from '../sim/tale.ts';
import type { VerseOf } from '../sim/town.ts';
import { HUM, RHYMES } from '../sim/words/home.ts';
import { NOBODY_KNOWS } from '../sim/words/since.ts';
import { SONG } from '../sim/words/town.ts';
import { LEAD, SPAN, scan } from './song.ts';
import { BAR, EIGHTH, REFRAIN, lay, midi, phraseOf, sounding, type Mood, type Phrase } from './tune.ts';
import { HOMEFOLK, SOULS, sing, type Singer } from './voice.ts';

/** One line of it. `thing` is what the verse is about; the first and the last of them are about nothing but singing. */
export interface SungLine {
  text: string;
  thing: ThingId | null;
  /** Which half of the tune. */
  half: 0 | 1;
  /** The first time round, or the last. */
  last: boolean;
  mood: Mood;
  /** Whoever has got hold of it. If it doesn't say, it is everybody in the inn. */
  by?: 'marl' | 'child' | 'home' | 'pilgrims' | 'gold';
}

/** Whereabouts in the song that is: which verse, and which half of it. */
export function lineIn(song: readonly VerseOf[], text: string): { verse: number; line: SungLine } | null {
  const verse = song.findIndex((v) => v.lines.includes(text));
  const v = song[verse];
  if (!v) return null;
  return { verse, line: { text, thing: v.thing, half: v.lines[0] === text ? 0 : 1, last: verse === song.length - 1, mood: v.mood } };
}

/**
 * The same tune, before there was anybody for it to be about. They skip to it, and Marl hums it, and nobody
 * up there could tell you where it comes from. If there has been somebody by then it is hers, which is what `tune` is,
 * and they could tell you all about it.
 */
export function homeLine(home: string, text: string, many: boolean, tune: ThingId | null = null): SungLine | null {
  const n = HUM.indexOf(text);
  if (n >= 0) return { text, thing: tune, half: n % 2 ? 1 : 0, last: n > 1, mood: 'plain', by: 'marl' };
  const by = many ? 'home' : 'child';
  for (const [i, pair] of RHYMES.entries())
    for (const half of [0, 1] as const) if ((pair[half] as string).replaceAll('{home}', home) === text) return { text, thing: null, half, last: i % 2 === 1, mood: 'plain', by };
  for (const half of [0, 1] as const) {
    const thing = THINGS.find((t) => SONG[t][half] === text);
    if (thing) return { text, thing, half, last: false, mood: 'plain', by };
    if (NOBODY_KNOWS.some((pair) => pair[half] === text)) return { text, thing: null, half, last: true, mood: 'plain', by };
  }
  return null;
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

const at = (key: number): (typeof HOMEFOLK)[number] => HOMEFOLK[key] as (typeof HOMEFOLK)[number];
/** Two children who learnt it off each other, and everybody they learnt it off. The men have it an octave down. */
const HILL: readonly (Singer & { low: number; high: number })[] = [
  { voice: at(2), up: 0, off: -7, late: -0.01, gain: 0.95, low: 57, high: 79 },
  { voice: at(3), up: 0, off: 13, late: 0.014, gain: 0.75, low: 57, high: 79 },
  { voice: at(5), up: 0, off: 4, late: 0.02, gain: 0.7, low: 57, high: 79 },
  { voice: at(7), up: -12, off: -15, late: 0.05, gain: 0.55, low: 57, high: 79 },
  { voice: at(6), up: -12, off: 9, late: 0.03, gain: 0.65, low: 57, high: 79 },
  { voice: at(4), up: -12, off: -30, late: 0.08, gain: 0.7, low: 57, high: 79 },
];
/** She has never once got to the top of a note. She thinks everybody else is sharp. */
const FLAT = -34;
/** Five people under a window, with a candle each. */
const PILGRIMS: readonly (Singer & { low: number; high: number })[] = [
  { voice: who(1), up: 0, off: 5, late: 0.0, gain: 0.9, low: 57, high: 76 },
  { voice: who(12), up: 0, off: -9, late: 0.03, gain: 0.8, low: 57, high: 76 },
  { voice: who(9), up: -12, off: 7, late: 0.05, gain: 0.8, low: 45, high: 64 },
  { voice: at(5), up: 0, off: 12, late: 0.02, gain: 0.6, low: 57, high: 76 },
];
/** As it was told by somebody who had never heard her: with nothing in her throat, and right in the middle of the note. */
const ANGEL = { ...at(0), rough: 0, breath: 0.12, nose: 0.02, shake: 0, throat: 1.1 };

/** What there is to hum in one line of it. */
const hummed = (l: SungLine): { step: number; slot: number }[] => {
  const t = tuneOf(l);
  return lay(t.notes).flatMap((n) => (n.at >= t.from && n.at < t.from + SPAN ? [{ step: n.step, slot: n.at - t.from }] : []));
};

/** How high up the scale the tune is at each syllable, for anybody who would like to see it. */
export function stepsOf(l: SungLine): { word: number; slot: number; step: number }[] {
  if (l.by === 'marl' || l.by === 'gold') {
    const all = hummed(l);
    // The tune she had to begin with goes one hum to a note. Anybody else's has to make do with the same number of hums.
    const hums = l.text.split(' ').length;
    return all.map((n, i) => ({ word: l.thing === null ? i : Math.floor((i * hums) / all.length), slot: n.slot, step: n.step }));
  }
  const t = tuneOf(l);
  const long = t.notes.reduce((n, [, k]) => n + k, 0);
  return scan(l.text).map((s) => ({ word: s.word, slot: s.slot, step: sounding(t.notes, (t.from + Math.floor(s.slot) + long) % long) }));
}

/** Everybody in the inn, or whoever it is, on one line of it. */
export function chorus(l: SungLine): Float32Array {
  const t = tuneOf(l);
  if (l.by === 'marl') {
    // A breath for every one of them that is the same as the last.
    const line = hummed(l).map((n, i, all) => ({ on: i === 0 || all[i - 1]?.step === n.step ? 'h' : '', vowel: 'm', off: '', weight: n.slot % 3 === 0 ? 0.6 : 0.2, slot: n.slot }));
    return sing([{ voice: at(0), up: -12, off: FLAT, late: 0, gain: 1 }], line, (slot) => midi(sounding(t.notes, t.from + Math.floor(slot)), l.mood), { eighth: EIGHTH, lead: LEAD, span: SPAN, seed: 7 + t.from });
  }
  if (l.by === 'gold') {
    const line = hummed(l).map((n, i) => ({ on: '', vowel: i % 3 === 2 ? 'O' : 'A', off: '', weight: n.slot % 3 === 0 ? 0.5 : 0.25, slot: n.slot }));
    const of = (up: number, step: number): Float32Array => sing([{ voice: ANGEL, up, off: 0, late: 0, gain: 1 }], line, (slot) => midi(sounding(t.notes, t.from + Math.floor(slot)) + step, 'sweet'), { eighth: EIGHTH, lead: LEAD, span: SPAN, seed: 5 + step });
    // There are three of her, one above the other, and none of them ever has to stop and breathe.
    const [a, b, c] = [of(0, 0), of(0, 2), of(-12, 0)];
    return a.map((x, i) => (x + 0.42 * (b[i] ?? 0) + 0.4 * (c[i] ?? 0)) * 0.62);
  }
  const line = scan(l.text);
  const long = t.notes.reduce((n, [, k]) => n + k, 0);
  const note = (slot: number): number => midi(sounding(t.notes, (t.from + Math.floor(slot) + long) % long), l.mood, t.octave);
  let seed = 11;
  for (const ch of l.text) seed = (seed * 31 + ch.charCodeAt(0)) % 100_003;
  const all = l.by === 'home' ? HILL : l.by === 'child' ? HILL.slice(0, 1) : l.by === 'pilgrims' ? PILGRIMS : SINGERS;
  const out = all.map((s, i) => sing([s], line, (slot) => settle(note(slot), s.low, s.high), { eighth: EIGHTH, lead: LEAD, span: SPAN, seed: seed + i * 5 }));
  const sum = out[0] as Float32Array;
  for (let i = 0; i < sum.length; i++) sum[i] = out.reduce((n, x, k) => n + (x[i] as number) * (all[k] as Singer).gain, 0) * (all.length === 1 ? 0.8 : 0.64 / Math.sqrt(all.length));
  return sum;
}
