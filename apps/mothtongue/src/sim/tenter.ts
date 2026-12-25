// Tenter. She walks in at the gate, and stops, and the music plays, and nothing happens to her. Everybody is facing
// the other way. It has already happened, and it is forty feet high, and it is still there.
//
// Out along the road there is what it is made of, stretched out to dry, a piece to each frame; and a thread from every
// one of them that goes up over the hill to whoever saw it first.

import { makeHero, makePerson } from './bonfire.ts';
import { AT_DESK, ARCHWAY, CITY, DESK, FRAMES, HERS, LEANS, MARKS, OUT_THERE, PUT_OUT, STANDS_AT, TROUGH, postAt, solidsOfCity, type Spot } from './city.ts';
import { calledNow, left, standing, tallOf, temperOf, whereOf, type Cost } from './cost.ts';
import { put, send, soul, stepSoul, type Country } from './country.ts';
import { standAbout } from './crowd.ts';
import { sitsDown } from './drove.ts';
import { type Before } from './camp.ts';
import { emit, say, setState } from './harm.ts';
import type { Hem } from './hem.ts';
import { LEAST, theGap } from './gap.ts';
import { IT, RIVAL, chatter, costOf, first, freshReckoning, holdHer, letHer, long, next, onto, script, soon, speak, whoIs, type It, type Reckoning, type Todo, type Wants } from './reckon.ts';
import { makeSoul, type AnyKey, type Soul } from './souls.ts';
import type { Hero, Intent, Person, World } from './types.ts';
import { uplandY } from './upland.ts';
import { SQUARE, inTown, toTown, townYaw } from './valley.ts';
import { clamp, flat, lerp, smooth, turn, yawTo, type Vec3 } from './vec.ts';
import * as W from './words/city.ts';

export const TENTER = 'Tenter';
const PYM = 12;

/** Where the ten of them are, who were there. They have a banner. */
const RAN_AT: readonly (readonly [u: number, v: number])[] = [
  [-2.4, -6.2], [-3.5, -6.9], [-1.3, -5.3], [-4.6, -5.7], [-3.1, -4.4], [1.4, -6.3], [2.7, -5.5], [3.9, -6.6], [2.2, -3.9], [4.6, -4.7],
];
/** And everybody else, who wasn't, and got up at five. */
const COME: Partial<Record<AnyKey, readonly [u: number, v: number]>> = {
  tib: [-0.4, -7.4], odo: [0.5, -7.7], peg: [1.5, -8], reeve: [-1.9, -8.3], mump: [-5.7, -2.6], comfit: [-0.5, -2.6], marrow: [-4.2, -2.3], sculley: [-4.9, -1.1],
  tunnock: [3.6, -2], crake: [5.3, -2.4], bannock: [0.9, -1.6], clout: [1.9, -0.8], fell: [-2.2, -1.5], mab: [-6.4, -6.6], dag: [6.3, -6.1], quill: [5.9, -8.2], wick: [-2.8, -8.0], sallow: [3.1, -8.6],
};
export const CROWD = Object.keys(COME) as AnyKey[];
const POSTS: Partial<Record<AnyKey, Spot>> = {
  docket: [DESK.u - 0.75, DESK.v, Math.PI / 2],
  lark: [OUT_THERE.lark.u, OUT_THERE.lark.v, OUT_THERE.lark.face, OUT_THERE.lark.seat],
  tack: [OUT_THERE.tack.u, OUT_THERE.tack.v, OUT_THERE.tack.face],
};
/** Where she is when she first sees the towers, and where she is let go of. */
const ROAD = [{ u: -5.7, v: 23.4 }, { u: -4.5, v: 24.4 }] as const;
const OUTSIDE = [{ u: PUT_OUT.u, v: PUT_OUT.v }, { u: PUT_OUT.u + 1.1, v: PUT_OUT.v + 0.8 }] as const;

const country = (world: World): Country => world.country as Country;
const at_ = (u: number, v: number): Vec3 => {
  const p = inTown(u, v);
  return { ...p, y: uplandY(p.x, p.z) };
};
/** Up in the air over the square. */
const over = (u: number, v: number, up: number): Vec3 => ({ ...inTown(u, v), y: SQUARE + up });

/** What time it is, at each stage of it. */
const HOUR: Record<string, number> = { road: 2.55, hub: 1.05, falls: 1.6, dusk: -1.0 };

function place(world: World, h: Hero, at: { u: number; v: number }, yaw: number): void {
  const p = at_(at.u, at.v);
  Object.assign(h, { state: 'move', st: 0, mien: null, ring: null, yaw, view: yaw, aim: yaw, grounded: true });
  h.pos = { ...p, y: world.ground(p.x, p.z) };
  h.vel = { x: 0, y: 0, z: 0 };
  h.dry = { ...h.pos };
}
function stand(world: World, key: AnyKey, spot: Spot, act?: Soul['act']): Soul {
  const c = country(world);
  let s = c.souls.find((q) => q.key === key);
  if (!s) c.souls.push((s = makeSoul(key, postAt(spot))));
  put(s, postAt(spot), act ?? ((spot[3] ?? 0) > 0 ? 'sit' : 'stand'));
  s.pos.y = world.ground(s.pos.x, s.pos.z);
  s.eyes = null;
  s.busy = 0;
  return s;
}
const away = (world: World, key: AnyKey): void => {
  const s = country(world).souls.find((q) => q.key === key);
  if (s) [s.act, s.to] = ['gone', null];
};

/** All of it that hasn't come off yet, as it was the last time anybody in there looked: with the one that is about to. */
const asItWas = (kept: Cost): Cost => (kept.just ? { ...kept, pieces: kept.pieces.map((p) => (p.said.part === kept.just ? { ...p, off: false } : p)) } : kept);

function raiseIt(world: World, u: number, v: number, was: Cost): void {
  const c = costOf(world);
  const r = makeHero(RIVAL, 0, 0, townYaw(0));
  const tall = tallOf(was);
  r.pos = { ...inTown(u, v), y: SQUARE };
  r.said = structuredClone(standing(was));
  r.state = 'held';
  r.size = tall;
  world.rival = r;
  c.it = { act: tall > 1.5 ? 'stands' : 'small', t: 0, tall, to: tall, eyes: over(0, 20, 12), mind: 0, bend: 0, hand: null, holds: null };
}

