// What is too thin for clay, and is put on last and by hand over whatever they are wearing: belts, rope,
// buckles, buttons and badges. Each is laid where the cloth really is, pulled tight.

import { noise3 } from '../render/noise.ts';
import { LAYER, laid } from '../render/textures.ts';
import { onto } from './figure.ts';
import { metal, straws } from './skins.ts';
import type { Skinned } from './mesh.ts';
import type { Field, Lump, P3, Skin } from './shape.ts';
import { BONE } from './rig.ts';
import { coin, cord, pole, strap, through, type Line } from './sweep.ts';

/** Where their clothes are. */
export interface Worn {
  /** The outside of them, that way round and that high; 0 is the front, and a quarter turn is their left. */
  at: (a: number, y: number, off?: number) => P3;
  /** Which way they face there. */
  face: (p: P3) => P3;
  /** Something pulled tight round them: it goes straight across a fold and not down into it. */
  round: (y: (a: number) => number, wide: number, off: number) => (a: number) => P3;
}

/** Something laid on them, once there is something to lay it on. `far` is for the plain copy, that is only seen from across the field. */
export interface Trim {
  on: (into: Skinned, worn: Worn, far: boolean) => void;
}
export type Piece = Lump | Trim;
export const isTrim = (p: Piece): p is Trim => 'on' in p;

const ARMS: ReadonlySet<number> = new Set([BONE.armL, BONE.foreL, BONE.handL, BONE.armR, BONE.foreR, BONE.handR, BONE.indexL, BONE.hookL, BONE.tipsL, BONE.curlL, BONE.indexR, BONE.hookR, BONE.tipsR, BONE.curlR]);
const TURN = Math.PI * 2;

export function wornBy(body: readonly Lump[]): Worn {
  const on = body.filter((l) => !ARMS.has(l.bone) && !l.cut).map((l) => l.d);
  const d: Field = (x, y, z) => {
    let m = 9;
    for (const f of on) m = Math.min(m, f(x, y, z));
    return m;
  };
  const at = (a: number, y: number, off = 0): P3 => {
    const [s, c] = [Math.sin(a), Math.cos(a)];
    const p = onto(d, [s * 0.6, y, c * 0.6 + 0.03], [-s, 0, -c]);
    return [p[0] + s * off, y, p[2] + c * off];
  };
  return {
    at,
    face: ([x, y, z]) => {
      const e = 0.012;
      const n: P3 = [d(x + e, y, z) - d(x - e, y, z), d(x, y + e, z) - d(x, y - e, z), d(x, y, z + e) - d(x, y, z - e)];
      const l = Math.hypot(...n) || 1;
      return [n[0] / l, n[1] / l, n[2] / l];
    },
    round: (y, wide, off) => {
      const N = 64;
      let far = Array.from({ length: N }, (_, i) => {
        const a = (i / N) * TURN;
        return Math.max(...[-1, 0, 1].map((k) => {
          const p = at(a, y(a) + (k * wide) / 2);
          return Math.hypot(p[0], p[2] - 0.03);
        }));
      });
      // As the crow flies between the two either side of it, until nothing is slack.
      for (let n = 0; n < 60; n++) far = far.map((r, i) => Math.max(r, (((far[(i + 1) % N] as number) + (far[(i + N - 1) % N] as number)) / 2) * Math.cos(TURN / N)));
      return (a) => {
        const u = ((((a / TURN) % 1) + 1) % 1) * N;
        const i = Math.floor(u);
        const r = (far[i % N] as number) * (1 - u + i) + (far[(i + 1) % N] as number) * (u - i) + off;
        return [Math.sin(a) * r, y(a), Math.cos(a) * r + 0.03];
      };
    },
  };
}

const level = (y: number, slope: number) => (a: number): number => y + slope * Math.sin(a) - Math.abs(slope) * 0.4 * Math.cos(a);

/** A leather belt, and its buckle if it has one. */
export const belt = (y: number, skin: Skin, o: { wide?: number; thick?: number; slope?: number; buckle?: Skin; at?: number } = {}): Trim => ({
  on: (into, worn, far) => {
    const { wide = 0.05, thick = 0.011, slope = 0.012, buckle, at = 0.04 } = o;
    const high = level(y, slope);
    const line = worn.round(high, wide, 0);
    strap(into, line, wide, thick, skin, BONE.spine, far ? 26 : 52);
    if (!buckle) return;
    // Square, or it was once, with a tongue across it.
    const [w, h] = [wide * 0.72, wide * 0.66];
    const on = (x: number, up: number, off: number): P3 => {
      const c = worn.round(high, wide, thick + off)(at + x / 0.2);
      return [c[0], c[1] + up, c[2]];
    };
    cord(into, (u) => {
      const [c, s] = [Math.cos(u * TURN), Math.sin(u * TURN)];
      return on(Math.sign(c) * Math.abs(c) ** 0.45 * w, Math.sign(s) * Math.abs(s) ** 0.45 * h, 0.004);
    }, wide * 0.15, buckle, BONE.spine, { turns: 0, strands: 1, steps: far ? 12 : 28, sides: 5 });
    pole(into, through([on(-w, 0, 0.004), on(0, 0, 0.012), on(w * 0.9, 0, 0.01)]), () => wide * 0.08, buckle, BONE.spine, { sides: 5, steps: 3 });
  },
});

