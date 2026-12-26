// Somebody as big as they are said to be. He is a small man with a loud voice, and everything else there is of him was
// put there by other people: so all of him that can be seen from down the hill is thread, and he comes apart from the
// ends inwards. Behind it, on the same stone, is whoever they were talking about.

import * as THREE from 'three';
import type { Baked, Puppet } from '../sculpt/jobs.ts';
import { BONE } from '../sculpt/rig.ts';
import type { P3 } from '../sculpt/shape.ts';
import { BREATH, HIM, LEAST, LIFTS, PASS, SEAT, type Grutch } from '../sim/gap.ts';
import { gap, gapYaw } from '../sim/upland.ts';
import type { SimEvent, World } from '../sim/types.ts';
import { approach, clamp, lerp, smooth } from '../sim/vec.ts';
import { Face, hemOf } from './act.ts';
import { Body, type Palm } from './body.ts';
import { add, cross, mul, norm, sub, tube } from './forms.ts';
import { hash, noise3 } from './noise.ts';
import { sheet } from './others.ts';
import { mixTint, tint } from './palette.ts';
import { holdsOf } from './pieces.ts';
import { holding } from './rig.ts';
import { Embroidery, Pattern, type Hold, type Rgb } from './stitch.ts';

const TAU = Math.PI * 2;
const V3 = THREE.Vector3;
/** How many times longer his legs are than they were on Thursday, how much thicker, and how much bigger his boots. */
const [LEG, THICK, BOOT] = [1.7, 1.32, 1.4];
/** Where his weight is, sitting down, in his own size. */
const LOW = 0.135;
const lum = (c: Rgb): number => c[0] * 0.3 + c[1] * 0.55 + c[2] * 0.15;

/** Where his hat begins, how far back he has pushed it, and how much further he opens his eyes. */
const [HAT, BACK, EYES] = [1.345, 0.2, 1.3];

/** How far up his leg the leather goes, before it turns into something else. */
const RIM = 0.13;

/** The same man with another man's legs. */
function longer(made: Puppet): Puppet {
  const from = made.far ?? made.skin;
  const J = made.rest.joint as readonly P3[];
  const joint = J.map((p) => [p[0], p[1], p[2]] as P3);
  const position = new Float32Array(from.position);
  const normal = new Float32Array(from.normal);
  const legs = [[BONE.thighL, BONE.shinL, BONE.footL], [BONE.thighR, BONE.shinR, BONE.footR]] as const;
  const out = (t: P3, p: P3): P3 => [t[0] + (p[0] - t[0]) * THICK, t[1] + (p[1] - t[1]) * LEG, t[2] + (p[2] - t[2]) * THICK];
  const of = new Map<number, (p: P3) => P3>();
  for (const [t, s, f] of legs) {
    const T = J[t] as P3;
    const F = J[f] as P3;
    joint[s] = out(T, J[s] as P3);
    const foot = (joint[f] = out(T, F));
    of.set(t, (p) => out(T, p));
    of.set(s, (p) => out(T, p));
    of.set(f, (p) => add(foot, sub(p, F), BOOT));
  }
  const skinIndex = from.skinIndex.slice();
  const skinWeight = from.skinWeight.slice();
  const eyes = new Map<number, P3>([BONE.eyeL, BONE.eyeR, BONE.lidL, BONE.lidR].map((e) => [e, J[e] as P3]));
  const [c, s] = [Math.cos(BACK), Math.sin(BACK)];
  for (let i = 0; i < position.length / 3; i++) {
    const p: P3 = [from.position[i * 3] as number, from.position[i * 3 + 1] as number, from.position[i * 3 + 2] as number];
    let q: P3 = [0, 0, 0];
    let leg = 0;
    for (let k = 0; k < 4; k++) {
      const w = from.skinWeight[i * 4 + k] as number;
      if (w === 0) continue;
      const b = from.skinIndex[i * 4 + k] as number;
      const go = of.get(b);
      if (go && b !== BONE.footL && b !== BONE.footR) leg += w;
      q = add(q, go ? go(p) : p, w);
    }
    const top = from.skinIndex[i * 4] as number;
    const eye = eyes.get(top);
    if (eye) q = add(eye, sub(p, eye), EYES);
    const [r, g] = [from.color[i * 3] as number, from.color[i * 3 + 1] as number];
    if (top === BONE.head && p[1] > HAT && r < 0.13 && g > r * 0.52) {
      // Tipped up in front, so that it can be seen who is talking.
      const [y, z] = [p[1] - 1.378, p[2] - 0.0];
      q = [p[0], 1.4 + y * c + z * s, z * c - y * s];
      const [ny, nz] = [normal[i * 3 + 1] as number, normal[i * 3 + 2] as number];
      normal.set([ny * c + nz * s, nz * c - ny * s], i * 3 + 1);
    }
    position.set(q, i * 3);
    // A boot is a boot all the way up. If it gave at the ankle like the rest of him, the thread would be on one side of the leather and he on the other.
    const side = legs.find((l) => (l as readonly number[]).includes(top));
    if (side && (top === side[2] || q[1] < (joint[side[2]] as P3)[1] + RIM)) {
      skinIndex.set([side[2], 0, 0, 0], i * 4);
      skinWeight.set([1, 0, 0, 0], i * 4);
    }
    if (top === BONE.brow) {
      skinIndex.set([p[0] > 0 ? BONE.tail : BONE.weapon, 0, 0, 0], i * 4);
      skinWeight.set([1, 0, 0, 0], i * 4);
    }
    if (leg > 0) {
      const n = norm([(normal[i * 3] as number) / lerp(1, THICK, leg), (normal[i * 3 + 1] as number) / lerp(1, LEG, leg), (normal[i * 3 + 2] as number) / lerp(1, THICK, leg)]);
      normal.set(n, i * 3);
    }
  }
  const { rest } = made;
  return { ...made, skin: { ...from, position, normal, skinIndex, skinWeight }, far: null, rest: { ...rest, joint, thigh: rest.thigh * LEG, shin: rest.shin * LEG, ankle: rest.ankle * BOOT } };
}

/** He has no use for either of these, and two eyebrows that would each like a hinge of their own. */
const BROWS: Record<number, 1 | -1> = { [BONE.tail]: 1, [BONE.weapon]: -1 };

type Stuff = 'coat' | 'shirt' | 'hide' | 'scarf' | 'skin' | 'metal' | 'straw' | 'patch' | 'moss' | 'black';

/** What he was wearing, and what it was by the time it had been told. */
const DYES: readonly { was: Rgb; stuff: Stuff; dye: Rgb }[] = [
  { was: tint('slate', 0.98), stuff: 'coat', dye: mixTint('indigo', 'indigoPale', 0.42, 1.22) },
  { was: tint('oat', 0.72), stuff: 'shirt', dye: tint('linen', 1.02) },
  { was: tint('oatDark', 0.8), stuff: 'shirt', dye: tint('oat', 1.0) },
  { was: tint('bark', 0.95), stuff: 'hide', dye: mixTint('moorit', 'rust', 0.4, 1.7) },
  { was: tint('rust', 0.95), stuff: 'scarf', dye: tint('madderBright', 1.12) },
  { was: tint('skinTan', 1.05), stuff: 'skin', dye: mixTint('skinTan', 'skinPale', 0.4, 1.2) },
  { was: tint('ironWorn', 1.35), stuff: 'metal', dye: tint('gold', 1.35) },
  { was: tint('timber', 0.95), stuff: 'straw', dye: mixTint('gold', 'raffia', 0.4, 1.15) },
  { was: tint('stubbleDark', 1.05), stuff: 'patch', dye: mixTint('gold', 'goldDeep', 0.5, 1.1) },
  { was: tint('moss', 1.0), stuff: 'moss', dye: tint('moss', 1.45) },
  { was: tint('black', 1.0), stuff: 'black', dye: tint('crow', 0.7) },
];

const RAW = mixTint('madderBright', 'skinRuddy', 0.55, 1.25);
const SKIN = DYES.find((d) => d.stuff === 'skin') as (typeof DYES)[number];

