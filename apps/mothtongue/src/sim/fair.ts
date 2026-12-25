// Low Carding, on a market day. She has walked over a hill in the night to a town where nobody has met her, and they
// are all in the square with their backs to the gate, looking at her.
//
// There is one crowd and there are two of her. Each of the ten believes whichever of them they believed last; the horns
// go by how many. It is the same Cry as it ever was, with the same marks to stand on: only this time somebody else has
// learned where they are.

import { take } from './lines.ts';
import { endCry } from './belief.ts';
import { makeHero, makePerson } from './bonfire.ts';
import { put, send, soul, stepSoul, type Country } from './country.ts';
import { AFTER, AISLE, MARKS, SEATS, SITS, STAGE, STANDS, STEPS, onStage, postAt, propsOfFair } from './fairground.ts';
import { meets, SLIDES, stillSaid } from './firsthand.ts';
import { HANGING_OFF, ONLY_JUST_MET } from './words/visit.ts';
import { emit, outOfIt, say, setState } from './harm.ts';
import { stepHero } from './hero.ts';
import { tieKnots } from './knots.ts';
import { facing, freshLark, thinks, type Lark } from './lark.ts';
import { taleOfTheFerry } from './legend.ts';
import { standAbout } from './crowd.ts';
import { nameFor, strongest } from './sayings.ts';
import { HOME, idOf, makeSoul, type HillKey } from './souls.ts';
import { arrive, missing, type Saying, type ThingId } from './tale.ts';
import type { Blow, CryId, Hero, Intent, Person, World } from './types.ts';
import { GATE, SQUARE, inTown, toTown, townYaw } from './valley.ts';
import { DT } from './types.ts';
import { clamp, flat, turn, wrap, yawTo, type Vec3 } from './vec.ts';
import * as W from './words/fair.ts';

export const TOWN = 'Low Carding';
/** What Lark is, among the heroes; and among everybody else. */
export const RIVAL = 2;
export const LARK = idOf('lark');

export interface Fair {
  part: 'road' | 'in' | 'aisle' | 'show' | 'won' | 'after' | 'talk' | 'walk' | 'end';
  /** Seconds in the part, and what was next to be said in it. */
  t: number;
  n: number;
  /** Everything about her but the one thing, whichever of them it is about. */
  sewing: { hero: number; s: Saying }[];
  shade: number;
  done: number;
  /** The one thing. There is a pair of them, and there is only one pair. */
  head: Saying;
  crossed: boolean;
  /** Which of the ten have looked round, and when. */
  looked: Record<number, number>;
  /** Whom each of them believes: her, or the other one, or they have stopped being sure. */
  side: Record<number, -1 | 0 | 1>;
  /** How long somebody has had nearly all of them. */
  held: { who: 0 | 1 | null; t: number };
  won: 0 | 1 | null;
  /** The last one that anybody shouted anything about. */
  last: 0 | 1;
  lark: Lark;
  plays: number;
  nextPlay: number;
  quiet: number;
  later: { at: number; who: number; text: string; how: 'shout' | 'talk' | 'mutter' }[];
  once: string[];
  /** So many have moved since this was last shouted, and what each of them last heard. */
  came: { since: number; n: number };
  heard: Record<number, number>;
  /** When each of the things there is to be was last been. This is a place that forgets. */
  seen: Partial<Record<CryId, number>>;
  /** Blows with nothing behind them, since anybody last liked anything. */
  rude: number;
  bored: number;
  off: [her: number, them: number];
  /** So far with nobody looking. */
  moved: number;
  from: { x: number; z: number } | null;
  trail: { x: number; y: number; z: number; yaw: number; v: number }[];
}

const BAR = 1.5;
/** The sun was up before anybody. It comes through the gap in the wall as she goes up the middle; and over the top of it, on somebody, when it is all settled. */
const SUN: Record<Fair['part'], number> = { road: 0.74, in: 0.82, aisle: 0.88, show: 0.94, won: 1, after: 2.7, talk: 2.9, walk: 3, end: 3.1 };
const RISES: Partial<Record<Fair['part'], number>> = { road: 0.018, in: 0.008, aisle: 0.03, show: 0.003, won: 0.016, after: 0.13, talk: 0.03 };
function sunrise(world: World, dt: number): void {
  const c = country(world);
  const f = fairOf(world);
  // While somebody is bowing, nobody is watching the sun.
  const bows = f.part === 'won' && f.t > WHEN.bows;
  c.day += clamp((bows ? 1.7 : SUN[f.part]) - c.day, 0, (bows ? 0.14 : (RISES[f.part] ?? 0.008)) * dt);
}
const country = (world: World): Country => world.country as Country;
const fairOf = (world: World): Fair => world.fair as Fair;
const nth = <T>(pool: readonly T[], n: number): T => pool[((n % pool.length) + pool.length) % pool.length] as T;
/** Two of the ten to begin with, and three who don't know. The other one has been here since Tuesday. */
const HERS_FIRST = [2, 4];
const DONT_KNOW = [8, 5, 0];
/** How many think again each time. Nobody comes all the way over at once: first they aren't sure. */
export const SWAYS = 3;
/** And how long it is before they could take in anything else. */
const TAKES_IN = 8.2;
/** Ten for her and none for anybody else is ten. This much of it, for so long, and it is settled; or whoever has the most of them, once they are getting cold. */
const MOST = 9;
const FOR = 1.4;
export const LONGEST = 80;
/** And they have forgotten all about it again by now. It is that sort of valley. */
const FORGETS = 21;

export const hers = (f: Fair): number => Object.values(f.side).filter((s) => s === 1).length;
/** All of them put together: ten, and it is her; ten the other way, and it isn't. */
export const lead = (f: Fair): number => Object.values(f.side).reduce((a: number, s) => a + s, 0);
/** And as a share of a pair of horns. */
export const shareOf = (f: Fair): number => (lead(f) + 10) / 20;

/** Whom one of the ten is looking at as if there were nobody else like her: a hero's number, or nobody. */
export function swornTo(world: World, p: Person): number | null {
  const f = world.fair;
  if (!f || !world.rival || p.state === 'gone') return null;
  if (p.belief) return p.belief.hero;
  // Until they have looked round, there is only the one.
  if (f.part === 'road' || (f.part === 'in' && f.t < (f.looked[p.id] ?? Infinity))) return RIVAL;
  const s = f.side[p.id] ?? 0;
  if (f.part === 'in' && !f.crossed) return s < 0 ? RIVAL : null;
  return s > 0 ? 0 : s < 0 ? RIVAL : null;
}

