// Animals. None of them knows what is being said about anybody.

import { hash, noise3 } from '../render/noise.ts';
import { ball, blend, egg, limb, lump, ring, rough, slab, type Lump, type P3, type Rgb, type Skin } from './kit.ts';
import { sculpt, type Skinned } from './mesh.ts';
import { felted, leather, straws, wool } from './skins.ts';
import { straw } from './straw.ts';
import { cord, pole, through } from './sweep.ts';

type Thin = (into: Skinned, plain: boolean) => void;
const B = 0;
const span = (n: number, a: number, b: number): number => a + (b - a) * hash(n);
const dyed = (s: Skin, k: number): Skin => ({ ...s, color: s.color.map((c) => c * k) as unknown as Rgb });
const unit = (p: P3): P3 => {
  const l = Math.hypot(...p) || 1;
  return [p[0] / l, p[1] / l, p[2] / l];
};
const cross = (a: P3, b: P3): P3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];

interface Fleece {
  n: number;
  seed: number;
  /** Which way it falls at a place, how long it is there, and how much paler than the rest. Nothing grows where it is told `null`. */
  lie: (p: P3, n: P3, k: number) => { way: P3; long: number; tone?: number } | null;
  wide: number;
  /** How far it goes from side to side on the way down, and how often. */
  wave: number;
  turns: number;
  steps: number;
  /** How far the end of it stands off what it lies on. */
  lift: number;
  skin: Skin;
}

/** Locks of wool, each growing out of the skin that was sculpted from `from` on, and lying on the ones below it. */
function grow(into: Skinned, from: number, o: Fleece): void {
  const end = into.position.length / 3;
  const every = (end - from) / o.n;
  for (let i = 0; i < o.n; i++) {
    const v = from + Math.min(end - from - 1, Math.floor((i + hash(o.seed + i * 7)) * every));
    const p = [0, 1, 2].map((c) => into.position[v * 3 + c]) as unknown as P3;
    const n = [0, 1, 2].map((c) => into.normal[v * 3 + c]) as unknown as P3;
    const how = o.lie(p, n, i + o.seed);
    // Nor on anything dark, which is a leg or a tail and has its own.
    if (!how || (into.color[v * 3] as number) < 0.2) continue;
    const k = how.way[0] * n[0] + how.way[1] * n[1] + how.way[2] * n[2];
    const way = unit([how.way[0] - n[0] * k, how.way[1] - n[1] * k, how.way[2] - n[2] * k]);
    const aside = cross(n, way);
    const phase = span(o.seed + i * 3, 0, 6.28);
    const lift = o.lift * span(o.seed + i * 5, 0.6, 1.4);
    const points = Array.from({ length: o.steps + 1 }, (_, j): P3 => {
      const u = j / o.steps;
      const w = o.wave * Math.sin(phase + u * o.turns * 6.283) * Math.min(1, u * 3);
      const h = 0.004 + lift * u ** 1.5 + o.wave * 0.5 * Math.cos(phase + u * o.turns * 6.283) * Math.min(1, u * 3);
      return [p[0] + way[0] * how.long * u + aside[0] * w + n[0] * h, p[1] + way[1] * how.long * u + aside[1] * w + n[1] * h, p[2] + way[2] * how.long * u + aside[2] * w + n[2] * h];
    });
    straw(into, points, n, o.wide * span(o.seed + i * 11, 0.8, 1.25), { ...o.skin, way }, span(o.seed + i * 13, 0.84, 1.16) * (how.tone ?? 1), { foot: 0.62, end: 0.35 });
  }
}

// ---------------------------------------------------------------- Duchess

