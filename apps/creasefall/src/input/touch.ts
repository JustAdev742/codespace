import { clamp01 } from '../core/math.ts';
import type { Action, Settings } from '../game/settings.ts';
import { h } from '../ui/dom.ts';
import { sign } from '../ui/glyphs.ts';
import type { Sign } from '../ui/glyphs.ts';
import type { Input } from './input.ts';

type Finger =
  | { kind: 'stick'; x: number; y: number }
  | { kind: 'look'; x: number; y: number }
  | { kind: 'button'; x: number; y: number; action: Action; el: HTMLElement };

/** True on phones and tablets, and on laptops whose main pointer is a finger. */
export const touchFirst = (): boolean => matchMedia('(pointer: coarse)').matches;

/** True wherever a finger could be used at all. */
export const touchPossible = (): boolean => navigator.maxTouchPoints > 0 || touchFirst();

const BUTTONS: ReadonlyArray<readonly [Action, string]> = [
  ['fire', 'Fire'], ['aim', 'Aim'], ['jump', 'Jump, climb, open the plane'], ['crouch', 'Crouch and slide'], ['reload', 'Reload'],
  ['panel', 'Fold a panel'], ['slope', 'Fold a slope'], ['bridge', 'Fold a bridge'], ['dome', 'Fold a dome'], ['refold', 'Cut or refold a piece'],
  ['gadget', 'Use a gadget'], ['gadgetNext', 'Swap gadgets'],
];

/**
 * Thumbs. The left half of the screen is a stick that starts wherever it is touched, the right half
 * turns the view, and every button also turns the view when dragged, so you can aim while firing.
 */
export class TouchPad {
  /** The area for the stick and for looking, underneath the HUD. */
  readonly root: HTMLElement;
  /** The buttons, above everything the HUD draws, so a scope does not hide them. */
  readonly buttons: HTMLElement;
  private readonly input: Input;
  private readonly settings: Settings;
  private readonly fingers = new Map<number, Finger>();
  private readonly base = h('div', { class: 'stick' }, h('i', {}));
  private readonly knob: HTMLElement;
  private readonly tool: HTMLElement;
  private shown = '';
  onPause: () => void = () => {};
  /** Whether the latest touch began in play. The tap that pauses must not press whatever the menu puts under it. */
  private playing = false;

  constructor(host: HTMLElement, input: Input, settings: Settings) {
    this.input = input; this.settings = settings;
    this.knob = this.base.firstElementChild as HTMLElement;
    this.buttons = h('div', { class: 'thumbs' }, ...BUTTONS.map(([a, label]) => h('button', { type: 'button', class: `tb tb-${a}`, 'data-do': a, 'aria-label': label, tabIndex: -1 }, sign(a as Sign))));
    // While a sheet is in hand the fire button puts it down, and says so.
    this.buttons.querySelector('.tb-fire')!.append(sign('place'));
    this.tool = this.buttons.querySelector<HTMLElement>('.tb-gadget')!;
    const pause = h('button', { type: 'button', class: 'tb tb-pause', 'aria-label': 'Pause', tabIndex: -1 }, sign('pause'));
    this.buttons.append(pause);
    this.root = h('div', { class: 'touch' }, this.base);

    // Listens on the host, because weapon tabs and prompts are buttons too and live in the HUD.
    host.addEventListener('pointerdown', (ev) => this.down(ev));
    host.addEventListener('pointermove', (ev) => this.move(ev));
    host.addEventListener('pointerup', (ev) => this.up(ev));
    host.addEventListener('pointercancel', (ev) => this.up(ev));
    // Stops the browser from inventing mouse clicks, zooms and callouts out of play.
    // Some browsers only listen at the end of the tap.
    for (const type of ['touchstart', 'touchend'] as const) host.addEventListener(type, (ev) => { if (this.playing && ev.cancelable) ev.preventDefault(); }, { passive: false });
  }