// ---------------------------------------------------------------- before she gets there

/** It has been going on since breakfast. */
export function openFair(world: World): Fair {
  const c = country(world);
  const up = world.upland;
  for (const p of world.people) {
    const seat = SEATS[p.id];
    if (!seat) continue;
    const at = inTown(...seat);
    Object.assign(p, makePerson(p.id, 'recruit', at.x, at.z), { armed: false, settle: 99, yaw: townYaw(Math.PI) });
    p.pos = { ...at, y: world.ground(at.x, at.z) };
  }
  for (const k of ['tether', 'flint', 'hale', 'nettle', 'rushen', 'colley', 'hask', 'ivy'] as const) stand(world, k);
  let l = c.souls.find((s) => s.key === 'lark');
  if (!l) c.souls.push((l = makeSoul('lark', { ...inTown(0, -11), yaw: townYaw(0), seat: 0 })));
  l.act = 'gone';
  const r = makeHero(RIVAL, 0, 0, townYaw(0));
  const at = inTown(1.2, STAGE.v0 - 1.6);
  r.pos = { ...at, y: world.ground(at.x, at.z) };
  world.rival = r;
  // Whatever anybody says about her head, there is somebody else here with the same said about theirs.
  const mine = stillSaid(c.life[0], arrive(c.tales[0] ?? taleOfTheFerry(0), TOWN)).find((s) => s.part === 'head');
  const old = arrive(taleOfTheFerry(0), TOWN)[0] as Saying;
  // They overslept, the two of them. It is light enough to see where the ground is.
  c.day = Math.max(c.day, 0.66);
  if (up) up.quiet = 0;
  return {
    part: 'road', t: 0, n: 0, sewing: [], shade: 0, done: 0, head: mine && mine.thing !== 'twin' ? mine : old, crossed: false, looked: {},
    side: Object.fromEntries(world.people.map((p) => [p.id, HERS_FIRST.includes(p.id) ? 1 : DONT_KNOW.includes(p.id) ? 0 : -1])),
    held: { who: null, t: 0 }, won: null, last: 1, lark: freshLark(), plays: 0, nextPlay: 0, quiet: 0, later: [], once: [], heard: {}, came: { since: -1, n: 0 }, seen: {}, rude: 0, bored: 0, off: [0, 0], moved: 0, from: null, trail: [],
  };
}

function stand(world: World, k: HillKey): void {
  const at = STANDS[k];
  if (!at) return;
  const c = country(world);
  let s = c.souls.find((q) => q.key === k);
  if (!s) c.souls.push((s = makeSoul(k, postAt(at))));
  put(s, postAt(at));
  s.pos.y = world.ground(s.pos.x, s.pos.z);
  s.eyes = null;
  s.busy = 0;
}

const speak = (world: World, id: number, text: string | null, how: 'shout' | 'talk' | 'mutter' = 'talk'): void => {
  if (text === null) return;
  say(world, id, text, how);
  fairOf(world).quiet = 1.1 + text.length * 0.04;
};
const soon = (world: World, wait: number, who: number, text: string | null, how: 'shout' | 'talk' | 'mutter' = 'talk'): void => void (text !== null && fairOf(world).later.push({ at: world.t + wait, who, text, how }));
const ONES: Record<string, number> = { maud: 0, perkin: 1, dunstan: 2, tobit: 3, ansel: 4, nan: 5, hob: 6, nob: 7, bram: 8, jessop: 9, nettle: idOf('nettle'), lark: LARK, flint: idOf('flint'), hale: idOf('hale') };
const one = (key: string): number => ONES[key] as number;

function chatter(world: World, dt: number): void {
  const f = fairOf(world);
  f.quiet = Math.max(0, f.quiet - dt);
  for (const l of [...f.later]) {
    if (world.t < l.at) continue;
    f.later.splice(f.later.indexOf(l), 1);
    speak(world, l.who, l.text, l.how);
  }
}

/** What they do with their arms while they say it. */
const AS: Record<ThingId, CryId> = {
  goat: 'horns', bull: 'horns', king: 'horns', arms: 'arms', grip: 'iron', hot: 'fire', fire: 'fire', wings: 'wings', church: 'giant',
  river: 'water', strides: 'wings', hooves: 'horns', giant: 'giant', crows: 'crows', unseen: 'ghost',
  twin: 'twin', turnip: 'fire', honest: 'iron', green: 'arms', gold: 'fire', pinch: 'arms', iron: 'iron', tail: 'horns', rain: 'water', ghost: 'ghost', frost: 'water', dance: 'wings', dead: 'ghost', night: 'crows', wolf: 'horns',
};
const POSES = 2.7;
/** Saying it, in front of everybody, every night but Sunday. It has never once worked. */
function perform(world: World, dt: number, on: boolean): void {
  const f = fairOf(world);
  const r = world.rival as Hero;
  if (on && world.t > f.nextPlay && r.state === 'move') {
    const told = strongest(arrive(country(world).tales[0] ?? taleOfTheFerry(0), TOWN)).map((s) => s.thing);
    const about = told.length > 0 ? told : [f.head.thing];
    // One of hers, and then something to be going on with.
    const k = f.plays++;
    const thing = about[(k >> 1) % about.length] as ThingId;
    const text = k % 2 === 0 ? take(world, [W.PLAYING[thing]], LARK) : take(world, W.PLAYED, LARK);
    speak(world, LARK, text, 'shout');
    r.state = 'ring';
    r.st = 0;
    r.ring = { phase: 'hold', t: 0, knot: null, to: null, from: { ...r.pos }, drift: 0 };
    r.yaw = townYaw(0.25 * Math.sin(k * 2.1));
    r.vel.x = r.vel.z = 0;
    emit(world, { type: 'pose', hero: RIVAL, cry: k % 2 === 0 ? AS[thing] : 'giant' });
    f.nextPlay = world.t + POSES + 2.4;
  }
  if (r.state === 'ring') {
    r.st += dt;
    if (r.st > POSES) {
      r.state = 'move';
      r.st = 0;
      r.ring = null;
    }
    return;
  }
  // Up a bit and back a bit. They can hear it all right at the back.
  const u = 1.6 * Math.sin(world.t * 0.5);
  const to = inTown(u, STAGE.v0 - 1.5);
  const d = flat(r.pos, to);
  const k = on && d > 0.2 ? 0.34 : 0;
  stepHero(world, r, { mx: (-(to.x - r.pos.x) / Math.max(d, 0.01)) * k, my: ((to.z - r.pos.z) / Math.max(d, 0.01)) * k, view: 0, jump: false, dodge: false, strike: false, ring: false, glimpse: false }, dt, DT);
  if (k === 0 || d < 0.6) r.yaw = turn(r.yaw, townYaw(0), 3 * dt);
}

