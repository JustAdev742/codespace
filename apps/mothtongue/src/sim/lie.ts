// The lie of the land, from the field out to the hills: where feet and eyes both find it.

import { ground } from './bonfire.ts';
import { fbm3, noise3 } from './noise.ts';
import { lerp, smooth } from './vec.ts';

/** Height for the eye. Inside the walls it is exactly what feet stand on; far out it grows into hills. */
export function landY(x: number, z: number): number {
  const d = Math.hypot(x, z);
  const near = ground(x, z);
  if (d < 40) return near;
  const far = smooth((d - 40) / 60);
  const a = Math.atan2(x, z);
  // The valley opens to the north, where the river is and where the moon comes up.
  const open = Math.max(0, Math.cos(a - Math.PI + 0.12)) ** 1.6;
  const roll = fbm3(x * 0.013 + 3, 0.5, z * 0.013 - 7, 3);
  const ridge = Math.max(0, 1 - Math.abs(noise3(x * 0.0085 + 11, 4, z * 0.0085)) * 1.6);
  const hills = (7 + 15 * ridge + 13 * (roll + 0.3)) * smooth((d - 46) / 95) * (1 - open * 0.94);
  const beyond = open * (24 * smooth((d - 175) / 90) + 9 * ridge * smooth((d - 150) / 60));
  // The town has a hill to itself, so that everybody can see who is still up.
  const town = 8.5 * Math.exp(-(((x + 88) ** 2 + (z + 111) ** 2) / 27 ** 2));
  const y = lerp(near, near * 0.92 + hills + beyond, far) + town * far;
  // And the river has cut its way past the bottom of it.
  return Math.min(y, lerp(FLOOR, Math.max(y, FLOOR), smooth((offRiver(x, z) - riverHalf(x)) / 15)));
}

/** The bed of the river. */
export const FLOOR = -8.7;
/** Middle line of the river, west to east. */
export const riverAt = (t: number): { x: number; z: number } => ({ x: lerp(-150, 150, t), z: -64 - 15 * Math.sin(t * 7.5 + 0.7) - 24 * (t - 0.45) ** 2 * 4 });
/** Half how wide it is, bank to bank. */
export const riverHalf = (x: number): number => 7.5 + 3.5 * Math.sin(((x + 150) / 300) * 17);
/** How far from the middle of it. */
export function offRiver(x: number, z: number): number {
  const t = (x + 150) / 300;
  const slope = (riverAt(t + 0.01).z - riverAt(t - 0.01).z) / 6;
  return Math.abs(z - riverAt(t).z) / Math.hypot(1, slope);
}
/** As high as the water ever gets. */
export const WATER = FLOOR + 0.55;
