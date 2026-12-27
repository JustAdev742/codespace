// The first thing there is: two hands, and wet clay, and somebody across the wheel who is humming. This is all of it
// that anybody can see. What happens is decided in `sim/clay.ts`.

import * as THREE from 'three';
import type { Input } from '../input/input.ts';
import type { Pose } from '../render/body.ts';
import { SoulActor } from '../render/souls.ts';
import { BAND, WetBell, kept, reached, ringAt, ringUp, stamp } from '../render/clay.ts';
import { Flames } from '../render/fire.ts';
import { Hands, between, grip, type Grip } from '../render/hands.ts';
import { HIDE_SCALE, lapGeometry, lapShade, tucked } from '../render/lap.ts';
import { night, paint } from '../render/paint.ts';
import { dots } from '../render/pocket.ts';
import type { Print } from '../render/post.ts';
import { GOLD_LAYER, SHADE_LAYER } from '../render/set.ts';
import { LANTERN, PIT, RACK, SHANK, STAMP, STOOL, WHEEL, WICK } from '../sculpt/bench.ts';
import type { Job, Made, Puppet } from '../sculpt/jobs.ts';
import { BONE } from '../sculpt/rig.ts';
import { BENCH, type ThingName } from '../sculpt/things.ts';
import { isPuppet, sculptAll } from '../sculpt/workshop.ts';
import { geometryOf, spend } from '../render/freight.ts';
import { COLUMNS, NOTHING, RACKED, ROWS, WHEN, blink, lifted, lump, smarts, stepClay, type Age, type Clay, type Growing, type Touch } from '../sim/clay.ts';
import { idOf, makeSoul } from '../sim/souls.ts';
import type { World } from '../sim/types.ts';
import { clamp, lerp, smooth } from '../sim/vec.ts';
import { page } from '../ui/page.ts';
import { still } from './still.ts';

const V3 = THREE.Vector3;
const STEP = 1 / 60;

export interface ClayCast {
  hands: Made;
  things: Partial<Record<ThingName, Made>>;
  marl: Puppet;
}
export async function makeClay(done: (n: number, of: number) => void, most = 6): Promise<ClayCast> {
  const jobs: Job[] = [{ kind: 'hands' }, { kind: 'soul', key: 'marl' }, ...BENCH.map((name): Job => ({ kind: 'thing', name }))];
  const all = await sculptAll(jobs, done, most);
  const marl = all[1] as Made | Puppet;
  if (!isPuppet(marl)) throw new Error('Marl came out wrong');
  return { hands: all[0] as Made, marl, things: Object.fromEntries(BENCH.map((n, i) => [n, all[i + 2] as Made])) };
}

/** A place to look from, what at, and how much of it. */
interface View {
  eye: THREE.Vector3;
  look: THREE.Vector3;
  fov: number;
  /** How far off the thing is that wants to be sharp, and how much of what is in front of it isn't. */
  focus: number;
}
const view = (e: [number, number, number], l: [number, number, number], fov: number): View => ({ eye: new V3(...e), look: new V3(...l), fov, focus: new V3(...e).distanceTo(new V3(...l)) });

const OUT = new V3(Math.sin(RACK.yaw), 0, Math.cos(RACK.yaw));
const ALONG = new V3(Math.cos(RACK.yaw), 0, -Math.sin(RACK.yaw));
const WALL = new V3(RACK.x, RACK.y, RACK.z);
/** A finger never lies quite still. Any further than this, and it is on its way somewhere. */
const SLIDES = 10;
/** Everything on the rack, edge to edge. */
const HIGH = STAMP.down * ROWS;
const WIDE = STAMP.across * COLUMNS;

const at = view([0, 1.27, 0.82], [0.0, 0.87, -0.12], 53);
const her = view([0.0, 1.21, 0.76], [0.08, 1.07, -0.8], 44);
/** How big anybody is at that age, what there is to be seen from there, and what there is to be seen of Marl having a look. */
const SMALL: readonly { size: number; at: View; her: View }[] = [
  { size: 0.6, at: view([0.01, 0.95, 0.64], [0.03, 0.69, -0.3], 59), her: view([0.0, 0.95, 0.68], [0.05, 0.86, -0.6], 54) },
  { size: 0.8, at: view([0, 1.13, 0.76], [0.02, 0.78, -0.22], 57), her: view([0.0, 1.12, 0.78], [0.05, 0.93, -0.6], 52) },
];
/** What day it was. There is a window behind you somewhere, and it was a different sort of a day each time. */
const DAYS: readonly { color: string; power: number; from: [number, number, number] }[] = [
  { color: '#ffd9a0', power: 1.5, from: [-2.2, 2.7, 3.2] },
  { color: '#a9bfe0', power: 1.05, from: [2.4, 3.6, 2.6] },
  { color: '#8fa6e0', power: 0.1, from: [3, 4, 3] },
];
/** Where they have been ever since. Nobody has thrown them out, and nobody has said why not. */
const PLANK: readonly [number, number, number][] = [[-0.71, 0.432, -0.13], [-0.7, 0.432, 0.17]];
const lean = view([0.02, 1.09, 0.62], [0, 0.735, 0.17], 45);
const near = view([0.045, 0.95, 0.6], [0, 0.738, 0.2], 27);
/** Some way back, where she said to stand; and then nearer than that. */
const back = view([0.5, 0.86, 1.28], [-0.05, 0.98, -0.12], 44);
const glow = view([0.2, 0.92, 1.16], [0.02, 0.985, 0], 42);

/** When it starts to go in, when it stops, and where she stands to do it. */
const POURS = 2.2;
const STOPS = 8.4;
const STANDS = { x: 0.08, z: -1.0 } as const;
/** How far over the ladle goes. */
const TIPPED = 0.66;
/** How hot anything is that lights itself. */
const MOLTEN: readonly [number, number, number] = [5.2, 1.75, 0.3];
const SPARKS = 22;

export class ClayRoom {
  /** All of it; or only the wheel and the rack of it, for standing somewhere else. */
  readonly scene: THREE.Object3D;
  private readonly outside: boolean;
  readonly cam = new THREE.PerspectiveCamera(56, 1.78, 0.05, 40);
  readonly clay: Clay;
  private age: Age;
  /** How well the lamp has taken, from 0 to 1. */
  lit = 0;
  /** Nobody has lit anything yet, and nobody is doing anything until they do. */
  waiting = false;
  /** How long it is since she told you to stand back, if she has. */
  pouring: number | null = null;
  readonly stats = { calls: 0, triangles: 0 };
  private readonly bell = new WetBell(SHADE_LAYER);
  private readonly hands: Hands;
  private readonly wheel = new THREE.Group();
  private readonly table = new THREE.Group();
  private readonly spare = new THREE.Group();
  private readonly pit = new THREE.Group();
  /** The ladle, which rolls over; what is in it, which doesn't; and what comes out. */
  private readonly ladle = new THREE.Group();
  private readonly bowl = new THREE.Group();
  private readonly melt: THREE.Mesh<THREE.BufferGeometry, THREE.MeshBasicMaterial>;
  private readonly stream: THREE.Mesh<THREE.BufferGeometry, THREE.MeshBasicMaterial>;
  private readonly sparks = new THREE.InstancedMesh(new THREE.OctahedronGeometry(1, 0), new THREE.MeshBasicMaterial({ color: new THREE.Color(7, 2.6, 0.5) }), SPARKS);
  private readonly marl: SoulActor;
  /** What she has got on over her knees: the same leather that she stands up in, laid out by hand. One, for as long as she is sitting down. */
  private lap: THREE.Mesh | null = null;
  private readonly sat = { value: 0 };
  private readonly inside = { value: new V3() };
  private readonly hips = new THREE.Matrix4();
  private readonly tuck = new Map<THREE.BufferGeometry, THREE.BufferGeometry>();
  private readonly soul = makeSoul('marl', { x: STOOL.x, z: STOOL.z, yaw: 0, seat: STOOL.seat }, 'sit');
  private readonly rack = new THREE.Group();
  private readonly stamps: THREE.Object3D[] = [];
  /** Hers, from before. */
  private readonly old: THREE.Object3D[] = [];
  /** What is between the lamp and the wall whenever one of them comes out of it. */
  private readonly gap = new THREE.Mesh(new THREE.BoxGeometry(STAMP.wide, STAMP.high, STAMP.deep), new THREE.MeshBasicMaterial());
  private readonly out = new Float32Array(ROWS * COLUMNS);
  private readonly fire = new THREE.PointLight('#ff8a42', 9, 44, 1.6);
  private readonly lamp = new THREE.SpotLight('#ffc27a', 0, 17, 1.0, 0.6, 1.15);
  private readonly fill = new THREE.PointLight('#ffb070', 0, 13, 1.6);
  private readonly rim = new THREE.PointLight('#7c98e6', 5, 16, 1.5);
  private readonly dusk = new THREE.DirectionalLight('#8fa6e0', 0.1);
  private readonly sky = new THREE.HemisphereLight('#4c5f9e', '#33241a', 0.42);
  private readonly flame = new Flames(2, 0.2);
  private t = 0;
  private due = 0;
  private spin = 0.7;
  private turning = 2.8;
  /** How well each hand has hold of what it is meant to have hold of. */
  private touching = 0;
  private brought = 0;
  private readonly now: [Grip, Grip] = [grip(), grip()];
  private readonly eye = at.eye.clone();
  private readonly look = at.look.clone();
  private readonly eyeV = new V3();
  private readonly lookV = new V3();
  private fov = at.fov;
  private focus = at.focus;
  private pan = new THREE.Vector2();
  private readonly nowhere: World;