/** Past whoever is counting, and in. */
function onTheWay(world: World): void {
  const f = fairOf(world);
  const c = country(world);
  const h = world.heroes.reduce((a, b) => (toTown(b.pos.x, b.pos.z).v < toTown(a.pos.x, a.pos.z).v ? b : a));
  if (c.far > HOME - 13 && !f.once.includes('set')) {
    f.once.push('set');
    // Whoever was round the fire has gone on ahead. They have things to sell.
    for (const k of ['quill', 'mab', 'fell', 'dag'] as const) stand(world, k);
    for (const k of ['yarrow', 'tup', 'ounce', 'bede'] as const) {
      const s = c.souls.find((q) => q.key === k);
      if (s) s.act = 'gone';
    }
  }
  const t = soul(world, 'tether');
  const d = flat(h.pos, t.pos);
  if (d < 14) t.eyes = d < 7 ? { x: h.pos.x, y: h.pos.y + 1.3, z: h.pos.z } : null;
  if (d < 13 && f.n < W.COUNTING.length && f.quiet <= 0) speak(world, t.id, W.COUNTING[f.n++] as string);
  if (d < 5.4 && !f.once.includes('count')) {
    f.once.push('count');
    f.n = 99;
    f.later = [];
    W.IN_ALREADY.forEach((text, i) => soon(world, 0.1 + i * 2.7, t.id, text));
  }
  const { u, v } = toTown(h.pos.x, h.pos.z);
  if (v > GATE.v - 0.4 || v < 0 || Math.abs(u) > 2) return;
  begin(world);
}

// ---------------------------------------------------------------- one horn each

/** When everything happens, once she is through it. `two` is when they have all looked round. */
export function hours(f: Fair): { first: number; each: number; two: number; horn: number; heavens: number; up: number; free: number } {
  const [first, each] = [2 * BAR, 2 * BAR];
  const two = first + f.sewing.length * each + 1.4;
  return { first, each, two, horn: two + 4.1, heavens: two + 10.6, up: two + 13, free: two + 17 };
}

function begin(world: World): void {
  const c = country(world);
  const f = fairOf(world);
  f.part = 'in';
  f.t = f.n = 0;
  f.later = [];
  world.phase = 'gate';
  world.phaseT = 0;
  emit(world, { type: 'gate', known: true });
  for (const h of world.heroes) {
    const tale = c.tales.find((t) => t.who === h.id) ?? c.tales[0] ?? taleOfTheFerry(h.id);
    const life = c.life.find((l) => l.hero === h.id);
    const said = strongest(stillSaid(life, arrive(tale, TOWN))).filter((s) => h.id !== 0 || s.part !== 'head');
    f.sewing.push(...said.map((s) => ({ hero: h.id, s })));
    h.said = [];
    h.state = 'held';
    h.st = 0;
    life?.known.push({ town: TOWN, name: nameFor(said), said, gaps: missing(tale) });
    // It got here in the night. This is as near as anybody can say to when.
    if (life && !life.tales.some((t) => t.id === tale.id)) life.tales.push(tale);
    c.town.turned.push(h.id);
  }
}

/** She comes in, and stops, because everybody is facing the other way. */
function comesIn(world: World, given: readonly Intent[], dt: number): void {
  const f = fairOf(world);
  const at_ = hours(f);
  // Anybody who has been somebody before may get on with it.
  const hurry = f.done > 0 && given.some((i) => i.strike || i.jump || i.ring) ? 2.4 : 1;
  const before = f.t - dt;
  f.t += dt * (hurry - 1);
  const at = (t: number): boolean => before < t && f.t >= t;
  world.heroes.forEach((h, i) => {
    const m = MARKS[i % MARKS.length] as (typeof MARKS)[number];
    const to = inTown(m.u, m.v);
    const d = flat(h.pos, to);
    const v = Math.min(2.1, d * 1.6);
    const a = yawTo(h.pos, to);
    h.vel.x = d > 0.12 ? Math.sin(a) * v : 0;
    h.vel.z = d > 0.12 ? Math.cos(a) * v : 0;
    if (d > 0.5 && f.t < at_.first) h.yaw = a;
    else h.yaw = turn(h.yaw, townYaw(Math.PI), 4 * dt);
  });
  const look = (id: number): void => void (f.looked[id] ??= f.t);
  if (at(0.7)) say(world, one('perkin'), W.ANOTHER[0] as string, 'mutter');
  if (at(2.0)) {
    say(world, one('dunstan'), W.ANOTHER[1] as string, 'mutter');
    look(one('dunstan'));
  }
  f.sewing.forEach(({ hero, s }, n) => {
    const t = at_.first + n * at_.each;
    if (at(t)) {
      f.shade++;
      emit(world, { type: 'shade', hero, part: s.part, thing: s.thing });
      look(nth([1, 5, 3, 4, 9, 6], n));
      look(nth([8, 0, 7], n));
    }
    if (at(t + 1)) {
      f.done++;
      (world.heroes[hero] as Hero).said.push(s);
      emit(world, { type: 'become', hero, part: s.part, thing: s.thing, n, of: f.sewing.length });
    }
    if (at(t + 1.45)) say(world, nth([1, 5, 3, 4, 9, 6], n), W.SPOTTED[s.thing], 'talk');
  });
  if (at(at_.two - 0.5)) {
    for (const p of world.people) look(p.id);
    // There is somebody else up there who has just noticed nobody is looking at them.
    const r = world.rival as Hero;
    Object.assign(r, { state: 'held', st: 0, ring: null });
    r.vel.x = r.vel.z = 0;
  }
  W.TWO.forEach(([who, text], i) => {
    if (at(at_.two + ([0, 2.1, 5.2, 6.8, 8.7][i] as number))) speak(world, one(who), f.head.thing === 'king' && i === 2 ? W.HALF_A_CROWN : text, i === 0 ? 'shout' : 'talk');
  });
  if (at(at_.horn - 1)) emit(world, { type: 'shade', hero: 0, part: 'head', thing: f.head.thing });
  if (at(at_.horn)) {
    // One of theirs comes undone, and goes over everybody's heads.
    f.crossed = true;
    emit(world, { type: 'duel', act: 'horn', hero: 0 });
  }
  if (at(at_.heavens)) speak(world, LARK, W.OH_HEAVENS, 'mutter');
  if (at(at_.up)) speak(world, LARK, W.COME_UP, 'shout');
  if (f.t < at_.free) return;
  f.part = 'aisle';
  f.t = f.n = 0;
  world.phase = 'stage';
  world.phaseT = 0;
  // There is a crowd again, and something to stand in front of.
  country(world).open = false;
  world.props = propsOfFair();
  world.nextKnots = 0;
  for (const h of [...world.heroes, world.rival as Hero]) {
    h.state = 'move';
    h.st = 0;
  }
  emit(world, { type: 'duel', act: 'aisle' });
}

