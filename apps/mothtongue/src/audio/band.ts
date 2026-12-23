// Plays the ballad. Who is playing, and how many of them, is a matter of how many people believe it.

import type { CryId } from '../sim/types.ts';
import { GUT, LONG, type Name } from './sounds.ts';
import { BAR, EIGHTH, REFRAIN, REFRAIN_GROUND, lay, lengthOf, midi, phraseOf, sounding, type Lead, type Mood, type Note, type Phrase } from './tune.ts';

/** Sets something going at a moment. What comes back stops it. */
export type Play = (name: Name, n: number, o: { at: number; gain: number; rate?: number; pan?: number; long?: number }) => (() => void) | null;

/** What the band thinks is going on. */
export type Scene = 'off' | 'title' | 'fight' | 'cry' | 'last' | 'song';

const nearest = (list: readonly number[], m: number): number => {
  let best = 0;
  for (let i = 1; i < list.length; i++) if (Math.abs((list[i] as number) - m) < Math.abs((list[best] as number) - m)) best = i;
  return best;
};

/** Behind the fighting: four bars that never quite arrive anywhere. */
const UNDER = [1, 1, 7, 1, 1, 4, 7, 5] as const;
const REFRAIN_NOTES = lay(REFRAIN);
const REFRAIN_LONG = lengthOf(REFRAIN);

export class Band {
  scene: Scene = 'off';
  mood: Mood = 'plain';
  /** How much trouble she is in, from 0 to 1. */
  heat = 0;
  /** How many people believe it. */
  many = 0;
  private readonly play: Play;
  private t0 = 0;
  private k = 0;
  private e = EIGHTH;
  private phrase: Phrase | null = null;
  private laid: Note[] = [];
  private first = 0;
  private song: { note: Note; octave: number; lead: Lead | null }[] = [];
  private songLong = 0;
  private roots: number[] = [];
  private ahead: { at: number; stop: () => void }[] = [];
  /** Extra beats somebody running away has earned. */
  private kicks = 0;

  constructor(play: Play) {
    this.play = play;
  }

  // ------------------------------------------------------------------ cues

  /** Nothing already promised is kept, except what has started. */
  private cut(t: number): void {
    for (const a of this.ahead) if (a.at > t) a.stop();
    this.ahead = [];
  }

  private from(t: number, scene: Scene, e = EIGHTH): void {
    this.cut(t);
    this.scene = scene;
    this.t0 = t;
    this.k = 0;
    this.e = e;
  }

  title(t: number): void {
    this.mood = 'plain';
    this.from(t, 'title', 0.31);
  }

  fight(t: number): void {
    if (this.scene === 'fight') return;
    // The drums wait for the end of the bar like anybody else.
    const going = this.scene !== 'off' && this.k > 0;
    const bar = going ? this.t0 + Math.ceil((t - this.t0) / this.e / BAR) * BAR * this.e : t;
    this.from(going && bar - t < 1.2 ? bar : t + 0.05, 'fight');
  }

  /** Everything stops, and starts again from the shout. */
  cry(cry: CryId, t: number): void {
    this.phrase = phraseOf(cry);
    this.laid = lay(this.phrase.notes);
    this.many = 1;
    this.first = 0;
    this.from(t, 'cry');
    this.low(t, 1, 0.9, 0);
    this.play('dum', 0, { at: t, gain: 1 });
    this.play('stamp', 0, { at: t, gain: 0.7 });
  }

  /** One more person believes it, and theirs is the next note. */
  believe(t: number, pan: number): void {
    const p = this.phrase;
    if (this.scene !== 'cry' || !p) return;
    const k = this.first++;
    const beat = this.t0 + Math.round((t - this.t0) / this.e) * this.e;
    const at = beat > t - 0.02 && beat - t < 0.07 ? beat : t;
    this.pluck(midi(sounding(p.notes, k), this.mood, Math.max(0, p.octave)), at, 0.62 + 0.02 * k, pan);
    if (k > 3) this.pluck(midi(sounding(p.notes, k), this.mood, Math.max(0, p.octave) + 1), at + 0.012, 0.2 + 0.02 * k, pan);
  }

  kick(): void {
    this.kicks++;
  }

  /** It isn't true any more, and it doesn't finish the line. */
  unravel(t: number, back: boolean): void {
    if (this.scene !== 'cry') return;
    this.cut(t);
    this.pluck(midi(7, this.mood, -1), t, 0.5, 0);
    this.pluck(midi(4, this.mood, 0), t + 0.09, 0.3, 0);
    this.phrase = null;
    this.from(t + 0.75, back ? 'fight' : 'last');
  }

  last(t: number): void {
    this.from(t + 0.9, 'last');
  }

  hush(t: number): void {
    this.cut(t);
    this.scene = 'off';
  }

