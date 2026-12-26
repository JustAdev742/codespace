// The lie of the land: the field in felt and trodden mud, and the country round it out to the hills.

import * as THREE from 'three';
import { FIELD, PLACE, ROAD } from '../sim/bonfire.ts';
import { WATER, landY, offRiver, riverAt, riverHalf } from '../sim/lie.ts';
import { ALONG, BRIDGE, DOCK, GATE, OUT, SQUARE, beside, inTown, quayAt } from '../sim/valley.ts';
import { clamp, lerp, offWay, smooth } from '../sim/vec.ts';
import { EDGE, cakeY, drawnY, laneY, roadside } from './bank.ts';
import { packed, shaped } from './freight.ts';
import { countryAt } from './lane.ts';
import { fbm3, hash, noise3 } from './noise.ts';
import { AIR, AIRS, DRAWN_BACK, RINGS, SKIES, SKY_IN, night, paint } from './paint.ts';
import { mixTint, tint } from './palette.ts';
import { LAYER, laid } from './textures.ts';
import { flattened } from './tracks.ts';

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


/** How long the side of a slice may be here. Nobody looks at the back of a hill as hard as at the edge of a river. */
function finenessAt(x: number, z: number): number {
  if (z > -40 || x > 20 || x < -125) return 99;
  const shore = Math.abs(offRiver(x, z) - riverHalf(x) - 0.4);
  if (shore > 9) return 99;
  const away = Math.max(0, Math.min(offWay(ROAD, x, z).d, Math.hypot(x + 78, z + 84)) - 14);
  return 0.85 + shore * 0.42 + away * 0.07;
}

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
  const point = (x: number, z: number): number => {
    const rad = Math.hypot(x, z);
    const dent = rad < 30 ? noise3(x * 1.3, 7, z * 1.3) * 0.012 : 0;
    const y = cakeY(x, z);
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
      c = countryAt(x, z, landY(x, z));
    }
    col.push(...c);
    surf.push(bare, 0.92, lerp(0.96, 0.66, smooth((bare - 0.35) / 0.5)), lerp(0.85, 0.05, smooth((bare - 0.3) / 0.4)));
    bake.push(shade, rad < 26 ? 0 : landY(x, z) - y);
    return pos.length / 3 - 1;
  };
  radii.forEach((rad, j) => {
    for (let i = 0; i <= around; i++) {
      const a = ((i + (j % 2) * 0.5) / around) * Math.PI * 2;
      point(Math.sin(a) * rad, Math.cos(a) * rad);
    }
  });
  const n = around + 1;
  const mat = paint({ ground: 'land', bump: 1.15, key: 'land', uniforms: { uMud: { value: new THREE.Vector3(...mixTint('earthDark', 'earth', 0.62)) } } });
  const cuts = 8;
  const cake = Array.from({ length: cuts }, (_, s) => {
    const idx: number[] = [];
    for (let j = 0; j < radii.length - 1; j++)
      for (let i = (s * around) / cuts; i < ((s + 1) * around) / cuts; i++) {
        const a = j * n + i;
        const b = a + 1;
        const c = a + n;
        const d = c + 1;
        if (j % 2 === 0) idx.push(a, c, b, b, c, d);
        else idx.push(a, c, d, a, d, b);
      }
    return idx;
  });
  // Where the river comes near the road the slices are cut again, and again, or it would have a bank like a broken plate.
  for (let k = 0; k < 3; k++) {
    const halves = new Map<number, number>();
    const half = (a: number, b: number): number => {
      const key = Math.min(a, b) * 4194304 + Math.max(a, b);
      let m = halves.get(key);
      if (m === undefined) {
        const [ax, az, bx, bz] = [pos[a * 3]!, pos[a * 3 + 2]!, pos[b * 3]!, pos[b * 3 + 2]!];
        const [x, z] = [(ax + bx) / 2, (az + bz) / 2];
        m = Math.hypot(ax - bx, az - bz) > finenessAt(x, z) ? point(x, z) : -1;
        halves.set(key, m);
      }
      return m;
    };
    cake.forEach((idx, s) => {
      const out: number[] = [];
      for (let t = 0; t < idx.length; t += 3) {
        const [a, b, c] = [idx[t]!, idx[t + 1]!, idx[t + 2]!];
        const [p, q, r] = [half(a, b), half(b, c), half(c, a)];
        // Whichever of its sides were cut, so that the next one along can be cut in the same places.
        if (p >= 0 && q >= 0 && r >= 0) out.push(a, p, r, p, b, q, r, q, c, p, q, r);
        else if (p >= 0 && q >= 0) out.push(p, b, q, a, p, q, a, q, c);
        else if (q >= 0 && r >= 0) out.push(q, c, r, b, q, r, b, r, a);
        else if (r >= 0 && p >= 0) out.push(r, a, p, c, r, p, c, p, b);
        else if (p >= 0) out.push(a, p, c, p, b, c);
        else if (q >= 0) out.push(b, q, a, q, c, a);
        else if (r >= 0) out.push(c, r, b, r, a, b);
        else out.push(a, b, c);
      }
      cake[s] = out;
    });
  }
  const shared = packed({ position: pos, normal: nor, color: col, surf, bake });
  return cake.map((idx) => {
    const box = new THREE.Box3();
    const v = new THREE.Vector3();
    for (const a of idx) box.expandByPoint(v.fromArray(pos, a * 3));
    const g = shaped(shared, idx);
    g.boundingBox = box;
    g.boundingSphere = box.getBoundingSphere(new THREE.Sphere());
    const m = new THREE.Mesh(g, mat);
    m.receiveShadow = true;
    return m;
  });
}

