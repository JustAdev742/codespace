// All that thread, stood up: her own shape in a dozen golds, face and boots and all, as big as people have been saying she is.
// She is posed and dressed at her own size, by the same means as anybody. Then the whole of it is looked at through a glass.

import * as THREE from 'three';
import type { Baked, Puppet } from '../sculpt/jobs.ts';
import { BONE } from '../sculpt/rig.ts';
import { ARCHWAY } from '../sim/city.ts';
import { temperOf, type Temper } from '../sim/cost.ts';
import type { It } from '../sim/reckon.ts';
import type { Hero, World } from '../sim/types.ts';
import { scaleOf } from '../sim/sayings.ts';
import { toTown } from '../sim/valley.ts';
import { approach, clamp, lerp, smooth, yawTo, type Vec3 } from '../sim/vec.ts';
import type { HeroActor } from './act.ts';
import { Body, type Palm } from './body.ts';
import { add, cross, mix, mul, norm, sat, sub } from './forms.ts';
import { hash, noise3 } from './noise.ts';
import { night } from './paint.ts';
import { mixTint } from './palette.ts';
import { holdsOf } from './pieces.ts';
import { along as run, lines, lumps, reach } from './rows.ts';
import { KNOT } from '../sculpt/heir.ts';
import type { P3 } from '../sculpt/shape.ts';
import { Embroidery, Pattern, type Hold, type Rgb } from './stitch.ts';
import type { Told } from './told.ts';

const V = THREE.Vector3;
const M = THREE.Matrix4;

// ---------------------------------------------------------------- what it is made of

const ROW = 0.046;
const GAP = 0.0072;
/** The middle of the hole in the front of her hood. */
const HOOD: P3 = [0, 1.505, 0.15];
const inHood = (p: P3): number => (p[2] < 0.075 ? 1 : Math.hypot((p[0] - HOOD[0]) / 0.076, (p[1] - HOOD[1]) / 0.11) - 1);

const lerp3 = (a: Rgb, b: Rgb, k: number): Rgb => [mix(a[0], b[0], k), mix(a[1], b[1], k), mix(a[2], b[2], k)];

/** Gold in the shade goes green, unless somebody has thought of that. */
const warm = (c: Rgb): Rgb => [c[0] * 1.08, c[1] * 0.9, c[2] * 0.7];
const warmed = (a: Rgb, b: Rgb, c: Rgb): [Rgb, Rgb, Rgb] => [warm(a), warm(b), warm(c)];

/** Half as wide as her face is, that high up it. */
const MID = 1.508;
const across = (y: number): number => 0.076 * Math.sqrt(Math.max(0, 1 - Math.abs((y - MID) / 0.106) ** 2.3)) * (y < MID ? 1 - 0.18 * ((MID - y) / 0.106) : 1);
/** As much of the front of her head as has been done by somebody who only does faces. */
const inFace = (p: P3): boolean => p[2] > 0.045 && Math.abs(p[0]) < across(p[1]) * 0.96;

/**
 * Her, in gold: whatever she has on is a different one. `shape` is the plain copy of her, with its colours; `bare` is whether
 * there is nothing on her head but her hair. It stops for breath now and again.
 */
