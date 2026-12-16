/**
 * three.js side of the procedural character: palette-driven skin/cloth material, the
 * skinned body and head meshes sharing one skeleton, and the eyes.
 */
import * as THREE from 'three';
import type { CharacterAppearance } from '../../core/contracts';
import { REGION_COUNT, REGION_SURFACE, paletteFor, regionColors, type BodyMesh } from './body';
import { BindData, Pose, BONE_COUNT } from './pose';
import { BONES, type Rig } from './rig';

// --- material ------------------------------------------------------------------------

const CHAR_VERT_PARS = /* glsl */ `
attribute float aRegion;
attribute float aAO;
uniform vec3 uCharPalette[${REGION_COUNT}];
uniform vec3 uCharSurface[${REGION_COUNT}];
varying vec3 vCharColor;
varying vec3 vCharSurf;
varying float vCharAO;
`;
const CHAR_VERT_MAIN = /* glsl */ `
  {
    int charR = int( aRegion + 0.5 );
    vCharColor = uCharPalette[ charR ];
    vCharSurf = uCharSurface[ charR ];
    vCharAO = aAO;
  }
`;
const CHAR_FRAG_PARS = /* glsl */ `
varying vec3 vCharColor;
varying vec3 vCharSurf;
varying float vCharAO;
`;
/** Diffuse wrap per channel for skin: red light scatters furthest under the surface. */
const SKIN_WRAP = 'vec3( 0.46, 0.24, 0.16 )';

/**
 * Character material: MeshStandardMaterial with per-vertex region colours from a palette
 * uniform, per-region roughness, baked AO, a cloth sheen rim and wrapped diffuse lighting
 * on skin (a cheap subsurface look). One shader program serves every character.
 */
export class CharacterMaterial extends THREE.MeshStandardMaterial {
  readonly palette = { value: new Float32Array(REGION_COUNT * 3) };
  readonly surface = { value: new Float32Array(REGION_COUNT * 3) };

  constructor() {
    super({ color: 0xffffff, roughness: 0.7, metalness: 0 });
    for (let r = 0; r < REGION_COUNT; r++) {
      const s = REGION_SURFACE[r]!;
      this.surface.value.set([s[0], s[1], s[2]], r * 3);
    }
  }

  setColors(colors: ReadonlyArray<readonly [number, number, number]>): void {
    for (let r = 0; r < REGION_COUNT; r++) this.palette.value.set(colors[r] ?? [1, 0, 1], r * 3);
  }

  override onBeforeCompile(shader: THREE.WebGLProgramParametersWithUniforms): void {
    shader.uniforms.uCharPalette = this.palette;
    shader.uniforms.uCharSurface = this.surface;
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', `#include <common>\n${CHAR_VERT_PARS}`)
      .replace('#include <color_vertex>', `#include <color_vertex>\n${CHAR_VERT_MAIN}`);
    let lightsChunk = THREE.ShaderChunk.lights_physical_pars_fragment;
    const diffuseLine = 'reflectedLight.directDiffuse += irradiance * diffuseBRDF * ( 1.0 - F );';
    if (lightsChunk.includes(diffuseLine)) {
      lightsChunk = lightsChunk.replace(
        diffuseLine,
        `{
          float charNdl = dot( geometryNormal, directLight.direction );
          vec3 charWrap = saturate( ( vec3( charNdl ) + ${SKIN_WRAP} ) / ( 1.0 + ${SKIN_WRAP} ) );
          vec3 charIrr = mix( irradiance, charWrap * directLight.color, vCharSurf.z );
          reflectedLight.directDiffuse += charIrr * diffuseBRDF * ( 1.0 - F );
        }`,
      );
    }
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>\n${CHAR_FRAG_PARS}`)
      .replace('#include <lights_physical_pars_fragment>', lightsChunk)
      .replace('vec4 diffuseColor = vec4( diffuse, opacity );', 'vec4 diffuseColor = vec4( diffuse * vCharColor, opacity );')
      .replace('#include <roughnessmap_fragment>', '#include <roughnessmap_fragment>\n  roughnessFactor = vCharSurf.x;')
      .replace(
        '#include <aomap_fragment>',
        `#include <aomap_fragment>
  reflectedLight.indirectDiffuse *= vCharAO;
  reflectedLight.indirectSpecular *= mix( 1.0, vCharAO, 0.8 );
  reflectedLight.directDiffuse *= mix( 1.0, vCharAO, 0.3 );
  reflectedLight.directSpecular *= mix( 1.0, vCharAO, 0.5 );`,
      )
      .replace(
        '#include <opaque_fragment>',
        `{
    float charRim = pow( 1.0 - saturate( dot( normal, normalize( vViewPosition ) ) ), 3.0 );
    outgoingLight += vCharSurf.y * charRim * totalDiffuse * 0.9;
  }
  #include <opaque_fragment>`,
      );
  }

  override customProgramCacheKey(): string {
    return 'isla-character-1';
  }
}