/** What stands in the river by the town the other way up: the quay, the bite out of it, and the backs of the houses. And where the water laps at them. */
const QUAY_IN = ((): string => {
  const o = inTown(0, 0);
  const n = (x: number): string => x.toFixed(4);
  const d = DOCK;
  const [q0, q1] = [quayAt(-7), quayAt(GATE.v)];
  return /* glsl */ `
vec2 townOf(vec3 p) {
  vec2 q = p.xz - vec2(${n(o.x)}, ${n(o.z)});
  return vec2(dot(q, vec2(${n(ALONG.x)}, ${n(ALONG.z)})), dot(q, vec2(${n(OUT.x)}, ${n(OUT.z)})));
}
float quayLine(float v) { return mix(${n(q0)}, ${n(q1)}, clamp((v + 7.0) / ${n(GATE.v + 7)}, 0.0, 1.0)); }
bool inBite(vec2 q) { return q.x > ${n(d.u0 - 0.6)} && q.x < ${n(d.u1)} && q.y > ${n(d.v0)} && q.y < ${n(d.v1)}; }
// What is there, along this way from here, instead of the sky; and how surely.
vec4 quayIn(vec2 q, vec3 r) {
  vec2 go = vec2(dot(r.xz, vec2(${n(ALONG.x)}, ${n(ALONG.z)})), dot(r.xz, vec2(${n(OUT.x)}, ${n(OUT.z)})));
  float far;
  vec2 at;
  // Only one side of the bite is ever in the sun.
  float lit = 1.0;
  if (inBite(q)) {
    float across = go.y > 0.0 ? (${n(d.v1)} - q.y) / max(go.y, 1e-3) : (q.y - ${n(d.v0)}) / max(-go.y, 1e-3);
    float along = go.x > 0.0 ? (${n(d.u1)} - q.x) / max(go.x, 1e-3) : 1e3;
    float mouth = go.x < 0.0 ? (q.x - ${n(d.u0 - 0.6)}) / max(-go.x, 1e-3) : 1e3;
    far = min(across, along);
    if (mouth < far) return vec4(0.0);
    at = across < along ? vec2(q.x + go.x * far, 1.0) : vec2(q.y + go.y * far, 2.0);
    lit = across < along && go.y < 0.0 ? 0.85 : 0.26;
  } else {
    if (go.x < 0.02) return vec4(0.0);
    far = (quayLine(q.y) - q.x) / go.x;
    float v = q.y + go.y * far;
    if (far < 0.0 || v < -15.0 || v > 14.0) return vec4(0.0);
    at = vec2(v, 3.0);
    // The town leaves off where its wall does, and it is only a bank after that.
    if (v > ${n(GATE.v)}) {
      float hill = 2.2 + 0.5 * sin(v * 1.7) - 0.12 * (v - ${n(GATE.v)});
      return vec4(vec3(0.062, 0.058, 0.026) * (0.6 + 0.4 * sin(v * 5.0 + r.y * far * 3.0)), smoothstep(hill + 0.3, hill - 0.3, r.y * far) * smoothstep(14.0, 9.0, v));
    }
  }
  float y = r.y * far;
  float high = ${n(SQUARE - WATER)};
  float tone = texture(uStuff, vec3(at.x * 0.24 + at.y * 0.31, y * 0.42, 7.0)).z;
  float course = texture(uStuff, vec3(at.x * 0.09, floor(y * 3.1) * 0.37 + at.y, 7.0)).z;
  vec3 stone = vec3(0.2, 0.16, 0.115) * (0.35 + 0.55 * tone + 0.6 * course) * (0.45 + 0.55 * smoothstep(0.0, 1.4, y)) * lit;
  // Over the edge of the quay there are houses, and then there is the sky again.
  float roofs = high + 3.1 + 1.6 * abs(fract(at.x * 0.13 + 0.2) - 0.5) + 1.3 * step(0.5, fract(at.x * 0.065 + 0.4));
  vec3 house = mix(vec3(0.17, 0.125, 0.09), vec3(0.2, 0.18, 0.17), step(0.5, fract(at.x * 0.13))) * (0.6 + 0.5 * tone);
  vec3 c = mix(stone, house, smoothstep(high - 0.05, high + 0.05, y));
  return vec4(c, at.y > 2.5 ? smoothstep(roofs + 0.2, roofs - 0.2, y) : smoothstep(high + 0.05, high - 0.05, y));
}
// How near the stones this is, for where it laps.
float lapping(vec2 q) {
  if (inBite(q)) return min(min(q.y - ${n(d.v0)}, ${n(d.v1)} - q.y), ${n(d.u1)} - q.x);
  if (q.y < -15.0 || q.y > ${n(GATE.v)}) return 9.0;
  float arm = q.x > ${n(d.u0 - 0.6)} ? min(abs(q.y - ${n(d.v0 - 0.5)}), abs(q.y - ${n(d.v1 + 0.5)})) : 9.0;
  return min(arm, abs(quayLine(q.y) - q.x));
}`;
})();

/** Little waves, all going more or less the same way and never quite agreeing about it: which way the water leans, here. */
const WAVELETS = /* glsl */ `
vec2 wavelets(vec2 p, float t, float away) {
  p += 0.32 * vec2(sin(p.y * 0.83 + t * 0.31), sin(p.x * 0.71 - t * 0.27)) + 1.15 * vec2(sin(p.y * 0.23 - t * 0.09), sin(p.x * 0.19 + p.y * 0.11 + t * 0.07));
  // They come in handfuls.
  float some = 0.5 + 0.5 * sin(dot(p, vec2(-0.39, 0.92)) * 0.61 + 1.7 * sin(dot(p, vec2(0.92, 0.39)) * 0.29 + t * 0.21));
  float others = 0.5 + 0.5 * sin(dot(p, vec2(0.8, 0.6)) * 0.83 - 1.4 * sin(p.x * 0.41 - t * 0.17));
  vec2 g = vec2(0.92, 0.39) * cos(dot(p, vec2(0.92, 0.39)) * 2.7 + t * 1.1) * 0.06 * some * smoothstep(60.0, 16.0, away);
  g += vec2(0.77, 0.64) * cos(dot(p, vec2(0.77, 0.64)) * 3.5 + t * 1.27) * 0.045 * (1.0 - some) * smoothstep(52.0, 15.0, away);
  g += vec2(0.6, -0.8) * cos(dot(p, vec2(0.6, -0.8)) * 4.9 - t * 1.6) * 0.05 * others * smoothstep(42.0, 12.0, away);
  g += vec2(-0.31, 0.95) * cos(dot(p, vec2(-0.31, 0.95)) * 8.3 + t * 2.3 + sin(p.x * 1.9)) * 0.044 * smoothstep(24.0, 7.0, away);
  g += vec2(0.99, -0.12) * cos(dot(p, vec2(0.99, -0.12)) * 14.7 - t * 3.1 + sin(p.y * 2.7)) * 0.03 * smoothstep(13.0, 4.0, away);
  return g;
}`;

