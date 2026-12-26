// Everything past the field gate: the night road with six lamps on it, and the town it goes to. This is
// what there is and who is in it. What happens on the road is in `road.ts`, and in the town, in `town.ts`.

import type { Offer } from './firsthand.ts';
import type { Visit } from './visit.ts';
import { bonfire } from './bonfire.ts';
import type { Camp } from './camp.ts';
import { freshLife, type Life } from './legend.ts';
import { floorAt, pushOut } from './solids.ts';
import { CROWD_POST, DAY_POST, DUSK_STOPS, DUSK_VIGIL, SOUL_KEYS, STOPS, VIGILS, duchessOf, furnitureOf, isHill, isStray, makeSoul, nightPosts, type AnyKey, type HillKey, type LampKind, type Post, type Soul, type SoulAct, type SoulKey, type Stop, type StrayKey } from './souls.ts';
import { taleOfTheFerry } from './legend.ts';
import { setState } from './harm.ts';
import type { Tale } from './tale.ts';
import { BOAT, MILES, PORT, beside, holdIn, nameboard, solidsOfRoad, solidsOfTown, treadY } from './valley.ts';
import type { Solid, World } from './types.ts';
import { clamp, flat, lerp, turn, wrap, yawTo, type Vec3 } from './vec.ts';

export interface Lamp {
  stop: number;
  kind: LampKind;
  pos: Vec3;
  lit: boolean;
  /** Seconds since it last changed its mind. */
  t: number;
}

/** The story itself, between one mouth and the next. */
export interface Moth {
  pos: Vec3;
  /** Coming out of somebody, on the wing, knocked about, over the wall with it, or looking for her. */
  mode: 'lift' | 'fly' | 'reel' | 'in' | 'seek';
  t: number;
  /** How far down the road it is, in metres, and how fast it is going. */
  miles: number;
  speed: number;
  /** Where it set off from, so that it can be seen to. */
  from: Vec3;
}

/** Somebody has the floor. */
export interface Speech {
  stop: number;
  t: number;
  lines: { at: number; who: number; text: string; change: boolean }[];
  /** How many of them have been said. */
  said: number;
  long: number;
  /** The story as it will be when they have done with it. */
  after: Tale;
  /** The part that matters has been said. */
  changed: boolean;
}

/** The last man, for as long as he can keep it up. */
export interface Runner {
  who: number;
  mode: 'run' | 'gasp' | 'spent' | 'trudge' | 'in';
  t: number;
  miles: number;
  stop: number | null;
  /** How many of the things he has to say he has said. */
  said: number;
}

/** All the parts of a town that anything can happen to. */
export interface Town {
  /** It has got here, and when. */
  heard: number | null;
  /** The gate of the town: how far open it is, and how far they have got with finding out who wants it opened. */
  gates: { open: number; t: number; asked: number };
  /** She is turning into it: how long for, what is still to come, whether she walked in through the gate to do it, and how much room they have given her. */
  becoming: { t: number; hero: number; said: Tale['details']; shade: number; done: number; gate: boolean; named: boolean; asked: boolean; room: number; /** How long everybody is going to be lost for words. */ wait: number } | null;
  /** How far up the water-gate is, from jammed to right out of the way; what did it, and when. */
  /** `lift` while she has hold of it. */
  port: { up: number; how: string | null; t: number; by: number; lift: boolean };
  boat: { u: number; v: number; aground: boolean; sunk: boolean; t: number };
  /** The door of the cottage, and how somebody is getting on with it. */
  door: { how: string | null; t: number; heaves: number; hero: number; at: 'shut' | 'open' | 'jammed' | 'off' | 'stuck' | 'done'; said: number; /** She was on her way out. */ out: boolean };
  porridge: { mode: 'no' | 'coming' | 'out' | 'eaten'; t: number };
  line: { up: boolean; t: number; on: number | null };
  cart: { how: 'whole' | 'burning' | 'burnt' | 'spilt'; t: number };
  well: { dry: number };
  landing: { whole: boolean; t: number };
  song: { t: number; verse: number; hush: number; knocks: number };
  /** When anybody may next come up to her, and whose turn it is. */
  next: number;
  round: number;
  /** Somebody has gone in and sat down, at a table where she is known. */
  visit: Visit | null;
  /** Everybody has got something to eat. */
  fed: number | null;
  slip: number;
  /** When she can next find that she is holding something that isn't hers. */
  taken: number;
  /** Whoever has got here. */
  here: AnyKey[];
  /** Whichever of the heroes have been told who they are. */
  turned: number[];
}

