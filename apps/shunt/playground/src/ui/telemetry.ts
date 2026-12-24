// Live graphs of the last eight seconds. One scale per graph; the four wheels keep the
// same colours everywhere. Hovering any graph reads all of them at that moment.
import type { Vehicle } from 'shunt-physics';
import { h, sharp, wheelColours } from './dom';

const SPAN = 8, N = 480, W = 286, H = 62;
interface Series { title: string; unit: string; digits: number; min: number; max: number; lines: number; read: (v: Vehicle, i: number) => number }
type Wheel = Vehicle['wheels'][number];
const series: Series[] = [
  { title: 'Speed', unit: 'km/h', digits: 0, min: 0, max: 120, lines: 1, read: v => Math.abs(v.speed) * 3.6 },
  { title: 'Lateral acceleration', unit: 'g', digits: 2, min: -1.2, max: 1.2, lines: 1, read: v => v.acceleration.y / 9.81 },
  { title: 'Acceleration and braking', unit: 'g', digits: 2, min: -1.2, max: 1.2, lines: 1, read: v => v.acceleration.x / 9.81 },
  { title: 'Tire load', unit: 'kN', digits: 1, min: 0, max: 8, lines: 4, read: (v, i) => mean(v, i, w => w.load) / 1000 },
  { title: 'Tire sliding speed', unit: 'm/s', digits: 1, min: 0, max: 6, lines: 4, read: (v, i) => mean(v, i, w => w.slideSpeed) },
  { title: 'Tread temperature', unit: '°C', digits: 0, min: 0, max: 120, lines: 4, read: (v, i) => mean(v, i, w => w.treadTemp) },
];

/** The wheels that stand on the ground: all but the sprockets and idlers of a tracked vehicle, which hold up the ends of its belts. */
export const standing = (v: Vehicle): number[] => { const foot = v.info.wheel.map(w => w.position.y - w.radius), low = Math.min(...foot); return [...foot.keys()].filter(i => foot[i] < low + 0.1); };

/** The wheels behind each of the four lines. Two wheels: front and rear. More than four: the first axle, and the mean of all others on each side. */
function lines(v: Vehicle): { name: string; of: number[] }[] {
  const at = (i: number) => v.info.wheel[i].position, all = standing(v); if (all.length === 2) return all.sort((a, b) => at(b).x - at(a).x).map((i, k) => ({ name: k ? 'Rear' : 'Front', of: [i] }));
  const x = Math.max(...all.map(i => at(i).x)), first = (i: number) => x - at(i).x < 0.4, more = all.length > 4, side = (ahead: boolean, left: boolean) => all.filter(i => first(i) === ahead && at(i).z < 0 === left);
  return [{ name: 'FL', of: side(true, true) }, { name: 'FR', of: side(true, false) }, { name: more ? 'RL mean' : 'RL', of: side(false, true) }, { name: more ? 'RR mean' : 'RR', of: side(false, false) }];
}
let shown: ReturnType<typeof lines> = [];
const mean = (v: Vehicle, i: number, f: (w: Wheel) => number): number => { const of = shown[i]?.of ?? []; return of.length ? of.reduce((s, k) => s + f(v.wheels[k]), 0) / of.length : 0; };

export class Telemetry {
  private legend = h('div', { class: 'legend' }); private of: object | null = null;
  readonly el = h('section', { class: 'panel telemetry hidden', 'aria-label': 'Telemetry' });
  private data = series.map(s => new Float32Array(N * s.lines)); private times = new Float64Array(N); private head = 0; private count = 0; private clock = 0; private hover = -1;
  private plots: { c: CanvasRenderingContext2D; value: HTMLElement }[] = [];
  constructor() {
    this.el.append(this.legend);
    for (const s of series) {
      const { el, c } = sharp(W, H, `${s.title} over the last ${SPAN} seconds`), value = h('b'); el.addEventListener('pointermove', e => { this.hover = e.offsetX / el.clientWidth; }); el.addEventListener('pointerleave', () => { this.hover = -1; });
      this.el.append(h('figure', {}, h('figcaption', {}, h('span', {}, `${s.title}, ${s.unit}`), value), el)); this.plots.push({ c, value });
    }
  }
  clear(): void { this.count = this.head = 0; }
  sample(v: Vehicle, dt: number): void {
    if (this.of !== v.info) { this.of = v.info; shown = lines(v); this.clear(); this.legend.replaceChildren(...shown.map((l, i) => h('span', {}, h('i', { style: `background:${wheelColours[i]}` }), l.name))); }
    this.clock += dt; if (dt <= 0) return; const last = this.times[(this.head + N - 1) % N]; if (this.count && this.clock - last < SPAN / (N - 2)) return;
    this.times[this.head] = this.clock; series.forEach((s, k) => { for (let i = 0; i < s.lines; ++i) this.data[k][this.head * s.lines + i] = s.read(v, i); }); this.head = (this.head + 1) % N; this.count = Math.min(N, this.count + 1);
  }
  draw(): void {
    if (this.el.classList.contains('hidden') || !this.count) return; const at = (j: number) => (this.head + N - this.count + j) % N, now = this.times[at(this.count - 1)], x = (t: number) => W * (1 - (now - t) / SPAN);
    let pick = this.count - 1; if (this.hover >= 0) { const t = now - (1 - this.hover) * SPAN; pick = 0; for (let j = 0; j < this.count; ++j) if (Math.abs(this.times[at(j)] - t) < Math.abs(this.times[at(pick)] - t)) pick = j; }
    series.forEach((s, k) => {
      const { c, value } = this.plots[k], d = this.data[k]; let lo = s.min, hi = s.max; const n = Math.min(s.lines, shown.length); for (let j = 0; j < this.count; ++j) for (let i = 0; i < n; ++i) { const y = d[at(j) * s.lines + i]; if (y > hi) hi = Math.min(y * 1.05, s.max * 6); if (y < lo) lo = Math.max(y * 1.05, s.min * 6); }
      const Y = (v: number) => 3 + (H - 6) * (1 - (Math.max(lo, Math.min(hi, v)) - lo) / (hi - lo)); c.clearRect(0, 0, W, H);
      c.strokeStyle = 'rgba(243,239,230,.13)'; c.lineWidth = 1; c.beginPath(); for (const g of lo < 0 ? [0] : [lo, (lo + hi) / 2]) { const y = Math.round(Y(g)) + 0.5; c.moveTo(0, y); c.lineTo(W, y); } c.stroke();
      c.fillStyle = '#8d8b84'; c.font = '500 12px "Barlow Condensed", sans-serif'; c.textBaseline = 'top'; c.fillText(hi.toFixed(hi < 3 ? 1 : 0), 1, 1);
      c.lineWidth = 2; c.lineJoin = 'round'; for (let i = n - 1; i >= 0; --i) { c.strokeStyle = s.lines === 1 ? '#f3efe6' : wheelColours[i]; c.beginPath(); for (let j = 0; j < this.count; ++j) { const p = at(j), X = x(this.times[p]); if (X < -4) continue; c.lineTo(X, Y(d[p * s.lines + i])); } c.stroke(); }
      const p = at(pick); if (this.hover >= 0) { const X = Math.round(x(this.times[p])) + 0.5; c.strokeStyle = 'rgba(243,239,230,.55)'; c.lineWidth = 1; c.beginPath(); c.moveTo(X, 0); c.lineTo(X, H); c.stroke(); }
      value.textContent = Array.from({ length: n }, (_, i) => d[p * s.lines + i].toFixed(s.digits)).join('  ');
    });
  }
}
