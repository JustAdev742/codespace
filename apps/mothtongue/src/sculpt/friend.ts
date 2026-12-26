// The friend: somebody else who can never say it for themselves. They came by another road, in a carter's coat that is
// long behind and cut away in front, under a hat you could shelter a dog beneath. Everything that fits her fits them.

import { noise3 } from '../render/noise.ts';
import { onto, type Figure } from './figure.ts';
import { HERO } from './hero.ts';
import { ball, blend, both, egg, eyes, filled, hand, head, legs, limb, lump, neck, ring, rough, shapeHang as hang, sleeve, tongue, without, type Field, type Hang, type Lump, type P3, type Skin } from './kit.ts';
import { fieldOf } from './mesh.ts';
import { BONE, coatBones, restOf } from './rig.ts';
import { felted, knitted, leather, metal, straws, timber, wool } from './skins.ts';
import { coin, cord, feather, through } from './sweep.ts';
import { baldric, belt, wornBy } from './trim.ts';

const F = HERO;
/** The five stitches that hold them together go down the middle of the long part. */
const SEAM = [0.92, 0.81, 0.7, 0.59, 0.48];

export function friendFigure(): Figure & { seam: P3[] } {
  const r = restOf(F);
  // Where she has the end of a hood, they have a feather, and it nods in the same way.
  r.joint[BONE.tail] = [0.12, 1.645, -0.03];
  r.joint[BONE.tail2] = [0.19, 1.74, -0.24];
  const slate = wool('slate', 0.94);
  const brim_ = felted('oatDark', 0.96);
  const madder = knitted('madder', 1.02);
  const fleece: Skin = { ...straws('oatPale', 0.86), scale: 5 };
  const share = coatBones(F, 0.5);

  const CLOTH: Hang = {
    rings: [
      [1.38, 0.128, 0.106, 0.012],
      [1.3, 0.218, 0.162, 0.004],
      [1.14, 0.238, 0.192, 0.006],
      [1.0, 0.236, 0.196, 0.006],
      [0.9, 0.238, 0.202, 0.002],
      [0.74, 0.264, 0.232, -0.008],
      [0.55, 0.294, 0.27, -0.022],
      [0.36, 0.316, 0.306, -0.042, 0.012],
    ],
    folds: [0.004, 0.05],
    count: 6,
    seed: 8.3,
    // Up out of the way of the reins in front, and down over the horse behind.
    hem: (a) => 0.4 + 0.2 * Math.max(0, Math.cos(a)) ** 0.8 + 0.014 * Math.sin(a * 4 + 2),
    hollow: 0.68,
    thick: 0.024,
  };
  const cloth = hang(CLOTH, noise3);
  const edge = (y: number): number => -0.075 - (1.25 - y) * 0.05;
  const coat: Field = (x, y, z) => {
    let d = cloth(x, y, z);
    if (d > 0.1) return d;
    // One front over the other, the opposite way from hers, and a vent behind.
    if (z > 0) d -= 0.02 * Math.max(0, Math.min(1, (x - edge(y)) / 0.016));
    else if (y < 0.86) d += 0.02 * Math.max(0, 1 - Math.abs(x - 0.02 - 0.006 * Math.sin(y * 18)) / 0.013) * Math.min(1, (0.86 - y) * 12);
    return d;
  };
  const shaggy = (f: Field, deep = 0.011): Field => rough(f, (x, y, z) => noise3(x * 30, y * 26, z * 30) * deep + noise3(x * 11, y * 11, z * 11) * deep * 0.8);
  const body0 = lump(coat, BONE.hips, slate, 0.02, { bones: share, whole: filled(CLOTH, noise3) });
  const collar = lump(shaggy(blend([ring([0, 1.366, -0.012], 0.158, 0.136, 0.046, [0.2, 0, 0]), limb([-0.105, 1.31, 0.128], [-0.09, 1.12, 0.178], 0.042, 0.026), limb([0.115, 1.31, 0.12], [0.045, 1.14, 0.178], 0.04, 0.022)], 0.035)), BONE.chest, fleece, 0.014);
  const right = sleeve(r, 'R', slate, { top: 0.104, elbow: 0.09, cuff: 0.082, short: 0.94, fold: 0.014, band: 0.05 }, fleece);
  const left = sleeve(r, 'L', slate, { top: 0.104, elbow: 0.09, cuff: 0.082, short: 0.94, fold: 0.014, band: 0.05 }, fleece);
  // Twice round, with one end down the front and the other thrown over the shoulder on the side that hasn't got a strap on it.
  const ribbed = (f: Field): Field => rough(f, (x, y, z) => -0.005 * Math.abs(Math.sin((x + z) * 60 + y * 40 + noise3(x * 8, y * 8, z * 8) * 2)));
  const scarf = [
    lump(ribbed(blend([ring([0.004, 1.418, 0.022], 0.12, 0.112, 0.031, [0.14, 0, 0.06]), ring([-0.004, 1.382, 0.03], 0.132, 0.124, 0.031, [0.22, 0, -0.1])], 0.01)), BONE.neck, madder, 0.012),
    lump(ribbed(blend([limb([0.1, 1.395, -0.07], [0.132, 1.34, -0.178], 0.032, 0.036), limb([0.132, 1.34, -0.178], [0.152, 1.08, -0.228], 0.036, 0.04)], 0.03)), BONE.chest, madder, 0.012),
    lump(ribbed(blend([limb([-0.04, 1.375, 0.135], [-0.062, 1.22, 0.2], 0.031, 0.036), limb([-0.062, 1.22, 0.2], [-0.056, 1.03, 0.215], 0.036, 0.038)], 0.03)), BONE.chest, madder, 0.012),
  ];
  const over = [body0, collar, ...scarf] as const;

  const body: Lump[] = [
    ...legs(r, { cloth: wool('bark', 1.25), boot: leather('timber', 0.85), boots: 1.2, high: 0.36, thick: 1.12 }),
    // The tops of them turned down.
    ...(['L', 'R'] as const).map((s) => lump(ring([(s === 'L' ? 1 : -1) * F.hipWide, 0.35, 0], 0.076, 0.076, 0.03, [0.06, 0, 0]), BONE[`shin${s}`], leather('timberPale', 0.8), 0.012)),
    over[0],
    ...left,
    ...right,
    collar,
    ...scarf,
    neck(F, straws('black', 1.4)),
  ];

  // Down over the eyes, out over both shoulders, and up behind where it catches on things.
  const brimAt = (x: number, z: number): { y: number; r: number; wide: number } => {
    const [dx, dz] = [x, z - F.stoop];
    const q = Math.hypot(dx, dz);
    const [s, c] = q > 1e-6 ? [dx / q, dz / q] : [0, 1];
    const out = Math.max(0, Math.min(1.15, (q - 0.13) / 0.17));
    const a = Math.atan2(dx, dz);
    return { y: 1.606 + out * out * (-0.05 * Math.max(0, c) - 0.06 * s * s * (1 + 0.25 * s) + 0.1 * Math.max(0, -c) ** 1.5) + 0.009 * out * Math.sin(a * 3 + 1.1), r: q, wide: 0.292 + 0.012 * Math.sin(a * 2 + 0.6) + 0.006 * Math.sin(a * 5) };
  };
  const brim: Field = (x, y, z) => {
    const b = brimAt(x, z);
    const [u, v] = [Math.abs(y - b.y) - 0.0135, b.r - b.wide];
    const flat = Math.min(Math.max(u, v), 0) + Math.hypot(Math.max(u, 0), Math.max(v, 0)) - 0.004;
    // Bound round the edge, or it would have gone to pieces years ago.
    return Math.min(flat, Math.hypot(b.r - b.wide + 0.004, y - b.y) - 0.0215);
  };
  const crown = rough(
    without(
      blend([egg([0, 1.655, F.stoop - 0.03], [0.137, 0.115, 0.152]), egg([0.004, 1.7, F.stoop - 0.036], [0.108, 0.068, 0.128])], 0.05),
      // Pinched, always by the same hand.
      egg([0.0, 1.792, F.stoop + 0.0], [0.03, 0.05, 0.115], [0.12, 0, 0]),
      0.03,
    ),
    (x, y, z) => noise3(x * 9, y * 9, z * 9) * 0.008,
  );
  const inside = egg([0, 1.53, F.stoop - 0.02], [0.121, 0.17, 0.14]);
  const face = head(r, F, { skin: 'skinDeep', light: 1.5, width: 1.03, jaw: 1.06, chin: 1.06, cheeks: 1.08, nose: 1.1, noseWide: 1.3, brow: 1.1, browColor: 'black', browTilt: 0.1, blush: 0.7, ears: 0.9, mouthWide: 1.1 });
  const curls = straws('black', 1.7);
  const curly = (f: Field): Field => rough(f, (x, y, z) => 0.012 * Math.sin(x * 74 + y * 21) * Math.sin(y * 66 + 1) * Math.sin(z * 71 + x * 19) + noise3(x * 20, y * 20, z * 20) * 0.006);
  face.push(
    lump(without(both(crown, (_x, y) => 1.598 - y), inside, 0.012), BONE.head, brim_, 0.014),
    lump(without(brim, both(inside, (_x, y) => y - 1.6), 0.01), BONE.head, brim_, 0.02),
    lump(ring([0, 1.625, F.stoop - 0.028], 0.135, 0.15, 0.0165, [0.02, 0, 0]), BONE.head, wool('madderDeep', 1.25), 0.006),
    // What the hat has been trying to keep in.
    lump(curly(without(blend([egg([0, 1.545, -0.07], [0.142, 0.075, 0.1]), egg([0, 1.49, -0.1], [0.128, 0.09, 0.078]), ball([0.11, 1.5, -0.025], 0.052), ball([-0.112, 1.505, -0.02], 0.05)], 0.05), egg([0, 1.5, 0.14], [0.112, 0.16, 0.13]), 0.02)), BONE.head, curls, 0.012),
    lump(curly(limb([-0.07, 1.588, 0.138], [-0.092, 1.52, 0.128], 0.026, 0.014)), BONE.head, curls, 0.012),
    lump(curly(limb([0.045, 1.594, 0.158], [0.072, 1.545, 0.146], 0.025, 0.013)), BONE.head, curls, 0.012),
  );

  const whole = fieldOf(body);
  const seam = SEAM.map((y): P3 => [0, y, onto(whole, [0.05, y, -0.8], [0, 0, 1])[2]]);
  return {
    frame: F,
    rest: r,
    body,
    face,
    hands: [...hand(r, 'L', leather('timberPale', 0.7), 1.12), ...hand(r, 'R', leather('timberPale', 0.7), 1.12)],
    weapon: tongue(),
    seam,
    modest: { above: 0.66, lining: slate.color.map((v) => v * 0.5) as [number, number, number] },
    extra: (out, far) => {
      eyes(out, r, F, { size: 1.02, pupil: 1.08, iris: 'timber', lid: [0.2, 0.085, 0.045] });
      const worn: Field = fieldOf([...over, ...right]);
      baldric(out, worn, [-0.2, 1.392, -0.012], [0.207, 0.956, 0.0], 0.026, { ...leather('black', 2.4), rough: 0.62 }, metal('ironWorn', 0.85), far);
      const dressed = wornBy(body);
      belt(F.hip + 0.115, leather('bark', 1.05), { wide: 0.058, thick: 0.014, slope: 0.01, buckle: metal('ironWorn', 1.05), at: 0.045 }).on(out, dressed, far);
      // Two rows of horn, and whatever could be found when the horn ran out.
      const front = fieldOf([body0]);
      for (const [i, y] of [1.17, 1.06, 0.86, 0.75].entries())
        for (const m of [-1, 1]) {
          const x = edge(y) + 0.035 + (m > 0 ? 0.15 : 0);
          const p = onto(front, [x, y, 0.6], [0, 0, -1]);
          const q = onto(front, [x + 0.02, y, 0.6], [0, 0, -1]);
          const n: P3 = [-(q[2] - p[2]) / 0.02, 0.05, 1];
          coin(out, [p[0], p[1], p[2] + 0.012], n, 0.0185, i === 2 && m > 0 ? metal('gold', 0.75) : timber('bone', 0.62), y > 0.95 ? BONE.chest : BONE.coatFR, far ? 7 : 14);
        }
      // Off a pheasant, that had finished with it.
      const quill = through([[0.112, 1.622, 0.03], [0.156, 1.672, -0.075], [0.19, 1.742, -0.24], [0.182, 1.752, -0.4], [0.15, 1.7, -0.54]]);
      cord(out, quill, 0.0042, straws('oatPale', 0.7), BONE.tail, { turns: 0, strands: 1, steps: far ? 6 : 16, sides: 4 });
      feather(out, (u) => quill(0.2 + 0.8 * u), (u) => 0.036 * Math.sin(Math.PI * Math.min(1, 0.12 + u * 0.86)) ** 0.7, [0.55, 0.8, 0.1], { ...straws('stubbleDark', 1.0), scale: 6 }, BONE.tail, 0.12, far ? 5 : 14);
      // It has bars on it, the way they do.
      if (!far)
        for (let i = 0; i < 7; i++) {
          const u = 0.3 + i * 0.095;
          const c = quill(u);
          const w = 0.03 * Math.sin(Math.PI * Math.min(1, 0.12 + ((u - 0.2) / 0.8) * 0.86)) ** 0.7;
          cord(out, through([[c[0] - w * 0.75, c[1] + w * 0.62, c[2] - 0.006], [c[0], c[1] + 0.007, c[2] + 0.006], [c[0] + w * 0.75, c[1] - w * 0.55, c[2] - 0.006]]), 0.0034, straws('black', 1.5), BONE.tail, { turns: 0, strands: 1, steps: 5, sides: 4 });
        }
    },
    tone: (p, n, c) => {
      const mud = Math.max(0, Math.min(1, (0.5 - p[1] + noise3(p[0] * 7, p[1] * 3, p[2] * 7) * 0.2) / 0.4));
      const y = mud ** 0.8 * 0.8;
      c[0] += (0.072 - c[0]) * y;
      c[1] += (0.05 - c[1]) * y;
      c[2] += (0.034 - c[2]) * y;
      const pot = 1 + n[1] * 0.06 + noise3(p[0] * 3.1 + 5, p[1] * 2.3 + 9, p[2] * 3.1) * 0.2;
      const warm = noise3(p[0] * 2.2 + 3, p[1] * 1.9, p[2] * 2.2 + 8) * 0.07;
      c[0] *= pot * (1 + warm);
      c[1] *= pot;
      c[2] *= pot * (1 - warm);
    },
  };
}
