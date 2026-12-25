// Market day, as whoever was in the crowd would have it. Ten people with their backs to her, and somebody on a stage
// being her. They look round. There is only the one pair of horns, and it is going to have to be shared.

import { LARK, WHEN, hours, type Fair } from '../sim/fair.ts';
import { SITS, STAGE, STALL } from '../sim/fairground.ts';
import type { Hero, World } from '../sim/types.ts';
import { SQUARE, inTown, toTown, townYaw } from '../sim/valley.ts';
import { flat, lerp, v3, type Vec3 } from '../sim/vec.ts';
import { AFTER_ALL, TALK } from '../sim/words/fair.ts';
import { soulBy } from '../sim/country.ts';
import { idOf } from '../sim/souls.ts';
import { Director, type Angle, type Next } from './director.ts';
import { before, framed, type P } from './gate.ts';

const at = (u: number, v: number, up: number): Vec3 => ({ ...inTown(u, v), y: SQUARE + up });
/** A direction, in the square's own measure. */
const way = (u: number, v: number, up = 0): Vec3 => {
  const [a, o] = [inTown(u, v), inTown(0, 0)];
  return v3(a.x - o.x, up, a.z - o.z);
};
const mid = (a: Vec3, b: Vec3, k = 0.5): Vec3 => v3(lerp(a.x, b.x, k), lerp(a.y, b.y, k), lerp(a.z, b.z, k));
const TO_STAGE = townYaw(Math.PI);
const BOARDS = STAGE.high;
/** Who paid for one. */
const DUNSTAN = 2;

export class FairShow extends Director {
  protected on(world: World): boolean {
    return world.fair !== null && (world.phase === 'gate' || world.phase === 'stage' || world.phase === 'town');
  }

  protected choose(world: World, h: Hero): Next {
    const f = world.fair as Fair;
    if (f.part === 'in') return this.comesIn(world, f);
    if (f.part === 'won') return this.settled(world, h, f);
    if (f.part === 'talk') return this.talks(world, h, f.t);
    if (f.part === 'end') return this.parts(world, h, f.t);
    return null;
  }

  // ---------------------------------------------------------------- one horn each

  private comesIn(world: World, f: Fair): Next {
    const T = hours(f);
    const r = world.rival;
    if (!r) return null;
    const lark = toTown(r.pos.x, r.pos.z);
    // She is late, and it has started without her.
    if (f.t < T.first - 0.35) return ['late', () => ({ from: at(1.0, 6.05, 1.74), to: at(-0.3, -9.5, 1.5), fov: 37, by: way(-0.02, -0.14, 0), slow: 5, lamp: at(2.4, 5.6, 2.6), on: at(0, -8, 1.8) }), true];
    if (f.t < T.two - 0.55) {
      const n = Math.min(f.sewing.length - 1, Math.max(0, Math.floor((f.t - T.first + 0.35) / T.each)));
      const it = f.sewing[n];
      if (it) {
        const mine = f.sewing.filter((q) => q.hero === it.hero);
        const k = mine.indexOf(it);
        return [`on${n}`, () => this.dressed(it.hero, before(it.s, k, mine.slice(0, k + 1).map((q) => q.s))), true];
      }
    }
    const t = f.t - T.two;
    // Everybody, in the order they noticed.
    if (t < 1.95) return ['two', () => ({ from: at(0.92, 5.15, 1.66), to: at(-0.42, -6.2, 1.3), fov: 38, by: way(0.02, -0.1, 0), slow: 6, on: at(0, -4, 1.4) }), true];
    if (t < 3.85) return ['paid', () => this.of(world, DUNSTAN, 2.7, 33), true];
    // From behind the pair of them, which is the last anybody sees of it as a pair.
    if (t < 5.12) return ['flies', () => ({ from: at(lark.u - 0.82, -12.95, 3.0), to: at(lark.u * 0.2 + 0.15, 0.4, 1.75), fov: 45, by: way(0.03, 0.1, -0.02), slow: 4, lamp: at(lark.u + 1.4, -11.6, 3.2), on: at(lark.u, -10.4, 2.6) }), true];
    if (t < 6.75) return ['lands', () => ({ from: at(0.95, 0.15, 1.08), to: at(-0.1, 3.2, 1.62), fov: 38, by: way(-0.05, 0.12, 0.01), slow: 5 }), true];
    if (t < 8.65) return ['and that one', () => ({ from: at(lark.u + 1.5, -6.7, 1.95), to: at(lark.u - 0.12, -10.4, BOARDS + 1.52), fov: 32, by: way(-0.04, -0.06, 0), slow: 5, on: at(lark.u, -10.4, 2.4), witness: LARK }), true];
    // Left, and right, and left.
    if (t < 10.5) return ['which', () => ({ from: at(0.2, -8.3, 1.98), to: at(0.05, -0.6, 1.02), fov: 50, by: way(0.02, -0.06, 0.02), slow: 5, on: at(0, -4.6, 1.4) }), true];
    if (t < 12.95) return ['heavens', () => this.lark(world, 2.35, 29, 0.42), true];
    if (t < 15.2) return ['come up', () => ({ from: at(lark.u + 1.35, -7.2, 1.62), to: at(lark.u - 0.16, -10.4, BOARDS + 1.36), fov: 39, by: way(-0.05, 0.02, 0), slow: 5, on: at(lark.u, -10.4, 2.4), witness: LARK }), true];
    return ['the middle', () => ({ from: at(0.62, 6.1, 1.9), to: at(-0.1, -9.5, 1.42), fov: 42, by: way(-0.04, -0.1, 0), slow: 5, on: at(0, 0, 1.4), then: TO_STAGE }), true];
  }

