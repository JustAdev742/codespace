// The night road. He runs until he meets a light with somebody under it, and tells them. After that it
// doesn't need him. It goes from mouth to mouth by itself, as a pale moth, always to the next lit lamp, and
// each of them changes one thing. She can get there first, or make them lose their place, or see to it that
// the right lamps are lit. What she can't do is say anything.

import { PLACE, ROAD } from './place.ts';
import { downRoad, jointAt, lampAt, soul, stepSoul, type Country, type Moth, type Speech } from './country.ts';
import { emit, say, setState } from './harm.ts';
import { MISTAKEN, taleOfTheField } from './legend.ts';
import { account, take } from './lines.ts';
import { HOME, milesOf, tellerBy, type SoulKey, type Stop } from './souls.ts';
import { fresh, tell, type Habit, type Tale } from './tale.ts';
import type { Hero, Person, World } from './types.ts';
import { milesAt, treadY } from './valley.ts';
import { approach, clamp, flat, lerp, offWay, smooth, turn, wrap, yawTo, type Vec3 } from './vec.ts';
import { DOUSED, GASP, HEARD, KNOCKED, LIT, OPENERS, PASSING, RUNG, SAID_IT, SWATTED, WARNED, WATER_PLEASE, changeLine } from './words/road.ts';

/** How fast he can go with that much to say, and how fast it goes without him. */
const RUNS = 5.1;
const FLIES = 8.6;
/** How long it takes him to get each bit of it out. */
const GASPS = 0.9;
/** When he has got his breath enough to start, and how long each of his lines takes. */
const TELLS = 1.9;
const LINE = 1.9;
/** One telling: what they begin with, what they were told, the word that changes it, and when it is out of their mouth. */
export const TELL = { open: 0.1, heard: 1.5, change: 3.1, lift: 4.6, end: 6.4 } as const;
/** How far off somebody has to be rung at to lose their place, and how long it takes them to find it again. */
const RINGS = 10;
const LOST = 1.5;
/** How far back a moth goes when it is hit with a piece of a bell, and how long before it knows where it is. */
const KNOCKED_BACK = 10;
const REELS = 1.5;
/** From here on it is getting light; and on an evening when it wasn't dark to begin with, by here it is. */
const DAWN = 34;
const DUSK = 30;

const country = (world: World): Country => world.country as Country;
const stopOf = (world: World, i: number): Stop => country(world).stops[i] as Stop;

/**
 * Who will hear it next, from so far down the road: the nearest lit lamp between there and the town with
 * somebody under it who hasn't had their turn. Nobody, once it has been told enough. The moth goes by this,
 * and so does the thread that shows where the moth will go.
 */
export function whoNext(world: World, miles: number): number | null {
  const c = country(world);
  if (!c.tale || !fresh(c.tale)) return null;
  for (let i = 0; i < c.stops.length; i++) if (milesOf(stopOf(world, i)) > miles - 0.8 && (c.lamps[i] as { lit: boolean }).lit && !c.told.includes(i)) return i;
  return null;
}
/** Where the story is now, along the road, whoever has it. */
export function whereabouts(world: World): number | null {
  const c = country(world);
  if (c.speech) return milesOf(stopOf(world, c.speech.stop));
  if (c.moth && c.moth.mode !== 'in') return c.moth.miles;
  if (c.runner && (c.runner.mode === 'run' || c.runner.mode === 'gasp')) return c.runner.miles;
  return null;
}
/** What it would be once this one had told it. The same answer they will give, because it is the same question. */
export const wouldBe = (world: World, stop: number): Tale | null => {
  const t = country(world).tale;
  return t && fresh(t) && !country(world).told.includes(stop) ? tell(t, tellerBy(stopOf(world, stop), world)) : null;
};

/** Just in front of their face. */
export function mouthOf(world: World, stop: number): Vec3 {
  const s = soul(world, stopOf(world, stop).key);
  return { x: s.pos.x + Math.sin(s.yaw) * 0.25, y: s.pos.y + (s.post.seat > 0 ? s.post.seat + 0.72 : stopOf(world, stop).habit === 'swap' ? 1.02 : 1.5), z: s.pos.z + Math.cos(s.yaw) * 0.25 };
}

// ---------------------------------------------------------------- setting off

