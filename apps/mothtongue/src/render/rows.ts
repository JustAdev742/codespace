// Rows of stitches over something of no particular shape. How far every corner of it is from wherever they were begun, going
// along the outside; and then the lines at every so far, each joined up from one end to the other, so that whoever is sewing
// can lay one stitch beside the last all the way along.

import type { P3 } from '../sculpt/shape.ts';

export interface Skin {
  position: Float32Array;
  normal: Float32Array;
  index: ArrayLike<number>;
}

/** Between one corner and another, and how far along: where a line goes over an edge. */
export interface Cut {
  p: P3;
  n: P3;
  /** Which way is further. */
  g: P3;
  a: number;
  b: number;
  t: number;
}
export interface Line {
  k: number;
  at: Cut[];
  closed: boolean;
}

const at = (A: Float32Array, i: number): P3 => [A[i * 3] as number, A[i * 3 + 1] as number, A[i * 3 + 2] as number];
const less = (a: P3, b: P3): P3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const long = (a: P3): number => Math.hypot(a[0], a[1], a[2]);
const over = (a: P3, b: P3): P3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];

/** Which corners are really the one corner, and which lumps of it hold together. */
export function lumps(s: Skin): { same: Int32Array; lump: Int32Array } {
  const n = s.position.length / 3;
  const same = new Int32Array(n);
  const known = new Map<string, number>();
  for (let i = 0; i < n; i++) {
    const key = `${Math.round((s.position[i * 3] as number) * 1e5)},${Math.round((s.position[i * 3 + 1] as number) * 1e5)},${Math.round((s.position[i * 3 + 2] as number) * 1e5)}`;
    const o = known.get(key);
    same[i] = o ?? i;
    if (o === undefined) known.set(key, i);
  }
  const up = Int32Array.from(same);
  const find = (i: number): number => {
    while (up[i] !== i) i = up[i] = up[up[i] as number] as number;
    return i;
  };
  for (let t = 0; t < s.index.length; t += 3) {
    const a = find(same[s.index[t] as number] as number);
    for (const j of [1, 2]) up[find(same[s.index[t + j] as number] as number)] = a;
  }
  return { same, lump: Int32Array.from({ length: n }, (_, i) => find(i)) };
}

/**
 * How far everything is from wherever it was begun, over the outside of it. `from` has what is known already, and nothing
 * (Infinity) for the rest; only the triangles in `tris` are gone over.
 */
export function reach(s: Skin, tris: readonly number[], same: Int32Array, from: Float32Array): Float32Array {
  const d = Float32Array.from(from);
  const P = s.position;
  const I = s.index;
  const id = (t: number, j: number): number => same[I[t + j] as number] as number;
  // The three sides of each, once, because they don't alter.
  const side = new Float32Array(tris.length * 3);
  tris.forEach((t, q) => {
    for (let j = 0; j < 3; j++) side[q * 3 + j] = long(less(at(P, id(t, (j + 1) % 3)), at(P, id(t, (j + 2) % 3))));
  });
  for (let round = 0; round < 60; round++) {
    let moved = 0;
    for (let w = 0; w < tris.length; w++) {
      const q = round & 1 ? tris.length - 1 - w : w;
      const t = tris[q] as number;
      for (let j = 0; j < 3; j++) {
        const [c, a, b] = [id(t, j), id(t, (j + 1) % 3), id(t, (j + 2) % 3)];
        const [da, db] = [d[a] as number, d[b] as number];
        if (da === Infinity && db === Infinity) continue;
        // `ab` is the side across from it; `ca` and `cb` are the ones it is on.
        const [ab, cb, ca] = [side[q * 3 + j] as number, side[q * 3 + ((j + 1) % 3)] as number, side[q * 3 + ((j + 2) % 3)] as number];
        let best = Math.min(da + ca, db + cb);
        if (da !== Infinity && db !== Infinity && ab > 1e-7) {
          // Laid out flat, with wherever it was begun on the other side of the edge.
          const x = (ca * ca - cb * cb + ab * ab) / (2 * ab);
          const y = Math.sqrt(Math.max(0, ca * ca - x * x));
          const sx = (da * da - db * db + ab * ab) / (2 * ab);
          const sy = Math.sqrt(Math.max(0, da * da - sx * sx));
          const over = sy + y > 1e-9 ? sx + ((x - sx) * sy) / (sy + y) : -1;
          if (over >= 0 && over <= ab) best = Math.min(best, Math.hypot(x - sx, y + sy));
        }
        if (best < (d[c] as number) - 1e-6) {
          d[c] = best;
          moved++;
        }
      }
    }
    if (moved === 0) break;
  }
  for (let i = 0; i < d.length; i++) d[i] = d[same[i] as number] as number;
  return d;
}