export interface Country {
  /** She has been let out. From here on the edge of the world is wherever `valley.ts` says it is. */
  open: boolean;
  /** Who is where along the road tonight, in the order she will come to them. */
  stops: readonly Stop[];
  /** It is the evening she got wet, and not a night at all to begin with. */
  dusk: boolean;
  lamps: Lamp[];
  souls: Soul[];
  tale: Tale | null;
  /** One for everybody anybody has got a story about, when there is more than one of them. */
  tales: Tale[];
  moth: Moth | null;
  speech: Speech | null;
  runner: Runner | null;
  /** Which stops have told it, in the order they did, and which of them have spoken to her, before and after. */
  told: number[];
  passed: number[];
  warned: number[];
  rung: number[];
  /** How far down the road the furthest of them has ever been, in metres. */
  far: number;
  /** Nought is the middle of the night, one is the sun coming in at the gate, and it goes on from there. */
  day: number;
  town: Town;
  life: Life[];
  /** And of whoever has been here before, and isn't tonight. */
  absent: Life | null;
  /** The night, if it is one with a fire in it, and company. */
  camp: Camp | null;
  /** Somebody who has met her has got the end of one of them in one hand, and is waiting to be told. */
  offer: Offer | null;
  /** Whoever has just been right to the end of one, and hasn't said anything yet. */
  saw: { hero: number; t: number } | null;
  /** Which of the people who have scissors have used them today. */
  snipped: number[];
}

const freshTown = (): Town => ({
  heard: null,
  gates: { open: 0, t: 0, asked: 0 },
  becoming: null,
  port: { up: 0, how: null, t: 0, by: 0, lift: false },
  boat: { u: -12.6, v: 0.9, aground: false, sunk: false, t: 0 },
  door: { how: null, t: 0, heaves: 0, hero: 0, at: 'open', said: 0, out: false },
  porridge: { mode: 'no', t: 0 },
  line: { up: true, t: 0, on: null },
  cart: { how: 'whole', t: 0 },
  well: { dry: 0 },
  landing: { whole: true, t: 0 },
  song: { t: 0, verse: 0, hush: 0, knocks: 0 },
  next: 0,
  round: 0,
  visit: null,
  fed: null,
  slip: 0,
  taken: 0,
  here: [],
  turned: [],
});

/** Where a lamp is: so far along from whoever sits by it, and so far to the river's side of them, and so high. */
export function lampAt(stop: number, stops: readonly Stop[] = STOPS): Vec3 {
  const s = stops[stop] as Stop;
  const p = beside(s.at, s.off);
  const [along, river, high] = s.light;
  const x = p.x + Math.sin(p.yaw) * along - Math.cos(p.yaw) * river;
  const z = p.z + Math.cos(p.yaw) * along + Math.sin(p.yaw) * river;
  return { x, y: treadY(x, z) + high, z };
}

/** How far along the road, in joints, somewhere so many metres down it is. */
export function jointAt(miles: number): number {
  if (miles <= 0) return 0;
  let k = 1;
  while (k < MILES.length - 1 && (MILES[k] as number) < miles) k++;
  const [a, b] = [MILES[k - 1] as number, MILES[k] as number];
  return k - 1 + clamp((miles - a) / Math.max(1e-6, b - a), 0, 1);
}
/** So many metres down the road, and so far to the river's side. */
export const downRoad = (miles: number, off = 0): { x: number; z: number; yaw: number } => beside(jointAt(miles), off);

/** What anybody on the road is sitting on, and what is standing next to them. */
function solidsOfStops(stops: readonly Stop[]): Solid[] {
  const out: Solid[] = [];
  const posts = nightPosts(stops);
  const [sheep, put] = [duchessOf(stops), furnitureOf(stops)];
  stops.forEach((s, i) => {
    const p = posts[s.key as SoulKey] as Post;
    const l = lampAt(i, stops);
    const y = treadY(p.x, p.z);
    const round = (id: string, x: number, z: number, r: number, high: number): void => void out.push({ id, x, z, yaw: 0, hx: 0, hz: 0, r, y0: y - 1, y1: y + high, stand: false, blocks: false, breaks: false, low: false });
    if (s.lamp === 'fire') round(`lamp${i}`, l.x, l.z, 0.42, 0.5);
    else if (s.lamp !== 'jars' && s.lamp !== 'window') round(`lamp${i}`, l.x, l.z, 0.13, 1.2);
  });
  const off = (at: number, o: number): { x: number; z: number; yaw: number } => beside(at, o);
  const box = (id: string, p: { x: number; z: number; yaw: number }, hx: number, hz: number, high: number, blocks = false): void =>
    void out.push({ id, x: p.x, z: p.z, yaw: p.yaw, hx, hz, r: 0, y0: treadY(p.x, p.z) - 2, y1: treadY(p.x, p.z) + high, stand: false, blocks, breaks: false, low: false });
  out.push({ id: 'duchess', x: sheep.x, z: sheep.z, yaw: 0, hx: 0, hz: 0, r: 0.46, y0: treadY(sheep.x, sheep.z) - 1, y1: treadY(sheep.x, sheep.z) + 0.6, stand: false, blocks: false, breaks: false, low: false });
  // The pedlar's cart, the boat the boatmen have turned over to lean on, and the hut on the bridge.
  box('pedlarcart', off(...put.cart), 0.62, 0.95, 1.5, true);
  box('upturned', off(...put.boat), 0.62, 1.7, 0.8);
  box('tollhut', off(42.4, -4.15), 0.8, 0.85, 2.6, true);
  return out;
}

