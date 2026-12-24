// The story itself, going down the road without her. It is a pale moth, sewn like anything else that is only
// said. Gold thread runs from it to whoever is going to hear it next, and over the head of each of them hangs
// what they do to a story when they tell one. When they have told it, what they made of her hangs there instead,
// so that anybody who comes along behind can see how it got to be what it is.

import * as THREE from 'three';
import type { Country as Land } from '../sim/country.ts';
import { downRoad, soul } from '../sim/country.ts';
import { bound, mouthOf, wouldBe } from '../sim/road.ts';
import { HOME, STOPS } from '../sim/souls.ts';
import { fresh, type Tale } from '../sim/tale.ts';
import type { Hero, SimEvent, World } from '../sim/types.ts';
import { treadY } from '../sim/valley.ts';
import { clamp, flat, lerp, smooth } from '../sim/vec.ts';
import { Press, sheet, type Sheet } from './draft.ts';
import type { Floss } from './floss.ts';
import { satin } from './hoop.ts';
import { Likeness, roomFor } from './likeness.ts';
import { flock, mothGeometry } from './moths.ts';
import { hash } from './noise.ts';
import { mixTint, tint } from './palette.ts';
import { Rig } from './rig.ts';
import { GOLD_LAYER } from './set.ts';
import { habitMark } from './signs.ts';
import { Embroidery, Pattern, type Rgb } from './stitch.ts';
import { mothPattern } from './title.ts';

const V = THREE.Vector3;

/** Plain linen, by lamplight: whatever anybody says about her will show up on it, good or bad. */
const LINEN = [0.42, 0.31, 0.19] as const;
/** How big a picture over a lamp is, from close to, and how far off it stops being worth hanging. */
const WIDE = 1.35;
const FAR = 40;
/** How far off you can tell what somebody is going to do to a story. */
const TELLS = 28;
/** Pictures are sewn again this many times a second, like everything else that moves here. */
const BEATS = 12;
/** How finely. */
const FINE = 256;
/** How near she has to be to somebody to find out what they would make of it without being asked, and how near if she asks. */
const BESIDE = 7;
const ASKED = 16;
/** How many little ones go with it. */
const TRAIN = 14;
const GOLD: Rgb = tint('gold', 1.5);
const PALE: Rgb = mixTint('oatPale', 'goldPale', 0.4, 1.3);

/** One version of her turning into the next, over and over or only the once. */
export class Changing {
  readonly her: Likeness;
  private t = 0;
  private beat = 0;
  private from: Tale['details'] = [];
  private gone: Tale['gaps'] = [];
  private into: Tale | null = null;
  private turned = false;
  tall = 2.4;
  /** Which way the mouth is, from the middle of the picture. */
  readonly way = new THREE.Vector2(-1, -0.3);

  constructor(her: Likeness) {
    this.her = her;
  }

  /** What it was, and what it will be. `at` is when it changes, in seconds from now: never, unless it says. */
  show(was: Pick<Tale, 'details' | 'gaps'>, will: Tale | null, at = Infinity): void {
    this.from = was.details;
    this.gone = was.gaps;
    this.into = will;
    this.tall = Math.max(roomFor(was.details), will ? roomFor(will.details) : 0);
    this.t = -at;
    this.beat = 0;
    this.turned = false;
    const { her } = this;
    her.h.pos.x = her.h.pos.z = 0;
    her.cut();
    her.look(this.tall);
    her.wear(this.from, this.gone);
  }

  /** Now. */
  turn(): void {
    if (!this.into || this.turned) return;
    this.turned = true;
    this.t = 0;
    this.her.wear(this.into.details, this.into.gaps);
  }

  /** Whether there is nothing more to see. */
  get over(): boolean {
    return this.turned && this.t > 1 && this.her.still;
  }
  get since(): number {
    return this.t;
  }

  /** True when it wants sewing again. */
  step(dt: number): boolean {
    this.t += dt;
    if (!this.turned && this.into && this.t >= 0) this.turn();
    this.beat += dt * BEATS;
    if (this.beat < 1) return false;
    const n = this.beat / BEATS;
    this.beat %= 1;
    const { her } = this;
    her.look(this.tall);
    const m = her.cam.matrixWorld.elements;
    const { x, z } = her.h.pos;
    const [a, b] = [this.way.x * this.tall * 0.6, (0.4 + this.way.y * 0.6) * this.tall];
    her.mouth.value.set(x + (m[0] as number) * a + (m[8] as number) * 0.4, b, z + (m[2] as number) * a + (m[10] as number) * 0.4, 0.42);
    // Nobody can stand quite still and be talked about.
    her.update(Math.min(0.2, n), her.facing + 0.34 * Math.sin(her.world.t * 0.8 + 0.6));
    return true;
  }

