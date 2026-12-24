// Start screen and pause menu: pick a car and a place, see the keys, drive.
import { cars, places } from '../game/places';
import { h } from './dom';

const keys: [string, string][] = [['W S', 'Throttle, brake'], ['A D', 'Steer'], ['Space', 'Handbrake'], ['R', 'Reset'], ['G', 'Recover here'], ['C', 'Camera'], ['Q', 'Slow motion'], ['P', 'Replay'], ['V', 'Next car'], ['T', 'Telemetry'], ['F', 'Tire forces'], ['B', 'Load on the frame'], ['J', 'Couple a trailer'], ['X E Z', 'Manual, up, down'], ['N', 'Look back'], ['M', 'Mute'], ['U', 'Tuning'], ['H', 'Hide the panels'], ['Esc', 'Menu']];

export interface MenuState { car: string; place: string }
export class Menu {
  readonly el = h('div', { class: 'menu', role: 'dialog', 'aria-label': 'Choose a car and a place' }); private groups: Record<'car' | 'place', HTMLButtonElement[]> = { car: [], place: [] }; private go = h('button', { class: 'solid', onclick: () => this.onDrive() }, 'Drive');
  /** The help for fingers in place of the keys, and what else the caller wants to say to phones. */
  readonly touch = h('section', { class: 'touch-only help' }, h('h2', {}, 'How to drive'), h('p', {}, 'Slide your left thumb to steer. Your right thumb works the pedals: press higher up for more. Brake at a standstill to reverse.'), h('p', {}, 'Drag across the view to look around.')); readonly more = h('span', { class: 'touch-only' });
  onDrive: () => void = () => undefined; onChange: (s: MenuState, what: 'car' | 'place') => void = () => undefined;
  constructor(readonly state: MenuState) {
    const group = (what: 'car' | 'place', title: string, list: { id: string; name: string; sub: string }[]) => { const box = h('div', { class: 'choices', role: 'radiogroup', 'aria-label': title }); this.groups[what] = list.map(o => { const b = h('button', { role: 'radio', 'data-id': o.id, onclick: () => { this.state[what] = o.id; this.mark(); this.onChange(this.state, what); } }, h('b', {}, o.name), h('small', {}, o.sub)); box.append(b); return b; }); return h('section', {}, h('h2', {}, title), box); };
    const keyList = h('div', { class: 'keys' }, ...keys.flatMap(([k, t]) => [h('span', {}, ...k.split(' ').flatMap((x, i) => (i ? [' ', h('kbd', {}, x)] : [h('kbd', {}, x)]))), h('span', {}, t)]));
    this.el.append(h('div', { class: 'col' }, h('header', {}, h('h1', { class: 'mark' }, 'Shunt'), h('p', {}, 'A vehicle physics engine on its proving ground. Pick a car, pick a road, and lean on it.')),
      group('car', 'Car', cars.map(c => ({ id: c.id, name: c.name, sub: c.note }))), group('place', 'Place', places.map(p => ({ id: p.id, name: p.name, sub: p.hint }))), this.touch, h('section', { class: 'no-touch' }, h('h2', {}, 'Keys'), keyList, h('p', { style: 'margin:10px 0 0;color:var(--ink-2)' }, 'Gamepads and steering wheels work too: plug one in and move it.')), h('div', { class: 'go' }, this.go, this.more))); this.mark();
  }
  mark(): void { for (const w of ['car', 'place'] as const) for (const b of this.groups[w]) b.setAttribute('aria-checked', String(b.dataset.id === this.state[w])); }
  get open(): boolean { return !this.el.classList.contains('hidden'); }
  show(on: boolean): void { this.el.classList.toggle('hidden', !on); if (on) { this.go.textContent = 'Drive'; this.go.focus({ preventScroll: true }); } }
}
