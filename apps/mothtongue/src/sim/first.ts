// The first half hour, as far as the road. There is a village, with everybody she knows in it, and an
// errand to run from one end of it to the other. Then there isn't. Then there is a river, and a goat.
//
// Nothing in here is random, and nothing in it waits for anything she couldn't work out from what people say.

import { edge, send, stepSoul } from './country.ts';
import { glimpse } from './glimpse.ts';
import { emit, say } from './harm.ts';
import {
  AFLOAT, AWAY_WEST, BARREL, BASKET, BEACH, BELL, BENCH, BOLLARD, COOP, FERRY, FERRY_YAW, GATE, HAULED_OUT, JETTY, JETTY_WEST, LADDER, LANE, PECKING, STREAM, STOOD, SUNSET, TABLE, TOP, WALL_HIGH, WEDGE, YARD_WALL,
  depthAt, ferryAt, footing, gateLeaf, hillY, solidsOfHill, stood, type Bounds,
} from './hill.ts';
import { taleOfTheFerry } from './legend.ts';
import { before, statureOf } from './past.ts';
import type { Next } from './lead.ts';
import { REACH, UNDER, stepLoad, within, type Load, type LoadId } from './load.ts';
import { makeSoul, type AnyKey, type Post, type Soul, type SoulAct } from './souls.ts';
import type { Tale } from './tale.ts';
import type { BorneProp, Hero, World } from './types.ts';
import { DEG, approach, clamp, flat, forward, lerp, rightOf, smooth, turn, v3, yawTo, type Vec3 } from './vec.ts';
import { straight, wayTo } from './way.ts';
import { HUM, TOASTED, type HomeWords } from './words/home.ts';
import { homeSince } from './words/since.ts';

export type Part = 'yard' | 'evening' | 'gather' | 'toast' | 'lost' | 'marl' | 'leave' | 'landing' | 'asked' | 'crossing' | 'overboard' | 'ashore' | 'away';

/** Where it comes from, how far it has got, and what has gone already. */
export interface Quiet {
  x: number;
  z: number;
  /** Everything nearer to there than this is cloth. */
  front: number;
  /** How much of the red has gone out of the apples; and how much of the name has gone off whatever it was on. */
  red: number;
  name: number;
  /** At the very end it goes the other way: nearer than that there is something, and further than that, as far as it had got, there isn't. */
  back?: { was: { x: number; z: number; front: number }; bare: { x: number; z: number; r: number }[] };
}

export interface Ferry {
  /** How far across: nought is this side. */
  f: number;
  /** How far over: one is on its side. */
  tilt: number;
  x: number;
  z: number;
}

/** A label with a key on it, hung on whatever the key is for. */
export interface Tag extends Vec3 {
  key: 'ring' | 'strike' | 'jump';
  /** What comes of it. */
  does: 'lift' | 'drop' | 'throw' | 'say' | 'jump' | 'strike';
}

interface Waiting {
  who: AnyKey;
  text: string;
  how: 'talk' | 'shout' | 'mutter' | 'sing';
  /** When they thought of it, and what it was about. */
  at: number;
  about: string;
}
/** Nobody goes on talking to somebody who is this far off, or about something that was as long ago as that. */
const EARSHOT = 15;
const STALE = 12;

export interface First {
  part: Part;
  t: number;
  clock: number;
  /** What it says on the bell. After a while nothing else does. */
  home: string;
  bounds: Bounds;
  souls: Soul[];
  loads: Load[];
  /** What she has asked her hands for lately. */
  meant: { ring: number; strike: number };
  /** What she is on her way over to pick up, because it said to. */
  fetch: LoadId | null;
  /** Her hands are her own. */
  free: boolean;
  /** When she last tried to jump with her arms full. */
  asked: number;
  wedge: number;
  hen: 'out' | 'roof' | 'in';
  apples: boolean;
  /** How far open the gate at the top of the lane is. */
  gate: number;
  humming: boolean;
  /** How many lines of it, and when the last of them began. */
  hum: { n: number; at: number };
  quiet: Quiet;
  ferry: Ferry;
  tag: Tag | null;
  /** Who has got something to say, and when there will be room for it. */
  queue: Waiting[];
  floor: number;
  said: string[];
  /** Whoever has stopped, and when. */
  gone: { who: number; at: number }[];
  /** When she was last getting on with it. */
  dawdle: number;
  /** When anybody last shouted across to her about it, and what it was about. */
  called: { at: number; what: string };
  /** The way round, when somebody has to go round something to get to her, and since when. */
  round: { due: number; way: { x: number; z: number }[] };
  /** She has been asked where she is from, and that is what came out. */
  uttered: number | null;
  /** What there is to say about it all, if anybody did. */
  w: HomeWords;
  /** The one thing anybody saw. */
  sight: { at: number; who: number; eye: Vec3 } | null;
  tale: Tale | null;
}

/** Somewhere behind the orchard. */
const FROM = { x: 12, z: -44 } as const;
/** And by the time it gets to the gate it is coming from everywhere up there at once. */
const AFTER_HER = { x: 34, z: -8 } as const;
const CREW: readonly AnyKey[] = ['wherry', 'sculley', 'marrow'];
export const soulAt = (f: First, key: AnyKey): Soul => f.souls.find((s) => s.key === key) as Soul;

const facing = (from: { x: number; z: number }, to: { x: number; z: number }): number => yawTo(from, to);
const place = (x: number, z: number, to: { x: number; z: number }, seat = 0, up = 0): Post => ({ x, z, yaw: facing({ x, z }, to), seat, up });

/** Where everybody is when she comes round the corner with it. */
const BARREL_TOP = { x: BARREL.x, z: BARREL.z + 3 };
const POSTS: Record<string, Post> = {
  marl: place(24.9, -7.7, { x: 23.4, z: -5.2 }),
  thole: place(YARD_WALL[1].x + 0.02, 1.15, { x: 24, z: -3 }, WALL_HIGH - 0.5, 0.5),
  teasel: place(11.7, 6.6, { x: 14, z: 1 }),
  fitch: place(COOP.x + 0.42, COOP.z + 0.1, { x: 11, z: 2 }, 0, COOP.high - 0.12),
  batch: place(0.5, -6.15, { x: 1.4, z: 0 }),
  pomfrey: place(LADDER.x, LADDER.z, { x: LADDER.x - 0.6, z: LADDER.z - 2 }, 0, 1.55),
  orrice: place(BENCH.x, BENCH.z, { x: BENCH.x + 1.2, z: BENCH.z + 2.4 }, BENCH.high),
  swithin: place(-10.4, 0.7, { x: -8.4, z: -0.6 }),
  wherry: place(BOLLARD.x, BOLLARD.z, { x: -57, z: 12.4 }, 0.52),
  sculley: place(FERRY.from.x, FERRY.from.z, { x: -58, z: 12 }),
  marrow: place(FERRY.from.x, FERRY.from.z, { x: -58, z: 13 }),
};
/** And where they are for the speech. */
const TOASTERS: Partial<Record<AnyKey, Post>> = {
  thole: place(1.7, -2.3, BARREL),
  orrice: place(-6.0, -2.9, BARREL),
  pomfrey: place(0.2, -2.0, BARREL),
  swithin: place(-6.9, -1.5, BARREL),
  teasel: place(-2.0, -2.3, BARREL),
  fitch: place(-3.7, -1.9, BARREL),
  marl: place(-1.2, 0.4, BARREL),
};
/** In front of the nearest of them. */
const HIS = { x: -2.74, z: -11.2 } as const;
/** Between two of the houses, where nobody was looking. */
const ROUND = { x: 6.9, z: 13.6 } as const;
/** When each of them stops. Marl takes longer. */
const stopsAt = (f: First): readonly (readonly [AnyKey, number])[] => [['batch', 15.2], ['thole', 20.4], ['swithin', 22.2], ['pomfrey', 24.2], ['fitch', 25.4], ['orrice', 26.6], ['teasel', f.w.STOPS.teasel]];
const EVERYBODY: readonly AnyKey[] = ['batch', 'thole', 'swithin', 'pomfrey', 'fitch', 'orrice', 'teasel', 'marl'];

