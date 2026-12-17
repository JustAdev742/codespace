// Touch controls for phones and tablets: a stick under the left thumb, the camera under the
// right, and a ring of buttons that changes with what the chameleon is doing. All of it is
// handed to Input the way keys and the mouse are, so the predictor, the server and every rule
// of the game see the same buttons whichever way they were pressed.
import * as THREE from 'three';
import { h, setText, toggle, show } from './ui/dom.js';
import { BTN, PHASE, MOUNT, TEAM } from '../../shared/constants.js';
import { PF, BF } from '../../shared/protocol.js';
import { BS } from '../../shared/birds.js';
import { ROLE_DEFS } from '../../shared/roles.js';
import { CHAR } from '../../shared/physics/character.js';
import { angleDiff, clamp } from '../../shared/math.js';
import { aimsAtCursor, isSneaking } from './director.js';
import { fullScreen } from './ui/overlays.js';

const DEAD = 0.12; // the stick's dead zone, as a share of its throw
const RUN_ON = 1.32, RUN_OFF = 1.15; // a thumb pushed past the ring runs (and gallops); it stops a little inside it
const FOLLOW = 1.6; // further than this and the stick comes along under the thumb
const CREEP = 0.55; // on a raid, a push gentler than this creeps
const AIM_DRAG = 14; // pixels a thumb moves off an aim button before it aims by hand
const AIM_GAIN = 2.4; // a short drag reaches across the arena
/** The outer ring holds this many small buttons, this far out from the big one. */
export const OUTER = 5;
const RING_C = 152;

// --- pure helpers (tests/unit/touch.test.mjs) ----------------------------------------
/**
 * Where a thumb puts the stick. dx, dy: from the stick's centre in CSS pixels, y down.
 * Returns x (right +) and z (forward +) with the dead zone taken out, the push 0..1, and
 * whether the thumb is out past the run ring.
 */
export function stickVector(dx, dy, radius, running = false) {
  const d = Math.hypot(dx, dy);
  const raw = Math.min(1, d / radius);
  if (raw <= DEAD) return { x: 0, z: 0, m: 0, run: false };
  const m = (raw - DEAD) / (1 - DEAD);
  return { x: (dx / d) * m, z: (-dy / d) * m, m, run: d > radius * (running ? RUN_OFF : RUN_ON) };
}

/**
 * On a raid a gentle push is a creep, the way Ctrl is on a keyboard: under CREEP the stick
 * holds the sneak button and its push is stretched over the creeping pace; past it the push
 * starts where the creep left off, so the speed never jumps. `pace` is the walking pace the
 * push would otherwise scale (an egg in the arms slows it).
 */
export function creepShape(m, pace = CHAR.WALK) {
  if (m <= 0) return { m: 0, creep: false };
  if (m < CREEP) return { m: m / CREEP, creep: true };
  const k = Math.min(CHAR.SNEAK, pace) / pace;
  return { m: k + ((1 - k) * (m - CREEP)) / (1 - CREEP), creep: false };
}

/** The best thing to aim at: near, and near where the chameleon already faces. */
export function pickTarget(cands, x, z, yaw, range) {
  let best = null, bs = Infinity;
  for (const c of cands) {
    const dx = c.x - x, dz = c.z - z, d = Math.hypot(dx, dz);
    if (d > range || d < 0.2) continue;
    const s = d + Math.abs(angleDiff(yaw, Math.atan2(dx, dz))) * 2.2;
    if (s < bs) { bs = s; best = c; }
  }
  return best;
}

/**
 * What the controls are for. s: { playing, blocked, ph, sub, steering, mounted, photo, top }.
 * 'off' | 'drive' | 'ride' | 'fly' | 'aboard' | 'photo' | 'sneak' | 'fight' (top-down) |
 * 'brawl' (a fight seen over the shoulder) | 'walk'
 */
export function touchMode(s) {
  if (!s.playing || s.blocked) return 'off';
  if (s.ph === PHASE.INTRO || s.ph === PHASE.CAMPFIRE || s.ph === PHASE.ENDING || s.ph === PHASE.LOBBY) return 'off';
  if (s.steering === MOUNT.BUGGY) return 'drive';
  if (s.steering === MOUNT.HORSE) return 'ride';
  if (s.steering === MOUNT.PLANE) return 'fly';
  if (s.mounted) return 'aboard';
  if (s.photo) return 'photo';
  if (isSneaking(s)) return 'sneak';
  if (aimsAtCursor(s)) return s.top ? 'fight' : 'brawl';
  return 'walk';
}

/** Where each slot sits, from the primary button's centre. u: the size unit, about a CSS pixel on a phone. */
export function clusterSlots(u) {
  const at = (r, deg) => ({ x: Math.cos((deg * Math.PI) / 180) * r * u, y: -Math.sin((deg * Math.PI) / 180) * r * u });
  return {
    A: { x: 0, y: 0, d: 74 * u },
    B: [at(84, 180), at(84, 135), at(84, 90)].map((p) => ({ ...p, d: 56 * u })),
    C: [184, 161, 138, 115, 92].map((deg) => ({ ...at(RING_C, deg), d: 48 * u })),
  };
}

/** The short word on the Use button for what holding it would do (the HUD's prompt says it in full). */
const USE = {
  mount: (l, kind) => (l === 'drive' ? (kind === MOUNT.PLANE ? 'Fly' : kind === MOUNT.HORSE ? 'Ride' : 'Drive') : 'Climb in'),
  dismount: () => 'Step down', flip: () => 'Heave', deposit: () => 'Stow', inspect: () => 'Count', pickup: () => 'Pick up', golden: () => 'Lift',
  handoff: () => 'Hand over', take: () => 'Take', setdown: () => 'Set down', load: () => 'Load', unload: () => 'Unload', stash: () => 'Stash',
  locked: () => 'Locked', handsoff: () => 'Wait', vote: () => 'Vote', revive: () => 'Help up', photo: () => 'Photo', horn: () => 'Horn',
};
export function useLabel(pr, kind) {
  if (!pr) return 'Use';
  const f = USE[pr[0]];
  return f ? f(pr[3], kind) : 'Use';
}

