// Painted fire. It is cut and replaced twelve times a second, the way it would be on a real set, so
// that nobody could take it for the fire people only say they see.

import * as THREE from 'three';
import { hash } from './noise.ts';
import { night } from './paint.ts';
import { LAYER } from './textures.ts';

export interface Tongue {
  x: number;
  y: number;
  z: number;
  /** Width and height in metres. */
  w: number;
  h: number;
  heat?: number;
}

const NOISE = /* glsl */ `
precision highp sampler2DArray;
uniform sampler2DArray uStuff;
float brush(vec2 p) { return texture(uStuff, vec3(p, ${LAYER.brush.toFixed(1)})).z; }
// Felt with the hairs smoothed off it: broad shapes with clean edges, as if cut out with scissors.
float lick(vec2 p) { return (textureLod(uStuff, vec3(p, ${LAYER.felt.toFixed(1)}), 3.0).z - 0.5) * 1.5 + 0.5; }
`;

/** Several flames in one draw. */
export class Flames {
  readonly mesh: THREE.Mesh<THREE.InstancedBufferGeometry, THREE.ShaderMaterial>;
  /** The same shapes again, only to say how far away they are, so that the lens focuses on the fire and not on the sky behind it. */
  readonly solid: THREE.Mesh<THREE.InstancedBufferGeometry, THREE.ShaderMaterial>;
  /** 0 out, 1 burning well. */
  readonly level = { value: 1 };
  private readonly at: THREE.InstancedBufferAttribute;
  private readonly size: THREE.InstancedBufferAttribute;