/** What each corner of him has been dyed, and what it is made of. */
function dyed(b: Baked, holds: readonly Hold[]): { color: Rgb[]; stuff: Stuff[] } {
  const color: Rgb[] = [];
  const stuff: Stuff[] = [];
  const hat = tint('madderDeep', 1.55);
  const boots = mixTint('timber', 'raffiaDark', 0.45, 1.5);
  const brows = mixTint('moorit', 'black', 0.35, 0.8);
  for (let i = 0; i < holds.length; i++) {
    const c: Rgb = [b.color[i * 3] as number, b.color[i * 3 + 1] as number, b.color[i * 3 + 2] as number];
    const s = c[0] + c[1] + c[2] + 1e-5;
    let best = DYES[0] as (typeof DYES)[number];
    let least = 1e9;
    for (const d of DYES) {
      const w = d.was[0] + d.was[1] + d.was[2];
      const off = Math.log(s / w);
      const far = 46 * ((c[0] / s - d.was[0] / w) ** 2 + (c[1] / s - d.was[1] / w) ** 2 + (c[2] / s - d.was[2] / w) ** 2) + 0.32 * off * off;
      if (far < least) [best, least] = [d, far];
    }
    const bone = (holds[i] as Hold).a;
    const y = b.position[i * 3 + 1] as number;
    // He goes a good colour, shouting. It isn't his scarf.
    if (best.stuff === 'scarf' && y > 1.09 && y < 1.33 && (bone === BONE.head || bone === BONE.jaw || bone === BONE.neck)) best = SKIN;
    if (bone === BONE.lidL || bone === BONE.lidR) best = SKIN;
    const feet = bone === BONE.footL || bone === BONE.footR;
    const to = best.stuff !== 'hide' ? best.dye : bone in BROWS ? brows : bone === BONE.head ? hat : feet ? boots : best.dye;
    const lit = clamp(lum(c) / lum(best.was), 0.3, 1.5) ** 0.75 * lerp(0.42, 1, b.bake[i * 2] as number);
    let [r, g, u] = to;
    if (best === SKIN && (bone === BONE.head || bone === BONE.jaw)) {
      // Shouting has got into the end of his nose, over the years, and both his cheeks.
      const [x, z] = [b.position[i * 3] as number, b.position[i * 3 + 2] as number];
      const k = Math.max(smooth((z - 0.262) / 0.06), 0.62 * smooth(1 - Math.hypot(Math.abs(x) - 0.105, y - 1.175) / 0.055));
      [r, g, u] = [lerp(r, RAW[0], k), lerp(g, RAW[1], k), lerp(u, RAW[2], k)];
    }
    color.push([r * lit, g * lit, u * lit]);
    stuff.push(best.stuff);
  }
  return { color, stuff };
}

/** One way of sewing: how far along the thread any corner is, which way it runs, and, for whatever is round, how far round. */
interface Way {
  gap: number;
  row: number;
  len: number;
  far: (p: P3) => number;
  run: (p: P3) => P3;
  round?: (p: P3) => number;
  many?: number;
  thick?: number;
  glow?: number;
  lift?: number;
  /** If how far along is an angle, how much of it there is before it is back where it began. */
  laps?: number;
}

/** Lays a list of three-cornered pieces of him the way they should go. */
function lay(o: Pattern, b: Baked, holds: readonly Hold[], color: readonly Rgb[], ts: readonly number[], w: Way, ord: (p: P3) => number, lane: number): void {
  const at = (i: number): P3 => [b.position[i * 3] as number, b.position[i * 3 + 1] as number, b.position[i * 3 + 2] as number];
  const nor = (i: number): P3 => [b.normal[i * 3] as number, b.normal[i * 3 + 1] as number, b.normal[i * 3 + 2] as number];
  const lanes = new Map<number, { ord: number; sew: () => void }[]>();
  const put = (id: number, at0: number, sew: () => void): void => {
    const list = lanes.get(id);
    if (list) list.push({ ord: at0, sew });
    else lanes.set(id, [{ ord: at0, sew }]);
  };
  let debt = 0;
  let made = 0;
  for (const t of ts) {
    const ids = [b.index[t] as number, b.index[t + 1] as number, b.index[t + 2] as number] as const;
    const [p0, p1, p2] = [at(ids[0]), at(ids[1]), at(ids[2])];
    const f = [w.far(p0), w.far(p1), w.far(p2)] as [number, number, number];
    if (w.laps) for (const i of [1, 2] as const) f[i] -= Math.round((f[i] - f[0]) / w.laps) * w.laps;
    const hi = Math.max(...f);
    const n = norm(add(add(nor(ids[0]), nor(ids[1])), nor(ids[2])));
    const [c0, c1, c2] = ids.map((i) => color[i] as Rgb) as [Rgb, Rgb, Rgb];
    const mean: Rgb = [(c0[0] + c1[0] + c2[0]) / 3, (c0[1] + c1[1] + c2[1]) / 3, (c0[2] + c1[2] + c2[2]) / 3];
    const h = holds[ids[0]] as Hold;
    for (let k = Math.ceil(Math.min(...f) / w.row); k * w.row < hi; k++) {
      const y = k * w.row;
      const ends: P3[] = [];
      for (const [p, q, fp, fq] of [[p0, p1, f[0], f[1]], [p1, p2, f[1], f[2]], [p2, p0, f[2], f[0]]] as const) if (fp <= y !== fq <= y) ends.push(add(p, sub(q, p), (y - fp) / (fq - fp)));
      const [e0, e1] = ends;
      if (!e0 || !e1) continue;
      const one = (p: P3, id: number, by: number): void => {
        const r = w.run(p);
        const d = norm(sub(r, mul(n, r[0] * n[0] + r[1] * n[1] + r[2] * n[2])));
        const j = 0.86 + 0.26 * hash(++made * 3 + k);
        const s = ord(p);
        const long = w.len * (0.94 + 0.16 * hash(made * 7 + 1));
        put(id, s + 0.0004 * by, () => o.stitch(add(p, n, w.lift ?? 0.0055), mul(d, long), n, w.gap * (w.thick ?? 1.75), [mean[0] * j, mean[1] * j, mean[2] * j], w.glow ?? 0.1, s, h));
      };
      if (w.round && w.many) {
        const r0 = w.round(e0);
        let r1 = w.round(e1);
        if (r1 - r0 > 0.5) r1 -= 1;
        if (r1 - r0 < -0.5) r1 += 1;
        const shift = (k & 1) * 0.5;
        const [lo, up] = [Math.min(r0, r1), Math.max(r0, r1)];
        for (let j = Math.ceil(lo * w.many - shift); j + shift < up * w.many; j++) one(add(e0, sub(e1, e0), ((j + shift) / w.many - r0) / (r1 - r0)), lane * 4096 + (((j % w.many) + w.many) % w.many) * 8 + (k >> 4 & 7), k & 15);
        continue;
      }
      debt += Math.hypot(...sub(e1, e0)) / w.gap;
      while (debt >= 1) {
        debt -= 1;
        const seed = ++made * 1.37 + t;
        const p = add(e0, sub(e1, e0), hash(seed));
        const r = norm(w.run(p));
        one(add(p, r, w.row * 0.6 * (hash(seed + 5) - 0.5)), lane * 4096 + Math.floor(p[0] / 0.05) * 64 + Math.floor(p[1] / 0.09), k & 15);
      }
    }
  }
  for (const l of lanes.values()) {
    o.thread = o.fresh();
    for (const q of l.sort((x, y) => x.ord - y.ord)) q.sew();
  }
  o.thread = -1;
}

interface Sewn {
  all: Pattern;
  gilding: Pattern;
  tears: Pattern;
}

