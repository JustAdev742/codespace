// The way over the top, close to. A track comes up out of the river country between two heaps of rock, with a hut
// that nobody has lived in for some time; there are three houses down the other side, and then the road goes round
// the head of a dip, and along the edge of something that used to be a place.

import * as THREE from 'three';
import type { Made } from '../sculpt/jobs.ts';
import type { ThingName } from '../sculpt/things.ts';
import { geometryOf } from './freight.ts';
import { lampAt } from '../sim/country.ts';
import { DROVERS } from '../sim/drove.ts';
import { RACK, RING, hearthOf } from '../sim/fire.ts';
import { SEAT, type Upland } from '../sim/gap.ts';
import { ROAD } from '../sim/place.ts';
import type { Solid, World } from '../sim/types.ts';
import { DRAY, FACE, FOLD, FORD, GONE, HEM, HOLLOW, HUT, LAMP, NORTH, OLD_GATE, STOOL, TRACK, gap, gapYaw, inGap, ridgeAt, solidsOfUpland, upAt, uplandY } from '../sim/upland.ts';
import { GATE, toTown } from '../sim/valley.ts';
import { clamp, lerp, offWay, rightOf, smooth } from '../sim/vec.ts';
import type { CitySet } from './cityset.ts';
import { FairSet } from './fairset.ts';
import { NOISE, pile } from './fire.ts';
import { countryAt } from './lane.ts';
import { STANDING, bracken, dry, heather, lawn, leafy, makeRiver, planted, reeds, teasel, type Clump } from './land.ts';
import { chimneySmoke, type Pot } from './morning.ts';
import { fbm3, hash } from './noise.ts';
import { AIR, AIRS, night, paint } from './paint.ts';
import { mixTint } from './palette.ts';
import { SHADE_LAYER, merge, pair, shadeMat, spotsOf, type Lent, type Put } from './set.ts';
import { thinner } from './coarse.ts';
import { GROWS, unrolled, type Coat } from './terrain.ts';

type Things = Record<ThingName, Made>;

/** What there is at the bottom of the dip, and how full it is. */
const TARN = { s: 33, q: -30, level: -11.75, half: 9 } as const;
/** By the time that it has got somewhere, it has been on its way there for a while. */
const AHEAD = 8.8;
/** How far on it is, there: nought and it hasn't started, one and there is no colour left, two and there is nothing. */
export const blankAt = (edge: number, x: number, z: number): number => (edge + AHEAD - Math.hypot(x - GONE.x, z - GONE.z)) / 5.5;

// ---------------------------------------------------------------- the ground

const DROVE = ROAD.slice(24, 72);
const walls: readonly Solid[] = solidsOfUpland().filter((s) => (s.blocks && !s.id.startsWith('ledge')) || s.id.startsWith('fold') || s.id === 'dray');
/** How far this is from the foot of the nearest thing that has one. */
function footOf(x: number, z: number): number {
  let least = 99;
  for (const w of walls) {
    const [dx, dz] = [x - w.x, z - w.z];
    const reach = w.hx + w.hz + 4;
    if (Math.abs(dx) > reach || Math.abs(dz) > reach) continue;
    const [c, s] = [Math.cos(w.yaw), Math.sin(w.yaw)];
    const [a, b] = [Math.abs(dx * c - dz * s) - w.hx, Math.abs(dx * s + dz * c) - w.hz];
    least = Math.min(least, Math.max(a, b) > 0 ? Math.hypot(Math.max(0, a), Math.max(0, b)) : Math.max(a, b));
  }
  return least;
}
const fairground = (x: number, z: number): number => {
  const { u, v } = toTown(x, z);
  return Math.max(Math.abs(u) - 11.5, v - GATE.v, -19 - v);
};
const waysOff = (x: number, z: number): number => {
  const { s, q } = inGap({ x, z });
  return Math.min(offWay(TRACK, x, z).d, offWay(DROVE, x, z).d, Math.max(0, fairground(x, z)), Math.hypot(s - 38.5, (q + 2) * 0.8) - 8, Math.hypot(s - 60, q + 14) - 8);
};
/** Everywhere that people have stood about, waiting. */
const STOOD: readonly (readonly [number, number, number, number])[] = [
  // Where he has got his feet; the queue; whoever is behind the queue; the lamp; the way in at a hut; somewhere to leave a cart.
  [-3.4, 0.2, 4.6, 1], [-18, 0.2, 10.5, 0.24], [STOOL.s - 0.2, STOOL.q - 0.6, 1.5, 1], [LAMP.s, LAMP.q - 1.6, 1.8, 0.9], [HUT.s, HUT.q - 2.1, 1.5, 0.8], [DRAY.s, DRAY.q + 1.9, 2.6, 0.55], [OLD_GATE.s, OLD_GATE.q - 0.4, 1.3, 0.7],
  [HEM.green.s, HEM.green.q + 1.6, 4.4, 0.62], [HEM.well.s, HEM.well.q, 1.7, 1], [36.4, FOLD.q + 1.8, 2.2, 0.7],
];
const DOORS = HEM.houses.map((h, i) => {
  const p = gap(h.s, h.q);
  const yaw = gapYaw(-Math.PI / 2 + h.turn);
  const x = [-0.6, 0.7, 0.1][i] as number;
  return { x: p.x + x * Math.cos(yaw) + (h.hz + 0.3) * Math.sin(yaw), z: p.z - x * Math.sin(yaw) + (h.hz + 0.3) * Math.cos(yaw) };
});

