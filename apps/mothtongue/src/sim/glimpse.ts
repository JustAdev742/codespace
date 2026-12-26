// The Glimpse: what someone thinks they saw.
//
// One pure function decides it for everybody. Enemies, townsfolk, a friend, the gold knots, the
// stitched picture and the tests all ask this and nothing else, so no picture can promise
// something the rules would not deliver.

import type { BorneProp, PartId, PoolProp, Prop, ShadeProp, Sight, SkyProp, Solid, StandingProp } from './types.ts';
import { DEG, clamp, forward, rightOf, wrap, type Vec3 } from './vec.ts';

/** How far off a line-up can be, in the witness's view, and still fool them. */
export const FORGIVE = 5 * DEG;
/** Nearer than this they can see perfectly well what you are. Farther, they can't see you. */
export const TOO_NEAR = 2.6;
export const TOO_FAR = 24;
/** Unless all they are looking at is a shape with the sun behind it. */
export const OUTLINE = 31;

export const EYE = 1.58;

/** How high each part of a standing hero is, in metres above the feet. */
export const PART_HEIGHT: Record<PartId, number> = {
  head: 1.72,
  hands: 1.2,
  back: 1.2,
  feet: 0.06,
  shadow: 1.0,
};
const SHOULDERS = 1.42;

export interface GlimpseWorld {
  props: readonly Prop[];
  solids: readonly Solid[];
}

interface Look {
  az: number;
  el: number;
  /** Distance along the ground. */
  d: number;
}

function look(eye: Vec3, x: number, y: number, z: number): Look {
  const dx = x - eye.x;
  const dz = z - eye.z;
  const d = Math.hypot(dx, dz);
  return { az: Math.atan2(dx, dz), el: Math.atan2(y - eye.y, d), d };
}

/** True when a straight line between two points runs into something that stops the eye. */
export function blocked(
  solids: readonly Solid[],
  ax: number,
  ay: number,
  az: number,
  bx: number,
  by: number,
  bz: number,
  ignore: string | null,
): boolean {
  const lx = bx - ax;
  const lz = bz - az;
  const long = lx * lx + lz * lz;
  for (const s of solids) {
    if (!s.blocks || s.id === ignore) continue;
    // Nowhere near the line at all, whichever way round it is.
    const cx = s.x - ax;
    const cz = s.z - az;
    const k = long > 0 ? Math.max(0, Math.min(1, (cx * lx + cz * lz) / long)) : 0;
    const ox = cx - lx * k;
    const oz = cz - lz * k;
    if (ox * ox + oz * oz > (s.r > 0 ? s.r * s.r : s.hx * s.hx + s.hz * s.hz) + 1e-6) continue;
    // Work in the solid's own frame.
    const sin = Math.sin(s.yaw);
    const cos = Math.cos(s.yaw);
    const px = (ax - s.x) * -cos + (az - s.z) * sin;
    const pz = (ax - s.x) * sin + (az - s.z) * cos;
    const qx = (bx - s.x) * -cos + (bz - s.z) * sin;
    const qz = (bx - s.x) * sin + (bz - s.z) * cos;
    let t0 = 0;
    let t1 = 1;
    if (s.r > 0) {
      const dx = qx - px;
      const dz = qz - pz;
      const a = dx * dx + dz * dz;
      const b = 2 * (px * dx + pz * dz);
      const c = px * px + pz * pz - s.r * s.r;
      const disc = b * b - 4 * a * c;
      if (disc <= 0 || a < 1e-9) continue;
      const root = Math.sqrt(disc);
      t0 = Math.max(t0, (-b - root) / (2 * a));
      t1 = Math.min(t1, (-b + root) / (2 * a));
    } else {
      // Across it, and then through it.
      const across = qx - px;
      if (Math.abs(across) >= 1e-9) {
        const u = (-s.hx - px) / across;
        const w = (s.hx - px) / across;
        t0 = Math.max(t0, Math.min(u, w));
        t1 = Math.min(t1, Math.max(u, w));
      } else if (Math.abs(px) > s.hx) continue;
      const through = qz - pz;
      if (Math.abs(through) >= 1e-9) {
        const u = (-s.hz - pz) / through;
        const w = (s.hz - pz) / through;
        t0 = Math.max(t0, Math.min(u, w));
        t1 = Math.min(t1, Math.max(u, w));
      } else if (Math.abs(pz) > s.hz) continue;
    }
    if (t0 >= t1) continue;
    // Somewhere between t0 and t1 the line is over the solid's footprint. Is it low enough to hit?
    const lowest = Math.min(ay + (by - ay) * t0, ay + (by - ay) * t1);
    const highest = Math.max(ay + (by - ay) * t0, ay + (by - ay) * t1);
    if (lowest < s.y1 && highest > s.y0) return true;
  }
  return false;
}

