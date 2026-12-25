// The last evening, played by somebody else as far as the beginning of any part of it, for looking at, for trying
// things out, and for whoever stopped half way and wants to go on. Nothing in it is anything that couldn't have
// happened by itself: it is played, from the beginning, by the same test player as always.

import type { Fair } from '../sim/fair.ts';
import { Fairgoer, GOING } from './fairgoer.ts';
import { bonfire } from '../sim/bonfire.ts';
import { beginAtHome, type First, type Part } from '../sim/first.ts';
import { step } from '../sim/step.ts';
import type { World } from '../sim/types.ts';
import { soul } from '../sim/country.ts';
import { sitsDown } from '../sim/drove.ts';
import { LEAST, theGap } from '../sim/gap.ts';
import { taleOfTheFerry } from '../sim/legend.ts';
import { HOME } from '../sim/souls.ts';
import { beside } from '../sim/valley.ts';
import { idle } from '../sim/step.ts';
import type { Saying, Tale } from '../sim/tale.ts';
import { Hiker, type Errand } from './hiker.ts';
import { Villager, type Errands } from './villager.ts';

export function ahead(to: Part, home: string, seed = 3, errands: Errands = 'helpful', secs = 0): World {
  const w = beginAtHome(bonfire(seed), home);
  const f = w.first as First;
  const mind = new Villager(errands);
  for (let i = 0; i < 60 * 600 && !(f.part === to && f.t >= secs); i++) {
    step(w, [mind.play(w)]);
    w.events.length = 0;
  }
  return w;
}

/** The evening over the top, with so much of it done already: whatever somebody had made up her mind to do up there, and so many seconds of doing it. */
export function overTheTop(seed: number, errands: readonly Errand[], secs = 0, said: readonly Saying[] = [], heroes = 1): World {
  const w = theGap(seed, heroes, [said]);
  const mind = new Hiker(errands);
  for (let i = 0; i < secs * 60 && w.phase === 'pass'; i++) {
    step(w, w.heroes.map((h, k) => (k === 0 ? mind.play(w, h, 1 / 60) : idle(h.view))));
    w.events.length = 0;
  }
  return w;
}

/** The same morning, a while into it: up to some part of it, and so many seconds after that. */
export function toMarket(w: World, part: Fair['part'], secs = 0, how: keyof typeof GOING = 'steady'): World {
  const minds = w.heroes.map(() => new Fairgoer(GOING[how]));
  let left = -1;
  for (let i = 0; i < 420 * 60 && left !== 0 && w.phase !== 'over'; i++) {
    step(w, w.heroes.map((h, k) => (minds[k] as Fairgoer).play(w, h, 1 / 60)));
    w.events.length = 0;
    if (left > 0) left--;
    else if (left < 0 && w.fair?.part === part) left = Math.round(secs * 60);
  }
  return w;
}

/** The next morning, and in sight of the gap in the wall, and this is what has got there first. */
export function marketDay(seed = 3, tales: readonly Tale[] = [taleOfTheFerry(0)], heroes = 1, hem: 'lit' | 'pale' | 'out' = 'lit'): World {
  const w = theGap(seed, heroes);
  const c = w.country as NonNullable<World['country']>;
  const up = w.upland as NonNullable<World['upland']>;
  Object.assign(up, { answer: 'kinder', settled: 1, lamb: 'home', far: 1 });
  Object.assign(up.grutch, { k: LEAST, act: 'sit' });
  up.hem.lit = hem;
  sitsDown(w);
  const camp = c.camp as NonNullable<typeof c.camp>;
  Object.assign(camp, { part: 'up', t: 6, slept: true });
  camp.once.push('up');
  c.tales = w.heroes.map((h, i) => ({ ...((tales[i] ?? tales[0]) as Tale), who: h.id }));
  c.tale = c.tales[0] as Tale;
  w.phase = 'road';
  w.phaseT = 9;
  c.open = true;
  c.far = HOME - 18;
  c.day = 0.68;
  for (const k of camp.round) soul(w, k).act = 'gone';
  w.heroes.forEach((h, n) => {
    const at = beside(51, -0.5 + n * 1.3);
    Object.assign(h, { state: 'move', st: 0, mien: null, yaw: at.yaw, view: at.yaw, said: [] });
    h.pos = { x: at.x, y: w.ground(at.x, at.z), z: at.z };
    h.dry = { ...h.pos };
  });
  const p = soul(w, 'pell');
  const at = beside(50, 1.1);
  Object.assign(p, { act: 'stand', eyes: null });
  p.pos = { x: at.x, y: w.ground(at.x, at.z), z: at.z };
  return w;
}
