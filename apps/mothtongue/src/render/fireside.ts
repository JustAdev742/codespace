// What they are all looking at. The boatmen have a rack for drying nets on, and tonight there is a hoop hung in it,
// with whoever they are talking about sewn on the linen. It has on it what has been said, and as soon as anybody
// opens their mouth to say something else, it has that as well: lightly, for as long as they haven't said it yet.

import * as THREE from 'three';
import { PUSHES, RACK, hearth, turnOf, willBe, type Fireside, type Hearth } from '../sim/fire.ts';
import { HABITS, unsay, type Doing, type Tale } from '../sim/tale.ts';
import type { PartId, World } from '../sim/types.ts';
import { changed } from '../sim/unravel.ts';
import { clamp, smooth } from '../sim/vec.ts';
import { HUNG } from '../sculpt/clutter.ts';
import { Press, sheet } from './draft.ts';
import type { Floss } from './floss.ts';
import { satin } from './hoop.ts';
import { GROUND, roomFor, type Likeness } from './likeness.ts';
import { night } from './paint.ts';
import { tint } from './palette.ts';
import { Rig } from './rig.ts';
import { WOOL, posed, sewnOn } from './rumour.ts';
import { GOLD_LAYER } from './set.ts';
import { habitMark } from './signs.ts';
import { Embroidery, type Rgb } from './stitch.ts';

const V = THREE.Vector3;

/** How finely it is sewn, and how many times a second. */
const FINE = 512;
const BEATS = 12;
/** What somebody has seen with their own eyes is in gold. */
const SEEN: Rgb = tint('goldPale', 1.25);
/** Threads nobody has fastened off, by where on the edge of the hoop they come from: which is what everybody's fingers are itching for. */
const LOOSE = [-0.62, -0.12, 0.42] as const;
const DOINGS: readonly Doing[] = [...HABITS, 'true', 'gift'];

/** Where on her each part of it is: how far over, and how far up, in heroes. */
const WHERE: Record<PartId, readonly [number, number]> = { head: [0.1, 1.08], hands: [0.3, 0.62], back: [-0.28, 0.75], feet: [0.12, 0.1], shadow: [0.45, 0.7] };

/** One of the things that might be about to happen to it, tied to the top of the frame. */
interface Mark {
  rig: Rig;
  e: Embroidery;
}

export class Hung {
  readonly group = new THREE.Group();
  /** The middle of it, wherever it has swung to. */
  readonly at = new V();
  private readonly ring = new THREE.Group();
  private readonly to = sheet(FINE);
  private readonly press = new Press(FINE);
  private readonly pic = satin(this.to);
  private readonly marks = new Map<Doing, Mark>();
  /** Whoever stands in for each of them, by number. */
  readonly likenesses: Likeness[];
  private readonly floss: Floss;
  private readonly way = new THREE.Vector2(-1, -0.4);
  private readonly mouth = new V();
  private readonly face = new V();
  /** Whose it is, and which night's. */
  private about = -1;
  private night: Fireside | null = null;
  private tall = 2.4;
  private beat = 0;
  private due = false;
  private done = 0;
  private flash = 0;
  private swing = 0;
  private t = 0;
  /** How much of a thread there is between it and whoever is talking. */
  private held = 0;
  private by = 0;
  private gold = false;
  private strung = false;
  private out = 0;

  constructor(wood: THREE.BufferGeometry, mat: THREE.Material, floss: Floss, one: Likeness) {
    this.floss = floss;
    this.likenesses = [one];
    const frame = new THREE.Mesh(wood, mat);
    const disc = new THREE.Mesh(new THREE.CircleGeometry(0.5, 72), this.pic);
    disc.position.z = 0.012;
    frame.castShadow = false;
    for (const m of [frame, disc]) m.layers.set(GOLD_LAYER);
    this.ring.add(frame, disc);
    this.group.add(this.ring);
    this.group.visible = false;
    this.pic.uniforms.uRows!.value = 132;
    for (const d of DOINGS) {
      const rig = new Rig([[0, 0, 0]]);
      const e = new Embroidery(habitMark(d), rig.skeleton, GOLD_LAYER, { shadow: false });
      e.shade.visible = false;
      e.fly.value = 0.26;
      e.thread.layers.set(GOLD_LAYER);
      e.cloth.layers.set(GOLD_LAYER);
      this.group.add(e.group);
      this.marks.set(d, { rig, e });
    }
  }

  begin(): void {
    this.night = null;
    this.about = -1;
    this.strung = false;
    this.out = this.held = this.done = 0;
    this.group.visible = false;
    for (const m of this.marks.values()) m.e.clear();
  }

  /** The word that changes it has been said, or unsaid. */
  jog(by: number): void {
    this.swing = by;
    this.flash = Math.max(0, by);
  }

