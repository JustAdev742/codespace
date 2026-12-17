/**
 * The ground texture set: the ten CC0 Poly Haven 1k textures (docs/ASSETS.md) packed into two
 * texture arrays (albedo, normal) so one shader can blend any layer by index with a single
 * sampler each. Layer order: 0–7 the terrain surface classes of TerrainModel (grass, dry grass,
 * dirt, rock, cliff, sand, mud, urban), 8 asphalt, 9 concrete pavement.
 */
import * as THREE from 'three';

/**
 * Per layer: texture prefix, real-world size of one tile (m), roughness, and a colour grade
 * (linear RGB multiplier) that moves the photographed colour to the island's palette (the
 * "leafy grass" scan is brown leaf litter; tinted it becomes olive-green turf; the sand is lifted
 * to a pale beach sand; the paving is neutralised from beige to light grey).
 */
export const GROUND_LAYERS = [
  { file: 'leafy_grass', size: 2.2, rough: 0.95, tint: [0.6, 0.84, 0.48] },
  { file: 'aerial_grass_rock', size: 15, rough: 0.95, tint: [1, 1, 1.06] },
  { file: 'dry_ground_rocks', size: 4, rough: 0.92, tint: [0.86, 0.88, 0.98] },
  { file: 'rock_ground_02', size: 3, rough: 0.82, tint: [0.96, 0.97, 1] },
  { file: 'rock_face_03', size: 6, rough: 0.8, tint: [0.8, 0.86, 0.98] },
  { file: 'coast_sand_01', size: 12, rough: 0.9, tint: [1.5, 1.42, 1.3] },
  { file: 'brown_mud_02', size: 2.6, rough: 0.6, tint: [1, 1, 1] },
  { file: 'dirty_concrete', size: 4, rough: 0.9, tint: [0.95, 0.97, 1.02] },
  { file: 'asphalt_02', size: 3.5, rough: 0.88, tint: [1, 1, 1] },
  { file: 'concrete_pavement', size: 1.8, rough: 0.9, tint: [1.25, 1.42, 1.65] },
] as const;

export const LAYER_ASPHALT = 8;
export const LAYER_PAVEMENT = 9;
export const LAYER_CONCRETE = 7;

export interface GroundTextures {
  diffuse: THREE.DataArrayTexture;
  normal: THREE.DataArrayTexture;
  /** 1 / real-world size (m) per layer, for uv = world · scale. */
  scale: number[];
  rough: number[];
  /** Colour grade per layer (linear multiplier); shared by every ground material, live-tweakable. */
  tint: THREE.Vector3[];
  /** Mean linear albedo per layer (before the grade): what a layer fades to far away. */
  mean: THREE.Vector3[];
  /** Distance (m) over which a layer's detail fades to its mean: [start, end] ≈ [15, 70] tiles. */
  fade: THREE.Vector2[];
  /** Milliseconds spent fetching + decoding (main thread). */
  loadMs: number;
}

const SIZE = 1024;

/**
 * Images decoding at once. Each holds its file, a decoded bitmap and its pixels read back; a
 * few dozen at once (every ground and facade layer) made a phone's memory peak at start.
 */
const DECODES_AT_ONCE = 2;
let decoding = 0;
const waiting: (() => void)[] = [];
/** One canvas per size, shared: drawing and reading back happen with nothing in between. */
const canvases = new Map<number, CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D>();

function canvas2d(size: number): CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D {
  let g = canvases.get(size);
  if (!g) {
    // OffscreenCanvas arrived in Safari 16.4; a page canvas does the same work before that.
    const canvas = typeof OffscreenCanvas !== 'undefined'
      ? new OffscreenCanvas(size, size)
      : Object.assign(document.createElement('canvas'), { width: size, height: size });
    const ctx = canvas.getContext('2d', { willReadFrequently: true }) as CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D | null;
    if (!ctx) throw new Error('[world] no 2D canvas to decode textures with');
    canvases.set(size, (g = ctx));
  }
  return g;
}

