// A night with company, as somebody sitting a little way off would have seen it: who is climbing over the wall, whose
// turn it is, what they have all got to look at, and what sort of a face she is pulling.

import { AWAY } from '../sim/bonfire.ts';
import { LIGHTS_UP, upAt } from '../sim/upland.ts';
import { LOGS, type Camp } from '../sim/camp.ts';
import { RACK, RING, hearth, turnOf, type Fireside, type Hearth } from '../sim/fire.ts';
import { PELL } from '../sim/pell.ts';
import { soulBy } from '../sim/country.ts';
import type { Hero, World } from '../sim/types.ts';
import { GATE, SQUARE, inTown } from '../sim/valley.ts';
import { forward, rightOf, v3, wrap, yawTo, type Vec3 } from '../sim/vec.ts';
import { Director, plus, type Angle, type Next } from './director.ts';

/** How high up the middle of what they are looking at hangs. */
export const HANGS = 2.34;
/** How far up somebody's face is, if they are sitting on a log. */
const FACE = 1.02;
const SMALL = 0.82;
/** How far round to the side somebody can be looked at from, the best of them first; and how far off everybody else's head has to be, as an angle, to be off it. */
const OUT = [0.86, 0.5, 1.25, -0.86] as const;
const CLEAR = 0.2;

export class Company extends Director {
  protected on(world: World): boolean {
    const part = world.country?.camp?.part;
    return part === 'field' || part === 'fire' || part === 'sleep' || this.wakes(world);
  }

  /** Somewhere she has never been, first thing in the morning. */
  private wakes(world: World): boolean {
    const c = world.country?.camp;
    return c?.part === 'up' && c.hill === true && c.t < 4.4 && world.country?.open === true;
  }

  protected choose(world: World, h: Hero): Next {
    const c = world.country?.camp as Camp;
    if (c.part === 'up') return ['wakes', () => WAKES(hearth(world), h), false];
    if (c.part === 'field') return this.field(world, c, h);
    const k = hearth(world);
    if (c.part === 'sleep') return ['sleep', () => ASLEEP(k), true];
    return c.fire && this.fire(world, c.fire, k);
  }

  // ---------------------------------------------------------------- in the field

  private field(world: World, c: Camp, h: Hero): Next {
    const [f, s] = [forward(AWAY + Math.PI), rightOf(AWAY)];
    const at = { x: LOGS.hers.x, y: h.pos.y, z: LOGS.hers.z };
    const two = world.heroes.length > 1;
    const done = (act: string): boolean => c.beats.slice(0, c.n).some((b) => b.act === act);
    // Whatever she said last was about a coat, and the rest of it is about the road.
    if (done('wall')) return null;
    const seated = c.beats.every((b) => b.act !== 'sit') || done('sit') || c.asking;
    if (c.asking)
      // Far enough off for there to be some room round her.
      return [`asks${two}`, () => ({ from: plus(at, f, 3.5, s, two ? -0.9 : 0.1, 1.2), to: plus(at, f, 0, s, two ? -0.62 : 0.2, 0.84), fov: two ? 50 : 43, by: v3(-f.x * 0.03, 0, -f.z * 0.03), slow: 14, lamp: 'none', on: plus(at, f, 0.1, s, 0.3, 1) }), true];
    if (seated) {
      const angle: Angle = two
        ? { from: plus(at, f, 3.0, s, -0.9, 1.2), to: plus(at, f, 0, s, -0.62, 0.86), fov: 50, by: v3(-f.x * 0.05, 0, -f.z * 0.05), slow: 14 }
        : { from: plus(at, f, 2.7, s, 0.05, 1.12), to: plus(at, f, 0, s, 0.5, 0.86), fov: 38, by: v3(-f.x * 0.06, 0, -f.z * 0.06), slow: 14 };
      return [`log${two}`, () => ({ ...angle, lamp: 'none', on: plus(at, f, 0.1, s, 0.5, 1) }), true];
    }
    if (!done('near') || c.t < 2.9)
      // Whoever it is, she hasn't seen them.
      return [`over${two}`, () => ({ from: plus(at, f, 2.45, s, two ? -1.5 : -1.0, 1.0), to: plus(at, f, -4, s, two ? 1.6 : 1.3, 1.26), fov: two ? 42 : 34, by: v3(f.x * 0.02, 0.01, f.z * 0.02), slow: 4, lamp: 'none', on: plus(at, f, -2.5, s, 0, 1.1) }), true];
    return [`peers${two}`, () => ({ from: plus(at, f, 2.9, s, two ? -0.9 : -0.55, 1.2), to: plus(at, f, 0.1, s, two ? -0.5 : 0.52, 0.98), fov: two ? 52 : 41, by: v3(-f.x * 0.05, 0, -f.z * 0.05), slow: 12, lamp: 'none', on: plus(at, f, 0.4, s, 0.5, 1) }), true];
  }

