// The four lies that don't grow in a field: an iron gate with somebody in front of it, a hollow full of mist,
// a ford at dusk, and somebody else's head. Sewn like the rest of them, over whatever she has on.

import type { Baked } from '../sculpt/jobs.ts';
import { BONE } from '../sculpt/rig.ts';
import type { P3 } from '../sculpt/shape.ts';
import { FRAY, GILT, add, cross, edging, face, leaf, mix, mul, norm, sat, spineOf, sub, through, tube } from './forms.ts';
import { hash, noise3 } from './noise.ts';
import { mixTint, tint } from './palette.ts';
import { corner, curl, holdsOf, line } from './pieces.ts';
import { Pattern, type Hold, type Rgb } from './stitch.ts';

const both = [1, -1] as const;
const TAU = Math.PI * 2;

interface Sheet {
  /** A point of it: `a` across, `v` the way its threads run, both nought to one. */
  at: (a: number, v: number) => P3;
  /** How far that is, about. */
  across: number;
  along: number;
  gap: number;
  len: number;
  /** Whichever side of it faces away from here is the outside. */
  from: (a: number, v: number) => P3;
  color: (a: number, v: number) => Rgb | null;
  cloth: (a: number, v: number) => Rgb;
  glow?: number;
  ord: (a: number, v: number) => number;
  hold: (a: number, v: number) => Hold;
  flutter?: (a: number, v: number) => number;
  thick?: number;
  steps: readonly [number, number];
  /** Whether it goes all the way round and meets itself. */
  round?: boolean;
}

/** Anything that hangs, bulges, or goes round: laid like bricks along it, over dark cloth. */
export function sheet(o: Pattern, s: Sheet): void {
  const e = 0.012;
  const look = (a: number, v: number): { p: P3; n: P3; t: P3 } => {
    const p = s.at(a, v);
    const t = norm(sub(s.at(a, Math.min(1, v + e)), s.at(a, Math.max(0, v - e))));
    const u = sub(s.at(a + e, v), s.at(a - e, v));
    let n = norm(cross(t, u));
    const out = sub(p, s.from(a, v));
    if (n[0] * out[0] + n[1] * out[1] + n[2] * out[2] < 0) n = mul(n, -1);
    return { p, n, t };
  };
  const lanes = Math.max(2, Math.round(s.across / s.gap));
  const k = Math.max(1, Math.round(s.along / (s.len * 0.84)));
  const first = o.fresh(lanes);
  for (let i = 0; i < lanes; i++) {
    o.thread = first + i;
    const a = (i + 0.5) / lanes;
    for (let j = 0; j < k; j++) {
      const v = (j + (i & 1 ? 0.72 : 0.28)) / k;
      if (v > 0.995) continue;
      const c = s.color(a, v);
      if (!c) continue;
      const q = look(a, v);
      const w = 0.9 + 0.2 * hash(o.count * 3 + 7);
      o.stitch(add(q.p, q.n, 0.004), mul(q.t, s.len * (0.96 + 0.14 * hash(o.count))), q.n, s.gap * (s.thick ?? 1.55), [c[0] * w, c[1] * w, c[2] * w], s.glow ?? 0.12, s.ord(a, v), s.hold(a, v), s.flutter?.(a, v) ?? 0);
    }
  }
  o.thread = -1;
  const [na, nv] = s.steps;
  const ids = Array.from({ length: nv + 1 }, (_, j) =>
    Array.from({ length: na + (s.round ? 0 : 1) }, (_, i) => {
      const [a, v] = [i / na, j / nv];
      const q = look(a, v);
      return o.cloth(add(q.p, q.n, -0.002), q.n, s.cloth(a, v), s.ord(a, v) + 0.012, s.hold(a, v), s.flutter?.(a, v) ?? 0);
    }),
  );
  for (let j = 0; j < nv; j++)
    for (let i = 0; i < na; i++) {
      const [x, y] = [ids[j] as number[], ids[j + 1] as number[]];
      const l = (i + 1) % x.length;
      o.tri(x[i] as number, x[l] as number, y[l] as number);
      o.tri(x[i] as number, y[l] as number, y[i] as number);
    }
}

interface Over {
  gap: number;
  /** How far it is from one row to the next, and how long each stitch is. */
  row: number;
  len: number;
  lift: number;
  /** How far along the thread runs, just there; or nothing, where there is nothing to be sewn. */
  far: (p: P3, h: Hold) => number | null;
  /** Which way it runs. */
  run: (p: P3, h: Hold) => P3;
  color: (p: P3, n: P3, far: number, h: Hold) => Rgb;
  cloth: (p: P3, h: Hold) => Rgb;
  glow?: (p: P3, far: number) => number;
  ord: (p: P3, far: number, h: Hold) => number;
  lane: (p: P3, h: Hold) => number;
  hold?: (h: Hold) => Hold;
  thick?: number;
  /** If the thread goes round and round instead: how far round it is, just there, and how many stitches it takes. */
  round?: (p: P3, h: Hold) => readonly [at: number, many: number];
}

