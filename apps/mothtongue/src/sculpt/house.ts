// A house as it looks from the far side of a valley: a few bent sheets of straw and lime, and no clay in it at all.
// Two kinds: a cottage lying along the hill, and a tall one with its gable to the river.

import { LAYER, laid } from '../render/textures.ts';
import { hash, noise3 } from '../render/noise.ts';
import { empty, type Skinned } from './mesh.ts';
import type { P3, Skin } from './shape.ts';
import { rock, straws, timber } from './skins.ts';

type Tone = (p: P3, i: number, j: number) => number;
const plain: Tone = () => 1;

/** Joins rows of points into one bent sheet, facing whichever way they were laid. */
export function sheet(into: Skinned, rows: readonly (readonly P3[])[], skin: Skin, tone: Tone = plain, shade: Tone = plain): void {
  const m = (rows[0] as readonly P3[]).length;
  const base = into.position.length / 3;
  const normal = Array.from({ length: rows.length * m }, () => [0, 0, 0] as [number, number, number]);
  const at = (i: number, j: number): P3 => (rows[i] as readonly P3[])[j] as P3;
  const face = (a: readonly [number, number], b: readonly [number, number], c: readonly [number, number]): void => {
    const [p, q, r] = [at(...a), at(...b), at(...c)];
    const [ux, uy, uz, vx, vy, vz] = [q[0] - p[0], q[1] - p[1], q[2] - p[2], r[0] - p[0], r[1] - p[1], r[2] - p[2]];
    const n = [uy * vz - uz * vy, uz * vx - ux * vz, ux * vy - uy * vx] as const;
    if (Math.hypot(...n) < 1e-6) return;
    for (const [i, j] of [a, b, c]) for (let k = 0; k < 3; k++) (normal[i * m + j] as [number, number, number])[k as 0] += n[k] as number;
    into.index.push(base + a[0] * m + a[1], base + b[0] * m + b[1], base + c[0] * m + c[1]);
  };
  for (let i = 0; i + 1 < rows.length; i++)
    for (let j = 0; j + 1 < m; j++) {
      face([i, j], [i + 1, j], [i, j + 1]);
      face([i, j + 1], [i + 1, j], [i + 1, j + 1]);
    }
  rows.forEach((row, i) =>
    row.forEach((p, j) => {
      const n = normal[i * m + j] as [number, number, number];
      const l = Math.hypot(...n) || 1;
      const t = tone(p, i, j);
      into.position.push(...p);
      into.normal.push(n[0] / l, n[1] / l, n[2] / l);
      into.color.push(skin.color[0] * t, skin.color[1] * t, skin.color[2] * t);
      into.surf.push(laid(LAYER[skin.layer], skin.way), skin.scale, skin.rough, skin.fuzz);
      into.bake.push(shade(p, i, j), 0);
      into.skinIndex.push(0, 0, 0, 0);
      into.skinWeight.push(1, 0, 0, 0);
    }),
  );
}

const LIME = { ...rock('lime', 0.66), layer: 'clay' as const, scale: 0.4 };
const STRAW = straws('stubbleDark', 0.95);
const BEAM = timber('bark', 0.5);
const STACK = rock('stoneDark', 1.15);

export interface Block {
  /** Half its length along the ridge, and half its depth across it. */
  long: number;
  deep: number;
  eave: number;
  ridge: number;
  /** How far the middle of the ridge has sunk. */
  sag: number;
  seed: number;
  /** How deep the straw lies on it, and how far it sticks out over the ends. */
  thick?: number;
  out?: number;
}