function coat(x: number, z: number, y: number, ways: number): Coat {
  const rough = fbm3(x * 0.5, 3, z * 0.5, 3);
  const blot = fbm3(x * 0.075, 7, z * 0.075, 3);
  const ling = fbm3(x * 0.14 + 9, 2, z * 0.14, 3);
  const { s, q } = inGap({ x, z });
  // Grass that sheep have had, and then heather, which they haven't, and then bracken, which nobody wants.
  const green = mixTint('mossDark', 'moss', clamp(0.45 + rough * 0.9, 0, 1), 0.86);
  const pale = mixTint('moss', 'oatDark', 0.42, 0.88);
  const dryness = smooth(0.5 + blot * 1.7);
  const grazed = smooth((9 - Math.hypot(s - 39, q)) / 6);
  const heath = smooth((ling - 0.01) * 5.5) * (1 - grazed) * smooth((ways - 1.8) / 3.2);
  const fern = smooth((-ling - 0.12) * 6) * (1 - grazed) * smooth((ways - 2.4) / 3) * 0.75;
  const near = green.map((v, i) => lerp(v, pale[i] as number, dryness * 0.75)) as [number, number, number];
  // Further down there are farms.
  const farms = smooth((ways - 60) / 40) * smooth((3 - y) / 6);
  const far = farms > 0 ? countryAt(x, z, y - 9) : near;
  let bare = 0;
  if (ways < 13) {
    let stood = Math.min(offWay(TRACK, x, z).d - 1.5, offWay(DROVE, x, z).d - 1.9, fairground(x, z) + 1.4);
    for (const [a, b, r, long] of STOOD) stood = Math.min(stood, Math.hypot((s - a) * (long < 1 ? 0.62 : 1), q - b) - r * (long < 1 ? long * 1.6 : 1));
    for (const d of DOORS) stood = Math.min(stood, Math.hypot(x - d.x, z - d.z) - 1.0);
    bare = smooth(0.5 - (stood + rough * 1.5) * 1.05);
  }
  // Wherever it is too steep for anything to stand on, nothing has.
  const wet = Math.max(Math.abs(s - FORD.s) - FORD.half - 0.6, q - FORD.wide - 1.2, -q - FORD.left - 0.8);
  if (wet < 2.4) bare = Math.max(bare, smooth(0.62 - wet * 0.4 + rough));
  if (Math.hypot(s - TARN.s, q - TARN.q) < 14) bare = Math.max(bare, smooth((TARN.level + 0.55 - y + rough * 0.5) / 0.7));
  const foot = footOf(x, z);
  const rock = ridgeAt(s) > 0.02 && (q < NORTH + 1.4 || q > 6.2) ? smooth((1.5 - foot) / 1.5 + rough * 0.6) : 0;
  bare = Math.max(bare, rock * 0.8);
  let soil = mixTint('earth', 'stone', 0.42 + 0.3 * rock, 0.95);
  const inside = smooth(0.5 - fairground(x, z) * 0.5);
  if (inside > 0) {
    // Dry where they stand about, and wet where the sheep do.
    const { u, v } = toTown(x, z);
    const [pale, dark] = [mixTint('stubble', 'stone', 0.42, 1.06), mixTint('earth', 'stubbleDark', 0.3, 0.98)];
    const wet = clamp(smooth((u - 6.6) / 2.4) * 0.9 + smooth(0.5 - (Math.abs(u) - 0.8 + rough * 1.1)) * smooth((v + 9) / 3) * 0.55 + 0.45 * fbm3(x * 0.33 + 4, 5, z * 0.33, 3) * 1.6 + 0.12, 0, 1);
    const worn = [0, 1, 2].map((k) => lerp(pale[k] as number, dark[k] as number, wet)) as [number, number, number];
    soil = [0, 1, 2].map((k) => lerp(soil[k] as number, worn[k] as number, inside)) as [number, number, number];
  }
  const color = [0, 1, 2].map((k) => lerp(lerp(near[k] as number, far[k] as number, farms), soil[k] as number, bare * 0.85)) as [number, number, number];
  return { color, bare, rough: lerp(0.95, 0.88, bare), fuzz: lerp(0.9, 0.12, bare), shade: lerp(0.42, 1, smooth(foot / 1.1)), grows: (heath - fern * 1.3) * (1 - farms) };
}

const lie = {
  corner: [-336, -300] as const,
  many: 32,
  high: uplandY,
  coat,
  ways: waysOff,
  finer: (x: number, z: number, res: number): number => {
    const { s, q } = inGap({ x, z });
    // The rock is stood on it, and water wants a proper edge.
    if (Math.hypot(s - TARN.s, q - TARN.q) < 24 || (Math.abs(s - FORD.s) < 13 && Math.abs(q) < 26)) return Math.min(res, 1);
    return ridgeAt(s) > 0 && Math.abs(q) < 30 ? Math.min(res, 1) : res;
  },
  far: (x: number, z: number, y: number): [number, number, number] => {
    const c = countryAt(x, z, y - 9);
    const moor = smooth((y - 1) / 7);
    const own = mixTint(fbm3(x * 0.02, 3, z * 0.02, 2) > 0 ? 'moorit' : 'moss', 'slate', 0.3, 0.85);
    return [0, 1, 2].map((k) => lerp(c[k] as number, own[k] as number, moor)) as [number, number, number];
  },
};

// ---------------------------------------------------------------- what grows on it

