// Somebody to say it. Each of them can see the knots that are meant for the other one, and neither can see their
// own. So one of them has to be told where to go; and when they are standing in it, one shout and it is so.

import { CAN_HEAR, putUp, startCry } from './belief.ts';
import { CRIES } from './cries.ts';
import { glimpse } from './glimpse.ts';
import { emit } from './harm.ts';
import { KNOTS_SHOWN, KNOT_R, eyeOf, fresh, spotsFor } from './knots.ts';
import { clear } from './solids.ts';
import type { CryId, Eyes, Hero, Knot, Sight, World } from './types.ts';
import { flat, wrap, yawTo, type Vec3 } from './vec.ts';
import { CALLS } from './words/camp.ts';

/** How far apart her knots are, for somebody else to choose between; and how near one has to be before it stops where it is. */
const APART = 4;
const HOLDS = 2;
/** One shout, and how long before there is breath for the next. */
export const SHOUTS = 0.45;
const BREATH = 4.5;
/** How often anybody says which way. */
const SAYS = 1.25;
/** How far a grown voice carries across a field with twelve people in it. */
const CARRIES = 15;

/** Whoever she came with. */
export const other = (world: World, h: Hero): Hero | null => (world.heroes.length > 1 ? (world.heroes[1 - h.id] ?? null) : null);
/** What she looks out of. */
export const eyesOf = (h: Hero): Eyes => ({ id: -1 - h.id, name: 'a friend', pos: h.pos, yaw: h.yaw });

const fighting = (world: World): boolean => world.phase === 'cornered' || world.phase === 'fight';

/** What she sees when she looks across at the other one, as they are this minute. The best of it first. */
export function seesInFriend(world: World, me: Hero): { hero: Hero; sight: Sight } | null {
  const you = other(world, me);
  if (!you || !fighting(world) || you.state === 'down' || you.state === 'climb') return null;
  // Somebody has to be near enough to hear it, who hasn't been had by it already.
  const hears = (cry: CryId): boolean => world.people.some((p) => p.kind === 'recruit' && CAN_HEAR.has(p.state) && !p.spent.includes(cry) && flat(p.pos, me.pos) <= CARRIES);
  const all = glimpse(eyeOf(eyesOf(me)), you.pos, world).filter((s) => s.cry !== you.cry?.id && hears(s.cry));
  const on = me.frames.find((k) => flat(k.pos, you.pos) <= KNOT_R);
  const sight = all.find((s) => s.prop === on?.prop) ?? all[0];
  return sight ? { hero: you, sight } : null;
}

/** Everywhere the other one could be stood, for her to be able to say it. Only she can see them. */
export function tieFrames(world: World, me: Hero, dt: number): void {
  const you = other(world, me);
  if (!you || !fighting(world) || me.state === 'down') {
    me.frames = [];
    return;
  }
  const eye = eyeOf(eyesOf(me));
  const found: Knot[] = [];
  for (const prop of world.props) {
    if (!prop.on || prop.cry === you.cry?.id || fresh(world, prop.cry) === 0) continue;
    const old = me.frames.find((k) => k.prop === prop.id);
    const works = (p: Vec3, more = 0): Sight | undefined => glimpse(eye, p, world).find((s) => s.prop === prop.id && s.slack > more);
    if (old && flat(old.pos, you.pos) <= HOLDS && works(old.pos)) {
      found.push({ ...old, pinned: true, age: old.age + dt, blind: 0, score: 9 });
      continue;
    }
    let best: Vec3 | null = null;
    let most = -Infinity;
    for (const pos of spotsFor(world, eye, prop)) {
      const s = clear(world, pos.x, pos.z, pos.y, 0.42) ? works(pos, 1) : undefined;
      if (!s) continue;
      const v = Math.min(s.slack, 6) * 0.1 - flat(pos, you.pos) * 0.12 + prop.draw - (world.record.some((d) => d.cry === prop.cry) ? 0.5 : 0) + (old && flat(old.pos, pos) < 1.5 ? 0.35 : 0);
      if (v > most) [best, most] = [pos, v];
    }
    if (best) found.push({ id: old?.id ?? ++world.ids, prop: prop.id, cry: prop.cry, part: CRIES[prop.cry].part, pos: best, witness: -1 - me.id, score: most, pinned: false, blind: 0, age: (old?.age ?? 0) + dt });
  }
  const out: Knot[] = [];
  for (const k of found.sort((a, b) => b.score - a.score)) if (out.length < KNOTS_SHOWN && !out.some((o) => flat(o.pos, k.pos) < APART)) out.push(k);
  me.frames = out;
}

/** She has got her hands round her mouth. Returns whether there was anything to shout. */
export function shoutAbout(world: World, me: Hero): boolean {
  if (me.hoarse > 0) return false;
  const seen = seesInFriend(world, me);
  if (!seen) return false;
  me.hoarse = BREATH;
  me.state = 'call';
  me.st = 0;
  me.vel.x = me.vel.z = 0;
  me.yaw = me.aim = yawTo(me.pos, seen.hero.pos);
  putUp(world, seen.hero);
  startCry(world, seen.hero, { who: eyesOf(me), sight: seen.sight }, { text: CRIES[seen.sight.cry].shout, reach: CARRIES, every: 0.16 });
  return true;
}

export type Way = keyof typeof CALLS;
/** Which way that is, for whoever is being told it. Left is their left. */
export function wayTo(you: Pick<Hero, 'pos' | 'view'>, to: Vec3): Way {
  if (flat(you.pos, to) < KNOT_R * 0.7) return 'there';
  const a = wrap(yawTo(you.pos, to) - you.view);
  return Math.abs(a) < 0.62 ? 'on' : Math.abs(a) > 2.5 ? 'back' : a > 0 ? 'left' : 'right';
}

/** One arm out, and whichever way it is. */
export function pointFor(world: World, me: Hero, on: boolean, dt: number): void {
  me.hoarse = Math.max(0, me.hoarse - dt);
  me.calls = Math.max(0, me.calls - dt);
  const you = other(world, me);
  if (!on || !you || me.calls > 0 || me.state === 'call' || me.frames.length === 0) return;
  // The one they are nearest to; and once there is one she has started on, that.
  const to = [...me.frames].sort((a, b) => flat(a.pos, you.pos) - flat(b.pos, you.pos))[0] as Knot;
  const way = wayTo(you, to.pos);
  const pool = CALLS[way];
  me.calls = SAYS;
  emit(world, { type: 'call', hero: me.id, way });
  emit(world, { type: 'say', who: -1 - me.id, text: pool[Math.floor(world.t / SAYS) % pool.length] as string, how: 'shout' });
}
