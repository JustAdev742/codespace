// The camera's own opinions: glow round bright things, a shallow focus that makes everything the size
// of a puppet, and a print with cold shadows and warm lights.

import * as THREE from 'three';
import { night } from './paint.ts';

/** One dot that came out as no number at all must not be smeared over its neighbours. */
const SANE = /* glsl */ `
vec3 sane(vec3 c) { return any(isnan(c)) || any(isinf(c)) ? vec3(0.0) : clamp(c, 0.0, 48.0); }
`;
/** How soft something is, going by how far off it is: 0 sharp, 1 as soft as it gets. As if the set were on a table in front of us. */
const LENS = /* glsl */ `
uniform sampler2D uDepth;
uniform float uNear, uFar, uFocus, uDeep, uNearly, uKeep, uDim;
float depthAt(vec2 uv) { float z = texture2D(uDepth, uv).x * 2.0 - 1.0; return 2.0 * uNear * uFar / (uFar + uNear - z * (uFar - uNear)); }
float softness(float z) {
  float far = smoothstep(uFocus * 1.9, uFocus * 1.9 + 46.0 * uDeep, z);
  float near = smoothstep(uNearly, uNearly * 0.33, z);
  // Behind a cloth with something to read on it, nothing is anything in particular.
  return z < uKeep ? 0.0 : clamp(max(max(far * 0.85, near), uKeep > 0.0 ? uDim : 0.0), 0.0, 1.0);
}
`;
const VERT = `varying vec2 vUv; void main() { vUv = position.xy * 0.5 + 0.5; gl_Position = vec4(position.xy, 0.0, 1.0); }`;

export class Print {
  readonly uniforms = {
    uScene: { value: null as THREE.Texture | null },
    uDepth: { value: null as THREE.Texture | null },
    uGlow: { value: null as THREE.Texture | null },
    uSoft: { value: null as THREE.Texture | null },
    uTime: { value: 0 },
    uNear: { value: 0.1 },
    uFar: { value: 500 },
    /** Distance that is sharp, and how quickly things go soft either side of it. */
    uFocus: { value: 6 },
    uDeep: { value: 1 },
    uNearly: { value: 1.8 },
    uExposure: { value: 1 },
    /** 0..1: how far the light has gone from the edges of the picture. */
    uLinen: { value: 0 },
    uDrain: { value: 0 },
    uFade: { value: 0 },
    uFadeTo: { value: new THREE.Color('#d8cfb8') },
    /** Whatever is nearer than this lies on top of the cloth. */
    uKeep: { value: 0 },
    /** 0..1: how far the lamp has been turned down on everything farther off than that. */
    uDim: { value: 0 },
    /** 0..1: how nearly shut the eye is. */
    uShut: { value: 0 },
    uGlowAmount: { value: 0.09 },
    uAspect: { value: 16 / 9 },
    uStuff: { value: null as THREE.Texture | null },
    uTexel: { value: new THREE.Vector2() },
  };
  private readonly quad = new THREE.Mesh(new THREE.BufferGeometry(), new THREE.MeshBasicMaterial());
  private readonly cam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
  private readonly stage = new THREE.Scene();
  target: THREE.WebGLRenderTarget;
  private levels: THREE.WebGLRenderTarget[] = [];
  private rises: THREE.WebGLRenderTarget[] = [];
  private softA: THREE.WebGLRenderTarget;
  private softB: THREE.WebGLRenderTarget;
  private readonly down: THREE.ShaderMaterial;
  private readonly up: THREE.ShaderMaterial;
  private readonly soft: THREE.ShaderMaterial;
  private readonly final: THREE.ShaderMaterial;
  private readonly r: THREE.WebGLRenderer;
  samples: number;
  /** Whether this machine can be told how far off things are in a picture whose edges have been smoothed. */
  private readonly sound: boolean;

