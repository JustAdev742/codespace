// The puppeteer. A pose is a list of wishes (where the hips are, where the hands reach, how the
// shaft lies); springs carry the puppet there, and arms and legs are solved to match.

import * as THREE from 'three';
import type { Puppet } from '../sculpt/jobs.ts';
import { BONE, BONES, handBone, type Rest } from '../sculpt/rig.ts';
import type { P3 } from '../sculpt/shape.ts';
import { geometryOf } from './freight.ts';
import { plainer } from './coarse.ts';
import { clamp, lerp, smooth, wrap } from '../sim/vec.ts';
import { holding } from './rig.ts';

const V3 = THREE.Vector3;
const Q4 = THREE.Quaternion;

/** Every channel a pose can ask for. */
const C = {
  hip: 0, // x y z
  hipR: 3, // pitch yaw roll
  spine: 6,
  head: 9,
  handL: 12,
  handR: 15,
  shaft: 18,
  dir: 21,
  footL: 24,
  footR: 27,
  tumble: 30,
  sink: 31,
  slide: 32,
  carry: 33,
  jaw: 34,
  lid: 35,
  brow: 36,
  shrug: 37,
  flareL: 38,
  flareR: 39,
  holdL: 40,
  holdR: 41,
  free: 42,
  roll: 43,
} as const;
const N = 44;

/** How eagerly each channel follows, in cycles a second, and how little it overshoots. */
const EAGER = new Float32Array(N);
const DAMP = new Float32Array(N);
const setSpring = (from: number, count: number, hz: number, damp: number): void => {
  for (let i = from; i < from + count; i++) {
    EAGER[i] = hz;
    DAMP[i] = damp;
  }
};
setSpring(C.hip, 6, 4.4, 0.72);
setSpring(C.spine, 3, 4.2, 0.6);
setSpring(C.head, 3, 5, 0.62);
setSpring(C.handL, 6, 6, 0.66);
setSpring(C.shaft, 6, 6.4, 0.66);
setSpring(C.footL, 6, 6.5, 0.8);
setSpring(C.tumble, 3, 4.6, 0.8);
setSpring(C.carry, 1, 9, 1);
setSpring(C.jaw, 3, 11, 0.85);
setSpring(C.shrug, 3, 6, 0.8);
setSpring(C.holdL, 2, 9, 1);
setSpring(C.free, 1, 9, 1);
setSpring(C.roll, 1, 6, 0.7);

/** One frame's worth of wishes. Heights are in shoulders (0 the ground, 1 the shoulder), the rest in arm's lengths of the hero. */
export class Pose {
  readonly to = new Float32Array(N);
  /** Where along the shaft each hand holds it. */
  gripL = 0.4;
  gripR = 0;
  /** Multiplies every spring. */
  snap = 1;
  /** 1 is curled up with the coat pulled round the knees. */
  tuck = 0;
  /** Which hand has a finger out: 1 the left, -1 the right, 0 neither. */
  points: 0 | 1 | -1 = 0;
  /** And what at: so far to their left, up, and in front of them. */
  readonly aim: [number, number, number] = [0, 0, 1];
  /** How far both of them are being held up to be looked at, by whoever is on the end of them. */
  open = 0;
  private readonly h: number;
  private readonly s: number;

  constructor(rest: Rest, shoulder: number) {
    this.h = shoulder;
    this.s = (rest.upper + rest.fore) / 0.56;
  }

  private set(at: number, a: number, b: number, c: number): void {
    this.to[at] = a;
    this.to[at + 1] = b;
    this.to[at + 2] = c;
  }

  hips(x: number, y: number, z: number, pitch = 0, yaw = 0, roll = 0): void {
    this.set(C.hip, x * this.s, y * this.h, z * this.s);
    this.set(C.hipR, pitch, yaw, roll);
  }
  spine(pitch: number, yaw = 0, roll = 0): void {
    this.set(C.spine, pitch, yaw, roll);
  }
  /** Which way the face points, from the front of the body. */
  head(pitch: number, yaw = 0, roll = 0): void {
    this.set(C.head, pitch, yaw, roll);
  }
  /** Which way it had been told to look. */
  looking(): readonly [number, number, number] {
    return [this.to[C.head] as number, this.to[C.head + 1] as number, this.to[C.head + 2] as number];
  }
  /** A finger out, at something so far round to the left, and so far down. */
  point(side: 1 | -1, yaw = 0, down = 0): void {
    this.points = side;
    this.aim[0] = Math.sin(yaw);
    this.aim[1] = -Math.sin(down);
    this.aim[2] = Math.cos(yaw);
  }
  handL(x: number, y: number, z: number, flare = 0): void {
    this.set(C.handL, x * this.s, y * this.h, z * this.s);
    this.to[C.holdL] = 0;
    this.to[C.flareL] = flare;
  }
  handR(x: number, y: number, z: number, flare = 0): void {
    this.set(C.handR, x * this.s, y * this.h, z * this.s);
    this.to[C.holdR] = 0;
    this.to[C.flareR] = flare;
  }
  /** Where the grip of the shaft is and which way its business end points. */
  shaft(x: number, y: number, z: number, dx: number, dy: number, dz: number, hands: 'both' | 'right' | 'left' | 'none' = 'both', roll = 0): void {
    this.set(C.shaft, x * this.s, y * this.h, z * this.s);
    const l = Math.hypot(dx, dy, dz) || 1;
    this.set(C.dir, dx / l, dy / l, dz / l);
    this.to[C.holdL] = hands === 'both' || hands === 'left' ? 1 : 0;
    this.to[C.holdR] = hands === 'both' || hands === 'right' ? 1 : 0;
    this.to[C.roll] = roll;
  }
  /** Feet that are off the ground, in the body's own space. */
  feet(lx: number, ly: number, lz: number, rx: number, ry: number, rz: number): void {
    this.set(C.footL, lx * this.s, ly * this.h, lz * this.s);
    this.set(C.footR, rx * this.s, ry * this.h, rz * this.s);
    this.to[C.free] = 1;
  }
  planted(): void {
    this.to[C.free] = 0;
  }
  tumble(angle: number, sink = 0, slide = 0): void {
    this.set(C.tumble, angle, sink * this.h, slide);
  }
  carry(v: number): void {
    this.to[C.carry] = v;
  }
  face(jaw: number, lid: number, brow = 0): void {
    this.set(C.jaw, jaw, lid, brow);
  }
  shrug(v: number): void {
    this.to[C.shrug] = v;
  }
}

export interface Style {
  /** Length of a whole stride at a walk and at a run. */
  walk: number;
  run: number;
  lift: number;
  /** Bounce, sway, and how far apart the feet are kept. */
  bounce: number;
  sway: number;
  wide: number;
  toes: number;
  /** How far the long end of a hood hangs down from the way it was made, at its root and at its middle. */
  tail?: readonly [number, number];
  /** It is down, and lies between their shoulders, and stays there whichever way they look. */
  nape?: boolean;
}

interface Foot {
  at: THREE.Vector3;
  yaw: number;
  pitch: number;
  up: number;
  from: THREE.Vector3;
  fromYaw: number;
  /** -1 planted, else how far through a step. */
  step: number;
  /** Whether it has left its mark since it came down. */
  told: boolean;
}

const X = new V3(1, 0, 0);
const Y = new V3(0, 1, 0);
const Z = new V3(0, 0, 1);
const euler = new THREE.Euler();
const a1 = new V3();
const a2 = new V3();
const a3 = new V3();
const a4 = new V3();
/** A coat that comes down no further than this below the knee isn't long enough to hang from it. */
const KNEE_LENGTH = 0.17;
/** How far an upper eyelid has to come round to meet the lower one. */
const SHUT = 0.78;

