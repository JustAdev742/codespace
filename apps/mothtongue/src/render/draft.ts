// A drawing of what somebody thought they saw: her, what they took her for, and whatever was really behind
// her, in eleven colours of silk. It isn't a photograph with stitches on it. Things are put on a board of their
// own, in flat colours, from exactly where the witness is standing, and the needle follows the edges.

import * as THREE from 'three';
import type { Made } from '../sculpt/jobs.ts';
import type { ThingName } from '../sculpt/things.ts';
import { geometryOf } from '../sculpt/workshop.ts';
import { MOON, PLACE, ground, solidsOfField } from '../sim/bonfire.ts';
import type { CryId, World } from '../sim/types.ts';
import { yawTo } from '../sim/vec.ts';
import type { Body } from './body.ts';
import { flesh } from '../sculpt/skins.ts';
import { hash } from './noise.ts';
import { MOON_DIR } from './sky.ts';
import { LAYER } from './textures.ts';
import type { Embroidery } from './stitch.ts';

/** Everything in the workbox. The number is which reel. */
export const SILK = { ink: 0, oat: 1, brown: 2, madder: 3, gold: 4, orange: 5, cream: 6, indigo: 7, skin: 8, moss: 9, iron: 10 } as const;

/** Which reel anybody would reach for. */
const CHOOSE = /* glsl */ `
float silkOf(vec3 c) {
  float m = max(c.r, max(c.g, c.b));
  if (m < 0.03) return 0.0;
  vec3 h = c / m;
  if (min(c.r, min(c.g, c.b)) > 0.78 * m && m < 0.4) return 10.0;
  if (h.g > 0.999) return 9.0;
  if (h.b > 0.98) return h.r > 0.62 || m < 0.05 ? 0.0 : 7.0;
  // Gold has next to no blue in it. Skin has some, and more red than wool has.
  float blue = c.b / max(c.g, 1e-4);
  if (blue > 0.36 && h.g > 0.16 && h.g < 0.595 && m > 0.13) return 8.0;
  if (h.g < 0.2) return m < 0.1 ? 0.0 : 3.0;
  if (h.g < 0.32 && m > 0.5) return 5.0;
  if (blue < 0.34 && m > 0.3) return 4.0;
  if (h.b > 0.6 && m > 0.6) return 6.0;
  if (h.g < 0.595 || m < 0.21) return 2.0;
  return 1.0;
}`;

/** How fine the clay of a face is. Boots are clay too, but coarser. */
const SKIN = flesh('skin').scale;

const FLAT_VERT = /* glsl */ `
#include <common>
#include <color_pars_vertex>
#include <skinning_pars_vertex>
varying vec3 vN;
varying float vShade;
#ifdef SHADED
attribute vec2 aBake;
attribute vec4 aSurf;
flat varying vec2 vOf;
#endif
void main() {
  #include <color_vertex>
  #include <beginnormal_vertex>
  #include <skinbase_vertex>
  #include <skinnormal_vertex>
  #include <defaultnormal_vertex>
  #include <begin_vertex>
  #include <skinning_vertex>
  #include <project_vertex>
  vN = transformedNormal;
  vShade = 1.0;
#ifdef SHADED
  vShade = aBake.x;
  vOf = aSurf.xy;
#endif
}`;

const FLAT_FRAG = /* glsl */ `
#include <common>
#include <color_pars_fragment>
uniform float uSilk;
uniform float uId;
varying vec3 vN;
varying float vShade;
#ifdef SHADED
flat varying vec2 vOf;
#endif
${CHOOSE}
void main() {
  float k = uSilk;
#ifdef USE_COLOR
  if (k < 0.0) k = silkOf(vColor.rgb);
#endif
#ifdef SHADED
  // Two tones and no more: the light side of her, and the folds.
  float lit = (dot(normalize(vN), normalize(vec3(-0.5, 0.62, 0.6))) * 0.5 + 0.5) * vShade;
  if (k == 1.0 && lit < 0.3) k = 2.0;
  // And a face, which has to be seen from the other side of a field.
  if (abs(vOf.x - ${LAYER.clay.toFixed(1)}) < 0.5 && abs(vOf.y - ${SKIN.toFixed(2)}) < 0.2) k = 8.0;
  // Somebody nobody has ever seen: there is the edge of her, and nothing in it.
  if (uSilk > 10.5) k = 11.0;
#endif
  // Her face is ruled off from her hood, or between them they are somebody with a beard.
  gl_FragColor = vec4((k * 16.0 + 8.0) / 255.0, (k == 8.0 ? 9.0 : uId) / 16.0, 0.0, 1.0);
}`;

