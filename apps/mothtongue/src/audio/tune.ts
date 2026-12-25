// The ballad. Every deed has four bars of its own, and each four begin with the beat of what was shouted.
// Written in steps of a scale and not in notes, so that the same tune can turn sour.

import { partOf, type ThingId } from '../sim/tale.ts';
import type { CryId } from '../sim/types.ts';

/** Six to a bar. It is also exactly how long belief takes to get from one person to the next. */
export const EIGHTH = 0.25;
export const BAR = 6;

export type Mood = 'plain' | 'sour' | 'sweet';
const SCALE: Record<Mood, readonly number[]> = {
  plain: [0, 2, 4, 5, 7, 9, 10],
  sour: [0, 2, 3, 5, 7, 8, 10],
  sweet: [0, 2, 4, 5, 7, 9, 11],
};
/** D above middle C. */
const HOME = 62;

/** Step 1 is home, 8 is home again an octave up. */
export function midi(step: number, mood: Mood = 'plain', octave = 0): number {
  const s = step - 1;
  const o = Math.floor(s / 7);
  return HOME + 12 * (o + octave) + (SCALE[mood][s - o * 7] as number);
}

export type Lead = 'fiddle' | 'pipe' | 'reed' | 'scrape' | 'gut' | 'choir' | 'squeeze';

export interface Phrase {
  lead: Lead;
  octave: number;
  /** Steps and how many eighths each lasts. 0 is a breath. */
  notes: readonly (readonly [step: number, eighths: number])[];
  /** What the low strings do under each bar. */
  ground: readonly [number, number, number, number];
  /** How the drum goes: loudness for each eighth of a bar, low and high. */
  dum: readonly number[];
  tek: readonly number[];
}

const JIG = { dum: [1, 0, 0.35, 0.8, 0, 0.45], tek: [0, 0.5, 0.35, 0, 0.5, 0.6] };
const MARCH = { dum: [1, 0, 0, 1, 0, 0], tek: [0, 0, 0.6, 0, 0, 0.6] };

