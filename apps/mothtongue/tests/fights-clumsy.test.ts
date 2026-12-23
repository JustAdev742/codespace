import { expect, test } from 'vitest';
import { SKILLS } from '../src/player/tester.ts';
import { judge } from './help/play.ts';

// One file for each kind of player, so that they run side by side.
test('a clumsy player gets what the picture promised, in the time a good fight takes', { timeout: 60_000 }, () => {
  const j = judge(SKILLS.clumsy, 24);
  expect(j.tried).toBeGreaterThan(50);
  expect(j.kept / j.tried).toBeGreaterThanOrEqual(0.95);
  expect(j.inCries).toBeGreaterThanOrEqual(0.75);
  expect(j.inTime).toBeGreaterThan(0.5);
  for (const f of j.all) {
    expect(f.ending).toBe('told');
    if (f.heraldAfter !== null) expect(f.heraldAfter).toBeGreaterThanOrEqual(2);
  }
  expect(j.all.filter((f) => f.heraldAfter !== null).length).toBeGreaterThan(18);
});
