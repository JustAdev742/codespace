// The road and the town, close to. None of it is there until somebody has set out: from the field it is a few
// roofs and a light or two, and this is what they turn into.

import { PUSHED, TUCKS_IN } from '../sim/visit.ts';
import * as THREE from 'three';
import type { Made } from '../sculpt/jobs.ts';
import { GATE_LAMP, JARS } from '../sculpt/clutter.ts';
import { SIGN_AT } from '../sculpt/slub.ts';
import type { ThingName } from '../sculpt/things.ts';
import { geometryOf } from '../sculpt/workshop.ts';
import { WATER } from '../sim/lie.ts';
import { LOGS } from '../sim/camp.ts';
import { lampAt, type Country, type Lamp } from '../sim/country.ts';
import { RACK, RING, SHOVED, STUMP, hearthOf } from '../sim/fire.ts';
import { DUSK_STOPS, STOPS, duchessOf, furnitureOf, nightPosts, type SoulKey } from '../sim/souls.ts';
import { ROAD } from '../sim/place.ts';
import type { World } from '../sim/types.ts';
import type { Vec3 } from '../sim/vec.ts';
import { ALONG, ARCH, BARRELS, BRIDGE, CREELS, CROWMAN, DOCK, DOOR, GATE, LINE, MOORINGS, PORT, ROOM, SIGNPOST, SQUARE, STRAW_CART, TRESTLE, WELL, beside, inTown, quayAt, toTown, townYaw, treadY } from '../sim/valley.ts';
import { clamp, forward, lerp, offWay, smooth } from '../sim/vec.ts';
import type { Past } from '../sim/past.ts';
import { Boards } from './nameboards.ts';
import { BANK, bankEdge, bankY, laneY, outside } from './bank.ts';
import { coat, countryAt } from './lane.ts';
import { fbm3, noise3 } from './noise.ts';
import { pile } from './fire.ts';
import { makeVerge } from './land.ts';
import { chimneySmoke, fluff } from './morning.ts';
import { night, paint, type PaintOptions } from './paint.ts';
import { mixTint, tint } from './palette.ts';
import { CHAR, merge, pair, spotsOf, type Lent, type Put } from './set.ts';

const flat = { value: new THREE.Vector3(...mixTint('earthDark', 'earth', 0.62)) };

/** Fields, a hedge or two, and a great many nettles. */
export function makeBank(): THREE.Mesh {
  const { u0, u1, v0, v1 } = BANK;
  const cell = 0.5;
  const [n, m] = [Math.round((u1 - u0) / cell), Math.round((v1 - v0) / cell)];
  const pos: number[] = [];
  const nor: number[] = [];
  const col: number[] = [];
  const surf: number[] = [];
  const bake: number[] = [];
  const idx: number[] = [];
  for (let j = 0; j <= m; j++)
    for (let i = 0; i <= n; i++) {
      const [u, v] = [u0 + i * cell, v0 + j * cell];
      const p = inTown(u, v);
      // Tucked in all round, under the country it was cut out of.
      const edge = Math.min(u - bankEdge(v), Math.min(n - i, j, m - j) * cell);
      const y = bankY(u, v) - 0.9 * smooth(1 - edge / 1.6) - 3 * smooth(-edge);
      pos.push(p.x, SQUARE + y, p.z);
      const e = 0.4;
      const [a, b] = [bankY(u - e, v) - bankY(u + e, v), bankY(u, v - e) - bankY(u, v + e)];
      const g = new THREE.Vector3(a * 0.7725 + b * 0.635, 2 * e, a * -0.635 + b * 0.7725).normalize();
      nor.push(g.x, g.y, g.z);
      const steep = clamp((1 - g.y) * 2.2, 0, 1);
      const rough = fbm3(p.x * 0.5, 3, p.z * 0.5, 3);
      const far = countryAt(p.x, p.z, SQUARE + bankY(u, v));
      const near = mixTint('mossDark', 'moss', clamp(0.45 + rough, 0, 1));
      const soil = tint('earth', 0.85);
      // On the road side of the wall it is the same grass as the road runs through, in the same light.
      const before = smooth((v - GATE.v - 0.2) / 0.6);
      const wild = smooth((outside(u, v) - 7) / 9);
      // As high as it would be if it weren't tucked in, or there is a line round it where the colour changes.
      const lie = SQUARE + bankY(u, v);
      const road = coat(p.x, p.z, lie, offWay(ROAD, p.x, p.z).d);
      const raw = clamp(steep * 0.8 + rough * 1.6 - 0.45, 0, 1) * (1 - wild);
      for (let k = 0; k < 3; k++) col.push(lerp(lerp(lerp(near[k] as number, far[k] as number, wild), soil[k] as number, raw * 0.8), road.color[k] as number, before));
      surf.push(lerp(raw, road.bare, before), 0.92, lerp(lerp(0.95, 0.88, raw), road.rough, before), lerp(lerp(0.85, 0.1, raw), road.fuzz, before));
      bake.push(lerp(clamp(0.6 + outside(u, v) * 0.16, 0.45, 1), 1, before), bankY(u, v) - y);
      if (i > 0 && j > 0) {
        const q = j * (n + 1) + i;
        idx.push(q - n - 2, q - 1, q - n - 1, q - n - 1, q - 1, q);
      }
    }
  return ground(pos, nor, col, surf, bake, idx, paint({ ground: 'land', bump: 1.15, key: 'land', uniforms: { uMud: flat } }));
}