  // ---------------------------------------------------------------- at the fire

  private fire(world: World, f: Fireside, k: Hearth): Next {
    const turn = turnOf(f);
    const id = `${f.done.length}.${f.round}`;
    const wide = (key: string): Next => [key, () => ALL(k), true];
    switch (f.stage) {
      case 'sit':
        return ['sit', () => COMING(k), true];
      case 'saw':
        return [`saw ${f.done.length}`, () => (f.saw === PELL ? this.telling(world, k, PELL, 44) : SAW(k)), true];
      case 'open':
        return [`open ${id}`, () => this.telling(world, k, turn.who, 31), true];
      case 'wait':
        return wide(`wait ${id}`);
      case 'answer':
        if (f.pour >= 0) return [`pour ${id}`, () => this.telling(world, k, f.pour, 44), true];
        return [`face ${id}`, () => this.telling(world, k, -1 - f.about, 30), true];
      case 'rest':
        // One of them has looked up.
        if (f.linger > 0) return (world.upland?.windows ?? 0) >= 4 ? [`home ${id}`, () => HOMELY(), true] : [`hill ${id}`, () => HILL(k), true];
        return [`change ${id}`, () => PICTURE(k), true];
      case 'change':
        return [`change ${id}`, () => PICTURE(k), true];
      case 'swear':
        // She has one go at it. So has it.
        if (f.t < 1.9) return ['swear', () => this.telling(world, k, -1 - f.about, 28), true];
        if (f.t < 3.05) return ['how', () => this.telling(world, k, turn.who >= 0 ? turn.who : PELL, 30), true];
        if (f.t < 5.15) return ['moth', () => this.telling(world, k, -1 - f.about, 15.5), true];
        return ['eats', () => PICTURE(k), true];
      case 'settle':
        return [`settle ${f.done.length}`, () => ALL(k, 1), true];
      default:
        return ['off', () => LEAVING(k), true];
    }
  }

  /** Somebody's face, from the other side of the fire. */
  private telling(world: World, k: Hearth, who: number, fov: number): Angle {
    const p = who < 0 ? world.heroes[-1 - who] : (soulBy(world, who) ?? world.people.find((q) => q.id === who));
    if (!p) return ALL(k);
    const up = who === PELL ? SMALL : FACE;
    const to = { x: k.x - p.pos.x, z: k.z - p.pos.z };
    const l = Math.hypot(to.x, to.z) || 1;
    const f = { x: to.x / l, z: to.z / l };
    const s = { x: -f.z, z: f.x };
    // On whichever side of the fire the boat is, because nobody is sitting on that.
    const inland = { x: Math.cos(k.yaw), z: -Math.sin(k.yaw) };
    const side = s.x * inland.x + s.z * inland.z > 0 ? 1 : -1;
    const at = { x: p.pos.x, y: p.pos.y, z: p.pos.z };
    // And from wherever nobody else's hat is on top of theirs.
    const others = [...world.heroes, ...(world.country?.souls ?? []), ...world.people].filter((q) => q !== p && Math.hypot(q.pos.x - at.x, q.pos.z - at.z) < 5);
    const beside = (out: number): number => {
      const eye = plus(at, f, 2.55, s, out * side, 0);
      return Math.min(CLEAR, ...others.map((q) => Math.abs(wrap(yawTo(eye, q.pos) - yawTo(eye, at)))));
    };
    const out = OUT.reduce((best, o) => (beside(o) > beside(best) + 0.01 ? o : best));
    return {
      from: plus(at, f, 2.55, s, out * side, up + 0.2),
      to: plus(at, f, 0, s, 0.05 * side, up - (fov > 24 ? 0.02 : -0.02)),
      fov,
      by: v3(-f.x * 0.09, 0, -f.z * 0.09),
      slow: 4,
      lamp: 'none',
      on: plus(at, f, 0.15, s, 0, up),
    };
  }
}

