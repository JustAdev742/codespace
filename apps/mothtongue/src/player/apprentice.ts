// Somebody to make the bell, who has only what anybody has: a hand to move up and down, a wall to look at, and a
// button. They look at what is in front of them and nothing else.

import type { Clay, Touch } from '../sim/clay.ts';

export type Way = 'pointer' | 'keys';

export class Apprentice {
  private readonly want: number;
  private readonly way: Way;
  private t = 0;
  private step = 0;

  /** `want` is which of the forty, by where it hangs. */
  constructor(want: number, way: Way = 'pointer') {
    this.want = want;
    this.way = way;
  }

  play(c: Clay, dt = 1 / 60): Touch {
    this.t += dt;
    const none: Touch = { at: null, up: 0, across: 0, on: null, hold: false };
    // Up it and down it again, the way anybody would.
    if (c.stage === 'work') return this.way === 'pointer' ? { ...none, at: 0.5 - 0.5 * Math.cos(this.t * 0.62) } : { ...none, up: Math.sin(this.t * 0.62) > 0 ? 0.55 : -0.55 };
    if (c.stage === 'choose') {
      if (c.t < 1.4) return none;
      if (this.way === 'pointer') return { ...none, on: this.want, hold: c.pick === this.want && c.t > 2.6 };
      // One press at a time: a stop between each, or it runs on.
      this.step = (this.step + 1) % 16;
      if (this.step > 5) return none;
      if (c.pick === null) return { ...none, across: 1 };
      const [row, col] = [Math.floor(this.want / 4) - Math.floor(c.pick / 4), (this.want % 4) - (c.pick % 4)];
      if (row) return { ...none, up: -Math.sign(row) };
      if (col) return { ...none, across: Math.sign(col) };
      return { ...none, hold: true };
    }
    if (c.stage === 'press') return { ...none, hold: c.t > 1.2 };
    return none;
  }
}