/** A piece of country, out of whatever has been worked out about every spot on it. */
export function ground(pos: number[], nor: number[], col: number[], surf: number[], bake: number[], idx: number[], mat: THREE.Material): THREE.Mesh {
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
}

/** The square. Every stone in it came up out of the river, and most of the river came with them. */
function makeSquare(): THREE.Mesh {
  const pos: number[] = [];
  const nor: number[] = [];
  const col: number[] = [];
  const surf: number[] = [];
  const bake: number[] = [];
  const idx: number[] = [];
  const stone = mixTint('stone', 'stonePale', 0.35);
  // It runs down to the dock, and so does everything that is spilt on it.
  const wet = (u: number, v: number): number => {
    const gutter = Math.abs(v - 0.2 - (2.7 - u) * 0.12);
    const near = Math.max(0, 1 - gutter / 0.9) * smooth((3.2 - u) / 1.2);
    const well = Math.max(0, 1 - Math.hypot(u - 2.7, v + 2.6) / 2.1);
    const edge = Math.max(0, 1 - (u - quayAt(v)) / 1.8);
    const door = Math.max(0, 1 - Math.hypot(u - DOOR.u, v - DOOR.v) / 1.6);
    return clamp(0.18 + near * 0.62 + well * 0.6 + edge * 0.36 - door * 0.2 + noise3(u * 0.32, 8, v * 0.32) * 0.36, 0, 1);
  };
  const shut = (u: number, v: number): number => {
    // The corners nobody sweeps, and the foot of every wall.
    const walls = Math.min(GATE.v - 0.36 - v + (Math.abs(u) < ARCH.half ? 9 : 0), v + 7.2, Math.abs(v - DOOR.v) < 0.5 ? 9 : ROOM.u0 - 0.35 - u);
    return clamp(0.45 + Math.max(0, walls) * 0.9, 0.45, 1);
  };
  const patch = (from: (v: number) => number, to: number, v0: number, v1: number): void => {
    const rows = Math.max(2, Math.round((v1 - v0) / 0.42));
    const cols = Math.round((to - from((v0 + v1) / 2)) / 0.42);
    const base = pos.length / 3;
    for (let j = 0; j <= rows; j++)
      for (let i = 0; i <= cols; i++) {
        const v = lerp(v0, v1, j / rows);
        const u = lerp(from(v), to, i / cols);
        const p = inTown(u, v);
        const w = wet(u, v);
        pos.push(p.x, SQUARE + 0.012 + noise3(u * 0.7, 2, v * 0.7) * 0.014 - w * 0.012, p.z);
        nor.push(0, 1, 0);
        const t = 0.8 + 0.34 * noise3(u * 0.5, 5, v * 0.5);
        col.push(stone[0] * t, stone[1] * t, stone[2] * t);
        surf.push(w, 0.625, lerp(0.82, 0.62, w), 0.04);
        bake.push(shut(u, v), 0);
        if (i > 0 && j > 0) {
          const q = base + j * (cols + 1) + i;
          idx.push(q - cols - 2, q - 1, q - cols - 1, q - cols - 1, q - 1, q);
        }
      }
  };
  const quayside = (v: number): number => quayAt(v) + 0.05;
  patch(quayside, 10.8, -7.7, DOCK.v0 - 0.05);
  patch(() => DOCK.u1 + 0.1, 10.8, DOCK.v0 - 0.05, DOCK.v1 + 0.05);
  patch(quayside, 10.8, DOCK.v1 + 0.05, GATE.v);
  patch(() => -ARCH.half - 0.25, ARCH.half + 0.25, GATE.v, GATE.v + 0.55);
  // And the start of the lane, up the side of the inn.
  patch((v) => quayAt(v) + 0.6, -3.0, -9.2, -7.7);
  return ground(pos, nor, col, surf, bake, idx, paint({ ground: 'sett', bump: 1, key: 'sett', uniforms: { uMud: flat } }));
}

type Things = Record<ThingName, Made>;

/** Where the light comes from, whoever is sitting by it: how strong, how far it carries, how tall it looks in a puddle. */
const GLOW: Record<Lamp['kind'], { power: number; reach: number; tall: number; color: THREE.Color }> = {
  lantern: { power: 15, reach: 13, tall: 0.36, color: new THREE.Color('#ffb866') },
  jars: { power: 9, reach: 9, tall: 0.24, color: new THREE.Color('#ffc874') },
  fire: { power: 24, reach: 17, tall: 0.9, color: new THREE.Color('#ff9d58') },
  window: { power: 12, reach: 11, tall: 0.5, color: new THREE.Color('#ffb05e') },
};

/** By the gate, on the river's side of it, and on all night. */
const LATE = { u: -2.0, v: GATE.v + 0.74, y: 2.28 };
const LATE_AT = { ...inTown(LATE.u, LATE.v + GATE_LAMP), y: SQUARE + LATE.y };
/** Mother Bannock's fire. */
const HEARTH = inTown(ROOM.u0 + 2.2, ROOM.v0 + 0.25);

