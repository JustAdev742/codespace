// Carding Gap. Somebody was rude to a woman once, and it has been told so often since that he is thirteen metres
// high and nobody can get past him. There are ten people in front of him waiting to be let through, and he is
// exactly as big as however many of them are thinking about him.
//
// There are five ways it can end. Three of them need other people to say something.

import { meets } from './firsthand.ts';
import { LIKE_THE_SHEEP } from './words/visit.ts';
import { bonfire } from './bonfire.ts';
import { FIRST_NIGHT, tagAlong, type Before } from './camp.ts';
import { openCountry, send, soul, stepSoul, type Country } from './country.ts';
import { lightIt, solidsOfDrove, stepDrove, windowsOf } from './drove.ts';
import { struckOnStage, surely, swungOnStage } from './fair.ts';
import { boards, solidsOfFair } from './fairground.ts';
import { glimpse, PART_HEIGHT } from './glimpse.ts';
import { emit, knock, outOfIt, say, setState } from './harm.ts';
import { hurt } from './hero.ts';
import { stepHem, freshHem, rungInHem, type Hem } from './hem.ts';
import { eyeOf } from './knots.ts';
import { has } from './legend.ts';
import { take } from './lines.ts';
import { HELD_UP, loadOf, stepLoad, type Load } from './load.ts';
import { makePerson } from './bonfire.ts';
import { face, steer, walkTo } from './people.ts';
import { dragAlong, whoIsBehind } from './second.ts';
import { floorAt, keepIn, over, pushOut } from './solids.ts';
import { idOf, makeSoul, type Post, type Soul } from './souls.ts';
import { ledger, type Answer, type Ledger, fameOf } from './talk.ts';
import type { Saying } from './tale.ts';
import { THERE } from './there.ts';
import type { Blow, Hero, Person, Rude, Solid, StandingProp, World } from './types.ts';
import { FORD, HEM, NORTH, QUEUE, SHELF, STOOL, STUCK, UPLAND, gap, gapYaw, inGap, placeIn, propsOfUpland, solidsOfUpland, upAt, uplandY, wetAt } from './upland.ts';
import { approach, clamp, flat, lerp, smooth, turn, wrap, yawTo, type Vec3 } from './vec.ts';
import * as W from './words/gap.ts';

/** What is left of him when nobody is looking: five foot four, on a stone. And how many times that he is when everybody is. */
export const LEAST = 0.12;
/** Where he sits. */
export const SEAT = { s: 1, q: 0.5 } as const;
/** How many of them have to laugh before it is true, and how long it lasts. */
const LAUGHS = 4;
const STICKS = 6.5;
/** How small he has to be before anybody can hurt him, how long he goes on saying ow, and how many times it takes. */
const SOFT = 0.62;
const SORE = 1.25;
export const KNOCKS = 4;
/** Half of him is people who aren't here. The other half is the queue. */
export const HALF = 0.46;
/** And what is left of whatever there was, each time somebody has been seen to knock some of it off him. */
const KNOCKED = [1, 0.78, 0.6, 0.44, 0] as const;
/** How much warning there is of his hand. */
export const LIFTS = 1.0;
/** How long it is before people up here have forgotten what they were shouting about. */
const FORGETS = 18;

export type Act = 'sit' | 'breathe' | 'insult' | 'raise' | 'slap' | 'hurt' | 'told';

export interface Grutch {
  /** How big, from LEAST to one. */
  k: number;
  act: Act;
  t: number;
  /** Seconds until he next has something to say, and until his hand is any use to him. */
  next: number;
  idle: number;
  /** What he is on his way to saying, and to whom. Nobody, and it is only for the queue. */
  rude: { id: Rude | null; to: number | null } | null;
  /** He has said it, and they are making up their minds. */
  echo: { t: number; id: Rude; to: number } | null;
  slap: { x: number; z: number; r: number; done: boolean } | null;
  hits: number;
  sore: number;
  /** How far up his right knee is. Nought is in the way, one is an arch. */
  knee: number;
  lift: boolean;
  /** Which way he is looking. */
  eyes: Vec3;
  /** Where his left hand is, and where it is going. */
  palm: Vec3;
  reach: Vec3 | null;
  /** How much gold there is round the edges of him, and how much he is crying. */
  gold: number;
  weep: number;
  said: number;
}

/** Somewhere she can make somebody else look like something. */
export interface Frame {
  id: 'lamb' | 'bede';
  pos: Vec3;
  /** Whoever would say so, and whether they would this minute. */
  witness: number;
  now: boolean;
}

export interface Upland {
  t: number;
  answer: Answer | null;
  /** When it was over, if it is. */
  settled: number | null;
  grutch: Grutch;
  /** Who is in the queue, from the front. */
  file: readonly number[];
  /** How many of the things they have to say to her each of them has said. */
  spoke: Record<number, number>;
  scene: { how: Answer; t: number; said: number } | null;
  loads: Load[];
  /** The last press of each, for each of them. */
  meant: { ring: number; strike: number }[];
  free: boolean;
  /** Who has got the lamb: a ledge, her, him, or whoever she belongs to. */
  lamb: 'ledge' | 'borne' | 'palm' | 'home';
  frames: Frame[];
  /** Something that has set off over the hill. */
  moth: { t: number; from: Vec3 } | null;
  /** Whether the child has been told what there is of her, and what she did about it. */
  pell: { at: 'with' | 'told' | 'under' | 'over'; t: number; n: number };
  /** Lines waiting for somebody to have finished the one before. */
  later: { at: number; who: number; text: string; how: 'shout' | 'talk' | 'mutter' }[];
  quiet: number;
  calm: number;
  behind: number;
  /** How big a legend she came up with, and who gets how much of the talk because of it. */
  fame: number;
  talk: Ledger;
  hem: Hem;
  /** Nought at the bottom of the hill, and one at the fire. */
  far: number;
  /** Whichever of them it was who did it, and everything else the night wants to know about her. */
  by: number;
  before: Before;
  /** What has been shouted up to her from the bottom, and how many windows there were alight up there when anybody last counted. */
  hailed: string[];
  windows: number;
  /** How far an old man has got with showing her how to swing something, and whether he is about to say something about it. */
  swing: { n: number; t: number; on: boolean; due: number | null };
}

const upOf = (world: World): Upland => world.upland as Upland;
export const HIM = idOf('grutch');
const WHO: Record<number, number> = { [W.HIM]: HIM, [W.PIES]: idOf('ounce'), [W.GIRL]: idOf('nettle'), [W.DROVER]: idOf('tup') };
const G0 = upAt(SEAT.s, SEAT.q);
/** How high the road is where he is. */
export const PASS = G0.y;

// ---------------------------------------------------------------- how much room he takes up

const limb = (s: Solid, a: readonly [number, number], b: readonly [number, number], half: number): void => {
  const [p, q] = [gap(a[0], a[1]), gap(b[0], b[1])];
  Object.assign(s, { x: (p.x + q.x) / 2, z: (p.z + q.z) / 2, yaw: yawTo(p, q), hx: half, hz: flat(p, q) / 2, r: 0 });
};
const nothing = (id: string): Solid => ({ id, x: G0.x, z: G0.z, yaw: 0, hx: 0, hz: 0, r: 0, y0: -99, y1: -99, stand: false, blocks: false, breaks: false, low: false });
const HIS = ['gr:seat', 'gr:legL', 'gr:legR', 'gr:sideN', 'gr:sideS', 'gr:bootL'];
/** How high it is under his knee: enough for a child that somebody has said there is nothing of, or for everybody. */
const LOW = 0.92;
const ARCH = 3.1;

