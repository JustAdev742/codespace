// What they say she is, sewn on to her. Six pieces of embroidery, each moved in its own way, each only
// as complete as the crowd's belief in it.

import * as THREE from 'three';
import type { Puppet } from '../sculpt/jobs.ts';
import { BONE, BONES } from '../sculpt/rig.ts';
import type { P3 } from '../sculpt/shape.ts';
import { mightOf } from '../sim/powers.ts';
import type { Blow, CryId, Hero, SimEvent, World } from '../sim/types.ts';
import { looms, sideOf } from '../game/loom.ts';
import { clamp, forward, lerp, smooth, wrap, yawTo } from '../sim/vec.ts';
import type { Body } from './body.ts';
import { ARM, ARMS, FLOCK, LICKS, PERCHES, STRIP, THREAD, WING, antlers, arms, crowCloak, crowRuff, flames, giant, strip, wings } from './forms.ts';
import { hash, noise3 } from './noise.ts';
import { night } from './paint.ts';
import { Rig } from './rig.ts';
import { Embroidery, her, type Pattern, type Rgb } from './stitch.ts';

const V = THREE.Vector3;
const M = THREE.Matrix4;
const Q = THREE.Quaternion;
const ONE = new V(1, 1, 1);
const UP = new V(0, 1, 0);
const AHEAD = new V(0, 0, 1);

const ramp = (t: number, a: number, b: number): number => smooth(clamp((t - a) / (b - a), 0, 1));
const hump = (t: number, a: number, b: number): number => Math.sin(clamp((t - a) / (b - a), 0, 1) * Math.PI);

/** Where the crows go in a picture of her: round from straight up, how far out, how big. */
const FAN: readonly (readonly [number, number, number])[] = [
  [0.08, 1.2, 1.3],
  [0.98, 1.22, 1.2],
  [-0.86, 1.26, 1.26],
  [1.84, 1.12, 1.06],
  [-1.74, 1.16, 1.12],
];

/** Wings, for a picture of wings: root up, root back, elbow up, elbow back, wrist up, wrist back. */
const RAISED = [0.6, 0.1, 0.12, 0.02, -0.2, 0.05] as const;
/** A giant having its picture taken: how far behind her it stands, and how many times her size it is. */
export const BEHIND = 2.4;
const PORTRAIT = 4.1;

/**
 * How much of a legend is sewn on for this much belief: a flicker, solid, magnificent. Below about a half it
 * shrinks; above that the whole shape is there, and what changes is how much of its own cloth shows.
 */
const SEWN = [0, 0.4, 0.56, 0.68, 0.79, 0.85, 0.89, 0.92, 0.95, 0.98, 1] as const;
/** How many loose threads there are ever to be seen, of each of them. Few enough to follow with the eye. */
const LOOSE: Readonly<Record<CryId, number>> = { fire: 26, wings: 26, horns: 30, giant: 34, arms: 26, crows: 16 };
const sewn = (n: number): number => {
  const i = Math.min(9, Math.floor(n));
  return lerp(SEWN[i] as number, SEWN[i + 1] as number, Math.min(1, n - i));
};

interface Slam {
  x: number;
  z: number;
  t: number;
  /** Which way it is facing when the fists come down. */
  yaw: number;
}

interface Bird {
  p: THREE.Vector3;
  v: THREE.Vector3;
  q: THREE.Quaternion;
  air: number;
  flap: number;
  /** Out on an errand: where to, and how long ago it left. */
  go: { x: number; y: number; z: number; t: number; far: number } | null;
}

export class Told {
  readonly group = new THREE.Group();
  private readonly body: Body;
  private readonly forms: Record<CryId, Embroidery[]>;
  /** What she is being taken for, even as it comes undone. */
  private worn: CryId | null = null;
  private readonly blaze: Rig;
  private readonly wing: Rig;
  private readonly arm: Rig;
  private readonly bird: Rig;
  private readonly horn: Rig;
  private readonly big: Rig;
  private readonly path: Rig;
  private readonly rest: THREE.Vector3[];
  private readonly fan = new Float32Array(6);
  private readonly fanV = new Float32Array(6);
  private readonly reach = Array.from({ length: ARMS }, () => ({ a: new V(0, 1, 0), b: new V(0, 1, 0), s: 1 }));
  private readonly flock: Bird[];
  private punch = 9;
  private gust = 9;
  private beat = 9;
  private slam: Slam | null = null;
  readonly giantAt = new V();
  /** Where its eyes are, in the last picture of it. */
  readonly eyes = [new V(), new V()] as const;
  private giantYaw = 0;
  private giantSize = 4;
  private giantHere = false;
  private giantSide: -1 | 0 | 1 = 0;
  /** 1 while there is nothing under the coat but birds. */
  hidden = 0;
  /** Light she gives off. */
  readonly light = { pos: new V(), color: new THREE.Color(), power: 0 };
  /** Which way the camera is looking, so that nothing enormous stands in front of it. */
  view = 0;
  /** Whether somebody is composing the picture, or she is only being played. */
  staged = false;
  /** How far behind her the camera has room to be. */
  back = 9;
  private clock = 0;
  /** Who still believes it, so that it can be seen who has stopped. */
  private readonly faithful = new Set<number>();
  /** Which way the loose ends are being drawn: towards the last one to let go of her. */
  /** Which way the flames are being blown, a little behind the times. */
  private readonly lean = new V();
  private readonly pull = new V(0, 0.4, 0);
  private readonly pulled = new V(0, 0.4, 0);

