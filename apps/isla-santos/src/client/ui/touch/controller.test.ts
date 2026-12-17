import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { setStageSideways, setStageTurn } from '../../core/device';
import type { Action } from '../../core/input';
import { TouchController, type TouchMode } from './controller';
import { steerCurve, STICK } from './stick';

/**
 * The finger handling of the on-screen controls, against a stand-in for the page: just enough
 * of an element tree for the controller to find buttons and hear pointer events. What reaches
 * the game is recorded, so every test reads as "these fingers, this input".
 */

class FakeClassList {
  readonly set = new Set<string>();
  add(...c: string[]): void { for (const x of c) this.set.add(x); }
  remove(...c: string[]): void { for (const x of c) this.set.delete(x); }
  toggle(c: string, on?: boolean): boolean {
    const want = on ?? !this.set.has(c);
    if (want) this.set.add(c);
    else this.set.delete(c);
    return want;
  }
  contains(c: string): boolean { return this.set.has(c); }
}

class FakeEl extends EventTarget {
  readonly classList = new FakeClassList();
  readonly style: Record<string, string> = {};
  readonly dataset: Record<string, string> = {};
  parent: FakeEl | null = null;
  clientWidth = 0;
  clientHeight = 0;
  rect = { left: 0, top: 0, right: 0, bottom: 0, width: 0, height: 0 };
  getBoundingClientRect() { return this.rect; }
  closest(_selector: string): FakeEl | null {
    for (let e: FakeEl | null = this; e; e = e.parent) if (e.dataset.kind !== undefined) return e;
    return null;
  }
  contains(other: FakeEl | null): boolean {
    for (let e = other; e; e = e.parent) if (e === this) return true;
    return false;
  }
  setPointerCapture(): void {}
  append(child: FakeEl): FakeEl {
    child.parent = this;
    return child;
  }
}

interface Recorded {
  down: Set<Action>;
  /** Every press, in order (a tap is a press and a release in one go). */
  presses: Action[];
  stick: { x: number; y: number };
  look: { x: number; y: number };
  ui: string[];
}

const globals = globalThis as Record<string, unknown>;
const NAMES = ['window', 'document', 'Element'];
let saved: Record<string, PropertyDescriptor | undefined>;
let underFinger: FakeEl | null;

beforeEach(() => {
  saved = {};
  for (const n of NAMES) saved[n] = Object.getOwnPropertyDescriptor(globalThis, n);
  underFinger = null;
  const set = (name: string, value: unknown) => Object.defineProperty(globalThis, name, { value, configurable: true, writable: true });
  set('window', new EventTarget());
  set('document', Object.assign(new EventTarget(), { elementFromPoint: () => underFinger, getElementById: () => null }));
  set('Element', FakeEl);
});

afterEach(() => {
  vi.useRealTimers();
  setStageSideways(false);
  for (const [n, d] of Object.entries(saved)) {
    if (d) Object.defineProperty(globalThis, n, d);
    else delete globals[n];
  }
});

/** A phone played on its long edge: an 844 x 390 layer with the usual buttons. */
function rig(mode: TouchMode = 'onfoot', sideways = false) {
  const root = new FakeEl();
  root.clientWidth = 844;
  root.clientHeight = 390;
  // Turned a quarter turn, the browser reports the layer's box with its sides swapped.
  root.rect = sideways ? { left: 0, top: 0, right: 390, bottom: 844, width: 390, height: 844 } : { left: 0, top: 0, right: 844, bottom: 390, width: 844, height: 390 };
  const stick = root.append(new FakeEl());
  const knob = stick.append(new FakeEl());
  const button = (kind: string, data: Record<string, string>) => {
    const el = root.append(new FakeEl());
    Object.assign(el.dataset, { kind, ...data });
    // The icon inside the button is what a finger usually lands on.
    return { el, icon: el.append(new FakeEl()) };
  };
  const buttons = {
    fire: button('hold', { action: 'fire', look: '' }),
    jump: button('hold', { action: 'jump' }),
    aim: button('toggle', { action: 'aim', look: '' }),
    weapon: button('weapon', {}),
    pause: button('ui', { ui: 'pause' }),
  };
  const rec: Recorded = { down: new Set(), presses: [], stick: { x: 0, y: 0 }, look: { x: 0, y: 0 }, ui: [] };
  const controller = new TouchController(
    root as unknown as HTMLElement,
    stick as unknown as HTMLElement,
    knob as unknown as HTMLElement,
    {
      input: {
        setVirtual: (a, on) => {
          if (on) {
            rec.down.add(a);
            rec.presses.push(a);
          } else rec.down.delete(a);
        },
        setVirtualStick: (x, y) => {
          rec.stick.x = x;
          rec.stick.y = y;
        },
        addLook: (dx, dy) => {
          rec.look.x += dx;
          rec.look.y += dy;
        },
        releaseVirtual: () => {
          rec.down.clear();
          rec.stick.x = rec.stick.y = 0;
        },
      },
      ui: (id) => rec.ui.push(id),
    },
    mode,
  );
  let clock = 1000;
  const send = (type: string, id: number, x: number, y: number, target: FakeEl = root) => {
    const e = Object.assign(new Event(type), { pointerId: id, clientX: x, clientY: y, pointerType: 'touch', button: 0 });
    Object.defineProperty(e, 'target', { value: target });
    Object.defineProperty(e, 'timeStamp', { value: clock });
    root.dispatchEvent(e);
  };
  return {
    root, stick, knob, buttons, rec, controller,
    down: (id: number, x: number, y: number, target?: FakeEl) => send('pointerdown', id, x, y, target),
    move: (id: number, x: number, y: number) => send('pointermove', id, x, y),
    up: (id: number, x: number, y: number) => send('pointerup', id, x, y),
    cancel: (id: number, x: number, y: number) => send('pointercancel', id, x, y),
    wait: (ms: number) => { clock += ms; },
  };
}

