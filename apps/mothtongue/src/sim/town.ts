// Slubwater, first thing. What a town does with somebody it has already heard about: it stops talking, and
// then it doesn't stop. Everything she can do here, and everything it costs her, is done to something that
// belongs to somebody: a line of washing, a water-gate, a door that was the right size yesterday.

import { assemble, downRoad, edge, put, send, sendHome, soul, type Country, type Town } from './country.ts';
import { knows, meets, stillSaid, whoKnows } from './firsthand.ts';
import { emit, say, setState } from './harm.ts';
import { has, much } from './legend.ts';
import { take } from './lines.ts';
import { WATER } from './lie.ts';
import { before as theLast } from './past.ts';
import { getsThere } from './road.ts';
import { CHILDREN, CROWD_POST, DAY_POST, HOME, NIGHT_POST, SOUL_KEYS, type Soul, type SoulAct, type SoulKey } from './souls.ts';
import { SAYINGS, girth, nameFor, scaleOf, strongest } from './sayings.ts';
import { arrive, missing, type Mood, type Saying, type Tale, type ThingId } from './tale.ts';
import type { Hero, Intent, Person, Solid, World } from './types.ts';
import { ALONG, BENCH, CROWMAN, DOCK, DOOR, GATE, LINE, OUT, PORT, ROOM, SINGING, SQUARE, STRAW_CART, WELL, inDock, inTown, quayAt, toTown, townYaw, treadY, wet } from './valley.ts';
import { approach, clamp, copy, flat, lerp, smooth, wrap, yawTo } from './vec.ts';
import { atHome, expected, mornings, stepVisit } from './visit.ts';
import {
  AT_THE_DOOR, BREAKFAST, BRING_IT_OUT, CHILD, COME_IN, COMING, HUNGRY, INDOORS, KIDS, KNOCKS, LOOSE, MISHAP, NAMED, NOBODY, NOT_LIKE_THAT, OPENED, OWN, QUIET_NOW, SAME_PORRIDGE, SEEN, SONG, SONG_FIRST, SONG_LAST,
  SOURED, SWEETENED, SWUNG, TREAT, WHO_IS_IT, WITNESS,
} from './words/town.ts';
import { SAME_AGAIN } from './words/again.ts';
import { IN_THERE, ISNT_COMING, WHERES_SHE_GONE } from './words/visit.ts';

/** Nobody's voice: a whole inn's. */
export const THE_INN = 190;
/** One bar of the tune. */
export const BAR = 1.5;
/**
 * Turning into it, in seconds from the moment she comes in at the gate. Her shadow goes first, one bar into
 * it, and a second later so does she; and then the next thing, two bars on. After the last of them, somebody
 * says who she is, somebody small says the only sensible thing anybody says, and then she can have her feet back.
 */
export const TURNING = { first: 2 * BAR, sudden: BAR, each: 2 * BAR, lag: 1, named: 1.9, asked: 4.4, free: 5.6, loose: 8.2 } as const;
/** The first time anybody ever calls her anything it is worth sewing, and everybody has to wait for that. */
const SEWN = 4.2;
/** Where she stops, when she sees them all. */
export const MARK = inTown(0, 3.2);

const country = (world: World): Country => world.country as Country;
const town = (world: World): Town => country(world).town;

/** What her shadow is on about, for as long as that is where everybody is looking: the next thing, and never mind what she has got already. */
export function onTheWall(b: Town['becoming']): ThingId | null {
  if (!b) return null;
  const since = b.t - (b.gate ? TURNING.first : TURNING.sudden);
  const n = Math.floor((since + 0.5) / TURNING.each);
  return n >= 0 && since - n * TURNING.each < TURNING.lag + 0.06 ? (b.said[n]?.thing ?? null) : null;
}

// ---------------------------------------------------------------- in at the gate

/** Those who never went anywhere, and those who only came in to see. */
const AT_HOME = SOUL_KEYS.filter((k) => !NIGHT_POST[k]);
const ABROAD = SOUL_KEYS.filter((k) => NIGHT_POST[k]);

/** They have been listening for it since it was dark. Whoever is still out on the road with it isn't here yet. */
function gather(world: World): void {
  const c = country(world);
  const all = c.town.heard !== null;
  // One of them doesn't need to. She has seen her.
  const home = expected(world);
  const come = [...AT_HOME, ...(all ? ABROAD : [])].filter((k) => !c.town.here.includes(k) && !(k === 'lovage' && home));
  if (come.length === 0) return;
  c.town.here.push(...come);
  assemble(world, CROWD_POST, come);
  if (home) atHome(world);
  for (const k of come) soul(world, k).eyes = { ...inTown(0, GATE.v), y: SQUARE + 1.4 };
}

/** The ones who told it, coming in at the gate behind it to see how it goes. */
function stragglers(world: World): void {
  const c = country(world);
  if (c.town.heard === null || c.town.becoming) return;
  ABROAD.forEach((k, n) => {
    if (c.town.here.includes(k) || world.t < (c.town.heard as number) + 7 + n * 1.5) return;
    c.town.here.push(k);
    const s = soul(world, k);
    put(s, { ...downRoad(HOME - 7 - (n % 3), n % 2 ? 0.6 : -0.6), seat: 0 });
    s.post = { ...DAY_POST[k] };
    // In through the arch first, and then wherever they were going.
    const q = inTown(n % 2 ? 0.5 : -0.5, 4.6);
    send(s, q.x, q.z, 'stand', null, 1.9);
  });
  for (const k of ABROAD) {
    const s = soul(world, k);
    if (c.town.here.includes(k) && !s.to && s.busy <= 0 && toTown(s.pos.x, s.pos.z).v > 3.9 && flat(s.pos, s.post) > 1) sendHome(s, 1.7);
  }
}

/** Straight to the gate, with everything there is to say about her already on the other side of it. For looking at, and for testing. */
export function arriveWith(world: World, tale: Tale): World {
  const c = country(world);
  world.phase = 'road';
  world.phaseT = 0;
  world.ending = 'told';
  c.open = true;
  c.tale = tale;
  c.far = HOME - 14;
  c.day = 1;
  world.people.forEach((p) => setState(p, 'gone'));
  world.heroes.forEach((h, n) => {
    const at = downRoad(HOME - 6, n * 1.2);
    h.pos = { x: at.x, y: treadY(at.x, at.z), z: at.z };
    h.yaw = h.view = at.yaw;
    h.dry = copy(h.pos);
  });
  getsThere(world);
  gather(world);
  return world;
}

/** She can't tell them, so they work it out. */
function atTheGate(world: World, h: Hero, dt: number): void {
  const g = town(world).gates;
  const { u, v } = toTown(h.pos.x, h.pos.z);
  const knownNow = town(world).heard !== null;
  if (knownNow || g.asked >= WHO_IS_IT.length) g.open = approach(g.open, 1, dt / 0.9);
  if (knownNow || g.asked >= WHO_IS_IT.length || v > GATE.v + 4.2 || v < GATE.v || Math.abs(u) > 4) return;
  g.t += dt;
  if (g.t < 0.5 + g.asked * 1.9) return;
  const reeve = soul(world, 'reeve');
  reeve.hush = 0;
  say(world, reeve.id, WHO_IS_IT[g.asked] as string, g.asked === 1 ? 'shout' : 'talk');
  g.asked++;
}

/**
 * What a square full of people does at the first sight of each. Nobody has told them to. How far it moves them, back
 * or closer; what they do there; and how high up it is that they are looking.
 */
