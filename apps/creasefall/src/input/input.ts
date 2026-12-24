import { BALANCE } from '../config/balance.ts';
import { DEG, clamp, clamp01 } from '../core/math.ts';
import { Button, emptyCommand } from '../sim/types.ts';
import type { InputCommand } from '../sim/types.ts';
import type { Action, Settings } from '../game/settings.ts';

const HELD: ReadonlyArray<readonly [Action, number]> = [
  ['fire', Button.Fire], ['aim', Button.Aim], ['jump', Button.Jump], ['sprint', Button.Sprint], ['crouch', Button.Crouch],
  ['reload', Button.Reload], ['interact', Button.Interact], ['shoulder', Button.Shoulder], ['next', Button.Next], ['prev', Button.Prev],
  ['refold', Button.Refold], ['stock', Button.Stock], ['gadget', Button.Gadget], ['gadgetNext', Button.GadgetNext],
];
const SLOTS: readonly Action[] = ['slot1', 'slot2', 'slot3', 'slot4', 'slot5'];
export const PIECES: readonly Action[] = ['panel', 'slope', 'bridge', 'dome'];

/** Radians per count at sensitivity 1. */
const MOUSE = 0.0022;
/** Radians per pixel of thumb travel at sensitivity 1. */
const TOUCH = 0.0056;

export type Device = 'keys' | 'pad' | 'touch';

export interface LookContext {
  /** 0 from the hip, 1 fully aimed. */
  ads: number;
  /** Field of view while aimed over the normal one, as a tangent ratio. */
  zoom: number;
  /** 1 normally, lower when a gamepad crosshair passes over somebody. */
  friction: number;
}

/**
 * Gathers keyboard, mouse, gamepad and touch into commands. Presses are latched until a tick has seen them,
 * so a click shorter than a tick still fires, and look movement is available the moment it arrives.
 */
export class Input {
  /** The device used last, so prompts can name the right button. */
  device: Device = 'keys';
  enabled = false;
  /** Look movement not yet handed to the simulation. */
  pendingYaw = 0;
  pendingPitch = 0;
  onPause: () => void = () => {};
  onDebug: () => void = () => {};
  onMap: () => void = () => {};
  onDevice: () => void = () => {};
  /** Gamepad buttons pressed while no game input is wanted. */
  onMenu: (button: number) => void = () => {};
  /** While set, the next input is reported here instead of being played. */
  capture: ((code: string) => void) | null = null;
  /** When the newest unseen press happened, for measuring latency. */
  pressedAt = 0;

  private readonly settings: Settings;
  private readonly down = new Set<string>();
  private readonly latched = new Set<Action>();
  private readonly toggled = { aim: false, crouch: false, sprint: false };
  private sent = 0;
  private repress = 0;
  private slot = -1;
  /** Piece asked for since the last tick, and the one whose key may still be down. */
  private piece = -1;
  private folding = -1;
  private tapped = false;
  private fresh = false;
  private look: LookContext = { ads: 0, zoom: 1, friction: 1 };
  private padButtons: boolean[] = [];
  private stick = { x: 0, y: 0, lx: 0, ly: 0 };
  private padSprint = false;
  private crouchAge = 0;
  private thumb = { x: 0, y: 0, run: false };
  /** Set while the crosshair covers somebody, for players who let the weapon fire by itself. */
  onTarget = false;
  /** Set while there is nothing in reach to use. The use button on a gamepad then swaps the gadget. */
  idle = false;
  private menuWait = 0;
  private steady = false;
  private skipMove = false;
  private touched = -9999;
  private readonly canvas: HTMLElement;

