// Goody Lovage's kitchen. There was a stool by that table, and a bowl put out in case, before there was anybody to
// sit on the one and eat out of the other.
//
// She has met her now: they had their breakfast on the same bench. So on any other morning whatever is being said of
// her gets as far as the wash-house and no further; the door is the right size; and there is an elbow wants seeing to.

import { put, send, soul, type Country } from './country.ts';
import { knows, meets, offers } from './firsthand.ts';
import { emit, say } from './harm.ts';
import { wears } from './past.ts';
import { strongest } from './sayings.ts';
import type { Hero, Intent, World } from './types.ts';
import { reelOf } from './unravel.ts';
import { DOOR, ROOM, STOOL, inTown, toTown, townYaw } from './valley.ts';
import { flat, yawTo } from './vec.ts';
import * as W from './words/visit.ts';

export interface Visit {
  /** Nobody in yet; having it mended; having a think about the end of a thread; having been asked; having breakfast. */
  part: 'waits' | 'sat' | 'thread' | 'offer' | 'eat';
  hero: number;
  t: number;
  /** How many of the things that get done at that table have been done. */
  n: number;
  /** Which of the mornings it is, for whoever has to think of something to say on all of them. */
  day: number;
  /** She has got up again, and hasn't gone far enough away to have changed her mind. */
  up: boolean;
  /** When she was given it back, to have a look at. */
  done: number | null;
  once: string[];
}

/** How far across the table it has to be pushed, and when there is any point in picking up a spoon. */
export const PUSHED = 0.2;
export const TUCKS_IN = 1.45;
/** Where that leaves it. */
export const BOWL = { ...inTown(7.96 - PUSHED, 1.22), up: 0.728 };

/** Over the fire, with her back to the door. */
const HOB = { ...inTown(8.42, -0.82), yaw: townYaw(Math.PI), seat: 0 };
export const SITS = inTown(STOOL.u, STOOL.v);
/** On her left, where the light is. */
const ELBOW = inTown(STOOL.u + 0.1, STOOL.v - 0.7);
const OFF = inTown(6.92, 0.36);
const STEP = inTown(DOOR.u - 0.12, DOOR.v);

const nth = <T>(list: readonly T[], n: number): T => list[n % list.length] as T;
const inside = (p: { x: number; z: number }): boolean => {
  const { u, v } = toTown(p.x, p.z);
  return u > ROOM.u0 && u < ROOM.u1 && v > ROOM.v0 && v < ROOM.v1;
};

/** Whether there is anybody about this morning that she has had breakfast with. */
export const expected = (world: World): boolean => world.heroes.some((h) => knows(world, h, soul(world, 'lovage')));
/** How many mornings she has had the porridge on for them, before this one. */
export function mornings(world: World, h: Hero): number {
  const c = world.country as Country;
  const known = c.life.find((l) => l.hero === h.id)?.known.filter((k) => k.town === 'Slubwater').length ?? 0;
  return Math.max(0, known - 1 - (c.town.turned.includes(h.id) ? 1 : 0));
}

/** She doesn't stand about at gates. */
export function atHome(world: World): void {
  put(soul(world, 'lovage'), HOB);
}

