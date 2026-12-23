// Writing in thread, and the plain cloth it is sewn on.

import { glyph, setLine, type Pt } from './font.ts';

export interface Thread {
  /** The colour of the thread, and of the thread for words that are leant on. */
  color: string;
  hot: string;
  /** Where it catches the light. */
  shine: string;
  hotShine: string;
  /** How thick, for a capital 14 high. */
  weight: number;
}

export const INK: Thread = { color: '#1c2442', hot: '#8c2119', shine: '#56679f', hotShine: '#d4614c', weight: 2.05 };
export const PALE: Thread = { color: '#d9c99f', hot: '#e8b54a', shine: '#fff3cf', hotShine: '#ffe39a', weight: 2.05 };
export const RED: Thread = { color: '#8c2119', hot: '#1c2442', shine: '#d4614c', hotShine: '#56679f', weight: 2.5 };

const seeded = (n: number): number => {
  const s = Math.sin(n * 127.1 + 311.7) * 43758.5453;
  return s - Math.floor(s);
};

/** Walks along a line, dropping a mark every so often. */
function along(p: Pt[], every: number, offset: number, f: (x: number, y: number, dx: number, dy: number) => void): void {
  let left = offset;
  for (let i = 1; i < p.length; i++) {
    const a = p[i - 1] as Pt;
    const b = p[i] as Pt;
    const l = Math.hypot(b[0] - a[0], b[1] - a[1]);
    if (l < 1e-6) continue;
    let d = left;
    while (d <= l) {
      f(a[0] + ((b[0] - a[0]) * d) / l, a[1] + ((b[1] - a[1]) * d) / l, (b[0] - a[0]) / l, (b[1] - a[1]) / l);
      d += every;
    }
    left = d - l;
  }
}

/** Sews one line of writing with its baseline at (x, y). `size` is the height of a capital in pixels. */
export function sew(c: CanvasRenderingContext2D, text: string, x: number, y: number, size: number, t: Thread = INK, seed = 1): number {
  const k = size / 14;
  const set = setLine(text);
  const w = Math.max(1.25, t.weight * k);
  c.save();
  c.lineCap = 'round';
  c.lineJoin = 'round';
  const lines: { p: Pt[]; hot: boolean; n: number }[] = [];
  set.glyphs.forEach((g, i) => {
    // Nobody's hand is perfectly steady.
    const up = (seeded(seed + i * 3) - 0.5) * 0.45;
    const lean = (seeded(seed + i * 7) - 0.5) * 0.035;
    glyph(g.ch).strokes.forEach((s, j) => lines.push({ p: s.map(([a, b]): Pt => [x + (g.x + a + b * lean) * k, y - (b + up) * k]), hot: g.hot, n: i * 5 + j }));
  });
  const run = (dx: number, dy: number, width: number, style: (hot: boolean) => string): void => {
    c.lineWidth = width;
    for (const hot of [false, true]) {
      c.strokeStyle = style(hot);
      c.beginPath();
      for (const l of lines) {
        if (l.hot !== hot) continue;
        l.p.forEach(([a, b], i) => (i ? c.lineTo(a + dx, b + dy) : c.moveTo(a + dx, b + dy)));
      }
      c.stroke();
    }
  };
  // It sits on the cloth, so it has a shadow; it is round, so it has a light side; and every so often it goes through.
  run(w * 0.3, w * 0.42, w * 1.05, () => 'rgba(30,18,8,0.34)');
  run(0, 0, w, (hot) => (hot ? t.hot : t.color));
  c.globalAlpha = 0.8;
  run(-w * 0.14, -w * 0.18, w * 0.3, (hot) => (hot ? t.hotShine : t.shine));
  c.globalAlpha = 1;
  const gap = Math.max(4.6, w * 2.5);
  c.lineCap = 'butt';
  c.lineWidth = Math.max(0.7, w * 0.26);
  c.strokeStyle = 'rgba(12,8,14,0.6)';
  c.beginPath();
  for (const l of lines)
    along(l.p, gap, gap * (0.45 + 0.5 * seeded(seed + l.n)), (a, b, dx, dy) => {
      const s = w * 0.56;
      c.moveTo(a - dy * s + dx * s * 0.5, b + dx * s + dy * s * 0.5);
      c.lineTo(a + dy * s - dx * s * 0.5, b - dx * s - dy * s * 0.5);
    });
  c.stroke();
  c.restore();
  return set.width * k;
}