  /** What he runs off singing: a bar for everything he saw, each as long as it takes him to shout it, and home again. */
  tell(cries: readonly CryId[], t: number, line: number): void {
    this.song = [];
    this.roots = [];
    let at = 0;
    for (const c of cries) {
      const p = phraseOf(c);
      for (const n of lay(p.notes)) if (n.at < BAR) this.song.push({ note: { ...n, at: n.at + at, long: Math.min(n.long, BAR - n.at) }, octave: Math.min(0, p.octave), lead: p.lead });
      this.roots.push(p.ground[0]);
      at += BAR;
    }
    for (const n of REFRAIN_NOTES) if (n.at >= 6 * BAR) this.song.push({ note: { ...n, at: n.at - 6 * BAR + at }, octave: 0, lead: null });
    this.roots.push(5, 1);
    this.songLong = at + 2 * BAR;
    this.from(t, 'song', line / BAR);
  }

  /** One bar of one deed, while its picture is being sewn. */
  page(cry: CryId, i: number, t: number): void {
    if (i === 0) this.hush(t);
    const p = phraseOf(cry);
    const o = Math.min(0, p.octave);
    this.low(t, p.ground[0], 0.55, 0);
    for (const n of lay(p.notes)) {
      if (n.at >= BAR) break;
      const long = Math.min(n.long, BAR - n.at) * EIGHTH;
      this.pluck(midi(n.step, this.mood, o), t + n.at * EIGHTH, 0.7, 0);
      if (p.lead !== 'gut') this.hold(p.lead, midi(n.step, this.mood, o), t + n.at * EIGHTH, long, 0.17, 0.15);
    }
  }

  /** The last line of it. Or, if nobody was left to sing, only the last note. */
  close(t: number, sung: boolean): void {
    if (!sung) {
      this.low(t, 1, 0.6, 0);
      return;
    }
    for (const n of REFRAIN_NOTES)
      if (n.at >= 6 * BAR) {
        const at = t + (n.at - 6 * BAR) * 0.29;
        this.pluck(midi(n.step, this.mood, 0), at, 0.7, 0);
        if (n.at >= 7 * BAR) this.pluck(midi(5, this.mood, -1), at + 0.03, 0.35, 0);
      }
    this.low(t, 5, 0.5, 0);
    this.low(t + BAR * 0.29, 1, 0.6, 0);
  }

  // ------------------------------------------------------------------ hands

  private keep(at: number, stop: (() => void) | null): void {
    if (stop) this.ahead.push({ at, stop });
  }
  private pluck(m: number, at: number, gain: number, pan: number): void {
    const n = nearest(GUT, m);
    this.keep(at, this.play('gut', n, { at, gain, pan, rate: 2 ** ((m - (GUT[n] as number)) / 12) }));
  }
  /** The two bottom strings together. */
  private low(at: number, step: number, gain: number, pan: number): void {
    const m = midi(step, this.mood, step > 4 ? -3 : -2);
    this.pluck(m, at, gain, pan);
    this.pluck(m + 7, at + 0.014, gain * 0.55, pan);
  }
  private hold(lead: Exclude<Lead, 'gut'> | 'choir', m: number, at: number, long: number, gain: number, pan: number): void {
    const n = nearest(LONG, m);
    this.keep(at, this.play(lead, n, { at, gain, pan, long, rate: 2 ** ((m - (LONG[n] as number)) / 12) }));
  }
  private beat(name: 'dum' | 'tek' | 'stamp' | 'claps' | 'buzz', k: number, at: number, gain: number, pan = 0): void {
    if (gain > 0.02) this.keep(at, this.play(name, k % (name === 'buzz' ? 2 : 3), { at, gain, pan }));
  }

  // ------------------------------------------------------------------ playing

  /** Plays everything due before `now + look`. */
  tick(now: number, look = 0.15): void {
    if (this.scene === 'off') return;
    // After a long absence, carry on from here instead of catching up.
    const behind = Math.floor((now - this.t0) / this.e) - this.k;
    if (behind > 3) this.k += behind;
    while ((this.scene as Scene) !== 'off' && this.t0 + this.k * this.e < now + look) {
      const t = this.t0 + this.k * this.e;
      this.eighth(this.k, t);
      this.k++;
    }
    if (this.ahead.length > 80) this.ahead = this.ahead.filter((a) => a.at > now);
  }