/** The morning she gets there; or any of the times that she is back outside it; or the evening after the last of them. */
export function cityDay(seed: number, heroes: number, kept: Cost, before: Before, hem: Hem['lit']): World {
  const w = theGap(seed, heroes, [], before);
  const c = country(w);
  const up = w.upland as NonNullable<World['upland']>;
  Object.assign(up, { answer: 'kinder', settled: 1, lamb: 'home', far: 1 });
  Object.assign(up.grutch, { k: LEAST, act: 'sit' });
  sitsDown(w);
  up.hem.lit = hem;
  up.file = [];
  Object.assign(w, { place: CITY, solids: solidsOfCity(kept.pieces.length), props: [], phase: 'town', phaseT: 9, ground: uplandY });
  Object.assign(c, { camp: null, open: false, dusk: false });
  for (const s of c.souls) [s.act, s.to] = ['gone', null];
  const part = kept.leg === 'gate' ? 'road' : kept.leg === 'dusk' ? 'dusk' : kept.just ? 'falls' : 'hub';
  w.cost = freshReckoning(kept, 'city', part);
  c.day = HOUR[part] ?? 1;
  const n = kept.pieces.filter((p) => p.off).length;
  if (part === 'hub' || part === 'falls') c.day = eveningOf(kept, n);
  w.people = [];
  if (part !== 'dusk') {
    w.people = RAN_AT.map(([u, v], id) => {
      const at = inTown(u, v);
      const p = makePerson(id, 'recruit', at.x, at.z);
      return { ...p, armed: false, pos: { ...at, y: uplandY(at.x, at.z) }, yaw: townYaw(Math.PI), settle: 99 };
    });
    for (const k of CROWD) {
      const [u, v] = COME[k] as readonly [number, number];
      stand(w, k, [u, v, Math.PI], 'crane');
    }
  }
  for (const k of ['docket', 'lark', 'tack'] as const) stand(w, k, POSTS[k] as Spot);
  if (part === 'dusk') for (const k of ['lark', 'tack'] as const) away(w, k);
  const yaw = townYaw(Math.PI);
  w.heroes.forEach((h, i) => {
    h.said = [];
    if (part === 'road') place(w, h, ROAD[i % 2] as (typeof ROAD)[number], yawTo(at_(-5.7, 23.4), at_(-1, 10)));
    else if (part === 'dusk') place(w, h, { u: 0.2 + i * 0.9, v: 8.6 + i * 0.6 }, yaw);
    else place(w, h, OUTSIDE[i % 2] as (typeof OUTSIDE)[number], townYaw(0.5));
  });
  const pell = part === 'road' ? ([-4.4, 22.6, Math.PI] as const) : part === 'dusk' ? ([1.2, 9.4, Math.PI] as const) : ([-4.9, 10.6, -1.8] as const);
  stand(w, 'pell', pell);
  raiseIt(w, STANDS_AT.u, part === 'dusk' ? -6.4 : STANDS_AT.v, asItWas(kept));
  if (part === 'falls') for (const h of w.heroes) holdHer(h);
  if (part === 'road') {
    // From here all there is to be seen of it is a wall. Nobody is looking at the top of that.
    (w.rival as Hero).pos.y = SQUARE;
    script(w, W.COMING, 1.2);
  }
  return w;
}

/** It gets later as there is less of it. The last of them is by lamplight. */
function eveningOf(kept: Cost, n: number): number {
  const of = Math.max(1, kept.pieces.filter((p) => !p.fast).length);
  const k = n / of;
  return k < 0.5 ? lerp(1.0, 2.4, k * 2) : lerp(-1.9, -1.25, (k - 0.5) * 2);
}

// ---------------------------------------------------------------- walking about in it

/** Whoever it is comes along too, and stands where they won't be trodden on. */
export function alongside(world: World, key: AnyKey, dt: number, side = 1.0, back = 0.5, pace = 4.6): void {
  const s = country(world).souls.find((q) => q.key === key);
  if (!s || s.act === 'gone') return;
  const h = world.heroes[0] as Hero;
  const f = { x: Math.sin(h.yaw), z: Math.cos(h.yaw) };
  const to = { x: h.pos.x - f.x * back - f.z * side, z: h.pos.z - f.z * back + f.x * side };
  const d = flat(s.pos, to);
  if (d > 1.1 || (s.to && d > 0.4)) send(s, to.x, to.z, 'stand', null, clamp(d * 1.7, 1.2, pace));
  s.eyes = { x: h.pos.x, y: h.pos.y + 1.4, z: h.pos.z };
  void dt;
}

/** Somebody is stood where she would like to be. They look round, all of them, as if she had a cheek. */
function bumps(world: World): void {
  const c = costOf(world);
  for (const h of world.heroes) {
    if (h.state === 'dangle' || h.state === 'held') continue;
    for (const s of country(world).souls) {
      if (s.act === 'gone' || s.post.seat > 0 || (s.size ?? 1) < 0.1) continue;
      const d = flat(s.pos, h.pos);
      const room = 0.66 * Math.max(0.8, s.size ?? 1);
      if (d >= room || d < 1e-4) continue;
      const push = room - d;
      h.pos.x += ((h.pos.x - s.pos.x) / d) * push * 0.8;
      h.pos.z += ((h.pos.z - s.pos.z) / d) * push * 0.8;
      if (!s.to && COME[s.key]) {
        s.pos.x -= ((h.pos.x - s.pos.x) / d) * push * 0.2;
        s.pos.z -= ((h.pos.z - s.pos.z) / d) * push * 0.2;
      }
    }
    if (c.part !== 'free' || c.quiet > 0) continue;
    const near = [
      ...country(world).souls.filter((s) => s.act !== 'gone' && COME[s.key]).map((s) => ({ id: s.id, pos: s.pos, say: W.TURNS[s.key] })),
      ...world.people.map((p) => ({ id: p.id, pos: p.pos, say: W.RAN[p.id] })),
    ].filter((q) => q.say && flat(q.pos, h.pos) < 1.0 && world.t > (c.bumped[q.id] ?? 0)).sort((a, b) => flat(a.pos, h.pos) - flat(b.pos, h.pos))[0];
    if (!near?.say || world.t < (c.bumped[-1] ?? 0)) continue;
    c.bumped[near.id] = world.t + 14;
    c.bumped[-1] = world.t + 2.2;
    const s = country(world).souls.find((q) => q.id === near.id);
    if (s) {
      s.eyes = { x: h.pos.x, y: h.pos.y + 1.5, z: h.pos.z };
      s.busy = 2.6;
      s.act = 'stand';
      s.st = 0;
    } else {
      const p = world.people.find((q) => q.id === near.id) as Person;
      if (p.state !== 'watch') setState(p, 'watch');
      c.bumped[100 + p.id] = world.t + 2.6;
    }
    emit(world, { type: 'cost', act: 'turns', who: near.id, hero: h.id });
    speak(world, near.id, next(world, `turn${near.id}`, near.say), 'talk');
  }
}