/** One evening that doesn't stop at the field gate. */
export function openCountry(world: World, dusk = false): World {
  const stops = dusk ? DUSK_STOPS : STOPS;
  const vigil = dusk ? DUSK_VIGIL : (VIGILS[world.seed % VIGILS.length] as readonly SoulKey[]);
  const posts = nightPosts(stops);
  const souls = SOUL_KEYS.map((k) => makeSoul(k, posts[k] ?? DAY_POST[k]));
  world.ground = treadY;
  for (const s of souls) s.pos.y = treadY(s.pos.x, s.pos.z);
  world.solids.push(...solidsOfRoad(), ...solidsOfStops(stops), ...solidsOfTown());
  world.country = {
    open: false,
    stops,
    dusk,
    lamps: stops.map((s, i) => ({ stop: i, kind: s.lamp, pos: lampAt(i, stops), lit: vigil.includes(s.key as SoulKey), t: 99 })),
    souls,
    tale: null,
    tales: [],
    moth: null,
    speech: null,
    runner: null,
    told: [],
    passed: [],
    warned: [],
    rung: [],
    far: 0,
    day: 0,
    town: freshTown(),
    life: world.heroes.map((h) => freshLife(h.id)),
    absent: null,
    camp: null,
    offer: null,
    saw: null,
    snipped: [],
  };
  return world;
}

/** The whole of an evening, from the bonfire to breakfast. */
export const evening = (seed: number, heroes = 1): World => openCountry(bonfire(seed, heroes));
/** It is all happening after whatever it is happening after; and that has got a board up by the road, which people walk into. */
export function comesAfter(world: World, past: World['past']): World {
  world.past = past;
  const by = 'nameboard';
  if (past.length && world.country && !world.first && !world.upland && !world.solids.some((s) => s.id === by)) world.solids.push(nameboard());
  return world;
}

/** How far along the road she is when it is next worth looking at. */
const SETS_OUT = 3.2;
/** The road, on the evening she got wet. There is nobody in the field, and nobody has ever heard of her. */
export function duskRoad(seed: number): World {
  const world = openCountry(bonfire(seed), true);
  const c = world.country as Country;
  world.phase = 'road';
  world.phaseT = 0;
  world.ending = 'told';
  c.open = true;
  c.day = -1;
  c.tale = taleOfTheFerry(0);
  for (const p of world.people) setState(p, 'gone');
  for (const h of world.heroes) {
    const at = downRoad(SETS_OUT, 0);
    h.pos = { x: at.x, y: treadY(at.x, at.z), z: at.z };
    h.yaw = h.view = at.yaw;
    h.dry = { ...h.pos };
  }
  return world;
}

export const soul = (world: World, key: SoulKey | StrayKey | HillKey): Soul => {
  const { souls } = world.country as Country;
  const there = isStray(key) || isHill(key) ? undefined : souls[SOUL_KEYS.indexOf(key)];
  return (there?.key === key ? there : souls.find((s) => s.key === key)) as Soul;
};
export const soulBy = (world: World, id: number): Soul | undefined => (world.first?.souls ?? world.country?.souls)?.find((s) => s.id === id);

// ---------------------------------------------------------------- walking about

/** Off you go, then. */
export function send(s: Soul, x: number, z: number, act: SoulAct = 'stand', yaw: number | null = null, pace = 1.7): void {
  s.to = { x, z, yaw, act, pace };
  s.act = 'walk';
  s.st = 0;
  s.stuck = 0;
}
/** A step or two, without taking their eyes off it, and already doing whatever they are doing. */
export function edge(s: Soul, x: number, z: number, act: SoulAct, pace = 1.3): void {
  s.to = { x, z, yaw: null, act, pace, facing: true };
  s.act = act;
  s.st = 0;
  s.stuck = 0;
}
export const sendHome = (s: Soul, pace = 1.5): void => {
  const act: SoulAct = s.post.seat > 0 ? 'sit' : 'stand';
  if (flat(s.pos, s.post) < 0.3) {
    s.act = act;
    s.st = 0;
    s.to = null;
  } else send(s, s.post.x, s.post.z, act, s.post.yaw, pace);
};
/** Puts somebody somewhere, when nobody is looking. */
export function put(s: Soul, at: Post, act: SoulAct = at.seat > 0 ? 'sit' : 'stand'): void {
  s.post = { ...at };
  s.pos = { x: at.x, y: treadY(at.x, at.z), z: at.z };
  s.vel = { x: 0, y: 0, z: 0 };
  s.yaw = at.yaw;
  s.act = act;
  s.st = 0;
  s.to = null;
}
/** Everybody to their places, before she comes round the corner. */
export function assemble(world: World, posts: Record<SoulKey, Post>, who: readonly SoulKey[] = SOUL_KEYS): void {
  for (const k of who) put(soul(world, k), posts[k]);
}
export { CROWD_POST, DAY_POST };

