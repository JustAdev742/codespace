import { describe, expect, it } from 'vitest';
import { bakePositions, smoothNormals, snapWeights, visibleIndex, visibleLodIndex } from './bake';
import type { ItemData } from './kit';

const MORPHS = ['old', 'heavy', 'thin', 'muscular', 'african', 'asian', 'caucasian'];

describe('visibleIndex', () => {
  const index = Uint32Array.from([0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14]);

  it('drops the triangles in the runs, overlapping or running past the end', () => {
    expect(Array.from(visibleIndex(index, [[1, 2], [2, 1], [4, 10]]))).toEqual([0, 1, 2, 9, 10, 11]);
  });

  it('keeps everything when nothing is hidden', () => {
    expect(Array.from(visibleIndex(index, []))).toEqual(Array.from(index));
  });
});

describe('visibleLodIndex', () => {
  // A 3 x 3 grid of vertices, two triangles per cell:
  //   0 1 2
  //   3 4 5
  //   6 7 8
  const full = Uint32Array.from([0, 3, 1, 1, 3, 4, 1, 4, 2, 2, 4, 5, 3, 6, 4, 4, 6, 7, 4, 7, 5, 5, 7, 8]);
  // The left column of cells hidden: vertices 0, 3 and 6 touch only hidden triangles.
  const runs: [number, number][] = [[0, 2], [4, 2]];
  const weld = Uint32Array.from([0, 1, 2, 3, 4, 5, 6, 7, 8]);

  it('drops simpler triangles whose corners are all covered, keeps those along the edge', () => {
    const lod = Uint32Array.from([0, 3, 6, 0, 6, 8, 0, 8, 2]);
    expect(Array.from(visibleLodIndex(full, lod, runs, weld, 9))).toEqual([0, 6, 8, 0, 8, 2]);
  });

  it('counts a vertex as shown when a seam twin at its position touches a shown triangle', () => {
    // Vertex 9 sits where vertex 3 is (a texture seam) and belongs to a shown triangle.
    const withTwin = Uint32Array.from([...full, 9, 4, 7]);
    const twinWeld = Uint32Array.from([0, 1, 2, 3, 4, 5, 6, 7, 8, 3]);
    const lod = Uint32Array.from([0, 3, 6]);
    expect(Array.from(visibleLodIndex(withTwin, lod, runs, twinWeld, 9))).toEqual([0, 3, 6]);
  });

  it('keeps every simpler triangle when nothing is hidden', () => {
    const lod = Uint32Array.from([0, 3, 6, 0, 6, 8]);
    expect(Array.from(visibleLodIndex(full, lod, [], weld, 9))).toEqual([0, 3, 6, 0, 6, 8]);
  });
});

describe('smoothNormals', () => {
  // Two triangles meeting at an angle along one edge, the edge's vertices duplicated as at a
  // texture seam: vertex 3 is vertex 1 and vertex 4 is vertex 0.
  const pos = Float32Array.from([0, 0, 0, 0, 0, 1, 1, 0, 0, 0, 0, 1, 0, 0, 0, -1, 1, 0]);
  const index = Uint32Array.from([0, 1, 2, 3, 4, 5]);
  const normal = (n: Float32Array, v: number) => Array.from(n.subarray(v * 3, v * 3 + 3));

  it('averages across a seam by area, so the duplicates share one normal', () => {
    const n = smoothNormals(pos, index, Uint32Array.from([0, 1, 2, 1, 0, 3]), 4);
    const shared = [1 / Math.sqrt(5), 2 / Math.sqrt(5), 0];
    for (const v of [0, 1, 3, 4]) normal(n, v).forEach((c, i) => expect(c).toBeCloseTo(shared[i]!, 5));
    normal(n, 2).forEach((c, i) => expect(c).toBeCloseTo([0, 1, 0][i]!, 5));
    normal(n, 5).forEach((c, i) => expect(c).toBeCloseTo([Math.SQRT1_2, Math.SQRT1_2, 0][i]!, 5));
  });

  it('keeps faces apart when the seam vertices are not welded', () => {
    const n = smoothNormals(pos, index, Uint32Array.from([0, 1, 2, 3, 4, 5]), 6);
    normal(n, 0).forEach((c, i) => expect(c).toBeCloseTo([0, 1, 0][i]!, 5));
    normal(n, 4).forEach((c, i) => expect(c).toBeCloseTo([Math.SQRT1_2, Math.SQRT1_2, 0][i]!, 5));
  });
});

describe('bakePositions', () => {
  it('adds each morph offset times its weight', () => {
    const item = {
      position: Float32Array.from([0, 0, 0, 1, 1, 1]),
      morphs: [Float32Array.from([1, 0, 0, 0, 0, 0]), Float32Array.from([0, 2, 0, 0, 0, 4])],
    } as unknown as ItemData;
    expect(Array.from(bakePositions(item, Float32Array.from([0.5, 0.25])))).toEqual([0.5, 0.5, 0, 1, 1, 2]);
  });
});

describe('snapWeights', () => {
  it('moves age and build to their steps and the ethnic shares to quarters', () => {
    const out = snapWeights(MORPHS, Float32Array.from([0.5, 0.44, 0, 0.9, 0.2, 0.17, 0.63]));
    const expected = [2 / 3, 0.3, 0, 1, 0.25, 0.25, 0.5];
    Array.from(out).forEach((v, i) => expect(v).toBeCloseTo(expected[i]!, 5));
  });

  it('keeps the ethnic shares summing to one, each near where it was', () => {
    let s = 12345;
    const r = () => ((s = (s * 1103515245 + 12345) % 2147483648) / 2147483648);
    for (let n = 0; n < 2000; n++) {
      const a = r(), b = r() * (1 - a);
      const shares = [a, b, 1 - a - b];
      const out = snapWeights(MORPHS, Float32Array.from([r(), r(), 0, r(), ...shares]));
      const snapped = Array.from(out.subarray(4));
      expect(snapped.reduce((x, y) => x + y, 0)).toBeCloseTo(1, 6);
      snapped.forEach((v, k) => {
        expect(v).toBeGreaterThanOrEqual(0);
        expect(Math.abs(v * 4 - Math.round(v * 4))).toBeLessThan(1e-6);
        expect(Math.abs(v - shares[k]!)).toBeLessThanOrEqual(0.25 + 1e-6);
      });
    }
  });

  it('is stable: snapping twice changes nothing', () => {
    const once = snapWeights(MORPHS, Float32Array.from([0.41, 0.2, 0, 0.5, 0.3, 0.3, 0.4]));
    expect(Array.from(snapWeights(MORPHS, once))).toEqual(Array.from(once));
  });

  it('leaves morphs without a step alone', () => {
    expect(Array.from(snapWeights(['other'], Float32Array.from([0.123])))[0]).toBeCloseTo(0.123, 6);
  });
});
