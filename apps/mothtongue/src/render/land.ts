// The lie of the land: the field in felt and trodden mud, and the country round it out to the hills.

import * as THREE from 'three';
import { FIELD, PLACE, ROAD, ground } from '../sim/bonfire.ts';
import { clamp, lerp, offWay, smooth } from '../sim/vec.ts';
import { fbm3, hash, noise3 } from './noise.ts';
import { night, paint } from './paint.ts';
import { mixTint, tint, type Tint } from './palette.ts';
import { LAYER, laid } from './textures.ts';
import { flattened } from './tracks.ts';

/** Height for the eye. Inside the walls it is exactly what feet stand on; far out it grows into hills. */
export function landY(x: number, z: number): number {
  const d = Math.hypot(x, z);
  const near = ground(x, z);
  if (d < 40) return near;
  const far = smooth((d - 40) / 60);
  const a = Math.atan2(x, z);
  // The valley opens to the north, where the river is and where the moon comes up.
  const open = Math.max(0, Math.cos(a - Math.PI + 0.12)) ** 1.6;
  const roll = fbm3(x * 0.013 + 3, 0.5, z * 0.013 - 7, 3);
  const ridge = Math.max(0, 1 - Math.abs(noise3(x * 0.0085 + 11, 4, z * 0.0085)) * 1.6);
  const hills = (7 + 15 * ridge + 13 * (roll + 0.3)) * smooth((d - 46) / 95) * (1 - open * 0.94);
  const beyond = open * (24 * smooth((d - 175) / 90) + 9 * ridge * smooth((d - 150) / 60));
  // The town has a hill to itself, so that everybody can see who is still up.
  const town = 8.5 * Math.exp(-(((x + 88) ** 2 + (z + 111) ** 2) / 27 ** 2));
  const y = lerp(near, near * 0.92 + hills + beyond, far) + town * far;
  // And the river has cut its way past the bottom of it.
  return Math.min(y, lerp(FLOOR, Math.max(y, FLOOR), smooth((offRiver(x, z) - riverHalf(x)) / 15)));
}

const FLOOR = -8.7;
/** Middle line of the river, west to east. */
export const riverAt = (t: number): { x: number; z: number } => ({ x: lerp(-150, 150, t), z: -64 - 15 * Math.sin(t * 7.5 + 0.7) - 24 * (t - 0.45) ** 2 * 4 });
const riverHalf = (x: number): number => 7.5 + 3.5 * Math.sin(((x + 150) / 300) * 17);
/** How far from the middle of it. */
export function offRiver(x: number, z: number): number {
  const t = (x + 150) / 300;
  const slope = (riverAt(t + 0.01).z - riverAt(t - 0.01).z) / 6;
  return Math.abs(z - riverAt(t).z) / Math.hypot(1, slope);
}
/** As high as the water ever gets. */
export const WATER = FLOOR + 0.55;

function wornAt(x: number, z: number): number {
  const d = Math.hypot(x, z);
  const lump = fbm3(x * 0.42, 2, z * 0.42, 3);
  let w = clamp(1.25 - Math.abs(d - 0.8) / 4.9, 0, 1) + lump * 0.75;
  // The way in from the gate, trodden by everybody.
  const g = PLACE.gate;
  const t = clamp((x * g.x + z * g.z) / (g.x * g.x + g.z * g.z), 0, 1);
  let off = Math.hypot(x - g.x * t, z - g.z * t) + Math.sin(t * 9) * 0.35;
  if (d > 14) off = Math.min(off, offWay(ROAD, x, z).d);
  w = Math.max(w, clamp(1.25 - off / 1.15, 0, 1) + lump * 0.5);
  for (const p of [PLACE.wain, PLACE.lantern, PLACE.scythes, PLACE.scarecrow, PLACE.brazier]) w = Math.max(w, clamp(0.95 - Math.hypot(x - p.x, z - p.z) / 3, 0, 1) * 0.72 + lump * 0.4);
  return clamp(w, 0, 1);
}

