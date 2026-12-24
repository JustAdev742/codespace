// A test player with fingers. It looks at the screen like anybody else, and then it presses real keys
// and moves a real mouse, so that whatever a person's hands go through, its do too.

import { MOUSE } from '../input/input.ts';
import type { Intent, World } from '../sim/types.ts';
import { wrap } from '../sim/vec.ts';
import { Head } from './head.ts';
import type { SKILLS } from './tester.ts';
import type { Errands } from './villager.ts';
import type { Manner } from './wayfarer.ts';

/** The way somebody wants to go, in terms of a picture that is turned a little from where they are looking. */
export function across(mx: number, my: number, turned: number): [number, number] {
  const c = Math.cos(turned);
  const s = Math.sin(turned);
  return [mx * c + my * s, my * c - mx * s];
}

/** Further than a hand turns it between one picture and the next: somebody else has moved it. */
export const JUMP = 0.3;

export class Fingers extends Head {
  private yaw: number;
  private readonly held = new Set<string>();
  private readonly at: HTMLElement;

  constructor(at: HTMLElement, seed: number, skill: keyof typeof SKILLS, view: number, mercy = true, manner: Manner | Errands = 'listen') {
    super(seed, skill, view, mercy, manner);
    this.at = at;
    this.yaw = view;
  }

  private key(code: string, on: boolean): void {
    if (on === this.held.has(code)) return;
    if (on) this.held.add(code);
    else this.held.delete(code);
    if (code.startsWith('Mouse')) this.at.dispatchEvent(new MouseEvent(on ? 'mousedown' : 'mouseup', { button: Number(code[5]), bubbles: true, cancelable: true }));
    else this.at.dispatchEvent(new KeyboardEvent(on ? 'keydown' : 'keyup', { code, bubbles: true, cancelable: true }));
  }

  /** Takes its hands off everything. */
  rest(): void {
    for (const code of [...this.held]) this.key(code, false);
  }

  /** `yaw` is where the mouse has turned the camera to, and `heading` where the picture really faces. */
  play(world: World, yaw: number, dt: number, heading = yaw): void {
    if (Math.abs(wrap(yaw - this.yaw)) > JUMP) this.mind.shown(yaw);
    this.yaw = yaw;
    this.press(this.think(world, dt), yaw, heading, this.watching(world));
  }

  /** Does with its fingers what it has made up its mind to do. */
  press(i: Intent, yaw: number, heading: number, watching = false): void {
    const [mx, my] = across(i.mx, i.my, wrap(heading - i.view));
    this.key('KeyW', my > 0.36);
    this.key('KeyS', my < -0.36);
    this.key('KeyD', mx > 0.36);
    this.key('KeyA', mx < -0.36);
    this.key('Space', i.jump);
    this.key('ShiftLeft', i.dodge);
    this.key('Mouse0', i.strike);
    this.key('KeyE', i.ring);
    this.key('KeyQ', i.glimpse);
    const x = Math.round(wrap(yaw - i.view) / MOUSE);
    if (x !== 0 && !watching) this.at.dispatchEvent(new MouseEvent('mousemove', { movementX: Math.max(-90, Math.min(90, x)), movementY: 0, bubbles: true }));
  }
}
