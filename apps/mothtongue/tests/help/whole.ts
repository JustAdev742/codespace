// One whole life, from the yard to the bell, in the order the game goes through it, by somebody who never stops to look
// at anything. There are no pictures and no menus: only what happens, one thing after another.

import { Head } from '../../src/player/head.ts';
import type { SKILLS } from '../../src/player/tester.ts';
import type { Errands } from '../../src/player/villager.ts';
import type { Wants } from '../../src/sim/reckon.ts';
import { bonfire } from '../../src/sim/bonfire.ts';
import { duskRoad } from '../../src/sim/country.ts';
import { beginAtHome } from '../../src/sim/first.ts';
import { pressed } from '../../src/sim/linen.ts';
import { afterwards, onward, remember, soFar, tonight, unheardOf, whereNext, type Nights } from '../../src/sim/nights.ts';
import type { Past } from '../../src/sim/past.ts';
import { step } from '../../src/sim/step.ts';
import type { SimEvent, World } from '../../src/sim/types.ts';
import { NAMES } from '../../src/sim/words/names.ts';

class Somebody extends Head {
  play(w: World, dt: number): ReturnType<Head['think']> {
    return this.think(w, dt);
  }
}

export interface Whole {
  /** Each part of it, how long it took, and how it ended. */
  parts: { name: string; secs: number; how: string }[];
  /** All there was to remember of it. */
  so: Nights;
  /** The last thing that happened. */
  last: SimEvent | null;
  /** Every time the thread was got out for somebody who knew the way, and what it was for. */
  shown: string[];
}

export function wholeLife(o: { seed: number; home: number; puts?: number; skill?: keyof typeof SKILLS; manner?: Errands; wants?: Wants; past?: readonly Past[]; hears?: (e: SimEvent, where: string, w: World) => void }): Whole {
  const { seed, home, puts = home, skill = 'steady', manner = 'helpful' } = o;
  const past = o.past ?? [];
  let so: Nights = { ...unheardOf(seed), home, ...(past.length ? { past } : {}) };
  const parts: Whole['parts'] = [];
  let last: SimEvent | null = null;
  const shown: string[] = [];
  const until = (name: string, w: World, over: (w: World, e: readonly SimEvent[]) => string | null): string => {
    const who = new Somebody(seed, skill, w.heroes[0]!.view, true, manner);
    if (o.wants) who.back(o.wants);
    let out = false;
    for (let i = 0; i < 1200 * 60; i++) {
      step(w, [who.play(w, 1 / 60)]);
      if (w.lead.way && !out) shown.push(`${name}: ${w.lead.what}`);
      out = w.lead.way !== null;
      const all = [...w.events];
      w.events.length = 0;
      for (const e of all) {
        o.hears?.(e, name, w);
        last = e;
      }
      const how = over(w, all);
      if (how !== null) {
        parts.push({ name, secs: i / 60, how });
        return how;
      }
    }
    const h = w.heroes[0]!;
    throw new Error(`${name} never ended: ${w.phase}, ${h.state} at ${h.pos.x.toFixed(1)}, ${h.pos.z.toFixed(1)}`);
  };
  const ends = (_: World, all: readonly SimEvent[]): string | null => (all.some((e) => e.type === 'end') ? 'end' : null);

  until('home', beginAtHome(bonfire(seed), NAMES[home] as string, past), (w) => (w.first?.part === 'away' ? 'away' : null));
  const dusk = duskRoad(seed);
  remember(dusk, so);
  until('dusk', dusk, ends);
  so = { ...so, ...afterwards(dusk, so, seed + 1) };
  while (whereNext(so) !== 'city') {
    const w = tonight(so);
    until(whereNext(so), w, ends);
    so = { ...so, ...afterwards(w, so, so.seed + 1) };
  }
  let w = tonight(so);
  for (let i = 0; i < 30; i++) {
    const go = until(w.cost!.scene, w, (w, all) => {
      for (const e of all)
        if (e.type === 'cost' && e.act === 'go') {
          if (e.part !== 'clay') return e.part as string;
          pressed(w, puts);
        }
      return null;
    });
    so = soFar(w, so);
    if (go === 'over') return { parts, so, last, shown };
    w = onward(so, 1, ['road', 'dusk', 'chair', 'linen'].includes(go) ? null : go);
  }
  throw new Error('It goes on for ever.');
}
