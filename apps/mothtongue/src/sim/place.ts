// Where things are, from the field to the town, and how high the ground is between them. Nothing in this
// file knows about anything else, so everything else can.

import { DEG, bend, clamp, smooth } from './vec.ts';

/** Bearing and height of the moon. Low enough to sit behind the shoulders of someone on a hay wain. */
export const MOON = { az: Math.PI - 15 * DEG, el: 9.5 * DEG, size: 2 * DEG };
export const FIELD = 17.5;

export const PLACE = {
  fire: { x: 0, z: 0 },
  wain: { x: 6.5, z: -9.2 },
  thorn: { x: -10.5, z: -4.4 },
  lantern: { x: 9.7, z: 3.7 },
  gable: { x: 14, z: 5.3 },
  scythes: { x: -8, z: 8.4 },
  scarecrow: { x: 3.4, z: 13 },
  brazier: { x: -4.6, z: -12.6 },
  gate: { x: -10.6, z: -14.2 },
} as const;

/** Out at the gate, and down to the town by the water. */
export const ROAD: readonly { readonly x: number; readonly z: number }[] = bend(
  [
    { x: -10.6, z: -14.2 },
    { x: -14.4, z: -20.8 },
    { x: -16.4, z: -28.4 },
    { x: -22, z: -35.6 },
    { x: -31, z: -41.2 },
    { x: -40.5, z: -48.4 },
    { x: -50, z: -56.8 },
    { x: -56.6, z: -63.8 },
    // Over the bridge.
    { x: -60, z: -69 },
    { x: -63.4, z: -74.2 },
    { x: -65.6, z: -81.5 },
    { x: -72.5, z: -86.6 },
    { x: -80.5, z: -90.4 },
    { x: -85, z: -98.5 },
  ],
  6,
);

/** The lie of the land. Gentle inside the walls; outside, it falls to the river and climbs to the hills. */
export function ground(x: number, z: number): number {
  const d = Math.hypot(x, z);
  const roll =
    0.16 * Math.sin(x * 0.23 + 1.1) * Math.cos(z * 0.2 - 0.4) + 0.07 * Math.sin(x * 0.51 - z * 0.37) - 0.03;
  // Trodden flat where the fire is.
  const inner = roll * smooth((d - 1.5) / 5);
  if (d < FIELD) return inner;
  const out = d - FIELD;
  // North and west, the valley; every other way, rising ground.
  const down = clamp(0.5 - (z * 0.8 + x * 0.35) / d, 0, 1);
  const fall = -9 * smooth(out / 46) * smooth(down * 1.6 - 0.35);
  const rise = 6.5 * smooth(out / 40) * smooth(1.15 - down * 2.1);
  const lump = 0.9 * Math.sin(x * 0.085 + 2) * Math.sin(z * 0.075 + 0.6) * smooth(out / 14);
  return inner + fall + rise + lump;
}