/** Which way a river goes, how wide it is there, how high, and whether there is a town in it the other way up. */
export interface Course {
  at: (t: number) => { x: number; z: number };
  half: (x: number, z: number) => number;
  level: number;
  town: boolean;
  /** How far under each bank the water goes on. */
  under?: number;
  /** Where people walk through it, if it is one that has heard how good she is to rivers: the middle, which way is across, how far that is, and how far it is to the end of it. */
  ford?: { x: number; z: number; ax: number; az: number; half: number; end: number };
}
/** What is standing or floating in it that has a reflection: the middle of it, which way round it is, and how far it reaches each way, and up. */
export const STANDING: { at: THREE.Vector4; size: THREE.Vector4 }[] = Array.from({ length: 3 }, () => ({ at: new THREE.Vector4(0, 0, 1, 0), size: new THREE.Vector4(0, 0, 0, 0) }));
const PAST_THE_TOWN: Course = { at: riverAt, half: (x) => riverHalf(x) + 1.6, level: WATER, town: true };

/** The river, which is mostly the moon. It comes right in under the quay, and into the bite that was taken out of it for the boats. */
export function makeRiver({ at: goes, half, level, town, under = 0, ford }: Course = PAST_THE_TOWN): THREE.Mesh {
  const n = 90;
  const pos: number[] = [];
  const uv: number[] = [];
  const idx: number[] = [];
  const side: number[] = [];
  for (let i = 0; i <= n; i++) {
    const t = i / n;
    const p = goes(t);
    const q = goes(t + 0.01);
    const dx = q.x - p.x;
    const dz = q.z - p.z;
    const l = Math.hypot(dx, dz);
    const w = half(p.x, p.z);
    pos.push(p.x + (dz / l) * w, level, p.z - (dx / l) * w, p.x - (dz / l) * w, level, p.z + (dx / l) * w);
    uv.push(t * 40, 0, t * 40, 1);
    side.push(-dz / l, dx / l, w, -dz / l, dx / l, w);
    if (i < n) idx.push(i * 2, i * 2 + 2, i * 2 + 1, i * 2 + 1, i * 2 + 2, i * 2 + 3);
  }
  if (town) {
    const last = pos.length / 3;
    for (const [u, v] of [[-20, 11], [-3.6, 11], [-3.6, -18], [-20, -18]] as const) {
      const p = inTown(u, v);
      pos.push(p.x, WATER, p.z);
      uv.push(0, 0.5);
      side.push(0, 1, 9);
    }
    idx.push(last, last + 1, last + 2, last, last + 2, last + 3);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.setAttribute('aSide', new THREE.Float32BufferAttribute(side, 3));
  g.setIndex(idx);
  // The side of the hole there is in it round anybody it is good to: so far round, and so far out.
  const [ROUND, OUT_] = [60, 13];
  const ring: number[] = [];
  const web: number[] = [];
  for (let j = 0; j <= OUT_; j++) for (let i = 0; i <= ROUND; i++) ring.push((i / ROUND) * Math.PI * 2, 0.4 + (0.606 * j) / OUT_, 0);
  for (let j = 0; j < OUT_; j++)
    for (let i = 0; i < ROUND; i++) {
      const a = j * (ROUND + 1) + i;
      web.push(a, a + 1, a + ROUND + 1, a + 1, a + ROUND + 2, a + ROUND + 1);
    }
  const hole = new THREE.BufferGeometry();
  hole.setAttribute('position', new THREE.Float32BufferAttribute(ring, 3));
  hole.setIndex(web);
  const water = (which: number): THREE.ShaderMaterial => new THREE.ShaderMaterial({
    side: THREE.DoubleSide,
    defines: { ...(town ? { TOWN: 1 } : {}), ...(town || ford ? { WALLED: 1 } : {}), ...(which < 0 ? {} : { HOLE: which }) },
    uniforms: { uStuff: night.uStuff, uTime: night.uTime, uPlash: night.uPlash, uParted: night.uParted, ...AIRS, ...SKIES, ...(town ? {} : { uAfloat: { value: STANDING.map((s) => s.at) }, uSize: { value: STANDING.map((s) => s.size) } }) },
    vertexShader: /* glsl */ `
varying vec3 vP;
varying vec2 vUv;
#ifdef HOLE
uniform float uTime;
varying vec4 vFall;
${DRAWN_BACK}
// It heaps up a little at the edge before it goes down, like anybody.
float fall(float rho, float sure) {
  float s = clamp((1.0 - rho) / 0.5, 0.0, 1.0);
  float heap = sin(3.14159 * min(1.0, s * 3.2));
  return (0.075 * heap${ford ? ' * heap' : ''} * step(s, 0.3125) - 1.3 * s * s * (3.0 - 2.0 * s)) * sure;
}
void main() {
  vec4 who = uParted[HOLE];
  float brim = brimOf(who, position.x);
  float rho = position.y;
  vec2 out2 = vec2(cos(position.x), sin(position.x));
  float sure = smoothstep(0.0, 0.4, who.w);
  float y = fall(rho, sure);
  float lean = (fall(rho + 0.01, sure) - y) / max(0.01 * brim, 0.002);
  vFall = vec4(-out2 * lean, clamp((1.0 - rho) / 0.5, 0.0, 1.0), rho * brim);
  vUv = vec2(position.x, 0.5);
  vP = vec3(who.x + out2.x * brim * rho, ${level.toFixed(3)} + y, who.y + out2.y * brim * rho);
  gl_Position = projectionMatrix * viewMatrix * vec4(vP, 1.0);
}
#else
attribute vec3 aSide;
varying vec3 vSide;
void main() { vUv = uv; vP = position; vSide = aSide; gl_Position = projectionMatrix * viewMatrix * vec4(position, 1.0); }
#endif`,
    fragmentShader: /* glsl */ `
precision highp sampler2DArray;
uniform sampler2DArray uStuff;
uniform float uTime;
varying vec3 vP;
varying vec2 vUv;
#define saturate(a) clamp(a, 0.0, 1.0)
${AIR}
${SKY_IN}
${RINGS}
#ifdef TOWN
${QUAY_IN}
#endif
${WAVELETS}
${DRAWN_BACK}
#ifdef HOLE
varying vec4 vFall;
#else
varying vec3 vSide;
#ifndef TOWN
uniform vec4 uAfloat[3];
uniform vec4 uSize[3];
/** Whatever is standing in it, on its head: how much of what comes back is that. */
float afloat(vec3 d, float wobble) {
  float flatly = max(length(d.xz), 0.05);
  float most = 0.0;
  for (int i = 0; i < 3; i++) {
    vec4 s = uSize[i];
    if (s.z <= 0.0) continue;
    vec2 p = vP.xz - uAfloat[i].xy;
    vec2 c = uAfloat[i].zw;
    vec2 q = vec2(p.x * c.x - p.y * c.y, p.x * c.y + p.y * c.x);
    vec2 g = vec2(d.x * c.x - d.z * c.y, d.x * c.y + d.z * c.x) / flatly;
    q.x += wobble;
    vec2 inv = 1.0 / (abs(g) + 1e-4) * vec2(g.x < 0.0 ? -1.0 : 1.0, g.y < 0.0 ? -1.0 : 1.0);
    vec2 a = (-s.xy - q) * inv;
    vec2 b = (s.xy - q) * inv;
    float into = max(min(a.x, b.x), min(a.y, b.y));
    float out2 = min(max(a.x, b.x), max(a.y, b.y));
    if (out2 < max(into, 0.0)) continue;
    float high = d.y / flatly * max(into, 0.0);
    float solid = 1.0 - smoothstep(s.z * 0.8, s.z * 1.15, high);
    // And anybody who is standing up in it, one at a time.
    float who = smoothstep(0.35, 0.75, sin((q.x + g.x * into) * 5.1) * sin((q.y + g.y * into) * 4.3 + 0.7) + 0.4);
    solid = max(solid, who * (1.0 - smoothstep(s.w * 0.85, s.w * 1.1, high)));
    most = max(most, solid);
  }
  return most;
}
#endif
/** What is standing on the other side of it is standing in it as well, on its head: earth, and then reeds, and then sky. */
vec3 bankIn(vec3 d, vec3 sky, vec3 mud) {
  float flatly = max(length(d.xz), 0.05);
  vec2 go = d.xz / flatly;
  float over = dot(go, vSide.xy);
  float far = max(0.0, (over > 0.0 ? 1.0 - vUv.y : vUv.y) * 2.0 * vSide.z - ${under.toFixed(2)}) / max(abs(over), 0.07);
  float high = d.y / flatly * far;
  vec2 hit = vP.xz + go * far;
  float rag = texture(uStuff, vec3(hit * 0.043, 7.0)).z;
  float reeds = texture(uStuff, vec3(hit * vec2(0.31, 0.27), 7.0)).z;
  float top = 0.35 + 1.3 * rag + 1.7 * smoothstep(0.5, 0.8, reeds) * smoothstep(0.42, 0.6, rag);
  float on = (1.0 - smoothstep(top * 0.7, top * 1.1, high)) * (1.0 - smoothstep(30.0, 90.0, far));
  return mix(sky, mix(mud, min(sky, vec3(0.6)), 0.04 + 0.34 * smoothstep(8.0, 60.0, far)), on);
}
#endif
void main() {
#ifdef HOLE${ford ? `
  // It only gets out of the way where it was in it. Under the banks nobody will know.
  vec2 off = vP.xz - vec2(${ford.x.toFixed(3)}, ${ford.z.toFixed(3)});
  if (abs(dot(off, vec2(${ford.ax.toFixed(4)}, ${ford.az.toFixed(4)}))) > ${ford.half.toFixed(2)} || dot(off, vec2(${ford.az.toFixed(4)}, ${(-ford.ax).toFixed(4)})) > ${ford.end.toFixed(2)}) discard;` : ''}
  vec2 down = vFall.xy;
#else
  float lip = -9.0;
  for (int i = 0; i < 2; i++) {
    if (uParted[i].w < 0.01) continue;
    vec2 d = vP.xz - uParted[i].xy;
    lip = max(lip, 1.0 - length(d) / brimOf(uParted[i], atan(d.y, d.x)));
  }
  if (lip > 0.0) discard;
  vec2 down = vec2(0.0);
#endif
  vec3 v = normalize(vP - cameraPosition);
  float away = distance(vP, cameraPosition);
  vec2 q = vP.xz * 0.035;
  float a = texture(uStuff, vec3(q * vec2(0.6, 2.2) + uTime * vec2(0.004, 0.002), 7.0)).z;
  float b = texture(uStuff, vec3(q * vec2(1.9, 5.0) - uTime * vec2(0.006, 0.0), 7.0)).z;
  // From close to there is a great deal more going on in it, and it is all going the same way.
  float close = smoothstep(46.0, 8.0, away);
  vec2 r1 = texture(uStuff, vec3(vP.xz * vec2(0.17, 0.34) + uTime * vec2(0.021, 0.008), 7.0)).xy - 0.5;
  vec2 r2 = texture(uStuff, vec3(vP.zx * vec2(0.62, 0.4) + uTime * vec2(-0.017, 0.043), 7.0)).xy - 0.5;
  vec2 rip = (r1 * 0.42 + r2.yx * 0.3) * close + ringsAt(vP.xz) * 0.3;
  vec3 n = normalize(vec3((a - 0.5) * 0.22 + (b - 0.5) * 0.16 + rip.x + down.x, 1.0, (a - 0.5) * 0.3 + (b - 0.5) * 0.24 + rip.y + down.y));
  vec3 r = reflect(v, n);
  float m = max(0.0, dot(r, uMoonDir));
  float bank = smoothstep(0.0, 0.13, vUv.y) * smoothstep(1.0, 0.87, vUv.y);
  vec3 c = mix(uAirDark * 1.2, uAirMoon * 0.5, 0.25 + 0.75 * pow(m, 5.0)) * (0.7 + 0.5 * a);
  float day = smoothstep(0.0, 0.45, uDay);
  if (day > 0.0) {
    // By day it is a brown river with a sky lying on it, ruffled in some places and flat in others.
    vec2 lean = wavelets(vP.xz, uTime, away) * mix(0.35, 1.25, smoothstep(0.34, 0.62, a)) + ringsAt(vP.xz) * 0.3 + (vec2(a, b) - 0.5) * 0.05;
#ifndef TOWN
    // Out here there is nothing to keep the wind off it.
    vec2 r3 = texture(uStuff, vec3(vP.xz * vec2(1.1, 0.72) + uTime * vec2(0.05, -0.036), 7.0)).xy - 0.5;
    lean = lean * 1.45 + (r2.yx * 0.16 + r3 * 0.13) * smoothstep(30.0, 5.0, away);
#endif
    vec3 wave = normalize(vec3(lean.x + down.x, 1.0, lean.y + down.y));
    vec3 up = reflect(v, wave);
    up = normalize(vec3(up.x, abs(up.y) + 0.012, up.z));
    float glance = 0.06 + 0.94 * pow(1.0 - saturate(dot(wave, -v)), 3.6);
    vec3 deep = mix(uAirDark * 0.6, vec3(0.03, 0.032, 0.019), 0.68) * (0.4 + 0.55 * uDay);
    vec3 sky = skyIn(up);
#ifndef TOWN
    glance = 0.045 + 0.955 * pow(1.0 - saturate(dot(wave, -v)), 4.6);
    deep = vec3(0.016, 0.021, 0.017) * (0.5 + 0.5 * uDay);
    vec3 mud = vec3(0.05, 0.038, 0.024) * (0.35 + 0.65 * uDay);
#endif
#if !defined(TOWN) && defined(HOLE)
    // Where it is still flat it has the same bank in it as the rest does.
    sky = mix(mud, sky, smoothstep(0.3, 0.75, up.y) * 0.8);
#endif
#if !defined(TOWN) && !defined(HOLE)
    sky = bankIn(up, sky, mud);
    sky = mix(sky, mud * 0.7 + min(sky, vec3(0.6)) * 0.05, 0.97 * afloat(up, (a - 0.5) * 0.7 + lean.x * 2.0));
    // Every wave that is leaning the right way has got the sun on it.
    float path = pow(max(0.0, dot(up, uMoonDir)), 260.0) + 0.16 * pow(max(0.0, dot(up, uMoonDir)), 40.0);
    sky += uGlint * vec3(1.0, 0.74, 0.44) * path * 1.6;
#endif
#ifdef TOWN
    vec2 here = townOf(vP);
    vec4 stood = here.x > -26.0 && here.x < 0.0 && here.y > -18.0 && here.y < 16.0 ? quayIn(here, up) : vec4(0.0);
    sky = mix(sky, stood.rgb * (0.5 + 0.7 * uDay), stood.a);
#endif
    vec3 wet = mix(deep, sky, glance);
#if !defined(WALLED) && !defined(HOLE)
    // It stands up a little where it has been asked to stop.
    wet = mix(wet, (uMid + uLow) * 0.42 + 0.05, 0.8 * smoothstep(-0.06, -0.01, lip + 0.02 * sin(uTime * 2.3 + (vP.x + vP.z) * 4.0) + 0.05 * (b - 0.5)));
#endif
#ifdef TOWN
    // Where it laps there is a dark line, and a light one that can't keep still.
    float near = lapping(here);
    float lap = near + 0.03 * sin(uTime * 1.7 + (here.x + here.y) * 3.1) + 0.022 * sin(uTime * 2.9 - (here.x - here.y) * 7.3);
    wet *= 1.0 - 0.45 * smoothstep(0.34, 0.0, near);
    wet = mix(wet, (uMid + uLow) * 0.42 + 0.05, smoothstep(0.024, 0.0, abs(lap - 0.1)) * 0.75 * smoothstep(16.0, 5.0, away));
#endif
    c = mix(c, wet, day);
  }
#ifdef HOLE
  // It goes down in ropes, and there is a white line where it stops to look.
  float rope = texture(uStuff, vec3(vUv.x * 1.9, vFall.w * 0.35 + uTime * 0.16, 7.0)).z;
  float lip = smoothstep(0.055, 0.0, abs(vFall.z - 0.08 - 0.07 * rope))${ford ? ' * (0.4 + 0.9 * smoothstep(0.42, 0.68, rope))' : ''};
  vec3 froth = (uMid + uLow) * 0.55 + uOver * 0.12 + 0.03;
  c = mix(c * (1.0 - 0.35 * smoothstep(0.25, 0.8, vFall.z)), froth, clamp(0.6 * lip + smoothstep(0.52, 0.72, rope) * 0.42 * smoothstep(0.1, 0.3, vFall.z), 0.0, 0.8));
#endif
  c += uGlint * vec3(0.667, 0.657, 0.661) * (smoothstep(0.985, 0.999, m) * 0.85 + pow(m, 60.0) * 0.16) * smoothstep(0.34, 0.66, a * 0.5 + b * 0.5);
  // Whoever has a light on the bank has it in the water as well, in pieces.
  vec3 low = normalize(vec3(v.x + rip.x * 0.6, abs(v.y), v.z + rip.y * 0.6));
  c += (fireAlong(vP, low, uFire, uTall.x) + fireAlong(vP, low, uSmallFire, uTall.y)) * 0.75 * smoothstep(0.3, 0.6, a * 0.5 + b * 0.5);
  float f = 1.0 - exp(-away * 0.0065 * uMist);
  c = mix(c, hazeAlong(v), f);
  if (bank < 0.35 + (b - 0.5) * 0.5) discard;
  gl_FragColor = vec4(c, 1.0);
}`,
  });
  const river = new THREE.Mesh(g, water(-1));
  // Most of them have never heard of anybody.
  if (!town && !ford) return river;
  for (const k of [0, 1]) {
    const m = new THREE.Mesh(hole, water(k));
    m.frustumCulled = false;
    river.add(m);
  }
  // Only when there is anybody it would do that for.
  river.onBeforeRender = () => river.children.forEach((m, k) => {
    const p = night.uParted.value[k] as THREE.Vector4;
    if (!ford) m.visible = p.w > 0.01;
    else {
      const [x, z, r] = [p.x - ford.x, p.y - ford.z, p.z * 1.1];
      m.visible = p.w > 0.01 && Math.abs(x * ford.ax + z * ford.az) < ford.half + r && x * ford.az - z * ford.ax < ford.end + r;
    }
  });
  return river;
}

/** Cut corn in rows and grass by the walls, thousands of each, by slices of the field. */
// Blades are snipped out of felt: a strip that bends over and comes to a point.
export interface Blade {
  x: number;
  z: number;
  h: number;
  lean: number;
  dir: number;
  w: number;
  /** A velvet knob on the end of it, this long. */
  knob?: number;
  /** Or something else: how much fatter than a bulrush, what colour, and how many sides are worth cutting. */
  husk?: { fat: number; color: [number, number, number]; sides: number };
  /** Where the foot of it is, if that isn't the ground. */
  y?: number;
}
/** `flat` is how much of the light that comes from overhead they take. What stands by the road gets most of its light from the side, first thing. */
export function blades(list: Blade[], c: [number, number, number], tip: [number, number, number], flat = 0.8): THREE.BufferGeometry {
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
        pos.push(b.x + cx * out - cz * b.w * w * m, (b.y ?? 0) + b.h * t, b.z + cz * out + cx * b.w * w * m);
        nor.push(cx * 0.35 - cz * m * 0.45, flat, cz * 0.35 + cx * m * 0.45);
        for (let k = 0; k < 3; k++) col.push(lerp(c[k] as number, tip[k] as number, t));
        surf.push(0, 2.4, 0.9, 0.5);
        bake.push(0.42 + 0.58 * t, 0);
      }
    }
    idx.push(base, base + 1, base + 3, base, base + 3, base + 2, base + 2, base + 3, base + 4);
    if (!b.knob) continue;
    // Four sides of brown velvet, and nothing inside.
    const at = pos.length / 3;
    const { fat, color: brown, sides } = b.husk ?? { fat: 1, color: tint('moorit', 0.62), sides: 5 };
    const [px, pz] = [b.x + cx * b.lean * 0.82, b.z + cz * b.lean * 0.82];
    for (const [t, r] of [[0, 0.5], [b.husk ? 0.3 : 0.12, 1], [b.husk ? 0.62 : 0.88, b.husk ? 0.82 : 1], [1, b.husk ? 0.12 : 0.4]] as const)
      for (let k = 0; k < sides; k++) {
        const a = (k / sides) * Math.PI * 2;
        // Heavy at the end, so it hangs over.
        const over = b.husk ? t * b.knob * 0.55 * Math.min(1, b.lean * 4) : 0;
        pos.push(px + cx * over + Math.cos(a) * 0.017 * fat * r, (b.y ?? 0) + b.h * 0.88 + b.knob * t - over * 0.4, pz + cz * over + Math.sin(a) * 0.017 * fat * r);
        nor.push(Math.cos(a), t === 1 ? 1 : 0.1, Math.sin(a));
        col.push(...brown);
        surf.push(0, 3, 0.95, 0.9);
        bake.push(0.7 + 0.3 * t, 0);
      }
    for (let j = 0; j < 3; j++)
      for (let k = 0; k < sides; k++) {
        const [q, r] = [at + j * sides + k, at + j * sides + ((k + 1) % sides)];
        idx.push(q, q + sides, r, r, q + sides, r + sides);
      }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
  g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  g.setAttribute('aSurf', new THREE.Float32BufferAttribute(surf, 4));
  g.setAttribute('aBake', new THREE.Float32BufferAttribute(bake, 2));
  g.setIndex(idx);
  return g;
}