/** The lines on it at every `row` of `far`, in order, each starting from as near as it can to where the one before it did. */
export function lines(s: Skin, tris: readonly number[], same: Int32Array, far: (i: number) => number, row: number): Line[] {
  const { position: P, normal: N, index: I } = s;
  const n = P.length / 3;
  // Which way is further, at every corner: what everything round it makes of it, on the whole.
  const slope = new Float32Array(n * 3);
  for (const t of tris) {
    const [a, b, c] = [I[t] as number, I[t + 1] as number, I[t + 2] as number];
    const [pa, pb, pc] = [at(P, a), at(P, b), at(P, c)];
    const fn = over(less(pb, pa), less(pc, pa));
    const two = long(fn);
    if (two < 1e-10) continue;
    const u: P3 = [fn[0] / two, fn[1] / two, fn[2] / two];
    const g: [number, number, number] = [0, 0, 0];
    for (const [f, e] of [[far(a), less(pc, pb)], [far(b), less(pa, pc)], [far(c), less(pb, pa)]] as const) {
      const w = over(u, e);
      for (const j of [0, 1, 2] as const) g[j] += f * w[j];
    }
    // Two sides of it at once is as heavy as it is big.
    for (const v of [a, b, c]) for (const j of [0, 1, 2]) slope[(same[v] as number) * 3 + j] = (slope[(same[v] as number) * 3 + j] as number) + (g[j] as number);
  }
  interface Seg { ends: [string, string]; at: [Cut, Cut]; used: boolean }
  const all = new Map<number, Seg[]>();
  const cut = (a: number, b: number, t: number): Cut => {
    const [pa, pb, na, nb] = [at(P, a), at(P, b), at(N, a), at(N, b)];
    const [ga, gb] = [at(slope, same[a] as number), at(slope, same[b] as number)];
    const mid = (x: P3, y: P3): P3 => [x[0] + (y[0] - x[0]) * t, x[1] + (y[1] - x[1]) * t, x[2] + (y[2] - x[2]) * t];
    const unit = (x: P3): P3 => { const l = long(x) || 1; return [x[0] / l, x[1] / l, x[2] / l]; };
    const m = unit(mid(na, nb));
    const g = mid(unit(ga), unit(gb));
    const off = g[0] * m[0] + g[1] * m[1] + g[2] * m[2];
    return { p: mid(pa, pb), n: m, g: unit([g[0] - m[0] * off, g[1] - m[1] * off, g[2] - m[2] * off]), a, b, t };
  };
  for (const t of tris) {
    const v = [I[t] as number, I[t + 1] as number, I[t + 2] as number] as const;
    const f = v.map(far) as [number, number, number];
    const [lo, hi] = [Math.min(...f), Math.max(...f)];
    if (!Number.isFinite(lo) || !Number.isFinite(hi)) continue;
    for (let k = Math.ceil(lo / row); k * row < hi; k++) {
      const y = k * row;
      const ends: string[] = [];
      const cuts: Cut[] = [];
      for (const [i, j] of [[0, 1], [1, 2], [2, 0]] as const) {
        if (f[i] <= y === f[j] <= y) continue;
        const [p, q] = [same[v[i]] as number, same[v[j]] as number];
        ends.push(p < q ? `${p},${q}` : `${q},${p}`);
        cuts.push(cut(v[i], v[j], (y - f[i]) / (f[j] - f[i])));
      }
      if (ends.length !== 2) continue;
      const list = all.get(k) ?? [];
      if (list.length === 0) all.set(k, list);
      list.push({ ends: ends as [string, string], at: cuts as [Cut, Cut], used: false });
    }
  }
  const out: Line[] = [];
  let last: P3[] = [];
  for (const k of [...all.keys()].sort((a, b) => a - b)) {
    const segs = all.get(k) as Seg[];
    const by = new Map<string, Seg[]>();
    for (const g of segs) for (const e of g.ends) (by.get(e) ?? by.set(e, []).get(e) as Seg[]).push(g);
    const next = (e: string): Seg | null => (by.get(e) as Seg[]).find((g) => !g.used) ?? null;
    const starts: P3[] = [];
    for (const first of segs) {
      if (first.used) continue;
      first.used = true;
      const chain: Cut[] = [first.at[0], first.at[1]];
      const tips: [string, string] = [first.ends[0], first.ends[1]];
      for (const end of [1, 0] as const)
        for (let g = next(tips[end]); g; g = next(tips[end])) {
          g.used = true;
          const other = g.ends[0] === tips[end] ? 1 : 0;
          tips[end] = g.ends[other];
          if (end) chain.push(g.at[other]);
          else chain.unshift(g.at[other]);
          if (tips[0] === tips[1]) break;
        }
      const closed = tips[0] === tips[1];
      if (closed && chain.length > 3) {
        chain.pop();
        // Begun wherever the one below it was, or at the front.
        let [best, b] = [0, Infinity];
        const seen = last.length > 0 ? last : [[0, (chain[0] as Cut).p[1], 9] as P3];
        chain.forEach((c, i) => {
          for (const q of seen) {
            const e = Math.hypot(c.p[0] - q[0], c.p[1] - q[1], c.p[2] - q[2]);
            if (e < b) [best, b] = [i, e];
          }
        });
        chain.push(...chain.splice(0, best));
        starts.push((chain[0] as Cut).p);
        chain.push(chain[0] as Cut);
      }
      out.push({ k, at: chain, closed });
    }
    last = starts;
  }
  return out;
}

