import { GRID_H, GRID_W } from "./map/defs";
import type { GameMap } from "./map/build";
import type { FloorId } from "./types";

export const DEG = Math.PI / 180;

export function normAngle(a: number): number {
  while (a > Math.PI) a -= 2 * Math.PI;
  while (a < -Math.PI) a += 2 * Math.PI;
  return a;
}

export function angleDiff(a: number, b: number): number {
  return Math.abs(normAngle(a - b));
}

export function dist(ax: number, ay: number, bx: number, by: number): number {
  return Math.hypot(ax - bx, ay - by);
}

export function clamp(v: number, lo: number, hi: number): number {
  return v < lo ? lo : v > hi ? hi : v;
}

export function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

/**
 * Returns true when the straight segment between two points on one floor is not
 * interrupted by an opaque tile. `doorOpaque(doorIndex)` decides whether a door
 * tile blocks sight right now. The start and end tiles never block.
 */
export function losClear(
  map: GameMap,
  f: FloorId,
  x0: number,
  y0: number,
  x1: number,
  y1: number,
  doorOpaque: (door: number) => boolean,
): boolean {
  const fl = map.floors[f];
  let cx = Math.floor(x0);
  let cy = Math.floor(y0);
  const ex = Math.floor(x1);
  const ey = Math.floor(y1);
  const dx = x1 - x0;
  const dy = y1 - y0;
  const stepX = dx > 0 ? 1 : -1;
  const stepY = dy > 0 ? 1 : -1;
  const tDeltaX = dx !== 0 ? Math.abs(1 / dx) : Infinity;
  const tDeltaY = dy !== 0 ? Math.abs(1 / dy) : Infinity;
  let tMaxX = dx !== 0 ? (dx > 0 ? cx + 1 - x0 : x0 - cx) * tDeltaX : Infinity;
  let tMaxY = dy !== 0 ? (dy > 0 ? cy + 1 - y0 : y0 - cy) * tDeltaY : Infinity;
  let guard = 0;
  while ((cx !== ex || cy !== ey) && guard++ < 200) {
    if (Math.abs(tMaxX - tMaxY) < 1e-9) {
      // passing exactly through a corner: blocked only if both side tiles block
      const a = blocks(fl, cx + stepX, cy, doorOpaque);
      const b = blocks(fl, cx, cy + stepY, doorOpaque);
      if (a && b) return false;
      cx += stepX;
      cy += stepY;
      tMaxX += tDeltaX;
      tMaxY += tDeltaY;
    } else if (tMaxX < tMaxY) {
      cx += stepX;
      tMaxX += tDeltaX;
    } else {
      cy += stepY;
      tMaxY += tDeltaY;
    }
    if (cx === ex && cy === ey) break;
    if (blocks(fl, cx, cy, doorOpaque)) return false;
  }
  return true;
}

function blocks(
  fl: GameMap["floors"][0],
  x: number,
  y: number,
  doorOpaque: (door: number) => boolean,
): boolean {
  if (x < 0 || y < 0 || x >= GRID_W || y >= GRID_H) return true;
  const i = y * GRID_W + x;
  if (fl.opaque[i]) return true;
  const d = fl.door[i];
  return d >= 0 && doorOpaque(d);
}

/** Is a point inside a view cone (yaw/fov in radians) within range? */
export function inCone(
  ox: number,
  oy: number,
  yaw: number,
  fov: number,
  range: number,
  px: number,
  py: number,
): boolean {
  const d = dist(ox, oy, px, py);
  if (d > range) return false;
  if (d < 0.6) return true;
  const a = Math.atan2(py - oy, px - ox);
  return angleDiff(a, yaw) <= fov / 2;
}
