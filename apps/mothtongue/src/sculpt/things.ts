// Everything standing in the field, sculpted at its real size with its foot at the origin.

import { fbm3, hash, noise3 } from '../render/noise.ts';
import { mixTint } from '../render/palette.ts';
import { LAYER, laid } from '../render/textures.ts';
import { axis, ball, blend, both, drum, egg, limb, lump, over, ring, rough, shapeHang as hang, slab, smax, without, type Field, type Lump, type P3, type Rgb, type Skin } from './kit.ts';
import { empty, sculpt, type Skinned } from './mesh.ts';
import { felted, glass, leather, metal, rock, straws, timber, toned, wool } from './skins.ts';
import { sheet } from './house.ts';
import { goat, goatSlung, lamb, lambHeld, sheep } from './beasts.ts';
import { HELD, held, type Held } from './held.ts';
import * as clutter from './clutter.ts';
import { edge, gable, gableWood } from './ruin.ts';
import * as heights from './heights.ts';
import * as city from './city.ts';
import * as market from './market.ts';
import { cottageRoom, laidBowl, laidSpoon } from './indoors.ts';
import * as bench_ from './bench.ts';
import * as thrums from './thrums.ts';
import { YARD_WALL } from '../sim/hill.ts';
import { bench, breadBoat, cottage, cottageBack, cottageDoor, gateLeaf, inn, innSign, landing, portFrame, portLog, portcullis, quay, townWall, yard, yardDoor } from './slub.ts';
import { RAFFIA, bale, baleEnds, hay, hayEnds, stook, stookEnds, straw } from './straw.ts';
import { blade, board, cobble, core, feather, pole, through, type Side } from './sweep.ts';

const rnd = (n: number): number => hash(n);
const span = (n: number, a: number, b: number): number => a + (b - a) * hash(n);
const tinted = (s: Skin, by: number, warm = 0): Skin => ({ ...s, color: [s.color[0] * by * (1 + warm), s.color[1] * by, s.color[2] * by * (1 - warm)] as Rgb });
const X: P3 = [Math.PI / 2, 0, 0];

const worn = (f: Field, deep = 0.008, tight = 8, seed = 0): Field => rough(f, (x, y, z) => noise3(x * tight + seed, y * tight, z * tight + seed) * deep);
const plank = (c: P3, half: P3, n: number, turn?: P3, s: Skin = timber('timber')): Lump =>
  lump(worn(slab(c, half, 0.012, turn), 0.006, 7, n), 0, { ...tinted(s, span(n, 0.75, 1.2), span(n + 5, -0.08, 0.1)), way: axis(half.indexOf(Math.max(...half)) as 0, turn) }, 0.006);
const stick = (a: P3, b: P3, r0: number, r1: number, n: number, s: Skin = timber('timber')): Lump => lump(worn(limb(a, b, r0, r1), 0.006, 9, n), 0, { ...tinted(s, span(n, 0.8, 1.15)), way: [b[0] - a[0], b[1] - a[1], b[2] - a[2]] }, 0.012);

/** Several limbs through a list of points. */
function path(points: readonly P3[], r0: number, r1: number, skin: Skin, k: number, bone = 0, seed = 0): Lump[] {
  const [from, to] = [points[0] as P3, points.at(-1) as P3];
  skin = { ...skin, way: [to[0] - from[0], to[1] - from[1], to[2] - from[2]] };
  return points.slice(1).map((p, i) => {
    const t0 = i / (points.length - 1);
    const t1 = (i + 1) / (points.length - 1);
    return lump(worn(limb(points[i] as P3, p, r0 + (r1 - r0) * t0, r0 + (r1 - r0) * t1), 0.012, 7, seed + i), bone, skin, k);
  });
}

/** So far out from the middle of the thorn, along one of its branches. */
function beamAt(b: number): (out: number, y: number, side?: number) => P3 {
  const a = b * 1.257 + 0.35;
  const c = Math.cos(a);
  const s = Math.sin(a);
  const w = span(b + 20, 0.92, 1.1);
  return (out, y, side = 0) => [c * out * w - s * side, y, s * out * w + c * side];
}

// ---------------------------------------------------------------- the wain

export function wain(): Lump[] {
  const l: Lump[] = [];
  const wood = timber('timber', 0.95);
  const iron = metal('iron', 1.1);
  for (let i = 0; i < 6; i++) l.push(plank([0, 1.04, -0.84 + i * 0.336], [2.22, 0.045, 0.16], i + 3, [0.0, 0, span(i, -0.004, 0.004)]));
  for (const x of [-1.9, -0.65, 0.65, 1.9]) l.push(stick([x, 0.94, -1.0], [x, 0.94, 1.0], 0.055, 0.055, x + 30));
  for (const z of [-0.55, 0.55]) l.push(stick([-2.2, 0.88, z], [2.35, 0.88, z], 0.06, 0.06, z + 40));
  // Sides that lean out like a pair of ladders.
  for (const m of [-1, 1]) {
    l.push(stick([-2.25, 1.6, m * 1.24], [2.3, 1.62, m * 1.24], 0.045, 0.04, 50 + m));
    l.push(stick([-2.2, 1.34, m * 1.14], [2.25, 1.35, m * 1.14], 0.03, 0.03, 53 + m));
    for (let i = 0; i < 9; i++) l.push(stick([-2.05 + i * 0.51, 1.02, m * 1.0], [-2.08 + i * 0.52, 1.66 + span(i + m, -0.02, 0.06), m * 1.27], 0.026, 0.022, 60 + i + m * 9));
  }
  for (const x of [-2.2, 2.25]) for (let i = 0; i < 3; i++) l.push(plank([x, 1.16 + i * 0.15, 0], [0.025, 0.066, 1.02], 90 + i + x, [0, 0, 0.12 * Math.sign(x)]));
  for (const [x, rad] of [[-1.35, 0.62], [1.42, 0.52]] as const) {
    l.push(stick([x, rad, -1.16], [x, rad, 1.16], 0.05, 0.05, x));
    for (const m of [-1, 1]) {
      const z = m * 1.17;
      l.push(lump(worn(ring([x, rad, z], rad - 0.06, rad - 0.06, 0.05, X), 0.008, 9, x + m), 0, tinted(wood, 0.8), 0.012));
      l.push(lump(ring([x, rad, z], rad - 0.012, rad - 0.012, 0.026, X), 0, iron, 0.012));
      for (let i = 0; i < 10; i++) {
        const a = (i / 10) * Math.PI * 2 + x;
        l.push(stick([x + Math.cos(a) * 0.08, rad + Math.sin(a) * 0.08, z], [x + Math.cos(a) * (rad - 0.08), rad + Math.sin(a) * (rad - 0.08), z], 0.028, 0.022, i + x * 7 + m, tinted(wood, 0.9)));
      }
      l.push(lump(drum([x, rad, z], 0.105, 0.085, 0.11, 0.02, X), 0, tinted(wood, 0.72), 0.02));
      l.push(lump(ring([x, rad, z + m * 0.07], 0.092, 0.092, 0.014, X), 0, iron, 0.006));
    }
  }
  // Shafts, down.
  for (const m of [-1, 1]) l.push(...path([[2.2, 0.86, m * 0.42], [3.0, 0.62, m * 0.44], [3.9, 0.16, m * 0.36], [4.3, 0.09, m * 0.33]], 0.05, 0.036, wood, 0.03, 0, m));
  l.push(stick([3.1, 0.6, -0.44], [3.1, 0.6, 0.44], 0.03, 0.03, 8));
  return l;
}

// ---------------------------------------------------------------- the thorn

/** Which way round the thorn stands. */
export const THORN_YAW = 0.4;

/** The five great branches of the thorn, each a line from the trunk to the tip. */
export const THORN_BEAMS: readonly (readonly P3[])[] = Array.from({ length: 5 }, (_, b) => {
  const at = beamAt(b);
  return [at(0.02, 1.95), at(0.36, 2.35, 0.03), at(0.86, 2.72, 0.1), at(1.24, 3.18, 0.06), at(1.36, 3.72, -0.05), at(1.2, 4.24, -0.12), at(1.02, 4.66, -0.1)];
});

export function thorn(): Lump[] {
  const bark = timber('bark', 0.92);
  const pale = timber('bark', 1.35);
  const l: Lump[] = [];
  l.push(...path([[0.05, -0.1, 0.02], [0.02, 0.5, 0.0], [-0.09, 1.05, 0.05], [0.04, 1.6, -0.03], [0.0, 2.08, 0.0]], 0.34, 0.2, bark, 0.12, 0, 3));
  l.push(...path([[-0.1, 0.0, 0.1], [-0.14, 0.7, 0.1], [0.05, 1.3, 0.12], [0.08, 1.9, 0.02]], 0.17, 0.1, pale, 0.09, 0, 5));
  for (let i = 0; i < 7; i++) {
    const a = i * 0.9 + 0.3;
    l.push(lump(worn(limb([Math.cos(a) * 0.12, 0.26, Math.sin(a) * 0.12], [Math.cos(a) * span(i, 0.55, 0.8), -0.06, Math.sin(a) * span(i, 0.55, 0.8)], 0.13, 0.04), 0.02, 6, i), 0, bark, 0.14));
  }
  // The great branches, as far out as they are still as thick as a wrist.
  for (let b = 0; b < 5; b++) l.push(...path((THORN_BEAMS[b] as readonly P3[]).slice(0, 4), 0.125, beamR(3), bark, 0.05, 0, b * 11));
  return l;
}

/** How thick a great branch is, `i` points along it. */
const beamR = (i: number): number => 0.125 - 0.0165 * i;

/**
 * Everything on it that comes to a point, which clay is no good for. Two beams each way, and the tines all curling
 * up, so that from anywhere it is a stag looking at you.
 */
