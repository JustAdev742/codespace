// Everything standing in the field, sculpted at its real size with its foot at the origin.

import { fbm3, hash, noise3 } from '../render/noise.ts';
import { ball, blend, both, drum, egg, limb, lump, over, ring, rough, shapeHang as hang, slab, smax, within, without, type Field, type Lump, type P3, type Rgb, type Skin } from './kit.ts';
import { empty, sculpt, type Skinned } from './mesh.ts';
import { felted, glass, leather, metal, rock, straws, timber, wool } from './skins.ts';
import { blade, board, pole, through } from './sweep.ts';

const rnd = (n: number): number => hash(n);
const span = (n: number, a: number, b: number): number => a + (b - a) * hash(n);
const tinted = (s: Skin, by: number, warm = 0): Skin => ({ ...s, color: [s.color[0] * by * (1 + warm), s.color[1] * by, s.color[2] * by * (1 - warm)] as Rgb });
const X: P3 = [Math.PI / 2, 0, 0];

const worn = (f: Field, deep = 0.008, tight = 8, seed = 0): Field => rough(f, (x, y, z) => noise3(x * tight + seed, y * tight, z * tight + seed) * deep);
const plank = (c: P3, half: P3, n: number, turn?: P3, s: Skin = timber('timber')): Lump =>
  lump(worn(slab(c, half, 0.012, turn), 0.006, 7, n), 0, tinted(s, span(n, 0.75, 1.2), span(n + 5, -0.08, 0.1)), 0.006);
const stick = (a: P3, b: P3, r0: number, r1: number, n: number, s: Skin = timber('timber')): Lump => lump(worn(limb(a, b, r0, r1), 0.006, 9, n), 0, tinted(s, span(n, 0.8, 1.15)), 0.012);

