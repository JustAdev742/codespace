// Acting. The simulation says what somebody is doing; this says what it looks like on them.

import * as THREE from 'three';
import type { Puppet } from '../sculpt/jobs.ts';
import { BONE } from '../sculpt/rig.ts';
import { RUN } from '../sim/hero.ts';
import { JUMP, sinceBelief } from '../sim/people.ts';
import { WAKE } from '../sim/step.ts';
import type { CryId, Hero, Person, World } from '../sim/types.ts';
import { clamp, forward, lerp, smooth, yawTo } from '../sim/vec.ts';
import { Body, CHANNEL, type Pose, type Style } from './body.ts';
import { hash, noise3 } from './noise.ts';

export const TURN = Math.PI * 2;
/** 0 before `a`, 1 after `b`. */
export const ramp = (t: number, a: number, b: number): number => smooth((t - a) / (b - a));
/** Rises to 1 at the middle and falls again. */
export const hump = (t: number, a: number, b: number): number => {
  const k = clamp((t - a) / (b - a), 0, 1);
  return Math.sin(k * Math.PI);
};

/** Blinks, stares and talks. */
export class Face {
  private blink: number;
  private shut = 0;
  private talk = 0;
  private loud = 0;
  private beat = 0;
  private readonly seed: number;

  constructor(seed: number) {
    this.seed = seed;
    this.blink = 1 + hash(seed) * 3;
  }

  say(text: string, loud: number): void {
    this.talk = 0.35 + text.length * 0.052;
    this.loud = loud;
    this.beat = 0;
  }

  /** Keeps them closed for as long as somebody goes on asking. */
  sleep(): void {
    this.shut = 0.1;
  }

  get talking(): boolean {
    return this.talk > 0;
  }

  /** `wide` 0 relaxed, 1 all the way open; `gape` is how far the jaw hangs when nobody is speaking. */
  apply(p: Pose, dt: number, wide: number, gape: number, brow: number): void {
    this.blink -= dt * (1 - wide * 0.75);
    if (this.blink <= 0) {
      this.shut = 0.11;
      this.blink = 1.6 + hash(this.seed + Math.floor(performanceBeat)) * 3.6;
      performanceBeat += 1.7;
    }
    this.shut -= dt;
    let jaw = gape;
    if (this.talk > 0) {
      this.talk -= dt;
      this.beat += dt * (7.2 + 2 * this.loud);
      const syll = 0.5 + 0.5 * Math.sin(this.beat * TURN * 0.62 + Math.sin(this.beat * 2.7) * 1.6);
      jaw = Math.max(gape * 0.5, (0.12 + 0.5 * this.loud) * syll * Math.min(1, this.talk * 6) + 0.06 * this.loud);
    }
    p.face(jaw, this.shut > 0 ? 1.15 : lerp(0.14, -0.2, wide), brow + (this.talk > 0 ? 0.35 * Math.sin(this.beat * 1.9) : 0));
  }
}
let performanceBeat = 0;

// ------------------------------------------------------------------ the crowd

const FOLK: readonly { style: Partial<Style>; stoop: number; crouch: number; jig: number; hold: 'level' | 'port' | 'lean' | 'shoulder' }[] = [
  { style: { bounce: 0.8 }, stoop: 0.02, crouch: 0.02, jig: 0.6, hold: 'port' },
  { style: { bounce: 1.7, lift: 1.7, wide: 0.9 }, stoop: 0.05, crouch: 0.05, jig: 1.7, hold: 'level' },
  { style: { walk: 0.85, run: 1.9, lift: 0.7, sway: 1.8 }, stoop: 0.24, crouch: 0.05, jig: 0.8, hold: 'lean' },
  { style: { bounce: 1.1 }, stoop: 0.06, crouch: 0.02, jig: 1, hold: 'lean' },
  { style: { bounce: 1.2, lift: 1.2 }, stoop: 0, crouch: 0.03, jig: 1.1, hold: 'level' },
  { style: { walk: 0.95, sway: 1.9, wide: 1.2 }, stoop: 0.08, crouch: 0.02, jig: 0.7, hold: 'port' },
  { style: { bounce: 1.3 }, stoop: 0.04, crouch: 0.03, jig: 1.2, hold: 'level' },
  { style: { bounce: 1.3 }, stoop: 0.04, crouch: 0.03, jig: 1.2, hold: 'level' },
  { style: { walk: 1.25, sway: 2.4, wide: 1.45, bounce: 1.5, lift: 0.8 }, stoop: 0.04, crouch: 0.01, jig: 0.4, hold: 'shoulder' },
  { style: { sway: 1.5 }, stoop: 0.08, crouch: 0.03, jig: 0.8, hold: 'shoulder' },
  { style: { bounce: 1.8, lift: 1.5, walk: 0.9 }, stoop: 0.02, crouch: 0.04, jig: 1.8, hold: 'level' },
  { style: { bounce: 1.1 }, stoop: 0.02, crouch: 0.02, jig: 0.9, hold: 'port' },
  { style: { walk: 1.05, bounce: 0.5, sway: 0.5, wide: 0.85, lift: 0.8 }, stoop: -0.03, crouch: 0, jig: 0.15, hold: 'port' },
];

/** What each of the twelve does with themselves when they are frightened, once they have finished jumping. */
type Fright = 'brace' | 'hug' | 'squint' | 'pray' | 'cheeks' | 'scold' | 'point' | 'shade';
const FRIGHT: readonly Fright[] = ['brace', 'shade', 'squint', 'pray', 'cheeks', 'scold', 'point', 'point', 'hug', 'cheeks', 'cheeks', 'shade'];

export const styleOf = (s: Partial<Style>): Style => ({ walk: 1.1, run: 2.35, lift: 1, bounce: 1, sway: 1, wide: 1.05, toes: 0.2, ...s });

/** Where someone's head is, for being looked at. */
export const HEAD = 1.55;

export class FolkActor {
  readonly body: Body;
  readonly face: Face;
  readonly id: number;
  private readonly seed: number;
  private readonly me: (typeof FOLK)[number];
  private last = '';
  private before = '';
  private spin = 0;
  private prone = false;
  private armed = true;
  private kick = 0;
  /** Brush strokes of dust and thumps ask for this. */
  landed = false;
  /** Who else ought to hear it: he points at her, and turns his head to tell them. */
  audience: THREE.Vector3 | null = null;
  /** What he is holding is in his other hand, so that it doesn't stand between her and whoever is looking. */
  swapped = false;

  constructor(made: Puppet, mat: THREE.Material, id: number, layer: number) {
    this.id = id;
    this.seed = id * 17.3 + 4;
    this.me = FOLK[id] as (typeof FOLK)[number];
    this.body = new Body(made, mat, styleOf(this.me.style), layer);
    this.face = new Face(id + 3);
  }

