// Plugs the ears in. A browser won't make a sound until somebody has touched something, so this waits to be touched.

import type { ThingId } from '../sim/tale.ts';
import type { CryId, SimEvent, World } from '../sim/types.ts';
import type { SungLine } from './chorus.ts';
import { RATE } from './dsp.ts';
import { Ears, type View, type Where } from './ears.ts';
import { Kit } from './kit.ts';

export class Sound {
  private readonly kit = new Kit();
  private ctx: AudioContext | null = null;
  private ears: Ears | null = null;
  private stage: Where = 'sewing';
  private loud: readonly [number, number] = [8, 7];

  constructor() {
    void this.kit.load();
    const wake = (): void => this.wake();
    for (const e of ['pointerdown', 'keydown', 'pointerup', 'touchend'] as const) window.addEventListener(e, wake, { capture: true });
    // A gamepad doesn't count as a touch everywhere, but it does no harm to ask.
    window.addEventListener('gamepadconnected', wake);
  }

  get awake(): boolean {
    return this.ctx?.state === 'running';
  }

  wake(): void {
    if (!this.ctx) {
      try {
        this.ctx = new AudioContext({ sampleRate: RATE, latencyHint: 'interactive' });
      } catch {
        return;
      }
      this.ears = new Ears(this.ctx, this.kit);
      this.ears.settings(...this.loud);
      this.ctx.onstatechange = () => this.tell();
      this.tell();
    }
    if (this.ctx.state !== 'running') void this.ctx.resume().catch(() => undefined);
  }

  private told: Where | null = null;
  private tell(): void {
    if (!this.awake || !this.ears || !this.ctx || this.told === this.stage) return;
    this.told = this.stage;
    this.ears.now = this.ctx.currentTime;
    this.ears.to(this.stage);
  }

  settings(sound: number, music: number): void {
    this.loud = [sound, music];
    this.ears?.settings(sound, music);
  }

  to(stage: Where): void {
    this.stage = stage;
    this.tell();
  }

  /** Does something with the ears, if there are any and they are open. */
  private with(f: (e: Ears) => void): void {
    if (!this.awake || !this.ears || !this.ctx) return;
    this.ears.now = this.ctx.currentTime;
    f(this.ears);
  }

  event(world: World, e: SimEvent): void {
    this.with((ears) => ears.event(world, e));
  }
  frame(world: World | null, view: View, dt: number): void {
    this.with((ears) => ears.update(world, view, dt));
  }
  again(): void {
    this.with((ears) => ears.again());
  }
  /** The room that everything starts in. */
  bench(o: { spin: number; rub: number } | null, dt: number): void {
    this.with((ears) => ears.bench(o, dt));
  }
  clay(what: Parameters<Ears['clay']>[0]): void {
    this.with((ears) => ears.clay(what));
  }
  pour(): void {
    this.with((ears) => ears.pour());
  }
  mutter(who: number, text: string, line: SungLine | null = null): void {
    this.with((ears) => ears.mutter(who, text, line));
  }
  move(): void {
    this.with((ears) => ears.move());
  }
  choose(): void {
    this.with((ears) => ears.choose());
  }
  sew(cry: CryId | ThingId, i: number): void {
    this.with((ears) => ears.sew(cry, i));
  }
  closing(sung: boolean): void {
    this.with((ears) => ears.closing(sung));
  }
}
