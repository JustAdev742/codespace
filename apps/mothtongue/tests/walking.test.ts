import { expect, test } from 'vitest';
import { bonfire } from '../src/sim/bonfire.ts';
import { clear } from '../src/sim/solids.ts';
import { calm, run } from './help/play.ts';

test('nobody walks into a corner and stays there', () => {
  let tried = 0;
  // All round the wain and its bale, where there are corners to be had, with her on the far side of them.
  for (let x = 4; x <= 9; x += 0.5)
    for (let z = -11.5; z <= -6; z += 0.5) {
      const w = calm(bonfire(2));
      if (!clear(w, x, z, w.ground(x, z), 0.34)) continue;
      const p = w.people[(tried * 5) % 12]!;
      p.pos = { x, y: w.ground(x, z), z };
      const q: { state: string } = p;
      q.state = 'flee';
      p.st = 0;
      w.heroes[0]!.pos = { x: x - 1, y: w.ground(x - 1, z), z: z + 3 };
      run(w, 9);
      expect(q.state === 'gone' || Math.hypot(p.pos.x, p.pos.z) > w.radius, `fled from ${x}, ${z} and got to ${p.pos.x.toFixed(1)}, ${p.pos.z.toFixed(1)}`).toBe(true);
      tried++;
    }
  expect(tried).toBeGreaterThan(40);
});
