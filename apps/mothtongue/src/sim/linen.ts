// The end of it. A white hill, with a lane up it that isn't there; everything she has ever been, on frames, one side of
// the lane and the other; and at the top of it a stone with some clay on, and whoever knows her best.
//
// What she leaves up brings people, and they will say it was whatever they like. What she lets go of goes to somebody
// who hadn't got one, and then there is only whoever knows her. Either way there is a village. Nobody ever says whether
// it was called that.

import { bonfire } from './bonfire.ts';
import { KNOWS_HER, type Before } from './camp.ts';
import type { Cost } from './cost.ts';
import { stepSoul } from './country.ts';
import { beginAtHome, type First } from './first.ts';
import { emit, say } from './harm.ts';
import type { Hem } from './hem.ts';
import { BELL, GATE, HOUSES, LANE, boxed, hillY, keepOnHill, round, solidsOfHill, stood, type HouseId } from './hill.ts';
import { before, statureOf } from './past.ts';
import type { Life } from './legend.ts';
import { chatter, costOf, first, freshReckoning, holdHer, letHer, long, onto, script, soon, speak, whoIs, type Todo, type Wants } from './reckon.ts';
import { HILL_KEYS, SOUL_KEYS, STRAY_KEYS, idOf, makeSoul, type AnyKey, type Soul } from './souls.ts';
import { follow, walkHer } from './tenter.ts';
import type { Hero, Intent, Solid, World } from './types.ts';
import { clamp, flat, forward, lerp, rightOf, smooth, turn, yawTo, type Vec3 } from './vec.ts';
import { NAMES } from './words/names.ts';
import * as W from './words/linen.ts';

/** One of them: whether anybody says it was there, how they come to say so, and since when. */
export interface Risen { id: HouseId; how: 'known' | 'told' | null; who: number | null; text: string; at: number | null }
export interface Village {
  houses: Risen[];
  /** How far the colour has got, from the stone. */
  front: number;
  /** What she has put, or what each of them has. */
  names: string[];
  /** Whose turn it is to be asked. */
  asking: number;
  /** Who does the asking, of each of them. */
  best: AnyKey[];
  /** Which way she hums, now that there is somebody humming. */
  marl: 'known' | 'told';
  /** She is on her way in under it, with that on her back. */
  comes: boolean;
  /** She has got there, and up it goes. */
  hung: boolean;
  /** When it rang. */
  rang: number | null;
}

/** In the order that they are from the stone, going up the hill. */
const ORDER: readonly HouseId[] = ['orrices', 'empty', 'swithins', 'bakery', 'hens', 'tholes', 'foundry'];
/** Where it is, and how far off it anybody has to stand. */
export const STONE = { x: -12.6, z: 2.5, yaw: GATE.yaw + 0.25 } as const;
const HOUSE = 5.5;

/** So many metres down the lane from the gate; and which way that is. */
export function down(d: number, off = 0): { x: number; z: number; yaw: number } {
  let left = d;
  for (let i = 1; i < LANE.length; i++) {
    const [a, b] = [LANE[i - 1], LANE[i]] as [{ x: number; z: number }, { x: number; z: number }];
    const l = Math.hypot(b.x - a.x, b.z - a.z);
    if (left > l && i < LANE.length - 1) {
      left -= l;
      continue;
    }
    const k = l > 0 ? left / l : 0;
    const yaw = Math.atan2(b.x - a.x, b.z - a.z);
    return { x: lerp(a.x, b.x, k) + Math.cos(yaw) * off, z: lerp(a.z, b.z, k) - Math.sin(yaw) * off, yaw };
  }
  return { x: GATE.x, z: GATE.z, yaw: GATE.yaw };
}
/** One side and then the other, each of them turned to whoever is coming up. */
export const HUNG = [25.5, 20.6, 15.8, 11, 6.2].map((d, i) => {
  const side = i % 2 ? -1 : 1;
  const p = down(d, side * 2.35);
  return { x: p.x, z: p.z, yaw: p.yaw - side * 0.62 };
});
/** What has been carried up there, that anybody could walk into. */
const brought = (frames: number, wheel = true): Solid[] => [
  ...HUNG.slice(0, frames).map((p, i) => boxed(`frame${i}`, { x: p.x, z: p.z, yaw: p.yaw, hx: 1.06, hz: 0.09, high: 2.35 }, { blocks: false })),
  ...(wheel ? [round('wheel', STONE.x, STONE.z, 0.46, 1.1, { blocks: false })] : []),
];
const FROM = 32.5;
/** The small places, over the water. Each of them is three roofs and a chimney, and nobody up late. */
export const OVER_THERE = [
  { x: -106, z: 14, turn: 0.2 }, { x: -112, z: -8, turn: -0.1 }, { x: -103, z: -41, turn: -0.6 }, { x: -124, z: 46, turn: 0.5 }, { x: -129, z: -27, turn: -0.3 },
] as const;
/** Somewhere in front of one of those: so far out from it, and so far along it. */
export function overThere(k: number, out: number, along: number): { x: number; z: number; yaw: number } {
  const p = OVER_THERE[k % OVER_THERE.length] as (typeof OVER_THERE)[number];
  const yaw = Math.PI / 2 + p.turn;
  const [s, c] = [Math.sin(yaw), Math.cos(yaw)];
  return { x: p.x + s * out + c * along, z: p.z + c * out - s * along, yaw };
}
/** Under the window. There is a bench, and there is always somebody on it who ought to be in bed. */
export const UNDER_IT = { out: 1.0, along: -0.9, high: 0.43 } as const;
/**
 * How it goes, from when she lets go of it: over the water, which only wants looking at the once; and then there is
 * somebody there who has got it, and what they have to say about it, and when that is the end of that.
 */
