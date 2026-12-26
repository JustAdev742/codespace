// The Fire. Somebody who was there says what he saw. Then it goes round, and everybody who has it for a minute
// does one thing to it. She is sitting across from them the whole time, and she isn't allowed to say a word: all
// she can do is laugh, or pull a face, or fill somebody's cup, or look at her boots. Each of those does the same
// thing to a story every time, whoever is telling it. In the morning, that is who she is.
//
// There are always five ways for it to go: hers, which are four, and whatever they would have said if she had
// only sat there. When there is somebody with her who was there as well, the fifth is that it was never them.
//
// Nothing here is random either.

import { lampAt, put, soul, soulBy, type Country } from './country.ts';
import { emit, say, setState } from './harm.ts';
import { PELL } from './pell.ts';
import { letFly } from './road.ts';
import { habitOf, storyBy, type HillKey, type SoulKey, type Stop } from './souls.ts';
import { tell, unsay, type Detail, type Doing, type Loan, type Tale, type Teller } from './tale.ts';
import type { Hero, Intent, World } from './types.ts';
import { beside, treadY } from './valley.ts';
import { yawTo, type Vec3 } from './vec.ts';
import { HE_IS_ASLEEP, GOODNIGHT, HOSTS, WITH_ME } from './words/camp.ts';
import { ALL_MOTHS, AND_THE_OTHER, ASKS, GO_ON_THEN, I_WAS_THERE, NOT_HOW, PELL_ASKS, PELL_SAYS, SAW, SETTLED, TAKEN, THEN_HOW, UNSAID, WAS_IT, sawThere } from './words/fire.ts';
import { changeLine } from './words/road.ts';

/** What she can do about it. */
export type Reaction = 'laugh' | 'wince' | 'pour' | 'boots';
/** Whoever sits round a fire. */
export type Sitter = SoulKey | HillKey;
/**
 * And what somebody can do who is telling it for her: all of those, or say that whatever *they* did, it was her. And
 * where there is a hill to point at, with somebody living on it, she can point at that.
 */
export type Choice = Reaction | 'give' | 'send';
/** What a face and a pair of hands can be doing. */
export type Mien = Choice | 'swear' | 'moth' | 'sleep' | 'wake';

/** The whole of the rule. It never changes. */
export const PUSHES: Readonly<Record<Choice, Exclude<Doing, 'true' | 'swap'>>> = { laugh: 'grow', wince: 'forget', pour: 'sweeten', boots: 'sour', give: 'join', send: 'gift' };
/** Away from you, towards you, and to either side. */
export const CROSS = { up: 'laugh', down: 'boots', left: 'wince', right: 'pour' } as const;

/** How long she has to go on doing it before anybody takes it for an answer. */
export const LEANS = 0.85;
/** How long they wait for her before they go on without her; and for a friend, who may want to say it out loud first. */
export const PATIENCE = 5.6;
export const LETS_THEM_TALK = 16;

/** Somebody making up their mind with a stick. */
export interface Leaning {
  lean: { how: Choice; k: number } | null;
  /** The stick has been let go of since the last time it meant something. */
  free: boolean;
  /** How long nobody has done anything. */
  still: number;
}
export const upright = (): Leaning => ({ lean: null, free: false, still: 0 });

/** Which of them she is doing, if it is any of them. */
function reads(i: Intent, five: Choice | null): Choice | null {
  if (five && i.ring) return five;
  if (Math.max(Math.abs(i.mx), Math.abs(i.my)) < 0.5) return null;
  return Math.abs(i.my) >= Math.abs(i.mx) ? (i.my > 0 ? CROSS.up : CROSS.down) : i.mx < 0 ? CROSS.left : CROSS.right;
}

/** She begins to laugh, and may think better of it. Returns what it was, once she has really done it. */
export function leanOn(l: Leaning, h: Hero, i: Intent, dt: number, five: Choice | null = null): Choice | null {
  const how = reads(i, five);
  if (!l.free) {
    if (!how) l.free = true;
    return null;
  }
  if (how && l.lean?.how !== how) l.lean = { how, k: 0 };
  if (!l.lean) {
    l.still += dt;
    h.mien = null;
    return null;
  }
  l.still = how ? 0 : l.still;
  l.lean.k += how ? dt / LEANS : -dt / 0.22;
  if (l.lean.k <= 0) {
    l.lean = null;
    h.mien = null;
    return null;
  }
  h.mien = { how: l.lean.how, t: (h.mien?.how === l.lean.how ? h.mien.t : 0) + dt, k: Math.min(1, l.lean.k) };
  if (l.lean.k < 1) return null;
  return l.lean.how;
}

