/**
 * The ground texture set: the ten CC0 Poly Haven 1k textures (docs/ASSETS.md) packed into two
 * texture arrays (albedo, normal) so one shader can blend any layer by index with a single
 * sampler each. Layer order: 0–7 the terrain surface classes of TerrainModel (grass, dry grass,
 * dirt, rock, cliff, sand, mud, urban), 8 asphalt, 9 concrete pavement.
 */
import * as THREE from 'three';

export const GROUND_LAYERS = [
  { file: 'leafy_grass', size: 2.2, rough: 0.95 },
  { file: 'aerial_grass_rock', size: 15, rough: 0.95 },
  { file: 'dry_ground_rocks', size: 4, rough: 0.92 },
  { file: 'rock_ground_02', size: 3, rough: 0.82 },
  { file: 'rock_face_03', size: 6, rough: 0.8 },
  { file: 'coast_sand_01', size: 12, rough: 0.9 },
  { file: 'brown_mud_02', size: 2.6, rough: 0.6 },
  { file: 'dirty_concrete', size: 4, rough: 0.9 },
  { file: 'asphalt_02', size: 3.5, rough: 0.88 },
  { file: 'concrete_pavement', size: 1.8, rough: 0.9 },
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
  /** Milliseconds spent fetching + decoding (main thread). */
  loadMs: number;
}

const SIZE = 1024;

async function decode(url: string): Promise<Uint8ClampedArray> {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`[world] texture ${url}: HTTP ${res.status}`);
  const bmp = await createImageBitmap(await res.blob(), { colorSpaceConversion: 'none', premultiplyAlpha: 'none' });
  const canvas = new OffscreenCanvas(SIZE, SIZE);
  const g = canvas.getContext('2d', { willReadFrequently: true })!;
  g.drawImage(bmp, 0, 0, SIZE, SIZE);
  bmp.close();
  return g.getImageData(0, 0, SIZE, SIZE).data;
}

/** Fetch and pack all layers. `base` is the public URL prefix (import.meta.env.BASE_URL). */
export async function loadGroundTextures(base: string, anisotropy: number, onLayer?: (done: number, total: number) => void): Promise<GroundTextures> {
  const t0 = performance.now();
  const n = GROUND_LAYERS.length;
  const diff = new Uint8Array(SIZE * SIZE * 4 * n);
  const norm = new Uint8Array(SIZE * SIZE * 4 * n);
  let done = 0;
  await Promise.all(
    GROUND_LAYERS.map(async (l, i) => {
      const [d, nm] = await Promise.all([
        decode(`${base}assets/textures/${l.file}_diff_1k.jpg`),
        decode(`${base}assets/textures/${l.file}_nor_gl_1k.jpg`),
      ]);
      diff.set(d, i * SIZE * SIZE * 4);
      norm.set(nm, i * SIZE * SIZE * 4);
      onLayer?.(++done, n);
    }),
  );
  const make = (data: Uint8Array, srgb: boolean) => {
    const t = new THREE.DataArrayTexture(data, SIZE, SIZE, n);
    t.format = THREE.RGBAFormat;
    t.type = THREE.UnsignedByteType;
    t.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
    t.wrapS = t.wrapT = THREE.RepeatWrapping;
    t.magFilter = THREE.LinearFilter;
    t.minFilter = THREE.LinearMipmapLinearFilter;
    t.generateMipmaps = true;
    t.anisotropy = anisotropy;
    t.needsUpdate = true;
    // The pixels live on the GPU after the first upload; drop the 40 MB CPU copy.
    t.onUpdate = () => {
      (t.image as { data: Uint8Array | null }).data = null;
    };
    return t;
  };
  const out: GroundTextures = {
    diffuse: make(diff, true),
    normal: make(norm, false),
    scale: GROUND_LAYERS.map((l) => 1 / l.size),
    rough: GROUND_LAYERS.map((l) => l.rough),
    loadMs: performance.now() - t0,
  };
  return out;
}