  constructor(made: Puppet, body: Body, layer: number) {
    this.body = body;
    this.rest = made.rest.joint.map((p) => new V(p[0], p[1], p[2]));
    const own = body.mesh.skeleton;
    const [a, b, c] = WING.joints;
    const right = (p: P3): P3 => [-p[0], p[1], p[2]];
    this.blaze = new Rig(LICKS.map((l) => l.at));
    this.wing = new Rig([[0, 0, 0], a, b, c, right(a), right(b), right(c)]);
    this.arm = new Rig(Array.from({ length: ARMS * 2 }, (): P3 => [0, 0, 0]));
    this.bird = new Rig(Array.from({ length: FLOCK * 3 }, (): P3 => [0, 0, 0]));
    this.horn = new Rig(made.rest.joint);
    this.big = new Rig(made.rest.joint);
    this.path = new Rig(Array.from({ length: STRIP }, (): P3 => [0, 0, 0]));
    const make = (p: Pattern, s: THREE.Skeleton, shadow = true, vast = false): Embroidery => {
      const e = new Embroidery(p, s, layer, { shadow, vast });
      this.group.add(e.group);
      return e;
    };
    this.forms = {
      fire: [make(flames(), this.blaze.skeleton)],
      wings: [make(wings(), this.wing.skeleton)],
      horns: [make(antlers(), this.horn.skeleton)],
      giant: [make(giant(made.shade, made.far ?? made.skin, made.rest.joint, made.seam), this.big.skeleton, true, true), make(strip(), this.path.skeleton, false)],
      arms: [make(arms(), this.arm.skeleton)],
      crows: [make(crowCloak(), this.bird.skeleton), make(crowRuff(), own)],
    };
    for (const [id, list] of Object.entries(this.forms) as [CryId, Embroidery[]][]) 
      for (const e of list) {
        e.yarn.value = Math.min(1, LOOSE[id] / list.length / Math.max(1, e.threads));
        e.floss.value.forEach((v, i) => v.set(...(THREAD[id][i] as Rgb)));
      }
    this.flock = Array.from({ length: FLOCK }, () => ({ p: new V(), v: new V(), q: new Q(), air: 1, flap: 0, go: null }));
  }

  /** A joint, where it was made. */
  private joint(bone: number): THREE.Matrix4 {
    const j = this.rest[bone] as THREE.Vector3;
    return new M().makeTranslation(j.x, j.y, j.z);
  }

  /** Rest pose of the puppet, as somewhere on the living one. */
  private on(bone: number, out: THREE.Matrix4): THREE.Matrix4 {
    const j = this.rest[bone] as THREE.Vector3;
    return out.copy(this.body.boneMatrix(bone)).multiply(new M().makeTranslation(-j.x, -j.y, -j.z));
  }

  event(world: World, h: Hero, e: SimEvent): void {
    if (!('hero' in e) || e.hero !== h.id) return;
    if (e.type === 'cry') {
      this.worn = e.cry;
      this.faithful.clear();
      if (e.cry === 'giant') this.giantHere = false;
      if (e.cry === 'crows')
        for (const [i, b] of this.flock.entries()) {
          // They come down out of the dark, from wherever the real ones went.
          const a = hash(i) * 6.28;
          b.p.set(h.pos.x + Math.sin(a) * (3 + 4 * hash(i + 5)), h.pos.y + 2.5 + 3 * hash(i + 9), h.pos.z + Math.cos(a) * (3 + 4 * hash(i + 5)));
          b.air = 1;
          b.go = null;
        }
    } else if (e.type === 'power') {
      if (e.act === 'flurry') this.punch = 0;
      if (e.act === 'gust') this.gust = 0;
      if (e.act === 'leap') this.beat = 0;
      if (e.act === 'slam') {
        const b = world.blows.findLast((q) => q.kind === 'slam' && q.hero === h.id);
        // Across the picture, from whichever side it is standing on, so that nobody has to look round it.
        if (b) this.slam = { x: b.x, z: b.z, t: 0, yaw: this.view - (this.giantSide || 1) * 1.08 };
      }
      if (e.act === 'peck') this.send(world.blows.filter((q) => q.kind === 'peck' && q.hero === h.id && q.t < 0.02), h);
    }
  }