/** How many pieces of thread are on their way to or from a mouth at once. */
const DASHES = 13;

/** The thread of a legend, two triangles to a stitch, always face on. */
const THREAD_VERT = /* glsl */ `
attribute vec4 iPos;
attribute vec4 iDir;
attribute vec4 iCol;
attribute vec4 iBone;
uniform highp sampler2D uBones;
uniform float uPixel;
varying vec3 vCol;
#ifdef TALE
attribute vec4 iNor;
// How far it has been sewn. Below nought, the last of it is still on its way. And how far the gold edging has got, and the other thing.
uniform float uFront;
uniform float uGild;
uniform float uSour;
uniform float uLent;
// Whoever has the other end of the thread, and how much of the whole of it is between here and there.
uniform vec4 uMouth;
uniform float uMany;
flat varying float vReel;
float rand(float s) { return fract(sin(s * 91.17) * 43758.5453); }
#endif
mat4 boneAt(float i) {
  int size = textureSize(uBones, 0).x;
  int j = int(i) * 4;
  int x = j % size;
  int y = j / size;
  return mat4(texelFetch(uBones, ivec2(x, y), 0), texelFetch(uBones, ivec2(x + 1, y), 0), texelFetch(uBones, ivec2(x + 2, y), 0), texelFetch(uBones, ivec2(x + 3, y), 0));
}
void main() {
  // Whoever is drawing puts the eyes in themselves.
  if (iCol.w > 3.0 || iCol.w < 0.0) {
    gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
    return;
  }
  mat4 m = boneAt(iBone.x);
  if (iBone.z > 0.001) m = m * (1.0 - iBone.z) + boneAt(iBone.y) * iBone.z;
  vec3 a = (m * vec4(iPos.xyz - iDir.xyz * 0.5, 1.0)).xyz;
  vec3 b = (m * vec4(iPos.xyz + iDir.xyz * 0.5, 1.0)).xyz;
  float thick = 1.7;
#ifdef TALE
  float kind = floor(iNor.w);
  float seed = iNor.w - kind;
  if (kind > 3.5) kind -= 4.0;
  float due = iDir.w - (kind > 1.5 ? uGild : uFront);
  bool away = due > 0.0;
  bool turned = iDir.w < uSour;
  if (away && (uMouth.w <= 0.0 || due > uMouth.w)) {
    gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
    return;
  }
  // Whose thread it is, and in what spirit it was sewn.
  vReel = kind > 1.5 ? 4.0 : uLent > 0.5 && fract(iDir.w * 5.5) < 0.5 ? 9.0 : turned ? -2.0 : -1.0;
  if (away) {
    // One in so many of them, and those all go by the one road, over and under.
    if (rand(seed + 3.0) * uMany > 100.0) {
      gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
      return;
    }
    vec3 from = (a + b) * 0.5;
    vec3 mid = mix(from, uMouth.xyz, 0.42) + vec3(0.0, 0.3 + 0.16 * distance(from, uMouth.xyz), 0.0);
    float of = float(${DASHES}) / uMouth.w;
    float x = clamp((due - fract(iDir.w * of) / of) / uMouth.w, 0.0, 1.0);
    float y = clamp(x + 0.62 / float(${DASHES}), 0.0, 1.0);
    a = mix(mix(from, mid, x), mix(mid, uMouth.xyz, x), x);
    b = mix(mix(from, mid, y), mix(mid, uMouth.xyz, y), y);
    thick = 2.6;
  } else if (turned && rand(seed + 5.0) * uMany < 70.0) {
    // Whoever sewed it didn't pull it tight. It hangs out of the picture in loops.
    b = a - vec3(0.05 * sin(seed * 60.0), 0.1 + 0.17 * rand(seed + 9.0), 0.0);
    thick = 2.0;
  }
#endif
  vec3 look = cameraPosition - (a + b) * 0.5;
  float w = max(iPos.w * length(m[0].xyz) * 1.5, length(look) * uPixel * thick);
  vec3 dir = normalize(b - a);
  vec3 side = normalize(cross(look, dir));
  // A little nearer than it is: whichever side of the cloth it was sewn on, it is the side that is being drawn.
  vec3 p = mix(a, b, position.x) + dir * (position.x - 0.5) * w * 0.7 + side * position.y * w * 0.5 + normalize(look) * 0.013 * length(m[0].xyz);
  vCol = iCol.rgb;
  gl_Position = projectionMatrix * viewMatrix * vec4(p, 1.0);
}`;

