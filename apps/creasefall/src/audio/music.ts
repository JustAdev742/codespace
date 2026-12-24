import { clamp01 } from '../core/math.ts';
import { Rng } from '../core/rng.ts';

interface Chord { root: number; tones: readonly number[] }

/** Semitones from C. D dorian, two chords to a phrase, so it can circle for minutes without tiring. */
const DAY: readonly Chord[] = [
  { root: 2, tones: [2, 5, 9, 12, 16] }, { root: -2, tones: [-2, 2, 5, 9, 12] },
  { root: 5, tones: [5, 9, 12, 16, 19] }, { root: 0, tones: [0, 4, 7, 14, 16] },
  { root: 2, tones: [2, 5, 9, 12, 17] }, { root: 7, tones: [-5, 2, 7, 11, 14] },
  { root: -2, tones: [-2, 2, 7, 9, 14] }, { root: 0, tones: [0, 5, 7, 12, 14] },
];
/** The same key after sundown: the bright chords are gone and the last one leans back into the first. */
const DUSK: readonly Chord[] = [
  { root: 2, tones: [2, 5, 9, 12, 17] }, { root: 7, tones: [-5, 2, 7, 10, 14] },
  { root: 3, tones: [3, 7, 10, 14, 15] }, { root: 9, tones: [-3, 1, 7, 9, 13] },
  { root: 2, tones: [2, 5, 9, 14, 17] }, { root: -2, tones: [-2, 2, 5, 10, 14] },
  { root: 7, tones: [-5, 2, 5, 10, 14] }, { root: 9, tones: [-3, 4, 7, 13, 16] },
];

/** The tune: for each bar where notes begin, in sixteenths, how high and how long. */
type Bar = ReadonlyArray<readonly [at: number, semitone: number, length: number]>;
const DAY_TUNE: readonly Bar[] = [
  [[0, 9, 6], [6, 5, 2], [8, 4, 4], [12, 2, 4]], [[0, 5, 8], [8, 2, 6]],
  [[0, 12, 6], [6, 9, 2], [8, 7, 4], [12, 5, 4]], [[0, 4, 8], [8, 7, 7]],
  [[0, 9, 4], [4, 12, 2], [6, 14, 6], [12, 12, 4]], [[0, 11, 8], [8, 7, 6]],
  [[0, 9, 6], [6, 7, 2], [8, 5, 4], [12, 2, 4]], [[0, 4, 10], [10, 2, 5]],
];
const DUSK_TUNE: readonly Bar[] = [
  [[0, 14, 3], [3, 12, 3], [6, 9, 2], [8, 5, 7]], [[0, 7, 6], [6, 10, 2], [8, 9, 4], [12, 7, 4]],
  [[0, 10, 6], [6, 7, 2], [8, 3, 7]], [[0, 4, 4], [4, 7, 4], [8, 9, 4], [12, 13, 4]],
  [[0, 14, 8], [8, 9, 4], [12, 12, 4]], [[0, 10, 6], [6, 9, 2], [8, 5, 7]],
  [[0, 7, 3], [3, 5, 3], [6, 7, 2], [8, 10, 7]], [[0, 9, 4], [4, 13, 4], [8, 16, 7]],
];

/** Beats a minute when the match begins, and how many more by the end. */
export const BPM = 82;
const QUICKER = 20;
export const bpmAt = (hour: number): number => BPM + QUICKER * clamp01((hour - 0.25) / 0.75);
/** How much every voice is turned down once all of them play. */
const HUSH = 0.42;
const semi = (n: number): number => 2 ** (n / 12);

export type Voice = 'key' | 'bass' | 'pad' | 'brush' | 'drum' | 'comb' | 'tick';
/** `length` is in sixteenths. */
export interface NoteEvent { voice: Voice; semitone: number; gain: number; length: number }

/**
 * What to play on one sixteenth. A pure function of position, intensity and hour, so the score can be
 * tested. Layers join as intensity rises: keys, then bass, brushes, a tune on comb and paper, drum and a running
 * line. The hour picks the harmony: once the sun is low the same key turns dark, and the bass begins to walk.
 */
