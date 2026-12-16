import { beforeAll, describe, expect, it } from 'vitest';
import type { BuildingPlan, Lot } from '../../../shared/world/gen/cityTypes';
import { generateWorld, type WorldCell, type WorldData } from '../../../shared/world/gen/world';
import { islaSantosGeo, islaSantosSpec } from '../../../shared/world/mapData';
import { BUILDING_MAX_LOD, buildBuildings, wallFacing } from './buildingBuild';
import { CLS, FACING, SIGN_COUNT, signOf, STYLE_IDS, USE_CODE } from './facadeStyles';
import type { MeshData } from './meshBuilder';

type Vec2 = [number, number];

function rect(x0: number, z0: number, x1: number, z1: number): Vec2[] {
  // Counter-clockwise in (x, z): positive signed area.
  return [[x0, z0], [x1, z0], [x1, z1], [x0, z1]];
}

function lot(poly: Vec2[], tags: number[]): Lot {
  return { id: '1:0', block: 1, poly, tags, frontEdge: tags.find((t) => t >= 0) ?? -1, frontage: 10, ox: 0, oz: 0, ux: 1, uz: 0, district: 'downtown', archetype: 'core', wealth: 0.5, density: 0.5, area: 100, use: 'commercial' } as unknown as Lot;
}

function plan(o: Partial<BuildingPlan> & { footprint: Vec2[] }): BuildingPlan {
  const height = o.height ?? 12;
  const groundY = o.groundY ?? 10;
  return {
    id: '1:0:0', lot: '1:0', block: 1, district: 'downtown', kind: 'lowrise', baseY: groundY - 0.4, groundY, height, floors: 3, groundFloorH: 4.6, floorH: 3.1,
    styleId: 'low_brick', roof: 'flat', landmarkId: null, name: null, groundFloor: 'shop',
    parts: [{ footprint: o.footprint, y0: groundY - 0.4, y1: groundY + height, roof: o.roof ?? 'flat' }], boxes: [], driveway: null,
    entrance: [(o.footprint[0]![0] + o.footprint[1]![0]) / 2, o.footprint[0]![1]],
    ...o,
  } as BuildingPlan;
}

function cell(buildings: BuildingPlan[], lots: Lot[] = []): WorldCell {
  return { cx: 0, cz: 0, x0: 0, z0: 0, x1: 256, z1: 256, lots, buildings, boxes: [], decks: [], edges: [], ms: 0 };
}

const CLASSES = new Set<number>(Object.values(CLS));