// ---------------------------------------------------------------- who is there

/** Round it: so far down the road from it, and so far to the river's side. */
export const RING = {
  hers: [1.55, 1.05],
  friend: [2.3, -0.1],
  pell: [2.15, 0.35],
  pellWithTwo: [0.75, 1.75],
  him: [-0.82, 1.72],
  first: [-1.5, 1.05],
  second: [-2.15, 0.05],
  // In the gap between the two of them, or all anybody can see of him is a second head.
  others: [[-2.35, 1.62], [-3.12, 0.42]],
} as const;
/** What they are sitting on. */
export const LOG = 0.4;
/** And what he is. */
export const STUMP = 0.3;
/** Where they shove the boat to when there is company, and how far round, so that nobody has to look at the fire over the top of it. */
export const SHOVED = [-4.3, -2.3, 0.6] as const;
/** The boatmen's rack, on the river side of it, facing the fire. There won't be any nets on it tonight. */
export const RACK = [0, 2.75] as const;

/** Where the fire is, and which way is along the road from it. */
export const hearth = (world: World): Hearth => hearthOf((world.country as Country).stops);
export interface Hearth {
  x: number;
  y: number;
  z: number;
  yaw: number;
  /** So far down the road from it, and so far towards the river. */
  at: (a: number, r: number) => { x: number; z: number };
}
export function hearthOf(stops: readonly Stop[]): Hearth {
  const i = stops.findIndex((s) => s.lamp === 'fire');
  const l = lampAt(i, stops);
  const s = stops[i] as (typeof stops)[number];
  const yaw = s.faces ?? beside(s.at, s.off).yaw;
  return { ...l, y: treadY(l.x, l.z), yaw, at: (a, r) => ({ x: l.x + Math.sin(yaw) * a - Math.cos(yaw) * r, z: l.z + Math.cos(yaw) * a + Math.sin(yaw) * r }) };
}
export const fireStop = (world: World): number => (world.country as Country).stops.findIndex((s) => s.lamp === 'fire');

/** Who tells it on which night. There is always one who makes it bigger, or one who loses bits of it, and one who has feelings about it. */
export const ROTA: readonly (readonly [SoulKey, SoulKey])[] = [
  ['marrow', 'comfit'],
  ['crake', 'marrow'],
  ['mump', 'comfit'],
  ['marrow', 'crake'],
  ['comfit', 'mump'],
];

/** Everybody to their places: whoever is telling it, and then whoever else there is. */
export function gatherRound(world: World, tellers: readonly Sitter[], others: readonly Sitter[] = ['marrow', 'sculley']): Sitter[] {
  const f = hearth(world);
  const seats = [RING.first, RING.second, ...RING.others];
  const all: Sitter[] = [...tellers, ...others.filter((k) => !tellers.includes(k))];
  all.forEach((k, i) => {
    const [a, r] = seats[i] as readonly [number, number];
    const p = f.at(a, r);
    put(soul(world, k), { ...p, yaw: yawTo(p, f), seat: LOG });
  });
  return all;
}

// ---------------------------------------------------------------- one night of it

/** Somebody whose go it is. */
export interface Turn {
  teller: Teller;
  /** The number they speak under: below nought, and it is somebody holding the other stick. */
  who: number;
}
export type Stage = 'sit' | 'saw' | 'open' | 'wait' | 'answer' | 'change' | 'rest' | 'swear' | 'settle' | 'off' | 'out';

export interface Fireside extends Leaning {
  stage: Stage;
  t: number;
  /** Whose story it is, and whose is still to come. */
  about: number;
  queue: number[];
  tale: Tale;
  /** The ones that have been told. */
  done: Tale[];
  turns: Turn[];
  round: number;
  /** What was done about it, this time round. */
  took: Choice | null;
  /** How many of the things he saw he has said. */
  shown: number;
  /** Whoever has already said that that isn't how it went, and what they said it in the middle of. */
  sworn: number[];
  back: Stage;
  /** The word that changes it has been said, this time round. */
  spun: boolean;
  lines: { at: number; who: number; text: string; how: 'talk' | 'shout' | 'mutter' | 'hero' }[];
  /** Whoever saw it, and is going to say so. */
  saw: number;
  night: number;
  pour: number;
  /** Whose fire it is. */
  host: Sitter;
  /** There is somewhere up behind them that could do with a story; and whatever it has been given. */
  hill: boolean;
  sent: Detail[];
  /** Something else has come up, and they are all looking at that. */
  linger: number;
}

