// The six things this field can make of you, laid out as patterns for sewing.

import type { Baked } from '../sculpt/jobs.ts';
import { BONE } from '../sculpt/rig.ts';
import type { P3 } from '../sculpt/shape.ts';
import type { CryId } from '../sim/types.ts';
import { hash, noise3 } from './noise.ts';
import { mixTint, tint } from './palette.ts';
import { Pattern, type Hold, type Rgb } from './stitch.ts';

export const add = (a: P3, b: P3, k = 1): P3 => [a[0] + b[0] * k, a[1] + b[1] * k, a[2] + b[2] * k];
export const sub = (a: P3, b: P3): P3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
export const mul = (a: P3, k: number): P3 => [a[0] * k, a[1] * k, a[2] * k];
const dot = (a: P3, b: P3): number => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
export const cross = (a: P3, b: P3): P3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
export const norm = (a: P3): P3 => mul(a, 1 / (Math.hypot(a[0], a[1], a[2]) || 1));
export const mix = (a: number, b: number, t: number): number => a + (b - a) * t;
const lerp3 = (a: Rgb, b: Rgb, t: number): Rgb => [mix(a[0], b[0], t), mix(a[1], b[1], t), mix(a[2], b[2], t)];
export const sat = (v: number): number => Math.max(0, Math.min(1, v));

/** The colours each of them was sewn in. */
export const THREAD: Record<CryId, readonly Rgb[]> = {
  fire: [tint('goldPale', 1.2), mixTint('gold', 'madderBright', 0.5, 1.3), tint('madderBright', 1.1)],
  wings: [tint('oatPale', 1.1), tint('gold', 1.2), tint('indigoPale', 1.2)],
  horns: [tint('goldPale', 1.1), tint('madderBright', 1.1), tint('moss', 1.5)],
  giant: [tint('gold', 1.25), tint('indigoPale', 1.3), tint('madderBright', 1.1)],
  arms: [tint('oatPale', 1.1), tint('madderBright', 1.1), tint('indigoPale', 1.3)],
  crows: [tint('indigoPale', 1.1), tint('crow', 1.2), tint('oatPale', 0.9)],
  iron: [mixTint('ironWorn', 'indigoPale', 0.3, 1.3), mixTint('iron', 'indigoDeep', 0.3, 1.5), mixTint('gold', 'goldPale', 0.5, 1.2)],
  ghost: [mixTint('oatPale', 'indigoPale', 0.34, 1.02), mixTint('indigoPale', 'oatPale', 0.36, 0.86), mixTint('indigoPale', 'sage', 0.3, 0.6)],
  water: [mixTint('indigoPale', 'oatPale', 0.45, 1.15), mixTint('indigo', 'indigoPale', 0.3, 1.1), tint('oatPale', 1.12)],
  twin: [mixTint('madder', 'madderBright', 0.45, 1.05), mixTint('oat', 'oatmeal', 0.4, 0.98), tint('goldPale', 1.05)],
};

/** How threadbare a lie gets before it begins to lose its shape. */
export const FRAY = 0.42;
const TAU = Math.PI * 2;

interface Spine {
  p: P3;
  side: P3;
  n: P3;
}

interface Leaf {
  spine: (v: number) => Spine;
  length: number;
  /** Half the width at each height. */
  wide: (v: number) => number;
  cup?: number;
  gap: number;
  len: number;
  /** Angle of the stitches out from the spine. 0 runs along it. */
  slant?: number;
  color: (u: number, v: number) => Rgb;
  glow?: (u: number, v: number) => number;
  cloth: Rgb;
  ord: (v: number) => number;
  hold: (v: number) => Hold;
  flutter?: (v: number) => number;
  /** It has something else on the back of it. Otherwise it is the same from either side. */
  lined?: boolean;
  edge?: Rgb;
  edgeWidth?: number;
  thick?: number;
  steps?: number;
  /** How far the gold sticks out past the edge of it, for something said with a good will. */
  gilt?: number;
  /** And how far up it that begins, if it isn't at the bottom. */
  giltFrom?: number;
}

/** The gold that goes round things people are grateful for. */
export const GILT: Rgb = tint('goldPale', 1.5);

/** A feather, a flame, a thorn: something long with a middle and two edges. */
/** Blanket stitch along a line, in gold: a cord, and little bars standing out from it, one long and two short. It only goes on with a good word. */
export function edging(o: Pattern, path: (v: number) => P3, out: (v: number) => P3, face: (v: number) => P3, size: number, ord: (v: number) => number, hold: (v: number) => Hold, color: Rgb = GILT): void {
  const long = lengthOf(path);
  const n = Math.max(3, Math.round(long / (size * 0.64)));
  o.gilt = true;
  for (let i = 0; i < n; i++) {
    const v = (i + 0.5) / n;
    const [p, d, q] = [path(v), out(v), face(v)];
    const l = size * (i % 3 === 0 ? 1.25 : 0.72);
    const t = norm(sub(path(Math.min(1, v + 0.01)), path(Math.max(0, v - 0.01))));
    o.stitch(add(add(p, d, l * 0.42), q, 0.006), mul(d, l), q, size * 0.34, color, 0.55, ord(v), hold(v));
    o.stitch(add(p, q, 0.009), mul(t, (long / n) * 1.3), q, size * 0.4, GILT, 0.5, ord(v), hold(v));
  }
  o.gilt = false;
}

/** A star, in the air or on whatever is behind it, that nobody will see unless it is well meant. */
export function sparkle(o: Pattern, p: P3, face: P3, size: number, ord: number, hold: Hold, color: Rgb = GILT): void {
  const x = norm(cross(Math.abs(face[1]) > 0.8 ? [1, 0, 0] : [0, 1, 0], face));
  const y = cross(face, x);
  o.gilt = true;
  for (let k = 0; k < 4; k++) {
    const a = (k / 4) * Math.PI;
    o.stitch(add(p, face, 0.0014 * k), mul(add(mul(x, Math.sin(a)), y, Math.cos(a)), size * (k & 1 ? 0.6 : 1)), face, size * 0.15, color, 0.8, ord, hold);
  }
  o.gilt = false;
}

export function leaf(o: Pattern, l: Leaf): void {
  const cup = l.cup ?? 0;
  const at = (a: number, v: number): { p: P3; n: P3; t: P3; side: P3 } => {
    const s = l.spine(v);
    const w = Math.max(1e-3, l.wide(v));
    const u = a / w;
    const e = 0.012;
    const s2 = l.spine(Math.min(1, v + e));
    const s1 = l.spine(Math.max(0, v - e));
    const t = norm(sub(s2.p, s1.p));
    const p = add(add(s.p, s.side, a), s.n, cup * u * u * w);
    const n = norm(add(s.n, s.side, -2 * cup * u));
    return { p, n, t, side: s.side };
  };
  const fl = l.flutter ?? (() => 0);
  const glow = l.glow ?? (() => 0.12);
  const thick = l.thick ?? 1.5;
  o.lined = l.lined ?? false;
  const put = (lane: number, a: number, v: number, along: number, out: number, len: number, width: number, c: Rgb, g: number, lift = 0): void => {
    const q = at(a, v);
    const d = norm(add(mul(q.t, along), q.side, out));
    const j = 0.92 + 0.2 * hash(o.count * 3 + 1);
    o.thread = lane;
    o.stitch(add(q.p, q.n, 0.004 + lift), mul(d, len * j), q.n, width, [c[0] * j, c[1] * j, c[2] * j], g, l.ord(v), l.hold(v), fl(v));
    o.thread = -1;
  };
  const slant = l.slant ?? 0;
  const most = Math.max(...[0.1, 0.25, 0.4, 0.55, 0.7, 0.85].map(l.wide));
  if (slant === 0) {
    const lanes = Math.ceil(most / l.gap);
    const first = o.fresh(lanes * 2 + 1);
    for (let i = -lanes; i <= lanes; i++) {
      const lane = first + i + lanes;
      const a = i * l.gap;
      const step = (l.len * 0.84) / l.length;
      for (let v = ((i & 1 ? 0.5 : 0) + 0.25) * step; v < 1; v += step) {
        const w = l.wide(v);
        if (Math.abs(a) > w - l.gap * 0.3) continue;
        put(lane, a, v, 1, 0, l.len, l.gap * thick, l.color(a / w, v), glow(a / w, v));
      }
    }
  } else {
    const c = Math.cos(slant);
    const s = Math.sin(slant);
    const rise = l.gap / s / l.length;
    // One thread to a side, up one barb and down the next.
    const first = o.fresh(2);
    for (const m of [-1, 1]) {
      const lane = first + (m > 0 ? 1 : 0);
      let k = 0;
      for (let v0 = -most / Math.tan(slant) / l.length; v0 < 1; v0 += rise, k++) {
        const barb: (readonly [number, number, number])[] = [];
        for (let j = (k & 1) * 0.5 + 0.35; j < 60; j++) {
          const d = j * l.len * 0.84;
          const v = v0 + (d * c) / l.length;
          const a = d * s;
          if (a > most || v >= 1) break;
          if (v < 0) continue;
          const w = l.wide(v);
          if (a > w - l.gap * 0.35) continue;
          barb.push([a, v, w]);
        }
        if (k & 1) barb.reverse();
        for (const [a, v, w] of barb) put(lane, m * a, v, c, m * s, l.len, l.gap * thick, l.color((m * a) / w, v), glow((m * a) / w, v));
      }
    }
  }
  if (l.edge) {
    // A cord couched down along both edges, and a rib up the middle.
    const n = Math.max(5, Math.round((l.length * 1.05) / (l.len * 0.8)));
    const ew = l.edgeWidth ?? l.gap * 1.5;
    const first = o.fresh(3);
    o.tacking = true;
    for (let i = 0; i < n; i++) {
      const v = (i + 0.5) / n;
      const w = l.wide(v);
      const dw = (l.wide(Math.min(1, v + 0.02)) - l.wide(Math.max(0, v - 0.02))) / (0.04 * l.length);
      for (const m of [-1, 1]) put(first + (m > 0 ? 1 : 0), m * w, v, 1, m * dw, (l.length / n) * 1.7 * Math.min(3, Math.hypot(1, dw)), ew, l.edge, glow(m, v) + 0.06, 0.004);
      if (slant > 0 && v < 0.93) put(first + 2, 0, v, 1, 0, (l.length / n) * 1.25, ew * 0.9, l.edge, glow(0, v) + 0.06, 0.007);
    }
    o.tacking = false;
  }
  if (l.gilt) {
    // Blanket stitch: a cord along the edge, and a little bar out from it, over and over, longer and shorter.
    o.gilt = true;
    const n = Math.max(4, Math.round(l.length / (l.gilt * 0.62)));
    for (const m of [-1, 1])
      for (let i = 0; i < n; i++) {
        const v = (i + 0.5) / n;
        const w = l.wide(v);
        if (w < l.gilt * 0.24 || v < (l.giltFrom ?? 0)) continue;
        const q = at(m * w, v);
        const out = l.gilt * (i % 3 === 0 ? 1.25 : 0.72);
        const d = norm(add(mul(q.side, m), q.t, 0.35));
        o.stitch(add(add(q.p, d, out * 0.42), q.n, 0.006), mul(d, out), q.n, l.gilt * 0.34, GILT, 0.55, l.ord(v), l.hold(v), fl(v));
        o.stitch(add(q.p, q.n, 0.009), mul(q.t, (l.length / n) * 1.3), q.n, l.gilt * 0.4, GILT, 0.5, l.ord(v), l.hold(v), fl(v));
      }
    o.gilt = false;
  }
  o.lined = false;
  // Dark cloth underneath, or you can see straight through.
  const rows = l.steps ?? Math.max(5, Math.round(l.length / 0.14));
  const cols = [-1, -0.5, 0, 0.5, 1];
  const ids: number[][] = [];
  for (let j = 0; j <= rows; j++) {
    const v = j / rows;
    const w = l.wide(v);
    ids.push(
      cols.map((u) => {
        const q = at(u * w * 0.985, v);
        return o.cloth(q.p, q.n, l.cloth, l.ord(v) + 0.015, l.hold(v), fl(v));
      }),
    );
  }
  for (let j = 0; j < rows; j++)
    for (let i = 0; i < cols.length - 1; i++) {
      const a = (ids[j] as number[])[i] as number;
      const b = (ids[j] as number[])[i + 1] as number;
      const c = (ids[j + 1] as number[])[i] as number;
      const d = (ids[j + 1] as number[])[i + 1] as number;
      o.tri(a, b, d);
      o.tri(a, d, c);
    }
}