  constructor(r: THREE.WebGLRenderer, w: number, h: number, samples = 4) {
    this.r = r;
    this.samples = samples;
    this.sound = samples === 0 || this.trust();
    const tri = this.quad.geometry;
    tri.setAttribute('position', new THREE.Float32BufferAttribute([-1, -1, 0, 3, -1, 0, -1, 3, 0], 3));
    this.quad.frustumCulled = false;
    this.stage.add(this.quad);
    const make = (fragmentShader: string, uniforms: Record<string, THREE.IUniform>): THREE.ShaderMaterial => new THREE.ShaderMaterial({ vertexShader: VERT, fragmentShader, uniforms, depthTest: false, depthWrite: false });
    this.down = make(
      /* glsl */ `
varying vec2 vUv; uniform sampler2D uFrom; uniform vec2 uTexel; uniform float uFirst;
${SANE}
vec3 at(vec2 o) { vec3 c = sane(texture2D(uFrom, vUv + o * uTexel).rgb); if (uFirst > 0.5) { float m = max(c.r, max(c.g, c.b)); c *= smoothstep(0.55, 1.9, m); c = c / (1.0 + max(c.r, max(c.g, c.b)) * 0.09); } return c; }
void main() {
  vec3 c = at(vec2(0.0)) * 0.25;
  c += (at(vec2(-1.0, -1.0)) + at(vec2(1.0, -1.0)) + at(vec2(-1.0, 1.0)) + at(vec2(1.0, 1.0))) * 0.125;
  c += (at(vec2(-2.0, 0.0)) + at(vec2(2.0, 0.0)) + at(vec2(0.0, 2.0)) + at(vec2(0.0, -2.0))) * 0.0625;
  gl_FragColor = vec4(c, 1.0);
}`,
      { uFrom: { value: null }, uTexel: { value: new THREE.Vector2() }, uFirst: { value: 0 } },
    );
    this.up = make(
      /* glsl */ `
varying vec2 vUv; uniform sampler2D uFrom; uniform sampler2D uAdd; uniform vec2 uTexel; uniform float uMix;
void main() {
  vec3 c = vec3(0.0);
  for (int x = -1; x <= 1; x++) for (int y = -1; y <= 1; y++) c += texture2D(uFrom, vUv + vec2(float(x), float(y)) * uTexel).rgb * (x == 0 ? 2.0 : 1.0) * (y == 0 ? 2.0 : 1.0);
  gl_FragColor = vec4(c / 16.0 * uMix + texture2D(uAdd, vUv).rgb, 1.0);
}`,
      { uFrom: { value: null }, uAdd: { value: null }, uTexel: { value: new THREE.Vector2() }, uMix: { value: 1 } },
    );
    this.soft = make(
      /* glsl */ `
varying vec2 vUv; uniform sampler2D uFrom; uniform vec2 uTexel; uniform float uWide, uFirst;
${SANE}
${LENS}
void main() {
  vec3 sum = vec3(0.0); float n = 0.0;
  for (int i = 0; i < 16; i++) {
    float a = float(i) * 2.39996; float d = sqrt((float(i) + 0.5) / 16.0);
    vec2 at = vUv + vec2(cos(a), sin(a)) * d * uWide * uTexel;
    vec3 c = sane(texture2D(uFrom, at).rgb);
    float w = 1.0 + min(3.0, max(c.r, max(c.g, c.b)));
    // What is sharp stays where it is. It has no business in the blur of the hills behind it.
    if (uFirst > 0.5) w *= max(0.004, softness(depthAt(at)));
    sum += min(c, vec3(9.0)) * w; n += w;
  }
  gl_FragColor = vec4(sum / n, 1.0);
}`,
      { ...this.lens(), uFrom: { value: null }, uTexel: { value: new THREE.Vector2() }, uWide: { value: 5 }, uFirst: { value: 1 } },
    );
    this.final = make(
      /* glsl */ `
precision highp sampler2DArray;
varying vec2 vUv;
uniform sampler2D uScene; uniform sampler2D uGlow; uniform sampler2D uSoft;
uniform sampler2DArray uStuff;
uniform vec2 uTexel;
uniform float uTime, uExposure, uLinen, uDrain, uFade, uGlowAmount, uAspect, uShut;
uniform vec3 uFadeTo;
${SANE}
${LENS}
float hash(vec2 p) { return fract(sin(dot(p, vec2(12.9898, 78.233))) * 43758.5453); }
// Filmic curve with a long, soft shoulder.
vec3 curve(vec3 x) {
  x = max(vec3(0.0), x);
  return clamp((x * (2.35 * x + 0.055)) / (x * (2.18 * x + 0.62) + 0.13), 0.0, 1.0);
}
void main() {
  vec3 sharp = sane(texture2D(uScene, vUv).rgb);
  float z = depthAt(vUv);
  float loose = smoothstep(0.04, 0.6, softness(z));
  if (z > uFar * 0.9 && uDeep > 0.0) {
    // A star out of focus is a snowflake. The sky is only as soft as whatever stands against it.
    float by = 0.0;
    for (int i = 0; i < 12; i++) {
      float a = float(i) * 2.39996;
      by += step(depthAt(vUv + vec2(cos(a), sin(a) * uAspect) * sqrt((float(i) + 0.5) / 12.0) * 0.0105), uFar * 0.9);
    }
    loose *= smoothstep(0.0, 0.3, by / 12.0);
  }
  vec3 c = mix(sharp, texture2D(uSoft, vUv).rgb, loose);
  c += texture2D(uGlow, vUv).rgb * uGlowAmount;
  // How much of this is something hung in front of the picture.
  float keep = 0.0;
  if (uKeep > 0.0) {
    for (int i = 0; i < 5; i++) {
      vec2 o = vec2(i == 1 ? 0.5 : i == 2 ? -0.5 : 0.0, i == 3 ? 0.5 : i == 4 ? -0.5 : 0.0) * uTexel;
      keep += (1.0 - smoothstep(uKeep, uKeep + 0.1, depthAt(vUv + o))) * 0.2;
    }
  }
  if (uDim > 0.0) {
    // The night goes on behind it, with the lamp turned down.
    float back = uDim * (1.0 - keep);
    c = mix(c, vec3(dot(c, vec3(0.25, 0.6, 0.15))) * vec3(0.82, 0.92, 1.25), back * 0.5) * (1.0 - 0.74 * back);
  }
  c *= uExposure;
  vec2 p = (vUv - 0.5) * vec2(uAspect, 1.0);
  c *= 1.0 - 0.5 * smoothstep(0.32, 1.12, length(p) * 0.98);
  float y = dot(c, vec3(0.25, 0.6, 0.15));
  c = mix(c, vec3(y) * vec3(1.0, 0.97, 0.9), uDrain * 0.85);
  c = curve(c);
  // Print: indigo in the shadows, oatmeal in the lights.
  float t = dot(c, vec3(0.3, 0.55, 0.15));
  c = mix(c, c * vec3(0.9, 0.97, 1.16) + vec3(0.0025, 0.004, 0.0125), (1.0 - smoothstep(0.0, 0.42, t)) * 0.75);
  c = mix(c, c * vec3(1.04, 1.0, 0.925), smoothstep(0.35, 0.95, t) * 0.8);
  c = mix(vec3(t), c, 1.07);
  if (uLinen > 0.001 || uFade > 0.001) {
    vec2 q = p * 2.6;
    vec4 w = texture(uStuff, vec3(q, 2.0));
    float d = max(abs(vUv.x - 0.5) * 2.0, abs(vUv.y - 0.5) * 2.0);
    float ragged = texture(uStuff, vec3(q * 0.21, 7.0)).z;
    vec3 cloth = pow(uFadeTo, vec3(1.0)) * (0.52 + 0.62 * w.w) * (0.9 + 0.2 * ragged);
    // Going out from the edges in, like a lamp that wants oil.
    float edge = smoothstep(1.0 - uLinen * 0.62, 1.55 - uLinen * 0.36, d + (ragged - 0.5) * 0.42) * step(0.001, uLinen);
    c = mix(c, vec3(dot(c, vec3(0.3, 0.55, 0.15))) * vec3(0.72, 0.8, 1.12), min(1.0, edge * 1.25));
    c *= 1.0 - 0.9 * edge;
    float all = smoothstep(0.0, 1.0, uFade * 1.9 - ragged * 0.55 - (1.0 - w.z) * 0.35);
    if (uKeep > 0.0) {
      // Whatever is sewn on it sits a thread's thickness above it.
      float under = 0.0;
      for (int i = 0; i < 12; i++) {
        float a = float(i) * 2.39996;
        vec2 o = vec2(cos(a), sin(a)) * sqrt((float(i) + 0.5) / 12.0) * 0.0062 + vec2(-0.0035, 0.0055);
        under += step(depthAt(vUv + o * vec2(1.0 / uAspect, 1.0)), uKeep);
      }
      cloth *= 1.0 - 0.055 * under;
    }
    c = mix(c, cloth, all * (1.0 - keep));
  }
  float grain = hash(floor(vUv / uTexel * 0.75) + floor(uTime * 24.0) * 17.3) - 0.5;
  c += grain * (0.0012 + 0.014 * t * (1.0 - t));
  c = max(c, vec3(0.0)) * (1.0 - uShut);
  c = mix(c * 12.92, 1.055 * pow(c, vec3(1.0 / 2.4)) - 0.055, step(0.0031308, c));
  gl_FragColor = vec4(c, 1.0);
}`,
      this.uniforms,
    );
    this.target = this.makeTarget(w, h);
    this.softA = new THREE.WebGLRenderTarget(1, 1);
    this.softB = new THREE.WebGLRenderTarget(1, 1);
    this.resize(w, h);
  }

