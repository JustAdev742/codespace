// Pale moths. A few round every light, a river of them over the valley, and now and then one that
// somebody has just let out of his mouth.

import * as THREE from 'three';
import { riverAt, landY } from './land.ts';
import { hash } from './noise.ts';
import { AIR, night } from './paint.ts';
import { tint } from './palette.ts';
import { GOLD_LAYER } from './set.ts';

const RIVER = 420;
const LAMPS = 26;
const OWN = 72;
const ALL = RIVER + LAMPS + OWN;

function mothGeometry(): THREE.BufferGeometry {
  const p: number[] = [];
  const w: number[] = [];
  const tri = (a: number[], b: number[], c: number[]): void => {
    for (const q of [a, b, c]) {
      p.push(q[0] as number, q[1] as number, q[2] as number);
      w.push(Math.sign(q[0] as number) * Math.min(1, Math.abs(q[0] as number) * 1.6));
    }
  };
  for (const s of [1, -1]) {
    // Forewing and hindwing, blunt and dusty.
    tri([0.04 * s, 0, 0.22], [0.62 * s, 0, 0.42], [0.7 * s, 0, 0.12]);
    tri([0.04 * s, 0, 0.22], [0.7 * s, 0, 0.12], [0.05 * s, 0, -0.08]);
    tri([0.05 * s, 0, -0.02], [0.52 * s, 0, 0.02], [0.44 * s, 0, -0.36]);
    tri([0.05 * s, 0, -0.02], [0.44 * s, 0, -0.36], [0.05 * s, 0, -0.26]);
  }
  tri([0.05, 0.03, -0.3], [-0.05, 0.03, -0.3], [0, 0.05, 0.34]);
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(p, 3));
  g.setAttribute('aWing', new THREE.Float32BufferAttribute(w, 1));
  return g;
}

export interface Moth {
  pos: THREE.Vector3;
  yaw: number;
  size: number;
}

export class Moths {
  readonly mesh: THREE.InstancedMesh<THREE.BufferGeometry, THREE.ShaderMaterial>;
  /** Moths with somewhere to be. The caller flies them. */
  readonly own: (Moth | null)[] = Array.from({ length: OWN }, () => null);
  private readonly lamps: { x: number; y: number; z: number; r: number }[];
  private t = 0;

  constructor(lamps: { x: number; y: number; z: number; r: number }[]) {
    this.lamps = lamps;
    const c = tint('oatPale', 1.05);
    this.mesh = new THREE.InstancedMesh(
      mothGeometry(),
      new THREE.ShaderMaterial({
        side: THREE.DoubleSide,
        uniforms: { uTime: night.uTime, uPixel: night.uPixel, uFire: night.uFire, uMoonDir: night.uMoonDir, uAirDark: night.uAirDark, uAirMoon: night.uAirMoon, uPale: { value: new THREE.Vector3(...c) } },
        vertexShader: /* glsl */ `
attribute float aWing;
uniform float uTime;
uniform float uPixel;
uniform vec3 uPale;
varying vec3 vCol;
${AIR}
void main() {
  vec4 home = instanceMatrix * vec4(0.0, 0.0, 0.0, 1.0);
  float seed = fract(home.x * 0.0 + float(gl_InstanceID) * 0.6180339);
  float a = sin(uTime * (21.0 + 9.0 * seed) + seed * 40.0) * 0.95 + 0.25;
  vec3 q = position;
  float x = abs(q.x);
  float w = abs(aWing);
  q = mix(q, vec3(sign(q.x) * x * cos(a), q.y + x * sin(a), q.z), step(0.03, w));
  float dist = length(cameraPosition - home.xyz);
  float size = length(instanceMatrix[0].xyz);
  // The ones with something to tell are paler, and bigger specks.
  float news = step(${(RIVER + LAMPS - 0.5).toFixed(1)}, float(gl_InstanceID));
  // However far off, big enough to be a speck; and never flat against the lens.
  float k = max(1.0, dist * uPixel * (2.6 + 1.5 * news) / max(size, 1e-4)) * smoothstep(0.7, 2.6, dist);
  vec4 p = instanceMatrix * vec4(q * k, 1.0);
  vec3 f = uFire.xyz - p.xyz;
  vec3 warm = vec3(1.0, 0.5, 0.2) * uFire.w * 7.0 / (1.0 + dot(f, f) * 0.35);
  vCol = uPale * (mix(vec3(0.42, 0.46, 0.6), vec3(1.15, 1.1, 1.0), news) + warm) * (0.75 + 0.35 * sin(a));
  vCol = mix(throughAir(vCol, p.xyz, cameraPosition), vCol, 0.6 * news);
  gl_Position = projectionMatrix * viewMatrix * p;
}`,
        fragmentShader: `varying vec3 vCol; void main() { gl_FragColor = vec4(clamp(vCol, 0.0, 6.0), 1.0); }`,
      }),
      ALL,
    );
    this.mesh.frustumCulled = false;
    this.mesh.layers.set(GOLD_LAYER);
  }