const STARTLED: Record<ThingId, { by: number; acts: readonly SoulAct[]; high?: number }> = {
  goat: { by: -0.35, acts: ['peer', 'point', 'gape'] },
  bull: { by: -0.25, acts: ['peer', 'gape', 'peer', 'crane'] },
  king: { by: 0, acts: ['kneel', 'aside', 'peer'] },
  arms: { by: 0.3, acts: ['count', 'gape', 'count'] },
  grip: { by: 0.35, acts: ['stow', 'peer', 'stow'] },
  hot: { by: -0.3, acts: ['offer', 'peer', 'offer'] },
  fire: { by: 0.85, acts: ['shield', 'shield', 'gape'] },
  wings: { by: 0.25, acts: ['crane', 'crane', 'point'], high: 2.3 },
  church: { by: 0.6, acts: ['crane', 'gape', 'crane'], high: 2.8 },
  river: { by: 0.3, acts: ['mind', 'mind', 'peer'] },
  strides: { by: 0.2, acts: ['mind', 'gape', 'peer'] },
  hooves: { by: -0.15, acts: ['peer', 'mind', 'point'] },
  giant: { by: 0.5, acts: ['crane', 'shield', 'crane'], high: 3.6 },
  crows: { by: 0.7, acts: ['shield', 'crane', 'shield'], high: 1.8 },
  unseen: { by: 0, acts: ['seek', 'seek', 'gape'] },
  twin: { by: 0, acts: ['count', 'gape', 'peer'] },
  turnip: { by: -0.25, acts: ['peer', 'point', 'offer'] },
  honest: { by: 0.15, acts: ['shy', 'stow', 'aside'] },
  green: { by: -0.3, acts: ['peer', 'offer', 'point'] },
  gold: { by: -0.35, acts: ['offer', 'gape', 'offer'] },
  pinch: { by: 0.55, acts: ['stow', 'count', 'stow'] },
  iron: { by: 0.2, acts: ['peer', 'mind', 'gape'] },
  tail: { by: -0.2, acts: ['point', 'peer', 'shy'] },
  rain: { by: 0.9, acts: ['shield', 'shield', 'crane'], high: 2.6 },
  ghost: { by: 0.4, acts: ['gape', 'peer', 'shield'] },
  frost: { by: 0.35, acts: ['mind', 'mind', 'shy'] },
  dance: { by: 0.15, acts: ['mind', 'cheer', 'cheer'] },
  dead: { by: 0.35, acts: ['aside', 'gape', 'aside'] },
  night: { by: 0, acts: ['sleep', 'peer', 'sleep'] },
  wolf: { by: 1.05, acts: ['shield', 'stow', 'shield'] },
};

/** Here it is, then. */
function startle(world: World, h: Hero, thing: ThingId, n: number): void {
  const { here, becoming } = town(world);
  const b = becoming as NonNullable<Town['becoming']>;
  const { by, acts, high } = STARTLED[thing];
  const more = Math.abs(by) > Math.abs(b.room) ? by - b.room : 0;
  if (more) b.room = by;
  here.forEach((key, i) => {
    const s = soul(world, key as SoulKey);
    if (s.busy > 0 || s.act === 'gone' || (s.to && !s.to.facing)) return;
    const small = CHILDREN.has(key);
    let act = acts[(i * 2 + n) % acts.length] as SoulAct;
    // A child has never been told to be frightened of anything on this list.
    if (small && (act === 'shield' || act === 'kneel' || act === 'stow')) act = 'gape';
    s.eyes = high ? { x: h.pos.x, y: h.pos.y + high, z: h.pos.z } : h.pos;
    const d = Math.max(0.5, flat(s.pos, h.pos));
    if (more && d < 7) edge(s, s.pos.x + ((s.pos.x - h.pos.x) / d) * more, s.pos.z + ((s.pos.z - h.pos.z) / d) * more, act);
    else {
      s.act = act;
      // And not all of them at the same moment.
      s.st = -0.09 * ((i * 5 + n) % 6);
    }
  });
  // Whoever is next to the smallest of them has hold of her by the collar.
  if (b.room >= 0.6 && more > 0 && here.includes('wick') && here.includes('comfit')) {
    const [w, by2] = [soul(world, 'wick'), soul(world, 'comfit')];
    const to = w.to ?? w.pos;
    const d = Math.max(0.5, flat(to, h.pos));
    send(by2, to.x + ((to.x - h.pos.x) / d) * 0.46, to.z + ((to.z - h.pos.z) / d) * 0.46, 'offer', yawTo(to, h.pos), 2.4);
  }
}

/** For as long as it is only a shadow, whoever is standing by the wall it is on has the best of it. */
function onlookers(world: World, h: Hero): void {
  const at = toTown(h.pos.x, h.pos.z);
  for (const k of ['tunnock', 'mump', 'sculley'] as const) {
    const s = soul(world, k);
    if (!town(world).here.includes(k) || (s.to && !s.to.facing)) continue;
    s.eyes = { ...inTown(at.u, -7.2), y: SQUARE + 2.7 };
    s.act = 'crane';
    s.st = -0.2;
  }
}

/** Whoever has come in at the gate and hasn't been told who they are yet. */
const notYet = (world: World): Hero | undefined => world.heroes.find((h) => !town(world).turned.includes(h.id));
/** Where the other one waits: under the arch until it is their turn, and to one side of it afterwards. */
const UNDER_THE_ARCH = inTown(-0.62, 6.1);
const TO_ONE_SIDE = inTown(-2.35, 2.75);

/** The other one, while everybody is looking at the first. */
function wait(world: World, h: Hero): void {
  const b = town(world).becoming;
  const done = notYet(world)?.id !== h.id;
  const to = done ? TO_ONE_SIDE : UNDER_THE_ARCH;
  h.state = 'held';
  const d = flat(h.pos, to);
  // Whoever has dawdled is only just coming up to it now.
  if (d > 9) Object.assign(h.pos, { ...downRoad(HOME - 1.5, 0.5) });
  const v = Math.min(2.3, d * 2);
  const a = yawTo(h.pos, to);
  h.vel.x = d > 0.1 ? Math.sin(a) * v : 0;
  h.vel.z = d > 0.1 ? Math.cos(a) * v : 0;
  const her = world.heroes.find((q) => q.id === b?.hero);
  h.yaw = d > 0.4 ? a : her ? yawTo(h.pos, her.pos) : h.yaw;
}

function begin(world: World, h: Hero, gate: boolean): void {
  const c = country(world);
  const tale = c.tales.find((t) => t.who === h.id) ?? (c.tale as Tale);
  const life = c.life.find((l) => l.hero === h.id);
  const said = stillSaid(life, arrive(tale, 'Slubwater'));
  // The biggest of them first: that is the one they are all waiting for.
  const order = strongest(said);
  c.town.becoming = { t: 0, hero: h.id, said: order, shade: 0, done: 0, gate, named: false, asked: false, room: 0, wait: c.dusk ? SEWN : 0 };
  h.said = [];
  h.state = 'held';
  h.st = 0;
  life?.known.push({ town: 'Slubwater', name: nameFor(order), said: order, gaps: missing(tale) });
  c.town.turned.push(h.id);
  world.phase = 'gate';
  world.phaseT = 0;
  for (const s of c.souls)
    if (!s.to && c.town.here.includes(s.key)) {
      s.act = 'gape';
      s.st = 0;
      s.eyes = h.pos;
    }
}

/** Whoever says the next thing: the nearest of these who hasn't just said something. */
function speaker(world: World, from: readonly SoulKey[], n: number): Soul {
  const list = from.filter((k) => town(world).here.includes(k)).map((k) => soul(world, k));
  return (list.find((_, i) => i === n % list.length) ?? list[0]) as Soul;
}