interface Stretch {
  mesh: THREE.Object3D;
  x: number;
  z: number;
  r: number;
  /** Whether it is there tonight. */
  when: (c: Country | null) => boolean;
}

const V1 = new THREE.Vector3();
const V2 = new THREE.Vector3();
const AHEAD = new THREE.Vector3(0, 0, 1);

/** How far into the ground a log has settled. */
const SUNK = 0.045;

export class ValleySet {
  readonly group = new THREE.Group();
  /** Everything in the town, in the town's own frame. */
  readonly town = new THREE.Group();
  readonly bridge: THREE.Object3D;
  readonly leaves: THREE.Object3D[];
  readonly port: THREE.Object3D;
  private readonly log: THREE.Object3D;
  readonly boat: THREE.Object3D;
  readonly sign: THREE.Object3D;
  readonly cotDoor: THREE.Object3D;
  readonly cotBack: THREE.Object3D;
  readonly cotRoom: THREE.Object3D;
  /** The one bowl that is always out. */
  private readonly laid: THREE.Object3D;
  private readonly stood: THREE.Object3D;
  readonly yardDoor: THREE.Object3D;
  readonly landing: THREE.Object3D;
  private readonly boards: Boards;
  private readonly washing: THREE.Object3D;
  private readonly cart: THREE.Object3D;
  private readonly straw: THREE.Object3D;
  private readonly spilt: THREE.Object3D;
  private readonly strawChar = { value: 0 };
  private readonly washChar = { value: 0 };
  private readonly stretches: Stretch[] = [];
  private readonly glows: THREE.InstancedMesh;
  private readonly pane: THREE.Mesh<THREE.PlaneGeometry, THREE.MeshBasicMaterial>;
  /** How well each of the lamps is burning, which is not a thing that happens all at once. */
  private readonly burning: number[] = STOPS.map(() => 1);
  private readonly small = new THREE.Vector3();
  private readonly shine = new THREE.Color();
  private readonly lent: Lent = {
    fire: { at: new THREE.Vector3(), color: new THREE.Color(), power: 0, reach: 10 },
    small: { at: new THREE.Vector3(), color: new THREE.Color(), power: 0, reach: 10 },
    lamp: { at: new THREE.Vector3(), color: new THREE.Color('#ffbe74'), power: 0, reach: 12, to: new THREE.Vector3() },
    tall: [3, 2],
    flames: [],
    field: true,
  };
  private gate = 0;
  /** What each thing that stands by itself is made of, for anybody who wants to draw it. */
  readonly pieces = new Map<ThingName, THREE.BufferGeometry>();
  private readonly verge: THREE.InstancedMesh[];
  private readonly square: THREE.Object3D;
  readonly smoke: THREE.Mesh;
  readonly fluff: THREE.Mesh<THREE.InstancedBufferGeometry, THREE.ShaderMaterial>;

