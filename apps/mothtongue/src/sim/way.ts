// A way to get there on foot, round whatever is in the way: down a road, round a well, up to a door. It is worked out
// on squared paper, and it knows nothing that anybody couldn't see by looking.

import { STREAM, roomAt } from './hill.ts';
import { over } from './solids.ts';
import type { World } from './types.ts';
import { inTown, toTown, treadY, wet, within } from './valley.ts';
import { flat } from './vec.ts';

const SIDE = 96;

/** A piece of paper with squares on it, laid over wherever she is. */
interface Chart {
  cell(p: { x: number; z: number }): number;
  at(k: number): { x: number; z: number };
  high(x: number, z: number): number;
  room(x: number, z: number, wading: boolean): number;
  wet(x: number, z: number): boolean;
  /** How far up out of the water is not too far. */
  readonly out: number;
}
const square = (a: number, b: number): number => Math.max(0, Math.min(SIDE - 1, Math.round(a))) + SIDE * Math.max(0, Math.min(SIDE - 1, Math.round(b)));

const IN_TOWN: Chart = (() => {
  const CELL = 0.3;
  const [u0, v0] = [-17, -15.5];
  return {
    cell(p) {
      const t = toTown(p.x, p.z);
      return square((t.u - u0) / CELL, (t.v - v0) / CELL);
    },
    at: (k) => inTown(u0 + (k % SIDE) * CELL, v0 + Math.floor(k / SIDE) * CELL),
    high: treadY,
    room: within,
    wet,
    out: 1.6,
  };
})();
/** Whether that is in the field, where the only wall there is goes all the way round. */
const inField = (world: World, p: { x: number; z: number }): boolean => Math.hypot(p.x, p.z) < world.radius + 0.6;

/** The hill is bigger than the town is, and nothing on it is as fiddly. */
function onTheHill(world: World, from: { x: number; z: number }, to: { x: number; z: number }): Chart {
  const CELL = 0.44;
  const [x0, z0] = [(from.x + to.x) / 2 - (SIDE * CELL) / 2, (from.z + to.z) / 2 - (SIDE * CELL) / 2];
  return {
    cell: (p) => square((p.x - x0) / CELL, (p.z - z0) / CELL),
    at: (k) => ({ x: x0 + (k % SIDE) * CELL, z: z0 + Math.floor(k / SIDE) * CELL }),
    high: (x, z) => world.ground(x, z),
    room: (x, z) => (world.place ? world.place.within(x, z) : world.first ? roomAt(x, z, world.first.bounds) : world.radius - Math.hypot(x, z)),
    wet: (x, z) => world.first !== null && world.ground(x, z) < STREAM - 0.5,
    out: 1.75,
  };
}

/** Whether there is nothing between here and there to walk round. */
export function straight(world: World, from: { x: number; z: number }, to: { x: number; z: number }): boolean {
  const d = flat(from, to);
  for (let s = 0.4; s < d - 0.3; s += 0.3) {
    const [x, z] = [from.x + ((to.x - from.x) * s) / d, from.z + ((to.z - from.z) * s) / d];
    const y = world.ground(x, z);
    if (world.solids.some((o) => !o.low && o.y1 > y + 0.3 && o.y0 < y + 1.6 && over(o, x, z, 0.3))) return false;
  }
  return true;
}

/** A way there on foot, from here, round whatever is in the way. */
export function wayTo(world: World, from: { x: number; z: number }, to: { x: number; z: number }, wading = false): { x: number; z: number }[] {
  const chart = world.first || world.place || (inField(world, from) && inField(world, to)) ? onTheHill(world, from, to) : IN_TOWN;
  const { at } = chart;
  const solids = world.solids.filter((s) => !s.low && s.y1 > -30 && flat(s, at(SIDE * (SIDE >> 1) + (SIDE >> 1))) < 40);
  const height = new Float32Array(SIDE * SIDE);
  const free = new Uint8Array(SIDE * SIDE);
  // Nobody looks at every square of it. They look at the ones they come to.
  const looked = new Uint8Array(SIDE * SIDE);
  const look = (k: number): void => {
    if (looked[k]) return;
    looked[k] = 1;
    const p = at(k);
    height[k] = chart.high(p.x, p.z);
    // Whatever they are already squeezed up against, they can squeeze along.
    const berth = flat(p, from) < 0.7 ? 0.08 : 0.33;
    // Nobody walks into a dock on purpose.
    free[k] = chart.room(p.x, p.z, wading) > 0.28 && (wading || !chart.wet(p.x, p.z)) && !solids.some((s) => s.y1 > (height[k] as number) + 0.3 && s.y0 < (height[k] as number) + 1.6 && over(s, p.x, p.z, berth)) ? 1 : 0;
  };
  const [start, goal] = [chart.cell(from), chart.cell(to)];
  look(start);
  // Wherever they are, that is how high they are.
  height[start] = chart.high(from.x, from.z);
  const cost = new Float32Array(SIDE * SIDE).fill(Infinity);
  const back = new Int32Array(SIDE * SIDE).fill(-1);
  const open: number[] = [start];
  cost[start] = 0;
  const far = (k: number): number => Math.hypot((k % SIDE) - (goal % SIDE), Math.floor(k / SIDE) - Math.floor(goal / SIDE));
  /** How long the whole way would be, by each of them, if there were nothing else in it. */
  const all = new Float64Array(SIDE * SIDE);
  all[start] = far(start);
  let best = start;
  while (open.length > 0) {
    let i = 0;
    for (let j = 1; j < open.length; j++) if ((all[open[j] as number] as number) < (all[open[i] as number] as number)) i = j;
    const k = open.splice(i, 1)[0] as number;
    if (far(k) < far(best)) best = k;
    if (k === goal) break;
    const [cx, cy] = [k % SIDE, Math.floor(k / SIDE)];
    for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [1, -1], [-1, 1], [-1, -1]] as const) {
      const [nx, ny] = [cx + dx, cy + dy];
      if (nx < 0 || ny < 0 || nx >= SIDE || ny >= SIDE) continue;
      const n = nx + SIDE * ny;
      look(n);
      if (!free[n] && n !== goal) continue;
      if (dx !== 0 && dy !== 0) {
        const [a, b] = [cx + dx + SIDE * cy, cx + SIDE * (cy + dy)];
        look(a);
        look(b);
        if (!free[a] || !free[b]) continue;
      }
      const step = Math.abs((height[n] as number) - (height[k] as number));
      // Out of the water is up, and she can manage that much of it.
      const out = wading && step < chart.out && (height[n] as number) > (height[k] as number) && chart.wet(at(k).x, at(k).z) && !chart.wet(at(n).x, at(n).z);
      if (step > 0.42 && !out) continue;
      const c = (cost[k] as number) + Math.hypot(dx, dy) + step;
      if (c >= (cost[n] as number) - 1e-6) continue;
      if (cost[n] === Infinity) open.push(n);
      cost[n] = c;
      all[n] = (cost[n] as number) + far(n);
      back[n] = k;
    }
  }
  const out: { x: number; z: number }[] = [];
  for (let k = best; k >= 0 && k !== start; k = back[k] as number) out.push(at(k));
  return out.reverse();
}
