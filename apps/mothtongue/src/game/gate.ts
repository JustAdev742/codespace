// How a town sees her come in. From in among them, while she is nobody, with the sun behind her; over her
// shoulder, while her shadow finds out; from in front, while she does; and then from wherever you would have to
// stand to see what the child has brought. After that whoever is playing can have her back, for as long as it
// takes to get stuck in a door.

import { room } from './take.ts';
import type { Take } from './take.ts';
import { creep } from './still.ts';
import { extent, scaleOf } from '../sim/sayings.ts';
import type { Detail, Saying, ThingId } from '../sim/tale.ts';
import { blocked } from '../sim/glimpse.ts';
import { TURNING, WEDGE } from '../sim/town.ts';
import type { Hero, World } from '../sim/types.ts';
import { GATE, SQUARE, inTown, toTown } from '../sim/valley.ts';
import { clamp, flat, lerp, smooth, yawTo, type Vec3 } from '../sim/vec.ts';

export type P = readonly [u: number, v: number, up: number];

/** Somewhere to stand in the square, something to look at, and which way to drift while looking. */
interface Angle {
  from: P;
  to: P;
  fov: number;
  by?: P;
  /** Where the lamp for her face is held, if it isn't beside whoever is looking. */
  lamp?: P;
  /** How long it takes to stop drifting. */
  slow?: number;
  /** How much of the usual light there is. */
  light?: number;
}

const NOBODY: ReadonlySet<number> = new Set<number>();
/** The shape of the picture they were all thought of for. */
const WIDE = 16 / 9;
const world3 = ([u, v, up]: P): Vec3 => {
  const { x, z } = inTown(u, v);
  return { x, y: SQUARE + up, z };
};

/** From back along the road, where it can be seen what she is knocking on, and what it says over the top. */
const KNOCK: Angle = { from: [-2.7, 17.4, 1.35], to: [0.25, 6.5, 2.72], fov: 43, by: [0.1, -0.16, 0.02], slow: 6 };

/** From in among them. Somebody is coming in out of the light, and it is only a person in a coat. */
const COMING: Angle = { from: [-0.75, -3.6, 1.62], to: [0.1, 5.2, 1.42], fov: 31, by: [0.05, 0.16, -0.02], lamp: [-0.8, 0.4, 2.2] };

/** Past her shoulder, at the wall, where the light is. First one shoulder and then the other. */
const behind = (s: Saying, n: number): Angle => {
  const side = n % 2 ? -1 : 1;
  const [fov, up] = s.thing === 'giant' ? [44, 2.1] : s.thing === 'wings' || s.thing === 'church' || s.thing === 'strides' ? [34, 1.55] : [29, 1.3];
  return { from: [0.92 * side, 6.32, 1.52], to: [-0.3 * side, -7.1, up], fov, by: [-0.02 * side, -0.05, 0], lamp: [2.4 * side, 6.4, 2.6] };
};

/** What she can have on that nobody could see past from down there. */
const BULKY: ReadonlySet<ThingId> = new Set<ThingId>(['fire', 'wings', 'church', 'arms', 'crows', 'turnip', 'honest', 'rain', 'dead', 'wolf']);

/** The second time everybody knows where to look. Close behind the other side of her hood, then, if there is still any way to see past it; and if not, only the wall. */
const wall = (s: Saying, n: number, had: readonly Detail[]): Angle => {
  const tall = s.thing === 'giant' || s.thing === 'strides';
  if (had.some((d) => BULKY.has(d.thing)) || tall) return { from: [-0.72, 0.9, 1.5], to: [0.12, -7.1, tall ? 2.0 : 1.25], fov: tall || s.thing === 'wings' || s.thing === 'church' ? 42 : 34, by: [0.02, -0.12, 0] };
  const side = n % 2 ? -1 : 1;
  return { from: [0.6 * side, 5.1, 1.36], to: [-0.12 * side, -7.1, 1.34], fov: 33, by: [-0.03 * side, -0.06, 0], lamp: [2.2 * side, 5.6, 2.4] };
};

