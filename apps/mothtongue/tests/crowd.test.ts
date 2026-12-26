// Two places can be going up at the same time, by different hands, and there is only one list of who is in them.

import { describe, expect, test, vi } from 'vitest';

// There is no page here, and nobody in this wants one.
vi.mock('../src/ui/page.ts', () => ({ page: { w: 1280, h: 720, turned: false, safe: { left: 0, top: 0, right: 0, bottom: 0 } }, fingers: () => false, lay: (e: unknown) => e, onTurn: () => undefined }));
const { Show } = await import('../src/game/show.ts');

type Name = string;
interface List {
  who: Name[];
  add(key: Name): void;
}
const wait = (ms: number): Promise<void> => new Promise((go) => setTimeout(go, ms));

/** Two places going up at once, with nobody in either of them yet. */
async function bothAtOnce(home: number, town: number): Promise<{ lists: List[]; got: List[]; kept: List }> {
  const lists: List[] = [];
  const nobody = (): List => {
    const l: List = { who: [], add: (key) => void l.who.push(key) };
    lists.push(l);
    return l;
  };
  const show = Object.assign(Object.create(Show.prototype) as object, { locals: null, nobody }) as unknown as { locals: List; people(made: { souls: [Name, null][] }, breath: () => Promise<void>): Promise<List> };
  const some = (...names: Name[]): { souls: [Name, null][] } => ({ souls: names.map((n) => [n, null]) });
  const got = await Promise.all([show.people(some('marl', 'thole', 'marrow'), () => wait(home)), show.people(some('mump', 'tib', 'marrow'), () => wait(town))]);
  return { lists, got, kept: show.locals };
}

describe('two places going up at once', () => {
  test.each([[4, 1], [1, 4]])('puts everybody from both of them on the one list, whichever is finished first', async (home, town) => {
    const { lists, got, kept } = await bothAtOnce(home, town);
    expect(lists).toHaveLength(1);
    expect(got).toEqual([kept, kept]);
    expect(new Set(kept.who)).toEqual(new Set(['marl', 'thole', 'marrow', 'mump', 'tib']));
  });
});