/** Structural checks every building mesh must pass; returns counts by class. */
function check(m: MeshData): Map<number, number> {
  const pos = m.attributes.position!.array, nrm = m.attributes.normal!.array;
  const fa = m.attributes.fa!.array, fb = m.attributes.fb!.array, fc = m.attributes.fc!.array, tint = m.attributes.tint!.array;
  expect(m.attributes.normal!.itemSize).toBe(3);
  expect(m.attributes.fa!.itemSize).toBe(4);
  expect(m.attributes.fb!.itemSize).toBe(4);
  expect(m.attributes.fc!.itemSize).toBe(4);
  expect(m.attributes.tint!.itemSize).toBe(3);
  const n = m.vertexCount;
  expect(n).toBeGreaterThan(0);
  expect(m.index.length % 3).toBe(0);
  const byClass = new Map<number, number>();
  for (let v = 0; v < n; v++) {
    for (let k = 0; k < 3; k++) {
      expect(Number.isFinite(pos[v * 3 + k])).toBe(true);
      expect(Number.isFinite(tint[v * 3 + k])).toBe(true);
      expect(tint[v * 3 + k]).toBeGreaterThanOrEqual(0);
    }
    for (let k = 0; k < 4; k++) {
      expect(Number.isFinite(fa[v * 4 + k])).toBe(true);
      expect(Number.isFinite(fb[v * 4 + k])).toBe(true);
      expect(Number.isFinite(fc[v * 4 + k])).toBe(true);
    }
    const l = Math.hypot(nrm[v * 3]!, nrm[v * 3 + 1]!, nrm[v * 3 + 2]!);
    expect(Math.abs(l - 1)).toBeLessThan(2e-3);
    const cls = fa[v * 4 + 3]!;
    expect(CLASSES.has(cls)).toBe(true);
    byClass.set(cls, (byClass.get(cls) ?? 0) + 1);
    // Style index in the table; the seed is a multiple of 1/1024; storeys are at least 2.2 m.
    const style = fb[v * 4]!;
    expect(Number.isInteger(style) && style >= 0 && style < STYLE_IDS.length).toBe(true);
    expect(Number.isInteger(fb[v * 4 + 1]! * 1024)).toBe(true);
    expect(fb[v * 4 + 2]!).toBeGreaterThanOrEqual(2.2);
    expect(fb[v * 4 + 3]!).toBeGreaterThanOrEqual(2.2);
    if (cls === CLS.Wall) {
      // Walls: position along the wall within its length; whole bays and units; a legal facing.
      const len = fa[v * 4 + 2]!;
      expect(fa[v * 4]!).toBeGreaterThanOrEqual(-1e-3);
      expect(fa[v * 4]!).toBeLessThanOrEqual(len + 1e-3);
      expect(Number.isInteger(fc[v * 4]!) && fc[v * 4]! >= 0).toBe(true);
      expect(Number.isInteger(fc[v * 4 + 1]!) && fc[v * 4 + 1]! >= 0).toBe(true);
      // fc.w = use + 16 · facing + 64 · the sign number of the wall's first shop.
      const flags = fc[v * 4 + 3]!;
      expect(Number.isInteger(flags)).toBe(true);
      const sign = Math.floor(flags / 64);
      expect(sign).toBeGreaterThanOrEqual(0);
      expect(sign).toBeLessThan(SIGN_COUNT);
      expect([FACING.Party, FACING.Secondary, FACING.Street]).toContain(Math.floor((flags % 64) / 16));
      expect(Object.values(USE_CODE)).toContain(flags % 16);
    }
  }
  // Every triangle is wound counter-clockwise seen from the side its normal points to.
  for (let t = 0; t < m.index.length; t += 3) {
    const a = m.index[t]!, b = m.index[t + 1]!, c = m.index[t + 2]!;
    expect(Math.max(a, b, c)).toBeLessThan(n);
    const ux = pos[b * 3]! - pos[a * 3]!, uy = pos[b * 3 + 1]! - pos[a * 3 + 1]!, uz = pos[b * 3 + 2]! - pos[a * 3 + 2]!;
    const vx = pos[c * 3]! - pos[a * 3]!, vy = pos[c * 3 + 1]! - pos[a * 3 + 1]!, vz = pos[c * 3 + 2]! - pos[a * 3 + 2]!;
    const gx = uy * vz - uz * vy, gy = uz * vx - ux * vz, gz = ux * vy - uy * vx;
    const area = Math.hypot(gx, gy, gz);
    if (area < 1e-6) continue;
    const dot = (gx * nrm[a * 3]! + gy * nrm[a * 3 + 1]! + gz * nrm[a * 3 + 2]!) / area;
    expect(dot).toBeGreaterThan(0.5);
  }
  return byClass;
}

function tris(m: MeshData | null): number {
  return m ? m.index.length / 3 : 0;
}

describe('wallFacing', () => {
  // A 20 × 20 lot whose north side (z = 0) is on a road.
  const L = lot(rect(0, 0, 20, 20), [7, -1, -1, -1]);

  it('a wall looking at the road side is a street front, however far back it stands', () => {
    expect(wallFacing(L, 10, 0.5, 0, -1)).toBe(FACING.Street);
    expect(wallFacing(L, 10, 9, 0, -1)).toBe(FACING.Street);
  });

  it('a wall on a side without a road is a party wall on the line and a secondary front behind it', () => {
    expect(wallFacing(L, 20, 10, 1, 0)).toBe(FACING.Party);
    expect(wallFacing(L, 19.5, 10, 1, 0)).toBe(FACING.Party);
    expect(wallFacing(L, 15, 10, 1, 0)).toBe(FACING.Secondary);
    expect(wallFacing(L, 10, 12, 0, 1)).toBe(FACING.Secondary);
  });

  it('buildings without a lot show a street front all round', () => {
    expect(wallFacing(null, 0, 0, 1, 0)).toBe(FACING.Street);
  });
});

