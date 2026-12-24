// Pell, in a fight. She is eleven, and she is up on the wall, and she has seen it as well. One of the knots in
// the field is always hers. There is no need to ring for her: she has to be given a moment, that's all, and
// then she says it, and everybody hears.
//
// To begin with it takes her about a second, and what comes out isn't always what went in. Every one she
// shouts makes her a bit quicker. Every fire she sits at with her makes her a bit less likely to exaggerate.

import { BELIEF_TIME, CRIES } from './cries.ts';
import { emit, outOfIt, say, standing } from './harm.ts';
import { clear } from './solids.ts';
import { glimpse } from './glimpse.ts';
import { ground } from './place.ts';
import { fresh, spotsFor } from './knots.ts';
import { putUp, startCry } from './belief.ts';
import type { Soul } from './souls.ts';
import type { CryId, Eyes, Hero, Prop, Sight, World } from './types.ts';
import { DEG, approach, flat, yawTo, type Vec3 } from './vec.ts';
import { A_CHILD, DID_IT, OH, ON_THE_WALL, STAND_THERE, THAT_WILL_DO, TOO_LATE, WRONG } from './words/camp.ts';

export const PELL = 129;
/** How high up her eyes are, standing. */
export const PELL_SEES = 1.12;
/** The top of the wall, and how far out it is. */
const COPING = 1.2;
const OUT_THERE = 18.2;
/** How many of them she gets wrong before she gets one right. */
export const WRONG_FOR = 2;
/** How long it is before she has got it out, after so many goes at it. */
export const late = (practice: number): number => 0.35 + 0.65 * 0.86 ** practice;
/** How long anybody believes her for, once she knows her well enough not to make it sound like much. */
export const faith = (knows: number): number => BELIEF_TIME * Math.max(0.55, 1 - 0.09 * knows);
/** How long it takes her to be ready to see something else, after one that worked and one that didn't. */
const BREATH = 11;
const AGAIN = 2.5;
const RUNS = 4.2;

/** Where on it she can see something from, in degrees round the field. Nobody gets across the gate, which is at 217. */
export const PERCHES: readonly number[] = [240, 270, 300, 335, 360, 400, 470, 520, 550];
/** What she can see, going by. Nobody that size sees the moon, over a hay wain; and she won't have it that crows sitting down are anything but crows. */
const SEES = new Set(['bonfire', 'brazier', 'thorn', 'lantern', 'scythes']);

export interface Pell {
  /** How many she has shouted, and how many nights they have sat at a fire. */
  practice: number;
  knows: number;
  /** She is on the wall, doing it. */
  up: boolean;
  /** Which of the places on it she is at or off to, and where she has got to, in degrees. */
  perch: number;
  at: number;
  /** She has seen it, and hasn't got it out yet. */
  struck: { prop: string; hero: number; t: number; due: number } | null;
  /** Seconds before anything can strike her. */
  wait: number;
  /** How long she has been up there, and what she has said so far. */
  t: number;
  said: number;
  shouts: number;
  misses: number;
  /** Something she still has to say about the last one. */
  proud: { at: number; right: boolean } | null;
  /** Somebody down there has noticed. */
  noticed: number;
}

export const makePell = (practice = 0, knows = 0): Pell => ({ practice, knows, up: false, perch: 0, at: 0, struck: null, wait: 0, t: 0, said: 0, shouts: 0, misses: 0, proud: null, noticed: 0 });

const round = (deg: number, r = OUT_THERE): { x: number; z: number } => ({ x: Math.sin(deg * DEG) * r, z: Math.cos(deg * DEG) * r });
/** Where on the wall that is. */
export function onWall(deg: number): Vec3 {
  const p = round(deg);
  return { x: p.x, y: ground(p.x, p.z) + COPING, z: p.z };
}
const bodyOf = (world: World): Soul | undefined => world.country?.souls.find((s) => s.key === 'pell');

/** What she would call it, by the time it got out of her mouth. */
export const calls = (p: Pell, cry: CryId): { cry: CryId; shout: string } => (p.practice < WRONG_FOR ? WRONG[cry] : { cry, shout: CRIES[cry].shout });