interface Tube {
  /** False for something sewn at arm's length, where they would be rings of yellow wire. */
  guides?: boolean;
  path: (v: number) => P3;
  length: number;
  radius: (v: number) => number;
  gap: number;
  len: number;
  /** How far round a stitch leans as it runs along. */
  spiral?: number;
  color: (a: number, v: number) => Rgb;
  glow?: number | ((a: number, v: number) => number);
  cloth: Rgb;
  ord: (v: number) => number;
  hold: (v: number) => Hold;
  up?: P3;
  sides?: number;
  steps?: number;
  thick?: number;
  /** How flat it is: one for round. */
  squash?: number;
  /** Bands of gold round it, this far apart, for something said with a good will. */
  gilt?: number;
  /** Wound round it, like a cord round the handle of something, and not laid along it. */
  wound?: boolean;
}

export function tube(o: Pattern, t: Tube): void {
  const up = t.up ?? [0, 0, 1];
  const lit = (a: number, v: number): number => (typeof t.glow === 'function' ? t.glow(a, v) : (t.glow ?? 0.12));
  const at = (a: number, v: number, off = 0): { p: P3; n: P3; t: P3; r: number } => {
    const e = 0.02;
    const dir = norm(sub(t.path(Math.min(1, v + e)), t.path(Math.max(0, v - e))));
    const side = norm(cross(dir, up));
    const top = cross(side, dir);
    const f = t.squash ?? 1;
    const n = norm(add(mul(side, Math.cos(a) * f), top, Math.sin(a)));
    const r = t.radius(v) + off;
    return { p: add(add(t.path(v), side, Math.cos(a) * r), top, Math.sin(a) * r * f), n, t: dir, r: f === 1 ? r : 0 };
  };
  if (t.wound) {
    // Three threads, one after another, all the way up.
    const turns = Math.ceil(t.length / t.gap);
    const first = o.fresh(3);
    for (let j = 0; j < turns; j++) {
      const v = (j + 0.5) / turns;
      o.thread = first + (j % 3);
      const n = Math.max(3, Math.round((Math.PI * 2 * t.radius(v)) / (t.len * 0.84)));
      for (let i = 0; i < n; i++) {
        const a = ((i + (j % 2) * 0.5) / n) * Math.PI * 2;
        const q = at(a, v + i / n / turns, 0.002);
        const j2 = 0.9 + 0.22 * hash(o.count * 3 + 2);
        const c = t.color(a, v);
        // It climbs as it goes, or it would only ever go round.
        const lean = add(cross(q.n, q.t), q.t, t.gap / Math.max(0.01, Math.PI * 2 * q.r));
        o.stitch(q.p, mul(norm(lean), Math.min(t.len, q.r * 2.1 + 0.004) * j2), q.n, t.gap * (t.thick ?? 1.5), [c[0] * j2, c[1] * j2, c[2] * j2], lit(a, v), t.ord(v), t.hold(v), 0, q.r);
      }
    }
  }
  const most = Math.max(...[0, 0.25, 0.5, 0.75, 1].map(t.radius));
  const lanes = Math.max(3, Math.round((Math.PI * 2 * most) / t.gap));
  const step = (t.len * 0.84) / t.length;
  const first = o.fresh(lanes);
  for (let i = 0; i < (t.wound ? 0 : lanes); i++) {
    o.thread = first + i;
    for (let v = ((i & 1 ? 0.5 : 0) + 0.3) * step; v < 1; v += step) {
      const share = t.radius(v) / most;
      if (Math.floor((i + 1) * share) === Math.floor(i * share)) continue;
      const a = (i / lanes) * Math.PI * 2 + (t.spiral ?? 0) * v * t.length;
      const q = at(a, v, 0.002);
      const lean = add(q.t, cross(q.n, q.t), (t.spiral ?? 0) * t.radius(v) * -1);
      const j = 0.9 + 0.22 * hash(o.count * 3 + 2);
      const c = t.color(a, v);
      o.stitch(q.p, mul(norm(lean), t.len * j), q.n, t.gap * (t.thick ?? 1.5), [c[0] * j, c[1] * j, c[2] * j], lit(a, v), t.ord(v), t.hold(v), 0, q.r);
    }
  }
  if (o.fray > 0 && t.guides !== false) {
    // Where the sides of it are to go, in gold. The rest is sewn over the top of them.
    const n = Math.max(3, Math.round(t.length / 0.06));
    const sides = o.fresh(2);
    o.tacking = o.guide = true;
    for (const m of [0, 1]) {
      o.thread = sides + m;
      for (let i = 0; i < n; i++) {
        const v = (i + 0.5) / n;
        const q = at(m * Math.PI, v, -0.004);
        o.stitch(q.p, mul(q.t, (t.length / n) * 1.45), q.n, Math.min(0.013, t.gap), GILT, 0.5, t.ord(v), t.hold(v), 0, q.r);
      }
    }
    o.tacking = o.guide = false;
  }
  o.thread = -1;
  if (t.gilt) {
    o.gilt = true;
    for (let v = (0.5 * t.gilt) / t.length; v < 1; v += t.gilt / t.length) {
      const r = t.radius(v);
      const n = Math.max(6, Math.round((r * Math.PI * 2) / 0.022));
      for (let i = 0; i < n; i++) {
        const q = at((i / n) * Math.PI * 2, v, 0.008);
        // Round it, and every third one stands up like a bead.
        o.stitch(q.p, mul(cross(q.n, q.t), ((r * Math.PI * 2) / n) * 1.5), q.n, 0.017, GILT, 0.55, t.ord(v), t.hold(v), 0, q.r);
        if (i % 2 === 0) o.stitch(add(q.p, q.n, 0.004), mul(q.t, 0.05), q.n, 0.013, GILT, 0.6, t.ord(v), t.hold(v), 0, q.r);
      }
    }
    o.gilt = false;
  }
  const sides = t.sides ?? 7;
  const rows = t.steps ?? Math.max(2, Math.round(t.length / 0.12));
  const ids: number[][] = [];
  for (let j = 0; j <= rows; j++) {
    const v = j / rows;
    ids.push(Array.from({ length: sides }, (_, i) => {
      const q = at((i / sides) * Math.PI * 2, v, -0.001);
      return o.cloth(q.p, q.n, t.cloth, t.ord(v) + 0.02, t.hold(v), 0, q.r);
    }));
  }
  for (let j = 0; j < rows; j++)
    for (let i = 0; i < sides; i++) {
      const a = (ids[j] as number[])[i] as number;
      const b = (ids[j] as number[])[(i + 1) % sides] as number;
      const c = (ids[j + 1] as number[])[i] as number;
      const d = (ids[j + 1] as number[])[(i + 1) % sides] as number;
      o.tri(a, b, d);
      o.tri(a, d, c);
    }
}

export const through = (pts: readonly P3[]): ((v: number) => P3) => {
  // Catmull-Rom, so that a few points make a branch.
  const n = pts.length - 1;
  return (v) => {
    const x = sat(v) * n;
    const i = Math.min(n - 1, Math.floor(x));
    const t = x - i;
    const p1 = pts[i] as P3;
    const p2 = pts[i + 1] as P3;
    const p0 = pts[i - 1] ?? add(p1, sub(p2, p1), -1);
    const p3 = pts[i + 2] ?? add(p2, sub(p2, p1));
    const f = (k: 0 | 1 | 2): number => 0.5 * (2 * p1[k] + (p2[k] - p0[k]) * t + (2 * p0[k] - 5 * p1[k] + 4 * p2[k] - p3[k]) * t * t + (3 * p1[k] - p0[k] - 3 * p2[k] + p3[k]) * t * t * t);
    return [f(0), f(1), f(2)];
  };
};

export const lengthOf = (f: (v: number) => P3, n = 24): number => {
  let l = 0;
  for (let i = 0; i < n; i++) {
    const d = sub(f((i + 1) / n), f(i / n));
    l += Math.hypot(d[0], d[1], d[2]);
  }
  return l;
};

/** A spine through some points, lying as flat as it can to `face`. */
export const spineOf = (pts: readonly P3[], face: P3): { spine: (v: number) => Spine; length: number } => {
  const f = through(pts);
  return {
    length: lengthOf(f),
    spine: (v) => {
      const e = 0.02;
      const t = norm(sub(f(Math.min(1, v + e)), f(Math.max(0, v - e))));
      const n = norm(sub(face, mul(t, dot(face, t))));
      return { p: f(v), side: cross(t, n), n };
    },
  };
};

// ------------------------------------------------------------------ fire

/** Three fires, one inside another: red at the outside, pale at the heart. Which of them a tongue belongs to is what colour it is. */
type Depth = 0 | 1 | 2;

interface Tongue {
  at: P3;
  l: number;
  /** Half its width, where it is widest. */
  w: number;
  /** How far over the point of it goes, as a share of its length. */
  lean: number;
  curl: number;
  depth: Depth;
  hold: Hold;
  start: number;
  /** Bigger than one for bigger stitches. */
  coarse?: number;
  /** One that has come right away from the rest: round at the bottom. */
  loose?: boolean;
}

/**
 * Something that sews tongues of flame on to a pattern: broad at the hip, bent one way and then the other, and
 * drawn out to a point. They face +z. Only the outermost have a gold cord round them. Real fire has no outline.
 */
