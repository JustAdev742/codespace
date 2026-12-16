/**
 * The far city's material and meshes: the facade material (facadeMaterial.ts) with a vertex
 * stage that draws one box per record of a far chunk (build/farCityBuild.ts) instead of reading
 * a mesh. The fragment stage is the facade's own, so a far building has exactly the walls, the
 * colours and the lit windows it has once its cell streams in.
 *
 * The vertex stage places the unit box (corners at ±1, 0..1, ±1 along the part's axis A, up,
 * and across) from the record, hands the facade shader the wall data of the face being drawn
 * (metres along the wall, height above the ground line, the wall's bays and units, what it
 * looks out on), and drops the whole box when the cell that owns the building is drawing it
 * itself: the streamer's cell mask holds 1 for a cell shown with its buildings. The same
 * arithmetic, in TypeScript, is farBoxFaces() in farCityBuild.ts.
 */
import * as THREE from 'three';
import { FAR_CHUNK, FAR_ORIGIN, TINT_RANGE, type FarChunkData } from '../build/farCityBuild';
import type { MeshData } from '../build/meshBuilder';
import type { FacadeMaterial } from './facadeMaterial';
import type { FarMask } from './groundMaterials';

/** Mask value (0–255) of a cell that is drawn with its own buildings, and of one drawn without. */
export const MASK_BUILDINGS = 255;
export const MASK_GROUND = 160;

const DECLS = /* glsl */ `
attribute vec4 iA;
attribute vec4 iB;
attribute vec4 iC;
attribute vec4 iD;
attribute vec4 iE;
attribute vec4 iF;
attribute vec4 iG;
uniform highp sampler2D uFarCells;
vec3 fFarTint(vec3 c) {
  return mix(pow(c * 0.9478672986 + 0.0521327014, vec3(2.4)), c * 0.0773993808, vec3(lessThanEqual(c, vec3(0.04045)))) * ${TINT_RANGE.toFixed(2)};
}
`;

/** Runs right after the normal is read: the box corner, its normal and the face's wall data. */
const SETUP = /* glsl */ `
vec2 fAxA = iB.xy;
vec2 fAxC = vec2(-iB.y, iB.x);
vec3 fFarPos = vec3(
  iA.x + fAxA.x * position.x * iB.z + fAxC.x * position.z * iB.w,
  mix(iA.z, iA.w, position.y),
  iA.y + fAxA.y * position.x * iB.z + fAxC.y * position.z * iB.w);
objectNormal = vec3(fAxA.x * normal.x + fAxC.x * normal.z, normal.y, fAxA.y * normal.x + fAxC.y * normal.z);
vec2 fFarCell = floor(vec2(iF.w, iG.w) * 255.0 + 0.5);
bool fFarHide = texelFetch(uFarCells, ivec2(fFarCell), 0).r > 0.9;
vec4 fFarFa;
vec4 fFarFc = vec4(0.0, 0.0, -1.0, 0.0);
vec3 fFarCol;
if (normal.y > 0.5) {
  vec2 w = (modelMatrix * vec4(fFarPos, 1.0)).xz - (fFarCell + vec2(${FAR_ORIGIN.cx}.0, ${FAR_ORIGIN.cz}.0)) * 256.0;
  fFarFa = vec4(w, 0.0, mod(iE.w, 16.0));
  fFarCol = fFarTint(iG.rgb);
} else {
  float wi;
  float half_;
  float u;
  float bays;
  float units;
  if (normal.z < -0.5) { wi = 0.0; half_ = iB.z; u = half_ * (1.0 + position.x); bays = iD.y; units = iE.y; }
  else if (normal.x > 0.5) { wi = 1.0; half_ = iB.w; u = half_ * (1.0 + position.z); bays = iD.z; units = iE.z; }
  else if (normal.z > 0.5) { wi = 2.0; half_ = iB.z; u = half_ * (1.0 - position.x); bays = iD.y; units = iE.y; }
  else { wi = 3.0; half_ = iB.w; u = half_ * (1.0 - position.z); bays = iD.z; units = iE.z; }
  float facing = mod(floor(iD.w / exp2(2.0 * wi)), 4.0);
  float grounded = floor(iE.w / 16.0);
  fFarFa = vec4(u, fFarPos.y - iC.x, 2.0 * half_, floor(iE.x / 16.0));
  fFarFc = vec4(bays, facing > 1.5 && grounded > 0.5 ? units : 0.0, -1.0, mod(iE.x, 16.0) + 16.0 * facing);
  fFarCol = fFarTint(iF.rgb);
}
`;

