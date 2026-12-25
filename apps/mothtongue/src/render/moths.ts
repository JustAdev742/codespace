// Pale moths. A few round every light, a river of them over the valley, and now and then one that
// somebody has just let out of his mouth.

import * as THREE from 'three';
import { landY, riverAt } from '../sim/lie.ts';
import { TRACK, uplandY } from '../sim/upland.ts';
import { beside } from '../sim/valley.ts';
import { lerp } from '../sim/vec.ts';
import { hash } from './noise.ts';
import { AIR, AIRS, night } from './paint.ts';
import { tint } from './palette.ts';
import { GOLD_LAYER } from './set.ts';

const RIVER = 1100;
const LAMPS = 26;
const OWN = 96;

/** A real moth's outline, blunt and scalloped, with a stout body: near enough to be looked at, on its way past a lamp. */
export function mothGeometry(): THREE.BufferGeometry {
  const p: number[] = [];
  const w: number[] = [];
  const shade: number[] = [];
  const tri = (list: readonly (readonly [number, number, number, number, number])[]): void => {
    for (const [x, y, z, wing, tone] of list) {
      p.push(x, y, z);
      w.push(wing);
      shade.push(tone);
    }
  };
  // Round the edge of each wing, and how pale it is there. The root is where it joins on.
  const fore = [[0.03, 0.24], [0.3, 0.4], [0.56, 0.47], [0.71, 0.44], [0.76, 0.34], [0.7, 0.2], [0.63, 0.08], [0.5, -0.01], [0.3, -0.04], [0.04, -0.06]] as const;
  const hind = [[0.04, 0.04], [0.32, 0.02], [0.5, -0.05], [0.56, -0.17], [0.51, -0.3], [0.4, -0.38], [0.27, -0.4], [0.15, -0.34], [0.04, -0.22]] as const;
  for (const s of [1, -1])
    for (const [edge, y, mid] of [[hind, -0.006, [0.27, -0.16]], [fore, 0.004, [0.4, 0.2]]] as const) {
      const [mx, mz] = mid;
      for (let i = 1; i < edge.length; i++) {
        const [ax, az] = edge[i - 1] as readonly [number, number];
        const [bx, bz] = edge[i] as readonly [number, number];
        const out = (x: number): number => s * Math.min(1, x * 1.5);
        // An inner ring, so that the dusky band before the edge has somewhere to be.
        const ix = (v: number): number => mx + (v - mx) * 0.66;
        const iz = (v: number): number => mz + (v - mz) * 0.66;
        const tone = (x: number): number => (x < 0.12 ? 0.62 : 0.94);
        tri([[mx * s, y, mz, out(mx), 1], [ix(ax) * s, y, iz(az), out(ix(ax)), 0.5], [ix(bx) * s, y, iz(bz), out(ix(bx)), 0.5]]);
        tri([[ix(ax) * s, y, iz(az), out(ix(ax)), 0.5], [ax * s, y, az, out(ax), tone(ax)], [bx * s, y, bz, out(bx), tone(bx)]]);
        tri([[ix(ax) * s, y, iz(az), out(ix(ax)), 0.5], [bx * s, y, bz, out(bx), tone(bx)], [ix(bx) * s, y, iz(bz), out(ix(bx)), 0.5]]);
      }
    }
  // Five sides will do for a body that size.
  const ring = (z: number, r: number): [number, number, number, number, number][] => Array.from({ length: 5 }, (_, i) => [Math.cos((i / 5) * 6.2832) * r, 0.02 + Math.sin((i / 5) * 6.2832) * r, z, 0, 0.6 + 0.3 * Math.sin((i / 5) * 6.2832)]);
  const rings = [ring(0.38, 0.012), ring(0.3, 0.05), ring(0.16, 0.074), ring(-0.06, 0.058), ring(-0.34, 0.012)];
  for (let k = 1; k < rings.length; k++)
    for (let i = 0; i < 5; i++) {
      const a = rings[k - 1] as (typeof rings)[number];
      const b = rings[k] as (typeof rings)[number];
      const j = (i + 1) % 5;
      type V = (typeof a)[number];
      tri([a[i] as V, b[i] as V, b[j] as V]);
      tri([a[i] as V, b[j] as V, a[j] as V]);
    }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(p, 3));
  g.setAttribute('aWing', new THREE.Float32BufferAttribute(w, 1));
  g.setAttribute('aTone', new THREE.Float32BufferAttribute(shade, 1));
  return g;
}