describe('buildBuildings (synthetic)', () => {
  // A three-storey brick shop building filling the front of its lot.
  const L = lot(rect(20, 20, 44, 50), [7, -1, -1, -1]);
  const shop = plan({ footprint: rect(20, 20, 44, 36), height: 4.6 + 2 * 3.1 });
  const C = cell([shop], [L]);

  it('builds a valid mesh with walls, a flat roof, a parapet and shopfront detail', () => {
    const m = buildBuildings(C, 0)!;
    const by = check(m);
    expect(by.get(CLS.Wall)).toBe(16);
    expect(by.get(CLS.RoofFlat)).toBeGreaterThan(0);
    expect(by.get(CLS.Trim)).toBeGreaterThan(0);
    expect(by.get(CLS.Sign)).toBeGreaterThan(0);
    // The parapet stands above the roof.
    expect(m.maxY).toBeGreaterThan(shop.groundY + shop.height + 0.3);
    expect(m.minY).toBeCloseTo(shop.groundY - 0.4, 5);
  });

  it('gives the street wall shop units and the entrance, and no openings to party walls', () => {
    const m = buildBuildings(C, 0)!;
    const fa = m.attributes.fa!.array, fc = m.attributes.fc!.array, nrm = m.attributes.normal!.array;
    const seen = new Map<string, { units: number; door: number; facing: number; use: number; bays: number }>();
    for (let v = 0; v < m.vertexCount; v++) {
      if (fa[v * 4 + 3] !== CLS.Wall) continue;
      const key = `${Math.round(nrm[v * 3]!)},${Math.round(nrm[v * 3 + 2]!)}`;
      const flags = fc[v * 4 + 3]!;
      seen.set(key, { bays: fc[v * 4]!, units: fc[v * 4 + 1]!, door: fc[v * 4 + 2]!, facing: Math.floor((flags % 64) / 16), use: flags % 16 });
    }
    const street = seen.get('0,-1')!;
    expect(street.facing).toBe(FACING.Street);
    expect(street.use).toBe(USE_CODE.shop);
    // 24 m less the solid margins, in 6 m units; the door is within the wall.
    expect(street.units).toBe(4);
    expect(street.door).toBeGreaterThan(1);
    expect(street.door).toBeLessThan(23);
    expect(street.bays).toBeGreaterThan(4);
    // East and west walls stand on the lot line: party walls. The back wall faces the yard.
    expect(seen.get('1,0')!.facing).toBe(FACING.Party);
    expect(seen.get('-1,0')!.facing).toBe(FACING.Party);
    expect(seen.get('0,1')!.facing).toBe(FACING.Secondary);
    expect(seen.get('0,1')!.units).toBe(0);
    expect(seen.get('0,1')!.door).toBe(-1);
  });

  it('is deterministic', () => {
    const a = buildBuildings(C, 0)!, b = buildBuildings(C, 0)!;
    expect(a.vertexCount).toBe(b.vertexCount);
    for (const k of Object.keys(a.attributes)) expect(Array.from(a.attributes[k]!.array.subarray(0, 600))).toEqual(Array.from(b.attributes[k]!.array.subarray(0, 600)));
  });

  it('sheds detail with LOD and keeps the same shop signs from LOD 0 to LOD 1', () => {
    const t = [0, 1, 2, 3].map((l) => tris(buildBuildings(C, l)));
    expect(t[0]!).toBeGreaterThan(t[1]!);
    expect(t[1]!).toBeGreaterThan(t[2]!);
    // A 10.8 m building is not part of the skyline.
    expect(t[3]!).toBe(0);
    expect(buildBuildings(C, BUILDING_MAX_LOD + 1)).toBeNull();
    const signs = (l: number): number[] => {
      const m = buildBuildings(C, l)!;
      const fa = m.attributes.fa!.array;
      const out = new Set<number>();
      for (let v = 0; v < m.vertexCount; v++) if (fa[v * 4 + 3] === CLS.Sign) out.add(fa[v * 4 + 2]!);
      return [...out].sort((x, y) => x - y);
    };
    expect(signs(0).length).toBeGreaterThan(0);
    expect(signs(1)).toEqual(signs(0));
  });

  it('hangs over every shop the sign its wall announces to the material', () => {
    // The material shows the shop that matches the sign: it gets the first unit's sign number
    // in fc.w and derives the others with signOf(), so the boards must follow the same rule.
    const m = buildBuildings(C, 0)!;
    const fa = m.attributes.fa!.array, fc = m.attributes.fc!.array;
    const announced = new Set<number>(), boards = new Set<number>();
    for (let v = 0; v < m.vertexCount; v++) {
      const cls = fa[v * 4 + 3]!;
      if (cls === CLS.Sign) boards.add(fa[v * 4 + 2]!);
      if (cls !== CLS.Wall) continue;
      const units = fc[v * 4 + 1]!, flags = fc[v * 4 + 3]!;
      if (Math.floor((flags % 64) / 16) !== FACING.Street) continue;
      for (let k = 0; k < units; k++) announced.add(signOf(Math.floor(flags / 64), k));
    }
    expect(boards.size).toBeGreaterThan(0);
    for (const b of boards) expect(announced.has(b), `sign ${b}`).toBe(true);
    // Neighbouring shops never share a sign.
    for (let first = 0; first < SIGN_COUNT; first += 17) expect(new Set(Array.from({ length: 12 }, (_, k) => signOf(first, k))).size).toBe(12);
  });

  it('leaves the coarsest cells to the far city, and keeps towers whole at the level before', () => {
    const tower = plan({ id: '1:0:1', kind: 'tower', styleId: 'glass_blue', footprint: rect(100, 100, 140, 130), height: 120, floors: 30, groundFloor: 'office_lobby', groundFloorH: 4.6, floorH: 3.9 });
    expect(buildBuildings(cell([shop, tower], [L]), 3)).toBeNull();
    const m = buildBuildings(cell([shop, tower], [L]), 2)!;
    check(m);
    expect(m.maxY).toBeGreaterThan(tower.groundY + 119);
  });

  it('builds every roof type without degenerate data', () => {
    const roofs = ['flat', 'gable', 'hip', 'pyramid', 'curved', 'sawtooth', 'dome', 'none', 'spire', 'helipad'] as const;
    for (const roof of roofs) {
      const b = plan({ id: `1:0:${roof}`, lot: null, kind: roof === 'gable' || roof === 'hip' ? 'house' : 'landmark', styleId: roof === 'gable' || roof === 'hip' ? 'house_spanish' : 'civic_concrete', footprint: rect(60, 60, 150, 130), height: roof === 'gable' || roof === 'hip' ? 6.2 : 40, roof, groundFloor: roof === 'gable' ? 'residential' : 'civic' });
      for (let l = 0; l <= 2; l++) {
        const m = buildBuildings(cell([b]), l)!;
        check(m);
        if (roof === 'gable' || roof === 'hip' || roof === 'pyramid' || roof === 'curved' || roof === 'sawtooth') expect(m.maxY).toBeGreaterThan(b.groundY + b.height + 1);
      }
    }
  });

  it('adds balconies to styles that have them, on street fronts only', () => {
    const flats = plan({ id: '1:0:2', kind: 'midrise', styleId: 'mid_stucco', footprint: rect(20, 20, 44, 36), height: 4.6 + 5 * 3.1, floors: 6, groundFloor: 'shop' });
    const m = buildBuildings(cell([flats], [L]), 0)!;
    const by = check(m);
    expect((by.get(CLS.Railing) ?? 0) + (by.get(CLS.Glass) ?? 0)).toBeGreaterThan(0);
    // Balcony geometry only projects from the street wall (z < 20).
    const pos = m.attributes.position!.array, fa = m.attributes.fa!.array;
    for (let v = 0; v < m.vertexCount; v++) {
      if (fa[v * 4 + 3] !== CLS.Railing && fa[v * 4 + 3] !== CLS.Glass) continue;
      expect(pos[v * 3 + 2]!).toBeLessThanOrEqual(20 + 1e-3);
    }
    const none = buildBuildings(cell([flats], [L]), 1)!;
    expect(check(none).get(CLS.Railing) ?? 0).toBe(0);
  });
});