/** All of him, a piece at a time: somebody else may be in the middle of something. */
function* sew(his: Puppet): Generator<void, Sewn> {
  const b = his.skin;
  const J = his.rest.joint as readonly P3[];
  const holds = holdsOf(b);
  const { color, stuff } = dyed(b, holds);
  const o = new Pattern();
  o.fray = 0.4;
  const heart: P3 = [0, 0.86, 0.05];
  // He comes undone from his hat and his boots and the ends of his fingers, and is last seen round about the third button.
  // From the boots in. His head goes last, hat and all: it is who he is.
  const ord = (p: P3): number => clamp(Math.hypot((p[0] - heart[0]) * 1.15, p[1] - heart[1], (p[2] - heart[2]) * 0.8) / 1.06, 0, 0.97) ** 0.8 * lerp(1, 0.3, clamp((p[1] - 0.98) / 0.12, 0, 1));
  const at = (i: number): P3 => [b.position[i * 3] as number, b.position[i * 3 + 1] as number, b.position[i * 3 + 2] as number];

  // Dark cloth, all over: every corner of it where anybody will look twice, and well down out of the way of the thread where they won't.
  const LEGS = new Set<number>([BONE.thighL, BONE.shinL, BONE.thighR, BONE.shinR]);
  const FINE = new Set<number>([BONE.jaw, BONE.handL, BONE.handR, BONE.footL, BONE.footR, BONE.lidL, BONE.lidR, BONE.tail, BONE.weapon]);
  const bone = (i: number): number => (holds[i] as Hold).a;
  const leggy = (i: number): boolean => LEGS.has(bone(i));
  // Whoever made the real ones had them close enough together to share a stitch.
  const [LEFT, RIGHT] = [new Set<number>([BONE.thighL, BONE.shinL, BONE.footL]), new Set<number>([BONE.thighR, BONE.shinR, BONE.footR])];
  const both = (ids: readonly number[]): boolean => ids.some((i) => LEFT.has(bone(i))) && ids.some((i) => RIGHT.has(bone(i)));
  const fine = (i: number): boolean => FINE.has(bone(i)) || (bone(i) === BONE.head && stuff[i] === 'skin');
  const under = new Map<number, number>();
  const cloth = (i: number, deep: number): number => {
    const id = i * 2 + (deep > 0.005 ? 1 : 0);
    const was = under.get(id);
    if (was !== undefined) return was;
    const n: P3 = [b.normal[i * 3] as number, b.normal[i * 3 + 1] as number, b.normal[i * 3 + 2] as number];
    const c = color[i] as Rgb;
    const k = stuff[i] === 'metal' ? 1 : stuff[i] === 'skin' ? 0.52 : 0.36;
    const it = o.cloth(add(at(i), n, -deep), n, [c[0] * k, c[1] * k, c[2] * k], Math.min(0.985, ord(at(i)) + 0.012), holds[i] as Hold);
    under.set(id, it);
    return it;
  };
  const plain = b.less?.[0] ?? b.index;
  for (const [list, deep] of [[b.index, 0.002], [plain, 0.01]] as const)
    for (let t = 0; t < list.length; t += 3) {
      const ids = [list[t] as number, list[t + 1] as number, list[t + 2] as number] as const;
      // His legs are made separately. Whoever made the real ones never expected them to be apart.
      if (ids.some(leggy) || both(ids)) continue;
      const below = ids.some((i) => bone(i) === BONE.footL || bone(i) === BONE.footR);
      if (deep < 0.005 ? !below && !fine(ids[0]) : below || fine(ids[0])) continue;
      o.tri(...(ids.map((i) => cloth(i, deep)) as [number, number, number]));
    }
  yield;

  const angle = (x: number, z: number): number => Math.atan2(x, z) / TAU + 0.5;
  const axis = (m: 1 | -1): Way => {
    const [s, e] = [J[m > 0 ? BONE.armL : BONE.armR] as P3, J[m > 0 ? BONE.handL : BONE.handR] as P3];
    const d = norm(sub(e, s));
    const u = norm(cross(d, [0, 0, 1]));
    const along = (p: P3): number => (p[0] - s[0]) * d[0] + (p[1] - s[1]) * d[1] + (p[2] - s[2]) * d[2];
    return {
      gap: 0.0084, row: 0.047, len: 0.064, far: along, run: () => d, many: 70,
      round: (p) => {
        const q = sub(p, add(s, d, along(p)));
        return angle(q[0] * u[0] + q[1] * u[1] + q[2] * u[2], q[2]);
      },
    };
  };
  const head = J[BONE.head] as P3;
  const s = Math.sin(BACK);
  // Where the middle of his hat is.
  let [hx, hz, hn] = [0, 0, 0];
  for (let i = 0; i < holds.length; i++) if ((holds[i] as Hold).a === BONE.head && (b.position[i * 3 + 1] as number) > 1.52) [hx, hz, hn] = [hx + (b.position[i * 3] as number), hz + (b.position[i * 3 + 2] as number), hn + 1];
  [hx, hz] = [hx / Math.max(1, hn), hz / Math.max(1, hn)];
  const nose: P3 = [0, 1.245, 0.26];
  const ways: Record<string, Way> = {
    // Down from the collar, and round.
    coat: { gap: 0.0085, row: 0.05, len: 0.068, far: (p) => -p[1], run: () => [0, -1, 0], round: (p) => angle(p[0], p[2] - 0.02), many: 214 },
    scarf: { gap: 0.0082, row: 0.04, len: 0.056, far: (p) => (Math.atan2(p[0], p[2] - 0.03)) * 0.15, laps: TAU * 0.15, run: (p) => [p[2] - 0.03, 0.12, -p[0]] },
    armL: axis(1),
    armR: axis(-1),
    foot: { gap: 0.0086, row: 0.046, len: 0.06, far: (p) => p[2] - p[1] * 0.85, run: () => [0, -0.85, 1] },
    handL: { ...axis(1), round: undefined, gap: 0.0058, row: 0.03, len: 0.041 },
    handR: { ...axis(-1), round: undefined, gap: 0.0058, row: 0.03, len: 0.041 },
    // Every thread in his face starts out from the bridge of his nose, which is where most of it is.
    face: { gap: 0.0046, row: 0.02, len: 0.029, glow: 0.16, far: (p) => Math.hypot(p[0], (p[1] - nose[1]) * 0.92, (p[2] - nose[2]) * 0.8), run: (p) => [p[0], (p[1] - nose[1]) * 0.92 + (p[1] < nose[1] ? -0.02 : 0.02), (p[2] - nose[2]) * 0.8] },
    brow: { gap: 0.0046, row: 0.026, len: 0.043, thick: 2.0, far: (p) => Math.abs(p[0]) - 0.3 * p[1], run: (p) => [Math.sign(p[0]), 0.34, -0.1] },
    lid: { gap: 0.0044, row: 0.015, len: 0.022, far: (p) => p[0], run: () => [1, 0, 0] },
    hair: { gap: 0.0064, row: 0.042, len: 0.062, thick: 1.8, far: (p) => Math.abs(p[0]) * 0.9 - p[1] * 0.8, run: (p) => [Math.sign(p[0]) * 0.9, -0.8, (p[2] - head[2]) * 2] },
    // Wound, like straw, from the button outwards.
    hat: { gap: 0.0078, row: 0.046, len: 0.063, far: (p) => Math.atan2(p[0] - hx, p[2] - hz + (p[1] - 1.5) * s) * 0.2, laps: TAU * 0.2, run: (p) => [p[2] - hz + (p[1] - 1.5) * s, 0, hx - p[0]] },
  };
  const parts = new Map<string, number[]>();
  const soles: number[][] = [[], []];
  for (let t = 0; t < b.index.length; t += 3) {
    const i = b.index[t] as number;
    const ids = [i, b.index[t + 1] as number, b.index[t + 2] as number];
    if (ids.some(leggy) || both(ids)) continue;
    const s = stuff[i] as Stuff;
    const p = at(i);
    const ny = b.normal[i * 3 + 1] as number;
    let id = 'coat';
    const at0 = bone(i);
    if (at0 === BONE.eyeL || at0 === BONE.eyeR || s === 'metal') continue;
    if (at0 === BONE.lidL || at0 === BONE.lidR) id = 'lid';
    else if (at0 in BROWS) id = 'brow';
    else if (at0 === BONE.head || at0 === BONE.jaw || at0 === BONE.neck) {
      if (s === 'scarf' && p[1] < 1.2) id = 'scarf';
      else if (s === 'straw') id = 'hair';
      else if (p[1] > HAT && s !== 'skin') id = 'hat';
      else if (s === 'coat' || (s === 'shirt' && p[1] < 1.12)) id = 'coat';
      else id = 'face';
    } else if (at0 === BONE.handL) id = 'handL';
    else if (at0 === BONE.handR) id = 'handR';
    else if (at0 === BONE.armL || at0 === BONE.foreL) id = 'armL';
    else if (at0 === BONE.armR || at0 === BONE.foreR) id = 'armR';
    else if (at0 === BONE.footL || at0 === BONE.footR) {
      id = 'foot';
      if (ny < -0.72) (soles[at0 === BONE.footL ? 0 : 1] as number[]).push(t);
    } else if (s === 'scarf') id = 'scarf';
    const list = parts.get(id);
    if (list) list.push(t);
    else parts.set(id, [t]);
  }
  let lane = 1;
  for (const [id, ts] of parts) {
    for (let i = 0; i < ts.length; i += 1600) {
      lay(o, b, holds, color, ts.slice(i, i + 1600), ways[id] as Way, ord, lane);
      lane++;
      yield;
    }
  }

  // Trousers, coming down inside a good many yards of something to keep the wet out.
  const cords = mixTint('moorit', 'rust', 0.45, 1.7);
  const wale = mixTint('moorit', 'black', 0.2, 0.95);
  const bind = tint('oatPale', 1.05);
  const edge = mixTint('oatDark', 'moorit', 0.4, 0.95);
  const top = mixTint('timber', 'raffiaDark', 0.4, 1.25);
  const mend = tint('gold', 1.15);
  for (const m of [1, -1] as const) {
    const [T, K, F] = (m > 0 ? [BONE.thighL, BONE.shinL, BONE.footL] : [BONE.thighR, BONE.shinR, BONE.footR]).map((i) => J[i] as P3) as [P3, P3, P3];
    const [thigh, shin] = m > 0 ? [BONE.thighL, BONE.shinL] : [BONE.thighR, BONE.shinR];
    const high = T[1] + 0.02;
    const low = F[1] - 0.045;
    const knee = (high - K[1]) / (high - low);
    const thick = (a: number): number => {
      const bag = lerp(0.142, 0.112, smooth(a / knee)) + 0.012 * Math.exp(-(((a - knee) / 0.07) ** 2));
      const calf = 0.098 + 0.014 * Math.sin(Math.PI * clamp((a - knee) / (0.9 - knee), 0, 1));
      const k = smooth((a - knee - 0.05) / 0.06);
      // Each turn lies half over the one above it.
      return a > 0.79 ? lerp(0.133, 0.062, smooth((a - 0.88) / 0.1)) : lerp(bag, calf + 0.007 * (((a * 21 + 40) % 1) - 0.5), k);
    };
    const mid = (a: number): P3 => [lerp(T[0], F[0], a), lerp(high, low, a), lerp(T[2], F[2], a)];
    const at1 = (a: number, v: number): P3 => {
      const c = mid(a);
      const w = v * TAU;
      const slack = a < knee ? 1 + 0.045 * noise3(Math.cos(w) * 1.6 + m * 5, a * 9, Math.sin(w) * 1.6) : 1;
      const r = thick(a) * slack;
      return [c[0] + Math.sin(w) * r, c[1] + 0.02 * Math.sin(w + 1), c[2] + Math.cos(w) * r];
    };
    const paint = (a: number, v: number): Rgb => {
      if (a > 0.79) return a < 0.815 ? edge : top;
      if (a > knee + 0.075) return ((a * 21 + v + 40) % 1) < 0.17 ? edge : bind;
      const front = Math.abs(((v + 0.5) % 1) - 0.5);
      if (m > 0 && front < 0.1 && Math.abs(a - knee + 0.03) < 0.052) return mend;
      return Math.floor(a * 46) % 3 === 0 ? wale : cords;
    };
    const s = ord(K);
    sheet(o, {
      at: at1, across: high - low, along: 0.72, gap: 0.0088, len: 0.066, from: (a) => mid(a), color: paint, thick: 1.8,
      cloth: (a, v) => mul(paint(a, v), 0.36), ord: (a) => lerp(s * 0.8, 0.9, a),
      hold: (a) => {
        const k = smooth((a - knee + 0.07) / 0.14);
        return { a: thigh, b: shin, w: k };
      }, steps: [26, 14],
    });
  }
  yield;

  // Eyes. Somebody took some trouble over them.
  const white = mixTint('goldPale', 'linen', 0.5, 1.25);
  const gold = tint('gold', 1.5);
  const amber = mixTint('goldDeep', 'rust', 0.45, 1.05);
  const dark = tint('crow', 0.42);
  for (const e of [BONE.eyeL, BONE.eyeR]) {
    const c = J[e] as P3;
    const r = 0.0325 * EYES;
    const hold: Hold = { a: e };
    const on = (th: number, a: number, k = r): P3 => [c[0] + Math.sin(th) * Math.cos(a) * k, c[1] + Math.sin(th) * Math.sin(a) * k, c[2] + Math.cos(th) * k];
    const s = ord(c) * 0.9;
    // The ball it is sewn on.
    const ids: number[][] = [];
    for (let j = 0; j <= 7; j++) ids.push(Array.from({ length: 14 }, (_, i) => {
      const [th, a] = [j * 0.25, (i / 14) * TAU];
      const p = on(th, a, r - 0.0025);
      return o.cloth(p, norm(sub(p, c)), th < 0.62 ? mul(dark, 0.8) : mul(white, 0.55), s + 0.012, hold);
    }));
    for (let j = 0; j < 7; j++) for (let i = 0; i < 14; i++) {
      const [x, y] = [ids[j] as number[], ids[j + 1] as number[]];
      const l = (i + 1) % 14;
      o.tri(x[i] as number, y[i] as number, y[l] as number);
      o.tri(x[i] as number, y[l] as number, x[l] as number);
    }
    const ring = (th: number, long: number, wide: number, col: (a: number) => Rgb, glow: number, lift: number): void => {
      const n = Math.max(1, Math.round((TAU * r * Math.sin(th)) / wide));
      for (let i = 0; i < n; i++) {
        const a = ((i + 0.5 * (Math.round(th * 10) & 1)) / n) * TAU;
        const p = on(th, a, r + lift);
        o.stitch(p, mul(norm(sub(on(th + 0.05, a), on(th - 0.05, a))), long), norm(sub(p, c)), wide * 1.7, col(a), glow, s, hold);
      }
    };
    for (const th of [0.74, 1.04, 1.34, 1.62]) ring(th, 0.0165, 0.0056, () => white, 0.5, 0);
    ring(0.48, 0.0165, 0.0042, (a) => (Math.sin(a * 7) > 0.2 ? gold : amber), 0.5, 0.0014);
    ring(0.64, 0.0058, 0.0042, () => dark, 0, 0.0026);
    ring(0.2, 0.0145, 0.0042, () => dark, 0, 0.0024);
    ring(0.04, 0.012, 0.006, () => dark, 0, 0.0028);
    for (const [x, y] of [[0.24, 0.3], [0.32, 0.27], [0.27, 0.38]] as const) {
      const p = on(Math.hypot(x, y), Math.atan2(y, x), r + 0.0045);
      o.stitch(p, [0.0062, 0.004, 0], [0, 0, 1], 0.0062, tint('linen', 1.7), 1.5, s, hold);
    }
  }
  yield;

  // And a mouth. There are five teeth in it, and one of those is somebody else's.
  const front = (x: number, y: number, who: number): number => {
    let z = 0.1;
    for (let i = 0; i < holds.length; i++) {
      const p = at(i);
      if (bone(i) === who && p[2] > z && Math.hypot(p[0] - x, p[1] - y) < 0.016) z = p[2];
    }
    return z;
  };
  // Nobody who ever saw him saw a moustache. There is always somebody who will put one on.
  const hairs = [mixTint('moorit', 'timber', 0.5, 0.9), mixTint('goldDeep', 'moorit', 0.6, 1.05), mixTint('moorit', 'black', 0.2, 0.8)] as const;
  for (const m of [1, -1] as const) {
    const droop: readonly P3[] = [[0.004, 1.146, 0.268], [0.05, 1.143, 0.284], [0.096, 1.118, 0.262], [0.14, 1.082, 0.216], [0.176, 1.086, 0.18], [0.186, 1.122, 0.168]];
    const path = (v: number): P3 => {
      const x = clamp(v, 0, 0.9999) * (droop.length - 1);
      const i = Math.floor(x);
      const [p, q] = [droop[i] as P3, droop[i + 1] as P3];
      const s = add(p, sub(q, p), x - i);
      return [s[0] * m, s[1], s[2]];
    };
    tube(o, {
      path, length: 0.23, radius: (v) => 0.031 * Math.sqrt(clamp(v / 0.1, 0.25, 1)) * (1 - 0.9 * smooth((v - 0.45) / 0.55)) + 0.002, gap: 0.0056, len: 0.05, spiral: 0.12 * m,
      color: (a) => hairs[Math.floor((a + 9) * 23) % 3] as Rgb, glow: 0.1, cloth: mul(hairs[2], 0.4), ord: (v) => 0.12 + 0.18 * v, hold: () => ({ a: BONE.head }), up: [0, 0, 1], sides: 8, steps: 12, thick: 1.8, guides: false,
    });
    // Up his nose, which is where most people are looking from.
    for (let i = 0; i < 7; i++) o.stitch([m * 0.024 + (i - 3) * 0.0042, 1.139, 0.318], [0, 0.004, 0.02 * Math.sqrt(1 - ((i - 3) / 4) ** 2)], [0, -1, 0.25], 0.0076, tint('black', 0.5), 0, 0.6, { a: BONE.head });
  }
  const lip = mixTint('skinRuddy', 'madder', 0.5, 1.15);
  const pit = mixTint('madderDeep', 'black', 0.55, 0.5);
  const jaw: Hold = { a: BONE.jaw };
  for (let i = 0; i < 40; i++) {
    const u = (i + 0.5) / 20 - 1;
    const x = u * 0.094;
    const y = 1.109 + 0.012 * u * u;
    const fat = 0.026 * Math.sqrt(1 - (u * 0.94) ** 2) + 0.006;
    o.stitch([x, y, front(x, y, BONE.jaw) + 0.008], [0, fat, -0.004], [u * 0.3, 0.12, 1], 0.0094, lip, 0.2, 0.62, jaw);
    // What there is behind it when it is open, which goes back a long way.
    o.stitch([x * 0.92, y + 0.018, front(x, y, BONE.jaw) - 0.03], [0, 0.034, -0.03], [0, 0.6, 0.8], 0.0105, pit, 0, 0.6, jaw);
  }
  for (const [i, x] of [-0.062, -0.031, 0.001, 0.034, 0.064].entries()) {
    const z = front(x, 1.14, BONE.head) - 0.024;
    const long = [0.026, 0.034, 0.03, 0.036, 0.024][i] as number;
    for (let k = -2; k <= 2; k++) o.stitch([x + k * 0.0048, 1.137 - long / 2, z - Math.abs(k) * 0.0015], [0, -long, 0.002], [k * 0.2, 0, 1], 0.0082, i === 3 ? tint('goldPale', 1.5) : mul(white, 0.95), 0.45, 0.6, { a: BONE.head });
  }
  yield;

  // Nails, in the bottoms of his boots. One of them has a hole in it: it is the one that had the barrow.
  const nail = tint('goldPale', 0.72);
  const rim = tint('goldDeep', 0.7);
  soles.forEach((ts, side) => {
    const pts = ts.flatMap((t) => [0, 1, 2].map((k) => at(b.index[t + k] as number)));
    if (pts.length === 0) return;
    const hold: Hold = { a: side === 0 ? BONE.footL : BONE.footR };
    const xs = pts.map((p) => p[0]);
    const zs = pts.map((p) => p[2]);
    const [x0, x1, z0, z1] = [Math.min(...xs), Math.max(...xs), Math.min(...zs), Math.max(...zs)];
    const y = pts.reduce((s, p) => s + p[1], 0) / pts.length;
    const inside = (x: number, z: number): boolean => ts.some((_, i) => {
      const [p, q, r] = [pts[i * 3] as P3, pts[i * 3 + 1] as P3, pts[i * 3 + 2] as P3];
      const side = (u: P3, v: P3): boolean => (v[0] - u[0]) * (z - u[2]) - (v[2] - u[2]) * (x - u[0]) > 0;
      const s = side(p, q);
      return s === side(q, r) && s === side(r, p);
    });
    const hole: P3 = [(x0 + x1) / 2 + 0.012, y, lerp(z0, z1, 0.74)];
    const s = ord([(x0 + x1) / 2, y, (z0 + z1) / 2]);
    for (let j = 0; j < 12; j++) for (let i = 0; i < 6; i++) {
      const x = x0 + 0.026 + (i + (j & 1) * 0.5) * 0.05;
      const z = z0 + 0.028 + j * 0.045;
      if (!inside(x, z) || !inside(x + 0.016, z) || !inside(x - 0.016, z)) continue;
      if (side === 0 && Math.hypot(x - hole[0], (z - hole[2]) * 0.8) < 0.064) continue;
      // The instep doesn't touch anything, so there is nothing in it to wear out.
      if (z > lerp(z0, z1, 0.33) && z < lerp(z0, z1, 0.47)) continue;
      for (let k = -3; k <= 3; k++) o.stitch([x + k * 0.0042, y - 0.019, z], [0, 0, 0.031 * Math.sqrt(1 - (k / 3.7) ** 2)], [k * 0.12, -1, 0], 0.0074, nail, 0.24, s, hold);
    }
    if (side === 0) {
      for (let i = 0; i < 26; i++) {
        const a = (i / 26) * TAU;
        const r = 0.043 + 0.006 * hash(i);
        o.stitch([hole[0] + Math.cos(a) * r, y - 0.016, hole[2] + Math.sin(a) * r * 1.2], [Math.cos(a) * 0.028, 0, Math.sin(a) * 0.03], [0, -1, 0], 0.0088, rim, 0.12, s, hold, 0.01);
      }
      // And there he is.
      for (let i = 0; i < 40; i++) {
        const a = hash(i * 3) * TAU;
        const r = 0.032 * Math.sqrt(hash(i * 3 + 1));
        o.stitch([hole[0] + Math.cos(a) * r, y - 0.019 - 0.008 * (1 - r / 0.033), hole[2] + Math.sin(a) * r * 1.15], [0.006, 0, 0.02], [Math.cos(a) * r * 8, -1, Math.sin(a) * r * 8], 0.0125, mixTint('skinTan', 'skinRuddy', 0.4, 1.35), 0.2, s, hold);
      }
    }
  });

  // What he has taken, over the years, in what he keeps it in. Nobody has ever seen in it. There is a wheel sticking out.
  const bag: Hold = { a: BONE.tail2 };
  const [bx, bz] = [0.545, -0.02];
  const sacking = mixTint('goldDeep', 'oatDark', 0.42, 1.18);
  const cord = tint('madder', 1.4);
  const fat = (v: number): number => (v < 0.13 ? lerp(0.105, 0.05, smooth(v / 0.13)) : lerp(0.05, 0.205, smooth((v - 0.13) / 0.34)) * (v > 0.8 ? lerp(1, 0.86, (v - 0.8) / 0.2) : 1));
  const bulge = (a: number, v: number): number => 1 + smooth((v - 0.2) / 0.2) * (0.1 * noise3(Math.cos(a * TAU) * 1.4, v * 3.1, Math.sin(a * TAU) * 1.4) + 0.03 * Math.sin(a * TAU * 5 + v * 4));
  const sack = (a: number, v: number): P3 => {
    const r = fat(v) * bulge(a, v) * (v < 0.13 ? 1 + 0.12 * Math.sin(a * TAU * 7) : 1);
    return [bx + 0.045 * (1 - v) + Math.sin(a * TAU) * r, lerp(0.56, -0.06, v), bz + Math.cos(a * TAU) * r * 0.86];
  };
  const patches = [[0.93, 0.62, 0.05, 'madder'], [0.18, 0.5, 0.045, 'indigoPale'], [0.1, 0.8, 0.06, 'moss'], [0.86, 0.38, 0.034, 'oatPale']] as const;
  const what = (a: number, v: number): Rgb => {
    for (const [pa, pv, half, name] of patches) if (Math.abs(((a - pa + 1.5) % 1) - 0.5) < half && Math.abs(v - pv) < half * 1.6) return tint(name, 1.2);
    if (Math.abs(v - 0.13) < 0.026) return cord;
    const j = 0.9 + 0.2 * noise3(a * 9, v * 11, 3);
    return [sacking[0] * j, sacking[1] * j, sacking[2] * j];
  };
  sheet(o, {
    at: sack, across: 1.12, along: 0.72, gap: 0.0088, len: 0.066, from: (_a, v) => [bx, lerp(0.56, -0.06, v), bz], color: what,
    cloth: (a, v) => mul(what(a, v), 0.3), ord: (_a, v) => 0.62 + 0.3 * Math.abs(v - 0.7), hold: () => bag, thick: 1.75, steps: [34, 22], round: true,
  });
  // A big running stitch round the edge of every patch, by somebody in a hurry.
  const thread = tint('oatPale', 1.2);
  for (const [pa, pv, half] of patches)
    for (let i = 0; i < 20; i++) {
      const e = Math.floor(i / 5);
      const u = ((i % 5) + 0.5) / 5 - 0.5;
      const [da, dv] = [[u * 2, -1], [1, u * 2], [u * 2, 1], [-1, u * 2]][e] as [number, number];
      const [a, v] = [pa + da * half, pv + dv * half * 1.6];
      const [p, q] = [sack(a, v), sack(pa + da * half * 1.12, pv + dv * half * 1.6 * 1.12)];
      const n = norm(sub(p, [bx, p[1], bz]));
      o.stitch(add(p, n, 0.008), mul(norm(sub(q, p)), 0.026), n, 0.0085, thread, 0.2, 0.8, bag);
    }
  const hub: P3 = [bx + 0.09, 0.6, bz - 0.01];
  const wheel = (a: number, r: number): P3 => [hub[0] + Math.cos(a) * r * 0.92, hub[1] + Math.sin(a) * r, hub[2] + Math.cos(a) * r * 0.36];
  const oak = mixTint('timber', 'rust', 0.3, 1.25);
  const wood = (dim: number) => ({ color: (): Rgb => oak, glow: 0.12, cloth: mul(oak, 0.3), ord: () => dim, hold: () => bag, up: [0.36, 0, -0.92] as P3, thick: 1.75 });
  tube(o, { path: (v) => wheel(-0.7 + v * (Math.PI + 1.5), 0.145), length: 0.68, radius: () => 0.017, gap: 0.0078, len: 0.056, sides: 7, steps: 26, guides: false, ...wood(0.86) });
  for (let i = 0; i < 5; i++) {
    const a = 0.1 + (i / 5) * Math.PI * 1.15;
    tube(o, { path: (v) => wheel(a, lerp(0.02, 0.138, v)), length: 0.12, radius: () => 0.0095, gap: 0.0078, len: 0.05, sides: 5, steps: 3, guides: false, ...wood(0.84) });
  }
  yield;

  // Gold, for if anybody ever has a good word to say about him.
  const g = new Pattern();
  g.fray = 0.2;
  const bright = mixTint('gold', 'goldDeep', 0.35, 1.1);
  const pale = tint('gold', 1.2);
  const arms = [ways.armL as Way, ways.armR as Way] as const;
  const bands = new Map<string, number[]>();
  for (let t = 0; t < b.index.length; t += 3) {
    const i = b.index[t] as number;
    const at0 = bone(i);
    const p = at(i);
    const n1 = b.normal[i * 3 + 1] as number;
    let id = '';
    if (at0 >= BONE.coatFL && at0 <= BONE.coatBR && p[1] < 0.37) id = 'hem';
    else if (at0 === BONE.foreL && arms[0].far(p) > 0.5 && stuff[i] === 'coat') id = 'cuffL';
    else if (at0 === BONE.foreR && arms[1].far(p) > 0.5 && stuff[i] === 'coat') id = 'cuffR';
    else if (at0 === BONE.head && p[1] > 1.33 && stuff[i] !== 'skin' && stuff[i] !== 'straw' && Math.hypot(p[0] - hx, p[2] - hz) > 0.212 && n1 > -0.5) id = 'brim';
    else if (at0 in BROWS) id = 'brow';
    if (!id) continue;
    const list = bands.get(id);
    if (list) list.push(t);
    else bands.set(id, [t]);
  }
  const metal = color.map((): Rgb => bright);
  const round = (p: P3): number => 0.04 + 0.86 * Math.abs(Math.atan2(p[0], p[2])) / Math.PI;
  const slant = (x: number): Way => ({ gap: 0.0062, row: 0.036, len: 0.05, lift: 0.0095, glow: 0.24, far: (p) => Math.atan2(p[0], p[2]) * x, laps: TAU * x, run: (p) => [p[2], 0.07, -p[0]] });
  lay(g, b, holds, metal, bands.get('hem') ?? [], slant(0.29), round, 1);
  lay(g, b, holds, metal, bands.get('brim') ?? [], slant(0.24), (p) => 0.3 + 0.6 * round(p), 2);
  lay(g, b, holds, metal, bands.get('brow') ?? [], { ...(ways.brow as Way), lift: 0.01, glow: 0.42 }, () => 0.9, 3);
  for (const [id, way] of [['cuffL', arms[0]], ['cuffR', arms[1]]] as const) lay(g, b, holds, metal, bands.get(id) ?? [], { ...way, round: undefined, gap: 0.008, row: 0.034, len: 0.05, lift: 0.011, glow: 0.42 }, (p) => 0.2 + 0.7 * hash(p[2] * 90), 4);
  // Stars, all over his coat, the way they do for saints and for somebody's christening.
  let stars = 0;
  for (let k = 0; k < 900 && stars < 88; k++) {
    const t = 3 * Math.floor(hash(k * 5 + 2) * (b.index.length / 3));
    const i = b.index[t] as number;
    if (stuff[i] !== 'coat' || bone(i) === BONE.head || bone(i) === BONE.neck) continue;
    const n: P3 = [b.normal[i * 3] as number, b.normal[i * 3 + 1] as number, b.normal[i * 3 + 2] as number];
    const p = add(at(i), n, 0.011);
    const u = norm(cross(n, [0.1, 1, 0.2]));
    const v = cross(n, u);
    const s = 0.1 + 0.84 * hash(k + 3);
    for (let a = 0; a < 5; a++) {
      const d = add(mul(u, Math.cos((a / 5) * TAU + k)), v, Math.sin((a / 5) * TAU + k));
      for (const w of [-0.0019, 0.0019]) g.stitch(add(add(p, d, 0.0095), cross(n, d), w), mul(d, 0.017), n, 0.0046, a & 1 ? bright : pale, 0.3, s, holds[i] as Hold);
    }
    stars++;
  }
  yield;

  // He has never done it before, and has no idea how to stop.
  const w = new Pattern();
  const water = mixTint('indigoPale', 'linen', 0.55, 1.5);
  for (const m of [1, -1]) {
    const down: readonly P3[] = [[0.06, 1.226, 0.238], [0.076, 1.19, 0.243], [0.086, 1.14, 0.228], [0.084, 1.09, 0.206], [0.082, 1.03, 0.222], [0.082, 0.94, 0.25], [0.08, 0.83, 0.27]];
    for (let s = 0; s < 5; s++)
      for (let i = 0; i < 30; i++) {
        const v = ((i + 0.5 * (s & 1)) / 30) * (down.length - 1.001);
        const j = Math.floor(v);
        const [p, q] = [down[j] as P3, down[j + 1] as P3];
        const c = add(p, sub(q, p), v - j);
        const falls = clamp((v - 3) / 3, 0, 1);
        w.stitch([m * (c[0] + (s - 2) * 0.0062), c[1], c[2] + 0.009 - Math.abs(s - 2) * 0.002], mul(sub(q, p), (m > 0 ? 1 : 1) * 0.5), [m * 0.3, 0.1, 1], 0.0088, water, 0.55, v / (down.length - 1), { a: v > 2.4 ? BONE.jaw : BONE.head }, falls * 0.05);
      }
  }
  return { all: o, gilding: g, tears: w };
}

