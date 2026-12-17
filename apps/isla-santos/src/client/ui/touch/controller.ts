import { localPoint, stageDelta, stageTurn, type Point } from '../../core/device';
import type { Action, Input } from '../../core/input';
import { baseFor, runs, shapeStick, steerCurve, type StickOut } from './stick';

/**
 * Turns fingers on the touch layer into game input. One finger can do one thing at a time,
 * and several fingers work at once:
 *
 *  - a finger that lands in the lower left moves a stick that appears under it: movement on
 *    foot (past the rim: run), steering in a vehicle;
 *  - a finger that lands on a button holds that action until it lifts, wherever it slides;
 *    dragged from a button marked `data-look`, it turns the camera as well (fire and aim);
 *  - a finger anywhere else turns the camera.
 *
 * Buttons are elements with `data-kind` (hold, toggle, weapon, ui) and `data-action` or
 * `data-ui`; the layer's component renders them and this class never creates any.
 * All drawing here is direct style changes: fingers move every few milliseconds.
 *
 * Finger positions are read through localPoint() and stageDelta() (core/device): on a phone whose
 * screen will not rotate the whole game can be turned a quarter turn, and window coordinates are
 * then not the layer's. A turn while fingers are down moves every one of them on the layer, so the
 * controller lets go of them all (#inStep) instead of reading a resting thumb as a full push.
 */

export type TouchMode = 'onfoot' | 'vehicle';

export interface TouchHost {
  input: Pick<Input, 'setVirtual' | 'setVirtualStick' | 'addLook' | 'releaseVirtual'>;
  /** A button that is not a game action was tapped (pause, map). */
  ui(id: string): void;
}

type Track =
  | { kind: 'stick'; ox: number; oy: number }
  | { kind: 'look'; x: number; y: number }
  | { kind: 'hold'; el: HTMLElement; action: Action; look: boolean; x: number; y: number }
  | { kind: 'weapon'; el: HTMLElement; x0: number; y0: number; t0: number }
  | { kind: 'ui'; el: HTMLElement; id: string }
  | { kind: 'none' };

/** The stick takes fingers in this part of the layer: the left, below the minimap (the lower half on an upright screen). */
export const STICK_ZONE = { right: 0.42, top: 0.3, topUpright: 0.5 };
/** A sideways drag on the weapon button longer than this picks the previous or next weapon (px). */
const WEAPON_SWIPE = 28;
/** Holding the weapon button this long puts the weapon away (ms). */
const WEAPON_HOLD_MS = 480;
/** After the last finger lifts, a finger still tracked this much later lost its lift (ms). */
const LOST_LIFT_MS = 120;

export class TouchController {
  readonly #root: HTMLElement;
  readonly #stick: HTMLElement;
  readonly #knob: HTMLElement;
  readonly #host: TouchHost;
  readonly #tracks = new Map<number, Track>();
  readonly #toggles = new Map<Action, HTMLElement>();
  readonly #out: StickOut = { x: 0, y: 0, mag: 0, knobX: 0, knobY: 0, reach: 0 };
  readonly #p: Point = { x: 0, y: 0 };
  #mode: TouchMode;
  #radius = 56;
  #running = false;
  #stickPointer = -1;
  #off: Array<() => void> = [];
  /** The stage's turn when the tracked fingers were read. */
  #turn = stageTurn();

