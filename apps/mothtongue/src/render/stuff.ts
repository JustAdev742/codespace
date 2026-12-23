// The one texture everything painted is made of, one material to a layer.

import * as THREE from 'three';
import { mixPaint } from '../sculpt/workshop.ts';
import { LAYERS, SIDE, layerOf } from './textures.ts';

let made: THREE.DataArrayTexture | null = null;

function bind(layers: readonly Uint8Array[]): THREE.DataArrayTexture {
  const data = new Uint8Array(SIDE * SIDE * 4 * LAYERS);
  layers.forEach((l, i) => data.set(l, i * SIDE * SIDE * 4));
  const t = new THREE.DataArrayTexture(data, SIDE, SIDE, LAYERS);
  t.format = THREE.RGBAFormat;
  t.type = THREE.UnsignedByteType;
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.minFilter = THREE.LinearMipmapLinearFilter;
  t.magFilter = THREE.LinearFilter;
  t.generateMipmaps = true;
  t.anisotropy = 4;
  t.needsUpdate = true;
  return t;
}

/** Mixes it now, however long that takes. */
export function stuff(): THREE.DataArrayTexture {
  made ??= bind(Array.from({ length: LAYERS }, (_, i) => layerOf(i)));
  return made;
}

/** Mixes it in the back room, or finds it already mixed from last time. */
export async function mixed(): Promise<THREE.DataArrayTexture> {
  made ??= bind(await mixPaint(LAYERS));
  return made;
}