const LONG: Record<'sit' | 'open' | 'answer' | 'change' | 'rest' | 'swear' | 'settle' | 'off', number> = { sit: 5.6, open: 1.9, answer: 1.75, change: 3.3, rest: 0.6, swear: 7.7, settle: 4.8, off: 3.6 };
/** When in the change the picture goes. */
export const SPINS = 0.95;
/** How long after that anybody can still say it isn't so. */
const TOO_LATE = 3.4;
/** One thing he saw. */
const SEES = { first: 2.7, each: 3.1 } as const;

const nth = <T>(pool: readonly T[], n: number): T => pool[((n % pool.length) + pool.length) % pool.length] as T;
const at = (when: number, who: number, text: string | undefined, how: Fireside['lines'][number]['how'] = 'talk'): Fireside['lines'] => (text ? [{ at: when, who, text, how }] : []);

const tellerAt = (key: Sitter, since: Pick<Company, 'past'>): Teller => {
  const story = storyBy(key, since);
  return { id: key, habit: habitOf(key), fire: true, ...(story ? { story } : {}) };
};
/** Everything true that ever happened to the other one tonight, best first. They would sooner it had been her. */
const given = (tale: Tale | undefined): Loan[] => (tale?.first ?? []).map((d) => ({ thing: d.thing, size: d.size, truth: d.truth }));

export interface Company {
  night: number;
  host: Sitter;
  hill: boolean;
  tellers: readonly Sitter[];
  /** What Pell can't help doing to it: she says it was something better, until she has sat at enough of these. */
  pell: Teller;
  /** Who saw it. */
  saw: number;
  /** Whoever there was before either of them. */
  past: World['past'];
}

function turnsFor(tales: readonly Tale[], about: number, who: Company): Turn[] {
  const key = (k: Sitter): Turn => ({ teller: tellerAt(k, who), who: 100 });
  const pell: Turn = { teller: who.pell, who: PELL };
  const other = tales.find((t) => t.who !== about);
  if (!other) return [...who.tellers.map(key), pell];
  return [{ teller: { id: other.who === 0 ? 'hood' : 'friend', habit: 'join', fire: true, story: given(other) }, who: -1 - other.who }, key(who.tellers[about % who.tellers.length] as Sitter), pell];
}

/** They have all shuffled up. */
export function sitDown(world: World, tales: readonly Tale[], who: Company): Fireside {
  const first = tales[0] as Tale;
  const turns = (about: number): Turn[] => turnsFor(tales, about, who).map((t) => (t.who === 100 ? { ...t, who: soul(world, t.teller.id as Sitter).id } : t));
  const f: Fireside = {
    ...upright(),
    stage: 'sit',
    t: 0,
    about: first.who,
    queue: tales.slice(1).map((t) => t.who),
    tale: first,
    done: [],
    turns: turns(first.who),
    round: 0,
    took: null,
    shown: 0,
    sworn: [],
    back: 'rest',
    spun: false,
    lines: [],
    saw: who.saw,
    night: who.night,
    pour: -1,
    host: who.host,
    hill: who.hill,
    sent: [],
    linger: 0,
  };
  const host = soul(world, who.host).id;
  f.lines = [...at(0.7, host, HOSTS[who.host]?.is), ...at(3.3, PELL, who.saw === PELL ? HE_IS_ASLEEP : WITH_ME)];
  if (who.saw === PELL) f.t = -0.8;
  emit(world, { type: 'fire', act: 'sit', who: host });
  return f;
}

/** Whoever has it now. */
export const turnOf = (f: Fireside): Turn => f.turns[Math.min(f.round, f.turns.length - 1)] as Turn;
/** Whose hands are on it: hers, as a rule; but the other one's, if it is the other one who is telling it. */
export const whoLeans = (f: Fireside): number => (turnOf(f).who < 0 ? -1 - turnOf(f).who : f.about);
/** The same teller, with somebody pulling a face at them. */
export const pushed = (t: Teller, how: Choice | null): Teller => (how ? { id: t.id, habit: PUSHES[how], fire: true, ...(how === 'give' && t.story ? { story: t.story } : {}) } : t);