const RADIUS = 0.28;
/** Where each of them was when anybody last looked to see how high the ground was. It hasn't moved, if they haven't. */
const STOOD = new WeakMap<Soul, { x: number; z: number }>();
/** What anybody can do without getting up. */
const SEATED: ReadonlySet<SoulAct> = new Set<SoulAct>(['sit', 'sleep', 'tell', 'listen', 'gape']);

export function stepSoul(world: World, s: Soul, dt: number): void {
  s.st += dt;
  s.hush = Math.max(0, s.hush - dt);
  if (s.act === 'gone') return;
  let [wx, wz] = [0, 0];
  if (s.to) {
    const d = flat(s.pos, s.to);
    if (d < 0.14 || s.stuck > (s.to.facing ? 0.5 : 2.6)) {
      s.act = s.to.act;
      if (!s.to.facing) s.st = 0;
      if (s.to.yaw !== null) s.post = { ...s.post };
      const face = s.to.yaw;
      s.to = null;
      if (face !== null) s.eyes = null;
      if (face !== null) s.yaw = turn(s.yaw, face, 0.5);
    } else {
      let a = yawTo(s.pos, s.to);
      // Walked into something: round it, always by the same side.
      if (s.stuck > 0.2 && !s.to.facing) a += (s.id % 2 ? 1 : -1) * Math.min(1.7, 0.7 + s.stuck);
      const v = Math.min(s.to.pace, Math.max(0.5, d * 3));
      wx = Math.sin(a) * v;
      wz = Math.cos(a) * v;
    }
  }
  const k = Math.min(1, 9 * dt);
  s.vel.x = lerp(s.vel.x, wx, k);
  s.vel.z = lerp(s.vel.z, wz, k);
  const [x0, z0] = [s.pos.x, s.pos.z];
  s.pos.x += s.vel.x * dt;
  s.pos.z += s.vel.z * dt;
  if (s.to) {
    pushOut(world, s.pos, RADIUS * (s.size ?? 1), 1.5 * (s.size ?? 1));
    if (world.place) world.place.hold(s.pos, RADIUS);
    else if (!world.first) holdIn(s.pos, RADIUS);
    for (const o of world.first?.souls ?? (world.country as Country).souls) {
      if (o === s || o.act === 'gone') continue;
      const d = flat(o.pos, s.pos);
      if (d > 0.62 || d < 1e-4) continue;
      const by = (0.62 - d) * (o.to ? 0.5 : 0.9);
      s.pos.x += ((s.pos.x - o.pos.x) / d) * by;
      s.pos.z += ((s.pos.z - o.pos.z) / d) * by;
    }
    const went = Math.hypot(s.pos.x - x0, s.pos.z - z0);
    const meant = Math.hypot(s.vel.x, s.vel.z) * dt;
    s.stuck = meant > 0.6 * dt && went < meant * 0.5 ? s.stuck + dt : Math.max(0, s.stuck - 0.5 * dt);
  }
  const was = STOOD.get(s);
  if (!was || world.first || Math.abs(was.x - s.pos.x) + Math.abs(was.z - s.pos.z) >= 1e-4) {
    STOOD.set(s, { x: s.pos.x, z: s.pos.z });
    s.pos.y = floorAt(world, s.pos.x, s.pos.z, world.ground(s.pos.x, s.pos.z) + 0.2);
  }
  const v = Math.hypot(s.vel.x, s.vel.z);
  // Nobody turns the whole way round on a chair to look at anybody.
  const sat = !s.to && s.post.seat > 0.1 && SEATED.has(s.act);
  if (s.to && !s.to.facing && v > 0.4) s.yaw = turn(s.yaw, Math.atan2(s.vel.x, s.vel.z), 7 * dt);
  else if (s.eyes && s.act !== 'sleep') {
    const to = yawTo(s.pos, s.eyes);
    s.yaw = turn(s.yaw, sat ? s.post.yaw + clamp(wrap(to - s.post.yaw), -0.5, 0.5) : to, (sat ? 1.6 : 3.6) * dt);
  } else if (!s.to) s.yaw = turn(s.yaw, s.post.yaw, 2 * dt);
  s.stride += v * dt;
}

export { BOAT, PORT };