function turning(world: World, h: Hero, i: Intent, dt: number): void {
  const c = country(world);
  const b = c.town.becoming as NonNullable<Town['becoming']>;
  // Anybody who has been somebody before may get on with it.
  const first = b.gate ? TURNING.first : TURNING.sudden;
  const last = first + (b.said.length - 1) * TURNING.each + TURNING.lag;
  const sewing = b.wait > 0 && b.t > last + TURNING.named - 0.1 && b.t < last + TURNING.asked + b.wait;
  const hurry = b.done > 0 && !sewing && (i.strike || i.jump || i.ring) ? 2.6 : 1;
  const before = b.t;
  b.t += dt * hurry;
  const at = (t: number): boolean => before < t && b.t >= t;

  if (b.gate) {
    // She comes in out of the light, slower and slower, and stops.
    const d = flat(h.pos, MARK);
    const v = Math.min(2.1, d * 1.6);
    const a = yawTo(h.pos, MARK);
    h.vel.x = d > 0.12 ? Math.sin(a) * v : 0;
    h.vel.z = d > 0.12 ? Math.cos(a) * v : 0;
    // Whatever is blown out from under her after that, she goes on facing them all.
    if (d > 0.5 && b.t < first) h.yaw = a;
  } else h.vel.x = h.vel.z = 0;

  b.said.forEach((s, n) => {
    const t = first + n * TURNING.each;
    if (at(t)) {
      b.shade++;
      emit(world, { type: 'shade', hero: h.id, part: s.part, thing: s.thing });
      onlookers(world, h);
    }
    if (at(t + TURNING.lag)) {
      b.done++;
      h.said.push(s as Saying);
      emit(world, { type: 'become', hero: h.id, part: s.part, thing: s.thing, n, of: b.said.length });
      startle(world, h, s.thing, n);
    }
    if (at(t + TURNING.lag + 0.45)) say(world, speaker(world, ['clout', 'sallow', 'marrow', 'comfit', 'bannock'], n * 2 + (world.seed % 3)).id, SEEN[s.thing], 'talk');
  });
  const name = nameFor(b.said as Saying[]) ?? '';
  if (at(last + TURNING.named) && name) {
    b.named = true;
    emit(world, { type: 'named', hero: h.id, name });
    say(world, soul(world, 'reeve').id, (theLast(world)?.name === name ? SAME_AGAIN : (NAMED[world.seed % NAMED.length] as string)).replace('{name}', name).replace(/(^|[.] )\*(.)/g, (_, a: string, x: string) => `${a}*${x.toUpperCase()}`), 'talk');
    // One of them hasn't been listening. She has been looking.
    const w = soul(world, 'wick');
    const a = yawTo(h.pos, w.pos);
    send(w, h.pos.x + Math.sin(a) * 1.35, h.pos.z + Math.cos(a) * 1.35, 'offer', a + Math.PI, 1.5);
    w.has = (b.said[0] as Saying).thing === 'fire' ? 'candle' : null;
  }
  if (at(last + TURNING.asked + b.wait)) {
    b.asked = true;
    say(world, soul(world, 'wick').id, CHILD[(b.said[0] as Saying).thing], 'talk');
  }
  if (at(last + TURNING.free + b.wait)) {
    // There are two of them, and they have only heard about one so far.
    const two = notYet(world);
    if (two) {
      for (const k of c.town.here) soul(world, k as SoulKey).busy = 0;
      sendHome(soul(world, 'wick'), 2.4);
      begin(world, two, true);
      return;
    }
    for (const q of world.heroes) {
      q.state = 'move';
      q.st = 0;
    }
    world.phase = 'town';
    world.phaseT = 0;
    h.state = 'move';
    h.st = 0;
    c.town.next = world.t + 4.5;
  }
}

// ---------------------------------------------------------------- how they carry on

/** They come up to her because of what they have heard. It is always the same thing they want, and it is never her. */
function attend(world: World, h: Hero): void {
  const c = country(world);
  const t = c.town;
  if (world.t < t.next || h.said.length === 0 || h.state === 'wedged' || h.state === 'sit' || h.pull) return;
  const said = strongest(h.said);
  const s = said[t.round % said.length] as Saying;
  const rule = SAYINGS[s.thing];
  const here = c.souls.filter((q) => q.busy > 0).length;
  if (here >= Math.max(1, rule.many)) return;
  const who = c.souls
    .filter((q) => t.here.includes(q.key) && q.busy <= 0 && !q.to && q.hush <= 0 && q.act !== 'gone' && q.key !== 'lovage' && flat(q.pos, h.pos) < 13 && Math.abs(q.pos.y - h.pos.y) < 1.2)
    // Whoever hasn't had a go yet, and then whoever is nearest.
    .sort((a, b) => a.turns * 5 + flat(a.pos, h.pos) - b.turns * 5 - flat(b.pos, h.pos))[0];
  if (!who) return;
  t.round++;
  who.turns++;
  // They don't stand in the way unless that is what it is.
  const small = CHILDREN.has(who.key);
  const usual = small ? KIDS[s.thing] : TREAT[s.thing];
  const pool = small ? usual : s.mood === 'sour' && t.round % 2 ? SOURED : s.mood === 'sweet' && t.round % 2 ? SWEETENED : usual;
  const text = take(world, pool, who.id) ?? take(world, usual, who.id);
  t.next = world.t + (text ? 4.2 : 6.5);
  // You can't frighten a child with a story. They have heard it, and they want a go.
  const shy = s.mood === 'sour' && !small;
  const act = shy ? 'shy' : small && rule.act === 'aside' ? 'point' : rule.act;
  const near = shy ? Math.max(3.4, rule.near) : small ? Math.min(1.6, rule.near) : rule.near;
  // Nobody says anything to the back of somebody's head. They come round to where they will be looked at.
  const from = wrap(yawTo(h.pos, who.pos) - h.view);
  const side = Math.sign(from) || 1;
  const a = h.view + side * clamp(Math.abs(from), 0.5, 1.75);
  // Kneeling is done in front of somebody. So is stopping them.
  const face = rule.act === 'kneel' ? h.yaw + (t.round % 2 ? 0.5 : -0.5) : a;
  const spot = { x: h.pos.x + Math.sin(face) * near, z: h.pos.z + Math.cos(face) * near };
  who.busy = 6.5;
  who.has = rule.bring;
  who.eyes = h.pos;
  if (rule.many === 0 || (flat(who.pos, h.pos) < near + 0.6 && Math.abs(from) < 1.9)) {
    who.act = act;
    who.st = 0;
  } else send(who, spot.x, spot.z, act, yawTo(spot, h.pos), shy ? 1.2 : 2.3);
  if (text) say(world, who.id, text, shy ? 'mutter' : 'talk');
}

/** To somebody who has no story yet: they talk about the one who is coming. */
/** Or to somebody who had one until just now, and hasn't any more. They would like to know what she has done with her. */
function ignore(world: World, h: Hero): void {
  const t = town(world);
  if (world.t < t.next) return;
  const who = country(world).souls.find((q) => t.here.includes(q.key) && q.hush <= 0 && q.act !== 'gone' && flat(q.pos, h.pos) < 3.6 && q.key !== 'lovage');
  if (!who) return;
  const been = t.visit?.once.includes('enters');
  const text = !t.turned.includes(h.id) ? take(world, NOBODY, who.id) : ((been && t.round % 2 === 0 ? take(world, IN_THERE, who.id) : null) ?? take(world, WHERES_SHE_GONE, who.id));
  if (!text) return;
  t.next = world.t + 3.4;
  if (been) t.round++;
  who.eyes = h.pos;
  say(world, who.id, text, 'talk');
}

/** Whichever of them is nearest to it. */
const nearest = (world: World, p: { x: number; z: number }): Hero => world.heroes.reduce((a, b) => (flat(b.pos, p) < flat(a.pos, p) ? b : a), world.heroes[0] as Hero);

function manners(world: World, dt: number): void {
  const c = country(world);
  for (const s of c.souls) {
    if (!c.town.here.includes(s.key)) continue;
    const h = nearest(world, s.pos);
    if (s.busy > 0) {
      s.busy -= dt;
      // They don't stay to be talked to. They only wanted to be able to say they had.
      if (s.busy <= 0) {
        s.has = null;
        s.eyes = null;
        sendHome(s);
      }
    } else if (!s.to && s.act !== 'gone') s.eyes = flat(s.pos, h.pos) < 7.5 && h.said.length > 0 && !has(h, 'unseen') ? h.pos : null;
  }
  // Something only one of them would say.
  if (world.t > c.town.next - 1.6)
    for (const k of Object.keys(OWN) as SoulKey[]) {
      const s = soul(world, k);
      const h = nearest(world, s.pos);
      if (h.said.length === 0 || s.hush > 0 || s.busy > 0 || flat(s.pos, h.pos) > 2.8 || c.town.becoming) continue;
      const text = take(world, OWN[k] ?? [], s.id);
      if (!text) continue;
      say(world, s.id, text, 'talk');
      c.town.next = Math.max(c.town.next, world.t + 3);
      break;
    }
}

