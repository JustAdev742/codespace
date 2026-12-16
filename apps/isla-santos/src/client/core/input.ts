import { token } from './context';
import { Phase, type System } from './engine';

/**
 * Action-based input. Gameplay never reads raw keys: it reads actions, which are bound to
 * keyboard/mouse and to the standard gamepad layout, and can be rebound from settings.
 *
 * Buttons: down(a) is the held state; pressed(a)/released(a) are edges that stay latched
 * until the end of the first frame in which at least one fixed step ran, so both
 * fixedUpdate and update consumers see every press exactly once per frame.
 * Axes: axis(name) in [-1, 1] (or [0, 1] for triggers), keyboard and gamepad merged.
 * Look: lookDelta() returns accumulated mouse/right-stick look this frame (radians-ish units).
 */
export type Action =
  // on foot
  | 'forward' | 'back' | 'left' | 'right' | 'sprint' | 'jump' | 'crouch' | 'walk'
  | 'interact' | 'enterVehicle' | 'aim' | 'fire' | 'reload' | 'melee' | 'cover'
  | 'nextWeapon' | 'prevWeapon' | 'holster'
  // vehicle
  | 'throttle' | 'brake' | 'steerLeft' | 'steerRight' | 'handbrake' | 'horn' | 'headlights'
  | 'lookBehind' | 'radioNext' | 'radioPrev' | 'siren' | 'ascend' | 'descend' | 'yawLeft' | 'yawRight'
  // camera / ui
  | 'cameraMode' | 'map' | 'phone' | 'pause' | 'confirm' | 'cancel' | 'debugOverlay' | 'photoMode';

export type Axis = 'moveX' | 'moveY' | 'lookX' | 'lookY' | 'steer' | 'throttle' | 'brake' | 'pitch' | 'roll' | 'yaw' | 'lift';

/** KeyboardEvent.code values, plus 'Mouse0'/'Mouse1'/'Mouse2', 'WheelUp'/'WheelDown'. */
export type KeyBindings = Record<Action, string[]>;
/** Standard Gamepad API button indices. */
export type PadBindings = Partial<Record<Action, number[]>>;

export const DEFAULT_KEYS: KeyBindings = {
  forward: ['KeyW', 'ArrowUp'], back: ['KeyS', 'ArrowDown'], left: ['KeyA', 'ArrowLeft'], right: ['KeyD', 'ArrowRight'],
  sprint: ['ShiftLeft'], jump: ['Space'], crouch: ['ControlLeft', 'KeyC'], walk: ['AltLeft'],
  interact: ['KeyE'], enterVehicle: ['KeyF'], aim: ['Mouse2'], fire: ['Mouse0'], reload: ['KeyR'], melee: ['KeyQ'],
  cover: ['KeyV'], nextWeapon: ['WheelDown', 'Digit2'], prevWeapon: ['WheelUp', 'Digit1'], holster: ['KeyX'],
  throttle: ['KeyW', 'ArrowUp'], brake: ['KeyS', 'ArrowDown'], steerLeft: ['KeyA', 'ArrowLeft'], steerRight: ['KeyD', 'ArrowRight'],
  handbrake: ['Space'], horn: ['KeyH'], headlights: ['KeyL'], lookBehind: ['KeyC'], radioNext: ['Period'], radioPrev: ['Comma'],
  siren: ['KeyG'], ascend: ['ShiftLeft'], descend: ['ControlLeft'], yawLeft: ['KeyQ'], yawRight: ['KeyE'],
  cameraMode: ['KeyB'], map: ['KeyM'], phone: ['KeyP'], pause: ['Escape'], confirm: ['Enter'], cancel: ['Backspace'],
  debugOverlay: ['F3'], photoMode: ['F2'],
};

// Standard mapping: 0 A, 1 B, 2 X, 3 Y, 4 LB, 5 RB, 6 LT, 7 RT, 8 Back, 9 Start, 10 LS, 11 RS, 12-15 dpad U/D/L/R
// On foot A sprints (held) and X jumps; B is melee, or reload with a gun out (combat picks by
// context). In a vehicle A is the handbrake.
export const DEFAULT_PAD: PadBindings = {
  jump: [2], handbrake: [0], confirm: [0], enterVehicle: [3], interact: [3], cancel: [1], melee: [1], reload: [1],
  crouch: [10], sprint: [0], cover: [5], aim: [6], fire: [7], brake: [6], throttle: [7], horn: [10],
  nextWeapon: [5], prevWeapon: [4], lookBehind: [11], cameraMode: [8], pause: [9], map: [8], phone: [12],
  radioNext: [15], radioPrev: [14], headlights: [13], ascend: [5], descend: [4],
};