  constructor(canvas: HTMLElement, settings: Settings) {
    this.canvas = canvas;
    this.settings = settings;
    window.addEventListener('keydown', (ev) => this.key(ev, true));
    window.addEventListener('keyup', (ev) => this.key(ev, false));
    window.addEventListener('mousedown', (ev) => {
      if (this.echo()) return;
      if (this.capture) { if (this.enabled) ev.preventDefault(); this.press(`Mouse${ev.button}`); return; }
      if (!this.enabled) return;
      ev.preventDefault();
      if (ev.target === canvas && document.pointerLockElement !== canvas) this.lock();
      this.press(`Mouse${ev.button}`);
    });
    for (const type of ['pointerdown', 'pointerup'] as const) {
      window.addEventListener(type, (ev) => { if (ev.pointerType !== 'mouse') { this.touched = performance.now(); this.setDevice('touch'); } }, true);
    }
    window.addEventListener('mouseup', (ev) => this.release(`Mouse${ev.button}`));
    window.addEventListener('contextmenu', (ev) => { if (this.enabled || this.capture) ev.preventDefault(); });
    window.addEventListener('wheel', (ev) => {
      if (!this.enabled && !this.capture) return;
      ev.preventDefault();
      const code = ev.deltaY > 0 ? 'WheelDown' : 'WheelUp';
      this.press(code);
      this.release(code);
    }, { passive: false });
    window.addEventListener('mousemove', (ev) => {
      // Around the moment of locking, browsers report the pointer's jump as if the hand had moved it.
      if (!this.enabled || !this.steady || this.echo()) return;
      if (this.skipMove) { this.skipMove = false; return; }
      this.setDevice('keys');
      const k = this.scale() * MOUSE * settings.sensitivity;
      this.pendingYaw -= ev.movementX * k;
      this.pendingPitch -= ev.movementY * k * (settings.invertY ? -1 : 1);
    });
    window.addEventListener('blur', () => this.releaseAll());
    document.addEventListener('pointerlockchange', () => {
      this.steady = this.skipMove = this.locked;
      if (this.locked) return;
      const own = performance.now() - this.letGo < 1000;
      this.letGo = -Infinity;
      // Browsers report a release a little late. When play has gone on since, it was not the player asking for a pause.
      if (this.enabled) { if (own) this.lock(); else this.onPause(); }
    });
  }

  /** When the game itself last let go of the mouse. */
  private letGo = -Infinity;

  /** Browsers follow a tap with a made-up mouse click. It is not a mouse. */
  private echo(): boolean { return performance.now() - this.touched < 800; }

  /** Asks for raw mouse movement, and settles for normal movement where that is not offered. */
  lock(): void {
    const el = this.canvas as HTMLElement & { requestPointerLock(o?: { unadjustedMovement: boolean }): Promise<void> | undefined };
    const again = (): void => { void Promise.resolve(el.requestPointerLock()).catch(() => { /* the next click tries again */ }); };
    try {
      const p = el.requestPointerLock({ unadjustedMovement: true });
      if (p) p.catch((e: unknown) => { if ((e as { name?: string })?.name === 'NotSupportedError') again(); });
    } catch { again(); }
  }

  start(): void { this.releaseAll(); this.enabled = true; if (this.device === 'keys') this.lock(); }

  stop(): void {
    this.enabled = false;
    this.releaseAll();
    if (document.pointerLockElement) { this.letGo = performance.now(); document.exitPointerLock(); }
  }

  setLook(l: LookContext): void { this.look = l; }

  get locked(): boolean { return document.pointerLockElement === this.canvas; }

  /** True when a button went down that no tick has seen yet. */
  get urgent(): boolean { return this.fresh; }

  private scale(): number {
    const l = this.look;
    // Equal hand movement moves the picture equally far, whatever the zoom.
    return 1 + (l.zoom * this.settings.aimSensitivity - 1) * l.ads;
  }

  private setDevice(d: Device): void {
    if (d === this.device) return;
    this.device = d;
    this.onDevice();
  }

  private key(ev: KeyboardEvent, on: boolean): void {
    if (this.capture) {
      if (on && !ev.repeat) { ev.preventDefault(); ev.stopPropagation(); this.press(ev.code); }
      return;
    }
    if (!on) { this.release(ev.code); return; }
    if (this.is('debug', ev.code)) { ev.preventDefault(); if (!ev.repeat) this.onDebug(); return; }
    if (!this.enabled) return;
    if (ev.code === 'Escape') { ev.preventDefault(); this.onPause(); return; }
    const typing = ev.ctrlKey || ev.metaKey || ev.altKey;
    if (!typing || this.bound(ev.code)) ev.preventDefault();
    if (!ev.repeat) this.press(ev.code);
  }

  private is(a: Action, code: string): boolean { if (code.startsWith('@')) return code.slice(1) === a; const b = this.settings.bindings[a]; return b[0] === code || b[1] === code || b[2] === code; }
  private bound(code: string): boolean { return Object.values(this.settings.bindings).some((b) => b.includes(code)); }

