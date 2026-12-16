import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { Engine, FIXED_DT, Phase, type System } from './engine';
import { Input, type Action } from './input';

/**
 * Real key and gamepad events, driven through the engine at different frame rates. The scripted
 * debug path used by the browser tests never touches this code, so it is covered here.
 */

interface FakePad { connected: boolean; buttons: Array<{ pressed: boolean; value: number }>; axes: number[] }

const globals = globalThis as Record<string, unknown>;
let saved: Record<string, PropertyDescriptor | undefined>;
let win: EventTarget;
let pad: FakePad | null;
const element = { contains: () => true } as unknown as HTMLElement;

function setGlobal(name: string, value: unknown): void {
  Object.defineProperty(globalThis, name, { value, configurable: true, writable: true });
}

beforeEach(() => {
  saved = {};
  for (const name of ['window', 'document', 'navigator']) saved[name] = Object.getOwnPropertyDescriptor(globalThis, name);
  win = new EventTarget();
  pad = null;
  setGlobal('window', win);
  setGlobal('document', { pointerLockElement: null });
  setGlobal('navigator', { getGamepads: () => (pad ? [pad] : []) });
});

afterEach(() => {
  for (const [name, d] of Object.entries(saved)) {
    if (d) Object.defineProperty(globalThis, name, d);
    else delete globals[name];
  }
});

function key(type: 'keydown' | 'keyup', code: string): void {
  win.dispatchEvent(Object.assign(new Event(type), { code, repeat: false }));
}

function mouse(type: 'mousedown' | 'mouseup', button: number): void {
  const e = Object.assign(new Event(type), { button });
  Object.defineProperty(e, 'target', { value: element });
  win.dispatchEvent(e);
}

function makePad(): FakePad {
  return { connected: true, buttons: Array.from({ length: 17 }, () => ({ pressed: false, value: 0 })), axes: [0, 0, 0, 0] };
}

/** Counts how often each engine callback saw an action pressed. */
class Probe implements System {
  readonly name = 'probe';
  readonly phase = Phase.Gameplay;
  fixed = 0;
  frame = 0;
  late = 0;
  fixedSteps = 0;
  constructor(readonly input: Input, readonly action: Action) {}
  fixedUpdate(): void {
    this.fixedSteps++;
    if (this.input.pressed(this.action)) this.fixed++;
  }
  update(): void {
    if (this.input.pressed(this.action)) this.frame++;
  }
  lateUpdate(): void {
    if (this.input.pressed(this.action)) this.late++;
  }
}

function rig(action: Action): { engine: Engine; input: Input; probe: Probe } {
  const engine = new Engine();
  const input = engine.add(new Input());
  input.attach(element);
  const probe = engine.add(new Probe(input, action));
  return { engine, input, probe };
}

