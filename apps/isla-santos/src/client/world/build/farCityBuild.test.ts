import { describe, expect, it } from 'vitest';
import { islaSantosGeo, islaSantosSpec } from '../../../shared/world/mapData';
import { generateWorld, type WorldData } from '../../../shared/world/gen/world';
import { STREAM_CELL } from '../streaming/planner';
import { buildBuildingList, lotsById } from './buildingBuild';
import { buildFarChunk, FAR_CHUNK, FAR_CHUNK_CELLS, FAR_CHUNKS, FAR_ORIGIN, FAR_SKIRT, farBoxFaces, farChunkOrigin, farChunkTransfers, type FarChunkData } from './farCityBuild';
import { CLS } from './facadeStyles';
import { FAR_GRID } from './terrainBuild';

let cached: WorldData | null = null;
function world(): WorldData {
  cached ??= generateWorld(islaSantosSpec(), islaSantosGeo(), 1);
  return cached;
}

/** The chunk that holds world point (x, z). */
function chunkAt(x: number, z: number): { kx: number; kz: number } {
  return { kx: Math.floor((Math.floor(x / STREAM_CELL) - FAR_ORIGIN.cx) / FAR_CHUNK_CELLS), kz: Math.floor((Math.floor(z / STREAM_CELL) - FAR_ORIGIN.cz) / FAR_CHUNK_CELLS) };
}

interface NearWall {
  normal: [number, number, number];
  corners: Array<{ position: [number, number, number]; fa: number[]; fb: number[]; fc: number[]; tint: number[] }>;
}

/** The wall quads (class Wall) of a near mesh, and its top faces by class. */
function nearWalls(mesh: NonNullable<ReturnType<typeof buildBuildingList>>): NearWall[] {
  const A = mesh.attributes;
  const pos = A.position!.array, nor = A.normal!.array, fa = A.fa!.array, fb = A.fb!.array, fc = A.fc!.array, tint = A.tint!.array;
  const out: NearWall[] = [];
  // Faces are emitted as fans of 4 fresh vertices: walk them in fours.
  for (let v = 0; v + 3 < mesh.vertexCount; v += 4) {
    if (fa[v * 4 + 3] !== CLS.Wall || Math.abs(nor[v * 3 + 1]!) > 0.01) continue;
    const corners = [0, 1, 2, 3].map((k) => {
      const i = v + k;
      return {
        position: [pos[i * 3]!, pos[i * 3 + 1]!, pos[i * 3 + 2]!] as [number, number, number],
        fa: [...fa.subarray(i * 4, i * 4 + 4)], fb: [...fb.subarray(i * 4, i * 4 + 4)], fc: [...fc.subarray(i * 4, i * 4 + 4)], tint: [...tint.subarray(i * 3, i * 3 + 3)],
      };
    });
    out.push({ normal: [nor[v * 3]!, nor[v * 3 + 1]!, nor[v * 3 + 2]!], corners });
  }
  return out;
}

