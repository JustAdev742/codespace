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
import { BELL, GATE, HOUSES, LANE, hillY, keepOnHill, solidsOfHill, type HouseId } from './hill.ts';
import type { Life } from './legend.ts';
import { chatter, costOf, first, freshReckoning, holdHer, letHer, long, onto, script, soon, speak, whoIs, type Todo, type Wants } from './reckon.ts';
import { HILL_KEYS, SOUL_KEYS, STRAY_KEYS, idOf, makeSoul, type AnyKey, type Soul } from './souls.ts';
import { follow, walkHer } from './tenter.ts';
import type { Hero, Intent, World } from './types.ts';
import { clamp, flat, lerp, smooth, turn, yawTo, type Vec3 } from './vec.ts';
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
const FROM = 32.5;
/** Where the first of them is lying, the one that was poured that morning. Nobody mentions it. */
export const IN_THE_GRASS = (() => {
  const p = down(3.4, 3.5);
  return { x: p.x, z: p.z, yaw: p.yaw + 2.3 };
})();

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
  Object.assign(f.quiet, { x: STONE.x, z: STONE.z, front: 0, red: 0, name: 1 });
  w.solids = [];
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
    houses: [], front: -20, names: kept.asked.map((n) => NAMES[n] ?? ''), asking: 0, best: asker, marl: 'known', hung: false, rang: null,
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
  asker.forEach((k, i) => {
    const p = spot(0.95, i ? -0.75 : 0.12);
    stand(k, p.x, p.z, lane);
  });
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
    emit(world, { type: 'cost', act: 'given', hero: h.id, part: p.said.part, n: at });
    c.later = c.later.filter((l) => l.at < world.t + 0.2);
    soon(world, 4.2, whoIs(to === 'Hem' ? 'nettle' : (W.TELLERS[k % W.TELLERS.length] as AnyKey)), W.THEIRS[p.said.thing], 'talk');
  });
  const h = world.heroes.reduce((a, b) => (flat(b.pos, STONE) < flat(a.pos, STONE) ? b : a));
  if (flat(h.pos, STONE) > 2.5 || c.later.some((l) => l.at - world.t < 4)) return;
  c.later = [];
  onto(world, 'asked');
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
    t += 1.9;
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
    t += long(h.text) + 1.5;
    if (h.id === 'foundry' && h.how === 'known') {
      soon(world, t, h.who, W.HUMS[1] as string);
      t += long(W.HUMS[1] as string) + 1.4;
    }
  });
  c.used.over = t + 1.2;
  soon(world, t + 2.4, whoIs(best), W.HANG_IT);
  for (const h of world.heroes) letHer(h);
}
/** How far it has to have got for all of that one to be there. */
const reach = (id: HouseId): number => Math.hypot(HOUSES[id].x - STONE.x, HOUSES[id].z - STONE.z) + HOUSE;

function comesUp(world: World, dt: number): void {
  const c = costOf(world);
  const v = village(world);
  const f = f_(world);
  let to = 4;
  for (const h of v.houses) if (h.at !== null && c.t >= h.at) to = Math.max(to, reach(h.id));
  // And all the way down to the water, once they have finished.
  if (c.t > (c.used.over ?? 0)) to = 64;
  v.front += clamp((to - v.front) * 0.9, 0, 9.5) * dt;
  f.quiet.front = v.front;
  const inside = (id: HouseId): boolean => v.houses.some((h) => h.id === id && h.how !== null && h.at !== null && v.front > reach(id) - 4);
  // Nothing comes up through anybody.
  const up = ORDER.filter(inside);
  if (up.length !== (c.used.up ?? 0)) {
    c.used.up = up.length;
    world.solids = solidsOfHill().filter((s) => !(ORDER as readonly string[]).includes(s.id) || up.includes(s.id as HouseId)).filter((s) => v.front > Math.hypot(s.x - STONE.x, s.z - STONE.z) + 3);
    emit(world, { type: 'cost', act: 'risen', n: up.length, part: up.at(-1) ?? '' });
  }
  if (c.t > (c.used.over ?? 0) && first(world, 'marl')) {
    // Whoever it is that was humming. She has got her back to them.
    const p = { x: BELL.x + 1.5, z: BELL.z - 1.1 };
    let s = f.souls.find((q) => q.key === 'marl');
    const post = { ...p, yaw: yawTo(p, BELL), seat: 0 };
    if (!s) f.souls.push((s = makeSoul('marl', post)));
    Object.assign(s, { post, pos: { ...p, y: hillY(p.x, p.z) }, yaw: post.yaw, act: 'stand', st: 0, to: null, eyes: { x: BELL.x, y: hillY(BELL.x, BELL.z) + 2.3, z: BELL.z } });
    emit(world, { type: 'cost', act: 'hums', who: s.id, part: v.marl });
    onto(world, 'bell');
    c.used.over = -1;
  }
}

/** She takes it off her back, and puts it back where it goes. */
export function rungOnHill(world: World, h: Hero): void {
  const c = costOf(world);
  const v = village(world);
  if (c.scene !== 'linen' || c.part !== 'bell' || v.rang !== null) return;
  if (flat(h.pos, BELL) > 2.1) return;
  if (!v.hung) {
    v.hung = true;
    c.n = c.t;
    holdHer(h);
    h.yaw = yawTo(h.pos, BELL);
    emit(world, { type: 'cost', act: 'hangs', hero: h.id });
    return;
  }
}
function bell(world: World, given: readonly Intent[], dt: number): void {
  const c = costOf(world);
  const v = village(world);
  comesUp(world, dt);
  const near = world.heroes.filter((h) => flat(h.pos, BELL) < 2.1);
  if (!v.hung) return;
  const h = near[0] ?? (world.heroes[0] as Hero);
  h.yaw = turn(h.yaw, yawTo(h.pos, BELL), 6 * dt);
  const pulls = given.some((i) => i.ring || i.strike || i.jump);
  if (v.rang === null && c.t - c.n > 3.4 && pulls) {
    v.rang = world.t;
    c.later = [];
    c.kept.leg = 'over';
    // And that is the last anybody hears of it.
    emit(world, { type: 'cost', act: 'rings', hero: h.id });
  }
  if (v.rang !== null && world.t - v.rang > 13 && !c.gone) {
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
      along(world, dt);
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
    if (s.key !== 'marl' && !s.to) s.eyes = c.part === 'rises' ? up(world, s) : { x: h.pos.x, y: h.pos.y + 1.5, z: h.pos.z };
    stepSoul(world, s, dt);
    s.pos.y = world.ground(s.pos.x, s.pos.z);
  }
  if (world.rival && c.it) {
    c.it.t += dt;
    c.it.eyes = c.part === 'rises' ? up(world, null) : { x: h.pos.x, y: h.pos.y + 1.5, z: h.pos.z };
    follow(world, dt);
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
  for (const [k, side, back, pace] of [['pell', 1.2, 0.5, 5], ['lark', -1.6, 1.0, 4.2], ['tack', -2.1, 2.2, 3.6], ['enid', 1.0, 3.0, 1.5]] as const) {
    const s = f.souls.find((q) => q.key === k);
    if (!s || s.act === 'gone') continue;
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
  if (c.part === 'bell' && v.rang === null) return v.hung ? { at: h.pos, do: c.t - c.n > 3.6 ? 'ring' : 'wait' } : { at: { x: BELL.x - 1.1, z: BELL.z + 1.1 }, do: 'ring' };
  return { at: h.pos, do: 'wait' };
}
