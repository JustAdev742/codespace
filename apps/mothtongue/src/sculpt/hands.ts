// Her own two hands, from nearer than anybody else will ever see them. They are made flat, like a glove on a
// table, with the palm towards +z, the fingers along +y and the thumb out along +x. That is the right one. The
// left one is the same one the other way round.

import { noise3 } from '../render/noise.ts';
import { mixTint } from '../render/palette.ts';
import { empty, sculpt, type Skinned } from './mesh.ts';
import { lump } from './parts.ts';
import { ball, blend, egg, limb, ring, rough, slab, type Lump, type P3, type Rgb, type Skin } from './shape.ts';
import { flesh, wool } from './skins.ts';

/** Clay out of the river, still wet. The bell is all of it, and a good deal of her is as well. */
export const SLIP: Rgb = mixTint('stone', 'oatmeal', 0.42, 0.86);

interface Finger {
  /** Where it comes out of the hand, which way, and how long each piece of it is. */
  at: P3;
  way: P3;
  long: readonly [number, number, number];
  fat: readonly [number, number, number, number];
}

const lean = (a: number): P3 => [Math.sin(a), Math.cos(a), 0];
const THUMB: P3 = [0.66, 0.7, 0.27];
/** The thumb, and then the others in the order anybody would count them. */
export const FINGERS: readonly Finger[] = [
  { at: [0.0225, 0.0195, 0.008], way: THUMB, long: [0.043, 0.0365, 0.031], fat: [0.0185, 0.0165, 0.0148, 0.0132] },
  { at: [0.0335, 0.0915, 0.0005], way: lean(0.085), long: [0.0375, 0.0245, 0.0215], fat: [0.0131, 0.0119, 0.0112, 0.0102] },
  { at: [0.0112, 0.097, 0.0015], way: lean(0.02), long: [0.0415, 0.0275, 0.0225], fat: [0.0134, 0.0121, 0.0113, 0.0104] },
  { at: [-0.0113, 0.0935, 0.0005], way: lean(-0.055), long: [0.0385, 0.0255, 0.0215], fat: [0.0128, 0.0116, 0.0109, 0.01] },
  { at: [-0.0326, 0.0845, -0.002], way: lean(-0.145), long: [0.0295, 0.0195, 0.0185], fat: [0.0114, 0.0104, 0.0098, 0.009] },
];

const along = (f: Finger, k: number): P3 => {
  const l = Math.hypot(...f.way);
  const d = f.long.slice(0, k).reduce((a, b) => a + b, 0);
  return [f.at[0] + (f.way[0] / l) * d, f.at[1] + (f.way[1] / l) * d, f.at[2] + (f.way[2] / l) * d];
};
/** What bends, and where: the arm, the hand, and three places in each of the others. */
export const JOINTS: readonly P3[] = [[0, 0, 0], [0, 0, 0], ...FINGERS.flatMap((f) => [along(f, 0), along(f, 1), along(f, 2)])];
export const jointOf = (finger: number, k: number): number => 2 + finger * 3 + k;

/** How wet it is there: most of the palm, all of the fingertips, and it has run down as far as the wrist. */
function wet([x, y, z]: P3): number {
  const n = noise3(x * 34, y * 26, z * 34) * 0.62 + noise3(x * 95, y * 70, z * 95) * 0.3;
  const under = Math.min(1, Math.max(0, (z + 0.007) / 0.016));
  const tips = Math.min(1, Math.max(0, (y - 0.1) / 0.07));
  const wrist = 1 - Math.min(1, Math.max(0, (-0.012 - y) / 0.045));
  const thumb = Math.min(1, Math.max(0, (x - 0.055) / 0.03));
  return Math.min(1, Math.max(0, (under * 0.95 + Math.max(tips, thumb) * 0.5 - 0.44 + n * 1.2) * 2.2)) * wrist;
}