function flameOn(o: Pattern): (t: Tongue) => void {
  const pale = tint('goldPale', 1.25);
  const gold = tint('gold', 1.3);
  const amber = mixTint('gold', 'madderBright', 0.32, 1.35);
  const orange = mixTint('gold', 'madderBright', 0.66, 1.3);
  const red = tint('madderBright', 1.05);
  const deep = tint('madderBright', 0.62);
  const cord = mixTint('goldPale', 'gold', 0.55, 1.05);
  const bands: readonly (readonly [Rgb, Rgb, Rgb, number])[] = [
    [orange, red, deep, 0.62],
    [amber, orange, red, 0.9],
    [pale, gold, amber, 1.3],
  ];
  const under: readonly Rgb[] = [tint('madderDeep', 0.7), mixTint('madderBright', 'gold', 0.2, 0.6), mixTint('gold', 'madderBright', 0.4, 0.8)];
  return (t) => {
    const k = t.coarse ?? 1;
    const bend = (v: number, by: number): P3 => [t.at[0] + t.l * (t.lean * v ** 1.4 + t.curl * by), t.at[1] + t.l * v, t.at[2]];
    const s = spineOf([bend(0, 0), bend(0.2, 0.07), bend(0.42, 0.045), bend(0.63, -0.055), bend(0.83, -0.04), bend(1, 0.09)], [0, 0, 1]);
    const [inner, middle, outer, hot] = bands[t.depth] as readonly [Rgb, Rgb, Rgb, number];
    leaf(o, {
      ...s,
      wide: (v) => {
        const hip = t.loose ? Math.sin(Math.min(1, v / 0.3) * 1.5708) ** 0.7 : 0.62 + 0.38 * Math.sin(Math.min(1, v / 0.26) * 1.5708);
        return t.w * hip * (v < 0.26 ? 1 : (1 - (v - 0.26) / 0.74) ** 0.94) + 0.003;
      },
      cup: 0.26,
      gap: 0.0165 * k,
      len: 0.092 * k,
      color: (u, v) => {
        const x = Math.max(Math.abs(u) * (0.55 + 0.45 * sat(v * 2.6)), v * 1.02);
        return x < 0.44 ? inner : x < 0.76 ? middle : outer;
      },
      glow: (u, v) => hot * mix(1, 0.55, sat(Math.max(Math.abs(u), v))),
      cloth: under[t.depth] as Rgb,
      ord: (v) => t.start + (0.985 - t.start) * (0.06 + 0.94 * v),
      hold: () => t.hold,
      flutter: (v) => 0.085 * v ** 1.6 * Math.min(1.5, t.l),
      ...(t.depth === 0 ? { edge: cord, edgeWidth: 0.0145 * k, ...(t.loose ? {} : { gilt: 0.085, giltFrom: 0.3 }) } : {}),
    });
  };
}

/** Clumps in the front of a wave of flame, one bone each, each facing whoever is looking. */
export const FRONT = 11;

export function flameFront(): Pattern {
  const o = new Pattern();
  const flame = flameOn(o);
  for (let i = 0; i < FRONT; i++) {
    const h = (k: number): number => hash(i * 5 + k);
    const m = i % 2 ? 1 : -1;
    const hold = { a: i };
    // A tall one, and the hotter ones running in front of it.
    flame({ at: [m * -0.04, -0.05, -0.12], l: 1.42 + 0.5 * h(2), w: 0.2, lean: (h(1) - 0.5) * 0.22, curl: m, depth: 0, hold, start: 0.02, coarse: 1.4 });
    flame({ at: [m * 0.2, -0.05, -0.04], l: 0.86 + 0.3 * h(3), w: 0.155, lean: m * 0.12, curl: -m, depth: 1, hold, start: 0.06, coarse: 1.3 });
    flame({ at: [m * 0.02, -0.05, 0.05], l: 0.58 + 0.2 * h(4), w: 0.12, lean: 0, curl: m, depth: 2, hold, start: 0.1, coarse: 1.2 });
  }
  return o;
}

/**
 * The ground, gathered up into a welt all round where something came down on it: three bands of satin, laid close,
 * with a cord between them and points round the outside. One unit across. Or only the feathers of it, if it was only air.
 */
export function ripple(colors: readonly Rgb[], glow: number, air = false): Pattern {
  const o = new Pattern();
  const [inner, crest, outer] = [colors[0], colors[1 % colors.length], colors[2 % colors.length]] as [Rgb, Rgb, Rgb];
  const cloth: Rgb = tint('indigoDeep', 0.3);
  const POINTS = 26;
  /** How far in or out the edge of a band is, just there. */
  const point = (a: number): number => Math.abs((((a / (Math.PI * 2)) * POINTS) % 1) - 0.5) * 2;
  // It goes up steeply on the inside and rolls away down the outside, like a wave that is on its way out.
  const high = (r: number): number => 0.012 + 0.125 * Math.sin(Math.PI * sat((r - 0.4) / 0.62) ** 0.72);
  const at = (a: number, r: number, up = 0): P3 => [Math.sin(a) * r, high(r) + up, Math.cos(a) * r];
  const over = (a: number, r: number): P3 => {
    const slope = (high(r + 0.01) - high(r - 0.01)) / 0.02;
    return norm([-Math.sin(a) * slope, 1, -Math.cos(a) * slope]);
  };
  // What is nearest to where it came down goes first, and the points last of all.
  const ord = (r: number): number => 0.94 * (1 - sat((r - 0.4) / 0.66)) + 0.03;
  const edge = (a: number): number => 0.86 + 0.19 * point(a) ** 0.8;
  const band = (from: (a: number) => number, to: (a: number) => number, c: Rgb, wide: number): void => {
    const n = Math.round((Math.PI * (from(0.1) + to(0.1))) / wide);
    for (let i = 0; i < n; i++) {
      const a = ((i + 0.3 * hash(i * 3 + n)) / n) * Math.PI * 2;
      const [r0, r1] = [from(a), to(a)];
      const [p, q] = [at(a, r0), at(a, r1)];
      const m = (r0 + r1) / 2;
      const j = 0.82 + 0.34 * hash(i * 7 + n);
      o.stitch(mul(add(p, q), 0.5), mul(sub(q, p), 1.06), over(a, m), wide * 1.5, [c[0] * j, c[1] * j, c[2] * j], glow, ord(m), { a: 0 });
    }
  };
  if (air) {
    // Feather by feather: a pale one, a blue one, a gold one, each with its barbs laid out from the quill.
    const FEATHERS = 32;
    const quill = tint('goldPale', 1.1);
    for (let i = 0; i < FEATHERS; i++) {
      const a = ((i + 0.24 * (hash(i * 5) - 0.5)) / FEATHERS) * Math.PI * 2;
      const c = [outer, inner, outer, inner, crest][i % 5] as Rgb;
      const [from, to] = [0.66 + 0.03 * hash(i * 3), 0.93 + 0.13 * hash(i * 7)];
      const lean = 0.16 + 0.05 * hash(i * 11);
      const turn = (u: number): number => a + lean * u * u;
      const BARBS = 9;
      for (let k = 0; k < BARBS; k++) {
        const u = (k + 0.5) / BARBS;
        const r = from + (to - from) * u;
        const wide = 0.064 * Math.sin(Math.PI * (0.16 + 0.8 * u)) ** 0.7;
        const j = 0.8 + 0.36 * hash(i * 13 + k);
        for (const s of [1, -1]) {
          const p = at(turn(u), r);
          const q = at(turn(u) + (s * wide) / r, r + wide * 0.75);
          o.stitch(mul(add(p, q), 0.5), sub(q, p), over(a, r), 0.03, [c[0] * j, c[1] * j, c[2] * j], glow, ord(r), { a: 0 });
        }
        if (k % 2 === 0) o.stitch(at(turn(u), r, 0.008), sub(at(turn(u + 0.2), r + (to - from) * 0.2), at(turn(u), r)), over(a, r), 0.015, quill, glow * 1.4, ord(r), { a: 0 });
      }
    }
    return o;
  }
  band(() => 0.43, () => 0.59, inner, 0.034);
  band(() => 0.585, () => 0.735, crest, 0.036);
  band(() => 0.73, edge, outer, 0.038);
  const cord = (r: number, c: Rgb): void => {
    const n = Math.round((r * Math.PI * 2) / 0.075);
    for (let i = 0; i < n; i++) {
      const a = (i / n) * Math.PI * 2;
      o.stitch(at(a, r, 0.012), [Math.cos(a) * 0.085, 0.004 * (i & 1 ? 1 : -1), -Math.sin(a) * 0.085], over(a, r), 0.026, c, glow * 1.3, ord(r), { a: 0 });
    }
  };
  cord(0.588, tint('goldPale', 1.1));
  cord(0.732, tint('goldPale', 1.1));
  const SPOKES = POINTS * 2;
  const rings = [0.42, 0.5, 0.6, 0.72, 0.85, 1];
  const ids = rings.map((r, k) =>
    Array.from({ length: SPOKES }, (_, i) => {
      const a = (i / SPOKES) * Math.PI * 2;
      const w = k === rings.length - 1 ? edge(a) + 0.012 : r;
      return o.cloth(at(a, w, -0.012), over(a, w), cloth, ord(w), { a: 0 });
    }),
  );
  for (let k = 0; k < rings.length - 1; k++)
    for (let i = 0; i < SPOKES; i++) {
      const [a, b] = [(ids[k] as number[])[i] as number, (ids[k] as number[])[(i + 1) % SPOKES] as number];
      const [c, d] = [(ids[k + 1] as number[])[i] as number, (ids[k + 1] as number[])[(i + 1) % SPOKES] as number];
      o.tri(a, c, d);
      o.tri(a, d, b);
    }
  return o;
}

/** How many of them have come right away. They are the last in the list. */
export const SPARKS = 6;

/** One tongue of the fire she stands in. */
export interface Lick extends Omit<Tongue, 'hold'> {
  /**
   * What it is fast to. Most of them are fast to nothing but the place where she is: `at` is how far to the right
   * of her, how high, and how far this side of her, for whoever happens to be looking.
   */
  on: number | null;
}

/**
 * She burns the way saints do in old pictures, with the whole of the fire behind her, whichever way round they
 * look at her. The player looks at her back all night, and her face is the point of it.
 */
export const LICKS: readonly Lick[] = (() => {
  const list: Lick[] = [];
  const put = (depth: Depth, x: number, y: number, l: number, w: number, lean: number, curl: number, start: number): void => {
    list.push({ on: null, at: [x, y, [-0.36, -0.27, -0.19][depth] as number], l, w, lean, curl, depth, start, coarse: [1.25, 1.12, 1][depth] as number });
  };
  // The great red ones, which are the shape of it.
  put(0, 0.05, 1.02, 2.2, 0.27, 0.03, 1, 0.16);
  put(0, -0.27, 0.78, 1.9, 0.25, -0.07, 1, 0.1);
  put(0, 0.31, 0.74, 1.72, 0.25, 0.1, -1, 0.12);
  put(0, -0.45, 0.46, 1.42, 0.22, -0.15, -1, 0.08);
  put(0, 0.48, 0.42, 1.6, 0.22, 0.13, 1, 0.06);
  put(0, -0.5, 0.2, 1.08, 0.19, -0.26, 1, 0.05);
  put(0, 0.51, 0.18, 0.94, 0.19, 0.3, -1, 0.05);
  // Orange, inside those.
  put(1, -0.12, 1.12, 1.62, 0.2, -0.05, -1, 0.2);
  put(1, 0.17, 1.08, 1.4, 0.19, 0.08, 1, 0.22);
  put(1, -0.33, 0.7, 1.28, 0.18, -0.12, 1, 0.16);
  put(1, 0.36, 0.64, 1.12, 0.18, 0.15, -1, 0.16);
  put(1, -0.42, 0.28, 0.92, 0.16, -0.18, -1, 0.12);
  put(1, 0.42, 0.24, 1.0, 0.16, 0.16, 1, 0.12);
  // And next to her, what is nearly white.
  put(2, 0.03, 1.3, 1.02, 0.15, 0.02, 1, 0.3);
  put(2, -0.24, 1.0, 0.94, 0.14, -0.1, 1, 0.26);
  put(2, 0.25, 0.96, 0.84, 0.14, 0.12, -1, 0.26);
  put(2, -0.35, 0.5, 0.7, 0.125, -0.12, -1, 0.22);
  put(2, 0.36, 0.46, 0.78, 0.125, 0.1, 1, 0.22);
  put(2, -0.34, 0.12, 0.5, 0.11, -0.16, 1, 0.18);
  put(2, 0.35, 0.1, 0.46, 0.11, 0.2, -1, 0.18);
  // Little ones all round the hem, and one or two up each sleeve, that go where her clothes go.
  for (let i = 0; i < 8; i++) {
    const a = ((i + 0.5) / 8) * Math.PI * 2;
    const [x, z] = [Math.sin(a), Math.cos(a)];
    const on = z < 0 ? (x > 0 ? BONE.coatBL : BONE.coatBR) : x > 0 ? BONE.coatFL : BONE.coatFR;
    list.push({ on, at: [x * 0.36, 0.26 + 0.04 * (i & 1), z * 0.33 - 0.03], l: 0.34 + 0.12 * hash(i + 3), w: 0.072, lean: 0, curl: i & 1 ? 1 : -1, depth: i % 3 === 0 ? 1 : 2, start: 0.34 + 0.02 * i });
  }
  for (const m of [1, -1]) {
    const L = m > 0;
    list.push({ on: L ? BONE.armL : BONE.armR, at: [m * 0.29, 1.21, -0.04], l: 0.5, w: 0.085, lean: 0, curl: m, depth: 1, start: 0.4 });
    list.push({ on: L ? BONE.foreL : BONE.foreR, at: [m * 0.4, 1.07, -0.02], l: 0.42, w: 0.075, lean: 0, curl: -m, depth: 2, start: 0.44 });
    list.push({ on: L ? BONE.foreL : BONE.foreR, at: [m * 0.49, 0.94, 0.0], l: 0.36, w: 0.066, lean: 0, curl: m, depth: 1, start: 0.48 });
  }
  // Bits of it that have come away and are going up by themselves.
  for (let i = 0; i < SPARKS; i++) put((i % 3 === 2 ? 1 : 0) as Depth, (i % 2 ? 1 : -1) * (0.12 + 0.62 * hash(i * 3 + 1)), 1.95 + 0.7 * hash(i * 5 + 2), 0.3 + 0.16 * hash(i + 9), 0.062, 0.1, i % 2 ? 1 : -1, 0.62 + 0.05 * i);
  return list.map((l, i) => (i >= list.length - SPARKS ? { ...l, loose: true, coarse: 0.85 } : l));
})();

