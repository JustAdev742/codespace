// When some of what is said about somebody turns out not to be so, there is a great deal of thread that hasn't got anything
// to be. It comes down on whoever was standing underneath, and it lies about in the road until somebody sweeps up.

import * as THREE from 'three';
import { AIR, AIRS, night } from './paint.ts';
import { hash } from './noise.ts';
import { SATIN, her, type Embroidery } from './stitch.ts';

const SEGMENTS = 24;

const VERT = /* glsl */ `
attribute vec4 aFrom;
attribute vec4 aTone;
attribute vec3 aOut;
uniform float uNow;
uniform float uFloor;
uniform float uPixel;
uniform vec3 uWind;
centroid varying vec3 vCol;
centroid varying vec2 vAt;
varying float vLong;
${AIR}
${SATIN}
float own(float n) { return fract(sin(n * 91.7 + aTone.w * 437.3) * 4375.85); }
void main() {
  float age = uNow - aFrom.w;
  // Light enough to take its time about it, and no two of them alike.
  float pace = 1.35 + 1.1 * own(1.0);
  float high = max(0.02, aFrom.y - uFloor);
  float till = high / pace + 0.6;
  float a = min(age, till);
  float down = pace * (a - (1.0 - exp(-1.7 * a)) / 1.7);
  float lying = smoothstep(till - 0.42, till, age);
  vec3 at = aFrom.xyz + aOut * (1.0 - exp(-1.5 * a)) + uWind * 0.16 * a;
  float way = own(2.0) * 6.28;
  at.xz += vec2(sin(a * (1.1 + own(3.0)) + way), cos(a * (0.9 + own(4.0)) + way)) * 0.42 * smoothstep(0.0, 1.4, a);
  at.y = max(uFloor, aFrom.y - down);
  // Whatever it was wound round, it still thinks it is.
  float x = position.x;
  float len = 0.34 + 0.72 * own(5.0) * own(5.0);
  float turns = (2.6 + 5.6 * own(6.0)) * (own(7.0) > 0.5 ? 1.0 : -1.0);
  float fat = len * (0.1 + 0.12 * own(8.0));
  float spin = way + a * (own(9.0) - 0.5) * 3.4;
  float tip = (own(10.0) - 0.5) * 2.6 + a * (own(11.0) - 0.5) * 2.2;
  vec3 z = vec3(cos(spin) * cos(tip), sin(tip), sin(spin) * cos(tip));
  z = normalize(mix(z, vec3(cos(spin), 0.0, sin(spin)), lying));
  vec3 u = normalize(cross(z, vec3(0.03, 1.0, 0.02)));
  vec3 v = cross(u, z);
  float r = x * turns + way;
  float wide = 1.0 + 0.6 * sin(x * 5.0 + way);
  vec3 p = at + z * (x - 0.5) * len + u * cos(r) * fat * wide + v * sin(r) * fat * wide * (1.0 - 0.94 * lying);
  p.y = max(p.y, uFloor + 0.006 + 0.012 * own(12.0));
  vec3 tan = normalize(z * len + (-u * sin(r) + v * cos(r) * (1.0 - 0.94 * lying)) * fat * wide * turns);
  vec3 eye = cameraPosition - p;
  float dist = length(eye);
  eye /= dist;
  vec3 side = normalize(cross(tan, eye));
  vec3 n = normalize(cross(side, tan));
  float ends = smoothstep(0.0, 0.1, x) * smoothstep(1.0, 0.9, x);
  // Nor right up against the lens, where a bit of thread is a hosepipe.
  float w = max(0.012 + 0.009 * own(13.0), dist * uPixel * 1.6) * mix(0.3, 1.0, ends) * smoothstep(1.9, 4.4, dist);
  float s = position.y;
  p += side * s * w * 0.5;
  vCol = throughAir(satin(p, normalize(n + side * s * 0.95), tan, eye, aTone.rgb, 0.8), p, cameraPosition);
  vAt = vec2(x, s);
  vLong = len / w;
  gl_Position = age < 0.0 ? vec4(2.0, 2.0, 2.0, 1.0) : projectionMatrix * viewMatrix * vec4(p, 1.0);
}`;

const FRAG = /* glsl */ `
centroid varying vec3 vCol;
centroid varying vec2 vAt;
varying float vLong;
void main() {
  float turns = vAt.x * vLong * 0.34;
  float seen = 1.0 - smoothstep(0.25, 0.7, fwidth(turns));
  float ply = sin((turns + vAt.y * 0.7) * 6.28318) * seen;
  float round = 1.0 - min(1.0, vAt.y * vAt.y);
  gl_FragColor = vec4(clamp(vCol, 0.0, 14.0) * (0.2 + 0.94 * round) * (0.84 + 0.26 * ply), 1.0);
}`;