/** A straw hat for a house: thick, steep, pulled well down, and sunk a little in the middle. */
export function thatch(into: Skinned, o: Block, turn: (p: P3) => P3, close = false): void {
  const THICK = o.thick ?? 0.4;
  const out = o.out ?? 0.42;
  // Up the front, over, and down the back: how far across, how high, and the same on the underside.
  const half = (t: number): [number, number] => [t * o.deep, t * (o.ridge - o.eave)];
  const over: [number, number][] = [];
  const under: [number, number][] = [];
  const steep = Math.hypot(o.deep, o.ridge - o.eave);
  const nz = (o.ridge - o.eave) / steep;
  const ny = o.deep / steep;
  // Near enough to touch, it has to be as round as straw is.
  const down = close ? [-0.16, -0.1, -0.02, 0.08, 0.2, 0.34, 0.48, 0.62, 0.76, 0.88] : [-0.16, 0.05, 0.3, 0.55, 0.8];
  for (const t of down) {
    const [z, y] = half(1 - t);
    // Straw lies a little fuller in the middle than at either end.
    const full = THICK * (0.78 + 0.32 * Math.sin(Math.PI * Math.min(1, Math.max(0, (t + 0.16) / 1.1))));
    over.push([z + nz * full, o.ridge - y + ny * full]);
    under.push([z, o.ridge - y]);
  }
  const top = o.ridge + THICK * 1.05;
  const lip = (s: number): [number, number][] => [
    [s * ((under[0] as [number, number])[0] - 0.18), (under[0] as [number, number])[1] + 0.12],
    [s * ((under[0] as [number, number])[0] + 0.1), (under[0] as [number, number])[1] - 0.12],
  ];
  const k = THICK / 0.4;
  const cap: [number, number][] = close ? [[0.2 * k, top - 0.07 * k], [0.1 * k, top - 0.02 * k], [0, top], [-0.1 * k, top - 0.02 * k], [-0.2 * k, top - 0.07 * k]] : [[0.2, top - 0.08], [-0.2, top - 0.08]];
  const roost: [number, number][] = close ? [[0.12, o.ridge - 0.04], [0.06, o.ridge], [0, o.ridge], [-0.06, o.ridge], [-0.12, o.ridge - 0.04]] : [[0.12, o.ridge], [-0.12, o.ridge]];
  const line = [...lip(1), ...over.map(([z, y]): [number, number] => [z, y]), ...cap, ...over.map(([z, y]): [number, number] => [-z, y]).reverse(), ...lip(-1).reverse()] as [number, number][];
  const inner = [...lip(1), ...under, ...roost, ...under.map(([z, y]): [number, number] => [-z, y]).reverse(), ...lip(-1).reverse()] as [number, number][];
  const rows: P3[][] = [];
  const add = (x: number, of: readonly [number, number][], pull: number): void => {
    const u = x / (o.long + out);
    const drop = o.sag * (1 - u * u);
    rows.push(
      of.map(([z, y], j) => {
        const n = noise3(x * 0.9 + o.seed, y * 0.8, z * 0.9 + o.seed) * 0.1;
        return turn([x, o.eave + (y - o.eave) * pull - drop * Math.max(0, (y - o.eave) / (o.ridge - o.eave)) + n * 0.7, z * pull + n * Math.sign(z) * (j > 1 && j < of.length - 2 ? 1 : 0.3)]);
      }),
    );
  };
  const end = o.long + out;
  if (close) {
    // Rolled over at the ends, the way it is when it has been put on by hand a bundle at a time.
    const roll = [0, 0.14, 0.32, 0.52, 0.72, 0.89, 1];
    const at = (e: number): [number, number][] => line.map(([z, y], j) => [(inner[j] as [number, number])[0] + (z - (inner[j] as [number, number])[0]) * e, (inner[j] as [number, number])[1] + (y - (inner[j] as [number, number])[1]) * e]);
    const r = THICK * 0.52;
    const round = (e: number, side: number): void => add(side * (end - r * (1 - Math.sin(Math.acos(Math.max(-1, Math.min(1, e * 1.45 - 0.45))) as number))), at(e), 1);
    for (const e of roll) round(e, -1);
    const n = Math.max(4, Math.round((end * 2) / 0.5));
    for (let i = 1; i < n; i++) add(-end + r + ((end - r) * 2 * i) / n, line, 1);
    for (const e of [...roll].reverse()) round(e, 1);
  } else {
    add(-end + 0.06, inner, 1);
    add(-end, line, 0.955);
    for (const u of [-0.93, -0.55, 0, 0.55, 0.93]) add(u * end, line, 1);
    add(end, line, 0.955);
    add(end - 0.06, inner, 1);
  }
  const m = line.length;
  sheet(
    into,
    rows,
    STRAW,
    (p, _i, j) => 0.86 + 0.5 * noise3(p[0] * 0.7 + o.seed, p[1] * 1.6, p[2] * 0.7) + (Math.abs(j - (m - 1) / 2) < 1.2 ? 0.16 : 0) - (j < 2 || j > m - 3 ? 0.3 : 0),
    // Dark underneath and at the ends of it, but it is still straw.
    (_p, i, j) => (i === 0 || i === rows.length - 1 || j === 0 || j === m - 1 ? (close ? 0.62 : 0.4) : 1),
  );
}