export const goes = (k: number): { readonly over: number | null; readonly there: number; readonly says: number; readonly ends: number } =>
  k === 0 ? { over: 2.4, there: 4.4, says: 5.5, ends: 9.6 } : { over: null, there: 2.5, says: 3.5, ends: 7.4 };
/** Where she gets out of the way to, so as to see it go: the one side of it, or the other, which leaves the other for somebody else. */
export function beside(i: number, m: number): { x: number; z: number } {
  const p = HUNG[i % HUNG.length] as (typeof HUNG)[number];
  const [s, c] = [Math.sin(p.yaw), Math.cos(p.yaw)];
  return { x: p.x + c * m * 1.55 + s * 0.4, z: p.z - s * m * 1.55 + c * 0.4 };
}
/** Where the first of them is lying, the one that was poured that morning. Nobody mentions it. */
export const IN_THE_GRASS = { x: -17.9, z: 8.2 } as const;
/** And where anybody would have to be stood, that saw the two of them at once. */
export const FROM_THE_GRASS = { x: -21.3, z: 9.5, up: 1.05 } as const;

/** By the bell: so far out from under the middle of the beam, and so far along it. */
export function about(out: number, along: number): { x: number; z: number } {
  const [f, r] = [forward(BELL.yaw), rightOf(BELL.yaw)];
  return { x: BELL.x + f.x * out + r.x * along, z: BELL.z + f.z * out + r.z * along };
}
/** The way anybody goes out again backwards: from beside her, round behind her back, between two people, over the green, and through the gate. */
export const WAY_OUT: readonly (readonly [{ readonly x: number; readonly z: number }, number])[] = [
  [about(2.2, -2.2), 1.3], [{ x: -8.38, z: 0.76 }, 1.62], [{ x: -9.03, z: 1.82 }, 2.05], [{ x: -9.75, z: 3.75 }, 2.35], [{ x: -12.3, z: 4.45 }, 2.3], [{ x: -14.7, z: 4.05 }, 1.98], [{ x: -16.9, z: 3.95 }, 1.76], [{ x: -19.9, z: 6.5 }, 1.85], [FROM_THE_GRASS, FROM_THE_GRASS.up],
];
/** Whoever it is that hums. She has got her back to the lane. */
export const HUMMING = (() => {
  const p = about(2.05, 1.5);
  return { ...p, yaw: yawTo(p, BELL) };
})();
/** How long it takes to get a thing like that up where it goes: off her back, up as far as it will go, and let go of. */
export const HANGS = { off: 0.5, up: 2.05, lets: 2.6, free: 3.4 } as const;
/** How long it goes on for, and a little while after that. */
export const OVER = 18;
/** How long there is between a push and what comes of it. */
export const PUSH = 0.3;
/** How far over the bell is, and what is in it, so long after she has hung it, or since she gave it a push. */
export function swing(hung: number, rang: number | null): { bell: number; tongue: number } {
  if (rang === null) return { bell: 0, tongue: hung > HANGS.up ? 0.075 * Math.sin((hung - HANGS.up) * 3.4) * Math.exp((HANGS.up - hung) / 2.2) : 0 };
  if (rang < PUSH) return { bell: 0, tongue: rang < 0.17 ? -0.3 * smooth(rang / 0.17) : lerp(-0.3, 0.27, ((rang - 0.17) / (PUSH - 0.17)) ** 1.6) };
  const t = rang - PUSH;
  const bell = 0.17 * Math.sin((t * Math.PI) / 1.05) * Math.exp(-t / 6);
  // It hits it the once. After that the two of them go the same way.
  return { bell, tongue: bell + 0.27 * Math.exp(-t / 0.55) * Math.cos(t * 5) };
}

/** Across the wheel from her, on a stool: how far, and how far round. */
const AT_IT = [1.1275, -0.1155] as const;
const sits = (s: Soul): void => {
  Object.assign(s, { act: 'sit', st: 9, to: null });
  s.post = { ...s.post, yaw: STONE.yaw, seat: 0.415 };
  s.yaw = STONE.yaw;
};

const village = (world: World): Village => costOf(world).hands as Village;
const f_ = (world: World): First => world.first as First;
const keyOf = (id: number): AnyKey | null => ([...SOUL_KEYS, ...STRAY_KEYS, ...HILL_KEYS] as AnyKey[]).find((k) => idOf(k) === id) ?? null;

/** Everybody she has ever been herself in front of, and whoever has been there all along: best first. */
export function whoKnowsHer(l: Life | undefined, knows: number): AnyKey[] {
  const met = (l?.firsthand ?? []).map(keyOf).filter((k): k is AnyKey => k !== null);
  const all: AnyKey[] = knows >= KNOWS_HER ? ['pell', ...met.reverse(), 'lark', 'enid'] : [...met.reverse(), 'pell', 'lark', 'enid'];
  return all.filter((k, i) => all.indexOf(k) === i);
}

