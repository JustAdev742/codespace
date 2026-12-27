// The house with the light in it. She sits on a bucket, with everything that anybody has ever sung about her sewn on
// to her, and it can't be got off her by anybody who knew her, because there isn't anybody. So somebody has to.
//
// It is only a conversation. One of them can't say anything about herself, and the other has never been asked.

import type { Before } from './camp.ts';
import { BOARDS, BUCKET, CASEMENT, CHAIRS, CITY, HERS, HER_DOOR, INDOORS, LAST_CHAIR, ROOM, STOOL, cityAt, postAt } from './city.ts';
import type { Cost } from './cost.ts';
import { put, send, stepSoul, type Country } from './country.ts';
import { leanOn, upright, type Leaning, type Reaction } from './fire.ts';
import { emit, say } from './harm.ts';
import type { Hem } from './hem.ts';
import { chatter, costOf, first, freshReckoning, holdHer, long, next, onto, soon, speak, whoIs, RIVAL, type Todo } from './reckon.ts';
import { makeSoul, type AnyKey, type Soul } from './souls.ts';
import { partOf, type Mood, type Saying, type Size, type ThingId } from './tale.ts';
import { cityDay, follow, walkHer } from './tenter.ts';
import type { Hero, Intent, Solid, World } from './types.ts';
import { uplandY } from './upland.ts';
import { SQUARE, inTown, toTown, townYaw } from './valley.ts';
import { clamp, flat, lerp, smooth, turn, yawTo } from './vec.ts';
import * as W from './words/chair.ts';

/** A front room, with somebody in it whom nobody knows. */
export interface Company extends Leaning {
  /** What there still is of it, on her. */
  said: Saying[];
  /** What has been found out, by what it was that found it. */
  found: Reaction[];
  /** She has stopped, and is waiting to see what anybody makes of that. */
  asking: boolean;
  /** What she is being told about now, and how far it has got. */
  now: Reaction | null;
  /** How loud they are, and how far to the shutter is. */
  sings: number;
  shut: number;
  verse: number;
  /** Whoever is still on the step, and how many things have been said to them. */
  step: AnyKey[];
  told: number;
}

/** What they have made of each of those. */
export const MADE_OF: Readonly<Record<Reaction, readonly [ThingId, Size]>> = { laugh: ['church', 3], wince: ['honest', 4], boots: ['gold', 3], pour: ['giant', 4] };
export const FOUR: readonly Reaction[] = ['laugh', 'wince', 'boots', 'pour'];
const sung = (thing: ThingId, size: Size): Saying => ({
  thing, part: partOf(thing), size, mood: 'sweet' as Mood, lent: null, touched: true, town: 'Tenter', tale: 'enid',
  truth: { deed: 'sung', prop: thing, place: 'everywhere', x: 0, z: 0, at: 0, witness: 'nobody' },
});
export const PILGRIMS: readonly AnyKey[] = ['comfit', 'peg', 'hask', 'ivy', 'wick'];
/** Under the window; and on the step, once somebody has come out. */
const UNDER: readonly (readonly [u: number, v: number])[] = [[10.7, -4.4], [10.2, -5.5], [9.7, -3.7], [9.3, -4.8], [10.9, -6.3]];
export const STEP: readonly (readonly [u: number, v: number])[] = [[9.6, -2.0], [9.5, -3.6], [8.6, -0.7], [9.7, 0.0], [8.3, -2.9]];
const FACES_OUT = -Math.PI / 2;
/** For whoever came with her. */
export const SECOND = { u: 14.35, v: -3.0, high: 0.4 } as const;

const country = (world: World): Country => world.country as Country;
const company = (world: World): Company => costOf(world).company as Company;
const who = (world: World, key: AnyKey): Soul => country(world).souls.find((s) => s.key === key) as Soul;