const deg = (a: number): number => a / DEG;

function standing(eye: Vec3, hero: Vec3, p: StandingProp, solids: readonly Solid[]): Sight | null {
  const beyond = Math.hypot(p.x - hero.x, p.z - hero.z);
  if (beyond < p.gap[0] || beyond > p.gap[1]) return null;
  // Most things are nowhere near behind her, and that can be told without measuring a single angle.
  const [hx, hz, px, pz] = [hero.x - eye.x, hero.z - eye.z, p.x - eye.x, p.z - eye.z];
  const [near, far] = [Math.hypot(hx, hz), Math.hypot(px, pz)];
  if (far <= near || hx * px + hz * pz < 0.5 * near * far) return null;
  const part = look(eye, hero.x, hero.y + PART_HEIGHT[p.part], hero.z);
  const mid = look(eye, p.x, p.y + (p.y0 + p.y1) / 2, p.z);

  const allow = FORGIVE + Math.atan2(p.half, mid.d) * 0.35;
  const miss = Math.abs(wrap(mid.az - part.az));
  if (miss > allow) return null;

  const foot = Math.atan2(p.y + p.y0 - eye.y, mid.d);
  const top = Math.atan2(p.y + p.y1 - eye.y, mid.d);
  // Antlers have to grow out of the top of the head, and another head has to be next to hers. Everything else only has to be behind.
  const off = p.cry === 'twin' ? Math.abs(top - part.el) : p.part === 'head' ? Math.abs(foot - part.el) : Math.max(0, foot - part.el, part.el - top);
  if (off > FORGIVE) return null;

  if (blocked(solids, eye.x, eye.y, eye.z, p.x, p.y + (p.y0 + p.y1) / 2, p.z, p.solid)) return null;
  return {
    prop: p.id,
    cry: p.cry,
    part: p.part,
    miss: deg(miss),
    slack: deg(allow - miss),
    dist: part.d,
  };
}

function sky(eye: Vec3, hero: Vec3, p: SkyProp, solids: readonly Solid[]): Sight | null {
  const part = look(eye, hero.x, hero.y + SHOULDERS, hero.z);
  const cos =
    Math.cos(part.el) * Math.cos(p.el) * Math.cos(wrap(part.az - p.az)) + Math.sin(part.el) * Math.sin(p.el);
  const miss = Math.acos(clamp(cos, -1, 1));
  const allow = FORGIVE + p.size;
  if (miss > allow) return null;
  const f = forward(p.az);
  const reach = 90;
  if (
    blocked(
      solids,
      eye.x,
      eye.y,
      eye.z,
      eye.x + f.x * reach,
      eye.y + Math.tan(p.el) * reach,
      eye.z + f.z * reach,
      p.solid,
    )
  )
    return null;
  return { prop: p.id, cry: p.cry, part: p.part, miss: deg(miss), slack: deg(allow - miss), dist: part.d };
}

/** Where the lantern throws the hero's shadow: a spot on the wall, and how many times life size. */
export function shadowOnWall(p: ShadeProp, x: number, z: number): { x: number; z: number; grow: number; along: number } | null {
  const n = forward(p.wall.yaw);
  const s = rightOf(p.wall.yaw);
  const lamp = (p.x - p.wall.x) * n.x + (p.z - p.wall.z) * n.z;
  const here = (x - p.wall.x) * n.x + (z - p.wall.z) * n.z;
  if (here < 0.5 || lamp - here < 0.45) return null;
  const grow = lamp / (lamp - here);
  const wx = p.x + (x - p.x) * grow;
  const wz = p.z + (z - p.z) * grow;
  const along = (wx - p.wall.x) * s.x + (wz - p.wall.z) * s.z;
  if (Math.abs(along) > p.wall.half - 0.2) return null;
  return { x: wx, z: wz, grow, along };
}

/** The shadow has to be at least this many times life size before anybody gasps. */
export const GIANT = 2.1;

function shade(eye: Vec3, hero: Vec3, p: ShadeProp, solids: readonly Solid[]): Sight | null {
  const spot = shadowOnWall(p, hero.x, hero.z);
  if (!spot || spot.grow < GIANT) return null;
  // They have to be on the lit side of the wall to see it.
  const n = forward(p.wall.yaw);
  if ((eye.x - p.wall.x) * n.x + (eye.z - p.wall.z) * n.z < 0.8) return null;

  const high = Math.min(p.wall.top, 1.8 * spot.grow);
  const part = look(eye, hero.x, hero.y + PART_HEIGHT.shadow, hero.z);
  const mid = look(eye, spot.x, p.y + high * 0.5, spot.z);
  if (mid.d <= part.d) return null;
  const allow = FORGIVE + Math.atan2(0.42 * spot.grow, mid.d) * 0.6;
  const miss = Math.abs(wrap(mid.az - part.az));
  if (miss > allow) return null;
  if (blocked(solids, eye.x, eye.y, eye.z, spot.x + n.x * 0.05, p.y + high * 0.5, spot.z + n.z * 0.05, p.solid))
    return null;
  return { prop: p.id, cry: p.cry, part: p.part, miss: deg(miss), slack: deg(allow - miss), dist: part.d };
}

