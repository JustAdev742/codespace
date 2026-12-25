// Plays the ballad. Who is playing, and how many of them, is a matter of how many people believe it.

import type { Doing, Habit, ThingId } from '../sim/tale.ts';
import type { CryId } from '../sim/types.ts';
import { GUT, LONG, type Name } from './sounds.ts';
import { BAR, EIGHTH, REFRAIN, REFRAIN_GROUND, lay, lengthOf, midi, phraseOf, seatOf, sounding, type Lead, type Mood, type Note, type Phrase, type Verse } from './tune.ts';

/** Sets something going at a moment. What comes back stops it. Something played `back` swells for so many seconds and ends there. */
export type Play = (name: Name, n: number, o: { at: number; gain: number; rate?: number; pan?: number; long?: number; back?: number }) => (() => void) | null;

/** What the band thinks is going on. */
export type Scene = 'off' | 'title' | 'fight' | 'cry' | 'last' | 'song' | 'road' | 'gate' | 'become' | 'inn' | 'fair' | 'city';

/** What each sort of person has to tell it on. You could know them by it in the dark, and on that road you have to. */
export const PLAYS: Record<Habit, Lead> = { grow: 'squeeze', swap: 'pipe', join: 'reed', sour: 'scrape', sweeten: 'choir', forget: 'gut' };
/** And somebody who only ever wants to get it right has a fiddle with three strings on it. */
const leadOf = (whose: Doing): Lead => (whose === 'true' ? 'fiddle' : whose === 'gift' ? 'choir' : PLAYS[whose]);
/** How much of the band has turned out, for something that size. */
const HEFT = [0, 0.62, 0.8, 0.92, 1.05] as const;

const nearest = (list: readonly number[], m: number): number => {
  let best = 0;
  for (let i = 1; i < list.length; i++) if (Math.abs((list[i] as number) - m) < Math.abs((list[best] as number) - m)) best = i;
  return best;
};

/** Behind the fighting: four bars that never quite arrive anywhere. */
const UNDER = [1, 1, 7, 1, 1, 4, 7, 5] as const;
const REFRAIN_NOTES = lay(REFRAIN);
const REFRAIN_LONG = lengthOf(REFRAIN);
/** On the road she has it to herself, and she only ever remembers a bit of it. Two bars of something, and then her own feet. */
const STRAYS = [0, 6, 4, 2] as const;
/** They stop for a drink. */
const DRINK = 4;

export class Band {
  scene: Scene = 'off';
  mood: Mood = 'plain';
  /** How much trouble she is in, from 0 to 1. */
  heat = 0;
  /** How many people believe it. */
  many = 0;
  /** How near she is to whoever has been paid to play, from 0 to 1. */
  near = 0;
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
  private moods: Mood[] = [];
  private ahead: { at: number; stop: () => void }[] = [];
  /** What she is turning into, which of how many it is, and how loud that makes it. */
  private now: Verse | null = null;
  private full = 1;
  private more = false;
  /** Extra beats somebody running away has earned. */
  private kicks = 0;
  /** Which bars of it he has never been sure of. */
  private lost: ReadonlySet<number> = new Set();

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
  unravel(t: number, back: 'fight' | 'last' | 'fair'): void {
    if (this.scene !== 'cry') return;
    this.cut(t);
    this.pluck(midi(7, this.mood, -1), t, 0.5, 0);
    this.pluck(midi(4, this.mood, 0), t + 0.09, 0.3, 0);
    this.phrase = null;
    if (back === 'fair') this.from(t + 0.75, 'fair', 0.225);
    else this.from(t + 0.75, back);
  }

  last(t: number): void {
    this.from(t + 0.9, 'last');
  }

  hush(t: number): void {
    this.cut(t);
    this.scene = 'off';
  }

