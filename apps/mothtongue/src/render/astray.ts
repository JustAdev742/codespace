// The thread along the ground, for anybody who has lost it: a running stitch, from her feet to whatever is next. It is
// sewn away from her with a needle on the end, and when she gets there it runs on ahead of her and is gone. It goes a
// little to one side of the way, or all there would be to see of it is her back.

import * as THREE from 'three';
import { floorAt, over } from '../sim/solids.ts';
import type { World } from '../sim/types.ts';
import { surfaceAt } from '../sim/upland.ts';
import { clamp, smooth } from '../sim/vec.ts';
import type { Floss, Strand } from './floss.ts';
import { tint } from './palette.ts';

type P = { readonly x: number; readonly z: number };

/** One stitch and the gap after it. Every length of it is a whole number of them, or the joins would show. */
const STITCH = 0.62;
const LENGTH = STITCH * 3;
/** How much of it there is at once, and where it starts. Anybody can see where they are going from there. */
const SHOWN = 15;
const FEET = 0.5;
const LENGTHS = Math.ceil(SHOWN / LENGTH) + 2;
/** Just off the grass. */
const OFF = 0.055;

export class Astray {
  private readonly floss: Floss;
  private readonly lengths: Strand[] = [];
  /** The way it goes, how far along that each bend of it is, and how far along it she is. */
  private way: readonly P[] | null = null;
  private far: number[] = [];
  private at = 0;
  /** How much of it has been sewn, and how much of it has run on. */
  private out = 0;
  private gone = 0;
  /** Which side of the way it is on, and how far along the end of it is. */
  private side = 1;
  private end = 0;
  private readonly p = new THREE.Vector3();
  private readonly q = { x: 0, z: 0 };

  constructor(floss: Floss) {
    this.floss = floss;
  }

  /** The middle of the way, so many yards along it. */
  private middle(s: number, out: { x: number; z: number }): { x: number; z: number } {
    const { way, far } = this;
    if (!way) return out;
    let i = 0;
    while (i < way.length - 2 && (far[i + 1] as number) < s) i++;
    const [a, b] = [way[i] as P, way[i + 1] as P];
    const k = clamp((s - (far[i] as number)) / Math.max(1e-4, (far[i + 1] as number) - (far[i] as number)), 0, 1);
    out.x = a.x + (b.x - a.x) * k;
    out.z = a.z + (b.z - a.z) * k;
    return out;
  }
  /** And beside it: far enough over to be seen past her, and in again at either end. */
  private beside(s: number, side: number, out: { x: number; z: number }): { x: number; z: number } {
    const a = this.middle(s - 1.1, out);
    const [ax, az] = [a.x, a.z];
    const b = this.middle(s + 1.1, out);
    const [dx, dz] = [b.x - ax, b.z - az];
    const d = Math.hypot(dx, dz) || 1;
    const ahead = s - this.at;
    const off = side * (0.5 + 0.6 * smooth(ahead / 5)) * smooth((this.end - s) / 3);
    this.middle(s, out);
    out.x -= (dz / d) * off;
    out.z += (dx / d) * off;
    return out;
  }
  /** Whichever side there is more room on, and otherwise whichever side it is going to. */
  private sided(world: World, she: { x: number; z: number }): number {
    const shut = [-1, 1].map((side) => {
      let n = 0;
      for (let s = this.at + 1; s < Math.min(this.end, this.at + SHOWN); s += 0.6) {
        const { x, z } = this.beside(s, side, this.q);
        const y = world.ground(x, z) + 0.2;
        if (world.solids.some((o) => o.y1 > y && o.y0 < y && over(o, x, z, 0.1))) n++;
      }
      return n;
    }) as [number, number];
    if (shut[0] !== shut[1]) return shut[0] < shut[1] ? -1 : 1;
    const to = this.middle(Math.min(this.end, this.at + 7), this.q);
    const { eye } = this.floss;
    return (she.x - eye.x) * (to.z - she.z) - (she.z - eye.z) * (to.x - she.x) < 0 ? -1 : 1;
  }

