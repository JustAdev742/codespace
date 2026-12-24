import { describe, expect, test } from 'vitest';
import { Band, PLAYS, type Play } from '../src/audio/band.ts';
import { chorus, homeLine, stepsOf, tuneOf } from '../src/audio/chorus.ts';
import { RATE, loudest } from '../src/audio/dsp.ts';
import { LEAD, SPAN, scan } from '../src/audio/song.ts';
import { NAMES, RECIPES, bake, type Name } from '../src/audio/sounds.ts';
import { BAR, EIGHTH, PHRASES, REFRAIN, REFRAIN_GROUND, lengthOf, midi, sounding, type Verse } from '../src/audio/tune.ts';
import { SOULS, said, sing, speak, voiceOf, wordsOf } from '../src/audio/voice.ts';
import { everyLine } from '../src/sim/lines.ts';
import { BELIEF_JUMP, CRIES } from '../src/sim/cries.ts';
import { openAt } from '../src/sim/later.ts';
import { HABITS } from '../src/sim/tale.ts';
import { BAR as TOWN_BAR, TURNING, songOf } from '../src/sim/town.ts';
import { HUM, RHYMES, afterIt, beforeIt } from '../src/sim/words/home.ts';
import { NAMES as HOMES } from '../src/sim/words/names.ts';
import { SONG, SONG_FIRST, SONG_LAST } from '../src/sim/words/town.ts';

describe('the ballad', () => {
  test('one eighth is exactly as long as belief takes to get to the next person', () => {
    expect(EIGHTH).toBe(BELIEF_JUMP);
  });
  test('every deed is four whole bars, and every bar line falls between two notes', () => {
    for (const [name, p] of Object.entries(PHRASES)) {
      expect(lengthOf(p.notes), name).toBe(4 * BAR);
      let at = 0;
      const starts = new Set([0]);
      for (const [, long] of p.notes) starts.add((at += long));
      for (let b = 1; b <= 4; b++) expect(starts.has(b * BAR), `${name}, bar ${b}`).toBe(true);
      expect(p.dum).toHaveLength(BAR);
      expect(p.tek).toHaveLength(BAR);
    }
    expect(lengthOf(REFRAIN)).toBe(REFRAIN_GROUND.length * BAR);
  });
  test('no two deeds begin the same way', () => {
    const heads = Object.values(PHRASES).map((p) => Array.from({ length: BAR }, (_, k) => sounding(p.notes, k)).join());
    expect(new Set(heads).size).toBe(heads.length);
  });
  test('the same tune turns sour by itself', () => {
    expect(midi(1, 'sour')).toBe(midi(1));
    expect(midi(3, 'sour')).toBe(midi(3) - 1);
    expect(midi(8)).toBe(midi(1) + 12);
    expect(midi(-6)).toBe(midi(1) - 12);
  });
});

describe('the voices', () => {
  test('there is something to say for every line in the field', () => {
    for (const l of [...everyLine(), ...Object.values(CRIES).map((c) => c.shout)]) {
      const w = wordsOf(l);
      expect(w.length, l).toBeGreaterThan(0);
      for (const x of w) expect(x.phones, l).toMatch(/^[a-zA-Z@]+$/);
    }
  });
  test('a word is always the same word, and names are left alone', () => {
    expect(wordsOf('It was a goat.').at(-1)?.phones).toBe(wordsOf('Goat?').at(0)?.phones);
    expect(wordsOf('For Slubwater!').at(1)?.phones).toBe(said('Slubwater'));
    expect(wordsOf('A goat.').at(1)?.phones).not.toBe(said('goat'));
  });
  test('they say it in about as long as the tape hangs there', () => {
    for (const l of ['She’s on fire!', 'Stand still. That’s the fire behind you, and there’s twelve of us.', 'It’s only a man in a coat!']) {
      const s = speak(voiceOf(0), l, 'shout').length / RATE;
      expect(s, l).toBeGreaterThan(0.5);
      expect(s, l).toBeLessThan(1.25 + l.length * 0.06);
    }
  });
});

describe('the noises', () => {
  test('all of them can be heard, and none of them is broken', () => {
    for (const n of NAMES) {
      const x = bake(n, RECIPES[n].of - 1);
      expect(x.every(Number.isFinite), n).toBe(true);
      const top = loudest(x);
      expect(top, n).toBeGreaterThan(0.09);
      expect(top, n).toBeLessThanOrEqual(1);
    }
  });
  test('nothing rings true', () => {
    // A bell would still be singing a second later. This has stopped.
    for (let n = 0; n < RECIPES.clank.of; n++) {
      const x = bake('clank', n);
      const from = Math.round(1.05 * RATE);
      expect(loudest(x.subarray(from))).toBeLessThan(0.02 * loudest(x));
    }
    // Nor does anything else that gets hit: a gate, a dresser, a bucket, a spoon.
    for (const name of ['heavy', 'chain', 'slam', 'oak', 'wedge', 'knuckles', 'crocks', 'spoon', 'spoons', 'tub', 'clop', 'cobble'] as Name[]) {
      const x = bake(name, 0);
      const w = Math.round(0.02 * RATE);
      const loud = Array.from({ length: Math.floor(x.length / w) }, (_, i) => loudest(x.subarray(i * w, (i + 1) * w)));
      // The last time anything touched it; and then it has about as long as it takes to say so.
      const hit = loud.reduce((at, v, i) => (i < 2 || v > 1.6 * (loud[i - 2] as number) ? i : at), 0);
      const rest = loud.slice(hit + 30);
      expect(Math.max(0, ...rest), name).toBeLessThan(0.12 * (loud[hit] as number));
    }
  });
});

