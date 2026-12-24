// The same test player with a gamepad in its hands instead. The browser is shown a pad that isn't there,
// and everything after that is the game's own doing.

import type { Intent, World } from '../sim/types.ts';
import { clamp, wrap } from '../sim/vec.ts';
import { JUMP, across } from './fingers.ts';
import { Head } from './head.ts';
import type { SKILLS } from './tester.ts';
import type { Errands } from './villager.ts';
import type { Manner } from './wayfarer.ts';

const DEAD = 0.17;
const ghosts: object[] = [];

/** A pad that isn't there. */
export class Ghost {
  private readonly axes = [0, 0, 0, 0];
  private readonly buttons = Array.from({ length: 17 }, () => ({ pressed: false, touched: false, value: 0 }));
  readonly pad = { id: 'A pad that is not there', index: ghosts.length, connected: true, mapping: 'standard', timestamp: 0, axes: this.axes, buttons: this.buttons };

  constructor() {
    ghosts.push(this.pad);
    Object.defineProperty(navigator, 'getGamepads', { value: () => ghosts, configurable: true });
  }

  press(button: number, on: boolean): void {
    const b = this.buttons[button];
    if (!b || b.pressed === on) return;
    b.pressed = b.touched = on;
    b.value = on ? 1 : 0;
    this.pad.timestamp++;
  }

  /** `yaw` is where the camera has been turned to, and `heading` where the picture really faces. */
  hold(i: Intent, yaw: number, heading: number, dt: number, watching: boolean): void {
    const [mx, my] = across(i.mx, i.my, wrap(heading - i.view));
    this.axes[0] = mx;
    this.axes[1] = -my;
    // Hard over for a long way round, and gently for the last of it.
    const turn = watching ? 0 : wrap(yaw - i.view);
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

export class Thumbs extends Head {
  private yaw: number;
  private readonly pad = new Ghost();

  constructor(seed: number, skill: keyof typeof SKILLS, view: number, mercy = true, manner: Manner | Errands = 'listen') {
    super(seed, skill, view, mercy, manner);
    this.yaw = view;
  }

  press(button: number, on: boolean): void {
    this.pad.press(button, on);
  }

  play(world: World, yaw: number, dt: number, heading = yaw): void {
    if (Math.abs(wrap(yaw - this.yaw)) > JUMP) this.shown(yaw);
    this.yaw = yaw;
    this.pad.hold(this.think(world, dt), yaw, heading, dt, this.watching(world));
  }
}
