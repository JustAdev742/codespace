/**
 * The people kit (public/models/humans/, built by tools/humans/build-kit.ts): one GLB per sex
 * with the body, eyes, brows, lashes, garments, shoes, hats and hair skinned to one
 * Mixamo-named skeleton, the body morphs as offsets, and kit.json describing every piece.
 *
 * Loading turns each mesh into plain arrays: neutral positions and morph offsets in metres,
 * texture coordinates, skin joints and weights, triangles, and which vertices share a
 * position (so normals stay smooth across texture seams when a body is rebuilt).
 *
 * Positions arrive quantised on one grid for the whole file, and for skinned meshes glTF keeps
 * that grid's dequantisation in the inverse bind matrices. kit.json has the real joint
 * positions, so the grid is recovered from the first joint: IBM'₀ = translate(−j₀) · T.
 */
import * as THREE from 'three';
import type { GLTF } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { assetUrl } from '../core/assetUrl';
import { createGltfLoader } from '../core/gltf';

export type Sex = 'm' | 'f';
export type Slot = 'body' | 'eyes' | 'brows' | 'lashes' | 'hair' | 'hat' | 'outfit' | 'top' | 'bottom' | 'dress' | 'shoes';

export interface KitItemInfo {
  id: string;
  slot: Slot;
  label: string;
  node: string;
  colour: 'keep' | 'tint';
  palette?: string[];
  /** How often random people pick the item relative to others of its slot (default 1). */
  weight?: number;
  /** Random people older than this (years) do not pick it. */
  maxAge?: number;
  map: string | null;
  normalMap: string | null;
  alpha: boolean;
  doubleSided: boolean;
  /** Body triangles this item covers: [first, count] runs. */
  hides?: [number, number][];
  /** The body triangles to hide at the simpler levels (a wider margin: their surfaces move more). */
  hidesFar?: [number, number][];
  /** How far the item reaches below the bare feet (m): shoes lift the wearer by it. */
  sole?: number;
  /** Garments this one is worn over, each with the runs of its triangles hidden under this one. */
  over?: Record<string, [number, number][]>;
  /** The same for the simpler levels. */
  overFar?: Record<string, [number, number][]>;
  vertices: number;
  triangles: number;
  /** Simpler versions for distance: [triangles, error in metres] per level from 1. */
  lods?: [number, number][];
}

interface KitSexJson {
  glb: string;
  height: number;
  bodyTriangles: number;
  joints: number[][];
  jointDeltas: Record<string, number[][]>;
  items: KitItemInfo[];
}

export interface KitJson {
  version: number;
  bones: string[];
  morphs: string[];
  morphAges: { old: number };
  sexes: Partial<Record<Sex, KitSexJson>>;
  skins: { id: string; sex: Sex; age: 'young' | 'middle' | 'old'; tone: 'african' | 'asian' | 'caucasian'; map: string }[];
  eyes: { id: string; map: string }[];
}

/** One kit mesh as arrays. */
export interface ItemData {
  info: KitItemInfo;
  /** Neutral positions (m), xyz per vertex. */
  position: Float32Array;
  /** Per kit morph: offsets (m) from the neutral positions. */
  morphs: Float32Array[];
  uv: Float32Array;
  skinIndex: Uint16Array;
  skinWeight: Float32Array;
  index: Uint32Array;
  /** Triangles of each simpler level (level n at n - 1), over the same vertices. */
  lods: Uint32Array[];
  /** Welded vertex of each vertex (vertices at one position share it). */
  weld: Uint32Array;
  weldCount: number;
}

export interface SexKit {
  sex: Sex;
  /** Height of the neutral body (m). */
  height: number;
  /** Neutral joint positions (m), xyz per bone in kit.bones order. */
  joints: Float32Array;
  /** Per kit morph: joint offsets (m). */
  jointDeltas: Float32Array[];
  /** Parent of each bone (index into kit.bones), -1 for the root. */
  parents: Int16Array;
  body: ItemData;
  items: Map<string, ItemData>;
}

