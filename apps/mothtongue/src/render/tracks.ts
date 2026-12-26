// What has been written on the ground: where the wagon has been, where the wet lies, and where everybody has
// put their feet tonight. It is one big picture of the field from straight above, and one long one of the road
// unrolled, and nothing is ever rubbed out of either of them. There is a third, of a hill, and that is another story.

import { FORD, HEM, TRACK, gap, gapYaw, inGap, uplandY, wetAt } from '../sim/upland.ts';
import * as THREE from 'three';
import { FIELD, PLACE, ground } from '../sim/bonfire.ts';
import { BELL, HOUSES as HOMES, LANE as DOWN, STREAM, STREET, TABLE, hillY } from '../sim/hill.ts';
import type { SimEvent, World } from '../sim/types.ts';
import { HOME, STOPS } from '../sim/souls.ts';
import { jointAt } from '../sim/country.ts';
import { MILES, milesAt, treadY } from '../sim/valley.ts';
import { bend, offWay, rightOf, smooth, wrap } from '../sim/vec.ts';
import { WHEEL } from './bank.ts';
import { stationAt, unroll } from './lane.ts';
import { hash } from './noise.ts';
import { LANE, PLASHES, night } from './paint.ts';
import { dots } from './pocket.ts';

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
  [1, 0.17, 1, 1.9, 0.27],
  [1, 0.24, 0, 1.25, 0.72],
  [1, 0.56, -1, 1.7, 0.24],
  [0, 0.17, 1, 1.7, 0.25],
  [0, 0.3, -1, 2.0, 0.27],
  [0, 0.42, 0, 1.2, 0.66],
  [0, 0.52, 1, 1.6, 0.24],
  [0, 0.61, -1, 1.5, 0.26],
  [0, 0.71, 1, 1.8, 0.28],
  [0, 0.79, 0, 1.0, 0.62],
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

/** And on the road: how many metres along it, how far to the river's side, how long and how wide. There is one in front of everybody who has a light. */
const WET_ROAD: readonly (readonly [number, number, number, number])[] = [
  [5.2, 0.68, 1.5, 0.24],
  [9.6, -0.72, 1.2, 0.22],
  ...STOPS.map((s, i): [number, number, number, number] => [milesAt(s.at) + [1.1, 1.5, 0.9, 1.3, 0.2, 1.2][i]!, s.off < 0 ? -0.74 : 0.74, 1.7 + 0.6 * hash(i + 810), 0.25 + 0.08 * hash(i + 815)]),
  [27.4, 0.62, 2.1, 0.27],
  [31.2, -0.74, 2.3, 0.23],
  [36.4, 0.72, 1.7, 0.24],
  [41.6, -0.7, 1.9, 0.25],
  [49.4, 0.7, 2.6, 0.27],
  [53.0, -0.68, 2.3, 0.3],
  [54.1, 0.74, 1.5, 0.22],
  [59.6, 0.72, 2.0, 0.25],
  [61.4, -0.72, 2.4, 0.26],
  [65.8, 0.72, 2.2, 0.26],
  [87.6, 0.68, 1.9, 0.3],
  [89.9, -0.7, 1.4, 0.26],
];
/** How well it lies there: not at all, on a hill. */
const lies = (miles: number): number => {
  const y = (d: number): number => { const s = stationAt(jointAt(miles + d)); return treadY(s.x, s.z); };
  return 1 - 0.55 * smooth((Math.abs(y(0.9) - y(-0.9)) / 1.8 - 0.03) / 0.04);
};
const onRoad = (miles: number, off: number): { x: number; z: number; yaw: number } => {
  const s = stationAt(jointAt(miles));
  return { x: s.x - Math.cos(s.yaw) * off, z: s.z + Math.sin(s.yaw) * off, yaw: s.yaw };
};

const STANDING = [...POOLS.map(pool), ...WET_ROAD.map(([miles, off, long, wide]) => ({ ...onRoad(miles, off), long, wide }))];

