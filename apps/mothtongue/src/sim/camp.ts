// A night with company. She has sat down by a fire that somebody else has gone home from. Somebody comes over the
// wall. Then there are some men; and then a walk in the dark; and then there is another fire, with people at it.
//
// This is only who is where, and when. What Pell can see is in `pell.ts`, and what is said is in `fire.ts`.

import { AWAY, START } from './bonfire.ts';
import { evening, put, send, soul, stepSoul, type Country } from './country.ts';
import { fireStop, gatherRound, hearth, leanOn, sitDown, sitHer, sitHim, stepFire, turnOf, upright, LEANS, PUSHES, RACK, RING, SHOVED, type Choice, type Company, type Fireside, type Leaning, type Sitter, ROTA } from './fire.ts';
import { emit, say } from './harm.ts';
import { taleOfTheField } from './legend.ts';
import { PLACE } from './place.ts';
import { PELL, climbUp, makePell, onWall, stepPell } from './pell.ts';
import { SLEEPS, getsThere } from './road.ts';
import { faceFrom, makeSoul, milesOf, HOME, type Soul, type Stop } from './souls.ts';
import type { Tale, ThingId } from './tale.ts';
import type { Hero, Intent, Person, World } from './types.ts';
import { LIGHTS_UP, upAt } from './upland.ts';
import { beside, treadY } from './valley.ts';
import { clamp, flat, forward, rightOf, yawTo, type Vec3 } from './vec.ts';
import { AGAIN, ARE_YOU_DEAD, CAN_I, COAT, GET_UP, GONE_NOW, HAVING_A_SLEEP, HOSTS, IS_IT_YOU, LET_ME, SOME_MEN, STOPS_HERE, THATS_HER, THIS_MORNING, TWO_OF_YOU, WALKING, WHO_I_AM } from './words/camp.ts';

/** Everything about her life so far that a night like this wants to know. */
export interface Before {
  /** How many nights like it there have been. */
  night: number;
  /** How often Pell has shouted, and how many fires they have both sat at. */
  practice: number;
  knows: number;
  /** What she mostly was, this morning. */
  was: ThingId | null;
  /** There were two of them, last time. */
  two: boolean;
}
export const FIRST_NIGHT: Before = { night: 0, practice: 0, knows: 0, was: null, two: false };

/** One thing that is said, or done, and when. */
interface Beat {
  at: number;
  text?: string;
  how?: 'shout' | 'talk' | 'mutter';
  act?: 'over' | 'near' | 'sit' | 'ask' | 'wall' | 'men';
}

export interface Camp extends Leaning, Before {
  part: 'field' | 'fight' | 'walk' | 'fire' | 'sleep' | 'up';
  t: number;
  beats: readonly Beat[];
  n: number;
  /** She has told a small one, and is looking to see how it went down. */
  asking: boolean;
  /** What became of the coat in it, whose coat that is, and how long ago she started saying so. */
  coat: { who: number; how: keyof typeof COAT; t: number } | null;
  /** Where the fire is, down the road, and where the last man is going to sit when he gets there. */
  miles: number;
  seat: { x: number; z: number };
  /** Everybody who isn't here yet. */
  men: Person[];
  /** Whose fire it is, who is telling it tonight, and everybody who is sitting there. */
  host: Sitter;
  tellers: readonly Sitter[];
  round: Sitter[];
  /** There are some lit windows up behind them, and not many. */
  hill: boolean;
  /** Whoever saw it, and has got there. */
  saw: number | null;
  tales: Tale[];
  fire: Fireside | null;
  slept: boolean;
  /** How many of the things she was going to say on the way she has said. */
  said: number;
  /** Which of the things that are only said once have been. */
  once: string[];
}

/** She sits at the end of a log, with the fire in front of her. Somebody could sit on the other end of it. */
export const LOGS = ((): { hers: { x: number; z: number }; friend: { x: number; z: number }; pell: { x: number; z: number }; yaw: number } => {
  const side = rightOf(AWAY);
  const seat = (along: number, out = 0): { x: number; z: number } => ({ x: START.x + side.x * along + Math.sin(AWAY) * out, z: START.z + side.z * along + Math.cos(AWAY) * out });
  return { hers: seat(0), friend: seat(-2.3, 0.1), pell: seat(1.02, 0.02), yaw: AWAY + Math.PI };
})();
/** Where on the wall she comes over it, in degrees. It is behind her. */
export const OVER = 33;