/** Where the river of them goes: down out of the hills, over the water, and in at the lit windows. */
const COURSE = 24;
/** Everybody's stories, from here: too many to be moths, and only a light moving down the valley. */
const downTheValley = (): THREE.Vector4[] => Array.from({ length: COURSE + 1 }, (_, i) => {
  const u = i / COURSE;
  const r = riverAt(0.04 + u * 0.42);
  return new THREE.Vector4(r.x, landY(r.x, r.z + 6) + 5.6 + 5.5 * Math.sin(u * 3.1), r.z + 6, 6 + 9 * (1 - u));
});
/** Or down off the top, past the drovers and on to the market, which is where most of it is wanted. */
const offTheHill = (): THREE.Vector4[] => Array.from({ length: COURSE + 1 }, (_, i) => {
  const u = i / COURSE;
  const j = lerp(38, 85, Math.min(1, u / 0.6));
  const k = Math.min(TRACK.length - 2, Math.floor(j));
  const [a, b] = [TRACK[k], TRACK[k + 1]] as [{ x: number; z: number }, { x: number; z: number }];
  const p = u <= 0.6 ? { x: lerp(a.x, b.x, j - k), z: lerp(a.z, b.z, j - k) } : beside(lerp(34, 63, (u - 0.6) / 0.4));
  return new THREE.Vector4(p.x, uplandY(p.x, p.z) + 4.4 + 2.4 * Math.sin(u * 3.1) + 1.2 * u, p.z, 5.2 - 2.4 * u);
});

