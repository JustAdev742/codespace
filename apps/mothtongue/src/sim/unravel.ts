// The Unravelling: a story played backwards, from what a whole town believes to what was really there.
//
// It reads the record, and there is nothing in here that could make anything up. Whatever a telling did is
// undone, last one first, and what is left at the end is what somebody saw, and what it was.

import { CRIES } from './cries.ts';
import { emit } from './harm.ts';
import { MISTAKEN, type Life } from './legend.ts';
import { wears } from './past.ts';
import { strongest } from './sayings.ts';
import { idOf, isHill, soulName, type SoulKey } from './souls.ts';
import type { Detail, Tale, Telling, Truth } from './tale.ts';
import { DT, type CryId, type Hero, type Intent, type PartId, type World } from './types.ts';
import { changeLine } from './words/road.ts';
import { ADDRESS, IT_WAS, PASSING_THROUGH, ROUND_THE_FIRE, ROUND_THE_OTHER } from './words/unravel.ts';

/** A set-up, up to three lies, and a punchline: fifteen seconds of it at the very most. */
export const FILM = {
  /** What they believe. */
  town: 2.4,
  /** One mouth. The cloth winds on to it, they say it, and what they did comes undone. */
  telling: 2.8,
  winds: 0.6,
  undoes: 1.3,
  undone: 2.1,
  /** What somebody saw; and then the threads part, and that is what it was. */
  truth: 4.2,
  parts: 1.4,
  parted: 2.3,
} as const;

/** One mouth, going backwards. */
export interface Undoing {
  telling: Telling;
  who: string;
  where: string;
  /** Exactly what they said. */
  line: string;
  /** Before it is undone, and after. */
  was: Look;
  is: Look;
}
export interface Look {
  details: readonly Detail[];
  gaps: Telling['gaps'];
}
/** Which part of her it was that they had been at. */
export function changed(was: Pick<Look, 'details'>, is: Pick<Look, 'details'>): PartId {
  const same = (a: Detail, b: Detail | undefined): boolean => b !== undefined && a.thing === b.thing && a.size === b.size && a.mood === b.mood;
  for (const d of was.details) if (!same(d, is.details.find((q) => q.part === d.part))) return d.part;
  for (const d of is.details) if (!was.details.some((q) => q.part === d.part)) return d.part;
  return 'back';
}

/** One thing that somebody saw, and one thing that was there. */
export interface Sight {
  detail: Detail;
  truth: Truth;
  /** What they screamed, if anybody did. */
  shout: string | null;
  who: string;
  place: string;
  really: string;
}

export interface Reel {
  hero: number;
  /** It is about something that happened up on the hill, and they were all sitting on the other side of it. */
  over: boolean;
  town: string;
  name: string | null;
  tale: string;
  /** What they believe there. */
  believed: Look;
  /** Last mouth first. */
  undoings: readonly Undoing[];
  /** What it was before anybody told it. */
  first: Look;
  sights: readonly Sight[];
  long: number;
}

const CRY_OF: Readonly<Record<string, CryId>> = Object.fromEntries(Object.entries(MISTAKEN).map(([cry, thing]) => [thing, cry as CryId]));
/** Nobody screamed any of these. He had nothing else to go on, and told it anyway. */
const NEVER_SHOUTED = new Set(['back', 'asleep', 'up', 'aside', 'boot', 'ounce', 'lamb', 'under', 'scroll', 'stood', 'rolled']);

function sightOf(d: Detail): Sight {
  const { truth } = d;
  const cry = (truth.deed === 'bonfire' || truth.deed === 'pass') && !NEVER_SHOUTED.has(truth.prop) ? CRY_OF[d.thing] : undefined;
  // The first of them all: she shouted that before anybody had made it into anything.
  const shout = cry ? (truth.shout ?? CRIES[cry].shout) : truth.deed === 'ferry' && truth.prop === 'goat' ? CRIES.horns.shout : null;
  return { detail: d, truth, shout: shout || null, who: truth.witness, place: truth.place, really: IT_WAS[truth.prop] ?? '' };
}

/** The reel for one story, as one town has it. */
export function reelFrom(tale: Tale, hero: number, town: string, name: string | null, as: 0 | 1 = 0): Reel {
  const over = tale.deed === 'pass';
  const undoings = [...tale.tellings].reverse().map((telling, i, all): Undoing => {
    const from = telling.teller as SoulKey;
    const [name, home] = ADDRESS[from] ?? [PASSING_THROUGH[as === 1 && telling.teller === 'hood' ? 'hair' : from] ?? (isHill(from) ? soulName(idOf(from)) : from), ''];
    const [who, where] = [name, telling.fire ? (over ? ROUND_THE_OTHER : ROUND_THE_FIRE) : home];
    // Whatever had already been forgotten by the time it got to them.
    const gaps = all[i + 1]?.gaps ?? [];
    return { telling, who, where, line: changeLine(telling), was: { details: telling.after, gaps: telling.gaps }, is: { details: telling.before, gaps } };
  });
  return {
    hero,
    over,
    town,
    name,
    tale: tale.id,
    believed: { details: tale.details, gaps: tale.gaps },
    undoings,
    first: { details: tale.first, gaps: [] },
    sights: tale.first.map(sightOf),
    long: FILM.town + undoings.length * FILM.telling + FILM.truth,
  };
}