  private eighth(k: number, t: number): void {
    const b = k % BAR;
    const bar = Math.floor(k / BAR);
    switch (this.scene) {
      case 'title': {
        // Eight bars of tune and four of nothing much, for as long as anybody sits there.
        const round = k % (REFRAIN_LONG + 4 * BAR);
        const at = Math.floor(round / BAR);
        if (b === 0) this.low(t, at < 8 ? (REFRAIN_GROUND[at] as number) : 1, at < 8 ? 0.42 : 0.26, -0.15);
        for (const n of REFRAIN_NOTES) if (n.at === round) this.pluck(midi(n.step, this.mood, 0), t, 0.6, 0.12);
        if (Math.floor(k / (REFRAIN_LONG + 4 * BAR)) % 2 === 1) for (const n of REFRAIN_NOTES) if (n.at === round && at >= 4) this.hold('pipe', midi(n.step, this.mood, 0), t, n.long * this.e, 0.12, 0.45);
        return;
      }
      case 'fight': {
        const h = 0.35 + 0.65 * this.heat;
        const root = UNDER[bar % 8] as number;
        this.beat('dum', k, t, ([1, 0, 0.3, 0.75, 0, 0.42][b] as number) * 0.62 * h);
        this.beat('tek', k, t, ([0, 0.26, 0.4, 0, 0.26, 0.46][b] as number) * 0.55 * this.heat, 0.25);
        this.beat('buzz', k, t, ([0.5, 0, 0.3, 0.42, 0, 0.3][b] as number) * 0.4 * h, -0.2);
        if (b === 0) this.low(t, root, 0.5 * h, 0);
        else if (b === 3) this.pluck(midi(root, this.mood, root > 4 ? -2 : -1), t, 0.34 * h, 0);
        else if (b === 5 && this.heat > 0.45) this.pluck(midi(root + 4, this.mood, -2), t, 0.3 * h, 0);
        return;
      }
      case 'cry': {
        const p = this.phrase;
        if (!p) return;
        const n = this.many;
        const at = k % (4 * BAR);
        const root = p.ground[bar % 4] as number;
        const full = Math.min(1, n / 10);
        const kick = this.kicks > 0 && (b === 0 || b === 3 || b === 5);
        if (kick) this.kicks--;
        if (n >= 2) {
          this.beat('dum', k, t, (p.dum[b] as number) * (0.45 + 0.5 * full) + (kick ? 0.35 : 0));
          this.beat('buzz', k, t, ([0.6, 0, 0.35, 0.5, 0, 0.35][b] as number) * (0.25 + 0.3 * full), -0.2);
        }
        if (n >= 4) this.beat('tek', k, t, (p.tek[b] as number) * (0.3 + 0.35 * full), 0.25);
        if (b === 0) this.low(t, root, 0.55 + 0.25 * full, 0);
        else if (b === 3) this.pluck(midi(root, this.mood, root > 4 ? -2 : -1), t, 0.45 + 0.1 * full, 0);
        for (const note of this.laid) {
          if (note.at !== at) continue;
          const long = note.long * this.e;
          const m = midi(note.step, this.mood, p.octave);
          if (n >= 3 && p.lead !== 'gut') this.hold(p.lead, m, t, long * 0.97, 0.26 + 0.24 * full, 0.1);
          else this.pluck(m, t, 0.55, 0.1);
          // Thirds, from somebody who can't help it.
          if (n >= 6 && p.lead !== 'gut') this.hold(p.lead === 'scrape' ? 'fiddle' : p.lead, midi(note.step - 2, this.mood, p.octave), t + 0.01, long * 0.95, 0.1 + 0.12 * full, -0.3);
        }
        if (n >= 6 && b === 0) {
          this.hold('choir', midi(root, this.mood, root > 4 ? -1 : 0), t, BAR * this.e, 0.1 + 0.2 * full, -0.35);
          this.hold('choir', midi(root + 4, this.mood, root > 4 ? -1 : 0), t + 0.02, BAR * this.e, 0.08 + 0.18 * full, 0.35);
        }
        if (n >= 5 && (b === 0 || b === 3)) this.beat('stamp', k, t, 0.35 + 0.5 * full);
        if (n >= 8 && (b === 3 || (b === 5 && bar % 2 === 1))) this.beat('claps', k, t + 0.005, 0.5 * full, 0.15);
        return;
      }
      case 'last':
        // One heart, going like anything.
        if (b === 0) this.beat('dum', k, t, 0.42);
        if (b === 1) this.beat('dum', k, t - 0.03, 0.24);
        if (k % (4 * BAR) === 0) this.low(t, 1, 0.24, 0);
        return;
      case 'song': {
        if (k >= this.songLong) {
          this.scene = 'off';
          return;
        }
        if (b === 0) this.low(t, this.roots[bar] ?? 1, 0.42, 0);
        for (const s of this.song)
          if (s.note.at === k) {
            this.pluck(midi(s.note.step, this.mood, s.octave), t, 0.72, 0.05);
            if (s.lead && s.lead !== 'gut' && s.note.long > 1) this.hold(s.lead, midi(s.note.step, this.mood, s.octave), t, s.note.long * this.e, 0.07, 0.3);
          }
        return;
      }
      default:
    }
  }
}
