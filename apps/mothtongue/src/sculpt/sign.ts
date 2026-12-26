// Painting words on things. The letters are the ones everything else is sewn with, done with a brush instead.

import { hash } from '../render/noise.ts';
import { LAYER, laid } from '../render/textures.ts';
import { glyph, setLine } from '../ui/font.ts';
import { quad, type Face } from './mason.ts';
import type { Skinned } from './mesh.ts';
import type { Skin } from './shape.ts';

/**
 * Paint glows by this much for every metre its capitals are high, which is far too little for anybody to see. It is how
 * whoever makes the plainer copies of things can tell what is writing, and how big: writing can't be made any plainer.
 */
export const PRINT = 1e-5;

/** A brush, for whoever can't be trusted with a picture and has been asked for one anyway. Everything is so far out from the board. */
export interface Brush {
  disc(s: number, y: number, r: number, skin: Skin, d: number, squash?: number): void;
  /** Whatever is inside these, which go round the way a clock doesn't, and don't go in anywhere. */
  patch(round: readonly (readonly [s: number, y: number])[], skin: Skin, d: number): void;
  bar(a: readonly [number, number], b: readonly [number, number], wide: number, skin: Skin, d: number): void;
}
export function brushOn(into: Skinned, f: Face): Brush {
  const patch: Brush['patch'] = (round, skin, d) => {
    const p = round.map(([s, y]) => f.at(s, y, d));
    for (let i = 1; i < p.length - 1; i += 2) quad(into, [p[0]!, p[i]!, p[i + 1]!, p[i + 2] ?? p[i + 1]!], f.n, skin, { shade: 0.95 });
  };
  return {
    patch,
    disc: (s, y, r, skin, d, squash = 1) => patch(Array.from({ length: 14 }, (_, i) => [s + Math.cos((i / 14) * Math.PI * 2) * r, y + Math.sin((i / 14) * Math.PI * 2) * r * squash] as const), skin, d),
    bar: ([as, ay], [bs, by], wide, skin, d) => {
      const l = Math.hypot(bs - as, by - ay) || 1;
      const [x, y] = [(-(by - ay) / l) * (wide / 2), ((bs - as) / l) * (wide / 2)];
      patch([[as - x, ay - y], [bs - x, by - y], [bs + x, by + y], [as + x, ay + y]], skin, d);
    },
  };
}

/** One stroke, or as many as it takes: a brush has to be lifted, or turned, at every sharp corner, or it goes round it on its edge. */
function turned(stroke: readonly (readonly [number, number])[]): (readonly [number, number])[][] {
  const out: (readonly [number, number])[][] = [[stroke[0]!]];
  for (let i = 1; i < stroke.length; i++) {
    const [a, b, c] = [stroke[i - 1]!, stroke[i]!, stroke[i + 1]];
    out.at(-1)!.push(b);
    if (!c) continue;
    const [ax, ay, bx, by] = [b[0] - a[0], b[1] - a[1], c[0] - b[0], c[1] - b[1]];
    if (ax * bx + ay * by < 0.55 * Math.hypot(ax, ay) * Math.hypot(bx, by)) out.push([b]);
  }
  return out;
}

/** A signwriter's brush is flat, and is held like this all the way through a word: going down it is broad, and going across it isn't. */
const HELD = 0.56;
const NIB = [Math.cos(HELD), Math.sin(HELD)] as const;

/** One line of writing on a face: the middle of it, the line it stands on, how tall a capital is, and how far out the paint is. */
export function letters(into: Skinned, f: Face, text: string, s: number, y: number, high: number, d: number, skin: Skin, wide: number): void {
  const line = setLine(text);
  const k = high / 14;
  const from = s - (line.width * k) / 2;
  let n = 0;
  for (const g of line.glyphs)
    for (const stroke of glyph(g.ch).strokes.flatMap(turned)) {
      n++;
      const base = into.position.length / 3;
      const last = stroke.length - 1;
      stroke.forEach((p, i) => {
        const a = stroke[Math.max(0, i - 1)]!;
        const b = stroke[Math.min(last, i + 1)]!;
        const l = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1;
        const [dx, dy] = [(b[0] - a[0]) / l, (b[1] - a[1]) / l];
        const across = dx * NIB[1] - dy * NIB[0];
        const w = wide * (0.56 + 1.06 * Math.abs(across)) * (0.95 + 0.1 * hash(n * 7 + i));
        // Where it is put down and where it is taken up, there is the shape of the brush.
        const slip = i > 0 && i < last ? 0 : Math.max(-0.95, Math.min(0.95, (dx * NIB[0] + dy * NIB[1]) / (Math.abs(across) < 0.05 ? Math.sign(across || 1) * 0.05 : across)));
        const [sx, sy] = [(-dy + dx * slip) * w, (dx + dy * slip) * w];
        for (const m of [1, -1]) {
          into.position.push(...f.at(from + (g.x + p[0]) * k + sx * m, y + p[1] * k + sy * m, d));
          into.normal.push(...f.n);
          const t = 0.86 + 0.24 * hash(n * 3 + i);
          into.color.push(skin.color[0] * t, skin.color[1] * t, skin.color[2] * t);
          into.surf.push(laid(LAYER[skin.layer], skin.way), skin.scale, skin.rough, skin.fuzz);
          into.bake.push(0.95, PRINT * high);
          into.skinIndex.push(0, 0, 0, 0);
          into.skinWeight.push(1, 0, 0, 0);
        }
      });
      for (let i = 0; i < last; i++) {
        const v = base + i * 2;
        into.index.push(v, v + 1, v + 2, v + 1, v + 3, v + 2);
        into.index.push(v, v + 2, v + 1, v + 1, v + 2, v + 3);
      }
    }
}