const FRONTS = new WeakMap<Puppet, [number, number]>();
/** How far off the ground each of the two front corners of what they are wearing stops. */
function fronts(made: Puppet): [number, number] {
  const had = FRONTS.get(made);
  if (had) return had;
  const { position, skinIndex, skinWeight } = made.skin;
  const low: [number, number] = [made.frame.hip, made.frame.hip];
  for (let i = 0; i < position.length / 3; i++)
    for (let k = 0; k < 4; k++) {
      const corner = (skinIndex[i * 4 + k] as number) - BONE.coatFL;
      if ((corner === 0 || corner === 1) && (skinWeight[i * 4 + k] as number) > 0.55) low[corner] = Math.min(low[corner], position[i * 3 + 1] as number);
    }
  FRONTS.set(made, low);
  return low;
}
const b1 = new V3();
const b2 = new V3();
const b3 = new V3();
/** Not quite nothing, so that nobody has to divide by it. */
const NOTHING = new THREE.Matrix4().makeScale(1e-3, 1e-3, 1e-3);
const ARMS = [BONE.armL, BONE.foreL, BONE.handL, BONE.armR, BONE.foreR, BONE.handR] as const;
/** The first finger and the end of it, and the rest and the ends of those. */
const FINGERS = [[BONE.indexL, BONE.hookL, BONE.tipsL, BONE.curlL], [BONE.indexR, BONE.hookR, BONE.tipsR, BONE.curlR]] as const;
const m1 = new THREE.Matrix4();
const m2 = new THREE.Matrix4();
const q1 = new Q4();
const q2 = new Q4();

const toV = (p: P3, out = new V3()): THREE.Vector3 => out.set(p[0], p[1], p[2]);

/** Turns the pair (d0, n0) onto (d, n). Both pairs need only be roughly square. */
function frameTurn(d0: THREE.Vector3, n0: THREE.Vector3, d: THREE.Vector3, n: THREE.Vector3, out: THREE.Quaternion): THREE.Quaternion {
  a1.copy(d0).normalize();
  a3.crossVectors(a1, n0).normalize();
  a2.crossVectors(a3, a1);
  m1.makeBasis(a1, a2, a3);
  b1.copy(d).normalize();
  b3.crossVectors(b1, n).normalize();
  b2.crossVectors(b3, b1);
  m2.makeBasis(b1, b2, b3);
  return out.setFromRotationMatrix(m2.multiply(m1.transpose()));
}

const shadeMat = new THREE.MeshBasicMaterial({ color: 0 });

/** The same person at three distances: near enough to touch, a few steps off, and across a field. */
interface Coats {
  close: THREE.BufferGeometry;
  near: THREE.BufferGeometry;
  far: THREE.BufferGeometry | null;
  shade: THREE.BufferGeometry;
  /** What throws the shadow of somebody so close that their own cuffs can be seen throwing one on them. */
  crisp: THREE.BufferGeometry;
}

function coatsOf(made: Puppet): Coats {
  const close = geometryOf(made.skin);
  const crisp = geometryOf(made.shade);
  return { close, near: plainer(close), far: made.far && plainer(geometryOf(made.far)), shade: plainer(crisp), crisp };
}

const ball = new THREE.Sphere();

/** Which way a hand lies. */
export interface Palm {
  d: THREE.Vector3;
  n: THREE.Vector3;
  k: number;
}

export class Body {
  readonly mesh: THREE.SkinnedMesh;
  private readonly coats: Coats;
  /** The plainer copy, for when nobody is close enough to tell. */
  readonly far: THREE.SkinnedMesh | null = null;
  readonly shade: THREE.SkinnedMesh;
  readonly bones: THREE.Bone[];
  readonly rest: Rest;
  readonly made: Puppet;
  readonly pose: Pose;
  readonly style: Style;
  /** Where the body is and what it is doing, for things that hang off it. */
  readonly pos = new V3();
  readonly root = new THREE.Matrix4();
  private readonly inverse = new THREE.Matrix4();
  yaw = 0;
  phase = 0;
  /** Speed as the eye sees it. */
  speed = 0;
  readonly vel = new V3();
  readonly x = new Float32Array(N);
  private readonly v = new Float32Array(N);
  private readonly p: THREE.Vector3[];
  private readonly q: THREE.Quaternion[];
  private readonly j: THREE.Vector3[];
  private readonly feet: [Foot, Foot];
  private bob = 0;
  private sway = 0;
  private twist = 0;
  /** How far the coat is wrapped round. */
  private wrap = 0;
  private started = false;
  private jumps = false;
  /** How far down their skirts go, for anybody who is going to sit on something, and whether they are. */
  hem: number | null = null;
  lap = 0;
  /** How much of the front of it there is, sitting on the ground: all of it, or only what is left when she has gathered it up. */
  gathered = 1;
  /** What they are sitting on the back of it on, and how high up that is. */
  seat = 0;
  /** Whether it is a bench, which there is a lot of behind them, or only a stump, which there isn't. */
  bench = true;
  private lapped = 0;
  /** How much of its own length each corner has room to hang to. */
  private readonly tall: [number, number, number, number] = [1, 1, 1, 1];
  /** How much of its thickness each corner of a coat has kept: there is a good deal less room in one that is being sat in. */
  private readonly thin = [1, 1, 1, 1];
  private readonly narrow = [1, 1, 1, 1];
  /** And how much of a leg there is room for under it. */
  private readonly slim: [number, number] = [1, 1];
  private readonly front: readonly [number, number];
  /** Pendulums: four coat corners and two lengths of hood, each swinging two ways. */
  private readonly hang = new Float32Array(12);
  private readonly hangV = new Float32Array(12);
  private readonly was = new V3();
  /** A shaft that has left the hand: where it is and how it falls. */
  loose: { p: THREE.Vector3; q: THREE.Quaternion; v: THREE.Vector3; w: THREE.Vector3; rest: boolean } | null = null;
  /** Or one that somebody else has the say of: where that is, and how much of a say. */
  away: { p: THREE.Vector3; q: THREE.Quaternion; k: number } | null = null;
  /** Where the shaft is slung when nobody is holding it. */
  sling: { bone: number; at: THREE.Vector3; q: THREE.Quaternion } | null = null;
  /** Point the eyes are on. */
  readonly gaze = new V3();
  /** Where everybody is being watched from. */
  static readonly lens = new V3();
  private readonly armD: [THREE.Vector3, THREE.Vector3];
  private readonly armN: [THREE.Vector3, THREE.Vector3];
  private readonly elbow = [new V3(), new V3()];
  /** How much each of them is being looked at. */
  private readonly shown: [number, number] = [0, 0];
  /** How far shut each of its hands is, from -1, which is as open as it goes; and how much of a finger is out. */
  private readonly fist: [number, number] = [0, 0];
  private readonly finger: [number, number] = [0, 0];
  size = 1;
  /** Any of them that are bigger than they were made, joint by joint. An arm that is longer reaches further. */
  swell: Float32Array | null = null;
  /** Hands that have been told which way to lie: along the fingers, out of the palm, and how much of a say that has. Left, and right. */
  palms: readonly [Palm, Palm] | null = null;
  /** How much more up than forward a knee bends: for legs that are stretched out along the ground. */
  knees = 0;
  /** How far the soles of its boots are turned in, for whoever is looking at them. */
  soles = 0;
  /** Boots that have fallen over sideways, each way round: how far out the toes have gone, left and right. */
  readonly flop: [number, number] = [0, 0];
  /** 1 is with its feet on the wrong legs. */
  turnout = 0;
  /** Where whatever it carries would be, if it was still carrying it. */
  readonly held = new THREE.Matrix4();
  /** Whether what they have on lies along their legs, however long that is. */
  sprawls = false;
  /** Or is all in one piece, and hangs off both knees at once. */
  drapes = false;