const UP = new V3(0, 1, 0);
const DOWN = new V3(0, -1, 0);
const ramp = (t: number, a: number, b: number): number => smooth(clamp((t - a) / (b - a), 0, 1));

export class Colossus {
  readonly group = new THREE.Group();
  readonly body: Body;
  readonly face = new Face(5.3, 0.72);
  /** Whether there is more of him than there ever was. */
  here = false;
  /** How much of it is still sewn together. */
  whole = 1;
  private readonly all: Embroidery;
  private readonly gilding: Embroidery;
  private readonly tears: Embroidery;
  private readonly palms: [Palm, Palm] = [{ d: new V3(0, 0, 1), n: new V3(0, 1, 0), k: 0 }, { d: new V3(0, 0, 1), n: new V3(0, -1, 0), k: 0 }];
  private readonly his: Puppet;
  private readonly inverse = new THREE.Matrix4();
  private readonly m = new THREE.Matrix4();
  private readonly at = { x: 0, y: 0, z: 0 };
  private was = 1;
  private strain = 0;
  private reach = 1;
  private gives = 1;
  private fresh = true;
  /** Down in the middle, and furious; or up in the middle, and not. */
  private scowl = 0;
  private readonly a = new V3();
  private readonly b = new V3();
  private readonly c = new V3();

