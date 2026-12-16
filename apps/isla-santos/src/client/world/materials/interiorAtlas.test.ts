import { describe, expect, it } from 'vitest';
import { SIGN_COUNT, SIGN_STEP, signOf } from '../build/facadeStyles';
import { INTERIOR_GLSL, pickRow } from './facadeInterior';
import {
  ATLAS_H, ATLAS_W, BACK_COLS, BACK_DRAWERS, BACK_ROWS, CATEGORIES, DECAL_COLS, DECAL_DRAWERS, DECAL_ROWS, DISPLAY_COLS, DISPLAY_DRAWERS, DISPLAY_ROWS, FLOOR,
  LOBBY_ROW0, LOBBY_ROWS, MODULE_H, MODULE_W, moduleCell, NONE, shopTable, TABLE_H, TABLE_W, TRADE_CATEGORY, tradeCategory,
} from './interiorAtlas';
import { signSpec, signTrade } from './signAtlas';

const VARIANTS = 4;

describe('interior atlas layout', () => {
  it('fits the three kinds of picture on the canvas without overlap', () => {
    expect(ATLAS_W).toBe(BACK_COLS * MODULE_W);
    expect(DISPLAY_COLS * MODULE_W).toBe(ATLAS_W);
    expect(DECAL_COLS * MODULE_W * 2).toBe(ATLAS_W);
    expect(ATLAS_H).toBe((BACK_ROWS + DISPLAY_ROWS) * MODULE_H + (DECAL_ROWS * MODULE_H) / 2);
    // A power of two both ways, so every mip level keeps the cells apart.
    expect(Math.log2(ATLAS_W) % 1).toBe(0);
    expect(Math.log2(ATLAS_H) % 1).toBe(0);
  });

  it('gives every variant of every drawer its own cell', () => {
    for (const [drawers, cols, rows] of [[BACK_DRAWERS, BACK_COLS, BACK_ROWS], [DISPLAY_DRAWERS, DISPLAY_COLS, DISPLAY_ROWS], [DECAL_DRAWERS, DECAL_COLS, DECAL_ROWS]] as const) {
      const seen = new Set<string>();
      for (let d = 0; d < drawers; d++) {
        for (let v = 0; v < VARIANTS; v++) {
          const [c, r] = moduleCell(d + drawers * v, drawers, cols);
          expect(c).toBeGreaterThanOrEqual(0);
          expect(c).toBeLessThan(cols);
          expect(r).toBeGreaterThanOrEqual(0);
          expect(r).toBeLessThan(rows);
          seen.add(`${c},${r}`);
        }
      }
      expect(seen.size).toBe(drawers * VARIANTS);
    }
  });
});

describe('shop table', () => {
  const t = shopTable();
  const at = (row: number, i: number): number[] => Array.from(t.subarray((row * TABLE_W + i) * 4, (row * TABLE_W + i) * 4 + 4));

  it('has a column per sign and per lobby, with entries the shader can use', () => {
    expect(t.length).toBe(TABLE_W * TABLE_H * 4);
    expect(TABLE_W).toBe(SIGN_COUNT + LOBBY_ROWS.length);
    expect(LOBBY_ROW0).toBe(SIGN_COUNT);
    const floors = new Set<number>(Object.values(FLOOR));
    for (let i = 0; i < TABLE_W; i++) {
      for (const b of at(0, i)) expect(b).toBeLessThan(BACK_DRAWERS * VARIANTS);
      for (const d of at(1, i)) expect(d === NONE || d < DISPLAY_DRAWERS * VARIANTS).toBe(true);
      const [floor, , neon, poster] = at(2, i);
      expect(floors.has(floor!)).toBe(true);
      expect(neon === NONE || neon! < DECAL_DRAWERS * VARIANTS).toBe(true);
      expect(poster === NONE || poster! < DECAL_DRAWERS * VARIANTS).toBe(true);
    }
    // Lobbies have nothing on the glass and no paint.
    for (let i = SIGN_COUNT; i < TABLE_W; i++) {
      expect(at(2, i)[2]).toBe(NONE);
      expect(at(2, i)[3]).toBe(NONE);
      expect(at(3, i)).toEqual([0, 0, 0, 0]);
    }
  });

  it('is the same every time', () => {
    expect(Array.from(shopTable())).toEqual(Array.from(t));
  });

  it('shows behind the glass what the sign says', () => {
    // Every trade on a sign is a known kind of shop (no silent fallback)...
    const trades = new Set(Array.from({ length: SIGN_COUNT }, (_, i) => signTrade(i)));
    for (const trade of trades) expect(TRADE_CATEGORY[trade], trade).toBeDefined();
    // ...and the column of a sign holds that kind's back wall.
    const backs = ['goods', 'bottles', 'boxes', 'cooler', 'bins', 'counter', 'barback', 'rail', 'spines', 'pegboard', 'screens', 'washers', 'frames', 'booth', 'lifts', 'feature'];
    for (let i = 0; i < SIGN_COUNT; i++) {
      const cat = CATEGORIES[tradeCategory(signTrade(i))];
      expect(at(0, i).map((b) => backs[b % BACK_DRAWERS])).toEqual([...cat.back]);
    }
    // A bookshop has bookcases, a laundry washing machines.
    expect(CATEGORIES[tradeCategory('Librería')].back).toContain('spines');
    expect(CATEGORIES[tradeCategory('Laundry')].back).toContain('washers');
  });

  it("paints most shopfronts in their sign's background colour", () => {
    let painted = 0;
    for (let i = 0; i < SIGN_COUNT; i++) {
      const [r, g, b, flag] = at(3, i);
      expect(`#${[r, g, b].map((c) => c!.toString(16).padStart(2, '0')).join('')}`).toBe(signSpec(i).background);
      expect(flag === 0 || flag === 255).toBe(true);
      if (flag === 255) painted++;
    }
    expect(painted).toBeGreaterThan(SIGN_COUNT * 0.45);
    expect(painted).toBeLessThan(SIGN_COUNT * 0.8);
  });

  it('has every kind of lobby', () => {
    for (const kind of ['lobby', 'hotel', 'bank']) expect(LOBBY_ROWS).toContain(kind);
  });
});

describe('interior shader source', () => {
  it('picks lobby columns evenly', () => {
    expect(pickRow([4], 'h')).toBe('4.0');
    expect(pickRow([3, 7], 'h')).toBe('h < 0.5 ? 3.0 : 7.0');
    expect(pickRow([0, 1, 2], 'h')).toMatch(/^h < 0\.3333\d* \? 0\.0 : h < 0\.6666\d* \? 1\.0 : 2\.0$/);
  });

  it('numbers the shops of a wall the way the builder numbers their signs', () => {
    expect(INTERIOR_GLSL).toContain(`mod(vFSign + ${SIGN_STEP}.0 * k, ${SIGN_COUNT}.0)`);
    expect(signOf(100, 3)).toBe((100 + 3 * SIGN_STEP) % SIGN_COUNT);
    // No reserved words of the shading language as names (a past mistake: "flat").
    expect(INTERIOR_GLSL).not.toMatch(/\b(float|vec[234]|bool|int)\s+(flat|smooth|centroid|sample|patch|input|output|filter|common|active|half|fixed|long|short|double|cast|namespace|using)\b/);
  });
});