const _v = new THREE.Vector3(), _p = { x: 0, y: 0 };

export class TouchControls {
  constructor(ctx, ui) {
    this.ctx = ctx; this.ui = ui;
    this.t = ctx.input.touch; // what Input reads
    this.on = false;
    this.mode = '';
    this.key = '';
    this.phone = false;
    this.u = 1;
    this.btnBits = 0; // held by buttons
    this.stickBits = 0; // held by the stick: running, creeping
    this.stick = { id: null, ox: 0, oy: 0, dx: 0, dy: 0, run: false, rx: 0, ry: 0, r: 56 };
    this.look = new Map(); // pointerId -> { x, y }
    this.pinch = 0;
    this.aimer = null; // a fight's aim, while an aim button is down
    this.lastDir = { x: 0, z: -1 };
    this.creepOn = false; this.runOn = true; this.pace = CHAR.WALK; this.stickOK = false;
    this._outerKey = ''; this._slow = 0;
    this.portrait = false; this.upright = false; // upright: the player chose to play the phone upright anyway
    this.slots = null;
    this.rotUp = false; // the turn-your-phone card is on the screen
    this._synth = null; // the last click made for a second finger's tap

    // the gesture surface goes under the HUD, the buttons over it: plates and labels let touches through
    this.pad = h('div.touchpad', { 'aria-hidden': 'true' });
    this.knob = h('i.knob');
    this.stickEl = h('div.tstick', h('i.run'), this.knob);
    this.cluster = h('div.tcluster');
    this.probe = h('div.tprobe');
    this.btns = {};
    const B = (id, big = false) => {
      const lab = h('span.lab');
      const el = h(`div.tb${big ? '.big' : ''}`, { dataset: { b: id } }, h('i.fill'), h('i.cool'), h('i.ring'), lab);
      const b = { id, el, lab, spec: null, ptr: null, dead: false };
      el.addEventListener('pointerdown', (e) => this._bDown(b, e));
      el.addEventListener('pointermove', (e) => this._bMove(b, e));
      el.addEventListener('pointerup', (e) => this._bUp(b, e, false));
      el.addEventListener('pointercancel', (e) => this._bUp(b, e, true));
      el.addEventListener('lostpointercapture', (e) => { if (b.ptr === e.pointerId) this._bUp(b, e, true); });
      this.cluster.append(el);
      this.btns[id] = b;
      return b;
    };
    this.slotBtns = { A: B('A', true), B: [B('B1'), B('B2'), B('B3')], C: [B('C1'), B('C2'), B('C3'), B('C4'), B('C5')] };
    // the system buttons are real buttons: a screen reader or a stylus can work them too
    const sys = (text, label, act) => h('button.tsys', { type: 'button', 'aria-label': label, text, onclick: (e) => { e.currentTarget.blur(); act(); } });
    this.bar = h('div.tbar',
      sys('Map', 'Valley map', () => this._act('map')),
      sys('Chat', 'Chat', () => this._act('chat')),
      sys('Emote', 'Emotes', () => this._act('emote')),
      sys('☰', 'Pause menu', () => ui.pause()));
    // a phone held upright: the game wants it on its side
    const fs = h('button.btn.primary', { type: 'button', text: 'Full screen', hidden: !document.fullscreenEnabled, onclick: () => fullScreen(true) });
    this.uprightBtn = h('button.btn', { type: 'button', text: 'Play upright anyway', onclick: () => { this.upright = true; show(this.rot, false); } });
    // while it is up it is the only thing on the screen: ui.syncInert puts the rest out of reach
    this.rot = h('div.trotate', { hidden: true, role: 'dialog', 'aria-modal': 'true', 'aria-label': 'Turn your phone on its side' },
      h('div.glyph', { 'aria-hidden': 'true' }),
      h('h2', 'Turn your phone on its side'),
      h('p', 'Chroma Gulch is played sideways: one thumb walks, the other does everything else.'),
      h('div.row', fs, this.uprightBtn));
    this.el = h('div.touch-ui', h('div.tcontrols', { 'aria-hidden': 'true' }, this.stickEl, this.cluster), this.bar, this.rot, this.probe);

    this.pad.addEventListener('pointerdown', (e) => this._padDown(e));
    this.pad.addEventListener('pointermove', (e) => this._padMove(e));
    this.pad.addEventListener('pointerup', (e) => this._padUp(e));
    this.pad.addEventListener('pointercancel', (e) => this._padUp(e));
    this.pad.addEventListener('lostpointercapture', (e) => this._padUp(e));
    this.pad.addEventListener('contextmenu', (e) => e.preventDefault());

    // the first touch says this is a touch screen; a real mouse or a game key says it is not
    let keepChat = false, eatClick = 0;
    const PRESSABLE = 'button, a[href], input, select, textarea, label, [role="button"], [tabindex]';
    const control = (n) => (n instanceof Element && n.closest(PRESSABLE)) || n;
    const pressable = (n) => n instanceof Element && !!n.closest(PRESSABLE);
    window.addEventListener('pointerdown', (e) => {
      eatClick = 0; keepChat = false;
      if (e.pointerType === 'touch' || e.pointerType === 'pen') {
        if (this.on) return;
        // The touch layout can put another control under the finger (a window held upright stacks the fire's panels
        // another way), and the browser gives the tap's click to whatever is there when the finger lifts: a vote called
        // on another rider. The tap that brings the layout in does nothing else then. What the browser gave the finger
        // reaches a little past a control's edge (it allows for the finger's width): that stands if the layout left it
        // where it was, under the finger, and put nothing else that can be pressed there.
        const aim = control(e.target), was = aim instanceof Element ? aim.getBoundingClientRect() : null;
        this.setOn(true);
        const at = control(document.elementFromPoint(e.clientX, e.clientY));
        const r = was && aim.isConnected ? aim.getBoundingClientRect() : null, reach = Math.max(4, (e.width || 0) / 2, (e.height || 0) / 2);
        const kept = !!r && Math.abs(r.left - was.left) < 1 && Math.abs(r.top - was.top) < 1 && r.width > 0
          && e.clientX >= r.left - reach && e.clientX <= r.right + reach && e.clientY >= r.top - reach && e.clientY <= r.bottom + reach;
        if (at !== aim && !(kept && !pressable(at))) eatClick = performance.now() + 1500;
      } else if (e.pointerType === 'mouse') {
        keepChat = this.on && !!this.ui.hud && this.ui.hud.typing && this.ui.hud.inChat(e.target);
        this.setOn(false);
      }
    }, true);
    // Only that tap's click: one from a key (detail 0) presses what has the focus, wherever the finger went, and a finger
    // that became a drag or a scroll (cancelled) makes no click at all
    window.addEventListener('click', (e) => {
      if (e.detail > 0 && performance.now() < eatClick) { e.preventDefault(); e.stopImmediatePropagation(); }
      eatClick = 0;
    }, true);
    window.addEventListener('pointercancel', () => { eatClick = 0; keepChat = false; }, true);
    window.addEventListener('pointerup', () => { keepChat = false; }, true); // a press that made no mousedown (Send's) leaves nothing set
    // A mouse press on the chat being typed in, at the fire: the switch to the mouse's layout moves the chat out from under
    // the pointer, and the browser gives the press to what it left behind, which would take the keyboard from the field.
    // (Its click goes nowhere: the browser clicks only what the press and the release both found.)
    window.addEventListener('mousedown', (e) => {
      if (keepChat) e.preventDefault();
      keepChat = false;
    }, true);
    // A tap with a second finger: a browser makes a click of a lone finger's tap only, so with a
    // thumb on the stick the map, chat and menu buttons would not answer. The click is made here.
    const fingers = new Set(), taps = new Map();
    window.addEventListener('pointerdown', (e) => {
      if (e.pointerType !== 'touch') return;
      for (const tp of taps.values()) tp.multi = true;
      fingers.add(e.pointerId);
      this._synth = null; // a new tap: the next click is its own
      const el = e.target instanceof Element ? e.target.closest('button:not(:disabled), [data-tap]') : null;
      if (el && !el.closest('.tcontrols')) taps.set(e.pointerId, { el, x: e.clientX, y: e.clientY, multi: fingers.size > 1 });
    }, true);
    const lift = (e, up) => {
      if (e.pointerType !== 'touch') return;
      fingers.delete(e.pointerId);
      const tp = taps.get(e.pointerId);
      taps.delete(e.pointerId);
      if (!up || !tp || !tp.multi || !tp.el.isConnected || Math.hypot(e.clientX - tp.x, e.clientY - tp.y) > 12) return;
      const under = document.elementFromPoint(e.clientX, e.clientY);
      if (!under || !tp.el.contains(under)) return; // slid off it: not a tap
      this._synth = { x: e.clientX, y: e.clientY, t: performance.now() };
      tp.el.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, clientX: e.clientX, clientY: e.clientY, view: window }));
    };
    window.addEventListener('pointerup', (e) => lift(e, true), true);
    window.addEventListener('pointercancel', (e) => lift(e, false), true);
    // should the browser make its own click of that tap after all, it is the same tap, not a second one
    window.addEventListener('click', (e) => {
      const sy = this._synth;
      if (!e.isTrusted || !sy) return;
      this._synth = null;
      if (performance.now() - sy.t < 800 && Math.hypot(e.clientX - sy.x, e.clientY - sy.y) < 24) { e.preventDefault(); e.stopPropagation(); }
    }, true);
    // how wide the bar is (Big text widens it): the banner keeps clear of it (app.css)
    if (window.ResizeObserver) {
      new ResizeObserver(() => {
        const root = document.documentElement.style;
        root.setProperty('--tbar-w', `${Math.round(this.bar.offsetWidth)}px`);
        root.setProperty('--tbar-h', `${Math.round(this.bar.offsetHeight)}px`);
      }).observe(this.bar);
    }
    window.addEventListener('keydown', (e) => {
      if (!this.on || this.stick.id !== null || this.look.size) return;
      const t = e.target;
      if (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA')) return;
      if (ctx.input._codeToAction.has(e.code) && e.code !== 'Escape') this.setOn(false);
    }, true);
    const letGo = () => this.releaseAll();
    window.addEventListener('blur', letGo);
    document.addEventListener('visibilitychange', () => { if (document.hidden) letGo(); });
    window.addEventListener('resize', () => this.layout());
    if (window.visualViewport) window.visualViewport.addEventListener('resize', () => this.layout());
    // Safari's own pinch, which would zoom the page out from under the game
    document.addEventListener('gesturestart', (e) => { if (this.on && ui.screen === 'game') e.preventDefault(); });
  }
  /** Put the layers into the HUD: the pad under everything, the buttons over everything. */
  mount(hudEl) {
    hudEl.prepend(this.pad);
    hudEl.append(this.el);
    const coarse = window.matchMedia && window.matchMedia('(pointer: coarse)').matches;
    this.setOn(!!coarse);
    this.layout();
  }
  setOn(on) {
    on = !!on;
    if (on === this.on) return;
    this.on = on;
    this.t.on = on;
    this.releaseAll();
    document.documentElement.classList.toggle('touch', on);
    this.key = ''; this.mode = '';
    this.layout();
    this.ui.onTouch?.(on);
  }
  /** Every finger off: nothing stays held behind a menu, a phone call or a change of mode. */
  releaseAll() {
    const t = this.t, st = this.stick;
    t.x = t.z = 0; t.dx = t.dy = t.wheel = 0;
    this.btnBits = 0; this.stickBits = 0; t.held = 0;
    st.id = null; st.run = false; st.dx = st.dy = 0;
    this.look.clear(); this.pinch = 0; this.aimer = null;
    for (const b of this._allBtns()) { if (b.ptr !== null) b.dead = true; b.ptr = null; toggle(b.el, 'down', false); toggle(b.el, 'cancel', false); }
    // and drawn at rest: a phone call in the middle of a push must not leave the stick pushed on the screen
    if (st.rx) this._drawStick(st.rx, st.ry, 0, 0);
    toggle(this.stickEl, 'rest', true);
    toggle(this.stickEl, 'running', false); toggle(this.stickEl, 'creeping', false);
  }
  _allBtns() { const s = this.slotBtns; return [s.A, ...s.B, ...s.C]; }
  _held() { this.t.held = this.btnBits | this.stickBits; }

  // --- layout ------------------------------------------------------------------------
  layout() {
    const W = window.innerWidth, H = window.innerHeight;
    const phone = this.on && Math.min(W, H) < 520;
    const portrait = H > W;
    // turning the phone moves everything out from under the thumbs: nothing held carries across
    if (portrait !== this.portrait) { this.portrait = portrait; this.releaseAll(); }
    if (phone !== this.phone) { this.phone = phone; document.documentElement.classList.toggle('phone', phone); this.ui.onTouch?.(this.on); }
    if (!this.on) return;
    const cs = getComputedStyle(this.probe);
    const sr = parseFloat(cs.paddingRight) || 0, sb = parseFloat(cs.paddingBottom) || 0, sl = parseFloat(cs.paddingLeft) || 0;
    const size = { small: 0.86, medium: 1, large: 1.16 }[this.ctx.settings.touchSize] || 1;
    // never so small that the outer ring drops under a thumb's 44 px, even on the shortest phone
    const u = (this.u = clamp(Math.min(W, H) / 390, 0.92, 1.35) * size);
    const slots = (this.slots = clusterSlots(u));
    const ax = W - sr - 14 * u - slots.A.d / 2, ay = H - sb - 14 * u - slots.A.d / 2;
    this.ax = ax; this.ay = ay;
    // placed by left and top, so that a press can shrink a button about its own middle
    const place = (b, p) => { const s = b.el.style; s.setProperty('--d', `${p.d.toFixed(1)}px`); s.left = `${(ax + p.x).toFixed(1)}px`; s.top = `${(ay + p.y).toFixed(1)}px`; };
    place(this.slotBtns.A, slots.A);
    slots.B.forEach((p, i) => place(this.slotBtns.B[i], p));
    slots.C.forEach((p, i) => place(this.slotBtns.C[i], p));
    const st = this.stick;
    st.r = 56 * u;
    st.rx = sl + 26 * u + st.r * RUN_ON; st.ry = H - sb - 22 * u - st.r * RUN_ON;
    this.stickEl.style.setProperty('--r', `${st.r.toFixed(1)}px`);
    if (st.id === null) this._drawStick(st.rx, st.ry, 0, 0);
    // what the rest of the HUD keeps clear of
    const root = document.documentElement.style;
    root.setProperty('--ts-w', `${Math.round(st.rx + st.r * RUN_ON + 8)}px`);
    root.setProperty('--ts-h', `${Math.round(H - st.ry + st.r * RUN_ON + 6)}px`);
    this._extent();
  }
  /** How far in from the bottom-right corner the buttons on show reach: the HUD's panels sit beyond them. */
  _extent() {
    if (!this.on || !this.slots) return;
    const W = window.innerWidth, H = window.innerHeight, sl = this.slots, S = this.slotBtns;
    let top = H, left = W;
    const reach = (b, p) => { if (!b.spec) return; top = Math.min(top, this.ay + p.y - p.d / 2); left = Math.min(left, this.ax + p.x - p.d / 2); };
    reach(S.A, sl.A);
    S.B.forEach((b, i) => reach(b, sl.B[i]));
    S.C.forEach((b, i) => reach(b, sl.C[i]));
    const root = document.documentElement.style;
    root.setProperty('--tc-w', `${Math.round(top < H ? W - left + 8 : 0)}px`);
    root.setProperty('--tc-h', `${Math.round(top < H ? H - top + 4 : 0)}px`);
  }
  _drawStick(x, y, kx, ky) {
    this.stickEl.style.transform = `translate(${x.toFixed(1)}px, ${y.toFixed(1)}px)`;
    this.knob.style.transform = `translate(${kx.toFixed(1)}px, ${ky.toFixed(1)}px)`;
  }

  // --- the pad: stick on the left, camera on the right ----------------------------------
  _padDown(e) {
    if (e.pointerType === 'mouse') {
      this.setOn(false);
      // the click that hands the game back to the mouse still counts: it captures the pointer, or strikes
      const input = this.ctx.input;
      input.wantLock = !!(this.ctx.director && this.ctx.director.lockable);
      input.mouseDown(e);
      return;
    }
    if (!this.on) this.setOn(true);
    e.preventDefault();
    try { this.pad.setPointerCapture(e.pointerId); } catch { /* fine */ }
    // a tap on the valley puts the keyboard away, as it would anywhere else; what was typed waits
    if (this.ui.hud && this.ui.hud.chatOpen) this.ui.hud.closeChat(false, true);
    const st = this.stick;
    if (this.stickOK && st.id === null && e.clientX < window.innerWidth * 0.45) {
      st.id = e.pointerId;
      // the stick's middle is wherever the thumb lands, so landing never pushes it (_applyStick draws it in from the edge)
      st.ox = e.clientX; st.oy = e.clientY; st.dx = st.dy = 0; st.run = false;
      toggle(this.stickEl, 'rest', false);
      this._applyStick();
      return;
    }
    this.look.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (this.look.size === 2) this.pinch = this._spread();
  }
  _padMove(e) {
    const st = this.stick;
    if (e.pointerId === st.id) {
      let dx = e.clientX - st.ox, dy = e.clientY - st.oy;
      const d = Math.hypot(dx, dy), max = st.r * FOLLOW;
      if (d > max) { const k = (d - max) / d; st.ox += dx * k; st.oy += dy * k; dx = e.clientX - st.ox; dy = e.clientY - st.oy; }
      st.dx = dx; st.dy = dy;
      this._applyStick();
      return;
    }
    const l = this.look.get(e.pointerId);
    if (!l) return;
    if (this.look.size >= 2) {
      l.x = e.clientX; l.y = e.clientY;
      const s = this._spread();
      this.t.wheel += (this.pinch - s) / 45;
      this.pinch = s;
      return;
    }
    this.t.dx += e.clientX - l.x; this.t.dy += e.clientY - l.y;
    l.x = e.clientX; l.y = e.clientY;
  }
  _padUp(e) {
    const st = this.stick;
    if (e.pointerId === st.id) {
      st.id = null; st.dx = st.dy = 0; st.run = false;
      this._applyStick();
      this._drawStick(st.rx, st.ry, 0, 0);
      toggle(this.stickEl, 'rest', true);
      return;
    }
    if (this.look.delete(e.pointerId)) this.pinch = this.look.size === 2 ? this._spread() : 0;
  }
  _spread() { const [a, b] = [...this.look.values()]; return a && b ? Math.hypot(a.x - b.x, a.y - b.y) : 0; }
  /** The stick's push, as Input will read it, and the buttons it holds by itself. */
  _applyStick() {
    const st = this.stick, t = this.t;
    if (st.id === null) { t.x = t.z = 0; this.stickBits = 0; this._held(); toggle(this.stickEl, 'running', false); return; }
    const v = stickVector(st.dx, st.dy, st.r, st.run);
    st.run = this.runOn && v.run;
    let x = v.x, z = v.z, bits = 0;
    if (st.run) bits |= BTN.SPRINT;
    else if (this.creepOn && v.m > 0) {
      const c = creepShape(v.m, this.pace);
      const k = c.m / v.m;
      x *= k; z *= k;
      if (c.creep) bits |= BTN.SNEAK;
    }
    t.x = x; t.z = z;
    this.stickBits = bits; this._held();
    const d = Math.hypot(st.dx, st.dy), lim = st.r, k = d > lim ? lim / d : 1;
    // drawn far enough in that its ring stays on the screen; the knob shows the push, not the thumb
    const m = st.r * RUN_ON + 4, W = window.innerWidth, H = window.innerHeight;
    this._drawStick(clamp(st.ox, m, Math.max(m, W - m)), clamp(st.oy, m, Math.max(m, H - m)), st.dx * k, st.dy * k);
    toggle(this.stickEl, 'running', st.run);
    toggle(this.stickEl, 'creeping', (bits & BTN.SNEAK) !== 0);
  }
  /** Where the stick points on the ground, as the director turns it (null when it is at rest). */
  moveDir() {
    const t = this.t;
    if (Math.hypot(t.x, t.z) < 0.2) return null;
    const cy = this.ctx.camera.moveYaw, s = Math.sin(cy), c = Math.cos(cy);
    const mx = s * t.z - c * t.x, mz = c * t.z + s * t.x, l = Math.hypot(mx, mz) || 1;
    return { x: mx / l, z: mz / l };
  }

  // --- buttons -------------------------------------------------------------------------
  _act(name) { const input = this.ctx.input; input.pressed.add(name); input.onAction(name); }
  _bDown(b, e) {
    e.preventDefault(); e.stopPropagation();
    if (!this.on) this.setOn(true);
    const sp = b.spec;
    if (!sp || b.ptr !== null) return;
    try { b.el.setPointerCapture(e.pointerId); } catch { /* fine */ }
    b.ptr = e.pointerId; b.dead = false; b.sx = e.clientX; b.sy = e.clientY;
    toggle(b.el, 'down', true);
    if (sp.aim) {
      // a fight seen from above: the button aims as well as fires
      this.aimer = { b, kind: sp.aim, dx: 0, dy: 0, manual: false, back: false, ready: false, target: null, hold: sp.bit && !sp.onRelease ? sp.bit : 0, held: false, release: false, pending: false, fire: sp.onRelease ? sp.bit : 0 };
      return;
    }
    if (sp.bit) { this.btnBits |= sp.bit; this.ctx.input.struck |= sp.bit; this._held(); }
    if (sp.act) this._act(sp.act);
  }
  _bMove(b, e) {
    const a = this.aimer;
    if (!a || a.b !== b || b.ptr !== e.pointerId) return;
    a.dx = e.clientX - b.sx; a.dy = e.clientY - b.sy;
    const d = Math.hypot(a.dx, a.dy);
    if (!a.manual && d > AIM_DRAG) a.manual = true;
    // a throw aimed by hand and dragged back onto its button is called off
    const back = a.manual && !!a.fire && d < AIM_DRAG;
    if (back !== a.back) { a.back = back; toggle(b.el, 'cancel', back); }
  }
  _bUp(b, e, cancelled) {
    if (b.ptr !== e.pointerId) return;
    b.ptr = null;
    toggle(b.el, 'down', false);
    const sp = b.spec, a = this.aimer;
    if (a && a.b === b) {
      toggle(b.el, 'cancel', false);
      if (a.hold) {
        this.btnBits &= ~a.hold; this._held();
        // a tap too quick for the hold to have begun still strikes, once, at what it would have aimed at
        if (!a.held) a.fire = a.hold;
      }
      if (a.fire && !cancelled && !b.dead && !a.back) a.release = true; else this.aimer = null;
      a.hold = 0;
      return;
    }
    if (sp && sp.bit) { this.btnBits &= ~sp.bit; this._held(); }
  }

  // --- aiming in a fight seen from above ---------------------------------------------------
  /** The aim point for this frame, or false to leave it to the mouse. Called by the director. */
  aimTop(L, out) {
    if (!this.on || !L.ok) return false;
    const a = this.aimer;
    if (a) {
      if (a.manual && !a.back) {
        const { engine, camera } = this.ctx;
        _v.set(L.x, L.y + 0.8, L.z);
        if (engine.project(_v, _p)) {
          const sx = clamp(_p.x + a.dx * AIM_GAIN, 0, engine.width), sy = clamp(_p.y + a.dy * AIM_GAIN, 0, engine.height);
          if (camera.groundPoint(sx, sy, L.y, out)) { a.ready = true; this._faceTo(out, L); return true; }
        }
      }
      const t = this._target(L, a.kind, a.target);
      a.target = t;
      a.ready = true;
      if (t) { out.x = t.x; out.z = t.z; this._faceTo(out, L); return true; }
    }
    const dir = this.moveDir();
    if (dir) this.lastDir = dir;
    out.x = L.x + this.lastDir.x * 6; out.z = L.z + this.lastDir.z * 6;
    return true;
  }
  _faceTo(p, L) {
    const dx = p.x - L.x, dz = p.z - L.z, d = Math.hypot(dx, dz);
    if (d > 0.3) this.lastDir = { x: dx / d, z: dz / d };
  }
  /** Who an attack or ability would want: birds for the posse (and the riders who went over to them), riders for a bird. */
  _target(L, kind, last) {
    const { entities, state } = this.ctx;
    const role = ROLE_DEFS[state.you.role] || ROLE_DEFS.tongue;
    const out = [];
    let range;
    if (kind === 'peck') {
      range = 9;
      for (const [id, v] of entities.players) {
        const r = state.roster.get(id);
        if (id === state.myId || !r || r.team === TEAM.BIRD || v.mountKind || (v.flags & PF.DAZED) || !v.model.root.visible) continue;
        out.push({ x: v.pos.x, z: v.pos.z, id: 'p' + id });
      }
    } else {
      range = kind === 'ability' ? (role.ability.range || 12) + 2 : role.attack.range * 1.5 + 3;
      for (const v of entities.birds.values()) {
        if (v.state === BS.DOWN || v.state === BS.SLEEP) continue;
        // the Eyes mark what is not marked yet
        if (kind === 'ability' && state.you.role === 'eyes' && (v.flags & BF.MARKED)) continue;
        out.push({ x: v.pos.x, z: v.pos.z, id: 'b' + v.id });
      }
      if (kind === 'attack') {
        for (const [id, v] of entities.players) {
          const r = state.roster.get(id);
          if (id === state.myId || !r || r.team !== TEAM.BIRD || (v.flags & PF.DAZED) || !v.model.root.visible) continue;
          out.push({ x: v.pos.x, z: v.pos.z, id: 'p' + id });
        }
      }
    }
    // keep the one already picked while it stays in reach: a target that flickers between two birds hits neither
    if (last) { const same = out.find((c) => c.id === last.id); if (same && Math.hypot(same.x - L.x, same.z - L.z) < range * 1.2) return same; }
    return pickTarget(out, L.x, L.z, Math.atan2(this.lastDir.x, this.lastDir.z), range);
  }

  // --- each frame ------------------------------------------------------------------------
  update(dt) {
    if (!this.on) return;
    const { state, camera, director } = this.ctx, ui = this.ui;
    const g = state.g, me = state.me;
    const playing = ui.screen === 'game' && state.gotSnap && !!me;
    const blocked = ui.blocking;
    const mode = touchMode({ playing, blocked, ph: g.ph, sub: g.sub, steering: state.steering, mounted: state.mounted, photo: director.photo, top: camera.mode === 'top' });
    const bird = state.you.team === TEAM.BIRD;
    const key = `${mode}:${bird ? 'b' : 'p'}:${state.you.role}`;
    if (key !== this.key) this._setMode(mode, bird, key);
    show(this.bar, ui.screen === 'game' && !blocked);
    // not over a menu, the map or the results: their buttons would be out of reach beneath it
    const rot = this.phone && this.portrait && !this.upright && ui.screen === 'game' && !ui.modal && !ui.map.open && !ui.results.open;
    if (rot !== this.rotUp) {
      this.rotUp = rot;
      show(this.rot, rot);
      if (rot) this.uprightBtn.focus({ preventScroll: true });
    }
    if (mode === 'off') return;
    // A fight's aim: the hold starts once there is somewhere to point it; a release fires once, and
    // the aim stays put until the tick that carries the throw has gone, so the stick cannot swing it.
    const a = this.aimer, input = this.ctx.input;
    if (a && a.ready) {
      if (a.hold && !(this.btnBits & a.hold)) { this.btnBits |= a.hold; input.struck |= a.hold; a.held = true; this._held(); }
      if (a.pending) { if (!(input.struck & a.fire)) this.aimer = null; }
      else if (a.release) { input.struck |= a.fire; a.pending = true; }
    }
    this._slow -= dt;
    this._fast(me);
    if (this._slow > 0) return;
    this._slow = 0.1;
    this._refresh(mode, bird, me, g);
  }
  _setMode(mode, bird, key) {
    const prev = this.mode;
    this.key = key; this.mode = mode;
    // a button held into a new mode is spent: holding Use to climb aboard must not go on to step back down
    for (const b of this._allBtns()) { if (b.ptr !== null) b.dead = true; b.ptr = null; toggle(b.el, 'down', false); toggle(b.el, 'cancel', false); }
    this.btnBits = 0; this.aimer = null;
    document.documentElement.classList.remove('ring4');
    this.creepOn = mode === 'sneak' && !bird;
    this.runOn = mode === 'walk' || mode === 'sneak' || mode === 'fight' || mode === 'brawl' || mode === 'ride' || mode === 'photo';
    if (mode === 'off' && this.stick.id !== null) { this.stick.id = null; this.stick.run = false; this._drawStick(this.stick.rx, this.stick.ry, 0, 0); toggle(this.stickEl, 'rest', true); }
    this._applyStick();
    this._outerKey = '';
    this.stickOK = mode !== 'off' && mode !== 'aboard';
    show(this.stickEl, this.stickOK);
    toggle(this.stickEl, 'rest', this.stick.id === null);
    toggle(this.stickEl, 'norun', !this.runOn);
    const role = ROLE_DEFS[this.ctx.state.you.role] || ROLE_DEFS.tongue;
    const S = this.slotBtns, set = (b, spec) => this._spec(b, spec);
    for (const b of this._allBtns()) set(b, null);
    const use = { label: 'Use', bit: BTN.INTERACT, use: true };
    const superB = { label: role.super.name, bit: BTN.SUPER, sup: true };
    switch (mode) {
      case 'sneak':
        if (bird) { set(S.A, { label: 'Squawk', bit: BTN.ABILITY, cool: 'ability' }); set(S.B[0], use); }
        else {
          set(S.A, { label: 'Paint', bit: BTN.PAINT, paint: true });
          set(S.B[0], use);
          if (this.ctx.state.you.role !== 'tail') set(S.B[1], { label: role.raid.name, bit: BTN.ABILITY, cool: 'ability' }); // the Tail's Double Load needs no button
          set(S.B[2], superB);
        }
        break;
      case 'fight':
      case 'brawl': {
        const top = mode === 'fight';
        if (bird) {
          set(S.A, { label: 'Peck', bit: BTN.ATTACK, aim: top ? 'peck' : null, cool: 'attack' });
          set(S.B[0], use);
          set(S.B[1], { label: 'Squawk', bit: BTN.ABILITY, cool: 'ability' });
        } else {
          set(S.A, { label: 'Attack', bit: BTN.ATTACK, aim: top ? 'attack' : null, cool: 'attack', attack: true });
          set(S.B[0], use);
          const r = this.ctx.state.you.role;
          // Yank and Mark go where they are pointed: from above, drag to aim and let go to throw
          const aimed = top && (r === 'tongue' || r === 'eyes');
          set(S.B[1], { label: role.fight.name, bit: BTN.ABILITY, aim: aimed ? 'ability' : null, onRelease: aimed, cool: r === 'tail' ? null : 'ability' });
          set(S.B[2], superB);
        }
        break;
      }
      case 'walk':
        set(S.A, { label: 'Jump', bit: BTN.JUMP });
        set(S.B[0], use);
        break;
      case 'photo':
        set(S.A, { label: 'Snap', act: 'primary' });
        set(S.B[1], { label: 'Camera', act: 'camera', on: true });
        break;
      case 'drive':
        set(S.A, { label: 'Brake', bit: BTN.JUMP });
        set(S.B[0], use);
        set(S.B[1], { label: 'Horn', bit: BTN.ABILITY, act: 'ability' });
        break;
      case 'ride':
        set(S.A, { label: 'Gallop', bit: BTN.SPRINT });
        set(S.B[0], use);
        break;
      case 'fly':
        set(S.A, { label: 'Throttle +', bit: BTN.SPRINT });
        set(S.B[0], { label: 'Throttle −', bit: BTN.SNEAK });
        set(S.B[1], { label: 'Brakes', bit: BTN.JUMP });
        set(S.B[2], use);
        break;
      case 'aboard':
        set(S.B[0], use);
        break;
      default: break;
    }
    this._extent();
    if (prev !== mode) this.ui.hud?.touchMode(mode);
  }
  _spec(b, spec) {
    b.spec = spec;
    show(b.el, !!spec);
    if (!spec) return;
    setText(b.lab, spec.label);
    toggle(b.el, 'long', spec.label.length > 6); // the big button sets short words in the poster face
    toggle(b.el, 'sup', !!spec.sup);
    toggle(b.el, 'on', !!spec.on);
    b.el.style.setProperty('--c', 0); b.el.style.setProperty('--p', 0); b.el.style.setProperty('--f', 0);
  }
  /** Every frame: the hold ring under a thumb is feedback. */
  _fast(me) {
    const pr = me && me.pr;
    for (const b of this._allBtns()) {
      const sp = b.spec;
      if (!sp || !sp.use) continue;
      b.el.style.setProperty('--p', pr ? (pr[2] || 0) / 100 : 0);
    }
  }
  /** A few times a second: labels, cooldowns, and the small buttons that come and go. */
  _refresh(mode, bird, me, g) {
    const { state, entities } = this.ctx;
    const role = ROLE_DEFS[state.you.role] || ROLE_DEFS.tongue;
    const pr = me.pr;
    const carrying = !!(me.c && me.c.length);
    this.pace = state.mods && state.mods.carry === 2 ? CHAR.CARRY_HEAVY : state.mods && state.mods.carry ? CHAR.CARRY : CHAR.WALK;
    for (const b of this._allBtns()) {
      const sp = b.spec;
      if (!sp) continue;
      if (sp.use) {
        const kind = pr && pr[0] === 'mount' ? state.vehicles.get(pr[1])?.kind : 0;
        setText(b.lab, useLabel(pr, kind));
        toggle(b.el, 'dim', !pr || pr[0] === 'locked' || pr[0] === 'handsoff');
      }
      if (sp.cool === 'attack') {
        const cd = bird ? 0.6 : role.attack.cd || 0.5;
        b.el.style.setProperty('--c', clamp(me.cd[0] / cd, 0, 1));
        toggle(b.el, 'dim', !bird && carrying);
      } else if (sp.cool === 'ability') {
        const cd = bird ? 10 : role.ability.cd || 1;
        b.el.style.setProperty('--c', clamp(me.cd[1] / cd, 0, 1));
      } else if (sp.cool === 'pebble') b.el.style.setProperty('--c', clamp(me.cd[2] / 8, 0, 1));
      if (sp.sup) { b.el.style.setProperty('--f', clamp(me.su, 0, 1)); toggle(b.el, 'ready', me.su >= 1); toggle(b.el, 'dim', me.su < 1); }
      if (sp.paint) toggle(b.el, 'ready', me.pt > 0);
    }
    // the outer ring: what this moment allows, most useful first
    const ck = me.ck, posse = state.you.team === TEAM.POSSE;
    const list = [];
    const L = entities.local;
    if (mode === 'sneak') {
      if (!bird) list.push({ id: 'pebble', label: 'Pebble', act: 'pebble', cool: 'pebble', pri: 4 });
      list.push({ id: 'jump', label: 'Jump', bit: BTN.JUMP, pri: 1 });
    } else if (mode === 'fight' || mode === 'brawl') {
      if (!bird) list.push({ id: 'paint', label: 'Paint', bit: BTN.PAINT, paint: true, pri: 4 });
      list.push({ id: 'jump', label: 'Jump', bit: BTN.JUMP, pri: 2 });
    } else if (mode === 'walk' && g.ph === PHASE.TRAIL && !bird) list.push({ id: 'camera', label: 'Camera', act: 'camera', pri: 3 });
    const onFoot = mode === 'sneak' || mode === 'fight' || mode === 'brawl' || mode === 'walk';
    if (onFoot && carrying) list.push({ id: 'toss', label: 'Toss', act: 'toss', pri: 6 });
    if (mode === 'sneak' && !bird && g.ph === PHASE.RAID && g.sub === 'sneak') {
      const bug = entities.vehicles.get(1);
      if (bug && L.ok && Math.hypot(bug.pos.x - L.x, bug.pos.z - L.z) < 12) {
        const ready = g.s && g.s.ready && g.s.ready.includes(state.myId);
        list.push({ id: 'leave', label: ready ? 'Not ready' : 'Ride out', act: 'leave', on: ready, pri: 7 });
      }
    }
    if (ck && posse) {
      if (ck.sw > 0 && ck.can) list.push({ id: 'swap', label: 'Swap', bit: BTN.SWAP, secret: true, pri: 9 });
      if (mode === 'sneak' && !ck.wh) list.push({ id: 'whistle', label: 'Whistle', act: 'whistle', secret: true, pri: 5 });
      if (mode === 'fight' || mode === 'brawl') {
        list.push({ id: 'flinch', label: 'Flinch', act: 'flinch', secret: true, pri: 5 });
        list.push({ id: 'faint', label: 'Play dead', act: 'faint', secret: true, pri: 5 });
      }
    }
    if (onFoot && posse && this._haulable(L)) list.push({ id: 'haul', label: 'Haul out', act: 'haul', pri: 8 });
    while (list.length > OUTER) { let lo = 0; for (let i = 1; i < list.length; i++) if (list[i].pri < list[lo].pri) lo = i; list.splice(lo, 1); }
    const okey = list.map((s) => `${s.id}${s.label}`).join('|');
    if (okey !== this._outerKey) {
      this._outerKey = okey;
      // a fourth button on the outer ring climbs up beside the crate panel: the panel drops its note (app.css)
      document.documentElement.classList.toggle('ring4', list.length >= 4);
      this.slotBtns.C.forEach((b, i) => {
        const was = b.spec, now = list[i] || null;
        if (was && now && was.id === now.id) { b.spec = now; setText(b.lab, now.label); toggle(b.el, 'on', !!now.on); return; }
        if (b.ptr !== null) { if (was && was.bit) { this.btnBits &= ~was.bit; this._held(); } b.dead = true; b.ptr = null; toggle(b.el, 'down', false); }
        this._spec(b, now);
        toggle(b.el, 'secret', !!(now && now.secret));
      });
      this._extent();
    }
    for (const b of this.slotBtns.C) {
      const sp = b.spec;
      if (!sp) continue;
      if (sp.cool === 'pebble') b.el.style.setProperty('--c', clamp(me.cd[2] / 8, 0, 1));
      if (sp.paint) toggle(b.el, 'ready', me.pt > 0);
    }
  }
  /** Whether H would haul somebody out: on foot, beside a slow vehicle that somebody else is driving. */
  _haulable(L) {
    if (!L.ok) return false;
    const { entities, state } = this.ctx;
    for (const v of entities.vehicles.values()) {
      const driver = v.seats && v.seats[0];
      if (!driver || driver === state.myId) continue;
      if (Math.abs(v.speed || 0) > 1.5) continue;
      if (Math.hypot(v.pos.x - L.x, v.pos.z - L.z) < 4.2 && Math.abs(v.pos.y - L.y) < 3) return true;
    }
    return false;
  }
}