/** The stick's radius on an 844 x 390 layer: 15% of the short side. */
const R = 59;

describe('touch controller: the stick', () => {
  it('appears under a thumb in the lower left and moves the player', () => {
    const t = rig();
    t.down(1, 150, 280);
    expect(t.stick.classList.contains('held')).toBe(true);
    expect(t.stick.style.transform).toBe(`translate3d(${(150 - R).toFixed(1)}px, ${(280 - R).toFixed(1)}px, 0)`);
    expect(t.rec.stick).toEqual({ x: 0, y: 0 });
    t.move(1, 150, 280 - R); // straight up the screen, to the rim
    expect(t.rec.stick.x).toBeCloseTo(0, 9);
    expect(t.rec.stick.y).toBeCloseTo(1, 9);
    t.move(1, 150 + R / 2, 280);
    expect(t.rec.stick.x).toBeGreaterThan(0.3);
    expect(t.rec.stick.y).toBeCloseTo(0, 9);
    t.up(1, 150 + R / 2, 280);
    expect(t.rec.stick).toEqual({ x: 0, y: 0 });
    expect(t.stick.classList.contains('held')).toBe(false);
  });

  it('runs past the ring and walks again well inside it', () => {
    const t = rig();
    t.down(1, 150, 280);
    t.move(1, 150, 280 - R * (STICK.runAt - 0.05));
    expect(t.rec.down.has('sprint')).toBe(false);
    t.move(1, 150, 280 - R * (STICK.runAt + 0.05));
    expect(t.rec.down.has('sprint')).toBe(true);
    expect(t.stick.classList.contains('run')).toBe(true);
    t.move(1, 150, 280 - R * (STICK.runBelow + 0.05));
    expect(t.rec.down.has('sprint')).toBe(true);
    t.move(1, 150, 280 - R * (STICK.runBelow - 0.05));
    expect(t.rec.down.has('sprint')).toBe(false);
    // Lifting the thumb while running stops the run too.
    t.move(1, 150, 280 - R * 2);
    expect(t.rec.down.has('sprint')).toBe(true);
    t.up(1, 150, 280 - R * 2);
    expect(t.rec.down.has('sprint')).toBe(false);
  });

  it('keeps the ring on the screen for a thumb at the very corner', () => {
    const t = rig();
    t.down(1, 3, 388);
    expect(t.stick.style.transform).toBe(`translate3d(8.0px, ${(390 - 2 * R - 8).toFixed(1)}px, 0)`);
    // The thumb is off the base already, towards the corner: back and to the left.
    expect(t.rec.stick.x).toBeLessThan(0);
    expect(t.rec.stick.y).toBeLessThan(0);
  });

  it('takes one thumb only: a second finger in the same corner looks around', () => {
    const t = rig();
    t.down(1, 150, 280);
    t.down(2, 200, 300);
    t.move(2, 230, 290);
    expect(t.rec.look).toEqual({ x: 30, y: -10 });
    expect(t.rec.stick).toEqual({ x: 0, y: 0 });
  });

  it('steers in a vehicle, finer near the middle, and never sprints', () => {
    const t = rig('vehicle');
    t.down(1, 150, 280);
    t.move(1, 150 + R * 2, 280);
    expect(t.rec.stick.x).toBe(1);
    expect(t.rec.down.has('sprint')).toBe(false);
    t.move(1, 150 + R * 0.57, 280); // half deflection after the dead zone
    expect(t.rec.stick.x).toBeCloseTo(steerCurve(0.5), 6);
    expect(t.rec.stick.x).toBeLessThan(0.5);
  });
});