export function flames(): Pattern {
  const o = new Pattern();
  o.fray = FRAY;
  const flame = flameOn(o);
  // Each has a bone of its own, so that they always burn upwards, whatever her sleeves are doing.
  LICKS.forEach((k, i) => flame({ ...k, hold: { a: i } }));
  return o;
}

// ------------------------------------------------------------------ antlers

export function antlers(): Pattern {
  const o = new Pattern();
  o.fray = FRAY;
  const bone = mixTint('timberPale', 'oatPale', 0.45, 1.15);
  const base = mixTint('bark', 'timberPale', 0.45, 1.0);
  const tip = tint('goldPale', 1.15);
  const red = tint('madderBright', 0.95);
  const dark = tint('madderDeep', 0.3);
  const hold = (): Hold => ({ a: BONE.head });
  const branch = (pts: P3[], r0: number, r1: number, from: number, to: number): void => {
    const path = through(pts);
    const length = lengthOf(path);
    tube(o, {
      path,
      length,
      radius: (v) => mix(r0, r1, v ** 0.8) * (1 + 0.1 * Math.sin(v * length * 34)),
      gap: 0.0125,
      len: 0.062,
      spiral: 3.2,
      // Dark at the burr, white at the points, and a thread of madder going round and round.
      color: (a, v) => (v > 1 - 0.14 / length ? tip : Math.sin(v * length * 15 + a) > 0.86 ? red : r0 > 0.05 && v < 0.12 ? base : bone),
      glow: 0.2,
      cloth: dark,
      ord: (v) => mix(from, to, v),
      hold,
      sides: 6,
    });
  };
  for (const m of [1, -1]) {
    const s = (x: number, y: number, z: number): P3 => [m * x, y, z];
    branch([s(0.055, 1.6, 0.03), s(0.16, 1.82, -0.05), s(0.44, 2.04, -0.13), s(0.7, 2.34, -0.06), s(0.74, 2.74, 0.1), s(0.62, 3.02, 0.2)], 0.06, 0.016, 0.02, 0.96);
    // Tines, each off the beam and up.
    branch([s(0.12, 1.75, -0.02), s(0.16, 1.86, 0.18), s(0.2, 2.08, 0.32)], 0.04, 0.011, 0.24, 0.5);
    branch([s(0.36, 1.99, -0.11), s(0.4, 2.14, 0.08), s(0.36, 2.42, 0.19)], 0.04, 0.011, 0.36, 0.68);
    branch([s(0.62, 2.24, -0.09), s(0.86, 2.36, -0.12), s(1.04, 2.62, -0.06)], 0.039, 0.011, 0.5, 0.82);
    branch([s(0.73, 2.5, 0.0), s(0.94, 2.72, 0.02), s(1.0, 2.99, 0.1)], 0.034, 0.01, 0.62, 0.9);
    branch([s(0.72, 2.6, 0.04), s(0.54, 2.74, 0.02), s(0.42, 2.98, 0.0)], 0.032, 0.01, 0.68, 0.94);
    branch([s(0.24, 1.9, -0.08), s(0.2, 2.06, -0.2), s(0.26, 2.3, -0.3)], 0.034, 0.01, 0.3, 0.58);
  }
  // And if she has horns, she has ears: narrow where they start, open to the front, and with a point to them.
  for (const m of [1, -1]) {
    const pts: P3[] = [[m * 0.125, 1.545, 0.0], [m * 0.21, 1.585, 0.0], [m * 0.34, 1.65, -0.015], [m * 0.475, 1.67, -0.03]];
    const brown = mixTint('bark', 'timberPale', 0.42, 1.25);
    const pink = tint('skinPale', 1.05);
    const cream = tint('oatPale', 1.0);
    for (const inside of [true, false]) {
      const k = inside ? 1 : -1;
      const s = spineOf(pts, [m * 0.34 * k, -0.2 * k, k]);
      leaf(o, {
        ...s,
        wide: (v) => 0.082 * Math.sin(Math.PI * (0.07 + 0.93 * v) ** 0.72) ** 0.85 + 0.003,
        cup: -0.62 * k,
        gap: 0.0115,
        len: 0.046,
        slant: 0.42,
        lined: true,
        color: (u, v) => (!inside ? brown : Math.abs(u) < 0.46 && v < 0.8 ? pink : Math.abs(u) < 0.72 && v < 0.9 ? cream : brown),
        glow: () => 0.14,
        cloth: tint('bark', 0.4),
        ord: (v) => 0.1 + 0.3 * v,
        hold,
        edge: inside ? brown : undefined,
        edgeWidth: 0.014,
      });
    }
  }
  return o;
}

// ------------------------------------------------------------------ wings

/** Bones: 0 the back; then left root, elbow, wrist; then right. Positions are given in her rest pose. */
export const WING = {
  joints: [
    [0.11, 1.24, -0.24],
    [0.86, 1.72, -0.36],
    [1.62, 1.62, -0.4],
  ] as const satisfies readonly P3[],
};

export function wings(): Pattern {
  const o = new Pattern();
  o.fray = FRAY;
  const pale = tint('oatPale', 1.02);
  const cream = tint('goldPale', 0.95);
  const blue = tint('indigo', 1.5);
  const mist = tint('indigoPale', 1.15);
  const gold = tint('gold', 1.15);
  const red = tint('madderBright', 0.8);
  const cloth = tint('indigoDeep', 0.32);
  const [A, B, C] = WING.joints;
  const tip: P3 = [2.42, 1.86, -0.42];
  for (const m of [1, -1]) {
    const root = m > 0 ? 1 : 4;
    const s = (p: P3): P3 => [m * p[0], p[1], p[2]];
    const feather = (base: P3, dir: P3, l: number, w: number, hold: Hold, depth: number, from: number, to: number, kind: 0 | 1 | 2): void => {
      const b = add(s(base), [0, 0, depth]);
      const d = norm([m * dir[0], dir[1], dir[2]]);
      const bend: P3 = [m * 0.02, -0.05 * l, -0.14 * l];
      const sp = spineOf([b, add(b, d, l * 0.5), add(add(b, d, l), bend)], [0, 0, 1]);
      leaf(o, {
        ...sp,
        wide: (v) => w * Math.min(1, 0.42 + v * 2.2) * Math.min(1, Math.sqrt(Math.max(0, 1 - v)) * 1.9) + 0.003,
        cup: 0.12,
        gap: 0.0225,
        len: 0.105,
        slant: 0.5,
        color: (u, v) => {
          if (kind === 0) return v > 0.8 ? blue : v > 0.72 ? gold : Math.sin(v * 24) > 0.55 && v > 0.32 ? mist : pale;
          if (kind === 1) return v > 0.8 ? pale : v > 0.7 ? gold : Math.abs(u) > 0.62 ? blue : mist;
          return v > 0.7 ? gold : v > 0.52 ? red : cream;
        },
        glow: () => 0.17,
        cloth,
        ord: (v) => mix(from, to, v),
        hold: () => hold,
        flutter: (v) => 0.02 * v * v * l,
        edge: kind === 2 ? red : gold,
        edgeWidth: 0.016,
        ...(kind === 0 ? { gilt: 0.07, giltFrom: 0.58 } : kind === 1 ? { gilt: 0.055, giltFrom: 0.78 } : {}),
      });
    };
    // Flight feathers fan from the hand.
    for (let i = 0; i < 9; i++) {
      const k = i / 8;
      const base: P3 = [mix(C[0], tip[0], 1 - k) * 0.94 + 0.05, mix(C[1], tip[1], 1 - k), C[2]];
      const a = mix(0.42, -1.28, k ** 0.85);
      feather(base, [Math.cos(a), Math.sin(a), -0.05], mix(1.42, 1.18, k), 0.1, { a: root + 2 }, -0.012 * i, 0.3 + 0.03 * (8 - i), 0.98 - 0.02 * i, 0);
    }
    for (let i = 0; i < 9; i++) {
      const k = i / 8;
      const base: P3 = [mix(C[0], B[0] * 0.5, k), mix(C[1], 1.5, k) + 0.03 * Math.sin(k * 3), mix(C[2], -0.32, k)];
      const a = mix(-1.32, -1.72, k);
      feather(base, [Math.cos(a), Math.sin(a), -0.08], mix(1.1, 0.78, k), 0.1, k < 0.55 ? { a: root + 1 } : { a: root + 1, b: root, w: (k - 0.55) * 2.1 }, -0.02 - 0.008 * i, 0.14 + 0.03 * (8 - i), 0.62 + 0.03 * (8 - i), 1);
    }
    // Coverts, two rows, overlapping like tiles.
    for (let row = 0; row < 2; row++)
      for (let i = 0; i < 12; i++) {
        const k = i / 11;
        const path = through([A, B, C, tip]);
        const p = path(0.1 + 0.88 * k);
        const a = mix(-1.75, -0.45, k ** 1.4);
        feather([p[0], p[1] - row * 0.0 + 0.02, p[2]], [Math.cos(a), Math.sin(a), 0.04], (row === 0 ? 0.6 : 0.34) * (1 - 0.25 * Math.abs(k - 0.5)), row === 0 ? 0.075 : 0.062, k > 0.68 ? { a: root + 2 } : k > 0.34 ? { a: root + 1 } : { a: root }, 0.025 + row * 0.022, 0.05 + 0.32 * k, 0.24 + 0.4 * k, 2);
      }
    // The arm of it.
    const arm = through([s(A), s(B), s(C), s(tip)]);
    edging(o, (v) => add(arm(v), [0, mix(0.058, 0.02, v), 0.03]), () => norm([m * 0.12, 1, 0]), () => [0, 0, 1], 0.095, (v) => mix(0.02, 0.6, v), (v) => (v < 0.33 ? { a: root } : v < 0.66 ? { a: root + 1 } : { a: root + 2 }));
    tube(o, {
      path: arm,
      length: lengthOf(arm),
      radius: (v) => mix(0.062, 0.014, v),
      gap: 0.0165,
      len: 0.08,
      spiral: 2,
      color: (a, v) => (Math.sin(v * 58 + a) > 0.5 ? red : gold),
      glow: 0.2,
      cloth,
      ord: (v) => mix(0.01, 0.6, v),
      hold: (v) => (v < 0.31 ? { a: root } : v < 0.36 ? { a: root, b: root + 1, w: 0.5 } : v < 0.64 ? { a: root + 1 } : v < 0.69 ? { a: root + 1, b: root + 2, w: 0.5 } : { a: root + 2 }),
      up: [0, 0, 1],
      steps: 22,
    });
  }
  return o;
}