  /** The same few numbers, for whoever needs to know what is in focus. */
  private lens(): Record<string, THREE.IUniform> {
    const { uDepth, uNear, uFar, uFocus, uDeep, uNearly, uKeep, uDim } = this.uniforms;
    return { uDepth, uNear, uFar, uFocus, uDeep, uNearly, uKeep, uDim };
  }

  /**
   * Draws something at a depth it knows, and asks how far off it was. Some phones get this wrong when the edges are being
   * smoothed as well, and then everything would be out of focus. Rough edges are better than that.
   */
  private trust(): boolean {
    const { r } = this;
    const to = new THREE.WebGLRenderTarget(8, 8, { type: THREE.HalfFloatType, samples: this.samples, depthBuffer: true, stencilBuffer: false });
    to.depthTexture = new THREE.DepthTexture(8, 8, THREE.UnsignedIntType);
    const out = new THREE.WebGLRenderTarget(8, 8, { depthBuffer: false });
    const tri = new THREE.BufferGeometry();
    tri.setAttribute('position', new THREE.Float32BufferAttribute([-1, -1, 0, 3, -1, 0, -1, 3, 0], 3));
    const put = new THREE.ShaderMaterial({ vertexShader: 'void main() { gl_Position = vec4(position.xy, -0.4, 1.0); }', fragmentShader: 'void main() { gl_FragColor = vec4(1.0); }' });
    const ask = new THREE.ShaderMaterial({ vertexShader: VERT, fragmentShader: 'varying vec2 vUv; uniform sampler2D uDepth; void main() { gl_FragColor = vec4(texture2D(uDepth, vUv).x, 0.0, 0.0, 1.0); }', uniforms: { uDepth: { value: to.depthTexture } }, depthTest: false, depthWrite: false });
    const mesh = new THREE.Mesh(tri, put as THREE.Material);
    mesh.frustumCulled = false;
    const scene = new THREE.Scene();
    scene.add(mesh);
    const cam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
    const px = new Uint8Array(4);
    let right = false;
    try {
      r.setRenderTarget(to);
      r.clear();
      r.render(scene, cam);
      mesh.material = ask;
      r.setRenderTarget(out);
      r.render(scene, cam);
      r.readRenderTargetPixels(out, 4, 4, 1, 1, px);
      right = Math.abs((px[0] as number) / 255 - 0.3) < 0.03;
    } catch {
      right = false;
    }
    r.setRenderTarget(null);
    for (const t of [to, out, tri, put, ask]) t.dispose();
    to.depthTexture.dispose();
    return right;
  }