describe('Input edges', () => {
  it('reaches update and lateUpdate readers once (weapon switch, reload, punch)', () => {
    for (const [action, code] of [['nextWeapon', 'Digit2'], ['reload', 'KeyR'], ['melee', 'KeyQ'], ['holster', 'KeyX']] as const) {
      const { engine, probe } = rig(action);
      engine.step(FIXED_DT);
      key('keydown', code);
      engine.step(FIXED_DT);
      engine.step(FIXED_DT);
      key('keyup', code);
      engine.step(FIXED_DT);
      expect([action, probe.frame, probe.late]).toEqual([action, 1, 1]);
    }
  });

  it('reaches lateUpdate readers for the mouse (single shots)', () => {
    const { engine, probe } = rig('fire');
    engine.step(FIXED_DT);
    mouse('mousedown', 0);
    engine.step(FIXED_DT);
    engine.step(FIXED_DT);
    expect(probe.late).toBe(1);
  });

  it('keeps a press for the fixed step on a display faster than the simulation', () => {
    // 240 Hz: three frames in four run no fixed step. Every press must still arrive, once.
    const { engine, probe } = rig('enterVehicle');
    const dt = 1 / 240;
    let presses = 0;
    for (let f = 0; f < 240; f++) {
      if (f % 7 === 3) {
        key('keydown', 'KeyF');
        presses++;
      }
      if (f % 7 === 5) key('keyup', 'KeyF');
      engine.step(dt);
    }
    expect(presses).toBeGreaterThan(30);
    expect(probe.fixed).toBe(presses);
    expect(probe.frame).toBe(presses);
    expect(probe.late).toBe(presses);
  });

  it('gives a fixed-step reader one press when a slow frame runs several steps', () => {
    const { engine, probe } = rig('jump');
    engine.step(FIXED_DT);
    key('keydown', 'Space');
    const before = probe.fixedSteps;
    engine.step(FIXED_DT * 3.5);
    expect(probe.fixedSteps - before).toBeGreaterThanOrEqual(3);
    expect(probe.fixed).toBe(1);
    engine.step(FIXED_DT);
    expect(probe.fixed).toBe(1);
  });

  it('registers a tap that is pressed and released between two frames', () => {
    const { engine, input, probe } = rig('jump');
    engine.step(FIXED_DT);
    key('keydown', 'Space');
    key('keyup', 'Space');
    engine.step(FIXED_DT);
    expect(input.down('jump')).toBe(false);
    expect([probe.fixed, probe.frame, probe.late]).toEqual([1, 1, 1]);
  });

  it('does not replay a press made while paused', () => {
    const { engine, probe } = rig('jump');
    engine.step(FIXED_DT);
    engine.setPaused(true);
    key('keydown', 'Space');
    engine.step(FIXED_DT);
    key('keyup', 'Space');
    engine.step(FIXED_DT);
    engine.setPaused(false);
    for (let i = 0; i < 4; i++) engine.step(FIXED_DT);
    expect(probe.fixed).toBe(0);
  });

  it('does not replay a gameplay press made while a menu owns the keyboard', () => {
    const { engine, input, probe } = rig('enterVehicle');
    engine.step(1 / 240);
    input.gameplayEnabled = false;
    key('keydown', 'KeyF');
    engine.step(1 / 240);
    key('keyup', 'KeyF');
    input.gameplayEnabled = true;
    for (let i = 0; i < 12; i++) engine.step(1 / 240);
    expect([probe.fixed, probe.frame, probe.late]).toEqual([0, 0, 0]);
  });

  it('still reads menu keys while gameplay input is off', () => {
    const { engine, input, probe } = rig('pause');
    input.gameplayEnabled = false;
    engine.step(FIXED_DT);
    key('keydown', 'Escape');
    engine.step(FIXED_DT);
    expect(probe.frame).toBe(1);
  });

  it('reports releases once per reader', () => {
    const engine = new Engine();
    const input = engine.add(new Input());
    input.attach(element);
    const seen = { fixed: 0, frame: 0 };
    engine.add({
      name: 'release-probe',
      phase: Phase.Gameplay,
      fixedUpdate: () => { if (input.released('aim')) seen.fixed++; },
      lateUpdate: () => { if (input.released('aim')) seen.frame++; },
    });
    mouse('mousedown', 2);
    engine.step(FIXED_DT);
    mouse('mouseup', 2);
    for (let i = 0; i < 6; i++) engine.step(1 / 200);
    expect(seen).toEqual({ fixed: 1, frame: 1 });
  });
});

describe('Input gamepad', () => {
  it('delivers button presses to every kind of reader, once', () => {
    for (const dt of [FIXED_DT, 1 / 144, FIXED_DT * 2.5]) {
      const { engine, input, probe } = rig('enterVehicle');
      pad = makePad();
      engine.step(dt);
      pad.buttons[3] = { pressed: true, value: 1 };
      for (let i = 0; i < 6; i++) engine.step(dt);
      expect(input.down('enterVehicle')).toBe(true);
      pad.buttons[3] = { pressed: false, value: 0 };
      for (let i = 0; i < 6; i++) engine.step(dt);
      expect([dt, probe.fixed, probe.frame, probe.late]).toEqual([dt, 1, 1, 1]);
      expect(input.lastDevice).toBe('gamepad');
    }
  });

  it('releases held buttons when the pad disconnects', () => {
    const { engine, input } = rig('sprint');
    pad = makePad();
    pad.buttons[0] = { pressed: true, value: 1 };
    engine.step(FIXED_DT);
    expect(input.down('sprint')).toBe(true);
    pad = null;
    engine.step(FIXED_DT);
    expect(input.down('sprint')).toBe(false);
  });
});

