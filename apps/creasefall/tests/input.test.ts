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
});
