// Loose thread: long strands that hang between people, shoot out along a blow, or trail off in the wind.
// Every strand on the field is drawn in one go.

import * as THREE from 'three';
import { AIR, night } from './paint.ts';
import { SATIN, her, type Rgb } from './stitch.ts';

const V = THREE.Vector3;
const MAX = 120;
const SEGMENTS = 18;

export interface Strand {
  a: THREE.Vector3;
  b: THREE.Vector3;
  /** Where the middle is pulled towards. */
  c: THREE.Vector3;
  width: number;
  color: Rgb;
  glow: number;
  /** How much of it is there: from `tail` to `head`, each 0 to 1. */
  tail: number;
  head: number;
  /** A bead of light somewhere along it. */
  pulse: number;
  /** 0 taut, 1 all over the place. */
  loose: number;
  /** Running stitch, if it is more than nought: over and under, this many metres at a time. */
  dash: number;
  seed: number;
  /** Called every frame. Return false to be rid of it. */
  live: (s: Strand, dt: number) => boolean;
}

const VERT = /* glsl */ `
attribute vec4 fA;
attribute vec4 fB;
attribute vec4 fC;
attribute vec4 fCol;
attribute vec4 fMore;
uniform float uTime;
uniform float uPixel;
uniform vec3 uWind;
uniform vec2 uClose;
centroid varying vec3 vCol;
centroid varying vec2 vAt;
varying float vLong;
varying vec2 vDash;
${AIR}
${SATIN}
void main() {
  float x = position.x;
  float s = position.y;
  float t = mix(fC.w, fB.w, x);
  float u = 1.0 - t;
  vec3 a = fA.xyz;
  vec3 b = fB.xyz;
  vec3 c = fC.xyz;
  vec3 p = a * u * u + c * 2.0 * u * t + b * t * t;
  vec3 tan = normalize((c - a) * u + (b - c) * t + vec3(0.0, 1e-4, 0.0));
  float len = length(c - a) + length(b - c);
  float hang = 4.0 * u * t;
  float seed = fMore.z;
  // It is only thread. It stirs.
  float stir = (0.012 + 0.16 * fMore.y) * hang * min(len, 4.0) * 0.5;
  vec3 wave = vec3(sin(t * 9.0 + uTime * 2.3 + seed * 30.0), cos(t * 7.0 + uTime * 1.9 + seed * 17.0), sin(t * 8.0 - uTime * 2.1 + seed * 9.0));
  p += wave * stir + uWind * 0.05 * hang * (0.4 + fMore.y);
  vec3 v = cameraPosition - p;
  float dist = length(v);
  v /= dist;
  vec3 side = normalize(cross(tan, v));
  vec3 n = normalize(cross(side, tan));
  float ends = smoothstep(0.0, 0.03, x) * smoothstep(1.0, 0.97, x);
  // Never thinner than can be seen, and never a hawser because it happens to pass close to whoever is looking.
  float w = max(min(fA.w, dist * 0.0107 / projectionMatrix[1][1]), dist * uPixel * 1.5) * mix(0.35, 1.0, ends);
  // One that comes past the lens on its way to somebody behind it stops short, or it is all anybody would see.
  w *= smoothstep(uClose.x, uClose.y, dist);
  p += side * s * w * 0.5;
  vec3 nn = normalize(n + side * s * 0.95);
  float bead = exp(-pow((t - fMore.x) * len / 0.42, 2.0));
  // It shines so as to be seen from across a field. Close by, it is only thread, and has no business glowing.
  float far = mix(0.16, 1.0, smoothstep(2.6, 9.0, dist));
  vCol = satin(p, nn, tan, v, fCol.rgb, 0.9) + fCol.rgb * fCol.a * far * (1.0 + 3.2 * bead);
  vCol = throughAir(vCol, p, cameraPosition);
  vAt = vec2(t, s);
  vLong = len / max(w, 1e-4);
  vDash = vec2(fMore.w > 0.0 ? t * len / fMore.w : 0.0, fMore.w / max(w, 1e-4));
  gl_Position = fB.w - fC.w < 0.002 ? vec4(2.0, 2.0, 2.0, 1.0) : projectionMatrix * viewMatrix * vec4(p, 1.0);
}`;