export function* grand(shape: Baked, joints: readonly P3[], seams: readonly P3[], bare = false): Generator<void, Pattern> {
  const o = new Pattern();
  o.fray = 0.42;
  const P = shape.position;
  const N = shape.normal;
  const v3 = (A: Float32Array, i: number): P3 => [A[i * 3] as number, A[i * 3 + 1] as number, A[i * 3 + 2] as number];
  const holds = holdsOf(shape);
  const hooded = (p: P3): number => (bare ? 1 : inHood(p));

  // Whoever sewed it had a dozen, and used the brown ones in the folds and the pale ones along the top of them.
  const coat = warmed(mixTint('goldDeep', 'rust', 0.4, 0.54), mixTint('gold', 'goldDeep', 0.12, 1.12), mixTint('goldPale', 'gold', 0.25, 1.2));
  const hood = warmed(mixTint('goldDeep', 'moorit', 0.45, 0.5), mixTint('goldDeep', 'gold', 0.35, 1.0), mixTint('gold', 'goldPale', 0.15, 1.1));
  const sash: [Rgb, Rgb, Rgb] = [mixTint('madderDeep', 'goldDeep', 0.15, 0.7), mixTint('madder', 'gold', 0.12, 1.05), mixTint('madderBright', 'goldPale', 0.2, 1.05)];
  const legs = warmed(mixTint('moorit', 'goldDeep', 0.3, 0.42), mixTint('goldDeep', 'moorit', 0.4, 0.82), mixTint('goldDeep', 'gold', 0.4, 0.96));
  const boots: [Rgb, Rgb, Rgb] = [mixTint('bark', 'moorit', 0.5, 0.34), mixTint('moorit', 'goldDeep', 0.35, 0.62), mixTint('goldDeep', 'gold', 0.2, 0.9)];
  const iron = warmed(mixTint('moorit', 'iron', 0.5, 0.42), mixTint('goldDeep', 'moorit', 0.2, 1.0), mixTint('gold', 'goldPale', 0.3, 1.06));
  const lining: [Rgb, Rgb, Rgb] = [mixTint('madderDeep', 'moorit', 0.45, 0.4), mixTint('madderDeep', 'moorit', 0.45, 0.5), mixTint('madderDeep', 'moorit', 0.4, 0.56)];
  // And for whoever hasn't got a hood: her hair, and what there is of her that isn't covered up, and the inside of a sheep.
  const hair = warmed(mixTint('bark', 'goldDeep', 0.25, 0.5), mixTint('goldDeep', 'bark', 0.4, 0.86), mixTint('goldDeep', 'gold', 0.3, 1.04));
  const skin: [Rgb, Rgb, Rgb] = [mixTint('goldDeep', 'skinDeep', 0.4, 0.6), mixTint('gold', 'skinDeep', 0.4, 0.94), mixTint('goldPale', 'skinPale', 0.6, 1.06)];
  const fleece: [Rgb, Rgb, Rgb] = [mixTint('goldDeep', 'oat', 0.4, 0.7), mixTint('goldPale', 'oatPale', 0.55, 1.0), mixTint('goldPale', 'oatPale', 0.75, 1.14)];
  const cord = mixTint('goldPale', 'gold', 0.45, 1.24);
  const lace = mixTint('madder', 'goldDeep', 0.2, 1.0);

  const sleeve = (h: Hold): 0 | 1 | -1 => (h.a >= BONE.armL && h.a <= BONE.handL ? 1 : h.a >= BONE.armR && h.a <= BONE.handR ? -1 : 0);
  const along = (p: P3, m: 1 | -1): { far: number; down: number; round: number } => {
    const s = joints[m > 0 ? BONE.armL : BONE.armR] as P3;
    const e = joints[m > 0 ? BONE.handL : BONE.handR] as P3;
    const d = norm(sub(e, s));
    const q = sub(p, s);
    const u = cross(d, [0, 0, 1]);
    const w = cross(u, d);
    const down = q[0] * d[0] + q[1] * d[1] + q[2] * d[2];
    return { far: sat(down / (Math.hypot(...sub(e, s)) + 0.12)), down, round: Math.atan2(q[0] * u[0] + q[1] * u[1] + q[2] * u[2], q[0] * w[0] + q[1] * w[1] + q[2] * w[2]) };
  };

  const count = P.length / 3;
  const strained = (p: P3): number => {
    const s = joints[BONE.armL] as P3;
    return sat(1.5 - Math.hypot(Math.abs(p[0]) - s[0], (p[1] - s[1] + 0.05) * 0.8, p[2] - s[2]) / 0.17);
  };
  const { same, lump } = lumps(shape);
  // The most of her is whatever there is most of that goes down as far as her knees. There can be a great deal of hair.
  const top = new Map<number, { n: number; low: number; high: number; near: number }>();
  for (const [i, l] of lump.entries()) {
    const b = top.get(l) ?? { n: 0, low: 9, high: -9, near: 9 };
    const y = P[i * 3 + 1] as number;
    top.set(l, { n: b.n + 1, low: (holds[i] as Hold).a !== BONE.weapon ? Math.min(b.low, y) : b.low, high: Math.max(b.high, y), near: Math.min(b.near, P[i * 3 + 2] as number) });
  }
  const all = [...top].filter(([, b]) => b.low < 0.4).sort((x, y) => y[1].n - x[1].n)[0]?.[0] ?? 0;

  /** Which of them a bit of her is in, and how far up the pile. */
  const dye = (i: number): { set: readonly [Rgb, Rgb, Rgb]; k: number } => {
    const p = v3(P, i);
    const h = holds[i] as Hold;
    const c = v3(shape.color, i);
    const out = sat(((shape.bake[i * 2] as number) - 0.36) / 0.56);
    const l = 0.3 * c[0] + 0.55 * c[1] + 0.15 * c[2];
    let set = coat;
    const flesh = c[0] > c[1] * 1.75 && l > 0.09;
    if (h.a === BONE.weapon) set = iron;
    else if (p[1] < 0.2 && l < 0.12) set = boots;
    else if (bare && l > 0.4) set = fleece;
    else if (bare && p[1] > 1.37 && h.a !== BONE.chest) set = p[1] > 1.66 && c[0] > c[1] * 3 ? sash : flesh ? skin : l < 0.12 ? hair : coat;
    else if (lump[i] !== all && sleeve(h)) set = bare && !flesh && l > 0.2 ? fleece : skin;
    else if (c[0] > c[1] * 3 && c[0] > 0.05) set = p[1] > 1.36 ? lining : sash;
    // The dark side of a sleeve is still the sleeve.
    else if (sleeve(h)) set = coat;
    else if (p[1] > 1.3 && l < 0.2) set = hood;
    else if (l < 0.13) set = p[1] < 0.46 ? legs : hood;
    // Up along the ridges of the folds it catches the light, and it would have been easier to do it all the one colour.
    const n = 0.5 + 0.5 * noise3(p[0] * 5, p[1] * 6, p[2] * 5);
    return { set, k: sat(out * 0.9 + 0.2 * (n - 0.5)) };
  };
  const dyes = Array.from({ length: count }, (_, i) => dye(i));
  const ramp = (set: readonly [Rgb, Rgb, Rgb], k: number): Rgb => (k < 0.5 ? lerp3(set[0], set[1], k * 2) : lerp3(set[1], set[2], (k - 0.5) * 2));

  // It comes undone from the crown and the fingers inward, and the boots go last.
  const ordOf = (p: P3, h: Hold): number => {
    if (h.a === BONE.weapon) return 0.985;
    const m = sleeve(h);
    return m ? 0.62 + 0.34 * along(p, m).far : 0.06 + 0.88 * sat(p[1] / 1.76);
  };
  for (let i = 0; i < count; i++) {
    const p = v3(P, i);
    const h = holds[i] as Hold;
    const q = dyes[i] as (typeof dyes)[number];
    const c = ramp(q.set, q.k * 0.7);
    // Where it lifts its arm there is not going to be enough to go round, so it is lined with the same.
    const b = 0.3 + 0.34 * strained(p);
    const dark: Rgb = hooded(p) < 0 ? [0.012, 0.009, 0.008] : [c[0] * b + 0.005, c[1] * b * 0.78 + 0.003, c[2] * b * 0.62 + 0.004];
    o.cloth(p, v3(N, i), dark, ordOf(p, h) * 0.52 + 0.05 * noise3(p[0] * 9, p[1] * 3, p[2] * 9), h);
  }

  yield;

  // What is what. Each of them was begun from an edge of its own, and gone up in rows till there was no more of it.
  const FACE = 9;
  const RAG = 8;
  const kind = (i: number): number => {
    const h = holds[i] as Hold;
    const p = v3(P, i);
    if (h.a === BONE.weapon) return 5;
    if (lump[i] !== all) {
      if (sleeve(h)) return sleeve(h) > 0 ? 10 : 11;
      const c = v3(shape.color, i);
      if (p[1] > 1.37) {
        if (!bare || (inFace(p) && p[1] < 1.62)) return FACE;
        const { set } = dyes[i] as (typeof dyes)[number];
        return set === sash ? RAG : set === hair ? 3 : set === skin ? FACE : 7;
      }
      return c[0] > c[1] * 3 ? 6 : 7;
    }
    if (sleeve(h)) return sleeve(h) > 0 ? 1 : 2;
    if (!bare && (h.a === BONE.tail || h.a === BONE.tail2 || (p[1] > 1.3 && dyes[i]?.set !== coat))) return 3;
    return p[1] < 0.5 && dyes[i]?.set !== coat ? 4 : 0;
  };
  const kinds = Uint8Array.from({ length: count }, (_, i) => kind(i));
  const I = shape.index;
  const parts: number[][] = Array.from({ length: 12 }, () => []);
  // What the one it was copied from had for eyes, and lids, and teeth, are only in the way of the ones that have been sewn.
  const spare = new Set([...top].filter(([l, b]) => l !== all && b.low > 1.42 && b.high < 1.62 && b.near > 0.03).map(([l]) => l));
  for (let t = 0; t < I.length; t += 3) {
    const ids = [I[t] as number, I[t + 1] as number, I[t + 2] as number] as const;
    if (spare.has(lump[ids[0]] as number)) continue;
    o.tri(ids[0], ids[1], ids[2]);
    const [a, b, c] = ids.map((i) => kinds[i] as number) as [number, number, number];
    (parts[b === c ? b : a] as number[]).push(t);
  }
  const arm = [1, -1].map((m) => Math.hypot(...sub(joints[m > 0 ? BONE.handL : BONE.handR] as P3, joints[m > 0 ? BONE.armL : BONE.armR] as P3)) + 0.12);
  /** Begun wherever that says it was, and as far as it goes from there. */
  const from = (part: number, start: (p: P3, i: number) => number): ((i: number) => number) => {
    const d = reach(shape, parts[part] as number[], same, Float32Array.from({ length: count }, (_, i) => start(v3(P, i), i)));
    return (i) => d[i] as number;
  };
  const body = from(0, (p) => (p[1] < 1.12 ? p[1] : Infinity));
  yield;
  const at3 = (i: number): P3 => v3(P, i);
  const FAR: Record<number, (i: number) => number> = {
    0: body,
    1: (i) => -along(v3(P, i), 1).down,
    2: (i) => -along(v3(P, i), -1).down,
    // Hers is all combed up to the one place, and over the top of that.
    3: bare ? (i) => -Math.hypot(...sub(at3(i), [KNOT[0], KNOT[1] - 0.055, KNOT[2] + 0.008])) : from(3, (p) => (p[2] > 0.06 && Math.abs(inHood([p[0], p[1], 0.1])) < 0.13 ? 0 : Infinity)),
    4: from(4, (p) => (p[1] < 0.03 ? 0 : Infinity)),
    5: from(5, (p) => (p[1] > 1.07 ? 0 : Infinity)),
    6: (i) => Math.atan2(P[i * 3] as number, P[i * 3 + 2] as number) * 0.22,
    7: (i) => P[i * 3 + 1] as number,
    // It is going to want its fingers, so they were given to somebody who had the patience.
    10: (i) => -along(v3(P, i), 1).down,
    11: (i) => -along(v3(P, i), -1).down,
  };
  if (bare) {
    FAR[RAG] = (i) => -(P[i * 3 + 2] as number);
    FAR[FACE] = (i) => P[i * 3 + 1] as number;
  }

  yield;

  const columns = new Map<number, { ord: number; sew: () => void }[]>();
  let laid = 0;
  for (const [part, far] of Object.entries(FAR)) {
    const n = Number(part);
    const tris = n === 6 ? (parts[6] as number[]).filter((t) => [0, 1, 2].every((j) => (P[(I[t + j] as number) * 3 + 2] as number) > -0.1 || Math.abs(P[(I[t + j] as number) * 3] as number) > 0.05)) : (parts[n] as number[]);
    const row = n === 5 ? ROW * 0.8 : n >= 6 ? ROW * (n === FACE ? 0.42 : n > FACE ? 0.5 : 0.55) : bare && n === 3 ? ROW * 0.72 : ROW;
    const gap = n > FACE ? GAP * 0.68 : n >= 6 || (bare && n === 3) ? GAP * 0.8 : GAP;
    // Twice over the shoulders, for when it reaches for something.
    for (const [again, all] of [[0, lines(shape, tris, same, far, row)], [1, n < 3 ? lines(shape, tris.filter((t) => strained(v3(P, I[t] as number)) > 0.3), same, (i) => far(i) + row * 0.5, row) : []]] as const)
    for (const l of all)
      run(l, gap, (c, i) => {
        const p = add(c.p, c.g, i & 1 ? row / 2 : 0);
        laid++;
        // Not where nobody can see: down her neck, or up inside it.
        const inside = n !== 5 && hooded(p) < -0.06;
        if (inside && n !== 3) return;
        if (n === FACE && inFace(p)) return;
        if (n === 0 && p[1] < 0.8 && c.n[0] * p[0] + c.n[2] * p[2] < -0.012) return;
        const near = c.t < 0.5 ? c.a : c.b;
        const hold = holds[near] as Hold;
        const set = inside ? lining : (dyes[near] as (typeof dyes)[number]).set;
        const k = mix(dyes[c.a]?.k ?? 0, dyes[c.b]?.k ?? 0, c.t);
        const base = ramp(set, k);
        const m = sleeve(hold);
        const s = m ? along(p, m) : null;
        const j = 0.9 + 0.2 * hash(laid * 3 + 7);
        const at = n === 5 ? 5000 + Math.floor((Math.atan2(p[0], p[2]) / 6.2832 + 0.5) * 12) : s ? 1000 + (m > 0 ? 100 : 0) + Math.floor((s.round / 6.2832 + 0.5) * 30) : n * 200 + Math.floor((Math.atan2(p[0], p[2]) / 6.2832 + 0.5) * 72);
        const ord = ordOf(p, hold);
        const list = columns.get(at) ?? [];
        if (list.length === 0) columns.set(at, list);
        const wide = gap * (1.62 + 0.12 * hash(laid * 11 + 5));
        list.push({ ord, sew: () => o.stitch(add(p, c.n, again ? -0.001 : 0.0012), mul(c.g, row * 1.3), c.n, wide, [base[0] * j, base[1] * j, base[2] * j], 0.06 + 0.12 * k, ord, hold) });
      });
    yield;
  }
  for (const list of columns.values()) {
    o.thread = o.fresh();
    for (const q of list.sort((x, y) => x.ord - y.ord)) q.sew();
  }
  o.thread = -1;

  // Cord, couched down along everything that has an edge. It has a twist in it.
  const bind = (part: number, at: number, color: Rgb, wide: number): void => {
    const far = FAR[part] as (i: number) => number;
    for (const l of lines(shape, parts[part] as number[], same, (i) => far(i) - at, 1e4))
      run(l, 0.0165, (c, _i, _n, step) => {
        const hold = holds[c.t < 0.5 ? c.a : c.b] as Hold;
        const side = cross(c.n, c.g);
        o.stitch(add(c.p, c.n, wide * 0.36), add(mul(side, step * 1.9), c.g, step * 0.62), c.n, wide, color, 0.2, ordOf(c.p, hold), hold);
      });
  };
  for (const [m, part] of [[0, 1], [1, 2]] as const) {
    bind(part, -0.8 * (arm[m] as number), cord, 0.0135);
    bind(part, -0.8 * (arm[m] as number) + 0.026, lace, 0.0105);
  }
  if (!bare) {
    bind(3, 0.016, cord, 0.0145);
    bind(3, 0.046, lace, 0.0105);
  }

  // And it has been laced up the back, as she has.
  for (const p of seams)
    for (let k = 0; k < 3; k++)
      for (const m of [1, -1]) o.stitch([p[0], p[1] + (k - 1) * 0.011, p[2] - 0.022 - 0.004 * (m + 1)], [0.13 * m, 0.072, 0], [0, 0.1, -1], 0.0125, lace, 0.12, ordOf(p, { a: BONE.chest }), { a: BONE.chest });
  visage(o, shape, bare);
  return o;
}

