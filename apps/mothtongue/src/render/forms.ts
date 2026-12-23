// The six things this field can make of you, laid out as patterns for sewing.

import type { Baked } from '../sculpt/jobs.ts';
import { BONE } from '../sculpt/rig.ts';
import type { P3 } from '../sculpt/shape.ts';
import type { CryId } from '../sim/types.ts';
import { hash, noise3 } from './noise.ts';
import { mixTint, tint } from './palette.ts';
import { Pattern, type Hold, type Rgb } from './stitch.ts';

const add = (a: P3, b: P3, k = 1): P3 => [a[0] + b[0] * k, a[1] + b[1] * k, a[2] + b[2] * k];
const sub = (a: P3, b: P3): P3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const mul = (a: P3, k: number): P3 => [a[0] * k, a[1] * k, a[2] * k];
const dot = (a: P3, b: P3): number => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a: P3, b: P3): P3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const norm = (a: P3): P3 => mul(a, 1 / (Math.hypot(a[0], a[1], a[2]) || 1));
const mix = (a: number, b: number, t: number): number => a + (b - a) * t;
const sat = (v: number): number => Math.max(0, Math.min(1, v));

/** The colours each of them was sewn in. */
export const THREAD: Record<CryId, readonly Rgb[]> = {
  fire: [tint('goldPale', 1.2), mixTint('gold', 'madderBright', 0.5, 1.3), tint('madderBright', 1.1)],
  wings: [tint('oatPale', 1.1), tint('gold', 1.2), tint('indigoPale', 1.2)],
  horns: [tint('goldPale', 1.1), tint('madderBright', 1.1), tint('moss', 1.5)],
  giant: [tint('gold', 1.25), tint('indigoPale', 1.3), tint('madderBright', 1.1)],
  arms: [tint('oatPale', 1.1), tint('madderBright', 1.1), tint('indigoPale', 1.3)],
  crows: [tint('indigoPale', 1.1), tint('crow', 1.2), tint('oatPale', 0.9)],
};

/** How threadbare a lie gets before it begins to lose its shape. */
const FRAY = 0.42;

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
  faces?: 1 | 2;
  edge?: Rgb;
  edgeWidth?: number;
  thick?: number;
  steps?: number;
}

