// The same test player once more, holding a pane of glass. It has two thumbs. The left one walks, and the right
// one looks about or presses a patch, but not both at once, and it takes a moment to get from one to the other.

import { SLIDE, type Patch, type Sewn } from '../input/glass.ts';
import { percept } from '../sim/percept.ts';
import type { Hero, World } from '../sim/types.ts';
import { clamp, wrap } from '../sim/vec.ts';
import { JUMP, across } from './fingers.ts';
import { SKILLS, Tester } from './tester.ts';
import { Wayfarer, type Manner } from './wayfarer.ts';

/** Whatever it is that feels where thumbs are. */
export interface Skin {
  down(id: number, x: number, y: number): void;
  move(id: number, x: number, y: number): void;
  up(id: number, x: number, y: number): void;
}

/** A glass that really is on a page, whichever way up. */
export const skinOf = (at: HTMLElement, client: (x: number, y: number) => { x: number; y: number }): Skin => {
  const send = (type: string) => (id: number, x: number, y: number) => {
    const c = client(x, y);
    at.dispatchEvent(new PointerEvent(type, { pointerId: id, pointerType: 'touch', isPrimary: id === LEFT, clientX: c.x, clientY: c.y, bubbles: true, cancelable: true }));
  };
  return { down: send('pointerdown'), move: send('pointermove'), up: send('pointerup') };
};

const LEFT = 11;
const RIGHT = 12;
/** Pixels a thumb can cover in a second without anybody being hurt. */
const QUICK = 1500;
/** Seconds to get from one thing to another, and how long it stays on a patch. */
const HOP = 0.08;
const PRESS = 0.05;

interface Thumb {
  x: number;
  y: number;
}

export class Palms {
  readonly mind: Tester;
  /** Who takes over when the fighting is done. */
  readonly feet: Wayfarer;
  private readonly skin: Skin;
  private readonly sewn: () => Sewn;
  private yaw: number;
  private left: (Thumb & { ox: number; oy: number }) | null = null;
  private right: (Thumb & { on: Patch | 'look'; t: number }) | null = null;
  /** Until the right one is over whatever it wants next. */
  private wait = 0;
  private wants: { on: Patch; until: number }[] = [];
  private was = { ring: false, strike: false, jump: false, dodge: false, glimpse: false };
  private t = 0;

  constructor(skin: Skin, sewn: () => Sewn, seed: number, skill: keyof typeof SKILLS, view: number, mercy = true, manner: Manner = 'listen') {
    this.feet = new Wayfarer(manner);
    this.skin = skin;
    this.sewn = sewn;
    this.mind = new Tester(seed, SKILLS[skill], view, mercy);
    this.yaw = view;
  }

  /** Takes its hands off everything. */
  rest(): void {
    if (this.left) this.skin.up(LEFT, this.left.x, this.left.y);
    if (this.right) this.skin.up(RIGHT, this.right.x, this.right.y);
    this.left = this.right = null;
    this.wants = [];
  }

  play(world: World, yaw: number, dt: number, heading = yaw): void {
    if (Math.abs(wrap(yaw - this.yaw)) > JUMP) this.mind.shown(yaw);
    this.yaw = yaw;
    this.t += dt;
    const out = world.country?.open ?? false;
    const i = out ? this.feet.play(world) : this.mind.play(percept(world, world.heroes[0] as Hero), dt);
    const [mx, my] = across(i.mx, i.my, wrap(heading - i.view));
    this.walk(mx, my, dt);
    // Each press is asked for once, and isn't worth making if the thumb can't get there in time.
    for (const k of ['dodge', 'ring', 'jump', 'strike', 'glimpse'] as const) {
      if (i[k] && !this.was[k] && !this.wants.some((w) => w.on === k)) this.wants.push({ on: k, until: this.t + 0.4 });
      this.was[k] = i[k];
    }
    this.wants = this.wants.filter((w) => w.until > this.t);
    this.press(this.mind.watching && !out ? 0 : wrap(yaw - i.view), dt);
  }

  private walk(mx: number, my: number, dt: number): void {
    const { stick } = this.sewn();
    if (Math.hypot(mx, my) < 0.1) {
      if (this.left) this.skin.up(LEFT, this.left.x, this.left.y);
      this.left = null;
      return;
    }
    if (!this.left) {
      this.left = { x: stick.x, y: stick.y, ox: stick.x, oy: stick.y };
      this.skin.down(LEFT, stick.x, stick.y);
    }
    const l = this.left;
    const [dx, dy] = [l.ox + mx * stick.r * 0.95 - l.x, l.oy - my * stick.r * 0.95 - l.y];
    const k = Math.min(1, (QUICK * dt) / Math.max(1e-6, Math.hypot(dx, dy)));
    l.x += dx * k;
    l.y += dy * k;
    this.skin.move(LEFT, l.x, l.y);
  }

  private lift(): void {
    if (!this.right) return;
    this.skin.up(RIGHT, this.right.x, this.right.y);
    this.right = null;
    this.wait = HOP;
  }

  private press(turn: number, dt: number): void {
    this.wait -= dt;
    const { w, h, patches } = this.sewn();
    const next = this.wants[0];
    if (this.right) {
      this.right.t += dt;
      if (this.right.on !== 'look') {
        if (this.right.t >= PRESS) this.lift();
        return;
      }
      if (next) {
        this.lift();
        return;
      }
    }
    if (next) {
      if (this.wait > 0) return;
      // Near enough the middle of it.
      const { x, y, r } = patches[next.on];
      this.right = { x: x + r * 0.3 * Math.sin(this.t * 7), y: y + r * 0.3 * Math.cos(this.t * 5), on: next.on, t: 0 };
      this.skin.down(RIGHT, this.right.x, this.right.y);
      this.wants.shift();
      return;
    }
    if (!this.right) {
      if (Math.abs(turn) < 0.05 || this.wait > 0) return;
      // Well over to one side, so that there is room to slide it.
      this.right = { x: w * (turn > 0 ? 0.48 : 0.7), y: h * 0.3, on: 'look', t: 0 };
      this.skin.down(RIGHT, this.right.x, this.right.y);
      return;
    }
    const by = clamp(turn / SLIDE, -QUICK * dt, QUICK * dt);
    if (Math.abs(by) < 1.5) return;
    const x = this.right.x + by;
    if (x < w * 0.45 || x > w * 0.74) {
      this.lift();
      return;
    }
    this.right.x = x;
    this.skin.move(RIGHT, x, this.right.y);
  }
}
