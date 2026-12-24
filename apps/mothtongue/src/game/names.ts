import { HERALD, RECRUITS } from '../sim/folk.ts';
import { soulName } from '../sim/souls.ts';
import { THE_INN } from '../sim/town.ts';

/** What to put next to what somebody says, for anybody who can't see who said it. */
export const nameOf = (id: number): string => (id < 0 ? 'Her' : id === THE_INN ? 'The inn' : ([...RECRUITS, HERALD][id]?.name ?? soulName(id) ?? ''));