/** What goes up, once it has been said what it was called. */
export function plan(kept: Cost, friends: readonly AnyKey[]): Risen[] {
  const n = kept.pieces.length;
  const up = n - kept.given.length;
  const told = up === 0 ? 0 : clamp(Math.round((ORDER.length * up) / Math.max(1, n)), 1, ORDER.length);
  return ORDER.map((id, i): Risen => {
    // It is the near ones that anybody remembers anything about. The far ones are whatever people like.
    if (i >= ORDER.length - told) return { id, how: 'told', who: idOf(W.HEARD[id][0]), text: W.HEARD[id][1], at: null };
    if (id === 'foundry') return { id, how: 'known', who: null, text: W.HUMS[0] as string, at: null };
    const [who, text] = W.KNOWS[id];
    return friends.includes(who) ? { id, how: 'known', who: idOf(who), text, at: null } : { id, how: null, who: null, text: '', at: null };
  });
}

export function linenDay(seed: number, heroes: number, kept: Cost, lives: Life[], before: Before, home: number): World {
  const w = beginAtHome(bonfire(seed, heroes), NAMES[home] ?? '');
  const f = f_(w);
  Object.assign(f, { part: 'away', bounds: 'blank', free: true, hen: 'gone', gate: 1, loads: [] });
  // It got as far as the last bit of the lane, that time, and there it stopped.
  Object.assign(f.quiet, { x: STONE.x, z: STONE.z, front: -20, red: 0, name: 0, back: { was: { x: 34, z: -8, front: 92 }, bare: [] } });
  w.solids = brought(kept.pieces.length);
  w.phase = 'town';
  w.phaseT = 9;
  w.waiting = false;
  const again = kept.leg === 'home';
  kept.leg = again ? 'home' : 'linen';
  const c = (w.cost = freshReckoning(kept, 'linen', again ? 'rises' : 'lane'));
  const best = w.heroes.map((h) => whoKnowsHer(lives.find((l) => l.hero === h.id), before.knows));
  const friends = [...new Set(best.flat())];
  const asker = best.map((l, i) => l.find((k) => !best.slice(0, i).some((q) => q[0] === k)) as AnyKey);
  c.hands = {
    houses: [], front: -20, names: kept.asked.map((n) => NAMES[n] ?? ''), asking: 0, best: asker, marl: 'known', comes: false, hung: false, rang: null,
  };
  // They have all come up with her, as far as they can.
  for (const s of f.souls) [s.act, s.to] = ['gone', null];
  const stand = (key: AnyKey, x: number, z: number, look: { x: number; z: number }): Soul => {
    const at = { x, z, yaw: yawTo({ x, z }, look), seat: 0 };
    let s = f.souls.find((q) => q.key === key);
    if (!s) f.souls.push((s = makeSoul(key, at)));
    Object.assign(s, { post: at, pos: { x, y: hillY(x, z), z }, yaw: at.yaw, act: 'stand', st: 0, to: null, eyes: null, vel: { x: 0, y: 0, z: 0 } });
    return s;
  };
  // One of them at the stone, and the rest of them round it, with their backs to where it was.
  const [a, b] = [Math.sin(STONE.yaw), Math.cos(STONE.yaw)];
  const spot = (r: number, th: number): { x: number; z: number } => ({ x: STONE.x - Math.sin(STONE.yaw + th) * r, z: STONE.z - Math.cos(STONE.yaw + th) * r });
  const lane = down(9);
  asker.forEach((k, i) => (i ? stand(k, spot(1.75, -0.95).x, spot(1.75, -0.95).z, lane) : sits(stand(k, spot(...AT_IT).x, spot(...AT_IT).z, lane))));
  // Nobody has said it is them that will be asking; but they have a way of getting there first.
  const ahead = asker.map((k) => ({ ...(f.souls.find((s) => s.key === k) as Soul) }));
  friends.filter((k) => !asker.includes(k)).forEach((k, i) => {
    const p = spot(2.5 + 0.35 * (i % 2), (i % 2 ? 1 : -1) * (0.62 + 0.36 * Math.floor(i / 2)));
    stand(k, p.x, p.z, lane);
  });
  // And these two walk up beside her, and Enid as far as the first of the frames.
  const start = down(FROM);
  const up = start.yaw + Math.PI;
  if (!again) {
    for (const [k, on, by] of [['lark', 1.2, 1.7], ['tack', -0.4, 2.3], ['pell', 0.4, -1.4], ['enid', -1.3, 1.0]] as const) {
      const [fx, fz] = [Math.sin(up), Math.cos(up)];
      stand(k, start.x + fx * on - fz * by, start.z + fz * on + fx * by, down(FROM - 9));
    }
  }
  c.ahead = () => {
    for (const s of ahead) Object.assign(f.souls.find((q) => q.key === s.key) as Soul, { ...s, post: { ...s.post }, pos: { ...s.pos }, vel: { x: 0, y: 0, z: 0 } });
  };
  const from = again ? { x: STONE.x + a * 1.5, z: STONE.z + b * 1.5 } : start;
  w.heroes.forEach((h, i) => {
    const p = { x: from.x + Math.cos(up) * i * 1.1, z: from.z - Math.sin(up) * i * 1.1 };
    Object.assign(h, { state: 'move', st: 0, mien: null, ring: null, bare: false, said: [], grounded: true, vel: { x: 0, y: 0, z: 0 } });
    h.pos = { ...p, y: hillY(p.x, p.z) };
    h.dry = { ...h.pos };
    h.yaw = h.view = h.aim = up;
  });
  if (kept.stays) {
    const it = structuredClone(w.heroes[0]) as Hero;
    const p = again ? spot(2.9, 1.5) : { x: start.x - Math.sin(up) * 2.2, z: start.z - Math.cos(up) * 2.2 };
    Object.assign(it, { id: 2, said: [], size: 1, state: 'held', craft: [], pos: { ...p, y: hillY(p.x, p.z) } });
    w.rival = it;
    c.it = { act: 'walks', t: 0, tall: 1, to: 1, eyes: { ...STONE, y: hillY(STONE.x, STONE.z) + 1.5 }, mind: 0.7, bend: 0, hand: null, holds: null };
  }
  if (again) rises(w, friends);
  else script(w, W.UP_HERE);
  return w;
}

