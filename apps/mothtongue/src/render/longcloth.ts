// The Long Cloth: a strip of linen with everything that was seen sewn on it in order, and the rest of it still
// on the roll. It hangs a hand's breadth in front of whoever is looking, and the night goes on behind it.

import * as THREE from 'three';
import { night } from './paint.ts';
import { GOLD_LAYER } from './set.ts';
import { LAYER } from './textures.ts';
import { page } from '../ui/page.ts';

/** How far off it hangs. Nothing else is ever this close. */
const FAR = 0.4;

/** Everything about the cloth is measured in its own height. */
const CLOTH = /* glsl */ `
precision highp sampler2DArray;
uniform sampler2DArray uStuff;
uniform float uSpan;
uniform float uGround;
uniform float uRoll;
uniform float uEdge;
float rand(vec2 p) { return fract(sin(dot(p, vec2(12.9898, 78.233))) * 43758.5453); }
/** One thread after another along a line: \`s\` is how far along, \`d\` how far off it. */
vec2 stitch(float s, float d, float len, float wide, float seed) {
  float i = floor(s / len);
  float f = fract(s / len);
  float h = rand(vec2(i, seed));
  float w = wide * (0.82 + 0.3 * h) * smoothstep(0.02, 0.16, f) * smoothstep(0.98, 0.84, f);
  d += (h - 0.5) * wide * 0.35 + (f - 0.5) * wide * 0.3;
  float soft = fwidth(d) + 1e-5;
  float in1 = smoothstep(w + soft, w - soft, abs(d)) * step(1e-4, w);
  float round = sqrt(max(0.0, 1.0 - pow(d / max(w, 1e-4), 2.0)));
  return vec2(in1, 0.5 + 0.55 * round + 0.16 * (h - 0.5));
}
void lay(inout vec3 c, vec2 st, vec3 silk) { c = mix(c, silk * st.y, st.x); }
const vec3 RED = vec3(0.25, 0.034, 0.021);
const vec3 BLUE = vec3(0.045, 0.072, 0.19);
const vec3 GOLD = vec3(0.56, 0.235, 0.05);
const vec3 MOSS = vec3(0.105, 0.125, 0.05);
const vec3 EARTH = vec3(0.12, 0.066, 0.027);
vec3 linen(vec2 p) {
  vec4 w = texture(uStuff, vec3(p * uSpan * 6.4, ${LAYER.weave.toFixed(1)}));
  float worn = texture(uStuff, vec3(p * uSpan * 0.31 + 0.2, ${LAYER.brush.toFixed(1)})).z;
  vec3 c = vec3(0.54, 0.395, 0.222) * (0.6 + 0.42 * w.w) * (0.82 + 0.34 * worn);
  float ay = abs(p.y);
  // Two lines of running stitch, and between them a row of teeth.
  float side = p.y > 0.0 ? 1.0 : 5.0;
  float wander = 0.0011 * sin(p.x * 11.0 + side) + 0.0009 * sin(p.x * 27.0 + side * 2.0);
  // Whatever has been sewn has a shadow, down and to the right.
  vec2 q = p + vec2(-0.0022, 0.003);
  float shade = 0.0;
  for (int k = 0; k < 2; k++) {
    vec2 at = k == 0 ? q : p;
    float y = abs(at.y) + wander;
    vec2 a = stitch(at.x, y - 0.4605, 0.0165, 0.0026, side);
    vec2 b = stitch(at.x + 0.007, y - 0.3985, 0.0165, 0.0026, side + 1.0);
    float x = at.x / 0.05;
    float tri = abs(fract(x) - 0.5) * 2.0;
    float leg = (y - mix(0.4075, 0.4515, tri)) * 0.494;
    vec2 z = stitch(fract(x * 2.0), leg, 0.5, 0.0028, floor(x * 2.0) + side);
    vec2 c0 = vec2((fract(x) - 0.5) * 0.05, y - 0.4395);
    float knot = smoothstep(0.0056, 0.0046, length(c0));
    if (k == 0) shade = max(max(a.x, b.x), max(z.x, knot));
    else {
      c *= 1.0 - 0.34 * shade;
      lay(c, a, RED);
      lay(c, b, RED);
      lay(c, z, BLUE);
      lay(c, vec2(knot, 0.55 + 0.6 * sqrt(max(0.0, 1.0 - dot(c0, c0) / 3.0e-5))), GOLD);
    }
  }
  // The ground, and what is left of the corn.
  float g = uGround + 0.0042 * sin(p.x * 7.0) + 0.0028 * sin(p.x * 17.0 + 1.0);
  lay(c, stitch(p.x, p.y - g, 0.021, 0.0033, 11.0), EARTH);
  lay(c, stitch(p.x + 0.011, p.y - g + 0.0072, 0.021, 0.0033, 12.0), EARTH);
  float col = floor(p.x / 0.0105);
  float r = rand(vec2(col, 21.0));
  if (r > 0.42) {
    float tall = 0.011 + 0.021 * rand(vec2(col, 22.0));
    float up = p.y - g - 0.003;
    float lean = (rand(vec2(col, 23.0)) - 0.5) * 0.5;
    float d = (fract(p.x / 0.0105) - 0.5) * 0.0105 - lean * up;
    lay(c, stitch(clamp(up / tall, 0.0, 0.999), d, 1.0, 0.0017, col) * step(0.0, up) * step(up, tall), r > 0.74 ? MOSS : GOLD);
  }
  // It was never all one piece.
  float j = mod(p.x - 0.31, 2.21);
  c *= 1.0 - 0.3 * smoothstep(0.0035, 0.0, abs(j)) - 0.12 * smoothstep(0.014, 0.0, abs(j - 0.007));
  return c;
}`;