  private constructor(his: Puppet, like: Body, layer: number, sewn: Sewn) {
    this.his = his;
    this.body = new Body(his, like.mesh.material as THREE.Material, { walk: 1, run: 1, lift: 1, bounce: 0, sway: 0, wide: 1, toes: 0 }, layer, like);
    const b = this.body;
    b.hem = hemOf(his);
    b.swell = new Float32Array(b.bones.length).fill(1);
    b.palms = this.palms;
    b.knees = 1.5;
    b.soles = 0.62;
    // He has been sat there a long time. One of them has gone over.
    b.flop[0] = 1.2;
    b.sprawls = true;
    const { skeleton } = b.mesh;
    this.all = new Embroidery(sewn.all, skeleton, layer, { shadow: true });
    this.gilding = new Embroidery(sewn.gilding, skeleton, layer, { shadow: false });
    this.tears = new Embroidery(sewn.tears, skeleton, layer, { shadow: false });
    this.all.sheen.value = 0.7;
    this.gilding.sheen.value = 1;
    for (const e of [this.all, this.gilding, this.tears]) this.group.add(e.group);
    this.group.visible = false;
  }

  /** `like` is the real one of him. */
  static async make(made: Puppet, like: Body, layer: number, breath: () => Promise<void>): Promise<Colossus> {
    const his = longer(made);
    const work = sew(his);
    for (;;) {
      const step = work.next();
      if (step.done) return new Colossus(his, like, layer, step.value);
      await breath();
    }
  }