/** Sewn straight on to her, over the top of whatever is there. */
export function over(o: Pattern, like: Baked, s: Over): void {
  const holds = holdsOf(like);
  const I = like.index;
  const lanes = new Map<number, { ord: number; sew: () => void }[]>();
  const had = new Map<number, number>();
  const far = (i: number): number | null => s.far(corner(like.position, i), holds[i] as Hold);
  const under = (i: number): number => {
    const was = had.get(i);
    if (was !== undefined) return was;
    const [p, n, h] = [corner(like.position, i), corner(like.normal, i), holds[i] as Hold];
    const id = o.cloth(add(p, n, s.lift - 0.003), n, s.cloth(p, h), s.ord(p, far(i) ?? 0, h) + 0.012, s.hold?.(h) ?? h);
    had.set(i, id);
    return id;
  };
  let debt = 0;
  for (let t = 0; t < I.length; t += 3) {
    const ids = [I[t] as number, I[t + 1] as number, I[t + 2] as number] as const;
    const fs = ids.map(far);
    if (fs.some((f) => f === null)) continue;
    const [fa, fb, fc] = fs as [number, number, number];
    const [a, b, c] = ids.map((i) => corner(like.position, i)) as [P3, P3, P3];
    o.tri(under(ids[0]), under(ids[1]), under(ids[2]));
    const hi = Math.max(fa, fb, fc);
    for (let k = Math.ceil(Math.min(fa, fb, fc) / s.row); k * s.row < hi; k++) {
      const y = k * s.row;
      const ends: P3[] = [];
      for (const [p, q, hp, hq] of [[a, b, fa, fb], [b, c, fb, fc], [c, a, fc, fa]] as const) if (hp <= y !== hq <= y) ends.push(add(p, sub(q, p), (y - hp) / (hq - hp)));
      const [e0, e1] = ends;
      if (!e0 || !e1) continue;
      if (s.round) {
        const h = holds[ids[0] as number] as Hold;
        const [r0, many] = s.round(e0, h);
        let r1 = s.round(e1, h)[0];
        if (r1 - r0 > 0.5) r1 -= 1;
        if (r1 - r0 < -0.5) r1 += 1;
        const shift = (k & 1) * 0.5;
        const [lo, up] = [Math.min(r0, r1), Math.max(r0, r1)];
        for (let j = Math.ceil(lo * many - shift); j + shift < up * many; j++) {
          const p = add(e0, sub(e1, e0), ((j + shift) / many - r0) / (r1 - r0));
          const n = norm(add(add(corner(like.normal, ids[0]), corner(like.normal, ids[1])), corner(like.normal, ids[2])));
          const w = s.run(p, h);
          const d = norm(sub(w, mul(n, w[0] * n[0] + w[1] * n[1] + w[2] * n[2])));
          const c0 = s.color(p, n, y, h);
          const q = 0.9 + 0.2 * hash(o.count + j * 3);
          const lane = s.lane(p, h) * 1000 + k;
          const list = lanes.get(lane) ?? [];
          if (list.length === 0) lanes.set(lane, list);
          const ord = s.ord(p, y, h);
          list.push({ ord: ord + 0.0002 * (((j % many) + many) % many), sew: () => o.stitch(add(p, n, s.lift), mul(d, s.len), n, s.gap * (s.thick ?? 1.8), [c0[0] * q, c0[1] * q, c0[2] * q], s.glow?.(p, y) ?? 0.1, ord, s.hold?.(h) ?? h) });
        }
        continue;
      }
      debt += Math.hypot(...sub(e1, e0)) / s.gap;
      while (debt >= 1) {
        debt -= 1;
        const n = norm(add(add(corner(like.normal, ids[0]), corner(like.normal, ids[1])), corner(like.normal, ids[2])));
        const h = holds[ids[k % 3] as number] as Hold;
        const w = s.run(a, h);
        const d = norm(sub(w, mul(n, w[0] * n[0] + w[1] * n[1] + w[2] * n[2])));
        // Every other one half a stitch on, or it is only stripes.
        const p = add(add(e0, sub(e1, e0), hash(o.count + t * 3 + lanes.size)), d, s.row * 0.5 * (hash(t * 5 + k) - 0.5));
        const at = y + s.row * 0.4 * (hash(t + k * 3) - 0.5);
        const c0 = s.color(p, n, at, h);
        const j = 0.88 + 0.24 * hash(t * 3 + k);
        const lane = s.lane(p, h);
        const list = lanes.get(lane) ?? [];
        if (list.length === 0) lanes.set(lane, list);
        const ord = s.ord(p, at, h);
        list.push({ ord, sew: () => o.stitch(add(p, n, s.lift), mul(d, s.len), n, s.gap * (s.thick ?? 1.8), [c0[0] * j, c0[1] * j, c0[2] * j], s.glow?.(p, at) ?? 0.1, ord, s.hold?.(h) ?? h) });
      }
    }
  }
  for (const l of lanes.values()) {
    o.thread = o.fresh();
    for (const q of l.sort((x, y) => x.ord - y.ord)) q.sew();
  }
  o.thread = -1;
}

const ARMS = new Map<number, 1 | -1>([[BONE.armL, 1], [BONE.foreL, 1], [BONE.handL, 1], [BONE.armR, -1], [BONE.foreR, -1], [BONE.handR, -1]]);
const TOP = new Set<number>([BONE.neck, BONE.head, BONE.jaw, BONE.brow, BONE.eyeL, BONE.eyeR, BONE.lidL, BONE.lidR]);

