/**
 * Deterministic, seedable 2D noise for world generation.
 *
 * Everything here is plain arithmetic on a hashed integer lattice: no permutation tables,
 * no Math.random, no per-call allocation. The browser main thread, Web Workers and the Node
 * server therefore produce bit-identical values for the same (x, z, seed).
 *
 * - `gradNoise`  — Perlin-style gradient noise, quintic fade, range ≈ [-1, 1].
 * - `valueNoiseD` — value noise with analytic derivatives (written to `NOISE_D`).
 * - `fbm`, `ridged` — classic fractal sums with octave rotation (hides lattice alignment).
 * - `erodedFbm` — derivative-damped fBm (I. Quilez): gentle valleys, sharp spurs and gullies,
 *   the cheapest convincing "eroded mountain" signal.
 */

const INV_U32 = 1 / 4294967296;

/** Integer lattice hash → u32. */
export function latticeHash(ix: number, iz: number, seed: number): number {
  let h = Math.imul(ix | 0, 0x27d4eb2d) ^ Math.imul(iz | 0, 0x165667b1) ^ (seed | 0);
  h = Math.imul(h ^ (h >>> 15), 0x85ebca6b);
  h = Math.imul(h ^ (h >>> 13), 0xc2b2ae35);
  return (h ^ (h >>> 16)) >>> 0;
}

/** Derive a per-purpose sub-seed from a world seed and a salt (stable across runtimes). */
export function subSeed(seed: number, salt: number): number {
  return latticeHash(salt, 0x5eed, seed) | 0;
}

// 16 unit gradient directions.
const GX = new Float64Array(16);
const GZ = new Float64Array(16);
for (let i = 0; i < 16; i++) {
  const a = (i / 16) * Math.PI * 2 + 0.19634954084936207; // offset so no gradient is axis-aligned
  GX[i] = Math.cos(a);
  GZ[i] = Math.sin(a);
}

/** Gradient noise, range ≈ [-1, 1], C2-continuous (quintic fade). */
export function gradNoise(x: number, z: number, seed: number): number {
  const fx0 = Math.floor(x), fz0 = Math.floor(z);
  const ix = fx0 | 0, iz = fz0 | 0;
  const fx = x - fx0, fz = z - fz0;
  const u = fx * fx * fx * (fx * (fx * 6 - 15) + 10);
  const v = fz * fz * fz * (fz * (fz * 6 - 15) + 10);
  let h = latticeHash(ix, iz, seed) & 15;
  const n00 = GX[h]! * fx + GZ[h]! * fz;
  h = latticeHash(ix + 1, iz, seed) & 15;
  const n10 = GX[h]! * (fx - 1) + GZ[h]! * fz;
  h = latticeHash(ix, iz + 1, seed) & 15;
  const n01 = GX[h]! * fx + GZ[h]! * (fz - 1);
  h = latticeHash(ix + 1, iz + 1, seed) & 15;
  const n11 = GX[h]! * (fx - 1) + GZ[h]! * (fz - 1);
  const a = n00 + (n10 - n00) * u;
  const b = n01 + (n11 - n01) * u;
  return (a + (b - a) * v) * 1.41421356;
}

/** Derivatives written by valueNoiseD (module scratch, avoids allocating a tuple per call). */
export const NOISE_D = { dx: 0, dz: 0 };

/**
 * Value noise in [-1, 1] with analytic first derivatives (quintic interpolation).
 * Returns the value; d/dx and d/dz are left in NOISE_D.
 */
