// The next town, a long way off: a road down to it, a few roofs by the water, and who is still up.

import * as THREE from 'three';
import { ROAD } from '../sim/bonfire.ts';
import { clamp, lerp, offWay, smooth } from '../sim/vec.ts';
import { WATER, landY, offRiver } from '../sim/lie.ts';
import { fbm3, hash } from './noise.ts';
import { PANES, houseOf } from '../sculpt/house.ts';
import { pack } from '../sculpt/jobs.ts';
import { geometryOf } from '../sculpt/workshop.ts';
import { AIR, night, paint } from './paint.ts';
import { mixTint } from './palette.ts';

export interface House {
  /** 0 lies along the hill; 1 is tall, with its gable to the river. */
  kind?: number;
  x: number;
  y: number;
  z: number;
  yaw: number;
  size: number;
}

/** From the town towards the field, and along the hill. */
const OUT = { x: 0.635, z: 0.772 };
const ALONG = { x: 0.772, z: -0.635 };

/** Up the far bank in rows, each looking over the roof of the one below at whatever is going on across the water. */
export const HOUSES: readonly House[] = ((): House[] => {
  const out: House[] = [];
  const rows = [
    [3, -21, 17, 6],
    [-5, -17, 23, 6],
    [-13, -22, 16, 5],
    [-21, -13, 20, 5],
    [-29, -15, 8, 3],
  ] as const;
  rows.forEach(([back, from, to, n], r) => {
    for (let i = 0; i < n; i++) {
      const k = r * 10 + i;
      const s = lerp(from, to, n > 1 ? i / (n - 1) : 0.5) + (hash(k + 230) - 0.5) * 3.4;
      const b = back + (hash(k + 220) - 0.5) * 3.2;
      const x = -72 + OUT.x * b + ALONG.x * s;
      const z = -91 + OUT.z * b + ALONG.z * s;
      const size = 0.98 + hash(k + 250) * 0.5;
      if (offWay(ROAD, x, z).d < 3.9 * size) continue;
      // The tall ones stand at the back and at the ends, where they are in nobody's light.
      const kind = hash(k + 260) < (r >= 3 ? 0.55 : i === 0 || i === n - 1 ? 0.6 : 0.12) ? 1 : 0;
      out.push({ kind, x, y: landY(x, z) - 0.25, z, yaw: Math.atan2(OUT.x, OUT.z) + (hash(k + 243) - 0.5) * (kind ? 0.6 : 0.9), size });
    }
  });
  return out;
})();

/** Trees by the road, for counting on the way home. None of them stands where it would hide the town. */
export const POPLARS: readonly House[] = [
  [9, 7.5, 1.1],
  [17, -8.5, 0.95],
  [25, 8, 1.2],
  [27, 10.5, 0.9],
  [34, -7, 1.05],
  [41, 5.5, 0.9],
  [44, -5, 0.8],
].map(([i, off, size]) => {
  const a = ROAD[Math.floor(i as number)] as { x: number; z: number };
  const b = ROAD[Math.floor(i as number) + 1] as { x: number; z: number };
  const l = Math.hypot(b.x - a.x, b.z - a.z);
  const x = a.x - ((b.z - a.z) / l) * (off as number);
  const z = a.z + ((b.x - a.x) / l) * (off as number);
  return { x, y: landY(x, z) - 0.1, z, yaw: x, size: size as number };
});

/** Where the road meets the river. */
export const BRIDGE = ((): House => {
  let at = 0;
  ROAD.forEach((p, i) => {
    const q = ROAD[at] as { x: number; z: number };
    if (offRiver(p.x, p.z) < offRiver(q.x, q.z)) at = i;
  });
  const p = ROAD[at] as { x: number; z: number };
  const b = ROAD[at + 1] as { x: number; z: number };
  return { x: p.x, y: WATER - 0.7, z: p.z, yaw: Math.atan2(-(b.z - p.z), b.x - p.x), size: 2 };
})();
/** Up and over. The sculpted bridge has the same back. */
const roadY = (x: number, z: number): number => {
  const d = Math.hypot(x - BRIDGE.x, z - BRIDGE.z) / 9.4;
  return Math.max(landY(x, z) + 0.05, d < 1 ? BRIDGE.y + 0.3 + 2.7 * (1 - d * d) : -99);
};

