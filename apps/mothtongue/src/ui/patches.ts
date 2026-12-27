// What a thumb presses, if there is nothing to press but glass: rounds of cloth with a small picture worked on
// each, sewn on where thumbs already are; and to walk with, a coat button on a length of yarn.

import { PATCHES, type Glass, type Patch } from '../input/glass.ts';
import { type Pt } from './font.ts';
import { PALE, clapper, weave, type Thread } from './sewn.ts';

const seeded = (n: number): number => {
  const s = Math.sin(n * 127.1 + 311.7) * 43758.5453;
  return s - Math.floor(s);
};

export const GILT: Thread = { color: '#b9781f', hot: '#8c2119', shine: '#f6cf74', hotShine: '#d4614c', weight: 2 };
export const MADDER: Thread = { color: '#8c2119', hot: '#1c2442', shine: '#dd6a54', hotShine: '#56679f', weight: 2 };
export const SKY: Thread = { color: '#3a5396', hot: '#8c2119', shine: '#9db4ea', hotShine: '#d4614c', weight: 2 };
export const BOOT: Thread = { color: '#6e4526', hot: '#8c2119', shine: '#c48f5c', hotShine: '#d4614c', weight: 2 };
export const NIGHT: Thread = { color: '#11152a', hot: '#8c2119', shine: '#3c4a78', hotShine: '#d4614c', weight: 2 };

/** Fills a shape with threads laid side by side at this slant, no two quite the same colour. */
export function satin(c: CanvasRenderingContext2D, shape: readonly Pt[], slant: number, gap: number, t: Thread, seed: number): void {
  const [ca, sa] = [Math.cos(slant), Math.sin(slant)];
  // Turned until the threads lie flat, and back again afterwards.
  const q = shape.map(([x, y]): Pt => [x * ca + y * sa, y * ca - x * sa]);
  const back = (x: number, y: number): Pt => [x * ca - y * sa, x * sa + y * ca];
  const [lo, hi] = [Math.min(...q.map((p) => p[1])), Math.max(...q.map((p) => p[1]))];
  const threads: { a: Pt; b: Pt; tone: number }[] = [];
  for (let y = lo + gap * 0.4, i = 0; y < hi; y += gap, i++) {
    const cuts: number[] = [];
    q.forEach(([ax, ay], j) => {
      const [bx, by] = q[(j + 1) % q.length] as Pt;
      if (ay > y !== by > y) cuts.push(ax + ((y - ay) * (bx - ax)) / (by - ay));
    });
    cuts.sort((a, b) => a - b);
    for (let j = 0; j + 1 < cuts.length; j += 2) {
      const slack = (k: number): number => (seeded(seed + i * 7 + k) - 0.5) * gap * 0.9;
      threads.push({ a: back((cuts[j] as number) + slack(1), y), b: back((cuts[j + 1] as number) + slack(2), y), tone: seeded(seed + i * 3.3 + j) });
    }
  }
  const lay = (d: number, width: number, style: string, share: number, which: (tone: number) => boolean): void => {
    c.lineWidth = width;
    c.strokeStyle = style;
    c.beginPath();
    for (const { a, b, tone } of threads) {
      if (!which(tone)) continue;
      const [mx, my] = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
      c.moveTo(mx + (a[0] - mx) * share + d * 0.5, my + (a[1] - my) * share + d);
      c.lineTo(mx + (b[0] - mx) * share + d * 0.5, my + (b[1] - my) * share + d);
    }
    c.stroke();
  };
  c.save();
  c.lineCap = 'round';
  lay(gap * 1.1, gap * 1.6, 'rgba(8,5,12,0.5)', 1, () => true);
  lay(0, gap * 1.45, t.color, 1, () => true);
  c.globalAlpha = 0.55;
  lay(-gap * 0.18, gap * 0.7, t.shine, 0.72, (q) => q > 0.5);
  c.globalAlpha = 0.28;
  lay(0, gap * 0.8, '#0a0610', 0.94, (q) => q < 0.2);
  c.restore();
}

/** One thread after another along a line, each a little over the end of the last. */
export function stem(c: CanvasRenderingContext2D, line: readonly Pt[], wide: number, t: Thread, seed: number, loose = 0): void {
  const long = wide * 2.6;
  const at: Pt[] = [];
  let left = 0;
  for (let i = 1; i < line.length; i++) {
    const [[ax, ay], [bx, by]] = [line[i - 1] as Pt, line[i] as Pt];
    const l = Math.hypot(bx - ax, by - ay) || 1;
    for (let d = left; d <= l; d += wide * 0.5) {
      at.push([ax + ((bx - ax) * d) / l, ay + ((by - ay) * d) / l]);
      left = d + wide * 0.5 - l;
    }
  }
  const n = Math.max(1, Math.round((long * (1 + loose)) / (wide * 0.5)));
  const each = (f: (a: Pt, b: Pt, i: number) => void): void => {
    for (let i = 0; i + 2 < at.length; i += n) f(at[i] as Pt, at[Math.min(at.length - 1, i + Math.round(long / (wide * 0.5)) - (loose ? 0 : 1))] as Pt, i);
  };
  c.save();
  c.lineCap = 'round';
  for (const [d, w, style, share] of [[wide * 0.42, wide * 1.15, 'rgba(8,5,12,0.5)', 1], [0, wide, t.color, 1], [-wide * 0.14, wide * 0.38, t.shine, 0.7]] as const) {
    c.strokeStyle = style;
    c.lineWidth = w;
    c.globalAlpha = style === t.shine ? 0.75 : 1;
    c.beginPath();
    each((a, b, i) => {
      const [mx, my] = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
      const k = share * (0.94 + 0.1 * seeded(seed + i));
      c.moveTo(mx + (a[0] - mx) * k + d * 0.5, my + (a[1] - my) * k + d);
      c.lineTo(mx + (b[0] - mx) * k + d * 0.5, my + (b[1] - my) * k + d);
    });
    c.stroke();
  }
  c.restore();
}