const carried = (id: LoadId, x: number, z: number, y = hillY(x, z), yaw = 0): Load => ({ id, pos: v3(x, y, z), vel: v3(), yaw, mode: id === 'hen' ? 'walks' : 'lies', t: 0, spin: 0 });

/** Where it is on the deck, a yard this way and a yard that. */
export function onDeck(f: Ferry, across: number, along: number): Vec3 {
  const [fw, r] = [forward(FERRY_YAW), rightOf(FERRY_YAW)];
  return { x: f.x + r.x * across + fw.x * along, y: FERRY.deck, z: f.z + r.z * across + fw.z * along };
}
function deckSpot(f: Ferry, x: number, z: number): { across: number; along: number } {
  const [fw, r] = [forward(FERRY_YAW), rightOf(FERRY_YAW)];
  const [dx, dz] = [x - f.x, z - f.z];
  return { across: dx * r.x + dz * r.z, along: dx * fw.x + dz * fw.z };
}
const aboard = (f: Ferry, x: number, z: number, margin = 0): boolean => {
  const s = deckSpot(f, x, z);
  return f.tilt < 0.2 && Math.abs(s.across) < FERRY.hx - margin && Math.abs(s.along) < FERRY.hz - margin;
};
const DECKED: Partial<Record<AnyKey, readonly [number, number]>> = { wherry: [-0.75, -1.1], sculley: [0.75, 1.25], marrow: [-0.62, 1.5] };
const PARSONS = [0.55, 0.05] as const;

/** Turns whatever world this is into the one she comes from. */
export function beginAtHome(world: World, home: string, past: World['past'] = world.past): World {
  world.past = past;
  const f: First = {
    part: 'yard',
    t: 0,
    clock: 0,
    home,
    bounds: 'evening',
    souls: (Object.keys(POSTS) as AnyKey[]).map((k) => makeSoul(k, POSTS[k] as Post, k === 'orrice' ? 'knit' : k === 'teasel' ? 'skip' : 'stand')),
    loads: [carried('tongue', 23.4, -5.2, hillY(23.4, -5.2), 1.2), carried('hen', PECKING.x, PECKING.z), carried('basket', BASKET.x, BASKET.z), { ...carried('goat', FERRY.from.x, FERRY.from.z), mode: 'done' }],
    meant: { ring: 0, strike: 0 },
    fetch: null,
    free: true,
    asked: -9,
    wedge: 0,
    hen: 'out',
    apples: false,
    gate: 0,
    humming: false,
    hum: { n: 0, at: -9 },
    quiet: { x: FROM.x, z: FROM.z, front: 0, red: 0, name: 0 },
    ferry: { f: 0, tilt: 0, x: FERRY.from.x, z: FERRY.from.z },
    tag: null,
    queue: [],
    floor: 0,
    said: [],
    gone: [],
    dawdle: 0,
    called: { at: -9, what: '' },
    round: { due: 0, way: [] },
    uttered: null,
    w: homeSince(world),
    sight: null,
    tale: null,
  };
  world.first = f;
  world.country = null;
  world.phase = 'home';
  world.phaseT = 0;
  world.people = [];
  world.props = [{ shape: 'borne', id: 'goat', cry: 'horns', part: 'head', on: false, topples: false, back: 0, draw: 0, solid: null, hero: 0, x: 0, y: 0, z: 0, half: 0.5, y0: 1.35, y1: 2.15, az: Math.atan2(SUNSET.x, SUNSET.z), glare: 4 * DEG, far: 13 } satisfies BorneProp];
  const her = before(world);
  world.solids = [...solidsOfHill(), gateLeaf(), ...(her ? [stood(statureOf(her) !== 'small')] : [])];
  world.ground = (x, z) => (aboard(f.ferry, x, z) ? FERRY.deck : footing(x, z));
  for (const h of world.heroes) {
    h.pos = v3(25.8, hillY(25.8, -6.4), -6.4);
    h.yaw = h.view = facing(h.pos, { x: 23.4, z: -5.2 });
    h.bare = true;
  }
  for (const s of f.souls) settle(world, f, s);
  crewUp(f);
  return world;
}

/** Feet on whatever they are standing on. */
function settle(world: World, f: First, s: Soul): void {
  if (s.act === 'swim') s.pos.y = Math.max(hillY(s.pos.x, s.pos.z), AFLOAT + 0.02);
  else s.pos.y = world.ground(s.pos.x, s.pos.z) + (s.to ? 0 : (s.post.up ?? 0));
  if (f.part === 'crossing' && CREW.includes(s.key)) s.pos.y = FERRY.deck;
}
/** Everybody on the ferry goes where the ferry goes. */
function crewUp(f: First): void {
  for (const [k, spot] of Object.entries(DECKED) as [AnyKey, readonly [number, number]][]) {
    if (k === 'wherry' && f.part !== 'crossing') continue;
    const s = soulAt(f, k);
    if (s.act === 'swim' || f.ferry.tilt > 0.2) continue;
    Object.assign(s.pos, onDeck(f.ferry, spot[0], spot[1]));
  }
  const goat = f.loads.find((l) => l.id === 'goat') as Load;
  if (goat.mode === 'done' && f.part !== 'ashore' && f.part !== 'away') {
    // He has seen it, and goes from one side of the boat to the other after it.
    const wild = f.part === 'crossing' ? smooth((f.t - 7.6) / 1.4) : 0;
    const across = lerp(PARSONS[0], Math.sin(f.t * 2.7) * 0.85, wild);
    Object.assign(goat.pos, onDeck(f.ferry, across, PARSONS[1] + 0.3 * wild * Math.sin(f.t * 1.9)));
    goat.yaw = FERRY_YAW + 0.5 + wild * (Math.cos(f.t * 2.7) > 0 ? -2.1 : 0.9);
    // And then up on the side, with his front feet, which is as near to it as he can get.
    const up = climbing(f);
    if (up > 0) {
      Object.assign(goat.pos, onDeck(f.ferry, lerp(across, FERRY.hx - 0.62, up), 0.35 + 0.1 * Math.sin(f.t * 2)));
      goat.yaw = FERRY_YAW + Math.PI / 2 + 0.16 * Math.sin(f.t * 3.3);
    }
  }
}

// ---------------------------------------------------------------- talk

/** How long it takes to say. */
export const long = (text: string): number => 1.05 + 0.047 * text.length;

const filled = (f: First, text: string): string => text.replaceAll('{home}', f.home);
/** Says it now. */
function out(world: World, f: First, who: AnyKey, text: string, how: Waiting['how'] = 'talk', others: readonly AnyKey[] = []): void {
  const s = soulAt(f, who);
  if (f.gone.some((g) => g.who === s.id)) return;
  say(world, s.id, filled(f, text), how);
  const e = world.events[world.events.length - 1];
  if (others.length && e?.type === 'say') e.with = others.map((k) => soulAt(f, k).id);
  // A line of a song takes as long as a line of a song takes.
  f.floor = f.clock + (how === 'sing' ? LINE : long(text) + 0.2);
}
/** Two bars, whoever is singing it. */
const LINE = 3;
/** She does it all the time, and she has no idea that she does. */
function hum(world: World, f: First): void {
  if (!f.humming || f.queue.length || f.clock < f.floor + 0.12) return;
  f.hum.at = f.clock;
  out(world, f, 'marl', HUM[f.hum.n++ % HUM.length] as string, 'sing');
}
/** Says it when there is room. */
function add(f: First, who: AnyKey, lines: readonly string[], how: Waiting['how'] = 'talk', about = ''): void {
  for (const text of lines) f.queue.push({ who, text, how, at: f.clock, about });
}
/** Nobody needs telling how to do what they have just done. */
function drop(f: First, ...about: string[]): void {
  f.queue = f.queue.filter((w) => !about.includes(w.about));
}
/** Whether this is the first time. */
function once(f: First, what: string): boolean {
  if (f.said.includes(what)) return false;
  f.said.push(what);
  return true;
}
/** The next of these that hasn't been said, going round again when they all have. */
function another<T>(f: First, what: string, lines: readonly T[]): T {
  const n = f.said.filter((s) => s === what).length;
  f.said.push(what);
  return lines[n % lines.length] as T;
}
/** Whether they have all been said once already. */
const spent = (f: First, what: string, lines: readonly unknown[]): boolean => f.said.filter((s) => s === what).length >= lines.length;
const quietFor = (f: First): number => (f.queue.length ? -1 : f.clock - f.floor);

