import { Rng } from '../core/rng.ts';

/** Semitones from C. D dorian, two chords to a phrase, so it can circle for minutes without tiring. */
const CHORDS = [
  { root: 2, tones: [2, 5, 9, 12, 16] }, { root: -2, tones: [-2, 2, 5, 9, 12] },
  { root: 5, tones: [5, 9, 12, 16, 19] }, { root: 0, tones: [0, 4, 7, 14, 16] },
  { root: 2, tones: [2, 5, 9, 12, 17] }, { root: 7, tones: [-5, 2, 7, 11, 14] },
  { root: -2, tones: [-2, 2, 7, 9, 14] }, { root: 0, tones: [0, 5, 7, 12, 14] },
] as const;

export const BPM = 82;
const STEP = 60 / BPM / 4;
const semi = (n: number): number => 2 ** (n / 12);

export interface NoteEvent { voice: 'key' | 'bass' | 'pad' | 'brush' | 'drum'; semitone: number; gain: number; length: number }

/**
 * What to play on one sixteenth. A pure function of position and intensity, so the score can be
 * tested, and layers join as intensity rises: keys, then bass, brushes, drum and a running line.
 */
export function score(step: number, intensity: number): NoteEvent[] {
  const out: NoteEvent[] = [];
  const bar = Math.floor(step / 16), beat = step % 16;
  const chord = CHORDS[bar % CHORDS.length]!;
  const rng = new Rng(step * 7919 + 13);
  if (beat === 0) for (const t of [chord.tones[0], chord.tones[2], chord.tones[4]]) out.push({ voice: 'pad', semitone: t, gain: 0.16 + intensity * 0.06, length: STEP * 16 });
  // A motif that repeats every two bars and is answered every fourth.
  const motif = [0, -1, -1, 2, -1, -1, 3, -1, 1, -1, -1, 4, -1, 2, -1, -1][beat]!;
  const busy = 0.52 + intensity * 0.4;
  const phrase = new Rng((Math.floor(bar / 2) % 4) * 100 + beat + (bar % 2) * 40).next();
  if (motif >= 0 && phrase < busy) {
    const up = bar % 4 === 3 && beat > 7 ? 12 : 0;
    out.push({ voice: 'key', semitone: chord.tones[motif]! + up, gain: (beat === 0 ? 0.62 : 0.42) * (0.85 + rng.next() * 0.3), length: 2 });
  }
  if (intensity > 0.18 && (beat === 0 || beat === 10)) out.push({ voice: 'bass', semitone: chord.root - 24, gain: beat === 0 ? 0.62 : 0.4, length: 1.2 });
  if (intensity > 0.34 && beat % 4 === 2) out.push({ voice: 'brush', semitone: 0, gain: 0.26 + 0.1 * rng.next(), length: 0.2 });
  if (intensity > 0.5 && (beat === 0 || beat === 7 || beat === 8)) out.push({ voice: 'drum', semitone: 0, gain: beat === 7 ? 0.3 : 0.6, length: 0.4 });
  if (intensity > 0.68) out.push({ voice: 'key', semitone: chord.tones[(step * 3) % 5]! + 12, gain: 0.15 + 0.12 * (beat % 4 === 0 ? 1 : 0), length: 0.4 });
  return out;
}

interface Kit { key: AudioBuffer; pad: AudioBuffer; brush: AudioBuffer[]; drum: AudioBuffer[] }

/** Plays the score a moment ahead of time, so a slow frame never makes it stumble. */
export class Music {
  private readonly ctx: AudioContext;
  private readonly out: GainNode;
  private readonly kit: Kit;
  private next: number;
  private step = 0;
  private level = 0;

  constructor(ctx: AudioContext, out: GainNode, kit: Kit) {
    this.ctx = ctx; this.out = out; this.kit = kit;
    this.next = ctx.currentTime + 0.4;
  }

  update(intensity: number): void {
    const now = this.ctx.currentTime;
    // After the tab slept, pick up from here instead of rushing to catch up.
    if (this.next < now - 0.25) this.next = now + 0.05;
    while (this.next < now + 0.24) {
      // Intensity moves in steps at the bar line, where a change of layers belongs.
      if (this.step % 16 === 0) this.level += (intensity - this.level) * 0.6;
      for (const n of score(this.step, this.level)) this.note(n, this.next);
      this.step++;
      this.next += STEP;
    }
  }

  private note(n: NoteEvent, at: number): void {
    const { ctx, kit } = this;
    const src = ctx.createBufferSource(), g = ctx.createGain();
    const pick = (l: AudioBuffer[]): AudioBuffer => l[(Math.random() * l.length) | 0]!;
    src.buffer = n.voice === 'pad' ? kit.pad : n.voice === 'brush' ? pick(kit.brush) : n.voice === 'drum' ? pick(kit.drum) : kit.key;
    src.playbackRate.value = semi(n.semitone);
    src.connect(g).connect(this.out);
    src.onended = () => g.disconnect();
    src.start(at);
    if (n.voice === 'pad') {
      src.loop = true;
      g.gain.setValueAtTime(0, at);
      g.gain.linearRampToValueAtTime(n.gain, at + 0.9);
      g.gain.setValueAtTime(n.gain, at + n.length);
      g.gain.linearRampToValueAtTime(0, at + n.length + 1.1);
      src.stop(at + n.length + 1.2);
    } else {
      g.gain.setValueAtTime(n.gain, at);
      if (n.length < 2) { g.gain.setTargetAtTime(0, at + n.length * 0.6, n.length * 0.2); src.stop(at + n.length * 2 + 0.2); }
    }
  }
}
