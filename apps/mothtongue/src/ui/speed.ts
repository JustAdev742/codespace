// How this machine is getting on, on a scrap of tape at the top, for anybody who wants to tell somebody:
// ?speed on the end of the address.

import type { Game } from '../game/game.ts';
import { lay } from './page.ts';
import { tape } from './sewn.ts';

export function speed(game: Game): void {
  const el = document.createElement('div');
  el.style.cssText = 'position:absolute;left:50%;top:2px;transform:translateX(-50%);z-index:9;pointer-events:none';
  lay(document.body).append(el);
  let from = performance.now();
  let was = from;
  let n = 0;
  let worst = 0;
  const go = (now: number): void => {
    n++;
    worst = Math.max(worst, now - was);
    was = now;
    if (now - from > 1000) {
      const { w, h, step, of } = game.sharpness;
      el.replaceChildren(tape([`${Math.round((n * 1000) / (now - from))} pictures a second, the slowest took ${Math.round(worst)}. ${w} by ${h}, step ${step + 1} of ${of}.`], { size: 13 }, Math.min(2, devicePixelRatio), 3));
      from = now;
      n = worst = 0;
    }
    requestAnimationFrame(go);
  };
  requestAnimationFrame(go);
}