  /** Frightened, in whichever way is theirs. Returns how wide the eyes are, how far the jaw has dropped, and the brow. */
  private afraid(world: World, p: Person, h: Hero, lookYaw: number, lookPitch: number, dist: number, run: number): [number, number, number] {
    const b = this.body;
    const q = b.pose;
    const t = world.t;
    const near = clamp((8 - dist) / 5, 0, 1);
    const tremble = Math.sin(t * 57 + this.seed) * (0.012 + 0.014 * near);
    const since = sinceBelief(world, p);
    const cry = h.cry?.id;
    const phase = b.phase * TURN;
    if (since < JUMP + 0.1) {
      // Up goes everything they have got.
      const k = hump(since, -0.12, JUMP + 0.34);
      q.snap = 3.2;
      q.hips(0, 0.07 * k, -0.1 * k, -0.24 * k);
      q.spine(-0.44 * k, 0.12 * Math.sin(this.seed));
      q.head(-0.34 * k, lookYaw);
      q.handL(0.5, 1.1 + 0.24 * k, 0.16, 0.9);
      if (p.armed) q.shaft(-0.5, 1.02 + 0.2 * k, 0.12, -0.42, 0.86, -0.16, 'right');
      else q.handR(-0.5, 1.12 + 0.22 * k, 0.16, 0.9);
      q.feet(0.2, 0.13 * k, 0.2, -0.2, 0.1 * k, 0.1);
      return [1, 0.66, 1];
    }
    q.snap = 1.4;
    // Something is coming this way.
    if ((h.state === 'cast' || h.state === 'charge' || h.state === 'burst') && dist < 7) {
      q.snap = 2.4;
      q.hips(tremble, -0.26, -0.05, 0.16);
      q.spine(0.78, 0, tremble);
      q.head(0.5, lookYaw * 0.4);
      q.handL(0.13, 0.96, 0.26, 0.9);
      if (p.armed) q.shaft(-0.2, 0.62, 0.3, -0.2, 0.96, 0.12, 'right');
      else q.handR(-0.13, 0.96, 0.26, 0.9);
      return [0, 0.1, 1];
    }
    const shield = p.behind === null ? undefined : world.people.find((o) => o.id === p.behind);
    if (shield && Math.hypot(shield.pos.x - p.pos.x, shield.pos.z - p.pos.z) < 1.4) {
      // Behind somebody, looking round them.
      const side = Math.sin(t * 0.9 + this.seed) > 0 ? 1 : -1;
      const low = this.id === 8 ? 0.33 : 0.15;
      q.hips(0.13 * side + tremble, -low, 0.02, 0.1);
      q.spine(0.34, 0, -0.26 * side);
      q.head(lookPitch - 0.1, lookYaw - 0.1 * side, 0.2 * side);
      q.handL(0.17, 0.86 - low * 0.4 + tremble, 0.44, 0.5);
      if (p.armed) q.shaft(-0.3, 0.66, 0.06, -0.12, 1, -0.1, 'right');
      else q.handR(-0.17, 0.86 - low * 0.4 - tremble, 0.44, 0.5);
      return [1, 0.2, 1];
    }
    q.hips(tremble, -0.06 - 0.07 * near, -0.05, -0.06, 0.2 * Math.sin(this.seed));
    q.head(lookPitch, lookYaw, 0.1 * Math.sin(this.seed * 3));
    if (run > 0.3) {
      // Going, and not looking where.
      q.spine(0.1 - run * 0.2, 0, tremble);
      q.handL(0.42, 1.06 + 0.1 * Math.sin(phase), 0.24, 0.8);
      if (p.armed) q.shaft(-0.4, 0.9, 0.2, -0.2, 0.96, 0.3, 'right');
      else q.handR(-0.42, 1.06 - 0.1 * Math.sin(phase), 0.24, 0.8);
      return [1, 0.4, 1];
    }
    // Too bright to look at, if she is on fire; too high up, if she has got wings.
    const bright = cry === 'fire' ? near : 0;
    let how = FRIGHT[this.id] ?? 'hug';
    if (how === 'cheeks' && p.armed) how = 'hug';
    const beat = Math.sin(t * 1.1 + this.seed * 1.7);
    switch (how) {
      case 'brace':
        // At arm's length, and all of it shaking.
        q.hips(tremble * 1.4, -0.12, -0.14, -0.1);
        q.spine(-0.12 - 0.1 * near, 0.1);
        q.shaft(-0.16, 0.8 + tremble, 0.24, 0.1 + tremble * 3, 0.2, 1);
        break;
      case 'hug':
        q.spine(0.2 + 0.2 * near, 0, tremble);
        q.shaft(-0.08, 0.74 + tremble, 0.2, 0.1, 1, 0.06);
        break;
      case 'squint':
        q.spine(0.26, 0, 0.06 * beat);
        q.head(lookPitch - 0.16, lookYaw + 0.2 * beat, 0.14);
        q.handL(0.07, 1.2 + tremble, 0.24, 0.8);
        q.shaft(-0.26, 0.84, 0.24, 0.02, 1, -0.02, 'right');
        break;
      case 'pray':
        // On his knees, with both hands round the crook.
        q.hips(0, -0.33, -0.04, 0.04);
        q.feet(0.1, 0.04, -0.36, -0.1, 0.04, -0.36);
        q.spine(0.1 + 0.12 * Math.max(0, beat), 0, tremble);
        q.head(lookPitch - 0.1 + 0.3 * Math.max(0, beat), lookYaw);
        q.shaft(0, 0.5 + tremble, 0.3, 0.02, 1, 0.05);
        break;
      case 'cheeks':
        q.spine(-0.08 + 0.2 * near, 0.16 * beat, 0.08 * beat);
        q.head(lookPitch, lookYaw, 0.12 * beat);
        q.handL(0.14, 1.14 + tremble, 0.19, 1);
        q.handR(-0.14, 1.14 - tremble, 0.19, 1);
        return [1, 0.52, 1];
      case 'scold':
        q.spine(0.06, 0.24);
        q.handL(0.14 + lookYaw * 0.4, 0.96 + 0.05 * Math.sin(t * 9), 0.6, 0.3);
        q.shaft(-0.3, 0.82, 0.12, -0.05, 1, 0, 'right');
        return [0.8, 0.34, 0.2];
      case 'point': {
        // Look at that. Are you looking at that?
        q.spine(-0.14, 0.3);
        q.head(lookPitch * 0.6, beat > 0.3 ? lookYaw + 1.1 : lookYaw);
        q.handL(0.12 + lookYaw * 0.4, 1.03 + tremble, 0.62, 0.2);
        q.shaft(-0.38, 0.76, -0.04, -0.32, 0.92, -0.14, 'right');
        return [1, 0.4, 1];
      }
      default:
        // One arm up in front of the eyes, and the other keeping it off.
        q.spine(-0.18 - 0.12 * near, -0.28, 0.1);
        q.head(0.12, lookYaw - 0.4);
        q.handL(-0.02, 1.16 + tremble, 0.3, 0.9);
        q.shaft(-0.24, 0.86, 0.34, 0.2, 0.34, 1, 'right');
        return [0.4, 0.2, 1];
    }
    if (bright > 0.4 && how !== 'pray') q.head(lookPitch + 0.1, lookYaw - 0.5 * bright);
    return [1, 0.2 + 0.24 * near, 1];
  }