/** He is exactly as much in the way as he looks. */
function fit(world: World): void {
  const g = upOf(world).grutch;
  const k = g.k;
  const [seat, legL, legR, sideN, sideS, bootL] = HIS.map((id) => world.solids.find((s) => s.id === id)) as [Solid, Solid, Solid, Solid, Solid, Solid];
  const at = gap(SEAT.s, SEAT.q);
  Object.assign(seat, { x: at.x, z: at.z, r: Math.max(0.34, 2.5 * k), y0: PASS - 1, y1: PASS + Math.max(1.1, 8.4 * k) });
  const big = k > 0.3;
  const under = PASS + (g.knee > 0.5 ? lerp(LOW, ARCH, (g.knee - 0.5) * 2) : k > 0.55 ? LOW : -1);
  // This one is kept in, so that anybody in the queue can see what he has got in that hand.
  limb(legL, [0.2, SEAT.q + 1.3 * k], [-6.6 * k, SEAT.q + 2.1 * k], 0.9 * k);
  Object.assign(legL, big ? { y0: PASS - 2, y1: PASS + 1.9 * k } : { y0: -99, y1: -99 });
  // And the boot on the end of it has fallen over, the same as he would have if there was any room.
  limb(bootL, [-6.9 * k, SEAT.q + 3.0 * k], [-6.7 * k, SEAT.q - 1.0 * k], 0.8 * k);
  Object.assign(bootL, big ? { y0: PASS - 2, y1: PASS + 2.3 * k } : { y0: -99, y1: -99 });
  limb(legR, [0.2, SEAT.q - 1.6 * k], [-6.6 * k, SEAT.q - 4.4 * k], 0.95 * k);
  Object.assign(legR, big ? { y0: under, y1: PASS + 4.4 * k } : { y0: -99, y1: -99 });
  // Either side of him there is a hand on a rock, for as long as his hands reach.
  const wide = k > 0.6;
  limb(sideN, [SEAT.s, SEAT.q - 2.2 * k], [SEAT.s, NORTH], 0.8);
  Object.assign(sideN, wide ? { y0: under, y1: PASS + 5 } : { y0: -99, y1: -99 });
  limb(sideS, [SEAT.s, SEAT.q + 2.2 * k], [SEAT.s, SHELF.q0 + 0.1], 0.8);
  Object.assign(sideS, wide ? { y0: PASS - 2, y1: PASS + 5 } : { y0: -99, y1: -99 });
}
/** How near she is to any of him. */
function touching(world: World, x: number, z: number, y: number, reach: number): boolean {
  return world.solids.some((s) => s.id.startsWith('gr:') && !s.id.startsWith('gr:side') && s.y1 > y && s.y0 < y + 1.9 && over(s, x, z, reach));
}

/** His hand, when he isn't using it for anything: held out for the toll. */
export const palmAt = (k: number): Vec3 => {
  const p = gap(SEAT.s - 5.7 * k, SEAT.q + 4.3 * k);
  return { x: p.x, y: PASS + Math.max(0.8, 3.2 * k), z: p.z };
};
/** And his eyes. */
export const hisEyes = (k: number): Vec3 => {
  const p = gap(SEAT.s - 2.4 * k, SEAT.q);
  return { x: p.x, y: PASS + Math.max(1.2, 6.1 * k), z: p.z };
};

// ---------------------------------------------------------------- the first evening up there

type Up = 'ounce' | 'grutch' | 'nettle' | 'tup' | 'rushen' | 'colley' | 'bede' | 'hask' | 'ivy';
/** Who there is up there: them, and nobody they would have to explain themselves to. */
export const UP_HERE: readonly Up[] = ['ounce', 'grutch', 'nettle', 'tup', 'rushen', 'colley', 'bede', 'hask', 'ivy'];
const POSTS: Record<Up, Post> = {
  ounce: { ...gap(STOOL.s, STOOL.q), yaw: gapYaw(-0.5), seat: STOOL.high },
  grutch: { ...gap(SEAT.s, SEAT.q), yaw: gapYaw(Math.PI), seat: 0.45 },
  nettle: { ...gap(-16.4, 5.3), yaw: gapYaw(0.75), seat: 0 },
  tup: { ...gap(31, 0.6), yaw: gapYaw(Math.PI), seat: 0 },
  rushen: { ...gap(HEM.well.s - 0.95, HEM.well.q - 0.75), yaw: gapYaw(-0.9), seat: 0 },
  colley: { ...gap(HEM.bench.s, HEM.bench.q - 1.3), yaw: gapYaw(-1.4), seat: 0 },
  bede: { ...gap(38, -6.2), yaw: gapYaw(), seat: 0 },
  hask: { ...gap(56, -19), yaw: gapYaw(Math.PI), seat: 0 },
  ivy: { ...gap(56.6, -20.4), yaw: gapYaw(Math.PI), seat: 0 },
};

const freshGrutch = (): Grutch => ({
  k: 1, act: 'sit', t: 0, next: 3.4, idle: 0, rude: null, echo: null, slap: null, hits: 0, sore: 0, knee: 0, lift: false,
  eyes: { ...placeIn(0), y: PASS + 1.4 }, palm: palmAt(1), reach: null, gold: 0, weep: 0, said: 0,
});

/** Where she comes up out of the river country. */
export const COMES_UP = { s: -54, q: 3.2 } as const;

/** The evening after the last one. `said` is what the last town was calling each of them when they left it. */
export function theGap(seed: number, heroes = 1, said: readonly (readonly Saying[])[] = [], before: Before = FIRST_NIGHT): World {
  const world = openCountry(bonfire(seed, heroes));
  const c = world.country as Country;
  // And whatever somebody has built on it.
  world.ground = (x, z) => Math.max(uplandY(x, z), boards(x, z));
  world.place = UPLAND;
  world.solids = [...solidsOfUpland(), ...HIS.map(nothing), ...solidsOfDrove(), ...solidsOfFair()];
  world.props = propsOfUpland();
  world.phase = 'pass';
  world.phaseT = 0;
  world.people = W.FILE.map((id, n) => {
    const at = placeIn(n);
    const p = makePerson(id, 'recruit', at.x, at.z);
    return { ...p, armed: false, pos: { ...at, y: uplandY(at.x, at.z) }, yaw: gapYaw(), settle: 99 };
  });
  c.dusk = false;
  c.day = -1.5;
  c.souls = [...UP_HERE.map((k) => makeSoul(k, POSTS[k])), makeSoul('pell', { ...gap(COMES_UP.s - 1.4, COMES_UP.q - 1.2), yaw: gapYaw(), seat: 0 })];
  for (const s of c.souls) s.pos.y = uplandY(s.pos.x, s.pos.z);
  soul(world, 'tup').act = 'gone';
  lightIt(world, before);
  world.heroes.forEach((h, i) => {
    const at = gap(COMES_UP.s - i * 0.4, COMES_UP.q + i * 1.6);
    h.pos = { ...at, y: uplandY(at.x, at.z) };
    h.yaw = h.view = gapYaw();
    h.said = [...(said[i] ?? [])];
    h.dry = { ...h.pos };
  });
  const fame = Math.max(0, ...said.map(fameOf));
  const load = (id: Load['id'], at: { x: number; z: number }, y: number): Load => ({ id, pos: { ...at, y }, vel: { x: 0, y: 0, z: 0 }, yaw: gapYaw(2.4), mode: 'lies', t: 0, spin: 0 });
  world.upland = {
    t: 0,
    answer: null,
    settled: null,
    grutch: freshGrutch(),
    file: W.FILE,
    spoke: {},
    scene: null,
    loads: [load('lamb', gap(STUCK.s, STUCK.q), SHELF.y), load('ounce', gap(STOOL.s, STOOL.q), upAt(STOOL.s, STOOL.q).y)],
    meant: world.heroes.map(() => ({ ring: 0, strike: 0 })),
    free: true,
    lamb: 'ledge',
    frames: [],
    moth: null,
    pell: { at: 'with', t: 0, n: 0 },
    later: [],
    quiet: 0,
    calm: 0,
    behind: 0,
    fame,
    talk: ledger(null, fame, 0),
    hem: freshHem(),
    far: 0,
    by: 0,
    before,
    hailed: [],
    swing: { n: 0, t: 0, on: false, due: null },
    windows: windowsOf(ledger(null, fame, 0).hem),
  };
  fit(world);
  return world;
}