// ---------------------------------------------------------------- up the lane

/** Which of them she is in front of, if she is. */
export function atHung(world: World, h: Hero): number | null {
  const { pieces, given } = costOf(world).kept;
  let best: number | null = null;
  let least = 2.2;
  pieces.forEach((p, i) => {
    const at = HUNG[i % HUNG.length] as (typeof HUNG)[number];
    const d = flat(h.pos, at);
    if (d < least && !given.some((g) => g.part === p.said.part)) [least, best] = [d, i];
  });
  return best;
}
const HELD_FOR = 0.5;
/** Anybody who might be up, if whoever it ought to be is stood up here with her. */
const UP_LATE: readonly AnyKey[] = ['crake', 'marrow', 'bannock', 'hask'];
const NOT_IN_BED: readonly AnyKey[] = ['odo', 'tib', 'wick', 'nettle'];
/** Over the water, on a bench, under a window: one of them telling it, and one of them who had better be asleep in five minutes. */
function tells(world: World, k: number, hem: boolean): AnyKey {
  const f = f_(world);
  const busy = (key: AnyKey): boolean => f.souls.some((s) => s.key === key && s.act !== 'gone' && s.pos.x > -90);
  const free = (l: readonly AnyKey[], not?: AnyKey): AnyKey => l.find((q) => q !== not && !busy(q)) ?? (l[0] as AnyKey);
  const teller = free(hem ? ['nettle', 'ivy', ...UP_LATE] : [W.TELLERS[k % W.TELLERS.length] as AnyKey, ...UP_LATE]);
  const child = free(hem ? ['bede', ...UP_LATE] : [NOT_IN_BED[k % 3] as AnyKey, ...NOT_IN_BED], teller);
  const at = ([[teller, 0.42, -0.45, 'tell'], [child, -0.36, 0.5, 'listen']] as const).map(([key, off, by, act]) => {
    const p = overThere(k, UNDER_IT.out, UNDER_IT.along + off);
    const post = { ...p, yaw: p.yaw + by, seat: UNDER_IT.high };
    let s = f.souls.find((q) => q.key === key);
    if (!s) f.souls.push((s = makeSoul(key, post)));
    Object.assign(s, { post, pos: { x: p.x, y: hillY(p.x, p.z), z: p.z }, yaw: post.yaw, act, st: 0, to: null, vel: { x: 0, y: 0, z: 0 } });
    return s;
  });
  // Half to one another, and half to whatever it is that they can both see.
  const f1 = forward(at[0]!.post.yaw + 0.45);
  at.forEach((s, i) => (s.eyes = { x: at[1 - i]!.pos.x + f1.x * 0.8, y: at[1 - i]!.pos.y + 1.1, z: at[1 - i]!.pos.z + f1.z * 0.8 }));
  return teller;
}
/** Whether one of them is already far too far off to be shouted after. */
function lane(world: World, given: readonly Intent[], dt: number, hem: Hem['lit']): void {
  const c = costOf(world);
  const { kept } = c;
  world.heroes.forEach((h, n) => {
    const at = atHung(world, h);
    const i = given[n] as Intent;
    if (at === null || !i.glimpse || h.state !== 'move') {
      if (c.frame === at) c.pull = Math.max(0, c.pull - dt * 2);
      return;
    }
    if (c.frame !== at) [c.frame, c.pull] = [at, 0];
    c.pull += dt;
    if (c.pull < HELD_FOR) return;
    c.pull = 0;
    c.frame = null;
    const p = kept.pieces[at] as Cost['pieces'][number];
    // The first of them goes to wherever needs it most, if there still is one.
    const k = kept.given.length;
    const to = hem === 'out' && !kept.given.some((g) => g.to === 'Hem') ? 'Hem' : (W.SMALL[k % W.SMALL.length] as string);
    kept.given.push({ part: p.said.part, to });
    const g = goes(k);
    // Nobody could go on walking about while that was going on.
    const f = HUNG[at % HUNG.length] as (typeof HUNG)[number];
    const it = world.rival?.pos;
    const side = it ? -Math.sign((it.x - f.x) * Math.cos(f.yaw) - (it.z - f.z) * Math.sin(f.yaw)) : at % 2 ? 1 : -1;
    Object.assign(c.used, { away: c.t + g.ends, from: at, by: n, m: side || 1 });
    holdHer(h);
    emit(world, { type: 'cost', act: 'given', hero: h.id, part: p.said.part, n: at });
    // Whatever anybody was in the middle of saying about it can wait; but it is too late to tell her how.
    const late = [W.UP_HERE[2]?.[1], kept.given.length === kept.pieces.length ? W.UP_HERE[1]?.[1] : ''];
    c.later = c.later.filter((l) => !late.includes(l.text)).map((l) => (l.at < world.t + 0.2 ? l : { ...l, at: l.at + g.ends + 0.8 }));
    soon(world, g.says, whoIs(tells(world, k, to === 'Hem')), W.THEIRS[p.said.thing], 'talk');
  });
  if (c.used.away) {
    const to = OVER_THERE[(kept.given.length - 1) % OVER_THERE.length] as (typeof OVER_THERE)[number];
    world.heroes.forEach((q, i) => {
      if (q.state !== 'held') return;
      if (i === c.used.by) walkHer(q, beside(c.used.from ?? 0, c.used.m ?? 1), yawTo(q.pos, to), dt, 1.6);
      else q.yaw = turn(q.yaw, yawTo(q.pos, to), 3.4 * dt);
    });
    if (c.t < c.used.away) return;
    c.used.away = 0;
    for (const q of world.heroes) letHer(q);
  }
  const h = world.heroes.reduce((a, b) => (flat(b.pos, STONE) < flat(a.pos, STONE) ? b : a));
  if (flat(h.pos, STONE) > 2.5 || c.later.some((l) => l.at - world.t < 4)) return;
  c.later = [];
  onto(world, 'asked');
  c.ahead?.();
  for (const q of world.heroes) holdHer(q);
}

