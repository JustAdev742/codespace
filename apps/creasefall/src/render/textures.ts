import { hypot } from '../core/math.ts';
import { DataTexture, LinearFilter, LinearMipmapLinearFilter, RGBAFormat, RepeatWrapping, UnsignedByteType } from 'three/webgpu';
import { Rng } from '../core/rng.ts';

/**
 * Tiling paper fibre, drawn from scratch at start-up.
 * R: fibres and tooth. G: cloudy density, as when you hold a sheet to the light.
 * B, A: slope of R, for a little relief.
 */
export function makeGrain(size = 512): DataTexture {
  const rng = new Rng(20260714);
  const height = new Float32Array(size * size);
  const cloud = new Float32Array(size * size);

  // Cloudy density: a few octaves of tiling value noise.
  for (const [cells, gain] of [[5, 0.5], [11, 0.3], [23, 0.2]] as const) {
    const lattice = Float32Array.from({ length: cells * cells }, () => rng.next());
    for (let y = 0; y < size; y++) {
      const fy = (y / size) * cells, yi = Math.floor(fy), v = fy - yi, sv = v * v * (3 - 2 * v);
      for (let x = 0; x < size; x++) {
        const fx = (x / size) * cells, xi = Math.floor(fx), u = fx - xi, su = u * u * (3 - 2 * u);
        const at = (i: number, j: number) => lattice[((j % cells) * cells) + (i % cells)]!;
        const top = at(xi, yi) + (at(xi + 1, yi) - at(xi, yi)) * su;
        const low = at(xi, yi + 1) + (at(xi + 1, yi + 1) - at(xi, yi + 1)) * su;
        cloud[y * size + x]! += (top + (low - top) * sv) * gain;
      }
    }
  }
  // Tooth: fine noise.
  for (let i = 0; i < height.length; i++) height[i] = 0.5 + rng.signed() * 0.16;
  // Fibres: short curved strands, some raised and some pressed in.
  for (let f = 0; f < 2600; f++) {
    let x = rng.next() * size, y = rng.next() * size;
    let a = rng.next() * Math.PI * 2;
    const bend = rng.signed() * 0.09;
    const length = 10 + rng.int(34);
    const gain = rng.signed() * 0.2;
    for (let i = 0; i < length; i++) {
      const fade = Math.sin((i / length) * Math.PI);
      const k = (((Math.floor(y) % size) + size) % size) * size + (((Math.floor(x) % size) + size) % size);
      height[k]! += gain * fade;
      x += Math.cos(a); y += Math.sin(a); a += bend;
    }
  }

  const data = new Uint8Array(size * size * 4);
  const at = (x: number, y: number) => height[(((y + size) % size) * size) + ((x + size) % size)]!;
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const k = (y * size + x) * 4;
      const byte = (v: number) => Math.round(Math.min(1, Math.max(0, v)) * 255);
      data[k] = byte((at(x, y) * 2 + at(x + 1, y) + at(x, y + 1)) / 4);
      data[k + 1] = byte(cloud[y * size + x]!);
      data[k + 2] = byte(0.5 + (at(x + 1, y) - at(x - 1, y)) * 0.9);
      data[k + 3] = byte(0.5 + (at(x, y + 1) - at(x, y - 1)) * 0.9);
    }
  }
  return tiling(data, size);
}

function tiling(data: Uint8Array<ArrayBuffer>, size: number): DataTexture {
  const t = new DataTexture(data, size, size, RGBAFormat, UnsignedByteType);
  t.wrapS = t.wrapT = RepeatWrapping;
  t.magFilter = LinearFilter;
  t.minFilter = LinearMipmapLinearFilter;
  t.generateMipmaps = true;
  t.anisotropy = 8;
  t.needsUpdate = true;
  return t;
}

/** Metres of ground that one tile of folds covers. */
export const FOLD_TILE = 24;

/**
 * Tiling folds for level ground: a sheet that was crumpled and smoothed out again, cut into uneven triangles.
 * R, G: which way a facet leans. B: distance to its nearest fold, up to 0.3 m. A: a shade of its own.
 */
export function makeFolds(size = 512): DataTexture {
  const rng = new Rng(4471), n = 9, data = new Uint8Array(size * size * 4), step = size / n, metre = FOLD_TILE / size;
  const points = Array.from({ length: n * n }, () => ({ dx: rng.signed() * 0.34, dy: rng.signed() * 0.34, h: rng.signed() * 0.21 }));
  const corner = (i: number, j: number): [number, number, number] => {
    const p = points[((j + n) % n) * n + ((i + n) % n)]!;
    return [(i + p.dx) * step, (j + p.dy) * step, p.h / metre];
  };
  const facet = (a: readonly number[], b: readonly number[], c: readonly number[]): void => {
    const ux = b[0]! - a[0]!, uy = b[1]! - a[1]!, uh = b[2]! - a[2]!, vx = c[0]! - a[0]!, vy = c[1]! - a[1]!, vh = c[2]! - a[2]!, area = ux * vy - uy * vx;
    const gx = (uh * vy - vh * uy) / area, gy = (vh * ux - uh * vx) / area, l = hypot(gx, gy, 1), tone = rng.int(256);
    const edge = (p: readonly number[], q: readonly number[]): [number, number, number] => { const x = q[0]! - p[0]!, y = q[1]! - p[1]!, d = hypot(x, y) * Math.sign(area); return [-y / d, x / d, (p[0]! * y - p[1]! * x) / d]; };
    const [ax, ay, ac] = edge(a, b), [bx, by, bc] = edge(b, c), [cx, cy, cc] = edge(c, a), r = 128 - (gx / l) * 254, g = 128 - (gy / l) * 254, scale = (metre / 0.3) * 255;
    for (let y = Math.floor(Math.min(a[1]!, b[1]!, c[1]!)); y <= Math.max(a[1]!, b[1]!, c[1]!); y++) for (let x = Math.floor(Math.min(a[0]!, b[0]!, c[0]!)); x <= Math.max(a[0]!, b[0]!, c[0]!); x++) {
      const u = x + 0.5, v = y + 0.5, d = Math.min(ax * u + ay * v + ac, bx * u + by * v + bc, cx * u + cy * v + cc);
      if (d < 0) continue;
      const k = (((y + size) % size) * size + ((x + size) % size)) * 4;
      data[k] = r; data[k + 1] = g; data[k + 2] = Math.min(255, d * scale); data[k + 3] = tone;
    }
  };
  for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) {
    const a = corner(i, j), b = corner(i + 1, j), c = corner(i + 1, j + 1), d = corner(i, j + 1);
    if (rng.next() < 0.5) { facet(a, b, c); facet(a, c, d); } else { facet(a, b, d); facet(b, c, d); }
  }
  return tiling(data, size);
}
