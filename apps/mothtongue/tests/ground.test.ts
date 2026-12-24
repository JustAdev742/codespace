import { expect, test } from 'vitest';
import { BANK, bankEdge, bankY, cakeY, edgeAt, laneY, roadside } from '../src/render/bank.ts';
import { ROAD } from '../src/sim/place.ts';
import { GATE, MILES, SQUARE, toTown, treadY, within } from '../src/sim/valley.ts';
import { lerp, offWay, smooth } from '../src/sim/vec.ts';

test('wherever anybody can stand on the road there is something drawn there for them to stand on', () => {
  let stood = 0;
  const wrong: string[] = [];
  for (let x = -110; x < 10; x += 0.5)
    for (let z = -110; z < -14; z += 0.5) {
      if (Math.hypot(x, z) < 18.5 || within(x, z) < 0.36) continue;
      const { u, v } = toTown(x, z);
      if (v < GATE.v + 0.9 && u > -22 && v > -40) continue;
      const w = offWay(ROAD, x, z);
      const k = Math.min(Math.floor(w.i), MILES.length - 2);
      const lim = edgeAt(lerp(MILES[k] as number, MILES[k + 1] as number, w.i - k));
      const lane = w.d < lim ? laneY(x, z, w.i, roadside(x, z).off, lim) : -99;
      const inside = Math.min(u - bankEdge(v), BANK.u1 - u, v - BANK.v0, BANK.v1 - v);
      const bank = inside > 0 ? SQUARE + bankY(u, v) - 0.9 * smooth(1 - inside / 1.6) : -99;
      const gap = Math.max(lane, bank, cakeY(x, z)) - treadY(x, z);
      stood++;
      if (Math.abs(gap) > 0.1) wrong.push(`${gap.toFixed(2)} m at ${x}, ${z}, by joint ${w.i.toFixed(1)}`);
    }
  expect(stood).toBeGreaterThan(2500);
  expect(wrong).toEqual([]);
});