// ---------------------------------------------------------------- the ten of them

function seatOf(world: World, p: Person): { x: number; z: number } {
  const f = fairOf(world);
  if (f.part === 'after' || f.part === 'talk' || f.part === 'walk' || f.part === 'end') return inTown(...(AFTER[p.id] ?? [0, 0]));
  const [u, v] = SEATS[p.id] ?? [0, 0];
  // Room for one, down the middle.
  const by = f.part === 'aisle' || f.part === 'show' ? Math.sign(u) * Math.max(Math.abs(u), AISLE + 0.75) : u;
  return inTown(by, v);
}

function lookingAt(world: World, p: Person): Vec3 | { x: number; z: number } {
  const f = fairOf(world);
  const h = world.heroes[0] as Hero;
  const r = world.rival;
  if (!r) return AFTER[p.id] ? inTown(AFTER[p.id]![0] * 0.4, AFTER[p.id]![1] - 1.5) : h.pos;
  const both = (k: number): Hero => (k % 2 === 0 ? h : r);
  switch (f.part) {
    case 'in':
      if (f.t < (f.looked[p.id] ?? Infinity)) return r.pos;
      // The one, and the other, and back again.
      return f.crossed ? both(Math.floor(f.t * 0.75 + p.id * 0.37)).pos : h.pos;
    case 'aisle':
      return h.pos;
    case 'show': {
      const posing = [...world.heroes, r].find((q) => q.state === 'ring');
      if (posing) return posing.pos;
      return Math.sin(world.t * 0.9 + p.id * 1.7) > 0.82 ? both(p.id + Math.floor(world.t)).pos : f.side[p.id] === 0 ? both(Math.floor(world.t * 0.7 + p.id * 0.61)).pos : f.side[p.id] === -1 ? r.pos : h.pos;
    }
    case 'won':
      return f.won === 1 ? r.pos : h.pos;
    default:
      return r.pos;
  }
}

function crowd(world: World, dt: number): void {
  for (const p of world.people) {
    if (p.state === 'gone' || p.state === 'lent') continue;
    const at = lookingAt(world, p);
    p.target = world.rival && at === world.rival.pos ? RIVAL : 0;
    standAbout(world, p, seatOf(world, p), at, dt);
  }
}

/** One of them thinks again. */
function sway(world: World, p: Person, to: 0 | 1): void {
  const f = fairOf(world);
  const was = f.side[p.id] ?? 0;
  const now = clamp(was + (to === 0 ? 1 : -1), -1, 1) as -1 | 0 | 1;
  if (now === was) return;
  f.side[p.id] = now;
  emit(world, { type: 'duel', act: 'sway', hero: to === 0 ? 0 : RIVAL, who: p.id, n: now });
}
/** Whoever is least sure of whichever of them that is. */
function lose(world: World, from: 0 | 1, near: Vec3): Person | null {
  const f = fairOf(world);
  const theirs = from === 0 ? 1 : -1;
  const p = world.people.filter((q) => f.side[q.id] === theirs && !outOfIt(q)).sort((a, b) => flat(b.pos, near) - flat(a.pos, near))[0];
  if (!p) return null;
  p.belief = null;
  sway(world, p, from === 0 ? 1 : 0);
  return p;
}

// ---------------------------------------------------------------- hitting somebody who is only being you

export function foesOf(world: World, h: Hero): Hero[] {
  if (world.fair?.part !== 'show' || !world.rival) return [];
  return h.id === RIVAL ? world.heroes : [world.rival];
}
/** Over somebody goes. Nobody is hurt; they are both only actors at this. */
function knocked(world: World, who: Hero, by: Hero, hard: boolean): void {
  const f = fairOf(world);
  if (who.safe > 0 || who.state === 'held') return;
  const posing = who.state === 'ring';
  const a = yawTo(by.pos, who.pos);
  const go = hard ? 8.2 : 5;
  who.ring = null;
  who.ringWait = 0.7;
  who.vel = { x: Math.sin(a) * go, y: hard ? 3.4 : 0, z: Math.cos(a) * go };
  if (hard) who.grounded = false;
  who.state = 'stagger';
  who.st = 0;
  who.combo = 0;
  who.safe = 1.1;
  who.freeze = by.freeze = 0.08;
  const them = who.id === RIVAL;
  emit(world, { type: 'duel', act: 'knock', hero: who.id, x: who.pos.x, z: who.pos.z, n: hard ? 1 : 0 });
  if (them && f.quiet < 0.6 && !hard) speak(world, LARK, take(world, W.STRUCK, LARK), 'talk');
  if (posing) {
    // In the middle of being magnificent, too.
    const p = lose(world, them ? 1 : 0, who.pos);
    emit(world, { type: 'duel', act: 'laugh', hero: who.id });
    if (p) soon(world, 0.7, p.id, take(world, W.FELL_OVER, p.id), 'talk');
    f.rude = 0;
  } else if (by.id !== RIVAL && !by.cry && ++f.rude >= 3) {
    f.rude = 0;
    const p = lose(world, 0, by.pos);
    if (p) soon(world, 0.5, p.id, take(world, W.NOT_LIKE_HER, p.id), 'shout');
  }
}

export function struckOnStage(world: World, h: Hero, reach: number, arc: number, touched: string[]): boolean {
  let any = false;
  for (const q of foesOf(world, h)) {
    const key = `her${q.id}`;
    if (touched.includes(key) || Math.abs(q.pos.y - h.pos.y) > 1.3 || !facing(h, q.pos, reach, arc)) continue;
    touched.push(key);
    any = true;
    knocked(world, q, h, h.combo === 2);
  }
  return any;
}
/** And with whatever everybody has just said they can do. */
export function swungOnStage(world: World, h: Hero, b: Blow, front: number): void {
  for (const q of foesOf(world, h)) {
    const key = -10 - q.id;
    const d = Math.hypot(q.pos.x - b.x, q.pos.z - b.z);
    if (b.hit.includes(key) || d > front + 0.35 || Math.abs(q.pos.y - b.y) > 2) continue;
    if (d > 0.7 && b.spread < Math.PI && Math.abs(wrap(Math.atan2(q.pos.x - b.x, q.pos.z - b.z) - b.yaw)) > b.spread) continue;
    b.hit.push(key);
    if (q.safe > 0) continue;
    knocked(world, q, h, true);
  }
}