/** How far out to the side all of that goes, and how high up. */
const reach = (said: readonly Detail[]): [wide: number, top: number] =>
  said.reduce<[number, number]>(
    ([w, t], s) => {
      // Whoever that is behind her isn't on her.
      const [a, b] = s.thing === 'giant' ? [0, 0] : (extent(s) ?? [0, 0]);
      return [Math.max(w, a), Math.max(t, b)];
    },
    [0.5, 1.86],
  );

/** Everything from `low` to the top of whatever she has on, from there, or from as much further back along the same line as it takes. */
export const framed = (from: P, at: { u: number; v: number }, low: number, said: readonly Detail[], most: number, over = 0.14, least = 27, floor = 0): Pick<Angle, 'from' | 'to' | 'fov'> => {
  const [wide, high] = reach(said);
  const top = high + floor;
  const [, , up] = from;
  let [u, v] = from;
  for (let i = 0; ; i++) {
    const d = Math.hypot(u - at.u, v - at.v);
    const [a, b] = [Math.atan2(top + over - up, d), Math.atan2(low - up, d)];
    const half = Math.max((a - b) / 2, Math.atan((wide + 0.2) / d / WIDE));
    const fov = (half * 360 * 1.03) / Math.PI;
    if (fov <= most || i > 20) return { from: [u, v, up], to: [at.u, at.v, up + Math.tan((a + b) / 2) * d], fov: clamp(fov, least, most) };
    u += ((u - at.u) / d) * 0.3;
    v += ((v - at.v) / d) * 0.3;
  }
};
export const MARK = { u: 0, v: 3.2 };

/** From in front, near enough to see what she thinks of it, and far enough off for all of it to be in. */
export const before = (s: Saying, n: number, on: readonly Detail[]): Angle => {
  const side = n % 2 ? 1 : -1;
  switch (s.part) {
    case 'head':
      return n % 2 ? { ...framed([3.6, 0.6, 1.6], MARK, 0.35, on, 42, 0.34), by: [-0.12, 0, 0] } : { ...framed([-0.4, -0.7, 1.25], MARK, 0.45, on, 44, 0.42), by: [0.03, 0.08, 0.02] };
    case 'hands':
      return { ...framed([0.75 * side, -0.55, 1.2], MARK, 0.3, on, 42), by: [-0.05 * side, 0.12, 0] };
    case 'back':
      // There is only the one side of that worth seeing.
      if (s.thing === 'tail') return { ...framed([-2.3, 2.5, 1.35], { u: 0, v: 3.6 }, 0, on, 46), by: [0.08, -0.12, 0] };
      return { ...framed([-1.35, -0.6, 1.2], MARK, 0.2, on, 42), by: [0.1, 0.05, 0.02] };
    case 'feet':
      return { ...framed([-1.1, -0.9, 0.42], MARK, -0.12, on, 42), by: [0.05, 0.08, 0.02] };
    default:
      // Those that have come in behind her want looking at from round the side, with some ground in it.
      if (s.thing === 'wolf') return { ...framed([2.5, 0.2, 0.95], { u: 0.4, v: 3.6 }, -0.1, on, 44), by: [-0.12, 0.05, 0.02] };
      if (s.thing === 'dead') return { ...framed([-2.35, 0.75, 1.4], { u: 0, v: 3.6 }, -0.1, on, 44), by: [0.12, 0, 0.02] };
      if (s.thing === 'night') return { ...framed([-2.7, 1.3, 2.5], { u: 0, v: 4.0 }, -0.15, on, 48), by: [0.1, -0.05, 0.03] };
      return s.thing === 'giant' ? { ...behind(s, n), by: [0, 0.2, 0.06] } : { from: [0.5, -1.1, 1.3], to: [0, 3.2, 1.5], fov: 38, by: [-0.03, 0.14, 0] };
  }
};
/** There is something in the way of that. From down by her feet, then, with all of them looking up at it. */
const NAMING_BOTH: Angle = { from: [-1.02, 5.05, 0.42], to: [0.15, -2, 3.35], fov: 67, by: [0.02, 0.1, 0.02], lamp: [2.2, 6.2, 2.6] };

