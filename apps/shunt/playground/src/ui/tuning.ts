// Live tuning. Sliders edit the vehicle file itself; the car is rebuilt from it and put
// back where it was, at the same speed, so every change is one a developer could ship.
import type { Assists } from 'shunt-physics';
import { h } from './dom';

type Json = Record<string, unknown>;
interface Knob { label: string; path: string[]; min: number; max: number; step: number; unit: string; fallback: number }
const knobs: Knob[] = [
  { label: 'Front spring rate', path: ['front', 'frequency'], min: 0.9, max: 3.5, step: 0.05, unit: 'Hz', fallback: 1.35 }, { label: 'Rear spring rate', path: ['rear', 'frequency'], min: 0.9, max: 3.5, step: 0.05, unit: 'Hz', fallback: 1.45 },
  { label: 'Front damping', path: ['front', 'damping'], min: 0.05, max: 1, step: 0.01, unit: 'of critical', fallback: 0.32 }, { label: 'Rear damping', path: ['rear', 'damping'], min: 0.05, max: 1, step: 0.01, unit: 'of critical', fallback: 0.32 },
  { label: 'Front camber', path: ['front', 'camber'], min: -5, max: 2, step: 0.1, unit: '°', fallback: -1 }, { label: 'Rear camber', path: ['rear', 'camber'], min: -5, max: 2, step: 0.1, unit: '°', fallback: -1.2 },
  { label: 'Front tire pressure', path: ['front', 'pressure'], min: 100, max: 350, step: 5, unit: 'kPa', fallback: 230 }, { label: 'Rear tire pressure', path: ['rear', 'pressure'], min: 100, max: 350, step: 5, unit: 'kPa', fallback: 230 },
  { label: 'Engine power', path: ['engine', 'power'], min: 40, max: 600, step: 5, unit: 'kW', fallback: 130 }, { label: 'Weight on the front', path: ['weight', 'front'], min: 0.35, max: 0.68, step: 0.01, unit: '', fallback: 0.55 }, { label: 'Height of the centre of mass', path: ['weight', 'cgHeight'], min: 0.25, max: 0.9, step: 0.01, unit: 'm', fallback: 0.54 },
];
const aids: [keyof Assists, string][] = [['abs', 'ABS'], ['traction', 'Traction control'], ['stability', 'Stability control'], ['steering', 'Steering limit'], ['countersteer', 'Counter-steer help']];

export class Tuning {
  readonly el = h('section', { class: 'panel tuning hidden', 'aria-label': 'Tuning' }); private file: Json = {}; private original = ''; private body = h('div'); onFile: (json: string) => void = () => undefined; private timer = 0;
  constructor(readonly assists: Assists) {
    const set = h('fieldset', {}, h('legend', {}, 'Driving aids')); for (const [k, label] of aids) { const out = h('output', {}, `${Math.round((assists[k] as number) * 100)} %`), i = h('input', { type: 'range', min: 0, max: 1, step: 0.05, value: assists[k] as number, 'aria-label': label }); i.addEventListener('input', () => { (assists as unknown as Record<string, number>)[k] = +i.value; out.textContent = `${Math.round(+i.value * 100)} %`; }); set.append(h('label', {}, label, out, i)); }
    this.el.append(h('h2', {}, 'Tuning'), set, h('fieldset', {}, h('legend', {}, 'Car'), h('p', { class: 'note' }, 'Each change rebuilds the car, which also repairs it.'), this.body), h('button', { class: 'quiet wide', onclick: () => this.load(this.original, true) }, 'Back to standard'));
  }
  load(json: string, apply = false): void {
    this.original = json; this.file = JSON.parse(json); this.body.replaceChildren(); for (const k of knobs) { if (k.path[1] === 'frequency' && this.file.style === 'kart') continue; const now = this.get(k.path) ?? k.fallback, digits = k.step < 0.05 ? 2 : k.step < 1 ? (k.step < 0.1 ? 2 : 1) : 0, show = (x: number) => `${x.toFixed(digits)}${k.unit === '°' ? '' : ' '}${k.unit}`, out = h('output', {}, show(now)), i = h('input', { type: 'range', min: k.min, max: k.max, step: k.step, value: now, 'aria-label': k.label }); i.addEventListener('input', () => { this.set(k.path, +i.value); out.textContent = show(+i.value); clearTimeout(this.timer); this.timer = window.setTimeout(() => this.onFile(JSON.stringify(this.file)), 160); }); this.body.append(h('label', {}, k.label, out, i)); } if (apply) this.onFile(json);
  }
  private get(p: string[]): number | undefined { let o: unknown = this.file; for (const k of p) o = (o as Json | undefined)?.[k]; return typeof o === 'number' ? o : undefined; }
  private set(p: string[], v: number): void { let o = this.file; for (const k of p.slice(0, -1)) o = (o[k] ??= {}) as Json; o[p[p.length - 1]] = v; }
}