function tines(into: Skinned, plain: boolean): void {
  const bark = timber('bark', 0.92);
  const pale = timber('bark', 1.3);
  const spike = (at: P3, way: P3, long: number, r: number): void => pole(into, (u) => [at[0] + way[0] * long * u, at[1] + (way[1] + 0.25 * u) * long * u, at[2] + way[2] * long * u], (u) => r * (1 - u) + 0.0012, pale, 0, { sides: 5, steps: 2 });
  for (let b = 0; b < 5; b++) {
    const at = beamAt(b);
    const beam = through(THORN_BEAMS[b] as readonly P3[]);
    // On from where the clay leaves off, to a point.
    pole(into, (u) => beam(0.45 + 0.55 * u), (u) => (0.0755 + 0.012) * (1 - u) ** 0.85 + 0.006, bark, 0, { sides: plain ? 5 : 9, steps: plain ? 6 : 14, plain, seed: b * 3 });
    for (const [i, [out, y, side, dout, dy, dside, r]] of (
      [
        [0.36, 2.35, 0.03, 0.12, 0.78, 0.18, 0.058],
        [0.86, 2.72, 0.1, -0.02, 1.02, 0.12, 0.06],
        [1.24, 3.18, 0.06, 0.5, 0.62, 0.12, 0.052],
        [1.36, 3.72, -0.05, 0.42, 0.7, -0.16, 0.042],
        [1.2, 4.24, -0.12, -0.36, 0.6, 0.04, 0.032],
        [0.62, 2.55, 0.06, 0.05, 0.5, -0.46, 0.044],
        [1.06, 2.96, 0.08, 0.34, 0.3, 0.5, 0.036],
      ] as const
    ).entries()) {
      const n = b * 9 + i;
      const [o, u, s] = [dout * span(n, 0.8, 1.25), dy * span(n + 60, 0.8, 1.2), dside * span(n + 120, 0.7, 1.3)];
      // Out first, and then up.
      const line = through([at(out, y, side), at(out + o * 0.52, y + u * 0.26, side + s * 0.55), at(out + o * 0.92, y + u * 0.62, side + s * 0.95), at(out + o, y + u, side + s)]);
      pole(into, line, (t) => r * (1 - t) ** 0.8 + 0.004, bark, 0, { sides: plain ? 4 : 7, steps: plain ? 4 : 9, plain, seed: n });
      if (plain) continue;
      // It isn't called a thorn for nothing.
      for (let k = 0; k < 3; k++) {
        const t = span(n * 3 + k, 0.2 + k * 0.22, 0.4 + k * 0.22);
        const a = span(n * 5 + k, 0, 6.28);
        spike(line(t), [Math.cos(a), 0.35, Math.sin(a)], span(n * 7 + k, 0.09, 0.16) + r * (1 - t), 0.011);
      }
    }
  }
  wishes(into, plain);
}

/** Somebody ties wishes to it: strips torn off whatever they had on, once round a branch and left to hang. */
function wishes(into: Skinned, plain: boolean): void {
  if (plain) return;
  const rag = [wool('madder', 0.85), wool('indigo', 1.1), wool('oatmeal', 0.62), wool('gold', 0.6)];
  for (let i = 0; i < 9; i++) {
    const b = THORN_BEAMS[i % 5] as readonly P3[];
    const at = span(i * 3 + 1, 1.2, 3.6);
    const k = Math.floor(at);
    const [p, q] = [b[k] as P3, b[k + 1] as P3];
    const t = at - k;
    const c: P3 = [p[0] + (q[0] - p[0]) * t, p[1] + (q[1] - p[1]) * t, p[2] + (q[2] - p[2]) * t];
    const r = 0.125 - (0.1 * at) / 6;
    const skin = rag[i % 4] as Skin;
    // The branch goes out along here, and the strip lies across it.
    const out = Math.atan2(q[2] - p[2], q[0] - p[0]);
    const [ox, oz] = [Math.cos(out), Math.sin(out)];
    const wide = span(i + 40, 0.03, 0.045);
    const [dx, dy, dz] = [q[0] - p[0], q[1] - p[1], q[2] - p[2]];
    const long = Math.hypot(dx, dy, dz);
    pole(into, (u) => [0, 1, 2].map((e) => (c[e] as number) + (([dx, dy, dz][e] as number) / long) * wide * 1.7 * (u - 0.5)) as unknown as P3, (u) => r + 0.004 + 0.014 * Math.sin(Math.PI * u) ** 0.4, skin, 0, { sides: 10, steps: 4, seed: i });
    for (const m of [-1, 1]) {
      const down = span(i * 2 + m, 0.2, 0.44);
      const turn = span(i * 5 + m, -0.9, 0.9);
      const rows: P3[][] = [];
      for (let j = 0; j <= 7; j++) {
        const s = j / 7;
        // Down the side of the branch, then straight, with half a twist in it by the end.
        const a = turn * s * 1.6;
        const [ux, uz] = [ox * Math.cos(a) - oz * Math.sin(a), oz * Math.cos(a) + ox * Math.sin(a)];
        const drop = c[1] + r * 0.6 - s * down;
        const off = (r + 0.014) * Math.min(1, 0.7 + s) + 0.02 * Math.sin(s * 5 + i);
        const [x, z] = [c[0] - oz * m * off + ox * m * 0.012 * s, c[2] + ox * m * off + oz * m * 0.012 * s];
        const w = wide * (1 - 0.16 * s) * (j === 7 ? 0.7 : 1);
        rows.push([-1, 0, 1].map((e) => [x + ux * w * e, drop - (j === 7 ? 0.02 * hash(i * 7 + e) : 0) + 0.006 * Math.cos(e * 2 + s * 4), z + uz * w * e] as P3));
      }
      sheet(into, rows, skin, (_p, r2, e) => 0.86 + 0.22 * hash(i * 13 + r2 * 3 + e) - 0.12 * (r2 / 7));
      sheet(into, [...rows].reverse(), skin, (_p, r2) => 0.7 + 0.1 * hash(i * 17 + r2));
    }
  }
}

// ---------------------------------------------------------------- stone

/** Courses of stones between two faces, none of them cut square. */
function courses(wide: number, tall: number, deep: number, seed: number, top: (x: number) => number, size = 1): Lump[] {
  const l: Lump[] = [];
  let y = 0;
  let n = seed * 100;
  while (y < tall) {
    const h = span(n++, 0.17, 0.3) * size;
    let x = -wide - span(n++, 0, 0.2);
    while (x < wide) {
      const w = span(n++, 0.26, 0.62) * size;
      const cx = x + w / 2;
      const cy = y + h / 2 + span(n++, -0.02, 0.02);
      x += w;
      if (cy + h * 0.3 > top(cx)) continue;
      const s = tinted(rock('stone', 0.95), span(n++, 0.62, 1.18), span(n++, -0.07, 0.09));
      l.push(
        lump(worn(slab([cx, cy, span(n++, -0.035, 0.035)], [w / 2 - 0.004, h / 2 - 0.004, deep + span(n++, -0.05, 0.03)], 0.07 * size, [span(n++, -0.05, 0.05), span(n++, -0.05, 0.05), span(n++, -0.05, 0.05)]), 0.026, 5, n), 0, s, 0.012),
      );
    }
    y += h;
  }
  return l;
}

/** How long each length of the field wall is, end to end, and how thick. */
const WALL = { wide: 1.72, deep: 0.26 };

/** One length of dry-stone wall, a stone at a time. The third kind has been climbed over once too often. */
function wall(kind: number): (into: Skinned, plain: boolean) => void {
  const top = (x: number): number => 0.98 + noise3(x * 0.9, kind * 7, 1) * 0.12 - (kind === 2 ? 0.42 * Math.exp(-((x - 0.3) ** 2) * 3) : 0);
  // It grows on the weather side, and on whatever faces the sky.
  const moss = (p: P3, n: P3): number => 0.12 + 1.5 * noise3(p[0] * 2.1 + kind * 5, p[1] * 2.6, p[2] * 2.6 + kind) + 0.55 * n[1] + 0.5 * (p[1] - 0.95);
  return (into, plain) => {
    core(into, WALL.wide, plain ? WALL.deep * 0.94 : WALL.deep * 0.6, (x) => top(x) - (plain ? 0.02 : 0.09), rock('stone', 0.22), plain);
    let n = kind * 211 + 40;
    if (!plain) {
      let y = -0.03;
      while (y < 1.05) {
        const h = span(n++, 0.2, 0.3) * (1.12 - 0.22 * y);
        let x = -WALL.wide - span(n++, 0, 0.22);
        while (x < WALL.wide) {
          const w = span(n++, 0.27, 0.62);
          const [cx, cy] = [x + w / 2, y + h / 2 + span(n++, -0.03, 0.03)];
          x += w;
          if (cy + h * 0.25 > top(cx)) continue;
          const last = cy + h * 1.35 > top(cx);
          const sides: Side[] = ['front', 'back'];
          if (last) sides.push('top');
          if (cx - w * 0.6 < -WALL.wide) sides.push('left');
          if (cx + w * 0.6 > WALL.wide) sides.push('right');
          cobble(into, [cx, cy, span(n++, -0.02, 0.02)], [(w / 2) * 1.27, (h / 2) * span(n + 77, 1.24, 1.44), WALL.deep + span(n++, -0.04, 0.04)], tinted(rock('stone', 0.98), span(n++, 0.62, 1.2), span(n++, -0.07, 0.1)), {
            turn: [span(n++, -0.06, 0.06), span(n++, -0.05, 0.05), span(n++, -0.11, 0.11)],
            seed: n,
            sides,
            moss,
          });
        }
        y += h;
      }
      // Here and there a big one that two courses had to be built round.
      for (let i = 0; i < 4; i++) {
        const k = i + kind * 17 + 500;
        const x = -1.25 + i * 0.83 + span(k, -0.22, 0.22);
        const [w, h] = [span(k + 7, 0.2, 0.31), span(k + 13, 0.2, 0.27)];
        const y = Math.min(span(k + 19, 0.16, 0.66), top(x) - h - 0.04);
        cobble(into, [x, y, 0], [w * 1.2, h * 1.2, WALL.deep + span(k + 23, 0.035, 0.06)], tinted(rock('stone', 0.98), span(k + 29, 0.7, 1.15), span(k + 31, -0.07, 0.1)), {
          turn: [span(k + 37, -0.05, 0.05), span(k + 41, -0.06, 0.06), span(k + 43, -0.16, 0.16)],
          seed: k,
          sides: ['front', 'back'],
          fine: true,
          moss,
        });
      }
    }
    // Along the top a row of flat ones, on edge, leaning on each other like books.
    for (let i = 0; i < 13; i++) {
      const x = -1.64 + i * 0.273;
      if (kind === 2 && Math.abs(x - 0.3) < 0.5) continue;
      const k = i + kind * 31;
      const tall = span(k + 300, 0.13, 0.2);
      cobble(into, [x, top(x) + tall * 0.62, span(k + 310, -0.03, 0.03)], [span(k + 320, 0.11, 0.155), tall * 1.06, span(k + 330, 0.24, 0.32)], tinted(rock('stone', 0.98), span(k + 340, 0.62, 1.15), span(k + 350, -0.06, 0.09)), {
        turn: [span(k + 360, -0.12, 0.12), span(k + 370, -0.16, 0.16), 0.2 + span(k + 380, -0.2, 0.2)],
        seed: k,
        sides: ['front', 'back', 'left', 'right', 'top'],
        plain,
        fine: true,
        moss,
        deep: 0.62,
      });
    }
    if (kind !== 2) return;
    for (let i = 0; i < 6; i++) {
      const k = i + 90;
      cobble(into, [0.3 + span(k, -0.75, 0.75), 0.07, 0.42 + span(k + 5, 0, 0.45)], [span(k + 11, 0.13, 0.2), span(k + 17, 0.09, 0.13), span(k + 23, 0.12, 0.17)], tinted(rock('stone', 0.95), span(k + 29, 0.6, 1.05)), {
        turn: [span(k + 31, -0.4, 0.4), i, span(k + 37, -0.4, 0.4)],
        seed: k,
        sides: ['front', 'back', 'left', 'right', 'top'],
        plain,
        moss,
        deep: 0.6,
      });
    }
  };
}

