// What has been written on the ground: where the wagon has been, where the wet lies, and where everybody has
// put their feet tonight. It is one big picture of the field from straight above, and nothing is ever rubbed out.

import * as THREE from 'three';
import { FIELD, PLACE, ground } from '../sim/bonfire.ts';
import type { SimEvent, World } from '../sim/types.ts';
import { bend, offWay, rightOf } from '../sim/vec.ts';
import { hash } from './noise.ts';
import { PLASHES, night } from './paint.ts';

/** Half as wide as the picture of the field is, in metres. */
export const SPREAD = FIELD + 1;
const DOTS = 2048;
/** From one wheel of the wagon to the other, halved. */
const AXLE = 0.66;
const [BOOT, RUT, POOL, FALL, HOOF] = [0, 1, 2, 3, 4];

/** Once round the field, loading, and then to where it stands. And straight in from the gate, before that. */
const HAULED = [
  bend(
    [
      { x: -11.8, z: -16.4 },
      { x: -9.4, z: -11.2 },
      { x: -7.5, z: -5.2 },
      { x: -7.7, z: 0.6 },
      { x: -5.9, z: 5.4 },
      { x: -2.2, z: 9.4 },
      { x: 2.6, z: 10.5 },
      { x: 6.4, z: 8.3 },
      { x: 7.6, z: 4.4 },
      { x: 7.3, z: -0.4 },
      { x: 8.9, z: -4.3 },
      { x: 11.4, z: -6.6 },
      { x: 10.6, z: -8.2 },
      { x: 6.5, z: -9.2 },
    ],
    10,
  ),
  bend(
    [
      { x: -12.2, z: -16.6 },
      { x: -8.4, z: -11.4 },
      { x: -3.4, z: -9.9 },
      { x: 1.6, z: -10.3 },
      { x: 6.5, z: -9.2 },
    ],
    10,
  ),
];

/** Where water has collected in them: which time round, how far along, which wheel (or between), and how long and wide. */
const POOLS: readonly (readonly [number, number, number, number, number])[] = [
  [1, 0.17, 1, 1.5, 0.36],
  [1, 0.24, 0, 1.25, 0.95],
  [1, 0.56, -1, 1.35, 0.3],
  [0, 0.17, 1, 1.4, 0.32],
  [0, 0.3, -1, 1.7, 0.34],
  [0, 0.42, 0, 1.15, 0.86],
  [0, 0.52, 1, 1.3, 0.3],
  [0, 0.61, -1, 1.2, 0.33],
  [0, 0.71, 1, 1.5, 0.36],
  [0, 0.79, 0, 1.0, 0.8],
];

/** Where the middle of one of them is, and which way it lies. */
function pool([k, t, s, long, wide]: (typeof POOLS)[number]): { x: number; z: number; yaw: number; long: number; wide: number } {
  const way = HAULED[k] as (typeof HAULED)[number];
  const n = t * (way.length - 1);
  const a = way[Math.floor(n)] as (typeof way)[number];
  const b = way[Math.floor(n) + 1] as (typeof way)[number];
  const yaw = Math.atan2(b.x - a.x, b.z - a.z);
  const r = rightOf(yaw);
  return { x: a.x + r.x * AXLE * s, z: a.z + r.z * AXLE * s, yaw, long, wide };
}

const STANDING = POOLS.map(pool);

/** Whether this is under water. */
export const pooled = (x: number, z: number, edge = 0.75): boolean =>
  STANDING.some((p) => {
    const r = rightOf(p.yaw);
    const [dx, dz] = [x - p.x, z - p.z];
    return Math.hypot((dx * r.x + dz * r.z) / p.wide, (dx * r.z - dz * r.x) / p.long) < edge;
  });

/** Whether nothing can be left standing here: a wheel has been over it, or water. */
export const flattened = (x: number, z: number): boolean => HAULED.some((w) => Math.abs(offWay(w, x, z).d - AXLE) < 0.15) || pooled(x, z, 0.95);

interface Mark {
  x: number;
  z: number;
  yaw: number;
  kind: number;
  /** Half its length and half its width. A left boot is a right boot with its width the other way round. */
  long: number;
  wide: number;
  deep: number;
  seed: number;
}

const VERT = /* glsl */ `
attribute vec4 iAt;
attribute vec4 iSize;
varying vec2 vP;
varying vec2 vW;
flat varying vec3 vOf;
void main() {
  vP = position.xy * 1.45;
  vec2 f = vec2(sin(iAt.z), cos(iAt.z));
  vec2 w = iAt.xy + f * vP.y * iSize.x + vec2(-f.y, f.x) * vP.x * iSize.y;
  vW = w;
  vOf = vec3(iAt.w, iSize.z, iSize.w);
  gl_Position = vec4(w / ${SPREAD.toFixed(2)}, 0.0, 1.0);
}`;

