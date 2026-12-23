// Keyboard, gamepad and steering wheel. This layer only reads devices; the shaping
// that makes keys drivable happens inside the physics core (core/src/driver.cpp).
import type { Controls } from 'shunt-physics';

export type Action = 'reset' | 'recover' | 'camera' | 'slow' | 'replay' | 'telemetry' | 'overlay' | 'menu' | 'hud' | 'gearUp' | 'gearDown' | 'manual' | 'nextCar' | 'mute' | 'tuning' | 'stress' | 'trailer';

const keyActions: Record<string, Action> = {
  KeyR: 'reset', KeyG: 'recover', KeyC: 'camera', KeyQ: 'slow', KeyP: 'replay', KeyT: 'telemetry', KeyF: 'overlay', Escape: 'menu', KeyH: 'hud',
  KeyE: 'gearUp', KeyZ: 'gearDown', KeyX: 'manual', KeyV: 'nextCar', KeyM: 'mute', KeyU: 'tuning', KeyB: 'stress', KeyJ: 'trailer',
};
const padActions: [number, Action][] = [[3, 'reset'], [2, 'camera'], [5, 'gearUp'], [4, 'gearDown'], [9, 'menu'], [8, 'replay'], [12, 'nextCar'], [13, 'slow']];
const wheelName = /wheel|G25|G27|G29|G920|G923|T80|T150|T248|T300|T500|TMX|TS-|fanatec|moza|simagic|driving force/i;

const deadzone = (x: number, d: number): number => (Math.abs(x) < d ? 0 : (x - Math.sign(x) * d) / (1 - d));

export class Input {
  private down = new Set<string>();
  private padBefore: boolean[] = [];
  private handlers = new Map<Action, () => void>();
  /** Axis values when a wheel was first seen, so that pedals resting at either end work. */
  private wheelRest = new Map<number, number[]>();
  /** Fraction of a wheel's own travel that gives full steering lock. */
  wheelRange = 0.6;
  /** Set by scripts and tests to drive instead of the devices. */
  override: Partial<Controls> | null = null;
  device: Controls['device'] = 'keyboard';

  constructor(target: Window) {
    target.addEventListener('keydown', e => {
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      const t = e.target as HTMLElement | null;
      if (t && (t.tagName === 'INPUT' || t.tagName === 'SELECT') && e.code !== 'Escape') return;
      if (/^(Arrow|Space)/.test(e.code) && t?.tagName !== 'BUTTON') e.preventDefault();
      if (!e.repeat) { const a = keyActions[e.code]; if (a) this.handlers.get(a)?.(); }
      this.down.add(e.code); this.device = 'keyboard';
    });
    target.addEventListener('keyup', e => this.down.delete(e.code));
    target.addEventListener('blur', () => this.down.clear());
  }
  on(a: Action, f: () => void): this { this.handlers.set(a, f); return this; }
  /** Forget held keys, e.g. after a menu took the focus. */
  clear(): void { this.down.clear(); }

  /** Writes the player's demands into `c`. Gear selection stays with the caller. */
  poll(c: Controls): void {
    const k = (...codes: string[]) => (codes.some(x => this.down.has(x)) ? 1 : 0);
    let steer = k('KeyA', 'ArrowLeft') - k('KeyD', 'ArrowRight'), throttle = k('KeyW', 'ArrowUp'), brake = k('KeyS', 'ArrowDown'), handbrake = k('Space'), clutch = k('ShiftLeft');
    let pad: Gamepad | null = null;
    for (const g of navigator.getGamepads?.() ?? []) if (g?.connected) { pad = g; break; }
    if (pad) {
      const isWheel = wheelName.test(pad.id), standard = pad.mapping === 'standard';
      if (isWheel || !standard) {
        const rest = this.wheelRest.get(pad.index) ?? [...pad.axes]; this.wheelRest.set(pad.index, rest);
        const pedal = (i: number) => { const x = pad.axes[i], r = rest[i]; if (x === undefined || Math.abs(r) < 0.5) return 0; return Math.max(0, Math.min(1, (r - x) / (2 * r))); };
        const s = Math.max(-1, Math.min(1, -pad.axes[0] / this.wheelRange)), t = pedal(2), b = pedal(5) || pedal(3), cl = pedal(1);
        if (Math.abs(s) > 0.01 || t > 0.02 || b > 0.02) this.device = 'wheel';
        if (this.device === 'wheel') { steer = s; throttle = t; brake = b; clutch = cl; }
      } else {
        const s = -deadzone(pad.axes[0], 0.08), t = pad.buttons[7]?.value ?? 0, b = pad.buttons[6]?.value ?? 0;
        if (Math.abs(s) > 0.05 || t > 0.05 || b > 0.05) this.device = 'gamepad';
        if (this.device === 'gamepad') { steer = s; throttle = t; brake = b; handbrake = pad.buttons[0]?.value ?? 0; clutch = pad.buttons[1]?.value ?? 0; }
      }
      for (const [i, a] of padActions) { const now = !!pad.buttons[i]?.pressed; if (now && !this.padBefore[i]) this.handlers.get(a)?.(); this.padBefore[i] = now; }
    }
    c.device = this.device; c.steer = steer; c.throttle = throttle; c.brake = brake; c.handbrake = handbrake; c.clutch = clutch;
    if (this.override) Object.assign(c, this.override);
  }
  get lookBack(): boolean { return this.down.has('Tab') || this.down.has('KeyN'); }

  /** Vibration on a standard gamepad: `low` for body and impacts, `high` for tire slip. */
  rumble(low: number, high: number): void {
    if (this.device !== 'gamepad') return;
    for (const g of navigator.getGamepads?.() ?? []) {
      const v = g?.vibrationActuator as unknown as { playEffect?: (t: string, o: object) => Promise<unknown> } | undefined;
      v?.playEffect?.('dual-rumble', { duration: 60, strongMagnitude: Math.min(1, low), weakMagnitude: Math.min(1, high) }).catch(() => undefined);
    }
  }
}