/** Nobody walks through anybody. Whoever is on their knees isn't going to move, either. */
export function elbow(world: World, h: Hero): void {
  const c = world.country;
  if (!c || h.state === 'held') return;
  for (const s of c.souls) {
    if (s.act === 'gone' || s.act === 'ride' || (world.upland && s.key === 'grutch') || h.cry?.id === 'ghost' || Math.abs(s.pos.y - h.pos.y) > 1.2) continue;
    const r = s.act === 'kneel' ? 0.78 : CHILDREN.has(s.key) ? 0.5 : 0.58;
    const d = flat(s.pos, h.pos);
    if (d >= r || d < 1e-4) continue;
    const firm = s.act === 'kneel' || s.act === 'sit' || s.act === 'sleep';
    const [nx, nz] = [(h.pos.x - s.pos.x) / d, (h.pos.z - s.pos.z) / d];
    const by = r - d;
    h.pos.x += nx * by * (firm ? 1 : 0.6);
    h.pos.z += nz * by * (firm ? 1 : 0.6);
    if (!firm) {
      s.pos.x -= nx * by * 0.4;
      s.pos.z -= nz * by * 0.4;
    }
  }
}

// ---------------------------------------------------------------- things that belong to somebody

const spill = (world: World, h: Hero, what: string, at: { x: number; z: number }): void => emit(world, { type: 'mishap', what, hero: h.id, x: at.x, z: at.z });

/** Whoever it belongs to. */
function owner(world: World, key: SoulKey, pool: readonly string[], how: 'shout' | 'talk' = 'shout'): void {
  const s = soul(world, town(world).here.includes(key) ? key : 'clout');
  s.hush = 0;
  say(world, s.id, take(world, pool, s.id), how);
}

/** Between two posts, at about the height of a hat. */
function overLine(p: { x: number; z: number }): number {
  const { a, b } = LINE;
  const [lx, lz] = [b.x - a.x, b.z - a.z];
  const l2 = lx * lx + lz * lz;
  const t = clamp(((p.x - a.x) * lx + (p.z - a.z) * lz) / l2, 0.08, 0.92);
  return Math.hypot(p.x - a.x - lx * t, p.z - a.z - lz * t);
}

function mischief(world: World, h: Hero, dt: number): void {
  const c = country(world);
  const t = c.town;
  const { u, v } = toTown(h.pos.x, h.pos.z);
  const speed = Math.hypot(h.vel.x, h.vel.z);
  const wide = girth(h.said);

  // The washing. It has only ever had to be higher than a person.
  if (t.line.up && (wide.high > 0.15 || wide.wide > 0.6 || has(h, 'fire')) && h.pos.y < SQUARE + 1.5 && overLine(h.pos) < 0.34) {
    t.line = { up: false, t: 0, on: h.id };
    spill(world, h, has(h, 'fire') ? 'lineburn' : 'line', h.pos);
    if (h.state === 'move' && !has(h, 'fire')) {
      h.state = 'snag';
      h.st = 0;
    }
    owner(world, 'peg', MISHAP.line);
  }
  if (!t.line.up) t.line.t += dt;

  // The straw cart.
  if (t.cart.how === 'whole' && has(h, 'fire') && flat(h.pos, STRAW_CART) < 2.1) {
    t.cart = { how: 'burning', t: 0 };
    spill(world, h, 'cart', STRAW_CART);
    owner(world, 'comfit', MISHAP.cart);
    const s = soul(world, 'comfit');
    s.has = 'bucket';
    s.busy = 7;
    const a = yawTo(h.pos, s.pos);
    send(s, h.pos.x + Math.sin(a) * 1.7, h.pos.z + Math.cos(a) * 1.7, 'offer', null, 3.6);
  }
  t.cart.t += dt;
  if (t.cart.how === 'burning' && t.cart.t > 5) t.cart = { how: 'burnt', t: 0 };
  const wet1 = soul(world, 'comfit');
  if (wet1.has === 'bucket' && wet1.act === 'offer' && has(h, 'fire') && flat(wet1.pos, h.pos) < 3.2) {
    wet1.has = null;
    douse(world, h);
    say(world, wet1.id, take(world, MISHAP.douse, wet1.id), 'shout');
  }

  // The well. It only goes down when she comes near it, and it comes up again when she has gone.
  const near = world.heroes.some((q) => has(q, 'river') && flat(q.pos, WELL) < 3.4);
  if (near && t.well.dry === 0) owner(world, 'crake', MISHAP.well);
  if (near && t.well.dry === 0) spill(world, h, 'well', WELL);
  t.well.dry = approach(t.well.dry, near ? 1 : t.well.dry > 0 ? 0.001 : 0, dt * 0.9);

  // The landing. It was all right for people.
  if (t.landing.whole && (has(h, 'church') || has(h, 'iron')) && inDock(u, v) && v < DOCK.v0 + DOCK.landing && u < -6.6 && h.grounded) {
    t.landing = { whole: false, t: 0 };
    spill(world, h, 'landing', h.pos);
    h.state = 'stagger';
    h.st = 0;
    h.vel.x = h.vel.z = 0;
    owner(world, 'sculley', MISHAP.landing);
  }
  t.landing.t += dt;

  // Four iron feet, on stone, by the water.
  t.slip = Math.max(0, t.slip - dt);
  if ((has(h, 'hooves') || has(h, 'frost')) && t.slip === 0 && h.state === 'move' && h.grounded && speed > 4.6 && u < quayAt(v) + 3.4 && v < 6 && v > -7) {
    t.slip = 7;
    h.state = 'dodge';
    h.st = 0.12;
    h.aim = Math.atan2(h.vel.x, h.vel.z);
    h.dodgeWait = 0.7;
    spill(world, h, 'slip', h.pos);
    say(world, soul(world, 'marrow').id, take(world, MISHAP.slip, 0), 'talk');
  }

  // Whatever a scarecrow does to crows.
  if (has(h, 'crows') && h.state !== 'pinned' && h.state !== 'burst' && t.slip === 0 && flat(h.pos, CROWMAN) < 1.7) {
    t.slip = 6;
    h.state = 'pinned';
    h.st = 0;
    h.vel.x = h.vel.z = 0;
    emit(world, { type: 'snag', hero: h.id, how: 'crows' });
    say(world, soul(world, 'wick').id, take(world, MISHAP.scare, 0), 'talk');
  }

  // Anything anybody was holding.
  if ((has(h, 'arms') || has(h, 'pinch') || has(h, 'wolf')) && world.t > t.taken) {
    const s = c.souls.find((q) => q.has && q.has !== 'bucket' && flat(q.pos, h.pos) < 1.35);
    if (s) {
      s.has = null;
      t.taken = world.t + 3.5;
      spill(world, h, 'hands', s.pos);
      s.hush = 0;
      say(world, s.id, take(world, MISHAP.hands, s.id), 'shout');
    }
  }
}

/** A bucket of water. It isn't put out by it, only down. */
export function douse(world: World, h: Hero): void {
  h.damp = 6;
  spill(world, h, 'douse', h.pos);
  if (h.state === 'move') {
    h.state = 'stagger';
    h.st = 0;
  }
}

// ---------------------------------------------------------------- breakfast is on the other side of it

const portAt = inTown(PORT.u, (PORT.v0 + PORT.v1) / 2);
/** Where the gate can be got hold of from: the wet end of the landing. */
const POST = inTown(PORT.u, DOCK.v0 + DOCK.landing / 2);

/** Everything any of it can do to a water-gate, and what she has to do to make it do it. */
export function opens(h: Hero, by: 'strike' | 'ring' | 'dodge' | 'there'): ThingId | null {
  const d = Math.min(flat(h.pos, POST), flat(h.pos, portAt) - 1.2);
  const { u } = toTown(h.pos.x, h.pos.z);
  for (const s of strongest(h.said)) {
    if (!has(h, s.thing)) continue;
    switch (s.thing) {
      case 'king':
      case 'honest':
      case 'dance':
        // They only have to be told.
        if (by === 'ring' && flat(h.pos, portAt) < 17) return s.thing;
        break;
      case 'dead':
      case 'night':
      case 'rain':
      case 'pinch':
      case 'ghost':
        // She has only to turn up.
        if (by === 'there' && d < 1.9) return s.thing;
        break;
      case 'crows':
        if ((by === 'dodge' || by === 'strike') && d < 6) return 'crows';
        break;
      case 'wings':
      case 'strides':
        if (by === 'there' && u < PORT.u - 0.4) return s.thing;
        break;
      case 'river':
        if (by === 'there' && u < PORT.u - 0.9) return 'river';
        break;
      case 'giant': {
        // It is the shadow that does it, so it has to be the shadow that gets there. The sun is behind the town gate.
        const f = scaleOf(s.size) * 4.2;
        const tip = { x: h.pos.x - OUT.x * f, z: h.pos.z - OUT.z * f };
        if (by === 'strike' && (d < 2.8 || flat(tip, POST) < 3.4 || flat(tip, portAt) < 3.4)) return 'giant';
        break;
      }
      default:
        if (by === 'strike' && d < 2.5) return s.thing;
    }
  }
  return null;
}

