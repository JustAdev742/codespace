// Which life it is, and how far along it she has got: remembered between one sitting and the next, if the browser is
// willing. The village is only written down as a number. There is nowhere in here that says what it was called.

import { LEGS, type Cost, type Piece } from '../sim/cost.ts';
import type { Craft, Snip } from '../sim/firsthand.ts';
import type { Part } from '../sim/first.ts';
import type { Life } from '../sim/legend.ts';
import { sinceTheFerry, type Nights, type Over } from '../sim/nights.ts';
import { REMEMBERED, type Left, type Past } from '../sim/past.ts';
import { idOf } from '../sim/souls.ts';
import type { Answer } from '../sim/talk.ts';
import { HABITS, PARTS, THINGS, partOf, type Detail, type Saying, type Tale, type Telling, type ThingId, type Truth } from '../sim/tale.ts';
import { NAMES } from '../sim/words/names.ts';

/** `home` is the last evening there, `dusk` is the road that night, and `night` is any of them after that. */
export type Chapter = 'home' | 'dusk' | 'night';

export interface Kept extends Nights {
  chapter: Chapter;
  /** How far through the evening, while it is that evening. */
  part: Part;
  /** Which of the forty. */
  home: number;
}

const NAME = 'mothtongue-life';
const CHAPTERS: readonly Chapter[] = ['home', 'dusk', 'night'];
/** Where anybody can be put down again, if that is where they stopped, and where to put them if it isn't. */
const BACK_TO: Record<Part, Part> = {
  yard: 'yard', evening: 'evening', gather: 'gather', toast: 'toast', lost: 'lost', marl: 'lost', leave: 'leave',
  landing: 'landing', asked: 'landing', crossing: 'crossing', overboard: 'overboard', ashore: 'overboard', away: 'overboard',
};

// It has been lying about in somebody's browser, for who knows how long. Nothing in it is taken on trust.

type Loose<T> = { [K in keyof T]?: unknown };
const thing = <T>(v: unknown): v is Loose<T> => typeof v === 'object' && v !== null && !Array.isArray(v);
const all = <T>(v: unknown, is: (x: unknown) => x is T): v is T[] => Array.isArray(v) && v.every(is);
const text = (v: unknown): v is string => typeof v === 'string';
const some = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);
const part = (v: unknown): v is (typeof PARTS)[number] => (PARTS as readonly unknown[]).includes(v);
const doing = (v: unknown): v is Telling['did'] => v === 'true' || v === 'gift' || (HABITS as readonly unknown[]).includes(v);
const truth = (v: unknown): v is Truth =>
  thing<Truth>(v) && [v.deed, v.prop, v.place, v.witness].every(text) && [v.x, v.z, v.at].every(some) && (v.shout === undefined || text(v.shout));
const detail = (v: unknown): v is Detail =>
  thing<Detail>(v) && (THINGS as readonly unknown[]).includes(v.thing) && v.part === partOf(v.thing as ThingId) && [1, 2, 3, 4].includes(v.size as number) &&
  ['sour', 'plain', 'sweet'].includes(v.mood as string) && typeof v.touched === 'boolean' && (v.lent === null || text(v.lent)) && truth(v.truth);
const telling = (v: unknown): v is Telling =>
  thing<Telling>(v) && text(v.teller) && doing(v.habit) && doing(v.did) && all(v.before, detail) && all(v.after, detail) && some(v.was) && some(v.now) && all(v.gaps, part);
const tale = (v: unknown): v is Tale =>
  thing<Tale>(v) && [v.id, v.deed, v.place, v.carrier].every(text) && some(v.who) && all(v.first, detail) && all(v.details, detail) && all(v.gaps, part) && all(v.tellings, telling);
const saying = (v: unknown): v is Saying => thing<Saying>(v) && text(v.town) && text(v.tale) && detail(v);
const known = (v: unknown): v is Life['known'][number] =>
  thing<Life['known'][number]>(v) && text(v.town) && (v.name === null || text(v.name)) && all(v.said, saying) && all(v.gaps, part);
const craft = (v: unknown): v is Craft => (['darned', 'climbs', 'crook', 'poses'] satisfies Craft[] as readonly unknown[]).includes(v);
const snip = (v: unknown): v is Snip => thing<Snip>(v) && (THINGS as readonly unknown[]).includes(v.thing) && part(v.part) && truth(v.truth) && text(v.town) && some(v.by);
const life = (v: unknown): v is Life => thing<Life>(v) && (v.hero === 0 || v.hero === 1) && all(v.tales, tale) && all(v.known, known);

const ANSWERS: readonly Answer[] = ['fought', 'insulted', 'brother', 'kinder', 'alone'];
const story = (v: unknown): v is Over['stories'][number] => thing<Over['stories'][number]>(v) && (THINGS as readonly unknown[]).includes(v.what) && text(v.who) && (v.how === 'seen' || v.how === 'given');
const over = (v: unknown): v is Over =>
  thing<Over>(v) && (ANSWERS as readonly unknown[]).includes(v.giant) && ['lit', 'pale', 'out'].includes(v.hem as string) && all(v.stories, story) && all(v.tales, tale) && v.tales.length > 0 &&
  (v.hers === null || typeof v.hers === 'boolean');