  /**
   * `outside` is with no room round it, and nobody in it: whoever is asking has brought themselves. `grows` is for
   * somebody there has been one of before.
   */
  constructor(made: ClayCast, outside = false, grows: Growing | null = null) {
    this.outside = outside;
    this.clay = lump(grows);
    this.age = this.clay.age;
    const scene = (this.scene = outside ? new THREE.Group() : Object.assign(new THREE.Scene(), { background: new THREE.Color('#0a090c') }));
    const plain = paint({ solid: true, kept: true });
    const dark = new THREE.MeshBasicMaterial();
    const put = (name: ThingName, into: THREE.Object3D): void => {
      const m = made.things[name] as Made;
      const seen = new THREE.Mesh(geometryOf(m.skin), plain);
      seen.receiveShadow = true;
      into.add(seen);
      if (m.shade.position.length === 0) return;
      const cast = new THREE.Mesh(geometryOf(m.shade), dark);
      cast.castShadow = true;
      cast.layers.set(SHADE_LAYER);
      into.add(cast);
    };
    if (!outside) {
      put('clayroom', scene);
      put('clayleft', this.spare);
    }
    put('claywheel', this.table);
    put('clayrack', this.rack);
    put('claypit', this.pit);
    put('clayladle', this.bowl);
    this.wheel.add(this.table, this.bell.group);
    this.melt = new THREE.Mesh(pool(), new THREE.MeshBasicMaterial({ vertexColors: true }));
    this.stream = new THREE.Mesh(rope(), new THREE.MeshBasicMaterial({ color: new THREE.Color(...MOLTEN) }));
    this.stream.frustumCulled = this.sparks.frustumCulled = false;
    this.ladle.add(this.bowl, this.melt);
    this.pit.visible = this.ladle.visible = this.stream.visible = this.sparks.visible = false;
    this.rack.position.copy(WALL);
    this.rack.rotation.y = RACK.yaw;
    const lantern = new THREE.Group();
    put('claylamp', lantern);
    lantern.position.set(LANTERN.x, LANTERN.y, LANTERN.z);
    this.hands = new Hands(made.hands, paint({ solid: true, kept: true, figure: 0.6 }), SHADE_LAYER);
    // They go wherever the wheel has been put.
    if (outside) this.hands.group.traverse((o) => o instanceof THREE.SkinnedMesh && (o.bindMode = THREE.DetachedBindMode));
    RACKED.forEach((name, i) => {
      const { cut, from } = stamp(name, i);
      const wood = new THREE.Mesh(cut, plain);
      wood.position.copy(from).negate();
      wood.receiveShadow = true;
      const m = new THREE.Group();
      m.add(wood);
      this.stamps.push(m);
      this.rack.add(m);
    });
    this.gap.castShadow = true;
    this.gap.layers.set(SHADE_LAYER);
    this.rack.add(this.gap);
    if (grows)
      PLANK.forEach((p, i) => {
        const g = kept(i as 0 | 1);
        const [seen, cast] = [new THREE.Mesh(g, plain), new THREE.Mesh(g, dark)];
        seen.receiveShadow = cast.castShadow = true;
        cast.layers.set(SHADE_LAYER);
        const o = new THREE.Group();
        o.add(seen, cast);
        o.position.set(...p);
        o.rotation.y = 2.1 + i * 1.3;
        // They shrink. That is what everybody says.
        o.scale.setScalar(i ? 0.74 : 0.84);
        o.visible = false;
        this.old.push(o);
        scene.add(o);
      });
    // What she walks about in is no use for sitting in. It is put away while she is, somewhere nobody will see it.
    const hers = paint({
      key: 'puppet lap', figure: 0.75, uniforms: { uSat: this.sat, uInside: this.inside }, declare: 'uniform float uSat;\nuniform vec3 uInside;',
      sway: `if (uSat > 0.5 && abs(aSurf.y - ${HIDE_SCALE.toFixed(2)}) < 0.01 && position.y < 0.955) transformed = uInside;`,
    });
    this.marl = new SoulActor(made.marl, hers, plain, 'marl', {}, SHADE_LAYER);
    this.marl.habit = ({ q, low, t, loud }) => this.busy(q, low, t, loud);
    this.marl.body.drapes = true;
    scene.add(this.wheel, this.rack, lantern, this.hands.group);
    if (!outside) {
      scene.add(this.spare, this.pit, this.ladle, this.stream, this.sparks, ...this.marl.body.parts, this.flame.mesh, this.flame.solid);
      this.lights();
    }
    this.cam.layers.enable(GOLD_LAYER);
    this.nowhere = { t: 0, ground: () => 0, country: null, first: null, heroes: [], people: [] } as unknown as World;
    if (outside) this.afresh();
    this.grow();
    this.aim(0, true);
    const [r, l] = this.want();
    between(r, r, 0, this.now[0]);
    between(l, l, 0, this.now[1]);
    this.update(0, NOTHING);
    if (!outside) this.sits();
    for (const m of [made.hands, made.marl, ...Object.values(made.things)]) spend(m);
  }

  private sits(): void {
    const { body } = this.marl;
    const lap = (this.lap = new THREE.Mesh(lapGeometry(body), paint({ solid: true, kept: true, figure: 0.75 })));
    for (const g of body.shades) this.tuck.set(g, tucked(g, body.made.frame.hip));
    const cast = new THREE.Mesh(lapShade(body), new THREE.MeshBasicMaterial({ side: THREE.DoubleSide }));
    lap.receiveShadow = cast.castShadow = true;
    lap.matrixAutoUpdate = false;
    cast.layers.set(SHADE_LAYER);
    lap.add(cast);
    this.hips.copy(body.boneMatrix(BONE.hips)).invert();
    this.scene.add(lap);
    this.people(0);
  }

  /** Whoever it is that is sitting there now, and whatever day it is. */
  private grow(): void {
    const { age } = this.clay;
    this.age = age;
    this.hands.size = SMALL[age]?.size ?? 1;
    this.old.forEach((o, i) => (o.visible = i < age));
    this.bell.shape(age);
    const day = DAYS[age] as (typeof DAYS)[number];
    this.dusk.color.set(day.color);
    this.dusk.intensity = day.power;
    this.dusk.position.set(...day.from);
    this.dusk.shadow.needsUpdate = true;
    // Somebody has got it going for her, or it is a different year and she has.
    if (this.clay.grows && this.clay.stage === 'work') this.turning = 2.4;
  }

