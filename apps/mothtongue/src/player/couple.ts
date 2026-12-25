// Two test players on one sofa. The first of them has the keys and the mouse, and never rings anything: she goes where
// she is told. The other has a gamepad, or the end of the keyboard that nobody was using; and all of that is pressed
// for real, so that whatever goes wrong between two people and one computer goes wrong here first.

import { binds, type Act } from '../input/keys.ts';
import { percept } from '../sim/percept.ts';
import { DT, type Hero, type Intent, type SimEvent, type World } from '../sim/types.ts';
import { wrap } from '../sim/vec.ts';
import { Camper, type Plans } from './camper.ts';
import { Fingers, JUMP, across } from './fingers.ts';
import { Framed, Framer } from './pair.ts';
import { SKILLS } from './tester.ts';
import { Ghost } from './thumbs.ts';

/** Whoever's half of the picture it is: where they have turned it to, and where it really faces. */
interface Look {
  yaw: number;
  heading: number;
}

export class Couple {
  private readonly at: HTMLElement;
  private readonly hands: Fingers;
  private readonly ghost: Ghost | null;
  private readonly held = new Set<string>();
  private readonly camp: readonly [Camper, Camper];
  private readonly framed: Framed;
  private readonly framer: Framer;
  private readonly yaws = [0, 0];

  constructor(at: HTMLElement, seed: number, skill: keyof typeof SKILLS, second: 'half' | 'pad', plans: readonly [Plans, Plans]) {
    this.at = at;
    this.hands = new Fingers(at, seed, skill, 0);
    this.ghost = second === 'pad' ? new Ghost() : null;
    this.camp = [new Camper(seed, plans[0]), new Camper(seed + 99, plans[1], 1)];
    this.framed = new Framed(seed, SKILLS[skill], 0);
    this.framer = new Framer(seed + 99, SKILLS[skill], 0);
  }

  /** What the picture has promised them, and what came of it. */
  get promised(): Framer['promised'] {
    return this.framer.promised;
  }

  hear(e: SimEvent): void {
    if (e.type === 'call' && e.hero === 1) this.framed.hear(e.way);
  }

  /** Would like to sit down. */
  knock(on: boolean): void {
    if (this.ghost) this.ghost.press(9, on);
    else this.key('Enter', on);
  }

  private key(code: string, on: boolean): void {
    if (on === this.held.has(code)) return;
    if (on) this.held.add(code);
    else this.held.delete(code);
    this.at.dispatchEvent(new KeyboardEvent(on ? 'keydown' : 'keyup', { code, bubbles: true, cancelable: true }));
  }

  play(world: World, eyes: readonly Look[], dt: number): void {
    world.heroes.forEach((h, n) => {
      const eye = eyes[n];
      if (eye) this.one(world, h, n, eye, dt);
    });
  }

  private one(world: World, h: Hero, n: number, { yaw, heading }: Look, dt: number): void {
    const camper = this.camp[n] as Camper;
    const pair = n === 0 ? this.framed : this.framer;
    if (Math.abs(wrap(yaw - (this.yaws[n] as number))) > JUMP) {
      camper.shown(yaw);
      pair.shown(yaw);
    }
    this.yaws[n] = yaw;
    // Nobody with half a keyboard can turn anything: they can only see whatever they are shown.
    if (n === 1 && !this.ghost) pair.shown(yaw);
    const p = percept(world, h);
    const fight = world.heroes.length > 1 && !p.sitting && (world.phase === 'cornered' || world.phase === 'fight' || world.phase === 'last');
    const i: Intent = fight ? pair.play(p, DT) : camper.play(world);
    const watching = !fight && camper.watching;
    if (n === 0) return this.hands.press(i, yaw, heading, watching);
    if (this.ghost) return this.ghost.hold(i, yaw, heading, dt, watching);
    const [mx, my] = across(i.mx, i.my, wrap(heading - i.view));
    const press = (a: Act, on: boolean): void => this.key(binds.half[a][0] as string, on);
    press('forward', my > 0.36);
    press('back', my < -0.36);
    press('right', mx > 0.36);
    press('left', mx < -0.36);
    press('jump', i.jump);
    press('dodge', i.dodge);
    press('strike', i.strike);
    press('ring', i.ring);
    press('glimpse', i.glimpse);
  }
}
