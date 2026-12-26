// Straight to a later part of an evening, for looking at it, and for trying things out. Nothing in here is
// anything that couldn't have happened by itself, given an hour and a bit of luck.

import { FIRST_NIGHT, arriveAtFire, campNight, carryToFire, type Before } from './camp.ts';
import { comesAfter, evening } from './country.ts';
import { CRIES } from './cries.ts';
import { glimpse } from './glimpse.ts';
import { rout, standing } from './harm.ts';
import { eyeOf, spotsFor } from './knots.ts';
import { taleOf, taleOfTheField, taleOfTheFerry, taleOfThePass, type Life } from './legend.ts';
import { nameFor } from './sayings.ts';
import { clear } from './solids.ts';
import { STOPS, habitOf, idOf, storyOf, tellerBy, type AnyKey } from './souls.ts';
import { idle, step } from './step.ts';
import { arrive, passOn, tell, type Mood, type Size, type Tale, type ThingId } from './tale.ts';
import type { Answer } from './talk.ts';
import { arriveWith } from './town.ts';
import type { CryId, Deed, Hero, Intent, Person, Prop, World } from './types.ts';
import { treadY, inTown } from './valley.ts';
import type { Vec3 } from './vec.ts';

const PROP: Record<CryId, string> = { fire: 'bonfire', wings: 'moon', horns: 'thorn', giant: 'lantern', arms: 'scythes', crows: 'crows', iron: 'oldgate', ghost: 'mist', water: 'ford', twin: 'somebody' };

/** What each of them generally began as, and who was there: for anybody who only wants to look at one. */
const WAS: Record<ThingId, readonly [deed: string, prop: string, place: string, witness: string]> = (() => {
  const field = (prop: string, who: string): readonly [string, string, string, string] => ['bonfire', prop, 'the stubble field', who];
  const pass = (prop: string, who = 'Tup'): readonly [string, string, string, string] => ['pass', prop, 'Carding Gap', who];
  const ferry = (prop: string): readonly [string, string, string, string] => ['ferry', prop, 'the ferry', 'the ferrywoman'];
  return {
    goat: ferry('goat'), bull: ferry('goat'), king: ferry('goat'), twin: pass('somebody', 'Nan Thrupp'), turnip: pass('somebody', 'Hob'), honest: field('stood', 'Sorrel'),
    arms: field('scythes', 'Ansel'), grip: pass('boot'), hot: pass('boot'), green: field('scythes', 'Tobit'), gold: pass('lamb'), pinch: field('scroll', 'the Herald'),
    fire: field('bonfire', 'Corporal Maud'), wings: field('moon', 'Nob'), church: pass('ounce'), iron: pass('oldgate', 'Big Bram'), tail: pass('oldgate', 'Jessop'), rain: pass('oldgate', 'Old Dunstan'),
    river: ferry('river'), strides: ferry('river'), hooves: ferry('river'), ghost: pass('mist', 'Wilf'), frost: pass('mist', 'Perkin'), dance: field('rolled', 'Hob'),
    giant: field('lantern', 'Old Dunstan'), crows: field('crows', 'Jessop'), unseen: ['fire', 'dark', 'the boatmen’s fire', 'Marrow'], dead: field('up', 'Wilf'), night: field('up', 'Wilf'), wolf: field('up', 'Wilf'),
  };
})();
/** Somebody that all of this has been said of, in a town, one way or another. */
export function lifeWith(said: string, hero = 0, from: AnyKey | null = null): Life {
  // Nobody ever says more than three things in one go.
  const all_ = said.split(',').filter(Boolean);
  const tales: Tale[] = [all_.slice(0, 3), all_.slice(3, 6)].filter((l) => l.length > 0).flatMap((l) => {
    const made = taleFrom(l.join(','));
    return made.details.map((d) => {
      const [deed, prop, place, witness] = WAS[d.thing];
      // Unless it was out of somebody else's story to begin with.
      const truth = (from ? storyOf(from) : undefined)?.find((l) => l.thing === d.thing)?.truth ?? { deed, prop, place, x: 0, z: 0, at: 0, witness };
      return { ...structuredClone(made), id: `made:${hero}:${d.part}`, who: hero, deed: deed as Tale['deed'], place, first: [{ ...d, truth }], details: [{ ...d, truth }] };
    });
  });
  const all = tales.flatMap((t) => arrive(t, 'Low Carding'));
  return { hero, tales, known: [{ town: 'Low Carding', name: nameFor(all), said: all, gaps: [] }], firsthand: [idOf('lovage')], craft: [], cut: [] };
}