/** Four walls with soft corners, and what fills the ends up to the straw. */
function walls(into: Skinned, o: Block, turn: (p: P3) => P3, from = -0.6, jut = 0): void {
  const [a, b] = [o.long + jut, o.deep + jut];
  const c = 0.16;
  const loop: [number, number][] = [
    [-a + c, b], [0, b + 0.03], [a - c, b], [a, b - c], [a + 0.03, 0], [a, -b + c], [a - c, -b], [-a + c, -b], [-a, -b + c], [-a - 0.03, 0], [-a, b - c], [-a + c, b],
  ];
  const stain: Tone = (p) => 0.92 + 0.35 * noise3(p[0] * 1.3 + o.seed, p[1] * 0.9, p[2] * 1.3);
  const rows = [from, from + (o.eave + 0.5 - from) * 0.45, o.eave + 0.5].map((y) => loop.map(([x, z]) => turn([x, y, z])));
  sheet(into, rows.reverse(), LIME, (p, i, j) => stain(p, i, j) * (i === 2 ? 0.55 : 1), (_p, i) => [0.42, 1, 0.6][i] as number);
  for (const s of [1, -1]) {
    const x = s * a;
    const low = [-b + 0.05, 0, b - 0.05].map((z): P3 => turn([x, o.eave + 0.1, z * -s]));
    const mid = [-b * 0.52, 0, b * 0.52].map((z): P3 => turn([x + 0.02 * s, (o.eave + o.ridge) / 2, z * -s]));
    const tip = [-0.05, 0, 0.05].map((z): P3 => turn([x, o.ridge + 0.05, z * -s]));
    sheet(into, [tip, mid, low], LIME, stain, (_p, i) => [0.4, 0.8, 0.95][i] as number);
  }
}

/** A dark timber let into a wall: from here to there, and square on to `n`. */
function beam(into: Skinned, a: P3, b: P3, wide: number, n: P3, skin = BEAM): void {
  const d: P3 = [b[0] - a[0], b[1] - a[1], b[2] - a[2]];
  const l = Math.hypot(...d) || 1;
  const s: P3 = [((n[1] * d[2] - n[2] * d[1]) / l) * wide * 0.5, ((n[2] * d[0] - n[0] * d[2]) / l) * wide * 0.5, ((n[0] * d[1] - n[1] * d[0]) / l) * wide * 0.5];
  const at = (p: P3, k: number): P3 => [p[0] + s[0] * k + n[0] * 0.05, p[1] + s[1] * k + n[1] * 0.05, p[2] + s[2] * k + n[2] * 0.05];
  sheet(into, [[at(a, 1), at(a, -1)], [at(b, 1), at(b, -1)]], { ...skin, way: d }, () => 0.85 + 0.5 * hash(l * 9 + a[0]));
}

