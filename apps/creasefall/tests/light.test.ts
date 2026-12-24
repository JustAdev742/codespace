import { describe, expect, it } from 'vitest';
import { BALANCE } from '../src/config/balance.ts';
import { Daylight, hourOf } from '../src/render/light.ts';
import type { PaperWorld } from '../src/render/paper.ts';

const u = () => ({ value: { set() {}, copy() {} } });
const world = () => ({ sunDir: u(), bands: Array.from({ length: 7 }, u), lip: u(), cloud: u(), glow: u(), horizon: u(), haze: u(), far: u(), lamps: { value: 1 } }) as unknown as PaperWorld;

describe('evening', () => {
  it('comes only while the ink rises, and is there by the last phase', () => {
    const n = BALANCE.flood.phases.length;
    expect(hourOf(0, 0, n)).toBe(0);
    expect(hourOf(n, 0, n)).toBe(1);
    let was = -1;
    for (let p = 0; p < n; p++) for (const r of [0, 0.25, 0.5, 0.75, 1]) { const h = hourOf(p, r, n); expect(h).toBeGreaterThanOrEqual(was); was = h; }
    expect(hourOf(2, 1, n)).toBeCloseTo(hourOf(3, 0, n));
  });

  it('brings the sun down without ever leaving the land dark', () => {
    const light = new Daylight(), w = world();
    let was = 2;
    for (let i = 0; i <= 40; i++) {
      light.set(i / 40, w);
      expect(light.dir.length()).toBeCloseTo(1);
      expect(light.dir.y).toBeLessThan(was);
      was = light.dir.y;
      // Shadows never grow so long that the whole island lies in one.
      expect(light.dir.y).toBeGreaterThan(Math.sin((10 * Math.PI) / 180));
      const sky = (light.above.r * 0.21 + light.above.g * 0.72 + light.above.b * 0.07) * light.fill;
      expect(sky).toBeGreaterThan(0.55);
      expect(light.strength).toBeGreaterThan(3.8);
    }
  });
});
