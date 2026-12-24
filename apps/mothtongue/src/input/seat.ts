// Whoever has sat down on the other end of the log. They have a gamepad of their own; or, if there is only the one
// keyboard, the right-hand half of it; or, if the first of them has a gamepad, all of it and the mouse as well.

import type { Intent } from '../sim/types.ts';
import { DOES, KEYS, TURNS, namesOn, push, stickOf, type Act, type Hands } from './input.ts';

export type Kind = 'pad' | 'half' | 'keys';

/** The half that nobody is using. Not Shift: press that five times and a window comes up to ask whether you meant it. */
export const HALF: Record<Act, readonly string[]> = {
  forward: ['ArrowUp'],
  back: ['ArrowDown'],
  left: ['ArrowLeft'],
  right: ['ArrowRight'],
  lookLeft: [],
  lookRight: [],
  lookUp: [],
  lookDown: [],
  jump: ['Slash'],
  strike: ['Period'],
  dodge: ['Comma'],
  glimpse: ['KeyM'],
  ring: ['Enter', 'NumpadEnter'],
  pause: [],
};
const WRITTEN = { half: { ring: 'Enter', strike: '.', jump: '/', glimpse: 'M' }, keys: { ring: 'E', strike: 'Click', jump: 'Space', glimpse: 'Q' } } as const;

export class Seat implements Hands {
  readonly kind: Kind;
  /** Which gamepad, if it is one. */
  readonly index: number;
  helped = 1.7;
  /** As the first of them likes it. */
  speed = 1;
  flip = false;
  private readonly map: Record<Act, readonly string[]>;
  private readonly down = new Set<string>();
  private readonly fresh = new Set<string>();
  private dx = 0;
  private dy = 0;
  private mouse = 99;

  constructor(kind: Kind, index = -1) {
    this.kind = kind;
    this.index = index;
    this.map = kind === 'half' ? HALF : KEYS;
  }

  get pad(): Gamepad | null {
    if (this.kind !== 'pad') return null;
    const p = navigator.getGamepads?.()[this.index];
    return p?.connected ? p : null;
  }
  /** It has been unplugged, or its battery has gone. */
  get lost(): boolean {
    return this.kind === 'pad' && !this.pad;
  }

  /** Whether that key is one of theirs. */
  takes(code: string): boolean {
    return this.kind === 'keys' ? !KEYS.pause.includes(code) : this.kind === 'half' && Object.values(HALF).some((c) => c.includes(code));
  }
  press(code: string): void {
    this.down.add(code);
    this.fresh.add(code);
  }
  lift(code: string): void {
    this.down.delete(code);
  }
  moved(dx: number, dy: number): void {
    this.dx += dx;
    this.dy += dy;
    this.mouse = 0;
  }
  letGo(): void {
    this.down.clear();
    this.fresh.clear();
    this.dx = this.dy = 0;
  }

  private is(a: Act): boolean {
    const { pad } = this;
    return pad ? (DOES[a] ?? []).some((b) => (pad.buttons[b]?.value ?? 0) > 0.35) : this.map[a].some((c) => this.down.has(c) || this.fresh.has(c));
  }

  turned(dt: number): { x: number; y: number } {
    const { pad } = this;
    const k = (a: Act): number => (pad ? 0 : Number(this.is(a)));
    const r = pad ? TURNS(pad) : { x: k('lookRight') - k('lookLeft'), y: k('lookDown') - k('lookUp') };
    const to = { x: (this.dx + r.x * (pad ? 3 : 2.1) * dt) * this.speed, y: (this.dy + r.y * (pad ? 1.8 : 1.1) * dt) * this.speed * (this.flip ? -1 : 1) };
    this.dx = this.dy = 0;
    this.mouse += dt;
    // Nobody with half a keyboard has anything to turn a camera with, so it has to look after itself.
    this.helped = this.kind === 'half' ? 1.7 : this.kind === 'pad' || this.mouse > 5 ? 1 : 0;
    return to;
  }

  intent(view: number): Intent {
    const { pad } = this;
    const l = pad ? stickOf(pad) : { x: 0, y: 0 };
    const k = (a: Act): number => (pad ? 0 : Number(this.is(a)));
    return { ...push(k('right') - k('left') + l.x, k('forward') - k('back') - l.y), view, jump: this.is('jump'), dodge: this.is('dodge'), strike: this.is('strike'), ring: this.is('ring'), glimpse: this.is('glimpse') };
  }

  spent(): void {
    this.fresh.clear();
  }

  thump(strong: number, weak: number, ms: number): void {
    const v = (this.pad as unknown as { vibrationActuator?: { playEffect?: (k: string, o: object) => Promise<unknown> } } | null)?.vibrationActuator;
    v?.playEffect?.('dual-rumble', { duration: ms, strongMagnitude: strong, weakMagnitude: weak })?.catch?.(() => undefined);
  }

  /** What is written on it. */
  keyFor(act: 'ring' | 'strike' | 'jump' | 'glimpse'): string {
    return this.kind === 'pad' ? namesOn(navigator.getGamepads?.()[this.index]?.id ?? '')[act] : WRITTEN[this.kind][act];
  }
}