const wait = (w: World, seconds: number, hands: (h: Hero) => Partial<Intent> | null = () => ({})): void => {
  const h = w.heroes[0] as Hero;
  for (let i = 0; i < Math.round(seconds * 60); i++) {
    const now = hands(h);
    if (now === null) break;
    step(w, [{ ...idle(h.view), ...now }]);
    w.events.length = 0;
  }
};

/** Where she would have had to be standing to be taken for it, and which of them would have done the taking. */
function posed(w: World, prop: Prop, not: ReadonlySet<number>): { who: Person; pos: Vec3; eye: Vec3 } | null {
  let best: { who: Person; pos: Vec3; eye: Vec3 } | null = null;
  let most = 0;
  for (const who of w.people) {
    const eye = eyeOf(who);
    if (who.kind !== 'recruit' || not.has(who.id)) continue;
    for (const pos of spotsFor(w, eye, prop)) {
      const slack = clear(w, pos.x, pos.z, pos.y, 0.42) ? (glimpse(eye, pos, w).find((s) => s.prop === prop.id)?.slack ?? 0) : 0;
      if (slack > most) [best, most] = [{ who, pos, eye }, slack];
    }
  }
  return best;
}

/** A night that has already been won: these Cries, each believed by so many, and one man left who fell for all of them. */
export function won(seed: number, cries: readonly (readonly [CryId, number])[], w = evening(seed)): World {
  w.nextBlow = Infinity;
  w.wind.next = Infinity;
  const h = w.heroes[0] as Hero;
  const stood = new Set<number>();
  const poses = cries.map(([cry]) => {
    const p = posed(w, w.props.find((q) => q.id === PROP[cry]) as Prop, stood);
    if (p) stood.add(p.who.id);
    return p;
  });
  for (const p of w.people) rout(w, p, h);
  wait(w, 3);
  const last = standing(w)[0] as Person;
  cries.forEach(([cry, believed], i) => {
    const { who, pos, eye } = poses[i] ?? { who: w.people[(seed + i) % 12] as Person, pos: h.pos, eye: eyeOf(last) };
    last.spent.push(cry);
    w.record.push({ at: w.t + i, hero: i % w.heroes.length, cry, part: CRIES[cry].part, prop: PROP[cry], witness: who.id, witnessName: who.name, heroPos: { ...pos }, eye: { ...eye }, believed, routed: 1 } satisfies Deed);
  });
  h.pos.x = last.pos.x + 2;
  h.pos.z = last.pos.z;
  last.nerve = 0;
  return w;
}

/** And he has been told to go and tell them. */
export function released(seed: number, cries: readonly (readonly [CryId, number])[]): World {
  const w = won(seed, cries);
  let n = 0;
  wait(w, 9, () => (w.phase === 'after' ? null : { ring: n++ % 90 < 4 }));
  return w;
}

/** What she did about him on top of the hill, as they had it round the fire on the other side. */
export const downTheHill = (how: Answer, by: readonly AnyKey[], w = evening(3)): Tale =>
  passOn(taleOfThePass(w, 0, how, 0), by.map((id) => ({ id, habit: habitOf(id), fire: true })));

/** A night with company, as far as the men. */
export function menHere(seed: number, before: Before = FIRST_NIGHT, heroes = 1): World {
  const w = campNight(seed, before, heroes);
  let n = 0;
  for (let i = 0; i < 9000 && w.phase === 'camp'; i++) {
    step(w, w.heroes.map((h) => ({ ...idle(h.view), jump: n++ % 40 < 4 })));
    w.events.length = 0;
  }
  return w;
}
/** And as far as the fire, with everything that happened in between having happened. */
export function atTheFire(seed: number, cries: readonly (readonly [CryId, number])[], before: Before = FIRST_NIGHT, heroes = 1, end: World['ending'] = 'told'): World {
  const w = won(seed, cries, menHere(seed, before, heroes));
  w.ending = end;
  if (w.pell) w.pell.practice += Math.min(3, cries.length);
  carryToFire(w, standing(w)[0] as Person);
  return arriveAtFire(w);
}

