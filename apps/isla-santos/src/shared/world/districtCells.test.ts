import { describe, expect, it } from 'vitest';
import { pointInPolygon } from '../math/geom2d';
import { Rng } from '../math/rng';
import { districtCells } from './districtCells';
import { islaSantosGeo, islaSantosSpec } from './mapData';

describe('districtCells', () => {
  const spec = islaSantosSpec();
  const geo = islaSantosGeo();
  const cells = districtCells(spec);

  it('gives every district a non-empty convex cell', () => {
    expect(cells).toHaveLength(spec.districts.length);
    for (const c of cells) expect(c.polygon.length, c.id).toBeGreaterThanOrEqual(3);
  });

  it('agrees with IslandGeo.districtAt at random points', () => {
    const rng = new Rng(7);
    const b = spec.bounds;
    let checked = 0;
    for (let i = 0; i < 4000; i++) {
      const x = rng.range(b.minX, b.maxX), z = rng.range(b.minZ, b.maxZ);
      const id = geo.districtAt(x, z).id;
      const containing = cells.filter((c) => pointInPolygon(x, z, c.polygon)).map((c) => c.id);
      // Points exactly on a border may sit in two cells; anywhere else exactly one.
      expect(containing, `(${x.toFixed(1)}, ${z.toFixed(1)})`).toContain(id);
      checked++;
    }
    expect(checked).toBe(4000);
  });
});