export function gatepost(): Lump[] {
  return [
    lump(worn(slab([0, 0.8, 0], [0.22, 0.9, 0.2], 0.09, [0.02, 0.1, 0.03]), 0.045, 3.4, 4), 0, rock('stone', 0.95), 0.02),
    lump(worn(egg([0.0, 1.74, 0], [0.27, 0.13, 0.25]), 0.03, 5, 6), 0, rock('stonePale', 0.85), 0.03),
    lump((x, y, z) => 0.1 + noise3(x * 3, y * 2, z * 3) * 0.6 - Math.max(0, y - 1.3) * 0.2, 0, felted('moss', 0.6), 0, { dab: true }),
  ];
}

/** A field gate, hung at x = 0. All it has of clay is the iron it hangs by. */
export function gate(): Lump[] {
  return [0.42, 1.12].map((y) => lump(worn(slab([0.0, y, 0], [0.2, 0.05, 0.06], 0.02), 0.012, 9, y), 0, metal('iron', 1.1), 0.02));
}

/** Five bars, two uprights, and a brace that has been replaced. */
function bars(into: Skinned, plain: boolean): void {
  const oak = timber('timberPale', 0.72);
  for (let i = 0; i < 5; i++) board(into, [0.02, 0.26 + i * 0.225, 0], [2.48, 0.25 + i * 0.235 + span(i + 60, -0.02, 0.02), span(i + 64, -0.02, 0.02)], [0, 1, 0], span(i + 68, 0.09, 0.115), 0.042, oak, { plain, seed: i + 60 });
  board(into, [0.05, 0.1, 0.0], [0.05, 1.45, 0.0], [1, 0, 0], 0.12, 0.09, oak, { plain, seed: 71, steps: 3 });
  board(into, [2.45, 0.14, 0.0], [2.43, 1.34, 0.01], [1, 0, 0], 0.1, 0.08, oak, { plain, seed: 72, steps: 3 });
  board(into, [0.1, 0.24, 0.045], [2.4, 1.2, 0.045], [0, 1, 0], 0.09, 0.034, timber('timberPale', 0.95), { plain, seed: 73 });
}

// ---------------------------------------------------------------- scythes

export const SCYTHES = 6;
/** Bone 0 and 1 are the rack; each scythe has its own, so that they can be scattered. */
export function scythes(): Lump[] {
  const l: Lump[] = [];
  for (const m of [-1, 1]) {
    const b = m < 0 ? 0 : 1;
    for (const z of [-0.24, 0.24]) l.push({ ...stick([m * 1.32, 0, z], [m * 1.3, 1.16, z * 0.12], 0.045, 0.035, 5 + m + z), bone: b });
  }
  l.push({ ...stick([-1.5, 1.06, 0], [0.02, 1.07, 0.0], 0.042, 0.042, 9), bone: 0 }, { ...stick([-0.02, 1.07, 0], [1.5, 1.06, 0], 0.042, 0.042, 10), bone: 1 });
  return l;
}

/** One of the scythes: its pole, and the back of its blade. */
export function scytheLines(i: number): { pole: (u: number) => P3; rib: (u: number) => P3; side: number; m: number } {
  const t = i / (SCYTHES - 1);
  const m = i % 2 ? 1 : -1;
  const side = t < 0.5 ? -1 : 1;
  const x = -1.06 + t * 2.12;
  const lean = (t - 0.5) * 1.25;
  const z = 0.075 * m;
  const top: P3 = [x + lean * 0.95, 1.88 + 0.16 * Math.cos(lean * 2.4) + span(i, -0.05, 0.05), z * 0.5];
  const long = span(i + 3, 0.84, 0.96);
  return {
    // The pole is bent like a man reaching for something: in at the hip, out at the shoulder.
    pole: through([[x - lean * 0.18, 0.02, z * 3.4], [x + lean * 0.12 - 0.05 * m, 0.52, z * 2.1], [x + lean * 0.3, 1.05, z], [x + lean * 0.62 + 0.09 * m, 1.46, z * 1.2], top]),
    // The blade sweeps out and down like a wrist giving up.
    rib: (u) => [top[0] + side * (u * long - 0.015), top[1] - 0.012 + 0.1 * Math.sin(u * 2.35) - u * u * 0.44, top[2] + 0.024 * m],
    side,
    m,
  };
}

/** Bent ash and beaten steel: both too thin for clay. */
function blades(into: Skinned, plain: boolean): void {
  const ash = timber('timberPale', 0.6);
  const steel: Skin = { ...metal('iron', 1.5), rough: 0.34, scale: 3.4 };
  const honed: Skin = { ...metal('ironWorn', 1.5), rough: 0.2, scale: 4 };
  for (let i = 0; i < SCYTHES; i++) {
    const { pole: pole1, rib, side, m } = scytheLines(i);
    const b = 2 + i;
    const o = { plain, seed: i * 3.1 };
    pole(into, pole1, (u) => 0.0235 - 0.004 * u, tinted(ash, span(i, 0.8, 1.15)), b, { ...o, sides: plain ? 4 : 9, steps: plain ? 6 : 16 });
    // Two handles, for two hands.
    for (const [u, long] of [[0.42, 0.14], [0.66, 0.13]] as const) {
      const at = pole1(u);
      pole(into, through([at, [at[0] + side * long, at[1] + 0.035, at[2] + 0.045 * m]]), (v) => 0.0145 + 0.0035 * v, tinted(ash, 0.72), b, { ...o, sides: plain ? 3 : 7, steps: plain ? 1 : 3 });
    }
    // Broad at the heel, and nothing at the point.
    const wide = (u: number): number => 0.004 + 0.094 * (1 - u ** 2.2) * (0.84 + 0.16 * Math.min(1, u * 9));
    blade(into, rib, wide, [0, 0, -side], steel, honed, b, o);
    if (!plain) {
      // Held on with a ring and a wedge.
      const at = pole1(0.965);
      const up = pole1(1);
      pole(into, through([[at[0], at[1] - 0.02, at[2] + 0.004 * m], [up[0], up[1] - 0.012, up[2] + 0.006 * m]]), () => 0.031, metal('iron', 1.1), b, { sides: 9, steps: 2, seed: i });
    }
  }
}

// ---------------------------------------------------------------- the scarecrow

export function scarecrow(): Lump[] {
  const coat = wool('indigoDeep', 1.6);
  const l: Lump[] = [
    stick([0.02, -0.1, 0], [0, 2.02, 0], 0.045, 0.04, 2, timber('bark')),
    stick([-0.92, 1.53, 0.02], [0.94, 1.6, 0], 0.034, 0.03, 3, timber('bark')),
    lump(
      hang(
        {
          rings: [[1.72, 0.12, 0.09, 0], [1.6, 0.26, 0.13, 0], [1.2, 0.22, 0.15, 0], [0.62, 0.34, 0.26, 0.02]],
          folds: [0.006, 0.07],
          count: 6,
          seed: 14,
          hem: (a) => 0.72 + 0.14 * Math.sin(a * 3) + 0.08 * Math.sin(a * 8 + 1),
          hollow: 0.95,
          thick: 0.028,
        },
        noise3,
      ),
      0,
      coat,
      0.03,
    ),
  ];
  for (const m of [-1, 1]) {
    l.push(lump(worn(limb([m * 0.16, 1.58, 0], [m * 0.76, 1.55 + (m > 0 ? 0.03 : 0), 0.01], 0.095, 0.088), 0.03, 9, m), 0, coat, 0.05));
    // Rags under each sleeve.
    l.push(lump(rough(slab([m * 0.5, 1.36, 0], [0.3, 0.17, 0.028], 0.02, [0, 0, m * 0.12]), (x, y, z) => noise3(x * 8, y * 5, z * 8) * 0.05 + Math.max(0, 1.42 - y) * Math.abs(Math.sin(x * 22)) * 0.35), 0, coat, 0.04));
  }
  const sack = worn(egg([0, 1.92, 0.02], [0.15, 0.185, 0.15]), 0.014, 9, 4);
  l.push(lump(sack, 0, wool('oat', 0.72), 0.03));
  l.push(lump(ring([0, 1.75, 0.01], 0.09, 0.085, 0.02), 0, straws('oatDark'), 0.012));
  l.push(lump(worn(drum([0.01, 2.08, 0], 0.3, 0.27, 0.022, 0.01, [0.1, 0, -0.12]), 0.03, 7, 2), 0, felted('bark', 0.8), 0.02));
  l.push(lump(worn(limb([0, 2.1, 0], [0.05, 2.3, -0.03], 0.14, 0.09), 0.02, 9, 3), 0, felted('bark', 0.85), 0.03));
  return l;
}

