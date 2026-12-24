// How the land lies where people have been at it: the hill that was dug out to make room for the town, and how
// far the country has been let down so that the road and the streets can be laid on top.

import { ROAD } from '../sim/place.ts';
import { landY } from '../sim/lie.ts';
import { DOCK, GATE, SQUARE, inDock, inTown, quayAt, toTown, treadY } from '../sim/valley.ts';
import { clamp, lerp, offWay, smooth } from '../sim/vec.ts';
import { noise3 } from './noise.ts';

/** The part of the hill that is made separately, and finer, in the town's own measure. */
export const BANK = { u0: -19, u1: 29, v0: -36, v1: 13 } as const;

/** How far outside the part that was dug out of the hill somewhere is. Less than nothing, and it is in it. */
export function outside(u: number, v: number): number {
  const box = (u0: number, u1: number, v0: number, v1: number): number => {
    const [dx, dz] = [Math.max(u0 - u, u - u1), Math.max(v0 - v, v - v1)];
    return dx > 0 && dz > 0 ? Math.hypot(dx, dz) : Math.max(dx, dz);
  };
  return Math.min(box(quayAt(clamp(v, -7.4, GATE.v)) - 1, 10.9, -8, 12), box(-3.2, 10.9, -15, -7));
}

/** The hill round the town, which has been cut back to make room for it. */
function slopeY(u: number, v: number): number {
  const { x, z } = inTown(u, v);
  const land = landY(x, z) - SQUARE;
  const o = outside(u, v);
  const w = offWay(ROAD, x, z);
  // Before the gate it is whatever the road runs through.
  if (v > GATE.v + 0.4) return lerp(treadY(x, z) - SQUARE - 0.5 * (1 - smooth((w.d - 5) / 1.6)), Math.min(land, 0.2 + o * 1.05), smooth((u - 10) / 2.5));
  const rough = noise3(u * 0.35, 3, v * 0.35) * 0.5;
  let y = o > 0 ? Math.min(land, o * (1.02 + rough * 0.4)) : -0.4;
  // The lane goes up past the side of the inn.
  if (v < -6.6 && u < -2.6) {
    const lane = treadY(x, z) - SQUARE;
    // Under the lane itself it keeps out of the way.
    y = w.d < 3.1 ? lane - 0.42 * (1 - smooth((w.d - 2.3) / 0.8)) : Math.min(land, lerp(lane, y, smooth((w.d - 3.1) / 1.6)));
    if (u > -3.3) y = Math.min(y, lane + 0.1);
  }
  if (u < quayAt(v) && v > -8) y = Math.min(y, DOCK.bed - SQUARE);
  if (inDock(u, v)) y = DOCK.bed - SQUARE - 0.4;
  return y;
}

export interface Plot {
  /** 0 lies along the hill; 1 is tall, with its gable to the river. */
  kind: number;
  u: number;
  v: number;
  /** Above the square. */
  y: number;
  yaw: number;
  size: number;
  /** Only there from far away: something better takes its place. */
  stand?: boolean;
}
const plot = (kind: number, u: number, v: number, size: number, yaw = 0, stand = false): Plot => ({ kind, u, v, size, yaw, stand, y: stand ? -0.1 : slopeY(u, v + 1.4 * size) + 0.15 });

/** Up the hill in rows, each looking over the roof of the one below at whatever is going on across the water. */
export const PLOTS: readonly Plot[] = [
  // Three that can be walked up to, and are made again for that.
  plot(1, -0.3, -10.6, 1.06, 0, true),
  plot(0, 8.1, 0.2, 0.86, Math.PI / 2, true),
  plot(0, 0, 6.4, 0.72, 0, true),
  plot(1, -11.4, -11.6, 0.98, 0.22),
  plot(0, -10.6, -20.4, 1.12, 0.3),
  plot(0, 1.2, -20.6, 1.08, -0.12),
  plot(0, 8.4, -19.8, 1.1, 0.1),
  plot(1, 15.4, -14.4, 1.02, -0.2),
  plot(0, 15.6, -6.2, 1.08, -0.5),
  plot(0, 16.4, 1.8, 0.98, -0.36),
  plot(1, 14.8, -23.4, 1.1, -0.14),
  plot(0, 5.4, -27.6, 1.14, 0.2),
  plot(1, -4.6, -27.2, 1.06, 0.1),
  plot(0, -13.4, -28.4, 1.1, 0.34),
  plot(0, 22.8, -10.4, 1.05, -0.3),
  plot(1, 23.6, -19.6, 1.06, -0.24),
  plot(0, 22.6, -1.2, 0.96, -0.5),
  plot(0, 12.6, -31.4, 1.12, 0),
  plot(1, 1.4, -34.2, 1.12, 0.08),
];

/** The same hill, with a flat place cut in it under every house. */
export function bankY(u: number, v: number): number {
  let y = slopeY(u, v);
  if (v > -6 && u < 11) return y;
  for (const p of PLOTS) {
    if (p.stand) continue;
    const [du, dv] = [u - p.u, v - p.v];
    if (Math.abs(du) + Math.abs(dv) > 12) continue;
    const [c, s] = [Math.cos(p.yaw), Math.sin(p.yaw)];
    const [a, b] = [Math.abs(du * c - dv * s), Math.abs(du * s + dv * c)];
    const [hw, hd] = p.kind ? [2.3, 3.0] : [3.0, 2.2];
    const o = Math.max(a - hw * p.size, b - hd * p.size);
    y = lerp(y, p.y, smooth(1 - o / 1.5));
  }
  return y;
}

/** The country, let down out of the way wherever something is laid on top of it. */
export function cakeY(x: number, z: number): number {
  const land = landY(x, z);
  if (x > 8 || z > -10) return land;
  const { u, v } = toTown(x, z);
  const inside = Math.min(u - BANK.u0, BANK.u1 - u, v - BANK.v0, BANK.v1 - v);
  if (inside > 0) return lerp(land, Math.min(land, SQUARE + bankY(u, v)) - 2.4, smooth(inside / 3.2));
  const w = offWay(ROAD, x, z);
  const along = w.i > 0.4 && w.i < 78 ? smooth((w.i - 0.8) / 1.4) : 0;
  const down = along * smooth((11 - w.d) / 3.4);
  return down > 0 ? lerp(land, treadY(x, z) - 0.9, down) : land;
}