export function score(step: number, intensity: number, hour = 0): NoteEvent[] {
  const out: NoteEvent[] = [];
  const bar = Math.floor(step / 16), beat = step % 16, late = hour > 0.62;
  const chord = (late ? DUSK : DAY)[bar % 8]!;
  const rng = new Rng(step * 7919 + 13);
  if (beat === 0) for (const t of [chord.tones[0]!, chord.tones[2]!, chord.tones[4]!]) out.push({ voice: 'pad', semitone: t, gain: 0.16 + intensity * 0.06, length: 16 });
  // A motif that repeats every two bars and is answered every fourth.
  const motif = [0, -1, -1, 2, -1, -1, 3, -1, 1, -1, -1, 4, -1, 2, -1, -1][beat]!;
  const busy = 0.52 + intensity * 0.4;
  const phrase = new Rng((Math.floor(bar / 2) % 4) * 100 + beat + (bar % 2) * 40).next();
  if (motif >= 0 && phrase < busy) {
    const up = bar % 4 === 3 && beat > 7 ? 12 : 0;
    out.push({ voice: 'key', semitone: chord.tones[motif]! + up, gain: (beat === 0 ? 0.62 : 0.42) * (0.85 + rng.next() * 0.3), length: 11 });
  }
  // The tune comes round every other time, so that it stays welcome.
  if ((Math.floor(bar / 8) % 2 === 1 || intensity > 0.6) && intensity > 0.08) {
    for (const [at, semitone, length] of (late ? DUSK_TUNE : DAY_TUNE)[bar % 8]!) if (at === beat) out.push({ voice: 'comb', semitone, gain: 0.2 + intensity * 0.16, length });
  }
  if (intensity > 0.18) {
    if (beat === 0 || beat === 10) out.push({ voice: 'bass', semitone: chord.root - 24, gain: beat === 0 ? 0.62 : 0.4, length: 6 });
    else if (late && beat % 4 === 2 && intensity > 0.45) out.push({ voice: 'bass', semitone: chord.root - 24 + (beat === 6 ? 7 : beat === 14 ? -1 : 0), gain: 0.34, length: 3 });
  }
  if (intensity > 0.34 && beat % 4 === 2) out.push({ voice: 'brush', semitone: 0, gain: 0.26 + 0.1 * rng.next(), length: 1 });
  if (intensity > 0.42 && beat % 2 === 0) out.push({ voice: 'tick', semitone: 0, gain: beat % 4 === 0 ? 0.2 : 0.12, length: 1 });
  // Every fourth bar ends in a roll that leads into the next.
  const roll = bar % 4 === 3 && beat >= 12;
  if (intensity > 0.5 && (beat === 0 || beat === 7 || beat === 8 || (late && beat === 4))) out.push({ voice: 'drum', semitone: 0, gain: beat === 7 || beat === 4 ? 0.3 : 0.6, length: 2 });
  if (intensity > 0.5 && roll) out.push({ voice: 'drum', semitone: beat - 12, gain: 0.26 + (beat - 12) * 0.08, length: 1 });
  if (intensity > 0.68) out.push({ voice: 'key', semitone: chord.tones[(step * 3) % 5]! + 12, gain: 0.15 + 0.12 * (beat % 4 === 0 ? 1 : 0), length: 2 });
  return out;
}

export type StingId = 'win' | 'lose' | 'last';
interface StingNote extends NoteEvent { at: number }
const chordOf = (at: number, voice: Voice, tones: readonly number[], gain: number, length: number): StingNote[] => tones.map((semitone) => ({ at, voice, semitone, gain, length }));

/** Short pieces with a beginning and an end, in sixteenths. The score holds its breath for as long as they last. */
export const STINGS: Record<StingId, readonly StingNote[]> = {
  // The tune's own first bars, turned to major and finished at last.
  win: [
    ...[[0, 2], [1, 6], [2, 9], [3, 14]].map(([at, semitone]) => ({ at: at!, voice: 'key' as const, semitone: semitone!, gain: 0.7, length: 12 })),
    ...chordOf(0, 'pad', [2, 6, 9], 0.24, 12), ...chordOf(12, 'pad', [-5, 2, 11], 0.24, 8), ...chordOf(20, 'pad', [2, 6, 14], 0.26, 20),
    { at: 4, voice: 'comb', semitone: 14, gain: 0.42, length: 5 }, { at: 9, voice: 'comb', semitone: 13, gain: 0.36, length: 2 }, { at: 11, voice: 'comb', semitone: 11, gain: 0.36, length: 2 },
    { at: 13, voice: 'comb', semitone: 9, gain: 0.38, length: 3 }, { at: 16, voice: 'comb', semitone: 11, gain: 0.4, length: 4 }, { at: 20, voice: 'comb', semitone: 14, gain: 0.46, length: 14 },
    ...[0, 4, 8, 12, 16, 18, 20].map((at) => ({ at, voice: 'drum' as const, semitone: 0, gain: at === 20 ? 0.9 : 0.55, length: 2 })),
    { at: 0, voice: 'bass', semitone: -22, gain: 0.7, length: 10 }, { at: 12, voice: 'bass', semitone: -17, gain: 0.6, length: 7 }, { at: 20, voice: 'bass', semitone: -22, gain: 0.8, length: 14 },
    ...[[20, 14], [21, 18], [22, 21], [23, 26]].map(([at, semitone]) => ({ at: at!, voice: 'key' as const, semitone: semitone!, gain: 0.6, length: 14 })),
  ],
  // Three steps down and an open end.
  lose: [
    { at: 0, voice: 'comb', semitone: 5, gain: 0.3, length: 4 }, { at: 4, voice: 'comb', semitone: 4, gain: 0.28, length: 4 }, { at: 8, voice: 'comb', semitone: 2, gain: 0.3, length: 10 },
    ...chordOf(0, 'pad', [-5, 2, 10], 0.2, 8), ...chordOf(8, 'pad', [-3, 2, 9], 0.2, 14),
    { at: 0, voice: 'key', semitone: 10, gain: 0.44, length: 12 }, { at: 4, voice: 'key', semitone: 7, gain: 0.4, length: 12 }, { at: 8, voice: 'key', semitone: 2, gain: 0.48, length: 14 }, { at: 8, voice: 'bass', semitone: -22, gain: 0.5, length: 12 },
  ],
  // Two left. Everything stops for one long breath.
  last: [
    { at: 0, voice: 'drum', semitone: -5, gain: 0.95, length: 4 }, { at: 3, voice: 'drum', semitone: -5, gain: 0.6, length: 4 }, ...chordOf(0, 'pad', [-10, 2, 3], 0.26, 12),
    { at: 0, voice: 'bass', semitone: -22, gain: 0.85, length: 12 }, { at: 8, voice: 'drum', semitone: -5, gain: 0.95, length: 4 }, { at: 11, voice: 'drum', semitone: -5, gain: 0.6, length: 4 }, { at: 12, voice: 'comb', semitone: 9, gain: 0.3, length: 4 },
  ],
};
const lengthOf = (id: StingId): number => Math.max(...STINGS[id].map((n) => n.at + n.length));

