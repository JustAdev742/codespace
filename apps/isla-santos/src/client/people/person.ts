/**
 * A person: body (sex, age, weight, muscle, ethnic shape, height), skin, eyes, hair and what
 * they wear, as plain data. The same spec always builds the same person, so it can be saved
 * (the player's character) or derived from a seed (a pedestrian).
 *
 * randomPerson draws a resident of Isla Santos: a coastal city with a large Latino community,
 * so faces, skin tones, hair and clothes are drawn from mixed populations rather than one
 * default type, and the clothes suit warm weather and a working city.
 */
import type { KitItemInfo, KitJson, Sex, Slot } from './kit';

export interface WornItem {
  id: string;
  /** sRGB hex for items coloured per person (absent: the item's own colours). */
  colour?: string;
}

export interface PersonSpec {
  sex: Sex;
  /** Years. */
  age: number;
  /** -1 thin .. 0 average .. 1 heavy. */
  weight: number;
  /** 0 .. 1. */
  muscle: number;
  /** Ethnic face and body shape shares [african, asian, caucasian], summing to 1. */
  shape: [number, number, number];
  /** Skin texture id (kit.skins). */
  skin: string;
  /** Multiplier on the skin texture (sRGB hex): small shifts in tone. */
  skinTint: string;
  /** Eye colour id (kit.eyes). */
  eyes: string;
  /** Height relative to the kit body. */
  height: number;
  /** Everything worn, hair, brows and lashes included. */
  wear: WornItem[];
}

/** Morph weights (kit.morphs order) for a spec. */
export function morphWeights(kit: KitJson, p: PersonSpec): Float32Array {
  const old = Math.min(1, Math.max(0, (p.age - 25) / (kit.morphAges.old - 25)));
  const values: Record<string, number> = {
    old,
    heavy: Math.max(0, p.weight),
    thin: Math.max(0, -p.weight),
    muscular: p.muscle,
    african: p.shape[0],
    asian: p.shape[1],
    caucasian: p.shape[2],
  };
  return Float32Array.from(kit.morphs.map((m) => values[m] ?? 0));
}