  /** Whoever is being spoken to is being spoken to by this, and not by anybody who might be in there. */
  get speaks(): boolean {
    return this.here && this.whole > 0.4;
  }

  /** All that need sit for its portrait. */
  get sitters(): THREE.Object3D[] {
    return [this.all.thread, this.all.cloth];
  }

  /** As big as he ever was, and his hands out of the way. Call what comes back to undo it. */
  sits(): () => void {
    const b = this.body;
    const undo = holding(b.bones);
    const head = b.joint(BONE.head, new V3());
    const less = new THREE.Matrix4().makeTranslation(head.x, head.y, head.z).multiply(new THREE.Matrix4().makeScale(1 / b.size, 1 / b.size, 1 / b.size)).multiply(new THREE.Matrix4().makeTranslation(-head.x, -head.y, -head.z));
    for (const bone of b.bones) bone.matrixWorld.premultiply(less);
    b.sits();
    return undo;
  }

  get stitches(): number {
    return this.all.count + this.gilding.count + this.tears.count;
  }

  begin(): void {
    this.fresh = true;
    this.strain = 0;
    this.reach = 1;
    this.body.reset();
    for (const e of [this.all, this.gilding, this.tears]) e.clear();
  }

  event(e: SimEvent): void {
    if (e.type === 'say' && e.who === HIM) this.face.say(e.text, e.how === 'shout' ? 1 : 0.6);
    if (e.type === 'giant' && (e.act === 'hurt' || e.act === 'shrink')) this.strain = 1;
  }

