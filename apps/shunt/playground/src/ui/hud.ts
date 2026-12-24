// The driving instruments. Text nodes change only when their text does.
import type { Vehicle } from 'shunt-physics';
import { h, sharp } from './dom';
import { standing } from './telemetry';

const text = (e: HTMLElement, s: string) => { if (e.textContent !== s) e.textContent = s; };
/** Cold blue through green to hot red, for tire tread temperature. */
export function heat(t: number): string { const stops: [number, number, number, number][] = [[10, 92, 142, 196], [45, 110, 170, 170], [80, 96, 178, 104], [105, 226, 168, 52], [135, 226, 72, 48]]; let a = stops[0], b = stops[stops.length - 1]; if (t <= a[0]) b = a; else if (t >= b[0]) a = b; else for (let i = 1; i < stops.length; ++i) if (t <= stops[i][0]) { a = stops[i - 1]; b = stops[i]; break; } const k = b === a ? 0 : (t - a[0]) / (b[0] - a[0]); return `rgb(${[1, 2, 3].map(i => Math.round(a[i] + (b[i] - a[i]) * k)).join(',')})`; }

export class Hud {
  readonly parts: HTMLElement[]; private speed = h('span', { class: 'speed' }, '0'); private gear = h('span', { class: 'gear', 'aria-label': 'Gear' }, 'N'); private lamps: [HTMLElement, (v: Vehicle) => boolean][];
  private wide = 420; private rev = sharp(420, 34, 'Engine speed'); private tire = sharp(168, 196, 'Tire load, temperature and sliding'); private pedal = sharp(190, 128, 'Pedals, steering and acceleration'); private shown = 0; private g = { x: 0, y: 0 };
  constructor() {
    this.lamps = ([['ABS', v => v.absActive], ['TC', v => v.tractionActive], ['ESC', v => v.stabilityActive]] as [string, (v: Vehicle) => boolean][]).map(([n, f]) => [h('span', {}, n), f]);
    const dash = h('div', { class: 'dash' }, this.rev.el, h('div', { class: 'row' }, this.gear, this.speed, h('span', { class: 'unit' }, 'km/h')), h('div', { class: 'lamps' }, ...this.lamps.map(l => l[0])));
    this.parts = [dash, h('div', { class: 'tires' }, this.tire.el), h('div', { class: 'pedals' }, this.pedal.el)];
  }
  /** Only speed, gear and engine speed, and those smaller: thumbs need the rest of a small screen. */
  compact(on: boolean): void { const w = on ? 220 : 420; if (w === this.wide) return; this.wide = w; const old = this.rev.el; this.rev = sharp(w, 34, 'Engine speed'); old.replaceWith(this.rev.el); }
  show(on: boolean): void { for (const p of this.parts) p.classList.toggle('hidden', !on); }
  update(v: Vehicle, dt: number): void {
    const k = 1 - Math.exp(-14 * dt), kmh = Math.hypot(v.velocity.x, v.velocity.z) * 3.6; text(this.speed, String(Math.round(kmh))); text(this.gear, v.gear < 0 ? 'R' : v.gear === 0 ? 'N' : String(v.gear)); for (const [e, f] of this.lamps) e.classList.toggle('on', f(v));
    this.shown += (v.engineSpeed - this.shown) * Math.min(1, k * 1.6); this.g.x += (v.acceleration.x / 9.81 - this.g.x) * k; this.g.y += (v.acceleration.y / 9.81 - this.g.y) * k; this.drawRev(v); this.drawTires(v); this.drawPedals(v);
  }
  private drawRev(v: Vehicle): void {
    const { c } = this.rev, W = this.wide, rpm = (this.shown * 30) / Math.PI, red = (v.info.redline * 30) / Math.PI, max = Math.ceil((red * 1.06) / 1000) * 1000, X = (r: number) => 4 + ((W - 8) * r) / max, big = max > 12000 ? 2000 : 1000; c.clearRect(0, 0, W, 34);
    c.fillStyle = 'rgba(12,14,17,.55)'; c.beginPath(); c.roundRect(0, 14, W, 13, 4); c.fill(); c.save(); c.beginPath(); c.roundRect(0, 14, W, 13, 4); c.clip(); c.fillStyle = 'rgba(255,90,42,.34)'; c.fillRect(X(red), 14, W, 13); const hot = rpm > red * 0.95; c.fillStyle = hot ? '#ff5a2a' : '#f3efe6'; c.fillRect(0, 14, X(Math.max(0, rpm)), 13); c.restore();
    c.font = '600 13px "Barlow Condensed", sans-serif'; c.textAlign = 'center'; c.textBaseline = 'alphabetic'; for (let r = 0; r <= max; r += big / 2) { const x = X(r), main = r % big === 0; c.fillStyle = r >= red ? '#ff7a50' : '#f3efe6'; if (main && r > 0 && r < max) c.fillText(String(r / 1000), x, 10); c.globalAlpha = 0.9; c.fillStyle = r / max < rpm / max ? '#14161a' : 'rgba(243,239,230,.6)'; c.fillRect(Math.round(x), main ? 14 : 21, 1, main ? 13 : 6); c.globalAlpha = 1; }
  }
  /** One row for each axle, seen from above, with twin wheels next to each other. */
  private drawTires(v: Vehicle): void {
    const { c } = this.tire, ref = (v.info.mass * 9.81) / standing(v).length, font = (w: number, px: number) => { c.font = `${w} ${px}px "Barlow Condensed", sans-serif`; }; c.clearRect(0, 0, 168, 196); c.textAlign = 'center'; c.textBaseline = 'middle';
    const at = (i: number) => v.info.wheel[i].position, axles: number[][] = [], on = standing(v), steers = on.length === v.wheels.length; on.sort((a, b) => at(b).x - at(a).x).forEach(i => { const last = axles[axles.length - 1]; if (last && at(last[0]).x - at(i).x < 0.4) last.push(i); else axles.push([i]); });
    const pitch = Math.min(90, 180 / axles.length), hh = Math.min(74, pitch - 14); axles.forEach((ids, row) => {
      ids.sort((a, b) => at(a).z - at(b).z); const twin = ids.length > 2, wd = twin ? 17 : 25, y = 14 + (row + 0.5) * pitch;
      ids.forEach((i, k) => {
        const w = v.wheels[i], x = ids.length === 1 ? 62 : twin ? [18, 42, 126, 150][k] : k ? 134 : 34, load = Math.min(1.9, w.load / ref), slide = Math.min(1, w.slideSpeed / 3.5), f = (hh * load) / 1.9;
        c.save(); c.translate(x, y); c.rotate(row === 0 && steers ? -v.steer * 0.42 : 0); c.fillStyle = 'rgba(12,14,17,.55)'; c.beginPath(); c.roundRect(-wd / 2 - 3, -hh / 2 - 3, wd + 6, hh + 6, 8); c.fill();
        c.fillStyle = w.onGround ? heat(w.treadTemp) : 'rgba(243,239,230,.2)'; c.beginPath(); c.roundRect(-wd / 2, -hh / 2, wd, hh, 6); c.globalAlpha = 0.28; c.fill(); c.globalAlpha = 1; c.save(); c.clip(); c.fillRect(-wd / 2, hh / 2 - f, wd, f); c.restore(); if (slide > 0.05) { c.strokeStyle = `rgba(255,255,255,${slide})`; c.lineWidth = 2.5; c.stroke(); } c.restore();
      });
      // Load and tread temperature of each side.
      const half = Math.ceil(ids.length / 2); for (const [side, tx] of ids.length === 1 ? [[ids, 98] as const] : [[ids.slice(0, half), 72] as const, [ids.slice(half), 96] as const]) {
        const w = side.map(i => v.wheels[i]), load = w.reduce((n, q) => n + q.load, 0) / 1000; c.shadowColor = 'rgba(0,0,0,.6)'; c.shadowBlur = 4; c.fillStyle = '#f3efe6'; font(600, 14); c.fillText(load.toFixed(load < 10 ? 1 : 0), tx, y - 7); c.fillStyle = '#d2cfc6'; font(500, 13); c.fillText(w.some(q => q.flat) ? 'flat' : `${Math.round(Math.max(...w.map(q => q.treadTemp)))}°`, tx, y + 8); c.shadowBlur = 0;
      }
    });
    c.fillStyle = '#d2cfc6'; font(500, 12); c.fillText('kN', axles[0]?.length === 1 ? 98 : 84, 8);
  }
  private drawPedals(v: Vehicle): void {
    const { c } = this.pedal; c.clearRect(0, 0, 190, 128); const bar = (x: number, f: number, col: string, n: string) => { c.fillStyle = 'rgba(12,14,17,.55)'; c.beginPath(); c.roundRect(x, 14, 13, 92, 4); c.fill(); c.fillStyle = col; c.beginPath(); c.roundRect(x, 14 + 92 * (1 - f), 13, 92 * f, 4); c.fill(); c.fillStyle = '#d2cfc6'; c.font = '500 12px "Barlow Condensed", sans-serif'; c.textAlign = 'center'; c.fillText(n, x + 6.5, 121); };
    if (v.info.gearbox === 'manual') bar(4, 1 - v.clutch, '#b9b6ad', 'clu'); bar(26, v.brake, '#ff5a2a', 'brk'); bar(48, v.throttle, '#f3efe6', 'thr');
    const X = 132, Y = 60, R = 46; c.fillStyle = 'rgba(12,14,17,.55)'; c.beginPath(); c.arc(X, Y, R + 4, 0, 7); c.fill(); c.strokeStyle = 'rgba(243,239,230,.28)'; c.lineWidth = 1; for (const r of [0.5, 1]) { c.beginPath(); c.arc(X, Y, (R * r) / 1.2, 0, 7); c.stroke(); } c.beginPath(); c.moveTo(X - R, Y); c.lineTo(X + R, Y); c.moveTo(X, Y - R); c.lineTo(X, Y + R); c.stroke();
    // The dot moves the way your body does.
    let gx = this.g.y / 1.2, gy = this.g.x / 1.2; const l = Math.hypot(gx, gy); if (l > 1) { gx /= l; gy /= l; } c.fillStyle = '#ff5a2a'; c.beginPath(); c.arc(X + gx * R, Y + gy * R, 6, 0, 7); c.fill(); c.fillStyle = '#d2cfc6'; c.textAlign = 'center'; c.fillText(`${Math.hypot(this.g.x, this.g.y).toFixed(2)} g`, X, 121);
  }
}
