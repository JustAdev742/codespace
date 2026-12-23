/** Writes the display face from its centre-line drawings. Run with `npm run font`. */
import { writeFileSync, mkdirSync } from 'node:fs';
import opentype from 'opentype.js';
import { GLYPHS, SPACE, STRIP, advance, glyphQuads } from '../src/type/glyphs.ts';

const UNIT = 1000 / 9.4;
const OUT = new URL('../src/assets/', import.meta.url);

const glyph = (name: string, unicode: number | undefined, width: number, quads: number[][]) => {
  const path = new opentype.Path();
  for (const q of quads) {
    // Clockwise outlines, as PostScript expects for filled shapes.
    let area = 0;
    for (let i = 0; i < 4; i++) {
      const j = (i + 1) % 4;
      area += q[i * 2]! * q[j * 2 + 1]! - q[j * 2]! * q[i * 2 + 1]!;
    }
    const order = area > 0 ? [0, 3, 2, 1] : [0, 1, 2, 3];
    order.forEach((k, i) => {
      const x = Math.round(q[k * 2]! * UNIT), y = Math.round((q[k * 2 + 1]! + STRIP / 2) * UNIT);
      if (i === 0) path.moveTo(x, y); else path.lineTo(x, y);
    });
    path.close();
  }
  return new opentype.Glyph({ name, unicode, advanceWidth: Math.round(width * UNIT), path });
};

const glyphs = [
  glyph('.notdef', undefined, 5, [[0.6, 0, 4.4, 0, 4.4, 6, 0.6, 6]]),
  glyph('space', 32, SPACE, []),
  glyph('uni00A0', 160, SPACE, []),
];
for (const ch of Object.keys(GLYPHS)) {
  const code = ch.codePointAt(0)!;
  const name = `uni${code.toString(16).toUpperCase().padStart(4, '0')}`;
  glyphs.push(glyph(name, code, advance(ch), glyphQuads(ch)));
  if (/[A-Z]/.test(ch)) glyphs.push(glyph(`uni${(code + 32).toString(16).toUpperCase().padStart(4, '0')}`, code + 32, advance(ch), glyphQuads(ch)));
}
for (const [alias, code] of [["'", 0x2019], ["'", 0x2018], ['"', 0x201c], ['"', 0x201d], ['-', 0x2013]] as const) {
  glyphs.push(glyph(`uni${code.toString(16).toUpperCase()}`, code, advance(alias), glyphQuads(alias)));
}

const font = new opentype.Font({
  familyName: 'Creasefall Fold', styleName: 'Regular',
  unitsPerEm: 1000, ascender: 900, descender: -200, glyphs,
});
mkdirSync(OUT, { recursive: true });
const bytes = Buffer.from(font.toArrayBuffer());
writeFileSync(new URL('creasefall-fold.otf', OUT), bytes);
console.log(`creasefall-fold.otf: ${glyphs.length} glyphs, ${bytes.length} bytes`);