const nth = <T>(pool: readonly T[], n: number): T => pool[((n % pool.length) + pool.length) % pool.length] as T;

/** Everything she is going to say, and when; unless somebody pulls a face at her. */
export function beatsOf(b: Before, two: boolean): Beat[] {
  const out: Beat[] = [];
  let t = 0;
  const line = (text: string | undefined, long: number, how: Beat['how'] = 'talk'): void => {
    if (text) out.push({ at: t, text, how });
    t += text ? long : 0;
  };
  if (b.night === 0) {
    out.push({ at: 0.7, act: 'over' }, { at: 1.5, act: 'near' });
    t = 3.5;
    line(IS_IT_YOU[0], 1.9, 'shout');
    line(IS_IT_YOU[1], 2.8);
    if (two) for (const l of TWO_OF_YOU) line(l, 2.1);
    line(b.was ? THIS_MORNING[b.was] : undefined, 3.1);
    line(WHO_I_AM[0], 4.6);
    line(WHO_I_AM[1], 2.5);
    out.push({ at: t, act: 'sit' });
    t += 0.9;
    line(LET_ME[0], 3.3);
    line(LET_ME[1], 3.2);
    out.push({ at: t, act: 'ask' });
  } else {
    out.push({ at: 0, act: 'sit' });
    t = 1.3;
    if (b.two && !two) line(GONE_NOW, 3);
    if (two && !b.two) line(TWO_OF_YOU[0], 2.2);
    for (const l of nth(AGAIN, b.night - 1)) line(l, 3.9);
  }
  t += 0.6;
  line(SOME_MEN[0], 1.9, 'mutter');
  if (b.night === 0) line(SOME_MEN[1], 1.7);
  out.push({ at: t, act: 'wall' });
  line(b.night === 0 ? SOME_MEN[2] : undefined, 2.9);
  t += b.night === 0 ? 0 : 1.2;
  out.push({ at: t, act: 'men' });
  return out;
}

/** The night, from when she sits down. */
export function campNight(seed: number, before: Before = FIRST_NIGHT, heroes = 1): World {
  const world = evening(seed, heroes);
  const c = world.country as Country;
  const tellers = nth(ROTA, before.night);
  world.pell = makePell(before.practice, before.knows);
  const p = onWall(OVER);
  c.souls.push(makeSoul('pell', { x: p.x, z: p.z, yaw: 0, seat: 0 }, 'gone'));
  const fire = fireStop(world);
  const boat = world.solids.find((s) => s.id === 'upturned');
  if (boat) Object.assign(boat, hearth(world).at(SHOVED[0], SHOVED[1]), { yaw: hearth(world).yaw + SHOVED[2] });
  // There is one light on tonight. Everybody else has gone to sit by it.
  c.lamps.forEach((l) => (l.lit = l.stop === fire));
  c.told.push(fire);
  c.camp = {
    ...before,
    ...upright(),
    part: 'field',
    t: 0,
    beats: beatsOf(before, heroes > 1),
    n: 0,
    asking: false,
    coat: null,
    miles: milesOf(c.stops[fire] as Stop),
    seat: hearth(world).at(...RING.him),
    men: world.people,
    host: 'marrow',
    hill: false,
    tellers,
    round: gatherRound(world, tellers),
    saw: null,
    tales: [],
    fire: null,
    slept: false,
    said: 0,
    once: [],
  };
  world.people = [];
  world.phase = 'camp';
  world.phaseT = 0;
  world.heroes.forEach((h, n) => {
    const at = n === 0 ? LOGS.hers : LOGS.friend;
    h.pos = { x: at.x, y: world.ground(at.x, at.z), z: at.z };
    h.yaw = h.aim = LOGS.yaw;
    h.view = LOGS.yaw;
    h.state = 'sit';
    h.st = 9;
  });
  return world;
}

const campOf = (world: World): Camp => world.country?.camp as Camp;
const once = (c: Camp, what: string): boolean => !c.once.includes(what) && c.once.push(what) > 0;