/** A band with nobody in it, and what it would have played. */
const listen = (f: (b: Band) => void, seconds = 0): { name: Name; at: number; note: string }[] => {
  const heard: { name: Name; at: number; note: string }[] = [];
  const play: Play = (name, n, o) => {
    heard.push({ name, at: o.at, note: `${name}${n}@${o.at.toFixed(2)}x${(o.rate ?? 1).toFixed(3)}` });
    return () => undefined;
  };
  const b = new Band(play);
  f(b);
  for (let t = 0; t < seconds; t += 1 / 60) b.tick(t, 0);
  return heard;
};

describe('the ballad, on the road and in the town', () => {
  const goat: Verse = { thing: 'goat', mood: 'plain', size: 2 };
  const river: Verse = { thing: 'river', mood: 'plain', size: 1 };
  test('six sorts of people, and you could tell which from the next field', () => {
    expect(new Set(Object.values(PLAYS)).size).toBe(HABITS.length);
    const heard = HABITS.map((h) => listen((b) => b.retell(0, h, h, river, goat, 1, 0)).map((x) => x.note).join(' '));
    expect(new Set(heard).size).toBe(HABITS.length);
  });
  test('and what they have done to it is there, whoever it was that did it', () => {
    const by = (did: (typeof HABITS)[number]): string => listen((b) => b.retell(0, 'grow', did, river, goat, 1, 0)).map((x) => x.note).join(' ');
    // Somebody with nothing left to forget does what anybody would, on their own fiddle.
    expect(new Set(HABITS.filter((h) => h !== 'swap').map(by)).size).toBe(HABITS.length - 1);
  });
  test('she changes on the first beat of a bar, however she came in and however many of them there are', () => {
    expect(BAR * EIGHTH).toBe(TOWN_BAR);
    for (const first of [TURNING.first, TURNING.sudden])
      for (let n = 0; n < 5; n++) {
        // The bar lines start a beat after the gate, which is when the drum does.
        const bars = (first + n * TURNING.each + TURNING.lag - TURNING.lag) / TOWN_BAR;
        expect(bars).toBeCloseTo(Math.round(bars), 9);
      }
    // And the drum that has been getting nearer lands on it too.
    const drum = listen((b) => b.gate(TURNING.lag, 'plain'), 4.2).filter((x) => x.name === 'tub');
    expect(drum.some((x) => Math.abs(x.at - (TURNING.first + TURNING.lag)) < 1e-6)).toBe(true);
  });
  test('it comes back the wrong way round when the thread is pulled, and lands where it began', () => {
    const on = listen((b) => b.back(0, goat, 3)).filter((x) => x.name === 'gut');
    // The first thing in the tune is the last thing to be heard.
    expect(Math.max(...on.map((x) => x.at))).toBeCloseTo(3, 6);
  });
});