  private send(list: Blow[], h: Hero): void {
    list.forEach((b, k) => {
      for (let i = 0; i < 4; i++) {
        const bird = this.flock[(k * 7 + i * 5 + Math.floor(this.clock * 3)) % FLOCK] as Bird;
        bird.go = { x: b.x + (hash(i + k) - 0.5) * 0.7, y: h.pos.y + 1.1 + hash(i * 3 + k) * 0.7, z: b.z + (hash(i + k + 5) - 0.5) * 0.7, t: -i * 0.03, far: b.delay };
        bird.air = 1;
      }
    });
  }

  /** `dt` is the world's time; `real` is everybody else's. */
  update(world: World, h: Hero, dt: number, real: number): void {
    this.clock += dt;
    this.punch += dt;
    this.gust += dt;
    this.beat += dt;
    const c = h.cry;
    // Everyone's belief thins out in its last two seconds, so the thread starts to go before the power does.
    let faith = 0;
    if (c) for (const p of world.people) if (p.belief?.hero === h.id && p.belief.cry === c.id) faith += clamp((p.belief.until - world.t) / 2.1, 0, 1);
    let to = c ? sewn(faith) : 0;
    if (c && faith > 0 && faith < 2.6) to += 0.1 * noise3(this.clock * 7, h.id, 0);
    // The moment it is said, more of it is true than there are people to hold it up.
    if (c) to = Math.max(to, 0.62 * (1 - clamp((world.t - c.since) / 0.9, 0, 1)));
    const lash = 1 + 0.1 * Math.min(6, Math.hypot(h.vel.x, h.vel.z));
    this.heed(world, h, dt);
    for (const [id, list] of Object.entries(this.forms) as [CryId, Embroidery[]][])
      for (const e of list) {
        const big = id === 'giant' ? 2.6 : 1;
        e.pull.value.set(this.pull.x, this.pull.y, this.pull.z, 1.7 * big);
        e.update(dt, c?.id === id ? to : 0, 2.3, 0.45, lash, id === 'giant' && this.giantHere ? this.giantAt : h.pos);
      }
    const cover = this.worn ? (this.forms[this.worn][0] as Embroidery).cover : 0;
    const alive = this.worn !== null && (this.forms[this.worn][0] as Embroidery).group.visible;
    if (!alive) this.worn = null;

    this.hidden = 0;
    const k = mightOf(h);
    const flick = 1 + 0.1 * Math.sin(this.clock * 17) + 0.07 * Math.sin(this.clock * 29 + 1);
    const chest = this.body.joint(BONE.chest, this.light.pos);
    this.light.power = 0;
    if (this.worn === 'fire') {
      (this.forms.fire[0] as Embroidery).glow.value = 0.95 * flick;
      this.light.color.set('#ff8a3a');
      this.light.power = cover * flick;
      chest.y += 0.5;
    }
    her.uHer.value.set(chest.x, chest.y, chest.z, this.worn === 'fire' ? cover * 0.55 * flick : 0);
    her.uHerColor.value.copy(this.light.color);

    if (this.worn === 'fire') this.burn(h, dt, k);
    if (this.worn === 'horns') this.horns(k);
    if (this.worn === 'wings') this.spread(world, h, real, k);
    if (this.worn === 'arms') this.many(h, dt, k);
    if (this.worn === 'crows') this.birds(h, dt);
    if (this.worn === 'giant') this.loom(world, h, dt, k);
  }

  /** Notices who has stopped believing it. Whoever it was still has hold of the end of the thread. */
  private heed(world: World, h: Hero, dt: number): void {
    for (const p of world.people) {
      const still = p.belief !== null && p.belief.hero === h.id;
      if (still) this.faithful.add(p.id);
      else if (this.faithful.delete(p.id)) {
        this.pulled.set(p.pos.x - h.pos.x, 0, p.pos.z - h.pos.z).normalize();
        this.pulled.y = 0.12;
      }
    }
    this.pull.lerp(this.pulled, 1 - Math.exp(-dt * 3.2));
  }