  /** Smooth, and with nothing on it; and all forty of them back where they go. */
  afresh(): void {
    const c = this.clay;
    if (c.taken !== null) this.rack.add(this.stamps[c.taken] as THREE.Object3D);
    for (const m of this.stamps) m.visible = true;
    Object.assign(c, lump(), { stage: 'ask', t: 0.4, said: 9, done: 1 });
    this.grow();
    c.smooth.fill(1);
    c.wet.fill(0.55);
    this.bell.write('');
    this.hands.group.visible = false;
    this.spin = this.turning = this.touching = this.brought = 0;
    this.pan.set(0, 0);
    this.gap.visible = false;
  }
  /** Somebody has sat down to it. */
  ask(): void {
    this.afresh();
    this.hands.group.visible = true;
    this.aim(0, true);
  }
  /** What there is to see from where she is, out of doors: where that is, what at, how much of it, and how far off. */
  get seen(): { from: THREE.Vector3; to: THREE.Vector3; fov: number; focus: number } {
    const m = this.scene.matrixWorld;
    const to = new V3(0, 0, -this.focus).applyMatrix4(this.cam.matrixWorld);
    return { from: this.cam.position.clone().applyMatrix4(m), to: to.applyMatrix4(m), fov: this.fov, focus: this.focus };
  }

  /** The same lamps as everywhere else, and as many of them: whatever can be painted by those can be painted by these. */
  private lights(): void {
    const { fire, lamp, fill, rim, dusk, sky, scene } = this;
    const cast = (l: THREE.DirectionalLight | THREE.PointLight | THREE.SpotLight, size: number, bias: number, normalBias: number, from: number): void => {
      l.castShadow = true;
      l.shadow.mapSize.setScalar(dots(size));
      l.shadow.bias = -bias;
      l.shadow.normalBias = normalBias;
      l.shadow.radius = 2.2;
      l.shadow.camera.near = from;
      l.shadow.camera.layers.set(SHADE_LAYER);
      l.shadow.autoUpdate = false;
    };
    cast(dusk, 1024, 0.0012, 0.03, 0.5);
    cast(fire, 512, 0.012, 0.03, 0.12);
    fire.position.set(-0.92, 0.85, -1.05);
    cast(lamp, 1024, 0.003, 0.012, 0.12);
    lamp.position.set(LANTERN.x + 0.02, LANTERN.y + 0.03, LANTERN.z + 0.02);
    lamp.target.position.set(0.12, 0.76, -0.28);
    fill.position.set(0.3, 1.55, 0.72);
    rim.position.set(0.85, 1.75, -1.75);
    scene.add(dusk, dusk.target, fire, lamp, lamp.target, fill, rim, sky);
    fire.shadow.needsUpdate = dusk.shadow.needsUpdate = true;
  }

  /** What Marl is at, across the wheel: a bit of clay for the crown of it, and the wall when she wants you to look at it. */
  private busy(q: Pose, low: number, t: number, loud: boolean): void {
    if (this.pouring !== null) return this.pours(q, t, loud);
    const c = this.clay;
    const asking = c.stage === 'ask' && c.t > WHEN.asked - 0.25;
    const k = asking ? smooth((c.t - WHEN.asked + 0.25) / 0.45) : 0;
    const roll = Math.sin(t * 3.3);
    const nod = c.hum === null ? 0 : 0.045 * Math.sin((c.hum * Math.PI * 2) / 1.5);
    q.spine(0.24 + 0.015 * Math.sin(t * 1.1) - 0.12 * k, 0.05 + 0.16 * k, 0.03 + 0.02 * Math.sin(t * 0.75));
    q.hips(0, low, 0.02, 0);
    if (!loud) q.head(0.24 + nod - 0.3 * k, -0.05 + 0.75 * k, 0.05 + 0.03 * Math.sin(t * 0.75));
    q.handL(lerp(0.09 + 0.022 * roll, 0.86, k), lerp(0.79 + low * 0.7, 1.05 + low * 0.55, k), lerp(0.4, 0.34, k), lerp(0.7, 0.1, k));
    q.handR(-0.07 + 0.022 * roll, 0.765 + low * 0.7 - 0.012 * roll, 0.41, 0.7);
    // Bent right over, to be sure. There isn't a good side to look at it from.
    const over = c.stage === 'look' ? smooth((c.t - 0.1) / 0.6) : 0;
    if (over > 0) {
      const tilt = 0.2 * smooth((c.t - 1.5) / 0.7);
      q.spine(lerp(0.24, 0.34, over), 0.05 - 0.1 * over, 0.03 + 0.07 * over);
      if (!loud) q.head(lerp(0.24, 0.4, over), 0, 0.05 + tilt);
      // Hands on her hips, like anybody who has been asked what they think.
      q.handR(lerp(-0.07, -0.33, over), lerp(0.765 + low * 0.7, 0.71 + low, over), lerp(0.41, 0.07, over), lerp(0.7, 1.45, over));
      q.handL(lerp(0.09, 0.33, over), lerp(0.79 + low * 0.7, 0.71 + low, over), lerp(0.4, 0.07, over), lerp(0.7, 1.45, over));
    }
    // It is somebody else's turn now, and she knows better than to have an elbow in it.
    const aside = c.stage === 'choose' ? smooth(c.t / 0.6) : 0;
    if (aside > 0) {
      q.spine(lerp(0.12, 0.06, aside), lerp(0.21, -0.12, aside), 0.03 - 0.2 * aside);
      if (!loud) q.head(0.1, 0.55 * aside, 0.12 * aside);
      q.handL(lerp(0.86, 0.1, aside), lerp(1.05, 0.76, aside) + low * lerp(0.55, 0.7, aside), lerp(0.34, 0.3, aside), 0);
      q.handR(-0.12, 0.75 + low * 0.7, 0.3, 0.2);
    }
    const ow = smarts(c);
    if (ow > 0) {
      // Straight up out of it, and then into the other hand, where nothing else can happen to it.
      const shake = 0.05 * Math.sin(c.t * 34) * Math.exp(-Math.max(0, c.t - WHEN.slips - 0.12) * 3.2);
      q.spine(lerp(0.24, 0.0, ow), 0.05 - 0.14 * ow, 0.03 - 0.08 * ow);
      if (!loud) q.head(lerp(0.24, -0.06, ow), -0.2 * ow, 0.05 - 0.2 * ow);
      q.handR(lerp(-0.07, -0.06, ow) + shake, lerp(0.765, 0.88, ow) + low * 0.7 + shake * 0.6, lerp(0.41, 0.38, ow), 0.6);
      q.handL(lerp(0.09, 0.02, ow), lerp(0.79, 0.84, ow) + low * 0.7, lerp(0.4, 0.41, ow), 0.6);
      if (c.t < WHEN.slips + 0.75) this.marl.face.sleep();
    }
  }

  // ------------------------------------------------------------------ and some days after that

  /** She is in the ground up to her shoulders, and dry; and there is somebody standing over her with a ladle. */
  pour(): void {
    this.pouring = this.lit = this.brought = 0;
    this.table.visible = this.spare.visible = this.hands.group.visible = false;
    this.pit.visible = this.ladle.visible = true;
    this.turning = this.spin = 0;
    this.wheel.rotation.y = 0;
    this.wheel.position.set(0, 0, 0);
    if (this.clay.taken !== null) (this.stamps[this.clay.taken] as THREE.Object3D).visible = false;
    this.gap.visible = false;
    this.soul.act = 'stand';
    this.soul.st = 0;
    this.marl.body.reset();
    this.casting(0);
    this.aim(0, true);
  }

  /** It is all in, and there is nothing for anybody to do but look at it. */
  get full(): boolean {
    return (this.pouring ?? 0) > STOPS + 1.6;
  }

  /** How much of it is running, from the lip to the cup. */
  private get flow(): number {
    const p = this.pouring ?? 0;
    return smooth((p - POURS) / 0.3) * (1 - smooth((p - STOPS) / 0.4));
  }