/** Two ruts with the wet still in them, laid over the country like a strip of old cloth. */
export function makeRoad(): THREE.Mesh {
  const across = [-1.5, -1.12, -0.72, -0.45, 0, 0.45, 0.72, 1.12, 1.5];
  const high = [-0.12, 0.03, -0.035, 0, 0.055, 0, -0.035, 0.03, -0.12];
  const pos: number[] = [];
  const col: number[] = [];
  const surf: number[] = [];
  const bake: number[] = [];
  const idx: number[] = [];
  const n = across.length;
  ROAD.forEach((p, i) => {
    const a = ROAD[Math.max(0, i - 1)] as { x: number; z: number };
    const b = ROAD[Math.min(ROAD.length - 1, i + 1)] as { x: number; z: number };
    const l = Math.hypot(b.x - a.x, b.z - a.z) || 1;
    const sx = -(b.z - a.z) / l;
    const sz = (b.x - a.x) / l;
    across.forEach((o, j) => {
      const rag = j === 0 || j === n - 1 ? (hash(i * 7 + j) - 0.5) * 0.5 : 0;
      const w = o * (1 + 0.12 * Math.sin(i * 0.7)) + rag;
      const x = p.x + sx * w;
      const z = p.z + sz * w;
      const rut = Math.max(0, 1 - Math.abs(Math.abs(o) - 0.72) / 0.3);
      const mid = Math.max(0, 1 - Math.abs(o) / 0.5);
      const out = clamp((Math.abs(o) - 0.9) / 0.6, 0, 1);
      pos.push(x, roadY(x, z) + (high[j] as number), z);
      const m = fbm3(x * 0.8, 3, z * 0.8, 3);
      const mud = mixTint('earth', 'stubble', clamp(0.35 + m * 1.3 - rut * 0.6, 0, 1));
      const grass = mixTint('mossDark', 'moss', clamp(0.5 + m, 0, 1));
      const g = clamp(out + mid * (0.45 + m), 0, 1);
      for (let k = 0; k < 3; k++) col.push(lerp((mud[k] as number) * (1.1 - rut * 0.45), (grass[k] as number) * 0.9, g));
      surf.push(1 - g, 0.92, lerp(0.92, 0.34, rut), lerp(0.4, 0.02, rut));
      bake.push(1 - 0.35 * rut, 0);
      if (i > 0 && j > 0) {
        const q = i * n + j;
        idx.push(q - n - 1, q - n, q - 1, q - 1, q - n, q);
      }
    });
  });
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  g.setAttribute('aSurf', new THREE.Float32BufferAttribute(surf, 4));
  g.setAttribute('aBake', new THREE.Float32BufferAttribute(bake, 2));
  g.setIndex(idx);
  g.computeVertexNormals();
  const nor = g.getAttribute('normal');
  if (nor.getY(4) < 0) {
    for (let i = 0; i < idx.length; i += 3) [idx[i], idx[i + 1]] = [idx[i + 1] as number, idx[i] as number];
    g.setIndex(idx);
    g.computeVertexNormals();
  }
  const m = new THREE.Mesh(g, paint({ ground: true, bump: 1.15, key: 'land' }));
  m.receiveShadow = true;
  return m;
}

/** How many windows any house has. */
const EACH = 4;
const panesOf = (h: House): (typeof PANES)[number] => PANES[h.kind ?? 0] as (typeof PANES)[number];

/** Whether anybody is up behind it. The ones still awake have the time they give up in there instead, backwards; it flares before it goes. */
const LIT = /* glsl */ `
uniform float uWake;
uniform float uBed;
float lit(float when) {
  float since = uWake - when;
  float left = -when - uBed;
  return when < 0.0 ? smoothstep(0.0, 0.2, left) * (1.0 + 0.5 * exp(-abs(left - 0.25) * 9.0) * step(0.0, uBed)) : smoothstep(0.0, 0.16, since) * (1.0 + 0.9 * exp(-max(since, 0.0) * 2.6));
}
`;

/** The town: its houses, and every window in them, lit or not. */
export class Windows {
  readonly houses: THREE.InstancedMesh[];
  readonly mesh: THREE.InstancedMesh<THREE.BufferGeometry, THREE.ShaderMaterial>;
  /** The dark ones, soonest woken first, so that something can fly in at them. */
  readonly asleep: THREE.Vector3[];
  private readonly wake = { value: -1 };
  private readonly bed = { value: -1 };