  private makeTarget(w: number, h: number): THREE.WebGLRenderTarget {
    const samples = this.sound ? this.samples : 0;
    night.uSmooth.value = samples > 0 ? 1 : 0;
    const t = new THREE.WebGLRenderTarget(w, h, { type: THREE.HalfFloatType, samples, depthBuffer: true, stencilBuffer: false });
    t.depthTexture = new THREE.DepthTexture(w, h, THREE.UnsignedIntType);
    return t;
  }

  resize(w: number, h: number): void {
    this.target.depthTexture?.dispose();
    this.target.dispose();
    this.target = this.makeTarget(w, h);
    for (const t of [...this.levels, ...this.rises, this.softA, this.softB]) t.dispose();
    this.levels = [];
    this.rises = [];
    const half = (x: number, n: number): number => Math.max(2, Math.round(x / 2 ** n));
    const make = (n: number): THREE.WebGLRenderTarget => new THREE.WebGLRenderTarget(half(w, n), half(h, n), { type: THREE.HalfFloatType, depthBuffer: false });
    for (let i = 1; i <= 6; i++) {
      this.levels.push(make(i));
      if (i < 6) this.rises.push(make(i));
    }
    this.softA = make(1);
    this.softB = make(1);
    this.uniforms.uTexel.value.set(1 / w, 1 / h);
  }

