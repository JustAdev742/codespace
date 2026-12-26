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
  /** And whether whatever is leant on is any thicker than that. */
  fat?: boolean;
}

export const INK: Thread = { color: '#1c2442', hot: '#8c2119', shine: '#56679f', hotShine: '#d4614c', weight: 2.05 };
export const PALE: Thread = { color: '#d9c99f', hot: '#e8b54a', shine: '#fff3cf', hotShine: '#ffe39a', weight: 2.05 };
/** What is leant on in a line that is all red already is only sewn thicker. */
export const RED: Thread = { color: '#8c2119', hot: '#7a130d', shine: '#d4614c', hotShine: '#e0745a', weight: 2.5, fat: true };

export const seeded = (n: number): number => {
  const s = Math.sin(n * 127.1 + 311.7) * 43758.5453;
  return s - Math.floor(s);
};

/** Letters lean a little, and are a little narrower than they are drawn. */
const LEAN = 0.085;
const SLIM = 0.95;
/** Every thread lies at this angle, like the edge of a cut pen, so that a line is fat going down and fine going across. */
const NIB = 0.64;

/** Sews one line of writing with its baseline at (x, y), in satin stitch. `size` is the height of a capital in pixels. */
export function sew(c: CanvasRenderingContext2D, text: string, x: number, y: number, size: number, t: Thread = INK, seed = 1): number {
  const k = size / 14;
  const set = setLine(text);
  const long = t.weight * k * 1.28;
  const gap = Math.max(0.8, 0.5 * k);
  const fine = Math.max(1.15, gap * 1.45);
  const nx = (Math.cos(NIB) * long) / 2;
  const ny = (-Math.sin(NIB) * long) / 2;
  // Laid side by side across the line of the letter; no two quite the same colour.
  const threads: { x: number; y: number; hot: boolean; wide: number; tone: number }[] = [];
  set.glyphs.forEach((g, i) => {
    // Nobody's hand is perfectly steady.
    const up = (seeded(seed + i * 3) - 0.5) * 0.4;
    glyph(g.ch).strokes.forEach((s, j) => {
      const p = s.map(([a, b]): Pt => [x + ((g.x + a) * SLIM + b * LEAN) * k, y - (b + up) * k]);
      let left = 0;
      for (let q = 1; q < p.length; q++) {
        const [ax, ay] = p[q - 1] as Pt;
        const [bx, by] = p[q] as Pt;
        const l = Math.hypot(bx - ax, by - ay);
        if (l < 1e-6) continue;
        let d = left;
        for (; d <= l; d += gap) threads.push({ x: ax + ((bx - ax) * d) / l, y: ay + ((by - ay) * d) / l, hot: g.hot, wide: g.fat ? 1.24 : g.hot && t.fat ? 1.3 : 1, tone: seeded(seed + i * 5 + j * 3 + threads.length * 1.7) });
        left = d - l;
      }
    });
  });
  const lay = (dx: number, dy: number, width: number, style: string, which: (q: (typeof threads)[number]) => boolean, share = 1): void => {
    c.lineWidth = width;
    c.strokeStyle = style;
    c.beginPath();
    for (const q of threads) {
      if (!which(q)) continue;
      const w = share * q.wide;
      c.moveTo(q.x - nx * w + dx, q.y - ny * w + dy);
      c.lineTo(q.x + nx * w + dx, q.y + ny * w + dy);
    }
    c.stroke();
  };
  c.save();
  c.lineCap = 'round';
  // It stands up off the cloth, so it has a shadow; and it is thread, so it has a light side. In anything as
  // small as what people say, though, that is only dirt: from there what can be seen is the letters.
  const near = Math.min(1, Math.max(0, (size - 20) / 14));
  lay(size * 0.022, size * 0.05, fine * 1.1, `rgba(30,18,8,${(0.12 + 0.24 * near).toFixed(2)})`, () => true);
  for (const hot of [false, true]) {
    if (!threads.some((q) => q.hot === hot)) continue;
    lay(0, 0, fine, hot ? t.hot : t.color, (q) => q.hot === hot);
    c.globalAlpha = 0.16 + 0.34 * near;
    lay(0, 0, fine * 0.55, hot ? t.hotShine : t.shine, (q) => q.hot === hot && q.tone > 0.55, 0.62);
    c.globalAlpha = 0.24 * near;
    if (near > 0) lay(0, 0, fine * 0.6, '#0a0610', (q) => q.hot === hot && q.tone < 0.22, 0.9);
    c.globalAlpha = 1;
  }
  c.restore();
  return set.width * k * SLIM;
}