/** One step of it. True when breakfast is over, and so is the morning. */
export function stepVisit(world: World, intents: readonly Intent[], dt: number): boolean {
  const c = world.country as Country;
  const lovage = soul(world, 'lovage');
  // She has had to go out with it to somebody else.
  if (world.phase !== 'town' || c.town.porridge.mode !== 'no') return false;
  const mine = world.heroes.filter((h) => knows(world, h, lovage));
  if (mine.length === 0) return false;
  const v = (c.town.visit ??= { part: 'waits', hero: (mine[0] as Hero).id, t: 0, n: 0, day: mornings(world, mine[0] as Hero), up: false, done: null, once: [] });
  const once = (k: string): boolean => !v.once.includes(k) && v.once.push(k) > 0;
  const tell = (text: string): void => {
    lovage.hush = 0;
    say(world, lovage.id, text, 'talk');
  };
  const part = (p: Visit['part']): void => {
    v.part = p;
    v.t = 0;
  };
  const round = (): void => send(lovage, ELBOW.x, ELBOW.z, 'mend', townYaw(0), 1.35);
  const back = (): void => {
    lovage.has = null;
    send(lovage, HOB.x, HOB.z, 'stand', HOB.yaw, 1.2);
  };

  if (v.part === 'waits') {
    const h = mine.reduce((a, b) => (flat(b.pos, lovage.pos) < flat(a.pos, lovage.pos) ? b : a));
    const d = flat(h.pos, SITS);
    if (d > 1.5) v.up = false;
    lovage.eyes = flat(h.pos, lovage.pos) < 5.5 ? h.pos : null;
    if (!inside(h.pos)) {
      if (flat(h.pos, STEP) < 4.2 && lovage.hush <= 0 && !c.town.becoming && once('calls')) tell(nth(W.CALLS, v.day));
      return false;
    }
    if (once('enters')) tell(nth(W.ENTERS, v.day));
    if (h.state !== 'move' || !h.grounded || h.pull || v.up || d > 1 || (Math.hypot(h.vel.x, h.vel.z) > 0.6 && d > 0.5)) return false;
    v.hero = h.id;
    h.state = 'sit';
    h.st = 0;
    h.vel.x = h.vel.z = 0;
    h.pos = { x: SITS.x, y: world.ground(SITS.x, SITS.z), z: SITS.z };
    h.yaw = townYaw(Math.PI / 2);
    emit(world, { type: 'sit', hero: h.id });
    const beats = nth(W.AT_THE_TABLE, v.day);
    if (v.n < beats.length) {
      part('sat');
      // From wherever they had got to.
      if (v.n > 0) {
        v.t = (beats[v.n] as W.Stitch).at - 1.4;
        round();
      }
    } else part(v.once.includes('thread') || !h.shed ? 'eat' : 'thread');
    return false;
  }

  const h = world.heroes[v.hero] as Hero;
  lovage.eyes = h.pos;
  if (h.state !== 'sit') {
    // Up, and off. It will keep.
    if (c.offer?.who === lovage.id) c.offer = null;
    v.up = true;
    part('waits');
    back();
    return false;
  }
  if (h.pull) return false;
  const i = intents[h.id] as Intent;
  const hurry = v.part === 'sat' && v.t > 1 && (i.strike || i.jump || i.ring) ? 2.4 : 1;
  const before = v.t;
  v.t += dt * hurry;
  const at = (s: number): boolean => before < s && v.t >= s;

  // She has been to the end of one, whoever said to. That is what the scissors are for.
  if (c.saw?.hero === h.id) {
    c.saw = null;
    const thing = strongest(c.life.find((l) => l.hero === h.id)?.known.at(-1)?.said ?? [])[0]?.thing;
    v.once.push('thread');
    if (thing && v.part !== 'offer' && offers(world, h, lovage, thing)) {
      part('offer');
      round();
      return false;
    }
  }

  switch (v.part) {
    case 'sat': {
      const beats = nth(W.AT_THE_TABLE, v.day);
      for (let b = beats[v.n]; b && v.t >= b.at; b = beats[v.n]) {
        v.n++;
        if (b.act === 'round') round();
        else if (b.act === 'done') {
          v.done = v.t;
          meets(world, h, lovage, 'darned');
          // And stands off, in the light from the door, to see what she thinks of it.
          send(lovage, OFF.x, OFF.z, 'stand', yawTo(OFF, h.pos), 1.1);
        }
        if (b.text) tell(b.text);
      }
      if (v.n < beats.length) break;
      const reel = h.shed && reelOf(c.life.find((l) => l.hero === h.id), wears(world.past));
      part(reel && !v.once.includes('thread') ? 'thread' : 'eat');
      break;
    }
    case 'thread':
      if (at(0.3)) tell(nth(W.NOT_MINE, v.day));
      // It's no good going on at anybody.
      if (v.t < 9.5) break;
      tell(nth(W.LEFT_IT, v.day));
      v.once.push('thread');
      part('eat');
      v.t = -2.4;
      break;
    case 'offer': {
      const o = c.offer;
      if (!o) {
        part('eat');
        break;
      }
      if (!lovage.to && lovage.act !== 'offer' && o.answer === null) {
        [lovage.act, lovage.st, lovage.has] = ['offer', 0, 'scissors'];
        lovage.yaw = yawTo(lovage.pos, h.pos);
      }
      if (at(0.5)) tell(W.SHALL_I[o.thing]);
      if (v.t > 3.1 && o.answer === null && !c.life.some((l) => l.cut.length > 0) && once('mind')) tell(W.WONT_GO_BACK);
      if (o.answer !== null && once('answered')) {
        v.t = 100;
        if (o.answer === 'yes') [lovage.act, lovage.st] = ['mend', 0];
        else lovage.has = null;
      }
      if (v.t < 100) break;
      if (before <= 100.5 && v.t > 100.5) tell(nth(o.answer === 'yes' ? W.SNIPPED : W.NOT_SNIPPED, v.day));
      if (v.t < 103.6) break;
      c.offer = null;
      part('eat');
      break;
    }
    case 'eat':
      if (at(0.1)) [lovage.act, lovage.st] = ['offer', 0];
      if (at(0.9)) tell(nth(W.EAT_UP, v.day));
      if (at(2.1)) back();
      if (at(8.5)) return true;
      break;
  }
  return false;
}