/** Nobody has to be anywhere near to hear these, and they keep. */
const CALL = 'call';
const NOT_YET = 'not yet';
/** Somebody who has been no nearer to it for a while gets shouted at about it. They would stop at once if she did it. */
function call(world: World, f: First): void {
  const { lost, what } = world.lead;
  if (f.called.what !== what) {
    f.called.what = what;
    drop(f, CALL);
  }
  if (lost < 4.5 || f.clock < f.called.at + 9 || quietFor(f) < 0.5) return;
  const line = f.w.CALLS[what]?.find((l) => !f.said.includes(l[1]) && !f.gone.some((g) => g.who === soulAt(f, l[0]).id));
  if (!line) return;
  f.said.push(line[1]);
  f.called.at = f.clock;
  add(f, line[0], [line[1]], 'shout', CALL);
}
/** Whether anybody is in the middle of telling her what to do. */
export const told = (f: First): boolean => f.queue.some((w) => w.about !== '' && w.about !== CALL);

function talk(world: World, f: First, h: Hero): void {
  if (f.clock < f.floor || f.queue.length === 0) return;
  const w = f.queue.shift() as Waiting;
  const far = flat(soulAt(f, w.who).pos, h.pos);
  // One thing somebody was in the middle of saying makes the next thing they were going to say as fresh as it.
  if (f.part === 'evening' && w.about !== CALL && w.about !== NOT_YET && (far > EARSHOT || f.clock - w.at > STALE)) return;
  for (const q of f.queue) if (q.who === w.who) q.at = Math.max(q.at, f.clock - STALE / 2);
  out(world, f, w.who, w.text, w.how === 'talk' && far > 8 ? 'shout' : w.how);
}
/** Lines with a time on them. */
function script(world: World, f: First, lines: readonly { at: number; who: AnyKey | readonly AnyKey[]; text: string; sung?: true }[], dt: number, from = 0): void {
  for (const l of lines) {
    const at = from + l.at;
    if (f.t < at || f.t - dt >= at) continue;
    const [who, ...others] = (typeof l.who === 'string' ? [l.who] : l.who) as [AnyKey, ...AnyKey[]];
    out(world, f, who, l.text, l.sung ? 'sing' : others.length || /[!]/.test(l.text) ? 'shout' : 'talk', others);
  }
}

function go(world: World, f: First, part: Part): void {
  f.part = part;
  f.t = 0;
  f.dawdle = 0;
  emit(world, { type: 'part', part });
}

const tagAt = (does: Tag['does'], x: number, y: number, z: number): Tag => ({ key: does === 'jump' ? 'jump' : does === 'throw' || does === 'strike' ? 'strike' : 'ring', does, x, y, z });
const heading = (s: Soul, to: { x: number; z: number }): void => {
  s.eyes = { x: to.x, y: hillY(to.x, to.z) + 1.4, z: to.z };
};

// ---------------------------------------------------------------- the evening

function yard(world: World, f: First, h: Hero): void {
  const tongue = f.loads[0] as Load;
  const wall = YARD_WALL[1];
  if (f.t > 1 && once(f, 'set off')) add(f, 'marl', f.w.SET_OFF.map((l) => l[1]), 'talk', 'off');
  if (h.arms === 'tongue' && once(f, 'lifted')) add(f, 'marl', [f.w.LIFTED]);
  if (!f.said.includes('lifted') && quietFor(f) > 9 && !spent(f, 'still', f.w.STILL_THERE)) add(f, 'marl', [another(f, 'still', f.w.STILL_THERE)]);
  const thole = soulAt(f, 'thole');
  const near = flat(h.pos, thole.pos);
  if (h.pos.x < 23.2 && near < 8.5 && once(f, 'stuck')) add(f, 'thole', [f.w.THOLE.stuck], 'talk', 'wall');
  if (h.arms === 'tongue' && f.said.includes('stuck') && (h.pos.x < 21.4 || f.clock - f.asked < 0.1) && once(f, 'full')) add(f, 'thole', [f.w.THOLE.full], 'talk', 'wall');
  const over = tongue.mode === 'lies' && tongue.pos.x < 18;
  if (over) drop(f, 'wall');
  if (over && h.pos.x > 18 && once(f, 'up')) add(f, 'thole', [f.w.THOLE.up], 'talk', 'knees');

  // However many times she drops it.
  if (tongue.mode === 'lies' && !over && h.pos.x > wall.x - 0.5) {
    if (f.t > 3.4 && flat(h.pos, tongue.pos) < 5) f.tag = tagAt('lift', tongue.pos.x, tongue.pos.y + 0.55, tongue.pos.z);
  } else if (h.arms === 'tongue' && h.pos.x < 22 && h.pos.x > wall.x) f.tag = tagAt('throw', wall.x, hillY(wall.x, wall.z) + WALL_HIGH + 0.75, clamp(h.pos.z, wall.z - 1.6, wall.z + 0.4));
  // Or back the other way, if that is where she left it.
  else if ((over && h.pos.x > wall.x - 0.5 && h.pos.x < 21.4) || (tongue.mode === 'lies' && !over && h.arms === null && h.pos.x < wall.x && h.pos.x > 15.4 && Math.abs(h.pos.z - wall.z) < 3.4)) f.tag = tagAt('jump', wall.x, hillY(wall.x, wall.z) + WALL_HIGH + 0.75, clamp(h.pos.z, wall.z - 1.6, wall.z + 0.4));

  if (h.pos.x < 17.8 && h.grounded && h.state === 'move') {
    if (over || h.arms === 'tongue') {
      drop(f, 'wall', 'knees');
      if (once(f, 'over')) add(f, 'thole', [f.w.THOLE.over]);
      go(world, f, 'evening');
      send(soulAt(f, 'marl'), 31.6, -5.2, 'stand', null, 1.7);
    } else if (once(f, 'left')) add(f, 'thole', [f.w.THOLE.left]);
  }
}

/** What somebody will say to anybody who stops near them for long enough. */
const pastimes = (f: First): Partial<Record<AnyKey, { hello?: readonly string[]; idle: readonly string[] }>> => ({
  thole: { idle: [...f.w.THOLE.proud, ...f.w.THOLE.idle] },
  batch: f.w.BATCH,
  orrice: f.w.ORRICE,
  swithin: { idle: f.w.SWITHIN },
  pomfrey: { idle: f.w.POMFREY },
});