  private press(code: string): void {
    if (this.capture) { const c = this.capture; this.capture = null; c(code); return; }
    if (!this.enabled) return;
    if (this.is('map', code)) { this.onMap(); return; }
    this.setDevice(code.startsWith('Pad') ? 'pad' : code.startsWith('@') ? 'touch' : 'keys');
    this.down.add(code);
    for (const [a, bit] of HELD) {
      if (!this.is(a, code)) continue;
      if (a === 'aim' && this.presses(this.settings.toggleAim, code)) this.toggled.aim = !this.toggled.aim;
      if (a === 'crouch' && this.presses(this.settings.toggleCrouch, code)) { this.toggled.crouch = !this.toggled.crouch; this.crouchAge = 0; }
      if (a === 'jump' && code.startsWith('@')) this.toggled.crouch = false;
      if (a === 'sprint' && this.settings.toggleSprint) this.toggled.sprint = !this.toggled.sprint;
      if (a === 'sprint' && code.startsWith('Pad')) this.padSprint = true;
      // Released and pressed again inside one tick: leave a gap so the simulation sees a new press.
      if (this.sent & bit) this.repress |= bit;
      this.latched.add(a);
      if (a === 'interact' && this.idle && code.startsWith('Pad')) this.latched.add('gadgetNext');
      this.touch();
    }
    const s = SLOTS.findIndex((a) => this.is(a, code));
    if (s >= 0) { this.slot = s; this.folding = -1; this.touch(); }
    if (this.is('aim', code) || this.is('next', code) || this.is('prev', code)) this.folding = -1;
    const p = PIECES.findIndex((a) => this.is(a, code));
    if (p >= 0) {
      if (this.sent & Button.Place && p === this.folding) this.repress |= Button.Place;
      this.piece = this.folding = p;
      this.tapped = this.settings.instantFold;
      this.touch();
    }
  }

  /** Holding a second thumb on a button while moving and aiming is one thumb too many, so on touch these stay pressed. */
  private presses(setting: boolean, code: string): boolean { return setting || code.startsWith('@'); }

  /** A button on the screen, by the action it stands for. */
  virtual(a: Action, on: boolean): void { if (on) this.press(`@${a}`); else this.release(`@${a}`); }

  pickSlot(i: number): void { if (this.enabled && i >= 0 && i < SLOTS.length) { this.slot = i; this.folding = -1; this.touch(); } }

  /** Left thumb: right and down are positive, as on a gamepad. */
  stickMove(x: number, y: number, run: boolean): void { this.thumb.x = x; this.thumb.y = y; this.thumb.run = run; }

  /** Turns the view by a drag in pixels. */
  drag(dx: number, dy: number): void {
    if (!this.enabled) return;
    const k = this.scale() * TOUCH * this.settings.touchSensitivity * this.look.friction;
    this.pendingYaw -= dx * k;
    this.pendingPitch -= dy * k * 0.8 * (this.settings.invertY ? -1 : 1);
  }

  private touch(): void {
    if (!this.fresh) this.pressedAt = performance.now();
    this.fresh = true;
  }

  private release(code: string): void { this.down.delete(code); }

  private releaseAll(): void {
    this.down.clear(); this.latched.clear();
    this.toggled.aim = this.toggled.crouch = this.toggled.sprint = false;
    this.padSprint = false;
    this.thumb.x = this.thumb.y = 0; this.thumb.run = false; this.onTarget = false;
    this.sent = this.repress = 0; this.slot = this.piece = this.folding = -1; this.tapped = this.fresh = false;
    this.pendingYaw = this.pendingPitch = 0;
  }

  private holds(a: Action): boolean { if (this.down.has(`@${a}`)) return true; const b = this.settings.bindings[a]; return b.some((c) => c !== '' && this.down.has(c)); }

