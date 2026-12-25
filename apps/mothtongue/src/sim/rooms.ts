// How far anybody can go, in places that aren't a field or a road. A place is a few ways through it, and how much
// room there is to either side of each of them.

import { clamp } from './vec.ts';

type P = { readonly x: number; readonly z: number };

export interface Room {
  way: readonly P[];
  r: number;
}

/** The nearest bit of a way, and how far off it is. */
export function onWay(way: readonly P[], x: number, z: number): { d: number; x: number; z: number } {
  let least = Infinity;
  let [bx, bz] = [x, z];
  for (let k = 0; k < way.length - 1; k++) {
    const a = way[k] as P;
    const b = way[k + 1] as P;
    const lx = b.x - a.x;
    const lz = b.z - a.z;
    const t = clamp(((x - a.x) * lx + (z - a.z) * lz) / (lx * lx + lz * lz || 1), 0, 1);
    const px = a.x + lx * t;
    const pz = a.z + lz * t;
    const d = (x - px) * (x - px) + (z - pz) * (z - pz);
    if (d < least) {
      least = d;
      bx = px;
      bz = pz;
    }
  }
  return { d: Math.sqrt(least), x: bx, z: bz };
}

export interface Place {
  /** How much there is to spare here. Less than nothing, and nobody could be here. */
  within(x: number, z: number): number;
  /** Keeps somebody in it. Returns whether they had to be. */
  hold(pos: { x: number; z: number }, radius: number): boolean;
}

/** A room, and the least box that all of its ways are in, so that most of them needn't be asked. */
type Boxed = Room & { x0: number; x1: number; z0: number; z1: number };
const boxed = (r: Room): Boxed => {
  const [xs, zs] = [r.way.map((p) => p.x), r.way.map((p) => p.z)];
  return { ...r, x0: Math.min(...xs), x1: Math.max(...xs), z0: Math.min(...zs), z1: Math.max(...zs) };
};
/** The most there could be to spare in it. */
const atBest = (r: Boxed, x: number, z: number): number => r.r - Math.hypot(Math.max(r.x0 - x, 0, x - r.x1), Math.max(r.z0 - z, 0, z - r.z1));

export function placeOf(list: readonly Room[]): Place {
  const rooms = list.map(boxed);
  return {
    within(x, z) {
      let most = -Infinity;
      for (const r of rooms) if (atBest(r, x, z) > most) most = Math.max(most, r.r - onWay(r.way, x, z).d);
      return most;
    },
    hold(pos, radius) {
      let most = -Infinity;
      let to = { x: pos.x, z: pos.z, d: 0, r: 0 };
      for (const r of rooms) {
        if (atBest(r, pos.x, pos.z) <= most) continue;
        const o = onWay(r.way, pos.x, pos.z);
        if (r.r - o.d <= most) continue;
        most = r.r - o.d;
        // Room enough here is room enough.
        if (most >= radius) return false;
        to = { ...o, r: r.r };
      }
      if (most >= radius || to.d < 1e-6) return false;
      const k = (to.r - radius) / to.d;
      pos.x = to.x + (pos.x - to.x) * k;
      pos.z = to.z + (pos.z - to.z) * k;
      return true;
    },
  };
}
