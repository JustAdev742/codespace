// The first thing there is: two hands, and wet clay, and somebody across the wheel who is humming. This is all of it
// that anybody can see. What happens is decided in `sim/clay.ts`.

import * as THREE from 'three';
import type { Input } from '../input/input.ts';
import type { Pose } from '../render/body.ts';
import { SoulActor } from '../render/souls.ts';
import { BAND, WetBell, ringAt, ringUp, stamp } from '../render/clay.ts';
import { Flames } from '../render/fire.ts';
import { Hands, between, grip, type Grip } from '../render/hands.ts';
import { night, paint } from '../render/paint.ts';
import type { Print } from '../render/post.ts';
import { GOLD_LAYER, SHADE_LAYER } from '../render/set.ts';
import { LANTERN, RACK, STAMP, STOOL } from '../sculpt/bench.ts';
import type { Job, Made, Puppet } from '../sculpt/jobs.ts';
import { BONE } from '../sculpt/rig.ts';
import { BENCH, type ThingName } from '../sculpt/things.ts';
import { geometryOf, isPuppet, sculptAll } from '../sculpt/workshop.ts';
import { COLUMNS, NOTHING, RACKED, ROWS, WHEN, lifted, lump, stepClay, type Touch } from '../sim/clay.ts';
import { idOf, makeSoul } from '../sim/souls.ts';
import type { World } from '../sim/types.ts';
import { clamp, lerp, smooth } from '../sim/vec.ts';
import { page } from '../ui/page.ts';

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
/** Everything on the rack, edge to edge. */
const HIGH = STAMP.down * ROWS;
const WIDE = STAMP.across * COLUMNS;

const at = view([0, 1.27, 0.82], [0.0, 0.87, -0.12], 53);
const her = view([0.0, 1.21, 0.76], [0.08, 1.07, -0.8], 44);
const lean = view([0.02, 1.09, 0.62], [0, 0.735, 0.17], 45);
const near = view([0.045, 0.95, 0.6], [0, 0.738, 0.2], 27);

export class ClayRoom {
  readonly scene = new THREE.Scene();
  readonly cam = new THREE.PerspectiveCamera(56, 1.78, 0.05, 40);
  readonly clay = lump();
  /** How well the lamp has taken, from 0 to 1. */
  lit = 0;
  readonly stats = { calls: 0, triangles: 0 };
  private readonly bell = new WetBell(SHADE_LAYER);
  private readonly hands: Hands;
  private readonly wheel = new THREE.Group();
  private readonly marl: SoulActor;
  private readonly soul = makeSoul('marl', { x: STOOL.x, z: STOOL.z, yaw: 0, seat: STOOL.seat }, 'sit');
  private readonly rack = new THREE.Group();
  private readonly stamps: THREE.Mesh[] = [];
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

  constructor(made: ClayCast) {
    const { scene } = this;
    scene.background = new THREE.Color('#0a090c');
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
    put('clayroom', scene);
    put('clayleft', scene);
    put('claywheel', this.wheel);
    put('clayrack', this.rack);
    this.wheel.add(this.bell.group);
    this.rack.position.copy(WALL);
    this.rack.rotation.y = RACK.yaw;
    const lantern = new THREE.Group();
    put('claylamp', lantern);
    lantern.position.set(LANTERN.x, LANTERN.y, LANTERN.z);
    this.hands = new Hands(made.hands, paint({ solid: true, kept: true, figure: 0.6 }), SHADE_LAYER);
    RACKED.forEach((name, i) => {
      const m = new THREE.Mesh(stamp(name, i), plain);
      m.receiveShadow = true;
      this.stamps.push(m);
      this.rack.add(m);
    });
    this.gap.castShadow = true;
    this.gap.layers.set(SHADE_LAYER);
    this.rack.add(this.gap);
    this.marl = new SoulActor(made.marl, paint({ key: 'puppet', figure: 0.75 }), plain, 'marl', {}, SHADE_LAYER);
    this.marl.habit = ({ q, low, t, loud }) => this.busy(q, low, t, loud);
    scene.add(this.wheel, this.rack, lantern, this.hands.group, ...this.marl.body.parts, this.flame.mesh, this.flame.solid);
    this.lights();
    this.cam.layers.enable(GOLD_LAYER);
    this.nowhere = { t: 0, ground: () => 0, country: null, first: null, heroes: [], people: [] } as unknown as World;
    this.aim(0, true);
    const [r, l] = this.want();
    between(r, r, 0, this.now[0]);
    between(l, l, 0, this.now[1]);
    this.update(0, NOTHING);
  }