/** From out on the river, over everybody's breakfast: the gate, whoever has got under it, and the whole quay leaning on the rail to see. */
const UP_IT_GOES: Angle = { from: [-13.7, -1.0, -1.75], to: [-8.9, -1.02, -1.08], fov: 41, by: [0.16, 0.0, 0.03] };

/** Anybody else's way of doing it: from out on the water, through the bars, until there aren't any. */
const IT_OPENS: Angle = { from: [-13.1, -0.25, -1.4], to: [-8.0, -0.98, -0.92], fov: 42, by: [0.2, -0.01, 0.02], slow: 4, lamp: [-8.6, 0.4, 0.2], light: 1.12 };
/** These she isn't there for. She has gone to fetch it. */
const GONE_FOR_IT: ReadonlySet<string> = new Set(['wings', 'strides', 'river', 'crows']);

/** From across the porridge. */
const FROM_INSIDE: Angle = { from: [8.98, 1.36, 1.17], to: [6.2, 0.6, 0.8], fov: 45, by: [-0.06, 0, 0] };
/** And from out in the square, for the cork coming out of the bottle. */
const FROM_OUTSIDE: Angle = { from: [1.35, -2.05, 1.05], to: [5.15, 0.5, 1.12], fov: 46, by: [0.04, 0.05, 0] };
/** Somebody has just gone in at the front of that house. */
const ROUND_THE_BACK: Angle = { from: [2.6, 6.0, 3.4], to: [7.9, 1.7, 0.7], fov: 50 };

const BREAKFAST: Angle = { from: [2.35, 0.55, 1.18], to: [5.62, 1.68, 0.92], fov: 41, by: [0.17, 0.05, -0.02], slow: 7 };
/** Indoors, on any other morning: from the corner by the fire, with the door open behind the two of them. */
const AT_THE_TABLE: Angle = { from: [9.38, -0.46, 1.5], to: [7.3, 0.86, 0.98], fov: 43, by: [-0.16, 0.05, -0.03], slow: 14 };
/** And over the table, for her elbow, which is what it is about. */
const ELBOW: Angle = { from: [9.3, 1.5, 1.4], to: [7.36, 0.8, 1.02], fov: 37, by: [-0.05, -0.02, -0.01], slow: 14 };
/** Whether it will do. */
const THAT_WILL_HOLD: Angle = { from: [9.1, 0.24, 1.36], to: [7.18, 0.86, 1.04], fov: 38, by: [-0.05, 0.02, -0.01], slow: 9 };
/** The end of it, and what is on either side of the end of it. */
const SCISSORS: Angle = { from: [9.16, 1.44, 1.34], to: [7.4, 0.76, 1.04], fov: 35, by: [-0.05, -0.02, -0.01], slow: 9 };
const EAT_UP: Angle = { from: [9.2, 0.42, 1.34], to: [7.4, 0.98, 0.94], fov: 42, by: [-0.1, -0.04, -0.02], slow: 9 };

export class Arrival {
  /** What is being shown, and for how long it has been. */
  private now: { key: string; angle: Angle; t: number; take: Take } | null = null;
  private aspect = WIDE;
  /** She has had enough of standing there. */
  private bored = false;
  /** How fast she is getting anywhere, which isn't the same as how hard she is pushing at the gate. */
  private going = 0;
  private stood: { x: number; z: number } | null = null;

  again(): void {
    this.now = null;
    this.bored = false;
    this.stood = null;
  }

  get take(): Take | null {
    return this.now?.take ?? null;
  }

  /** Which picture it is. */
  get key(): string | null {
    return this.now?.key ?? null;
  }