  /** Reads the gamepad. Call once per frame, also in menus. */
  poll(dt: number): void {
    const pad = navigator.getGamepads?.().find((p) => p && p.connected) ?? null;
    if (!pad) { this.stick.x = this.stick.y = this.stick.lx = this.stick.ly = 0; return; }
    pad.buttons.forEach((b, i) => {
      const on = b.pressed || b.value > 0.4;
      if (on !== (this.padButtons[i] ?? false)) {
        this.padButtons[i] = on;
        if (!on) this.release(`Pad${i}`);
        else if (i === 9 && !this.capture) { this.setDevice('pad'); this.onPause(); } else if (!this.enabled && !this.capture) { this.setDevice('pad'); this.onMenu(i); } else this.press(`Pad${i}`);
      }
    });
    const flip = this.settings.swapSticks;
    const read = (ix: number, iy: number): [number, number] => {
      const x = pad.axes[ix] ?? 0, y = pad.axes[iy] ?? 0, m = Math.hypot(x, y), dead = 0.13;
      if (m < dead) return [0, 0];
      const k = clamp01((m - dead) / (0.96 - dead)) / m;
      return [x * k, y * k];
    };
    const [lx, ly] = read(flip ? 2 : 0, flip ? 3 : 1), [rx, ry] = read(flip ? 0 : 2, flip ? 1 : 3);
    const s = this.stick;
    s.lx = lx; s.ly = ly; s.x = rx; s.y = ry;
    if (Math.hypot(lx, ly, rx, ry) > 0.2) this.setDevice('pad');
    if (!this.enabled) {
      // The stick walks through menus, repeating while held.
      this.menuWait = Math.abs(ly) < 0.5 ? 0 : this.menuWait - dt;
      if (Math.abs(ly) >= 0.5 && this.menuWait <= 0) { this.menuWait = 0.24; this.onMenu(ly > 0 ? 13 : 12); }
      return;
    }
    if (Math.hypot(lx, ly) < 0.35) this.padSprint = false;
    // Fine control near the centre, fast turns at the rim.
    const m = Math.hypot(rx, ry);
    if (m > 0) {
      const curve = m ** 0.9 * (0.35 + 0.65 * m);
      const k = (curve / m) * dt * this.settings.padSensitivity * this.scale() * this.look.friction;
      this.pendingYaw -= rx * k * 235 * DEG;
      this.pendingPitch -= ry * k * 150 * DEG * (this.settings.invertY ? -1 : 1);
    }
  }

  /** Hands one tick's worth of input to the simulation. All waiting look movement goes along. */
  take(): InputCommand {
    const c = emptyCommand();
    const st = this.settings;
    // Running on after a slide stands up again, and aiming keeps a hard-pushed thumb at a walk.
    if (this.thumb.run && this.toggled.crouch && ++this.crouchAge > 50) this.toggled.crouch = false;
    const run = this.thumb.run && !this.toggled.aim;
    c.moveX = clamp((this.holds('right') ? 1 : 0) - (this.holds('left') ? 1 : 0) + this.stick.lx + this.thumb.x, -1, 1);
    c.moveY = clamp((this.holds('forward') ? 1 : 0) - (this.holds('back') ? 1 : 0) - this.stick.ly - this.thumb.y, -1, 1);
    for (const [a, bit] of HELD) {
      let on = this.holds(a) || this.latched.has(a);
      if (a === 'aim' && this.presses(st.toggleAim, this.device === 'touch' ? '@' : '')) on = this.toggled.aim;
      if (a === 'crouch' && this.presses(st.toggleCrouch, this.device === 'touch' ? '@' : '')) on = this.toggled.crouch;
      if (a === 'sprint') on = (st.toggleSprint ? this.toggled.sprint : on) || this.padSprint || run;
      if (a === 'fire' && this.device === 'touch' && st.autoFire && this.onTarget) on = true;
      if (on) c.buttons |= bit;
    }
    if (st.toggleSprint && Math.hypot(c.moveX, c.moveY) < 0.1) this.toggled.sprint = false;
    // A piece key folds for as long as it is held.
    const key = this.folding >= 0 && this.holds(PIECES[this.folding]!);
    if (this.tapped || (key && st.instantFold)) c.buttons |= Button.Place;
    c.piece = this.piece;
    if (this.piece < 0 && this.folding >= 0 && !key && !(this.repress & Button.Place)) {
      if (this.device === 'touch' ? st.touchWeaponBack : st.weaponBack) c.piece = -2;
      this.folding = -1;
    }
    this.piece = -1;
    this.tapped = false;
    c.buttons &= ~this.repress;
    const again = this.repress;
    this.repress = 0;
    this.sent = c.buttons;
    this.latched.clear();
    if (again) for (const [a, bit] of HELD) if (again & bit) this.latched.add(a);
    if (again & Button.Place) this.tapped = true;
    this.fresh = again !== 0;
    c.slot = this.slot;
    this.slot = -1;
    c.lookYaw = this.pendingYaw;
    c.lookPitch = this.pendingPitch;
    this.pendingYaw = this.pendingPitch = 0;
    return c;
  }
}

export const zoomRatio = (fov: number, aimFov: number): number => Math.tan((aimFov * DEG) / 2) / Math.tan((fov * DEG) / 2);
export const PITCH_LIMIT = BALANCE.camera.pitchLimitDeg * DEG;