/** Here they are. They have been standing just outside the light for some time. */
function menCome(world: World): void {
  const c = campOf(world);
  world.people = c.men;
  c.men = [];
  c.part = 'fight';
  c.t = 0;
  world.phase = 'cornered';
  world.phaseT = 0;
  world.t = 0;
  world.heroes.forEach((h, n) => {
    h.pos = { x: START.x, y: world.ground(START.x, START.z + n * 1.6), z: START.z + n * 1.6 };
    h.vel = { x: 0, y: 0, z: 0 };
    h.yaw = h.aim = h.view = AWAY;
    h.state = 'move';
    h.st = 0;
    h.mien = null;
  });
  climbUp(world, START);
  emit(world, { type: 'men' });
}

/** What there is of it before anybody wants to hit her. */
export function stepField(world: World, intents: readonly Intent[], dt: number): void {
  const c = campOf(world);
  const p = soul(world, 'pell');
  const h = world.heroes[0] as Hero;
  const pressed = (n: number): boolean => (['strike', 'jump', 'ring', 'dodge'] as const).some((k) => intents[n]?.[k] && !world.heroes[n]?.held[k]);
  p.eyes = h.pos;
  stepSoul(world, p, dt);
  if (c.asking) {
    let did: Choice | 'nothing' | null = null;
    // Whoever does it first. It is the same coat.
    const who = world.heroes.find((q) => q.mien) ?? world.heroes.find((_, n) => Math.hypot(intents[n]?.mx ?? 0, intents[n]?.my ?? 0) > 0.5) ?? h;
    did = leanOn(c, who, intents[who.id] as Intent, dt);
    if (did) emit(world, { type: 'mien', hero: who.id, how: did });
    else if (c.still > 6.5 || (c.free && !c.lean && c.still > 0.6 && pressed(0))) did = 'nothing';
    if (!did) return;
    c.asking = false;
    const how = did === 'nothing' ? 'nothing' : (PUSHES[did] as keyof typeof COAT);
    const text = COAT[how];
    // She has to see it before she can say anything about it.
    c.t = did === 'nothing' ? -0.2 : -LEANS * 1.2;
    c.coat = { who: who.id, how, t: c.t };
    c.beats = [{ at: 0, text, how: 'talk' }, ...c.beats.slice(c.n).map((b) => ({ ...b, at: b.at - (c.beats[c.n - 1] as Beat).at + 3.6 }))];
    c.n = 0;
    return;
  }
  if (c.coat) c.coat.t += dt;
  // Whoever has heard it before can get on with it.
  const next = c.beats[c.n];
  if (pressed(0) && c.t > 0.5 && next && next.at > c.t + 0.3 && !c.beats.slice(0, c.n).some((b) => c.t - b.at < 0.35)) c.t = next.at - 0.01;
  c.t += dt;
  if (c.t > 0.9) for (const q of world.heroes) q.mien = null;
  while (c.n < c.beats.length && (c.beats[c.n] as Beat).at <= c.t) {
    const b = c.beats[c.n++] as Beat;
    if (b.text) say(world, PELL, b.text, b.how ?? 'talk');
    if (b.act === 'over') {
      const w = onWall(OVER);
      p.pos = { ...w };
      p.act = 'stand';
      p.st = 0;
      p.yaw = yawTo(w, h.pos);
      emit(world, { type: 'pell', act: 'over' });
    } else if (b.act === 'near') {
      const w = onWall(OVER);
      const f = forward(yawTo(w, h.pos));
      p.pos = { x: w.x + f.x * 0.9, y: 0, z: w.z + f.z * 0.9 };
      const [side, on] = [rightOf(AWAY), forward(AWAY)];
      send(p, h.pos.x + side.x * 1.15 - on.x * 0.75, h.pos.z + side.z * 1.15 - on.z * 0.75, 'peer', null, 4.4);
    } else if (b.act === 'sit') {
      put(p, { ...LOGS.pell, yaw: LOGS.yaw + 0.35, seat: 0.4 });
      emit(world, { type: 'pell', act: 'sit' });
    } else if (b.act === 'ask') {
      c.asking = true;
      Object.assign(c, upright());
      return;
    } else if (b.act === 'wall') {
      const w = onWall(OVER);
      send(p, w.x, w.z, 'stand', null, 5);
    } else if (b.act === 'men') {
      menCome(world);
      return;
    }
  }
}

// ---------------------------------------------------------------- down the road, and round the fire