export const grass = (root = tint('mossDark', 0.65), tip = tint('sage', 0.8), flat = 0.8): THREE.BufferGeometry =>
  blades(
    Array.from({ length: 11 }, (_, i) => ({ x: (hash(i + 50) - 0.5) * 0.26, z: (hash(i + 59) - 0.5) * 0.26, h: 0.13 + hash(i + 54) * 0.22, lean: 0.05 + 0.15 * hash(i + 56), dir: i * 2.4, w: 0.013 + 0.007 * hash(i + 44) })),
    root,
    tip,
    flat,
  );

/** Short, and a great many of them, where sheep have been at it: so fine that it is a nap on the ground and not a row of leeks. */
export const lawn = (): THREE.BufferGeometry => {
  const root = mixTint('mossDark', 'moss', 0.55, 0.8);
  const many = (from: number, n: number, more: (i: number) => { h: number; lean: number; w: number }): Blade[] =>
    Array.from({ length: n }, (_, i) => {
      const [a, d] = [hash(from + i) * Math.PI * 2, Math.sqrt(hash(from + i + 40)) * 0.2];
      return { x: Math.cos(a) * d, z: Math.sin(a) * d, dir: hash(from + i + 80) * Math.PI * 2, ...more(i + from) };
    });
  return blades(
    many(900, 17, (k) => ({ h: 0.07 + 0.14 * hash(k + 200) ** 1.5, lean: 0.03 + 0.09 * hash(k + 260), w: 0.0055 + 0.003 * hash(k + 320) })),
    root,
    mixTint('moss', 'raffiaDark', 0.34, 0.98),
    0.62,
  );
};