  update(world: World, p: Person, at: { x: number; y: number; z: number }, yaw: number, dt: number, wind: THREE.Vector3): void {
    const b = this.body;
    const q = b.pose;
    const me = this.me;
    const t = world.t;
    const s = p.st;
    const h = world.heroes[p.target] ?? (world.heroes[0] as Hero);
    if (p.state !== this.last) {
      this.before = this.last;
      this.last = p.state;
      if (p.state === 'down') this.prone = this.before === 'attack' && p.attack === 'charge';
      if (p.state === 'recover' && this.before === 'errand') this.kick = 0.45;
      if (this.before === '' || p.state === 'return' || p.state === 'enter') b.reset();
    }
    this.kick = Math.max(0, this.kick - dt);

    // What they are frightened of, and how much.
    const fear = clamp(1.1 - p.nerve, 0, 1);
    const jig = me.jig * (0.5 + fear * 0.8);
    const n = (k: number, hz: number): number => noise3(t * hz + this.seed, k * 7.1, this.seed);
    const sway = n(1, 0.5) * 0.05 * me.jig;
    const phase = b.phase * TURN;
    const run = smooth((b.speed - 1.9) / 2.4);
    const dx = h.pos.x - at.x;
    const dz = h.pos.z - at.z;
    const dist = Math.hypot(dx, dz);
    const lookYaw = Math.atan2(Math.sin(Math.atan2(dx, dz) - yaw), Math.cos(Math.atan2(dx, dz) - yaw));
    const wake = world.ending === 'dead';
    const tall = h.cry?.id === 'giant' ? 5.5 : h.cry ? 0.35 : h.state === 'down' ? -1.25 : 0;
    const lookPitch = -Math.atan2(h.pos.y + HEAD + tall - (at.y + HEAD), Math.max(1.4, dist));
    b.gaze.set(h.pos.x, h.pos.y + 1.45 + tall, h.pos.z);

    q.snap = 1;
    q.tuck = 0;
    q.planted();
    q.tumble(this.spin);
    q.carry(1);
    q.shrug(0);
    q.gripL = 0.42;
    q.gripR = 0;
    let wide = fear * 0.25;
    let gape = 0;
    let brow = -0.35;

    const stand = (crouch = me.crouch, pitch = me.stoop, twist = 0): void => {
      q.hips(sway, -crouch, 0, 0.02, n(2, 0.4) * 0.1 * jig);
      q.spine(pitch + n(3, 0.8) * 0.04 * jig + run * 0.16, twist + n(4, 0.6) * 0.08 * jig, n(5, 0.5) * 0.05);
      q.head(lookPitch, lookYaw, n(6, 0.5) * 0.12 * jig);
    };
    const shiver = (a: number): number => Math.sin(t * 57 + this.seed) * a;
    /** On the ground, leaning back on one hand with the other one up. `heard`: he has been spoken to, and it comes down again. */
    const sit = (heard: number): void => {
      const scoot = Math.sin(t * 6) * 0.03 * Math.min(1, b.speed);
      q.snap = 1.3;
      q.hips(0, -0.54, -0.1 + scoot, -0.1);
      q.spine(-0.3 + 0.14 * heard);
      q.head(lookPitch - 0.14 + 0.1 * heard, lookYaw, 0.16 * heard);
      q.handL(0.34, 0.09, -0.24 - scoot, 0.3);
      q.handR(-0.18 - 0.06 * heard + n(8, 2) * 0.05, 0.62 - 0.3 * heard + n(9, 2) * 0.05, 0.34 - 0.08 * heard, 0.4);
      q.feet(0.17, 0.07, 0.5 + scoot, -0.14, 0.07, 0.36 - scoot);
      wide = 0.85;
      brow = 1 - 0.4 * heard;
      gape = 0.05;
    };
    const carryWeapon = (): void => {
      const w = Math.sin(t * 1.7 + this.seed) * 0.012;
      const pump = Math.sin(phase) * 0.05 * smooth(b.speed / 2);
      if (p.weapon === 'horn') {
        q.shaft(-0.19, 0.74 + w, 0.06, 0.12, 0.3, 1, 'right');
        q.handL(0.07, 0.62, -0.17, 0.5);
      } else if (me.hold === 'level') q.shaft(-0.17, 0.68 + w + pump, 0.1, 0.24, 0.4 - fear * 0.1, 0.9);
      else if (me.hold === 'lean') q.shaft(-0.24, 0.84 + w, 0.22 + pump, 0.03, 1, -0.02, 'right');
      else if (me.hold === 'shoulder') {
        q.shaft(-0.2, 0.86 + w, 0.2, -0.22, 0.72, -0.62, 'right');
        q.handL(0.27, 0.66, 0.05, 0.7);
      } else q.shaft(-0.17, 0.7 + w + pump, 0.22, 0.4, 0.86, 0.2);
      if (me.hold === 'lean') q.handL(0.29, 0.62, 0.05 - pump * 3);
    };

    switch (p.state) {
      case 'watch':
      case 'return':
      case 'stroll':
      case 'enter':
        stand();
        carryWeapon();
        if (wake) {
          // Leaning on whatever they were hitting her with.
          const w = Math.sin(t * 1.3 + this.seed) * 0.008;
          q.head(lookPitch * 0.85, lookYaw + 0.5 * n(8, 0.3), 0.09 * me.jig * Math.sin(this.seed));
          if (p.weapon !== 'horn' && b.speed < 1.2) {
            q.shaft(-0.25, 0.94 + w, 0.27, 0.04, 1, -0.04, 'right');
            if (this.id % 3 === 0) q.handL(-0.12, 1.02 + w, 0.27, 0.4);
            else if (this.id % 3 === 1) q.handL(0.27, 0.88, -0.02, 0.9);
            else q.handL(0.24, 0.62, 0.04, 0.2);
          }
          brow = 0.35;
          wide = 0.1;
        }
        if (world.phase === 'last' && p.kind === 'recruit') {
          q.hips(sway, -0.05, 0, 0.02);
          q.shaft(-0.17, 0.7, 0.1, 0.18, 0.2 + shiver(0.03), 0.95);
          wide = 0.7;
          brow = 0.5;
        }
        break;
      case 'approach':
        stand(0.05, 0.2 + me.stoop * 0.5);
        if (p.attack === 'sweep') q.shaft(-0.2, 0.86, 0.1, -0.2, 0.9, 0.1);
        else q.shaft(-0.17, 0.72, 0.1, 0.12, 0.08, 1);
        brow = -0.9;
        break;
      case 'windup': {
        const k = ramp(s, 0, p.hold * 0.55);
        const hold = shiver(0.012 * k);
        q.snap = 1.4;
        if (p.attack === 'thrust') {
          q.hips(0.02 + hold, -0.07 * k, -0.13 * k, 0, -0.34 * k);
          q.spine(-0.12 * k, -0.42 * k, 0.06);
          q.shaft(-0.21, 0.8, -0.16 * k + 0.04, 0.2, 0.06, 1);
          q.gripL = 0.46;
        } else if (p.attack === 'sweep') {
          q.hips(-0.03 + hold, -0.05 * k, -0.04 * k, 0, -0.3 * k);
          q.spine(-0.16 * k, -0.62 * k, -0.12 * k);
          q.shaft(-0.26, 1.06, -0.02, -0.42, 0.78, -0.6 * k);
          q.gripL = 0.22;
        } else {
          q.hips(hold, -0.15 * k, -0.12 * k, 0.12);
          q.spine(0.42 * k, -0.1);
          q.shaft(-0.2, 0.6, -0.02, 0.1, 0.05, 1);
          // Pawing the ground.
        }
        q.head(lookPitch, lookYaw);
        brow = -1;
        wide = 0.4;
        gape = 0.25 * k;
        break;
      }
      case 'attack': {
        q.snap = 3.2;
        q.head(-0.05, 0);
        if (p.attack === 'thrust') {
          const k = ramp(s, 0, 0.09);
          q.hips(0, -0.09, 0.12 * k, 0.1, 0.3 * k);
          q.spine(0.3 * k, 0.46 * k);
          q.shaft(lerp(-0.2, -0.05, k), lerp(0.8, 0.84, k), lerp(-0.1, 0.36, k), 0.05, 0, 1);
          q.gripL = 0.42;
        } else if (p.attack === 'sweep') {
          const a = lerp(-2.2, 1.75, ramp(s, 0, 0.17));
          q.hips(0, -0.08, 0.05, 0.05, a * 0.22);
          q.spine(0.24, a * 0.34);
          q.shaft(Math.sin(a) * 0.16, 0.82, 0.16 + Math.cos(a) * 0.12, Math.sin(a), 0.02 - 0.1 * Math.cos(a), Math.cos(a));
          q.gripL = 0.24;
        } else {
          q.snap = 1.6;
          q.hips(0, -0.09, 0, 0.12);
          q.spine(0.42, 0.1);
          q.shaft(-0.17, 0.64, 0.12, 0.08, -0.02, 1);
        }
        brow = -1;
        gape = 0.5;
        wide = 0.6;
        break;
      }
      case 'recover': {
        const k = 1 - ramp(s, p.hold * 0.35, p.hold);
        stand(0.03 + 0.06 * k, me.stoop + 0.3 * k, 0.4 * k);
        if (this.kick > 0) {
          q.handL(0.16, 0.92, 0.5, 0.6);
          q.shaft(-0.2, 0.9, 0.3, -0.2, 0.9, 0.3, 'right');
          q.spine(0.4, 0);
        } else if (k > 0.35) q.shaft(0.02, 0.62, 0.3, 0.45, -0.42, 0.8);
        else carryWeapon();
        wide = 0.5;
        break;
      }
      case 'stagger': {
        const k = 1 - ramp(s, 0.16, 0.42);
        const side = hash(this.seed + Math.floor(p.vel.x * 10)) > 0.5 ? 1 : -1;
        q.snap = 2.2;
        q.hips(0, -0.05 * k, -0.08 * k, -0.18 * k, side * 0.3 * k);
        q.spine(-0.42 * k, side * 0.45 * k, side * 0.2 * k);
        q.head(-0.35 * k, -side * 0.5 * k, side * 0.3 * k);
        q.handL(0.5, 1.02 + 0.1 * k, 0.12, 0.8);
        q.shaft(-0.45, 0.94, 0.08, -0.5, 0.78, 0.3, 'right');
        wide = 1;
        gape = 0.45 * k;
        brow = 0.8;
        break;
      }
      case 'down': {
        const rise = ramp(s, p.hold - 0.5, p.hold - 0.05);
        const flop = 1 - ramp(s, 0.08, 0.42);
        const lie = this.prone ? 1.46 : -1.4;
        q.snap = s < 0.2 ? 2 : 1.3;
        if (rise < 0.3) {
          q.tumble(this.spin + lie, -0.53);
          if (this.prone) {
            q.hips(0, 0, 0);
            q.spine(-0.12);
            q.head(-0.3 - 0.2 * hump(s, 0.5, 1.1), 0.4);
            q.handL(0.34, 1.3, 0.05, 0.6);
            q.handR(-0.36, 1.25, 0.05, 0.6);
            q.feet(0.16, 0.08 + flop * 0.22, -0.05 - flop * 0.4, -0.14, 0.06 + flop * 0.12, -0.04 - flop * 0.3);
          } else {
            q.hips(0, 0, 0, 0.1);
            q.spine(0.16 - flop * 0.2);
            q.head(0.45 - flop * 0.6, n(7, 1.4) * 0.6);
            q.handL(0.44, 0.92 + flop * 0.25, 0.02 + flop * 0.35, 0.5);
            q.handR(-0.46, 0.86 + flop * 0.25, 0.02 + flop * 0.3, 0.5);
            q.feet(0.15, 0.2 + flop * 0.3, -0.02 + flop * 0.5, -0.13, 0.1 + flop * 0.34, -0.04 + flop * 0.42);
          }
          q.shaft(-0.52, 0.8, -0.02, -0.75, 0.5, 0.02, p.armed ? 'right' : 'none');
        } else {
          q.snap = 1.5;
          q.hips(0, -0.2 * (1 - rise), 0, 0.3);
          q.spine(0.5 * (1 - rise) + me.stoop);
          q.head(lookPitch, lookYaw);
          if (p.armed) carryWeapon();
          else {
            q.handL(0.3, 0.6, 0.15);
            q.handR(-0.3, 0.6, 0.15);
          }
        }
        wide = 0.8;
        gape = 0.3 * flop;
        brow = 0.7;
        break;
      }
      case 'tossed': {
        q.snap = 2;
        this.spin -= dt * 8.6;
        q.tumble(this.spin, 0);
        q.hips(0, 0, 0);
        q.spine(-0.3);
        q.head(-0.3, Math.sin(t * 9) * 0.5);
        q.handL(0.5, 1.2 + Math.sin(t * 21) * 0.14, 0.1 + Math.cos(t * 21) * 0.2, 0.9);
        q.handR(-0.5, 1.2 - Math.sin(t * 19) * 0.14, 0.1 - Math.cos(t * 19) * 0.2, 0.9);
        q.feet(0.24, 0.16 + Math.sin(t * 17) * 0.08, 0.2 * Math.cos(t * 17), -0.24, 0.16 - Math.sin(t * 17) * 0.08, -0.2 * Math.cos(t * 17));
        wide = 1;
        gape = 0.6;
        brow = 1;
        break;
      }
      case 'awed':
      case 'astonished': {
        q.snap = 1.8;
        q.hips(0, -0.02, -0.07, -0.08);
        q.spine(-0.24 + shiver(0.006));
        q.head(lookPitch - 0.06, lookYaw);
        if (this.swapped && p.weapon !== 'horn') {
          q.gripL = 0;
          q.handR(-0.3, 0.9, 0.26, 0.4);
          q.shaft(0.33, 0.66, 0.06, 0.24, 0.9, 0.2, 'left');
        } else {
          q.handL(0.3, 0.9, 0.26, 0.4);
          q.shaft(-0.31, 0.66, 0.1, -0.2, 0.9, 0.34, 'right');
        }
        if (p.weapon === 'horn') q.shaft(-0.3, 0.6, 0.12, -0.1, -0.6, 0.6, 'right');
        wide = 1;
        gape = p.state === 'astonished' ? 0.55 : 0.32;
        brow = 1;
        break;
      }
      case 'shout': {
        // Everybody looks where this person is pointing.
        const k = ramp(s, 0, 0.1);
        q.snap = 2.4;
        let to = lookYaw;
        let round = 0;
        let [turn, hip, back] = [0, 0, 0];
        if (this.audience) {
          round = ramp(s, 0.02, 0.16) * (1 - ramp(s, 0.8, 1));
          const a = Math.atan2(this.audience.x - at.x, this.audience.z - at.z) - yaw;
          turn = Math.atan2(Math.sin(a), Math.cos(a));
          // As far as the hips go, then the back, and then the neck.
          const all = clamp(Math.abs(turn), 0, 2.45) * Math.sign(turn) * round;
          hip = clamp(all * 0.3, -0.6, 0.6);
          back = clamp(all * 0.3, -0.62, 0.62);
          to = lerp(lookYaw, clamp(all - hip - back, -1.3, 1.3), round);
          if (round > 0.5) b.gaze.copy(this.audience);
        }
        q.hips(0, -0.03, 0.05 * k, 0.02, 0.35 * k * (1 - round) + hip);
        q.spine(-0.1 + 0.06 * Math.sin(t * 24), 0.28 * k * (1 - round) + back, 0.05);
        q.head(lookPitch * (1 - round) - 0.12, to, 0.06);
        if (this.swapped && p.weapon !== 'horn') {
          q.gripL = 0;
          q.handR(-0.16 + lookYaw * 0.4, 1.0 + shiver(0.01), 0.6, 0.3);
          q.shaft(0.36, 0.74, -0.02, 0.4, 0.86, -0.1, 'left');
        } else {
          q.handL(0.16 + lookYaw * 0.4, 1.0 + shiver(0.01), 0.6, 0.3);
          q.shaft(-0.36, 0.74, -0.02, -0.4, 0.86, -0.1, 'right');
        }
        if (p.weapon === 'horn') q.shaft(-0.3, 0.6, 0.12, -0.1, -0.6, 0.6, 'right');
        wide = 1;
        gape = 0.62;
        brow = 1;
        break;
      }
      case 'believe':
        [wide, gape, brow] = this.afraid(world, p, h, lookYaw, lookPitch, dist, run);
        break;
      case 'fetch': {
        const look = Math.max(0, Math.sin(t * 5 + this.seed));
        if (p.landed) {
          const k = hump(s, -0.05, 0.62);
          q.snap = 2;
          q.hips(0, -0.17 * k, -0.12 * k, 0.5 * k);
          q.spine(0.9 * k + 0.1);
          q.head(-0.5 * k, 0.5 * look);
          q.handL(0.27, 0.5, 0.05, 0.3);
          if (p.armed) carryWeapon();
          else q.handR(-0.08, lerp(0.6, 0.05, k), 0.42, 0.2);
        } else {
          // Bent double, with one eye on her.
          stand(0.1, 0.42);
          q.head(-0.1, lookYaw * look);
          q.handL(0.28, 0.72, 0.2 + 0.1 * Math.cos(phase), 0.5);
          q.handR(-0.24, 0.5, 0.36 - 0.1 * Math.cos(phase), 0.4);
        }
        wide = 0.7;
        brow = 0.6;
        break;
      }
      case 'errand':
        stand(0.05, 0.3);
        q.handL(0.26, 0.76, 0.12 + 0.22 * Math.cos(phase));
        q.shaft(-0.27, 0.74, 0.1 - 0.2 * Math.cos(phase), 0.1, 0.5, 0.9, 'right');
        brow = -0.8;
        break;
      case 'flee':
      case 'gone': {
        const style = this.id % 3;
        q.hips(0, -0.03, 0, 0.02);
        q.spine(style === 1 ? 0.34 : -0.06, Math.sin(phase) * 0.1);
        q.head(-0.12, style === 1 ? 0 : Math.sin(t * 2 + this.seed) * 0.7);
        const wave = Math.sin(t * 15 + this.seed) * 0.09;
        if (style === 0) {
          q.handL(0.3 + wave, 1.36, 0.08 + wave, 0.8);
          q.handR(-0.3 + wave, 1.36, 0.08 - wave, 0.8);
        } else if (style === 1) {
          q.handL(0.26, 0.78, 0.1 + 0.3 * Math.cos(phase));
          q.handR(-0.26, 0.78, 0.1 - 0.3 * Math.cos(phase));
        } else {
          // One hand for the hat.
          q.handL(0.1, 1.3, 0.02, 1);
          q.handR(-0.32, 0.9 + wave, 0.06 - 0.25 * Math.cos(phase), 0.6);
        }
        b.gaze.set(at.x + Math.sin(yaw) * 9, at.y + 1.4, at.z + Math.cos(yaw) * 9);
        wide = 1;
        gape = 0.42;
        brow = 1;
        break;
      }
      case 'beaten': {
        sit(0);
        break;
      }
      case 'released': {
        if (wake) {
          // Home, then, with what they have agreed on.
          stand(0, 0.07);
          carryWeapon();
          if (p.weapon !== 'horn') {
            q.shaft(-0.2, 0.86, 0.2, -0.22, 0.72, -0.62, 'right');
            q.handL(0.27, 0.68, 0.06 + 0.16 * Math.cos(phase), 0.2);
          }
          q.head(0.12, 0.5 * n(8, 0.35));
          b.gaze.set(at.x + Math.sin(yaw) * 9, at.y + 1.3, at.z + Math.cos(yaw) * 9);
          brow = 0.1;
          break;
        }
        if (s < 0.55) {
          // It hasn't sunk in yet.
          sit(1);
          break;
        }
        const up = ramp(s, 0.55, 0.95);
        q.snap = 1.4;
        q.hips(0, -0.4 * (1 - up), 0, 0.4 * (1 - up));
        q.spine(0.5 * (1 - up) + 0.12);
        // One look back, to be sure of what he saw.
        const back = hump(s, 1.5, 2.6);
        q.head(-0.05, back * 1.25);
        q.handL(0.27, 0.72, 0.1 + 0.26 * Math.cos(phase));
        q.handR(-0.27, 0.72, 0.1 - 0.26 * Math.cos(phase));
        if (back < 0.2) b.gaze.set(at.x + Math.sin(yaw) * 9, at.y + 1.4, at.z + Math.cos(yaw) * 9);
        wide = 0.7;
        brow = 0.8;
        break;
      }
      case 'cold':
        q.tumble(this.spin - 1.46, -0.55);
        q.hips(0, 0, 0);
        q.spine(0.04);
        q.head(0.1, 0.5);
        q.handL(0.42, 0.84, -0.06, 0.4);
        q.handR(-0.4, 0.7, -0.06, 0.3);
        q.feet(0.14, 0.08, -0.04, -0.12, 0.06, -0.05);
        break;
      case 'inhale': {
        const k = ramp(s, 0, 0.6);
        q.snap = 1.5;
        q.hips(0, 0.01, -0.03);
        q.spine(-0.26 * k);
        q.head(-0.24 * k, lookYaw);
        q.shaft(-0.1, lerp(0.84, 1.02, k), 0.24, 0.05, 0.3, 1, 'right');
        q.handL(0.12, 0.72, 0.17, 0.6);
        q.shrug(k);
        brow = 0.6;
        break;
      }
      case 'proclaim': {
        const push = 0.5 + 0.5 * Math.sin(t * 8.5);
        q.snap = 1.7;
        q.hips(0, 0, 0.02);
        q.spine(-0.05 + 0.05 * push);
        q.head(lookPitch - 0.02, lookYaw);
        const a = lookYaw;
        q.shaft(-0.03 + Math.sin(a) * 0.23, 1.075, Math.cos(a) * 0.23 + 0.03, Math.sin(a), 0.1, Math.cos(a), 'right');
        q.handL(0.34, 1.12 + push * 0.05, 0.36, 0.5);
        brow = 0.2;
        gape = 0.2 * push;
        break;
      }
      case 'silenced': {
        const k = ramp(s, 1.0, 1.6);
        q.snap = s < 0.4 ? 2 : 1;
        q.hips(0, -0.1 * k, -0.06, 0.45 * k - 0.1 * (1 - k));
        q.spine(0.75 * k - 0.35 * (1 - k), 0.3 * Math.sin(t * 1.3) * k);
        q.head(0.9 * k - 0.2, 0.7 * Math.sin(t * 0.9) * k);
        q.handL(0.24 + 0.1 * Math.sin(t * 2.6), lerp(1, 0.2, k), 0.36 + 0.1 * Math.cos(t * 2.1), 0.3);
        q.handR(-0.24 + 0.1 * Math.sin(t * 2.2 + 1), lerp(1, 0.22, k), 0.34 + 0.1 * Math.cos(t * 2.4), 0.3);
        b.gaze.set(at.x + Math.sin(yaw), at.y, at.z + Math.cos(yaw));
        wide = 1 - k;
        brow = 0.3;
        break;
      }
      case 'leave':
        stand(0, 0.06);
        carryWeapon();
        q.head(0.1, 0);
        break;
    }

    // Spins finished with are forgotten, a whole turn at a time.
    if (p.state !== 'tossed' && this.spin !== 0) {
      const whole = Math.round(b.x[CHANNEL.tumble]! / TURN) * TURN;
      if (this.spin !== whole) this.spin = whole;
      if (p.state !== 'down' && p.state !== 'cold') {
        b.x[CHANNEL.tumble] = b.x[CHANNEL.tumble]! - this.spin;
        b.pose.to[CHANNEL.tumble] = b.pose.to[CHANNEL.tumble]! - this.spin;
        this.spin = 0;
      } else if (p.state === 'down') b.pose.to[CHANNEL.tumble] = b.pose.to[CHANNEL.tumble]! + 0;
    }

    // Weapons are let go of, and stay where they fall.
    if (this.armed && !p.armed && !b.loose && this.last !== '') {
      const side = (hash(this.seed + 5) - 0.5) * 3;
      if (p.lost) b.drop(new THREE.Vector3((p.lost.x - at.x) / 0.5, 1.9, (p.lost.z - at.z) / 0.5), new THREE.Vector3(side * 1.3, 0.6, side * -1.1));
      else b.drop(new THREE.Vector3(side + p.vel.x * 0.4, 2.6 + hash(this.seed) * 1.4, -side + p.vel.z * 0.4), new THREE.Vector3(side * 2, 3, side * -2.4));
    }
    if (p.armed && b.loose) b.loose = null;
    this.armed = p.armed;
    this.landed = b.fallLoose(dt, world.ground, p.weapon === 'horn' ? [-0.1, 0.35] : [-0.6, 1.1]);

    this.face.apply(q, dt, wide, gape, brow);
    b.stride(dt, at, yaw, p.vel.x, p.vel.z);
    const still = p.freeze > 0;
    b.update(still ? 0.0001 : dt, at, yaw, still ? 0 : p.vel.x, still ? 0 : p.vel.z, world.ground, wind);
  }
}