  private readonly lip = new V3();
  /** The ladle, wherever she has got it to; and everything that is coming out of it. */
  private casting(dt: number): void {
    const p = (this.pouring = (this.pouring ?? 0) + dt);
    const { t } = this;
    const tip = smooth((p - 1.25) / 1.15) * (1 - smooth((p - STOPS + 0.35) / 0.8));
    const rest = smooth((p - STOPS - 0.9) / 1.7);
    // The shank of it runs back to her, whichever way that is.
    const yaw = Math.atan2(STANDS.x + 0.05, -(STANDS.z + 0.32));
    const { ladle, bowl, lip } = this;
    ladle.rotation.set(0, -yaw, 0);
    const over = new V3(0.112 * Math.cos(TIPPED), -0.112 * Math.sin(TIPPED), 0).applyEuler(ladle.rotation);
    ladle.position.set(0.004 - over.x, PIT.cup + 0.225 - over.y, 0 - over.z);
    ladle.position.y += 0.004 * Math.sin(t * 1.3) + 0.05 * (1 - smooth(p / 1.4));
    ladle.position.x += 0.002 * Math.sin(t * 1.9);
    // And then it is only heavy.
    ladle.position.add(this.p.set(-0.34 * rest, -0.46 * rest, -0.16 * rest));
    const roll = TIPPED * tip * (0.93 + 0.07 * Math.sin(t * 0.8)) + 0.03 * Math.sin(t * 1.1);
    bowl.rotation.set(0.37 * rest, 0, -roll);
    ladle.updateMatrixWorld(true);
    const { flow } = this;
    const left = 1 - clamp((p - POURS) / (STOPS - POURS), 0, 1);
    this.melt.position.set(0.026 * tip, lerp(-0.045, -0.004, left) - 0.012 * tip, 0);
    this.melt.scale.setScalar(lerp(0.55, 1, left));
    this.melt.rotation.y = 0.25 * Math.sin(t * 0.7);
    this.melt.material.color.setScalar(0.45 + 0.55 * Math.exp(-Math.max(0, p - STOPS) / 2.5));
    lip.set(0.107, 0.001, 0).applyMatrix4(bowl.matrixWorld);
    this.stream.visible = flow > 0.01;
    if (this.stream.visible) this.run(flow);
    this.spit(dt, flow);
    const full = clamp((p - POURS - 0.35) / (STOPS - POURS - 0.2), 0, 1);
    const cool = Math.max(0, p - STOPS);
    this.bell.hot.value.set(lerp(WHEEL.y + 0.03, PIT.cup - 0.012, full), full <= 0 ? 0 : 0.42 + 0.58 * Math.exp(-cool / 9), 1, t);
  }

  /** From the lip, over, and down: a rope of it, that is never the same thickness for long. */
  private run(flow: number): void {
    const at = this.stream.geometry.getAttribute('position') as THREE.BufferAttribute;
    const { t, lip } = this;
    const p = this.pouring ?? 0;
    const end = lerp(lip.y, PIT.cup - 0.012, Math.min(1, (p - POURS + 0.02) / 0.16));
    for (let i = 0; i <= DOWN; i++) {
      const u = i / DOWN;
      const y = lerp(lip.y + 0.003, end, u);
      const over = 1 - (1 - Math.min(1, u * 2.1)) ** 2;
      const [x, z] = [lerp(lip.x - 0.016, 0, over) + 0.0012 * Math.sin(u * 13 - t * 21) * u, lerp(lip.z, 0, over) + 0.001 * Math.cos(u * 11 - t * 17) * u];
      const r = (0.0092 - 0.0036 * u + 0.0011 * Math.sin(u * 19 - t * 27) * u) * Math.sqrt(flow) * (1 + 0.5 * Math.max(0, 0.12 - u) / 0.12);
      for (let k = 0; k < ROUND; k++) {
        const a = (k / ROUND) * Math.PI * 2;
        at.setXYZ(i * ROUND + k, x + Math.cos(a) * r, y, z + Math.sin(a) * r);
      }
    }
    at.needsUpdate = true;
  }

  private readonly fly = Array.from({ length: SPARKS }, () => ({ at: new V3(0, -9, 0), v: new V3(), t: 9, long: 1 }));
  private readonly m = new THREE.Matrix4();
  /** It spits, where it goes in. */
  private spit(dt: number, flow: number): void {
    let any = false;
    this.fly.forEach((s, i) => {
      s.t += dt;
      if (s.t > s.long && flow > 0.4 && Math.random() < dt * 5.5) {
        const a = Math.random() * Math.PI * 2;
        const out = 0.1 + 0.42 * Math.random();
        s.at.set(0.02 * Math.cos(a), PIT.cup + 0.006, 0.02 * Math.sin(a));
        s.v.set(out * Math.cos(a), 0.55 + 0.9 * Math.random(), out * Math.sin(a));
        s.t = 0;
        s.long = 0.35 + 0.4 * Math.random();
      }
      const on = s.t < s.long;
      any ||= on;
      if (on) {
        s.v.y -= 5.2 * dt;
        s.at.addScaledVector(s.v, dt);
        if (s.at.y < PIT.y + 0.01 && Math.hypot(s.at.x, s.at.z) < 0.5) s.v.set(s.v.x * 0.5, Math.abs(s.v.y) * 0.3, s.v.z * 0.5);
      }
      const k = on ? 0.0026 * (1 - (s.t / s.long) ** 2) : 0;
      this.sparks.setMatrixAt(i, this.m.makeScale(k, k * 1.7, k).setPosition(s.at));
    });
    this.sparks.visible = any;
    this.sparks.instanceMatrix.needsUpdate = true;
  }

  /** Both hands to it, and her eyes on the hole. */
  private pours(q: Pose, t: number, loud: boolean): void {
    const p = this.pouring ?? 0;
    const f = this.marl.body.made.frame.shoulder;
    const arm = (this.marl.body.made.rest.upper + this.marl.body.made.rest.fore) / 0.56;
    const rest = smooth((p - STOPS - 0.9) / 1.7);
    const at = (far: number): THREE.Vector3 => {
      const v = new V3(0, 0, -far).applyMatrix4(this.bowl.matrixWorld);
      return v.set((v.x - STANDS.x) / arm, v.y / f, (v.z - STANDS.z) / arm);
    };
    const [a, b] = [at(SHANK.near), at(SHANK.far)];
    q.hips(0.01, -0.02 - 0.02 * rest, -0.03, 0.06);
    q.spine(0.2 + 0.12 * rest + 0.012 * Math.sin(t * 1.2), 0.18 - 0.1 * rest, 0.02);
    if (!loud) q.head(0.2, 0.3, 0.05);
    q.handL(a.x, a.y, a.z, 0.5);
    q.handR(b.x, b.y, b.z, 0.5);
  }

  // ------------------------------------------------------------------ where everything ought to be

  private readonly quat = new THREE.Quaternion();
  private readonly p = new V3();
  private readonly q = new V3();
  private readonly held = { pos: new V3(), quat: new THREE.Quaternion() };

  /** Round the side of the clay with the flat of a hand, at some place up it, so far round from the front. */
  private wrap(v: number, round: number, tilt: number, off: number, thumb: readonly [number, number, number]): Grip {
    const g = grip();
    const r = ringAt(v, this.clay.age);
    const [s, c] = [Math.sin(round), Math.cos(round)];
    g.palm.set(-r.out * s, -r.up, -r.out * c);
    const away = new V3(c, 0, -s);
    const up = new V3(-r.up * s, r.out, -r.up * c);
    g.along.copy(away).multiplyScalar(Math.cos(tilt)).addScaledVector(up, Math.sin(tilt));
    g.at.set(s * r.r, r.y, c * r.r).addScaledVector(g.palm, -off);
    g.curve = (Math.cos(tilt) ** 2 * r.out) / Math.max(0.09, r.r + off);
    g.elbow.set(0.35, 0.72, 0.84);
    g.thumb = thumb;
    return g;
  }

  /** Down out of the way, on her own knees. */
  private rest(k = 0): Grip {
    const g = grip();
    g.at.set(0.27, 0.5 + 0.02 * k, 0.5);
    g.along.set(-0.35, -0.12, -0.9).normalize();
    g.palm.set(-0.1, -1, 0.1).normalize();
    g.elbow.set(0.42, 0.56, 0.86);
    g.curve = 5;
    g.bend = 0.12;
    g.thumb = [0.35, 0.2, 0.1];
    return g;
  }

  /** Hold of the stamp, wherever that is: by its right hand end, with the thumb on the face of it, or pushing. */
  private hold(push: number, side: 0 | 1): Grip {
    const g = grip();
    // The left one is told everything as if it were the right one, in a looking glass.
    const m = side ? -1 : 1;
    const { pos, quat } = this.held;
    const by = (x: number, y: number, z: number, out: THREE.Vector3): THREE.Vector3 => {
      out.set(x * m, y, z).applyQuaternion(quat);
      out.x *= m;
      return out;
    };
    // Carrying it: fingers behind, thumb in front.
    by(0.158, -0.03, -0.006, g.at).add(this.p.set(pos.x * m, pos.y, pos.z));
    by(-0.5, 0.62, -0.6, g.along).normalize();
    by(-0.8, -0.05, 0.6, g.palm).normalize();
    g.elbow.set(0.4, 0.6, 0.74);
    g.curve = 6;
    g.bend = 0.34;
    g.thumb = [0.05, 0.5, 0.35];
    if (push <= 0) return g;
    // Leaning on it: thumbs along it from either end until they meet, and the rest of both hands up the clay.
    const l = this.clay.lean;
    const b = this.wrap(ringSpot + 0.022 - 0.014 * l, 0.7 - 0.02 * l, 1.24, 0.006 - 0.004 * l, [-0.52, -0.52, 0.7]);
    b.elbow.set(0.36, 0.52, 0.8);
    b.fan = 0.02;
    return between(g, b, push, g);
  }

