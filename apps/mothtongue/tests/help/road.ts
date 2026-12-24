import { Walker } from '../../src/player/walker.ts';
import { downRoad } from '../../src/sim/country.ts';
import { ROAD } from '../../src/sim/place.ts';
import { step } from '../../src/sim/step.ts';
import type { Hero, Intent, SimEvent, World } from '../../src/sim/types.ts';
import { milesAt } from '../../src/sim/valley.ts';
import { offWay, yawTo } from '../../src/sim/vec.ts';
import { still } from './play.ts';

export { won } from '../../src/sim/later.ts';

/** Somebody with the controls in their hands and the whole world going on round them. */
export function play(w: World, seconds: number, hands: (h: Hero) => Partial<Intent> | null = () => ({})): SimEvent[] {
  const out: SimEvent[] = [];
  const h = w.heroes[0] as Hero;
  for (let i = 0; i < Math.round(seconds * 60); i++) {
    const now = hands(h);
    if (now === null) break;
    step(w, [{ ...still(h.view), ...now }]);
    out.push(...w.events);
    w.events.length = 0;
  }
  return out;
}

/** Rings, to let him go, and then waits for the road. */
export function letGo(w: World): SimEvent[] {
  let n = 0;
  return play(w, 20, () => (w.phase === 'road' ? null : { ring: n++ < 4 }));
}

/** How far down the road she is, in metres. */
export const miles = (w: World): number => {
  const h = w.heroes[0] as Hero;
  return Math.hypot(h.pos.x, h.pos.z) < w.radius - 0.4 ? 0 : milesAt(offWay(ROAD, h.pos.x, h.pos.z).i);
};
/** The stick pushed along the road, whichever way it goes. */
export const onward = (w: World): Partial<Intent> => {
  const h = w.heroes[0] as Hero;
  return { my: 1, view: yawTo(h.pos, downRoad(miles(w) === 0 ? 1.5 : miles(w) + 2.5)) };
};

/** Goes there on foot, round whatever is in the way. Gives up after so many seconds. */
export function walk(w: World, to: { x: number; z: number }, most = 20, near = 0.35, wading = false): { there: boolean; events: SimEvent[] } {
  const legs = new Walker();
  let there = false;
  const events = play(w, most, (h) => {
    const { there: done, ...hands } = legs.go(w, h, to, near, wading);
    there = done;
    return done ? null : hands;
  });
  return { there, events };
}