const EYE_FRAG_PARS = /* glsl */ `
varying vec3 vEyeLocal;
uniform vec3 uIris;
`;

/** Eyeball: sclera, iris with fibres and a limbal ring, and pupil, computed from the local position. */
export class EyeMaterial extends THREE.MeshStandardMaterial {
  readonly iris = { value: new THREE.Color(0.18, 0.1, 0.05) };

  constructor() {
    super({ color: 0xffffff, roughness: 0.12, metalness: 0 });
  }

  override onBeforeCompile(shader: THREE.WebGLProgramParametersWithUniforms): void {
    shader.uniforms.uIris = this.iris;
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vEyeLocal;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\n  vEyeLocal = position;');
    shader.fragmentShader = shader.fragmentShader.replace('#include <common>', `#include <common>\n${EYE_FRAG_PARS}`).replace(
      'vec4 diffuseColor = vec4( diffuse, opacity );',
      `vec3 ep = normalize( vEyeLocal );
  float eAng = acos( clamp( -ep.z, -1.0, 1.0 ) );
  float eIris = 1.0 - smoothstep( 0.56, 0.61, eAng );
  float ePupil = 1.0 - smoothstep( 0.21, 0.245, eAng );
  float eLimbus = smoothstep( 0.42, 0.6, eAng );
  float eFib = 0.82 + 0.18 * sin( atan( ep.y, ep.x ) * 29.0 + eAng * 31.0 );
  vec3 eSclera = mix( vec3( 0.62, 0.58, 0.55 ), vec3( 0.5, 0.36, 0.34 ), smoothstep( 1.2, 1.7, eAng ) );
  vec3 eCol = mix( eSclera, uIris * eFib * mix( 1.15, 0.35, eLimbus ), eIris );
  eCol = mix( eCol, vec3( 0.006 ), ePupil );
  vec4 diffuseColor = vec4( diffuse * eCol, opacity );`,
    );
  }

  override customProgramCacheKey(): string {
    return 'isla-eye-1';
  }
}

const IRIS_COLORS: ReadonlyArray<[number, number, number]> = [
  [0.12, 0.055, 0.02], [0.2, 0.1, 0.04], [0.09, 0.12, 0.05], [0.06, 0.13, 0.2], [0.14, 0.12, 0.07],
];

function irisFor(a: CharacterAppearance): [number, number, number] {
  // Darker complexions mostly brown eyes; lighter ones vary. Deterministic per appearance.
  const h = Math.abs(Math.sin(a.hairColor * 91.7 + a.skinTone * 37.1 + a.height * 13.3)) % 1;
  if (a.skinTone > 0.5) return h < 0.8 ? IRIS_COLORS[0]! : IRIS_COLORS[1]!;
  return IRIS_COLORS[Math.floor(h * IRIS_COLORS.length)]!;
}

// --- geometry ------------------------------------------------------------------------

export function bodyGeometry(m: BodyMesh): THREE.BufferGeometry {
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(m.positions, 3));
  g.setAttribute('normal', new THREE.BufferAttribute(m.normals, 3));
  g.setAttribute('skinIndex', new THREE.Uint16BufferAttribute(m.skinIndex, 4));
  g.setAttribute('skinWeight', new THREE.BufferAttribute(m.skinWeight, 4));
  g.setAttribute('aRegion', new THREE.BufferAttribute(m.region, 1));
  g.setAttribute('aAO', new THREE.BufferAttribute(m.ao, 1));
  g.setIndex(new THREE.BufferAttribute(m.indices, 1));
  return g;
}

/** Geometry for one character shape at one quality; shared by every character with that shape. */
export interface CharacterGeometry {
  rig: Rig;
  body: THREE.BufferGeometry;
  /** Separate fine head (hero quality) or null when the body mesh includes the head. */
  head: THREE.BufferGeometry | null;
  eyes: BodyMesh['eyes'];
  /** Users of this geometry; disposed when it reaches zero. */
  refs: number;
}

// --- model ---------------------------------------------------------------------------

const _inv = new THREE.Quaternion();
const EYE_GEOMETRY = new THREE.SphereGeometry(1, 24, 16);