// ------------------------------------------------------------------ iron

/** How deep each plate is, from one edge to the next. */
const LAME = 0.112;

/** Plate over plate from the collar to the hem, and down both sleeves, every one of them riveted. */
export function plates(like: Baked, joints: readonly P3[]): Pattern {
  const o = new Pattern();
  o.fray = 0.3;
  const dark = mixTint('iron', 'black', 0.5, 0.7);
  const iron = mixTint('iron', 'indigoDeep', 0.24, 1.35);
  const worn = mixTint('ironWorn', 'iron', 0.42, 1.15);
  const bright = mixTint('ironWorn', 'stonePale', 0.5, 1.2);
  const along = (p: P3, m: 1 | -1): number => {
    const s = joints[m > 0 ? BONE.armL : BONE.armR] as P3;
    const e = joints[m > 0 ? BONE.handL : BONE.handR] as P3;
    const d = norm(sub(e, s));
    const q = sub(p, s);
    return q[0] * d[0] + q[1] * d[1] + q[2] * d[2];
  };
  // Down from the collar for the coat; down from the shoulder for a sleeve.
  const far = (p: P3, h: Hold): number | null => {
    if (h.a === BONE.weapon || TOP.has(h.a) || h.a === BONE.tail || h.a === BONE.tail2 || h.a === BONE.footL || h.a === BONE.footR || h.a === BONE.shinL || h.a === BONE.shinR) return null;
    const m = ARMS.get(h.a);
    if (m) {
      const f = along(p, m);
      return h.a === BONE.handL || h.a === BONE.handR ? null : f + 0.1;
    }
    return p[1] > 1.4 ? null : 1.46 - p[1];
  };
  const about = (p: P3): number => Math.atan2(p[0], p[2]);
  const ordOf = (p: P3, h: Hold): number => {
    const m = ARMS.get(h.a);
    return m ? 0.3 + 0.6 * sat(along(p, m) / 0.6) : 0.03 + 0.85 * sat((1.42 - p[1]) / 1.15);
  };
  over(o, like, {
    gap: 0.014,
    row: 0.014,
    len: 0.062,
    lift: 0.012,
    far,
    // Round and round, the way it was beaten out.
    run: (p, h) => {
      const m = ARMS.get(h.a);
      if (!m) return norm([p[2], 0, -p[0]]);
      const s = joints[m > 0 ? BONE.armL : BONE.armR] as P3;
      const d = norm(sub(joints[m > 0 ? BONE.handL : BONE.handR] as P3, s));
      return norm(cross(d, sub(p, add(s, d, along(p, m)))));
    },
    round: (p, h) => {
      const m = ARMS.get(h.a);
      if (!m) return [about(p) / TAU + 0.5, p[1] > 0.95 ? 26 : 38];
      const s = joints[m > 0 ? BONE.armL : BONE.armR] as P3;
      const d = norm(sub(joints[m > 0 ? BONE.handL : BONE.handR] as P3, s));
      const q = sub(p, add(s, d, along(p, m)));
      const u = norm(cross(d, [0, 0, 1]));
      const v = cross(u, d);
      return [Math.atan2(q[0] * u[0] + q[1] * u[1] + q[2] * u[2], q[0] * v[0] + q[1] * v[1] + q[2] * v[2]) / TAU + 0.5, 9];
    },
    color: (p, n, f, h) => {
      const u = (f / LAME) % 1;
      const i = Math.floor(f / LAME);
      // Each one is lit along its top edge and goes in under the one above.
      if (u > 0.87) return dark;
      const seams = ARMS.has(h.a) ? 0 : Math.abs((((about(p) / TAU + 0.5) * 7 + (i & 1) * 0.5) % 1) - 0.5);
      if (seams > 0.462) return dark;
      const c = u < 0.13 ? bright : u < 0.42 ? worn : iron;
      const k = 0.86 + 0.2 * sat(n[1] + 0.6) + 0.1 * noise3(p[0] * 9, p[1] * 5, p[2] * 9);
      return [c[0] * k, c[1] * k, c[2] * k];
    },
    cloth: () => mul(iron, 0.55) as Rgb,
    glow: () => 0.06,
    ord: (p, _, h) => ordOf(p, h),
    lane: (p, h) => (ARMS.has(h.a) ? (p[0] > 0 ? 1 : 2) : 3),
    thick: 1.7,
  });
  // Rivets: the nearest there is of her to each place where one should be.
  const holds = holdsOf(like);
  const best = new Map<string, { d: number; i: number }>();
  for (let i = 0; i < holds.length; i++) {
    const h = holds[i] as Hold;
    const p = corner(like.position, i);
    const f = far(p, h);
    if (f === null) continue;
    const m = ARMS.get(h.a);
    const row = Math.floor(f / LAME);
    const a = m ? (Math.atan2(p[2], p[1] - 1.1) / TAU + 0.5) * 5 : (about(p) / TAU + 0.5) * 14 + (row & 1) * 0.5;
    const col = Math.round(a);
    const d = Math.hypot((f - (row + 0.34) * LAME) * 1.4, (a - col) * (m ? 0.05 : 0.11));
    const key = `${m ?? 0}.${row}.${col}`;
    const was = best.get(key);
    if (!was || d < was.d) best.set(key, { d, i });
  }
  const brass = mixTint('gold', 'goldPale', 0.5, 1.2);
  for (const { d, i } of best.values()) {
    if (d > 0.03) continue;
    const [p, n, h] = [corner(like.position, i), corner(like.normal, i), holds[i] as Hold];
    const x = norm(cross(Math.abs(n[1]) > 0.8 ? [1, 0, 0] : [0, 1, 0], n));
    const y = cross(n, x);
    for (const m of both) o.stitch(add(p, n, 0.02 + 0.003 * m), mul(norm(add(mul(x, m), y)), 0.03), n, 0.013, brass, 0.32, ordOf(p, h) + 0.03, h);
    // And a flower round it, if they were glad of her.
    o.gilt = true;
    for (let k = 0; k < 6; k++) {
      const a = (k / 6) * TAU + 0.3;
      const e = add(mul(x, Math.cos(a)), y, Math.sin(a));
      o.stitch(add(add(p, n, 0.021), e, 0.033), mul(e, 0.036), n, 0.014, GILT, 0.5, ordOf(p, h) + 0.03, h);
    }
    o.gilt = false;
  }
  // What the plates come up to round her neck, and a cap of three on each shoulder that stands off it.
  for (const m of both)
    for (let k = 0; k < 3; k++) {
      const c: P3 = [m * (0.2 + 0.045 * k), 1.3 - 0.052 * k, 0.02];
      const r = 0.152 - 0.012 * k;
      const lean = 0.5 + 0.42 * k;
      const at = (a: number, v: number): P3 => {
        const b = (a - 0.5) * 2.9;
        const e = lean + (v - 0.5) * 0.86;
        const q: P3 = [m * Math.sin(e) * Math.cos(b) * r, Math.cos(e) * r * 0.86 + 0.03 * Math.cos(b), Math.sin(b) * r * 1.06];
        return add(c, q);
      };
      sheet(o, {
        at,
        across: 0.42,
        along: 0.15,
        gap: 0.0135,
        len: 0.05,
        from: () => add(c, [0, -0.1, 0]),
        color: (a, v) => (v > 0.88 || Math.abs(a - 0.5) > 0.485 ? bright : v < 0.1 ? dark : v < 0.45 ? iron : worn),
        cloth: () => mul(dark, 0.6) as Rgb,
        glow: 0.07,
        ord: () => 0.16 + 0.12 * (2 - k),
        hold: () => ({ a: m > 0 ? BONE.armL : BONE.armR, b: BONE.chest, w: 0.6 }),
        steps: [9, 3],
      });
      for (const a of [0.16, 0.5, 0.84]) {
        const p = at(a, 0.68);
        const n = norm(sub(p, c));
        const h: Hold = { a: m > 0 ? BONE.armL : BONE.armR, b: BONE.chest, w: 0.6 };
        curl(o, add(p, n, 0.008), n, 0.015, brass, 0.4, h, m);
      }
    }
  return o;
}