/** She is looking, and has got the breath for it. */
export function looking(world: World): Eyes | null {
  const p = world.pell;
  const s = p?.up ? bodyOf(world) : undefined;
  return p && s && !world.heroes[1] && p.wait <= 0 && p.at === PERCHES[p.perch] ? { id: PELL, name: 'Pell', pos: s.pos, yaw: s.yaw, high: PELL_SEES } : null;
}

/** What she sees when she looks at somebody standing there, by the name that she would give it. */
export function herSights(world: World, eyes: Eyes, h: Hero, at: Vec3): Sight[] {
  const p = world.pell as Pell;
  return glimpse({ x: eyes.pos.x, y: eyes.pos.y + PELL_SEES, z: eyes.pos.z }, at, world)
    .filter((s) => SEES.has(s.prop))
    .map((s) => {
      const { cry } = calls(p, s.cry);
      return { ...s, cry, part: CRIES[cry].part };
    })
    .filter((s) => s.cry !== h.cry?.id && fresh(world, s.cry) > 0);
}

/** How much there is to see from there, for somebody deciding whether to run to it. */
function worth(world: World, h: Hero, deg: number): number {
  const at = onWall(deg);
  const eye = { x: at.x, y: at.y + PELL_SEES, z: at.z };
  const p = world.pell as Pell;
  let sum = 0;
  for (const prop of world.props) {
    if (!prop.on || !SEES.has(prop.id)) continue;
    const { cry } = calls(p, prop.cry);
    if (cry === h.cry?.id || fresh(world, cry) === 0) continue;
    const ok = spotsFor(world, eye, prop as Prop).some((q) => clear(world, q.x, q.z, q.y, 0.42) && glimpse(eye, q, world).some((s) => s.prop === prop.id));
    if (ok) sum += world.record.some((d) => d.cry === cry) ? 0.35 : 1;
  }
  return sum;
}

/** Off she goes, along the top, to wherever the next one is. It is never where she is now. */
function moveOn(world: World, h: Hero): void {
  const p = world.pell as Pell;
  let best = p.perch;
  let most = -1;
  for (const by of [1, -1, 2, -2]) {
    const i = p.perch + by;
    if (i < 0 || i >= PERCHES.length) continue;
    const w = worth(world, h, PERCHES[i] as number) - Math.abs(by) * 0.1;
    if (w > most) [best, most] = [i, w];
  }
  p.perch = best;
}

/** Up she gets, as near as there is to where she was. */
export function climbUp(world: World, near: { x: number; z: number }): void {
  const p = world.pell;
  const s = bodyOf(world);
  if (!p || !s) return;
  p.up = true;
  p.t = 0;
  p.wait = 1.6;
  const h = world.heroes[0] as Hero;
  let best = 0;
  let most = -Infinity;
  PERCHES.forEach((deg, i) => {
    const w = onWall(deg);
    const v = worth(world, h, deg) * 3 - flat(w, near) * 0.12;
    if (v > most) [best, most] = [i, v];
  });
  p.perch = best;
  p.at = PERCHES[best] as number;
  s.pos = onWall(p.at);
  s.to = null;
  s.act = 'stand';
  s.st = 0;
  s.yaw = yawTo(s.pos, h.pos);
  emit(world, { type: 'pell', act: 'wall' });
}

/** What she shouts, and what comes of it. */
function shout(world: World, h: Hero, eyes: Eyes, sight: Sight, real: CryId): void {
  const p = world.pell as Pell;
  const s = bodyOf(world) as Soul;
  const said = calls(p, real);
  const right = said.cry === real;
  s.act = 'point';
  s.st = 0;
  putUp(world, h);
  startCry(world, h, { who: eyes, sight }, { text: said.shout, reach: 30, every: 0.12, lasts: faith(p.knows) });
  p.practice++;
  p.shouts++;
  p.struck = null;
  p.wait = BREATH;
  p.proud = { at: p.t + 2.6, right };
  emit(world, { type: 'pell', act: 'shout' });
}
/** Rung for, or not. */
export function pellShouts(world: World, h: Hero, eyes: Eyes, sight: Sight): void {
  const real = world.props.find((q) => q.id === sight.prop)?.cry ?? sight.cry;
  shout(world, h, eyes, sight, real);
}

const nth = <T>(pool: readonly T[], n: number): T => pool[((n % pool.length) + pool.length) % pool.length] as T;