const FLAT = /* glsl */ `
varying vec2 vP;
uniform vec2 uSize;
uniform float uSag;
void main() {
  // Across from the left end of it, and up from the middle.
  vP = (position.xy + vec2(0.5, 0.0)) * uSize;
  float x = position.x * 2.0;
  vec3 p = position;
  p.y -= uSag / uSize.y * (1.0 - x * x);
  gl_Position = projectionMatrix * modelViewMatrix * vec4(p, 1.0);
}`;

const STRIP = /* glsl */ `
varying vec2 vP;
${CLOTH}
void main() {
  if (vP.x > uEdge) discard;
  float side = sign(vP.y);
  float over = abs(vP.y) - 0.5 - 0.0032 * sin(vP.x * 9.0 + side) - 0.0022 * sin(vP.x * 23.0 + side * 2.0);
  vec3 c;
  if (over > 0.0) {
    // Loose ends, all along where it was cut.
    float x = vP.x * 190.0;
    float id = floor(x);
    x += over * 190.0 * (rand(vec2(id, side)) - 0.5) * 0.9;
    float len = 0.004 + 0.032 * pow(rand(vec2(floor(x), side + 3.0)), 2.6);
    float d = abs(fract(x) - 0.5) * 2.0;
    if (over > len || d > 0.62) discard;
    c = vec3(0.56, 0.42, 0.25) * (0.42 + 0.6 * sqrt(1.0 - d * d)) * (0.8 + 0.4 * rand(vec2(floor(x), 9.0)));
  } else c = linen(vP);
  // It has been on a roll for years, and hangs in folds that never quite come out.
  float fold = 1.0 + 0.15 * sin(vP.x * 2.9 + 0.6) + 0.09 * sin(vP.x * 6.7 + 2.0 + vP.y * 1.1) + 0.045 * sin(vP.x * 15.0 - vP.y * 1.6);
  float up = 1.0 + 0.16 * smoothstep(-0.1, 0.5, vP.y) - 0.2 * smoothstep(-0.2, -0.5, vP.y);
  c *= fold * up;
  // Where it comes off the roll it is in the roll's shadow.
  c *= mix(0.42, 1.0, smoothstep(uRoll * 0.6, uRoll * 3.6, uEdge - vP.x));
  gl_FragColor = vec4(c, 1.0);
}`;

