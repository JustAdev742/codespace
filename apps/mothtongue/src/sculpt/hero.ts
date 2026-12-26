// The hero: a heavy oatmeal coat, a brown hood too deep to see into, and an iron clapper across the back.
// The hood is another wool altogether. In one pale piece with the coat it would be a robe, and somebody else's.

import { noise3 } from '../render/noise.ts';
import { onto, type Figure } from './figure.ts';
import { fieldOf } from './mesh.ts';
import { BONE, coatBones, restOf, type Frame } from './rig.ts';
import { cord, pole, through } from './sweep.ts';
import { baldric } from './trim.ts';
import { ball, blend, egg, eyes, filled, hand, head, legs, limb, lump, neck, ring, rough, shapeHang as hang, sleeve, tongue, without, type Field, type Hang, type Lump, type P3 } from './kit.ts';
import { smooth } from '../sim/vec.ts';
import { felted, flesh, knitted, leather, metal, straws, timber, wool } from './skins.ts';

/** The build of anybody who can't say it for themselves. Whatever is sewn on to one of them has to fit the other. */
export const HERO: Frame = { hip: 0.84, shoulder: 1.33, chin: 1.395, crown: 1.675, wide: 0.17, hipWide: 0.09, arm: 0.56, stoop: 0.045 };

const F = HERO;

/** Where the five stitches that hold her coat together are sewn, in rest pose. */
export const SEAM = [0.9, 0.79, 0.68, 0.57, 0.46];

/** Her; or somebody who has been her every night but Sunday; or the same person afterwards, with the hood down. */
export type Wearing = 'her' | 'player' | 'after';

