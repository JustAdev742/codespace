// Pictures that somebody has arranged, one after another. Whoever it is says which of them it is time for; this keeps
// hold of the one there is, lets it drift, and gives the camera back when it has finished with it.

import { soulBy } from '../sim/country.ts';
import type { Hero, World } from '../sim/types.ts';
import { SQUARE, inTown } from '../sim/valley.ts';
import { clamp, forward, lerp, rightOf, smooth, v3, yawTo, type Vec3 } from '../sim/vec.ts';
import type { Take } from './take.ts';
import { creep } from './still.ts';

export interface Angle {
  /** Where from; which can be on its way somewhere. */
  from: Vec3 | (() => Vec3);
  to: Vec3 | (() => Vec3);
  /** How much of it. If it is always changing, it is exactly that much, whatever shape the page is. */
  fov: number | (() => number);
  /** Which way it drifts, in metres a second, and how long before it stops. */
  by?: Vec3;
  slow?: number;
  /** Where the lamp for her face stands. Nowhere at all, if she is meant to be a dark shape. */
  lamp?: Vec3 | 'none';
  /** What is sharp, if it isn't her; and how much further than usual it goes on being. */
  on?: Vec3 | (() => Vec3);
  deep?: number;
  /** How much of the usual mist there is, and of the usual light. */
  haze?: number;
  light?: number;
  /** Whoever is standing with their back to us, and is meant to be. */
  witness?: number;
  /** It is them it is a picture of. Nobody is in the way. */
  crowd?: boolean;
  /** It is a picture of a place: whoever is nearer than this was asked to get out of it. */
  clear?: number;
  /** Whatever anybody down there says goes to the edge of the page, with their face beside it, and not all over what they are looking at. */
  aside?: boolean;
  /** Where the page is a good deal wider than most, what it is a picture of moves over by so many metres, and what is left beside it is for words. */
  leaves?: number;
  /** When it is over it is over, and nobody walks from there to here. */
  cuts?: boolean;
  /** Which way she ought to be looking when she gets her eyes back. */
  then?: number;
  /** She is walking about in it, and up the picture is up. */
  steer?: boolean;
}

/** Somewhere in the square, which has always had the same measure, whoever has been building on it. */
export const at = (u: number, v: number, up: number): Vec3 => ({ ...inTown(u, v), y: SQUARE + up });
/** A direction in it. */
export const way = (u: number, v: number, up = 0): Vec3 => {
  const [a, o] = [inTown(u, v), inTown(0, 0)];
  return v3(a.x - o.x, up, a.z - o.z);
};
export const mid = (a: Vec3, b: Vec3, k = 0.5): Vec3 => v3(lerp(a.x, b.x, k), lerp(a.y, b.y, k), lerp(a.z, b.z, k));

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

  /** Which way is away, if there is anybody to walk it. */
  get steer(): number | null {
    return this.now?.angle.steer ? this.now.take.yaw : null;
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
    const k = slow * (1 - (1 - clamp(creep(t) / slow, 0, 1)) ** 2) * 0.7;
    const by = angle.by ?? v3();
    const from = typeof angle.from === 'function' ? angle.from() : angle.from;
    const pos = v3(from.x + by.x * k, from.y + by.y * k, from.z + by.z * k);
    let look = typeof angle.to === 'function' ? angle.to() : angle.to;
    const spare = (angle.leaves ?? 0) * smooth((this.aspect / WIDE - 1.04) / 0.14);
    if (spare > 0) {
      const r = rightOf(yawTo(pos, look));
      look = v3(look.x - r.x * spare, look.y, look.z - r.z * spare);
    }
    const on = (typeof angle.on === 'function' ? angle.on() : angle.on) ?? v3(h.pos.x, h.pos.y + 1.2, h.pos.z);
    const focus = Math.hypot(on.x - pos.x, on.y - pos.y, on.z - pos.z);
    const fov = typeof angle.fov === 'function' ? angle.fov() : this.aspect < WIDE ? (360 / Math.PI) * Math.atan(Math.tan((angle.fov * Math.PI) / 360) * Math.min(1.9, WIDE / this.aspect)) : angle.fov;
    return { witness: angle.witness ?? -1, out: NOBODY, gone: [], yaw: yawTo(pos, look), pos, look, fov, focus, soft: focus * 0.32, score: 0, tall: 0.5, lamp: angle.lamp === 'none' ? NOWHERE : angle.lamp, haze: angle.haze, deep: angle.deep, aside: angle.aside, light: angle.light, crowd: angle.crowd, clear: angle.clear, who: [0, 0], she: [0, 0], why: [0, 0] };
  }

  /** Whether there is anything going on that it knows about. */
  protected abstract on(world: World): boolean;
  /** Which of them it is time for. */
  protected abstract choose(world: World, h: Hero): Next;

  /** Whatever else there is that somebody could be stood behind. */
  protected inTheWay: readonly { x: number; z: number; r: number }[] = [];

  /** Whoever it is, from whichever side of them there is nobody else on. */
  protected of(world: World, id: number, far: number, fov: number, up = 1.46, towards: number | null = null): Angle {
    const who = (): Vec3 => (soulBy(world, id) ?? world.people.find((p) => p.id === id) ?? (world.heroes[0] as Hero)).pos;
    const p = { ...who() };
    const others = [...world.heroes, ...(world.rival ? [world.rival] : []), ...world.people.filter((q) => q.id !== id && q.state !== 'gone'), ...(world.country?.souls ?? []).filter((s) => s.id !== id && s.act !== 'gone')];
    let best = -1;
    const facing = towards ?? (soulBy(world, id) ?? world.people.find((p) => p.id === id))?.yaw ?? 0;
    let f = forward(facing);
    for (const off of [0.36, -0.36, 0.66, -0.66, 0.96, -0.96]) {
      const d = forward(facing + off);
      // Whoever is nearest to getting their elbow in the picture.
      const clear = Math.min(1.1, ...others.map((o) => {
        const [x, z] = [o.pos.x - p.x, o.pos.z - p.z];
        const along = x * d.x + z * d.z;
        return along < -0.3 || along > far + 0.6 ? 9 : Math.abs(x * d.z - z * d.x);
      }), ...this.inTheWay.map((o) => {
        const [x, z] = [o.x - p.x, o.z - p.z];
        const along = clamp(x * d.x + z * d.z, 0, far + 0.5);
        return Math.hypot(x - d.x * along, z - d.z * along) - o.r;
      }));
      const score = clear + 0.12 * Math.cos(off);
      if (score > best) [best, f] = [score, d];
    }
    return { from: v3(p.x + f.x * far, p.y + up + 0.02, p.z + f.z * far), to: () => { const n = who(); return v3(n.x, n.y + up - 0.04, n.z); }, fov, by: v3(-f.x * 0.05, 0, -f.z * 0.05), slow: 5, on: v3(p.x, p.y + up, p.z), witness: id };
  }

  /** Whether that one has been up yet. */
  had(key: string): boolean {
    return this.seen.has(key);
  }
}
