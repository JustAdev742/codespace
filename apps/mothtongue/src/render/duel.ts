// There is only the one pair of horns, and there are two people. Whatever is said about her head is cut down the middle
// and worn by both of them; and the half that people believe in gets bigger.

import * as THREE from 'three';
import { BONE } from '../sculpt/rig.ts';
import { RIVAL, shareOf } from '../sim/fair.ts';
import type { SimEvent, World } from '../sim/types.ts';
import { clamp, smooth } from '../sim/vec.ts';
import type { Body } from './body.ts';
import type { Floss } from './floss.ts';
import { isOwn, type Halves, type Legend, type Own } from './legend.ts';
import { mixTint, tint } from './palette.ts';
import type { Rgb } from './stitch.ts';

const V = THREE.Vector3;

/** What each of them unwinds into. */
const THREADS: Partial<Record<Own, readonly Rgb[]>> = {
  goat: [tint('gold', 1.2), tint('goldDeep', 1.3), tint('madderBright', 0.9)],
  bull: [tint('oatPale', 1.1), tint('madderBright', 0.95), tint('indigo', 1.4)],
  king: [tint('gold', 1.35), tint('goldPale', 1.1), mixTint('madder', 'madderBright', 0.6, 1.05)],
  turnip: [tint('oatPale', 1.1), mixTint('madderBright', 'indigo', 0.5, 1.3), tint('goldPale', 1.4)],
  honest: [tint('gold', 1.35), tint('goldPale', 1.3), tint('indigo', 1.4)],
};
/** Which side of it goes over to her. The other one keeps the side nobody can see her take. */
const GIVEN = 'right';
/** How long it takes to come off one of them, get there, and be on the other. */
const [LEAVES, FLIES, LANDS] = [0.12, 1.35, 0.85];

interface Side {
  legend: Legend;
  body: Body;
}

export class Duel {
  private readonly floss: Floss;
  private share = 0.35;
  /** Since anybody last thought again, and which way. */
  private since = 9;
  private up = 0;
  /** What is on its way over, and to whom. */
  private over: { t: number; to: 0 | 1 } | null = null;
  private crossed = false;
  private settled: 0 | 1 | null = null;

  constructor(floss: Floss) {
    this.floss = floss;
  }

  begin(): void {
    this.over = this.settled = null;
    this.crossed = false;
    this.share = 0.35;
    this.since = 9;
  }

  event(e: SimEvent, her: Side, lark: Side): void {
    if (e.type !== 'duel') return;
    if (e.act === 'sway') {
      this.since = 0;
      this.up = e.hero === RIVAL ? -1 : 1;
    } else if (e.act === 'horn') {
      this.crossed = true;
      this.over = { t: 0, to: 0 };
      this.throws(lark, her);
    } else if (e.act === 'cross') {
      this.settled = e.hero === RIVAL ? 1 : 0;
      this.over = { t: 0, to: this.settled };
      if (this.settled === 0) this.throws(lark, her, -1);
      else this.throws(her, lark);
    }
  }

  update(world: World, dt: number, her: Side, lark: Side): void {
    const f = world.fair;
    if (!f || !world.rival) {
      her.legend.halves = null;
      lark.legend.halves = null;
      if (this.crossed) this.begin();
      return;
    }
    // What there is on whichever of them it is: as much as anybody would say there was.
    this.since += dt;
    if (this.over && (this.over.t += dt) > 3) this.over = null;
    const want = f.part === 'in' || f.part === 'road' || f.part === 'aisle' ? 0.42 : shareOf(f);
    this.share += (want - this.share) * (1 - Math.exp(-dt * 7));
    const jolt = 0.17 * Math.exp(-this.since * 4.6) * Math.sin(this.since * 19);
    const size = (k: number, way: number): number => (0.62 + 0.74 * k) * (1 + jolt * way);
    const [mine, theirs] = [size(this.share, this.up), size(1 - this.share, -this.up)];
    const here = (to: 0 | 1): boolean => this.over === null || this.over.to !== to || this.over.t > LANDS;
    const a: Halves = { s: f.head, left: 0, right: 0, next: GIVEN };
    const b: Halves = { s: f.head, left: 1, right: 1, next: GIVEN };
    if (this.settled === 0) {
      a.right = 1;
      a.left = here(0) ? 1 : 0;
      b.left = b.right = 0;
    } else if (this.settled === 1) {
      a.left = a.right = 0;
      b.left = 1;
      b.right = here(1) ? 1 : 0;
    } else if (this.crossed) {
      a.right = here(0) ? mine : 0;
      b.right = 0;
      b.left = theirs;
    }
    her.legend.halves = a;
    lark.legend.halves = b;
  }

  /** Over everybody's heads, undone, from the one of them to the other. */
  private throws(from: Side, to: Side, side = 1): void {
    const thing = from.legend.halves?.s.thing;
    const colors = (thing && isOwn(thing) ? THREADS[thing] : undefined) ?? (THREADS.goat as readonly Rgb[]);
    for (let i = 0; i < 6; i++) {
      let t = -LEAVES - i * 0.055;
      const color = colors[i % colors.length] as Rgb;
      const wide = (i - 2.5) * 0.16;
      this.floss.add({
        width: i < 2 ? 0.03 : 0.019,
        color,
        glow: 0.42,
        loose: 0.16,
        head: 0,
        needle: i === 0,
        live: (q, dt) => {
          t += dt;
          from.body.point(BONE.head, -0.3 * side, 1.98, -0.02, q.a);
          to.body.point(BONE.head, -0.09 * side, 1.7, 0.0, q.b);
          const d = q.a.distanceTo(q.b);
          q.c.lerpVectors(q.a, q.b, 0.5);
          // High enough to go over a tall man with a child on his shoulders.
          q.c.y += 1.0 + 0.34 * d + wide * 0.8;
          q.c.x += wide * 2.2 + 0.3 * Math.sin(t * 5 + i);
          q.c.z += 0.3 * Math.cos(t * 4 + i * 2);
          q.head = smooth(clamp(t / (FLIES * 0.72), 0, 1));
          q.tail = smooth(clamp((t - FLIES * 0.52) / (FLIES * 0.8), 0, 1));
          q.pulse = q.head < 1 ? q.head : -9;
          q.loose = 0.12 + 0.35 * (1 - q.head);
          return t < FLIES * 1.36;
        },
      });
    }
  }

  /** Where it is just now, for anybody who wants to follow it with a camera. */
  middle(from: Body, to: Body, out: THREE.Vector3): THREE.Vector3 {
    return out.lerpVectors(from.joint(BONE.head, out.clone()), to.joint(BONE.head, new V()), clamp((this.over?.t ?? 0) / FLIES, 0, 1));
  }
}