/** A step behind her, and to the left, talking. */
export function tagAlong(p: Soul, h: Hero): void {
  const d = flat(p.pos, h.pos);
  const [b, side] = [forward(h.yaw), rightOf(h.yaw)];
  const to = { x: h.pos.x - b.x * 0.5 - side.x * 1.25, z: h.pos.z - b.z * 0.5 - side.z * 1.25 };
  const off = flat(p.pos, to);
  const v = Math.hypot(h.vel.x, h.vel.z);
  p.eyes = { x: h.pos.x, y: h.pos.y + 1.5, z: h.pos.z };
  if (off < 0.5 && v < 0.6) {
    if (p.to) {
      p.to = null;
      p.act = 'stand';
      p.st = 0;
    }
    return;
  }
  // She has very short legs, and she isn't going to be left behind.
  const pace = clamp(v * 0.95 + (off - 0.6) * 2.2, 1.4, d > 12 ? 11 : 7.4);
  if (!p.to || flat(p.to, to) > 0.4) {
    const stride = p.act === 'walk' ? p.st : 0;
    send(p, to.x, to.z, 'stand', null, pace);
    p.st = stride;
  } else p.to.pace = pace;
}

/** Who was there, and who has got a story out of it. */
export function talesOfTonight(world: World, last: Person): Tale[] {
  return world.heroes.map((h) => taleOfTheField(world, h.id, last));
}

const company = (world: World): Company => {
  const c = campOf(world);
  const knows = world.pell?.knows ?? 0;
  return { night: c.night, host: c.host, hill: c.hill, tellers: c.tellers, pell: { id: 'pell', habit: knows >= KNOWS_HER ? 'true' : 'swap', fire: true }, saw: c.saw ?? PELL, past: world.past };
};
/** After so many fires, she would sooner tell it right. */
export const KNOWS_HER = 3;

/** They have made room. */
export function takeSeats(world: World): void {
  const c = campOf(world);
  c.part = 'fire';
  c.t = 0;
  world.phase = 'fire';
  world.phaseT = 0;
  for (const h of world.heroes) sitHer(world, h);
  if (c.saw !== null) sitHim(world, c.saw);
  const f = hearth(world);
  const [a, r] = world.heroes.length > 1 ? RING.pellWithTwo : RING.pell;
  const at = f.at(a as number, r as number);
  put(soul(world, 'pell'), { ...at, yaw: yawTo(at, f), seat: 0.4 });
  c.fire = sitDown(world, c.tales, company(world));
}

/** Where Pell stops. */
const STOPS = 9;

export function stepCamp(world: World, intents: readonly Intent[], dt: number): void {
  const country = world.country as Country;
  const c = country.camp;
  if (!c) return;
  const p = soul(world, 'pell');
  const h = world.heroes[0] as Hero;
  const nearest = world.heroes.reduce((a, b) => (flat(b.pos, p.pos) < flat(a.pos, p.pos) ? b : a), h);
  if (c.part === 'fight') {
    if (world.phase === 'word' || world.phase === 'after') {
      down(world, c, p);
      // Everybody else is out on the road, and there is nobody else to see to her until there is one.
      if (world.phase === 'word') stepSoul(world, p, dt);
    } else stepPell(world, dt);
    if (world.phase !== 'road') return;
    c.part = 'walk';
    c.t = 0;
  }
  c.t += dt;
  if (c.part === 'walk') {
    const fire = hearth(world);
    for (const k of c.round) soul(world, k).eyes = flat(nearest.pos, fire) < 9 ? nearest.pos : null;
    tagAlong(p, nearest);
    const pool = nth(WALKING, c.night);
    const host = soul(world, c.host);
    const d = Math.min(...world.heroes.map((q) => flat(q.pos, fire)));
    if (c.said < pool.length && c.t > 2.2 + c.said * 2.7 && p.hush <= 0.7 && flat(p.pos, nearest.pos) < 7 && d > 11) say(world, PELL, pool[c.said++] as string, 'talk');
    if (d < 11 && once(c, 'sit')) {
      p.hush = 0;
      say(world, host.id, HOSTS[c.host]?.sit as string, 'shout');
    }
    if (d < 6.5 && c.saw !== null && once(c, 'her')) say(world, c.saw, THATS_HER, 'mutter');
    if (d < 3.3 || country.far > c.miles - 0.6) takeSeats(world);
    return;
  }
  if (c.part === 'fire' && c.fire) {
    const who = company(world);
    const f = c.fire;
    const all = stepFire(world, f, intents, c.tales, who, dt);
    listen(world, c, f);
    if (!all) return;
    c.part = 'sleep';
    c.t = 0;
    c.slept = true;
    for (const q of world.heroes) q.mien = { how: 'sleep', t: 0, k: 1 };
    for (const k of [...c.round, 'pell' as const]) Object.assign(soul(world, k), { act: 'sleep', st: 0, eyes: null });
    emit(world, { type: 'fire', act: 'sleep', who: PELL });
    return;
  }
  if (c.part === 'sleep') {
    for (const q of world.heroes) if (q.mien) q.mien.t += dt;
    if (c.t < SLEEPS) return;
    // It got there hours ago.
    getsThere(world);
    const l = country.lamps[fireStop(world)] as Country['lamps'][number];
    Object.assign(l, { lit: false, t: 0 });
    c.part = 'up';
    c.t = 0;
    if (world.pell) world.pell.knows++;
    world.phase = 'road';
    world.phaseT = 0;
    // From wherever the night before began: it is one road from here.
    country.open = true;
    const s = country.stops[fireStop(world)] as Stop;
    for (const q of world.heroes) {
      q.mien = { how: 'wake', t: 0, k: 1 };
      q.view = beside(s.at, s.off).yaw;
    }
    p.act = 'stand';
    p.st = 0;
    p.eyes = h.pos;
    emit(world, { type: 'fire', act: 'morning', who: PELL });
    return;
  }
  if (c.part === 'up') {
    for (const q of world.heroes)
      if (q.mien?.how === 'wake') {
        q.mien.t += dt;
        if (q.mien.t > 1.2) q.mien = null;
      }
    if (c.t > 0.5 && once(c, 'up')) say(world, PELL, nth(GET_UP, c.night), 'shout');
    if (c.once.includes('stops')) return;
    if (c.t > 1.2) tagAlong(p, nearest);
    if (country.far > HOME - STOPS && once(c, 'stops')) {
      p.to = null;
      p.act = 'wave';
      p.st = 0;
      p.hush = 0;
      p.post = { x: p.pos.x, z: p.pos.z, yaw: p.yaw, seat: 0 };
      p.eyes = nearest.pos;
      say(world, PELL, nth(STOPS_HERE, c.night), 'talk');
    }
  }
}

