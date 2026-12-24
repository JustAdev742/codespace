// What nearly every noise in the game has in common.

import { between, ring, type Mode, type Rand } from './dsp.ts';

export type Make = (r: Rand, n: number) => Float32Array;

export interface Recipe {
  make: Make;
  /** How many different ones there are. */
  of: number;
}

export const hump = (t: number): number => Math.sin(Math.PI * t) ** 2;
export const punch = (t: number): number => Math.min(1, t * 30) * (1 - t) ** 2.2;

/** Lots of little hard things. */
export function grains(x: Float32Array, r: Rand, o: { from: number; to: number; n: number; gain: number; low: number; high: number; fall?: number; t60?: number }): void {
  for (let i = 0; i < o.n; i++) {
    const u = r();
    const at = o.from + (o.to - o.from) * u ** 1.4;
    const f = o.low * (o.high / o.low) ** r();
    const g = o.gain * (0.25 + 0.75 * r() ** 2) * (1 - (o.fall ?? 0.6) * u);
    ring(x, at, [[f, g, (o.t60 ?? 0.006) * between(r, 0.6, 1.6)], [f * between(r, 1.4, 2.2), g * 0.6, (o.t60 ?? 0.006) * 0.7]], 1, r);
  }
}

/** The clapper. Heavy iron with a flaw in it. */
export const FLAW: readonly Mode[] = [
  [168, 0.62, 0.5], [183, 0.5, 0.42], [311, 0.6, 0.5], [334, 0.52, 0.4], [487, 0.66, 0.44], [529, 0.52, 0.34], [779, 0.56, 0.34], [851, 0.42, 0.27],
  [1163, 0.42, 0.22], [1289, 0.33, 0.2], [1741, 0.28, 0.15], [2333, 0.22, 0.11], [3190, 0.17, 0.085], [4520, 0.11, 0.055], [6230, 0.07, 0.04],
];

export const one = (make: Make, of = 1): Recipe => ({ make, of });