  update(dt: number): void {
    this.t += dt;
    const t = this.t;
    const m = new THREE.Matrix4();
    const q = new THREE.Quaternion();
    const e = new THREE.Euler(0, 0, 0, 'YXZ');
    const p = new THREE.Vector3();
    const s = new THREE.Vector3();
    for (let i = 0; i < RIVER; i++) {
      // Down out of the hills, over the water, and in at the lit windows.
      const lane = hash(i * 3 + 1);
      const u = (hash(i) + t * (0.0055 + 0.003 * hash(i + 9))) % 1;
      const along = 0.04 + u * 0.42;
      const r = riverAt(along);
      const spread = 5 + 9 * (1 - u);
      const x = r.x + (lane - 0.5) * spread + Math.sin(t * 0.5 + i) * 1.2;
      const z = r.z + 6 + (hash(i * 5 + 2) - 0.5) * spread + Math.cos(t * 0.43 + i * 2) * 1.2;
      const y = landY(x, z) + 5 + 5.5 * Math.sin(u * 3.1) + (hash(i * 7 + 3) - 0.5) * 3 + Math.sin(t * 1.1 + i * 3) * 0.6;
      e.set(0.3, Math.PI / 2 + Math.sin(t * 0.7 + i) * 0.6, 0);
      m.compose(p.set(x, y, z), q.setFromEuler(e), s.setScalar(0.2 + 0.12 * hash(i + 4)));
      this.mesh.setMatrixAt(i, m);
    }
    for (let i = 0; i < LAMPS; i++) {
      const l = this.lamps[i % this.lamps.length] as (typeof this.lamps)[number];
      const w = t * (0.9 + hash(i) * 1.3) * (i % 2 ? 1 : -1) + hash(i + 3) * 6.28;
      const r = l.r * (0.55 + 0.6 * hash(i + 5) + 0.25 * Math.sin(t * 1.7 + i));
      const x = l.x + Math.cos(w) * r;
      const z = l.z + Math.sin(w * 1.13) * r;
      const y = l.y + Math.sin(w * 1.7 + i) * r * 0.45 + 0.35 * Math.sin(t * 2.3 + i * 5);
      e.set(-0.3, -w + (i % 2 ? 0 : Math.PI), 0.4 * Math.sin(w * 2));
      m.compose(p.set(x, y, z), q.setFromEuler(e), s.setScalar(0.075 + 0.045 * hash(i + 6)));
      this.mesh.setMatrixAt(RIVER + i, m);
    }
    this.own.forEach((o, i) => {
      if (o) m.compose(o.pos, q.setFromEuler(e.set(-0.25, o.yaw, 0.2 * Math.sin(t * 5 + i))), s.setScalar(o.size));
      else m.makeScale(0, 0, 0);
      this.mesh.setMatrixAt(RIVER + LAMPS + i, m);
    });
    this.mesh.instanceMatrix.needsUpdate = true;
  }
}
