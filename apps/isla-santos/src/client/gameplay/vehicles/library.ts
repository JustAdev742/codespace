/**
 * Loads vehicle bodies once and hands out instances.
 *
 * A template holds the body's two levels of detail as the asset pipeline wrote them (nodes LOD0
 * and LOD1 of public/models/vehicles/<body>.glb, meshopt-compressed, quantised, so each keeps its
 * node transform), its material, and the arch liners built from the measured body. Instances
 * share all of that except the material, which each car clones for its own lamp state.
 */
import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/examples/jsm/libs/meshopt_decoder.module.js';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import type { BodyDef, VehicleDef } from '../../../shared/content/vehicles';

export interface VehicleTemplate {
  file: string;
  /** Body meshes (shared geometry, node transform kept). */
  lod0: THREE.Mesh;
  lod1: THREE.Mesh | null;
  material: THREE.MeshStandardMaterial;
  /** Dark tubs inside the four wheel arches (body frame). */
  liners: THREE.BufferGeometry;
  triangles: number;
}

/** URL of a body's processed GLB. */
export function vehicleUrl(file: string, base: string = import.meta.env.BASE_URL): string {
  return `${base.endsWith('/') ? base : `${base}/`}models/vehicles/${file}`;
}

/**
 * Arch liners: in each arch, a part-cylinder over the top of the wheel from the inner edge of
 * the tyre to just inside the body side, and a wall on the inner side, so the opened wheel well
 * shows a dark tub instead of the inside of the body shell.
 */
export function buildLiners(body: BodyDef, tyreWidth: { front: number; rear: number }): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = [];
  // From just below the horizontal ahead of the wheel, over the top, to just below behind:
  // lower ends would show under the bumpers and sills.
  const span = Math.PI * (196 / 180);
  for (const [axle, w] of [[body.front, tyreWidth.front], [body.rear, tyreWidth.rear]] as const) {
    const r = axle.arch + 0.012;
    const inner = axle.halfTrack - w / 2 - 0.07;
    const outer = axle.halfTrack + w / 2 - 0.004;
    for (const side of [-1, 1]) {
      // Open cylinder along y, theta from +z towards +x; once turned so the axle is x, theta
      // = pi/2 is the top of the wheel.
      const tub = new THREE.CylinderGeometry(r, r, outer - inner, 24, 1, true, Math.PI / 2 - span / 2, span);
      tub.rotateZ(Math.PI / 2);
      tub.translate(side * (inner + outer) / 2, axle.y, axle.z);
      const wall = new THREE.CircleGeometry(r, 24, -span / 2 + Math.PI / 2, span);
      wall.rotateY(Math.PI / 2);
      wall.translate(side * inner, axle.y, axle.z);
      parts.push(tub.toNonIndexed(), wall.toNonIndexed());
      tub.dispose();
      wall.dispose();
    }
  }
  const merged = mergeGeometries(parts.map((g) => {
    g.deleteAttribute('uv');
    return g;
  }), false)!;
  for (const g of parts) g.dispose();
  return merged;
}

/** Surface response of the generated textures. */
function tuneMaterial(m: THREE.MeshStandardMaterial): void {
  m.envMapIntensity = 1;
  for (const t of [m.map, m.normalMap, m.roughnessMap, m.metalnessMap, m.emissiveMap]) {
    if (t) t.anisotropy = 8;
  }
  // The lamp mask is data, not colour.
  if (m.emissiveMap) m.emissiveMap.colorSpace = THREE.NoColorSpace;
}

export class VehicleLibrary {
  readonly #loader: GLTFLoader;
  readonly #templates = new Map<string, Promise<VehicleTemplate>>();
  readonly #ready = new Map<string, VehicleTemplate>();

  constructor(private readonly url: (file: string) => string = (file) => vehicleUrl(file)) {
    this.#loader = new GLTFLoader().setMeshoptDecoder(MeshoptDecoder);
  }

  /** Load (once) the body of a vehicle. */
  load(def: VehicleDef): Promise<VehicleTemplate> {
    const file = def.body.file;
    let p = this.#templates.get(file);
    if (!p) {
      p = this.#loader.loadAsync(this.url(file)).then((gltf) => {
        let lod0: THREE.Mesh | null = null, lod1: THREE.Mesh | null = null;
        gltf.scene.updateMatrixWorld(true);
        gltf.scene.traverse((o) => {
          const mesh = o as THREE.Mesh;
          if (!mesh.isMesh) return;
          if (/LOD1/.test(mesh.name) || /LOD1/.test(mesh.parent?.name ?? '')) lod1 = mesh;
          else if (!lod0) lod0 = mesh;
        });
        if (!lod0) throw new Error(`${file}: no body mesh`);
        const body = lod0 as THREE.Mesh;
        const material = body.material as THREE.MeshStandardMaterial;
        tuneMaterial(material);
        const t: VehicleTemplate = {
          file,
          lod0: body,
          lod1,
          material,
          liners: buildLiners(def.body, { front: def.front.tyreWidth, rear: def.rear.tyreWidth }),
          triangles: (body.geometry.index?.count ?? body.geometry.getAttribute('position').count) / 3,
        };
        this.#ready.set(file, t);
        return t;
      });
      this.#templates.set(file, p);
      p.catch(() => this.#templates.delete(file));
    }
    return p;
  }

  /** The template if it has finished loading. */
  loaded(def: VehicleDef): VehicleTemplate | null {
    return this.#ready.get(def.body.file) ?? null;
  }
}