const wall = (id: string, u0: number, u1: number, v0: number, v1: number, high = 3, stand = false): Solid => ({
  id, ...inTown((u0 + u1) / 2, (v0 + v1) / 2), yaw: townYaw(0), hx: (u1 - u0) / 2, hz: (v1 - v0) / 2, r: 0, y0: SQUARE - 1, y1: SQUARE + high, stand, blocks: high > 1.6, breaks: false, low: false,
});
function solidsOfRoom(): Solid[] {
  const { u0, u1, v0, v1 } = ROOM;
  return [
    wall('hers0', u0 - 0.4, u0, v0, v1), wall('hers1', u1, u1 + 0.4, v0, v1), wall('hers2', u0, u1, v0 - 0.4, v0), wall('hers3', u0, u1, v1, v1 + 0.4),
    ...CHAIRS.map((c, i) => wall(`herchair${i}`, c.u - 0.27, c.u + 0.27, c.v - 0.27, c.v + 0.27, 0.9)),
    wall('herhearth', 16.5, u1, -4.6, -2.8, 1.2),
  ];
}
function seat(world: World, h: Hero): void {
  const at = h.id === 0 ? STOOL : SECOND;
  const p = inTown(at.u, at.v);
  Object.assign(h, { state: 'sit', st: Math.max(h.st, 0), pos: { ...p, y: BOARDS }, vel: { x: 0, y: 0, z: 0 }, grounded: true, mien: null });
  h.st = 9;
  h.yaw = h.aim = yawTo(p, inTown(BUCKET.u, BUCKET.v));
  void world;
}

export function chairDay(seed: number, heroes: number, kept: Cost, before: Before, hem: Hem['lit']): World {
  const w = cityDay(seed, heroes, { ...kept, leg: 'dusk' }, before, hem);
  const c = country(w);
  Object.assign(w, { place: INDOORS, solids: solidsOfRoom(), ground: () => BOARDS });
  w.rival = null;
  c.day = -2.6;
  const r = (w.cost = freshReckoning(kept, 'chair', 'in'));
  kept.leg = 'chair';
  for (const s of c.souls) [s.act, s.to] = ['gone', null];
  const stand = (key: AnyKey, u: number, v: number, face: number, seatHigh: number, act: Soul['act']): Soul => {
    let s = c.souls.find((q) => q.key === key);
    if (!s) c.souls.push((s = makeSoul(key, postAt([u, v, face, seatHigh]))));
    put(s, postAt([u, v, face, seatHigh]), act);
    s.pos.y = key === 'enid' ? BOARDS : SQUARE;
    s.eyes = null;
    return s;
  };
  // She has heard the latch.
  stand('enid', BUCKET.u, BUCKET.v, -0.85, BUCKET.high, 'sit');
  PILGRIMS.forEach((k, i) => (stand(k, ...(UNDER[i] as readonly [number, number]), Math.PI / 2, 0, 'kneel').has = 'candle'));
  r.company = {
    ...upright(), said: FOUR.map((f) => sung(...MADE_OF[f])), found: [], asking: false, now: null, sings: 1, shut: 0, verse: 0, step: [...PILGRIMS], told: 0,
  };
  w.heroes.forEach((h, i) => {
    const p = inTown(HER_DOOR.v && ROOM.u0 + 0.55, HER_DOOR.v - 0.1 - i * 0.7);
    Object.assign(h, { pos: { ...p, y: BOARDS }, dry: { ...p, y: BOARDS }, vel: { x: 0, y: 0, z: 0 }, said: [], grounded: true });
    h.yaw = h.view = h.aim = townYaw(Math.PI / 2 + 0.3);
    holdHer(h);
  });
  if (kept.stays) {
    // It has been told to wait outside. It hasn't.
    const it = structuredClone(w.heroes[0]) as Hero;
    Object.assign(it, { id: RIVAL, said: [], size: 1, state: 'held', craft: [], pos: { ...inTown(ROOM.u0 + 0.6, HER_DOOR.v + 0.35), y: BOARDS } });
    it.yaw = townYaw(Math.PI / 2);
    w.rival = it;
    r.it = { act: 'small', t: 0, tall: 1, to: 1, eyes: cityAt(BUCKET.u, BUCKET.v, 1.1), mind: 0.6, bend: 0, hand: null, holds: null };
  }
  let t = 1.6;
  W.IN.forEach((text, i) => {
    if (i === 1 && kept.stays) {
      soon(w, t, whoIs('enid'), W.WHO_IS_THAT);
      t += long(W.WHO_IS_THAT) + 0.5;
    }
    soon(w, t, whoIs('enid'), text);
    t += long(text) + 0.45;
  });
  r.n = t;
  return w;
}