/** What he is full of, coming out of him at the neck and the cuffs and from under his hat, and his face. */
function stuffing(into: Skinned, plain: boolean): void {
  if (plain) return;
  let n = 0;
  const bit = (from: P3, to: P3, sag: number, out: P3): void => {
    const i = ++n * 7;
    const mid: P3 = [(from[0] + to[0]) / 2, (from[1] + to[1]) / 2 + sag, (from[2] + to[2]) / 2];
    straw(into, [from, mid, to], out, span(i, 0.018, 0.032), RAFFIA[i % 4] as Skin, span(i + 3, 0.7, 1.25), { foot: 0.45, end: 0.45 });
  };
  for (let i = 0; i < 34; i++) {
    const a = (i / 34) * Math.PI * 2 + span(i, -0.1, 0.1);
    const [c, s] = [Math.cos(a), Math.sin(a)];
    const r = span(i + 40, 0.13, 0.25);
    bit([c * 0.075, 1.765, s * 0.07 + 0.01], [c * r * 1.25, span(i + 80, 1.58, 1.72), s * r + 0.02], 0.045, [c * 0.4, 0.8, s * 0.4]);
  }
  for (const m of [-1, 1])
    for (let i = 0; i < 20; i++) {
      const a = (i / 20) * Math.PI * 2;
      const y = 1.555 + (m > 0 ? 0.03 : 0);
      bit([m * 0.74, y + Math.cos(a) * 0.045, Math.sin(a) * 0.045], [m * span(i + 3 * m + 130, 0.94, 1.12), y - 0.05 + Math.cos(a) * 0.11, Math.sin(a) * 0.11], 0.012, [m * 0.2, Math.cos(a), Math.sin(a)]);
    }
  for (let i = 0; i < 22; i++) {
    // Not in his eyes.
    const a = Math.PI * (0.78 + 1.44 * (i / 21));
    const [c, s] = [Math.cos(a), Math.sin(a)];
    bit([c * 0.12, 2.07, s * 0.12 + 0.01], [c * 0.2, span(i + 170, 1.8, 1.93), s * 0.2 + 0.01], 0.05, [c, 0.2, s]);
  }
  // Somebody took trouble over the face.
  const yarn = leather('black', 0.8);
  const on = (x: number, y: number): P3 => [x, y, 0.03 + 0.15 * Math.sqrt(Math.max(0, 1 - (x / 0.15) ** 2 - ((y - 1.92) / 0.185) ** 2))];
  const stitch = (x0: number, y0: number, x1: number, y1: number): void => pole(into, through([on(x0, y0), on((x0 + x1) / 2, (y0 + y1) / 2), on(x1, y1)]), () => 0.0085, yarn, 0, { sides: 5, steps: 4 });
  for (const m of [-1, 1]) for (const s of [-1, 1]) stitch(m * 0.057 - 0.027, 1.965 + s * 0.027, m * 0.057 + 0.027, 1.965 - s * 0.027);
  const smile = (i: number): P3 => [-0.08 + i * 0.032, 1.862 - Math.sin((i / 5) * Math.PI) * 0.034, 0];
  for (let i = 0; i < 6; i++) {
    const [x, y] = smile(i);
    stitch(x - 0.004, y + 0.017, x + 0.004, y - 0.017);
    if (i < 5) stitch(x, y, smile(i + 1)[0], smile(i + 1)[1]);
  }
}

const SLOE: Skin = { ...straws('crow', 0.9), rough: 0.42, fuzz: 0.35, scale: 4 };

/** A crow the size crows are when you are frightened, before it has any feathers. Wings are bones 1 and 2. */
export function crow(): Lump[] {
  const l: Lump[] = [
    lump(blend([egg([0, -0.005, -0.01], [0.07, 0.072, 0.15], [0.25, 0, 0]), egg([0, 0.055, 0.14], [0.05, 0.052, 0.062]), ball([0, 0.012, 0.115], 0.05)], 0.05), 0, SLOE, 0.03),
    lump(limb([0, 0.052, 0.18], [0, 0.03, 0.272], 0.026, 0.008), 0, { ...leather('black', 1.1), rough: 0.3 }, 0.012),
  ];
  for (const m of [-1, 1]) {
    l.push(lump(limb([m * 0.035, 0.028, 0.045], [m * 0.2, 0.03, 0.075], 0.034, 0.024), m < 0 ? 1 : 2, SLOE, 0.02));
    l.push(lump(limb([m * 0.2, 0.03, 0.075], [m * 0.36, 0.028, 0.088], 0.024, 0.014), m < 0 ? 1 : 2, SLOE, 0.01));
    l.push(lump(ball([m * 0.036, 0.074, 0.168], 0.0105), 0, { ...glass('goldDeep', 0.8) }, 0.002));
  }
  return l;
}

/** Its feathers, laid like slates: the long ones first, then the row that covers where they start. */
function plumage(into: Skinned, plain: boolean): void {
  if (plain) return;
  const tone = (k: number, i: number): Skin => toned(SLOE, k * (0.86 + 0.3 * rnd(i * 3.1 + 2)));
  /** Widest a third of the way from the end, and round there. */
  const round = (w: number) => (u: number): number => w * (0.42 + 0.58 * Math.sin(Math.PI * Math.min(1, u * 0.78 + 0.02))) * Math.sqrt(Math.max(0.02, 1 - Math.max(0, (u - 0.72) / 0.28) ** 2));
  const lay = (root: P3, dir: P3, length: number, w: number, bone: number, skin: Skin, tilt: number, lift = 0.02): void => {
    const end: P3 = [root[0] + dir[0] * length, root[1] + dir[1] * length, root[2] + dir[2] * length];
    const mid: P3 = [(root[0] + end[0]) / 2 + dir[2] * 0.012, (root[1] + end[1]) / 2 + lift, (root[2] + end[2]) / 2 + Math.abs(dir[0]) * 0.012];
    feather(into, through([root, mid, end]), round(w), [0, 1, 0], skin, bone, tilt);
  };
  for (const m of [-1, 1]) {
    const bone = m < 0 ? 1 : 2;
    const fingers = [0.35, 0.41, 0.43, 0.41, 0.37, 0.33, 0.29];
    fingers.forEach((length, i) => {
      const a = 0.02 + 1.3 * (i / 6) ** 0.92;
      lay([m * (0.335 - 0.012 * i), 0.026 + 0.002 * i, 0.085 - 0.004 * i], [m * Math.cos(a), 0.02, -Math.sin(a)], length, i < 4 ? 0.027 : 0.033, bone, tone(0.8, i), -m * 0.25);
    });
    for (let i = 0; i < 6; i++) {
      const a = 1.4 + 0.045 * i;
      lay([m * (0.275 - 0.04 * i), 0.034 + 0.001 * i, 0.06 - 0.003 * i], [m * Math.cos(a), -0.02, -Math.sin(a)], 0.265 - 0.012 * i, 0.034, bone, tone(0.92, i + 20), -m * 0.25);
    }
    for (let i = 0; i < 7; i++) {
      const a = 0.75 + 0.14 * i;
      lay([m * (0.35 - 0.045 * i), 0.05, 0.09 - 0.002 * i], [m * Math.cos(a), -0.06, -Math.sin(a)], 0.145, 0.03, bone, tone(1.35, i + 40), -m * 0.2, 0.01);
    }
    // And from its back, over where the wing goes in.
    for (let i = 0; i < 3; i++) lay([m * (0.03 + 0.018 * i), 0.074 - 0.01 * i, 0.075 - 0.02 * i], [m * (0.12 + 0.16 * i), -0.16, -1], 0.17, 0.034, 0, tone(1.2, i + 60), -m * 0.2, 0.014);
  }
  for (const i of [2, -2, 1, -1, 0]) lay([0.012 * i, 0.012 + 0.004 * (2 - Math.abs(i)), -0.1], [0.17 * i, -0.14, -1], 0.27 - 0.015 * Math.abs(i), 0.034, 0, tone(0.85, i + 80), i === 0 ? 0 : -Math.sign(i) * 0.15, 0.01);
}

// ---------------------------------------------------------------- fires

/** The logs of the bonfire: from the sawn end, out on the ground, to the end that is in it. */
const LOGS: readonly { a: P3; b: P3; r: number }[] = Array.from({ length: 15 }, (_, i) => {
  // Some lie flat, with their ends sticking out all round. The rest were stood up against each other to begin with.
  const flat = i < 8;
  const t = flat ? (i / 8) * Math.PI * 2 + span(i, -0.16, 0.16) : i * 2.4 + 0.3;
  const r = flat ? span(i + 2, 0.115, 0.16) : span(i + 2, 0.075, 0.115);
  const [c, s] = [Math.cos(t), Math.sin(t)];
  if (flat) {
    const out = span(i, 1.16, 1.42);
    const off = span(i + 9, -0.2, 0.2);
    return { a: [c * out - s * off, r * 0.86, s * out + c * off], b: [c * 0.2, r + span(i + 5, 0.06, 0.2), s * 0.2], r };
  }
  const out = span(i, 0.6, 0.92);
  return { a: [c * out, 0.02, s * out], b: [c * -0.08 + span(i, -0.1, 0.1), span(i + 20, 0.62, 0.95), s * -0.08], r };
});

/** Stones round it, wherever there isn't a log in the way. */
export function hearth(): Lump[] {
  const l: Lump[] = [];
  for (let i = 0; i < 22; i++) {
    const a = (i / 22) * Math.PI * 2 + span(i, -0.06, 0.06);
    const far = span(i, 1.3, 1.46);
    const [x, z] = [Math.cos(a) * far, Math.sin(a) * far];
    if (LOGS.slice(0, 8).some((g) => Math.hypot(g.a[0] - x, g.a[2] - z) < g.r + 0.19)) continue;
    l.push(lump(worn(egg([x, 0.05, z], [span(i + 1, 0.12, 0.19), 0.1, span(i + 2, 0.1, 0.16)], [0, a, 0]), 0.03, 6, i), 0, tinted(rock('stoneDark'), span(i, 0.7, 1.2)), 0.02));
  }
  return l;
}

