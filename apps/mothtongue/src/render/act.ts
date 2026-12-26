// Acting. The simulation says what somebody is doing; this says what it looks like on them.

import { BOWL, TUCKS_IN } from '../sim/visit.ts';
import * as THREE from 'three';
import type { Puppet } from '../sculpt/jobs.ts';
import { BONE } from '../sculpt/rig.ts';
import { eyesBy } from '../sim/eyes.ts';
import { soulBy } from '../sim/country.ts';
import { RIVAL, WHEN, hours } from '../sim/fair.ts';
import { HEARTBEAT } from '../sim/first.ts';
import { hisEyes } from '../sim/gap.ts';
import { RUN } from '../sim/hero.ts';
import { BELL, GATE, TOP, hillY } from '../sim/hill.ts';
import { HANGS, swing } from '../sim/linen.ts';
import { much } from '../sim/legend.ts';
import { JUMP, sinceBelief } from '../sim/people.ts';
import { bodyBy } from '../sim/powers.ts';
import { CHILDREN, idOf } from '../sim/souls.ts';
import { WAKE } from '../sim/step.ts';
import { SEES } from '../sim/tenter.ts';
import type { ThingId } from '../sim/tale.ts';
import { TURNING } from '../sim/town.ts';
import type { CryId, Hero, PartId, Person, World } from '../sim/types.ts';
import { attention } from '../sim/camp.ts';
import { LOG, STUMP } from '../sim/fire.ts';
import { BENCH } from '../sim/valley.ts';
import { clamp, forward, lerp, rightOf, smooth, yawTo, type Vec3 } from '../sim/vec.ts';
import { Body, CHANNEL, type Palm, type Pose, type Style } from './body.ts';
import { hash, noise3 } from './noise.ts';

export const TURN = Math.PI * 2;
/** 0 before `a`, 1 after `b`. */
export const ramp = (t: number, a: number, b: number): number => smooth((t - a) / (b - a));
/** Rises to 1 at the middle and falls again. */
export const hump = (t: number, a: number, b: number): number => {
  const k = clamp((t - a) / (b - a), 0, 1);
  return Math.sin(k * Math.PI);
};

const HEMS = new WeakMap<Puppet, number>();
/** How far off the ground whatever they are wearing stops. */
export function hemOf(made: Puppet): number {
  const had = HEMS.get(made);
  if (had !== undefined) return had;
  const { position, skinIndex: bone, skinWeight: weight } = made.skin;
  let low = made.frame.hip;
  for (let i = 0; i < position.length / 3; i++) {
    let coat = 0;
    for (let k = 0; k < 4; k++) if ((bone[i * 4 + k] as number) >= BONE.coatFL && (bone[i * 4 + k] as number) <= BONE.coatBR) coat += weight[i * 4 + k] as number;
    if (coat > 0.6) low = Math.min(low, position[i * 3 + 1] as number);
  }
  low = Math.max(0.02, low);
  HEMS.set(made, low);
  return low;
}

/** A big spoon in a kitchen is a small one at a table. */
const SPOON = 0.72;

/** Blinks, stares and talks. */
/** Nobody's eyes are ever quite as open as they might be, and when they are there is white all the way round. */
const lidFor = (wide: number): number => lerp(-0.19, -0.5, Math.min(wide, 1.7));

export class Face {
  /** Somebody has gone to the trouble of arranging everybody, and would like their eyes open. */
  static posing = false;
  private blink: number;
  private shut = 0;
  private talk = 0;
  private loud = 0;
  private beat = 0;
  private readonly seed: number;
  /** As far as their mouth opens before it is behind their collar. */
  private readonly most: number;