/** `fire:3:sour,river` : what there is to say about her, how much of it, and how it is meant. */
export function taleFrom(q: string): Tale {
  return taleOf(
    q.split(',').filter(Boolean).map((s) => {
      const [thing, size, mood] = s.split(':');
      return { thing: thing as ThingId, ...(size ? { size: Number(size) as Size } : {}), ...(mood ? { mood: mood as Mood } : {}) };
    }),
  );
}

/**
 * `at=road&cries=fire:7,wings:4`, `at=gate&said=bull:3:sweet,river`, `at=gate&deed=ferry&by=marrow,tib,comfit`,
 * or `at=gate&cries=fire:7,wings:4&by=comfit,tib`. With `at=town` it has all been said, and she is standing in the square.
 * `end=silent` if she never said a word to him; `end=dead` if she was the one who ended up on her back; and `end=plain` if
 * he hadn't fallen for any of it. `met=lovage` if she has had her breakfast there before, once or `mornings=2` times.
 */
export function openAt(q: URLSearchParams, past: World['past'] = []): World | null {
  const seed = Number(q.get('seed') ?? 3);
  const at = q.get('at');
  const cries = (q.get('cries') ?? 'fire:7,wings:4').split(',').map((s) => {
    const [id, n] = s.split(':');
    return [id as CryId, Number(n ?? 4)] as const;
  });
  if (at === 'camp' || at === 'men' || at === 'fire') {
    const before: Before = { night: Number(q.get('night') ?? 0), practice: Number(q.get('practice') ?? 0), knows: Number(q.get('knows') ?? 0), was: (q.get('was') ?? 'goat') as ThingId, two: q.has('two') };
    const heroes = q.has('two') ? 2 : 1;
    if (at === 'camp') return campNight(seed, before, heroes);
    if (at === 'men') return menHere(seed, before, heroes);
    return atTheFire(seed, q.has('cries') ? cries : [['fire', 7], ['wings', 4]], before, heroes, (q.get('end') ?? 'told') as World['ending']);
  }
  if (at === 'road') return released(seed, cries);
  if (at !== 'gate' && at !== 'town') return null;
  const w = q.has('cries') ? won(seed, cries) : evening(seed);
  comesAfter(w, past);
  const end = q.get('end');
  if (end === 'silent' || end === 'dead') w.ending = end;
  if (end === 'plain') for (const p of w.people) p.spent.length = 0;
  let tale = q.has('cries') ? taleOfTheField(w, 0, standing(w)[0] as Person) : q.get('deed') === 'ferry' ? taleOfTheFerry() : taleFrom(q.get('said') ?? 'fire:3');
  for (const key of (q.get('by') ?? '').split(',').filter(Boolean)) {
    const s = STOPS.find((k) => k.key === key);
    if (s) tale = tell(tale, tellerBy(s, w));
  }
  // Somebody else has had more than one breakfast there.
  if (q.get('met') === 'lovage' && w.country) {
    const been = taleOfTheFerry();
    const life = w.country.life[0] as Life;
    life.tales = [been];
    life.firsthand = [idOf('lovage')];
    const said = arrive(been, 'Slubwater');
    for (let i = Number(q.get('mornings') ?? 1); i > 0; i--) life.known.push({ town: 'Slubwater', name: nameFor(said), said, gaps: [] });
  }
  // They all have to have been somewhere.
  wait(w, 0.1);
  arriveWith(w, tale);
  return at === 'town' ? toldInTown(w) : w;
}

/** In through the arch, and all the way through it, to where she is let go. */
export function toldInTown(w: World): World {
  const h = w.heroes[0] as Hero;
  const p = inTown(0, 5.9);
  h.pos = { x: p.x, y: treadY(p.x, p.z), z: p.z };
  wait(w, 40, () => (w.phase === 'town' ? null : {}));
  return w;
}
