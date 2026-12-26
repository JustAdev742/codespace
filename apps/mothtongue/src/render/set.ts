// The set: everything in the field that isn't a person, and the lights that find it.

import * as THREE from 'three';
import type { Baked, Made } from '../sculpt/jobs.ts';
import { BONES } from '../sculpt/rig.ts';
import { SCYTHES, THINGS, THORN_YAW, type ThingName } from '../sculpt/things.ts';
import { geometryOf } from '../sculpt/workshop.ts';
import { EDGES, FIELD, MOON, PLACE, ROAD, ground, solidsOfField } from '../sim/bonfire.ts';
import type { SimEvent, World } from '../sim/types.ts';
import { DEG, forward, lerp, offWay, smooth, yawTo } from '../sim/vec.ts';
import { plainer, reachOf, thinner, type Spot } from './coarse.ts';
import { Flames, bonfire, coals, motes, pile, type Tongue } from './fire.ts';
import { landY, offRiver } from '../sim/lie.ts';
import { makeLand, makeRiver, makeTufts } from './land.ts';
import { hash } from './noise.ts';
import { night, paint } from './paint.ts';
import { laid, wayOf } from './textures.ts';
import { MOON_DIR, makeSky } from './sky.ts';
import { Tracks } from './tracks.ts';
import { daybreak } from './day.ts';
import { makeLane, type Lane } from './lane.ts';
import { BRIDGE, HOUSES, POPLARS, Windows } from './town.ts';

/** Things that only throw shadows live on this layer. */
export const SHADE_LAYER = 2;
/** Things only the player can see: not in anybody's picture of her. */
export const GOLD_LAYER = 1;
/** And things that only one of two people playing can see. */
export const ONLY = [7, 8] as const;

export interface Put {
  made: Made;
  x: number;
  y: number;
  z: number;
  yaw?: number;
  size?: number;
  tilt?: number;
  /** How much further up it is for every metre along it, for what is built on a slope and doesn't want steps in it. */
  lean?: number;
}

/** One of the lights, put somewhere else for the time being. */
export interface Lit {
  at: THREE.Vector3;
  color: THREE.Color;
  power: number;
  reach: number;
}
/** What somewhere else would like the lights for, once the field is behind her. */
export interface Lent {
  fire: Lit;
  small: Lit;
  lamp: Lit & { to: THREE.Vector3 };
  /** How tall the first two of them look, lying in a puddle. */
  tall: readonly [number, number];
  flames: Tongue[];
  /** Whether anything in the field is near enough to be worth drawing. */
  field: boolean;
  /** Whether this is somewhere else altogether, with hills and a river of its own. */
  elsewhere?: boolean;
}

export function merge(list: readonly { b: Baked; p: Put }[]): Baked {
  let v = 0;
  let n = 0;
  for (const { b } of list) {
    v += b.position.length / 3;
    n += b.index.length;
  }
  const plain = list.every(({ b }) => b.color.length === 0);
  const out: Baked = {
    position: new Float32Array(v * 3),
    normal: new Float32Array(v * 3),
    color: new Float32Array(plain ? 0 : v * 3),
    surf: new Float32Array(plain ? 0 : v * 4),
    bake: new Float32Array(plain ? 0 : v * 2),
    skinIndex: new Uint8Array(0),
    skinWeight: new Float32Array(0),
    index: new Uint32Array(n),
  };
  const levels = Math.max(...list.map(({ b }) => b.less?.length ?? 0));
  const less = Array.from({ length: levels }, (_, k) => new Uint32Array(list.reduce((s, { b }) => s + (b.less?.[k] ?? b.less?.at(-1) ?? b.index).length, 0)));
  const from = less.map(() => 0);
  if (levels > 0) out.less = less;
  let at = 0;
  let ix = 0;
  const m = new THREE.Matrix4();
  const a = new THREE.Vector3();
  for (const { b, p } of list) {
    const s = p.size ?? 1;
    m.compose(new THREE.Vector3(p.x, p.y, p.z), new THREE.Quaternion().setFromEuler(new THREE.Euler(p.tilt ?? 0, p.yaw ?? 0, 0, 'YXZ')), new THREE.Vector3(s, s, s));
    if (p.lean) m.multiply(new THREE.Matrix4().set(1, 0, 0, 0, p.lean, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1));
    const count = b.position.length / 3;
    for (let i = 0; i < count; i++) {
      a.fromArray(b.position, i * 3).applyMatrix4(m).toArray(out.position, (at + i) * 3);
      a.fromArray(b.normal, i * 3).transformDirection(m).toArray(out.normal, (at + i) * 3);
    }
    if (!plain) {
      out.color.set(b.color, at * 3);
      out.surf.set(b.surf, at * 4);
      // Turned round, it has to be told which way its grain runs now.
      for (let i = 0; i < count; i++) {
        const w = wayOf(b.surf[i * 4] as number);
        if (w) out.surf[(at + i) * 4] = laid(Math.floor(b.surf[i * 4] as number), a.fromArray(w).transformDirection(m).toArray());
      }
      out.bake.set(b.bake, at * 2);
    }
    for (let i = 0; i < b.index.length; i++) out.index[ix + i] = (b.index[i] as number) + at;
    less.forEach((to, k) => {
      const l = b.less?.[k] ?? b.less?.at(-1) ?? b.index;
      const o = from[k] as number;
      for (let i = 0; i < l.length; i++) to[o + i] = (l[i] as number) + at;
      from[k] = o + l.length;
    });
    at += count;
    ix += b.index.length;
  }
  return out;
}

export const shadeMat = new THREE.MeshBasicMaterial({ color: 0 });

/** What is seen, and the plain thing that throws its shadow. */
/** A shadow has no use for detail. */
export const darker = (g: THREE.BufferGeometry): THREE.BufferGeometry => {
  const list = (g.userData.less as Uint32Array[] | undefined)?.[0];
  return list ? plainer(g, list) : g;
};