  constructor(seed: number, most = 1) {
    this.seed = seed;
    this.most = most;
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

  /** Somebody who has stopped. They don't blink either, after the first one. */
  still(p: Pose, dt: number, wide: number, gape: number, brow: number): void {
    this.shut -= dt;
    this.talk = 0;
    p.face(gape, this.shut > 0 ? 1.15 : lidFor(wide), brow);
  }

  /** `wide` 0 relaxed, 1 open, 2 as wide as they go; `gape` is how far the jaw hangs when nobody is speaking. */
  apply(p: Pose, dt: number, wide: number, gape: number, brow: number): void {
    this.blink -= dt * Math.max(0.12, 1 - wide * 0.75) * (Face.posing ? 0.4 : 1);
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
    p.face(Math.min(jaw, this.most), this.shut > 0 ? 1.15 : lidFor(wide), brow + (this.talk > 0 ? 0.35 * Math.sin(this.beat * 1.9) : 0));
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
  private readonly hem: number;
  /** Somebody else's cup, if somebody has given him one. */
  cup: THREE.Mesh | null = null;
  /** Who else ought to hear it: he points at her, and turns his head to tell them. */
  audience: THREE.Vector3 | null = null;
  /** What he is holding is in his other hand, so that it doesn't stand between her and whoever is looking. */
  swapped = false;

  constructor(made: Puppet, mat: THREE.Material, id: number, layer: number) {
    this.id = id;
    this.seed = id * 17.3 + 4;
    this.me = FOLK[id] as (typeof FOLK)[number];
    this.body = new Body(made, mat, styleOf(this.me.style), layer);
    this.hem = hemOf(made);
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
        q.handL(0.14 + lookYaw * 0.4, 1.02 + 0.05 * Math.sin(t * 9), 0.6, 0.3);
        q.point(1, lookYaw, 0.1 + 0.3 * Math.sin(t * 9));
        q.shaft(-0.3, 0.82, 0.12, -0.05, 1, 0, 'right');
        return [0.8, 0.34, 0.2];
      case 'point': {
        // Look at that. Are you looking at that?
        q.spine(-0.14, 0.3);
        q.head(lookPitch * 0.6, beat > 0.3 ? lookYaw + 1.1 : lookYaw);
        q.handL(0.2 + lookYaw * 0.4, 1.16 + tremble, 0.56, 0.2);
        q.point(1, lookYaw, 0.06);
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
    const h = bodyBy(world, p.target) ?? (world.heroes[0] as Hero);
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
    q.points = 0;
    q.open = 0;
    b.hem = null;
    b.lap = 0;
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

    /** They have all been right the whole time. */
    const hurrah = (): void => {
      const f = world.fair as NonNullable<World['fair']>;
      const late = (this.id * 0.37) % 0.6;
      const go = ramp(f.t, WHEN.sewn + 0.2 + late, WHEN.sewn + 0.55 + late) * (1 - ramp(f.t, WHEN.bows - 0.7 + late, WHEN.bows + late * 0.5));
      const clap = ramp(f.t, WHEN.bows + 0.7 + late, WHEN.bows + 1.1 + late) * (1 - ramp(f.t, WHEN.second - 0.5 + late, WHEN.second + late));
      const beat = Math.sin(t * (6.4 + (this.id % 3) * 0.7) + this.seed);
      const hop = this.id % 3 === 1 ? Math.abs(beat) * go : 0;
      const c = 0.055 * Math.abs(Math.sin(t * 9 + this.seed));
      q.snap = 1.6;
      q.hips(sway, -0.02 + 0.05 * hop, 0, 0.02 - 0.07 * go);
      q.spine(-0.12 * go, 0.12 * Math.sin(t * 2.1 + this.seed) * go, 0.05 * beat * go);
      q.head(lookPitch - 0.08 * go, lookYaw, 0.07 * beat * go);
      const rest = [0.27, 0.66, 0.05] as const;
      // Both of them up; or one, with a fist on it; or as much noise as two hands will make over a hat.
      const up = this.id % 3 === 0 ? [0.3 + 0.05 * beat, 1.4, 0.06] as const : this.id % 3 === 1 ? [0.2, 1.36 + 0.05 * beat, 0.14] as const : [0.05 + c, 1.34, 0.2] as const;
      const other = this.id % 3 === 1 ? [0.29, 0.72, 0.02] as const : up;
      const put = (a: readonly [number, number, number], m: 1 | -1): [number, number, number] => [
        m * lerp(lerp(rest[0], a[0], go), 0.05 + c, clap), lerp(lerp(rest[1], a[1], go), 0.96, clap), lerp(lerp(rest[2], a[2], go), 0.3, clap),
      ];
      q.handR(...put(up, -1), 0.6);
      q.handL(...put(other, 1), 0.6);
      gape = Math.max(gape, 0.26 * go * (0.6 + 0.4 * beat));
      wide = 0.35 + 0.3 * go;
      brow = 0.55;
    };

    /** They were there. They have told everybody in the square that they were there, and it has never once looked at them. */
    const under = (c: NonNullable<World['cost']>, it: Hero): void => {
      const w = Math.sin(t * 1.3 + this.seed) * 0.012;
      const held = c.it?.holds ?? null;
      const down = c.part === 'down' && c.t > 1.9;
      const mind = world.t < (c.bumped[100 + p.id] ?? 0);
      const near = world.heroes.reduce((a, o) => (Math.hypot(o.pos.x - at.x, o.pos.z - at.z) < Math.hypot(a.pos.x - at.x, a.pos.z - at.z) ? o : a));
      const who = held !== null ? (world.heroes[held] as Hero) : near;
      const [ox, oy, oz] = mind || down || held !== null ? [who.pos.x, who.pos.y + 1.45, who.pos.z] : [it.pos.x, it.pos.y + 1.5 * it.size, it.pos.z];
      const way = Math.atan2(ox - at.x, oz - at.z) - yaw;
      const up = -Math.atan2(oy - at.y - HEAD, Math.max(0.8, Math.hypot(ox - at.x, oz - at.z)));
      const [side, high] = [clamp(Math.atan2(Math.sin(way), Math.cos(way)), -1.1, 1.1), clamp(up, -0.95, 0.5)];
      b.gaze.set(ox, oy, oz);
      const awe = clamp(-high / 0.5, 0, 1);
      q.hips(sway + 0.03 * Math.sin(t * 0.37 + this.seed), -0.02, -0.05 * awe, 0.02 - 0.07 * awe);
      q.spine(0.02 + w - 0.15 * awe, n(4, 0.4) * 0.1, 0.03 * Math.sin(t * 0.37 + this.seed));
      q.head(high + 0.1 * awe, side, n(6, 0.4) * 0.09);
      wide = 0.35 + 0.35 * awe;
      gape = 0.1 * awe + 0.05 * n(7, 0.3);
      brow = 0.5;
      const falls = c.part === 'falls' && c.t > 1.7 + 0.1 * (this.id % 7) && c.t < 7.4;
      const ducks = down && held === null && c.t > 2.95 + 0.07 * (this.id % 7);
      if (ducks || (falls && this.id % 3 === 0)) {
        // An arm up, for whatever good that is going to do.
        const m = this.id % 2 ? 1 : -1;
        q.snap = 1.5;
        q.hips(0.05 * m, -0.09, -0.08, -0.02, 0.35 * m);
        q.spine(0.1, 0.22 * m, 0.08 * m);
        q.head(high + 0.12, side, 0.12 * m);
        const over: [number, number, number, number] = [0.04, 1.32 + w, 0.17, 1];
        if (m > 0) q.handL(...over);
        else q.handR(-over[0], over[1], over[2], over[3]);
        if (m > 0) q.handR(-0.3, 0.86, 0.3, 0.6);
        else q.handL(0.3, 0.86, 0.3, 0.6);
        wide = 1;
        gape = 0.22;
        brow = 1;
        return;
      }
      switch (falls ? 5 : mind ? 6 : this.id % 5) {
        case 0:
          // With his hat held on.
          q.handR(-0.1, 1.37 + w, 0.0, 0.95);
          q.handL(0.28, 0.66, 0.03, 0.9);
          break;
        case 1:
          q.handL(0.13 + 0.4 * side, 1.18 - 0.36 * high + 0.012 * Math.sin(t * 7), 0.56, 0.25);
          q.handR(-0.28, 0.64, 0.02, 0.9);
          break;
        case 2:
          // Together, under his chin.
          q.handL(0.035, 1.0 + w, 0.2, 0.75);
          q.handR(-0.035, 0.985 + w, 0.205, 0.75);
          break;
        case 3:
          q.handL(-0.1, 0.92 + w, 0.235, 0.62);
          q.handR(0.11, 0.875 + w, 0.21, 0.62);
          break;
        case 4:
          q.handR(-0.08, 1.27 - 0.1 * awe, 0.2, 0.95);
          q.handL(0.29, 0.6 + w, 0.05, 0.15);
          break;
        case 5:
          // Both hands to his head. He had only just got a banner made.
          q.handL(0.13, 1.34 + w, 0.0, 1);
          q.handR(-0.13, 1.34 - w, 0.0, 1);
          wide = 1;
          gape = 0.2;
          brow = 1;
          break;
        default:
          q.handL(0.3, 0.6 + w, 0.05, 0.15);
          q.handR(-0.09, 0.9, 0.27, 0.6);
      }
    };

    /** Three days behind the same coat. Each of them has found somewhere to put their hands. */
    const inLine = (): void => {
      const { grutch: g } = world.upland as NonNullable<World['upland']>;
      const his = hisEyes(g.k);
      const w = Math.sin(t * 1.5 + this.seed) * 0.012;
      const c = Math.cos(phase);
      const go = smooth(b.speed / 1.4);
      q.hips(sway + 0.035 * Math.sin(t * 0.37 + this.seed), -0.02, 0, 0.02);
      q.spine(0.03 + w, n(4, 0.4) * 0.12, 0.03 * Math.sin(t * 0.37 + this.seed));
      if (dist > 3.4 && g.k > 0.3) {
        // Straight up, with their mouths a little open. It doesn't wear off.
        const to = Math.atan2(his.x - at.x, his.z - at.z) - yaw;
        q.head(-Math.atan2(his.y - at.y - HEAD, Math.max(1.4, Math.hypot(his.x - at.x, his.z - at.z))) * 0.9, clamp(Math.atan2(Math.sin(to), Math.cos(to)), -1.1, 1.1) + n(8, 0.3) * 0.12, n(6, 0.4) * 0.1);
        b.gaze.set(his.x, his.y, his.z);
        gape = 0.07 + 0.05 * n(7, 0.3);
        wide = 0.35;
        brow = 0.5;
      } else {
        q.head(lookPitch, lookYaw, n(6, 0.5) * 0.12);
        brow = 0.1;
      }
      const now = (t * 0.09 + this.seed * 3.7) % 1;
      switch (this.id % 5) {
        case 0:
          q.handL(-0.1, 0.92 + w, 0.235, 0.62);
          q.handR(0.11, 0.875 + w, 0.21, 0.62);
          break;
        case 1:
          q.handL(0.27, 0.655, 0.03, 0.95);
          q.handR(-0.27, 0.655, 0.03, 0.95);
          break;
        case 2:
          q.handL(0.05, 0.6 + w, -0.2, 0.75);
          q.handR(-0.06, 0.62 + w, -0.2, 0.75);
          break;
        case 3:
          q.handL(0.27, 0.66, 0.02, 0.9);
          // To see him better. As if that was the difficulty.
          if (now < 0.45) q.handR(-0.1, 1.27, 0.19, 0.95);
          else q.handR(-0.3, 0.6, 0.06, 0.2);
          break;
        default:
          q.handL(0.3, 0.6 + w, 0.05, 0.15);
          if (now < 0.3) q.handR(-0.09, 1.16 + 0.012 * Math.sin(t * 13), 0.04, 0.95);
          else q.handR(-0.17, 0.68, 0.14, 0.75);
      }
      if (go > 0.3) {
        q.handL(0.27, 0.68 + 0.05 * c, 0.06 + 0.2 * c, 0.15);
        q.handR(-0.27, 0.68 - 0.05 * c, 0.06 - 0.2 * c, 0.15);
      }
    };

    switch (p.state) {
      case 'watch':
      case 'return':
      case 'stroll':
      case 'enter':
      case 'file':
        stand();
        if (world.upland) {
          if (world.cost?.scene === 'city' && world.rival) under(world.cost, world.rival);
          else if (world.fair?.part === 'won' && world.phase === 'stage') hurrah();
          else inLine();
          break;
        }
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
          q.handR(-0.24 + lookYaw * 0.4, 1.17 + shiver(0.01), 0.55, 0.2);
          q.point(-1, lookYaw, 0.05);
          q.shaft(0.36, 0.74, -0.02, 0.4, 0.86, -0.1, 'left');
        } else {
          q.handL(0.24 + lookYaw * 0.4, 1.17 + shiver(0.01), 0.55, 0.2);
          q.point(1, lookYaw, 0.05);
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
          q.handL(0.17, 1.2, -0.02, 1);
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
      case 'sat': {
        // On the end of a stump, with both hands round somebody else's cup.
        const rest = b.rest;
        const sh = b.made.frame.shoulder;
        const arm = (rest.upper + rest.fore) / 0.56;
        const hip = (rest.joint[BONE.hips] as readonly [number, number, number])[1];
        const low = (STUMP + 0.1 - hip) / sh;
        b.hem = this.hem;
        b.lap = 1;
        b.seat = STUMP;
        b.bench = false;
        const f = world.country?.camp?.fire;
        const has = f?.stage === 'saw';
        const loud = this.face.talking;
        const out = (rest.thigh * 0.95) / arm;
        const down = Math.max(rest.ankle, STUMP + 0.07 - rest.shin) / sh;
        q.snap = 1.2;
        q.hips(0, low, -0.02, -0.03);
        q.spine(0.24 + 0.02 * Math.sin(t * 1.7) + (loud ? -0.12 : 0), 0.1 * n(4, 0.5));
        q.head(lookPitch * 0.8 + (loud ? -0.06 : 0.1), lookYaw * (has ? 0.95 : 0.6), 0.06 * n(6, 0.6));
        q.feet(0.13, down, out + 0.02, -0.12, down, out - 0.05);
        // Whatever he was going to do to her with it, it is on the ground now.
        q.shaft(-0.5, 0.07, 0.05, -0.12, 0.03, 1, 'none');
        q.handL(0.1, 0.74 + low, 0.42, 0.5);
        q.handR(-0.08, 0.74 + low, 0.42, 0.5);
        if (loud && has) {
          // He can still see it.
          const g = 0.5 + 0.5 * Math.sin(t * 4.1);
          q.handR(-0.3 - 0.12 * g, 1.02 + low + 0.12 * g, 0.44, 0.7);
        }
        wide = 0.4 + (has ? 0.35 : 0);
        brow = 0.75;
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
    if (this.cup) this.cup.visible = p.state === 'sat';
    if (this.cup?.visible) {
      const f = forward(yaw);
      const l = b.joint(BONE.handL, new THREE.Vector3());
      const r = b.joint(BONE.handR, new THREE.Vector3());
      // While he is waving one of them about it stays in the other.
      const both = 1 - smooth(clamp((l.distanceTo(r) - 0.24) / 0.2, 0, 1));
      const mid = l.clone().lerp(r, 0.5 * both).add(new THREE.Vector3((f.x * 0.09 - f.z * 0.05 * (1 - both)), 0.03, f.z * 0.09 + f.x * 0.05 * (1 - both)));
      this.cup.matrix.makeRotationY(yaw + 1.2).setPosition(mid);
      this.cup.matrixWorldNeedsUpdate = true;
    }
  }
}

// ------------------------------------------------------------------ her

const HERO_STYLE: Style = { walk: 1.35, run: 2.9, lift: 1, bounce: 1.15, sway: 0.8, wide: 1.15, toes: 0.16, tail: [0.62, 0.72] };

const ONE = new THREE.Vector3(1, 1, 1);
/** How she holds herself while each lie is being looked for, and afterwards. */
/** Which of them she needs both hands for. In the others she never lets go of it. */
const OPEN: ReadonlySet<CryId | null> = new Set<CryId | null>(['wings', 'giant', null]);

/** Somewhere to be at each of so many times, and a smooth way of getting from one to the next. */
function keyed(t: number, keys: readonly (readonly [t: number, x: number, y: number, z: number])[]): [number, number, number] {
  let i = 0;
  while (i < keys.length - 2 && t > (keys[i + 1] as (typeof keys)[number])[0]) i++;
  const [a, b] = [keys[i], keys[i + 1]] as [(typeof keys)[number], (typeof keys)[number]];
  const k = ramp(t, a[0], b[0]);
  return [lerp(a[1], b[1], k), lerp(a[2], b[2], k), lerp(a[3], b[3], k)];
}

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
    case 'iron':
      // Feet apart, fists in, and chin up: somebody has just been asked to move, and won't.
      q.hips(0, -0.05, 0, -0.03);
      q.spine(-0.12 * k);
      q.head(-0.14, 0);
      q.handL(0.34, lerp(0.8, 0.98, k) + quiver, 0.2, 1.3);
      q.feet(0.19, 0, 0.03, -0.19, 0, -0.02);
      break;
    case 'ghost':
      // On her toes, with everything hanging off her that will.
      q.hips(0, 0.03, 0, 0.02);
      q.spine(-0.06 * k, 0, 0.06);
      q.head(-0.1, 0, 0.22);
      q.handL(0.44, lerp(0.8, 1.16, k) + quiver, 0.34, 0.2);
      break;
    case 'water':
      // One foot in front of the other. She is concentrating.
      q.hips(0, 0.01, 0, 0, 0, 0.05);
      q.spine(0.03, 0, -0.08 * k);
      q.head(0.24, 0, 0.05);
      q.handL(0.62, lerp(0.8, 0.98, k) + quiver, 0.04, 0.9);
      q.feet(0.03, 0, 0.2, -0.03, 0, -0.14);
      break;
    case 'twin':
      // As tall as she goes, and keeping to one side.
      q.hips(-0.05, 0.02, 0, -0.03, 0, 0.04);
      q.spine(-0.08 * k, 0, 0.12);
      q.head(-0.04, -0.2, -0.24);
      q.handL(0.46, lerp(0.76, 0.9, k), 0.14, 0.9);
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
  /** And how far down she has to look to do it. */
  private nod = 0;
  /** Where she was, for when somebody else is moving her. */
  private readonly was = new THREE.Vector3();
  private readonly gone = new THREE.Vector3();
  /** How long she has been standing about. */
  private idle = 0;
  private ringing = 0;
  private lay = 0;
  /** How far she has let go of being anybody, with nobody left to be it at. */
  private spent = 0;
  /** 0 when she is altogether crows. */
  solid = 1;
  landed = false;
  /** How wet she is, and how far up. It goes in at once, and comes out by about the time anybody has stopped mentioning it. */
  wet = new THREE.Vector2(0, 2);
  /** Whether there is somewhere to put a bowl down. */
  private table = false;
  /** How much of a darn there is on her left elbow. */
  darn = { value: 0 };
  /** The Tongue's tip, for the brushstroke it leaves. */
  readonly tip = new THREE.Vector3();
  readonly neck = new THREE.Vector3();
  swinging = 0;

  constructor(made: Puppet, mat: THREE.Material, layer: number, like: HeroActor | null = null) {
    this.body = new Body(made, mat, HERO_STYLE, layer, like?.body);
    this.hem = hemOf(made);
    this.body.sling = { bone: BONE.chest, at: SLUNG.clone(), q: slung(0) };
  }

  /**
   * How she carries what a town has put on her. It all weighs something. Each part of her has its own say, so that
   * any of it can be worn with any of the rest: her head and her back lean, her feet do as they like, and her hands,
   * which have the most to complain about, go last.
   */
  private bear(h: Hero, t: number, run: number, phase: number, breathe: number): void {
    const q = this.body.pose;
    const on = (x: ThingId): number => much(h, x);
    const [c, s] = [Math.cos(phase), Math.sin(phase)];
    const n = (k: number, hz: number): number => noise3(t * hz, k * 7.3, 3);
    const k = smooth(run * 1.4);
    let lean = 0.05 + run * 0.17;
    let nod = 0.02 + run * 0.02 + this.nod;
    let roll = 0;
    let sink = -0.012 - run * 0.012;
    let twist = 0;
    let L: [number, number, number, number] = [lerp(0.31, 0.26, k), lerp(0.61 + breathe * 0.4, 0.74 + 0.07 * c, k), lerp(0.07, 0.1 + 0.31 * c, k), 0.12];
    let R: [number, number, number, number] = [-L[0], lerp(0.61 + breathe * 0.4, 0.74 - 0.07 * c, k), lerp(0.05, 0.1 - 0.31 * c, k), 0.12];
    const wide = (x: number, y: number, z: number, flare: number, swing = 0.12): void => {
      L = [x, y, z + swing * c * run, flare];
      R = [-x, y, z - swing * c * run, flare];
    };

    // The shadow gets the least say. It isn't on her.
    if (on('giant')) wide(0.44, 0.72, 0.14, 0.6, 0.16);
    if (on('crows')) {
      lean += 0.1;
      roll += 0.13;
      wide(0.46, 0.76, -0.14, 0.5);
    }
    if (on('dead')) {
      // The way they left her.
      lean -= 0.04;
      nod += 0.15;
      L = [0.055, 0.96 + breathe, 0.25, 0.25];
      R = [-0.055, 0.93 + breathe, 0.265, 0.25];
    }
    if (on('night')) {
      // It gets to her as well.
      const yawn = this.idle > 1.2 ? hump((t * 0.16) % 1, 0.55, 0.95) : 0;
      nod += 0.07 + 0.05 * Math.sin(t * 0.9) - 0.2 * yawn;
      wide(0.38, 0.64, 0.02, 0.4);
      if (yawn > 0) R = [lerp(-0.38, -0.05, yawn), lerp(0.64, 1.14, yawn), lerp(0.02, 0.25, yawn), 0.4];
    }
    // Stay. Stay there. Good.
    if (on('wolf')) R = [-0.44, 0.66 + 0.03 * Math.sin(t * 2.1), -0.08 - 0.08 * c * run, 1.1];
    // Hello? Over here.
    if (on('unseen') && this.idle > 2.4 && (this.idle * 0.21) % 1 < 0.4) R = [-0.34 - 0.09 * Math.sin(t * 9), 1.32, 0.16, 0.8];

    const river = on('river');
    if (river) wide(0.33 + 0.05 * run, 0.55 + 0.05 * run, 0.16 - 0.06 * run, 0.5, 0.05);
    const seven = on('strides');
    if (seven) {
      // They are off, and she is coming as fast as she can.
      lean -= 0.3 * k;
      nod += 0.12 * k;
      wide(0.36 + 0.12 * k, 0.72 + 0.12 * k, 0.05 - 0.1 * k, 0.6, 0.3);
    }
    if (on('hooves')) {
      sink += 0.016 * Math.abs(s) * run;
      nod += 0.13 * Math.abs(s) * run - 0.06;
      // Pawing the ground, when she would rather be going somewhere.
      const paw = this.idle > 1.6 ? hump((this.idle * 0.27) % 1, 0.7, 0.98) : 0;
      if (paw > 0) q.feet(0.09, 0, 0.02, -0.1, 0.15 * paw, 0.05 + 0.24 * paw * Math.cos(this.idle * 11));
    }

    if (on('ghost')) {
      // Along, and not so much up and down.
      sink += 0.03 + 0.018 * Math.sin(t * 1.7);
      lean += 0.05 * k;
      wide(0.3, 0.86 + 0.03 * Math.sin(t * 1.3), 0.3, 0.9, 0.03);
    }
    if (on('frost')) {
      // As if it might not be there the next time she puts a foot down.
      lean -= 0.05;
      roll += 0.07 * Math.sin(t * 2.3) * (0.4 + run);
      wide(0.54, 0.86 + 0.05 * Math.sin(t * 2.3), 0.04, 0.8, 0.06);
      R[1] -= 0.1 * Math.sin(t * 2.3);
    }
    if (on('dance')) {
      // Nobody has told the top half.
      const beat = Math.sin(t * 6.2);
      sink += 0.03 * Math.abs(beat);
      roll += 0.09 * beat;
      twist += 0.16 * beat * (1 - 0.6 * k);
      wide(0.46, 0.8 + 0.05 * beat, 0.06, 0.8, 0.1);
      if (Math.sin(t * 1.55) > 0) L = [0.34, 1.32 + 0.05 * beat, 0.06, 0.8];
      else R = [-0.34, 1.32 - 0.05 * beat, 0.06, 0.8];
    }

    if (on('rain')) {
      // Collar up, for what good it does.
      lean += 0.1;
      nod += 0.13;
      L = [0.115, 0.985 + 0.02 * c * run, 0.2, 0.04];
      R = [-0.125, 0.965 - 0.02 * c * run, 0.2, 0.04];
    }
    if (on('tail')) {
      lean += 0.05;
      twist += 0.13 * s * run + 0.05 * Math.sin(t * 2.4) * (1 - k);
    }
    if (on('iron')) {
      // It all goes round together or not at all.
      sink -= 0.02;
      wide(0.42, 0.64, 0.06, 0.35, 0.04);
    }
    const church = on('church');
    if (church) {
      // One good hand on each rope, and a look up now and then to see whether it is still there.
      lean += 0.15 + 0.09 * church;
      nod -= 0.17 + 0.2 * hump((t * 0.13) % 1, 0.8, 1);
      sink -= 0.03 * church;
      twist += 0.05 * s * run;
      roll += 0.04 * Math.sin(t * 0.8);
      L = [0.2, 0.93 + 0.02 * c * run, 0.25, 0.4];
      R = [-0.2, 0.93 - 0.02 * c * run, 0.25, 0.4];
    }
    if (on('wings')) {
      lean -= 0.1;
      wide(0.46, 0.8, -0.04, 0.6, 0.08);
    }
    if (on('fire')) wide(0.44, 0.76 + 0.02 * Math.sin(t * 7), 0.12, 0.3);

    const bull = on('bull');
    if (bull) {
      // The key to it is the neck.
      lean += 0.09 * bull;
      nod += 0.08 * bull;
      roll += 0.05 * bull * (Math.sin(t * 0.8) + s * run);
      sink -= 0.012 * bull;
    }
    if (on('goat')) {
      lean -= 0.02;
      nod -= 0.09;
      // It has just had an idea.
      roll += 0.24 * clamp(n(1, 0.45) * 2.4, -1, 1);
    }
    const king = on('king');
    if (king) {
      lean -= 0.08;
      nod -= 0.1;
      // Nobody can run in one of these without holding it on.
      if (run > 0.25) R = [-0.17, 1.42, 0.06, 0.9];
    }

    if (on('turnip')) {
      // It is a good fit, but it is only resting there.
      nod -= 0.03;
      roll += 0.08 * Math.sin(t * 1.1) + 0.05 * s * run;
      if (run > 0.25 || h.giddy > 0) R = [-0.3, 1.4, 0.05, 0.9];
      if (h.giddy > 0) L = [0.3, 1.4, 0.05, 0.9];
    }
    if (on('honest')) {
      lean -= 0.07;
      nod -= 0.09;
      if (run < 0.2) R = [-0.1, 0.885 + breathe, 0.235, 0.08];
    }
    if (on('twin')) {
      // They don't agree about much.
      roll -= 0.1 + 0.05 * n(3, 0.5);
      if (this.idle > 1.5 && (this.idle * 0.17) % 1 < 0.45) R = [-0.36, 1.02 + 0.05 * Math.sin(t * 5), 0.24, 0.9];
    }

    if (on('green')) wide(0.45, 0.82 + 0.02 * Math.sin(t * 1.6), 0.2, 0.9, 0.08);
    // Off everything.
    if (on('gold')) wide(0.45, 0.98, 0.24, 0.6, 0.04);
    if (on('pinch')) {
      // They like to keep moving.
      wide(0.2 + 0.03 * Math.sin(t * 5.3), 0.9, 0.27, 0.6, 0.08);
      R[1] += 0.05 * Math.sin(t * 4.1);
      L[1] += 0.05 * Math.sin(t * 3.3 + 1);
    }
    if (on('arms')) {
      wide(0.4, 0.86, 0.26, 0.6, 0.1);
      q.open = Math.max(q.open, 0.8 * (1 - run));
    }
    const grip = on('grip');
    if (grip) {
      // They hang like two buckets, and they swing like them.
      wide(0.44 + 0.07 * grip, 0.6, 0.14, 0.9, 0.22);
      lean += 0.05 * grip;
    }
    if (on('hot')) {
      // Well away from the coat. She only has the one.
      wide(0.47, 0.8, 0.24, 0.5, 0.08);
      L[1] += 0.015 * Math.sin(t * 6.1);
      R[1] -= 0.015 * Math.sin(t * 6.1);
    }

    q.hips(0, sink, 0, run * 0.06, twist);
    q.spine(lean + breathe, -twist * 0.6, roll * 0.2);
    q.head(nod, this.look, roll);
    q.handL(...L);
    q.handR(...R);
  }

  private readonly looksAt: readonly [Palm, Palm] = [{ d: new THREE.Vector3(-0.25, 0.25, 1).normalize(), n: new THREE.Vector3(0, 1, 0), k: 0 }, { d: new THREE.Vector3(0.25, 0.25, 1).normalize(), n: new THREE.Vector3(0, 1, 0), k: 0 }];

  /** It has always been here that it happens. She has got her arms ready, and everything. */
  private nothing(world: World, at: Vec3, yaw: number): { wide: number; gape: number; brow: number } | null {
    const c = world.cost;
    if (c?.scene !== 'city') return null;
    const { body: b } = this;
    const q = b.pose;
    const see = (to: Vec3): readonly [pitch: number, yaw: number] => {
      b.gaze.set(to.x, to.y, to.z);
      const round = yawTo(at, to) - yaw;
      return [clamp(Math.atan2(at.y + 1.5 - to.y, Math.max(0.5, Math.hypot(to.x - at.x, to.z - at.z))), -0.78, 0.6), clamp(Math.atan2(Math.sin(round), Math.cos(round)), -1.1, 1.1)];
    };
    const F = forward(yaw);
    const ahead = (d: number, up: number, side = 0): Vec3 => ({ x: at.x + F.x * d - F.z * side * -1, y: at.y + up, z: at.z + F.z * d + F.x * side * -1 });
    const u = c.t;
    const r = world.rival;
    const it = c.it;
    // Wherever its eyes have got to: it is hard to look at anybody else.
    const its = r && it ? { x: r.pos.x, y: r.pos.y + it.tall * 1.52 * (it.tall > 2 ? 1 - 0.2 * it.bend : 1), z: r.pos.z } : null;
    if (c.part === 'desk') {
      const him = world.country?.souls.find((s) => s.key === 'docket')?.pos;
      if (!him) return null;
      const book = ramp(u, 8.7, 9.3);
      const [p, y] = see({ x: him.x, y: him.y + lerp(1.2, 0.85, book), z: him.z });
      q.snap = 1.1;
      q.spine(0.1 * book + 0.03, 0, 0);
      q.head(p + 0.12 * book, y, 0.1 * ramp(u, 5.9, 6.3) * (1 - book));
      return { wide: 0.45, gape: 0, brow: 0.35 * ramp(u, 4.6, 5.2) };
    }
    if (c.part === 'mark') {
      const v = u - SEES;
      const ready = ramp(u, 2.5, 3.1) * (1 - ramp(u, 4.5, 5.1));
      const peek = ramp(u, 4.7, 5.0) * (1 - ramp(u, 6.0, 6.4));
      const hands = ramp(u, 6.2, 6.8) * (1 - ramp(v, -1.15, -0.8));
      const over = ramp(u, 7.7, 8.2);
      const up = ramp(v, -1.0, -0.7);
      const down = ramp(v, 6.9, 7.5) * (1 - ramp(v, 8.7, 9.3));
      const me = ramp(v, 7.6, 8.1) * (1 - ramp(v, 9.9, 10.5));
      const mate = world.country?.souls.find((s) => s.key === 'pell')?.pos;
      q.snap = 1.3;
      q.hips(0, -0.01 * ready, -0.06 * up, -0.05 * ready - 0.06 * up);
      q.spine(-0.09 * ready + 0.1 * hands - 0.1 * up * (1 - down), 0, 0);
      // As wide as she thinks it is going to be this time.
      q.handL(lerp(lerp(0.33, 0.56, ready), 0.2, Math.max(hands, 0)), lerp(lerp(0.64, 0.82, ready), 0.93, hands), lerp(lerp(0.08, 0.1, ready), 0.36, hands), lerp(0.4, 0.7, ready));
      q.handR(lerp(lerp(lerp(-0.33, -0.56, ready), -0.2, hands), -0.1, me), lerp(lerp(lerp(0.64, 0.82, ready), 0.93, hands), 0.8, me), lerp(lerp(lerp(0.08, 0.1, ready), 0.36, hands), 0.27, me), lerp(lerp(0.4, 0.7, ready), 0.08, me));
      if (hands > 0.05) {
        const [l, m] = this.looksAt;
        for (const p of [l, m]) p.n.set(0, lerp(1, -1, over), 0.2).normalize();
        l.k = m.k = hands;
        b.palms = this.looksAt;
      }
      let [p, y] = [0, 0];
      if (v > -1.0 && its && v > 0) [p, y] = see(down > 0.5 && mate ? { x: mate.x, y: mate.y + 1.0, z: mate.z } : its);
      else if (hands > 0.5) see(ahead(0.45, 1.2));
      else see(ahead(9, 1.6));
      const look = smooth(v / 2.6);
      q.head(
        v > 0 ? p * (down > 0.5 ? 1 : look) : -0.13 * ready + peek * 0.34 + hands * 0.42,
        v > 0 ? y : peek * 0.4 * Math.sin((u - 4.7) * 4.6),
        0.08 * hands * Math.sin(u * 2.2),
      );
      if (peek > 0.5) see(ahead(0.4, 0.4, Math.sin((u - 4.7) * 4.6) * 0.4));
      return { wide: ready > 0.3 ? 0.12 : lerp(0.5, 0.95, up * (1 - down * 0.4)), gape: 0.22 * smooth(v / 2) * (1 - ramp(v, 3.5, 5)), brow: lerp(0.2, 0.9, Math.max(hands * 0.6, up)) };
    }
    if (!its || (c.part !== 'down' && c.part !== 'falls' && c.part !== 'asks' && c.part !== 'stays' && c.part !== 'goes')) return null;
    const tall = (it?.tall ?? 1) > 2;
    const [p, y] = see(its);
    const back = tall ? 1 : 0;
    q.snap = 1.2;
    q.hips(0, 0, -0.08 * back, -0.07 * back);
    q.spine(-0.12 * back, y * 0.2, 0);
    q.head(p, y * 0.8, 0);
    q.handL(0.36, 0.66 + 0.05 * back, 0.1, 0.45);
    q.handR(-0.36, 0.66 + 0.05 * back, 0.1, 0.45);
    return { wide: tall ? 0.95 : 0.4, gape: 0.12 * back, brow: tall ? 0.85 : 0.4 };
  }

  /** Chin up, and whatever she has on held level, so that they can all have a good look at it. */
  /** There are two of her, and everybody is looking from one to the other. This is what there is to do about that with your hands. */
  private market(h: Hero, world: World, at: Vec3, yaw: number, t: number): { wide: number; gape: number; brow: number } | null {
    const f = world.fair;
    if (!f) return null;
    const { body: b } = this;
    const q = b.pose;
    const F = forward(yaw);
    const out = { wide: 0.45, gape: 0, brow: 0.4 };
    const see = (d: number, up: number): void => void b.gaze.set(at.x + F.x * d, at.y + up, at.z + F.z * d);
    const them = h.id === RIVAL;
    const you = them ? world.heroes[0] : world.rival;
    const H = hours(f);
    const pat = (u: number): number => 0.045 * Math.abs(Math.sin(u * 8));
    if (f.part === 'in' && them) {
      const u = f.t - H.two;
      const v = f.t - H.horn;
      if (you) b.gaze.set(you.pos.x, you.pos.y + 1.45, you.pos.z);
      if (v < 0) {
        // Both arms still out, and nobody under them.
        const k = 1 - ramp(u, 0.5, 2.6);
        const lean = ramp(u, 1.2, 2.2);
        q.snap = 1.2;
        q.hips(0, -0.02, 0.05 * lean, 0.06 * lean);
        q.spine(-0.1 * k + 0.12 * lean, 0, 0);
        q.head(-0.1 * k + 0.05 * lean, 0.16 * Math.sin(u * 1.3) * lean, 0.1 * lean);
        q.handL(lerp(0.33, 0.62, k), lerp(0.64, 1.2, k), lerp(0.08, 0.16, k), 0.7);
        q.handR(lerp(-0.33, -0.62, k), lerp(0.64, 1.2, k), lerp(0.08, 0.16, k), 0.7);
        return { wide: 0.3 + 0.5 * lean, gape: 0, brow: 0.7 * lean };
      }
      const tug = hump(v, 0, 0.6);
      const mine = ramp(v, 0.35, 0.66) * (1 - ramp(v, 6.0, 6.4));
      const other = ramp(v, 2.7, 3.0) * (1 - ramp(v, 6.0, 6.4));
      const oh = ramp(v, 6.2, 6.6) * (1 - ramp(v, 8.5, 8.8));
      const up = ramp(v, 8.7, 8.95);
      const come = ramp(v, 10.9, 11.2);
      q.snap = 1.9;
      q.hips(0, -0.03 * oh, 0.04 * oh, 0.05 * oh - 0.05 * up);
      q.spine(-0.05 * tug + 0.16 * oh - 0.14 * up, -0.2 * up * (1 - come), 0.1 * tug);
      q.head(-0.12 * tug - 0.04 * mine + 0.08 * oh - 0.06 * up, 0, 0.34 * tug - 0.1 * mine + 0.12 * other);
      // It was here a minute ago. And that one is still there. And, oh.
      q.handR(lerp(lerp(lerp(-0.31, -0.29, mine), -0.205, oh), -0.27, up), lerp(lerp(lerp(0.61, 1.43 + pat(v), mine), 1.15, oh), 1.04 + 0.1 * come * Math.sin(v * 7), up), lerp(lerp(lerp(0.05, 0.03, mine), 0.1, oh), lerp(0.58, 0.4, come), up), 0.6);
      q.handL(lerp(lerp(lerp(0.31, 0.31, other), 0.205, oh), 0.33, up), lerp(lerp(lerp(0.61, 1.42, other), 1.16, oh), 0.72, up), lerp(lerp(lerp(0.05, 0.03, other), 0.1, oh), 0.0, up), lerp(0.6, 1.4, up));
      return { wide: lerp(1, 0.45, up), gape: 0.2 * (tug + mine * (1 - other)), brow: lerp(0.9, -0.7, up) };
    }
    if (f.part === 'in') {
      let n = -1;
      const now = f.sewing.find((s, i) => {
        const v = f.t - H.first - i * H.each - 1;
        if (s.hero === h.id && v >= -1 && v < 2) n = i;
        return n >= 0;
      });
      if (now) {
        const v = f.t - H.first - n * H.each - 1;
        const { part, thing } = now.s;
        this.hot = h.said.some((s) => s !== now.s && (s.thing === 'hot' || s.thing === 'fire'));
        this.find(part, thing, v, t);
        if (v >= 0 && v < 1.7) see(part === 'feet' ? 0.6 : part === 'hands' ? 0.5 : 8, part === 'feet' ? 0 : part === 'hands' ? 1.25 : 1.45);
        else see(9, 1.6);
        return { wide: 0.9, gape: 0.16, brow: 0.7 };
      }
      const u = f.t - H.two;
      if (u < -0.4 || h.id !== 0) return out;
      const v = f.t - H.horn;
      // Ten people have turned round. And then something comes over the top of them.
      const k = ramp(u, -0.3, 0.15) * (1 - ramp(v, 2.2, 3.2));
      const come = hump(v, 0.1, 1.9);
      const got = ramp(v, 1.45, 1.66);
      const feel = ramp(v, 1.9, 2.2) * (1 - ramp(v, 3.7, 4.1));
      q.snap = 1.7;
      q.hips(0, -0.02 * k, -0.05 * k, -0.07 * k);
      q.spine(-0.1 * k, 0.05 * Math.sin(u * 0.9) * k, 0.09 * got * (1 - ramp(v, 2.6, 3.6)));
      q.head(-0.03 * k - 0.32 * come, 0.24 * Math.sin(u * 1.15) * k * (1 - got), 0.3 * got * (1 - 0.62 * ramp(v, 2.4, 3.4)));
      q.handL(0.36, 0.68, 0.12, 0.5);
      q.handR(lerp(-0.36, -0.4, feel), lerp(0.68, 1.42 + pat(v) * 0.5, feel), lerp(0.12, 0.05, feel), 0.6);
      if (v > 0.1 && v < 1.6) see(lerp(9, 0.7, ramp(v, 0.1, 1.45)), 2.7);
      else see(9, 1.5);
      return { wide: 0.8 + 0.4 * come, gape: 0.12 * come + 0.1 * feel, brow: 0.8 };
    }
    if (f.part === 'won') {
      const won = (f.won === 1) === them;
      const v = f.t - WHEN.crosses;
      if (you) b.gaze.set(you.pos.x, you.pos.y + 1.7, you.pos.z);
      if (!won) {
        const tug = hump(v, 0, 0.6);
        const both = ramp(v, 0.3, 0.6) * (1 - ramp(v, 2.6, 3.2));
        // Whoever it is, they know what a good one looks like.
        const clap = them ? ramp(v, 3.7, 4.1) * (1 - ramp(v, 6.9, 7.2)) : 0;
        const c = 0.07 * Math.abs(Math.sin(v * 7.5));
        q.snap = 1.9;
        q.spine(0.06 * (1 - both) - 0.05 * tug, 0, 0.12 * tug);
        q.head(-0.12 * tug + 0.06 * (1 - both), 0, 0.3 * tug);
        q.handL(lerp(lerp(0.31, 0.2, both), 0.06 + c, clap), lerp(lerp(0.61, 1.42 + pat(v), both), 1.0, clap), lerp(lerp(0.05, 0.02, both), 0.34, clap), 0.5);
        q.handR(lerp(lerp(-0.31, -0.2, both), -0.06 - c, clap), lerp(lerp(0.61, 1.42 + pat(v + 0.2), both), 1.0, clap), lerp(lerp(0.05, 0.02, both), 0.34, clap), 0.5);
        return { wide: 0.5 + 0.5 * both, gape: 0.2 * both, brow: lerp(0.5, 0.9, both) };
      }
      if (v < 1.5) {
        q.head(-0.3 * hump(v, 0.1, 2.2), 0, 0);
        return { wide: 1, gape: 0.1, brow: 0.8 };
      }
      if (them) {
        // All those Tuesdays.
        const k = ramp(v, 1.6, 2.2);
        const oh = ramp(f.t, WHEN.bows - 0.2, WHEN.bows + 0.2) * (1 - ramp(f.t, WHEN.second - 0.2, WHEN.second + 0.2));
        q.snap = 1.5;
        q.hips(0, 0.03 * oh * Math.abs(Math.sin(v * 9)), 0, -0.05 * k);
        q.spine(-0.16 * k * (1 - oh), 0.22 * Math.sin(v * 0.8) * (1 - oh), 0);
        q.head(-0.2 * k * (1 - oh), 0, 0);
        q.handL(lerp(lerp(0.31, 0.66, k), 0.205, oh), lerp(lerp(0.61, 1.26, k), 1.15, oh), lerp(0.12, 0.1, oh), 0.7);
        q.handR(lerp(lerp(-0.31, -0.66, k), -0.205, oh), lerp(lerp(0.61, 1.26, k), 1.15, oh), lerp(0.12, 0.1, oh), 0.7);
        see(9, 1.5);
        return { wide: 0.7 + 0.4 * oh, gape: 0.16 * oh, brow: 0.7 };
      }
      if (f.t < WHEN.named) {
        this.find('head', f.head.thing, v - 1.5, t);
        if (v < 3.4) see(0.8, 3);
        else see(8, 1.4);
        return { wide: 0.9, gape: 0.14, brow: 0.7 };
      }
      if (f.t < WHEN.bows) {
        this.proud(h, ramp(f.t, WHEN.named, WHEN.named + 0.3), t);
        see(8, 1.5);
        return { wide: 0.5, gape: 0, brow: 0.25 };
      }
      return out;
    }
    if (f.part === 'talk' || f.part === 'end') {
      const l = soulBy(world, idOf('lark'));
      if (!l) return out;
      b.gaze.set(l.pos.x, l.pos.y + (l.act === 'stand' ? 1.45 : 1.1), l.pos.z);
      if (f.part === 'talk') return out;
      // Where are you from?
      const ask = ramp(f.t, 14.9, 15.7) * (1 - ramp(f.t, 19.4, 20.2));
      const take = ramp(f.t, 26.6, 27.1) * (1 - ramp(f.t, 30.4, 31.2));
      q.head(0.02 + 0.3 * ask + 0.24 * take, 0.42 * ask, 0.05 * ask);
      q.spine(0.05 + 0.06 * ask, 0.08 * ask, 0);
      q.handR(lerp(-0.31, -0.14, take), lerp(0.61, 0.86, take), lerp(0.05, 0.4, take), 0.3);
      if (ask > 0.3) see(1.2, 0.2);
      return { wide: 0.45 - 0.35 * ask, gape: 0, brow: 0.4 + 0.5 * ask };
    }
    if (f.part === 'aisle' && them) {
      // Come on, then. It is all very well-meant.
      const k = 0.5 + 0.5 * Math.sin(t * 1.4);
      if (you) b.gaze.set(you.pos.x, you.pos.y + 1.45, you.pos.z);
      q.snap = 1.3;
      q.spine(-0.08, -0.12, 0);
      q.handR(-0.24, 1.02 + 0.09 * k, lerp(0.54, 0.4, k), 0.7);
      q.handL(0.33, 0.72, 0.0, 1.4);
      return { wide: 0.5, gape: 0, brow: -0.4 };
    }
    return null;
  }

  private proud(h: Hero, k: number, t: number): void {
    const q = this.body.pose;
    const on = (x: ThingId): number => much(h, x);
    const breath = 0.012 * Math.sin(t * 1.9);
    q.hips(0.02 * k, 0, 0, -0.04 * k);
    q.spine(-0.1 * k + breath);
    q.head(-0.12 * k, 0, 0);
    // Both ropes, or she would be on her back.
    if (on('church')) return;
    if (on('wings')) {
      q.handL(0.5, 0.86, -0.06, 0.8);
      q.handR(-0.5, 0.86, -0.06, 0.8);
    } else if (on('crows')) {
      // Somewhere for that one to sit.
      q.handL(0.54, 1.06 + breath, 0.2, 0.9);
      q.handR(-0.33, 0.72, 0.03, 1.4);
    } else if (on('dead')) {
      q.handL(0.055, 0.98 + breath, 0.25, 0.25);
      q.handR(-0.055, 0.95 + breath, 0.265, 0.25);
    } else if (on('hot') || on('grip') || on('arms') || on('green') || on('gold') || on('pinch')) {
      q.open = on('grip') ? 0 : k;
      q.handL(0.46, 0.92 + breath, 0.26, 0.6);
      q.handR(-0.46, 0.92 - breath, 0.26, 0.6);
    } else if (on('fire')) {
      q.handL(0.5, 0.74 + breath, 0.1, 0.5);
      q.handR(-0.5, 0.74 - breath, 0.1, 0.5);
    } else {
      // Fists on her hips.
      q.handL(0.33, 0.73, 0.04, 1.45);
      q.handR(-0.33, 0.73, 0.04, 1.45);
    }
  }

  /** Her hands are alight. */
  private hot = false;

  /**
   * Being turned into it, with everybody looking. Her shadow goes first, and she sees it go; and then whatever
   * it is, and she has to find out about it like anybody else. `v` is how long since it came true, which may not be yet.
   */
  private find(part: PartId, thing: ThingId | undefined, v: number, t: number): void {
    const q = this.body.pose;
    const on = ramp(v, 0.12, 0.42) * (1 - ramp(v, 1.55, 1.95));
    if (v < 0) {
      // On the wall, in front of everybody. It isn't doing what she is doing.
      q.spine(0.02);
      q.head(0.05, 0.1 * Math.sin(t * 2.3), 0.1);
      if (part === 'hands') {
        q.handL(0.34, 0.8, 0.2, 0.5);
        q.handR(-0.34, 0.8, 0.2, 0.5);
      }
      return;
    }
    if (on <= 0) return;
    if (part === 'head') {
      // Up to see how far it goes. It goes on for some time.
      const out = 0.12 * hump(v, 0.5, 1.5);
      if (this.hot) {
        // She knows better than to go anywhere near it with those.
        const no = hump(v, 0.55, 1.15);
        q.spine(-0.08 * on);
        q.head(-0.34 * on, 0.2 * Math.sin(v * 5) * on, 0.12 * on);
        q.handL(lerp(0.4, 0.56 - 0.12 * no, on), lerp(0.72, 1.02 + 0.2 * no, on), 0.24, 0.9);
        q.handR(lerp(-0.4, -0.56, on), lerp(0.72, 0.94, on), 0.24, 0.9);
        return;
      }
      const [wide, high] = thing === 'bull' ? [0.36 + out * 1.6, 1.4] : thing === 'king' ? [0.2, 1.33 + out * 0.6] : thing === 'turnip' ? [0.31, 1.36 + out] : thing === 'honest' ? [0.4, 1.42 + out * 0.6] : [0.15 + out * 0.4, 1.38 + out * 1.5];
      q.spine(-0.06 * on);
      q.head(-0.16 * on, 0.16 * Math.sin(v * 5) * on, 0.1 * on);
      q.handL(lerp(0.31, wide, on), lerp(0.61, high, on), 0.06, 0.8);
      if (v > 0.45) q.handR(-wide * 0.94, high - 0.03, 0.06, 0.8);
    } else if (part === 'hands') {
      // One and then the other, front and back, and low enough to be seen over.
      const over = Math.sin(clamp((v - 0.5) * 3.6, 0, 3) * 2) * 0.5;
      const [wide, high] = thing === 'grip' ? [0.42, 0.74] : thing === 'hot' ? [0.36, 0.78] : [0.27, 0.9];
      const which = Math.sin(v * 4.4);
      if (thing !== 'grip') q.open = on;
      q.spine(0.1 * on);
      q.head(0.3 * on, 0.5 * which * on);
      q.handL(lerp(0.31, wide, on), lerp(0.61, high + 0.07 * which, on), 0.4 * on + 0.05, 0.5 + over);
      q.handR(lerp(-0.31, -wide, on), lerp(0.61, high - 0.07 * which, on), 0.4 * on + 0.05, 0.5 - over);
    } else if (part === 'back') {
      // Over one shoulder; and then, in case, over the other; and then round at everybody, to see if they can see it too.
      const side = v < 0.7 ? 1 : -1;
      const back = on * (1 - ramp(v, 1.04, 1.26));
      q.spine(-0.02 - 0.05 * (on - back), 0.36 * side * back);
      q.head(-0.12 * back + 0.05 * (on - back), 1.05 * side * back, -0.1 * side * back);
      // Held off a little to each side, but down: from behind, a hand that comes round past its own elbow belongs to nobody.
      q.handL(0.43, 0.6, 0.06, 0.4);
      q.handR(-0.43, 0.6, 0.06, 0.4);
    } else if (part === 'feet') {
      q.spine(0.24 * on);
      q.head(0.5 * on, 0.12 * Math.sin(v * 3));
      q.handL(0.34, 0.6, 0.14, 0.5);
      q.handR(-0.34, 0.6, 0.14, 0.5);
      const up = hump(v, 0.5, 1.4);
      if (up > 0) q.feet(0.09, 0, 0, -0.11, 0.17 * up, 0.2 * up);
    } else {
      // If she puts a hand up, so will it. She puts a hand up.
      const one = ramp(v, 0.3, 0.6) * (1 - ramp(v, 1.5, 1.9));
      const two = ramp(v, 0.95, 1.2) * (1 - ramp(v, 1.5, 1.9));
      q.spine(-0.06 * on);
      q.head(-0.2 * on, 0, 0.12 * on);
      q.handR(lerp(-0.31, -0.42, one), lerp(0.61, 1.36, one), 0.16 * one, 0.7);
      q.handL(lerp(0.31, 0.42, two), lerp(0.61, 1.36, two), 0.16 * two, 0.7);
    }
  }

  /** How long it is since she got in under the bell with it, if it was her that did. */
  private hangs(world: World, h: Hero): number | null {
    const c = world.cost;
    return c?.hands?.hung && c.used.by === h.id ? c.t - c.n : null;
  }
  /** Off her back, up into the dark, and on to the hook that it came off. It has been a long way round. */
  private goesBack(world: World, h: Hero, s: number): void {
    const b = this.body;
    const v = world.cost?.hands;
    const a = (b.away ??= { p: new THREE.Vector3(), q: new THREE.Quaternion(), k: 0 });
    const { bell, tongue } = swing(s, v && v.rang !== null ? world.t - v.rang : null);
    const f = forward(BELL.yaw);
    const F = forward(h.yaw);
    const r = rightOf(h.yaw);
    const high = hillY(BELL.x, BELL.z) + BELL.high;
    const lean = Math.sin(tongue);
    const dir = new THREE.Vector3(f.x * lean, -Math.cos(tongue), f.z * lean);
    // It is a ring over a hook, a hand's breadth under the loops; and it is the ring that goes up first.
    const hook = new THREE.Vector3(BELL.x - f.x * 0.22 * Math.sin(bell), high + 1.04 - 0.22 * Math.cos(bell), BELL.z - f.z * 0.22 * Math.sin(bell)).addScaledVector(dir, 0.1);
    const k = ramp(s, 0.55, HANGS.up);
    const under = ramp(s, 0.55, 1.15);
    a.p.set(lerp(h.pos.x + F.x * 0.36, hook.x, under), lerp(h.pos.y + 1.7, hook.y, k), lerp(h.pos.z + F.z * 0.36, hook.z, under));
    a.k = ramp(s, 0.08, HANGS.off);
    // Round the side of her, and not through the middle.
    const round = 0.66 * Math.sin(Math.PI * a.k);
    a.p.x += r.x * round;
    a.p.z += r.z * round;
    const z = new THREE.Vector3(F.x, 0, F.z);
    z.addScaledVector(dir, -z.dot(dir)).normalize();
    a.q.setFromRotationMatrix(new THREE.Matrix4().makeBasis(new THREE.Vector3().crossVectors(dir, z), dir, z));
  }
  /** What she does with her arms about it. */
  private hanging(world: World, h: Hero): { wide: number; gape: number; brow: number } | null {
    const s = this.hangs(world, h);
    if (s === null) return null;
    const q = this.body.pose;
    const rang = world.cost?.hands?.rang ?? null;
    const u = rang === null ? -1 : world.t - rang;
    const got = ramp(s, 0, 0.4);
    const k = ramp(s, 0.55, HANGS.up);
    const go = ramp(s, HANGS.lets, HANGS.lets + 0.55);
    // It only wants a push.
    const push = u < 0 ? 0 : ramp(u, 0, 0.1) * (1 - ramp(u, 0.45, 1.0));
    const on = Math.max(got * (1 - go), push);
    const shake = 0.007 * Math.sin(s * 37) * k * (1 - ramp(s, HANGS.up, HANGS.up + 0.1));
    const y = lerp(lerp(0.66, 1.33, k), 1.36, push) + shake;
    const z = lerp(lerp(0.33, 0.39, k), 0.5, push > 0 ? ramp(u, 0.14, 0.32) : 0);
    q.snap = 2.2;
    q.hips(0, lerp(-0.03, 0.028, k) * on, 0.03 * on, lerp(0.05, -0.05, k) * on);
    q.spine(lerp(0.14, -0.13, k) * on, 0, 0);
    // Over her shoulder for it, and then both hands under the heavy end of it.
    const over = Math.sin(Math.PI * ramp(s, 0, 0.55));
    q.handL(lerp(0.24, 0.1, on), lerp(0.62, y, on), lerp(0.08, z, on), 0.45);
    q.handR(lerp(-0.24, -0.1, on) - 0.16 * over, lerp(0.62, y - 0.02, on) + 0.4 * over, lerp(0.08, z, on) - 0.3 * over, 0.5);
    q.shrug(0.75 * k * on);
    // And then she listens to it.
    const hears = u < 0 ? 0 : ramp(u, 1.6, 2.6);
    q.head(lerp(lerp(0.12, -0.52, k), -0.2, hears), 0, 0.1 * hears);
    return { wide: lerp(0.35, 0.05, hears), gape: 0.1 * k * (1 - go), brow: lerp(0.1, 0.55, Math.max(go, k * 0.4)) };
  }

  /**
   * Before it was hers it was only the heaviest thing in the village. It lies wherever it was last dropped, or goes end
   * over end through the air, or is on Marl's shoulder.
   */
  private clapper(world: World, h: Hero, marl: Body | null, dt: number): void {
    const b = this.body;
    const f = world.first;
    const up = this.hangs(world, h);
    if (up !== null) return this.goesBack(world, h, up);
    if (!f || !h.bare) {
      b.away = null;
      return;
    }
    const l = f.loads[0]!;
    const a = (b.away ??= { p: new THREE.Vector3(l.pos.x, l.pos.y, l.pos.z), q: new THREE.Quaternion(), k: 1 });
    const mine = h.arms === 'tongue';
    a.k = mine ? (h.state === 'lift' ? 1 - ramp(h.st, 0.14, 0.32) : 0) : 1;
    if (mine && a.k === 0) return;
    const [f0, r0] = [forward(l.yaw), rightOf(l.yaw)];
    const from = new THREE.Vector3();
    const dir = new THREE.Vector3();
    let quick = 26;
    if (l.mode === 'flies') {
      const s = l.spin + 0.5;
      dir.set(f0.x * Math.cos(s), Math.sin(s), f0.z * Math.cos(s));
      from.set(l.pos.x, l.pos.y + 0.1, l.pos.z);
    } else if (l.mode === 'done' && marl) {
      // Over her shoulder like a spade; and then round, and on to somebody else's.
      const at = marl.point(BONE.chest, -0.2, 0.12, 0.1, new THREE.Vector3());
      const ahead = forward(marl.yaw);
      dir.set(-ahead.x * 0.72 - Math.cos(marl.yaw) * 0.1, 0.62, -ahead.z * 0.72 + Math.sin(marl.yaw) * 0.1);
      from.copy(at).addScaledVector(dir, 0.18);
      if (h.state === 'tied') a.k = 1 - ramp(h.st, 0.5, 1.25);
      quick = 12;
    } else {
      dir.set(-r0.x, 0.075, -r0.z);
      from.set(l.pos.x, l.pos.y + 0.05, l.pos.z);
    }
    dir.normalize();
    const z = new THREE.Vector3(0, 1, 0).addScaledVector(dir, -dir.y);
    if (z.lengthSq() < 0.01) z.set(f0.x, 0, f0.z);
    z.normalize();
    const want = new THREE.Quaternion().setFromRotationMatrix(new THREE.Matrix4().makeBasis(new THREE.Vector3().crossVectors(dir, z), dir, z));
    // It turns about the heavy end, which is nearly all of it.
    from.addScaledVector(dir, -0.56);
    const k = dt > 0 ? 1 - Math.exp(-dt * quick) : 1;
    if (a.p.distanceTo(from) > 1.6 && l.mode !== 'done') a.p.copy(from);
    else a.p.lerp(from, l.mode === 'flies' ? 1 : k);
    a.q.slerp(want, k);
  }

  /**
   * What she does with herself on the last evening, before there was anything to be frightened of; and at the river,
   * when there was. Says whether it had anything to say.
   */
  private atHome(world: World, h: Hero, t: number, run: number, phase: number, at: { x: number; y: number; z: number }, yaw: number): { carry: number; wide: number; gape: number; brow: number } | null {
    const f = world.first;
    if (!f && !world.upland) return null;
    const q = this.body.pose;
    const b = this.body;
    const s = h.st;
    const c = Math.cos(phase);
    const out = { carry: 0, wide: 0.1, gape: 0, brow: 0.1 };
    const what = h.arms;
    const goat = what === 'goat';
    /** Hands on whatever it is, so high up and so far out. */
    const hold = (y: number, z: number, tilt = 0): void => {
      if (what === 'tongue') {
        q.gripR = 0.24;
        q.gripL = 0.7;
        q.shaft(-0.5, y, z, 1, 0.05 + tilt, 0.02, 'both');
        out.carry = 1;
      } else {
        const w = what === 'hen' ? 0.13 : 0.25;
        q.handL(w, y + tilt, z, 0.7);
        q.handR(-w, y - tilt, z, 0.7);
      }
    };
    /** Under a goat. There isn't a good way to do it. */
    const under = (k: number): void => {
      q.hips(0.02 * c * run, -0.035 * k, -0.02, 0.05 * k);
      q.spine(0.17 * k + 0.02 * Math.sin(t * 2.3), 0.05 * c * run, 0.04 * Math.sin(t * 1.3));
      q.head(-0.16 * k + 0.1, this.look * 0.6, 0.05 * Math.sin(t * 0.9));
      // Two legs to a hand, just above the hooves.
      q.handL(lerp(0.4, 0.19, k), lerp(0.9, 0.875, k), 0.3, 0.95);
      q.handR(lerp(-0.4, -0.2, k), lerp(0.9, 0.87, k), 0.3, 0.95);
      q.shrug(0.4 * k);
      out.brow = 0.35;
      out.gape = 0.05;
    };
    /** And under a pie woman, who has a good deal to say about it, and all of it in your ear. */
    const aback = (k: number): void => {
      const sag = Math.sin(t * 1.7) * 0.012;
      q.hips(0.03 * c * run, -0.055 * k + sag, -0.05 * k, 0.12 * k);
      q.spine(0.42 * k + 0.05 * run, 0.06 * c * run, 0.05 * Math.sin(t * 1.1));
      q.head(-0.36 * k + this.nod * 0.4, this.look * 0.5, 0.05 * Math.sin(t * 0.8));
      // A knee to each hand, behind her.
      q.handL(lerp(0.3, 0.27, k), lerp(0.6, 0.6, k) + sag, lerp(0.08, -0.02, k), 0.75);
      q.handR(lerp(-0.3, -0.27, k), lerp(0.6, 0.57, k) + sag, lerp(0.08, -0.02, k), 0.75);
      q.shrug(0.5 * k);
      out.brow = -0.2;
      out.gape = 0.1 + 0.08 * run;
      out.wide = 0.15;
    };
    const wet = smooth((h.deep - 0.35) / 0.5);

    if (what === 'ounce') {
      aback(h.state === 'lift' ? ramp(s, 0.1, 0.55) : h.state === 'lower' ? 1 - ramp(s, 0, 0.35) : 1);
      return out;
    }
    switch (h.state) {
      case 'offer': {
        // Up, as high as she goes, and then a bit.
        const k = ramp(s, 0, 0.3);
        const more = 0.02 * Math.sin(t * 7) * k;
        q.snap = 2.4;
        q.hips(0, 0.022 * k, 0.03 * k, -0.06 * k);
        q.spine(-0.16 * k);
        q.head(-0.34 * k, 0, 0.04 * Math.sin(t * 3));
        q.handL(lerp(0.13, 0.15, k), lerp(0.74, 1.33, k) + more, lerp(0.34, 0.16, k), 0.35);
        q.handR(lerp(-0.13, -0.15, k), lerp(0.74, 1.33, k) - more, lerp(0.34, 0.16, k), 0.35);
        q.shrug(0.7 * k);
        out.gape = 0.22 * k;
        out.brow = 0.6;
        out.wide = 0.35;
        return out;
      }
      case 'lift': {
        const long = goat ? 0.8 : what === 'tongue' ? 0.62 : what === 'hen' ? 0.3 : 0.42;
        const u = clamp(s / long, 0, 1);
        const down = ramp(u, 0, 0.3) * (1 - ramp(u, 0.48, 1));
        const heave = hump(u, 0.45, 1.05);
        const hard = what === 'tongue' ? 1 : what === 'goat' ? 0.9 : 0.55;
        // Up to her neck there is no bending down: she would be gone. He comes to her.
        const dry = 1 - 0.86 * wet;
        q.snap = 2.1;
        q.hips(0, (-0.34 * down * dry + 0.02 * heave) * lerp(1, 0.75, 1 - hard), -0.12 * down * dry, 0.4 * down * dry);
        q.spine(0.74 * down * dry - 0.2 * heave * hard);
        q.head(-0.2 * down * dry - 0.1 * heave, 0, 0);
        q.shrug(0.6 * heave * hard);
        q.feet(0.17, 0, 0.04, -0.17, 0, -0.06);
        if (goat && u > 0.45) under(ramp(u, 0.45, 0.8));
        else hold(lerp(0.71, lerp(0.1, 0.86, wet), down), lerp(0.34, 0.56, down), 0.08 * down);
        out.gape = 0.18 * heave * hard;
        out.brow = -0.8;
        out.wide = -0.2 * hard;
        return out;
      }
      case 'lower': {
        const down = hump(s, -0.05, 0.42);
        q.snap = 2;
        q.hips(0, -0.3 * down, -0.1 * down, 0.4 * down);
        q.spine(0.7 * down);
        q.head(-0.1 * down, 0, 0);
        q.feet(0.16, 0, 0.04, -0.16, 0, -0.06);
        if (what) hold(lerp(0.7, 0.16, down), lerp(0.34, 0.55, down));
        else {
          q.handL(0.26, lerp(0.6, 0.2, down), 0.45 * down + 0.05, 0.4);
          q.handR(-0.26, lerp(0.6, 0.2, down), 0.45 * down + 0.05, 0.4);
        }
        return out;
      }
      case 'toss': {
        // Down to the knees with it, and up, and there it goes.
        const back = hump(s, -0.02, 0.17);
        const up = ramp(s, 0.1, 0.22) * (1 - ramp(s, 0.36, 0.52));
        q.snap = 3;
        q.hips(0, -0.2 * back + 0.05 * up, 0.05 * up - 0.06 * back, 0.18 * back - 0.12 * up);
        q.spine(0.4 * back - 0.24 * up);
        q.head(-0.05 - 0.14 * up, 0, 0);
        q.feet(0.13, 0, 0.16, -0.14, 0.03 * up, -0.14);
        if (what) hold(lerp(0.7, 0.42, back) + 0.36 * up, lerp(0.34, 0.24, back) + 0.2 * up);
        else {
          q.handL(0.3, lerp(0.62, 1.28, up), 0.12 + 0.4 * up, 0.6);
          q.handR(-0.3, lerp(0.62, 1.28, up), 0.12 + 0.4 * up, 0.6);
        }
        out.gape = 0.22 * up;
        out.brow = -0.7;
        return out;
      }
      case 'tied': {
        // Arms up. She has been done up like this every winter for as long as there has been a coat.
        const k = ramp(s, 0.1, 0.5) * (1 - ramp(s, 2.7, 3.3));
        const tug = Math.sin(s * 10.7) * Math.max(0, Math.sin(s * 3.3)) * ramp(s, 1.1, 1.4) * (1 - ramp(s, 2.9, 3.1));
        q.hips(0.02 * tug, -0.012, 0.025 * tug, 0.03 * tug);
        q.spine(-0.03 - 0.07 * tug, 0.05 * tug, 0.03 * tug);
        q.head(0.05 + 0.06 * tug, 0.55 * ramp(s, 1.2, 1.6) * (1 - ramp(s, 2.6, 3)), 0.06);
        q.handL(lerp(0.31, 0.6, k), lerp(0.61, 1.06, k), 0.1, 0.5);
        q.handR(lerp(-0.31, -0.6, k), lerp(0.61, 1.06, k), 0.1, 0.5);
        const o = forward(yaw);
        b.gaze.set(at.x + o.x * 7 + o.z * 5 * k, at.y + 1.5, at.z + o.z * 7 - o.x * 5 * k);
        out.wide = 0.55;
        out.brow = 0.75;
        return out;
      }
      case 'utter': {
        // Everybody is asked it. Everybody just says.
        const open = ramp(s, 0.35, 0.75) * (1 - ramp(s, 1.35, 1.55));
        const after = ramp(s, 1.5, 1.85);
        q.hips(0, -0.01, 0.02 * open, 0);
        q.spine(0.04 - 0.09 * hump(s, 0.0, 0.6) + 0.08 * open);
        // Her mouth shuts behind it. It is a bit late for that.
        q.head(-0.1 * open + 0.03 - 0.16 * after, 0.12 * after, 0.09 * after);
        q.handL(0.3, 0.62, 0.1, 0.3);
        q.handR(-0.3, 0.62, 0.08, 0.3);
        const o = forward(yaw);
        const up = ramp(s, 1.0, 2.2);
        b.gaze.set(at.x + o.x * (1.4 + 2 * up), at.y + 1.45 + 1.7 * up, at.z + o.z * (1.4 + 2 * up));
        out.gape = 0.5 * open;
        out.wide = 0.3 + 0.9 * open + 0.4 * after;
        out.brow = 0.9;
        return out;
      }
      case 'look': {
        // It stopped in the middle of the line. She would have to be made of something else.
        const k = ramp(s, 0.35, 1.3);
        const up = ramp(s, 2.0, 2.9) * (1 - ramp(s, 3.9, 4.9));
        q.hips(0, -0.012, -0.03 * k, -0.02 * k);
        q.spine(0.03 + 0.015 * Math.sin(t * 1.4));
        q.head(-0.08 * k, 0, 0.05 * k);
        q.handL(0.29, 0.6, 0.05, 0.1);
        q.handR(lerp(-0.29, -0.36, up), lerp(0.6, 0.98, up), lerp(0.05, 0.34, up), 0.4);
        b.gaze.set(GATE.x, TOP + 1.5, GATE.z);
        out.wide = 0.75 * k;
        out.gape = 0.07 * k;
        out.brow = 0.85 * k;
        return out;
      }
      case 'held': {
        if (!f) return null;
        if (f.part === 'leave' || f.part === 'marl') {
          // Between the shoulders, with the flat of a hand.
          const k = 1 - ramp(s, 0.2, 0.6);
          q.snap = 2;
          q.hips(0, -0.05 * k, 0.12 * k, 0.24 * k);
          q.spine(0.24 * k + 0.05);
          q.head(-0.24 * k, 0, 0);
          q.handL(0.5, 0.94 + 0.12 * Math.sin(s * 21) * k, 0.3 * k, 0.7);
          q.handR(-0.5, 0.94 - 0.12 * Math.sin(s * 21) * k, 0.3 * k, 0.7);
          out.wide = 0.8;
          out.gape = 0.2 * k;
          out.brow = 0.8;
          return out;
        }
        if (f.part === 'overboard') {
          // All of her but one hand.
          const k = 1 - ramp(f.t, 2.0, 2.75);
          q.snap = 1.4;
          q.hips(0, -0.5 * k, 0, 0.12 * k);
          q.spine(0.12, 0.2 * Math.sin(t * 5) * k);
          q.head(-0.35 * (1 - k), 0.1, 0);
          q.handL(0.28, lerp(0.95, 1.52, k) + 0.05 * Math.sin(t * 9) * k, 0.12, 0.3);
          q.handR(-0.46, lerp(0.95, 0.7, k), 0.2 + 0.1 * Math.sin(t * 7), 0.5);
          out.gape = 0.3 * (1 - k);
          out.wide = 1;
          out.brow = 0.7;
          return out;
        }
        if (f.part === 'ashore' || goat) {
          // For as long as it lasts there is a weight on her head that isn't his.
          under(1);
          const on = ramp(f.t, HEARTBEAT.on, HEARTBEAT.on + 0.3) * (1 - ramp(f.t, HEARTBEAT.off - 0.1, HEARTBEAT.off + 0.2));
          this.duck = on;
          q.head(0.02 + 0.1 * on, this.look * (1 - on), 0.16 * on * Math.sin(f.t * 5));
          b.gaze.set(at.x + Math.sin(yaw) * (9 - 8 * on), at.y + 1.5 + 2.4 * on, at.z + Math.cos(yaw) * (9 - 8 * on));
          out.wide = 0.5 + 1.1 * on;
          out.brow = 0.6 + 0.6 * on;
          out.gape = 0.1 + 0.2 * on;
          return out;
        }
        return null;
      }
      case 'move':
      case 'air': {
        if (!what && wet < 0.02) return null;
        const jog = 0.012 * Math.sin(phase * 2) * run;
        if (goat) under(1);
        else if (what) {
          const lean = what === 'tongue' ? 1 : 0.35;
          q.hips(0.02 * c * run * lean, -0.03 * lean, 0.01, -0.03 * lean);
          q.spine(-0.05 * lean + 0.05 * run + jog, 0.05 * c * run);
          q.head(0.04 + this.nod * 0.6, this.look * 0.8, 0);
          if (what === 'tongue') q.shrug(0.22);
          hold(0.71 + jog, 0.34, 0.03 * c * run);
          out.brow = what === 'tongue' ? -0.35 : 0.1;
        } else {
          q.hips(0, -0.012, 0, 0.05 + 0.05 * run);
          q.spine(0.1 + 0.12 * run, 0.12 * c * run);
          q.head(-0.06, this.look, 0);
        }
        if (wet > 0 && !what) {
          // Up out of it, both of them, as if that was going to help.
          const w = 0.07 * Math.sin(t * 2.6 + 1);
          const y = lerp(0.66, 0.99, wet);
          q.handL(lerp(0.31, 0.5, wet), y + w * 0.4, 0.2 + 0.18 * c * run + w * wet, 0.6);
          q.handR(lerp(-0.31, -0.5, wet), y - w * 0.4, 0.2 - 0.18 * c * run - w * wet, 0.6);
          out.wide = 0.3 + 0.3 * wet;
          out.brow = 0.5;
          out.gape = 0.08 * wet;
        }
        return out;
      }
      default:
        return null;
    }
  }

  /** On her feet for a minute, filling somebody's cup. */
  serving = false;

  /**
   * On the end of a log, while other people say what it was she did. She isn't allowed to say a word about it, so
   * it is all done with the shoulders. Each of the four has to be told from the others by somebody on the far side of a fire.
   */
  private bySomebodysFire(h: Hero, t: number): [number, number, number] {
    const b = this.body;
    const q = b.pose;
    const { rest } = b;
    const sh = b.made.frame.shoulder;
    const arm = (rest.upper + rest.fore) / 0.56;
    const m = h.mien;
    const a = m?.t ?? 0;
    const k = m ? smooth(m.k) : 0;
    if (this.serving) {
      // Over to whoever it is, with the jug.
      const tip = ramp(a, 0.05, 0.4);
      q.snap = 1.6;
      q.hips(0, -0.03, 0.02, 0.06);
      q.spine(0.2);
      q.head(0.24, 0.02, 0.1);
      q.handL(0.1, 0.84, 0.36, 0.3);
      q.handR(0.0, 0.93 + 0.012 * Math.sin(t * 9) * tip, 0.44, 0.45);
      this.tips = 0.35 + 1.35 * tip;
      return [0.1, 0.03, 0.45];
    }
    const hip = (rest.joint[BONE.hips] as readonly [number, number, number])[1];
    const low = (LOG + 0.105 - hip) / sh;
    const out = (rest.thigh * 0.98) / arm;
    const down = Math.max(rest.ankle, LOG + 0.07 - rest.shin) / sh;
    b.hem = this.hem;
    b.lap = 1;
    b.seat = LOG;
    q.snap = 1.5;
    this.tips = 0;
    // Her elbows on her knees, and her hands hanging down between them.
    const nod = this.nod * 0.75;
    q.hips(0, low, -0.02, -0.02);
    q.spine(0.29 + 0.012 * Math.sin(t * 1.9));
    q.head(-0.04 + nod, this.look * 0.85, 0.04 * Math.sin(t * 0.7));
    q.feet(0.15, down, out + 0.03, -0.14, down, out - 0.06);
    q.handL(0.08, 0.75 + low, 0.56, 0.5);
    q.handR(-0.05, 0.73 + low, 0.57, 0.5);
    // Away from whoever is saying it.
    const off = this.look > 0 ? -1 : 1;
    switch (m?.how) {
      case 'laugh': {
        const shake = 0.5 + 0.5 * Math.sin(a * 23);
        const slap = Math.abs(Math.sin(a * 7.2));
        q.snap = 2;
        q.hips(0, low, -0.05 * k, -0.12 * k);
        q.spine(lerp(0.29, -0.08, k) + 0.09 * shake * k, 0.1 * Math.sin(a * 3) * k, 0.1 * k);
        // Right back, or her chin is behind her collar and there is nothing to see it with.
        q.head(lerp(-0.04 + nod, -0.8, k) + 0.12 * shake * k, this.look * (0.85 - 0.5 * k), 0.2 * k);
        q.handL(lerp(0.08, 0.1, k), lerp(0.75, 0.88, k) + low, lerp(0.56, 0.25, k), 0.7);
        q.handR(lerp(-0.05, -0.24, k), lerp(0.73, 0.7 + 0.24 * slap, k) + low, lerp(0.57, 0.5 - 0.04 * slap, k), 0.5);
        q.shrug((0.25 + 0.4 * shake) * k);
        if (k > 0.4) this.face.sleep();
        return [0.1, (0.5 + 0.3 * shake) * k, 1.4 * k];
      }
      case 'wince': {
        const flinch = k + 0.15 * hump(a, 0.1, 0.35);
        q.snap = 2.2;
        q.hips(0, low, -0.04 * k, 0);
        q.spine(lerp(0.29, 0.13, k), 0.3 * off * flinch, 0.12 * off * k);
        q.head(lerp(-0.04 + nod, 0.2, k), lerp(this.look * 0.85, 0.85 * off, k), 0.24 * off * k);
        q.shrug(1.05 * flinch);
        // The hand on the side it is coming from.
        const hand = (x: number, y: number, z: number, f: number): void => (off > 0 ? q.handR(-x, y, z, f) : q.handL(x, y, z, f));
        hand(lerp(0.06, 0.25, k), lerp(0.74, 1.13, k) + low, lerp(0.56, 0.33, k), 1);
        if (k > 0.3) this.face.sleep();
        return [0, 0.2 * k, -1 * k];
      }
      case 'pour': {
        // Would anybody like some more?
        const w = 0.05 * Math.sin(a * 8) * ramp(a, 0.35, 0.6);
        q.spine(0.29 - 0.08 * k, this.look * 0.3 * k, 0);
        q.head(-0.08 + nod, this.look, 0.12 * k + w);
        q.handR(lerp(-0.05, -0.2 + 0.28 * Math.sin(this.look), k), lerp(0.73, 1.0, k) + low + w * 0.5, lerp(0.57, 0.6, k), 1);
        this.tips = 0.12 + w * 3;
        return [0.5, 0.05 * k, 0.9 * k];
      }
      case 'boots': {
        // There is a thing about the left one that she has never properly noticed before.
        const scuff = Math.sin(a * 6.4) * 0.05 * k;
        q.spine(lerp(0.29, 0.52, k));
        q.head(lerp(-0.04 + nod, 0.72, k), lerp(this.look * 0.85, 0.1, k), 0.05 * k);
        q.feet(lerp(0.15, 0.08, k), down, out + 0.03 + scuff, lerp(-0.14, -0.07, k), down, out - 0.05);
        q.handL(lerp(0.08, 0.05, k), lerp(0.75, 0.72, k) + low, lerp(0.56, 0.44, k), 0.3);
        q.handR(lerp(-0.05, -0.03, k), lerp(0.73, 0.69, k) + low, lerp(0.57, 0.45, k), 0.3);
        q.shrug(0.42 * k);
        this.nod += (0.5 - this.nod) * k * 0.1;
        return [0, 0, 0.55 * k];
      }
      case 'give': {
        // It was never her. It was *them.*
        const j = 0.03 * Math.sin(a * 13);
        const [x, z] = [Math.sin(this.look) * 0.66, Math.cos(this.look) * 0.66];
        q.spine(0.16, this.look * 0.3);
        q.head(-0.06, this.look, 0.08);
        if (this.look > 0) q.handL(lerp(0.08, x, k), lerp(0.75, 1.02, k) + low + j, lerp(0.56, z, k), 0.1);
        else q.handR(lerp(-0.05, x, k), lerp(0.73, 1.02, k) + low + j, lerp(0.57, z, k), 0.1);
        return [0.6, 0.12 * k, 1];
      }
      case 'send': {
        // Over her shoulder, with her thumb. Up there. *Them.*
        const j = 0.05 * Math.max(0, Math.sin(a * 9)) * k;
        q.spine(0.02, 0.26 * k, 0.05 * k);
        q.head(-0.14 * k, 0.72 * k, -0.16 * k);
        q.handL(lerp(0.08, 0.42, k), lerp(0.75, 1.24, k) + low + j, lerp(0.56, -0.08, k) - j, 0.25);
        return [0.45, 0.16 * k, 1];
      }
      case 'swear': {
        // Both hands. As if it were a horse.
        const up = ramp(a, 0, 0.18) * (1 - 0.75 * ramp(a, 1.7, 2.2));
        const w = 0.13 * Math.sin(a * 10) * up;
        q.snap = 1.9;
        q.hips(0, low + 0.035 * up, 0.03 * up, 0.08 * up);
        q.spine(0.29 - 0.1 * up);
        q.head(-0.1 + nod, this.look * 0.9 + 0.16 * Math.sin(a * 10) * up, 0);
        q.handL(lerp(0.08, 0.27 + w, up), lerp(0.75, 1.2, up) + low, lerp(0.56, 0.41, up), 0.1);
        q.handR(lerp(-0.05, -0.27 + w, up), lerp(0.73, 1.2, up) + low, lerp(0.57, 0.41, up), 0.1);
        return [0.75, 0.05, 0.9];
      }
      case 'moth': {
        // Here it comes. She knows, by now, as soon as she has opened it.
        const opens = ramp(a, 0.05, 0.4) * (1 - ramp(a, 1.35, 1.6));
        const late = ramp(a, 1.3, 1.6);
        q.spine(0.2);
        q.head(-0.12 * opens + 0.06 * late, this.look * 0.5, 0.05);
        q.handL(0.14, 0.72 + low, 0.42, 0.6);
        q.handR(lerp(-0.12, -0.02, late), lerp(0.74, 1.05, late) + low, lerp(0.42, 0.24, late), 0.6);
        return [0.5 + 0.7 * late, 0.42 * opens, lerp(0.4, 1, late)];
      }
      case 'sleep':
      case 'wake': {
        const wakes = m.how === 'wake';
        const n = wakes ? 1 - ramp(a, 0.05, 0.5) : ramp(a, 0.2, 2.2);
        const long = wakes ? hump(a, 0.3, 1.2) : 0;
        const breath = Math.sin(t * 1.05);
        q.spine(lerp(0.29, 0.6, n) + 0.035 * breath * n - 0.34 * long);
        q.head(lerp(-0.04, 0.6, n) - 0.3 * long, 0.2 * n, 0.24 * n);
        q.handL(lerp(0.12, 0.52, long), lerp(0.74, 1.3, long) + low, lerp(0.52, 0.1, long), 0.6);
        q.handR(lerp(-0.1, -0.5, long), lerp(0.73, 1.36, long) + low, lerp(0.53, 0.06, long), 0.6);
        if (n > 0.55) this.face.sleep();
        return [0.1, 0.1 * n + 0.6 * long, 0.2];
      }
      default:
        return [0.22, 0, 0];
    }
  }

  /** What is in the jug, and how far over it is. */
  jug: THREE.Mesh | null = null;
  private tips = 0;

  /** It hangs from two fingers until somebody wants some. */
  private pours(h: Hero): void {
    const { jug, body: b } = this;
    if (!jug) return;
    jug.visible = h.state === 'sit' && this.tips > 0 && (this.serving || h.mien?.how === 'pour');
    if (!jug.visible) return;
    const at = b.joint(BONE.handR, new THREE.Vector3());
    const f = forward(b.yaw);
    // Over the way her hand is reaching.
    const q = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(f.z, 0, -f.x), this.tips);
    jug.matrix.compose(at.addScaledVector(new THREE.Vector3(f.x, 0, f.z), 0.07), q, ONE);
    jug.matrixWorldNeedsUpdate = true;
  }

  /** Her porridge, when she has any. */
  readonly meal: THREE.Mesh[] = [];

  /** Two things out of somebody's kitchen: something to eat out of, and something to do it with. */
  lend(bowl: THREE.BufferGeometry, spoon: THREE.BufferGeometry, mat: THREE.Material): void {
    for (const g of [bowl, spoon]) {
      const m = new THREE.Mesh(g, mat);
      m.matrixAutoUpdate = false;
      m.receiveShadow = true;
      m.visible = false;
      this.meal.push(m);
    }
  }

  update(world: World, h: Hero, at: { x: number; y: number; z: number }, yaw: number, dt: number, wind: THREE.Vector3, marl: Body | null = null): void {
    const b = this.body;
    const q = b.pose;
    const t = world.t;
    const s = h.st;
    // Now and then it is somebody else who decides where she goes.
    const carried = h.state === 'held' && dt > 0;
    if (carried) {
      this.gone.set((at.x - this.was.x) / dt, 0, (at.z - this.was.z) / dt).clampLength(0, 9);
      if (Math.hypot(at.x - this.was.x, at.z - this.was.z) > 1.5) this.gone.set(0, 0, 0);
    } else this.gone.set(h.vel.x, 0, h.vel.z);
    this.was.set(at.x, at.y, at.z);
    const speed = Math.hypot(this.gone.x, this.gone.z);
    const under = world.first?.part === 'overboard' ? 2 : h.deep;
    if (under > 0.25) {
      this.wet.y = this.wet.x > 0.05 ? Math.max(this.wet.y, under) : under;
      this.wet.x = Math.min(1, this.wet.x + dt / 0.35);
    } else this.wet.x = Math.max(0, this.wet.x - dt / 95);
    if (world.country?.dusk && world.t < 1 && world.phase === 'road') this.wet.set(Math.max(this.wet.x, 0.9), 2);
    if (world.first?.part === 'yard' || world.phase === 'cornered') this.wet.x = 0;
    // It goes in a row at a time, while she has hold of it.
    const at_ = world.country?.town.visit;
    this.darn.value = h.craft.includes('darned') ? 1 : at_?.hero === h.id && at_.part === 'sat' ? clamp((at_.t - 3.2) / 9.5, 0, 0.96) : 0;
    this.idle = speed < 0.3 && h.state === 'move' ? this.idle + dt : 0;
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
    const seer = (pinned && eyesBy(world, pinned.witness)) ?? who;
    // Or whoever wants something off her. Some of them she has to look down for.
    let eyes: { x: number; y: number; z: number } | null = seer ? { x: seer.pos.x, y: seer.pos.y + ('high' in seer && seer.high ? seer.high : 1.5), z: seer.pos.z } : null;
    if (world.first || world.upland || world.country?.open || world.cost)
      for (const p of world.first?.souls ?? world.country?.souls ?? []) {
        if (p.act === 'gone' || p.act === 'sleep' || p.act === 'ride') continue;
        const big = p.key === 'grutch' && world.upland ? world.upland.grutch : null;
        if (big && big.k > 0.3) {
          // It is quite hard to look at anybody else.
          const d = Math.hypot(p.pos.x - at.x, p.pos.z - at.z) - 12 * big.k;
          if (d < best) [best, eyes] = [d, hisEyes(big.k)];
          continue;
        }
        const d = Math.hypot(p.pos.x - at.x, p.pos.z - at.z) - (p.busy > 0 || p.act === 'offer' ? 2.5 : 0);
        if (d >= best) continue;
        best = d;
        eyes = { x: p.pos.x, y: p.pos.y + (CHILDREN.has(p.key) ? 0.98 : 1.5) - (p.act === 'kneel' ? 0.6 : 0), z: p.pos.z };
      }
    let down = 0;
    if (eyes) {
      want = clamp(Math.atan2(Math.sin(yawTo(at, eyes) - yaw), Math.cos(yawTo(at, eyes) - yaw)), -1.1, 1.1);
      down = clamp(Math.atan2(at.y + 1.5 - eyes.y, Math.max(0.6, Math.hypot(eyes.x - at.x, eyes.z - at.z))), world.upland ? -0.55 : -0.3, 0.55);
    }
    // Or in somebody's front room, with nobody there but the one person.
    const hostess = world.cost?.company && h.state === 'sit' ? (world.country?.souls.find((s) => s.key === 'enid' && s.act !== 'gone') ?? null) : null;
    const log = hostess ? { x: hostess.pos.x, y: hostess.pos.y + 0.98, z: hostess.pos.z } : world.phase === 'fire' && h.state === 'sit' ? attention(world, h) : null;
    if ((world.phase === 'fire' || hostess) && h.state === 'sit') {
      eyes = log ?? { x: at.x + Math.sin(yaw) * 4, y: at.y + 0.5, z: at.z + Math.cos(yaw) * 4 };
      want = clamp(Math.atan2(Math.sin(yawTo(at, eyes) - yaw), Math.cos(yawTo(at, eyes) - yaw)), -1.15, 1.15);
      down = clamp(Math.atan2(at.y + 1.12 - eyes.y, Math.max(0.6, Math.hypot(eyes.x - at.x, eyes.z - at.z))), -0.55, 0.5);
    }
    this.look += (want * (1 - run * 0.55) - this.look) * Math.min(1, dt * 6);
    this.nod += (down * (1 - run) - this.nod) * Math.min(1, dt * 5);
    if (eyes) b.gaze.set(eyes.x, eyes.y, eyes.z);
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
      if (h.said.length > 0 && !cry) {
        this.bear(h, t, run, phase, breathe);
        return;
      }
      const lean = 0.05 + run * 0.17;
      q.hips(0, -0.012 - run * 0.012, 0, run * 0.06, 0);
      q.spine(lean + breathe, 0, 0);
      q.head(0.02 + run * 0.02, this.look, 0);
      const c = Math.cos(phase);
      const k = smooth(run * 1.4);
      q.handL(lerp(0.31, 0.26, k), lerp(0.61 + breathe * 0.4, 0.74 + 0.07 * c, k), lerp(0.07, 0.1 + 0.31 * c, k), 0.12);
      q.handR(lerp(-0.31, -0.26, k), lerp(0.61 + breathe * 0.4, 0.74 - 0.07 * c, k), lerp(0.05, 0.1 - 0.31 * c, k), 0.12);
    };

    b.hem = null;
    b.lap = 0;
    b.size = h.size;
    for (const m of this.meal) m.visible = false;
    if (world.first) stand();
    const before = this.atHome(world, h, t, run, phase, at, yaw);
    this.clapper(world, h, marl, dt);
    if (before) ({ carry, wide, gape, brow } = before);
    else switch (h.state) {
      case 'dangle': {
        // Somebody has her by the hood. There is nothing to be done with your legs.
        const sway = Math.sin(t * 1.9 + h.id) * 0.5 + Math.sin(t * 1.17) * 0.5;
        const new_ = 1 - ramp(s, 0, 1.4);
        const kick = new_ * Math.sin(t * 15);
        q.snap = 1.6;
        q.hips(0, -0.03, -0.05, 0.08 + 0.07 * sway, 0, 0.05 * sway);
        q.spine(0.1 + 0.04 * sway, 0, 0.03 * sway);
        q.head(0.24 - 0.5 * ramp(s, 1.2, 2.2), 0.1 * Math.sin(t * 0.7), 0.05 * sway);
        q.handL(0.41 + 0.05 * new_, 0.7 + 0.16 * new_ + 0.05 * kick, 0.1, 0.6);
        q.handR(-0.41 - 0.05 * new_, 0.7 + 0.16 * new_ - 0.05 * kick, 0.1, 0.6);
        q.shrug(0.9);
        q.feet(0.09, -0.02 + 0.05 * Math.max(0, kick), 0.05 + 0.05 * sway + 0.16 * kick, -0.08, 0.02 + 0.05 * Math.max(0, -kick), -0.03 + 0.07 * sway - 0.16 * kick);
        wide = 1.1;
        gape = 0.1 * new_ + 0.03;
        brow = 0.9;
        const it = world.cost?.it;
        const r = world.rival;
        // Whichever of its eyes is nearer.
        if (it && r) b.gaze.set(r.pos.x, r.pos.y + 1.53 * r.size, r.pos.z);
        break;
      }
      case 'held': {
        const c = world.country?.town;
        const being = c?.becoming;
        stand();
        if (world.cost) b.palms = null;
        const fair = this.hanging(world, h) ?? this.market(h, world, at, yaw, t) ?? this.nothing(world, at, yaw);
        if (fair) ({ wide, gape, brow } = fair);
        else if (c?.port.lift && c.port.by === h.id) {
          // It has been down since Tuesday. Somebody only had to get under it.
          const { up, t: pt } = c.port;
          const on = ramp(pt, 0.04, 0.3);
          const top = ramp(up, 0.72, 1);
          const shake = 0.014 * Math.sin(t * 34) * on * (1 - top) * Math.min(1, 0.4 + up * 2);
          q.snap = 2;
          q.hips(0.02, lerp(-0.26, 0, up) * on, 0.02, lerp(0.32, -0.04, up) * on);
          q.spine(lerp(0.55, -0.14, up) * on + shake, 0, 0.05);
          q.head(lerp(-0.5, -0.38, up) * on + shake, 0.12, 0.05);
          // The bottom rail of it, wherever that has got to; and from about there on it is mostly on her head.
          const high = Math.min(1.56, 0.69 + up * 0.92);
          q.handL(0.27, high + shake, lerp(0.46, 0.1, up), 0.5);
          q.handR(-0.31, high - shake, lerp(0.44, 0.08, up), 0.5);
          q.feet(0.19, 0, -0.12, -0.19, 0, 0.16);
          gape = 0.2 * on * (1 - top) + 0.12 * top;
          wide = top > 0.5 ? 0.9 : 0.1;
          brow = top > 0.5 ? 0.8 : -1;
        } else if (being && world.phase !== 'town') {
          // In at the gate. They have all stopped talking.
          const first = being.gate ? TURNING.first : TURNING.sudden;
          const last = first + (being.said.length - 1) * TURNING.each + TURNING.lag;
          if (speed < 0.4 && being.t > last + 1.72 && being.t < last + TURNING.asked + being.wait - 0.5) {
            // That is what they are calling her. She has never been called anything before, and stands up straight for it.
            this.proud(h, ramp(being.t, last + 1.72, last + 2.05), t);
            const f = forward(yaw);
            b.gaze.set(at.x + f.x * 7, at.y + 1.5, at.z + f.z * 7);
            wide = 0.45;
            brow = 0.25;
          } else if (speed < 0.4 && being.t < last + 1.72) {
            const u = being.t - first;
            const i = clamp(Math.floor(u / TURNING.each), 0, being.said.length - 1);
            const part = being.said[i]?.part ?? 'head';
            let seen = 0;
            if (u < 0) {
              q.head(0.04, 0.55 * Math.sin(being.t * 1.7), 0);
              b.gaze.set(at.x + Math.sin(yaw + 0.55 * Math.sin(being.t * 1.7)) * 8, at.y + 1.4, at.z + Math.cos(yaw + 0.55 * Math.sin(being.t * 1.7)) * 8);
            } else {
              const v = u - i * TURNING.each - TURNING.lag;
              this.hot = being.said.some((s, k) => k < i && (s.thing === 'hot' || s.thing === 'fire'));
              this.find(part, being.said[i]?.thing, v, t);
              // Her eyes get there before her head does.
              const f = forward(yaw);
              if (v < 0 || part === 'shadow') b.gaze.set(at.x + f.x * 9, at.y + (v < 0 ? 1.9 : 3.2), at.z + f.z * 9);
              else if (v < 1.7 && part === 'head') b.gaze.set(at.x + f.x * 0.8, at.y + 3, at.z + f.z * 0.8);
              else if (v < 1.7 && part === 'hands') b.gaze.set(at.x + f.x * 0.5, at.y + 1.25, at.z + f.z * 0.5);
              else if (v < 1.7 && part === 'feet') b.gaze.set(at.x + f.x * 0.6, at.y, at.z + f.z * 0.6);
              else if (part === 'back' && v > 1) {
                b.gaze.set(at.x + f.x * 8, at.y + 1.45, at.z + f.z * 8);
                seen = ramp(v, 1.04, 1.3) * (1 - ramp(v, 2, 2.4));
              }
            }
            wide = u < 0 ? 0.3 : 0.9 + 0.7 * seen;
            gape = u < 0 ? 0 : 0.16 + 0.1 * seen;
            brow = 0.7;
          } else brow = 0.5;
        } else if (c?.door.at === 'off') {
          // It has come away in her hands. She was only going to push it.
          const k = ramp(s, 0, 0.16);
          q.snap = 1.8;
          q.hips(0, -0.04, -0.06 * k, -0.06 * k);
          q.spine(-0.12 * k);
          q.head(0.02, 0.18 * Math.sin(s * 5), 0.08);
          q.handL(0.36, 0.92, 0.5, 0.3);
          q.handR(-0.36, 0.92, 0.5, 0.3);
          wide = 1;
          brow = 0.9;
        } else if (c?.door.at === 'shut') {
          // Hello?
          const k = ramp(s, 0.5, 0.8) * (1 - ramp(s, 1.7, 2.0));
          q.head(0.06 + 0.2 * ramp(s, 1.8, 2.1), 0, 0.12 * k);
          q.handR(lerp(-0.31, -0.3 - 0.08 * Math.sin(s * 14), k), lerp(0.61, 1.26, k), 0.24 * k, 0.8);
          brow = 0.6;
        } else if (c?.door.how === 'dance') {
          // Round, and round, and somebody's kitchen, and round.
          q.snap = 1.8;
          q.hips(0, 0.05 * Math.abs(Math.sin(t * 9)), 0, -0.04);
          q.spine(-0.06, 0, 0.1 * Math.sin(t * 9));
          q.handL(0.62, 1.2, 0.04, 0.8);
          q.handR(-0.3, 1.38, 0.05, 0.8);
          q.feet(0.1, 0.12 * Math.max(0, Math.sin(t * 9)), 0.1, -0.1, 0.12 * Math.max(0, -Math.sin(t * 9)), 0.1);
          wide = 1;
          gape = 0.2;
          brow = 0.9;
        } else if (c?.door.how === 'ghost') {
          q.hips(0, 0.05 + 0.02 * Math.sin(t * 2), 0, 0.08);
          q.handL(0.24, 0.98, 0.42, 0.9);
          q.handR(-0.24, 0.94, 0.42, 0.9);
          wide = 0.8;
          brow = 0.6;
        } else if (c?.door.at === 'done') {
          // In she goes, and it doesn't seem to be up to her.
          q.snap = 2;
          q.hips(0, -0.08, -0.06, -0.18);
          q.spine(-0.1, 0.1 * Math.sin(t * 13));
          q.handL(0.62, 1.05 + 0.12 * Math.sin(t * 14), 0.1, 0.8);
          q.handR(-0.62, 1.05 - 0.12 * Math.sin(t * 14), 0.1, 0.8);
          q.feet(0.12, 0.01, 0.24, -0.12, 0.05, 0.05);
          wide = 1;
          gape = 0.4;
          brow = 1;
        }
        break;
      }

      case 'bow': {
        // One foot back, one hand where there would be a hat, and all the way down. Eleven years, and nobody has ever seen it.
        const up = ramp(s, 0.05, 0.4);
        const down = ramp(s, 0.55, 1.15) * (1 - ramp(s, 2.3, 3.1));
        const done = ramp(s, 2.5, 3.2);
        q.snap = 1.6;
        q.hips(0, -0.1 * down, -0.14 * down, 0.46 * down - 0.05 * up * (1 - down));
        q.spine(0.72 * down - 0.13 * up * (1 - down) * (1 - done), 0, 0);
        q.head(0.3 * down - 0.12 * up * (1 - down) * (1 - done), 0, 0);
        q.handR(...keyed(s, [[0, -0.31, 0.61, 0.05], [0.36, -0.13, 1.3, 0.2], [0.8, -0.68, 1.04, 0.22], [1.2, -0.62, 0.86, -0.34], [2.3, -0.6, 0.86, -0.3], [3.1, -0.31, 0.61, 0.05]]), 0.6);
        q.handL(...keyed(s, [[0, 0.31, 0.61, 0.05], [0.5, 0.05, 0.82, 0.24], [1.2, 0.06, 0.6, 0.36], [2.3, 0.06, 0.6, 0.36], [3.1, 0.31, 0.61, 0.05]]), 0.3);
        q.feet(0.1, 0, 0.12 * up, -0.15, 0.02 * down, -0.36 * down);
        wide = 0.35;
        brow = 0.2;
        break;
      }

      case 'wedged': {
        // A hand on each side of the frame, both feet dug in, and none of it any use at all.
        const go = ramp(s, 0, 0.09) * (1 - ramp(s, 0.16, 0.5));
        const tremble = Math.sin(t * 31) * 0.012 * go;
        const drop = 1 - go;
        q.snap = 2.3;
        // Whatever it is that is stuck, the rest of her is on the end of it.
        const back = much(h, 'church') || much(h, 'wings') || much(h, 'arms') ? 1 : 0;
        q.hips(0.03 * Math.sin(t * 2.2) * drop, -0.1 - 0.05 * go, lerp(0.04, -0.2, go), lerp(0.1, -0.22, go), 0.1 * Math.sin(t * 2.7) * drop);
        q.spine(lerp(0.34, back ? 0.2 : 0.5, go) + tremble, 0.12 * Math.sin(t * 2.7) * drop, 0.05 * Math.sin(t * 3.1));
        q.head(lerp(0.1, back ? -0.2 : 0.3, go) + tremble, back ? 0.8 * Math.sin(t * 1.3) * drop : 0, 0.12 * Math.sin(t * 2.4) * drop);
        // One hand on the frame, and the other as far towards that bowl as it will go.
        const long = 0.62 + 0.09 * go + 0.03 * Math.sin(t * 5.3) * drop;
        q.handL(0.43, 0.96, 0.3, 0.7);
        q.handR(-0.24, 0.93 + 0.02 * Math.sin(t * 3.7) * drop, long, 0.3);
        q.feet(0.17, 0, lerp(0.02, 0.2, go), -0.16, 0.02 * go, lerp(-0.2, 0.12, go));
        if (much(h, 'bull')) {
          // Anybody with any sense would turn her head on one side, and she has. Now it is stuck by both corners.
          const wag = 0.07 * Math.sin(t * 2.6) * drop - 0.16 * go;
          q.hips(0.17 + 0.04 * Math.sin(t * 2.2) * drop, -0.2 + 0.05 * go, lerp(-0.1, -0.2, go), 0.42 + 0.1 * go, 0, 0.02);
          q.spine(0.46 + tremble, 0, 0.12 + wag * 0.4);
          q.head(-0.6 + tremble, 0.1 * Math.sin(t * 1.4) * drop, 0.76 + wag);
          q.handL(0.29, 1.0, 0.36, 0.8);
          q.handR(-0.2, 0.66 + 0.03 * go, long + 0.1, 0.4);
          q.feet(0.2, 0, lerp(-0.34, -0.2, go), -0.18, 0.05 * go, lerp(-0.5, -0.3, go));
        }
        wide = go > 0.4 ? 0 : 0.5;
        gape = 0.24 * go;
        brow = go > 0.4 ? -1 : 0.6;
        break;
      }

      case 'sit': {
        if (world.phase === 'fire' || hostess) {
          [wide, gape, brow] = this.bySomebodysFire(h, t);
          break;
        }
        // It is hot, and it isn't anybody's business.
        stand();
        const { rest } = b;
        const sh = b.made.frame.shoulder;
        const arm = (rest.upper + rest.fore) / 0.56;
        const seat = BENCH.high;
        const hip = (rest.joint[BONE.hips] as readonly [number, number, number])[1];
        const low = (seat + 0.105 - hip) / sh;
        b.hem = this.hem;
        b.lap = 1;
        b.seat = seat;
        q.snap = 1.4;
        // Down to the bowl, up again, and a bit of a think in between.
        const u = (t * 0.27) % 1;
        // Somebody has hold of her elbow, and there will be nothing to eat until she has finished with it.
        const visit = world.country?.town.visit;
        const mending = visit?.hero === h.id && visit.part !== 'waits' && (visit.part !== 'eat' || visit.t < TUCKS_IN) ? visit : null;
        const has = s > 1.1 && !mending;
        // There is a table, this time. It stays on that.
        this.table = visit?.hero === h.id && visit.part === 'eat';
        const up = has ? hump(u, 0.16, 0.52) : 0;
        const dip = has ? hump(u, 0.0, 0.2) : 0;
        q.hips(0, low, -0.02, -0.04);
        q.spine(0.16 + 0.1 * dip + 0.03 * Math.sin(t * 0.9), 0.06 * Math.sin(t * 0.5));
        q.head(0.12 + 0.22 * dip - 0.12 * up + this.nod * 0.4, this.look * (1 - dip) * 0.7, 0.05 * Math.sin(t * 0.7));
        const out = (rest.thigh * 0.98) / arm;
        const down = Math.max(rest.ankle, seat + 0.07 - rest.shin) / sh;
        q.feet(0.13, down, out + 0.02, -0.12, down, out - 0.07);
        q.handL(0.12, 0.76 + low, 0.36, 0.6);
        q.handR(lerp(-0.12, -0.05, Math.max(dip, up)), lerp(0.8 + low, 1.13 + low, up), lerp(0.36, 0.25, up), 0.4);
        gape = 0.25 * hump(u, 0.28, 0.42) * (has ? 1 : 0) + 0.06 * Math.max(0, Math.sin(t * 9)) * ramp(u, 0.45, 0.5) * (1 - ramp(u, 0.7, 0.8));
        brow = 0.15;
        if (this.table && has) {
          q.spine(0.17 + 0.09 * dip - 0.04 * up + 0.02 * Math.sin(t * 0.9), 0.05 * Math.sin(t * 0.5));
          q.handL(0.17, 0.6, 0.4, 0.7);
          q.handR(lerp(-0.1, -0.05, up), lerp(0.735, 1.13 + low, up), lerp(0.4, 0.25, up), 0.5);
        }
        if (much(h, 'hot')) {
          // It was hot enough already. She has it on her knees, and is keeping her hands well out of it.
          const w = 0.03 * Math.sin(t * 1.7);
          q.spine(0.1 + 0.03 * Math.sin(t * 0.9), 0.05 * Math.sin(t * 0.5));
          q.head(0.34 - 0.3 * ramp(u, 0.6, 0.7) * (1 - ramp(u, 0.9, 1)), this.look * 0.6 * ramp(u, 0.6, 0.7), 0.07);
          q.handL(0.5, 0.7 + low + w, 0.3, 0.4);
          q.handR(-0.5, 0.7 + low - w, 0.3, 0.4);
          gape = 0.12 * hump(u, 0.2, 0.5);
        }
        if (mending) {
          const back = mending.part === 'sat' ? (mending.done === null ? 0 : ramp(mending.t - mending.done, 0.15, 0.7)) : 1;
          const given = (mending.part === 'sat' ? ramp(mending.t, 1.5, 2.3) : 0) * (1 - back);
          // It is hers again. She has a look at it.
          const look = mending.part === 'sat' ? back : 1 - ramp(mending.t, 0.1, 0.7);
          // She only flinches when she remembers there is a needle in it.
          const ow = given * hump((t * 0.115) % 1, 0.3, 0.34);
          q.spine(0.1 + 0.02 * Math.sin(t * 0.9), 0.1 * given, -0.05 * given);
          q.shrug(0.5 * ow);
          q.head(lerp(lerp(0.12, 0.2, given), 0.3, look) + 0.02 * Math.sin(t * 0.7), lerp(this.look * 0.85, 0.62, look), 0.08 * given + 0.05 * Math.sin(t * 0.5) - 0.12 * look);
          q.handL(lerp(lerp(0.16, 0.34, given), 0.02, look), lerp(lerp(0.7, 0.76, given), 1.0, look) + low + 0.03 * ow, lerp(lerp(0.36, 0.3, given), 0.3, look), lerp(lerp(0.6, 1.1, given), 1.5, look));
          // And feels where it was.
          q.handR(lerp(-0.14, 0.2, look * ramp(t % 1.6, 0.2, 0.5) * (1 - ramp(t % 1.6, 1.1, 1.4))), lerp(0.67, 0.86, look) + low, lerp(0.36, 0.42, look), 0.5);
          gape = 0.07 * ow;
          wide = 0.2 + 0.5 * ow;
          brow = lerp(0.1, 0.5, ow);
        }
        this.meal.forEach((m, i) => (m.visible = has && (i > 0 || !this.table)));
        break;
      }

      case 'move':
        stand();
        if (h.id === RIVAL && world.fair?.part === 'aisle' && run < 0.2) {
          const fair = this.market(h, world, at, yaw, t);
          if (fair) ({ wide, gape, brow } = fair);
        }
        // It is over, and there is only one of him. Somebody lets go of what has been holding her up.
        this.spent += ((world.phase === 'word' && run < 0.08 && !cry && !h.tongue && h.said.length === 0 && world.phaseT > 0.2 ? 1 : 0) - this.spent) * (1 - Math.exp(-dt * 8));
        if (this.spent > 0.02) {
          const k = this.spent;
          const him = world.people.find((p) => p.state === 'beaten');
          // He has lifted a hand; so she has lifted this.
          const up = him && him.hold > 0 ? ramp(him.hold - world.phaseT, 2.6, 2.2) * ramp(him.hold - world.phaseT, 0, 0.25) : 0;
          const puff = Math.sin(t * 4.6) * (0.5 + 0.5 * Math.exp(-world.phaseT * 0.35));
          const low = 1 - up;
          q.snap = 1.25;
          q.hips(0, -0.035 * k * low, lerp(-0.1, 0.02, up) * k, 0.16 * k * low);
          q.spine(lerp(0.05, lerp(0.3, -0.12, up), k) + 0.045 * puff * k * low);
          q.head(lerp(0.02, lerp(-0.3, 0.04, up), k) + 0.02 * puff, this.look, 0.07 * k * low);
          q.shrug((0.22 + 0.2 * puff) * k * low);
          q.feet(0.16, 0, 0.1, -0.13, 0, -0.12);
          carry = 1;
          this.held = 0.6;
          q.gripL = lerp(0.03, 0.15, up);
          q.gripR = lerp(0.0, 0.02, up);
          // Both hands on the top of it and the iron in the stubble; or over her head.
          q.shaft(lerp(0, -0.12, up), lerp(0.725, 1.22, up), lerp(0.46, 0.05, up), lerp(0.02, -0.25, up), lerp(-1, 0.75, up), lerp(-0.1, -0.7, up), 'both');
          wide = lerp(-0.25, 0.3, up) * k;
          gape = (0.13 + 0.07 * puff) * k * low;
          brow = lerp(-0.3, 0.25, k * low);
          break;
        }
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
        } else if (cry === 'iron') {
          // She is carrying a gate. It isn't a run, it is a very long time falling over forwards.
          q.hips(0, -0.045 + 0.03 * Math.abs(Math.sin(phase)) * run, 0, 0.06 * run, 0.12 * Math.sin(phase) * run);
          q.spine(0.1 + run * 0.16, 0, 0.09 * Math.cos(phase) * run);
          q.head(-0.06, this.look);
          q.handL(0.42, 0.72, 0.06 + 0.16 * Math.cos(phase) * run, 1.1);
          q.handR(-0.42, 0.72, 0.06 - 0.16 * Math.cos(phase) * run, 1.1);
        } else if (cry === 'ghost') {
          q.hips(0, 0.035 + 0.02 * Math.sin(t * 1.7), 0, 0.12 * run);
          q.spine(0.06 + run * 0.14, 0, 0.04 * Math.sin(t * 1.1));
          q.head(-0.12, this.look, 0.12 * Math.sin(t * 0.9));
          q.handL(0.4, 0.92 + 0.05 * Math.sin(t * 1.9), 0.36 - 0.5 * run, 0.15);
          q.handR(-0.4, 0.92 - 0.05 * Math.sin(t * 1.9), 0.36 - 0.5 * run, 0.15);
        } else if (cry === 'water') {
          // It won't go through. She has her arms out in case it does.
          q.spine(0.02 + run * 0.1, 0, 0.05 * Math.sin(phase) * run);
          q.head(0.2 - 0.14 * run, this.look);
          q.handL(0.58, 0.86 + 0.06 * Math.sin(phase) * run, 0.04, 0.8);
          q.handR(-0.58, 0.86 - 0.06 * Math.sin(phase) * run, 0.04, 0.8);
        } else if (cry === 'twin') {
          q.hips(0, -0.02, 0, 0.02, 0, 0.09 * Math.sin(phase) * run);
          q.spine(0.02 + run * 0.06, 0, -0.1 * Math.sin(phase) * run);
          q.head(0.02, this.look, -0.1);
          q.handL(0.42, 0.74, 0.02 - 0.1 * run, 0.6);
          q.handR(-0.42, 0.74, 0.02 - 0.1 * run, 0.6);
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
        } else if (cry === 'iron') {
          // Up on one leg, both fists over her head; and down.
          const up = 1 - ramp(s, 0.2, 0.27);
          const low = ramp(s, 0.22, 0.29) * (1 - ramp(s, 0.5, 0.8));
          q.hips(0, 0.05 * up - 0.2 * low, 0, lerp(0.22, -0.12, up));
          q.spine(lerp(0.42 * low, -0.28, up));
          q.head(-0.16, 0);
          q.handL(0.3, lerp(0.42, 1.45, up), lerp(0.3, 0.04, up), 1.2);
          q.handR(-0.3, lerp(0.42, 1.45, up), lerp(0.3, 0.04, up), 1.2);
          q.feet(0.17, 0, -0.02, -0.17, 0.36 * up, 0.16);
        } else if (cry === 'ghost') {
          // It is only the noise she has always wanted to make.
          const out = ramp(s, 0.06, 0.2);
          q.hips(0, 0.02, 0.05 * out, lerp(-0.1, 0.2, out));
          q.spine(lerp(-0.25, 0.3, out));
          q.head(lerp(-0.3, -0.42, out), 0, 0.12 * Math.sin(s * 30));
          q.handL(lerp(0.3, 0.46, out), lerp(1.1, 1.32, out) + 0.02 * Math.sin(s * 34), lerp(0.1, 0.44, out), 0.15);
          q.handR(lerp(-0.3, -0.46, out), lerp(1.1, 1.32, out) - 0.02 * Math.sin(s * 34), lerp(0.1, 0.44, out), 0.15);
        } else if (cry === 'water') {
          // Down goes one foot, flat, as anybody does in a puddle.
          const up = 1 - ramp(s, 0.1, 0.17);
          const low = ramp(s, 0.12, 0.18) * (1 - ramp(s, 0.32, 0.5));
          q.hips(0, 0.03 * up - 0.1 * low, 0.02, 0.05);
          q.spine(0.08 + 0.1 * low);
          q.head(0.12, 0);
          q.handL(lerp(0.4, 0.62, low), lerp(0.7, 1.12, low), 0.02, 0.7);
          q.handR(lerp(-0.4, -0.62, low), lerp(0.7, 1.12, low), 0.02, 0.7);
          q.feet(0.09, 0, -0.04, -0.12, 0.3 * up, 0.16);
        } else if (cry === 'twin') {
          // All the way round, with somebody on the end of it.
          const a = lerp(-1.2, 1.5, ramp(s, 0.06, 0.32));
          q.hips(0, -0.07, 0.02, 0.05, a * 0.4);
          q.spine(0.14, a * 0.6);
          q.head(0, -a * 0.3);
          q.handL(0.56, 0.98, lerp(-0.1, 0.34, ramp(s, 0.06, 0.32)), 0.9);
          q.handR(-0.56, 0.98, lerp(0.34, -0.1, ramp(s, 0.06, 0.32)), 0.9);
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
        // She was leaning on it.
        q.hips(0.02, 0, lerp(-0.08, 0, k), lerp(0.14, 0, k), 0.1 * k);
        q.spine(lerp(0.26, -0.05, k));
        q.head(lerp(-0.26, 0.04, k) + 0.2 * hump(s, 0.45, 0.85), this.look, 0.09 * k);
        q.shrug(0.5 * hump(s, 0.1, 0.6));
        q.shaft(lerp(0, -0.2, k), lerp(0.725, 0.9, k), lerp(0.46, 0.18, k), lerp(0.02, -0.2, k), lerp(-1, 0.75, k), lerp(-0.1, -0.6, k), 'right');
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
    b.stride(dt, at, yaw, this.gone.x, this.gone.z);
    // Her feet fall when the simulation says they do.
    const flatGround = h.state === 'climb' || h.state === 'burst' ? at.y : null;
    const ground = (x: number, z: number): number => flatGround ?? (Math.abs(world.ground(x, z) - at.y) < 0.5 ? world.ground(x, z) : at.y);
    const still = h.freeze > 0;
    const planted = h.state === 'ring' || h.state === 'cast' || h.state === 'speak' || h.state === 'wedged' || h.state === 'sit';
    b.update(still ? 0.0001 : dt, at, yaw, still || planted ? 0 : this.gone.x, still || planted ? 0 : this.gone.z, ground, wind);
    this.serve(yaw);
    this.pours(h);
    this.slung(h);
    b.point(BONE.weapon, 0, 0.86, 0, this.tip);
    b.point(BONE.weapon, 0, 0.3, 0, this.neck);
  }

  /** The bowl goes in the hand that isn't doing anything, and the spoon in the one that is. */
  private serve(yaw: number): void {
    const [bowl, spoon] = this.meal;
    if (!spoon?.visible || !bowl) return;
    const b = this.body;
    const l = b.joint(BONE.handL, new THREE.Vector3());
    const r = b.joint(BONE.handR, new THREE.Vector3());
    const f = forward(yaw);
    const mouth = b.joint(BONE.jaw, new THREE.Vector3()).add(new THREE.Vector3(f.x * 0.17, 0, f.z * 0.17));
    if (this.table) {
      const to = new THREE.Vector3(BOWL.x, b.root.elements[13] as number + BOWL.up + 0.07, BOWL.z);
      const k = smooth(clamp((r.y - to.y - 0.12) / 0.2, 0, 1));
      const d = to.lerp(mouth, k).clone().sub(r).normalize();
      spoon.matrix.compose(to.addScaledVector(d, -0.3 * SPOON), new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), d), new THREE.Vector3(SPOON, SPOON, SPOON));
      spoon.matrixWorldNeedsUpdate = true;
      return;
    }
    if (l.distanceTo(r) > 0.75) {
      // Nobody is holding it. It is on her knees, with the spoon stood up in it.
      const k = b.joint(BONE.shinL, new THREE.Vector3()).add(b.joint(BONE.shinR, new THREE.Vector3())).multiplyScalar(0.5);
      bowl.matrix.makeRotationY(yaw).setPosition(k.x - f.x * 0.16, k.y + 0.135, k.z - f.z * 0.16);
      spoon.matrix.compose(new THREE.Vector3(k.x - f.x * 0.09, k.y + 0.25, k.z - f.z * 0.09), new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), new THREE.Vector3(-f.z * 0.3, -1, f.x * 0.3).normalize()), new THREE.Vector3(1, 1, 1));
      bowl.matrixWorldNeedsUpdate = spoon.matrixWorldNeedsUpdate = true;
      return;
    }
    // Between her two hands, on her knees, whichever of them is there.
    bowl.matrix.makeRotationY(yaw).setPosition(l.x + f.x * 0.09 - f.z * 0.1, l.y + 0.025, l.z + f.z * 0.09 + f.x * 0.1);
    const to = new THREE.Vector3(l.x + f.x * 0.12 - f.z * 0.1, l.y + 0.06, l.z + f.z * 0.12 + f.x * 0.1);
    // It points at whichever of the two it is nearer.
    const k = smooth(clamp((r.y - l.y - 0.08) / 0.34, 0, 1));
    const d = to.lerp(mouth, k).clone().sub(r).normalize();
    // It is the far end of it that has to get there. Her hand is wherever that leaves it.
    spoon.matrix.compose(to.addScaledVector(d, -0.3 * SPOON), new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), d), new THREE.Vector3(SPOON, SPOON, SPOON));
    bowl.matrixWorldNeedsUpdate = spoon.matrixWorldNeedsUpdate = true;
  }

  private readonly hem: number;

  /** Him, for as long as she is carrying him. */
  private parson: THREE.Mesh | null = null;
  private duck = 0;

  /** Something to be carried across her shoulders, one day. */
  yoke(goat: THREE.Mesh): void {
    this.parson = goat;
    goat.matrixAutoUpdate = false;
    goat.visible = false;
  }

  private slung(h: Hero): void {
    const g = this.parson;
    if (!g) return;
    const on = h.arms === 'goat' ? (h.state === 'lift' ? ramp(h.st, 0.34, 0.66) : 1) : 0;
    g.visible = on > 0;
    if (!g.visible) return;
    const { rest } = this.body;
    const c = rest.joint[BONE.chest] as readonly number[];
    // While there is anything else on top of her head he keeps his own well down.
    const k = this.duck;
    g.matrix.copy(this.body.boneMatrix(BONE.chest)).multiply(this.across.makeTranslation(-(c[0] as number), 1.375 - (c[1] as number) - 0.5 * (1 - on) - 0.1 * k, -(c[2] as number) - 0.1 * k + 0.3 * (1 - on)));
    g.matrixWorldNeedsUpdate = true;
  }
  private readonly across = new THREE.Matrix4();

  /** Which attitude to strike. Null for the awkward one. */
  aimFor: CryId | null = null;

}