describe('touch controller: the camera', () => {
  it('turns with a finger anywhere outside the stick corner and the buttons', () => {
    const t = rig();
    t.down(1, 500, 150);
    t.move(1, 520, 140);
    t.move(1, 560, 170);
    expect(t.rec.look).toEqual({ x: 60, y: 20 });
    t.up(1, 560, 170);
    t.move(1, 600, 200);
    expect(t.rec.look).toEqual({ x: 60, y: 20 });
  });

  it('leaves the top of the left side to the camera (the minimap is there, not the stick)', () => {
    const t = rig();
    t.down(1, 150, 80);
    t.move(1, 170, 80);
    expect(t.stick.classList.contains('held')).toBe(false);
    expect(t.rec.look.x).toBe(20);
  });
});

describe('touch controller: buttons', () => {
  it('holds an action while a finger is on its button, wherever the finger slides', () => {
    const t = rig();
    t.down(1, 780, 300, t.buttons.jump.icon);
    expect(t.rec.down.has('jump')).toBe(true);
    expect(t.buttons.jump.el.classList.contains('down')).toBe(true);
    t.move(1, 700, 200);
    expect(t.rec.down.has('jump')).toBe(true);
    // Jump is not a look button: sliding does not turn the camera.
    expect(t.rec.look).toEqual({ x: 0, y: 0 });
    t.up(1, 700, 200);
    expect(t.rec.down.has('jump')).toBe(false);
    expect(t.buttons.jump.el.classList.contains('down')).toBe(false);
  });

  it('fires and turns the camera with the same finger', () => {
    const t = rig();
    t.down(1, 780, 250, t.buttons.fire.el);
    t.move(1, 760, 240);
    expect(t.rec.down.has('fire')).toBe(true);
    expect(t.rec.look).toEqual({ x: -20, y: -10 });
  });

  it('keeps a button down until the last of two fingers lifts', () => {
    const t = rig();
    t.down(1, 780, 250, t.buttons.fire.el);
    t.down(2, 782, 252, t.buttons.fire.el);
    t.up(1, 780, 250);
    expect(t.rec.down.has('fire')).toBe(true);
    t.up(2, 782, 252);
    expect(t.rec.down.has('fire')).toBe(false);
  });

  it('toggles aim on one tap and off on the next', () => {
    const t = rig();
    t.down(1, 700, 250, t.buttons.aim.el);
    t.up(1, 700, 250);
    expect(t.rec.down.has('aim')).toBe(true);
    expect(t.buttons.aim.el.classList.contains('on')).toBe(true);
    t.down(2, 700, 250, t.buttons.aim.el);
    t.move(2, 690, 250); // a finger that stays on the toggle turns the camera
    t.up(2, 690, 250);
    expect(t.rec.down.has('aim')).toBe(false);
    expect(t.buttons.aim.el.classList.contains('on')).toBe(false);
    expect(t.rec.look.x).toBe(-10);
  });

  it('reads the weapon button: tap for the next, swipe either way, hold to put it away', () => {
    const t = rig();
    const w = t.buttons.weapon.el;
    t.down(1, 650, 180, w);
    t.wait(120);
    t.up(1, 652, 181);
    t.down(1, 650, 180, w);
    t.wait(150);
    t.up(1, 610, 180);
    t.down(1, 650, 180, w);
    t.wait(150);
    t.up(1, 690, 180);
    t.down(1, 650, 180, w);
    t.wait(700);
    t.up(1, 651, 180);
    expect(t.rec.presses).toEqual(['nextWeapon', 'prevWeapon', 'nextWeapon', 'holster']);
    // Each was a press and a release in one go: nothing is left held.
    expect(t.rec.down.size).toBe(0);
  });

  it('opens a screen only when the finger lifts on the button it pressed', () => {
    const t = rig();
    t.down(1, 820, 28, t.buttons.pause.el);
    underFinger = t.buttons.pause.icon;
    t.up(1, 820, 28);
    expect(t.rec.ui).toEqual(['pause']);
    t.down(1, 820, 28, t.buttons.pause.el);
    underFinger = t.root; // slid off before lifting
    t.up(1, 700, 100);
    expect(t.rec.ui).toEqual(['pause']);
    // A touch the browser took away (a system gesture) never counts as a tap.
    t.down(1, 820, 28, t.buttons.pause.el);
    underFinger = t.buttons.pause.el;
    t.cancel(1, 820, 28);
    expect(t.rec.ui).toEqual(['pause']);
  });

  it('works with several fingers at once: move, look and fire together', () => {
    const t = rig();
    t.down(1, 150, 280);
    t.move(1, 150, 280 - R);
    t.down(2, 780, 250, t.buttons.fire.el);
    t.down(3, 500, 120);
    t.move(3, 540, 120);
    expect(t.rec.stick.y).toBeCloseTo(1, 9);
    expect(t.rec.down.has('fire')).toBe(true);
    expect(t.rec.look.x).toBe(40);
    t.up(2, 780, 250);
    expect(t.rec.stick.y).toBeCloseTo(1, 9);
    expect(t.rec.down.has('fire')).toBe(false);
  });
});