/** The Tongue, swinging: worked in satin stitch, with its top at (0, 0) and `size` long. */
export function clapper(c: CanvasRenderingContext2D, size: number, t: Thread = INK, seed = 5, loud = true): void {
  // Half as wide as this at each height, from the ring it hangs by down to the knob on the end.
  const half = (v: number): number => {
    if (v < 0.24) return 0;
    const ball = 1 - ((v - 0.76) / 0.17) ** 2;
    return Math.max(v < 0.95 ? 0.042 + 0.035 * Math.max(0, v - 0.3) : 0.055, ball > 0 ? 0.185 * Math.sqrt(ball) : 0);
  };
  const gap = Math.max(0.8, size * 0.026);
  const fine = gap * 1.5;
  const lay = (dx: number, dy: number, width: number, style: string, which: (tone: number) => boolean, share = 1): void => {
    c.lineWidth = width;
    c.strokeStyle = style;
    c.beginPath();
    for (let y = 0.24 * size; y < size; y += gap) {
      if (!which(seeded(seed + y * 1.7))) continue;
      const w = half(y / size) * size * share;
      c.moveTo(-w + dx, y + w * 0.34 + dy);
      c.lineTo(w + dx, y - w * 0.34 + dy);
    }
    const r = size * 0.1;
    const n = Math.round((Math.PI * 2 * r) / gap);
    for (let i = 0; i < n; i++) {
      if (!which(seeded(seed + i * 3.1))) continue;
      const a = (i / n) * Math.PI * 2;
      const [x, y] = [Math.cos(a), Math.sin(a)];
      c.moveTo(x * r * (1 - 0.42 * share) + dx, y * r * (1 - 0.42 * share) + r * 1.4 + dy);
      c.lineTo(x * r * (1 + 0.42 * share) + dx, y * r * (1 + 0.42 * share) + r * 1.4 + dy);
    }
    c.stroke();
  };
  c.save();
  c.lineCap = 'round';
  c.rotate(0.42);
  lay(size * 0.02, size * 0.045, fine * 1.1, 'rgba(30,18,8,0.36)', () => true);
  lay(0, 0, fine, t.color, () => true);
  c.globalAlpha = 0.5;
  lay(0, 0, fine * 0.55, t.shine, (q) => q > 0.55, 0.6);
  c.globalAlpha = 1;
  // And the noise it makes.
  for (const s of loud ? [-1, 1] : [])
    for (const k of [0, 1]) {
      const r = size * (0.3 + 0.13 * k);
      for (const [w, style] of [[size * 0.05, t.hot], [size * 0.022, t.hotShine]] as const) {
        c.lineWidth = w;
        c.strokeStyle = style;
        c.beginPath();
        for (let i = -2; i < 2; i++) {
          const a = (i + 0.12) * (0.24 - 0.05 * k);
          const b = (i + 0.88) * (0.24 - 0.05 * k);
          c.moveTo(s * Math.cos(a) * r, size * 0.76 + Math.sin(a) * r);
          c.lineTo(s * Math.cos(b) * r, size * 0.76 + Math.sin(b) * r);
        }
        c.stroke();
      }
    }
  c.restore();
}

const LEAVES: readonly (readonly [string, string])[] = [
  ['#5d6a3c', '#a5b07a'],
  ['#8c2119', '#d4614c'],
  ['#33477f', '#8296cc'],
  ['#b07a26', '#efc468'],
];

/** A little tree, to tell one scene from the next, as there always is. */
export function sprig(high: number, scale: number, seed: number): HTMLCanvasElement {
  const el = document.createElement('canvas');
  const wide = high * 0.56;
  el.width = Math.ceil(wide * scale);
  el.height = Math.ceil(high * scale);
  el.style.width = `${wide}px`;
  el.style.height = `${high}px`;
  const c = el.getContext('2d') as CanvasRenderingContext2D;
  c.scale(scale, scale);
  c.translate(wide / 2, high * 0.985);
  c.lineCap = 'round';
  const gap = Math.max(0.8, high * 0.0085);
  const stem = (t: number): Pt => [Math.sin(t * 5.6 + seed) * high * 0.034 * (0.25 + t), -t * high * 0.755];
  const stroke = (style: string, width: number, path: () => void): void => {
    c.strokeStyle = style;
    c.lineWidth = width;
    c.beginPath();
    path();
    c.stroke();
  };
  /** A leaf from here, pointing that way: threads laid slantwise out from the vein. */
  const leaf = ([x, y]: Pt, way: number, long: number, n: number): void => {
    const [dx, dy] = [Math.cos(way), Math.sin(way)];
    const [color, shine] = LEAVES[n % LEAVES.length] as readonly [string, string];
    const threads = (off: number, share: number, which: (q: number) => boolean): void => {
      for (let d = 0; d <= long; d += gap) {
        if (!which(seeded(seed + n * 9 + d))) continue;
        const w = long * 0.3 * Math.sin((Math.PI * Math.min(1, d / long)) ** 0.86) * share;
        const [px, py] = [x + dx * d + off, y + dy * d + off];
        for (const s of [-1, 1]) {
          c.moveTo(px, py);
          c.lineTo(px - dy * w * s + dx * w * 0.55, py + dx * w * s + dy * w * 0.55);
        }
      }
    };
    stroke('rgba(30,18,8,0.34)', gap * 1.5, () => threads(high * 0.006, 1, () => true));
    stroke(color, gap * 1.5, () => threads(0, 1, () => true));
    c.globalAlpha = 0.5;
    stroke(shine, gap * 0.8, () => threads(0, 0.8, (q) => q > 0.6));
    c.globalAlpha = 1;
    stroke('#1c2442', gap * 0.9, () => {
      c.moveTo(x, y);
      c.lineTo(x + dx * long * 0.86, y + dy * long * 0.86);
    });
  };
  for (const [dx, width, style] of [[high * 0.006, high * 0.026, 'rgba(30,18,8,0.34)'], [0, high * 0.024, '#5a3a22'], [-high * 0.003, high * 0.008, '#9a7048']] as const)
    for (let i = 0; i < 16; i++)
      stroke(style, width * (1.35 - i * 0.045), () => {
        const [ax, ay] = stem((i + 0.1) / 16);
        const [bx, by] = stem((i + 0.95) / 16);
        c.moveTo(ax + dx, ay + dx);
        c.lineTo(bx + dx, by + dx);
      });
  for (let i = 0; i < 6; i++) {
    const s = i % 2 ? 1 : -1;
    leaf(stem(0.3 + i * 0.115), -Math.PI / 2 + s * (1.05 - i * 0.06), high * (0.25 - i * 0.017), i + Math.floor(seeded(seed) * 4));
  }
  leaf(stem(1), -Math.PI / 2 + 0.1, high * 0.165, 6 + Math.floor(seeded(seed) * 4));
  return el;
}

