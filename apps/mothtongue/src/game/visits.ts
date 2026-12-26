// The last time anybody goes to see any of these people. What they are telling; what it was that they saw, with her stood
// in front of it; what it was that was behind her; and them, saying so.

import { howOf } from '../sim/cost.ts';
import { soulBy } from '../sim/country.ts';
import { long, type Reckoning, type Visit } from '../sim/reckon.ts';
import { extent } from '../sim/sayings.ts';
import { idOf } from '../sim/souls.ts';
import type { Load } from '../sim/load.ts';
import type { Hero, World } from '../sim/types.ts';
import { flat, forward, smooth, v3, yawTo, type Vec3 } from '../sim/vec.ts';
import { TRUTH } from '../sim/words/back.ts';
import { Voice } from './city.ts';
import { Director, plus, type Angle, type Next } from './director.ts';

/** Whoever it is, whichever list they are on. */
const them = (world: World, id: number): { pos: Vec3; yaw: number; size?: number } =>
  (world.first?.souls ?? world.country?.souls ?? []).find((s) => s.id === id && s.act !== 'gone') ?? world.people.find((p) => p.id === id) ?? (world.heroes[0] as Hero);

/** What she had in front of her, or on her, or under her: where it is now, if it is anywhere. */
export function whatItWas(world: World, v: Visit): Vec3 {
  const { prop } = v.piece.said.truth;
  const l = ((world.first?.loads ?? world.upland?.loads ?? []) as Load[]).find((q) => q.id === prop);
  if (l && l.mode !== 'done') return v3(l.pos.x, l.pos.y + 0.35, l.pos.z);
  const p = world.props.find((q) => q.id === prop) as { x: number; y: number; z: number; y0?: number; y1?: number } | undefined;
  if (p && 'x' in p) return v3(p.x, p.y0 !== undefined && p.y1 !== undefined ? Math.min(p.y1, p.y0 + 1.4) : (p.y ?? 1.2), p.z);
  return v3(v.at.x, v.at.y + 0.5, v.at.z);
}

export class Visits extends Director {
  private readonly voice = new Voice();

  override again(): void {
    super.again();
    this.voice.again();
  }
  hears(world: World, who: number, text: string, was?: string): void {
    this.voice.hears(world, who, text, was);
  }

  protected on(world: World): boolean {
    return world.cost?.scene === 'back' && !!world.cost.visit;
  }

  protected choose(world: World, h: Hero): Next {
    const c = world.cost as Reckoning;
    const v = c.visit as Visit;
    const { t } = c;
    const said = this.voice.now(world) === v.who;
    this.inTheWay = [];
    switch (v.part) {
      case 'telling':
        // Everybody's back, and somebody having the time of their life.
        if (t < 1.35) return ['they have paid', () => this.behind(world, v, 3.3, 1.2, 1.75, 44), false];
        if (said && t < 5.5) return ['once more', () => this.of(world, v.who, 2.35, 36, 1.45, this.open(world, v)), false];
        if (said && t < 14) return ['and I says', () => this.behind(world, v, 2.7, v.who === idOf('tup') ? 1.35 : -1.35, 1.62, 42), false];
        return null;
      case 'seen':
        return t < 2.9 ? ['there it is', () => this.there(world, h, v), false] : null;
      case 'aside': {
        const [under] = TRUTH[v.piece.said.truth.prop] ?? ['…'];
        // If there was never anything there, there is nothing to look at but whoever thought there was.
        const nothing = howOf(v.piece.said.truth) === 'pull';
        if (t < 1.25 && !nothing) return ['what it was', () => this.gone(world, h, v), false];
        return t < 1.35 + long(under) + 0.5 ? ['oh', () => this.of(world, v.who, 1.75, 33, 1.5, yawTo(them(world, v.who).pos, h.pos)), false] : null;
      }
      case 'aloud': {
        const [, aloud] = TRUTH[v.piece.said.truth.prop] ?? ['', 'It was nothing.'];
        // She is a good deal nearer the ground than she was, by the time that she can say it.
        const goat = v.piece.said.truth.prop === 'goat';
        if (t < c.n - 0.1) return ['the floor', () => (goat ? this.of(world, v.who, 3.3, 37, 0.86) : this.behind(world, v, 3.0, 1.3, 1.7, 40)), true];
        if (t < c.n + long(aloud) * 0.62 + 0.5) return ['out loud', () => (goat ? this.of(world, v.who, 2.0, 38, 0.8) : this.up(world, v, 2.15, 0.86, 41)), true];
        if (t < c.n + long(aloud) + 2.0) return ['off it goes', () => this.away(world, v), true];
        // And there they are, with nothing to tell anybody.
        return said ? ['what is left', () => this.left(world, v), true] : null;
      }
      default:
        return ['what is left', () => this.left(world, v), true];
    }
  }

