/**
 * Creasefall Fold: a unicase display face drawn as strips of paper folded at every corner.
 *
 * Each glyph is a set of centre lines on a grid 6 units tall. A strip runs along every line and is
 * cut at each corner along the mitre, leaving a hairline where a real fold would catch the light.
 * The same outlines feed the UI font, the canvas HUD and the lettering that stands in the world.
 */

export interface Glyph {
  /** Width between the outermost centre lines. */
  w: number;
  /** Polylines as flat x, y lists, y up. */
  s: number[][];
}

export const STRIP = 1.24;
export const FOLD_GAP = 0.13;
export const CAP = 6;
const MITRE = 0.66;

const g = (w: number, ...s: number[][]): Glyph => ({ w, s });

export const GLYPHS: Record<string, Glyph> = {
  A: g(4.2, [0, 0, 0, 4, 2.1, 6, 4.2, 4, 4.2, 0], [0.75, 2, 3.45, 2]),
  B: g(4, [0, 0, 0, 6, 3.1, 6, 4, 5.1, 4, 3.9, 3.1, 3.1, 0.75, 3.1], [3.6, 2.35, 4, 1.9, 4, 0.9, 3.1, 0, 0.75, 0]),
  C: g(3.8, [3.8, 4.5, 3.8, 5.2, 3, 6, 1, 6, 0, 5, 0, 1, 1, 0, 3, 0, 3.8, 0.8, 3.8, 1.5]),
  D: g(4, [0.75, 0, 2.5, 0, 4, 1.5, 4, 4.5, 2.5, 6, 0, 6, 0, 0]),
  E: g(3.5, [3.5, 6, 0, 6, 0, 0, 3.5, 0], [0.75, 3.05, 2.9, 3.05]),
  F: g(3.4, [3.4, 6, 0, 6, 0, 0], [0.75, 2.85, 2.8, 2.85]),
  G: g(4, [3.9, 4.6, 3.9, 5.2, 3.1, 6, 1, 6, 0, 5, 0, 1, 1, 0, 4, 0, 4, 2.9, 2.1, 2.9]),
  H: g(4, [0, 0, 0, 6], [4, 0, 4, 6], [0.75, 3, 3.25, 3]),
  I: g(0, [0, 0, 0, 6]),
  J: g(3.3, [0, 1.7, 0, 0.9, 0.9, 0, 2.4, 0, 3.3, 0.9, 3.3, 6]),
  K: g(3.9, [0, 0, 0, 6], [3.7, 6, 0.95, 3.1, 3.9, 0]),
  L: g(3.3, [0, 6, 0, 0, 3.3, 0]),
  M: g(5.2, [0, 0, 0, 6, 2.6, 2.7, 5.2, 6, 5.2, 0]),
  N: g(4.2, [0, 0, 0, 6, 4.2, 0, 4.2, 6]),
  O: g(4.2, [2.1, 0, 1, 0, 0, 1, 0, 5, 1, 6, 3.2, 6, 4.2, 5, 4.2, 1, 3.2, 0, 2.1, 0]),
  P: g(3.9, [0, 0, 0, 6, 2.9, 6, 3.9, 5, 3.9, 3.5, 2.9, 2.5, 0.75, 2.5]),
  Q: g(4.2, [2.1, 0, 1, 0, 0, 1, 0, 5, 1, 6, 3.2, 6, 4.2, 5, 4.2, 1, 3.2, 0, 2.1, 0], [2.7, 1.8, 4.7, -0.5]),
  R: g(3.9, [0, 0, 0, 6, 2.9, 6, 3.9, 5, 3.9, 3.6, 2.9, 2.6, 0.75, 2.6], [2, 1.85, 3.8, 0]),
  S: g(3.7, [3.7, 4.7, 3.7, 5.1, 2.8, 6, 0.9, 6, 0, 5.1, 0, 4.1, 0.9, 3.2, 2.8, 2.9, 3.7, 2, 3.7, 0.9, 2.8, 0, 0.9, 0, 0, 0.9, 0, 1.3]),
  T: g(4, [0, 6, 4, 6], [2, 5.25, 2, 0]),
  U: g(4, [0, 6, 0, 1, 1, 0, 3, 0, 4, 1, 4, 6]),
  V: g(4.2, [0, 6, 0, 3.4, 2.1, 0, 4.2, 3.4, 4.2, 6]),
  W: g(5.6, [0, 6, 0, 0, 2.8, 3.1, 5.6, 0, 5.6, 6]),
  X: g(4, [0, 6, 4, 0], [4, 6, 2.55, 3.85], [1.45, 2.15, 0, 0]),
  Y: g(4.2, [0, 6, 0, 4.6, 2.1, 2.6, 4.2, 4.6, 4.2, 6], [2.1, 1.75, 2.1, 0]),
  Z: g(3.8, [0, 6, 3.8, 6, 0, 0, 3.8, 0]),
  0: g(3.8, [1.9, 0, 0.9, 0, 0, 0.9, 0, 5.1, 0.9, 6, 2.9, 6, 3.8, 5.1, 3.8, 0.9, 2.9, 0, 1.9, 0]),
  1: g(3.8, [0.5, 4.5, 2, 6, 2, 0], [0.4, 0, 1.25, 0], [2.75, 0, 3.6, 0]),
  2: g(3.8, [0, 4.6, 0, 5.1, 0.9, 6, 2.9, 6, 3.8, 5.1, 3.8, 3.8, 0, 0, 3.8, 0]),
  3: g(3.8, [0, 6, 3.7, 6, 1.8, 3.5, 2.9, 3.5, 3.8, 2.6, 3.8, 0.9, 2.9, 0, 0.9, 0, 0, 0.9, 0, 1.2]),
  4: g(3.8, [2.9, 0, 2.9, 6, 0, 2.2, 0, 1.5, 2.15, 1.5], [3.65, 1.5, 4, 1.5]),
  5: g(3.8, [3.6, 6, 0.2, 6, 0.2, 3.5, 2.9, 3.5, 3.8, 2.6, 3.8, 0.9, 2.9, 0, 0.9, 0, 0, 0.9, 0, 1.1]),
  6: g(3.8, [3.4, 6, 1.4, 6, 0, 4.6, 0, 0.9, 0.9, 0, 2.9, 0, 3.8, 0.9, 3.8, 2.6, 2.9, 3.5, 0.75, 3.5]),
  7: g(3.8, [0, 6, 3.8, 6, 1.3, 0]),
  8: g(3.8, [1.9, 3.25, 0.9, 3.25, 0.2, 4, 0.2, 5.2, 0.95, 6, 2.85, 6, 3.6, 5.2, 3.6, 4, 2.9, 3.25, 1.9, 3.25], [0.4, 2.45, 0, 2, 0, 0.9, 0.9, 0, 2.9, 0, 3.8, 0.9, 3.8, 2, 3.4, 2.45]),
  9: g(3.8, [0.4, 0, 2.4, 0, 3.8, 1.4, 3.8, 5.1, 2.9, 6, 0.9, 6, 0, 5.1, 0, 3.4, 0.9, 2.5, 3.05, 2.5]),
  '.': g(0, [0, -0.62, 0, 0.62]),
  ',': g(0.3, [0.3, 0.62, 0.3, -0.3, -0.2, -1.4]),
  ':': g(0, [0, 0.4, 0, 1.6], [0, 3.4, 0, 4.6]),
  ';': g(0.3, [0.3, 0.62, 0.3, -0.3, -0.2, -1.4], [0.3, 3.4, 0.3, 4.6]),
  '!': g(0, [0, 6, 0, 2.2], [0, 0.62, 0, -0.62]),
  '?': g(3.5, [0, 4.7, 0, 5.1, 0.9, 6, 2.6, 6, 3.5, 5.1, 3.5, 4.2, 1.75, 2.9, 1.75, 1.9], [1.75, 0.62, 1.75, -0.62]),
  "'": g(0, [0, 6.6, 0, 4.7]),
  '"': g(1.7, [0, 6.6, 0, 4.7], [1.7, 6.6, 1.7, 4.7]),
  '-': g(2.2, [0, 3, 2.2, 3]),
  '+': g(3.6, [0, 3, 3.6, 3], [1.8, 5.1, 1.8, 3.75], [1.8, 2.25, 1.8, 0.9]),
  '/': g(2.6, [0, -0.6, 2.6, 6.6]),
  '%': g(4.8, [4.2, 6.2, 0.6, -0.2], [0, 6.62, 0, 4.4], [4.8, 1.6, 4.8, -0.62]),
  '&': g(4.3, [4.3, 0, 0.9, 4.1, 0.9, 5.2, 1.6, 6, 2.4, 6, 3.1, 5.2, 3.1, 4.6, 0, 2.2, 0, 0.8, 0.8, 0, 2.2, 0, 4.2, 2.4]),
  '(': g(1.2, [1.2, 6.8, 0, 5.2, 0, 0.8, 1.2, -0.8]),
  ')': g(1.2, [0, 6.8, 1.2, 5.2, 1.2, 0.8, 0, -0.8]),
  '#': g(4, [1, 0, 1, 6], [3, 0, 3, 6], [-0.5, 2, 0.25, 2], [1.75, 2, 2.25, 2], [3.75, 2, 4.5, 2], [-0.5, 4, 0.25, 4], [1.75, 4, 2.25, 4], [3.75, 4, 4.5, 4]),
  '×': g(3, [0, 4.5, 3, 1.5], [3, 4.5, 2.15, 3.65], [0.85, 2.35, 0, 1.5]),
};