// ---------------------------------------------------------------- saying things

const who = (n: number): number => WHO[n] ?? n;
/** He is as loud as he is big. */
const his = (g: Grutch, text: string): string => {
  if (g.k > 0.45 || text !== text.toUpperCase()) return text;
  return text
    .toLowerCase()
    .replace(/\bi\b/g, 'I')
    .replace(/(^[^a-z]*|[.!?] [^a-z]*)([a-z])/g, (_, a: string, b: string) => a + b.toUpperCase());
};
function speak(world: World, n: number, text: string, how: 'shout' | 'talk' | 'mutter' = 'talk'): void {
  const id = who(n);
  say(world, id, id === HIM ? his(upOf(world).grutch, text) : text, how);
  upOf(world).quiet = 1.2 + text.length * 0.042;
}
const after = (world: World, wait: number, n: number, text: string, how: 'shout' | 'talk' | 'mutter' = 'talk'): void =>
  void upOf(world).later.push({ at: world.t + wait, who: n, text, how });
const nth = <T>(pool: readonly T[], n: number): T => pool[((n % pool.length) + pool.length) % pool.length] as T;

const inFile = (world: World): Person[] => upOf(world).file.map((id) => world.people.find((p) => p.id === id)).filter((p): p is Person => p !== undefined && p.state !== 'gone');
/** Everybody who isn't thinking about anything else. */
const minding = (world: World): Person[] => inFile(world).filter((p) => p.belief === null && p.state !== 'lent' && p.state !== 'file');

// ---------------------------------------------------------------- hitting him

/** Whether what they say about her in the last town is enough, on its own. */
const strong = (h: Hero): boolean => (['bull', 'king', 'grip', 'church', 'iron', 'twin'] as const).some((t) => (has(h, t)?.size ?? 0) >= 3) || (has(h, 'giant')?.size ?? 0) >= 2;

function knockHim(world: World, h: Hero): void {
  const up = upOf(world);
  const g = up.grutch;
  if (up.answer !== null) return;
  if (g.k > SOFT && !strong(h)) {
    emit(world, { type: 'giant', act: 'shrug', x: h.pos.x, z: h.pos.z });
    if (up.quiet <= 0 && g.act === 'sit') speak(world, W.HIM, nth(W.DIDNT_NOTICE, g.said++), 'shout');
    return;
  }
  if (world.t < g.sore) return;
  hitHim(world, h.pos);
}
function hitHim(world: World, at: { x: number; z: number }): void {
  const up = upOf(world);
  const g = up.grutch;
  g.hits++;
  g.sore = world.t + SORE;
  g.k = Math.max(LEAST, g.k * 0.86);
  g.act = 'hurt';
  g.t = 0;
  g.slap = null;
  g.rude = null;
  emit(world, { type: 'giant', act: 'hurt', x: at.x, z: at.z, n: g.hits });
  if (g.hits >= KNOCKS) begin(world, 'fought');
  else speak(world, W.HIM, nth(W.HIT_HIM, g.hits - 1), 'shout');
}

/** With the Tongue, or a pair of horns. */
function struckInUpland(world: World, h: Hero, reach: number, arc: number, touched: string[]): boolean {
  if (!world.upland || touched.includes('grutch') || upOf(world).settled !== null) return false;
  const near = Math.min(1.1, reach * 0.5);
  const [x, z] = [h.pos.x + Math.sin(h.aim) * near, h.pos.z + Math.cos(h.aim) * near];
  if (!touching(world, x, z, h.pos.y, reach - near) || Math.abs(wrap(yawTo(h.pos, gap(SEAT.s, SEAT.q)) - h.aim)) > arc + 1.1) return false;
  touched.push('grutch');
  h.freeze = Math.max(h.freeze, 0.08);
  emit(world, { type: 'giant', act: 'struck', x, z });
  knockHim(world, h);
  return true;
}

/** With whatever a queue has just said she can do. He was facing them. He heard it as well. */
function swingAtHim(world: World, h: Hero, b: Blow, front: number): void {
  if (!world.upland) return;
  const up = upOf(world);
  if (b.hit.includes(HIM) || up.answer !== null || (h.cry?.strength ?? 0) < 1) return;
  const at = gap(SEAT.s, SEAT.q);
  const d = Math.hypot(at.x - b.x, at.z - b.z) - Math.max(0.4, 2.5 * up.grutch.k);
  const off = Math.abs(wrap(Math.atan2(at.x - b.x, at.z - b.z) - b.yaw));
  if (!(d <= front + 0.3 && (b.spread >= Math.PI || off <= b.spread + 0.3)) && !(b.spread >= Math.PI && touching(world, b.x, b.z, b.y, front))) return;
  b.hit.push(HIM);
  knockHim(world, h);
}

// ---------------------------------------------------------------- what they said about him

/** So many of the queue as would see it in his hand, if it were held up there. */
export function inHisHand(world: World, lamb: Vec3): Person[] {
  const { palm } = upOf(world).grutch;
  const prop: StandingProp = { id: 'lamb', cry: 'giant', part: 'hands', on: true, topples: false, back: 0, draw: 0, solid: null, shape: 'standing', x: lamb.x, y: lamb.y, z: lamb.z, half: 0.32, y0: -0.35, y1: 0.5, gap: [0.3, 10] };
  const feet = { x: palm.x, y: palm.y - PART_HEIGHT.hands, z: palm.z };
  return minding(world).filter((p) => (p.state === 'watch' || p.state === 'awed') && glimpse(eyeOf(p), feet, { props: [prop], solids: world.solids }).length > 0);
}

/** The place on the shelf that would do for the most of them. */
function frameLamb(world: World, h: Hero): Frame | null {
  let best: { pos: Vec3; by: Person[]; score: number } | null = null;
  const was = upOf(world).frames.find((f) => f.id === 'lamb');
  if (was && inHisHand(world, { ...was.pos, y: was.pos.y + HELD_UP }).length > 0 && flat(was.pos, h.pos) < 3) return { ...was, now: flat(was.pos, h.pos) < 1.2 };
  for (let s = SHELF.s0 + 0.5; s <= SHELF.s1 - 0.4; s += 0.4)
    for (let q = SHELF.q0 + 0.45; q <= SHELF.q1 - 0.5; q += 0.5) {
      const at = gap(s, q);
      const by = inHisHand(world, { ...at, y: SHELF.y + HELD_UP });
      const score = by.length - 0.05 * flat(at, h.pos);
      if (by.length > 0 && (!best || score > best.score)) best = { pos: { ...at, y: SHELF.y }, by, score };
    }
  if (!best) return null;
  const near = best.by.sort((a, b) => flat(a.pos, G0) - flat(b.pos, G0))[0] as Person;
  return { id: 'lamb', pos: best.pos, witness: near.id, now: flat(best.pos, h.pos) < 1.2 };
}

