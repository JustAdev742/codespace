import { lent, whole } from '../render/freight.ts';
import type { Job, Made, Puppet } from '../sculpt/jobs.ts';
import { BORROWED, CITY, FAR, HOME, NEAR, UPHILL, type ThingName } from '../sculpt/things.ts';
import { isPuppet, sculptAhead, sculptAll } from '../sculpt/workshop.ts';
import { FURTHER_ON, HILL_KEYS, HOME_KEYS, SOUL_KEYS, STRAY_KEYS, type AnyKey } from '../sim/souls.ts';
import type { Cast } from './show.ts';

/** Which of the two of them it is: whoever was first, or whoever has had to come after her. They take it in turns. */
export type Which = 0 | 1;
const HER: readonly Job[] = [{ kind: 'hero' }, { kind: 'heir' }];
const REST: Job[] = [...Array.from({ length: 13 }, (_, id): Job => ({ kind: 'folk', id })), ...NEAR.map((name): Job => ({ kind: 'thing', name }))];

type Things = Partial<Record<ThingName, Made>>;
/** And whatever each place has in it that is in some other place as well. */
const WOODS: readonly ThingName[] = ['barrel', 'tree0', 'tree1', 'tree2', 'wall0', 'wall1', 'wall2'];
const ALSO = {
  home: [...WOODS, 'gate'],
  town: ['barrel', 'hay', 'scarecrow'],
  hill: [...WOODS, 'brazier', 'handcart', 'hearthring', 'lantern', 'log', 'rack', 'sheep', 'stone', 'well'],
  city: ['barrel', 'candle', 'handcart', 'lowhouse', 'stool', 'trough'],
} as const satisfies Record<string, readonly ThingName[]>;

/** Sculpts everybody and everything in the field. Calls back as each one is finished. */
export async function makeCast(done: (n: number, of: number) => void = () => undefined, most = 6, as: Which = 0): Promise<Cast> {
  let n = 0;
  const jobs = [HER[as] as Job, ...REST];
  const made = await sculptAll(jobs, () => done(++n, jobs.length), most);
  const puppets = made.filter(isPuppet);
  const things: Things = Object.fromEntries(NEAR.map((name, i) => [name, made[14 + i]]));
  return { as, hero: puppets[0] as Cast['hero'], folk: puppets.slice(1), things: things as Cast['things'] };
}

/** Everything there is somewhere, and everybody in it. */
export interface Country {
  things: Record<ThingName, Made>;
  souls: readonly (readonly [AnyKey, Puppet])[];
  /** What there is of that that is nobody else's, for whoever puts it all up to throw away afterwards. */
  own: readonly (readonly [ThingName, Made])[];
}

async function make(cast: Cast, names: readonly ThingName[], keys: readonly AnyKey[], most: number, done: (n: number, of: number) => void, have: Country | null): Promise<Country> {
  const things: Things = { ...cast.things, ...have?.things };
  const known = new Map(have?.souls);
  // Somebody may have finished with one already, and thrown it away.
  const has = (n: ThingName): boolean => !!things[n] && whole(things[n]);
  const wanted = names.filter((n) => !has(n));
  for (const n of names) if (has(n)) things[n] = lent(things[n] as Made);
  const who = keys.filter((k) => !known.has(k));
  const jobs: Job[] = [...who.map((key): Job => ({ kind: 'soul', key })), ...wanted.map((name): Job => ({ kind: 'thing', name }))];
  let n = 0;
  const made = await sculptAll(jobs, () => done(++n, jobs.length), most);
  who.forEach((k, i) => known.set(k, made[i] as Puppet));
  wanted.forEach((name, i) => (things[name] = made[who.length + i] as Made));
  return { things: things as Country['things'], souls: keys.map((k) => [k, known.get(k) as Puppet] as const), own: names.map((n) => [n, things[n] as Made] as const) };
}
const quietly = (): void => undefined;
/** Has it all made, and puts it by for when there is room for it. */
const putBy = (names: readonly ThingName[], keys: readonly AnyKey[], most: number): Promise<void> => sculptAhead([...keys.map((key): Job => ({ kind: 'soul', key })), ...names.map((name): Job => ({ kind: 'thing', name }))], most);

/** Everything on the other side of the field gate, and everybody down the road, by fewer hands, while somebody is busy in the field. */
export const makeCountry = (cast: Cast, most = 6, have: Country | null = null): Promise<Country> => make(cast, [...FAR, ...ALSO.town], [...SOUL_KEYS, ...STRAY_KEYS], most, quietly, have);

/** Whichever of them nobody is being just now, for when there has to be a likeness made of her. */
export const makeHer = async (as: Which, most = 6): Promise<Cast['hero']> => (await sculptAll([HER[as] as Job], undefined, most))[0] as Cast['hero'];

/** Somebody else being her. */
export const makePlayer = async (most = 6): Promise<Cast['hero']> => (await sculptAll([{ kind: 'player' }], undefined, most))[0] as Cast['hero'];
/** Somebody else who can't say it for themselves, for whenever there are two of you. */
export const makeFriend = async (most = 6): Promise<Cast['hero']> => (await sculptAll([{ kind: 'friend' }], undefined, most))[0] as Cast['hero'];

const ON_IT = HILL_KEYS.filter((k) => !FURTHER_ON.includes(k));
/** What there is up the drove road, and who is on it. */
export const makeUphill = (cast: Cast, most = 6, have: Country | null = null): Promise<Country> => make(cast, [...UPHILL, ...ALSO.hill], ON_IT, most, quietly, have);
export const uphillBy = (most: number): Promise<void> => putBy(UPHILL, ON_IT, most);

/** And what there is at the far end of it. */
export const makeFurther = (cast: Cast, most = 6, have: Country | null = null): Promise<Country> => make(cast, [...CITY, ...ALSO.city], FURTHER_ON, most, quietly, have);
export const furtherBy = (most: number): Promise<void> => putBy(CITY, FURTHER_ON, most);

/** The village, and whoever has the ferry. */
export const makeHome = (cast: Cast, most = 6, done: (n: number, of: number) => void = quietly): Promise<Country> => make(cast, [...HOME, ...BORROWED, ...ALSO.home], [...HOME_KEYS, 'sculley', 'marrow'], most, done, null);
