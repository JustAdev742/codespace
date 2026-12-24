// Keyboard and mouse, or a gamepad, or ten fingers and a pane of glass, turned into what she is trying to do.

import type { Intent } from '../sim/types.ts';
import { clamp } from '../sim/vec.ts';
import { Glass, arrange, type Patch } from './glass.ts';

export type Act = 'forward' | 'back' | 'left' | 'right' | 'lookLeft' | 'lookRight' | 'lookUp' | 'lookDown' | 'jump' | 'dodge' | 'strike' | 'ring' | 'glimpse' | 'pause';
export type Nav = 'up' | 'down' | 'left' | 'right' | 'ok' | 'back' | 'pause';
export type Device = 'keys' | 'pad' | 'touch';

/** What anybody has to have to be somebody. */
export interface Hands {
  /** How much the camera ought to help them. */
  helped: number;
  /** How far they have turned it since this was last asked. */
  turned(dt: number): { x: number; y: number };
  /** What they are trying to do, looking that way. */
  intent(view: number): Intent;
  /** Everything they tapped has been seen. */
  spent(): void;
  /** Something they ought to be able to feel. */
  thump(strong: number, weak: number, ms: number): void;
}

/** Physical keys, so that they sit under the same fingers on every layout. */
export const KEYS: Record<Act, readonly string[]> = {
  forward: ['KeyW'],
  back: ['KeyS'],
  left: ['KeyA'],
  right: ['KeyD'],
  lookLeft: ['ArrowLeft'],
  lookRight: ['ArrowRight'],
  lookUp: ['ArrowUp'],
  lookDown: ['ArrowDown'],
  jump: ['Space'],
  dodge: ['ShiftLeft', 'ShiftRight'],
  strike: ['Mouse0', 'KeyJ'],
  ring: ['KeyE', 'KeyK', 'Mouse1'],
  glimpse: ['Mouse2', 'KeyQ', 'KeyL'],
  pause: ['Escape', 'KeyP'],
};

/** Standard gamepad buttons. */
const PAD: Partial<Record<Act, readonly number[]>> = {
  jump: [0],
  dodge: [1, 5],
  strike: [2],
  ring: [3, 7],
  glimpse: [6, 4],
  pause: [9],
};
const GLASS: Partial<Record<Act, Patch>> = { jump: 'jump', dodge: 'dodge', strike: 'strike', ring: 'ring', glimpse: 'glimpse' };
const PAD_NAV: readonly (readonly [number, Nav])[] = [
  [12, 'up'],
  [13, 'down'],
  [14, 'left'],
  [15, 'right'],
  [0, 'ok'],
  [1, 'back'],
  [9, 'pause'],
];

export const MOUSE = 0.00235;
const DEAD = 0.17;

/** A stick's push, with the slack taken out of the middle. */
function stick(x: number, y: number): { x: number; y: number } {
  const m = Math.hypot(x, y);
  if (m < DEAD) return { x: 0, y: 0 };
  const k = Math.min(1, (m - DEAD) / (0.96 - DEAD)) / m;
  return { x: x * k, y: y * k };
}

export class Input implements Hands {
  device: Device = 'keys';
  /** How much the camera ought to help: 0 for somebody with a hand on a mouse, 1 with a stick or with keys alone, and more for a thumb that has everything else to do as well. */
  helped = 1;
  /** False while a menu has the keys. */
  live = false;
  /** How fast the camera turns, and which way is up. */
  speed = 1;
  flip = false;
  onNav: (n: Nav) => void = () => undefined;
  onDevice: (d: Device) => void = () => undefined;
  /** The browser has given the mouse back. */
  onLost: () => void = () => undefined;
  /** The mouse stays on the page: what counts is where it is on it, and the same for a finger. */
  free = false;
  /** Where that is, and whether it is down. `again` is for a finger that has come down where the last one went up. */
  readonly point = { x: 0, y: 0, down: false, finger: false, again: false, at: -1e9 };
  /** Where fingers are, and where on the page a touch is. */
  readonly glass = new Glass(arrange(innerWidth, innerHeight));
  spot: (e: { clientX: number; clientY: number }) => { x: number; y: number } = (e) => ({ x: e.clientX, y: e.clientY });