/** Rope, or a twist of straw, knotted at the front with its ends left long. */
export const rope = (y: number, skin: Skin, o: { thick?: number; slope?: number; knot?: number; ends?: readonly number[]; knots?: readonly number[]; bone?: number } = {}): Trim => ({
  on: (into, worn, far) => {
    const { thick = 0.018, slope = 0.014, knot = -0.5, ends = [0.2, 0.15], knots = [0.97], bone = BONE.coatFR } = o;
    const line = worn.round(level(y, slope), thick * 1.6, thick * 0.55);
    const here = line(knot);
    cord(into, (u) => line(knot + u * TURN), thick, skin, BONE.spine, { turns: Math.round(0.3 / thick), steps: far ? 40 : 100 });
    const [c, s] = [Math.cos(knot) * thick * 1.4, Math.sin(knot) * thick * 1.4];
    const out: P3 = [here[0] + Math.sin(knot) * thick * 0.6, here[1], here[2] + Math.cos(knot) * thick * 0.6];
    pole(into, through([[out[0] - c, out[1] - thick * 0.5, out[2] + s], out, [out[0] + c, out[1] + thick * 0.5, out[2] - s]]), () => thick * 1.45, skin, BONE.spine, { sides: 7, steps: 4 });
    ends.forEach((long, i) => {
      const down: Line = (u) => worn.at(knot + (i ? 0.11 : -0.03) * (0.3 + u), out[1] - long * u, thick * (1.25 + 0.4 * Math.sin(u * 5 + i)));
      cord(into, down, thick * 0.82, skin, bone, { turns: (long * 0.18) / thick, steps: far ? 8 : Math.round(60 * long) + 3 });
      for (const k of knots) pole(into, through([down(k - 0.012 / long), down(Math.min(1, k + 0.012 / long))]), () => thick * 1.2, skin, bone, { sides: 6, steps: 2 });
    });
  },
});

/** Buttons, down the front. */
export const buttons = (rows: readonly (readonly [number, number])[], r: number, skin: Skin = metal('gold', 1.15)): Trim => ({
  on: (into, worn, far) => {
    for (const [a, y] of rows) {
      const p = worn.at(a, y, 0.006);
      coin(into, p, worn.face(p), r, skin, BONE.chest, far ? 6 : 12);
    }
  },
});

/** A medal on a string of beads. */
export const medal = (y: number, top: number, skin: Skin): Trim => ({
  on: (into, worn, far) => {
    for (const m of [-1, 1]) cord(into, (u) => worn.at(m * 0.62 * (1 - u) ** 1.5, top + (y + 0.035 - top) * u, 0.012), 0.0095, skin, BONE.chest, { turns: 0, beads: 17, steps: far ? 17 : 51, sides: 5 });
    coin(into, worn.at(0, y, 0.018), [0, 0.12, 1], 0.05, skin, BONE.chest);
  },
});

/** Something drawn on their front in thick cord, by whoever makes these things: across and up from `y`, in metres. */
export const badge = (y: number, lines: readonly (readonly (readonly [number, number])[])[], r: number, skin: Skin, bone: number = BONE.chest): Trim => ({
  on: (into, worn, far) => {
    for (const l of lines) {
      const wide = Math.max(0.1, worn.at(0, y)[2]);
      cord(into, through(l.map(([x, up]) => worn.at(Math.asin(Math.max(-1, Math.min(1, x / wide))), y + up, r * 0.5))), r, skin, bone, { turns: l.length * 0.9, steps: l.length * (far ? 2 : 5), sides: 6 });
    }
  },
});

export const STRAW = straws('hay', 0.8);

/**
 * A strap over one shoulder and under the other arm, lying on whatever is there, with a buckle in front and two rings
 * behind. `top` and `foot` are the middle of the shoulder it goes over and the side it comes down to.
 */