export const arc = (x: number, y: number, r: number, a: number, b: number, n = 18, flat = 1): Pt[] => Array.from({ length: n + 1 }, (_, i): Pt => [x + Math.cos(a + ((b - a) * i) / n) * r, y + Math.sin(a + ((b - a) * i) / n) * r * flat]);

/** A line with some width to it, fat in the middle and fine at the ends. */
export function swell(line: readonly Pt[], wide: (t: number) => number): Pt[] {
  const out: Pt[] = [];
  const back: Pt[] = [];
  line.forEach(([x, y], i) => {
    const [ax, ay] = line[Math.max(0, i - 1)] as Pt;
    const [bx, by] = line[Math.min(line.length - 1, i + 1)] as Pt;
    const l = Math.hypot(bx - ax, by - ay) || 1;
    const w = wide(i / (line.length - 1));
    out.push([x - ((by - ay) / l) * w, y + ((bx - ax) / l) * w]);
    back.unshift([x + ((by - ay) / l) * w, y - ((bx - ax) / l) * w]);
  });
  return [...out, ...back];
}

/** Each picture, in a space that goes from −1 to 1. `u` is one of those, in pixels. */
const PICTURES: Record<Patch, (c: CanvasRenderingContext2D, u: number) => void> = {
  // The Tongue, hanging, with the noise coming off both sides of it.
  ring: (c, u) => {
    c.translate(u * 0.27, -u * 0.66);
    clapper(c, u * 1.42, { ...PALE, hot: '#e9a63a', hotShine: '#ffe39a' }, 5);
  },
  // The Tongue, and everywhere it has just been.
  strike: (c, u) => {
    const s = (p: Pt[]): Pt[] => p.map(([x, y]): Pt => [x * u, y * u]);
    const [x, y] = [-0.34, 0.42];
    satin(c, s(swell(arc(x, y, 0.98, -1.86, 0.12, 22), (t) => 0.015 + 0.19 * Math.sin(Math.PI * Math.min(1, t * 1.02)) ** 0.8 * t)), 0.35, u * 0.052, GILT, 3);
    stem(c, s(arc(x, y, 0.68, -1.5, -0.32, 12)), u * 0.055, GILT, 9, 0.9);
    c.translate(x * u, y * u);
    c.rotate(-1.52 - 0.42);
    clapper(c, u * 1.2, PALE, 7, false);
  },
  // Off the ground, with her coat all round her.
  jump: (c, u) => {
    const s = (p: Pt[]): Pt[] => p.map(([x, y]): Pt => [x * u, y * u]);
    stem(c, s([[-0.62, 0.74], [0.62, 0.74]]), u * 0.075, GILT, 2, 0.5);
    for (const x of [-0.3, 0, 0.3]) stem(c, s([[x, 0.6], [x, x ? 0.42 : 0.36]]), u * 0.07, GILT, 4 + x);
    satin(c, s(swell([[0.02, -0.02], [0.2, 0.12], [0.1, 0.32]], () => 0.08)), 0.1, u * 0.05, BOOT, 3);
    satin(c, s(swell([[-0.12, 0], [-0.3, 0.16], [-0.5, 0.14]], () => 0.08)), 0.1, u * 0.05, BOOT, 5);
    satin(c, s([[-0.13, -0.5], [0.13, -0.5], [0.24, -0.26], [0.46, 0.02], [0.24, 0.0], [0.08, 0.1], [-0.14, 0.0], [-0.36, 0.08], [-0.62, -0.1], [-0.3, -0.26]]), 0.16, u * 0.052, PALE, 7);
    satin(c, s(swell([[0.1, -0.42], [0.34, -0.5], [0.52, -0.7]], (t) => 0.085 - 0.03 * t)), 0.9, u * 0.05, PALE, 9);
    satin(c, s(swell([[-0.1, -0.42], [-0.36, -0.46], [-0.56, -0.6]], (t) => 0.085 - 0.03 * t)), -0.9, u * 0.05, PALE, 8);
    satin(c, s([[-0.2, -0.26], [0.2, -0.24], [0.23, -0.14], [-0.24, -0.16]]), 1.4, u * 0.05, MADDER, 4);
    satin(c, s([[-0.03, -0.96], [0.14, -0.92], [0.22, -0.74], [0.17, -0.55], [0.0, -0.48], [-0.17, -0.54], [-0.2, -0.72]]), -0.5, u * 0.05, PALE, 11);
    satin(c, s(arc(0.07, -0.7, 0.1, 0, Math.PI * 2, 14)), 0.4, u * 0.05, NIGHT, 13);
  },
  // Gone sideways, and not all of her has caught up.
  dodge: (c, u) => {
    const s = (p: Pt[]): Pt[] => p.map(([x, y]): Pt => [x * u, y * u]);
    stem(c, s([[-0.62, 0.62], [0.72, 0.62]]), u * 0.075, GILT, 2, 0.5);
    for (const [y, a, b] of [[-0.42, 0.3, 0.78], [-0.16, 0.5, 0.92], [0.12, 0.56, 0.86]] as const) stem(c, s([[a, y], [b, y]]), u * 0.075, GILT, 6 + y);
    satin(c, s(swell([[0.02, 0.18], [0.24, 0.34], [0.46, 0.36]], () => 0.08)), 1.2, u * 0.05, BOOT, 3);
    satin(c, s(swell([[-0.1, 0.2], [-0.02, 0.4], [0.16, 0.47]], () => 0.08)), 1.2, u * 0.05, BOOT, 5);
    satin(c, s([[-0.56, -0.26], [-0.36, -0.42], [-0.06, -0.34], [0.26, -0.18], [0.52, 0.02], [0.28, 0.08], [0.3, 0.26], [0.02, 0.2], [-0.14, 0.3], [-0.34, 0.1], [-0.52, -0.04]]), 0.55, u * 0.052, PALE, 7);
    satin(c, s(swell([[-0.46, -0.08], [-0.6, 0.16], [-0.78, 0.26]], (t) => 0.085 - 0.03 * t)), 0.2, u * 0.05, PALE, 9);
    satin(c, s([[-0.18, -0.38], [-0.04, -0.35], [-0.2, 0.2], [-0.32, 0.1]]), 0.1, u * 0.05, MADDER, 4);
    satin(c, s([[-0.92, -0.38], [-0.8, -0.56], [-0.6, -0.6], [-0.42, -0.46], [-0.42, -0.24], [-0.6, -0.12], [-0.82, -0.18]]), 1, u * 0.05, PALE, 11);
    satin(c, s(arc(-0.72, -0.34, 0.1, 0, Math.PI * 2, 14)), 0.4, u * 0.05, NIGHT, 13);
  },
  // Somebody looking.
  glimpse: (c, u) => {
    const s = (p: Pt[]): Pt[] => p.map(([x, y]): Pt => [x * u, y * u]);
    const lid = (k: number): Pt[] => Array.from({ length: 19 }, (_, i): Pt => { const t = i / 18; return [-0.78 + 1.56 * t, 0.06 - k * 0.5 * Math.sin(Math.PI * t) ** 0.92]; });
    satin(c, s([...lid(1), ...lid(-1).reverse()]), 0, u * 0.052, PALE, 5);
    satin(c, s(arc(0, 0.04, 0.35, 0, Math.PI * 2, 24)), 0.7, u * 0.052, SKY, 3);
    satin(c, s(arc(0, 0.04, 0.17, 0, Math.PI * 2, 18)), -0.4, u * 0.05, NIGHT, 7);
    satin(c, s(arc(-0.1, -0.08, 0.06, 0, Math.PI * 2, 10)), 0.4, u * 0.05, { ...PALE, color: '#fff0cc' }, 9);
    stem(c, s(lid(1.04)), u * 0.075, MADDER, 2);
    stem(c, s(lid(-1.04)), u * 0.06, MADDER, 4);
    [-1.02, -0.62, -0.22, 0.22, 0.62, 1.02].forEach((a, i) => {
      const [x, y] = [Math.sin(a * 0.72) * 0.72, 0.06 - Math.cos(a * 0.98) * 0.5];
      stem(c, s([[x, y - 0.05], [x * 1.2, y - 0.27 + 0.05 * Math.abs(a)]]), u * 0.07, GILT, 11 + i);
    });
  },
  // Two stitches.
  pause: (c, u) => {
    for (const x of [-0.27, 0.27]) satin(c, [[-0.15, -0.5], [0.15, -0.5], [0.15, 0.5], [-0.15, 0.5]].map(([a, b]): Pt => [(x + (a as number)) * u, (b as number) * u]), 0.22, u * 0.066, PALE, 3 + x);
  },
};

