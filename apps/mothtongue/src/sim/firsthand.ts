// Somebody who has met her. Anybody who has spent any time with a person stops listening to stories about them; and near
// one of those there isn't any story. It slides off, like a coat, and lies there until she has gone far enough away
// from them to be somebody again.
//
// It costs her everything she can do. What they give her instead she can keep.

import { emit } from './harm.ts';
import type { Soul } from './souls.ts';
import type { Hero, World } from './types.ts';
import { flat } from './vec.ts';

/** How near is near enough to be known, and how far is far enough to be anybody else again. */
export const SLIDES = 8;
export const AGAIN = 9.5;
/** Things somebody has shown her how to do, with their own hands. Nobody can say otherwise. */
export type Craft = 'darned' | 'climbs' | 'crook' | 'poses';

/** These two never believed anything about anybody. */
const PLAIN = new Set(['flint', 'hale']);

/** Whoever is near enough, and awake, and isn't having any of it. */
export function whoKnows(world: World, h: Hero, near = SLIDES): Soul | null {
  if (!world.country) return null;
  const known = world.country.life.find((l) => l.hero === h.id)?.firsthand ?? [];
  let best: Soul | null = null;
  for (const s of world.country.souls) {
    if (s.act === 'gone' || s.act === 'sleep' || !(PLAIN.has(s.key) || known.includes(s.id))) continue;
    const d = flat(s.pos, h.pos);
    if (d <= near && (!best || d < flat(best.pos, h.pos))) best = s;
  }
  return best;
}

export const can = (h: Hero, craft: Craft): boolean => h.craft.includes(craft);

/** They have met. */
export function meets(world: World, h: Hero, who: Soul, craft: Craft | null): void {
  const life = world.country?.life.find((l) => l.hero === h.id);
  if (!life) return;
  if (!life.firsthand.includes(who.id)) life.firsthand.push(who.id);
  if (!craft || h.craft.includes(craft)) return;
  h.craft.push(craft);
  life.craft = [...h.craft];
  emit(world, { type: 'learns', hero: h.id, who: who.id, craft });
}

/** On, and off. */
export function stepFirsthand(world: World): void {
  if (world.phase !== 'town') return;
  for (const h of world.heroes) {
    if (h.pull) continue;
    const who = whoKnows(world, h, h.shed ? AGAIN : SLIDES);
    if (who && !h.shed && h.said.length > 0) {
      h.shed = h.said;
      h.said = [];
      emit(world, { type: 'shed', hero: h.id, on: false, who: who.id });
    } else if (!who && h.shed) {
      h.said = h.shed;
      h.shed = null;
      emit(world, { type: 'shed', hero: h.id, on: true, who: -1 });
    }
  }
}