/** Up it goes. If it is in the right place, it is his. */
function holdUp(world: World, h: Hero): void {
  h.state = 'offer';
  h.st = 0;
  h.vel.x = h.vel.z = 0;
  h.yaw = h.aim = yawTo(h.pos, placeIn(4));
  emit(world, { type: 'giant', act: 'bleat', x: h.pos.x, z: h.pos.z });
}
const OFFERS = 0.75;
function offered(world: World, h: Hero): void {
  const up = upOf(world);
  h.state = 'move';
  h.st = 0;
  const by = up.answer === null ? inHisHand(world, { ...h.pos, y: h.pos.y + HELD_UP }) : [];
  if (by.length === 0) {
    const p = minding(world)[0];
    if (p && up.answer === null) speak(world, p.id, nth(W.ONLY_HER, up.grutch.said++));
    return;
  }
  const first = by.sort((a, b) => flat(a.pos, G0) - flat(b.pos, G0))[0] as Person;
  setState(first, 'shout', 0.8);
  say(world, first.id, W.HES_GOT_IT, 'shout');
  emit(world, { type: 'giant', act: 'lamb', x: h.pos.x, z: h.pos.z, n: first.id });
  W.IS_HE.slice(0, 5).forEach((text, i) => {
    const p = inFile(world).filter((q) => q !== first)[(i * 2 + 1) % 9];
    if (p) up.later.push({ at: world.t + 0.75 + i * 0.62, who: p.id, text, how: i % 2 ? 'talk' : 'shout' });
  });
  up.answer = 'kinder';
  up.scene = { how: 'kinder', t: -3.6, said: 0 };
}

// ---------------------------------------------------------------- how it ends

function begin(world: World, how: Answer): void {
  const up = upOf(world);
  const g = up.grutch;
  up.answer = how;
  up.by = world.heroes.reduce((a, b) => (flat(b.pos, G0) < flat(a.pos, G0) ? b : a)).id;
  up.scene = { how, t: 0, said: 0 };
  up.later = [];
  g.act = 'told';
  g.t = 0;
  g.rude = g.echo = g.slap = null;
  for (const h of world.heroes) if (h.curse) h.curse.until = Math.min(h.curse.until, world.t + 0.4);
  emit(world, { type: 'giant', act: how });
}
const SCENES: Partial<Record<Answer, readonly W.Beat[]>> = { kinder: W.KINDER, brother: W.BROTHER, insulted: W.INSULTED, fought: W.FOUGHT };
/** How big he is, with each thing that turns out to have been true. */
const ROWS = [1, 0.8, 0.6, 0.42, 0.26, LEAST] as const;

function settle(world: World, how: Answer): void {
  const up = upOf(world);
  up.answer = how;
  up.settled = world.t;
  up.scene = null;
  emit(world, { type: 'settled', how });
  if (how === 'alone') return;
  // Three days. And then it only takes a minute.
  inFile(world).forEach((p, i) => {
    p.belief = null;
    setState(p, 'file', 0.4 + i * 1.15);
    p.stuck = 0;
  });
  W.AT_LAST.forEach(([id, text], i) => up.later.push({ at: world.t + 3.2 + i * 2.6, who: id, text, how: i === 0 ? 'shout' : 'talk' }));
}

/** Where he puts her down, and where whoever she belongs to is holding her arms out. */
const DOWN = gap(-5.5, 5.2);
const HANDS = gap(-7.0, 5.15);

function doIt(world: World, act: string): void {
  const up = upOf(world);
  const g = up.grutch;
  emit(world, { type: 'giant', act });
  const nettle = soul(world, 'nettle');
  const ounce = soul(world, 'ounce');
  switch (act) {
    case 'palm':
      // It was behind his hand. Now it is in it.
      up.lamb = 'palm';
      for (const h of world.heroes) if (h.arms === 'lamb') h.arms = null;
      (loadOf(world, 'lamb') as Load).mode = 'done';
      g.reach = palmAt(1);
      // She is not going to be stood behind a shed when it comes down.
      send(nettle, HANDS.x, HANDS.z, 'gape', yawTo(HANDS, DOWN), 3.2);
      break;
    case 'lower':
      g.reach = { x: DOWN.x, y: uplandY(DOWN.x, DOWN.z) + 0.75, z: DOWN.z };
      send(nettle, HANDS.x, HANDS.z, 'offer', yawTo(HANDS, DOWN), 3.2);
      break;
    case 'home':
      up.lamb = 'home';
      g.reach = null;
      break;
    case 'knee':
      g.lift = true;
      break;
    case 'moth': {
      const p = minding(world)[0] ?? inFile(world)[0];
      if (p) up.moth = { t: 0, from: { x: p.pos.x, y: p.pos.y + 1.55, z: p.pos.z } };
      break;
    }
    case 'drover': {
      const tup = soul(world, 'tup');
      const [from, to] = [gap(31, 0.7), gap(5.6, -3.4)];
      Object.assign(tup.pos, { ...from, y: uplandY(from.x, from.z) });
      send(tup, to.x, to.z, 'point', yawTo(to, gap(SEAT.s, SEAT.q)), 5.4);
      break;
    }
    case 'weep':
      g.weep = 0.01;
      break;
    case 'down':
      for (const h of world.heroes)
        if (h.arms === 'ounce') {
          h.state = 'lower';
          h.st = 0;
        }
      break;
    case 'row':
      g.said++;
      break;
    case 'sit': {
      const at = gap(SEAT.s - 0.1, SEAT.q + 0.85);
      ounce.post = { ...at, yaw: gapYaw(Math.PI + 0.2), seat: 0.45 };
      send(ounce, at.x, at.z, 'sit', gapYaw(Math.PI + 0.2), 1.5);
      break;
    }
    case 'go': {
      const him = soul(world, 'grutch');
      const to = gap(-62, 4.4);
      him.post = { ...to, yaw: gapYaw(Math.PI), seat: 0 };
      send(him, to.x, to.z, 'gone', null, 1.35);
      break;
    }
    case 'settled':
      settle(world, up.answer ?? 'alone');
      break;
  }
}

function playScene(world: World, dt: number): void {
  const up = upOf(world);
  const sc = up.scene;
  if (!sc) return;
  sc.t += dt;
  const beats = SCENES[sc.how] ?? [];
  while (up.scene === sc) {
    const b = beats[sc.said];
    if (!b || sc.t < b.at) break;
    sc.said++;
    if (b.act) doIt(world, b.act);
    if (b.who !== undefined && b.text) speak(world, b.who, b.text, b.how ?? 'talk');
  }
}

// ---------------------------------------------------------------- him