  update(world: World, h: Hero, dt: number, aspect: number): void {
    this.aspect = aspect;
    if (dt > 0) this.going += ((this.stood ? Math.hypot(h.pos.x - this.stood.x, h.pos.z - this.stood.z) / dt : 0) - this.going) * Math.min(1, dt * 14);
    this.stood = { x: h.pos.x, z: h.pos.z };
    const next = this.choose(world, h);
    if (!next) {
      this.now = null;
      return;
    }
    if (this.now?.key !== next[0]) this.now = { key: next[0], angle: next[1](), t: 0, take: null as unknown as Take };
    else this.now.t += dt;
    this.now.take = this.look(h);
  }

  private look(h: Hero): Take {
    const { angle, t } = this.now as NonNullable<Arrival['now']>;
    const slow = angle.slow ?? 3.4;
    // Always just coming to a stop.
    const k = slow * (1 - (1 - clamp(creep(t) / slow, 0, 1)) ** 2) * 0.5 * 1.4;
    const [bu, bv, bup] = angle.by ?? [0, 0, 0];
    const pos = world3([angle.from[0] + bu * k, angle.from[1] + bv * k, angle.from[2] + bup * k]);
    const look = world3(angle.to);
    const focus = Math.hypot(h.pos.x - pos.x, h.pos.y + 1.1 - pos.y, h.pos.z - pos.z);
    // Everything that was in it stays in it, on a screen that isn't as wide.
    const fov = this.aspect < WIDE ? (360 / Math.PI) * Math.atan(Math.tan((angle.fov * Math.PI) / 360) * Math.min(1.9, WIDE / this.aspect)) : angle.fov;
    return { witness: -1, out: NOBODY, gone: [], yaw: yawTo(pos, look), pos, look, fov, focus, soft: focus * 0.32, score: 0, tall: 0.5, lamp: angle.lamp && world3(angle.lamp), light: angle.light, who: [0, 0], she: [0, 0], why: [0, 0] };
  }

