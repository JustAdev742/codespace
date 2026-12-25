// The test player for a night with company. It sits where it is put, and does what it can with a stick; fights, or
// lets the one that fights do it; walks to wherever there is a light; and at the fire it does to the story whatever it
// came to do. It has read the back of the box, and knows what laughing does.

import { downRoad } from '../sim/country.ts';
import { CROSS, type Choice, type Reaction } from '../sim/fire.ts';
import { percept } from '../sim/percept.ts';
import { idle } from '../sim/step.ts';
import { DT, type Hero, type Intent, type World } from '../sim/types.ts';
import { yawTo } from '../sim/vec.ts';
import { SKILLS, Tester, type Skill } from './tester.ts';
import { Walker } from './walker.ts';
import { Wayfarer, type Manner } from './wayfarer.ts';

/** Which way to push it, for each of them. */
const PUSH: Record<Reaction, readonly [number, number]> = { laugh: [0, 1], boots: [0, -1], wince: [-1, 0], pour: [1, 0] };
export const pushes = (c: Choice): Partial<Intent> => (c === 'give' || c === 'send' ? { ring: true } : { mx: PUSH[c][0], my: PUSH[c][1] });
export { CROSS };

export interface Plans {
  /** What to do each time somebody looks at her, in order. Null, or nothing left, and she only sits there. */
  does: readonly (Choice | null)[];
  /** After how many of them she says that that isn't how it went. */
  swears?: number;
  skill?: Skill;
  after?: Manner;
  /** She has heard it all before. */
  hurry?: boolean;
  /** Whether she lets the last man go. */
  mercy?: boolean;
}

export class Camper {
  readonly who: number;
  private readonly plans: Plans;
  private readonly fists: Tester;
  private readonly feet: Wayfarer;
  private readonly legs = new Walker();
  private n = 0;
  private asked = false;
  /** How many times she has been looked at. */
  turns = 0;
  private rest = 0;
  private sworn = false;

  constructor(seed: number, plans: Plans, who = 0, view = 0) {
    this.who = who;
    this.plans = plans;
    this.fists = new Tester(seed, plans.skill ?? SKILLS.steady, view, plans.mercy ?? true);
    this.feet = new Wayfarer(plans.after ?? 'run');
  }
  /** It is only looking at something. */
  get watching(): boolean {
    return this.fists.watching;
  }
  /** The picture has been turned round for it. */
  shown(view: number): void {
    this.fists.shown(view);
  }

  play(w: World): Intent {
    this.n++;
    const h = w.heroes[this.who] as Hero;
    const p = percept(w, h);
    if (p.sitting) return { ...idle(h.view), ...this.sits(w, p.sitting) };
    if (w.phase === 'cornered' || w.phase === 'fight' || w.phase === 'last' || w.phase === 'word' || w.phase === 'after') return this.fists.play(p, DT);
    if (w.phase === 'road' && w.country?.camp?.part === 'walk') {
      // A little further on each time, and no more often than anybody would think about it.
      const to = Math.hypot(h.pos.x, h.pos.z) < w.radius ? downRoad(1.6) : downRoad(Math.min(w.country.camp.miles, Math.floor(w.country.far / 3) * 3 + 5.6), -0.6);
      const d = yawTo(h.pos, to) - h.view;
      const { there: _, ...hands } = this.legs.go(w, h, to, 0.3);
      return { ...idle(h.view), ...hands, view: h.view + Math.max(-0.05, Math.min(0.05, Math.atan2(Math.sin(d), Math.cos(d)) * 0.12)) };
    }
    return this.feet.play(w);
  }

  private sits(w: World, s: NonNullable<ReturnType<typeof percept>['sitting']>): Partial<Intent> {
    this.rest += DT;
    if (s.asked && !this.asked) this.rest = 0;
    if (!s.asked && this.asked) this.turns++;
    this.asked = s.asked;
    if (w.phase === 'fire' && !this.sworn && this.plans.swears === s.spun && !s.asked) return { glimpse: this.n % 30 < 6 };
    if (!s.asked) return this.plans.hurry && w.phase === 'camp' ? { jump: this.n % 34 < 5 } : {};
    const did = this.plans.does[this.turns];
    // Nobody is quicker than that.
    return did && this.rest > 0.3 ? pushes(did) : {};
  }
}
