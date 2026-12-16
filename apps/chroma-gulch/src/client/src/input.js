// Keyboard, mouse, gamepad and touch -> one input state per simulation tick.
import { BTN } from '../../shared/constants.js';
import { clamp } from '../../shared/math.js';

export const DEFAULT_KEYS = {
  forward: ['KeyW', 'ArrowUp'], back: ['KeyS', 'ArrowDown'], left: ['KeyA', 'ArrowLeft'], right: ['KeyD', 'ArrowRight'],
  jump: ['Space'], sprint: ['ShiftLeft', 'ShiftRight'], sneak: ['ControlLeft', 'KeyC'],
  interact: ['KeyE'], ability: ['KeyQ'], super: ['KeyR'], toss: ['KeyF'], pebble: ['KeyG'],
  camera: ['KeyT'], map: ['KeyM', 'Tab'], chat: ['Enter'], emote: ['KeyB'],
  swap: ['KeyX'], whistle: ['KeyZ'], flinch: ['KeyV'], faint: ['KeyN'],
  leave: ['KeyL'], haul: ['KeyH'], help: ['F1'],
};

/** Radians of camera turn per CSS pixel a thumb drags, at a sensitivity of 1 (a phone's half-screen swipe is most of a turn). */
export const TOUCH_LOOK = 0.0065;
/** Keys that are buttons of the simulation, by action. */
const KEY_BTN = { jump: BTN.JUMP, sprint: BTN.SPRINT, sneak: BTN.SNEAK, interact: BTN.INTERACT, ability: BTN.ABILITY, super: BTN.SUPER, swap: BTN.SWAP };

