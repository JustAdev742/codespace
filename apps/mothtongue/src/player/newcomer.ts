// Somebody who has never been here before, and hasn't been listening. They don't know where anything is, or what any
// of it is for. They stand about. If a thread turns up at their feet they go along it, and if there is a label in front
// of them with a button on it they press the button. If this one can get through it then anybody can. Give them some dice
// and they mess about in between as well: they go anywhere, and press anything.

import type { First, Tag } from '../sim/first.ts';
import type { Rng } from '../sim/rng.ts';
import { onWay } from '../sim/rooms.ts';
import { idle } from '../sim/step.ts';
import type { Hero, Intent, World } from '../sim/types.ts';
import { flat, wrap, yawTo } from '../sim/vec.ts';

type P = { readonly x: number; readonly z: number };

export class Newcomer {
  private yaw = 0;
  /** What they are looking at the label on, and for how long they have been. */
  private does = '';
  private seen = 0;
  /** How many times they have been led anywhere. */
  led = 0;
  private was: readonly P[] | null = null;
  private over = 0;
  private readonly dice: Rng | null;
  /** Until they have had enough of messing about, or of not. */
  private spell = 0;
  private silly = false;
  /** What they are up to in the meantime, and for how much longer. */
  private whim: { yaw: number; hard: number; key: Tag['key'] | 'dodge' | null; t: number } = { yaw: 0, hard: 0, key: null, t: 0 };

  constructor(dice: Rng | null = null) {
    this.dice = dice;
  }

  /** `tag` is whatever there is a label on, for somebody at that window; and `yaw` which way they have got it turned. */
  play(w: World, tag: Pick<Tag, 'does' | 'key' | 'x' | 'z'> | null = (w.first as First | null)?.tag ?? null, yaw?: number): Intent {
    const h = w.heroes[0] as Hero;
    this.yaw = yaw ?? h.view;
    const { way } = w.lead;
    if (way && way !== this.was) this.led++;
    this.was = way;
    if ((tag?.does ?? '') !== this.does) [this.does, this.seen] = [tag?.does ?? '', 0];
    this.seen++;
    if (this.dice && this.messing(this.dice)) return { ...idle(this.yaw), ...this.about(h, this.dice) };
    // It takes a moment to read.
    if (tag && this.seen > 40) return { ...idle(this.yaw), ...this.press(h, tag) };
    if (way) return { ...idle(this.yaw), ...this.along(h, way) };
    return idle(this.yaw);
  }

  private messing(dice: Rng): boolean {
    this.spell -= 1 / 60;
    if (this.spell <= 0) {
      this.silly = !this.silly;
      this.spell = this.silly ? dice.range(5, 22) : dice.range(20, 60);
    }
    return this.silly;
  }
  private about(h: Hero, dice: Rng): Partial<Intent> {
    const { whim } = this;
    whim.t -= 1 / 60;
    if (whim.t <= 0) Object.assign(whim, { yaw: dice.range(-Math.PI, Math.PI), hard: dice.chance(0.8) ? 1 : 0, key: dice.pick(['ring', 'ring', 'strike', 'strike', 'jump', 'dodge', null] as const), t: dice.range(0.3, 2.4) });
    const to = { x: h.pos.x + Math.sin(whim.yaw) * 5, z: h.pos.z + Math.cos(whim.yaw) * 5 };
    return { ...this.toward(h, to, whim.hard), ...(whim.key ? { [whim.key]: whim.t % 0.8 < 0.08 } : {}) };
  }

  private look(h: Hero, to: P): number {
    const d = wrap(yawTo(h.pos, to) - h.view);
    return this.yaw + Math.max(-0.05, Math.min(0.05, d * 0.14));
  }
  private toward(h: Hero, to: P, hard = 1): Partial<Intent> {
    const view = this.look(h, to);
    const a = wrap(yawTo(h.pos, to) - view);
    return { mx: -Math.sin(a) * hard, my: Math.cos(a) * hard, view };
  }

  /** Presses that, and has a look at it; and if nothing comes of it, gets nearer to it and does it again. */
  private press(h: Hero, tag: Pick<Tag, 'does' | 'key' | 'x' | 'z'>): Partial<Intent> {
    const d = flat(h.pos, tag);
    const [tap, tries] = [this.seen % 50 < 4, this.seen / 50];
    // Over it, and not on to it: whichever way they were going when they got there is the way they go on going.
    if (tag.key === 'jump') {
      if (d > 1.1) this.over = yawTo(h.pos, tag);
      return { ...this.toward(h, { x: h.pos.x + Math.sin(this.over) * 3, z: h.pos.z + Math.cos(this.over) * 3 }), jump: this.seen % 34 < 5 };
    }
    if (tries > 3 && d > 1.2 && this.seen % 50 > 12) return this.toward(h, tag, 0.6);
    return { view: d < 0.6 ? this.yaw : this.look(h, tag), [tag.key]: tap };
  }

  /** The way it goes, a stride at a time. */
  private along(h: Hero, way: readonly P[]): Partial<Intent> {
    let k = 0;
    let least = Infinity;
    for (let i = 0; i < way.length - 1; i++) {
      const d = onWay([way[i] as P, way[i + 1] as P], h.pos.x, h.pos.z).d;
      if (d <= least + 1e-6) [least, k] = [d, i];
    }
    let to = way[k + 1] as P;
    for (let i = k + 1; i < way.length && flat(h.pos, to) < 1.1; i++) to = way[i] as P;
    return this.toward(h, to, flat(h.pos, way[way.length - 1] as P) < 0.7 ? 0.5 : 1);
  }
}