const SHADOWS: readonly (readonly [number, number, number, number])[] = [
  [PLACE.fire.x, PLACE.fire.z, 1.0, 0.75],
  [PLACE.wain.x, PLACE.wain.z, 2.3, 0.72],
  [PLACE.thorn.x, PLACE.thorn.z, 0.95, 0.6],
  [PLACE.lantern.x, PLACE.lantern.z, 0.3, 0.5],
  [PLACE.scarecrow.x, PLACE.scarecrow.z, 0.5, 0.45],
  [1.2, 14.1, 0.85, 0.65],
  [5.6, 14, 0.85, 0.65],
  [PLACE.brazier.x, PLACE.brazier.z, 0.55, 0.5],
];

const PATCH: readonly (readonly [Tint, number])[] = [
  ['moss', 0.62],
  ['sage', 0.58],
  ['stubble', 0.62],
  ['mossDark', 0.95],
  ['stubbleDark', 0.75],
  ['moss', 0.48],
];

/** The ground, cut like a cake. */
export function makeLand(): THREE.Mesh[] {
  const around = 176;
  const radii: number[] = [0];
  let r = 0;
  while (r < 300) {
    r += r < 22 ? 0.3 : 0.3 + (r - 22) * 0.052;
    radii.push(r);
  }
  const pos: number[] = [];
  const nor: number[] = [];
  const col: number[] = [];
  const surf: number[] = [];
  const bake: number[] = [];
  const e = 0.12;
  radii.forEach((rad, j) => {
    for (let i = 0; i <= around; i++) {
      const a = ((i + (j % 2) * 0.5) / around) * Math.PI * 2;
      const x = Math.sin(a) * rad;
      const z = Math.cos(a) * rad;
      const dent = rad < 30 ? noise3(x * 1.3, 7, z * 1.3) * 0.012 : 0;
      const y = landY(x, z);
      const s = Math.max(e, rad * 0.012);
      const nx = landY(x - s, z) - landY(x + s, z);
      const nz = landY(x, z - s) - landY(x, z + s);
      const l = Math.hypot(nx, 2 * s, nz);
      pos.push(x, y + dent, z);
      nor.push(nx / l, (2 * s) / l, nz / l);
      const bare = rad < 24 ? wornAt(x, z) : 0;
      let c: [number, number, number];
      let shade = 1;
      if (rad < 26) {
        const edge = smooth((rad - 14.2) / 3.4);
        const row = 0.5 + 0.5 * Math.cos(((x * 0.83 + z * 0.56) / 0.54) * Math.PI * 2);
        const corn = mixTint('stubbleDark', 'stubble', clamp(0.32 + row * 0.35 + fbm3(x * 0.6, 1, z * 0.6, 3) * 0.7, 0, 1));
        const grass = mixTint('mossDark', 'moss', clamp(0.5 + fbm3(x * 0.5, 9, z * 0.5, 3) * 1.4, 0, 1));
        const mud = mixTint('earthDark', 'earth', clamp(0.5 + fbm3(x * 0.8, 3, z * 0.8, 3) * 1.2, 0, 1));
        c = [0, 0, 0];
        const g2 = clamp(edge + fbm3(x * 0.3, 5, z * 0.3, 2) * 0.55, 0, 1);
        for (let k = 0; k < 3; k++) {
          const field = lerp((corn[k] as number) * 0.72, (grass[k] as number) * 0.92, g2);
          c[k] = lerp(field, (mud[k] as number) * 1.05, smooth((bare - 0.25) / 0.5));
        }
        for (const [sx, sz, size, deep] of SHADOWS) shade = Math.min(shade, 1 - deep * smooth(1.25 - Math.hypot(x - sx, z - sz) / (size * 1.5)));
      } else {
        // Fields, each its own scrap of cloth, with a dark seam where the hedges are.
        const u = x * 0.034 + noise3(x * 0.012, 1, z * 0.012) * 0.9;
        const v = z * 0.041 + noise3(x * 0.012, 8, z * 0.012) * 0.9;
        const cu = Math.floor(u);
        const cv = Math.floor(v);
        const [name, light] = PATCH[Math.floor(hash(cu * 31 + cv * 57 + 7) * PATCH.length)] as (typeof PATCH)[number];
        c = tint(name, light * (0.85 + 0.3 * hash(cu * 3 + cv * 11)));
        const seam = Math.min(u - cu, 1 - (u - cu), v - cv, 1 - (v - cv));
        const hedge = smooth(1 - seam / 0.055);
        c = [lerp(c[0], 0.022, hedge), lerp(c[1], 0.03, hedge), lerp(c[2], 0.018, hedge)];
        // Water meadows by the river.
        const low = smooth((FLOOR + 2.4 - y) / 2.4);
        const reed = tint('mossDark', 0.85);
        for (let k = 0; k < 3; k++) c[k] = lerp(c[k] as number, reed[k] as number, low * 0.7);
      }
      col.push(...c);
      surf.push(bare, rad < 26 ? 0.92 : 0.92 / (1 + (rad - 26) * 0.045), lerp(0.96, 0.66, smooth((bare - 0.35) / 0.5)), lerp(0.85, 0.05, smooth((bare - 0.3) / 0.4)));
      bake.push(shade, 0);
    }
  });
  const n = around + 1;
  const shared = {
    position: new THREE.Float32BufferAttribute(pos, 3),
    normal: new THREE.Float32BufferAttribute(nor, 3),
    color: new THREE.Float32BufferAttribute(col, 3),
    aSurf: new THREE.Float32BufferAttribute(surf, 4),
    aBake: new THREE.Float32BufferAttribute(bake, 2),
  };
  const mat = paint({ ground: true, bump: 1.15, key: 'land', uniforms: { uMud: { value: new THREE.Vector3(...mixTint('earthDark', 'earth', 0.62)) } } });
  const cuts = 8;
  return Array.from({ length: cuts }, (_, s) => {
    const idx: number[] = [];
    const box = new THREE.Box3();
    const v = new THREE.Vector3();
    for (let j = 0; j < radii.length - 1; j++)
      for (let i = (s * around) / cuts; i < ((s + 1) * around) / cuts; i++) {
        const a = j * n + i;
        const b = a + 1;
        const c = a + n;
        const d = c + 1;
        if (j % 2 === 0) idx.push(a, c, b, b, c, d);
        else idx.push(a, c, d, a, d, b);
        box.expandByPoint(v.fromArray(pos, a * 3)).expandByPoint(v.fromArray(pos, d * 3));
      }
    const g = new THREE.BufferGeometry();
    for (const [k, a] of Object.entries(shared)) g.setAttribute(k, a);
    g.setIndex(idx);
    g.boundingBox = box;
    g.boundingSphere = box.getBoundingSphere(new THREE.Sphere());
    const m = new THREE.Mesh(g, mat);
    m.receiveShadow = true;
    return m;
  });
}

