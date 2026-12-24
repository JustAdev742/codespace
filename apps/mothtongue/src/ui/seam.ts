// Where one half of the picture has been sewn to the other: a strip of linen, folded over, with a line of running
// stitch down the middle of it. It is sewn on from the top when somebody sits down, and pulled out again when they go.

import { clamp } from '../sim/vec.ts';
import { onTurn, page } from './page.ts';
import { LINEN, seeded, weave } from './sewn.ts';

/** From the top to the bottom, in seconds; and off again. */
const SEWN = 0.55;
const PULLED = 0.28;

export class Seam {
  readonly el = document.createElement('div');
  private readonly strip = document.createElement('div');
  private readonly needle: HTMLCanvasElement;
  private on = 0;
  private wide = 0;

  constructor() {
    this.el.setAttribute('aria-hidden', 'true');
    this.el.style.cssText = 'position:absolute;top:0;left:50%;height:100%;width:0;z-index:1;pointer-events:none;display:none';
    this.strip.style.cssText = 'position:absolute;top:0;height:100%;transform:translateX(-50%);filter:drop-shadow(0 0 5px rgba(0,0,0,.55))';
    this.needle = needle();
    this.el.append(this.strip, this.needle);
    onTurn(() => (this.wide = 0));
  }

  update(dt: number, on: boolean): void {
    this.on = clamp(this.on + (on ? dt / SEWN : -dt / PULLED), 0, 1);
    const show = this.on > 0 ? 'block' : 'none';
    if (this.el.style.display !== show) this.el.style.display = show;
    if (this.on <= 0) return;
    const wide = Math.round(clamp(page.h * 0.017, 9, 20));
    if (wide !== this.wide) {
      this.wide = wide;
      this.strip.replaceChildren(this.sew(wide));
    }
    const k = 1 - (1 - this.on) ** 2;
    this.strip.style.clipPath = this.on < 1 ? `inset(0 -12px ${((1 - k) * 100).toFixed(2)}% -12px)` : 'none';
    this.needle.style.opacity = this.on < 1 ? '1' : '0';
    this.needle.style.transform = `translate(-50%, ${(k * page.h - 6).toFixed(1)}px) rotate(${(9 * Math.sin(k * 60)).toFixed(1)}deg)`;
  }

  private sew(wide: number): HTMLCanvasElement {
    const px = Math.min(2, devicePixelRatio);
    const c = document.createElement('canvas');
    const [w, h] = [wide + 6, page.h];
    c.width = Math.ceil(w * px);
    c.height = Math.ceil(h * px);
    c.style.cssText = `display:block;width:${w}px;height:${h}px`;
    const g = c.getContext('2d') as CanvasRenderingContext2D;
    g.scale(px, px);
    // Nobody has ever cut a strip of linen straight.
    const edge = (side: number, y: number): number => w / 2 + side * (wide / 2 + 0.9 * Math.sin(y * 0.031 + side) + 0.7 * Math.sin(y * 0.083 + side * 2));
    g.beginPath();
    for (let y = 0; y <= h + 4; y += 4) g.lineTo(edge(-1, y), y);
    for (let y = h + 4; y >= 0; y -= 4) g.lineTo(edge(1, y), y);
    g.closePath();
    const cloth = g.createPattern(weave(LINEN, 2.4, 11), 'repeat') as CanvasPattern;
    g.save();
    g.clip();
    g.fillStyle = cloth;
    g.fillRect(0, 0, w, h);
    // Folded under on both sides, and pulled down into the middle by the thread.
    for (const [x0, x1, a, b] of [[0, w * 0.34, 0.42, 0], [w, w * 0.66, 0.5, 0]] as const) {
      const f = g.createLinearGradient(x0, 0, x1, 0);
      f.addColorStop(0, `rgba(58,40,22,${a})`);
      f.addColorStop(1, `rgba(58,40,22,${b})`);
      g.fillStyle = f;
      g.fillRect(0, 0, w, h);
    }
    g.restore();
    // One loose end, here and there.
    g.lineCap = 'round';
    for (let y = 9; y < h; y += 7 + 23 * seeded(y)) {
      const side = seeded(y + 3) > 0.5 ? 1 : -1;
      g.strokeStyle = 'rgba(214,199,163,.8)';
      g.lineWidth = 0.8;
      g.beginPath();
      g.moveTo(edge(side, y), y);
      g.quadraticCurveTo(edge(side, y) + side * 2, y + 1, edge(side, y) + side * (1 + 2.4 * seeded(y + 7)), y + 3 + 3 * seeded(y + 9));
      g.stroke();
    }
    const [long, gap] = [wide * 0.92, wide * 0.72];
    for (let y = gap * 0.6, n = 0; y < h; y += long + gap, n++) {
      const lean = 0.9 * (seeded(n + 40) - 0.5);
      const one = long * (0.9 + 0.2 * seeded(n));
      for (const [d, t, style] of [[1.2, wide * 0.3, 'rgba(40,20,10,.42)'], [0, wide * 0.26, '#8c2119'], [-0.5, wide * 0.085, '#d4614c']] as const) {
        g.strokeStyle = style;
        g.lineWidth = t;
        g.beginPath();
        g.moveTo(w / 2 - lean + d * 0.5, y + d);
        g.lineTo(w / 2 + lean + d * 0.5, y + one + d);
        g.stroke();
      }
    }
    return c;
  }
}

/** On its way down. */
function needle(): HTMLCanvasElement {
  const px = Math.min(2, devicePixelRatio);
  const c = document.createElement('canvas');
  c.width = 12 * px;
  c.height = 58 * px;
  c.style.cssText = 'position:absolute;top:0;left:0;width:12px;height:58px;transform-origin:50% 0';
  const g = c.getContext('2d') as CanvasRenderingContext2D;
  g.scale(px, px);
  const f = g.createLinearGradient(3, 0, 9, 0);
  f.addColorStop(0, '#5d6068');
  f.addColorStop(0.45, '#eef0ee');
  f.addColorStop(1, '#6d7078');
  g.fillStyle = f;
  g.beginPath();
  g.moveTo(6, 58);
  g.quadraticCurveTo(8.6, 24, 8.4, 4);
  g.quadraticCurveTo(6, -1, 3.6, 4);
  g.quadraticCurveTo(3.4, 24, 6, 58);
  g.fill();
  g.strokeStyle = '#2a1a10';
  g.lineWidth = 1.1;
  g.beginPath();
  g.moveTo(6, 5);
  g.lineTo(6, 11);
  g.stroke();
  return c;
}