describe('touch controller: changes under the fingers', () => {
  it('lets go of the buttons but keeps the thumb on the stick when the player gets into a car', () => {
    const t = rig();
    t.down(1, 150, 280);
    t.move(1, 150 + R * 0.57, 280 - R * 2);
    expect(t.rec.down.has('sprint')).toBe(true);
    t.down(2, 780, 300, t.buttons.jump.el);
    t.controller.setMode('vehicle');
    expect(t.rec.down.has('jump')).toBe(false);
    expect(t.rec.down.has('sprint')).toBe(false);
    // The same thumb, shaped for steering now.
    expect(t.rec.stick.x).toBeGreaterThan(0);
    t.move(1, 150 + R * 2, 280);
    expect(t.rec.stick.x).toBe(1);
    // The finger that held jump is spent: lifting it does nothing odd.
    t.up(2, 780, 300);
    expect(t.rec.down.size).toBe(0);
  });

  it('lets go of everything when the page loses focus', () => {
    const t = rig();
    t.down(1, 150, 280);
    t.move(1, 150, 280 - R * 2);
    t.down(2, 780, 250, t.buttons.fire.el);
    t.down(3, 700, 250, t.buttons.aim.el);
    window.dispatchEvent(new Event('blur'));
    expect(t.rec.down.size).toBe(0);
    expect(t.rec.stick).toEqual({ x: 0, y: 0 });
    expect(t.buttons.aim.el.classList.contains('on')).toBe(false);
    expect(t.stick.classList.contains('held')).toBe(false);
    // Fingers still on the glass are forgotten: their moves and lifts do nothing.
    t.move(1, 150, 100);
    t.up(2, 780, 250);
    expect(t.rec.stick).toEqual({ x: 0, y: 0 });
    expect(t.rec.down.size).toBe(0);
  });

  it('stops listening once disposed', () => {
    const t = rig();
    t.controller.dispose();
    t.down(1, 150, 280);
    t.move(1, 150, 200);
    expect(t.rec.stick).toEqual({ x: 0, y: 0 });
    expect(t.stick.classList.contains('held')).toBe(false);
  });
});

describe('touch controller: the stage turns under the fingers', () => {
  it('lets go of the stick when the stage turns under a resting thumb', () => {
    const t = rig();
    t.down(1, 150, 280);
    setStageSideways(true);
    t.root.rect = { left: 0, top: 0, right: 390, bottom: 844, width: 390, height: 844 };
    // Read in the new frame, the resting thumb would be 130 px from where it landed: a full push and a sprint.
    t.move(1, 151, 280);
    expect(t.rec.stick).toEqual({ x: 0, y: 0 });
    expect(t.rec.down.has('sprint')).toBe(false);
    expect(t.stick.classList.contains('held')).toBe(false);
    // The thumb lifts and lands again: the stick follows it as usual.
    t.up(1, 151, 280);
    t.down(2, ...([390 - 280, 150] as [number, number]));
    expect(t.stick.classList.contains('held')).toBe(true);
  });

  it('aims again with one tap after the stage turned', () => {
    const t = rig();
    t.down(2, 700, 200, t.buttons.aim.icon);
    t.up(2, 700, 200);
    expect(t.buttons.aim.el.classList.contains('on')).toBe(true);
    setStageSideways(true);
    t.rec.down.clear(); // what UiSystem's releaseVirtual does on a turn
    t.down(3, 700, 200, t.buttons.aim.icon);
    t.up(3, 700, 200);
    expect(t.rec.down.has('aim')).toBe(true);
    expect(t.buttons.aim.el.classList.contains('on')).toBe(true);
  });

  it('lets go of a finger whose lift the browser never reported', () => {
    vi.useFakeTimers();
    const t = rig();
    t.down(1, 150, 280);
    t.move(1, 150, 280 - R);
    expect(t.rec.stick.y).toBeCloseTo(1, 9);
    // The glass reports no finger left, but no pointerup follows.
    t.root.dispatchEvent(Object.assign(new Event('touchend'), { touches: [] }));
    vi.advanceTimersByTime(119);
    expect(t.stick.classList.contains('held')).toBe(true);
    vi.advanceTimersByTime(1);
    expect(t.rec.stick).toEqual({ x: 0, y: 0 });
    expect(t.stick.classList.contains('held')).toBe(false);
  });

  it('keeps a finger that landed again before the wait ran out', () => {
    vi.useFakeTimers();
    const t = rig();
    t.down(1, 150, 280);
    t.root.dispatchEvent(Object.assign(new Event('touchend'), { touches: [] }));
    t.root.dispatchEvent(Object.assign(new Event('touchstart'), { touches: [{}] }));
    vi.advanceTimersByTime(500);
    expect(t.stick.classList.contains('held')).toBe(true);
  });
});