  /** `like`: somebody already made from the same clay, so that it needn't be made twice. */
  constructor(made: Puppet, mat: THREE.Material, style: Style, shadeLayer: number, like: Body | null = null) {
    this.made = made;
    this.rest = made.rest;
    this.front = fronts(made);
    this.style = style;
    this.pose = new Pose(made.rest, made.frame.shoulder);
    this.bones = Array.from({ length: BONES }, () => {
      const b = new THREE.Bone();
      b.matrixAutoUpdate = false;
      b.matrixWorldAutoUpdate = false;
      return b;
    });
    this.j = made.rest.joint.map((p) => toV(p));
    this.p = this.j.map((v) => v.clone());
    this.q = this.j.map(() => new Q4());
    const inverse = this.j.map((v) => new THREE.Matrix4().makeTranslation(-v.x, -v.y, -v.z));
    const skeleton = new THREE.Skeleton(this.bones, inverse);
    this.coats = like?.coats ?? coatsOf(made);
    this.mesh = new THREE.SkinnedMesh(this.coats.near, mat);
    this.mesh.bind(skeleton, new THREE.Matrix4());
    this.mesh.receiveShadow = true;
    this.shade = new THREE.SkinnedMesh(this.coats.shade, shadeMat);
    this.shade.bind(skeleton, new THREE.Matrix4());
    this.shade.castShadow = true;
    this.shade.layers.set(shadeLayer);
    if (this.coats.far) {
      this.far = new THREE.SkinnedMesh(this.coats.far, mat);
      this.far.bind(skeleton, new THREE.Matrix4());
      this.far.receiveShadow = true;
      this.far.visible = false;
    }
    const sphere = new THREE.Sphere(new V3(), 1.9);
    for (const m of this.parts) m.boundingSphere = sphere;
    const d = made.rest.armDir;
    this.armD = [new V3(d[0], d[1], d[2]), new V3(-d[0], d[1], d[2])];
    this.armN = [new V3().crossVectors(this.armD[0], new V3(0, 0, -1)).normalize(), new V3().crossVectors(this.armD[1], new V3(0, 0, -1)).normalize()];
    const foot = (): Foot => ({ at: new V3(), yaw: 0, pitch: 0, up: 0, from: new V3(), fromYaw: 0, step: -1, told: true });
    this.feet = [foot(), foot()];
  }

  /** What throws the shadow, from a way off and from close to. */
  get shades(): readonly THREE.BufferGeometry[] {
    return [this.coats.shade, this.coats.crisp];
  }

  get parts(): THREE.SkinnedMesh[] {
    return this.far ? [this.mesh, this.far, this.shade] : [this.mesh, this.shade];
  }

  /** Whether to show any of it, and which copy. Somebody worn right away still has a shadow. */
  /** `dist` is how far off they look, which isn't only a matter of where they are. */
  show(here: boolean, dist: number, worn = false): void {
    const far = this.far;
    // A little slack either side, so nobody flickers between the two.
    const plain = far !== null && dist > (far.visible ? 7.6 : 8.6);
    this.mesh.visible = here && !plain && !worn;
    this.fine(dist);
    if (far) far.visible = here && plain && !worn;
    this.shade.visible = here;
  }

  /** Whether any of it is in the picture: everything but whatever they are waving about. */
  within(view: THREE.Frustum): boolean {
    for (const up of [0.45, 1.35]) {
      ball.center.set(this.pos.x, this.pos.y + up * this.size, this.pos.z);
      ball.radius = 0.85 * this.size;
      if (view.intersectsSphere(ball)) return true;
    }
    return false;
  }

  /** Every last corner, for whoever is close enough to see a thumbprint. */
  fine(dist: number): void {
    const { close, near, shade, crisp } = this.coats;
    const by = dist < (this.mesh.geometry === close ? 2.5 : 2.2);
    this.mesh.geometry = by ? close : near;
    this.shade.geometry = by ? crisp : shade;
  }

  /** Forget the past: used when somebody appears out of nowhere. */
  reset(): void {
    this.started = false;
    this.loose = null;
  }

  boneMatrix(b: number): THREE.Matrix4 {
    return (this.bones[b] as THREE.Bone).matrixWorld;
  }

  /** Turned round on the spot, all of a piece, to have a picture taken. Call what comes back to undo it. */
  face(yaw: number): () => void {
    const undo = holding(this.bones);
    const { x, y, z } = this.pos;
    const turn = new THREE.Matrix4().makeRotationY(yaw - this.yaw).premultiply(new THREE.Matrix4().makeTranslation(x, y, z)).multiply(new THREE.Matrix4().makeTranslation(-x, -y, -z));
    for (const b of this.bones) b.matrixWorld.premultiply(turn);
    return undo;
  }

  /** Hands down, whatever was in them put away, and eyes open: for having its portrait done. Call what comes back to undo it. */
  sits(): () => void {
    const undo = holding(this.bones);
    const chest = this.j[BONE.chest] as THREE.Vector3;
    for (const b of [...ARMS, ...FINGERS.flat()]) {
      const j = this.j[b] as THREE.Vector3;
      this.boneMatrix(b).copy(this.boneMatrix(BONE.chest)).multiply(m1.makeTranslation(j.x - chest.x, j.y - chest.y, j.z - chest.z));
    }
    this.boneMatrix(BONE.weapon).copy(this.boneMatrix(BONE.chest)).multiply(NOTHING);
    const head = this.j[BONE.head] as THREE.Vector3;
    for (const b of [BONE.lidL, BONE.lidR]) {
      const j = this.j[b] as THREE.Vector3;
      this.boneMatrix(b).copy(this.boneMatrix(BONE.head)).multiply(m1.makeRotationX(-0.12).setPosition(j.x - head.x, j.y - head.y, j.z - head.z));
    }
    return undo;
  }

  /** How far that arm is from hanging down: nothing, until there is some daylight in under it. */
  private raised(a: number, b: number): number {
    const [p, q] = [this.p[a] as THREE.Vector3, this.p[b] as THREE.Vector3];
    const k = Math.min(1, Math.max(0, ((q.y - p.y) / Math.max(1e-4, p.distanceTo(q)) + 0.5) / 0.7));
    return k * k * (3 - 2 * k);
  }

  /** A joint in the world. */
  joint(b: number, out: THREE.Vector3): THREE.Vector3 {
    return out.copy(this.p[b] as THREE.Vector3).applyMatrix4(this.root);
  }

  /** A point given in rest pose, wherever that bone has taken it. */
  point(b: number, x: number, y: number, z: number, out: THREE.Vector3): THREE.Vector3 {
    const j = this.j[b] as THREE.Vector3;
    return out.set(x - j.x, y - j.y, z - j.z).applyMatrix4(this.boneMatrix(b));
  }

  /** A foot has been put down: where, which way, and which. */
  onPlant: ((x: number, y: number, z: number, yaw: number, side: number) => void) | null = null;

  /** The picture has changed and nobody saw it happen: arms, and whatever is in them, are simply where they ought to be. */
  cut(): void {
    this.jumps = true;
  }