function errands(world: World, f: First, h: Hero, dt: number): void {
  const near = (key: AnyKey): number => flat(soulAt(f, key).pos, h.pos);
  const [tongue, hen, basket] = f.loads as [Load, Load, Load];

  // They have been skipping to it since they could skip.
  if (f.hen === 'out' && h.arms !== 'hen' && quietFor(f) > (f.said.includes('rhyme') ? 3.2 : 0.4) && near('teasel') < 15 && !spent(f, 'rhyme', f.w.RHYMES)) add(f, 'teasel', another(f, 'rhyme', f.w.RHYMES), 'sing');

  if (f.hen === 'out') {
    if (near('teasel') < 7.2 && h.arms !== 'hen' && once(f, 'hen')) add(f, 'teasel', f.w.HENS.help, 'talk', 'hen');
    if (h.arms === 'hen' && once(f, 'hen held')) {
      drop(f, 'hen');
      add(f, 'fitch', [f.w.HENS.held[0]], 'shout', 'held');
      add(f, 'teasel', [f.w.HENS.held[1]], 'talk', 'held');
    }
  } else if (f.hen === 'roof' && hen.t > 1.5) {
    f.hen = 'in';
    hen.mode = 'done';
    drop(f, 'hen', 'held', 'wrong');
    emit(world, { type: 'hen', act: 'in' });
    add(f, 'fitch', [f.w.HENS.home[0]]);
    add(f, 'teasel', [f.w.HENS.home[1]]);
  }
  if (!f.apples) {
    if (near('pomfrey') < 7.4 && h.arms !== 'basket' && once(f, 'apples')) add(f, 'pomfrey', f.w.APPLES.help, 'talk', 'apples');
    if (h.arms === 'basket' && once(f, 'red')) {
      drop(f, 'apples');
      f.queue.unshift({ who: 'pomfrey', text: f.w.APPLES.held[0], how: 'shout', at: f.clock, about: 'red' });
    }
    if (basket.mode === 'done') {
      f.apples = true;
      add(f, 'batch', [f.w.APPLES.there[0]]);
      add(f, 'orrice', [f.w.APPLES.there[1]]);
    }
  }
  const bell = flat(h.pos, BELL);
  const has = h.arms === 'tongue';
  if (bell < 8.4 && (has || flat(tongue.pos, BELL) < 6) && once(f, 'wedge')) add(f, 'swithin', f.w.WEDGE.help, 'talk', 'wedge');
  if (f.wedge === 2 && tongue.mode === 'lies' && tongue.t > 0.35 && flat(tongue.pos, BELL) < 1.3) {
    if (f.hen === 'in' && f.apples && f.queue.length === 0 && f.clock > f.floor) {
      go(world, f, 'gather');
      return;
    }
    // Nobody has a do without everybody at it, and everybody is waiting for somebody to give them a hand.
    if (f.hen === 'out' && once(f, 'no hen')) add(f, 'batch', [f.w.NOT_YET.hen], 'shout', NOT_YET);
    if (!f.apples && f.hen === 'in' && once(f, 'no apples')) add(f, 'batch', [f.w.NOT_YET.apples], 'shout', NOT_YET);
  }

  for (const [key, p] of Object.entries(pastimes(f)) as [AnyKey, { hello?: readonly string[]; idle: readonly string[] }][]) {
    const d = near(key);
    const l = p.hello;
    if (l && d < 5.2 && !spent(f, `hello ${key}`, l) && quietFor(f) > 0.3) add(f, key, [another(f, `hello ${key}`, l)]);
    else if (d < 5.2 && quietFor(f) > 3.4 && !spent(f, `idle ${key}`, p.idle)) add(f, key, [another(f, `idle ${key}`, p.idle)]);
  }

  // The hen would rather be over here, or over there, or anywhere she isn't.
  if (hen.mode === 'walks' && f.hen === 'out') {
    const d = flat(hen.pos, h.pos);
    const shy = d < 2.1 && h.arms === null ? 1 : 0;
    const a = shy ? yawTo(h.pos, hen.pos) + 0.7 * Math.sin(f.clock * 2.1) : yawTo(hen.pos, { x: PECKING.x + 1.5 * Math.sin(f.clock * 0.31), z: PECKING.z + 1.3 * Math.cos(f.clock * 0.43) });
    const pecking = !shy && Math.sin(f.clock * 0.9) > 0.1;
    const v = shy ? 1.5 : pecking ? 0 : 0.7;
    const home = flat(hen.pos, PECKING) > 4.4;
    hen.yaw = turn(hen.yaw, home ? yawTo(hen.pos, PECKING) : a, (shy ? 7 : 3) * dt);
    hen.vel.x = Math.sin(hen.yaw) * v;
    hen.vel.z = Math.cos(hen.yaw) * v;
    hen.pos.x += hen.vel.x * dt;
    hen.pos.z += hen.vel.z * dt;
    hen.pos.y = hillY(hen.pos.x, hen.pos.z);
  }

  // Whichever thing it is that she could do something about.
  const l = within(world, h, REACH + 0.5);
  if (l && !h.arms && (l.id !== 'tongue' || f.wedge < 2 || flat(tongue.pos, BELL) > 1.3) && !(l.id === 'basket' && f.apples)) f.tag = tagAt('lift', l.pos.x, l.pos.y + (l.id === 'tongue' ? 0.55 : 0.75), l.pos.z);
  else if (h.arms === 'hen' && flat(h.pos, COOP) < 6) f.tag = tagAt('throw', COOP.x, hillY(COOP.x, COOP.z) + COOP.high + 0.95, COOP.z);
  else if (h.arms === 'basket' && flat(h.pos, TABLE) < 2.5) f.tag = tagAt('drop', TABLE.x, hillY(TABLE.x, TABLE.z) + TABLE.high + 0.7, TABLE.z);
  else if (has && f.wedge < 2 && f.said.includes('wedge') && flat(h.pos, WEDGE) < 5) f.tag = tagAt('strike', WEDGE.x, hillY(WEDGE.x, WEDGE.z) + 0.7, WEDGE.z);
  else if (has && f.wedge === 2 && flat(h.pos, BELL) < UNDER) f.tag = tagAt('drop', BELL.x, hillY(BELL.x, BELL.z) + 0.65, BELL.z);
}

/** What she let go of has come down somewhere. */
function cameDown(world: World, f: First, l: Load, hard: number): void {
  emit(world, { type: 'landed', what: l.id, x: l.pos.x, y: l.pos.y, z: l.pos.z, hard });
  if (l.id === 'hen' && f.hen === 'out') {
    if (flat(l.pos, COOP) < 1.25 && l.pos.y > hillY(COOP.x, COOP.z) + 0.8) {
      f.hen = 'roof';
      l.pos.y = hillY(COOP.x, COOP.z) + COOP.high;
      emit(world, { type: 'hen', act: 'roof' });
    } else {
      emit(world, { type: 'hen', act: 'cross' });
      if (quietFor(f) > -0.5) add(f, f.said.filter((s) => s === 'hen wrong').length % 3 === 0 ? 'fitch' : 'teasel', [another(f, 'hen wrong', f.w.HENS.wrong)], 'shout', 'wrong');
    }
  }
  if (l.id === 'basket' && l.mode === 'lies' && hard > 3) add(f, 'pomfrey', [another(f, 'dropped', f.w.APPLES.dropped)], 'shout');
  if (l.id !== 'tongue' || hard < 3) return;
  if (f.part === 'evening' && f.wedge < 2 && f.said.includes('wedge')) {
    const d = flat(l.pos, WEDGE);
    if (d < 1.15) {
      f.wedge++;
      emit(world, { type: 'wedge', n: f.wedge });
      drop(f, 'wedge');
      const [there, nails] = f.w.WEDGE.done;
      if (f.wedge === 1) add(f, 'swithin', [f.w.WEDGE.more[0] as string], 'talk', 'wedge');
      else {
        add(f, 'swithin', [there as string]);
        if (f.w.LANGUAGE !== null) add(f, 'orrice', [f.w.LANGUAGE], 'shout');
        add(f, 'swithin', [nails as string, f.w.WEDGE.under]);
      }
      return;
    }
    if (d < 5) {
      add(f, 'swithin', [another(f, 'missed', f.w.WEDGE.missed)], 'talk', 'wedge');
      return;
    }
  }
  clanked(f, l.pos);
}
/** Everybody has something to say about the noise it makes, once. */
function clanked(f: First, at: { x: number; z: number }): void {
  if (f.quiet.name > 0 || f.queue.length > 1) return;
  const s = f.souls.filter((q) => f.w.CLANKED[q.key as keyof typeof f.w.CLANKED] && !f.said.includes(`clank ${q.key}`) && flat(q.pos, at) < 11).sort((a, b) => flat(a.pos, at) - flat(b.pos, at))[0];
  if (!s) return;
  f.said.push(`clank ${s.key}`);
  add(f, s.key, [f.w.CLANKED[s.key as keyof typeof f.w.CLANKED] as string], 'shout');
}

// ---------------------------------------------------------------- the speech

