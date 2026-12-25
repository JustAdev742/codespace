// Breakfast time in a town that works wool: something going up every chimney, and something hanging in the air.

import * as THREE from 'three';
import { ARCH, GATE, ROOM, SQUARE, inTown } from '../sim/valley.ts';
import { NOISE } from './fire.ts';
import { hash } from './noise.ts';
import { AIR, AIRS, QUIET, night } from './paint.ts';
import { HOUSES } from './town.ts';

/** The layer that only the player's own camera looks at: nobody else would think to mention any of this. */
const ONLY_HERS = 1;
/** How far up it goes before there is none of it left. */
const TALL = 7.5;
const ROWS = 34;
/** Where the pot is on each kind of house. */
const POT = [
  [-1.75, 6.34, -0.25],
  [1.15, 8.74, -1.0],
] as const;
/** The first three have been built again, for close to, by somebody with ideas of their own about chimneys. The gatehouse hasn't one. */
const AGAIN = [{ u: 1.75, y: 9.72, v: -10.4 }, { u: 9.5, y: 6.24, v: -1.1 }, null] as const;

/** Somewhere that something comes up out of, and how much of it. */
export interface Pot {
  x: number;
  y: number;
  z: number;
  much: number;
  big?: number;
}
const pots = (): Pot[] =>
  HOUSES.flatMap((h, i) => {
    const near = AGAIN[i];
    if (near === null) return [];
    // Somebody is always still in bed.
    const much = i < 2 ? 1 : hash(i + 71) < 0.24 ? 0 : 0.55 + 0.45 * hash(i + 72);
    if (much === 0) return [];
    if (near) return [{ ...inTown(near.u, near.v), y: SQUARE + near.y, much }];
    const [x, y, z] = POT[h.kind ?? 0] as (typeof POT)[number];
    const [c, s] = [Math.cos(h.yaw), Math.sin(h.yaw)];
    return [{ x: h.x + (x * c + z * s) * h.size, y: h.y + y * h.size, z: h.z + (z * c - x * s) * h.size, much }];
  });

/** And off the breakfast: the pot over the fire, and the one bowl on the table. */
const PORRIDGE = [
  { ...inTown(ROOM.u0 + 2.2, ROOM.v0 + 0.24), y: SQUARE + 0.84, much: 0.7, big: 0.085 },
  { ...inTown(7.96, 1.22), y: SQUARE + 0.82, much: 1.1, big: 0.072 },
];

/** Breakfast, all over the town. */
export const breakfasts = (): Pot[] => [...pots(), ...PORRIDGE];