/** She has stopped talking. */
function asks(world: World): void {
  const m = company(world);
  Object.assign(m, upright(), { asking: true, now: null });
}
/** Something comes back, for a moment. */
const lose = (m: Company, f: Reaction): void => void (m.said = m.said.filter((s) => s.thing !== MADE_OF[f][0]));

function talk(world: World, given: readonly Intent[], dt: number): void {
  const c = costOf(world);
  const m = company(world);
  const enid = who(world, 'enid');
  if (m.asking) {
    const h = world.heroes.find((q) => q.mien) ?? world.heroes.find((_, n) => Math.hypot(given[n]?.mx ?? 0, given[n]?.my ?? 0) > 0.5) ?? (world.heroes[0] as Hero);
    const did = leanOn(m, h, given[world.heroes.indexOf(h)] as Intent, dt) as Reaction | null;
    if (!did) {
      const want = FOUR.filter((f) => !m.found.includes(f));
      const f = want[(c.used.want ?? 0) % Math.max(1, want.length)];
      if (f && m.still > 8.5 && c.quiet <= 0) {
        c.used.want = (c.used.want ?? 0) + 1;
        m.still = 0;
        speak(world, enid.id, next(world, `want:${f}`, W.WANTS[f]));
      }
      return;
    }
    emit(world, { type: 'mien', hero: h.id, how: did });
    m.asking = false;
    c.later = [];
    if (m.found.includes(did)) {
      const text = next(world, `again:${did}`, W.AGAIN[did]);
      soon(world, 0.5, enid.id, text);
      c.n = c.t + 0.5 + long(text);
      return;
    }
    m.found.push(did);
    m.now = did;
    let t = 0.7;
    const lines = W.KNOWN[did];
    lines.forEach((text, i) => {
      soon(world, t, enid.id, text);
      // It is the last but one that does it.
      if (i === lines.length - 2) c.used.off = c.t + t + long(text) * 0.7;
      t += long(text) + 0.5;
    });
    c.n = c.t + t + 0.4;
    emit(world, { type: 'cost', act: 'found', part: did });
    return;
  }
  if (m.now && c.used.off !== undefined && c.t >= c.used.off) {
    lose(m, m.now);
    delete c.used.off;
    emit(world, { type: 'cost', act: 'known', part: MADE_OF[m.now][0] });
  }
  if (c.t > c.n - 1.4) for (const h of world.heroes) h.mien = null;
  if (c.t < c.n || c.later.length > 0) return;
  if (m.found.length === 2 && first(world, 'sings')) {
    onto(world, 'sings');
    return;
  }
  if (m.found.length >= 4) {
    onto(world, 'sits');
    return;
  }
  if (first(world, 'jam')) {
    speak(world, enid.id, W.OPENS[0] as string);
    c.n = c.t + long(W.OPENS[0] as string);
    return;
  }
  asks(world);
}

/** They have started again, and it gets in at the window. */
function singing(world: World, dt: number): void {
  const c = costOf(world);
  const m = company(world);
  const enid = who(world, 'enid');
  const was = c.t - dt;
  const at = (t: number): boolean => was < t && c.t >= t;
  const sill = inTown(ROOM.u0 + 0.5, CASEMENT.v);
  if (m.shut === 0) {
    m.sings = clamp(m.sings + dt * 0.5, 0, 1.6);
    if (at(1.6)) speak(world, enid.id, W.THEY_START[0] as string);
    if (at(3.2)) {
      // Whatever it was that had just come off her is back on.
      const back = m.found.at(-1) as Reaction;
      if (!m.said.some((s) => s.thing === MADE_OF[back][0])) m.said.push(sung(...MADE_OF[back]));
      emit(world, { type: 'cost', act: 'sings', part: MADE_OF[back][0] });
      for (const h of world.heroes) [h.state, h.st] = ['move', 0];
    }
    if (at(4.6)) speak(world, enid.id, W.THEY_START[1] as string);
    if (at(9.5)) speak(world, enid.id, W.SHUTTER[0] as string);
    if (at(17)) speak(world, enid.id, W.SHUTTER[1] as string);
    const by = c.t > 3.4 ? world.heroes.find((h) => flat(h.pos, sill) < 0.95) : undefined;
    if (at(23.5)) speak(world, enid.id, W.HERSELF);
    if (by || c.t > 26) {
      m.shut = 0.001;
      c.n = c.t;
      if (by) {
        holdHer(by);
        by.yaw = townYaw(-Math.PI / 2);
      }
      emit(world, { type: 'cost', act: 'shutter', ...(by ? { hero: by.id } : {}) });
    }
    return;
  }
  const s = c.t - c.n;
  m.shut = clamp(s / 0.75, 0.001, 1);
  m.sings = Math.max(0.16, m.sings - dt * 1.4);
  if (s > 0.9 && first(world, 'quiet')) {
    lose(m, m.found.at(-1) as Reaction);
    emit(world, { type: 'cost', act: 'known', part: MADE_OF[m.found.at(-1) as Reaction][0] });
    soon(world, 1.0, enid.id, W.SHUT_IT);
  }
  if (s < 1.7) return;
  let there = true;
  for (const h of world.heroes) {
    if (h.state === 'sit') continue;
    if (h.state !== 'held') holdHer(h);
    const at_ = h.id === 0 ? STOOL : SECOND;
    if (walkHer(h, inTown(at_.u, at_.v), yawTo(h.pos, enid.pos), dt, 1.9) < 0.12) seat(world, h);
    else there = false;
  }
  if (!there || c.later.length > 0 || c.quiet > 0) return;
  onto(world, 'talk');
  asks(world);
}

