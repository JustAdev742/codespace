// What a story leaves in the air behind it: a wisp of combed wool with a little light caught in it, that comes
// apart as you watch; and the light itself, which falls on whoever it goes by.

import * as THREE from 'three';
import { AIR, AIRS, night } from './paint.ts';
import { mixTint } from './palette.ts';
import { GOLD_LAYER } from './set.ts';

const V = THREE.Vector3;
/** So many places it has been, this far apart: ten metres of it at the most. */
const MOST = 72;
const EVERY = 0.15;
/** How long any of it hangs there. */
const LASTS = 2.6;

const VERT = /* glsl */ `
attribute vec3 aWay;
attribute vec2 aAge;
attribute float aSide;
uniform float uTime;
uniform float uPixel;
uniform vec3 uWind;
varying vec3 vAt;
varying vec3 vHere;
varying float vNear;
void main() {
  float old = aAge.x;
  vec3 p = position;
  // It rises a little, and spreads, and goes wherever the air is going.
  p += uWind * old * old * 0.9 + vec3(0.0, 0.16 * old, 0.0);
  p += vec3(sin(aAge.y * 1.9 + uTime * 0.9), cos(aAge.y * 1.4 + uTime * 0.7), cos(aAge.y * 1.7 - uTime * 0.8)) * 0.13 * old;
  vec3 v = cameraPosition - p;
  float dist = length(v);
  vec3 side = normalize(cross(aWay, v / dist) + vec3(0.0, 1e-4, 0.0));
  float wide = max(mix(0.05, 0.27, sqrt(old)), dist * uPixel * 3.0);
  p += side * aSide * wide;
  vAt = vec3(old, aAge.y, aSide);
  vHere = p;
  vNear = smoothstep(0.7, 2.2, dist);
  gl_Position = projectionMatrix * viewMatrix * vec4(p, 1.0);
}`;

const FRAG = /* glsl */ `
uniform vec3 uWarm;
uniform vec3 uPale;
uniform float uMuch;
uniform float uTime;
uniform float uDay;
varying vec3 vAt;
varying vec3 vHere;
varying float vNear;
${AIR}
float hair(float s, float at, float k, float thin) {
  float c = 0.52 * sin(at * (1.3 + 0.5 * k) + k * 2.4) * sin(at * 0.41 + k) ;
  return exp(-pow((s - c) / thin, 2.0));
}
void main() {
  float old = vAt.x;
  // Three or four hairs of it, going round each other, in a breath of down.
  float thin = 0.13 + 0.1 * old;
  float wisp = hair(vAt.z, vAt.y, 0.0, thin) + hair(vAt.z, vAt.y, 1.0, thin * 0.8) * 0.8 + hair(vAt.z, vAt.y, 2.0, thin * 0.7) * 0.7 + hair(vAt.z, vAt.y, 3.0, thin * 0.6) * 0.5;
  float down = pow(max(0.0, 1.0 - vAt.z * vAt.z), 2.0);
  // It has come apart here and there.
  float torn = smoothstep(-0.5 - 0.4 * (1.0 - old), 0.75, sin(vAt.y * 2.3 + 1.0) * sin(vAt.y * 0.77) + 0.55 - old * 0.7);
  float much = (wisp * 0.34 + down * 0.05) * pow(1.0 - old, 1.8) * smoothstep(0.0, 0.05, old) * torn * uMuch * vNear * (1.0 - vAt.z * vAt.z);
  vec3 c = mix(uWarm, uPale, smoothstep(0.0, 0.5, old));
  c = throughAir(c, vHere, cameraPosition);
  gl_FragColor = vec4(c * much, much * mix(0.24, 0.6, uDay));
}`;

const HALO_VERT = /* glsl */ `
uniform vec3 uAt;
uniform float uSize;
varying vec2 vAt;
void main() {
  vAt = position.xy;
  vec4 p = viewMatrix * vec4(uAt, 1.0);
  p.xy += position.xy * uSize;
  gl_Position = projectionMatrix * p;
}`;
const HALO_FRAG = /* glsl */ `
uniform vec3 uWarm;
uniform float uMuch;
varying vec2 vAt;
void main() {
  float r = length(vAt);
  float much = (exp(-r * r * 7.0) * 0.17 + exp(-r * r * 34.0) * 0.16) * smoothstep(1.0, 0.7, r) * uMuch;
  gl_FragColor = vec4(uWarm * much, much * 0.1);
}`;

export class Trail {
  readonly group = new THREE.Group();
  private readonly path: { p: THREE.Vector3; t: number; at: number }[] = [];
  private readonly spots = new THREE.BufferAttribute(new Float32Array(MOST * 6), 3);
  private readonly ways = new THREE.BufferAttribute(new Float32Array(MOST * 6), 3);
  private readonly ages = new THREE.BufferAttribute(new Float32Array(MOST * 4), 2);
  private readonly much = { value: 0 };
  private readonly at = { value: new V() };
  private readonly size = { value: 1 };
  private readonly line: THREE.Mesh;
  private gone = 0;

