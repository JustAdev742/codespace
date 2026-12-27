// Before any of it: a stool, a wheel, and a lump that is going to be a bell. What two hands do to it, how smooth that
// leaves it, and which of forty names gets leant on. Nothing in here knows what any of it looks like.

import { approach, clamp, smooth } from './vec.ts';
import { CLAY, HUM } from './words/home.ts';
import { FAMILIES, NAMES } from './words/names.ts';

/** How many strips of clay there are between the lip of it and the crown. */
export const STRIPS = 48;
export const COLUMNS = 4;
export const ROWS = FAMILIES.length;
/** The names in the order they hang: four to a row, and the ones that could be taken for one another together. */
export const RACKED: readonly string[] = FAMILIES.flat();

/**
 * `work` is making her smooth, `ask` is being asked, `choose` is the wall, `fetch` is bringing one back from it,
 * `press` is leaning on it, and `done` is having a look at what that has done. `look` is having a look at what somebody
 * has made instead, who wasn't big enough.
 */
export type Stage = 'work' | 'look' | 'ask' | 'choose' | 'fetch' | 'press' | 'done' | 'over';

/** The first time anybody ever sat her down at it; some years after that; and now. */
export type Age = 0 | 1 | 2;
/** What there is to say to somebody who is only getting big enough: when she starts, in the middle of it, and at the end. */
export interface Growing {
  goes: readonly (readonly [first: string, then: string, look: string])[];
  now: { first: string; there: string };
}

export type ClayEvent =
  | { type: 'say'; text: string }
  /** One more line of it, on nothing but breath. */
  | { type: 'hum'; text: string }
  | { type: 'stage'; stage: Stage }
  /** One of them has slid out a little way to be looked at. */
  | { type: 'slide'; n: number }
  | { type: 'take'; n: number }
  | { type: 'lean' }
  | { type: 'ease' }
  | { type: 'pressed' }
  | { type: 'lifted' }
  /** Marl has hit something with something, and it was her thumb. */
  | { type: 'slip' };

/** What somebody's hands are asking for. */
export interface Touch {
  /** Exactly how high up the clay, from 0 to 1, if they are pointing at it. */
  at: number | null;
  /** Or which way to push from where they are, and which way along the wall, from -1 to 1. */
  up: number;
  across: number;
  /** The name they are pointing at, if they are pointing at one. */
  on: number | null;
  hold: boolean;
}
export const NOTHING: Touch = { at: null, up: 0, across: 0, on: null, hold: false };

export interface Clay {
  stage: Stage;
  age: Age;
  /** Only somebody who has had somebody before her is ever seen doing it. */
  grows: Growing | null;
  /** How long it has been that, and how long since the beginning. */
  t: number;
  clock: number;
  /** How smooth each strip of it is, and how wet. */
  smooth: Float32Array;
  wet: Float32Array;
  /** How much of it is done, from 0 to 1. */
  done: number;
  /** Where the hands are. */
  hand: number;
  /** Which one they are looking at, and which one they took. */
  pick: number | null;
  taken: number | null;
  /** How far in it is being leant, and how far in it has been. */
  lean: number;
  dent: number;
  /** She has started humming, and it hasn't been interrupted yet: how long ago. */
  hum: number | null;
  events: ClayEvent[];
  /** How far the hands have been up and down it, and how long it is since they went anywhere. */
  went: number;
  still: number;
  /** Things only it has to know. */
  held: boolean;
  /** The button has been let go of since the last thing it did. */
  free: boolean;
  /** How much longer this push goes on for, whether anybody is still pushing or not; and whether it is being leant on. */
  push: number;
  leant: boolean;
  repeat: number;
  said: number;
  quiet: number;
  idle: number;
  /** How many lines of it she has got through. */
  sung: number;
}

export function lump(grows: Growing | null = null): Clay {
  return {
    stage: 'work', age: grows ? 0 : 2, grows, t: 0, clock: 0, smooth: new Float32Array(STRIPS), wet: new Float32Array(STRIPS), done: 0, hand: 0.42, pick: null, taken: null, lean: 0, dent: 0, hum: null, events: [],
    went: 0, still: 0, held: false, free: true, push: 0, leant: false, repeat: 0, said: 0, quiet: 0, idle: 0, sung: 0,
  };
}

/** What she called it, once it is on there. */
export const homeOf = (c: Clay): string | null => (c.taken === null ? null : (RACKED[c.taken] as string));
/** And which of the forty that is. */
export const homeIndex = (c: Clay): number => NAMES.indexOf(homeOf(c) ?? '');