/** A feather, a flame, a thorn: something long with a middle and two edges. */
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
  const faces = l.faces ?? 2;
  const put = (lane: number, a: number, v: number, along: number, out: number, len: number, width: number, c: Rgb, g: number, lift = 0): void => {
    const q = at(a, v);
    const d = norm(add(mul(q.t, along), q.side, out));
    for (let f = 0; f < faces; f++) {
      const n = f === 0 ? q.n : mul(q.n, -1);
      const j = 0.92 + 0.2 * hash(o.count * 3 + 1);
      o.thread = lane + f;
      o.stitch(add(q.p, n, 0.004 + lift), mul(d, len * j), n, width, [c[0] * j, c[1] * j, c[2] * j], g, l.ord(v), l.hold(v), fl(v));
    }
    o.thread = -1;
  };
  const slant = l.slant ?? 0;
  const most = Math.max(...[0.1, 0.25, 0.4, 0.55, 0.7, 0.85].map(l.wide));
  if (slant === 0) {
    const lanes = Math.ceil(most / l.gap);
    const first = o.fresh((lanes * 2 + 1) * faces);
    for (let i = -lanes; i <= lanes; i++) {
      const lane = first + (i + lanes) * faces;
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
    const first = o.fresh(2 * faces);
    for (const m of [-1, 1]) {
      const lane = first + (m > 0 ? faces : 0);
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
    const first = o.fresh(3 * faces);
    for (let i = 0; i < n; i++) {
      const v = (i + 0.5) / n;
      const w = l.wide(v);
      const dw = (l.wide(Math.min(1, v + 0.02)) - l.wide(Math.max(0, v - 0.02))) / (0.04 * l.length);
      for (const m of [-1, 1]) put(first + (m > 0 ? faces : 0), m * w, v, 1, m * dw, (l.length / n) * 1.3 * Math.min(3, Math.hypot(1, dw)), ew, l.edge, glow(m, v) + 0.06, 0.004);
      if (slant > 0 && v < 0.93) put(first + 2 * faces, 0, v, 1, 0, (l.length / n) * 1.25, ew * 0.9, l.edge, glow(0, v) + 0.06, 0.007);
    }
  }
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
  path: (v: number) => P3;
  length: number;
  radius: (v: number) => number;
  gap: number;
  len: number;
  /** How far round a stitch leans as it runs along. */
  spiral?: number;
  color: (a: number, v: number) => Rgb;
  glow?: number;
  cloth: Rgb;
  ord: (v: number) => number;
  hold: (v: number) => Hold;
  up?: P3;
  sides?: number;
  steps?: number;
  cap?: boolean;
  thick?: number;
}

export function tube(o: Pattern, t: Tube): void {
  const up = t.up ?? [0, 0, 1];
  const at = (a: number, v: number, off = 0): { p: P3; n: P3; t: P3 } => {
    const e = 0.02;
    const dir = norm(sub(t.path(Math.min(1, v + e)), t.path(Math.max(0, v - e))));
    const side = norm(cross(dir, up));
    const top = cross(side, dir);
    const n = add(mul(side, Math.cos(a)), top, Math.sin(a));
    return { p: add(t.path(v), n, t.radius(v) + off), n, t: dir };
  };
  const most = Math.max(...[0, 0.25, 0.5, 0.75, 1].map(t.radius));
  const lanes = Math.max(3, Math.round((Math.PI * 2 * most) / t.gap));
  const step = (t.len * 0.84) / t.length;
  const first = o.fresh(lanes);
  for (let i = 0; i < lanes; i++) {
    o.thread = first + i;
    for (let v = ((i & 1 ? 0.5 : 0) + 0.3) * step; v < 1; v += step) {
      const share = t.radius(v) / most;
      if (Math.floor((i + 1) * share) === Math.floor(i * share)) continue;
      const a = (i / lanes) * Math.PI * 2 + (t.spiral ?? 0) * v * t.length;
      const q = at(a, v, 0.002);
      const lean = add(q.t, cross(q.n, q.t), (t.spiral ?? 0) * t.radius(v) * -1);
      const j = 0.9 + 0.22 * hash(o.count * 3 + 2);
      const c = t.color(a, v);
      o.stitch(q.p, mul(norm(lean), t.len * j), q.n, t.gap * (t.thick ?? 1.5), [c[0] * j, c[1] * j, c[2] * j], t.glow ?? 0.12, t.ord(v), t.hold(v), 0);
    }
  }
  o.thread = -1;
  const sides = t.sides ?? 7;
  const rows = t.steps ?? Math.max(2, Math.round(t.length / 0.12));
  const ids: number[][] = [];
  for (let j = 0; j <= rows; j++) {
    const v = j / rows;
    ids.push(Array.from({ length: sides }, (_, i) => {
      const q = at((i / sides) * Math.PI * 2, v, -0.001);
      return o.cloth(q.p, q.n, t.cloth, t.ord(v) + 0.02, t.hold(v));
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

type Flame = (base: P3, dir: P3, l: number, w: number, curl: number, face: P3, hold: Hold, start: number, coarse?: number, cool?: number) => void;

/**
 * Something that sews one lick of flame on to a pattern: fat at the hip, turned over at the point, in bands
 * of colour one inside the other, with a gold cord couched down all the way round. Real fire has no outline.
 */
function flameOn(o: Pattern): Flame {
  const pale = tint('goldPale', 1.25);
  const gold = tint('gold', 1.3);
  const orange = mixTint('gold', 'madderBright', 0.6, 1.3);
  const red = tint('madderBright', 1.0);
  const cord = tint('goldPale', 1.1);
  const cloth = mixTint('madderBright', 'gold', 0.22, 0.62);
  return (base, dir, l, w, curl, face, hold, start, coarse = 1, cool = 0) => {
    const d = norm(dir);
    const side = norm(cross(d, face));
    const pts: P3[] = [
      base,
      add(add(base, d, l * 0.24), side, l * 0.09 * curl),
      add(add(base, d, l * 0.52), side, l * 0.02 * curl),
      add(add(base, d, l * 0.78), side, -l * 0.08 * curl),
      add(add(base, d, l), side, l * 0.05 * curl),
    ];
    const s = spineOf(pts, face);
    leaf(o, {
      ...s,
      wide: (v) => w * Math.pow(Math.sin(Math.PI * Math.min(1, 0.2 + v * 0.8) ** 0.82), 0.92) * (v > 0.62 ? 1 - 0.32 * ((v - 0.62) / 0.38) : 1) + 0.003,
      cup: 0.3,
      gap: 0.0165 * coarse,
      len: 0.082 * coarse,
      color: (u, v) => {
        // Each band keeps the shape of the one outside it.
        const x = cool + (1 - cool) * Math.max(Math.abs(u) * (0.62 + 0.38 * sat(v * 3)), v * 1.04 - 0.02);
        return x < 0.34 ? pale : x < 0.56 ? gold : x < 0.79 ? orange : red;
      },
      glow: (u, v) => mix(1.35, 0.55, sat(Math.max(Math.abs(u), v))),
      cloth,
      ord: (v) => start + (0.985 - start) * (0.12 + 0.88 * v),
      hold: () => hold,
      flutter: (v) => 0.05 * v * v * Math.min(1.4, l),
      edge: cord,
      edgeWidth: 0.02 * coarse,
    });
  };
}

/** Clumps in the front of a wave of flame, one bone each, each facing +z. */
export const FRONT = 11;

export function flameFront(): Pattern {
  const o = new Pattern();
  const flame = flameOn(o);
  for (let i = 0; i < FRONT; i++) {
    const h = (k: number): number => hash(i * 5 + k);
    const m = i % 2 ? 1 : -1;
    // A tall one leaning the way it is going, and a small one running in front of it, so that each can be told from the next.
    flame([m * 0.02, -0.05, -0.05], [(h(1) - 0.5) * 0.3, 1, 0.3], 1.28 + 0.42 * h(2), 0.195, m, [0.1, 0.3, 1], { a: i }, 0.02, 1.32, 0.16);
    flame([m * -0.19, -0.05, 0.14], [m * -0.3, 1, 0.4], 0.62 + 0.26 * h(3), 0.13, -m, [m * -0.15, 0.3, 1], { a: i }, 0.12, 1.2, 0.1);
  }
  return o;
}

/** Rows of long stitches running outwards over the ground, one unit across. */
export function ripple(colors: readonly Rgb[], glow: number): Pattern {
  const o = new Pattern();
  const rows = 5;
  for (let j = 0; j < rows; j++) {
    const r = 0.5 + (j / (rows - 1)) * 0.5;
    const n = Math.round(26 + r * 26);
    for (let i = 0; i < n; i++) {
      const a = ((i + (j & 1) * 0.5) / n) * Math.PI * 2;
      const l = 0.13 + 0.09 * hash(i * 3 + j);
      const x = Math.sin(a);
      const z = Math.cos(a);
      const c = colors[(j + (hash(i + j * 9) > 0.7 ? 1 : 0)) % colors.length] as Rgb;
      const w = r + 0.03 * Math.sin(a * 9 + j);
      o.stitch([x * w, 0.012 + 0.02 * hash(i + j), z * w], [x * l, 0.006, z * l], [0, 1, 0], 0.02 + 0.007 * hash(i + 4), c, glow, 0.92 * (j / rows) + 0.07 * hash(i * 7 + j), { a: 0 });
    }
  }
  return o;
}

/** One lick of the fire she stands in: where on her it catches, which way it goes, and how far. */
export interface Lick {
  on: number;
  at: P3;
  dir: P3;
  l: number;
  w: number;
  curl: number;
  /** How late it catches. */
  start: number;
}

/**
 * She burns the way saints do in old pictures: licks in rows, one row behind another, all round the outline
 * of her and nowhere across the middle. The player looks at her back all night, and her face is the point of it.
 */
export const LICKS: readonly Lick[] = (() => {
  const list: Lick[] = [];
  const put = (on: number, at: P3, dir: P3, l: number, fat: number, curl: number, start: number): void => {
    list.push({ on, at, dir, l, w: l * fat, curl, start });
  };
  for (const m of [1, -1]) {
    const L = m > 0;
    const coatB = L ? BONE.coatBL : BONE.coatBR;
    const coatF = L ? BONE.coatFL : BONE.coatFR;
    // The great ones, at the back.
    put(BONE.head, [m * 0.07, 1.6, -0.13], [m * 0.16, 1, -0.05], 1.12, 0.17, m, 0.3);
    put(BONE.chest, [m * 0.19, 1.4, -0.16], [m * 0.32, 1, -0.06], 1.16, 0.165, -m, 0.12);
    put(BONE.chest, [m * 0.26, 1.2, -0.17], [m * 0.56, 1, -0.08], 1.02, 0.17, m, 0.1);
    put(BONE.hips, [m * 0.27, 0.98, -0.17], [m * 0.8, 1, -0.1], 0.84, 0.18, -m, 0.14);
    put(coatB, [m * 0.29, 0.74, -0.17], [m * 1.0, 1, -0.12], 0.7, 0.19, m, 0.2);
    put(coatB, [m * 0.31, 0.5, -0.16], [m * 1.15, 1, -0.14], 0.56, 0.2, -m, 0.3);
    // Smaller, in the gaps, and nearer.
    put(BONE.head, [m * 0.13, 1.5, -0.07], [m * 0.34, 1, 0], 0.72, 0.17, -m, 0.36);
    put(BONE.chest, [m * 0.24, 1.3, -0.08], [m * 0.5, 1, 0.02], 0.74, 0.17, m, 0.26);
    put(BONE.hips, [m * 0.28, 0.88, -0.07], [m * 0.74, 1, 0.02], 0.56, 0.19, -m, 0.3);
    put(coatF, [m * 0.31, 0.62, 0.0], [m * 0.95, 1, 0.05], 0.46, 0.2, m, 0.36);
    // The hem, all the way round but for where it is laced.
    for (let i = 0; i < 4; i++) {
      const a = 0.42 + i * 0.66;
      const x = m * Math.sin(a);
      const z = Math.cos(a);
      put(z < 0 ? coatB : coatF, [x * 0.35, 0.27 + 0.03 * (i & 1), z * 0.32 - 0.02], [x * 0.55, 1, z * 0.5], 0.4 + 0.07 * hash(i + (L ? 3 : 9)), 0.2, i & 1 ? m : -m, 0.4 + 0.04 * i);
    }
    // Along the sleeve.
    put(L ? BONE.armL : BONE.armR, [m * 0.29, 1.21, -0.04], [m * 0.42, 1, -0.04], 0.5, 0.19, m, 0.4);
    put(L ? BONE.foreL : BONE.foreR, [m * 0.4, 1.07, -0.02], [m * 0.52, 1, -0.02], 0.44, 0.2, -m, 0.46);
    put(L ? BONE.foreL : BONE.foreR, [m * 0.49, 0.94, 0.0], [m * 0.7, 1, 0.02], 0.36, 0.21, m, 0.52);
  }
  // And one straight up, for a crest.
  put(BONE.head, [0, 1.63, -0.1], [0.03, 1, -0.04], 1.34, 0.155, 1, 0.24);
  return list;
})();

export function flames(): Pattern {
  const o = new Pattern();
  o.fray = FRAY;
  const flame = flameOn(o);
  // Each has a bone of its own, so that they always burn upwards, whatever her sleeves are doing.
  LICKS.forEach((k, i) => flame(k.at, k.dir, k.l, k.w, k.curl, [k.at[0] * -0.25, 0.12, 1], { a: i }, k.start));
  return o;
}

// ------------------------------------------------------------------ antlers

export function antlers(): Pattern {
  const o = new Pattern();
  o.fray = FRAY;
  const bone = tint('goldPale', 0.95);
  const gold = tint('gold', 1.1);
  const red = tint('madderBright', 0.85);
  const dark = tint('madderDeep', 0.3);
  const green = tint('sage', 1.05);
  const moss = tint('moss', 1.0);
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
      // Barber's bands of madder, and gold at the points.
      color: (a, v) => (v > 1 - 0.12 / length ? gold : Math.sin(v * length * 21 + a) > 0.62 ? red : bone),
      glow: 0.2,
      cloth: dark,
      ord: (v) => mix(from, to, v),
      hold,
      sides: 6,
    });
  };
  for (const m of [1, -1]) {
    const s = (x: number, y: number, z: number): P3 => [m * x, y, z];
    branch([s(0.055, 1.6, 0.03), s(0.16, 1.82, -0.05), s(0.44, 2.04, -0.13), s(0.7, 2.34, -0.06), s(0.74, 2.74, 0.1), s(0.62, 3.02, 0.2)], 0.05, 0.013, 0.02, 0.96);
    // Tines, each off the beam and up.
    branch([s(0.12, 1.75, -0.02), s(0.16, 1.86, 0.18), s(0.2, 2.08, 0.32)], 0.034, 0.009, 0.24, 0.5);
    branch([s(0.36, 1.99, -0.11), s(0.4, 2.14, 0.08), s(0.36, 2.42, 0.19)], 0.034, 0.009, 0.36, 0.68);
    branch([s(0.62, 2.24, -0.09), s(0.86, 2.36, -0.12), s(1.04, 2.62, -0.06)], 0.033, 0.009, 0.5, 0.82);
    branch([s(0.73, 2.5, 0.0), s(0.94, 2.72, 0.02), s(1.0, 2.99, 0.1)], 0.028, 0.008, 0.62, 0.9);
    branch([s(0.72, 2.6, 0.04), s(0.54, 2.74, 0.02), s(0.42, 2.98, 0.0)], 0.026, 0.008, 0.68, 0.94);
    branch([s(0.24, 1.9, -0.08), s(0.2, 2.06, -0.2), s(0.26, 2.3, -0.3)], 0.028, 0.008, 0.3, 0.58);
  }
  // A ruff of leaves, as if she had come through a hedge to get here.
  for (let ring = 0; ring < 2; ring++)
    for (let i = 0; i < 15; i++) {
      const a = (i / 15) * Math.PI * 2 + ring * 0.21;
      const x = Math.sin(a);
      const z = Math.cos(a);
      const y = 1.36 - ring * 0.05;
      const r = 0.2 + ring * 0.05;
      const l = 0.3 + 0.12 * hash(i + ring * 20) + ring * 0.07;
      const base: P3 = [x * r, y, z * r * 0.86];
      const d: P3 = [x, -0.42 - ring * 0.3, z];
      const s = spineOf([base, add(base, norm(d), l * 0.5), add(add(base, norm(d), l), [0, 0.05, 0])], [x * 0.5, 1, z * 0.5]);
      const c = (i + ring) % 3 === 0 ? moss : green;
      leaf(o, {
        ...s,
        wide: (v) => 0.066 * Math.sin(Math.PI * Math.min(1, 0.1 + v * 0.92)) ** 0.8 + 0.003,
        cup: -0.3,
        gap: 0.0125,
        len: 0.05,
        slant: 0.62,
        color: (u, v) => (v > 0.8 ? red : Math.abs(u) > 0.7 ? moss : c),
        glow: () => 0.14,
        cloth: tint('mossDark', 0.35),
        ord: (v) => 0.14 + ring * 0.2 + 0.3 * hash(i + 3) + 0.2 * v,
        hold: () => ({ a: BONE.chest }),
        faces: 1,
        edge: gold,
        edgeWidth: 0.013,
      });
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
          if (kind === 1) return v > 0.74 ? mist : Math.abs(u) > 0.74 ? mist : pale;
          return v > 0.7 ? gold : v > 0.52 ? red : cream;
        },
        glow: () => 0.17,
        cloth,
        ord: (v) => mix(from, to, v),
        hold: () => hold,
        flutter: (v) => 0.02 * v * v * l,
        edge: kind === 2 ? red : gold,
        edgeWidth: 0.016,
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

/** Two bones an arm, each running up from its own joint. */
export function arms(): Pattern {
  const o = new Pattern();
  o.fray = FRAY;
  const oat = tint('oat', 1.15);
  const pale = tint('goldPale', 1.0);
  const gold = tint('gold', 1.15);
  const red = tint('madderBright', 0.85);
  const blue = tint('indigo', 1.35);
  const cloth = tint('oatDark', 0.22);
  for (let i = 0; i < ARMS; i++) {
    const stripe = [red, blue, red, blue][i % 4] as Rgb;
    const a = i * 2;
    const b = i * 2 + 1;
    const start = 0.04 + 0.42 * (Math.floor(i / 2) / (ARMS / 2 - 1));
    const upTo = Math.min(0.97, start + 0.5);
    const at = (v: number): number => mix(start, upTo, v);
    tube(o, {
      path: (v) => [0.02 * Math.sin(v * 3), v * ARM.upper, 0],
      length: ARM.upper,
      radius: (v) => mix(0.056, 0.064, Math.sin(v * Math.PI)) * (1 - 0.12 * v),
      gap: 0.0165,
      len: 0.082,
      spiral: 1.4,
      color: (_, v) => (Math.sin(v * 26) > 0.72 ? stripe : oat),
      glow: 0.17,
      cloth,
      ord: (v) => at(v * 0.4),
      hold: (v) => (v > 0.9 ? { a, b, w: 0.5 } : { a }),
      steps: 6,
    });
    tube(o, {
      path: (v) => [0, v * ARM.fore, 0],
      length: ARM.fore,
      radius: (v) => (v > 0.8 ? mix(0.058, 0.076, (v - 0.8) / 0.2) : mix(0.056, 0.048, v / 0.8)),
      gap: 0.0165,
      len: 0.082,
      spiral: 1.4,
      color: (_, v) => (v > 0.9 ? gold : v > 0.8 ? stripe : Math.sin(v * 24 + 1) > 0.74 ? stripe : oat),
      glow: 0.17,
      cloth,
      ord: (v) => at(0.4 + v * 0.38),
      hold: () => ({ a: b }),
      steps: 7,
    });
    const finger = (pts: P3[], r: number): void => {
      const path = through(pts);
      tube(o, { path, length: lengthOf(path), radius: (v) => r * (1 - 0.35 * v * v), gap: 0.0125, len: 0.052, color: (_, v) => (v > 0.82 ? gold : pale), glow: 0.24, cloth, ord: (v) => at(0.8 + v * 0.2), hold: () => ({ a: b }), sides: 5, steps: 4, cap: true });
    };
    const y = ARM.fore;
    // A flat palm and five fingers held well apart, so that nobody could take it for anything but a hand.
    tube(o, {
      path: (v) => [0, y - 0.02 + v * 0.15, 0.004],
      length: 0.15,
      radius: (v) => 0.034 + 0.03 * Math.sin(Math.min(1, v * 1.15) * Math.PI * 0.72),
      gap: 0.0135,
      len: 0.058,
      color: () => pale,
      glow: 0.24,
      cloth,
      ord: () => at(0.78),
      hold: () => ({ a: b }),
      steps: 4,
    });
    for (let f = 0; f < 4; f++) {
      const x = (f - 1.5) * 0.034;
      const l = [0.15, 0.185, 0.175, 0.135][f] as number;
      finger([[x, y + 0.1, 0.004], [x * 1.5, y + 0.12 + l * 0.5, 0.0], [x * 2.6, y + 0.12 + l, 0.034]], 0.0185);
    }
    const side = i % 2 === 0 ? -1 : 1;
    finger([[side * 0.035, y + 0.02, 0.01], [side * 0.1, y + 0.075, 0.02], [side * 0.145, y + 0.15, 0.03]], 0.02);
  }
  return o;
}

// ------------------------------------------------------------------ crows

export const FLOCK = 24;

/** The ones that hold on: which bone, where, which way they face, what is up, and how far open their wings are. */
export interface Perch {
  bone: number;
  at: P3;
  nose: P3;
  up: P3;
  open: number;
}

/**
 * On her hood, her shoulders, her sleeves and the corners of her coat, so that her outline is all beaks and
 * wings, and never across the middle of her back, where the Tongue hangs and the coat is laced.
 */
export const PERCHES: readonly Perch[] = [
  { bone: BONE.head, at: [0, 1.78, -0.05], nose: [0.12, 0.3, 1], up: [0, 1, -0.3], open: 1 },
  ...[1, -1].flatMap((m): Perch[] => {
    const L = m > 0;
    return [
      { bone: BONE.chest, at: [m * 0.29, 1.43, -0.06], nose: [m * 0.85, 0.62, 0.1], up: [-m * 0.55, 0.75, -0.55], open: 1 },
      { bone: L ? BONE.foreL : BONE.foreR, at: [m * 0.47, 1.02, -0.02], nose: [m * 1, 0.2, 0.25], up: [m * 0.1, 1, -0.45], open: 0.85 },
      { bone: L ? BONE.coatBL : BONE.coatBR, at: [m * 0.37, 0.52, -0.2], nose: [m * 0.9, 0.15, -0.5], up: [m * 0.3, 0.7, -0.7], open: 0.7 },
    ];
  }),
];

/** Three bones a crow: body, left wing, right wing. Nose along +z. */
export function crowCloak(): Pattern {
  const o = new Pattern();
  o.fray = FRAY;
  const black = tint('crow', 0.82);
  const blue = tint('indigo', 0.5);
  const sheen = tint('indigo', 0.92);
  const line = mixTint('gold', 'goldPale', 0.5, 1.02);
  const gold = tint('gold', 1.25);
  const red = tint('madderBright', 0.92);
  const cloth = tint('crow', 0.32);
  for (let i = 0; i < FLOCK; i++) {
    const b = i * 3;
    const o0 = 0.05 + 0.86 * ((i * 0.618) % 1);
    const ord = (v: number): number => o0 + 0.06 * v;
    // Beak, head, neck, back and tail.
    const spine = spineOf([[0, 0.005, 0.3], [0, 0.045, 0.13], [0, 0.03, -0.1], [0, -0.01, -0.38]], [0, 1, 0]);
    leaf(o, {
      ...spine,
      wide: (v) =>
        v < 0.14 ? 0.004 + v * 0.15 : v < 0.32 ? 0.025 + 0.034 * Math.sin(((v - 0.14) / 0.18) * Math.PI * 0.72) : v < 0.72 ? 0.048 + 0.042 * Math.sin(((v - 0.32) / 0.4) * Math.PI * 0.86) : 0.05 + (v - 0.72) * 0.16,
      cup: -0.55,
      gap: 0.0155,
      len: 0.062,
      color: (u, v) => (v < 0.13 ? gold : v > 0.8 ? blue : Math.abs(u) < 0.22 && v > 0.3 ? sheen : black),
      // The outline catches what light there is, or they would be holes in the night.
      glow: (u, v) => (Math.abs(u) > 0.97 ? 0.4 : v < 0.13 ? 0.3 : 0.1),
      cloth,
      ord,
      hold: () => ({ a: b }),
      steps: 9,
      edge: line,
      edgeWidth: 0.0105,
    });
    for (const m of [1, -1]) o.stitch([m * 0.03, 0.06, 0.155], [m * 0.013, 0, 0.013], [m * 0.4, 1, 0], 0.019, gold, 0.9, ord(0), { a: b });
    for (const m of [1, -1]) {
      const w = m > 0 ? b + 1 : b + 2;
      const wing = spineOf([[m * 0.03, 0.02, 0.05], [m * 0.21, 0.04, 0.1], [m * 0.45, 0.02, 0.0]], [0, 1, 0]);
      leaf(o, {
        ...wing,
        wide: (v) => 0.112 * Math.min(1, 0.55 + v * 1.6) * Math.sqrt(Math.max(0, 1 - v * 0.9)) + 0.004,
        cup: -0.12,
        gap: 0.0185,
        len: 0.075,
        slant: 1.0,
        color: (u, v) => (u * m > 0.5 ? (v < 0.42 ? red : sheen) : v > 0.74 ? blue : black),
        glow: (u) => (Math.abs(u) > 0.97 ? 0.4 : 0.1),
        cloth,
        ord,
        hold: () => ({ a: w }),
        edge: line,
        edgeWidth: 0.0115,
        steps: 4,
      });
      // The long feathers at the end of it, held a little apart.
      for (let k = 0; k < 3; k++) {
        const from: P3 = [m * (0.35 + 0.035 * k), 0.018, -0.07 + 0.045 * k];
        const to: P3 = [m * (0.49 + 0.055 * k), 0.012, -0.17 + 0.07 * k];
        const mid: P3 = [(from[0] + to[0]) / 2, 0.026, (from[2] + to[2]) / 2];
        leaf(o, {
          ...spineOf([from, mid, to], [0, 1, 0]),
          wide: (v) => 0.032 * Math.min(1, 0.6 + v * 2) * Math.sqrt(Math.max(0, 1 - v)) + 0.003,
          cup: 0,
          gap: 0.0135,
          len: 0.115,
          color: (u) => (u * m > 0.3 ? blue : black),
          glow: () => 0.08,
          cloth,
          ord,
          hold: () => ({ a: w }),
          steps: 2,
        });
      }
    }
  }
  return o;
}
const v3Edge = (a: Rgb, b: Rgb): Rgb => [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2, (a[2] + b[2]) / 2];

/** Feathers sewn to her own coat, so that there is something left when the birds have gone up. */
export function crowRuff(): Pattern {
  const o = new Pattern();
  o.fray = FRAY;
  const black = tint('crow', 0.9);
  const blue = tint('indigo', 0.42);
  const sheen = tint('indigo', 0.62);
  const cloth = tint('crow', 0.32);
  const quill = (base: P3, dir: P3, l: number, w: number, face: P3, hold: Hold, from: number): void => {
    const d = norm(dir);
    leaf(o, {
      ...spineOf([base, add(base, d, l * 0.5), add(add(base, d, l), [0, -0.03, 0])], face),
      wide: (v) => w * Math.min(1, 0.5 + v * 2) * Math.min(1, Math.sqrt(Math.max(0, 1 - v)) * 1.8) + 0.003,
      cup: -0.2,
      gap: 0.0165,
      len: 0.075,
      slant: 0.55,
      color: (u, v) => (v > 0.78 ? blue : Math.abs(u) > 0.78 ? sheen : black),
      glow: () => 0.08,
      cloth,
      ord: (v) => from + 0.24 * v,
      hold: () => hold,
      flutter: (v) => 0.035 * v * v,
      edge: v3Edge(blue, sheen),
      edgeWidth: 0.01,
    });
  };
  // A mantle over the shoulders.
  for (let row = 0; row < 2; row++)
    for (let i = 0; i < 15; i++) {
      const a = Math.PI + ((i - 7 + (row % 2) * 0.5) / 7) * 2.3;
      const x = Math.sin(a);
      const z = Math.cos(a);
      const y = 1.335 - row * 0.085;
      const r = 0.22 + row * 0.055;
      quill([x * r, y, z * r * 0.78 - 0.01], [x * 0.75, -1, z * 0.6], 0.28 + 0.06 * hash(i + row * 9), 0.05, [x, 0.5, z], { a: BONE.chest }, 0.06 + row * 0.2 + 0.18 * hash(i * 3 + row));
    }
  // Long tails down either side of the coat, open at the back where it is laced.
  for (const m of [1, -1])
    for (let i = 0; i < 6; i++) {
      const a = Math.PI + m * (0.5 + i * 0.3);
      const x = Math.sin(a);
      const z = Math.cos(a);
      const b = z < 0 ? (x > 0 ? BONE.coatBL : BONE.coatBR) : x > 0 ? BONE.coatFL : BONE.coatFR;
      quill([x * 0.31, 0.8 - 0.03 * (i % 2), z * 0.28 - 0.02], [x * 0.5, -1, z * 0.5], 0.5 + 0.12 * hash(i + 60), 0.06, [x, 0.4, z], { a: b }, 0.5 + 0.2 * hash(i + 70));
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
    // A cord down either side, which is what keeps a shadow on.
    for (const m of [1, -1]) o.stitch([m * 0.49, 0.02, 0], [m * 0.012, 0, 0.085], [0, 1, 0], 0.036, gold, 0.42, ord(s), at(s));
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

/** Her face, in cross-stitch, as somebody would sew it who had only seen it by firelight. */
function face(o: Pattern, ord: number): void {
  const skin = tint('skinDeep', 1.5);
  const warm = tint('skinTan', 1.35);
  const shade = tint('skinDeep', 0.75);
  const dark = tint('crow', 0.8);
  const white = tint('goldPale', 1.25);
  const red = tint('madderBright', 1.15);
  const mid = 1.508;
  const step = 0.0064;
  const hold = { a: BONE.head };
  for (let r = 0; ; r++) {
    const y = 1.408 + r * step;
    if (y > 1.606) break;
    const k = (y - mid) / 0.104;
    const wide = 0.071 * Math.sqrt(Math.max(0, 1 - Math.abs(k) ** 2.3)) * (y < mid ? 1 - 0.18 * -k : 1);
    for (let x = -wide + (r & 1 ? 0.004 : 0); x <= wide; x += 0.0078) {
      const ax = Math.abs(x);
      const eye = Math.hypot((ax - 0.0295) / 0.0185, (y - 1.541) / 0.0095);
      const lid = Math.hypot((ax - 0.0295) / 0.0235, (y - 1.5425) / 0.0145);
      const brow = Math.abs(y - (1.5655 - 0.5 * Math.max(0, ax - 0.032))) < 0.0042 && ax > 0.011 && ax < 0.052;
      const nose = ax < 0.0065 && y > 1.5 && y < 1.55;
      const nostril = ax > 0.004 && ax < 0.0165 && Math.abs(y - 1.4965) < 0.0038;
      const smile = 1.4595 + 5.5 * x * x;
      const mouth = ax < 0.027 && Math.abs(y - smile) < 0.0062 * (1 - (ax / 0.031) ** 2);
      const cheek = Math.hypot((ax - 0.046) / 0.017, (y - 1.497) / 0.013) < 1;
      const c = y > 1.5835 - 0.6 * ax ? dark : eye < 1 ? (Math.hypot((ax - 0.0285) / 0.0088, (y - 1.541) / 0.0095) < 0.85 ? dark : white) : lid < 1 || brow ? dark : mouth ? red : nostril ? shade : nose ? warm : cheek ? red : ax > wide - 0.013 ? shade : k > 0.1 ? warm : skin;
      // Only what is white of an eye shines by itself.
      const glow = c === white ? 3.2 : c === red && mouth ? 0.5 : 0.3;
      const cc: Rgb = cheek && c === red ? [(red[0] + skin[0] * 2) / 3, (red[1] + skin[1] * 2) / 3, (red[2] + skin[2] * 2) / 3] : c;
      o.stitch([x, y, 0.196 - 3.4 * x * x - 1.2 * (y - 1.5) ** 2], [0.0098, r & 1 ? 0.0012 : -0.0012, 0], [x * 6, 0, 1], 0.0074, cc, glow, ord + 0.03 * hash(o.count), hold);
    }
  }
}

/**
 * Her own shape, cut from the plain copy that throws her shadow, and sewn in the colours of what she has on:
 * a shadow round the ankles, and her from the knees up. `like` is what to copy the colours from.
 */
export function giant(shape: Baked, like: Baked, joints: readonly P3[], seams: readonly P3[]): Pattern {
  const o = new Pattern();
  o.fray = FRAY;
  const dark = tint('indigo', 0.44);
  const blue = tint('indigo', 0.8);
  const gold = tint('gold', 1.2);
  // Her coat, as it is on the wall behind her: it is her shadow that stood up.
  // The moon is as blue as the thread is brown, and any brown with blue in it would come out grey.
  const oat = mixTint('timber', 'goldDeep', 0.55, 0.62);
  const warm = mixTint('timber', 'goldDeep', 0.85, 0.8);
  const fold = mixTint('bark', 'goldDeep', 0.35, 0.42);
  const red = tint('madderBright', 1.05);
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
  for (let i = 0; i < P.length / 3; i++) o.cloth(v3(P, i), v3(N, i), cloth, dusk(v3(P, i), holds[i] as Hold) + 0.05 * noise3((P[i * 3] as number) * 9, (P[i * 3 + 1] as number) * 3, (P[i * 3 + 2] as number) * 9), holds[i] as Hold);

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
    if (best < 0) return oat;
    const c = v3(like.color, best);
    const l = 0.3 * c[0] + 0.55 * c[1] + 0.15 * c[2];
    if (c[2] > c[0] * 1.1) return blue;
    if (c[0] > c[1] * 3) return red;
    if (l < 0.022) return black;
    if (c[0] > c[1] * 1.9) return skin;
    return (like.bake[best * 2] as number) < 0.66 ? fold : noise3(p[0] * 5, p[1] * 7, p[2] * 5) > 0.1 ? warm : oat;
  };

  // Long thin stitches, one beside the next. Short fat ones are scales.
  const row = 0.0475;
  const gap = 0.0061;
  const HOOD: P3 = [0, 1.505, 0.15];
  // How far a point is from the edge of the hood.
  const hole = (p: P3): number => (p[2] < 0.09 ? 1 : Math.hypot((p[0] - HOOD[0]) / 0.078, (p[1] - HOOD[1]) / 0.112) - 1);
  // The shadow comes up her coat in tongues, and lets go of her about the knee.
  const teeth = (p: P3): number => {
    const ang = Math.atan2(p[0], p[2]) / (Math.PI * 2) + 0.5;
    const t = Math.abs(((ang * 11) % 1) - 0.5) * 2;
    const u = Math.abs(((ang * 11 + 0.5) % 1) - 0.5) * 2;
    return p[1] - 0.46 - Math.max(0.27 * (1 - t) ** 1.3, 0.13 * (1 - u) ** 1.3);
  };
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
        const p = add(e0, seg, hash(laid * 5 + 1));
        const nn = norm(add(add(v3(N, ids[0]), v3(N, ids[1])), v3(N, ids[2])));
        if (iron) {
          const c = noise3(p[0] * 14, p[1] * 14, p[2] * 14) > 0.16 ? tint('ironWorn', 0.75) : tint('iron', 0.8);
          o.stitch(add(p, nn, 0.0012), mul(down, row * 0.95), nn, gap * 2.1, c, 0.08, 0.6, holds[ids[0]] as Hold);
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
  // Gold cord, couched down round everything that has an edge: the hood, the cuffs, and where the shadow leaves off.
  const cord = (field: (p: P3, h: Hold) => number): void => {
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
        if (a <= 0 === b <= 0 || Math.abs(a - b) > 0.5) continue;
        ends.push(add(at[i], sub(at[j], at[i]), a / (a - b)));
      }
      const e0 = ends[0];
      const e1 = ends[1];
      if (!e0 || !e1) continue;
      const seg = sub(e1, e0);
      const l = Math.hypot(seg[0], seg[1], seg[2]);
      if (l < 1e-5) continue;
      const nn = norm(add(add(v3(N, ids[0]), v3(N, ids[1])), v3(N, ids[2])));
      owed += l / 0.017;
      while (owed >= 1) {
        owed -= 1;
        const p = add(e0, seg, hash(o.count));
        o.stitch(add(p, nn, 0.006), mul(seg, 0.036 / l), nn, 0.0125, gold, 0.42, ordOf(p, hold), hold);
      }
    }
  };
  cord((p, h) => (sleeve(h) ? 1 : teeth(p)));
  cord((p, h) => {
    const m = sleeve(h);
    return m ? along(p, m).far - 0.815 : -1;
  });
  cord((p) => hole(p) - 0.1);
  // Laced up the back, as she is.
  for (const p of seams)
    for (let k = 0; k < 3; k++) for (const m of [1, -1]) o.stitch([p[0], p[1] + (k - 1) * 0.011, p[2] - 0.022 - 0.004 * (m + 1)], [0.13 * m, 0.072, 0], [0, 0.1, -1], 0.0135, red, 0.4, 0.3 + 0.4 * p[1], p[1] > 0.9 ? { a: BONE.spine } : { a: BONE.coatBL, b: BONE.coatBR, w: 0.5 });
  face(o, 0.8);
  return o;
}