  private choose(world: World, h: Hero): readonly [string, () => Angle] | null {
    const town = world.country?.town;
    // Up there they have somebody else to look at.
    if (!town || world.upland) return null;
    const b = town.becoming;
    if (world.phase === 'road') {
      // They are having a think about it. She can wait, or she can walk about.
      const asked = town.gates.asked;
      const there = toTown(h.pos.x, h.pos.z).v < GATE.v + 4.2;
      if (this.now && this.going > 0.6) this.bored = true;
      return asked > 0 && there && !this.bored && (this.now ? this.now.t < 5.7 : asked < 3) && this.going < 0.6 ? ['knock', () => KNOCK] : null;
    }
    if (world.phase === 'gate' && b) {
      const first = b.gate ? TURNING.first : TURNING.sudden;
      const last = first + (b.said.length - 1) * TURNING.each + TURNING.lag;
      if (b.t < first - 0.35) return b.gate ? ['in', () => COMING] : ['up', () => this.near(world, h, 0)];
      if (b.t < last + TURNING.named - 0.12) {
        const n = clamp(Math.floor((b.t - first + 0.35) / TURNING.each), 0, b.said.length - 1);
        const s = b.said[n] as Saying;
        const into = b.t - first - n * TURNING.each;
        if (!b.gate) return [`near${n}`, () => this.near(world, h, n)];
        // The first time, both of them at once. After that the wall first, and then what it was talking about.
        const on = b.said.slice(0, n + 1);
        // There is nothing about anybody's feet on that wall.
        const wide = s.part !== 'feet' || s.thing === 'strides';
        if (n > 0) return wide && into < TURNING.lag - 0.08 ? [`wall${n}`, () => wall(s, n, b.said.slice(0, n))] : [`before${n}`, () => before(s, n, on)];
        // Her shadow, over her shoulder; and then, on the beat, her own face, while it goes on.
        return into < TURNING.lag - 0.06 ? ['behind', () => behind(s, n)] : ['before', () => before(s, n, on)];
      }
      const both = b.said.some((s) => s.thing === 'giant');
      // There is something to be sewn over the top of this one, and it had better not be sewn over her.
      if (b.wait > 0 && b.t > last + TURNING.named + 1.05 && b.t < last + TURNING.asked + b.wait - 0.75) return ['crowned', () => this.crowned(world, h)];
      if (b.t < last + TURNING.asked + b.wait - 0.75) return ['named', () => (!b.gate || (both && b.said.some((s) => BULKY.has(s.thing))) ? this.near(world, h, b.said.length) : both ? NAMING_BOTH : this.naming(world, h))];
      return ['child', () => this.child(world, h)];
    }
    if (world.phase !== 'town' && world.phase !== 'over') return null;
    const v = town.visit;
    if (v && v.part !== 'waits' && h.id === v.hero) {
      if (h.st < 0.7 || h.pull) return null;
      if (v.part === 'offer') return ['scissors', () => SCISSORS];
      if (v.part === 'eat') return ['eat up', () => EAT_UP];
      if (v.part === 'thread') return ['and again', () => AT_THE_TABLE];
      if (v.done !== null && v.t > v.done) return ['that will hold', () => THAT_WILL_HOLD];
      return v.t < 3.4 ? ['at the table', () => AT_THE_TABLE] : ['elbow', () => ELBOW];
    }
    if (h.state === 'sit' && h.st > 0.55) return ['porridge', () => BREAKFAST];
    // While there are two of them, the other one has got something else to look at.
    if (world.heroes.length > 1) return null;
    if (town.port.lift && town.port.by === h.id) return ['lift', () => UP_IT_GOES];
    const p = town.port;
    if (p.how && !p.lift && !GONE_FOR_IT.has(p.how) && p.t > 0.12 && p.t < 3.4 && (this.now?.key === 'opens' || p.t < 0.5)) return ['opens', () => IT_OPENS];
    const d = town.door;
    if (d.hero !== h.id || d.how === null) return null;
    // All of it from where the porridge is, until she comes out.
    if (d.at === 'jammed') return ['stuck', () => (d.out ? FROM_OUTSIDE : FROM_INSIDE)];
    if (d.at === 'done' && WEDGE.has(d.how as ThingId) && d.t < 2.5 && flat(h.pos, world3([5.4, 0.4, 0])) < 2.6) return ['out', () => FROM_OUTSIDE];
    if (d.at === 'done' && h.state === 'held') return d.how === 'strides' || d.how === 'dance' || d.how === 'ghost' ? ['round', () => ROUND_THE_BACK] : ['slide', () => FROM_INSIDE];
    return null;
  }

  /** From right across the square: her, in the light, with her feet on the ground, and room over her head for a good deal of thread. */
  private crowned(world: World, h: Hero): Angle {
    const [wide, top] = reach(h.said);
    const at = world.country?.town.becoming?.gate ? MARK : toTown(h.pos.x, h.pos.z);
    const up = 1.5;
    let best: Angle | null = null;
    let most = -Infinity;
    for (const turn of [0, 0.06, -0.06, 0.13, -0.13, 0.35, -0.35, 0.7, -0.7, 1.1, -1.1, 1.6, -1.6, 2.4, -2.4])
      for (const d of [9.6, 8.7, 7.7, 6.4, 5.2]) {
        const [low, high] = [Math.atan2(-0.02 - up, d), Math.atan2(top + 0.06 - up, d)];
        const half = Math.max((high - low) / 1.12, Math.atan((wide + 0.4) / d / WIDE));
        const from: P = [at.u + Math.sin(turn) * d, at.v - Math.cos(turn) * d, up];
        const to: P = [at.u, at.v, up + Math.tan(low + 0.87 * half) * d];
        const score = -0.9 * Math.abs(turn) - 0.12 * Math.abs(d - 8.8) - this.crowded(world, h, from, to, '');
        if (score <= most) continue;
        most = score;
        best = { from, to, fov: clamp((half * 360) / Math.PI, 25, 50), by: [-Math.sin(turn) * 0.1, Math.cos(turn) * 0.1, 0.01] };
      }
    return best as Angle;
  }

