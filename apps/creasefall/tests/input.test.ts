import { beforeEach, describe, expect, it } from 'vitest';
import { sanitize } from '../src/game/settings.ts';
import type { Settings } from '../src/game/settings.ts';
import { Input } from '../src/input/input.ts';
import { Button } from '../src/sim/types.ts';

/** Just enough of a browser for the input layer: event targets and a pointer lock. */
type Handler = (ev: Record<string, unknown>) => void;
const heard = new Map<string, Handler[]>();
let locked: unknown = null;
const listen = (t: string, fn: Handler): void => { heard.set(t, [...(heard.get(t) ?? []), fn]); };
const send = (type: string, ev: Record<string, unknown> = {}): void => { for (const fn of heard.get(type) ?? []) fn({ preventDefault() {}, stopPropagation() {}, ...ev }); };
const canvas = { requestPointerLock() { locked = canvas; send('pointerlockchange'); return Promise.resolve(); } };
let settings: Settings, input: Input;

beforeEach(() => {
  heard.clear(); locked = null;
  const g = globalThis as Record<string, unknown>;
  g.window = { addEventListener: listen };
  g.document = { addEventListener: listen, get pointerLockElement() { return locked; }, exitPointerLock() { locked = null; send('pointerlockchange'); } };
  settings = sanitize({});
  input = new Input(canvas as unknown as HTMLElement, settings);
  input.start();
});
const key = (code: string, on = true): void => send(on ? 'keydown' : 'keyup', { code });
const move = (x: number, y = 0): void => send('mousemove', { movementX: x, movementY: y });

describe('input', () => {
  it('a click shorter than a tick still fires, exactly once', () => {
    send('mousedown', { button: 0 }); send('mouseup', { button: 0 });
    expect(input.urgent).toBe(true);
    expect(input.take().buttons & Button.Fire).toBeTruthy();
    expect(input.urgent).toBe(false);
    expect(input.take().buttons & Button.Fire).toBe(0);
  });

  it('two quick presses inside one tick reach the simulation as two presses', () => {
    key('Space'); expect(input.take().buttons & Button.Jump).toBeTruthy();
    key('Space', false); key('Space');
    const seen = [input.take(), input.take(), input.take()].map((c) => (c.buttons & Button.Jump) !== 0);
    // A gap first, so the simulation sees an edge, then the new press.
    expect(seen).toEqual([false, true, true]);
  });

  it('loses no mouse movement between ticks, and hands it over once', () => {
    move(5); // the first event after a lock is the browser's, not the hand's
    move(100); move(50, 20);
    const c = input.take();
    expect(c.lookYaw).toBeCloseTo(-150 * 0.0022, 6);
    expect(c.lookPitch).toBeCloseTo(-20 * 0.0022, 6);
    expect(input.take().lookYaw).toBe(0);
  });

  it('ignores movement until the pointer is really held', () => {
    input.stop(); input.enabled = true;
    move(300);
    expect(input.take().lookYaw).toBe(-0 + 0);
  });

  it('letting go of the window lets go of every key', () => {
    key('KeyW'); key('ShiftLeft');
    expect(input.take().moveY).toBe(1);
    send('blur');
    const c = input.take();
    expect(c.moveY).toBe(0);
    expect(c.buttons).toBe(0);
  });

  it('opposite keys cancel and rebound keys work at once', () => {
    key('KeyA'); key('KeyD');
    expect(input.take().moveX).toBe(0);
    settings.bindings.reload = ['KeyT', '', ''];
    key('KeyR'); expect(input.take().buttons & Button.Reload).toBe(0);
    key('KeyT'); expect(input.take().buttons & Button.Reload).toBeTruthy();
  });

  it('the gadget has keys of its own, and a gamepad swaps it with the use button when nothing is in reach', () => {
    key('KeyZ'); expect(input.take().buttons & Button.Gadget).toBeTruthy(); key('KeyZ', false);
    key('KeyH'); expect(input.take().buttons & Button.GadgetNext).toBeTruthy(); key('KeyH', false);
    const pad = { connected: true, axes: [0, 0, 0, 0], buttons: Array.from({ length: 17 }, () => ({ pressed: false, value: 0 })) };
    Object.defineProperty(globalThis, 'navigator', { value: { getGamepads: () => [pad] }, configurable: true });
    const press = (i: number): number => {
      pad.buttons[i]!.pressed = true; input.poll(0.016);
      const c = input.take();
      pad.buttons[i]!.pressed = false; input.poll(0.016); input.take();
      return c.buttons;
    };
    expect(press(11) & Button.Gadget).toBeTruthy();
    input.idle = false; expect(press(3) & (Button.Interact | Button.GadgetNext)).toBe(Button.Interact);
    input.idle = true; expect(press(3) & Button.GadgetNext).toBeTruthy();
  });

  it('toggles hold until pressed again', () => {
    settings.toggleAim = true;
    const tap = (): void => { send('mousedown', { button: 2 }); send('mouseup', { button: 2 }); };
    tap(); input.take(); expect(input.take().buttons & Button.Aim).toBeTruthy();
    tap(); input.take(); expect(input.take().buttons & Button.Aim).toBe(0);
  });

  it('losing the pointer pauses', () => {
    let paused = 0;
    input.onPause = () => { paused++; };
    locked = null; send('pointerlockchange');
    expect(paused).toBe(1);
  });

  it('a release of its own that the browser reports late does not pause what has started since', () => {
    let paused = 0;
    input.onPause = () => { paused++; };
    const doc = (globalThis as unknown as { document: { exitPointerLock(): void } }).document;
    doc.exitPointerLock = () => { /* the browser says so a moment later */ };
    input.stop(); input.start();
    locked = null; send('pointerlockchange');
    expect(paused).toBe(0);
    expect(input.locked).toBe(true);
    // The next one is the player's.
    locked = null; send('pointerlockchange');
    expect(paused).toBe(1);
  });

  describe('by touch', () => {
    const buttons = (): number => input.take().buttons;

    it('a tap on the fire button fires exactly once', () => {
      input.virtual('fire', true); input.virtual('fire', false);
      expect(input.device).toBe('touch');
      expect(buttons() & Button.Fire).toBeTruthy();
      expect(buttons() & Button.Fire).toBe(0);
    });

    it('the left thumb walks, and runs when pushed past the rim', () => {
      input.virtual('fire', true); input.virtual('fire', false);
      input.stickMove(0, -1, false);
      let c = input.take();
      expect(c.moveY).toBe(1); expect(c.buttons & Button.Sprint).toBe(0);
      input.stickMove(0.5, -0.8, true);
      c = input.take();
      expect(c.moveX).toBeCloseTo(0.5, 6); expect(c.buttons & Button.Sprint).toBeTruthy();
      input.stickMove(0, 0, false);
      expect(input.take().moveY).toBe(0);
    });

    it('drags turn the view the way the thumb goes', () => {
      input.drag(100, -50);
      const c = input.take();
      expect(c.lookYaw).toBeLessThan(0); expect(c.lookPitch).toBeGreaterThan(0);
    });

    it('aim and crouch stay on after a tap, whatever the keyboard is set to', () => {
      settings.toggleAim = settings.toggleCrouch = false;
      for (const [a, bit] of [['aim', Button.Aim], ['crouch', Button.Crouch]] as const) {
        input.virtual(a, true); input.virtual(a, false);
        buttons();
        expect(buttons() & bit).toBeTruthy();
        input.virtual(a, true); input.virtual(a, false);
        buttons();
        expect(buttons() & bit).toBe(0);
      }
    });

    it('jumping stands up from a crouch', () => {
      input.virtual('crouch', true); input.virtual('crouch', false); buttons();
      input.virtual('jump', true); input.virtual('jump', false); buttons();
      expect(buttons() & Button.Crouch).toBe(0);
    });

    it('fires by itself only when asked to, and only on somebody', () => {
      input.virtual('jump', true); input.virtual('jump', false); buttons(); buttons();
      input.onTarget = true;
      expect(buttons() & Button.Fire).toBe(0);
      settings.autoFire = true;
      expect(buttons() & Button.Fire).toBeTruthy();
      input.onTarget = false;
      expect(buttons() & Button.Fire).toBe(0);
    });
  });
});