export interface PeopleKit {
  json: KitJson;
  /** The sexes whose meshes have loaded (see load). */
  sexes: Partial<Record<Sex, SexKit>>;
  /** URL of a kit-relative file (textures). */
  url(path: string): string;
  /**
   * Loads a sex's meshes if they have not been: one GLB at a time, so the two files' parsing
   * never stacks up (each turns a 4-5 MB file into some 20 MB of arrays, more while parsing).
   */
  load(sex: Sex): Promise<SexKit>;
}

export const KIT_PATH = 'models/humans/';

const MIXAMO_PARENT: Record<string, string> = {
  Spine: 'Hips', Spine1: 'Spine', Spine2: 'Spine1', Neck: 'Spine2', Head: 'Neck',
  LeftShoulder: 'Spine2', LeftArm: 'LeftShoulder', LeftForeArm: 'LeftArm', LeftHand: 'LeftForeArm',
  RightShoulder: 'Spine2', RightArm: 'RightShoulder', RightForeArm: 'RightArm', RightHand: 'RightForeArm',
  LeftUpLeg: 'Hips', LeftLeg: 'LeftUpLeg', LeftFoot: 'LeftLeg', LeftToeBase: 'LeftFoot',
  RightUpLeg: 'Hips', RightLeg: 'RightUpLeg', RightFoot: 'RightLeg', RightToeBase: 'RightFoot',
};

/** Read an attribute (possibly normalised integers) as floats. */
function floats(attr: THREE.BufferAttribute | THREE.InterleavedBufferAttribute, scale = 1, offset: readonly number[] | null = null): Float32Array {
  const n = attr.count, size = attr.itemSize;
  const out = new Float32Array(n * size);
  for (let i = 0; i < n; i++) {
    for (let c = 0; c < size; c++) out[i * size + c] = attr.getComponent(i, c) * scale + (offset ? offset[c]! : 0);
  }
  return out;
}

/** Vertices at exactly one quantised position share a weld id. */
function weldOf(attr: THREE.BufferAttribute | THREE.InterleavedBufferAttribute): { weld: Uint32Array; count: number } {
  const ids = new Map<number, number>();
  const weld = new Uint32Array(attr.count);
  const norm = attr.normalized;
  for (let i = 0; i < attr.count; i++) {
    // Normalised int16 positions: back to their integer steps, which are exact keys.
    const q = (c: number) => Math.round(norm ? attr.getComponent(i, c) * 32767 : attr.getComponent(i, c) * 1e5) + 65536;
    const key = (q(0) * 131072 + q(1)) * 131072 + q(2);
    let id = ids.get(key);
    if (id === undefined) {
      id = ids.size;
      ids.set(key, id);
    }
    weld[i] = id;
  }
  return { weld, count: ids.size };
}

function sanitize(name: string): string {
  return THREE.PropertyBinding.sanitizeNodeName(name);
}

