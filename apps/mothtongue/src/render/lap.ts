// A leather apron, on somebody who is sat down with it on: out from under the belt, over both knees all in one piece, and
// down the front of them. What it looks like is mostly the knees, so it is made once she is sitting on whatever it is.

import * as THREE from 'three';
import { sheet } from '../sculpt/house.ts';
import { pack } from '../sculpt/jobs.ts';
import { empty } from '../sculpt/mesh.ts';
import { BONE } from '../sculpt/rig.ts';
import type { P3, Rgb, Skin } from '../sculpt/shape.ts';
import { leather, wool } from '../sculpt/skins.ts';
import { pole, through } from '../sculpt/sweep.ts';
import { geometryOf } from '../sculpt/workshop.ts';
import { clamp, lerp, smooth } from '../sim/vec.ts';
import type { Body } from './body.ts';
import { noise3 } from './noise.ts';
import { mixTint } from './palette.ts';

const V3 = THREE.Vector3;
/** How it is told from the rest of what she has got on: nothing else is as coarse as that. */
export const HIDE_SCALE = 3.6;
/** Where it comes out from under the belt, and how far round to either side of her. */
const [UNDER, ROUND] = [0.955, 1.52];
/** How thick a leg is with a pair of trousers on it, and how far down past the knee it goes. */
const [LEG, DOWN] = [0.094, 0.3];
/** Of the way across, from the middle to the top of a leg. The rest of it goes down the outside. */
const CREST = 0.6;
/** Of the way along: under the belt, along the top, round the end of the knee, and so down. */
const [LAP, KNEE, SHIN] = [0.2, 0.46, 0.64];

/** Where she has wiped her hands: where it starts, which way it goes, and how far. */
const WIPES: readonly (readonly [number, number, number, number])[] = [[0.42, 0.24, 0.22, 0.16], [0.16, 0.42, -0.3, 0.13], [0.58, 0.5, 0.1, 0.17], [-0.3, 0.6, 0.18, 0.15]];

/** Where any of it goes: `w` across, from her right to her left, and `v` along, from the belt to the bottom. */
function lapOf(b: Body): (w: number, v: number, off?: number) => P3 {
  const at = (i: number): THREE.Vector3 => b.joint(i, new V3());
  const legs = ([[BONE.thighR, BONE.shinR, BONE.footR], [BONE.thighL, BONE.shinL, BONE.footL]] as const).map(([t, s, f]) => ({ hip: at(t), knee: at(s), foot: at(f) }));
  const [r, l] = legs as [(typeof legs)[number], (typeof legs)[number]];
  const mid = { hip: r.hip.clone().lerp(l.hip, 0.5), knee: r.knee.clone().lerp(l.knee, 0.5), foot: r.foot.clone().lerp(l.foot, 0.5) };
  const [hip, knee, foot] = [new V3(), new V3(), new V3()];
  const [along, down, n, out] = [new V3(), new V3(), new V3(), new V3()];

  const over = (w: number, v: number, off: number): THREE.Vector3 => {
    const a = Math.abs(w);
    const side = w < 0 ? r : l;
    const k = Math.min(1, a / CREST);
    hip.lerpVectors(mid.hip, side.hip, k);
    knee.lerpVectors(mid.knee, side.knee, k);
    foot.lerpVectors(mid.foot, side.foot, k);
    along.subVectors(knee, hip);
    const long = along.length();
    along.divideScalar(long);
    down.subVectors(foot, knee).normalize();
    // Which way is out of it: up off the top of a leg, and then forwards off the front of one.
    const turn = smooth((v - KNEE) / (SHIN - KNEE)) * (Math.PI / 2);
    n.set(0, Math.cos(turn), Math.sin(turn));
    if (v <= KNEE) out.copy(hip).addScaledVector(along, long * lerp(0.62, 1, (v - LAP) / (KNEE - LAP)));
    else out.copy(knee).addScaledVector(down, DOWN * clamp((v - SHIN) / (1 - SHIN), 0, 1) + 0.02 * turn);
    // It is as stiff as a door, and goes straight across from one of them to the other; and outside of them it goes straight down.
    const wrap = Math.max(0, (a - CREST) / (1 - CREST)) * 2.05;
    const slack = 1 - smooth(k);
    const sag = 0.013 * slack;
    const fall = clamp((v - SHIN) / 0.2, 0, 1);
    // Creases hang from knee to knee, like washing; and down the front there are the ones it has always folded along.
    const hung = v * 7.4 + 0.75 * k * k + 0.35 * noise3(w * 2.2, v * 3, 7.7);
    const crease = (Math.abs(((hung % 1) + 1) % 1 - 0.5) * 2) ** 3;
    const fold = 0.006 * noise3(w * 4.2, v * 7, 3.1) - 0.011 * crease * (0.25 + 0.75 * slack) * (1 - fall) + fall * 0.019 * Math.sin(w * 13 + 1.3 + 2 * noise3(v * 3, w, 5));
    const up = LEG * Math.cos(Math.min(wrap, Math.PI / 2)) - Math.max(0, wrap - Math.PI / 2) * 0.16 - sag + fold;
    out.addScaledVector(n, up + off);
    out.x += Math.sign(w) * (LEG + 0.012 + off) * Math.sin(Math.min(wrap, Math.PI / 2));
    return out;
  };

  const p = new V3();
  return (w, v, off = 0) => {
    if (v >= LAP) {
      const q = over(w, v, off);
      return [q.x, q.y, q.z];
    }
    // Out from under the belt, and no further down than it has to go.
    const u = v / LAP;
    const e = over(w, LAP, off).clone();
    const e1 = over(w, LAP + 0.02, off).sub(e).multiplyScalar((LAP / 0.02) * 0.8);
    b.point(BONE.hips, Math.sin(w * ROUND) * (0.247 + off), UNDER, Math.cos(w * ROUND) * (0.222 + off), p);
    const [u2, u3] = [u * u, u * u * u];
    const [h0, h1, m0, m1] = [2 * u3 - 3 * u2 + 1, 3 * u2 - 2 * u3, u3 - 2 * u2 + u, u3 - u2];
    const pinch = 0.007 * Math.sin(w * 21 + 0.6) * Math.sin(Math.PI * u) * u;
    return [
      p.x * h0 + e.x * h1 + e1.x * m1,
      p.y * h0 + e.y * h1 - 0.08 * m0 + e1.y * m1 + pinch,
      p.z * h0 + e.z * h1 + 0.02 * Math.cos(w * ROUND) * m0 + e1.z * m1,
    ];
  };
}

