import { Walker } from '../../src/player/walker.ts';
import { downRoad, evening } from '../../src/sim/country.ts';
import { rout, standing } from '../../src/sim/harm.ts';
import { ROAD } from '../../src/sim/place.ts';
import { step } from '../../src/sim/step.ts';
import type { CryId, Deed, Hero, Intent, Person, SimEvent, World } from '../../src/sim/types.ts';
import { milesAt } from '../../src/sim/valley.ts';
import { offWay, yawTo } from '../../src/sim/vec.ts';
import { still } from './play.ts';

const PROP: Record<CryId, string> = { fire: 'bonfire', wings: 'moon', horns: 'thorn', giant: 'lantern', arms: 'scythes', crows: 'crows' };

/** A night that has already been won: these Cries, each believed by so many, and one man left who fell for all of them. */
export function won(seed: number, cries: readonly (readonly [CryId, number])[]): World {
  const w = evening(seed);
  w.nextBlow = Infinity;
  w.wind.next = Infinity;
  const h = w.heroes[0] as Hero;
  for (const p of w.people) rout(w, p, h);
  play(w, 3);
  const last = standing(w)[0] as Person;
  cries.forEach(([cry, believed], i) => {
    const who = w.people[(seed + i) % 12] as Person;
    last.spent.push(cry);
    w.record.push({ at: w.t + i, hero: 0, cry, part: 'back', prop: PROP[cry], witness: who.id, witnessName: who.name, heroPos: { ...h.pos, x: h.pos.x + i }, eye: { ...who.pos }, believed, routed: 1 } as Deed);
  });
  h.pos.x = last.pos.x + 2;
  h.pos.z = last.pos.z;
  last.nerve = 0;
  return w;
}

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