  /** `done`: how much of it has been sewn. */
  draw(r: THREE.WebGLRenderer, press: Press, to: Sheet, m: THREE.ShaderMaterial): void {
    const { her } = this;
    her.draw(r, press, to);
    const put = (at: readonly [THREE.Vector3, THREE.Vector3] | null, least: number, u: THREE.Vector4): void => {
      if (!at) {
        u.set(9, 9, 9, 9);
        return;
      }
      const [a, b] = at;
      const [x, y, out] = [(a.x + b.x) / 2, (a.y + b.y) / 2, Math.max(least, Math.abs(b.x - a.x) / 2)];
      u.set(x - out, y, x + out, y);
    };
    put(her.eyes(), 0.02, m.uniforms.uFace!.value as THREE.Vector4);
    put(her.bigEyes(), 0.034, m.uniforms.uEyes!.value as THREE.Vector4);
    m.uniforms.uFoot!.value = new V(her.h.pos.x, 0, her.h.pos.z).project(her.cam).y + 0.03;
    (m.uniforms.uCloth!.value as THREE.Vector3).set(...LINEN);
  }
}

interface Lamp {
  /** What they do to a story, and how much of it there is. */
  rig: Rig;
  mark: Embroidery;
  /** What they made of this one. */
  hoop: THREE.Group;
  pic: THREE.ShaderMaterial;
  sheet: Sheet | null;
  at: THREE.Vector3;
  /** Where the sign over their head is, how big it is, and how far off. */
  sign: THREE.Vector3;
  big: number;
  near: number;
  mouth: THREE.Vector3;
  told: boolean;
  out: number;
  done: number;
}

export class Rumour {
  readonly group = new THREE.Group();
  readonly press = new Press(FINE);
  private readonly lamps: Lamp[];
  private readonly telling: Changing;
  private readonly asking: Changing;
  private now: number | null = null;
  private due = false;
  private readonly floss: Floss;
  private readonly body = new Rig([[0, 0, 0], [0, 0, 0], [0, 0, 0]]);
  readonly moth: Embroidery;
  private readonly at = new V();
  private readonly was = new V();
  private readonly laid = new V();
  private readonly vel = new V();
  private there = 0;
  private flown = false;
  private readonly train = flock(mothGeometry(), 0, TRAIN, [1.2, 2.6]);
  private readonly path: THREE.Vector3[] = [];
  private t = 0;
  private wayTo: { from: number; to: number; stop: number | null } | null = null;
  private wayUp = 0;
  private threads = 0;
  private readonly eye = new V();
  /** Somebody has arranged a picture, and none of this is in it. */
  staged = false;

  constructor(wood: THREE.BufferGeometry, mat: THREE.Material, floss: Floss, one: Likeness, two: Likeness) {
    this.floss = floss;
    this.telling = new Changing(one);
    this.asking = new Changing(two);
    const none = sheet(4);
    const gold = (p: Pattern, rig: Rig): Embroidery => {
      const e = new Embroidery(p, rig.skeleton, GOLD_LAYER, { shadow: false });
      e.shade.visible = false;
      e.fly.value = 0.26;
      e.thread.layers.set(GOLD_LAYER);
      e.cloth.layers.set(GOLD_LAYER);
      this.group.add(e.group);
      return e;
    };
    this.lamps = STOPS.map((s) => {
      const rig = new Rig([[0, 0, 0]]);
      const hoop = new THREE.Group();
      const frame = new THREE.Mesh(wood, mat);
      const pic = satin(none);
      const disc = new THREE.Mesh(new THREE.CircleGeometry(0.5, 56), pic);
      disc.position.z = 0.012;
      frame.castShadow = false;
      for (const m of [frame, disc]) m.layers.set(GOLD_LAYER);
      hoop.add(frame, disc);
      hoop.visible = false;
      this.group.add(hoop);
      return { rig, mark: gold(habitMark(s.habit), rig), hoop, pic, sheet: null, at: new V(), sign: new V(), big: 0, near: 99, mouth: new V(), told: false, out: 0, done: 0 };
    });
    const p = new Pattern();
    mothPattern(p, 1);
    this.moth = gold(p, this.body);
    this.train.layers.set(GOLD_LAYER);
    this.group.add(this.train);
  }