  /** A bar of it, once, for as long as anybody could have thought that they saw it. */
  glimpse(cry: CryId, t: number, long: number): void {
    this.hush(t);
    const p = phraseOf(cry);
    const o = Math.min(0, p.octave);
    this.low(t, 1, 0.8, 0);
    this.beat('dum', 0, t, 0.8);
    for (const n of lay(p.notes)) {
      const at = n.at * EIGHTH;
      if (at >= long) break;
      this.pluck(midi(n.step, this.mood, o), t + at, 0.72, 0);
      if (p.lead !== 'gut') this.hold(p.lead, midi(n.step, this.mood, o), t + at, Math.min(n.long * EIGHTH, long - at), 0.3, 0);
    }
    // And whatever it had been going to say next.
    this.pluck(midi(7, this.mood, -1), t + long, 0.42, 0);
    this.pluck(midi(4, this.mood, 0), t + long + 0.09, 0.26, 0);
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
  page(cry: CryId | ThingId, i: number, t: number): void {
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

  // ------------------------------------------------------------------ the road, and the town at the end of it

  /** By herself, at night, with a long way to go. */
  road(t: number): void {
    if (this.scene !== 'road') this.from(t, 'road', 0.31);
  }

  /** Somebody has the floor. One note, very quiet, on whatever it is they have. */
  lean(t: number, whose: Doing, gain: number, pan: number): void {
    const m = midi(whose === 'swap' ? 8 : 1, 'plain', whose === 'grow' ? -1 : 0);
    for (let i = 0; i < 2; i++) this.note(leadOf(whose), m, t + i * 1.5, 1.45, 0.075 * gain, pan);
  }

  /** And this is what they have done to it. */
  retell(t: number, whose: Doing, did: Doing, was: Verse | null, now: Verse | null, gain: number, pan: number): void {
    const lead = leadOf(whose);
    const one = (v: Verse, mood: Mood, up: number, g: number, p: number, lose = false): void => {
      const f = phraseOf(v.thing);
      lay(f.notes).forEach((n, i) => {
        if (n.at >= BAR || (lose && i % 2 === 1)) return;
        const at = t + n.at * EIGHTH;
        const long = Math.min(n.long, BAR - n.at) * EIGHTH;
        const m = midi(n.step, mood, Math.min(0, f.octave) + up);
        this.note(lead, m, at, long, g, p);
        // It isn't only bigger. It has brought its big brother.
        if (did === 'grow') this.note('gut', m - 12, at, long, g * 0.8, p);
        if (did === 'sweeten') this.note(lead, midi(n.step + 2, mood, Math.min(0, f.octave) + up), at + 0.02, long, g * 0.6, p);
      });
    };
    const v = now ?? was;
    if (!v) return;
    const loud = 0.34 * gain;
    if (did === 'grow') {
      one(v, v.mood, -1, loud * 1.25, pan);
      this.beat('dum', 0, t, 0.6 * gain, pan);
    } else if (did === 'join') {
      if (was) one(was, was.mood, 0, loud * 0.8, pan - 0.2);
      one(v, v.mood, 0, loud * 0.8, pan + 0.2);
    } else if (did === 'sour') one(v, 'sour', 0, loud, pan);
    else if (did === 'sweeten') one(v, 'sweet', 0, loud, pan);
    else if (did === 'forget') one(was ?? v, (was ?? v).mood, 0, loud, pan, true);
    else one(v, v.mood, whose === 'swap' ? 1 : 0, loud, pan);
  }

  /** What it goes off humming: the next bar, and nobody under it. */
  flit(t: number, v: Verse, gain: number, pan: number): void {
    const f = phraseOf(v.thing);
    for (const n of lay(f.notes)) {
      if (n.at < BAR || n.at >= 2 * BAR) continue;
      const u = (n.at - BAR) / BAR;
      this.note('pipe', midi(n.step, v.mood, Math.min(0, f.octave) + 1), t + (n.at - BAR) * EIGHTH, Math.min(n.long, 2 * BAR - n.at) * EIGHTH, 0.15 * gain * (1 - 0.6 * u), pan * (1 - u * 0.5));
    }
  }
  /** Down it comes, in no particular order. */
  swat(t: number, gain: number, pan: number): void {
    [9, 6, 7, 3, 4, 1].forEach((s, i) => this.pluck(midi(s, 'sour', 0), t + i * 0.055 + i * i * 0.008, (0.5 - i * 0.05) * gain, pan));
  }

  /** In at the gate. They have all stopped talking, and nobody has started singing. */
  gate(t: number, mood: Mood): void {
    this.mood = mood;
    this.from(t, 'gate');
  }
  /** Her shadow has gone first. It is one long breath in. `long` is how much of one there is. */
  omen(t: number, v: Verse, long = 1): void {
    this.cut(t);
    this.scene = 'off';
    const f = phraseOf(v.thing);
    const first = lay(f.notes)[0]?.step ?? 1;
    const o = Math.min(0, f.octave) - 1;
    for (let i = 0; i < 4; i++) {
      const at = t + (i * long) / 4;
      this.beat('tub', i, at, 0.32 + 0.16 * i);
      this.beat('dum', i, at + long / 8, 0.12 + 0.1 * i);
      this.pluck(midi(i === 3 ? 7 : first, v.mood, o), at, 0.34 + 0.1 * i, seatOf(v.thing));
    }
    // Everything that is about to be plucked, the other way round.
    for (const s of [1, 5, first]) this.swell(midi(s, v.mood, -1), t + long, 0.5, long * 0.95, seatOf(v.thing) * 0.5);
  }
  /** And now she has. Two bars of it, by everybody, and then whatever is next. */
  become(t: number, v: Verse, n: number, of: number): void {
    this.mood = v.mood;
    this.now = v;
    this.more = n < of - 1;
    this.full = (0.92 + 0.34 * ((n + 1) / of)) * (HEFT[v.size] ?? 1);
    this.phrase = phraseOf(v.thing);
    this.laid = lay(this.phrase.notes);
    this.from(t, 'become');
  }

  /** They have got hold of it, in the inn. `bar` is how far through they are. */
  inn(t: number, verses: readonly Verse[], bar = 0): void {
    this.write(verses);
    this.from(t, 'inn');
    this.k = bar * BAR;
    this.t0 = t - this.k * this.e;
  }

  /** One man, on a barrel, with a pipe in one hand and a drum in the other. It is a place that forgets things: he has most of it. */
  fair(t: number, verses: readonly Verse[]): void {
    this.write(verses);
    this.lost = new Set(this.roots.flatMap((_, i) => (i % 8 === 6 || i % 8 === 3 ? [i] : [])));
    this.from(t, 'fair', 0.225);
  }

  /** A city has a proper band, in a proper hat, and it plays as many of them as there still are. */
  city(t: number, verses: readonly Verse[]): void {
    this.write(verses);
    this.parts = verses.length;
    this.from(t, 'city', 0.235);
  }
  private parts = 0;

  private write(verses: readonly Verse[]): void {
    this.song = [];
    this.roots = [];
    this.moods = [];
    let at = 0;
    const add = (notes: readonly Note[], ground: readonly number[], octave: number, mood: Mood, lead: Lead | null, from = 0): void => {
      for (const n of notes) if (n.at >= from * BAR && n.at < (from + 4) * BAR) this.song.push({ note: { ...n, at: n.at - from * BAR + at }, octave, lead });
      for (let i = 0; i < 4; i++) {
        this.roots.push(ground[from + i] as number);
        this.moods.push(mood);
      }
      at += 4 * BAR;
    };
    const all = verses[0]?.mood ?? 'plain';
    add(REFRAIN_NOTES, REFRAIN_GROUND, 0, all, null);
    for (const v of verses) {
      const f = phraseOf(v.thing);
      add(lay(f.notes), f.ground, Math.min(0, f.octave), v.mood, f.lead);
    }
    add(REFRAIN_NOTES, REFRAIN_GROUND, 0, all, null, 4);
    this.songLong = at + DRINK * BAR;
    this.mood = all;
  }

  /** Which bar of it they will be at by then. */
  whereIs(t: number): number {
    const bars = this.songLong / BAR;
    return ((((t - this.t0) / this.e / BAR) % bars) + bars) % bars;
  }

  /** Two bars of what she is, from the end to the beginning, on strings that haven't been plucked yet. */
  back(t: number, v: Verse, long: number, gain = 1): void {
    this.scene = 'off';
    const f = phraseOf(v.thing);
    const e = long / (2 * BAR);
    for (const n of lay(f.notes)) {
      if (n.at >= 2 * BAR) break;
      const at = t + (2 * BAR - n.at) * e;
      this.swell(midi(n.step, v.mood, Math.min(0, f.octave)), at, 0.62 * gain, Math.min(0.55, Math.max(0.22, n.long * e)), seatOf(v.thing));
      if (n.at % BAR === 0) this.swell(midi(1, v.mood, -2), at, 0.5 * gain, 0.6, 0);
    }
  }
  /** What there was before anybody said anything about it. */
  plain(t: number): void {
    this.scene = 'off';
    for (const n of REFRAIN_NOTES) if (n.at >= 6 * BAR) this.pluck(midi(n.step, 'plain', 0), t + (n.at - 6 * BAR) * 0.26, 0.55, 0);
    this.low(t + BAR * 0.26, 1, 0.34, 0);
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
  private hold(lead: Exclude<Lead, 'gut'>, m: number, at: number, long: number, gain: number, pan: number): void {
    const n = nearest(LONG, m);
    this.keep(at, this.play(lead, n, { at, gain, pan, long, rate: 2 ** ((m - (LONG[n] as number)) / 12) }));
  }
  /** On anything. A string wants more of a push than something with breath in it. */
  private note(lead: Lead, m: number, at: number, long: number, gain: number, pan: number): void {
    if (lead === 'gut') this.pluck(m, at, gain * 1.7, pan);
    else this.hold(lead, m, at, long, gain, pan);
  }
  /** A string, from the wrong end. */
  private swell(m: number, at: number, gain: number, back: number, pan: number): void {
    const n = nearest(GUT, m);
    this.keep(at - back, this.play('gut', n, { at, gain, pan, back, rate: 2 ** ((m - (GUT[n] as number)) / 12) }));
  }
  private beat(name: 'dum' | 'tek' | 'stamp' | 'claps' | 'buzz' | 'tub' | 'spoons', k: number, at: number, gain: number, pan = 0): void {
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
      case 'road': {
        // Six bars to each of them, and only two of the six have anything in them.
        const round = Math.floor(bar / 6);
        const at = bar % 6;
        if (b === 0 && (at === 0 || at === 3)) this.low(t, at === 0 ? 1 : 7, 0.17, 0);
        const from = STRAYS[round % STRAYS.length] as number;
        if (at < 2) for (const n of REFRAIN_NOTES) if (n.at === (from + at) * BAR + b) this.pluck(midi(n.step, this.mood, 0), t, 0.3, 0.1);
        return;
      }
      case 'gate': {
        // One drum, some way off, getting nearer. And one note, which is as much as any of them can remember.
        const u = Math.min(1, k / (2 * BAR));
        if (b === 0 || b === 3) this.beat('tub', k, t, (b === 0 ? 0.34 : 0.2) + 0.2 * u);
        if (b === 0) {
          this.hold('choir', midi(1, this.mood, -1), t, BAR * this.e, 0.12 + 0.12 * u, -0.4);
          this.hold('choir', midi(5, this.mood, -1), t + 0.03, BAR * this.e, 0.1 + 0.12 * u, 0.4);
          this.low(t, 1, 0.3, 0);
        }
        if (k >= 6 * BAR) this.scene = 'off';
        return;
      }
      case 'become': {
        const p = this.phrase;
        const v = this.now;
        if (!p || !v) return;
        const g = this.full;
        const pan = seatOf(v.thing);
        if (k < 2 * BAR) {
          const root = p.ground[bar] as number;
          this.beat('dum', k, t, (p.dum[b] as number) * 0.85 * g);
          this.beat('tub', k, t, (b === 0 ? 1 : b === 3 ? 0.6 : 0) * g);
          this.beat('tek', k, t, (p.tek[b] as number) * 0.55 * g, 0.25);
          if (b === 0 || b === 3) this.beat('stamp', k, t, 0.8 * g);
          if (b === 3) this.beat('claps', k, t + 0.005, 0.42 * g, 0.15);
          if (b === 0) {
            this.low(t, root, 0.8 * g, 0);
            this.hold('choir', midi(root, this.mood, root > 4 ? -1 : 0), t, BAR * this.e, 0.26 * g, -0.4);
            this.hold('choir', midi(root + 4, this.mood, root > 4 ? -1 : 0), t + 0.02, BAR * this.e, 0.22 * g, 0.4);
          }
          for (const n of this.laid) {
            if (n.at !== k) continue;
            const long = Math.min(n.long, 2 * BAR - n.at) * this.e;
            this.note(p.lead, midi(n.step, this.mood, p.octave), t, long * 0.97, 0.5 * g, pan);
            // Down here it is always this, whoever else has turned up.
            this.hold('squeeze', midi(n.step, this.mood, Math.min(0, p.octave)), t + 0.012, long * 0.95, 0.3 * g, pan - 0.25);
            if (v.size >= 3) this.pluck(midi(n.step, this.mood, Math.min(0, p.octave) - 1), t, 0.6 * g, pan);
          }
          return;
        }
        // Somebody is saying who she is. The rest of it is underneath.
        if (this.more) return;
        const at = k - 2 * BAR;
        if (at === 0) this.low(t, 5, 0.42, 0);
        if (at === BAR) this.low(t, 1, 0.42, 0);
        for (const n of REFRAIN_NOTES)
          if (n.at === 6 * BAR + at) {
            this.pluck(midi(n.step, this.mood, 0), t, 0.5, 0.05);
            this.hold('squeeze', midi(n.step, this.mood, 0), t, n.long * this.e, 0.12, -0.2);
          }
        if (at >= 2 * BAR) this.scene = 'off';
        return;
      }
      case 'fair': {
        const g = this.near;
        if (g < 0.03 || this.songLong === 0) return;
        const r = k % this.songLong;
        const at = Math.floor(r / BAR);
        const mood = this.moods[at] ?? this.mood;
        this.beat('tub', k, t, ([0.62, 0, 0, 0.36, 0, 0.2][b] as number) * g, -0.08);
        this.beat('tek', k, t, ([0.2, 0, 0.32, 0.2, 0, 0.4][b] as number) * g, 0.12);
        // Whoever is winning, there is somebody who thinks it is them.
        if (this.heat > 0.45 && (b === 0 || b === 3)) this.beat('claps', k, t + 0.006, 0.34 * g * this.heat, 0.25);
        if (b === 0) this.hold('reed', midi(1, mood, -2), t, BAR * this.e * 0.98, 0.1 * g, -0.2);
        if (this.roots[at] === undefined) return;
        if (this.lost.has(at)) {
          // He knows how long it is. He stamps it.
          if (b === 0 || b === 3) this.beat('stamp', k, t, 0.42 * g);
          return;
        }
        for (const s of this.song) if (s.note.at === r) this.hold('pipe', midi(s.note.step, mood, Math.min(0, s.octave) + 1), t, s.note.long * this.e * 0.9, 0.3 * g, 0.05);
        return;
      }
      case 'city': {
        const g = this.near;
        if (g < 0.03 || this.songLong === 0) return;
        const n = this.parts;
        // They don't stop for a drink. They stop for the mayor.
        const r = k % this.songLong;
        const at = Math.floor(r / BAR);
        const mood = this.moods[at] ?? this.mood;
        const root = this.roots[at];
        if (n > 1) this.beat('tub', k, t, ([0.9, 0, 0, 0.55, 0, 0.32][b] as number) * g);
        if (n > 2) this.beat('stamp', k, t, ([0.6, 0, 0, 0.5, 0, 0][b] as number) * g);
        if (n > 1) this.beat('buzz', k, t, ([0.3, 0, 0.22, 0.3, 0.18, 0.24][b] as number) * g * Math.min(1, n / 4), -0.25);
        if (root === undefined) return;
        const o = root > 4 ? -1 : 0;
        if (b === 0) {
          this.low(t, root, 0.7 * g, 0);
          this.hold('reed', midi(root, mood, o - 1), t, BAR * this.e * 0.98, 0.16 * g, -0.3);
          if (n > 2) for (const [s, pan] of [[root, -0.5], [root + 2, 0], [root + 4, 0.5]] as const) this.hold('choir', midi(s, mood, o), t + 0.012, BAR * this.e, 0.13 * g, pan);
        }
        for (const s of this.song)
          if (s.note.at === r) {
            const long = s.note.long * this.e * 0.96;
            const m = midi(s.note.step, mood, Math.min(0, s.octave));
            this.hold('reed', m, t, long, 0.3 * g, 0.15);
            if (n > 1) this.hold('choir', m, t + 0.015, long, 0.24 * g, -0.1);
            if (n > 3) this.hold('squeeze', m - 12, t + 0.01, long, 0.2 * g, 0.3);
            if (n < 2) this.pluck(m, t, 0.4 * g, 0);
          }
        return;
      }
      case 'inn': {
        const r = k % this.songLong;
        const at = Math.floor(r / BAR);
        const root = this.roots[at];
        // They are having a drink.
        if (root === undefined) return;
        const mood = this.moods[at] ?? this.mood;
        const h = this.heat;
        this.beat('tub', k, t, ([1, 0, 0, 0.55, 0, 0][b] as number) * (0.6 + 0.3 * h));
        this.beat('stamp', k, t, ([0.4, 0, 0, 0.5, 0, 0][b] as number) * (0.7 + 0.5 * h));
        this.beat('spoons', k, t, ([0, 0, 0.5, 0, 0.3, 0.6][b] as number) * (0.4 + 0.4 * h), 0.2);
        if (h > 0.4 && b === 3) this.beat('claps', k, t + 0.005, 0.6 * h, -0.2);
        const pitch = (s: number, o: number): number => midi(s, mood, o);
        if (b === 0) this.pluck(pitch(root, root > 4 ? -3 : -2), t, 0.75, 0);
        else if (b === 3) this.pluck(pitch(root + 4, root > 4 ? -3 : -2), t, 0.5, 0);
        // Off the beat, on the left hand.
        if (b === 2 || b === 5) for (const s of [root, root + 2, root + 4]) this.hold('squeeze', pitch(s, root > 4 ? -1 : 0), t, this.e * 0.7, 0.07, -0.1);
        for (const s of this.song)
          if (s.note.at === r) {
            const long = s.note.long * this.e * 0.96;
            this.hold('squeeze', pitch(s.note.step, s.octave), t, long, 0.36, 0.1);
            if (h > 0.4 && s.lead !== 'squeeze') this.note(s.lead ?? 'fiddle', pitch(s.note.step, s.octave), t, long, 0.24 * h, -0.2);
          }
        return;
      }
      default:
    }
  }
}