/** What there is to do with a pair of arms, and with a mouth. */
export type Doing = 'lift' | 'drop' | 'throw' | 'say' | 'cut' | 'pull' | 'sew' | 'hang';
const sack = (c: CanvasRenderingContext2D, u: number, x: number, y: number, k: number): void => {
  const s = (p: Pt[]): Pt[] => p.map(([a, b]): Pt => [(x + a * k) * u, (y + b * k) * u]);
  satin(c, s([[-0.3, 0.32], [-0.38, 0.06], [-0.24, -0.18], [-0.08, -0.25], [0.1, -0.25], [0.27, -0.16], [0.38, 0.08], [0.29, 0.33]]), 0.25, u * 0.052, { ...BOOT, color: '#a9793f', shine: '#ecc78e' }, 3);
  satin(c, s([[-0.08, -0.25], [-0.19, -0.42], [0, -0.35], [0.17, -0.44], [0.1, -0.25]]), 1.1, u * 0.05, { ...BOOT, color: '#a9793f', shine: '#ecc78e' }, 5);
  stem(c, s([[-0.12, -0.24], [0.13, -0.24]]), u * 0.075, MADDER, 4);
};
const DOINGS: Record<Doing, (c: CanvasRenderingContext2D, u: number) => void> = {
  // Two arms under it, and up.
  lift: (c, u) => {
    const s = (p: Pt[]): Pt[] => p.map(([x, y]): Pt => [x * u, y * u]);
    sack(c, u, 0, -0.12, 1.05);
    for (const m of [-1, 1]) {
      satin(c, s(swell([[m * 0.86, 0.72], [m * 0.6, 0.6], [m * 0.36, 0.42], [m * 0.08, 0.36]], (t) => 0.13 - 0.04 * t)), 0.2 * m, u * 0.052, PALE, 6 + m);
      stem(c, s([[m * 0.62, 0.22], [m * 0.62, -0.36]]), u * 0.075, GILT, 9 + m, 0.5);
      stem(c, s([[m * 0.62, -0.5], [m * 0.47, -0.32]]), u * 0.075, GILT, 12 + m);
      stem(c, s([[m * 0.62, -0.5], [m * 0.77, -0.32]]), u * 0.075, GILT, 14 + m);
    }
  },
  // On to something, and let go.
  drop: (c, u) => {
    const s = (p: Pt[]): Pt[] => p.map(([x, y]): Pt => [x * u, y * u]);
    stem(c, s([[-0.72, 0.6], [0.72, 0.6]]), u * 0.08, GILT, 2, 0.35);
    sack(c, u, 0, 0.16, 1.05);
    for (const m of [-1, 1]) {
      stem(c, s([[m * 0.6, -0.62], [m * 0.6, -0.02]]), u * 0.075, GILT, 9 + m, 0.5);
      stem(c, s([[m * 0.6, 0.14], [m * 0.45, -0.04]]), u * 0.075, GILT, 12 + m);
      stem(c, s([[m * 0.6, 0.14], [m * 0.75, -0.04]]), u * 0.075, GILT, 14 + m);
    }
  },
  // Up, over, and somebody else's.
  throw: (c, u) => {
    const s = (p: Pt[]): Pt[] => p.map(([x, y]): Pt => [x * u, y * u]);
    satin(c, s(swell([[-0.82, 0.74], [-0.72, 0.4], [-0.5, 0.12]], (t) => 0.13 - 0.03 * t)), 0.4, u * 0.052, PALE, 6);
    satin(c, s(swell([[-0.5, 0.78], [-0.34, 0.46], [-0.24, 0.2]], (t) => 0.12 - 0.03 * t)), 0.4, u * 0.052, PALE, 8);
    stem(c, s(arc(0.18, 0.5, 0.86, -2.62, -1.35, 16)), u * 0.075, GILT, 9, 0.8);
    c.save();
    c.translate(0.5 * u, -0.3 * u);
    c.rotate(0.5);
    sack(c, u, 0, 0, 0.8);
    c.restore();
  },
  // Open, on either side of it.
  cut: (c, u) => {
    const s = (p: Pt[]): Pt[] => p.map(([x, y]): Pt => [x * u, y * u]);
    const steel = { ...PALE, color: '#c9c6b8', shine: '#fff8e4' };
    for (const m of [-1, 1]) {
      const at = (d: number, off = 0): Pt => [m * (0.42 * d + 0.9 * off), 0.16 - 0.9 * d + 0.42 * off];
      satin(c, s([at(-0.12, -0.05), at(0.3, -0.1), at(0.98, -0.02), at(0.3, 0.08), at(-0.1, 0.07)]), m * 0.5, u * 0.05, steel, 5 + m);
      stem(c, s(arc(-m * 0.36, 0.62, 0.21, 0, Math.PI * 2, 20)), u * 0.1, MADDER, 8 + m);
      stem(c, s([at(-0.08), [-m * 0.22, 0.44]]), u * 0.1, MADDER, 12 + m);
    }
    stem(c, s([[-0.86, -0.4], [-0.4, -0.5], [0, -0.44], [0.4, -0.38], [0.86, -0.46]]), u * 0.085, GILT, 3, 0.4);
  },
  // A loose end, and two fingers.
  pull: (c, u) => {
    const s = (p: Pt[]): Pt[] => p.map(([x, y]): Pt => [x * u, y * u]);
    stem(c, s([[0.2, -0.86], [0.05, -0.62], [0.3, -0.44], [0.46, -0.6], [0.3, -0.76], [0.08, -0.5], [-0.02, -0.16], [-0.06, 0.12], [-0.1, 0.8]]), u * 0.085, GILT, 3, 0.1);
    satin(c, s(swell([[0.84, 0.6], [0.56, 0.42], [0.28, 0.2], [0.0, 0.1]], (t) => 0.17 - 0.07 * t)), 0.5, u * 0.052, PALE, 6);
    satin(c, s(swell([[0.6, 0.74], [0.34, 0.6], [0.12, 0.4], [-0.02, 0.22]], (t) => 0.12 - 0.045 * t)), 0.5, u * 0.052, PALE, 8);
    for (const m of [-1, 0, 1]) stem(c, s([[-0.62 + m * 0.02, 0.28 + m * 0.24], [-0.34, 0.3 + m * 0.18]]), u * 0.07, GILT, 11 + m);
  },
  // In, and out, and in.
  sew: (c, u) => {
    const s = (p: Pt[]): Pt[] => p.map(([x, y]): Pt => [x * u, y * u]);
    const steel = { ...PALE, color: '#c9c6b8', shine: '#fff8e4' };
    for (const x of [-0.78, -0.36, 0.06]) stem(c, s([[x, 0.5], [x + 0.26, 0.5]]), u * 0.1, GILT, 5 + x);
    satin(c, s([[0.86, -0.72], [0.74, -0.8], [0.12, 0.36], [0.06, 0.6], [0.24, 0.42]]), 1.0, u * 0.05, steel, 5);
    stem(c, s([[0.78, -0.66], [0.42, -0.84], [0.0, -0.62], [-0.3, -0.24], [-0.62, -0.1], [-0.84, 0.16], [-0.78, 0.44]]), u * 0.08, GILT, 9, 0.1);
  },
  // Up under the lip of it, where it goes.
  hang: (c, u) => {
    const s = (p: Pt[]): Pt[] => p.map(([x, y]): Pt => [x * u, y * u]);
    satin(c, s([[-0.2, -0.82], [0.2, -0.82], [0.4, -0.44], [0.46, -0.02], [0.74, 0.22], [-0.74, 0.22], [-0.46, -0.02], [-0.4, -0.44]]), 0.12, u * 0.052, GILT, 4);
    stem(c, s([[-0.74, 0.22], [0.74, 0.22]]), u * 0.09, MADDER, 7);
    for (const m of [-1, 1]) {
      stem(c, s([[m * 0.42, 0.84], [m * 0.42, 0.46]]), u * 0.075, GILT, 9 + m, 0.5);
      stem(c, s([[m * 0.42, 0.36], [m * 0.27, 0.54]]), u * 0.075, GILT, 12 + m);
      stem(c, s([[m * 0.42, 0.36], [m * 0.57, 0.54]]), u * 0.075, GILT, 14 + m);
    }
    c.translate(0, -u * 0.12);
    clapper(c, u * 0.98, { ...PALE, hot: '#e9a63a', hotShine: '#ffe39a' }, 5, false);
  },
  // Out with it.
  say: (c, u) => {
    const s = (p: Pt[]): Pt[] => p.map(([x, y]): Pt => [x * u, y * u]);
    satin(c, s([[-0.62, 0.02], [-0.3, -0.2], [0, -0.14], [0.3, -0.2], [0.62, 0.02], [0.3, 0.38], [0, 0.46], [-0.3, 0.38]]), 0, u * 0.05, NIGHT, 5);
    satin(c, s([[-0.72, 0.02], [-0.34, -0.36], [-0.1, -0.4], [0, -0.32], [0.1, -0.4], [0.34, -0.36], [0.72, 0.02], [0.3, -0.12], [0, -0.06], [-0.3, -0.12]]), 1.5, u * 0.052, MADDER, 3);
    satin(c, s([[-0.72, 0.02], [-0.32, 0.26], [0, 0.32], [0.32, 0.26], [0.72, 0.02], [0.4, 0.52], [0, 0.64], [-0.4, 0.52]]), 1.5, u * 0.052, MADDER, 7);
    for (const [x, a] of [[-0.5, -2.1], [0, -1.57], [0.5, -1.04]] as const) stem(c, s([[x + Math.cos(a) * 0.12, -0.52 + Math.sin(a) * 0.1], [x + Math.cos(a) * 0.36, -0.52 + Math.sin(a) * 0.36]]), u * 0.075, GILT, 11 + x);
  },
};