export class Input {
  constructor(canvas, settings) {
    this.canvas = canvas;
    this.settings = settings;
    this.keys = new Set();
    this.mouse = { dx: 0, dy: 0, x: 0, y: 0, left: false, right: false, wheel: 0 };
    this.locked = false;
    this.enabled = true; // false while a text field or menu has focus
    this.wantLock = false; // third-person modes capture the pointer; top-down modes do not
    this.tabWalks = false; // at the campfire Tab is the browser's: it walks the buttons on screen
    this.pressed = new Set(); // actions pressed since last consume
    this.struck = 0; // buttons that went down since the last poll: a tap that fits between two frames still counts once
    this.onAction = () => {};
    this.bindings = { ...DEFAULT_KEYS };
    this._codeToAction = new Map();
    this._rebuild();
    this.pad = { lx: 0, ly: 0, rx: 0, ry: 0, btn: 0 };
    // written by TouchControls (touch.js): the stick (x right, z forward), the buttons its thumbs
    // hold, and the look drag in CSS pixels since the last frame
    this.touch = { on: false, x: 0, z: 0, held: 0, dx: 0, dy: 0, wheel: 0 };

    window.addEventListener('keydown', (e) => this._key(e, true));
    window.addEventListener('keyup', (e) => this._key(e, false));
    window.addEventListener('blur', () => { this.keys.clear(); this.mouse.left = this.mouse.right = false; this.struck = 0; });
    document.addEventListener('visibilitychange', () => { if (document.hidden) this.keys.clear(); });
    canvas.addEventListener('mousedown', (e) => this.mouseDown(e));
    window.addEventListener('mouseup', (e) => { if (e.button === 0) this.mouse.left = false; if (e.button === 2) this.mouse.right = false; });
    canvas.addEventListener('contextmenu', (e) => e.preventDefault());
    window.addEventListener('mousemove', (e) => {
      if (this.locked) { this.mouse.dx += e.movementX; this.mouse.dy += e.movementY; }
      this.mouse.x = e.clientX; this.mouse.y = e.clientY;
    });
    canvas.addEventListener('wheel', (e) => { this.mouse.wheel += Math.sign(e.deltaY); e.preventDefault(); }, { passive: false });
    document.addEventListener('pointerlockchange', () => { this.locked = document.pointerLockElement === canvas; });
  }
  _rebuild() {
    this._codeToAction.clear();
    for (const [action, codes] of Object.entries(this.bindings)) for (const c of codes) this._codeToAction.set(c, action);
  }
  /** A mouse button pressed on the game (also from the touch pad, when a mouse takes over from a thumb). */
  mouseDown(e) {
    if (!this.enabled) return;
    if (e.button === 2) { this.mouse.right = true; this.struck |= BTN.PAINT; } // holding to paint works on the very click that captures the mouse
    if (this.wantLock && !this.locked) { this.requestLock(); return; }
    if (e.button === 0) { this.mouse.left = true; this.struck |= BTN.ATTACK; this.pressed.add('primary'); this.onAction('primary'); }
  }
  requestLock() { if (this.canvas.requestPointerLock) { const r = this.canvas.requestPointerLock(); if (r && r.catch) r.catch(() => {}); } }
  releaseLock() { if (document.pointerLockElement) document.exitPointerLock(); }
  _key(e, down) {
    if (!this.enabled) { if (!down) this.keys.delete(e.code); return; }
    const t = e.target;
    if (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA')) return;
    // A button that has the keyboard keeps the keys that work it; so does Tab wherever it walks the controls.
    if (e.code === 'Tab' ? this.tabWalks : (e.code === 'Space' || e.code === 'Enter') && t && t.closest && t.closest('button, select, summary')) { if (!down) this.keys.delete(e.code); return; }
    const action = this._codeToAction.get(e.code);
    if (!action) return;
    if (e.code === 'Tab' || e.code === 'Space' || e.code === 'F1' || e.code.startsWith('Arrow')) e.preventDefault();
    if (down) {
      if (!this.keys.has(e.code)) { this.pressed.add(action); this.struck |= KEY_BTN[action] || 0; this.onAction(action); }
      this.keys.add(e.code);
    } else this.keys.delete(e.code);
  }
  down(action) {
    const codes = this.bindings[action];
    for (let i = 0; i < codes.length; i++) if (this.keys.has(codes[i])) return true;
    return false;
  }
  _pollPad() {
    const pads = navigator.getGamepads ? navigator.getGamepads() : [];
    const p = this.pad; p.lx = p.ly = p.rx = p.ry = 0; p.btn = 0;
    for (const g of pads) {
      if (!g || !g.connected) continue;
      const dz = (v) => (Math.abs(v) < 0.16 ? 0 : v);
      p.lx = dz(g.axes[0] || 0); p.ly = dz(g.axes[1] || 0); p.rx = dz(g.axes[2] || 0); p.ry = dz(g.axes[3] || 0);
      const b = (i) => g.buttons[i] && g.buttons[i].pressed;
      if (b(0)) p.btn |= BTN.JUMP; if (b(1)) p.btn |= BTN.SNEAK; if (b(2)) p.btn |= BTN.INTERACT; if (b(3)) p.btn |= BTN.ABILITY;
      if (b(4)) p.btn |= BTN.PAINT; if (b(5)) p.btn |= BTN.SUPER; if (b(7)) p.btn |= BTN.ATTACK; if (b(10)) p.btn |= BTN.SPRINT;
      break;
    }
    return p;
  }
  /** Raw movement axes: x = right(+)/left(-), z = forward(+)/back(-). */
  axes() {
    const pad = this._pollPad();
    const t = this.touch;
    const x = (this.down('right') ? 1 : 0) - (this.down('left') ? 1 : 0) + pad.lx + t.x;
    const z = (this.down('forward') ? 1 : 0) - (this.down('back') ? 1 : 0) - pad.ly + t.z;
    return { x: clamp(x, -1, 1), z: clamp(z, -1, 1) };
  }
  /**
   * The buttons down this tick. One that was pressed and let go since the last call is still
   * reported, once: at a low frame rate a quick tap can fall wholly between two polls, and a
   * jump or a tap-to-paint that vanishes is worse than one that lasts a tick.
   */
  buttons() {
    const struck = this.struck;
    this.struck = 0;
    if (!this.enabled) return 0;
    let b = this.pad.btn | struck | this.touch.held;
    if (this.down('jump')) b |= BTN.JUMP;
    if (this.down('sprint')) b |= BTN.SPRINT;
    if (this.down('sneak')) b |= BTN.SNEAK;
    if (this.down('interact')) b |= BTN.INTERACT;
    if (this.down('ability')) b |= BTN.ABILITY;
    if (this.down('super')) b |= BTN.SUPER;
    if (this.down('swap')) b |= BTN.SWAP;
    if (this.mouse.right) b |= BTN.PAINT;
    if (this.mouse.left) b |= BTN.ATTACK;
    return b;
  }
  /** Look delta since the last call (mouse, right stick, a thumb dragged across the screen), scaled by sensitivity. */
  consumeLook() {
    const k = this.settings.sensitivity ?? 1, s = k * 0.0024, ts = k * TOUCH_LOOK, inv = this.settings.invertY ? -1 : 1, t = this.touch;
    const out = { x: this.mouse.dx * s + this.pad.rx * 0.045 + t.dx * ts, y: (this.mouse.dy * s + t.dy * ts) * inv + this.pad.ry * 0.035, wheel: this.mouse.wheel + t.wheel };
    this.mouse.dx = 0; this.mouse.dy = 0; this.mouse.wheel = 0;
    t.dx = 0; t.dy = 0; t.wheel = 0;
    return out;
  }
  consumePressed() { const p = this.pressed; this.pressed = new Set(); return p; }
}