/** They all look at whoever has it, and whoever has it looks at her. */
function listen(world: World, c: Camp, f: Fireside): void {
  // Somebody has looked up.
  if (f.stage === 'rest' && f.linger > 0) {
    for (const k of [...c.round, 'pell' as const]) soul(world, k).eyes = upThere();
    return;
  }
  const her = world.heroes[f.about] as Hero;
  const teller = f.stage === 'open' || f.stage === 'wait' || f.stage === 'change' ? (f.turns[Math.min(f.round, f.turns.length - 1)]?.who ?? null) : f.stage === 'saw' ? f.saw : null;
  const has = teller === null ? null : teller < 0 ? world.heroes[-1 - teller]?.pos : (country(world).souls.find((s) => s.id === teller) ?? world.people.find((q) => q.id === teller))?.pos;
  for (const k of [...c.round, 'pell' as const]) {
    const s = soul(world, k);
    const act = s.id === teller ? 'tell' : 'listen';
    if (s.act !== act) {
      s.act = act;
      s.st = 0;
    }
    // Nobody can take their eyes off her for long. She is what it is about.
    s.eyes = s.id === teller || !has || (f.stage === 'wait' && f.still > 1.6) || f.stage === 'answer' || f.stage === 'swear' || f.stage === 'settle' ? { x: her.pos.x, y: her.pos.y + 1.2, z: her.pos.z } : { x: has.x, y: has.y + 1.1, z: has.z };
  }
}
const country = (world: World): Country => world.country as Country;

