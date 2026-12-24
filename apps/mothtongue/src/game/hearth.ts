// The dark, before anybody has lit anything. There is a forge in it that has nearly gone out, and it is breathing. It
// goes on doing that by itself, whatever else is being made behind it.

import { noise3 } from '../sim/noise.ts';
import { fingers, page } from '../ui/page.ts';
import { SILL, SPREAD, forge, lick } from './forge.ts';

/** How high it is, in hundredths of the page, and how far down the middle of it is. */
const HIGH = 98;
const DOWN = 45;
/** Where the top of the coals is. */
const COALS = DOWN - ((SILL + 0.2) * HIGH) / 2;

const CSS = `
.hearth { position: absolute; inset: 0; z-index: 2; background: #030304; opacity: 0; display: none; pointer-events: none; overflow: hidden; isolation: isolate; }
.hearth > * { position: absolute; left: 50%; }
.hearth .cold, .hearth .hot { width: calc(var(--h) * ${HIGH * SPREAD}); height: calc(var(--h) * ${HIGH}); top: calc(var(--h) * ${DOWN}); transform: translate(-50%, -50%); }
.hearth .hot { mix-blend-mode: screen; animation: breathe 4.6s ease-in-out infinite; }
.hearth.roar .hot { animation: roar 1.13s ease-in-out infinite; }
.hearth .fire { bottom: calc(var(--h) * ${100 - COALS - 5}); mix-blend-mode: screen; opacity: 0; transform-origin: 50% 100%; }
.hearth .fire canvas { display: block; height: 100%; transform-origin: 50% 100%; }
.hearth.roar .fire { opacity: 1; transition: opacity 1.1s ease .5s; }
.hearth.roar .fire canvas { animation: lick 1s ease-in-out infinite; }
.hearth .spark { width: calc(var(--h) * .42); height: calc(var(--h) * .42); border-radius: 40% 60% 50% 50%; background: #ffa64e; opacity: 0; top: calc(var(--h) * ${COALS}); }
.hearth.roar .spark { animation: spark 2.4s ease-out infinite; }
@keyframes breathe { 0%, 100% { opacity: .2 } 44% { opacity: .74 } 60% { opacity: .62 } }
@keyframes roar { 0%, 100% { opacity: .86 } 22% { opacity: 1 } 47% { opacity: .8 } 68% { opacity: .97 } }
@keyframes lick { 0%, 100% { transform: scale(1, .7) skewX(-6deg); opacity: .6 } 31% { transform: scale(.82, 1.08) skewX(4deg); opacity: 1 } 58% { transform: scale(1.08, .84) skewX(-2deg); opacity: .8 } 80% { transform: scale(.9, .98) skewX(6deg); opacity: .92 } }
@keyframes spark { 0% { opacity: 0; transform: translate(0, 0) } 8% { opacity: 1 } 70% { opacity: .55 } 100% { opacity: 0; transform: translate(var(--dx), var(--dy)) } }
@media (prefers-reduced-motion: reduce) { .hearth .hot, .hearth.roar .hot, .hearth.roar .fire canvas { animation: none; opacity: .7 } .hearth.roar .spark { display: none } }
`;

export class Hearth {
  readonly el = document.createElement('div');
  private on = false;
  /** Nobody could see anything behind it. */
  shut = false;

  /** `roar` is with somebody at the bellows. */
  light(roar = false): void {
    const { el } = this;
    if (!el.childElementCount) {
      const css = document.createElement('style');
      css.textContent = CSS;
      const { cold, hot } = forge(Math.round(Math.min(fingers() ? 400 : 560, page.h * 0.98)));
      cold.className = 'cold';
      hot.className = 'hot';
      const n = (i: number, k: number): number => noise3(i * 3.3, k, 1.5);
      // The big ones in the middle, and behind.
      const fires = Array.from({ length: 12 }, (_, i) => {
        const s = document.createElement('i');
        s.className = 'fire';
        const x = ((i * 5) % 12) / 5.5 - 1;
        const tall = (23 + 21 * (1 - Math.abs(x)) + 8 * n(i, 2)) * (i > 7 ? 0.66 : 1);
        const flame = lick(150, i + 1);
        flame.style.cssText = `animation-duration:${0.78 + 0.3 * Math.abs(n(i, 5)) + tall * 0.008}s;animation-delay:${-i * 0.37}s`;
        s.style.cssText = `height:calc(var(--h) * ${tall});width:calc(var(--h) * ${tall * 0.52});margin-left:calc(var(--h) * ${x * 18 - tall * 0.26});margin-bottom:calc(var(--h) * ${-7 * x * x - (i > 7 ? 5 : 0)})`;
        s.append(flame);
        return s;
      });
      const sparks = Array.from({ length: 18 }, (_, i) => {
        const s = document.createElement('i');
        s.className = 'spark';
        s.style.cssText = `margin-left:calc(var(--h) * ${n(i, 1) * 20});animation-delay:${(-i * 0.41) % 2.4}s;animation-duration:${2 + n(i, 4) * 0.8}s;--dx:calc(var(--h) * ${n(i, 2) * 22});--dy:calc(var(--h) * ${-38 + n(i, 3) * 22})`;
        return s;
      });
      el.append(css, cold, hot, ...fires, ...sparks);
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
