// Where a giant stands. It is her shadow, so it stands where her shadow would fall.

import { clamp, forward, wrap, yawTo } from '../sim/vec.ts';

/** How far off, for a giant so many times her size: far enough for its knees, near enough for it to be hers. */
export const gapOf = (size: number): number => 1.6 + size * 0.42;

/** Away from the lamp, unless that is right in front of the camera or right behind it. */
export function looms(her: { x: number; z: number }, lamp: { x: number; z: number } | null, view: number, size: number): { x: number; z: number; yaw: number } {
  const away = lamp ? yawTo(lamp, her) : view;
  const yaw = view + clamp(wrap(away - view), -1.15, 1.15);
  const f = forward(yaw);
  const d = gapOf(size);
  return { x: her.x + f.x * d, z: her.z + f.z * d, yaw };
}