describe('folding keys', () => {
  it('a piece key folds at once, keeps folding while held, and leaves the sheet in hand', () => {
    key('KeyQ');
    expect(input.urgent).toBe(true);
    let c = input.take();
    expect(c.piece).toBe(0); expect(c.buttons & Button.Place).toBeTruthy();
    c = input.take();
    expect(c.piece).toBe(-1); expect(c.buttons & Button.Place).toBeTruthy();
    key('KeyQ', false);
    c = input.take();
    expect(c.piece).toBe(-1); expect(c.buttons & Button.Place).toBe(0);
  });

  it('a tap shorter than a tick still folds, and two taps fold twice', () => {
    key('KeyQ'); key('KeyQ', false);
    expect(input.take().buttons & Button.Place).toBeTruthy();
    key('KeyQ'); key('KeyQ', false);
    expect(input.take().buttons & Button.Place).toBe(0);
    expect(input.take().buttons & Button.Place).toBeTruthy();
    expect(input.take().buttons & Button.Place).toBe(0);
  });

  it('can show the ghost first, and can give the weapon back on release', () => {
    settings.instantFold = false; settings.weaponBack = true;
    key('KeyV');
    const c = input.take();
    expect(c.piece).toBe(1); expect(c.buttons & Button.Place).toBe(0);
    key('KeyV', false);
    expect(input.take().piece).toBe(-2);
    expect(input.take().piece).toBe(-1);
  });

  it('choosing a weapon with the piece key still down stops the folding', () => {
    key('KeyQ'); input.take(); key('Digit2');
    const c = input.take();
    expect(c.slot).toBe(1); expect(c.buttons & Button.Place).toBe(0);
  });

  it('an old save gains the new keys without losing any the player chose', () => {
    const old = structuredClone(settings.bindings) as unknown as Record<string, string[]>;
    for (const k of ['panel', 'slope', 'bridge', 'dome', 'refold', 'stock']) delete old[k];
    old.interact = ['KeyE', 'KeyF', 'Pad3']; old.shoulder = ['KeyQ', 'Mouse1', 'Pad11']; old.crouch = ['KeyX', '', 'Pad1'];
    const b = sanitize({ bindings: old }).bindings;
    expect(b.panel[0]).toBe('KeyQ'); expect(b.shoulder[0]).toBe('KeyT'); expect(b.interact[0]).toBe('KeyE'); expect(b.refold[0]).toBe('KeyF');
    expect(b.crouch[0]).toBe('KeyX'); expect(b.bridge[0]).toBe('');
  });
});