// ------------------------------------------------------------------ her

const HERO_STYLE: Style = { walk: 1.35, run: 2.9, lift: 1, bounce: 1.15, sway: 0.8, wide: 1.15, toes: 0.16, tail: [0.62, 0.72] };

/** How she holds herself while each lie is being looked for, and afterwards. */
/** Which of them she needs both hands for. In the others she never lets go of it. */
const OPEN: ReadonlySet<CryId | null> = new Set<CryId | null>(['wings', 'giant', null]);

function strikeAttitude(q: Pose, cry: CryId | null, t: number, st: number): void {
  const k = ramp(st, 0, 0.13);
  const quiver = Math.sin(t * 40) * 0.006;
  switch (cry) {
    case 'fire':
      // All her weight on the iron, and the other hand up where they can see it.
      q.hips(-0.05, -0.05, 0, -0.05, 0.1, 0.05);
      q.spine(-0.22 * k, -0.12, -0.1 * k);
      q.head(-0.18, 0.05, 0.08);
      q.handL(0.5, lerp(0.9, 1.36, k) + quiver, 0.02, 0.85);
      break;
    case 'wings':
      q.hips(0, 0.015, 0, -0.04);
      q.spine(-0.2 * k);
      q.head(-0.22, 0);
      q.handL(0.62, lerp(0.8, 1.04, k), -0.24, 1);
      q.handR(-0.62, lerp(0.8, 1.04, k), -0.24, 1);
      break;
    case 'horns':
      // A bull with somebody in front of it: head down, looking up, and one shoulder first.
      q.hips(-0.03, -0.15, -0.05, 0.16, 0.22);
      q.spine(0.32 * k, 0.1, -0.05);
      q.head(0.12, -0.24, -0.06);
      q.handL(0.46, 0.86, -0.22, 1.1);
      break;
    case 'giant':
      // What anybody does behind a candle.
      q.hips(0, -0.04, 0.02, 0.04);
      q.spine(0.14 * k);
      q.head(0.02, 0);
      q.handL(0.47, lerp(0.95, 1.2, k) + quiver, 0.24, 1.35);
      q.handR(-0.47, lerp(0.95, 1.2, k) - quiver, 0.24, 1.35);
      break;
    case 'arms':
      // One up, one down, and never quite still.
      q.hips(0, -0.07, 0, 0, 0, 0.05);
      q.spine(-0.04, 0, -0.1 * k);
      q.head(0.02, 0, 0.1);
      q.handL(0.55, lerp(0.95, 1.2, k) + quiver * 2, 0.12, 0.8);
      break;
    case 'crows':
      // Low, with the skirt of her coat out to one side of her.
      q.hips(-0.04, -0.12, -0.02, 0.08, 0.1, 0.06);
      q.spine(0.18 * k, 0, -0.08);
      q.head(0.02, 0, 0.2);
      q.handL(0.58, lerp(0.8, 1.02, k), -0.14, 0.8);
      break;
    default: {
      // Nothing is coming, and she can tell.
      const wilt = ramp(st, 0.22, 0.6);
      q.hips(0, -0.02, 0, 0);
      q.spine(0.05);
      q.head(0.05, 0.7 * Math.sin(st * 9) * wilt);
      q.handL(lerp(0.46, 0.34, wilt), lerp(1.0, 0.76, wilt), 0.2, 0.4);
      q.handR(lerp(-0.46, -0.34, wilt), lerp(1.0, 0.74, wilt), 0.2, 0.4);
      q.shrug(wilt * 1.2);
    }
  }
}