/** The river, which is mostly the moon. */
export function makeRiver(): THREE.Mesh {
  const n = 90;
  const pos: number[] = [];
  const uv: number[] = [];
  const idx: number[] = [];
  for (let i = 0; i <= n; i++) {
    const t = i / n;
    const p = riverAt(t);
    const q = riverAt(t + 0.01);
    const dx = q.x - p.x;
    const dz = q.z - p.z;
    const l = Math.hypot(dx, dz);
    const w = riverHalf(p.x) + 1.6;
    pos.push(p.x + (dz / l) * w, WATER, p.z - (dx / l) * w, p.x - (dz / l) * w, WATER, p.z + (dx / l) * w);
    uv.push(t * 40, 0, t * 40, 1);
    if (i < n) idx.push(i * 2, i * 2 + 2, i * 2 + 1, i * 2 + 1, i * 2 + 2, i * 2 + 3);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.setIndex(idx);
  const mat = new THREE.ShaderMaterial({
    side: THREE.DoubleSide,
    uniforms: { ...night },
    vertexShader: `varying vec3 vP; varying vec2 vUv; void main() { vUv = uv; vP = position; gl_Position = projectionMatrix * viewMatrix * vec4(position, 1.0); }`,
    fragmentShader: /* glsl */ `
precision highp sampler2DArray;
uniform sampler2DArray uStuff;
uniform vec3 uMoonDir;
uniform vec3 uAirDark;
uniform vec3 uAirMoon;
uniform float uTime;
varying vec3 vP;
varying vec2 vUv;
void main() {
  vec3 v = normalize(vP - cameraPosition);
  vec2 q = vP.xz * 0.035;
  float a = texture(uStuff, vec3(q * vec2(0.6, 2.2) + uTime * vec2(0.004, 0.002), 7.0)).z;
  float b = texture(uStuff, vec3(q * vec2(1.9, 5.0) - uTime * vec2(0.006, 0.0), 7.0)).z;
  vec3 n = normalize(vec3((a - 0.5) * 0.22 + (b - 0.5) * 0.16, 1.0, (a - 0.5) * 0.3 + (b - 0.5) * 0.24));
  vec3 r = reflect(v, n);
  float m = max(0.0, dot(r, uMoonDir));
  float bank = smoothstep(0.0, 0.13, vUv.y) * smoothstep(1.0, 0.87, vUv.y);
  vec3 c = mix(uAirDark * 1.2, uAirMoon * 0.5, 0.25 + 0.75 * pow(m, 5.0)) * (0.7 + 0.5 * a);
  c += vec3(1.0, 0.92, 0.76) * (smoothstep(0.985, 0.999, m) * 0.85 + pow(m, 60.0) * 0.16) * smoothstep(0.34, 0.66, a * 0.5 + b * 0.5);
  float f = 1.0 - exp(-length(vP - cameraPosition) * 0.0065);
  c = mix(c, mix(uAirDark, uAirMoon, pow(clamp(dot(v, uMoonDir) * 0.5 + 0.5, 0.0, 1.0), 7.0) * 0.85 + 0.05), f);
  if (bank < 0.35 + (b - 0.5) * 0.5) discard;
  gl_FragColor = vec4(c, 1.0);
}`,
  });
  return new THREE.Mesh(g, mat);
}

/** Cut corn in rows and grass by the walls, thousands of each, by slices of the field. */
export function makeTufts(clear: (x: number, z: number) => boolean): THREE.Mesh[] {
  // Blades are snipped out of felt: a strip that bends over and comes to a point.
  const blades = (list: { x: number; z: number; h: number; lean: number; dir: number; w: number }[], c: [number, number, number], tip: [number, number, number]): THREE.BufferGeometry => {
    const pos: number[] = [];
    const nor: number[] = [];
    const col: number[] = [];
    const surf: number[] = [];
    const bake: number[] = [];
    const idx: number[] = [];
    for (const b of list) {
      const base = pos.length / 3;
      const cx = Math.cos(b.dir);
      const cz = Math.sin(b.dir);
      for (const [t, w] of [[0, 1], [0.55, 0.82], [1, 0]] as const) {
        const out = b.lean * t * t;
        for (const m of w > 0 ? [-1, 1] : [0]) {
          pos.push(b.x + cx * out - cz * b.w * w * m, b.h * t, b.z + cz * out + cx * b.w * w * m);
          nor.push(cx * 0.35 - cz * m * 0.45, 0.8, cz * 0.35 + cx * m * 0.45);
          for (let k = 0; k < 3; k++) col.push(lerp(c[k] as number, tip[k] as number, t));
          surf.push(0, 2.4, 0.9, 0.5);
          bake.push(0.42 + 0.58 * t, 0);
        }
      }
      idx.push(base, base + 1, base + 3, base, base + 3, base + 2, base + 2, base + 3, base + 4);
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
    g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
    g.setAttribute('aSurf', new THREE.Float32BufferAttribute(surf, 4));
    g.setAttribute('aBake', new THREE.Float32BufferAttribute(bake, 2));
    g.setIndex(idx);
    return g;
  };
  const grass = blades(
    Array.from({ length: 11 }, (_, i) => ({ x: (hash(i + 50) - 0.5) * 0.26, z: (hash(i + 59) - 0.5) * 0.26, h: 0.13 + hash(i + 54) * 0.22, lean: 0.05 + 0.15 * hash(i + 56), dir: i * 2.4, w: 0.013 + 0.007 * hash(i + 44) })),
    tint('mossDark', 0.65),
    tint('sage', 0.8),
  );
  const m = new THREE.Matrix4();
  const qn = new THREE.Quaternion();
  const up = new THREE.Vector3(0, 1, 0);
  type Spot = { x: number; z: number; s: number; a: number };
  const mat = paint({
        bump: 0.4,
        key: 'tuft',
        side: THREE.DoubleSide,
        // Grass bends. What the reapers left is too short and too dry to.
        sway: /* glsl */ `
#ifdef USE_INSTANCING
{
  vec3 root = instanceMatrix[3].xyz;
  float w = position.y * position.y * 3.2;
  float gust = sin(uTime * 2.1 + root.x * 0.6 + root.z * 0.4) * 0.05 + sin(uTime * 5.3 + root.x * 2.0) * 0.015;
  transformed.xz += (uWind.xz * 0.35 + gust) * w;
}
#endif`,
  });
  const wedges = (all: Spot[]): Spot[][] => {
    const cuts = 9;
    const by: Spot[][] = Array.from({ length: cuts }, () => []);
    for (const p of all) (by[Math.floor((Math.atan2(p.x, p.z) / (Math.PI * 2) + 1) * cuts) % cuts] as Spot[]).push(p);
    return by;
  };
  const fill = (geo: THREE.BufferGeometry, all: Spot[]): THREE.InstancedMesh[] =>
    wedges(all).map((spots) => {
      const mesh = new THREE.InstancedMesh(geo, mat, spots.length);
      spots.forEach((p, i) => {
        qn.setFromAxisAngle(up, p.a);
        m.compose(new THREE.Vector3(p.x, landY(p.x, p.z) - 0.01, p.z), qn, new THREE.Vector3(p.s, p.s, p.s));
        mesh.setMatrixAt(i, m);
      });
      mesh.receiveShadow = true;
      mesh.computeBoundingSphere();
      return mesh;
    });
  // Rows, the way the reapers left them, all cut with the one stroke.
  const dir = { x: 0.56, z: -0.83 };
  // Stalks are cut flat, like the straw a set-builder would glue down one at a time, and no two handfuls are the same.
  const [foot, cold] = [tint('stubbleDark', 0.55), tint('stubbleDark', 0.95)];
  const [ripe, pale] = [tint('hay', 0.95), tint('raffiaPale', 0.8)];
  const stubble = (spots: Spot[], chaff: Spot[]): THREE.Mesh => {
    const pos: number[] = [];
    const nor: number[] = [];
    const col: number[] = [];
    const surf: number[] = [];
    const bake: number[] = [];
    const idx: number[] = [];
    type P = readonly [number, number, number];
    const strip = (from: P, to: P, wx: number, wz: number, n: P, lo: P, hi: P, dark: number): void => {
      const base = pos.length / 3;
      // Every one of them has its grain running up it.
      const stuff = laid(LAYER.wood, [to[0] - from[0], to[1] - from[1], to[2] - from[2]]);
      for (const [q, k, c, d] of [[from, -1, lo, dark], [from, 1, lo, dark], [to, 1, hi, 1], [to, -1, hi, 1]] as const) {
        pos.push(q[0] + wx * k, q[1], q[2] + wz * k);
        nor.push(...n);
        col.push(...c);
        surf.push(stuff, 4.6, 0.95, 1);
        bake.push(d, 0);
      }
      idx.push(base, base + 1, base + 2, base, base + 2, base + 3);
    };
    const shade = (k: number, by: number): P => [lerp(ripe[0], pale[0], k) * by, lerp(ripe[1], pale[1], k) * by, lerp(ripe[2], pale[2], k) * by];
    /** One that missed the cart. */
    const fallen = (x: number, z: number, long: number, a: number, k: number): void => {
      const [c, s] = [Math.cos(a) * long * 0.5, Math.sin(a) * long * 0.5];
      const w = 0.006 + hash(k + 1) * 0.004;
      const at = (m: number): P => [x + c * m, landY(x + c * m, z + s * m) + 0.012 + 0.03 * hash(k + 2 + m), z + s * m];
      strip(at(-1), at(1), (-s / (long * 0.5)) * w, (c / (long * 0.5)) * w, [0, 1, 0], shade(hash(k + 5), 0.7), shade(hash(k + 5), 0.95), 0.8);
    };
    for (const p of spots) {
      const seed = Math.floor(p.x * 733 + p.z * 389);
      const many = 5 + Math.floor(hash(seed) * 6);
      for (let i = 0; i < many; i++) {
        const k = seed + i * 17;
        // A handful is a clump longer than it is wide, along the row.
        const [along, over] = [(hash(k) - 0.5) * 0.26, (hash(k + 1) - 0.5) * 0.12];
        const x = p.x + dir.x * along - dir.z * over;
        const z = p.z + dir.z * along + dir.x * over;
        const h = (0.055 + hash(k + 2) ** 1.6 * 0.17) * p.s;
        const lean = 0.05 + hash(k + 3) * 0.05;
        const [lx, lz] = [(hash(k + 4) - 0.5) * 0.09 - dir.z * lean, (hash(k + 5) - 0.5) * 0.09 + dir.x * lean];
        const a = hash(k + 6) * Math.PI;
        const w = 0.0062 + hash(k + 7) ** 2 * 0.0085;
        const y = landY(x, z) - 0.01;
        strip([x, y, z], [x + lx * h * 5, y + h, z + lz * h * 5], Math.cos(a) * w, Math.sin(a) * w, [-Math.sin(a) * 0.3, 0.95, Math.cos(a) * 0.3], hash(k + 8) < 0.3 ? cold : foot, shade(hash(k + 9), 0.72 + hash(k + 10) * 0.5), 0.5);
      }
      if (hash(seed + 200) < 0.3) fallen(p.x + dir.z * 0.2, p.z - dir.x * 0.2, 0.14 + hash(seed + 201) * 0.3, Math.atan2(dir.z, dir.x) + (hash(seed + 202) - 0.5) * 1.9, seed + 203);
    }
    for (const p of chaff) fallen(p.x, p.z, p.s, p.a, Math.floor(p.x * 911 + p.z * 577));
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
    g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
    g.setAttribute('aSurf', new THREE.Float32BufferAttribute(surf, 4));
    g.setAttribute('aBake', new THREE.Float32BufferAttribute(bake, 2));
    g.setIndex(idx);
    const mesh = new THREE.Mesh(g, mat);
    mesh.receiveShadow = true;
    return mesh;
  };
  const rows: Spot[] = [];
  for (let j = -32; j <= 32; j++)
    for (let i = -80; i <= 80; i++) {
      const k = i * 977 + j * 131;
      const along = i * 0.22 + (hash(k) - 0.5) * 0.2;
      const over = j * 0.54 + (hash(k + 3) - 0.5) * 0.1;
      const x = dir.x * along + dir.z * -over;
      const z = dir.z * along + dir.x * over;
      const d = Math.hypot(x, z);
      if (d > 16.9 || hash(k + 7) < wornAt(x, z) * 1.5 || !clear(x, z) || flattened(x, z)) continue;
      rows.push({ x, z, s: 0.8 + hash(k + 8) * 0.55, a: hash(k + 9) * 6.28 });
    }
  const banks: Spot[] = [];
  for (let i = 0; i < 1500; i++) {
    const a = hash(i + 4000) * Math.PI * 2;
    const far = hash(i + 9100) < 0.3;
    const d = far ? 19 + hash(i + 5000) * 9 : 15.6 + hash(i + 5000) ** 0.7 * 2.4;
    const x = Math.sin(a) * d;
    const z = Math.cos(a) * d;
    if (wornAt(x, z) > 0.5 || !clear(x, z)) continue;
    banks.push({ x, z, s: 0.75 + hash(i + 6000) * 0.8, a: hash(i + 7000) * 6.28 });
  }
  // And round the feet of things.
  for (const [i, p] of [PLACE.thorn, PLACE.gable, PLACE.scythes, PLACE.scarecrow, PLACE.wain, { x: 1.2, z: 14.1 }, { x: 5.6, z: 14 }].entries())
    for (let k = 0; k < 44; k++) {
      const a = hash(i * 90 + k) * 6.28;
      const d = [0.55, 0.6, 0.4, 0.3, 1.2, 0.6, 0.6][i] as number;
      const x = p.x + Math.cos(a) * d * (1 + hash(i * 90 + k + 40) * 1.5) * (i === 1 ? 3 : 1);
      const z = p.z + Math.sin(a) * d * (1 + hash(i * 90 + k + 41) * 1.5);
      banks.push({ x, z, s: 0.6 + hash(k + i * 7) * 0.7, a: a * 3 });
    }
  // Bits, wherever people have been walking.
  const bits: Spot[] = [];
  for (let i = 0; i < 900; i++) {
    const a = hash(i + 12000) * Math.PI * 2;
    const d = 2.2 + hash(i + 12900) ** 0.6 * 14;
    const [x, z] = [Math.sin(a) * d, Math.cos(a) * d];
    if (wornAt(x, z) < 0.25 || !clear(x, z)) continue;
    bits.push({ x, z, s: 0.04 + hash(i + 13800) ** 2 * 0.2, a: hash(i + 14700) * 6.28 });
  }
  void FIELD;
  const lots = wedges(bits);
  return [...wedges(rows).map((w, i) => stubble(w, lots[i] as Spot[])), ...fill(grass, banks)];
}