function river(way: THREE.Vector4[]): THREE.Group {
  const shared = { uTime: night.uTime, uPixel: night.uPixel, uDay: night.uDay, ...AIRS, uWay: { value: way } };
  const WAY = /* glsl */ `
uniform float uTime;
uniform float uPixel;
uniform float uDay;
uniform vec4 uWay[${COURSE + 1}];
${AIR}
vec4 wayAt(float u) {
  float k = clamp(u, 0.0, 0.9999) * ${COURSE.toFixed(1)};
  int i = int(k);
  return mix(uWay[i], uWay[i + 1], fract(k));
}`;
  const over = { transparent: true, depthWrite: false, blending: THREE.CustomBlending, blendEquation: THREE.AddEquation, blendSrc: THREE.OneFactor, blendDst: THREE.OneMinusSrcAlphaFactor } as const;
  // One soft spot of light to each, going on and off as it shuts and opens its wings.
  const spots = new THREE.BufferGeometry();
  spots.setAttribute('position', new THREE.Float32BufferAttribute(Array.from({ length: RIVER }, (_, i) => [hash(i), hash(i * 3 + 1), hash(i * 5 + 2)]).flat(), 3));
  const points = new THREE.Points(
    spots,
    new THREE.ShaderMaterial({
      ...over,
      uniforms: { ...shared },
      vertexShader: /* glsl */ `
varying vec3 vCol;
varying float vMuch;
${WAY}
void main() {
  float h = fract(position.x * 17.31 + position.y * 5.7);
  float u = fract(position.x + uTime * (0.006 + 0.0035 * position.y));
  vec4 w = wayAt(u);
  // Most of them keep to the middle of it.
  vec2 off = vec2(position.y, position.z) - 0.5;
  off *= 0.42 + 1.5 * dot(off, off);
  vec3 p = w.xyz + vec3(off.x * w.w * 1.5, off.y * 5.4, (h - 0.5) * w.w);
  p += vec3(sin(uTime * 0.5 + h * 40.0), 0.55 * sin(uTime * 1.1 + h * 90.0), cos(uTime * 0.43 + h * 70.0));
  vec4 at = viewMatrix * vec4(p, 1.0);
  float dist = max(0.1, -at.z);
  float size = max(0.1 + 0.1 * h, dist * uPixel * 2.1);
  gl_Position = projectionMatrix * at;
  gl_PointSize = min(14.0, size / (dist * uPixel));
  float open = 0.5 + 0.5 * sin(uTime * (7.0 + 6.0 * h) + h * 60.0);
  // A small light a long way off is spread as wide as it can be seen, so there is less of it to go round.
  // Nor is it a river, to anybody standing in it: only one or two of them, going by.
  vMuch = (0.3 + 0.7 * open) * mix(smoothstep(16.0, 44.0, dist), smoothstep(2.5, 6.0, dist), step(0.9, h)) * smoothstep(0.0, 0.05, u) * smoothstep(1.0, 0.94, u) * (1.0 - smoothstep(0.45, 0.95, uDay)) * (0.62 + 0.38 * h);
  vCol = throughAir(mix(vec3(1.0, 0.76, 0.44), vec3(0.72, 0.74, 0.86), h * h * 0.8), p, cameraPosition);
}`,
      fragmentShader: /* glsl */ `
varying vec3 vCol;
varying float vMuch;
void main() {
  float r = length(gl_PointCoord - 0.5) * 2.0;
  float a = smoothstep(1.0, 0.15, r) * vMuch;
  if (a < 0.004) discard;
  gl_FragColor = vec4(vCol * a, a * 0.5);
}`,
    }),
  );
  // And what they come to all together: a scarf of light, lying along the way they go.
  const band = new THREE.BufferGeometry();
  const at: number[] = [];
  const side: number[] = [];
  const list: number[] = [];
  const LONG = 60;
  for (let i = 0; i <= LONG; i++) for (const s of [-1, 1]) (at.push(i / LONG, s, 0), side.push(s));
  for (let i = 0; i < LONG; i++) list.push(i * 2, i * 2 + 1, i * 2 + 2, i * 2 + 2, i * 2 + 1, i * 2 + 3);
  band.setAttribute('position', new THREE.Float32BufferAttribute(at, 3));
  band.setIndex(list);
  const scarf = new THREE.Mesh(
    band,
    new THREE.ShaderMaterial({
      ...over,
      side: THREE.DoubleSide,
      uniforms: { ...shared, uStuff: night.uStuff },
      vertexShader: /* glsl */ `
varying vec3 vAt;
varying vec3 vHere;
varying float vAlong;
${WAY}
void main() {
  float u = position.x;
  vec4 w = wayAt(u);
  vec3 p = w.xyz + vec3(0.0, 0.5 * sin(u * 21.0 - uTime * 0.13), 0.0);
  vec3 tan = normalize(wayAt(min(1.0, u + 0.02)).xyz - wayAt(max(0.0, u - 0.02)).xyz);
  vec3 v = normalize(cameraPosition - p);
  // Looked at from the end of it there is no scarf, only however many moths.
  vAlong = smoothstep(0.3, 0.75, length(cross(tan, v)));
  vec3 across = normalize(cross(tan, v) + vec3(0.0, 0.02, 0.0));
  if (across.y < 0.0) across = -across;
  p += across * position.y * (3.0 + 1.1 * sin(u * 13.0 + 1.0));
  vAt = vec3(u, position.y, distance(cameraPosition, p));
  vHere = p;
  gl_Position = projectionMatrix * viewMatrix * vec4(p, 1.0);
}`,
      fragmentShader: /* glsl */ `
precision highp sampler2DArray;
uniform sampler2DArray uStuff;
varying vec3 vAt;
varying vec3 vHere;
varying float vAlong;
${WAY}
void main() {
  // Drawn out along the way they are going, like wool off a comb.
  float a = texture(uStuff, vec3(vAt.x * 2.6 - uTime * 0.011, vAt.y * 0.24 + 0.3, 0.0)).z;
  float b = texture(uStuff, vec3(vAt.x * 6.1 - uTime * 0.017, vAt.y * 0.5 + 0.7, 7.0)).z;
  float mid = pow(max(0.0, 1.0 - vAt.y * vAt.y), 1.6);
  float much = mid * smoothstep(0.3, 0.85, a * 0.6 + b * 0.55) * smoothstep(0.0, 0.16, vAt.x) * smoothstep(1.0, 0.86, vAt.x);
  much *= vAlong * smoothstep(14.0, 40.0, vAt.z) * (1.0 - smoothstep(0.35, 0.8, uDay)) * 0.34;
  vec3 c = throughAir(vec3(0.68, 0.58, 0.46), vHere, cameraPosition);
  gl_FragColor = vec4(c * much * 0.6, much * 0.25);
}`,
    }),
  );
  const g = new THREE.Group();
  for (const [m, n] of [[scarf, 3], [points, 4]] as const) {
    m.frustumCulled = false;
    m.layers.set(GOLD_LAYER);
    m.renderOrder = n;
    g.add(m);
  }
  return g;
}