  /** Both hands, the right one first, and the left one as if it were the right. */
  private want(): [Grip, Grip] {
    const c = this.clay;
    const wave = Math.sin(this.t * 1.9);
    if (c.stage === 'work') {
      const v = reached(c.age, c.hand);
      const top = c.age === 2 ? smooth((v - 0.66) / 0.15) : 0;
      const one = (w: number): Grip => {
        const g = this.wrap(v + 0.006 * Math.sin(this.t * 1.3 + w), 0.98 + 0.05 * wave * w - 0.2 * top, 0.2 + 0.35 * top, 0.0015, [-0.1 + 0.05 * wave, 0.28, 0.12]);
        g.bend = 0.02 * Math.sin(this.t * 2.3 + w * 2);
        return g;
      };
      return [one(1), one(-0.7)];
    }
    if (c.stage === 'fetch') {
      const reach = smooth(c.t / 0.4);
      return [between(this.rest(), this.hold(0, 0), reach, grip()), this.rest()];
    }
    if (c.stage === 'press') {
      const k = smooth((c.t - 0.25) / 0.8);
      return [this.hold(k, 0), between(this.rest(), this.hold(1, 1), smooth((c.t - 0.35) / 0.8), grip())];
    }
    if (c.stage === 'done' || c.stage === 'over') {
      const k = lifted(c);
      return [this.hold(1 - smooth(k * 2.2), 0), between(this.hold(1, 1), this.rest(), smooth(k * 1.3), grip())];
    }
    return [this.rest(), this.rest()];
  }

  /** Where the one that was taken is. */
  private carry(): void {
    const c = this.clay;
    if (c.taken === null) return;
    const mesh = this.stamps[c.taken] as THREE.Object3D;
    if (mesh.parent !== this.scene) this.scene.add(mesh);
    const [x, y] = this.slot(c.taken);
    // Out of its place, and along with whoever is looking at it.
    const from = this.p.copy(WALL).addScaledVector(ALONG, x).addScaledVector(OUT, 0.05 + 0.2 * smooth((c.t - WHEN.took) / 0.4));
    from.y += y;
    const mine = new V3(0.015, -0.155, -0.46).applyMatrix4(this.cam.matrixWorld);
    const facing = new THREE.Quaternion().setFromEuler(new THREE.Euler(-0.35, 0, 0)).premultiply(this.cam.quaternion);
    const was = new THREE.Quaternion().setFromAxisAngle(new V3(0, 1, 0), RACK.yaw);
    const { pos, quat } = this.held;
    if (c.stage === 'fetch') {
      const k = smooth((c.t - WHEN.took - 0.12) / 0.75);
      pos.lerpVectors(from, mine, k);
      quat.slerpQuaternions(was, facing, k);
    } else {
      const r = ringUp(BAND.y);
      const tilt = Math.atan2(r.up, r.out);
      const flush = new THREE.Quaternion().setFromEuler(new THREE.Euler(-tilt, 0, 0));
      const k = c.stage === 'press' ? smooth(c.t / 1.05) : 1;
      // A finger's width off it, and then as far in as it has been leant.
      const gap = c.stage === 'press' ? lerp(0.016, -0.0055, c.lean) * (1 - 0.0 * k) : -0.0055;
      const l = lifted(c);
      const d = r.r + STAMP.deep / 2 + gap + 0.075 * smooth(l * 2);
      const spot = this.q.set(0, BAND.y + r.up * gap, 0).add(new V3(0, r.up * (d - r.r), r.r * 0 + r.out * (d - r.r) + r.r));
      pos.lerpVectors(mine, spot, k);
      quat.slerpQuaternions(facing, flush, k);
      const away = smooth((l - 0.3) / 0.7);
      if (away > 0) {
        pos.x += 0.34 * away;
        pos.y -= 0.42 * away;
        pos.z += 0.16 * away;
        quat.multiply(this.quat.setFromAxisAngle(this.q.set(0, 0, 1), -0.9 * away));
      }
    }
    mesh.position.copy(pos);
    mesh.quaternion.copy(quat);
    mesh.visible = !(c.stage === 'over' || (c.stage === 'done' && lifted(c) > 0.98));
  }

  private slot(n: number): [number, number] {
    return [((n % COLUMNS) - (COLUMNS - 1) / 2) * STAMP.across, ((ROWS - 1) / 2 - Math.floor(n / COLUMNS)) * STAMP.down];
  }

  /** The last one of them that anybody was looking at. */
  private shows: number | null = null;
  /** Whichever has been picked by somebody whose finger isn't still on it is got on to the page, and what is written under it. It isn't moved any further than that. */
  private reveal(n: number): void {
    const by = this.slack();
    const y = this.slot(n)[1];
    if (!this.finger || !by.y) return;
    const [least, most] = [y - by.high / 2 + 0.85 * STAMP.down, y + by.high / 2 - 1.9 * STAMP.down];
    this.pan.y = clamp((least > most ? (least + most) / 2 : clamp(this.pan.y * by.y, least, most)) / by.y, -1, 1);
  }
  /** Whether it is a finger that they are doing it with. */
  private finger = false;

  /** How much of the wall there is room for, and still be able to read it. */
  private shown(): { high: number; wide: number } {
    const aspect = this.cam.aspect;
    // Room beside them for whatever is said about them, if there is any to spare.
    const all = Math.max(HIGH * 1.17, (WIDE * 1.09) / aspect);
    const high = Math.min(all, Math.max(0.2, page.h / 780));
    return { high, wide: high * aspect };
  }

  private aim(dt: number, at_once = false): void {
    const c = this.clay;
    const wander = (k: number): number => Math.sin(this.t * (0.31 + k * 0.13) + k * 2.1);
    let to: View;
    let hz = 0.62;
    if (this.pouring !== null) {
      // Nobody has ever stood where they were told to for long.
      to = this.pouring < 3.1 ? back : glow;
      hz = 0.085;
    } else if (c.stage === 'choose' || (c.stage === 'fetch' && c.t < WHEN.took + 0.25) || (c.stage === 'ask' && c.t > WHEN.asked + 0.75)) {
      const fov = 36;
      const { high, wide } = this.shown();
      const d = high / 2 / Math.tan((fov * Math.PI) / 360);
      const [px, py] = [this.pan.x * Math.max(0, WIDE * 1.09 - wide) * 0.5, this.pan.y * Math.max(0, HIGH * 1.13 - high) * 0.5];
      const look = WALL.clone().addScaledVector(ALONG, px - Math.max(0, (wide - WIDE * 1.07) / 2));
      look.y += py - 0.004;
      const eye = look.clone().addScaledVector(OUT, d);
      eye.y += 0.05;
      eye.addScaledVector(ALONG, 0.07);
      to = { eye, look, fov, focus: d };
      // It goes with whatever finger is on it, and otherwise it takes its time.
      hz = this.t - this.slid < 0.35 ? 4.5 : 0.7;
    } else if (c.stage === 'ask') to = her;
    else if (c.stage === 'look') {
      to = (SMALL[c.age] ?? { her }).her;
      hz = 0.42;
    }
    else if (c.stage === 'fetch') {
      to = lean;
      hz = 0.85;
    } else if (c.stage === 'press') to = lean;
    else if (c.stage === 'done' || c.stage === 'over') {
      to = near;
      hz = 0.34;
    } else {
      const g = ringAt(reached(c.age, c.hand), c.age);
      const from = SMALL[c.age]?.at ?? at;
      to = { ...from, look: from.look.clone().setY(from.look.y + (g.y - (c.age === 2 ? 0.72 : 0.55)) * 0.2) };
      hz = 0.5;
    }
    // It has to be further off to get it all in when it is taller than it is wide.
    const tall = c.stage === 'choose' ? 1 : clamp(1.35 / this.cam.aspect, 1, 1.5);
    const w = Math.PI * 2 * hz;
    const settle = (x: THREE.Vector3, v: THREE.Vector3, goal: THREE.Vector3): void => {
      if (at_once) {
        x.copy(goal);
        v.set(0, 0, 0);
        return;
      }
      for (const a of ['x', 'y', 'z'] as const) {
        const e = goal[a] - x[a];
        v[a] += (w * w * e - 2 * w * v[a]) * dt;
        x[a] += v[a] * dt;
      }
    };
    settle(this.eye, this.eyeV, to.eye);
    settle(this.look, this.lookV, to.look);
    const e = at_once ? 1 : 1 - Math.exp(-dt * hz * 5);
    this.fov += (to.fov * tall - this.fov) * e;
    this.focus += (to.focus - this.focus) * e;
    const { cam } = this;
    cam.position.copy(this.eye);
    cam.position.x += 0.004 * wander(1);
    cam.position.y += 0.0035 * wander(2.3) + 0.0025 * Math.sin(this.t * 1.55);
    cam.lookAt(this.look);
    cam.fov = this.fov;
    cam.updateProjectionMatrix();
    cam.updateMatrixWorld(true);
  }