/** Her face, which on the whole people have left alone. The eyes go where it looks, and there are lids to them. */
function visage(o: Pattern, like: Baked, bare: boolean): void {
  const ORD = 0.9;
  // Paler than the rest of it. It has a long way to be seen from, and a hood.
  const skin = mixTint('goldPale', 'skinPale', 0.6, 1.08);
  const shade = mixTint('gold', 'skinDeep', 0.45, 0.86);
  const blush = mixTint('madderBright', 'goldPale', 0.5, 0.8);
  const dark = mixTint('bark', 'crow', 0.4, 0.42);
  const brow = mixTint('goldDeep', 'moorit', 0.6, 0.5);
  const white = mixTint('oatPale', 'goldPale', 0.3, 1.02);
  const iris = mixTint('indigoDeep', 'crow', 0.3, 0.8);
  const lip = mixTint('madder', 'skinDeep', 0.6, 0.78);
  const near: P3[] = [];
  const dim: number[] = [];
  for (let i = 0; i < like.position.length / 3; i++) {
    const [x, y, z] = [like.position[i * 3] as number, like.position[i * 3 + 1] as number, like.position[i * 3 + 2] as number];
    if (Math.abs(x) > 0.12 || y < 1.38 || y > 1.64 || z < 0.03) continue;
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
  const line = (pts: readonly (readonly [number, number])[], w: number, c: Rgb, glow: number, lift: number, a: number, ord = ORD + 0.04): void => {
    for (let i = 0; i + 1 < pts.length; i++) {
      const [p, q] = [at(...(pts[i] as [number, number]), lift), at(...(pts[i + 1] as [number, number]), lift)];
      o.stitch([(p[0] + q[0]) / 2, (p[1] + q[1]) / 2, (p[2] + q[2]) / 2], mul(sub(q, p), 1.35), [p[0] * 4, 0, 1], w, c, glow, ord, { a });
    }
  };
  const jaws = (x: number, y: number): { a: number } => ({ a: y < 1.452 && Math.abs(x) < 0.04 ? BONE.jaw : BONE.head });
  // The same colour underneath, laid the other way, so that wherever it parts there is only more of her.
  for (let y = 1.404; y < 1.608; y += 0.0078) {
    const wide = across(y) * 1.02;
    const n = Math.max(2, Math.round((wide * 2) / 0.0135));
    for (let i = 0; i < n; i++) {
      const x = -wide + ((i + 0.5) / n) * wide * 2;
      const [r1, r2] = [at(x + 0.007, y), at(x - 0.007, y)];
      const p = at(x, y, -0.0022);
      o.stitch(p, [0.0205, 0, (r1[2] - r2[2]) * 1.4], norm([-(r1[2] - r2[2]) / 0.014, 0.1, 1]), 0.0118, lerp3(shade, skin, 0.35), 0.14, ORD - 0.01, jaws(x, y));
    }
  }
  for (let r = 0; ; r++) {
    const y = 1.402 + r * 0.0058;
    if (y > 1.61) break;
    const wide = across(y);
    for (let x = -wide + (r & 1 ? 0.0027 : 0); x <= wide; x += 0.0054) {
      const p = at(x, y + 0.004 * (hash(o.count) - 0.5));
      const [r1, r2] = [at(x + 0.006, y), at(x - 0.006, y)];
      const cheek = Math.hypot((Math.abs(x) - 0.046) / 0.02, (y - 1.49) / 0.015) < 1;
      const t = (0.5 + 0.5 * sat((hollow(x, y) - 0.34) / 0.42)) * (0.88 + 0.2 * hash(o.count * 3));
      const c = cheek ? lerp3(skin, blush, 0.6) : skin;
      o.stitch(p, [0, 0.0106, (at(x, y + 0.006)[2] - at(x, y - 0.006)[2]) * 0.86], norm([-(r1[2] - r2[2]) / 0.012, 0.1, 1]), 0.0072, lerp3(shade, c, t), 0.17 + 0.16 * t, ORD, jaws(x, y));
    }
  }
  for (const m of [1, -1] as const) {
    const [eye, lid] = m > 0 ? [BONE.eyeL, BONE.lidL] : [BONE.eyeR, BONE.lidR];
    // Where the middle of it is, across her face. It is not as wide apart as the one it was copied from.
    const cx = m * 0.0345;
    for (let i = 0; i < 11; i++) {
      const u = (i - 5) / 5;
      const x = cx + u * 0.0235;
      const high = 0.0156 * Math.sqrt(Math.max(0, 1 - u * u * 0.88));
      const c = at(x, 1.5415, 0.0035);
      if (Math.abs(u) < 0.96) o.stitch(c, [0, high * 2, 0], [x * 4, 0, 1], 0.0062, white, 0.34, ORD + 0.03, { a: BONE.head });
    }
    // Round, and gold round the edge of it, and black in the middle, like anybody's.
    const e = at(cx, 1.5415, 0.0085);
    // It is only sewn on. It can't go any further round than there is white for it to go.
    const look = { a: eye, b: BONE.head, w: 0.5 };
    for (let i = 0; i < 9; i++) {
      const u = (i - 4) / 4;
      o.stitch([e[0] + u * 0.0098, e[1], e[2]], [0, 0.0215 * Math.sqrt(1 - u * u * 0.9), 0], [u * 0.4, 0, 1], 0.0036, Math.abs(u) > 0.7 ? mixTint('goldDeep', 'indigoDeep', 0.5, 0.8) : iris, 0.02, ORD + 0.035, look);
    }
    o.stitch([e[0] + 0.0036, e[1] + 0.0052, e[2] + 0.003], [0.0036, 0.0034, 0], [0, 0, 1], 0.0052, white, 1.6, ORD + 0.04, look);
    // The lid of it, folded away until it is wanted.
    for (let i = 0; i < 9; i++) {
      const u = (i - 4) / 4;
      const c = at(cx + u * 0.0225, 1.5575 - 0.003 * u * u, 0.0072);
      o.stitch(c, [0, 0.0085 * Math.sqrt(1 - u * u * 0.7), 0.0008], [u * 0.4, 0.4, 1], 0.0062, lerp3(shade, skin, 0.62), 0.08, ORD + 0.036, { a: lid });
    }
    line([[cx - m * 0.0255, 1.5425], [cx - m * 0.0165, 1.5535], [cx - m * 0.003, 1.5585], [cx + m * 0.012, 1.5555], [cx + m * 0.021, 1.5485]], 0.0046, dark, -0.01, 0.0072, BONE.head);
    // The inside end of it goes up and down, and the outside end stays where it is; which is all a face is.
    const arch: readonly (readonly [number, number, number])[] = [[-0.0235, 1.5745, 1], [-0.0085, 1.5805, 0.85], [0.0085, 1.5795, 0.5], [0.0275, 1.5695, 0.12]];
    // Hairs, a good many, each of them going up a little and mostly along.
    for (let i = 0; i < 15; i++) {
      const u = ((i + 0.5) / 15) * 3;
      const j = Math.min(2, Math.floor(u));
      const [a, b] = [arch[j] as (typeof arch)[number], arch[j + 1] as (typeof arch)[number]];
      const [x, y, lift] = [0, 1, 2].map((n) => mix(a[n] as number, b[n] as number, u - j)) as [number, number, number];
      const row = (i % 3) - 1;
      const p = at(cx + m * x, y + row * mix(0.0042, 0.0018, u / 3), 0.0062);
      o.stitch(p, [m * 0.0125, mix(0.0058, -0.0042, u / 3) + row * 0.001, 0], [p[0] * 4, 0, 1], 0.0058, mul(brow as unknown as P3, 0.85 + 0.4 * hash(o.count)) as unknown as Rgb, -0.01, ORD + 0.04, { a: BONE.brow, b: BONE.head, w: 1 - lift });
    }
  }
  // Nobody has ever got her nose wrong. It stands out from the rest, and it has been out in the weather.
  const red_ = lerp3(skin, blush, 0.42);
  for (let j = 0; j < 9; j++) {
    const v = j / 8;
    const y = mix(1.548, 1.4925, v);
    const wide = mix(0.0075, 0.0205, smooth(v * 1.25)) * (v > 0.85 ? 0.8 : 1);
    const lift = mix(0.004, 0.0185, smooth(v * 1.3)) * (v > 0.85 ? 0.72 : 1);
    const n = 3 + Math.round(wide / 0.0045);
    for (let i = 0; i < n; i++) {
      const u = ((i + 0.5) / n) * 2 - 1;
      const p = at(u * wide, y);
      const under = v > 0.85 ? 0.62 : 1;
      o.stitch([p[0], p[1], p[2] + lift * Math.sqrt(1 - u * u * 0.94)], [0, -0.0098, 0.0016], norm([u * 1.1, v > 0.8 ? -0.5 : 0.35, 1]), 0.0066, mul(lerp3(skin, red_, sat(v * 1.4 - 0.3)) as unknown as P3, (0.94 + 0.1 * hash(o.count)) * under * (0.86 + 0.14 * (1 - u * u))) as unknown as Rgb, 0.24, ORD + 0.03, { a: BONE.head });
    }
  }
  for (const m of [1, -1]) line([[m * 0.0135, 1.4925], [m * 0.007, 1.4895]], 0.0042, brow, 0, 0.012, BONE.head);
  line([[-0.03, 1.4615], [-0.015, 1.4622], [0, 1.4602], [0.015, 1.4622], [0.03, 1.4615]], 0.0066, lip, 0.05, 0.0052, BONE.head);
  line([[-0.021, 1.4535], [0, 1.4502], [0.021, 1.4535]], 0.0088, lerp3(lip, skin, 0.35), 0.1, 0.0052, BONE.jaw);
  if (bare) return;
  // What there is of her hair, from the edge of her face to the edge of the hood; and under her chin, what the hood is lined with.
  const dark2 = [mixTint('bark', 'goldDeep', 0.25, 0.62), mixTint('goldDeep', 'bark', 0.35, 0.8), mixTint('goldDeep', 'moorit', 0.3, 1.0)] as const;
  const red = mixTint('madderDeep', 'moorit', 0.4, 0.62);
  for (let ring = 0; ring < 3; ring++)
    for (let i = 0; i < 84; i++) {
      const a = ((i + ring * 0.5) / 84) * Math.PI * 2;
      const [sx, cy] = [Math.sin(a), Math.cos(a)];
      const under = cy < -0.72;
      const f = ring * 0.34;
      // On the face side it is as far forward as her cheek; on the other it is only just inside the cloth.
      const [x0, y0] = [sx * 0.071, 1.507 + cy * (cy > 0 ? 0.099 : 0.1)];
      const [x1, y1] = [sx * 0.092, 1.507 + cy * 0.128];
      const z0 = Math.max(0.055, at(x0 * 0.94, 1.507 + (y0 - 1.507) * 0.94)[2] - 0.004);
      const z1 = 0.1 + 0.022 * cy;
      const [x, y, z] = [mix(x0, x1, f + 0.16), mix(y0, y1, f + 0.16), mix(z0, z1, f + 0.16) + 0.004 * (1 - ring)];
      // Combed to either side of the middle, and down.
      const d: P3 = under ? [sx * 0.03, -0.012, (z1 - z0) * 0.5] : [sx * 0.02 + 0.014 * Math.sign(sx) * Math.max(0, cy), cy * 0.012 - 0.022 * (1 - Math.max(0, cy)), (z1 - z0) * 0.4];
      o.stitch([x, y, z], d, norm([-sx * 0.35, -cy * 0.35, 1]), 0.0118, under ? red : (dark2[Math.floor(hash(i * 7 + ring * 31) * 3)] as Rgb), 0.05, ORD + 0.01, { a: BONE.head });
    }
}

// ---------------------------------------------------------------- how it stands

const UP = new V(0, 1, 0);
const TURN = Math.PI * 2;
/** From the wrist to where the fingers meet. */
const PINCH = 0.155;
/** And to the end of a fist as big as a ham, which is all there is of it to pick anybody up with. */
const HAM = 0.37;
/** But it can be drawn in as far as this, by anybody who is trying to be careful. */
const DAINTY = 0.46;

/** How much of the gold went into each, where it would have been something else on anybody. The river has to look like a river. */
const GILDED: Record<string, number> = { grip: 0.6, bull: 0.3, goat: 0.42, king: 0.45, river: 0, night: 0, unseen: 0, rain: 0.1, church: 0.12, frost: 0.05, crows: 0.1, hooves: 0.5, strides: 0.4, honest: 0.3 };

/** Whatever lies about on the ground round somebody. */
const LOW = /^(river|dead|night|wolf|frost|dance|seam)/;

export class Grand {
  readonly group = new THREE.Group();
  /** How much of it is left out, for her to be seen through. Once it is her size it is hardly any. */
  private readonly hole = { value: 1.05 };
  readonly gold: Embroidery;
  readonly actor: HeroActor;
  readonly told: Told;
  /** Where the ends of its fingers are, in the world. */
  readonly pinch = new V();
  /** And what they were asked to be. */
  private readonly want = new V();
  /** What every bone was, before anybody held a glass to it. */
  private was: [THREE.Bone, THREE.Matrix4][] = [];
  private temper: Temper = 'grand';
  private reach = 1;
  private gone = false;
  private up = false;
  /** Whatever lies about round its feet is out of the picture. */
  private dry = false;
  /** It hasn't only just been put on. */
  private fresh = false;
  private size = 1;
  private readonly lens = new V();
  private readonly a = new V();
  private readonly b = new V();
  private readonly palms: [Palm, Palm] = [{ d: new V(0, 0, 1), n: new V(0, 1, 0), k: 0 }, { d: new V(0, 0, 1), n: new V(0, -1, 0), k: 0 }];

  /** It takes a while to thread the needle, and other people are trying to get on. */
  static async sew(made: Puppet, actor: HeroActor, told: Told, layer: number, breath: () => Promise<void>, bare = false): Promise<Grand> {
    const work = grand(made.far ?? made.skin, made.rest.joint, made.seam, bare);
    let done = work.next();
    while (!done.done) {
      await breath();
      done = work.next();
    }
    await breath();
    return new Grand(done.value, actor, told, layer);
  }

  constructor(pattern: Pattern, actor: HeroActor, told: Told, layer: number) {
    this.actor = actor;
    this.told = told;
    this.gold = new Embroidery(pattern, actor.body.mesh.skeleton, layer, { shadow: true, vast: true, hole: this.hole, shade: told.shadow });
    this.gold.sheen.value = 0.62;
    told.legend.thicken(0.012);
    this.group.add(this.gold.group);
    this.group.visible = false;
    actor.body.swell ??= new Float32Array(actor.body.rest.joint.length).fill(1);
  }

  /** It has been stood there since Tuesday. */
  begin(): void {
    this.shrink();
    this.gold.stand(1);
    this.gone = false;
    this.reach = 1;
    this.actor.body.palms = this.palms;
    this.actor.body.reset();
    this.up = this.fresh = true;
  }
  away(): void {
    if (!this.up) return;
    this.up = false;
    this.shrink();
    this.actor.body.swell?.fill(1);
    this.actor.body.palms = null;
    this.group.visible = false;
  }
  get here(): boolean {
    return this.up;
  }
  get tall(): number {
    return this.size;
  }

  /** Somewhere in the world, to somebody her size who is standing where it is. */
  private own(p: Vec3, at: Vec3, yaw: number, out: THREE.Vector3): THREE.Vector3 {
    return out.set(p.x - at.x, p.y - at.y, p.z - at.z).divideScalar(this.size).applyAxisAngle(UP, -yaw);
  }

  update(world: World, r: Hero, it: It, at: Vec3, yaw: number, dt: number, slow: number, eye: THREE.Vector3, wind: THREE.Vector3, seen: boolean, staged: boolean): void {
    if (!this.here) this.begin();
    this.shrink();
    const b = this.actor.body;
    this.size = r.size;
    this.temper = world.cost ? temperOf(world.cost.kept) : 'grand';
    this.pose(world, r, it, at, yaw, dt);
    b.size = 1;
    const small = this.size < 1.5;
    // As far as whatever it has on is concerned, it is her, and the rest of us are very small.
    this.lens.set(eye.x - at.x, eye.y - at.y, eye.z - at.z).divideScalar(this.size).add(this.a.set(at.x, at.y, at.z));
    const own = this.b.copy(Body.lens);
    Body.lens.copy(this.lens);
    b.update(dt, at, yaw, r.vel.x / this.size, r.vel.z / this.size, small ? world.ground : () => at.y, wind);
    Body.lens.copy(own);
    this.told.view = yawTo(eye, at);
    this.told.from = this.told.view;
    this.told.staged = false;
    this.told.back = Math.hypot(this.lens.x - at.x, this.lens.z - at.z);
    this.told.lens = this.lens;
    // Until somebody looks up there isn't anything there.
    this.group.visible = this.told.group.visible = seen;
    if (this.fresh) for (let i = 0; i < 30; i++) this.told.update(world, r, 0.05, 0.05);
    this.fresh = false;
    this.told.update(world, r, slow, dt);
    // The wall was there first. From the other side of it, there is nothing of it to be seen that is lower than that. And
    // nobody can have their picture taken from inside a wave.
    this.dry = !small && (toTown(eye.x, eye.z).v > ARCHWAY.v || (staged && eye.y < at.y + 3 && Math.hypot(eye.x - at.x, eye.z - at.z) < 1.36 * this.size));
    this.told.yarns.mesh.visible = small;
    this.hole.value = small ? 0.24 : night.uVast.value;
    // Whoever sewed it had been given a great deal of gold, and was going to use it.
    for (const [cut, m] of this.told.legend.made) {
      const [thing] = cut.split(' ') as [string];
      m.e.gild.value = GILDED[thing] ?? 0.22;
      m.e.plump = small ? 1 : thing === 'grip' ? 1.5 : 1.15;
    }
    // By daylight she burns brighter, so as to be noticed. Nobody is going to miss this.
    if (!small) for (const e of this.told.forms.fire) e.glow.value *= 0.34;
    this.gone = it.act === 'goes';
    this.gold.mood.value = this.temper === 'cruel' && !small ? -0.42 : 0;
    this.gold.free.value = 1;
    this.gold.rise.value = this.gone ? 1.6 : 0;
    this.gold.update(dt, this.gone ? 0 : 1, 1, 0.115, 1);
    this.grow(this.a.set(at.x, at.y, at.z), this.size);
    // The very end of whatever there is on the end of its arm.
    const [x, y, z] = b.rest.joint[BONE.handR] as P3;
    const k = this.ends / PINCH;
    b.point(BONE.handR, lerp(x, -0.565, k), lerp(y, 0.71, k), lerp(z, 0.075, k), this.pinch);
  }

  /** Where a bit of it has got to, big as it is. */
  point(bone: number, out: THREE.Vector3): THREE.Vector3 {
    const [x, y, z] = this.actor.body.rest.joint[bone] as P3;
    return this.actor.body.point(bone, x, y, z, out);
  }

  /** How big it looks. Close to, it is as near as anybody would be who was standing on a ladder. */
  seen(from: number): void {
    const near = from / Math.max(1, this.size);
    this.told.seen(near);
    this.gold.seen(near, 9, this.size > 2 ? 0.88 : 1);
    // Forty feet of it has got stitches as long as anybody's hand, and the small one hasn't.
    this.gold.ribbon(near > (this.size > 2 ? 4.6 : 2.9));
    if (!this.dry) return;
    for (const id of ['water', 'ghost'] as const) for (const e of this.told.forms[id]) e.group.visible = false;
    for (const [cut, m] of this.told.legend.made) if (LOW.test(cut)) m.e.group.visible = false;
  }

  /** Holds a glass to all of it. */
  private grow(at: THREE.Vector3, k: number): void {
    const glass = new M().makeTranslation(at.x, at.y, at.z).multiply(new M().makeScale(k, k, k)).multiply(new M().makeTranslation(-at.x, -at.y, -at.z));
    const each = (bones: readonly THREE.Bone[]): void => {
      for (const b of bones) {
        this.was.push([b, b.matrixWorld.clone()]);
        b.matrixWorld.premultiply(glass);
      }
    };
    each(this.actor.body.mesh.skeleton.bones);
    for (const r of this.told.rigs()) each(r.bones);
    this.told.light.pos.applyMatrix4(glass);
  }
  /** And takes it away again. */
  private shrink(): void {
    for (const [b, m] of this.was) b.matrixWorld.copy(m);
    this.was = [];
  }

  /** What it does with itself. All of it is the way she would, if she had been told about it by somebody. */
  private ends = PINCH;
  private pose(world: World, r: Hero, it: It, at: Vec3, yaw: number, dt: number): void {
    const b = this.actor.body;
    const q = b.pose;
    const sh = b.made.frame.shoulder;
    const arm = (b.rest.upper + b.rest.fore) / 0.56;
    const t = world.t;
    const n = (k: number, hz: number): number => noise3(t * hz, k * 7.3, 5.1);
    const huge = smooth((this.size - 1) / 5);
    const speed = Math.hypot(r.vel.x, r.vel.z) / this.size;
    const run = clamp(speed / 6.2, 0, 1);
    // The bigger they are, the longer it takes them.
    q.snap = lerp(1, 0.46, huge);
    q.planted();
    q.tumble(0);
    q.shrug(0);
    q.carry(0);
    q.tuck = 0;
    q.gripL = 0.17;
    q.gripR = 0.02;
    const breath = Math.sin(t * lerp(2.1, 0.95, huge)) * 0.014;
    const gaze = this.own(it.eyes, at, yaw, this.b);
    b.gaze.set(at.x, at.y, at.z).add(this.a.copy(gaze).applyAxisAngle(UP, yaw));
    const lookYaw = clamp(Math.atan2(gaze.x, Math.max(0.05, gaze.z)), -1.1, 1.1);
    const lookPitch = clamp(-Math.atan2(gaze.y - 1.52, Math.max(0.3, Math.hypot(gaze.x, gaze.z))), -0.5, 1.05);
    const { mind, bend } = it;
    // Fists like those have to be kept out of the way of everything, or there would be nothing to see but fists.
    const hams = this.size > 1.5 ? r.said.find((s) => s.thing === 'grip') : undefined;
    const { legend } = this.told;
    legend.dainty = hams && it.hand ? approach(legend.dainty, Math.min(1, DAINTY / scaleOf(hams.size)), dt * 0.7) : 1;

    let lean = 0.03 + breath + run * 0.17;
    let turn = lookYaw * 0.25 * mind;
    let tip = 0.02 * n(3, 0.2);
    let hips: [number, number, number, number, number] = [0, -0.012, 0, run * 0.06, 0];
    let nod = lerp(0.02 + 0.02 * n(1, 0.2), lookPitch, mind);
    let roll = 0;
    let wide = 0.35;
    let gape = 0;
    let brow = -0.1;
    let feet: [number, number, number, number, number, number] | null = null;
    // Her fists on her hips, as nobody has ever seen her stand. Or held out to them all; or not.
    let L: [number, number, number, number] = [0.33, 0.73 + breath, 0.04, 1.45];
    let R: [number, number, number, number] = [-0.33, 0.73 + breath, 0.04, 1.45];
    let shrug = 0;
    const [pl, pr] = this.palms;
    pl.k = 0;
    pr.k = 0;
    if (this.size < 1.5) {
      const c = Math.cos(b.phase * TURN);
      const k = smooth(run * 1.4);
      L = [lerp(0.31, 0.26, k), lerp(0.61 + breath, 0.74 + 0.07 * c, k), lerp(0.07, 0.1 + 0.31 * c, k), 0.12];
      R = [lerp(-0.31, -0.26, k), lerp(0.61 + breath, 0.74 - 0.07 * c, k), lerp(0.05, 0.1 - 0.31 * c, k), 0.12];
    } else if (this.temper === 'kind') {
      const wave = 0.05 * Math.sin(t * 1.1);
      R = [-0.44 + wave, 1.24 + breath, 0.16, 1.0];
      pr.d.set(-0.12 + wave, 1, 0.1).normalize();
      pr.n.set(0.1, -0.06, 1).normalize();
      pr.k = 1;
      L = [0.12, 0.93 + breath, 0.27, 0.6];
      lean -= 0.03;
      wide = 0.5;
      brow = 0.35;
      if (hams) {
        R = [-0.68 + wave, 1.12 + breath, 0.0, 1.0];
        pr.d.set(-0.42 + wave, 1, -0.04).normalize();
        L = [0.48, 0.64 + breath, 0.08, 0.75];
      }
    } else if (this.temper === 'cruel') {
      L = [0.4, 0.62 + breath, 0.14, 0.5];
      R = [-0.4, 0.62 + breath, 0.14, 0.5];
      lean += 0.09;
      nod += 0.1 * (1 - mind);
      shrug = 0.45;
      wide = 0.1;
      brow = -1;
    } else {
      lean -= 0.09;
      nod -= 0.08 * (1 - mind);
      wide = 0.4;
      brow = 0.1;
      if (hams) [L, R] = [[0.5, 0.66 + breath, 0.08, 0.85], [-0.5, 0.66 + breath, 0.08, 0.85]];
    }

    // Down on one knee, which is a long way; or across the top of a wall.
    const over = it.act === 'over';
    if (over) {
      const k = bend;
      hips = [0, lerp(-0.02, -0.1, k), lerp(0, 0.3, k), lerp(0.02, 0.62, k), 0];
      lean = lerp(lean, 0.62, k);
      // And the other one on top of it.
      L = [0.34, lerp(0.73, 0.66, k), lerp(0.1, 0.74, k), 0.9];
      brow = 0.2;
    } else if (bend > 0) {
      const k = smooth(bend);
      hips = [-0.02, -0.36 * k, 0.03 * k, 0.3 * k, -0.12 * k];
      lean = lerp(lean, 0.72, k);
      turn = lerp(turn, -0.2, k);
      feet = [0.15, 0, 0.34 * k, -0.14, 0.035 * k, -0.36 * k];
      L = [lerp(L[0], 0.17, k), lerp(L[1], 0.5, k), lerp(L[2], 0.42, k), lerp(L[3], 0.7, k)];
      wide = 0.7;
      brow = 0.4;
    }
    if (it.act === 'lifts') {
      // What is it?
      const k = smooth(clamp(it.t / 3.1, 0, 1));
      roll = 0.2 * Math.sin(clamp((it.t - 3.3) / 2.2, 0, 1) * Math.PI) + 0.05 * n(9, 0.3);
      wide = lerp(0.7, 1.05, k);
      brow = lerp(0.4, 0.75, k);
      lean = lerp(lean, 0.02, k);
      if (this.temper === 'kind' && !hams) {
        // In case.
        L = [lerp(L[0], 0.03, k), lerp(L[1], 0.93, k), lerp(L[2], 0.44, k), 0.5];
        pl.d.set(-0.45, 0.02, 1).normalize();
        pl.n.set(0, 1, -0.1).normalize();
        pl.k = k;
      }
    }
    if (it.act === 'falls') {
      // Something has come undone, and it would like to know what.
      const part = world.cost?.kept.just ?? null;
      const k = mind * smooth(clamp((it.t - 0.2) / 1.1, 0, 1));
      wide = lerp(wide, 1.1, k);
      brow = lerp(brow, 0.8, k);
      if (part === 'head') {
        R = [lerp(R[0], -0.2, k), lerp(R[1], 1.33 + 0.02 * Math.sin(t * 2.2), k), lerp(R[2], 0.06, k), 1.1];
        nod = lerp(nod, -0.32, k);
      } else if (part === 'hands') {
        L = [lerp(L[0], 0.17, k), lerp(L[1], 0.96, k), lerp(L[2], 0.4, k), 0.6];
        R = [lerp(R[0], -0.17, k), lerp(R[1], 0.96, k), lerp(R[2], 0.4, k), 0.6];
        nod = lerp(nod, 0.42, k);
      } else if (part === 'back') {
        turn = lerp(turn, -0.45, k);
        roll = 0.1 * k;
        nod = lerp(nod, 0.12, k);
      } else {
        nod = lerp(nod, 0.62, k);
        lean = lerp(lean, 0.2, k);
      }
    }
    if (it.act === 'asks') {
      // It has its hands in front of it, as you would, and doesn't know what to do about its feet.
      L = [0.07, 0.7 + breath, 0.24, 0.35];
      R = [-0.07, 0.69 + breath, 0.255, 0.35];
      nod = lookPitch + 0.16 * (1 - smooth(clamp((it.t - 10.2) / 0.8, 0, 1)));
      roll = 0.05;
      shrug = 0.12;
      wide = 0.7;
      brow = 0.75;
    } else if (it.act === 'goes') {
      nod = lookPitch - 0.1 * smooth(clamp(it.t / 2, 0, 1));
      wide = 0.6;
      brow = 0.6;
    }

    q.hips(...hips);
    q.spine(lean, turn, tip);
    q.head(nod, lookYaw * lerp(0.4, 1, mind) * (it.act === 'falls' && world.cost?.kept.just === 'back' ? 0 : 1) + (it.act === 'falls' && world.cost?.kept.just === 'back' ? -0.95 * mind : 0), roll);
    q.shrug(shrug);
    if (feet) q.feet(...feet);
    q.handL(L[0] / arm, L[1], L[2] / arm, L[3]);

    // Its right hand goes where it is wanted, if it is wanted anywhere, and gets a little longer if it has to.
    const swell = b.swell as Float32Array;
    let far = 1;
    if (it.hand) {
      const to = this.own(it.hand, at, yaw, this.want);
      const near = smooth(clamp((it.act === 'stoops' ? it.t / 0.6 : 1) * (it.act === 'over' && it.holds === null ? bend * 1.6 : 1), 0, 1));
      const d = pr.d.set(-0.05, -0.92, 0.36).normalize();
      pr.n.set(0.35, 0.3, 0.9).normalize();
      pr.k = near;
      // By the very end of it, so that there is still somebody to be seen under all that.
      const off = (this.ends = hams ? Math.max(PINCH, HAM * scaleOf(hams.size) * legend.dainty + 0.035) : PINCH);
      const wrist = [to.x - d.x * off, to.y - d.y * off, to.z - d.z * off] as const;
      q.handR(lerp(R[0], wrist[0] / arm, near), lerp(R[1], wrist[1] / sh, near), lerp(R[2], wrist[2] / arm, near), 0.55);
      const from = this.a.copy(b.joint(BONE.armR, this.a)).sub(new V(at.x, at.y, at.z)).applyAxisAngle(UP, -yaw);
      const long = Math.hypot(wrist[0] - from.x, wrist[1] - from.y, wrist[2] - from.z);
      far = clamp(long / ((b.rest.upper + b.rest.fore) * 1.0), 1, 1.75);
    } else q.handR(R[0] / arm, R[1], R[2] / arm, R[3]);
    this.reach += (far - this.reach) * (1 - Math.exp(-dt * 7));
    for (const i of [BONE.armR, BONE.foreR, BONE.handR]) swell[i] = this.reach;
    this.actor.face.apply(q, dt, wide, gape, brow);
  }
}
