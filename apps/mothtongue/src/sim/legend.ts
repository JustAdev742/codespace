// What it is like to have it be true. Everything here is about her own body: how fast it goes, how much
// room it takes, what it does on wet stone. What it does to a town is in `town.ts`.

import type { Craft, Snip } from './firsthand.ts';
import { CRIES } from './cries.ts';
import { burden } from './load.ts';
import { scaleOf } from './sayings.ts';
import type { Answer } from './talk.ts';
import { PARTS, begin, partOf, type Detail, type Saying, type Size, type Tale, type ThingId, type Truth } from './tale.ts';
import type { CryId, Deed, Hero, PartId, Person, World } from './types.ts';

/** Everything that has been said of one hero, from the first bonfire on. The last hour of the game is made out of this. */
export interface Life {
  hero: number;
  tales: Tale[];
  /** Who she is in each place: the Sayings she has there, and what they call her. */
  known: { town: string; name: string | null; said: Saying[]; gaps: Tale['gaps'] }[];
  /** Who has met her, and what they showed her how to do. */
  firsthand: number[];
  craft: Craft[];
  /** What one or other of them has cut off her. Nobody will ever say any of it again. */
  cut: Snip[];
}
export const freshLife = (hero: number): Life => ({ hero, tales: [], known: [], firsthand: [], craft: [], cut: [] });

/** What she has of this, if she has it, and if it isn't out just now. */
export const has = (h: Hero, thing: ThingId): Saying | null => {
  const s = h.said.find((d) => d.thing === thing) ?? null;
  return s && s.part === 'back' && s.thing === 'fire' && h.damp > 0 ? null : s;
};
/** How much of it: about one, for the thing itself, and up from there. Nought if there isn't any. */
export const much = (h: Hero, thing: ThingId): number => {
  const s = has(h, thing);
  return s ? scaleOf(s.size) : 0;
};

/** What has slipped everybody's mind about her. There is no knowing that there was anything until there is something. */
export function gapsOf(world: World, h: Hero): readonly PartId[] {
  return h.said.length > 0 ? (world.country?.life.find((l) => l.hero === h.id)?.known.at(-1)?.gaps ?? []) : [];
}

/** How fast she goes, how quickly she gets there, and how quickly she can stop. */
export function gait(h: Hero): { run: number; go: number; stop: number } {
  const seven = much(h, 'strides');
  const heavy = h.cry?.id === 'giant' ? 0.86 : much(h, 'church') > 0 ? 0.9 : 1;
  // A field to a step is a fine thing until what you want is to be stood in front of a door.
  const b = burden(h);
  // Iron takes some starting. On ice there isn't any stopping. And nobody runs at a funeral, least of all in front.
  const [iron, ice] = [much(h, 'iron') > 0, h.grounded && much(h, 'frost') > 0];
  const pace = (much(h, 'dead') > 0 ? 0.74 : 1) * (much(h, 'pinch') > 0 ? 0.92 : 1);
  return { run: (1 + 0.62 * seven) * heavy * (iron ? 0.88 : 1) * pace * b.run, go: (seven > 0 ? 0.42 : 1) * (iron ? 0.4 : 1) * (ice ? 0.22 : 1) * b.go, stop: (seven > 0 ? 0.2 : 1) * (ice ? 0.09 : 1) };
}

// ---------------------------------------------------------------- what they saw in the field

export const MISTAKEN: Record<CryId, ThingId> = { fire: 'fire', wings: 'wings', horns: 'bull', giant: 'giant', arms: 'arms', crows: 'crows', iron: 'iron', ghost: 'ghost', water: 'river', twin: 'twin' };
/** What every one of them really was. */
export const REALLY: Record<string, string> = {
  bonfire: 'a bonfire', brazier: 'a brazier', moon: 'the moon', thorn: 'a thorn tree', lantern: 'a lantern on the ground', scythes: 'a rack of scythes', crows: 'some crows',
  antlers: 'some antlers over a door', oldgate: 'an old gate', mist: 'a bit of mist', ford: 'a puddle', somebody: 'somebody standing behind her', her: 'somebody else, a long time ago',
  goat: 'a goat', river: 'a river', back: 'he was lying on his back', asleep: 'he was asleep at the time', up: 'she got up when they had gone',
  boot: 'somebody’s left boot', ounce: 'a pie woman, and a pie', lamb: 'a lamb', under: 'she went round by the wall',
  aside: 'somebody was over by the wall, shouting', dark: 'somebody came in out of the dark and sat down',
  stood: 'she stood there and nobody could think of anything', scroll: 'she knocked it out of his hand', rolled: 'she was getting out of the way',
};
export const FIELD_NAME = 'the stubble field';
export const PASS_NAME = 'Carding Gap';

/** One or two of them is a flicker. Six of them, all shouting it, is as sure as anybody needs to be. */
const sureness = (believed: number): Size => (believed >= 6 ? 3 : believed >= 3 ? 2 : 1);

const from = (d: Deed): Truth => ({ deed: 'bonfire', prop: d.prop, place: FIELD_NAME, x: d.heroPos.x, z: d.heroPos.z, at: d.at, witness: d.witnessName, ...(d.shout ? { shout: d.shout } : {}) });
const detail = (thing: ThingId, size: Size, truth: Truth): Detail => ({ thing, part: partOf(thing), size, mood: 'plain', lent: null, touched: false, truth });

/**
 * The story as he will tell it: whatever he fell for himself, as big as the crowd made it. He only has the
 * one word for each part of her, so of two things in the same place he says the bigger.
 */