/** Somebody has been let go, or has woken up, or is on the way home. */
export function carry(world: World, last: Person, hero: Hero): void {
  const c = country(world);
  c.tale = taleOfTheField(world, hero.id, last);
  if (world.ending === 'told') c.runner = { who: last.id, mode: 'run', t: 0, miles: -flat(last.pos, PLACE.gate), stop: null, said: 0 };
}
/** It comes out of a mouth, here, and goes to find the road. */
export function letFly(world: World, from: Vec3, stop: number | null = null): void {
  const c = country(world);
  if (!c.tale) return;
  const { d, i } = offWay(ROAD, from.x, from.z);
  const miles = i < 0.02 ? -flat(from, PLACE.gate) : milesAt(i) - (i > 0 ? 0 : d);
  c.moth = { pos: { ...from }, mode: 'lift', t: 0, miles, speed: 0.6, from: { ...from } };
  emit(world, { type: 'lift', stop });
}

/** It happened to them as well, or they were in the water at the time. They tell it to each other as soon as there is anybody to hear. */
function theyWereThere(world: World): void {
  const c = country(world);
  const near = Math.min(...world.heroes.map((h) => flat(h.pos, mouthOf(world, 0))));
  if (near > HEARS - 0.6 && c.far < milesOf(stopOf(world, 0)) + 2) return;
  if ((c.lamps[0] as { lit: boolean }).lit) startTelling(world, 0);
  else {
    // Or in the dark, which doesn't stop anybody, but nobody can make anything more of it than it was.
    c.told.push(0);
    letFly(world, mouthOf(world, 0));
  }
}

/** Where the one who has it should go next, and how fast. Null, and he is staying where he is. */
export function wayOf(world: World, p: Person): { x: number; z: number; pace: number } | null {
  const c = country(world);
  const r = c.runner;
  if (!r || r.who !== p.id) return null;
  if (r.mode === 'trudge') {
    const to = downRoad(Math.min(HOME + 4, r.miles + 2.5));
    return { x: to.x, z: to.z, pace: 1.7 };
  }
  if (r.mode !== 'run') return null;
  if (r.miles < 1) return { ...PLACE.gate, ...(flat(p.pos, PLACE.gate) < 1.4 ? downRoad(3) : {}), pace: 6.4 };
  // There is only one fire, and somebody has kept him a place.
  if (c.camp && r.miles > c.camp.miles - 5) return { ...c.camp.seat, pace: flat(p.pos, c.camp.seat) < 2.5 ? 2 : RUNS };
  const i = whoNext(world, r.miles);
  if (i !== null && milesOf(stopOf(world, i)) - r.miles < 4) return { ...spotAt(world, i), pace: RUNS };
  // It is shut at this time of night. He'll do it through the planks.
  const to = r.miles > HOME - 5 ? KNOCKS_AT : downRoad(r.miles + 3);
  return { x: to.x, z: to.z, pace: RUNS };
}
/** Beside the town gate, on the outside of it. */
const KNOCKS_AT = downRoad(HOME - 1.2, 0.95);
/** Where anybody stands to be listened to. */
export const spotAt = (world: World, i: number): { x: number; z: number } => {
  const s = stopOf(world, i);
  return downRoad(milesOf(s) + 0.5, s.off * 0.42);
};