  /** The gate has always been the best place for that. If it is the other one's turn it is the same picture, further along. */
  private dressed(hero: number, a: ReturnType<typeof before>): Angle {
    const [u, v] = hero === 0 ? [0, 0] : [1.5, 0.5];
    const p = ([x, y, z]: P): Vec3 => at(x + u, y + v, z);
    const by = a.by ?? [0, 0, 0];
    return { from: p(a.from), to: p(a.to), fov: a.fov, by: way(by[0], by[1], by[2]), slow: a.slow ?? 3.4, ...(a.lamp ? { lamp: p(a.lamp) } : {}) };
  }

  // ---------------------------------------------------------------- it was her all along

  private settled(world: World, h: Hero, f: Fair): Next {
    const her = f.won === 0;
    const { t } = f;
    const best = her ? h : (world.rival ?? h);
    const p = toTown(best.pos.x, best.pos.z);
    if (t < WHEN.sewn + 0.35) return ['crosses', () => ({ from: at(0.1, -6.2, 2.15), to: at(0, -10.4, 2.12), fov: 47, by: way(0, -0.08, 0.01), slow: 6, on: at(0, -10.4, 2.2), witness: LARK }), true];
    // The sun has come over the wall to see what the noise is.
    if (t < WHEN.named - 0.3) return ['daylight', () => ({ from: at(0.18, -13.0, 2.72), to: at(-0.05, -3.4, 2.18), fov: 57, by: way(-0.02, -0.03, 0.01), slow: 8, lamp: 'none', on: at(0, -10.4, 2.3), witness: LARK }), true];
    if (t < WHEN.bows - 0.35)
      return ['named', () => {
        const a = framed([p.u - 0.75, p.v + 3.4, BOARDS + 1.12], { u: p.u, v: p.v }, BOARDS + 0.2, best.said, 42, 0.16, 27, BOARDS);
        return { from: at(...a.from), to: at(...a.to), fov: a.fov, by: way(0.02, -0.08, 0.01), slow: 5, witness: LARK };
      }, true];
    if (t < WHEN.second - 0.1) return ['bows', () => ({ from: at(2.45, -7.0, 1.72), to: at(1.05, -10.4, BOARDS + 0.86), fov: 37, by: way(-0.05, -0.02, 0), slow: 6, on: at(1.35, -10.4, 2), witness: LARK }), true];
    return ['four days', () => ({ from: at(-0.55, -7.35, 2.35), to: at(0.32, -10.4, BOARDS + 1.3), fov: 38, by: way(0.03, -0.05, 0), slow: 6, on: at(0.6, -10.4, 2.2), witness: LARK, cuts: true, then: townYaw(0) + 0.35 }), true];
  }

  // ---------------------------------------------------------------- two people, and some wool

  private talks(world: World, h: Hero, t: number): Next {
    const when = (n: number): number => (TALK[n] as (typeof TALK)[number])[0];
    if (t < when(2) - 0.35) return ['a coat', () => this.plain(), true];
    if (t < when(5) - 0.3) return ['third sheep', () => this.lark(world, 2.5, 25, 0.3), true];
    if (t < when(6) - 0.3) return ['turned round', () => this.both(world, h, 1), true];
    if (t < when(7) - 0.3) return ['i was you', () => this.lark(world, 2.05, 24, -0.25), true];
    if (t < when(8) - 0.3) return ['christenings', () => this.both(world, h, -1), true];
    if (t < when(9) - 0.25) return ['the walk', () => this.lark(world, 2.3, 26, 0.3), true];
    return ['what walk', () => this.plain(), true];
  }

