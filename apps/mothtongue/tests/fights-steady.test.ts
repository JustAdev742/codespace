import { expect, test } from 'vitest';
import { SKILLS } from '../src/player/tester.ts';
import { bonfire } from '../src/sim/bonfire.ts';
import { judge } from './help/play.ts';

// One file for each kind of player, so that they run side by side.
test('a steady player gets what the picture promised, in the time a good fight takes', { timeout: 60_000 }, () => {
  const j = judge(SKILLS.steady, 24);
  expect(j.tried).toBeGreaterThan(50);
  expect(j.kept / j.tried).toBeGreaterThanOrEqual(0.95);
  expect(j.inCries).toBeGreaterThanOrEqual(0.75);
  expect(j.inTime).toBeGreaterThan(0.5);
  for (const f of j.all) {
    expect(f.ending).toBe('told');
    if (f.heraldAfter !== null) expect(f.heraldAfter).toBeGreaterThanOrEqual(2);
  }
  // Somebody or other says all six of them. A field that quietly stopped offering one would look the same from here.
  for (const cry of new Set(bonfire(1).props.map((p) => p.cry))) expect(j.all.filter((f) => f.attempts.some((a) => a.got === cry)).length, cry).toBeGreaterThan(2);
  expect(j.all.filter((f) => f.heraldAfter !== null).length).toBeGreaterThan(18);
});