/** Where each of these is, and how big. */
export const spotsOf = (list: readonly Put[]): Spot[] => list.map((p) => ({ x: p.x, y: p.y, z: p.z, r: reachOf(p.made.skin) * (p.size ?? 1) }));

export function pair(skin: THREE.BufferGeometry, shade: THREE.BufferGeometry | null, mat: THREE.Material, spots: readonly Spot[] | null = null): THREE.Mesh {
  const m = new THREE.Mesh(skin, mat);
  m.receiveShadow = true;
  thinner.add(m, spots);
  if (shade) {
    const s = new THREE.Mesh(darker(shade), shadeMat);
    s.castShadow = true;
    s.layers.set(SHADE_LAYER);
    m.add(s);
  }
  return m;
}

/** Things sharing a slice of the field are drawn together, so whatever is behind the camera, or behind the fire, costs nothing. */
function slices(list: readonly Put[], n: number, mat: THREE.Material, shade = true): THREE.Mesh[] {
  const by = new Map<number, Put[]>();
  for (const p of list) {
    const k = Math.floor((Math.atan2(p.x, p.z) / (Math.PI * 2) + 1) * n) % n;
    by.set(k, [...(by.get(k) ?? []), p]);
  }
  return [...by.values()].map((l) => pair(geometryOf(merge(l.map((p) => ({ b: p.made.skin, p })))), shade ? geometryOf(merge(l.map((p) => ({ b: p.made.shade, p })))) : null, mat, spotsOf(l)));
}

export const CHAR = {
  declareFragment: 'uniform float uChar;',
  tint: /* glsl */ `{
  float burnt = smoothstep(0.0, 1.0, uChar * 1.7 - grain.height * 0.7);
  diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.012, 0.010, 0.009), burnt);
  float ember = smoothstep(0.35, 0.6, uChar) * (1.0 - smoothstep(0.75, 1.0, uChar));
  totalEmissiveRadiance += vec3(1.6, 0.32, 0.05) * ember * smoothstep(0.52, 0.72, grain.hollow);
}`,
};

interface Crow {
  home: THREE.Vector3;
  /** Whether home is on top of something. */
  perched: boolean;
  yaw: number;
  /** 0 roosting, 1 on the wing. */
  air: number;
  phase: number;
  pos: THREE.Vector3;
  heading: number;
  bank: number;
  delay: number;
}

const CROWS = 22;
const FIRE = 53;
const LAMP = 19;

export class FieldSet {
  readonly group = new THREE.Group();
  /** Everything that is only in the field, and not in the country round it. */
  readonly near = new THREE.Group();
  /** The bridge, as it is from the field. */
  readonly farBridge: THREE.Object3D;
  readonly wall: THREE.Mesh;
  readonly moon: THREE.DirectionalLight;
  readonly sky: THREE.HemisphereLight;
  readonly lane: Lane = makeLane();
  readonly fire: THREE.PointLight;
  readonly lamp: THREE.SpotLight;
  readonly brazierLight: THREE.PointLight;
  /** Light from whatever the hero is said to be. */
  readonly herLight: THREE.PointLight;
  readonly flames = new Flames(96);
  /** What everybody has trodden into the ground. */
  readonly tracks = new Tracks();
  /** Who is still up, in the next town. */
  readonly windows = new Windows();
  private readonly embers: THREE.Mesh<THREE.InstancedBufferGeometry, THREE.ShaderMaterial>;
  private readonly smoke: THREE.Mesh<THREE.InstancedBufferGeometry, THREE.ShaderMaterial>;
  private readonly hay: THREE.Mesh;
  private readonly hayChar = { value: 0 };
  private readonly stooks: THREE.Mesh;
  private readonly stookChar = { value: 0 };
  private readonly brazier: THREE.Object3D;
  private readonly lantern: THREE.Object3D;
  private readonly lampGlow: THREE.Mesh;
  /** How far the moths have got with the thorn: 0 not at all, 1 and it isn't there. */
  readonly thorn: { value: number };
  /** And with the scythes, and the house. */
  readonly scythes: { value: number };
  readonly house: { value: number };
  private readonly rack: THREE.SkinnedMesh;
  private readonly rackBones: THREE.Bone[];
  private readonly scatter: { v: THREE.Vector3; w: THREE.Vector3; on: boolean }[] = [];
  private readonly crowMesh: THREE.InstancedMesh;
  private readonly crowFlap: THREE.InstancedBufferAttribute;
  private readonly crows: Crow[] = [];
  private crowsUp = 0;
  private burnHay = 0;
  private burnStooks = 0;
  private fallBrazier = 0;
  private fallLantern = 0;
  private brazierOn = 1;
  private lanternOn = 1;
  private readonly bon: Tongue[];
  private readonly rackAt: THREE.Vector3;
  private readonly rackYaw: number;

  /** The valley: every hill of it, and what stands on them. */
  readonly wide = new THREE.Group();