export function heroFigure(as: Wearing = 'her'): Figure & { seam: P3[] } {
  // The costume is a great improvement. It is clean, it matches, and you can see the face.
  const play = as !== 'her';
  const down = as === 'after';
  const r = restOf(F);
  const hy = F.chin + 0.5 * (F.crown - F.chin);
  // The long end of the hood is made sticking straight out, so that it never touches the coat, and hung by its joints.
  const [low, back] = down ? [hy - 0.18, 0.075] : [hy, 0];
  r.joint[BONE.tail] = [0.006, low + 0.05, -0.18 - back];
  r.joint[BONE.tail2] = [0.02, low + 0.02, -0.32 - back];
  const oat = play ? { ...felted('oat', 1.18), fuzz: 0.7 } : wool('oatmeal', 0.98);
  const brown = play ? felted('moorit', 1.62) : wool('moorit', 1.18);
  const madder = play ? { ...wool('madder', 1.5), rough: 0.44, fuzz: 0.1 } : knitted('madder', 0.95);
  const share = coatBones(F, 0.5);

  // The coat hangs longer on one side, blouses over the sash, and swings wide at the back.
  const CLOTH: Hang = {
    rings: [
      [1.375, 0.12, 0.1, 0.012],
      [1.3, 0.205, 0.15, 0.004],
      [1.14, 0.222, 0.176, 0.004],
      [1.02, 0.212, 0.176, 0.004],
      [0.955, 0.176, 0.146, 0.002],
      [0.88, 0.214, 0.186, -0.006],
      [0.66, 0.292, 0.262, -0.022],
      [0.35, 0.366, 0.342, -0.047, 0.014],
    ],
    folds: [0.005, 0.074],
    count: 7,
    seed: 2.4,
    hem: (a) => (play ? 0.364 + 0.008 * Math.sin(a * 3) - 0.03 * Math.max(0, -Math.cos(a)) : 0.372 + 0.05 * Math.sin(a + 0.6) + 0.016 * Math.sin(a * 5 + 1) + (Math.cos(a) < 0 ? -0.06 * Math.cos(a) * Math.cos(a) : 0.03 * Math.cos(a))),
    hollow: 0.6,
    thick: 0.021,
  };
  const cloth = hang(CLOTH, noise3);
  // One front laps over the other, and the back is seamed.
  const coat: Field = (x, y, z) => {
    let d = cloth(x, y, z);
    if (d > 0.1) return d;
    if (z > 0) {
      const edge = 0.05 + (1.2 - y) * 0.13;
      const t = Math.max(0, Math.min(1, (edge - x) / 0.016));
      d -= 0.019 * t;
    } else if (y < 0.94) {
      const g = Math.max(0, 1 - Math.abs(x - 0.004 * Math.sin(y * 20)) / 0.014);
      d += 0.016 * g * Math.min(1, (0.94 - y) * 14);
    }
    return d;
  };

  const inside = blend([egg([0, hy + 0.012, F.stoop - 0.012], [0.121, 0.158, 0.142]), egg([0, hy - 0.012, F.stoop + 0.16], [0.104, 0.146, 0.17])], 0.05);
  const outside = rough(
    blend(
      [
        egg([0, hy + 0.008, F.stoop - 0.034], [0.158, 0.19, 0.182]),
        egg([0, hy - 0.115, F.stoop - 0.03], [0.165, 0.12, 0.16]),
        // The brow of the hood hangs out over the eyes.
        egg([0, hy + 0.128, F.stoop + 0.1], [0.116, 0.062, 0.115], [0.24, 0, 0]),
        egg([0.012, hy + 0.05, F.stoop - 0.175], [0.105, 0.12, 0.1]),
        // Cheeks, or the lining shows through.
        egg([0, hy - 0.006, F.stoop + 0.04], [0.152, 0.176, 0.2]),
      ],
      0.1,
    ),
    (x, y, z) => {
      // Gathers running back from the brow.
      const a = Math.atan2(x, y - hy + 0.05);
      return 0.009 * Math.abs(Math.sin(a * 6 + noise3(x * 6, y * 6, z * 6) * 2)) * Math.max(0, Math.min(1, (0.08 - z) * 7)) + noise3(x * 8, y * 8, z * 8) * 0.007;
    },
  );
  // The opening slopes: far out over the brow, back to the throat. From the side there is still a nose and a chin.
  // Nobody has ever paid to look at a hood.
  const lip: P3 = [0, hy - 0.012, F.stoop + (play ? 0.012 : 0.084)];
  const slope = play ? 0.44 : 0.52;
  const open: Field = (_x, y, z) => Math.max(-((z - lip[2]) * Math.cos(slope) - (y - lip[1]) * Math.sin(slope)) + 0.004, y - hy - 0.085);
  const hood = without(without(outside, inside, 0.024), open, 0.02);
  const wrinkle = (f: Field): Field => rough(f, (x, y, z) => -0.007 * Math.abs(Math.sin(y * 34 + noise3(x * 9, y * 9, z * 9) * 2.4)) + 0.003);
  // Not much of a tail: it is only where the wool ran out, and somebody put a knot in it.
  const shift = (f: Field): Field => (down ? (x, y, z) => f(x, y + hy - low, z + back) : f);
  const tip1 = shift(wrinkle(limb([0.006, hy + 0.05, -0.15], [0.02, hy + 0.02, -0.31], 0.096, 0.053)));
  const tip2 = shift(wrinkle(limb([0.02, hy + 0.02, -0.31], [0.034, hy - 0.008, -0.43], 0.053, 0.031)));
  const tip3 = shift(blend([ball([0.036, hy - 0.012, -0.452], 0.037), limb([0.037, hy - 0.016, -0.47], [0.046, hy - 0.04, -0.555], 0.023, 0.017)], 0.012));
  const droop = (_x: number, _y: number, z: number, give: (b: number, w: number) => void): void => {
    const a = smooth((-0.15 - back - z) / 0.13);
    const b = smooth((-0.26 - back - z) / 0.14);
    give(down ? BONE.chest : BONE.head, 1 - a);
    give(BONE.tail, a * (1 - b));
    give(BONE.tail2, b);
  };

  const CAPE: Hang = {
    rings: [
      [1.425, 0.115, 0.1, 0.004],
      [1.375, 0.185, 0.15, 0.002],
      [1.31, 0.262, 0.198, 0.0],
      [1.08, 0.345, 0.268, -0.018],
    ],
    folds: [0.005, 0.042],
    count: 7,
    seed: 5.1,
    hem: (a) => 1.1 + 0.035 * Math.sin(a - 0.7) + 0.012 * Math.sin(a * 4) - 0.05 * Math.max(0, -Math.cos(a)) + 0.09 * Math.max(0, Math.cos(a)) ** 5,
    hollow: 1.29,
    thick: 0.021,
  };
  const cape = hang(CAPE, noise3);
  const capeBones = (x: number, y: number, z: number, give: (b: number, w: number) => void): void => {
    void z;
    const out = Math.max(0, Math.min(1, (Math.abs(x) - 0.14) / 0.16)) * Math.max(0, Math.min(1, (1.4 - y) / 0.12));
    give(BONE.chest, 1 - out * 0.62);
    give(x > 0 ? BONE.armL : BONE.armR, out * 0.62);
  };

  // Lying in a heap behind the neck, with the lining showing.
  const heap = rough(
    without(
      blend([ring([0, 1.392, 0.004], 0.128, 0.122, 0.044, [0.34, 0, 0]), egg([0, 1.352, -0.165], [0.158, 0.105, 0.115], [-0.35, 0, 0])], 0.07),
      egg([0, 1.436, -0.16], [0.112, 0.088, 0.082], [-0.35, 0, 0]),
      0.03,
    ),
    (x, y, z) => 0.009 * Math.abs(Math.sin(Math.atan2(x, z) * 7 + noise3(x * 8, y * 8, z * 8) * 2)) - 0.003,
  );
  // What the strap and the string have to go over.
  const over = [
    lump(coat, BONE.hips, oat, 0.02, { bones: share, whole: filled(CLOTH, noise3) }),
    lump(cape, BONE.chest, brown, 0.014, { bones: capeBones, whole: filled(CAPE, noise3) }),
    down ? lump(heap, BONE.chest, brown, 0.03) : lump(hood, BONE.head, brown, 0.05, { whole: without(without(outside, egg([0, hy - 0.012, F.stoop + 0.17], [0.08, 0.115, 0.1]), 0.02), open, 0.02) }),
  ] as const;
  const right = sleeve(r, 'R', oat, { top: 0.104, elbow: 0.088, cuff: 0.079, short: 0.95, fold: 0.015, band: 0.034 }, brown);

  const body: Lump[] = [
    ...legs(r, { cloth: wool('indigo', 0.8), boot: leather('bark', 0.95), boots: 1.18, high: 0.3, thick: 1, wraps: wool('oatDark', 0.8) }),
    over[0],
    ...sleeve(r, 'L', oat, { top: 0.1, elbow: 0.086, cuff: 0.078, short: 0.95, fold: 0.015, band: 0.034 }, brown),
    ...right,
    // A madder sash, wound twice and tied over one hip. What it is wound out of is laid on afterwards.
    lump(ball([0.165, 0.955, 0.115], 0.044), BONE.spine, madder, 0.012),
    lump(blend([limb([0.175, 0.94, 0.13], [0.212, 0.74, 0.2], 0.026, 0.036), limb([0.212, 0.74, 0.2], [0.21, 0.58, 0.23], 0.036, 0.032)], 0.03), BONE.coatFL, madder, 0.012, { bones: share }),
    lump(blend([limb([0.16, 0.93, 0.135], [0.155, 0.78, 0.215], 0.024, 0.033), limb([0.155, 0.78, 0.215], [0.16, 0.7, 0.235], 0.033, 0.028)], 0.03), BONE.coatFL, madder, 0.012, { bones: share }),
    over[1],
    over[2],
    lump(tip1, BONE.tail, brown, 0.06, { bones: droop }),
    lump(tip2, BONE.tail2, brown, 0.04, { bones: droop }),
    lump(tip3, BONE.tail2, wool('moorit', 0.85), 0.016, { bones: droop }),
    // The lining, seen only by those she looks at.
    ...(down
      ? [lump(egg([0, 1.436, -0.16], [0.12, 0.096, 0.09], [-0.35, 0, 0]), BONE.chest, felted('madder', 0.8), 0, { dab: true }), neck(F, flesh('skin', 1.04), 0.94)]
      : [
          lump((x: number, y: number, z: number) => inside(x, y, z) - 0.007, BONE.head, felted('madderDeep', play ? 1.1 : 0.5), 0, { dab: true }),
          // The rim, turned over.
          lump(ring(lip, play ? 0.122 : 0.108, play ? 0.166 : 0.158, 0.021, [Math.PI / 2 + slope, 0, 0]), BONE.head, play ? felted('moorit', 1.9) : wool('moorit', 1.35), 0.02),
          neck(F, play ? flesh('skin', 1.04) : felted('madderDeep'), play ? 0.94 : undefined),
        ]),
    // Braid, round the bottom, so that they can see where it stops from the back row.
    ...(play ? [lump((x: number, y: number, z: number) => Math.max(coat(x, y, z) - 0.007, Math.abs(y - 0.41 + 0.03 * Math.max(0, -z / Math.max(Math.hypot(x, z), 0.01))) - 0.015), BONE.hips, { ...wool('gold', 0.62), rough: 0.5 }, 0.004, { bones: share })] : []),
  ];

  const face = play
    ? head(r, F, {
        skin: 'skin', light: down ? 1.02 : 1.12, width: 0.93, jaw: 0.9, chin: 1.16, cheeks: 1.1, nose: 1.24, noseWide: 0.86, noseDrop: 0.3, brow: 0.72, browColor: down ? 'ginger' : 'black', browTilt: 0.42,
        lips: down ? 1 : 1.25, mouthWide: 1.06, blush: down ? 0.75 : 1.3, ears: down ? 1.12 : 0, chinLight: 1.1,
      })
    : head(r, F, { skin: 'skinTan', width: 0.95, jaw: 0.96, chin: 1, cheeks: 0.98, nose: 1.05, noseWide: 0.92, brow: 1, browColor: 'bark', browTilt: -0.15, blush: 0.9, ears: 0, chinLight: 1.22 });
  // Hair that has given up on the hood.
  const hair = straws(play ? 'ginger' : 'bark', play ? 0.72 : 0.75);
  if (down)
    // What there is of it has been under a hood since Tuesday.
    face.push(
      lump(rough(without(blend([egg([0, hy + 0.04, F.stoop - 0.02], [0.112, 0.116, 0.124]), egg([0, hy - 0.05, F.stoop - 0.05], [0.104, 0.09, 0.09])], 0.05), egg([0, hy + 0.012, F.stoop + 0.13], [0.092, 0.122, 0.092]), 0.02), (x, y, z) => -0.006 * Math.abs(Math.sin(Math.atan2(x, z) * 13 + noise3(x * 12, y * 9, z * 12) * 3))), BONE.head, hair, 0.01),
      lump(limb([-0.012, 1.672, 0.1], [0.036, 1.7, 0.066], 0.017, 0.006), BONE.head, hair, 0.012),
      lump(limb([0.02, 1.666, 0.104], [-0.022, 1.694, 0.082], 0.015, 0.006), BONE.head, hair, 0.012),
    );
  else face.push(
    lump(limb([-0.05, 1.655, 0.125], [0.042, 1.6, 0.156], 0.02, 0.011), BONE.head, hair, 0.012),
    lump(limb([-0.062, 1.645, 0.12], [-0.078, 1.545, 0.128], 0.02, 0.009), BONE.head, hair, 0.012),
    lump(limb([0.05, 1.65, 0.12], [0.083, 1.56, 0.118], 0.019, 0.009), BONE.head, hair, 0.012),
    lump(egg([0, 1.62, 0.02], [0.103, 0.08, 0.115]), BONE.head, hair, 0.01),
  );

  const whole = fieldOf(body);
  // Just to one side of the split up the back, or the lowest one falls through it.
  const seam = SEAM.map((y): P3 => [0, y, onto(whole, [0.035, y, -0.8], [0, 0, 1])[2]]);
  return {
    frame: F,
    rest: r,
    body,
    face,
    hands: (['L', 'R'] as const).flatMap((s) => hand(r, s, down ? flesh('skin', 1.0) : leather('oatDark', play ? 1.5 : 0.75), down ? 1 : 1.12)),
    weapon: down ? [] : tongue(play),
    seam,
    modest: { above: 0.66, lining: oat.color.map((v) => v * 0.5) as [number, number, number] },
    extra: (out, far) => {
      eyes(out, r, F, play ? { size: 1.08, pupil: 1.05, iris: 'indigo', lid: down ? [0.42, 0.21, 0.14] : [0.13, 0.15, 0.27] } : { size: 1.02, pupil: 1.12, iris: 'moss', lid: [0.3, 0.13, 0.075] });
      // What the Tongue hangs on: over one shoulder, under the other arm, and round behind, where it is tied to it twice.
      const leather_ = { ...leather('bark', 0.92), rough: 0.62 };
      const worn: Field = fieldOf([...over, ...right]);
      // And under the sash, or it stops at the edge of a fold and is fast to nothing.
      const [top, foot]: [P3, P3] = [[-0.2, 1.392, -0.012], [0.207, 0.956, 0.0]];
      if (!down) baldric(out, worn, top, foot, 0.026, leather_, metal(play ? 'gold' : 'ironWorn', 0.85), far);
      // The sash: twice round, in four thicknesses, and pulled tight enough that it doesn't follow every fold.
      const waist = fieldOf([over[0]]);
      const N = 40;
      const round = (y: number, lean: number): ((a: number) => P3) => {
        let r = Array.from({ length: N }, (_, i) => {
          const a = (i / N) * Math.PI * 2;
          const p = onto(waist, [Math.sin(a) * 0.5, y, Math.cos(a) * 0.5], [-Math.sin(a), 0, -Math.cos(a)]);
          return Math.hypot(p[0], p[2]);
        });
        for (let n = 0; n < 10; n++) r = r.map((x, i) => Math.max(x, ((r[(i + 1) % N] as number) + (r[(i + N - 1) % N] as number)) * 0.4985));
        return (u) => {
          const t = (((u % 1) + 1) % 1) * N;
          const [i, f] = [Math.floor(t) % N, t % 1];
          const d = (r[i] as number) * (1 - f) + (r[(i + 1) % N] as number) * f + 0.007;
          const a = u * Math.PI * 2;
          return [Math.sin(a) * d, y + lean * Math.sin(a + 0.4) + 0.004 * Math.sin(a * 5 + y * 90), Math.cos(a) * d];
        };
      };
      for (const [y, lean, k] of [[0.992, 0.014, 1], [0.97, 0.013, 0.9], [0.945, -0.01, 1.04], [0.922, -0.012, 0.92]] as const)
        pole(out, round(y, lean), (u) => 0.0155 * k * (1 + 0.1 * Math.sin(u * 41 + y * 70)), { ...madder, color: [madder.color[0] * k, madder.color[1] * k, madder.color[2] * k] }, BONE.spine, { sides: far ? 4 : 7, steps: far ? 20 : 56 });
      // A toggle at the throat, whittled out of something pale, and the two loops of string that hold it.
      const at = (x: number, y: number, up: number): P3 => {
        const p = onto(worn, [x, y, 0.7], [0, 0, -1]);
        return [x, y, p[2] + up];
      };
      const wood = { ...timber('timberPale', 0.95), scale: 3.2 };
      pole(out, through([at(-0.06, 1.314, 0.019), at(0, 1.321, 0.027), at(0.062, 1.33, 0.019)]), (u) => 0.0168 * Math.sin(Math.PI * (0.09 + 0.82 * u)) ** 0.42 * (1 - 0.24 * Math.exp(-(((u - 0.5) / 0.07) ** 2))), wood, BONE.chest, { sides: far ? 6 : 10, steps: far ? 6 : 16 });
      const string = leather('oatDark', 1.05);
      for (const m of [1, -1]) {
        const y = 1.321 + m * 0.006;
        const line = through([at(m * 0.092, y + 0.002, 0), at(m * 0.045, y + 0.016, 0.006), at(m * 0.007, y + 0.013, 0.043), at(m * 0.007, y - 0.013, 0.043), at(m * 0.045, y - 0.016, 0.006), at(m * 0.092, y - 0.002, 0)]);
        cord(out, line, 0.004, string, BONE.chest, { turns: 9, steps: far ? 14 : 36, sides: far ? 4 : 6 });
      }
    },
    tone: (p, n, c) => {
      // Mud up the hem, soot on the shoulders, and worn thin at the elbows.
      const mud = Math.max(0, Math.min(1, (0.56 - p[1] + noise3(p[0] * 7, p[1] * 3, p[2] * 7) * 0.2) / 0.4));
      const y = play ? 0 : mud ** 0.8 * 0.86;
      c[0] += (0.072 - c[0]) * y;
      c[1] += (0.05 - c[1]) * y;
      c[2] += (0.034 - c[2]) * y;
      // Wool dyed in more than one pot.
      const pot = 1 + n[1] * 0.06 + noise3(p[0] * 3.1, p[1] * 2.3 + 4, p[2] * 3.1) * (play ? 0.09 : 0.2);
      const warm = noise3(p[0] * 2.2 + 7, p[1] * 1.9, p[2] * 2.2) * 0.07;
      c[0] *= pot * (1 + warm);
      c[1] *= pot;
      c[2] *= pot * (1 - warm);
    },
  };
}