/** They have come to look, and it is still there. */
function crowd(world: World, dt: number): void {
  const c = costOf(world);
  const it = world.rival as Hero;
  const her = c.it?.holds !== null && c.it?.holds !== undefined ? (world.heroes[c.it.holds] as Hero) : null;
  const down = c.part === 'down' && c.t > 1.9;
  const at = her ? her.pos : down ? nearestTo(world, it.pos).pos : it.pos;
  for (const p of world.people) {
    const [u, v] = RAN_AT[p.id] as readonly [number, number];
    const me = inTown(u, v);
    const busy = world.t < (c.bumped[100 + p.id] ?? 0);
    standAbout(world, p, me, busy ? nearestTo(world, p.pos).pos : at, dt);
  }
  for (const s of country(world).souls) {
    if (s.act === 'gone') continue;
    s.busy = Math.max(0, s.busy - dt);
    const home = COME[s.key];
    if (home) {
      if (s.busy <= 0 && !s.to) {
        s.eyes = { x: at.x, y: her ? her.pos.y : it.pos.y + (down ? 1.4 : 8), z: at.z };
        const want = does(c, s.id, her !== null);
        // It takes a moment to get to the back.
        if (s.act !== want && (want === 'crane' || s.st > 0.25 + 0.09 * (s.id % 7))) [s.act, s.st] = [want, 0];
        const p = inTown(...home);
        if (flat(p, s.pos) > 0.9) send(s, p.x, p.z, 'crane', townYaw(Math.PI), 1.2);
      }
    }
    stepSoul(world, s, dt);
  }
}
/** What any of them does about whatever it is doing. It is a long time since it did anything. */
function does(c: Reckoning, id: number, held: boolean): Soul['act'] {
  const own = id % 5;
  if (c.part === 'down') {
    if (c.t < 1.9) return 'crane';
    // First it was her they were in the way of.
    if (c.t < 2.9) return own === 1 ? 'point' : 'stand';
    if (!held) return own < 2 ? 'shield' : own === 2 ? 'shy' : 'gape';
    return c.t < GRAB + 0.7 ? 'gape' : own === 0 ? 'point' : own === 3 ? 'gape' : own === 4 ? 'cheer' : 'crane';
  }
  if (c.part === 'falls' && c.t > 1.7 && c.t < 7.4) return own === 0 ? 'point' : own === 1 ? 'shield' : own === 2 ? 'crane' : 'gape';
  return 'crane';
}
const nearestTo = (world: World, p: { x: number; z: number }): Hero => world.heroes.reduce((a, b) => (flat(b.pos, p) < flat(a.pos, p) ? b : a));

function among(world: World): void {
  const c = costOf(world);
  if (c.quiet > 0 || c.later.length > 0 || c.t < 2.5 + (c.used.among ?? 0) * 8.5) return;
  const [a, one, b, two] = next(world, 'among', W.AMONG);
  speak(world, whoIs(a), one, 'mutter');
  soon(world, long(one) + 0.25, whoIs(b), two, 'mutter');
}

// ---------------------------------------------------------------- it

const HANGS = 1.6;
/** Where her feet are, for her hood to be there. */
const under = (p: Vec3): Vec3 => ({ x: p.x, y: p.y - HANGS, z: p.z });

function stepIt(world: World, dt: number): void {
  const c = costOf(world);
  const [r, it] = [world.rival, c.it];
  if (!r || !it) return;
  it.t += dt;
  if (it.tall !== it.to) it.tall = lerp(it.tall, it.to, 1 - Math.exp(-dt * 1.15));
  if (Math.abs(it.tall - it.to) < 0.004) it.tall = it.to;
  r.size = it.tall;
  r.st += dt;
  if (it.holds !== null && it.hand) {
    const h = world.heroes[it.holds] as Hero;
    h.pos = under(it.hand);
    h.vel = { x: 0, y: 0, z: 0 };
    h.grounded = false;
    h.yaw = yawTo(h.pos, r.pos);
  }
}
const becomes = (it: It, act: It['act']): void => {
  it.act = act;
  it.t = 0;
};