  /** Whoever stands in for her beside her on the road, who has nothing else to do in town. */
  get spare(): Likeness {
    return this.asking.her;
  }

  /** What each of them does to a story, in gold, in the order they sit along the road. */
  get marks(): readonly Embroidery[] {
    return this.lamps.map((l) => l.mark);
  }

  /** Everything it will ever be drawn with, before it is wanted. */
  async ready(r: THREE.WebGLRenderer): Promise<void> {
    for (const c of [this.telling, this.asking]) {
      c.show({ details: [], gaps: [] }, null);
      c.her.sewn();
      await this.press.ready(r, c.her.scene, c.her.cam);
    }
  }

  begin(): void {
    this.now = null;
    this.due = false;
    this.there = 0;
    this.flown = false;
    this.path.length = 0;
    this.wayTo = null;
    this.wayUp = 0;
    this.threads = 0;
    this.asked = null;
    this.moth.clear();
    for (const l of this.lamps) {
      l.told = false;
      l.out = l.done = 0;
      l.hoop.visible = false;
      l.mark.clear();
    }
  }

  event(world: World, e: SimEvent): void {
    const c = world.country;
    if (!c?.open) return;
    if (e.type === 'telling' && c.speech && c.tale) {
      const l = this.lamps[e.stop] as Lamp;
      l.sheet ??= sheet(FINE);
      const [a, b, d] = l.sheet.textures;
      Object.assign(l.pic.uniforms, { uA: { value: a }, uB: { value: b }, uC: { value: d } });
      l.told = true;
      l.out = l.done = 0;
      l.pic.uniforms.uRows!.value = 78;
      this.now = e.stop;
      this.telling.show(c.tale, c.speech.after);
      this.hang(world, e.stop);
      this.thread(world, e.stop);
    } else if (e.type === 'retold' && this.now === e.stop) this.telling.turn();
  }

  /** Where a picture goes: up over their head, out of the way of what they are saying. */
  private hang(world: World, stop: number): void {
    const l = this.lamps[stop] as Lamp;
    const m = mouthOf(world, stop);
    l.mouth.set(m.x, m.y, m.z);
    l.at.set(m.x, m.y + 1.5, m.z);
  }

  /** From their mouth to the picture, for as long as they are there to have one. */
  private thread(world: World, stop: number): void {
    const l = this.lamps[stop] as Lamp;
    this.floss.add({
      width: 0.02,
      color: GOLD,
      glow: 0.4,
      loose: 0.08,
      live: (s) => {
        const m = mouthOf(world, stop);
        s.a.set(m.x, m.y - 0.02, m.z);
        s.b.copy(l.hoop.position).y -= 0.6 * l.hoop.scale.y;
        s.c.lerpVectors(s.a, s.b, 0.5).y -= 0.08;
        s.c.x += 0.1 * Math.sin(this.t * 1.3 + stop);
        s.head = l.hoop.visible && !this.staged && flat(m, l.mouth) < 1 ? smooth(l.out) : 0;
        s.pulse = this.now === stop ? (this.t * 1.4) % 1.5 : -9;
        return l.told;
      },
    });
  }

  /** What there is in the picture that somebody might be asked to talk across, for whoever is laying out what they say: the middle of it, and how far it goes. */
  *boxes(): Generator<{ at: THREE.Vector3; r: number }> {
    if (this.staged) return;
    for (const l of this.lamps) {
      if (l.hoop.visible && l.out > 0.3) yield { at: l.hoop.position, r: 0.62 * l.hoop.scale.x };
      // Nor over what they are about to do to it.
      else if (l.mark.cover > 0.5 && l.near < 16) yield { at: l.sign, r: 0.42 * l.big };
    }
  }

  update(world: World, dt: number, cam: THREE.PerspectiveCamera): void {
    const c = world.country;
    this.t += dt;
    this.eye.copy(cam.position);
    this.group.visible = c?.open === true && !this.staged;
    if (!c?.open) return;
    // The lamp went out before they had got to the good bit.
    if (this.now !== null && c.speech?.stop !== this.now && !c.tale?.tellings.some((t) => t.teller === STOPS[this.now as number]?.key)) {
      (this.lamps[this.now] as Lamp).told = false;
      this.now = null;
    }
    this.overHeads(world, c, dt, cam);
    this.fly(c, dt, cam);
    this.follow(world, c, dt);
  }

