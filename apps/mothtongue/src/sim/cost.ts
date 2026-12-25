// What it comes to. Everything that anybody has ever let stand about her is still standing somewhere, and by now there
// is a good deal more of it than there is of her. Each part of it began with something, in front of somebody, and none
// of it comes off until that is what they say it was.

import { stillSaid } from './firsthand.ts';
import type { Life } from './legend.ts';
import { nameFor, strongest } from './sayings.ts';
import { PARTS, type Saying, type Tale, type Truth } from './tale.ts';
import type { PartId } from './types.ts';
import { clamp, lerp } from './vec.ts';

/** One part of it: what it is, whose it was, and whether it still is. */
export interface Piece {
  said: Saying;
  hero: number;
  /** Whoever saw it has said what it was, out loud, in front of people. */
  off: boolean;
  /** It has been sewn on by somebody who knows how, and that is that. */
  fast: boolean;
  /** Who said so. */
  by: number | null;
}

/** Where she is to be put down again. */
export type Leg = 'gate' | 'road' | 'dusk' | 'chair' | 'linen' | 'home' | 'over';
export const LEGS: readonly Leg[] = ['gate', 'road', 'dusk', 'chair', 'linen', 'home', 'over'];

/** All of it that has to be remembered from one sitting to the next. */
export interface Cost {
  leg: Leg;
  pieces: Piece[];
  /** Which part somebody has just taken back, and nobody has seen come off yet. */
  just: PartId | null;
  /** It asked. Null, and it hasn't. */
  stays: boolean | null;
  /** What she gave away, and who has it now. */
  given: { part: PartId; to: string }[];
  /** Which of the forty, when each of them was asked. */
  asked: number[];
}

/** The most that has ever been said for each part of her, of either of them, anywhere, that nobody has cut off since. */
export function piecesOf(lives: readonly Life[]): Piece[] {
  const best = new Map<PartId, Piece>();
  for (const l of lives)
    for (const k of l.known)
      for (const s of stillSaid(l, k.said)) {
        const was = best.get(s.part);
        // Of two the same size, it is whichever they are saying now.
        if (!was || s.size >= was.said.size) best.set(s.part, { said: structuredClone(s), hero: l.hero, off: false, fast: false, by: null });
      }
  const all = PARTS.map((p) => best.get(p)).filter((p): p is Piece => p !== undefined);
  return strongest(all.map((p) => p.said)).map((s) => all.find((p) => p.said === s) as Piece);
}

export const freshCost = (lives: readonly Life[]): Cost => ({ leg: 'gate', pieces: piecesOf(lives), just: null, stays: null, given: [], asked: [] });

/** Whatever of it is still up there. */
export const standing = (c: Cost): Saying[] => c.pieces.filter((p) => !p.off).map((p) => p.said);
/** And whatever of that anybody can do anything about. */
export const left = (c: Cost): Piece[] => c.pieces.filter((p) => !p.off && !p.fast);
/** What they call it now. When there is nothing left of it, they don't. */
export const calledNow = (c: Cost): string | null => nameFor(standing(c));

/** Forty feet, for somebody who was five foot six to begin with. */
export const FORTY = 7.25;
/** How many of her high it is. It is only ever as tall as what is still being said. */
export function tallOf(c: Cost): number {
  const n = c.pieces.filter((p) => !p.fast).length;
  if (n === 0) return 1;
  return lerp(1, FORTY, clamp(left(c).length / n, 0, 1) ** 1.25);
}

/** What sort of a thing it is. It is exactly as good as she let people think she was. */
export type Temper = 'cruel' | 'kind' | 'grand';
export function temperOf(c: Cost): Temper {
  const of = (m: Saying['mood']): number => c.pieces.reduce((n, p) => n + (p.said.mood === m ? p.said.size : 0), 0);
  const [sour, sweet] = [of('sour'), of('sweet')];
  return sour > sweet ? 'cruel' : sweet > 0 ? 'kind' : 'grand';
}

// ---------------------------------------------------------------- who to go and see

/** Everywhere there is somebody who was there. */
export type Where = 'field' | 'landing' | 'pass' | 'fire' | 'market';
export const whereOf = (t: Truth): Where =>
  t.deed === 'ferry' ? 'landing' : t.deed === 'pass' ? 'pass' : t.deed === 'bonfire' ? 'field' : t.deed === 'ballad' ? 'market' : 'fire';

/**
 * How it is undone. Whatever she was standing in front of: by standing in front of it again, and then not. Whatever she
 * was holding: by picking it up, and putting it down. And whatever there never was anything to see of, by going back
 * over it with them, a stitch at a time, until they get to it.
 */
export type How = 'line' | 'load' | 'pull';
const LINES = ['bonfire', 'brazier', 'moon', 'thorn', 'lantern', 'scythes', 'crows', 'antlers', 'oldgate', 'mist', 'ford', 'river'];
const LOADS = ['goat', 'lamb', 'ounce'];
export const howOf = (t: Truth): How => (LINES.includes(t.prop) ? 'line' : LOADS.includes(t.prop) ? 'load' : 'pull');

/** Which story it was in: the first she has with that in it, that got to that town. */
export const taleWith = (lives: readonly Life[], p: Piece): Tale | null => {
  const l = lives.find((q) => q.hero === p.hero);
  return l?.tales.find((t) => t.id === p.said.tale) ?? null;
};

/** They have said it. */
export function takenBack(c: Cost, part: PartId, by: number): Piece | null {
  const p = c.pieces.find((q) => q.said.part === part && !q.off && !q.fast);
  if (!p) return null;
  p.off = true;
  p.by = by;
  c.just = part;
  return p;
}
/** It is gone from there, and it is gone from everywhere it had got to. */
export function cutFrom(lives: readonly Life[], p: Piece): void {
  const l = lives.find((q) => q.hero === p.hero);
  if (!l) return;
  l.cut.push({ thing: p.said.thing, part: p.said.part, truth: { ...p.said.truth }, town: p.said.town, by: p.by ?? 0 });
  for (const k of l.known) {
    const rest = stillSaid(l, k.said);
    if (rest.length === k.said.length) continue;
    k.said = rest;
    k.name = rest.length > 0 ? nameFor(rest) : null;
  }
}
