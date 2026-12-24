import { describe, expect, it } from 'vitest';
import { Governor } from '../src/game/governor.ts';

/** Plays `seconds` on a pretend graphics card whose frame time depends on resolution and quality. */
function play(g: Governor, cost: (scale: number, quality: string) => number, seconds: number, inMenu = false): { changes: number; last: number } {
  let changes = 0, frame = 0;
  for (let t = 0; t < seconds; t += frame) {
    frame = Math.max(1 / 60, cost(g.scale, g.quality));
    if (g.frame(frame, inMenu)) changes++;
  }
  return { changes, last: frame };
}

describe('frame-rate governor', () => {
  it('leaves a fast machine alone', () => {
    const g = new Governor('medium', true, true);
    expect(play(g, () => 0.006, 30).changes).toBe(0);
    expect([g.scale, g.quality]).toEqual([1, 'medium']);
  });

  it('gets a slow machine to 60 frames a second within 5 seconds', () => {
    const g = new Governor('medium', true, true);
    const r = play(g, (s, q) => (q === 'low' ? 0.006 : 0.021) * s * s + 0.003, 5);
    expect(r.last).toBeLessThan(1 / 55);
  });

  it('settles instead of pumping up and down', () => {
    const g = new Governor('medium', true, true);
    const cost = (s: number): number => 0.019 * s * s + 0.002;
    play(g, cost, 20);
    expect(play(g, cost, 60).changes).toBeLessThan(8);
  });

  it('raises quality only in menus, and never back to one that was too slow', () => {
    const g = new Governor('medium', true, true);
    play(g, () => 0.006, 20);
    expect(g.quality).toBe('medium');
    play(g, () => 0.006, 10, true);
    expect(g.quality).toBe('high');
    const slow = new Governor('medium', true, true);
    play(slow, (s, q) => (q === 'medium' ? 0.06 : 0.004) * s * s, 6);
    expect(slow.quality).toBe('low');
    play(slow, () => 0.004, 60, true);
    expect(slow.quality).toBe('low');
  });

  it('keeps a sharp picture where a plainer one would be no quicker', () => {
    // A 50 Hz screen, a laptop held to 30 to save power, and a slow processor.
    for (const pace of [1 / 50, 1 / 30, 0.024]) {
      const g = new Governor('medium', true, true);
      play(g, () => pace, 15);
      expect([g.scale, g.quality]).toEqual([1, 'medium']);
      expect(play(g, () => pace, 60).changes).toBe(0);
      // Let go again, it goes on to look after 60 frames a second as before.
      play(g, () => 0.006, 5);
      expect(play(g, (s, q) => (q === 'low' ? 0.006 : 0.021) * s * s + 0.003, 30).last).toBeLessThan(1 / 55);
    }
  });

  it('gives way in earnest on a screen that shows whole frames only', () => {
    // Work that misses one refresh waits for the next, so the first steps down show no gain at all.
    const g = new Governor('medium', true, true);
    const shown = (s: number): number => Math.ceil((0.024 * s * s + 0.002) * 60 - 1e-9) / 60;
    expect(play(g, shown, 12).last).toBeCloseTo(1 / 60, 5);
    expect(g.scale).toBeLessThan(0.8);
  });

  it('respects a fixed quality and resolution, and ignores a single long stall', () => {
    const g = new Governor('high', false, false);
    expect(play(g, () => 0.05, 20).changes).toBe(0);
    const h = new Governor('medium', true, true);
    play(h, () => 0.006, 5);
    expect(h.frame(2.5, false)).toBeNull();
    expect(h.scale).toBe(1);
  });
});
