import { BALANCE } from '../config/balance.ts';
import { hypot } from '../core/math.ts';
import type { Vec3 } from '../core/math.ts';
import type { Fighter } from './fighter.ts';

const B = BALANCE.body;

export interface BodyHit { t: number; head: boolean }

function raySphere(o: Vec3, d: Vec3, cx: number, cy: number, cz: number, r: number): number {
  const ox = o.x - cx, oy = o.y - cy, oz = o.z - cz;
  const b = ox * d.x + oy * d.y + oz * d.z;
  const c = ox * ox + oy * oy + oz * oz - r * r;
  if (c <= 0) return 0;
  const h = b * b - c;
  if (h < 0) return Infinity;
  const t = -b - Math.sqrt(h);
  return t >= 0 ? t : Infinity;
}

/** Ray against an upright capsule given by its two end-sphere heights. */
function rayUpright(o: Vec3, d: Vec3, x: number, z: number, y0: number, y1: number, r: number): number {
  const ox = o.x - x, oz = o.z - z;
  const a = d.x * d.x + d.z * d.z;
  let best = Infinity;
  if (a > 1e-9) {
    const b = ox * d.x + oz * d.z;
    const c = ox * ox + oz * oz - r * r;
    const h = b * b - a * c;
    if (h >= 0) {
      const t = c <= 0 ? 0 : (-b - Math.sqrt(h)) / a;
      const y = o.y + d.y * t;
      if (t >= 0 && y >= y0 && y <= y1) best = t;
    }
  }
  return Math.min(best, raySphere(o, d, x, y0, z, r), raySphere(o, d, x, y1, z, r));
}

export const headY = (f: Fighter): number => f.pos.y + f.height - B.headRadius - 0.02;
export const chestY = (f: Fighter): number => f.pos.y + f.height * 0.62;

export function hitFighter(f: Fighter, o: Vec3, d: Vec3, max: number): BodyHit | null {
  // Cheap reject: closest approach to the middle of the body.
  const mx = f.pos.x - o.x, my = f.pos.y + f.height * 0.5 - o.y, mz = f.pos.z - o.z;
  const along = mx * d.x + my * d.y + mz * d.z;
  const reach = f.height * 0.5 + 0.35;
  if (along < -reach || along > max + reach) return null;
  if (mx * mx + my * my + mz * mz - along * along > reach * reach) return null;

  const head = raySphere(o, d, f.pos.x, headY(f), f.pos.z, B.headRadius);
  const top = f.height - 2 * B.headRadius - B.chestRadius + 0.05;
  const body = rayUpright(o, d, f.pos.x, f.pos.z, f.pos.y + B.chestRadius, f.pos.y + Math.max(top, B.chestRadius), B.chestRadius);
  const t = Math.min(head, body);
  if (t > max) return null;
  return { t, head: head <= body };
}

/** Distance from a point to the nearest part of the body. */
export function bodyDistance(f: Fighter, p: Vec3): number {
  const y = Math.min(Math.max(p.y, f.pos.y + 0.25), f.pos.y + f.height - 0.2);
  return Math.max(0, hypot(p.x - f.pos.x, p.y - y, p.z - f.pos.z) - B.chestRadius);
}