  /** What it is about to be, if it is about to be anything. */
  private coming(f: Fireside): Tale | null {
    if (f.stage === 'answer' || (f.stage === 'change' && !f.spun)) return willBe(f);
    if (f.stage !== 'wait') return null;
    // If she isn't doing anything about it they think about what they were going to say anyway, and then about what has been said.
    if (f.lean) return f.lean.k > 0.08 ? willBe(f) : null;
    return (f.still > 0.9 && f.still < 3.1) || f.still > 4.3 ? willBe(f) : null;
  }

  /** `mouth` finds anybody's, and says whether there is one. */
  update(world: World, dt: number, cam: THREE.PerspectiveCamera, mouth: (who: number, out: THREE.Vector3) => boolean): void {
    const c = world.country?.camp;
    const f = c?.fire ?? null;
    const on = c !== null && c !== undefined && f !== null && (c.part === 'fire' || c.part === 'sleep');
    this.group.visible = on;
    if (!on || !f) return;
    this.t += dt;
    const k = hearth(world);
    if (this.night !== f) {
      this.begin();
      this.night = f;
      this.group.visible = true;
    }
    this.hang(k, dt, world);
    if (!this.strung) this.string();

    const her = this.likenesses[f.about] ?? (this.likenesses[0] as Likeness);
    if (this.about !== f.about) {
      this.about = f.about;
      this.done = 0;
      her.h.pos.x = her.h.pos.z = 0;
      her.cut();
      her.wear([], []);
      this.tall = Math.max(2.3, roomFor(f.tale.details));
    }
    // One thing at a time, for as long as he is saying what he saw.
    const said = f.stage === 'sit' ? [] : f.stage === 'saw' ? f.tale.details.slice(0, f.shown) : f.tale.details;
    const will = this.coming(f);
    her.wear(will?.details ?? said, will?.gaps ?? (f.stage === 'sit' || f.stage === 'saw' ? [] : f.tale.gaps));
    her.only = will ? changed(f.tale, will) : null;
    her.sews = f.stage === 'saw' ? 2.3 : f.stage === 'wait' ? 1.5 : 1.05;
    const room = Math.max(2.3, roomFor(f.tale.details), will ? roomFor(will.details) : 0);
    this.tall += (room - this.tall) * (1 - Math.exp(-dt * 2.6));
    if (f.stage !== 'sit') this.done = Math.min(1, this.done + dt * 0.62);

    this.beat += dt * BEATS;
    if (this.beat >= 1) {
      posed(her, this.tall, this.way, Math.min(0.2, this.beat / BEATS));
      this.beat %= 1;
      this.due = true;
    }

    // Whoever has got the end of it.
    const turn = turnOf(f);
    const who = f.stage === 'saw' ? f.saw : turn.who;
    const talks = f.stage === 'saw' || f.stage === 'open' || f.stage === 'wait' || f.stage === 'answer' || f.stage === 'change';
    this.held = clamp(this.held + (talks && this.by === who ? dt * 1.7 : -dt * 3.2), 0, 1);
    if (this.held === 0) {
      this.by = who;
      this.gold = f.stage === 'saw';
    }
    if (mouth(this.by, this.face)) this.mouth.copy(this.face);
    const right = new V(1, 0, 0).applyQuaternion(this.ring.quaternion);
    // Whatever would go next, if somebody were to say that it isn't so.
    if (!(f.stage === 'swear' && f.t >= 6.6)) {
      const [x, h] = WHERE[changed(f.tale, unsay(f.tale))];
      this.wrong.copy(this.at).addScaledVector(right, x * HUNG.r).y += (2 * (GROUND + (h * 1.76) / this.tall) - 1) * HUNG.r;
    }
    const d = this.mouth.clone().sub(this.at);
    this.way.set(d.dot(right), d.y).normalize();

    // What is going to be done to it.
    const doing: Doing | null = f.stage === 'open' || f.stage === 'wait' ? (f.lean && f.lean.k > 0.08 ? PUSHES[f.lean.how] : turn.teller.habit) : f.stage === 'answer' ? (f.took ? PUSHES[f.took] : turn.teller.habit) : f.stage === 'change' ? (f.took ? PUSHES[f.took] : turn.teller.habit) : null;
    const top = new V(0, 1.17, 0.09).applyQuaternion(this.ring.quaternion).add(this.at);
    const big = 0.56 * (1 + 0.1 * Math.exp(-this.flash));
    for (const [name, m] of this.marks) {
      const want = name === doing ? 1 : 0;
      if (want === 0 && m.e.cover === 0) {
        m.e.group.visible = false;
        continue;
      }
      m.e.group.visible = true;
      m.rig.at(0).makeRotationFromEuler(new THREE.Euler(0, this.ring.rotation.y, this.ring.rotation.z * 1.5, 'YXZ')).scale(new V(big, big, big)).setPosition(top);
      m.e.glow.value = 0.6 + 0.5 * Math.exp(-this.flash * 2);
      m.e.update(dt, want, 3.2, 6);
      m.e.seen(cam.position.distanceTo(top), 9);
    }
  }

