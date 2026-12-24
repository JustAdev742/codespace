// The same test player with a gamepad in its hands instead. The browser is shown a pad that isn't there,
// and everything after that is the game's own doing.

import { percept } from '../sim/percept.ts';
import type { Hero, World } from '../sim/types.ts';
import { clamp, wrap } from '../sim/vec.ts';
import { JUMP, across } from './fingers.ts';
import { SKILLS, Tester } from './tester.ts';
import { Wayfarer, type Manner } from './wayfarer.ts';

const DEAD = 0.17;

export class Thumbs {
  readonly mind: Tester;
  /** Who takes over when the fighting is done. */
  readonly feet: Wayfarer;
  private yaw: number;
  private readonly axes = [0, 0, 0, 0];
  private readonly buttons = Array.from({ length: 17 }, () => ({ pressed: false, touched: false, value: 0 }));
  private readonly pad = { id: 'A pad that is not there', index: 0, connected: true, mapping: 'standard', timestamp: 0, axes: this.axes, buttons: this.buttons };

  constructor(seed: number, skill: keyof typeof SKILLS, view: number, mercy = true, manner: Manner = 'listen') {
    this.mind = new Tester(seed, SKILLS[skill], view, mercy);
    this.feet = new Wayfarer(manner);
    this.yaw = view;
    Object.defineProperty(navigator, 'getGamepads', { value: () => [this.pad], configurable: true });
  }

  press(button: number, on: boolean): void {
    const b = this.buttons[button];
    if (!b || b.pressed === on) return;
    b.pressed = b.touched = on;
    b.value = on ? 1 : 0;
    this.pad.timestamp++;
  }

  play(world: World, yaw: number, dt: number, heading = yaw): void {
    if (Math.abs(wrap(yaw - this.yaw)) > JUMP) this.mind.shown(yaw);
    this.yaw = yaw;
    const out = world.country?.open ?? false;
    const i = out ? this.feet.play(world) : this.mind.play(percept(world, world.heroes[0] as Hero), dt);
    const [mx, my] = across(i.mx, i.my, wrap(heading - i.view));
    this.axes[0] = mx;
    this.axes[1] = -my;
    // Hard over for a long way round, and gently for the last of it.
    const turn = this.mind.watching && !out ? 0 : wrap(yaw - i.view);
    const push = clamp(Math.abs(turn) / (3 * dt), 0, 1) ** (1 / 1.6);
    this.axes[2] = push < 0.03 ? 0 : Math.sign(turn) * (DEAD + push * (0.96 - DEAD));
    this.press(0, i.jump);
    this.press(1, i.dodge);
    this.press(2, i.strike);
    this.press(3, i.ring);
    this.press(6, i.glimpse);
    this.pad.timestamp++;
  }
}