// ---------------------------------------------------------------- the show

/** One sixtieth of a second of it, after both of them have done whatever they were going to do. */
export function stepStage(world: World, dt: number): void {
  const f = fairOf(world);
  const c = country(world);
  const r = world.rival as Hero;
  f.t += dt;
  sunrise(world, dt);
  chatter(world, dt);
  for (const s of c.souls) if (s.act !== 'gone') stepSoul(world, s, dt);
  if (f.part === 'aisle') aisle(world, dt);
  else if (f.part === 'show') show(world, r, dt);
  else won(world, dt);
  crowd(world, dt);
  if (f.part === 'show') apart(world, r);
}

/** Two of her can't stand in the same place. */
function apart(world: World, r: Hero): void {
  for (const h of world.heroes) {
    const d = flat(h.pos, r.pos);
    if (d > 0.66 || d < 1e-4 || Math.abs(h.pos.y - r.pos.y) > 1.2 || h.state === 'burst') continue;
    const [x, z, by] = [(h.pos.x - r.pos.x) / d, (h.pos.z - r.pos.z) / d, (0.66 - d) / 2];
    if (h.state !== 'ring') Object.assign(h.pos, { x: h.pos.x + x * by, z: h.pos.z + z * by });
    if (r.state !== 'ring') Object.assign(r.pos, { x: r.pos.x - x * by, z: r.pos.z - z * by });
  }
}

function aisle(world: World, dt: number): void {
  const f = fairOf(world);
  const h = world.heroes.find((q) => onStage(q.pos) && q.pos.y > SQUARE + STAGE.high - 0.2);
  // They wait for her in the middle of it, with one hand up.
  perform(world, dt, false);
  const near = world.heroes.reduce((a, q) => Math.min(a, toTown(q.pos.x, q.pos.z).v), 99);
  if (near < 0.8 && !f.once.includes('way')) {
    f.once.push('way');
    W.MAKE_WAY.forEach((text, i) => soon(world, 0.1 + i * 2.2, nth([3, 0], i), text));
  }
  if (f.t > 8 + f.n * 8.5 && f.quiet <= 0 && f.n < W.DAWDLING.length) speak(world, LARK, W.DAWDLING[f.n++] as string, 'shout');
  if (!h) return;
  f.part = 'show';
  f.t = f.n = 0;
  f.later = [];
  f.lark.next = world.t + 4.6;
  f.lark.spoil = world.t + 9;
  f.held = { who: null, t: 0 };
  for (const q of world.people) q.spent = [];
  emit(world, { type: 'duel', act: 'show' });
}

function show(world: World, r: Hero, dt: number): void {
  const f = fairOf(world);
  // What they do.
  const was = r.state;
  if (world.clock % 10 === 0) tieKnots(world, r, 10 * DT);
  stepHero(world, r, thinks(world, f.lark, r, 1 - shareOf(f), dt), dt, dt);
  if (r.state === 'ring' && was !== 'ring' && f.lark.as) speak(world, LARK, take(world, W.DOES[f.lark.as], LARK), 'shout');

  // What they make of it.
  let n = 0;
  for (const p of world.people) {
    if (!p.belief) continue;
    const to = p.belief.hero === RIVAL ? 1 : 0;
    const cry = (to === 0 ? world.heroes.find((q) => q.id === p.belief?.hero) : r)?.cry;
    if (!cry || f.heard[p.id] === cry.since) continue;
    f.heard[p.id] = cry.since;
    if (f.came.since !== cry.since) f.came = { since: cry.since, n: 0 };
    if (f.side[p.id] === (to === 0 ? 1 : -1)) continue;
    f.came.n++;
    sway(world, p, to);
    f.last = to;
    f.rude = 0;
    if (n++ === 0 && f.quiet < 1) soon(world, 1.1 + (p.id % 3) * 0.3, p.id, take(world, W.SWAYED, p.id), 'talk');
  }
  for (const h of [...world.heroes, r])
    if (h.cry) {
      f.seen[h.cry.id] = world.t;
      h.shy = Math.max(h.shy, h.cry.since + TAKES_IN);
    }
  for (const [id, t] of Object.entries(f.seen) as [CryId, number][])
    if (world.t - t > FORGETS) {
      delete f.seen[id];
      for (const p of world.people) p.spent = p.spent.filter((c) => c !== id);
    }
  const mine = lead(f);
  if (n > 0 && f.quiet < 2.2) {
    const [lost, up] = [f.last === 0, mine >= 2];
    if (lost && (up || f.lark.turns % 2 === 0)) soon(world, 3, LARK, take(world, W.LOSING, LARK), 'talk');
    else if (!lost && mine <= -4) soon(world, 3, LARK, take(world, W.WINNING, LARK), 'talk');
  }
  if (f.lark.mode === 'spoil' && f.lark.t < dt * 1.5 && f.quiet < 1) speak(world, LARK, take(world, W.MY_SPOT, LARK), 'talk');

  // Somebody always comes off it.
  [world.heroes[0] as Hero, r].forEach((h, i) => {
    const off = h.pos.y < SQUARE + STAGE.high - 0.4;
    const t = f.off[i as 0 | 1];
    f.off[i as 0 | 1] = off ? t + dt : 0;
    if (off && t < 0.5 && t + dt >= 0.5 && f.quiet < 1) {
      if (i === 1) speak(world, LARK, take(world, W.TUMBLED, LARK), 'talk');
      else speak(world, one('maud'), take(world, W.MIND_THE_EDGE, one('maud')), 'talk');
      f.once.push('off');
    }
  });
  const busy = [...world.heroes, r].some((h) => h.cry || h.state === 'ring' || h.state === 'strike');
  f.bored = busy ? 0 : f.bored + dt;
  if (f.bored > 9 && f.quiet <= 0) {
    f.bored = 0;
    const who = one(nth(['tobit', 'jessop', 'nan'], f.n++));
    speak(world, who, take(world, W.DO_SOMETHING, who), 'talk');
  }

  const who = mine >= MOST ? 0 : mine <= -MOST ? 1 : null;
  f.held = who !== null && who === f.held.who ? { who, t: f.held.t + dt } : { who, t: 0 };
  if (who !== null && f.held.t > FOR) settle(world, who);
  else if (f.t > LONGEST && ![...world.heroes, r].some((h) => h.state === 'ring')) settle(world, mine > 0 ? 0 : mine < 0 ? 1 : f.last);
}