  constructor(made: Things) {
    const t = this.town;
    const o = inTown(0, 0);
    t.position.set(o.x, SQUARE, o.z);
    t.rotation.y = townYaw(0);
    // Half way through Mother Bannock's front wall, so that whatever stops there stops inside it.
    const jamb = inTown(ROOM.u0 - 0.2, DOOR.v);
    night.uPlaster.value.set(ALONG.x, ALONG.z, jamb.x * ALONG.x + jamb.z * ALONG.z, 0);
    night.uHole.value.set(jamb.x * -ALONG.z + jamb.z * ALONG.x, DOOR.wide / 2 + 0.03, SQUARE + DOOR.high + 0.02);
    const mat = paint({ key: 'still', loose: true });
    const lone = (name: ThingName, use: THREE.Material = mat): THREE.Mesh => {
      const skin = geometryOf(made[name].skin);
      this.pieces.set(name, skin);
      return pair(skin, made[name].shade.index.length ? geometryOf(made[name].shade) : null, use);
    };
    const stand = (name: ThingName, u = 0, y = 0, v = 0, yaw = 0, use?: THREE.Material): THREE.Mesh => {
      const m = lone(name, use);
      m.position.set(u, y, v);
      m.rotation.y = yaw;
      t.add(m);
      return m;
    };
    /** A lot of things, drawn as one. */
    const lot = (list: readonly Put[]): THREE.Mesh => {
      const shades = list.filter((p) => p.made.shade.index.length);
      return pair(geometryOf(merge(list.map((p) => ({ b: p.made.skin, p })))), shades.length ? geometryOf(merge(shades.map((p) => ({ b: p.made.shade, p })))) : null, mat, spotsOf(list));
    };
    // Whoever is following her is kept on the right side of a wall, and has no need of any holes in it.
    const wall = paint({ key: 'wall', wall: true });
    for (const n of ['townwall', 'inn', 'yard', 'quay'] as const) stand(n, 0, 0, 0, 0, wall);
    stand('cottage');
    const bit = (name: ThingName, x: number, y: number, z: number, yaw = 0, size = 1): Put => ({ made: made[name], x, y, z, yaw, size });
    const at = (p: { x: number; z: number }): { u: number; v: number } => toTown(p.x, p.z);
    const [w, lb, sp] = [at(WELL), at(LINE.b), at(SIGNPOST)];
    t.add(
      lot([
        ...(['bench', 'portframe'] as const).map((n) => bit(n, 0, 0, 0)),
        bit('well', w.u, 0, w.v, -0.5),
        bit('linepost', lb.u, 0, lb.v, 0.7),
        bit('signpost', sp.u, treadY(SIGNPOST.x, SIGNPOST.z) - SQUARE, sp.v, 0.5),
        ...MOORINGS.map(([u, v], i) => bit('mooring', u, 0, v, i * 2.1)),
        ...CREELS.map(([u, v], i) => bit('creel', u, 0, v, i * 1.7, 1 - 0.14 * i)),
        ...BARRELS.map(([u, v], i) => bit('barrel', u, 0, v, i * 1.9, 0.94)),
        bit('gatelamp', LATE.u, LATE.y, LATE.v),
        bit('trestle', TRESTLE.u, 0, TRESTLE.v, TRESTLE.yaw),
        bit('net', -6.35, 0, DOCK.v1 + 0.2, 0),
        bit('scarecrow', at(CROWMAN).u, -0.05, at(CROWMAN).v, -2.0, 0.92),
      ]),
    );
    this.leaves = [stand('leafL', -ARCH.half + 0.005, 0, GATE.v - 0.32), stand('leafR', ARCH.half - 0.005, 0, GATE.v - 0.32)];
    this.sign = stand('innsign', ...SIGN_AT);
    this.boards = new Boards(mat);
    this.sign.add(this.boards.sign);
    t.add(this.boards.inn);
    this.group.add(this.boards.bridge);
    this.yardDoor = stand('yarddoor');
    this.cotBack = stand('cotback');
    this.cotRoom = stand('cotroom');
    this.laid = stand('laidbowl');
    this.stood = stand('laidspoon');
    this.cotDoor = stand('cotdoor', ROOM.u0 - 0.2, 0, DOOR.v - DOOR.wide / 2, -Math.PI / 2);
    this.port = stand('port', 0, WATER + PORT.stuck - SQUARE, 0);
    this.log = stand('portlog');
    this.boat = stand('breadboat', -12.6, WATER - SQUARE, 0.9);
    this.landing = stand('landing');

    // A line of washing, which is a sail as far as the wind can tell.
    const la = at(LINE.a);
    const flying = paint({
      ...charred(this.washChar),
      key: 'washing',
      loose: true,
      side: THREE.DoubleSide,
      sway: /* glsl */ `{
  float w = max(0.0, -position.y);
  float g = sin(uTime * 1.9 + position.x * 1.7) * 0.6 + sin(uTime * 3.3 + position.x * 4.1) * 0.28 + sin(uTime * 0.7) * 0.5;
  transformed.z += w * (0.13 + 0.15 * g);
  transformed.y += w * w * 0.05 * g;
}`,
    });
    this.washing = stand('washing', la.u, LINE.high, la.v, Math.atan2(-(lb.v - la.v), lb.u - la.u), flying);
    this.washing.rotation.order = 'YXZ';
    const c = at(STRAW_CART);
    this.cart = stand('handcart', c.u, 0, c.v, 0.5);
    this.straw = lone('hay', paint({ ...charred(this.strawChar), key: 'hay', loose: true }));
    this.straw.position.set(0, 0.17, -0.02);
    this.straw.rotation.y = Math.PI / 2;
    this.straw.scale.setScalar(0.4);
    this.cart.add(this.straw);
    this.spilt = stand('spilt', c.u + 0.3, 0, c.v - 0.9);
    this.spilt.visible = false;

    // The road.
    const road = (i: number, off: number): { x: number; z: number; yaw: number; ground: number } => {
      const p = beside(i, off);
      return { ...p, ground: laneY(p.x, p.z, i, off, 99) };
    };
    const by = (name: ThingName, p: { x: number; z: number; ground?: number }, yaw = 0, size = 1): Put => ({ made: made[name], x: p.x, y: p.ground ?? treadY(p.x, p.z), z: p.z, yaw, size });
    const hut = road(42.4, -4.15);
    const stretch = (list: Put[], when: Stretch['when'] = () => true): void => {
      const mesh = lot(list);
      const g = mesh.geometry;
      g.computeBoundingSphere();
      const b = g.boundingSphere as THREE.Sphere;
      this.stretches.push({ mesh, x: b.center.x, z: b.center.z, r: b.radius, when });
      this.group.add(mesh);
    };
    const stakes = (from: number, to: number, off: number): Put[] =>
      Array.from({ length: Math.round((to - from) / 1.3) }, (_, i) => {
        const p = road(from + i * 1.3, off + Math.sin(i * 2.3) * 0.12);
        return { ...by('stake', p, i * 2, 0.9 + 0.2 * Math.abs(Math.sin(i * 1.7))), tilt: 0.09 * Math.sin(i * 3.1) };
      });
    // Everybody brings their own things with them, wherever it is that they are sitting tonight.
    const kept: { x: number; z: number; r: number }[] = [{ ...hut, r: 2 }, { ...SIGNPOST, r: 0.5 }];
    for (const stops of [STOPS, DUSK_STOPS]) {
      const posts = nightPosts(stops);
      const [sheep, put] = [duchessOf(stops), furnitureOf(stops)];
      const seat = (key: SoulKey, name: ThingName, size = 1): Put => {
        const p = posts[key] as { x: number; z: number };
        return by(name, p, p.x, size);
      };
      const lampOf = (key: SoulKey): { x: number; y: number; z: number } => lampAt(stops.findIndex((s) => s.key === key), stops);
      const [cart, boat] = [road(...put.cart), road(...put.boat)];
      const mumps = [by('lamplow', lampOf('mump')), seat('mump', 'stump'), { ...by('sheep', sheep, sheep.yaw), y: treadY(sheep.x, sheep.z) - 0.085 }];
      const pedlars = [by('pedlar', cart, cart.yaw + Math.PI + 0.25), by('lampcart', lampOf('comfit'), cart.yaw + 0.6), seat('comfit', 'keg', 1.04)];
      const jars = [by('jars', lampOf('tib'), 0.8), seat('odo', 'stump', 0.55)];
      const boatmens = [by('hearthring', lampOf('marrow')), seat('marrow', 'keg'), seat('sculley', 'stump', 0.92), by('keelup', boat, boat.yaw), by('creel', road(...put.creel), 0.5, 0.9), by('mooring', road(...put.mooring), 1)];
      const theirs = (c: Country | null): boolean => (c?.stops ?? STOPS) === stops && !c?.camp;
      if (stops === STOPS) {
        stretch([...mumps, ...pedlars], theirs);
        stretch([...jars, ...boatmens], theirs);
        stretch([...stakes(3, 8, 4.6), ...stakes(21, 33, 4.9)], (c) => (c?.stops ?? STOPS) === stops);
        // On a night with company they have all gone to sit in the one place, and brought what there was to sit on.
        const h = hearthOf(stops);
        const along = (from: readonly [number, number], to: readonly [number, number]): Put => {
          const [p, q] = [h.at(...from), h.at(...to)];
          const mid = { x: (p.x + q.x) / 2, z: (p.z + q.z) / 2 };
          // They have been sat on before.
          return by('log', { ...mid, ground: treadY(mid.x, mid.z) - SUNK }, Math.atan2(-(q.z - p.z), q.x - p.x));
        };
        const frame = h.at(...RACK);
        stretch(
          [by('hearthring', lampOf('marrow')), along(RING.hers, RING.friend), along(RING.second, RING.first), by('keg', h.at(0.66, 1.84), 0.4, 0.86), by('rack', frame, h.yaw + Math.PI / 2), by('keelup', h.at(SHOVED[0], SHOVED[1]), h.yaw + SHOVED[2]), by('creel', road(...put.creel), 0.5, 0.9), by('mooring', road(...put.mooring), 1), by('jars', h.at(-2.95, -0.7), 0.8), ...RING.others.map(([a, r], i) => by('stump', h.at(a, r), 0.4 + i * 1.3, 0.86 - i * 0.05)), { ...by('stump', h.at(...RING.him), 1.1, 0.9), y: treadY(h.at(...RING.him).x, h.at(...RING.him).z) - 0.46 * 0.9 + STUMP }],
          (c) => !!c?.camp,
        );
        kept.push({ ...frame, r: 1.9 }, { ...h.at(SHOVED[0], SHOVED[1]), r: 1.9 }, ...[RING.hers, RING.friend, RING.pell, RING.first, RING.second, RING.him, ...RING.others].map((q) => ({ ...h.at(q[0], q[1]), r: 1.15 })), { ...h.at(0, 0), r: 2.4 });
        // And one that somebody has pulled up to the fire in the field, with room at the other end of it.
        const mid = (p: { x: number; z: number }, q: { x: number; z: number }): { x: number; z: number; ground: number } => ({ x: (p.x + q.x) / 2, z: (p.z + q.z) / 2, ground: -SUNK });
        const seat2 = { x: 2 * LOGS.friend.x - LOGS.hers.x, z: 2 * LOGS.friend.z - LOGS.hers.z };
        const way = Math.atan2(-(LOGS.pell.z - LOGS.hers.z), LOGS.pell.x - LOGS.hers.x);
        stretch([by('log', mid(LOGS.hers, LOGS.pell), way), by('log', mid(LOGS.friend, mid(LOGS.friend, mid(LOGS.friend, seat2))), way + 0.12)], (c) => c?.camp?.part === 'field');
      } else {
        stretch([...boatmens, ...mumps, ...stakes(3, 8, 4.6)], theirs);
        stretch([...jars, ...pedlars, ...stakes(21, 33, 4.9)], theirs);
      }
      kept.push(...stops.map((_, i) => ({ ...lampAt(i, stops), r: 1 })), ...Object.values(posts).map((p) => ({ ...p, r: 1.1 })), { ...sheep, r: 0.9 }, { ...cart, r: 2.2 }, { ...boat, r: 2 });
      if (stops === STOPS) stretch([by('tollhut', hut, hut.yaw - Math.PI / 2), by('lamphigh', lampOf('tunnock'), 2.2), seat('tunnock', 'stump', 1.08), ...stakes(50.6, 55.6, -3.4)]);
    }
    // Everything on the ground has its own foot in it. The bridge has its foot in the water.
    const bridge = lone('stonebridge', wall);
    bridge.position.set(BRIDGE.x, WATER, BRIDGE.z);
    bridge.rotation.y = BRIDGE.yaw;
    this.bridge = bridge;
    this.group.add(bridge);

    const flame = new THREE.SphereGeometry(0.052, 10, 8);
    flame.scale(0.8, 1.5, 0.8);
    this.glows = new THREE.InstancedMesh(flame, new THREE.MeshBasicMaterial({ color: new THREE.Color(9, 5.2, 1.9) }), 4 + JARS.length);
    this.glows.frustumCulled = false;
    this.pane = new THREE.Mesh(new THREE.PlaneGeometry(0.5, 0.46), new THREE.MeshBasicMaterial({ color: new THREE.Color(4.4, 2.1, 0.62) }));
    const f = hut.yaw - Math.PI / 2;
    this.pane.position.set(hut.x + Math.sin(f) * 0.885, treadY(hut.x, hut.z) + 1.72, hut.z + Math.cos(f) * 0.885);
    this.pane.rotation.y = f;
    // Nothing grows where people have been sitting, or through the bottom of a cart.
    this.verge = makeVerge((x, z) => kept.every((p) => Math.hypot(p.x - x, p.z - z) > p.r));
    this.square = makeSquare();
    this.smoke = chimneySmoke();
    this.fluff = fluff();
    this.group.add(this.glows, this.pane, ...this.verge, t, this.square, this.smoke, this.fluff);
  }

