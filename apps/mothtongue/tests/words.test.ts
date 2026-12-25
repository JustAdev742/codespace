import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { expect, test } from 'vitest';
import { everyCaption } from '../src/game/witness.ts';
import { everyLine as everySpoken } from '../src/sim/lines.ts';
import { HUM, POURED, afterIt, beforeIt } from '../src/sim/words/home.ts';
import { everyCall, everyCampLine } from '../src/sim/words/camp.ts';
import { everyDroveLine } from '../src/sim/words/drove.ts';
import { everyFairLine } from '../src/sim/words/fair.ts';
import { everyFireLine } from '../src/sim/words/fire.ts';
import { everyGapLine } from '../src/sim/words/gap.ts';
import { everyHemLine } from '../src/sim/words/hem.ts';
import { everyRoadLine } from '../src/sim/words/road.ts';
import { everySinceLine } from '../src/sim/words/since.ts';
import { everyTownLine } from '../src/sim/words/town.ts';
import { everyFilmLine } from '../src/sim/words/unravel.ts';
import { everyVisitLine } from '../src/sim/words/visit.ts';

const everyLine = (): string[] => [...everySinceLine(), ...everyVisitLine(), ...everyDroveLine(), ...everyFairLine(), ...beforeIt(), ...afterIt(), ...POURED.first, ...POURED.waiting, POURED.cold, ...HUM, ...everySpoken(), ...everyRoadLine(), ...everyFireLine(), ...everyCampLine(), ...everyGapLine(), ...everyHemLine(), ...everyCall(), ...everyTownLine(), ...everyFilmLine(), ...everyCaption()];

const read = (f: string): string => {
  const at = new URL(`../${f}`, import.meta.url);
  return existsSync(at) ? readFileSync(at, 'utf8') : '';
};

/** Words that must not turn up before their time. Kept as fingerprints, so this file doesn't give them away either. */
const NOT_YET = new Set(['91a0fa5e42', '4815c43aeb', '7dc34fd880']);
const print = (w: string): string => createHash('sha256').update(`moth:${w}`).digest('hex').slice(0, 10);

test('nothing anybody can read gives away what comes later', () => {
  const text = [...everyLine(), read('README.md'), read('PROGRESS.md'), read('DECISIONS.md'), read('index.html')].join(' ');
  const words = new Set(text.toLowerCase().match(/[a-z]+/g) ?? []);
  expect([...words].filter((w) => NOT_YET.has(print(w)))).toEqual([]);
});

test('nobody is given the same line twice', () => {
  const lines = everyLine();
  expect(new Set(lines).size).toBe(lines.length);
});

test('every line can be sewn: straight quotes and double hyphens never got in', () => {
  for (const l of everyLine()) expect(l).not.toMatch(/["']|--|\.\.\./);
});