  constructor() {
    // A pane is cut from paper: five or six snips, never straight.
    const geo = new THREE.BufferGeometry();
    const p: number[] = [0, 0, 0];
    const idx: number[] = [];
    const ring = [[-0.27, -0.34], [0.02, -0.37], [0.28, -0.33], [0.29, 0.02], [0.25, 0.34], [-0.03, 0.38], [-0.28, 0.33], [-0.3, 0]] as const;
    for (const [x, y] of ring) p.push(x, y, 0);
    for (let i = 0; i < ring.length; i++) idx.push(0, 1 + i, 1 + ((i + 1) % ring.length));
    geo.setAttribute('position', new THREE.Float32BufferAttribute(p, 3));
    geo.setIndex(idx);
    const all: { at: THREE.Vector3; when: number }[] = [];
    const count = HOUSES.length * EACH;
    const when = new Float32Array(count * 2);
    // It starts at the top of the bridge and goes up the hill.
    const end = ROAD[ROAD.length - 25] as { x: number; z: number };
    const m = new THREE.Matrix4();
    const house = new THREE.Matrix4();
    const q = new THREE.Quaternion();
    const up = new THREE.Vector3(0, 1, 0);
    const mesh = new THREE.InstancedMesh(
      geo,
      new THREE.ShaderMaterial({
        uniforms: { uTime: night.uTime, uFire: night.uFire, uMoonDir: night.uMoonDir, uAirDark: night.uAirDark, uAirMoon: night.uAirMoon, uWake: this.wake, uBed: this.bed },
        vertexShader: /* glsl */ `
attribute vec2 aWhen;
uniform float uTime;
varying vec3 vCol;
varying vec2 vAt;
varying float vOn;
${AIR}
${LIT}
void main() {
  vec4 p = instanceMatrix * vec4(position, 1.0);
  float on = lit(aWhen.x);
  float gutter = 1.0 + 0.07 * sin(uTime * (3.0 + 4.0 * aWhen.y) + aWhen.y * 40.0) + 0.05 * sin(uTime * 11.0 * (0.6 + aWhen.y) + aWhen.y * 90.0);
  vOn = on * gutter;
  vAt = position.xy;
  vec3 lamp = vec3(4.6, 2.4, 0.72) * (0.75 + 0.5 * aWhen.y) * clamp(vOn, 0.0, 2.0);
  // A light carries further through mist than the wall it is in.
  vCol = throughAir(vec3(0.016, 0.024, 0.05) + lamp * 0.45, p.xyz, cameraPosition) + lamp * 0.55;
  gl_Position = projectionMatrix * viewMatrix * p;
}`,
        fragmentShader: /* glsl */ `
varying vec3 vCol;
varying vec2 vAt;
varying float vOn;
void main() {
  // Brightest low down, where the candle is, and a bar across the middle.
  float bar = smoothstep(0.012, 0.03, abs(vAt.x + 0.01)) * smoothstep(0.012, 0.03, abs(vAt.y - 0.05));
  float k = (0.7 + 0.75 * exp(-dot(vAt + vec2(0.05, 0.16), vAt + vec2(0.05, 0.16)) * 9.0)) * mix(0.25, 1.0, bar);
  gl_FragColor = vec4(vCol * mix(1.0, k, clamp(vOn, 0.0, 1.0)), 1.0);
}`,
      }),
      count,
    );
    HOUSES.forEach((h, i) => {
      house.compose(new THREE.Vector3(h.x, h.y, h.z), q.setFromAxisAngle(up, h.yaw), new THREE.Vector3(h.size, h.size, h.size));
      const late = Math.hypot(h.x - end.x, h.z - end.z);
      panesOf(h).forEach(([x, y, z, a, size], j) => {
        const n = i * EACH + j;
        m.compose(new THREE.Vector3(x, y, z), q.setFromAxisAngle(up, a), new THREE.Vector3(1.35 * size, 1.32 * size, 1)).premultiply(house);
        mesh.setMatrixAt(n, m);
        // One in five is still up. The rest are asleep until there is something worth getting up for.
        when[n * 2] = hash(n * 3 + 11) < 0.2 ? -9 : 0.05 + Math.max(0, late - 4) * 0.05 + hash(n + 61) * 0.7;
        when[n * 2 + 1] = hash(n + 90);
        all.push({ at: new THREE.Vector3().setFromMatrixPosition(m), when: when[n * 2] as number });
      });
    });
    this.asleep = all.filter((w) => w.when >= 0).sort((a, b) => a.when - b.when).map((w) => w.at);
    // If nobody comes, they go one at a time, and the one at the top of the hill sits up longest.
    const still = all.map((w, n) => ({ n, y: w.at.y + hash(n + 17) * 2.5, lit: w.when < 0 })).filter((w) => w.lit).sort((a, b) => a.y - b.y);
    still.forEach((w, i) => (when[w.n * 2] = -0.2 - 3.3 * (i / Math.max(1, still.length - 1)) ** 0.8 - (i === still.length - 1 ? 0.7 : 0)));
    geo.setAttribute('aWhen', new THREE.InstancedBufferAttribute(when, 2));
    mesh.instanceMatrix.needsUpdate = true;
    mesh.computeBoundingSphere();
    this.mesh = mesh;
    this.houses = [0, 1].map((kind) => this.built(kind, when));
  }

