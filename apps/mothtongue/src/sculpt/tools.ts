// What people have picked up on the way here. Most of it is too thin for clay, so it is drawn instead: poles
// that were hedges, iron that somebody's grandfather beat out, and all of it a strange length, so that each
// can be told from the others in the dark.

import { noise3 } from '../render/noise.ts';
import type { Skinned } from './mesh.ts';
import { BONE } from './rig.ts';
import type { P3 } from './shape.ts';
import { leather, metal, timber } from './skins.ts';
import { blade, pole, through, type Line } from './sweep.ts';

export type Tool = 'fork' | 'rake' | 'billhook' | 'flail' | 'crook';

/** 0 is the good one, 1 is for the other side of the field, and 2 only throws a shadow. */
export type Care = 0 | 1 | 2;

/** They stand upright at the origin, gripped at nought, business end up. */
export function tool(into: Skinned, kind: Tool, seed: number, care: Care): void {
  const plain = care === 2;
  const W = BONE.weapon;
  const n = (fine: number, far: number, shade: number): number => [fine, far, shade][care] as number;
  // A shadow has to be thick enough to be seen.
  const r = (x: number): number => (plain ? Math.max(0.013, x) : x);
  const iron = metal('ironWorn', 0.82);
  const bright = metal('ironWorn', 1.45);
  const straight = (a: P3, b: P3): Line => (u) => [a[0] + (b[0] - a[0]) * u, a[1] + (b[1] - a[1]) * u, a[2] + (b[2] - a[2]) * u];
  /** A pole that grew, from here to here. */
  const shaft = (from: number, to: number, thick: number, thin: number, skin = timber('timber', 1.05)): void => {
    const line: Line = (u) => [0.007 * noise3(u * 3 + seed, 1, seed), from + (to - from) * u, 0.007 * noise3(4, u * 3 + seed, seed)];
    // Where branches came off it once.
    const knot = (u: number): number => 1 + 0.16 * Math.max(0, noise3(u * 13 + seed, 2, 7) - 0.32) * 2;
    pole(into, line, (u) => r((thick + (thin - thick) * u) * knot(u)), skin, W, { sides: n(10, 6, 4), steps: n(18, 6, 3), plain, seed });
  };
  const ferrule = (from: number, to: number, thick: number): void => pole(into, straight([0, from, 0], [0, to, 0]), (u) => r(thick * (u < 0.1 || u > 0.86 ? 1.16 : 1)), iron, W, { sides: n(10, 6, 4), steps: n(10, 2, 1), plain, seed });

  if (kind === 'fork') {
    shaft(-0.62, 1.0, 0.0195, 0.0165);
    ferrule(0.92, 1.05, 0.0215);
    const tines: P3[][] = [
      [[0, 1.03, 0], [0, 1.13, 0.012], [0, 1.24, 0.034], [0, 1.36, 0.036], [0, 1.485, 0.008]],
      ...[-1, 1].map((m): P3[] => [[m * 0.002, 1.035, 0], [m * 0.05, 1.075, 0.002], [m * 0.098, 1.14, 0.014], [m * 0.108, 1.25, 0.034], [m * 0.104, 1.36, 0.034], [m * 0.108, 1.47, 0.008]]),
    ];
    for (const [i, t] of tines.entries()) pole(into, through(t), (u) => r(0.0128 * (1 - 0.55 * u) * (u > 0.86 ? 1 - ((u - 0.86) / 0.14) * 0.62 : 1)), iron, W, { sides: n(8, 4, 3), steps: n(16, 7, 4), plain, seed: seed + i * 5 });
  }
  if (kind === 'rake') {
    const pale = timber('timberPale', 0.95);
    shaft(-0.66, 1.13, 0.0195, 0.0165, pale);
    pole(into, (u) => [-0.3 + 0.6 * u, 1.14 + 0.012 * Math.sin(u * Math.PI), 0], (u) => r(0.0215 - 0.007 * Math.abs(u * 2 - 1) ** 3), pale, W, { sides: n(10, 6, 4), steps: n(14, 5, 2), plain, seed });
    for (let i = 0; i < 8; i++) {
      const x = -0.255 + (i * 0.51) / 7;
      // One of them has been missing since the spring.
      if (i === 5) continue;
      pole(into, straight([x, 1.158, -0.024], [x + 0.006 * noise3(i, seed, 1), 1.118, 0.135]), (u) => r(0.0098 - 0.0045 * u * u), timber('bone', 0.8), W, { sides: n(7, 4, 3), steps: n(5, 2, 1), plain, seed: i });
    }
    for (const m of [-1, 1]) pole(into, through([[0, 0.83, 0.004], [m * 0.07, 0.93, 0.004], [m * 0.15, 1.02, 0.003], [m * 0.19, 1.13, 0]]), () => r(0.0085), pale, W, { sides: n(7, 4, 3), steps: n(9, 4, 2), plain, seed: seed + m });
  }
  if (kind === 'billhook') {
    shaft(-0.6, 0.98, 0.0215, 0.0205);
    ferrule(0.87, 1.03, 0.026);
    // Up, over, and round the end of a branch.
    blade(into, through([[0, 0.99, -0.012], [0, 1.12, -0.022], [0, 1.25, -0.012], [0, 1.355, 0.045], [0, 1.385, 0.13], [0, 1.33, 0.205]]), (u) => 0.055 + 0.1 * Math.sin(Math.min(1, u * 1.9) * Math.PI * 0.62) * (1 - u) ** 0.55, [1, 0, 0], iron, bright, W, { steps: n(20, 9, 4), plain, seed });
    pole(into, through([[0, 1.17, -0.015], [0, 1.2, -0.075], [0, 1.255, -0.135]]), (u) => r(0.0125 - 0.0095 * u), iron, W, { sides: n(7, 4, 3), steps: n(7, 3, 2), plain, seed });
  }
  if (kind === 'crook') {
    const bark = timber('bark', 1.5);
    const pts: P3[] = [];
    for (let i = 0; i <= 14; i++) pts.push([0.007 * noise3(i * 0.7 + seed, 1, 2), -0.68 + (1.72 * i) / 14, 0.007 * noise3(3, i * 0.7 + seed, 2)]);
    // Round, and out a little at the end, or it would have had the neck off every sheep she ever had.
    for (let i = 1; i <= 9; i++) {
      const a = (i / 9) * 4.0;
      const wide = 0.112 + (i > 7 ? 0.012 * (i - 7) : 0);
      pts.push([0, 1.05 + Math.sin(a) * wide, 0.112 - Math.cos(a) * wide]);
    }
    pole(into, through(pts), (u) => r((0.0205 - 0.003 * u) * (1 + 0.3 * Math.max(0, noise3(u * 17 + seed, 3, 5) - 0.3)) * (u > 0.985 ? 1.18 : 1)), bark, W, { sides: n(10, 6, 4), steps: n(52, 24, 12), plain, seed });
  }
  if (kind === 'flail') {
    const pale = timber('timberPale', 0.95);
    shaft(-0.6, 0.8, 0.0205, 0.0185, pale);
    const strap = leather('bark', 1.1);
    const loop = (c: P3, a: P3, b: P3, w: number): Line => (u) => [0, 1, 2].map((k) => (c[k] as number) + w * ((a[k] as number) * Math.cos(u * 6.2832) + (b[k] as number) * Math.sin(u * 6.2832))) as unknown as P3;
    if (!plain) {
      pole(into, straight([0, 0.755, 0], [0, 0.815, 0]), () => 0.024, strap, W, { sides: n(9, 5, 3), steps: 2, seed });
      pole(into, loop([0, 0.835, 0.02], [0, 1, 0.2], [1, 0, 0], 0.024), () => 0.0068, strap, W, { sides: n(6, 3, 3), steps: n(12, 6, 3) });
      pole(into, loop([0, 0.852, 0.052], [0, 0.4, 1], [0, 1, -0.4], 0.022), () => 0.0068, strap, W, { sides: n(6, 3, 3), steps: n(12, 6, 3) });
    }
    pole(into, straight([0, 0.862, 0.07], [0.02, 0.43, 0.17]), (u) => 0.021 + 0.013 * Math.sin(Math.min(1, u * 1.25) * 1.5708) - (u > 0.94 ? 0.006 : 0), pale, W, { sides: n(11, 6, 4), steps: n(12, 5, 2), plain, seed: seed + 2 });
    if (!plain) pole(into, straight([0.001, 0.835, 0.076], [0.003, 0.79, 0.087]), () => 0.0275, strap, W, { sides: n(10, 5, 3), steps: 2, seed });
  }
}