const S0 = new THREE.Vector3(-0.72, 0.69, 0);
const S1 = new THREE.Vector3(0.94, -0.12, 0);
const S2 = new THREE.Vector3(-0.1, 0.99, 0);
const FWD = new THREE.Vector3(0, 0, 1);
const tmp = new THREE.Vector3();

/** The Tongue hangs down across her back, and lies straight across it when she rolls. */
const SLUNG = new THREE.Vector3(-0.2, 1.42, -0.29);
const FLAT = new THREE.Vector3(-0.46, 1.2, -0.28);
const slung = (flat: number): THREE.Quaternion => new THREE.Quaternion().setFromEuler(new THREE.Euler(0.12, 0, Math.PI + lerp(0.62, 1.5, flat)));

export class HeroActor {
  /** How far she has worn away for being right in front of the camera. */
  thin = 0;
  readonly body: Body;
  readonly face = new Face(1);
  private last = '';
  private spin = 0;
  private held = 0;
  private hop = false;
  private dropped = false;
  private look = 0;
  private ringing = 0;
  private lay = 0;
  /** 0 when she is altogether crows. */
  solid = 1;
  landed = false;
  /** The Tongue's tip, for the brushstroke it leaves. */
  readonly tip = new THREE.Vector3();
  readonly neck = new THREE.Vector3();
  swinging = 0;