export function stepPell(world: World, dt: number): void {
  const p = world.pell;
  const s = bodyOf(world);
  if (!p?.up || !s) return;
  const h = world.heroes[0] as Hero;
  p.t += dt;
  s.st += dt;
  s.hush = Math.max(0, s.hush - dt);
  p.wait = Math.max(0, p.wait - dt);
  const to = PERCHES[p.perch] as number;
  const was = p.at;
  p.at = approach(p.at, to, ((RUNS / OUT_THERE) * dt) / DEG);
  s.pos = onWall(p.at);
  const v = ((p.at - was) * DEG * OUT_THERE) / dt;
  s.vel = { x: Math.cos(p.at * DEG) * v, y: 0, z: -Math.sin(p.at * DEG) * v };
  s.stride += Math.abs(v) * dt;
  const running = Math.abs(v) > 0.2;
  const act = running ? 'walk' : p.struck ? 'point' : 'stand';
  if (s.act !== act && (s.act !== 'cheer' || s.st > 1.5 || running)) {
    s.act = act;
    s.st = 0;
  }
  s.yaw = running ? Math.atan2(s.vel.x, s.vel.z) : yawTo(s.pos, h.pos);
  s.eyes = h.pos;
  const night = world.country?.camp?.night ?? 0;
  if (p.said < (night === 0 ? ON_THE_WALL.length : 1) && p.t > 2.4 + p.said * 7 && s.hush <= 0 && p.shouts === 0) say(world, PELL, nth(ON_THE_WALL, night + p.said++), 'shout');
  if (night === 0 && p.said === 0 && p.t > 0.9 && p.t - dt <= 0.9) say(world, PELL, STAND_THERE, 'shout');
  if (p.proud && p.t > p.proud.at && s.hush <= 0) {
    say(world, PELL, nth(p.proud.right ? DID_IT : THAT_WILL_DO, p.practice - (p.proud.right ? WRONG_FOR : 0) - 1), 'shout');
    s.act = 'cheer';
    s.st = 0;
    p.proud = null;
    // Somebody was bound to look up sooner or later.
    if (p.noticed < 2) p.noticed = -p.t;
  }
  if (p.noticed < 0 && p.t + p.noticed > 1.5) {
    p.noticed = p.shouts + 1;
    const who = standing(world).filter((q) => q.hush <= 0 && !outOfIt(q)).sort((a, b) => flat(a.pos, s.pos) - flat(b.pos, s.pos))[0];
    if (who) say(world, who.id, nth(A_CHILD, night + p.shouts - 1), 'talk');
  }
  if (world.phase !== 'cornered' && world.phase !== 'fight') {
    p.struck = null;
    return;
  }
  // The next one will be somewhere else.
  if (p.wait > 0 && p.wait < BREATH - 3.4 && p.at === to && p.wait + dt >= BREATH - 3.4) moveOn(world, h);

  if (p.struck) {
    const m = p.struck;
    // Whatever she is on her way to saying waits for a clank.
    if (h.state === 'ring') return;
    m.t += dt;
    if (m.t < m.due) return;
    const eyes: Eyes = { id: PELL, name: 'Pell', pos: s.pos, yaw: s.yaw, high: PELL_SEES };
    const sight = h.state === 'down' ? undefined : herSights(world, eyes, h, h.pos).find((q) => q.prop === m.prop);
    if (sight) pellShouts(world, h, eyes, sight);
    else {
      p.struck = null;
      p.wait = AGAIN;
      say(world, PELL, nth(TOO_LATE, p.misses++ + night), 'shout');
      emit(world, { type: 'pell', act: 'late' });
    }
    return;
  }
  const on = looking(world) ? h.knots.find((k) => k.witness === PELL && flat(k.pos, h.pos) < 1.2 && Math.abs(k.pos.y - h.pos.y) < 0.8) : undefined;
  if (on && h.state !== 'ring' && h.state !== 'down' && h.state !== 'rise') {
    p.struck = { prop: on.prop, hero: h.id, t: 0, due: late(p.practice) };
    if (p.practice > 0) p.proud = null;
    say(world, PELL, nth(OH, p.practice + p.misses), 'shout');
    emit(world, { type: 'pell', act: 'oh' });
  }
}