/** What nobody cut, gone to seed. */
export const dry = (): THREE.BufferGeometry =>
  blades(
    [
      ...Array.from({ length: 8 }, (_, i) => ({ x: (hash(i + 250) - 0.5) * 0.24, z: (hash(i + 259) - 0.5) * 0.24, h: 0.42 + hash(i + 254) * 0.34, lean: 0.1 + 0.2 * hash(i + 256), dir: i * 2.4, w: 0.0072, knob: 0.08 + 0.05 * hash(i + 251), husk: { fat: 0.6, color: tint('raffia', 0.5 + 0.2 * hash(i + 252)), sides: 3 } })),
      ...Array.from({ length: 7 }, (_, i) => ({ x: (hash(i + 270) - 0.5) * 0.26, z: (hash(i + 279) - 0.5) * 0.26, h: 0.16 + hash(i + 274) * 0.2, lean: 0.12 + 0.2 * hash(i + 276), dir: i * 2.4 + 1, w: 0.011 })),
    ],
    mixTint('moss', 'raffiaDark', 0.3, 0.8),
    tint('raffia', 0.6),
    0.25,
  );

/** Teasels: what they brush the nap up with, in a town that makes blankets. Half as big as they will be, so that they don't bend like grass. */
export const teasel = (): THREE.BufferGeometry => {
  const heads = [[0, 0, 0.66, 1], [0.08, 0.5, 0.5, 0.8], [-0.07, 2.7, 0.44, 0.74], [0.05, 4.4, 0.36, 0.66]] as const;
  const list: Blade[] = [];
  heads.forEach(([out, dir, h, size], i) => {
    const lean = Math.abs(out) * 1.3 + 0.01;
    const turn = i === 0 ? 0.4 : dir;
    list.push({ x: 0, z: 0, h, lean, dir: turn, w: 0.0082 }, { x: 0, z: 0, h, lean, dir: turn + 0.35, w: 0.006, knob: 0.062 * size, husk: { fat: 1.05 * size, color: tint('moorit', 0.78), sides: 6 } });
    // The spikes round the bottom of each come up past the top of it.
    const [tx, tz] = [Math.cos(turn) * lean * 0.82, Math.sin(turn) * lean * 0.82];
    for (let k = 0; k < 5; k++) list.push({ x: tx, z: tz, y: h * 0.87, h: (0.05 + 0.03 * hash(i * 7 + k)) * size, lean: 0.036 * size, dir: k * 1.257 + i, w: 0.0022 });
  });
  for (let k = 0; k < 6; k++) list.push({ x: 0, z: 0, y: 0.02 + 0.12 * Math.floor(k / 2), h: 0.09, lean: 0.15 - 0.03 * Math.floor(k / 2), dir: k * Math.PI + Math.floor(k / 2) * 1.5, w: 0.014 });
  return blades(list, tint('mossDark', 0.9), tint('raffiaDark', 0.8), 0.25);
};

