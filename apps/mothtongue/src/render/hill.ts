// The village on the hill, close to: the green, the orchard behind it, the lane, and the river with a ferry on it.
// It is all there on the evening she sets out, and then it is a piece of cloth.

import * as THREE from 'three';
import type { Made } from '../sculpt/jobs.ts';
import { empty, type Skinned } from '../sculpt/mesh.ts';
import { faceOf, tinted, type Face } from '../sculpt/mason.ts';
import { letters } from '../sculpt/sign.ts';
import { pack } from '../sculpt/jobs.ts';
import type { P3, Skin } from '../sculpt/kit.ts';
import { BRONZE, NAME_BOARD, WRITTEN } from '../sculpt/thrums.ts';
import type { ThingName } from '../sculpt/things.ts';
import { geometryOf } from '../sculpt/workshop.ts';
import { climbing, since, type First, type Part } from '../sim/first.ts';
import { FROM_THE_GRASS, IN_THE_GRASS, OVER_THERE, UNDER_IT, overThere, swing } from '../sim/linen.ts';
import {
  AWAY_WEST, BANKS, BARREL, BASKET, BEACH, BELL, BENCH, BOLLARD, CART, COOP, FERRY, FERRY_YAW, GATE, HOUSES, JETTY, JETTY_WEST, LADDER, LANE, ORCHARD, STREAM, STREET, SUNSET, TABLE, TOP, WALL_YAW, WEDGE, WHEEL,
  YARD_WALL, downhill, hillY, offStream, streamAt, type HouseId,
} from '../sim/hill.ts';
import { WATER } from '../sim/lie.ts';
import type { World } from '../sim/types.ts';
import { approach, clamp, forward, lerp, offWay, rightOf, smooth, type Vec3 } from '../sim/vec.ts';
import { setLine } from '../ui/font.ts';
import { pile } from './fire.ts';
import { countryAt } from './lane.ts';
import { STANDING, dry, lawn, leafy, makeRiver, planted, reeds, teasel, type Clump } from './land.ts';
import { chimneySmoke, type Pot } from './morning.ts';
import { fbm3, hash } from './noise.ts';
import { night, paint } from './paint.ts';
import { mixTint, tint } from './palette.ts';
import { SHADE_LAYER, merge, pair, shadeMat, spotsOf, type Lent, type Put } from './set.ts';
import { thinner } from './coarse.ts';
import { rolledOut, type Coat } from './terrain.ts';

type Things = Record<ThingName, Made>;
const OF: readonly HouseId[] = ['foundry', 'tholes', 'bakery', 'orrices', 'hens', 'swithins', 'empty'];

/** Somewhere on one of the houses, given where it is on the plan of it. */
const on = (id: HouseId, x: number, y: number, z: number): Vec3 => {
  const h = HOUSES[id];
  const [c, s] = [Math.cos(h.yaw), Math.sin(h.yaw)];
  return { x: h.x + x * c + z * s, y: hillY(h.x, h.z) + y, z: h.z + z * c - x * s };
};
/** How far outside the nearest house this is. */
const outOfDoors = (x: number, z: number): number => {
  let least = 99;
  for (const h of Object.values(HOUSES)) {
    const [dx, dz] = [x - h.x, z - h.z];
    if (dx * dx + dz * dz > 90) continue;
    const [c, s] = [Math.cos(h.yaw), Math.sin(h.yaw)];
    const [a, b] = [Math.abs(dx * c - dz * s) - h.hx, Math.abs(dx * s + dz * c) - h.hz];
    least = Math.min(least, Math.max(a, b) > 0 ? Math.hypot(Math.max(0, a), Math.max(0, b)) : Math.max(a, b));
  }
  return least;
};
/** Where people come out, and which way they go when they have. */
const DOORS: Record<HouseId, number> = { foundry: 0, tholes: -0.7, bakery: 0.9, orrices: 1.0, hens: -0.9, swithins: -1.1, empty: 0.4 };
const PATHS = OF.map((id) => {
  const a = on(id, DOORS[id], 0, HOUSES[id].hz + 0.1);
  const way = offWay(STREET, a.x, a.z);
  let to = STREET[0] as { x: number; z: number };
  for (const p of STREET) if (Math.hypot(p.x - a.x, p.z - a.z) < Math.hypot(to.x - a.x, to.z - a.z)) to = p;
  void way;
  return { a, to, worn: id === 'empty' ? 0.25 : 1 };
});
const offPath = (x: number, z: number): number => {
  let least = 99;
  for (const { a, to, worn } of PATHS) {
    const [lx, lz] = [to.x - a.x, to.z - a.z];
    const t = clamp(((x - a.x) * lx + (z - a.z) * lz) / (lx * lx + lz * lz), 0, 1);
    least = Math.min(least, Math.hypot(x - a.x - lx * t, z - a.z - lz * t) + (1 - worn) * 2 - 0.35 * (1 - t));
  }
  return least;
};

// ---------------------------------------------------------------- the ground

