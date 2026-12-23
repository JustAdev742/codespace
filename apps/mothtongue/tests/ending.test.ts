import { expect, test } from 'vitest';
import { bonfire } from '../src/sim/bonfire.ts';
import { rout, standing } from '../src/sim/harm.ts';
import type { Hero } from '../src/sim/types.ts';
import { calm, run } from './help/play.ts';

test('however many of them run in the same moment, one is left to tell it', () => {
  const w = calm(bonfire(1002));
  const h = w.heroes[0] as Hero;
  for (const p of w.people) rout(w, p, h);
  expect(standing(w).length).toBe(1);
  run(w, 3);
  expect(w.phase).toBe('last');
});