/** What each reel turns into in the hands of somebody who doesn't care for her. */
const SOUR = [0, 10, 0, 2, 2, 3, 10, 0, 2, 0, 7] as const;

const THREAD_FRAG = /* glsl */ `
uniform float uId;
varying vec3 vCol;
#ifdef TALE
flat varying float vReel;
const float SOUR[11] = float[11](${SOUR.map((s) => s.toFixed(1)).join(', ')});
#endif
${CHOOSE}
void main() {
  float k = silkOf(vCol);
#ifdef TALE
  if (vReel >= 0.0) k = vReel;
  else if (vReel < -1.5) k = SOUR[int(k)];
#endif
  gl_FragColor = vec4((k * 16.0 + 8.0) / 255.0, uId / 16.0, 0.0, 1.0);
}`;

/** Smooths what was put on the board, and rules a line round everything that is in front of something else. */
const TRACE = /* glsl */ `
precision highp float;
uniform sampler2D uFrom;
uniform highp sampler2D uFar;
uniform vec2 uTexel;
uniform vec2 uLens;
uniform float uWide;
in vec2 vUv;
layout(location = 0) out vec4 oA;
layout(location = 1) out vec4 oB;
layout(location = 2) out vec4 oC;
float off(vec2 uv) { float z = texture(uFar, uv).x * 2.0 - 1.0; return 2.0 * uLens.x * uLens.y / (uLens.y + uLens.x - z * (uLens.y - uLens.x)); }
void main() {
  // The colours are settled over a wide patch, so that there are no odd stitches; the edge of the thing over a small one.
  vec4 a = vec4(0.0);
  vec4 b = vec4(0.0);
  vec4 d = vec4(0.0);
  float sum = 0.0;
  float here = 0.0;
  float each = 0.0;
  for (int y = -3; y <= 3; y++)
    for (int x = -3; x <= 3; x++) {
      vec2 o = vec2(float(x), float(y));
      vec4 s = texture(uFrom, vUv + o * 1.3 * uTexel);
      float near = exp(-dot(o, o) * 0.34);
      each += near;
      int k = int(s.r * 255.0 / 16.0);
      // The last reel has nothing on it.
      if (s.a < 0.5 || k > 10) continue;
      here += near;
      float w = exp(-dot(o, o) * 0.13);
      sum += w;
      if (k < 4) a[k] += w;
      else if (k < 8) b[k - 4] += w;
      else d[k - 8] += w;
    }
  a *= here / max(1e-4, each * sum);
  b *= here / max(1e-4, each * sum);
  d *= here / max(1e-4, each * sum);
  vec4 c = texture(uFrom, vUv);
  float z = c.a > 0.5 ? off(vUv) : 1e5;
  float n = 0.0;
  float all = 0.0;
  for (int i = 0; i < 22; i++) {
    float t = float(i) * 2.39996;
    float r = sqrt((float(i) + 0.5) / 22.0);
    vec2 uv = vUv + vec2(cos(t), sin(t)) * r * uWide * uTexel;
    float w = 1.0 - 0.6 * r;
    all += w;
    vec4 s = texture(uFrom, uv);
    if (s.a < 0.5) continue;
    // A face is small, and it needs a finer needle.
    if (abs(c.g * 16.0 - 9.0) < 0.3 && c.a > 0.5 && r > 0.42) continue;
    float q = off(uv);
    // Whatever is behind gives way to whatever is in front.
    if (q < z - 0.015 && (c.a < 0.5 || abs(s.g - c.g) > 0.01 || z - q > 0.15)) n += w;
  }
  float line = smoothstep(0.03, 0.22, n / all);
  oA = mix(a, vec4(1.0, 0.0, 0.0, 0.0), line);
  oB = b * (1.0 - line);
  oC = d * (1.0 - line);
}`;

