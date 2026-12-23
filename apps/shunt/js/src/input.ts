/**
 * Keyboard, gamepad and steering wheel for one player.
 *
 * ```ts
 * const input = new PlayerInput();
 * input.onPress('KeyR', () => car.place(start));
 * function frame(dt) { input.poll(car.controls); world.step(dt); }
 * ```
 *
 * This only reads the devices. What makes a key drivable (how fast the hands turn, how far they turn at speed, how a pedal is
 * pressed) happens in the physics core, for every engine alike: `controls.device` tells it what it is dealing with.
 */
import type { Controls } from './types';

const wheelName = /wheel|G25|G27|G29|G920|G923|T80|T150|T248|T300|T500|TMX|TS-|fanatec|moza|simagic|driving force/i;
const deadzone = (x: number, d: number): number => (Math.abs(x) < d ? 0 : (x - Math.sign(x) * d) / (1 - d));

export interface Keys { left: string[]; right: string[]; throttle: string[]; brake: string[]; handbrake: string[]; clutch: string[] }

export class PlayerInput {
  /** Which keys do what, as `KeyboardEvent.code`. */
  readonly keys: Keys = { left: ['KeyA', 'ArrowLeft'], right: ['KeyD', 'ArrowRight'], throttle: ['KeyW', 'ArrowUp'], brake: ['KeyS', 'ArrowDown'], handbrake: ['Space'], clutch: ['ShiftLeft'] };
  /** Fraction of a wheel's own travel that gives full steering lock. */
  wheelRange = 0.6;
  /** What was touched last. */
  device: Controls['device'] = 'keyboard';
  private down = new Set<string>(); private before: boolean[] = []; private presses = new Map<string, () => void>(); private buttons = new Map<number, () => void>();
  /** Axis values when a wheel was first seen, so that pedals resting at either end work. */
  private rest = new Map<number, number[]>(); private off = new AbortController();

  constructor(target: Window = window) {
    const signal = this.off.signal;
    target.addEventListener('keydown', e => {
      if (e.ctrlKey || e.metaKey || e.altKey) return; const t = e.target as HTMLElement | null, typing = !!t && (t.tagName === 'INPUT' || t.tagName === 'SELECT' || t.tagName === 'TEXTAREA' || t.isContentEditable); if (typing && e.code !== 'Escape') return;
      if (/^(Arrow|Space)/.test(e.code) && t?.tagName !== 'BUTTON') e.preventDefault(); if (!e.repeat) this.presses.get(e.code)?.(); this.down.add(e.code); this.device = 'keyboard';
    }, { signal });
    target.addEventListener('keyup', e => this.down.delete(e.code), { signal }); target.addEventListener('blur', () => this.down.clear(), { signal });
  }
  dispose(): void { this.off.abort(); }
  /** Calls `f` when this key (`KeyboardEvent.code`) goes down. */
  onPress(code: string, f: () => void): this { this.presses.set(code, f); return this; }
  /** Calls `f` when this button of a gamepad or wheel goes down (numbers of the standard gamepad layout). */
  onButton(button: number, f: () => void): this { this.buttons.set(button, f); return this; }
  held(code: string): boolean { return this.down.has(code); }
  /** Forgets held keys, e.g. after a menu took the focus. */
  clear(): void { this.down.clear(); }

  /** Writes what the player does into `c`: call it once per frame, before world.step(). The choice of gear stays with you. */
  poll(c: Controls): void {
    const k = (codes: string[]) => (codes.some(x => this.down.has(x)) ? 1 : 0), K = this.keys;
    let steer = k(K.left) - k(K.right), throttle = k(K.throttle), brake = k(K.brake), handbrake = k(K.handbrake), clutch = k(K.clutch), pad: Gamepad | null = null;
    for (const g of navigator.getGamepads?.() ?? []) if (g?.connected) { pad = g; break; }
    if (pad) {
      if (wheelName.test(pad.id) || pad.mapping !== 'standard') {
        const rest = this.rest.get(pad.index) ?? [...pad.axes]; this.rest.set(pad.index, rest); const axes = pad.axes;
        const pedal = (i: number) => { const x = axes[i], r = rest[i]; return x === undefined || Math.abs(r) < 0.5 ? 0 : Math.max(0, Math.min(1, (r - x) / (2 * r))); };
        const s = Math.max(-1, Math.min(1, -axes[0] / this.wheelRange)), t = pedal(2), b = pedal(5) || pedal(3), cl = pedal(1);
        if (Math.abs(s) > 0.01 || t > 0.02 || b > 0.02) this.device = 'wheel'; if (this.device === 'wheel') { steer = s; throttle = t; brake = b; clutch = cl; }
      } else {
        const s = -deadzone(pad.axes[0], 0.08), t = pad.buttons[7]?.value ?? 0, b = pad.buttons[6]?.value ?? 0;
        if (Math.abs(s) > 0.05 || t > 0.05 || b > 0.05) this.device = 'gamepad'; if (this.device === 'gamepad') { steer = s; throttle = t; brake = b; handbrake = pad.buttons[0]?.value ?? 0; clutch = pad.buttons[1]?.value ?? 0; }
      }
      for (const [i, f] of this.buttons) { const now = !!pad.buttons[i]?.pressed; if (now && !this.before[i]) f(); this.before[i] = now; }
    }
    c.device = this.device; c.steer = steer; c.throttle = throttle; c.brake = brake; c.handbrake = handbrake; c.clutch = clutch;
  }
  /** Shakes a gamepad: `low` for the body and impacts, `high` for sliding tires, 0 to 1. */
  rumble(low: number, high: number): void {
    if (this.device !== 'gamepad') return;
    for (const g of navigator.getGamepads?.() ?? []) { const v = g?.vibrationActuator as unknown as { playEffect?: (t: string, o: object) => Promise<unknown> } | undefined; v?.playEffect?.('dual-rumble', { duration: 60, strongMagnitude: Math.min(1, low), weakMagnitude: Math.min(1, high) }).catch(() => undefined); }
  }
}