  /** The gate: nought is shut and one is as far back as it goes. */
  open(k: number): void {
    const a = smooth(k) * 1.72;
    (this.leaves[0] as THREE.Object3D).rotation.y = a;
    (this.leaves[1] as THREE.Object3D).rotation.y = -a;
  }

  /** Everything back where it was; and whatever has been written up about somebody, in the meantime. */
  again(past: readonly Past[] = []): void {
    this.boards.write(past);
    this.burning.fill(1);
    this.strawChar.value = this.washChar.value = 0;
    this.gate = 0;
  }

  /** What is on the road and in the town this instant; and what it wants the lights for, if she is there. */
  update(world: World, dt: number, eyes: readonly THREE.Vector3[]): Lent | null {
    const c = world.country;
    const near = (x: number, z: number, d: number): boolean => eyes.some((eye) => Math.hypot(eye.x - x, eye.z - z) < d);
    const open = c !== null && c.open;
    this.town.visible = this.square.visible = near(this.town.position.x, this.town.position.z, 46);
    // Nobody in the middle of a field can see over the wall as far as the grass on the other side of it.
    const abroad = open || eyes.some((eye) => Math.hypot(eye.x, eye.z) > 13);
    // Or make out a blade of it from the far side of a town.
    for (const v of this.verge) {
      const b = v.boundingSphere as THREE.Sphere;
      v.visible = abroad && near(b.center.x, b.center.z, b.radius + 34);
    }
    this.bridge.visible = this.boards.bridge.visible = near(BRIDGE.x, BRIDGE.z, 44);
    this.smoke.visible = abroad;
    this.fluff.visible = this.town.visible && open && c.day > 0.4;
    for (const s of this.stretches) s.mesh.visible = near(s.x, s.z, s.r + 26) && s.when(c);
    if (!c) return null;
    const t = night.uTime.value;
    const flick = (i: number): number => 1 + 0.08 * Math.sin(t * 9.1 + i * 2) + 0.06 * Math.sin(t * 15.7 + i) + 0.04 * Math.sin(t * 27.3 + i * 5);

    // The lamps, and whoever has been to put them out.
    const m = new THREE.Matrix4();
    const q = new THREE.Quaternion();
    const one = new THREE.Vector3();
    let n = 0;
    const glow = (x: number, y: number, z: number, k: number, bright = 1): void => {
      m.compose(this.small.set(x, y, z), q, one.set(k, k * (1 + 0.12 * Math.sin(t * 13 + n * 3) * bright), k));
      this.glows.setColorAt(n, this.shine.setScalar(bright));
      this.glows.setMatrixAt(n++, m);
    };
    const { flames } = this.lent;
    flames.length = 0;
    c.lamps.forEach((l, i) => {
      const k = (this.burning[i] = approach(this.burning[i] as number, l.lit ? 1 : 0, dt * (l.lit ? 1.4 : 3.2)));
      if (l.kind === 'lantern') glow(l.pos.x, l.pos.y - 0.02, l.pos.z, k);
      else if (l.kind === 'jars') JARS.forEach(([x, z, s], j) => glow(l.pos.x + Math.cos(0.8) * x + Math.sin(0.8) * z, l.pos.y - 0.08, l.pos.z - Math.sin(0.8) * x + Math.cos(0.8) * z, k * 1.38 * s, 0.24 + 0.1 * Math.sin(t * 2.1 + j * 2)));
      else if (l.kind === 'window') this.pane.material.color.setRGB(4.4, 2.1, 0.62).multiplyScalar(0.012 + 0.99 * k * flick(4));
      else if (k > 0.03 && near(l.pos.x, l.pos.z, 60)) flames.push(...pile(l.pos.x, l.pos.y - 0.27, l.pos.z, 0.2, 0.86 * k, 5, 9));
    });
    glow(LATE_AT.x, LATE_AT.y - 0.02, LATE_AT.z, 1);
    if (near(HEARTH.x, HEARTH.z, 12)) flames.push(...pile(HEARTH.x, SQUARE + 0.3, HEARTH.z, 0.17, 0.5, 5, 3));
    this.glows.instanceMatrix.needsUpdate = true;
    if (this.glows.instanceColor) this.glows.instanceColor.needsUpdate = true;
    this.moving(world, dt, t);
    const [she, he] = world.heroes;
    if (!open || !she) return null;
    const her = he ? { x: (she.pos.x + he.pos.x) / 2, z: (she.pos.z + he.pos.z) / 2 } : she.pos;

    // Whichever two lights matter most to her are the ones that are lit; nobody is looking at the others.
    const from = Math.hypot(her.x, her.z);
    if (from < 19 && c.far < 30) return null;
    const all: { at: Vec3; k: number; w: number; reach: number; tall: number; color: THREE.Color }[] = [];
    const add = (p: Vec3, power: number, reach: number, tall: number, color: THREE.Color): void => {
      const d = Math.hypot(p.x - her.x, p.z - her.z);
      all.push({ at: p, k: power, w: power / (d * d + 6), reach, tall, color });
    };
    const gone = smooth((from - 26) / 16);
    if (gone < 1) add({ x: Math.sin(t * 7.3) * 0.09, y: 1.5, z: Math.cos(t * 6.1) * 0.09 }, 53 * flick(0) * (1 - gone), 44, 3, FIRELIGHT);
    c.lamps.forEach((l, i) => {
      const g = GLOW[l.kind];
      const d = Math.hypot(l.pos.x - her.x, l.pos.z - her.z);
      const k = (this.burning[i] as number) * (1 - smooth((d - 17) / 8)) * flick(i);
      if (k > 0.01) add(l.pos, g.power * k * (1 - 0.75 * smooth(c.day - 0.5)), g.reach, g.tall, g.color);
    });
    const late = 1 - smooth((Math.hypot(LATE_AT.x - her.x, LATE_AT.z - her.z) - 13) / 7);
    if (late > 0) add(LATE_AT, 11 * late * flick(3) * (1 - 0.7 * smooth(c.day - 0.5)), 11, 0.5, GLOW.lantern.color);
    const hearth = inTown(ROOM.u0 + 2.2, ROOM.v0 + 0.62);
    const warm = 1 - smooth((Math.hypot(hearth.x - her.x, hearth.z - her.z) - 7) / 5);
    if (warm > 0) add({ x: hearth.x, y: SQUARE + 0.62, z: hearth.z }, 15 * warm * flick(7), 9, 0.7, FIRELIGHT);
    // Somebody's hay.
    const hay = c.town.cart;
    if (hay.how === 'burning') add({ x: STRAW_CART.x, y: SQUARE + 1.45, z: STRAW_CART.z }, 34 * Math.sin(clamp(hay.t / 5, 0, 1) * Math.PI) ** 0.5 * flick(11), 15, 1.3, FIRELIGHT);
    all.sort((a, b) => b.w - a.w);
    const { fire, small, lamp } = this.lent;
    const round = c.camp?.part === 'fire' || c.camp?.part === 'sleep';
    [fire, small].forEach((l, i) => {
      const a = all[i];
      l.power = a ? a.k : 0;
      if (!a) return;
      // With people sitting round it, it is what is above it that lights them: from any lower they would all have beards.
      l.at.set(a.at.x, a.at.y + (round && a.color === GLOW.fire.color ? 0.95 : 0.06), a.at.z);
      l.reach = a.reach;
      l.color.copy(a.color);
    });
    this.lent.tall = [all[0]?.tall ?? 1, all[1]?.tall ?? 1];
    // The third is for whoever is standing in a doorway.
    lamp.at.set(hearth.x, SQUARE + 1.5, hearth.z);
    const out = inTown(DOOR.u - 3, DOOR.v);
    lamp.to.set(out.x, SQUARE, out.z);
    lamp.power = 0;
    this.lent.field = from < 46 || near(0, 0, 44);
    return this.lent;
  }