/** Grass bends. What the reapers left is too short and too dry to. With a `reach`, it lies down flat before it is that far off. */
export const leafy = (reach = 0): THREE.Material =>
  paint({
    bump: 0.4,
    key: reach > 0 ? `tuft${reach}` : 'tuft',
    side: THREE.DoubleSide,
    declare: reach > 0 ? 'uniform float uMown;' : '',
    sway: /* glsl */ `
#ifdef USE_INSTANCING
{
  vec3 root = instanceMatrix[3].xyz;
  // Tall things lean over as far as short ones do, and not until they are lying down.
  float w = position.y * position.y * 3.5 / (1.0 + 2.6 * position.y * position.y);
  float gust = sin(uTime * 2.1 + root.x * 0.6 + root.z * 0.4) * 0.05 + sin(uTime * 5.3 + root.x * 2.0) * 0.015;
  vec2 over = (uWind.xz * 0.35 + gust) * w;
  transformed.xz += over;
  transformed.y -= 0.45 * dot(over, over) / max(0.3, position.y);
  // A stalk an inch from the lens is a tree.
  transformed *= smoothstep(0.9, 1.9, distance(root, cameraPosition));${reach > 0 ? `
  transformed *= smoothstep(${reach.toFixed(1)}, ${(reach * 0.62).toFixed(1)}, distance(root.xz, cameraPosition.xz) / uMown);` : ''}
}
#endif`,
  });