/** She has got up. */
function sits(world: World, dt: number): void {
  const c = costOf(world);
  const enid = who(world, 'enid');
  const was = c.t - dt;
  const at = (t: number): boolean => was < t && c.t >= t;
  const chair = CHAIRS[LAST_CHAIR] as (typeof CHAIRS)[number];
  const before = inTown(chair.u + Math.sin(chair.face) * 0.62, chair.v + Math.cos(chair.face) * 0.62);
  if (at(1.0)) speak(world, enid.id, W.SITS[0] as string);
  if (at(3.2)) send(enid, before.x, before.z, 'stand', townYaw(chair.face + Math.PI), 0.75);
  if (c.t < 4 || (enid.to && c.t < 12)) return;
  if (first(world, 'rope')) {
    c.n = c.t;
    emit(world, { type: 'cost', act: 'rope' });
  }
  const s = c.t - c.n;
  if (s > 1.7 && first(world, 'down')) {
    // She goes down into it a bit. They are only rushes.
    put(enid, postAt([chair.u, chair.v, chair.face, 0.37]), 'sit');
    enid.pos.y = BOARDS;
    emit(world, { type: 'cost', act: 'sat' });
  }
  // Nothing happens, for some time.
  if (s > 4.6 && first(world, 'only')) {
    let t = 0;
    W.ONLY_A_CHAIR.forEach((text, i) => {
      soon(world, t, enid.id, text);
      t += long(text) + (i === 1 ? 1.5 : 0.8);
    });
    if (world.rival) soon(world, t + 0.3, enid.id, W.SIT_DOWN);
    c.used.till = c.t + t + (world.rival ? long(W.SIT_DOWN) + 3.4 : 1.6);
  }
  const it = world.rival;
  if (it && c.used.till && c.t > c.used.till - 2.6) {
    const its = CHAIRS[LAST_CHAIR + 1] as (typeof CHAIRS)[number];
    const p = inTown(its.u + Math.sin(its.face) * 0.5, its.v + Math.cos(its.face) * 0.5);
    if (it.state !== 'sit' && walkHer(it, p, townYaw(its.face), dt, 1.7) < 0.3) {
      Object.assign(it, { state: 'sit', st: 9, pos: { ...inTown(its.u, its.v), y: BOARDS }, yaw: townYaw(its.face), vel: { x: 0, y: 0, z: 0 } });
    }
  }
  if (c.used.till && c.t > c.used.till && !c.gone) morning(world);
}

