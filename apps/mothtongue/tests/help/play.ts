import { bonfire } from '../../src/sim/bonfire.ts';
import { percept } from '../../src/sim/percept.ts';
import { step } from '../../src/sim/step.ts';
import { DT, type Ending, type Hero, type Intent, type SimEvent, type World } from '../../src/sim/types.ts';
import { Tester, type Attempt, type Skill } from '../../src/player/tester.ts';

export const still = (view = 0): Intent => ({ mx: 0, my: 0, view, jump: false, dodge: false, strike: false, ring: false, glimpse: false });

/** Runs the world for some seconds, and collects everything that happened. */
export function run(w: World, seconds: number, hands: (t: number) => Partial<Intent> = () => ({})): SimEvent[] {
  const out: SimEvent[] = [];
  const h = w.heroes[0] as Hero;
  for (let i = 0; i < Math.round(seconds / DT); i++) {
    step(w, [{ ...still(h.view), ...hands(i * DT) }]);
    out.push(...w.events);
    w.events.length = 0;
  }
  return out;
}

/** Everybody stands about and nobody hits anybody, so that one rule can be looked at by itself. */
export function calm(w: World): World {
  w.nextBlow = Infinity;
  w.wind.next = Infinity;
  return w;
}

export interface Fight {
  seconds: number;
  cries: number;
  ending: Ending | null;
  attempts: Attempt[];
  heraldAfter: number | null;
}

export function fight(seed: number, skill: Skill, mercy = true): Fight {
  const w = bonfire(seed);
  const h = w.heroes[0] as Hero;
  const who = new Tester(seed, skill, h.yaw, mercy);
  let steps = 0;
  let done = 0;
  let heraldAfter: number | null = null;
  while (w.phase !== 'over' && steps < 60 * 200) {
    step(w, [who.play(percept(w, h), DT)]);
    steps++;
    for (const e of w.events) {
      if (e.type === 'beaten') done = steps * DT;
      if (e.type === 'herald' && e.act === 'enter') heraldAfter = w.cries;
    }
    w.events.length = 0;
  }
  return { seconds: done || steps * DT, cries: w.cries, ending: w.ending, attempts: who.attempts, heraldAfter };
}

/** What the brief asks of the bonfire, for one kind of player. */
export function judge(skill: Skill, fights: number): { kept: number; tried: number; inTime: number; inCries: number; all: Fight[] } {
  const all = Array.from({ length: fights }, (_, i) => fight(1000 + i, skill));
  const attempts = all.flatMap((f) => f.attempts);
  return {
    kept: attempts.filter((a) => a.got === a.promised).length,
    tried: attempts.length,
    inTime: all.filter((f) => f.seconds >= 50 && f.seconds <= 90).length / fights,
    inCries: all.filter((f) => f.cries >= 2 && f.cries <= 4).length / fights,
    all,
  };
}
