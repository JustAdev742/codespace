import { expect, test } from 'vitest';
import { drawnY } from '../src/render/bank.ts';
import { ROAD } from '../src/sim/place.ts';
import { GATE, toTown, treadY, within } from '../src/sim/valley.ts';
import { offWay } from '../src/sim/vec.ts';

test('wherever anybody can stand on the road there is something drawn there for them to stand on', () => {
  let stood = 0;
  const wrong: string[] = [];
  for (let x = -110; x < 10; x += 0.5)
    for (let z = -110; z < -14; z += 0.5) {
      if (Math.hypot(x, z) < 18.5 || within(x, z) < 0.36) continue;
      const { u, v } = toTown(x, z);
      if (v < GATE.v + 0.9 && u > -22 && v > -40) continue;
      const gap = drawnY(x, z) - treadY(x, z);
      stood++;
      if (Math.abs(gap) > 0.1) wrong.push(`${gap.toFixed(2)} m at ${x}, ${z}, by joint ${offWay(ROAD, x, z).i.toFixed(1)}`);
    }
  expect(stood).toBeGreaterThan(2500);
  expect(wrong).toEqual([]);
});