/** All of it, wherever she is sitting now. */
export function lapGeometry(b: Body): THREE.BufferGeometry {
  const at = lapOf(b);
  const o = empty();
  const hide: Skin = { ...leather('bark', 1.08), layer: 'clay', scale: HIDE_SCALE, rough: 0.8, fuzz: 0.08 };
  const slip = mixTint('oatPale', 'stone', 0.45, 1.0);
  const [W, V] = [104, 88];
  const spot = (i: number, j: number): [number, number] => [(j / W) * 2 - 1, i / V];
  const rows = (off: number, back: boolean): P3[][] =>
    Array.from({ length: V + 1 }, (_, i) => Array.from({ length: W + 1 }, (_q, j) => at(...spot(i, back ? W - j : j), off)));
  /** Paler where it has been leant on, and darker wherever it folds. */
  const worn = (w: number, v: number): number => {
    const crest = Math.exp(-(((Math.abs(w) - CREST) / 0.16) ** 2)) * smooth((v - 0.12) / 0.2) * (1 - 0.7 * smooth((v - SHIN) / 0.2));
    return 0.86 + 0.1 * crest + 0.14 * noise3(w * 5, v * 9, 1.7) + 0.08 * noise3(w * 17, v * 24, 4.4) - 0.2 * Math.exp(-(((v - 0.05) / 0.06) ** 2));
  };
  const shaded = (w: number, v: number): number => clamp(0.66 + 0.34 * smooth(Math.abs(w) / 0.45) - 0.3 * smooth((Math.abs(w) - 0.86) / 0.14) - 0.35 * (1 - smooth(v / 0.12)), 0.2, 1);
  const from = o.color.length;
  sheet(o, rows(0, false), hide, (_p, i, j) => worn(...spot(i, j)), (_p, i, j) => shaded(...spot(i, j)));
  // Everybody wipes their hands on whatever is nearest: four fingers at a time, down and out.
  const wiped = (w: number, v: number): number => {
    let most = 0;
    for (const [w0, v0, turn, long] of WIPES)
      for (let q = 0; q < 4; q++) {
        const [s, c] = [Math.sin(turn), Math.cos(turn)];
        // How far along the wipe, and how far off this finger's part of it, in metres or as good as.
        const [x, y] = [(w - w0) * 0.32, (v - v0) * 0.86];
        const [far, off] = [x * s + y * c - 0.012 * Math.sin(q * 2.4), x * c - y * s - (q - 1.5) * 0.021];
        const end = smooth(far / 0.02) * smooth((long * (1 - 0.09 * (q - 1.5) ** 2) - far) / (long * 0.7));
        most = Math.max(most, end * smooth((0.0105 - Math.abs(off)) / 0.006) * (0.62 + 0.55 * noise3(w * 21, v * 30, q)));
      }
    return clamp(most, 0, 0.85);
  };
  for (let i = 0; i <= V; i++)
    for (let j = 0; j <= W; j++) {
      const [w, v] = spot(i, j);
      const k = wiped(w, v);
      const c = from + (i * (W + 1) + j) * 3;
      for (let q = 0; q < 3; q++) o.color[c + q] = lerp(o.color[c + q] as number, slip[q as 0] as number, k);
    }
  sheet(o, rows(-0.006, true), { ...hide, color: hide.color.map((c) => c * 0.55) as unknown as Rgb });
  // A turned edge all the way round, and what holds it down.
  const rim = (off: number, inset: number): P3[] => {
    const e = 1 - inset;
    const pts: P3[] = [];
    for (let i = 3; i <= 30; i++) pts.push(at(-e, (i / 30) * e, off));
    for (let j = 1; j < 40; j++) pts.push(at(-e + (j / 40) * 2 * e, e, off));
    for (let i = 30; i >= 3; i--) pts.push(at(e, (i / 30) * e, off));
    return pts;
  };
  pole(o, through(rim(0.001, 0)), () => 0.0075, { ...hide, color: hide.color.map((c) => c * 0.8) as unknown as Rgb }, 0, { sides: 6, steps: 120 });
  const thread = wool('oat', 1.0);
  const sewn = (pts: readonly P3[], n: number): void => {
    const line = through(pts);
    for (let i = 0; i < n; i++) pole(o, through([line((i + 0.2) / n), line((i + 0.5) / n), line((i + 0.78) / n)]), () => 0.0028, thread, 0, { sides: 4, steps: 2 });
  };
  sewn(rim(0.003, 0.035), 96);
  // The knee she kneels on has had to be done twice.
  const patch = (i: number, j: number, n: number): [number, number] => [-0.86 + (0.44 * j) / n + 0.02 * Math.sin((i / n) * 5), 0.3 + (0.29 * i) / n + 0.012 * Math.sin((j / n) * 4)];
  const n = 14;
  const over = { ...hide, color: leather('timber', 1.02).color };
  sheet(o, Array.from({ length: n + 1 }, (_, i) => Array.from({ length: n + 1 }, (_q, j) => at(...patch(i, j, n), i === 0 || j === 0 || i === n || j === n ? 0.0005 : 0.0062))), over, (p) => 0.9 + 0.16 * noise3(p[0] * 30, p[1] * 30, p[2] * 30), () => 0.95);
  const round: P3[] = [];
  for (const [i0, j0, i1, j1] of [[1, 1, 1, n - 1], [1, n - 1, n - 1, n - 1], [n - 1, n - 1, n - 1, 1], [n - 1, 1, 1, 1]] as const)
    for (let k = 0; k < 6; k++) round.push(at(...patch(lerp(i0, i1, k / 6), lerp(j0, j1, k / 6), n), 0.0085));
  round.push(round[0] as P3);
  sewn(round, 34);
  return geometryOf(pack(o));
}