function gather(world: World, f: First): void {
  if (once(f, 'gather')) {
    for (const [key, p] of Object.entries(TOASTERS) as [AnyKey, Post][]) {
      const s = soulAt(f, key);
      s.post = { ...p };
      if (key === 'marl') {
        s.pos = v3(ROUND.x, hillY(ROUND.x, ROUND.z), ROUND.z);
        s.to = null;
        s.act = 'gone';
      } else {
        s.pos.y = hillY(s.pos.x, s.pos.z);
        send(s, p.x, p.z, 'stand', p.yaw, key === 'teasel' || key === 'fitch' ? 3.4 : key === 'thole' ? 2.4 : 2.1);
      }
    }
    const b = soulAt(f, 'batch');
    b.post = { x: BARREL.x, z: BARREL.z, yaw: facing(BARREL, BARREL_TOP), seat: 0, up: BARREL.high };
    send(b, BARREL.x + 0.5, BARREL.z + 0.42, 'stand', null, 1.9);
    for (const [who, text] of f.w.GATHER) add(f, who as AnyKey, [text], who === 'batch' ? 'shout' : 'talk');
  }
  const b = soulAt(f, 'batch');
  if (!b.to && b.act !== 'toast' && f.t > 1.2) {
    b.pos.x = BARREL.x;
    b.pos.z = BARREL.z;
    b.yaw = b.post.yaw;
  }
  if (f.t > 8.4 && quietFor(f) > 0) {
    for (const k of EVERYBODY) if (k !== 'marl') arrive(f, k);
    go(world, f, 'toast');
  }
}
/** Whoever hasn't got there yet has now. */
function arrive(f: First, key: AnyKey): void {
  const s = soulAt(f, key);
  if (flat(s.pos, s.post) > 3) return;
  if (s.to) s.to.pace = Math.max(s.to.pace, 3);
}

function toast(world: World, f: First, h: Hero, dt: number): void {
  script(world, f, f.w.TOAST, dt);
  const marl = soulAt(f, 'marl');
  if (f.t > 11.6 && marl.act === 'gone') send(marl, marl.post.x, marl.post.z, 'stand', marl.post.yaw, 2.3);
  for (const k of EVERYBODY) {
    const s = soulAt(f, k);
    if (s.act === 'gone' || s.to) continue;
    heading(s, k === 'batch' ? (f.t > 14.6 && f.t < 21 ? marl.pos : h.pos) : f.t > 17.6 && f.t < 21 ? marl.pos : BARREL);
    if (f.t > 37.8 && s.act !== 'toast') Object.assign(s, { act: 'toast', st: 0 });
  }
  if (f.t >= TOASTED) go(world, f, 'lost');
}

// ---------------------------------------------------------------- and then

function stopped(world: World, f: First, key: AnyKey): void {
  const s = soulAt(f, key);
  if (f.gone.some((g) => g.who === s.id)) return;
  s.act = 'pause';
  s.st = 0;
  s.to = null;
  f.gone.push({ who: s.id, at: f.clock });
  emit(world, { type: 'pause', who: s.id });
}

function lost(world: World, f: First, h: Hero, dt: number): void {
  const q = f.quiet;
  script(world, f, f.w.LOST, dt);
  q.name = approach(q.name, 1, dt / 1.6);
  q.red = smooth((f.t - 16.6) / 5.4);
  q.front = lerp(12, 39, smooth((f.t - 14) / 24));
  const at = (s: number): boolean => f.t >= s && f.t - dt < s;
  if (at(4.4)) for (const k of EVERYBODY) if (soulAt(f, k).act === 'toast' && k !== 'batch') Object.assign(soulAt(f, k), { act: 'stand', st: 0 });
  if (at(5.2)) Object.assign(soulAt(f, 'batch'), { act: 'stand', st: 0 });
  // Somebody goes to look.
  if (at(12.9)) send(soulAt(f, 'fitch'), GATE.x + 2.5, GATE.z - 0.7, 'stand', facing({ x: GATE.x + 2.5, z: GATE.z - 0.7 }, GATE), 4.4);
  // It was his ladder. He goes right up to one.
  if (at(16.2)) send(soulAt(f, 'pomfrey'), HIS.x, HIS.z, 'stand', facing(HIS, { x: -2.1, z: -14 }), 2.6);
  if (at(28)) send(soulAt(f, 'teasel'), 0.9, -1.5, 'stand', facing({ x: 0.9, z: -1.5 }, before(world) ? STOOD : (TOASTERS.thole as Post)), 2.2);
  for (const [k, when] of stopsAt(f)) if (at(when)) stopped(world, f, k);
  for (const k of EVERYBODY) {
    const s = soulAt(f, k);
    if (s.act === 'pause' || s.to) continue;
    const batch = soulAt(f, 'batch').pos;
    heading(s, f.t > 12.4 && f.t < 20 ? GATE : f.t > 20 && f.t < 24 ? { x: -0.6, z: -16 } : k === 'batch' ? { x: h.pos.x, z: h.pos.z } : batch);
  }
  // Marl has seen what it is, and gone to get what she made.
  if (at(23.4)) send(soulAt(f, 'marl'), BELL.x + 0.31, BELL.z + 0.5, 'haul', facing({ x: BELL.x + 0.31, z: BELL.z + 0.5 }, BELL), 2.1);
  if (f.t > f.w.STOPS.over) {
    f.floor = Math.min(f.floor, f.clock);
    go(world, f, 'marl');
  }
}

/** How long it takes to tie something on that is meant to stay on. */
const TYING = 3.6;

/** She will go round a wall for her, or a table, but not without hurrying. */
function toHer(world: World, f: First, m: Soul, h: Hero): void {
  const d = flat(m.pos, h.pos) || 1;
  const to = { x: h.pos.x + ((m.pos.x - h.pos.x) / d) * 0.95, z: h.pos.z + ((m.pos.z - h.pos.z) / d) * 0.95 };
  round(world, f, m, to, 'stand', null, Math.min(6.2, 2.6 + f.t * 0.3));
}
/** Off over there, and round whatever there is in between. It has to be asked for until they get there. */
function round(world: World, f: First, s: Soul, to: { x: number; z: number }, act: SoulAct, yaw: number | null, pace: number): void {
  const r = f.round;
  if (f.clock >= r.due) {
    const clear = straight(world, s.pos, to);
    r.way = clear ? [] : wayTo(world, s.pos, to);
    r.due = f.clock + (clear ? 0.25 : 1);
  }
  while (r.way[0] && flat(r.way[0], s.pos) < 1.2) r.way.shift();
  const next = r.way[0];
  // Not off again from a standing start every time.
  if (s.to && flat(s.to, next ?? to) < 0.5) Object.assign(s.to, next ?? to, { pace, ...(next ? { act: 'stand', yaw: null } : { act, yaw }) });
  else if (next) send(s, next.x, next.z, 'stand', null, pace);
  else send(s, to.x, to.z, act, yaw, pace);
}

function marl(world: World, f: First, h: Hero, dt: number): void {
  const m = soulAt(f, 'marl');
  const tongue = f.loads[0] as Load;
  f.quiet.front = approach(f.quiet.front, 43, 0.5 * dt);
  if (h.bare) {
    if (h.arms) {
      // Whatever it was, it doesn't matter now.
      const l = f.loads.find((q) => q.id === h.arms) as Load;
      l.mode = 'lies';
      l.pos.y = hillY(l.pos.x, l.pos.z);
      h.arms = null;
      h.state = 'move';
    }
    tongue.mode = 'done';
    if (h.state !== 'tied') {
      const d = flat(m.pos, h.pos);
      // If she is up on top of something, it will have to be done from down there.
      if (d < 1.35 + clamp((f.t - 15) * 0.2, 0, 1.8) && h.grounded) {
        m.to = null;
        m.act = 'tie';
        m.st = 0;
        f.humming = true;
        h.state = 'tied';
        h.st = 0;
        h.vel = v3();
        out(world, f, 'marl', f.w.MARL_KNOWS[0] as string);
      } else if (m.act !== 'tie') toHer(world, f, m, h);
      heading(m, h.pos);
      return;
    }
    // Round to the back of her, which is where it goes.
    h.yaw = turn(h.yaw, facing(h.pos, GATE), 3 * dt);
    const b = forward(h.yaw);
    const k = 1 - Math.exp(-5 * dt);
    m.pos.x = lerp(m.pos.x, h.pos.x - b.x * 0.78, k);
    m.pos.z = lerp(m.pos.z, h.pos.z - b.z * 0.78, k);
    heading(m, h.pos);
    if (h.st > TYING * 0.6 && !f.said.includes('hung')) {
      f.said.push('hung');
      emit(world, { type: 'tied', hero: h.id });
    }
    if (h.st > TYING) {
      h.bare = false;
      h.state = 'move';
      h.st = 0;
      f.dawdle = 0;
      out(world, f, 'marl', f.w.MARL_KNOWS[1] as string);
      f.round.due = 0;
    }
    return;
  }
  const g = rightOf(GATE.yaw);
  const out_ = forward(GATE.yaw);
  const hold = { x: GATE.x + g.x * 1.0 - out_.x * 1.25, z: GATE.z + g.z * 1.0 - out_.z * 1.25 };
  if (f.gate === 0 && (m.to || flat(m.pos, hold) > 0.6)) round(world, f, m, hold, 'haul', GATE.yaw, Math.min(4.4, 2.8 + 0.04 * f.t));
  // She has gone ahead to hold it open.
  const at = !m.to && flat(m.pos, GATE) < 2.6;
  if (at && f.gate === 0) world.solids = world.solids.filter((s) => s.id !== 'gate');
  if (at || f.gate > 0) f.gate = approach(f.gate, 1, dt / 0.9);
  if (at) heading(m, h.pos);
  const past = (h.pos.x - GATE.x) * forward(GATE.yaw).x + (h.pos.z - GATE.z) * forward(GATE.yaw).z;
  if (f.gate > 0.6 && flat(h.pos, GATE) < 1.9 && past > -1.5) {
    h.state = 'held';
    h.st = 0;
    h.yaw = GATE.yaw;
    const by = forward(GATE.yaw);
    h.vel = v3(by.x * 3.1, 0, by.z * 3.1);
    emit(world, { type: 'shove', hero: h.id });
    out(world, f, 'marl', f.w.MARL_KNOWS[2] as string);
    f.bounds = 'blank';
    const q = f.quiet;
    q.front += flat(GATE, AFTER_HER) - flat(GATE, q);
    Object.assign(q, AFTER_HER);
    go(world, f, 'leave');
  } else if (f.t > 9 && (f.dawdle > 6 || world.lead.lost > 7) && quietFor(f) > (f.dawdle > 6 ? 0 : 5) && !spent(f, 'go on', f.w.GO_ON)) goOn(f);
}
function goOn(f: First): void {
  f.dawdle = 0;
  add(f, 'marl', [another(f, 'go on', f.w.GO_ON)]);
}