function stepRunner(world: World, dt: number): void {
  const c = country(world);
  const r = c.runner;
  if (!r) return;
  const p = world.people.find((q) => q.id === r.who) as Person;
  r.t += dt;
  const w = offWay(ROAD, p.pos.x, p.pos.z);
  r.miles = w.i < 0.05 && Math.hypot(p.pos.x, p.pos.z) < world.radius ? -flat(p.pos, PLACE.gate) : milesAt(w.i);
  if (r.mode === 'run') {
    if (p.state !== 'released') return;
    // Telling it to the hedges, one thing at a time, for as long as he has the breath.
    const saw = (c.tale as Tale).first.map((d) => d.thing);
    const lines = account(world, world.record.map((d) => d.cry).filter((k) => p.spent.includes(k) && saw.includes(MISTAKEN[k])));
    if (r.said < lines.length && r.t > TELLS + r.said * LINE) {
      say(world, p.id, lines[r.said] as string, 'shout');
      emit(world, { type: 'moth', who: p.id });
      r.said++;
    }
    if (c.camp) {
      if (flat(p.pos, c.camp.seat) > 0.7) return;
      Object.assign(r, { mode: 'spent', t: 0, said: 99 });
      setState(p, 'sat', Infinity);
      p.hush = 0;
      return;
    }
    const i = whoNext(world, r.miles);
    if (i !== null && flat(p.pos, spotAt(world, i)) < 0.7) {
      Object.assign(r, { mode: 'gasp', t: 0, stop: i, said: 0 });
      setState(p, 'puffed', Infinity);
      p.hush = 0;
    } else if (flat(p.pos, KNOCKS_AT) < 0.7) {
      // Nobody was up. He has brought it the whole way himself, and it is just as he saw it.
      r.mode = 'in';
      setState(p, 'puffed', Infinity);
      getsThere(world);
    }
    return;
  }
  const near = Math.min(...world.heroes.map((h) => flat(h.pos, p.pos)));
  if (r.mode === 'gasp') {
    const i = r.stop as number;
    p.yaw = yawTo(p.pos, soul(world, stopOf(world, i).key).pos);
    if (!(c.lamps[i] as { lit: boolean }).lit) {
      // Out it goes, and so does he. He has only got so many of these in him.
      r.mode = 'run';
      setState(p, 'released');
      p.st = 2;
      return;
    }
    const ds = (c.tale as Tale).details;
    if (r.said < ds.length && r.t > 0.35 + r.said * GASPS) {
      say(world, p.id, GASP[(ds[r.said] as (typeof ds)[number]).thing], 'shout');
      emit(world, { type: 'gasp', who: p.id });
      r.said++;
    } else if (r.said >= ds.length && r.t > 0.5 + ds.length * GASPS) {
      r.mode = 'spent';
      r.t = 0;
      setState(p, 'sat', Infinity);
      startTelling(world, i);
    }
  } else if (r.mode === 'spent') {
    if (r.said < 90 && r.t > 6.2) {
      r.said = 90;
      if (near < 12) say(world, p.id, WATER_PLEASE, 'mutter');
    } else if (r.said < 99 && r.t > 9 && near < 3.4) {
      r.said = 99;
      say(world, p.id, take(world, SAID_IT, p.id), 'talk');
    }
  }
}

// ---------------------------------------------------------------- telling it

/** Whichever of the two of them says this one: the other, if there is another, asks for it. */
const voice = (world: World, s: Stop, other: boolean): number => soul(world, other && s.to ? s.to : s.key).id;

export function startTelling(world: World, i: number): void {
  const c = country(world);
  const s = stopOf(world, i);
  const after = tell(c.tale as Tale, tellerBy(s, world));
  const t = after.tellings.at(-1) as (typeof after.tellings)[number];
  // Somebody says what they were told, and it is always the bit that isn't going to last.
  const about = t.before[t.was >= 0 ? t.was : 0] as Tale['details'][number];
  const line = (at: number, other: boolean, text: string | null, change = false): Speech['lines'] => (text ? [{ at, who: voice(world, s, other), text, change }] : []);
  c.moth = null;
  c.speech = {
    stop: i,
    t: 0,
    said: 0,
    long: TELL.end,
    after,
    changed: false,
    lines: [...line(TELL.open, false, take(world, OPENERS[s.habit], i)), ...line(TELL.heard, true, take(world, HEARD[about.thing], i) ?? HEARD[about.thing][0] ?? null), ...line(TELL.change, false, changeLine(t), true)],
  };
  emit(world, { type: 'telling', stop: i });
}

/** How near anybody has to be to look round at whoever is talking. */
const HEARS = 9;

function stepSpeech(world: World, dt: number): void {
  const c = country(world);
  const s = c.speech;
  if (!s) return;
  const at = mouthOf(world, s.stop);
  for (const h of world.heroes) if (h.state === 'move' && Math.hypot(h.vel.x, h.vel.z) < 0.2 && flat(h.pos, at) < HEARS) h.yaw = turn(h.yaw, yawTo(h.pos, at), 3.2 * dt);
  const before = s.t;
  s.t += dt;
  const lamp = c.lamps[s.stop] as Country['lamps'][number];
  if (!lamp.lit && !s.changed) {
    // It is too dark to tell anybody anything. It goes on to the next light just as it was.
    c.speech = null;
    c.told.push(s.stop);
    say(world, voice(world, stopOf(world, s.stop), false), DOUSED[stopOf(world, s.stop).habit], 'shout');
    letFly(world, mouthOf(world, s.stop));
    return;
  }
  for (const l of s.lines) {
    if (!(before < l.at && s.t >= l.at)) continue;
    say(world, l.who, l.text, l.change ? 'shout' : 'talk');
    if (!l.change) continue;
    s.changed = true;
    c.tale = s.after;
    const t = s.after.tellings.at(-1) as (typeof s.after.tellings)[number];
    c.told.push(s.stop);
    emit(world, { type: 'retold', stop: s.stop, habit: t.habit as Habit, did: t.did as Habit });
  }
  if (before < TELL.lift && s.t >= TELL.lift) letFly(world, mouthOf(world, s.stop), s.stop);
  if (s.t >= s.long) c.speech = null;
}