/** A small deterministic generator (mulberry32). */
export function rng(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function pick<T>(r: () => number, list: readonly T[]): T {
  return list[Math.min(list.length - 1, Math.floor(r() * list.length))]!;
}

/** Pick an item by its kit weight (1 when the kit gives none). */
function pickItem(r: () => number, list: readonly KitItemInfo[]): KitItemInfo {
  return weighted(r, list.map((i) => [i, i.weight ?? 1] as const));
}

const CLOTHING_SLOTS = new Set<Slot>(['outfit', 'dress', 'top', 'bottom']);

/** The garments on the body and their colours, as one key: two people with the same key are dressed alike. */
export function clothingKey(kit: KitJson, p: PersonSpec): string {
  const items = kit.sexes[p.sex]?.items ?? [];
  return p.wear
    .filter((w) => CLOTHING_SLOTS.has(items.find((i) => i.id === w.id)?.slot ?? 'body'))
    .map((w) => `${w.id}${w.colour ? `:${w.colour}` : ''}`)
    .sort()
    .join('+');
}

/**
 * What makes two people look alike at a glance: the same clothes in the same colours, or one
 * garment that keeps its own print (a branded outfit, a suit), which is noticed even with
 * something else. A crowd collects the looks of the people in view and passes them as `avoid`.
 */
export function looksOf(kit: KitJson, p: PersonSpec): string[] {
  const items = kit.sexes[p.sex]?.items ?? [];
  const printed = p.wear.filter((w) => {
    const info = items.find((i) => i.id === w.id);
    return !!info && CLOTHING_SLOTS.has(info.slot) && info.colour === 'keep';
  });
  return [clothingKey(kit, p), ...printed.map((w) => `print:${w.id}`)];
}

function weighted<T>(r: () => number, list: readonly (readonly [T, number])[]): T {
  const total = list.reduce((s, [, w]) => s + w, 0);
  let x = r() * total;
  for (const [v, w] of list) {
    x -= w;
    if (x <= 0) return v;
  }
  return list[list.length - 1]![0];
}

type Background = 'latino' | 'white' | 'black' | 'asian' | 'mixed';

const BACKGROUNDS: [Background, number][] = [['latino', 0.42], ['white', 0.25], ['black', 0.18], ['asian', 0.1], ['mixed', 0.05]];

/** Hair colours (sRGB): black, browns, auburn, blondes. */
const HAIR = {
  black: '#16110e', darkBrown: '#2a1b12', brown: '#45301f', lightBrown: '#6b4a2e', auburn: '#6a2c18',
  blonde: '#a88452', lightBlonde: '#cdb080', grey: '#8d8a85', white: '#cfccc6',
};

function hairColour(r: () => number, bg: Background, age: number): string {
  const grey = Math.min(0.9, Math.max(0, (age - 45) / 30));
  if (r() < grey) return age > 68 && r() < 0.5 ? HAIR.white : HAIR.grey;
  switch (bg) {
    case 'white': return weighted(r, [[HAIR.darkBrown, 2], [HAIR.brown, 3], [HAIR.lightBrown, 2], [HAIR.blonde, 2], [HAIR.lightBlonde, 1], [HAIR.auburn, 1], [HAIR.black, 0.5]]);
    case 'latino': return weighted(r, [[HAIR.black, 4], [HAIR.darkBrown, 4], [HAIR.brown, 2], [HAIR.lightBrown, 0.6], [HAIR.blonde, 0.3]]);
    case 'mixed': return weighted(r, [[HAIR.black, 2], [HAIR.darkBrown, 3], [HAIR.brown, 2], [HAIR.auburn, 0.4], [HAIR.blonde, 0.4]]);
    default: return weighted(r, [[HAIR.black, 6], [HAIR.darkBrown, 2]]);
  }
}

/** Ethnic shape shares and skin for a background. */
function looks(r: () => number, bg: Background): { shape: [number, number, number]; tone: 'african' | 'asian' | 'caucasian'; tint: string } {
  const jitter = () => (r() - 0.5) * 0.1;
  switch (bg) {
    // Tints multiply the skin texture: near-neutral, so tones shift without turning orange.
    case 'white': return { shape: [0.03, 0.02, 0.95], tone: 'caucasian', tint: pick(r, ['#ffffff', '#fbf4ee', '#f4ece6']) };
    case 'black': return { shape: [0.88, 0.02, 0.1], tone: 'african', tint: pick(r, ['#ffffff', '#f3ece6', '#e6ddd5']) };
    case 'asian': return { shape: [0.02, 0.9, 0.08], tone: 'asian', tint: pick(r, ['#ffffff', '#f7efe7']) };
    case 'latino': {
      const af = Math.max(0, 0.18 + jitter()), as = Math.max(0, 0.17 + jitter());
      const x = r();
      // Light to medium brown: a tanned light skin, a warm medium skin or a darker one.
      if (x < 0.55) return { shape: [af, as, Math.max(0, 1 - af - as)], tone: 'caucasian', tint: pick(r, ['#ece1d6', '#e3d5c7', '#dacbbb']) };
      if (x < 0.85) return { shape: [af, as, Math.max(0, 1 - af - as)], tone: 'asian', tint: pick(r, ['#f3e9df', '#e9ddd0']) };
      return { shape: [af + 0.15, as, Math.max(0, 0.85 - af - as)], tone: 'african', tint: pick(r, ['#ffffff', '#f6efe8']) };
    }
    default: {
      const a = r(), b = r() * (1 - a);
      return { shape: [a, b, 1 - a - b], tone: a > 0.5 ? 'african' : b > 0.4 ? 'asian' : 'caucasian', tint: pick(r, ['#ffffff', '#efe5db', '#f6eee6']) };
    }
  }
}

export interface RandomOptions {
  sex?: Sex;
  /** Minimum and maximum age (years). */
  ages?: [number, number];
  /** Looks (looksOf) already in view: the clothes are drawn again until they share none. */
  avoid?: ReadonlySet<string>;
}

/** Draw a resident of the city from the items the kit has. */
export function randomPerson(kit: KitJson, seed: number, o: RandomOptions = {}): PersonSpec {
  const r = rng(seed);
  const sexes = (Object.keys(kit.sexes) as Sex[]).filter((s) => !o.sex || s === o.sex);
  if (sexes.length === 0) throw new Error(`people kit has no ${o.sex ?? ''} body`);
  const sex = pick(r, sexes);
  const items = kit.sexes[sex]!.items;
  const of = (slot: Slot) => items.filter((i) => i.slot === slot);
  const has = (id: string) => items.some((i) => i.id === id);
  const [minAge, maxAge] = o.ages ?? [18, 82];
  const age = Math.round(minAge + (maxAge - minAge) * Math.pow(r(), 1.5));
  const bg = weighted(r, BACKGROUNDS);
  const look = looks(r, bg);
  const build = weighted(r, [['average', 0.45], ['heavy', 0.25], ['thin', 0.15], ['muscular', 0.15]] as const);
  const weight = build === 'heavy' ? 0.35 + r() * 0.6 : build === 'thin' ? -(0.3 + r() * 0.6) : (r() - 0.5) * 0.4 + (age > 45 ? 0.15 : 0);
  const muscle = build === 'muscular' ? 0.5 + r() * 0.5 : r() * 0.3;
  const band = age < 36 ? 'young' : age < 56 ? 'middle' : 'old';
  const skins = kit.skins.filter((s) => s.sex === sex);
  const skin = skins.find((s) => s.age === band && s.tone === look.tone) ?? skins.find((s) => s.tone === look.tone) ?? skins[0]!;
  const eyes = bg === 'white'
    ? weighted(r, [['brown', 3], ['brownlight', 2], ['blue', 2], ['green', 1], ['grey', 1], ['bluegreen', 1]])
    : weighted(r, [['brown', 8], ['brownlight', 3], ['green', 0.4], ['bluegreen', 0.2]]);
  const hair = hairColour(r, bg, age);

  let wear: WornItem[] = [];
  const add = (info: KitItemInfo | undefined, colour?: string) => {
    if (!info) return;
    wear.push(info.colour === 'tint' ? { id: info.id, colour: colour ?? (info.palette ? pick(r, info.palette) : '#808080') } : { id: info.id });
  };
  const byId = (id: string) => items.find((i) => i.id === id);
  // Hair: some men keep it short or shave it; afro textures go with African hair.
  const hairs = of('hair').filter((h) => h.id !== 'afro' || look.tone === 'african' || bg === 'mixed');
  const bald = sex === 'm' && r() < (age > 50 ? 0.3 : 0.06);
  if (!bald && hairs.length) add(pick(r, hairs), hair);
  add(pick(r, of('brows')), darken(hair, bg === 'white' ? 0.85 : 0.6));
  add(pick(r, of('lashes')), '#1a1410');
  add(of('eyes')[0]);

  // Clothes: a whole outfit, a dress, or a top and a bottom, each coloured from its palette;
  // drawn again while a person in view already wears the same (options.avoid).
  const suits = (i: KitItemInfo) => age <= (i.maxAge ?? Infinity);
  const outfits = of('outfit').filter(suits), dresses = of('dress').filter(suits), tops = of('top').filter(suits), bottoms = of('bottom').filter(suits);
  const face = wear;
  let formal = false;
  for (let attempt = 0; attempt < 12; attempt++) {
    wear = face.slice();
    const form = weighted(r, [
      ['outfit', outfits.length ? 0.32 : 0],
      ['dress', dresses.length ? 0.3 : 0],
      ['separates', tops.length && bottoms.length ? (sex === 'm' ? 0.68 : 0.4) : 0],
    ] as const);
    formal = false;
    if (form === 'outfit') {
      const o2 = pickItem(r, outfits);
      formal = /suit|office/.test(o2.id) && !/sport/.test(o2.id);
      add(o2);
    } else if (form === 'dress') add(pickItem(r, dresses));
    else {
      add(pickItem(r, tops));
      add(pickItem(r, bottoms));
    }
    if (!o.avoid?.size || !looksOf(kit, { sex, wear } as PersonSpec).some((k) => o.avoid!.has(k))) break;
  }
  const shoes = of('shoes');
  const formalShoes = shoes.filter((s) => ['oxfords', 'brogues', 'f-ankle-boots'].includes(s.id));
  add(formal && formalShoes.length ? pickItem(r, formalShoes) : pickItem(r, shoes));
  if (sex === 'm' && has('fedora') && r() < (age > 55 ? 0.12 : 0.03)) add(byId('fedora'));

  const heightSpread = sex === 'm' ? 0.04 : 0.035;
  const height = 1 + Math.max(-2, Math.min(2, gauss(r))) * heightSpread - (age > 65 ? 0.015 : 0);
  return { sex, age, weight, muscle, shape: look.shape, skin: skin.id, skinTint: look.tint, eyes, height, wear };
}

function gauss(r: () => number): number {
  return Math.sqrt(-2 * Math.log(Math.max(1e-9, r()))) * Math.cos(2 * Math.PI * r());
}

function darken(hex: string, k: number): string {
  const n = parseInt(hex.slice(1), 16);
  const c = (s: number) => Math.round(((n >> s) & 255) * k).toString(16).padStart(2, '0');
  return `#${c(16)}${c(8)}${c(0)}`;
}