const DEADZONE = 0.15;
/** Radians of camera turn per mouse pixel at sensitivity 1.0 (UserSettings.mouseSensitivity scales it). */
export const BASE_MOUSE_SENSITIVITY = 0.0022;

export class Input implements System {
  readonly name = 'input';
  readonly phase = Phase.Input;

  keys: KeyBindings = structuredClone(DEFAULT_KEYS);
  pad: PadBindings = structuredClone(DEFAULT_PAD);
  mouseSensitivity = BASE_MOUSE_SENSITIVITY;
  stickSensitivity = 2.6;
  invertY = false;
  /** Set false while a text field or menu owns the keyboard. */
  gameplayEnabled = true;
  /** Which device produced the last input; UI uses it for button prompts. */
  lastDevice: 'keyboard' | 'gamepad' = 'keyboard';

  readonly #codesDown = new Set<string>();
  readonly #codesPressed = new Set<string>();
  readonly #codesReleased = new Set<string>();
  #padButtons: boolean[] = [];
  #padPrev: boolean[] = [];
  #padAxes: number[] = [];
  #lookX = 0;
  #lookY = 0;
  #frameLookX = 0;
  #frameLookY = 0;
  #element: HTMLElement | null = null;
  #listeners: Array<() => void> = [];
  #padButtonValues: number[] = [];