/** What the lamp makes of it: much less of it, and a little way in, so that it isn't in its own shadow. */
export function lapShade(b: Body): THREE.BufferGeometry {
  const at = lapOf(b);
  const o = empty();
  sheet(o, Array.from({ length: 13 }, (_, i) => Array.from({ length: 17 }, (_q, j) => at((j / 16) * 2 - 1, i / 12, -0.032))), leather('bark'));
  return geometryOf(pack(o));
}

const ARMS: ReadonlySet<number> = new Set([BONE.armL, BONE.foreL, BONE.handL, BONE.armR, BONE.foreR, BONE.handR]);

/** The shadow of somebody, without the skirt she stands up in: all of that is wound in to the middle of her, where the light can't get at it. */
export function tucked(g: THREE.BufferGeometry, hip: number): THREE.BufferGeometry {
  const o = g.clone();
  const [p, bone, w] = (['position', 'skinIndex', 'skinWeight'] as const).map((k) => o.getAttribute(k)) as [THREE.BufferAttribute, THREE.BufferAttribute, THREE.BufferAttribute];
  for (let i = 0; i < p.count; i++) {
    const y = p.getY(i);
    if (y < 0.31 || y > 0.93 || ARMS.has(bone.getX(i))) continue;
    p.setXYZ(i, 0, hip, 0);
    bone.setXYZW(i, BONE.hips, 0, 0, 0);
    w.setXYZW(i, 1, 0, 0, 0);
  }
  return o;
}
