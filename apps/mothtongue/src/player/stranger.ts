// The newcomer, for the rest of it. They still don't know where anything is. They go where the thread goes, and press
// whatever it says on whatever is in front of them. If there is a hoop with a picture in it they ring, and stand still
// to see what comes of it; and once somebody has shouted something about them they can fight as well as anybody. If
// there are four pictures round them, and somebody waiting, they try one, and then another.

import type { First, Tag } from '../sim/first.ts';
import { tagOf } from '../sim/firsthand.ts';
import { percept } from '../sim/percept.ts';
import type { Rng } from '../sim/rng.ts';
import { signOf } from '../sim/signs.ts';
import { idle } from '../sim/step.ts';
import { DT, type Hero, type Intent, type World } from '../sim/types.ts';
import { Newcomer } from './newcomer.ts';
import { SKILLS, Tester } from './tester.ts';

type Key = 'ring' | 'strike' | 'jump' | 'dodge' | 'glimpse';
/** Whatever the label says, that is the button it says it with. */
const WITH: Record<string, Key> = { lift: 'ring', drop: 'ring', say: 'ring', ring: 'ring', sew: 'ring', hang: 'ring', throw: 'strike', strike: 'strike', cut: 'strike', jump: 'jump', dodge: 'dodge', pull: 'glimpse' };
const FIGHTS: readonly World['phase'][] = ['cornered', 'fight', 'last', 'word', 'after'];
const TRIES = [[0, 1], [0, -1], [-1, 0], [1, 0]] as const;

export class Stranger {
  readonly legs: Newcomer;
  private readonly fists: Tester;
  private n = 0;
  private hold = 0;
  /** Whichever ring they rang in last, and when. If nothing came of it, nobody goes on and on at the same one. */
  private rang = { id: -1, at: 0 };

  constructor(seed: number, view = 0, dice: Rng | null = null) {
    this.legs = new Newcomer(dice);
    this.fists = new Tester(seed, SKILLS.steady, view, true);
  }

  /** `yaw` is which way the picture faces, if there is one. They keep their hands off that. */
  play(w: World, yaw?: number): Intent {
    this.n++;
    const h = w.heroes[0] as Hero;
    const view = yaw ?? h.view;
    const fighting = !w.cost && !w.first && FIGHTS.includes(w.phase);
    if (fighting && w.cries > 0) return this.fists.play(percept(w, h), DT);
    if (this.hold-- > 0) return idle(view);
    if ((fighting || w.phase === 'stage' || w.cost?.scene === 'back') && h.onKnot && h.onKnot.ago < 0.05 && h.state === 'move' && !(h.onKnot.id === this.rang.id && this.n - this.rang.at < 1200)) {
      this.hold = 100;
      this.rang = { id: h.onKnot.id, at: this.n };
      return { ...idle(view), ring: true };
    }
    if (w.cost?.scene === 'chair' && w.cost.part === 'talk' && w.cost.company?.asking) {
      const [mx, my] = TRIES[Math.floor(this.n / 240) % 4] as (typeof TRIES)[number];
      return this.n % 240 > 80 ? { ...idle(view), mx, my } : idle(view);
    }
    if (w.first && !w.cost) return this.legs.play(w, (w.first as First).tag, yaw);
    const sign = tagOf(w) ?? signOf(w);
    const key = sign ? (WITH[sign.does] as Key) : null;
    // That one wants holding on to.
    if (key === 'glimpse') return { ...idle(view), glimpse: this.n % 200 > 20 };
    return this.legs.play(w, sign && ({ ...sign, key } as Tag), yaw);
  }
}