/** Red is pressed down, green is wet, blue is pushed up, and alpha is down to the bare earth. */
const FRAG = /* glsl */ `
varying vec2 vP;
varying vec2 vW;
flat varying vec3 vOf;
float rand(vec2 p) { return fract(sin(dot(p, vec2(12.9898, 78.233))) * 43758.5453); }
float soft(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  return mix(mix(rand(i), rand(i + vec2(1.0, 0.0)), f.x), mix(rand(i + vec2(0.0, 1.0)), rand(i + 1.0), f.x), f.y);
}
void main() {
  float deep = vOf.y;
  float seed = vOf.z;
  vec4 o = vec4(0.0);
  if (vOf.x < 0.5) {
    // The sole, wide at the ball of the foot, and the heel.
    float sole = length(vec2((vP.x - 0.1) / (0.72 + 0.16 * vP.y), (vP.y - 0.34) / 0.64));
    float heel = length(vec2(vP.x / 0.66, (vP.y + 0.66) / 0.33));
    float d = min(sole, heel);
    float press = max(smoothstep(1.12, 0.78, sole) * (0.72 + 0.28 * smoothstep(-0.1, 0.8, vP.y)), smoothstep(1.16, 0.74, heel));
    float rim = smoothstep(0.98, 1.2, d) * smoothstep(1.62, 1.25, d);
    o = vec4(press, 0.0, rim * 0.62, press * 0.75 + rim * 0.2) * deep;
  } else if (vOf.x < 1.5) {
    float n = soft(vW * 1.9 + seed);
    float fine = soft(vW * 7.0 + seed);
    float w = abs(vP.x + (n - 0.5) * 0.5);
    float ends = smoothstep(1.4, 1.0, abs(vP.y));
    // Here it bit, and there it rode over the top and you would hardly know.
    ends *= mix(0.06, 1.0, smoothstep(0.3, 0.66, soft(vW * 0.85 + seed * 2.0) * 0.8 + n * 0.2));
    float press = smoothstep(1.0, 0.45, w) * (0.5 + 0.5 * fine) * ends;
    float rim = smoothstep(0.78, 1.02, w) * smoothstep(1.42, 1.1, w) * (0.45 + 0.75 * fine) * ends;
    o = vec4(press * deep, press * (0.12 + 0.2 * n), rim * deep * 0.75, max(press, rim * 0.8) * smoothstep(0.1, 0.4, deep));
  } else if (vOf.x < 2.5) {
    float n = soft(vW * 1.7 + seed) * 0.65 + soft(vW * 4.1 + seed) * 0.35;
    float wet = 1.0 - length(vP) * 0.82 + (n - 0.5) * 0.62;
    o = vec4(smoothstep(0.1, 0.5, wet) * 0.5, clamp(wet * 1.25, 0.0, 1.0), 0.0, smoothstep(-0.05, 0.25, wet));
  } else if (vOf.x > 3.5) {
    // Two toes, and the mud that came up between them.
    vec2 toe = vec2((abs(vP.x) - 0.5) / (0.42 + 0.1 * vP.y), vP.y / 0.9);
    float d = length(toe);
    float press = smoothstep(1.15, 0.7, d);
    o = vec4(press, press * 0.2, smoothstep(0.95, 1.2, d) * smoothstep(1.7, 1.25, d) * 0.55, press * 0.8) * deep;
  } else {
    // Somebody came down here all at once.
    float n = soft(vW * 5.0 + seed);
    float d = length(vP) + (n - 0.5) * 0.45;
    o = vec4(smoothstep(1.0, 0.45, d) * (0.4 + 0.6 * n), 0.0, smoothstep(0.8, 1.02, d) * smoothstep(1.4, 1.1, d) * 0.8, smoothstep(1.15, 0.6, d) * 0.8) * deep;
  }
  gl_FragColor = clamp(o, 0.0, 1.0);
}`;

const MOST = 4000;

export class Tracks {
  private readonly map = new THREE.WebGLRenderTarget(DOTS, DOTS, { depthBuffer: false, generateMipmaps: true, minFilter: THREE.LinearMipmapLinearFilter, magFilter: THREE.LinearFilter, anisotropy: 8 });
  private readonly scene = new THREE.Scene();
  private readonly cam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
  private readonly at = new THREE.InstancedBufferAttribute(new Float32Array(MOST * 4), 4);
  private readonly size = new THREE.InstancedBufferAttribute(new Float32Array(MOST * 4), 4);
  private readonly geo = new THREE.InstancedBufferGeometry();
  private wet: Mark[] = [];
  private wipe = true;
  private wait = 0;
  private drop = 0;