/** The gate of somewhere: what goes between what happened and what was made of it. */
export function archway(high: number, scale: number, seed: number): HTMLCanvasElement {
  const el = document.createElement('canvas');
  const wide = high * 0.86;
  el.width = Math.ceil(wide * scale);
  el.height = Math.ceil(high * scale);
  el.style.width = `${wide}px`;
  el.style.height = `${high}px`;
  const c = el.getContext('2d') as CanvasRenderingContext2D;
  c.scale(scale, scale);
  c.translate(wide / 2, high * 0.985);
  c.lineCap = 'round';
  const gap = Math.max(0.8, high * 0.011);
  const [r, thick] = [high * 0.27, high * 0.115];
  const up = high * 0.5;
  /** One stone: threads laid across it, and a dark one round it. */
  const stone = (x: number, y: number, turn: number, w: number, h: number, n: number): void => {
    const [color, shine] = [['#8a7c69', '#c5b69c'], ['#74685a', '#ab9d88'], ['#9a8a72', '#d6c7aa'], ['#7d6a55', '#b9a386']][Math.floor(seeded(seed + n * 3.7) * 4)] as [string, string];
    c.save();
    c.translate(x, y);
    c.rotate(turn);
    for (const [off, style, width] of [[high * 0.008, 'rgba(30,18,8,.34)', gap * 1.7], [0, color, gap * 1.6]] as const) {
      c.strokeStyle = style;
      c.lineWidth = width;
      c.beginPath();
      for (let k = -h / 2 + gap; k < h / 2; k += gap * 1.05) {
        c.moveTo(-w / 2 + gap + off, k + off);
        c.lineTo(w / 2 - gap + off, k + off + (seeded(seed + n + k) - 0.5) * gap);
      }
      c.stroke();
    }
    c.strokeStyle = shine;
    c.globalAlpha = 0.6;
    c.lineWidth = gap * 0.7;
    c.beginPath();
    for (let k = -h / 2 + gap; k < h / 2; k += gap * 1.05) if (seeded(seed + n * 5 + k) > 0.5) (c.moveTo(-w * 0.32, k), c.lineTo(w * 0.28, k));
    c.stroke();
    c.globalAlpha = 1;
    c.strokeStyle = '#1c2442';
    c.lineWidth = gap * 1.1;
    c.beginPath();
    c.roundRect(-w / 2, -h / 2, w, h, high * 0.018);
    c.stroke();
    c.restore();
  };
  let n = 0;
  for (const s of [-1, 1]) for (let i = 0; i < 4; i++) stone(s * (r + thick / 2), -up * ((i + 0.5) / 4), 0, thick * (i % 2 ? 1 : 1.16), up / 4, n++);
  const many = 7;
  for (let i = 0; i < many; i++) {
    const a = Math.PI * ((i + 0.5) / many);
    const [m, high_] = [r + thick * (i === 3 ? 0.62 : 0.5), thick * (i === 3 ? 1.34 : 1)];
    stone(-Math.cos(a) * m, -up - Math.sin(a) * m, a - Math.PI / 2, ((r + thick / 2) * Math.PI) / many, high_, n++);
  }
  return el;
}

export const wideOf = (text: string, size: number): number => (setLine(text).width * size * SLIM) / 14;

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

/** So much is left round a strip of cloth for its shadow. */
const OUT = 4;