/** And the gate itself, bars and points and all, stood up behind her shoulders. One bone: her back. */
export function railings(): Pattern {
  const o = new Pattern();
  o.fray = FRAY;
  const iron = mixTint('iron', 'indigoDeep', 0.24, 1.3);
  const pale = mixTint('ironWorn', 'iron', 0.3, 1.2);
  const cloth = tint('black', 0.9);
  const gold = mixTint('gold', 'goldDeep', 0.4, 1.05);
  const hold = (): Hold => ({ a: 0 });
  const bars = [-0.36, -0.24, -0.12, 0, 0.12, 0.24, 0.36];
  const top = (x: number): number => 1.68 + 0.3 * Math.sqrt(Math.max(0, 1 - (x / 0.42) ** 2));
  const z = (x: number): number => -0.265 - 0.05 * Math.cos((x / 0.42) * 1.5);
  bars.forEach((x, i) => {
    const y = top(x);
    // One of them has been leaned on for a hundred years.
    const bent = i === 4 ? 0.035 : 0;
    const path = through([[x, 0.98, z(x)], [x + bent, 1.3, z(x)], [x + bent * 0.4, y - 0.1, z(x) - 0.012]]);
    tube(o, { path, length: y - 1.08, radius: () => 0.0165, gap: 0.013, len: 0.055, color: (a) => (Math.cos(a - 0.7) > 0.72 ? pale : iron), glow: 0.07, cloth, ord: (v) => 0.05 + 0.6 * v, hold, sides: 5, steps: 5, thick: 1.8, guides: false });
    // A point on the top of it.
    for (const f of both)
      leaf(o, {
        ...spineOf([[x + bent * 0.4, y - 0.12, z(x) - 0.012 + 0.012 * f], [x + bent * 0.3, y - 0.03, z(x) - 0.012 + 0.018 * f], [x, y + 0.12, z(x) - 0.014]], [0, 0, f]),
        wide: (v) => 0.004 + 0.043 * Math.sin(Math.PI * Math.min(1, v * 1.02) ** 0.62) ** 1.3,
        cup: -0.4,
        gap: 0.0125,
        len: 0.05,
        color: (u, v) => (v > 0.86 ? gold : u * f > 0 ? pale : iron),
        cloth,
        ord: (v) => 0.6 + 0.36 * v,
        hold,
        edge: pale,
        edgeWidth: 0.012,
        ...(f > 0 ? { gilt: 0.026 } : {}),
      });
  });
  for (const [y, w] of [[1.12, 0.4], [1.56, 0.4]] as const)
    tube(o, {
      path: through([[-w, y, z(-0.36) + 0.004], [-w / 2, y, z(-0.2) + 0.012], [0, y + 0.008, z(0) + 0.014], [w / 2, y, z(0.2) + 0.012], [w, y, z(0.36) + 0.004]]),
      length: w * 2, radius: () => 0.019, gap: 0.013, len: 0.055, up: [0, 1, 0], color: (a) => (Math.sin(a) > 0.1 ? pale : iron), glow: 0.07, cloth, ord: (v) => 0.2 + 0.3 * Math.abs(v - 0.5), hold, sides: 5, steps: 6, thick: 1.8, guides: false,
    });
  // Somebody was proud of it once.
  for (const m of both)
    for (const [x, y, r, t] of [[0.18, 1.36, 0.056, 1], [0.3, 1.3, 0.05, -1], [0.06, 1.72, 0.05, -1], [0.3, 1.68, 0.046, 1]] as const) {
      const n = 13;
      const pts = Array.from({ length: n }, (_, i): P3 => {
        const a = t * i * 0.62 + 1.2;
        const s = r * (1 - (0.8 * i) / n);
        return [m * (x + Math.cos(a) * s), y + Math.sin(a) * s, z(x) - 0.004];
      });
      tube(o, { path: through(pts), length: r * 9, radius: () => 0.0088, gap: 0.012, len: 0.034, color: () => gold, glow: 0.2, cloth: tint('goldDeep', 0.4), ord: (v) => 0.5 + 0.2 * v, hold, sides: 4, steps: 12, thick: 1.7, guides: false });
    }
  return o;
}