  constructor(made: Record<ThingName, Made>) {
    const g = this.group;
    const near = this.near;
    g.add(near);
    const solids = solidsOfField();
    const find = (id: string): { x: number; z: number; yaw: number } => solids.find((s) => s.id === id) as { x: number; z: number; yaw: number };
    const put = (name: ThingName, x: number, z: number, yaw = 0, more: Partial<Put> = {}): Put => ({ made: made[name], x, y: ground(x, z), z, yaw, ...more });
    const wainAt = find('wain');
    const bale = find('bale');
    const wall = find('gable');
    const gateA = Math.atan2(PLACE.gate.x, PLACE.gate.z);
    const gateR = Math.hypot(PLACE.gate.x, PLACE.gate.z) + 0.55;
    const post = (side: number): { x: number; z: number } => ({ x: Math.sin(gateA) * gateR + Math.cos(gateA) * side, z: Math.cos(gateA) * gateR - Math.sin(gateA) * side });
    const p1 = post(1.45);
    const p2 = post(-1.45);

    const still: Put[] = [
      put('wain', wainAt.x, wainAt.z, wainAt.yaw),
      put('bale', bale.x, bale.z, bale.yaw),
      put('gatepost', p1.x, p1.z, gateA),
      put('gatepost', p2.x, p2.z, gateA + 2.4, { size: 0.94 }),
      // The gate stands open, out of the way of anyone in a hurry.
      put('gate', p1.x + Math.cos(gateA) * 0.18, p1.z - Math.sin(gateA) * 0.18, gateA - 0.5),
      put('scarecrow', PLACE.scarecrow.x, PLACE.scarecrow.z, yawTo(PLACE.scarecrow, PLACE.fire)),
      ...EDGES.map((e) => put(e.what, e.x, e.z, e.yaw, { y: ground(e.x, e.z) + e.up, size: e.size })),
    ];
    for (let i = 0; i < 26; i++) {
      const a = hash(i + 300) * 6.28;
      const d = 3 + hash(i + 340) * 15;
      const x = Math.sin(a) * d;
      const z = Math.cos(a) * d;
      still.push(put('stone', x, z, a * 5, { size: 0.35 + hash(i + 370) * 0.75, y: ground(x, z) - 0.03 }));
    }
    const base = paint({ key: 'still', loose: true });
    const tree = paint({ key: 'tree', whole: true });
    this.thorn = tree.userData.worn as { value: number };
    const brick = paint({ key: 'tree', whole: true });
    this.house = brick.userData.worn as { value: number };
    this.wall = slices([put('gable', wall.x, wall.z, wall.yaw)], 1, brick)[0] as THREE.Mesh;
    // The logs throw no shadow. They are in the middle of the light, not in front of it.
    near.add(this.wall, ...slices([put('logs', 0, 0, 0.7)], 1, base, false), ...slices(still, 8, base), ...slices([put('thorn', PLACE.thorn.x, PLACE.thorn.z, THORN_YAW)], 1, tree));

    const ringR = FIELD + 0.75;
    const walls: Put[] = [];
    const total = 35;
    for (let i = 0; i < total; i++) {
      const a = gateA + ((i + 0.5) / total) * Math.PI * 2;
      const da = Math.abs(Math.atan2(Math.sin(a - gateA), Math.cos(a - gateA)));
      if (da < 0.09) continue;
      const skew = da < 0.2 ? Math.sign(Math.atan2(Math.sin(a - gateA), Math.cos(a - gateA))) * 0.012 : 0;
      const x = Math.sin(a + skew) * ringR;
      const z = Math.cos(a + skew) * ringR;
      const kind = (['wall0', 'wall1', 'wall0', 'wall1', 'wall2'] as const)[Math.floor(hash(i + 90) * 5)] as ThingName;
      walls.push(put(kind, x, z, a + (hash(i) > 0.5 ? Math.PI : 0), { y: ground(x, z) - 0.06 }));
    }
    // Nobody sewing a picture of her in a hurry bothers with the wall, or the hills, or the real crows.
    const out = (list: THREE.Object3D[]): THREE.Object3D[] => {
      for (const o of list) o.layers.set(GOLD_LAYER);
      return list;
    };
    near.add(...out(slices(walls, 8, base)));

    // The country beyond.
    const far: Put[] = [];
    for (let i = 0; i < 150; i++) {
      const a = hash(i + 700) * Math.PI * 2;
      const d = 30 + hash(i + 900) ** 0.8 * 105;
      const x = Math.sin(a) * d;
      const z = Math.cos(a) * d;
      if (offRiver(x, z) < 13) continue;
      const cluster = hash(Math.floor(a * 7) + Math.floor(d / 24) * 13 + 5);
      if (cluster < 0.45) continue;
      const near = offWay(ROAD, x, z);
      if (near.d < (near.i < 30 ? 10 : 5) || HOUSES.some((h) => Math.hypot(h.x - x, h.z - z) < 5)) continue;
      far.push({ made: made[(['tree0', 'tree1', 'tree2'] as const)[Math.floor(hash(i + 60) * 3)] as ThingName], x, y: landY(x, z) - 0.1, z, yaw: a * 7, size: 0.85 + hash(i + 80) * 1.1 });
    }
    // A town down by the water. Its windows are the only warm thing for miles.
    // Nothing out there is ever in the way of anything.
    const beyond = paint({ key: 'far', solid: true });
    this.wide.add(...out(slices(far, 10, beyond, false)));
    // Somebody walks right past these.
    for (const p of POPLARS) this.wide.add(...out(slices([{ made: made.tree1, ...p }], 1, beyond, false)));
    this.farBridge = slices([{ made: made.bridge, ...BRIDGE }], 1, beyond, false)[0] as THREE.Object3D;
    this.wide.add(...out([this.farBridge]));

    const clear = (x: number, z: number): boolean => !solids.some((s) => (s.r > 0 ? Math.hypot(x - s.x, z - s.z) < s.r * (s.id === 'boughs' ? 0.4 : 1) + 0.12 : Math.hypot(x - s.x, z - s.z) < Math.min(s.hx, 1.2) + 0.2));
    this.wide.add(...makeLand(), this.lane.group, makeRiver(), ...out([this.windows.mesh, ...this.windows.houses]));
    g.add(this.wide, makeSky());
    near.add(...out(makeTufts(clear)));

    // Hay that can burn.
    this.hay = pair(geometryOf(made.hay.skin), geometryOf(made.hay.shade), paint({ ...CHAR, key: 'hay', loose: true, uniforms: { uChar: this.hayChar } }));
    this.hay.position.set(wainAt.x, ground(wainAt.x, wainAt.z), wainAt.z);
    this.hay.rotation.y = wainAt.yaw;
    near.add(this.hay);
    const st = [find('stook1'), find('stook2')].map((p, i) => put('stook', p.x, p.z, i * 1.3 + 0.2));
    this.stooks = pair(geometryOf(merge(st.map((p) => ({ b: p.made.skin, p })))), geometryOf(merge(st.map((p) => ({ b: p.made.shade, p })))), paint({ ...CHAR, key: 'hay', loose: true, uniforms: { uChar: this.stookChar } }));
    near.add(this.stooks);

    this.brazier = pair(geometryOf(made.brazier.skin), geometryOf(made.brazier.shade), base);
    this.brazier.position.set(PLACE.brazier.x, ground(PLACE.brazier.x, PLACE.brazier.z), PLACE.brazier.z);
    this.lantern = pair(geometryOf(made.lantern.skin), null, base);
    this.lantern.position.set(PLACE.lantern.x, ground(PLACE.lantern.x, PLACE.lantern.z), PLACE.lantern.z);
    this.lampGlow = new THREE.Mesh(new THREE.SphereGeometry(0.075, 16, 12), new THREE.MeshBasicMaterial({ color: new THREE.Color(9, 5.2, 1.9) }));
    this.lampGlow.position.y = 0.23;
    this.lampGlow.scale.y = 1.5;
    this.lantern.add(this.lampGlow);
    near.add(this.brazier, this.lantern);

    // Scythes, one bone each.
    const rack = find('scythes');
    this.rackAt = new THREE.Vector3(rack.x, ground(rack.x, rack.z), rack.z);
    this.rackYaw = rack.yaw;
    this.rackBones = Array.from({ length: 2 + SCYTHES }, () => new THREE.Bone());
    const rackMat = paint({ key: 'still', loose: true });
    this.scythes = rackMat.userData.worn as { value: number };
    this.rack = new THREE.SkinnedMesh(geometryOf(made.scythes.skin), rackMat);
    const root = new THREE.Group();
    root.position.copy(this.rackAt);
    root.rotation.y = this.rackYaw;
    root.add(...this.rackBones);
    near.add(root);
    root.updateMatrixWorld(true);
    const skeleton = new THREE.Skeleton(this.rackBones, this.rackBones.map(() => new THREE.Matrix4()));
    this.rack.bind(skeleton, new THREE.Matrix4());
    this.rack.frustumCulled = false;
    this.rack.receiveShadow = true;
    const rackShade = new THREE.SkinnedMesh(geometryOf(made.scythes.shade), shadeMat);
    rackShade.bind(skeleton, new THREE.Matrix4());
    rackShade.castShadow = true;
    rackShade.frustumCulled = false;
    rackShade.layers.set(SHADE_LAYER);
    near.add(this.rack, rackShade);
    for (let i = 0; i < 2 + SCYTHES; i++) this.scatter.push({ v: new THREE.Vector3(), w: new THREE.Vector3(), on: false });

    // Crows.
    const cg = geometryOf(made.crow.skin);
    const wing = new Float32Array(cg.getAttribute('position').count);
    const si = cg.getAttribute('skinIndex');
    const sw = cg.getAttribute('skinWeight');
    for (let i = 0; i < wing.length; i++) for (let k = 0; k < 4; k++) wing[i] = (wing[i] as number) + sw.getComponent(i, k) * (si.getComponent(i, k) === 1 ? -1 : si.getComponent(i, k) === 2 ? 1 : 0);
    cg.deleteAttribute('skinIndex');
    cg.deleteAttribute('skinWeight');
    cg.setAttribute('aWing', new THREE.BufferAttribute(wing, 1));
    this.crowFlap = new THREE.InstancedBufferAttribute(new Float32Array(CROWS * 2), 2);
    cg.setAttribute('aFlap', this.crowFlap);
    this.crowMesh = new THREE.InstancedMesh(
      cg,
      paint({
        key: 'crow',
        solid: true,
        declare: 'attribute float aWing; attribute vec2 aFlap;',
        sway: /* glsl */ `
{
  // x is the beat of the wing, y how far it is folded away.
  float w = abs(aWing);
  float s = sign(aWing);
  float a = aFlap.x * w;
  vec3 q = transformed;
  q.x = mix(q.x, s * (0.05 + (abs(q.x) - 0.05) * 0.24), aFlap.y * w);
  q.z = mix(q.z, q.z * 0.9 - 0.07 - (abs(transformed.x) - 0.05) * 0.42, aFlap.y * w);
  float x = abs(q.x) - 0.045;
  float tip = a * (1.0 + 0.8 * x);
  transformed = mix(transformed, vec3(s * (0.045 + x * cos(tip)), q.y + x * sin(tip), q.z), w);
}`,
      }),
      CROWS,
    );
    this.crowMesh.frustumCulled = false;
    this.crowMesh.castShadow = false;
    near.add(...out([this.crowMesh]));
    this.roost();

    // Lights.
    this.moon = new THREE.DirectionalLight('#93abea', 1.35);
    const el = 25 * DEG;
    this.moon.position.set(Math.sin(MOON.az) * Math.cos(el) * 60, Math.sin(el) * 60, Math.cos(MOON.az) * Math.cos(el) * 60);
    this.shadows(this.moon, 2048, 0.0012, 0.07);
    const c = this.moon.shadow.camera;
    c.left = c.bottom = -22;
    c.right = c.top = 22;
    c.near = 22;
    c.far = 100;
    this.fire = new THREE.PointLight('#ff9d58', FIRE, 44, 1.6);
    this.fire.position.set(0, 1.55, 0);
    this.shadows(this.fire, 1024, 0.012, 0.14);
    this.fire.shadow.camera.near = 0.5;
    this.lamp = new THREE.SpotLight('#ffbe74', LAMP, 17, 1.0, 0.6, 1.15);
    this.lamp.position.set(PLACE.lantern.x, ground(PLACE.lantern.x, PLACE.lantern.z) + 0.3, PLACE.lantern.z);
    this.lamp.target.position.set(PLACE.gable.x, 1.75, PLACE.gable.z);
    this.shadows(this.lamp, 1024, 0.003, 0.06);
    this.lamp.shadow.camera.near = 0.25;
    this.brazierLight = new THREE.PointLight('#ff9d58', 9, 13, 1.6);
    this.brazierLight.position.set(PLACE.brazier.x, 1.4, PLACE.brazier.z);
    this.herLight = new THREE.PointLight('#ff9040', 0, 16, 1.5);
    g.add(this.moon, this.moon.target, this.fire, this.lamp, this.lamp.target, this.brazierLight, this.herLight);
    this.sky = new THREE.HemisphereLight('#4c5f9e', '#33241a', 0.62);
    g.add(this.sky);

    night.uMoonDir.value.copy(MOON_DIR);
    this.bon = bonfire();
    const bed = coals(1.35);
    bed.position.y = ground(0, 0) + 0.035;
    near.add(bed);
    g.add(this.flames.mesh, this.flames.solid);
    this.embers = motes({ count: 110, life: 3.4, rise: 1.7, spread: 0.6, size: 0.02, color: new THREE.Color(5.5, 1.5, 0.22) }, new THREE.Vector3(0, 1.3, 0));
    this.smoke = motes({ count: 30, life: 6.5, rise: 1.2, spread: 0.35, size: 1.0, color: new THREE.Color('#252738'), smoke: true }, new THREE.Vector3(0, 2.5, 0));
    near.add(...out([this.embers, this.smoke]));
  }

