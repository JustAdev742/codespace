import type { Job, Made } from '../sculpt/jobs.ts';
import { THINGS, type ThingName } from '../sculpt/things.ts';
import { isPuppet, sculptAll } from '../sculpt/workshop.ts';
import type { Cast } from './show.ts';

export const JOBS: Job[] = [{ kind: 'hero' }, ...Array.from({ length: 13 }, (_, id): Job => ({ kind: 'folk', id })), ...THINGS.map((name): Job => ({ kind: 'thing', name }))];

/** Sculpts everybody and everything. Calls back as each one is finished. */
export async function makeCast(done: (n: number, of: number) => void = () => undefined): Promise<Cast> {
  let n = 0;
  const made = await sculptAll(JOBS, () => done(++n, JOBS.length));
  const puppets = made.filter(isPuppet);
  const things = Object.fromEntries(THINGS.map((name, i) => [name, made[14 + i]])) as Record<ThingName, Made>;
  return { hero: puppets[0] as Cast['hero'], folk: puppets.slice(1), things };
}
