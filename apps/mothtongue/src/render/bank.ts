// How the land lies where people have been at it: the hill that was dug out to make room for the town, and how
// far the country has been let down so that the road and the streets can be laid on top.

import { ROAD } from '../sim/place.ts';
import { WATER, landY } from '../sim/lie.ts';
import { ARCH, DOCK, GATE, MILES, SQUARE, beside, inTown, quayAt, toTown, treadY, wideAt } from '../sim/valley.ts';
import { clamp, lerp, offWay, smooth } from '../sim/vec.ts';
import { noise3 } from './noise.ts';

/** The part of the hill that is made separately, and finer, in the town's own measure. */
export const BANK = { u0: -19, u1: 29, v0: -36, v1: 13 } as const;

/** Where it stops on the river side: in the middle of the river, where nobody will see it do it. */
export const bankEdge = (v: number): number => lerp(-14, BANK.u0, smooth((-13 - v) / 11));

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
  if (v > GATE.v + 0.4) {
    const at = roadside(x, z);
    return lerp(treadY(x, z) - fallAt(x, z, at.i, at.off) - SQUARE - 0.5 * (1 - smooth((w.d - 5) / 1.6)), Math.min(land, 0.2 + o * 1.05), smooth((u - 10) / 2.5));
  }
  const rough = noise3(u * 0.35, 3, v * 0.35) * 0.5;
  let y = o > 0 ? Math.min(land, o * (1.02 + rough * 0.4)) : -0.4;
  // The lane goes up past the side of the inn.
  if (v < -6.6 && u < -2.6) {
    const lane = treadY(x, z) - SQUARE;
    // Under the lane itself it keeps out of the way.
    y = w.d < 3.1 ? lane - 0.42 * (1 - smooth((w.d - 2.3) / 0.8)) : Math.min(land, lerp(lane, y, smooth((w.d - 3.1) / 1.6)));
    if (u > -3.3) y = Math.min(y, lane + 0.1);
  }
  // Let go a good way in from the edge of the quay, or it leans out through the stones of it.
  if (u < quayAt(v) + 0.75 && v > -8 && v < GATE.v - 0.6) y = Math.min(y, DOCK.bed - SQUARE);
  else if (u < quayAt(v) && v > -8) y = Math.min(y, DOCK.bed - SQUARE);
  // And well clear of the walls of it, or a corner of the hill comes through between the stones.
  if (u > DOCK.u0 - 1 && u < DOCK.u1 + 0.9 && v > DOCK.v0 - 0.9 && v < DOCK.v1 + 0.9) y = DOCK.bed - SQUARE - 0.4;
  return y;
}

/** Where a wheel goes, and has been going for four hundred years. */
export const WHEEL = 0.72;

/** How far to either side the road is drawn: less, near the wall of the town. */
export const EDGE = 11.4;
export const edgeAt = (miles: number): number => lerp(EDGE, 7.5, smooth((miles - (MILES[61] as number) + 9) / 9));

/** Where somewhere is, as the road sees it: which joint it is nearest to, and how far off to one side. Over nought is the river's. */
export function roadside(x: number, z: number): { i: number; off: number } {
  const w = offWay(ROAD, x, z);
  const p = beside(Math.min(w.i, 61.99));
  return { i: w.i, off: (x - p.x) * -Math.cos(p.yaw) + (z - p.z) * Math.sin(p.yaw) > 0 ? w.d : -w.d };
}

/** Past where anybody can walk, if there is a river there, the edge of the road goes down into it like any other bank: this far. */
export function fallAt(x: number, z: number, i: number, off: number): number {
  // As far as the wall of the town.
  if (i > 63) return 0;
  let from = wideAt(Math.min(i, 61.99), off > 0) + 0.3;
  // There is a hut on this side of the bridge, and an old woman beside it.
  if (off < 0 && i < 45) from = Math.max(from, lerp(5.8, 0, smooth((i - 43.1) / 1.9)));
  const over = Math.abs(off) - from;
  if (over <= 0) return 0;
  // On the bridge it goes down a good deal quicker.
  return smooth((WATER + 0.5 - landY(x, z)) / 0.9) * over * lerp(0.62, 9, smooth((i - 42.6) / 0.6) * smooth((53.3 - i) / 0.6));
}

/** How high the road is drawn at one of its joints, so far off the middle of it, where it is so wide altogether. */
export function laneY(x: number, z: number, i: number, off: number, lim: number): number {
  const o = Math.abs(off);
  const rut = Math.max(0, 1 - Math.abs(o - WHEEL) / 0.28);
  const crown = Math.max(0, 1 - o / 0.5);
  const rough = o > 1.6 ? smooth((o - 1.6) / 2.4) * noise3(x * 0.9, 4, z * 0.9) * 0.05 : 0;
  // The edges of it are tucked in.
  const y = treadY(x, z) + noise3(x * 1.7, 7, z * 1.7) * 0.012 - rut * 0.026 + crown * 0.03 + rough - 0.55 * smooth((o - lim + 1.9) / 1.9) - fallAt(x, z, i, off);
  // It comes in through the gate, and not under the wall on either side of it.
  const t = toTown(x, z);
  const under = Math.abs(t.u) > ARCH.half + 0.3 && Math.abs(t.u) < 13 && t.v > -8 ? 0.7 * smooth((GATE.v + 0.75 - t.v) / 0.5) : 0;
  return y - under;
}

/** How high what is drawn here is, whichever piece of the country it belongs to. */
export function drawnY(x: number, z: number): number {
  const { u, v } = toTown(x, z);
  const w = roadside(x, z);
  const k = Math.min(Math.floor(w.i), MILES.length - 2);
  const lim = edgeAt(lerp(MILES[k] as number, MILES[k + 1] as number, w.i - k));
  const lane = Math.abs(w.off) < lim ? laneY(x, z, w.i, w.off, lim) : -99;
  const inside = Math.min(u - bankEdge(v), BANK.u1 - u, v - BANK.v0, BANK.v1 - v);
  const bank = inside > 0 ? SQUARE + bankY(u, v) - 0.9 * smooth(1 - inside / 1.6) : -99;
  return Math.max(lane, bank, cakeY(x, z));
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
  const inside = Math.min(u - bankEdge(v), BANK.u1 - u, v - BANK.v0, BANK.v1 - v);
  if (inside > 0) return lerp(land, Math.min(land, SQUARE + bankY(u, v)) - 2.4, smooth(inside / 3.2));
  const w = offWay(ROAD, x, z);
  const along = w.i > 0.4 && w.i < 78 ? smooth((w.i - 0.8) / 1.4) : 0;
  const down = along * smooth((11 - w.d) / 3.4);
  // The road goes over the river. The country doesn't.
  return down > 0 ? lerp(land, Math.min(land, treadY(x, z) - 0.9), down) : land;
}
