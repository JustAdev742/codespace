// Courage, and losing it. Nobody dies in this field. They run, and then they talk.

import { JOSTLED, ROUT, SILENCED, THINNING, take } from './lines.ts';
import type { Hero, Person, SimEvent, World } from './types.ts';
import { clamp, flat } from './vec.ts';
import { retold } from './words/again.ts';

export const emit = (world: World, e: SimEvent): void => void world.events.push(e);

export const setState = (p: Person, state: Person['state'], hold = 0): void => {
  p.state = state;
  p.st = 0;
  p.hold = hold;
  p.landed = false;
  p.behind = null;
};

/** Lets go of whatever it was. It will have to be come back for. */
export function fumble(p: Person): void {
  if (!p.armed) return;
  p.armed = false;
  p.lost = { x: p.pos.x, z: p.pos.z };
}

/** Twelve people finding something out at once is a noise. Few enough of them to follow say anything you could write down. */
export function aloud(world: World, apart: number, speak: () => void): void {
  if (world.t < world.nextWord) return;
  world.nextWord = world.t + apart;
  speak();
}

export function say(world: World, who: number, line: string | null, how: 'shout' | 'talk' | 'mutter' | 'sing' = 'talk', as?: number): void {
  if (!line) return;
  const text = retold(world, line);
  emit(world, { type: 'say', who, text, how, ...(as === undefined ? {} : { as }), ...(text === line ? {} : { was: line }) });
  const p = world.people.find((q) => q.id === who) ?? (world.first?.souls ?? world.country?.souls)?.find((q) => q.id === who);
  if (p) p.hush = 2.2 + text.length * 0.03;
}

/** Recruits still in it. */
export const standing = (world: World): Person[] =>
  world.people.filter((p) => p.kind === 'recruit' && p.state !== 'flee' && p.state !== 'gone' && p.state !== 'released' && p.state !== 'cold' && p.state !== 'puffed' && p.state !== 'sat');

const FINISHED = new Set<Person['state']>(['flee', 'gone', 'released', 'cold', 'beaten', 'leave', 'puffed', 'sat']);
export const outOfIt = (p: Person): boolean => FINISHED.has(p.state);

/** How much of their courage a crowd this size can lend each other. */
export const courage = (left: number): number => 0.36 + 0.64 * Math.min(1, left / 9);

export function rout(world: World, p: Person, hero: Hero): void {
  // Somebody has to be left to tell it, however many of them come down in the same moment.
  if (standing(world).length <= 1) {
    p.nerve = 0.3;
    return;
  }
  setState(p, 'flee');
  p.armed = false;
  p.belief = null;
  p.errand = null;
  const left = standing(world).length;
  emit(world, { type: 'rout', who: p.id, hero: hero.id, left });
  say(world, p.id, take(world, ROUT, p.id), 'shout');
  const deed = world.record.at(-1);
  if (deed && hero.cry && deed.hero === hero.id) deed.routed++;
  // Running is catching, and nobody is as brave with five friends as with eleven.
  for (const q of standing(world)) {
    if (flat(q.pos, p.pos) < 7) q.nerve = Math.max(0.12, q.nerve - 0.045);
    q.nerve = Math.min(q.nerve, q.bold * courage(left));
  }
  if (left > 1 && world.rng.chance(0.3)) {
    const other = world.rng.pick(standing(world));
    if (!other.belief && other.hush <= 0) say(world, other.id, take(world, THINNING, other.id), 'mutter');
  }
}

/** When the evening starts to feel long, and how long after that they are twice as easily frightened. */
const LATE = 43;
const WEARY = 24;

/**
 * How much of a fright gets through. There is a lot of courage in twelve people and not much in any three of them;
 * the longer it goes on, the less fourpence looks like; and by the third thing she has been, nobody is sure what is next.
 */
const through = (world: World): number =>
  clamp(1.14 - 0.037 * standing(world).length, 0.5, 1.2) *
  (0.76 + 0.24 * Math.min(1, world.t / LATE) + Math.max(0, (world.t - LATE) / WEARY)) *
  (1 + 0.4 * Math.max(0, world.cries - 2));

/** Takes some of a recruit's courage. When it is all gone they run, unless they are the only one left. */
export function scare(world: World, p: Person, amount: number, hero: Hero): void {
  // There is nowhere for a queue to run to. They would lose their places.
  if (p.kind === 'herald' || outOfIt(p) || world.upland) return;
  p.nerve -= amount * through(world);
  if (p.nerve > 0) return;
  if (world.phase === 'last') return;
  if (p.state === 'tossed') return; // They run once they have landed.
  rout(world, p, hero);
}

export function knock(p: Person, x: number, z: number, speed: number, how: 'stagger' | 'down' | 'toss', up = 0): void {
  if (outOfIt(p)) return;
  p.vel.x = x * speed;
  p.vel.z = z * speed;
  if (how === 'toss') {
    p.vel.y = up;
    setState(p, 'tossed');
  } else if (p.state !== 'tossed') {
    setState(p, how, how === 'down' ? 1.25 : 0.42);
  }
}

export function silence(world: World, p: Person): void {
  p.knocks++;
  p.armed = false;
  setState(p, 'silenced', 7.5);
  emit(world, { type: 'herald', act: 'silenced' });
  say(world, p.id, SILENCED[(p.knocks - 1) % SILENCED.length] ?? null, 'shout');
}

/** An ordinary blow from an ordinary person with a heavy piece of iron. */
export function strike(world: World, h: Hero, p: Person, heavy: boolean): void {
  const dx = p.pos.x - h.pos.x;
  const dz = p.pos.z - h.pos.z;
  const d = Math.hypot(dx, dz) || 1;
  const stop = heavy ? 0.1 : 0.06;
  h.freeze = Math.max(h.freeze, stop);
  p.freeze = stop;
  emit(world, { type: 'hit', hero: h.id, who: p.id, heavy, x: p.pos.x, y: p.pos.y + 1.05, z: p.pos.z });
  if (p.kind === 'herald') {
    if (p.state !== 'silenced') silence(world, p);
    p.vel.x = (dx / d) * 4;
    p.vel.z = (dz / d) * 4;
    return;
  }
  // Without the Tongue it is only a slap.
  const weight = h.tongue ? 0.35 : 1;
  knock(p, dx / d, dz / d, (heavy ? 6.4 : 4.2) * (0.5 + weight / 2), heavy ? 'down' : 'stagger');
  scare(world, p, (heavy ? 0.24 : 0.13) * weight, h);
}

/** One recruit catching another with the wrong end of something. */
export function jostle(world: World, victim: Person, by: Person): void {
  if (victim.kind === 'herald' || outOfIt(victim) || victim.state === 'down' || victim.state === 'tossed') return;
  const dx = victim.pos.x - by.pos.x;
  const dz = victim.pos.z - by.pos.z;
  const d = Math.hypot(dx, dz) || 1;
  knock(victim, dx / d, dz / d, 3.4, 'down');
  victim.nerve = Math.max(0.1, victim.nerve - 0.1);
  emit(world, { type: 'jostle', who: victim.id, by: by.id });
  if (world.rng.chance(0.7)) say(world, victim.id, take(world, JOSTLED, victim.id), 'shout');
}
