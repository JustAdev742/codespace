/**
 * Loads weapon models once and hands out instances.
 *
 * public/models/weapons/<id>.glb is in the weapon frame (grip at the origin, barrel to -z;
 * tools/assets/process-weapon.mjs), meshopt-compressed and quantised, so the loaded scene keeps
 * its node transforms. Instances share geometry and materials.
 */
import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/examples/jsm/libs/meshopt_decoder.module.js';
import { weaponDef } from '../../../shared/content/weapons';

export function weaponUrl(path: string, base: string = import.meta.env.BASE_URL): string {
  return `${base.endsWith('/') ? base : `${base}/`}${path}`;
}

export class WeaponModels {
  readonly #loader: GLTFLoader;
  readonly #templates = new Map<string, Promise<THREE.Object3D | null>>();
  readonly #ready = new Map<string, THREE.Object3D | null>();

  constructor(readonly base: string = import.meta.env.BASE_URL) {
    this.#loader = new GLTFLoader();
    this.#loader.setMeshoptDecoder(MeshoptDecoder);
  }

  /** Start loading a weapon's model (no-op for melee or unknown ids). */
  load(id: string): Promise<THREE.Object3D | null> {
    let p = this.#templates.get(id);
    if (p) return p;
    const def = weaponDef(id);
    if (!def?.model) {
      p = Promise.resolve(null);
    } else {
      p = this.#loader.loadAsync(weaponUrl(def.model, this.base)).then(
        (gltf) => {
          const scene = gltf.scene;
          scene.name = `weapon:${id}`;
          scene.traverse((o) => {
            if (o instanceof THREE.Mesh) {
              o.castShadow = true;
              o.receiveShadow = false;
              const m = o.material as THREE.MeshStandardMaterial;
              for (const t of [m.map, m.normalMap, m.roughnessMap, m.metalnessMap]) if (t) t.anisotropy = 4;
            }
          });
          this.#ready.set(id, scene);
          return scene;
        },
        (err) => {
          console.warn(`[weapons] ${def.model} failed to load`, err);
          this.#ready.set(id, null);
          return null;
        },
      );
    }
    this.#templates.set(id, p);
    return p;
  }

  /** A new instance if the model has loaded (shared geometry and materials), else null. */
  instance(id: string): THREE.Object3D | null {
    const t = this.#ready.get(id);
    if (!t) {
      if (!this.#templates.has(id)) void this.load(id);
      return null;
    }
    return t.clone(true);
  }

  loaded(id: string): boolean {
    return !!this.#ready.get(id);
  }
}