/** The only question there is. */
function asked(world: World, dt: number): void {
  const c = costOf(world);
  const v = village(world);
  const was = c.t - dt;
  const at = (t: number): boolean => was < t && c.t >= t;
  const h = world.heroes[v.asking] as Hero;
  const who = whoIs(v.best[v.asking] as AnyKey);
  world.heroes.forEach((q, i) => {
    const p = { x: STONE.x + Math.sin(STONE.yaw) * 1.35 + Math.cos(STONE.yaw) * (i === v.asking ? 0 : 2.6), z: STONE.z + Math.cos(STONE.yaw) * 1.35 - Math.sin(STONE.yaw) * (i === v.asking ? 0 : 2.6) };
    if (q.state === 'held') walkHer(q, p, yawTo(q.pos, STONE), dt, 1.7);
  });
  if (at(2.3)) speak(world, who, W.ASKS);
  if (at(4.4)) {
    // She has a very good go at it.
    h.state = 'utter';
    h.st = 0;
    emit(world, { type: 'utter', hero: h.id });
  }
  if (at(7.2)) {
    holdHer(h);
    speak(world, who, W.ASKED_AGAIN);
  }
  if (c.t > 10.4 && !c.gone) {
    c.gone = true;
    emit(world, { type: 'cost', act: 'go', part: 'clay', hero: h.id, n: v.asking });
  }
}
/** She has pressed it into the clay, and that is what it says. Which of the forty it was is between her and it. */
export function pressed(world: World, name: number): void {
  const c = costOf(world);
  const v = village(world);
  c.kept.asked[v.asking] = name;
  v.names[v.asking] = NAMES[name] as string;
  v.asking++;
  c.gone = false;
  if (v.asking < world.heroes.length) {
    // The other of them gets up, and lets this one sit down.
    const [a, b] = v.best.map((k) => f_(world).souls.find((s) => s.key === k)) as [Soul?, Soul?];
    if (a && b) {
      const p = { x: b.pos.x, z: b.pos.z, yaw: b.yaw, seat: 0 };
      Object.assign(b, { pos: { ...a.pos } });
      b.post = { ...p, x: a.pos.x, z: a.pos.z };
      sits(b);
      Object.assign(a, { act: 'stand', st: 0, post: p, pos: { x: p.x, y: hillY(p.x, p.z), z: p.z }, yaw: p.yaw });
    }
    onto(world, 'asked');
    c.t = 1.2;
    return;
  }
  c.kept.leg = 'home';
  rises(world, [...new Set(world.heroes.flatMap((_, i) => v.best.slice(i, i + 1))), ...f_(world).souls.filter((s) => s.act !== 'gone').map((s) => s.key)]);
  emit(world, { type: 'cost', act: 'kept', part: 'home' });
}

// ---------------------------------------------------------------- and then there is somewhere