/** Whether this is under water. */
export const pooled = (x: number, z: number, edge = 0.75): boolean =>
  STANDING.some((p) => {
    const r = rightOf(p.yaw);
    const [dx, dz] = [x - p.x, z - p.z];
    return Math.hypot((dx * r.x + dz * r.z) / p.wide, (dx * r.z - dz * r.x) / p.long) < edge;
  });

/** Whether nothing can be left standing here: a wheel has been over it, or water. */
export const flattened = (x: number, z: number): boolean => HAULED.some((w) => Math.abs(offWay(w, x, z).d - AXLE) < 0.15) || pooled(x, z, 0.95);

/** The village street and the lane down to the water, before anybody has done anything about it. */
const VILLAGE = [STREET, DOWN] as const;
/** As much of the hill as anybody walks about on, and then the bank they come out on. */
const ON_THE_HILL = { x0: -64.5, x1: 32, z0: -18.4, z1: 20 } as const;
const FAR_BANK = { x0: -132, x1: -82, z0: -29.5, z1: 6.5 } as const;
/** From the ford, over the top, and round as far as where the road goes down off it. */
const ON_THE_MOOR = { x0: -142, x1: -28, z0: -60, z1: 25.5 } as const;
const framed = (b: { x0: number; x1: number; z0: number; z1: number }): THREE.Vector4 =>
  new THREE.Vector4(2 / (b.x1 - b.x0), 2 / (b.z1 - b.z0), -(b.x1 + b.x0) / (b.x1 - b.x0), -(b.z1 + b.z0) / (b.z1 - b.z0));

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
uniform vec4 uSheet;
void main() {
  vP = position.xy * 1.45;
  vec2 f = vec2(sin(iAt.z), cos(iAt.z));
  vec2 w = iAt.xy + f * vP.y * iSize.x + vec2(-f.y, f.x) * vP.x * iSize.y;
  vW = w;
  vOf = vec3(iAt.w, iSize.z, iSize.w);
  gl_Position = vec4(w * uSheet.xy + uSheet.zw, 0.0, 1.0);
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
    float n = soft(vW * 1.4 + seed) * 0.5 + soft(vW * 3.7 + seed) * 0.32 + soft(vW * 9.0 + seed) * 0.18;
    float wet = min(0.94 - length(vP) * 0.8 + (n - 0.5) * 1.25, (1.42 - length(vP)) * 2.2);
    // On a hill it doesn't stay. It only leaves things wet.
    o = vec4(smoothstep(0.1, 0.5, wet) * 0.45, clamp(wet * 1.15, 0.0, 1.0) * deep, 0.0, smoothstep(-0.05, 0.25, wet));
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

/** One of the two pictures. */
interface Sheet {
  map: THREE.WebGLRenderTarget;
  /** What turns metres into the sides of it. */
  frame: THREE.Vector4;
  wet: Mark[];
}
const sheet = (w: number, h: number, frame: THREE.Vector4): Sheet => ({
  map: new THREE.WebGLRenderTarget(dots(w), dots(h), { depthBuffer: false, generateMipmaps: true, minFilter: THREE.LinearMipmapLinearFilter, magFilter: THREE.LinearFilter, anisotropy: 8 }),
  frame,
  wet: [],
});

export class Tracks {
  private readonly field = sheet(DOTS, DOTS, new THREE.Vector4(1 / SPREAD, 1 / SPREAD, 0, 0));
  private readonly road = sheet(DOTS * 2, 160, new THREE.Vector4(2 / LANE.long, 2 / LANE.wide, -1, 0));
  private readonly frame = { value: this.field.frame };
  private readonly scene = new THREE.Scene();
  private readonly cam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
  private readonly at = new THREE.InstancedBufferAttribute(new Float32Array(MOST * 4), 4);
  private readonly size = new THREE.InstancedBufferAttribute(new Float32Array(MOST * 4), 4);
  private readonly geo = new THREE.InstancedBufferGeometry();
  private wipe = true;
  private wait = 0;
  private drop = 0;
  /** The hill, for as long as there is one; and whether it is the other one. */
  private moors = false;
  private hill: Sheet | null = null;
  /** Everything that has been trodden into it since it was a cloth, and how far that has got. */
  private readonly hers: Mark[] = [];
  private keeping = false;
  private readonly cloth = { x: 0, z: 0, r: 0, at: 0 };
  private readonly rubber: THREE.Mesh<THREE.CircleGeometry, THREE.ShaderMaterial>;

  constructor() {
    const { geo } = this;
    geo.setAttribute('position', new THREE.Float32BufferAttribute([-1, -1, 0, 1, -1, 0, -1, 1, 0, 1, 1, 0], 3));
    geo.setIndex([0, 1, 2, 1, 3, 2]);
    geo.setAttribute('iAt', this.at);
    geo.setAttribute('iSize', this.size);
    // Whatever is deepest stays: a footprint in a footprint is still only a footprint.
    const m = new THREE.Mesh(
      geo,
      new THREE.ShaderMaterial({ uniforms: { uSheet: this.frame }, vertexShader: VERT, fragmentShader: FRAG, side: THREE.DoubleSide, depthTest: false, depthWrite: false, transparent: true, blending: THREE.CustomBlending, blendEquation: THREE.MaxEquation, blendSrc: THREE.OneFactor, blendDst: THREE.OneFactor }),
    );
    m.frustumCulled = false;
    this.rubber = new THREE.Mesh(
      new THREE.CircleGeometry(1, 180),
      new THREE.ShaderMaterial({
        uniforms: { uSheet: this.frame, uRound: { value: new THREE.Vector3() } },
        vertexShader: 'uniform vec4 uSheet; uniform vec3 uRound; void main() { gl_Position = vec4((uRound.xy + position.xy * uRound.z) * uSheet.xy + uSheet.zw, 0.0, 1.0); }',
        fragmentShader: 'void main() { gl_FragColor = vec4(0.0); }',
        side: THREE.DoubleSide,
        depthTest: false,
        depthWrite: false,
        blending: THREE.NoBlending,
      }),
    );
    this.rubber.frustumCulled = false;
    this.rubber.renderOrder = -1;
    this.rubber.visible = false;
    this.scene.add(this.rubber, m);
    night.uMarks.value = this.field.map.texture;
    night.uLane.value = this.road.map.texture;
  }

  /** Before anything has happened tonight: the wagon, the wet, and how everybody got to where they are standing. */
  begin(world: World): void {
    this.field.wet = [];
    this.road.wet = [];
    this.wipe = true;
    if (world.first || world.upland) {
      // There is a good deal of it, and nobody is going to be walking about on it. It will come back if somebody does.
      this.field.map.dispose();
      if (this.hill && this.moors !== (world.upland !== null)) {
        this.hill.map.dispose();
        this.hill = null;
      }
      this.moors = world.upland !== null;
      return this.moors ? this.moor(world) : this.village();
    }
    this.hill?.map.dispose();
    this.hill = null;
    night.uMarks.value = this.field.map.texture;
    night.uFrame.value.copy(this.field.frame);
    this.roadBefore();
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

  /** The village: one cart, everybody who has ever lived there, and a hen. */
  private village(): void {
    this.hill ??= sheet(3584, 1408, framed(ON_THE_HILL));
    this.hill.wet = [];
    this.hill.frame.copy(framed(ON_THE_HILL));
    this.hers.length = 0;
    this.keeping = false;
    Object.assign(this.cloth, { r: 0, at: 0 });
    night.uMarks.value = this.hill.map.texture;
    night.uFrame.value.copy(this.hill.frame);
    let n = 0;
    VILLAGE.forEach((way, k) => {
      let gone = 0;
      for (let i = 0; i < way.length - 1; i++) {
        const [a, b] = [way[i]!, way[i + 1]!];
        const long = Math.hypot(b.x - a.x, b.z - a.z);
        const yaw = Math.atan2(b.x - a.x, b.z - a.z);
        const r = rightOf(yaw);
        const lean = Math.sin((gone + k * 40) * 0.31) * 0.09;
        for (const s of [-1, 1])
          if (k > 0 || gone > 6.4) this.put({ x: (a.x + b.x) / 2 + r.x * (0.62 * s + lean), z: (a.z + b.z) / 2 + r.z * (0.62 * s + lean), yaw, kind: RUT, long: long * 0.62, wide: 0.095, deep: k ? 0.9 : 0.7, seed: k * 11 + s });
        for (let u = 0; u < 1; u += 0.36 / long) {
          n++;
          const [side, on] = [(hash(n + 8100) - 0.5) * (k ? 2.1 : 2.9), u + hash(n + 8200) * 0.1];
          this.boot(a.x + (b.x - a.x) * on + r.x * side, a.z + (b.z - a.z) * on + r.z * side, yaw + (n % 3 ? Math.PI : 0) + (hash(n + 8300) - 0.5) * 0.6, n % 2, 0.62 + 0.5 * hash(n + 8400), 0.35 + 0.45 * hash(n + 8500));
        }
        gone += long;
      }
    });
    // In and out of every door, and round and round whatever is going on on the green.
    const about = (x: number, z: number, wide: number, many: number, yaw = NaN): void => {
      for (let i = 0; i < many; i++) {
        n++;
        const a = hash(n + 8600) * 6.283;
        const d = wide * Math.sqrt(hash(n + 8700));
        this.boot(x + Math.sin(a) * d, z + Math.cos(a) * d, Number.isNaN(yaw) ? hash(n + 8800) * 6.283 : yaw + (n % 2 ? Math.PI : 0) + (hash(n + 8800) - 0.5) * 0.8, n % 2, 0.62 + 0.5 * hash(n + 8900), 0.3 + 0.4 * hash(n + 9000));
      }
    };
    for (const h of Object.values(HOMES)) about(h.x + Math.sin(h.yaw) * (h.hz + 1.3), h.z + Math.cos(h.yaw) * (h.hz + 1.3), 1.5, 34, h.yaw);
    about(TABLE.x, TABLE.z + 1.3, 1.9, 60);
    about(BELL.x, BELL.z, 2.1, 60);
    about(10.2, 3.4, 2.4, 40);
  }

  /** The top of the hill: every cart that ever had to stop there, and everybody who has got out to see what the matter was. */
  private moor(world: World): void {
    this.hill ??= sheet(3072, 2304, framed(ON_THE_MOOR));
    this.hill.wet = [];
    this.hill.frame.copy(framed(ON_THE_MOOR));
    this.hers.length = 0;
    this.keeping = false;
    Object.assign(this.cloth, { r: 0, at: 0 });
    night.uMarks.value = this.hill.map.texture;
    night.uFrame.value.copy(this.hill.frame);
    let n = 0;
    let gone = 0;
    for (let i = 0; i < TRACK.length - 1; i++) {
      const [a, b] = [TRACK[i]!, TRACK[i + 1]!];
      const long = Math.hypot(b.x - a.x, b.z - a.z);
      const yaw = Math.atan2(b.x - a.x, b.z - a.z);
      const r = rightOf(yaw);
      const lean = Math.sin(gone * 0.27) * 0.1;
      const on = inGap(a);
      const wet = Math.abs(on.s - FORD.s) < FORD.half + 1.2;
      const his = Math.abs(on.s + 1.4) < 4.4;
      if (!wet && !his) for (const s of [-1, 1]) this.put({ x: (a.x + b.x) / 2 + r.x * (0.66 * s + lean), z: (a.z + b.z) / 2 + r.z * (0.66 * s + lean), yaw, kind: RUT, long: long * 0.62, wide: 0.1, deep: 0.72, seed: 57 + s });
      if (!wet && !his)
        for (let u = 0; u < 1; u += 0.42 / long) {
          n++;
          const [side, k] = [(hash(n + 8100) - 0.5) * (on.s > -28 && on.s < -8 ? 4.6 : 2.2), u + hash(n + 8200) * 0.1];
          this.boot(a.x + (b.x - a.x) * k + r.x * side, a.z + (b.z - a.z) * k + r.z * side, yaw + (n % 5 ? 0 : Math.PI) + (hash(n + 8300) - 0.5) * 0.6, n % 2, 0.7 + 0.45 * hash(n + 8400), 0.25 + 0.4 * hash(n + 8500));
        }
      gone += long;
    }
    const about = (s: number, q: number, wide: number, many: number): void => {
      const p = gap(s, q);
      for (let i = 0; i < many; i++) {
        n++;
        const [a, d] = [hash(n + 8600) * 6.283, wide * Math.sqrt(hash(n + 8700))];
        this.boot(p.x + Math.sin(a) * d, p.z + Math.cos(a) * d, hash(n + 8800) * 6.283, n % 2, 0.62 + 0.5 * hash(n + 8900), 0.3 + 0.45 * hash(n + 9000));
      }
    };
    about(-12, 0.3, 1.9, 40);
    about(HEM.green.s, HEM.green.q + 1.4, 3.6, 90);
    about(HEM.well.s, HEM.well.q, 1.7, 40);
    // Where he keeps his feet, and where they have been.
    for (const [s, q, turn, deep] of [[-4.0, 2.5, 0.2, 1], [-4.0, -1.5, -0.2, 1], [-4.5, 2.1, 0.5, 0.6], [-4.7, -1.0, 0.1, 0.6], [-3.4, 3.0, 0.0, 0.55]] as const) {
      const p = gap(s, q);
      this.put({ x: p.x, z: p.z, yaw: gapYaw(Math.PI + turn), kind: BOOT, long: 1.35, wide: (q > 0 ? 1 : -1) * 0.62, deep, seed: 0 });
    }
    void world;
  }

  /** Everything nearer to there than that has come up blank, and the only marks on it are the ones she has made since. */
  blank(x: number, z: number, front: number): void {
    this.keeping = true;
    Object.assign(this.cloth, { x, z, r: Math.max(0, front - 1.6) });
  }
  /** She has got out on the other side of the river. */
  across(): void {
    if (!this.hill) return;
    this.hill.wet = [];
    this.hers.length = 0;
    this.keeping = false;
    this.cloth.r = 0;
    this.hill.frame.copy(framed(FAR_BANK));
    night.uFrame.value.copy(this.hill.frame);
    this.wipe = true;
  }

  private put(m: Mark): void {
    if (this.hill) {
      const f = this.hill.frame;
      if (Math.max(Math.abs(m.x * f.x + f.z), Math.abs(m.z * f.y + f.w)) > 0.995) return;
      this.hill.wet.push(m);
      if (this.keeping) this.hers.push(m);
      return;
    }
    if (Math.max(Math.abs(m.x), Math.abs(m.z)) < SPREAD) this.field.wet.push(m);
    else if (m.x < 0 && m.z < 0) {
      const at = unroll(m.x, m.z);
      if (at) this.road.wet.push({ ...m, x: at.miles, z: at.off, yaw: wrap(m.yaw - at.yaw) + Math.PI / 2 });
    }
  }

  /** The road, before tonight: every cart there has ever been, the wet, and whoever went home early. */
  private roadBefore(): void {
    const end = HOME - 0.4;
    let n = 9000;
    for (let miles = 1.2; miles < end; miles += 0.74) {
      // Nobody drives straight, but everybody drives where the last one did.
      const lean = Math.sin(miles * 0.33) * 0.05 + Math.sin(miles * 0.11 + 2) * 0.07;
      for (const s of [-1, 1]) this.put({ ...onRoad(miles, WHEEL * s + lean), kind: RUT, long: 0.52, wide: 0.105, deep: 0.95, seed: 31 + s });
      // And now and then one of them pulled over.
      const over = Math.sin(miles * 0.21 + 1);
      if (over > 0.55) for (const s of [-1, 1]) this.put({ ...onRoad(miles, WHEEL * s + lean + (over - 0.5) * 0.9), kind: RUT, long: 0.52, wide: 0.08, deep: 0.55, seed: 47 + s });
    }
    for (let miles = 1.4; miles < end; miles += 0.43 + 0.2 * hash(n)) {
      n++;
      const p = onRoad(miles, (n % 2 ? 1 : -1) * (0.16 + 0.09 * hash(n + 100)));
      this.put({ ...p, yaw: p.yaw + (hash(n + 200) - 0.5) * 0.35 + (hash(n + 350) < 0.4 ? Math.PI : 0), kind: HOOF, long: 0.075, wide: 0.066, deep: 0.4 + 0.5 * hash(n + 300), seed: n });
    }
    for (let i = 0; i < 260; i++) {
      const p = onRoad(1 + hash(i + 7100) * (end - 1), (hash(i + 7400) - 0.5) * 2.5);
      if (!pooled(p.x, p.z)) this.boot(p.x, p.z, p.yaw + (i % 3 ? Math.PI : 0) + (hash(i + 7700) - 0.5) * 0.5, i % 2, 0.9 + 0.3 * hash(i + 7800), 0.35 + 0.4 * hash(i + 7900));
    }
    WET_ROAD.forEach(([miles, off, long, wide], i) => this.put({ ...onRoad(miles, off), long, wide, kind: POOL, deep: lies(miles), seed: 70 + i * 3.1 }));
    void MILES;
  }

  private boot(x: number, z: number, yaw: number, side: number, size: number, deep: number): void {
    this.put({ x, z, yaw: yaw + (side ? -0.12 : 0.12), kind: BOOT, long: 0.158 * size, wide: (side ? -1 : 1) * 0.068 * size, deep, seed: 0 });
  }

  /** Somebody has put a foot down. `side` is 0 for the left. */
  step(x: number, y: number, z: number, yaw: number, side: number, size: number, hard: number): void {
    if (this.hill) {
      const lies = this.moors ? uplandY(x, z) : hillY(x, z);
      if (this.moors ? wetAt(x, z) > 0 : lies < STREAM + 0.03) this.plash(x, z);
      else if (Math.abs(y - lies) < 0.16) this.boot(x, z, yaw, side, size, hard);
      return;
    }
    if (Math.abs(y - (Math.hypot(x, z) < FIELD ? ground(x, z) : treadY(x, z))) > 0.16) return;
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
    const { hill, cloth, rubber } = this;
    const rub = hill !== null && cloth.r - cloth.at > 0.25;
    if (!this.wipe && !rub && ([this.field, this.road, hill].every((s) => !s?.wet.length) || now < this.wait)) return;
    this.wait = now + 0.1;
    if (hill) {
      if (rub) {
        (rubber.material.uniforms.uRound!.value as THREE.Vector3).set(cloth.x, cloth.z, cloth.r);
        cloth.at = cloth.r;
        // Hers go back on.
        hill.wet.push(...this.hers.filter((m) => !hill.wet.includes(m)));
      }
      rubber.visible = rub;
      while (hill.wet.length > 0 || rubber.visible || this.wipe) {
        this.print(r, hill);
        this.wipe = rubber.visible = false;
      }
      return;
    }
    for (const s of [this.field, this.road]) if (this.wipe || s.wet.length > 0) this.print(r, s);
    this.wipe = false;
  }

  private print(r: THREE.WebGLRenderer, onto: Sheet): void {
    const some = onto.wet.splice(0, MOST);
    this.frame.value = onto.frame;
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
    r.setRenderTarget(onto.map);
    if (this.wipe) {
      r.setClearAlpha(0);
      r.clear();
      r.setClearAlpha(clear);
    }
    r.render(this.scene, this.cam);
    r.setRenderTarget(was);
    r.autoClear = auto;
  }
}

