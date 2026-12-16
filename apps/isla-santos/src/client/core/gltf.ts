/**
 * The game's glTF loader: meshopt decoding, and embedded textures decoded through <img>.
 *
 * three's loader normally fetch()es the blob: address it makes for each texture stored inside
 * a .glb. A host with a strict content security policy (connect-src without blob:) refuses
 * that fetch and the model arrives untextured. An image element may load a blob: address
 * there, and three already has that path for browsers without createImageBitmap, so use it
 * everywhere: one path, the same result.
 */
import { TextureLoader } from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/examples/jsm/libs/meshopt_decoder.module.js';

export function createGltfLoader(): GLTFLoader {
  const loader = new GLTFLoader().setMeshoptDecoder(MeshoptDecoder);
  loader.register((parser) => {
    parser.textureLoader = new TextureLoader(parser.options.manager);
    return { name: 'ISLA_image_textures' };
  });
  return loader;
}