/** Duchess, lying down with her feet under her, facing along z. She has heard it before. */
export const sheep: Thin = (into, plain) => {
  const white = { ...felted('oat', 0.86), scale: 3 };
  const lock: Skin = { ...straws('oat', 0.95), scale: 3.4, rough: 1, fuzz: 0.85 };
  const face = leather('bark', 0.78);
  const curl = (x: number, y: number, z: number): number => 0.012 * noise3(x * 11, y * 11, z * 11);
  const back = blend([egg([0, 0.29, -0.14], [0.26, 0.26, 0.4]), egg([0.02, 0.35, 0.16], [0.19, 0.23, 0.22])], 0.12);
  const neck = limb([0.01, 0.42, 0.22], [0, 0.63, 0.36], 0.15, 0.105);
  const body: Lump[] = [
    lump(rough(blend([back, neck], 0.09), curl), B, white, 0.03),
    ...[1, -1].flatMap((m) => [
      // Folded under, with the hoof tucked in where the knee was.
      lump(blend([limb([0.14 * m, 0.1, 0.2], [0.125 * m, 0.05, 0.4], 0.045, 0.036), limb([0.125 * m, 0.045, 0.4], [0.105 * m, 0.035, 0.27], 0.036, 0.026)], 0.02), B, face, 0.02),
      lump(limb([0.106 * m, 0.032, 0.275], [0.1 * m, 0.03, 0.225], 0.029, 0.031), B, leather('black', 1.2), 0.006),
      lump(blend([limb([0.2 * m, 0.09, -0.36], [0.25 * m, 0.05, -0.2], 0.055, 0.036), limb([0.25 * m, 0.045, -0.2], [0.262 * m, 0.035, -0.05], 0.034, 0.026)], 0.02), B, face, 0.02),
      lump(limb([0.262 * m, 0.032, -0.055], [0.264 * m, 0.03, 0.0], 0.029, 0.031), B, leather('black', 1.2), 0.006),
    ]),
  ];
  // A long face with a great deal of nose to it, held as if there were a smell.
  const head: Lump[] = [
    lump(blend([egg([0, 0.735, 0.42], [0.082, 0.09, 0.11]), limb([0, 0.725, 0.47], [0, 0.655, 0.63], 0.066, 0.046), egg([0, 0.735, 0.545], [0.04, 0.036, 0.09], [0.42, 0, 0])], 0.035), B, face, 0.02),
    lump(slab([0, 0.63, 0.66], [0.035, 0.0035, 0.03], 0.002, [0.2, 0, 0]), B, face, 0.004, { cut: true }),
    ...[1, -1].flatMap((m) => [
      // Ears, straight out and then down, like somebody else's hands.
      lump(blend([limb([0.07 * m, 0.775, 0.38], [0.15 * m, 0.775, 0.37], 0.026, 0.03), egg([0.19 * m, 0.735, 0.372], [0.042, 0.062, 0.016], [0, 0, 0.6 * m])], 0.03), B, face, 0.02),
      lump(ball([0.067 * m, 0.752, 0.488], 0.0195), B, { ...leather('gold', 1.1), rough: 0.12 }, 0.002),
      lump(egg([0.0785 * m, 0.751, 0.4985], [0.0085, 0.0065, 0.0125], [0, 0.5 * m, 0]), B, { ...leather('black', 0.4), rough: 0.1 }, 0.001),
      // The lids come half way down and have no plans.
      lump(egg([0.066 * m, 0.7675, 0.488], [0.0245, 0.0145, 0.026], [0.25, 0, 0.25 * m]), B, dyed(face, 0.86), 0.004),
      lump(egg([0.0185 * m, 0.662, 0.672], [0.0075, 0.005, 0.006], [0, 0, 0.7 * m]), B, leather('black', 0.7), 0.004),
    ]),
  ];
  const box = { min: [-0.62, -0.04, -0.75] as P3, max: [0.62, 1.05, 0.95] as P3 };
  if (plain) {
    sculpt(body, { ...box, cell: 0.05, plain }, into);
    sculpt(head, { ...box, cell: 0.032, plain }, into);
    return;
  }
  const from = into.position.length / 3;
  sculpt(body, { ...box, cell: 0.034 }, into);
  // Parted down the middle, and every lock of it brushed. He does it on Sundays.
  grow(into, from, {
    n: 540,
    seed: 11,
    wide: 0.05,
    wave: 0.011,
    turns: 1.7,
    steps: 6,
    lift: 0.012,
    skin: lock,
    lie: (p, n, k) => {
      if (p[1] < 0.1 && n[1] < 0.2) return null;
      const out = Math.sign(p[0]) * Math.min(1, 0.25 + Math.abs(p[0]) * 7);
      const rump = Math.max(0, (-0.35 - p[2]) * 5);
      return { way: [out * (n[1] > 0.4 ? 1 : 0.15) + span(k, -0.25, 0.25), -0.8, -rump + (p[2] > 0.25 ? 0.25 : 0) + span(k + 1, -0.2, 0.2)], long: Math.min(span(k + 2, 0.13, 0.21), Math.max(0.05, p[1] - 0.01)), tone: 0.82 + 0.4 * Math.min(1, p[1] / 0.5) };
    },
  });
  sculpt(head, { ...box, cell: 0.0105 }, into);
  // A fringe.
  for (let i = 0; i < 26; i++) {
    const a = -1.5 + (i / 25) * 3;
    const r = span(i, 0.02, 0.06);
    const c: P3 = [Math.sin(a) * r, 0.822 - Math.abs(a) * 0.012, 0.4 + Math.cos(a) * r * 0.9];
    const long = span(i + 40, 0.075, 0.12);
    const pts = [0, 0.3, 0.62, 1].map((u): P3 => [c[0] + Math.sin(a) * (0.03 * u + 0.035 * u * u) + 0.006 * Math.sin(u * 7 + i), c[1] + 0.018 * Math.sin(u * 2.6) - long * u * u, c[2] + (0.055 * Math.sin(u * 1.7) + 0.01) * Math.max(0.25, Math.cos(a))]);
    straw(into, pts, unit([Math.sin(a), 0.5, Math.cos(a)]), 0.03, lock, span(i, 0.92, 1.2), { foot: 0.7, end: 0.4 });
  }
  // A ribbon. It was a present, from herself, he thinks.
  const tie = wool('madder', 1.05);
  cord(into, (u) => [Math.sin(u * 6.283) * 0.137, 0.57 + 0.035 * Math.cos(u * 6.283), 0.325 + Math.cos(u * 6.283) * 0.128], 0.013, tie, B, { turns: 9, steps: 34, sides: 5 });
  for (const m of [-1, 1]) {
    pole(into, through([[0, 0.605, 0.47], [0.05 * m, 0.635, 0.485], [0.075 * m, 0.605, 0.485], [0.045 * m, 0.585, 0.482], [0, 0.603, 0.474]]), () => 0.0095, tie, B, { sides: 5, steps: 12 });
    pole(into, through([[0, 0.602, 0.472], [0.022 * m, 0.55, 0.488], [0.035 * m, 0.49, 0.47]]), (u) => 0.0095 - 0.003 * u, tie, B, { sides: 5, steps: 6 });
  }
};

