// Somebody who has met her. Anybody who has spent any time with a person stops listening to stories about them; and near
// one of those there isn't any story. It slides off, like a coat, and lies there until she has gone far enough away
// from them to be somebody again.
//
// It costs her everything she can do. What they give her instead she can keep: how to climb, how to swing a thing, a
// sleeve that holds. And they are the only people anywhere who can get hold of a lie by the end of it and cut it off.

import { emit } from './harm.ts';
import type { Life } from './legend.ts';
import { nameFor } from './sayings.ts';
import type { Soul } from './souls.ts';
import type { Detail, Saying, ThingId, Truth } from './tale.ts';
import type { Hero, Intent, World } from './types.ts';
import { flat, forward, yawTo } from './vec.ts';

/** How near is near enough to be known, and how far is far enough to be anybody else again. */
export const SLIDES = 8;
export const AGAIN = 9.5;
/** Things somebody has shown her how to do, with their own hands. Nobody can say otherwise. */
export type Craft = 'darned' | 'climbs' | 'crook' | 'poses';

/** Something nobody will ever be able to say again: what it was, what it was really, and who had the scissors. */
export interface Snip {
  thing: ThingId;
  part: Detail['part'];
  truth: Truth;
  town: string;
  by: number;
}

/** Somebody has the end of one in one hand. It is up to her. */
export interface Offer {
  hero: number;
  who: number;
  thing: ThingId;
  t: number;
  answer: 'yes' | 'no' | null;
}
/** How long they will stand there with the scissors open. */
export const WAITS = 9;

/** These two never believed anything about anybody. */
const PLAIN = new Set(['flint', 'hale']);

const lifeOf = (world: World, h: Hero): Life | undefined => world.country?.life.find((l) => l.hero === h.id);

/** Whether she and this one have met. */
export const knows = (world: World, h: Hero, who: Soul): boolean => lifeOf(world, h)?.firsthand.includes(who.id) ?? false;

/** Whoever is near enough, and awake, and isn't having any of it. */
export function whoKnows(world: World, h: Hero, near = SLIDES): Soul | null {
  if (!world.country) return null;
  const known = lifeOf(world, h)?.firsthand ?? [];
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
  const life = lifeOf(world, h);
  if (!life) return;
  if (!life.firsthand.includes(who.id)) life.firsthand.push(who.id);
  if (!craft || h.craft.includes(craft)) return;
  h.craft.push(craft);
  life.craft = [...h.craft];
  emit(world, { type: 'learns', hero: h.id, who: who.id, craft });
}

// ---------------------------------------------------------------- for good

const sameTruth = (a: Truth, b: Truth): boolean => a.deed === b.deed && a.prop === b.prop && a.place === b.place && a.witness === b.witness && a.at === b.at;

/** Whatever is left of what is said, once everything that has been cut off her is left out of it. It doesn't matter who says it, or where. */
export const stillSaid = <D extends Detail>(life: Life | undefined, said: readonly D[]): D[] => said.filter((s) => !life?.cut.some((c) => sameTruth(c.truth, s.truth)));

/** One of them, off. It goes from everywhere it had got to, all at once, and from what they call her there. */
export function cutOff(world: World, h: Hero, who: number, thing: ThingId): Saying | null {
  const life = lifeOf(world, h);
  const here = life?.known.at(-1);
  const s = here?.said.find((d) => d.thing === thing);
  if (!life || !here || !s) return null;
  life.cut.push({ thing, part: s.part, truth: { ...s.truth }, town: here.town, by: who });
  for (const k of life.known) {
    const left = stillSaid(life, k.said);
    if (left.length === k.said.length) continue;
    k.said = left;
    k.name = left.length > 0 ? nameFor(left) : null;
  }
  h.said = stillSaid(life, h.said);
  const under = h.shed && stillSaid(life, h.shed);
  h.shed = under && under.length > 0 ? under : null;
  world.country?.snipped.push(who);
  emit(world, { type: 'cut', hero: h.id, who, thing });
  return s;
}

/** Whoever that is would have this one off her, if she likes. They only ask the once in a day. */
export function offers(world: World, h: Hero, who: Soul, thing: ThingId): boolean {
  const c = world.country;
  if (!c || c.offer || c.snipped.includes(who.id) || !lifeOf(world, h)?.known.at(-1)?.said.some((s) => s.thing === thing)) return false;
  c.offer = { hero: h.id, who: who.id, thing, t: 0, answer: null };
  return true;
}

/** What she does about somebody with a pair of scissors. True if that is what the button was for. */
export function answering(world: World, h: Hero, i: Intent): boolean {
  const o = world.country?.offer;
  if (!o || o.hero !== h.id || o.answer !== null || o.t < 0.5 || h.pull) return false;
  if (i.strike && !h.held.strike) {
    o.answer = 'yes';
    cutOff(world, h, o.who, o.thing);
    return true;
  }
  if ((i.jump && !h.held.jump) || (i.dodge && !h.held.dodge) || (i.ring && !h.held.ring)) {
    o.answer = 'no';
    return true;
  }
  return false;
}

/** On, and off. */
export function stepFirsthand(world: World, dt: number): void {
  const o = world.country?.offer;
  if (o && !world.heroes.some((h) => h.pull)) {
    o.t += dt;
    if (o.t > WAITS) o.answer ??= 'no';
  }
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

/** Where to look, if she is waiting to be told: on the thread, under the hand that has got hold of it. */
export function tagOf(world: World): { does: 'cut'; x: number; y: number; z: number; size: number } | null {
  const o = world.country?.offer;
  if (!o || o.answer !== null || o.t < 0.9) return null;
  const s = world.country?.souls.find((q) => q.id === o.who);
  const h = world.heroes[o.hero];
  if (!s || !h || h.pull) return null;
  const f = forward(yawTo(s.pos, h.pos));
  return { does: 'cut', x: s.pos.x + f.x * 0.36 + f.z * 0.24, y: s.pos.y + 0.79, z: s.pos.z + f.z * 0.36 - f.x * 0.24, size: 0.46 };
}