const FRAG = /* glsl */ `
centroid varying vec3 vCol;
centroid varying vec2 vAt;
varying float vLong;
varying vec2 vDash;
void main() {
  if (vDash.y > 0.0) {
    float q = fract(vDash.x);
    float end = 0.5 - min(q, 0.66 - q) * vDash.y;
    if (end > 0.0 && end * end + 0.25 * vAt.y * vAt.y > 0.25) discard;
  }
  float turns = vAt.x * vLong * 0.34;
  float seen = 1.0 - smoothstep(0.25, 0.7, fwidth(turns));
  float ply = sin((turns + vAt.y * 0.7) * 6.28318) * seen;
  float round = 1.0 - min(1.0, vAt.y * vAt.y);
  gl_FragColor = vec4(clamp(vCol, 0.0, 14.0) * (0.42 + 0.58 * round) * (0.84 + 0.26 * ply), 1.0);
}`;

export class Floss {
  readonly mesh: THREE.Mesh<THREE.InstancedBufferGeometry, THREE.ShaderMaterial>;
  readonly strands: Strand[] = [];
  /** Nearer than the first of these there is no thread, and further than the second there is all of it. */
  readonly near = { value: new THREE.Vector2(1.7, 4.4) };
  private readonly at: Record<'fA' | 'fB' | 'fC' | 'fCol' | 'fMore', THREE.InstancedBufferAttribute>;
  private made = 0;

  constructor() {
    const g = new THREE.InstancedBufferGeometry();
    const p: number[] = [];
    const idx: number[] = [];
    for (let i = 0; i <= SEGMENTS; i++) for (const s of [-1, 0, 1]) p.push(i / SEGMENTS, s, 0);
    for (let i = 0; i < SEGMENTS; i++)
      for (let k = 0; k < 2; k++) {
        const a = i * 3 + k;
        idx.push(a, a + 1, a + 3, a + 1, a + 4, a + 3);
      }
    g.setAttribute('position', new THREE.Float32BufferAttribute(p, 3));
    g.setIndex(idx);
    const make = (): THREE.InstancedBufferAttribute => new THREE.InstancedBufferAttribute(new Float32Array(MAX * 4), 4).setUsage(THREE.DynamicDrawUsage) as THREE.InstancedBufferAttribute;
    this.at = { fA: make(), fB: make(), fC: make(), fCol: make(), fMore: make() };
    for (const [k, a] of Object.entries(this.at)) g.setAttribute(k, a);
    this.mesh = new THREE.Mesh(
      g,
      new THREE.ShaderMaterial({
        uniforms: { uClose: this.near, uTime: night.uTime, uPixel: night.uPixel, uWind: night.uWind, uFire: night.uFire, uMoonDir: night.uMoonDir, uAirDark: night.uAirDark, uAirMoon: night.uAirMoon, ...her },
        vertexShader: VERT,
        fragmentShader: FRAG,
        side: THREE.DoubleSide,
      }),
    );
    this.mesh.frustumCulled = false;
  }

  add(o: Partial<Strand> & Pick<Strand, 'live'>): Strand {
    const s: Strand = { a: new V(), b: new V(), c: new V(), width: 0.014, color: [1, 0.7, 0.25], glow: 0.5, tail: 0, head: 1, pulse: -9, loose: 0, dash: 0, seed: (this.made++ * 0.618) % 1, ...o };
    this.strands.push(s);
    if (this.strands.length > MAX) this.strands.shift();
    return s;
  }

  update(dt: number): void {
    let n = 0;
    const keep: Strand[] = [];
    for (const s of this.strands) {
      if (!s.live(s, dt)) continue;
      keep.push(s);
      this.at.fA.setXYZW(n, s.a.x, s.a.y, s.a.z, s.width);
      this.at.fB.setXYZW(n, s.b.x, s.b.y, s.b.z, Math.min(1, s.head));
      this.at.fC.setXYZW(n, s.c.x, s.c.y, s.c.z, Math.max(0, s.tail));
      this.at.fCol.setXYZW(n, s.color[0], s.color[1], s.color[2], s.glow);
      this.at.fMore.setXYZW(n, s.pulse, s.loose, s.seed, s.dash);
      n++;
    }
    this.strands.length = 0;
    this.strands.push(...keep);
    for (const a of Object.values(this.at)) a.needsUpdate = true;
    this.mesh.geometry.instanceCount = n;
    this.mesh.visible = n > 0;
  }

  clear(): void {
    this.strands.length = 0;
  }
}