  private parts(world: World, h: Hero, t: number): Next {
    const when = (n: number): number => (AFTER_ALL[n] as (typeof AFTER_ALL)[number])[0];
    if (t < when(2) - 0.3) return ['every night', () => this.both(world, h, 1), true];
    if (t < when(3) + 1.5) return ['from', () => this.lark(world, 2.1, 26, 0.82), true];
    if (t < when(4) - 0.2) return ['where', () => this.hers(world, h), true];
    if (t < when(5) - 0.3) return ['she hasn’t', () => this.plain(), true];
    if (t < when(7) - 0.3) return ['a letter', () => this.both(world, h, -1), true];
    if (t < when(8) - 0.3) return ['properly', () => this.lark(world, 2.0, 25, -0.8), true];
    // And that is what it looked like from where the sheep were.
    return ['a person', () => {
      const [a, b] = [h.pos, soulBy(world, LARK)?.pos ?? h.pos];
      const m = toTown((a.x + b.x) / 2, (a.z + b.z) / 2);
      return { from: at(m.u + 5.6, m.v - 4.4, 1.7), to: at(m.u - 0.4, m.v + 0.2, 1.24), fov: 34, by: way(0.05, -0.04, 0.03), slow: 9, haze: 1.2 };
    }, true];
  }

  /** Whichever of them is being Lark at the time. */
  private lark(world: World, far: number, fov: number, side: number): Angle {
    const s = world.rival ?? soulBy(world, LARK);
    const who = (): Vec3 => (world.rival ?? soulBy(world, LARK) ?? (world.heroes[0] as Hero)).pos;
    const p = { ...who() };
    const seated = s && 'post' in s && s.post.seat > 0 && s.act !== 'stand' && s.act !== 'walk' ? 1.2 : 1.44;
    const a = (s?.yaw ?? 0) + side;
    const f = { x: Math.sin(a), z: Math.cos(a) };
    return {
      from: v3(p.x + f.x * far, p.y + seated + 0.03, p.z + f.z * far), to: () => { const n = who(); return v3(n.x, n.y + seated - 0.05, n.z); }, fov,
      by: v3(-f.x * 0.05, 0.002, -f.z * 0.05), slow: 8, on: v3(p.x, p.y + 1.3, p.z), witness: LARK,
    };
  }

  /** The two in grey, over the counter. They saw all of it. */
  private plain(): Angle {
    return { from: at(STALL.u + 2.75, STALL.v - 0.5, 1.4), to: at(-9.1, -2.18, 1.3), fov: 31, by: way(-0.04, 0.02, 0), slow: 6, on: at(-9.1, -2.2, 1.4), witness: idOf('flint'), light: 1.35 };
  }

  /** What there is to see of her: a hood, mostly. */
  private hers(world: World, h: Hero): Angle {
    const l = soulBy(world, LARK)?.pos ?? h.pos;
    const d = Math.max(0.5, flat(l, h.pos));
    const [x, z] = [(l.x - h.pos.x) / d, (l.z - h.pos.z) / d];
    const [c, s] = [Math.cos(0.9), Math.sin(0.9)];
    const f = { x: x * c + z * s, z: -x * s + z * c };
    return { from: v3(h.pos.x + f.x * 2.2, h.pos.y + 1.36, h.pos.z + f.z * 2.2), to: v3(h.pos.x, h.pos.y + 1.44, h.pos.z), fov: 26, by: v3(-f.x * 0.05, 0, -f.z * 0.05), slow: 7 };
  }

  /** From whichever side of the two of them there is nothing in the way. */
  private both(world: World, h: Hero, side: number): Angle {
    const l = soulBy(world, LARK)?.pos ?? at(SITS.u, SITS.v, 0);
    const [a, b] = [v3(h.pos.x, h.pos.y + 1.3, h.pos.z), v3(l.x, l.y + 1.15, l.z)];
    const m = mid(a, b);
    const d = Math.max(0.6, flat(a, b));
    const [x, z] = [(b.x - a.x) / d, (b.z - a.z) / d];
    // Not from the wall's side, nor out of the stall.
    const open = (s: number): number => { const q = toTown(m.x - z * 3 * s, m.z + x * 3 * s); return q.u - 0.4 * Math.abs(q.v); };
    const s = open(1) > open(-1) ? 1 : -1;
    const turn = 0.5 * side;
    const [cx, cz] = [-z * s, x * s];
    const f = { x: cx * Math.cos(turn) + x * Math.sin(turn), z: cz * Math.cos(turn) + z * Math.sin(turn) };
    const far = 2.5 + d * 0.62;
    return { from: v3(m.x + f.x * far, m.y + 0.16, m.z + f.z * far), to: v3(m.x, m.y - 0.12, m.z), fov: 36, by: v3(-f.x * 0.04 + x * 0.03 * side, 0, -f.z * 0.04 + z * 0.03 * side), slow: 9, on: m };
  }
}