/** It has never once looked at anybody. Then it does. */
function down(world: World, dt: number): void {
  const c = costOf(world);
  const it = c.it as It;
  const r = world.rival as Hero;
  const h = world.heroes[c.n] as Hero;
  const was = c.t - dt;
  const at = (t: number): boolean => was < t && c.t >= t;
  if (at(0.05)) becomes(it, 'looks');
  it.mind = clamp(c.t / 1.8, 0, 1);
  const hood = { x: h.pos.x, y: h.pos.y + HANGS, z: h.pos.z };
  if (it.holds === null) it.eyes = { ...hood };
  if (at(0.8)) speak(world, whoIs('tib'), W.LOOKS_DOWN[0]?.[1] as string, 'shout');
  if (at(2.1)) speak(world, whoIs('odo'), W.LOOKS_DOWN[1]?.[1] as string, 'talk');
  if (at(2.9)) {
    becomes(it, 'stoops');
    emit(world, { type: 'cost', act: 'stoops' });
  }
  if (c.t > 1.4 && c.t < GRAB && h.state !== 'held') holdHer(h);
  if (at(3.7)) speak(world, whoIs('mab'), W.KNEELS[0]?.[1] as string, 'shout');
  // It is a long way down, and it takes its time over it.
  const f = { x: Math.sin(r.yaw), z: Math.cos(r.yaw) };
  // Out to one side, where it can get a proper look at her.
  const [ahead, aside] = [0.43 * it.tall, 0.37 * it.tall];
  const face = { x: r.pos.x + f.x * ahead - f.z * aside, y: SQUARE + it.tall * 1.42 + HANGS * 0.3, z: r.pos.z + f.z * ahead + f.x * aside };
  if (c.t > 2.9 && c.t < GRAB) {
    const k = smooth((c.t - 2.9) / (GRAB - 2.9));
    const from = { x: r.pos.x + f.x * 2.6 - f.z * 2.4, y: SQUARE + it.tall * 0.7, z: r.pos.z + f.z * 2.6 + f.x * 2.4 };
    it.bend = k;
    it.hand = { x: lerp(from.x, hood.x, k), y: lerp(from.y, hood.y, k ** 1.4) + 1.5 * Math.sin(k * Math.PI), z: lerp(from.z, hood.z, k) };
  }
  if (at(GRAB)) {
    it.holds = h.id;
    it.hand = { ...hood };
    h.state = 'dangle';
    h.st = 0;
    becomes(it, 'lifts');
    c.used.x = h.pos.x;
    c.used.z = h.pos.z;
    emit(world, { type: 'cost', act: 'grab', hero: h.id, x: h.pos.x, z: h.pos.z });
  }
  if (at(GRAB + 1.6)) speak(world, whoIs('comfit'), W.KNEELS[1]?.[1] as string, 'shout');
  if (c.t > GRAB) {
    const k = smooth((c.t - GRAB) / 3.1);
    const [x, z] = [c.used.x as number, c.used.z as number];
    it.bend = 1 - k;
    it.hand = { x: lerp(x, face.x, k), y: lerp(SQUARE + HANGS, face.y, k) + 0.05 * Math.sin(world.t * 1.7), z: lerp(z, face.z, k) };
    it.eyes = { x: it.hand.x, y: it.hand.y - 0.4, z: it.hand.z };
  }
  if (at(GRAB + 3.4)) emit(world, { type: 'cost', act: 'face', hero: h.id });
  // In somebody else's voice, and he was only ever paid to say it the once.
  if (at(GRAB + 5.0)) speak(world, IT, W.ONLY, 'talk', PYM);
  if (at(GRAB + 8.4)) {
    onto(world, 'out');
    putOut(world);
  }
}
const GRAB = 4.7;

/** Over the wall with her. */
function putOut(world: World): void {
  const c = costOf(world);
  const it = c.it as It;
  const r = world.rival as Hero;
  const temper = temperOf(c.kept);
  // They won't have it stood about in front of everybody with nobody minding the gate.
  Object.assign(r.pos, inTown(LEANS.u, LEANS.v));
  r.yaw = townYaw(0);
  becomes(it, 'over');
  it.bend = 1;
  const h = world.heroes[c.n % world.heroes.length] as Hero;
  const spot = temper === 'cruel' ? { u: TROUGH.u, v: TROUGH.v } : (OUTSIDE[0] as { u: number; v: number });
  const at = at_(spot.u, spot.v);
  c.used.x = at.x;
  c.used.z = at.z;
  it.hand = { x: at.x, y: at.y + 9.6, z: at.z };
  h.state = 'dangle';
  it.holds = h.id;
  country(world).day = HOUR.road as number;
  for (const q of world.heroes) if (q !== h) place(world, q, OUTSIDE[1] as (typeof OUTSIDE)[number], townYaw(-2.2));
  stand(world, 'pell', [-1.2, 7.4, 0]);
  c.later = [];
}
/** When it lets go of her, and from how high up. */
const LETS_GO = 3.5;
const DROPS: Record<ReturnType<typeof temperOf>, number> = { kind: 0.04, grand: 0.9, cruel: 1.5 };
function out(world: World, dt: number): void {
  const c = costOf(world);
  const it = c.it as It;
  const h = world.heroes[c.n % world.heroes.length] as Hero;
  const temper = temperOf(c.kept);
  const was = c.t - dt;
  const at = (t: number): boolean => was < t && c.t >= t;
  const ground = uplandY(c.used.x as number, c.used.z as number);
  it.mind = 1;
  if (it.holds !== null) {
    const k = smooth(clamp((c.t - 0.3) / (LETS_GO - 0.5), 0, 1));
    it.hand = { x: c.used.x as number, y: ground + HANGS + lerp(8, DROPS[temper], k), z: c.used.z as number };
    it.eyes = { x: it.hand.x, y: it.hand.y - 0.6, z: it.hand.z };
  } else if (it.hand) {
    // And brushes off its fingers.
    it.hand.y += dt * lerp(0.4, 4.2, clamp((c.t - LETS_GO) / 1.6, 0, 1));
    it.bend = Math.max(0, it.bend - dt * 0.4);
  }
  if (at(LETS_GO)) {
    it.holds = null;
    h.state = temper === 'kind' ? 'move' : 'air';
    h.st = 0;
    h.grounded = temper === 'kind';
    h.vel = { x: 0, y: temper === 'kind' ? 0 : -1, z: 0 };
    h.yaw = townYaw(0.4);
    emit(world, { type: 'cost', act: 'out', hero: h.id, x: h.pos.x, z: h.pos.z, n: temper === 'cruel' ? 2 : temper === 'grand' ? 1 : 0 });
  }
  if (temper !== 'kind' && at(LETS_GO + 0.55)) {
    h.state = 'down';
    h.st = 0;
    h.combo = 0;
    if (temper === 'cruel') emit(world, { type: 'splash', x: h.pos.x, z: h.pos.z, big: true });
  }
  if (at(LETS_GO + 1.0)) speak(world, whoIs(temper === 'cruel' ? 'dag' : 'mab'), temper === 'cruel' ? W.PUT_OUT_CRUEL : W.PUT_OUT_KIND, 'shout');
  if (at(LETS_GO + 1.4)) {
    const s = soul(world, 'pell');
    const p = inTown(PUT_OUT.u + 1.7, PUT_OUT.v - 0.5);
    send(s, p.x, p.z, 'stand', null, 4.2);
  }
  if (at(LETS_GO + 3.6)) script(world, W.PELL_AFTER);
  if (at(LETS_GO + 8.4)) {
    say(world, whoIs('docket'), W.DESK_OUT, 'talk');
    toHub(world);
  }
}