/** A strip of cloth, torn off the roll at both ends, with nothing on it yet, and as much room under it as anything that hangs off it is going to want. */
function strip(w: number, h: number, fray: number, cloth: [number, number, number], scale: number, seed: number, below = 0): { el: HTMLCanvasElement; c: CanvasRenderingContext2D } {
  const el = document.createElement('canvas');
  el.width = Math.ceil((w + (fray + OUT) * 2) * scale);
  el.height = Math.ceil((h + OUT * 2 + 4 + below) * scale);
  el.style.width = `${el.width / scale}px`;
  el.style.height = `${el.height / scale}px`;
  const c = el.getContext('2d') as CanvasRenderingContext2D;
  c.scale(scale, scale);
  c.translate(fray + OUT, OUT);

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
  return { el, c };
}

/** Writing on a strip of cloth. */
export function tape(lines: string[], o: TapeStyle, scale: number, seed: number): HTMLCanvasElement {
  const size = o.size;
  const padX = o.padX ?? size * 0.95;
  const padY = o.padY ?? size * 0.62;
  const left = o.left ?? 0;
  const widest = Math.max(o.min ?? 0, ...lines.map((l) => wideOf(l, size)));
  const row = size * 1.62;
  const w = Math.ceil(widest + padX * 2 + left);
  const h = Math.ceil(size + row * (lines.length - 1) + padY * 2 + size * 0.12);
  const { el, c } = strip(w, h, o.fray ?? size * 0.42, o.cloth ?? LINEN, scale, seed);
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

/** What is written on whatever there is to press, with a line of stitches round it: `wide` across, and as high as a line of it needs. */
export function cap(c: CanvasRenderingContext2D, key: string, x: number, y: number, wide: number, size: number): void {
  const high = size * 1.5;
  const r = size * 0.28;
  c.save();
  c.lineCap = 'round';
  for (const [d, w, style] of [[1.1, size * 0.13, 'rgba(20,10,6,.38)'], [0, size * 0.115, '#7d2119'], [-0.4, size * 0.04, '#d4614c']] as const) {
    c.strokeStyle = style;
    c.lineWidth = w;
    c.setLineDash([size * 0.25, size * 0.17]);
    c.beginPath();
    c.roundRect(x + d * 0.5, y - high / 2 + d, wide, high, r);
    c.stroke();
  }
  c.restore();
  sew(c, key, x + (wide - wideOf(key, size)) / 2, y + size * 0.5, size, { ...INK, weight: 2.1 }, 3);
}

/** How a tune feels, which is also what it is sewn with. */
export type Feel = 'plain' | 'sour' | 'sweet';
const FEELS: Record<Feel, { cloth: [number, number, number]; thread: Thread; line: string; shine: string }> = {
  plain: { cloth: LINEN, thread: INK, line: '#9b2c20', shine: '#d4614c' },
  sour: { cloth: INDIGO, thread: PALE, line: '#7d8dc0', shine: '#b6c2e6' },
  sweet: { cloth: LINEN, thread: INK, line: '#b07a26', shine: '#efc468' },
};

/** Threads laid side by side across a shape, all lying the same way. */
function laidIn(c: CanvasRenderingContext2D, shape: Path2D, reach: number, gap: number, colour: string, shine: string, seed: number): void {
  c.save();
  c.clip(shape);
  c.lineCap = 'butt';
  for (const [style, width, k] of [[colour, gap * 1.5, 0], [shine, gap * 0.6, 0.6]] as const) {
    c.strokeStyle = style;
    c.lineWidth = width;
    c.beginPath();
    for (let d = -reach; d <= reach; d += gap) {
      if (k && seeded(seed + d * 3.3) < k) continue;
      c.moveTo(-reach, d + reach * 0.5);
      c.lineTo(reach, d - reach * 0.5);
    }
    c.stroke();
  }
  c.restore();
}

/** Two notes on one beam, which is as much as anybody needs to be told. They hang by their feet if it is a sour one, and if it is a sweet one they have hearts. */
function notes(c: CanvasRenderingContext2D, size: number, feel: Feel, seed: number): void {
  const { line, shine } = FEELS[feel];
  const up = feel === 'sour' ? -1 : 1;
  const heads = [[-0.36, 0.42], [0.34, 0.28]] as const;
  const top = (x: number): number => -0.52 - (x + 0.36) * 0.2;
  const draw = (dx: number, dy: number, colour: string, gleam: string): void => {
    c.save();
    c.translate(dx, dy);
    c.scale(1, up);
    c.strokeStyle = colour;
    c.lineCap = 'round';
    c.lineWidth = size * 0.1;
    c.beginPath();
    for (const [x, y] of heads) {
      c.moveTo((x + 0.15) * size, y * size);
      c.lineTo((x + 0.15) * size, top(x) * size);
    }
    c.stroke();
    const beam = new Path2D();
    const [a, b] = [heads[0][0] + 0.1, heads[1][0] + 0.2];
    beam.moveTo(a * size, top(a - 0.15) * size);
    beam.lineTo(b * size, top(b - 0.15) * size);
    beam.lineTo(b * size, (top(b - 0.15) + 0.24) * size);
    beam.lineTo(a * size, (top(a - 0.15) + 0.24) * size);
    beam.closePath();
    laidIn(c, beam, size, Math.max(0.8, size * 0.05), colour, gleam, seed);
    for (const [x, y] of heads) {
      c.save();
      c.translate(x * size, y * size);
      const p = new Path2D();
      const r = size * 0.2;
      if (feel === 'sweet') {
        const k = r * 1.25;
        p.moveTo(0, k * 1.05);
        p.bezierCurveTo(-k * 1.5, k * 0.1, -k * 0.95, -k * 1.05, 0, -k * 0.35);
        p.bezierCurveTo(k * 0.95, -k * 1.05, k * 1.5, k * 0.1, 0, k * 1.05);
      } else if (feel === 'sour') {
        // A drop, running off the end of it.
        p.moveTo(-r * 0.3, -r * 2.1);
        p.bezierCurveTo(r * 0.3, -r * 0.9, r * 1.1, -r * 0.4, r * 0.9, r * 0.35);
        p.bezierCurveTo(r * 0.6, r * 1.1, -r * 1.1, r * 1.05, -r * 1.05, r * 0.1);
        p.bezierCurveTo(-r * 1.0, -r * 0.6, -r * 0.5, -r * 1.1, -r * 0.3, -r * 2.1);
      } else p.ellipse(0, 0, r * 1.18, r * 0.88, -0.35, 0, Math.PI * 2);
      p.closePath();
      laidIn(c, p, r * 2.4, Math.max(0.8, size * 0.05), colour, gleam, seed + x * 9);
      c.restore();
    }
    c.restore();
  };
  draw(size * 0.03, size * 0.06, 'rgba(20,12,8,0.4)', 'rgba(20,12,8,0)');
  draw(0, 0, line, shine);
}

/** One line out of a song. */
export interface Stave {
  text: string;
  /** Every syllable of it: the word it is in, and how high it is sung, −1 to 1. */
  notes: readonly { word: number; high: number }[];
  feel: Feel;
}

/**
 * Words that go up and down with the tune, on the thread they are going up and down on. What sort of a tune it is can
 * be told by the colour of the cloth, or without any: a sour one has its notes hung up by the feet and its ends coming
 * down, and a sweet one has hearts on, and somebody has been round the edge of it.
 * It also says where the top of every syllable is, so that something can hop along them.
 */
export function stave(s: Stave, size: number, max: number, scale: number, seed: number): { el: HTMLCanvasElement; spots: { x: number; y: number }[]; start: { x: number; y: number } } {
  const { cloth, thread, line, shine } = FEELS[s.feel];
  const [padX, padY] = [size * 0.8, size * (s.feel === 'sweet' ? 0.74 : 0.5)];
  const left = size * 2;
  const amp = size * 0.46;
  const gap = wideOf('n n', size) - 2 * wideOf('n', size);
  // Whatever is leant on has to be leant on in every word of it, now that they are going to be sewn one at a time.
  let hot = false;
  let word = 0;
  const words = s.text.split(' ').map((raw) => {
    const was = hot;
    if ((raw.match(/\*/g)?.length ?? 0) % 2) hot = !hot;
    const text = `${was ? '*' : ''}${raw}${hot ? '*' : ''}`;
    const many = raw.toLowerCase().replaceAll('*', '').match(/[a-z’']+/g)?.length ?? 0;
    const mine = s.notes.flatMap((n, i) => (n.word >= word && n.word < word + many ? [i] : []));
    word += many;
    const high = mine.reduce((n, i) => n + (s.notes[i] as { high: number }).high, 0) / Math.max(1, mine.length);
    return { text, mine, high, wide: wideOf(text, size), x: 0, y: 0, row: 0 };
  });
  const whole = words.reduce((n, w) => n + w.wide + gap, -gap);
  const rows = whole > max ? 2 : 1;
  const widths = [0, 0];
  let x = 0;
  let row = 0;
  for (const w of words) {
    if (row === 0 && rows === 2 && x + w.wide * 0.5 > whole / 2) {
      row = 1;
      x = 0;
    }
    w.row = row;
    w.x = x;
    x += w.wide + gap;
    widths[row] = x - gap;
  }
  const widest = Math.max(widths[0] as number, widths[1] as number);
  const pitch = size * 1.5 + amp * 2;
  const w = Math.ceil(widest + padX * 2 + left);
  const h = Math.ceil(size * 1.42 + amp * 2 + pitch * (rows - 1) + padY * 2);
  const fray = size * 0.42;
  const hang = s.feel === 'sour' ? size * 1.5 : 0;
  const { el, c } = strip(w, h, fray, cloth, scale, seed, hang);
  c.lineCap = 'round';
  const spots = s.notes.map(() => ({ x: 0, y: 0 }));
  const under: { x: number; y: number; row: number }[] = [];
  for (const q of words) {
    q.x += padX + left + (widest - (widths[q.row] as number)) / 2;
    q.y = padY + amp + size + q.row * pitch - q.high * amp;
    q.mine.forEach((i, k) => {
      const at = q.x + (q.wide * (k + 0.5)) / q.mine.length;
      const n = s.notes[i] as { high: number };
      spots[i] = { x: at + fray + OUT, y: q.y - size * 1.12 + OUT };
      under.push({ x: at, y: padY + amp + size * 1.52 + q.row * pitch - n.high * amp, row: q.row });
    });
  }
  // The tune, in running stitch.
  for (let r = 0; r < rows; r++) {
    const on = under.filter((p) => p.row === r);
    if (on.length < 2) continue;
    const [first, last] = [on[0] as (typeof on)[number], on.at(-1) as (typeof on)[number]];
    const pts = [{ x: r ? padX * 0.6 : padX + left * 0.86, y: padY + amp + size * 1.52 + r * pitch }, ...on, { x: Math.max(last.x + size, w - padX * 0.4), y: s.feel === 'sour' ? last.y + size * 0.36 : last.y }];
    if (first.x < (pts[0] as { x: number }).x + size * 0.4) pts.shift();
    const path = new Path2D();
    path.moveTo((pts[0] as { x: number }).x, (pts[0] as { y: number }).y);
    for (let i = 1; i < pts.length; i++) {
      const at = (k: number): { x: number; y: number } => pts[Math.max(0, Math.min(pts.length - 1, k))] as { x: number; y: number };
      const [a, b, d, e] = [at(i - 2), at(i - 1), at(i), at(i + 1)];
      const t = (d.x - b.x) / 3;
      path.bezierCurveTo(b.x + t, b.y + ((d.y - a.y) / Math.max(1, d.x - a.x)) * t, d.x - t, d.y - ((e.y - b.y) / Math.max(1, e.x - b.x)) * t, d.x, d.y);
    }
    const stitch = [size * 0.42, size * 0.3];
    c.save();
    c.setLineDash(stitch);
    for (const [dx, dy, style, wide] of [[size * 0.02, size * 0.05, 'rgba(20,12,8,0.42)', 0.17], [0, 0, line, 0.15], [0, -size * 0.02, shine, 0.05]] as const) {
      c.save();
      c.translate(dx, dy);
      c.strokeStyle = style;
      c.lineWidth = Math.max(1, size * wide);
      c.stroke(path);
      c.restore();
    }
    c.restore();
  }
  c.save();
  c.translate(padX + size * 0.62, padY + amp + size * 0.72);
  notes(c, size * 1.5, s.feel, seed);
  c.restore();
  for (const [i, q] of words.entries()) sew(c, q.text, q.x, q.y, size, thread, seed + i * 31);
  if (s.feel === 'sweet') {
    // Over the edge and back, all the way along.
    for (const [style, wide, off] of [['rgba(40,22,8,0.4)', 2.2, 0.6], [line, 1.6, 0], [shine, 0.6, -0.3]] as const) {
      c.strokeStyle = style;
      c.lineWidth = (wide * size) / 15;
      c.beginPath();
      for (const [y, way] of [[1, 1], [h - 1, -1]] as const) {
        c.moveTo(2, y + off);
        c.lineTo(w - 2, y + off);
        for (let k = size * 0.4; k < w - 3; k += size * 0.62) {
          c.moveTo(k + off, y + off);
          c.lineTo(k + off + (seeded(seed + k) - 0.5), y + off + way * size * 0.34);
        }
      }
      c.stroke();
    }
  }
  if (s.feel === 'sour') {
    // It is coming down along the bottom.
    for (let i = 0; i < w / (size * 0.9); i++) {
      const at = size * 0.5 + (i + 0.7 * seeded(seed + i * 3)) * size * 0.9;
      const long = size * (0.35 + 1.1 * seeded(seed + i * 7) ** 1.7);
      const way = (seeded(seed + i * 5) - 0.5) * size * 0.9;
      if (at > w - 4) break;
      for (const [style, wide, dx] of [['rgba(4,4,14,0.55)', 2, 1], [seeded(seed + i) > 0.4 ? line : '#d9c99f', 1.15, 0]] as const) {
        c.strokeStyle = style;
        c.lineWidth = (wide * size) / 15;
        c.beginPath();
        c.moveTo(at + dx, h - 3);
        c.bezierCurveTo(at + dx, h + long * 0.4, at + way + dx, h + long * 0.6, at + way * 0.7 + dx, h + long);
        c.stroke();
      }
    }
  }
  return { el, spots, start: { x: fray + OUT + padX + size * 0.7, y: OUT + padY } };
}

/** A knot of gold thread, to hop along the words of a song with. */
export function bead(size: number, scale: number): HTMLCanvasElement {
  const el = document.createElement('canvas');
  const wide = size + 6;
  el.width = el.height = Math.ceil(wide * scale);
  el.style.width = el.style.height = `${wide}px`;
  const c = el.getContext('2d') as CanvasRenderingContext2D;
  c.scale(scale, scale);
  c.translate(wide / 2, wide / 2);
  const r = size / 2;
  c.save();
  c.shadowColor = 'rgba(4,4,14,0.7)';
  c.shadowBlur = 3 * scale;
  c.shadowOffsetY = 1.6 * scale;
  c.fillStyle = '#7a4c12';
  c.beginPath();
  c.arc(0, 0, r, 0, Math.PI * 2);
  c.fill();
  c.restore();
  c.lineCap = 'round';
  // Wound three times round the needle.
  for (const [k, turn] of [[0.8, 0.4], [0.52, 1.5], [0.22, 2.7]] as const)
    for (const [style, width, long] of [['#8a5a18', 0.36, 6.2], ['#d99a34', 0.27, 5.6], ['#ffe39a', 0.1, 2.2]] as const) {
      c.strokeStyle = style;
      c.lineWidth = r * width;
      c.beginPath();
      c.ellipse(0, 0, r * k, r * k * 0.86, turn, 2.6, 2.6 + long);
      c.stroke();
    }
  return el;
}

/** One line of writing with its baseline at (x, y), painted with a flat brush. What is leant on is underlined. */
export function brush(c: CanvasRenderingContext2D, text: string, x: number, y: number, size: number, color: string, seed: number): void {
  const k = size / 14;
  const set = setLine(text);
  const wide = 2.5 * k;
  const [nx, ny] = [Math.cos(NIB) * wide, -Math.sin(NIB) * wide];
  c.save();
  c.lineCap = 'round';
  c.lineJoin = 'round';
  c.strokeStyle = color;
  let line: [number, number] | null = null;
  const under = (a: number, b: number): void => {
    c.lineWidth = 1.5 * k;
    c.beginPath();
    c.moveTo(x + (a - 0.6) * SLIM * k, y + 3.1 * k);
    c.quadraticCurveTo(x + ((a + b) / 2) * SLIM * k, y + (3.9 + 0.5 * seeded(seed)) * k, x + (b + 0.8) * SLIM * k, y + 3 * k);
    c.stroke();
  };
  set.glyphs.forEach((g, i) => {
    const up = (seeded(seed + i * 3) - 0.5) * 0.35;
    // The brush runs a little dry, and is dipped again.
    c.globalAlpha = 0.86 + 0.14 * seeded(seed + i * 7);
    c.lineWidth = wide * 0.42;
    for (const off of [-0.5, -0.25, 0, 0.25, 0.5]) {
      c.beginPath();
      for (const s of glyph(g.ch).strokes)
        s.forEach(([a, b], j) => {
          const px = x + ((g.x + a) * SLIM + b * LEAN * 0.4) * k + nx * off;
          const py = y - (b + up) * k + ny * off;
          if (j) c.lineTo(px, py);
          else c.moveTo(px, py);
        });
      c.stroke();
    }
    c.globalAlpha = 1;
    if (g.hot && g.ch !== ' ') line = [line ? line[0] : g.x, g.x + glyph(g.ch).width];
    else if (line && !g.hot) {
      under(...(line as [number, number]));
      line = null;
    }
  });
  if (line) under(...(line as [number, number]));
  c.restore();
}

/** The truth: a limewashed board with a black edge, painted by somebody who has had to do it before. There isn't a stitch in it. */
export function notice(lines: string[], size: number, scale: number, seed: number): HTMLCanvasElement {
  const edge = size * 0.36;
  const pad = size * 1.0 + edge;
  const row = size * 1.72;
  const w = Math.ceil(Math.max(...lines.map((l) => wideOf(l, size))) + pad * 2);
  const h = Math.ceil(size + row * (lines.length - 1) + size * 1.5 + edge * 2);
  const out = 7;
  const el = document.createElement('canvas');
  el.width = Math.ceil((w + out * 2) * scale);
  el.height = Math.ceil((h + out * 2) * scale);
  el.style.width = `${el.width / scale}px`;
  el.style.height = `${el.height / scale}px`;
  const c = el.getContext('2d') as CanvasRenderingContext2D;
  c.scale(scale, scale);
  c.translate(out, out);
  const cut = (inset: number, rough: number): Path2D => {
    const p = new Path2D();
    const j = (i: number): number => (seeded(seed + i * 5) - 0.5) * rough;
    p.moveTo(inset + j(1), inset + j(2));
    p.lineTo(w / 2, inset + j(9) * 0.6);
    p.lineTo(w - inset + j(3), inset + j(4));
    p.lineTo(w - inset + j(5), h - inset + j(6));
    p.lineTo(w / 2, h - inset + j(10) * 0.6);
    p.lineTo(inset + j(7), h - inset + j(8));
    p.closePath();
    return p;
  };
  c.save();
  c.shadowColor = 'rgba(2,2,10,0.8)';
  c.shadowBlur = 4 * scale;
  c.shadowOffsetY = 3.4 * scale;
  c.fillStyle = '#17141a';
  c.fill(cut(0, 2.4));
  c.restore();
  const face = cut(edge, 2);
  c.fillStyle = '#e9e3d2';
  c.fill(face);
  c.save();
  c.clip(face);
  // The grain comes through limewash however many coats it has had.
  for (let i = 0; i < 46; i++) {
    const y = seeded(seed + i * 2.3) * h;
    const dark = seeded(seed + i * 7.1);
    c.strokeStyle = dark > 0.4 ? `rgba(92,78,62,${0.05 + 0.12 * dark})` : 'rgba(255,255,250,0.35)';
    c.lineWidth = 0.7 + 1.5 * seeded(seed + i);
    c.beginPath();
    c.moveTo(0, y);
    c.bezierCurveTo(w * 0.3, y + (seeded(seed + i * 3) - 0.5) * 5, w * 0.7, y + (seeded(seed + i * 4) - 0.5) * 5, w, y + (seeded(seed + i * 5) - 0.5) * 4);
    c.stroke();
  }
  const g = c.createLinearGradient(0, 0, w * 0.4, h);
  g.addColorStop(0, 'rgba(255,255,255,0.18)');
  g.addColorStop(1, 'rgba(60,50,60,0.18)');
  c.fillStyle = g;
  c.fillRect(0, 0, w, h);
  c.restore();
  c.strokeStyle = 'rgba(23,20,26,0.75)';
  c.lineWidth = Math.max(1, size * 0.07);
  c.stroke(cut(edge * 1.75, 1.2));
  // One nail at each end.
  for (const x of [edge * 0.5 + 1, w - edge * 0.5 - 1]) {
    c.fillStyle = '#0b0a0e';
    c.beginPath();
    c.arc(x + 0.6, h / 2 + 1, size * 0.17, 0, 7);
    c.fill();
    c.fillStyle = '#8f8d90';
    c.beginPath();
    c.arc(x, h / 2, size * 0.14, 0, 7);
    c.fill();
  }
  const widest = w - pad * 2;
  lines.forEach((l, i) => brush(c, l, pad + (widest - wideOf(l, size)) / 2, edge + size * 0.72 + size + i * row, size, '#17141a', seed + i * 31));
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

/** Somebody's face on a round of dark cloth, edged with blanket stitch, to be sewn on beside what they say; or, if it is `plain`, only with a black rim. */
export function badge(face: HTMLCanvasElement, size: number, scale: number, seed: number, plain = false): HTMLCanvasElement {
  const el = document.createElement('canvas');
  const wide = size + 10;
  el.width = el.height = Math.ceil(wide * scale);
  el.style.width = el.style.height = `${wide}px`;
  const c = el.getContext('2d') as CanvasRenderingContext2D;
  c.scale(scale, scale);
  c.translate(wide / 2, wide / 2);
  const r = size / 2;
  const round = (k: number): Path2D => {
    const p = new Path2D();
    for (let i = 0; i <= 40; i++) {
      const a = (i / 40) * Math.PI * 2;
      const q = k * (1 + 0.012 * Math.sin(a * 5 + seed) + 0.01 * Math.sin(a * 9 + seed * 2));
      p.lineTo(Math.cos(a) * q, Math.sin(a) * q);
    }
    p.closePath();
    return p;
  };
  c.save();
  c.shadowColor = 'rgba(4,4,14,0.7)';
  c.shadowBlur = 5 * scale;
  c.shadowOffsetY = 2.4 * scale;
  c.fillStyle = plain ? '#17141a' : '#e3d5b2';
  c.fill(round(r));
  c.restore();
  c.save();
  c.clip(round(r * 0.88));
  const pat = c.createPattern(weave([84, 98, 146], 2.4 * scale, 9), 'repeat') as CanvasPattern;
  pat.setTransform(new DOMMatrix().scale(1 / scale));
  c.fillStyle = pat;
  c.fillRect(-r, -r, size, size);
  c.imageSmoothingQuality = 'high';
  c.drawImage(face, -r, -r, size, size);
  const dim = c.createRadialGradient(0, -r * 0.1, r * 0.6, 0, 0, r * 0.95);
  dim.addColorStop(0, 'rgba(10,8,24,0)');
  dim.addColorStop(1, 'rgba(10,8,24,0.32)');
  c.fillStyle = dim;
  c.fillRect(-r, -r, size, size);
  c.restore();
  if (plain) return el;
  // Over the edge and back, all the way round.
  const n = Math.round(size * 0.62);
  for (const [style, w, off] of [['rgba(40,16,10,0.45)', 2.3, 0.5], ['#8c2119', 1.7, 0], ['#d4614c', 0.6, -0.25]] as const) {
    c.strokeStyle = style;
    c.lineWidth = w;
    c.lineCap = 'round';
    c.beginPath();
    for (let i = 0; i < n; i++) {
      const a = ((i + 0.3 * seeded(seed + i)) / n) * Math.PI * 2;
      const [x, y] = [Math.cos(a), Math.sin(a)];
      c.moveTo(x * r * 1.0 + off, y * r * 1.0 + off);
      c.lineTo(x * r * (0.8 + 0.05 * seeded(seed + i * 3)) + off, y * r * 0.82 + off);
    }
    c.stroke();
    c.beginPath();
    c.arc(off, off, r * 0.99, 0, Math.PI * 2);
    c.stroke();
  }
  return el;
}
