// The bit of dark there is where anything stands on anything. Without it they are all hung there on strings. It goes
// under each boot on its own, and lifts off when the boot does; and there is a wider and a fainter one under the coat.

import * as THREE from 'three';
import { BONE } from '../sculpt/rig.ts';
import type { Body } from './body.ts';

const MOST = 72;
const EACH = 3;
/** How high somebody's ankle is, when they are standing on it. */
const ANKLE = 0.085;

const spot = new THREE.Vector3();
const [at, turn, scale, UP] = [new THREE.Vector3(), new THREE.Quaternion(), new THREE.Vector3(), new THREE.Vector3(0, 1, 0)];
const [lie, lean, m] = [new THREE.Vector3(), new THREE.Quaternion(), new THREE.Matrix4()];

export class Underfoot {
  readonly mesh: THREE.InstancedMesh;
  private readonly dark: THREE.InstancedBufferAttribute;
  private n = 0;

  constructor() {
    const g = new THREE.PlaneGeometry(2, 2).rotateX(-Math.PI / 2);
    this.dark = new THREE.InstancedBufferAttribute(new Float32Array(MOST * EACH), 1);
    this.dark.setUsage(THREE.DynamicDrawUsage);
    g.setAttribute('aDark', this.dark);
    const mat = new THREE.ShaderMaterial({
      vertexShader: /* glsl */ `
        attribute float aDark;
        varying vec2 vAt;
        varying float vDark;
        void main() {
          vAt = position.xz;
          vec4 eye = viewMatrix * modelMatrix * instanceMatrix * vec4(position, 1.0);
          // It is only worth having near to. Further off there is weather in front of it.
          vDark = aDark * smoothstep(44.0, 16.0, -eye.z);
          gl_Position = projectionMatrix * eye;
        }`,
      fragmentShader: /* glsl */ `
        varying vec2 vAt;
        varying float vDark;
        void main() {
          float k = max(0.0, 1.0 - dot(vAt, vAt));
          float d = vDark * k * (0.35 + 0.65 * k);
          if (d < 0.004) discard;
          // Things in the shade are bluer.
          gl_FragColor = vec4(1.0 - d * vec3(1.0, 0.96, 0.88), 1.0);
        }`,
      transparent: true,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -3,
      polygonOffsetUnits: -6,
      blending: THREE.CustomBlending,
      blendSrc: THREE.DstColorFactor,
      blendDst: THREE.ZeroFactor,
      blendSrcAlpha: THREE.ZeroFactor,
      blendDstAlpha: THREE.OneFactor,
    });
    this.mesh = new THREE.InstancedMesh(g, mat, MOST * EACH);
    this.mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 1;
    this.mesh.count = 0;
  }

  begin(): void {
    this.n = 0;
  }

  /** `floor` is whatever they are standing on; `soft` is how much of them there is. */
  under(body: Body, ground: (x: number, z: number) => number, floor: number, soft = 1): void {
    if (this.n + EACH > MOST * EACH || soft <= 0.02) return;
    const { size } = body;
    for (const b of [BONE.footL, BONE.footR]) {
      body.joint(b, spot);
      const f = 0.045 * size;
      const [x, z] = [spot.x + Math.sin(body.yaw) * f, spot.z + Math.cos(body.yaw) * f];
      const y = this.level(ground, x, z, floor, body.pos.x, body.pos.z);
      const off = Math.max(0, spot.y - y - ANKLE * size) / size;
      this.put(x, y, z, 0.17 * size * (1 + off), 0.25 * size * (1 + off), body.yaw, 0.86 * soft * Math.max(0, 1 - off / 0.26), ground);
    }
    body.joint(BONE.hips, spot);
    const y = this.level(ground, spot.x, spot.z, floor, body.pos.x, body.pos.z);
    const high = (spot.y - y) / size;
    // Sitting down there is more of them nearer to it.
    this.put(spot.x, y, spot.z, 0.52 * size, 0.48 * size, body.yaw, 0.5 * soft * Math.max(0, Math.min(1, 2.1 - high)), ground);
  }

  end(): void {
    this.mesh.count = this.n;
    this.mesh.instanceMatrix.needsUpdate = true;
    this.dark.needsUpdate = true;
  }

  /** The way the ground goes from under the middle of them to there, whatever they have climbed on to. */
  private level(ground: (x: number, z: number) => number, x: number, z: number, floor: number, bx: number, bz: number): number {
    const d = ground(x, z) - ground(bx, bz);
    return floor + (Math.abs(d) < 0.3 ? d : 0);
  }

  private put(x: number, y: number, z: number, wide: number, long: number, yaw: number, dark: number, ground: (x: number, z: number) => number): void {
    const e = 0.22;
    lie.set(ground(x - e, z) - ground(x + e, z), 2 * e, ground(x, z - e) - ground(x, z + e));
    if (Math.abs(lie.x) > e || Math.abs(lie.z) > e) lie.set(0, 1, 0);
    lean.setFromUnitVectors(UP, lie.normalize());
    turn.setFromAxisAngle(UP, yaw).premultiply(lean);
    m.compose(at.set(x, y + 0.012, z), turn, scale.set(wide, 1, long));
    this.mesh.setMatrixAt(this.n, m);
    this.dark.setX(this.n, Math.min(0.95, dark));
    this.n++;
  }
}
