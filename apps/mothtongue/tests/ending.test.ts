import { expect, test } from 'vitest';
import { bonfire } from '../src/sim/bonfire.ts';
import { rout, standing } from '../src/sim/harm.ts';
import type { Hero, Person } from '../src/sim/types.ts';
import { calm, run } from './help/play.ts';

test('however many of them run in the same moment, one is left to tell it', () => {
  const w = calm(bonfire(1002));
  const h = w.heroes[0] as Hero;
  for (const p of w.people) rout(w, p, h);
  expect(standing(w).length).toBe(1);
  run(w, 3);
  expect(w.phase).toBe('last');
});

test('once he is well away, anybody who has seen him go before can turn from it with a press, and the story still gets there', () => {
  const w = calm(bonfire(1003));
  const h = w.heroes[0] as Hero;
  for (const p of w.people) rout(w, p, h);
  run(w, 3);
  const last = standing(w)[0] as Person;
  h.pos.x = last.pos.x + 2;
  h.pos.z = last.pos.z;
  last.nerve = 0;
  run(w, 6);
  expect(w.ending).toBe('told');
  const tap = (t: number): { strike: boolean } => ({ strike: t < 0.05 });
  while (w.phaseT < 2) run(w, 0.1);
  run(w, 0.3, tap);
  expect(w.phase).toBe('after');
  while (w.phaseT < 4.4) run(w, 0.1);
  const what = run(w, 0.3, tap).map((e) => e.type);
  expect(w.phase).toBe('over');
  expect(what).toContain('heard');
  expect(what).toContain('end');
});