export const wideOf = (text: string, size: number): number => (setLine(text).width * size) / 14;

const cloths = new Map<string, HTMLCanvasElement>();

/** A repeating square of plain weave. */
export function weave(base: [number, number, number], pitch: number, seed = 3): HTMLCanvasElement {
  const key = `${base.join()}/${pitch}/${seed}`;
  let c = cloths.get(key);
  if (c) return c;
  const n = 48;
  const size = Math.round(n * pitch);
  c = document.createElement('canvas');
  c.width = c.height = size;
  const g = c.getContext('2d') as CanvasRenderingContext2D;
  const img = g.createImageData(size, size);
  const slub = (i: number, k: number): number => 0.5 + 0.5 * seeded(seed + k * 17 + (i % n) * 1.7);
  for (let y = 0; y < size; y++)
    for (let x = 0; x < size; x++) {
      const i = Math.floor(x / pitch);
      const j = Math.floor(y / pitch);
      const u = x / pitch - i - 0.5;
      const v = y / pitch - j - 0.5;
      // Over, under, over, under.
      const warp = (i + j) % 2 === 0;
      const across = warp ? u : v;
      const down = warp ? v : u;
      const round = Math.sqrt(Math.max(0, 1 - 3.5 * across * across)) * (0.72 + 0.28 * Math.cos(down * 2.6));
      const tone = warp ? slub(i, 1) : slub(j, 2);
      const l = 0.6 + 0.36 * round + 0.13 * (tone - 0.5) + 0.035 * (seeded(x * 3.1 + y * 7.7) - 0.5);
      for (let q = 0; q < 3; q++) img.data[(y * size + x) * 4 + q] = Math.max(0, Math.min(255, (base[q] as number) * l));
      img.data[(y * size + x) * 4 + 3] = 255;
    }
  g.putImageData(img, 0, 0);
  cloths.set(key, c);
  return c;
}

export const LINEN: [number, number, number] = [232, 218, 186];
export const INDIGO: [number, number, number] = [44, 54, 98];

export interface TapeStyle {
  size: number;
  thread?: Thread;
  cloth?: [number, number, number];
  padX?: number;
  padY?: number;
  /** Extra space down the left, for something sewn on beside the words. */
  left?: number;
  /** Draws in the space on the left. */
  mark?: (c: CanvasRenderingContext2D, h: number) => void;
  fray?: number;
  min?: number;
  align?: 'left' | 'middle';
}