  /** Dresses her as one thing, whole, for as long as it takes to draw a picture of it. */
  dress(world: World, h: Hero, cry: CryId | null, eye: THREE.Vector3): () => void {
    const undo: (() => void)[] = [];
    // The plainer copy of her will do, at this size.
    const { mesh, far } = this.body;
    const plain = far ?? mesh;
    const was = [mesh.visible, plain.visible] as const;
    mesh.visible = false;
    plain.visible = true;
    undo.push(() => ([mesh.visible, plain.visible] = was));
    for (const [id, list] of Object.entries(this.forms) as [CryId, Embroidery[]][])
      for (const e of list) {
        // Crows and giants are black all through: thread that fine would only look like dust on them.
        if (id === cry) undo.push(e.whole(id === 'crows' || id === 'giant' ? 0 : 0.2));
        else if (e.group.visible) {
          e.group.visible = false;
          undo.push(() => (e.group.visible = true));
        }
      }
    // Nobody is ever drawn from the side: she is looking at them, or she is walking away.
    const to = yawTo(h.pos, eye);
    const turned = wrap(this.body.yaw - to);
    const back = Math.abs(turned) > Math.PI / 2 ? Math.PI : 0;
    undo.push(this.body.face(to + back + clamp(wrap(turned - back), -0.35, 0.35)));
    for (const r of [this.blaze, this.wing, this.arm, this.bird, this.horn, this.big, this.path]) undo.push(r.hold());
    if (cry === 'fire') this.burn(null, 0, 0.9);
    if (cry === 'horns') this.horns(0.9);
    if (cry === 'crows') this.portrait(h, eye);
    if (cry === 'giant') this.behind(world, h, eye);
    if (cry === 'wings') this.pin(RAISED, 0.5);
    if (cry === 'arms') {
      const was = this.reach.map((r) => ({ a: r.a.clone(), b: r.b.clone(), s: r.s }));
      // Long enough for all of them to have settled.
      for (let i = 0; i < 12; i++) this.many(h, 1 / 12, 0.9);
      undo.push(() => this.reach.forEach((r, i) => Object.assign(r, was[i])));
    }
    return () => {
      for (const f of undo) f();
    };
  }

  /** Every lick stands where it caught, but goes the way flames go: up, and back from where she is running. */
  private burn(h: Hero | null, dt: number, k: number): void {
    if (h) {
      const to = new V(h.vel.x * -0.13, 0, h.vel.z * -0.13).addScaledVector(night.uWind.value, 0.12);
      this.lean.lerp(to, 1 - Math.exp(-dt * 6));
    }
    const face = new Q().setFromAxisAngle(UP, this.body.yaw);
    const p = new V();
    const up = new V();
    const tilt = new Q();
    const roll = new Q();
    const s = new V();
    const on = new M();
    LICKS.forEach((l, i) => {
      p.set(...l.at).applyMatrix4(this.on(l.on, on));
      // They leap, and drop back, no two together: fast up, slow down.
      const beat = (this.clock * (1.7 + 0.9 * hash(i * 3 + 1)) + hash(i * 7 + 2) * 9) % 1;
      const jump = h ? (beat < 0.25 ? beat / 0.25 : 1 - (beat - 0.25) / 0.75) : 0.5;
      const sway = h ? noise3(this.clock * 2.6, i * 3.1, 0) : 0;
      up.set(this.lean.x * (0.6 + 0.6 * hash(i + 40)), 1, this.lean.z * (0.6 + 0.6 * hash(i + 40)));
      if (!h) up.set(0, 1, 0);
      tilt.setFromUnitVectors(UP, up.normalize());
      roll.setFromAxisAngle(AHEAD, sway * 0.3);
      const wide = 0.86 + 0.18 * k + 0.05 * (1 - jump);
      s.set(wide, (0.66 + 0.36 * k) * (0.86 + 0.3 * jump), wide);
      this.blaze.at(i).compose(p, tilt.multiply(face).multiply(roll), s);
    });
  }

  private horns(k: number): void {
    for (let i = 0; i < BONES; i++) this.horn.at(i).copy(this.body.boneMatrix(i));
    const s = 0.86 + 0.34 * k;
    const j = this.rest[BONE.head] as THREE.Vector3;
    // They grow from the crown, not from the neck.
    const up = 1.6 - j.y;
    this.horn.at(BONE.head).multiply(new M().makeTranslation(0, up * (1 - s), 0)).scale(new V(s, s, s));
  }

