// The thirty things a valley can believe about somebody. For each: how much room it takes up, how people
// carry on round it, and what she will be called. What it lets her do, and what that costs, is in `legend.ts`
// and `town.ts`, next to the things it is done to.

import type { SoulAct } from './souls.ts';
import { PARTS, type Detail, type Mood, type Saying, type Size, type ThingId } from './tale.ts';
import type { PartId } from './types.ts';

/** What anybody looks at first. */
export type Stare = 'her' | 'head' | 'hands' | 'back' | 'feet' | 'shadow' | 'up' | 'past';

export interface SayingRule {
  /** How far it sticks out to each side, and above the top of her head, at the size anybody first says it (2). */
  wide: number;
  high: number;
  /** How near they come when they want something, how many of them at once, and what they do when they get there. */
  near: number;
  many: number;
  act: SoulAct;
  stare: Stare;
  /** What they bring. */
  bring: 'candle' | 'loaf' | 'letter' | 'carrot' | 'baby' | 'cup' | 'bucket' | null;
}

export const SAYINGS: Record<ThingId, SayingRule> = {
  goat: { wide: 0.2, high: 0.34, near: 1.7, many: 2, act: 'point', stare: 'head', bring: 'carrot' },
  bull: { wide: 0.62, high: 0.3, near: 3.0, many: 2, act: 'aside', stare: 'head', bring: null },
  king: { wide: 0.2, high: 0.4, near: 2.0, many: 3, act: 'kneel', stare: 'her', bring: null },
  arms: { wide: 0.75, high: 0.2, near: 1.5, many: 3, act: 'offer', stare: 'hands', bring: 'baby' },
  grip: { wide: 0.3, high: 0, near: 1.8, many: 1, act: 'wave', stare: 'hands', bring: 'cup' },
  hot: { wide: 0.3, high: 0, near: 1.5, many: 4, act: 'offer', stare: 'hands', bring: 'cup' },
  fire: { wide: 0.35, high: 0.5, near: 2.4, many: 2, act: 'offer', stare: 'back', bring: 'bucket' },
  wings: { wide: 1.1, high: 0.4, near: 2.0, many: 2, act: 'gape', stare: 'up', bring: null },
  church: { wide: 0.5, high: 1.1, near: 1.9, many: 2, act: 'gape', stare: 'back', bring: null },
  river: { wide: 0, high: 0, near: 1.8, many: 2, act: 'point', stare: 'feet', bring: 'cup' },
  strides: { wide: 0, high: 0.2, near: 1.7, many: 2, act: 'offer', stare: 'feet', bring: 'letter' },
  hooves: { wide: 0, high: 0.1, near: 1.7, many: 2, act: 'offer', stare: 'feet', bring: 'carrot' },
  giant: { wide: 0, high: 0, near: 2.6, many: 2, act: 'gape', stare: 'shadow', bring: null },
  crows: { wide: 0.35, high: 0.15, near: 2.6, many: 2, act: 'offer', stare: 'back', bring: 'loaf' },
  unseen: { wide: 0, high: 0, near: 9, many: 0, act: 'stand', stare: 'past', bring: null },
  twin: { wide: 0.36, high: 0.05, near: 1.8, many: 2, act: 'point', stare: 'head', bring: 'cup' },
  turnip: { wide: 0.34, high: 0.4, near: 1.6, many: 2, act: 'offer', stare: 'head', bring: 'candle' },
  honest: { wide: 0.42, high: 0.32, near: 1.8, many: 3, act: 'offer', stare: 'her', bring: 'letter' },
  green: { wide: 0.42, high: 0.1, near: 1.5, many: 3, act: 'offer', stare: 'hands', bring: 'carrot' },
  gold: { wide: 0.3, high: 0, near: 1.5, many: 3, act: 'offer', stare: 'hands', bring: 'cup' },
  pinch: { wide: 0.3, high: 0, near: 3.0, many: 2, act: 'stow', stare: 'hands', bring: null },
  iron: { wide: 0.42, high: 0.12, near: 1.4, many: 2, act: 'offer', stare: 'her', bring: null },
  tail: { wide: 0.5, high: 0, near: 1.6, many: 2, act: 'offer', stare: 'back', bring: null },
  rain: { wide: 0.45, high: 0.9, near: 3.0, many: 2, act: 'offer', stare: 'up', bring: 'bucket' },
  ghost: { wide: 0, high: 0, near: 2.8, many: 2, act: 'offer', stare: 'feet', bring: 'candle' },
  frost: { wide: 0, high: 0, near: 2.4, many: 2, act: 'mind', stare: 'feet', bring: 'bucket' },
  dance: { wide: 0, high: 0.1, near: 2.0, many: 4, act: 'cheer', stare: 'feet', bring: null },
  dead: { wide: 0, high: 0, near: 2.4, many: 3, act: 'aside', stare: 'her', bring: 'candle' },
  night: { wide: 0, high: 0, near: 2.6, many: 3, act: 'sleep', stare: 'past', bring: 'candle' },
  wolf: { wide: 0, high: 0, near: 4.4, many: 2, act: 'shield', stare: 'shadow', bring: null },
};