/**
 * So many moths at once. Those from `from` on have something to tell, and are paler for it. Nearer to the lens than
 * `near[1]` they start to go, and nearer than `near[0]` there are none.
 */
export function flock(g: THREE.BufferGeometry, from: number, n: number, near: readonly [number, number] = [2, 4.6]): THREE.InstancedMesh {
  const mesh = new THREE.InstancedMesh(
    g,
    new THREE.ShaderMaterial({
      side: THREE.DoubleSide,
      uniforms: {
        uFrom: { value: from },
        uNear: { value: new THREE.Vector2(...near) },
        uTime: night.uTime,
        uPixel: night.uPixel,
        uDay: night.uDay,
        ...AIRS,
        uPale: { value: new THREE.Vector3(...tint('oatPale', 1.05)) },
      },
      vertexShader: /* glsl */ `
attribute float aWing;
attribute float aTone;
uniform float uFrom;
uniform vec2 uNear;
uniform float uTime;
uniform float uPixel;
uniform float uDay;
uniform vec3 uPale;
varying vec3 vCol;
${AIR}
void main() {
  vec4 home = instanceMatrix * vec4(0.0, 0.0, 0.0, 1.0);
  float seed = fract(home.x * 0.0 + float(gl_InstanceID) * 0.6180339);
  // Open for most of it, and shut for as long as it takes. That is how anybody can tell what it is.
  float beat = uTime * (17.0 + 7.0 * seed) + seed * 40.0;
  float up = 0.5 + 0.5 * sin(beat);
  float a = 0.08 + 1.1 * up * up * up;
  vec3 q = position;
  float x = abs(q.x);
  float w = abs(aWing);
  // The wing bends as it goes down: the tip is always a little behind the rest.
  float bent = a - 0.34 * x * cos(beat);
  q = mix(q, vec3(sign(q.x) * x * cos(bent), q.y + x * sin(bent), q.z), step(0.03, w));
  float dist = length(cameraPosition - home.xyz);
  float size = length(instanceMatrix[0].xyz);
  // The ones with something to tell are paler, and bigger specks.
  float news = step(uFrom - 0.5, float(gl_InstanceID));
  // However far off, big enough to be a speck; and never flat against the lens.
  float speck = max(uPixel * 2.6, news * 8.5 / (360.0 * projectionMatrix[1][1]));
  float k = max(1.0, dist * speck / max(size, 1e-4)) * smoothstep(uNear.x, uNear.y, dist);
  // Turned a little to whoever is looking, as far as it can be without going sideways: edge on, it is only a crumb.
  vec3 fwd = instanceMatrix[2].xyz / max(size, 1e-5);
  vec3 top = instanceMatrix[1].xyz / max(size, 1e-5);
  vec3 look = (cameraPosition - home.xyz) / max(dist, 1e-3);
  top = normalize(mix(top, look, 0.62));
  fwd = normalize(fwd - top * dot(fwd, top) + vec3(0.0, 0.18, 0.0));
  vec3 across = normalize(cross(top, fwd));
  top = cross(fwd, across);
  vec4 p = vec4(home.xyz + (across * q.x + top * q.y + fwd * q.z) * size * k, 1.0);
  vec3 f = uFire.xyz - p.xyz;
  vec3 warm = vec3(1.0, 0.5, 0.2) * uFire.w * 7.0 / (1.0 + dot(f, f) * 0.35);
  // By day it is nothing like as pale as it was, against everything else.
  float day = smoothstep(0.35, 1.0, uDay);
  vCol = uPale * (mix(vec3(0.42, 0.46, 0.6), mix(vec3(1.15, 1.1, 1.0), vec3(0.74, 0.7, 0.62), day), news) + warm) * (0.75 + 0.35 * sin(a)) * mix(mix(aTone, aTone * aTone, day), 0.9, smoothstep(12.0, 34.0, dist));
  // Close to, you can see what is on its wings.
  vCol *= mix(0.56, 1.0, smoothstep(1.0, 3.4, dist)) * mix(1.0, 0.5 + 0.55 * aTone, 1.0 - smoothstep(1.4, 3.4, dist));
  vCol = mix(throughAir(vCol, p.xyz, cameraPosition), vCol, 0.6 * news);
  gl_Position = projectionMatrix * viewMatrix * p;
}`,
      fragmentShader: `varying vec3 vCol; void main() { gl_FragColor = vec4(clamp(vCol, 0.0, 6.0), 1.0); }`,
    }),
    n,
  );
  mesh.frustumCulled = false;
  mesh.layers.set(GOLD_LAYER);
  return mesh;
}