  // ------------------------------------------------------------------ somebody's hands

  private readonly ray = new THREE.Raycaster();
  private readonly plane = new THREE.Plane();
  private readonly hit = new V3();
  /** A finger that is on the wall: where it came down, how far along that was, how far it has been since, and which of them was out already. */
  private slide: { x: number; y: number; px: number; py: number; far: number; at: number; was: number | null } | null = null;
  /** When it was last being slid. */
  private slid = -9;
  /** What came of it, until somebody has taken any notice. */
  private tapped: { on: number | null; hold: boolean } | null = null;
  /** Where on the page there is something written about whichever is out. Anybody who taps that means what it is tied to. */
  scrap: { x: number; y: number; w: number; h: number } | null = null;

  /** Which of them is behind that bit of the page, if any of them is. */
  private under(x: number, y: number): number | null {
    this.plane.setFromNormalAndCoplanarPoint(OUT, WALL);
    this.ray.setFromCamera(new THREE.Vector2((x / page.w) * 2 - 1, 1 - (y / page.h) * 2), this.cam);
    if (!this.ray.ray.intersectPlane(this.plane, this.hit)) return null;
    const d = this.hit.sub(WALL);
    const col = Math.floor(d.dot(ALONG) / STAMP.across + COLUMNS / 2);
    const row = Math.floor(ROWS / 2 - d.y / STAMP.down);
    return col >= 0 && col < COLUMNS && row >= 0 && row < ROWS ? row * COLUMNS + col : null;
  }
  /** Whether that is on this one, which has come out of the wall and is in front of its neighbours. */
  private onto(n: number, x: number, y: number): boolean {
    const m = this.stamps[n] as THREE.Object3D;
    const at = (a: number, b: number): THREE.Vector3 => m.localToWorld(this.p.set((a * STAMP.wide) / 2, (b * STAMP.high) / 2, STAMP.deep / 2)).project(this.cam);
    const [l, t] = [at(-1, 1).x, at(-1, 1).y];
    const [r, b] = [at(1, -1).x, at(1, -1).y];
    const [nx, ny] = [(x / page.w) * 2 - 1, 1 - (y / page.h) * 2];
    const [mx, my] = [16 / page.w, 16 / page.h];
    return nx > l - mx && nx < r + mx && ny > b - my && ny < t + my;
  }

  /** How far the wall can be moved along, from the middle of it, each way. */
  private slack(): { x: number; y: number; high: number; wide: number } {
    const { high, wide } = this.shown();
    return { x: Math.max(0, WIDE * 1.09 - wide) * 0.5, y: Math.max(0, HIGH * 1.13 - high) * 0.5, high, wide };
  }

  /** Slid, it takes the wall along with it. Put down and picked up again, it means that one; and put down there once more, it means it. */
  private thumbed({ x, y, down }: Input['point'], out: Touch): Touch {
    const c = this.clay;
    const s = this.slide;
    if (down && !s) this.slide = { x, y, px: this.pan.x, py: this.pan.y, far: 0, at: this.t, was: c.pick };
    else if (down && s) {
      const [dx, dy] = [x - s.x, y - s.y];
      s.far = Math.max(s.far, Math.hypot(dx, dy));
      const by = this.slack();
      if (s.far > SLIDES) {
        this.slid = this.t;
        this.pan.set(by.x && clamp(s.px - (dx * by.wide) / page.w / by.x, -1, 1), by.y && clamp(s.py + (dy * by.high) / page.h / by.y, -1, 1));
      }
      // Whoever is taking their time over it can see which one they have got.
      else if (this.t - s.at > 0.14 && !this.means(s)) this.tapped = { on: this.under(s.x, s.y), hold: false };
    } else if (s) {
      this.slide = null;
      if (s.far <= SLIDES) this.tapped = this.means(s) ? { on: s.was, hold: true } : { on: this.under(s.x, s.y), hold: false };
    }
    if (this.tapped) [out.on, out.hold] = [this.tapped.on, this.tapped.hold];
    return out;
  }
  /** Whether it came down on the one that was out already, or on what is written about it. */
  private means({ was, x, y }: { was: number | null; x: number; y: number }): boolean {
    const w = this.scrap;
    return was !== null && was === this.clay.pick && (this.onto(was, x, y) || (w !== null && x > w.x && x < w.x + w.w && y > w.y && y < w.y + w.h));
  }

  /** What somebody with a mouse, a finger, a stick or some keys is asking for. */
  touch(input: Input): Touch {
    const c = this.clay;
    const { point } = input;
    const w = input.walk();
    const out: Touch = { at: null, up: w.y, across: w.x, on: null, hold: input.pressing };
    if (!input.pointing) return out;
    const [nx, ny] = [(point.x / page.w) * 2 - 1, 1 - (point.y / page.h) * 2];
    this.finger = point.finger;
    if (c.stage !== 'choose') this.slide = this.tapped = null;
    if (c.stage === 'work' && (!point.finger || point.down)) {
      const y = (v: number): number => {
        const r = ringAt(reached(c.age, v), c.age);
        return this.p.set(r.r * 0.8, r.y, r.r * 0.55).project(this.cam).y;
      };
      // However much of it there is room for.
      const [lo, hi] = [Math.max(-0.74, y(0)), Math.min(0.7, y(1))];
      out.at = clamp((ny - lo) / (hi - lo), 0, 1);
    }
    if (c.stage === 'choose') {
      out.hold = false;
      if (point.finger) return this.thumbed(point, out);
      const { high, wide } = this.shown();
      this.pan.set(high < HIGH * 1.13 || wide < WIDE * 1.09 ? clamp(nx * 1.15, -1, 1) : 0, clamp(ny * 1.15, -1, 1));
      out.on = this.under(point.x, point.y);
      out.hold = input.pressing && !(out.on === null && point.down);
    }
    return out;
  }

  // ------------------------------------------------------------------ every picture