/** A teased-out rope of fleece going up from each of them. */
export function chimneySmoke(from: readonly Pot[] = breakfasts()): THREE.Mesh<THREE.BufferGeometry, THREE.ShaderMaterial> {
  const at: number[] = [];
  const go: number[] = [];
  const big: number[] = [];
  const idx: number[] = [];
  from.forEach((p, i) => {
    const base = at.length / 3;
    for (let r = 0; r <= ROWS; r++)
      for (const m of [-1, 1]) {
        at.push(p.x, p.y, p.z);
        go.push(r / ROWS, m, hash(i + 91), p.much);
        big.push(p.big ?? 1);
      }
    for (let r = 0; r < ROWS; r++) {
      const a = base + r * 2;
      idx.push(a, a + 1, a + 3, a, a + 3, a + 2);
    }
  });
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(at, 3));
  g.setAttribute('aGo', new THREE.Float32BufferAttribute(go, 4));
  g.setAttribute('aBig', new THREE.Float32BufferAttribute(big, 1));
  g.setIndex(idx);
  const m = new THREE.Mesh(
    g,
    new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      side: THREE.DoubleSide,
      blending: THREE.CustomBlending,
      blendSrc: THREE.OneFactor,
      blendDst: THREE.OneMinusSrcAlphaFactor,
      uniforms: { uMuch: { value: 1 }, uLaid: { value: new THREE.Vector4(0, 0, 0, 1) }, ...AIRS, uStuff: night.uStuff, uTime: night.uTime, uWind: night.uWind, uDay: night.uDay, uLow: night.uLow, uMid: night.uMid, uDrain: night.uDrain, uQuiet: night.uQuiet, uWas: night.uWas, uBrought: night.uBrought, uBare: night.uBare },
      vertexShader: /* glsl */ `
attribute vec4 aGo;
attribute float aBig;
uniform float uTime;
// Where the one bowl has been pushed to, and whether it is there at all.
uniform vec4 uLaid;
varying float vStill;
${QUIET}
uniform vec3 uWind;
varying vec4 vGo;
varying vec3 vAt;
varying float vBowl;
// Straight up for as long as it is warm. After that it goes wherever everything else is going.
vec3 way(float t) {
  float beat = floor(uTime * 12.0) / 12.0;
  float up = t * ${TALL.toFixed(1)} * (0.72 + 0.5 * aGo.z);
  float own = aGo.z * 40.0;
  // There is no wind indoors.
  vec3 p = (vec3(-0.5, 0.0, -0.32) * t * t * 3.4 + uWind * t * t * 1.6) * step(0.5, aBig);
  p.y = up;
  p.x += (sin(up * 1.05 - beat * 0.8 + own) + 0.24 * sin(up * 2.3 - beat * 1.3 + own * 2.0)) * 0.3 * t;
  p.z += (cos(up * 0.9 - beat * 0.7 + own) + 0.24 * cos(up * 2.1 - beat * 1.1 + own)) * 0.3 * t;
  return position + p * aBig + uLaid.xyz * step(aBig, 0.08);
}
void main() {
  vGo = aGo;
  vBowl = step(aBig, 0.08);
  vGo.w *= mix(1.0, uLaid.w, vBowl);
  // It goes when the fire under it does, from the bottom up.
  vStill = 1.0 - smoothstep(0.35, 0.8, sinceQuiet(position.xz) - aGo.x * 0.55);
  vAt = way(aGo.x);
  vec4 a = viewMatrix * vec4(vAt, 1.0);
  vec4 b = viewMatrix * vec4(way(aGo.x + 0.04), 1.0);
  vec2 along = b.xy / -b.z - a.xy / -a.z;
  along /= max(length(along), 1e-5);
  a.xy += vec2(-along.y, along.x) * aGo.y * mix(0.15, 0.98, pow(aGo.x, 0.75)) * aBig;
  gl_Position = projectionMatrix * a;
}`,
      fragmentShader: /* glsl */ `
${NOISE}
${AIR}
uniform float uTime;
uniform float uDay;
uniform vec3 uLow;
uniform vec3 uMid;
uniform float uDrain;
uniform float uMuch;
varying vec4 vGo;
varying vec3 vAt;
varying float vStill;
varying float vBowl;
void main() {
  if (vStill < 0.01) discard;
  float beat = floor(uTime * 12.0) / 12.0;
  float t = vGo.x;
  float own = vGo.z * 7.0;
  float wide = mix(0.15, 0.98, pow(t, 0.75));
  // Carded: it comes off the comb in locks, and every lock has hairs.
  float lock = lick(vec2(vGo.y * wide * 0.16 + own, t * 0.52 - beat * 0.03));
  float hair = brush(vec2(vGo.y * wide * 0.55 + own, t * 0.5 - beat * 0.03));
  // Nothing to it at the edges, and it comes apart the higher it gets.
  float a = smoothstep(1.0, 0.0, abs(vGo.y) * (1.12 + 0.25 * t) + (0.5 - lock) * (0.9 + 0.7 * t) + (0.5 - hair) * 0.6);
  a *= a * (1.6 - 0.6 * a);
  // Off a bowl there is only as much as you would blow away.
  if (vBowl > 0.5) a = smoothstep(1.0, 0.0, abs(vGo.y)) * smoothstep(0.3, 0.75, lock * 0.6 + hair * 0.5) * 0.42;
  a *= smoothstep(0.0, 0.05, t) * pow(1.0 - t, 1.25) * (0.35 + 0.3 * hair) * vGo.w * vStill;
  vec3 dir = normalize(vAt - cameraPosition);
  float toward = pow(clamp(dot(dir, uMoonDir) * 0.5 + 0.5, 0.0, 1.0), 3.0);
  vec3 c = mix(uAirDark * 2.0 + uAirMoon * 0.25, uMid * 0.62 + uAirMoon * (0.2 + 0.75 * toward), smoothstep(0.1, 0.9, uDay)) * (0.62 + 0.62 * hair + 0.25 * lock);
  a *= mix(0.45, 1.0, smoothstep(0.2, 0.9, uDay)) * uMuch;
  c = throughAir(c, vAt, cameraPosition);
  c = mix(c, vec3(dot(c, vec3(0.3, 0.55, 0.15))), uDrain);
  gl_FragColor = vec4(c * a, a);
}`,
    }),
  );
  m.frustumCulled = false;
  m.renderOrder = 3;
  m.layers.set(ONLY_HERS);
  return m;
}

/** How much of the air has something in it: across, up, and out through the gate. */
const ROOMY = [10, 4.4, 20] as const;