function stepHim(world: World, dt: number): void {
  const up = upOf(world);
  const g = up.grutch;
  const n = minding(world).length;
  const over_ = up.answer === 'fought' || up.answer === 'insulted';
  const want = over_ ? (up.answer === 'fought' ? LEAST : (ROWS[Math.min(ROWS.length - 1, g.said)] as number)) : up.answer !== null ? 1 : Math.max(LEAST, lerp(HALF, 1, smooth(n / QUEUE.many)) * (KNOCKED[g.hits] ?? 0));
  const was = g.k;
  // He goes a good deal quicker than he comes back.
  // And while it is only that they have looked away, there is time to be seen going.
  const slow = up.answer === null ? 0.34 : 1;
  g.k = approach(g.k, want, (want < g.k ? 0.18 + 1.5 * slow * Math.abs(want - g.k) : 0.06 + 0.62 * Math.abs(want - g.k)) * dt);
  if (up.answer === null) {
    if (was > 0.6 && g.k <= 0.6) {
      emit(world, { type: 'giant', act: 'shrink' });
      if (g.act !== 'hurt') speak(world, W.HIM, nth(W.NOBODYS_LOOKING, up.behind + g.hits + g.said), 'shout');
      g.act = 'sit';
      g.t = 0;
      g.slap = g.rude = null;
    } else if (was < 0.8 && g.k >= 0.8) {
      emit(world, { type: 'giant', act: 'grow' });
      speak(world, W.HIM, nth(W.THATS_BETTER, g.said++), 'shout');
      g.next = 2.8;
    }
  }
  g.t += dt;
  g.knee = approach(g.knee, g.lift ? 1 : 0, dt / 1.5);
  if (g.weep > 0) g.weep = Math.min(1, g.weep + dt * 0.5);
  if (up.answer === 'kinder' && up.scene) g.gold = approach(g.gold, 1, dt / 9);
  const hand = g.reach ?? palmAt(g.k);
  const rate = 1 - Math.exp(-2.6 * dt);
  g.palm.x += (hand.x - g.palm.x) * rate;
  g.palm.y += (hand.y - g.palm.y) * rate;
  g.palm.z += (hand.z - g.palm.z) * rate;

  const near = [...world.heroes].filter((h) => h.state !== 'down' && inGap(h.pos).s < 2.4).sort((a, b) => flat(a.pos, G0) - flat(b.pos, G0))[0];
  const front = inFile(world)[0];
  const look = up.scene?.how === 'kinder' && up.lamb === 'palm' ? g.palm : near && flat(near.pos, G0) < 24 ? { x: near.pos.x, y: near.pos.y + 1.4, z: near.pos.z } : front ? { x: front.pos.x, y: front.pos.y + 1.4, z: front.pos.z } : null;
  if (look) {
    const r = 1 - Math.exp(-3.2 * dt);
    g.eyes.x += (look.x - g.eyes.x) * r;
    g.eyes.y += (look.y - g.eyes.y) * r;
    g.eyes.z += (look.z - g.eyes.z) * r;
  }
  if (up.answer !== null) return;

  g.idle = Math.max(0, g.idle - dt);
  switch (g.act) {
    case 'sit': {
      g.next -= dt;
      const hit = near && g.k > 0.42 && g.idle <= 0 ? inReach(g.k, near) : null;
      if (hit) {
        g.act = 'raise';
        g.t = 0;
        g.slap = { ...hit, r: 0.5 + 1.5 * g.k, done: false };
        emit(world, { type: 'giant', act: 'raise', x: hit.x, z: hit.z });
      } else if (g.next <= 0 && g.k > 0.5) {
        const to = near && near.curse === null && flat(near.pos, G0) < 23 && flat(near.pos, G0) > 3 && near.state !== 'offer' && near.arms !== 'ounce' ? near : null;
        g.act = 'breathe';
        g.t = 0;
        g.rude = { id: to ? (['small', 'feet', 'spoon'] as const)[up.behind++ % 3] as Rude : null, to: to?.id ?? null };
        emit(world, { type: 'giant', act: 'breathe' });
      }
      break;
    }
    case 'raise': {
      const s = g.slap;
      if (!s) {
        g.act = 'sit';
        break;
      }
      // It follows her for as long as it is going up. Then it is coming down wherever that was.
      const on = near && g.t < LIFTS * 0.62 ? inReach(g.k, near) : null;
      if (on) {
        s.x += (on.x - s.x) * Math.min(1, 9 * dt);
        s.z += (on.z - s.z) * Math.min(1, 9 * dt);
      }
      if (g.t >= LIFTS) {
        g.act = 'slap';
        g.t = 0;
        land(world, s);
      }
      break;
    }
    case 'slap':
      if (g.t > 1.15) {
        g.act = 'sit';
        g.t = 0;
        g.slap = null;
        g.idle = 1.4;
      }
      break;
    case 'breathe':
      if (g.t >= BREATH) {
        g.act = 'insult';
        g.t = 0;
        const r = g.rude;
        emit(world, { type: 'giant', act: 'insult' });
        if (r?.id && r.to !== null) {
          speak(world, W.HIM, nth(W.RUDE[r.id], g.said++), 'shout');
          g.echo = { t: 0, id: r.id, to: r.to };
        } else {
          const [text, from, back] = nth(W.AT_THEM, g.said++);
          speak(world, W.HIM, text, 'shout');
          if (inFile(world).some((p) => p.id === from)) after(world, 2.3, from, back);
        }
      }
      break;
    case 'insult':
      if (g.t > 2) {
        g.act = 'sit';
        g.t = 0;
        g.rude = null;
        g.next = 6.2;
      }
      break;
    case 'hurt':
      if (g.t > 0.9) {
        g.act = 'sit';
        g.t = 0;
        g.idle = Math.max(g.idle, 0.8);
      }
      break;
  }
}
/** How long it takes him to fill up. */
export const BREATH = 1.35;

/** Where his right hand could come down on her, if it could. */
function inReach(k: number, h: Hero): { x: number; z: number } | null {
  if (h.pos.y > PASS + 2.2 * k || h.safe > 0.6) return null;
  const x = h.pos.x + h.vel.x * 0.3;
  const z = h.pos.z + h.vel.z * 0.3;
  const { s, q } = inGap({ x, z });
  // Not behind him, and not up on the rocks.
  if (s > 0.4 || s < -8.9 * k || q > SHELF.q0 - 0.4 || Math.abs(q - SEAT.q) > 7.2 * k) return null;
  return { x, z };
}

function land(world: World, s: NonNullable<Grutch['slap']>): void {
  s.done = true;
  emit(world, { type: 'giant', act: 'slap', x: s.x, z: s.z, n: s.r });
  for (const h of world.heroes) {
    const d = Math.hypot(h.pos.x - s.x, h.pos.z - s.z);
    if (d > s.r + 0.1 || h.pos.y > world.ground(h.pos.x, h.pos.z) + 1.5) continue;
    const [x, z] = d > 0.1 ? [(h.pos.x - s.x) / d, (h.pos.z - s.z) / d] : [-Math.sin(gapYaw()), -Math.cos(gapYaw())];
    const hand = { id: HIM, freeze: 0 };
    if (hurt(world, h, hand, x, z)) {
      h.vel.y = Math.max(h.vel.y, 3.4);
      h.grounded = false;
      if (h.state === 'down') after(world, 0.9, nth(minding(world), 1)?.id ?? 0, W.LOST_HER_PLACE);
    } else if (h.cry?.id === 'iron') {
      hitHim(world, h.pos);
      speak(world, W.HIM, W.MY_HAND, 'shout');
    }
  }
  for (const p of world.people) {
    const d = Math.hypot(p.pos.x - s.x, p.pos.z - s.z);
    if (d < s.r + 0.5 && !outOfIt(p)) knock(p, (p.pos.x - s.x) / (d || 1), (p.pos.z - s.z) / (d || 1), 3.6, 'down');
  }
}

/** The Tongue, over whatever he was going to say. */
function rungInUpland(world: World, h: Hero): void {
  if (!world.upland) return;
  const up = upOf(world);
  const g = up.grutch;
  rungInHem(world, h);
  if (up.answer !== null || g.act !== 'breathe' || flat(h.pos, G0) > 30) return;
  g.act = 'insult';
  g.t = 0.2;
  g.rude = null;
  g.echo = null;
  emit(world, { type: 'giant', act: 'drown' });
  after(world, 0.5, W.HIM, nth(W.DROWNED, g.said++), 'shout');
}