interface Kit { key: AudioBuffer; pad: AudioBuffer; comb: AudioBuffer; tick: AudioBuffer[]; brush: AudioBuffer[]; drum: AudioBuffer[] }

/** Plays the score a moment ahead of time, so a slow frame never makes it stumble. */
export class Music {
  private readonly ctx: AudioContext;
  private readonly out: GainNode;
  /** What the score plays through; a sting closes it and opens it again. */
  private readonly band: GainNode;
  private readonly kit: Kit;
  private next: number;
  private step = 0;
  private level = 0;
  private hour = 0;
  private beat = 60 / BPM / 4;

  constructor(ctx: AudioContext, out: GainNode, kit: Kit) {
    this.ctx = ctx; this.out = out; this.kit = kit;
    this.band = ctx.createGain();
    this.band.connect(out);
    this.next = ctx.currentTime + 0.4;
  }

  update(intensity: number, hour: number): void {
    const now = this.ctx.currentTime;
    // After the tab slept, pick up from here instead of rushing to catch up.
    if (this.next < now - 0.25) this.next = now + 0.05;
    while (this.next < now + 0.24) {
      // Everything changes at the bar line, where a change belongs. Up is quicker than down.
      if (this.step % 16 === 0) {
        this.level += (intensity - this.level) * (intensity > this.level ? 0.7 : 0.45);
        // The harmony only turns when its round of eight is over.
        if (this.step % 128 === 0 || hour < this.hour) this.hour = hour;
        this.beat = 60 / bpmAt(hour) / 4;
      }
      // More voices, not more noise: at its busiest it must still let a footstep through.
      const hush = 1 - HUSH * this.level;
      for (const n of score(this.step, this.level, this.hour)) this.note({ ...n, gain: n.gain * hush }, this.next, this.band);
      this.step++;
      this.next += this.beat;
    }
  }

  /** Plays a short piece now. The score falls silent under it and starts again from its first bar. */
  sting(id: StingId): void {
    const at = this.ctx.currentTime + 0.04, beat = 60 / 104 / 4, end = at + lengthOf(id) * beat, g = this.band.gain;
    g.cancelScheduledValues(at);
    g.setTargetAtTime(0, at, 0.05);
    g.setTargetAtTime(1, end, 0.25);
    this.step = 0;
    this.next = Math.max(this.next, end);
    for (const n of STINGS[id]) this.note({ ...n, length: n.length * (beat / this.beat) }, at + n.at * beat, this.out);
  }

  private note(n: NoteEvent, at: number, to: AudioNode): void {
    const { ctx, kit } = this;
    const src = ctx.createBufferSource(), g = ctx.createGain(), length = n.length * this.beat;
    const pick = (l: AudioBuffer[]): AudioBuffer => l[(Math.random() * l.length) | 0]!;
    src.buffer = n.voice === 'pad' ? kit.pad : n.voice === 'comb' ? kit.comb : n.voice === 'brush' ? pick(kit.brush) : n.voice === 'drum' ? pick(kit.drum) : n.voice === 'tick' ? pick(kit.tick) : kit.key;
    src.playbackRate.value = semi(n.semitone);
    src.connect(g).connect(to);
    src.onended = () => g.disconnect();
    src.start(at);
    if (n.voice === 'pad' || n.voice === 'comb') {
      const [rise, fall] = n.voice === 'pad' ? [0.9, 1.1] : [0.05, 0.12];
      src.loop = true;
      g.gain.setValueAtTime(0, at);
      g.gain.linearRampToValueAtTime(n.gain, at + rise);
      g.gain.setValueAtTime(n.gain, Math.max(at + rise, at + length - 0.02));
      g.gain.linearRampToValueAtTime(0, at + length + fall);
      src.stop(at + length + fall + 0.1);
    } else {
      g.gain.setValueAtTime(n.gain, at);
      if (length < 1.6) { g.gain.setTargetAtTime(0, at + length * 0.6, Math.max(0.02, length * 0.2)); src.stop(at + length * 2 + 0.2); }
    }
  }
}