  /** A place on it. */
  private along(world: World, s: number, out: THREE.Vector3): THREE.Vector3 {
    if (!this.way) return out;
    const { x, z } = this.beside(s, this.side, this.q);
    // Over the wall, if it goes over a wall, but not over the roof; and on the water, if it goes over water.
    const y = Math.max(floorAt(world, x, z, world.ground(x, z) + 1.3), world.first ? 0.02 : world.upland ? surfaceAt(x, z) + 0.02 : -99);
    return out.set(x, y + OFF, z);
  }

  /** How far along it anybody at that spot is. */
  private reached(x: number, z: number): number {
    const { way, far } = this;
    if (!way) return 0;
    let [least, at] = [Infinity, 0];
    for (let i = 0; i < way.length - 1; i++) {
      const [a, b] = [way[i] as P, way[i + 1] as P];
      const [lx, lz] = [b.x - a.x, b.z - a.z];
      const t = clamp(((x - a.x) * lx + (z - a.z) * lz) / (lx * lx + lz * lz || 1), 0, 1);
      const d = Math.hypot(x - a.x - lx * t, z - a.z - lz * t);
      if (d <= least + 1e-6) [least, at] = [d, (far[i] as number) + ((far[i + 1] as number) - (far[i] as number)) * t];
    }
    return at;
  }

  /** `she` is where she is this picture, and `hidden` is for when nobody is looking at the ground. */
  update(world: World, she: { x: number; z: number }, dt: number, hidden: boolean): void {
    const { way } = world.lead;
    if (way && way !== this.way) {
      // Only another way to the same place, if there is some of it there already.
      if (this.gone > 0) this.out = this.gone = 0;
      this.way = way;
      this.far = [0];
      for (let i = 1; i < way.length; i++) this.far.push((this.far[i - 1] as number) + Math.hypot((way[i] as P).x - (way[i - 1] as P).x, (way[i] as P).z - (way[i - 1] as P).z));
      this.end = this.far[this.far.length - 1] as number;
      this.at = this.reached(she.x, she.z);
      if (this.out < 0.5) this.side = this.sided(world, she);
    }
    if (!this.way) return;
    if (way && !hidden) this.out = Math.min(SHOWN, this.out + dt * 9);
    else this.gone += dt * 13;
    if (this.gone > this.out + 0.5) {
      this.way = null;
      this.out = this.gone = 0;
      for (const s of this.lengths) s.head = s.tail = 0;
      return;
    }
    this.at = this.reached(she.x, she.z);
    const from = this.at + FEET + this.gone;
    const to = Math.min(this.end - 0.15, this.at + this.out);
    const first = Math.floor(from / LENGTH);
    while (this.lengths.length < LENGTHS) this.lengths.push(this.floss.add({ width: 0.095, color: tint('gold', 1.3), glow: 0.6, dash: -STITCH, head: 0, live: (s) => this.lengths.includes(s) }));
    this.lengths.forEach((s, i) => {
      const a = (first + i) * LENGTH;
      s.tail = clamp((from - a) / LENGTH, 0, 1);
      s.head = clamp((to - a) / LENGTH, 0, 1);
      s.needle = this.out < SHOWN && this.gone === 0;
      if (s.head <= s.tail) {
        s.head = s.tail = 0;
        return;
      }
      this.along(world, a, s.a);
      this.along(world, a + LENGTH, s.b);
      // It has to touch the ground in the middle as well.
      this.along(world, a + LENGTH / 2, this.p);
      s.c.copy(this.p).multiplyScalar(2).addScaledVector(s.a, -0.5).addScaledVector(s.b, -0.5);
      // As thick as a finger, however far off it is.
      s.width = 0.095 * clamp(this.p.distanceTo(this.floss.eye) / 6, 1, 3);
    });
  }

  clear(): void {
    this.lengths.length = 0;
    this.way = null;
    this.out = this.gone = 0;
  }
}