/** What it goes up on her shoulders for, if she is down there; and how long she has hold of it. */
const LIFTS = new Set<ThingId>(['goat', 'bull', 'arms', 'grip', 'hot', 'fire', 'church', 'hooves', 'giant', 'unseen', 'twin', 'turnip', 'iron', 'tail']);
export const LIFTING = 2.35;
/** Between two of the bars. She gets in under it as it comes up, until it is standing on her; and then out from under it again. */
const under = (p: { up: number; t: number }): { x: number; z: number } => inTown(PORT.u + lerp(0.46, 0.06, smooth(p.up) * (1 - smooth((p.t - LIFTING + 0.42) / 0.38))), DOCK.v0 + 0.945);
const UNDER_IT = under({ up: 0, t: 0 });

function openPort(world: World, h: Hero, how: ThingId): void {
  const t = town(world);
  if (t.port.how) return;
  t.port = { up: 0, how, t: 0, by: h.id, lift: LIFTS.has(how) && flat(h.pos, UNDER_IT) < 3 && Math.abs(h.pos.y - DOCK.floor) < 0.5 };
  emit(world, { type: 'port', how });
  // Somebody has to pull. It was never going to be the king.
  if (how === 'king' || how === 'grip' || how === 'dance')
    for (const s of country(world).souls.filter((q) => flat(q.pos, portAt) < 12 && !CHILDREN.has(q.key)).slice(0, 5)) {
      s.act = how === 'dance' ? 'cheer' : 'haul';
      s.st = 0;
      s.busy = 3.4;
      s.eyes = { ...portAt, y: SQUARE };
    }
}

const RISES: Partial<Record<ThingId, number>> = { wings: 0, strides: 0, crows: 0, river: 0, ghost: 0 };

function port(world: World, dt: number): void {
  const c = country(world);
  const t = c.town;
  const p = t.port;
  if (!p.how) {
    for (const q of world.heroes) {
      const there = opens(q, 'there');
      if (there) openPort(world, q, there);
    }
    const h = nearest(world, soul(world, 'bannock').pos);
    // It can smell itself being talked about.
    const b = soul(world, 'bannock');
    if (h.said.length > 0 && !t.becoming && b.hush <= 0 && b.busy <= 0 && flat(b.pos, h.pos) < 4.5 && world.t > t.next - 2) {
      const text = take(world, HUNGRY, b.id);
      if (text) {
        say(world, b.id, text, 'talk');
        t.next = Math.max(t.next, world.t + 3.2);
      }
    }
    return;
  }
  const before = p.t;
  p.t += dt;
  const at = (s: number): boolean => before < s && p.t >= s;
  if (p.lift) {
    const who = world.heroes.find((q) => q.id === p.by) ?? (world.heroes[0] as Hero);
    if (who.state !== 'held') {
      who.state = 'held';
      who.st = 0;
    }
    const k = 1 - Math.exp(-dt * 12);
    who.vel.x = who.vel.z = 0;
    const to = under(p);
    who.pos.x += (to.x - who.pos.x) * k;
    who.pos.z += (to.z - who.pos.z) * k;
    who.yaw += wrap(townYaw(-1.45) - who.yaw) * k;
    if (p.t >= LIFTING) {
      p.lift = false;
      who.state = 'move';
      who.st = 0;
    }
  }
  if (RISES[p.how as ThingId] === undefined) p.up = smooth((p.t - 0.35) / 1.5);
  const boat = t.boat;
  boat.t += dt;
  // In it comes, if there is still anything to come in on.
  const clearWay = p.up > 0.7;
  const dry = world.heroes.find((q) => has(q, 'river') && flat(q.pos, inTown(boat.u, boat.v)) < 5.5);
  if (clearWay && !boat.aground) {
    if (dry && boat.u < -7.6) {
      boat.aground = true;
      spill(world, dry, 'aground', inTown(boat.u, boat.v));
      owner(world, 'marrow', MISHAP.aground);
    } else boat.u = approach(boat.u, -6.7, 1.25 * dt);
  } else if (boat.aground && !dry) boat.aground = false;

  if (at(0.75)) owner(world, 'bannock', [OPENED[p.how as ThingId]]);
  if (at(4.6)) {
    t.fed = world.t;
    emit(world, { type: 'breakfast' });
    owner(world, 'bannock', BREAKFAST);
    c.souls.forEach((s, i) => {
      if (s.key === 'lovage' || !t.here.includes(s.key)) return;
      const q = inTown(-3.0 + 0.62 * (i % 4), 3.3 - 0.75 * Math.floor(i / 2) + 0.2 * (i % 2));
      s.busy = 9 + (i % 5);
      s.has = 'loaf';
      send(s, q.x, q.z, 'cheer', null, 2.6);
    });
  }
  if (at(7.4)) say(world, soul(world, 'sculley').id, take(world, BREAKFAST, 0), 'shout');
  if (at(10)) say(world, soul(world, 'comfit').id, take(world, BREAKFAST, 0), 'talk');
}

/** Whatever is in the way of the iron. Returns whether anything was. */
export function struckInTown(world: World, h: Hero, reach: number, arc: number, hit: string[]): boolean {
  const c = world.country;
  if (!c || world.upland || (world.phase !== 'town' && world.phase !== 'gate')) return false;
  // It goes through all of it. It always has.
  if (has(h, 'ghost')) return false;
  const facing = (p: { x: number; z: number }, more = 0): boolean => flat(p, h.pos) < 0.7 || (flat(p, h.pos) < reach + more && Math.abs(wrap(yawTo(h.pos, p) - h.aim)) < arc);
  let any = false;
  const once = (id: string, act: () => void): void => {
    if (hit.includes(id)) return;
    hit.push(id);
    any = true;
    act();
  };
  if (!c.town.port.how) {
    const how = opens(h, 'strike');
    if (how) once('port', () => openPort(world, h, how));
    else if (facing(POST, 0.6) || flat(h.pos, POST) < 2.2)
      once('port', () => {
        emit(world, { type: 'thump', who: -1 });
        owner(world, 'bannock', [NOT_LIKE_THAT], 'talk');
      });
  }
  if (c.town.cart.how === 'whole' && (has(h, 'bull') || has(h, 'goat') || has(h, 'hooves') || has(h, 'arms') || has(h, 'church')) && facing(STRAW_CART, 0.8))
    once('cart', () => {
      c.town.cart = { how: 'spilt', t: 0 };
      spill(world, h, 'cart', STRAW_CART);
      owner(world, 'comfit', MISHAP.cart);
    });
  if (facing(SINGING, 0.6)) once('inn', () => knock(world));
  // Nobody here is going to hit her back. They would only like her to stop.
  for (const s of c.souls) {
    if (s.act === 'gone' || !facing(s.pos)) continue;
    once(`soul${s.id}`, () => {
      const a = yawTo(h.pos, s.pos);
      s.vel.x = Math.sin(a) * 3.2;
      s.vel.z = Math.cos(a) * 3.2;
      s.to = null;
      s.act = 'shy';
      s.st = 0;
      s.busy = Math.max(s.busy, 1.6);
      if (s.hush <= 0) say(world, s.id, take(world, SWUNG, s.id), 'shout');
    });
  }
  return any;
}

function knock(world: World): void {
  const s = town(world).song;
  emit(world, { type: 'knock' });
  if (s.hush > 0) return;
  s.hush = 3.4;
  const text = take(world, KNOCKS, THE_INN);
  if (text) emit(world, { type: 'say', who: THE_INN, text, how: 'shout' });
}