async function loadSex(json: KitJson, sex: Sex, base: string): Promise<SexKit> {
  const sj = json.sexes[sex];
  if (!sj) throw new Error(`people kit has no ${sex} body`);
  const gltf: GLTF = await createGltfLoader().loadAsync(assetUrl(`${KIT_PATH}${sj.glb}`, base));
  const meshes = new Map<string, THREE.SkinnedMesh>();
  gltf.scene.traverse((o) => {
    const m = o as THREE.SkinnedMesh;
    if (m.isSkinnedMesh) meshes.set(m.name, m);
  });
  const first = meshes.values().next().value as THREE.SkinnedMesh | undefined;
  if (!first) throw new Error(`${sj.glb}: no skinned meshes`);
  // Recover the quantisation grid from the first joint (see the header).
  const j0 = sj.joints[0]!;
  const ibm0 = first.skeleton.boneInverses[0]!.elements;
  const scale = ibm0[0]!;
  const offset = [ibm0[12]! + j0[0]!, ibm0[13]! + j0[1]!, ibm0[14]! + j0[2]!];

  const items = new Map<string, ItemData>();
  let body: ItemData | null = null;
  for (const info of sj.items) {
    const mesh = meshes.get(sanitize(info.node)) ?? meshes.get(info.node);
    if (!mesh) throw new Error(`${sj.glb}: no mesh ${info.node}`);
    const g = mesh.geometry;
    const pos = g.attributes.position!;
    const quantised = pos.normalized || !(pos.array instanceof Float32Array);
    const position = quantised ? floats(pos, scale, offset) : floats(pos);
    const morphs = (g.morphAttributes.position ?? []).map((a) => floats(a, quantised ? scale : 1));
    if (morphs.length !== json.morphs.length) throw new Error(`${info.node}: ${morphs.length} morphs, kit has ${json.morphs.length}`);
    const si = g.attributes.skinIndex!;
    const skinIndex = new Uint16Array(si.count * 4);
    for (let i = 0; i < si.count; i++) for (let c = 0; c < 4; c++) skinIndex[i * 4 + c] = si.getComponent(i, c);
    const { weld, count } = weldOf(pos);
    // Distance versions: nodes `<node>#lodN` sharing this mesh's vertices, triangles only.
    const lods = (info.lods ?? []).map((_, k) => {
      const name = `${info.node}#lod${k + 1}`;
      const lod = meshes.get(sanitize(name)) ?? meshes.get(name);
      if (!lod?.geometry.index) throw new Error(`${sj.glb}: no mesh ${name}`);
      const tris = Uint32Array.from(lod.geometry.index.array as ArrayLike<number>);
      lod.geometry.dispose();
      return tris;
    });
    const data: ItemData = {
      info, position, morphs,
      uv: floats(g.attributes.uv!),
      skinIndex,
      skinWeight: floats(g.attributes.skinWeight!),
      index: Uint32Array.from(g.index!.array as ArrayLike<number>),
      lods,
      weld, weldCount: count,
    };
    items.set(info.id, data);
    if (info.slot === 'body') body = data;
    g.dispose();
  }
  if (!body) throw new Error(`${sj.glb}: no body`);
  const joints = Float32Array.from(sj.joints.flat());
  const jointDeltas = json.morphs.map((m) => Float32Array.from((sj.jointDeltas[m] ?? []).flat()));
  const parents = Int16Array.from(json.bones.map((b) => (MIXAMO_PARENT[b] ? json.bones.indexOf(MIXAMO_PARENT[b]!) : -1)));
  return { sex, height: sj.height, joints, jointDeltas, parents, body, items };
}

/**
 * Load kit.json, then the GLB of each sex asked for (by default every sex it lists), one after
 * another. Others load later through `load`.
 */
export async function loadPeopleKit(base: string = import.meta.env.BASE_URL, only?: readonly Sex[]): Promise<PeopleKit> {
  const res = await fetch(assetUrl(`${KIT_PATH}kit.json`, base));
  if (!res.ok) throw new Error(`people kit: HTTP ${res.status}`);
  const json = (await res.json()) as KitJson;
  if (json.version !== 1) throw new Error(`people kit version ${json.version} not supported`);
  const sexes: Partial<Record<Sex, SexKit>> = {};
  const loading = new Map<Sex, Promise<SexKit>>();
  let queue: Promise<unknown> = Promise.resolve();
  const kit: PeopleKit = {
    json, sexes,
    url: (path) => assetUrl(`${KIT_PATH}${path}`, base),
    load(sex) {
      let p = loading.get(sex);
      if (!p) {
        // After whatever is loading now; a failure lets a later call try again.
        p = queue.catch(() => undefined).then(() => loadSex(json, sex, base)).then((k) => (sexes[sex] = k));
        queue = p;
        loading.set(sex, p);
        p.catch(() => loading.delete(sex));
      }
      return p;
    },
  };
  for (const s of only ?? (Object.keys(json.sexes) as Sex[])) await kit.load(s);
  return kit;
}
