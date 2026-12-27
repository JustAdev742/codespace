// The thread, for anybody who has lost it. Whoever is getting on with things never sees it. When somebody has been
// getting nowhere for a while it goes along the ground from her feet to whatever there is to be done next, and it stays
// there for as long as she is going that way.

import { onWay } from './rooms.ts';
import type { Hero, World } from './types.ts';
import { clamp, flat } from './vec.ts';
import { wayTo } from './way.ts';

type P = { readonly x: number; readonly z: number };

/** Something there is to be done, and where to stand to do it. */
export interface Next {
  /** Which of them it is. Once it is a different one, she has got somewhere. */
  what: string;
  x: number;
  z: number;
  /** How near that is near enough. */
  near: number;
  /** The way there, if there is only the one, and it isn't round anything. */
  by?: readonly P[];
}

export interface Lead {
  what: string;
  /** For how long she has been getting nowhere. */
  lost: number;
  /** How far off it was a moment ago, and how fast she has been getting nearer to it. */
  far: number;
  nearing: number;
  /** Where it goes, and since when. Null, and there isn't any call for it. */
  way: readonly P[] | null;
  t: number;
  /** For how long she has taken no notice of it. */
  idle: number;
  /** How often there has been any call for it. Nobody has as much patience with a thing the second time. */
  times: number;
}

export const lead = (): Lead => ({ what: '', lost: 0, far: Infinity, nearing: 0, way: null, t: 0, idle: 0, times: 0 });

const PATIENCE = 12;
const AGAIN = 7;
/** Anybody who isn't going anywhere at all doesn't know where to go. */
const STANDING = 1.6;
/** Nobody keeps on at somebody who doesn't want telling. */
const IGNORED = 15;

/** From where she is, along something that goes the right way already. */
function along(by: readonly P[], h: Hero, to: P): P[] {
  if (by.length < 2) return [to];
  const o = onWay(by, h.pos.x, h.pos.z);
  let k = 0;
  let least = Infinity;
  for (let i = 0; i < by.length - 1; i++) {
    const q = onWay([by[i] as P, by[i + 1] as P], o.x, o.z).d;
    if (q < least - 1e-6) [least, k] = [q, i];
  }
  // Not back to the middle of it first, and then on. She can cut the corner.
  const rest = by.slice(k + 1).filter((p) => flat(p, h.pos) > 2.5);
  return [...rest, to];
}

/** Nobody walks round a green in squares. */
function eased(way: readonly P[]): P[] {
  let now = [...way];
  for (let k = 0; k < 4; k++)
    now = now.map((p, i) => {
      const [a, b] = [now[i - 1], now[i + 1]];
      return a && b ? { x: (a.x + 2 * p.x + b.x) / 4, z: (a.z + 2 * p.z + b.z) / 4 } : p;
    });
  return now;
}

/** How far it still is, going that way. */
function left(way: readonly P[], h: Hero): number {
  let least = Infinity;
  let far = 0;
  for (let i = way.length - 2; i >= 0; i--) {
    const [a, b] = [way[i] as P, way[i + 1] as P];
    const o = onWay([a, b], h.pos.x, h.pos.z);
    const d = o.d * 1.2 + flat(o, b) + far;
    if (d < least) least = d;
    far += flat(a, b);
  }
  return least;
}

/** `told` is whether somebody is in the middle of telling her, which is not the same as not knowing. */
export function stepLead(world: World, to: Next | null, dt: number, told = false): void {
  const l = world.lead;
  const h = world.heroes[0] as Hero;
  if ((to?.what ?? '') !== l.what) Object.assign(l, { what: to?.what ?? '', lost: 0, far: Infinity, nearing: 0, way: null, t: 0, idle: 0 });
  if (!to) return;
  const straight = flat(h.pos, to);
  const d = l.way ? left(l.way, h) : straight;
  l.nearing += (clamp(l.far === Infinity ? 0 : (l.far - d) / dt, -6, 6) - l.nearing) * Math.min(1, dt * 1.6);
  l.far = d;
  const getting = l.nearing > 0.7;
  const still = Math.hypot(h.vel.x, h.vel.z) < 0.4;
  l.lost = getting ? Math.max(0, l.lost - dt) : l.lost + dt * (told ? 0.3 : still ? STANDING : 1);
  const go = (): void => {
    l.way = [{ x: h.pos.x, z: h.pos.z }, ...(to.by ? along(to.by, h, to) : eased([...wayTo(world, h.pos, to, world.first !== null), { x: to.x, z: to.z }]))];
    l.t = 0;
    l.far = Infinity;
  };
  if (!l.way) {
    if (l.lost < (l.times ? AGAIN : PATIENCE) || straight < to.near + 0.1) return;
    l.times++;
    l.idle = 0;
    go();
    return;
  }
  l.t += dt;
  l.idle = getting ? 0 : l.idle + dt;
  if (straight < to.near || l.idle > IGNORED) {
    l.way = null;
    l.far = Infinity;
    l.lost = 0;
    return;
  }
  // She has gone some other way, or it has.
  const end = l.way[l.way.length - 1] as P;
  if (l.t > 0.8 && (onWay(l.way, h.pos.x, h.pos.z).d > 2 || flat(end, to) > 0.9)) go();
}
