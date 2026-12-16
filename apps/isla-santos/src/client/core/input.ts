import { token } from './context';
import { touchFirstDevice } from './device';
import { Phase, type System } from './engine';

/**
 * Action-based input. Gameplay never reads raw keys: it reads actions, which are bound to
 * keyboard/mouse and to the standard gamepad layout, and can be rebound from settings.
 *
 * Buttons: down(a) is the held state; pressed(a)/released(a) are edges. Every reader sees each
 * edge exactly once, whichever engine callback it reads from:
 *  - in update / lateUpdate: during the one frame that follows the press;
 *  - in fixedUpdate: during the first fixed step after the press, however many frames pass
 *    before that step runs (a display faster than the 60 Hz simulation has frames with none)
 *    and however many steps a slow frame runs.
 * A press made while the game is paused or a menu owns the keyboard is never replayed later.
 * Axes: axis(name) in [-1, 1] (or [0, 1] for triggers), keyboard and gamepad merged.
 * Look: lookDelta() returns accumulated mouse/right-stick look this frame (radians-ish units).
 *
 * Touch screens have no keys: the UI draws a stick and buttons (ui/touch) and feeds them in here
 * as a third device, through setVirtual / setVirtualStick / addLook. Readers see no difference.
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
/** Radians of camera turn per CSS pixel of a dragged finger at sensitivity 1.0: a thumb's sweep turns the view a quarter. */
export const BASE_TOUCH_SENSITIVITY = 0.0052;
/** Mouse events this soon after a touch were made up by the browser from that touch (ms). */
const AFTER_TOUCH_MS = 900;

export type InputDevice = 'keyboard' | 'gamepad' | 'touch';

export class Input implements System {
  readonly name = 'input';
  readonly phase = Phase.Input;

  keys: KeyBindings = structuredClone(DEFAULT_KEYS);
  pad: PadBindings = structuredClone(DEFAULT_PAD);
  mouseSensitivity = BASE_MOUSE_SENSITIVITY;
  touchSensitivity = BASE_TOUCH_SENSITIVITY;
  stickSensitivity = 2.6;
  invertY = false;
  /** Set false while a text field or menu owns the keyboard. */
  gameplayEnabled = true;
  /** Which device produced the last input; UI uses it for button prompts and on-screen controls. */
  lastDevice: InputDevice = 'keyboard';

  readonly #codesDown = new Set<string>();
  /** Edges for per-frame readers (update, lateUpdate): cleared at the end of every frame. */
  readonly #framePressed = new Set<string>();
  readonly #frameReleased = new Set<string>();
  /** Edges for fixed-step readers: kept until one fixed step has seen them. */
  readonly #fixedPressed = new Set<string>();
  readonly #fixedReleased = new Set<string>();
  /** True while the engine runs the fixed steps of the current frame. */
  #inFixed = false;
  /** A fixed step ran in the current frame. */
  #fixedRan = false;
  #frameBegun = false;
  /** The current frame advanced no game time (paused). */
  #frozen = false;
  #padButtons: boolean[] = [];
  #padAxes: number[] = [];
  #lookX = 0;
  #lookY = 0;
  #frameLookX = 0;
  #frameLookY = 0;
  #element: HTMLElement | null = null;
  #listeners: Array<() => void> = [];
  #padButtonValues: number[] = [];
  /** The on-screen stick: x to the right, y forward. */
  #stickX = 0;
  #stickY = 0;
  /** When a finger last touched the screen (performance.now()). */
  #touchAt = -Infinity;

