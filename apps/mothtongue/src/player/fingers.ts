// A test player with fingers. It looks at the screen like anybody else, and then it presses real keys
// and moves a real mouse, so that whatever a person's hands go through, its do too.

import { MOUSE } from '../input/input.ts';
import { percept } from '../sim/percept.ts';
import type { Hero, World } from '../sim/types.ts';
import { wrap } from '../sim/vec.ts';
import { SKILLS, Tester } from './tester.ts';

export class Fingers {
  readonly mind: Tester;
  private readonly held = new Set<string>();
  private readonly at: HTMLElement;

  constructor(at: HTMLElement, seed: number, skill: keyof typeof SKILLS, view: number, mercy = true) {
    this.at = at;
    this.mind = new Tester(seed, SKILLS[skill], view, mercy);
  }

  private key(code: string, on: boolean): void {
    if (on === this.held.has(code)) return;
    if (on) this.held.add(code);
    else this.held.delete(code);
    if (code.startsWith('Mouse')) this.at.dispatchEvent(new MouseEvent(on ? 'mousedown' : 'mouseup', { button: Number(code[5]), bubbles: true, cancelable: true }));
    else this.at.dispatchEvent(new KeyboardEvent(on ? 'keydown' : 'keyup', { code, bubbles: true, cancelable: true }));
  }

  play(world: World, yaw: number, dt: number): void {
    const i = this.mind.play(percept(world, world.heroes[0] as Hero), dt);
    this.key('KeyW', i.my > 0.36);
    this.key('KeyS', i.my < -0.36);
    this.key('KeyD', i.mx > 0.36);
    this.key('KeyA', i.mx < -0.36);
    this.key('Space', i.jump);
    this.key('ShiftLeft', i.dodge);
    this.key('Mouse0', i.strike);
    this.key('KeyE', i.ring);
    const x = Math.round(wrap(yaw - i.view) / MOUSE);
    if (x !== 0 && !this.mind.watching) this.at.dispatchEvent(new MouseEvent('mousemove', { movementX: Math.max(-90, Math.min(90, x)), movementY: 0, bubbles: true }));
  }
}