  private spread(world: World, h: Hero, dt: number, k: number): void {
    const t = this.clock;
    const speed = Math.hypot(h.vel.x, h.vel.z);
    const run = clamp(speed / 5.5, 0, 1);
    // Six wishes: root up, root back, elbow up, elbow back, wrist up, wrist back.
    let w: readonly number[] = [0.34 + 0.05 * Math.sin(t * 2.4) + 0.05 * run * Math.sin(this.body.phase * Math.PI * 4), 0.42 + run * 0.22, -0.34, 0.16, -0.62 - 0.05 * Math.sin(t * 2.4 - 0.6), 0.2];
    let hz = 3.2;
    const since = h.cry ? world.t - h.cry.since : 9;
    if (h.state === 'air') {
      const glide = h.held.jump && h.vel.y < 1.5 && h.combo !== 9;
      if (h.combo === 9) {
        w = [0.75, 1.05, 0.25, 0.3, -0.3, 0.5];
        hz = 7;
      } else if (this.beat < 0.34) {
        // One great downbeat gets her off the ground.
        const d = ramp(this.beat, 0.02, 0.24);
        w = [lerp(0.95, -0.72, d), 0.1, lerp(0.3, -0.12, d), 0, lerp(-0.7, 0.5, d), 0];
        hz = 9;
      } else if (glide) {
        const beat = Math.sin(t * 3.1) * 0.06;
        w = [-0.16 + beat, 0.05, 0.02, 0.02, 0.12 - beat * 1.6, 0.08];
        hz = 3.6;
      } else w = [0.3, 0.2, 0, 0, -0.1, 0.1];
    } else if (h.state === 'cast' || this.gust < 0.5) {
      const d = ramp(this.gust, 0.06, 0.2);
      const back = ramp(this.gust, 0.32, 0.5);
      w = [lerp(0.62, -0.05, d), lerp(0.75, -1.05, d) * (1 - back) + 0.4 * back, lerp(0.2, -0.05, d), lerp(0.2, -0.4, d), lerp(-0.4, 0.2, d), lerp(0.3, -0.35, d)];
      hz = 9;
    } else if (since < 1.1) {
      // Out they come, for everyone to see.
      w = [0.3, 0.04, 0.08, 0, 0.05, 0];
      hz = 4.5;
    }
    for (let i = 0; i < 6; i++) {
      const o = hz * Math.PI * 2;
      const f = 1 + 2 * dt * 0.62 * o;
      const oo = dt * o * o;
      const det = 1 / (f + dt * oo);
      const x = this.fan[i] as number;
      const v = this.fanV[i] as number;
      this.fan[i] = (f * x + dt * v + dt * oo * (w[i] as number)) * det;
      this.fanV[i] = (v + oo * ((w[i] as number) - x)) * det;
    }
    this.pin(this.fan, k);
  }

  /** Puts the wings on her back, held like this. */
  private pin(F: ArrayLike<number>, k: number): void {
    const back = this.on(BONE.chest, new M());
    this.wing.at(0).copy(back);
    const [a, b, c] = WING.joints;
    const s = 0.82 + 0.34 * k;
    const e = new THREE.Euler(0, 0, 0, 'ZYX');
    for (const m of [1, -1]) {
      const o = m > 0 ? 1 : 4;
      const turn = (i: number): THREE.Matrix4 => new M().makeRotationFromEuler(e.set(0, (F[i * 2 + 1] as number) * m, (F[i * 2] as number) * m));
      this.wing.at(o).copy(back).multiply(new M().makeTranslation(a[0] * m, a[1], a[2])).multiply(turn(0)).scale(new V(s, s, s));
      this.wing.at(o + 1).copy(this.wing.at(o)).multiply(new M().makeTranslation((b[0] - a[0]) * m, b[1] - a[1], b[2] - a[2])).multiply(turn(1));
      this.wing.at(o + 2).copy(this.wing.at(o + 1)).multiply(new M().makeTranslation((c[0] - b[0]) * m, c[1] - b[1], c[2] - b[2])).multiply(turn(2));
    }
  }

  private many(h: Hero, dt: number, k: number): void {
    const back = this.on(BONE.chest, new M());
    const turn = new Q().setFromRotationMatrix(back);
    const t = this.clock;
    const base = 1.08 + 0.3 * k;
    const x = new V();
    const z = new V();
    for (let i = 0; i < ARMS; i++) {
      const m = i % 2 === 0 ? 1 : -1;
      const tier = Math.floor(i / 2);
      const r = this.reach[i] as (typeof this.reach)[number];
      const n = (q: number): number => noise3(t * 0.9 + i * 7, q * 5, i);
      const up = [1.12, 0.52, -0.02, -0.5][tier] as number;
      const a = new V(m * Math.cos(up + n(1) * 0.16), Math.sin(up + n(1) * 0.16), -0.26 + tier * 0.1 + n(2) * 0.14).normalize();
      const b = new V(m * (0.24 + 0.2 * n(3) - tier * 0.05), 0.9 - tier * 0.16 + n(4) * 0.14, 0.4 + n(5) * 0.24).normalize();
      a.applyQuaternion(turn);
      b.applyQuaternion(turn);
      let s = base;
      let hurry = 9;
      // Three rounds of punches, and everybody gets a turn.
      for (let p = 0; p < 3; p++) {
        if (p < 2 && (i + p) % 2 === 1) continue;
        const at = 0.08 + p * 0.15;
        const go = ramp(this.punch, at - 0.07, at + 0.015) * (1 - ramp(this.punch, at + 0.06, at + 0.17));
        if (go <= 0) continue;
        const ang = h.yaw + (i / ARMS) * Math.PI * 2 + p * 0.39;
        const d = new V(Math.sin(ang), -0.04 + 0.16 * Math.sin(i * 2.4), Math.cos(ang)).normalize();
        a.lerp(d, go).normalize();
        b.lerp(d, go).normalize();
        s = lerp(s, base * 1.55, go);
        hurry = 60;
      }
      const f = 1 - Math.exp(-dt * hurry);
      r.a.lerp(a, f).normalize();
      r.b.lerp(b, f).normalize();
      r.s += (s - r.s) * f;
      const root = new V(m * (0.13 + 0.03 * tier), 1.28 - tier * 0.1, -0.16 - 0.015 * tier).applyMatrix4(back);
      const put = (bone: number, o: THREE.Vector3, d: THREE.Vector3, facing: THREE.Vector3): void => {
        x.crossVectors(d, facing).normalize();
        z.crossVectors(x, d);
        this.arm.at(bone).makeBasis(x, d, z).setPosition(o).scale(new V(r.s, r.s, r.s));
      };
      const ahead = new V(0, 0.15, 1).applyQuaternion(turn);
      put(i * 2, root, r.a, ahead);
      put(i * 2 + 1, root.addScaledVector(r.a, ARM.upper * r.s), r.b, ahead);
    }
  }