// ------------------------------------------------------------------ mist

/** How many rags of it there are, all the way round, inside and out. */
export const RAGS = 30;

/** From the belt down there is nothing but weather. Bones: 0 her hips, then one for the end of each rag. */
export function mist(): Pattern {
  const o = new Pattern();
  o.fray = 0.5;
  const pale = mixTint('stonePale', 'indigoPale', 0.45, 0.92);
  const mid = mixTint('indigoPale', 'stone', 0.45, 0.82);
  const deep = mixTint('slate', 'indigoPale', 0.35, 0.8);
  // Where it leaves off being her coat.
  const wool = tint('oat', 0.86);
  const cloth = mixTint('indigoDeep', 'sage', 0.3, 0.55);
  for (let i = 0; i < RAGS; i++) {
    const inner = i % 2;
    const a = (i / RAGS) * TAU + 0.12 * (hash(i) - 0.5);
    const long = 0.92 + 0.2 * hash(i * 3 + 1) - 0.08 * inner;
    const r0 = 0.205 - 0.03 * inner;
    const r1 = 0.52 + 0.16 * hash(i * 5 + 2) - 0.2 * inner;
    const turn = 0.5 + 0.35 * hash(i * 7);
    const at = (v: number): P3 => {
      const b = a + turn * v * v;
      // It comes down like a skirt, and goes off along the ground like smoke.
      const r = mix(r0, r1, v ** 2.2);
      return [Math.sin(b) * r * 1.06, 0.98 - long * Math.min(0.965, v * (1.1 - 0.12 * v)), Math.cos(b) * r];
    };
    const n: P3 = [Math.sin(a + turn * 0.4), 0.12, Math.cos(a + turn * 0.4)];
    const c = inner ? deep : i % 4 === 0 ? pale : mid;
    leaf(o, {
      ...spineOf([0, 0.25, 0.5, 0.75, 1].map(at), n),
      // Wide where it leaves her, and then a tatter.
      wide: (v) => (0.05 + 0.09 * Math.sin(Math.PI * Math.min(1, 0.14 + v * 0.75))) * Math.min(1, (1 - v) * 3) ** 0.8 + 0.002,
      cup: 0.5,
      gap: 0.0165,
      len: 0.085,
      slant: 0,
      color: (u, v) => {
        const k = noise3(u * 2 + i * 3, v * 7, i);
        const q = v < 0.1 + 0.16 * hash(i * 3 + Math.floor(u * 5) * 7) ? wool : v > 0.66 && k > -0.1 ? pale : k > 0.26 ? pale : c;
        const f = 1 - 0.1 * v;
        return [q[0] * f, q[1] * f, q[2] * f];
      },
      glow: (_, v) => 0.1 + 0.14 * v,
      cloth,
      ord: (v) => 0.06 + 0.86 * v,
      hold: (v) => (v < 0.15 ? { a: 0 } : { a: 0, b: 1 + i, w: sat((v - 0.15) / 0.85) ** 1.2 }),
      flutter: (v) => 0.055 * v * v,
      thick: 1.6,
      steps: 7,
      ...(inner ? {} : { gilt: 0.046, giltFrom: 0.55 }),
    });
  }
  // A band of it at her belt, where she stops.
  sheet(o, {
    at: (b, v) => [Math.sin(b * TAU) * (0.2 + 0.03 * v), 1.0 - 0.13 * v, Math.cos(b * TAU) * (0.185 + 0.035 * v)],
    across: 1.34,
    along: 0.13,
    gap: 0.0165,
    len: 0.075,
    from: () => [0, 0.94, 0],
    color: (b, v) => (noise3(b * 22, v * 3, 4) > 0.25 - 0.6 * v ? (hash(Math.floor(b * 60)) > 0.7 ? mid : wool) : null),
    cloth: () => cloth,
    glow: 0.18,
    ord: () => 0.04,
    hold: () => ({ a: 0 }),
    steps: [16, 1],
    round: true,
  });
  return o;
}