const at = (k: Hearth, a: number, r: number, up: number): Vec3 => {
  const q = k.at(a, r);
  return v3(q.x, k.y + up, q.z);
};
/** So many metres a second along the road, towards the river, and up. */
const drift = (k: Hearth, a: number, r: number, up = 0): Vec3 => {
  const [p, o] = [k.at(a, r), k.at(0, 0)];
  return v3(p.x - o.x, up, p.z - o.z);
};

/** Over the bottom of somebody's boat: her on the left of it, everybody else on the right, and what they are all looking at hanging in between. */
const ALL = (k: Hearth, pull = 0): Angle => ({ from: at(k, 0.05, -5.6 - pull * 0.4, 1.6), to: at(k, -0.05, 1.2, 1.46), fov: 36, by: pull ? drift(k, 0, -0.09, 0.02) : drift(k, 0, 0.06), slow: 7, lamp: 'none', on: at(k, 0, 0.7, 1) });
const COMING = (k: Hearth): Angle => ({ from: at(k, 2.7, -6.0, 1.86), to: at(k, -0.05, 1.2, 1.36), fov: 42, by: drift(k, -0.3, 0.24, -0.07), slow: 7, lamp: 'none', on: at(k, 0, 0.7, 1) });
/** Him, and over his head what he says. */
const SAW = (k: Hearth): Angle => ({ from: at(k, -1.72, -2.5, 1.5), to: at(k, -0.42, 2.3, 1.66), fov: 41, by: drift(k, 0.02, 0.06), slow: 9, lamp: 'none', on: at(k, RING.him[0], RING.him[1], 1) });
/** And nothing else. */
const PICTURE = (k: Hearth): Angle => ({ from: at(k, 0.3, -1.7, 1.86), to: at(k, 0, RACK[1], HANGS + 0.17), fov: 34, by: drift(k, 0, 0.09, 0.02), slow: 4, lamp: 'none', on: at(k, 0, RACK[1], HANGS), leaves: 1.2 });
/** Over her head, and a long way behind it. */
const HILL = (k: Hearth): Angle => {
  const p = upAt(LIGHTS_UP.s, LIGHTS_UP.q);
  return { from: at(k, 2.4, -3.4, 3.0), to: v3(p.x, p.y + LIGHTS_UP.up + 0.9, p.z), fov: 12.5, by: drift(k, 0, 0.05), slow: 4, lamp: 'none', on: v3(p.x, p.y + 1, p.z), light: 1.45 };
};
/** What there is to get up for: over her shoulder, and what is left of the fire, and all of the way to it. */
const WAKES = (k: Hearth, h: Hero): Angle => {
  const gate = inTown(GATE.u, GATE.v);
  const [f, r] = [forward(yawTo(h.pos, gate)), rightOf(yawTo(h.pos, gate))];
  return { from: plus(h.pos, f, -4.7, r, 1.95, 1.8), to: v3(gate.x + r.x * 2.2, SQUARE + 1.7, gate.z + r.z * 2.2), fov: 41, by: v3(f.x * 0.07, 0.03, f.z * 0.07), slow: 6, lamp: 'none', on: v3((h.pos.x + gate.x) / 2, k.y + 1, (h.pos.z + gate.z) / 2), light: 1.3, haze: 0.7, then: yawTo(h.pos, gate) };
};
/** Nobody at the fire can see this. It is what they are all thinking of. */
const HOMELY = (): Angle => {
  const up = (s: number, q: number, h: number): Vec3 => {
    const p = upAt(s, q);
    return v3(p.x, p.y + h, p.z);
  };
  return { from: up(36.9, -2.4, 1.75), to: up(43.4, 5.6, 1.55), fov: 47, by: v3(0.12, 0.02, 0.06), slow: 5, lamp: 'none', on: up(41, 4, 1), light: 1.5 };
};
/** The way it goes. */
const LEAVING = (k: Hearth): Angle => ({ from: at(k, -4.7, -1.05, 1.95), to: at(k, 6, 1.3, 2.0), fov: 46, by: drift(k, -0.06, 0, 0.05), slow: 9, lamp: 'none', on: at(k, 1, 0.6, 1.2) });
const ASLEEP = (k: Hearth): Angle => ({ from: at(k, -4.6, -1.3, 2.9), to: at(k, 1.6, 1.15, 1.1), fov: 48, by: drift(k, -0.05, -0.05, 0.09), slow: 9, lamp: 'none', on: at(k, 0, 0.6, 0.8) });