// ------------------------------------------------------------------ arms

export const ARMS = 8;
export const ARM = { upper: 0.52, fore: 0.5 };

/** Two bones an arm, each running up from its own joint: her own hands, four times over, in the sort of sleeves a person would remember. */
export function arms(): Pattern {
  const o = new Pattern();
  o.fray = FRAY;
  const gold = tint('gold', 1.3);
  const cream = tint('goldPale', 1.1);
  const skin = tint('skinPale', 1.15);
  const knuckle = tint('skinTan', 1.35);
  const under = tint('skinDeep', 0.35);
  const outline = mixTint('bark', 'madder', 0.5, 0.75);
  // A red one and a blue one, a red one and a blue one, so that they can be counted. Her own oatmeal, in a field of straw, was corn.
  const STUFF = [
    { top: mixTint('madder', 'madderBright', 0.6, 1.0), fold: tint('madderDeep', 1.4), cloth: tint('madderDeep', 0.62), cuff: tint('indigo', 1.5) },
    { top: mixTint('indigo', 'indigoPale', 0.3, 1.4), fold: tint('indigo', 0.95), cloth: tint('indigo', 0.42), cuff: tint('madderBright', 0.95) },
  ] as const;
  for (let i = 0; i < ARMS; i++) {
    const { top, fold, cloth, cuff: turned } = STUFF[(Math.floor(i / 2) & 1) as 0 | 1];
    // Gathered at the shoulder and the elbow: the folds run down it.
    const sleeve = (a: number, v: number): Rgb => (Math.sin(a * 4 + v * 5) + 0.6 * Math.sin(a * 7 - v * 9) > 0.55 ? fold : top);
    const a = i * 2;
    const b = i * 2 + 1;
    const start = 0.04 + 0.42 * (Math.floor(i / 2) / (ARMS / 2 - 1));
    const upTo = Math.min(0.97, start + 0.5);
    const at = (v: number): number => mix(start, upTo, v);
    tube(o, {
      path: (v) => [0.02 * Math.sin(v * 3), v * ARM.upper, 0],
      length: ARM.upper,
      radius: (v) => mix(0.06, 0.074, Math.sin(v * Math.PI)) * (1 - 0.08 * v),
      gap: 0.0165,
      len: 0.09,
      spiral: 0.5,
      color: (r, v) => (v > 0.44 && v < 0.54 ? gold : v > 0.54 && v < 0.62 ? cream : sleeve(r, v)),
      glow: 0.17,
      cloth,
      ord: (v) => at(v * 0.4),
      hold: (v) => (v > 0.9 ? { a, b, w: 0.5 } : { a }),
      steps: 6,
    });
    const cuff = 0.76;
    tube(o, {
      path: (v) => [0, v * ARM.fore, 0],
      length: ARM.fore,
      radius: (v) => (v > 0.94 ? 0.045 : v > cuff ? 0.083 - 0.02 * (((v - cuff) / 0.18 - 0.5) * 2) ** 2 : mix(0.064, 0.06, v / cuff)),
      gap: 0.0165,
      len: 0.082,
      spiral: 0.5,
      color: (r, v) => (v > 0.94 ? knuckle : v > cuff + 0.13 ? gold : v > cuff ? turned : v > cuff - 0.06 ? cream : sleeve(r + 1, v)),
      glow: 0.17,
      cloth,
      ord: (v) => at(0.4 + v * 0.38),
      hold: () => ({ a: b }),
      steps: 13,
      // Bangles.
      gilt: 0.17,
    });
    // As big as a washerwoman's, with every finger held well away from the next and an outline round it, so that nobody
    // could take it for anything but a hand. Flat, like a glove on a line: there is nothing in it.
    const y = ARM.fore;
    const side = i % 2 === 0 ? -1 : 1;
    const flat = (pts: readonly P3[], wide: (v: number) => number, from: number, to: number, cup: number, steps: number): void =>
      leaf(o, {
        ...spineOf(pts, [0, 0, 1]),
        wide,
        cup,
        gap: 0.0145,
        len: 0.058,
        color: (_, v) => (steps === 3 && v < 0.16 ? knuckle : skin),
        glow: () => 0.24,
        cloth: under,
        ord: (v) => at(mix(from, to, v)),
        hold: () => ({ a: b }),
        edge: outline,
        edgeWidth: 0.0125,
        steps,
      });
    flat([[0, y - 0.03, 0.002], [0, y + 0.05, 0.006], [0, y + 0.14, 0.004]], (v) => 0.05 + 0.03 * Math.sin(Math.min(1, v * 1.15) * Math.PI * 0.62), 0.74, 0.84, 0.25, 4);
    for (let f = 0; f < 4; f++) {
      const k = f - 1.5;
      const lean = k * 0.32;
      const l = [0.175, 0.215, 0.205, 0.16][f] as number;
      const [s, c] = [Math.sin(lean), Math.cos(lean)];
      const from: P3 = [k * 0.041, y + 0.118 - 0.007 * k * k, 0.004];
      flat([from, [from[0] + s * l * 0.5, from[1] + c * l * 0.5, 0.008], [from[0] + s * l, from[1] + c * l, 0.03]], (v) => 0.0225 * Math.sqrt(Math.max(0.05, 1 - Math.max(0, (v - 0.8) / 0.2) ** 2)), 0.84, 1, 0.3, 3);
    }
    flat([[side * 0.045, y + 0.0, 0.006], [side * 0.115, y + 0.045, 0.012], [side * 0.18, y + 0.115, 0.03]], (v) => 0.026 * Math.sqrt(Math.max(0.05, 1 - Math.max(0, (v - 0.78) / 0.22) ** 2)), 0.84, 1, 0.3, 3);
  }
  return o;
}

// ------------------------------------------------------------------ crows

export const FLOCK = 16;

/** The ones that hold on: which bone, where, which way they face, what is up, and how far open their wings are. */
export interface Perch {
  bone: number;
  at: P3;
  nose: P3;
  up: P3;
  open: number;
}

/**
 * One on each shoulder with its wings shut, telling her something and keeping an eye on everybody else; and one that has
 * only just come down on her sleeve and isn't sure about it. Any more than that and there is nobody under them. Their
 * tails go out and behind, and not across her. The rest are in the air.
 */
export const PERCHES: readonly Perch[] = [
  { bone: BONE.chest, at: [0.305, 1.42, -0.01], nose: [-0.4, 0.46, 0.68], up: [-0.1, 1, -0.45], open: 0 },
  { bone: BONE.chest, at: [-0.27, 1.43, -0.01], nose: [-0.16, 0.6, 0.85], up: [0.1, 1, -0.5], open: 0 },
  { bone: BONE.foreL, at: [0.44, 0.985, 0.01], nose: [0.8, 0.3, 0.35], up: [-0.2, 1, -0.2], open: 1 },
];

/** Where its wings are set on. */
export const SHOULDER: P3 = [0.062, 0.045, 0.075];

/**
 * Three bones a crow: body, left wing, right wing. Nose along +z, and each wing out along its own side from nothing.
 * As anybody would draw one who had been frightened by it: a beak, an eye with a white all round it, three rows of
 * feathers and five fingers at the end of every wing, and a pale line round the lot so that it is a bird at night.
 */