// ---------------------------------------------------------------- Parson

const WHITE: Skin = { ...straws('oatPale', 0.82), scale: 4.2, rough: 0.95, fuzz: 0.6 };
const BLACK: Skin = { ...straws('black', 2.1), scale: 4.2, rough: 0.9, fuzz: 0.5 };
const HOOF: Skin = { ...leather('bark', 0.62), rough: 0.4 };

/** Which way a goat's head has got to, and how far. `at` is the back of the skull, and it looks along z unless it is turned. */
interface Look {
  at: P3;
  yaw?: number;
  /** Nose down. */
  nod?: number;
}

const placed = (l: Look): ((p: P3) => P3) => {
  const [sy, cy, sn, cn] = [Math.sin(l.yaw ?? 0), Math.cos(l.yaw ?? 0), Math.sin(l.nod ?? 0), Math.cos(l.nod ?? 0)];
  return ([x, y0, z0]) => {
    const [y, z] = [y0 * cn - z0 * sn, y0 * sn + z0 * cn];
    return [l.at[0] + x * cy + z * sy, l.at[1] + y, l.at[2] - x * sy + z * cy];
  };
};

/** Black to the shoulders, with a white collar, which is how he came by the name. */
function goatHead(l: Look): { lumps: Lump[]; drawn: (into: Skinned) => void } {
  const at = placed(l);
  const turn: P3 = [l.nod ?? 0, l.yaw ?? 0, 0];
  const tilt = (x: number, z = 0): P3 => [turn[0] + x, turn[1], z];
  const lumps: Lump[] = [
    lump(blend([egg(at([0, 0.01, 0.03]), [0.062, 0.07, 0.085], turn), limb(at([0, 0.0, 0.07]), at([0, -0.055, 0.2]), 0.05, 0.034), egg(at([0, 0.025, 0.09]), [0.036, 0.03, 0.07], tilt(0.32))], 0.03), B, BLACK, 0.02),
    // A white blaze down the nose, and a white lip.
    lump(egg(at([0, 0.013, 0.145]), [0.017, 0.026, 0.085], tilt(0.42)), B, WHITE, 0.006, { dab: true }),
    lump(egg(at([0, -0.068, 0.205]), [0.03, 0.02, 0.03], turn), B, dyed(WHITE, 0.92), 0.012),
    lump(slab(at([0, -0.07, 0.225]), [0.026, 0.003, 0.03], 0.002, tilt(0.35)), B, BLACK, 0.003, { cut: true }),
    ...[1, -1].flatMap((m) => [
      lump(blend([limb(at([0.05 * m, 0.03, 0.0]), at([0.115 * m, 0.022, -0.012]), 0.018, 0.02), egg(at([0.15 * m, 0.005, -0.012]), [0.048, 0.024, 0.011], [turn[0], turn[1], -0.35 * m])], 0.02), B, BLACK, 0.012),
      lump(ball(at([0.049 * m, 0.018, 0.078]), 0.0165), B, { ...leather('goldPale', 1.05), rough: 0.12 }, 0.002),
      // Goats have the same eyes as sheep, and more behind them.
      lump(egg(at([0.0585 * m, 0.018, 0.0865]), [0.0072, 0.0045, 0.0105], [turn[0], turn[1] + 0.6 * m, 0]), B, { ...leather('black', 0.4), rough: 0.1 }, 0.001),
      lump(egg(at([0.05 * m, 0.0325, 0.078]), [0.021, 0.01, 0.022], [turn[0], turn[1], -0.3 * m]), B, BLACK, 0.003),
      lump(egg(at([0.0135 * m, -0.05, 0.229]), [0.0055, 0.004, 0.005], [turn[0], turn[1], 0.6 * m]), B, leather('madderDeep', 0.6), 0.003),
    ]),
  ];
  const drawn = (into: Skinned): void => {
    const horn: Skin = { ...leather('timberPale', 0.9), rough: 0.42 };
    for (const m of [1, -1]) {
      // Up, back, and out at the ends. They have rings on, one for every year he has got away with it.
      const line = through([[0.026 * m, 0.055, 0.02], [0.036 * m, 0.15, -0.012], [0.062 * m, 0.24, -0.075], [0.115 * m, 0.3, -0.165], [0.175 * m, 0.315, -0.23]].map((p) => at(p as unknown as P3)));
      pole(into, line, (u) => 0.0225 * (1 - u) ** 0.75 + 0.003 + 0.0022 * (1 - u) * Math.sin(u * 75), horn, B, { sides: 9, steps: 46, seed: m + 3 });
    }
    // The beard is most of the sermon.
    for (let i = 0; i < 16; i++) {
      const a = i * 2.4;
      const r = 0.02 * Math.sqrt((i + 0.5) / 16);
      const c = at([Math.cos(a) * r, -0.078, 0.165 + Math.sin(a) * r * 1.5]);
      const long = span(i + 3, 0.09, 0.15);
      const pts = [0, 0.35, 0.7, 1].map((u): P3 => [c[0] + Math.cos(a) * 0.012 * u + 0.004 * Math.sin(u * 6 + i), c[1] - long * u, c[2] + Math.sin(a) * 0.01 * u - 0.02 * u * u]);
      straw(into, pts, unit([Math.cos(a), 0.1, Math.sin(a) + 0.3]), 0.017, WHITE, span(i, 0.95, 1.2), { foot: 0.7, end: 0.3 });
    }
  };
  return { lumps, drawn };
}