  update(dt: number, touch: Touch): void {
    const c = this.clay;
    this.t += dt;
    this.due = Math.min(this.due + dt, 0.2);
    // Some pictures are too quick for anything to have happened in them.
    if (this.due >= STEP) this.tapped = null;
    while (this.due >= STEP) {
      this.due -= STEP;
      if (!this.waiting && this.pouring === null) stepClay(c, touch, STEP);
    }
    if (c.stage === 'choose' && c.pick !== null && c.pick !== this.shows) this.reveal(c.pick);
    this.shows = c.stage === 'choose' ? c.pick : null;
    if (c.age !== this.age) {
      this.grow();
      this.aim(0, true);
    }
    if (this.pouring !== null) this.casting(dt);
    if (c.pick !== null && !touch.on && (touch.up || touch.across)) {
      const [x, y] = this.slot(c.pick);
      this.pan.set((x / WIDE) * 2.3, (y / HIGH) * 2.2);
    }
    for (const e of c.events) if (e.type === 'take') this.bell.write(RACKED[e.n] as string);

    // It goes round while there are hands on it, and stops with its front to the front.
    const going = c.stage === 'work' && !this.waiting ? 2.85 : 0;
    this.turning += (going - this.turning) * (1 - Math.exp(-dt * 1.4));
    this.spin += this.turning * dt;
    if (!going) {
      const home = Math.round(this.spin / (Math.PI * 2) + 0.18) * Math.PI * 2;
      this.spin += (home - this.spin) * (1 - Math.exp(-dt * 1.6));
    }
    this.wheel.rotation.y = this.spin;
    // Nothing on a wheel is ever quite in the middle of it.
    this.wheel.position.set(0.0016 * Math.sin(this.spin), 0, 0.0016 * Math.cos(this.spin));
    this.touching += ((c.stage === 'work' ? 1 : 0) - this.touching) * (1 - Math.exp(-dt * 7));
    this.bell.dent.value = c.dent * (c.stage === 'press' ? 0.85 : 1);
    this.bell.update(c, this.touching);

    this.aim(dt);
    this.carry();
    const want = this.want();
    // Whatever has got hold of something goes where that goes, and the rest of the time it takes a moment.
    const quick = c.stage === 'work' ? 11 : c.stage === 'ask' || c.stage === 'choose' ? 4.2 : 30;
    ([0, 1] as const).forEach((s) => {
      between(this.now[s], want[s], 1 - Math.exp(-dt * quick), this.now[s]);
      this.hands.pose(s, this.now[s]);
    });

    this.stamps.forEach((m, i) => {
      if (i === c.taken) return;
      const on = c.stage === 'choose' && c.pick === i ? 1 : 0;
      this.out[i] = (this.out[i] as number) + (on - (this.out[i] as number)) * (1 - Math.exp(-dt * (on ? 16 : 9)));
      const [x, y] = this.slot(i);
      const o = this.out[i] as number;
      m.position.set(x + 0.0025 * Math.sin(i * 5.1), y + 0.003 * o, 0.004 * Math.sin(i * 3.3) + 0.075 * o);
      m.rotation.set(-0.08 * o, 0.02 * Math.sin(i * 7.7) * (1 - o), 0.012 * Math.sin(i * 2.3) * (1 - o));
      m.scale.setScalar(1 + 0.12 * o);
    });
    const p = c.stage === 'choose' && c.pick !== null ? (this.stamps[c.pick] as THREE.Object3D) : null;
    this.gap.visible = p !== null || c.taken !== null;
    if (p) {
      if (this.gap.parent !== this.rack) this.rack.add(this.gap);
      this.gap.position.copy(p.position);
      this.gap.quaternion.copy(p.quaternion);
    } else if (c.taken !== null) {
      if (this.gap.parent !== this.scene) this.scene.add(this.gap);
      this.gap.position.copy(this.held.pos);
      this.gap.quaternion.copy(this.held.quat);
    }

    // She has brought the lamp round, so that you can see what you are doing.
    const round = c.stage === 'press' || c.stage === 'done' || c.stage === 'over' || (c.stage === 'fetch' && c.t > 0.8) ? 1 : 0;
    this.brought += (round - this.brought) * (1 - Math.exp(-dt * 2.6));
    if (this.outside) return;
    this.people(dt);
    this.burn(dt);
  }
  /** How far shut whoever's eyes these are have got. */
  get shut(): number {
    return blink(this.clay);
  }
  /** How far round the lamp is. */
  get round(): number {
    return smooth(this.brought);
  }

  private people(dt: number): void {
    const c = this.clay;
    const s = this.soul;
    const { eye } = this;
    // At the clay, except when there is something to say, and except when it is the wall she is talking about.
    const loud = this.marl.face.talking;
    if (this.pouring !== null) s.eyes = loud && this.pouring < POURS ? { x: eye.x, y: eye.y, z: eye.z } : { x: 0, y: PIT.cup - 0.1, z: 0 };
    else if (c.stage === 'look' && c.t < 2.4) s.eyes = { x: 0, y: WHEEL.y + 0.16, z: 0 };
    else s.eyes = c.stage === 'ask' && c.t > WHEN.asked - 0.1 && c.t < WHEN.asked + 1.3 ? { x: WALL.x, y: WALL.y, z: WALL.z } : loud || c.stage === 'ask' || c.stage === 'fetch' ? { x: eye.x, y: eye.y, z: eye.z } : { x: 0.02, y: 0.86, z: 0 };
    s.st += dt;
    (this.nowhere as { t: number }).t = this.t;
    if (this.pouring !== null) this.marl.update(this.nowhere, s, { x: STANDS.x, y: 0, z: STANDS.z }, 0, dt, WIND);
    else this.marl.update(this.nowhere, s, { x: STOOL.x, y: 0, z: STOOL.z }, 0, dt, WIND);
    this.marl.show(true, 2);
    const { body } = this.marl;
    for (const p of body.parts) p.visible = p !== body.far;
    if (!this.lap) return;
    this.lap.visible = this.pouring === null;
    this.sat.value = this.lap.visible ? 1 : 0;
    if (!this.lap.visible) return;
    const { hip } = body.made.frame;
    body.point(BONE.hips, 0, hip, 0, this.inside.value);
    this.lap.matrix.multiplyMatrices(body.boneMatrix(BONE.hips), this.hips);
    this.lap.matrixWorldNeedsUpdate = true;
    const { shade } = body;
    const was = shade.geometry;
    shade.geometry = this.tuck.get(was) ?? was;
  }

  /** Wicks take a moment, and are never quite still after that. */
  private burn(dt: number): void {
    if (!this.waiting && this.pouring === null) this.lit = Math.min(1, this.lit + dt / 1.7);
    const { t } = this;
    const k = smooth(this.lit) * (1 - 0.35 * Math.exp(-(((this.lit - 0.42) / 0.1) ** 2)));
    const flick = 1 + 0.035 * Math.sin(t * 11.3) + 0.03 * Math.sin(t * 17.9 + 1) + 0.02 * Math.sin(t * 5.1);
    const b = this.round;
    this.lamp.position.set(lerp(LANTERN.x + 0.03, -0.62, b), lerp(LANTERN.y + 0.03, 1.13, b), lerp(LANTERN.z + 0.07, 0.6, b));
    this.lamp.target.position.set(lerp(0.12, 0.05, b), 0.76, lerp(-0.28, -0.05, b));
    this.lamp.intensity = lerp(21, 17, b) * k * flick;
    this.fill.intensity = 1.9 * k + 2.4 * k * smooth((this.eye.x - 0.1) / 0.3) * (1 - b);
    this.fire.intensity = 8.5 * (1 + 0.1 * Math.sin(t * 3.7) + 0.07 * Math.sin(t * 8.3 + 2) + 0.05 * Math.sin(t * 19));
    if (this.pouring !== null) {
      // There is only the one light in the place now. She is holding it, and then you are looking at it.
      const { flow } = this;
      const heat = this.bell.hot.value.y;
      const down = smooth((this.pouring - STOPS - 0.3) / 1.6);
      // Higher than her arm is, or she has the shadow of it on her chin for a beard.
      this.fire.position.set(lerp(-0.04, 0.02, down), lerp(PIT.cup + 0.68 - 0.05 * flow, 0.82, down), lerp(0.2, 0.5, down));
      this.fire.intensity = (lerp(8 + 7.5 * flow, 4.6 * heat, down)) * (1 + 0.09 * Math.sin(t * 17) + 0.07 * Math.sin(t * 29 + 1));
      this.fill.position.set(-0.86, 0.85, -1.0);
      this.fill.intensity = 8 * (1 + 0.1 * Math.sin(t * 3.7) + 0.06 * Math.sin(t * 8.3 + 2));
    }
    this.flame.level.value = k;
    this.flame.mesh.visible = k > 0.01;
    this.flame.set([{ x: LANTERN.x, y: LANTERN.y - WICK, z: LANTERN.z, w: 0.026, h: 0.088, heat: 1, seed: 0.37 }], this.eye);
    this.lamp.shadow.needsUpdate = true;
    this.fire.shadow.needsUpdate = true;
    this.fire.shadow.camera.updateProjectionMatrix();
  }

  say(text: string): void {
    this.marl.face.say(text, 0);
  }
  /** How fast it is going round, and how much of that there is a hand in the way of. */
  get noise(): { spin: number; rub: number } {
    return { spin: this.turning / 2.85, rub: this.touching * Math.min(1, Math.abs(this.turning) / 2) };
  }