/** They have only to say it. */
function rises(world: World, friends: readonly AnyKey[]): void {
  const c = costOf(world);
  const v = village(world);
  const f = f_(world);
  onto(world, 'rises');
  c.later = [];
  v.houses = plan(c.kept, friends);
  const told = v.houses.filter((h) => h.how === 'told').length;
  v.marl = v.houses.at(-1)?.how === 'told' ? 'told' : 'known';
  const best = v.best[0] as AnyKey;
  for (const h of v.houses) if (h.id === 'foundry' && h.how === 'known') h.who = whoIs(best);
  // Whoever had heard of her, and wanted to see.
  if (told > 0) {
    const come = [...new Set(v.houses.filter((h) => h.how === 'told').map((h) => W.HEARD[h.id][0]))];
    come.forEach((k, i) => {
      const at = down(7 + (i % 3) * 1.5 + Math.floor(i / 3) * 1.1, ((i % 3) - 1) * 1.35);
      let s = f.souls.find((q) => q.key === k);
      const post = { x: at.x, z: at.z, yaw: at.yaw + Math.PI, seat: 0 };
      if (!s) f.souls.push((s = makeSoul(k, post)));
      const far = down(24 + i * 1.3, ((i % 3) - 1) * 1.2);
      Object.assign(s, { post, pos: { x: far.x, y: hillY(far.x, far.z), z: far.z }, yaw: post.yaw, act: 'walk', st: 0, vel: { x: 0, y: 0, z: 0 }, eyes: null });
      s.to = { x: at.x, z: at.z, yaw: post.yaw, act: 'stand', pace: 2.5 };
    });
  }
  // Each of them says it, and then says why.
  let t = 1.4;
  const names = v.names.filter((n, i, l) => n && l.indexOf(n) === i);
  const say_ = (who: number, name: string, loud: boolean): void => {
    soon(world, t, who, `*${name}*.`, loud ? 'shout' : 'talk');
    t += 1.55;
  };
  if (names[0]) say_(whoIs(best), names[0], false);
  soon(world, t, whoIs(best), W.READS);
  t += long(W.READS) + 1.0;
  let last: number | null = whoIs(best);
  v.houses.forEach((h, i) => {
    if (h.how === null || h.who === null) return;
    const name = names[i % Math.max(1, names.length)] ?? '';
    if (name && h.who !== last && i !== 4) say_(h.who, name, h.how === 'told');
    last = h.who;
    h.at = t + 0.4;
    soon(world, t, h.who, h.text, h.how === 'told' ? 'shout' : 'talk');
    t += long(h.text) + 1.2;
    if (h.id === 'foundry' && h.how === 'known') {
      soon(world, t, h.who, W.HUMS[1] as string);
      t += long(W.HUMS[1] as string) + 1.4;
    }
  });
  c.used.over = t + 0.4;
  soon(world, t + 3.0, whoIs(best), W.HANG_IT);
  for (const h of world.heroes) letHer(h);
}
/** How much room there has to be round the middle of a house for all of it to be in it. */
const NEXT_DOOR = 3.7;
/** How far it has to have got for all of that one to be there. */
const reach = (id: HouseId): number => Math.hypot(HOUSES[id].x - STONE.x, HOUSES[id].z - STONE.z) + HOUSE;

function comesUp(world: World, dt: number): void {
  const c = costOf(world);
  const v = village(world);
  const f = f_(world);
  // Nothing that has come up goes down again, whatever else is going on.
  const t = c.part === 'bell' ? 1e6 : c.t;
  let to = 4;
  for (const h of v.houses) if (h.at !== null && h.how === 'known' && t >= h.at) to = Math.max(to, reach(h.id));
  // And all the way down to the water, once they have finished.
  if (t > (c.used.over ?? 0)) to = v.houses.some((h) => h.how === 'known') ? 64 : 13;
  v.front += clamp((to - v.front) * 0.9, 0, 9.5) * dt;
  f.quiet.front = v.front;
  // Each of them stays cloth until somebody has said it, however far the rest of it has got; and some of them nobody does.
  const said = (h: Risen): number => (h.how === 'known' && h.at !== null ? smooth((t - h.at) / 1.7) : 0);
  f.quiet.back!.bare = v.houses
    .map((h) => {
      const at = HOUSES[h.id];
      let [x, z, r] = [at.x, at.z, h.how === 'told' ? 6.4 : 8.2];
      // Not that it is allowed to lie over the house next door, once somebody has remembered that one.
      for (const q of v.houses) {
        const k = q.id === h.id ? 0 : said(q);
        if (k === 0) continue;
        const by = HOUSES[q.id];
        const d = Math.hypot(at.x - by.x, at.z - by.z);
        const over = Math.max(0, NEXT_DOOR + (h.how === 'told' ? 6.4 : 8.2) - d) * k;
        x += ((at.x - by.x) / d) * over * 0.6;
        z += ((at.z - by.z) / d) * over * 0.6;
        r -= over * 0.4;
      }
      return { x, z, r: r - 10.4 * said(h), d: Math.hypot(at.x - STONE.x, at.z - STONE.z) };
    })
    .filter((b) => b.r > -2 && b.d - b.r < v.front + 5)
    .sort((a, b) => a.d - b.d)
    .slice(0, 6);
  const inside = (id: HouseId): boolean => v.houses.some((h) => h.id === id && h.at !== null && (h.how === 'told' ? t > h.at + 1.5 : h.how === 'known' && t > h.at + 1.3));
  // Nothing comes up through anybody.
  const up = ORDER.filter(inside);
  if (up.length !== (c.used.up ?? 0)) {
    c.used.up = up.length;
    const her = before(world);
    world.solids = [...solidsOfHill(), ...(her ? [stood(statureOf(her) !== 'small')] : [])].filter((s) => !(ORDER as readonly string[]).includes(s.id) || up.includes(s.id as HouseId)).filter((s) => v.front > Math.hypot(s.x - STONE.x, s.z - STONE.z) + 3);
    world.solids.push(...brought(c.kept.pieces.length, c.part !== 'bell'));
    emit(world, { type: 'cost', act: 'risen', n: up.length, part: up.at(-1) ?? '' });
  }
  if (c.part === 'rises' && c.t > (c.used.over ?? 0) + 4.8 && first(world, 'marl')) {
    // They have all come round it, by the time anybody thinks to look; but for a way in from the lane, and room
    // to go out of again backwards without treading on somebody.
    const way = Math.atan2(GATE.x - BELL.x, GATE.z - BELL.z);
    let i = 0;
    const spread = [1.48, -0.95, 1.88, -1.42, 2.27, -1.86, 2.64, -2.3, 1.66, -1.16, 2.07, -1.64, 2.97, -2.7];
    for (const s of f.souls) {
      if (s.act === 'gone' || s.key === 'marl') continue;
      // The two that would be at the elbow of anybody watching from that side have stood back a bit.
      const at = spread[i % spread.length] as number;
      const [a, r] = [way + at, 3.9 + (i > 7 && i < 12 ? 1.3 : at > 1.8 && at < 2.4 ? 0.85 : 0) + 0.24 * Math.sin(i * 2.1)];
      const p = { x: BELL.x + Math.sin(a) * r, z: BELL.z + Math.cos(a) * r };
      const post = { ...p, yaw: yawTo(p, BELL), seat: 0 };
      Object.assign(s, { post, pos: { ...p, y: hillY(p.x, p.z) }, yaw: post.yaw, act: 'stand', st: 0, to: null, vel: { x: 0, y: 0, z: 0 } });
      i++;
    }
    // And whoever it is that was humming.
    let s = f.souls.find((q) => q.key === 'marl');
    const post = { ...HUMMING, seat: 0 };
    if (!s) f.souls.push((s = makeSoul('marl', post)));
    Object.assign(s, { post, pos: { x: post.x, y: hillY(post.x, post.z), z: post.z }, yaw: post.yaw, act: 'stand', st: 0, to: null, eyes: { x: BELL.x, y: hillY(BELL.x, BELL.z) + 2.3, z: BELL.z } });
    world.solids = world.solids.filter((q) => q.id !== 'wheel');
    world.solids.push(round('marl', post.x, post.z, 0.3, 1.5, { blocks: false }));
    // And if there are two of her, the other one is round the far side of it, where it isn't in anybody's way.
    if (world.rival && c.it) {
      const p = about(-1.75, 1.35);
      Object.assign(world.rival, { pos: { ...p, y: hillY(p.x, p.z) }, vel: { x: 0, y: 0, z: 0 }, yaw: yawTo(p, BELL) });
    }
    onto(world, 'bell');
    emit(world, { type: 'cost', act: 'hums', who: s.id, part: v.marl });
    c.used.over = -1;
  }
}

