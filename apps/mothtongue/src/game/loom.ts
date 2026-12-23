// Where a giant stands. It is her shadow, so it stands where her shadow would fall.

import { blocked } from '../sim/glimpse.ts';
import type { Solid } from '../sim/types.ts';
import { clamp, forward, rightOf, wrap, yawTo, type Vec3 } from '../sim/vec.ts';
import { houseClear } from './thorn.ts';

interface Spot {
  x: number;
  z: number;
}

/** How far off, for a giant so many times her size: she can only just see its boots for its hem. */
export const gapOf = (size: number): number => 1 + size * 0.36;
/** Half the width of its hem. */
const hemOf = (size: number): number => size * 0.34 + 0.25;
/** It steps over carts and over field walls, but it can't stand in the middle of a house. Things are this high from two metres underground. */
const HOUSE = 5.5;

/**
 * The best place near `p` that isn't in the middle of a house, or `p`. It won't tread on her, it would sooner go
 * on standing on the side it is on (`was`), it would sooner be seen, and it won't stand on whoever is at `eye`.
 */
export function clear(solids: readonly Solid[], p: Spot, size: number, her: Spot, was: Spot | null, eye: Spot | null): Spot {
  const hem = hemOf(size);
  let at = p;
  for (const s of solids) {
    if (s.r > 0 || s.y1 - s.y0 < HOUSE) continue;
    const [n, r] = [forward(s.yaw), rightOf(s.yaw)];
    const local = (q: Spot): [number, number] => [(q.x - s.x) * r.x + (q.z - s.z) * r.z, (q.x - s.x) * n.x + (q.z - s.z) * n.z];
    const world = (u: number, v: number): Spot => ({ x: s.x + r.x * u + n.x * v, z: s.z + r.z * u + n.z * v });
    const [u, v] = local(at);
    const [wide, deep] = [s.hx + hem, s.hz + hem];
    if (Math.abs(u) >= wide || Math.abs(v) >= deep) continue;
    const side = local(her)[1];
    let least = Infinity;
    for (const [a, b] of [
      [wide, v],
      [-wide, v],
      [u, deep],
      [u, -deep],
    ] as const) {
      const q = world(a, b);
      let cost = Math.hypot(a - u, b - v) + 9 * Math.max(0, gapOf(size) * 0.8 - Math.hypot(q.x - her.x, q.z - her.z));
      // From the other side of a house, all that anybody would see of it is its hat.
      if (b * side < 0 && Math.abs(a) < s.hx) cost += 3;
      if (was) cost += 1.5 * Math.hypot(q.x - was.x, q.z - was.z);
      if (eye) cost += 4 * Math.max(0, size * 1.15 - Math.hypot(q.x - eye.x, q.z - eye.z));
      if (cost < least) [least, at] = [cost, q];
    }
  }
  return at;
}

/** Which way it would come out of a house, having been pulled into one: straight back out of the side it went in by. */
export function out(solids: readonly Solid[], p: Spot, size: number): Spot {
  const hem = hemOf(size) * 0.92;
  for (const s of solids) {
    if (s.r > 0 || s.y1 - s.y0 < HOUSE) continue;
    const [n, r] = [forward(s.yaw), rightOf(s.yaw)];
    const u = (p.x - s.x) * r.x + (p.z - s.z) * r.z;
    const v = (p.x - s.x) * n.x + (p.z - s.z) * n.z;
    const [du, dv] = [s.hx + hem - Math.abs(u), s.hz + hem - Math.abs(v)];
    if (du <= 0 || dv <= 0) continue;
    const [a, b] = du < dv ? [Math.sign(u) * du, 0] : [0, (Math.sign(v) || 1) * dv];
    return { x: p.x + r.x * a + n.x * b, z: p.z + r.z * a + n.z * b };
  }
  return p;
}

/**
 * Away from the lamp, as near as may be. In a picture it stands up right behind her. While she is fighting it
 * stands at her shoulder, on one `side` or the other, or nobody would be able to see past its coat; and if the
 * camera has been backed up against something, `back` metres behind her, it stands further off. `was` is where it
 * is already: it would sooner not go anywhere, but it would sooner that than have a house between it and us.
 */
export function looms(solids: readonly Solid[], her: Vec3, lamp: Spot | null, view: number, size: number, side: -1 | 0 | 1 = 0, back = 99, was: Spot | null = null): Spot & { yaw: number } {
  const away = wrap((lamp ? yawTo(lamp, her) : view + 0.7) - view);
  const v = forward(view);
  const eye = side === 0 ? null : { x: her.x - v.x * back, z: her.z - v.z * back };
  /** Where that is, and how far it was from where it was meant to be. */
  const stand = (turn: number, more = 1): Spot & { shoved: number } => {
    const f = forward(view + turn);
    const a = Math.cos(turn) * back;
    const d = Math.max(gapOf(size), side === 0 ? 0 : Math.sqrt(Math.max(0, a * a - back * back + (size * 1.35) ** 2)) - a) * more;
    const p = { x: her.x + f.x * d, z: her.z + f.z * d };
    const q = clear(solids, p, size, her, was, eye);
    return { x: q.x, z: q.z, shoved: Math.hypot(q.x - p.x, q.z - p.z) };
  };
  if (!eye) {
    const turn = clamp(away, -0.6, 0.6);
    const { x, z } = stand(turn);
    return { x, z, yaw: view + turn };
  }
  const want = side * clamp(away * side, 0.85, 1.45);
  let best: Spot & { yaw: number } = { x: her.x, z: her.z, yaw: view + want };
  let least = Infinity;
  const hem = hemOf(size) * 0.8;
  // If the house is already out of the way, so that she can be seen, there is nothing to stand clear of.
  const through = houseClear({ ...eye, y: her.y + 2 }, her, null) < 0.45;
  for (const turn of [want, want + 0.35 * side, want - 0.35 * side, side * 0.35, -want, side * 2.1, side * -0.5])
    for (const more of [1, 1.7]) {
      const q = stand(turn, more);
      const off = Math.hypot(q.x - eye.x, q.z - eye.z);
      let cost = Math.abs(turn - want) * 1.1 + (more - 1) * 1.5 + 0.4 * q.shoved + 5 * Math.max(0, gapOf(size) * 0.75 - Math.hypot(q.x - her.x, q.z - her.z)) + 3 * Math.max(0, size - off);
      // All the way across it, and not only down the middle.
      const [ax, az] = [((q.z - eye.z) / off) * hem, (-(q.x - eye.x) / off) * hem];
      if (!through) for (const h of [0.55, 1.3]) for (const s of [-1, 0, 1]) if (blocked(solids, eye.x, her.y + 2, eye.z, q.x + ax * s, her.y + h * size, q.z + az * s, null)) cost += 0.9;
      if (was) cost += 0.45 * Math.hypot(q.x - was.x, q.z - was.z);
      if (cost < least) [least, best] = [cost, { x: q.x, z: q.z, yaw: view + turn }];
    }
  return best;
}

/** Which side of her that is. It stays where it is unless it would be plainly wrong. */
export function sideOf(her: Spot, lamp: Spot | null, view: number, was: -1 | 0 | 1): -1 | 1 {
  const away = wrap((lamp ? yawTo(lamp, her) : view + 0.7) - view);
  const now = away < 0 ? -1 : 1;
  return was === 0 || (Math.abs(away) > 0.6 && Math.abs(away) < 2.5) ? now : was;
}
