// Where a giant stands. It is her shadow, so it stands where her shadow would fall.

import { clamp, forward, wrap, yawTo } from '../sim/vec.ts';

/** How far off, for a giant so many times her size: she can only just see its boots for its hem. */
export const gapOf = (size: number): number => 1 + size * 0.36;

/**
 * Away from the lamp, as near as may be. In a picture it stands up right behind her. While she is fighting it
 * stands at her shoulder, on one `side` or the other, or nobody would be able to see past its coat; and if the
 * camera has been backed up against something, `back` metres behind her, it stands further off.
 */
export function looms(her: { x: number; z: number }, lamp: { x: number; z: number } | null, view: number, size: number, side: -1 | 0 | 1 = 0, back = 99): { x: number; z: number; yaw: number } {
  const away = wrap((lamp ? yawTo(lamp, her) : view + 0.7) - view);
  const yaw = view + (side === 0 ? clamp(away, -0.6, 0.6) : side * clamp(away * side, 0.85, 1.45));
  const f = forward(yaw);
  const a = Math.cos(yaw - view) * back;
  const d = Math.max(gapOf(size), side === 0 ? 0 : Math.sqrt(Math.max(0, a * a - back * back + (size * 1.35) ** 2)) - a);
  return { x: her.x + f.x * d, z: her.z + f.z * d, yaw };
}

/** Which side of her that is. It stays where it is unless it would be plainly wrong. */
export function sideOf(her: { x: number; z: number }, lamp: { x: number; z: number } | null, view: number, was: -1 | 0 | 1): -1 | 1 {
  const away = wrap((lamp ? yawTo(lamp, her) : view + 0.7) - view);
  const now = away < 0 ? -1 : 1;
  return was === 0 || (Math.abs(away) > 0.6 && Math.abs(away) < 2.5) ? now : was;
}