export function rungInTown(world: World, h: Hero): void {
  const c = country(world);
  if (world.phase !== 'town' || world.upland) return;
  if (!c.town.port.how) {
    const how = opens(h, 'ring');
    if (how) openPort(world, h, how);
  }
  // Whoever is on their knees gets off them, if it is a king that says so.
  if (has(h, 'king'))
    for (const s of c.souls)
      if (s.act === 'kneel') {
        s.busy = 0.01;
        s.hush = Math.max(s.hush, 1);
      }
}
export function burstInTown(world: World, h: Hero): void {
  if (world.phase !== 'town' || world.upland || town(world).port.how) return;
  const how = opens(h, 'dodge');
  if (how) openPort(world, h, how);
}

// ---------------------------------------------------------------- a door that was the right size yesterday

/** Those who are simply too much for it. */
export const WEDGE: ReadonlySet<ThingId> = new Set<ThingId>(['goat', 'bull', 'king', 'arms', 'wings', 'giant', 'church', 'twin', 'honest', 'tail']);
/** Those who aren't to be let in at all: by people who can't see them, or who wish they couldn't, or who have gone to bed. */
const SHUTS: ReadonlySet<ThingId> = new Set<ThingId>(['unseen', 'rain', 'dead', 'night', 'wolf']);
/** In at the front and out at the back, and how long it takes them. */
const ROUND: Partial<Record<ThingId, number>> = { strides: 0.85, dance: 2.9, ghost: 2.6 };
/** In as far as the middle of the kitchen; and what goes over when they get there. */
const OVER: Partial<Record<ThingId, readonly [Hero['state'], string]>> = { river: ['move', 'kettle'], hooves: ['stagger', 'plates'], turnip: ['stagger', 'plates'], frost: ['stagger', 'kettle'], pinch: ['move', 'plates'], iron: ['stagger', 'floor'] };
const threshold = inTown(DOOR.u - 0.12, DOOR.v);
/** How far short of it each of them stops her. */
const STICKS: Partial<Record<ThingId, number>> = { goat: 0.72, bull: 0.38, king: 0.66, arms: 0.45, wings: 0.42, church: 0.32, giant: 0.5, twin: 0.42, honest: 0.66, tail: -0.34 };
/** How many good heaves it takes to get out of a doorway, and how long before the doorway gives up by itself. */
const HEAVES = 4;
const GIVES = 4.6;
/** Into the house, and out of it. */
export const INSIDE = Math.atan2(ALONG.x, ALONG.z);

const inside = (u: number, v: number): boolean => u > ROOM.u0 && u < ROOM.u1 && v > ROOM.v0 && v < ROOM.v1;

function doorway(world: World, intents: readonly Intent[], dt: number): void {
  const c = country(world);
  const t = c.town;
  const d = t.door;
  // Whoever is in it; and until somebody is, whoever is nearest to being.
  const h = d.at === 'open' ? nearest(world, threshold) : (world.heroes[d.hero] ?? (world.heroes[0] as Hero));
  const i = intents[h.id] as Intent;
  const lovage = soul(world, 'lovage');
  const { u, v } = toTown(h.pos.x, h.pos.z);
  const line = (n: 0 | 1): void => {
    lovage.hush = 0;
    if (d.how) say(world, lovage.id, AT_THE_DOOR[d.how as ThingId][n], n === 0 ? 'shout' : 'talk');
  };
  d.t += dt;

  // She has got this door the right size for some people.
  const known = knows(world, h, lovage);
  if (d.at === 'open') {
    if (!known && d.said < 2 && lovage.hush <= 0 && !lovage.to && flat(h.pos, threshold) < 3.6 && u < DOOR.u && !t.becoming) {
      d.said++;
      lovage.eyes = h.pos;
      say(world, lovage.id, take(world, COME_IN, 0), 'talk');
    }
    // Somebody nobody has heard of can simply come in and sit down.
    const said = strongest(h.said.filter((s) => has(h, s.thing)));
    const top = said[0];
    if (!top) {
      if (!known && inside(u, v) && t.porridge.mode === 'no') {
        t.porridge = { mode: 'coming', t: 0 };
        say(world, lovage.id, INDOORS[0] as string, 'talk');
      }
      return;
    }
    const out = u > DOOR.u + 0.1;
    const nearly = Math.abs(v - DOOR.v) < 0.62 && (out ? u < DOOR.u + 0.55 && u > DOOR.u : u > DOOR.u - (SHUTS.has(top.thing) ? 1.3 : 0.62) && u < DOOR.u + 0.2);
    const going = (h.vel.x * ALONG.x + h.vel.z * ALONG.z) * (out ? -1 : 1);
    if (!nearly || (going < 0.6 && h.state !== 'charge')) return;
    d.how = top.thing;
    d.t = 0;
    d.heaves = 0;
    d.hero = h.id;
    const still = (state: Hero['state']): void => {
      h.state = state;
      h.st = 0;
      h.vel.x = h.vel.z = 0;
    };
    if (WEDGE.has(top.thing)) {
      d.at = 'jammed';
      still('wedged');
      d.out = out;
      emit(world, { type: 'door', act: 'jam' });
      if (top.thing === 'church') spill(world, h, 'floor', h.pos);
      // They would all like to be let in as well.
      if (top.thing === 'king')
        c.souls.filter((s) => t.here.includes(s.key) && !s.to && s.key !== 'lovage' && flat(s.pos, h.pos) < 12).slice(0, 4).forEach((s, k) => {
          const q = inTown(DOOR.u - 1.5 - 0.2 * k, DOOR.v + (k - 1.5) * 0.85);
          s.busy = 5;
          send(s, q.x, q.z, 'kneel', yawTo(q, h.pos), 2.8);
        });
    } else if (top.thing === 'grip') {
      d.at = 'off';
      still('held');
      emit(world, { type: 'door', act: 'off' });
    } else if (top.thing === 'hot' || top.thing === 'green' || top.thing === 'gold') {
      d.at = 'stuck';
      still('stagger');
      push(h, 3.4);
      emit(world, { type: 'door', act: top.thing === 'hot' ? 'weld' : top.thing === 'green' ? 'leaf' : 'gilt' });
    } else if (SHUTS.has(top.thing)) {
      d.at = 'shut';
      still('held');
      emit(world, { type: 'door', act: 'shut' });
    } else if (top.thing === 'fire') {
      d.at = 'done';
      push(h, 4.2);
      still('stagger');
      push(h, 4.2);
      h.damp = 6;
      spill(world, h, 'douse', h.pos);
    } else if (top.thing === 'crows') {
      d.at = 'done';
      still('pinned');
      emit(world, { type: 'snag', hero: h.id, how: 'crows' });
    } else {
      // The river, seven-league legs, hooves on a wet floor, and the rest: they all get in. It is only then that it goes wrong.
      d.at = 'done';
      still('held');
      if (ROUND[top.thing]) emit(world, { type: 'door', act: 'through' });
    }
    return;
  }

  const before = d.t - dt;
  const at = (s: number): boolean => before < s && d.t >= s;
  if (at(0.3)) line(0);
  const me = d.hero === h.id;

  if (d.at === 'jammed' && me && h.state === 'wedged') {
    // In the middle of it, and as far in as whatever it is will let her.
    const in_ = inTown(DOOR.u + (d.out ? 1 : -1) * (STICKS[d.how as ThingId] ?? 0.5), DOOR.v);
    const k = 1 - Math.exp(-dt * 26);
    h.pos.x += (in_.x - h.pos.x) * k;
    h.pos.z += (in_.z - h.pos.z) * k;
    h.yaw = d.out ? INSIDE + Math.PI : INSIDE;
    const heave = (['jump', 'dodge', 'strike', 'ring'] as const).some((k) => h.want[k] > 0);
    if (heave && d.t > 0.5 && h.st > 0.26) {
      for (const k of ['jump', 'dodge', 'strike', 'ring'] as const) h.want[k] = 0;
      h.st = 0;
      d.heaves++;
      emit(world, { type: 'heave', hero: h.id, n: d.heaves });
    } else if (Math.hypot(i.mx, i.my) > 0.4 && h.st > 0.6 && d.t > 0.6) {
      // Pushing is as good as anything.
      h.st = 0;
      d.heaves += 0.75;
      emit(world, { type: 'heave', hero: h.id, n: Math.floor(d.heaves) });
    }
    if (d.heaves >= HEAVES || d.t > GIVES) {
      d.at = 'done';
      d.t = 1;
      emit(world, { type: 'door', act: 'free' });
      h.pos = { ...inTown(DOOR.u - 0.62, DOOR.v), y: SQUARE };
      h.yaw = INSIDE;
      h.state = 'stagger';
      h.st = -0.25;
      push(h, 5.2);
      line(1);
    }
    return;
  }
  if (d.at === 'off' && me) {
    if (at(0.9)) {
      h.state = 'stagger';
      h.st = 0;
      push(h, 2.6);
    }
    if (at(1.7)) line(1);
  } else if (ROUND[d.how as ThingId] && d.at === 'done') {
    const long = ROUND[d.how as ThingId] as number;
    // In at the front, out at the back, round the house, and into the beans.
    const way: readonly (readonly [number, number])[] = [[DOOR.u, DOOR.v], [ROOM.u1 + 0.7, DOOR.v + 0.2], [ROOM.u1 + 0.9, 3.5], [8.7, 3.55], ...(d.how === 'dance' ? ([[5.1, 3.4], [4.7, 1.7]] as const) : [])];
    const k = clamp(d.t / long, 0, 1) * (way.length - 1);
    if (d.t < long + 0.01) {
      const n = Math.min(way.length - 2, Math.floor(k));
      const [a, b] = [way[n] as readonly [number, number], way[n + 1] as readonly [number, number]];
      const p = inTown(lerp(a[0], b[0], k - n), lerp(a[1], b[1], k - n));
      // She goes round and round as she goes round, if it's that.
      h.yaw = d.how === 'dance' ? wrap(d.t * 7.5) : yawTo(h.pos, p);
      h.pos.x = p.x;
      h.pos.z = p.z;
      h.state = 'held';
    } else if (h.state === 'held') {
      h.state = 'move';
      h.st = 0;
    }
    if (at(long + 0.95)) line(1);
  } else if (OVER[d.how as ThingId] && d.at === 'done') {
    const [after, what] = OVER[d.how as ThingId] as readonly [Hero['state'], string];
    if (d.t < 0.75) {
      const p = inTown(lerp(DOOR.u, 7.7, smooth(d.t / 0.7)), DOOR.v);
      h.pos.x = p.x;
      h.pos.z = p.z;
      h.yaw = INSIDE;
      h.state = 'held';
    } else if (h.state === 'held') {
      h.state = after;
      h.st = after === 'stagger' ? -0.7 : 0;
      spill(world, h, what, h.pos);
    }
    if (at(1.9)) line(1);
  } else if (at(d.at === 'shut' ? 2.2 : 1.8)) {
    if (!WEDGE.has(d.how as ThingId)) line(1);
    if (d.at === 'shut' && h.state === 'held') {
      h.state = 'move';
      h.st = 0;
    }
  }

  // It is only porridge. It can go outside.
  if (d.at !== 'jammed' && at(4.6)) {
    lovage.hush = 0;
    say(world, lovage.id, BRING_IT_OUT, 'talk');
    t.porridge = { mode: 'coming', t: 0 };
  }
}