const CLOTH: Record<Patch | Doing, readonly [[number, number, number], string, string]> = {
  lift: [[62, 72, 52], '#b7a47a', '#fff0c8'],
  drop: [[62, 72, 52], '#b7a47a', '#fff0c8'],
  throw: [[44, 54, 98], '#b7a47a', '#fff0c8'],
  say: [[196, 180, 142], '#7d2119', '#d4614c'],
  cut: [[44, 54, 98], '#b7a47a', '#fff0c8'],
  pull: [[62, 72, 52], '#b7a47a', '#fff0c8'],
  sew: [[44, 54, 98], '#b7a47a', '#fff0c8'],
  hang: [[118, 34, 26], '#c98a2c', '#ffdf8e'],
  ring: [[118, 34, 26], '#c98a2c', '#ffdf8e'],
  strike: [[44, 54, 98], '#b7a47a', '#fff0c8'],
  jump: [[44, 54, 98], '#b7a47a', '#fff0c8'],
  dodge: [[44, 54, 98], '#b7a47a', '#fff0c8'],
  glimpse: [[62, 72, 52], '#b7a47a', '#fff0c8'],
  pause: [[44, 54, 98], '#b7a47a', '#fff0c8'],
};

/** Room round the edge of each for its shadow and its loose ends. */
export const OUT = 8;