  /** How far through a stride: 0 to 1, left foot landing at 0. */
  stride(dt: number, pos: { x: number; y: number; z: number }, yaw: number, vx: number, vz: number): void {
    const st = this.style;
    const speed = Math.hypot(vx, vz);
    this.speed += (speed - this.speed) * Math.min(1, dt * 14);
    const run = smooth((this.speed - 1.9) / 2.4);
    // Somebody half the size takes twice as many.
    this.phase = (this.phase + (speed * dt) / (lerp(st.walk, st.run, run) * (this.size < 1 ? 0.3 + 0.7 * this.size : 1))) % 1;
    void pos;
    void yaw;
  }

  update(dt: number, pos: { x: number; y: number; z: number }, yaw: number, vx: number, vz: number, ground: (x: number, z: number) => number, wind: THREE.Vector3): void {
    if (!this.started) {
      this.x.set(this.pose.to);
      this.v.fill(0);
      this.hang.fill(0);
      this.hangV.fill(0);
      this.was.set(pos.x, pos.y, pos.z);
      this.speed = Math.hypot(vx, vz);
    }
    // Springs.
    if (dt > 0) {
      const snap = this.pose.snap;
      for (let i = 0; i < N; i++) {
        const w = (EAGER[i] as number) * snap * Math.PI * 2;
        const f = 1 + 2 * dt * (DAMP[i] as number) * w;
        const oo = w * w;
        const h = dt * oo;
        const det = 1 / (f + dt * h);
        const x = this.x[i] as number;
        const v = this.v[i] as number;
        const to = this.pose.to[i] as number;
        this.x[i] = (f * x + dt * v + dt * h * to) * det;
        this.v[i] = (v + h * (to - x)) * det;
      }
    }
    if (this.jumps) {
      this.jumps = false;
      for (let i = 0; i < N; i++)
        if ((i >= C.handL && i < C.footL) || (i >= C.flareL && i <= C.holdR)) {
          this.x[i] = this.pose.to[i] as number;
          this.v[i] = 0;
        }
    }
    this.pos.set(pos.x, pos.y, pos.z);
    this.yaw = yaw;
    const s = this.x;
    const g = (i: number): number => s[i] as number;
    const c = (this.j[BONE.hips] as THREE.Vector3).y;
    // The whole puppet, tipped about its middle.
    this.root.makeRotationY(yaw).setPosition(pos.x, pos.y, pos.z);
    if (Math.abs(g(C.tumble)) > 1e-3 || Math.abs(g(C.sink)) > 1e-3) {
      m1.makeTranslation(0, c + g(C.sink), g(C.slide)).multiply(m2.makeRotationX(g(C.tumble))).multiply(new THREE.Matrix4().makeTranslation(0, -c, 0));
      this.root.multiply(m1);
    }
    if (this.size !== 1) this.root.multiply(m1.makeScale(this.size, this.size, this.size));

    this.walk(dt, pos, yaw, vx, vz, ground);
    this.solve(dt, yaw, wind);
    this.started = true;
    const open = (this.mesh.material as THREE.Material).userData.open as { value: THREE.Vector2 } | undefined;
    open?.value.set(this.raised(BONE.armL, BONE.foreL), this.raised(BONE.armR, BONE.foreR));
  }

  private walk(dt: number, pos: { x: number; y: number; z: number }, yaw: number, vx: number, vz: number, ground: (x: number, z: number) => number): void {
    const st = this.style;
    const speed = Math.hypot(vx, vz);
    const run = smooth((this.speed - 1.9) / 2.4);
    const hipW = Math.abs((this.j[BONE.thighL] as THREE.Vector3).x);
    const leg = this.rest.thigh + this.rest.shin;
    const ankle = this.rest.ankle;
    const rx = Math.cos(yaw);
    const rz = -Math.sin(yaw);
    const fx = Math.sin(yaw);
    const fz = Math.cos(yaw);
    const going = speed > 0.5;
    const amount = smooth((this.speed - 0.35) / 0.9);
    const settle = (x: number, z: number, y: number): number => {
      const h = ground(x, z);
      return Math.abs(h - y) > 0.55 ? y : h;
    };
    if (going) {
      const short = Math.min(1, this.size);
      const stride = lerp(st.walk, st.run, run) * short;
      const duty = lerp(0.62, 0.3, run);
      const reach = Math.min(stride * duty, lerp(0.74, 0.86, run) * leg * short);
      const ux = vx / speed;
      const uz = vz / speed;
      const ahead = ux * fx + uz * fz;
      this.feet.forEach((f, i) => {
        const m = i === 0 ? 1 : -1;
        const t = (this.phase + i * 0.5) % 1;
        let along: number;
        let up = 0;
        let pitch = 0;
        if (t < duty) {
          const k = t / duty;
          along = reach * (0.5 - k);
          pitch = k > 0.6 ? ((k - 0.6) / 0.4) * lerp(0.35, 0.7, run) : k < 0.2 ? -(1 - k / 0.2) * 0.28 * (1 - run * 0.6) : 0;
          up = k > 0.6 ? ((k - 0.6) / 0.4) ** 2 * 0.05 : 0;
          if (!f.told && k > 0.12 && (this.x[C.free] as number) < 0.4) this.onPlant?.(f.at.x, f.at.y, f.at.z, yaw, i);
          f.told ||= k > 0.12;
        } else {
          f.told = false;
          const k = (t - duty) / (1 - duty);
          along = reach * (-0.5 + smooth(k)) - run * 0.3 * Math.sin(Math.PI * k) * (1 - k) * 1.7 + run * 0.12 * Math.sin(Math.PI * k) * k;
          up = 0.05 * (1 - k) + (lerp(0.07, 0.3, run) * st.lift + 0.02) * Math.sin(Math.PI * k ** 0.8);
          pitch = lerp(0.35, 1.15, run) * (1 - k) ** 0.7 * (1 - k) - 0.26 * k;
        }
        if (ahead < 0) pitch *= 0.25;
        const w = hipW * st.wide * lerp(1.15, 0.72, run) * m * short;
        const x = pos.x + ux * along + rx * w;
        const z = pos.z + uz * along + rz * w;
        const y = settle(x, z, pos.y) + up * short;
        const k = this.started ? 1 - Math.exp(-dt * 38) : 1;
        f.at.x += (x - f.at.x) * k;
        f.at.y += (y - f.at.y) * k;
        f.at.z += (z - f.at.z) * k;
        if (Math.hypot(f.at.x - x, f.at.z - z) > 0.8) f.at.set(x, y, z);
        f.pitch += (pitch - f.pitch) * k;
        f.yaw = yaw + m * (st.toes * (1 - run * 0.7) + 1.25 * this.turnout);
        f.step = -1;
      });
      const beat = this.phase * Math.PI * 4;
      this.bob = amount * st.bounce * lerp(0.022 * Math.cos(beat - duty * Math.PI * 2 + Math.PI), 0.05 * Math.cos(beat - 0.3 * Math.PI * 2 + Math.PI), run);
      this.sway = amount * st.sway * 0.03 * Math.sin(this.phase * Math.PI * 2 + 0.9) * (1 - run * 0.6);
      this.twist = amount * lerp(0.14, 0.24, run) * Math.cos(this.phase * Math.PI * 2 + 0.4) * Math.sign(ahead || 1);
    } else {
      const k = 1 - Math.exp(-dt * 12);
      this.bob -= this.bob * k;
      this.sway -= this.sway * k;
      this.twist -= this.twist * k;
      const [l, r] = this.feet;
      this.feet.forEach((f, i) => {
        const m = i === 0 ? 1 : -1;
        const w = hipW * st.wide * 1.35 * m * Math.min(1, this.size);
        const stagger = 0.055 * m * Math.min(1, this.size);
        const x = pos.x + rx * w + fx * stagger;
        const z = pos.z + rz * w + fz * stagger;
        const want = yaw + m * (st.toes * 1.5 + 1.25 * this.turnout);
        if (!this.started) {
          f.at.set(x, settle(x, z, pos.y), z);
          f.yaw = want;
          f.pitch = 0;
          f.step = -1;
          return;
        }
        const other = f === l ? r : l;
        const off = Math.hypot(f.at.x - x, f.at.z - z);
        const turned = Math.abs(wrap(want - f.yaw));
        if (f.step < 0 && other.step < 0 && (off > 0.13 || turned > 0.42)) {
          f.step = 0;
          f.from.copy(f.at);
          f.fromYaw = f.yaw;
        }
        if (f.step >= 0) {
          f.step = Math.min(1, f.step + dt / (off > 0.4 ? 0.13 : 0.19));
          const t = smooth(f.step);
          const y = settle(x, z, pos.y);
          f.at.set(lerp(f.from.x, x, t), lerp(f.from.y, y, t) + Math.sin(Math.PI * f.step) * 0.055 * st.lift, lerp(f.from.z, z, t));
          f.yaw = f.fromYaw + wrap(want - f.fromYaw) * t;
          f.pitch = Math.sin(Math.PI * f.step) * 0.28;
          if (f.step >= 1) {
            f.step = -1;
            if ((this.x[C.free] as number) < 0.4) this.onPlant?.(x, y, z, f.yaw, i);
          }
        } else {
          f.at.y += (settle(f.at.x, f.at.z, pos.y) - f.at.y) * k;
          f.pitch -= f.pitch * k;
        }
      });
    }
    void ankle;
  }

