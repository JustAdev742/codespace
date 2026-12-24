// The page that says which button does what.

import type { Patch } from '../input/glass.ts';
import { capSize } from './menu.ts';
import { page } from './page.ts';
import { button, patch } from './patches.ts';
import { INK, RED, sew, tape, wideOf } from './sewn.ts';

/** What each thing is, on the keys, on a gamepad, and on the end of the keyboard that nobody is using. */
const ROWS: readonly (readonly [string, string, string, string])[] = [
  ['Walk', 'W A S D', 'left stick', 'arrow keys'],
  ['Look about', 'mouse, or arrow keys', 'right stick', ''],
  ['Jump, and climb', 'Space', 'A', '/'],
  ['Throw yourself aside', 'Shift', 'B', ','],
  ['Swing the Tongue', 'left button, or J', 'X', '.'],
  ['Ring the Tongue', 'E', 'Y, or right trigger', 'Enter'],
  ['See what they see', 'hold right button, or Q', 'hold left trigger', 'hold M'],
  ['Stop a while', 'Esc', 'Start', 'Esc'],
];
/** For as long as there is nobody else. */
const FRIEND = ['A friend, by any fire', 'Enter', 'Start, on another one', ''] as const;
const HEADS = ['', 'keys and mouse', 'gamepad', 'the other end of it'] as const;

/** `two` is whether anybody is sitting there; and `half`, whether all they have is the other end of the keyboard. */
export function handsCard(two = false, half = false): HTMLElement {
  const size = capSize() * (half ? 0.64 : 0.72);
  const gap = size * 2.1;
  const lines = two ? ROWS : [...ROWS, FRIEND];
  // Whoever has the end of the keyboard hasn't got a gamepad.
  const third = half ? 3 : 2;
  const col = ([0, 1, third] as const).map((i) => Math.max(...lines.map((r) => wideOf(r[i], size)), wideOf(HEADS[i], size)));
  const row = size * (two ? 2.15 : 2);
  const w = (col[0] as number) + (col[1] as number) + (col[2] as number) + gap * 2;
  const c = tape(Array.from({ length: lines.length + 1 }, () => ''), { size, min: w, padX: size * 2, padY: size * 1.3 + (row - size * 1.62) * (lines.length / 2) }, Math.min(2, devicePixelRatio), 17);
  const g = c.getContext('2d') as CanvasRenderingContext2D;
  const x0 = size * 2;
  const x1 = x0 + (col[0] as number) + gap;
  const x2 = x1 + (col[1] as number) + gap;
  const y0 = size * 2.3;
  sew(g, `*${HEADS[1]}*`, x1, y0, size, INK, 3);
  sew(g, `*${HEADS[third]}*`, x2, y0, size, INK, 4);
  lines.forEach((r, i) => {
    const y = y0 + row * (i + 1);
    sew(g, r[0], x0, y, size, INK, 10 + i);
    sew(g, r[1], x1, y, size, INK, 30 + i);
    sew(g, r[third], x2, y, size, INK, 50 + i);
  });
  const f = document.createElement('figure');
  f.style.cssText = 'margin:0 0 calc(var(--h) * 2.4)';
  const cap = document.createElement('figcaption');
  cap.className = 'sr';
  cap.textContent = lines.map((r) => `${r[0]}: ${r[1]}; ${half ? 'on the other end of the keyboard' : 'on a gamepad'}, ${r[third] || 'nothing'}.`).join(' ');
  f.append(c, cap);
  return f;
}

const FINGERS: readonly (readonly [Patch | 'walk' | 'look', string, string])[] = [
  ['walk', 'Walk', 'left thumb, anywhere'],
  ['ring', 'Ring the Tongue', 'then stand still'],
  ['look', 'Look about', 'right thumb, anywhere'],
  ['strike', 'Swing the Tongue', ''],
  ['glimpse', 'See what they see', 'hold it down'],
  ['jump', 'Jump, and climb', ''],
  ['pause', 'Stop a while', ''],
  ['dodge', 'Throw yourself aside', ''],
];

/** A thumb's worth of yarn, with a head on each end: this way, or that way. */
function slide(g: CanvasRenderingContext2D, r: number): void {
  g.lineCap = g.lineJoin = 'round';
  for (const [d, w, style] of [[1.4, 5, 'rgba(30,18,8,0.35)'], [0, 4.4, RED.color], [-0.6, 1.5, RED.shine]] as const) {
    g.strokeStyle = style;
    g.lineWidth = (w * r) / 22;
    g.beginPath();
    g.moveTo(-r * 0.86, d);
    g.quadraticCurveTo(0, -r * 0.34 + d, r * 0.86, d);
    for (const s of [-1, 1]) {
      g.moveTo(s * r * 0.5, -r * 0.46 + d);
      g.lineTo(s * r * 0.92, d);
      g.lineTo(s * r * 0.42, r * 0.28 + d);
    }
    g.stroke();
  }
}

/** The same page for somebody holding a pane of glass: the patches themselves, and what each is for. */
export function glassCard(): HTMLElement {
  const size = Math.min(capSize() * 0.8, page.w / 58);
  const small = size * 0.82;
  const row = Math.min(size * 4.6, (page.h * 0.94 - capSize() * 5) / 4.5);
  const r = row * 0.41;
  const gap = r * 2 + size * 1.1;
  const col = [0, 1].map((i) => Math.max(...FINGERS.filter((_, j) => j % 2 === i).map(([, a, b]) => Math.max(wideOf(a, size), wideOf(b, small)))));
  const [w0, w1] = col as [number, number];
  const pad = size * 1.6;
  const w = w0 + w1 + gap * 2 + size * 2.4;
  const high = row * 4 + size * 1.2;
  const px = Math.min(3, devicePixelRatio);
  const c = tape([''], { size, min: w, padX: pad, padY: (high - size * 1.12) / 2 }, px, 23);
  const g = c.getContext('2d') as CanvasRenderingContext2D;
  FINGERS.forEach(([what, name, how], i) => {
    const x = pad + (i % 2 ? w0 + gap + size * 2.4 : 0);
    const y = size * 0.6 + row * (Math.floor(i / 2) + 0.5);
    g.save();
    g.translate(x + r, y);
    if (what === 'look') slide(g, r);
    else {
      const pic = what === 'walk' ? button(r * 0.86, px) : patch(what, r, px);
      const wide = parseFloat(pic.style.width);
      g.drawImage(pic, -wide / 2, -wide / 2, wide, wide);
    }
    g.restore();
    sew(g, name, x + gap, y + (how ? -size * 0.1 : size * 0.5), size, INK, 10 + i);
    if (how) sew(g, how, x + gap, y + size * 1.5, small, RED, 40 + i);
  });
  const f = document.createElement('figure');
  f.style.cssText = 'margin:0 0 calc(var(--h) * 1.6)';
  const cap = document.createElement('figcaption');
  cap.className = 'sr';
  cap.textContent = FINGERS.map(([, name, how]) => `${name}${how ? `: ${how}` : ''}.`).join(' ');
  f.append(c, cap);
  return f;
}