function coat(x: number, z: number, y: number, ways: number): Coat {
  const rough = fbm3(x * 0.5, 3, z * 0.5, 3);
  const blot = fbm3(x * 0.09, 7, z * 0.09, 3);
  const c = [0, 0, 0] as [number, number, number];
  // Grass that has had sheep on it, and then a long dry summer.
  const green = mixTint('mossDark', 'moss', clamp(0.5 + rough * 0.9, 0, 1), 1.0);
  const pale = mixTint('moss', 'stubble', 0.5, 0.92);
  const dryness = smooth(0.42 + blot * 1.7);
  const near = green.map((v, i) => lerp(v, pale[i] as number, dryness * 0.75)) as [number, number, number];
  const wild = smooth((ways - 62) / 26);
  const far = wild > 0 ? countryAt(x, z, y - 9) : near;
  let bare = 0;
  if (ways < 12) {
    const walk = Math.min(offWay(STREET, x, z).d - 1.75, offWay(LANE, x, z).d - 1.2, offWay(AWAY_WEST, x, z).d - 0.55);
    // Everybody has stood here at some time or another, and some of them have stood here for years.
    const stood = Math.min(
      walk,
      Math.hypot(x - 24.2, (z + 5.7) * 1.15) - 4.4,
      offPath(x, z) - 0.42,
      Math.hypot(x - TABLE.x, z - TABLE.z - 0.9) - 2.1,
      Math.hypot(x - BELL.x, z - BELL.z) - 2.0,
      Math.hypot(x - COOP.x - 0.3, z - COOP.z + 1.7) - 1.2,
      Math.hypot(x - BEACH.x + 0.4, (z - BEACH.z) * 0.7) - 2.6,
    );
    bare = smooth(0.5 - (stood + rough * 1.5) * 1.05);
  }
  const o = Math.abs(offStream(x, z)) - BANKS;
  if (o < 2.4) bare = Math.max(bare, smooth(0.6 - o * 0.35 + rough));
  const soil = mixTint('earth', 'stubbleDark', 0.5, 1.0);
  for (let k = 0; k < 3; k++) c[k] = lerp(lerp(near[k] as number, far[k] as number, wild), soil[k] as number, bare * 0.85);
  const out = outOfDoors(x, z);
  return { color: c, bare, rough: lerp(0.95, 0.88, bare), fuzz: lerp(0.85, 0.12, bare), shade: lerp(0.42, 1, smooth(out / 1.15)) };
}

const waysOff = (x: number, z: number): number => Math.min(offWay(STREET, x, z).d, offWay(LANE, x, z).d, offWay(AWAY_WEST, x, z).d, Math.hypot(x + 72, (z - 4) * 0.7));

const makeHill = (): THREE.Mesh[] =>
  rolledOut({
    corner: [-296, -256],
    many: 32,
    high: hillY,
    coat,
    ways: waysOff,
    finer: (x, z, res) => {
      // A river needs a proper edge as far off as anybody can make it out.
      const o = Math.abs(Math.abs(offStream(x, z)) - BANKS);
      return o < 14 ? Math.min(res, Math.abs(z) < 60 ? 1 : 2) : res;
    },
    far: (x, z, y) => countryAt(x, z, y - 9),
    mat: paint({ ground: 'land', bump: 1.15, key: 'land', uniforms: { uMud: { value: new THREE.Vector3(...mixTint('earthDark', 'earth', 0.62)) } } }),
  });

// ---------------------------------------------------------------- what grows on it

