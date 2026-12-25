// Somebody, sewn from top to toe by people who have only heard about them. It is the shape that they are, near enough,
// because somebody must have told them; and everything else about it is whatever thread there was.

import type { Baked } from '../sculpt/jobs.ts';
import { BONE } from '../sculpt/rig.ts';
import type { P3 } from '../sculpt/shape.ts';
import { add, cross, mix, mul, norm, sat, sub } from './forms.ts';
import { hash, noise3 } from './noise.ts';
import { holdsOf } from './pieces.ts';
import { along, lines, lumps } from './rows.ts';
import { Pattern, type Hold, type Rgb } from './stitch.ts';

export interface AllOver {
  /** From the darkest of it to the lightest. */
  ramp: readonly Rgb[];
  /** How far up that something is, by how light it was: her head, and the rest of her. */
  own: (light: number, head: boolean) => number;
  /** What the cloth under it is, as a share of what is on top. */
  under: Rgb;
  /** From one row to the next, and from one stitch to the next. */
  row: number;
  gap: number;
  glow: readonly [least: number, most: number];
  /** The back of it as well. */
  round: boolean;
  /** Which they have always been told she was doing, whenever anybody saw her. */
  face: 'asleep' | 'sings' | 'smiles';
  ink: Rgb;
  red: Rgb;
  /** What colour it is, if it isn't only more of the same. */
  skin?: { pale: Rgb; blush: Rgb };
}

const lerp3 = (a: Rgb, b: Rgb, k: number): Rgb => [mix(a[0], b[0], k), mix(a[1], b[1], k), mix(a[2], b[2], k)];