/** Whatever is said about her has a phrase of its own, and so everything the last man goes off with does too. */
export const PHRASES: Record<ThingId, Phrase> = {
  // She's on FIRE.
  fire: { lead: 'fiddle', octave: 0, ground: [1, 7, 4, 5], ...JIG, notes: [[1, 1], [3, 1], [5, 1], [8, 3], [8, 1], [7, 1], [5, 1], [7, 3], [6, 1], [8, 1], [6, 1], [5, 1], [4, 1], [3, 1], [2, 1], [3, 1], [4, 1], [5, 3]] },
  // It's got WINGS, and it takes its time.
  wings: { lead: 'pipe', octave: 1, ground: [1, 5, 4, 1], dum: [1, 0, 0, 0.5, 0, 0], tek: [0, 0, 0.3, 0, 0.3, 0.3], notes: [[1, 3], [5, 2], [6, 1], [9, 3], [8, 3], [6, 3], [8, 2], [6, 1], [5, 5], [0, 1]] },
  // HORNS!
  goat: { lead: 'reed', octave: -1, ground: [1, 1, 7, 1], ...MARCH, notes: [[8, 2], [8, 1], [12, 3], [12, 2], [12, 1], [15, 3], [14, 2], [12, 1], [11, 2], [10, 1], [8, 5], [0, 1]] },
  // The same shout from something a good deal heavier, coming at a gate.
  bull: { lead: 'reed', octave: -1, ground: [1, 1, 4, 1], dum: [1, 0, 0.25, 1, 0.25, 0], tek: [0, 0, 0.5, 0, 0, 0.5], notes: [[5, 1], [5, 1], [8, 4], [7, 2], [5, 1], [5, 3], [4, 1], [4, 1], [5, 1], [6, 3], [5, 2], [4, 1], [1, 3]] },
  // And from something with a train to its coat. It isn't going to hurry for anybody.
  king: { lead: 'reed', octave: 0, ground: [1, 5, 4, 1], ...MARCH, notes: [[5, 2], [5, 1], [8, 3], [9, 2], [8, 1], [7, 3], [6, 2], [7, 1], [8, 2], [5, 1], [5, 5], [0, 1]] },
  // LOOK at the SIZE of it.
  giant: { lead: 'reed', octave: -1, ground: [1, 1, 7, 1], dum: [1, 0.2, 0.2, 1, 0.2, 0.2], tek: [0, 0.3, 0.3, 0, 0.3, 0.3], notes: [[8, 1], [8, 1], [8, 1], [5, 1], [5, 1], [5, 1], [6, 1], [6, 1], [6, 1], [3, 3], [4, 1], [4, 1], [4, 1], [2, 1], [2, 1], [2, 1], [1, 5], [0, 1]] },
  // It's got ten arms, and they all want a turn.
  arms: { lead: 'fiddle', octave: 0, ground: [1, 1, 7, 1], ...JIG, notes: [[1, 1], [2, 1], [3, 1], [4, 1], [5, 1], [6, 1], [5, 1], [3, 1], [5, 1], [8, 3], [7, 1], [6, 1], [5, 1], [4, 1], [3, 1], [2, 1], [3, 1], [1, 1], [2, 1], [1, 3]] },
  // One note, and all the others trying to get away from it.
  grip: { lead: 'fiddle', octave: 0, ground: [1, 7, 4, 1], ...JIG, notes: [[5, 3], [5, 1], [6, 1], [5, 1], [5, 3], [5, 1], [4, 1], [5, 1], [5, 2], [3, 1], [5, 2], [2, 1], [5, 5], [0, 1]] },
  // Ow. Ow. Somebody else have it.
  hot: { lead: 'fiddle', octave: 0, ground: [1, 4, 7, 1], ...JIG, notes: [[8, 1], [0, 1], [8, 1], [7, 1], [0, 1], [5, 1], [6, 1], [0, 1], [5, 1], [3, 3], [4, 1], [0, 1], [4, 1], [5, 1], [0, 1], [6, 1], [5, 1], [3, 1], [2, 1], [1, 3]] },
  // All stand.
  church: { lead: 'choir', octave: 0, ground: [1, 4, 4, 1], dum: [0.7, 0, 0, 0.3, 0, 0], tek: [0, 0, 0, 0, 0, 0.2], notes: [[1, 3], [3, 3], [4, 3], [3, 3], [5, 3], [6, 3], [5, 2], [4, 1], [3, 3]] },
  // It goes round whatever is in its way.
  river: { lead: 'pipe', octave: 0, ground: [1, 7, 4, 1], dum: [0.8, 0, 0.2, 0.5, 0, 0.2], tek: [0, 0.3, 0, 0, 0.3, 0], notes: [[1, 1], [3, 1], [5, 1], [6, 1], [5, 1], [3, 1], [2, 1], [4, 1], [6, 1], [7, 1], [6, 1], [4, 1], [3, 1], [5, 1], [8, 1], [6, 1], [5, 1], [3, 1], [2, 2], [3, 1], [1, 3]] },
  // One foot here, and the other one THERE.
  strides: { lead: 'fiddle', octave: 0, ground: [1, 7, 1, 1], dum: [1, 0, 0, 1, 0, 0], tek: [0, 0, 0.4, 0, 0, 0.4], notes: [[1, 3], [8, 3], [2, 3], [9, 3], [3, 3], [10, 3], [9, 2], [8, 1], [8, 3]] },
  // Clip clop, clip clop.
  hooves: { lead: 'reed', octave: 0, ground: [1, 1, 7, 1], dum: [0.9, 0, 0.6, 0.9, 0, 0.6], tek: [0.6, 0, 0.8, 0.6, 0, 0.8], notes: [[5, 1], [0, 1], [5, 1], [1, 1], [0, 1], [1, 1], [5, 1], [0, 1], [5, 1], [6, 1], [5, 1], [4, 1], [3, 1], [0, 1], [3, 1], [5, 1], [0, 1], [5, 1], [4, 1], [3, 1], [2, 1], [1, 3]] },
  // There may have been a tune.
  unseen: { lead: 'pipe', octave: 1, ground: [1, 1, 7, 1], dum: [0.3, 0, 0, 0, 0, 0], tek: [0, 0, 0, 0, 0.2, 0], notes: [[0, 3], [5, 1], [0, 2], [0, 3], [4, 1], [0, 1], [3, 1], [0, 3], [2, 1], [0, 2], [0, 3], [1, 1], [0, 2]] },
  // He's all CROWS. Caw, caw.
  crows: { lead: 'scrape', octave: 0, ground: [1, 7, 7, 1], ...JIG, notes: [[8, 1], [0, 1], [7, 1], [8, 1], [0, 1], [7, 1], [5, 1], [7, 1], [5, 1], [4, 3], [8, 1], [0, 1], [7, 1], [5, 1], [0, 1], [4, 1], [3, 1], [2, 1], [1, 1], [1, 2], [0, 1]] },
  // Yes. No. Yes. No. Oh, all right.
  twin: { lead: 'reed', octave: 0, ground: [1, 5, 1, 5], ...JIG, notes: [[8, 1], [5, 1], [0, 1], [5, 1], [8, 1], [0, 1], [9, 1], [6, 1], [0, 1], [6, 1], [9, 1], [0, 1], [8, 1], [5, 1], [8, 1], [5, 1], [8, 1], [5, 1], [7, 2], [5, 1], [1, 3]] },
  // Very pleased with itself, for a turnip.
  turnip: { lead: 'pipe', octave: 0, ground: [1, 4, 1, 5], ...MARCH, notes: [[1, 2], [3, 1], [5, 2], [3, 1], [6, 3], [5, 3], [4, 1], [5, 1], [6, 1], [5, 1], [4, 1], [3, 1], [2, 1], [2, 1], [0, 1], [1, 3]] },
  // It only has the one thing to say.
  honest: { lead: 'choir', octave: 0, ground: [1, 1, 4, 1], dum: [0.5, 0, 0, 0, 0, 0], tek: [0, 0, 0, 0, 0, 0], notes: [[5, 6], [5, 3], [4, 3], [3, 6], [1, 6]] },
  // Up, and round, and up.
  green: { lead: 'pipe', octave: 0, ground: [1, 4, 5, 1], ...JIG, notes: [[1, 1], [2, 1], [3, 1], [2, 1], [3, 1], [4, 1], [3, 1], [4, 1], [5, 1], [4, 1], [5, 1], [6, 1], [5, 1], [6, 1], [7, 1], [6, 1], [7, 1], [8, 1], [10, 3], [8, 3]] },
  // A penny, going down the stairs.
  gold: { lead: 'fiddle', octave: 0, ground: [1, 6, 4, 5], ...MARCH, notes: [[8, 2], [8, 1], [7, 2], [7, 1], [6, 3], [5, 3], [6, 2], [6, 1], [5, 2], [5, 1], [4, 1], [3, 1], [2, 1], [1, 3]] },
  // On its toes.
  pinch: { lead: 'fiddle', octave: 0, ground: [1, 1, 5, 1], dum: [0.4, 0, 0, 0, 0, 0], tek: [0, 0, 0.4, 0, 0, 0.4], notes: [[0, 1], [5, 1], [0, 1], [6, 1], [0, 1], [5, 1], [0, 1], [4, 1], [0, 1], [3, 1], [0, 2], [1, 1], [2, 1], [3, 1], [5, 2], [0, 1], [8, 1], [8, 1], [0, 1], [1, 1], [0, 2]] },
  // It isn't going round. You are.
  iron: { lead: 'reed', octave: -1, ground: [1, 1, 5, 1], dum: [1, 0, 0, 1, 0, 0], tek: [0, 0, 0, 0, 0, 0], notes: [[1, 3], [4, 3], [1, 3], [5, 3], [6, 3], [5, 3], [4, 1], [2, 1], [1, 4]] },
  // It goes one way, and then it goes the other, and she isn't doing it.
  tail: { lead: 'fiddle', octave: 0, ground: [1, 4, 1, 5], ...JIG, notes: [[5, 1], [6, 1], [8, 1], [9, 1], [8, 1], [6, 1], [5, 2], [3, 1], [5, 3], [5, 1], [6, 1], [8, 1], [9, 1], [10, 1], [9, 1], [8, 2], [6, 1], [8, 2], [0, 1]] },
  // Drip.
  rain: { lead: 'pipe', octave: 1, ground: [1, 6, 4, 5], dum: [0.4, 0, 0, 0.2, 0, 0], tek: [0, 0.2, 0, 0, 0, 0.3], notes: [[8, 1], [0, 1], [5, 1], [0, 2], [3, 1], [6, 1], [0, 1], [6, 1], [3, 1], [0, 2], [8, 1], [0, 2], [7, 1], [0, 2], [5, 1], [4, 1], [3, 1], [2, 1], [1, 2]] },
  // It is in the next room, and there isn't a next room.
  ghost: { lead: 'choir', octave: 0, ground: [6, 4, 7, 6], dum: [0.2, 0, 0, 0, 0, 0], tek: [0, 0, 0, 0, 0, 0], notes: [[6, 5], [5, 1], [6, 3], [8, 3], [7, 5], [6, 1], [5, 6]] },
  // Mind.
  frost: { lead: 'pipe', octave: 0, ground: [1, 5, 1, 5], dum: [0.3, 0, 0, 0, 0, 0], tek: [0.4, 0.2, 0, 0.4, 0.2, 0], notes: [[12, 1], [10, 1], [0, 1], [12, 1], [10, 1], [0, 1], [9, 3], [8, 3], [12, 1], [10, 1], [0, 1], [8, 1], [6, 1], [0, 1], [5, 5], [0, 1]] },
  // And again. And again. And again.
  dance: { lead: 'fiddle', octave: 0, ground: [1, 2, 3, 5], ...JIG, notes: [[1, 1], [3, 1], [5, 1], [8, 1], [5, 1], [3, 1], [2, 1], [4, 1], [6, 1], [9, 1], [6, 1], [4, 1], [3, 1], [5, 1], [8, 1], [10, 1], [8, 1], [5, 1], [9, 1], [7, 1], [5, 1], [8, 1], [8, 1], [8, 1]] },
  // Slow, and all together, and mind the step.
  dead: { lead: 'reed', octave: -1, ground: [6, 6, 3, 6], dum: [1, 0, 0, 0, 0, 0.4], tek: [0, 0, 0, 0, 0, 0], notes: [[1, 3], [1, 2], [1, 1], [1, 3], [3, 2], [2, 1], [2, 2], [1, 1], [1, 2], [2, 1], [1, 6]] },
  // Shh.
  night: { lead: 'pipe', octave: 0, ground: [1, 1, 4, 1], dum: [0.25, 0, 0, 0, 0, 0], tek: [0, 0, 0, 0, 0, 0], notes: [[5, 2], [3, 1], [5, 3], [5, 2], [3, 1], [4, 3], [6, 1], [5, 1], [4, 1], [3, 1], [2, 1], [3, 1], [1, 5], [0, 1]] },
  // Whatever it is, it has stopped when she has stopped.
  wolf: { lead: 'reed', octave: -1, ground: [6, 6, 4, 5], dum: [0.6, 0, 0.3, 0.6, 0, 0.3], tek: [0, 0, 0, 0, 0, 0], notes: [[1, 1], [0, 1], [3, 1], [1, 1], [0, 1], [3, 1], [4, 1], [3, 1], [1, 1], [0, 3], [1, 1], [0, 1], [3, 1], [1, 1], [0, 1], [5, 1], [8, 4], [7, 1], [5, 1]] },
};
/** What was shouted, for whoever hadn't had time to decide which sort of horns. */
export const phraseOf = (it: CryId | ThingId): Phrase => PHRASES[it as ThingId] ?? (it === 'horns' ? PHRASES.goat : PHRASES.fire);