/** A chimney, and the pot on it. */
function stack(into: Skinned, x: number, z: number, from: number, to: number, wide: number): void {
  const ring = (y: number, r: number): P3[] => [[-r, r], [r, r], [r, -r], [-r, -r], [-r, r]].map(([a, b]): P3 => [x + (a as number) + noise3(y, a as number, x) * 0.05, y, z + (b as number)]);
  sheet(into, [ring(to + 0.42, 0.01), ring(to + 0.42, wide * 0.42), ring(to + 0.05, wide * 0.5), ring(to, wide * 1.22), ring(to - 0.24, wide * 1.18), ring(to - 0.3, wide), ring(from, wide * 1.08)], STACK, (_p, i, j) => (i < 2 ? 0.4 : 0.9 + 0.2 * hash(i * 5 + j)));
}

/** Where the light gets out of each kind: across, up, out, which way it faces, and how big. */
export const PANES: readonly (readonly (readonly [number, number, number, number, number])[])[] = [
  [
    [-1.5, 1.45, 1.86, 0, 1],
    [1.05, 1.45, 1.86, 0, 1],
    [2.76, 1.4, 0.35, Math.PI / 2, 0.95],
    [2.76, 3.35, 0, Math.PI / 2, 0.7],
  ],
  [
    [-1.05, 1.4, 2.76, 0, 1],
    [-0.98, 3.95, 3.0, 0, 0.95],
    [0.98, 3.95, 3.0, 0, 0.95],
    [0, 6.15, 3.0, 0, 0.72],
  ],
];

const straight = (p: P3): P3 => p;
/** The gable to the front. */
const endOn = (p: P3): P3 => [p[2], p[1], -p[0]];

/** A cottage lying along the hill. */
function low(): Skinned {
  const s = empty();
  const o: Block = { long: 2.6, deep: 1.7, eave: 2.35, ridge: 4.85, sag: 0.22, seed: 3 };
  walls(s, o, straight);
  thatch(s, o, straight);
  stack(s, -1.75, -0.25, 4.2, 5.95, 0.34);
  const n: P3 = [0, 0, 1];
  const z = 1.72;
  beam(s, [-0.25, -0.2, z], [-0.25, 1.95, z], 0.86, n, timber('madderDeep', 0.7));
  for (const x of [-1.5, 1.05]) beam(s, [x, 0.86, z], [x, 2.06, z], 1.08, n);
  beam(s, [2.62, 0.84, 0.35], [2.62, 1.98, 0.35], 1.0, [1, 0, 0]);
  return s;
}

/** A tall one, with its best clothes on the side that faces the river. */
function tall(): Skinned {
  const s = empty();
  const under: Block = { long: 2.6, deep: 1.85, eave: 2.3, ridge: 2.9, sag: 0, seed: 8 };
  const o: Block = { long: 2.72, deep: 2.0, eave: 4.85, ridge: 7.75, sag: 0.16, seed: 5 };
  walls(s, under, endOn);
  walls(s, o, endOn, 2.5, 0.04);
  thatch(s, o, endOn);
  stack(s, 1.15, -1.0, 5.4, 8.35, 0.36);
  const n: P3 = [0, 0, 1];
  const z = 2.8;
  // Black timbers on the gable: along the floors, up the corners, and a pair of braces.
  beam(s, [-2.05, 2.55, z], [2.05, 2.55, z], 0.3, n);
  beam(s, [-2.0, 4.95, z], [2.0, 4.95, z], 0.24, n);
  for (const x of [-1.92, 0, 1.92]) beam(s, [x, 2.5, z], [x, 4.95, z], 0.22, n);
  for (const m of [-1, 1]) beam(s, [m * 1.5, 5.0, z], [m * 0.42, 6.85, z], 0.18, n);
  beam(s, [0.95, -0.3, 2.62], [0.95, 1.95, 2.62], 0.95, n, timber('indigoDeep', 1.4));
  return s;
}

export const houseOf = (kind: number): Skinned => (kind ? tall() : low());