/** Goes along one of them, and stops every so often. An even number of times, if it comes round to where it began. */
export function along(line: Line, gap: number, stop: (c: Cut, i: number, n: number, step: number) => void): void {
  const { at: q } = line;
  let full = 0;
  const far: number[] = [0];
  for (let i = 0; i + 1 < q.length; i++) far.push((full += long(less((q[i + 1] as Cut).p, (q[i] as Cut).p))));
  let n = Math.max(1, Math.round(full / gap));
  if (line.closed && n % 2) n++;
  let j = 0;
  for (let i = 0; i < n; i++) {
    const s = ((i + 0.5) / n) * full;
    while (j + 2 < q.length && (far[j + 1] as number) < s) j++;
    const [a, b] = [q[j] as Cut, q[j + 1] as Cut];
    const t = Math.min(1, Math.max(0, (s - (far[j] as number)) / Math.max(1e-9, (far[j + 1] as number) - (far[j] as number))));
    const mid = (x: P3, y: P3): P3 => [x[0] + (y[0] - x[0]) * t, x[1] + (y[1] - x[1]) * t, x[2] + (y[2] - x[2]) * t];
    const near = t < 0.5 ? a : b;
    stop({ p: mid(a.p, b.p), n: mid(a.n, b.n), g: mid(a.g, b.g), a: near.a, b: near.b, t: near.t }, i, n, full / n);
  }
}