/** Nobody can see it is grass from further off than this. */
const LAWN = 27;
function plant(): THREE.InstancedMesh[] {
  const turf: Clump[] = [];
  const straw: Clump[] = [];
  const reed: Clump[] = [];
  const spiky: Clump[] = [];
  let n = 0;
  const put = (list: Clump[], x: number, z: number, s: number): void => void list.push({ x, y: hillY(x, z), z, s, a: hash(n * 3 + 11) * 6.283 });
  const free = (x: number, z: number): boolean =>
    outOfDoors(x, z) > 0.12 && offWay(STREET, x, z).d > 1.95 && offWay(LANE, x, z).d > 1.4 && offWay(AWAY_WEST, x, z).d > 0.85 && offPath(x, z) > 0.62
    && Math.hypot(x - 24.2, z + 5.7) > 4.3 && Math.hypot(x - TABLE.x, z - TABLE.z - 0.9) > 2.2 && Math.hypot(x - BELL.x, z - BELL.z) > 1.9 && Math.hypot(x - COOP.x, z - COOP.z + 1.2) > 1.7;
  // All over the top, in the places nobody walks.
  for (let i = 0; i < 17000; i++) {
    n++;
    const [x, z] = [lerp(-27, 34, hash(n + 100)), lerp(-37, 21, hash(n + 7300))];
    if (!free(x, z)) continue;
    const thick = fbm3(x * 0.3, 5, z * 0.3, 3) + (z < -12 ? 0.22 : 0);
    if (hash(n + 14900) > 0.55 + thick * 1.8) continue;
    put(turf, x, z, 0.8 + 0.7 * hash(n + 21000) + (z < -12 ? 0.35 : 0));
    if (hash(n + 31000) < (z < -12 ? 0.12 : 0.03)) put(straw, x + 0.2, z, 0.6 + 0.4 * hash(n + 33000));
  }
  // Along the edges of everything that is walked on, where it gets the rain and not the feet.
  for (const [way, wide, many] of [[STREET, 2.0, 620], [LANE, 1.5, 900], [AWAY_WEST, 0.9, 620]] as const)
    for (let i = 0; i < many; i++) {
      n++;
      const t = hash(n + 41000) * (way.length - 1);
      const [a, b] = [way[Math.floor(t)]!, way[Math.min(way.length - 1, Math.floor(t) + 1)]!];
      const yaw = Math.atan2(b.x - a.x, b.z - a.z);
      const r = rightOf(yaw);
      const side = (i % 2 ? 1 : -1) * (wide + 2.6 * hash(n + 42000) ** 2.2);
      const [x, z] = [lerp(a.x, b.x, t % 1) + r.x * side, lerp(a.z, b.z, t % 1) + r.z * side];
      if (!free(x, z) || hillY(x, z) < STREAM + 0.5) continue;
      put(turf, x, z, 0.8 + 0.8 * hash(n + 43000));
      if (way !== STREET && hash(n + 44000) < 0.3) put(straw, x + r.x * 0.2 * Math.sign(side), z, 0.7 + 0.5 * hash(n + 45000));
      if (way !== STREET && hash(n + 46000) < 0.045) put(spiky, x + r.x * 0.5 * Math.sign(side), z, 0.9 + 0.4 * hash(n + 47000));
    }
  // At the foot of every wall, and round every tree.
  for (const id of OF)
    for (let i = 0; i < 46; i++) {
      n++;
      const { hx, hz } = HOUSES[id];
      const t = hash(n + 51000) * 4;
      const [k, u] = [Math.floor(t), (t % 1) * 2 - 1];
      const d = 0.16 + 0.35 * hash(n + 52000);
      const p = on(id, k % 2 ? u * hx : (k ? 1 : -1) * (hx + d), 0, k % 2 ? (k > 2 ? 1 : -1) * (hz + d) : u * hz);
      if (free(p.x, p.z)) put(i % 7 ? turf : straw, p.x, p.z, 0.8 + 0.7 * hash(n + 53000));
    }
  for (const t of ORCHARD)
    for (let i = 0; i < 9; i++) {
      n++;
      const a = hash(n + 61000) * 6.283;
      const d = 0.3 + 0.55 * hash(n + 62000);
      put(turf, t.x + Math.sin(a) * d, t.z + Math.cos(a) * d, 1 + 0.6 * hash(n + 63000));
    }
  // With their feet in the river, both sides, as far as anybody can see it, except where people get in and out.
  for (let i = 0; i < 760; i++) {
    n++;
    const z = lerp(-44, 52, hash(n + 71000));
    const side = i % 2 ? 1 : -1;
    const x = streamAt(z) + side * (BANKS + 0.1 + 0.9 * (hash(n + 72000) - 0.35));
    const y = hillY(x, z);
    if (y > STREAM + 0.42 || y < STREAM - 0.35 || Math.abs(z - (side > 0 ? 11.4 : 9.2)) < 2.6 || (side < 0 && Math.abs(z - BEACH.z) < 5.2) || fbm3(z * 0.17, side, 3, 2) < -0.06) continue;
    put(reed, x, z, 0.8 + 0.6 * hash(n + 73000));
    if (i % 3 === 0) put(turf, x + side * 1.3, z, 1.3);
  }
  // Over there it grows right up to the step, except where they sit.
  OVER_THERE.forEach((_, k) => {
    for (let i = 0; i < 150; i++) {
      n++;
      const [out, along] = [0.66 + 6.4 * hash(n + 81000) ** 1.6, lerp(-4.2, 4.2, hash(n + 82000))];
      if (Math.abs(along - 0.7) < 0.55 || (out < 1.9 && Math.abs(along - UNDER_IT.along) < 1.15)) continue;
      const p = overThere(k, out, along);
      put(i % 9 ? turf : straw, p.x, p.z, (out < 1 ? 1.05 : 0.8) + 0.6 * hash(n + 83000));
    }
  });
  // It has come up all round the old one, and through it, and nobody has been along with a scythe.
  for (let i = 0; i < 130; i++) {
    n++;
    const a = hash(n + 91000) * 6.283;
    const r = 0.4 + 1.5 * hash(n + 92000) ** 1.3;
    const [x, z] = [IN_THE_GRASS.x + Math.sin(a) * r * 1.1, IN_THE_GRASS.z + Math.cos(a) * r];
    // It keeps low on the one side of it, where it is always wet.
    const to = (FROM_THE_GRASS.x - IN_THE_GRASS.x) * Math.sin(a) + (FROM_THE_GRASS.z - IN_THE_GRASS.z) * Math.cos(a);
    if (to > 0) put(turf, x, z, 0.6 + 0.35 * hash(n + 93000));
    else put(i % 4 ? turf : straw, x, z, 1.05 + 0.5 * hash(n + 93000));
  }
  const mat = leafy(60);
  return [
    ...planted(lawn(), turf, leafy(LAWN), 9).map((m) => Object.assign(m, { name: 'lawn' })),
    ...planted(reeds(), reed, mat),
    ...planted(dry(), straw, mat),
    ...planted(teasel(), spiky, mat),
  ];
}

// ---------------------------------------------------------------- what is written on it

/** A name that can go. The end of it goes first. */
const written = (): THREE.MeshStandardMaterial =>
  paint({
    key: 'name',
    loose: true,
    bump: 0.5,
    uniforms: { uName: NAME_GONE },
    declareFragment: 'uniform float uName;',
    // How far along the word this is was put where the light usually goes.
    tint: /* glsl */ `{
  totalEmissiveRadiance = vec3(0.0);
  float left = 1.0 - vSpot.w;
  float brushed = texture(uStuff, vec3(vRest.xy * 1.7 + vRest.zz * 0.9, 7.0)).z;
  if (uName > 0.0 && uName * 1.3 - left * 1.06 > (brushed - 0.3) * 0.55) discard;
}`,
  }) as THREE.MeshStandardMaterial;
const NAME_GONE = { value: 0 };

/** Says how far along each bit of it is, by where it is. */
function inOrder(into: Skinned, from: number, along: (p: P3) => number): void {
  for (let i = from; i < into.position.length / 3; i++) into.bake[i * 2 + 1] = along([into.position[i * 3], into.position[i * 3 + 1], into.position[i * 3 + 2]] as P3);
}