  constructor() {
    const { geo } = this;
    geo.setAttribute('position', new THREE.Float32BufferAttribute([-1, -1, 0, 1, -1, 0, -1, 1, 0, 1, 1, 0], 3));
    geo.setIndex([0, 1, 2, 1, 3, 2]);
    geo.setAttribute('iAt', this.at);
    geo.setAttribute('iSize', this.size);
    // Whatever is deepest stays: a footprint in a footprint is still only a footprint.
    const m = new THREE.Mesh(
      geo,
      new THREE.ShaderMaterial({ vertexShader: VERT, fragmentShader: FRAG, side: THREE.DoubleSide, depthTest: false, depthWrite: false, transparent: true, blending: THREE.CustomBlending, blendEquation: THREE.MaxEquation, blendSrc: THREE.OneFactor, blendDst: THREE.OneFactor }),
    );
    m.frustumCulled = false;
    this.scene.add(m);
    night.uMarks.value = this.map.texture;
  }

  /** Before anything has happened tonight: the wagon, the wet, and how everybody got to where they are standing. */
  begin(world: World): void {
    this.wet = [];
    this.wipe = true;
    HAULED.forEach((way, k) => {
      for (let i = 0; i < way.length - 1; i++) {
        const a = way[i] as (typeof way)[number];
        const b = way[i + 1] as (typeof way)[number];
        const long = Math.hypot(b.x - a.x, b.z - a.z);
        const yaw = Math.atan2(b.x - a.x, b.z - a.z);
        const r = rightOf(yaw);
        for (const s of [-1, 1]) this.put({ x: (a.x + b.x) / 2 + r.x * AXLE * s, z: (a.z + b.z) / 2 + r.z * AXLE * s, yaw, kind: RUT, long: long * 0.62, wide: 0.098, deep: k === 0 ? 0.82 : 1, seed: k * 9 + s });
      }
    });
    // What pulled it went in front, in no hurry, and put its back feet down where its front ones had been.
    HAULED.forEach((way, k) => {
      let gone = 0;
      let next = 0.3;
      let n = k * 400;
      for (let i = 0; i < way.length - 1; i++) {
        const a = way[i] as (typeof way)[number];
        const b = way[i + 1] as (typeof way)[number];
        const long = Math.hypot(b.x - a.x, b.z - a.z);
        const yaw = Math.atan2(b.x - a.x, b.z - a.z);
        const r = rightOf(yaw);
        for (; next < gone + long; next += 0.47 + 0.12 * hash(n + 6100)) {
          const u = (next - gone) / long;
          const side = (n++ % 2 ? 1 : -1) * (0.17 + 0.07 * hash(n + 6000));
          for (const back of [0, 0.09 + 0.1 * hash(n + 6200)])
            this.put({ x: a.x + (b.x - a.x) * u + r.x * side - Math.sin(yaw) * back, z: a.z + (b.z - a.z) * u + r.z * side - Math.cos(yaw) * back, yaw: yaw + (hash(n + 6300) - 0.5) * 0.35, kind: HOOF, long: 0.075, wide: 0.066, deep: 0.45 + 0.5 * hash(n + 6400), seed: n });
        }
        gone += long;
      }
    });
    STANDING.forEach((p, i) => this.put({ ...p, kind: POOL, deep: 1, seed: i * 3.7 }));
    // They came in at the gate, one behind another, and went round the fire to where they are.
    [...world.people.filter((p) => p.kind === 'recruit').map((p) => p.pos), ...world.heroes.map((h) => h.pos)].forEach((to, i) => this.cameIn(to, i));
    // And somebody has been to and fro with the wood.
    for (let i = 0; i < 150; i++) {
      const a = hash(i + 5200) * 6.28;
      const d = 1.9 + hash(i + 5300) ** 1.4 * 5;
      this.boot(Math.sin(a) * d, Math.cos(a) * d, hash(i + 5400) * 6.28, i % 2, 1, 0.55);
    }
  }