/** It is whichever of them they say it is. */
function settle(world: World, side: 0 | 1): void {
  const f = fairOf(world);
  const c = country(world);
  f.won = side;
  f.part = 'won';
  f.t = f.n = 0;
  f.later = [];
  world.blows = [];
  for (const p of world.people) {
    p.belief = null;
    f.side[p.id] = side === 0 ? 1 : -1;
    if (['awed', 'believe'].includes(p.state)) setState(p, 'watch');
  }
  const r = world.rival as Hero;
  for (const h of [...world.heroes, r]) {
    if (h.cry) endCry(world, h, false);
    h.ring = null;
    h.knots = [];
    h.frames = [];
    h.vel = { x: 0, y: h.vel.y, z: 0 };
    h.state = 'held';
    h.st = 0;
  }
  const t = soul(world, 'tether');
  put(t, postAt([2.3, 1.6, Math.PI]));
  const to = inTown(0.4, -6.9);
  send(t, to.x, to.z, 'stand', townYaw(Math.PI), 2.6);
  const known = c.life.find((l) => l.hero === 0)?.known.at(-1);
  if (known) {
    // What they call her here, from now on. It may be that they call somebody else it.
    if (side === 0) known.said = strongest([...known.said, f.head]);
    known.name = nameFor(known.said);
  }
  emit(world, { type: 'duel', act: 'won', hero: side === 0 ? 0 : RIVAL });
}

/** Where the rest of it goes, and how both of them take it. */
export const WHEN = { crosses: 0.7, sewn: 2.7, lines: 1.2, line: 2.1, named: 7.9, bows: 10.9, second: 13.4, ends: 16 } as const;
function won(world: World, dt: number): void {
  const f = fairOf(world);
  const before = f.t - dt;
  const at = (t: number): boolean => before < t && f.t >= t;
  const r = world.rival as Hero;
  const h = world.heroes[0] as Hero;
  // Down on to the boards, if that is not where either of them was.
  for (const q of [...world.heroes, r]) {
    const u = q.id === RIVAL ? 1.35 : -1.35 - 1.2 * q.id;
    const to = inTown(u, STAGE.v0 - 1.5);
    if (at(0.02)) {
      q.pos = { ...to, y: world.ground(to.x, to.z) };
      q.grounded = true;
      q.vel = { x: 0, y: 0, z: 0 };
      q.yaw = townYaw(0);
      q.size = 1;
      q.tongue = null;
      q.curse = null;
    }
    // They look at each other, once it has gone over; and then out at everybody.
    const other = q === r ? h : r;
    q.yaw = turn(q.yaw, f.t < 7.2 ? yawTo(q.pos, other.pos) + clamp(wrap(townYaw(0) - yawTo(q.pos, other.pos)), -0.75, 0.75) : townYaw(0), 3 * dt);
    q.st += dt;
  }
  if (at(WHEN.crosses)) emit(world, { type: 'duel', act: 'cross', hero: f.won === 0 ? 0 : RIVAL });
  if (at(WHEN.sewn) && f.won === 0) {
    h.said.push(f.head);
    emit(world, { type: 'become', hero: 0, part: 'head', thing: f.head.thing, n: 0, of: 1 });
  }
  // Everybody who wasn't asked, as well.
  for (const s of country(world).souls) {
    if (s.key === 'lark' || s.key === 'flint' || s.key === 'hale' || s.act === 'gone') continue;
    const late = (s.id * 0.31) % 0.7;
    if (at(WHEN.sewn + 0.3 + late)) [s.act, s.st] = ['cheer', 0];
    if (at(WHEN.bows - 0.5 + late)) [s.act, s.st] = ['listen', 0];
  }
  const lines = f.won === 0 ? W.WON : W.LOST;
  lines.forEach(([who, text], i) => {
    if (at(WHEN.lines + i * WHEN.line)) speak(world, one(who), text, i === 0 && f.won === 0 ? 'shout' : 'talk');
  });
  const name = nameFor(h.said) ?? '';
  if (at(WHEN.named)) {
    if (f.won === 0 && name) {
      emit(world, { type: 'named', hero: 0, name });
      say(world, soul(world, 'tether').id, W.NAMED_HERE.replace('{name}', name).replace(/^\*(.)/, (_, x: string) => `*${x.toUpperCase()}`), 'talk');
    } else say(world, soul(world, 'tether').id, W.SPARE, 'talk');
  }
  if (at(WHEN.bows)) {
    if (f.won === 0) r.state = 'bow';
    r.st = 0;
    speak(world, LARK, (f.won === 0 ? W.BOWS : W.PICKED)[0] as string, f.won === 0 ? 'talk' : 'shout');
  }
  if (at(WHEN.second)) speak(world, LARK, (f.won === 0 ? W.BOWS : W.PICKED)[1] as string, 'mutter');
  if (f.t < WHEN.ends) return;
  // They have all had what they came for.
  f.part = 'after';
  f.t = f.n = 0;
  world.phase = 'town';
  world.phaseT = 0;
  country(world).open = true;
  world.rival = null;
  for (const q of world.heroes) {
    q.state = 'move';
    q.st = 0;
    q.dry = { ...q.pos };
  }
  const l = soul(world, 'lark');
  put(l, { x: r.pos.x, z: r.pos.z, yaw: r.yaw, seat: 0 });
  l.pos.y = r.pos.y;
  const down = inTown(0.2, STEPS[1].v0 + 0.7);
  send(l, down.x, down.z, 'stand', null, 1.5);
  const t = soul(world, 'tether');
  const home = postAt(STANDS.tether as (typeof STANDS)['tether'] & object);
  t.post = home;
  send(t, home.x, home.z, 'sit', home.yaw, 1.5);
  emit(world, { type: 'duel', act: 'after' });
}

// ---------------------------------------------------------------- and when nobody is looking