function canvas(size: number, scale: number): [HTMLCanvasElement, CanvasRenderingContext2D] {
  const el = document.createElement('canvas');
  el.width = el.height = Math.ceil(size * scale);
  el.style.width = el.style.height = `${size}px`;
  const c = el.getContext('2d') as CanvasRenderingContext2D;
  c.scale(scale, scale);
  c.translate(size / 2, size / 2);
  return [el, c];
}

/** One round of cloth, `r` across the middle to the edge, with its picture on it. */
export function patch(kind: Patch | Doing, r: number, scale: number): HTMLCanvasElement {
  const seed = (PATCHES as readonly string[]).indexOf(kind) * 13 + 2 + kind.length;
  return roundel(CLOTH[kind], seed, r, scale, kind in DOINGS ? DOINGS[kind as Doing] : PICTURES[kind as Patch]);
}

/** Any round of cloth at all: what it is, what it is hemmed with, and whatever `draw` works on it, in a space of `u` either way. */
export function roundel([cloth, thread, shine]: readonly [[number, number, number], string, string], seed: number, r: number, scale: number, draw: (c: CanvasRenderingContext2D, u: number) => void): HTMLCanvasElement {
  const [el, c] = canvas((r + OUT) * 2, scale);
  const round = (k: number): Path2D => {
    const p = new Path2D();
    for (let i = 0; i <= 48; i++) {
      const a = (i / 48) * Math.PI * 2;
      const q = k * (1 + 0.012 * Math.sin(a * 5 + seed) + 0.009 * Math.sin(a * 9 + seed * 2));
      p.lineTo(Math.cos(a) * q, Math.sin(a) * q);
    }
    p.closePath();
    return p;
  };
  c.save();
  c.shadowColor = 'rgba(4,4,14,0.72)';
  c.shadowBlur = 5 * scale;
  c.shadowOffsetY = 2.6 * scale;
  c.fillStyle = `rgb(${cloth.map((v) => Math.round(v * 0.6)).join(',')})`;
  c.fill(round(r));
  c.restore();
  c.save();
  c.clip(round(r));
  const pat = c.createPattern(weave(cloth, 2.1 * scale, 9), 'repeat') as CanvasPattern;
  pat.setTransform(new DOMMatrix().rotate(seed * 7).scale(1 / scale));
  c.fillStyle = pat;
  c.fillRect(-r, -r, r * 2, r * 2);
  // A little wadding underneath: it is higher in the middle, and the light comes from up and to the left.
  const up = c.createRadialGradient(-r * 0.32, -r * 0.42, r * 0.1, 0, 0, r * 1.04);
  up.addColorStop(0, 'rgba(255,236,196,0.24)');
  up.addColorStop(0.55, 'rgba(255,236,196,0.03)');
  up.addColorStop(0.8, 'rgba(8,6,20,0.12)');
  up.addColorStop(1, 'rgba(8,6,20,0.62)');
  c.fillStyle = up;
  c.fillRect(-r, -r, r * 2, r * 2);
  c.restore();
  // Over the edge and back, all the way round.
  const n = Math.round(r * 1.02);
  c.save();
  c.lineCap = 'round';
  for (const [style, w, off] of [['rgba(6,4,14,0.6)', r * 0.062, r * 0.018], [thread, r * 0.05, 0], [shine, r * 0.017, -r * 0.008]] as const) {
    c.strokeStyle = style;
    c.lineWidth = w;
    c.beginPath();
    for (let i = 0; i < n; i++) {
      const a = ((i + 0.3 * seeded(seed + i)) / n) * Math.PI * 2;
      const [x, y] = [Math.cos(a), Math.sin(a)];
      const to = 0.865 + 0.03 * seeded(seed + i * 3);
      c.moveTo(x * r * 0.985 + off, y * r * 0.985 + off);
      c.lineTo(x * r * to + off, y * r * to + off);
    }
    c.stroke();
    c.beginPath();
    c.arc(off, off, r * 0.978, 0, Math.PI * 2);
    c.stroke();
  }
  c.restore();
  c.save();
  draw(c, r * 0.8);
  c.restore();
  return el;
}