/** Fetch an image and return its RGBA pixels at size × size. */
export async function decode(url: string, size = SIZE): Promise<Uint8ClampedArray> {
  if (decoding >= DECODES_AT_ONCE) await new Promise<void>((go) => waiting.push(go));
  decoding++;
  try {
    const res = await fetch(url);
    if (!res.ok) throw new Error(`[world] texture ${url}: HTTP ${res.status}`);
    const bmp = await createImageBitmap(await res.blob(), { colorSpaceConversion: 'none', premultiplyAlpha: 'none' });
    const g = canvas2d(size);
    g.clearRect(0, 0, size, size);
    g.drawImage(bmp, 0, 0, size, size);
    bmp.close();
    return g.getImageData(0, 0, size, size).data;
  } finally {
    decoding--;
    waiting.shift()?.();
    // The last decode lets the canvases go.
    if (decoding === 0 && waiting.length === 0) canvases.clear();
  }
}

/** Mean linear colour of an sRGB RGBA8 image (every 16th pixel of every 16th row). */
export function meanLinear(px: Uint8ClampedArray, out: THREE.Vector3, size = SIZE): void {
  const lin = (v: number) => {
    const c = v / 255;
    return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  };
  let r = 0, g = 0, b = 0, k = 0;
  for (let y = 0; y < size; y += 16) {
    for (let x = 0; x < size; x += 16) {
      const o = (y * size + x) * 4;
      r += lin(px[o]!);
      g += lin(px[o + 1]!);
      b += lin(px[o + 2]!);
      k++;
    }
  }
  out.set(r / k, g / k, b / k);
}

/** Fetch and pack all layers. `base` is the public URL prefix (import.meta.env.BASE_URL). */
export async function loadGroundTextures(base: string, anisotropy: number, size = SIZE, onLayer?: (done: number, total: number) => void): Promise<GroundTextures> {
  const t0 = performance.now();
  const n = GROUND_LAYERS.length;
  const diff = new Uint8Array(size * size * 4 * n);
  const norm = new Uint8Array(size * size * 4 * n);
  let done = 0;
  const mean = GROUND_LAYERS.map(() => new THREE.Vector3());
  await Promise.all(
    GROUND_LAYERS.map(async (l, i) => {
      const [d, nm] = await Promise.all([
        decode(`${base}assets/textures/${l.file}_diff_1k.jpg`, size),
        decode(`${base}assets/textures/${l.file}_nor_gl_1k.jpg`, size),
      ]);
      diff.set(d, i * size * size * 4);
      norm.set(nm, i * size * size * 4);
      meanLinear(d, mean[i]!, size);
      onLayer?.(++done, n);
    }),
  );
  const out: GroundTextures = {
    diffuse: makeArrayTexture(diff, size, n, true, anisotropy),
    normal: makeArrayTexture(norm, size, n, false, anisotropy),
    scale: GROUND_LAYERS.map((l) => 1 / l.size),
    rough: GROUND_LAYERS.map((l) => l.rough),
    tint: GROUND_LAYERS.map((l) => new THREE.Vector3(...l.tint)),
    mean,
    fade: GROUND_LAYERS.map((l) => new THREE.Vector2(l.size * 15, l.size * 70)),
    loadMs: performance.now() - t0,
  };
  return out;
}

/** A repeating, mip-mapped RGBA8 texture array of `layers` size × size images. */
export function makeArrayTexture(data: Uint8Array, size: number, layers: number, srgb: boolean, anisotropy: number): THREE.DataArrayTexture {
  const t = new THREE.DataArrayTexture(data, size, size, layers);
  t.format = THREE.RGBAFormat;
  t.type = THREE.UnsignedByteType;
  t.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.magFilter = THREE.LinearFilter;
  t.minFilter = THREE.LinearMipmapLinearFilter;
  t.generateMipmaps = true;
  t.anisotropy = anisotropy;
  t.needsUpdate = true;
  // The pixels live on the GPU after the first upload; drop the CPU copy.
  t.onUpdate = () => {
    (t.image as { data: Uint8Array | null }).data = null;
  };
  return t;
}