/** She takes it off her back, and puts it back where it goes. */
export function rungOnHill(world: World, h: Hero): void {
  const c = costOf(world);
  const v = village(world);
  if (c.scene !== 'linen' || c.part !== 'bell' || v.comes || v.hung) return;
  if (flat(h.pos, BELL) > 2.4) return;
  v.comes = true;
  c.used.by = h.id;
  c.n = c.t;
  c.later = [];
  for (const q of world.heroes) holdHer(q);
}
/** Whoever it is has got something to say about it. It is only the one of them that turns round first. */
function hums(world: World): void {
  const c = costOf(world);
  const v = village(world);
  const s = f_(world).souls.find((q) => q.key === 'marl');
  if (!s) return;
  const h = world.heroes.reduce((a, b) => (flat(b.pos, s.pos) < flat(a.pos, s.pos) ? b : a));
  const her = { x: h.pos.x, y: h.pos.y + 1.5, z: h.pos.z };
  if (!v.comes && c.t > 2.6 && (flat(h.pos, s.pos) < 3.6 || c.t > 5.5) && first(world, 'stops')) {
    c.used.stops = c.t;
    emit(world, { type: 'cost', act: 'stops', who: s.id });
    script(world, W.MARL[v.marl].map((text, i): [AnyKey, string, number] => ['marl', text, i ? 1.1 : 0.9]));
  }
  if (c.once.includes('stops') && v.marl === 'told') s.eyes = her;
  // She has to see that it goes on straight.
  if (v.hung && v.marl === 'known') s.eyes = c.t - c.n > HANGS.lets - 0.2 ? her : { x: BELL.x, y: hillY(BELL.x, BELL.z) + 1.9, z: BELL.z };
}
function bell(world: World, given: readonly Intent[], dt: number): void {
  const c = costOf(world);
  const v = village(world);
  comesUp(world, dt);
  hums(world);
  if (!v.comes) return;
  const h = world.heroes.find((q) => q.id === c.used.by) ?? (world.heroes[0] as Hero);
  // In under it, from whichever side of the beam she was.
  const f = forward(BELL.yaw);
  const to = about(0.47 * ((h.pos.x - BELL.x) * f.x + (h.pos.z - BELL.z) * f.z < 0 ? -1 : 1), 0);
  const left = walkHer(h, to, yawTo(to, BELL), dt, 2.3);
  if (!v.hung) {
    if (left > 0.09 && c.t - c.n < 2.6) return;
    v.hung = true;
    c.n = c.t;
    emit(world, { type: 'cost', act: 'hangs', hero: h.id });
    return;
  }
  const pulls = given.some((i) => i.ring || i.strike || i.jump);
  if (v.rang === null && c.t - c.n > HANGS.free && pulls) {
    v.rang = world.t;
    c.later = [];
    c.kept.leg = 'over';
    // And that is the last anybody hears of it.
    emit(world, { type: 'cost', act: 'rings', hero: h.id });
  }
  if (v.rang !== null && world.t - v.rang > OVER && !c.gone) {
    c.gone = true;
    emit(world, { type: 'cost', act: 'go', part: 'over' });
  }
}