  /** Where it hangs, and how much it is swinging. */
  private hang(k: Hearth, dt: number, world: World): void {
    const { ring } = this;
    const p = k.at(RACK[0], RACK[1]);
    const y = world.ground(p.x, p.z) + HUNG.y;
    this.swing *= Math.exp(-dt * 1.5);
    this.flash += dt;
    const w = 0.012 * Math.sin(this.t * 0.9) + this.swing * 0.09 * Math.sin(this.t * 5.2);
    ring.rotation.set(0.03 * Math.sin(this.t * 0.7) + 0.05 * this.swing * Math.sin(this.t * 4.1), k.yaw + Math.PI / 2, w, 'YXZ');
    // It hangs by the top of it.
    this.at.set(p.x, y, p.z);
    ring.position.copy(this.at).add(new V(0, HUNG.r, 0)).add(new V(0, -HUNG.r, 0).applyQuaternion(ring.quaternion));
    this.at.copy(ring.position);
    this.front.set(0, 0, 1).applyQuaternion(ring.quaternion);
    ring.scale.setScalar(HUNG.r * 2);
    // There is only the one fire to see it by, and tonight that is going out.
    const c = world.country?.camp;
    const low = c?.part === 'sleep' ? 0.3 : 1;
    this.out += (low - this.out) * (1 - Math.exp(-dt * (this.out === 0 ? 99 : 0.7)));
    const flicker = 0.05 * Math.sin(this.t * 7.3) + 0.04 * Math.sin(this.t * 11.9 + 2);
    this.pic.uniforms.uDone!.value = smooth(this.done);
    this.pic.uniforms.uLift!.value = (0.92 + flicker + 0.55 * Math.exp(-this.flash * 2.4) * (this.night?.spun ? 1 : 0)) * this.out;
  }

  /** The thread from whoever is talking, and the ones nobody has done anything about. */
  private string(): void {
    this.strung = true;
    const mine = this.night;
    const still = (): boolean => this.night === mine && mine !== null;
    this.floss.add({
      width: 0.026,
      color: WOOL,
      glow: 0.34,
      loose: 0.06,
      needle: true,
      live: (s) => {
        s.color = this.gold ? SEEN : WOOL;
        s.slub = !this.gold;
        s.glow = this.gold ? 0.6 : 0.34;
        s.a.copy(this.mouth).y -= 0.03;
        // On to whichever part of the edge is nearest.
        const a = Math.atan2(this.way.x, this.way.y);
        s.b.set(Math.sin(a) * HUNG.r * 0.98, Math.cos(a) * HUNG.r * 0.98, 0.05).applyQuaternion(this.ring.quaternion).add(this.at);
        s.c.lerpVectors(s.a, s.b, 0.5).y -= 0.2;
        s.head = this.group.visible ? smooth(this.held) : 0;
        return still();
      },
    });
    LOOSE.forEach((x, i) =>
      this.floss.add({
        width: 0.02,
        color: i === 1 ? SEEN : WOOL,
        slub: i !== 1,
        glow: 0.3,
        loose: 0.3,
        live: (s) => {
          const y = -Math.sqrt(1 - x * x);
          s.a.set(x * HUNG.r, y * HUNG.r, 0.05).applyQuaternion(this.ring.quaternion).add(this.at);
          const long = 0.34 + 0.12 * i;
          s.b.copy(s.a);
          s.b.y -= long;
          s.b.x += 0.06 * Math.sin(this.t * 1.1 + i * 2) + night.uWind.value.x * 0.05;
          s.b.z += 0.05 * Math.sin(this.t * 0.9 + i) + night.uWind.value.z * 0.05;
          s.c.lerpVectors(s.a, s.b, 0.5).addScaledVector(night.uWind.value as THREE.Vector3, 0.06);
          s.head = this.group.visible ? 1 : 0;
          return still();
        },
      }),
    );
  }

  /** Which way it faces: at whoever is on the inland side. */
  readonly front = new V();
  /** Where the last thing they got wrong is on it. */
  readonly wrong = new V();

  /** Everything it will ever be drawn with, before it is wanted. */
  async ready(r: THREE.WebGLRenderer): Promise<void> {
    for (const l of this.likenesses) {
      l.sewn();
      await this.press.ready(r, l.scene, l.cam);
    }
  }

  draw(r: THREE.WebGLRenderer): boolean {
    if (!this.due || !this.group.visible) return false;
    this.due = false;
    sewnOn(this.likenesses[this.about] ?? (this.likenesses[0] as Likeness), r, this.press, this.to, this.pic);
    return true;
  }
}

