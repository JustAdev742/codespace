// The people off the road, acting. None of them is frightened of her. They have only heard.

import * as THREE from 'three';
import type { Held } from '../sculpt/held.ts';
import type { Puppet } from '../sculpt/jobs.ts';
import { BONE } from '../sculpt/rig.ts';
import type { AnyKey, Soul } from '../sim/souls.ts';
import type { World } from '../sim/types.ts';
import { clamp, lerp, smooth } from '../sim/vec.ts';
import { Face, HEAD, TURN, hemOf, hump, ramp, styleOf } from './act.ts';
import { Body, type Pose, type Style } from './body.ts';
import { HILL_MANNER } from './hillfolk.ts';
import { HOME_MANNER } from './homefolk.ts';
import { noise3 } from './noise.ts';

/** Everything a pose might want to know. */
export interface Now {
  q: Pose;
  t: number;
  /** Seconds spent at it. */
  s: number;
  /** Through a stride, in turns; and how fast. */
  phase: number;
  run: number;
  /** A wander between -1 and 1, one for each number, at so many a second. */
  n: (k: number, hz: number) => number;
  /** How far down they are for sitting, in shoulders. */
  low: number;
  sat: boolean;
  /** Talking. */
  loud: boolean;
}

export interface Manner {
  style: Partial<Style>;
  stoop: number;
  jig: number;
  brow: number;
  /** What is always in their hands, and with nothing better to do, how they hold it. */
  own: Held | null;
  rest: (a: Now) => void;
  /** Telling it, before the part that matters and after: `k` is how far they have got with it. */
  tell?: (a: Now, k: number) => void;
}

export const wag = (a: Now, hz: number): number => Math.sin(a.t * hz);
const frac = (x: number): number => x - Math.floor(x);