/** A felt hat with a feather in it, that somebody might like to put on. */
export const hat = (r: number, scale: number): HTMLCanvasElement =>
  roundel(CLOTH.jump, 31, r, scale, (c, u) => {
    const s = (p: Pt[]): Pt[] => p.map(([x, y]): Pt => [x * u, y * u]);
    satin(c, s([[-0.4, 0.22], [-0.42, -0.2], [-0.3, -0.42], [-0.06, -0.36], [0.16, -0.46], [0.36, -0.24], [0.4, 0.22]]), 0.12, u * 0.05, PALE, 5);
    satin(c, s([[-0.41, 0.06], [0, 0.12], [0.4, 0.06], [0.4, 0.24], [0, 0.3], [-0.41, 0.24]]), 1.45, u * 0.05, MADDER, 7);
    satin(c, s([[-0.86, 0.3], [-0.42, 0.2], [0, 0.29], [0.42, 0.2], [0.86, 0.26], [0.5, 0.46], [0, 0.54], [-0.5, 0.48]]), -0.06, u * 0.05, PALE, 3);
    satin(c, s(swell([[0.3, 0.1], [0.44, -0.24], [0.5, -0.56], [0.44, -0.82]], (t) => 0.02 + 0.1 * Math.sin(Math.PI * Math.min(1, t * 1.05)))), 0.7, u * 0.05, GILT, 9);
  });

/** Gold thread run round the edge of a patch: there is something here for whoever presses it. */
export function gilded(r: number, scale: number): HTMLCanvasElement {
  const [el, c] = canvas((r + OUT) * 2, scale);
  const n = Math.round(r / 3.1);
  c.lineCap = 'round';
  for (const [d, w, style] of [[1, 4.4, 'rgba(6,4,12,0.55)'], [0, 3.6, '#a8701c'], [-0.35, 2, '#ffd36b'], [-0.7, 0.8, '#fff4cd']] as const) {
    c.strokeStyle = style;
    c.lineWidth = w;
    c.beginPath();
    for (let i = 0; i < n; i++) {
      const [a, b] = [((i + 0.12) / n) * Math.PI * 2, ((i + 0.72) / n) * Math.PI * 2];
      const k = r + 3.6 + Math.sin(i * 1.9) * 0.4;
      c.moveTo(Math.cos(a) * k + d * 0.5, Math.sin(a) * k + d);
      c.arc(d * 0.5, d, k, a, b);
    }
    c.stroke();
  }
  return el;
}

/** Running stitch, once round, as far as the button will go. */
function tether(r: number, scale: number): HTMLCanvasElement {
  const [el, c] = canvas((r + OUT) * 2, scale);
  const n = Math.round(r / 2.9);
  c.lineCap = 'round';
  for (const [d, w, style] of [[1.2, 3.8, 'rgba(4,4,12,0.6)'], [0, 3, '#a9966b'], [-0.5, 1.1, '#f6e8c0']] as const) {
    c.strokeStyle = style;
    c.lineWidth = w;
    c.beginPath();
    for (let i = 0; i < n; i++) {
      const [a, b] = [((i + 0.16) / n) * Math.PI * 2, ((i + 0.7) / n) * Math.PI * 2];
      const k = r + Math.sin(i * 2.3) * 0.7;
      c.moveTo(Math.cos(a) * k + d * 0.4, Math.sin(a) * k + d);
      c.arc(d * 0.4, d, k, a, b);
    }
    c.stroke();
  }
  // The knot it is all tied to.
  c.fillStyle = 'rgba(4,4,12,0.6)';
  c.beginPath();
  c.ellipse(0.6, 1.4, 4.6, 4.1, 0.4, 0, 7);
  c.fill();
  c.fillStyle = '#7d2119';
  c.beginPath();
  c.ellipse(0, 0, 4.2, 3.7, 0.4, 0, 7);
  c.fill();
  return el;
}

