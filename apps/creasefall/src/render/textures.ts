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
  const t = new DataTexture(data, size, size, RGBAFormat, UnsignedByteType);
  t.wrapS = t.wrapT = RepeatWrapping;
  t.magFilter = LinearFilter;
  t.minFilter = LinearMipmapLinearFilter;
  t.generateMipmaps = true;
  t.anisotropy = 8;
  t.needsUpdate = true;
  return t;
}