/** What there is to pull on: the story that whatever they mostly call her came from. */
export function reelOf(life: Life | undefined, as: 0 | 1 = 0): Reel | null {
  const here = life?.known.at(-1);
  const most = here && strongest(here.said)[0];
  const tale = most && life?.tales.findLast((t) => t.id === most.tale);
  return life && here && tale ? reelFrom(tale, life.hero, here.town, here.name, as) : null;
}

/** Where in it somebody is, so many seconds in: nought is the town, then one for every mouth, and then the truth. */
export function beatAt(reel: Reel, t: number): { n: number; s: number } {
  const last = reel.undoings.length + 1;
  if (t < FILM.town) return { n: 0, s: Math.max(0, t) };
  const n = Math.min(last, 1 + Math.floor((t - FILM.town) / FILM.telling + 1e-9));
  return { n, s: t - FILM.town - (n - 1) * FILM.telling };
}

// ---------------------------------------------------------------- pulling it

/** She has got hold of the end of it. */
export interface Pull {
  reel: Reel;
  /** Seconds into it, by a clock that nothing slows down. */
  t: number;
  /** The button hasn't been let go of yet; and it was let go of so quickly that it can't have been meant. */
  held: boolean;
  tapped: boolean;
  /** The stick has been let go of since, so that pushing it means something. */
  free: boolean;
  /** Which part of it that is. */
  n: number;
}

/** Any longer than this and she is holding on. */
const TAP = 0.35;
/** How long somebody who isn't holding on gets to look at the end of it. */
const LINGERS = 1.3;
const STILL_ENOUGH = new Set(['move', 'sit', 'wedged']);

/** There is a thread hanging off her. */
export const loose = (world: World, h: Hero): boolean => world.phase === 'town' && (h.said.length > 0 || h.shed !== null) && !world.heroes.some((q) => q.pull);

function letsGo(world: World, h: Hero): void {
  const p = h.pull;
  if (p && world.country) {
    // All the way to the end of it. Somebody may have something to say about that.
    const { n, s } = beatAt(p.reel, p.t);
    if (n > p.reel.undoings.length && s >= FILM.parts) world.country.saw = { hero: h.id, t: world.t };
  }
  h.pull = null;
  emit(world, { type: 'pull', hero: h.id, on: false });
}

/**
 * What she does about the thread, given what is being asked of her. True while she has hold of it, and
 * then nothing else that is asked of her happens.
 */
export function pulling(world: World, h: Hero, i: Intent): boolean {
  const p = h.pull;
  const pressed = (k: 'jump' | 'dodge' | 'strike' | 'ring' | 'glimpse'): boolean => i[k] && !h.held[k];
  if (!p) {
    if (!loose(world, h) || !pressed('glimpse') || !h.grounded || !STILL_ENOUGH.has(h.state)) return false;
    const reel = reelOf(world.country?.life.find((l) => l.hero === h.id), wears(world.past));
    if (!reel) return false;
    h.pull = { reel, t: 0, held: true, tapped: false, free: false, n: 0 };
    h.vel.x = h.vel.z = 0;
    emit(world, { type: 'pull', hero: h.id, on: true });
    return true;
  }
  if (world.phase !== 'town') {
    letsGo(world, h);
    return false;
  }
  p.t += DT;
  const push = Math.hypot(i.mx, i.my);
  if (push < 0.25) p.free = true;
  if (p.held && !i.glimpse) {
    p.held = false;
    p.tapped = p.t < TAP;
    if (!p.tapped) {
      letsGo(world, h);
      return true;
    }
  }
  // Anything at all, once she isn't holding on to it; and somebody who is can look at the end for as long as they like.
  const enough = !p.held && (pressed('jump') || pressed('dodge') || pressed('strike') || pressed('ring') || pressed('glimpse') || (p.free && push > 0.6) || p.t > p.reel.long + LINGERS);
  if (enough) {
    letsGo(world, h);
    return true;
  }
  const { n } = beatAt(p.reel, p.t);
  if (n !== p.n) {
    p.n = n;
    emit(world, { type: 'unwind', hero: h.id, n, of: p.reel.undoings.length + 1 });
  }
  return true;
}