  constructor(made: Puppet, mat: THREE.Material, layer: number) {
    this.body = new Body(made, mat, HERO_STYLE, layer);
    this.body.sling = { bone: BONE.chest, at: SLUNG.clone(), q: slung(0) };
  }

  update(world: World, h: Hero, at: { x: number; y: number; z: number }, yaw: number, dt: number, wind: THREE.Vector3): void {
    const b = this.body;
    const q = b.pose;
    const t = world.t;
    const s = h.st;
    const speed = Math.hypot(h.vel.x, h.vel.z);
    const phase = b.phase * TURN;
    const run = clamp(speed / RUN, 0, 1);
    const cry = h.cry?.id ?? null;
    const strength = h.cry ? clamp(h.cry.strength / 4, 0.2, 1) : 0;
    if (h.state !== this.last) {
      if (h.state === 'dodge') {
        const f = forward(yaw);
        const d = forward(h.aim);
        this.hop = f.x * d.x + f.z * d.z < 0;
      }
      this.last = h.state;
    }

    // Who she is watching: whoever is about to hit her, or the one who might be about to see something.
    let want = 0;
    let who: Person | null = null;
    let best = 9;
    for (const p of world.people) {
      if (p.state === 'gone' || p.state === 'flee') continue;
      const d = Math.hypot(p.pos.x - at.x, p.pos.z - at.z) - (p.state === 'windup' || p.state === 'attack' ? 4 : 0);
      if (d < best) {
        best = d;
        who = p;
      }
    }
    const pinned = h.knots.find((k) => k.pinned);
    if (pinned) who = world.people.find((p) => p.id === pinned.witness) ?? who;
    if (who) want = clamp(Math.atan2(Math.sin(yawTo(at, who.pos) - yaw), Math.cos(yawTo(at, who.pos) - yaw)), -1.1, 1.1);
    this.look += (want * (1 - run * 0.55) - this.look) * Math.min(1, dt * 6);
    if (who) b.gaze.set(who.pos.x, who.pos.y + 1.5, who.pos.z);
    else b.gaze.set(at.x + Math.sin(yaw) * 9, at.y + 1.4, at.z + Math.cos(yaw) * 9);

    q.snap = 1;
    q.planted();
    q.tumble(this.spin);
    q.shrug(0);
    q.tuck = 0;
    q.gripR = 0.02;
    q.gripL = 0.17;
    let carry = 0;
    let wide = 0;
    let gape = 0;
    let brow = -0.3;
    this.held = Math.max(0, this.held - dt);
    this.ringing = Math.max(0, this.ringing - dt);

    const breathe = Math.sin(t * 2.1) * 0.012;
    const stand = (): void => {
      const lean = 0.05 + run * 0.17;
      q.hips(0, -0.012 - run * 0.012, 0, run * 0.06, 0);
      q.spine(lean + breathe, 0, 0);
      q.head(0.02 + run * 0.02, this.look, 0);
      const c = Math.cos(phase);
      const k = smooth(run * 1.4);
      q.handL(lerp(0.31, 0.26, k), lerp(0.61 + breathe * 0.4, 0.74 + 0.07 * c, k), lerp(0.07, 0.1 + 0.31 * c, k), 0.12);
      q.handR(lerp(-0.31, -0.26, k), lerp(0.61 + breathe * 0.4, 0.74 - 0.07 * c, k), lerp(0.05, 0.1 - 0.31 * c, k), 0.12);
    };

    switch (h.state) {
      case 'move':
        stand();
        if (cry === 'horns') {
          q.spine(0.24 + run * 0.12);
          q.head(0.24, this.look);
        } else if (cry === 'fire') {
          q.handL(0.44, 0.76 + 0.02 * Math.sin(t * 7), 0.12 + 0.12 * Math.cos(phase) * run, 0.3);
          q.handR(-0.44, 0.76 - 0.02 * Math.sin(t * 7), 0.12 - 0.12 * Math.cos(phase) * run, 0.3);
        } else if (cry === 'wings') {
          q.spine(run * 0.16 - 0.08);
          q.handL(0.46, 0.8, -0.04, 0.6);
          q.handR(-0.46, 0.8, -0.04, 0.6);
        } else if (cry === 'giant' && !(this.held > 0)) {
          q.spine(0.02 + run * 0.12);
          q.handL(0.44, 0.72, 0.14 + 0.16 * Math.cos(phase) * run, 0.6);
          q.handR(-0.44, 0.72, 0.14 - 0.16 * Math.cos(phase) * run, 0.6);
        } else if (cry === 'arms') {
          q.handL(0.4, 0.86, 0.26, 0.6);
          q.handR(-0.4, 0.86, 0.26, 0.6);
        } else if (cry === 'crows') {
          q.spine(0.16 + run * 0.12);
          q.head(0, this.look, 0.14);
          q.handL(0.46, 0.76, -0.14, 0.5);
          q.handR(-0.46, 0.76, -0.14, 0.5);
        } else if (this.held > 0 && !h.tongue) {
          // It stays in hand a moment, in case.
          carry = 1;
          q.shaft(-0.29, 0.6, 0.02 - 0.12 * Math.cos(phase) * run, -0.22, -0.55, -0.6 + 0.2 * run, 'right');
        }
        break;

      case 'air': {
        const up = clamp(h.vel.y / 6, -1, 1);
        const glide = cry === 'wings' && h.vel.y < 1.5 && h.combo !== 9;
        q.snap = 1.3;
        q.hips(0, 0, 0, glide ? 0.55 : 0.05);
        q.spine(glide ? 0.2 : 0.12 - up * 0.08);
        q.head(glide ? -0.35 : 0, this.look * 0.6);
        q.handL(0.46, 0.92 - up * 0.16 + (glide ? 0.12 : 0), 0.04 + (glide ? -0.16 : 0), 0.7);
        q.handR(-0.46, 0.92 - up * 0.16 + (glide ? 0.12 : 0), 0.04 + (glide ? -0.16 : 0), 0.7);
        if (glide) q.feet(0.09, 0.08, -0.32, -0.09, 0.1, -0.38);
        else q.feet(0.12, 0.13 + 0.1 * Math.max(0, up), 0.2, -0.11, 0.1, -0.16);
        if (h.combo === 9) {
          q.feet(0.1, 0.06, 0.1, -0.1, 0.06, 0.1);
          q.spine(0.4);
          q.handL(0.3, 1.2, -0.2, 0.8);
          q.handR(-0.3, 1.2, -0.2, 0.8);
        }
        break;
      }

      case 'climb': {
        const k = clamp(s / 0.3, 0, 1);
        q.snap = 2;
        q.hips(0, -0.05 + 0.1 * k, 0.05, 0.25);
        q.spine(0.35 * (1 - k) + 0.1);
        q.head(-0.1, 0);
        const hy = lerp(1.15, 0.45, smooth(k));
        q.handL(0.24, hy, 0.42, 0.5);
        q.handR(-0.24, hy, 0.42, 0.5);
        q.feet(0.12, 0.12 + 0.3 * hump(k, 0.2, 0.9), 0.12, -0.12, 0.1 + 0.22 * hump(k, 0.4, 1), 0.02);
        break;
      }

      case 'dodge': {
        const k = clamp(s / 0.4, 0, 1);
        q.snap = 2.6;
        if (this.hop) {
          q.hips(0, -0.1 + 0.08 * hump(k, 0, 0.7), 0, 0.2);
          q.spine(0.28);
          q.head(-0.1, this.look);
          q.handL(0.42, 0.82, 0.3, 0.5);
          q.handR(-0.42, 0.82, 0.3, 0.5);
        } else {
          // Chin in, knees up, coat pulled round: over she goes like a dropped bundle.
          const a = TURN * smooth(clamp((k - 0.02) / 0.88, 0, 1));
          const ball = ramp(k, -0.04, 0.2) * (1 - ramp(k, 0.68, 0.98));
          const up = hump(k, 0.62, 1.1);
          q.tuck = ball;
          q.tumble(this.spin + a, -0.32 * ball, 0);
          b.x[CHANNEL.tumble] = this.spin + a;
          q.hips(0, -0.15 * ball - 0.1 * up, -0.2 * ball, 0.1 + 0.4 * ball);
          q.spine(0.16 + 1.1 * ball);
          q.head(1.9 * ball, 0);
          q.handL(lerp(0.36, 0.17, ball), lerp(0.7, 0.44, ball), 0.32, 0.2);
          q.handR(lerp(-0.36, -0.17, ball), lerp(0.7, 0.44, ball), 0.32, 0.2);
          if (k < 0.8) q.feet(0.1, 0.29, 0.16, -0.1, 0.27, 0.2);
        }
        break;
      }

      case 'strike': {
        carry = 1;
        this.held = 1.1;
        q.snap = 3.6;
        const c = h.combo % 3;
        const heavy = c === 2;
        const a = heavy
          ? lerp(2.5, -0.62, ramp(s, 0.05, 0.215))
          : lerp(2.15, -1.45, ramp(s, 0, 0.175));
        const side = c === 0 ? S0 : c === 1 ? S1 : S2;
        tmp.copy(FWD).multiplyScalar(Math.cos(a)).addScaledVector(side, Math.sin(a));
        if (heavy) {
          const lift = hump(s, 0, 0.2);
          const sunk = ramp(s, 0.17, 0.24) * (1 - ramp(s, 0.42, 0.58));
          q.hips(0, 0.06 * lift - 0.16 * sunk, 0.03, 0.12 * sunk);
          q.spine(-0.35 * lift + 0.62 * sunk);
          q.head(-0.1 - 0.25 * sunk, 0);
          q.shaft(-0.03, lerp(1.14, 0.62, ramp(s, 0.1, 0.22)), 0.16 + 0.28 * ramp(s, 0.08, 0.2), tmp.x, tmp.y, tmp.z);
        } else {
          const m = c === 0 ? 1 : -1;
          const tw = -a * 0.3 * m;
          q.hips(0, -0.07, 0.04, 0.06, tw * 0.6);
          q.spine(0.2, tw, 0);
          q.head(0, this.look * 0.3);
          q.shaft(-0.02 - 0.17 * Math.sin(a) * m, 0.88 + 0.1 * Math.sin(a) * (c === 0 ? 1 : 0.1), 0.24 + 0.14 * Math.cos(a), tmp.x, tmp.y, tmp.z);
        }
        brow = -1;
        gape = 0.12;
        this.swinging = s < (heavy ? 0.3 : 0.22) ? 1 : 0;
        break;
      }

      case 'ring': {
        const r = h.ring;
        carry = 1;
        this.held = 0.9;
        if (r?.phase === 'swing') {
          const a = lerp(2.4, -1.35, ramp(s, 0.02, 0.15));
          tmp.copy(FWD).multiplyScalar(Math.cos(a)).addScaledVector(S2, Math.sin(a));
          q.snap = 4;
          q.hips(0, -0.1 * ramp(s, 0.08, 0.16), 0, 0.1);
          q.spine(lerp(-0.3, 0.42, ramp(s, 0.03, 0.15)));
          q.head(0.05, 0);
          q.shaft(-0.18, lerp(1.1, 0.7, ramp(s, 0.05, 0.16)), 0.36, tmp.x, tmp.y, tmp.z);
          this.ringing = 1.4;
          this.swinging = 1;
        } else {
          const u = r?.t ?? 0;
          q.snap = 2.1;
          strikeAttitude(q, this.aimFor, t, u);
          const shake = Math.exp(-u * 5) * Math.sin(u * 95) * 0.05;
          // It is planted, and still ringing. Her weight is on it if she can spare the hand, and if not it stands well clear of her coat.
          const open = OPEN.has(this.aimFor);
          const out = open ? -0.8 : this.aimFor === 'arms' ? -0.62 : -0.38;
          q.shaft(out, 0.715, open ? 0.12 : 0.28, (open ? -0.06 : 0.1) + shake, -1, 0.03, open ? 'none' : 'right');
          this.swinging = 0;
        }
        break;
      }

      case 'cast': {
        q.snap = 2.8;
        const wind01 = 1 - ramp(s, 0.05, 0.16);
        if (cry === 'horns') {
          q.hips(0, -0.1 * wind01, 0.06, 0.1);
          q.spine(lerp(-0.35, 0.6, wind01));
          q.head(lerp(-0.6, 0.6, wind01), 0);
          q.handL(0.4, 0.8, 0.1, 0.6);
          q.handR(-0.4, 0.8, 0.1, 0.6);
        } else if (cry === 'giant') {
          // It is her shadow. It does what she does, so she does what she always does, and means it.
          carry = 1;
          this.held = 1.1;
          q.snap = 3.4;
          const a = s < 0.32 ? lerp(1.3, 2.5, ramp(s, 0, 0.22)) : lerp(2.5, -0.62, ramp(s, 0.32, 0.44));
          const up = ramp(s, 0, 0.2) * (1 - ramp(s, 0.32, 0.42));
          const sunk = ramp(s, 0.38, 0.46) * (1 - ramp(s, 0.64, 0.84));
          tmp.copy(FWD).multiplyScalar(Math.cos(a)).addScaledVector(S2, Math.sin(a));
          q.hips(0, 0.05 * up - 0.16 * sunk, 0.03, 0.12 * sunk);
          q.spine(-0.38 * up + 0.6 * sunk);
          q.head(-0.1 - 0.25 * sunk, 0);
          q.shaft(-0.03, lerp(1.16, 0.62, ramp(s, 0.33, 0.44)), 0.16 + 0.28 * ramp(s, 0.32, 0.43), tmp.x, tmp.y, tmp.z);
          this.swinging = s > 0.3 && s < 0.5 ? 1 : 0;
        } else if (cry === 'arms') {
          const a = s * 41;
          q.hips(0, -0.08, 0.05, 0, Math.sin(a) * 0.2);
          q.spine(0.18, Math.sin(a) * 0.5);
          q.head(0, 0);
          q.handL(0.2, 0.94, 0.3 + 0.26 * Math.sin(a), 0.5);
          q.handR(-0.2, 0.94, 0.3 - 0.26 * Math.sin(a), 0.5);
        } else {
          const back = wind01;
          const wingy = cry === 'wings' ? 0.24 : 0;
          q.hips(0, -0.07, lerp(0.09, -0.06, back), 0.05, 0);
          q.spine(lerp(0.34, -0.22, back));
          q.head(lerp(-0.1, -0.15, back), 0);
          q.handL(lerp(0.2 + wingy, 0.48, back), lerp(0.96, 1.05 + wingy, back), lerp(0.5, -0.16, back), 0.6);
          q.handR(lerp(-0.2 - wingy, -0.48, back), lerp(0.96, 1.05 + wingy, back), lerp(0.5, -0.16, back), 0.6);
        }
        brow = -1;
        gape = 0.2;
        break;
      }

      case 'charge':
        q.snap = 1.8;
        q.hips(0, -0.1, 0, 0.24);
        q.spine(0.52);
        q.head(0.62, 0);
        q.handL(0.36, 0.72, -0.3, 0.5);
        q.handR(-0.36, 0.72, -0.3, 0.5);
        brow = -1;
        break;

      case 'burst':
        stand();
        q.snap = 2;
        q.spine(0.7);
        q.handL(0.2, 0.8, 0.2, 0.5);
        q.handR(-0.2, 0.8, 0.2, 0.5);
        break;

      case 'snag': {
        const tug = Math.sin(s * 17) * (1 - ramp(s, 0.6, 0.95));
        q.snap = 2.2;
        q.hips(0, -0.09, 0.14 + 0.05 * tug, -0.24);
        q.spine(-0.32 + 0.1 * tug);
        q.head(0.18 - 0.12 * tug, 0.2 * tug);
        q.handL(0.24, 1.28, 0.02, 1);
        q.handR(-0.24, 1.28, 0.02, 1);
        wide = 0.6;
        brow = 0.8;
        break;
      }

      case 'pinned':
        q.snap = 1.6;
        q.hips(0, 0.05, 0, 0);
        q.spine(0.02);
        q.head(0.4, 0.2, 0.42 + 0.1 * Math.sin(s * 9));
        q.handL(0.56, 1.0, -0.05, 0.9);
        q.handR(-0.56, 1.0, -0.05, 0.9);
        q.feet(0.07, 0.03, 0.02, -0.07, 0.05, 0.02);
        wide = 0.8;
        brow = 0.6;
        break;

      case 'stagger': {
        const k = 1 - ramp(s, 0.14, 0.36);
        q.snap = 2.4;
        const f = forward(yaw);
        const from = f.x * h.vel.x + f.z * h.vel.z > 0 ? 1 : -1;
        // Knocked open, not folded up. Whoever did it has to look her in the face.
        if (from > 0) {
          q.hips(0, -0.05 * k, 0.12 * k, -0.15 * k);
          q.spine(-0.28 * k, 0.26 * k);
          q.head(-0.12 * k, -0.2 * k);
          q.handL(0.5 + 0.2 * k, 0.96 + 0.18 * k, -0.24 * k, 0.8);
          q.handR(-0.5 - 0.2 * k, 0.94 + 0.26 * k, -0.28 * k, 0.8);
          q.feet(0.1, 0, 0.08 + 0.24 * k, -0.12, 0.06 * k, -0.04 - 0.14 * k);
        } else {
          q.hips(0, -0.06 * k, -0.13 * k, 0.1 * k);
          q.spine(0.16 * k, 0.32 * k);
          q.head(-0.14 * k, -0.24 * k);
          q.handL(0.5 + 0.16 * k, 0.96 + 0.24 * k, 0.34 * k, 0.8);
          q.handR(-0.5 - 0.16 * k, 0.94 + 0.12 * k, 0.3 * k, 0.8);
          q.feet(0.11, 0.02 * k, 0.04 + 0.05 * k, -0.13, 0.05 * k, -0.06 - 0.3 * k);
        }
        wide = 0.9;
        gape = 0.6 * k;
        brow = 0.9;
        break;
      }

      case 'down': {
        const flop = 1 - ramp(s, 0.1, 0.5);
        q.snap = s < 0.25 ? 2 : 1.1;
        q.tumble(this.spin - 1.4, -0.53);
        q.hips(0, 0, 0, 0.06);
        q.spine(0.1);
        // Ten? She can't help having a look. Then she thinks better of it.
        const talk = WAKE.first + 2 * WAKE.line;
        const ten = world.ending === 'dead' ? ramp(world.phaseT, talk + 0.7, talk + 1.1) * (1 - ramp(world.phaseT, talk + WAKE.line - 0.1, talk + WAKE.line + 0.15)) : 0;
        q.head(0.2 - 0.4 * flop + 0.75 * ten, world.ending === 'dead' ? 0 : 0.5 * Math.sin(s * 0.9));
        q.handL(0.46, 0.96 + 0.2 * flop, -0.02 + 0.4 * flop, 0.5);
        q.handR(-0.44, 0.8 + 0.2 * flop, -0.03 + 0.4 * flop, 0.5);
        q.feet(0.15, 0.16 + 0.3 * flop, -0.03 + 0.5 * flop, -0.13, 0.07 + 0.3 * flop, -0.05 + 0.4 * flop);
        wide = s < 0.6 ? 1 : 0;
        if (ten > 0.5) wide = 1;
        else if (world.ending === 'dead' && world.phaseT > 0.8) this.face.sleep();
        if (s > 0.8) b.gaze.set(at.x, at.y + 30, at.z - 5);
        break;
      }

      case 'rise': {
        if (world.ending === 'dead' && s < 1.2) {
          // On her elbows first, to see whether they have gone.
          const k = ramp(s, 0, 0.5);
          q.snap = 1.3;
          q.tumble(this.spin - 1.4 + 1.05 * k, -0.53 - 0.12 * k);
          q.hips(0, 0, 0, 0.06);
          q.spine(0.1 + 0.5 * k);
          q.head(0.25 - 0.1 * k, 0.5 * Math.sin((s - 0.4) * 4) * ramp(s, 0.4, 0.7));
          q.handL(0.4, 0.86, -0.34 * k, 0.4);
          q.handR(-0.4, 0.86, -0.34 * k, 0.4);
          q.feet(0.15, 0.16, 0.3 * k, -0.13, 0.1, 0.26 * k);
          b.gaze.set(at.x + Math.sin(yaw) * 9, at.y + 1, at.z + Math.cos(yaw) * 9);
          break;
        }
        const k = ramp(s, world.ending === 'dead' ? 1.2 : 0.05, world.ending === 'dead' ? 1.8 : 0.6);
        q.snap = 1.5;
        q.hips(0, -0.3 * (1 - k), 0, 0.3 * (1 - k));
        q.spine(0.75 * (1 - k));
        q.head(0.2 * (1 - k), this.look);
        q.handL(0.3, lerp(0.3, 0.62, k), 0.26 * (1 - k) + 0.05, 0.3);
        carry = 1;
        this.held = 1;
        q.shaft(-0.3, lerp(0.62, 0.7, k), 0.24, 0, -1, 0.1, 'right');
        break;
      }

      case 'speak': {
        // Iron on the shoulder, a nod, and then an arm for the gate.
        const k = ramp(s, 0.1, 0.45);
        const out = ramp(s, 1.2, 1.5);
        carry = 1;
        this.held = 1.2;
        q.hips(0.02, 0, 0, 0, 0.1);
        q.spine(-0.05);
        q.head(0.04 + 0.2 * hump(s, 0.45, 0.85), this.look, 0.09 * k);
        q.shrug(0.5 * hump(s, 0.1, 0.6));
        q.shaft(-0.2, lerp(0.7, 0.9, k), 0.18, -0.2, 0.75, -0.6, 'right');
        q.handL(lerp(0.3, 0.42, out), lerp(0.62, 0.94, out), lerp(0.06, 0.42, out), 0.4);
        wide = 0;
        brow = 0.2;
        break;
      }
    }
    if (h.state !== 'strike' && h.state !== 'ring') this.swinging = 0;

    // A roll leaves the count a whole turn ahead.
    if (h.state !== 'dodge' && h.state !== 'down') {
      const x = b.x[CHANNEL.tumble]!;
      if (Math.abs(x) > 3.2) {
        const whole = Math.round(x / TURN) * TURN;
        b.x[CHANNEL.tumble] = x - whole;
      }
    }

    // Ten hands, and none of them can hold anything.
    if (h.tongue && !this.dropped) {
      const f = forward(yaw + 0.5);
      b.drop(new THREE.Vector3(f.x * 1.2, 2.4, f.z * 1.2), new THREE.Vector3(5, 1, 3));
      this.dropped = true;
    }
    if (h.tongue && b.loose) {
      const l = b.loose;
      l.p.x += (h.tongue.x - l.p.x) * Math.min(1, dt * 5);
      l.p.z += (h.tongue.z - l.p.z) * Math.min(1, dt * 5);
    }
    if (!h.tongue && this.dropped) {
      this.dropped = false;
      b.loose = null;
      this.held = 0.6;
    }
    this.landed = b.fallLoose(dt, world.ground, [-0.15, 1.0]);

    if (cry && h.state === 'move' && strength < 1) q.shrug(0.2);
    q.carry(carry);
    this.lay += (q.tuck - this.lay) * (1 - Math.exp(-dt * 24));
    if (b.sling) {
      b.sling.q.copy(slung(this.lay));
      b.sling.at.lerpVectors(SLUNG, FLAT, this.lay);
    }
    this.face.apply(q, dt, wide, gape, brow);
    b.stride(dt, at, yaw, h.vel.x, h.vel.z);
    // Her feet fall when the simulation says they do.
    const flatGround = h.state === 'climb' || h.state === 'burst' ? at.y : null;
    const ground = (x: number, z: number): number => flatGround ?? (Math.abs(world.ground(x, z) - at.y) < 0.5 ? world.ground(x, z) : at.y);
    const still = h.freeze > 0;
    const planted = h.state === 'ring' || h.state === 'cast' || h.state === 'speak';
    b.update(still ? 0.0001 : dt, at, yaw, still || planted ? 0 : h.vel.x, still || planted ? 0 : h.vel.z, ground, wind);
    b.point(BONE.weapon, 0, 0.86, 0, this.tip);
    b.point(BONE.weapon, 0, 0.3, 0, this.neck);
  }

  /** Which attitude to strike. Null for the awkward one. */
  aimFor: CryId | null = null;

}