/** Runs after the facade's own vertex lines, before the projection: overrides what they read from the mesh. */
const APPLY = /* glsl */ `
transformed = fFarPos;
vFa = fFarFa;
vFb = vec4(iD.x, iC.w, iC.y, iC.z);
vFc = fFarFc;
vFSign = 0.0;
vTint = fFarCol;
vFPos = (modelMatrix * vec4(transformed, 1.0)).xyz;
vFNrm = normalize(mat3(modelMatrix) * objectNormal);
`;

const HIDE = /* glsl */ `
if (fFarHide) gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
`;

/** The vertex edits, as [find, replacement] pairs applied to the facade's vertex shader. */
export function farVertexEdits(): Array<[string, string]> {
  return [
    ['#include <common>', `#include <common>\n${DECLS}`],
    ['#include <beginnormal_vertex>', `#include <beginnormal_vertex>\n${SETUP}`],
    ['#include <project_vertex>', `${APPLY}\n#include <project_vertex>`],
    ['#include <fog_vertex>', `#include <fog_vertex>\n${HIDE}`],
  ];
}

/**
 * The far variant of a facade material. `make` builds a fresh facade material (the caller
 * passes the same textures as for `base`); the far one then shares the base's light vectors,
 * so CityLights drives both.
 */
export function createFarFacadeMaterial(make: () => FacadeMaterial, base: FacadeMaterial, mask: FarMask): FacadeMaterial {
  if (mask.originCx !== FAR_ORIGIN.cx || mask.originCz !== FAR_ORIGIN.cz) throw new Error('[world] far city: the cell mask does not start where the far chunks do');
  const m = make();
  m.name = 'facade-far';
  m.night = base.night;
  m.lamp = base.lamp;
  const inner = m.onBeforeCompile;
  m.onBeforeCompile = (shader, renderer) => {
    inner.call(m, shader, renderer);
    shader.uniforms.uFarCells = { value: mask.texture };
    let v = shader.vertexShader;
    // The mesh attributes the facade declares are not there: drop their declarations and reads.
    v = v.replace('attribute vec4 fa;\nattribute vec4 fb;\nattribute vec4 fc;\nattribute vec3 tint;\n', '').replace(/#include <begin_vertex>\n[\s\S]*?(?=\n\s*#include <morphtarget_vertex>)/, '#include <begin_vertex>');
    for (const [find, put] of farVertexEdits()) {
      if (!v.includes(find)) throw new Error(`[world] far city: the facade vertex shader has no ${find}`);
      v = v.replace(find, put);
    }
    shader.vertexShader = v;
  };
  m.customProgramCacheKey = () => 'facade-far';
  return m;
}

/** The unit box all far instances share: four sides and the top (no bottom), 20 vertices. */
export function farBoxGeometry(): { position: Float32Array; normal: Float32Array; index: Uint16Array } {
  const position: number[] = [];
  const normal: number[] = [];
  const index: number[] = [];
  // Each face: its normal and four corners, counter-clockwise seen from outside. The frame
  // (A, up, C) is right-handed, so this is an ordinary box in (x, y, z).
  const faces: Array<{ n: [number, number, number]; c: Array<[number, number, number]> }> = [
    { n: [0, 0, -1], c: [[1, 0, -1], [-1, 0, -1], [-1, 1, -1], [1, 1, -1]] },
    { n: [1, 0, 0], c: [[1, 0, 1], [1, 0, -1], [1, 1, -1], [1, 1, 1]] },
    { n: [0, 0, 1], c: [[-1, 0, 1], [1, 0, 1], [1, 1, 1], [-1, 1, 1]] },
    { n: [-1, 0, 0], c: [[-1, 0, -1], [-1, 0, 1], [-1, 1, 1], [-1, 1, -1]] },
    { n: [0, 1, 0], c: [[-1, 1, 1], [1, 1, 1], [1, 1, -1], [-1, 1, -1]] },
  ];
  for (const f of faces) {
    const first = position.length / 3;
    for (const c of f.c) {
      position.push(c[0], c[1], c[2]);
      normal.push(f.n[0], f.n[1], f.n[2]);
    }
    index.push(first, first + 1, first + 2, first, first + 2, first + 3);
  }
  return { position: new Float32Array(position), normal: new Float32Array(normal), index: new Uint16Array(index) };
}

/** Shared attributes of the unit box (one GPU copy for every chunk). */
export interface FarBox {
  position: THREE.BufferAttribute;
  normal: THREE.BufferAttribute;
  index: THREE.BufferAttribute;
}

export function createFarBox(): FarBox {
  const g = farBoxGeometry();
  return { position: new THREE.BufferAttribute(g.position, 3), normal: new THREE.BufferAttribute(g.normal, 3), index: new THREE.BufferAttribute(g.index, 1) };
}

/** The instanced mesh of a far chunk (null when it holds no boxes). */
export function makeFarChunkMesh(d: FarChunkData, box: FarBox, material: THREE.Material): THREE.Mesh | null {
  if (!d.count) return null;
  const geo = new THREE.InstancedBufferGeometry();
  geo.setAttribute('position', box.position);
  geo.setAttribute('normal', box.normal);
  geo.setIndex(box.index);
  geo.setAttribute('iA', new THREE.InstancedBufferAttribute(d.a, 4));
  geo.setAttribute('iB', new THREE.InstancedBufferAttribute(d.b, 4));
  geo.setAttribute('iC', new THREE.InstancedBufferAttribute(d.c, 4));
  geo.setAttribute('iD', new THREE.InstancedBufferAttribute(d.d, 4));
  geo.setAttribute('iE', new THREE.InstancedBufferAttribute(d.e, 4));
  geo.setAttribute('iF', new THREE.InstancedBufferAttribute(d.f, 4, true));
  geo.setAttribute('iG', new THREE.InstancedBufferAttribute(d.g, 4, true));
  geo.instanceCount = d.count;
  const half = FAR_CHUNK / 2 + d.overhang;
  const midY = (d.minY + d.maxY) / 2;
  geo.boundingSphere = new THREE.Sphere(new THREE.Vector3(FAR_CHUNK / 2, midY, FAR_CHUNK / 2), Math.hypot(half, half, (d.maxY - d.minY) / 2));
  geo.boundingBox = new THREE.Box3(new THREE.Vector3(-d.overhang, d.minY, -d.overhang), new THREE.Vector3(FAR_CHUNK + d.overhang, d.maxY, FAR_CHUNK + d.overhang));
  const mesh = new THREE.Mesh(geo, material);
  mesh.name = `far-city ${d.kx},${d.kz}`;
  // Placed in the vertex shader: a pass that draws the scene with an override material would
  // draw unit boxes at the chunk corner. Such passes must skip meshes with this flag.
  mesh.userData.farCity = true;
  mesh.position.set(d.x0, 0, d.z0);
  mesh.castShadow = false;
  mesh.receiveShadow = false;
  mesh.updateMatrixWorld(true);
  return mesh;
}

/** A plain mesh of the near builder's vertex layout (a far chunk's extras). */
export function makeFarExtraMesh(m: MeshData, x0: number, z0: number, material: THREE.Material): THREE.Mesh {
  const geo = new THREE.BufferGeometry();
  for (const [name, a] of Object.entries(m.attributes)) geo.setAttribute(name, new THREE.BufferAttribute(a.array, a.itemSize));
  geo.setIndex(new THREE.BufferAttribute(m.index, 1));
  geo.computeBoundingSphere();
  const mesh = new THREE.Mesh(geo, material);
  mesh.name = 'far-city extra';
  mesh.position.set(x0, 0, z0);
  mesh.castShadow = false;
  mesh.receiveShadow = false;
  mesh.updateMatrixWorld(true);
  return mesh;
}