// ------------------------------------------------------------------ water

/** How many rings of it go out from her, one after another. */
export const ROUNDS = 3;
/** How far out it goes. */
export const POND = 1.02;

/** Enough of a river to stand on. Bones: 0 the middle of it, 1–3 the rings, 4 the edge. */
export function pond(): Pattern {
  const o = new Pattern();
  o.fray = 0.35;
  const deep = mixTint('indigoDeep', 'indigo', 0.5, 1.0);
  const blue = mixTint('indigo', 'indigoPale', 0.3, 1.1);
  const pale = mixTint('indigoPale', 'oatPale', 0.45, 1.15);
  const foam = tint('oatPale', 1.12);
  const wave = (r: number, a: number): number => 0.03 + 0.017 * Math.sin(r * 21 + 0.8 * Math.sin(a * 3)) + 0.012 * Math.sin(a * 5 + r * 9);
  // Round and round from the middle, darker in the hollows and pale along the tops.
  const lanes = 36;
  for (let i = 1; i < lanes; i++) {
    const r = (i / lanes) * POND;
    const n = Math.max(5, Math.round((TAU * r) / 0.072));
    o.thread = o.fresh();
    for (let k = 0; k < n; k++) {
      const a = ((k + (i & 1) * 0.5) / n) * TAU;
      const s = r * (1 + 0.05 * Math.sin(a * 3 + 1) + 0.035 * Math.sin(a * 5));
      const y = wave(r, a);
      const slope = (wave(r + 0.02, a) - wave(r - 0.02, a)) / 0.04;
      const crest = Math.sin(r * 21 + 0.8 * Math.sin(a * 3));
      const c = crest > 0.86 ? pale : crest > 0.2 ? blue : deep;
      const w = 0.86 + 0.28 * hash(o.count);
      const nn = norm([-slope * Math.sin(a), 1, -slope * Math.cos(a)]);
      o.stitch([Math.sin(a) * s, y + 0.006, Math.cos(a) * s], mul([Math.cos(a), 0, -Math.sin(a)], 0.086), nn, 0.044, [c[0] * w, c[1] * w, c[2] * w], crest > 0.72 ? 0.3 : 0.14, 0.04 + 0.82 * (r / POND), { a: 0 });
    }
  }
  o.thread = -1;
  const mid = o.cloth([0, wave(0, 0), 0], [0, 1, 0], mul(deep, 0.5) as Rgb, 0.04, { a: 0 });
  const N = 40;
  let was: number[] = [];
  for (let j = 1; j <= 6; j++) {
    const r = (j / 6) * POND;
    const ring = Array.from({ length: N }, (_, k) => {
      const a = (k / N) * TAU;
      const s = r * (1 + 0.05 * Math.sin(a * 3 + 1) + 0.035 * Math.sin(a * 5));
      return o.cloth([Math.sin(a) * s, wave(r, a) - 0.004, Math.cos(a) * s], [0, 1, 0], mul(deep, 0.5) as Rgb, 0.05 + 0.82 * (j / 6), { a: 0 });
    });
    for (let k = 0; k < N; k++) {
      const l = (k + 1) % N;
      if (j === 1) o.tri(mid, ring[k] as number, ring[l] as number);
      else {
        o.tri(was[k] as number, ring[k] as number, ring[l] as number);
        o.tri(was[k] as number, ring[l] as number, was[l] as number);
      }
    }
    was = ring;
  }
  // The rings: each is a cord of foam, and they never get to the edge together.
  for (let i = 0; i < ROUNDS; i++) {
    const n = 34;
    for (const m of both) {
      o.thread = o.fresh();
      for (let k = 0; k < n; k++) {
        const a = ((k + (m > 0 ? 0.5 : 0)) / n) * TAU;
        const r = 0.5 + 0.017 * m;
        o.stitch([Math.sin(a) * r, 0.058 - 0.008 * m, Math.cos(a) * r], mul([Math.cos(a), 0, -Math.sin(a)], 0.115), norm([m * 0.6 * Math.sin(a), 1, m * 0.6 * Math.cos(a)]), 0.03, m > 0 ? pale : foam, 0.36, 0.3 + 0.1 * i, { a: 1 + i });
      }
    }
    o.thread = -1;
  }
  // And all round the edge of it, little waves with nowhere to go, falling over.
  const crests = 21;
  for (let i = 0; i < crests; i++) {
    const a = (i / crests) * TAU + 0.1 * hash(i);
    const s = POND * (1 + 0.05 * Math.sin(a * 3 + 1) + 0.035 * Math.sin(a * 5));
    const out: P3 = [Math.sin(a), 0, Math.cos(a)];
    const side: P3 = [Math.cos(a), 0, -Math.sin(a)];
    const h = 0.13 + 0.1 * hash(i * 3 + 1);
    const foot = mul(out, s - 0.05);
    for (const f of both)
      leaf(o, {
        ...spineOf(
          [add(foot, [0, 0.0, 0]), add(add(foot, out, 0.03), [0, h * 0.66, 0]), add(add(add(foot, out, 0.1), [0, h, 0]), side, 0.03), add(add(add(foot, out, 0.15), [0, h * 0.72, 0]), side, 0.05)],
          mul(add(out, [0, -0.35, 0]), f),
        ),
        wide: (v) => 0.125 * (1 - v) ** 0.75 + 0.012,
        gap: 0.0185,
        len: 0.07,
        color: (_, v) => (v > 0.7 ? foam : v > 0.46 ? pale : v > 0.2 ? blue : deep),
        glow: (_, v) => 0.14 + 0.2 * v,
        cloth: mul(deep, 0.5) as Rgb,
        ord: (v) => 0.72 + 0.26 * v,
        hold: () => ({ a: 4 }),
        flutter: (v) => 0.02 * v * v,
        steps: 4,
        ...(f > 0 && i % 3 === 0 ? { gilt: 0.03 } : {}),
      });
  }
  return o;
}