const QUAD = 'out vec2 vUv; void main() { vUv = position.xy * 0.5 + 0.5; gl_Position = vec4(position.xy, 0.0, 1.0); }';

/** A finished drawing: how much of each reel there is at every point of it. */
export type Sheet = THREE.WebGLRenderTarget;
export const sheet = (n: number, wide = 1): Sheet => {
  const t = new THREE.WebGLRenderTarget(Math.round(n * wide), n, { count: 3, depthBuffer: false, generateMipmaps: false });
  for (const x of t.textures) x.minFilter = x.magFilter = THREE.LinearFilter;
  return t;
};

/** One lick of flame, and a smaller one inside it, and a smaller one inside that. */
function lick(o: { p: number[]; c: number[]; i: number[] }, x: number, w: number, h: number, lean: number, z: number, seed: number): void {
  const COLORS = [
    [0.67, 0.158, 0.04],
    [0.75, 0.4, 0.055],
    [0.8, 0.7, 0.52],
  ] as const;
  for (let layer = 0; layer < 3; layer++) {
    const wide = w * ([1, 0.62, 0.3][layer] as number);
    const high = h * ([1, 0.7, 0.42][layer] as number);
    const from = o.p.length / 3;
    const n = 14;
    for (let k = 0; k <= n; k++) {
      const t = k / n;
      const mid = x + lean * h * t * t + Math.sin(t * 5.2 + seed) * w * 0.34 * t;
      const half = wide * (1 - t) ** 0.82 * (0.66 + 1.6 * t * (1 - t));
      for (const s of [-1, 1]) {
        o.p.push(mid + s * half, t * high, z + layer * 0.012);
        o.c.push(...(COLORS[layer] as readonly [number, number, number]));
      }
      if (k < n) o.i.push(from + k * 2, from + k * 2 + 1, from + k * 2 + 2, from + k * 2 + 1, from + k * 2 + 3, from + k * 2 + 2);
    }
  }
}

/** A fire as anybody would draw it. `wide` and `high` in metres, from the ground up. */
export function blaze(wide: number, high: number, seed: number): THREE.BufferGeometry {
  const o = { p: [] as number[], c: [] as number[], i: [] as number[] };
  const r = (k: number): number => hash(seed * 17 + k) - 0.5;
  const licks: readonly (readonly [number, number, number, number])[] = [
    [0.02, 0.5, 1, 0.05],
    [-0.5, 0.4, 0.74, -0.1],
    [0.52, 0.4, 0.8, 0.1],
    [-0.86, 0.28, 0.46, -0.16],
    [0.88, 0.28, 0.42, 0.16],
    [-0.24, 0.34, 0.5, 0.06],
    [0.3, 0.32, 0.44, -0.05],
  ];
  licks.forEach(([x, w, h, lean], i) => lick(o, (x + r(i) * 0.08) * wide, w * wide * 0.92, h * high * (1 + r(i + 9) * 0.16), lean + r(i + 20) * 0.1, i * 0.2, seed + i * 1.7));
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(o.p, 3));
  g.setAttribute('color', new THREE.Float32BufferAttribute(o.c, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(o.p.map((_, i) => (i % 3 === 2 ? 1 : 0)), 3));
  g.setIndex(o.i);
  return g;
}

/** Something in flat colours, for the board: `id` is which thing it is, so that a line is ruled round it, and `silk` which reel. Below nought, whichever is nearest. */
export const flat = (id: number, silk: number, o: { color?: boolean; shaded?: boolean } = {}): THREE.ShaderMaterial =>
  new THREE.ShaderMaterial({
    vertexShader: FLAT_VERT,
    fragmentShader: FLAT_FRAG,
    vertexColors: o.color === true,
    side: THREE.DoubleSide,
    defines: o.shaded ? { SHADED: 1 } : {},
    uniforms: { uSilk: { value: silk }, uId: { value: id } },
  });