export function crowCloak(): Pattern {
  const o = new Pattern();
  o.fray = FRAY;
  const back = mixTint('indigoDeep', 'indigo', 0.62, 1.05);
  const belly = mixTint('crow', 'indigoDeep', 0.5, 0.9);
  const blue = tint('indigo', 1.25);
  const sheen = mixTint('indigo', 'indigoPale', 0.45, 1.15);
  const line = mixTint('indigoPale', 'linen', 0.35, 0.92);
  const gold = tint('gold', 1.45);
  const white = tint('oatPale', 1.2);
  const cloth = tint('indigoDeep', 0.3);
  for (let i = 0; i < FLOCK; i++) {
    const b = i * 3;
    const o0 = 0.05 + 0.8 * ((i * 0.618) % 1);
    const ord = (v: number): number => o0 + 0.12 * v;
    const mine: Hold = { a: b };
    // Head, neck, breast and rump, all in one.
    const body = through([[0, 0.062, 0.262], [0, 0.074, 0.2], [0, 0.04, 0.1], [0, 0.004, -0.03], [0, 0.002, -0.2]]);
    tube(o, {
      path: body,
      length: lengthOf(body),
      radius: (v) => (v < 0.3 ? 0.02 + 0.043 * Math.sin((v / 0.3) * Math.PI * 0.72) : 0.05 + 0.04 * Math.sin(((v - 0.3) / 0.7) ** 0.85 * Math.PI)),
      gap: 0.021,
      len: 0.082,
      up: [0, 1, 0],
      color: (a, v) => (Math.sin(a) < -0.25 ? belly : v > 0.34 && Math.sin(v * 46) > 0.35 ? sheen : back),
      glow: 0.14,
      cloth,
      ord,
      hold: () => mine,
      sides: 7,
      steps: 7,
    });
    // Somebody has put a collar on it, if it is that sort of crow.
    edging(o, (v) => [Math.sin(v * TAU) * 0.062, 0.062 + Math.cos(v * TAU) * 0.062, 0.168], (v) => norm([Math.sin(v * TAU), Math.cos(v * TAU), -0.5]), (v) => norm([Math.sin(v * TAU), Math.cos(v * TAU), 0.4]), 0.052, () => ord(0.2), () => mine);
    const beak = through([[0, 0.062, 0.245], [0, 0.058, 0.31], [0, 0.036, 0.375]]);
    tube(o, { path: beak, length: 0.135, radius: (v) => mix(0.0245, 0.003, v), gap: 0.0125, len: 0.095, thick: 1.1, up: [0, 1, 0], color: (a) => (Math.sin(a) < -0.2 ? tint('gold', 0.85) : gold), glow: 0.3, cloth: tint('goldDeep', 0.4), ord: () => ord(0), hold: () => mine, sides: 5, steps: 3 });
    for (const m of [1, -1]) {
      // It has seen you.
      for (const q of [-0.011, 0.011]) o.stitch([m * 0.066, 0.086 + q, 0.211], [m * 0.002, 0, 0.046 - 0.004], [m, 0.2, 0.1], 0.027, white, 0.5, ord(0.1), mine);
      o.stitch([m * 0.0785, 0.087, 0.215], [0, 0, 0.0185], [m, 0.2, 0.1], 0.0205, belly, 0.05, ord(0.12), mine);
    }
    leaf(o, {
      ...spineOf([[0, 0.012, -0.15], [0, 0.0, -0.28], [0, -0.03, -0.43]], [0, 1, 0]),
      wide: (v) => 0.03 + 0.075 * v ** 0.8,
      gap: 0.021,
      len: 0.085,
      slant: 0.32,
      color: (u, v) => (v > 0.72 ? blue : Math.abs(u) > 0.5 ? sheen : back),
      glow: () => 0.14,
      cloth,
      ord: (v) => ord(0.8 + 0.2 * v),
      hold: () => mine,
      edge: line,
      edgeWidth: 0.0125,
      steps: 3,
    });
    for (const m of [1, -1]) {
      const wing: Hold = { a: m > 0 ? b + 1 : b + 2 };
      // The fingers of it go on first, and the rest over the top of them.
      for (let k = 0; k < 5; k++) {
        const a = mix(-0.92, 0.12, k / 4);
        const from: P3 = [m * mix(0.2, 0.33, k / 4), 0.008, mix(-0.09, 0.05, k / 4)];
        const l = [0.25, 0.29, 0.31, 0.3, 0.25][k] as number;
        const d: P3 = [m * Math.cos(a), 0, Math.sin(a)];
        leaf(o, {
          ...spineOf([from, add(add(from, d, l * 0.5), [0, 0.012, 0]), add(from, d, l)], [0, 1, 0]),
          wide: (v) => 0.034 * Math.min(1, 0.7 + v) * Math.sqrt(Math.max(0, 1 - v ** 3)) + 0.004,
          gap: 0.0185,
          len: 0.105,
          color: (u, v) => (v > 0.7 ? back : u * m > 0.1 ? blue : back),
          glow: () => 0.14,
          cloth,
          ord: (v) => ord(0.5 + 0.5 * v),
          hold: () => wing,
          edge: line,
          edgeWidth: 0.0105,
          steps: 2,
        });
      }
      leaf(o, {
        ...spineOf([[0, 0.02, -0.02], [m * 0.17, 0.045, 0.005], [m * 0.37, 0.026, 0.005]], [0, 1, 0]),
        wide: (v) => 0.128 * Math.min(1, 0.72 + v * 1.1) * Math.sqrt(Math.max(0, 1 - (v * 0.93) ** 3)) + 0.004,
        cup: -0.14,
        gap: 0.021,
        len: 0.08,
        slant: 0.95,
        // Three rows of feathers, each with the light along the edge of it.
        color: (u, v) => {
          const row = (u * m + 1) * 1.5;
          const f = row - Math.floor(row);
          return f > 0.76 ? sheen : row > 2 ? back : (Math.floor(v * 9) & 1) === 0 ? blue : back;
        },
        glow: () => 0.14,
        cloth,
        ord: (v) => ord(0.3 + 0.4 * v),
        hold: () => wing,
        edge: line,
        edgeWidth: 0.0125,
        steps: 4,
      });
    }
  }
  return o;
}
/** Feathers sewn to her own coat, so that there is something left when the birds have gone up: a mantle of them, over the shoulders. */
export function crowRuff(): Pattern {
  const o = new Pattern();
  o.fray = FRAY;
  const back = mixTint('indigoDeep', 'indigo', 0.62, 1.05);
  const blue = tint('indigo', 1.25);
  const line = mixTint('indigoPale', 'linen', 0.35, 0.8);
  const cloth = tint('indigoDeep', 0.3);
  for (let row = 0; row < 2; row++) {
    const many = 13 - row;
    for (let i = 0; i < many; i++) {
      const a = Math.PI + ((i + 0.5) / many - 0.5) * 4.7;
      const x = Math.sin(a);
      const z = Math.cos(a);
      // The lower row goes under the upper one, and hangs further.
      const r = row === 0 ? 0.245 : 0.2;
      const y = row === 0 ? 1.27 : 1.35;
      const base: P3 = [x * r, y, z * r * 0.78 - 0.01];
      const d = norm([x * 0.72, -1, z * 0.6]);
      const l = (row === 0 ? 0.33 : 0.24) + 0.03 * hash(i + row * 9);
      leaf(o, {
        ...spineOf([base, add(add(base, d, l * 0.5), [x * 0.02, 0, z * 0.02]), add(base, d, l)], [x, 0.5, z]),
        wide: (v) => 0.066 * Math.min(1, 0.55 + v * 1.6) * Math.sqrt(Math.max(0, 1 - v ** 3)) + 0.003,
        cup: -0.2,
        gap: 0.0175,
        len: 0.075,
        slant: 0.55,
        color: (u, v) => (v > 0.74 ? back : Math.sin(v * 21) > 0.4 && Math.abs(u) > 0.2 ? blue : back),
        glow: () => 0.12,
        cloth,
        ord: (v) => 0.05 + (1 - row) * 0.25 + 0.2 * hash(i * 3 + row) + 0.24 * v,
        hold: () => ({ a: BONE.chest }),
        flutter: (v) => 0.03 * v * v,
        edge: line,
        edgeWidth: 0.0105,
        ...(row === 0 ? { gilt: 0.04, giltFrom: 0.45 } : {}),
      });
    }
  }
  return o;
}

// ------------------------------------------------------------------ the giant

/** Bones in the strip of shadow that joins her heels to its feet. */
export const STRIP = 8;

/**
 * Her own shadow, sewn to her at the heels. One bone to each cross-section: across it is as wide as the bone
 * says, and along it goes wherever the bones do.
 */
export function strip(): Pattern {
  const o = new Pattern();
  o.fray = FRAY * 0.5;
  const dark = tint('indigo', 0.7);
  const blue = tint('indigo', 1.1);
  const mist = tint('indigoPale', 0.8);
  const gold = tint('goldPale', 1.1);
  const red = tint('madderBright', 0.9);
  const cloth = tint('indigoDeep', 0.24);
  const at = (s: number): Hold => {
    const j = Math.min(STRIP - 2, Math.floor(s * (STRIP - 1)));
    return { a: j, b: j + 1, w: s * (STRIP - 1) - j };
  };
  const ord = (s: number): number => 0.02 + 0.3 * s;
  const rows = 62;
  for (let r = 0; r < rows; r++) {
    const s = (r + 0.5) / rows;
    const c = r % 9 === 4 ? mist : r % 3 === 1 ? dark : blue;
    // Herringbone, pointing the way it goes.
    for (const m of [1, -1]) for (const [x, w] of [[0.12, 0.24], [0.355, 0.24]] as const) o.stitch([m * x, 0.012, 0], [m * w * 1.12, 0, 0.09], [0, 1, 0], 0.05, c, 0.12, ord(s), at(s));
    // A cord down either side, which is what keeps a shadow on, and the points that go round everything of its.
    for (const m of [1, -1]) o.stitch([m * 0.49, 0.02, 0], [m * 0.012, 0, 0.085], [0, 1, 0], 0.036, gold, 0.42, ord(s), at(s));
    const [up, k] = [r % 6 < 3, r % 3];
    for (const m of [1, -1]) o.stitch([m * (0.44 - 0.045 * (up ? k + 0.5 : 2.5 - k)), 0.028, 0], [m * (up ? -0.05 : 0.05), 0, 0.1], [0, 1, 0], 0.032, r % 12 < 6 ? gold : red, 0.42, ord(s), at(s));
  }
  // It is cut from the same night as the rest of it.
  for (let i = 0; i < 11; i++) {
    const s = 0.14 + 0.078 * i;
    const x = ((i * 0.618) % 1) * 0.52 - 0.26;
    const big = 0.7 + 0.5 * ((i * 0.38) % 1);
    for (let k = 0; k < 3; k++) {
      const a = (k / 3) * Math.PI + i;
      o.stitch([x, 0.032 + 0.004 * k, 0], [Math.cos(a) * 0.085 * big, 0, Math.sin(a) * 0.2 * big], [0, 1, 0], 0.034, gold, 0.6, ord(s) + 0.03, at(s));
    }
  }
  // Three great crosses at the heel.
  for (let i = 0; i < 3; i++) for (const m of [1, -1]) o.stitch([0, 0.035 + 0.004 * m, 0.02 + i * 0.13], [m * 0.8, 0, 0.12], [0, 1, 0], 0.05, gold, 0.5, 0.02, { a: 0 });
  const ids: number[][] = [];
  const steps = (STRIP - 1) * 3;
  for (let j = 0; j <= steps; j++) ids.push([-0.5, -0.25, 0, 0.25, 0.5].map((x) => o.cloth([x, 0, 0], [0, 1, 0], cloth, ord(j / steps), at(j / steps))));
  for (let j = 0; j < steps; j++)
    for (let i = 0; i < 4; i++) {
      const [p, q, r, t] = [(ids[j] as number[])[i], (ids[j] as number[])[i + 1], (ids[j + 1] as number[])[i], (ids[j + 1] as number[])[i + 1]] as [number, number, number, number];
      o.tri(p, t, q);
      o.tri(p, r, t);
    }
  return o;
}

/**
 * Her face, in satin stitch, as somebody would sew it who had only seen it by firelight. It lies on the real one:
 * `like` is asked how far out her nose comes, and where the hollows are.
 */