/** Several limbs through a list of points. */
function path(points: readonly P3[], r0: number, r1: number, skin: Skin, k: number, bone = 0, seed = 0): Lump[] {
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

/** The load. Its top is flat enough to stand on and nobody has raked it straight. */
export function hay(): Lump[] {
  const s = straws('hay', 0.92);
  const base = blend([slab([0, 1.48, 0], [2.12, 0.44, 1.04], 0.2), egg([-1.2, 1.62, 0.1], [0.95, 0.36, 1.06]), egg([1.1, 1.6, -0.1], [1.05, 0.38, 1.08]), egg([0, 1.55, 0], [1.6, 0.42, 1.2])], 0.3);
  const lumpy: Field = (x, y, z) => {
    const d = base(x, y, z);
    if (d > 0.3 || d < -0.3) return d;
    const tuft = noise3(x * 2.2, y * 2.4 + 5, z * 2.2) * 0.09 + noise3(x * 6, y * 5, z * 6) * 0.035;
    return smax(d - tuft * Math.max(0.25, Math.min(1, (1.96 - y) * 5)), y - 1.95 - noise3(x * 1.6, 0, z * 1.6) * 0.03, 0.12);
  };
  const l = [lump(lumpy, 0, s, 0.05)];
  // Forkfuls hanging over the side.
  for (let i = 0; i < 22; i++) {
    const m = i % 2 ? 1 : -1;
    const x = span(i, -2, 2);
    const y = span(i + 40, 1.4, 1.75);
    l.push(lump(worn(limb([x, y, m * 1.02], [x + span(i + 9, -0.12, 0.12), y - span(i + 70, 0.2, 0.42), m * span(i + 90, 1.24, 1.38)], 0.12, 0.05), 0.04, 9, i), 0, tinted(s, span(i + 3, 0.8, 1.15)), 0.09));
  }
  return l;
}

export function bale(): Lump[] {
  const s = straws('hay', 0.86);
  const rope = straws('oatDark', 0.7);
  const body = worn(slab([0, 0.43, 0], [0.62, 0.43, 0.46], 0.09), 0.05, 6, 2);
  return [lump(body, 0, s, 0.03), ...[-0.26, 0.26].map((x) => lump(over(body, 0.012, (px) => Math.abs(px - x) - 0.022, 0.01), 0, rope, 0.004))];
}

// ---------------------------------------------------------------- the thorn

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
  // Two beams each way, so that from anywhere it is a stag looking at you.
  for (let b = 0; b < 5; b++) {
    const at = beamAt(b);
    l.push(...path(THORN_BEAMS[b] as readonly P3[], 0.125, 0.026, bark, 0.05, 0, b * 11));
    for (const [out, y, side, dout, dy, dside, r] of [
      [0.36, 2.35, 0.03, 0.12, 0.72, 0.16, 0.05],
      [0.86, 2.72, 0.1, -0.02, 0.92, 0.12, 0.05],
      [1.24, 3.18, 0.06, 0.5, 0.42, 0.12, 0.042],
      [1.36, 3.72, -0.05, 0.4, 0.52, -0.16, 0.034],
      [1.2, 4.24, -0.12, -0.34, 0.42, 0.04, 0.026],
      [0.62, 2.55, 0.06, 0.05, 0.36, -0.42, 0.036],
    ] as const) {
      const p0 = at(out, y, side);
      const p1 = at(out + dout * 0.55, y + dy * 0.45, side + dside * 0.6);
      const p2 = at(out + dout, y + dy, side + dside);
      l.push(...path([p0, p1, p2], r, 0.013, bark, 0.03, 0, b + y));
    }
  }
  // Somebody ties wishes to it.
  const rag = ['madder', 'indigo', 'linen'] as const;
  for (let i = 0; i < 6; i++) {
    const a = i * 1.7;
    const x = Math.cos(a) * span(i, 0.5, 1.1);
    const z = Math.sin(a) * span(i, 0.5, 1.1);
    const y = span(i + 6, 2.55, 3.0);
    l.push(lump(rough(slab([x, y - 0.2, z], [0.05, 0.22, 0.02], 0.016, [0, a, 0.1]), (px, py, pz) => noise3(px * 11, py * 9, pz * 11) * 0.03), 0, wool(rag[i % 3] as 'madder', 0.7), 0.01));
  }
  return l;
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

/** One length of dry-stone wall. */
export function wall(kind: number): Lump[] {
  const top = (x: number): number => 1.02 + noise3(x * 0.9, kind * 7, 1) * 0.12 - (kind === 2 ? 0.42 * Math.exp(-((x - 0.3) ** 2) * 3) : 0);
  const l = courses(1.72, 1.1, 0.24, kind + 1, top);
  // Coping stones on edge.
  for (let i = 0; i < 13; i++) {
    const x = -1.66 + i * 0.275;
    if (kind === 2 && Math.abs(x - 0.3) < 0.5) continue;
    l.push(lump(worn(slab([x, top(x) + 0.1, 0], [0.1, 0.17, 0.25], 0.06, [span(i, -0.2, 0.2), 0, span(i + kind * 20, -0.35, 0.35)]), 0.03, 6, i + kind), 0, tinted(rock('stone'), span(i + kind * 9, 0.62, 1.1)), 0.012));
  }
  if (kind === 2) for (let i = 0; i < 6; i++) l.push(lump(worn(egg([0.3 + span(i, -0.6, 0.6), 0.08, 0.4 + span(i + 5, 0, 0.45)], [0.17, 0.1, 0.13], [0, i, 0]), 0.03, 6, i), 0, tinted(rock('stone'), span(i + 3, 0.6, 1)), 0.012));
  // Moss on the weather side.
  l.push(lump((x, y, z) => 0.03 + noise3(x * 2.6 + kind * 5, y * 3, z * 3) * 0.5 - Math.max(0, y - 0.75) * 0.35 + Math.abs(z) * 0.2, 0, felted('moss', 0.62), 0, { dab: true }));
  return l;
}

/** The gable end of a house that isn't there any more. Its lit side is still limewashed. */
export function gable(): Lump[] {
  const edge = (x: number): number => 3.7 + (1 - Math.abs(x + 0.15) / 3.6) * 2.0 + noise3(x * 1.1, 3, 0) * 0.42;
  const l = courses(3.45, 5.8, 0.27, 9, edge, 1.35);
  const plaster: Field = (x, y, z) => {
    const patchy = noise3(x * 0.85 + 4, y * 0.8, 2) * 0.42 + noise3(x * 2.7, y * 2.5, 7) * 0.12;
    const inside = Math.max(Math.abs(x) - 3.1 + patchy, y - edge(x) + 0.42 + patchy, 0.12 - y + patchy * 0.6);
    return smax(Math.abs(z - 0.2) - 0.13 - noise3(x * 3, y * 3, 1) * 0.012, inside, 0.05);
  };
  l.push(lump(plaster, 0, { ...rock('lime', 0.92), layer: 'clay', scale: 0.6, rough: 0.9, fuzz: 0.12 }, 0.02));
  // The scar of a roof, a bricked window, and the ends of two beams.
  for (const m of [-1, 1]) l.push(plank([m * 1.55 - 0.1, 4.05, 0.33], [1.75, 0.055, 0.035], 7 + m, [0, 0, m * -0.62], timber('bark', 0.7)));
  l.push(stick([-1.9, 2.95, 0.1], [-1.9, 2.95, 0.72], 0.1, 0.09, 3, timber('bark', 0.8)));
  l.push(stick([2.0, 2.92, 0.1], [2.02, 2.9, 0.58], 0.1, 0.085, 4, timber('bark', 0.8)));
  for (let i = 0; i < 9; i++) l.push(lump(worn(egg([span(i, -3.4, 3.4), 0.05, 0.5 + span(i + 4, 0, 0.7)], [span(i + 1, 0.14, 0.3), span(i + 2, 0.1, 0.2), 0.18], [0, i, 0]), 0.04, 5, i), 0, tinted(rock('stone'), span(i, 0.6, 1.05)), 0.02));
  // Damp has crept up it from the grass, and moss along the top.
  l.push(lump((x, y, z) => 0.05 + noise3(x * 1.7, y * 2.4, z * 2) * 0.42 + noise3(x * 5, y * 5, 3) * 0.1 + Math.max(0, y - 0.1) * 0.62 - Math.max(0, y - edge(x) + 0.42) * 0.7, 0, felted('moss', 0.7), 0, { dab: true }));
  return l;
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
    for (let i = 0; i < 6; i++) l.push(lump(limb([m * 0.8, 1.56, 0], [m * span(i + m, 0.98, 1.12), 1.5 + span(i * 3 + m, -0.12, 0.14), span(i + 7, -0.09, 0.09)], 0.016, 0.01), 0, straws('hay'), 0.01));
  }
  const sack = worn(egg([0, 1.92, 0.02], [0.15, 0.185, 0.15]), 0.014, 9, 4);
  l.push(lump(sack, 0, wool('oat', 0.72), 0.03));
  l.push(lump(ring([0, 1.75, 0.01], 0.09, 0.085, 0.02), 0, straws('oatDark'), 0.012));
  // Somebody took trouble over the face.
  for (const m of [-1, 1]) for (const s of [-1, 1]) l.push(lump(limb([m * 0.055 - 0.025, 1.97 + s * 0.025, 0.165], [m * 0.055 + 0.025, 1.97 - s * 0.025, 0.165], 0.0095, 0.0095), 0, leather('black', 0.8), 0.003));
  for (let i = 0; i < 6; i++) l.push(lump(limb([-0.075 + i * 0.03, 1.855 - Math.sin((i / 5) * Math.PI) * 0.03 + 0.016, 0.152], [-0.075 + i * 0.03, 1.855 - Math.sin((i / 5) * Math.PI) * 0.03 - 0.016, 0.152], 0.0085, 0.0085), 0, leather('black', 0.8), 0.003));
  l.push(lump(worn(drum([0.01, 2.08, 0], 0.3, 0.27, 0.022, 0.01, [0.1, 0, -0.12]), 0.03, 7, 2), 0, felted('bark', 0.8), 0.02));
  l.push(lump(worn(limb([0, 2.1, 0], [0.05, 2.3, -0.03], 0.14, 0.09), 0.02, 9, 3), 0, felted('bark', 0.85), 0.03));
  for (let i = 0; i < 5; i++) l.push(lump(limb([span(i, -0.08, 0.08), 1.77, 0.07], [span(i + 9, -0.2, 0.2), 1.62, 0.16], 0.014, 0.008), 0, straws('hay'), 0.01));
  return l;
}