/** Out along the road, with all of it on hooks. */
function toHub(world: World): void {
  const c = costOf(world);
  const it = c.it as It;
  const r = world.rival as Hero;
  Object.assign(r.pos, inTown(STANDS_AT.u, STANDS_AT.v), { y: SQUARE });
  r.said = structuredClone(standing(c.kept));
  it.tall = it.to = tallOf(c.kept);
  Object.assign(it, { hand: null, holds: null, bend: 0, mind: 0, eyes: over(0, 20, 12) });
  becomes(it, 'stands');
  for (const h of world.heroes) letHer(h);
  c.kept.leg = 'road';
  onto(world, 'hub');
  emit(world, { type: 'cost', act: 'kept', part: 'road' });
}

// ---------------------------------------------------------------- coming in

function comesIn(world: World, given: readonly Intent[], dt: number): void {
  const c = costOf(world);
  const was = c.t - dt;
  const at = (t: number): boolean => was < t && c.t >= t;
  const hers = c.part === 'desk' ? AT_DESK : null;
  world.heroes.forEach((h, i) => {
    const m = hers ? { u: hers.u + i * 0.95, v: hers.v + i * 0.75 } : (MARKS[i % MARKS.length] as (typeof MARKS)[number]);
    walkHer(h, inTown(m.u, m.v), hers ? townYaw(-Math.PI / 2) : townYaw(Math.PI), dt);
  });
  const docket = soul(world, 'docket');
  const h = world.heroes[0] as Hero;
  docket.eyes = c.part === 'desk' ? { x: h.pos.x, y: h.pos.y + 1.5, z: h.pos.z } : null;
  void given;
  if (c.part === 'desk') {
    if (at(0.9)) speak(world, docket.id, W.DESK_ASKS);
    if (at(2.6)) {
      // She has a name. It is only that nobody can hear it.
      h.state = 'utter';
      h.st = 0;
      emit(world, { type: 'utter', hero: h.id });
    }
    if (at(4.7)) {
      speak(world, docket.id, W.DESK_WAITS);
      holdHer(h);
    }
    if (at(6.1)) speak(world, docket.id, W.DESK_LOOKS);
    if (at(8.7)) speak(world, docket.id, W.DESK_WRITES);
    if (at(11.6)) {
      onto(world, 'mark');
      emit(world, { type: 'gate', known: true });
    }
    return;
  }
  // The music plays.
  if (at(3.6)) speak(world, whoIs('comfit'), W.HUSHED, 'shout');
  if (at(4.3)) script(world, W.NOTHING);
  if (at(SEES - 1.15)) speak(world, whoIs('tib'), W.THERE_SHE_IS, 'shout');
  const it = c.it as It;
  if (at(SEES)) {
    const name = calledNow(c.kept);
    emit(world, { type: 'cost', act: 'seen' });
    if (name) soon(world, 3.3, whoIs('reeve'), W.announced(name), 'shout');
  }
  if (c.t > SEES + 1) it.eyes = over(0, 24, 10 + 3 * Math.sin(world.t * 0.3));
  if (at(SEES + 6)) script(world, W.PELL_SEES);
  if (at(SEES + 13.2)) {
    for (const q of world.heroes) letHer(q);
    onto(world, 'free');
  }
}
/** Nothing has happened to her for this long, before anybody thinks to look up. */
export const SEES = 11.2;

/** Somebody else is saying where she goes. */
export function walkHer(h: Hero, to: { x: number; z: number }, face: number, dt: number, pace = 2.1): number {
  const d = flat(h.pos, to);
  const v = Math.min(pace, d * 1.7);
  const a = yawTo(h.pos, to);
  h.vel.x = d > 0.1 ? Math.sin(a) * v : 0;
  h.vel.z = d > 0.1 ? Math.cos(a) * v : 0;
  h.yaw = turn(h.yaw, d > 0.45 ? a : face, (d > 0.45 ? 7 : 4) * dt);
  return d;
}

function free(world: World): void {
  const c = costOf(world);
  const it = c.it as It;
  const r = world.rival as Hero;
  among(world);
  bumps(world);
  if (it.tall < 2) {
    // There never was much of it. They have seen it now.
    if (c.t > 9) goHome(world);
    return;
  }
  const near = world.heroes.map((h) => ({ h, d: flat(h.pos, r.pos), v: toTown(h.pos.x, h.pos.z).v })).sort((a, b) => a.d - b.d)[0] as { h: Hero; d: number; v: number };
  if (near.d < 6.9 || ((c.t > 40 || c.rings >= 3) && near.v < 0.4 && near.h.grounded)) {
    c.later = [];
    onto(world, 'down');
    c.n = near.h.id;
    return;
  }
  if (c.t > 24 && near.v > -0.5 && c.quiet <= 0 && first(world, 'nudge')) speak(world, whoIs('pell'), W.GO_ON);
}

// ---------------------------------------------------------------- outside, and what is on the hooks

/** Which piece is on which. */
export const frameOf = (n: number): (typeof FRAMES)[number] => FRAMES[n % FRAMES.length] as (typeof FRAMES)[number];
/** The one she is standing in front of, if she is. */
export function atFrame(world: World, h: Hero): number | null {
  const c = costOf(world);
  let best: number | null = null;
  let least = 2.1;
  c.kept.pieces.forEach((_, i) => {
    const f = frameOf(i);
    const d = flat(h.pos, inTown(f.u, f.v));
    if (d < least) [least, best] = [d, i];
  });
  return best;
}
const HELD_FOR = 0.42;