const MANNER: Record<AnyKey, Manner> = {
  ...HOME_MANNER,
  ...HILL_MANNER,
  mump: {
    style: { walk: 0.82, run: 1.8, lift: 0.6, sway: 1.9, bounce: 0.7 },
    stoop: 0.12,
    jig: 0.6,
    brow: 0.5,
    own: 'crook',
    rest: ({ q, low, t }) => {
      q.gripL = 0.13;
      q.shaft(-0.12, 0.86 + low + 0.006 * Math.sin(t), 0.44, 0.02, 1, -0.05, 'both');
    },
    tell: ({ q, low, t, n }, k) => {
      // It was right here. He had it a minute ago.
      q.shaft(-0.26, 0.86 + low, 0.4, 0.02, 1, -0.05, 'right');
      const scratch = Math.sin(t * 15) * 0.02 * (1 - k);
      q.handL(lerp(0.15, 0.46, k) + scratch, lerp(1.33, 0.92, k) + low + 0.05 * k * n(4, 1.6), lerp(0.04, 0.42, k), 1);
      q.head(-0.22 + 0.24 * k, 0.4 * (1 - k) + 0.2 * n(3, 0.7), 0.14);
    },
  },
  comfit: {
    style: { walk: 0.9, sway: 1.6, bounce: 1.2, wide: 1.1 },
    stoop: 0.02,
    jig: 1,
    brow: 0.45,
    own: null,
    rest: ({ q, low }) => {
      q.handL(0.27, 0.745 + low, 0.42, 0.45);
      q.handR(-0.27, 0.745 + low, 0.42, 0.45);
    },
    tell: ({ q, low, n }, k) => {
      // Hands to her heart; and then one of them out, to show you how good.
      q.handL(0.09, 0.92 + low, 0.37, 0.8);
      q.handR(lerp(-0.07, -0.44, k), lerp(0.94, 0.96, k) + low + 0.03 * n(3, 2), lerp(0.37, 0.44, k), 0.7);
      q.head(-0.05, 0.12 * n(4, 0.6), 0.24);
    },
  },
  tib: {
    style: { walk: 0.8, run: 1.7, bounce: 2.1, lift: 1.8, sway: 0.8 },
    stoop: 0.0,
    jig: 2,
    brow: 0.2,
    own: 'mothnet',
    rest: ({ q, low, t }) => {
      q.shaft(-0.26, 0.86 + low, 0.24, -0.16, 0.9, -0.36 + 0.03 * Math.sin(t * 2.3), 'right');
      q.handL(0.3, 0.62 + low, 0.04, 0.9);
    },
    tell: ({ q, low, t }, k) => {
      q.shaft(-0.4, 0.8 + low, 0.1, -0.2, 0.9, -0.3, 'right');
      // One hand for the horn that is hers.
      q.handL(lerp(0.36, 0.2, k), lerp(0.96, 1.42, k) + low, lerp(0.42, 0.1, k), 0.9);
      q.hips(0.02 * Math.sin(t * 9), 0.05 * Math.abs(Math.sin(t * 6)) - 0.02 + low, 0.02, 0.06, 0.16 * Math.sin(t * 3));
      q.head(-0.12, 0.2 * Math.sin(t * 3), 0.1);
    },
  },
  pell: {
    style: { walk: 0.86, run: 1.8, bounce: 1.9, lift: 1.9, sway: 0.9, wide: 1.14 },
    stoop: -0.02,
    jig: 1.8,
    brow: 0.3,
    own: null,
    rest: ({ q, low, t, sat, n }) => {
      if (sat) {
        // On her hands, because otherwise they get away from her.
        q.handL(0.24, 0.42 + low * 0.2, 0.12 + 0.02 * n(3, 1.1), 0.9);
        q.handR(-0.24, 0.42 + low * 0.2, 0.12 + 0.02 * n(5, 0.9), 0.9);
      } else {
        // One of them has got hold of the tail, so that it won't drag.
        q.handR(-0.2, 0.62 + low + 0.015 * Math.sin(t * 2.6), -0.2, 0.8);
        q.handL(0.3, 0.66 + low, 0.1 + 0.03 * n(2, 1.3), 0.7);
      }
    },
    tell: ({ q, low, t, n }, k) => {
      // She does all the parts, and there is never enough room for them.
      const flap = Math.sin(t * 5.2);
      q.handL(lerp(0.26, 0.7, k), lerp(0.92, 1.28, k) + low + (0.05 + 0.08 * k) * flap, lerp(0.4, 0.24, k), 0.95);
      q.handR(lerp(-0.26, -0.7, k), lerp(0.96, 1.28, k) + low + (0.05 + 0.08 * k) * Math.sin(t * 5.2 - 0.7), lerp(0.4, 0.24, k), 0.95);
      q.spine(0.04 - 0.1 * k, 0.12 * n(4, 0.8), 0.06 * Math.sin(t * 2.1));
      q.head(-0.1 - 0.08 * k, 0.24 * n(6, 0.7), 0.12 * Math.sin(t * 1.9));
    },
  },
  odo: {
    style: { walk: 0.66, run: 1.4, bounce: 1.9, lift: 1.6, sway: 1.7 },
    stoop: 0.0,
    jig: 1.5,
    brow: 0.55,
    own: 'mothjar',
    rest: ({ q, low, t }) => {
      const y = 0.72 + low + 0.012 * Math.sin(t * 1.3);
      q.shaft(0, y, 0.44, 0, 1, 0.02, 'none');
      q.handL(0.15, y - 0.05, 0.38, 0.8);
      q.handR(-0.15, y - 0.05, 0.38, 0.8);
    },
  },
  sculley: {
    style: { walk: 1.12, bounce: 1, lift: 0.8, wide: 0.9 },
    stoop: 0.08,
    jig: 0.7,
    brow: 0.4,
    own: 'oar',
    rest: ({ q, sat, t }) => {
      if (sat) {
        // Across his knees, with the blade to the outside.
        q.shaft(0.1, 0.5, 0.34, 0.99, 0.1, -0.12, 'none');
        q.handL(0.2, 0.53, 0.38, 0.4);
        q.handR(-0.2, 0.5, 0.38, 0.4);
      } else {
        q.shaft(-0.38, 0.86, 0.16, 0.03, 1, 0.02 * Math.sin(t * 0.8), 'right');
        q.handL(0.29, 0.62, 0.06, 0.2);
      }
    },
  },
  marrow: {
    style: { walk: 1.2, run: 2.2, sway: 2.2, wide: 1.4, bounce: 1.3 },
    stoop: 0.04,
    jig: 0.6,
    brow: 0.1,
    own: 'mug',
    rest: ({ q, low, t }) => {
      // A drink every so often. It is thirsty work, sitting.
      const sip = hump((t * 0.115) % 1, 0.1, 0.32);
      q.shaft(lerp(-0.26, -0.05, sip), lerp(0.72, 1.12, sip) + low, lerp(0.36, 0.24, sip), 0, 1, -0.32 * sip, 'right', 0);
      q.handL(0.3, 0.64 + low, 0.3, 0.9);
      if (sip > 0.3) q.head(-0.3 * sip, 0);
    },
    tell: ({ q, low, t, s }, k) => {
      // About so big. No. Bigger.
      const w = lerp(0.2 + 0.1 * smooth(s * 0.8), 0.62, k);
      const up = lerp(0.94, 1.24, k) + 0.02 * Math.sin(t * 5);
      q.shaft(-w, up + low, 0.4 - 0.12 * k, 0, 1, 0, 'right');
      q.handL(w, up + low, 0.4 - 0.12 * k, 0.8);
      q.spine(-0.12 * k + 0.05);
      q.head(-0.12 * k, 0.1 * Math.sin(t * 1.7), 0.05);
    },
  },
  crake: {
    style: { walk: 0.95, sway: 0.4, bounce: 0.4, lift: 0.6, wide: 0.8 },
    stoop: 0.06,
    jig: 0.35,
    brow: -0.75,
    own: null,
    rest: ({ q, low }) => {
      q.handL(0.14, 0.725 + low, 0.31, 0.45);
      q.handR(-0.12, 0.695 + low, 0.345, 0.45);
    },
    tell: ({ q, low, t, n }, k) => {
      // Behind her hand, where everybody can see her doing it.
      q.spine(0.24, -0.16, -0.08);
      q.handL(0.2, 1.05 + low, 0.25, 0.7);
      q.handR(lerp(-0.1, -0.24, k), lerp(0.74, 0.94, k) + low + 0.03 * Math.sin(t * 8) * k, lerp(0.34, 0.6, k), 0.3);
      q.head(0.02, 0.24 + 0.2 * n(3, 0.6), 0.12);
    },
  },
  tunnock: {
    style: { walk: 1, sway: 1.8, wide: 1.25, bounce: 1.1 },
    stoop: 0.0,
    jig: 0.9,
    brow: 0.3,
    own: 'tankard',
    rest: ({ q, low, t }) => {
      q.shaft(-0.3, 0.76 + low, 0.32, 0, 1, 0, 'right');
      // Wiping his hand on somebody else's apron.
      q.handL(0.17 + 0.05 * Math.sin(t * 2.6), 0.62 + low + 0.03 * Math.cos(t * 2.6), 0.4, 0.7);
    },
    tell: ({ q, low, t }, k) => {
      // This, and this: and there you are.
      const w = lerp(0.42, 0.08, k);
      q.shaft(-w, lerp(0.86, 0.96, k) + low, 0.46, 0, 1, 0, 'right');
      q.handL(w, lerp(0.9, 0.92, k) + low + 0.02 * Math.sin(t * 6), 0.46, 0.7);
      q.spine(-0.06);
      q.head(-0.06, 0.3 * Math.sin(t * 1.4), 0.08);
    },
  },
  lovage: {
    style: { walk: 0.84, sway: 1.7, bounce: 1.1, wide: 1.1 },
    stoop: 0.05,
    jig: 0.7,
    brow: 0.4,
    own: 'spoon',
    rest: ({ q, low, t }) => {
      q.shaft(-0.22, 0.76 + low, 0.36, 0.3, 0.9, 0.24 + 0.04 * Math.sin(t * 1.1), 'right');
      q.handL(0.29, 0.64 + low, 0.06, 1);
    },
  },
  wick: {
    style: { walk: 0.56, run: 1.2, bounce: 1.8, lift: 1.5, sway: 1.5 },
    stoop: 0.0,
    jig: 1.3,
    brow: 0.75,
    own: null,
    rest: ({ q, low, t }) => {
      // Holding on to herself with one hand, and thinking with the other.
      q.handL(0.09, 0.68 + low, 0.26, 0.6);
      q.handR(-0.05, 1.09 + low + 0.006 * Math.sin(t * 2), 0.31, 0.7);
    },
  },
  bannock: {
    style: { walk: 1.0, sway: 2, wide: 1.25, bounce: 1.2 },
    stoop: 0.02,
    jig: 0.8,
    brow: -0.1,
    own: 'pin',
    rest: ({ q, low, t }) => {
      // Patting it into the other hand, the way you do with a rolling pin and no dough.
      const pat = Math.max(0, Math.sin(t * 2.4)) ** 4;
      q.shaft(-0.24, 0.72 + low, 0.32, 0.78, 0.24 + 0.4 * pat, 0.34, 'right');
      q.handL(0.17, 0.74 + low, 0.42, 0.6);
    },
  },
  clout: {
    style: { walk: 1.14, wide: 1.2, bounce: 0.9 },
    stoop: 0.0,
    jig: 0.45,
    brow: -0.4,
    own: 'hammer',
    rest: ({ q, low, t }) => {
      q.shaft(-0.24, 0.84 + low, 0.26, -0.24, 0.72, -0.56 + 0.02 * Math.sin(t), 'right');
      q.handL(0.33, 0.66 + low, 0.03, 1.1);
    },
  },
  peg: {
    style: { walk: 1, bounce: 1, sway: 1.4 },
    stoop: 0.03,
    jig: 0.9,
    brow: 0.0,
    own: null,
    rest: ({ q, low }) => {
      q.handL(0.31, 0.655 + low, 0.02, 1.15);
      q.handR(-0.31, 0.655 + low, 0.02, 1.15);
      q.spine(0.02, 0, 0.05);
    },
  },
  reeve: {
    style: { walk: 1.05, bounce: 0.5, sway: 0.5, wide: 0.9, lift: 0.7 },
    stoop: -0.04,
    jig: 0.25,
    brow: 0.1,
    own: 'scroll',
    rest: ({ q, low, t }) => {
      // Upright against his shoulder, where everybody can see that he has got one.
      q.shaft(0.33, 0.9 + low, 0.27, 0.97, 0.14, 0.1, 'none', Math.PI / 2);
      q.handL(0.33, 0.76 + low, 0.3, 0.3);
      q.handR(-0.07, 0.94 + low + 0.006 * Math.sin(t), 0.33, 0.6);
    },
    tell: ({ q, low }, k) => {
      q.shaft(0, 0.84 + low, 0.46, 0, 0.94, 0.3, 'none');
      q.handL(0.22, 0.84 + low, 0.42, 0.7);
      q.handR(lerp(-0.22, -0.1, k), 0.84 + low, 0.42, 0.7);
      q.head(0.34 * (1 - k), 0);
    },
  },
  sallow: {
    style: { walk: 0.6, run: 1.2, lift: 0.5, sway: 2, bounce: 0.6 },
    stoop: 0.04,
    jig: 0.5,
    brow: 0.3,
    own: 'stick',
    rest: ({ q, low, t }) => {
      q.shaft(-0.18, 0.8 + low * 0.5, 0.46, 0.0, 1, 0.02, 'right');
      q.handL(-0.02 + 0.01 * Math.sin(t * 7), 0.79 + low * 0.5, 0.44, 0.7);
    },
  },
};