const piece = (v: unknown): v is Piece =>
  thing<Piece>(v) && saying(v.said) && (v.hero === 0 || v.hero === 1) && typeof v.off === 'boolean' && typeof v.fast === 'boolean' && (v.by === null || some(v.by));
const gift = (v: unknown): v is Cost['given'][number] => thing<Cost['given'][number]>(v) && part(v.part) && text(v.to);
const cost = (v: unknown): v is Cost =>
  thing<Cost>(v) && (LEGS as readonly unknown[]).includes(v.leg) && all(v.pieces, piece) && v.pieces.length <= PARTS.length && (v.just === null || part(v.just)) &&
  (v.stays === null || typeof v.stays === 'boolean') && all(v.given, gift) && all(v.asked, some);

const moods = ['sour', 'plain', 'sweet'];
const left = (v: unknown): v is Left =>
  thing<Left>(v) && (THINGS as readonly unknown[]).includes(v.thing) && v.part === partOf(v.thing as ThingId) && [1, 2, 3, 4].includes(v.size as number) && moods.includes(v.mood as string) &&
  truth(v.truth) && typeof v.owned === 'boolean' && (v.to === null || text(v.to));
const past = (v: unknown): v is Past =>
  thing<Past>(v) && some(v.seed) && (v.as === 0 || v.as === 1) && (v.name === null || text(v.name)) && all(v.left, left) && v.left.length <= PARTS.length && typeof v.stays === 'boolean' && typeof v.two === 'boolean' &&
  ['lit', 'pale', 'out'].includes(v.hem as string) && (v.giant === null || (ANSWERS as readonly unknown[]).includes(v.giant));

/** What was written down, if it makes any sense. */
export function understood(v: unknown): Kept | null {
  if (!thing<Kept>(v) || !CHAPTERS.includes(v.chapter as Chapter)) return null;
  const whole = (n: unknown, most: number): number | null => (some(n) && Number.isInteger(n) && n >= 0 && n < most ? n : null);
  const home = whole(v.home, NAMES.length);
  if (home === null) return null;
  const chapter = v.chapter as Chapter;
  const lives = (all(v.lives, life) && (v.lives[0]?.hero ?? 0) === 0 && v.lives.length < 3 ? v.lives : []).map((l): Life => ({
    ...l,
    // Nobody has ever got out of that town without sharing a bench with somebody.
    firsthand: all(l.firsthand, some) ? l.firsthand : l.known.some((k) => k.town === 'Slubwater') ? [idOf('lovage')] : [],
    craft: all(l.craft, craft) ? l.craft : [],
    cut: all(l.cut, snip) ? l.cut : [],
  }));
  // Nobody gets as far as this without having come out of the river with a goat.
  if (chapter === 'night' && !lives[0]?.known.length) lives.splice(0, lives.length, sinceTheFerry());
  return {
    chapter,
    part: BACK_TO[v.part as Part] ?? 'yard',
    home,
    seed: whole(v.seed, 1e9) ?? 3,
    nights: whole(v.nights, 1e6) ?? 0,
    fires: whole(v.fires, 1e6) ?? 0,
    practice: whole(v.practice, 1e6) ?? 0,
    knows: whole(v.knows, 1e6) ?? 0,
    two: v.two === true,
    lives,
    over: over(v.over) ? v.over : null,
    cost: cost(v.cost) ? v.cost : null,
    ...(v.lingers === true ? { lingers: true } : {}),
    // If there is one of them that can't be made out, then there wasn't anybody.
    ...(all(v.past, past) && v.past.length > 0 ? { past: v.past.slice(-REMEMBERED) } : {}),
  };
}

const NEXT = 'mothtongue-next';
/** Whoever is about to be somebody, while there is nobody here to be told. It is only for as long as it takes to turn round. */
export function leaveWord(past: readonly Past[], loose: boolean): boolean {
  try {
    sessionStorage.setItem(NEXT, JSON.stringify({ past, loose }));
    return true;
  } catch {
    return false;
  }
}
/** And whether anybody was. It is only ever said once. */
export function wordLeft(): { past: readonly Past[]; loose: boolean } | null {
  try {
    const v: unknown = JSON.parse(sessionStorage.getItem(NEXT) ?? 'null');
    sessionStorage.removeItem(NEXT);
    if (typeof v !== 'object' || v === null || !('past' in v) || !all(v.past, past)) return null;
    return { past: v.past, loose: 'loose' in v && v.loose === true };
  } catch {
    return null;
  }
}

const LOST = 'mothtongue-lost';
/** Makes a note that it has all been lost, and says whether there was one there already from only a minute or two ago. */
export function lostLately(): boolean {
  try {
    const was = Number(sessionStorage.getItem(LOST) ?? 0);
    sessionStorage.setItem(LOST, String(Date.now()));
    return Date.now() - was < 120_000;
  } catch {
    // If nothing can be written down, nobody can tell; and going round and round for ever would be worse.
    return true;
  }
}

export function readLife(): Kept | null {
  try {
    return understood(JSON.parse(localStorage.getItem(NAME) ?? 'null'));
  } catch {
    return null;
  }
}

export function keepLife(k: Kept): void {
  try {
    localStorage.setItem(NAME, JSON.stringify(k));
  } catch {
    // Then it is only for as long as the page is open.
  }
}