  /** Crows as anybody would draw them in a hurry: a few, big, black, all round her, every wing out. */
  private portrait(h: Hero, eye: THREE.Vector3): void {
    const to = new V(eye.x - h.pos.x, 0, eye.z - h.pos.z).normalize();
    const side = new V().crossVectors(UP, to);
    const m = new M();
    const e = new THREE.Euler(0, 0, 0, 'YZX');
    const step = Math.floor(this.clock * 6);
    for (let i = 0; i < FLOCK; i++) {
      const f = FAN[i];
      const [a, r, s] = f ?? [0, 0, 0];
      const out = side.clone().multiplyScalar(Math.sin(a)).addScaledVector(UP, Math.cos(a));
      const p = new V(h.pos.x, h.pos.y + 1.22, h.pos.z).addScaledVector(out, r).addScaledVector(to, 0.1);
      // Seen from behind and a little above, which is how a child draws a bird: two strokes and a dot.
      const z = to.clone().multiplyScalar(-0.75).addScaledVector(UP, 0.62).addScaledVector(side, Math.sin(a) * 0.3).normalize();
      const x = new V().crossVectors(UP, z).normalize();
      const u = new V().crossVectors(z, x);
      const body = this.bird.at(i * 3).compose(p, new Q().setFromRotationMatrix(m.makeBasis(x, u, z)), new V(s, s, s));
      const lift = [0.8, 0.55, 0.3, 0.55][(step + i) % 4] as number;
      for (const k of [1, -1]) this.bird.at(i * 3 + (k > 0 ? 1 : 2)).copy(body).multiply(m.makeRotationFromEuler(e.set(0, k * -0.12, k * lift)));
    }
  }

