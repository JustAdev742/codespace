import type { FireRequest } from '../../shared/net/protocol';
import type { WeaponListing } from '../../shared/services/catalog';
import type { WorldCollisionProvider } from './collision';
import type { ServerPlayer } from './entities';

/**
 * Server-side validation of shots. The client aims and reports what it hit (hit-scan
 * weapons); the server never takes the damage from the client. A claimed hit counts only if
 * every check passes:
 *
 *   weapon     the shooter owns it (database inventory) and it has ammunition (the server
 *              keeps the round count and charges every shot)
 *   rate       shots no faster than the weapon's fireIntervalMs (token bucket, 2-shot burst
 *              for timing jitter)
 *   origin     the muzzle is within reach of the shooter's validated position
 *   geometry   the direction is a unit vector, the hit point lies on the shot ray (within
 *              RAY_TOLERANCE_M) and within the weapon's range
 *   target     alive, in the session, and the hit point is on its body at one of its
 *              positions over the last LAG_COMP_MS (lag compensation: the shooter saw the
 *              target where it was up to one round trip ago)
 *   sight      the static world does not block the segment muzzle -> hit point
 *
 * Damage is the catalogue's per-hit damage, times the headshot multiplier when the hit point
 * is in the head band of the matched position, times the pellet count for shotguns (falling
 * off linearly to one pellet at maximum range). Player positions are at the feet.
 */

export const LAG_COMP_MS = 600;
export const RAY_TOLERANCE_M = 0.75;
/** Horizontal radius of a body hit around the player's position (m). */
export const BODY_RADIUS_M = 1.2;
/** Body vertical extent above the feet (m) and where the head starts. */
export const BODY_MIN_Y = -0.4;
export const BODY_MAX_Y = 2.3;
export const HEAD_MIN_Y = 1.45;
/** How far the muzzle may be from the shooter's position (m), plus speed x MUZZLE_LAG_S. */
export const MUZZLE_REACH_M = 3;
export const MUZZLE_LAG_S = 0.25;

export type ShotRejection = 'weapon' | 'rate' | 'no_ammo' | 'origin' | 'direction';
export type HitRejection = 'no_target' | 'range' | 'ray' | 'position' | 'sight';

/** Token bucket on the weapon's fire interval. Returns false if the shot is too soon. */
export function takeShot(p: ServerPlayer, w: WeaponListing, now: number): boolean {
  const interval = w.fireIntervalMs * 0.85;
  p.shotTokens = Math.min(2, p.shotTokens + (now - p.lastShotAt) / interval);
  p.lastShotAt = now;
  if (p.shotTokens < 1) return false;
  p.shotTokens -= 1;
  return true;
}

/** The shot itself: origin near the shooter and a unit direction. */
export function checkShot(p: ServerPlayer, f: FireRequest): ShotRejection | null {
  const [dx, dy, dz] = f.d;
  const len = Math.hypot(dx, dy, dz);
  if (!(len > 0.95 && len < 1.05)) return 'direction';
  const px = p.vehicle ? p.vehicle.x : p.x;
  const py = p.vehicle ? p.vehicle.y : p.y;
  const pz = p.vehicle ? p.vehicle.z : p.z;
  const speed = p.vehicle ? p.vehicle.motion.speed : p.motion.speed;
  const reach = MUZZLE_REACH_M + speed * MUZZLE_LAG_S;
  const [ox, oy, oz] = f.o;
  if (Math.hypot(ox - px, oz - pz) > reach || oy < py - 2 || oy > py + 3.5) return 'origin';
  return null;
}

export interface HitCheck {
  /** Height of the hit point above the matched position's feet (m). */
  heightAboveFeet: number;
  distance: number;
}

/**
 * Validate a claimed hit on `target` at `hp` for a shot from `o` along unit `d`. Returns the
 * matched geometry, or why the claim is refused.
 */
export function checkHit(
  target: ServerPlayer,
  w: WeaponListing,
  o: readonly [number, number, number],
  d: readonly [number, number, number],
  hp: readonly [number, number, number],
  now: number,
  world: WorldCollisionProvider,
  out: HitCheck,
): HitRejection | null {
  const vx = hp[0] - o[0];
  const vy = hp[1] - o[1];
  const vz = hp[2] - o[2];
  const dist = Math.hypot(vx, vy, vz);
  if (dist > w.range) return 'range';
  const len = Math.hypot(d[0], d[1], d[2]);
  const t = (vx * d[0] + vy * d[1] + vz * d[2]) / len;
  if (t < -0.5) return 'ray';
  const px = vx - (d[0] / len) * t;
  const py = vy - (d[1] / len) * t;
  const pz = vz - (d[2] / len) * t;
  if (Math.hypot(px, py, pz) > RAY_TOLERANCE_M) return 'ray';
  // lag compensation: any recent position of the target that the hit point lies on
  const radius = target.vehicle ? BODY_RADIUS_M + 2.5 : BODY_RADIUS_M;
  let matched = false;
  let height = 0;
  for (let k = 0; k < target.histCount && !matched; k++) {
    const i = (target.histHead - 1 - k + target.histT.length) % target.histT.length;
    if (now - target.histT[i]! > LAG_COMP_MS) break;
    const h = hp[1] - target.histY[i]!;
    if (Math.hypot(hp[0] - target.histX[i]!, hp[2] - target.histZ[i]!) <= radius && h >= BODY_MIN_Y && h <= BODY_MAX_Y) {
      matched = true;
      height = h;
    }
  }
  if (!matched) return 'position';
  if (world.segmentBlocked(o[0], o[1], o[2], hp[0], hp[1], hp[2])) return 'sight';
  out.heightAboveFeet = height;
  out.distance = dist;
  return null;
}

/** Damage of a validated hit. */
export function hitDamage(w: WeaponListing, headshot: boolean, distance: number): number {
  let dmg = w.damage;
  if (w.pellets > 1) dmg *= Math.max(1, w.pellets * (1 - distance / w.range));
  if (headshot) dmg *= w.headshotMultiplier;
  return Math.round(dmg * 10) / 10;
}
