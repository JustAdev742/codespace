// Both solvers' cost on screen: CPU time for the physics of one car in each frame, over the last ten seconds, on one scale.
// "Per frame" is the median of the last half second, so that a moment in which the browser did something else does not count.
import { h, sharp } from './dom';

const N = 600, W = 330, H = 96, colours = ['#338ced', '#e76624'], names = ['Shunt', 'Nodes and beams'];
export interface VersusFacts { hz: number; parts: string }

export class VersusPanel {
  readonly el = h('section', { class: 'panel versus hidden', 'aria-label': 'Cost of both solvers' });
  private plot = sharp(W, H, 'Physics time per frame of both solvers over the last ten seconds'); private data = [new Float32Array(N), new Float32Array(N)]; private n = 0; private head = 0; private hover = -1; private shown = 0; private warm = 0;
  private cell: Record<'now' | 'worst' | 'hz' | 'parts' | 'speed', HTMLElement[]> = { now: [], worst: [], hz: [], parts: [], speed: [] }; private ratio = h('p', { class: 'ratio' });
  constructor() {
    const row = (title: string, key: keyof VersusPanel['cell']) => h('tr', {}, h('th', { scope: 'row' }, title), ...names.map(() => { const d = h('td'); this.cell[key].push(d); return d; }));
    this.el.append(h('table', {}, h('thead', {}, h('tr', {}, h('td'), ...names.map((n, i) => h('th', { scope: 'col' }, h('i', { style: `background:${colours[i]}` }), n)))),
      h('tbody', {}, row('Per frame', 'now'), row('Worst frame', 'worst'), row('Steps a second', 'hz'), row('Made of', 'parts'), row('Speed', 'speed'))), this.plot.el, this.ratio, h('p', { class: 'fine' }, 'The baseline is this project’s own node-beam solver. BeamNG itself has not been measured.'));
    this.plot.el.addEventListener('pointermove', e => { this.hover = e.offsetX / this.plot.el.clientWidth; }); this.plot.el.addEventListener('pointerleave', () => { this.hover = -1; });
  }
  facts(a: VersusFacts, b: VersusFacts): void { [a, b].forEach((f, i) => { this.cell.hz[i].textContent = String(f.hz); this.cell.parts[i].textContent = f.parts; }); }
  clear(): void { this.n = this.head = this.warm = 0; }
  sample(a: number, b: number): void {
    if (this.warm < 20) { ++this.warm; return; }      // the first frames also pay for compiling
    this.data[0][this.head] = a; this.data[1][this.head] = b; this.head = (this.head + 1) % N; this.n = Math.min(N, this.n + 1); }
  draw(kmhA: number, kmhB: number): void {
    if (!this.n) return; const at = (i: number) => (this.head + N - this.n + i) % N, { c } = this.plot; let hi = 0.2; const worst = [0, 0], recent = [0, 0], k = Math.min(30, this.n);
    for (let s = 0; s < 2; ++s) { for (let i = 0; i < this.n; ++i) worst[s] = Math.max(worst[s], this.data[s][at(i)]); const a = Array.from({ length: k }, (_, i) => this.data[s][at(this.n - k + i)]).sort((x, y) => x - y); recent[s] = a[k >> 1]; hi = Math.max(hi, worst[s] * 1.08); }
    c.clearRect(0, 0, W, H); c.strokeStyle = 'rgba(243,239,230,.13)'; c.lineWidth = 1; c.beginPath(); for (const g of [0, 0.5]) { const y = Math.round(4 + (H - 8) * (1 - g)) + 0.5; c.moveTo(0, y); c.lineTo(W, y); } c.stroke(); c.fillStyle = '#8d8b84'; c.font = '500 12px "Barlow Condensed", sans-serif'; c.textBaseline = 'top'; c.fillText(`${hi.toFixed(2)} ms`, 1, 1);
    const X = (i: number) => (W * (N - this.n + i)) / (N - 1), Y = (v: number) => 4 + (H - 8) * (1 - v / hi); c.lineWidth = 2; c.lineJoin = 'round';
    for (let s = 1; s >= 0; --s) { c.strokeStyle = colours[s]; c.beginPath(); for (let i = 0; i < this.n; ++i) { const y = Y(this.data[s][at(i)]); if (i) c.lineTo(X(i), y); else c.moveTo(X(i), y); } c.stroke(); }
    let pick = -1; if (this.hover >= 0) { pick = Math.max(0, Math.min(this.n - 1, Math.round(this.hover * (N - 1)) - (N - this.n))); const x = Math.round(X(pick)) + 0.5; c.strokeStyle = 'rgba(243,239,230,.55)'; c.lineWidth = 1; c.beginPath(); c.moveTo(x, 0); c.lineTo(x, H); c.stroke(); }
    if (this.shown++ % 8 && pick < 0) return;      // numbers that change every frame cannot be read
    for (let s = 0; s < 2; ++s) { this.cell.now[s].textContent = `${(pick >= 0 ? this.data[s][at(pick)] : recent[s]).toFixed(2)} ms`; this.cell.worst[s].textContent = `${worst[s].toFixed(2)} ms`; this.cell.speed[s].textContent = `${Math.round(s ? kmhB : kmhA)} km/h`; }
    this.ratio.textContent = recent[0] > 0 && recent[1] > 0 ? recent[0] < recent[1] ? `At the moment Shunt needs ${(recent[1] / recent[0]).toFixed(1)} times less time.` : `At the moment Shunt needs ${(recent[0] / recent[1]).toFixed(1)} times more time.` : '';
  }
}