  /**
   * What time it is, and what everybody is standing in front of: the middle of whatever needs a shadow. A picture
   * that somebody has arranged only needs what is in it, and can have that twice as sharp.
   */
  hour(day: number, x = 0, z = 0, half = 22, y = 0): void {
    const d = daybreak(day);
    this.moon.color.copy(d.color);
    this.moon.intensity = d.power;
    this.sky.color.copy(d.above);
    this.sky.groundColor.copy(d.below);
    this.sky.intensity = d.fill;
    // It moves a dot at a time, or the edges of all the shadows crawl.
    const dot = (2 * half) / 2048;
    const c = this.moon.shadow.camera;
    if (c.right !== half) {
      c.left = c.bottom = -half;
      c.right = c.top = half;
      c.updateProjectionMatrix();
      this.moon.shadow.needsUpdate = true;
    }
    const side = this.spot.set(d.dir.z, 0, -d.dir.x).normalize();
    const [a, b] = [x * side.x + z * side.z, x * side.z - z * side.x];
    const [sa, sb] = [Math.round(a / dot) * dot, Math.round(b / dot) * dot];
    this.moon.target.position.set(sa * side.x + sb * side.z, y, sa * side.z - sb * side.x);
    this.moon.position.copy(this.moon.target.position).addScaledVector(d.dir, 60);
    this.moon.target.updateMatrixWorld();
  }
  private readonly spot = new THREE.Vector3();