/** Round the bell, twice, so that there is always one to read; and across the board over the gate, both ways. */
function writeOn(all: readonly string[]): { bell: THREE.BufferGeometry; gate: THREE.BufferGeometry } {
  const bell = empty();
  const names = all.filter((n, i) => all.indexOf(n) === i);
  const r = WRITTEN.out(WRITTEN.y + WRITTEN.high / 2);
  const cast: Skin = { ...tinted(BRONZE, 2.1, 0.03), rough: 0.24 };
  const behind: Skin = { ...tinted(BRONZE, 0.28), rough: 0.6 };
  for (const [side, turn] of [0, Math.PI].entries()) {
    // One of them on one side of it and one on the other, if there are two.
    const home = names[side % names.length] ?? '';
    const wide = setLine(home).width / 14;
    // No further round than can be read by somebody who is only stood in front of it.
    const high = Math.min(WRITTEN.high, (r * Math.PI * 0.6) / wide);
    const y = WRITTEN.y + (WRITTEN.high - high) / 2;
    const round: Face = {
      at: (s, h, d = 0) => {
        const a = turn + s / r;
        const out = WRITTEN.out(h) + d;
        return [Math.sin(a) * out, h, Math.cos(a) * out];
      },
      n: [0, 0, 1],
      along: [1, 0, 0],
      long: 1,
      yaw: 0,
    };
    for (const [d, skin, w] of [[0.004, behind, 0.017], [0.011, cast, 0.0095]] as const) {
      const from = bell.position.length / 3;
      letters(bell, round, home, 0, y, high, d, skin, w);
      inOrder(bell, from, (p) => clamp((wrapTo(Math.atan2(p[0], p[2]) - turn) * r) / (wide * high) + 0.5, 0, 1));
    }
  }
  // They face away from the middle of it, wherever round it they are.
  for (let i = 0; i < bell.position.length / 3; i++) {
    const [x, z] = [bell.position[i * 3] as number, bell.position[i * 3 + 2] as number];
    const l = Math.hypot(x, z);
    bell.normal[i * 3] = x / l;
    bell.normal[i * 3 + 1] = 0;
    bell.normal[i * 3 + 2] = z / l;
  }
  const gate = empty();
  const x = GATE.half + 0.12;
  const white: Skin = { ...tinted({ ...BRONZE, color: tint('oatPale', 1.35) }, 1), layer: 'brush', scale: 2, rough: 0.8, fuzz: 0 };
  // Two of them have to share the board, one over the other.
  names.forEach((home, i) => {
    const wide = setLine(home).width / 14;
    const tall = Math.min(names.length > 1 ? 0.15 : 0.285, (x * 1.72) / wide);
    const low = (NAME_BOARD.y0 + NAME_BOARD.y1) / 2 - tall / 2 + (names.length > 1 ? 0.115 - i * 0.23 : 0);
    for (const m of [1, -1]) {
      const from = gate.position.length / 3;
      const f = faceOf(-x * m, 0.03 * m, x * m, 0.03 * m);
      letters(gate, f, home, f.long / 2, low, tall, 0.04, white, names.length > 1 ? 0.015 : 0.021);
      inOrder(gate, from, (p) => clamp((p[0] * m) / (wide * tall) + 0.5, 0, 1));
    }
  });
  return { bell: geometryOf(pack(bell)), gate: geometryOf(pack(gate)) };
}
const wrapTo = (a: number): number => Math.atan2(Math.sin(a), Math.cos(a));

// ---------------------------------------------------------------- all of it

/** Something that will still be standing until the Quiet has got to it, and then for a bit longer. */
interface Standing {
  mesh: THREE.Object3D;
  shades: THREE.Object3D[];
  at: THREE.Vector3;
  r: number;
}

const FIRELIGHT = new THREE.Color('#ff9d58');
const OVEN = new THREE.Color('#ffa45e');
const MOUTH = on('foundry', -1.0, 1.55, 0.3);
const BAKING = on('bakery', -3.3, 1.02, 1.05);
/** Over whose roof there is anything to see. */
const POTS: readonly Pot[] = (
  [
    ['foundry', -1.9, 7.0, -2.2, 1.0],
    ['tholes', 1.7, 4.55, -0.1, 0.6],
    ['bakery', -2.15, 4.85, -0.1, 1.0],
    ['orrices', -1.6, 4.65, -0.1, 0.7],
    ['hens', 1.8, 4.6, -0.1, 0.8],
    ['swithins', 2.0, 4.75, -0.1, 0.65],
  ] as const
).map(([id, x, y, z, much]) => ({ ...on(id, x, y, z), much }));

/** How late it is, and it is only ever getting later. */
const LATE: Record<Part, number> = { yard: -2, evening: -1.96, gather: -1.9, toast: -1.86, lost: -1.8, marl: -1.76, leave: -1.68, landing: -1.6, asked: -1.57, crossing: -1.52, overboard: -1.49, ashore: -1.44, away: -1.32 };
export const lateness = (f: First): number => LATE[f.part];
/** And the last morning there is: before it is light, and then with the sun just up, and then up. */
const DAWN: Readonly<Record<string, number>> = { lane: 0.94, asked: 1.02, rises: 1.18, bell: 1.5 };
/** It gets light down there last of all. */
const DOWN_THERE = 0.6;
export { since };

export class HillSet {
  readonly group = new THREE.Group();
  /** What time it is, wherever anybody is looking at it from. */
  day = -2;
  /** What time it was a moment ago. */
  private late = -2;
  private readonly hook = new THREE.Vector3();
  /** Whose each of them was. */
  private readonly houses = new Map<HouseId, THREE.Object3D>();
  /** The first of them, that was poured that morning. It is lying where it fell, and nobody has ever said so. */
  private readonly fallen: THREE.Group = new THREE.Group();
  readonly bell: THREE.Object3D;
  private readonly standing: Standing[] = [];
  private readonly leaf: THREE.Object3D;
  private readonly wedge: THREE.Object3D;
  private driven = 0;
  private readonly ferry: THREE.Object3D;
  private readonly basket: THREE.Object3D;
  private readonly hen: THREE.Object3D;
  private readonly flap: THREE.Object3D;
  private readonly rope: THREE.Object3D;
  readonly goat: THREE.Object3D;
  private readonly names: { bell: THREE.Mesh; gate: THREE.Mesh; first: THREE.Mesh };
  private readonly smoke: THREE.Mesh;
  private readonly grass: THREE.InstancedMesh[];
  private readonly lent: Lent = {
    fire: { at: new THREE.Vector3(), color: new THREE.Color(), power: 0, reach: 10 },
    small: { at: new THREE.Vector3(), color: new THREE.Color(), power: 0, reach: 10 },
    lamp: { at: new THREE.Vector3(), color: new THREE.Color('#ffa860'), power: 0, reach: 11, to: new THREE.Vector3() },
    tall: [1, 0.5],
    flames: [],
    field: false,
    elsewhere: true,
  };