/**
 * What it is going to be, if nothing changes between now and when they say it. This is what is hanging over the
 * fire while they wait for her, and it is the same sum that is done when they do say it.
 */
export function willBe(f: Fireside): Tale {
  if (f.stage === 'open' || f.stage === 'wait') return tell(f.tale, pushed(turnOf(f).teller, f.lean?.how ?? null));
  if (f.stage === 'answer' || (f.stage === 'change' && !f.spun)) return tell(f.tale, pushed(turnOf(f).teller, f.took));
  return f.tale;
}

/** Whether it is any use her saying that that isn't how it went. */
export const maySwear = (f: Fireside, hero: number): boolean =>
  f.about === hero && !f.sworn.includes(hero) && f.tale.tellings.length > 0 && (f.stage === 'open' || f.stage === 'wait' || f.stage === 'rest' || (f.stage === 'change' && f.spun) || (f.stage === 'settle' && f.t < TOO_LATE));

function enter(world: World, f: Fireside, stage: Stage): void {
  f.stage = stage;
  f.t = 0;
  f.lines = [];
  const n = f.night + f.about;
  const turn = f.turns[Math.min(f.round, f.turns.length - 1)] as Turn;
  const host = soul(world, f.host).id;
  switch (stage) {
    case 'saw': {
      f.shown = 0;
      const mine = f.saw === PELL ? PELL_SAYS : null;
      if (f.done.length > 0) f.lines.push(...at(0.3, f.saw, nth(AND_THE_OTHER, f.night)));
      else if (!mine) f.lines.push(...at(0.3, f.saw, nth(I_WAS_THERE, f.night)));
      f.tale.first.forEach((d, i) => f.lines.push(...at(SEES.first + i * SEES.each, f.saw, mine ? mine[d.thing] : (sawThere(d) ?? nth(SAW[d.thing] ?? [], n + i)))));
      emit(world, { type: 'fire', act: 'saw', who: f.saw });
      break;
    }
    case 'open':
      f.took = null;
      f.spun = false;
      Object.assign(f, upright());
      f.lines = turn.who < 0 ? at(0.15, host, nth(GO_ON_THEN, f.night + f.done.length)) : at(0.15, turn.who, nth(turn.teller.habit === 'true' ? PELL_ASKS : (ASKS[turn.teller.id] ?? []), f.night));
      emit(world, { type: 'fire', act: 'open', who: turn.who });
      break;
    case 'wait':
      // Somebody who still has the stick over from the last one hasn't answered this one.
      Object.assign(f, upright());
      break;
    case 'answer':
      f.pour = f.took === 'pour' ? turn.who : -1;
      if (f.took && f.took !== 'give' && turn.who >= 0) f.lines = at(0.4, turn.who, nth(TAKEN[PUSHES[f.took] as keyof typeof TAKEN], f.night * 2 + f.round + f.done.length));
      emit(world, { type: 'fire', act: 'answer', who: turn.who });
      break;
    case 'change': {
      const will = willBe(f);
      f.lines = at(0.12, turn.who, changeLine(will.tellings.at(-1) as Tale['tellings'][number]), 'shout');
      break;
    }
    case 'swear': {
      const h = world.heroes[f.about] as Hero;
      const asks = turn.who >= 0 ? turn.who : host;
      f.lines = [
        ...at(0.15, -1 - f.about, nth(NOT_HOW, f.night), 'hero'),
        ...at(1.9, asks, nth(THEN_HOW, f.night + f.round)),
        ...at(4.7, asks, nth(ALL_MOTHS, f.night + f.round), 'mutter'),
        ...at(6.1, host, nth(UNSAID, f.night)),
      ];
      h.mien = { how: 'swear', t: 0, k: 1 };
      emit(world, { type: 'sworn', hero: f.about });
      break;
    }
    case 'settle': {
      const by = f.turns.filter((t) => t.who >= 0 && t.who !== PELL).at(-1);
      f.lines = at(0.7, by?.who ?? host, nth(SETTLED, n));
      emit(world, { type: 'fire', act: 'settle', who: by?.who ?? host });
      break;
    }
    case 'off':
      f.lines = at(1.1, PELL, nth(GOODNIGHT, f.night), 'mutter');
      emit(world, { type: 'fire', act: 'off', who: turn.who });
      break;
    default:
  }
}