/** And then it is light, and she has got to come out past all of them. */
function morning(world: World): void {
  const c = costOf(world);
  const day = country(world);
  onto(world, 'step');
  emit(world, { type: 'cost', act: 'light' });
  day.day = 1.12;
  Object.assign(world, { place: CITY, ground: uplandY });
  const [a, b] = [HER_DOOR.v - HER_DOOR.half, HER_DOOR.v + HER_DOOR.half];
  world.solids = [wall('hers', HERS.u, HERS.u + 4, HERS.v - 2.6, a, 9), wall('hers1', HERS.u, HERS.u + 4, b, HERS.v + 2.6, 9), wall('hers2', HERS.u + 1.2, HERS.u + 4, a, b, 9)];
  world.heroes.forEach((h, i) => {
    const p = inTown(HERS.u - 0.75, HER_DOOR.v + 0.1 + i * 0.85);
    Object.assign(h, { pos: { ...p, y: SQUARE }, dry: { ...p, y: SQUARE }, vel: { x: 0, y: 0, z: 0 }, mien: null });
    h.yaw = h.view = h.aim = townYaw(FACES_OUT);
    holdHer(h);
  });
  PILGRIMS.forEach((k, i) => {
    const [u, v] = STEP[i] as readonly [number, number];
    const s = who(world, k);
    put(s, { ...inTown(u, v), yaw: yawTo(inTown(u, v), inTown(HERS.u - 0.7, HER_DOOR.v)), seat: 0 }, 'kneel');
    s.pos.y = uplandY(s.pos.x, s.pos.z);
  });
  const enid = who(world, 'enid');
  enid.act = 'gone';
  if (world.rival) {
    Object.assign(world.rival, { state: 'held', st: 0, pos: { ...inTown(HERS.u - 0.6, HER_DOOR.v - 1.25), y: SQUARE }, yaw: townYaw(FACES_OUT), vel: { x: 0, y: 0, z: 0 } });
  }
  let t = 1.8;
  for (const [k, text] of W.ASK) {
    soon(world, t, whoIs(k), text);
    t += long(text) + 0.15;
  }
  c.n = t;
}
/** She opens her mouth, and it isn't about her. */
function step(world: World, given: readonly Intent[], dt: number): void {
  const c = costOf(world);
  const m = company(world);
  const by = world.heroes.findIndex((_, n) => (['ring', 'jump', 'strike'] as const).some((k) => given[n]?.[k]));
  const h = world.heroes[Math.max(0, by)] as Hero;
  const says = (text: string): void => {
    say(world, -1 - h.id, text, 'talk');
    emit(world, { type: 'cost', act: 'says', hero: h.id, n: m.told });
  };
  const waiting = c.t > c.n && c.later.length === 0 && c.quiet <= 0.2;
  // Nobody is going to say it for her.
  const goes = waiting && (by >= 0 || c.t > c.n + 16);
  const comfit = whoIs('comfit');
  if (m.told < W.TELLS.length) {
    if (!goes) return;
    const { says: text, then, goes: off } = W.TELLS[m.told] as (typeof W.TELLS)[number];
    says(text);
    m.told++;
    let t = long(text) + 0.7;
    for (const [k, line] of then) {
      soon(world, t, whoIs(k), line, 'mutter');
      c.used[`up ${k}`] = c.t + t - 0.15;
      t += long(line) + 0.3;
    }
    for (const k of off) c.bumped[whoIs(k)] = world.t + t - 0.5;
    c.n = c.t + t + 0.3;
    if (m.told === W.TELLS.length) {
      soon(world, t + 0.9, comfit, W.NEVER_ONE);
      c.n += 0.9 + long(W.NEVER_ONE);
    }
  } else if (m.told === W.TELLS.length) {
    // That one is nobody's business.
    if (!(waiting && c.t > c.n + (by >= 0 ? 0 : 3.4))) return;
    m.told++;
    if (by >= 0) emit(world, { type: 'utter', hero: h.id });
    soon(world, 1.5, comfit, W.NO_ANSWER, 'mutter');
    soon(world, 1.5 + long(W.NO_ANSWER) + 0.8, comfit, W.CALL_HER);
    c.n = c.t + 1.5 + long(W.NO_ANSWER) + 0.8 + long(W.CALL_HER);
  } else if (m.told === W.TELLS.length + 1) {
    if (!goes) return;
    m.told++;
    says(W.HER_NAME);
    soon(world, 1.7, comfit, W.AN_AUNTIE, 'mutter');
    c.used['up comfit'] = c.t + 1.55;
    c.bumped[comfit] = world.t + 1.7 + long(W.AN_AUNTIE);
    c.n = c.t + 1.7 + long(W.AN_AUNTIE) + 1.6;
  } else {
    if (c.t < c.n) return;
    if (first(world, 'out')) {
      const enid = who(world, 'enid');
      put(enid, postAt([BEHIND, HER_DOOR.v, FACES_OUT, 0]), 'stand');
      c.used.opens = c.t;
      emit(world, { type: 'cost', act: 'opens' });
      W.ON_THE_STEP.forEach((text, i) => soon(world, 1.5 + i * 3.4, enid.id, text));
      let t = 10.2;
      for (const [k, text, wait = 0.5] of W.ROLLED) {
        t += wait;
        soon(world, t, whoIs(k), text);
        t += long(text);
      }
      c.n = c.t + t + 1.4;
      return;
    }
    if (c.gone || c.later.length > 0) return;
    c.gone = true;
    c.kept.leg = 'linen';
    emit(world, { type: 'cost', act: 'go', part: 'linen' });
  }
  void dt;
}
/** Whether they are all waiting for her to say something, and have been for a while. One of the things there is to say is nobody's business. */
export function awaited(world: World): boolean {
  const c = costOf(world);
  const { told } = company(world);
  return c.part === 'step' && c.t > c.n + 4 && c.later.length === 0 && c.quiet <= 0.2 && (told < W.TELLS.length || told === W.TELLS.length + 1);
}
/** The other side of her door, and then this side of it, on the step. Whoever was stood in front of it has got out of the way. */
const BEHIND = HERS.u + 0.44;
function comesOut(world: World, dt: number): void {
  const c = costOf(world);
  const enid = who(world, 'enid');
  const s = c.t - (c.used.opens as number);
  const k = smooth(clamp((s - 2.7) / 1.7, 0, 1));
  const u = lerp(BEHIND, HERS.u - 0.27, k);
  const p = inTown(u, HER_DOOR.v);
  enid.vel = { x: (p.x - enid.pos.x) / dt, y: 0, z: (p.z - enid.pos.z) / dt };
  enid.pos = { x: p.x, y: SQUARE + lerp(0.05, 0.1, clamp((HERS.u + 0.12 - u) / 0.16, 0, 1)), z: p.z };
  enid.act = 'stand';
  world.heroes.forEach((h, i) => walkHer(h, inTown(HERS.u - 1.05 - i * 0.35, HER_DOOR.v + 1.3 + i * 0.75), yawTo(h.pos, enid.pos), dt, 1.5));
  const it = world.rival;
  if (it) it.yaw = turn(it.yaw, yawTo(it.pos, enid.pos), 2 * dt);
  // And whoever has been up all night as well, rolling.
  if (s < 8.2 || !first(world, 'come')) return;
  const all: readonly (readonly [AnyKey, number, number])[] = [['tack', 5.6, 1.6], ['lark', 6.6, 0.4], ['pell', 7.6, 1.2]];
  for (const [k, u, v] of all) {
    let q = country(world).souls.find((o) => o.key === k);
    if (!q) country(world).souls.push((q = makeSoul(k, postAt([u, v, Math.PI / 2]))));
    put(q, postAt([u - 2, v + 1.8, Math.PI / 2]), 'stand');
    q.pos.y = uplandY(q.pos.x, q.pos.z);
    const p = inTown(u + 1.6, v - 1.4);
    send(q, p.x, p.z, 'stand', townYaw(Math.PI / 2), 1.7);
  }
}
/** They have had what they came for, or they haven't. */
function goHome(world: World): void {
  const c = costOf(world);
  const m = company(world);
  for (const k of [...m.step]) {
    const id = whoIs(k);
    const when = c.bumped[id];
    if (when === undefined || world.t < when) continue;
    m.step = m.step.filter((q) => q !== k);
    const s = who(world, k);
    const { u, v } = toTown(s.pos.x, s.pos.z);
    // They leave them where they were.
    s.has = null;
    const p = inTown(u - 6.5, clamp(v * 1.6 + 2, -9, 5));
    send(s, p.x, p.z, 'stand', null, 1.35);
    emit(world, { type: 'cost', act: 'home', who: id });
  }
}