/** Drawn on something flat, but as round as it needs to be. */
const ROLL = /* glsl */ `
varying vec2 vP;
uniform float uTurn;
${CLOTH}
void main() {
  float u = vP.x / uRoll;
  float ay = abs(vP.y);
  float round = sqrt(max(0.0, 1.0 - u * u));
  float lip = 0.508 + 0.2 * uRoll * round * (vP.y > 0.0 ? 1.0 : -1.0);
  if (abs(u) < 1.0 && ay < 0.508 + (vP.y > 0.0 ? 0.0 : 0.2 * uRoll * round)) {
    float a = asin(clamp(u, -1.0, 1.0));
    // The back of the cloth, with everything on it the wrong way round.
    vec3 c = linen(vec2(uEdge + uTurn - a * uRoll * 1.1, vP.y)) * 0.86;
    float lit = max(0.0, dot(vec3(u, 0.0, round), normalize(vec3(-0.62, 0.25, 0.74))));
    c *= 0.16 + 1.02 * lit;
    // The turn underneath shows at the edge.
    c *= 1.0 - 0.45 * smoothstep(0.03, 0.0, abs(u + 0.72 + 0.03 * sin(vP.y * 9.0)));
    gl_FragColor = vec4(c, 1.0);
    return;
  }
  if (vP.y > 0.0 && abs(u) < 1.0 && ay < lip) {
    // Looking down on the end of it: round and round.
    float e = (ay - 0.508) / (0.2 * uRoll);
    float r = length(vec2(u, e));
    float turns = 0.5 + 0.5 * sin(r * 38.0 + atan(e, u));
    gl_FragColor = vec4(vec3(0.5, 0.37, 0.21) * (0.3 + 0.5 * turns), 1.0);
    return;
  }
  // The stick it is wound on, with a knob at each end.
  float ball = length(vec2(vP.x, ay - 0.556)) / 0.0245;
  bool stem = abs(vP.x) < 0.0135 + 0.006 * smoothstep(0.522, 0.514, ay) && ay < 0.54;
  if (ball < 1.0 || stem) {
    float v = ball < 1.0 ? vP.x / 0.0245 : vP.x / 0.0135;
    vec4 w = texture(uStuff, vec3(vP.x * 5.0 + 0.3, vP.y * 1.4, ${LAYER.wood.toFixed(1)}));
    float b = ball < 1.0 ? sqrt(max(0.0, 1.0 - ball * ball)) : sqrt(max(0.0, 1.0 - v * v));
    float lit = max(0.0, dot(normalize(vec3(v, ball < 1.0 ? sign(vP.y) * (ay - 0.556) / 0.0245 : 0.0, b + 0.05)), normalize(vec3(-0.5, 0.55, 0.67))));
    vec3 c = vec3(0.24, 0.12, 0.048) * (0.55 + 0.6 * w.w) * (0.16 + 1.0 * lit) + vec3(0.5, 0.4, 0.28) * pow(lit, 24.0) * 0.4;
    gl_FragColor = vec4(c, 1.0);
    return;
  }
  discard;
}`;

/** Something hanging in front of a night keeps the light off it. */
const DUSK = /* glsl */ `
varying vec2 vP;
uniform float uEdge;
void main() {
  float x = max(0.0, vP.x - uEdge);
  float y = max(0.0, abs(vP.y + 0.05) - 0.46);
  float d = length(vec2(x, y));
  gl_FragColor = vec4(0.004, 0.005, 0.012, 0.72 * pow(1.0 - smoothstep(0.0, 0.3, d), 1.6));
}`;

export class LongCloth {
  readonly group = new THREE.Group();
  /** Whatever is nearer than this is sewn. */
  readonly near = FAR + 0.02;
  /** Pictures go in here, in pixels from the middle of the screen, and up. */
  readonly on = new THREE.Group();
  private readonly shared = {
    uStuff: night.uStuff,
    uSpan: { value: 0.5 },
    uGround: { value: 0 },
    uRoll: { value: 0.06 },
    uEdge: { value: 0 },
    uTurn: { value: 0 },
    uSag: { value: 0.012 },
  };
  private readonly strip: THREE.Mesh<THREE.PlaneGeometry, THREE.ShaderMaterial>;
  private readonly dusk: THREE.Mesh<THREE.PlaneGeometry, THREE.ShaderMaterial>;
  private readonly roll: THREE.Mesh<THREE.PlaneGeometry, THREE.ShaderMaterial>;
  private at = { mid: 0, high: 100, wide: 100 };