/** One thing in a story, as somebody would hum it. */
export interface Verse {
  thing: ThingId;
  mood: Mood;
  /** From one to four, as it is for everything else that is said. */
  size: number;
}
/** Which end of the band has it. The feet have the bottom of it, and the head has the top. */
export const SEAT: Record<ReturnType<typeof partOf>, number> = { head: 0.32, hands: -0.3, back: 0.12, feet: -0.12, shadow: 0 };
export const seatOf = (thing: ThingId): number => SEAT[partOf(thing)];

/** The part of it that was there before she was. Eight bars. */
export const REFRAIN: Phrase['notes'] = [
  [1, 2], [5, 1], [5, 3], [6, 2], [5, 1], [4, 3], [2, 2], [4, 1], [5, 3], [1, 6],
  [8, 2], [7, 1], [5, 3], [6, 2], [4, 1], [5, 3], [4, 2], [3, 1], [2, 3], [1, 6],
];
export const REFRAIN_GROUND = [1, 4, 5, 1, 7, 4, 5, 1] as const;

export interface Note {
  step: number;
  /** In eighths from the beginning. */
  at: number;
  long: number;
}

export function lay(notes: Phrase['notes']): Note[] {
  let at = 0;
  const out: Note[] = [];
  for (const [step, long] of notes) {
    if (step > 0) out.push({ step, at, long });
    at += long;
  }
  return out;
}

export const lengthOf = (notes: Phrase['notes']): number => notes.reduce((n, [, l]) => n + l, 0);

/** Which note is sounding at this eighth, for somebody who only wants to pluck it. */
export function sounding(notes: Phrase['notes'], eighth: number): number {
  const n = lengthOf(notes);
  const at = ((eighth % n) + n) % n;
  let t = 0;
  let last = 1;
  for (const [step, long] of notes) {
    if (step > 0) last = step;
    if (at < t + long) return last;
    t += long;
  }
  return last;
}