export function stook(): Lump[] {
  const l: Lump[] = [];
  for (let i = 0; i < 6; i++) {
    const a = (i / 6) * Math.PI * 2 + 0.4;
    const c = Math.cos(a);
    const s = Math.sin(a);
    const skin = straws('hay', span(i, 0.72, 1));
    const f = blend([limb([c * 0.42, 0.02, s * 0.42], [c * 0.13, 0.78, s * 0.13], 0.19, 0.105), limb([c * 0.13, 0.78, s * 0.13], [c * 0.02 + span(i, -0.08, 0.08), 1.26 + span(i + 5, -0.06, 0.08), s * 0.05], 0.105, 0.2)], 0.05);
    l.push(lump(rough(f, (x, y, z) => -0.02 * Math.abs(Math.sin(Math.atan2(z - s * 0.2, x - c * 0.2) * 9 + y)) + noise3(x * 8, y * 3, z * 8) * 0.03), 0, skin, 0.03));
    l.push(lump(ring([c * 0.15, 0.76, s * 0.15], 0.112, 0.112, 0.017, [s * 0.3, 0, -c * 0.3]), 0, straws('oatDark'), 0.01));
  }
  return l;
}

/** A crow the size crows are when you are frightened. Wings are bones 1 and 2. */
export function crow(): Lump[] {
  const black: Skin = { ...straws('crow', 0.9), rough: 0.42, fuzz: 0.35, scale: 4 };
  const l: Lump[] = [
    lump(blend([egg([0, 0, 0], [0.075, 0.075, 0.15], [0.25, 0, 0]), egg([0, 0.055, 0.14], [0.052, 0.055, 0.062])], 0.05), 0, black, 0.03),
    lump(limb([0, 0.05, 0.18], [0, 0.036, 0.262], 0.022, 0.01), 0, { ...leather('black', 1.1), rough: 0.3 }, 0.015),
    lump(within((x, y, z) => limb([0, -0.02, -0.1], [0, -0.055, -0.31], 0.05, 0.07)(x, y * 2.6 + 0.07, z)), 0, black, 0.03),
  ];
  for (const m of [-1, 1]) {
    for (let i = 0; i < 6; i++) {
      const t = i / 5;
      const root: P3 = [m * (0.05 + t * 0.2), 0.03, 0.05 - t * 0.02];
      const end: P3 = [m * (0.16 + t * 0.46), 0.01, -0.2 + t * 0.17];
      l.push(lump((x, y, z) => Math.max(limb([root[0], 0, root[2]], [end[0], 0, end[2]], 0.048, 0.026)(x, 0, z), Math.abs(y - root[1] - (end[1] - root[1]) * t) - 0.009) * 0.9, m < 0 ? 1 : 2, black, 0.008));
    }
    l.push(lump(limb([m * 0.04, 0.03, 0.06], [m * 0.3, 0.028, 0.075], 0.026, 0.016), m < 0 ? 1 : 2, black, 0.02));
  }
  for (const m of [-1, 1]) l.push(lump(ball([m * 0.037, 0.075, 0.165], 0.0095), 0, { ...glass('goldDeep', 0.8) }, 0.002));
  return l;
}