/** Writing on a strip of cloth, torn off the roll at both ends. */
export function tape(lines: string[], o: TapeStyle, scale: number, seed: number): HTMLCanvasElement {
  const size = o.size;
  const padX = o.padX ?? size * 0.95;
  const padY = o.padY ?? size * 0.62;
  const left = o.left ?? 0;
  const fray = o.fray ?? size * 0.42;
  const widest = Math.max(o.min ?? 0, ...lines.map((l) => wideOf(l, size)));
  const row = size * 1.62;
  const w = Math.ceil(widest + padX * 2 + left);
  const h = Math.ceil(size + row * (lines.length - 1) + padY * 2 + size * 0.12);
  const out = 4;
  const el = document.createElement('canvas');
  el.width = Math.ceil((w + (fray + out) * 2) * scale);
  el.height = Math.ceil((h + out * 2 + 4) * scale);
  el.style.width = `${el.width / scale}px`;
  el.style.height = `${el.height / scale}px`;
  const c = el.getContext('2d') as CanvasRenderingContext2D;
  c.scale(scale, scale);
  c.translate(fray + out, out);

  // The edge wanders a little, as it does when cloth is torn along the thread.
  const edge = new Path2D();
  const n = Math.max(6, Math.round(w / 26));
  const wander = (i: number, k: number): number => (seeded(seed + i * 1.9 + k) - 0.5) * 1.5;
  for (let i = 0; i <= n; i++) edge.lineTo((i / n) * w, wander(i, 0) + 0.6);
  for (let i = n; i >= 0; i--) edge.lineTo((i / n) * w, h + wander(i, 40) - 0.6);
  edge.closePath();
  c.save();
  c.shadowColor = 'rgba(4,4,14,0.62)';
  c.shadowBlur = 5 * scale;
  c.shadowOffsetY = 2.2 * scale;
  c.fillStyle = '#b9aa88';
  c.fill(edge);
  c.restore();

  // Loose ends.
  const cloth = o.cloth ?? LINEN;
  const shade = (k: number): string => `rgb(${cloth.map((v) => Math.round(v * k)).join(',')})`;
  c.lineCap = 'round';
  for (const s of [0, 1])
    for (let i = 0; i < h / 1.75; i++) {
      const y = 1 + i * 1.75;
      const l = fray * (0.25 + 0.95 * seeded(seed + i * 5 + s * 91) ** 1.6);
      const bend = (seeded(seed + i * 11 + s) - 0.5) * 3.4;
      c.strokeStyle = shade(0.62 + 0.36 * seeded(seed + i * 3 + s * 7));
      c.lineWidth = 0.95;
      c.beginPath();
      c.moveTo(s ? w - 1 : 1, y);
      c.quadraticCurveTo(s ? w + l * 0.6 : -l * 0.6, y, s ? w + l : -l, y + bend);
      c.stroke();
    }

  c.save();
  c.clip(edge);
  const pat = c.createPattern(weave(cloth, 2.6 * scale), 'repeat') as CanvasPattern;
  pat.setTransform(new DOMMatrix().translate(seeded(seed) * 90, seeded(seed + 1) * 90).scale(1 / scale));
  c.fillStyle = pat;
  c.fillRect(0, 0, w, h);
  // Rumpled: it has been on a roll.
  const g = c.createLinearGradient(0, 0, w, h * 1.5);
  for (let i = 0; i <= 5; i++) g.addColorStop(i / 5, seeded(seed + i * 13) > 0.5 ? `rgba(255,246,222,${0.05 + 0.12 * seeded(seed + i)})` : `rgba(48,30,16,${0.03 + 0.1 * seeded(seed + i)})`);
  c.fillStyle = g;
  c.fillRect(0, 0, w, h);
  const e = c.createLinearGradient(0, 0, 0, h);
  e.addColorStop(0, 'rgba(255,248,226,0.3)');
  e.addColorStop(0.12, 'rgba(255,248,226,0)');
  e.addColorStop(0.82, 'rgba(50,30,16,0)');
  e.addColorStop(1, 'rgba(50,30,16,0.3)');
  c.fillStyle = e;
  c.fillRect(0, 0, w, h);
  c.restore();

  if (o.mark) {
    c.save();
    c.translate(padX * 0.8, 0);
    o.mark(c, h);
    c.restore();
  }
  lines.forEach((l, i) => {
    const free = widest - wideOf(l, size);
    sew(c, l, padX + left + (o.align === 'left' ? 0 : free / 2), padY + size + i * row, size, o.thread ?? INK, seed + i * 31);
  });
  return el;
}

/** Writing with nothing under it, to be laid straight on a cloth that is already there. */
export function bare(rows: readonly { text: string; size: number; thread: Thread }[], scale: number, seed: number): HTMLCanvasElement {
  const wide = Math.max(1, ...rows.map((r) => wideOf(r.text, r.size))) + 8;
  const high = rows.reduce((h, r) => h + r.size * 1.62, 0) + 6;
  const el = document.createElement('canvas');
  el.width = Math.ceil(wide * scale);
  el.height = Math.ceil(high * scale);
  el.style.width = `${el.width / scale}px`;
  el.style.height = `${el.height / scale}px`;
  const c = el.getContext('2d') as CanvasRenderingContext2D;
  c.scale(scale, scale);
  let y = 0;
  rows.forEach((r, i) => {
    sew(c, r.text, (wide - wideOf(r.text, r.size)) / 2, y + r.size * 1.2, r.size, r.thread, seed + i * 13);
    y += r.size * 1.62;
  });
  return el;
}