  private child(b: number, parent: number, turn: THREE.Quaternion | null): void {
    const p = this.p[b] as THREE.Vector3;
    const q = this.q[b] as THREE.Quaternion;
    const pq = this.q[parent] as THREE.Quaternion;
    p.copy(this.j[b] as THREE.Vector3)
      .sub(this.j[parent] as THREE.Vector3)
      .applyQuaternion(pq)
      .add(this.p[parent] as THREE.Vector3);
    q.copy(pq);
    if (turn) q.multiply(turn);
  }

  private solve(dt: number, yaw: number, wind: THREE.Vector3): void {
    const s = this.x;
    const g = (i: number): number => s[i] as number;
    const P = this.p;
    const Q = this.q;
    const J = this.j;
    const free = clamp(g(C.free), 0, 1);
    const live = 1 - free;
    const turn = (p: number, y: number, r: number, out = q1): THREE.Quaternion => out.setFromEuler(euler.set(p, y, r, 'YXZ'));

    const hips = P[BONE.hips] as THREE.Vector3;
    hips.copy(J[BONE.hips] as THREE.Vector3);
    hips.x += g(C.hip) + this.sway * live;
    hips.y += g(C.hip + 1) + this.bob * live;
    hips.z += g(C.hip + 2);
    turn(g(C.hipR), g(C.hipR + 1) + this.twist * live, g(C.hipR + 2) - this.sway * 1.2 * live, Q[BONE.hips] as THREE.Quaternion);
    const sp = g(C.spine);
    const sy = g(C.spine + 1) - this.twist * 1.9 * live;
    const sr = g(C.spine + 2) + this.sway * 2 * live;
    this.child(BONE.spine, BONE.hips, turn(sp * 0.45, sy * 0.45, sr * 0.5));
    this.child(BONE.chest, BONE.spine, turn(sp * 0.55, sy * 0.55, sr * 0.5));
    // The head is told where to look, not how far to turn, so it stays on its mark while the body works.
    const carried = (g(C.hipR + 1) + this.twist * live + sy) * 1;
    const leaned = g(C.hipR) + sp;
    const hy = clamp(g(C.head + 1) - carried, -1.25, 1.25);
    const hp = clamp(g(C.head) - leaned * 0.85, -0.95, 0.9);
    const hr = g(C.head + 2) - sr * 0.6;
    this.child(BONE.neck, BONE.chest, turn(hp * 0.4, hy * 0.4, hr * 0.4));
    this.child(BONE.head, BONE.neck, turn(hp * 0.6, hy * 0.6, hr * 0.6));
    this.child(BONE.jaw, BONE.head, turn(g(C.jaw), 0, 0));
    this.child(BONE.brow, BONE.head, turn(g(C.brow) * -0.25, 0, 0));
    (P[BONE.brow] as THREE.Vector3).add(a1.set(0, g(C.brow) * 0.014, 0).applyQuaternion(Q[BONE.head] as THREE.Quaternion));
    const inv = this.inverse.copy(this.root).invert();
    const look = a1.copy(this.gaze).applyMatrix4(inv);
    for (const [e, l] of [
      [BONE.eyeL, BONE.lidL],
      [BONE.eyeR, BONE.lidR],
    ] as const) {
      this.child(e, BONE.head, null);
      const d = a2.copy(look).sub(P[e] as THREE.Vector3).applyQuaternion(q2.copy(Q[BONE.head] as THREE.Quaternion).invert());
      let ey = clamp(Math.atan2(d.x, d.z), -0.5, 0.5);
      const ep = clamp(-Math.atan2(d.y, Math.hypot(d.x, d.z)), -0.4, 0.35);
      // From the side there would be nothing but white. A puppet's eyes are always turned a little towards whoever is watching.
      const from = b1.copy(Body.lens).applyMatrix4(inv).sub(P[e] as THREE.Vector3).applyQuaternion(q2);
      const side = Math.atan2(from.x, from.z);
      if (Math.abs(side) < 2.2) ey += Math.sign(side - ey) * clamp(Math.abs(side - ey) - 0.5, 0, 0.55);
      (Q[e] as THREE.Quaternion).multiply(turn(ep, ey, 0));
      // Wherever it is looking, half of what it is looking with can be seen. Except to blink.
      // Any further shut than that, and they come out the other side.
      const lid = Math.min(SHUT, g(C.lid) + ep * 0.45);
      this.child(l, BONE.head, turn(lid > 0.62 ? lid : Math.min(lid, ep + 0.03), 0, 0));
    }

    // The shaft first, since hands go to it.
    const w = P[BONE.weapon] as THREE.Vector3;
    const wq = Q[BONE.weapon] as THREE.Quaternion;
    const dir = b1.set(g(C.dir), g(C.dir + 1), g(C.dir + 2)).normalize();
    w.set(g(C.shaft), g(C.shaft + 1), g(C.shaft + 2));
    this.aim(dir, g(C.roll), wq);
    if (this.sling && g(C.carry) < 0.999) {
      const k = clamp(g(C.carry), 0, 1);
      const bq = Q[this.sling.bone] as THREE.Quaternion;
      const bp = a2
        .copy(this.sling.at)
        .sub(J[this.sling.bone] as THREE.Vector3)
        .applyQuaternion(bq)
        .add(P[this.sling.bone] as THREE.Vector3);
      const sq = q2.copy(bq).multiply(this.sling.q);
      w.lerp(bp, 1 - k);
      wq.slerp(sq, 1 - k);
    }

    // Arms.
    for (let i = 0; i < 2; i++) {
      const m = i === 0 ? 1 : -1;
      const arm = i === 0 ? BONE.armL : BONE.armR;
      const fore = i === 0 ? BONE.foreL : BONE.foreR;
      const hand = i === 0 ? BONE.handL : BONE.handR;
      this.child(arm, BONE.chest, null);
      const S = P[arm] as THREE.Vector3;
      const lift = g(C.shrug) * 0.05;
      S.add(a1.set(-m * lift * 0.3, lift, 0).applyQuaternion(Q[BONE.chest] as THREE.Quaternion));
      const hold = clamp(g(i === 0 ? C.holdL : C.holdR), 0, 1);
      const more = this.swell?.[arm] ?? 1;
      const flare = clamp(g(i === 0 ? C.flareL : C.flareR), 0, 1.4);
      const wantFree = a3.set(g(i === 0 ? C.handL : C.handR), g((i === 0 ? C.handL : C.handR) + 1), g((i === 0 ? C.handL : C.handR) + 2)).clone();
      const pole = new V3(m * lerp(0.42, 1.1, flare), lerp(-0.45, 0.12, flare), lerp(-0.85, -0.35, flare)).applyQuaternion(Q[BONE.chest] as THREE.Quaternion);
      const shaftAt = new V3(0, i === 0 ? this.pose.gripL : this.pose.gripR, 0).applyQuaternion(wq).add(w);
      const axis = new V3(0, 1, 0).applyQuaternion(wq);
      const target = new V3();
      const el = this.elbow[i] as THREE.Vector3;
      if (!this.started) el.copy(S).addScaledVector(Y, -this.rest.upper);
      const hq = Q[hand] as THREE.Quaternion;
      const gripQ = new Q4();
      for (let pass = 0; pass < 2; pass++) {
        target.copy(wantFree);
        if (hold > 0.001) {
          // Fingers wrap across the shaft, whichever way the forearm comes at it.
          const f = b2.copy(shaftAt).sub(el).normalize();
          const across = f.addScaledVector(axis, -f.dot(axis));
          if (across.lengthSq() < 0.02) across.copy(pole).addScaledVector(axis, -pole.dot(axis));
          across.normalize();
          frameTurn(this.armD[i] as THREE.Vector3, Z, across, axis, gripQ);
          const back = new V3(-(this.armD[i] as THREE.Vector3).y * m, (this.armD[i] as THREE.Vector3).x * m, 0);
          const wrist = new V3().copy(this.armD[i] as THREE.Vector3).multiplyScalar(0.088).addScaledVector(back, -0.018).applyQuaternion(gripQ);
          target.lerp(new V3().copy(shaftAt).sub(wrist), hold);
        }
        const to = new V3().subVectors(target, S);
        const L1 = this.rest.upper * more;
        const L2 = this.rest.fore * more;
        const far = Math.min(to.length(), (L1 + L2) * 0.995);
        const dirT = to.normalize();
        const cos = clamp((L1 * L1 + far * far - L2 * L2) / (2 * L1 * Math.max(0.05, far)), -1, 1);
        const side = new V3().copy(pole).addScaledVector(dirT, -pole.dot(dirT)).normalize();
        el.copy(S).addScaledVector(dirT, L1 * cos).addScaledVector(side, L1 * Math.sqrt(Math.max(0, 1 - cos * cos)));
        target.copy(S).addScaledVector(dirT, far);
      }
      const up = new V3().subVectors(el, S);
      const down = new V3().subVectors(target, el);
      const n = new V3().crossVectors(new V3().subVectors(target, S), new V3().subVectors(el, S)).normalize();
      if (n.lengthSq() < 0.5) n.copy(this.armN[i] as THREE.Vector3);
      n.multiplyScalar(1);
      frameTurn(this.armD[i] as THREE.Vector3, this.armN[i] as THREE.Vector3, up, n, Q[arm] as THREE.Quaternion);
      frameTurn(this.armD[i] as THREE.Vector3, this.armN[i] as THREE.Vector3, down, n, Q[fore] as THREE.Quaternion);
      (P[fore] as THREE.Vector3).copy(el);
      (P[hand] as THREE.Vector3).copy(target);
      hq.copy(Q[fore] as THREE.Quaternion);
      if (hold > 0.001) hq.slerp(gripQ, hold);
      const lies = this.palms?.[i as 0 | 1];
      if (lies && lies.k > 0.001) {
        const back = new V3(-(this.armD[i] as THREE.Vector3).y * m, (this.armD[i] as THREE.Vector3).x * m, 0);
        hq.slerp(frameTurn(this.armD[i] as THREE.Vector3, back, lies.d, b2.copy(lies.n).negate(), gripQ), lies.k);
      }
      // A finger is on its way to something, whatever the arm has had to do to get it there. That is what a wrist is for.
      const pointing = this.finger[i as 0 | 1];
      if (pointing > 0.01) {
        const back = new V3(-(this.armD[i] as THREE.Vector3).y * m, (this.armD[i] as THREE.Vector3).x * m, 0);
        hq.slerp(frameTurn(this.armD[i] as THREE.Vector3, back, new V3(...this.pose.aim), new V3(m * 0.6, 0.8, 0), gripQ), 0.9 * pointing);
      }
      // Shut on whatever is in it, half shut on nothing by somebody running, and open for being held up, or laid on something.
      const e = i as 0 | 1;
      this.shown[e] += ((hold > 0.5 ? 0 : this.pose.open) - this.shown[e]) * (dt > 0 && this.started ? 1 - Math.exp(-dt * 11) : 1);
      const shown = this.shown[e] * (1 - pointing);
      if (shown > 0.01) {
        // The back of it is what everybody else gets.
        const back = new V3(-(this.armD[i] as THREE.Vector3).y * m, (this.armD[i] as THREE.Vector3).x * m, 0);
        hq.slerp(frameTurn(this.armD[i] as THREE.Vector3, back, new V3(m * 0.4, 0.78, 0.42), new V3(m * 0.12, -0.45, 0.9), gripQ), 0.85 * shown);
      }
      const lifted = smooth((down.y / Math.max(1e-4, down.length()) + 0.45) / 0.8);
      const shut = hold > 0.5 ? 1 : lerp(0.1 + 0.55 * smooth((this.speed - 1.9) / 2.4), -1, Math.max(lifted, lies?.k ?? 0, shown));
      const out = this.pose.points === m && hold <= 0.5 ? 1 : 0;
      const quick = dt > 0 && this.started ? 1 - Math.exp(-dt * 15) : 1;
      this.fist[e] += (shut - this.fist[e]) * quick;
      this.finger[e] += (out - this.finger[e]) * quick;
      const [k, o] = [this.fist[e], this.finger[e]];
      const [low, high] = k < 0 ? [k * 0.16, k * 0.46] : [k * 1.0, k * 1.3];
      const [index, hook, tips, curl] = FINGERS[e];
      this.child(index, hand, q1.setFromAxisAngle(Z, -m * lerp(low, -0.1, o)));
      this.child(hook, index, q1.setFromAxisAngle(Z, -m * lerp(high, -0.44, o)));
      this.child(tips, hand, q1.setFromAxisAngle(Z, -m * lerp(low, 1.15, o)));
      this.child(curl, tips, q1.setFromAxisAngle(Z, -m * lerp(high, 1.45, o)));
    }

    // Legs. Planted feet stay where they are in the world whatever the hips are doing.
    this.feet.forEach((f, i) => {
      const m = i === 0 ? 1 : -1;
      const thigh = i === 0 ? BONE.thighL : BONE.thighR;
      const shin = i === 0 ? BONE.shinL : BONE.shinR;
      const foot = i === 0 ? BONE.footL : BONE.footR;
      this.child(thigh, BONE.hips, null);
      const S = P[thigh] as THREE.Vector3;
      const at = new V3(f.at.x, f.at.y, f.at.z).applyMatrix4(inv);
      const fy = wrap(f.yaw - yaw);
      const plantQ = new Q4().setFromEuler(new THREE.Euler(f.pitch, fy, 0, 'YXZ'));
      // Heel off the ground turns the foot about its toes.
      at.add(new V3(0, this.rest.ankle, 0).applyQuaternion(plantQ)).add(new V3(0, Math.max(0, Math.sin(f.pitch)) * 0.1, 0));
      if (free > 0.001) at.lerp(new V3(g(i === 0 ? C.footL : C.footR), g((i === 0 ? C.footL : C.footR) + 1), g((i === 0 ? C.footL : C.footR) + 2)), free);
      const to = at.clone().sub(S);
      const L1 = this.rest.thigh;
      const L2 = this.rest.shin;
      const far = Math.min(to.length(), (L1 + L2) * 0.998);
      const dirT = to.normalize();
      const pole = new V3(m * 0.12 + Math.sin(fy * live) * 0.6, 0.05 + this.knees, 1).applyQuaternion(Q[BONE.hips] as THREE.Quaternion);
      const cos = clamp((L1 * L1 + far * far - L2 * L2) / (2 * L1 * Math.max(0.05, far)), -1, 1);
      const side = pole.addScaledVector(dirT, -pole.dot(dirT)).normalize();
      const knee = new V3().copy(S).addScaledVector(dirT, L1 * cos).addScaledVector(side, L1 * Math.sqrt(Math.max(0, 1 - cos * cos)));
      const end = new V3().copy(S).addScaledVector(dirT, far);
      const up = new V3().subVectors(knee, S);
      const down = new V3().subVectors(end, knee);
      const n = new V3().crossVectors(dirT, side);
      const d0 = b2.set(0, -1, 0).clone();
      const n0 = new V3(-1, 0, 0);
      frameTurn(d0, n0, up, n, Q[thigh] as THREE.Quaternion);
      frameTurn(d0, n0, down, n, Q[shin] as THREE.Quaternion);
      (P[shin] as THREE.Vector3).copy(knee);
      (P[foot] as THREE.Vector3).copy(end);
      const fq = Q[foot] as THREE.Quaternion;
      fq.copy(plantQ);
      if (free > 0.001) fq.slerp(new Q4().copy(Q[shin] as THREE.Quaternion).multiply(turn(0.32, m * (this.flop[i as 0 | 1]), -m * this.soles * (1 - Math.min(1, Math.abs(this.flop[i as 0 | 1]))))), free);
    });

    this.drape(dt, yaw, wind);

    for (let i = 0; i < BONES; i++) {
      const b = (this.bones[i] as THREE.Bone).matrixWorld;
      if (i === BONE.weapon) this.held.compose(P[i] as THREE.Vector3, Q[i] as THREE.Quaternion, a1.set(1, 1, 1)).premultiply(this.root);
      if (i === BONE.weapon && this.loose) {
        b.compose(this.loose.p, this.loose.q, a1.set(1, 1, 1));
        continue;
      }
      const coat = i >= BONE.coatFL && i <= BONE.coatBR ? i - BONE.coatFL : -1;
      const leg = i === BONE.thighL ? this.slim[0] : i === BONE.thighR ? this.slim[1] : 1;
      const [wide, short, thin] = coat < 0 ? [leg, 1, leg] : [this.narrow[coat] as number, this.tall[coat] as number, this.thin[coat] as number];
      b.compose(P[i] as THREE.Vector3, Q[i] as THREE.Quaternion, a1.set(wide, short, thin).multiplyScalar(this.swell?.[handBone(i)] ?? 1)).premultiply(this.root);
      if (i === BONE.weapon && this.away && this.away.k > 0) {
        b.decompose(a2, q1, a1);
        b.compose(a2.lerp(this.away.p, this.away.k), q1.slerp(this.away.q, this.away.k), a1.set(1, 1, 1));
      }
    }
    (this.mesh.boundingSphere as THREE.Sphere).center.set(this.pos.x, this.pos.y + 0.9, this.pos.z);
  }