const NONE: Pick<Manner, 'own'> = { own: null };

export class SoulActor {
  readonly body: Body;
  readonly face: Face;
  readonly key: AnyKey;
  /** What they are holding, and which it is. */
  readonly thing: THREE.Mesh;
  private kind: Held | null = null;
  private readonly things: Partial<Record<Held, THREE.BufferGeometry>>;
  private readonly me: Manner;
  private readonly seed: number;
  /** How far they have got with telling it, so that it doesn't jump. */
  private told = 0;
  /** Where they were looking when they stopped. */
  private stopped: readonly [number, number, number] | null = null;
  /** They have been put somewhere else since anybody looked. */
  private readonly before = new THREE.Vector3();
  /** Near enough to be there at all. */
  here = false;
  /** Something they do only here, instead of what they do everywhere. */
  habit: ((a: Now) => void) | null = null;

  constructor(made: Puppet, mat: THREE.Material, hard: THREE.Material, key: AnyKey, things: Partial<Record<Held, THREE.BufferGeometry>>, layer: number, like: { body: Body } | null = null) {
    this.key = key;
    this.me = MANNER[key];
    this.seed = [...key].reduce((a, c) => a * 1.7 + c.charCodeAt(0), 3) % 97;
    this.body = new Body(made, mat, styleOf(this.me.style), layer, like?.body);
    this.face = new Face(this.seed, 0.44);
    this.body.hem = hemOf(made);
    this.things = things;
    this.thing = new THREE.Mesh(undefined, hard);
    this.thing.matrixAutoUpdate = false;
    this.thing.receiveShadow = true;
    this.thing.visible = false;
  }

  /** Somebody is on her way round with the jug. */
  private dry = false;

  /** What they have got, given what they are doing. */
  private inHand(s: Soul): Held | null {
    if (this.dry) return this.me.own === 'tankard' ? 'tankard' : 'mug';
    if (s.has) return s.has;
    if (s.act === 'mend') return 'bodkin';
    if (s.act === 'pause') return this.kind;
    if (s.act === 'toast') return this.key === 'batch' || this.key === 'thole' ? 'tankard' : 'mug';
    if (s.act === 'haul' || s.act === 'swim' || s.act === 'tie' || s.act === 'lost') return null;
    // Nobody walks across a green with their skipping rope out, or their knitting.
    if (s.act === 'walk' && (this.key === 'teasel' || this.key === 'orrice')) return null;
    // He can't hear any of it.
    if (this.key === 'sallow' && (s.act === 'gape' || s.act === 'listen')) return 'horn';
    return (s.act === 'kneel' || s.act === 'cheer' ? NONE : this.me).own;
  }

  /** Something that isn't theirs, or that they have brought: how it is carried, and how far out it is being held. */
  private carry(a: Now, kind: Held, out: number): void {
    const { q, low, t } = a;
    const jog = 0.02 * Math.sin(a.phase * 2) * a.run;
    switch (kind) {
      case 'candle': {
        // Up on her toes, with both hands round it, as near as she can get it.
        const y = lerp(0.82, 1.34, out) + low;
        q.gripL = -0.045;
        q.gripR = 0.0;
        q.shaft(0, y + jog, lerp(0.34, 0.5, out), 0, 1, 0.06, 'right');
        q.handL(0.05, y - 0.05 + jog, lerp(0.34, 0.5, out), 0.5);
        break;
      }
      case 'bucket': {
        // Back, and then all of it.
        const throwing = out > 0.5 ? ramp(a.s, 0.0, 0.2) : 0;
        q.shaft(-0.3, 0.53 + low + 0.3 * throwing + jog, lerp(0.06, 0.6, throwing), 0, 1, 0.3 * throwing, 'right');
        q.handL(lerp(0.4, -0.05, throwing), lerp(0.76, 0.66, throwing) + low, lerp(0.05, 0.55, throwing), 0.6);
        break;
      }
      case 'bowl':
        q.shaft(0, 0.76 + low + jog * 0.4, lerp(0.36, 0.52, out), 0, 1, 0, 'none');
        q.handL(0.13, 0.74 + low + jog * 0.4, lerp(0.42, 0.58, out), 0.6);
        q.handR(-0.13, 0.74 + low + jog * 0.4, lerp(0.42, 0.58, out), 0.6);
        break;
      case 'loaf': {
        // Under one arm, and then the end of it is gone.
        const bite = hump((t * 0.31 + this.seed * 0.1) % 1, 0.1, 0.45) * (1 - out);
        q.shaft(lerp(-0.1, -0.02, bite), lerp(0.75, 1.04, bite) + low, lerp(0.38, 0.32, bite) + 0.2 * out, 0.14, 1, 0, 'none');
        q.handL(0.13, lerp(0.75, 1.04, bite) + low, lerp(0.4, 0.34, bite) + 0.2 * out, 0.7);
        q.handR(-0.27, lerp(0.75, 1.04, bite) + low, lerp(0.4, 0.34, bite) + 0.2 * out, 0.7);
        break;
      }
      case 'baby':
        q.shaft(0.02, 0.84 + low + 0.04 * out, lerp(0.22, 0.44, out), 0, 1, 0, 'none');
        q.handL(0.15, 0.83 + low + 0.04 * out, lerp(0.36, 0.58, out), 0.5);
        q.handR(-0.17, 0.8 + low + 0.04 * out, lerp(0.38, 0.6, out), 0.5);
        break;
      case 'scissors':
        // Open, with the points up, where she can see them; and the end of it in the other hand.
        q.gripR = 0.0;
        q.shaft(lerp(-0.2, -0.16, out), lerp(0.74, 0.96, out) + low, lerp(0.32, 0.44, out), 0.24, 0.95, 0.12, 'right');
        q.handL(lerp(0.2, 0.17, out), lerp(0.74, 0.9, out) + low, lerp(0.34, 0.42, out), 0.5);
        break;
      default:
        // At arm's length, in one hand.
        q.shaft(-0.12, lerp(0.76, 1.0, out) + low + jog, lerp(0.36, 0.66, out), 0.05, 1, 0.1, 'right');
        q.handL(0.24, 0.72 + low, 0.26, 0.6);
    }
  }

