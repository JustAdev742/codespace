import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { SIGN_COUNT, signSpec } from '../materials/signAtlas';
import { FACADE_LAYERS, FACADE_STYLES, PATTERN, SIGN_COLS, SIGN_ROWS, STYLE_IDS, STYLE_TEXELS, styleAt, styleIndex, styleTable } from './facadeStyles';

describe('facade styles', () => {
  it('packs one row of texels per style, all finite', () => {
    const t = styleTable();
    expect(t.length).toBe(STYLE_IDS.length * STYLE_TEXELS * 4);
    for (const v of t) expect(Number.isFinite(v)).toBe(true);
    // Row 0 starts with the wall layer and pattern of the first style.
    expect(t[0]).toBe(styleAt(0).wall);
    expect(t[1]).toBe(styleAt(0).pattern);
  });

  it('every style uses existing layers and leaves a real window at every storey height in use', () => {
    const patterns = new Set<number>(Object.values(PATTERN));
    for (const id of STYLE_IDS) {
      const s = FACADE_STYLES[id]!;
      expect(s.wall).toBeGreaterThanOrEqual(0);
      expect(s.wall).toBeLessThan(FACADE_LAYERS.length);
      expect(s.pitched).toBeLessThan(FACADE_LAYERS.length);
      expect(patterns.has(s.pattern)).toBe(true);
      expect(s.tints.length).toBeGreaterThan(0);
      expect(s.roofTints.length).toBeGreaterThan(0);
      expect(s.pitchedTints.length).toBeGreaterThan(0);
      expect(s.bay).toBeGreaterThan(1);
      if (s.pattern === PATTERN.None || s.pattern === PATTERN.Containers) continue;
      // The material resolves sill and head the same way (fSillHead in facadeMaterial.ts):
      // negative values count down from the next floor line, then both are kept in the storey.
      for (const h of [2.2, 2.6, 3.1, 3.5, 3.9, 4.6, 8, 12]) {
        let sill = s.sill < 0 ? h + s.sill : s.sill;
        let head = s.head <= 0 ? h + s.head : Math.min(s.head, h - 0.3);
        sill = Math.min(Math.max(sill, 0), Math.max(h - 0.9, 0));
        head = Math.min(Math.max(head, sill + 0.4), Math.max(h - 0.05, sill + 0.4));
        expect(head - sill, `${id} at storey height ${h}`).toBeGreaterThan(0.399);
        expect(head, `${id} at storey height ${h}`).toBeLessThanOrEqual(h);
      }
      // At the storey heights a style is meant for, the window is the designed one, not a clamp.
      const design = s.sill < 0 || s.head <= 0 ? 4.6 : 3.1;
      const sill0 = s.sill < 0 ? design + s.sill : s.sill, head0 = s.head <= 0 ? design + s.head : Math.min(s.head, design - 0.3);
      expect(head0 - sill0, `${id} designed window`).toBeGreaterThan(0.8);
      expect(s.winW).toBeGreaterThan(0.2);
      expect(s.winW).toBeLessThanOrEqual(1);
      expect(s.panes[0]).toBeGreaterThanOrEqual(1);
      expect(s.panes[1]).toBeGreaterThanOrEqual(1);
    }
  });

  it('falls back by building kind for unknown style ids', () => {
    expect(styleIndex('glass_blue', 'tower')).toBe(STYLE_IDS.indexOf('glass_blue'));
    expect(styleIndex('no_such_style', 'house')).toBe(STYLE_IDS.indexOf('house_ranch'));
    expect(styleIndex('no_such_style', 'no_such_kind')).toBe(0);
  });

  it('has both texture maps of every layer on disk', () => {
    const dir = fileURLToPath(new URL('../../../../public/assets/textures/facade/', import.meta.url));
    for (const l of FACADE_LAYERS) {
      expect(existsSync(`${dir}${l.file}_diff_1k.jpg`), `${l.file} albedo`).toBe(true);
      expect(existsSync(`${dir}${l.file}_nor_gl_1k.jpg`), `${l.file} normal`).toBe(true);
    }
  });
});

describe('shop signs', () => {
  it('fills the atlas with distinct, lettered signs', () => {
    expect(SIGN_COUNT).toBe(SIGN_COLS * SIGN_ROWS);
    const seen = new Set<string>();
    for (let i = 0; i < SIGN_COUNT; i++) {
      const s = signSpec(i);
      expect(s.main.trim().length).toBeGreaterThan(2);
      expect(s.background).toMatch(/^#[0-9a-f]{6}$/);
      expect(s.ink).not.toBe(s.background);
      seen.add(`${s.main}|${s.sub}`);
      // Deterministic.
      expect(signSpec(i)).toEqual(s);
    }
    expect(seen.size).toBe(SIGN_COUNT);
  });
});