/** How far along the night is, when it is one she has slept through. */
function skyOf(world: World): number {
  const { camp, far, day } = country(world);
  if (!camp?.slept) return 0;
  if (camp.part === 'sleep') return FIRST_LIGHT * smooth((camp.t - 0.8) / (SLEEPS - 1.2));
  return Math.max(day, lerp(FIRST_LIGHT, 1, clamp((far - camp.miles - 1) / (HOME - camp.miles - 3), 0, 1)));
}
/** How light it is when she wakes up, and how long the night takes to go by when nobody is looking at it. */
const FIRST_LIGHT = 0.42;
export const SLEEPS = 5.4;

/** It has got to the town. Whoever comes in at the gate after this is whoever it says. */
export function getsThere(world: World): void {
  const c = country(world);
  if (c.town.heard !== null || !c.tale) return;
  c.town.heard = world.t;
  for (const t of c.tales.length > 0 ? c.tales : [c.tale]) c.life.find((l) => l.hero === t.who)?.tales.push(t);
  emit(world, { type: 'heard' });
}

const mix = (a: Vec3, b: Vec3, k: number): Vec3 => ({ x: lerp(a.x, b.x, k), y: lerp(a.y, b.y, k), z: lerp(a.z, b.z, k) });
/** The way it goes, when there is nobody to go to: over the middle of the road, about as high as a hat. */
function overRoad(miles: number): Vec3 {
  const p = downRoad(Math.max(0, miles), 0.7 * Math.sin(miles * 0.31));
  // Out of the field by the gate.
  return { x: p.x, y: treadY(p.x, p.z) + 1.95 + 0.4 * Math.sin(miles * 0.53) + 1.9 * smooth((miles - HOME + 9) / 7), z: p.z };
}

function stepMoth(world: World, dt: number): void {
  const c = country(world);
  const m = c.moth;
  if (!m) return;
  m.t += dt;
  const go = (goal: Vec3, grip: number): void => {
    m.pos = mix(m.pos, goal, Math.min(1, grip * dt));
  };
  if (m.mode === 'lift') {
    go({ x: m.from.x, y: m.from.y + 1.1, z: m.from.z }, 3);
    if (m.t > 0.65) Object.assign(m, { mode: 'fly', t: 0 });
    return;
  }
  if (m.mode === 'reel') {
    m.miles = Math.max(0, m.miles - (KNOCKED_BACK / 0.7) * Math.max(0, 1 - m.t / 0.7) * 2 * dt);
    const r = overRoad(m.miles);
    go({ x: r.x + Math.sin(m.t * 17) * 0.5, y: r.y + 0.3 + Math.cos(m.t * 13) * 0.4, z: r.z + Math.cos(m.t * 15) * 0.5 }, 9);
    if (m.t > REELS) Object.assign(m, { mode: 'fly', t: 0, speed: 1 });
    return;
  }
  if (m.mode === 'fly') {
    const i = whoNext(world, m.miles);
    const left = i === null ? Infinity : milesOf(stopOf(world, i)) - m.miles;
    m.speed = approach(m.speed, left < 3 ? 4 : FLIES, 11 * dt);
    m.miles += m.speed * dt;
    const near = i === null ? 0 : smooth(1 - (left - 0.4) / 3.4);
    go(near > 0 ? mix(overRoad(m.miles), near < 0.75 ? { ...lampAt(i as number, c.stops), y: lampAt(i as number, c.stops).y + 0.4 } : mouthOf(world, i as number), near) : overRoad(m.miles), 10);
    if (i !== null && left < 0.1) startTelling(world, i);
    else if (m.miles > HOME + 1.5) {
      getsThere(world);
      Object.assign(m, { mode: world.phase === 'town' ? 'seek' : 'in', t: 0 });
    }
    return;
  }
  if (m.mode === 'in') {
    const p = downRoad(HOME + 7);
    go({ x: p.x, y: treadY(p.x, p.z) + 1.7, z: p.z }, 2.2);
    if (m.t > 1.6) c.moth = null;
    return;
  }
  // Somebody has got here before it. It goes and finds her.
  const h = world.heroes[(c.tale as Tale).who] ?? (world.heroes[0] as Hero);
  const d = flat(m.pos, h.pos);
  const head: Vec3 = { x: h.pos.x, y: h.pos.y + 1.75, z: h.pos.z };
  const k = Math.min(1, (6.5 * dt) / Math.max(0.05, d));
  m.pos = { x: lerp(m.pos.x, head.x, k), y: lerp(m.pos.y, head.y + Math.min(1.6, d * 0.4), Math.min(1, 3 * dt)), z: lerp(m.pos.z, head.z, k) };
}

