// All of it, in one piece.

import { expect, test } from 'vitest';
import { NAMES } from '../src/sim/words/names.ts';
import { wholeLife } from './help/whole.ts';

test('one whole life, from the yard to the bell; and nobody says where she is from between the one and the other', () => {
  const home = 7;
  const puts = 11;
  const [was, is] = [NAMES[home] as string, NAMES[puts] as string];
  let before = 0;
  let quiet = false;
  let rung = 0;
  const slips: string[] = [];
  const said: string[] = [];
  const { parts, so, last, shown } = wholeLife({
    seed: 3,
    home,
    puts,
    hears: (e, where, w) => {
      if (e.type === 'cost' && e.act === 'rings') rung++;
      if (where === 'home' && w.first?.part === 'lost') quiet = true;
      if (e.type !== 'say') return;
      if (!quiet) before += e.text.split(was).length - 1;
      // Not even one of the ones that are nearly it.
      if (quiet && !w.cost?.hands?.names.length) for (const n of NAMES) if (e.text.includes(n)) slips.push(`${where}: ${e.text}`);
      if (w.cost?.hands?.names.length) for (const n of NAMES) if (e.text.includes(n)) said.push(n);
    },
  });
  expect(before).toBeGreaterThanOrEqual(12);
  expect(slips).toEqual([]);
  // And then it is whatever she put, as if it always had been.
  expect(said.length).toBeGreaterThan(0);
  expect(new Set(said)).toEqual(new Set([is]));

  // The ferry, two nights in the valley, the hill and the market, and everything after that.
  expect(parts.slice(0, 5).map((p) => p.name)).toEqual(['home', 'dusk', 'fire', 'road', 'hills']);
  expect(parts.at(-1)).toMatchObject({ how: 'over' });
  expect(so.cost?.pieces.length).toBeGreaterThan(2);
  expect(so.cost?.pieces.every((p) => p.off)).toBe(true);
  expect(so.home).toBe(home);
  expect(rung).toBe(1);
  expect(last).toMatchObject({ type: 'cost', act: 'go', part: 'over' });
  // It is only for people who are lost. Anybody might stand about in the pass, listening to what is being said of them.
  expect(shown.filter((s) => s !== 'hills: fire')).toEqual([]);
  expect(shown.length).toBeLessThan(2);
  // Somebody who never stops to look at anything still can't do it in less than this.
  expect(parts.reduce((s, p) => s + p.secs, 0) / 60).toBeGreaterThan(20);
}, 120_000);