/** How far either side of a hand it is still being smoothed, and how long a hand has to stay somewhere. */
const REACH = 0.075;
const LINGER = 2.04;
/** How long somebody has to lean on it. */
const LEANING = 0.95;
/** Nobody ever leant on anything for no time at all: this is how long the quickest of them takes. */
const PUSH = 0.34;
/** And clay stays where it has been put, or very nearly. Four of those will do it. */
const STAYS = 0.86;
/** When, in each part of it, things happen. */
export const WHEN = { asked: 2.7, wall: 4.0, took: 0.3, back: 1.7, lifted: 0.55, told: 1.35, over: 6.4, begins: 1.0, slips: 4.3, looked: 4.2, blinks: 0.42 } as const;
/** How smooth somebody that size can get it. Nobody was ever going to say anything. */
const BEST: readonly [number, number, number] = [0.74, 0.88, 1];

const go = (c: Clay, stage: Stage): void => {
  c.stage = stage;
  c.t = 0;
  c.said = 0;
  c.quiet = 0;
  c.events.push({ type: 'stage', stage });
};
const say = (c: Clay, text: string): void => {
  c.events.push({ type: 'say', text: text.replaceAll('{home}', homeOf(c) ?? '') });
  c.quiet = 0;
  // Nobody can do both.
  c.hum = null;
};
/** Says each of these once, in order, whenever it is time for the next. */
const next = (c: Clay, n: number, when: boolean, text: string): void => {
  if (c.said !== n || !when) return;
  c.said++;
  say(c, text);
};

/** How long a line of it takes her, with a breath at the end. */
const LINE = 3.14;

