/**
 * Building one body shape from the kit: positions as neutral plus weighted morph offsets,
 * smooth normals over welded vertices (texture seams do not show), the joints moved with the
 * same weights, and the body triangles a set of garments leaves visible.
 */
import type { ItemData, SexKit } from './kit';

/** Morph weights, in kit.morphs order. */
export type MorphWeights = Float32Array;

export function bakePositions(item: ItemData, w: MorphWeights): Float32Array {
  const out = item.position.slice();
  for (let m = 0; m < item.morphs.length; m++) {
    const k = w[m] ?? 0;
    if (k === 0) continue;
    const d = item.morphs[m]!;
    for (let i = 0; i < out.length; i++) out[i] = out[i]! + k * d[i]!;
  }
  return out;
}

export function bakeJoints(kit: SexKit, w: MorphWeights): Float32Array {
  const out = kit.joints.slice();
  for (let m = 0; m < kit.jointDeltas.length; m++) {
    const k = w[m] ?? 0;
    if (k === 0) continue;
    const d = kit.jointDeltas[m]!;
    for (let i = 0; i < out.length; i++) out[i] = out[i]! + k * d[i]!;
  }
  return out;
}

/** Area-weighted vertex normals, accumulated per welded vertex. */
export function smoothNormals(pos: Float32Array, index: Uint32Array, weld: Uint32Array, weldCount: number): Float32Array {
  const acc = new Float32Array(weldCount * 3);
  for (let t = 0; t < index.length; t += 3) {
    const a = index[t]! * 3, b = index[t + 1]! * 3, c = index[t + 2]! * 3;
    const ux = pos[b]! - pos[a]!, uy = pos[b + 1]! - pos[a + 1]!, uz = pos[b + 2]! - pos[a + 2]!;
    const vx = pos[c]! - pos[a]!, vy = pos[c + 1]! - pos[a + 1]!, vz = pos[c + 2]! - pos[a + 2]!;
    const nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
    for (const v of [index[t]!, index[t + 1]!, index[t + 2]!]) {
      const w = weld[v]! * 3;
      acc[w] += nx;
      acc[w + 1] += ny;
      acc[w + 2] += nz;
    }
  }
  const out = new Float32Array(pos.length);
  for (let i = 0; i < weld.length; i++) {
    const w = weld[i]! * 3;
    const l = Math.hypot(acc[w]!, acc[w + 1]!, acc[w + 2]!);
    if (l > 0) {
      out[i * 3] = acc[w]! / l;
      out[i * 3 + 1] = acc[w + 1]! / l;
      out[i * 3 + 2] = acc[w + 2]! / l;
    } else out[i * 3 + 1] = 1;
  }
  return out;
}

/** An index without the triangles in the [first, count] runs. */
export function visibleIndex(index: Uint32Array, runs: Iterable<readonly [number, number]>): Uint32Array {
  const triangles = index.length / 3;
  const hidden = new Uint8Array(triangles);
  for (const [first, count] of runs) hidden.fill(1, first, Math.min(triangles, first + count));
  let visible = 0;
  for (let t = 0; t < triangles; t++) if (!hidden[t]) visible++;
  const out = new Uint32Array(visible * 3);
  let o = 0;
  for (let t = 0; t < triangles; t++) {
    if (hidden[t]) continue;
    out[o++] = index[t * 3]!;
    out[o++] = index[t * 3 + 1]!;
    out[o++] = index[t * 3 + 2]!;
  }
  return out;
}

/**
 * Per welded vertex, what lies around it: 1 when every full-detail triangle around it is
 * hidden by the runs, 2 when none is, 3 on the edge of a hidden patch.
 */