  /** The same lamps as everywhere else, and as many of them: whatever can be painted by those can be painted by these. */
  private lights(): void {
    const { fire, lamp, fill, rim, dusk, sky, scene } = this;
    const cast = (l: THREE.DirectionalLight | THREE.PointLight | THREE.SpotLight, size: number, bias: number, normalBias: number, from: number): void => {
      l.castShadow = true;
      l.shadow.mapSize.set(size, size);
      l.shadow.bias = -bias;
      l.shadow.normalBias = normalBias;
      l.shadow.radius = 2.2;
      l.shadow.camera.near = from;
      l.shadow.camera.layers.set(SHADE_LAYER);
      l.shadow.autoUpdate = false;
    };
    cast(dusk, 1024, 0.0012, 0.03, 0.5);
    dusk.position.set(3, 4, 3);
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
  }

  // ------------------------------------------------------------------ where everything ought to be

  private readonly quat = new THREE.Quaternion();
  private readonly p = new V3();
  private readonly q = new V3();
  private readonly held = { pos: new V3(), quat: new THREE.Quaternion() };

  /** Round the side of the clay with the flat of a hand, at some place up it, so far round from the front. */
  private wrap(v: number, round: number, tilt: number, off: number, thumb: readonly [number, number, number]): Grip {
    const g = grip();
    const r = ringAt(v);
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
    by(0.104, -0.034, -0.012, g.at).add(this.p.set(pos.x * m, pos.y, pos.z));
    by(-0.62, 0.5, -0.6, g.along).normalize();
    by(-0.66, 0.1, 0.72, g.palm).normalize();
    g.elbow.set(0.36, 0.62, 0.72);
    g.curve = 6;
    g.bend = 0.3;
    g.thumb = [0.25, 0.75, 0.5];
    if (push <= 0) return g;
    // Leaning on it: thumbs along it from either end until they meet, and the rest of both hands up the clay.
    const l = this.clay.lean;
    const b = this.wrap(ringSpot - 0.012, 0.5 - 0.015 * l, 1.2, 0.012 - 0.008 * l, [-0.66, 0.16 + 0.1 * l, 0.1 + 0.22 * l]);
    b.elbow.set(0.29, 0.56, 0.8);
    b.fan = 0.02;
    return between(g, b, push, g);
  }