function leave(world: World, f: First, h: Hero, dt: number): void {
  const m = soulAt(f, 'marl');
  if (h.state === 'held' && h.st > 0.55) {
    h.state = 'move';
    h.st = 0;
  }
  h.unused = m.act === 'pause' ? approach(h.unused, 0, dt / 5) : 1;
  const from = flat(h.pos, GATE);
  // It comes down the hill after her, and never quite as fast as she can run.
  // Until she looks round there are still some houses, or she would have nothing to see go.
  const reach = flat(h.pos, f.quiet) - (m.act === 'pause' ? 7.5 : 27);
  if (h.state !== 'look') f.quiet.front = approach(f.quiet.front, Math.max(f.quiet.front, reach), (m.act === 'pause' ? 6.2 : 2.4) * dt);
  if (m.act !== 'pause') {
    heading(m, h.pos);
    // Not between one line and the next, where anybody might stop. In the middle of one.
    const into = f.clock - f.hum.at;
    if ((from > 20 || f.t > 46) && into > 0.85 && into < 2.4) hush(world, f, h);
    else if (from < 20 && quietFor(f) > 0 && f.dawdle > 6 && !spent(f, 'go on', f.w.GO_ON)) goOn(f);
  }
  // She would have to be made of something else not to look round.
  if (h.state === 'look') {
    if (h.st > 0.45) h.yaw = turn(h.yaw, yawTo(h.pos, GATE), 3.4 * dt);
    f.quiet.front = approach(f.quiet.front, flat(h.pos, f.quiet) - 2.6, 9.4 * smooth((h.st - 0.7) / 1.2) * dt);
    if (h.st > LOOKS) {
      h.state = 'move';
      h.st = 0;
    }
    return;
  }
  if (flat(h.pos, JETTY) < 9.5) go(world, f, 'landing');
}
/** How long she looks at it. */
export const LOOKS = 6.6;
function hush(world: World, f: First, h: Hero): void {
  stopped(world, f, 'marl');
  f.humming = false;
  f.queue.length = 0;
  h.state = 'look';
  h.st = 0;
  emit(world, { type: 'hush' });
}

// ---------------------------------------------------------------- the river

function landing(world: World, f: First, h: Hero): void {
  const w = soulAt(f, 'wherry');
  heading(w, h.pos);
  if (once(f, 'landing')) add(f, 'wherry', f.w.LANDING.map((l) => l[1]));
  if (w.act === 'sit' && f.t > 1.6) edge(w, BOLLARD.x + 0.35, BOLLARD.z - 0.75, 'stand');
  if (f.t > 1 && quietFor(f) > -0.6 && flat(h.pos, w.pos) < 9) go(world, f, 'asked');
}

function asked(world: World, f: First, h: Hero): void {
  const w = soulAt(f, 'wherry');
  if (!w.to) heading(w, h.pos);
  if (f.uttered === null) {
    if (h.state === 'move' && h.grounded) f.tag = tagAt('say', h.pos.x, h.pos.y + 2.25, h.pos.z);
    if (quietFor(f) > 8 && !spent(f, 'ask', f.w.ASK_AGAIN)) add(f, 'wherry', [another(f, 'ask', f.w.ASK_AGAIN)]);
    if (h.state === 'move' && h.grounded && f.meant.ring > 0) {
      f.meant.ring = 0;
      f.uttered = f.clock;
      h.state = 'utter';
      h.st = 0;
      h.vel = v3();
      h.yaw = facing(h.pos, w.pos);
      f.queue.length = 0;
      f.floor = f.clock + 2.8;
      emit(world, { type: 'utter', hero: h.id });
      for (const [who, text] of f.w.MOTH) add(f, who, [text]);
    }
    return;
  }
  if (h.state === 'utter') {
    h.yaw = turn(h.yaw, facing(h.pos, w.pos), 0.2);
    if (h.st > 2.3) {
      h.state = 'move';
      h.st = 0;
    }
  }
  // Once she has been put down as something, whoever is taking the money goes to take the rope.
  if (f.queue.length <= 1 && w.act !== 'haul' && !w.to) {
    const p = onDeck(f.ferry, -0.75, -1.1);
    send(w, p.x, p.z, 'haul', FERRY_YAW, 1.9);
  }
  if (quietFor(f) > 7 && !spent(f, 'get on', f.w.GET_ON)) add(f, 'wherry', [another(f, 'get on', f.w.GET_ON)]);
  const on = aboard(f.ferry, h.pos.x, h.pos.z, 0.25);
  if (on && f.queue.length === 0 && f.clock > f.floor - 0.4 && w.act === 'haul') {
    f.bounds = 'river';
    f.quiet.front = 92;
    go(world, f, 'crossing');
  }
}

/** How long before it has had enough. */
const TIPS = 15.4;
/** How far up on the side of the boat the goat is. */
export const climbing = (f: First): number => (f.part === 'crossing' ? smooth((f.t - 9.7) / 0.45) : 0);

function crossing(world: World, f: First, h: Hero, dt: number): void {
  script(world, f, f.w.CROSSING, dt);
  const was = { x: f.ferry.x, z: f.ferry.z };
  f.ferry.f = 0.53 * smooth(f.t / (TIPS + 1.2)) ** 0.9;
  Object.assign(f.ferry, ferryAt(f.ferry.f));
  f.ferry.tilt = 0.09 * smooth((f.t - 12.2) / 3);
  h.pos.x += f.ferry.x - was.x;
  h.pos.z += f.ferry.z - was.z;
  // There is a rail. It isn't much of one.
  const s = deckSpot(f.ferry, h.pos.x, h.pos.z);
  const at = onDeck(f.ferry, clamp(s.across, 0.32 - FERRY.hx, FERRY.hx - 0.32), clamp(s.along, 0.35 - FERRY.hz, FERRY.hz - 0.35));
  h.pos.x = at.x;
  h.pos.z = at.z;
  const goat = f.loads[3] as Load;
  for (const k of CREW) heading(soulAt(f, k), f.t > 7 ? goat.pos : k === 'wherry' ? ferryAt(1) : h.pos);
  if (f.t < TIPS) return;

  emit(world, { type: 'tip' });
  go(world, f, 'overboard');
  f.queue.length = 0;
  h.state = 'air';
  h.st = 0;
  h.grounded = false;
  h.vel = v3(-0.6, 4.4, -3.6);
  goat.mode = 'swims';
  goat.t = 0;
  goat.pos = { ...onDeck(f.ferry, 0.9, -0.4), y: STREAM };
  goat.pos.z -= 1.6;
  goat.vel = v3(-1.1, 0, -2.6);
  for (const [k, x, z] of [['wherry', HAULED_OUT.x, HAULED_OUT.z], ['sculley', JETTY_WEST.x - 2.4, JETTY_WEST.z - 0.6], ['marrow', JETTY_WEST.x - 2.9, JETTY_WEST.z + 0.9]] as const) {
    const s = soulAt(f, k);
    s.pos.z -= k === 'marrow' ? 1.9 : 1.4;
    s.act = 'swim';
    s.st = 0;
    s.to = { x, z, yaw: null, act: 'stand', pace: k === 'wherry' ? 1.75 : 1.5 };
  }
}