  private birds(h: Hero, dt: number): void {
    const t = this.clock;
    const burst = h.state === 'burst';
    this.hidden = burst ? 1 : 0;
    const home = new V();
    const nose = new V();
    const out = new V();
    const m = new M();
    const f = forward(h.aim);
    this.flock.forEach((b, i) => {
      const perch = PERCHES[i];
      let open = 0;
      if (perch) {
        const on = this.on(perch.bone, m);
        home.set(...perch.at).applyMatrix4(on);
        nose.set(...perch.nose).transformDirection(on);
        out.set(...perch.up).transformDirection(on);
        open = perch.open;
      } else {
        // The rest climb away over her head, round and round, as if she were the bottom of a tree of them.
        const k = (i - PERCHES.length) / (FLOCK - PERCHES.length);
        const up = (k + t * 0.045) % 1;
        const w = up * 13 + t * 1.9 + hash(i) * 0.5;
        const r = lerp(1.15, 1.75, up) + 0.16 * Math.sin(t * 1.3 + i * 2.1);
        home.set(h.pos.x + Math.sin(w) * r, h.pos.y + lerp(0.75, 4.1, up) + 0.14 * Math.sin(t * 2.3 + i * 1.7), h.pos.z + Math.cos(w) * r);
        nose.set(Math.cos(w), 0.18, -Math.sin(w));
        out.set(-Math.sin(w) * 0.5, 1, -Math.cos(w) * 0.5);
      }
      const before = b.p.clone();
      let settle = 0;
      if (burst) {
        // Every which way at once, and all of it going where she is going.
        const w = t * (9 + 4 * hash(i)) + hash(i + 3) * 6.28;
        const lag = (hash(i + 7) - 0.5) * 2.6 * hump(h.st, 0, 0.4);
        const wide = 0.35 + 1.15 * hump(h.st, 0, 0.42) * (0.4 + hash(i + 11));
        home.set(h.pos.x + f.x * lag + Math.cos(w) * wide, h.pos.y + 1.1 + Math.sin(w * 0.8) * wide * 0.7, h.pos.z + f.z * lag + Math.sin(w) * wide);
        b.p.lerp(home, 1 - Math.exp(-dt * 22));
        b.air = 1;
        b.go = null;
      } else if (b.go) {
        b.go.t += dt;
        const g = b.go;
        const there = ramp(g.t, 0, g.far);
        const back = ramp(g.t, g.far + 0.1, g.far + 0.55);
        const to = new V(g.x, g.y + Math.sin(g.t * 40 + i) * 0.12, g.z);
        b.p.lerpVectors(home, to, there * (1 - back));
        b.p.y += 0.7 * hump(there * (1 - back), 0, 1);
        if (g.t > g.far + 0.55) b.go = null;
        b.air = 1;
      } else {
        const far = b.p.distanceTo(home);
        const hurry = far > 0.5 || !perch ? 9 : 26;
        b.p.lerp(home, 1 - Math.exp(-dt * hurry));
        // Held on by habit; one lifts off now and then and thinks better of it.
        const itch = Math.max(0, noise3(t * 0.8 + i * 3.1, i, 4) - 0.52) * 3;
        b.air += ((perch ? clamp(far * 2.4 - 0.15 + itch, 0, 1) : 0.75) - b.air) * Math.min(1, dt * 12);
        settle = perch ? 1 - b.air : 0;
        if (perch) b.p.addScaledVector(out, itch * 0.12);
      }
      if (dt > 0) b.v.lerp(new V().subVectors(b.p, before).divideScalar(dt), Math.min(1, dt * 18));
      const flying = b.v.lengthSq() > 0.6 ? b.v.clone().normalize() : nose;
      const z = nose.clone().multiplyScalar(settle + 0.001).addScaledVector(flying, 1 - settle).normalize();
      const u = out.clone().multiplyScalar(settle).addScaledVector(UP, 1 - settle);
      const x = new V().crossVectors(u, z).normalize();
      if (x.lengthSq() < 0.5) x.set(1, 0, 0);
      u.crossVectors(z, x);
      m.makeBasis(x, u, z);
      b.q.slerp(new Q().setFromRotationMatrix(m), 1 - Math.exp(-dt * 20));
      const size = (perch ? 1.06 : 1.0) + 0.2 * hash(i + 31);
      const body = this.bird.at(i * 3).compose(b.p, b.q, new V(size, size, size));
      b.flap += dt * lerp(4, perch ? 46 : 30, b.air);
      const beat = Math.sin(b.flap + i) * (0.25 + 0.75 * b.air) * b.air;
      const e = new THREE.Euler(0, 0, 0, 'YZX');
      // Holding on is mostly a matter of holding out your wings.
      const still = 1 - b.air;
      const balance = 0.16 * Math.sin(t * 5.1 + i * 2.3) + 0.3 * noise3(t * 2.2, i, 9);
      const fold = lerp(1.3, 0.3, open) * still;
      const lift = beat + lerp(-0.2, 0.62 + balance, open) * still;
      for (const s of [1, -1]) this.bird.at(i * 3 + (s > 0 ? 1 : 2)).copy(body).multiply(m.makeRotationFromEuler(e.set(0, s * fold, s * lift)));
    });
  }

  /** The giant, while there is one: where it stands and how high it goes. */
  get towering(): { x: number; y: number; z: number; high: number } | null {
    return this.worn === 'giant' && this.giantHere ? { x: this.giantAt.x, y: this.giantAt.y, z: this.giantAt.z, high: this.giantSize * 1.76 } : null;
  }

  /** For a picture of it: all of it, right behind her, and looking at whoever is looking. */
  private behind(world: World, h: Hero, eye: THREE.Vector3): void {
    const a = yawTo(eye, h.pos);
    const x = h.pos.x + Math.sin(a) * BEHIND;
    const z = h.pos.z + Math.cos(a) * BEHIND;
    const root = new M().compose(new V(x, world.ground(x, z), z), new Q().setFromAxisAngle(UP, a + Math.PI), new V(PORTRAIT, PORTRAIT, PORTRAIT));
    // Bent over whoever it is, with its arms up, as every child knows a giant stands.
    root.multiply(new M().makeRotationX(0.1));
    for (let i = 0; i < BONES; i++) this.big.at(i).copy(root).multiply(this.joint(i));
    const turn = (b: number, of: number, m: THREE.Matrix4): void => {
      const p = this.rest[b] as THREE.Vector3;
      const q = this.rest[of] as THREE.Vector3;
      this.big.at(b).copy(this.big.at(of)).multiply(new M().makeTranslation(p.x - q.x, p.y - q.y, p.z - q.z)).multiply(m);
    };
    turn(BONE.head, BONE.neck, new M().makeRotationX(0.12));
    for (const [m, arm, fore, hand] of [
      [1, BONE.armL, BONE.foreL, BONE.handL],
      [-1, BONE.armR, BONE.foreR, BONE.handR],
    ] as const) {
      turn(arm, BONE.chest, new M().makeRotationZ(m * 0.8));
      turn(fore, arm, new M().makeRotationZ(m * 1.05));
      turn(hand, fore, new M().makeRotationZ(m * -0.5));
    }
    const j = this.rest[BONE.head] as THREE.Vector3;
    this.eyes.forEach((e, i) => e.set((i ? 1 : -1) * 0.034 - j.x, 1.548 - j.y, 0.178 - j.z).applyMatrix4(this.big.at(BONE.head)));
    this.lay(world, h.pos, { x, z }, PORTRAIT);
  }

