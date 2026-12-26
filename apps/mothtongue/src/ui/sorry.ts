// For when there is nothing to draw with, or whatever there was has given out. It is the only thing in the whole of the
// game that is said by nobody in particular.

import { LINEN, tape, weave } from './sewn.ts';

/** Says so, on a strip of cloth in the middle of the page, over whatever is there. `again` is what happens if somebody presses it. */
export function sorry(lines: string[], again: (() => void) | null = null): void {
  const el = document.createElement(again ? 'button' : 'div');
  const all = document.createElement('div');
  const wide = Math.min(innerWidth * 0.9, 640);
  // As big as it can be and still go on one strip.
  let size = 22;
  let cloth = tape(lines, { size, fray: 6 }, Math.min(2, devicePixelRatio), 7);
  while (parseFloat(cloth.style.width) > wide && size > 11) cloth = tape(lines, { size: --size, fray: 6 }, Math.min(2, devicePixelRatio), 7);
  all.style.cssText = `position:fixed;inset:0;z-index:99;display:grid;place-items:center;background:#cfc5aa url(${weave(LINEN, 4, 2).toDataURL()})`;
  el.style.cssText = 'border:0;padding:12px;background:none;cursor:inherit;outline:3px dashed #a8781f;outline-offset:2px';
  el.setAttribute('aria-label', lines.join(' '));
  if (!again) el.setAttribute('role', 'alert');
  el.append(cloth);
  all.append(el);
  document.body.append(all);
  if (!again) return;
  el.addEventListener('click', again);
  el.focus();
}