  /**
   * Being given a name. From as high as her heart and not far off, with the light behind her and whatever she has on
   * against the brightest part of it, and everybody who is saying it down either side.
   */
  private naming(world: World, h: Hero): Angle {
    let best: Angle | null = null;
    let most = -Infinity;
    for (const u of [-0.3, 0.3, -0.75, 0.75, 0])
      for (const v of [-1.5, -2.3, -3.1]) {
        const angle = framed([u, v, 1.22], MARK, -0.06, h.said, 40);
        const score = -0.2 * Math.abs(u) + 0.12 * v - this.crowded(world, h, angle.from, angle.to, '');
        if (score <= most) continue;
        most = score;
        best = { ...angle, by: [-u * 0.06, 0.13, 0.01] };
      }
    return best as Angle;
  }

  /** One of them has something to ask. Side on, from down where she is, and with the light behind them if there is any. */
  private child(world: World, h: Hero): Angle {
    const w = world.country?.souls.find((s) => s.key === 'wick');
    const a = toTown(h.pos.x, h.pos.z);
    const c = w ? toTown(w.to?.x ?? w.pos.x, w.to?.z ?? w.pos.z) : { u: a.u, v: a.v - 1.3 };
    const mid = { u: (a.u + c.u) / 2, v: (a.v + c.v) / 2 };
    const l = Math.hypot(c.u - a.u, c.v - a.v) || 1;
    const side = [(c.v - a.v) / l, -(c.u - a.u) / l] as const;
    let best: Angle | null = null;
    let most = -Infinity;
    // However far up she goes, there is a small person at the bottom of it.
    const [wide, top] = reach(h.said);
    const bulk = h.said.some((s) => BULKY.has(s.thing) && s.size > 2) ? 1.3 : 1.04;
    const far = clamp((Math.max(top / 2, (wide + 0.3) / WIDE) / Math.tan((40 * Math.PI) / 360)) * bulk, 2.75, 6.8);
    for (const s of [1, -1])
      for (const turn of [-0.22, -0.45, 0]) {
        const [du, dv] = [side[0] * s * Math.cos(turn) + ((c.u - a.u) / l) * Math.sin(turn), side[1] * s * Math.cos(turn) + ((c.v - a.v) / l) * Math.sin(turn)];
        const from: P = [mid.u + du * far, mid.v + dv * far, 0.92];
        const to: P = [mid.u, mid.v, 0.1 + (top + 0.1) / 2];
        // Into the light, with nobody's back in the way.
        const score = -0.35 * dv - 0.5 * Math.abs(turn + 0.22) - this.crowded(world, h, from, to, 'wick');
        if (score <= most) continue;
        most = score;
        best = { from, to, fov: 40, by: [-du * 0.1, -dv * 0.1, 0.01] };
      }
    return best as Angle;
  }