/** Nobody can see it is grass from further off than this. */
const LAWN = 27;
function plant(): THREE.InstancedMesh[] {
  const lists: Record<'turf' | 'ling' | 'fern' | 'straw' | 'reed' | 'spiky', Clump[]> = { turf: [], ling: [], fern: [], straw: [], reed: [], spiky: [] };
  let n = 0;
  const put = (list: Clump[], x: number, z: number, s: number): void => void list.push({ x, y: uplandY(x, z), z, s, a: hash(n * 3 + 11) * 6.283 });
  const stood = (s: number, q: number): boolean => STOOD.some(([a, b, r, long]) => Math.hypot((s - a) * (long < 1 ? 0.62 : 1), q - b) < r * (long < 1 ? long * 1.6 : 1) * 0.92);
  const free = (x: number, z: number, clear = 1.7): boolean => {
    const { s, q } = inGap({ x, z });
    if (stood(s, q) || offWay(TRACK, x, z).d < clear || offWay(DROVE, x, z).d < clear + 0.3 || footOf(x, z) < 0.14 || fairground(x, z) < 0.4) return false;
    if (Math.abs(s - FORD.s) < FORD.half + 0.7 && q > -FORD.left - 0.7 && q < FORD.wide + 2) return false;
    // Nothing grows on rock but what the rock has already got. It is only rock as far as the bottom of it.
    return !(ridgeAt(s) > 0.02 && ((q < NORTH - 0.1 && q > -44) || (Math.abs(s) < 17.6 ? q > 6.3 : q > 7.3)));
  };
  // On both sides, all the way, thicker the nearer it is to where the rain runs off.
  for (const [way, from, many, wide] of [[TRACK, 0, 5200, 7], [DROVE, 10, 1500, 5]] as const)
    for (let i = 0; i < many; i++) {
      n++;
      const t = from + hash(n + 100) * (way.length - 1 - from);
      const [a, b] = [way[Math.floor(t)]!, way[Math.min(way.length - 1, Math.floor(t) + 1)]!];
      const r = rightOf(Math.atan2(b.x - a.x, b.z - a.z));
      const off = (i % 2 ? 1 : -1) * (1.6 + wide * hash(n + 7300) ** 1.7);
      const [x, z] = [lerp(a.x, b.x, t % 1) + r.x * off, lerp(a.z, b.z, t % 1) + r.z * off];
      if (!free(x, z)) continue;
      const ling = fbm3(x * 0.14 + 9, 2, z * 0.14, 3);
      const k = hash(n + 9100);
      const grazed = Math.hypot(inGap({ x, z }).s - 39, inGap({ x, z }).q) < 9;
      if (!grazed && ling > 0.02 && Math.abs(off) > 2.6 && k < 0.5) put(lists.ling, x, z, 0.85 + 0.75 * hash(n + 21000));
      else if (!grazed && ling < -0.13 && Math.abs(off) > 3 && k < 0.24) put(lists.fern, x, z, 0.85 + 0.6 * hash(n + 21000));
      else if (k < 0.93) put(lists.turf, x, z, 0.8 + 0.75 * hash(n + 21000));
      else put(lists.straw, x, z, 0.6 + 0.5 * hash(n + 33000));
    }
  // Further off, whatever is big enough to see.
  for (let i = 0; i < 1500; i++) {
    n++;
    const p = gap(lerp(-66, 66, hash(n + 41000)), lerp(-34, 26, hash(n + 42000)));
    const ways = waysOff(p.x, p.z);
    if (ways < 5 || !free(p.x, p.z) || blankAt(27, p.x, p.z) > 0.6) continue;
    const ling = fbm3(p.x * 0.14 + 9, 2, p.z * 0.14, 3);
    if (ling > 0.03) put(lists.ling, p.x, p.z, 1.1 + 0.9 * hash(n + 43000));
    else if (ling < -0.12) put(lists.fern, p.x, p.z, 1.0 + 0.7 * hash(n + 43000));
    else if (hash(n + 44000) < 0.3) put(lists.straw, p.x, p.z, 0.8 + 0.5 * hash(n + 45000));
  }
  // Against walls, where it gets away with it.
  for (const w of walls)
    for (let i = 0; i < Math.round((w.hx + w.hz) * 7); i++) {
      n++;
      const t = hash(n + 51000) * 4;
      const [k, u] = [Math.floor(t), (t % 1) * 2 - 1];
      const d = 0.16 + 0.35 * hash(n + 52000);
      const [a, b] = [k % 2 ? u * w.hx : (k ? 1 : -1) * (w.hx + d), k % 2 ? (k > 2 ? 1 : -1) * (w.hz + d) : u * w.hz];
      const [c, s] = [Math.cos(w.yaw), Math.sin(w.yaw)];
      const [x, z] = [w.x + a * c + b * s, w.z + b * c - a * s];
      if (free(x, z, 1.4)) put(i % 9 ? lists.turf : i % 2 ? lists.straw : lists.fern, x, z, 0.8 + 0.7 * hash(n + 53000));
    }
  // With their feet in it.
  for (let i = 0; i < 260; i++) {
    n++;
    const side = i % 2 ? 1 : -1;
    const p = i < 40 ? gap(FORD.s + lerp(-2.7, 2.7, hash(n + 71000)), -FORD.left - 0.9 * (hash(n + 72000) - 0.45)) : i < 170 ? gap(FORD.s + side * (FORD.half + 0.2 + 0.9 * (hash(n + 72000) - 0.4)), lerp(-FORD.left, 15, hash(n + 71000))) : (() => { const a = hash(n + 71000) * 6.283; const r = 6.6 + 1.6 * hash(n + 72000); return gap(TARN.s + Math.sin(a) * r, TARN.q + Math.cos(a) * r); })();
    const level = i < 170 ? FORD.level : TARN.level;
    const y = uplandY(p.x, p.z);
    if (y > level + 0.5 || y < level - 0.4 || offWay(TRACK, p.x, p.z).d < 2.7 || fbm3(p.x * 0.3, side, p.z * 0.3, 2) < -0.1) continue;
    put(lists.reed, p.x, p.z, 0.6 + 0.45 * hash(n + 73000));
  }
  for (let i = 0; i < 90; i++) {
    n++;
    const t = hash(n + 81000) * (TRACK.length - 1);
    const p = TRACK[Math.floor(t)]!;
    const [x, z] = [p.x + (hash(n + 82000) - 0.5) * 9, p.z + (hash(n + 83000) - 0.5) * 9];
    if (free(x, z, 2.1)) put(lists.spiky, x, z, 0.8 + 0.4 * hash(n + 84000));
  }
  const mat = leafy(58);
  return [
    ...planted(lawn(), lists.turf, leafy(LAWN), 12).map((m) => Object.assign(m, { name: 'lawn' })),
    ...planted(heather(), lists.ling, mat, 24),
    ...planted(bracken(), lists.fern, mat, 24),
    ...planted(dry(), lists.straw, mat, 34),
    ...planted(reeds(), lists.reed, mat, 34),
    ...planted(teasel(), lists.spiky, mat, 34),
  ];
}

// ---------------------------------------------------------------- what is hanging about in it

/** An evening's worth of damp, that has come down off the hill and can't get out of a hollow: in sheets, one over another. */
function haze(): THREE.Mesh<THREE.BufferGeometry, THREE.ShaderMaterial> {
  const at: number[] = [];
  const how: number[] = [];
  const idx: number[] = [];
  const [SHEETS, RINGS_, ROUND] = [9, 9, 40];
  for (let k = 0; k < SHEETS; k++) {
    const base = at.length / 3;
    for (let j = 0; j <= RINGS_; j++)
      for (let i = 0; i < ROUND; i++) {
        const [a, r] = [(i / ROUND) * Math.PI * 2, ((j / RINGS_) * 1.7 * HOLLOW.r)];
        const p = gap(HOLLOW.s + Math.sin(a) * r, HOLLOW.q + Math.cos(a) * r);
        at.push(p.x, uplandY(p.x, p.z) + 0.05 + (k / (SHEETS - 1)) ** 1.3 * 0.72, p.z);
        how.push(j / RINGS_, k / (SHEETS - 1));
        if (j === RINGS_) continue;
        const [q, w] = [base + j * ROUND + i, base + j * ROUND + ((i + 1) % ROUND)];
        idx.push(q, w, q + ROUND, w, w + ROUND, q + ROUND);
      }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(at, 3));
  g.setAttribute('aHow', new THREE.Float32BufferAttribute(how, 2));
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
      uniforms: { ...AIRS, uStuff: night.uStuff, uTime: night.uTime, uDrain: night.uDrain, uMid: night.uMid, uMuch: { value: 1 } },
      vertexShader: /* glsl */ `
attribute vec2 aHow;
varying vec2 vHow;
varying vec3 vAt;
void main() {
  vHow = aHow;
  vAt = position;
  gl_Position = projectionMatrix * viewMatrix * vec4(position, 1.0);
}`,
      fragmentShader: /* glsl */ `
${NOISE}
${AIR}
uniform float uTime;
uniform float uDrain;
uniform float uMuch;
uniform vec3 uMid;
varying vec2 vHow;
varying vec3 vAt;
void main() {
  float beat = floor(uTime * 12.0) / 12.0;
  vec2 p = vAt.xz * 0.085 + vec2(beat * 0.006, beat * 0.004) * (1.0 + vHow.y);
  float lock = lick(p + vHow.y * 0.31);
  float hair = brush(p * 3.1 + vHow.y * 0.7 - beat * 0.004);
  // Thick at the bottom, and it comes off the top in rags, and at the sides in fingers.
  float finger = lick(vAt.xz * 0.043 + 4.7) * 0.62 + brush(vAt.xz * 0.11 + vHow.y * 0.4) * 0.5;
  float in1 = 1.0 - smoothstep(0.24, 0.94, vHow.x + (0.56 - finger) * 0.72);
  float a = smoothstep(0.42 + 0.34 * vHow.y, 1.02, lock * 0.72 + hair * 0.42 + 0.26 * in1);
  a *= in1 * (0.3 - 0.13 * vHow.y) * uMuch;
  // Nobody has ever seen any with their nose in it.
  a *= smoothstep(0.3, 1.6, distance(vAt, cameraPosition));
  vec3 dir = normalize(vAt - cameraPosition);
  float toward = pow(clamp(dot(dir, uMoonDir) * 0.5 + 0.5, 0.0, 1.0), 2.0);
  // It has never been warm in its life.
  float grey = dot(uMid, vec3(0.3, 0.55, 0.15));
  vec3 c = (vec3(0.62, 0.8, 1.0) * grey * 0.52 + uMid * 0.1 + uAirDark * 0.6 + uAirMoon * (0.2 + 0.5 * toward)) * (0.62 + 0.62 * hair);
  c = mix(c, vec3(dot(c, vec3(0.3, 0.55, 0.15))), uDrain);
  gl_FragColor = vec4(c * a, a);
}`,
    }),
  );
  m.frustumCulled = false;
  m.renderOrder = 3;
  m.name = 'haze';
  return m;
}

