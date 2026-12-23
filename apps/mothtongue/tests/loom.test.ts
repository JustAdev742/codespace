import { describe, expect, test } from 'vitest';
import { gapOf, looms, sideOf } from '../src/game/loom.ts';
import { houseClear } from '../src/game/thorn.ts';
import { bonfire, PLACE } from '../src/sim/bonfire.ts';
import { blocked } from '../src/sim/glimpse.ts';
import { over } from '../src/sim/solids.ts';
import { forward, yawTo, type Vec3 } from '../src/sim/vec.ts';

/** Everywhere near the cottage she might be, every way the player might be looking, however near they are, and every size it might be. */
function* everywhere(): Generator<{ her: Vec3; view: number; size: number; back: number; w: ReturnType<typeof bonfire>; lamp: { x: number; z: number } }> {
  const w = bonfire(4);
  const lamp = PLACE.lantern;
  const wall = w.solids.find((s) => s.id === 'gable')!;
  for (let x = 6; x <= 16; x += 1)
    for (let z = -2; z <= 12; z += 1) {
      if (w.solids.some((s) => !s.low && over(s, x, z, 0.4)) || Math.hypot(x, z) > w.radius - 0.8) continue;
      const her = { x, y: w.ground(x, z), z };
      for (let v = 0; v < 12; v++)
        for (const size of [4.2, 5.8]) {
          const view = (v / 12) * Math.PI * 2;
          const f = forward(view);
          // The camera can be on the far side of the wall from her, but not in it.
          for (const back of [3, 6, 9, 10.8]) if (!over(wall, x - f.x * back, z - f.z * back, 0.3)) yield { her, view, size, back, w, lamp };
        }
    }
}

describe('where the giant stands', () => {
  test('is never in the middle of the cottage, nor on top of her, nor on top of us', () => {
    let n = 0;
    for (const { her, view, size, back, w, lamp } of everywhere()) {
      const wall = w.solids.find((s) => s.id === 'gable')!;
      for (const side of [0, sideOf(her, lamp, view, 0)] as const) {
        const g = looms(w.solids, her, lamp, view, size, side, back);
        expect(over(wall, g.x, g.z, size * 0.3)).toBe(false);
        expect(Math.hypot(g.x - her.x, g.z - her.z)).toBeGreaterThan(gapOf(size) * 0.55);
        const f = forward(view);
        if (side !== 0) expect(Math.hypot(g.x - her.x + f.x * back, g.z - her.z + f.z * back)).toBeGreaterThan(size * 0.55);
        n++;
      }
    }
    expect(n).toBeGreaterThan(3000);
  });

  test('is somewhere it can be seen, nearly always', () => {
    const HOUSE = ['gable', 'hearth', 'joists'];
    let seen = 0;
    let n = 0;
    for (const { her, view, size, back, w, lamp } of everywhere()) {
      const g = looms(w.solids, her, lamp, view, size, sideOf(her, lamp, view, 0), back);
      const f = forward(view);
      const eye = { x: her.x - f.x * back, z: her.z - f.z * back };
      const off = Math.hypot(g.x - eye.x, g.z - eye.z);
      const [ax, az] = [((g.z - eye.z) / off) * size * 0.25, (-(g.x - eye.x) / off) * size * 0.25];
      // The house isn't there if it is in front of her, or in front of it.
      const gone = houseClear({ ...eye, y: her.y + 2 }, her, { ...g, y: her.y, high: size * 1.76 }) < 0.15;
      const solids = gone ? w.solids.filter((s) => !HOUSE.includes(s.id)) : w.solids;
      // Both its shoulders, and its hood.
      if ([-1, 0, 1].every((s) => !blocked(solids, eye.x, her.y + 2, eye.z, g.x + ax * s, her.y + size * 1.3, g.z + az * s, null))) seen++;
      n++;
    }
    expect(seen / n).toBeGreaterThan(0.97);
  });

  test('makes up its mind, and keeps to it while nobody moves', () => {
    for (const { her, view, size, back, w, lamp } of everywhere()) {
      const side = sideOf(her, lamp, view, 0);
      let a = looms(w.solids, her, lamp, view, size, side, back);
      for (let i = 0; i < 3; i++) a = looms(w.solids, her, lamp, view, size, side, back, a);
      const b = looms(w.solids, her, lamp, view, size, side, back, a);
      expect(Math.hypot(a.x - b.x, a.z - b.z)).toBeLessThan(0.01);
    }
  });

  test('is away from the lamp, out in the open', () => {
    const w = bonfire(4);
    const lamp = { x: -3, z: 4 };
    const her = { x: -3, y: 0, z: 1 };
    const g = looms(w.solids, her, lamp, yawTo(lamp, her), 5, 0);
    expect(yawTo(her, g)).toBeCloseTo(yawTo(lamp, her), 5);
  });
});