/** Whether it was funny. If it was, it is so. */
function stepEcho(world: World, dt: number): void {
  const up = upOf(world);
  const e = up.grutch.echo;
  if (e) {
    e.t += dt;
    if (e.t >= 1.35) {
      up.grutch.echo = null;
      const crowd = minding(world);
      const h = world.heroes[e.to];
      if (crowd.length < LAUGHS || up.answer !== null) {
        if (up.answer === null) after(world, 0.6, W.HIM, nth(W.NOBODY_LAUGHED, up.grutch.said++), 'shout');
        emit(world, { type: 'giant', act: 'flat' });
      } else if (h && h.state !== 'down') {
        const lines = W.LAUGHED[e.id];
        [0, 1].forEach((i) => {
          const p = nth(crowd, i * 3 + up.behind);
          up.later.push({ at: world.t + i * 0.75, who: p.id, text: nth(lines, up.behind + i), how: 'shout' });
        });
        emit(world, { type: 'giant', act: 'laugh', n: crowd.length });
        h.curse = { id: e.id, until: world.t + STICKS };
        emit(world, { type: 'curse', hero: h.id, id: e.id, on: true });
        if (e.id === 'spoon') {
          h.tongue = { ...h.pos };
          emit(world, { type: 'drop', hero: h.id });
          if (h.arms) {
            h.state = 'lower';
            h.st = 0;
          }
        }
      }
    }
  }
  for (const h of world.heroes) {
    const c = h.curse;
    h.size = approach(h.size, c?.id === 'small' && world.t < c.until ? 0.38 : 1, dt / 0.45);
    if (!c || world.t < c.until) continue;
    // She can't come up again with a leg on top of her.
    if (c.id === 'small' && roofed(world, h)) {
      c.until = world.t + 0.2;
      continue;
    }
    h.curse = null;
    emit(world, { type: 'curse', hero: h.id, id: c.id, on: false });
    const p = minding(world)[1];
    if (p && up.answer === null && up.quiet <= 0) speak(world, p.id, nth(W.WEARS_OFF[c.id], up.behind));
  }
}
const roofed = (world: World, h: Hero): boolean => world.solids.some((s) => s.id.startsWith('gr:') && s.y0 > h.pos.y + 0.5 && s.y0 < h.pos.y + 1.8 && over(s, h.pos.x, h.pos.z, 0.3));

// ---------------------------------------------------------------- the queue

/** Under his knee, or past his boots. */
const THROUGH = (arch: boolean): readonly { x: number; z: number }[] =>
  (arch ? [[-8, -4.6], [4, -4.6], [15, 0.4], [29, 0.6], [44, -2.4], [54, -12], [56, -23]] : [[-6, -2.8], [5, -2.8], [15, 0.4], [29, 0.6], [44, -2.4], [54, -12], [56, -23]]).map(([s, q]) => gap(s as number, q as number));

function stepOne(world: World, p: Person, n: number, dt: number): void {
  if (p.state === 'gone' || p.state === 'lent') return;
  const up = upOf(world);
  p.hush = Math.max(0, p.hush - dt);
  if (p.freeze > 0) {
    p.freeze -= dt;
    return;
  }
  p.st += dt;
  const h = world.heroes.reduce((a, b) => (flat(a.pos, p.pos) <= flat(b.pos, p.pos) ? a : b));
  const mine = placeIn(n);
  const off = flat(p.pos, mine);
  const d = flat(p.pos, h.pos);
  switch (p.state) {
    case 'awed':
    case 'shout':
      steer(p, 0, 0, 40, dt);
      face(p, h.pos, 10, dt);
      if (p.st >= p.hold) setState(p, p.belief ? 'believe' : 'watch');
      break;
    case 'believe': {
      if (!p.belief) {
        setState(p, 'watch');
        break;
      }
      const it = world.heroes[p.belief.hero] ?? h;
      const far = flat(p.pos, it.pos);
      face(p, it.pos, 9, dt);
      // As far away from it as they can get without anybody being able to say they have left.
      if (far < 3.4 && off < 1.5) {
        const a = yawTo(it.pos, p.pos);
        steer(p, Math.sin(a) * 2.6, Math.cos(a) * 2.6, 14, dt);
      } else steer(p, 0, 0, 14, dt);
      break;
    }
    case 'stagger':
    case 'down':
      steer(p, 0, 0, p.state === 'down' ? 9 : 11, dt);
      if (p.st >= p.hold) {
        const flatOut = p.state === 'down';
        setState(p, p.belief ? 'believe' : 'watch');
        if (flatOut && off > 1 && p.hush <= 0 && up.quiet <= 0) speak(world, p.id, nth(W.PLACE, p.id + world.cries));
      }
      break;
    case 'tossed': {
      p.vel.y -= 17 * dt;
      p.pos.y += p.vel.y * dt;
      const floor = world.ground(p.pos.x, p.pos.z);
      if (p.pos.y <= floor && p.vel.y < 0) {
        p.pos.y = floor;
        p.vel.y = 0;
        emit(world, { type: 'thump', who: p.id });
        setState(p, 'down', 1.1);
      }
      break;
    }
    case 'file': {
      if (p.st < p.hold) {
        steer(p, 0, 0, 12, dt);
        break;
      }
      const way = THROUGH(up.grutch.lift);
      const to = way[p.knocks] as { x: number; z: number };
      const left = walkTo(world, p, to.x, to.z, 2.1 + 0.07 * (p.id % 4), dt);
      if (Math.hypot(p.vel.x, p.vel.z) > 0.4) p.yaw = turn(p.yaw, Math.atan2(p.vel.x, p.vel.z), 8 * dt);
      if (left < 1.2) p.knocks++;
      if (p.knocks >= way.length) setState(p, 'gone');
      break;
    }
    default: {
      if (p.belief) {
        setState(p, 'believe');
        break;
      }
      if (off > 0.22) {
        walkTo(world, p, mine.x, mine.z, off > 1.6 ? 3.4 : 1.5, dt);
        if (Math.hypot(p.vel.x, p.vel.z) > 0.6) p.yaw = turn(p.yaw, Math.atan2(p.vel.x, p.vel.z), 9 * dt);
      } else {
        steer(p, 0, 0, 20, dt);
        face(p, d < 3.2 ? h.pos : gap(SEAT.s, SEAT.q), 4, dt);
      }
    }
  }
  p.pos.x += p.vel.x * dt;
  p.pos.z += p.vel.z * dt;
  keepIn(world, p.pos, 0.34);
  pushOut(world, p.pos, 0.34);
  if (p.state !== 'tossed') p.pos.y = floorAt(world, p.pos.x, p.pos.z, world.ground(p.pos.x, p.pos.z) + 0.3);
  const v = Math.hypot(p.vel.x, p.vel.z);
  p.stride += v * dt;
  if (v > 0.5 && p.stride > 0.8 + 0.1 * Math.min(6, v)) {
    p.stride = 0;
    emit(world, { type: 'step', who: 'person', id: p.id });
  }
}