// ---------------------------------------------------------------- all of it

/** Something that will still be standing until the Quiet has got to it, and then for a bit longer. */
interface Standing {
  mesh: THREE.Object3D;
  shades: THREE.Object3D[];
  at: THREE.Vector3;
  r: number;
}
const LAMPLIGHT = new THREE.Color('#ffbe74');
const WINDOW = new THREE.Color('#ffb060');

const glsl = (c: readonly number[]): string => `vec3(${c.map((v) => v.toFixed(4)).join(', ')})`;
/** The ways that are on and over up here, for anything that is worked out where it is drawn. */
const wayOf = (s: number, q: number): string => `vec2(${(gap(s, q).x - gap(0, 0).x).toFixed(5)}, ${(gap(s, q).z - gap(0, 0).z).toFixed(5)})`;
const [ACROSS, ALONG_IT] = [wayOf(1, 0), wayOf(0, 1)];

/**
 * Somebody has been all over it with a brush, one handful of grass at a time. Heather and bracken each stop at an edge of
 * their own. Where it is steep the sheep have worn it into steps, and where it is steeper than that it is stone.
 */
const TUFTS = /* glsl */ `
#define HANDFUL(p) (texture(uStuff, vec3((p) * 0.23, 0.0)).z * 0.5 + texture(uStuff, vec3((p).yx * 0.47, 7.0)).z * 0.5)
{
  float off = distance(vSpot.xyz, cameraPosition);
  float kept = (1.0 - linen) * (1.0 - smoothstep(0.18, 0.5, vBare));
  vec2 at = vec2(vSpot.x + vSpot.y * 0.6, vSpot.z - vSpot.y * 0.8);
  float e = 0.1 + 0.004 * off;
  float tall = HANDFUL(at);
  vec2 lean = vec2(HANDFUL(at + vec2(e, 0.0)), HANDFUL(at + vec2(0.0, e))) - tall;
  float lock = texture(uStuff, vec3(at * 0.061, 7.0)).z;
  float lay = (0.66 + 0.62 * grain.hollow) * (0.8 + 0.42 * mixed);
  float away = smoothstep(7.0, 22.0, off);
  // Nobody has drawn a line where the one stops and the other starts. They have been arguing about it.
  float grew = vSpot.w * ${(1 / GROWS).toFixed(1)};
  float jag = (tall - 0.5) * 1.1 + (lock - 0.5) * 0.8;
  float ling = kept * smoothstep(0.0, 0.13, grew - 0.4 + jag * 0.6);
  float fern = kept * smoothstep(0.0, 0.13, -grew - 0.4 + jag * 0.6);
  diffuseColor.rgb *= 1.0 + away * kept * ((lock - 0.5) * 0.5 + (tall - 0.5) * 0.9);
  diffuseColor.rgb = mix(diffuseColor.rgb, mix(${glsl(mixTint('bark', 'mossDark', 0.4, 0.6))}, ${glsl(mixTint('madderDeep', 'slate', 0.74, 0.78))}, smoothstep(0.4, 0.74, tall)) * lay, ling * 0.92);
  diffuseColor.rgb = mix(diffuseColor.rgb, mix(${glsl(mixTint('bark', 'earth', 0.4, 0.62))}, ${glsl(mixTint('stubbleDark', 'bark', 0.42, 0.82))}, smoothstep(0.36, 0.7, tall)) * lay, fern * 0.9);
  float steep = smoothstep(0.94, 0.82, restN.y) * kept;
  float step_ = fract(vSpot.y * 1.3 + (lock - 0.5) * 2.1 + 0.16 * sin(vSpot.x * 0.37 + vSpot.z * 0.29));
  float worn = steep * smoothstep(0.4, 0.62, texture(uStuff, vec3(at.yx * 0.037 + 0.4, 7.0)).z + 0.12);
  float tread = smoothstep(0.02, 0.1, step_) * smoothstep(0.44, 0.24, step_);
  float under = smoothstep(0.5, 0.9, step_) * smoothstep(1.0, 0.95, step_);
  diffuseColor.rgb *= 1.0 + worn * (0.24 * tread - 0.42 * under);
  // It lies in beds, the way it was put down, and it only comes out where there is nothing left to hold on to.
  vec2 bed = vec2(dot(vSpot.xz, normalize(vec2(-restN.z, restN.x) + vec2(1e-4, 0.0))), vSpot.y * 2.6 + dot(vSpot.xz, vec2(0.09, 0.05)));
  vec4 rock = texture(uStuff, vec3(bed * 0.21, 4.0));
  float ledge = texture(uStuff, vec3(bed * vec2(0.024, 0.05) + 0.7, 7.0)).z;
  float crag = (1.0 - linen) * smoothstep(0.0, 0.05, (0.7 - restN.y) * 1.5 + (ledge - 0.645) * 1.7 + (rock.z - 0.5) * 0.12 + 0.3 * vBare * smoothstep(0.84, 0.68, restN.y));
  diffuseColor.rgb = mix(diffuseColor.rgb, ${glsl(mixTint('stone', 'slate', 0.25, 0.8))} * (0.42 + 0.7 * rock.w) * (0.72 + 0.5 * ledge), crag);
  // There is a lip of turf over the top of every one, with its own shadow under it.
  diffuseColor.rgb *= 1.0 - 1.9 * crag * (1.0 - crag);
  roughnessFactor = mix(roughnessFactor, 0.95, max(crag, max(ling, fern)));
  fuzzHere *= 1.0 - 0.9 * crag;
  // All of it stands up, some of it further than the rest.
  vec2 relief = lean / e * mix(0.1, 0.26, max(ling, fern)) * (1.0 - crag) + (rock.xy * 2.0 - 1.0) * 0.9 * crag;
  vec3 set = max(kept, crag) * vec3(relief.x, -0.4 * worn * (tread - under) * (1.0 - crag), relief.y) * smoothstep(3.0, 9.0, off) * smoothstep(110.0, 45.0, off);
  normal = normalize(normal - (viewMatrix * vec4(set, 0.0)).xyz);
  // Where the water comes down across the track the ground is darker for a hand's breadth, and there is a line that can't keep still.
  vec2 beck = vSpot.xz - vec2(${gap(FORD.s, 0).x.toFixed(3)}, ${gap(FORD.s, 0).z.toFixed(3)});
  float over = vSpot.y + vSpot.w - ${FORD.level.toFixed(3)};
  float across = abs(dot(beck, ${ACROSS}));
  float left = -dot(beck, ${ALONG_IT});
  float there = smoothstep(16.0, 13.0, length(beck)) * smoothstep(4.4, 3.7, across) * smoothstep(${(FORD.left + 2.1).toFixed(2)}, ${(FORD.left + 1.3).toFixed(2)}, left);
  float damp = there * smoothstep(0.2, 0.02, over);
  diffuseColor.rgb *= 1.0 - 0.55 * damp;
  roughnessFactor = mix(roughnessFactor, 0.34, damp);
  float lap = over + 0.012 * sin(uTime * 1.7 + (beck.x + beck.y) * 3.1) + 0.009 * sin(uTime * 2.9 - (beck.x - beck.y) * 7.3);
  totalEmissiveRadiance += there * ((uMid + uLow) * 0.1 + 0.012) * smoothstep(0.03, 0.0, abs(lap - 0.022)) * smoothstep(22.0, 9.0, off);
}`;