describe('far city chunks', () => {
  it('cover the same cells as the far terrain grid', () => {
    const cellsX = Math.floor((FAR_GRID.x0 + (FAR_GRID.nx - 1) * FAR_GRID.spacing) / STREAM_CELL) - Math.floor(FAR_GRID.x0 / STREAM_CELL);
    const cellsZ = Math.floor((FAR_GRID.z0 + (FAR_GRID.nz - 1) * FAR_GRID.spacing) / STREAM_CELL) - Math.floor(FAR_GRID.z0 / STREAM_CELL);
    expect(FAR_CHUNKS.nx * FAR_CHUNK_CELLS).toBeGreaterThanOrEqual(cellsX);
    expect(FAR_CHUNKS.nz * FAR_CHUNK_CELLS).toBeGreaterThanOrEqual(cellsZ);
    expect((FAR_CHUNKS.nx - 1) * FAR_CHUNK_CELLS).toBeLessThan(cellsX);
    expect((FAR_CHUNKS.nz - 1) * FAR_CHUNK_CELLS).toBeLessThan(cellsZ);
    // Mask columns and rows are stored in a byte.
    expect(FAR_CHUNKS.nx * FAR_CHUNK_CELLS).toBeLessThanOrEqual(256);
    expect(FAR_CHUNKS.nz * FAR_CHUNK_CELLS).toBeLessThanOrEqual(256);
    expect(farChunkOrigin(0, 0)).toEqual({ x0: FAR_ORIGIN.cx * STREAM_CELL, z0: FAR_ORIGIN.cz * STREAM_CELL });
    expect(FAR_CHUNK).toBe(1024);
  });

  it('hold one box per part of every building of their cells, once', () => {
    const W = world();
    const { kx, kz } = chunkAt(0, 0);
    const d = buildFarChunk(W, kx, kz);
    let parts = 0, buildings = 0, odd = 0;
    for (let j = 0; j < FAR_CHUNK_CELLS; j++) {
      for (let i = 0; i < FAR_CHUNK_CELLS; i++) {
        const cell = W.cell(FAR_ORIGIN.cx + kx * FAR_CHUNK_CELLS + i, FAR_ORIGIN.cz + kz * FAR_CHUNK_CELLS + j);
        buildings += cell.buildings.length;
        for (const b of cell.buildings) {
          const boxes = b.parts.filter((p) => p.footprint.length >= 3 && p.y1 - p.y0 >= 0.3);
          if (boxes.some((p) => p.footprint.length !== 4)) odd++;
          else parts += boxes.length;
        }
      }
    }
    expect(buildings).toBeGreaterThan(200);
    expect(d.buildings).toBe(buildings);
    expect(d.count).toBe(parts);
    expect(d.extras.length).toBe(odd);
    for (const a of [d.a, d.b, d.c, d.d, d.e, d.f, d.g]) expect(a.length).toBe(d.count * 4);
    // The same chunk twice gives the same bytes.
    const again = buildFarChunk(W, kx, kz);
    expect(again.count).toBe(d.count);
    expect([...again.a]).toEqual([...d.a]);
    expect([...again.d]).toEqual([...d.d]);
    expect([...again.f]).toEqual([...d.f]);
    // Bounds hold every box.
    for (let n = 0; n < d.count; n++) {
      const o = n * 4;
      expect(d.a[o + 2]!).toBeGreaterThanOrEqual(d.minY);
      expect(d.a[o + 3]!).toBeLessThanOrEqual(d.maxY);
      const r = Math.hypot(d.b[o + 2]!, d.b[o + 3]!);
      expect(d.a[o]! - r).toBeGreaterThanOrEqual(-d.overhang - 1e-3);
      expect(d.a[o]! + r).toBeLessThanOrEqual(FAR_CHUNK + d.overhang + 1e-3);
      expect(d.a[o + 1]! - r).toBeGreaterThanOrEqual(-d.overhang - 1e-3);
      expect(d.a[o + 1]! + r).toBeLessThanOrEqual(FAR_CHUNK + d.overhang + 1e-3);
      // The owner cell is one of the chunk's.
      const mi = d.f[o + 3]!, mj = d.g[o + 3]!;
      expect(Math.floor(mi / FAR_CHUNK_CELLS)).toBe(kx);
      expect(Math.floor(mj / FAR_CHUNK_CELLS)).toBe(kz);
    }
    expect(new Set(farChunkTransfers(d)).size).toBe(7 + d.extras.length * (Object.keys(d.extras[0]?.mesh.attributes ?? {}).length + 1));
  });

  it('give every wall the data the near mesh gives it', () => {
    const W = world();
    let walls = 0, matched = 0, tops = 0;
    const tested = new Set<string>();
    // Downtown towers, a terraced district and a suburb of houses.
    for (const [x, z] of [[0, 0], [-1555, 296], [1306, 1207], [-3200, 2400], [2600, -1500]] as const) {
      const { kx, kz } = chunkAt(x, z);
      if (tested.has(`${kx},${kz}`)) continue;
      tested.add(`${kx},${kz}`);
      const d = buildFarChunk(W, kx, kz);
      let n = 0;
      for (let j = 0; j < FAR_CHUNK_CELLS; j++) {
        for (let i = 0; i < FAR_CHUNK_CELLS; i++) {
          const cell = W.cell(FAR_ORIGIN.cx + kx * FAR_CHUNK_CELLS + i, FAR_ORIGIN.cz + kz * FAR_CHUNK_CELLS + j);
          const lots = lotsById(cell.lots);
          for (const b of cell.buildings) {
            const boxes = b.parts.filter((p) => p.footprint.length >= 3 && p.y1 - p.y0 >= 0.3);
            if (boxes.some((p) => p.footprint.length !== 4)) continue;
            const first = n;
            n += boxes.length;
            if (b.kind === 'crane') continue;
            const near = nearWalls(buildBuildingList([b], lots, d.x0, d.z0, 2)!);
            const far = Array.from({ length: boxes.length }, (_, k) => farBoxFaces(d, first + k)).flat();
            tops += far.filter((f) => f.wall < 0).length;
            for (const w of near) {
              walls++;
              // The far face with the same normal and start corner, whose height range holds the near wall's.
              const p0 = w.corners[0]!;
              const f = far.find((q) => q.wall >= 0 && q.normal[0] * w.normal[0] + q.normal[2] * w.normal[2] > 0.999 && Math.hypot(q.corners[0]!.position[0] - p0.position[0], q.corners[0]!.position[2] - p0.position[2]) < 0.02 && q.corners[0]!.position[1] <= p0.position[1] + 0.02 && q.corners[0]!.position[1] >= p0.position[1] - FAR_SKIRT - 0.02 && q.corners[3]!.position[1] >= w.corners[3]!.position[1] - 0.02);
              if (!f) continue;
              matched++;
              // Bottom corners: the same place along the wall, the same wall length, at most the skirt lower.
              for (const k of [0, 1]) {
                const a = w.corners[k]!, c = f.corners[k]!;
                expect(Math.hypot(a.position[0] - c.position[0], a.position[2] - c.position[2])).toBeLessThan(0.02);
                expect(Math.abs(a.fa[0]! - c.fa[0])).toBeLessThan(0.02);
                expect(Math.abs(a.fa[2]! - c.fa[2])).toBeLessThan(0.02);
                expect(c.fa[1]).toBeLessThanOrEqual(a.fa[1]! + 0.02);
                expect(c.fa[1]).toBeGreaterThanOrEqual(a.fa[1]! - FAR_SKIRT - 0.02);
                // The height above the ground line is measured the same way on both.
                expect(Math.abs(c.fa[1] - c.position[1] - (a.fa[1]! - a.position[1]))).toBeLessThan(0.02);
              }
              // Top corners: same place along the wall; the far box may stand taller (roof bulk).
              for (const k of [2, 3]) {
                const a = w.corners[k]!, c = f.corners[k]!;
                expect(Math.abs(a.fa[0]! - c.fa[0])).toBeLessThan(0.02);
                expect(c.position[1]).toBeGreaterThanOrEqual(a.position[1] - 0.02);
                // Vaulted roofs lift the box most: 0.6 of a rise of up to 14 m.
                expect(c.position[1] - a.position[1]).toBeLessThan(8.5);
              }
              expect(f.fb[0]).toBe(p0.fb[0]);
              expect(f.fb[1]).toBeCloseTo(p0.fb[1]!, 6);
              expect(f.fb[2]).toBeCloseTo(p0.fb[2]!, 5);
              expect(f.fb[3]).toBeCloseTo(p0.fb[3]!, 5);
              expect(f.fc[0]).toBe(p0.fc[0]);
              expect(f.fc[1]).toBe(p0.fc[1]);
              // Use and facing: the near mesh adds the sign number above 64.
              expect(f.fc[3]).toBe(p0.fc[3]! % 64);
              for (let k = 0; k < 3; k++) expect(Math.abs(f.tint[k]! - p0.tint[k]!)).toBeLessThan(0.012);
            }
          }
        }
      }
      expect(n).toBe(d.count);
    }
    expect(walls).toBeGreaterThan(3000);
    // Every near wall has its far twin.
    expect(matched).toBe(walls);
    expect(tops).toBeGreaterThan(500);
  });

  it('measures the whole island', () => {
    const W = world();
    let parts = 0, buildings = 0, extras = 0, filled = 0, worst = 0, total = 0;
    let biggest: FarChunkData | null = null;
    for (let kz = 0; kz < FAR_CHUNKS.nz; kz++) {
      for (let kx = 0; kx < FAR_CHUNKS.nx; kx++) {
        const d = buildFarChunk(W, kx, kz);
        parts += d.count;
        buildings += d.buildings;
        extras += d.extras.length;
        total += d.ms;
        if (d.count) filled++;
        if (d.ms > worst) worst = d.ms;
        if (!biggest || d.count > biggest.count) biggest = d;
      }
    }
    console.info(`[far city] ${buildings} buildings, ${parts} boxes (${((parts * 64) / 1048576).toFixed(2)} MB), ${extras} plain meshes, ${filled} of ${FAR_CHUNKS.nx * FAR_CHUNKS.nz} chunks hold buildings; build ${total.toFixed(0)} ms in all, worst chunk ${worst.toFixed(0)} ms, largest chunk ${biggest!.count} boxes`);
    expect(buildings).toBeGreaterThan(60000);
    expect(parts).toBeGreaterThan(buildings * 0.99);
    expect(extras).toBeLessThan(40);
    expect((parts * 64) / 1048576).toBeLessThan(8);
  }, 120_000);
});
