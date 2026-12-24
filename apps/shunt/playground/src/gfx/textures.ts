// Every texture is drawn here at start-up; the playground ships no image files.
import * as THREE from 'three';

export function canvas(w: number, h: number, draw: (c: CanvasRenderingContext2D) => void, o: { srgb?: boolean; repeat?: [number, number]; aniso?: number } = {}): THREE.CanvasTexture {
  const el = document.createElement('canvas'); el.width = w; el.height = h; draw(el.getContext('2d')!);
  const t = new THREE.CanvasTexture(el); if (o.srgb !== false) t.colorSpace = THREE.SRGBColorSpace;
  if (o.repeat) { t.wrapS = t.wrapT = THREE.RepeatWrapping; t.repeat.set(...o.repeat); } t.anisotropy = o.aniso ?? 8; return t;
}

/** Small seeded generator so the scenery is the same on every visit. */
export function rng(seed: number): () => number { let a = seed >>> 0; return () => { a = (a + 0x6d2b79f5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }

/** Tileable value noise in [0, 1], `cells` lattice cells across. */
export function tileNoise(size: number, cells: number, seed: number, octaves = 4): Float32Array {
  const out = new Float32Array(size * size); let amp = 1, tot = 0;
  for (let o = 0; o < octaves; ++o, amp *= 0.5, cells *= 2) {
    const r = rng(seed + o * 101), g = Float32Array.from({ length: cells * cells }, r); tot += amp;
    for (let y = 0; y < size; ++y) { const fy = (y / size) * cells, y0 = Math.floor(fy), ty = fy - y0, sy = ty * ty * (3 - 2 * ty);
      for (let x = 0; x < size; ++x) { const fx = (x / size) * cells, x0 = Math.floor(fx), tx = fx - x0, sx = tx * tx * (3 - 2 * tx), x1 = (x0 + 1) % cells, y1 = (y0 + 1) % cells;
        const a = g[y0 * cells + x0], b = g[y0 * cells + x1], c = g[y1 * cells + x0], d = g[y1 * cells + x1]; out[y * size + x] += amp * (a + (b - a) * sx + (c - a) * sy + (a - b - c + d) * sx * sy); } }
  }
  for (let i = 0; i < out.length; ++i) out[i] /= tot; return out;
}
export function normalMap(h: Float32Array, size: number, strength: number): THREE.DataTexture {
  const d = new Uint8Array(size * size * 4), at = (x: number, y: number) => h[((y + size) % size) * size + ((x + size) % size)];
  for (let y = 0; y < size; ++y) for (let x = 0; x < size; ++x) { const nx = (at(x - 1, y) - at(x + 1, y)) * strength, ny = (at(x, y - 1) - at(x, y + 1)) * strength, l = 1 / Math.hypot(nx, ny, 1), i = 4 * (y * size + x); d[i] = (nx * l * 0.5 + 0.5) * 255; d[i + 1] = (ny * l * 0.5 + 0.5) * 255; d[i + 2] = (l * 0.5 + 0.5) * 255; d[i + 3] = 255; }
  return finishTex(new THREE.DataTexture(d, size, size));
}
export function finishTex<T extends THREE.Texture>(t: T): T { t.wrapS = t.wrapT = THREE.RepeatWrapping; t.magFilter = THREE.LinearFilter; t.minFilter = THREE.LinearMipmapLinearFilter; t.generateMipmaps = true; t.anisotropy = 8; t.needsUpdate = true; return t; }
export function grey(h: Float32Array, size: number, f: (v: number, i: number) => [number, number, number], srgb = true): THREE.DataTexture {
  const d = new Uint8Array(size * size * 4); for (let i = 0; i < size * size; ++i) { const c = f(h[i], i); d[4 * i] = Math.max(0, Math.min(255, c[0])); d[4 * i + 1] = Math.max(0, Math.min(255, c[1])); d[4 * i + 2] = Math.max(0, Math.min(255, c[2])); d[4 * i + 3] = 255; }
  const t = new THREE.DataTexture(d, size, size); if (srgb) t.colorSpace = THREE.SRGBColorSpace; return finishTex(t);
}
