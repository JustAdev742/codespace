// Live graphs of the last eight seconds. One scale per graph; the four wheels keep the
// same colours everywhere. Hovering any graph reads all of them at that moment.
import type { Vehicle } from 'shunt-physics';
import { h, sharp, wheelColours, wheelNames } from './dom';

const SPAN = 8, N = 480, W = 286, H = 62;
interface Series { title: string; unit: string; digits: number; min: number; max: number; lines: number; read: (v: Vehicle, i: number) => number }
const series: Series[] = [
  { title: 'Speed', unit: 'km/h', digits: 0, min: 0, max: 120, lines: 1, read: v => Math.abs(v.speed) * 3.6 },
  { title: 'Lateral acceleration', unit: 'g', digits: 2, min: -1.2, max: 1.2, lines: 1, read: v => v.acceleration.y / 9.81 },
  { title: 'Acceleration and braking', unit: 'g', digits: 2, min: -1.2, max: 1.2, lines: 1, read: v => v.acceleration.x / 9.81 },
  { title: 'Tire load', unit: 'kN', digits: 1, min: 0, max: 8, lines: 4, read: (v, i) => (v.wheels[i]?.load ?? 0) / 1000 },
  { title: 'Tire sliding speed', unit: 'm/s', digits: 1, min: 0, max: 6, lines: 4, read: (v, i) => v.wheels[i]?.slideSpeed ?? 0 },
  { title: 'Tread temperature', unit: '°C', digits: 0, min: 0, max: 120, lines: 4, read: (v, i) => v.wheels[i]?.treadTemp ?? 0 },
];

export class Telemetry {
  readonly el = h('section', { class: 'panel telemetry hidden', 'aria-label': 'Telemetry' });
  private data = series.map(s => new Float32Array(N * s.lines)); private times = new Float64Array(N); private head = 0; private count = 0; private clock = 0; private hover = -1;
  private plots: { c: CanvasRenderingContext2D; value: HTMLElement }[] = [];
  constructor() {
    this.el.append(h('div', { class: 'legend' }, ...wheelNames.map((n, i) => h('span', {}, h('i', { style: `background:${wheelColours[i]}` }), n))));
    for (const s of series) {
      const { el, c } = sharp(W, H, `${s.title} over the last ${SPAN} seconds`), value = h('b'); el.addEventListener('pointermove', e => { this.hover = e.offsetX / el.clientWidth; }); el.addEventListener('pointerleave', () => { this.hover = -1; });
      this.el.append(h('figure', {}, h('figcaption', {}, h('span', {}, `${s.title}, ${s.unit}`), value), el)); this.plots.push({ c, value });
    }
  }
  clear(): void { this.count = this.head = 0; }
  sample(v: Vehicle, dt: number): void {
    this.clock += dt; if (dt <= 0) return; const last = this.times[(this.head + N - 1) % N]; if (this.count && this.clock - last < SPAN / (N - 2)) return;
    this.times[this.head] = this.clock; series.forEach((s, k) => { for (let i = 0; i < s.lines; ++i) this.data[k][this.head * s.lines + i] = s.read(v, i); }); this.head = (this.head + 1) % N; this.count = Math.min(N, this.count + 1);
  }
  draw(): void {
    if (this.el.classList.contains('hidden') || !this.count) return; const at = (j: number) => (this.head + N - this.count + j) % N, now = this.times[at(this.count - 1)], x = (t: number) => W * (1 - (now - t) / SPAN);
    let pick = this.count - 1; if (this.hover >= 0) { const t = now - (1 - this.hover) * SPAN; pick = 0; for (let j = 0; j < this.count; ++j) if (Math.abs(this.times[at(j)] - t) < Math.abs(this.times[at(pick)] - t)) pick = j; }
    series.forEach((s, k) => {
      const { c, value } = this.plots[k], d = this.data[k]; let lo = s.min, hi = s.max; for (let j = 0; j < this.count; ++j) for (let i = 0; i < s.lines; ++i) { const y = d[at(j) * s.lines + i]; if (y > hi) hi = Math.min(y * 1.05, s.max * 6); if (y < lo) lo = Math.max(y * 1.05, s.min * 6); }
      const Y = (v: number) => 3 + (H - 6) * (1 - (Math.max(lo, Math.min(hi, v)) - lo) / (hi - lo)); c.clearRect(0, 0, W, H);
      c.strokeStyle = 'rgba(243,239,230,.13)'; c.lineWidth = 1; c.beginPath(); for (const g of lo < 0 ? [0] : [lo, (lo + hi) / 2]) { const y = Math.round(Y(g)) + 0.5; c.moveTo(0, y); c.lineTo(W, y); } c.stroke();
      c.fillStyle = '#8d8b84'; c.font = '500 12px "Barlow Condensed", sans-serif'; c.textBaseline = 'top'; c.fillText(hi.toFixed(hi < 3 ? 1 : 0), 1, 1);
      c.lineWidth = 2; c.lineJoin = 'round'; for (let i = s.lines - 1; i >= 0; --i) { c.strokeStyle = s.lines === 1 ? '#f3efe6' : wheelColours[i]; c.beginPath(); for (let j = 0; j < this.count; ++j) { const p = at(j), X = x(this.times[p]); if (X < -4) continue; c.lineTo(X, Y(d[p * s.lines + i])); } c.stroke(); }
      const p = at(pick); if (this.hover >= 0) { const X = Math.round(x(this.times[p])) + 0.5; c.strokeStyle = 'rgba(243,239,230,.55)'; c.lineWidth = 1; c.beginPath(); c.moveTo(X, 0); c.lineTo(X, H); c.stroke(); }
      value.textContent = Array.from({ length: s.lines }, (_, i) => d[p * s.lines + i].toFixed(s.digits)).join('  ');
    });
  }
}