describe('touch controller: the stage turned the other way (phone held with its top to the right)', () => {
  // The game is drawn turned a quarter turn anticlockwise, so the stage's top runs up the
  // window's left edge. Stage (x, y) is window (y, 844 - x).
  const win = (x: number, y: number): [number, number] => [y, 844 - x];

  it('finds the stick corner and reads the thumb the way the player sees it', () => {
    setStageTurn(-1);
    const t = rig('onfoot', true);
    t.down(1, ...win(150, 280));
    expect(t.stick.classList.contains('held')).toBe(true);
    expect(t.stick.style.transform).toBe(`translate3d(${(150 - R).toFixed(1)}px, ${(280 - R).toFixed(1)}px, 0)`);
    t.move(1, ...win(150, 280 - R)); // up the stage: forward
    expect(t.rec.stick.x).toBeCloseTo(0, 9);
    expect(t.rec.stick.y).toBeCloseTo(1, 9);
    t.move(1, ...win(150 + R, 280)); // along the stage: right
    expect(t.rec.stick.x).toBeCloseTo(1, 9);
    expect(t.rec.stick.y).toBeCloseTo(0, 9);
  });

  it('turns the camera the way the finger moves on the stage', () => {
    setStageTurn(-1);
    const t = rig('onfoot', true);
    t.down(1, ...win(500, 150));
    t.move(1, ...win(540, 130));
    expect(t.rec.look).toEqual({ x: 40, y: -20 });
  });
});

describe('touch controller: the stage turned sideways on an upright phone', () => {
  // The window is 390 x 844; the game is drawn turned a quarter turn clockwise, so the stage's
  // top runs down the window's right edge. Stage (x, y) is window (390 - y, x).
  const win = (x: number, y: number): [number, number] => [390 - y, x];

  it('finds the stick corner and reads the thumb the way the player sees it', () => {
    setStageSideways(true);
    const t = rig('onfoot', true);
    t.down(1, ...win(150, 280));
    expect(t.stick.classList.contains('held')).toBe(true);
    expect(t.stick.style.transform).toBe(`translate3d(${(150 - R).toFixed(1)}px, ${(280 - R).toFixed(1)}px, 0)`);
    t.move(1, ...win(150, 280 - R)); // up the stage: forward
    expect(t.rec.stick.x).toBeCloseTo(0, 9);
    expect(t.rec.stick.y).toBeCloseTo(1, 9);
    t.move(1, ...win(150 + R, 280)); // along the stage: right
    expect(t.rec.stick.x).toBeCloseTo(1, 9);
    expect(t.rec.stick.y).toBeCloseTo(0, 9);
  });

  it('turns the camera the way the finger moves on the stage', () => {
    setStageSideways(true);
    const t = rig('onfoot', true);
    t.down(1, ...win(500, 150));
    t.move(1, ...win(540, 130));
    expect(t.rec.look).toEqual({ x: 40, y: -20 });
  });

  it('reads a weapon swipe along the stage, not along the glass', () => {
    setStageSideways(true);
    const t = rig('onfoot', true);
    t.down(1, ...win(650, 180), t.buttons.weapon.el);
    t.wait(150);
    t.up(1, ...win(600, 180));
    expect(t.rec.presses).toEqual(['prevWeapon']);
  });
});