  private readonly down = new Set<string>();
  private readonly fresh = new Set<string>();
  private readonly at: HTMLElement;
  private dx = 0;
  private dy = 0;
  private mouse = 99;
  private padWas: boolean[] = [];
  private stickWas = '';
  private repeat = 0;
  private padId = '';
  /** The browser won't lend us the mouse, so it is followed about instead. */
  private loose = false;
  /** When a finger last did anything. For a little while afterwards there is a mouse that isn't there. */
  private touched = -9999;
  /** And a key, or a stick. */
  private keyed = -1e8;

  constructor(at: HTMLElement) {
    this.at = at;
    window.addEventListener('keydown', (e) => {
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      this.use('keys');
      // If it was what sent a menu away, that is all it was for.
      if (!this.live || e.defaultPrevented) return;
      if (e.code === 'Space' || e.code.startsWith('Arrow') || e.code === 'Tab') e.preventDefault();
      if (e.repeat) return;
      this.keyed = performance.now();
      if (KEYS.pause.includes(e.code)) {
        this.onNav('pause');
        return;
      }
      this.press(e.code);
    });
    window.addEventListener('keyup', (e) => this.down.delete(e.code));
    window.addEventListener('blur', () => this.letGo());
    this.feel();
    at.addEventListener('mousedown', (e) => {
      if (this.ghost(e)) return;
      this.use('keys');
      if (!this.live) return;
      e.preventDefault();
      if (this.free) {
        this.put(e, false);
        this.point.down = true;
      } else if (!this.locked && e.isTrusted) {
        const loose = this.loose;
        this.grab();
        if (!loose) return;
      }
      this.press(`Mouse${e.button}`);
    });
    window.addEventListener('mouseup', (e) => {
      this.down.delete(`Mouse${e.button}`);
      if (!this.ghost(e)) this.point.down = false;
    });
    window.addEventListener('contextmenu', (e) => {
      if (this.live) e.preventDefault();
    });
    window.addEventListener('mousemove', (e) => {
      if (this.ghost(e)) return;
      if (this.free) return this.put(e, false);
      if (!this.live || (!this.locked && !this.loose && e.isTrusted)) return;
      // Some browsers report one enormous jump as the pointer is taken.
      if (Math.abs(e.movementX) > 600 || Math.abs(e.movementY) > 600) return;
      this.dx += e.movementX * MOUSE;
      this.dy += e.movementY * MOUSE;
      if (e.movementX || e.movementY) this.mouse = 0;
    });
    document.addEventListener('pointerlockchange', () => {
      if (this.locked) this.loose = false;
      else if (this.live) this.onLost();
    });
  }

  /** After a tap a browser pretends that there was a mouse. */
  private ghost(e: MouseEvent): boolean {
    return e.isTrusted && performance.now() - this.touched < 900;
  }

  private feel(): void {
    const { glass } = this;
    const finger = (e: PointerEvent): boolean => {
      if (e.pointerType !== 'touch') return false;
      this.touched = performance.now();
      return true;
    };
    window.addEventListener(
      'pointerdown',
      (e) => {
        if (!finger(e)) return;
        this.use('touch');
        if (!this.live) return;
        e.preventDefault();
        const { x, y } = this.spot(e);
        if (this.free) {
          const { point } = this;
          point.again = point.finger && Math.hypot(point.x - x, point.y - y) < 34;
          this.put(e, true);
          point.down = true;
          return;
        }
        if (glass.down(e.pointerId, x, y) === 'pause') this.onNav('pause');
      },
      { capture: true },
    );
    window.addEventListener(
      'pointermove',
      (e) => {
        if (!finger(e) || !this.live) return;
        const { x, y } = this.spot(e);
        if (this.free) this.put(e, true);
        else glass.move(e.pointerId, x, y);
      },
      { capture: true },
    );
    for (const end of ['pointerup', 'pointercancel'] as const) window.addEventListener(end, (e) => finger(e) && (glass.up(e.pointerId), (this.point.down = false)), { capture: true });
    // Nor should it scroll, or zoom, or go back a page, or want to know whether anybody would like to look a word up.
    const no = (e: Event): void => {
      if (this.live && e.cancelable) e.preventDefault();
    };
    for (const t of ['touchstart', 'touchmove', 'gesturestart', 'dblclick'] as const) window.addEventListener(t, no, { passive: false });
  }