describe('the song', () => {
  const lines = [...SONG_FIRST, ...Object.values(SONG).flat(), ...SONG_LAST];
  test('every line of it can be sung', () => {
    for (const l of lines) {
      const s = scan(l);
      expect(s.length, l).toBeGreaterThan(5);
      expect(s.length, l).toBeLessThanOrEqual(SPAN + 1);
      s.forEach((x, i) => {
        expect(x.slot, l).toBeGreaterThanOrEqual(-LEAD);
        expect(x.slot, l).toBeLessThan(SPAN - LEAD);
        if (i > 0) expect(x.slot, l).toBeGreaterThan((s[i - 1] as { slot: number }).slot);
      });
      // Nobody can join in with a line that doesn't come down on the beat, and it has to come down at the end.
      expect(s.filter((x) => x.slot % 3 === 0 && x.slot >= 0).length, l).toBeGreaterThanOrEqual(3);
      // Some words have a bit left over once you have leaned on them, like fire.
      expect([6, 9], l).toContain(s.filter((x) => x.weight > 0).at(-1)?.slot);
    }
  });
  test('they are nearly in tune', () => {
    const text = SONG.goat[0];
    const t = tuneOf({ thing: 'goat', half: 0, last: false });
    const note = (slot: number): number => {
      const m = midi(sounding(t.notes, (t.from + Math.floor(slot) + 24) % 24), 'plain', t.octave);
      return m > 62 ? m - 12 : m;
    };
    const x = sing([{ voice: SOULS[5]!, up: 0, off: 0, late: 0, gain: 1 }], scan(text), note, { eighth: EIGHTH, lead: LEAD, span: SPAN, seed: 3 });
    // The word at the end of the line, which is the one everybody waits for.
    const last = scan(text).at(-1)!;
    const at = Math.round(((last.slot + LEAD) * EIGHTH + 0.1) * RATE);
    const alike = (lag: number): number => {
      let [a, b, c] = [0, 0, 0];
      for (let i = 0; i < 2400; i++) {
        const [p, q] = [x[at + i] as number, x[at + i + lag] as number];
        a += p * q;
        b += p * p;
        c += q * q;
      }
      return a / Math.sqrt(b * c + 1e-9);
    };
    const want = RATE / (440 * 2 ** ((note(last.slot) - 69) / 12));
    expect(alike(Math.round(want))).toBeGreaterThan(0.8);
    expect(alike(Math.round(want * 1.06))).toBeLessThan(alike(Math.round(want)));
  });
  test('it is about her, in the order they are most sure of, and it turns minor when they are', () => {
    const w = openAt(new URLSearchParams('at=town&said=bull:3:sour,river:2'))!;
    const s = songOf(w);
    expect(s.map((v) => v.thing)).toEqual([null, 'bull', 'river', null]);
    expect(s.map((v) => v.mood)).toEqual(['sour', 'sour', 'plain', 'sour']);
    const x = chorus({ text: s[1]!.lines[0], thing: 'bull', half: 0, last: false, mood: 'sour' });
    expect(x.every(Number.isFinite)).toBe(true);
    expect(loudest(x)).toBeGreaterThan(0.2);
    expect(loudest(x)).toBeLessThanOrEqual(1);
  });
  test('and until they have heard of her there isn’t one', () => {
    const w = openAt(new URLSearchParams('at=road&cries=fire:7'))!;
    expect(songOf(w)).toEqual([]);
  });
});

describe('up on the hill', () => {
  test('there is something to say for every line of it', () => {
    for (const l of [...beforeIt(), ...afterIt()].map((x) => x.replaceAll('{home}', 'Harrowmere')))
      for (const w of wordsOf(l)) expect(w.phones, l).toMatch(/^[a-zA-Z@]+$/);
  });
  test('the rhyme goes to the tune, whichever of the forty it is about', () => {
    for (const home of HOMES)
      for (const pair of RHYMES)
        for (const l of pair.map((x) => x.replaceAll('{home}', home))) {
          expect(homeLine(home, l, false), l).not.toBeNull();
          const s = scan(l);
          expect(s.length, l).toBeGreaterThan(5);
          s.forEach((x, i) => {
            expect(x.slot, l).toBeGreaterThanOrEqual(-LEAD);
            expect(x.slot, l).toBeLessThan(SPAN - LEAD);
            if (i > 0) expect(x.slot, l).toBeGreaterThan((s[i - 1] as { slot: number }).slot);
          });
        }
  });
  test('Marl has a note for every hm, and is under all of them', () => {
    for (const text of HUM) {
      const l = homeLine('Harrowmere', text, false)!;
      const steps = stepsOf(l);
      expect(steps.length, text).toBe(text.trim().split(/\s+/).length);
      const x = chorus(l);
      const t = tuneOf(l);
      const flat: number[] = [];
      for (const [i, n] of steps.entries()) {
        const next = steps[i + 1]?.slot ?? SPAN;
        // Only somewhere she stays long enough to be measured.
        if (next - n.slot < 2) continue;
        const want = midi(sounding(t.notes, t.from + n.slot), 'plain') - 12;
        const at = Math.round(((n.slot + LEAD) * EIGHTH + 0.16) * RATE);
        const lag = RATE / (440 * 2 ** ((want - 69) / 12));
        const alike = (by: number): number => {
          let [a, b, c] = [0, 0, 0];
          for (let k = 0; k < 4200; k++) {
            const [p, q] = [x[at + k] as number, x[at + k + by] as number];
            a += p * q;
            b += p * p;
            c += q * q;
          }
          return a / Math.sqrt(b * c + 1e-9);
        };
        let best = Math.round(lag);
        for (let by = Math.floor(lag * 0.93); by <= Math.ceil(lag * 1.07); by++) if (alike(by) > alike(best)) best = by;
        flat.push(1200 * Math.log2(lag / best));
      }
      expect(flat.length, text).toBeGreaterThan(0);
      const mean = flat.reduce((a, b) => a + b, 0) / flat.length;
      expect(mean, `${text}: ${flat.map((v) => v.toFixed(0)).join()}`).toBeLessThan(-18);
      expect(mean, `${text}: ${flat.map((v) => v.toFixed(0)).join()}`).toBeGreaterThan(-55);
    }
  });
});