export function makeTufts(clear: (x: number, z: number) => boolean): THREE.Mesh[] {
  const m = new THREE.Matrix4();
  const qn = new THREE.Quaternion();
  const up = new THREE.Vector3(0, 1, 0);
  type Spot = { x: number; z: number; s: number; a: number };
  const mat = leafy();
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
    const mesh = new THREE.Mesh(shaped(packed({ position: pos, normal: nor, color: col, surf, bake }), idx), mat);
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
  return [...wedges(rows).map((w, i) => stubble(w, lots[i] as Spot[])), ...fill(grass(), banks)];
}

/** What grows along a road nobody mends: grass where the wheels don't go, and reeds wherever it is wet enough. Nothing grows where it isn't `clear`. */
export function makeVerge(clear: (x: number, z: number) => boolean): THREE.InstancedMesh[] {
  const mat = leafy();
  type Spot = { x: number; y: number; z: number; s: number; a: number };
  const turf: Spot[] = [];
  const reed: Spot[] = [];
  for (let i = 0; i < 2300; i++) {
    const at = 1.4 + 58 * hash(i + 2000);
    const side = hash(i + 2100) < 0.5 ? -1 : 1;
    const k = hash(i + 2200);
    const off = side * (1.55 + 5.4 * k * k);
    if (Math.abs(at - BRIDGE.at) < 5.2) continue;
    // Clumps, with bare places between them.
    if (noise3(at * 0.6, side * 3, off * 0.5) < -0.12) continue;
    const p = beside(at, off);
    const y = laneY(p.x, p.z, at, off, 99);
    if (y < WATER + 0.08) continue;
    turf.push({ x: p.x, y, z: p.z, s: 0.5 + 0.6 * hash(i + 2300) ** 2 + 0.3 * k, a: i });
  }
  for (let i = 0; i < 2600 && reed.length < 230; i++) {
    const [at, off] = [12 + 49 * hash(i + 3000), -15 + 30 * hash(i + 3100)];
    const p = beside(at, off);
    const edge = offRiver(p.x, p.z) - riverHalf(p.x);
    // As near as it can be to where the ground really is.
    const y = Math.max(Math.abs(off) < EDGE ? laneY(p.x, p.z, at, off, 99) : landY(p.x, p.z), WATER - 0.32);
    if (edge < -0.9 || edge > 1.0 || y > WATER + 0.45 || Math.hypot(p.x - BRIDGE.x, p.z - BRIDGE.z) < 5) continue;
    // Not under the road, or they come up through it.
    if (offWay(ROAD, p.x, p.z).d < 3) continue;
    if (noise3(p.x * 0.4, 7, p.z * 0.4) < 0.0) continue;
    reed.push({ x: p.x, y, z: p.z, s: 0.75 + 0.5 * hash(i + 3200), a: i });
  }
  // Up the hill by the gate, and down to the water: rougher than along the road, because nobody has the time.
  const straw: Spot[] = [];
  const spiky: Spot[] = [];
  for (let i = 0; i < 900; i++) {
    const [u, v] = [-5.2 + 19 * hash(i + 3400), GATE.v + 1.1 + 12.5 * hash(i + 3500) ** 1.25];
    const p = inTown(u, v);
    const w = roadside(p.x, p.z);
    if (Math.abs(w.off) < 2.05) continue;
    const clump = noise3(u * 0.42, 5, v * 0.42);
    const y = drawnY(p.x, p.z);
    if (clump < -0.05 || y < WATER + 0.12 || !clear(p.x, p.z)) continue;
    const s = 0.7 + 0.75 * hash(i + 3600);
    if (i % 5 < 3) turf.push({ x: p.x, y, z: p.z, s: s * 1.15, a: i });
    else if (clump > 0.12 || i % 5 === 3) straw.push({ x: p.x, y, z: p.z, s, a: i });
    if (i % 17 === 5 && clump > 0.05) spiky.push({ x: p.x, y, z: p.z, s: 1.5 + 0.7 * hash(i + 3700), a: i });
  }
  // And here and there all the way along.
  for (let i = 0; i < 620; i++) {
    const at = 1.6 + 57 * hash(i + 3800);
    const off = (hash(i + 3900) < 0.5 ? -1 : 1) * (1.85 + 3.6 * hash(i + 4000));
    if (Math.abs(at - BRIDGE.at) < 5.4 || noise3(at * 0.5, 11, off * 0.4) < 0.1) continue;
    const p = beside(at, off);
    const y = drawnY(p.x, p.z);
    if (y < WATER + 0.12 || !clear(p.x, p.z)) continue;
    straw.push({ x: p.x, y, z: p.z, s: 0.65 + 0.6 * hash(i + 4100), a: i });
    if (i % 11 === 0) spiky.push({ x: p.x, y, z: p.z, s: 1.4 + 0.6 * hash(i + 4200), a: i });
  }
  return [...planted(grass(mixTint('mossDark', 'moss', 0.5, 0.72), mixTint('moss', 'raffiaDark', 0.4, 1.05), 0.25), turf, mat), ...planted(reeds(), reed, mat), ...planted(dry(), straw, mat), ...planted(teasel(), spiky, mat)];
}