function hub(world: World, given: readonly Intent[], dt: number): void {
  const c = costOf(world);
  const { kept } = c;
  const [lark, tack] = [soul(world, 'lark'), soul(world, 'tack')];
  alongside(world, 'pell', dt, 1.3, 0.8);
  bumps(world);
  const h = nearestTo(world, lark.pos);
  const n = kept.pieces.filter((p) => !p.off && !p.fast).length;
  for (const s of [lark, tack]) s.eyes = flat(h.pos, s.pos) < 11 ? { x: h.pos.x, y: h.pos.y + 1.4, z: h.pos.z } : null;
  if (n === 0) {
    if (first(world, 'done')) script(world, W.ALL_DONE, 1.4);
  } else if (!kept.pieces.some((p) => p.off) && first(world, 'tells')) {
    script(world, [...W.LARK_TELLS, ...W.tackTells(kept.pieces.length)], 2.2);
  } else if (kept.pieces.some((p) => p.off) && !kept.pieces.some((p) => p.fast) && n > 0 && c.t > 3 && first(world, 'fast?')) {
    speak(world, tack.id, next(world, 'next', W.TACK_NEXT.slice(kept.pieces.filter((p) => p.off).length - 1)));
    script(world, W.FAST_ASKS, 3.4);
  } else if (c.quiet <= 0 && c.later.length === 0 && c.t > 26 + 15 * (c.used.waits ?? 0) && flat(h.pos, lark.pos) < 9) speak(world, lark.id, next(world, 'waits', W.LARK_WAITS.slice(kept.pieces.some((p) => p.off) ? 0 : 2)));

  world.heroes.forEach((q, i) => {
    const i_ = given[i] as Intent;
    const at = atFrame(world, q);
    const p = at === null ? null : kept.pieces[at];
    if (at !== null && p && !p.off && !p.fast && c.quiet <= 0 && c.later.length === 0 && first(world, `spun${at}`)) {
      const where = whereOf(p.said.truth);
      speak(world, tack.id, next(world, `spun:${where}`, W.SPUN[where]));
    }
    // She takes hold of the end of it, and goes where it goes.
    if (at !== null && p && !p.off && !p.fast && i_.glimpse && q.state === 'move') {
      if (c.frame !== at) [c.frame, c.pull] = [at, 0];
      c.pull += dt;
      if (c.pull > HELD_FOR && !c.gone) {
        c.gone = true;
        holdHer(q);
        emit(world, { type: 'cost', act: 'go', part: p.said.part, hero: q.id, n: at });
      }
    } else if (c.frame === at && at !== null && !i_.glimpse) c.pull = Math.max(0, c.pull - dt * 2);
    if (at === null && world.heroes.length === 1) c.frame = null;
  });
  backIn(world, n);
}
/** The gate is still there. */
function backIn(world: World, n: number): void {
  const c = costOf(world);
  for (const h of world.heroes) {
    const { u, v } = toTown(h.pos.x, h.pos.z);
    if (v > ARCHWAY.v + 1.6 || Math.abs(u) > 3) continue;
    if (n === 0 && c.later.length === 0) {
      if (c.gone) return;
      c.gone = true;
      c.kept.leg = 'dusk';
      emit(world, { type: 'cost', act: 'go', part: 'dusk' });
      return;
    }
    const p = inTown(u, ARCHWAY.v + 1.62);
    h.pos.x = p.x;
    h.pos.z = p.z;
    if (c.quiet <= 0 && c.later.length === 0) speak(world, whoIs(next(world, 'who', ['tack', 'docket'] as const)), next(world, 'notyet', W.NOT_YET));
  }
}
/** She has rung it at one of them. Somebody was waiting to be asked. */
export function fastens(world: World, h: Hero): void {
  const c = costOf(world);
  const at = atFrame(world, h);
  const p = at === null ? null : c.kept.pieces[at];
  if (at === null || !p || p.off || p.fast) return;
  if (c.kept.pieces.some((q) => q.fast) || !c.once.includes('fast?')) return;
  const lark = whoIs('lark');
  if (c.used.fasten !== at + 1) {
    c.used.fasten = at + 1;
    c.later = [];
    speak(world, lark, W.LARK_FAST);
    emit(world, { type: 'cost', act: 'needle', n: at, part: p.said.part });
    return;
  }
  p.fast = true;
  // And it is hers again. It always was.
  emit(world, { type: 'cost', act: 'fast', n: at, part: p.said.part, hero: p.hero });
  const her = world.heroes[p.hero] ?? h;
  her.said = [...her.said.filter((s) => s.part !== p.said.part), structuredClone(p.said)];
  emit(world, { type: 'become', hero: her.id, part: p.said.part, thing: p.said.thing, n: 0, of: 1 });
  soon(world, 1.2, whoIs('tack'), W.FAST_DONE);
  emit(world, { type: 'cost', act: 'kept', part: 'road' });
}

// ---------------------------------------------------------------- and in there, meanwhile

function falls(world: World, dt: number): void {
  const c = costOf(world);
  const it = c.it as It;
  const r = world.rival as Hero;
  const { kept } = c;
  const part = kept.just;
  const was = c.t - dt;
  const at = (t: number): boolean => was < t && c.t >= t;
  if (!part) return;
  if (at(0.3)) becomes(it, 'falls');
  it.mind = clamp((c.t - 0.4) / 1.2, 0, 1) * (1 - clamp((c.t - 8.5) / 1.5, 0, 1));
  // It looks at wherever that was.
  const high = { head: 1.9, hands: 0.8, back: 1.2, feet: 0.1, shadow: 0 }[part] * it.tall;
  it.eyes = over(0, STANDS_AT.v + 5, high);
  if (at(1.5)) {
    r.said = structuredClone(standing(kept));
    it.to = tallOf(kept);
    emit(world, { type: 'cost', act: 'falls', part });
  }
  const lines = W.COMES_OFF[part];
  lines.forEach(([k, text], i) => at(2.4 + i * 2.1) && speak(world, whoIs(k), text, i === 0 ? 'shout' : 'talk'));
  const n = kept.pieces.filter((p) => p.off).length;
  if (at(6.4)) {
    const [k, text] = W.SNOWS[Math.max(0, n - 1) % W.SNOWS.length] as (typeof W.SNOWS)[number];
    speak(world, whoIs(k), text);
  }
  const name = calledNow(kept);
  if (at(8.6)) {
    if (name && left(kept).length > 0) speak(world, whoIs('reeve'), W.renamed(name));
    else script(world, W.WHO_IS_IT.slice(0, 1));
  }
  if (at(10.9) && !(name && left(kept).length > 0)) speak(world, whoIs('docket'), W.WHO_IS_IT[1]?.[1] as string);
  if (c.t < (name && left(kept).length > 0 ? 11 : 13.2)) return;
  kept.just = null;
  toHub(world);
}
/** Whoever is left has a home to go to. */
function goHome(world: World): void {
  const c = costOf(world);
  c.kept.leg = 'dusk';
  if (c.gone) return;
  c.gone = true;
  emit(world, { type: 'cost', act: 'go', part: 'dusk' });
}