/** One sixtieth of a second of it. */
export function stepChair(world: World, given: readonly Intent[], dt: number): void {
  const c = costOf(world);
  const m = company(world);
  chatter(world, dt);
  const enid = who(world, 'enid');
  const h = world.heroes[0] as Hero;
  // They are still going, out there, whether anybody is listening or not.
  if (c.part !== 'step' && world.t > (c.bumped[-9] ?? 1.2)) {
    const text = W.HYMN[m.verse % W.HYMN.length] as string;
    c.bumped[-9] = world.t + 5.4;
    m.verse++;
    if (m.sings > 0.7 && c.quiet <= 0) say(world, whoIs(PILGRIMS[m.verse % PILGRIMS.length] as AnyKey), text, 'sing');
    emit(world, { type: 'cost', act: 'verse', n: m.verse - 1 });
  }
  switch (c.part) {
    case 'in': {
      let there = c.t > c.n - long(W.IN.at(-1) as string);
      if (there)
        for (const q of world.heroes) {
          if (q.state === 'sit') continue;
          const at = q.id === 0 ? STOOL : SECOND;
          if (walkHer(q, inTown(at.u, at.v), yawTo(q.pos, enid.pos), dt, 1.7) < 0.12) seat(world, q);
          else there = false;
        }
      if (m.sings > 0.5) m.sings = Math.max(0.5, m.sings - dt * 0.12);
      if (!there || c.t < c.n) break;
      onto(world, 'talk');
      c.n = 0.6;
      break;
    }
    case 'talk':
      talk(world, given, dt);
      break;
    case 'sings':
      singing(world, dt);
      break;
    case 'sits':
      sits(world, dt);
      break;
    default:
      step(world, given, dt);
      goHome(world);
  }
  const it = world.rival;
  if (it && c.it) {
    c.it.t += dt;
    c.it.eyes = { x: enid.pos.x, y: SQUARE + 1.1, z: enid.pos.z };
    it.st += dt;
    if (it.state === 'held' && c.part !== 'step' && !c.used.till) it.yaw = turn(it.yaw, yawTo(it.pos, enid.pos), 2 * dt);
    it.pos.x += it.state === 'held' ? it.vel.x * dt : 0;
    it.pos.z += it.state === 'held' ? it.vel.z * dt : 0;
  }
  for (const s of country(world).souls) {
    if (s.act === 'gone') continue;
    // Whoever it is, she looks at them; unless it is the window, or she is sat down at last.
    if (s.key === 'enid' && c.part === 'step') s.eyes = s.act === 'stand' && c.t < (c.used.opens ?? 0) + 8.6 ? cityAt(5, -3.4, c.t > (c.used.opens ?? 0) + 4.6 ? 4.2 : 1.2) : { x: h.pos.x, y: h.pos.y + 1.4, z: h.pos.z };
    else if (s.key === 'enid') s.eyes = c.part === 'sits' ? null : c.part === 'sings' && m.shut < 0.5 ? cityAt(ROOM.u0, CASEMENT.v, 1.5) : { x: h.pos.x, y: h.pos.y + 1.2, z: h.pos.z };
    else if (m.step.includes(s.key)) s.eyes = c.part === 'step' ? { x: h.pos.x, y: h.pos.y + 1.5, z: h.pos.z } : cityAt(ROOM.u0 - 0.3, CASEMENT.v, 1.5);
    else if (c.part === 'step' && !s.to) s.eyes = { x: h.pos.x, y: h.pos.y + 1.5, z: h.pos.z };
    if (s.act === 'kneel' && c.t > (c.used[`up ${s.key}`] ?? Infinity)) [s.act, s.st] = ['stand', 0];
    stepSoul(world, s, dt);
  }
  if (c.part === 'step' && c.used.opens !== undefined) comesOut(world, dt);
}

/** Which way there is to go, for anybody who hasn't any idea. */
export function whereInThere(world: World, h: Hero): Todo {
  const c = costOf(world);
  const m = company(world);
  if (c.part === 'talk' && m.asking) return { at: h.pos, do: 'wait', lean: FOUR.find((f) => !m.found.includes(f)) ?? 'laugh' };
  if (c.part === 'sings' && m.shut === 0 && h.state === 'move') return { at: inTown(ROOM.u0 + 0.55, CASEMENT.v), do: 'go' };
  if (c.part === 'step') return { at: h.pos, do: c.t > c.n && c.later.length === 0 ? 'ring' : 'wait' };
  return { at: h.pos, do: 'wait' };
}
void follow;