  constructor(max: number) {
    const g = new THREE.InstancedBufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute([-1, 0, 0, 1, 0, 0, 1, 1, 0, -1, 1, 0], 3));
    g.setIndex([0, 1, 2, 0, 2, 3]);
    this.at = new THREE.InstancedBufferAttribute(new Float32Array(max * 4), 4);
    this.size = new THREE.InstancedBufferAttribute(new Float32Array(max * 4), 4);
    this.at.setUsage(THREE.DynamicDrawUsage);
    this.size.setUsage(THREE.DynamicDrawUsage);
    g.setAttribute('aAt', this.at);
    g.setAttribute('aSize', this.size);
    g.instanceCount = 0;
    this.mesh = new THREE.Mesh(
      g,
      new THREE.ShaderMaterial({
        transparent: true,
        depthWrite: false,
        blending: THREE.CustomBlending,
        blendSrc: THREE.OneFactor,
        blendDst: THREE.OneMinusSrcAlphaFactor,
        uniforms: { uStuff: night.uStuff, uTime: night.uTime, uWind: night.uWind, uLevel: this.level, uDrain: night.uDrain },
        vertexShader: /* glsl */ `
attribute vec4 aAt;
attribute vec4 aSize;
uniform vec3 uWind;
uniform float uTime;
uniform float uLevel;
varying vec2 vUv;
varying vec3 vSeed;
void main() {
  vUv = position.xy;
  vSeed = vec3(aAt.w, aSize.z, aSize.w);
  vec3 c = aAt.xyz;
  vec3 look = normalize(vec3(cameraPosition.x - c.x, 0.0, cameraPosition.z - c.z));
  vec3 side = vec3(look.z, 0.0, -look.x);
  float h = aSize.y * (0.25 + 0.75 * uLevel) * 1.42;
  // Each one is a little taller or shorter every time it is cut.
  float beat = floor(uTime * 12.0 + aAt.w * 7.0);
  h *= 0.9 + 0.13 * sin(beat * 0.83 + aAt.w * 11.0) + 0.07 * sin(beat * 2.1 + aAt.w * 5.0);
  vec3 p = c + side * position.x * aSize.x + vec3(0.0, position.y * h, 0.0);
  float bend = position.y * position.y;
  p += uWind * bend * h * 0.34;
  gl_Position = projectionMatrix * viewMatrix * vec4(p, 1.0);
}`,
        fragmentShader: /* glsl */ `
${NOISE}
uniform float uTime;
uniform float uLevel;
uniform float uDrain;
varying vec2 vUv;
varying vec3 vSeed;
void main() {
  float beat = floor(uTime * 12.0 + vSeed.x * 7.0);
  float t = beat / 12.0;
  float y = vUv.y;
  vec2 q = vec2(vUv.x * 0.16 + vSeed.x * 3.17, y * 0.3 - t * 0.62 - vSeed.x);
  float n = lick(q) * 0.7 + lick(q * 2.1 + 0.4) * 0.3;
  float sway = (lick(vec2(vSeed.x + t * 0.21, y * 0.12 - t * 0.4)) - 0.5) * 1.15 * y;
  float x = abs(vUv.x + sway);
  // Fat at the hip, and leaner all the way up, so that every tip is a point.
  float shape = (0.9 - 1.5 * pow(y, 1.45)) * smoothstep(-0.06, 0.14, y) + 0.02;
  float tear = (n - 0.5) * (0.45 + 0.55 * y);
  float comb = lick(vec2(vUv.x * 0.42 + vSeed.x * 1.31, y * 0.1 - t * 0.33 + vSeed.x));
  tear += (comb - 0.5) * 1.5 * pow(y, 1.3);
  float d = shape + tear - x - (1.0 - uLevel) * 0.5 - 0.7 * smoothstep(0.86, 1.0, y);
  float a0 = smoothstep(0.0, 0.05, d);
  if (a0 < 0.004) discard;
#ifdef ONLY_DEPTH
  if (a0 * smoothstep(0.0, 0.1, y) < 0.5) discard;
  gl_FragColor = vec4(0.0);
  return;
#endif
  float a1 = smoothstep(0.17, 0.21, d + (n - 0.5) * 0.16);
  float a2 = smoothstep(0.4, 0.44, d + (n - 0.5) * 0.24 - y * 0.12);
  float a3 = smoothstep(0.64, 0.69, d + (n - 0.5) * 0.26 - y * 0.3);
  float paint = 0.7 + 0.55 * brush(vec2(vUv.x * 0.3 + vSeed.x, y * 0.5 - t * 0.4));
  vec3 c = vec3(0.5, 0.035, 0.016) * 0.9;
  c = mix(c, vec3(1.0, 0.13, 0.022) * 1.15, a1);
  c = mix(c, vec3(1.0, 0.36, 0.05) * 1.75, a2);
  c = mix(c, vec3(1.0, 0.72, 0.25) * 2.5, a3);
  c *= paint * vSeed.y;
  c = mix(c, vec3(dot(c, vec3(0.3, 0.55, 0.15))), uDrain);
  float foot = smoothstep(0.0, 0.1, y);
  float a = a0 * mix(0.72, 1.0, a1) * foot;
  gl_FragColor = vec4(c * a, a * 0.94);
}`,
      }),
    );
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 4;
    const only = this.mesh.material.clone();
    only.uniforms = this.mesh.material.uniforms;
    only.defines = { ONLY_DEPTH: '' };
    only.colorWrite = false;
    only.depthWrite = true;
    this.solid = new THREE.Mesh(g, only);
    this.solid.frustumCulled = false;
    this.solid.renderOrder = 4.5;
  }

  set(list: readonly Tongue[]): void {
    const n = Math.min(list.length, this.at.count);
    for (let i = 0; i < n; i++) {
      const f = list[i] as Tongue;
      this.at.setXYZW(i, f.x, f.y, f.z, hash(i * 7 + 3) * 9);
      this.size.setXYZW(i, f.w, f.h, f.heat ?? 1, 0);
    }
    this.mesh.geometry.instanceCount = n;
    this.at.needsUpdate = true;
    this.size.needsUpdate = true;
  }
}

export interface MoteLook {
  count: number;
  /** Seconds each one lives, and how fast it climbs. */
  life: number;
  rise: number;
  spread: number;
  size: number;
  color: THREE.Color;
  /** Bigger and darker: smoke. */
  smoke?: boolean;
}

