// Pictures that somebody has arranged, one after another. Whoever it is says which of them it is time for; this keeps
// hold of the one there is, lets it drift, and gives the camera back when it has finished with it.

import type { Hero, World } from '../sim/types.ts';
import { clamp, v3, yawTo, type Vec3 } from '../sim/vec.ts';
import type { Take } from './take.ts';

export interface Angle {
  from: Vec3;
  to: Vec3 | (() => Vec3);
  fov: number;
  /** Which way it drifts, in metres a second, and how long before it stops. */
  by?: Vec3;
  slow?: number;
  /** Where the lamp for her face stands. Nowhere at all, if she is meant to be a dark shape. */
  lamp?: Vec3 | 'none';
  /** What is sharp, if it isn't her. */
  on?: Vec3;
  /** How much of the usual mist there is, and of the usual light. */
  haze?: number;
  light?: number;
  /** Whoever is standing with their back to us, and is meant to be. */
  witness?: number;
  /** When it is over it is over, and nobody walks from there to here. */
  cuts?: boolean;
  /** Which way she ought to be looking when she gets her eyes back. */
  then?: number;
}

const NOBODY: ReadonlySet<number> = new Set<number>();
const WIDE = 16 / 9;
/** Too far off to light anything. */
const NOWHERE = v3(0, 400, 0);
export const plus = (p: Vec3, f: { x: number; z: number }, a: number, r: { x: number; z: number }, b: number, up: number): Vec3 => v3(p.x + f.x * a + r.x * b, p.y + up, p.z + f.z * a + r.z * b);

/** A name for it, what it looks like, and whether it is the sort nobody can walk out of. */
export type Next = readonly [string, () => Angle, boolean] | null;

export abstract class Director {
  private now: { key: string; angle: Angle; t: number; take: Take } | null = null;
  /** Seconds since whoever is playing did anything, and whether they have taken it back. */
  private still = 9;
  protected busy = false;
  private aspect = WIDE;
  private readonly seen = new Set<string>();
  /** The last of them ended all at once. */
  cuts = false;
  /** Which way she ought to be looking now, if that has just come up. */
  then: number | null = null;

  again(): void {
    this.now = null;
    this.still = 9;
    this.busy = this.cuts = false;
    this.then = null;
    this.seen.clear();
  }

  get take(): Take | null {
    return this.now?.take ?? null;
  }

  /** Which picture it is. */
  get key(): string | null {
    return this.now?.key ?? null;
  }

  /** `about` is whether anybody is doing anything with their hands. */
  update(world: World, h: Hero, dt: number, about: boolean, aspect: number): void {
    this.aspect = aspect;
    this.then = null;
    this.cuts = false;
    if (!this.on(world)) {
      this.now = null;
      return;
    }
    this.still = about ? 0 : this.still + dt;
    // Whoever would rather be walking about is welcome to. If they stop, there is still something going on.
    if (about) this.busy = true;
    else if (this.still > 1.7) this.busy = false;
    const next = this.choose(world, h);
    if (!next || (this.busy && !next[2])) {
      if (this.now) {
        this.cuts = this.now.angle.cuts ?? false;
        this.then = this.now.angle.then ?? null;
      }
      this.now = null;
      return;
    }
    this.seen.add(next[0]);
    if (this.now?.key !== next[0]) this.now = { key: next[0], angle: next[1](), t: 0, take: null as unknown as Take };
    else this.now.t += dt;
    this.now.take = this.look(h);
  }

  private look(h: Hero): Take {
    const { angle, t } = this.now as NonNullable<Director['now']>;
    const slow = angle.slow ?? 3.4;
    const k = slow * (1 - (1 - clamp(t / slow, 0, 1)) ** 2) * 0.7;
    const by = angle.by ?? v3();
    const pos = v3(angle.from.x + by.x * k, angle.from.y + by.y * k, angle.from.z + by.z * k);
    const look = typeof angle.to === 'function' ? angle.to() : angle.to;
    const on = angle.on ?? v3(h.pos.x, h.pos.y + 1.2, h.pos.z);
    const focus = Math.hypot(on.x - pos.x, on.y - pos.y, on.z - pos.z);
    const fov = this.aspect < WIDE ? (360 / Math.PI) * Math.atan(Math.tan((angle.fov * Math.PI) / 360) * Math.min(1.9, WIDE / this.aspect)) : angle.fov;
    return { witness: angle.witness ?? -1, out: NOBODY, gone: [], yaw: yawTo(pos, look), pos, look, fov, focus, soft: focus * 0.32, score: 0, tall: 0.5, lamp: angle.lamp === 'none' ? NOWHERE : angle.lamp, haze: angle.haze, light: angle.light, who: [0, 0], she: [0, 0], why: [0, 0] };
  }

  /** Whether there is anything going on that it knows about. */
  protected abstract on(world: World): boolean;
  /** Which of them it is time for. */
  protected abstract choose(world: World, h: Hero): Next;

  /** Whether that one has been up yet. */
  had(key: string): boolean {
    return this.seen.has(key);
  }
}