  /** The log: jammed through the bars of it; then carried up with it, for as long as it can hold on; then everybody's to walk round. */
  private drift(up: number, since: number, t: number): void {
    const wet = WATER - SQUARE;
    const slips = 0.4;
    const [a, b] = [V1.set(-8.3, wet - 0.06, 1.98), V2.set(-9.62, wet + 1.96 + Math.min(up, slips) * PORT.rise, -0.46)];
    const s = since - 1.0;
    if (up >= slips && s > 0) {
      // Down it comes, and lies about in the dock along the wall of it.
      const fall = Math.min(1, s / 0.5);
      const off = smooth((s - 0.3) / 5);
      const bob = (k: number): number => 0.03 * Math.sin(t * 1.2 + k) + 0.22 * Math.exp(-Math.max(0, s - 0.5) * 1.6) * Math.sin(Math.max(0, s - 0.5) * 6 + k);
      a.set(lerp(-8.3, -5.7, off), wet + 0.02 + bob(1) * fall, lerp(1.98, 2.1, off));
      b.set(lerp(lerp(-9.62, -9.3, fall), -9.1, off), lerp(b.y, wet + 0.04 + bob(0), fall * fall), lerp(lerp(-0.46, -0.6, fall), 2.06, off));
    }
    this.log.position.copy(a).add(b).multiplyScalar(0.5);
    this.log.quaternion.setFromUnitVectors(AHEAD, b.sub(a).normalize());
  }