/** Whoever she has stopped next to. */
function chat(world: World, dt: number): void {
  const up = upOf(world);
  up.quiet = Math.max(0, up.quiet - dt);
  for (const l of [...up.later]) {
    if (world.t < l.at) continue;
    up.later.splice(up.later.indexOf(l), 1);
    const p = world.people.find((q) => q.id === l.who);
    if (!p || p.state !== 'gone') speak(world, l.who, l.text, l.how);
  }
  // It has worn off, and by now nobody could tell you what it was.
  const crying = world.heroes.some((h) => h.cry !== null);
  up.calm = crying ? 0 : up.calm + dt;
  if (up.calm > FORGETS) {
    const silly = inFile(world).filter((p) => p.spent.length > 0);
    for (const p of silly) p.spent = [];
    const p = silly[world.cries % Math.max(1, silly.length)];
    if (p && up.answer === null) speak(world, p.id, nth(W.WHERE_WERE_WE, world.cries));
  }
  if (up.scene || crying || up.quiet > 0 || up.grutch.act === 'breathe' || up.grutch.echo) return;
  const near = minding(world)
    .filter((p) => p.state === 'watch' && p.hush <= 0)
    .map((p) => ({ p, d: Math.min(...world.heroes.map((h) => (h.state === 'move' || h.state === 'air' ? flat(h.pos, p.pos) : 99))) }))
    .sort((a, b) => a.d - b.d)[0];
  if (near && near.d < 3.1) {
    const { p } = near;
    const n = up.spoke[p.id] ?? 0;
    const text = n === 0 ? W.OH_ITS_YOU[p.id] : n === 1 ? W.HAD_IT_FROM[p.id] : nth(W.WAITING[p.id] ?? [], n - 2);
    if (text && n < 2 + (W.WAITING[p.id]?.length ?? 0)) {
      up.spoke[p.id] = n + 1;
      p.hush = 0;
      speak(world, p.id, text);
      p.hush = n === 0 ? 0.4 : 3.6;
      return;
    }
  }
  world.nextTalk -= dt;
  if (world.nextTalk > 0 || up.answer !== null) return;
  world.nextTalk = 7;
  const said = nth(W.IN_THE_QUEUE, up.behind + Math.floor(up.t / 7));
  const ok = (id: number): boolean => minding(world).some((p) => p.id === id && p.state === 'watch');
  if (ok(said[0]) && ok(said[2])) {
    speak(world, said[0], said[1]);
    after(world, 1.9, said[2], said[3]);
  }
}

// ---------------------------------------------------------------- the others

function stepOunce(world: World, dt: number): void {
  const up = upOf(world);
  const o = soul(world, 'ounce');
  const l = loadOf(world, 'ounce') as Load;
  const h = world.heroes.find((q) => q.arms === 'ounce');
  if (h) {
    if (!up.hailed.includes('carried')) up.hailed.push('carried');
    if (o.act !== 'ride') {
      o.act = 'ride';
      o.st = 0;
      o.to = null;
      speak(world, W.PIES, W.UP_WE_GO, 'shout');
      o.turns = 0;
      o.busy = 0;
    }
    o.st += dt;
    o.hush = Math.max(0, o.hush - dt);
    o.pos = { x: h.pos.x - Math.sin(h.yaw) * 0.34, y: h.pos.y + 0.62, z: h.pos.z - Math.cos(h.yaw) * 0.34 };
    o.yaw = h.yaw;
    const { s, q } = inGap(h.pos);
    if (h.deep > 0.12 && o.busy === 0) {
      o.busy = 1;
      speak(world, W.PIES, W.IN_THE_WET);
    } else if (up.quiet <= 0 && o.hush <= 0 && o.st > 2.4 + o.turns * 4.6 && o.turns < W.ON_THE_WAY.length && !up.scene) speak(world, W.PIES, nth(W.ON_THE_WAY, o.turns++));
    // From here he can see who it is.
    if (up.answer === null && s > -12.6 && s < 0 && Math.abs(q) < 6 && up.grutch.k > 0.2) begin(world, 'insulted');
    return;
  }
  if (o.act === 'ride') {
    o.act = 'stand';
    o.st = 0;
    o.pos = { ...l.pos, y: world.ground(l.pos.x, l.pos.z) };
    if (up.scene?.how === 'insulted') {
      const at = gap(-4.4, 0.7);
      send(o, at.x, at.z, 'stand', gapYaw(), 1.5);
    } else {
      o.post = { x: l.pos.x, z: l.pos.z, yaw: gapYaw(), seat: 0 };
      after(world, 0.5, W.PIES, nth(W.SET_DOWN, o.turns));
    }
  }
  o.eyes = up.scene?.how === 'insulted' || up.answer === 'insulted' ? hisEyes(up.grutch.k) : world.heroes[0]?.pos ?? null;
  stepSoul(world, o, dt);
  Object.assign(l.pos, o.pos);
  if (up.hailed.includes('carried') && up.settled !== null && !up.hailed.includes('climbs')) {
    // She has been up and down this for nineteen years, and has just been carried up it by somebody who looks where they are going.
    const by = world.heroes.reduce((a, b) => (flat(b.pos, o.pos) < flat(a.pos, o.pos) ? b : a));
    // She is sitting by the side of the only road there is, so nobody gets by without being told.
    const near_ = flat(by.pos, o.pos) < 7.5;
    if (near_) o.eyes = by.pos;
    if (!up.hailed.includes('sheep')) {
      if (near_ && up.quiet <= 0 && up.scene === null && world.t - up.settled > 1.2) {
        up.hailed.push('sheep');
        speak(world, W.PIES, LIKE_THE_SHEEP[0] as string);
        o.busy = 4.6;
      }
    } else {
      o.busy = Math.max(0, o.busy - dt);
      if (o.busy === 0) {
        up.hailed.push('climbs');
        speak(world, W.PIES, LIKE_THE_SHEEP[1] as string);
        meets(world, by, o, 'climbs');
      }
    }
    return;
  }
  if (up.answer !== null || up.quiet > 0 || o.hush > 0) return;
  const near = Math.min(...world.heroes.map((q) => flat(q.pos, o.pos)));
  if (near < 4.4 && o.turns < W.BY_THE_WATER.length && o.busy === 0) speak(world, W.PIES, nth(W.BY_THE_WATER, o.turns++));
}

function stepNettle(world: World, dt: number): void {
  const up = upOf(world);
  const n = soul(world, 'nettle');
  const l = loadOf(world, 'lamb') as Load;
  const h = world.heroes.find((q) => q.arms === 'lamb');
  up.lamb = up.lamb === 'palm' || up.lamb === 'home' ? up.lamb : h ? 'borne' : 'ledge';
  if (up.lamb === 'palm') Object.assign(l.pos, { ...up.grutch.palm, y: up.grutch.palm.y + 0.12 });
  else if (up.lamb === 'home') Object.assign(l.pos, { x: n.pos.x + Math.sin(n.yaw) * 0.3, y: n.pos.y + 0.62, z: n.pos.z + Math.cos(n.yaw) * 0.3 });
  else if (h || l.mode === 'flies') stepLoad(world, l, dt);
  else if (l.mode !== 'done' && l.pos.y < SHELF.y - 1 && up.answer === null) {
    // On the ground again. She takes her straight back, and that is no use to anybody.
    if (flat(l.pos, n.pos) < 2.4) {
      speak(world, W.GIRL, W.YOU_DID_IT);
      after(world, 4.4, W.GIRL, W.GONE_UP_AGAIN);
      Object.assign(l.pos, { ...gap(STUCK.s, STUCK.q), y: SHELF.y });
    } else {
      const a = yawTo(l.pos, n.pos);
      l.pos.x += Math.sin(a) * 1.8 * dt;
      l.pos.z += Math.cos(a) * 1.8 * dt;
      l.yaw = a;
      pushOut(world, l.pos, 0.25, 0.5);
      l.pos.y = floorAt(world, l.pos.x, l.pos.z, l.pos.y + 0.1);
    }
  }
  n.eyes = up.lamb === 'palm' ? up.grutch.palm : up.lamb === 'borne' ? (h as Hero).pos : up.lamb === 'ledge' ? { ...l.pos } : (world.heroes[0] as Hero).pos;
  stepSoul(world, n, dt);
  if (up.quiet > 0 || n.hush > 0) return;
  if (up.answer === null) {
    const near = Math.min(...world.heroes.map((q) => flat(q.pos, n.pos)));
    if (up.lamb === 'borne' && n.busy < W.AS_IF.length && (h as Hero).pos.y > SHELF.y - 0.4) {
      speak(world, W.GIRL, nth(W.AS_IF, n.busy++), 'shout');
      n.hush = 5;
    } else if (near < 4.2 && n.turns < W.THE_LAMB.length) speak(world, W.GIRL, nth(W.THE_LAMB, n.turns++));
  } else if (up.settled !== null && up.answer !== 'alone' && !n.to && n.busy < 50) {
    // There is always supper.
    n.busy = 99;
    const at = gap(HEM.well.s + 1.4, HEM.well.q - 1.6);
    n.post = { ...at, yaw: gapYaw(-1.2), seat: 0 };
    send(n, at.x, at.z, 'stand', gapYaw(-1.2), 2.9);
  }
}