  update(world: World, s: Soul, at: { x: number; y: number; z: number }, yaw: number, dt: number, wind: THREE.Vector3): void {
    const b = this.body;
    const q = b.pose;
    const me = this.me;
    const rest = b.rest;
    const sh = b.made.frame.shoulder;
    const arm = (rest.upper + rest.fore) / 0.56;
    const t = world.t;
    if (Math.hypot(at.x - this.before.x, at.z - this.before.z) > 1.6) {
      b.reset();
      this.told = 0;
    }
    this.before.set(at.x, at.y, at.z);
    const since = Math.max(s.st, 0);
    const round = world.country?.camp?.fire;
    this.dry = round?.stage === 'answer' && round.pour === s.id;
    if (s.act === 'pause') {
      // As if they had just remembered something. Whatever their hands were doing, that is as far as they have got with it.
      const [pitch, turn, tip] = (this.stopped ??= q.looking());
      const k = ramp(since, 0.15, 2.1);
      const off = this.seed % 2 > 1 ? 1 : -1;
      q.head(lerp(pitch, -0.09, k), lerp(turn, turn * 0.4 + 0.16 * off, k), lerp(tip, 0.07 * off, k));
      b.gaze.set(at.x + Math.sin(yaw + 0.4 * off) * 40, at.y + 6, at.z + Math.cos(yaw + 0.4 * off) * 40);
      this.face.still(q, dt, 0.78, 0.075, 0.95);
      b.stride(dt, at, yaw, 0, 0);
      b.update(dt, at, yaw, 0, 0, world.ground, wind);
      this.thing.matrix.copy(b.boneMatrix(BONE.weapon));
      this.thing.matrixWorldNeedsUpdate = true;
      return;
    }
    this.stopped = null;
    // Everybody is the size they are, but for one of them, who is somebody else's business.
    b.size = s.key === 'grutch' ? 1 : (s.size ?? 1);
    if (s.key === 'bede' && world.upland && !world.upland.hem.bede.woke) this.face.sleep();

    const speed = Math.hypot(s.vel.x, s.vel.z);
    const run = clamp(speed / 2.4, 0, 1);
    const phase = b.phase * TURN;
    const child = sh < 0.9;
    const jig = me.jig;
    const n = (k: number, hz: number): number => noise3(t * hz + this.seed, k * 7.1, this.seed * 0.7);

    // What they are looking at, and how high up it is.
    let lookYaw = 0;
    let lookPitch = 0.02;
    const eye = at.y + sh + 0.24;
    if (s.eyes) {
      const feet = Math.abs(s.eyes.y - at.y) < 0.55;
      const dx = s.eyes.x - at.x;
      const dz = s.eyes.z - at.z;
      const d = Math.hypot(dx, dz);
      const y = s.eyes.y + (feet ? HEAD - 0.05 : 0);
      lookYaw = clamp(Math.atan2(Math.sin(Math.atan2(dx, dz) - yaw), Math.cos(Math.atan2(dx, dz) - yaw)), -1.25, 1.25);
      lookPitch = clamp(-Math.atan2(y - eye, Math.max(0.5, d)), -0.85, 0.6);
      b.gaze.set(s.eyes.x, y, s.eyes.z);
    } else b.gaze.set(at.x + Math.sin(yaw + 0.3 * n(12, 0.2)) * 7, eye - 0.35, at.z + Math.cos(yaw + 0.3 * n(12, 0.2)) * 7);

    q.snap = 1;
    q.tuck = 0;
    q.planted();
    q.tumble(0);
    q.carry(1);
    q.shrug(0);
    q.gripL = 0.3;
    q.gripR = 0;
    q.points = 0;
    q.open = 0;
    let wide = 0.1;
    let gape = 0;
    let brow = me.brow;

    const seat = s.act !== 'walk' ? s.post.seat : 0;
    const sleeping = s.act === 'sleep';
    // Children who have nothing to sit on sit on the ground, when they have gone off.
    const onGround = sleeping && seat === 0 && child;
    // Some things there is no standing up to.
    const falls = s.act === 'laugh' ? smooth((s.st - 1.25) / 0.6) : 0;
    const sat = (seat > 0 && ['sit', 'sleep', 'tell', 'listen', 'gape'].includes(s.act)) || onGround;
    const hip = (rest.joint[BONE.hips] as readonly [number, number, number])[1];
    const drop = sat || falls > 0 ? ((Math.max(seat, 0.02) + 0.085 * (sh / 1.3) + 0.02 - hip) / sh) * (sat ? 1 : falls) : 0;
    const a: Now = { q, t, s: since, phase, run, n, low: drop, sat, loud: this.face.talking };

    const stand = (): void => {
      q.hips(n(1, 0.4) * 0.05 * jig, drop - 0.01, sat ? -0.02 : 0, sat ? -0.05 : 0.02, n(2, 0.35) * 0.09 * jig);
      q.spine(me.stoop + run * 0.08 + n(3, 0.7) * 0.03 * jig + (sat ? 0.1 : 0), n(4, 0.5) * 0.07 * jig, n(5, 0.45) * 0.04 * jig);
      q.head(lookPitch, lookYaw, n(6, 0.4) * 0.1 * jig);
      if (sat) {
        const out = Math.min(rest.thigh * 0.98, rest.thigh) / arm;
        const down = onGround ? 0.055 : Math.max(rest.ankle, seat + 0.07 - rest.shin) / sh;
        const w = 0.13 + 0.03 * jig;
        // Feet that don't reach the ground swing.
        const swing = !onGround && seat + 0.07 - rest.shin > rest.ankle + 0.02 ? 0.06 : 0;
        const kick = Math.sin(t * 3.1 + this.seed) * swing;
        if (onGround) q.feet(0.12, down, out * 0.78, -0.1, down, out * 0.7);
        else q.feet(w, down, out + 0.02 + kick, -w, down, out - 0.06 - kick);
      }
    };
    stand();
    // A jacket that stops at the waist has no lap to lie in, and would only stand out in front of her like a tray.
    b.lap = sat && this.key !== 'pell' ? 1 : falls;
    // She has gone down without looking, all in a heap, and is sitting on most of it.
    const heap = this.key === 'wherry' && ((sat && seat < 0.1) || falls > 0);
    b.gathered = heap ? 0.34 : 1;
    b.seat = sat || falls > 0.6 ? Math.max(seat, 0.02) : 0;
    b.bench = this.key === 'lovage';

    const kind = this.inHand(s);
    /** Whatever is in their hands, held as they hold it. */
    const hands = (out = 0): void => {
      if (s.has) this.carry(a, s.has, out);
      else if (kind === 'horn') {
        q.gripR = 0;
        q.shaft(-0.19, 1.19 + drop, 0.06, -0.34, 0.5, 0.75, 'right');
        q.handL(0.26, 0.66 + drop, 0.3, 0.5);
      } else (this.habit ?? me.rest)(a);
    };
    const swing = (): void => {
      const c = Math.cos(phase);
      q.handL(0.27, 0.66 + 0.04 * c, 0.05 + 0.24 * c, 0.2);
      if (!kind) q.handR(-0.27, 0.66 - 0.04 * c, 0.05 - 0.24 * c, 0.2);
    };

    // Up a ladder, and reaching for one that is a bit further.
    const up = this.key === 'pomfrey' && s.act === 'stand' && (s.post.up ?? 0) > 1;

    switch (s.act) {
      case 'stand':
      case 'sit':
        if (heap && sat) {
          // There is nothing left in her at all. One arm goes over a knee, and the other one sees to her eyes, and then it can lie down as well.
          const out = rest.thigh / arm;
          const down = rest.ankle / sh;
          const knee = (0.05 + Math.sqrt(Math.max(0.01, rest.thigh ** 2 - (rest.thigh * 0.53) ** 2))) / sh;
          const wipes = 1 - ramp(s.st, 1.2, 1.75);
          const still = ramp(s.st, 0, 0.8);
          const dab = 0.012 * Math.sin(s.st * 9) * wipes;
          const puff = 0.5 + 0.5 * Math.sin(t * 2.4);
          q.hips(0, drop - 0.01, -0.05, -0.12);
          q.spine(lerp(0.34, 0.24, still) + 0.03 * puff, 0.06, 0.05);
          q.head(lookPitch - 0.06 + 0.1 * wipes, lookYaw * lerp(0.7, 1, still), lerp(0.16, 0.09, still));
          q.feet(0.17, down, out * 1.12, -0.16, down, out * 0.92);
          q.shrug(0.16 * puff);
          q.handL(0.205, knee + 0.03, out * 0.64, 0.62);
          q.handR(lerp(-0.19, -0.1, wipes) + dab, lerp(knee + 0.035, 0.965 + drop, wipes) + dab * 0.4, lerp(out * 0.54, 0.31, wipes), lerp(0.6, 0.12, wipes));
          brow = lerp(1.0, 0.55, still);
          wide = 0.35;
          break;
        }
        hands();
        if (up) {
          const k = hump((t * 0.23) % 1, 0.1, 0.75);
          q.spine(-0.05, 0.12 * k, -0.08 * k);
          q.handL(0.22, 1.02, 0.42, 0.5);
          q.handR(lerp(-0.25, -0.34, k), lerp(0.95, 1.52, k), lerp(0.42, 0.3, k), 0.4);
          if (!a.loud) q.head(lerp(0.1, -0.5, k), -0.35 * k, 0);
          break;
        }
        // A hand to help it along.
        if (a.loud && !s.has) {
          const g = 0.5 + 0.5 * Math.sin(t * 5.2 + this.seed);
          q.handL(0.3 + 0.06 * g, 0.86 + drop + 0.08 * g, 0.36, 0.5);
        }
        break;
      case 'walk':
        if (s.has) hands();
        else {
          me.rest({ ...a, sat: false });
          if (this.key !== 'comfit' && this.key !== 'odo' && this.key !== 'reeve') swing();
        }
        q.head(lookPitch * 0.7, lookYaw * 0.7);
        break;
      case 'laugh': {
        // Bent double with it; and then there isn't anything to be bent double on.
        const on = ramp(s.st, 0.1, 0.5);
        const shake = 0.5 + 0.5 * Math.sin(t * 21);
        const wave_ = 0.5 + 0.5 * Math.sin(s.st * 2.3 - 0.9);
        const y = drop;
        q.snap = 1.7;
        q.hips(0, y - 0.05 * on * (1 - falls), -0.05 * on, lerp(0.3 * on, -0.06, falls));
        q.spine(lerp(0.62, 0.16 + 0.24 * wave_, falls) * on + 0.07 * shake * on, 0.1 * Math.sin(t * 2.6), 0.07 * Math.sin(t * 3.1));
        // Down at her knees, and then back at the sky, and then down again.
        q.head(lerp(0.26, lerp(-0.72, 0.3, wave_), falls) * on + 0.1 * shake * on, lookYaw * 0.35, 0.14 * Math.sin(t * 1.9));
        q.shrug((0.3 + 0.45 * shake) * on);
        if (falls > 0.02) {
          const out = rest.thigh / arm;
          const down = rest.ankle / sh;
          q.feet(0.13, down, lerp(0.02, out * 1.1, falls), -0.12, down, lerp(-0.02, out * 0.9, falls));
        }
        // One of them on whatever it is that hurts, and one of them trying to make it stop.
        q.handL(lerp(0.17, 0.05, falls), lerp(0.55, 0.86, falls) + y * falls, lerp(0.24, 0.24, falls), 0.7);
        q.handR(lerp(-0.17, -0.12, falls), lerp(0.52, 0.8 + 0.3 * (1 - wave_), falls) + y * falls, lerp(0.24, 0.3, falls), 0.7);
        this.face.sleep();
        gape = on * (0.42 + 0.3 * shake);
        wide = 0;
        brow = 1.3 * on;
        break;
      }
      case 'sleep': {
        // Still sitting up with it. The light went out some time ago, and so did they.
        const breath = Math.sin(t * 1.25 + this.seed);
        const nod = hump((t * 0.09 + this.seed * 0.13) % 1, 0.86, 1);
        hands();
        if (onGround) {
          q.spine(0.52 + 0.03 * breath, 0, 0.06);
          q.head(0.72, 0.3, 0.3);
          q.shaft(-0.46, 0.05 * sh, 0.2, -0.3, 0.05, 1, 'none');
          q.handL(0.1, 0.36, 0.34, 0.6);
          q.handR(-0.1, 0.34, 0.36, 0.6);
        } else {
          q.spine(me.stoop + 0.2 + 0.035 * breath, 0, 0.05);
          q.head(0.62 - 0.4 * nod + 0.03 * breath, 0.18, 0.2);
        }
        this.face.sleep();
        gape = 0.13 + 0.07 * breath;
        brow = 0.2;
        break;
      }
      case 'tell': {
        const sp = world.country?.speech;
        const fire = world.country?.camp?.fire;
        // The good bit. Round a fire it is somebody else who decides what that is.
        const on = fire ? (fire.stage === 'change' && fire.spun ? 1 : fire.stage === 'open' ? 0.25 : 0) : sp !== null && sp !== undefined && sp.changed ? 1 : 0;
        this.told += (on - this.told) * (1 - Math.exp(-dt * 6));
        hands();
        (me.tell ?? me.rest)(a, this.told);
        wide = 0.35 + 0.3 * this.told;
        brow = me.brow + 0.5 * this.told;
        break;
      }
      case 'listen': {
        hands();
        q.spine(me.stoop + 0.17 + (sat ? 0.08 : 0), 0, 0);
        q.head(lookPitch - 0.04, lookYaw, 0.16 + 0.05 * n(6, 0.5));
        wide = 0.45;
        gape = child ? 0.16 : 0.06;
        brow = 0.7;
        break;
      }
      case 'gape': {
        const k = ramp(since, 0, 0.35);
        hands();
        q.hips(0, drop - 0.015, -0.05 * k, -0.05 * k);
        q.spine(me.stoop - 0.16 * k + 0.004 * wag(a, 40));
        q.head(lookPitch, lookYaw, 0.06 * n(6, 0.3));
        // Some of them have seen worse.
        wide = 0.75 + 0.95 * frac(this.seed * 0.37);
        gape = (child ? 0.36 : 0.14) + 0.14 * frac(this.seed * 0.71);
        brow = 0.4 + 0.6 * frac(this.seed * 0.53);
        break;
      }
      case 'point': {
        hands();
        q.spine(-0.06, -0.2);
        // Somebody pointing at something over their own head does it from the elbow, and more than once.
        const over = ramp(-lookPitch, 0.25, 0.5);
        q.handL(0.1 + lookYaw * 0.45 + 0.06 * over, 1.05 + drop - lookPitch * lerp(0.3, 0.16, over) + lerp(0.012, 0.03, over) * wag(a, 9), lerp(0.66, 0.46, over), lerp(0.2, 0.6, over));
        q.point(1, lookYaw, lookPitch);
        if (world.first) {
          // The first time she ever saw one.
          const k = 1 - ramp(since, 1.5, 2.6);
          q.hips(0, 0, -0.05 * k, -0.1 * k);
          q.spine(-0.16 * k, -0.16);
          q.head(lookPitch - 0.2 * k, lookYaw, 0.03);
          q.handR(lerp(0.09, -0.3, k), lerp(0.8, 0.98, k) + 0.02 * wag(a, 11) * k, lerp(0.31, 0.24, k), 0.5);
          wide = 0.6 + 1.1 * k;
          gape = 0.1 + 0.32 * k;
          brow = 0.5 + 0.9 * k;
          break;
        }
        // Having a word with whoever is next to them about it.
        const aside = Math.sin(t * 0.9 + this.seed) > 0.5;
        q.head(lookPitch, aside ? lookYaw + 0.9 : lookYaw, 0.05);
        wide = 0.7;
        gape = 0.12;
        brow = 0.8;
        break;
      }
      case 'kneel': {
        const k = ramp(since, 0, 0.4);
        const bow = 0.5 + 0.5 * Math.sin(t * 0.8 + this.seed);
        // Down as far as the knees, and what is under the knees goes out behind.
        const knees = rest.shin / sh;
        const behind = (-(rest.shin - rest.ankle) * 0.97 * 0.56) / (rest.upper + rest.fore);
        q.hips(0, -(knees - 0.045) * k, 0, 0.06);
        q.feet(0.11, 0.055, behind * k, -0.11, 0.055, behind * k);
        q.spine(0.2 + 0.24 * bow * k);
        q.head(lerp(lookPitch, 0.5, bow), lookYaw * (1 - bow), 0);
        if (s.has) this.carry({ ...a, low: -0.24 }, s.has, 1);
        else {
          q.shaft(-0.5, 0.4, -0.1, -0.1, 0.06, 1, 'none');
          q.handL(0.05, 0.54, 0.42, 0.5);
          q.handR(-0.05, 0.54, 0.43, 0.5);
        }
        wide = 0.4;
        brow = 0.8;
        break;
      }
      case 'offer': {
        const k = ramp(since, 0, 0.45);
        hands(k);
        q.hips(0, 0.02 * k, 0.05 * k, 0.02);
        q.spine(me.stoop + (child ? -0.12 : 0.08) * k);
        q.head(lookPitch, lookYaw, 0.08);
        // Nothing to give her. They would still like to have touched it.
        if (!s.has) q.handR(-0.08 + lookYaw * 0.4, 1.0 + drop - lookPitch * 0.4, 0.6 * k + 0.1, 0.3);
        wide = 0.7;
        gape = child ? 0.1 : 0.04;
        brow = 0.75;
        break;
      }
      case 'shy': {
        // Round behind their own shoulder.
        const k = ramp(since, 0, 0.25);
        const away = lookYaw >= 0 ? -1 : 1;
        hands();
        q.snap = 1.3;
        q.hips(0.06 * away * k, -0.05 * k, -0.08 * k, -0.04, 0.5 * away * k);
        q.spine(-0.06 + 0.02 * wag(a, 11), 0.35 * away * k, 0.1 * away * k);
        q.head(lookPitch, lookYaw, 0.12 * away);
        q.handL(0.14, 1.02 + drop, 0.28, 0.8);
        if (!s.has) q.handR(-0.12, 0.94 + drop, 0.3, 0.8);
        wide = 0.8;
        brow = 0.4;
        break;
      }
      case 'cheer': {
        const hop = Math.abs(Math.sin(t * 6.4 + this.seed));
        const bite = Math.sin(t * 0.8 + this.seed * 2) > 0.1;
        if (s.has && bite) hands();
        else if (s.has) {
          q.shaft(-0.3, 1.36 + 0.05 * hop, 0.14, 0.1, 1, 0, 'right');
          q.handL(0.36, 1.3 + 0.06 * hop, 0.12, 0.8);
        } else {
          q.handL(0.36, 1.36 + 0.07 * hop, 0.12, 0.8);
          q.handR(-0.36, 1.36 + 0.07 * hop, 0.12, 0.8);
        }
        q.hips(0, (bite && s.has ? 0 : 0.05 * hop * Math.min(1.4, jig)) - 0.02, 0, 0);
        q.head(bite ? 0.1 : -0.12, bite ? 0.2 * n(4, 0.6) : lookYaw, 0.1 * n(5, 0.8));
        wide = 1.5;
        gape = bite && s.has ? 0.14 + 0.14 * Math.sin(t * 11) : 0.36 + 0.08 * Math.sin(t * 5.1 + this.seed);
        brow = 0.8;
        break;
      }
      case 'haul': {
        if (s.key === 'marl' && world.first?.part === 'lost') {
          // Up inside of it, with both hands, by feel. She is the one who put it in there.
          q.snap = 1.2;
          q.shaft(0, 0.8, 0.5, 0, 0.1, 1, 'none');
          q.spine(-0.1, 0.05 * n(3, 0.5), 0.04);
          q.handL(0.1 + 0.03 * n(5, 1.1), 1.34 + 0.035 * n(6, 1.6), 0.36, 0.35);
          q.handR(-0.08, 1.27 + 0.05 * n(7, 1.4), 0.4, 0.45);
          q.head(-0.34, lookYaw + 0.12 * n(4, 0.4), 0.08);
          brow = -0.3;
          wide = 0.2;
          break;
        }
        // One, two, and.
        const u = (t * 0.95 + this.seed * 0.01) % 1;
        const pull = ramp(u, 0.1, 0.5) * (1 - ramp(u, 0.8, 1));
        q.snap = 1.7;
        q.shaft(0, 0.8, 0.5, 0, 0.1, 1, 'none');
        q.hips(0, -0.13 - 0.05 * pull, -0.02 - 0.12 * pull, -0.04 - 0.16 * pull);
        q.spine(0.3 - 0.44 * pull);
        q.handL(0.07, 0.86, lerp(0.62, 0.36, pull), 0.4);
        q.handR(-0.05, 0.8, lerp(0.7, 0.44, pull), 0.4);
        q.head(lookPitch - 0.1, lookYaw);
        gape = 0.24 * pull;
        brow = -0.6;
        wide = 0.2;
        break;
      }
      case 'knit': {
        hands();
        // She only looks up to see who it was.
        const up = a.loud ? 1 : hump((t * 0.11 + this.seed * 0.1) % 1, 0.55, 0.85);
        q.spine(me.stoop + 0.16, 0, 0);
        q.head(lerp(0.5, lookPitch, up), lookYaw * up, 0.06 * n(6, 0.4));
        wide = 0.05;
        brow = me.brow + 0.2 * up;
        break;
      }
      case 'skip': {
        // Once round for every beat of it, and her feet are only on the ground for the other half.
        const u = t * TURN * 1.52;
        const over = Math.cos(u);
        const hop = Math.max(0, Math.cos(u - 2.75)) ** 0.8;
        const y = 0.72 + 0.07 * over;
        q.snap = 3.4;
        q.shaft(0, y, 0.03, 0, over, Math.sin(u), 'none');
        q.handL(0.37 * (sh / 0.8), y, 0.03 + 0.05 * Math.sin(u), 0.9);
        q.handR(-0.37 * (sh / 0.8), y, 0.03 + 0.05 * Math.sin(u), 0.9);
        q.hips(0, 0.13 * hop - 0.035, 0, 0.03);
        q.spine(0.02 + 0.03 * hop);
        const f = rest.ankle / sh + 0.15 * hop;
        q.feet(0.07, f, 0.02, -0.07, f, -0.01);
        q.head(lookPitch * 0.5, lookYaw * 0.8, 0.05 * Math.sin(u * 0.25));
        wide = 0.5;
        gape = a.loud ? 0.1 : 0.05;
        brow = 0.6;
        break;
      }
      case 'toast': {
        // Up, and there it stays, until somebody says what it is to.
        const k = ramp(since, 0, 0.5);
        const mine = 0.02 * Math.sin(t * 1.9 + this.seed);
        q.shaft(lerp(-0.26, -0.24, k), lerp(0.74, child ? 1.42 : 1.3, k) + mine, lerp(0.3, 0.36, k), 0.03, 1, 0.05, 'right');
        q.handL(0.27, 0.66, 0.08, 0.4);
        q.hips(0, -0.005 + (child ? 0.03 * k : 0), 0, -0.02);
        q.spine(-0.07 * k + me.stoop * (1 - k));
        q.head(lookPitch - 0.05, lookYaw, 0.06 * n(6, 0.4));
        wide = 0.35;
        gape = 0.1;
        brow = 0.65;
        break;
      }
      case 'mend': {
        const up2 = a.loud ? 1 : 0;
        q.snap = 1.2;
        q.hips(0, -0.07, 0.02, 0.16);
        if (s.has) {
          // It only takes the once. There is nothing to it, for the one with the scissors.
          const k = ramp(since, 0, 0.34);
          const shut = hump(since, 0.34, 0.6);
          q.spine(0.24 + 0.05 * shut);
          q.shaft(lerp(-0.16, -0.02, k), lerp(0.96, 0.8, k), lerp(0.44, 0.42, k), lerp(0.24, 0.5, k), lerp(0.95, 0.1 - 0.35 * shut, k), lerp(0.12, 0.86, k), 'right');
          q.handL(0.17, lerp(0.9, 0.86, k) + 0.05 * ramp(since, 0.6, 0.9), 0.44, 0.5);
          q.head(lerp(0.34, lookPitch, ramp(since, 0.8, 1.3)), lookYaw * 0.8, 0.05);
          brow = 0.1;
          wide = 0.05;
          break;
        }
        // In, and through, and up to the end of it, which takes as long as the thread is long. It gets shorter.
        const u = (since * 0.46) % 1;
        const long = 1 - 0.45 * Math.min(1, since / 10);
        const out2 = ramp(u, 0.3, 0.68) * (1 - ramp(u, 0.86, 1)) * long;
        const dip = hump(u, 0.02, 0.28);
        q.spine(0.3 - 0.07 * out2, -0.14 * out2);
        q.shaft(lerp(0.02, -0.4, out2), lerp(0.71 - 0.02 * dip, 1.08, out2), lerp(0.52, 0.36, out2), lerp(0.75, -0.5, ramp(u, 0.24, 0.5) * (1 - ramp(u, 0.86, 1))), lerp(-0.5, 0.85, out2), 0.25, 'right');
        q.handL(0.17, 0.67, 0.5, 0.6);
        q.head(lerp(0.46 - 0.16 * out2, 0.22, up2), lerp(-0.1 * out2, lookYaw, up2), 0.07 * n(4, 0.5));
        wide = 0.08;
        brow = lerp(-0.12, 0.3, up2);
        break;
      }
      case 'tie': {
        // Under, over, and pulled tight, the way you would do up a child for school.
        const u = since * 3.3;
        q.hips(0, -0.05, -0.02, 0.12);
        q.spine(0.24);
        q.handL(0.12 + 0.05 * Math.sin(u), 0.92 + 0.07 * Math.cos(u * 0.7), 0.47 + 0.05 * Math.sin(u * 1.3), 0.6);
        q.handR(-0.1 + 0.05 * Math.cos(u), 0.96 + 0.06 * Math.sin(u * 0.8), 0.47 - 0.05 * Math.sin(u * 1.3), 0.6);
        q.head(0.24, 0.1 * n(4, 0.8), 0.08);
        wide = 0.1;
        brow = -0.15;
        break;
      }
      case 'swim': {
        // Mostly hat.
        const u = t * 5.4 + this.seed;
        const reach = 0.5 + 0.5 * Math.sin(u);
        q.snap = 1.5;
        q.hips(0, -0.06 + 0.03 * Math.sin(u + 1), 0, 0.3);
        q.spine(0.16, 0.05 * Math.sin(u));
        q.handL(lerp(0.52, 0.12, reach), 1.0, lerp(0.16, 0.6, reach), 0.7);
        q.handR(lerp(-0.52, -0.12, reach), 1.0, lerp(0.16, 0.6, reach), 0.7);
        q.head(-0.42, lookYaw * 0.4, 0.08 * Math.sin(u * 0.5));
        q.feet(0.1, 0.16 + 0.1 * Math.sin(u * 1.4), -0.3, -0.1, 0.16 - 0.1 * Math.sin(u * 1.4), -0.3);
        wide = 1.1;
        gape = 0.2;
        brow = 0.6;
        break;
      }
      case 'wave': {
        hands();
        q.handL(0.36 + 0.09 * wag(a, 9), 1.34 + drop, 0.14, 0.7);
        gape = 0.1;
        brow = 0.7;
        break;
      }
      case 'aside': {
        // After you. No, after you. She wouldn't dream of it.
        const k = ramp(since, 0, 0.4);
        hands();
        q.hips(0, -0.03 * k, -0.04, 0.1 * k);
        q.spine(0.26 * k + me.stoop, 0.2);
        q.head(lookPitch - 0.1, lookYaw);
        q.handL(lerp(0.3, 0.52, k), lerp(0.7, 0.84, k) + drop, 0.3, 0.6);
        wide = 0.4;
        brow = 0.7;
        break;
      }
      case 'shield': {
        // An arm up in front of it, and as much of the rest of them behind the arm as will go.
        const k = ramp(since, 0, 0.22);
        const m = frac(this.seed * 0.43) > 0.5 || kind || s.has ? 1 : -1;
        hands();
        q.snap = 1.5;
        q.hips(0.05 * m * k, -0.06 * k, -0.1 * k, -0.06 * k, 0.42 * m * k);
        q.spine(-0.1 * k + 0.012 * wag(a, 13), 0.3 * m * k, 0);
        q.head(lookPitch + 0.14, lookYaw - 0.25 * m * k, 0.12 * m);
        // Across it, and not up at it: the hand goes past the other side of their face.
        const up = lerp(0.7, 1.08, k) + 0.012 * wag(a, 9);
        if (m > 0) q.handL(lerp(0.3, -0.16, k), up, 0.24, 1);
        else {
          q.handR(lerp(-0.3, 0.16, k), up, 0.24, 1);
          q.handL(0.24, 0.86, 0.36 * k, 0.6);
        }
        wide = 0.25;
        brow = -0.2;
        break;
      }
      case 'crane': {
        // Up, and up. It is a good thing somebody had hold of the hat.
        const k = ramp(since, 0, 0.5);
        const how = Math.floor(frac(this.seed * 0.29) * 5);
        hands();
        q.hips(0, -0.012, -0.07 * k, -0.07 * k);
        q.spine(lerp(me.stoop, -0.17, k), 0, 0.03 * n(4, 0.5));
        q.head(lookPitch, lookYaw, 0.06 * n(6, 0.3));
        // Nobody's arm is straight. They have all found something better to do with it: the hat, the light, their own mouths, the other hand.
        if (how === 0) q.handL(lerp(0.3, 0.2, k), lerp(0.7, 1.2, k), lerp(0.2, -0.2, k), 1);
        else if (how === 1) q.handL(lerp(0.3, 0.1, k), lerp(0.7, 1.15, k), lerp(0.2, 0.1, k), 1);
        else if (how === 2 && !s.has) {
          q.handL(lerp(0.3, 0.15, k), lerp(0.7, 1.08, k), lerp(0.2, 0.04, k), 0.45);
          q.handR(lerp(-0.3, -0.15, k), lerp(0.7, 1.08, k), lerp(0.2, 0.04, k), 0.45);
        } else if (how === 3 && !s.has) {
          q.handL(lerp(0.3, 0.04, k), lerp(0.7, 0.95, k), 0.2, 0.4);
          q.handR(lerp(-0.3, -0.03, k), lerp(0.7, 0.92, k), 0.22, 0.4);
        }
        wide = 0.9;
        gape = child ? 0.34 : 0.2;
        brow = 0.9;
        break;
      }
      case 'peer': {
        // It can't be. Well, let's have a look, then.
        const k = ramp(since, 0, 0.45);
        const near = 0.5 + 0.5 * Math.sin(t * 0.7 + this.seed);
        hands();
        q.hips(0, -0.045 * k, -0.12 * k, 0.24 * k);
        q.spine(me.stoop * (1 - k) + (0.3 + 0.1 * near) * k, 0, 0.05 * n(3, 0.5));
        q.head(lookPitch - 0.44 * k, lookYaw, 0.16 * n(6, 0.4) * k);
        if (!s.has) {
          if (frac(this.seed * 0.61) > 0.45) q.handL(0.16, lerp(0.66, 0.47, k), 0.24, 0.55);
          else q.handL(0.05, lerp(0.7, 0.99, k), lerp(0.2, 0.42, k), 0.4);
          if (!kind) q.handR(-0.16, lerp(0.66, 0.47, k), 0.24, 0.55);
        }
        wide = 0.35 + 0.5 * near;
        gape = 0.05;
        brow = -0.25 + 0.5 * near;
        break;
      }
      case 'count': {
        // One, two, three. No. One, two.
        const beat = t * 2.3 + this.seed;
        const i = Math.floor(beat) % 7;
        const f = beat - Math.floor(beat);
        const on = Math.min(1, f * 3.2);
        hands();
        q.spine(me.stoop * 0.5, -0.1);
        q.handL(-0.14 + 0.09 * (i + on) + lookYaw * 0.4, 1.05 - lookPitch * 0.3 + 0.045 * Math.sin(on * Math.PI), 0.62, 0.25);
        q.head(lookPitch + 0.05 * Math.sin(on * Math.PI), lookYaw + 0.07 * (i - 3), 0.08);
        wide = 0.5;
        gape = 0.05 + 0.13 * Math.sin(Math.min(1, f * 1.6) * Math.PI);
        brow = i === 0 && f < 0.6 ? -0.6 : 0.35;
        break;
      }
      case 'mind': {
        // Whatever she has brought in with her, they have it on their boots.
        const k = ramp(since, 0, 0.3);
        const beat = t * 3.1 + this.seed;
        const ankle = rest.ankle / sh;
        hands();
        q.hips(0.03 * Math.sin(beat), -0.03, -0.03, 0.08 * k);
        q.spine(me.stoop + 0.2 * k, 0.06 * Math.sin(beat));
        q.head(lerp(lookPitch, 0.62, k * (0.62 + 0.38 * Math.sin(beat * 0.31))), lookYaw * 0.4, 0);
        if (!s.has) q.handL(0.25, 0.63, 0.2, 0.6);
        if (!s.has && !kind) q.handR(-0.25, 0.63, 0.2, 0.6);
        if (run < 0.05) q.feet(0.1, ankle + 0.13 * k * Math.max(0, Math.sin(beat)), 0.03, -0.1, ankle + 0.13 * k * Math.max(0, -Math.sin(beat)), 0.03);
        wide = 0.7;
        gape = 0.06;
        brow = 0.5;
        break;
      }
      case 'stow': {
        // How do you do. No, they won't.
        const k = ramp(since, 0, 0.3);
        hands();
        q.hips(0, -0.01, -0.05 * k, -0.05 * k);
        q.spine(-0.08 * k, 0, 0.02 * n(3, 0.7));
        q.head(lookPitch + 0.06, lookYaw, 0.1);
        if (!s.has) q.handL(0.09, 0.72, lerp(0.1, -0.24, k), 0.35);
        if (!s.has && !kind) q.handR(-0.09, 0.7, lerp(0.1, -0.24, k), 0.35);
        wide = 0.6;
        brow = 0.6;
        break;
      }
      case 'seek': {
        // They know she is here. Everybody has said so.
        const look = Math.sin(t * (0.7 + 0.3 * frac(this.seed * 0.3)) + this.seed) * 1.05;
        hands();
        q.spine(me.stoop + 0.1, look * 0.3);
        q.head(0.1 * n(5, 0.8), look, 0.08);
        b.gaze.set(at.x + Math.sin(yaw + look * 1.3) * 5, eye - 0.1, at.z + Math.cos(yaw + look * 1.3) * 5);
        if (frac(this.seed * 0.47) > 0.5) q.handL(0.06, 1.25, 0.25, 0.9);
        else q.handL(0.2 + 0.12 * n(1, 1.1), 0.95 + 0.06 * n(2, 1.4), 0.6, 0.4);
        wide = 0.7;
        gape = 0.05;
        brow = 0.2 + 0.3 * n(4, 0.6);
        break;
      }
      case 'ride': {
        // Up. She has gone up rather further than she meant to.
        const jolt = 0.02 * Math.sin(t * 9 + this.seed);
        q.snap = 1.4;
        q.hips(0, 0.02 + jolt, 0, 0.12);
        q.spine(0.14, 0.04 * n(3, 0.8));
        q.feet(0.27, 0.36, 0.34, -0.27, 0.34, 0.36);
        q.shaft(-0.2, 1.2, 0.62, 0.1, 1, 0.1, 'none');
        q.handL(0.13, 0.99, 0.5, 0.8);
        q.handR(-0.2, 1.06, 0.58, 0.8);
        q.head(lookPitch * 0.5 - 0.06, lookYaw * 0.6, 0.08 * n(5, 0.7));
        wide = 0.5;
        gape = 0.05;
        brow = 0.6;
        break;
      }
      case 'lost': {
        // It was there a moment ago. It is a word she has used every day.
        const k = ramp(since, 0, 0.6);
        const feel = 0.5 + 0.5 * n(9, 0.7);
        q.shaft(-0.5, 0.4, -0.1, -0.1, 0.06, 1, 'none');
        q.hips(0, drop - 0.012, -0.02);
        q.spine(me.stoop * 0.5 - 0.03 * k, 0.05 * n(4, 0.4));
        q.head(-0.16 * k, 0.24 * n(6, 0.35), 0.1 * k);
        q.handL(0.24, lerp(0.7, 0.98 + 0.05 * feel, k) + drop, lerp(0.14, 0.42, k), 0.5);
        q.handR(-0.24, 0.66 + drop, 0.08, 0.4);
        b.gaze.set(at.x + Math.sin(yaw + 0.5) * 30, eye + 7, at.z + Math.cos(yaw + 0.5) * 30);
        wide = 0.5;
        gape = 0.06 + 0.05 * feel;
        brow = 0.9;
        break;
      }
      case 'gone':
        break;
    }

    if (this.dry) {
      // Held out, and not looked at, in case it should be thought that they had been waiting for it.
      q.shaft(-0.42, 0.95 + drop, 0.3, -0.06, 1, 0.06, 'right');
      q.spine(me.stoop + 0.04, -0.16, -0.05);
      q.head(-0.2, -0.5, -0.1);
      wide = 0.5;
      brow = 0.8;
    }
    this.face.apply(q, dt, wide, gape, brow);
    b.stride(dt, at, yaw, s.vel.x, s.vel.z);
    b.update(dt, at, yaw, s.vel.x, s.vel.z, world.ground, wind);

    if (kind !== this.kind) {
      this.kind = kind;
      const g = kind ? this.things[kind] : undefined;
      if (g) this.thing.geometry = g;
      this.thing.visible = !!g;
    }
    this.thing.matrix.copy(b.boneMatrix(BONE.weapon));
    this.thing.matrixWorldNeedsUpdate = true;
  }

  /** Whether there is any of them to look at, and how far off that is. */
  show(here: boolean, dist: number): void {
    this.here = here;
    const worn = (this.body.mesh.material as THREE.Material).userData.worn as { value: number };
    this.body.show(here, dist, worn.value > 0.98);
    this.thing.visible = here && worn.value < 0.5 && this.kind !== null && this.things[this.kind] !== undefined && dist < 26;
  }
}
