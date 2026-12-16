/**
 * The tileable noise texture the sky draws its clouds, the moon's maria and the Milky Way's
 * texture from. Generated once at start from a seed (no asset to download, the same picture on
 * every machine), 256 × 256 RGBA8 with mipmaps and repeat wrapping:
 *   R  Perlin–Worley: billowing shapes for cumulus (smooth noise carved by cell noise)
 *   G  Worley detail (finer cells) to erode cloud edges
 *   B  smooth fractal noise (cirrus streaks when sampled stretched)
 *   A  very low frequency noise (where the cloud fields are, patches of the Milky Way)
 */
import * as THREE from 'three';

export const NOISE_SIZE = 256;

function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Smooth value noise on a lattice of `period` cells that wraps. */
class ValueLattice {
  readonly #v: Float32Array;
  constructor(readonly period: number, rnd: () => number) {
    this.#v = new Float32Array(period * period);
    for (let i = 0; i < this.#v.length; i++) this.#v[i] = rnd();
  }
  at(x: number, y: number): number {
    const p = this.period;
    const xi = Math.floor(x), yi = Math.floor(y);
    const fx = x - xi, fy = y - yi;
    const ux = fx * fx * fx * (fx * (fx * 6 - 15) + 10), uy = fy * fy * fy * (fy * (fy * 6 - 15) + 10);
    const x0 = ((xi % p) + p) % p, x1 = (x0 + 1) % p, y0 = ((yi % p) + p) % p, y1 = (y0 + 1) % p;
    const v = this.#v;
    const a = v[y0 * p + x0]!, b = v[y0 * p + x1]!, c = v[y1 * p + x0]!, d = v[y1 * p + x1]!;
    return a + (b - a) * ux + (c - a + (a - b - c + d) * ux) * uy;
  }
}

/** Cell noise: distance to the nearest of one feature point per cell, wrapping. 1 at a point, 0 far away. */
class WorleyLattice {
  readonly #px: Float32Array;
  readonly #py: Float32Array;
  constructor(readonly period: number, rnd: () => number) {
    this.#px = new Float32Array(period * period);
    this.#py = new Float32Array(period * period);
    for (let i = 0; i < this.#px.length; i++) {
      this.#px[i] = rnd();
      this.#py[i] = rnd();
    }
  }
  at(x: number, y: number): number {
    const p = this.period;
    const xi = Math.floor(x), yi = Math.floor(y);
    let best = 9;
    for (let dy = -1; dy <= 1; dy++) {
      const cy = (((yi + dy) % p) + p) % p;
      for (let dx = -1; dx <= 1; dx++) {
        const cx = (((xi + dx) % p) + p) % p;
        const i = cy * p + cx;
        const ex = xi + dx + this.#px[i]! - x, ey = yi + dy + this.#py[i]! - y;
        const d = ex * ex + ey * ey;
        if (d < best) best = d;
      }
    }
    return Math.max(0, 1 - Math.sqrt(best));
  }
}

/** The four noise channels as RGBA bytes. Pure: usable (and tested) without a GPU. */
export function buildNoise(seed: number, size = NOISE_SIZE): Uint8Array {
  const rnd = mulberry32(seed);
  const smooth = [4, 8, 16, 32, 64].map((p) => new ValueLattice(p, rnd));
  const cells = [5, 10, 20].map((p) => new WorleyLattice(p, rnd));
  const fine = [14, 28, 56].map((p) => new WorleyLattice(p, rnd));
  const streak = [6, 12, 24, 48].map((p) => new ValueLattice(p, rnd));
  const slow = [2, 4, 8].map((p) => new ValueLattice(p, rnd));
  const n = size * size;
  const chan = [new Float32Array(n), new Float32Array(n), new Float32Array(n), new Float32Array(n)];
  const fbm = (set: ValueLattice[], u: number, v: number): number => {
    let s = 0, w = 0.5;
    for (const l of set) {
      s += l.at(u * l.period, v * l.period) * w;
      w *= 0.5;
    }
    return s;
  };
  const cell = (set: WorleyLattice[], u: number, v: number): number =>
    set[0]!.at(u * set[0]!.period, v * set[0]!.period) * 0.625 + set[1]!.at(u * set[1]!.period, v * set[1]!.period) * 0.25 + set[2]!.at(u * set[2]!.period, v * set[2]!.period) * 0.125;
  for (let y = 0; y < size; y++) {
    const v = y / size;
    for (let x = 0; x < size; x++) {
      const u = x / size;
      const i = y * size + x;
      // Perlin–Worley: smooth noise lifted by cell noise gives rounded, clumped shapes.
      chan[0]![i] = fbm(smooth, u, v) + 0.34 * cell(cells, u, v);
      chan[1]![i] = cell(fine, u, v);
      chan[2]![i] = fbm(streak, u, v);
      chan[3]![i] = fbm(slow, u, v);
    }
  }
  // Stretch every channel to the full byte range between its 1st and 99th percentile, so the
  // shaders' thresholds mean the same share of the sky whatever the seed.
  const out = new Uint8Array(n * 4);
  const sorted = new Float32Array(n);
  for (let c = 0; c < 4; c++) {
    sorted.set(chan[c]!);
    sorted.sort();
    const lo = sorted[Math.floor(n * 0.01)]!, hi = sorted[Math.floor(n * 0.99)]!;
    const k = 255 / Math.max(hi - lo, 1e-6);
    const src = chan[c]!;
    for (let i = 0; i < n; i++) out[i * 4 + c] = Math.min(255, Math.max(0, Math.round((src[i]! - lo) * k)));
  }
  return out;
}

export function makeNoiseTexture(seed: number): THREE.DataTexture {
  const tex = new THREE.DataTexture(buildNoise(seed), NOISE_SIZE, NOISE_SIZE, THREE.RGBAFormat, THREE.UnsignedByteType);
  tex.name = 'sky-noise';
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.magFilter = THREE.LinearFilter;
  tex.generateMipmaps = true;
  tex.colorSpace = THREE.NoColorSpace;
  tex.needsUpdate = true;
  return tex;
}
