// Whoever it is that is looking: one of the men, somebody from the town, a child on a wall, or a friend.

import { eyesOf } from './friend.ts';
import { PELL, PELL_SEES } from './pell.ts';
import type { Eyes, World } from './types.ts';

/** What that person looks out of, if they are anywhere. */
export function eyesBy(world: World, id: number): Eyes | null {
  if (id < 0) {
    const h = world.heroes[-1 - id];
    return h ? eyesOf(h) : null;
  }
  const p = world.people.find((q) => q.id === id);
  if (p) return p;
  const s = (world.first?.souls ?? world.country?.souls ?? []).find((q) => q.id === id);
  return s ? { id: s.id, name: s.name, pos: s.pos, yaw: s.yaw, ...(id === PELL && world.pell?.up ? { high: PELL_SEES } : {}) } : null;
}