  constructor(made: Things) {
    const g = this.group;
    const still = paint({ key: 'still', loose: true });
    const wall = paint({ key: 'wall', wall: true });
    const beyond = paint({ key: 'far', solid: true });
    const shaded = (name: ThingName, mat: THREE.Material): THREE.Mesh => pair(geometryOf(made[name].skin), made[name].shade.index.length ? geometryOf(made[name].shade) : null, mat);
    /** One thing, on its own, wherever it goes. */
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
      const geo = (m as THREE.Mesh).geometry;
      const own = m as THREE.InstancedMesh;
      let ball: THREE.Sphere;
      if (own.isInstancedMesh) {
        own.computeBoundingSphere();
        ball = (own.boundingSphere as THREE.Sphere).clone();
      } else {
        geo.computeBoundingSphere();
        ball = (geo.boundingSphere as THREE.Sphere).clone().applyMatrix4(m.matrixWorld);
      }
      this.standing.push({ mesh: m, shades: [...m.children], at: ball.center, r: ball.radius });
    };
    const put = (name: ThingName, x: number, z: number, yaw = 0, more: Partial<Put> = {}): Put => ({ made: made[name], x, y: hillY(x, z), z, yaw, ...more });
    /** A lot of things, drawn as one, with their feet somewhere near nought. */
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

    g.add(...makeHill(), makeRiver({ at: (t) => ({ x: streamAt(lerp(250, -250, t)), z: lerp(250, -250, t) }), half: () => BANKS + 3.3, level: STREAM, town: false, under: 5.4 }));
    for (const id of OF) {
      const m = lone(id, HOUSES[id].x, hillY(HOUSES[id].x, HOUSES[id].z), HOUSES[id].z, HOUSES[id].yaw, wall);
      this.houses.set(id, m);
      stays(m);
    }

    // The yard, and what is in the way out of it.
    stays(
      lot([
        ...YARD_WALL.map((w, i) => put(i ? 'yardwall1' : 'yardwall0', w.x, w.z, WALL_YAW)),
        put('cart', CART.x, CART.z, CART.yaw),
        put('cartwheel', WHEEL.x, WHEEL.z, 0.7),
        put('barrel', 22.3, -9.4, 0.4, { size: 0.94 }),
      ]),
    );
    const leg = { x: BELL.x + rightOf(BELL.yaw).x * -1.35 + forward(BELL.yaw).x * 0.72, z: BELL.z + rightOf(BELL.yaw).z * -1.35 + forward(BELL.yaw).z * 0.72 };
    const [bx, bz] = [BELL.x, BELL.z];
    stays(lot([put('coop', COOP.x, COOP.z, COOP.yaw), put('hogshead', BARREL.x, BARREL.z, 0.8), put('settle', BENCH.x, BENCH.z, BENCH.yaw), put('feast', TABLE.x, TABLE.z, TABLE.yaw), put('ladder', LADDER.x, LADDER.z, LADDER.yaw)]));
    stays(lot([put('bellframe', bx, bz, BELL.yaw)]));
    this.bell = lone('bell', bx, hillY(bx, bz) + BELL.high, bz, BELL.yaw);
    stays(this.bell);
    stays(lone('flags', 0, TOP, 0, 0, paint({ key: 'still', loose: true, shy: 2.6 })));
    this.wedge = lone('wedge', WEDGE.x, hillY(WEDGE.x, WEDGE.z) + 0.02, WEDGE.z, Math.atan2(leg.x - WEDGE.x, leg.z - WEDGE.z));
    stays(this.wedge);

    // The way out, and the leaf of it that opens.
    const gate = lone('homegate', GATE.x, hillY(GATE.x, GATE.z), GATE.z, GATE.yaw);
    stays(gate);
    this.leaf = shaded('gate', still);
    this.leaf.position.set(-GATE.half + 0.02, 0.04, 0);
    this.leaf.scale.setScalar(0.96);
    gate.add(this.leaf);

    // One tree, and another one the other way round, over and over.
    const crowd = (name: ThingName, list: readonly Put[], mat: THREE.Material): THREE.InstancedMesh => {
      const m = new THREE.InstancedMesh(geometryOf(made[name].skin), mat, list.length);
      const s = new THREE.InstancedMesh(geometryOf(made[name].shade), shadeMat, list.length);
      const [at, q, up] = [new THREE.Matrix4(), new THREE.Quaternion(), new THREE.Vector3(0, 1, 0)];
      list.forEach((p, i) => {
        at.compose(new THREE.Vector3(p.x, p.y, p.z), q.setFromAxisAngle(up, p.yaw ?? 0), new THREE.Vector3().setScalar(p.size ?? 1));
        m.setMatrixAt(i, at);
        s.setMatrixAt(i, at);
      });
      m.receiveShadow = true;
      s.castShadow = true;
      s.layers.set(SHADE_LAYER);
      thinner.add(m, spotsOf(list));
      m.computeBoundingSphere();
      s.computeBoundingSphere();
      m.add(s);
      m.name = `${name} x${list.length}`;
      g.add(m);
      return m;
    };
    const rows = new Map<string, Put[]>();
    ORCHARD.forEach((t, i) => {
      const name = i % 2 ? 'apple1' : 'apple0';
      const key = `${name}/${Math.floor((t.x + 18) / 18)}/${t.z < -22 ? 1 : 0}`;
      rows.set(key, [...(rows.get(key) ?? []), put(name, t.x, t.z, t.yaw, { size: t.size })]);
    });
    const leaves = paint({ key: 'tree', whole: true });
    for (const [key, list] of rows) stays(crowd(key.split('/')[0] as ThingName, list, leaves));