/** How big a thing really is at each size: a flicker of it, the thing, and then more of it than anybody needs. */
export const SCALE: readonly number[] = [0, 0.72, 1, 1.36, 1.8];
export const scaleOf = (size: Size): number => SCALE[size] as number;

/** Half how wide she is now, and how far above her own head she goes. */
export function girth(said: readonly Saying[]): { wide: number; high: number } {
  let wide = 0.3;
  let high = 0;
  for (const s of said) {
    const r = SAYINGS[s.thing];
    wide = Math.max(wide, r.wide * scaleOf(s.size));
    high = Math.max(high, r.high * scaleOf(s.size));
  }
  return { wide, high };
}

/** How far to each side of her a thing goes in a picture, and how high up, at the size anybody first says it. It isn't what gets stuck in a door. */
const SPREAD: Partial<Record<ThingId, readonly [number, number]>> = {
  bull: [0.66, 2.1], goat: [0.62, 2.18], king: [0.3, 2.2], wings: [1.35, 2.35], arms: [1.15, 2.3], fire: [0.62, 2.5], church: [0.5, 3.05], crows: [0.95, 2.35], grip: [0.72, 1.78], hot: [0.62, 1.78], river: [0.95, 1.78],
  twin: [0.56, 1.95], turnip: [0.42, 2.28], honest: [0.5, 2.16], green: [0.72, 1.78], gold: [0.62, 1.78], pinch: [0.62, 1.78], iron: [0.8, 1.95], tail: [0.95, 1.78], rain: [0.85, 2.72], ghost: [0.8, 1.78], frost: [1, 1.78], dance: [0.5, 1.78], dead: [0.85, 1.78], night: [1.35, 1.78], wolf: [1.2, 1.78],
 strides: [0.5, 1.78], hooves: [0.5, 1.78],
};

/** The same, for this much of it: across to one side, and up from the ground. Nothing, if it isn't on her at all. */
export function extent(s: Pick<Detail, 'thing' | 'size'>): readonly [wide: number, high: number] | null {
  const at = SPREAD[s.thing];
  if (!at) return null;
  const k = scaleOf(s.size);
  // What is on her feet or in her hands gets no higher for being bigger.
  return [at[0] * k, at[1] > 1.8 ? 1.7 + (at[1] - 1.7) * k : at[1]];
}

/** The strongest first; of two alike, whichever is nearer the top of her. */
export const strongest = <T extends Detail>(said: readonly T[]): T[] => [...said].sort((a, b) => b.size - a.size || PARTS.indexOf(a.part) - PARTS.indexOf(b.part));

// ---------------------------------------------------------------- what she is called