  private shadows(l: THREE.DirectionalLight | THREE.PointLight | THREE.SpotLight, size: number, bias: number, normalBias: number): void {
    l.castShadow = true;
    l.shadow.mapSize.set(size, size);
    l.shadow.bias = -bias;
    l.shadow.normalBias = normalBias;
    l.shadow.radius = 2.2;
    l.shadow.camera.layers.set(SHADE_LAYER);
    l.shadow.autoUpdate = false;
    this.shades.push({ l, at: -9 });
  }

  /** The fire's shadows are drawn one time and the moon's the next. Nobody can tell, and it is half the work. */
  private readonly shades: { l: THREE.DirectionalLight | THREE.PointLight | THREE.SpotLight; at: number }[] = [];
  private turn = 0;
  private readonly stood = new THREE.Vector3();
  shade(now: number, still = false, day = 0): void {
    this.turn++;
    for (const s of this.shades) {
      const mine = s.l === this.fire ? 0 : 1;
      // With the sun up nobody can see what a lamp does to a wall, so it needn't be asked more than once in a while, or when it is somebody else's lamp.
      if (mine === 0 && Math.abs(day) > 0.8 && now >= s.at && now - s.at < 1.5 && this.stood.distanceToSquared(this.fire.position) < 0.04) continue;
      // While nothing out there is moving, and there is a cloth hung up in front of it, once in a while will do.
      if (still ? (this.turn + mine * 15) % 30 !== 0 : this.turn % 2 !== mine && Math.abs(now - s.at) < 0.08) continue;
      s.at = now;
      if (mine === 0) this.stood.copy(this.fire.position);
      s.l.shadow.needsUpdate = true;
    }
  }

  private roost(): void {
    const s = PLACE.scarecrow;
    const yaw = yawTo(s, PLACE.fire);
    const f = forward(yaw);
    const y0 = ground(s.x, s.z);
    const spots: [number, number, number][] = [];
    // Along both arms, on the hat, on the sheaves and on the ground.
    for (const a of [-0.86, -0.62, -0.38, 0.36, 0.55, 0.78, 0.95]) spots.push([s.x + Math.cos(yaw) * a, y0 + 1.68 + a * 0.02, s.z - Math.sin(yaw) * a]);
    spots.push([s.x + 0.04, y0 + 2.46, s.z]);
    for (const p of [
      { x: 1.2, z: 14.1 },
      { x: 5.6, z: 14 },
    ])
      for (let i = 0; i < 3; i++) spots.push([p.x + (i - 1) * 0.24, ground(p.x, p.z) + 1.4 + hash(i + p.x) * 0.08, p.z + (hash(i + 4) - 0.5) * 0.3]);
    while (spots.length < CROWS) {
      const i = spots.length;
      const x = s.x + (hash(i + 21) - 0.5) * 5.4 - f.x * 0.2;
      const z = s.z + (hash(i + 25) - 0.62) * 2.6;
      spots.push([x, ground(x, z) + 0.13, z]);
    }
    spots.forEach(([x, y, z], i) => {
      const home = new THREE.Vector3(x, y, z);
      this.crows.push({ home, perched: y - ground(x, z) > 0.5, yaw: hash(i + 2) * 6.28, air: 0, phase: hash(i + 8) * 6.28, pos: home.clone(), heading: hash(i + 2) * 6.28, bank: 0, delay: 0 });
    });
  }

