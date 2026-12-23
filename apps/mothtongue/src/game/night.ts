// One night in one field, in real time: hands in, sixtieths of a second through the rules, pictures out.

import type { Input } from '../input/input.ts';
import { bonfire } from '../sim/bonfire.ts';
import { preview } from '../sim/belief.ts';
import { idle, step } from '../sim/step.ts';
import { DT, type Hero, type Intent, type SimEvent, type World } from '../sim/types.ts';
import { Eye } from './camera.ts';
import type { Shot, Show } from './show.ts';

export interface Listener {
  event(world: World, e: SimEvent): void;
}

export class Night {
  world: World;
  eye: Eye;
  readonly show: Show;
  readonly input: Input;
  /** Anybody else who wants to hear about it: subtitles, sound, the album. */
  readonly listeners: Listener[] = [];
  /** Called once a frame, when everybody is where they are going to be. */
  readonly after: ((dt: number) => void)[] = [];
  paused = false;
  /** Somebody else has a better idea of where to put the camera. */
  shot: ((eye: Eye, dt: number) => Shot) | null = null;
  /** While this is true nobody's hands are on her. */
  hands = true;
  private left = 0;
  private readonly at = { x: 0, y: 0, z: 0 };

  constructor(show: Show, input: Input, seed: number) {
    this.show = show;
    this.input = input;
    this.world = bonfire(seed);
    this.eye = new Eye(this.hero.view);
    this.show.begin(this.world);
  }

  get hero(): Hero {
    return this.world.heroes[0] as Hero;
  }

  again(seed: number, waiting = false): void {
    this.world = bonfire(seed);
    this.world.waiting = waiting;
    this.shot = null;
    this.paused = false;
    this.hands = true;
    this.eye = new Eye(this.hero.view);
    this.left = 0;
    this.show.begin(this.world);
  }

  private hear(e: SimEvent): void {
    const { world, eye, show, input } = this;
    const h = this.hero;
    show.event(world, e);
    for (const l of this.listeners) l.event(world, e);
    switch (e.type) {
      case 'pose': {
        // Bring round the person who is about to say it.
        const s = preview(world, h);
        const w = s && world.people.find((p) => p.id === s.who.id);
        if (w && s.sight.cry) eye.frame(world, h, w.pos, s.sight.cry);
        break;
      }
      case 'cry': {
        const w = world.people.find((p) => p.id === e.shouter);
        if (w) eye.frame(world, h, w.pos, e.cry);
        input.thump(0.5, 0.8, 260);
        break;
      }
      case 'clank':
        eye.jolt(0.3);
        input.thump(0.8, 0.5, 130);
        break;
      case 'hit':
        eye.jolt(e.heavy ? 0.5 : 0.28);
        input.thump(e.heavy ? 0.7 : 0.35, 0.3, e.heavy ? 120 : 70);
        break;
      case 'hurt':
        eye.jolt(0.55);
        input.thump(1, 0.6, 180);
        break;
      case 'slam':
        eye.jolt(0.85);
        input.thump(1, 1, 240);
        break;
      case 'power':
        eye.jolt(e.act === 'wave' || e.act === 'toss' ? 0.3 : 0.15);
        break;
      case 'land':
        if (e.speed > 9) eye.jolt(0.35);
        break;
      default:
    }
  }

  private beat(i: Intent): void {
    step(this.world, [i]);
    this.show.stepped(this.world);
    // Things that happen may ask for more things to happen; those can wait for the next step.
    const now = this.world.events.splice(0);
    for (const e of now) this.hear(e);
  }

  /** A sixtieth of a second with somebody else's hands on her, and nobody looking. */
  push(i: Intent): void {
    const { world, eye, show } = this;
    this.beat(i);
    eye.tall = show.told[0]?.towering ?? null;
    eye.update(world, this.hero, this.hero.pos, DT);
    show.look(eye);
    show.animate(world, DT, 1);
  }

  /** `real` seconds have gone by since the last picture. */
  frame(real: number, draw = true): void {
    const { world, eye, show, input } = this;
    const dt = Math.min(0.1, real);
    const h = this.hero;
    if (!this.paused) {
      const look = input.turned(dt);
      if (this.hands) eye.turn(look.x, look.y);
      eye.helps = input.helped && this.hands;
      const i = this.hands ? input.intent(eye.heading) : idle(eye.heading);
      this.left += dt;
      let n = 0;
      while (this.left >= DT) {
        this.left -= DT;
        this.beat(i);
        n++;
      }
      if (n > 0) input.spent();
      const a = this.left / DT;
      show.heroAt(0, a, this.at);
      eye.tall = show.told[0]?.towering ?? null;
      eye.update(world, h, this.at, dt);
      show.look(this.shot ? this.shot(eye, dt) : eye);
      show.animate(world, dt, a);
      for (const f of this.after) f(dt);
    }
    if (draw) show.draw(world);
  }
}
