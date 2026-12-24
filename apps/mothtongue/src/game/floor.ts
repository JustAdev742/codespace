// How high the ground is, near enough for a camera. Working it out properly takes a couple of thousandths of a
// millisecond, which is nothing, unless somebody asks two thousand times a picture. So it is only worked out
// every half a metre, and only the once.

const CELL = 0.5;
const [X0, Z0, WIDE, LONG] = [-125, -145, 300, 340];
type Ground = (x: number, z: number) => number;
const maps = new WeakMap<Ground, Float32Array>();

export function about(ground: Ground, x: number, z: number): number {
  const gx = (x - X0) / CELL;
  const gz = (z - Z0) / CELL;
  const i = Math.floor(gx);
  const j = Math.floor(gz);
  if (i < 0 || j < 0 || i >= WIDE - 1 || j >= LONG - 1) return ground(x, z);
  let map = maps.get(ground);
  if (!map) maps.set(ground, (map = new Float32Array(WIDE * LONG).fill(Number.NaN)));
  const at = (a: number, b: number): number => {
    const n = b * WIDE + a;
    const known = (map as Float32Array)[n] as number;
    if (!Number.isNaN(known)) return known;
    return ((map as Float32Array)[n] = ground(X0 + a * CELL, Z0 + b * CELL));
  };
  const u = gx - i;
  const v = gz - j;
  return (at(i, j) * (1 - u) + at(i + 1, j) * u) * (1 - v) + (at(i, j + 1) * (1 - u) + at(i + 1, j + 1) * u) * v;
}