  /** Everything back where it stood before anybody touched it. */
  again(): void {
    this.burnHay = this.burnStooks = this.crowsUp = 0;
    this.hayChar.value = this.stookChar.value = 0;
    this.hay.scale.set(1, 1, 1);
    this.fallBrazier = this.fallLantern = 0;
    this.brazierOn = this.lanternOn = 1;
    this.scatter.forEach((s, i) => {
      s.on = false;
      const b = this.rackBones[i] as THREE.Bone;
      b.position.set(0, 0, 0);
      b.quaternion.identity();
    });
    for (const c of this.crows) {
      c.air = c.bank = c.delay = 0;
      c.pos.copy(c.home);
      c.heading = c.yaw;
    }
    this.windows.again();
  }

  /** Takes these out of the picture, whole, and puts back whatever was taken out before. */
  without(world: World, ids: readonly string[]): void {
    night.uGone.value.forEach((v, i) => {
      const s = world.solids.find((q) => q.id === ids[i]);
      // A scarecrow is a good deal wider than the post it is on.
      if (s) v.set(s.x, s.z, s.id === 'scarecrow' ? 1.75 : (s.r || Math.hypot(s.hx, s.hz)) + 0.5, 1);
      else v.set(0, 0, 0, 0);
    });
    this.rack.visible = !ids.includes('scythes');
  }

  /** Something happened. */
  on(e: SimEvent): void {
    if (e.type === 'crows' || e.type === 'beaten') {
      this.crowsUp = 1;
      for (const c of this.crows) c.delay = hash(c.phase * 100) * 0.16;
    } else if (e.type === 'heard') this.windows.hear();
    else if (e.type === 'unheard') this.windows.giveUp();
    else if (e.type === 'burn') {
      if (e.prop === 'wain') this.burnHay = 0.001;
      else this.burnStooks = 0.001;
    } else if (e.type === 'break' && e.solid === 'scythes') {
      this.scatter.forEach((s, i) => {
        s.on = true;
        s.v.set((hash(i + 3) - 0.5) * 7, 3 + hash(i + 5) * 3.6, (hash(i + 7) - 0.5) * 7);
        s.w.set((hash(i + 9) - 0.5) * 9, (hash(i + 11) - 0.5) * 9, (hash(i + 13) - 0.5) * 9);
      });
    }
  }

