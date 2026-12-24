import { describe, expect, it } from 'vitest';
import { RATE } from '../src/audio/dsp.ts';
import { score } from '../src/audio/music.ts';
import { SOUNDS, render } from '../src/audio/sounds.ts';
import type { SoundId } from '../src/audio/sounds.ts';
import { Voices } from '../src/audio/voices.ts';

const ids = Object.keys(SOUNDS) as SoundId[];
const rms = (d: Float32Array): number => Math.sqrt(d.reduce((a, x) => a + x * x, 0) / d.length);

/** Energy share per octave-ish band, from a few Goertzel probes. */
function spectrum(d: Float32Array): number[] {
  const n = Math.min(d.length, 8192);
  const bands = [70, 140, 280, 560, 1100, 2200, 4400, 8800].map((f) => {
    let sum = 0;
    for (const k of [0.8, 0.9, 1, 1.12, 1.25]) {
      const w = (2 * Math.PI * f * k) / RATE, c = 2 * Math.cos(w);
      let s1 = 0, s2 = 0;
      for (let i = 0; i < n; i++) { const s = d[i]! + c * s1 - s2; s2 = s1; s1 = s; }
      sum += s1 * s1 + s2 * s2 - c * s1 * s2;
    }
    return Math.sqrt(Math.max(0, sum));
  });
  const total = Math.hypot(...bands);
  return bands.map((b) => b / total);
}
const alike = (a: number[], b: number[]): number => a.reduce((s, x, i) => s + x * b[i]!, 0);

describe('sound library', () => {
  it('draws every sound cleanly: audible, finite, never clipped, no click at the end', () => {
    for (const id of ids) {
      for (let v = 0; v < SOUNDS[id].variants; v++) {
        const d = render(id, v);
        let peak = 0;
        for (const x of d) { if (!Number.isFinite(x)) throw new Error(`${id} has a bad sample`); peak = Math.max(peak, Math.abs(x)); }
        expect(peak, id).toBeLessThanOrEqual(0.95);
        expect(rms(d), id).toBeGreaterThan(0.004);
        if (!('loop' in SOUNDS[id])) expect(Math.abs(d[d.length - 1]!), id).toBeLessThan(0.01);
      }
    }
  });

  it('gives every weapon its own voice', () => {
    const shots: SoundId[] = ['shotBand', 'shotStapler', 'shotPunch', 'shotCompass', 'shotWax'];
    const all = shots.map((id) => spectrum(render(id, 0)));
    for (let i = 0; i < all.length; i++) for (let j = i + 1; j < all.length; j++) {
      const length = Math.abs(SOUNDS[shots[i]!].seconds - SOUNDS[shots[j]!].seconds);
      // Either the colour or the length has to set two weapons apart.
      expect(alike(all[i]!, all[j]!) - length * 0.4, `${shots[i]} and ${shots[j]}`).toBeLessThan(0.93);
    }
  });

  it('tells surfaces apart by footstep', () => {
    const steps: SoundId[] = ['stepPaper', 'stepCard', 'stepGrass', 'stepFoil', 'stepInk'];
    const all = steps.map((id) => spectrum(render(id, 0)));
    for (let i = 0; i < all.length; i++) for (let j = i + 1; j < all.length; j++) expect(alike(all[i]!, all[j]!), `${steps[i]} and ${steps[j]}`).toBeLessThan(0.97);
  });

  it('gives fire, water, the fan and the blotter voices of their own', () => {
    const own: SoundId[] = ['match', 'hiss', 'soak', 'stamp', 'gust'];
    const all = own.map((id) => spectrum(render(id, 0)));
    for (let i = 0; i < all.length; i++) for (let j = i + 1; j < all.length; j++) {
      const length = Math.abs(SOUNDS[own[i]!].seconds - SOUNDS[own[j]!].seconds);
      expect(alike(all[i]!, all[j]!) - length * 0.4, `${own[i]} and ${own[j]}`).toBeLessThan(0.93);
    }
  });

  it('repeats loops without a seam', () => {
    for (const id of ['wind', 'sea', 'rush', 'pad', 'fire'] as const) {
      const d = render(id, 0);
      let biggest = 0;
      for (let i = 1; i < d.length; i++) biggest = Math.max(biggest, Math.abs(d[i]! - d[i - 1]!));
      expect(Math.abs(d[0]! - d[d.length - 1]!), id).toBeLessThanOrEqual(biggest * 1.05);
    }
  });
});

describe('music', () => {
  it('adds layers as intensity rises and never goes silent', () => {
    const count = (k: number): number => Array.from({ length: 128 }, (_, i) => score(i, k).length).reduce((a, b) => a + b, 0);
    expect(count(0)).toBeGreaterThan(30);
    expect(count(0.4)).toBeGreaterThan(count(0));
    expect(count(0.6)).toBeGreaterThan(count(0.4));
    expect(count(1)).toBeGreaterThan(count(0.6));
  });
  it('plays the same score every time', () => {
    expect(score(37, 0.5)).toEqual(score(37, 0.5));
  });
});

describe('how many sounds play at once', () => {
  it('still plays a step behind you while a hundred fight across the island', () => {
    const v = new Voices();
    let shots = 0;
    for (let i = 0; i < 300; i++) if (v.take(90 + i % 200, 9, 0.8, true)) shots++;
    expect(shots).toBeGreaterThan(4);
    expect(shots).toBeLessThan(20);
    expect(v.take(5, 3, 0.4, false)).toBe('near');
  });
  it('leaves out what nobody could hear', () => {
    const v = new Voices();
    expect(v.take(900, 9, 0.8, true)).toBeNull();
    expect(v.take(80, 3, 0.3, false)).toBeNull();
    expect(v.count).toBe(0);
  });
  it('keeps room for shots close by when small noises have used the rest, and never goes without end', () => {
    const v = new Voices();
    for (let i = 0; i < 200; i++) v.take(8, 4, 0.5, false);
    const small = v.count;
    expect(v.take(8, 9, 0.8, false)).toBeNull();
    expect(v.take(8, 9, 0.8, true)).toBe('near');
    for (let i = 0; i < 200; i++) v.take(8, 9, 0.8, true);
    expect(v.count).toBeGreaterThan(small);
    expect(v.count).toBeLessThan(90);
    const full = v.count;
    v.free('near');
    expect(v.count).toBe(full - 1);
  });
});