  /** `dt` is how long that was for him. */
  update(world: World, dt: number, wind: THREE.Vector3): void {
    const up = world.upland;
    this.here = up !== null && up.grutch.k > LEAST + 0.02;
    if (!up || !this.here) {
      this.group.visible = false;
      return;
    }
    const g = up.grutch;
    const b = this.body;
    const [big, at] = [g.k / LEAST, gap(SEAT.s, SEAT.q)];
    Object.assign(this.at, { x: at.x, y: PASS, z: at.z });
    const yaw = gapYaw(Math.PI);
    b.size = big;
    // Where everything is, to him.
    this.inverse.makeRotationY(yaw).setPosition(at.x, PASS, at.z).scale(this.a.setScalar(big)).invert();
    this.pose(world, g, up.answer, dt, big);
    b.update(dt, this.at, yaw, 0, 0, world.ground, wind);
    // His bag doesn't get up when he does.
    const bag = this.his.rest.joint[BONE.tail2] as P3;
    (b.bones[BONE.tail2] as THREE.Bone).matrixWorld.copy(b.root).multiply(new THREE.Matrix4().makeTranslation(bag[0], bag[1], bag[2]));

    const J = this.his.rest.joint as readonly P3[];
    const [skull, eaves] = [J[BONE.head] as P3, J[BONE.brow] as P3];
    for (const [id, m] of [[BONE.tail, 1], [BONE.weapon, -1]] as const) {
      const own = J[id] as P3;
      const hinge: P3 = [0.03 * m, eaves[1], eaves[2]];
      (b.bones[id] as THREE.Bone).matrixWorld.copy(b.boneMatrix(BONE.head))
        .multiply(this.m.makeTranslation(hinge[0] - skull[0], hinge[1] - skull[1] + 0.017 * this.scowl, hinge[2] - skull[2] + 0.006))
        .multiply(this.m.makeRotationZ(-0.44 * m * this.scowl))
        .multiply(this.m.makeTranslation(own[0] - hinge[0], own[1] - hinge[1], own[2] - hinge[2]));
    }

    // It takes a good many people to keep all this together.
    const going = dt > 0 ? clamp(((this.was - g.k) / dt) * 3.2, 0, 1) : 0;
    this.was = g.k;
    this.strain = Math.max(going, approach(this.strain, 0, dt * 0.7));
    const to = ramp(g.k, LEAST + 0.03, 0.5) * (1 - 0.42 * this.strain);
    const first = this.fresh;
    this.fresh = false;
    if (first) {
      this.all.update(2, 1, 100);
      this.all.update(1, 1, 100);
    }
    this.big = big;
    this.all.update(dt, to, 0.9, 1.5, 0.6);
    this.gilding.update(dt, g.gold, 0.5, 0.5, 0.6);
    this.tears.update(dt, g.weep, 0.8, 0.8, 0.7);
    this.whole = this.all.cover;
    for (const e of [this.all, this.gilding, this.tears]) {
      e.fly.value = 0.55 * big;
      e.glow.value = 1;
    }
    this.group.visible = true;
  }

  /** How much of it is worth sewing, from as far away as this looks. From down the road one of his stitches is as big as eight of anybody else's. */
  seen(eye: THREE.Vector3, k: number, halved = false): void {
    const from = Math.hypot(eye.x - this.body.pos.x, eye.z - this.body.pos.z) * k;
    for (const e of [this.all, this.gilding, this.tears]) {
      e.seen(from, 3.4 + 3.6 * this.big);
      e.ribbon(from > (halved ? 2.1 : 3.4) * this.big + 1.5);
    }
  }
  private big = 1;

  /** Somewhere in the world, to him. */
  private to(p: { x: number; y: number; z: number }, out: THREE.Vector3): THREE.Vector3 {
    return out.set(p.x, p.y, p.z).applyMatrix4(this.inverse);
  }