  update(world: World, dt: number, eye: THREE.Vector3, lent: Lent | null = null): void {
    const t = night.uTime.value;
    this.lane.look(eye);
    this.near.visible = lent?.field ?? true;
    this.wide.visible = !lent?.elsewhere;
    const flick = 1 + 0.11 * Math.sin(t * 9.1) + 0.08 * Math.sin(t * 15.7 + 1) + 0.06 * Math.sin(t * 27.3 + 2);
    this.fire.intensity = FIRE * flick;
    this.fire.position.set(Math.sin(t * 7.3) * 0.09, 1.55 + Math.sin(t * 11) * 0.06, Math.cos(t * 6.1) * 0.09);
    night.uFire.value.set(0, 1.4, 0, flick);
    const w = world.wind;
    const gust = 0.35 + w.strength * 1.5;
    night.uWind.value.lerp(new THREE.Vector3(w.x * gust, 0, w.z * gust), 1 - Math.exp(-dt * 4));

    const list: Tongue[] = [...this.bon];
    const prop = (id: string): boolean => world.props.find((p) => p.id === id)?.on ?? false;

    // Brazier: goes over, spits, and goes out.
    const bUp = prop('brazier');
    this.fallBrazier = Math.max(0, Math.min(1, this.fallBrazier + (bUp ? -dt * 2 : dt * 3.4)));
    this.brazierOn = Math.max(0, Math.min(1, this.brazierOn + (bUp ? dt * 1.6 : -dt * 1.1)));
    const bf = this.fallBrazier;
    this.brazier.rotation.set(0, 0.6, (bf * bf * (3 - 2 * bf) + Math.sin(Math.min(1, bf) * Math.PI * 3) * 0.05 * (1 - bf)) * 1.38);
    this.brazier.position.y = ground(PLACE.brazier.x, PLACE.brazier.z) + bf * 0.24;
    if (this.brazierOn > 0.02) {
      const k = this.brazierOn;
      const px = PLACE.brazier.x - bf * 0.72;
      const pz = PLACE.brazier.z + bf * 0.45;
      for (const f of pile(px, lerp(0.74, 0.02, bf) + ground(px, pz), pz, lerp(0.27, 0.5, bf), 1.15 * k, 6, 5)) list.push(f);
    }
    this.brazierLight.position.set(PLACE.brazier.x, 1.4, PLACE.brazier.z);
    this.brazierLight.intensity = 9 * flick * this.brazierOn;
    night.uSmallFire.value.set(PLACE.brazier.x, 1, PLACE.brazier.z, 0.9 * flick * this.brazierOn);

    const lUp = prop('lantern');
    this.fallLantern = Math.max(0, Math.min(1, this.fallLantern + (lUp ? -dt * 2.5 : dt * 4)));
    this.lanternOn = Math.max(0, Math.min(1, this.lanternOn + (lUp ? dt * 2 : -dt * 3)));
    this.lantern.rotation.z = smooth(this.fallLantern) * 1.5;
    this.lamp.intensity = LAMP * this.lanternOn * (1 + 0.05 * Math.sin(t * 13) + 0.04 * Math.sin(t * 21));
    (this.lampGlow.material as THREE.MeshBasicMaterial).color.setRGB(9, 5.2, 1.9).multiplyScalar(0.02 + this.lanternOn);

    // Hay and sheaves.
    if (this.burnHay > 0) {
      this.burnHay = Math.min(1, this.burnHay + (dt * world.pace) / 6.5);
      const b = this.burnHay;
      this.hayChar.value = smooth(b * 1.5);
      this.hay.scale.set(1 - 0.12 * b, 1 - 0.42 * smooth((b - 0.35) / 0.65), 1 - 0.18 * b);
      const s = Math.sin(b * Math.PI) ** 0.5;
      const yaw = this.hay.rotation.y;
      if (b < 1)
        for (let i = 0; i < 15; i++) {
          const lx = (hash(i + 401) - 0.5) * 3.9;
          const lz = (hash(i + 431) - 0.5) * 1.8;
          const on = smooth((b * 6 - hash(i + 461) * 1.4) / 0.6);
          const h = (1.1 + hash(i + 71) * 1.3) * s * on;
          if (h > 0.08) list.push({ x: this.hay.position.x + Math.cos(yaw) * lx + Math.sin(yaw) * lz, y: this.hay.position.y + 1.62 * this.hay.scale.y, z: this.hay.position.z - Math.sin(yaw) * lx + Math.cos(yaw) * lz, w: h * 0.42, h, heat: 0.9, seed: hash(i + 91) });
        }
    }
    if (this.burnStooks > 0) {
      this.burnStooks = Math.min(1, this.burnStooks + (dt * world.pace) / 6.5);
      const b = this.burnStooks;
      this.stookChar.value = smooth(b * 1.5);
      const s = Math.sin(b * Math.PI) ** 0.5;
      if (b < 1)
        for (const p of [
          { x: 1.2, z: 14.1 },
          { x: 5.6, z: 14 },
        ])
          for (const f of pile(p.x, ground(p.x, p.z) + 0.3, p.z, 0.45, 2 * s, 6, p.x)) if (f.h > 0.1) list.push(f);
    }
    if (lent) this.lend(lent, list);
    else this.home();
    this.lit = lent && !lent.field ? lent.flames : list;
    this.flames.set(this.lit, eye);
    this.windows.update(dt);
    if (lent && !lent.field) return;

    // Loose scythes fall where they like.
    const m = new THREE.Quaternion();
    this.scatter.forEach((s, i) => {
      if (!s.on) return;
      const b = this.rackBones[i] as THREE.Bone;
      s.v.y -= 13 * dt;
      b.position.addScaledVector(s.v, dt);
      m.setFromEuler(new THREE.Euler(s.w.x * dt, s.w.y * dt, s.w.z * dt));
      b.quaternion.premultiply(m);
      // Lying down means the shaft is level and a hand's breadth off the ground.
      const up = new THREE.Vector3(0, 1, 0).applyQuaternion(b.quaternion);
      const low = b.position.y + Math.min(0, up.y * 1.9);
      if (low < 0.02 - Math.abs(up.y) * 0.1 && s.v.y < 0) {
        s.v.multiplyScalar(0.35);
        s.v.y = Math.abs(s.v.y) * 0.4;
        s.w.multiplyScalar(0.45);
        b.position.y += 0.02 - low;
        const flat = new THREE.Quaternion().setFromUnitVectors(up, new THREE.Vector3(up.x, 0, up.z).normalize());
        b.quaternion.premultiply(new THREE.Quaternion().slerp(flat, 0.45));
        if (Math.abs(up.y) < 0.06 && Math.abs(s.v.y) < 0.6) s.on = false;
      }
    });

    this.flock(world, dt, t, eye);
  }

  /** The same three lights, somewhere else. */
  private lend(o: Lent, list: Tongue[]): void {
    const put = (l: THREE.PointLight | THREE.SpotLight, x: Lit): void => {
      l.position.copy(x.at);
      l.color.copy(x.color);
      l.intensity = x.power;
      l.distance = x.reach;
    };
    if (o.field) list.push(...o.flames);
    put(this.fire, o.fire);
    put(this.brazierLight, o.small);
    put(this.lamp, o.lamp);
    this.lamp.target.position.copy(o.lamp.to);
    this.lamp.target.updateMatrixWorld();
    night.uFire.value.set(o.fire.at.x, o.fire.at.y, o.fire.at.z, o.fire.power / FIRE);
    night.uSmallFire.value.set(o.small.at.x, o.small.at.y, o.small.at.z, o.small.power / 10);
    night.uTall.value.set(o.tall[0], o.tall[1]);
    this.away = true;
  }
  private away = false;
  private home(): void {
    if (!this.away) return;
    this.away = false;
    this.fire.color.set('#ff9d58');
    this.fire.distance = 44;
    this.brazierLight.color.set('#ff9d58');
    this.brazierLight.distance = 13;
    this.lamp.color.set('#ffbe74');
    this.lamp.distance = 17;
    this.lamp.position.set(PLACE.lantern.x, ground(PLACE.lantern.x, PLACE.lantern.z) + 0.3, PLACE.lantern.z);
    this.lamp.target.position.set(PLACE.gable.x, 1.75, PLACE.gable.z);
    this.lamp.target.updateMatrixWorld();
    night.uTall.value.set(3, 2.14);
  }

  /** Every flame there is, just now. */
  private lit: Tongue[] = [];

  /** The same instant, for somebody who is standing somewhere else. */
  face(eye: THREE.Vector3): void {
    this.lane.look(eye);
    this.flames.set(this.lit, eye);
    this.crowsFrom(eye, night.uTime.value);
  }

  /** Where the other one is looking from, when there are two of them. */
  also: THREE.Vector3 | null = null;