export function face(o: Pattern, like: Baked, ord: number): void {
  const skin = tint('skinTan', 1.12);
  const shade = tint('skinDeep', 0.8);
  const dark = tint('crow', 0.55);
  const white = tint('goldPale', 1.2);
  const red = mixTint('madderBright', 'skinTan', 0.35, 1.0);
  const hold = { a: BONE.head };
  const near: P3[] = [];
  const dim: number[] = [];
  for (let i = 0; i < like.position.length / 3; i++) {
    const [x, y, z] = [like.position[i * 3] as number, like.position[i * 3 + 1] as number, like.position[i * 3 + 2] as number];
    if (Math.abs(x) > 0.12 || y < 1.38 || y > 1.64 || z < 0.03) continue;
    // Skin, and nothing that hangs in front of it.
    if ((like.color[i * 3] as number) < (like.color[i * 3 + 1] as number) * 1.85) continue;
    near.push([x, y, z]);
    dim.push(like.bake[i * 2] as number);
  }
  const at = (x: number, y: number, lift = 0): P3 => {
    let z = 0;
    let w = 0;
    for (const p of near) {
      const d = ((p[0] - x) ** 2 + (p[1] - y) ** 2) / 0.00018;
      if (d > 9) continue;
      // The nearest to whoever is looking is the one that shows.
      const k = Math.exp(-d + p[2] * 60);
      z += p[2] * k;
      w += k;
    }
    return [x, y, (w > 0 ? z / w : 0.13) + 0.004 + lift];
  };
  const hollow = (x: number, y: number): number => {
    let b = 0;
    let w = 0;
    for (const [i, p] of near.entries()) {
      const k = Math.exp(-((p[0] - x) ** 2 + (p[1] - y) ** 2) / 0.0002);
      b += (dim[i] as number) * k;
      w += k;
    }
    return w > 0.01 ? b / w : 0.6;
  };
  const line = (pts: readonly (readonly [number, number])[], w: number, c: Rgb, glow: number, lift: number): void => {
    for (let i = 0; i + 1 < pts.length; i++) {
      const [a, b] = [at(...(pts[i] as [number, number]), lift), at(...(pts[i + 1] as [number, number]), lift)];
      o.stitch([(a[0] + b[0]) / 2, (a[1] + b[1]) / 2, (a[2] + b[2]) / 2], mul(sub(b, a), 1.35), [a[0] * 4, 0, 1], w, c, glow, ord + 0.04, hold);
    }
  };
  const mid = 1.508;
  for (let r = 0; ; r++) {
    const y = 1.404 + r * 0.0078;
    if (y > 1.606) break;
    const k = (y - mid) / 0.104;
    const wide = 0.074 * Math.sqrt(Math.max(0, 1 - Math.abs(k) ** 2.3)) * (y < mid ? 1 - 0.18 * -k : 1);
    for (let x = -wide + (r & 1 ? 0.0036 : 0); x <= wide; x += 0.0072) {
      const p = at(x, y + 0.004 * (hash(o.count) - 0.5));
      const [r1, r2] = [at(x + 0.006, y), at(x - 0.006, y)];
      const cheek = Math.hypot((Math.abs(x) - 0.046) / 0.019, (y - 1.492) / 0.014) < 1;
      const t = sat((hollow(x, y) - 0.45) / 0.45) * (0.84 + 0.28 * hash(o.count * 3));
      const c: Rgb = cheek ? red : skin;
      // Down the face, the way it falls.
      o.stitch(p, [0, 0.0128, at(x, y + 0.006)[2] - at(x, y - 0.006)[2]], norm([-(r1[2] - r2[2]) / 0.012, 0.1, 1]), 0.0092, [mix(shade[0], c[0], t), mix(shade[1], c[1], t), mix(shade[2], c[2], t)], 0.2, ord + 0.03 * hash(o.count), hold);
    }
  }
  for (const m of [1, -1]) {
    // The white of it, sewn up and down; the dark of it on top; and a lid.
    for (let i = 0; i < 9; i++) {
      const u = (i - 4) / 4;
      const x = m * 0.031 + u * 0.0215;
      const high = 0.0125 * Math.sqrt(Math.max(0, 1 - u * u * 0.86));
      const c = at(x, 1.5415, 0.0035);
      if (Math.abs(u) < 0.96) o.stitch(c, [0, high * 2, 0], [x * 4, 0, 1], 0.0066, white, 1.1, ord + 0.03, hold);
      if (Math.abs(u) < 0.42) o.stitch([c[0], c[1] + 0.001, c[2] + 0.003], [0, high * 1.75, 0], [x * 4, 0, 1], 0.0064, dark, -0.01, ord + 0.035, hold);
    }
    o.stitch(at(m * 0.031 + 0.0035, 1.5465, 0.009), [0.0035, 0.0035, 0], [0, 0, 1], 0.0052, white, 2.4, ord + 0.04, hold);
    // Less than no glow at all: in a small picture of it these are left out, or it would seem to have a mask on.
    line([[m * 0.0065, 1.5405], [m * 0.018, 1.5535], [m * 0.034, 1.5568], [m * 0.048, 1.5505], [m * 0.056, 1.541]], 0.0088, dark, -0.01, 0.0065);
    line([[m * 0.008, 1.5655], [m * 0.026, 1.5765], [m * 0.044, 1.5765], [m * 0.06, 1.5665]], 0.0125, dark, -0.01, 0.0055);
    line([[m * 0.0115, 1.499], [m * 0.0045, 1.4955]], 0.0062, dark, 0, 0.004);
  }
  // Set, like somebody lifting something heavy.
  line([[-0.03, 1.4585], [-0.016, 1.4625], [0, 1.4605], [0.016, 1.4625], [0.03, 1.4585]], 0.0085, tint('madderDeep', 1.15), 0.06, 0.004);
  line([[-0.017, 1.4505], [0, 1.4475], [0.017, 1.4505]], 0.0085, red, 0.24, 0.004);
}

/**
 * Her own shape, cut from the plain copy that throws her shadow, and sewn in the colours of what she has on:
 * a shadow round the ankles, and her from the knees up. `like` is what to copy the colours from.
 */