  private aim(dir: THREE.Vector3, roll: number, out: THREE.Quaternion): void {
    // Business end along `dir`, tines or blade facing down and forward.
    const ref = Math.abs(dir.y) > 0.92 ? Z : b3.set(0, -1, 0);
    const z = a3.copy(ref).addScaledVector(dir, -ref.dot(dir)).normalize();
    const x = a2.crossVectors(dir, z);
    m1.makeBasis(x, dir, z);
    out.setFromRotationMatrix(m1);
    if (roll !== 0) out.multiply(q2.setFromAxisAngle(Y, roll));
  }

  /** Everything that hangs swings after the thing it hangs from. */
  private drape(dt: number, yaw: number, wind: THREE.Vector3): void {
    const P = this.p;
    const Q = this.q;
    const world = this.joint(BONE.hips, a1);
    if (dt > 0) {
      const vx = clamp((world.x - this.was.x) / dt, -14, 14);
      const vy = clamp((world.y - this.was.y) / dt, -14, 14);
      const vz = clamp((world.z - this.was.z) / dt, -14, 14);
      this.vel.lerp(a2.set(vx, vy, vz), 1 - Math.exp(-dt * 18));
    }
    this.was.copy(world);
    const c = Math.cos(yaw);
    const s = Math.sin(yaw);
    // Air moving past, in the body's own space.
    const ax = wind.x * 0.55 - this.vel.x;
    const az = wind.z * 0.55 - this.vel.z;
    const lx = ax * c - az * s;
    const lz = ax * s + az * c;
    const fall = clamp(-this.vel.y, -4, 9);
    const step = Math.min(dt, 1 / 30);
    const swing = (i: number, to: number, hz: number, damp: number): number => {
      const w = hz * Math.PI * 2;
      const f = 1 + 2 * step * damp * w;
      const h = step * w * w;
      const det = 1 / (f + step * h);
      const x = this.hang[i] as number;
      const v = this.hangV[i] as number;
      this.hang[i] = (f * x + step * v + step * h * to) * det;
      this.hangV[i] = (v + h * (to - x)) * det;
      return this.hang[i] as number;
    };
    const knee = (b: number): { p: number; r: number } => {
      const d = a3.set(0, -1, 0).applyQuaternion(Q[b] as THREE.Quaternion).applyQuaternion(q2.copy(Q[BONE.hips] as THREE.Quaternion).invert());
      return { p: Math.atan2(d.z, -d.y), r: Math.atan2(d.x, -d.y) };
    };
    this.wrap += (this.pose.tuck - this.wrap) * (dt > 0 ? 1 - Math.exp(-dt * 26) : 1);
    const wrapped = this.wrap;
    const kl = knee(BONE.thighL);
    const kr = knee(BONE.thighR);
    // Forward swing is a negative turn about x.
    const coat = (b: number, i: number, side: number, front: boolean, k: { p: number; r: number }): void => {
      const air = clamp(lz * 0.062, -0.75, 0.75);
      const flare = clamp(fall * 0.1, 0, 0.95);
      let p = air + (front ? flare : -flare);
      // A leg pushes its own corner of the coat ahead of it, or drags it back.
      if (front) p = Math.max(p, k.p * 0.92 + 0.03);
      else p = Math.min(p, k.p * 0.75 - 0.02);
      p = clamp(p, front ? -0.2 : -1.35, front ? 1.35 : 0.25);
      p = lerp(p, front ? 1.75 : 1.02, wrapped);
      const r = lerp(clamp(lx * 0.05 + side * flare * 0.8 + k.r * 0.35 * (front ? 1 : 0.4), -0.8, 0.8), -side * 0.22, wrapped);
      const quick = 1 + wrapped * 1.6;
      const pp = swing(i, p, (front ? 5.2 : 3) * quick, front ? 0.62 : 0.4 + wrapped * 0.4);
      const rr = swing(i + 1, r, 2.8, 0.4);
      this.child(b, BONE.hips, q1.setFromEuler(euler.set(-pp, 0, rr, 'XYZ')));
    };
    coat(BONE.coatFL, 0, 1, true, kl);
    coat(BONE.coatFR, 2, -1, true, kr);
    coat(BONE.coatBL, 4, 1, false, kl);
    coat(BONE.coatBR, 6, -1, false, kr);
    this.lapped = this.started || dt > 0 ? this.lapped + (this.lap - this.lapped) * (dt > 0 && this.started ? 1 - Math.exp(-dt * 9) : 1) : this.lap;
    if (this.hem !== null) this.settle(this.hem, this.lapped);
    // The long end of a hood: streams behind, slaps round on a stop.
    const tp = swing(8, clamp(-lz * 0.1 - fall * 0.09, -0.25, 1.25), 2.1, 0.3);
    const tr = swing(9, clamp(lx * 0.075, -0.8, 0.8), 1.9, 0.28);
    const [root, bend] = this.style.tail ?? [0, 0];
    this.child(BONE.tail, this.style.nape ? BONE.chest : BONE.head, q1.setFromEuler(euler.set(tp * 0.6 - root, 0, tr * 0.6, 'XYZ')));
    const tp2 = swing(10, clamp(tp * 1.15 + fall * -0.05, -0.5, 1.45), 1.6, 0.26);
    const tr2 = swing(11, tr * 1.2, 1.5, 0.26);
    this.child(BONE.tail2, BONE.tail, q1.setFromEuler(euler.set(tp2 * 0.8 - bend, 0, tr2 * 0.8, 'XYZ')));
    void P;
  }