/** Where it was: the middle of it, how far across either way it went, and from how low to how high. */
export interface Was {
  x: number;
  z: number;
  /** Which way whoever had it on was facing. */
  yaw: number;
  wide: number;
  deep: number;
  low: number;
  high: number;
}

export class Snow {
  readonly mesh: THREE.Mesh<THREE.InstancedBufferGeometry, THREE.ShaderMaterial>;
  private readonly most: number;
  private readonly now = { value: 0 };
  private readonly floor = { value: 0 };
  private readonly at: Record<'aFrom' | 'aTone' | 'aOut', THREE.InstancedBufferAttribute>;

  constructor(most = 760) {
    this.most = most;
    const g = new THREE.InstancedBufferGeometry();
    const [p, idx]: [number[], number[]] = [[], []];
    for (let i = 0; i <= SEGMENTS; i++) for (const s of [-1, 0, 1]) p.push(i / SEGMENTS, s, 0);
    for (let i = 0; i < SEGMENTS; i++)
      for (let k = 0; k < 2; k++) {
        const a = i * 3 + k;
        idx.push(a, a + 1, a + 3, a + 1, a + 4, a + 3);
      }
    g.setAttribute('position', new THREE.Float32BufferAttribute(p, 3));
    g.setIndex(idx);
    const make = (n: number): THREE.InstancedBufferAttribute => new THREE.InstancedBufferAttribute(new Float32Array(most * n), n);
    this.at = { aFrom: make(4), aTone: make(4), aOut: make(3) };
    for (const [k, a] of Object.entries(this.at)) g.setAttribute(k, a);
    g.instanceCount = 0;
    this.mesh = new THREE.Mesh(g, new THREE.ShaderMaterial({ uniforms: { uNow: this.now, uFloor: this.floor, uPixel: night.uPixel, uWind: night.uWind, ...AIRS, ...her }, vertexShader: VERT, fragmentShader: FRAG, side: THREE.DoubleSide }));
    this.mesh.frustumCulled = false;
    this.mesh.visible = false;
  }

  clear(): void {
    this.mesh.visible = false;
    this.mesh.geometry.instanceCount = 0;
  }

  /** All of `e`, from wherever it was to wherever that is over. */
  fall(e: Embroidery | null, was: Was, floor: number, many = this.most, over = 2.6): void {
    const { aFrom, aTone, aOut } = this.at;
    const n = Math.min(many, this.most);
    const dye = e?.thread.geometry.getAttribute('iCol') as THREE.InstancedBufferAttribute | undefined;
    const [sin, cos] = [Math.sin(was.yaw), Math.cos(was.yaw)];
    const from = Math.round(this.now.value * 100) % 977;
    for (let i = 0; i < n; i++) {
      const k = i + from;
      const [a, b, c, d] = [hash(k + 0.3), hash(k + 41.7), hash(k + 97.1), hash(k + 153.9)] as [number, number, number, number];
      const side = (a - 0.5) * 2 * was.wide;
      const out = (b - 0.3) * 1.5 * was.deep;
      const y = was.low + (was.high - was.low) * c;
      aFrom.setXYZW(i, was.x + sin * out + cos * side, y, was.z + cos * out - sin * side, over * (0.15 + 0.85 * d) * (0.35 + 0.65 * (1 - c)));
      // It comes away outwards, and mostly towards whoever is looking.
      const f = 1.2 + 3.0 * hash(k + 207.3);
      const w = side * 0.35 + (hash(k + 251.3) - 0.5) * 3;
      aOut.setXYZ(i, sin * f + cos * w, 0, cos * f - sin * w);
      const j = dye && dye.count > 0 ? Math.floor(hash(k + 303.7) * dye.count) : -1;
      aTone.setXYZW(i, j < 0 ? 0.6 : dye!.getX(j), j < 0 ? 0.36 : dye!.getY(j), j < 0 ? 0.09 : dye!.getZ(j), hash(k + 351.1));
    }
    for (const x of [aFrom, aTone, aOut]) x.needsUpdate = true;
    this.floor.value = floor;
    this.now.value = 0;
    this.mesh.geometry.instanceCount = n;
    this.mesh.visible = n > 0;
  }

  update(dt: number): void {
    if (this.mesh.visible) this.now.value += dt;
  }
}