export function taleOfTheField(world: World, who: number, last: Person): Tale {
  const found: Detail[] = [];
  for (const d of world.record) {
    if (d.hero !== who || !last.spent.includes(d.cry)) continue;
    const thing = MISTAKEN[d.cry];
    const size = sureness(d.believed);
    const i = found.findIndex((f) => f.part === partOf(thing));
    if (i < 0) found.push(detail(thing, size, from(d)));
    else if ((found[i] as Detail).size < size) found[i] = detail(thing, size, from(d));
  }
  const h = world.heroes[who] as Hero;
  const here = (prop: string, witness: string): Truth => ({ deed: 'bonfire', prop, place: FIELD_NAME, x: h.pos.x, z: h.pos.z, at: world.t, witness });
  // Nobody comes back from a field at night and says that nothing happened.
  if (world.ending === 'dead') found.unshift(detail('dead', 3, here('up', last.name)));
  else if (world.ending === 'silent') found.unshift(detail('unseen', 2, here('asleep', last.name)));
  // There were two of them, and he only had eyes for one.
  else if (found.length === 0 && world.heroes.length > 1) found.push(detail('unseen', 2, here('aside', last.name)));
  else if (found.length === 0) found.push(detail('giant', 2, here('back', last.name)));
  const one = found.filter((d, i) => found.findIndex((e) => e.part === d.part) === i);
  // And one more thing, if there was one, and there is room for it. She did this one herself, and nobody was mistaken about it. They will be.
  const herald = world.people.find((p) => p.kind === 'herald' && p.knocks > 0);
  const did: readonly (Detail | null)[] = [
    herald ? detail('pinch', 1, here('scroll', herald.name)) : null,
    h.did.stood >= 2 ? detail('honest', 1, here('stood', last.name)) : null,
    h.did.rolled >= 8 ? detail('dance', 1, here('rolled', last.name)) : null,
  ];
  const more = one.length < 3 ? did.find((d) => d && !one.some((e) => e.part === d.part)) : null;
  if (more) one.push(more);
  return begin({ id: `${world.seed}:bonfire:${who}`, who, deed: 'bonfire', place: FIELD_NAME, carrier: last.name, details: one });
}

/** What a man at the back of a queue would say she had done about him: what it was like, how much of it, and what it was. */
const AT_THE_PASS: Record<Answer, readonly [ThingId, Size, string]> = {
  fought: ['grip', 3, 'boot'],
  insulted: ['church', 2, 'ounce'],
  brother: ['giant', 3, 'lantern'],
  kinder: ['gold', 2, 'lamb'],
  alone: ['unseen', 2, 'under'],
};
/** The story that comes down off the hill: what became of him, and whatever else any of them thought she was while she was up there. */
export function taleOfThePass(world: World, who: number, how: Answer, by: number): Tale {
  const h = world.heroes[who] as Hero;
  const found: Detail[] = [];
  if (who === by) {
    const [thing, size, prop] = AT_THE_PASS[how];
    // Somebody may have screamed it at the time, and then it was them that saw it.
    const first = world.record.find((d) => d.hero === who && d.prop === prop);
    found.push(detail(thing, size, first ? { ...from(first), deed: 'pass', place: PASS_NAME } : { deed: 'pass', prop, place: PASS_NAME, x: h.pos.x, z: h.pos.z, at: world.t, witness: 'Tup', shout: '' }));
  }
  for (const d of world.record) {
    const thing = MISTAKEN[d.cry];
    if (d.hero !== who || found.some((f) => f.part === partOf(thing))) continue;
    found.push(detail(thing, sureness(d.believed), { ...from(d), deed: 'pass', place: PASS_NAME }));
  }
  if (found.length === 0) found.push(detail('unseen', 2, { deed: 'pass', prop: 'aside', place: PASS_NAME, x: h.pos.x, z: h.pos.z, at: world.t, witness: 'Tup' }));
  return begin({ id: `${world.seed}:pass:${who}`, who, deed: 'pass', place: PASS_NAME, carrier: 'Tup', details: found });
}

/** Somebody who wasn't there at all. All anybody can say about them is that they have come in and sat down. */
export function taleOfTheDark(world: World, who: number): Tale {
  const h = world.heroes[who] as Hero;
  const truth: Truth = { deed: 'fire', prop: 'dark', place: 'the boatmen’s fire', x: h.pos.x, z: h.pos.z, at: world.t, witness: 'Marrow' };
  return begin({ id: `${world.seed}:dark:${who}`, who, deed: 'fire', place: 'the boatmen’s fire', carrier: 'Marrow', details: [detail('unseen', 1, truth)] });
}

/** The other true thing that ever happened to her: it was dusk, and the ferry tipped, and there was a goat. */
export function taleOfTheFerry(who = 0): Tale {
  const truth = (prop: string): Truth => ({ deed: 'ferry', prop, place: 'the ferry', x: -88, z: -70, at: 0, witness: 'the ferrywoman' });
  return begin({ id: `ferry:${who}`, who, deed: 'ferry', place: 'the ferry', carrier: 'the ferrywoman', details: [detail('goat', 2, truth('goat')), detail('river', 1, truth('river'))] });
}

/** Whatever is wanted, for looking at. */
export function taleOf(things: readonly { thing: ThingId; size?: Size; mood?: Detail['mood'] }[], who = 0): Tale {
  return begin({ id: `made:${who}`, who, deed: 'bonfire', place: FIELD_NAME, carrier: 'nobody', details: things.map((t, i) => ({ ...detail(t.thing, t.size ?? 2, { deed: 'bonfire', prop: 'bonfire', place: FIELD_NAME, x: 0, z: 0, at: i, witness: 'nobody' }), mood: t.mood ?? 'plain' })) });
}

export const partsInOrder = PARTS;
export const partOfCry = (c: CryId): string => CRIES[c].part;