describe('Input touch (the on-screen controls as a third device)', () => {
  it('delivers a held on-screen button to every kind of reader, once', () => {
    for (const dt of [FIXED_DT, 1 / 144, FIXED_DT * 2.5]) {
      const { engine, input, probe } = rig('enterVehicle');
      engine.step(dt);
      input.setVirtual('enterVehicle', true);
      for (let i = 0; i < 6; i++) engine.step(dt);
      expect(input.down('enterVehicle')).toBe(true);
      input.setVirtual('enterVehicle', false);
      for (let i = 0; i < 6; i++) engine.step(dt);
      expect(input.down('enterVehicle')).toBe(false);
      expect([dt, probe.fixed, probe.frame, probe.late]).toEqual([dt, 1, 1, 1]);
      expect(input.lastDevice).toBe('touch');
    }
  });

  it('registers a tap: pressed and released by one event between two frames', () => {
    // The weapon button presses and releases in the same call (ui/touch/controller.ts).
    for (const dt of [FIXED_DT, 1 / 240]) {
      const { engine, input, probe } = rig('nextWeapon');
      engine.step(dt);
      input.setVirtual('nextWeapon', true);
      input.setVirtual('nextWeapon', false);
      for (let i = 0; i < 8; i++) engine.step(dt);
      expect(input.down('nextWeapon')).toBe(false);
      expect([dt, probe.fixed, probe.frame, probe.late]).toEqual([dt, 1, 1, 1]);
    }
  });

  it('reports the release of an on-screen button once per reader', () => {
    const engine = new Engine();
    const input = engine.add(new Input());
    input.attach(element);
    const seen = { fixed: 0, frame: 0 };
    engine.add({
      name: 'release-probe',
      phase: Phase.Gameplay,
      fixedUpdate: () => { if (input.released('fire')) seen.fixed++; },
      lateUpdate: () => { if (input.released('fire')) seen.frame++; },
    });
    input.setVirtual('fire', true);
    engine.step(FIXED_DT);
    input.setVirtual('fire', false);
    for (let i = 0; i < 6; i++) engine.step(1 / 200);
    expect(seen).toEqual({ fixed: 1, frame: 1 });
  });

  it('keeps an action down while either the key or the on-screen button holds it', () => {
    const { engine, input } = rig('sprint');
    key('keydown', 'ShiftLeft');
    input.setVirtual('sprint', true);
    engine.step(FIXED_DT);
    key('keyup', 'ShiftLeft');
    engine.step(FIXED_DT);
    expect(input.down('sprint')).toBe(true);
    input.setVirtual('sprint', false);
    engine.step(FIXED_DT);
    expect(input.down('sprint')).toBe(false);
  });

  it('feeds the stick into movement and steering, kept within one', () => {
    const { engine, input } = rig('jump');
    input.setVirtualStick(0.4, -0.25);
    engine.step(FIXED_DT);
    expect(input.axis('moveX')).toBeCloseTo(0.4, 9);
    expect(input.axis('moveY')).toBeCloseTo(-0.25, 9);
    expect(input.axis('steer')).toBeCloseTo(0.4, 9);
    expect(input.lastDevice).toBe('touch');
    // With a key held the same way the sum still stays within one.
    key('keydown', 'KeyD');
    input.setVirtualStick(3, 5);
    engine.step(FIXED_DT);
    expect(input.axis('moveX')).toBe(1);
    expect(input.axis('moveY')).toBe(1);
    key('keyup', 'KeyD');
    input.setVirtualStick(0, 0);
    engine.step(FIXED_DT);
    expect(input.axis('moveX')).toBe(0);
    expect(input.axis('steer')).toBe(0);
  });

  it('reads the on-screen pedals as full throttle and full brake', () => {
    const { engine, input } = rig('throttle');
    engine.step(FIXED_DT);
    expect(input.axis('throttle')).toBe(0);
    input.setVirtual('throttle', true);
    engine.step(FIXED_DT);
    expect(input.axis('throttle')).toBe(1);
    expect(input.axis('brake')).toBe(0);
    input.setVirtual('throttle', false);
    input.setVirtual('brake', true);
    engine.step(FIXED_DT);
    expect(input.axis('throttle')).toBe(0);
    expect(input.axis('brake')).toBe(1);
  });

  it('turns a dragged finger into look, scaled by the touch sensitivity and inverted on request', () => {
    const { engine, input } = rig('jump');
    input.touchSensitivity = 0.01;
    input.addLook(30, -10);
    input.addLook(10, -10);
    engine.step(FIXED_DT);
    expect(input.lookDelta().x).toBeCloseTo(0.4, 9);
    expect(input.lookDelta().y).toBeCloseTo(-0.2, 9);
    // Look is per frame: nothing is left for the next one.
    engine.step(FIXED_DT);
    expect(input.lookDelta()).toEqual({ x: 0, y: 0 });
    input.invertY = true;
    input.addLook(0, 10);
    engine.step(FIXED_DT);
    expect(input.lookDelta().y).toBeCloseTo(-0.1, 9);
  });

  it('lets go of every on-screen control at once, and of nothing else', () => {
    const { engine, input } = rig('fire');
    key('keydown', 'KeyW');
    input.setVirtual('fire', true);
    input.setVirtual('aim', true);
    input.setVirtualStick(1, 1);
    engine.step(FIXED_DT);
    input.releaseVirtual();
    engine.step(FIXED_DT);
    expect(input.down('fire')).toBe(false);
    expect(input.down('aim')).toBe(false);
    expect(input.axis('moveX')).toBe(0);
    expect(input.down('forward')).toBe(true);
  });

  it('hands the screen back to a keyboard when a key is pressed', () => {
    const { engine, input } = rig('jump');
    input.setVirtual('jump', true);
    engine.step(FIXED_DT);
    expect(input.lastDevice).toBe('touch');
    key('keydown', 'KeyW');
    engine.step(FIXED_DT);
    expect(input.lastDevice).toBe('keyboard');
  });
});