/** Embers and smoke. Each is a scrap of wool on a wire. */
export function motes(o: MoteLook, at: THREE.Vector3): THREE.Mesh<THREE.InstancedBufferGeometry, THREE.ShaderMaterial> {
  const g = new THREE.InstancedBufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute([-1, -1, 0, 1, -1, 0, 1, 1, 0, -1, 1, 0], 3));
  g.setIndex([0, 1, 2, 0, 2, 3]);
  const seed = new Float32Array(o.count * 4);
  for (let i = 0; i < seed.length; i++) seed[i] = hash(i * 13 + o.count);
  g.setAttribute('aSeed', new THREE.InstancedBufferAttribute(seed, 4));
  g.instanceCount = o.count;
  const m = new THREE.Mesh(
    g,
    new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      blending: THREE.CustomBlending,
      blendSrc: THREE.OneFactor,
      blendDst: THREE.OneMinusSrcAlphaFactor,
      uniforms: {
        uStuff: night.uStuff,
        uTime: night.uTime,
        uWind: night.uWind,
        uAt: { value: at },
        uLevel: { value: 1 },
        uLook: { value: new THREE.Vector4(o.life, o.rise, o.spread, o.size) },
        uColor: { value: o.color },
        uDrain: night.uDrain,
      },
      vertexShader: /* glsl */ `
attribute vec4 aSeed;
uniform vec3 uAt;
uniform vec4 uLook;
uniform vec3 uWind;
uniform float uTime;
uniform float uLevel;
varying vec2 vUv;
varying float vAge;
varying float vSeed;
void main() {
  float beat = floor(uTime * 24.0) / 24.0;
  float age = fract(beat / uLook.x + aSeed.x);
  float round = floor(beat / uLook.x + aSeed.x);
  float a = (aSeed.y + round * 0.37) * 6.283;
  float wide = uLook.z * sqrt(aSeed.z);
  vec3 p = uAt + vec3(cos(a) * wide, age * uLook.x * uLook.y * (0.6 + 0.8 * aSeed.w), sin(a) * wide);
  p.x += sin(beat * 2.1 + aSeed.y * 40.0) * 0.32 * age;
  p.z += cos(beat * 1.7 + aSeed.z * 40.0) * 0.32 * age;
  p += uWind * age * age * uLook.x * 1.25;
  ${o.smoke ? 'float s = uLook.w * (0.35 + 1.5 * age);' : 'float s = uLook.w * (1.0 - age * 0.75);'}
  s *= step(aSeed.w, uLevel + 0.02);
  float turn = aSeed.w * 6.28 + beat * (aSeed.x - 0.5) * 3.0;
  vec2 r = mat2(cos(turn), -sin(turn), sin(turn), cos(turn)) * position.xy;
  vec4 v = viewMatrix * vec4(p, 1.0);
  v.xy += r * s;
  vUv = position.xy;
  vAge = age;
  vSeed = aSeed.w;
  gl_Position = projectionMatrix * v;
}`,
      fragmentShader: /* glsl */ `
${NOISE}
uniform vec3 uColor;
uniform float uDrain;
varying vec2 vUv;
varying float vAge;
varying float vSeed;
void main() {
  float r = length(vUv);
  ${
    o.smoke
      ? `float n = lick(vUv * 0.16 + vSeed * 5.0) * 0.6 + brush(vUv * 0.2 + vSeed * 3.0) * 0.4;
  float a = smoothstep(0.95, 0.2, r + (n - 0.5) * 0.9) * smoothstep(0.0, 0.12, vAge) * (1.0 - vAge) * 0.26;
  vec3 c = mix(uColor * vec3(3.2, 1.35, 0.62), uColor, smoothstep(0.0, 0.3, vAge)) * (0.7 + 0.6 * n);
  gl_FragColor = vec4(c * a, a);`
      : `float n = lick(vUv * 0.12 + vSeed * 5.0);
  float a = smoothstep(0.9, 0.55, r + (n - 0.5) * 0.7);
  vec3 c = uColor * (1.0 - vAge) * (1.0 - vAge);
  c = mix(c, vec3(dot(c, vec3(0.3, 0.55, 0.15))), uDrain);
  gl_FragColor = vec4(c * a, a * (1.0 - vAge));`
  }
}`,
    }),
  );
  m.frustumCulled = false;
  m.renderOrder = o.smoke ? 3 : 5;
  return m;
}

/** Tongues for a fire of about this radius and height. */
export function pile(x: number, y: number, z: number, r: number, h: number, n: number, seed = 0): Tongue[] {
  return Array.from({ length: n }, (_, i) => {
    const a = i * 2.4 + seed;
    const d = r * Math.sqrt(i / n) * 0.86;
    const tall = h * (1 - (d / r) * 0.55) * (0.72 + 0.4 * hash(i + seed * 13 + 5));
    return { x: x + Math.cos(a) * d, y: y + 0.02 + 0.1 * hash(i + 71), z: z + Math.sin(a) * d, w: tall * (0.3 + 0.14 * hash(i + 31)), h: tall, heat: 0.75 + 0.35 * hash(i + 17) };
  });
}