  private put(e: { clientX: number; clientY: number }, finger: boolean): void {
    const { x, y } = this.spot(e);
    Object.assign(this.point, { x, y, finger, at: performance.now() });
  }

  /** Whoever it is would sooner point at things than push them about. */
  get pointing(): boolean {
    return this.device !== 'pad' && this.point.at > this.keyed;
  }

  /** Which way somebody is pushing, with whatever they have. */
  walk(): { x: number; y: number } {
    const p = this.pad();
    const l = p ? stick(p.axes[0] ?? 0, p.axes[1] ?? 0) : { x: 0, y: 0 };
    const b = (n: number): number => (p?.buttons[n]?.pressed ? 1 : 0);
    const k = (...a: Act[]): number => (a.some((x) => KEYS[x].some((c) => this.down.has(c) || this.fresh.has(c))) ? 1 : 0);
    return { x: clamp(k('right', 'lookRight') - k('left', 'lookLeft') + l.x + b(15) - b(14), -1, 1), y: clamp(k('forward', 'lookUp') - k('back', 'lookDown') - l.y + b(12) - b(13), -1, 1) };
  }

  /** Leaning on something, with a button or a finger or a key. */
  get pressing(): boolean {
    const p = this.pad();
    return this.is('strike', p) || this.is('ring', p) || this.is('jump', p) || this.down.has('Enter') || this.fresh.has('Enter') || (this.free && this.point.finger && this.point.down);
  }

  get locked(): boolean {
    return document.pointerLockElement === this.at;
  }

  /** Asks for the mouse. It is only ever given straight after a click or a key. */
  grab(): void {
    if (this.locked || !this.at.requestPointerLock) return;
    try {
      const p = this.at.requestPointerLock() as unknown as Promise<void> | undefined;
      p?.catch?.((e: unknown) => {
        // Until it is lent, the mouse is followed about. "Not so soon after Escape" passes in a second or so.
        this.loose = true;
        if (e instanceof DOMException && /exit/i.test(e.message)) setTimeout(() => this.live && this.device === 'keys' && this.grab(), 1350);
      });
    } catch {
      this.loose = true;
    }
  }

  release(): void {
    if (this.locked) document.exitPointerLock();
    this.letGo();
  }

  private letGo(): void {
    this.down.clear();
    this.fresh.clear();
    this.glass.letGo();
    this.dx = this.dy = 0;
  }

  private press(code: string): void {
    this.down.add(code);
    this.fresh.add(code);
  }

  private use(d: Device): void {
    if (this.device === d) return;
    this.device = d;
    this.onDevice(d);
  }

  private pad(): Gamepad | null {
    const list = navigator.getGamepads?.() ?? [];
    let best: Gamepad | null = null;
    for (const p of list) if (p?.connected && (!best || p.timestamp > best.timestamp)) best = p;
    return best;
  }

  /** Whatever is painted on the button that rings the Tongue. On glass it is a picture of the Tongue already. */
  get ringKey(): string | null {
    return this.keyFor('ring');
  }

  /** What to press, as it is written on the thing itself. Nothing at all is written on glass. */
  keyFor(act: 'ring' | 'strike' | 'jump'): string | null {
    if (this.device === 'touch') return null;
    if (this.device === 'keys') return { ring: 'E', strike: 'Click', jump: 'Space' }[act];
    return /054c|sony|dual|playstation/i.test(this.padId) ? { ring: '△', strike: '□', jump: '×' }[act] : { ring: 'Y', strike: 'X', jump: 'A' }[act];
  }

  /** And the one for looking, which is also the one for pulling. */
  get glimpseKey(): string | null {
    if (this.device === 'touch') return null;
    if (this.device === 'keys') return 'Q';
    return /054c|sony|dual|playstation/i.test(this.padId) ? 'L2' : 'LT';
  }