/** Two triangles for each stitch, and the same stitches. */
const pair = new THREE.InstancedBufferGeometry();
pair.setAttribute('position', new THREE.Float32BufferAttribute([0, -1, 0, 0, 1, 0, 1, -1, 0, 1, 1, 0], 3));
pair.setIndex([0, 1, 2, 1, 3, 2]);

/** How far on or off some piece of a story is; how much of it has been edged with gold; and how much has been done over in something nastier. */
export interface Fronts {
  sewn: { value: number };
  gild: { value: number };
  sour: { value: number };
}
const LET_GO = new THREE.Vector4(0, 0, 0, 0);

/** A piece of embroidery, for the board. `tale`: it can be part sewn, or well or badly meant, or on its way into somebody's mouth. */
export function silk(e: Embroidery, id: number, pixel: THREE.IUniform, tale: { fronts: Fronts; mouth: THREE.IUniform<THREE.Vector4> } | null = null): THREE.Mesh<THREE.InstancedBufferGeometry, THREE.ShaderMaterial> {
  const g = new THREE.InstancedBufferGeometry();
  g.setAttribute('position', pair.getAttribute('position'));
  g.setIndex(pair.getIndex());
  for (const a of ['iPos', 'iDir', 'iCol', 'iBone', ...(tale ? ['iNor'] : [])]) g.setAttribute(a, e.thread.geometry.getAttribute(a));
  g.instanceCount = e.count;
  const m = new THREE.Mesh(
    g,
    new THREE.ShaderMaterial({
      vertexShader: THREAD_VERT,
      fragmentShader: THREAD_FRAG,
      side: THREE.DoubleSide,
      defines: tale ? { TALE: 1 } : {},
      uniforms: {
        uId: { value: id },
        uPixel: pixel,
        uBones: e.thread.material.uniforms.uBones as THREE.IUniform,
        ...(tale ? { uFront: tale.fronts.sewn, uGild: tale.fronts.gild, uSour: tale.fronts.sour, uLent: { value: 0 }, uMouth: tale.mouth, uMany: { value: e.count } } : {}),
      },
    }),
  );
  m.frustumCulled = false;
  m.userData.skeleton = e.skeleton;
  return m;
}
export const NOBODY: THREE.IUniform<THREE.Vector4> = { value: LET_GO };

/** Her, or anybody, in flat colours. It is the plainer copy of them, if there is one. */
export function plain(body: Body, id: number): THREE.SkinnedMesh {
  const from = body.far ?? body.mesh;
  const m = new THREE.SkinnedMesh(from.geometry, flat(id, -1, { color: true, shaded: true }));
  m.bind(from.skeleton, new THREE.Matrix4());
  m.frustumCulled = false;
  return m;
}

/** Where things are roughed out in flat colours, and then gone round with a line. */
/** Nothing at all, from the bottom of a picture up to `ground` of the way up it: whatever stands on a line stops at the line, however deep it is dug in. */
export function under(ground: number): THREE.Mesh {
  const g = new THREE.PlaneGeometry(2, 1, 24, 1);
  const p = g.getAttribute('position') as THREE.BufferAttribute;
  for (let i = 0; i < p.count; i++) p.setY(i, p.getY(i) > 0 ? ground * 2 - 1 - 0.012 + 0.006 * Math.sin(p.getX(i) * 9) : -1.1);
  const m = new THREE.Mesh(
    g,
    new THREE.ShaderMaterial({ vertexShader: 'void main() { gl_Position = vec4(position.xy, -0.999, 1.0); }', fragmentShader: 'void main() { gl_FragColor = vec4(0.0); }', side: THREE.DoubleSide }),
  );
  m.frustumCulled = false;
  return m;
}