// ---------------------------------------------------------------- what she can do about it

function light(world: World, i: number, lit: boolean, hers: boolean): void {
  const l = country(world).lamps[i] as Country['lamps'][number];
  if (l.lit === lit) return;
  l.lit = lit;
  l.t = 0;
  emit(world, { type: 'lamp', stop: i, lit, hers });
  const s = soul(world, stopOf(world, i).key);
  s.hush = 0;
  if (lit) say(world, s.id, LIT[stopOf(world, i).habit], 'talk');
  else if (country(world).speech?.stop !== i) say(world, s.id, DOUSED[stopOf(world, i).habit], 'talk');
}

/** Whatever is in the way of the iron, out here. Returns whether anything was. */
export function struckOnRoad(world: World, h: Hero, reach: number, arc: number, hit: string[]): boolean {
  const c = world.country;
  if (!c) return false;
  const facing = (p: { x: number; z: number }, more = 0): boolean => flat(p, h.pos) < 0.7 || (flat(p, h.pos) < reach + more && Math.abs(wrap(yawTo(h.pos, p) - h.aim)) < arc);
  let any = false;
  const once = (id: string, act: () => void): void => {
    if (hit.includes(id)) return;
    hit.push(id);
    any = true;
    act();
  };
  const m = c.moth;
  if (m && (m.mode === 'fly' || m.mode === 'lift') && facing(m.pos, 0.35) && m.pos.y - h.pos.y < 3.4)
    once('moth', () => {
      Object.assign(m, { mode: 'reel', t: 0 } satisfies Partial<Moth>);
      emit(world, { type: 'swat' });
      // The only person who minds is about four feet high.
      if (flat(soul(world, 'tib').pos, h.pos) < 14) say(world, soul(world, 'tib').id, take(world, [SWATTED.swap as string], 0), 'shout');
    });
  // Nobody is going to be thanked for putting out the only one there is.
  if (!c.camp) c.lamps.forEach((l, i) => {
    // She doesn't put a lamp out and light it again with the same swing.
    if (facing(l.pos, 0.15) && l.t > 0.3) once(`lamp${i}`, () => light(world, i, !l.lit, true));
  });
  const r = c.runner;
  const p = r && world.people.find((q) => q.id === r.who);
  if (r && p && r.mode === 'run' && p.state === 'released' && facing(p.pos))
    once('him', () => {
      // He isn't going to argue. He only has to get up first.
      setState(p, 'puffed', 2.1);
      p.vel.x = Math.sin(h.aim) * 4;
      p.vel.z = Math.cos(h.aim) * 4;
      emit(world, { type: 'hit', hero: h.id, who: p.id, heavy: false, x: p.pos.x, y: p.pos.y + 1, z: p.pos.z });
      p.hush = 0;
      say(world, p.id, take(world, KNOCKED, p.id), 'shout');
    });
  return any;
}

/** One good clank in the ear of somebody who was in the middle of something. */
export function rungOnRoad(world: World, h: Hero): void {
  const c = country(world);
  const s = c.speech;
  if (!s || s.changed || c.rung.includes(s.stop)) return;
  if (flat(soul(world, stopOf(world, s.stop).key).pos, h.pos) > RINGS) return;
  c.rung.push(s.stop);
  emit(world, { type: 'rung', stop: s.stop });
  say(world, voice(world, stopOf(world, s.stop), false), RUNG[stopOf(world, s.stop).habit], 'shout');
  // Back to the beginning, with whatever they were told first.
  s.t = -LOST;
  const again = s.lines.filter((l) => l.change || l.at !== TELL.open);
  s.lines = again;
}