    // Dry stone, down the side of the lane that needs holding up.
    // Each piece goes from the end of the last one, and leans the way the hill does, so there is never an end to see.
    const line: { x: number; z: number }[] = [];
    for (let i = 3; i < LANE.length - 9; i++) {
      const [a, b] = [LANE[i]!, LANE[i + 1]!];
      const r = rightOf(Math.atan2(b.x - a.x, b.z - a.z));
      line.push({ x: a.x + r.x * 2.75, z: a.z + r.z * 2.75 });
    }
    const kept: Put[] = [];
    let from = line[0]!;
    for (const [i, p] of line.entries()) {
      const d = Math.hypot(p.x - from.x, p.z - from.z);
      if (d < 3.36) continue;
      const to = { x: lerp(from.x, p.x, 3.36 / d), z: lerp(from.z, p.z, 3.36 / d) };
      const [x, z] = [(from.x + to.x) / 2, (from.z + to.z) / 2];
      const [down, up] = [hillY(to.x, to.z), hillY(from.x, from.z)];
      kept.push(put((['wall0', 'wall1', 'wall0', 'wall2'] as const)[Math.floor(hash(i + 78) * 4)] as ThingName, x, z, Math.atan2(to.x - from.x, to.z - from.z) + Math.PI / 2, { y: (down + up) / 2 - 0.08, lean: (up - down) / 3.36 }));
      from = to;
    }
    for (let i = 0; i < kept.length; i += 4) stays(lot(kept.slice(i, i + 4)));

    // Trees, a long way off, and a few that aren't. None of them where the sun is going down.
    const far = new Map<number, Put[]>();
    const grows = (name: ThingName, x: number, z: number, size: number, k: number): void => {
      const s = Math.floor((Math.atan2(x + 20, z) / (Math.PI * 2) + 1) * 9) % 9;
      far.set(s, [...(far.get(s) ?? []), put(name, x, z, k * 7.1, { size, y: hillY(x, z) - 0.12 })]);
    };
    const sunward = (x: number, z: number, from: { x: number; z: number }, wide: number): boolean => {
      const l = Math.hypot(x - from.x, z - from.z) || 1;
      return ((x - from.x) * SUNSET.x + (z - from.z) * SUNSET.z) / l > Math.cos(wide);
    };
    for (let i = 0; i < 230; i++) {
      const a = hash(i + 700) * Math.PI * 2;
      const d = 34 + hash(i + 900) ** 0.8 * 135;
      const [x, z] = [-18 + Math.sin(a) * d, Math.cos(a) * d];
      if (hash(Math.floor(a * 7) + Math.floor(d / 22) * 13 + 5) < 0.5) continue;
      if (Math.abs(offStream(x, z)) < BANKS + 4 || waysOff(x, z) < 11 || downhill(x, z) < 0.3) continue;
      // The hill comes down to the river with nothing on it but grass, so that everybody can see who is coming.
      if (x > -66 && x < -20 && z > -16 && z < 34) continue;
      if (sunward(x, z, { x: -62, z: 11 }, 0.24) || sunward(x, z, { x: -88, z: 9 }, 0.3)) continue;
      grows((['tree0', 'tree1', 'tree2'] as const)[Math.floor(hash(i + 60) * 3)] as ThingName, x, z, 0.85 + hash(i + 80) * 1.0, i);
    }
    // Poplars, where the lane on the other side goes off to wherever it goes.
    for (const [x, z, s] of [[-97, 21, 1.35], [-101, 23.4, 1.5], [-104.6, 26.4, 1.25], [-110, 27.4, 1.45], [-95, 26, 1.1]] as const) grows('tree1', x, z, s, x);
    for (const list of far.values()) lot(list, beyond, false);

    // The water, and how anybody gets over it.
    lot([put('jetty', JETTY.x, JETTY.z, JETTY.yaw, { y: STREAM }), put('mooring', BOLLARD.x, BOLLARD.z, 2.2)]);
    lot([put('jettywest', JETTY_WEST.x, JETTY_WEST.z, JETTY_WEST.yaw, { y: STREAM }), put('mooring', JETTY_WEST.x - 1.6, JETTY_WEST.z + 1.7, 4.0)]);
    this.rope = lone('ferryrope', (FERRY.from.x + FERRY.to.x) / 2, STREAM, (FERRY.from.z + FERRY.to.z) / 2, FERRY_YAW);
    this.ferry = lone('ferry', FERRY.from.x, STREAM, FERRY.from.z, FERRY_YAW);

    // Everything that gets carried about.
    this.basket = lone('basket', BASKET.x, hillY(BASKET.x, BASKET.z), BASKET.z);
    this.hen = lone('hen', 0, 0, 0);
    this.flap = lone('henflap', 0, 0, 0);
    this.goat = lone('goat', 0, 0, 0);

    const paper = written();
    const blank = new THREE.BufferGeometry();
    this.names = { bell: new THREE.Mesh(blank, paper), gate: new THREE.Mesh(blank, paper), first: new THREE.Mesh(blank, paper) };
    this.bell.add(this.names.bell);
    gate.add(this.names.gate);
    this.names.bell.receiveShadow = this.names.gate.receiveShadow = this.names.first.receiveShadow = true;
    // On its side, on its lip and its shoulder, with a good part of it in the ground. Nobody has turned it over to look.
    const { x: gx, z: gz } = IN_THE_GRASS;
    const down = shaded('fellbell', still);
    down.add(this.names.first);
    this.fallen.add(down);
    const near = new THREE.Vector3(FROM_THE_GRASS.x - gx, 0, FROM_THE_GRASS.z - gz).normalize();
    const side = new THREE.Vector3(near.z, 0, -near.x);
    // From the lip of it to the loops: away to the one side, and down a bit, because that is the thin end.
    const axis = side.clone().multiplyScalar(0.93).addScaledVector(near, -0.36).setY(-0.3).normalize();
    const face = near.clone().setY(0.62).normalize();
    face.addScaledVector(axis, -face.dot(axis)).normalize();
    this.fallen.quaternion.setFromRotationMatrix(new THREE.Matrix4().makeBasis(new THREE.Vector3().crossVectors(axis, face), axis, face));
    this.fallen.position.set(gx, hillY(gx, gz) + 0.4, gz).addScaledVector(axis, -0.42);
    this.fallen.visible = false;
    g.add(this.fallen);