  private pass(mat: THREE.ShaderMaterial, to: THREE.WebGLRenderTarget | null): void {
    this.quad.material = mat as unknown as THREE.MeshBasicMaterial;
    this.r.setRenderTarget(to);
    this.r.render(this.stage, this.cam);
  }

  /** Glow and blur, worked out once for a finished picture, then printed into `view` of the canvas. */
  print(cam: THREE.PerspectiveCamera, view?: THREE.Vector4): void {
    const src = this.target;
    const texel = (t: THREE.WebGLRenderTarget): THREE.Vector2 => new THREE.Vector2(1 / t.width, 1 / t.height);
    let from: THREE.WebGLRenderTarget = src;
    this.levels.forEach((to, i) => {
      this.down.uniforms.uFrom!.value = from.texture;
      this.down.uniforms.uTexel!.value = texel(from);
      this.down.uniforms.uFirst!.value = i === 0 ? 1 : 0;
      this.pass(this.down, to);
      from = to;
    });
    for (let i = this.rises.length - 1; i >= 0; i--) {
      this.up.uniforms.uFrom!.value = from.texture;
      this.up.uniforms.uAdd!.value = (this.levels[i] as THREE.WebGLRenderTarget).texture;
      this.up.uniforms.uTexel!.value = texel(from);
      this.up.uniforms.uMix!.value = 0.95;
      const to = this.rises[i] as THREE.WebGLRenderTarget;
      this.pass(this.up, to);
      from = to;
    }
    const u = this.uniforms;
    u.uDepth.value = src.depthTexture;
    u.uNear.value = cam.near;
    u.uFar.value = cam.far;
    this.soft.uniforms.uFrom!.value = src.texture;
    this.soft.uniforms.uTexel!.value = texel(src);
    this.soft.uniforms.uWide!.value = src.height / 120;
    this.soft.uniforms.uFirst!.value = 1;
    this.pass(this.soft, this.softA);
    this.soft.uniforms.uFrom!.value = this.softA.texture;
    this.soft.uniforms.uWide!.value = src.height / 300;
    this.soft.uniforms.uFirst!.value = 0;
    this.pass(this.soft, this.softB);
    u.uScene.value = src.texture;
    u.uGlow.value = from.texture;
    u.uSoft.value = this.softB.texture;
    u.uAspect.value = src.width / src.height;
    this.r.setRenderTarget(null);
    if (view) {
      this.r.setViewport(view);
      this.r.setScissor(view);
    }
    this.pass(this.final, null);
  }
}
