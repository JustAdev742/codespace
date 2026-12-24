// The dark, before anybody has lit anything. There is a heap of coals in it, and they are breathing. It goes on doing
// that by itself, whatever else is being made behind it.

import { fbm3, noise3 } from '../sim/noise.ts';
import { clamp, smooth } from '../sim/vec.ts';

const W = 460;
const H = 250;

const CSS = `
.hearth { position: absolute; inset: 0; z-index: 2; background: #060507; opacity: 0; display: none; pointer-events: none; overflow: hidden; }
.hearth canvas, .hearth i { position: absolute; left: 50%; }
.hearth canvas { width: calc(var(--h) * 46); top: calc(var(--h) * 60); transform: translate(-50%, -50%); }
.hearth .glow { width: calc(var(--h) * 150); height: calc(var(--h) * 110); top: calc(var(--h) * 60); margin-left: calc(var(--h) * -75); margin-top: calc(var(--h) * -55); background: radial-gradient(closest-side, rgba(150,44,14,.36), rgba(96,24,14,.16) 42%, rgba(30,10,14,.05) 72%, transparent); animation: breathe 4.3s ease-in-out infinite; }
.hearth .hot { animation: breathe 4.3s ease-in-out infinite; }
.hearth.roar .hot { animation: roar 1.13s ease-in-out infinite; }
.hearth.roar .glow { animation: roar 1.13s ease-in-out infinite; transform: scale(1.35); }
.hearth .spark { width: 3px; height: 3px; border-radius: 40% 60% 50% 50%; background: #ff9a3e; opacity: 0; top: calc(var(--h) * 57); }
.hearth.roar .spark { animation: spark 2.4s ease-out infinite; }
@keyframes breathe { 0%, 100% { opacity: .28 } 46% { opacity: .82 } 61% { opacity: .7 } }
@keyframes roar { 0%, 100% { opacity: .82 } 22% { opacity: 1 } 47% { opacity: .74 } 68% { opacity: .96 } }
@keyframes spark { 0% { opacity: 0; transform: translate(0, 0) } 8% { opacity: 1 } 70% { opacity: .55 } 100% { opacity: 0; transform: translate(var(--dx), var(--dy)) } }
@media (prefers-reduced-motion: reduce) { .hearth .hot, .hearth .glow { animation: none; opacity: .7 } .hearth .spark { display: none } }
`;

/** A heap of them: where each is cold, and, if it is `hot`, what can be seen between. */
function coals(hot: boolean): HTMLCanvasElement {
  const c = document.createElement('canvas');
  c.width = W;
  c.height = H;
  const g = c.getContext('2d') as CanvasRenderingContext2D;
  const to = g.createImageData(W, H);
  const lumps = Array.from({ length: 38 }, (_, i) => {
    const a = noise3(i * 1.7, 3.1, 0.4) * 3.4 + i * 2.39996;
    const r = Math.sqrt((i + 0.5) / 38);
    return { x: W / 2 + Math.cos(a) * r * W * 0.4, y: H * 0.56 + Math.sin(a) * r * H * 0.33, k: noise3(i, 9, 2) };
  });
  for (let y = 0; y < H; y++)
    for (let x = 0; x < W; x++) {
      const [bx, by] = [x + 13 * fbm3(x * 0.03, y * 0.03, 1), y + 13 * fbm3(x * 0.03, y * 0.03, 7)];
      let [one, two, own] = [1e9, 1e9, 0];
      for (const l of lumps) {
        const d = Math.hypot(bx - l.x, (by - l.y) * 1.5);
        if (d < one) [two, one, own] = [one, d, l.k];
        else if (d < two) two = d;
      }
      const crack = two - one;
      const out = Math.hypot((bx - W / 2) / (W * 0.45), (by - H * 0.56) / (H * 0.38));
      const heap = smooth((1.02 - out) / 0.16);
      const grit = fbm3(x * 0.11, y * 0.11, 4);
      const i = (y * W + x) * 4;
      if (hot) {
        // It is hottest in the middle of the heap, and in the cracks.
        const heat = clamp((1.15 - out) * (Math.exp(-crack * 0.16) * 1.25 + 0.16 * smooth(0.5 - own * 1.6) + 0.12 * grit), 0, 1);
        to.data[i] = 255 * Math.min(1, heat * 1.75);
        to.data[i + 1] = 255 * clamp(heat * 1.05 - 0.13, 0, 0.72);
        to.data[i + 2] = 255 * clamp(heat * 0.5 - 0.22, 0, 0.3);
        to.data[i + 3] = 255 * heap * smooth(heat * 1.9);
      } else {
        const lit = clamp(0.07 + 0.09 * smooth(crack / 18) + 0.075 * grit + 0.1 * clamp(own, 0, 1), 0, 1) * (0.55 + 0.45 * smooth((H * 0.7 - y) / 90));
        to.data[i] = 255 * lit * 1.05;
        to.data[i + 1] = 255 * lit * 0.86;
        to.data[i + 2] = 255 * lit * 0.82;
        to.data[i + 3] = 255 * heap;
      }
    }
  g.putImageData(to, 0, 0);
  return c;
}

export class Hearth {
  readonly el = document.createElement('div');
  private on = false;
  /** Nobody could see anything behind it. */
  shut = false;

  /** `roar` is with the door open and somebody at the bellows. */
  light(roar = false): void {
    const { el } = this;
    if (!el.childElementCount) {
      const css = document.createElement('style');
      css.textContent = CSS;
      const glow = document.createElement('i');
      glow.className = 'glow';
      const hot = coals(true);
      hot.className = 'hot';
      const sparks = Array.from({ length: 16 }, (_, i) => {
        const s = document.createElement('i');
        s.className = 'spark';
        const n = (k: number): number => noise3(i * 3.3, k, 1.5);
        s.style.cssText = `margin-left:${n(1) * 190}px;animation-delay:${(-i * 0.41) % 2.4}s;animation-duration:${2 + n(4) * 0.8}s;--dx:${n(2) * 170}px;--dy:calc(var(--h) * ${-34 + n(3) * 22})`;
        return s;
      });
      el.append(css, glow, coals(false), hot, ...sparks);
      el.setAttribute('aria-hidden', 'true');
    }
    el.className = `hearth${roar ? ' roar' : ''}`;
    el.style.transition = this.on ? 'opacity .9s ease' : 'none';
    el.style.display = 'block';
    if (!this.on && roar) {
      el.style.opacity = '0';
      void el.offsetWidth;
      el.style.transition = 'opacity .8s ease';
    }
    el.style.opacity = '1';
    this.on = true;
    setTimeout(() => (this.shut = this.on), roar ? 900 : 0);
  }

  out(secs = 1.4): void {
    if (!this.on) return;
    this.on = this.shut = false;
    this.el.style.transition = `opacity ${secs}s ease-in`;
    this.el.style.opacity = '0';
    setTimeout(() => !this.on && (this.el.style.display = 'none'), secs * 1000 + 60);
  }
}