/** A leg from here to there, by way of a knee, with a hoof on it. */
const goatLeg = (hip: P3, knee: P3, foot: P3, r = 0.04): Lump[] => {
  const d = unit([foot[0] - knee[0], foot[1] - knee[1], foot[2] - knee[2]]);
  const over = (k: number): P3 => [foot[0] + d[0] * k, foot[1] + d[1] * k, foot[2] + d[2] * k];
  return [lump(limb(hip, knee, r * 1.25, r * 0.62), B, WHITE, 0.03), lump(blend([limb(knee, over(-0.035), r * 0.62, r * 0.46), ball(knee, r * 0.7)], 0.015), B, BLACK, 0.014), lump(limb(over(-0.03), over(0.012), r * 0.6, r * 0.72), B, HOOF, 0.006)];
};

function goatOf(into: Skinned, plain: boolean, o: { body: Lump[]; legs: Lump[]; head: Look; box: { min: P3; max: P3 }; lie: Fleece['lie'] }): void {
  const { lumps, drawn } = goatHead(o.head);
  if (plain) {
    sculpt([...o.body, ...o.legs], { ...o.box, cell: 0.042, plain }, into);
    sculpt(lumps, { ...o.box, cell: 0.028, plain }, into);
    const at = placed(o.head);
    for (const m of [1, -1]) pole(into, through([[0.03 * m, 0.05, 0], [0.062 * m, 0.24, -0.075], [0.17 * m, 0.315, -0.23]].map((p) => at(p as unknown as P3))), (u) => 0.02 * (1 - u) + 0.004, HOOF, B, { sides: 4, steps: 4, plain });
    return;
  }
  const from = into.position.length / 3;
  sculpt(o.body, { ...o.box, cell: 0.024 }, into);
  grow(into, from, { n: 330, seed: 5, wide: 0.034, wave: 0.004, turns: 0.8, steps: 4, lift: 0.014, skin: WHITE, lie: o.lie });
  sculpt(o.legs, { ...o.box, cell: 0.017 }, into);
  sculpt(lumps, { ...o.box, cell: 0.0098 }, into);
  drawn(into);
}