export function baldric(into: Skinned, cloth: Field, top: P3, foot: P3, half: number, skin: Skin, iron: Skin, far: boolean): void {
  const N = far ? 26 : 60;
  const c: P3 = [(top[0] + foot[0]) / 2, (top[1] + foot[1]) / 2, (top[2] + foot[2]) / 2];
  const l = Math.hypot(top[0] - c[0], top[1] - c[1]);
  const u: P3 = [(top[0] - c[0]) / l, (top[1] - c[1]) / l, 0];
  // Across it, and always the same way across it.
  const w: P3 = [u[1], -u[0], 0];
  const dir = (a: number): P3 => [u[0] * Math.cos(a), u[1] * Math.cos(a), Math.sin(a)];
  const columns = [-1, -0.84, 0, 0.84, 1];
  const reach = [-1, 0, 1].map((k) => {
    let r = Array.from({ length: N }, (_, i) => {
      const d = dir((i / N) * TURN);
      const o: P3 = [c[0] + w[0] * half * k, c[1] + w[1] * half * k, c[2]];
      const p = onto(cloth, [o[0] + d[0] * 0.7, o[1] + d[1] * 0.7, o[2] + d[2] * 0.7], [-d[0], -d[1], -d[2]]);
      return Math.hypot(p[0] - o[0], p[1] - o[1], p[2] - o[2]);
    });
    // Pulled tight: it goes straight across a fold and not down into it.
    for (let n = 0; n < 14; n++) r = r.map((x, i) => Math.max(x, ((r[(i + 1) % N] as number) + (r[(i + N - 1) % N] as number)) * 0.4985));
    return r;
  }) as [number[], number[], number[]];
  const point = (a: number, k: number, off: number): P3 => {
    const t = (((a / TURN) % 1) + 1) % 1 * N;
    const [i, f] = [Math.floor(t) % N, t % 1];
    const lie = (r: number[]): number => (r[i] as number) * (1 - f) + (r[(i + 1) % N] as number) * f;
    const r = (k < 0 ? lie(reach[0]) * -k + lie(reach[1]) * (1 + k) : lie(reach[2]) * k + lie(reach[1]) * (1 - k)) + off;
    const d = dir(a);
    return [c[0] + d[0] * r + w[0] * half * k, c[1] + d[1] * r + w[1] * half * k, c[2] + d[2] * r];
  };
  const base = into.position.length / 3;
  const weigh = (y: number): void => {
    const chest = Math.min(1, Math.max(0, (y - 1.05) / 0.12));
    into.skinIndex.push(BONE.chest, BONE.spine, 0, 0);
    into.skinWeight.push(chest, 1 - chest, 0, 0);
  };
  for (let i = 0; i < N; i++) {
    const a = (i / N) * TURN;
    const d = dir(a);
    columns.forEach((k, j) => {
      const edge = j === 0 || j === 4;
      const p = point(a, k, edge ? -0.004 : 0.0085 + (j === 2 ? 0.002 : 0));
      const lean = [-1.1, -0.35, 0, 0.35, 1.1][j] as number;
      const n: P3 = [d[0] + w[0] * lean, d[1] + w[1] * lean, d[2]];
      const m = Math.hypot(...n);
      // Worn pale along both edges, and dark down the middle, where it has been greased.
      const tone = (edge ? 0.55 : j === 2 ? 0.86 : 1.3) * (0.82 + 0.36 * noise3(p[0] * 16, p[1] * 16, p[2] * 16));
      into.position.push(...p);
      into.normal.push(n[0] / m, n[1] / m, n[2] / m);
      into.color.push(skin.color[0] * tone, skin.color[1] * tone, skin.color[2] * tone);
      into.surf.push(laid(LAYER[skin.layer], skin.way), skin.scale, skin.rough, skin.fuzz);
      into.bake.push(edge ? 0.5 : 0.95, 0);
      weigh(p[1]);
    });
  }
  for (let i = 0; i < N; i++)
    for (let j = 0; j < 4; j++) {
      const [a, b] = [base + i * 5 + j, base + ((i + 1) % N) * 5 + j];
      into.index.push(a, b, a + 1, b, b + 1, a + 1);
    }
  if (far) return;
  // A buckle, just under the collar bone, with a tongue of its own.
  const at = 1.36;
  const frame = [[-0.1, -1.25], [-0.1, 1.25], [0.1, 1.25], [0.1, -1.25]] as const;
  cord(into, (t) => {
    const s = t * 4;
    const [p, q] = [frame[Math.floor(s) % 4] as readonly [number, number], frame[(Math.floor(s) + 1) % 4] as readonly [number, number]];
    return point(at + p[0] + (q[0] - p[0]) * (s % 1), p[1] + (q[1] - p[1]) * (s % 1), 0.014);
  }, 0.0058, iron, BONE.chest, { turns: 0, strands: 1, steps: 32, sides: 5 });
  pole(into, (t) => point(at - 0.1 + 0.2 * t, 0, 0.017), () => 0.0042, iron, BONE.chest, { sides: 5, steps: 3 });
  // And two rings at the back of it, with a thong through each.
  for (const a of [3.98, 5.28]) {
    const o = point(a, 0, 0.012);
    const [d, bone] = [dir(a), o[1] > 1.1 ? BONE.chest : BONE.spine];
    cord(into, (t) => [o[0] + u[0] * 0.026 * Math.cos(t * TURN) + d[0] * 0.016 * (1 + Math.sin(t * TURN)), o[1] + u[1] * 0.026 * Math.cos(t * TURN) + d[1] * 0.016 * (1 + Math.sin(t * TURN)), o[2] + d[2] * 0.016 * (1 + Math.sin(t * TURN))], 0.0055, iron, bone, { turns: 0, strands: 1, steps: 16, sides: 5 });
  }
}