/** Fluff. You only see it where the sun comes in. */
export function fluff(count = 260): THREE.Mesh<THREE.InstancedBufferGeometry, THREE.ShaderMaterial> {
  const g = new THREE.InstancedBufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute([-1, -1, 0, 1, -1, 0, 1, 1, 0, -1, 1, 0], 3));
  g.setIndex([0, 1, 2, 0, 2, 3]);
  g.setAttribute('aSeed', new THREE.InstancedBufferAttribute(Float32Array.from({ length: count * 4 }, (_, i) => hash(i * 7 + 13)), 4));
  g.instanceCount = count;
  const o = inTown(0, 0);
  const [ax, az] = [inTown(1, 0).x - o.x, inTown(1, 0).z - o.z];
  const [ox, oz] = [inTown(0, 1).x - o.x, inTown(0, 1).z - o.z];
  const m = new THREE.Mesh(
    g,
    new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      blending: THREE.CustomBlending,
      blendSrc: THREE.OneFactor,
      blendDst: THREE.OneMinusSrcAlphaFactor,
      uniforms: { ...AIRS, uTime: night.uTime, uDay: night.uDay, uDrain: night.uDrain, uTallest: { value: 1080 } },
      vertexShader: /* glsl */ `
attribute vec4 aSeed;
uniform float uTime;
uniform float uTallest;
uniform vec3 uMoonDir;
varying vec2 vUv;
varying float vLit;
varying float vSeed;
void main() {
  vec3 room = vec3(${ROOMY.map((n) => n.toFixed(1)).join(', ')});
  // It has nowhere to be.
  vec3 k = fract(aSeed.xyz + uTime * vec3(0.004 + 0.006 * aSeed.w, -0.006 - 0.007 * aSeed.x, -0.004 - 0.004 * aSeed.y));
  vec3 p = (k - vec3(0.5, 0.0, 0.34)) * room;
  p += vec3(sin(uTime * 0.5 + aSeed.w * 40.0), 0.6 * sin(uTime * 0.7 + aSeed.x * 40.0), cos(uTime * 0.43 + aSeed.z * 40.0)) * 0.16;
  // Back up the beam to the wall: has it come through the arch, or over the top, or not at all?
  float back = max(0.0, ${GATE.v.toFixed(2)} - p.z);
  float y = p.y + back * uMoonDir.y / max(length(uMoonDir.xz), 0.1);
  float side = p.x + back * 0.02;
  float arch = ${(ARCH.high - ARCH.half).toFixed(2)} + sqrt(max(0.0, ${(ARCH.half ** 2).toFixed(3)} - side * side));
  float sun = back <= 0.0 ? 1.0 : max(smoothstep(${ARCH.half.toFixed(2)}, ${(ARCH.half - 0.12).toFixed(2)}, abs(side)) * smoothstep(arch, arch - 0.12, y), step(3.1, y) * step(2.6, abs(side)));
  vec3 at = vec3(${o.x.toFixed(4)}, ${SQUARE.toFixed(4)}, ${o.z.toFixed(4)}) + vec3(${ax.toFixed(5)}, 0.0, ${az.toFixed(5)}) * p.x + vec3(${ox.toFixed(5)}, 0.0, ${oz.toFixed(5)}) * p.z;
  at.y += p.y;
  vec4 v = viewMatrix * vec4(at, 1.0);
  float size = 0.009 + 0.017 * aSeed.w * aSeed.w * aSeed.w;
  // Never less than a dot and a half, and fainter instead.
  float least = 1.5 * -v.z / (projectionMatrix[1][1] * uTallest);
  float wide = max(size, least);
  float turn = uTime * (0.3 + aSeed.y) + aSeed.x * 6.28;
  v.xy += mat2(cos(turn), -sin(turn), sin(turn), cos(turn)) * position.xy * wide;
  vUv = position.xy;
  vSeed = aSeed.w;
  float edges = smoothstep(0.0, 0.08, k.x) * smoothstep(1.0, 0.92, k.x) * smoothstep(0.0, 0.05, k.y) * smoothstep(1.0, 0.8, k.y) * smoothstep(0.0, 0.1, k.z) * smoothstep(1.0, 0.85, k.z);
  // Against the light it shines. With the light behind you there is hardly any of it.
  float toward = clamp(dot(normalize(at - cameraPosition), uMoonDir) * 0.5 + 0.5, 0.0, 1.0);
  vLit = sun * edges * (0.22 + 1.5 * toward * toward) * min(1.0, 1.6 * (size * size) / (wide * wide)) * smoothstep(0.35, 1.2, -v.z);
  gl_Position = projectionMatrix * v;
}`,
      fragmentShader: /* glsl */ `
uniform vec3 uAirMoon;
uniform float uDay;
uniform float uDrain;
varying vec2 vUv;
varying float vLit;
varying float vSeed;
void main() {
  // A few hairs that have hold of each other.
  float a = atan(vUv.y, vUv.x);
  float r = length(vUv) * (1.0 + 0.35 * sin(a * 3.0 + vSeed * 20.0) + 0.2 * sin(a * 5.0 - vSeed * 30.0));
  float k = smoothstep(1.0, 0.1, r) * vLit * smoothstep(0.45, 0.95, uDay);
  vec3 c = uAirMoon * 4.0 + vec3(1.1, 0.8, 0.46);
  c = mix(c, vec3(dot(c, vec3(0.3, 0.55, 0.15))), uDrain);
  gl_FragColor = vec4(c * k, min(1.0, k * 0.7));
}`,
    }),
  );
  m.frustumCulled = false;
  m.renderOrder = 4;
  m.layers.set(ONLY_HERS);
  return m;
}