export function giant(shape: Baked, like: Baked, joints: readonly P3[], seams: readonly P3[]): Pattern {
  const o = new Pattern();
  o.fray = FRAY;
  const dark = mixTint('indigo', 'indigoDeep', 0.6, 0.72);
  const blue = mixTint('indigo', 'indigoDeep', 0.4, 1.0);
  const gold = tint('gold', 1.2);
  // It is her shadow that stood up, and anybody can see whose: a pale coat, a dark hood, dark legs and a red sash, as
  // she would be by the light of the moon. In the real colours of her coat it was a haystack, in a field that has
  // plenty; and all in one blue it was nobody.
  const coat = mixTint('indigoPale', 'oat', 0.7, 0.74);
  const pale = mixTint('indigoPale', 'oatPale', 0.76, 0.9);
  const hood = mixTint('indigoDeep', 'moorit', 0.3, 1.0);
  const red = mixTint('madder', 'madderBright', 0.5, 1.1);
  const cream = tint('goldPale', 1.05);
  const lining = tint('madderDeep', 0.62);
  const black = tint('crow', 0.8);
  const skin = tint('skinDeep', 1.4);
  const cloth = tint('indigoDeep', 0.2);
  const P = shape.position;
  const N = shape.normal;
  const SI = shape.skinIndex;
  const SW = shape.skinWeight;
  const holdAt = (i: number): Hold => {
    let a = 0;
    let b = 0;
    let wa = -1;
    let wb = -1;
    for (let k = 0; k < 4; k++) {
      const w = SW[i * 4 + k] as number;
      const j = SI[i * 4 + k] as number;
      if (w > wa) {
        b = a;
        wb = wa;
        a = j;
        wa = w;
      } else if (w > wb) {
        b = j;
        wb = w;
      }
    }
    return { a, b, w: wb > 0 ? wb / (wa + wb) : 0 };
  };
  const holds = Array.from({ length: P.length / 3 }, (_, i) => holdAt(i));
  const v3 = (A: Float32Array, i: number): P3 => [A[i * 3] as number, A[i * 3 + 1] as number, A[i * 3 + 2] as number];

  // Which side a sleeve is on, or nought for the rest of her; and how far along it and round it a point is.
  const sleeve = (h: Hold): 0 | 1 | -1 => (h.a >= BONE.armL && h.a <= BONE.handL ? 1 : h.a >= BONE.armR && h.a <= BONE.handR ? -1 : 0);
  const along = (p: P3, m: 1 | -1): { far: number; round: number } => {
    const s = joints[m > 0 ? BONE.armL : BONE.armR] as P3;
    const e = joints[m > 0 ? BONE.handL : BONE.handR] as P3;
    const d = norm(sub(e, s));
    const q = sub(p, s);
    const u = cross(d, [0, 0, 1]);
    return { far: sat(dot(q, d) / (Math.hypot(...sub(e, s)) + 0.12)), round: Math.atan2(dot(q, u), dot(q, cross(u, d))) };
  };
  // It comes undone from the crown and the fingers inward, and the hem goes last.
  const ordOf = (p: P3, h: Hold): number => {
    if (h.a === BONE.weapon) return 0.97;
    const m = sleeve(h);
    return m ? 0.68 + 0.28 * along(p, m).far : 0.2 + 0.74 * sat(p[1] / 1.76);
  };
  // The dark comes up first, all of it, and the thread runs up over it: however few of them believe in it, it has a head on.
  const dusk = (p: P3, h: Hold): number => {
    const m = h.a === BONE.weapon ? 0 : sleeve(h);
    return h.a === BONE.weapon ? 0.3 : m ? 0.12 + 0.18 * along(p, m).far : 0.03 + 0.24 * sat(p[1] / 1.76);
  };

  // What colour she is, just there.
  const near = new Map<number, number[]>();
  const box = 0.045;
  const key = (x: number, y: number, z: number): number => (Math.floor(x / box) + 60) * 40000 + (Math.floor(y / box) + 60) * 200 + (Math.floor(z / box) + 60);
  for (let i = 0; i < like.position.length / 3; i++) {
    if ((like.skinIndex[i * 4] as number) === BONE.weapon) continue;
    const k = key(...v3(like.position, i));
    const l = near.get(k);
    if (l) l.push(i);
    else near.set(k, [i]);
  }
  const dye = (p: P3): Rgb => {
    let best = -1;
    let d = 1;
    for (let x = -1; x < 2; x++)
      for (let y = -1; y < 2; y++)
        for (let z = -1; z < 2; z++)
          for (const i of near.get(key(p[0] + x * box, p[1] + y * box, p[2] + z * box)) ?? []) {
            const q = Math.hypot(...sub(v3(like.position, i), p));
            if (q < d) [d, best] = [q, i];
          }
    if (best < 0) return coat;
    const c = v3(like.color, best);
    const l = 0.3 * c[0] + 0.55 * c[1] + 0.15 * c[2];
    // Not her patches, though: at that size they would be bedspreads.
    if (c[2] > c[0] * 1.1) return p[1] > 1.1 ? hood : p[1] < 0.42 ? blue : coat;
    // The lining of her hood is red too, but nobody is meant to look at that.
    if (c[0] > c[1] * 3) return p[1] > 1.36 ? lining : red;
    if (l < 0.022) return black;
    if (c[0] > c[1] * 1.9) return skin;
    const out = sat(((like.bake[best * 2] as number) - 0.4) / 0.5);
    // Whoever sewed it had a dozen blues, and used the dark ones in the folds and the pale ones along the top of them.
    const base = l < 0.15 ? hood : lerp3(coat, pale, sat((out - 0.62) / 0.3) * (0.6 + 0.4 * noise3(p[0] * 5, p[1] * 7, p[2] * 5)));
    const deep = mix(0.32, 1.06, out);
    return [base[0] * deep, base[1] * deep, base[2] * deep];
  };

  // Long thin stitches, one beside the next. Short fat ones are scales.
  const row = 0.0475;
  const gap = 0.0061;
  const HOOD: P3 = [0, 1.505, 0.15];
  // How far a point is from the edge of the hood.
  const hole = (p: P3): number => (p[2] < 0.09 ? 1 : Math.hypot((p[0] - HOOD[0]) / 0.078, (p[1] - HOOD[1]) / 0.112) - 1);
  // The shadow comes up over the hem of her coat in tongues, and there it lets go of her.
  const teeth = (p: P3): number => {
    const ang = Math.atan2(p[0], p[2]) / (Math.PI * 2) + 0.5;
    const t = Math.abs(((ang * 11) % 1) - 0.5) * 2;
    const u = Math.abs(((ang * 11 + 0.5) % 1) - 0.5) * 2;
    return p[1] - 0.43 - Math.max(0.17 * (1 - t) ** 1.3, 0.08 * (1 - u) ** 1.3);
  };
  // Cut out of whatever dark stuff was nearest to the colour of the thread, so that nobody notices where the thread is thin.
  for (let i = 0; i < P.length / 3; i++) {
    const p = v3(P, i);
    const h = holds[i] as Hold;
    const own = h.a === BONE.weapon || (!sleeve(h) && teeth(p) < 0) || hole(p) < 0 ? cloth : mul(dye(p), 0.34);
    o.cloth(p, v3(N, i), own, dusk(p, h) + 0.05 * noise3(p[0] * 9, p[1] * 3, p[2] * 9), h);
  }
  // Rows of stitches run round it; each thread runs up it, from the hem to the crown.
  const columns = new Map<number, { ord: number; sew: () => void }[]>();
  let laid = 0;
  let debt = 0;
  const I = shape.index;
  for (let t = 0; t < I.length; t += 3) {
    const ids = [I[t] as number, I[t + 1] as number, I[t + 2] as number] as const;
    o.tri(ids[0], ids[1], ids[2]);
    const iron = (holds[ids[0]] as Hold).a === BONE.weapon;
    const a = v3(P, ids[0]);
    const b = v3(P, ids[1]);
    const c = v3(P, ids[2]);
    const fn = cross(sub(b, a), sub(c, a));
    const area = Math.hypot(fn[0], fn[1], fn[2]);
    if (area < 1e-9) continue;
    const n = norm(fn);
    // Rows go round level, except on top of things, where they run front to back.
    const flat = Math.abs(n[1]) > 0.86;
    const h = flat ? (p: P3): number => p[2] : (p: P3): number => p[1];
    const lo = Math.min(h(a), h(b), h(c));
    const hi = Math.max(h(a), h(b), h(c));
    for (let k = Math.ceil(lo / row); k * row < hi; k++) {
      const y = k * row;
      const ends: P3[] = [];
      for (const [p, q] of [
        [a, b],
        [b, c],
        [c, a],
      ] as const) {
        const hp = h(p);
        const hq = h(q);
        if (hp <= y === hq <= y) continue;
        ends.push(add(p, sub(q, p), (y - hp) / (hq - hp)));
      }
      const e0 = ends[0];
      const e1 = ends[1];
      if (!e0 || !e1) continue;
      const seg = sub(e1, e0);
      const l = Math.hypot(seg[0], seg[1], seg[2]);
      debt += l / gap;
      const axis = flat ? ([0, 0, 1] as P3) : ([0, 1, 0] as P3);
      const down = norm(sub(axis, mul(n, dot(axis, n))));
      while (debt >= 1) {
        debt -= 1;
        laid++;
        // Long and short, long and short: laid in level courses, it would be thatch.
        const p = add(add(e0, seg, hash(laid * 5 + 1)), down, row * ((laid & 1) * 0.5 - 0.25 + 0.4 * (hash(laid * 7 + 3) - 0.5)));
        const nn = norm(add(add(v3(N, ids[0]), v3(N, ids[1])), v3(N, ids[2])));
        if (iron) {
          // Iron, in thread, is stripes: nearly black, and grey, and one pale one where the light runs down it.
          const s = 0.5 + 0.5 * Math.cos(Math.atan2(nn[0], nn[2]) * 2 + 0.7) + 0.16 * noise3(p[0] * 9, p[1] * 5, p[2] * 9);
          const c = s > 0.94 ? tint('ironWorn', 2.0) : s > 0.6 ? mixTint('iron', 'ironWorn', 0.5, 1.7) : s > 0.25 ? tint('iron', 1.6) : mixTint('iron', 'indigoDeep', 0.4, 1.05);
          o.stitch(add(p, nn, 0.0012), mul(down, row * 1.5), nn, gap * 1.85, c, s > 0.94 ? 0.2 : 0.12, 0.6, holds[ids[0]] as Hold);
          continue;
        }
        const h0 = hole(p);
        if (h0 < -0.12) continue;
        const hold = holds[ids[(laid % 3) as 0 | 1 | 2]] as Hold;
        const m = sleeve(hold);
        const s = m ? along(p, m) : null;
        const up = s ? 1 : teeth(p);
        const col = up < 0 ? (noise3(p[0] * 9, p[1] * 4, p[2] * 9) > 0.12 ? blue : dark) : dye(p);
        const j = 0.86 + 0.28 * hash(laid * 3 + 7);
        const glow = up < 0 ? 0.14 : col === red ? 0.2 : 0.12;
        const at = s ? 1000 + (m > 0 ? 100 : 0) + Math.floor((s.round / (Math.PI * 2) + 0.5) * 34) : Math.floor((Math.atan2(p[0], p[2]) / (Math.PI * 2) + 0.5) * 150);
        const ord = ordOf(p, hold);
        const list = columns.get(at) ?? [];
        if (list.length === 0) columns.set(at, list);
        list.push({ ord, sew: () => o.stitch(add(p, nn, 0.0012), mul(down, row * 1.42 * j), nn, gap * 1.85, [col[0] * j, col[1] * j, col[2] * j], glow, ord, hold) });
      }
    }
  }
  for (const list of columns.values()) {
    o.thread = o.fresh();
    for (const q of list.sort((x, y) => x.ord - y.ord)) q.sew();
  }
  o.thread = -1;
  // Cord, couched down round everything that has an edge: the hood, the cuffs, and where the shadow leaves off.
  const cord = (field: (p: P3, h: Hold) => number, jump = 0.5, color: Rgb = gold, wide = 0.0125, bar = 0): void => {
    let owed = 0;
    for (let t = 0; t < I.length; t += 3) {
      const ids = [I[t] as number, I[t + 1] as number, I[t + 2] as number] as const;
      const hold = holds[ids[0]] as Hold;
      if (hold.a === BONE.weapon) continue;
      const at = ids.map((i) => v3(P, i)) as [P3, P3, P3];
      const v = ids.map((i, k) => field(at[k] as P3, holds[i] as Hold));
      const ends: P3[] = [];
      for (const [i, j] of [
        [0, 1],
        [1, 2],
        [2, 0],
      ] as const) {
        const a = v[i] as number;
        const b = v[j] as number;
        if (a <= 0 === b <= 0 || Math.abs(a - b) > jump) continue;
        ends.push(add(at[i], sub(at[j], at[i]), a / (a - b)));
      }
      const e0 = ends[0];
      const e1 = ends[1];
      if (!e0 || !e1) continue;
      const seg = sub(e1, e0);
      const l = Math.hypot(seg[0], seg[1], seg[2]);
      if (l < 1e-5) continue;
      const nn = norm(add(add(v3(N, ids[0]), v3(N, ids[1])), v3(N, ids[2])));
      owed += l / (bar > 0 ? bar * 0.6 : 0.017);
      while (owed >= 1) {
        owed -= 1;
        const p = add(e0, seg, hash(o.count));
        if (bar > 0) {
          // Crosses, for something that size.
          const d = mul(seg, 1 / l);
          for (const m of [1, -1]) o.stitch(add(p, nn, 0.009 + 0.002 * m), mul(norm(add(d, cross(nn, d), m)), bar), nn, wide, color, 0.55, ordOf(p, hold), hold);
          continue;
        }
        o.stitch(add(p, nn, 0.006), mul(seg, 0.036 / l), nn, wide, color, 0.42, ordOf(p, hold), hold);
      }
    }
  };
  // Three of them round the hem and round either cuff: it is somebody's best coat.
  for (const [at, color, wide] of [[0, gold, 0.0135], [0.034, red, 0.012], [0.062, cream, 0.0085]] as const) {
    cord((p, h) => (sleeve(h) ? 1 : teeth(p) - at), 0.5, color, wide);
    cord((p, h) => {
      const m = sleeve(h);
      return m ? along(p, m).far - 0.815 + at * 1.5 : -1;
    }, 0.8, color, wide);
  }
  cord((p) => hole(p) - 0.1, 1);
  o.gilt = true;
  cord((p, h) => (sleeve(h) ? 1 : teeth(p) - 0.115), 0.5, GILT, 0.015, 0.075);
  cord((p, h) => {
    const m = sleeve(h);
    return m ? along(p, m).far - 0.7 : -1;
  }, 0.8, GILT, 0.014, 0.06);
  cord((p) => hole(p) - 0.36, 1, GILT, 0.013, 0.05);
  o.gilt = false;
  // Stars, each of them long stitches that cross, and none too near another.
  const sky: P3[] = [];
  const order = holds.map((_, i) => i).sort((x, y) => hash(x * 3 + 1) - hash(y * 3 + 1));
  for (const i of order) {
    const p = v3(P, i);
    const h = holds[i] as Hold;
    const n = norm(v3(N, i));
    const m = sleeve(h);
    if (h.a === BONE.weapon || Math.abs(n[1]) > 0.75 || hole(p) < 0.5 || (m ? along(p, m).far > 0.66 : teeth(p) < 0.1)) continue;
    const under = dye(p);
    if (under === red || under === lining || under === skin || under === black) continue;
    const room = 0.12 + 0.07 * hash(i + 3);
    if (sky.some((q) => Math.hypot(...sub(p, q)) < room)) continue;
    sky.push(p);
    const up = norm(sub([0, 1, 0], mul(n, n[1])));
    const side = cross(up, n);
    const big = 0.05 + 0.034 * hash(i + 9);
    for (let k = 0; k < 4; k++) {
      const a = (k * Math.PI) / 4;
      const d = add(mul(up, Math.cos(a)), side, Math.sin(a));
      o.stitch(add(p, n, 0.0045 + 0.001 * k), mul(d, big * (k & 1 ? 0.6 : 1)), n, 0.0095, k & 1 ? gold : cream, 0.5, ordOf(p, h), h);
    }
  }
  // It has a ring to hang it by, as hers has, and as hers has, a crack, which somebody has laced up.
  const hung = { a: BONE.weapon };
  const bright = tint('ironWorn', 1.25);
  tube(o, {
    path: (v) => [0, -0.1 + 0.064 * Math.cos(v * Math.PI * 2), 0.086 * Math.sin(v * Math.PI * 2)],
    length: 0.47,
    radius: () => 0.025,
    gap: 0.0125,
    len: 0.05,
    spiral: 0.6,
    up: [1, 0, 0],
    color: (a) => (Math.sin(a * 2 + 0.6) > 0.2 ? bright : tint('iron', 1.0)),
    glow: 0.12,
    cloth,
    ord: () => 0.6,
    hold: () => hung,
    steps: 18,
  });
  for (const y of [0.615, 0.99])
    tube(o, { path: (v) => [0.066 * Math.cos(v * Math.PI * 2), y, 0.066 * Math.sin(v * Math.PI * 2)], length: 0.41, radius: () => 0.0135, gap: 0.0125, len: 0.05, spiral: 0.9, up: [0, 1, 0], color: () => gold, glow: 0.36, cloth, ord: () => 0.62, hold: () => hung, sides: 5, steps: 14 });
  for (const s of [0, 1, 2])
    for (let k = 0; k < 7; k++) {
      const a = 0.27 + (s * Math.PI * 2) / 3 + 0.12 * (k & 1 ? 1 : -1);
      const y = 0.72 + k * 0.034;
      const r = 0.149 * Math.sqrt(Math.max(0.05, 1 - ((y - 0.82) / 0.155) ** 2)) + 0.007;
      const n: P3 = norm([Math.cos(a), (y - 0.82) * 4, Math.sin(a)]);
      const q: P3 = [r * Math.cos(a), y, r * Math.sin(a)];
      o.stitch(q, [Math.sin(a) * 0.036 * (k & 1 ? 1 : -1), 0.044, -Math.cos(a) * 0.036 * (k & 1 ? 1 : -1)], n, 0.011, black, 0.02, 0.63, hung);
      for (const m of [1, -1]) o.stitch(add(q, n, 0.004 + 0.002 * m), [-Math.sin(a) * 0.062, 0.026 * m, Math.cos(a) * 0.062], n, 0.0085, red, 0.4, 0.64, hung);
    }
  // Laced up the back, as she is.
  for (const p of seams)
    for (let k = 0; k < 3; k++) for (const m of [1, -1]) o.stitch([p[0], p[1] + (k - 1) * 0.011, p[2] - 0.022 - 0.004 * (m + 1)], [0.13 * m, 0.072, 0], [0, 0.1, -1], 0.0135, red, 0.4, 0.3 + 0.4 * p[1], p[1] > 0.9 ? { a: BONE.spine } : { a: BONE.coatBL, b: BONE.coatBR, w: 0.5 });
  face(o, like, 0.8);
  return o;
}