/** By itself. */
const ALONE: Record<ThingId, string> = {
  goat: 'Goat-Horn', bull: 'the Bull', king: 'the Stubble King',
  arms: 'Ten-Hands', grip: 'Never-Let-Go', hot: 'the Hob',
  fire: 'the Burning Woman', wings: 'the Moon’s Goose', church: 'the Walking Church',
  river: 'the Lady of the Ford', strides: 'Seven-Field Sal', hooves: 'Clatter',
  giant: 'Long Nell', crows: 'Mother Crow', unseen: 'Nobody',
  twin: 'Both of Them', turnip: 'Turnip Bet', honest: 'Honest Joan',
  green: 'Green Meg', gold: 'Penny', pinch: 'Spoons',
  iron: 'the Iron Woman', tail: 'Madam Brush', rain: 'Wet Wednesday',
  ghost: 'the Draught', frost: 'Jenny Frost', dance: 'Never-Sits',
  dead: 'the Late Lamented', night: 'Lights-Out', wolf: 'Wolf-at-Heel',
};
/** With something said in front of it, or after it. */
const NOUN: Record<ThingId, string> = {
  goat: 'Goat-Horn', bull: 'Bull', king: 'King', arms: 'Ten-Hands', grip: 'Fist', hot: 'Hob', fire: 'Bonfire', wings: 'Goose', church: 'Steeple',
  river: 'Lady of the Ford', strides: 'Seven-Field Sal', hooves: 'Clatter', giant: 'Long Nell', crows: 'Mother Crow', unseen: 'Nobody',
  twin: 'Two-Heads', turnip: 'Turnip Bet', honest: 'Honest Joan', green: 'Green Meg', gold: 'Penny', pinch: 'Spoons', iron: 'Anvil', tail: 'Madam Brush', rain: 'Wet Wednesday',
  ghost: 'Draught', frost: 'Jenny Frost', dance: 'Never-Sits', dead: 'Late Lamented', night: 'Lights-Out', wolf: 'Wolf-at-Heel',
};
/** The ones that are people already. */
const PEOPLE = 'Goat-Horn|Ten-Hands|Clatter|Mother Crow|Seven-Field Sal|Long Nell|Nobody|Two-Heads|Turnip Bet|Honest Joan|Green Meg|Penny|Spoons|Madam Brush|Wet Wednesday|Jenny Frost|Never-Sits|Lights-Out|Wolf-at-Heel';
const BEFORE: Partial<Record<ThingId, string>> = {
  goat: 'Horned', bull: 'Horned', king: 'Crowned', arms: 'Many-Handed', grip: 'Tight-Fisted', hot: 'Warm-Handed', fire: 'Burning', wings: 'Flying', church: 'Steepled', strides: 'Striding', hooves: 'Hoofed', unseen: 'Unseen',
  twin: 'Two-Headed', turnip: 'Turnip-Headed', honest: 'Honest', green: 'Green-Fingered', gold: 'Golden', pinch: 'Light-Fingered', iron: 'Iron', tail: 'Bushy-Tailed', rain: 'Rained-On', ghost: 'Ghostly', frost: 'Frosty', dance: 'Dancing', dead: 'Late',
};
const AFTER: Partial<Record<ThingId, string>> = { river: 'of the Ford', giant: 'of the Long Shadow', crows: 'of the Crows', night: 'of the Small Hours', wolf: 'with the Wolf' };
const BY_MOOD: Record<Mood, string> = { plain: '', sour: 'Bad', sweet: 'Good' };

/** Some of these are people already, and nobody puts a “the” on a person. */
const SOMEBODY = new RegExp(`^the (\\S+) (${PEOPLE})$`);
const HER = new RegExp(`^the (${PEOPLE})`);

/**
 * What a town makes of her. The strongest of it is what she is and the next is what kind; and if there is
 * only the one thing, what they think of it goes in front. The same Sayings always make the same name.
 */
export function nameFor(said: readonly Saying[]): string | null {
  const [a, b] = strongest(said);
  if (!a) return null;
  if (b) {
    const after = AFTER[b.thing];
    if (after && a.thing !== 'river') return `the ${NOUN[a.thing]} ${after}`.replace(HER, '$1');
    const before = BEFORE[b.thing];
    if (before) return `the ${before} ${NOUN[a.thing]}`.replace(SOMEBODY, '$1 $2');
  }
  const mood = BY_MOOD[a.mood];
  if (!mood) return ALONE[a.thing];
  return `${mood} ${NOUN[a.thing]}`.replace(/^(Bad|Good) (King|Steeple|Bull|Bonfire|Goose|Lady|Hob|Fist|Anvil|Draught|Late)/, 'the $1 $2');
}

/** At the beginning of a sentence it has a capital. */
export const Capital = (s: string): string => s.charAt(0).toUpperCase() + s.slice(1);

export const partsOf = (said: readonly Saying[]): PartId[] => said.map((s) => s.part);