/** It stops for breath now and then, because whoever is waiting for it may be in the middle of something. */
export function* allOver(shape: Baked, joints: readonly P3[], how: AllOver): Generator<void, Pattern> {
  const { row: ROW, gap: GAP, under, round } = how;
  const o = new Pattern();
  o.fray = 0.42;
  const [P, N, I] = [shape.position, shape.normal, shape.index];
  const at = (A: Float32Array, i: number): P3 => [A[i * 3] as number, A[i * 3 + 1] as number, A[i * 3 + 2] as number];
  const holds = holdsOf(shape);
  const { same } = lumps(shape);
  const ramp = (k: number): Rgb => {
    const s = sat(k) * (how.ramp.length - 1);
    const i = Math.min(how.ramp.length - 2, Math.floor(s));
    return lerp3(how.ramp[i] as Rgb, how.ramp[i + 1] as Rgb, s - i);
  };
  const neck = (joints[BONE.neck] as P3)[1];
  const dye = Array.from({ length: P.length / 3 }, (_, i) => {
    const c = at(shape.color, i);
    const out = sat(((shape.bake[i * 2] as number) - 0.36) / 0.56);
    return sat(how.own(0.3 * c[0] + 0.55 * c[1] + 0.15 * c[2], (P[i * 3 + 1] as number) > neck + 0.02) * (0.62 + 0.5 * out));
  });
  const arm = (h: Hold): 0 | 1 | -1 => (h.a >= BONE.armL && h.a <= BONE.handL ? 1 : h.a >= BONE.armR && h.a <= BONE.handR ? -1 : 0);
  const down = (p: P3, m: 1 | -1): number => {
    const s = joints[m > 0 ? BONE.armL : BONE.armR] as P3;
    const d = norm(sub(joints[m > 0 ? BONE.handL : BONE.handR] as P3, s));
    const q = sub(p, s);
    return q[0] * d[0] + q[1] * d[1] + q[2] * d[2];
  };
  const top = (joints[BONE.brow] as P3)[1] + 0.12;
  const eyes = joints[BONE.eyeL] as P3;
  /** How much of the face a place is, and how much of a cheek. */
  const flesh = (p: P3): readonly [number, number] => {
    if (!how.skin || p[2] < eyes[2] - 0.075) return [0, 0];
    const [x, y] = [p[0] / 0.083, (p[1] - eyes[1] + 0.034) / 0.112];
    const cheek = Math.hypot((Math.abs(p[0]) - 0.05) / 0.026, (p[1] - eyes[1] + 0.045) / 0.021);
    return [1 - sat((Math.hypot(x, y) - 0.93) / 0.1), 1 - sat((cheek - 0.5) / 0.7)];
  };
  // It goes from the top, like anything that has got too big.
  const ordOf = (p: P3): number => 0.05 + 0.9 * sat(p[1] / top);
  for (let i = 0; i < P.length / 3; i++) {
    const p = at(P, i);
    const c = ramp((dye[i] as number) * 0.55);
    o.cloth(p, at(N, i), [c[0] * under[0], c[1] * under[1], c[2] * under[2]], ordOf(p) * 0.6, holds[i] as Hold);
  }
  yield;
  const parts: [number[], number[], number[]] = [[], [], []];
  for (let t = 0; t < I.length; t += 3) {
    const [a, b, c] = [I[t] as number, I[t + 1] as number, I[t + 2] as number];
    if (!round && (N[a * 3 + 2] as number) + (N[b * 3 + 2] as number) + (N[c * 3 + 2] as number) < -0.6) continue;
    o.tri(a, b, c);
    const m = arm(holds[a] as Hold);
    parts[m === 0 ? 0 : m > 0 ? 1 : 2].push(t);
  }
  const FAR: readonly ((i: number) => number)[] = [(i) => P[i * 3 + 1] as number, (i) => -down(at(P, i), 1), (i) => -down(at(P, i), -1)];
  const columns = new Map<number, { ord: number; sew: () => void }[]>();
  let laid = 0;
  for (const [part, far] of FAR.entries()) {
    for (const l of lines(shape, parts[part] as number[], same, far, ROW))
      along(l, GAP, (c, i) => {
        const p = add(c.p, c.g, i & 1 ? ROW / 2 : 0);
        laid++;
        const near = c.t < 0.5 ? c.a : c.b;
        const hold = holds[near] as Hold;
        const k = mix(dye[c.a] as number, dye[c.b] as number, c.t);
        const j = 0.88 + 0.24 * hash(laid * 3 + 7);
        const own = ramp(k + 0.05 * noise3(p[0] * 9, p[1] * 7, p[2] * 9));
        const [f, cheek] = flesh(p);
        const base = f > 0 && how.skin ? lerp3(own, lerp3(mul(how.skin.pale as P3, 0.72 + 0.32 * k) as unknown as Rgb, how.skin.blush, 0.55 * cheek), f) : own;
        const ord = ordOf(p);
        const key = part * 200 + Math.floor((Math.atan2(p[0], p[2]) / 6.2832 + 0.5) * 60);
        const list = columns.get(key) ?? [];
        if (list.length === 0) columns.set(key, list);
        const wide = GAP * (1.62 + 0.14 * hash(laid * 11 + 5));
        const glow = mix(how.glow[0], how.glow[1], k);
        list.push({ ord, sew: () => o.stitch(add(p, c.n, 0.0012), mul(c.g, ROW * 1.32), c.n, wide, [base[0] * j, base[1] * j, base[2] * j], glow, ord, hold) });
      });
    yield;
  }
  for (const list of columns.values()) {
    o.thread = o.fresh();
    for (const q of list.sort((x, y) => x.ord - y.ord)) q.sew();
  }
  o.thread = -1;

  // The face. They have all got the same idea about that.
  const near: P3[] = [];
  for (let i = 0; i < P.length / 3; i++) if ((P[i * 3 + 1] as number) > neck && (P[i * 3 + 2] as number) > 0.02) near.push(at(P, i));
  const onto = (x: number, y: number, lift: number): P3 => {
    let z = 0;
    let w = 0;
    for (const p of near) {
      const d = ((p[0] - x) ** 2 + (p[1] - y) ** 2) / 0.00025;
      if (d > 9) continue;
      const k = Math.exp(-d + p[2] * 60);
      z += p[2] * k;
      w += k;
    }
    return [x, y, (w ? z / w : 0.12) + lift];
  };
  const draw = (pts: readonly (readonly [number, number])[], wide: number, c: Rgb): void => {
    for (let i = 0; i + 1 < pts.length; i++) {
      const [a, b] = [onto(...(pts[i] as [number, number]), 0.012), onto(...(pts[i + 1] as [number, number]), 0.012)];
      const l = Math.hypot(...sub(b, a));
      const n = Math.max(1, Math.round(l / 0.0052));
      const side = norm(cross([0, 0, 1], sub(b, a)));
      for (let j = 0; j < n; j++) o.stitch(add(a, sub(b, a), (j + 0.5) / n), add(mul(side, wide), norm(sub(b, a)), 0.004), [0, 0, 1], 0.0088, c, 0.05, 0.955, { a: BONE.head });
    }
  };
  const { ink, red } = how;
  if (how.face === 'smiles') {
    const [ex, ey] = [Math.abs(eyes[0]), eyes[1]];
    for (const m of [1, -1] as const) {
      const at_ = (x: number, y: number): [number, number] => [m * (ex + x), ey + y];
      // Shut, because she is that pleased; and lashes, because somebody always puts lashes.
      draw([at_(-0.025, -0.008), at_(-0.014, 0.004), at_(0, 0.009), at_(0.015, 0.004), at_(0.027, -0.009)], 0.0105, ink);
      for (const [x, y, u] of [[0.013, 0.007, 0.35], [0.022, 0, 0.75], [0.029, -0.008, 1.15]] as const) draw([at_(x, y), at_(x + 0.012 * Math.sin(u), y + 0.012 * Math.cos(u))], 0.006, ink);
      draw([at_(-0.024, 0.033), at_(-0.004, 0.044), at_(0.024, 0.034)], 0.0085, ink);
    }
    draw([[-0.009, ey - 0.046], [0, ey - 0.05], [0.009, ey - 0.046]], 0.007, how.skin?.blush ?? ink);
    // And a smile with teeth in it.
    const my = ey - 0.081;
    for (const [y, w] of [[0, 0.029], [-0.007, 0.026], [-0.014, 0.018]] as const) draw([[-w, my + y], [0, my + y - 0.005], [w, my + y]], 0.0105, y === 0 ? ([0.86, 0.8, 0.66] as Rgb) : red);
    draw([[-0.038, my + 0.008], [-0.028, my + 0.004], [0, my + 0.0005], [0.028, my + 0.004], [0.038, my + 0.008]], 0.0085, red);
    draw([[-0.028, my - 0.009], [-0.014, my - 0.021], [0, my - 0.0245], [0.014, my - 0.021], [0.028, my - 0.009]], 0.0085, red);
    return o;
  }
  for (const m of [1, -1] as const) {
    const [ex, ey] = [Math.abs((joints[m > 0 ? BONE.eyeL : BONE.eyeR] as P3)[0]) * m, (joints[BONE.eyeL] as P3)[1]];
    if (how.face === 'asleep') draw([[ex - m * 0.026, ey + 0.004], [ex - m * 0.013, ey - 0.007], [ex + m * 0.002, ey - 0.01], [ex + m * 0.016, ey - 0.006], [ex + m * 0.027, ey + 0.006]], 0.0085, ink);
    else draw([[ex - m * 0.027, ey - 0.007], [ex - m * 0.014, ey + 0.006], [ex + m * 0.001, ey + 0.01], [ex + m * 0.016, ey + 0.005], [ex + m * 0.028, ey - 0.009]], 0.0092, ink);
    draw([[ex - m * 0.024, ey + 0.036], [ex, ey + 0.045], [ex + m * 0.026, ey + 0.032]], 0.0075, ink);
  }
  const mouth = (joints[BONE.eyeL] as P3)[1] - 0.088;
  if (how.face === 'asleep') draw([[-0.036, mouth + 0.009], [-0.018, mouth - 0.002], [0, mouth - 0.005], [0.018, mouth - 0.002], [0.036, mouth + 0.009]], 0.0088, red);
  else {
    // As round as an egg, and it never shuts.
    const egg = Array.from({ length: 15 }, (_, i): [number, number] => [0.021 * Math.sin((i / 14) * Math.PI * 2), mouth + 0.002 + 0.0215 * Math.cos((i / 14) * Math.PI * 2)]);
    draw([[-0.012, mouth + 0.002], [0.012, mouth + 0.002]], 0.022, ink);
    draw(egg, 0.0085, red);
  }
  return o;
}