  /** All the houses of one kind. The lime round a lit window has some of the light on it. */
  private built(kind: number, when: Float32Array): THREE.InstancedMesh {
    const here = HOUSES.map((h, i) => ({ h, i })).filter(({ h }) => (h.kind ?? 0) === kind);
    const geo = geometryOf(pack(houseOf(kind)));
    geo.deleteAttribute('skinIndex');
    geo.deleteAttribute('skinWeight');
    const lamps = new Float32Array(here.length * 4);
    here.forEach(({ i }, n) => {
      for (let j = 0; j < EACH; j++) lamps[n * 4 + j] = when[(i * EACH + j) * 2] as number;
    });
    geo.setAttribute('aLamps', new THREE.InstancedBufferAttribute(lamps, 4));
    const panes = (PANES[kind] as (typeof PANES)[number]).map(([x, y, z, , size]) => new THREE.Vector4(x, y, z, size));
    const mesh = new THREE.InstancedMesh(
      geo,
      paint({
        key: 'house',
        solid: true,
        side: THREE.DoubleSide,
        uniforms: { uWake: this.wake, uBed: this.bed, uPanes: { value: panes } },
        declare: `attribute vec4 aLamps;\nvarying vec3 vHome;\nvarying vec4 vLamps;\n${LIT}`,
        sway: 'vHome = position;\nvLamps = vec4(lit(aLamps.x), lit(aLamps.y), lit(aLamps.z), lit(aLamps.w));',
        declareFragment: 'uniform vec4 uPanes[4];\nvarying vec3 vHome;\nvarying vec4 vLamps;',
        tint: /* glsl */ `{
  float warm = 0.0;
  for (int i = 0; i < 4; i++) {
    vec3 to = vHome - uPanes[i].xyz;
    warm += vLamps[i] * uPanes[i].w * exp(-dot(to, to) * 0.62);
  }
  totalEmissiveRadiance += (diffuseColor.rgb + 0.02) * vec3(1.0, 0.44, 0.13) * warm * 2.6;
}`,
      }),
      here.length,
    );
    const m = new THREE.Matrix4();
    const q = new THREE.Quaternion();
    const e = new THREE.Euler();
    here.forEach(({ h, i }, n) => {
      // The windows are where they would be if it stood up straight; it is only a little out.
      e.set((hash(i + 301) - 0.5) * 0.02, h.yaw, (hash(i + 302) - 0.5) * 0.02, 'YXZ');
      m.compose(new THREE.Vector3(h.x, h.y, h.z), q.setFromEuler(e), new THREE.Vector3(h.size, h.size, h.size));
      mesh.setMatrixAt(n, m);
      const c = 0.86 + 0.34 * hash(i + 310);
      mesh.setColorAt(n, new THREE.Color(c * 1.03, c, c * (0.9 + 0.12 * hash(i + 311))));
    });
    mesh.instanceMatrix.needsUpdate = true;
    mesh.computeBoundingSphere();
    return mesh;
  }

  /** Somebody has told them. */
  hear(): void {
    if (this.wake.value < 0) this.wake.value = 0;
  }

  /** Nobody has. */
  giveUp(): void {
    if (this.bed.value < 0) this.bed.value = 0;
  }

  /** As they were. */
  again(): void {
    this.wake.value = this.bed.value = -1;
  }

  update(dt: number): void {
    if (this.wake.value >= 0) this.wake.value += dt;
    if (this.bed.value >= 0) this.bed.value += dt;
  }

  /** How much of the town is up, 0 to 1. */
  get awake(): number {
    return smooth(this.wake.value / 3);
  }
}
