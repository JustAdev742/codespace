import type { Job, Made, Puppet } from '../sculpt/jobs.ts';
import { FAR, NEAR, type ThingName } from '../sculpt/things.ts';
import { isPuppet, sculptAll } from '../sculpt/workshop.ts';
import { SOUL_KEYS, type SoulKey } from '../sim/souls.ts';
import type { Cast } from './show.ts';

const JOBS: Job[] = [{ kind: 'hero' }, ...Array.from({ length: 13 }, (_, id): Job => ({ kind: 'folk', id })), ...NEAR.map((name): Job => ({ kind: 'thing', name }))];

type Things = Partial<Record<ThingName, Made>>;

/** Sculpts everybody and everything in the field. Calls back as each one is finished. */
export async function makeCast(done: (n: number, of: number) => void = () => undefined): Promise<Cast> {
  let n = 0;
  const made = await sculptAll(JOBS, () => done(++n, JOBS.length));
  const puppets = made.filter(isPuppet);
  const things: Things = Object.fromEntries(NEAR.map((name, i) => [name, made[14 + i]]));
  return { hero: puppets[0] as Cast['hero'], folk: puppets.slice(1), things: things as Cast['things'] };
}

/** Everything on the other side of the field gate. */
export interface Country {
  things: Record<ThingName, Made>;
  souls: readonly (readonly [SoulKey, Puppet])[];
}

/** And everybody down the road, by fewer hands, while somebody is busy in the field. */
export async function makeCountry(cast: Cast, most = 6): Promise<Country> {
  const jobs: Job[] = [...FAR.map((name): Job => ({ kind: 'thing', name })), ...SOUL_KEYS.map((key): Job => ({ kind: 'soul', key }))];
  const made = await sculptAll(jobs, undefined, most);
  const things: Things = { ...cast.things };
  FAR.forEach((name, i) => (things[name] = made[i] as Made));
  return { things: things as Country['things'], souls: SOUL_KEYS.map((k, i) => [k, made[FAR.length + i] as Puppet] as const) };
}
