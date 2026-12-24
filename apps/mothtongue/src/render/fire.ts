// Painted fire: carded wool, teased out to points and dyed from the foot upwards. It is pulled off and
// replaced twelve times a second, the way it would be on a real set. It has no outline anywhere, so that
// nobody could take it for the fire people only say they see, which has one all the way round.

import * as THREE from 'three';
import { hash } from './noise.ts';
import { PARTED, night } from './paint.ts';
import { LAYER } from './textures.ts';

export interface Tongue {
  x: number;
  y: number;
  z: number;
  /** Width and height in metres. */
  w: number;
  h: number;
  heat?: number;
  /** Which one it is, wherever it comes in the queue. */
  seed: number;
}

export const NOISE = /* glsl */ `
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

  /** `near` is as close as anybody can get to one before they are looking through it. */
  constructor(max: number, near = 2) {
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
        uniforms: { uStuff: night.uStuff, uTime: night.uTime, uWind: night.uWind, uLevel: this.level, uDrain: night.uDrain, uSeen: night.uSeen },
        vertexShader: /* glsl */ `
attribute vec4 aAt;
attribute vec4 aSize;
uniform vec3 uWind;
uniform float uTime;
uniform float uLevel;
varying vec2 vUv;
varying vec3 vSeed;
varying vec3 vSpot;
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
  vSpot = p;
  gl_Position = projectionMatrix * viewMatrix * vec4(p, 1.0);
}`,
        fragmentShader: /* glsl */ `
${NOISE}
uniform float uTime;
uniform float uLevel;
uniform float uDrain;
uniform vec4 uSeen;
varying vec2 vUv;
varying vec3 vSeed;
varying vec3 vSpot;
${PARTED}
void main() {
  float beat = floor(uTime * 12.0 + vSeed.x * 7.0);
  float t = beat / 12.0;
  float y = vUv.y;
  float sway = (lick(vec2(vSeed.x + t * 0.21, y * 0.12 - t * 0.4)) - 0.5) * 1.2 * y;
  float x = vUv.x + sway;
  // Fat at the hip, and leaner all the way up.
  float wide = max(0.012, (0.84 - 0.86 * pow(y, 1.25)) * smoothstep(-0.12, 0.2, y));
  float k = x / wide;
  // Every hair of it runs from the foot to the point. There are fewer of them at the point, and they are no thinner.
  float comb = x / max(wide, 0.3);
  float hair = brush(vec2(y * 0.3 - t * 0.55, comb * 0.17 + vSeed.x * 3.1));
  float lock = lick(vec2(comb * 0.1 + vSeed.x * 1.7, y * 0.24 - t * 0.62));
  float edge = 1.0 - abs(k) + (hair - 0.5) * (0.35 + 1.5 * y) + (lock - 0.5) * (0.5 + 1.1 * y);
  // Up near the top it comes away in wisps.
  edge -= smoothstep(0.45, 1.0, y) * (0.35 + 1.1 * (1.0 - lick(vec2(x * 0.5 + vSeed.x, y * 0.5 - t * 1.05))));
  edge -= (1.0 - uLevel) * 0.8;
  float a = smoothstep(0.0, 0.34 + 0.3 * y, edge) * smoothstep(1.0, 0.86, y) * smoothstep(0.0, 0.2, y);
  // Nobody ever has to look for her behind a fire.
  a *= parted(vSpot, 1.15, ${near.toFixed(2)}, ${(near * 2.1).toFixed(2)});
  if (a < 0.006) discard;
#ifdef ONLY_DEPTH
  if (a < 0.55) discard;
  gl_FragColor = vec4(0.0);
  return;
#endif
  // Hottest a little way up, where the wood stops being wood.
  float heat = (1.0 - max(0.0, y - 0.16) * 1.28 - max(0.0, 0.16 - y) * 1.9 - 0.42 * k * k + (hair - 0.5) * 1.25 + (lock - 0.5) * 0.85) * (0.7 + 0.3 * vSeed.y);
  vec3 c = mix(vec3(0.075, 0.03, 0.035), vec3(0.42, 0.035, 0.014), smoothstep(-0.12, 0.14, heat));
  c = mix(c, vec3(1.0, 0.145, 0.018) * 1.05, smoothstep(0.1, 0.36, heat));
  c = mix(c, vec3(1.0, 0.33, 0.045) * 1.4, smoothstep(0.36, 0.7, heat));
  c = mix(c, vec3(1.0, 0.62, 0.17) * 2.0, smoothstep(0.72, 1.15, heat));
  c *= 0.62 + 0.7 * hair;
  c = mix(c, vec3(dot(c, vec3(0.3, 0.55, 0.15))), uDrain);
  gl_FragColor = vec4(c * a, a * 0.95);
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

  /** Laid down from the back to the front, wherever the front is tonight. */
  set(list: Tongue[], eye: THREE.Vector3): void {
    const far = (f: Tongue): number => (f.x - eye.x) ** 2 + (f.z - eye.z) ** 2;
    list.sort((a, b) => far(b) - far(a));
    const n = Math.min(list.length, this.at.count);
    for (let i = 0; i < n; i++) {
      const f = list[i] as Tongue;
      this.at.setXYZW(i, f.x, f.y, f.z, f.seed * 9);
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
  ${o.smoke ? 'float turn = aSeed.w * 6.28 + beat * (aSeed.x - 0.5) * 3.0;' : 'float turn = sin(beat * 3.1 + aSeed.y * 40.0) * 0.7;'}
  vec2 r = mat2(cos(turn), -sin(turn), sin(turn), cos(turn)) * (position.xy${o.smoke ? '' : ' * vec2(0.42, 1.0 + 1.6 * aSeed.z)'});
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
  float a = smoothstep(0.95, 0.2, r + (n - 0.5) * 0.9) * smoothstep(0.0, 0.12, vAge) * (1.0 - vAge) * 0.34;
  // Red underneath, from the fire; blue on top, from the moon.
  vec3 c = mix(uColor * vec3(5.0, 1.7, 0.7), uColor, smoothstep(0.0, 0.34, vAge)) * (0.55 + 0.9 * n);
  gl_FragColor = vec4(c * a, a);`
      : `float a = smoothstep(1.0, 0.45, r);
  vec3 c = mix(uColor, uColor * vec3(0.5, 0.1, 0.05), smoothstep(0.15, 0.8, vAge)) * (1.0 - vAge);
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
    return { x: x + Math.cos(a) * d, y: y + 0.02 + 0.1 * hash(i + 71), z: z + Math.sin(a) * d, w: tall * (0.3 + 0.14 * hash(i + 31)), h: tall, heat: 0.75 + 0.35 * hash(i + 17), seed: hash(i * 7 + 3 + seed * 31) };
  });
}

