/**
 * The facade texture set: the CC0 Poly Haven wall and roof textures (docs/ASSETS.md) packed into
 * two texture arrays (albedo, normal), in the layer order of FACADE_LAYERS, plus the style
 * table as a float texture. Size per layer follows the quality profile: 1024 px, or 512 px on
 * the low profile (a quarter of the memory).
 */
import * as THREE from 'three';
import { FACADE_LAYERS, STYLE_IDS, STYLE_TEXELS, styleTable } from '../build/facadeStyles';
import { decode, makeArrayTexture, meanLinear } from './groundTextures';

export interface FacadeTextures {
  diffuse: THREE.DataArrayTexture;
  normal: THREE.DataArrayTexture;
  /** One row per style, STYLE_TEXELS RGBA float texels wide. */
  styles: THREE.DataTexture;
  /** 1 / real-world size (m), roughness and metalness per layer. */
  scale: number[];
  rough: number[];
  metal: number[];
  /** Mean linear albedo per layer: a layer is divided by it so the vertex tint sets the colour. */
  mean: THREE.Vector3[];
  size: number;
  loadMs: number;
}

export async function loadFacadeTextures(base: string, anisotropy: number, size: number): Promise<FacadeTextures> {
  const t0 = performance.now();
  const n = FACADE_LAYERS.length;
  const diff = new Uint8Array(size * size * 4 * n);
  const norm = new Uint8Array(size * size * 4 * n);
  const mean = FACADE_LAYERS.map(() => new THREE.Vector3());
  await Promise.all(
    FACADE_LAYERS.map(async (l, i) => {
      const [d, nm] = await Promise.all([
        decode(`${base}assets/textures/facade/${l.file}_diff_1k.jpg`, size),
        decode(`${base}assets/textures/facade/${l.file}_nor_gl_1k.jpg`, size),
      ]);
      diff.set(d, i * size * size * 4);
      norm.set(nm, i * size * size * 4);
      meanLinear(d, mean[i]!, size);
    }),
  );
  const styles = new THREE.DataTexture(styleTable(), STYLE_TEXELS, STYLE_IDS.length, THREE.RGBAFormat, THREE.FloatType);
  styles.magFilter = styles.minFilter = THREE.NearestFilter;
  styles.generateMipmaps = false;
  styles.needsUpdate = true;
  return {
    diffuse: makeArrayTexture(diff, size, n, true, anisotropy),
    normal: makeArrayTexture(norm, size, n, false, anisotropy),
    styles,
    scale: FACADE_LAYERS.map((l) => 1 / l.size),
    rough: FACADE_LAYERS.map((l) => l.rough),
    metal: FACADE_LAYERS.map((l) => l.metal),
    mean,
    size,
    loadMs: performance.now() - t0,
  };
}