  constructor() {
    const make = (vertex: string, fragment: string, order: number, segments = 1, clear = false): THREE.Mesh<THREE.PlaneGeometry, THREE.ShaderMaterial> => {
      const m = new THREE.Mesh(
        new THREE.PlaneGeometry(1, 1, segments, 1),
        new THREE.ShaderMaterial({
          vertexShader: vertex,
          fragmentShader: fragment,
          uniforms: { ...this.shared, uSize: { value: new THREE.Vector2(1, 1) } },
          transparent: true,
          depthWrite: !clear,
        }),
      );
      m.frustumCulled = false;
      m.layers.set(GOLD_LAYER);
      m.renderOrder = order;
      this.group.add(m);
      return m;
    };
    this.dusk = make(FLAT, DUSK, 90, 1, true);
    this.strip = make(FLAT, STRIP, 91, 48);
    this.roll = make('varying vec2 vP; uniform vec2 uSize; void main() { vP = position.xy * uSize; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }', ROLL, 94);
    this.group.add(this.on);
    this.group.matrixAutoUpdate = false;
    this.group.visible = false;
  }

  /** Hung across a screen this wide. All in pixels: `mid` is how far down the middle of it comes, `ground` how far down they stand. */
  hang(o: { mid: number; high: number; ground: number }): void {
    // It starts out of sight on the left, and there is more than enough of it.
    this.at = { mid: o.mid, high: o.high, wide: page.w * 1.08 };
    this.shared.uSpan.value = o.high / page.h;
    this.shared.uGround.value = (o.mid - o.ground) / o.high;
  }

  /** How far it has dropped by here, in pixels, and how much it slopes. */
  sag(x: number): { down: number; turn: number } {
    const { wide, high } = this.at;
    const u = ((x - page.w / 2) / wide) * 2;
    const s = this.shared.uSag.value * high;
    return { down: s * (1 - u * u), turn: (s * 4 * u) / wide };
  }

  /** Puts it in front of `cam`, unrolled as far as `edge` pixels from the left of the screen. */
  update(cam: THREE.PerspectiveCamera, edge: number): void {
    const unit = (2 * FAR * Math.tan((cam.fov * Math.PI) / 360)) / page.h;
    const { mid, high, wide } = this.at;
    const g = this.group;
    g.matrix.multiplyMatrices(cam.matrixWorld, new THREE.Matrix4().makeTranslation(0, 0, -FAR).scale(new THREE.Vector3(unit, unit, unit)));
    g.matrixWorldNeedsUpdate = true;
    const left = (page.w - wide) / 2;
    const e = (edge - left) / high;
    // The less there is left on it the thinner it gets.
    const r = 0.076 - 0.021 * Math.min(1, Math.max(0, edge / page.w));
    this.shared.uTurn.value += (e - this.shared.uEdge.value) * 0.6;
    this.shared.uEdge.value = e;
    this.shared.uRoll.value = r;
    const y = page.h / 2 - mid;
    const set = (m: THREE.Mesh<THREE.PlaneGeometry, THREE.ShaderMaterial>, x: number, w: number, tall: number, z: number): void => {
      m.position.set(x, y, z / unit);
      m.scale.set(w * high, tall * high, 1);
      (m.material.uniforms.uSize!.value as THREE.Vector2).set(w, tall);
    };
    this.on.position.z = 0.0015 / unit;
    set(this.strip, 0, wide / high, 1.12, 0);
    set(this.dusk, 0, wide / high, 1.7, -0.004);
    set(this.roll, edge - page.w / 2, r * 2.4, 1.2, 0.003);
    this.roll.position.y -= this.sag(edge).down;
  }
}
