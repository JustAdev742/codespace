/**
 * The game's glTF loader: meshopt decoding, and embedded textures decoded through <img>.
 *
 * three's loader normally fetch()es the blob: address it makes for each texture stored inside
 * a .glb. A host with a strict content security policy (connect-src without blob:) refuses
 * that fetch and the model arrives untextured. An image element may load a blob: address
 * there, and three already has that path for browsers without createImageBitmap, so use it
 * everywhere: one path, the same result.
 *
 * Textures larger than the profile allows (QualityProfile.modelTextureSize: 1024 px on phones
 * and tablets) are drawn down to it as they load: a car's 2048 px texture takes 21 MB of GPU
 * memory with its mipmaps, a quarter of that at 1024.
 */
import { TextureLoader, type Texture } from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/examples/jsm/libs/meshopt_decoder.module.js';

let modelTextureLimit = Infinity;

/** The longest side, in px, a model texture keeps (set once at boot from the quality profile). */
export function setModelTextureLimit(px: number): void {
  modelTextureLimit = px > 0 ? px : Infinity;
}

/** Draws an image texture larger than the limit down to it, keeping its aspect. */
export function limitTextureSize(texture: Texture, limit = modelTextureLimit): void {
  const image = texture.image as (HTMLImageElement | HTMLCanvasElement | ImageBitmap) | null | undefined;
  if (!image || typeof document === 'undefined') return;
  const w = 'naturalWidth' in image ? image.naturalWidth : image.width;
  const h = 'naturalHeight' in image ? image.naturalHeight : image.height;
  const longest = Math.max(w, h);
  if (!(longest > limit)) return;
  const k = limit / longest;
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(w * k));
  canvas.height = Math.max(1, Math.round(h * k));
  const g = canvas.getContext('2d');
  if (!g) return;
  g.imageSmoothingQuality = 'high';
  g.drawImage(image, 0, 0, canvas.width, canvas.height);
  texture.image = canvas;
  texture.needsUpdate = true;
}

/** A TextureLoader whose textures keep to the model texture limit. */
export class LimitedTextureLoader extends TextureLoader {
  // The image may become a canvas; three uploads either the same way.
  override load(url: string, onLoad?: (data: Texture<HTMLImageElement>) => void, onProgress?: (event: ProgressEvent) => void, onError?: (err: unknown) => void): Texture<HTMLImageElement> {
    return super.load(url, (texture) => {
      limitTextureSize(texture);
      onLoad?.(texture);
    }, onProgress, onError);
  }
}

export function createGltfLoader(): GLTFLoader {
  const loader = new GLTFLoader().setMeshoptDecoder(MeshoptDecoder);
  loader.register((parser) => {
    parser.textureLoader = new LimitedTextureLoader(parser.options.manager);
    return { name: 'ISLA_image_textures' };
  });
  return loader;
}