/** Off somebody's coat: horn, with four holes in it. */
export function button(r: number, scale: number): HTMLCanvasElement {
  const [el, c] = canvas((r + OUT) * 2, scale);
  c.save();
  c.shadowColor = 'rgba(4,4,14,0.75)';
  c.shadowBlur = 6 * scale;
  c.shadowOffsetY = 3 * scale;
  c.fillStyle = '#3b2414';
  c.beginPath();
  c.arc(0, 0, r, 0, 7);
  c.fill();
  c.restore();
  const horn = c.createRadialGradient(-r * 0.35, -r * 0.45, r * 0.08, 0, 0, r * 1.02);
  horn.addColorStop(0, '#d9ab6a');
  horn.addColorStop(0.42, '#9a6431');
  horn.addColorStop(0.8, '#6a3d1c');
  horn.addColorStop(1, '#38200f');
  c.fillStyle = horn;
  c.beginPath();
  c.arc(0, 0, r, 0, 7);
  c.fill();
  // The grain goes across it, darker and lighter, as it went across the horn.
  c.save();
  c.beginPath();
  c.arc(0, 0, r * 0.985, 0, 7);
  c.clip();
  for (let i = 0; i < 17; i++) {
    const y = -r + (i / 16) * r * 2;
    c.strokeStyle = seeded(i * 3 + 1) > 0.5 ? `rgba(255,216,150,${0.05 + 0.13 * seeded(i)})` : `rgba(30,12,4,${0.08 + 0.2 * seeded(i)})`;
    c.lineWidth = r * (0.03 + 0.09 * seeded(i * 5));
    c.beginPath();
    c.moveTo(-r, y);
    c.bezierCurveTo(-r * 0.3, y + r * 0.22 * (seeded(i * 7) - 0.3), r * 0.3, y - r * 0.2 * seeded(i * 9), r, y + r * 0.1);
    c.stroke();
  }
  c.restore();
  // A rim, and a dish inside it.
  for (const [k, w, a, b] of [[0.93, 0.05, 'rgba(255,224,168,0.55)', 'rgba(20,8,2,0.5)'], [0.7, 0.05, 'rgba(20,8,2,0.55)', 'rgba(255,224,168,0.4)']] as const) {
    c.lineWidth = r * w;
    c.strokeStyle = a;
    c.beginPath();
    c.arc(0, 0, r * k, Math.PI * 0.95, Math.PI * 1.85);
    c.stroke();
    c.strokeStyle = b;
    c.beginPath();
    c.arc(0, 0, r * k, -Math.PI * 0.05, Math.PI * 0.85);
    c.stroke();
  }
  const d = r * 0.22;
  const holes: Pt[] = [[-d, -d], [d, -d], [d, d], [-d, d]];
  for (const [x, y] of holes) {
    c.fillStyle = '#140a05';
    c.beginPath();
    c.arc(x, y, r * 0.105, 0, 7);
    c.fill();
  }
  // Sewn on with whatever thread there was.
  c.lineCap = 'round';
  for (const [off, w, style] of [[r * 0.05, r * 0.14, 'rgba(12,4,2,0.6)'], [0, r * 0.12, '#8c2119'], [-r * 0.025, r * 0.045, '#e07a62']] as const) {
    c.strokeStyle = style;
    c.lineWidth = w;
    c.beginPath();
    for (const [a, b] of [[0, 2], [1, 3]] as const) {
      const [p, q] = [holes[a] as Pt, holes[b] as Pt];
      c.moveTo(p[0] + off, p[1] + off);
      c.lineTo(q[0] + off, q[1] + off);
    }
    c.stroke();
  }
  return el;
}

/** The yarn between the two, lying along x from 0 to `long`. */
export function yarn(long: number, scale: number): HTMLCanvasElement {
  const el = document.createElement('canvas');
  const high = 12;
  el.width = Math.ceil(long * scale);
  el.height = Math.ceil(high * scale);
  el.style.width = `${long}px`;
  el.style.height = `${high}px`;
  const c = el.getContext('2d') as CanvasRenderingContext2D;
  c.scale(scale, scale);
  for (const [y, w, style] of [[7.4, 4.6, 'rgba(4,4,12,0.5)'], [6, 4.2, '#7d2119'], [5.3, 1.6, '#cf5a45']] as const) {
    c.strokeStyle = style;
    c.lineWidth = w;
    c.beginPath();
    c.moveTo(0, y);
    c.lineTo(long, y);
    c.stroke();
  }
  c.strokeStyle = 'rgba(40,6,4,0.6)';
  c.lineWidth = 1;
  c.beginPath();
  for (let x = 0; x < long; x += 3.6) {
    c.moveTo(x, 8);
    c.lineTo(x + 2.4, 4);
  }
  c.stroke();
  return el;
}

/** What she is up to, as far as it concerns the patches. */
export interface Mood {
  /** There is a game going on, and it is being played by thumb. */
  on: boolean;
  /** Something is being looked at, and nobody wants thumbs in it. */
  away: boolean;
  /** She has stopped to listen. They are still there, for whoever wants to get on, but they aren't in the way. */
  faint: boolean;
  /** She is standing where the Tongue would do some good. */
  ready: boolean;
  /** She has it, to ring or to swing. */
  iron: boolean;
  /** There is a thread hanging off her, and it would come if it were pulled. */
  hanging: boolean;
  /** There is something tied to whatever is in front of her with a picture on it, and this is the one with the same picture. */
  wanted: Patch | null;
}