export class UplandSet {
  readonly group = new THREE.Group();
  private readonly standing: Standing[] = [];
  private readonly grass: THREE.InstancedMesh[];
  private readonly smoke: THREE.Mesh<THREE.BufferGeometry, THREE.ShaderMaterial>;
  private readonly mist: THREE.Mesh<THREE.BufferGeometry, THREE.ShaderMaterial>;
  private readonly fair: FairSet;
  /** The other town that there is where that one is. It isn't made until somebody is on her way there. */
  city: CitySet | null = null;
  private readonly glow: THREE.Mesh<THREE.SphereGeometry, THREE.MeshBasicMaterial>;
  /** Which windows there is somebody behind: two for each house, left and right of its door. */
  private readonly panes = HEM.houses.map(() => ({ value: new THREE.Vector2(1, 1) }));
  /** Whatever there is a pair of eyes in: how lit they were. */
  private lit = 1;
  /** And how much there is left of a fire. */
  private low = 1;
  private readonly lent: Lent = {
    fire: { at: new THREE.Vector3(), color: new THREE.Color('#ff9d58'), power: 0, reach: 10 },
    small: { at: new THREE.Vector3(), color: WINDOW.clone(), power: 0, reach: 11 },
    lamp: { at: new THREE.Vector3(), color: LAMPLIGHT.clone(), power: 0, reach: 17, to: new THREE.Vector3() },
    tall: [1, 1],
    flames: [],
    field: false,
    elsewhere: true,
  };

  /** Put up a bit at a time, by somebody who is doing something else. */
  static async raise(made: Things, breath: () => Promise<void>): Promise<UplandSet> {
    const it = unrolled({ ...lie, mat: paint({ ground: 'land', bump: 1.15, key: 'moor', uniforms: { uMud: { value: new THREE.Vector3(...mixTint('earthDark', 'stoneDark', 0.4)) } }, tint: TUFTS }) });
    for (;;) {
      const n = it.next();
      if (n.done) return new UplandSet(made, n.value);
      await breath();
    }
  }