/** Three houses, a long way up. */
const upThere = (): Vec3 => {
  const p = upAt(LIGHTS_UP.s, LIGHTS_UP.q);
  return { x: p.x, y: p.y + LIGHTS_UP.up, z: p.z };
};
/** What somebody on the end of a log would be looking at: as high up as their eyes are, or as high up as the picture is. */
export function attention(world: World, h: Hero): Vec3 | null {
  const c = world.country?.camp;
  if (!c || h.state !== 'sit') return null;
  if (c.part === 'field') {
    const p = soul(world, 'pell');
    return p.act === 'gone' || p.act === 'walk' || c.t < 3.3 ? null : { x: p.pos.x, y: p.pos.y + (p.act === 'sit' ? 0.86 : 1.02), z: p.pos.z };
  }
  const f = c.fire;
  if (!f || c.part !== 'fire') return null;
  const face = (who: number): Vec3 | null => {
    const q = who < 0 ? world.heroes[-1 - who] : (country(world).souls.find((s) => s.id === who) ?? world.people.find((s) => s.id === who));
    return q ? { x: q.pos.x, y: q.pos.y + (who === PELL ? 0.86 : 1.12), z: q.pos.z } : null;
  };
  if (f.stage === 'rest' && f.linger > 0) return upThere();
  if (f.stage === 'rest' || f.stage === 'settle' || (f.stage === 'change' && f.spun) || (f.stage === 'swear' && f.t > 5.2)) {
    const p = hearth(world);
    const q = p.at(...RACK);
    return { x: q.x, y: p.y + 2.3, z: q.z };
  }
  return f.stage === 'off' ? null : f.stage === 'saw' ? face(f.saw) : f.stage === 'sit' ? face(soul(world, c.host).id) : face(turnOf(f).who);
}

/** Off the wall, and over the stubble, to have a look at him. */
function down(world: World, c: Camp, p: Soul): void {
  const pell = world.pell;
  const h = world.heroes[0] as Hero;
  if (pell?.up) {
    pell.up = false;
    const w = { ...p.pos };
    const f = forward(yawTo(w, h.pos));
    p.pos = { x: w.x + f.x * 0.9, y: 0, z: w.z + f.z * 0.9 };
    p.pos.y = world.ground(p.pos.x, p.pos.z);
    emit(world, { type: 'pell', act: 'down' });
  }
  if (world.ending === 'dead' && world.phaseT < 9) {
    // Somebody has to stay out of sight until they have gone.
    if (once(c, 'hides')) {
      p.to = null;
      p.act = 'shy';
      p.st = 0;
    }
    return;
  }
  const last = world.people.find((q) => q.state === 'beaten' || q.state === 'cold' || q.state === 'released');
  const him = world.phase === 'word' && last ? last.pos : h.pos;
  p.eyes = him;
  if (!p.to && flat(p.pos, h.pos) > 2.6) {
    const a = faceFrom(p, h.pos) + Math.PI;
    send(p, h.pos.x + Math.sin(a) * 1.7, h.pos.z + Math.cos(a) * 1.7, 'peer', null, 5.6);
  }
  const t = world.phaseT;
  if (world.ending === 'dead') {
    if (t > 10.2 && once(c, 'dead')) say(world, PELL, nth(ARE_YOU_DEAD, c.night), 'talk');
  } else if (world.ending === 'silent') {
    if (t > 1.3 && once(c, 'cold')) say(world, PELL, HAVING_A_SLEEP, 'talk');
  } else if (world.phase === 'word') {
    if (t > 1.7 && flat(p.pos, h.pos) < 7 && once(c, 'can')) say(world, PELL, CAN_I[0] as string, 'talk');
  } else if (t > 2.3 && once(c, 'better')) say(world, PELL, CAN_I[1] as string, 'talk');
}

/** Who has got something to say about it, and where he will be when he says it. Called when the field is over. */
export function carryToFire(world: World, last: Person): void {
  const c = campOf(world);
  c.tales = talesOfTonight(world, last);
  country(world).tales = c.tales;
  country(world).tale = c.tales[0] as Tale;
  c.saw = world.ending === 'silent' ? null : last.id;
  if (c.saw !== null) country(world).runner = { who: last.id, mode: 'run', t: 0, miles: -flat(last.pos, PLACE.gate), stop: null, said: 0 };
}
/** She has walked in out of the dark, and there he is. For looking at, and for testing. */
export function arriveAtFire(world: World): World {
  const c = campOf(world);
  const cc = country(world);
  world.phase = 'road';
  world.phaseT = 9;
  cc.open = true;
  cc.far = c.miles - 6;
  c.part = 'walk';
  c.t = 9;
  c.said = 99;
  c.once.push('sit', 'her');
  if (world.pell) world.pell.up = false;
  const f = hearth(world);
  world.heroes.forEach((h, n) => {
    const at = f.at(-4 - n, 2.2);
    h.pos = { x: at.x, y: treadY(at.x, at.z), z: at.z };
    h.yaw = h.view = f.yaw;
    h.state = 'move';
    h.dry = { ...h.pos };
  });
  if (c.saw !== null) sitHim(world, c.saw);
  takeSeats(world);
  return world;
}