// ---------------------------------------------------------------- when they have all gone home

/** Whose voice each of them was in, when it was still a sentence. */
const VOICES = [whoIs('tib'), whoIs('comfit'), whoIs('odo'), PYM];
function dusk(world: World, given: readonly Intent[], dt: number): void {
  const c = costOf(world);
  const it = c.it as It;
  const r = world.rival as Hero;
  const h = nearestTo(world, r.pos);
  const was = c.t - dt;
  const at = (t: number): boolean => was < t && c.t >= t;
  const d = flat(h.pos, r.pos);
  it.eyes = { x: h.pos.x, y: h.pos.y + 1.5, z: h.pos.z };
  it.mind = 1;
  if (c.part === 'dusk') {
    alongside(world, 'pell', dt, -1.2, 1.2);
    const docket = soul(world, 'docket');
    if (flat(h.pos, docket.pos) < 5 && first(world, 'shut')) speak(world, docket.id, W.DESK_SHUTS);
    r.yaw = turn(r.yaw, yawTo(r.pos, h.pos), 1.2 * dt * smooth((9 - d) / 4));
    if (d > 2.5) return;
    for (const q of world.heroes) holdHer(q);
    becomes(it, 'asks');
    onto(world, 'asks');
    return;
  }
  for (const q of world.heroes) if (q.state === 'held') q.yaw = turn(q.yaw, yawTo(q.pos, r.pos), 5 * dt);
  r.yaw = turn(r.yaw, yawTo(r.pos, h.pos), 4 * dt);
  if (c.part === 'asks') {
    W.BROKEN.forEach((text, i) => at(1.1 + i * 2.3) && speak(world, IT, text, i === 3 ? 'talk' : 'mutter', VOICES[i]));
    const asks = 1.1 + W.BROKEN.length * 2.3 + 1.2;
    if (at(asks)) {
      // And this one isn't anybody else's.
      speak(world, IT, W.MAY_I, 'talk');
      emit(world, { type: 'cost', act: 'asks' });
      for (const q of world.heroes) letHer(q);
    }
    if (c.t < asks + 0.6) return;
    const goes = world.heroes.some((q, i) => given[i]?.glimpse && flat(q.pos, r.pos) < 4.5);
    c.pull = goes ? c.pull + dt : 0;
    if (c.pull > 0.9) {
      answers(world, false);
      return;
    }
    if (c.rings > 0 || c.t > asks + 26 || d > 9.5) answers(world, true);
    return;
  }
  if (c.part === 'stays') {
    alongside(world, 'pell', dt, -1.2, 0.8);
    follow(world, dt);
  } else if (at(5.2)) {
    r.said = [];
  }
  if (c.t > (c.part === 'stays' ? 9.5 : 12) && first(world, 'knock')) {
    // Whoever is left has only just thought of it.
    const s = stand(world, 'lark', [1.4, 5.4, Math.PI]);
    const p = inTown(HERS.u - 3.4, HERS.v + 3.2);
    send(s, p.x, p.z, 'stand', null, 2.6);
    s.eyes = { x: h.pos.x, y: h.pos.y + 1.4, z: h.pos.z };
    script(world, W.LARK_KNOCKS, 2.6);
    emit(world, { type: 'cost', act: 'light' });
  }
  if (!c.once.includes('knock') || c.later.length > 0 || c.gone) return;
  const lark = soul(world, 'lark');
  const step = inTown(HERS.u - 0.9, HERS.v + 1.55);
  if (!lark.to && flat(lark.pos, step) > 1.6) send(lark, step.x - 0.9, step.z + 0.6, 'point', null, 1.9);
  if (!world.heroes.some((q) => flat(q.pos, step) < 1.7)) return;
  c.gone = true;
  c.kept.leg = 'chair';
  emit(world, { type: 'cost', act: 'go', part: 'chair' });
}
function answers(world: World, stays: boolean): void {
  const c = costOf(world);
  const it = c.it as It;
  c.kept.stays = stays;
  c.later = [];
  c.quiet = 0;
  becomes(it, stays ? 'walks' : 'goes');
  onto(world, stays ? 'stays' : 'goes');
  emit(world, { type: 'cost', act: stays ? 'stays' : 'goes' });
  script(world, stays ? W.STAYED : W.WENT, 0.5);
}
/** It has never walked anywhere. It has only ever arrived. */
export function follow(world: World, dt: number, mark: { x: number; z: number; look: { x: number; z: number } } | null = null): void {
  const r = world.rival as Hero;
  const h = nearestTo(world, r.pos);
  const f = { x: Math.sin(h.yaw), z: Math.cos(h.yaw) };
  // Up a hill it walks beside her, like anybody.
  const c = world.cost;
  const [back, left] = c?.scene === 'linen' ? [0.15, 1.75] : [1.45, 0.8];
  const place = (by: number): { x: number; z: number } => ({ x: h.pos.x - f.x * back + f.z * by, z: h.pos.z - f.z * back - f.x * by });
  // Not on top of whoever is stood there already.
  if (c && c.scene === 'city' && c.used.side === undefined) {
    const pell = country(world).souls.find((s) => s.key === 'pell' && s.act !== 'gone');
    c.used.side = pell && flat(pell.pos, place(left)) < flat(pell.pos, place(-left)) ? -1 : 1;
  }
  // Unless it has been asked to stand somewhere, and look at something.
  const to = mark ?? place(left * (c?.used.side ?? 1));
  const d = flat(r.pos, to);
  const v = d < 0.35 ? 0 : clamp(d * 2.1, 0.6, 5.6);
  const a = yawTo(r.pos, to);
  const k = 1 - Math.exp(-dt * 8);
  r.vel.x += (Math.sin(a) * v - r.vel.x) * k;
  r.vel.z += (Math.cos(a) * v - r.vel.z) * k;
  r.pos.x += r.vel.x * dt;
  r.pos.z += r.vel.z * dt;
  r.pos.y = world.ground(r.pos.x, r.pos.z);
  r.yaw = turn(r.yaw, v > 0 ? a : yawTo(r.pos, mark?.look ?? h.pos), 6 * dt);
}