describe('buildBuildings (Isla Santos, seed 1)', () => {
  let W: WorldData;
  beforeAll(() => {
    W = generateWorld(islaSantosSpec(), islaSantosGeo(), 1);
  });

  it('knows every style the city generator emits and builds valid meshes for real cells', () => {
    const unknown = new Set<string>();
    let cells = 0, buildings = 0, triangles = 0, ms = 0, worst = 0;
    // A spread of cells: the centre, then a coarse grid over the island.
    const picks: Array<[number, number]> = [];
    for (let cz = -2; cz <= 2; cz++) for (let cx = -2; cx <= 2; cx++) picks.push([cx, cz]);
    for (let cz = -30; cz <= 30; cz += 5) for (let cx = -30; cx <= 30; cx += 5) picks.push([cx, cz]);
    for (const [cx, cz] of picks) {
      let c: WorldCell;
      try {
        c = W.cell(cx, cz);
      } catch {
        continue;
      }
      if (c.buildings.length) {
        for (const b of c.buildings) if (!STYLE_IDS.includes(b.styleId)) unknown.add(`${b.kind}/${b.styleId}`);
        const t0 = performance.now();
        const m = buildBuildings(c, 0);
        const dt = performance.now() - t0;
        ms += dt;
        worst = Math.max(worst, dt);
        cells++;
        buildings += c.buildings.length;
        triangles += tris(m);
        if (m && cells % 6 === 0) check(m);
        if (m) {
          // Nothing is built outside a generous margin round the cell, and nothing below sea level −50.
          const pos = m.attributes.position!.array;
          for (let v = 0; v < m.vertexCount; v += 97) {
            expect(pos[v * 3]!).toBeGreaterThan(-400);
            expect(pos[v * 3]!).toBeLessThan(656);
            expect(pos[v * 3 + 1]!).toBeGreaterThan(-50);
          }
          expect(tris(buildBuildings(c, 1))).toBeLessThanOrEqual(tris(m));
          expect(tris(buildBuildings(c, 2))).toBeLessThanOrEqual(tris(buildBuildings(c, 1)));
        }
      }
      W.releaseCell(cx, cz);
    }
    console.info(
      `[world] buildBuildings LOD 0: ${cells} cells, ${buildings} buildings, ${triangles} triangles ` +
        `(${(triangles / Math.max(1, cells)).toFixed(0)} per cell), ${(ms / Math.max(1, cells)).toFixed(2)} ms per cell, worst ${worst.toFixed(1)} ms`,
    );
    expect([...unknown]).toEqual([]);
    expect(cells).toBeGreaterThan(20);
  });
});