  private overHeads(world: World, c: Land, dt: number, cam: THREE.PerspectiveCamera): void {
    const to = new V();
    const right = new V().setFromMatrixColumn(cam.matrixWorld, 0);
    const up = new V().setFromMatrixColumn(cam.matrixWorld, 1);
    this.lamps.forEach((l, i) => {
      const far = Math.hypot(this.eye.x - l.at.x, this.eye.z - l.at.z);
      const turn = Math.atan2(this.eye.x - l.hoop.position.x, this.eye.z - l.hoop.position.z);
      if (l.told || l.out > 0.01) {
        l.out = l.told ? Math.min(1, l.out + dt * 2.6) : Math.max(0, l.out - dt * 4);
        if (l.out > 0.6 && l.told) l.done = Math.min(1, l.done + dt * 1.5);
        const k = l.out;
        // Out of the mouth it comes, a bit too far, and back.
        const grown = smooth(k) * (1 + 0.16 * Math.sin(Math.min(1, k) * Math.PI));
        const size = WIDE * clamp(far / 8.5, 0.9, 1.6) * Math.max(0.02, grown);
        to.copy(l.at).y += (size - WIDE) * 0.5;
        l.hoop.position.lerpVectors(l.mouth, to, smooth(Math.min(1, k * 1.15)));
        l.hoop.position.y += 0.03 * Math.sin(this.t * 1.4 + i);
        l.hoop.rotation.set(0.06, turn, 0.05 * Math.sin(this.t * 1.1 + i * 2) + (1 - smooth(k)) * 1.6, 'YXZ');
        l.hoop.scale.setScalar(size);
        l.hoop.visible = k > 0.02 && far < FAR;
        l.pic.uniforms.uDone!.value = l.done;
        l.pic.uniforms.uLift!.value = 0.9 + 0.35 * Math.exp(-Math.max(0, this.now === i ? this.telling.since : 9) * 2) * (c.speech?.changed ? 1 : 0);
        if (this.now === i) this.telling.way.set(l.mouth.clone().sub(l.hoop.position).dot(right), l.mouth.clone().sub(l.hoop.position).dot(up)).normalize();
      } else l.hoop.visible = false;

      // What they would do to it, until they have.
      const lamp = c.lamps[i] as Land['lamps'][number];
      const could = c.tale !== null && fresh(c.tale) && lamp.lit && !c.told.includes(i) && world.phase === 'road';
      const m = mouthOf(world, i);
      const near = Math.hypot(this.eye.x - m.x, this.eye.z - m.z);
      const on = l.told ? l.hoop.visible : could && near < TELLS;
      if (on || l.mark.cover > 0) {
        const s = clamp(near / 8.5, 0.9, 1.9);
        const big = l.told ? lerp(0.62 * s, 0.34 * l.hoop.scale.x, smooth(l.out)) : 0.62 * s;
        to.set(m.x, m.y + 0.62 + 0.03 * Math.sin(this.t * 1.3 + i), m.z);
        // It is tied on to the top of the frame, once there is a frame.
        if (l.told) to.lerp(new V(l.hoop.position.x, l.hoop.position.y + 0.585 * l.hoop.scale.y, l.hoop.position.z).addScaledVector(new V(Math.sin(turn), 0, Math.cos(turn)), 0.07), smooth(l.out));
        else l.at.set(m.x, m.y + 1.5, m.z);
        const face = Math.atan2(this.eye.x - to.x, this.eye.z - to.z);
        l.sign.copy(to);
        l.big = big;
        l.near = near;
        l.rig.at(0).makeRotationFromEuler(new THREE.Euler(0, face, 0.05 * Math.sin(this.t * 1.1 + i), 'YXZ')).scale(new V(big, big, big)).setPosition(to);
      }
      l.mark.glow.value = 0.75 + 0.14 * Math.sin(this.t * 2.6 + i);
      l.mark.update(dt, on ? 1 : 0, 2.1, 3.4);
      l.mark.seen(near, 9);
    });
    if (this.now === null) return;
    if (this.telling.step(dt)) this.due = true;
    if (this.telling.over && c.speech?.stop !== this.now) {
      // One last time, and then it is the record.
      this.due = true;
      this.last = this.now;
      this.now = null;
    }
  }
  private last: number | null = null;