/** Somebody has got up and gone, in the middle of it. Whatever they were going to say, somebody else says it for them. */
export function gone(world: World, f: Fireside, who: number): void {
  f.queue = f.queue.filter((q) => q !== who);
  f.done = f.done.filter((t) => t.who !== who);
  f.turns = f.turns.map((t) => (t.who === -1 - who ? { teller: tellerAt(f.host, world), who: soul(world, f.host).id } : t));
  if (f.about !== who) return;
  // It was all about them, and there is nobody else to do.
  f.about = 0;
  f.tale = f.done[0] ?? f.tale;
  if (f.stage !== 'off' && f.stage !== 'out') enter(world, f, 'off');
}

/** Where it comes out. */
function mouthOf(world: World, who: number): Vec3 {
  const s = who < 0 ? (world.heroes[-1 - who] as Hero) : (soulBy(world, who) ?? (world.heroes[0] as Hero));
  return { x: s.pos.x + Math.sin(s.yaw) * 0.25, y: s.pos.y + LOG + (who === PELL ? 0.5 : 0.74), z: s.pos.z + Math.cos(s.yaw) * 0.25 };
}

/** All of the lines that are due, from whoever they are due from. */
function speak(world: World, f: Fireside, before: number): void {
  for (const l of f.lines)
    if (before < l.at && f.t >= l.at) {
      if (l.how === 'hero') emit(world, { type: 'say', who: l.who, text: l.text, how: 'hero' });
      else say(world, l.who, l.text, l.how);
    }
}

/** On to the next bit of it. Returns true when there isn't one. */
function onward(world: World, f: Fireside): boolean {
  switch (f.stage) {
    case 'sit':
      enter(world, f, 'saw');
      return false;
    case 'saw':
    case 'rest':
      if (f.stage === 'rest') f.round++;
      enter(world, f, f.round < f.turns.length ? 'open' : 'settle');
      return false;
    case 'open':
      enter(world, f, 'wait');
      return false;
    case 'wait':
      enter(world, f, f.took ? 'answer' : 'change');
      return false;
    case 'answer':
      enter(world, f, 'change');
      return false;
    case 'change':
      enter(world, f, 'rest');
      return false;
    case 'swear':
      (world.heroes[f.about] as Hero).mien = null;
      enter(world, f, f.back);
      if (f.back === 'settle') f.t = TOO_LATE;
      return false;
    case 'settle': {
      f.done.push(f.tale);
      const next = f.queue.shift();
      if (next === undefined) {
        enter(world, f, 'off');
        return false;
      }
      return true;
    }
    default:
      f.stage = 'out';
      return true;
  }
}