  /**
   * Skirts, on somebody who is sitting down: over the knee and then straight down from it, instead of straight
   * out in front like a tray. Whatever is too long for how low they are is gathered up rather than let into the ground.
   */
  private settle(hem: number, lap: number): void {
    const P = this.p;
    const Q = this.q;
    const J = this.j;
    for (let i = 0; i < 4; i++) {
      const b = BONE.coatFL + i;
      const front = i < 2;
      const at = P[b] as THREE.Vector3;
      const was = J[b] as THREE.Vector3;
      let short = clamp((at.y - 0.035) / Math.max(0.05, was.y - hem), 0.2, 1);
      this.thin[i] = this.narrow[i] = 1;
      if (front) this.slim[i as 0 | 1] = 1;
      if (front && lap > 0.002) {
        const shin = i === 0 ? BONE.shinL : BONE.shinR;
        const [now, then] = [P[shin] as THREE.Vector3, J[shin] as THREE.Vector3];
        const ends = this.front[i as 0 | 1];
        if (this.sprawls || (!this.drapes && then.y - ends < KNEE_LENGTH && was.y - ends > 0.72 * (was.y - then.y))) {
          // One that only comes down to the knee lies along the leg as far as that, and falls away to either side of it.
          const hip = i === 0 ? BONE.thighL : BONE.thighR;
          const along = a2.copy(now).sub(P[hip] as THREE.Vector3).normalize();
          const made = a4.copy(then).sub(J[hip] as THREE.Vector3).normalize();
          q2.setFromUnitVectors(made, along).multiply(q1.setFromAxisAngle(Y, i === 0 ? 0.95 : -0.95));
          (Q[b] as THREE.Quaternion).slerp(q2, lap * 0.97);
          at.y += 0.045 * lap;
          this.thin[i] = lerp(1, 0.36, lap);
          this.narrow[i] = lerp(1, 0.64, lap);
          this.slim[i as 0 | 1] = lerp(1, 0.6, lap);
          // As far as the knee, and over the end of it.
          this.tall[i] = lerp(short, Math.min(1, (was.y - then.y + 0.07) / (was.y - ends)) * this.gathered, lap);
          continue;
        }
        const top = now.y + 0.085;
        if (this.drapes) this.slim[i as 0 | 1] = lerp(1, 0.55, lap);
        // A jersey only gets as far as the lap, and lies in it.
        const over = smooth(((was.y - hem) / Math.max(0.05, was.y - then.y) - 0.6) / 0.35);
        const s = clamp((top - 0.035) / Math.max(0.05, then.y - hem), 0.12, 1);
        a2.set(was.x + now.x - then.x, top + s * (was.y - then.y), was.z + now.z - then.z);
        at.lerp(a2, lap * over);
        (Q[b] as THREE.Quaternion).slerp(q2.setFromEuler(euler.set(-0.1 * (1 - over), 0, 0, 'XYZ')), lap * 0.94);
        // One that stops short of the lap is tugged up clear of it, or it lies there like a tray.
        short = lerp(short, lerp(0.34, s, over), lap);
      } else if (!front && lap > 0.002 && this.seat > 0) {
        // Out over the back of whatever it is, and down behind.
        const [out, wide] = this.bench ? [0.5, 0.05] : [0.1, -0.06];
        (Q[b] as THREE.Quaternion).slerp(q2.setFromEuler(euler.set(out, 0, i === 2 ? wide : -wide, 'XYZ')), lap * 0.94);
        if (this.bench) short = lerp(short, 0.55, lap);
      }
      this.tall[i] = short;
    }
  }