const NEAR = 2.7;
/** Which of them would have anything to say to her as she goes by. */
const TALKERS: readonly HillKey[] = ['mab', 'fell', 'dag', 'rushen', 'colley', 'quill', 'nettle', 'tether'];
function passing(world: World, h: Hero): void {
  const f = fairOf(world);
  const c = country(world);
  if (f.quiet > 0 || world.t < c.town.next || h.pull) return;
  const s = TALKERS.map((k) => c.souls.find((q) => q.key === k)).filter((q) => q && q.act !== 'gone' && q.hush <= 0 && flat(q.pos, h.pos) < 5).sort((a, b) => flat((a as Vecs).pos, h.pos) - flat((b as Vecs).pos, h.pos))[0];
  const p = world.people.filter((q) => q.state !== 'gone' && q.hush <= 0 && flat(q.pos, h.pos) < 4.2).sort((a, b) => flat(a.pos, h.pos) - flat(b.pos, h.pos))[0];
  const n = c.town.round;
  let said: [number, string] | null = null;
  const fresh = (pool: readonly string[]): string | null => pool.find((t) => !world.used.has(t)) ?? null;
  if (s && (!p || flat(s.pos, h.pos) < flat(p.pos, h.pos) + 0.4)) {
    const legend = strongest(h.said);
    const it = legend[n % Math.max(1, legend.length)];
    const text =
      s.key === 'quill' ? fresh(W.BALLADS)
      : s.key === 'rushen' || s.key === 'colley' ? fresh(world.upland?.hem.lit === 'out' ? W.FROM_NOWHERE : W.FROM_HEM)
      : s.key === 'nettle' ? (f.once.includes('which') || f.won !== 0 ? null : W.WHICH[f.head.thing])
      : s.key === 'tether' ? null
      : it ? fresh(it.mood === 'sour' ? W.ASHAMED : it.mood === 'sweet' ? W.PROUD : W.WANTED[it.thing]) ?? fresh(W.GRUDGES)
      : fresh(W.GRUDGES);
    if (s.key === 'nettle' && text) f.once.push('which');
    if (text) said = [s.id, text];
    s.eyes = { x: h.pos.x, y: h.pos.y + 1.3, z: h.pos.z };
  }
  if (!said && p) {
    const text = fresh(W.GRUDGES);
    if (text) said = [p.id, text];
  }
  if (!said) return;
  world.used.add(said[1]);
  c.town.round++;
  c.town.next = world.t + 4.6;
  speak(world, ...said);
}
type Vecs = { pos: Vec3 };

/** Two people in grey, by a stall. They will say what they can see. It isn't up to them to do anything about it. */
function inGrey(world: World, h: Hero): void {
  const f = fairOf(world);
  const c = country(world);
  if (c.saw && world.t - c.saw.t > 2.5) c.saw = null;
  if (h.pull || f.quiet > 0) return;
  const [flint, hale] = [soul(world, 'flint'), soul(world, 'hale')];
  const say_ = (s: typeof flint, k: string, text: string): void => {
    if (f.once.includes(k)) return;
    f.once.push(k);
    s.eyes = { x: h.pos.x, y: h.pos.y + 1.2, z: h.pos.z };
    speak(world, s.id, text, 'talk');
  };
  if (c.saw?.hero === h.id && flat(h.pos, hale.pos) < SLIDES + 1) {
    c.saw = null;
    say_(hale, 'met', ONLY_JUST_MET);
  } else if (h.shed && flat(h.pos, flint.pos) < 6.4) say_(flint, 'hanging', HANGING_OFF);
}

/** Whoever is standing about in the middle of it finds that they have something to look at over there. */
function leaveThem(world: World, m: { x: number; z: number }): void {
  const apart = 2.9;
  const taken = (x: number, z: number): boolean => {
    const { u, v } = toTown(x, z);
    return Math.abs(u) > 8 || v > GATE.v - 1 || v < STAGE.v0 + 1.2 || world.solids.some((o) => o.blocks && Math.hypot(o.x - x, o.z - z) < Math.max(o.hx, o.hz, o.r) + 0.4);
  };
  const all = [...country(world).souls.filter((s) => s.key !== 'lark' && s.act !== 'gone'), ...world.people.filter((p) => p.state !== 'gone')];
  for (const s of all) {
    const d = Math.hypot(s.pos.x - m.x, s.pos.z - m.z);
    if (d >= apart) continue;
    const from = Math.atan2(s.pos.x - m.x, s.pos.z - m.z);
    for (let k = 0; k < 12; k++) {
      const a = from + (k % 2 ? 1 : -1) * Math.ceil(k / 2) * 0.5;
      const [x, z] = [m.x + Math.sin(a) * (apart + 0.15 * (k % 3)), m.z + Math.cos(a) * (apart + 0.15 * (k % 3))];
      if (taken(x, z) && k < 11) continue;
      [s.pos.x, s.pos.z] = [x, z];
      s.pos.y = world.ground(x, z);
      break;
    }
  }
}

