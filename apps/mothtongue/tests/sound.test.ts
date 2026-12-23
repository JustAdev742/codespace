import { describe, expect, test } from 'vitest';
import { RATE, loudest } from '../src/audio/dsp.ts';
import { NAMES, RECIPES, bake } from '../src/audio/sounds.ts';
import { BAR, EIGHTH, PHRASES, REFRAIN, REFRAIN_GROUND, lengthOf, midi, sounding } from '../src/audio/tune.ts';
import { said, speak, voiceOf, wordsOf } from '../src/audio/voice.ts';
import { everyLine } from '../src/sim/lines.ts';
import { BELIEF_JUMP, CRIES } from '../src/sim/cries.ts';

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
  });
});