export interface Moth {
  pos: THREE.Vector3;
  yaw: number;
  size: number;
}

export class Moths {
  readonly mesh = new THREE.Group();
  private readonly close: THREE.InstancedMesh;
  /** Moths with somewhere to be. The caller flies them. */
  readonly own: (Moth | null)[] = Array.from({ length: OWN }, () => null);
  private readonly lamps: { x: number; y: number; z: number; r: number }[];
  /** Which way all the rest of them are going. */
  private readonly way = downTheValley();
  private uphill = false;
  private t = 0;

  constructor(lamps: { x: number; y: number; z: number; r: number }[]) {
    this.lamps = lamps;
    this.close = flock(mothGeometry(), LAMPS, LAMPS + OWN);
    this.mesh.add(river(this.way), this.close);
  }

  /** They go where there are people to hear it. */
  follow(uphill: boolean): void {
    if (uphill === this.uphill) return;
    this.uphill = uphill;
    (uphill ? offTheHill() : downTheValley()).forEach((v, i) => this.way[i]?.copy(v));
  }

  /** How near anybody can be to one before it has gone. Nearer, indoors. */
  nearer(a: number, b: number): void {
    ((this.close.material as THREE.ShaderMaterial).uniforms.uNear as { value: THREE.Vector2 }).value.set(a, b);
  }

  update(dt: number): void {
    this.t += dt;
    const t = this.t;
    const m = new THREE.Matrix4();
    const q = new THREE.Quaternion();
    const e = new THREE.Euler(0, 0, 0, 'YXZ');
    const p = new THREE.Vector3();
    const s = new THREE.Vector3();
    for (let i = 0; i < LAMPS; i++) {
      const l = this.lamps[i % this.lamps.length] as (typeof this.lamps)[number];
      const w = t * (0.9 + hash(i) * 1.3) * (i % 2 ? 1 : -1) + hash(i + 3) * 6.28;
      const r = l.r * (0.55 + 0.6 * hash(i + 5) + 0.25 * Math.sin(t * 1.7 + i));
      const x = l.x + Math.cos(w) * r;
      const z = l.z + Math.sin(w * 1.13) * r;
      const y = l.y + Math.sin(w * 1.7 + i) * r * 0.45 + 0.35 * Math.sin(t * 2.3 + i * 5);
      e.set(-0.3, -w + (i % 2 ? 0 : Math.PI), 0.4 * Math.sin(w * 2));
      m.compose(p.set(x, y, z), q.setFromEuler(e), s.setScalar(0.06 + 0.035 * hash(i + 6)));
      this.close.setMatrixAt(i, m);
    }
    this.own.forEach((o, i) => {
      if (o) m.compose(o.pos, q.setFromEuler(e.set(-0.25, o.yaw, 0.2 * Math.sin(t * 5 + i))), s.setScalar(o.size));
      else m.makeScale(0, 0, 0);
      this.close.setMatrixAt(LAMPS + i, m);
    });
    this.close.instanceMatrix.needsUpdate = true;
  }
}