/** What stands with its feet in a river. */
export const reeds = (): THREE.BufferGeometry =>
  blades(
    Array.from({ length: 9 }, (_, i) => ({ x: (hash(i + 150) - 0.5) * 0.5, z: (hash(i + 159) - 0.5) * 0.5, h: 0.8 + hash(i + 154) * 0.75, lean: 0.08 + 0.2 * hash(i + 156), dir: i * 2.4, w: 0.012 + 0.006 * hash(i + 144), ...(i % 4 === 1 ? { knob: 0.15 } : {}) })),
    tint('mossDark', 0.55),
    tint('raffiaDark', 0.72),
  );

/** Where one clump of something is, how big, and which way round. */
export interface Clump {
  x: number;
  y: number;
  z: number;
  s: number;
  a: number;
}
/** A lot of one thing, a patch of ground at a time, so that whatever is behind the camera costs nothing. */
export function planted(geo: THREE.BufferGeometry, all: readonly Clump[], mat: THREE.Material, patch = 26): THREE.InstancedMesh[] {
  const m = new THREE.Matrix4();
  const q = new THREE.Quaternion();
  const up = new THREE.Vector3(0, 1, 0);
  const by = new Map<string, Clump[]>();
  for (const p of all) {
    const key = `${Math.floor(p.x / patch)}/${Math.floor(p.z / patch)}`;
    by.set(key, [...(by.get(key) ?? []), p]);
  }
  return [...by.values()].map((spots) => {
    const mesh = new THREE.InstancedMesh(geo, mat, spots.length);
    spots.forEach((p, i) => mesh.setMatrixAt(i, m.compose(new THREE.Vector3(p.x, p.y - 0.01, p.z), q.setFromAxisAngle(up, p.a), new THREE.Vector3(p.s, p.s, p.s))));
    mesh.receiveShadow = true;
    mesh.computeBoundingSphere();
    return mesh;
  });
}

/** Heather, on its way from one colour to the other. */
export const heather = (): THREE.BufferGeometry =>
  blades(
    Array.from({ length: 9 }, (_, i) => {
      const [a, d] = [hash(i + 1700) * Math.PI * 2, 0.05 + 0.2 * Math.sqrt(hash(i + 1720))];
      return {
        x: Math.cos(a) * d, z: Math.sin(a) * d, h: 0.15 + 0.17 * hash(i + 1740), lean: 0.05 + 0.13 * hash(i + 1760), dir: a + hash(i + 1780) - 0.5, w: 0.0075,
        knob: 0.075 + 0.05 * hash(i + 1800),
        husk: { fat: 0.95 + 0.4 * hash(i + 1820), color: i % 4 === 3 ? mixTint('moorit', 'rust', 0.4, 0.95) : mixTint('madder', 'slate', 0.42 + 0.2 * hash(i + 1840), 0.9), sides: 3 },
      };
    }),
    tint('mossDark', 0.45),
    tint('moorit', 0.7),
    0.5,
  );

/** Bracken, gone over. */
export const bracken = (): THREE.BufferGeometry => {
  const list: Blade[] = [];
  for (let i = 0; i < 6; i++) {
    const dir = i * 1.05 + hash(i + 1900) * 0.7;
    const [h, lean] = [0.34 + 0.24 * hash(i + 1910), 0.3 + 0.2 * hash(i + 1920)];
    list.push({ x: 0, z: 0, h, lean, dir, w: 0.008 });
    for (let k = 1; k <= 5; k++) {
      const t = k / 6 + 0.08;
      const [x, z] = [Math.cos(dir) * lean * t * t, Math.sin(dir) * lean * t * t];
      const size = 0.19 * (1.15 - t);
      for (const m of [-1, 1]) list.push({ x, z, y: h * t, h: 0.05 - 0.09 * t, lean: size, dir: dir + m * 1.25, w: 0.026 * (1.2 - t) });
    }
  }
  return blades(list, mixTint('rust', 'moss', 0.55, 0.62), mixTint('rust', 'stubbleDark', 0.35, 0.95), 0.75);
};