// ------------------------------------------------------------------ somebody else

/** Another of her, from the collar up. Fast to a head of its own. */
export function otherHead(like: Baked): Pattern {
  const o = new Pattern();
  o.fray = 0.32;
  const outside = new Set<number>([...TOP, BONE.tail, BONE.tail2]);
  const hood = mixTint('madder', 'madderDeep', 0.35, 1.05);
  const trim = mixTint('gold', 'goldPale', 0.35, 1.15);
  const skin = tint('skinPale', 0.86);
  const dye = (p: P3): Rgb => {
    // The same hood as hers. It is only that this one isn't hers.
    const c = [0, 0, 0] as [number, number, number];
    let w = 0;
    for (let i = 0; i < like.position.length / 3; i += 1) {
      const q = corner(like.position, i);
      const d = (q[0] - p[0]) ** 2 + (q[1] - p[1]) ** 2 + (q[2] - p[2]) ** 2;
      if (d > 0.0012) continue;
      const k = Math.exp(-d / 0.0003);
      for (const j of [0, 1, 2] as const) c[j] += (like.color[i * 3 + j] as number) * k;
      w += k;
    }
    return w > 0 ? [c[0] / w, c[1] / w, c[2] / w] : hood;
  };
  const known = new Map<string, Rgb>();
  const colour = (p: P3): Rgb => {
    const key = p.map((v) => Math.round(v / 0.025)).join();
    let c = known.get(key);
    if (!c) known.set(key, (c = dye(p)));
    return c;
  };
  over(o, like, {
    gap: 0.0098,
    row: 0.026,
    len: 0.044,
    lift: 0.006,
    far: (p, h) => (outside.has(h.a) && p[1] > 1.34 ? 2.2 - p[1] - 0.2 * p[2] : null),
    run: (p) => norm([p[0] * 0.5, -1, p[2] * 0.5 - 0.2]),
    color: (p, n) => {
      const c = colour(p);
      // Skin inside it, with the light off it; and out here a hood nobody could mistake for hers.
      if (p[2] > 0.07 && p[1] < 1.6 - 1.6 * p[0] * p[0] * 12 && Math.abs(p[0]) < 0.092 && p[1] > 1.4) return skin;
      if (c[0] > c[1] * 1.85 && p[2] > 0.05 && Math.abs(p[0]) < 0.115 && p[1] < 1.65) return skin;
      const k = 0.74 + 0.34 * sat(n[1] * 0.6 + 0.5) + 0.1 * noise3(p[0] * 9, p[1] * 9, p[2] * 9);
      return [hood[0] * k, hood[1] * k, hood[2] * k];
    },
    cloth: () => mul(hood, 0.3) as Rgb,
    ord: (p) => 0.08 + 0.8 * sat((p[1] - 1.34) / 0.5),
    lane: (p) => Math.floor((Math.atan2(p[0], p[2]) / TAU + 0.5) * 44),
    hold: () => ({ a: 0 }),
  });
  const own = o.bone.length;
  face(o, like, 0.34);
  // It is wide awake, and it doesn't think much of this.
  for (const m of both) {
    const at: P3 = [m * 0.041, 1.545 + 0.004 * m, 0.182];
    const n = norm([m * 0.25, 0, 1]);
    curl(o, at, n, 0.022, tint('goldPale', 1.05), 0.36, { a: 0 }, m);
    for (let i = 0; i < 3; i++) o.stitch(add(add(at, n, 0.018), [0.0045 * (i - 1) + 0.006, 0, 0]), [0, 0.022, 0], n, 0.009, tint('crow', 0.5), 0.05, 0.38, { a: 0 });
    line(o, [[m * 0.018, 1.578 + 0.005 * m, 0.186], [m * 0.045, 1.589 + 0.012 * m, 0.182], [m * 0.068, 1.576 + 0.012 * m, 0.165]], 0.013, tint('bark', 0.9), 0.05, 0.4, { a: 0 }, n);
  }
  // Everything it says about a face is about hers. This one has only the one bone to it.
  for (let i = own; i < o.bone.length; i += 4) [o.bone[i], o.bone[i + 1], o.bone[i + 2]] = [0, 0, 0];
  curl(o, [0, 1.735, -0.02], [0, 1, 0.12], 0.075, hood, 0.9, { a: 0 });
  // Its Sunday hood.
  edging(o, (v) => [Math.sin(v * TAU) * 0.1, 1.51 + Math.cos(v * TAU) * 0.134, 0.168 + 0.014 * Math.cos(v * TAU)], (v) => norm([Math.sin(v * TAU), Math.cos(v * TAU), -0.35]), () => [0, 0, 1], 0.05, () => 0.5, () => ({ a: 0 }));
  // Where it has been sewn on. It doesn't look as if it will hold.
  const n = 22;
  for (const m of both) {
    o.thread = o.fresh();
    for (let i = 0; i < n; i++) {
      const a = (i / n) * TAU;
      const p: P3 = [Math.sin(a) * 0.128, 1.36 + 0.012 * Math.cos(a * 2), 0.035 + Math.cos(a) * 0.118];
      const nn = norm([Math.sin(a), 0.25, Math.cos(a)]);
      o.stitch(add(p, nn, 0.012), mul(norm([Math.cos(a) * 0.5, m, -Math.sin(a) * 0.5]), 0.062), nn, 0.015, trim, 0.35, 0.06 + 0.02 * m, { a: 0 });
    }
  }
  o.thread = -1;
  return o;
}