// ---------------------------------------------------------------- fires

export function logs(): Lump[] {
  const l: Lump[] = [];
  const char = timber('black', 1.6);
  for (let i = 0; i < 13; i++) {
    const a = i * 2.4 + 0.3;
    const out = span(i, 0.78, 1.14);
    const y = span(i + 20, 0.75, 1.3);
    const s = tinted(i % 3 ? char : timber('bark', 0.8), span(i + 7, 0.6, 1.3));
    l.push(lump(worn(limb([Math.cos(a) * out, 0.05, Math.sin(a) * out], [Math.cos(a) * -0.12 + span(i, -0.1, 0.1), y, Math.sin(a) * -0.12], span(i + 2, 0.095, 0.15), 0.06), 0.026, 7, i), 0, s, 0.02));
  }
  for (let i = 0; i < 16; i++) {
    const a = i * 0.41 * 2.4;
    l.push(lump(worn(egg([Math.cos(a) * span(i, 1.22, 1.42), 0.05, Math.sin(a) * span(i, 1.22, 1.42)], [span(i + 1, 0.12, 0.2), 0.1, span(i + 2, 0.1, 0.16)], [0, a, 0]), 0.03, 6, i), 0, tinted(rock('stoneDark'), span(i, 0.7, 1.2)), 0.02));
  }
  return l;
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

/** What a tree is before it has a trunk: combed wool, in lumps, with dark creases between them. */
export function tree(kind: number): Lump[] {
  const leaf = felted(kind === 1 ? 'mossDark' : 'moss', kind === 1 ? 0.72 : kind === 2 ? 0.52 : 0.72);
  const l: Lump[] = [];
  if (kind === 1) {
    // A poplar is one long twist, pulled up to a point and never quite upright.
    for (let i = 0; i < 7; i++) {
      const u = i / 6;
      const r = 0.3 + 0.62 * Math.sin(Math.PI * Math.min(1, 0.26 + u * 0.72)) ** 0.9;
      const c: P3 = [0.2 * Math.sin(u * 3.4) + 0.16 * Math.cos(i * 2.4), 1.55 + u * 3.7, 0.16 * Math.sin(i * 2.4)];
      l.push(lump(rough(egg(c, [r, 0.86, r]), (x, y, z) => noise3(x * 2.2 + i, y * 1.4, z * 2.2) * 0.16), 0, tinted(leaf, span(i, 0.8, 1.15)), 0.14));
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

/** And with one: a trunk that goes down into the ground however steep it is, and loose ends all over the wool. */
function planted(kind: number): (into: Skinned, plain: boolean) => void {
  return (into, plain) => {
    const crown = into.position.length / 3;
    const bark = timber('bark', 0.95);
    const up = kind === 1 ? 2.2 : kind === 0 ? 2.6 : 2.1;
    const lean = kind === 0 ? 0.28 : kind === 2 ? -0.22 : 0.05;
    pole(into, through([[lean * 0.4, -1.3, 0], [0, 0, 0], [lean, up * 0.5, 0.08], [lean * 0.5, up, 0]]), (u) => (kind === 1 ? 0.13 : 0.19) + 0.3 * Math.exp(-Math.abs(u - 0.3) * 13), bark, 0, { sides: 7, steps: 8, plain, seed: kind * 3 });
    if (kind !== 1)
      for (const m of [0, 1, 2]) {
        const a = m * 2.1 + kind;
        pole(into, through([[lean * 0.9, up * 0.42, 0.05], [lean * 0.6 + Math.cos(a) * 0.45, up * 0.72, Math.sin(a) * 0.45], [Math.cos(a) * 0.95, up * 1.02, Math.sin(a) * 0.95]]), (u) => 0.12 - 0.06 * u, bark, 0, { sides: 5, steps: 4, plain, seed: m });
      }
    if (plain) return;
    const every = Math.max(1, crown / (kind === 1 ? 150 : 190));
    for (let q = 0; q < crown; q += every) {
      const v = Math.floor(q);
      const [px, py, pz] = [0, 1, 2].map((o) => into.position[v * 3 + o]) as [number, number, number];
      const [nx, ny, nz] = [0, 1, 2].map((o) => into.normal[v * 3 + o]) as [number, number, number];
      if (ny < -0.35) continue;
      // Combed: it lies along the wool, all more or less the one way, and only its end stands off.
      const long = span(v, 0.26, 0.46);
      const l = Math.hypot(nx, nz) || 1;
      const over = span(v + 1, -0.6, 0.6);
      const rise = kind === 1 ? 0.95 : span(v + 2, -0.75, 0.35);
      const along: P3 = [(-nz / l) * over - (nx * ny * rise) / l, l * rise, (nx / l) * over - (nz * ny * rise) / l];
      const m = Math.hypot(...along) || 1;
      const off = kind === 1 ? 0.42 : 0.5;
      const tip: P3 = [px + (along[0] / m + nx * off) * long, py + (along[1] / m + ny * off) * long, pz + (along[2] / m + nz * off) * long];
      const w = span(v + 3, 0.12, 0.21);
      const [sx, sz] = [(-nz / l) * w, (nx / l) * w];
      const base = into.position.length / 3;
      for (const p of [[px + sx - nx * 0.06, py - ny * 0.06, pz + sz - nz * 0.06], [px - sx - nx * 0.06, py - ny * 0.06, pz - sz - nz * 0.06], tip] as P3[]) {
        const t = p === tip ? 1.25 : 0.95;
        into.position.push(...p);
        into.normal.push(nx, ny, nz);
        for (const o of [0, 1, 2]) into.color.push((into.color[v * 3 + o] as number) * t);
        for (const o of [0, 1, 2, 3]) into.surf.push(into.surf[v * 4 + o] as number);
        into.bake.push(Math.min(1, (into.bake[v * 2] as number) * (p === tip ? 1.3 : 1)), 0);
        into.skinIndex.push(0, 0, 0, 0);
        into.skinWeight.push(1, 0, 0, 0);
      }
      into.index.push(base, base + 1, base + 2, base + 1, base, base + 2);
    }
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
  /** Whatever on it is too thin for clay. */
  thin?: (into: Skinned, plain: boolean) => void;
  cell: number;
  /** Half the size of the box it fits in, for small things. */
  box?: number;
  /** Or the box itself. */
  room?: { min: P3; max: P3 };
}

/** Room for a tree to grow in. */
const GROWN = { min: [-3.4, 0.2, -3.4] as P3, max: [3.4, 6.7, 3.4] as P3 };

const ALL = {
  wain: { make: wain, cell: 0.06 },
  hay: { make: hay, cell: 0.085 },
  bale: { make: bale, cell: 0.05, box: 1 },
  thorn: { make: thorn, cell: 0.055 },
  gable: { make: gable, cell: 0.1 },
  wall0: { make: () => wall(0), cell: 0.115 },
  wall1: { make: () => wall(1), cell: 0.115 },
  wall2: { make: () => wall(2), cell: 0.115 },
  gatepost: { make: gatepost, cell: 0.055, box: 2.2 },
  gate: { make: gate, thin: bars, cell: 0.04, box: 2.7 },
  scythes: { make: scythes, thin: blades, cell: 0.04, box: 2.6 },
  scarecrow: { make: scarecrow, cell: 0.034, box: 2.6 },
  stook: { make: stook, cell: 0.05, box: 1.6 },
  crow: { make: crow, cell: 0.042, box: 0.9 },
  logs: { make: logs, cell: 0.055, box: 1.72 },
  brazier: { make: brazier, cell: 0.032, box: 1.4 },
  lantern: { make: lantern, cell: 0.021, box: 0.8 },
  hoop: { make: hoop, cell: 0.017, box: 0.72 },
  tree0: { make: () => tree(0), thin: planted(0), cell: 0.32, room: GROWN },
  tree1: { make: () => tree(1), thin: planted(1), cell: 0.27, room: GROWN },
  tree2: { make: () => tree(2), thin: planted(2), cell: 0.32, room: GROWN },
  bridge: { make: bridge, cell: 0.17 },
  supper: { make: supper, cell: 0.042, box: 2 },
  barrel: { make: barrel, cell: 0.045, box: 1.2 },
  stone: { make: () => stone(1), cell: 0.045, box: 0.5 },
} as const satisfies Record<string, Plan>;

export type ThingName = keyof typeof ALL;
export const THINGS = Object.keys(ALL) as ThingName[];

const BOX = { min: [-5, -0.4, -2.4] as P3, max: [5, 6.6, 2.4] as P3 };

export function thingOf(name: ThingName): { skin: Skinned; shade: Skinned } {
  const { make, thin, cell, box, room: own }: Plan = ALL[name];
  const l = make();
  const room = own ? own : box === undefined ? BOX : { min: [-box, -(name === 'hoop' ? box : Math.min(0.4, box)), -box] as P3, max: [box, box, box] as P3 };
  const skin = sculpt(l, { ...room, cell, melt: 0.008 }, empty());
  const shade = sculpt(l.filter((x) => !x.dab), { ...room, cell: Math.max(cell * 2, 0.055), plain: true, melt: 0.008 }, empty());
  thin?.(skin, false);
  thin?.(shade, true);
  return { skin, shade };
}

void both;
void rnd;