  /** Both hands, the right one first, and the left one as if it were the right. */
  private want(): [Grip, Grip] {
    const c = this.clay;
    const wave = Math.sin(this.t * 1.9);
    if (c.stage === 'work') {
      const v = lerp(0.075, 0.815, c.hand);
      const top = smooth((v - 0.66) / 0.15);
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
    const mesh = this.stamps[c.taken] as THREE.Mesh;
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

  /** How much of the wall there is room for, and still be able to read it. */
  private shown(): { high: number; wide: number } {
    const aspect = this.cam.aspect;
    const all = Math.max(HIGH * 1.13, (WIDE * 1.09) / aspect);
    const high = Math.min(all, Math.max(0.2, page.h / 780));
    return { high, wide: high * aspect };
  }

  private aim(dt: number, at_once = false): void {
    const c = this.clay;
    const wander = (k: number): number => Math.sin(this.t * (0.31 + k * 0.13) + k * 2.1);
    let to: View;
    let hz = 0.62;
    if (c.stage === 'choose' || (c.stage === 'fetch' && c.t < WHEN.took + 0.25) || (c.stage === 'ask' && c.t > WHEN.asked + 0.75)) {
      const fov = 36;
      const { high, wide } = this.shown();
      const d = high / 2 / Math.tan((fov * Math.PI) / 360);
      const [px, py] = [this.pan.x * Math.max(0, WIDE * 1.09 - wide) * 0.5, this.pan.y * Math.max(0, HIGH * 1.13 - high) * 0.5];
      const look = WALL.clone().addScaledVector(ALONG, px);
      look.y += py - 0.004;
      const eye = look.clone().addScaledVector(OUT, d);
      eye.y += 0.05;
      eye.addScaledVector(ALONG, 0.07);
      to = { eye, look, fov, focus: d };
      hz = 0.7;
    } else if (c.stage === 'ask') to = her;
    else if (c.stage === 'fetch') {
      to = lean;
      hz = 0.85;
    } else if (c.stage === 'press') to = lean;
    else if (c.stage === 'done' || c.stage === 'over') {
      to = near;
      hz = 0.34;
    } else {
      const g = ringAt(c.hand);
      to = { ...at, look: at.look.clone().setY(at.look.y + (g.y - 0.72) * 0.2) };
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

  /** What somebody with a mouse, a finger, a stick or some keys is asking for. */
  touch(input: Input): Touch {
    const c = this.clay;
    const { point } = input;
    const w = input.walk();
    const out: Touch = { at: null, up: w.y, across: w.x, on: null, hold: input.pressing };
    if (!input.pointing) return out;
    const [nx, ny] = [(point.x / page.w) * 2 - 1, 1 - (point.y / page.h) * 2];
    if (c.stage === 'work' && (!point.finger || point.down)) {
      const y = (v: number): number => {
        const r = ringAt(v);
        return this.p.set(r.r * 0.8, r.y, r.r * 0.55).project(this.cam).y;
      };
      // However much of it there is room for.
      const [lo, hi] = [Math.max(-0.74, y(0.075)), Math.min(0.7, y(0.815))];
      out.at = clamp((ny - lo) / (hi - lo), 0, 1);
    }
    if (c.stage === 'choose') {
      const { high, wide } = this.shown();
      this.pan.set(high < HIGH * 1.13 || wide < WIDE * 1.09 ? clamp(nx * 1.15, -1, 1) : 0, clamp(ny * 1.15, -1, 1));
      this.plane.setFromNormalAndCoplanarPoint(OUT, WALL);
      this.ray.setFromCamera(new THREE.Vector2(nx, ny), this.cam);
      if (this.ray.ray.intersectPlane(this.plane, this.hit)) {
        const d = this.hit.sub(WALL);
        const col = Math.floor(d.dot(ALONG) / STAMP.across + COLUMNS / 2);
        const row = Math.floor(ROWS / 2 - d.y / STAMP.down);
        if (col >= 0 && col < COLUMNS && row >= 0 && row < ROWS && (!point.finger || point.down)) out.on = row * COLUMNS + col;
      }
      // A finger hides what it is on. It has to be put there, and then put there again.
      if (point.finger) out.hold = point.down && point.again && out.on !== null && out.on === c.pick;
      else if (out.on === null && point.down) out.hold = false;
    }
    return out;
  }

  // ------------------------------------------------------------------ every picture

  update(dt: number, touch: Touch): void {
    const c = this.clay;
    this.t += dt;
    this.due = Math.min(this.due + dt, 0.2);
    while (this.due >= STEP) {
      this.due -= STEP;
      stepClay(c, touch, STEP);
    }
    if (c.pick !== null && !touch.on && (touch.up || touch.across)) {
      const [x, y] = this.slot(c.pick);
      this.pan.set((x / WIDE) * 2.3, (y / HIGH) * 2.2);
    }
    for (const e of c.events) if (e.type === 'take') this.bell.write(RACKED[e.n] as string);

    // It goes round while there are hands on it, and stops with its front to the front.
    const going = c.stage === 'work' ? 2.85 : 0;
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
    const p = c.stage === 'choose' && c.pick !== null ? (this.stamps[c.pick] as THREE.Mesh) : null;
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

    this.people(dt);
    this.burn(dt);
  }

  private people(dt: number): void {
    const c = this.clay;
    const s = this.soul;
    const { eye } = this;
    // At the clay, except when there is something to say, and except when it is the wall she is talking about.
    const loud = this.marl.face.talking;
    s.eyes = c.stage === 'ask' && c.t > WHEN.asked - 0.1 && c.t < WHEN.asked + 1.3 ? { x: WALL.x, y: WALL.y, z: WALL.z } : loud || c.stage === 'ask' || c.stage === 'fetch' ? { x: eye.x, y: eye.y, z: eye.z } : { x: 0.02, y: 0.86, z: 0 };
    s.st += dt;
    (this.nowhere as { t: number }).t = this.t;
    this.marl.update(this.nowhere, s, { x: STOOL.x, y: 0, z: STOOL.z }, 0, dt, WIND);
    this.marl.show(true, 2);
    for (const p of this.marl.body.parts) p.visible = p !== this.marl.body.far;
  }

  /** Wicks take a moment, and are never quite still after that. */
  private burn(dt: number): void {
    this.lit = Math.min(1, this.lit + dt / 1.7);
    const { t } = this;
    const k = smooth(this.lit) * (1 - 0.35 * Math.exp(-(((this.lit - 0.42) / 0.1) ** 2)));
    const flick = 1 + 0.035 * Math.sin(t * 11.3) + 0.03 * Math.sin(t * 17.9 + 1) + 0.02 * Math.sin(t * 5.1);
    // She has brought the lamp round, so that you can see what you are doing.
    const c = this.clay;
    const round = c.stage === 'press' || c.stage === 'done' || c.stage === 'over' || (c.stage === 'fetch' && c.t > 0.8) ? 1 : 0;
    this.brought += (round - this.brought) * (1 - Math.exp(-dt * 2.6));
    const b = smooth(this.brought);
    this.lamp.position.set(lerp(LANTERN.x + 0.03, -0.62, b), lerp(LANTERN.y + 0.03, 1.13, b), lerp(LANTERN.z + 0.07, 0.6, b));
    this.lamp.target.position.set(lerp(0.12, 0.05, b), 0.76, lerp(-0.28, -0.05, b));
    this.lamp.intensity = lerp(21, 17, b) * k * flick;
    this.fill.intensity = 1.9 * k + 2.4 * k * smooth((this.eye.x - 0.1) / 0.3) * (1 - b);
    this.fire.intensity = 8.5 * (1 + 0.1 * Math.sin(t * 3.7) + 0.07 * Math.sin(t * 8.3 + 2) + 0.05 * Math.sin(t * 19));
    this.flame.level.value = k;
    this.flame.set([{ x: LANTERN.x, y: LANTERN.y - 0.118, z: LANTERN.z, w: 0.026, h: 0.088, heat: 1, seed: 0.37 }], this.eye);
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

  /** What there is to press, and where on the page: only for somebody who has been looking at it for a while. */
  get wants(): { x: number; y: number } | null {
    const c = this.clay;
    const p = this.p;
    if (c.stage === 'choose' && c.pick !== null && c.t > 6.5) {
      const [x, y] = this.slot(c.pick);
      p.copy(WALL).addScaledVector(ALONG, x + STAMP.wide * 0.3).addScaledVector(OUT, 0.13);
      p.y += y - STAMP.high * 0.62;
    } else if (c.stage === 'press' && c.lean === 0 && c.t > 3.4) p.set(0, BAND.y - 0.075, ringUp(BAND.y).r + 0.06);
    else return null;
    p.project(this.cam);
    return { x: p.x * 0.5 + 0.5, y: 0.5 - p.y * 0.5 };
  }

  /** Where somebody's mouth is, for whatever they have to say. */
  headOf(who: number): { x: number; y: number; r: number; mouth: { x: number; y: number } | null; far: number; behind: boolean } | null {
    if (who !== idOf('marl')) return null;
    const { cam } = this;
    const p = this.marl.body.joint(BONE.head, new V3());
    const m = this.marl.body.joint(BONE.jaw, new V3()).add(this.p.set(0, 0, 0.13));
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
    night.uBoil.value = Math.floor(this.t * 8);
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
/** Where up the clay the name goes. */
const ringSpot = (() => {
  let best = 0;
  for (let i = 0; i <= 400; i++) if (Math.abs(ringAt(i / 400).y - BAND.y) < Math.abs(ringAt(best).y - BAND.y)) best = i / 400;
  return best;
})();
