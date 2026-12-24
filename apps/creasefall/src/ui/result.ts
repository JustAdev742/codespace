import { DT, SKILLS, WEAPONS } from '../config/balance.ts';
import type { WeaponId } from '../config/balance.ts';
import { DEG, wrapAngle } from '../core/math.ts';
import type { Records } from '../game/settings.ts';
import type { LookItem } from '../looks/looks.ts';
import type { Fighter } from '../sim/fighter.ts';
import type { MatchMode } from '../sim/matchMode.ts';
import type { Sim } from '../sim/sim.ts';
import type { Ending } from '../replay/show.ts';
import type { ReplayText } from './replaySheet.ts';

type Fact = readonly [string, string];

const CAUSE: Record<string, string> = { fall: 'A long fall', ink: 'The ink', fire: 'Your own fire' };
/** The same three, when somebody else brought them about. */
const DOING: Record<string, string> = { fall: 'A shove off a ledge', ink: 'A shove into the ink', fire: 'Fire' };

/** Who it was, with what, and from where. */
export function lastWords(sim: Sim, f: Fighter): { who: string; facts: Fact[] } {
  const r = f.report;
  if (!r) return { who: 'The ink', facts: [] };
  const self = r.by === f.id, by = sim.fighters[r.by]!, weapon = r.cause in WEAPONS ? WEAPONS[r.cause as WeaponId] : null, facts: Fact[] = [];
  if (weapon) facts.push(['With', weapon.name + (r.headshot ? ', to the head' : '')]); else if (!self) facts.push(['With', DOING[r.cause] ?? r.cause]);
  if (!self) {
    const side = wrapAngle(r.bearing - f.yaw) / DEG;
    facts.push(['From', `${Math.abs(side) < 35 ? 'in front' : Math.abs(side) > 145 ? 'behind' : side > 0 ? 'your left' : 'your right'}, ${Math.max(1, Math.round(r.distance))} m away`]);
    // A fire or a shot in the air goes on when whoever sent it is already gone.
    facts.push(['They had left', r.left.health > 0 ? `${Math.ceil(r.left.health)} health, ${Math.ceil(r.left.laminate)} laminate` : 'Nothing. They went down first']);
  }
  return { who: self ? (weapon ? 'Your own shot' : CAUSE[r.cause] ?? r.cause) : by.name, facts };
}

export interface Result { won: boolean; place: number; of: number; who: string; facts: Fact[]; stats: Fact[]; bests: string[]; skill: string; replay?: boolean; /** Looks earned in this match, and the goals nearest to done. */ stamps: LookItem[]; next: LookItem[] }

export const ordinal = (n: number): string => `${n}${n % 100 >= 11 && n % 100 <= 13 ? 'th' : ['th', 'st', 'nd', 'rd'][n % 10] ?? 'th'}`;
export const minutes = (s: number): string => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`;

/** Sums up a match and enters it into the records. */
export function resultOf(match: MatchMode, sim: Sim, records: Records, took: string | null = null): Result {
  const f = match.player, t = f.tally, won = match.winner === f.id, place = won ? 1 : Math.max(1, t.place), bests: string[] = [];
  records.matches++;
  if (won) records.wins++;
  if (records.matches > 1) {
    if (records.best === 0 || place < records.best) bests.push('Your best place yet');
    if (t.defeats > records.defeats) bests.push('Most defeats yet');
  }
  records.best = records.best === 0 ? place : Math.min(records.best, place);
  records.defeats = Math.max(records.defeats, t.defeats);
  const { who, facts } = lastWords(sim, f);
  if (took) facts.splice(1, 0, ['It took', took]);
  return {
    won, place, of: match.field.length, who, facts, bests, stamps: [], next: [], skill: SKILLS[match.options.difficulty].name,
    stats: [
      ['Others unfolded', String(t.defeats)], ['Damage dealt', String(Math.round(t.dealt))],
      ['Shots that hit', t.shots > 0 ? `${Math.min(100, Math.round((t.hits / t.shots) * 100))}%` : 'None fired'],
      ['Pieces folded', String(t.folded)], ['Envelopes opened', String(t.opened)], ['Time', minutes((t.outAt || sim.tick) * DT)],
    ],
  };
}

/** What stands on the sheet under a replay: of your own ending, or of the last one you brought about. */
export function replayText(sim: Sim, you: Fighter, e: Ending): ReplayText {
  if (e.target !== you.id) {
    const who = sim.fighters[e.target]!.name, w = e.cause in WEAPONS ? WEAPONS[e.cause as WeaponId].name : (DOING[e.cause] ?? e.cause);
    return { title: `You unfolded ${who}`, how: w, target: who, by: 'You', sides: { theirs: 'See your side', mine: 'See their side' } };
  }
  const { who, facts } = lastWords(sim, you), say = (k: string): string | undefined => facts.find((f) => f[0] === k)?.[1];
  const from = say('From');
  return {
    title: `Unfolded by ${who.replace(/^(Your|The|A) /, (m) => m.toLowerCase())}`, how: [say('With'), from ? `from ${from.replace('in front', 'the front')}` : null].filter(Boolean).join(' '),
    target: 'You', by: who, sides: { theirs: 'See their side', mine: 'See your side' },
  };
}