/** A bale, some wool, two people in grey, and somebody with their hood down. */
function afterwards(world: World, given: readonly Intent[], dt: number): void {
  const f = fairOf(world);
  const l = soul(world, 'lark');
  const h = world.heroes.reduce((a, b) => (flat(b.pos, l.pos) < flat(a.pos, l.pos) ? b : a));
  const eyes = { x: h.pos.x, y: h.pos.y + 1.45, z: h.pos.z };
  const hurry = (f.part === 'talk' || f.part === 'end') && f.t > 1 && given.some((i) => i.strike || i.jump || i.ring) ? 2.4 : 1;
  const before = f.t - dt;
  f.t += dt * (hurry - 1);
  const at = (t: number): boolean => before < t && f.t >= t;
  const bale = inTown(SITS.u, SITS.v);
  const facingYou = (q: Hero): void => {
    q.vel.x = q.vel.z = 0;
    q.yaw = turn(q.yaw, yawTo(q.pos, l.pos), 4 * dt);
  };
  switch (f.part) {
    case 'after': {
      if (!l.to && l.act === 'stand' && !f.once.includes('leaves')) {
        f.once.push('leaves');
        const by = inTown(SITS.u + 0.86, SITS.v + 0.1);
        send(l, by.x, by.z, 'pause', townYaw(Math.PI / 2 + 0.5), 1.6);
      } else if (!l.to && (l.act === 'pause' || (l.act === 'sit' && flat(l.pos, bale) > 0.02))) {
        // And down, all at once.
        if (l.act === 'pause') {
          l.post = { ...bale, yaw: townYaw(Math.PI / 2 + 0.5), seat: 0.48 };
          l.act = 'sit';
          l.st = 0;
        }
        const k = Math.min(1, 7 * dt);
        l.pos.x += (bale.x - l.pos.x) * k;
        l.pos.z += (bale.z - l.pos.z) * k;
        l.vel = { x: 0, y: 0, z: 0 };
      }
      inGrey(world, h);
      passing(world, h);
      const sat = !l.to && l.act === 'sit' && l.st > 0.8;
      if (sat) l.eyes = flat(h.pos, l.pos) < 12 ? eyes : null;
      if (sat && f.quiet <= 0 && f.t > 11 + f.n * 13 && flat(h.pos, l.pos) > NEAR && f.n < W.PSST.length) speak(world, LARK, W.PSST[f.n++] as string, 'shout');
      if (!sat || flat(h.pos, l.pos) > NEAR || h.pull || !h.grounded) break;
      f.part = 'talk';
      f.t = f.n = 0;
      f.later = [];
      world.heroes.forEach((q) => {
        q.state = 'held';
        q.st = 0;
      });
      // Two of them have a long way to go, and it was only going to be the one day.
      for (const key of ['rushen', 'colley'] as const) [soul(world, key).act, soul(world, key).to] = ['gone', null];
      emit(world, { type: 'duel', act: 'talk' });
      break;
    }
    case 'talk':
    case 'end': {
      const lines = f.part === 'talk' ? W.TALK : W.AFTER_ALL;
      for (const q of world.heroes) facingYou(q);
      l.eyes = eyes;
      for (const [t, who, text] of lines) {
        if (!at(t)) continue;
        const s = soul(world, who);
        speak(world, s.id, text, 'talk');
        if (who === 'lark') {
          s.act = f.part === 'talk' ? 'sit' : 'tell';
          s.st = 0;
        }
        if (/It’s got my name on it/.test(text)) {
          s.has = 'letter';
          emit(world, { type: 'duel', act: 'letter' });
        }
      }
      // From the one hand into the other.
      if (f.part === 'end' && at(27.1)) soul(world, 'lark').has = null;
      const over = (lines.at(-1) as (typeof lines)[number])[0] + 2.2;
      if (f.t < over) break;
      if (f.part === 'end') {
        world.phase = 'over';
        world.phaseT = 0;
        emit(world, { type: 'end', ending: 'told' });
        break;
      }
      // Up they both get.
      f.part = 'walk';
      f.t = f.n = 0;
      f.moved = 0;
      f.from = { x: h.pos.x, z: h.pos.z };
      f.trail = [];
      for (const q of world.heroes) {
        q.state = 'move';
        q.st = 0;
      }
      speak(world, LARK, W.WALKS.go, 'talk');
      l.post = { ...l.post, seat: 0 };
      l.act = 'stand';
      l.st = 0;
      emit(world, { type: 'duel', act: 'walk' });
      break;
    }
    case 'walk': {
      // Whatever she does, half a second later.
      const last = f.trail.at(-1);
      const v = Math.hypot(h.vel.x, h.vel.z);
      if (last) f.moved += Math.hypot(h.pos.x - last.x, h.pos.z - last.z);
      f.trail.push({ x: h.pos.x, y: h.pos.y, z: h.pos.z, yaw: h.yaw, v });
      const LAG = 34;
      if (f.trail.length > LAG) {
        const g = f.trail[f.trail.length - LAG] as Fair['trail'][number];
        const b = { x: g.x - Math.sin(g.yaw) * 1.05, z: g.z - Math.cos(g.yaw) * 1.05 };
        const d = flat(l.pos, b);
        const k = Math.min(1, (5.2 * dt) / Math.max(d, 0.001));
        const [x, z] = [l.pos.x, l.pos.z];
        if (f.moved > 0.6) {
          l.pos.x += (b.x - l.pos.x) * k;
          l.pos.z += (b.z - l.pos.z) * k;
        }
        l.vel = { x: (l.pos.x - x) / dt, y: 0, z: (l.pos.z - z) / dt };
        const going = Math.hypot(l.vel.x, l.vel.z);
        l.act = going > 0.25 ? 'walk' : 'stand';
        if (going > 0.25) l.yaw = turn(l.yaw, Math.atan2(l.vel.x, l.vel.z), 7 * dt);
        else l.yaw = turn(l.yaw, yawTo(l.pos, h.pos), 5 * dt);
        l.pos.y = world.ground(l.pos.x, l.pos.z);
      }
      l.to = null;
      l.eyes = eyes;
      const flint = soul(world, 'flint').id;
      if (f.moved > 2.6 && f.n === 0) speak(world, LARK, W.WALKS.on[f.n++] as string);
      if (f.moved > 6.4 && f.n === 1 && f.quiet <= 0) speak(world, LARK, W.WALKS.on[f.n++] as string);
      const stood = f.moved < 0.8 && f.t > 6.5;
      const done = (f.moved > 11 && f.n >= 2 && f.quiet <= 0) || f.t > 19 || stood;
      if (!done || f.once.includes('walked')) {
        if (f.once.includes('walked') && f.later.length === 0 && f.quiet <= 0) {
          f.part = 'end';
          f.t = f.n = 0;
          // They have met. And there is a way of standing that you can only be shown.
          for (const q of world.heroes) meets(world, q, l, 'poses');
          for (const q of world.heroes) {
            q.state = 'held';
            q.st = 0;
          }
          l.act = 'stand';
          l.st = 0;
          leaveThem(world, { x: (h.pos.x + l.pos.x) / 2, z: (h.pos.z + l.pos.z) / 2 });
          emit(world, { type: 'duel', act: 'end' });
        }
        break;
      }
      f.once.push('walked');
      if (stood) speak(world, LARK, W.WALKS.still);
      else {
        speak(world, flint, W.WALKS.plain);
        soon(world, 2.3, LARK, W.WALKS.got);
      }
      break;
    }
    default:
      break;
  }
}

/** Everything that isn't the show: the road up to it, coming in, and what is left when it is over. */
export function stepFair(world: World, given: readonly Intent[], dt: number): void {
  if (!world.fair) {
    if (world.phase !== 'road') return;
    world.fair = openFair(world);
    // There is a stage there, and she can stand on it.
  }
  const f = world.fair;
  f.t += dt;
  sunrise(world, dt);
  chatter(world, dt);
  if (f.part === 'road') {
    perform(world, dt, true);
    onTheWay(world);
  } else if (f.part === 'in') {
    perform(world, dt, f.t < 2.6);
    comesIn(world, given, dt);
  } else if (world.phase === 'town') afterwards(world, given, dt);
  crowd(world, dt);
}
/** Whoever doesn't think so already is the one worth telling; but there are only so many of those who will hear of it from any one shout. */
export function surely(world: World, h: Hero, p: Person): number | null {
  const f = world.fair;
  if (!f || f.part !== 'show') return 0;
  if (f.side[p.id] === (h.id === RIVAL ? -1 : 1)) return 6;
  return f.came.since === h.cry?.since && f.came.n >= SWAYS ? null : 0;
}