  private pose(world: World, g: Grutch, answer: string | null, dt: number, big: number): void {
    const b = this.body;
    const q = b.pose;
    const sh = b.made.frame.shoulder;
    const arm = (b.rest.upper + b.rest.fore) / 0.56;
    const t = world.t;
    const swell = b.swell as Float32Array;
    const n = (k: number, hz: number): number => noise3(t * hz, k * 7.3, 2.6);
    // The bigger they are the longer it takes them.
    q.snap = lerp(1.1, 0.5, smooth((big - 1) / 6));
    q.tuck = 0;
    q.tumble(0);
    q.carry(1);
    q.shrug(0);
    const air = Math.sin(t * 1.25);
    const drop = (LOW - (b.rest.joint[BONE.hips] as P3)[1]) / sh;

    const look = this.to(g.eyes, this.a);
    const lookYaw = clamp(Math.atan2(look.x, look.z - 0.3), -1.15, 1.15);
    const lookPitch = clamp(-Math.atan2(look.y - 0.72, Math.max(0.35, Math.hypot(look.x, look.z - 0.3))), -0.55, 0.8);
    b.gaze.set(g.eyes.x, g.eyes.y, g.eyes.z);

    let lean = 0.2 + 0.02 * air;
    let turn = lookYaw * 0.3;
    let tip = 0.03 * n(3, 0.3);
    let nod = lookPitch;
    let wide = 0.35;
    let gape = 0.03;
    let brow = -0.3 + 0.12 * n(11, 0.25);
    let chest = 1 + 0.012 * air;
    let shrug = 0;

    // The left one is out for the toll. The right one is holding the hill up.
    const toll = this.to(g.palm, this.b);
    const from = this.to(b.joint(BONE.armL, this.c), this.c);
    const flat = this.palms[0];
    // Nearly to the ground, with something in it. It is a long way to bend for a man with a sack.
    const stoop = answer === 'kinder' ? smooth((0.35 - toll.y) / 0.2) : 0;
    lean += 0.4 * stoop;
    const far = clamp(from.distanceTo(toll) / ((b.rest.upper + b.rest.fore) * 1.12), 1, 1.45);
    this.gives += (lerp(1, far, stoop) - this.gives) * (1 - Math.exp(-dt * 4));
    for (const i of [BONE.armL, BONE.foreL, BONE.handL]) swell[i] = this.gives;
    flat.d.set(toll.x - from.x, 0, toll.z - from.z).normalize();
    flat.n.copy(UP).addScaledVector(flat.d, 0.12).normalize();
    flat.k = 1;
    const cup = 0.004 * n(8, 0.6);
    q.handL((toll.x - flat.d.x * 0.115) / arm, (toll.y - 0.045 + cup) / sh, (toll.z - flat.d.z * 0.115) / arm, 0.35);

    const rock = smooth((g.k - 0.52) / 0.16);
    const drum = Math.max(0, n(5, 0.5)) * Math.max(0, Math.sin(t * 9));
    const right = new V3(lerp(-0.2, -0.7, rock), lerp(0.3, 0.13, rock) + 0.012 * drum, lerp(0.36, 0.1, rock));
    const R = this.palms[1];
    R.d.set(lerp(-0.1, -0.8, rock), -0.15, lerp(1, 0.6, rock)).normalize();
    R.n.copy(DOWN);
    R.k = 1;
    let long = 1;
    let flare = 0.5;
    const up = world.upland as NonNullable<World['upland']>;

    if (g.act === 'breathe') {
      // All of it, from both sides of the hill.
      const k = ramp(g.t, 0, BREATH * 0.92);
      lean -= 0.34 * k;
      nod -= 0.2 * k;
      chest += 0.22 * k;
      shrug = 1.4 * k;
      wide = 0.9 * k;
      gape = 0.2 * Math.sin(Math.PI * clamp(g.t / BREATH, 0, 1));
      brow = lerp(-0.3, 0.7, k);
    } else if (g.act === 'insult') {
      const k = ramp(g.t, 0, 0.13) * (1 - ramp(g.t, 1.35, 1.95));
      q.snap *= g.t < 0.25 ? 2.6 : 1;
      lean += 0.3 * k;
      nod = lerp(nod, Math.min(nod, 0.02), k);
      chest += 0.22 * (1 - ramp(g.t, 0, 0.5));
      wide = 1.3 * k;
      gape = 0.5 * k;
      brow = -1.45;
      tip += 0.02 * Math.sin(t * 38) * k * (g.t < 1.1 ? 1 : 0);
    } else if ((g.act === 'raise' || g.act === 'slap') && g.slap) {
      // Up past his hat, and then down on wherever she was.
      const s = this.to({ x: g.slap.x, y: world.ground(g.slap.x, g.slap.z), z: g.slap.z }, new V3());
      const shoulder = this.to(b.joint(BONE.armR, this.c), this.c);
      const lift = g.act === 'raise' ? ramp(g.t, 0, 0.62) : 1;
      const fall = g.act === 'raise' ? ramp(g.t, LIFTS - 0.19, LIFTS - 0.02) : 1 - ramp(g.t, 0.75, 1.15);
      const over = new V3(-0.34 + 0.35 * s.x, 1.16, 0.12 + 0.16 * s.z);
      const way = new V3(s.x - shoulder.x, 0, s.z - shoulder.z).normalize();
      const down = new V3(s.x, s.y + 0.03, s.z).addScaledVector(way, -0.11 * this.reach);
      right.lerp(over, lift).lerp(down, fall);
      R.d.lerp(new V3(-0.1, 0.95, -0.1).addScaledVector(way, 0.25), lift).lerp(way, fall).normalize();
      R.n.lerp(way.clone().addScaledVector(UP, -0.35), lift).lerp(DOWN, fall).normalize();
      long = clamp(Math.max(shoulder.distanceTo(right) / ((b.rest.upper + b.rest.fore) * 0.97), lerp(1, 1.3, lift)), 1, 1.85);
      lean += -0.22 * lift * (1 - fall) + 0.42 * fall;
      turn += clamp(s.x * 0.7, -0.5, 0.5) * fall + 0.22 * lift * (1 - fall);
      flare = 0.8;
      q.snap *= g.act === 'raise' && g.t > LIFTS - 0.22 ? 5 : g.act === 'slap' && g.t < 0.3 ? 4 : 1.5;
      wide = 1.1;
      brow = -1.5;
      gape = 0.12 + 0.3 * fall;
      if (g.act === 'slap') tip += 0.05 * Math.exp(-g.t * 5) * Math.sin(g.t * 34);
    } else if (g.act === 'hurt') {
      const k = 1 - ramp(g.t, 0.3, 0.9);
      const j = Math.exp(-g.t * 5) * Math.sin(g.t * 30);
      q.snap *= g.t < 0.2 ? 3 : 1.4;
      lean -= 0.42 * k;
      nod -= 0.3 * k;
      turn += 0.3 * k + 0.1 * j;
      tip += 0.16 * j;
      wide = 1.7;
      gape = 0.55 * k;
      brow = lerp(-0.3, 1.5, k);
      right.lerp(new V3(-0.3, 0.92, 0.42), k);
      R.n.lerp(new V3(0, 0, 1), k).normalize();
      R.d.lerp(UP, k).normalize();
    } else if (g.act === 'told') {
      const soft = ramp(g.t, 0, 1.6);
      brow = lerp(-0.3, 0.85, soft);
      wide = lerp(0.35, 0.8, soft);
      if (answer === 'insulted' || answer === 'fought') {
        // Both of them in his lap, where he can see them.
        lean += 0.1 * soft;
        right.lerp(new V3(-0.1, 0.27, 0.42), soft);
        R.d.lerp(new V3(0.35, -0.1, 1), soft).normalize();
        tip += 0.09 * soft;
      } else if (answer === 'kinder') {
        // The other one goes underneath, in case.
        const near = up.lamb === 'palm' ? ramp(up.scene?.t ?? 9, 4.6, 6.2) * (1 - ramp(up.scene?.t ?? 9, 13.2, 14.4)) : 0;
        const under = new V3(toll.x - 0.12, toll.y - 0.1, toll.z - 0.06);
        right.lerp(under, near);
        R.n.lerp(UP, near).normalize();
        R.d.lerp(new V3(0.7, 0, 0.7), near).normalize();
        long = lerp(1, 1.25, near);
        lean += 0.16 * near;
        turn += 0.2 * near;
        tip += 0.12 * near;
        wide = 1;
        gape = 0.08 * near;
      }
    }
    if (g.weep > 0) {
      // From the shoulders.
      const sob = Math.max(0, Math.sin(t * 5.3)) ** 2 * (0.6 + 0.4 * Math.sin(t * 0.9));
      shrug = Math.max(shrug, 1.1 * sob * g.weep);
      lean += 0.05 * sob * g.weep;
      brow = lerp(brow, 1.35, g.weep);
      const wipe = smooth((Math.sin(t * 0.8) - 0.35) / 0.4) * g.weep * (g.knee > 0.6 ? 0 : 1);
      right.lerp(new V3(-0.09, 0.82, 0.38), wipe);
      R.d.lerp(new V3(0.6, 0.8, 0.1), wipe).normalize();
      R.n.lerp(new V3(0, 0, -1), wipe).normalize();
      gape = Math.max(gape, 0.12 * sob);
    }
    if (g.lift && answer !== 'insulted' && g.knee > 0.5) {
      // Through they go, and mind their heads.
      const k = ramp(g.knee, 0.5, 1);
      const wave = Math.sin(t * 3.1);
      right.lerp(new V3(-0.5, 0.86 + 0.02 * wave, 0.4 + 0.1 * wave), k);
      R.d.lerp(new V3(-0.2, 0.9, 0.35 + 0.35 * wave), k).normalize();
      R.n.lerp(new V3(0.7, 0, 0.7), k).normalize();
      lean -= 0.1 * k;
    }

    this.reach += (long - this.reach) * (1 - Math.exp(-dt * (long > this.reach ? 9 : 5)));
    for (const i of [BONE.armR, BONE.foreR, BONE.handR]) swell[i] = this.reach;
    swell[BONE.chest] = chest;
    swell[BONE.spine] = 1 + (chest - 1) * 0.5;

    // His leg goes up like the bar on a gate.
    const lift = smooth(g.knee);
    const tap = 0.012 * Math.max(0, Math.sin(t * 5.6)) * (n(9, 0.2) > 0 ? 1 : 0);
    q.feet(0.255 / arm, (0.165 + tap) / sh, 0.8 / arm, lerp(-0.53, -0.55, lift) / arm, lerp(0.16, 0.5, lift) / sh, lerp(0.7, 0.66, lift) / arm);
    q.hips(0.004 * n(1, 0.3), drop, 0, -0.1 - 0.06 * lift, 0.04 * n(2, 0.2));
    q.spine(lean - 0.1 * lift, turn, tip);
    q.head(nod, lookYaw, tip * 1.4);
    q.handR(right.x / arm, right.y / sh, right.z / arm, flare);
    q.shrug(shrug);
    b.lap = 1;
    b.seat = 0.02;
    b.bench = true;
    this.scowl += (brow + (this.face.talking ? 0.16 * Math.sin(t * 7.3) : 0) - this.scowl) * (1 - Math.exp(-dt * 7));
    this.face.apply(q, dt * 0.75, wide, gape, 0);
  }
}