/** Round and round, a bit further down, where the bank sticks out. */
const EDDY = { x: -78.9, z: 2.6 } as const;
/** How far out of it she has to be before she looks like anything: all the way, with her boots full. */
const OUT_OF_IT = 0.06;

function overboard(world: World, f: First, h: Hero, dt: number): void {
  const goat = f.loads[3] as Load;
  const p = world.props[0] as BorneProp;
  if (goat.mode === 'swims') script(world, f, f.w.OVERBOARD, dt);
  // Down, and round, and up again with her hood full of it.
  if (h.grounded && f.t < 2.6 && h.state === 'move') {
    h.state = 'held';
    h.st = 0;
  } else if (h.state === 'held' && f.t > 2.9) {
    h.state = 'move';
    h.st = 0;
  }
  f.ferry.tilt = approach(f.ferry.tilt, 1, dt / 0.7);
  if (goat.mode === 'swims') {
    const a = f.clock * 0.55;
    const to = { x: EDDY.x + 0.9 * Math.sin(a), z: EDDY.z + 0.7 * Math.cos(a) };
    const v = Math.min(2.7, 0.35 + flat(goat.pos, to) * 0.62);
    const b = yawTo(goat.pos, to);
    goat.vel.x = lerp(goat.vel.x, Math.sin(b) * v, 2 * dt);
    goat.vel.z = lerp(goat.vel.z, Math.cos(b) * v, 2 * dt);
    goat.pos.x += goat.vel.x * dt;
    goat.pos.z += goat.vel.z * dt;
    goat.pos.y = STREAM - 0.1 + 0.05 * Math.sin(f.clock * 3.1);
    goat.yaw = turn(goat.yaw, yawTo(goat.pos, h.pos), 2 * dt);
    if (f.t > 13 && quietFor(f) > 6 && !spent(f, 'waits', f.w.PARSON_WAITS)) add(f, (['marrow', 'wherry', 'sculley'] as const)[f.said.filter((s) => s === 'waits').length % 3] as AnyKey, [another(f, 'waits', f.w.PARSON_WAITS)], 'shout');
    if (h.state === 'move' && flat(goat.pos, h.pos) < 3.4) f.tag = tagAt('lift', goat.pos.x, STREAM + 1.15, goat.pos.z);
  }
  p.on = h.arms === 'goat';
  p.x = h.pos.x;
  p.y = h.pos.y;
  p.z = h.pos.z;
  const w = soulAt(f, 'wherry');
  if (!p.on || h.state === 'lift' || h.deep > OUT_OF_IT || w.act !== 'stand') return;
  const eye = { x: w.pos.x, y: w.pos.y + 1.52, z: w.pos.z };
  const seen = glimpse(eye, h.pos, world).find((s) => s.cry === 'horns');
  if (!seen) return;
  f.sight = { at: world.t, who: w.id, eye };
  f.tale = taleOfTheFerry(h.id);
  world.record.push({ at: world.t, hero: h.id, cry: 'horns', part: 'head', prop: 'goat', witness: w.id, witnessName: 'the ferrywoman', heroPos: { ...h.pos }, eye, believed: 1, routed: 0 });
  h.state = 'held';
  h.st = 0;
  emit(world, { type: 'sight', hero: h.id, who: w.id, cry: 'horns' });
  go(world, f, 'ashore');
}

/** From when she sees it to when she says so; when it is there; when it isn't; and when she looks again. */
export const HEARTBEAT = { shout: 1.25, weight: 2.3, on: 2.36, off: 3.85, again: 4.45, no: 5.0, talk: 7.1 } as const;

function ashore(world: World, f: First, h: Hero, dt: number): void {
  const w = soulAt(f, 'wherry');
  const goat = f.loads[3] as Load;
  const at = (s: number): boolean => f.t >= s && f.t - dt < s;
  heading(w, h.pos);
  if (at(HEARTBEAT.shout)) {
    out(world, f, 'wherry', f.w.HORNS, 'shout');
    w.act = 'point';
    w.st = 0;
  }
  if (at(HEARTBEAT.on)) h.cry = { id: 'horns', since: world.t, shouter: w.id, prop: 'goat', strength: 3, peak: 3, next: Infinity, loud: null, lasts: 9 };
  if (at(HEARTBEAT.off)) {
    h.cry = null;
    h.state = 'move';
    h.st = 0;
    w.act = 'peer';
    w.st = 0;
    emit(world, { type: 'unsee', hero: h.id });
  }
  if (at(HEARTBEAT.no)) {
    out(world, f, 'wherry', f.w.NO_IT_HASNT, 'shout');
  }
  if (at(HEARTBEAT.no + 2.2)) {
    w.act = 'stand';
    w.st = 0;
  }
  script(world, f, f.w.ASHORE, dt, HEARTBEAT.talk);
  // He knows perfectly well how to walk.
  if (goat.mode === 'borne' && f.t > HEARTBEAT.no && h.deep < 0.05 && (f.t > 9 || h.pos.x < -90) && h.state === 'move') {
    const b = rightOf(h.yaw);
    h.arms = null;
    goat.mode = 'walks';
    goat.t = 0;
    goat.pos = v3(h.pos.x + b.x * 0.75, hillY(h.pos.x + b.x * 0.75, h.pos.z + b.z * 0.75), h.pos.z + b.z * 0.75);
    emit(world, { type: 'putdown', hero: h.id, what: 'goat', x: goat.pos.x, y: goat.pos.y, z: goat.pos.z });
  }
  if (goat.mode === 'walks') {
    // To the nearest thing with leaves on it.
    const to = { x: -88.4, z: -6.4 };
    const d = flat(goat.pos, to);
    const v = goat.t > 0.9 && d > 0.3 ? Math.min(1.15, d) : 0;
    goat.yaw = turn(goat.yaw, d > 0.4 ? yawTo(goat.pos, to) : 0.8, 3 * dt);
    goat.vel = v3(Math.sin(goat.yaw) * v, 0, Math.cos(goat.yaw) * v);
    goat.pos.x += goat.vel.x * dt;
    goat.pos.z += goat.vel.z * dt;
    goat.pos.y = hillY(goat.pos.x, goat.pos.z);
  }
  const last = HEARTBEAT.talk + (f.w.ASHORE[f.w.ASHORE.length - 1]?.at ?? 0);
  // And they go to get dry.
  if (f.t > last + 0.9)
    (['sculley', 'marrow'] as const).forEach((k, i) => {
      const s = soulAt(f, k);
      const n = f.said.filter((q) => q === `up ${k}`).length;
      if (s.to || n >= 3) return;
      f.said.push(`up ${k}`);
      const p = AWAY_WEST[[6, 11, 18][n] as number] as { x: number; z: number };
      send(s, p.x + i * 0.9, p.z + i * 0.7, 'stand', null, 2.5);
    });
  if ((h.pos.x < -103 && f.t > last + 1.8) || h.pos.x < -122) go(world, f, 'away');
}

// ---------------------------------------------------------------- what to do about it