  private loom(world: World, h: Hero, dt: number, k: number): void {
    const lamp = world.props.find((p) => p.id === h.cry?.prop) ?? world.props.find((p) => p.cry === 'giant');
    const size = 3.8 + 2 * k;
    // It stands where her shadow would fall, unless that is right in front of the camera.
    const lit = lamp && lamp.shape !== 'sky' ? lamp : null;
    this.giantSide = sideOf(h.pos, lit, this.view, this.giantSide);
    const to = looms(h.pos, lit, this.view, size, this.staged ? 0 : this.giantSide, this.back);
    let { x, z } = to;
    let yaw = h.yaw;
    let w = 0;
    if (this.slam) {
      this.slam.t += dt;
      const s = this.slam;
      w = ramp(s.t, 0.06, 0.4) * (1 - ramp(s.t, 0.66, 1.15));
      if (s.t > 1.15) this.slam = null;
    }
    if (!this.giantHere) {
      this.giantAt.set(x, h.pos.y, z);
      this.giantYaw = yaw;
      this.giantSize = size;
      this.giantHere = true;
    }
    const g = this.giantAt;
    // If it has been left between her and the camera, it had better hurry.
    const astray = Math.abs(wrap(yawTo(h.pos, g) - this.view)) > 1.7;
    const f = 1 - Math.exp(-dt * (astray ? 11 : 3.4));
    g.x += (x - g.x) * f;
    g.z += (z - g.z) * f;
    g.y = world.ground(g.x, g.z);
    this.giantSize += (size - this.giantSize) * (1 - Math.exp(-dt * 4));
    if (this.slam) yaw = this.slam.yaw;
    this.giantYaw += wrap(yaw - this.giantYaw) * (1 - Math.exp(-dt * (w > 0 ? 9 : 4)));
    const root = new M().compose(g, new Q().setFromAxisAngle(UP, this.giantYaw), ONE.clone().multiplyScalar(this.giantSize));
    const own = new M().copy(this.body.root).invert();
    // A shadow never leaves the ground, however fast she is running.
    const foot = (b: number): number => new V().setFromMatrixPosition(this.body.boneMatrix(b)).applyMatrix4(own).y - (this.rest[b] as THREE.Vector3).y;
    const lift = Math.max(0, Math.min(foot(BONE.footL), foot(BONE.footR)));
    root.multiply(new M().makeTranslation(0, -lift, 0)).multiply(own);
    for (let i = 0; i < BONES; i++) this.big.at(i).multiplyMatrices(root, this.body.boneMatrix(i));
    if (w > 0 && this.slam) {
      // However far off they are, the fists come down exactly where they were meant to.
      const l = new V().setFromMatrixPosition(this.big.at(BONE.handL));
      const r = new V().setFromMatrixPosition(this.big.at(BONE.handR));
      const mid = l.add(r).multiplyScalar(0.5);
      x = (this.slam.x - mid.x) * w;
      z = (this.slam.z - mid.z) * w;
      const y = (world.ground(this.slam.x, this.slam.z) + 0.5 - mid.y) * w * ramp(this.slam.t, 0.3, 0.44);
      const move = new M().makeTranslation(x, y, z);
      for (let i = 0; i < BONES; i++) this.big.at(i).premultiply(move);
      this.lay(world, h.pos, { x: g.x + x, z: g.z + z }, this.giantSize);
    } else this.lay(world, h.pos, g, this.giantSize);
  }

  /** Lays the shadow along the ground, from her heels to its boots. */
  private lay(world: World, from: { x: number; z: number }, to: { x: number; z: number }, size: number): void {
    const [dx, dz] = [to.x - from.x, to.z - from.z];
    const d = Math.hypot(dx, dz) || 1;
    const z = new V();
    const y = new V();
    const x = new V();
    const spot = (s: number): THREE.Vector3 => {
      const [px, pz] = [from.x + dx * s, from.z + dz * s];
      return new V(px, world.ground(px, pz), pz);
    };
    for (let j = 0; j < STRIP; j++) {
      const s = j / (STRIP - 1);
      const p = spot(s);
      z.subVectors(spot(s + 0.12 / d), spot(s - 0.12 / d)).normalize();
      x.set(dz / d, 0, -dx / d);
      y.crossVectors(z, x).normalize();
      const wide = lerp(0.5, size * 0.36, smooth(s));
      p.y += 0.035 + 0.02 * s;
      this.path.at(j).makeBasis(x.multiplyScalar(wide), y, z).setPosition(p);
    }
  }

  /** How many stitches are out there at this moment. */
  get stitches(): number {
    return Object.values(this.forms).flat().reduce((n, e) => n + (e.group.visible ? e.count : 0), 0);
  }
}