function flat(): Lump[] {
  // Nearer than anybody is ever meant to be: whoever made her has a print this size, and no bigger.
  const skin: Skin = { ...flesh('skinTan', 1.02), scale: 4.6 };
  const pale: Skin = { ...flesh('skinPale', 1.05), scale: 4.6, rough: 0.4 };
  const palm = blend(
    [
      slab([0.0, 0.056, 0.0], [0.034, 0.038, 0.0075], 0.012),
      egg([0.024, 0.034, 0.0105], [0.02, 0.031, 0.0155], [0, 0, -0.5]),
      egg([-0.0265, 0.033, 0.0075], [0.0165, 0.034, 0.0135]),
      egg([0, 0.085, 0.004], [0.042, 0.016, 0.0125]),
      // Backs of hands aren't flat, and hers have done some lifting.
      egg([0.002, 0.05, -0.0085], [0.031, 0.038, 0.0105]),
    ],
    0.016,
  );
  const out: Lump[] = [
    lump(rough(palm, (x, y, z) => 0.0012 * noise3(x * 60, y * 60, z * 60) - (z < -0.006 ? 0.0016 * Math.max(0, Math.cos(x * 285 - 0.4)) * Math.min(1, Math.max(0, (y - 0.045) * 30)) : 0)), 1, skin, 0.012),
    lump(blend([limb([0.0072, 0.012, 0], [0.0095, -0.2, 0], 0.0198, 0.0285), limb([-0.0072, 0.012, 0], [-0.0095, -0.2, 0], 0.0192, 0.028)], 0.012), 0, skin, 0.018),
    // The bone at the side of the wrist.
    lump(ball([-0.0215, -0.014, -0.0075], 0.0105), 0, skin, 0.012),
  ];
  FINGERS.forEach((f, i) => {
    for (let k = 0; k < 3; k++) {
      const [a, b] = [along(f, k), along(f, k + 1)];
      out.push(lump(limb(a, b, f.fat[k] as number, f.fat[k + 1] as number), jointOf(i, k), skin, k ? 0.0045 : i ? 0.007 : 0.013));
      // Knuckles.
      if (i && k < 2) out.push(lump(ball([a[0], a[1], a[2] - (f.fat[k] as number) * 0.32], (f.fat[k] as number) * (k ? 0.92 : 0.98)), k ? jointOf(i, k) : 1, skin, 0.006));
    }
    // A nail, with clay down it.
    const [m, t] = [along(f, 2), along(f, 3)];
    const c: P3 = [m[0] + (t[0] - m[0]) * 0.86, m[1] + (t[1] - m[1]) * 0.86, m[2] + (t[2] - m[2]) * 0.86];
    const r = f.fat[3];
    const back: P3 = i ? [0, 0, -1] : [0.5, -0.12, -0.86];
    out.push(lump(egg([c[0] + back[0] * r * 0.98, c[1] + back[1] * r * 0.98, c[2] + back[2] * r * 0.98], [r * 0.72, r * 0.98, r * 0.34], i ? [0, 0, -Math.atan2(f.way[0], f.way[1])] : [0.2, 0.5, -0.75]), jointOf(i, 2), pale, 0.001));
  });
  return out;
}

/** Somebody else's coat, turned back out of the wet. */
function sleeve(): Lump[] {
  const oat = wool('oat');
  const brown = wool('oatDark', 0.85);
  const fold = (y0: number, r: number, k: number, tilt: P3): Lump =>
    lump(rough(ring([0, y0, 0], r, r * 0.95, 0.0185, tilt), (x, y, z) => 0.0034 * noise3(x * 42 + k, y * 60, z * 42) + 0.0016 * Math.sin(Math.atan2(x, z) * 9 + k)), 0, k % 2 ? brown : oat, 0.006);
  const cloth = rough(limb([0, -0.128, 0], [0, -0.56, 0.005], 0.052, 0.074), (x, y, z) => {
    const w = noise3(x * 13, y * 21, z * 13);
    return -(1 - Math.abs(w) * 2.2) * 0.0085 - 0.004 * noise3(x * 30, y * 46, z * 30);
  });
  return [fold(-0.098, 0.0385, 1, [0.09, 0, 0.05]), fold(-0.123, 0.0435, 3, [-0.05, 0, -0.08]), lump(cloth, 0, oat, 0.012)];
}

export function handFigure(): { skin: Skinned; shade: Skinned } {
  const skin = empty();
  const bare = flat();
  sculpt(bare, { min: [-0.075, -0.16, -0.05], max: [0.14, 0.205, 0.075], cell: 0.0031, melt: 0.007 }, skin);
  const n = skin.position.length / 3;
  for (let i = 0; i < n; i++) {
    const p: P3 = [skin.position[i * 3] as number, skin.position[i * 3 + 1] as number, skin.position[i * 3 + 2] as number];
    const w = wet(p);
    const tone = 0.95 + 0.4 * noise3(p[0] * 55, p[1] * 55, p[2] * 55);
    for (let k = 0; k < 3; k++) skin.color[i * 3 + k] = (skin.color[i * 3 + k] as number) * (1 - w) + (SLIP[k] as number) * tone * w;
    skin.surf[i * 4 + 2] = (skin.surf[i * 4 + 2] as number) * (1 - w) + 0.24 * w;
    skin.surf[i * 4 + 3] = (skin.surf[i * 4 + 3] as number) * (1 - w);
  }
  sculpt(sleeve(), { min: [-0.105, -0.57, -0.105], max: [0.105, -0.06, 0.105], cell: 0.0074, melt: 0.01 }, skin);
  const shade = empty();
  sculpt([...bare, ...sleeve()], { min: [-0.105, -0.57, -0.105], max: [0.14, 0.205, 0.105], cell: 0.0105, melt: 0.008, plain: true }, shade);
  return { skin, shade };
}
