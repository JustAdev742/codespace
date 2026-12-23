// The Tongue is really there, so what it leaves in the air is paint: one dry stroke of a wide brush.

import * as THREE from 'three';
import { AIR, night } from './paint.ts';
import { tint } from './palette.ts';
import { GOLD_LAYER } from './set.ts';
import { SATIN, her } from './stitch.ts';

const N = 26;
const LIFE = 0.17;

export class Stroke {
  readonly mesh: THREE.Mesh<THREE.BufferGeometry, THREE.ShaderMaterial>;
  private readonly past: { a: THREE.Vector3; b: THREE.Vector3; t: number }[] = [];
  private readonly pos = new THREE.BufferAttribute(new Float32Array(N * 6), 3).setUsage(THREE.DynamicDrawUsage);
  private readonly at = new THREE.BufferAttribute(new Float32Array(N * 6), 3).setUsage(THREE.DynamicDrawUsage);
  private long = 0;
  private t = 0;

  constructor() {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', this.pos);
    g.setAttribute('aAt', this.at);
    const idx: number[] = [];
    for (let i = 0; i < N - 1; i++) idx.push(i * 2, i * 2 + 1, i * 2 + 2, i * 2 + 1, i * 2 + 3, i * 2 + 2);
    g.setIndex(idx);
    const pale = tint('oatPale', 0.95);
    const iron = tint('ironWorn', 0.8);
    this.mesh = new THREE.Mesh(
      g,
      new THREE.ShaderMaterial({
        side: THREE.DoubleSide,
        uniforms: { uStuff: night.uStuff, uFire: night.uFire, uMoonDir: night.uMoonDir, uAirDark: night.uAirDark, uAirMoon: night.uAirMoon, uPale: { value: new THREE.Vector3(...pale) }, uIron: { value: new THREE.Vector3(...iron) }, uSeed: { value: 0 }, ...her },
        vertexShader: /* glsl */ `
attribute vec3 aAt;
varying vec3 vAt;
varying vec3 vLit;
${AIR}
${SATIN}
void main() {
  vAt = aAt;
  vec3 v = normalize(cameraPosition - position);
  vLit = satin(position, v, vec3(0.0, 1.0, 0.0), v, vec3(1.0), 0.0) + 0.12;
  gl_Position = projectionMatrix * viewMatrix * vec4(position, 1.0);
}`,
        fragmentShader: /* glsl */ `
precision highp sampler2DArray;
uniform sampler2DArray uStuff;
uniform vec3 uPale;
uniform vec3 uIron;
uniform float uSeed;
varying vec3 vAt;
varying vec3 vLit;
void main() {
  // x runs back along the stroke, y across it, z is how long ago the brush was here.
  float hair = texture(uStuff, vec3(vAt.x * 0.22 + uSeed, vAt.y * 1.6 + uSeed * 3.0, 3.0)).z;
  float blot = texture(uStuff, vec3(vAt.x * 0.4 + uSeed, vAt.y * 0.4, 7.0)).z;
  float across = 1.0 - abs(vAt.y * 2.0 - 1.0);
  float wet = (1.0 - vAt.z) * 1.35 - 0.12;
  if (hair * 0.62 + blot * 0.38 > wet * smoothstep(0.0, 0.32, across) * 1.05) discard;
  vec3 c = mix(uIron, uPale, smoothstep(0.35, 0.95, vAt.y + (hair - 0.5) * 0.6));
  gl_FragColor = vec4(c * vLit * (0.75 + 0.5 * hair), 1.0);
}`,
      }),
    );
    this.mesh.frustumCulled = false;
    this.mesh.visible = false;
    this.mesh.layers.set(GOLD_LAYER);
  }

  /** `on` while the Tongue is being swung; `a` and `b` are the near and far ends of the brush. */
  update(dt: number, on: boolean, a: THREE.Vector3, b: THREE.Vector3): void {
    this.t += dt;
    if (on) {
      const last = this.past[0];
      if (!last) {
        this.long = 0;
        this.mesh.material.uniforms.uSeed!.value = (this.t * 7.3) % 1;
      } else this.long += last.b.distanceTo(b);
      if (!last || last.b.distanceTo(b) > 0.02) this.past.unshift({ a: a.clone(), b: b.clone(), t: this.t });
    }
    while (this.past.length > 0 && this.t - (this.past.at(-1) as { t: number }).t > LIFE) this.past.pop();
    const n = this.past.length;
    let left = 0;
    for (let i = 1; i < n; i++) left += (this.past[i - 1] as { b: THREE.Vector3 }).b.distanceTo((this.past[i] as { b: THREE.Vector3 }).b);
    // The brush has been lifted: what there is of it goes dry all over, and not from one end until there is a crumb.
    const dry = on ? 0 : Math.min(1, Math.max(0, 1 - left / 1.1));
    this.mesh.visible = n > 2 && dry < 0.8;
    if (!this.mesh.visible) return;
    // Through the points it was at, smoothly, however few there were.
    const get = (i: number): (typeof this.past)[number] => this.past[Math.max(0, Math.min(n - 1, i))] as (typeof this.past)[number];
    const p = new THREE.Vector3();
    const curve = (u: number, k: 'a' | 'b'): THREE.Vector3 => {
      const f = u * (n - 1);
      const i = Math.floor(f);
      const t = f - i;
      const [q0, q1, q2, q3] = [get(i - 1)[k], get(i)[k], get(i + 1)[k], get(i + 2)[k]];
      const c = (x0: number, x1: number, x2: number, x3: number): number => 0.5 * (2 * x1 + (x2 - x0) * t + (2 * x0 - 5 * x1 + 4 * x2 - x3) * t * t + (3 * x1 - x0 - 3 * x2 + x3) * t * t * t);
      return p.set(c(q0.x, q1.x, q2.x, q3.x), c(q0.y, q1.y, q2.y, q3.y), c(q0.z, q1.z, q2.z, q3.z));
    };
    for (let i = 0; i < N; i++) {
      const u = i / (N - 1);
      const f = u * (n - 1);
      const j = Math.floor(f);
      const age = (this.t - (get(j).t + (get(j + 1).t - get(j).t) * (f - j))) / LIFE;
      const a1 = curve(u, 'a').clone();
      const b1 = curve(u, 'b').clone();
      this.pos.setXYZ(i * 2, a1.x, a1.y, a1.z);
      this.pos.setXYZ(i * 2 + 1, b1.x, b1.y, b1.z);
      const x = this.long - u * 2.4;
      const z = Math.max(0, Math.min(1, Math.max(age, u * 0.72, dry)));
      this.at.setXYZ(i * 2, x, 0, z);
      this.at.setXYZ(i * 2 + 1, x, 1, z);
    }
    this.pos.needsUpdate = true;
    this.at.needsUpdate = true;
  }

  clear(): void {
    this.past.length = 0;
    this.mesh.visible = false;
  }
}