  private constructor(made: Things, land: readonly THREE.Mesh[]) {
    const g = this.group;
    const still = paint({ key: 'still', loose: true });
    const crag = paint({ key: 'far', solid: true });
    const beyond = paint({ key: 'far', solid: true });
    const shaded = (name: ThingName, mat: THREE.Material): THREE.Mesh => pair(geometryOf(made[name].skin), made[name].shade.index.length ? geometryOf(made[name].shade) : null, mat);
    const lone = (name: ThingName, x: number, y: number, z: number, yaw = 0, mat: THREE.Material = still): THREE.Mesh => {
      const m = shaded(name, mat);
      m.position.set(x, y, z);
      m.rotation.y = yaw;
      m.name = name;
      g.add(m);
      return m;
    };
    const stays = (m: THREE.Object3D): void => {
      m.updateWorldMatrix(true, false);
      const own = m as THREE.InstancedMesh;
      let ball: THREE.Sphere;
      if (own.isInstancedMesh) {
        own.computeBoundingSphere();
        ball = (own.boundingSphere as THREE.Sphere).clone();
      } else {
        const { geometry } = m as THREE.Mesh;
        geometry.computeBoundingSphere();
        ball = (geometry.boundingSphere as THREE.Sphere).clone().applyMatrix4(m.matrixWorld);
      }
      this.standing.push({ mesh: m, shades: [...m.children], at: ball.center, r: ball.radius });
    };
    /** So far on, and so far over. */
    const put = (name: ThingName, s: number, q: number, yaw = 0, more: Partial<Put> = {}): Put => ({ made: made[name], ...upAt(s, q), yaw: gapYaw(yaw), ...more });
    const lot = (list: readonly Put[], mat: THREE.Material = still, shade = true): THREE.Mesh => {
      const y = Math.min(...list.map((p) => p.y));
      const low = list.map((p) => ({ ...p, y: p.y - y }));
      const shades = shade ? low.filter((p) => p.made.shade.index.length) : [];
      const m = pair(geometryOf(merge(low.map((p) => ({ b: p.made.skin, p })))), shades.length ? geometryOf(merge(shades.map((p) => ({ b: p.made.shade, p })))) : null, mat, spotsOf(low));
      m.position.y = y;
      m.name = `lot ${list.map((p) => Object.keys(made).find((k) => made[k as ThingName] === p.made)).slice(0, 3).join(' ')}`;
      g.add(m);
      return m;
    };
    const crowd = (name: ThingName, list: readonly Put[], mat: THREE.Material): THREE.InstancedMesh => {
      const m = new THREE.InstancedMesh(geometryOf(made[name].skin), mat, list.length);
      const s = new THREE.InstancedMesh(geometryOf(made[name].shade), shadeMat, list.length);
      const [at, turn, up] = [new THREE.Matrix4(), new THREE.Quaternion(), new THREE.Vector3(0, 1, 0)];
      list.forEach((p, i) => {
        at.compose(new THREE.Vector3(p.x, p.y, p.z), turn.setFromAxisAngle(up, p.yaw ?? 0), new THREE.Vector3().setScalar(p.size ?? 1));
        m.setMatrixAt(i, at);
        s.setMatrixAt(i, at);
      });
      m.receiveShadow = true;
      s.castShadow = true;
      s.layers.set(SHADE_LAYER);
      // Nobody can count the curls on a sheep from the next valley.
      thinner.add(m, spotsOf(list));
      m.computeBoundingSphere();
      s.computeBoundingSphere();
      m.add(s);
      m.name = `${name} x${list.length}`;
      g.add(m);
      return m;
    };

    g.add(...land);
    // The water comes down across the track, and there is some at the bottom of the dip that hasn't been told.
    const beck = makeRiver({ at: (t) => gap(FORD.s + 0.25 * Math.sin(t * 9 + 1), lerp(17, -FORD.left - 1.3, t)), half: (x, z) => 4.1 + 0.5 * smooth((inGap({ x, z }).q - 7) / 5), level: FORD.level, town: false, under: 2, ford: { ...gap(FORD.s, 0), ax: gap(1, 0).x - gap(0, 0).x, az: gap(1, 0).z - gap(0, 0).z, half: 4.2, end: FORD.left + 1.2 } });
    const tarn = makeRiver({ at: (t) => gap(TARN.s + lerp(-11, 11, t), TARN.q + 2 * Math.sin(t * 3)), half: () => TARN.half, level: TARN.level, town: false, under: 3 });
    g.add(beck, tarn);

    // The rock is stood where it was made.
    const middle = gap(0, 0);
    const along = gapYaw(Math.PI / 2);
    lone('northcrag', middle.x, 0, middle.z, along, crag);
    lone('southcrag', middle.x, 0, middle.z, along, crag);
    stays(lone('fold', middle.x, 0, middle.z, along));

    lone('hut', upAt(HUT.s, HUT.q).x, upAt(HUT.s, HUT.q).y, upAt(HUT.s, HUT.q).z, gapYaw(-Math.PI / 2));
    lot([put('oldgate', OLD_GATE.s, OLD_GATE.q, -Math.PI / 2), put('stool', STOOL.s, STOOL.q, 0.4), put('keg', SEAT.s, SEAT.q, 1.1)]);
    lone('dray', upAt(DRAY.s, DRAY.q).x, upAt(DRAY.s, DRAY.q).y, upAt(DRAY.s, DRAY.q).z, along);
    const lamp = lone('lantern', upAt(LAMP.s, LAMP.q).x, upAt(LAMP.s, LAMP.q).y, upAt(LAMP.s, LAMP.q).z, 1.1);
    this.glow = new THREE.Mesh(new THREE.SphereGeometry(0.075, 16, 12), new THREE.MeshBasicMaterial({ color: new THREE.Color(9, 5.2, 1.9) }));
    this.glow.position.y = 0.23;
    this.glow.scale.y = 1.5;
    lamp.add(this.glow);

    // What has come down since, and what people have made of it.
    lot([
      put('boulder0', -22.4, -5.9, 0.4, { size: 0.9 }), put('boulder1', 9.4, -6.0, 2.1, { size: 1.05 }), put('boulder0', 15.4, -5.4, 3.4, { size: 1.25 }), put('stone', 13.2, -4.4, 1),
      put('boulder1', 16.6, 6.4, 1.2, { size: 1.1 }), put('stone', 14.6, 5.3, 2),
    ]);
    lot([put('boulder1', -34.6, 5.2, 0.6), put('stone', -36.4, 3.9, 2.2), put('boulder0', -44.2, -5.8, 2.6, { size: 1.2 }), put('stone', -42.8, 5.6, 0.7), put('boulder0', -37.0, -4.6, 1.1, { size: 0.7 }), put('cairn', -52.4, -1.1, 0.4)]);
    lot([put('cairn', 18.4, 4.6, 0.3), put('stone', 24.6, -1.9, 0.8), put('stone', 25.4, 3.8, 2.8), put('boulder0', 29.4, 5.0, 0.4, { size: 0.8 })]);

    // Three houses.
    HEM.houses.forEach((h, i) => {
      const p = upAt(h.s, h.q);
      const mat = paint({
        key: 'panes',
        wall: true,
        uniforms: { uPanes: this.panes[i] as { value: THREE.Vector2 } },
        declareFragment: 'uniform vec2 uPanes;',
        // Whether there is anybody behind it.
        tint: /* glsl */ `{
  float left = 1.0 - (vRest.x > 0.0 ? uPanes.y : uPanes.x);
  // From the bottom of the hill it is all there is to see.
  float lamp = 1.0 + 5.0 * smoothstep(24.0, 62.0, distance(cameraPosition, vSpot.xyz));
  totalEmissiveRadiance += diffuseColor.rgb * vSpot.w * (1.0 - linen) * ((1.0 - left) * lamp - 1.0);
  diffuseColor.rgb *= 1.0 - 0.86 * left * smoothstep(0.02, 0.2, vSpot.w);
}`,
      });
      stays(lone(`hem${i}` as ThingName, p.x, p.y, p.z, gapYaw(-Math.PI / 2 + h.turn), mat));
    });
    stays(lone('well', upAt(HEM.well.s, HEM.well.q).x, upAt(HEM.well.s, HEM.well.q).y, upAt(HEM.well.s, HEM.well.q).z, gapYaw(0.5)));
    stays(lot([
      put('settle', HEM.bench.s, HEM.bench.q, -Math.PI / 2 + 0.06), put('hurdle', 40.3, 5.9, -Math.PI / 2 + 0.3, { size: 0.98 }), put('hurdle', 40.62, 6.12, -Math.PI / 2 + 0.24), put('keg', 36.2, 6.05, 0.4), put('ladder', 46.9, 6.2, -Math.PI / 2 + 0.2),
      put('hurdle', 44.9, -5.4, 0.2), put('hurdle', 44.6, -7.6, -0.06), put('stone', 47.6, 2.9, 1.3), put('stone', 47.9, 4.4, 0.2, { size: 0.8 }), put('stone', 34.6, -3.2, 0.5, { size: 0.7 }),
    ]));

    // Sheep. They haven't been told either.
    const flock = (list: readonly (readonly [number, number, number])[]): THREE.InstancedMesh => crowd('sheep', list.map(([s, q, yaw], i) => put('sheep', s, q, yaw, { size: 0.92 + 0.14 * hash(i + s) })), still);
    stays(flock([[36.4, -9.6, 0.7], [40.9, -10.8, 2.3], [41.7, -8.5, -1.2], [35.0, -11.2, 4.0]]));
    flock([[27, 14.2, 0.4], [29.6, 16.8, 2.1], [32.6, 15.6, -0.6], [36, 18.4, 1.2], [41.5, 16.2, 3.0]]);
    flock([[-47, -12.6, 0.8], [-44, -15.4, 2.6], [-51.6, -13.2, -0.9], [-40, -17.4, 1.7]]);

    // Where the drovers stop. They have brought some of what they were sitting on last year.
    const h = hearthOf(DROVERS);
    const down = (name: ThingName, a: number, r: number, yaw = 0, more: Partial<Put> = {}): Put => {
      const p = h.at(a, r);
      return { made: made[name], ...p, y: uplandY(p.x, p.z), yaw: h.yaw + yaw, ...more };
    };
    const log = (from: readonly [number, number], to: readonly [number, number]): Put => {
      const [p, q] = [h.at(...from), h.at(...to)];
      const mid = { x: (p.x + q.x) / 2, z: (p.z + q.z) / 2 };
      return { made: made.log, ...mid, y: uplandY(mid.x, mid.z) - 0.14, yaw: Math.atan2(-(q.z - p.z), q.x - p.x) };
    };
    lot([down('hearthring', 0, 0), log(RING.hers, RING.friend), log(RING.second, RING.first), down('keg', 0.66, 1.84, 0.4, { size: 0.86 }), down('rack', RACK[0], RACK[1], Math.PI / 2)]);
    // To keep the wind off, and to keep the sheep off, and they don't.
    lot([down('hurdle', -3.9, 2.5, 0.72), down('hurdle', -4.75, 0.75, 1.36), down('hurdle', 3.6, 2.9, -0.5), down('keg', -3.55, 1.5, 1, { size: 0.9 }), down('stone', 2.9, 1.9, 0.4, { size: 0.62 })]);
    crowd('sheep', [down('sheep', -5.4, 2.6, 0.5, { size: 0.95 }), down('sheep', -6.2, 0.9, 1.9, { size: 1.02 }), down('sheep', 4.9, 3.7, 2.6, { size: 0.93 }), down('sheep', -4.7, 4.1, -0.6, { size: 0.98 })], still);

    // Dry stone, up and over, because somebody a long time ago wanted there to be a this side and a that side.
    const run = (points: readonly (readonly [number, number])[]): void => {
      const kept: Put[] = [];
      let n = Math.abs(Math.round((points[0]?.[0] ?? 0) * 7));
      for (let k = 0; k < points.length - 1; k++) {
        const [a, b] = [gap(...(points[k] as [number, number])), gap(...(points[k + 1] as [number, number]))];
        const l = Math.hypot(b.x - a.x, b.z - a.z);
        const many = Math.max(1, Math.round(l / 3.36));
        for (let i = 0; i < many; i++) {
          const at = (t: number): { x: number; z: number } => ({ x: lerp(a.x, b.x, t), z: lerp(a.z, b.z, t) });
          const [p, q] = [at(i / many), at((i + 1) / many)];
          const [down, up] = [uplandY(q.x, q.z), uplandY(p.x, p.z)];
          const name = (['wall0', 'wall1', 'wall0', 'wall2'] as const)[Math.floor(hash(++n + 78) * 4)] as ThingName;
          kept.push({ made: made[name], x: (p.x + q.x) / 2, z: (p.z + q.z) / 2, y: (down + up) / 2 - 0.1, yaw: Math.atan2(q.x - p.x, q.z - p.z) + Math.PI / 2, lean: (up - down) / (l / many) });
        }
      }
      for (let i = 0; i < kept.length; i += 5) stays(lot(kept.slice(i, i + 5)));
    };
    run([[-66, 9.4], [-52, 8.6], [-44.5, 8.2]]);
    run([[-35.5, 11.5], [-31, 13], [-27.6, 15.8]]);
    run([[20.4, 12.6], [24.6, 10.2], [30.4, 10.8]]);
    run([[54.6, 4.4], [57.6, 9.6], [59, 17]]);
    run([[47.8, -9.8], [49.6, -17.4], [49.0, -26]]);

    // Trees, where there was a bit of shelter for one once; and a good many more, down where people have got names for their fields.
    const far = new Map<number, Put[]>();
    // Whichever of them is nearest decides how well the rest of them are made, so the few that anybody walks past are by themselves.
    const grows = (name: ThingName, x: number, z: number, size: number, k: number, by = Math.floor((Math.atan2(x + 60, z + 20) / (Math.PI * 2) + 1) * 6) % 6): void => {
      far.set(by, [...(far.get(by) ?? []), { made: made[name], x, z, y: uplandY(x, z) - 0.14, yaw: k * 7.1, size }]);
    };
    for (const [s, q, size, i, by] of [[56.6, 6.2, 0.8, 1, 10], [31.4, 9.6, 0.66, 2, 11], [30.2, 13.2, 0.8, 4, 11], [-48.6, 10.6, 0.62, 3, 12], [-56, -7.4, 0.7, 5, 12], [58.4, -30, 0.74, 6, 13], [46.5, -52, 0.8, 7, 13]] as const) grows((['tree0', 'tree2'] as const)[i % 2] as ThingName, gap(s, q).x, gap(s, q).z, size, i, by);
    for (let i = 0; i < 260; i++) {
      const a = hash(i + 700) * Math.PI * 2;
      const d = 66 + hash(i + 900) ** 0.8 * 130;
      const [x, z] = [-70 + Math.sin(a) * d, -30 + Math.cos(a) * d];
      const y = uplandY(x, z);
      if (hash(Math.floor(a * 7) + Math.floor(d / 22) * 13 + 5) < 0.42 || waysOff(x, z) < 16 || y > 5.5 || blankAt(66, x, z) > -0.5) continue;
      // Nothing between anybody and the last of the sun.
      const p = inGap({ x, z });
      if (p.s < -30 && Math.abs(p.q) < 26) continue;
      grows((['tree0', 'tree1', 'tree2'] as const)[Math.floor(hash(i + 60) * 3)] as ThingName, x, z, 0.8 + hash(i + 80) * 0.9, i);
    }
    for (const list of far.values()) lot(list, beyond, false);

    // Something on, in three places, in three pots.
    const pots: Pot[] = HEM.houses.map((h, i) => {
      const p = upAt(h.s, h.q);
      const yaw = gapYaw(-Math.PI / 2 + h.turn);
      const x = [-1.75, 1.55, -1.35][i] as number;
      return { x: p.x + x * Math.cos(yaw) - 0.05 * Math.sin(yaw), y: p.y + 4.5, z: p.z - x * Math.sin(yaw) - 0.05 * Math.cos(yaw), much: 0.85 - 0.2 * i };
    });
    this.smoke = chimneySmoke(pots);
    this.fair = new FairSet(made);
    g.add(this.fair.group);
    this.mist = haze();
    this.grass = plant();
    g.add(this.smoke, this.mist, ...this.grass);
    g.visible = false;
  }