export class CharacterModel {
  /** Placed at the character's ground position, rotation.y = -heading. */
  readonly root = new THREE.Group();
  readonly bones: THREE.Bone[];
  readonly skeleton: THREE.Skeleton;
  readonly bind: BindData;
  readonly material = new CharacterMaterial();
  readonly eyeMaterial = new EyeMaterial();
  readonly meshes: THREE.SkinnedMesh[] = [];
  readonly eyes: THREE.Mesh[] = [];
  #disposed = false;

  constructor(
    readonly geometry: CharacterGeometry,
    appearance: CharacterAppearance,
    private readonly release: (g: CharacterGeometry) => void = () => undefined,
  ) {
    const rig = geometry.rig;
    this.bind = new BindData(rig);
    this.root.name = 'character';
    this.bones = BONES.map((name, i) => {
      const b = new THREE.Bone();
      b.name = name;
      b.position.copy(this.bind.offset[i]!);
      return b;
    });
    for (let i = 0; i < BONE_COUNT; i++) {
      const p = this.bind.parent[i]!;
      if (p >= 0) this.bones[p]!.add(this.bones[i]!);
    }
    this.root.add(this.bones[0]!);
    this.root.updateMatrixWorld(true);
    this.skeleton = new THREE.Skeleton(this.bones);

    const sphere = new THREE.Sphere(new THREE.Vector3(0, rig.dims.height * 0.55, 0), rig.dims.height * 0.85);
    for (const g of [geometry.body, geometry.head]) {
      if (!g) continue;
      const mesh = new THREE.SkinnedMesh(g, this.material);
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      mesh.boundingSphere = sphere;
      this.root.add(mesh);
      mesh.bind(this.skeleton, new THREE.Matrix4());
      this.meshes.push(mesh);
    }

    // Eyes ride on the head bone.
    const headBone = this.bones[BONES.indexOf('head')]!;
    const headJoint = this.bind.j('head');
    for (const pos of [geometry.eyes.left, geometry.eyes.right]) {
      const eye = new THREE.Mesh(EYE_GEOMETRY, this.eyeMaterial);
      eye.scale.setScalar(geometry.eyes.radius);
      eye.position.set(pos[0] - headJoint.x, pos[1] - headJoint.y, pos[2] - headJoint.z);
      eye.castShadow = false;
      headBone.add(eye);
      this.eyes.push(eye);
    }
    this.setAppearance(appearance);
    geometry.refs++;
  }

  /** Recolour (skin, hair, clothes) without rebuilding geometry. */
  setAppearance(a: CharacterAppearance): void {
    this.material.setColors(regionColors(paletteFor(a)));
    this.eyeMaterial.iris.value.setRGB(...irisFor(a));
  }

  /** Apply a character-space pose to the skeleton. */
  applyPose(pose: Pose): void {
    for (let i = 0; i < BONE_COUNT; i++) {
      const p = this.bind.parent[i]!;
      const bone = this.bones[i]!;
      if (p < 0) {
        bone.quaternion.copy(pose.rot[i]!);
        bone.position.copy(pose.hips);
      } else {
        _inv.copy(pose.rot[p]!).invert();
        bone.quaternion.multiplyQuaternions(_inv, pose.rot[i]!);
      }
    }
  }

  /** Point both eyes at a target given in character space (null = straight ahead). */
  lookEyes(target: THREE.Vector3 | null, headRot: THREE.Quaternion): void {
    for (const eye of this.eyes) {
      if (!target) {
        eye.quaternion.identity();
        continue;
      }
      // Direction in head-local space, limited to a natural range.
      const world = new THREE.Vector3().copy(eye.position).applyQuaternion(headRot).add(this.bind.j('head'));
      const dir = target.clone().sub(world).applyQuaternion(_inv.copy(headRot).invert()).normalize();
      const yaw = THREE.MathUtils.clamp(Math.atan2(-dir.x, -dir.z), -0.6, 0.6);
      const pitch = THREE.MathUtils.clamp(Math.asin(THREE.MathUtils.clamp(dir.y, -1, 1)), -0.4, 0.35);
      eye.quaternion.setFromEuler(new THREE.Euler(pitch, yaw, 0, 'YXZ'));
    }
  }

  dispose(): void {
    if (this.#disposed) return;
    this.#disposed = true;
    this.root.removeFromParent();
    this.material.dispose();
    this.eyeMaterial.dispose();
    this.skeleton.dispose();
    this.release(this.geometry);
  }
}