    this.smoke = chimneySmoke(POTS);
    g.add(this.smoke);
    this.grass = plant();
    g.add(...this.grass);
    g.visible = false;
  }

  /** Whatever it was called, somebody has been and written it up. If two people have said two things, it says both. */
  name(home: string | readonly string[]): void {
    const w = writeOn(typeof home === 'string' ? [home] : home);
    for (const k of ['bell', 'gate'] as const) this.puts(k, w[k]);
  }
  private puts(k: 'bell' | 'gate' | 'first', g: THREE.BufferGeometry): void {
    const m = this.names[k];
    if (m.geometry.hasAttribute('position')) m.geometry.dispose();
    m.geometry = g;
    m.geometry.computeBoundingSphere();
  }

  /** The evening before, with everybody still in it. */
  again(world: World): void {
    this.driven = 0;
    this.day = this.late = world.first ? lateness(world.first) : 0;
    const f = world.first;
    night.uShore.value = (f ? STREAM : WATER) + 0.42;
    night.uQuiet.value.set(0, 0, 0, 0);
    night.uRed.value = 0;
    NAME_GONE.value = 0;
    this.fallen.visible = false;
    if (!f) return;
    // The last time she is up here it says whatever she has put.
    const v = world.cost?.hands;
    if (v) {
      this.day = this.late = DAWN[world.cost?.part ?? 'lane'] ?? DAWN.lane!;
      this.puts('first', writeOn([f.home]).bell);
      const put = v.names.filter(Boolean);
      if (put.length) this.name(put);
    } else this.name(f.home);
    for (const [i, j] of [JETTY, JETTY_WEST].entries()) {
      STANDING[i + 1]?.at.set(j.x, j.z, Math.cos(j.yaw), Math.sin(j.yaw));
      STANDING[i + 1]?.size.set(j.hx, j.hz, j.deck, 1.1);
    }
  }

  /** There is only grass where somebody is looking, and where there is anything at all. */
  mow(eye: THREE.Vector3): void {
    const q = this.hush;
    if (!q) return;
    for (const m of this.grass) {
      const b = m.boundingSphere as THREE.Sphere;
      const d = Math.hypot(b.center.x - q.x, b.center.z - q.z);
      const none = q.back ? Math.min(d - b.radius - q.front, q.back.was.front - Math.hypot(b.center.x - q.back.was.x, b.center.z - q.back.was.z) - b.radius) : q.front - d - b.radius;
      m.visible = none / 5.5 < 2.3 && eye.distanceTo(b.center) < b.radius + (m.name === 'lawn' ? LAWN : 60) * night.uMown.value;
    }
  }
  private hush: First['quiet'] | null = null;

  update(world: World, dt: number, eye: THREE.Vector3): Lent | null {
    const f = world.first;
    this.group.visible = f !== null;
    if (!f) return null;
    const t = night.uTime.value;
    const her = world.heroes[0]?.pos ?? eye;
    const q = f.quiet;
    const v = world.cost?.hands ?? null;
    this.late = v ? approach(this.late, DAWN[world.cost?.part ?? 'lane'] ?? 1, dt * 0.035) : approach(this.late, lateness(f), dt * 0.012);
    this.day = v && eye.x < -86 ? DOWN_THERE : this.late;
    night.uQuiet.value.set(q.x, q.z, q.front, q.back ? 2 : q.front > 0.5 ? 1 : 0);
    if (q.back) {
      night.uWas.value.set(q.back.was.x, q.back.was.z, q.back.was.front);
      night.uBare.value.forEach((b, i) => {
        const n = q.back?.bare[i];
        b.set(n?.x ?? 0, n?.z ?? 0, n?.r ?? -99);
      });
    }
    night.uRed.value = q.red;
    NAME_GONE.value = q.name;
    this.fallen.visible = v !== null && since(f, IN_THE_GRASS.x, IN_THE_GRASS.z) < 2;
    // Nobody has ever seen one of those that somebody has only been told about.
    const real = (m: THREE.Object3D): boolean => {
      if (!v || !v.houses.length) return true;
      for (const [id, o] of this.houses) if (o === m) return v.houses.some((h) => h.id === id && h.how === 'known');
      return true;
    };

    // Whatever the Quiet has been right through isn't there, and neither is what it stood in front of.
    for (const s of this.standing) {
      const gone = since(f, s.at.x, s.at.z);
      const d = Math.hypot(s.at.x - q.x, s.at.z - q.z);
      const last = q.back ? (d - s.r - 1.8 - q.front) / 5.5 : (q.front - d - s.r - 1.8) / 5.5;
      s.mesh.visible = last < 2 && real(s.mesh);
      const sunk = smooth((gone - 0.75) / 1.25);
      for (const c of s.shades) if (c.layers.mask === 1 << SHADE_LAYER) {
        c.position.y = -3.6 * sunk;
        c.visible = sunk < 0.98;
      }
    }
    this.hush = q;
    this.mow(eye);

    this.driven = approach(this.driven, f.wedge, dt * 9);
    const w = this.wedge.rotation.y;
    this.wedge.position.x = WEDGE.x + Math.sin(w) * (-0.12 + 0.14 * this.driven);
    this.wedge.position.z = WEDGE.z + Math.cos(w) * (-0.12 + 0.14 * this.driven);
    this.leaf.rotation.y = -1.85 * f.gate;
    // Nobody has rung it, but it is up there, and there is always some air moving.
    // Only the once does anybody, and then it goes about the loops that it hangs by.
    const over = v && v.rang !== null ? swing(0, world.t - v.rang).bell : 0;
    const LOOPS = 1.04;
    this.bell.rotation.set(0.012 * Math.sin(t * 1.1) + over, BELL.yaw, 0.02 * Math.sin(t * 0.83 + 1), 'YXZ');
    this.hook.set(0, LOOPS, 0).applyEuler(this.bell.rotation);
    this.bell.position.set(BELL.x - this.hook.x, hillY(BELL.x, BELL.z) + BELL.high + LOOPS - this.hook.y, BELL.z - this.hook.z);

    const b = f.ferry;
    const upright = clamp(1 - b.tilt * 1.4, 0, 1);
    STANDING[0]?.at.set(b.x, b.z, Math.cos(FERRY_YAW), Math.sin(FERRY_YAW));
    STANDING[0]?.size.set(FERRY.hx, FERRY.hz, lerp(0.42, 0.8, upright), lerp(0, 1.9, upright));
    this.ferry.position.set(b.x, STREAM + 0.02 * Math.sin(t * 1.3) - 0.02 * smooth((b.tilt - 0.3) / 0.7), b.z);
    // That was the end of the rope, as well. Nobody will miss it until tomorrow.
    this.rope.position.y = STREAM - (f.part === 'overboard' ? 2.2 * smooth((f.t - 3) / 1.6) : f.part === 'ashore' || f.part === 'away' ? 2.2 : 0);
    this.ferry.rotation.set(0.014 * Math.sin(t * 1.1 + 1), FERRY_YAW, 2.86 * b.tilt + 0.02 * Math.sin(t * 1.7), 'YXZ');

    // Nobody has left anything about, the last time.
    if (v) this.basket.visible = this.hen.visible = this.flap.visible = this.goat.visible = false;
    for (const l of f.loads) {
      const held = world.heroes.find((h) => h.arms === l.id);
      if (l.id === 'basket') {
        const m = this.basket;
        m.position.set(l.pos.x, l.pos.y - (held ? 0.2 : 0), l.pos.z);
        m.rotation.set(l.mode === 'flies' ? Math.sin(l.spin) * 0.5 : 0, l.yaw + (held ? Math.PI / 2 : 0), 0);
        m.visible = since(f, l.pos.x, l.pos.z) < 2.2;
      } else if (l.id === 'hen') {
        const flies = l.mode === 'flies' || (l.mode === 'borne' && Math.sin(t * 2.1) + Math.sin(t * 3.7) > 1.05);
        const flapping = flies && Math.sin(t * 30) > -0.2;
        const fast = l.mode === 'walks' ? Math.hypot(l.vel.x, l.vel.z) : 0;
        const y = l.pos.y - (held ? 0.24 : 0) + (fast > 0.2 ? Math.abs(Math.sin(t * 11)) * 0.035 : 0);
        const peck = l.mode === 'walks' && fast < 0.2 ? smooth(Math.sin(t * 1.7) * 3 - 1.7) * (0.75 + 0.25 * Math.sin(t * 17)) : 0;
        for (const [m, mine] of [[this.hen, !flapping], [this.flap, flapping]] as const) {
          m.visible = mine && f.hen !== 'in' && since(f, l.pos.x, l.pos.z) < 2.2;
          m.position.set(l.pos.x, y, l.pos.z);
          m.rotation.set(peck * 0.85 + (l.mode === 'flies' ? -0.3 : 0), l.yaw, 0, 'YXZ');
        }
      } else if (l.id === 'goat') this.parson(f, l.mode, l.pos, l.yaw, held !== undefined, t);
    }

    const flick = (i: number): number => 1 + 0.08 * Math.sin(t * 9.1 + i * 2) + 0.06 * Math.sin(t * 15.7 + i) + 0.04 * Math.sin(t * 27.3 + i * 5);
    const { fire, small, lamp, flames } = this.lent;
    const burns = !v || v.houses.some((h) => h.id === 'foundry' && h.how === 'known');
    const bakes = !v || v.houses.some((h) => h.id === 'bakery' && h.how === 'known');
    const out = (p: Vec3): number => ((p === MOUTH ? burns : bakes) ? 1 - smooth(since(f, p.x, p.z) * 1.2) : 0);
    fire.at.set(MOUTH.x, MOUTH.y, MOUTH.z);
    fire.color.copy(FIRELIGHT);
    fire.power = 27 * flick(0) * out(MOUTH) * (1 - smooth((Math.hypot(her.x - MOUTH.x, her.z - MOUTH.z) - 14) / 8));
    fire.reach = 13;
    small.at.set(BAKING.x, BAKING.y, BAKING.z);
    small.color.copy(OVEN);
    small.power = 9 * flick(3) * out(BAKING) * (1 - smooth((Math.hypot(her.x - BAKING.x, her.z - BAKING.z) - 12) / 8));
    small.reach = 7;
    // Out of the doorway of the foundry and across the yard, because the door is always open.
    // High enough that nobody's shadow lets go of their feet.
    lamp.at.set(MOUTH.x, MOUTH.y + 0.65, MOUTH.z);
    const yard = on('foundry', -0.4, 0, 7);
    lamp.to.set(yard.x, yard.y, yard.z);
    lamp.power = fire.power * 0.9;
    flames.length = 0;
    if (fire.power > 0.5) {
      const p = on('foundry', -1.0, 0.36, -0.62);
      flames.push(...pile(p.x, p.y, p.z, 0.17, 0.62 * out(MOUTH), 5, 3));
    }
    return this.lent;
  }

  /** He stands where he likes, or he swims, or he is somebody's hat. */
  private parson(f: First, mode: string, at: Vec3, yaw: number, held: boolean, t: number): void {
    const m = this.goat;
    m.visible = !held;
    const up = climbing(f);
    const wild = f.part === 'crossing' ? smooth((f.t - 7.6) / 1.4) * (1 - 0.7 * up) : 0;
    const swims = mode === 'swims' || (f.part === 'overboard' && mode !== 'walks');
    // Everything but the top third of him is somebody else's problem.
    m.position.set(at.x, swims ? STREAM - 0.66 + 0.05 * Math.sin(t * 3.1) : at.y + 0.2 * up + wild * 0.05 * Math.abs(Math.sin(t * 9)), at.z);
    m.rotation.set(swims ? -0.16 + 0.05 * Math.sin(t * 3.1 + 1) : wild * 0.09 * Math.sin(t * 9) - 0.58 * up, yaw, swims ? 0.06 * Math.sin(t * 2.3) : 0, 'YXZ');
  }
}