const BAND = (c: P3, r: number, tilt: P3): Lump => lump(ring(c, r, r, 0.021, tilt), B, { ...WHITE, color: dyed(felted('linen', 1.05), 1).color }, 0.012);

/** Parson, on his own feet, for the moment. He faces along z. */
export const goat: Thin = (into, plain) =>
  goatOf(into, plain, {
    body: [
      lump(rough(blend([egg([0, 0.55, -0.2], [0.135, 0.145, 0.21]), egg([0, 0.54, 0.08], [0.13, 0.16, 0.19]), limb([0, 0.53, -0.1], [0, 0.52, 0.05], 0.15, 0.15)], 0.08), (x, y, z) => 0.006 * noise3(x * 14, y * 14, z * 14)), B, WHITE, 0.03),
      lump(limb([0, 0.6, 0.2], [0, 0.83, 0.35], 0.095, 0.062), B, BLACK, 0.03),
      BAND([0, 0.645, 0.23], 0.092, [1.0, 0, 0]),
      lump(limb([0, 0.66, -0.39], [0, 0.735, -0.45], 0.032, 0.02), B, BLACK, 0.02),
    ],
    legs: [
      ...goatLeg([0.075, 0.47, 0.14], [0.082, 0.25, 0.15], [0.084, 0.012, 0.145]),
      ...goatLeg([-0.075, 0.47, 0.14], [-0.082, 0.25, 0.165], [-0.084, 0.012, 0.18]),
      ...goatLeg([0.085, 0.47, -0.28], [0.09, 0.26, -0.33], [0.09, 0.012, -0.29], 0.044),
      ...goatLeg([-0.085, 0.47, -0.28], [-0.09, 0.26, -0.36], [-0.09, 0.012, -0.33], 0.044),
    ],
    head: { at: [0, 0.87, 0.37], nod: 0.18 },
    box: { min: [-0.36, -0.03, -0.62], max: [0.36, 1.3, 0.75] },
    lie: (p, n, k) => (p[1] > 0.66 && p[2] > 0.2 ? null : { way: [Math.sign(p[0]) * 0.5 + span(k, -0.2, 0.2), -1, -0.45 + span(k + 1, -0.2, 0.2)], long: n[1] < 0 ? span(k + 2, 0.09, 0.14) : span(k + 2, 0.06, 0.1), tone: n[1] < -0.2 ? 0.82 : 1.04 }),
  });

/**
 * And across somebody's shoulders, with his chin on the top of their hood. Nought is the middle of the back of their neck;
 * his front legs come down over their left shoulder and his back ones over their right, to where hands can get hold of them.
 */
