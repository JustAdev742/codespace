// Driving with two thumbs. The left one slides on a track to steer: the knob follows it and springs back. The right one works the
// pedals: the higher up a pedal it presses, the harder. All of it is read as distances, so half throttle and small corrections work.
import type { TouchState } from '../game/input';
import { h } from './dom';

const stroke = (d: string) => `<svg viewBox="0 0 24 24" width="24" height="24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${d}</svg>`;
export const icons = {
  reset: stroke('<path d="M4.5 12a7.5 7.5 0 1 0 2.4-5.5L4 9"/><path d="M4 4v5h5"/>'), camera: stroke('<path d="M3 8h4l1.8-3h6.4L17 8h4v11H3z"/><circle cx="12" cy="13" r="3.4"/>'),
  slow: stroke('<circle cx="12" cy="12" r="9" stroke-dasharray="2.6 3.05"/><path d="M10 8.6v6.8l5.4-3.4z" fill="currentColor"/>'), tools: stroke('<path d="M5 12h.01M12 12h.01M19 12h.01" stroke-width="4"/>'),
  menu: stroke('<path d="M4 7h16M4 12h16M4 17h16"/>'), close: stroke('<path d="M6 6l12 12M18 6L6 18"/>'),
  wheel: '<svg viewBox="0 0 48 48" width="48" height="48" fill="none" stroke="currentColor" stroke-width="4.5" stroke-linecap="round" aria-hidden="true"><circle cx="24" cy="24" r="18.5"/><path d="M6 22h11m14 0h11M24 31v11"/><circle cx="24" cy="24" r="6.5" fill="currentColor" stroke="none"/></svg>',
};
/** A button that shows a picture and is called something. */
export function iconButton(icon: keyof typeof icons, label: string, f: () => void): HTMLButtonElement { const b = h('button', { 'aria-label': label, onclick: f }); b.innerHTML = icons[icon]; return b; }

type Pedal = 'throttle' | 'brake' | 'handbrake';
/** Three fifths of the way up a pedal is all of it, so that nobody has to reach for the top edge. At the bottom it only touches. */
export const pressure = (up: number): number => Math.max(0.15, Math.min(1, 0.15 + (up * 0.85) / 0.6));

export class TouchPads implements TouchState {
  steer = 0; throttle = 0; brake = 0; handbrake = 0;
  onShift: (gears: number) => void = () => undefined;
  private knob = h('div', { class: 'knob' }); private track = h('div', { class: 'track' }, this.knob); private pedals: Record<Pedal, HTMLElement> = { handbrake: h('div', { class: 'pedal hand' }, h('span', {}, 'Handbrake')), brake: h('div', { class: 'pedal stop' }, h('span', {}, 'Brake')), throttle: h('div', { class: 'pedal gas' }, h('span', {}, 'Throttle')) };
  private left = h('div', { class: 'steer' }, this.track); private right = h('div', { class: 'foot' }, ...Object.values(this.pedals)); private shifts = h('div', { class: 'shifts hidden' }, h('button', { 'aria-label': 'Gear down', onclick: () => this.onShift(-1) }, '−'), h('button', { 'aria-label': 'Gear up', onclick: () => this.onShift(1) }, '+'));
  readonly el = h('div', { class: 'pads hidden', role: 'group', 'aria-label': 'Driving controls' }, this.left, this.right, this.shifts);
  /** The finger that steers, the middle of the track and how far full lock is away from there [px]. */
  private hand: { id: number; zero: number; reach: number } | null = null; private feet = new Map<number, { pedal: Pedal; force: number }>();

  constructor() {
    this.knob.innerHTML = icons.wheel;
    const listen = (el: HTMLElement, down: (e: PointerEvent) => void, move: (e: PointerEvent) => void, up: (id: number) => void) => {
      el.addEventListener('touchstart', e => e.preventDefault(), { passive: false });      // no magnifier, no menu, and no swipe back from the edge of the screen
      el.addEventListener('pointerdown', e => { el.setPointerCapture(e.pointerId); down(e); }); el.addEventListener('pointermove', move); for (const t of ['pointerup', 'pointercancel', 'lostpointercapture'] as const) el.addEventListener(t, e => up(e.pointerId));
    };
    listen(this.left, e => { if (this.hand) return; const t = this.track.getBoundingClientRect(); this.hand = { id: e.pointerId, zero: t.left + t.width / 2, reach: (t.width - this.knob.offsetWidth) / 2 }; this.turn(e.clientX); }, e => { if (this.hand?.id === e.pointerId) this.turn(e.clientX); }, id => { if (this.hand?.id === id) { this.hand = null; this.setSteer(0); } });
    listen(this.right, e => this.press(e), e => { if (this.feet.has(e.pointerId)) this.press(e); }, id => { if (this.feet.delete(id)) this.sum(); });
  }
  show(on: boolean): void { this.el.classList.toggle('hidden', !on); if (!on) this.release(); }
  manual(on: boolean): void { this.shifts.classList.toggle('hidden', !on); }
  /** Lets go of everything, for when the page loses the fingers without being told. */
  release(): void { this.hand = null; this.feet.clear(); this.setSteer(0); this.sum(); }

  /** The knob is where the thumb is, and the middle of the track always means straight on. */
  private turn(x: number): void { const f = this.hand!; this.setSteer(Math.max(-1, Math.min(1, (f.zero - x) / f.reach))); }
  private setSteer(s: number): void { this.steer = Math.abs(s) < 0.04 ? 0 : s; this.track.style.setProperty('--turn', String(-s)); this.track.classList.toggle('on', !!this.hand); }
  /** A finger may slide from one pedal to the next: it works the one it is nearest to. */
  private press(e: PointerEvent): void {
    let best: Pedal = 'throttle', near = Infinity, up = 0; for (const [k, el] of Object.entries(this.pedals) as [Pedal, HTMLElement][]) { const r = el.getBoundingClientRect(), d = Math.hypot(Math.max(r.left - e.clientX, 0, e.clientX - r.right), Math.max(r.top - e.clientY, 0, e.clientY - r.bottom)); if (d < near) { near = d; best = k; up = (r.bottom - e.clientY) / r.height; } }
    this.feet.set(e.pointerId, { pedal: best, force: best === 'handbrake' ? 1 : pressure(up) }); this.sum();
  }
  private sum(): void { for (const k of ['throttle', 'brake', 'handbrake'] as const) { let f = 0; for (const x of this.feet.values()) if (x.pedal === k) f = Math.max(f, x.force); this[k] = f; this.pedals[k].style.setProperty('--press', String(f)); this.pedals[k].classList.toggle('on', f > 0); } }
}
