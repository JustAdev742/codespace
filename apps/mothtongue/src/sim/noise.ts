// Noise for textures, for clay and for the lie of the land. Fast, seeded and tileable, and the same every time.

const PERM = new Uint8Array(512);
{
  let s = 1234567;
  const p = Array.from({ length: 256 }, (_, i) => i);
  for (let i = 255; i > 0; i--) {
    s = (Math.imul(s, 1103515245) + 12345) >>> 0;
    const j = s % (i + 1);
    [p[i], p[j]] = [p[j] as number, p[i] as number];
  }
  for (let i = 0; i < 512; i++) PERM[i] = p[i & 255] as number;
}

/** 0..1 for any whole number. */
export function hash(n: number): number {
  let t = Math.imul(n ^ 0x9e3779b9, 0x85ebca6b);
  t = Math.imul(t ^ (t >>> 13), 0xc2b2ae35);
  return ((t ^ (t >>> 16)) >>> 0) / 4294967296;
}

const fade = (t: number): number => t * t * t * (t * (t * 6 - 15) + 10);
const mod = (a: number, n: number): number => ((a % n) + n) % n;

/** Value noise in space, about -1..1. */
export function noise3(x: number, y: number, z: number): number {
  const xi = Math.floor(x);
  const yi = Math.floor(y);
  const zi = Math.floor(z);
  const u = fade(x - xi);
  const v = fade(y - yi);
  const w = fade(z - zi);
  const X = xi & 255;
  const Y = yi & 255;
  const Z = zi & 255;
  // The eight corners of the box it is in, written out in full, because every hill and every nose is made of these.
  const Y1 = (Y + 1) & 255;
  const Z1 = (Z + 1) & 255;
  const left = PERM[X] as number;
  const right = PERM[(X + 1) & 255] as number;
  const l0 = PERM[left + Y] as number;
  const l1 = PERM[left + Y1] as number;
  const r0 = PERM[right + Y] as number;
  const r1 = PERM[right + Y1] as number;
  const a0 = PERM[(l0 + Z) & 511] as number;
  const b0 = PERM[(l1 + Z) & 511] as number;
  const c0 = PERM[(l0 + Z1) & 511] as number;
  const d0 = PERM[(l1 + Z1) & 511] as number;
  const a = a0 + ((PERM[(r0 + Z) & 511] as number) - a0) * u;
  const b = b0 + ((PERM[(r1 + Z) & 511] as number) - b0) * u;
  const c = c0 + ((PERM[(r0 + Z1) & 511] as number) - c0) * u;
  const d = d0 + ((PERM[(r1 + Z1) & 511] as number) - d0) * u;
  const e = a + (b - a) * v;
  const f = c + (d - c) * v;
  return (e + (f - e) * w) / 127.5 - 1;
}

export function fbm3(x: number, y: number, z: number, octaves = 4): number {
  let sum = 0;
  let amp = 0.5;
  for (let i = 0; i < octaves; i++) {
    sum += noise3(x, y, z) * amp;
    x = x * 2.03 + 17.1;
    y = y * 2.03 + 5.7;
    z = z * 2.03 + 11.3;
    amp *= 0.5;
  }
  return sum;
}

/** Gradient noise on a torus of `n` cells, about -1..1. */
export function tile2(x: number, y: number, n: number, seed = 0): number {
  const xi = Math.floor(x);
  const yi = Math.floor(y);
  const fx = x - xi;
  const fy = y - yi;
  const g = (i: number, j: number): number => {
    const a = (PERM[((PERM[(mod(xi + i, n) + seed * 31) & 255] as number) + mod(yi + j, n) + seed * 7) & 511] as number) * 0.02454369;
    return Math.cos(a) * (fx - i) + Math.sin(a) * (fy - j);
  };
  const u = fade(fx);
  const v = fade(fy);
  const a = g(0, 0);
  const b = g(1, 0);
  const c = g(0, 1);
  const d = g(1, 1);
  const e = a + (b - a) * u;
  const f = c + (d - c) * u;
  return (e + (f - e) * v) * 1.5;
}

export function tileFbm(x: number, y: number, n: number, octaves: number, seed = 0): number {
  let sum = 0;
  let amp = 0.5;
  for (let i = 0; i < octaves; i++) {
    sum += tile2(x, y, n, seed + i) * amp;
    x *= 2;
    y *= 2;
    n *= 2;
    amp *= 0.5;
  }
  return sum;
}