export class Press {
  readonly rough: THREE.WebGLRenderTarget;
  private readonly trace: THREE.ShaderMaterial;
  private readonly page = new THREE.Scene();
  private readonly flatCam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);

  /** `n` is how high it is, and `wide` how many times that across. */
  constructor(n: number, wide = 1) {
    const w = Math.round(n * wide);
    this.rough = new THREE.WebGLRenderTarget(w, n, { depthTexture: new THREE.DepthTexture(w, n, THREE.UnsignedIntType), minFilter: THREE.NearestFilter, magFilter: THREE.NearestFilter, generateMipmaps: false });
    this.trace = new THREE.ShaderMaterial({
      glslVersion: THREE.GLSL3,
      vertexShader: QUAD,
      fragmentShader: TRACE,
      depthTest: false,
      depthWrite: false,
      uniforms: { uFrom: { value: this.rough.texture }, uFar: { value: this.rough.depthTexture }, uTexel: { value: new THREE.Vector2(1 / w, 1 / n) }, uLens: { value: new THREE.Vector2(0.4, 260) }, uWide: { value: n / 82 } },
    });
    const quad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), this.trace);
    quad.frustumCulled = false;
    this.page.add(quad);
  }

  async ready(r: THREE.WebGLRenderer, scene: THREE.Scene, cam: THREE.Camera): Promise<void> {
    r.setRenderTarget(this.rough);
    const all = [r.compileAsync(scene, cam), r.compileAsync(this.page, this.flatCam)];
    r.setRenderTarget(null);
    await Promise.all(all).catch(() => undefined);
  }

  dispose(): void {
    this.rough.dispose();
    this.trace.dispose();
  }

  /** `scene`, as `cam` sees it, on to `to`. */
  pull(r: THREE.WebGLRenderer, scene: THREE.Scene, cam: THREE.PerspectiveCamera, to: Sheet): void {
    const clear = r.getClearAlpha();
    r.setClearAlpha(0);
    r.setRenderTarget(this.rough);
    r.clear();
    r.render(scene, cam);
    r.setClearAlpha(clear);
    (this.trace.uniforms.uLens!.value as THREE.Vector2).set(cam.near, cam.far);
    r.setRenderTarget(to);
    r.render(this.page, this.flatCam);
    r.setRenderTarget(null);
  }
}

/** Which drawing each real thing goes in. */
type Real = 'bonfire' | 'brazier' | 'moon' | 'thorn' | 'lantern' | 'scythes' | 'scarecrow';

export class Board {
  private readonly scene = new THREE.Scene();
  private readonly told = new Map<CryId, THREE.Mesh[]>();
  private readonly real = {} as Record<Real, THREE.Object3D>;
  private readonly wain: THREE.Object3D;
  private readonly faces: THREE.Object3D[] = [];
  private readonly flicker: THREE.Object3D[][] = [];
  private readonly press: Press;
  private readonly pixel = { value: 0.002 };
  private turn = 0;