/** What there is for her to do next, and where, for anybody who hasn't been able to tell from what people say. */
export function nextAtHome(world: World): Next | null {
  const f = world.first as First;
  const h = world.heroes[0] as Hero;
  const [tongue, hen, basket, goat] = f.loads as [Load, Load, Load, Load];
  const at = (what: string, p: { x: number; z: number }, near: number, by?: Next['by']): Next => ({ what, x: p.x, z: p.z, near, ...(by ? { by } : {}) });
  if (h.state === 'look' || h.state === 'held' || h.state === 'tied' || h.state === 'utter') return null;
  switch (f.part) {
    case 'yard': {
      const wall = YARD_WALL[1];
      // Up on top of it is neither one side nor the other.
      const side = h.pos.x < wall.x - 0.6 ? -1 : 1;
      const along = clamp(h.pos.z, wall.z - 1.6, wall.z + 0.9);
      if (h.arms === 'tongue') return at('wall', { x: 20.4, z: -0.4 }, 1.3);
      if (tongue.mode !== 'lies') return null;
      if (tongue.pos.x < 18) return h.pos.x < 21.6 ? at('over', { x: 16.6, z: along }, 0.5, []) : at('over', { x: 19.9, z: -0.4 }, 0.8);
      return side < 0 ? at('back', { x: 20.2, z: along }, 0.5, []) : at('tongue', tongue.pos, 1.3);
    }
    case 'evening': {
      if (h.arms === 'hen') return at('roof', { x: 10.8, z: 4.3 }, 1.6);
      if (h.arms === 'basket') return at('table', { x: TABLE.x, z: TABLE.z + 1.4 }, 1);
      if (h.arms === 'tongue') return f.wedge < 2 ? at('wedge', { x: WEDGE.x + 2.4, z: WEDGE.z + 1 }, 1.6) : at('bell', { x: BELL.x + 0.95, z: BELL.z + 0.85 }, 0.9);
      const down = f.wedge === 2 && tongue.mode === 'lies' && flat(tongue.pos, BELL) < 1.3;
      const all: Next[] = [];
      if (f.hen === 'out' && hen.mode === 'walks') all.push(at('hen', hen.pos, 1.3));
      if (!f.apples && basket.mode === 'lies') all.push(at('basket', basket.pos, 1.3));
      if (!down && tongue.mode === 'lies') all.push(at('clapper', tongue.pos, 1.3));
      // Whatever she was about is still what she is about, and otherwise it is whatever is nearest.
      return all.find((n) => n.what === world.lead.what) ?? all.sort((a, b) => flat(a, h.pos) - flat(b, h.pos))[0] ?? null;
    }
    case 'gather':
    case 'toast':
      // It can be heard from anywhere. It is better from behind everybody.
      return f.part === 'toast' && f.t > 12 ? null : at('crowd', { x: -3.2, z: 1.2 }, 2.6);
    case 'marl':
      if (h.bare) return f.t < 7 ? null : at('marl', soulAt(f, 'marl').pos, 1.6);
      return f.gate < 0.6 ? null : at('gate', GATE, 0.6);
    case 'leave':
      return at('down', JETTY, 9, LANE);
    case 'landing':
      return at('boat', { x: JETTY.x + 2.1, z: JETTY.z + 0.1 }, 3, LANE);
    case 'asked':
      if (f.uttered === null) return at('boat', { x: JETTY.x + 2.1, z: JETTY.z + 0.1 }, 6, LANE);
      return f.queue.length > 1 ? null : at('ferry', f.ferry, 0.7);
    case 'overboard':
      if (h.arms === 'goat') return at('beach', { x: BEACH.x - 1.4, z: BEACH.z }, 0.9, []);
      return goat.mode === 'swims' && f.t > 6 ? at('goat', goat.pos, 1.4, []) : null;
    case 'ashore':
      return f.t < HEARTBEAT.talk + 5 ? null : at('west', AWAY_WEST[AWAY_WEST.length - 1] as { x: number; z: number }, 2, AWAY_WEST);
    default:
      return null;
  }
}

// ---------------------------------------------------------------- all of it

export function stepFirst(world: World, dt: number): void {
  const f = world.first as First;
  const h = world.heroes[0] as Hero;
  f.t += dt;
  f.clock += dt;
  f.dawdle = Math.hypot(h.vel.x, h.vel.z) > 1 ? 0 : f.dawdle + dt;
  f.tag = null;
  f.free = f.part !== 'marl' && h.state !== 'held' && f.part !== 'crossing' && f.part !== 'away';
  for (const q of world.heroes) {
    const was = q.deep;
    q.deep = aboard(f.ferry, q.pos.x, q.pos.z) ? 0 : Math.min(depthAt(q.pos.x, q.pos.z), Math.max(0, STREAM - q.pos.y));
    if (was < 0.1 && q.deep >= 0.1) emit(world, { type: 'splash', x: q.pos.x, z: q.pos.z, big: q.deep > 0.6 });
  }
  switch (f.part) {
    case 'yard': yard(world, f, h); break;
    case 'evening': errands(world, f, h, dt); break;
    case 'gather': gather(world, f); break;
    case 'toast': toast(world, f, h, dt); break;
    case 'lost': lost(world, f, h, dt); break;
    case 'marl': marl(world, f, h, dt); break;
    case 'leave': leave(world, f, h, dt); break;
    case 'landing': landing(world, f, h); break;
    case 'asked': asked(world, f, h); break;
    case 'crossing': crossing(world, f, h, dt); break;
    case 'overboard': overboard(world, f, h, dt); break;
    case 'ashore': ashore(world, f, h, dt); break;
    case 'away': break;
  }
  for (const l of f.loads) {
    l.t += l.mode === 'borne' || l.mode === 'flies' ? 0 : dt;
    const came = stepLoad(world, l, dt);
    if (came) cameDown(world, f, l, came.hard);
  }
  for (const e of world.events) if (e.type === 'clank') clanked(f, h.pos);
  for (const s of f.souls) {
    if (s.act === 'pause') continue;
    if (s.act === 'swim') swim(s, dt);
    else stepSoul(world, s, dt);
    settle(world, f, s);
  }
  crewUp(f);
  // Whoever was up something has come down it to go anywhere.
  const marlGone = soulAt(f, 'marl');
  if (f.part === 'evening' && !marlGone.to && marlGone.act === 'stand' && f.t > 3) marlGone.act = 'gone';
  call(world, f);
  talk(world, f, h);
  hum(world, f);
}

/** Everybody but the goat. */
function swim(s: Soul, dt: number): void {
  s.st += dt;
  s.hush = Math.max(0, s.hush - dt);
  if (!s.to) return;
  const d = flat(s.pos, s.to);
  if (d < 0.25) {
    s.yaw = s.eyes ? yawTo(s.pos, s.eyes) : s.yaw;
    s.post = { x: s.pos.x, z: s.pos.z, yaw: s.yaw, seat: 0 };
    s.act = 'stand';
    s.st = 0;
    s.to = null;
    s.vel = v3();
    return;
  }
  const a = yawTo(s.pos, s.to);
  s.yaw = turn(s.yaw, a, 4 * dt);
  // They pull at it, and glide.
  const v = s.to.pace * (0.8 + 0.35 * Math.max(0, Math.sin(s.st * 4)));
  s.vel.x = lerp(s.vel.x, Math.sin(a) * v, 5 * dt);
  s.vel.z = lerp(s.vel.z, Math.cos(a) * v, 5 * dt);
  s.pos.x += s.vel.x * dt;
  s.pos.z += s.vel.z * dt;
  s.stride += v * dt;
}

/** How near the end of what they are doing somebody has to be to be left alone. */
export const paused = (f: First, id: number): boolean => f.gone.some((g) => g.who === id);
/** Whether a place is cloth already. */
/** How far the Quiet has got past here: one, and there is no colour left in it; two, and there is nothing. */
export function since(f: First, x: number, z: number): number {
  const q = f.quiet;
  const d = Math.hypot(x - q.x, z - q.z);
  if (!q.back) return q.front <= 0 ? -1 : (q.front - d) / 5.5;
  const { was, bare } = q.back;
  const s = bare.reduce((k, b) => Math.max(k, (b.r - Math.hypot(x - b.x, z - b.z)) / 2.2), (d - q.front) / 5.5);
  return Math.min(s, (was.front - Math.hypot(x - was.x, z - was.z)) / 5.5);
}
export const isCloth = (f: First, x: number, z: number): boolean => since(f, x, z) > 0;
export const TOP_OF_IT = TOP;
export type { SoulAct };