/** Bark with furrows down it, a clean end where the saw went through, and at the other end what fires leave. */
function logs(into: Skinned, plain: boolean): void {
  LOGS.forEach(({ a, b, r }, n) => {
    const [sides, steps] = plain ? [6, 2] : [20, 11];
    const bark = timber('bark', span(n + 7, 0.95, 1.5));
    const pale = timber('timberPale', span(n + 3, 1.0, 1.3));
    const way: P3 = [b[0] - a[0], b[1] - a[1], b[2] - a[2]];
    const long = Math.hypot(...way);
    const t: P3 = [way[0] / long, way[1] / long, way[2] / long];
    const e = ((l) => [t[2] / l, 0, -t[0] / l] as P3)(Math.hypot(t[0], t[2]) || 1);
    const f: P3 = [t[1] * e[2] - t[2] * e[1], t[2] * e[0] - t[0] * e[2], t[0] * e[1] - t[1] * e[0]];
    const put = (p: P3, m: P3, c: Rgb, shade: number, glow: number, end: boolean): void => {
      into.position.push(...p);
      into.normal.push(...m);
      into.skinIndex.push(0, 0, 0, 0);
      into.skinWeight.push(1, 0, 0, 0);
      if (plain) return;
      into.color.push(...c);
      into.surf.push(...(end ? [laid(LAYER.wood, e), 2.6, 0.8, 0.05] : [laid(LAYER.wood, t), 1.5, 0.92, 0.12]));
      into.bake.push(shade, glow);
    };
    const mid = (u: number): P3 => {
      const sag = 0.05 * Math.sin(u * Math.PI) * span(n + 30, -1, 1);
      return [a[0] + way[0] * u + e[0] * sag, a[1] + way[1] * u, a[2] + way[2] * u + e[2] * sag];
    };
    const base = into.position.length / 3;
    for (let i = 0; i <= steps; i++) {
      const u = i / steps;
      const c = mid(u);
      // Black from about half way in, and thinner for it.
      const burnt = Math.min(1, Math.max(0, (u - span(n + 40, 0.24, 0.42)) / 0.26));
      const thick = r * (1.04 - 0.14 * u - 0.24 * burnt * u) * (i === 0 ? 0.985 : 1);
      for (let k = 0; k < sides; k++) {
        const w = (k / sides) * Math.PI * 2;
        const [cw, sw] = [Math.cos(w), Math.sin(w)];
        // Furrows: close together going round it, and long going along.
        const deep = Math.abs(noise3(cw * 2.6 + n * 3, sw * 2.6, u * long * 1.7 + n));
        const knob = Math.max(0, noise3(cw * 1.1 + n, sw * 1.1 + 5, u * long * 2.4 + n * 7) - 0.28);
        const q = thick * (0.93 + 0.34 * deep + 0.5 * knob);
        const m: P3 = [e[0] * cw + f[0] * sw, e[1] * cw + f[1] * sw, e[2] * cw + f[2] * sw];
        const tone = 0.5 + 1.7 * deep;
        // The ones that stand in it are alight to the tips.
        const lit = n >= 8 ? Math.min(1, Math.max(0, (u - 0.5) / 0.4)) * Math.max(0.25, 0.85 - deep * 1.6) : 0;
        const hot = Math.max(lit, burnt > 0.3 && u < 0.98 ? Math.max(0, 0.26 - deep) * 3.2 * Math.min(1, (burnt - 0.3) * 2) : 0);
        const col = [0, 1, 2].map((x) => ((bark.color[x] as number) * tone * (1 - burnt) + ([0.02, 0.018, 0.017][x] as number) * burnt) * (1 - hot) + ([0.5, 0.075, 0.012][x] as number) * hot) as unknown as Rgb;
        put([c[0] + m[0] * q, c[1] + m[1] * q, c[2] + m[2] * q], m, col, 0.66 + 0.5 * deep, hot * 7, false);
      }
    }
    for (let i = 0; i < steps; i++)
      for (let k = 0; k < sides; k++) {
        const p = base + i * sides + k;
        const s = base + i * sides + ((k + 1) % sides);
        into.index.push(p, s, p + sides, s, s + sides, p + sides);
      }
    // The end of it: the bark, a dark line, and then years, each a little paler than it ought to be.
    const back: P3 = [-t[0], -t[1], -t[2]];
    // The fire is behind it, but there is light coming back up off the ground all round.
    const GLIM = 0.42;
    const sawn = (k: number): Rgb => [(pale.color[0] as number) * k * 1.25, (pale.color[1] as number) * k * 0.92, (pale.color[2] as number) * k * 0.55];
    const rings = plain ? [] : [[0.95, 0.34], [0.9, 1.12], [0.76, 0.98], [0.64, 0.7], [0.6, 1.08], [0.44, 0.94], [0.36, 0.68], [0.32, 1.04], [0.16, 0.86]] as const;
    let from = base;
    const c = mid(0);
    for (const [k0, tone] of rings) {
      const at = into.position.length / 3;
      for (let k = 0; k < sides; k++) {
        const w = (k / sides) * Math.PI * 2;
        const [cw, sw] = [Math.cos(w), Math.sin(w)];
        const q = k0 * r * (0.96 + 0.22 * Math.abs(noise3(cw * 2.6 + n * 3, sw * 2.6, n)) * k0 + 0.05 * noise3(cw + n, sw, k0 * 3));
        const out = 0.004 + 0.012 * (1 - k0) + 0.004 * noise3(cw * 3 + n, sw * 3, k0 * 4);
        const dirt = 0.82 + 0.4 * noise3(cw * 1.4 + n, sw * 1.4, k0 + 2);
        put([c[0] + (e[0] * cw + f[0] * sw) * q + back[0] * out, c[1] + (e[1] * cw + f[1] * sw) * q + back[1] * out, c[2] + (e[2] * cw + f[2] * sw) * q + back[2] * out], back, sawn(tone * dirt), 0.96, GLIM, true);
      }
      for (let k = 0; k < sides; k++) into.index.push(from + k, at + k, from + ((k + 1) % sides), from + ((k + 1) % sides), at + k, at + ((k + 1) % sides));
      from = at;
    }
    for (const [ring, centre, m, flip] of [[from, mid(0), back, false], [base + steps * sides, mid(1), t, true]] as const) {
      const tip = into.position.length / 3;
      const out = flip ? r * 0.3 : 0.016;
      put([centre[0] + m[0] * out, centre[1] + m[1] * out, centre[2] + m[2] * out], m, flip ? (n >= 8 ? [0.5, 0.12, 0.02] : [0.02, 0.018, 0.017]) : sawn(0.7), 0.9, flip ? (n >= 8 ? 5 : 0) : GLIM, !flip);
      for (let k = 0; k < sides; k++) into.index.push(...(flip ? [ring + k, ring + ((k + 1) % sides), tip] : [ring + ((k + 1) % sides), ring + k, tip]));
    }
  });
}

export function brazier(): Lump[] {
  const iron = metal('iron', 0.95);
  const l: Lump[] = [];
  for (let i = 0; i < 3; i++) {
    const a = i * 2.094 + 0.5;
    l.push(...path([[Math.cos(a) * 0.4, 0, Math.sin(a) * 0.4], [Math.cos(a) * 0.24, 0.42, Math.sin(a) * 0.24], [Math.cos(a) * 0.3, 0.74, Math.sin(a) * 0.3]], 0.028, 0.026, iron, 0.012, 0, i));
  }
  for (const [y, r] of [[0.58, 0.25], [0.78, 0.32], [1.0, 0.37]] as const) l.push(lump(ring([0, y, 0], r, r, 0.022), 0, iron, 0.012));
  for (let i = 0; i < 12; i++) {
    const a = (i / 12) * Math.PI * 2;
    l.push(lump(limb([Math.cos(a) * 0.24, 0.56, Math.sin(a) * 0.24], [Math.cos(a) * 0.39, 1.08, Math.sin(a) * 0.39], 0.016, 0.014), 0, iron, 0.01));
  }
  l.push(lump(drum([0, 0.56, 0], 0.24, 0.24, 0.02, 0.01), 0, iron, 0.01));
  for (let i = 0; i < 12; i++) l.push(lump(worn(ball([span(i, -0.19, 0.19), 0.68 + span(i + 4, 0, 0.16), span(i + 8, -0.19, 0.19)], span(i + 3, 0.07, 0.1)), 0.02, 9, i), 0, timber('black', 1.4), 0.008));
  return l;
}

export function lantern(): Lump[] {
  const iron = metal('iron', 1.05);
  const l: Lump[] = [
    lump(drum([0, 0.03, 0], 0.175, 0.155, 0.03, 0.01), 0, iron, 0.012),
    lump(drum([0, 0.44, 0], 0.16, 0.06, 0.055, 0.01), 0, iron, 0.012),
    lump(drum([0, 0.515, 0], 0.05, 0.035, 0.03, 0.008), 0, iron, 0.012),
    lump(ring([0, 0.6, 0], 0.075, 0.075, 0.011, X), 0, iron, 0.006),
    lump(drum([0, 0.08, 0], 0.035, 0.03, 0.05, 0.01), 0, { ...wool('linen'), layer: 'clay', fuzz: 0.1 }, 0.01),
  ];
  for (let i = 0; i < 4; i++) {
    const a = (i / 4) * Math.PI * 2 + 0.785;
    l.push(lump(limb([Math.cos(a) * 0.14, 0.05, Math.sin(a) * 0.14], [Math.cos(a) * 0.14, 0.4, Math.sin(a) * 0.14], 0.012, 0.012), 0, iron, 0.006));
  }
  return l;
}

/** Two rings of bent ash and a brass screw, for holding cloth while it is worked. It faces +z. */
export function hoop(): Lump[] {
  const ash = timber('timberPale', 1.25);
  const brass = metal('gold', 1.15);
  return [
    lump(rough(ring([0, 0, 0], 0.535, 0.535, 0.026, X), (x, y, z) => fbm3(x * 9, y * 9, z * 9, 2) * 0.005), 0, ash, 0.004),
    lump(ring([0, 0, 0.022], 0.5, 0.5, 0.017, X), 0, timber('timber', 1.2), 0.004),
    lump(slab([-0.034, 0.572, 0], [0.014, 0.034, 0.03], 0.008), 0, brass, 0.006),
    lump(slab([0.034, 0.572, 0], [0.014, 0.034, 0.03], 0.008), 0, brass, 0.006),
    lump(limb([-0.11, 0.585, 0], [0.085, 0.585, 0], 0.012, 0.012), 0, brass, 0.004),
    lump(drum([0.115, 0.585, 0], 0.026, 0.026, 0.02, 0.006, [0, 0, Math.PI / 2]), 0, brass, 0.004),
  ];
}