  constructor(root: HTMLElement, stick: HTMLElement, knob: HTMLElement, host: TouchHost, mode: TouchMode) {
    this.#root = root;
    this.#stick = stick;
    this.#knob = knob;
    this.#host = host;
    this.#mode = mode;
    const on = <K extends keyof HTMLElementEventMap>(type: K, fn: (e: HTMLElementEventMap[K]) => void, opts?: AddEventListenerOptions) => {
      root.addEventListener(type, fn as EventListener, opts);
      this.#off.push(() => root.removeEventListener(type, fn as EventListener, opts));
    };
    on('pointerdown', this.#down);
    on('pointermove', this.#move);
    on('pointerup', this.#up);
    on('pointercancel', this.#up);
    // No scrolling, zooming, text selection or long-press menu from a finger on the game, and no
    // made-up mouse events after it.
    on('touchstart', (e) => e.preventDefault(), { passive: false });
    on('contextmenu', (e) => e.preventDefault());
    // Should the browser ever drop a finger's pointerup or pointercancel, the stick would stay held
    // and refuse a new thumb. When no finger is left on the glass, whatever is still tracked a
    // moment later (after the lifts' own pointer events) is let go of.
    let touches = 0;
    on('touchstart', () => {
      touches++;
    });
    const lifted = (e: TouchEvent) => {
      if (e.touches.length > 0) return;
      const at = ++touches;
      setTimeout(() => {
        if (at === touches && this.#tracks.size > 0) this.releaseAll();
      }, LOST_LIFT_MS);
    };
    on('touchend', lifted);
    on('touchcancel', lifted);
    // The layer changes size when the window does and when the stage is turned.
    const rest = () => this.#layout();
    if (typeof ResizeObserver === 'function') {
      const sized = new ResizeObserver(rest);
      sized.observe(root);
      this.#off.push(() => sized.disconnect());
    } else {
      window.addEventListener('resize', rest);
      this.#off.push(() => window.removeEventListener('resize', rest));
    }
    const letGo = () => this.releaseAll();
    window.addEventListener('blur', letGo);
    document.addEventListener('visibilitychange', letGo);
    this.#off.push(() => window.removeEventListener('blur', letGo), () => document.removeEventListener('visibilitychange', letGo));
    this.#layout();
  }

  /** On foot or driving: the buttons differ, so every held button is let go. The stick and the camera keep their fingers. */
  setMode(mode: TouchMode): void {
    if (mode === this.#mode) return;
    this.#mode = mode;
    for (const [id, t] of this.#tracks) if (t.kind !== 'stick' && t.kind !== 'look') this.#tracks.set(id, { kind: 'none' });
    const stick = this.#stickPointer >= 0 ? this.#tracks.get(this.#stickPointer) : undefined;
    this.#host.input.releaseVirtual();
    this.#toggles.clear();
    this.#running = false;
    this.#stick.classList.remove('run');
    // The thumb on the stick stays where it is: what it gives is shaped again for the new mode.
    if (stick?.kind === 'stick') this.#feedStick();
  }

  /** Let go of everything: the page lost focus or the layer is going away. */
  releaseAll(): void {
    for (const t of this.#tracks.values()) if (t.kind === 'hold' || t.kind === 'weapon' || t.kind === 'ui') t.el.classList.remove('down');
    for (const el of this.#toggles.values()) el.classList.remove('on');
    this.#tracks.clear();
    this.#toggles.clear();
    this.#stickPointer = -1;
    this.#running = false;
    this.#out.x = this.#out.y = this.#out.mag = this.#out.reach = 0;
    this.#host.input.releaseVirtual();
    this.#stick.classList.remove('held', 'run');
    this.#layout();
  }

  /**
   * False, after letting go of every finger, when the stage turned since the fingers were read:
   * each finger now sits somewhere else on the layer.
   */
  #inStep(): boolean {
    const turn = stageTurn();
    if (turn === this.#turn) return true;
    this.#turn = turn;
    this.releaseAll();
    return false;
  }

  dispose(): void {
    this.releaseAll();
    for (const off of this.#off) off();
    this.#off = [];
  }

  // --- fingers -------------------------------------------------------------------------------

  readonly #down = (e: PointerEvent): void => {
    // After a turn this finger starts afresh; the others were let go of.
    this.#inStep();
    if (this.#tracks.has(e.pointerId)) return;
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    const target = e.target instanceof Element ? (e.target.closest('[data-kind]') as HTMLElement | null) : null;
    const { x, y } = localPoint(this.#root, e.clientX, e.clientY, this.#p);
    const w = this.#root.clientWidth, h = this.#root.clientHeight;
    let track: Track;
    if (target && this.#root.contains(target)) track = this.#press(target, e);
    else if (this.#stickPointer < 0 && x < w * STICK_ZONE.right && y > h * (h > w ? STICK_ZONE.topUpright : STICK_ZONE.top)) {
      const [ox, oy] = baseFor(x, y, this.#radius, w, h);
      track = { kind: 'stick', ox, oy };
      this.#stickPointer = e.pointerId;
      this.#stick.classList.add('held');
      this.#placeStick(ox, oy);
      shapeStick(x - ox, y - oy, this.#radius, this.#out);
      this.#feedStick();
    } else track = { kind: 'look', x: e.clientX, y: e.clientY };
    this.#tracks.set(e.pointerId, track);
    // Keep the finger even when it slides off the layer or off its button.
    try {
      this.#root.setPointerCapture(e.pointerId);
    } catch {
      /* a pointer that has already gone: its up event follows */
    }
  };

  #press(el: HTMLElement, e: PointerEvent): Track {
    const kind = el.dataset.kind;
    const action = el.dataset.action as Action | undefined;
    if (kind === 'hold' && action) {
      el.classList.add('down');
      this.#host.input.setVirtual(action, true);
      return { kind: 'hold', el, action, look: el.dataset.look !== undefined, x: e.clientX, y: e.clientY };
    }
    if (kind === 'toggle' && action) {
      const on = !this.#toggles.has(action);
      if (on) this.#toggles.set(action, el);
      else this.#toggles.delete(action);
      el.classList.toggle('on', on);
      this.#host.input.setVirtual(action, on);
      // A finger that stays on the toggle and drags turns the camera, like any other.
      return el.dataset.look !== undefined ? { kind: 'look', x: e.clientX, y: e.clientY } : { kind: 'none' };
    }
    if (kind === 'weapon') {
      el.classList.add('down');
      return { kind: 'weapon', el, x0: e.clientX, y0: e.clientY, t0: e.timeStamp };
    }
    if (kind === 'ui' && el.dataset.ui) {
      el.classList.add('down');
      return { kind: 'ui', el, id: el.dataset.ui };
    }
    return { kind: 'none' };
  }

  readonly #move = (e: PointerEvent): void => {
    if (!this.#inStep()) return;
    const t = this.#tracks.get(e.pointerId);
    if (!t) return;
    if (t.kind === 'stick') {
      const p = localPoint(this.#root, e.clientX, e.clientY, this.#p);
      shapeStick(p.x - t.ox, p.y - t.oy, this.#radius, this.#out);
      this.#feedStick();
    } else if (t.kind === 'look' || (t.kind === 'hold' && t.look)) {
      const d = stageDelta(e.clientX - t.x, e.clientY - t.y, this.#p);
      this.#host.input.addLook(d.x, d.y);
      t.x = e.clientX;
      t.y = e.clientY;
    }
  };

  readonly #up = (e: PointerEvent): void => {
    if (!this.#inStep()) return;
    const t = this.#tracks.get(e.pointerId);
    if (!t) return;
    this.#tracks.delete(e.pointerId);
    const cancelled = e.type === 'pointercancel';
    if (t.kind === 'stick') {
      this.#stickPointer = -1;
      this.#out.x = this.#out.y = this.#out.mag = this.#out.reach = 0;
      this.#feedStick();
      this.#stick.classList.remove('held');
      this.#layout();
    } else if (t.kind === 'hold') {
      t.el.classList.remove('down');
      // Two fingers may hold one button: it stays down until the last lifts.
      let other = false;
      for (const o of this.#tracks.values()) if (o.kind === 'hold' && o.action === t.action) other = true;
      if (!other) this.#host.input.setVirtual(t.action, false);
    } else if (t.kind === 'weapon') {
      t.el.classList.remove('down');
      if (cancelled) return;
      const dx = stageDelta(e.clientX - t.x0, e.clientY - t.y0, this.#p).x;
      const action: Action = Math.abs(dx) > WEAPON_SWIPE ? (dx > 0 ? 'nextWeapon' : 'prevWeapon') : e.timeStamp - t.t0 > WEAPON_HOLD_MS ? 'holster' : 'nextWeapon';
      // A press and a release in one go: readers see the press once.
      this.#host.input.setVirtual(action, true);
      this.#host.input.setVirtual(action, false);
    } else if (t.kind === 'ui') {
      t.el.classList.remove('down');
      if (cancelled) return;
      // Only a finger that lifts on the button counts: sliding away cancels.
      const at = document.elementFromPoint(e.clientX, e.clientY);
      if (at && t.el.contains(at)) this.#host.ui(t.id);
    }
  };

  // --- the stick -----------------------------------------------------------------------------

  #feedStick(): void {
    const o = this.#out, input = this.#host.input;
    if (this.#mode === 'vehicle') {
      input.setVirtualStick(steerCurve(o.x), o.y);
      if (this.#running) {
        this.#running = false;
        input.setVirtual('sprint', false);
      }
    } else {
      input.setVirtualStick(o.x, o.y);
      const run = runs(o.reach, this.#running);
      if (run !== this.#running) {
        this.#running = run;
        input.setVirtual('sprint', run);
      }
    }
    this.#stick.classList.toggle('run', this.#running);
    this.#knob.style.transform = `translate3d(${o.mag > 0 || this.#stickPointer >= 0 ? o.knobX.toFixed(1) : '0'}px, ${o.mag > 0 || this.#stickPointer >= 0 ? o.knobY.toFixed(1) : '0'}px, 0)`;
  }

  #placeStick(x: number, y: number): void {
    this.#stick.style.transform = `translate3d(${(x - this.#radius).toFixed(1)}px, ${(y - this.#radius).toFixed(1)}px, 0)`;
  }

  /** While no thumb holds the stick: size it for the screen and put it where a thumb rests. */
  #layout(): void {
    // A thumb on the stick keeps the stick it pressed: the new size applies when it lifts.
    if (this.#stickPointer >= 0 || !this.#inStep()) return;
    const w = this.#root.clientWidth, h = this.#root.clientHeight;
    this.#radius = Math.round(Math.max(44, Math.min(64, 0.15 * Math.min(w, h))));
    this.#stick.style.width = this.#stick.style.height = `${this.#radius * 2}px`;
    const [x, y] = baseFor(Math.max(this.#radius + 28, 0.14 * w), h - Math.max(this.#radius + 30, 0.25 * h), this.#radius, w, h);
    this.#placeStick(x, y);
    this.#knob.style.transform = 'translate3d(0px, 0px, 0)';
  }
}