/** One sixtieth of a second of it. */
export function stepLinen(world: World, given: readonly Intent[], dt: number, hem: Hem['lit']): void {
  const c = costOf(world);
  const v = village(world);
  const f = f_(world);
  chatter(world, dt);
  const h = world.heroes[0] as Hero;
  switch (c.part) {
    case 'lane':
      lane(world, given, dt, hem);
      if (c.part === 'lane') along(world, dt);
      break;
    case 'asked':
      asked(world, dt);
      break;
    case 'rises':
      comesUp(world, dt);
      break;
    default:
      bell(world, given, dt);
  }
  for (const s of f.souls) {
    if (s.act === 'gone') continue;
    if (s.pos.x < -90) {
      // Nobody over there has any idea.
      s.st += dt;
      s.hush = Math.max(0, s.hush - dt);
      continue;
    }
    if (s.key !== 'marl' && !s.to) s.eyes = c.part === 'rises' ? up(world, s) : { x: h.pos.x, y: h.pos.y + 1.5, z: h.pos.z };
    stepSoul(world, s, dt);
    s.pos.y = world.ground(s.pos.x, s.pos.z);
  }
  if (world.rival && c.it) {
    c.it.t += dt;
    c.it.eyes = c.part === 'rises' ? up(world, null) : { x: h.pos.x, y: h.pos.y + 1.5, z: h.pos.z };
    const { away, from = 0, m = 1 } = c.used;
    const look = OVER_THERE[Math.max(0, c.kept.given.length - 1) % OVER_THERE.length] as (typeof OVER_THERE)[number];
    if (c.part !== 'bell') follow(world, dt, c.part === 'lane' && away ? { ...beside(from, -m), look } : null);
  }
  void v;
  void smooth;
  void say;
  void keepOnHill;
}
/** At whichever of them is coming up. */
function up(world: World, s: Soul | null): Vec3 {
  const c = costOf(world);
  const v = village(world);
  const now = v.houses.filter((h) => h.at !== null && c.t >= h.at).at(-1);
  if (!now || (s && s.id === now.who && c.t - (now.at ?? 0) < 1)) return { x: STONE.x, y: hillY(STONE.x, STONE.z) + 1.3, z: STONE.z };
  const at = HOUSES[now.id];
  return { x: at.x, y: hillY(at.x, at.z) + 2, z: at.z };
}
/** The three of them that are coming up with her, and one that can't go as fast as that. */
function along(world: World, dt: number): void {
  const f = f_(world);
  const h = world.heroes[0] as Hero;
  void dt;
  const { best } = village(world);
  // Whoever it is has gone on in front.
  if (costOf(world).t > 3) {
    best.forEach((k, i) => {
      const s = f.souls.find((q) => q.key === k);
      if (!s || s.act !== 'stand' || flat(s.pos, STONE) < 4) return;
      const p = { x: STONE.x - Math.sin(STONE.yaw) * (1.9 + i * 0.7), z: STONE.z - Math.cos(STONE.yaw) * (1.9 + i * 0.7) };
      s.act = 'walk';
      s.to = { ...p, yaw: STONE.yaw, act: 'stand', pace: k === 'pell' ? 5.2 : 3.4 };
    });
  }
  for (const [k, side, back, pace] of [['pell', 1.25, 0.4, 5], ['lark', 2.3, 1.3, 4.2], ['tack', -2.7, 1.5, 3.6], ['enid', 0.8, 3.2, 1.5]] as const) {
    const s = f.souls.find((q) => q.key === k);
    if (!s || s.act === 'gone' || (best.includes(k) && costOf(world).t > 3)) continue;
    const [fx, fz] = [Math.sin(h.yaw), Math.cos(h.yaw)];
    const to = { x: h.pos.x - fx * back - fz * side, z: h.pos.z - fz * back + fx * side };
    const d = flat(s.pos, to);
    if (d > 1.6 || (s.to && d > 0.5)) {
      s.act = s.act === 'walk' ? 'walk' : 'walk';
      s.to = { x: to.x, z: to.z, yaw: h.yaw, act: 'stand', pace: clamp(d * 1.3, 0.9, pace) };
    }
  }
}

/** Which way there is to go, for anybody who hasn't any idea. */
export function whereOnHill(world: World, h: Hero, wants: Wants): Todo {
  const c = costOf(world);
  const { kept } = c;
  const v = village(world);
  if (c.part === 'lane') {
    const keeps = wants.keeps ?? 'none';
    const n = kept.pieces.findIndex((p) => !kept.given.some((g) => g.part === p.said.part) && (keeps === 'none' || (keeps !== 'all' && !keeps.includes(p.said.part))));
    if (n < 0) return { at: STONE, do: 'go' };
    const at = HUNG[n % HUNG.length] as (typeof HUNG)[number];
    return { at: { x: at.x + Math.sin(at.yaw) * 1.3, z: at.z + Math.cos(at.yaw) * 1.3 }, do: 'glimpse' };
  }
  if (c.part === 'bell' && v.rang === null) return v.hung ? { at: h.pos, do: c.t - c.n > 3.6 ? 'ring' : 'wait' } : { at: about(1.2, 0.1), do: 'ring' };
  return { at: h.pos, do: 'wait' };
}