// ---------------------------------------------------------------- the rest of the country

/** Not a toy's green. The harvest is in, and there is as much brown in it as there is anything else. */
const leafOf = (kind: number): Skin => ({ ...felted('moss'), color: kind === 1 ? mixTint('mossDark', 'earth', 0.3, 0.72) : mixTint('moss', 'stubbleDark', kind === 2 ? 0.55 : 0.35, kind === 2 ? 0.52 : 0.58) });
/** Up the middle of a poplar. */
const spine = (u: number): P3 => [0.2 * Math.sin(u * 3.4), 1.55 + u * 3.75, 0.13 * Math.sin(u * 5.1 + 0.6)];

/** What a tree is before it has a trunk: combed wool, in lumps, with dark creases between them. */
export function tree(kind: number): Lump[] {
  const leaf = leafOf(kind);
  const l: Lump[] = [];
  if (kind === 1) {
    // A poplar is one long twist, pulled up to a point and never quite upright.
    const wide = (u: number): number => 0.23 + 0.64 * Math.max(0, Math.sin(Math.PI * (0.2 + 0.8 * u) ** 0.75)) ** 0.85;
    for (let i = 0; i < 9; i++) {
      const u = i / 8;
      const r = wide(u);
      l.push(lump(rough(egg(spine(u), [r, 0.72 - 0.16 * u, r]), (x, y, z) => noise3(x * 2.4 + i, y * 1.3, z * 2.4) * 0.12), 0, tinted(leaf, span(i, 0.8, 1.1)), 0.14));
    }
    // And every branch of it going the same way as all the others.
    for (let i = 0; i < 17; i++) {
      const u = ((i + 0.4) / 17) * 0.9;
      const a = i * 2.4;
      const [x, y, z] = spine(u);
      const [r, k] = [wide(u), 0.55 + 0.6 * wide(u)];
      const [c, s] = [Math.cos(a), Math.sin(a)];
      l.push(lump(limb([x + c * r * 0.62, y - 0.42 * k, z + s * r * 0.62], [x + c * r * 0.66, y + 0.62 * k, z + s * r * 0.66], 0.3 * k, 0.15 * k), 0, tinted(leaf, span(i + 30, 0.86, 1.25)), 0.07));
    }
    return l;
  }
  // An oak, or something like one: a crown in three rounds, each lump with its own mind about where the light is.
  const rounds = kind === 0 ? [[7, 1.5, 2.35, 0.92], [5, 1.05, 3.35, 0.95], [1, 0.1, 4.15, 0.95]] : [[6, 1.35, 1.95, 0.8], [4, 0.75, 2.8, 0.85], [1, 0.15, 3.35, 0.7]];
  rounds.forEach(([n, out, y, r], j) => {
    for (let i = 0; i < (n as number); i++) {
      const s = j * 20 + i + kind * 50;
      const a = (i / (n as number)) * Math.PI * 2 + j * 0.7 + span(s, -0.25, 0.25);
      const d = (out as number) * span(s + 3, 0.72, 1.16);
      const size = (r as number) * span(s + 7, 0.8, 1.16);
      l.push(lump(rough(egg([Math.cos(a) * d, (y as number) + span(s + 5, -0.22, 0.22), Math.sin(a) * d], [size, size * 0.86, size]), (x, y2, z) => noise3(x * 1.9 + s, y2 * 1.9, z * 1.9) * 0.14), 0, tinted(leaf, span(s + 9, 0.74, 1.2)), 0.1));
    }
  });
  return l;
}

/** How many of them there are on each. */
const LEAVES = [980, 860, 760];

/** And with one: a trunk that goes down into the ground however steep it is, and loose ends all over the wool. */
function planted(kind: number): NonNullable<Plan['thin']> {
  return (into, plain) => {
    const crown = into.position.length / 3;
    const bark = timber('bark', 0.5);
    const up = kind === 1 ? 2.2 : kind === 0 ? 2.6 : 2.1;
    const lean = kind === 0 ? 0.28 : kind === 2 ? -0.22 : 0.05;
    pole(into, through([[lean * 0.4, -1.3, 0], [0, 0, 0], [lean, up * 0.5, 0.08], [lean * 0.5, up, 0]]), (u) => (kind === 1 ? 0.13 : 0.19) + 0.3 * Math.exp(-Math.abs(u - 0.3) * 13), bark, 0, { sides: 7, steps: 8, plain, seed: kind * 3 });
    // The point of it, which is too fine to be sculpted with the rest.
    if (kind === 1) pole(into, through([spine(0.94), spine(1.08), [0.02, 6.05, -0.1], [0.11, 6.62, -0.04]]), (u) => 0.012 + 0.27 * (1 - u) ** 0.8, leafOf(1), 0, { sides: 7, steps: 6, plain, seed: 5 });
    if (kind !== 1)
      for (const m of [0, 1, 2]) {
        const a = m * 2.1 + kind;
        pole(into, through([[lean * 0.9, up * 0.42, 0.05], [lean * 0.6 + Math.cos(a) * 0.45, up * 0.72, Math.sin(a) * 0.45], [Math.cos(a) * 0.95, up * 1.02, Math.sin(a) * 0.95]]), (u) => 0.12 - 0.06 * u, bark, 0, { sides: 5, steps: 4, plain, seed: m });
      }
    if (plain) return [];
    const leaves: number[] = [];
    // Leaves, cut out of felt and sewn on by the stalk: each lies on the ones below it, and only the tip of it is loose.
    const many = LEAVES[kind] as number;
    const turning = [mixTint('stubbleDark', 'moss', 0.3, 0.95), mixTint('goldDeep', 'moss', 0.45, 0.85), mixTint('goldDeep', 'bark', 0.4, 0.9)] as const;
    let top = -9;
    for (let v = 0; v < crown; v++) top = Math.max(top, into.position[v * 3 + 1] as number);
    for (let i = 0; i < many; i++) {
      const k = i * 9 + kind * 4001;
      const v = Math.min(crown - 1, Math.floor(((i + hash(k)) / many) * crown));
      const [px, py, pz] = [0, 1, 2].map((o) => into.position[v * 3 + o]) as [number, number, number];
      let [nx, ny, nz] = [0, 1, 2].map((o) => into.normal[v * 3 + o]) as [number, number, number];
      const under = ny < -0.62;
      // On an oak they hang, and on a poplar they are all pulled up the same way.
      const l = Math.hypot(nx, nz) || 1;
      const aside = span(k + 1, -0.85, 0.85) * (kind === 1 ? 0.4 : 1);
      const fall = kind === 1 ? 1 : -1;
      const d: P3 = [(-nz / l) * aside + (ny > 0.8 ? (nx / l) * 0.8 : 0), fall, (nx / l) * aside + (ny > 0.8 ? (nz / l) * 0.8 : 0)];
      // The very top of a poplar is nothing but leaves.
      const last = kind === 1 && py > top - 0.42;
      if (last) [nx, ny, nz] = [nx / l, 0.12, nz / l];
      const into_ = d[0] * nx + d[1] * ny + d[2] * nz;
      const t = last ? [nx * 0.12 + d[0] * 0.25, 1, nz * 0.12 + d[2] * 0.25] : [d[0] - nx * into_, d[1] - ny * into_, d[2] - nz * into_];
      const tl = Math.hypot(t[0] as number, t[1] as number, t[2] as number) || 1;
      const [tx, ty, tz] = t.map((c) => c / tl) as [number, number, number];
      const s: P3 = [ny * tz - nz * ty, nz * tx - nx * tz, nx * ty - ny * tx];
      const long = under ? 0 : span(k + 2, 0.3, 0.52) * (kind === 1 ? 0.86 : 1);
      const wide = long * span(k + 3, 0.22, 0.3);
      const roll = span(k + 4, -0.3, 0.3);
      const at = (u: number, w: number, up: number): P3 => [px + tx * long * u + s[0] * w + nx * up, py + ty * long * u + s[1] * w + ny * up, pz + tz * long * u + s[2] * w + nz * up];
      const lift = span(k + 5, 0.07, 0.18);
      const base = into.position.length / 3;
      const old = hash(k + 6);
      const dye = old > (kind === 1 ? 0.92 : 0.8) ? (turning[i % 3] as Rgb) : null;
      const own = span(k + 7, 0.75, 1.45);
      const bend = span(k + 8, -0.12, 0.12) * long;
      // The stalk; round one side to the tip; and round the other.
      ([[0, 0, -0.03, 0.55], [0.3, wide, 0.012 + roll * wide, 0.72], [0.66, wide * 0.78 + bend * 0.6, 0.04 + roll * wide, 1], [1, bend, lift, 1.18], [0.66, -wide * 0.78 + bend * 0.6, 0.04 - roll * wide, 1], [0.3, -wide, 0.012 - roll * wide, 0.72]] as const).forEach(([u, w, up, lit], j) => {
        const q = at(u, w, up);
        const side = (j === 0 || j === 3 ? 0 : j < 3 ? 0.55 : -0.55) + roll;
        const n: P3 = [nx + s[0] * side + tx * 0.2, ny + s[1] * side + ty * 0.2, nz + s[2] * side + tz * 0.2];
        const m = Math.hypot(...n) || 1;
        into.position.push(...q);
        into.normal.push(n[0] / m, n[1] / m, n[2] / m);
        const tone = own * (j === 0 ? 0.7 : j === 3 ? 1.2 : 1);
        for (const o of [0, 1, 2]) into.color.push((dye ? (dye[o] as number) : (into.color[v * 3 + o] as number)) * tone);
        for (const o of [0, 1, 2, 3]) into.surf.push(into.surf[v * 4 + o] as number);
        into.bake.push(Math.min(1, (0.3 + 0.7 * (into.bake[v * 2] as number)) * lit), 0);
        into.skinIndex.push(0, 0, 0, 0);
        into.skinWeight.push(1, 0, 0, 0);
      });
      // Folded down the middle. (Nothing is sewn on underneath, where nobody would see it but the sheep.)
      if (under) continue;
      into.index.push(base, base + 3, base + 2, base, base + 2, base + 1, base, base + 5, base + 4, base, base + 4, base + 3);
      leaves.push(base);
    }
    // Nobody mows round the foot of a tree, and nothing much sees the sun there either.
    const long = felted('mossDark', 1);
    for (let i = 0; i < 30; i++) {
      const s = i * 5 + kind * 170;
      const a = (i / 30) * Math.PI * 2 * 3 + span(s, -0.5, 0.5);
      const d = 0.14 + 0.95 * hash(s + 1) ** 1.3;
      const [c, z] = [Math.cos(a), Math.sin(a)];
      const [x0, z0] = [lean * 0.12 + c * d, z * d];
      const up = (0.55 - 0.3 * d) * span(s + 2, 0.7, 1.35);
      const out = span(s + 3, 0.04, 0.26);
      straw(into, [[x0, -0.6, z0], [x0 + c * out * 0.35, up * 0.45, z0 + z * out * 0.35], [x0 + c * out, up, z0 + z * out]], [c * 0.5, 0.75, z * 0.5], span(s + 4, 0.1, 0.17), long, 0.4 + 0.65 * d, { foot: 0.35, end: 0.12 });
    }
    return leaves;
  };
}