  private cameIn(to: { x: number; z: number }, i: number): void {
    const g = PLACE.gate;
    const from = { x: g.x - 0.8 + (hash(i + 5000) - 0.5) * 1.9, z: g.z - 1.2 + (hash(i + 5010) - 0.5) * 1.2 };
    // The middle of the way there, pushed out if it would have gone through the fire.
    const mid = { x: (from.x + to.x) / 2, z: (from.z + to.z) / 2 };
    const dx = to.x - from.x;
    const dz = to.z - from.z;
    const len = Math.hypot(dx, dz);
    const off = (from.x * dz - from.z * dx) / len;
    const side = off >= 0 ? 1 : -1;
    const push = side * Math.max(0, 4.6 - Math.abs(off)) * 1.9;
    mid.x += (dz / len) * push + (hash(i + 5020) - 0.5) * 2;
    mid.z -= (dx / len) * push - (hash(i + 5030) - 0.5) * 2;
    const n = Math.floor((len + Math.abs(push) * 0.5) / 0.82);
    for (let k = 0; k < n; k++) {
      const t = k / n;
      const at = (u: number, a: number, b: number, c: number): number => (1 - u) ** 2 * a + 2 * u * (1 - u) * b + u * u * c;
      const x = at(t, from.x, mid.x, to.x);
      const z = at(t, from.z, mid.z, to.z);
      const yaw = Math.atan2(at(t + 0.02, from.x, mid.x, to.x) - x, at(t + 0.02, from.z, mid.z, to.z) - z) + (hash(i * 40 + k) - 0.5) * 0.24;
      const r = rightOf(yaw);
      const s = k % 2 ? 1 : -1;
      if (Math.hypot(x, z) > 1.8) this.boot(x + r.x * 0.1 * s, z + r.z * 0.1 * s, yaw, k % 2, 1, 0.85);
    }
  }

  private put(m: Mark): void {
    if (Math.max(Math.abs(m.x), Math.abs(m.z)) < SPREAD) this.wet.push(m);
  }

  private boot(x: number, z: number, yaw: number, side: number, size: number, deep: number): void {
    this.put({ x, z, yaw: yaw + (side ? -0.12 : 0.12), kind: BOOT, long: 0.158 * size, wide: (side ? -1 : 1) * 0.068 * size, deep, seed: 0 });
  }

  /** Somebody has put a foot down. `side` is 0 for the left. */
  step(x: number, y: number, z: number, yaw: number, side: number, size: number, hard: number): void {
    if (Math.abs(y - ground(x, z)) > 0.16) return;
    // Water closes over it again.
    if (pooled(x, z)) this.plash(x, z);
    else this.boot(x, z, yaw, side, size, hard);
  }

  /** Rings, going outwards. */
  private plash(x: number, z: number): void {
    (night.uPlash.value[this.drop++ % PLASHES] as THREE.Vector3).set(x, z, night.uTime.value);
  }

  event(world: World, e: SimEvent): void {
    const fell = (p: { x: number; z: number }, r: number, deep: number): void => this.put({ x: p.x, z: p.z, yaw: hash(p.x * 7) * 6.28, kind: FALL, long: r * 1.25, wide: r * 0.8, deep, seed: p.x * 3 + p.z });
    if (e.type === 'thump') {
      const p = world.people.find((q) => q.id === e.who);
      if (p && pooled(p.pos.x, p.pos.z)) this.plash(p.pos.x, p.pos.z);
      else if (p) fell(p.pos, 0.62, 0.8);
    } else if (e.type === 'fall') {
      const h = world.heroes[e.hero];
      if (h) fell(h.pos, 0.6, 0.8);
    } else if (e.type === 'slam') fell(e, e.r * 0.42, 1);
  }

  /** Ten times a second is as often as anybody could see. */
  flush(r: THREE.WebGLRenderer, now: number): void {
    if (!this.wipe && (this.wet.length === 0 || now < this.wait)) return;
    this.wait = now + 0.1;
    const some = this.wet.splice(0, MOST);
    some.forEach((m, i) => {
      this.at.setXYZW(i, m.x, m.z, m.yaw, m.kind);
      this.size.setXYZW(i, m.long, m.wide, m.deep, m.seed);
    });
    for (const a of [this.at, this.size]) {
      a.clearUpdateRanges();
      a.addUpdateRange(0, some.length * 4);
      a.needsUpdate = true;
    }
    this.geo.instanceCount = some.length;
    const auto = r.autoClear;
    const clear = r.getClearAlpha();
    const was = r.getRenderTarget();
    r.autoClear = false;
    r.setRenderTarget(this.map);
    if (this.wipe) {
      r.setClearAlpha(0);
      r.clear();
      r.setClearAlpha(clear);
    }
    this.wipe = false;
    r.render(this.scene, this.cam);
    r.setRenderTarget(was);
    r.autoClear = auto;
  }
}