const push = (h: Hero, by: number): void => {
  h.vel.x = -ALONG.x * by;
  h.vel.z = -ALONG.z * by;
};

/** Where she sits, and where the old woman does. */
export const SEAT = inTown(BENCH.u - 0.02, BENCH.v - 0.38);
const HERS = inTown(BENCH.u - 0.02, BENCH.v + 0.38);

function porridge(world: World, dt: number): void {
  const c = country(world);
  const p = c.town.porridge;
  const h = nearest(world, SEAT);
  if (p.mode === 'no' || h.pull) return;
  const before = p.t;
  p.t += dt;
  const at = (s: number): boolean => before < s && p.t >= s;
  const lovage = soul(world, 'lovage');
  const known = h.said.length > 0;
  if (p.mode === 'coming' && known) {
    if (at(1.2)) {
      // Round by the garden, with two bowls. She has done it before, for smaller reasons.
      const from = inTown(7.4, 3.1);
      put(lovage, { ...from, yaw: 0, seat: 0 });
      lovage.has = 'bowl';
      lovage.post = { ...HERS, yaw: townYaw(-Math.PI / 2), seat: BENCH.high };
      send(lovage, HERS.x, HERS.z, 'sit', townYaw(-Math.PI / 2), 1.5);
    }
    if (p.t > 1.4 && !lovage.to) {
      p.mode = 'out';
      p.t = 0;
      say(world, lovage.id, SAME_PORRIDGE[0] as string, 'talk');
    }
    return;
  }
  if (p.mode === 'out') {
    if (h.state === 'move' && flat(h.pos, SEAT) < 1.15 && (Math.hypot(h.vel.x, h.vel.z) < 0.6 || p.t > 1)) {
      h.state = 'sit';
      h.st = 0;
      h.vel.x = h.vel.z = 0;
      h.pos = { x: SEAT.x, y: SQUARE, z: SEAT.z };
      h.yaw = townYaw(-Math.PI / 2);
      emit(world, { type: 'sit', hero: h.id });
      p.mode = 'eaten';
      p.t = 0;
    } else if (at(9) && flat(h.pos, lovage.pos) > 3) say(world, lovage.id, SAME_PORRIDGE[1] as string, 'talk');
    return;
  }
  if (p.mode === 'eaten' && known) {
    if (at(1.6) && !world.used.has(SAME_PORRIDGE[1] as string)) {
      world.used.add(SAME_PORRIDGE[1] as string);
      say(world, lovage.id, SAME_PORRIDGE[1] as string, 'talk');
    }
    if (at(7.5)) finish(world);
  }
}

function finish(world: World): void {
  // They have had their breakfast on the same bench. That is all it takes.
  for (const h of world.heroes) meets(world, h, soul(world, 'lovage'), null);
  world.phase = 'over';
  world.phaseT = 0;
  emit(world, { type: 'end', ending: world.ending ?? 'told' });
}

// ---------------------------------------------------------------- everybody else

/** The one who was there. He comes in at the gate when it is all over, and nobody asks him. */
function lastIn(world: World): void {
  const c = country(world);
  const r = c.runner;
  if (!r) return;
  const p = world.people.find((q) => q.id === r.who) as Person;
  const h = nearest(world, p.pos);
  if (r.mode === 'spent' && world.phase === 'town' && world.phaseT > 9) {
    const from = downRoad(HOME - 7);
    p.pos = { x: from.x, y: treadY(from.x, from.z), z: from.z };
    r.mode = 'trudge';
    r.t = 0;
    setState(p, 'released');
    p.st = 3;
  } else if (r.mode === 'trudge' && flat(p.pos, inTown(0, 4.2)) < 1.4) {
    r.mode = 'in';
    r.t = 0;
    setState(p, 'sat', Infinity);
  } else if (r.mode === 'in' && p.hush <= 0 && flat(p.pos, h.pos) < 3.6 && world.t > c.town.next - 2 && !c.town.becoming) {
    const text = take(world, WITNESS, p.id);
    if (text) {
      say(world, p.id, text, 'mutter');
      p.hush = 7;
      c.town.next = Math.max(c.town.next, world.t + 3.5);
    }
  }
}

/** One verse of it: two lines, and what they are about. The first and the last aren't about anything. */
export interface VerseOf {
  thing: ThingId | null;
  mood: Mood;
  size: number;
  lines: readonly [string, string];
}
/** All of it, for whoever is going to sing it, and whoever is going to listen. Nobody has heard of her, and there isn't one. */
export function songOf(world: World): VerseOf[] {
  const c = world.country;
  if (!c?.tale || c.town.heard === null) return [];
  const said = strongest(arrive(c.tale, ''));
  const all = said[0]?.mood ?? 'plain';
  return [{ thing: null, mood: all, size: 2, lines: SONG_FIRST }, ...said.map((d) => ({ thing: d.thing, mood: d.mood, size: d.size, lines: SONG[d.thing] })), { thing: null, mood: all, size: 2, lines: SONG_LAST }];
}