/** Where the road goes over the river. Half the size it should be, to fit the bench it was made on. */
export function bridge(): Lump[] {
  const back = (x: number): number => 0.15 + 1.35 * Math.max(0, 1 - (x / 4.7) ** 2);
  const body: Field = (x, y, z) => smax(y - back(x), smax(Math.abs(z) - 1.02, Math.abs(x) - 4.7, 0.1), 0.06) * 0.8;
  const arch: Field = (x, y) => Math.hypot(x, (y + 0.15) * 1.15) - 1.12;
  const side: Field = (x, y, z) => smax(Math.abs(y - back(x) - 0.12) - 0.2, smax(Math.abs(Math.abs(z) - 0.96) - 0.12, Math.abs(x) - 4.5, 0.06), 0.06) * 0.8;
  const chip = (x: number, y: number, z: number): number => noise3(x * 2.6, y * 2.6, z * 2.6) * 0.07;
  return [lump(rough(without(body, arch, 0.05), chip), 0, rock('stone', 0.9), 0.04), lump(rough(side, chip), 0, rock('stonePale', 0.8), 0.04)];
}

/** What was brought to the harvest supper before it stopped being a supper. */
export function supper(): Lump[] {
  const l: Lump[] = [];
  const oak = timber('timberPale', 0.8);
  for (let i = 0; i < 3; i++) l.push(plank([0, 0.76, -0.24 + i * 0.24], [1.05, 0.026, 0.11], i, undefined, oak));
  for (const m of [-1, 1]) for (const z of [-0.28, 0.28]) l.push(stick([m * 0.86, 0, z], [m * 0.74, 0.74, z * 0.3], 0.035, 0.03, m + z, oak));
  l.push(lump(worn(limb([-0.62, 0.84, 0.02], [-0.6, 1.08, 0.02], 0.105, 0.06), 0.008, 10, 1), 0, { ...rock('madder', 0.6), layer: 'clay', rough: 0.35 }, 0.02));
  l.push(lump(ring([-0.5, 0.95, 0.02], 0.06, 0.07, 0.016, X), 0, { ...rock('madder', 0.6), layer: 'clay', rough: 0.35 }, 0.012));
  for (let i = 0; i < 4; i++) l.push(lump(drum([-0.22 + i * 0.21, 0.835, span(i, -0.2, 0.2)], 0.045, 0.05, 0.05, 0.01), 0, { ...rock('stonePale', 0.8), layer: 'clay', rough: 0.4 }, 0.006));
  l.push(lump(worn(egg([0.62, 0.86, 0.04], [0.19, 0.1, 0.13]), 0.02, 12, 3), 0, { ...rock('goldDeep', 1.1), layer: 'clay', rough: 0.8 }, 0.01));
  // Turnips, one with a face cut in it.
  for (let i = 0; i < 6; i++) {
    const c: P3 = [1.35 + span(i, -0.28, 0.28), 0.14 + (i > 3 ? 0.2 : 0), span(i + 4, -0.26, 0.26)];
    l.push(lump(worn(egg(c, [0.16, 0.145, 0.16]), 0.014, 9, i), 0, { ...rock(i % 2 ? 'madder' : 'linen', 0.85), layer: 'clay', rough: 0.6 }, 0.012));
    l.push(lump(limb([c[0], c[1] + 0.12, c[2]], [c[0] + 0.03, c[1] + 0.24, c[2]], 0.03, 0.014), 0, felted('moss', 0.8), 0.02));
  }
  return l;
}

export function barrel(): Lump[] {
  const oak = timber('timber', 0.85);
  const staves: Field = rough(
    (x, y, z) => Math.hypot(x, z) - 0.34 + 0.14 * ((y - 0.46) / 0.46) ** 2 * 0.62,
    (x, _y, z) => 0.012 * Math.max(0, Math.abs(Math.sin(Math.atan2(x, z) * 7)) < 0.12 ? 1 : 0),
  );
  const body: Field = (x, y, z) => smax(staves(x, y, z), Math.abs(y - 0.46) - 0.46, 0.03);
  return [
    lump(without(body, drum([0, 0.93, 0], 0.22, 0.22, 0.05, 0.01), 0.01), 0, oak, 0.01),
    ...[0.12, 0.34, 0.6, 0.82].map((y) => lump(over(body, 0.012, (_x, py) => Math.abs(py - y) - 0.024, 0.008), 0, metal('iron'), 0.004)),
  ];
}

/** A tuft of felt grass and one of cut corn, to be planted by the thousand. */
export function stone(kind: number): Lump[] {
  return [lump(worn(egg([0, 0.05, 0], [0.16, 0.1, 0.13], [0.1, kind, 0.1]), 0.05, 6, kind * 3), 0, rock('stone', 0.85), 0.02)];
}

interface Plan {
  make: () => Lump[];
  /** Whatever on it is too thin for clay. If there are leaves on it, it says where each of them starts. */
  thin?: (into: Skinned, plain: boolean) => readonly number[] | void;
  cell: number;
  /** Half the size of the box it fits in, for small things. */
  box?: number;
  /** Or the box itself. */
  room?: { min: P3; max: P3 };
  /** Whatever the weather has done to the colour of it. */
  tone?: (p: P3, n: P3, color: [number, number, number]) => void;
}

/** Something with no clay in it at all. */
const drawn = (thin: Plan['thin']): Plan => ({ make: () => [], thin, cell: 0.2, box: 0.4 });

/** Room for a tree to grow in. */
const GROWN = { min: [-3.4, 0.2, -3.4] as P3, max: [3.4, 6.7, 3.4] as P3 };
const ROUNDED = { min: [-2.4, 0.9, -2.4] as P3, max: [2.4, 3.9, 2.4] as P3 };

/** The same thing, longer. */
const stretched = (thin: NonNullable<Plan['thin']>, k: number): NonNullable<Plan['thin']> => (into, plain) => {
  const from = into.position.length;
  thin(into, plain);
  for (let i = from; i < into.position.length; i += 3) {
    into.position[i] = (into.position[i] as number) * k;
    const n = [(into.normal[i] as number) / k, into.normal[i + 1] as number, into.normal[i + 2] as number];
    const l = Math.hypot(...n) || 1;
    for (const o of [0, 1, 2]) into.normal[i + o] = (n[o] as number) / l;
  }
};

/** And the same again the other way about, for a wall that people stand on both sides of. */
const bothWays = (thin: NonNullable<Plan['thin']>, off: number): NonNullable<Plan['thin']> => (into, plain) => {
  if (plain) return thin(into, plain);
  for (const m of [1, -1]) {
    const from = into.position.length;
    thin(into, plain);
    for (let i = from; i < into.position.length; i += 3) {
      into.position[i] = (into.position[i] as number) * m;
      into.position[i + 2] = ((into.position[i + 2] as number) + off) * m;
      into.normal[i] = (into.normal[i] as number) * m;
      into.normal[i + 2] = (into.normal[i + 2] as number) * m;
    }
  }
};