export const SIDE = 0.52;
export const SPACE = 2.7;

/** Total advance of a glyph in grid units. */
export const advance = (ch: string): number => {
  if (ch === ' ') return SPACE;
  const glyph = GLYPHS[ch];
  return glyph ? glyph.w + STRIP + SIDE * 2 : SPACE;
};

const cache = new Map<string, number[][]>();

/** Convex quads (x, y pairs) for a glyph, with its origin at the left of its advance box. */
export function glyphQuads(ch: string): number[][] {
  const hit = cache.get(ch);
  if (hit) return hit;
  const glyph = GLYPHS[ch];
  const quads: number[][] = [];
  if (glyph) {
    const ox = SIDE + STRIP / 2;
    const h = STRIP / 2;
    for (const line of glyph.s) {
      const n = line.length / 2;
      const px = (i: number) => line[i * 2]! + ox, py = (i: number) => line[i * 2 + 1]!;
      const closed = px(0) === px(n - 1) && py(0) === py(n - 1) && n > 3;
      const dir = (i: number): [number, number] => {
        const dx = px(i + 1) - px(i), dy = py(i + 1) - py(i);
        const l = Math.hypot(dx, dy);
        return [dx / l, dy / l];
      };
      /** Offset along segment `i` at its joint with segment `j`, for the left (+h) side. */
      const shear = (i: number, j: number, atEnd: boolean): number => {
        const a = dir(i), b = dir(j);
        const [from, to] = atEnd ? [a, b] : [b, a];
        const turn = Math.atan2(from[0] * to[1] - from[1] * to[0], from[0] * to[0] + from[1] * to[1]);
        return Math.tan(turn / 2) * h * (atEnd ? -1 : 1);
      };
      for (let i = 0; i < n - 1; i++) {
        const [dx, dy] = dir(i);
        const nx = -dy, ny = dx;
        const before = i > 0 ? i - 1 : closed ? n - 2 : -1;
        const after = i < n - 2 ? i + 1 : closed ? 0 : -1;
        const collinear = (j: number) => { const d = dir(j); return Math.abs(d[0] * dy - d[1] * dx) < 1e-6; };
        let s0 = 0, s1 = 0, g0 = 0, g1 = 0;
        if (before >= 0) { s0 = shear(i, before, false); g0 = collinear(before) ? -0.01 : FOLD_GAP / 2 / Math.cos(Math.atan2(Math.abs(s0), h)); }
        if (after >= 0) { s1 = shear(i, after, true); g1 = collinear(after) ? -0.01 : FOLD_GAP / 2 / Math.cos(Math.atan2(Math.abs(s1), h)); }
        const x0 = px(i) + dx * g0, y0 = py(i) + dy * g0;
        const x1 = px(i + 1) - dx * g1, y1 = py(i + 1) - dy * g1;
        // Sharp corners are clipped, or N and W would grow spikes.
        const a0 = Math.max(s0, -MITRE), b0 = Math.max(-s0, -MITRE);
        const a1 = Math.min(s1, MITRE), b1 = Math.min(-s1, MITRE);
        quads.push([
          x0 + nx * h + dx * a0, y0 + ny * h + dy * a0,
          x0 - nx * h + dx * b0, y0 - ny * h + dy * b0,
          x1 - nx * h + dx * b1, y1 - ny * h + dy * b1,
          x1 + nx * h + dx * a1, y1 + ny * h + dy * a1,
        ]);
      }
    }
  }
  cache.set(ch, quads);
  return quads;
}

export function measure(text: string): number {
  let w = 0;
  for (const ch of text.toUpperCase()) w += advance(ch);
  return w;
}
