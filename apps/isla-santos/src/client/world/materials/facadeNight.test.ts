import { describe, expect, it } from 'vitest';
import { nightAmount } from '../../render/sky/skyModel';
import { elevation, sunDirection } from '../../render/sky/ephemeris';
import { PHASE_END, ROOM_DAYLIGHT, SIGN_GLOW, bedShare, facadeNight, litShare, type FacadeNight } from './facadeNight';

const out: FacadeNight = { phase: 0, rooms: 0, signs: 0, share: 0 };
/** The city's lights at a clock hour, with the night value the atmosphere would report. */
function at(hours: number): FacadeNight {
  const night = nightAmount((elevation(sunDirection(hours)) * 180) / Math.PI);
  return { ...facadeNight(hours, night, 1 - night, out) };
}

describe('city lights by the clock', () => {
  it('has no window lit by day, and daylight in the rooms', () => {
    for (const h of [8, 10, 12, 15, 17.5]) {
      const n = at(h);
      // Before noon the night's phase has run out; after noon the next one has not begun.
      if (h < 12) expect(n.phase).toBeGreaterThanOrEqual(PHASE_END - 1e-9);
      else expect(n.phase).toBe(0);
      expect(n.share).toBe(0);
      expect(n.signs).toBe(0);
      expect(n.rooms).toBeCloseTo(ROOM_DAYLIGHT, 6);
    }
  });

  it('switches windows on gradually through dusk, signs first', () => {
    let prev = 0, steps = 0;
    for (let h = 18.8; h <= 20.4; h += 0.02) {
      const n = at(h);
      expect(n.share).toBeGreaterThanOrEqual(prev - 1e-12);
      if (n.share > prev + 1e-9) steps++;
      prev = n.share;
    }
    expect(prev).toBeCloseTo(1, 9);
    // Many small steps, not one switch.
    expect(steps).toBeGreaterThan(20);
    // Half-way through dusk the signs are on while most windows still are not.
    const mid = at(19.45);
    expect(mid.signs).toBeGreaterThan(SIGN_GLOW * 0.5);
    expect(mid.share).toBeLessThan(0.6);
  });

  it('keeps the evening lit, thins out after midnight and goes dark at dawn', () => {
    expect(at(21).share).toBeCloseTo(1, 9);
    expect(at(22.9).share).toBeCloseTo(1, 9);
    expect(at(22).signs).toBeCloseTo(SIGN_GLOW, 6);
    let prev = 1;
    for (let h = 23; h < 30.5; h += 0.05) {
      const n = at(h % 24);
      expect(n.share).toBeLessThanOrEqual(prev + 1e-12);
      prev = n.share;
    }
    expect(at(0.5).share).toBeLessThan(0.75);
    expect(at(2).share).toBeLessThan(0.5);
    // A fifth stays on through the small hours.
    expect(at(4.5).share).toBeGreaterThan(0.15);
    expect(at(4.5).share).toBeLessThan(0.3);
    expect(at(7).share).toBe(0);
    expect(at(7).phase).toBeGreaterThanOrEqual(PHASE_END - 1e-9);
  });

  it('exposes the same shares the shader computes per window', () => {
    expect(litShare(0)).toBe(0);
    expect(litShare(1)).toBeCloseTo(1, 9);
    expect(litShare(PHASE_END)).toBe(0);
    expect(bedShare(22)).toBe(0);
    expect(bedShare(5)).toBeCloseTo(0.8, 6);
    expect(bedShare(1)).toBeGreaterThan(bedShare(0));
  });
});
