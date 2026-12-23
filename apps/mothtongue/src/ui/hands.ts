// The page that says which button does what.

import { INK, sew, tape, wideOf } from './sewn.ts';
import { capSize } from './menu.ts';

const ROWS: readonly (readonly [string, string, string])[] = [
  ['Walk', 'W A S D', 'left stick'],
  ['Look about', 'mouse, or arrow keys', 'right stick'],
  ['Jump, and climb', 'Space', 'A'],
  ['Throw yourself aside', 'Shift', 'B'],
  ['Swing the Tongue', 'left button, or J', 'X'],
  ['Ring the Tongue', 'E', 'Y, or right trigger'],
  ['See what they see', 'hold right button, or Q', 'hold left trigger'],
  ['Stop a while', 'Esc', 'Start'],
];

export function handsCard(): HTMLElement {
  const size = capSize() * 0.72;
  const gap = size * 2.1;
  const col = [0, 1, 2].map((i) => Math.max(...ROWS.map((r) => wideOf(r[i as 0 | 1 | 2], size)), i ? wideOf(i === 1 ? 'keys and mouse' : 'gamepad', size) : 0));
  const row = size * 2.15;
  const w = (col[0] as number) + (col[1] as number) + (col[2] as number) + gap * 2;
  const c = tape(Array.from({ length: ROWS.length + 1 }, () => ''), { size, min: w, padX: size * 2, padY: size * 1.3 + (row - size * 1.62) * (ROWS.length / 2) }, Math.min(2, devicePixelRatio), 17);
  const g = c.getContext('2d') as CanvasRenderingContext2D;
  const x0 = size * 2;
  const x1 = x0 + (col[0] as number) + gap;
  const x2 = x1 + (col[1] as number) + gap;
  const y0 = size * 2.3;
  sew(g, '*keys and mouse*', x1, y0, size, INK, 3);
  sew(g, '*gamepad*', x2, y0, size, INK, 4);
  ROWS.forEach((r, i) => {
    const y = y0 + row * (i + 1);
    sew(g, r[0], x0, y, size, INK, 10 + i);
    sew(g, r[1], x1, y, size, INK, 30 + i);
    sew(g, r[2], x2, y, size, INK, 50 + i);
  });
  const f = document.createElement('figure');
  f.style.cssText = 'margin:0 0 2.4vh';
  const cap = document.createElement('figcaption');
  cap.className = 'sr';
  cap.textContent = ROWS.map((r) => `${r[0]}: ${r[1]}; on a gamepad, ${r[2]}.`).join(' ');
  f.append(c, cap);
  return f;
}