export function stepClay(c: Clay, d: Touch, dt: number): void {
  c.t += dt;
  c.clock += dt;
  c.quiet += dt;
  if (c.hum !== null) {
    if (c.hum === 0 || Math.floor(c.hum / LINE) < Math.floor((c.hum + dt) / LINE)) c.events.push({ type: 'hum', text: HUM[c.sung++ % HUM.length] as string });
    c.hum += dt;
  }
  const pressed = d.hold && !c.held;
  if (!d.hold) c.free = true;
  c.held = d.hold;
  for (let i = 0; i < STRIPS; i++) c.wet[i] = Math.max(0, (c.wet[i] as number) - dt * 0.13);

  switch (c.stage) {
    case 'work': {
      const go_ = c.age < 2 ? c.grows?.goes[c.age] : undefined;
      const was = c.hand;
      if (d.at !== null) c.hand += (clamp(d.at, 0, 1) - c.hand) * (1 - Math.exp(-dt * 8));
      c.hand = clamp(c.hand + d.up * dt * 0.62, 0, 1);
      c.went += Math.abs(c.hand - was);
      c.still = Math.abs(c.hand - was) > 0.05 * dt ? 0 : c.still + dt;
      let sum = 0;
      let least = 1;
      // Anybody who has been at it for long enough has got clay on more of it than they think.
      const reach = go_ ? REACH * (2.4 + 0.5 * Math.max(0, c.t - 7)) : REACH * (1 + 0.2 * Math.max(0, c.t - 16));
      const best = BEST[c.age];
      for (let i = 0; i < STRIPS; i++) {
        const w = Math.exp(-(((i / (STRIPS - 1) - c.hand) / reach) ** 2));
        // Nobody has to go looking for the one bit that they missed.
        c.smooth[i] = Math.min(best, (c.smooth[i] as number) + dt * (w / (go_ ? 1.3 : LINGER) + (c.done > 0.9 * best ? 0.5 : 0)));
        c.wet[i] = Math.min(1, (c.wet[i] as number) + dt * 2.6 * w);
        sum += c.smooth[i] as number;
        least = Math.min(least, c.smooth[i] as number);
      }
      c.done = sum / STRIPS;
      if (go_) {
        next(c, 0, c.t > WHEN.begins, go_[0]);
        if (c.age === 1 && c.t - dt <= WHEN.slips && c.t > WHEN.slips) c.events.push({ type: 'slip' });
        next(c, 1, c.t > WHEN.slips + 0.3, go_[1]);
        if (c.done > 0.97 * best && c.said === 2 && c.quiet > 2.2) go(c, 'look');
        break;
      }
      // She was at it before anybody lit anything. A line of it, and then a word, and then the next line.
      if (c.hum === null && c.quiet > (c.said > 0 ? 3 : 0.7)) c.hum = 0;
      const breath = c.hum === null || c.hum % LINE > LINE - 0.2;
      next(c, 0, c.t > 3.6 && breath, c.grows?.now.first ?? CLAY.first);
      next(c, 1, c.quiet > 5 && c.done > 0.34 && breath, CLAY.more[0]);
      next(c, 2, c.quiet > 5 && c.done > 0.68 && breath, CLAY.more[1]);
      if (c.done > 0.985 && least > 0.9 && c.t > 6 && (c.quiet > 2 || c.hum === null)) go(c, 'ask');
      break;
    }
    case 'look':
      next(c, 0, c.t > 0.6, c.grows?.goes[c.age]?.[2] ?? '');
      if (c.t > WHEN.looked + WHEN.blinks + 0.12) {
        // A good many years can go by in that, and one of them always does.
        c.age = c.age === 0 ? 1 : 2;
        c.smooth.fill(0);
        c.wet.fill(0);
        c.done = 0;
        c.hand = 0.42;
        go(c, 'work');
      }
      break;
    case 'ask':
      next(c, 0, c.t > 0.35, c.grows?.now.there ?? CLAY.there);
      next(c, 1, c.t > WHEN.asked, CLAY.ask);
      if (c.t > WHEN.wall) go(c, 'choose');
      break;
    case 'choose': {
      const was = c.pick;
      if (d.on !== null) c.pick = d.on;
      c.repeat -= dt;
      const [x, y] = [Math.abs(d.across) > 0.5 ? Math.sign(d.across) : 0, Math.abs(d.up) > 0.5 ? Math.sign(d.up) : 0];
      if (!x && !y) c.repeat = 0;
      else if (c.repeat <= 0) {
        // The first time it only shows where they are.
        const n = c.pick ?? ROWS * COLUMNS * 0.4 + 1;
        const row = c.pick === null ? Math.floor(n / COLUMNS) : (Math.floor(n / COLUMNS) - y + ROWS) % ROWS;
        const col = c.pick === null ? n % COLUMNS : ((n % COLUMNS) + x + COLUMNS) % COLUMNS;
        c.repeat = c.repeat === 0 || c.pick === null ? 0.36 : 0.13;
        c.pick = row * COLUMNS + col;
      }
      if (c.pick !== was && c.pick !== null) c.events.push({ type: 'slide', n: c.pick });
      if (c.pick === null) next(c, 0, c.t > 4.2, CLAY.go);
      else c.said = Math.max(c.said, 1);
      if (c.quiet > 11) say(c, CLAY.idle[c.idle++ % CLAY.idle.length] as string);
      if (c.hum === null && c.quiet > 3.6) c.hum = 0;
      if (pressed && c.free && c.pick !== null && c.t > 0.9) {
        c.free = false;
        c.taken = c.pick;
        c.events.push({ type: 'take', n: c.pick });
        go(c, 'fetch');
      }
      break;
    }
    case 'fetch':
      next(c, 0, c.t > WHEN.took, CLAY.taken);
      if (c.t > WHEN.back) go(c, 'press');
      break;
    case 'press': {
      next(c, 0, c.t > 1.7 && c.lean === 0, CLAY.press);
      if (pressed && c.free) c.push = PUSH;
      const on = (d.hold && c.free) || c.push > 0;
      c.push = Math.max(0, c.push - dt);
      if (on !== c.leant) c.events.push({ type: on ? 'lean' : 'ease' });
      c.leant = on;
      c.lean = approach(c.lean, on ? 1 : STAYS * c.dent, dt / (on ? LEANING : 0.55));
      c.dent = Math.max(c.dent, c.lean);
      if (c.lean >= 1) {
        c.free = false;
        c.events.push({ type: 'pressed' });
        go(c, 'done');
      }
      break;
    }
    case 'done':
      if (c.t - dt <= WHEN.lifted && c.t > WHEN.lifted) c.events.push({ type: 'lifted' });
      next(c, 0, c.t > WHEN.told, CLAY.done);
      if (c.t > WHEN.over) go(c, 'over');
      break;
    default:
  }
}

/** How far shut her eyes are. She only shut them for a moment. */
export const blink = (c: Clay): number => (c.stage === 'look' ? smooth((c.t - WHEN.looked) / WHEN.blinks) : c.stage === 'work' && c.grows && c.age > 0 ? 1 - smooth((c.t - 0.12) / 0.95) : 0);
/** And how badly she has just hit her thumb. */
export const smarts = (c: Clay): number => (c.stage === 'work' && c.grows && c.age === 1 ? smooth((c.t - WHEN.slips) / 0.12) * (1 - smooth((c.t - WHEN.slips - 1.5) / 0.6)) : 0);

/** How far the stamp has come away from the clay again. */
export const lifted = (c: Clay): number => (c.stage === 'done' ? smooth((c.t - 0.35) / 0.9) : c.stage === 'over' ? 1 : 0);