const ALL = {
  wain: { make: wain, cell: 0.06 },
  hay: { make: hay, thin: hayEnds, cell: 0.1 },
  bale: { make: bale, thin: baleEnds, cell: 0.065, box: 1 },
  thorn: { make: thorn, thin: tines, cell: 0.058 },
  gable: { make: () => gable(courses(3.45, 5.8, 0.27, 9, edge, 1.35)), thin: gableWood, cell: 0.09 },
  wall0: { make: () => [], thin: wall(0), cell: 0.2 },
  wall1: { make: () => [], thin: wall(1), cell: 0.2 },
  wall2: { make: () => [], thin: wall(2), cell: 0.2 },
  gatepost: { make: gatepost, cell: 0.055, box: 2.2 },
  gate: { make: gate, thin: bars, cell: 0.04, box: 2.7 },
  scythes: { make: scythes, thin: blades, cell: 0.04, box: 2.6 },
  scarecrow: { make: scarecrow, thin: stuffing, cell: 0.034, box: 2.6 },
  stook: { make: stook, thin: stookEnds, cell: 0.07, box: 1.6 },
  crow: { make: crow, thin: plumage, cell: 0.032, box: 0.6 },
  logs: { make: hearth, thin: logs, cell: 0.055, box: 1.72 },
  brazier: { make: brazier, cell: 0.032, box: 1.4 },
  lantern: { make: lantern, cell: 0.021, box: 0.8 },
  hoop: { make: hoop, cell: 0.017, box: 0.72 },
  tree0: { make: () => tree(0), thin: planted(0), cell: 0.28, room: GROWN },
  tree1: { make: () => tree(1), thin: planted(1), cell: 0.19, room: { min: [-1.7, 0.2, -1.7], max: [1.7, 6.7, 1.7] } },
  tree2: { make: () => tree(2), thin: planted(2), cell: 0.28, room: GROWN },
  bridge: { make: bridge, cell: 0.17 },
  supper: { make: supper, cell: 0.042, box: 2 },
  barrel: { make: barrel, cell: 0.045, box: 1.2 },
  stone: { make: () => stone(1), cell: 0.045, box: 0.5 },
  // Slubwater. All of it is made where it stands.
  townwall: drawn(townWall),
  leafL: drawn(gateLeaf(1)),
  leafR: drawn(gateLeaf(-1)),
  inn: drawn(inn),
  innsign: drawn(innSign),
  yard: drawn(yard),
  yarddoor: drawn(yardDoor),
  cottage: drawn(cottage),
  cotback: drawn(cottageBack),
  cotroom: drawn(cottageRoom),
  cotdoor: drawn(cottageDoor),
  laidbowl: drawn(laidBowl),
  laidspoon: drawn(laidSpoon),
  bench: drawn(bench),
  quay: drawn(quay),
  landing: drawn(landing),
  port: drawn(portcullis),
  portframe: drawn(portFrame),
  portlog: drawn(portLog),
  breadboat: drawn(breadBoat),
  well: drawn(clutter.well),
  signpost: drawn(clutter.signpost),
  linepost: drawn(clutter.linePost),
  washing: drawn(clutter.washing),
  handcart: drawn(clutter.handcart),
  mooring: drawn(clutter.mooring),
  creel: drawn(clutter.creel),
  net: drawn(clutter.netOnRail),
  trestle: drawn(clutter.trestleBoat),
  lamplow: drawn(clutter.stump(0.47, 0.17, true)),
  lamphigh: drawn(clutter.lampPost(1.15)),
  lampcart: drawn(clutter.lampPost(1.75)),
  cage: drawn(clutter.cage),
  gatelamp: drawn(clutter.gateLamp),
  stump: drawn(clutter.stump(0.46, 0.2, false)),
  keg: drawn(clutter.keg),
  jars: drawn(clutter.jars),
  hearthring: drawn(clutter.hearthRing),
  pedlar: drawn(clutter.pedlarCart),
  tollhut: drawn(clutter.tollHut),
  keelup: drawn(clutter.keelUp(1.7, 0.62, 0.72, timber('slate', 0.5), timber('stubbleDark', 0.9))),
  stonebridge: drawn(clutter.stoneBridge),
  stake: drawn(clutter.stake),
  spilt: drawn(clutter.spiltStraw),
  log: drawn(clutter.log(2.05, 0.215)),
  rack: drawn(clutter.rack),
  flagon: drawn(clutter.flagon),
  sheep: drawn(sheep),
  goat: drawn(goat),
  goatslung: drawn(goatSlung),
  ...(Object.fromEntries(HELD.map((k) => [k, drawn(held(k))])) as Record<Held, Plan>),
  // And the village on the hill.
  foundry: drawn(thrums.foundry),
  tholes: drawn(thrums.tholes),
  bakery: drawn(thrums.bakery),
  orrices: drawn(thrums.orrices),
  hens: drawn(thrums.hens),
  swithins: drawn(thrums.swithins),
  empty: drawn(thrums.empty),
  yardwall0: drawn(bothWays(stretched(wall(0), (YARD_WALL[0].half + 0.02) / WALL.wide), 0.07)),
  yardwall1: drawn(bothWays(stretched(wall(1), (YARD_WALL[1].half + 0.02) / WALL.wide), 0.07)),
  cart: drawn(thrums.cart),
  cartwheel: drawn(thrums.cartWheel),
  coop: drawn(thrums.coop),
  feast: drawn(thrums.feast),
  hogshead: drawn(thrums.hogshead),
  settle: drawn(thrums.settle),
  bellframe: drawn(thrums.bellFrame),
  bell: drawn(thrums.theBell),
  fellbell: drawn(thrums.fellBell),
  wedge: drawn(thrums.wedge),
  homegate: drawn(thrums.homeGate),
  flags: drawn(thrums.flags),
  apple0: { make: () => thrums.appleCrown(0), thin: thrums.appleTree(0), cell: 0.27, room: ROUNDED },
  apple1: { make: () => thrums.appleCrown(1), thin: thrums.appleTree(1), cell: 0.27, room: ROUNDED },
  ladder: drawn(thrums.ladder),
  basket: drawn(thrums.basket),
  hen: drawn(thrums.hen(false)),
  henflap: drawn(thrums.hen(true)),
  jetty: drawn(thrums.jettyEast),
  jettywest: drawn(thrums.jettyWest),
  ferry: drawn(thrums.ferry),
  ferryrope: drawn(thrums.ferryRope),
  // Up the hill, and over the other side of it.
  northcrag: { make: heights.northCrag, cell: 0.27, room: heights.NORTH_ROOM, tone: heights.weathered },
  southcrag: { make: heights.southCrag, cell: 0.24, room: heights.SOUTH_ROOM, tone: heights.weathered },
  boulder0: { make: () => heights.boulders(3), cell: 0.085, box: 2.2, tone: heights.weathered },
  boulder1: { make: () => heights.boulders(41), cell: 0.085, box: 2.2, tone: heights.weathered },
  cairn: drawn(heights.cairn),
  hut: drawn(heights.hut),
  oldgate: drawn(heights.oldGate),
  dray: { make: heights.drayWool, thin: heights.dray, cell: 0.062, box: 2.6 },
  stool: drawn(heights.stool),
  hem0: drawn(heights.hem0),
  hem1: drawn(heights.hem1),
  hem2: drawn(heights.hem2),
  hurdle: drawn(heights.hurdle),
  leftboot: { make: heights.leftBoot, cell: 0.017, box: 0.8 },
  piedish: { make: heights.pieDish, cell: 0.017, box: 0.85 },
  fold: drawn(heights.fold),
  trough: drawn(heights.trough),
  lamb: drawn(lamb),
  lambheld: drawn(lambHeld),
  // Low Carding, on a market day.
  countwall: drawn(market.countingWall),
  countstool: drawn(market.countingStool),
  stage: drawn(market.stage),
  backcloth: drawn(market.backcloth),
  canvasmoon: drawn(market.canvasMoon),
  shears: drawn(market.shearRack),
  stagehorns: drawn(market.stageHorns),
  stall: drawn(market.woolStall),
  woolbale: { make: market.woolBale, cell: 0.026, box: 0.8 },
  woolhouse: drawn(market.woolHouse),
  lowhouse: drawn(market.lowHouse),
  lowinn: drawn(market.lowInn),
  fairflags: drawn(market.fairFlags),
  fairlitter: drawn(market.fairLitter),
  maypost: drawn(market.mayPost),
  // Tenter, and what is out along the road.
  citygate: drawn(city.cityGate),
  clothhall: drawn(city.clothHall),
  tallone: drawn(city.tallOne),
  talltwo: drawn(city.tallTwo),
  tallthree: drawn(city.tallThree),
  otherstreets: drawn(city.otherStreets),
  tallhers: drawn(city.tallHers),
  tenterframe: drawn(city.tenterFrame),
  plinth: { make: city.plinthBoots, thin: city.plinth, cell: 0.034, room: { min: [-1.1, 1.05, -1.1], max: [1.1, 2.7, 1.1] } },
  coatstall: drawn(city.coatStall),
  teethstall: drawn(city.teethStall),
  clerksdesk: drawn(city.clerksDesk),
  theirbanner: drawn(city.theirBanner),
  stoodsign: drawn(city.stoodSign),
  herroom: drawn(city.herRoom),
  plainchair: drawn(city.plainChair),
  chairrope: drawn(city.chairRope),
  chairfreed: drawn(city.chairFreed),
  hershutter: drawn(city.herShutter),
  herleaf: drawn(city.herLeaf),
  // Marl's bench.
  clayroom: drawn(bench_.clayroom),
  claywheel: { make: bench_.slop, thin: bench_.claywheel, cell: 0.0072, room: { min: [-0.46, 0.44, -0.46], max: [0.46, 0.5, 0.46] } },
  clayleft: { make: bench_.leftovers, cell: 0.0095, room: { min: [-0.86, 0.41, -0.4], max: [0.86, 0.56, 0.34] } },
  clayrack: drawn(bench_.clayrack),
  claylamp: drawn(bench_.claylamp),
  claypit: drawn(bench_.claypit),
  clayladle: drawn(bench_.clayladle),
} as const satisfies Record<string, Plan>;

export type ThingName = keyof typeof ALL;
export const THINGS = Object.keys(ALL) as ThingName[];
/** What is in the field, which is wanted first, and what isn't wanted until she has left it. */
export const NEAR = THINGS.slice(0, THINGS.indexOf('townwall'));
export const FAR = THINGS.slice(NEAR.length, THINGS.indexOf('foundry'));
/** And what is only wanted by somebody who hasn't left home yet. */
export const HOME = THINGS.slice(NEAR.length + FAR.length, THINGS.indexOf('northcrag'));
/** What there is over the top of the hill, and what they have at home that turns up again there. */
export const UPHILL: readonly ThingName[] = [...THINGS.slice(THINGS.indexOf('northcrag'), THINGS.indexOf('citygate')), 'settle', 'ladder', 'keg'];
/** And at the end of all the roads. */
export const CITY: readonly ThingName[] = THINGS.slice(THINGS.indexOf('citygate'), THINGS.indexOf('clayroom'));
/** Or hasn't got the clay off yet. */
export const BENCH = THINGS.slice(THINGS.indexOf('clayroom'));
/** And what they have there that turns up again further on. */
export const BORROWED: readonly ThingName[] = ['mooring', 'goat', 'goatslung', ...HELD.map((h) => h as ThingName)];

const BOX = { min: [-5, -0.4, -2.4] as P3, max: [5, 6.6, 2.4] as P3 };

export function thingOf(name: ThingName): { skin: Skinned; shade: Skinned; leaves: readonly number[] } {
  const { make, thin, cell, box, room: own, tone }: Plan = ALL[name];
  const l = make();
  const room = own ? own : box === undefined ? BOX : { min: [-box, -(name === 'hoop' ? box : Math.min(0.4, box)), -box] as P3, max: [box, box, box] as P3 };
  const skin = sculpt(l, { ...room, cell, melt: 0.008, tone }, empty());
  const shade = sculpt(l.filter((x) => !x.dab), { ...room, cell: Math.max(cell * 2, 0.055), plain: true, melt: 0.008 }, empty());
  const leaves = thin?.(skin, false) ?? [];
  thin?.(shade, true);
  return { skin, shade, leaves };
}

void both;
void rnd;