  /** The tale's own moth, and what trails after it. */
  private fly(c: Land, dt: number, cam: THREE.PerspectiveCamera): void {
    const m = c.moth;
    const on = m !== null;
    if (m) {
      const p = this.was.set(m.pos.x, m.pos.y, m.pos.z);
      if (!this.flown || this.at.distanceTo(p) > 6) {
        this.at.copy(p);
        this.laid.copy(p);
        this.path.length = 0;
        this.vel.set(0, 0, 0);
      }
      this.flown = true;
      const before = this.at.clone();
      this.at.lerp(p, 1 - Math.exp(-dt * 22));
      if (dt > 0) this.vel.lerp(this.at.clone().sub(before).divideScalar(dt), 1 - Math.exp(-dt * 6));
      if (this.laid.distanceTo(this.at) > 1.7) {
        this.lay(this.laid.clone(), this.at.clone());
        this.laid.copy(this.at);
      }
      this.path.unshift(this.at.clone());
      if (this.path.length > 70) this.path.pop();
    } else this.flown = this.there > 0.02;
    this.there += ((on ? 1 : 0) - this.there) * (1 - Math.exp(-dt * (on ? 5 : 11)));
    const far = this.eye.distanceTo(this.at);
    const size = 0.5 * clamp(far / 9, 1, 2.6) * smooth(this.there) * (m?.mode === 'lift' ? 0.35 + 0.65 * smooth(m.t / 0.65) : 1);
    const reel = m?.mode === 'reel' ? 1 : 0;
    const beat = (0.62 + 0.62 * Math.sin(this.t * (reel ? 41 : 25))) * (1 - 0.3 * reel);
    const turn = Math.atan2(this.eye.x - this.at.x, this.eye.z - this.at.z);
    const right = new V().setFromMatrixColumn(cam.matrixWorld, 0);
    // It leans the way it is going.
    const lean = clamp(this.vel.dot(right) * 0.055, -0.6, 0.6);
    const on0 = this.body.at(0);
    on0.makeRotationFromEuler(new THREE.Euler(0.12, turn - lean * 0.5, -lean + 0.12 * Math.sin(this.t * 3.1) + reel * Math.sin(this.t * 16) * 1.3, 'YXZ'))
      .scale(new V(size, size, size))
      .setPosition(this.at.x, this.at.y + 0.05 * Math.sin(this.t * 12.5), this.at.z);
    for (const [i, s] of [[1, 1], [2, -1]] as const) this.body.at(i).copy(on0).multiply(new THREE.Matrix4().makeRotationY(-s * beat));
    this.moth.glow.value = 1.25 + 0.5 * (1 - this.there);
    this.moth.update(dt, on ? 1 : 0, 6, 5);
    // And whatever else was asleep on that lamp.
    const at = new THREE.Matrix4();
    const q = new THREE.Quaternion();
    for (let i = 0; i < TRAIN; i++) {
      const p = this.path[Math.min(this.path.length - 1, Math.floor(6 + (i + 1) * 4.2))];
      const s = p && on ? 0.075 * (0.7 + 0.6 * hash(i + 3)) * this.there : 0;
      const w = this.t * (1.4 + hash(i) * 2) + i * 2.4;
      if (p) at.compose(this.was.set(p.x + Math.sin(w) * 0.42, p.y + Math.sin(w * 1.7 + 1) * 0.36 - 0.1, p.z + Math.cos(w * 1.2) * 0.42), q.setFromEuler(new THREE.Euler(0.4, turn + Math.sin(w * 0.9), 0.4 * Math.sin(w * 1.3))), new V(s, s, s));
      else at.makeScale(0, 0, 0);
      this.train.setMatrixAt(i, at);
    }
    this.train.instanceMatrix.needsUpdate = true;
    this.train.visible = on && this.path.length > 6;
  }

  /** It leaves a running stitch behind it, that lasts about as long as anybody remembers where they heard a thing. */
  private lay(a: THREE.Vector3, b: THREE.Vector3): void {
    let t = 0;
    this.floss.add({
      a,
      b,
      c: a.clone().lerp(b, 0.5),
      width: 0.034,
      color: PALE,
      glow: 0.5,
      loose: 0.1,
      dash: 0.34,
      live: (s, dt) => {
        t += dt;
        s.glow = 0.42 * Math.max(0, 1 - t / 3.6);
        s.width = 0.034 * (1 - 0.5 * smooth(t / 3.6));
        s.tail = this.staged ? 1 : clamp((t - 2.4) / 1.4, 0, 1);
        return t < 3.8;
      },
    });
  }