export const goatSlung: Thin = (into, plain) =>
  goatOf(into, plain, {
    body: [
      lump(
        rough(blend([egg([-0.26, 0.05, -0.1], [0.185, 0.135, 0.14], [0, 0.5, 0.18]), egg([0.02, 0.1, -0.175], [0.23, 0.145, 0.135]), egg([0.27, 0.06, -0.09], [0.175, 0.14, 0.14], [0, -0.55, -0.12])], 0.09), (x, y, z) => 0.006 * noise3(x * 14, y * 14, z * 14)),
        B,
        WHITE,
        0.03,
      ),
      lump(blend([limb([0.3, 0.1, -0.13], [0.23, 0.3, -0.2], 0.1, 0.078), limb([0.23, 0.3, -0.2], [0.04, 0.43, -0.13], 0.078, 0.06)], 0.05), B, BLACK, 0.03),
      BAND([0.29, 0.165, -0.15], 0.1, [0.25, 0, 0.25]),
      lump(limb([-0.41, 0.08, -0.05], [-0.49, 0.13, -0.06], 0.032, 0.02), B, BLACK, 0.02),
    ],
    legs: [
      ...goatLeg([0.33, 0.02, 0.0], [0.28, -0.12, 0.16], [0.14, -0.3, 0.27]),
      ...goatLeg([0.27, 0.0, 0.02], [0.2, -0.12, 0.2], [0.09, -0.33, 0.28]),
      ...goatLeg([-0.33, 0.02, 0.0], [-0.29, -0.13, 0.16], [-0.15, -0.31, 0.26], 0.044),
      ...goatLeg([-0.27, 0.0, 0.02], [-0.21, -0.13, 0.2], [-0.1, -0.34, 0.27], 0.044),
    ],
    head: { at: [0.015, 0.452, -0.085], nod: 0.1, yaw: -0.05 },
    box: { min: [-0.62, -0.42, -0.5], max: [0.62, 0.98, 0.5] },
    lie: (p, n, k) => (p[1] > 0.2 && p[0] > 0.0 ? null : { way: [span(k, -0.4, 0.4), -1, (p[2] > -0.12 ? 0.35 : -0.25) + span(k + 1, -0.2, 0.2)], long: n[1] < 0 ? span(k + 2, 0.08, 0.13) : span(k + 2, 0.06, 0.1), tone: n[1] < -0.2 ? 0.82 : 1.04 }),
  });

// ---------------------------------------------------------------- Button

const NEW: Skin = { ...felted('oatPale', 0.98), scale: 3.6 };
const SOCK = leather('bark', 0.62);

/** Three weeks old. It is mostly ears, and what is left over is knees. */
function lambHead(l: Look): Lump[] {
  const at = placed(l);
  const turn: P3 = [l.nod ?? 0, l.yaw ?? 0, 0];
  return [
    lump(blend([egg(at([0, 0.02, 0.0]), [0.05, 0.052, 0.058], turn), limb(at([0, 0.006, 0.035]), at([0, -0.018, 0.094]), 0.036, 0.025)], 0.022), B, dyed(NEW, 0.95), 0.012),
    // Pink, and usually wet.
    lump(egg(at([0, -0.008, 0.116]), [0.013, 0.01, 0.009], turn), B, leather('skinRuddy', 0.85), 0.006),
    lump(slab(at([0, -0.028, 0.108]), [0.016, 0.0022, 0.014], 0.0015, turn), B, SOCK, 0.002, { cut: true }),
    // The one patch, round the one eye, which is where the name comes from.
    lump(egg(at([0.04, 0.03, 0.03]), [0.024, 0.028, 0.03], turn), B, SOCK, 0.006, { dab: true }),
    // The same hat they all have.
    lump(rough(egg(at([0, 0.062, -0.012]), [0.036, 0.026, 0.038], turn), (x, y, z) => 0.008 * noise3(x * 60, y * 60, z * 60)), B, NEW, 0.012),
    ...[1, -1].flatMap((m) => [
      lump(blend([limb(at([0.04 * m, 0.04, -0.012]), at([0.078 * m, 0.034, -0.014]), 0.012, 0.013), egg(at([0.106 * m, 0.014, -0.012]), [0.036, 0.021, 0.0085], [turn[0], turn[1], -0.62 * m])], 0.012), B, m > 0 ? SOCK : dyed(NEW, 0.9), 0.006),
      lump(ball(at([0.0385 * m, 0.03, 0.044]), 0.0125), B, { ...leather('black', 0.5), rough: 0.08 }, 0.002),
      lump(egg(at([0.037 * m, 0.0415, 0.042]), [0.0145, 0.0055, 0.0145], [turn[0], turn[1], -0.25 * m]), B, m > 0 ? SOCK : dyed(NEW, 0.82), 0.002),
      lump(egg(at([0.0065 * m, -0.006, 0.1245]), [0.0028, 0.002, 0.0025], turn), B, leather('madderDeep', 0.5), 0.0015),
    ]),
  ];
}
const lambLeg = (hip: P3, knee: P3, foot: P3): Lump[] => [
  lump(blend([limb(hip, knee, 0.027, 0.0165), ball(knee, 0.0185)], 0.01), B, dyed(NEW, 0.94), 0.014),
  lump(limb(knee, foot, 0.0165, 0.0135), B, SOCK, 0.006),
  lump(ball(foot, 0.0165), B, leather('black', 0.9), 0.004),
];
const CURLY = (x: number, y: number, z: number): number => 0.009 * noise3(x * 30, y * 30, z * 30) + 0.004 * noise3(x * 70, y * 70, z * 70);