  attach(element: HTMLElement): void {
    this.#element = element;
    if (touchFirstDevice()) this.lastDevice = 'touch';
    const on = <K extends keyof WindowEventMap>(t: K, fn: (e: WindowEventMap[K]) => void, opts?: AddEventListenerOptions) => {
      window.addEventListener(t, fn as EventListener, opts);
      this.#listeners.push(() => window.removeEventListener(t, fn as EventListener, opts));
    };
    // A finger (or a pen) on the screen is the device in use. Browsers follow a touch with
    // made-up mouse events for pages that know no better: those are not a mouse.
    on('pointerdown', (e) => {
      if (e.pointerType === 'mouse') return;
      this.#touchAt = performance.now();
      this.lastDevice = 'touch';
    }, { capture: true });
    on('touchend', () => {
      this.#touchAt = performance.now();
    }, { capture: true, passive: true });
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
      if (this.#afterTouch()) return;
      if (e.target !== element && !element.contains(e.target as Node)) return;
      this.#press(`Mouse${e.button}`);
      this.lastDevice = 'keyboard';
    });
    on('mouseup', (e) => this.#release(`Mouse${e.button}`));
    on('mousemove', (e) => {
      if (this.#afterTouch()) return;
      // A mouse that really moves takes over from the touch screen (a laptop with both).
      if (this.lastDevice === 'touch' && (e.movementX !== 0 || e.movementY !== 0)) this.lastDevice = 'keyboard';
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

  #afterTouch(): boolean {
    return performance.now() - this.#touchAt < AFTER_TOUCH_MS;
  }

  requestPointerLock(): void {
    const el = this.#element;
    // A touch screen has no pointer to capture, and some phones have no such call at all.
    if (!el || this.lastDevice === 'touch' || typeof el.requestPointerLock !== 'function') return;
    if (document.pointerLockElement !== el) {
      const p = el.requestPointerLock() as unknown as Promise<void> | undefined;
      if (p && typeof p.catch === 'function') p.catch(() => undefined);
    }
  }

  exitPointerLock(): void {
    if (document.pointerLockElement) document.exitPointerLock();
  }

  get pointerLocked(): boolean {
    return !!this.#element && document.pointerLockElement === this.#element;
  }

  // --- on-screen controls (touch) --------------------------------------------------------------

  /** An on-screen button for an action is held (true) or let go (false). */
  setVirtual(a: Action, down: boolean): void {
    if (down) {
      this.#press(virtualCode(a));
      this.lastDevice = 'touch';
    } else this.#release(virtualCode(a));
  }

  /** The on-screen stick, each in [-1, 1]: x to the right, y forward. Moves on foot and steers. */
  setVirtualStick(x: number, y: number): void {
    this.#stickX = Math.max(-1, Math.min(1, x));
    this.#stickY = Math.max(-1, Math.min(1, y));
    if (x !== 0 || y !== 0) this.lastDevice = 'touch';
  }

  /** A finger dragged over the view turns the camera: the drag in CSS pixels. */
  addLook(dx: number, dy: number): void {
    this.#lookX += dx * this.touchSensitivity;
    this.#lookY += dy * this.touchSensitivity * (this.invertY ? -1 : 1);
  }

  /** Let go of every on-screen control (the layer that draws them went away). */
  releaseVirtual(): void {
    for (const c of [...this.#codesDown]) if (c.startsWith(VIRTUAL)) this.#release(c);
    this.#stickX = this.#stickY = 0;
  }

  // --- queries -------------------------------------------------------------

  down(a: Action): boolean {
    if (!this.gameplayEnabled && !isUiAction(a)) return false;
    return this.#codesAnyDown(a);
  }

  pressed(a: Action): boolean {
    if (!this.gameplayEnabled && !isUiAction(a)) return false;
    const edges = this.#inFixed ? this.#fixedPressed : this.#framePressed;
    if (edges.size === 0) return false;
    for (const c of this.keys[a]) if (edges.has(c)) return true;
    for (const b of this.pad[a] ?? []) if (edges.has(padCode(b))) return true;
    return edges.has(virtualCode(a));
  }

  released(a: Action): boolean {
    const edges = this.#inFixed ? this.#fixedReleased : this.#frameReleased;
    if (edges.size === 0) return false;
    for (const c of this.keys[a]) if (edges.has(c)) return true;
    for (const b of this.pad[a] ?? []) if (edges.has(padCode(b))) return true;
    return edges.has(virtualCode(a));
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
      case 'moveX': return clamp(k('right', 'left') + stick(0) + this.#stickX);
      case 'moveY': return clamp(k('forward', 'back') - stick(1) + this.#stickY);
      case 'steer': return clamp(k('steerRight', 'steerLeft') + stick(0) + this.#stickX);
      case 'throttle': return Math.max(this.down('throttle') ? 1 : 0, trig(7));
      case 'brake': return Math.max(this.down('brake') ? 1 : 0, trig(6));
      case 'pitch': return clamp(k('forward', 'back') - stick(1) + this.#stickY);
      case 'roll': return clamp(k('right', 'left') + stick(0) + this.#stickX);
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

  // Input is the first system in every engine callback (phase 0), so these run before any reader.

  fixedUpdate(): void {
    if (!this.#frameBegun) this.#beginFrame();
    // Every system saw the fixed edges during the frame's first step: later steps see none.
    if (this.#fixedRan) this.#clearFixedEdges();
    this.#fixedRan = true;
    this.#inFixed = true;
  }

  update(dt: number): void {
    if (!this.#frameBegun) this.#beginFrame();
    this.#inFixed = false;
    this.#frozen = dt === 0;
    const sx = this.axis('lookX');
    const sy = this.axis('lookY');
    this.#frameLookX = this.#lookX + sx * this.stickSensitivity * dt;
    this.#frameLookY = this.#lookY + sy * this.stickSensitivity * dt;
    this.#lookX = 0;
    this.#lookY = 0;
  }

  endFrame(): void {
    this.#framePressed.clear();
    this.#frameReleased.clear();
    // Fixed-step readers keep their edges across frames that ran no fixed step. They lose them
    // once a step has run, and also while nothing simulates or a menu owns the keyboard, so a key
    // pressed in a menu does not fire when the game resumes.
    if (this.#fixedRan || this.#frozen || !this.gameplayEnabled) this.#clearFixedEdges();
    this.#fixedRan = false;
    this.#frameBegun = false;
    this.#inFixed = false;
  }

  dispose(): void {
    for (const off of this.#listeners) off();
    this.#listeners = [];
  }

  // --- internals -----------------------------------------------------------

  #codesAnyDown(a: Action): boolean {
    for (const c of this.keys[a]) if (this.#codesDown.has(c)) return true;
    for (const b of this.pad[a] ?? []) if (this.#padButtons[b]) return true;
    return this.#codesDown.has(virtualCode(a));
  }

  #press(code: string): void {
    if (!this.#codesDown.has(code)) this.#edge(code, true);
    this.#codesDown.add(code);
  }

  #release(code: string): void {
    if (this.#codesDown.delete(code)) this.#edge(code, false);
  }

  #edge(code: string, pressed: boolean): void {
    (pressed ? this.#framePressed : this.#frameReleased).add(code);
    (pressed ? this.#fixedPressed : this.#fixedReleased).add(code);
  }

  #clearFixedEdges(): void {
    this.#fixedPressed.clear();
    this.#fixedReleased.clear();
  }

  /** Start of a frame, before any reader: gamepad edges join the keyboard's. */
  #beginFrame(): void {
    this.#frameBegun = true;
    this.#pollGamepad();
  }

  #pollGamepad(): void {
    const pads = typeof navigator !== 'undefined' && navigator.getGamepads ? navigator.getGamepads() : [];
    const gp = Array.from(pads).find((p): p is Gamepad => !!p && p.connected);
    const prev = this.#padButtons;
    if (!gp) {
      for (let i = 0; i < prev.length; i++) if (prev[i]) this.#edge(padCode(i), false);
      this.#padButtons = [];
      this.#padAxes = [];
      this.#padButtonValues = [];
      return;
    }
    const now = gp.buttons.map((b) => b.pressed);
    for (let i = 0; i < Math.max(now.length, prev.length); i++) {
      const was = prev[i] ?? false, is = now[i] ?? false;
      if (was !== is) this.#edge(padCode(i), is);
    }
    this.#padButtons = now;
    this.#padButtonValues = gp.buttons.map((b) => b.value);
    this.#padAxes = gp.axes.slice();
    if (this.#padButtons.some(Boolean) || this.#padAxes.some((v) => Math.abs(v) > 0.3)) this.lastDevice = 'gamepad';
  }
}

const PAD_CODES: string[] = Array.from({ length: 32 }, (_, i) => `Pad${i}`);
/** The edge-set name of a gamepad button, so pad and keyboard edges share one mechanism. */
function padCode(button: number): string {
  return PAD_CODES[button] ?? `Pad${button}`;
}

/** Prefix of the made-up key codes that on-screen buttons hold down, one per action. */
const VIRTUAL = 'Touch:';
const VIRTUAL_CODES = new Map<Action, string>();
function virtualCode(a: Action): string {
  let c = VIRTUAL_CODES.get(a);
  if (!c) VIRTUAL_CODES.set(a, (c = VIRTUAL + a));
  return c;
}

function isUiAction(a: Action): boolean {
  return a === 'pause' || a === 'confirm' || a === 'cancel' || a === 'debugOverlay' || a === 'map' || a === 'phone';
}

function isTextTarget(t: EventTarget | null): boolean {
  if (typeof HTMLElement === 'undefined' || !(t instanceof HTMLElement)) return false;
  return t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.isContentEditable;
}

export const InputToken = token<Input>('input');