  private is(a: Act, pad: Gamepad | null): boolean {
    if (KEYS[a].some((k) => this.down.has(k) || this.fresh.has(k))) return true;
    const patch = GLASS[a];
    if (patch && this.glass.is(patch)) return true;
    return (PAD[a] ?? []).some((b) => (pad?.buttons[b]?.value ?? 0) > 0.35);
  }

  /** Call once a frame, before anything else. Tells the menus about the pad. */
  poll(dt: number): void {
    this.mouse += dt;
    this.glass.still += dt;
    const p = this.pad();
    if (!p) return;
    this.padId = p.id;
    const now = p.buttons.map((b) => b.value > 0.35);
    const l = stick(p.axes[0] ?? 0, p.axes[1] ?? 0);
    const r = stick(p.axes[2] ?? 0, p.axes[3] ?? 0);
    if (now.some(Boolean) || l.x || l.y || r.x || r.y) this.use('pad');
    for (const [b, n] of PAD_NAV) if (now[b] && !this.padWas[b]) this.onNav(n);
    this.padWas = now;
    // The stick walks through a menu too, and keeps walking if it is held.
    const dir = Math.abs(l.y) > 0.6 ? (l.y < 0 ? 'up' : 'down') : Math.abs(l.x) > 0.6 ? (l.x < 0 ? 'left' : 'right') : '';
    this.repeat -= dt;
    if (dir && (dir !== this.stickWas || this.repeat <= 0)) {
      this.repeat = dir === this.stickWas ? 0.14 : 0.38;
      if (!this.live) this.onNav(dir as Nav);
    }
    this.stickWas = dir;
  }

  /** How far the player has turned the camera since this was last asked. */
  turned(dt: number): { x: number; y: number } {
    const p = this.pad();
    const r = p ? stick(p.axes[2] ?? 0, p.axes[3] ?? 0) : { x: 0, y: 0 };
    const curve = (v: number): number => Math.sign(v) * Math.abs(v) ** 1.6;
    const k = (a: Act): number => (KEYS[a].some((c) => this.down.has(c) || this.fresh.has(c)) ? 1 : 0);
    const slid = this.glass.looked();
    const x = this.dx + slid.x + (curve(r.x) * 3 + (k('lookRight') - k('lookLeft')) * 2.1) * dt;
    const y = this.dy + slid.y + (curve(r.y) * 1.8 + (k('lookDown') - k('lookUp')) * 1.1) * dt;
    this.dx = this.dy = 0;
    this.helped = this.device === 'touch' ? 1.7 : this.device === 'pad' || this.mouse > 5 ? 1 : 0;
    return { x: x * this.speed, y: y * this.speed * (this.flip ? -1 : 1) };
  }

  intent(view: number): Intent {
    const p = this.pad();
    const l = p ? stick(p.axes[0] ?? 0, p.axes[1] ?? 0) : { x: 0, y: 0 };
    const k = (a: Act): number => (this.is(a, null) ? 1 : 0);
    const thumb = this.glass.stick;
    let mx = k('right') - k('left') + l.x + thumb.mx;
    let my = k('forward') - k('back') - l.y + thumb.my;
    const m = Math.hypot(mx, my);
    if (m > 1) {
      mx /= m;
      my /= m;
    }
    return { mx: clamp(mx, -1, 1), my: clamp(my, -1, 1), view, jump: this.is('jump', p), dodge: this.is('dodge', p), strike: this.is('strike', p), ring: this.is('ring', p), glimpse: this.is('glimpse', p) };
  }

  /** The world has seen every key that was tapped, however briefly. */
  spent(): void {
    this.fresh.clear();
    this.glass.spent();
  }

  /** A thump in the hands, for those whose hands are holding something that thumps. */
  thump(strong: number, weak: number, ms: number): void {
    if (this.device === 'touch') {
      if (strong > 0.3) navigator.vibrate?.(Math.round(ms * (0.12 + 0.3 * strong)));
      return;
    }
    if (this.device !== 'pad') return;
    const v = (this.pad() as unknown as { vibrationActuator?: { playEffect?: (k: string, o: object) => Promise<unknown> } } | null)?.vibrationActuator;
    v?.playEffect?.('dual-rumble', { duration: ms, strongMagnitude: strong, weakMagnitude: weak })?.catch?.(() => undefined);
  }
}
