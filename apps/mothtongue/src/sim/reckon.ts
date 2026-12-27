// The last of it, whichever part of it she is in: what is going on, who is about to say what, and the one other thing
// in it that is as big as everybody says.

import type { Company } from './chair.ts';
import type { Cost, Piece } from './cost.ts';
import type { Reaction } from './fire.ts';
import type { Village } from './linen.ts';
import { emit, say } from './harm.ts';
import { idOf, type AnyKey } from './souls.ts';
import type { Hero, World } from './types.ts';
import type { Vec3 } from './vec.ts';
import { retold } from './words/again.ts';

/** Whoever else is being her is always the same number, whoever it is. */
export const RIVAL = 2;
/** And that is what it answers to, when it is the one talking. */
export const IT = -1 - RIVAL;

export type Loud = 'shout' | 'talk' | 'mutter' | 'sing';
export interface Later { at: number; who: number; text: string; how: Loud; as?: number }

/** All that thread, stood up. */
export interface It {
  act: 'stands' | 'looks' | 'stoops' | 'lifts' | 'over' | 'falls' | 'small' | 'asks' | 'walks' | 'goes';
  t: number;
  /** How many of her high it is, and how many it is on its way to being. */
  tall: number;
  to: number;
  /** What it is looking at, and how much it minds. */
  eyes: Vec3;
  mind: number;
  /** How far down it has bent, and where it would like its right hand to be, if it would like it to be anywhere. */
  bend: number;
  hand: Vec3 | null;
  /** Whose hood it has got hold of. */
  holds: number | null;
}

/** Somebody who was there, going over it. */
export interface Visit {
  piece: Piece;
  part: 'telling' | 'again' | 'seen' | 'aside' | 'aloud' | 'after';
  who: number;
  /** Who has paid. */
  paid: AnyKey[];
  /** Where they saw it from, and where she was. */
  seat: { x: number; z: number };
  at: Vec3;
  yaw: number;
  n: number;
  /** What she is holding still in front of, or picking up. */
  thing: string;
  still: number;
}

export interface Reckoning {
  kept: Cost;
  scene: 'city' | 'back' | 'chair' | 'linen';
  part: string;
  /** Seconds in the part, by the clock and not by her. */
  t: number;
  n: number;
  later: Later[];
  once: string[];
  quiet: number;
  it: It | null;
  visit: Visit | null;
  company: Company | null;
  hands: Village | null;
  /** Puts whoever is going to ask her where they ask it. */
  ahead?: () => void;
  /** Rings at nothing, since anybody last said so; and how long somebody has been stood in one place. */
  rings: number;
  still: number;
  /** Which of the frames she is at, and how long she has had hold of the end of it. */
  frame: number | null;
  pull: number;
  /** When each of them may next be walked into. */
  bumped: Record<number, number>;
  /** What was called out has been said already, however many times it was. */
  used: Record<string, number>;
  /** It is time to be somewhere else: where. */
  gone: boolean;
}

export const freshReckoning = (kept: Cost, scene: Reckoning['scene'], part: string): Reckoning => ({
  kept, scene, part, t: 0, n: 0, later: [], once: [], quiet: 0, it: null, visit: null, company: null, hands: null,
  rings: 0, still: 0, frame: null, pull: 0, bumped: {}, used: {}, gone: false,
});

/** Somewhere to be, and what somebody would do there who had understood what was wanted. */
export interface Todo { at: { x: number; z: number; y?: number }; do: 'go' | 'ring' | 'glimpse' | 'wait'; lean?: Reaction }
/** What sort of somebody it is, wherever there are two things they could do. */
export interface Wants {
  /** Whether it gets to stay. */
  stays?: boolean;
  /** Which of them to have sewn on for good. */
  fast?: string | null;
  /** How much of it to keep, at the end. */
  keeps?: 'all' | 'none' | readonly string[];
}

export const costOf = (world: World): Reckoning => world.cost as Reckoning;
export const whoIs = (key: AnyKey | 'it'): number => (key === 'it' ? IT : idOf(key));

export function speak(world: World, who: number, line: string, how: Loud = 'talk', as?: number): void {
  const c = costOf(world);
  // If it takes longer to say than it used to, whoever is next waits till they have done.
  const text = retold(world, line);
  for (const l of c.later) l.at += Math.max(0, long(text) - long(line));
  say(world, who, line, how, as);
  c.quiet = 1.1 + text.length * 0.042;
}
export const soon = (world: World, wait: number, who: number, text: string, how: Loud = 'talk', as?: number): void => void costOf(world).later.push({ at: world.t + wait, who, text, how, as });

/** How long anybody takes to say it, with time for somebody to have heard it. */
export const long = (text: string): number => 1.05 + 0.05 * text.length;
/** Some people having a conversation, from so long from now: how long it is until they have had it. */
export function script(world: World, lines: readonly (readonly [who: AnyKey | 'it', text: string, wait?: number])[], from = 0): number {
  let t = from;
  for (const [who, text, wait = 0.35] of lines) {
    t += wait;
    soon(world, t, whoIs(who), text);
    t += long(text);
  }
  return t;
}

export function chatter(world: World, dt: number): void {
  const c = costOf(world);
  c.quiet = Math.max(0, c.quiet - dt);
  for (const l of [...c.later]) {
    if (world.t < l.at) continue;
    c.later.splice(c.later.indexOf(l), 1);
    speak(world, l.who, l.text, l.how, l.as);
  }
}

export function onto(world: World, part: string): void {
  const c = costOf(world);
  c.part = part;
  c.t = c.n = 0;
  c.still = 0;
  emit(world, { type: 'cost', act: 'part', part });
}
/** Whether that has been said, or done, or thought of; and from now on it has. */
export function first(world: World, what: string): boolean {
  const { once } = costOf(world);
  if (once.includes(what)) return false;
  once.push(what);
  return true;
}
/** The next of them, and then round again. */
export function next<T>(world: World, what: string, pool: readonly T[]): T {
  const c = costOf(world);
  const n = c.used[what] ?? 0;
  c.used[what] = n + 1;
  return pool[n % pool.length] as T;
}

export function holdHer(h: Hero): void {
  h.state = 'held';
  h.st = 0;
  h.ring = null;
  h.vel.x = h.vel.z = 0;
}
export function letHer(h: Hero): void {
  if (h.state !== 'held' && h.state !== 'dangle') return;
  h.state = 'move';
  h.st = 0;
}