  /** Doors, boats, washing, and whatever has been done to them. */
  private moving(world: World, dt: number, t: number): void {
    const c = world.country;
    if (!c || !this.town.visible) return;
    const w = c.town;
    this.gate = approach(this.gate, w.gates.open, dt * 1.6);
    this.open(this.gate);
    night.uAjar.value = this.gate;
    night.uPlaster.value.w = world.heroes.some((h) => h.state === 'wedged') ? 1 : 0;
    const hung = this.sign;
    hung.rotation.x = 0.05 * Math.sin(t * 1.3) + 0.03 * Math.sin(t * 2.9);
    this.port.position.y = WATER + PORT.stuck - SQUARE + w.port.up * PORT.rise;
    this.drift(w.port.up, w.port.t, t);
    const b = w.boat;
    const deep = b.sunk ? 0.34 : 0;
    this.boat.position.set(b.u, WATER - SQUARE - deep + (b.aground ? -0.02 : 0.025 * Math.sin(t * 1.1)), b.v);
    this.boat.rotation.set(b.aground ? 0.1 : 0.02 * Math.sin(t * 0.9), 0, b.aground ? 0.03 : 0.015 * Math.sin(t * 1.4));
    const d = w.door;
    const wide = d.at === 'shut' || d.at === 'stuck' ? 0 : 1;
    this.doorTo = approach(this.doorTo, wide, dt * 4);
    if (d.at === 'off') {
      // Leaning on the wall next to where it was.
      this.cotDoor.position.set(ROOM.u0 - 0.62, 0.03, DOOR.v - DOOR.wide / 2 - 1.0);
      this.cotDoor.rotation.set(0, -Math.PI / 2 + 0.06, 0.2);
    } else {
      this.cotDoor.position.set(ROOM.u0 - 0.2, 0, DOOR.v - DOOR.wide / 2);
      const shake = d.at === 'jammed' ? 0.05 * Math.exp(-3 * d.t) * Math.sin(d.t * 40) : 0;
      this.cotDoor.rotation.set(0, lerp(-Math.PI / 2, 0.12, smooth(this.doorTo)) + shake, 0);
    }
    this.landing.visible = w.landing.whole;
    // There was always going to be somebody.
    this.laid.visible = w.porridge.mode === 'no';
    const eats = w.visit?.part === 'eat' ? w.visit.t : -1;
    // It gets pushed across to her, and then it is her spoon.
    this.stood.visible = this.laid.visible && eats < TUCKS_IN;
    const across = -PUSHED * smooth((eats - 0.35) / 0.8);
    this.laid.position.x = this.stood.position.x = across;
    const to = inTown(across, 0);
    const from = inTown(0, 0);
    (this.smoke.material as THREE.ShaderMaterial).uniforms.uLaid!.value.set(to.x - from.x, 0, to.z - from.z, this.laid.visible ? 1 : 0);
    // The washing comes down all at once, or goes up.
    const l = w.line;
    const la = toTown(LINE.a.x, LINE.a.z);
    const fallen = l.up ? 0 : smooth(l.t / 0.55);
    this.washing.position.set(la.u, lerp(LINE.high, 0.045, fallen), la.v);
    this.washing.rotation.x = -1.52 * fallen;
    this.washing.visible = l.on === null || l.t < 0.3;
    // Straw doesn't mind what happens to it.
    const s = w.cart;
    const burnt = s.how === 'burnt' ? 1 : s.how === 'burning' ? Math.min(1, s.t / 5) : 0;
    this.strawChar.value = smooth(burnt * 1.4);
    this.straw.scale.set(0.4, 0.4 * (1 - 0.5 * smooth((burnt - 0.35) / 0.65)), 0.4);
    const over = s.how === 'spilt' ? smooth(s.t / 0.5) : 0;
    this.cart.rotation.x = -0.52 * over;
    this.straw.visible = over < 0.5;
    this.spilt.visible = over >= 0.5;
    if (s.how === 'burning') {
      const p = this.cart.position;
      const at = inTown(p.x, p.z);
      const k = Math.sin(Math.min(1, burnt) * Math.PI) ** 0.5;
      const along = forward(townYaw(0.5));
      if (k > 0.05) for (const m of [-1, 1]) this.lent.flames.push(...pile(at.x + along.x * 0.42 * m, SQUARE + 0.72, at.z + along.z * 0.42 * m, 0.4, (1.12 + 0.24 * m) * k, 6, 4 + m));
    }
  }
  private doorTo = 1;
}

const FIRELIGHT = new THREE.Color('#ff9d58');
const approach = (a: number, b: number, by: number): number => (a < b ? Math.min(b, a + by) : Math.max(b, a - by));

/** Straw and washing both go the same way. */
const charred = (v: { value: number }): Pick<PaintOptions, 'uniforms' | 'declareFragment' | 'tint'> => ({ ...CHAR, uniforms: { uChar: v } });