  constructor(made: Record<ThingName, Made>, body: Body, said: Readonly<Record<CryId, readonly Embroidery[]>>, n = 512) {
    const { scene } = this;
    scene.matrixWorldAutoUpdate = true;
    scene.add(plain(body, 1));
    for (const [cry, list] of Object.entries(said) as [CryId, readonly Embroidery[]][])
      this.told.set(
        cry,
        // The shadow between a giant's boots and hers is for people who were there.
        list.slice(0, cry === 'giant' ? 1 : list.length).map((e) => {
          const m = silk(e, 2, this.pixel);
          scene.add(m);
          return m;
        }),
      );

    const solids = solidsOfField();
    const at = (o: THREE.Object3D, x: number, z: number, yaw = 0): THREE.Object3D => {
      o.position.set(x, ground(x, z), z);
      o.rotation.y = yaw;
      scene.add(o);
      return o;
    };
    const skin = (name: ThingName, id: number): THREE.Mesh => new THREE.Mesh(geometryOf(made[name].skin), flat(id, -1, { color: true }));
    const dark = (name: ThingName, id: number, silk: number): THREE.Mesh => new THREE.Mesh(geometryOf(made[name].shade), flat(id, silk));
    const fire = (wide: number, high: number, lift: number): THREE.Group => {
      const g = new THREE.Group();
      const two = [1, 2].map((s) => {
        const m = new THREE.Mesh(blaze(wide, high, s), flat(3, -1, { color: true }));
        m.position.y = lift;
        return m;
      });
      this.flicker.push(two);
      this.faces.push(g);
      g.add(...two);
      return g;
    };
    const { fire: f, brazier: b, thorn: t, lantern: l, scarecrow: s } = PLACE;
    const bon = new THREE.Group();
    bon.add(dark('logs', 4, SILK.brown), fire(1.25, 3.5, 0.12));
    this.real.bonfire = at(bon, f.x, f.z);
    const br = new THREE.Group();
    br.add(dark('brazier', 4, SILK.ink), fire(0.42, 1.5, 0.72));
    this.real.brazier = at(br, b.x, b.z);
    this.real.thorn = at(skin('thorn', 3), t.x, t.z, 0.4);
    const lamp = new THREE.Group();
    const light = new THREE.Mesh(new THREE.SphereGeometry(0.17, 14, 10), flat(5, SILK.cream));
    light.position.y = 0.24;
    lamp.add(skin('lantern', 3), light);
    this.real.lantern = at(lamp, l.x, l.z);
    const rack = solids.find((q) => q.id === 'scythes') as { x: number; z: number; yaw: number };
    this.real.scythes = at(skin('scythes', 3), rack.x, rack.z, rack.yaw);
    this.real.scarecrow = at(skin('scarecrow', 3), s.x, s.z, yawTo(s, f));
    const w = solids.find((q) => q.id === 'wain') as { x: number; z: number; yaw: number };
    const cart = new THREE.Group();
    cart.add(new THREE.Mesh(geometryOf(made.wain.skin), flat(6, SILK.brown)), dark('hay', 7, SILK.gold));
    this.wain = at(cart, w.x, w.z, w.yaw);
    // As big as it looks, wherever anybody is standing.
    const moon = new THREE.Mesh(new THREE.CircleGeometry(Math.tan(MOON.size) * 150, 40), flat(8, SILK.cream));
    this.real.moon = moon;
    scene.add(moon);

    this.press = new Press(n);
  }

  /** Everything on it is got ready to be drawn. */
  async ready(r: THREE.WebGLRenderer, cam: THREE.Camera): Promise<void> {
    await this.press.ready(r, this.scene, cam);
  }

  /** Draws it on to `to`, as seen by `cam`: her dressed as `cry`, and what it was that made them think so. */
  draw(r: THREE.WebGLRenderer, cam: THREE.PerspectiveCamera, world: World, cry: CryId | null, prop: string | null, to: Sheet, line: THREE.Vector3 | null = null): void {
    for (const [id, list] of this.told)
      for (const m of list) {
        m.visible = id === cry;
        if (m.visible) (m.userData.skeleton as THREE.Skeleton).update();
      }
    const on = (id: string): boolean => world.props.find((p) => p.id === id)?.on ?? true;
    for (const [id, o] of Object.entries(this.real) as [Real, THREE.Object3D][]) {
      const crows = id === 'scarecrow';
      // If it is nothing in particular, then everything there is to choose from.
      o.visible = cry === null ? !crows && on(id) : crows ? cry === 'crows' : id === (prop ?? '') && on(id);
    }
    this.wain.visible = cry === 'wings' || cry === null;
    // Where everybody stands on one line, a lamp that was nearer than she was stands on it too.
    const lamp = this.real.lantern.position;
    lamp.y = ground(lamp.x, lamp.z);
    if (line) {
      const [near, far] = [lamp, line].map((p) => Math.hypot(p.x - cam.position.x, p.z - cam.position.z)) as [number, number];
      if (near < far) lamp.y = cam.position.y + ((line.y - cam.position.y) * near) / far;
    }
    const moon = this.real.moon;
    moon.position.copy(cam.position).addScaledVector(MOON_DIR, 150);
    moon.lookAt(cam.position);
    for (const g of this.faces) g.rotation.y = Math.atan2(cam.position.x - g.getWorldPosition(this.spot).x, cam.position.z - this.spot.z);
    this.turn++;
    for (const [a, b] of this.flicker as [THREE.Object3D, THREE.Object3D][]) {
      a.visible = (this.turn >> 1) % 2 === 0;
      b.visible = !a.visible;
    }
    this.pixel.value = (2 * Math.tan((cam.fov * Math.PI) / 360)) / this.press.rough.height;
    this.press.pull(r, this.scene, cam, to);
  }

  private readonly spot = new THREE.Vector3();
}
