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
 *
 * Once a texture is on the graphics card the page lets go of its picture (releaseAfterUpload):
 * a decoded 1024 px picture is 4 MB the page would otherwise hold for nothing, about 70 MB over
 * the cars and people measured on an iPhone profile. The game never uploads a model texture
 * twice: nothing changes one after it is shown, and a lost graphics context reloads the page
 * (render/renderer.ts).
 */
import { Texture, TextureLoader, type Material, type Object3D } from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/examples/jsm/libs/meshopt_decoder.module.js';

let modelTextureLimit = Infinity;
let detailTextureLimit = Infinity;
let personTextureLimit = Infinity;
let personDetailTextureLimit = Infinity;

/**
 * The longest side, in px, a model texture keeps, and a detail map (normal, roughness,
 * metalness, occlusion) keeps: set once at boot from the quality profile.
 */
export function setModelTextureLimit(px: number, detailPx = px): void {
  modelTextureLimit = px > 0 ? px : Infinity;
  detailTextureLimit = Math.min(modelTextureLimit, detailPx > 0 ? detailPx : Infinity);
}

/** The same for the people kit's textures (src/client/people), colour and normal maps. */
export function setPersonTextureLimit(px: number, detailPx = px): void {
  personTextureLimit = px > 0 ? px : Infinity;
  personDetailTextureLimit = Math.min(personTextureLimit, detailPx > 0 ? detailPx : Infinity);
}

/** The person texture limit for a colour map or a detail map (px, Infinity for none). */
export function personTextureLimitFor(detail: boolean): number {
  return detail ? personDetailTextureLimit : personTextureLimit;
}

/** Material slots whose textures carry no colour the player sees directly. */
const DETAIL_SLOTS = new Set(['normalMap', 'roughnessMap', 'metalnessMap', 'aoMap', 'bumpMap', 'clearcoatNormalMap', 'clearcoatRoughnessMap']);

/**
 * The textures of a model that only serve detail slots (normal, roughness, metalness,
 * occlusion). A picture that also serves a colour slot, or is shared with another texture,
 * is left out: drawing it down would change the others too.
 */
export function detailMapsOf(root: Object3D): Texture[] {
  const slots = new Map<Texture, Set<string>>();
  const note = (m: Material): void => {
    for (const [key, value] of Object.entries(m)) {
      if (!(value instanceof Texture)) continue;
      let s = slots.get(value);
      if (!s) slots.set(value, (s = new Set()));
      s.add(key);
    }
  };
  root.traverse((o) => {
    const m = (o as { material?: Material | Material[] }).material;
    if (Array.isArray(m)) m.forEach(note);
    else if (m) note(m);
  });
  const users = new Map<unknown, number>();
  for (const t of slots.keys()) users.set(t.source, (users.get(t.source) ?? 0) + 1);
  const out: Texture[] = [];
  for (const [t, keys] of slots) if (users.get(t.source) === 1 && [...keys].every((k) => DETAIL_SLOTS.has(k))) out.push(t);
  return out;
}

/** Draws a model's detail maps down to the detail limit, before they are uploaded. */
export function limitDetailMaps(root: Object3D, limit = detailTextureLimit): void {
  if (!Number.isFinite(limit)) return;
  for (const t of detailMapsOf(root)) limitTextureSize(t, limit);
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

/** A TextureLoader whose textures keep to a size limit: the model texture limit unless given one. */
export class LimitedTextureLoader extends TextureLoader {
  constructor(manager?: ConstructorParameters<typeof TextureLoader>[0], readonly limit: () => number = () => modelTextureLimit) {
    super(manager);
  }

  // The image may become a canvas; three uploads either the same way.
  override load(url: string, onLoad?: (data: Texture<HTMLImageElement>) => void, onProgress?: (event: ProgressEvent) => void, onError?: (err: unknown) => void): Texture<HTMLImageElement> {
    return super.load(url, (texture) => {
      limitTextureSize(texture, this.limit());
      onLoad?.(texture);
    }, onProgress, onError);
  }
}

/**
 * Lets go of one texture's picture once it is on the graphics card (see releaseAfterUpload),
 * for a texture the caller owns alone and never uploads again.
 */
export function releaseOnUpload(texture: Texture): void {
  if (texture.userData.releasesPicture) return;
  texture.userData.releasesPicture = true;
  const before = texture.onUpdate;
  texture.onUpdate = (t: Texture) => {
    before?.call(t, t);
    t.onUpdate = before;
    releasePicture(t);
  };
}

/** The textures a material uses (any property holding one: map, normalMap, roughnessMap...). */
function texturesOf(material: Material, out: Set<Texture>): void {
  for (const value of Object.values(material)) if (value instanceof Texture) out.add(value);
}

/**
 * Lets go of each texture's picture once it has been uploaded, keeping only its size (three
 * reads nothing else from it afterwards). A picture shared by two textures of the model is kept:
 * three may upload it once for both, and a texture whose upload is skipped never says so.
 */
export function releaseAfterUpload(root: Object3D): number {
  const textures = new Set<Texture>();
  root.traverse((o) => {
    const m = (o as { material?: Material | Material[] }).material;
    if (Array.isArray(m)) for (const x of m) texturesOf(x, textures);
    else if (m) texturesOf(m, textures);
  });
  const users = new Map<unknown, number>();
  for (const t of textures) users.set(t.source, (users.get(t.source) ?? 0) + 1);
  let n = 0;
  for (const t of textures) {
    if (users.get(t.source) !== 1 || t.userData.releasesPicture) continue;
    t.userData.releasesPicture = true;
    const before = t.onUpdate;
    t.onUpdate = (texture: Texture) => {
      before?.call(texture, texture);
      texture.onUpdate = before;
      releasePicture(texture);
    };
    n++;
  }
  return n;
}

function releasePicture(texture: Texture): void {
  const data = texture.source.data as { width?: number; height?: number; close?: () => void } | null;
  if (!data || typeof data !== 'object' || !('width' in data)) return;
  const width = data.width ?? 1, height = data.height ?? 1;
  // A canvas the size limit drew is the page's own: free its pixels now, not at the next GC.
  if (typeof HTMLCanvasElement !== 'undefined' && data instanceof HTMLCanvasElement) {
    data.width = 0;
    data.height = 0;
  } else if (typeof ImageBitmap !== 'undefined' && data instanceof ImageBitmap) data.close();
  texture.source.data = { width, height };
}

export function createGltfLoader(): GLTFLoader {
  const loader = new GLTFLoader().setMeshoptDecoder(MeshoptDecoder);
  loader.register((parser) => {
    parser.textureLoader = new LimitedTextureLoader(parser.options.manager);
    return {
      name: 'ISLA_image_textures',
      afterRoot: (result: { scenes: Object3D[] }) => {
        for (const scene of result.scenes) {
          limitDetailMaps(scene);
          releaseAfterUpload(scene);
        }
        return Promise.resolve();
      },
    };
  });
  return loader;
}
