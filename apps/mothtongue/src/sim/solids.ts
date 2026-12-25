import { keepOnHill, roomAt } from './hill.ts';
import type { Solid, World } from './types.ts';
import { holdIn, within } from './valley.ts';
import { clamp, forward, rightOf, type Vec3 } from './vec.ts';

/** How high a ledge can be and still count as a step rather than a wall. */
export const STEP = 0.35;

/** A point in a solid's own frame: `u` across it, `w` through it. */
function local(s: Solid, x: number, z: number): { u: number; w: number } {
  const f = forward(s.yaw);
  const r = rightOf(s.yaw);
  const dx = x - s.x;
  const dz = z - s.z;
  return { u: dx * r.x + dz * r.z, w: dx * f.x + dz * f.z };
}

/** Too far off to be touching it, whichever way round it is. Nearly everything is, and this is the quick way to say so. */
export function wide(s: Solid, x: number, z: number, margin: number): boolean {
  const dx = x - s.x;
  const dz = z - s.z;
  return dx * dx + dz * dz > 2 * ((s.r > 0 ? s.r * s.r : s.hx * s.hx + s.hz * s.hz) + margin * margin);
}

export function over(s: Solid, x: number, z: number, margin = 0): boolean {
  if (wide(s, x, z, margin)) return false;
  const { u, w } = local(s, x, z);
  if (s.r > 0) return Math.hypot(u, w) <= s.r + margin;
  return Math.abs(u) <= s.hx + margin && Math.abs(w) <= s.hz + margin;
}

/** The height of whatever would hold up feet that are at height `y`. */
export function floorAt(world: Pick<World, 'solids' | 'ground'>, x: number, z: number, y: number): number {
  let h = world.ground(x, z);
  for (const s of world.solids) {
    if (s.stand && s.y1 <= y + STEP && s.y1 > h && over(s, x, z)) h = s.y1;
  }
  return h;
}

/** Pushes a round body out of everything it has walked into. Returns the solid it leaned on hardest. */
export function pushOut(world: Pick<World, 'solids'>, pos: Vec3, radius: number, tall = 1.7): Solid | null {
  let hit: Solid | null = null;
  let deepest = 0;
  for (const s of world.solids) {
    if (s.low || pos.y >= s.y1 - (s.stand ? STEP : 0.02) || pos.y + tall <= s.y0 || wide(s, pos.x, pos.z, radius)) continue;
    const { u, w } = local(s, pos.x, pos.z);
    let nu: number;
    let nw: number;
    let depth: number;
    if (s.r > 0) {
      const d = Math.hypot(u, w);
      depth = s.r + radius - d;
      if (depth <= 0) continue;
      nu = d > 1e-6 ? u / d : 1;
      nw = d > 1e-6 ? w / d : 0;
    } else {
      const cu = clamp(u, -s.hx, s.hx);
      const cw = clamp(w, -s.hz, s.hz);
      const du = u - cu;
      const dw = w - cw;
      const d = Math.hypot(du, dw);
      if (d > 1e-6) {
        depth = radius - d;
        if (depth <= 0) continue;
        nu = du / d;
        nw = dw / d;
      } else {
        // Inside it: leave by the nearest side.
        const eu = s.hx - Math.abs(u);
        const ew = s.hz - Math.abs(w);
        if (eu < ew) {
          nu = Math.sign(u) || 1;
          nw = 0;
          depth = eu + radius;
        } else {
          nu = 0;
          nw = Math.sign(w) || 1;
          depth = ew + radius;
        }
      }
    }
    const f = forward(s.yaw);
    const r = rightOf(s.yaw);
    pos.x += (r.x * nu + f.x * nw) * depth;
    pos.z += (r.z * nu + f.z * nw) * depth;
    if (depth > deepest) {
      deepest = depth;
      hit = s;
    }
  }
  return hit;
}

type Edges = Pick<World, 'radius'> & Partial<Pick<World, 'country' | 'first' | 'place'>>;

/** Keeps a body inside the field, or once the gate has been opened, anywhere on the road and in the town. Returns true when it was stopped by the edge. */
export function keepIn(world: Edges, pos: Vec3, radius: number, wading = false): boolean {
  if (world.first) return keepOnHill(pos, radius, world.first.bounds);
  if (world.place) return world.place.hold(pos, radius);
  if (world.country?.open) return holdIn(pos, radius, wading);
  const d = Math.hypot(pos.x, pos.z);
  const max = world.radius - radius;
  if (d <= max) return false;
  pos.x *= max / d;
  pos.z *= max / d;
  return true;
}

/** Whether a standing body fits here without touching anything. */
export function clear(world: Edges & Pick<World, 'solids'>, x: number, z: number, y: number, radius: number): boolean {
  if (world.first ? roomAt(x, z, world.first.bounds) < radius : world.place ? world.place.within(x, z) < radius : world.country?.open ? within(x, z) < radius : Math.hypot(x, z) > world.radius - radius) return false;
  for (const s of world.solids) {
    if (s.low || y >= s.y1 - 0.02 || y + 1.7 <= s.y0) continue;
    if (over(s, x, z, radius)) return false;
  }
  return true;
}

/** A ledge in front of someone that they could pull themselves onto. */
export function ledge(world: World, pos: Vec3, yaw: number, reach: number, rise: number): Vec3 | null {
  const f = forward(yaw);
  for (const s of world.solids) {
    if (!s.stand || s.y1 <= pos.y + STEP || s.y1 > pos.y + rise) continue;
    if (!over(s, pos.x + f.x * reach, pos.z + f.z * reach, 0.05)) continue;
    // Land a little way in from the edge, straight ahead.
    let x = pos.x + f.x * (reach + 0.35);
    let z = pos.z + f.z * (reach + 0.35);
    if (!over(s, x, z, -0.2)) {
      const { u, w } = local(s, x, z);
      const cu = clamp(u, -Math.max(0, s.hx - 0.3), Math.max(0, s.hx - 0.3));
      const cw = clamp(w, -Math.max(0, s.hz - 0.3), Math.max(0, s.hz - 0.3));
      const sf = forward(s.yaw);
      const sr = rightOf(s.yaw);
      x = s.x + sr.x * cu + sf.x * cw;
      z = s.z + sr.z * cu + sf.z * cw;
    }
    return { x, y: s.y1, z };
  }
  return null;
}