  /** Shows what the buttons would do right now. */
  show(folding: boolean, cutting: boolean, tool: { id: string; charge: number } | null, spare = true): void {
    const state = tool ? `${tool.id}${Math.floor(tool.charge + 1e-6)}` : '';
    if (state !== this.shown) {
      this.shown = state;
      const what = (tool?.id ?? '') as Sign | '';
      if (this.tool.dataset.what !== what) { this.tool.dataset.what = what; this.tool.replaceChildren(...(what ? [sign(what)] : [])); }
      this.buttons.classList.toggle('toolless', !tool);
      this.tool.dataset.left = String(Math.floor((tool?.charge ?? 0) + 1e-6));
    }
    this.buttons.classList.toggle('single', !spare);
    this.buttons.classList.toggle('folding', folding);
    this.buttons.classList.toggle('cutting', cutting);
  }

  /** Lets go of everything, for pauses and defeats of the window's focus. */
  reset(): void {
    for (const f of this.fingers.values()) if (f.kind === 'button') f.el.classList.remove('on');
    this.fingers.clear();
    this.input.stickMove(0, 0, false);
    this.base.classList.remove('on', 'run');
  }

  private get radius(): number { return Math.max(40, Math.min(innerHeight, innerWidth) * 0.135) * this.settings.touchSize; }

  private down(ev: PointerEvent): void {
    if (ev.pointerType === 'mouse') return;
    this.playing = this.input.enabled;
    if (!this.playing) return;
    const at = ev.target as Element;
    const slot = at.closest<HTMLElement>('[data-slot]');
    if (slot) { this.input.pickSlot(Number(slot.dataset.slot)); return; }
    const b = at.closest<HTMLElement>('[data-do]');
    const p = { x: ev.clientX, y: ev.clientY };
    if (b) {
      const action = b.dataset.do as Action;
      this.fingers.set(ev.pointerId, { kind: 'button', ...p, action, el: b });
      b.classList.add('on');
      this.input.virtual(action, true);
      return;
    }
    if (at.closest('.tb-pause')) { this.onPause(); return; }
    if (at.closest('.mini, .map-sheet')) { this.input.onMap(); return; }
    if (!this.root.contains(at)) return;
    const free = ![...this.fingers.values()].some((f) => f.kind === 'stick');
    if (ev.clientX < innerWidth * 0.42 && free) {
      this.fingers.set(ev.pointerId, { kind: 'stick', ...p });
      this.base.style.transform = `translate(${p.x}px, ${p.y}px)`;
      this.base.style.setProperty('--r', `${this.radius}px`);
      this.knob.style.transform = '';
      this.base.classList.add('on');
    } else this.fingers.set(ev.pointerId, { kind: 'look', ...p });
  }

  private move(ev: PointerEvent): void {
    const f = this.fingers.get(ev.pointerId);
    if (!f) return;
    if (f.kind !== 'stick') {
      this.input.drag(ev.clientX - f.x, ev.clientY - f.y);
      f.x = ev.clientX; f.y = ev.clientY;
      return;
    }
    const r = this.radius;
    let dx = ev.clientX - f.x, dy = ev.clientY - f.y;
    const d = Math.hypot(dx, dy);
    // The stick follows a thumb that wanders off, so it never runs out of travel.
    if (d > r * 1.45) {
      const k = (d - r * 1.45) / d;
      f.x += dx * k; f.y += dy * k; dx -= dx * k; dy -= dy * k;
      this.base.style.transform = `translate(${f.x}px, ${f.y}px)`;
    }
    const l = Math.hypot(dx, dy) || 1, m = clamp01((l / r - 0.14) / 0.72);
    // Pushing past the rim, more or less forwards, runs.
    const run = l > r * 1.08 && -dy > Math.abs(dx) * 0.7;
    this.input.stickMove((dx / l) * m, (dy / l) * m, run);
    this.base.classList.toggle('run', run);
    const show = Math.min(l, r) / l;
    this.knob.style.transform = `translate(${dx * show}px, ${dy * show}px)`;
  }

  private up(ev: PointerEvent): void {
    const f = this.fingers.get(ev.pointerId);
    if (!f) return;
    this.fingers.delete(ev.pointerId);
    if (f.kind === 'stick') { this.input.stickMove(0, 0, false); this.base.classList.remove('on', 'run'); } else if (f.kind === 'button') {
      const still = [...this.fingers.values()].some((o) => o.kind === 'button' && o.action === f.action);
      if (!still) { f.el.classList.remove('on'); this.input.virtual(f.action, false); }
    }
  }
}