/** They say something to anybody who goes by. They would to anybody. */
function goodEvening(world: World): void {
  const c = country(world);
  c.stops.forEach((s, i) => {
    const who = soul(world, s.key);
    const lamp = c.lamps[i] as Country['lamps'][number];
    if (!lamp.lit || c.speech?.stop === i || who.hush > 0 || lamp.t < 3) return;
    const h = world.heroes.find((q) => flat(q.pos, who.pos) < 4.2);
    if (!h) return;
    if (c.told.includes(i) && !c.warned.includes(i)) {
      // They have heard all about her. They'd just like her to be careful.
      c.warned.push(i);
      say(world, who.id, WARNED[s.habit], 'talk');
      who.hush = 5;
    } else if (!c.passed.includes(i) && !c.told.includes(i) && !(c.runner?.mode === 'gasp' && c.runner.stop === i)) {
      c.passed.push(i);
      say(world, who.id, take(world, PASSING[s.habit], i), 'talk');
      who.hush = 5;
    }
  });
}

/** Which way they look: at whoever is talking, or at whoever is coming, or at their own knees. */
function company(world: World, dt: number): void {
  const c = country(world);
  c.stops.forEach((s, i) => {
    const lamp = c.lamps[i] as Country['lamps'][number];
    const pair = [soul(world, s.key), ...(s.to ? [soul(world, s.to)] : [])];
    const talking = c.speech?.stop === i ? c.speech : null;
    const near = world.heroes.find((h) => flat(h.pos, (pair[0] as { pos: Vec3 }).pos) < 6.5);
    const man = c.runner?.mode === 'gasp' && c.runner.stop === i ? world.people.find((p) => p.id === c.runner?.who) : null;
    pair.forEach((who, k) => {
      if (who.to || c.town.here.includes(who.key) || c.camp?.round.includes(who.key as SoulKey)) return;
      const other = pair[1 - k];
      const said = talking?.lines.filter((l) => l.at <= talking.t).at(-1);
      const act = !lamp.lit ? 'sleep' : talking && talking.t > 0 ? (said?.who === who.id ? 'tell' : 'listen') : man ? 'listen' : who.post.seat > 0 ? 'sit' : 'stand';
      if (who.act !== act) {
        who.act = act;
        who.st = 0;
      }
      who.eyes = !lamp.lit ? null : man ? man.pos : talking && talking.t > 0 ? (other ? other.pos : near ? near.pos : null) : near ? near.pos : null;
    });
  });
  for (const s of c.souls) if (!(s.key === 'pell' && world.pell?.up)) stepSoul(world, s, dt);
}

export function stepRoad(world: World, dt: number): void {
  const c = country(world);
  for (const l of c.lamps) l.t += dt;
  for (const h of world.heroes) {
    const w = offWay(ROAD, h.pos.x, h.pos.z);
    if (Math.hypot(h.pos.x, h.pos.z) > world.radius - 0.5) c.far = Math.max(c.far, milesAt(w.i));
  }
  // On the one evening that starts in daylight, that goes first.
  const light = c.dusk && c.far < DUSK ? (c.far - 3) / (DUSK - 3) - 1 : Math.max(0, (Math.min(c.far, HOME) - DAWN) / (HOME - DAWN));
  if (c.dusk && c.told.length === 0 && !c.speech && !c.moth) theyWereThere(world);
  const inside = world.phase === 'town' || world.phase === 'gate';
  // At a fair it keeps its own hours.
  if (!world.fair) {
    if (c.camp && !inside) c.day = c.camp.part === 'sleep' ? skyOf(world) : approach(c.day, skyOf(world), dt / (world.upland ? 17 : 5));
    else c.day = inside ? c.day + dt / 110 : approach(c.day, light, dt / 7);
  }
  stepRunner(world, dt);
  stepSpeech(world, dt);
  stepMoth(world, dt);
  if (world.phase === 'road' && !c.camp) goodEvening(world);
  company(world, dt);
}

/** Where the moth is on its way to, for whoever is drawing the thread to it. */
export function bound(world: World): { from: number; to: number | null; stop: number | null } | null {
  const at = world.country ? whereabouts(world) : null;
  if (at === null) return null;
  const c = country(world);
  // Whoever has it now has already been counted.
  const i = c.speech ? next(world, c.speech) : whoNext(world, at);
  return { from: at, to: i === null ? HOME : milesOf(stopOf(world, i)), stop: i };
}
function next(world: World, s: Speech): number | null {
  const c = country(world);
  if (!fresh(s.after)) return null;
  for (let i = s.stop + 1; i < c.stops.length; i++) if ((c.lamps[i] as { lit: boolean }).lit && !c.told.includes(i)) return i;
  return null;
}
export { jointAt };