export function valueNoiseD(x: number, z: number, seed: number): number {
  const fx0 = Math.floor(x), fz0 = Math.floor(z);
  const ix = fx0 | 0, iz = fz0 | 0;
  const fx = x - fx0, fz = z - fz0;
  const u = fx * fx * fx * (fx * (fx * 6 - 15) + 10);
  const v = fz * fz * fz * (fz * (fz * 6 - 15) + 10);
  const du = 30 * fx * fx * (fx * (fx - 2) + 1);
  const dv = 30 * fz * fz * (fz * (fz - 2) + 1);
  const a = latticeHash(ix, iz, seed) * INV_U32 * 2 - 1;
  const b = latticeHash(ix + 1, iz, seed) * INV_U32 * 2 - 1;
  const c = latticeHash(ix, iz + 1, seed) * INV_U32 * 2 - 1;
  const d = latticeHash(ix + 1, iz + 1, seed) * INV_U32 * 2 - 1;
  const k1 = b - a, k2 = c - a, k4 = a - b - c + d;
  NOISE_D.dx = du * (k1 + k4 * v);
  NOISE_D.dz = dv * (k2 + k4 * u);
  return a + k1 * u + k2 * v + k4 * u * v;
}

// Octave rotation (≈ 36.87°) with lacunarity folded in by the callers.
const RC = 0.8, RS = 0.6;

/** Fractal Brownian motion of gradient noise. Range ≈ [-1, 1] (normalised by total amplitude). */
export function fbm(x: number, z: number, seed: number, octaves: number, lacunarity = 2, gain = 0.5): number {
  let sum = 0, amp = 1, norm = 0;
  let px = x, pz = z;
  for (let i = 0; i < octaves; i++) {
    sum += amp * gradNoise(px, pz, seed + i * 1013);
    norm += amp;
    amp *= gain;
    const nx = (RC * px - RS * pz) * lacunarity;
    const nz = (RS * px + RC * pz) * lacunarity;
    px = nx + 17.31;
    pz = nz - 5.77;
  }
  return sum / norm;
}

/**
 * Ridged multifractal: sharp crests where the base noise crosses zero. Range ≈ [0, 1].
 * Each octave is weighted by the previous one so detail concentrates on the ridges.
 */
export function ridged(x: number, z: number, seed: number, octaves: number, lacunarity = 2.1, gain = 0.5): number {
  let sum = 0, amp = 1, norm = 0, weight = 1;
  let px = x, pz = z;
  for (let i = 0; i < octaves; i++) {
    let n = 1 - Math.abs(gradNoise(px, pz, seed + i * 7919));
    n *= n;
    n *= weight;
    weight = n * 1.6;
    if (weight > 1) weight = 1;
    sum += n * amp;
    norm += amp;
    amp *= gain;
    const nx = (RC * px - RS * pz) * lacunarity;
    const nz = (RS * px + RC * pz) * lacunarity;
    px = nx + 3.17;
    pz = nz + 11.3;
  }
  return sum / norm;
}

/**
 * Derivative-damped fBm ("eroded" terrain). Octaves are attenuated where the accumulated
 * slope is high, which leaves smooth valley floors and sharp, branching spurs — the look
 * of water-eroded mountains without simulating erosion. Range ≈ [-0.6, 0.9].
 */
export function erodedFbm(x: number, z: number, seed: number, octaves: number): number {
  let sum = 0, amp = 0.5, dxs = 0, dzs = 0;
  let px = x, pz = z;
  let scale = 1;
  for (let i = 0; i < octaves; i++) {
    const n = valueNoiseD(px, pz, seed + i * 104729);
    // Derivatives w.r.t. the original coordinates (scale accounts for the octave frequency).
    dxs += NOISE_D.dx * scale;
    dzs += NOISE_D.dz * scale;
    sum += (amp * n) / (1 + dxs * dxs + dzs * dzs);
    amp *= 0.5;
    scale *= 2;
    const nx = (RC * px - RS * pz) * 2;
    const nz = (RS * px + RC * pz) * 2;
    px = nx + 9.1;
    pz = nz - 2.3;
  }
  return sum;
}

/** Cheap 2D domain warp: offsets (x, z) by low-frequency noise. Writes into WARP. */
export const WARP = { x: 0, z: 0 };
export function warp2(x: number, z: number, seed: number, frequency: number, amplitude: number): void {
  WARP.x = x + amplitude * gradNoise(x * frequency + 5.2, z * frequency + 1.3, seed);
  WARP.z = z + amplitude * gradNoise(x * frequency - 3.7, z * frequency + 9.2, seed + 77);
}
