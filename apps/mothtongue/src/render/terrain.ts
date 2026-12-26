// Hills, by the yard: finer where anybody can stand, and coarser the further that is, with every edge of every
// piece tucked down behind the one next to it.

import * as THREE from 'three';
import { ground } from './valley.ts';

export interface Coat {
  color: [number, number, number];
  bare: number;
  rough: number;
  fuzz: number;
  shade: number;
  /** Something other than grass: heather, as far as one, or the other way, bracken. */
  grows?: number;
}
/** It goes along with how far something is lifted off the ground, where a millimetre doesn't show. */
export const GROWS = 0.001;
export interface Lie {
  /** The corner of it, and how many squares there are from there, both ways. */
  corner: readonly [number, number];
  many: number;
  high(x: number, z: number): number;
  /** What is on it there; `ways` is how far off the nearest place is that anybody could be. */
  coat(x: number, z: number, y: number, ways: number): Coat;
  ways(x: number, z: number): number;
  /** Somewhere that wants a better edge than that. */
  finer?(x: number, z: number, res: number): number;
  /** And past all of it. */
  far(x: number, z: number, y: number): [number, number, number];
  mat: THREE.Material;
}

/** So wide is a square of it. */
export const CELL = 16;
interface Lot {
  pos: number[];
  nor: number[];
  col: number[];
  surf: number[];
  bake: number[];
  idx: number[];
}
const empty = (): Lot => ({ pos: [], nor: [], col: [], surf: [], bake: [], idx: [] });

/** Stops for breath after every square, for anybody who has something else to be getting on with. */
export function* unrolled(o: Lie): Generator<void, THREE.Mesh[]> {
  const [X0, Z0] = o.corner;
  const { many, high, ways } = o;
  const fine = (i: number, j: number): number => {
    const [x, z] = [X0 + (i + 0.5) * CELL, Z0 + (j + 0.5) * CELL];
    const d = ways(x, z) - CELL * 0.7;
    const res = d < 9 ? 0.5 : d < 24 ? 1 : d < 52 ? 2 : d < 100 ? 4 : 8;
    return o.finer ? o.finer(x, z, res) : res;
  };
  const grid = Array.from({ length: many }, (_, j) => Array.from({ length: many }, (_2, i) => fine(i, j)));
  const at = (i: number, j: number): number => grid[j]?.[i] ?? 99;
  const lots = new Map<string, Lot>();
  for (let j = 0; j < many; j++)
    for (let i = 0; i < many; i++) {
      const res = at(i, j);
      // A good deal of it at once: every piece has to be asked for by itself, and what is a long way off is hardly anything, all put together.
      const big = res <= 1 ? 3 : res <= 2 ? 6 : many;
      const key = `${big}/${Math.floor(i / big)}/${Math.floor(j / big)}`;
      let l = lots.get(key);
      if (!l) lots.set(key, (l = empty()));
      const n = CELL / res;
      const [x0, z0] = [X0 + i * CELL, Z0 + j * CELL];
      const base = l.pos.length / 3;
      // One further than it needs every way, so that it knows which way its own edges are leaning.
      const w = n + 3;
      const tall = new Float32Array(w * w);
      for (let b = 0; b < w; b++) for (let a = 0; a < w; a++) tall[b * w + a] = high(x0 + (a - 1) * res, z0 + (b - 1) * res);
      const h = (a: number, b: number): number => tall[(b + 1) * w + a + 1] as number;
      const cells = ways(x0 + CELL / 2, z0 + CELL / 2);
      const v = (a: number, b: number, down: number): void => {
        const [x, z, y] = [x0 + a * res, z0 + b * res, h(a, b)];
        const [gx, gz] = [h(a - 1, b) - h(a + 1, b), h(a, b - 1) - h(a, b + 1)];
        const len = Math.hypot(gx, 2 * res, gz);
        const c = o.coat(x, z, y, cells < 40 ? ways(x, z) : cells);
        l.pos.push(x, y - down, z);
        l.nor.push(gx / len, (2 * res) / len, gz / len);
        l.col.push(...c.color);
        l.surf.push(c.bare, 0.92, c.rough, c.fuzz);
        l.bake.push(c.shade, (c.grows ?? 0) * GROWS);
      };
      for (let b = 0; b <= n; b++)
        for (let a = 0; a <= n; a++) {
          v(a, b, 0);
          if (a > 0 && b > 0) {
            const q = base + b * (n + 1) + a;
            l.idx.push(q - n - 2, q - 1, q - n - 1, q - n - 1, q - 1, q);
          }
        }
      const hem = (next: number, spot: (k: number) => [number, number], turn: boolean): void => {
        if (next === res) return;
        const first = l.pos.length / 3;
        for (let k = 0; k <= n; k++) {
          const [a, b] = spot(k);
          v(a, b, 0);
          v(a, b, res * 0.4 + 0.1);
          if (k === 0) continue;
          const q = first + k * 2;
          if (turn) l.idx.push(q - 2, q - 1, q, q, q - 1, q + 1);
          else l.idx.push(q - 2, q, q - 1, q, q + 1, q - 1);
        }
      };
      hem(at(i, j - 1), (k) => [k, 0], false);
      hem(at(i, j + 1), (k) => [k, n], true);
      hem(at(i - 1, j), (k) => [0, k], true);
      hem(at(i + 1, j), (k) => [n, k], false);
      yield;
    }
  // And past all that, more of it, or there would be an end to it.
  const rest = empty();
  const [STEP, WIDE] = [32, 1120];
  const n = (WIDE * 2) / STEP;
  const mid = (many * CELL) / 2;
  const inside = (x: number, z: number): boolean => x > X0 + 4 && x < X0 + many * CELL - 4 && z > Z0 + 4 && z < Z0 + many * CELL - 4;
  for (let b = 0; b <= n; b++)
    for (let a = 0; a <= n; a++) {
      const [x, z] = [X0 + mid - WIDE + a * STEP, Z0 + mid - WIDE + b * STEP];
      const y = high(x, z);
      const [gx, gz] = [high(x - 16, z) - high(x + 16, z), high(x, z - 16) - high(x, z + 16)];
      const len = Math.hypot(gx, 32, gz);
      rest.pos.push(x, y - (inside(x, z) ? 6 : 0.5), z);
      rest.nor.push(gx / len, 32 / len, gz / len);
      rest.col.push(...o.far(x, z, y));
      rest.surf.push(0, 0.92, 0.95, 0.85);
      rest.bake.push(1, 0);
      if (a === 0 || b === 0 || (inside(x, z) && inside(x - STEP, z - STEP))) continue;
      const q = b * (n + 1) + a;
      rest.idx.push(q - n - 2, q - 1, q - n - 1, q - n - 1, q - 1, q);
    }
  yield;
  return [...lots.values(), rest].map((l) => {
    const m = ground(l.pos, l.nor, l.col, l.surf, l.bake, l.idx, o.mat);
    m.geometry.computeBoundingSphere();
    return m;
  });
}

/** All in one go. */
export function rolledOut(o: Lie): THREE.Mesh[] {
  const it = unrolled(o);
  for (;;) {
    const n = it.next();
    if (n.done) return n.value;
  }
}