  /** Gold thread along the road from wherever it has got to, to whoever is next. */
  private follow(world: World, c: Land, dt: number): void {
    const b = world.phase === 'road' && c.tale && c.town.heard === null ? bound(world) : null;
    const to = b && { from: Math.max(0, b.from), to: b.to ?? HOME, stop: b.stop };
    if (to && this.wayTo && to.stop !== this.wayTo.stop) this.wayUp = 0;
    if (to) this.wayTo = to;
    this.wayUp = clamp(this.wayUp + (to ? dt * 1.3 : -dt * 3), 0, 1);
    if (!this.wayTo || this.wayUp <= 0) return;
    const LEGS = 9;
    while (this.threads < LEGS) {
      const k = this.threads++;
      this.floss.add({
        width: 0.03,
        color: GOLD,
        glow: 0.3,
        loose: 0,
        dash: 0.52,
        head: 0,
        live: (s) => {
          const w = this.wayTo;
          if (!w || this.wayUp <= 0 || k >= this.threads) {
            this.threads = Math.min(this.threads, k);
            return false;
          }
          const long = Math.max(0.01, w.to - w.from);
          const put = (u: number, out: THREE.Vector3): void => {
            const p = downRoad(lerp(w.from, w.to, u), 0.55);
            out.set(p.x, treadY(p.x, p.z) + 0.07, p.z);
            // Up off the road at both ends of it: out of a mouth, and into another.
            const end = w.stop !== null && this.now === null && u > 0.999 ? mouthOf(world, w.stop) : null;
            if (end) out.set(end.x, end.y + 0.3, end.z);
          };
          put(k / LEGS, s.a);
          put((k + 1) / LEGS, s.b);
          put((k + 0.5) / LEGS, s.c);
          s.c.set(2 * s.c.x - (s.a.x + s.b.x) / 2, 2 * s.c.y - (s.a.y + s.b.y) / 2, 2 * s.c.z - (s.a.z + s.b.z) / 2);
          s.head = this.staged || long < 1.5 ? 0 : clamp(this.wayUp * LEGS - k, 0, 1);
          const pulse = ((this.t * 9) / long) % 1.3;
          s.pulse = pulse * LEGS - k;
          return true;
        },
      });
    }
  }

  // ---------------------------------------------------------------- what they would make of it

  private asked: string | null = null;
  private pause = 0;

  /**
   * What the picture beside her has in it, when nobody is about who could take her for anything: what the next
   * of them to hear it would do to it. She only has to walk up to them, or hold up the hoop.
   */
  wonder(world: World, h: Hero): { key: string; who: { id: number; pos: Hero['pos'] } | null; auto: boolean } | null {
    const c = world.country;
    if (!c?.open || world.phase !== 'road' || !c.tale || this.staged) return null;
    let best: { stop: number; d: number } | null = null;
    STOPS.forEach((s, i) => {
      if (!(c.lamps[i] as Land['lamps'][number]).lit || c.told.includes(i) || c.speech?.stop === i || !wouldBe(world, i)) return;
      const d = flat(soul(world, s.key).pos, h.pos);
      if (d < (h.held.glimpse ? ASKED : BESIDE) && (!best || d < best.d)) best = { stop: i, d };
    });
    const b = best as { stop: number; d: number } | null;
    if (b) {
      const s = soul(world, (STOPS[b.stop] as (typeof STOPS)[number]).key);
      return { key: `${b.stop}/${c.tale.tellings.length}`, who: s, auto: b.d < BESIDE };
    }
    return h.held.glimpse ? { key: `now/${c.tale.tellings.length}`, who: null, auto: false } : null;
  }

  /** `way` is where they are, from the middle of the picture. True when it wants sewing again. */
  consider(world: World, key: string, way: THREE.Vector2, dt: number): boolean {
    const c = world.country;
    if (!c?.tale) return false;
    const stop = key.startsWith('now') ? null : parseInt(key, 10);
    this.pause -= dt;
    if (this.asked !== key || (stop !== null && this.pause <= 0 && this.asking.over)) {
      this.asked = key;
      this.asking.show(c.tale, stop === null ? null : wouldBe(world, stop), 1.1);
      this.pause = 1.1 + 3.6;
    }
    this.asking.way.copy(way);
    return this.asking.step(dt);
  }

  paint(r: THREE.WebGLRenderer, to: Sheet, m: THREE.ShaderMaterial): void {
    this.asking.draw(r, this.press, to, m);
  }

  /** At most one of them a frame. */
  draw(r: THREE.WebGLRenderer): void {
    if (!this.due) return;
    this.due = false;
    const l = this.lamps[this.now ?? this.last ?? 0] as Lamp;
    if (l.sheet) this.telling.draw(r, this.press, l.sheet, l.pic);
  }
}