function lambOf(into: Skinned, plain: boolean, o: { body: Lump[]; legs: Lump[]; head: Look; box: { min: P3; max: P3 } }): void {
  if (plain) {
    sculpt([...o.body, ...o.legs, ...lambHead(o.head)], { ...o.box, cell: 0.02, plain }, into);
    return;
  }
  sculpt(o.body, { ...o.box, cell: 0.0105 }, into);
  sculpt(o.legs, { ...o.box, cell: 0.0082 }, into);
  sculpt(lambHead(o.head), { ...o.box, cell: 0.0056 }, into);
}

/** On her own feet, all four of which have been put down in a hurry. She faces along z. */
export const lamb: Thin = (into, plain) =>
  lambOf(into, plain, {
    body: [
      lump(rough(blend([egg([0, 0.255, -0.055], [0.078, 0.082, 0.1]), egg([0, 0.262, 0.05], [0.07, 0.08, 0.082]), limb([0, 0.3, 0.09], [0, 0.375, 0.145], 0.05, 0.036)], 0.05), CURLY), B, NEW, 0.02),
      lump(limb([0, 0.29, -0.145], [0.012, 0.19, -0.178], 0.018, 0.014), B, NEW, 0.014),
    ],
    legs: [
      ...lambLeg([0.045, 0.215, 0.08], [0.052, 0.115, 0.075], [0.085, 0.014, 0.1]),
      ...lambLeg([-0.045, 0.215, 0.08], [-0.046, 0.115, 0.09], [-0.088, 0.014, 0.085]),
      ...lambLeg([0.048, 0.21, -0.095], [0.05, 0.125, -0.14], [0.076, 0.014, -0.108]),
      ...lambLeg([-0.048, 0.21, -0.095], [-0.044, 0.125, -0.145], [-0.08, 0.014, -0.14]),
    ],
    head: { at: [0.004, 0.41, 0.16], nod: 0.1, yaw: 0.16 },
    box: { min: [-0.2, -0.02, -0.26], max: [0.2, 0.54, 0.34] },
  });

/** And off them: laid across somebody's hands, with all four hanging down. Nought is the underneath of her middle. */
export const lambHeld: Thin = (into, plain) =>
  lambOf(into, plain, {
    body: [
      lump(rough(blend([egg([-0.06, 0.075, 0], [0.1, 0.08, 0.076]), egg([0.05, 0.082, 0], [0.082, 0.078, 0.07]), limb([0.1, 0.11, 0.0], [0.165, 0.175, 0.03], 0.05, 0.036)], 0.05), CURLY), B, NEW, 0.02),
      lump(limb([-0.15, 0.095, 0], [-0.19, 0.0, 0.012], 0.018, 0.014), B, NEW, 0.014),
    ],
    legs: [
      ...lambLeg([0.075, 0.035, 0.045], [0.1, -0.065, 0.062], [0.112, -0.165, 0.05]),
      ...lambLeg([0.075, 0.035, -0.045], [0.088, -0.07, -0.055], [0.066, -0.168, -0.062]),
      ...lambLeg([-0.095, 0.03, 0.045], [-0.09, -0.07, 0.07], [-0.13, -0.155, 0.055]),
      ...lambLeg([-0.095, 0.03, -0.045], [-0.12, -0.06, -0.06], [-0.1, -0.165, -0.07]),
    ],
    head: { at: [0.19, 0.205, 0.05], nod: 0.12, yaw: 0.62 },
    box: { min: [-0.26, -0.21, -0.2], max: [0.36, 0.34, 0.26] },
  });