  constructor() {
    const g = new THREE.BufferGeometry();
    for (const [name, a] of [['position', this.spots], ['aWay', this.ways], ['aAge', this.ages]] as const) g.setAttribute(name, a.setUsage(THREE.DynamicDrawUsage));
    g.setAttribute('aSide', new THREE.Float32BufferAttribute(Array.from({ length: MOST * 2 }, (_, i) => (i & 1 ? 1 : -1)), 1));
    g.setIndex(Array.from({ length: MOST - 1 }, (_, i) => [i * 2, i * 2 + 1, i * 2 + 2, i * 2 + 2, i * 2 + 1, i * 2 + 3]).flat());
    const warm = { value: new V(...mixTint('goldPale', 'oatPale', 0.3, 1.25)) };
    // Whatever is drawn first shows through it, and it is brighter than that.
    const over = { transparent: true, depthWrite: false, side: THREE.DoubleSide, blending: THREE.CustomBlending, blendEquation: THREE.AddEquation, blendSrc: THREE.OneFactor, blendDst: THREE.OneMinusSrcAlphaFactor } as const;
    this.line = new THREE.Mesh(g, new THREE.ShaderMaterial({ ...over, vertexShader: VERT, fragmentShader: FRAG, uniforms: { ...AIRS, uTime: night.uTime, uPixel: night.uPixel, uWind: night.uWind, uDay: night.uDay, uWarm: warm, uPale: { value: new V(...mixTint('oatPale', 'indigoPale', 0.3, 0.75)) }, uMuch: this.much } }));
    const square = new THREE.BufferGeometry();
    square.setAttribute('position', new THREE.Float32BufferAttribute([-1, -1, 0, 1, -1, 0, 1, 1, 0, -1, 1, 0], 3));
    square.setIndex([0, 1, 2, 0, 2, 3]);
    const halo = new THREE.Mesh(square, new THREE.ShaderMaterial({ ...over, vertexShader: HALO_VERT, fragmentShader: HALO_FRAG, uniforms: { uAt: this.at, uSize: this.size, uWarm: warm, uMuch: this.much } }));
    for (const m of [this.line, halo]) {
      m.frustumCulled = false;
      m.layers.set(GOLD_LAYER);
      m.renderOrder = 6;
      this.group.add(m);
    }
    this.group.visible = false;
  }

  clear(): void {
    this.path.length = 0;
    this.gone = 0;
    this.much.value = 0;
    night.uMoth.value.w = 0;
    this.group.visible = false;
  }

  /** Where it has got to, and how much of it is there: nought, and it is only what it has left behind. `big` is how big the moth is. */
  update(dt: number, to: THREE.Vector3, there: number, big: number): void {
    const { path } = this;
    for (const q of path) q.t += dt;
    while (path.length && (path[path.length - 1] as { t: number }).t > LASTS) path.pop();
    const first = path[0];
    if (there > 0.05) {
      if (first && first.p.distanceTo(to) > 5) path.length = 0;
      const last = path[0];
      if (!last || last.p.distanceTo(to) > EVERY) {
        this.gone += last ? last.p.distanceTo(to) : 0;
        path.unshift({ p: to.clone(), t: 0, at: this.gone });
        if (path.length > MOST - 1) path.pop();
      }
    }
    // Anything soft that is let alone lies easier and easier: there are no corners left in it a moment later.
    const ease = Math.min(0.45, dt * 9);
    const mid = new V();
    for (let n = 0; n < 2; n++)
      for (let i = path.length - 2; i > 0; i--) {
        const [a, b, c] = [path[i - 1], path[i], path[i + 1]] as { p: THREE.Vector3 }[];
        if (a && b && c) b.p.lerp(mid.copy(a.p).add(c.p).multiplyScalar(0.5), ease);
      }
    this.at.value.copy(to);
    this.size.value = 0.95 * Math.max(0.6, big / 0.5);
    this.much.value = Math.max(there, path.length > 2 ? 0.02 : 0);
    // It flickers. So would you, with that on the tip of your tongue.
    const t = night.uTime.value;
    night.uMoth.value.set(to.x, to.y, to.z, there * (0.86 + 0.1 * Math.sin(t * 11) + 0.06 * Math.sin(t * 27.3)));
    this.group.visible = there > 0.02 || path.length > 2;
    if (!this.group.visible) return;
    const n = path.length;
    const way = new V();
    for (let i = 0; i < MOST; i++) {
      // The first of them is the moth, wherever it is this minute.
      const q = path[Math.min(n - 1, Math.max(0, i - 1))];
      const p = i === 0 || !q ? to : q.p;
      const a = path[Math.min(n - 1, i)]?.p ?? to;
      const b = i < 2 ? to : (path[Math.min(n - 1, i - 2)]?.p ?? to);
      way.copy(b).sub(a);
      if (way.lengthSq() < 1e-8) way.set(0, 0, 1);
      way.normalize();
      const old = i > n ? 1 : i === 0 || !q ? 0 : Math.max(q.t / LASTS, (i - 1) / (MOST - 2));
      const at = i === 0 || !q ? this.gone : q.at;
      for (const s of [0, 1]) {
        this.spots.setXYZ(i * 2 + s, p.x, p.y, p.z);
        this.ways.setXYZ(i * 2 + s, way.x, way.y, way.z);
        this.ages.setXY(i * 2 + s, Math.min(1, old), at);
      }
    }
    this.spots.needsUpdate = this.ways.needsUpdate = this.ages.needsUpdate = true;
  }
}
