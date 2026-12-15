import { beforeAll, describe, expect, it } from 'vitest';
import { islaSantosGeo, islaSantosSpec } from '../mapData';
import { pointInPolygon } from '../../math/geom2d';
import { SURFACE, TerrainModel } from './terrain';

/** FNV-1a over the raw bytes of a typed array — cheap structural fingerprint. */
function fingerprint(a: ArrayBufferView): number {
  const b = new Uint8Array(a.buffer, a.byteOffset, a.byteLength);
  let h = 0x811c9dc5;
  for (let i = 0; i < b.length; i++) {
    h ^= b[i]!;
    h = Math.imul(h, 0x01000193);
  }
  return h >>> 0;
}

describe('TerrainModel', () => {
  const spec = islaSantosSpec();
  const geo = islaSantosGeo();
  let T: TerrainModel;

  beforeAll(() => {
    T = TerrainModel.build(spec, geo, 1337);
  });

  it('is deterministic: same seed → identical grids, different seed → different detail', () => {
    const again = TerrainModel.build(spec, geo, 1337);
    expect(fingerprint(again.h)).toBe(fingerprint(T.h));
    expect(fingerprint(again.coast)).toBe(fingerprint(T.coast));
    const other = TerrainModel.build(spec, geo, 7);
    expect(fingerprint(other.h)).not.toBe(fingerprint(T.h));
    // Spec-anchored features do not depend on the seed.
    expect(other.height(-3400, 5300)).toBeCloseTo(6, 1);
  });

  it('restores bit-identically from a snapshot (worker hand-off)', () => {
    const copy = TerrainModel.fromSnapshot(spec, geo, T.snapshot());
    for (let i = 0; i < 200; i++) {
      const x = -7000 + i * 70, z = -7000 + i * 69;
      expect(copy.height(x, z)).toBe(T.height(x, z));
    }
  });

  it('builds the macro grid in reasonable time', () => {
    // Measured in this container: ~0.55–0.85 s. The bound only catches pathological regressions.
    expect(T.buildMs).toBeLessThan(4000);
  });

  it('puts Mt. Corona at its spec elevation and makes it the highest point', () => {
    const [px, pz] = spec.elevation.peaks[0]!.position;
    const summit = T.height(px, pz);
    expect(Math.abs(summit - 1352)).toBeLessThan(15);
    let max = -Infinity;
    for (let z = -8000; z <= 8000; z += 50) for (let x = -7000; x <= 7000; x += 50) max = Math.max(max, T.height(x, z));
    expect(max).toBeLessThan(summit + 25);
  });

  it('flattens spec zones to their target elevation', () => {
    for (const zone of spec.zones) {
      if (zone.flattenTo === undefined) continue;
      // Polygon centroid is inside for these convex zones.
      const cx = zone.polygon.reduce((a, p) => a + p[0], 0) / zone.polygon.length;
      const cz = zone.polygon.reduce((a, p) => a + p[1], 0) / zone.polygon.length;
      expect(Math.abs(T.height(cx, cz) - zone.flattenTo), zone.id).toBeLessThan(0.5);
    }
  });

  it('carves basins under every water body and keeps their shores at the surface', () => {
    for (const w of spec.waterBodies) {
      const cx = w.polygon.reduce((a, p) => a + p[0], 0) / w.polygon.length;
      const cz = w.polygon.reduce((a, p) => a + p[1], 0) / w.polygon.length;
      if (!geo.waterBodyAt(cx, cz)) continue; // centroid on an island (harbor)
      expect(T.height(cx, cz), `${w.id} bottom`).toBeLessThan(w.surface - 0.2);
      expect(T.waterLevelAt(cx, cz), `${w.id} level`).toBe(w.surface);
    }
    expect(T.waterLevelAt(1600, 6200)).toBeNull(); // Terminal Island is dry land
    expect(T.waterLevelAt(0, 0)).toBeNull();
  });

  it('drops the seabed away offshore and keeps the land above the sea', () => {
    const near = T.height(-6700, 500), far = T.height(-7900, 500);
    expect(near).toBeLessThan(0);
    expect(far).toBeLessThan(near - 10);
    for (const p of spec.pois) expect(T.height(p.position[0], p.position[1]), p.id).toBeGreaterThan(0.5);
  });

  it('is continuous (no seams) — tiny steps produce tiny height changes', () => {
    let worst = 0;
    for (let i = 0; i < 4000; i++) {
      const x = -6500 + ((i * 7919) % 13000), z = -7300 + ((i * 104729) % 14500);
      const d = Math.abs(T.height(x + 0.05, z) - T.height(x, z)) + Math.abs(T.height(x, z + 0.05) - T.height(x, z));
      worst = Math.max(worst, d);
    }
    // A seam would show up as a jump; a 5 cm step on even an 85° sea cliff changes < 0.6 m.
    expect(worst).toBeLessThan(0.6);
  });

  it('classifies surfaces sensibly', () => {
    expect(T.surfaceAt(0, 300)).toBe(SURFACE.Urban); // downtown
    expect([SURFACE.Sand]).toContain(T.surfaceAt(-6520, 600)); // Vespucci beach at the waterline
    const summit = T.surfaceAt(500, -5900);
    expect([SURFACE.Rock, SURFACE.Cliff, SURFACE.DryGrass, SURFACE.Dirt]).toContain(summit);
    // Wetlands: every dry sample of the reserve, well away from open water, is low marsh.
    const reserve = spec.zones.find((zn) => zn.kind === 'wetlands')!;
    let n = 0, marsh = 0;
    for (let z = -4400; z <= -1900; z += 50) {
      for (let x = 4900; x <= 6400; x += 50) {
        if (!pointInPolygon(x, z, reserve.polygon) || !geo.isLand(x, z) || T.coastDistance(x, z) < 60) continue;
        n++;
        expect(T.height(x, z), `wetlands ${x},${z} low`).toBeLessThan(5);
        if ([SURFACE.Mud, SURFACE.Grass].includes(T.surfaceAt(x, z) as 0 | 6)) marsh++;
      }
    }
    expect(n).toBeGreaterThan(50);
    expect(marsh / n).toBeGreaterThan(0.9);
    const w = new Float32Array(8);
    T.surfaceWeights(100, 100, T.height(100, 100), 1, w);
    expect(w.reduce((a, b) => a + b, 0)).toBeCloseTo(1, 4);
  });
});