/** The big one: a few great tongues out of the middle of the wood, and shorter ones all round, shouldering in. */
export function bonfire(): Tongue[] {
  const list: Tongue[] = [];
  const ring = (n: number, r: number, h: number, w: number, y: number, turn: number): void => {
    for (let i = 0; i < n; i++) {
      const k = list.length;
      const a = (i / n) * Math.PI * 2 + turn + (hash(k + 3) - 0.5) * 0.7;
      const tall = h * (0.8 + 0.4 * hash(k * 5 + 1));
      list.push({ x: Math.cos(a) * r, y, z: Math.sin(a) * r, w: w * (0.85 + 0.3 * hash(k * 5 + 2)), h: tall, heat: 0.8 + 0.4 * hash(k + 17), seed: hash(k * 7 + 3) });
    }
  };
  ring(4, 0.18, 3.0, 0.98, 0.2, 0.4);
  ring(6, 0.44, 2.05, 0.74, 0.18, 1.1);
  ring(6, 0.64, 1.1, 0.46, 0.16, 0.2);
  return list;
}

/** A bed of coals: black and grey where it has gone cold, and breathing where it hasn't. */
export function coals(r: number): THREE.Mesh<THREE.CircleGeometry, THREE.ShaderMaterial> {
  const m = new THREE.Mesh(
    new THREE.CircleGeometry(r, 40).rotateX(-Math.PI / 2),
    new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      uniforms: { uStuff: night.uStuff, uTime: night.uTime, uDrain: night.uDrain, uSize: { value: r } },
      vertexShader: 'varying vec2 vAt; void main() { vAt = position.xz; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
      fragmentShader: /* glsl */ `
${NOISE}
uniform float uTime;
uniform float uDrain;
uniform float uSize;
varying vec2 vAt;
void main() {
  float r = length(vAt) / uSize;
  float lump = texture(uStuff, vec3(vAt * 0.55, ${LAYER.stone.toFixed(1)})).z;
  float n = lick(vAt * 0.7 + 0.3);
  float a = smoothstep(1.0, 0.72, r + (n - 0.5) * 0.5);
  float breath = 0.75 + 0.25 * sin(uTime * 2.3 + n * 14.0);
  float hot = smoothstep(0.62, 0.3, lump + (n - 0.5) * 0.5) * smoothstep(1.02, 0.35, r) * breath;
  vec3 c = mix(vec3(0.03, 0.022, 0.02), vec3(0.16, 0.13, 0.12), smoothstep(0.55, 0.75, lump) * smoothstep(0.4, 0.9, r));
  c += vec3(1.0, 0.17, 0.02) * hot * 2.6 + vec3(1.0, 0.5, 0.12) * hot * hot * 1.6;
  c = mix(c, vec3(dot(c, vec3(0.3, 0.55, 0.15))), uDrain);
  gl_FragColor = vec4(c, a * 0.96);
}`,
    }),
  );
  m.renderOrder = 1;
  return m;
}