/** One coat, for two people standing back to back. Bones: 0 her hips, 1 her shoulders. */
export function coatForTwo(): Pattern {
  const o = new Pattern();
  o.fray = 0.36;
  const oat = mixTint('oat', 'oatmeal', 0.4, 0.98);
  const brown = mixTint('moorit', 'oatDark', 0.3, 0.95);
  const red = mixTint('madder', 'madderBright', 0.45, 1.05);
  const cream = tint('goldPale', 1.05);
  const cloth = tint('moorit', 0.32);
  const [top, hem] = [1.35, 0.4];
  const z0 = -0.21;
  const at = (a: number, v: number): P3 => {
    const b = a * TAU;
    const [c, s] = [Math.cos(b), Math.sin(b)];
    // Square across the shoulders, and full in the skirt.
    const r = 1 + 0.03 * Math.sin(b * 9) * v;
    const rx = mix(0.235, 0.375, v ** 1.2) * r;
    const rz = mix(0.36, 0.54, v ** 1.2) * r;
    const q = 0.8;
    return [Math.sign(s) * Math.abs(s) ** q * rx, mix(top, hem, v) - 0.05 * (1 - v) * Math.abs(s) ** 2, z0 + Math.sign(c) * Math.abs(c) ** q * rz];
  };
  const hold = (_: number, v: number): Hold => (v < 0.2 ? { a: 1 } : v > 0.75 ? { a: 0 } : { a: 1, b: 0, w: (v - 0.2) / 0.55 });
  sheet(o, {
    at,
    across: 2.3,
    along: 0.97,
    gap: 0.017,
    len: 0.082,
    from: (_, v) => [0, mix(top, hem, v) + 0.1, z0],
    color: (a, v) => {
      if (v > 0.945) return red;
      if (v < 0.035) return red;
      // Down each side is where the two halves of it meet, and they were never meant to.
      const side = Math.min(Math.abs(a - 0.25), Math.abs(a - 0.75));
      if (side < 0.006) return cloth;
      const mine = a < 0.25 || a > 0.75;
      const c = mine ? oat : brown;
      const k = 0.9 + 0.22 * Math.sin(a * TAU * 9) * v;
      return Math.floor(v * 9) % 3 === 2 && !mine ? red : [c[0] * k, c[1] * k, c[2] * k];
    },
    cloth: () => cloth,
    ord: (_, v) => 0.05 + 0.8 * v,
    hold,
    flutter: (_, v) => 0.012 * v * v,
    steps: [36, 8],
    round: true,
  });
  // Laced up both sides, in a hurry, by somebody pulling.
  for (const m of [0.25, 0.75])
    for (let i = 0; i < 15; i++) {
      const v = 0.05 + (i / 15) * 0.88;
      for (const d of both) {
        const [p, q] = [at(m - 0.024 * d, v), at(m + 0.024 * d, v + 0.055)];
        const n = norm([m < 0.5 ? 1 : -1, 0.1, 0]);
        o.stitch(add(mul(add(p, q), 0.5), n, 0.012), mul(sub(q, p), 1.1), n, 0.02, cream, 0.32, 0.1 + 0.8 * v, hold(m, v));
      }
    }
  // Two rows of buttons, front and back, so nobody need turn round.
  for (const [a, m] of [[0.03, 1], [0.97, 1], [0.47, -1], [0.53, -1]] as const)
    for (let i = 0; i < 6; i++) {
      const v = 0.1 + i * 0.12;
      curl(o, add(at(a, v), [0, 0, 0.012 * m]), [0, 0.08, m], 0.02, i % 2 ? GILT : cream, 0.3 + 0.5 * v, hold(a, v), a < 0.5 ? 1 : -1);
    }
  return o;
}