  /** Over the shoulders of whoever has paid, at whoever they have paid. */
  private behind(world: World, v: Visit, back: number, across: number, high: number, fov: number): Angle {
    const w = them(world, v.who);
    const [f, r] = [forward(w.yaw), { x: -Math.cos(w.yaw), z: Math.sin(w.yaw) }];
    return { from: plus(w.pos, f, back, r, across, high), to: () => plus(them(world, v.who).pos, f, 0, r, across * 0.16, 1.3), fov, by: v3(-f.x * 0.05 - r.x * across * 0.05, 0, -f.z * 0.05 - r.z * across * 0.05), slow: 5, on: v3(w.pos.x, w.pos.y + 1.4, w.pos.z), witness: v.who, crowd: true };
  }

  /** From where they are standing, more or less: with a bit of them in it, so that it is somebody's. */
  private there(world: World, h: Hero, v: Visit): Angle {
    const w = them(world, v.who);
    const f = forward(yawTo(w.pos, h.pos));
    const r = { x: -f.z, z: f.x };
    const d = flat(w.pos, h.pos);
    const [, high] = extent(v.piece.said) ?? [0.8, 1.8];
    const tall = Math.max(1.8, high);
    // Near enough to see it is sewn, and far enough to see there is something behind it.
    const near = Math.min(d + 0.9, Math.max(4.3, tall * 1.75));
    return { from: v3(h.pos.x - f.x * near + r.x * 0.42, h.pos.y + 1.52, h.pos.z - f.z * near + r.z * 0.42), to: v3(h.pos.x, h.pos.y + tall * 0.54, h.pos.z), fov: 46, by: v3(-f.x * 0.09, 0.02, -f.z * 0.09), slow: 4, on: v3(h.pos.x, h.pos.y + 1.2, h.pos.z), light: 1.06 };
  }

  /** The same again, and she isn't in the way. */
  private gone(world: World, h: Hero, v: Visit): Angle {
    const w = them(world, v.who);
    const it = whatItWas(world, v);
    const flatOne = howOf(v.piece.said.truth) !== 'line';
    const f = forward(yawTo(w.pos, it));
    const r = { x: -f.z, z: f.x };
    const near = Math.min(flat(w.pos, it) + 0.4, flatOne ? 3.6 : 7.5);
    // She is somewhere at the edge of it, having got out of the way.
    const side = Math.sign((h.pos.x - it.x) * r.x + (h.pos.z - it.z) * r.z) || 1;
    return { from: v3(it.x - f.x * near + r.x * 0.3 * side, w.pos.y + 1.55, it.z - f.z * near + r.z * 0.3 * side), to: v3(it.x + r.x * 0.55 * side, it.y + (flatOne ? 0.36 : 0), it.z + r.z * 0.55 * side), fov: 44, by: v3(f.x * 0.12, 0, f.z * 0.12), slow: 3, on: it };
  }

  private left(world: World, v: Visit): Angle {
    return v.piece.said.truth.prop === 'goat' ? this.of(world, v.who, 3.0, 35, 0.72) : this.of(world, v.who, 2.7, 34, 1.36);
  }

  /** From lower than they are, so that it is the biggest they have ever been, over the least they have ever said. */
  /** Whichever side of them it isn't that they have a hand up on, or a sheet of paper; if it matters. */
  private open(world: World, v: Visit): number | null {
    const by = v.who === idOf('quill') ? 0.62 : v.who === idOf('tup') ? -0.62 : 0;
    return by ? (soulBy(world, v.who)?.yaw ?? 0) + by : null;
  }
  private up(world: World, v: Visit, far: number, high: number, fov: number): Angle {
    const a = this.of(world, v.who, far, fov, 1.46, this.open(world, v));
    const w = them(world, v.who);
    const from = a.from as Vec3;
    return { ...a, from: v3(from.x, w.pos.y + high, from.z), to: () => { const p = them(world, v.who).pos; return v3(p.x, p.y + 1.62, p.z); }, by: v3(0, -0.02, 0) };
  }

  /** There was a thread on it, and nobody has hold of the end any more. */
  private away(world: World, v: Visit): Angle {
    const w = them(world, v.who);
    const to = awayTo(w.pos);
    const f = forward(yawTo(w.pos, to));
    const r = { x: -f.z, z: f.x };
    const c = world.cost as Reckoning;
    // It has all of them in it to begin with, and then it is watching it go like the rest of them.
    const t = c.t;
    const up = (): number => 1.75 + 1.05 * smooth((c.t - t - 0.3) / 2.2);
    return { from: v3(w.pos.x - f.x * 3.5 + r.x * 1.1, w.pos.y + 1.3, w.pos.z - f.z * 3.5 + r.z * 1.1), to: () => v3(w.pos.x + f.x * 4, w.pos.y + up(), w.pos.z + f.z * 4), fov: 47, by: v3(0, 0.1, 0), slow: 3, on: v3(w.pos.x, w.pos.y + 1.6, w.pos.z), deep: 2.4, witness: v.who, crowd: true };
  }
}

/** Wherever it is that it goes to, it is up there, and that way. */
export function awayTo(p: { x: number; z: number }): Vec3 {
  const [x, z] = [-71.1 - p.x, -88 - p.z];
  const d = Math.hypot(x, z);
  // From the middle of the place itself there isn't a that way. It goes up over the gate.
  const [ux, uz] = d > 24 ? [x / d, z / d] : [0.635, 0.7725];
  return v3(p.x + ux * 60, 26, p.z + uz * 60);
}