  attach(element: HTMLElement): void {
    this.#element = element;
    const on = <K extends keyof WindowEventMap>(t: K, fn: (e: WindowEventMap[K]) => void, opts?: AddEventListenerOptions) => {
      window.addEventListener(t, fn as EventListener, opts);
      this.#listeners.push(() => window.removeEventListener(t, fn as EventListener, opts));
    };
    on('keydown', (e) => {
      if (isTextTarget(e.target)) return;
      if (!e.repeat) this.#press(e.code);
      this.lastDevice = 'keyboard';
      if (['Space', 'ArrowUp', 'ArrowDown', 'Tab', 'F2', 'F3'].includes(e.code)) e.preventDefault();
    });
    on('keyup', (e) => this.#release(e.code));
    on('blur', () => {
      for (const c of [...this.#codesDown]) this.#release(c);
    });
    on('mousedown', (e) => {
      if (e.target !== element && !element.contains(e.target as Node)) return;
      this.#press(`Mouse${e.button}`);
      this.lastDevice = 'keyboard';
    });
    on('mouseup', (e) => this.#release(`Mouse${e.button}`));
    on('mousemove', (e) => {
      // A captured mouse looks freely. Where the host refuses the capture, holding a button on the
      // game view looks instead, so the camera is never stuck.
      if (document.pointerLockElement === element || (e.buttons !== 0 && this.#mouseHeldOnGame())) {
        this.#lookX += e.movementX * this.mouseSensitivity;
        this.#lookY += e.movementY * this.mouseSensitivity * (this.invertY ? -1 : 1);
      }
    });
    on('wheel', (e) => {
      const code = e.deltaY < 0 ? 'WheelUp' : 'WheelDown';
      this.#press(code);
      queueMicrotask(() => this.#release(code));
    }, { passive: true });
    on('contextmenu', (e) => {
      if (e.target === element) e.preventDefault();
    });
  }

  #mouseHeldOnGame(): boolean {
    for (const c of this.#codesDown) if (c.startsWith('Mouse')) return true;
    return false;
  }

  requestPointerLock(): void {
    if (this.#element && document.pointerLockElement !== this.#element) {
      const p = this.#element.requestPointerLock() as unknown as Promise<void> | undefined;
      if (p && typeof p.catch === 'function') p.catch(() => undefined);
    }
  }

  exitPointerLock(): void {
    if (document.pointerLockElement) document.exitPointerLock();
  }

  get pointerLocked(): boolean {
    return !!this.#element && document.pointerLockElement === this.#element;
  }

  // --- queries -------------------------------------------------------------

  down(a: Action): boolean {
    if (!this.gameplayEnabled && !isUiAction(a)) return false;
    for (const c of this.keys[a]) if (this.#codesDown.has(c)) return true;
    for (const b of this.pad[a] ?? []) if (this.#padButtons[b]) return true;
    return false;
  }

  pressed(a: Action): boolean {
    if (!this.gameplayEnabled && !isUiAction(a)) return false;
    for (const c of this.keys[a]) if (this.#codesPressed.has(c)) return true;
    for (const b of this.pad[a] ?? []) if (this.#padButtons[b] && !this.#padPrev[b]) return true;
    return false;
  }

  released(a: Action): boolean {
    for (const c of this.keys[a]) if (this.#codesReleased.has(c)) return true;
    for (const b of this.pad[a] ?? []) if (!this.#padButtons[b] && this.#padPrev[b]) return true;
    return false;
  }

  axis(ax: Axis): number {
    if (!this.gameplayEnabled) return 0;
    const k = (pos: Action, neg: Action) => (this.down(pos) ? 1 : 0) - (this.down(neg) ? 1 : 0);
    const stick = (i: number) => {
      const v = this.#padAxes[i] ?? 0;
      return Math.abs(v) < DEADZONE ? 0 : (v - Math.sign(v) * DEADZONE) / (1 - DEADZONE);
    };
    const trig = (i: number) => (this.#padButtonValues[i] ?? 0);
    const clamp = (v: number) => Math.max(-1, Math.min(1, v));
    switch (ax) {
      case 'moveX': return clamp(k('right', 'left') + stick(0));
      case 'moveY': return clamp(k('forward', 'back') - stick(1));
      case 'steer': return clamp(k('steerRight', 'steerLeft') + stick(0));
      case 'throttle': return Math.max(this.down('throttle') && this.#codesAnyDown('throttle') ? 1 : 0, trig(7));
      case 'brake': return Math.max(this.down('brake') && this.#codesAnyDown('brake') ? 1 : 0, trig(6));
      case 'pitch': return clamp(k('forward', 'back') - stick(1));
      case 'roll': return clamp(k('right', 'left') + stick(0));
      case 'yaw': return clamp(k('yawRight', 'yawLeft'));
      case 'lift': return clamp(k('ascend', 'descend') + trig(7) - trig(6));
      case 'lookX': return stick(2);
      case 'lookY': return stick(3) * (this.invertY ? -1 : 1);
    }
  }

  /** Mouse + right-stick look accumulated over the last frame. */
  lookDelta(): { x: number; y: number } {
    return { x: this.#frameLookX, y: this.#frameLookY };
  }

  // --- System --------------------------------------------------------------

  update(dt: number): void {
    this.#pollGamepad();
    const sx = this.axis('lookX');
    const sy = this.axis('lookY');
    this.#frameLookX = this.#lookX + sx * this.stickSensitivity * dt;
    this.#frameLookY = this.#lookY + sy * this.stickSensitivity * dt;
    this.#lookX = 0;
    this.#lookY = 0;
  }

  lateUpdate(): void {
    // Edges are consumed by the end of the frame.
    this.#codesPressed.clear();
    this.#codesReleased.clear();
    this.#padPrev = this.#padButtons.slice();
  }

  dispose(): void {
    for (const off of this.#listeners) off();
    this.#listeners = [];
  }

  // --- internals -----------------------------------------------------------

  #codesAnyDown(a: Action): boolean {
    for (const c of this.keys[a]) if (this.#codesDown.has(c)) return true;
    for (const b of this.pad[a] ?? []) if (this.#padButtons[b]) return true;
    return false;
  }

  #press(code: string): void {
    if (!this.#codesDown.has(code)) this.#codesPressed.add(code);
    this.#codesDown.add(code);
  }

  #release(code: string): void {
    if (this.#codesDown.delete(code)) this.#codesReleased.add(code);
  }

  #pollGamepad(): void {
    const pads = typeof navigator !== 'undefined' && navigator.getGamepads ? navigator.getGamepads() : [];
    const gp = Array.from(pads).find((p): p is Gamepad => !!p && p.connected);
    if (!gp) {
      this.#padButtons = [];
      this.#padAxes = [];
      this.#padButtonValues = [];
      return;
    }
    this.#padButtons = gp.buttons.map((b) => b.pressed);
    this.#padButtonValues = gp.buttons.map((b) => b.value);
    this.#padAxes = gp.axes.slice();
    if (this.#padButtons.some(Boolean) || this.#padAxes.some((v) => Math.abs(v) > 0.3)) this.lastDevice = 'gamepad';
  }
}

function isUiAction(a: Action): boolean {
  return a === 'pause' || a === 'confirm' || a === 'cancel' || a === 'debugOverlay' || a === 'map' || a === 'phone';
}

function isTextTarget(t: EventTarget | null): boolean {
  if (!(t instanceof HTMLElement)) return false;
  return t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.isContentEditable;
}

export const InputToken = token<Input>('input');