  /** What there is to do about it, and where on the page: for somebody who has been looking at it for a while and not doing it. */
  get wants(): { x: number; y: number; how: 'rub' | 'pick' | 'take' | 'hold' } | null {
    const c = this.clay;
    const p = this.p;
    let how: 'rub' | 'pick' | 'take' | 'hold';
    if (c.stage === 'work' && !this.waiting && c.still > (c.went > 2 ? 6 : 2.6) && c.done < 0.93 * (c.age === 2 ? 1 : 0.8)) {
      how = 'rub';
      const g = ringAt(reached(c.age, 0.66), c.age);
      p.set(0, g.y, g.r);
    } else if (c.stage === 'choose' && c.pick !== null && c.t > (this.finger ? 0.6 : 2.4)) {
      how = 'take';
      const [x, y] = this.slot(c.pick);
      p.copy(WALL).addScaledVector(ALONG, x + (this.finger ? 0 : STAMP.wide * 0.3)).addScaledVector(OUT, 0.13);
      p.y += y - STAMP.high * 0.62;
    } else if (c.stage === 'choose' && c.pick === null && c.t > 3.4) return { x: 0.5, y: 0.56, how: 'pick' };
    else if (c.stage === 'press' && !c.leant && c.t > 1.5) {
      how = 'hold';
      p.set(0, BAND.y - 0.075, ringUp(BAND.y).r + 0.06);
    } else return null;
    p.project(this.cam);
    return { x: p.x * 0.5 + 0.5, y: 0.5 - p.y * 0.5, how };
  }

  /** Where the lantern is on the page, or as near to it as there is room for. */
  get lantern(): { x: number; y: number } {
    const p = this.p.set(LANTERN.x, LANTERN.y - 0.2, LANTERN.z).project(this.cam);
    return { x: clamp(p.x * 0.5 + 0.5, 0.2, 0.8), y: clamp(0.5 - p.y * 0.5, 0.2, 0.8) };
  }

  /** Where a place on the wheel is, wherever that has been put. */
  at(x: number, y: number, z: number, out: THREE.Vector3): THREE.Vector3 {
    return out.set(x, y, z).applyMatrix4(this.scene.matrixWorld);
  }

  /** Where somebody's mouth is, for whatever they have to say. */
  headOf(who: number): { x: number; y: number; r: number; mouth: { x: number; y: number } | null; far: number; behind: boolean } | null {
    if (who !== idOf('marl')) return null;
    const { cam } = this;
    const p = this.marl.body.joint(BONE.head, new V3());
    const m = this.marl.body.joint(BONE.jaw, new V3()).add(this.p.set(0, -0.036, 0.13));
    const v = p.clone().applyMatrix4(cam.matrixWorldInverse);
    const far = -v.z;
    const r = 0.17 / (Math.max(0.3, far) * 2 * Math.tan((cam.fov * Math.PI) / 360));
    if (far < 0.3) return { x: v.x < 0 ? 0 : 1, y: 0.4, r, mouth: null, far, behind: true };
    p.y += 0.3;
    p.project(cam);
    m.project(cam);
    return { x: p.x * 0.5 + 0.5, y: 0.5 - p.y * 0.5, r, mouth: { x: m.x * 0.5 + 0.5, y: 0.5 - m.y * 0.5 }, far, behind: Math.abs(p.x) > 0.985 };
  }

  /** The whole face, for anybody who mustn't cover it up. */
  face(): { x: number; y: number; r: number } | null {
    const h = this.headOf(idOf('marl'));
    return h && !h.behind && h.mouth ? { x: h.x, y: h.y + h.r * 1.5, r: h.r } : null;
  }

  /** Where all the names are, unless somebody has got hold of one of them: across, down, how wide and how high. Nobody is to put anything on top of those. */
  names(): { x: number; y: number; w: number; h: number } | null {
    if (!['work', 'look', 'ask', 'choose'].includes(this.clay.stage)) return null;
    const [xs, ys]: [number[], number[]] = [[], []];
    for (const m of [-1, 1])
      for (const n of [-1, 1]) {
        const p = this.p.copy(WALL).addScaledVector(ALONG, (m * WIDE) / 2);
        p.y += (n * HIGH) / 2;
        p.project(this.cam);
        if (p.z > 1) return null;
        xs.push(p.x * 0.5 + 0.5);
        ys.push(0.5 - p.y * 0.5);
      }
    const [l, r, t, b] = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)];
    return { x: (l + r) / 2, y: (t + b) / 2, w: r - l, h: b - t };
  }

  resize(aspect: number): void {
    this.cam.aspect = aspect;
    this.cam.updateProjectionMatrix();
  }

  /** Everything that is said about the light is said again for each room that there is. */
  private dress(print: Print): void {
    night.uSeen.value.w = night.uPeep.value.w = night.uMoth.value.w = 0;
    night.uFire.value.set(-0.92, 0.85, -1.05, 0.2);
    night.uSmallFire.value.w = 0;
    night.uTime.value = this.t;
    night.uBoil.value = still.on ? 0 : Math.floor(this.t * 8);
    night.uWind.value.set(0, 0, 0);
    night.uPixel.value = (2 * Math.tan((this.cam.fov * Math.PI) / 360)) / print.target.height;
    const u = print.uniforms;
    u.uTime.value = this.t;
    u.uFocus.value = this.focus;
    u.uDeep.value = 0.12;
    u.uNearly.value = this.focus * 0.42;
    u.uKeep.value = 0;
    // Post thinks that anything a long way off is sky. In here, the wall is.
  }

  async warm(r: THREE.WebGLRenderer, print: Print): Promise<void> {
    this.dress(print);
    r.setRenderTarget(print.target);
    const ready = r.compileAsync(this.scene, this.cam);
    r.setRenderTarget(null);
    await ready.catch(() => undefined);
  }

  draw(r: THREE.WebGLRenderer, print: Print): void {
    this.dress(print);
    r.info.reset();
    r.setRenderTarget(print.target);
    r.clear();
    r.render(this.scene, this.cam);
    this.stats.calls = r.info.render.calls;
    this.stats.triangles = r.info.render.triangles;
    print.print(this.cam);
  }

  dispose(): void {
    this.scene.traverse((o) => (o as THREE.Mesh).geometry?.dispose?.());
    for (const l of [this.fire, this.lamp, this.dusk]) l.shadow.map?.dispose();
  }
}

const WIND = new V3();
/** How finely that is drawn. */
const DOWN = 22;
const ROUND = 9;
function rope(): THREE.BufferGeometry {
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(new Float32Array((DOWN + 1) * ROUND * 3), 3).setUsage(THREE.DynamicDrawUsage));
  const index: number[] = [];
  for (let i = 0; i < DOWN; i++)
    for (let k = 0; k < ROUND; k++) {
      const [a, b] = [i * ROUND + k, i * ROUND + ((k + 1) % ROUND)];
      index.push(a, b, a + ROUND, b, b + ROUND, a + ROUND);
    }
  g.setIndex(index);
  return g;
}
/** The top of what is in the ladle: as bright as anything in the middle, and with a skin on it already round the edge. */
function pool(): THREE.BufferGeometry {
  const rings = new THREE.RingGeometry(0.0005, 0.076, 48, 9);
  rings.rotateX(-Math.PI / 2);
  const at = rings.getAttribute('position');
  const color = new Float32Array(at.count * 3);
  for (let i = 0; i < at.count; i++) {
    const [x, z] = [at.getX(i), at.getZ(i)];
    const r = Math.hypot(x, z) / 0.076;
    const skin = clamp(0.5 + 0.55 * Math.sin(x * 90 + 3 * Math.sin(z * 70)) * Math.sin(z * 80 + 2) + 0.5 * (0.55 - r), 0.06, 1);
    color.set([MOLTEN[0] * skin, MOLTEN[1] * skin * skin, MOLTEN[2] * skin ** 3], i * 3);
  }
  rings.setAttribute('color', new THREE.BufferAttribute(color, 3));
  return rings;
}
/** Where up the clay the name goes. */
const ringSpot = (() => {
  let best = 0;
  for (let i = 0; i <= 400; i++) if (Math.abs(ringAt(i / 400).y - BAND.y) < Math.abs(ringAt(best).y - BAND.y)) best = i / 400;
  return best;
})();