/** What they are singing in there. They have the tune already, and most of the facts. */
function singing(world: World, dt: number): void {
  const c = country(world);
  const h = nearest(world, SINGING);
  const s = c.town.song;
  s.hush = Math.max(0, s.hush - dt);
  if (s.hush > 0 || c.town.becoming || h.pull || flat(h.pos, SINGING) > 7.5) return;
  const verse = songOf(world)[s.verse]?.lines;
  if (!verse) return;
  const before = s.t;
  s.t += dt;
  verse.forEach((text, i) => {
    if (before <= i * 2 * BAR && s.t > i * 2 * BAR) emit(world, { type: 'say', who: THE_INN, text, how: 'sing' });
  });
  if (s.t >= verse.length * 2 * BAR) {
    s.verse++;
    s.t = 0;
  }
}

/** It has got here after all, and she is standing in the middle of the square with a face like a plate. */
function caught(world: World, h: Hero): void {
  const c = country(world);
  const m = c.moth;
  // She has only just got in. They hadn't finished looking round.
  const { u, v } = toTown(h.pos.x, h.pos.z);
  if (m?.mode === 'seek' && world.phaseT < 2.4 && v > 3 && Math.abs(u) < 2 && h.state === 'move') {
    c.moth = null;
    begin(world, h, true);
    return;
  }
  // It can't settle on somebody who is with somebody who knows her. It goes round and round.
  if (m?.mode === 'seek' && flat(m.pos, h.pos) < 0.5 && !c.town.becoming && ['move', 'sit', 'air'].includes(h.state) && !whoKnows(world, h)) {
    c.moth = null;
    begin(world, h, false);
  }
}

export function stepTown(world: World, intents: readonly Intent[], dt: number): void {
  const c = country(world);
  const t = c.town;

  if (world.phase === 'road') {
    // Whoever is furthest along. The other one is only ever a few steps behind.
    const h = nearest(world, inTown(0, GATE.v));
    const { u, v } = toTown(h.pos.x, h.pos.z);
    // Somebody hears her on the bridge.
    if (c.far > HOME - 15) gather(world);
    atTheGate(world, h, dt);
    if (c.far > HOME - 6 && t.heard !== null && !world.used.has(QUIET_NOW)) {
      world.used.add(QUIET_NOW);
      say(world, soul(world, 'reeve').id, QUIET_NOW, 'mutter');
    }
    if (v > GATE.v - 0.4 || v < 0 || Math.abs(u) > 2) return;
    emit(world, { type: 'gate', known: t.heard !== null });
    if (t.heard !== null) begin(world, h, true);
    else {
      world.phase = 'town';
      world.phaseT = 0;
      t.next = world.t + 1;
      // One of them has something on the hob.
      const l = soul(world, 'lovage');
      if (!expected(world)) {
        l.post = { ...DAY_POST.lovage };
        sendHome(l, 1.4);
      }
    }
    return;
  }
  if (world.phase === 'gate') {
    const b = t.becoming;
    if (!b) return;
    const h = world.heroes[b.hero] as Hero;
    const any = intents.find((q) => q.strike || q.jump || q.ring) ?? (intents[b.hero] as Intent);
    for (const q of world.heroes) if (q !== h) wait(world, q);
    turning(world, h, any, dt);
    return;
  }
  if (world.phase !== 'town') return;

  // They can only pester one of them at a time.
  const h = world.heroes[world.clock % world.heroes.length] as Hero;
  // Back to whatever they were doing, once they have had a good look.
  if (world.heroes.some((q) => q.said.length > 0 || q.shed)) {
    const b = t.becoming;
    if (b) {
      b.t += dt;
      const last = (b.gate ? TURNING.first : TURNING.sudden) + (b.said.length - 1) * TURNING.each + TURNING.lag;
      if (b.t > last + TURNING.loose + b.wait) {
        say(world, soul(world, 'wick').id, LOOSE, 'talk');
        t.becoming = null;
        soul(world, 'wick').busy = 3;
      }
    }
    SOUL_KEYS.forEach((k, n) => {
      const s = soul(world, k);
      const go = 2.2 + n * 0.55;
      if (!t.here.includes(k)) return;
      if (world.phaseT - dt < go && world.phaseT >= go && k !== 'wick') {
        if (!(k === 'lovage' && t.porridge.mode !== 'no')) s.post = { ...DAY_POST[k] };
        if (s.busy <= 0) sendHome(s, 1.5);
      } else if (k === 'wick' && s.busy <= 0 && s.act === 'offer' && !t.becoming) {
        s.post = { ...DAY_POST.wick };
        sendHome(s, 1.4);
      }
    });
    const isnt = ISNT_COMING[mornings(world, world.heroes[0] as Hero) % ISNT_COMING.length] as string;
    if (expected(world) && world.phaseT > 2.6 && !t.visit?.once.length && !world.used.has(isnt)) {
      world.used.add(isnt);
      say(world, speaker(world, ['bannock', 'clout', 'sallow'], mornings(world, world.heroes[0] as Hero)).id, isnt, 'talk');
      t.next = Math.max(t.next, world.t + 3.8);
    }
    if (h.said.length > 0) attend(world, h);
    else ignore(world, h);
  } else {
    if (t.heard === null && c.moth && (c.moth.mode === 'seek' || (c.moth.mode === 'fly' && c.moth.miles > HOME - 14)) && !world.used.has(COMING[0] as string)) {
      COMING.forEach((text, n) => {
        world.used.add(text);
        const who = soul(world, (['reeve', 'clout', 'peg', 'sallow'] as const)[n] as SoulKey);
        who.hush = 0;
        if (n === 0) say(world, who.id, text, 'talk');
      });
    }
    ignore(world, h);
  }
  t.gates.open = approach(t.gates.open, 1, dt / 0.9);
  stragglers(world);
  manners(world, dt);
  world.heroes.forEach((q, n) => {
    if (q.said.length > 0) mischief(world, q, n === 0 ? dt : 0);
  });
  port(world, dt);
  doorway(world, intents, dt);
  porridge(world, dt);
  if (stepVisit(world, intents, dt)) finish(world);
  singing(world, dt);
  lastIn(world);
  caught(world, world.heroes[0] as Hero);
}

/** Whether there is a river there. Other towns are the same shape and haven't got one. */
export const inRiver = (world: World, x: number, z: number): boolean => world.upland === null && world.first === null && wet(x, z);

/** How she is getting on with being in the river. Nobody can swim in this valley; the boatmen are proud of it. */
export function wetFeet(world: World, h: Hero, dry: { x: number; y: number; z: number } | null): void {
  if (!world.country?.open || !h.grounded || has(h, 'river') || h.state === 'climb') return;
  if (!inRiver(world, h.pos.x, h.pos.z) || !dry) return;
  spill(world, h, 'splash', h.pos);
  h.climb = { from: copy(h.pos), to: copy(dry) };
  h.state = 'climb';
  h.st = 0;
  h.damp = has(h, 'fire') ? 6 : h.damp;
}

/** Everything in the town that moves and gets in the way. */
export function moveSolids(world: World): void {
  const c = world.country;
  if (!c) return;
  const boat = world.solids.find((s) => s.id === 'breadboat') as Solid | undefined;
  if (boat) Object.assign(boat, inTown(c.town.boat.u, c.town.boat.v));
  const port = world.solids.find((s) => s.id === 'port') as Solid | undefined;
  // Whoever is holding it up can't also be in the way of it.
  if (port) port.y0 = WATER + PORT.stuck + c.town.port.up * PORT.rise + (c.town.port.lift ? 9 : 0);
  const shut = world.solids.find((s) => s.id === 'cotdoor') as Solid | undefined;
  if (shut) shut.y1 = c.town.door.at === 'shut' || c.town.door.at === 'stuck' ? SQUARE + 2.2 : -90;
  const gates = world.solids.find((s) => s.id === 'gates') as Solid | undefined;
  if (gates) {
    gates.y1 = c.town.gates.open > 0.55 ? -90 : SQUARE + 3;
    gates.blocks = c.town.gates.open < 0.3;
  }
}
export { getsThere, much };