  /** Lets go of whatever was being held, with a spin. */
  drop(v: THREE.Vector3, w: THREE.Vector3): void {
    const m = this.boneMatrix(BONE.weapon);
    const p = new V3();
    const q = new Q4();
    m.decompose(p, q, new V3());
    this.loose = { p, q, v: v.clone(), w: w.clone(), rest: false };
  }

  /** Falls, bounces once, lies flat. */
  fallLoose(dt: number, ground: (x: number, z: number) => number, ends: readonly [number, number]): boolean {
    const l = this.loose;
    if (!l || l.rest) return false;
    l.v.y -= 15 * dt;
    l.p.addScaledVector(l.v, dt);
    q1.setFromEuler(euler.set(l.w.x * dt, l.w.y * dt, l.w.z * dt, 'XYZ'));
    l.q.premultiply(q1).normalize();
    const up = a1.set(0, 1, 0).applyQuaternion(l.q);
    const lo = Math.min(l.p.y + up.y * ends[0], l.p.y + up.y * ends[1]);
    const h = ground(l.p.x, l.p.z) + 0.025;
    if (lo > h || l.v.y > 0) return false;
    l.p.y += h - lo;
    const hard = -l.v.y;
    l.v.multiplyScalar(0.4);
    l.v.y = hard * 0.22;
    l.w.multiplyScalar(0.4);
    const flatQ = q1.setFromUnitVectors(up, a2.set(up.x, 0, up.z).normalize());
    l.q.premultiply(q2.identity().slerp(flatQ, 0.5));
    if (Math.abs(up.y) < 0.05 && hard < 1.2) {
      l.q.premultiply(flatQ);
      l.p.y = h;
      l.rest = true;
    }
    return hard > 1.5;
  }
}

export { C as CHANNEL, X as AXIS_X };