function hiddenAround(full: Uint32Array, runs: Iterable<readonly [number, number]>, weld: Uint32Array, weldCount: number): Uint8Array {
  const triangles = full.length / 3;
  const hidden = new Uint8Array(triangles);
  for (const [first, count] of runs) hidden.fill(1, first, Math.min(triangles, first + count));
  const near = new Uint8Array(weldCount);
  for (let t = 0; t < triangles; t++) {
    const bit = hidden[t] ? 1 : 2;
    near[weld[full[t * 3]!]!] |= bit;
    near[weld[full[t * 3 + 1]!]!] |= bit;
    near[weld[full[t * 3 + 2]!]!] |= bit;
  }
  return near;
}

/**
 * A simpler level's triangles without those that lie under hidden ones. The runs hide
 * full-detail triangles; a welded vertex is covered when every full-detail triangle around it
 * is hidden, and a simpler triangle is dropped when its three corners are covered. Triangles
 * along the edge of the hidden area stay, so nothing opens up where a garment ends.
 */
export function visibleLodIndex(
  full: Uint32Array, lod: Uint32Array, runs: Iterable<readonly [number, number]>, weld: Uint32Array, weldCount: number,
): Uint32Array {
  const near = hiddenAround(full, runs, weld, weldCount);
  const covered = (v: number) => near[weld[v]!] === 1;
  const keep: number[] = [];
  for (let t = 0; t < lod.length; t += 3) {
    const a = lod[t]!, b = lod[t + 1]!, c = lod[t + 2]!;
    if (covered(a) && covered(b) && covered(c)) continue;
    keep.push(a, b, c);
  }
  return Uint32Array.from(keep);
}

/**
 * How far under the garments each vertex lies, for the skin shader to draw it a little behind
 * them: 255 when every triangle around it is hidden, 128 on the edge of a hidden patch, 0 in
 * the open. Simpler levels keep the triangles along a garment's edge whole, and those can
 * reach out through the cloth; pushed back, they stay under it.
 */
export function underClothWeights(
  full: Uint32Array, vertexCount: number, runs: Iterable<readonly [number, number]>, weld: Uint32Array, weldCount: number,
): Uint8Array {
  const near = hiddenAround(full, runs, weld, weldCount);
  const out = new Uint8Array(vertexCount);
  for (let v = 0; v < vertexCount; v++) {
    const n = near[weld[v]!];
    out[v] = n === 1 ? 255 : n === 3 ? 128 : 0;
  }
  return out;
}

/** Body triangles left visible under a set of garments (each lists the runs it covers). */
export function visibleTriangles(body: ItemData, covering: readonly ItemData[]): Uint32Array {
  return visibleIndex(body.index, covering.flatMap((c) => c.info.hides ?? []));
}

/** Steps the age and build morphs snap to, so people share a few dozen body presets. */
const GRID: Record<string, number> = { old: 1 / 3, heavy: 0.3, thin: 0.3, muscular: 0.35 };
const SHAPE_MORPHS = ['african', 'asian', 'caucasian'];

/**
 * Morph weights moved to the preset grid: age and build to their steps, the ethnic shares to
 * quarters that still sum to one. `names` is kit.morphs.
 */
export function snapWeights(names: readonly string[], w: MorphWeights): MorphWeights {
  const out = w.slice();
  names.forEach((m, i) => {
    const step = GRID[m];
    if (step) out[i] = Math.min(1, Math.round(out[i]! / step) * step);
  });
  const idx = SHAPE_MORPHS.map((m) => names.indexOf(m)).filter((i) => i >= 0);
  if (idx.length === 3) {
    const q = idx.map((i) => Math.round(out[i]! * 4));
    let total = q.reduce((a, b) => a + b, 0);
    while (total !== 4) {
      // Fix the share that rounding moved furthest.
      let best = 0, bestErr = -Infinity;
      for (let k = 0; k < 3; k++) {
        const err = (q[k]! - out[idx[k]!]! * 4) * Math.sign(total - 4);
        if (err > bestErr && (total < 4 || q[k]! > 0)) { bestErr = err; best = k; }
      }
      q[best]! += total > 4 ? -1 : 1;
      total = q.reduce((a, b) => a + b, 0);
    }
    idx.forEach((i, k) => (out[i] = q[k]! / 4));
  }
  return out;
}
