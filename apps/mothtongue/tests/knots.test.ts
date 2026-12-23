import { describe, expect, test } from 'vitest';
import { bonfire, ground } from '../src/sim/bonfire.ts';
import { preview } from '../src/sim/belief.ts';
import { glimpse } from '../src/sim/glimpse.ts';
import { KNOT_APART, KNOT_R, eyeOf, tieKnots } from '../src/sim/knots.ts';
import { Rng } from '../src/sim/rng.ts';
import { clear } from '../src/sim/solids.ts';
import { DEG, flat } from '../src/sim/vec.ts';
import type { World } from '../src/sim/types.ts';

/** The crowd anywhere at all, and her anywhere at all. */
function anyhow(seed: number): World {
  const w = bonfire(seed);
  const r = new Rng(seed * 7919);
  const somewhere = (o: { x: number; y: number; z: number }): void => {
    do {
      const a = r.range(0, 360) * DEG;
      const d = Math.sqrt(r.next()) * 15.5;
      o.x = Math.sin(a) * d;
      o.z = Math.cos(a) * d;
      o.y = ground(o.x, o.z);
    } while (!clear(w, o.x, o.z, o.y, 0.45));
  };
  w.heroes.forEach((h) => somewhere(h.pos));
  w.people.forEach((p) => somewhere(p.pos));
  return w;
}

describe('gold knots', () => {
  test('a thousand random crowds always leave three or four good places to be seen', () => {
    const shown: Record<number, number> = {};
    for (let i = 1; i <= 1000; i++) {
      const w = anyhow(i);
      const h = w.heroes[0]!;
      tieKnots(w, h, 0.16);
      shown[h.knots.length] = (shown[h.knots.length] ?? 0) + 1;
      h.knots.forEach((k, a) => {
        const p = w.people.find((q) => q.id === k.witness)!;
        expect(glimpse(eyeOf(p), k.pos, w).map((s) => s.prop)).toContain(k.prop);
        h.knots.forEach((q, b) => {
          if (a < b) expect(flat(q.pos, k.pos)).toBeGreaterThanOrEqual(KNOT_APART - 1e-9);
        });
      });
    }
    expect(Object.keys(shown).every((n) => Number(n) >= 3 && Number(n) <= 4)).toBe(true);
  });

  test('once she is within two metres a knot stays where it is', () => {
    let pinned = 0;
    for (let i = 1; i <= 120; i++) {
      const w = anyhow(i);
      const h = w.heroes[0]!;
      tieKnots(w, h, 0.16);
      const k = h.knots[i % h.knots.length]!;
      h.pos = { x: k.pos.x + 1.3, y: k.pos.y, z: k.pos.z + 1.3 };
      const at = { ...k.pos };
      for (let n = 0; n < 6; n++) tieKnots(w, h, 0.16);
      const same = h.knots.find((q) => q.id === k.id);
      if (!same) continue;
      pinned++;
      expect(same.pos).toEqual(at);
      expect(same.pinned).toBe(true);
    }
    expect(pinned).toBeGreaterThan(100);
  });

  test('the picture promises the same thing from the rim of a knot as from the middle of it', () => {
    for (let i = 1; i <= 120; i++) {
      const w = anyhow(i);
      const h = w.heroes[0]!;
      tieKnots(w, h, 0.16);
      tieKnots(w, h, 0.16);
      const k = h.knots[i % h.knots.length]!;
      h.pos = { ...k.pos };
      const middle = preview(w, h)?.sight.cry;
      expect(middle).toBeDefined();
      for (const a of [0, 1, 2, 3, 4, 5]) {
        h.pos = { x: k.pos.x + Math.cos(a) * KNOT_R * 0.95, y: k.pos.y, z: k.pos.z + Math.sin(a) * KNOT_R * 0.95 };
        expect(preview(w, h)?.sight.cry).toBe(middle);
      }
    }
  });
});