  /**
   * She has been standing in the square for some time when it gets here. From in front of her, wherever that is:
   * near enough to see what she thinks of each of them, and then as far off as it takes to get all of it in.
   */
  private near(world: World, h: Hero, n: number): Angle {
    const a = toTown(h.pos.x, h.pos.z);
    const said = world.country?.town.becoming?.said ?? [];
    const naming = said.length > 0 && n >= said.length;
    const on = said.slice(0, n + 1);
    const giant = naming ? on.find((s) => s.thing === 'giant') : undefined;
    if (giant && !on.some((s) => BULKY.has(s.thing))) {
      const [from, to]: [P, P] = [[a.u - 1.02, a.v + 1.85, 0.42], [a.u + 0.15, a.v - 5.2, 3.35]];
      if (this.crowded(world, h, from, [a.u, a.v, 1.2], '') < 1.2) return { ...NAMING_BOTH, from, to, lamp: [a.u + 2.2, a.v + 3, 2.6] };
    }
    const [wide, top] = reach(on);
    const fits = (tall: number): number => Math.max((tall + 0.25) / 2, (wide + 0.35) / WIDE) / Math.tan((40 * Math.PI) / 360);
    let off = naming ? clamp(fits(top) * 1.14, 4.6, 8.4) : clamp(fits(top) * 0.8, 3.4, 5.2);
    // And whoever that is behind her, who is a good deal taller and a little further off, and has to have somewhere to stand.
    const size = giant ? 2.4 * scaleOf(giant.size) : 0;
    const back = giant ? 1.4 + size * 0.36 : 0;
    let up = top;
    for (let i = 0; i < 4 && giant; i++) {
      up = Math.max(top, 1.35 + ((size * 1.7 - 1.35) * off) / (off + back));
      off = clamp(fits(up) * 1.06, 4.6, 8.8);
    }
    let best: Angle | null = null;
    let most = -Infinity;
    const f = { u: Math.sin(h.yaw), v: Math.cos(h.yaw) };
    // Which way she is facing, as the town would put it.
    const ahead = toTown(h.pos.x + f.u, h.pos.z + f.v);
    const face = Math.atan2(ahead.u - a.u, ahead.v - a.v);
    for (let i = 0; i < 16; i++)
      for (const share of [1, 0.84, 0.7]) {
        const turn = (i / 16) * Math.PI * 2;
        const d = face + turn;
        const far = Math.max(3.2, off * share);
        const from: P = [a.u + Math.sin(d) * far, a.v + Math.cos(d) * far, naming ? 2.1 : 1.25];
        const to: P = [a.u, a.v, naming ? 0.1 + up / 2 : Math.min(1.45 + (top - 1.8) * 0.2, 1.9)];
        const round = Math.abs(Math.atan2(Math.sin(turn), Math.cos(turn)));
        const want = naming ? 0.2 : 0.35 + 0.3 * (n % 2);
        const score = -0.55 * Math.abs(round - want) - (naming ? 1.6 : 0.5) * (1 - share) + (Math.sin(turn) > 0 === (n % 2 === 0) ? 0.12 : 0) - this.crowded(world, h, from, to, '') - (giant ? this.cramped(a.u - Math.sin(d) * back, a.v - Math.cos(d) * back, size * 0.34) : 0);
        if (score <= most) continue;
        most = score;
        best = { from, to, fov: 40, by: [-Math.sin(d) * 0.1, -Math.cos(d) * 0.1, 0.02] };
      }
    return best as Angle;
  }

  /** How far into the scenery anybody that size would be, standing there. */
  private cramped(u: number, v: number, girth: number): number {
    return 1.5 * Math.max(0, -6.2 - (u - girth), u + girth - 5.5, v + girth - 5.7, -6.4 - (v - girth));
  }

  /** What is wrong with standing there. */
  private crowded(world: World, h: Hero, from: P, to: P, but: string): number {
    const pos = world3(from);
    const { u, v } = { u: from[0], v: from[1] };
    let bad = 0;
    if (u < -7 || u > 5.4 || v > 6.2 || v < -6.6) bad += 4;
    // As far as that is concerned there is only the field.
    if (!room({ ...world, radius: 1e6 }, pos)) bad += 2.5;
    const eye = world3([to[0], to[1], 1.5]);
    if (blocked(world.solids, pos.x, pos.y, pos.z, eye.x, eye.y, eye.z, null)) bad += 2.5;
    for (const s of world.country?.souls ?? []) {
      if (s.act === 'gone' || s.key === but) continue;
      const along = ((s.pos.x - pos.x) * (h.pos.x - pos.x) + (s.pos.z - pos.z) * (h.pos.z - pos.z)) / Math.max(0.01, flat(pos, h.pos) ** 2);
      if (along < -0.1 || along > 0.92) continue;
      const by = Math.hypot(s.pos.x - lerp(pos.x, h.pos.x, along), s.pos.z - lerp(pos.z, h.pos.z, along));
      bad += 1.4 * (1 - smooth(by / (0.55 + 0.25 * (1 - along))));
    }
    return bad;
  }

  shot(): Take | null {
    return this.take;
  }
}