/** One step of it. `null` for as long as they are still at it; and after that, everything that was said. */
export function stepFire(world: World, f: Fireside, intents: readonly Intent[], tales: readonly Tale[], who: Company, dt: number): readonly Tale[] | null {
  if (f.stage === 'out') return f.done;
  const before = f.t;
  f.t += dt;
  speak(world, f, before);

  // Once a night, whoever it is about can say that it isn't so. There is no telling what they will say next.
  const her = world.heroes[f.about] as Hero;
  const asked = intents[f.about]?.glimpse && !her.held.glimpse;
  if (asked && maySwear(f, f.about)) {
    f.sworn.push(f.about);
    f.back = f.stage === 'settle' ? 'settle' : f.stage === 'open' || f.stage === 'wait' ? 'wait' : 'rest';
    enter(world, f, 'swear');
    return null;
  }

  for (const h of world.heroes) if (h.mien && f.stage !== 'wait') h.mien.t += dt;
  switch (f.stage) {
    case 'sit':
      if (f.t < LONG.sit) return null;
      break;
    case 'saw': {
      const n = f.tale.first.length;
      f.shown = Math.min(n, Math.max(0, Math.floor((f.t - SEES.first + 0.1) / SEES.each) + 1));
      if (f.t < SEES.first + n * SEES.each - 0.2) return null;
      f.shown = n;
      break;
    }
    case 'open':
      if (f.t < LONG.open) return null;
      break;
    case 'wait': {
      const id = whoLeans(f);
      const h = world.heroes[id] as Hero;
      const theirs = turnOf(f).who < 0;
      // A place only wants the one.
      const did = leanOn(f, h, intents[id] as Intent, dt, theirs ? 'give' : f.hill && f.sent.length === 0 ? 'send' : null);
      if (did) {
        f.took = did;
        emit(world, { type: 'mien', hero: id, how: did });
        break;
      }
      // They get as far as the good bit, and look round at her.
      const patience = theirs ? LETS_THEM_TALK : PATIENCE;
      if (!f.lean && !theirs && f.still >= 2 && f.still - dt < 2) say(world, turnOf(f).who, nth(WAS_IT, f.night + f.round * 2 + f.done.length), 'talk');
      if (f.still < patience) return null;
      h.mien = null;
      break;
    }
    case 'answer':
      if (f.t < LONG.answer) return null;
      break;
    case 'change':
      if (!f.spun && f.t >= SPINS) {
        f.tale = willBe(f);
        f.spun = true;
        const t = f.tale.tellings.at(-1) as Tale['tellings'][number];
        if (t.did === 'gift') f.sent.push(t.before[t.was] as Detail);
        emit(world, { type: 'spun', hero: f.about, habit: t.habit, did: t.did });
      }
      if (f.t > 1.1) for (const h of world.heroes) h.mien = null;
      if (f.t < LONG.change) return null;
      break;
    case 'rest':
      if (f.t < LONG.rest + f.linger) return null;
      f.linger = 0;
      break;
    case 'swear':
      // She opens her mouth, and it is the same as it always is.
      if (before < 3.1 && f.t >= 3.1) her.mien = { how: 'moth', t: 0, k: 1 };
      if (before < 3.6 && f.t >= 3.6) emit(world, { type: 'moth', who: -1 - her.id });
      if (before < 5.4 && f.t >= 5.4) her.mien = null;
      if (before < 6.6 && f.t >= 6.6) {
        // Even that.
        if (f.tale.tellings.at(-1)?.did === 'gift') f.sent.pop();
        f.tale = unsay(f.tale);
        emit(world, { type: 'unsaid', hero: f.about });
      }
      if (f.t < LONG.swear) return null;
      break;
    case 'settle':
      if (f.t < LONG.settle) return null;
      break;
    case 'off':
      if (before < 0.5 && f.t >= 0.5) {
        const c = world.country as Country;
        c.tales = [...f.done];
        c.tale = f.done[0] as Tale;
        letFly(world, mouthOf(world, turnOf(f).who));
      }
      if (f.t < LONG.off) return null;
      break;
  }
  if (!onward(world, f)) return null;
  if (f.stage !== 'settle') return f.done;
  // And now the other one.
  const next = tales.find((t) => t.who !== f.about && !f.done.some((d) => d.who === t.who)) as Tale;
  Object.assign(f, { about: next.who, tale: next, turns: turnsFor(tales, next.who, who).map((t) => (t.who === 100 ? { ...t, who: soul(world, t.teller.id as Sitter).id } : t)), round: 0 });
  enter(world, f, 'saw');
  return null;
}

/** The last man, with his hands round somebody else's cup. */
export function sitHim(world: World, id: number): void {
  const p = world.people.find((q) => q.id === id);
  const f = hearth(world);
  const to = f.at(...RING.him);
  const s = p ? undefined : soulBy(world, id);
  if (s) put(s, { ...to, yaw: yawTo(to, f), seat: STUMP });
  if (!p) return;
  p.pos = { x: to.x, y: treadY(to.x, to.z), z: to.z };
  p.vel = { x: 0, y: 0, z: 0 };
  p.yaw = yawTo(to, f);
  setState(p, 'sat', Infinity);
}
/** And her on the end of a log. */
export function sitHer(world: World, h: Hero): void {
  const f = hearth(world);
  const [a, r] = h.id === 0 ? RING.hers : RING.friend;
  const to = f.at(a, r);
  h.pos = { x: to.x, y: treadY(to.x, to.z), z: to.z };
  h.vel = { x: 0, y: 0, z: 0 };
  h.yaw = h.aim = yawTo(to, f);
  h.state = 'sit';
  h.st = 0;
  h.grounded = true;
  h.mien = null;
}