function stepChild(world: World, dt: number): void {
  const up = upOf(world);
  const p = soul(world, 'pell');
  const h = world.heroes[0] as Hero;
  const g = up.grutch;
  const at = up.pell;
  at.t += dt;
  const { s } = inGap(h.pos);
  if (at.at === 'with') {
    tagAlong(p, h);
    if (up.answer === null && g.k > 0.8 && g.act === 'sit' && up.quiet <= 0 && flat(h.pos, G0) < 15 && flat(p.pos, G0) < 18 && s < -4 && h.curse === null) {
      at.at = 'told';
      at.t = 0;
      g.act = 'insult';
      g.t = 0;
      g.next = 5;
      g.eyes = { ...p.pos };
      emit(world, { type: 'giant', act: 'insult' });
      speak(world, W.HIM, W.NOTHING_OF_HER, 'shout');
      p.to = null;
    }
  } else if (at.at === 'told') {
    p.size = lerp(1, 0.42, smooth((at.t - 1.3) / 0.45));
    if (at.t > 2.3) {
      at.at = 'under';
      at.t = at.n = 0;
      emit(world, { type: 'giant', act: 'laugh', n: 10 });
    }
  } else if (at.at === 'under') {
    const way = [gap(-8.6, -4.7), gap(4.6, -4.5)];
    const to = way[at.n];
    if (!to) {
      p.size = approach(p.size ?? 1, 1, dt / 0.4);
      if (p.size >= 1) {
        at.at = 'over';
        at.t = at.n = 0;
        p.act = 'cheer';
        p.st = 0;
        if (up.answer === null) speak(world, idOf('pell'), W.SO_THERE_WASNT, 'shout');
      }
    } else {
      if (!p.to) send(p, to.x, to.z, 'stand', null, 4.6);
      if (flat(p.pos, to) < 0.7 || at.t > 7) {
        if (at.t > 7) Object.assign(p.pos, to);
        p.to = null;
        at.n++;
        at.t = 0;
      }
    }
  } else {
    p.eyes = h.pos;
    if (s > 3.4 || (up.settled !== null && up.answer !== 'alone')) {
      at.at = 'with';
      at.t = -999;
    } else if (at.t > 9 && up.quiet <= 0 && up.answer === null) {
      at.t = 0;
      p.act = 'wave';
      p.st = 0;
      speak(world, idOf('pell'), nth(W.COME_ON, at.n++), 'shout');
    }
  }
  if (up.answer !== null && at.at !== 'under') p.size = approach(p.size ?? 1, 1, dt / 0.4);
  stepSoul(world, p, dt);
}

function stepGrutchSoul(world: World, dt: number): void {
  const up = upOf(world);
  const s: Soul = soul(world, 'grutch');
  s.size = up.grutch.k / LEAST;
  if (s.to || s.act === 'walk') {
    stepSoul(world, s, dt);
    if (inGap(s.pos).s < -52) s.act = 'gone';
    return;
  }
  s.hush = Math.max(0, s.hush - dt);
  s.st += dt;
}

/** There is nobody up here who has heard any of it. It comes off, and goes back the way it came. */
function loseIt(world: World): void {
  for (const h of world.heroes)
    if (h.said.length > 0 && inGap(h.pos).s > 5.5) {
      h.said = [];
      emit(world, { type: 'hem', act: 'unheard', n: h.id });
    }
}

THERE.rung = (world, h) => (world.fair ? undefined : rungInUpland(world, h));
THERE.struck = (world, h, reach, arc, touched) => (world.fair ? struckOnStage : struckInUpland)(world, h, reach, arc, touched);
THERE.swung = (world, h, b, front) => (world.fair ? swungOnStage : swingAtHim)(world, h, b, front);
THERE.held = (world, h) => (world.fair ? undefined : holdUp(world, h));
THERE.sure = surely;

/** How far on she has got: past him, past Hem, and down to the fire. */
export function progress(p: { x: number; z: number }): number {
  const { s, q } = inGap(p);
  return s < 44 && q > -14 ? clamp((s + 54) / 98, 0, 1) * 0.6 : 0.6 + 0.4 * clamp((-q - 2) / 52, 0, 1);
}

export function stepUpland(world: World, dt: number): void {
  const up = upOf(world);
  up.t += dt;
  whoIsBehind(world);
  dragAlong(world, dt);
  for (const h of world.heroes) {
    h.deep = h.cry?.id === 'water' ? 0 : wetAt(h.pos.x, h.pos.z);
    if (h.state === 'offer' && h.st >= OFFERS) offered(world, h);
  }
  playScene(world, dt);
  stepHim(world, dt);
  stepEcho(world, dt);
  fit(world);
  up.file.forEach((id, n) => {
    const p = world.people.find((q) => q.id === id);
    if (p) stepOne(world, p, n, dt);
  });
  chat(world, dt);
  stepOunce(world, dt);
  stepNettle(world, dt);
  stepChild(world, dt);
  stepGrutchSoul(world, dt);
  const tup = soul(world, 'tup');
  if (tup.act !== 'gone') {
    if (up.answer === 'brother' && up.settled !== null && !tup.to && tup.busy === 0) {
      tup.busy = 1;
      const to = gap(HEM.bench.s - 1.6, HEM.bench.q - 0.8);
      send(tup, to.x, to.z, 'stand', gapYaw(-1.2), 1.7);
    }
    stepSoul(world, tup, dt);
  }
  if (up.moth) up.moth.t += dt;

  // As much giant as there needs to be, seen from as many people as there are.
  const h = world.heroes[0] as Hero;
  if (up.answer === null) {
    const giants = world.heroes.some((q) => (q.cry?.id === 'giant' && q.cry.strength >= 4 && world.t - q.cry.since > 0.9) || ((has(q, 'giant')?.size ?? 0) >= 2 && flat(q.pos, G0) < 13));
    if (giants) begin(world, 'brother');
    for (const q of world.heroes) if (inGap(q.pos).s > 5.2 && up.spoke[HIM] === undefined) {
      up.spoke[HIM] = 1;
      W.BEHIND_YOU.forEach(([n, text], i) => after(world, 1.4 + i * 2.3, n, text, 'shout'));
    }
    if (world.heroes.every((q) => inGap(q.pos).s > 27)) settle(world, 'alone');
  }
  const carrying = world.heroes.find((q) => q.arms === 'lamb' && q.pos.y > SHELF.y - 0.3);
  const lamb = carrying && up.answer === null && up.grutch.k > 0.7 && world.clock % 6 === 0 ? frameLamb(world, carrying) : up.frames.find((f) => f.id === 'lamb');
  up.frames = [...(carrying && up.answer === null && lamb ? [lamb] : []), ...up.frames.filter((f) => f.id !== 'lamb')];
  loseIt(world);
  up.far = Math.max(up.far, ...world.heroes.map((q) => progress(q.pos)));
  up.talk = ledger(up.answer, up.fame, up.hem.stories.length);
  stepHem(world, dt);
  stepDrove(world, dt);
  const c = world.country as Country;
  // It gets late.
  c.day = approach(c.day, lerp(-1.5, -0.62, up.far), dt * (up.far > 0.5 ? 0.012 : 0.007));
  void take;
  void h;
  void FORD;
}