  /** The evening before any of it. */
  again(world: World): void {
    if (!world.upland) return;
    this.lit = world.upland.hem.glow;
    this.low = 1;
    for (const s of STANDING) s.size.set(0, 0, 0, 0);
    night.uShore.value = TARN.level + 0.3;
    night.uRed.value = 0;
    night.uRisen.value = 0.66;
  }

  /** There is only grass where somebody is looking. */
  mow(eye: THREE.Vector3): void {
    for (const m of this.grass) {
      const b = m.boundingSphere as THREE.Sphere;
      const reach = (m.name === 'lawn' ? LAWN : 58) * night.uMown.value;
      m.visible = eye.distanceTo(b.center) < b.radius + reach && (this.edge + AHEAD - Math.hypot(b.center.x - GONE.x, b.center.z - GONE.z) - b.radius) / 5.5 < 2.3;
    }
  }
  private edge = 0;

  update(world: World, dt: number, eye: THREE.Vector3): Lent | null {
    const up: Upland | null = world.upland;
    this.group.visible = up !== null;
    if (!up) return null;
    const t = night.uTime.value;
    const her = world.heroes[0]?.pos ?? eye;
    const { hem } = up;
    night.uShore.value = TARN.level + 0.3;
    night.uQuiet.value.set(GONE.x, GONE.z, hem.edge + AHEAD, 1);

    // Whatever it has been right through isn't there, and neither is what that stood in front of.
    for (const s of this.standing) {
      const gone = blankAt(hem.edge, s.at.x, s.at.z);
      const last = (hem.edge + AHEAD - Math.hypot(s.at.x - GONE.x, s.at.z - GONE.z) - s.r - 1.8) / 5.5;
      s.mesh.visible = last < 2;
      const sunk = smooth((gone - 0.75) / 1.25);
      for (const c of s.shades) if (c.layers.mask === 1 << SHADE_LAYER) {
        c.position.y = -3.6 * sunk;
        c.visible = sunk < 0.98;
      }
    }
    this.edge = hem.edge;
    this.mow(eye);

    // Five windows. They go out one at a time, the end house first, and come on again the other way about.
    this.lit += (hem.glow - this.lit) * (1 - Math.exp(-dt * (world.phase === 'fire' ? 5 : 0.9)));
    const pane = (n: number): number => smooth(this.lit * 5.6 - n) * (0.9 + 0.1 * Math.sin(t * (7 + n)));
    this.panes[0]?.value.set(pane(2), pane(0));
    this.panes[1]?.value.set(pane(1), pane(1));
    this.panes[2]?.value.set(pane(4), pane(3));
    (this.smoke.material.uniforms.uMuch as { value: number }).value = smooth(this.lit * 2.2);

    const flick = 1 + 0.05 * Math.sin(t * 13) + 0.04 * Math.sin(t * 21);
    const on = world.props.find((p) => p.id === 'lantern')?.on ?? true;
    this.glow.material.color.setRGB(9, 5.2, 1.9).multiplyScalar(on ? 1 : 0.02);
    const { fire, small, lamp, flames } = this.lent;
    const { s } = inGap(her);
    const green = upAt(HEM.green.s, HEM.green.q + 2);
    small.at.set(green.x, green.y + 2.3, green.z);
    small.power = 5.5 * this.lit * flick * smooth((s - 14) / 8) * (1 - smooth(blankAt(hem.edge, green.x, green.z)));
    // There is only the one fire, and it is at the bottom.
    const drove = lampAt(0, DROVERS);
    const off = Math.hypot(drove.x - her.x, drove.z - her.z);
    const part = world.country?.camp?.part;
    const low = part === 'up' ? 0.12 : part === 'sleep' ? 0.55 : 1;
    this.low += (low - this.low) * (1 - Math.exp(-dt * 0.8));
    flames.length = 0;
    if (Math.hypot(drove.x - eye.x, drove.z - eye.z) < 90) flames.push(...pile(drove.x, drove.y - 0.27, drove.z, 0.2, 0.86 * this.low, 5, 9));
    // With people sitting round it, it is what is above it that lights them.
    fire.at.set(drove.x, drove.y + (part === 'fire' || part === 'sleep' ? 0.95 : 0.3), drove.z);
    fire.power = 24 * this.low * flick * (1 - smooth((off - 26) / 14));
    fire.reach = 17;
    this.lent.tall = [0.9, 1];
    // Everybody at the fire is thinking of somewhere else; and with every window lit there is light enough there to see who is laughing.
    if (part === 'fire' && up.windows >= 4 && Math.hypot(eye.x - green.x, eye.z - green.z) < 14) {
      const by = upAt(39.6, 1.0);
      fire.at.set(by.x, by.y + 2.7, by.z);
      fire.power = 25 * smooth(this.lit * 1.3) * flick;
      fire.reach = 19;
      small.power *= 1.8;
    }
    if (s < 12) {
      const at = upAt(LAMP.s, LAMP.q);
      const to = gap(FACE.s, FACE.q);
      lamp.at.set(at.x, at.y + 0.36, at.z);
      lamp.to.set(to.x, at.y + 1.75, to.z);
      lamp.power = on ? 21 * flick * (1 - smooth((s - 4) / 7)) : 0;
      lamp.reach = 17;
    } else {
      // Out of the middle one's window, on to the green.
      const h = HEM.houses[1];
      const at = upAt(h.s - 0.6, h.q - h.hz - 0.35);
      lamp.at.set(at.x, at.y + 1.95, at.z);
      lamp.to.set(green.x, green.y + 0.4, green.z);
      lamp.power = 11 * flick * pane(1) * smooth((s - 14) / 7);
      lamp.reach = 13;
    }
    // By the time that anybody can see the one, nobody can see the other.
    if (this.city?.update(world, dt, eye, this.lent)) this.fair.group.visible = false;
    else this.fair.update(world, dt, eye, this.lent);
    return this.lent;
  }
}