/** Whatever is on her shoulders is part of her outline, if all that can be seen of either of them is an outline. */
function borne(eye: Vec3, hero: Vec3, p: BorneProp): Sight | null {
  if (Math.hypot(p.x - hero.x, p.z - hero.z) > 0.6) return null;
  const part = look(eye, hero.x, hero.y + PART_HEIGHT[p.part], hero.z);
  if (part.d < p.far) return null;
  const miss = Math.abs(wrap(part.az - p.az));
  const allow = FORGIVE + p.glare;
  if (miss > allow) return null;
  return { prop: p.id, cry: p.cry, part: p.part, miss: deg(miss), slack: deg(allow - miss), dist: part.d };
}

/** How far inside a pool a place is, in metres. Less than nothing is how far outside. */
export function inPool(p: PoolProp, x: number, z: number): number {
  const dx = x - p.x;
  const dz = z - p.z;
  if (p.r > 0) return p.r - Math.hypot(dx, dz);
  const [f, r] = [forward(p.yaw), rightOf(p.yaw)];
  return Math.min(p.hx - Math.abs(dx * r.x + dz * r.z), p.hz - Math.abs(dx * f.x + dz * f.z));
}
/** Mist has to be round her ankles. */
const ANKLE = 0.3;
/** And water has to look as if it goes on for a bit, once it has started. */
const GOES_ON = 1.8;

/**
 * What there is to be seen round her feet. Mist, she has to be standing in. Water, she has to be standing in
 * front of, and near enough to the edge that nobody could tell from there which side of it she was.
 */
function pool(eye: Vec3, hero: Vec3, p: PoolProp): Sight | null {
  const part = look(eye, hero.x, hero.y + PART_HEIGHT[p.part], hero.z);
  const inside = inPool(p, hero.x, hero.z);
  const seen = (miss: number, allow: number): Sight => ({ prop: p.id, cry: p.cry, part: p.part, miss: deg(miss), slack: deg(allow - miss), dist: part.d });
  if (p.over) return inside < ANKLE || Math.abs(hero.y - p.y) > 0.9 ? null : seen(Math.max(0, 1.2 - inside) * 3 * DEG, FORGIVE);
  if (inside > -0.05 || hero.y > p.y + 1.6) return null;
  // Straight on past her feet from wherever they are looking from, until it is wet.
  const [ux, uz] = [(hero.x - eye.x) / part.d, (hero.z - eye.z) / part.d];
  for (let t = 0.1; t < 5; t += 0.1) {
    if (inPool(p, hero.x + ux * t, hero.z + uz * t) <= 0) continue;
    const edge = Math.atan2(p.y - eye.y, part.d + t);
    const miss = Math.abs(edge - part.el);
    if (miss > FORGIVE || inPool(p, hero.x + ux * (t + GOES_ON), hero.z + uz * (t + GOES_ON)) <= 0) return null;
    return seen(miss, FORGIVE);
  }
  return null;
}

/**
 * Everything a witness could mistake the hero for, best first.
 *
 * `eye` is where the witness's eyes are and `hero` is where the hero's feet are. Nothing else about
 * either of them matters, nothing is changed, and nothing is random. Whoever only wants to know about
 * one thing can say which.
 */
export function glimpse(eye: Vec3, hero: Vec3, world: GlimpseWorld, only: string | null = null): Sight[] {
  const d = Math.hypot(hero.x - eye.x, hero.z - eye.z);
  if (d < TOO_NEAR || d > OUTLINE) return [];

  const seen: Sight[] = [];
  for (const p of world.props) {
    if (!p.on || (only !== null && p.id !== only) || (d > TOO_FAR && p.shape !== 'borne')) continue;
    const s =
      p.shape === 'standing'
        ? standing(eye, hero, p, world.solids)
        : p.shape === 'sky'
          ? sky(eye, hero, p, world.solids)
          : p.shape === 'borne'
            ? borne(eye, hero, p)
            : p.shape === 'pool'
              ? pool(eye, hero, p)
              : shade(eye, hero, p, world.solids);
    if (s) seen.push(s);
  }
  // Whether there is anything in the way of her takes the longest to find out, and hardly ever needs finding out.
  if (seen.length === 0 || blocked(world.solids, eye.x, eye.y, eye.z, hero.x, hero.y + SHOULDERS, hero.z, null)) return [];
  return seen.sort((a, b) => b.slack - a.slack || (a.prop < b.prop ? -1 : 1));
}