  /** Crows give a camera a wide berth, and keep out of its way to her. */
  private part(p: THREE.Vector3, eye: THREE.Vector3, her: { x: number; y: number; z: number }, dt: number): void {
    const to = new THREE.Vector3(her.x - eye.x, her.y + 1.1 - eye.y, her.z - eye.z);
    const len = Math.max(0.5, to.length());
    to.divideScalar(len);
    const off = p.clone().sub(eye);
    const along = off.dot(to);
    if (along < -4 || along > len + 0.4) return;
    off.addScaledVector(to, -along);
    // Four metres clear at the camera's end, hardly more than an arm's length at hers.
    const berth = 4.2 - 3 * Math.min(1, Math.max(0, along) / len);
    const d = off.length();
    if (d >= berth) return;
    if (d < 0.05) off.set(0, 1, 0);
    off.normalize();
    // Up is always a good idea if you can fly.
    off.y += 0.45;
    p.addScaledVector(off.normalize(), Math.min((berth - d) * 9, 19) * dt);
  }

  private flock(world: World, dt: number, t: number, eye: THREE.Vector3): void {
    const [her, his] = [world.heroes[0]?.pos, this.also && world.heroes[1]?.pos];
    const keepOff = (p: THREE.Vector3): void => {
      if (her) this.part(p, eye, her, dt);
      if (his && this.also) this.part(p, this.also, his, dt);
    };
    const roosting = world.props.find((p) => p.id === 'crows');
    const back = roosting ? roosting.back : 0;
    // They go up at once and come down in their own time; and not at all while somebody is being let go.
    const done = world.phase === 'word' || world.phase === 'after' || world.phase === 'over';
    const up = this.crowsUp > 0 && (done || back > 1.2 || this.crowsUp < 0.25);
    if (this.crowsUp > 0) this.crowsUp = up ? Math.min(1, this.crowsUp) : 0;
    const s = PLACE.scarecrow;
    const want = new THREE.Vector3();
    this.crows.forEach((c, i) => {
      if (c.delay > 0) c.delay -= dt;
      const rise = up && c.delay <= 0;
      const before = c.pos.clone();
      if (rise) {
        c.air = Math.min(1, c.air + dt * 3);
        const a = c.phase + t * (1.1 + hash(i) * 0.6) * (i % 2 ? 1 : -1);
        const r = 3.2 + hash(i + 40) * 4.2 + (done ? 5 : 0);
        want.set(s.x * 0.86 + Math.sin(a) * r, 4.2 + hash(i + 50) * 3.4 + Math.sin(t * 1.3 + i) * 0.5 + (done ? 5 : 0), s.z * 0.86 + Math.cos(a) * r);
        const gap = want.sub(c.pos);
        const speed = Math.min(8.5, gap.length() * 1.8) * (0.3 + 0.7 * c.air);
        c.pos.addScaledVector(gap.normalize(), Math.min(speed * dt, 0.6));
        keepOff(c.pos);
      } else if (c.air > 0) {
        const gap = want.copy(c.home).sub(c.pos);
        const d = gap.length();
        if (d < 0.06) {
          c.pos.copy(c.home);
          c.air = Math.max(0, c.air - dt * 4);
        } else {
          c.pos.addScaledVector(gap.normalize(), Math.min(d, Math.max(0.5, Math.min(6.5, d * 1.7)) * dt));
          if (d < 0.8) c.air = Math.max(0.25, c.air - dt * 0.9);
          else keepOff(c.pos);
        }
      }
      const v = c.pos.clone().sub(before);
      if (v.lengthSq() > 1e-6) {
        const h = Math.atan2(v.x, v.z);
        const dh = Math.atan2(Math.sin(h - c.heading), Math.cos(h - c.heading));
        c.heading += dh * Math.min(1, dt * 7);
        c.bank += (Math.max(-0.8, Math.min(0.8, -dh * 1.6)) - c.bank) * Math.min(1, dt * 4);
      } else {
        c.bank *= 1 - Math.min(1, dt * 5);
        // A look round, a shuffle.
        if (hash(Math.floor(t * 0.7 + c.phase) + i * 31) > 0.72) c.heading += Math.sin(t * 5 + c.phase) * dt * 1.4;
      }
    });
    this.crowsFrom(eye, t);
  }

  /** Puts them all where they are, for whoever is looking from here. */
  crowsFrom(eye: THREE.Vector3, t: number): void {
    const m = new THREE.Matrix4();
    const q = new THREE.Quaternion();
    const e = new THREE.Euler(0, 0, 0, 'YXZ');
    const one = new THREE.Vector3(1.25, 1.25, 1.25);
    const want = new THREE.Vector3();
    let least = 99;
    this.crows.forEach((c, i) => {
      least = Math.min(least, c.pos.distanceTo(eye));
      const hop = c.air === 0 ? Math.max(0, Math.sin(t * 1.9 + c.phase * 3) - 0.93) * 0.4 : 0;
      e.set(c.air > 0 ? -0.15 : -0.28 + Math.sin(t * 2 + c.phase) * 0.06, c.heading, c.bank);
      // None of them right across the front of the picture.
      let near = smooth((c.pos.distanceTo(eye) - 1.7) / 1.9);
      // And none sitting on a scarecrow that isn't there.
      if (c.air === 0 && c.perched) for (const g of night.uGone.value) if (g.z > 0 && Math.hypot(c.pos.x - g.x, c.pos.z - g.y) < g.z) near *= 1 - g.w;
      m.compose(want.copy(c.pos).setY(c.pos.y + hop), q.setFromEuler(e), one.setScalar(1.25 * near));
      this.crowMesh.setMatrixAt(i, m);
      this.crowFlap.setXY(i, c.air > 0 ? Math.sin(t * (17 + hash(i) * 5) + c.phase) * (0.35 + 0.55 * c.air) + 0.1 : 0, 1 - Math.min(1, c.air * 1.6));
    });
    this.crowMesh.instanceMatrix.needsUpdate = true;
    this.crowFlap.needsUpdate = true;
    // There are twenty-two of them, and none of them ever keeps still for anybody to look at.
    thinner.flock(this.crowMesh, least * 1.6);
  }
}

export const allThings = THINGS;
void BONES;
