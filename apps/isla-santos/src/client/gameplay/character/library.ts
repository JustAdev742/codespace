/**
 * Loads character assets once and hands out instances.
 *
 * A template (geometry, material, texture, retarget plan) is shared by every instance of a
 * model; an instance owns only its cloned scene graph and skeleton, so a crowd of one model
 * costs one set of GPU buffers.
 */
import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/examples/jsm/libs/meshopt_decoder.module.js';
import { clone as cloneSkinned } from 'three/examples/jsm/utils/SkeletonUtils.js';
import { characterAsset, characterUrl } from './catalog';
import { analyseSkeletal, SkeletalCharacter, type SkeletalTemplate } from './skeletal';

/** Surface response for the generated base-colour-only textures (no PBR maps). */
function tuneMaterial(m: THREE.Material): void {
  if (!(m instanceof THREE.MeshStandardMaterial)) return;
  m.metalness = 0;
  m.roughness = 0.78;
  m.envMapIntensity = 0.9;
  if (m.map) {
    m.map.anisotropy = 4;
    m.map.colorSpace = THREE.SRGBColorSpace;
  }
}

export class CharacterLibrary {
  readonly #loader: GLTFLoader;
  readonly #templates = new Map<string, Promise<SkeletalTemplate>>();
  readonly #ready = new Map<string, SkeletalTemplate>();

  constructor(private readonly url: (id: string) => string = (id) => characterUrl(id)) {
    this.#loader = new GLTFLoader().setMeshoptDecoder(MeshoptDecoder);
  }

  /** Load (once) and analyse a model. */
  load(id: string): Promise<SkeletalTemplate> {
    let p = this.#templates.get(id);
    if (!p) {
      const spec = characterAsset(id);
      p = this.#loader.loadAsync(this.url(id)).then((gltf) => {
        gltf.scene.traverse((o) => {
          const mesh = o as THREE.Mesh;
          if (!mesh.isMesh) return;
          for (const m of Array.isArray(mesh.material) ? mesh.material : [mesh.material]) tuneMaterial(m);
        });
        const t = analyseSkeletal(id, gltf.scene, spec);
        this.#ready.set(id, t);
        return t;
      });
      this.#templates.set(id, p);
      p.catch(() => this.#templates.delete(id));
    }
    return p;
  }

  /** The template if it has finished loading. */
  loaded(id: string): SkeletalTemplate | null {
    return this.#ready.get(id) ?? null;
  }

  /** A new instance of a loaded template. */
  instantiate(t: SkeletalTemplate): SkeletalCharacter {
    return new SkeletalCharacter(t, cloneSkinned(t.scene));
  }

  async create(id: string): Promise<SkeletalCharacter> {
    return this.instantiate(await this.load(id));
  }
}