// ---------------------------------------------------------------- one sixtieth of a second of it

export function stepCity(world: World, given: readonly Intent[], dt: number): void {
  const c = costOf(world);
  chatter(world, dt);
  const h = world.heroes.reduce((a, b) => (toTown(b.pos.x, b.pos.z).v < toTown(a.pos.x, a.pos.z).v ? b : a));
  switch (c.part) {
    case 'road': {
      alongside(world, 'pell', dt, 1.2, 0.3);
      const { u, v } = toTown(h.pos.x, h.pos.z);
      if (v > ARCHWAY.v - 0.7 || Math.abs(u) > ARCHWAY.half) break;
      for (const q of world.heroes) holdHer(q);
      world.phaseT = 0;
      c.later = [];
      onto(world, 'desk');
      const p = inTown(1.3, 5.0);
      send(soul(world, 'pell'), p.x, p.z, 'stand', null, 2.2);
      break;
    }
    case 'desk':
      comesIn(world, given, dt);
      break;
    case 'mark': {
      const p = soul(world, 'pell');
      const to = inTown(1.35, 2.7);
      if (c.t < 0.1) send(p, to.x, to.z, 'stand', null, 1.8);
      const q = world.rival as Hero;
      p.eyes = c.t > SEES ? { ...q.pos, y: q.pos.y + 11 } : { x: h.pos.x, y: h.pos.y + 1.4, z: h.pos.z };
      if (c.t > SEES + 0.5 && !p.to && p.act !== 'crane' && c.t < SEES + 5.5) p.act = 'crane';
      // She has worked it out. It wants pointing at.
      if (c.t > SEES + 5.9 && p.act === 'crane') [p.act, p.st] = ['point', 0];
      if (c.t > SEES + 10.6) p.eyes = { x: h.pos.x, y: h.pos.y + 1.4, z: h.pos.z };
      comesIn(world, given, dt);
      break;
    }
    case 'free':
      alongside(world, 'pell', dt, 1.1, 0.9);
      free(world);
      break;
    case 'down':
      down(world, dt);
      break;
    case 'out':
      out(world, dt);
      break;
    case 'hub':
      hub(world, given, dt);
      break;
    case 'falls':
      falls(world, dt);
      break;
    default:
      dusk(world, given, dt);
  }
  crowd(world, dt);
  stepIt(world, dt);
}
/** She has rung the thing, in the middle of all that. */
export function rungInCity(world: World, h: Hero): void {
  const c = costOf(world);
  c.rings++;
  if (c.part === 'hub') {
    fastens(world, h);
    return;
  }
  if (c.part !== 'free') return;
  const near = country(world).souls.filter((s) => s.act !== 'gone' && COME[s.key]).sort((a, b) => flat(a.pos, h.pos) - flat(b.pos, h.pos))[0];
  if (!near) return;
  near.eyes = { x: h.pos.x, y: h.pos.y + 1.5, z: h.pos.z };
  near.busy = 1.8;
  near.act = 'stand';
  c.later = [];
  soon(world, 0.35, near.id, next(world, 'shush', W.SHUSH), 'shout');
  emit(world, { type: 'cost', act: 'shush', who: near.id });
}
/** She has swung at it. It is only thread. */
export function struckInCity(world: World, h: Hero, reach: number): boolean {
  const c = costOf(world);
  const r = world.rival;
  if (!r || c.part !== 'free' || flat(h.pos, r.pos) > reach + 0.9 * r.size * 0.3) return false;
  emit(world, { type: 'cost', act: 'through', hero: h.id, x: h.pos.x, z: h.pos.z });
  if (c.quiet <= 0.2) speak(world, whoIs(next(world, 'hands', ['mab', 'crake', 'comfit'] as const)), next(world, 'handsoff', W.HANDS_OFF), 'shout');
  return true;
}
/** Which way there is to go, for anybody who hasn't any idea: for whoever is being shown it, and for whoever is only pretending to be somebody. */
export function whereInTown(world: World, h: Hero, wants: Wants): Todo {
  const c: Reckoning = costOf(world);
  const r = world.rival;
  const wait: Todo = { at: h.pos, do: 'wait' };
  switch (c.part) {
    case 'road':
      return { at: inTown(0, ARCHWAY.v - 1.4), do: 'go' };
    case 'free':
      return { at: inTown(0.6, STANDS_AT.v + 5.6), do: 'go' };
    case 'hub': {
      const at = (n: number): { x: number; z: number } => {
        const f = frameOf(n);
        return inTown(f.u + Math.sin(f.turn) * 1.25, f.v + Math.cos(f.turn) * 1.25);
      };
      const todo = c.kept.pieces.findIndex((p) => !p.off && !p.fast && p.said.part !== wants.fast);
      const keep = c.kept.pieces.findIndex((p) => !p.off && !p.fast && p.said.part === wants.fast);
      // One of them is wanted for good, once there is anybody offering.
      if (keep >= 0 && c.once.includes('fast?') && c.quiet <= 0 && c.later.length === 0) return { at: at(keep), do: 'ring' };
      const n = todo >= 0 ? todo : keep;
      return n < 0 ? { at: inTown(0, ARCHWAY.v + 1), do: 'go' } : { at: at(n), do: 'glimpse' };
    }
    case 'dusk':
      return r ? { at: r.pos, do: 'go' } : wait;
    case 'asks':
      return { at: h.pos, do: wants.stays === false ? 'glimpse' : 'ring' };
    case 'stays':
    case 'goes':
      return c.once.includes('knock') ? { at: inTown(HERS.u - 0.9, HERS.v + 1.55), do: 'go' } : wait;
    default:
      return wait;
  }
}