const CSS = `
.thumbs { position: absolute; inset: 0; z-index: 3; pointer-events: none; overflow: hidden; transition: opacity .18s ease; -webkit-user-select: none; user-select: none; }
.thumbs > * { position: absolute; left: 0; top: 0; will-change: transform; }
.thumbs canvas { position: absolute; }
.thumbs .patch { transition: opacity .3s ease; }
.thumbs .patch > .cloth { transition: transform .22s cubic-bezier(.2,.9,.3,1.5); }
.thumbs .patch.in > .cloth { transform: scale(.88) translateY(2px); transition-duration: .05s; }
.thumbs .gilt { opacity: 0; transition: opacity .2s ease; }
.thumbs .patch.ready .gilt { opacity: 1; animation: thumbs-round 9s linear infinite; }
.thumbs .patch.ready > .cloth { animation: thumbs-beat 1.1s ease-in-out infinite; }
.thumbs .patch.ready.in > .cloth { animation: none; }
@keyframes thumbs-round { to { transform: rotate(1turn); } }
@keyframes thumbs-beat { 0%, 100% { scale: 1; } 40% { scale: 1.07; } }
.still .thumbs .patch.ready .gilt, .still .thumbs .patch.ready > .cloth { animation: none; }
`;

let styled = false;

export class Patches {
  readonly el = document.createElement('div');
  private readonly glass: Glass;
  private readonly rounds = new Map<Patch, HTMLElement>();
  private ring: HTMLCanvasElement | null = null;
  private line: HTMLCanvasElement | null = null;
  private knob: HTMLCanvasElement | null = null;
  private out = 0;
  private lit = 0;
  private faint = false;
  private long = 1;

  constructor(glass: Glass) {
    this.glass = glass;
    this.el.className = 'thumbs';
    this.el.setAttribute('aria-hidden', 'true');
    this.el.style.opacity = '0';
    if (styled) return;
    const s = document.createElement('style');
    s.textContent = CSS;
    document.head.append(s);
    styled = true;
  }

  /** Sews them all on, wherever they go now. */
  sew(): void {
    const scale = Math.min(3, devicePixelRatio);
    const { patches, stick } = this.glass.sewn;
    this.rounds.clear();
    this.el.replaceChildren();
    this.ring = tether(stick.r, scale);
    this.long = stick.r;
    this.line = yarn(stick.r, scale);
    this.line.style.transformOrigin = '0 50%';
    this.knob = button(stick.r * 0.5, scale);
    this.el.append(this.ring, this.line, this.knob);
    for (const p of PATCHES) {
      const { x, y, r } = patches[p];
      const d = document.createElement('div');
      d.className = 'patch';
      const cloth = patch(p, r, scale);
      cloth.className = 'cloth';
      const gilt = p === 'pause' ? null : gilded(r, scale);
      if (gilt) gilt.className = 'gilt';
      d.append(cloth, ...(gilt ? [gilt] : []));
      d.style.width = d.style.height = `${(r + OUT) * 2}px`;
      d.style.transform = `translate(${x - r - OUT}px, ${y - r - OUT}px)`;
      this.el.append(d);
      this.rounds.set(p, d);
    }
  }

  /** What they cover, so that nothing worth reading is put under them. */
  boxes(): { x: number; y: number; w: number; h: number }[] {
    if (this.out < 0.5 || this.faint) return [];
    const { patches, stick } = this.glass.sewn;
    return [...PATCHES.map((p) => patches[p]), stick].map(({ x, y, r }) => ({ x, y: y + r, w: r * 2, h: r * 2 }));
  }

  update(dt: number, m: Mood): void {
    const on = m.on && !m.away;
    this.faint = m.faint;
    if (m.on && !this.rounds.size) this.sew();
    // They come one after another, and go all at once.
    this.out = on ? Math.min(1, this.out + dt / 0.55) : Math.max(0, this.out - dt / 0.16);
    const seen = m.on && this.out > 0 ? '1' : '0';
    if (this.el.style.opacity !== seen) this.el.style.opacity = seen;
    if (!m.on && this.out === 0) return;
    const { glass } = this;
    PATCHES.forEach((p, i) => {
      const d = this.rounds.get(p);
      if (!d) return;
      d.classList.toggle('in', glass.held(p));
      const gone = !m.iron && (p === 'ring' || p === 'strike') && p !== m.wanted;
      const here = this.out * 1.6 > 0.1 * i + 0.1 && on;
      d.style.opacity = here ? (m.faint ? '.13' : gone ? '.38' : '1') : '0';
    });
    for (const [p, d] of this.rounds) d.classList.toggle('ready', p === m.wanted || (p === 'ring' && m.ready && m.iron) || (p === 'glimpse' && m.hanging));
    const s = glass.stick;
    this.lit += ((s.on ? 1 : 0.72) - this.lit) * (1 - Math.exp(-dt * 14));
    const o = String(Math.round(this.lit * this.out * (m.faint ? 0.18 : 1) * 100) / 100);
    const { r } = glass.sewn.stick;
    for (const el of [this.ring, this.line, this.knob]) if (el) el.style.opacity = o;
    if (this.ring) this.ring.style.transform = `translate(${s.ox - r - OUT}px, ${s.oy - r - OUT}px)`;
    const far = Math.hypot(s.x - s.ox, s.y - s.oy);
    if (this.line) this.line.style.transform = `translate(${s.ox}px, ${s.oy - 6}px) rotate(${Math.atan2(s.y - s.oy, s.x - s.ox)}rad) scaleX(${far / this.long})`;
    if (this.knob) this.knob.style.transform = `translate(${s.x - r * 0.5 - OUT}px, ${s.y - r * 0.5 - OUT}px) rotate(${(s.x - s.ox) / r}rad)`;
  }
}
