// Whoever comes next. Nobody has ever told her that she is anybody. The coat was cut for somebody a good deal larger,
// and it was such a good coat that it has been turned, and let down, and rolled up at the ends, and there is still more
// of it than there is of her. Everything that was ever sewn on to the last one will fit her too, which is most of the
// trouble with it.

import { noise3 } from '../render/noise.ts';
import { clamp, smooth } from '../sim/vec.ts';
import { onto, type Figure } from './figure.ts';
import { sheet } from './house.ts';
import { HERO } from './hero.ts';
import { add, ball, blend, egg, eyes, filled, hand, head, legs, lump, neck, ring, rough, shapeHang as hang, sleeve, tongue, type Field, type Hang, type Lump, type P3, type Rgb, type Skin } from './kit.ts';
import { fieldOf } from './mesh.ts';
import { BONE, coatBones, restOf } from './rig.ts';
import { felted, flesh, knitted, leather, metal, straws, timber, wool } from './skins.ts';
import { bare } from './souls.ts';
import { coin, cord, pole, through } from './sweep.ts';
import { baldric, rope, wornBy } from './trim.ts';

const F = HERO;
const SEAM = [0.92, 0.81, 0.7, 0.59, 0.48];
/** Where all of her hair is going, and what it is going round. */
export const KNOT: P3 = [0.014, 1.774, -0.074];
const MID: P3 = [0, 1.57, 0.022];
/** What the men who pour bells wear. It was grey. It is the bells that do that. */
const GREEN: Rgb = [0.17, 0.222, 0.178];

export function heirFigure(): Figure & { seam: P3[] } {
  const r = restOf(F);
  // The ends of the rag that it is tied up in. They are made sticking straight out behind, and hung by their joints.
  r.joint[BONE.tail] = [0.012, 1.727, -0.185];
  r.joint[BONE.tail2] = [0.024, 1.717, -0.305];
  const green: Skin = { ...wool('sage'), color: GREEN };
  const lining: Skin = { ...straws('oatPale', 0.84), scale: 5 };
  const madder = { ...wool('madder', 1.0), scale: 6.5 };
  const share = coatBones(F, 0.5);

  const CLOTH: Hang = {
    rings: [
      [1.385, 0.132, 0.11, 0.01],
      [1.318, 0.232, 0.166, 0.002],
      [1.16, 0.252, 0.2, 0.002],
      [1.03, 0.244, 0.2, 0.002],
      [0.95, 0.208, 0.174, 0.0],
      [0.87, 0.248, 0.214, -0.006],
      [0.64, 0.304, 0.278, -0.022],
      [0.3, 0.35, 0.336, -0.042, 0.014],
    ],
    folds: [0.006, 0.066],
    count: 5,
    seed: 11.7,
    hem: (a) => 0.322 + 0.034 * Math.sin(a + 2.3) + 0.012 * Math.sin(a * 4 + 1) - 0.035 * Math.max(0, -Math.cos(a)) + 0.03 * Math.max(0, Math.cos(a)),
    hollow: 0.6,
    thick: 0.025,
  };
  const cloth = hang(CLOTH, noise3);
  const edge = (y: number): number => 0.062 + (1.2 - y) * 0.07;
  /** 1 well inside something square, and 0 outside it. */
  const square = (u: number, v: number, w: number, h: number): number => smooth(clamp((w - Math.abs(u)) / 0.014 + 0.5, 0, 1)) * smooth(clamp((h - Math.abs(v)) / 0.014 + 0.5, 0, 1));
  const coat: Field = (x, y, z) => {
    let d = cloth(x, y, z);
    if (d > 0.1) return d;
    if (z > 0) {
      d -= 0.021 * clamp((edge(y) - x) / 0.016, 0, 1);
      // Pockets that were made for a larger pair of hands, with a flap to each.
      for (const m of [1, -1]) {
        const u = x - 0.172 * m - (y - 0.76) * 0.06 * m;
        d -= 0.013 * square(u, y - 0.755, 0.078, 0.086) + 0.009 * square(u, y - 0.832, 0.084, 0.022);
      }
    } else if (y < 0.9) d += 0.019 * Math.max(0, 1 - Math.abs(x - 0.016 - 0.005 * Math.sin(y * 18)) / 0.013) * Math.min(1, (0.9 - y) * 12);
    return d;
  };
  const body0 = lump(coat, BONE.hips, green, 0.02, { bones: share, whole: filled(CLOTH, noise3) });
  const right = sleeve(r, 'R', green, { top: 0.12, elbow: 0.106, cuff: 0.094, short: 0.56, fold: 0.017, band: 0.076, roll: 1.14 }, lining);
  const left = sleeve(r, 'L', green, { top: 0.12, elbow: 0.106, cuff: 0.094, short: 0.62, fold: 0.017, band: 0.082, roll: 1.14 }, lining);
  const over = [body0] as const;

  // Turned up, because of her ears.
  const round = (y: number): readonly [number, number] => {
    const t = clamp((y - 1.33) / 0.15, 0, 1.2);
    return [0.142 + 0.044 * t, 0.12 + 0.05 * t];
  };
  const collarTop = (a: number): number => 1.36 + 0.118 * smooth(clamp((Math.abs(a) - 0.3) / 1.0, 0, 1)) + 0.01 * Math.sin(a * 2 + 0.7);
  const cone = (x: number, y: number, z: number): number => {
    const [rx, rz] = round(y);
    return (Math.hypot(x / rx, (z + 0.004) / rz) - 1) * Math.min(rx, rz);
  };
  const collar: Field = (x, y, z) => {
    const u = Math.abs(cone(x, y, z)) - 0.008;
    const v = Math.max(y - collarTop(Math.atan2(x, z + 0.004)), 1.322 - y) + 0.008;
    return Math.min(Math.max(u, v), 0) + Math.hypot(Math.max(u, 0), Math.max(v, 0)) - 0.009;
  };

  const body: Lump[] = [
    ...legs(r, { cloth: wool('moorit', 1.1), boot: leather('timber', 0.9), boots: 1.28, high: 0.26, thick: 1.04 }),
    // Somebody else's socks.
    ...(['L', 'R'] as const).map((s) => lump(ring([(s === 'L' ? 1 : -1) * F.hipWide, s === 'L' ? 0.292 : 0.262, 0], 0.07, 0.07, 0.029, [0.05, 0, s === 'L' ? 0.1 : -0.04]), BONE[`shin${s}`], knitted('oat', 0.8), 0.012)),
    ...bare(r, 'skinTan', 1, 0.98),
    body0,
    ...left,
    ...right,
    neck(F, flesh('skinTan', 0.92), 0.96),
  ];

  const face: Lump[] = [
    lump(collar, BONE.chest, green, 0.02),
    // The inside of it, which has never been out in the sun; and nothing that happens to be inside it.
    lump((x, y, z) => Math.max(cone(x, y, z) + 0.003, -cone(x, y, z) - 0.03, y - collarTop(Math.atan2(x, z + 0.004)) - 0.012, 1.3 - y), BONE.chest, { ...felted('sage', 0.6), color: [GREEN[0] * 0.5, GREEN[1] * 0.68, GREEN[2] * 0.62] }, 0, { dab: true }),
    ...head(r, F, {
    skin: 'skinTan', light: 1.02, width: 1.05, jaw: 0.94, chin: 0.94, cheeks: 1.2, nose: 0.86, noseWide: 1.02, noseDrop: -0.12, brow: 1.18, browColor: 'bark', browTilt: -0.06, blush: 0.72, ears: 1.02, mouthWide: 1.02, chinLight: 1.06, eye: 1.1,
    }),
  ];
  const hair: Skin = { ...straws('bark', 1.5), color: [0.066, 0.041, 0.027], rough: 0.5, fuzz: 0.16 };
  // Pulled back as hard as it will go, all of it to the one place.
  const k = ((): readonly P3[] => {
    const d = KNOT.map((v, i) => v - (MID[i] as number));
    const l = Math.hypot(...d);
    const [ax, ay, az] = d.map((v) => v / l) as [number, number, number];
    const side: P3 = [1 - ax * ax, -ax * ay, -ax * az];
    const s = Math.hypot(...side);
    const e: P3 = [side[0] / s, side[1] / s, side[2] / s];
    return [e, [ay * e[2] - az * e[1], az * e[0] - ax * e[2], ax * e[1] - ay * e[0]]];
  })();
  const combed = (f: Field): Field => rough(f, (x, y, z) => {
    const p = [x - MID[0], y - MID[1], z - MID[2]];
    const on = (e: P3): number => (p[0] as number) * e[0] + (p[1] as number) * e[1] + (p[2] as number) * e[2];
    const a = Math.atan2(on(k[0] as P3), on(k[1] as P3));
    return 0.0046 * Math.sin(a * 21 + 3.4 * noise3(x * 6, y * 6, z * 6)) + 0.007 * noise3(x * 8 + 3, y * 8, z * 8);
  });
  // It comes up out of the skin a little at a time, all the way round, and it goes behind both ears. Anything with an
  // edge to it, that covers those, is a hat.
  const lobe = egg([0.108, 1.508, 0.04], [0.026, 0.036, 0.03]);
  const skin = blend([egg([0.006, 1.492, 0.155], [0.096, 0.128, 0.13]), egg([0, 1.42, 0.06], [0.15, 0.06, 0.1]), (x, y, z) => lobe(Math.abs(x), y, z)], 0.022);
  const mass = combed(blend([egg([0, 1.592, 0.004], [0.133, 0.128, 0.145]), egg([0, 1.51, -0.042], [0.112, 0.098, 0.096]), egg([0.008, 1.714, -0.056], [0.06, 0.05, 0.06])], 0.05));
  const cap: Field = (x, y, z) => {
    const d = mass(x, y, z);
    if (d > 0.09) return d;
    const off = skin(x, y, z);
    return Math.max(d + 0.036 * (1 - smooth(clamp(off / 0.058, 0, 1))), -off);
  };
  /** Twice round, and the end pushed through the middle. */
  const wind = (u: number, out: number, up: number): P3 => {
    const a = 0.9 + u * Math.PI * 2 * 1.9;
    const w = 0.052 * (1 - 0.74 * u) + out - 0.012 * Math.max(0, 1 - u * 7);
    return [KNOT[0] + w * Math.sin(a), KNOT[1] - 0.03 + 0.066 * u + 0.008 * Math.sin(a + 0.8) - 0.034 * Math.max(0, 1 - u * 7) + up, KNOT[2] + w * Math.cos(a)];
  };
  const wide = (u: number): number => 0.0345 - 0.008 * u;
  const wound = rough(blend(Array.from({ length: 24 }, (_, i) => ball(wind(i / 23, 0, 0), wide(i / 23))), 0.005), (x, y, z) => 0.0035 * noise3(x * 24, y * 24, z * 24));
  const rag = (_x: number, _y: number, z: number, give: (b: number, w: number) => void): void => {
    const a = smooth((-0.155 - z) / 0.08);
    const b = smooth((-0.265 - z) / 0.1);
    give(BONE.head, 1 - a);
    give(BONE.tail, a * (1 - b));
    give(BONE.tail2, b);
  };
  face.push(
    lump(cap, BONE.head, hair, 0.012),
    lump(wound, BONE.head, hair, 0.01),
    lump(ring([0.01, 1.728, -0.058], 0.076, 0.073, 0.016, [-0.38, 0, 0.06]), BONE.head, madder, 0.006),
    lump(rough(egg([0.01, 1.736, -0.139], [0.025, 0.021, 0.021], [0.3, 0, 0.4]), (x, y, z) => 0.0035 * Math.sin(x * 160 + z * 90) + 0.002 * noise3(x * 60, y * 60, z * 60)), BONE.head, madder, 0.004),
  );

  const whole = fieldOf(body);
  const seam = SEAM.map((y): P3 => [0, y, onto(whole, [0.05, y, -0.8], [0, 0, 1])[2]]);
  return {
    frame: F,
    rest: r,
    body,
    face,
    hands: [...hand(r, 'L', flesh('skinTan', 1.0), 1.1), ...hand(r, 'R', flesh('skinTan', 1.0), 1.1)],
    weapon: tongue(),
    seam,
    modest: { above: 0.66, lining: [GREEN[0] * 0.5, GREEN[1] * 0.5, GREEN[2] * 0.5] },
    extra: (out, far) => {
      // Two ends of what was a scarf, and then half of a scarf.
      for (const [line, wide, seed] of [
        [through([[0.014, 1.738, -0.128], [0.024, 1.734, -0.2], [0.036, 1.722, -0.3], [0.058, 1.71, -0.43]]), 0.036, 1],
        [through([[0.004, 1.74, -0.13], [-0.026, 1.747, -0.19], [-0.056, 1.741, -0.26], [-0.078, 1.73, -0.35]]), 0.031, 5],
      ] as const) {
        const [n, m] = far ? [5, 2] : [14, 6];
        const rows = Array.from({ length: n + 1 }, (_, i) =>
          Array.from({ length: m + 1 }, (_, j): P3 => {
            const [u, v] = [i / n, (j / m) * 2 - 1];
            const c = line(u);
            // Gathered into the knot, and cut to a fork at the other end with something that wasn't sharp.
            const w = wide * (0.34 + 0.66 * smooth(Math.min(1, u * 3.2)));
            const back = u > 0.99 ? 0.034 * (1 - Math.abs(v)) + 0.004 * Math.sin(j * 5 + seed) : 0;
            const fold = 0.0075 * Math.cos(v * 5.2 + seed) * (1 - u * 0.45) + 0.006 * Math.sin(u * 9 + seed + v);
            return [c[0] + v * w, c[1] + fold, c[2] + back];
          }));
        const from = out.position.length / 3;
        const tone = (_p: P3, i: number, j: number): number => 0.9 + 0.16 * Math.cos((j / m) * 10.4 - 5.2 + seed) - (i === n ? 0.12 : 0);
        sheet(out, [...rows].reverse(), madder, (p, i, j) => tone(p, n - i, j), () => 0.92);
        sheet(out, rows, madder, (p, i, j) => 0.72 * tone(p, i, j), () => 0.66);
        for (let i = from; i < out.position.length / 3; i++) {
          const got: [number, number][] = [];
          rag(0, 0, out.position[i * 3 + 2] as number, (b, w) => w > 0.002 && got.push([b, w]));
          for (let k = 0; k < 4; k++) [out.skinIndex[i * 4 + k], out.skinWeight[i * 4 + k]] = got[k] ?? [0, 0];
        }
      }
      eyes(out, r, F, { size: 1.12, pupil: 1.06, iris: 'timber', lid: [0.42, 0.24, 0.17] });
      const worn: Field = fieldOf([...over, ...right]);
      baldric(out, worn, [-0.205, 1.392, -0.012], [0.21, 1.012, 0.0], 0.026, { ...leather('bark', 0.8), rough: 0.62 }, metal('ironWorn', 0.85), far);
      const dressed = wornBy(body);
      // It had a belt, once. This has never come undone.
      rope(F.hip + 0.112, straws('oatPale', 0.62), { thick: 0.0165, slope: 0.016, knot: -0.62, ends: [0.24, 0.17], knots: [0.93], bone: BONE.coatFR }).on(out, dressed, far);
      // Two that match. There was a time when they all did.
      const front = fieldOf([body0]);
      for (const [i, y] of [1.2, 1.08, 0.85].entries()) {
        const x = edge(y) - 0.036;
        const p = onto(front, [x, y, 0.6], [0, 0, -1]);
        const q = onto(front, [x + 0.02, y, 0.6], [0, 0, -1]);
        coin(out, [p[0], p[1], p[2] + 0.012], [-(q[2] - p[2]) / 0.02, 0.05, 1], i === 1 ? 0.024 : 0.0195, i === 1 ? timber('timberPale', 0.9) : timber('bone', 0.66), y > 0.95 ? BONE.chest : BONE.coatFR, far ? 7 : 14);
      }
      // It is for getting the last of the clay out of a bell. She will have been looking for it.
      const box = { ...timber('timberPale', 1.12), scale: 3.4 };
      const tool = through([[-0.108, 1.888, -0.022], [-0.052, 1.836, -0.044], [0.02, 1.768, -0.07]]);
      pole(out, tool, (u) => 0.0102 * (1.1 + 0.3 * Math.sin(u * 7 + 1) * u - 0.35 * Math.exp(-((u / 0.1) ** 2))), box, BONE.head, { sides: far ? 5 : 9, steps: far ? 6 : 22, seed: 3 });
      // What has got away: a bit at each temple, that has gone back to how it was, and one that is always in her eyes.
      // It lies against her, or as near as it will go. Any further out than that and it is a pair of spectacles.
      const bare_ = fieldOf(face.filter((l) => l.bone !== BONE.chest));
      const close = (p: P3, most: number): P3 => {
        const d = p.map((v, i) => v - (MID[i] as number)) as unknown as P3;
        const l = Math.hypot(...d);
        const dir: P3 = [d[0] / l, d[1] / l, d[2] / l];
        const q = onto(bare_, add(MID, dir, 0.3), [-dir[0], -dir[1], -dir[2]]);
        const at = Math.hypot(q[0] - MID[0], q[1] - MID[1], q[2] - MID[2]);
        return add(MID, dir, clamp(l, at + 0.002, at + most));
      };
      for (const [m, seed, line] of [
        [1, 3, [[0.09, 1.604, 0.098], [0.112, 1.57, 0.106], [0.118, 1.528, 0.098], [0.108, 1.488, 0.1], [0.116, 1.456, 0.108]]],
        [-1, 7, [[-0.096, 1.592, 0.09], [-0.114, 1.556, 0.1], [-0.112, 1.514, 0.098], [-0.12, 1.478, 0.096]]],
        [1, 11, [[0.034, 1.658, 0.122], [0.062, 1.652, 0.148], [0.086, 1.62, 0.152], [0.088, 1.588, 0.142]]],
      ] as const) {
        for (const n of far ? [0] : [-1, 0, 1]) {
          const pts = line.map((p, i): P3 => {
            const u = i / (line.length - 1);
            return close([p[0] + n * 0.0045 * m * (1 + u), p[1] + n * 0.006 * u * u * 2, p[2] - Math.abs(n) * 0.004 * u], seed === 11 ? 0.0045 + 0.004 * u : 0.005 + 0.011 * u);
          });
          pole(out, through(pts), (u) => (far ? 0.0085 : 0.0052 - 0.0006 * n) * (1 - 0.78 * u * u), { ...hair, color: hair.color.map((v) => v * (1 + 0.3 * n)) as unknown as Rgb }, BONE.head, { sides: far ? 4 : 5, steps: far ? 7 : 16, seed: seed + n });
        }
      }
      if (!far) {
        // Hair by hair, over the top of all that, from where it starts to where it is tied; and what has got out again.
        const top = fieldOf(face.filter((l) => l.bone !== BONE.chest));
        const up = KNOT.map((v, i) => v - (MID[i] as number)) as unknown as P3;
        const strand = (i: number, lift: number, start: P3, end: P3, r0: number, tone: number): void => {
          const pts = Array.from({ length: 6 }, (_, q): P3 => {
            const u = q / 5;
            const d = [0, 1, 2].map((c) => (start[c] as number) * (1 - u) + (end[c] as number) * u) as unknown as P3;
            const l = Math.hypot(...d);
            const dir = d.map((v) => v / l) as unknown as P3;
            const p = onto(top, add(MID, dir, 0.3), [-dir[0], -dir[1], -dir[2]]);
            const off = lift * Math.sin(Math.PI * Math.min(1, u * 1.1 + 0.05)) + 0.0012;
            return [p[0] + dir[0] * off + 0.004 * noise3(i, u * 3, 1), p[1] + dir[1] * off, p[2] + dir[2] * off];
          });
          pole(out, through(pts), (u) => r0 * Math.min(1, 0.15 + u * 6) * (1 - 0.55 * u), { ...hair, color: hair.color.map((v) => v * tone) as unknown as Rgb }, BONE.head, { sides: 3, steps: 9, seed: i });
        };
        // And round and round it.
        for (let i = 0; i < 15; i++) {
          const f = -1.25 + (3.6 * (i + 0.3 * noise3(i, 5, 2))) / 14;
          const pts = Array.from({ length: 22 }, (_, q): P3 => {
            const u = q / 21;
            const w = wide(u) + 0.0008;
            return wind(u, w * Math.cos(f + 0.5 * noise3(i, u * 3, 4)), w * Math.sin(f + 0.5 * noise3(i, u * 3, 4)));
          });
          pole(out, through(pts), (u) => 0.0024 * (1 - 0.3 * u), { ...hair, color: hair.color.map((v) => v * (1.15 + 0.7 * noise3(i * 2.1, 6, 3))) as unknown as Rgb }, BONE.head, { sides: 3, steps: 40, seed: i });
        }
        for (let i = 0; i < 76; i++) {
          const [h1, h2] = [noise3(i * 1.7, 3, 5), noise3(i * 2.3, 8, 1)];
          const a = -2.75 + (5.5 * (i + 0.5)) / 76;
          // Round the edge of it, where there isn't any more forehead.
          const front = Math.cos(a * 0.62);
          const from: P3 = [Math.sin(a * 0.62) * 0.96, 0.62 * Math.max(0, front) - 0.5 * (1 - Math.max(0, front)), front * 0.9 - 0.12];
          strand(i, 0.002 + 0.007 * Math.max(0, h1), from, [up[0] + h2 * 0.05, up[1], up[2] + 0.03], 0.0022 + 0.001 * h2, 1.1 + 0.9 * h2 + (i % 5 === 0 ? 0.7 : 0));
        }
        for (const [i, [x, y, z, dx, dy, dz]] of ([[-0.075, 1.632, 0.118, -0.05, -0.05, 0.03], [0.055, 1.646, 0.13, 0.045, -0.03, 0.035], [0.1, 1.61, 0.085, 0.04, -0.075, 0.012], [-0.108, 1.6, 0.07, -0.028, -0.085, 0.01], [0.05, 1.82, -0.06, 0.05, 0.045, 0.01], [-0.04, 1.825, -0.1, -0.03, 0.05, -0.05], [0.07, 1.78, -0.11, 0.06, 0.0, -0.05]] as const).entries())
          pole(out, through([[x, y, z], [x + dx * 0.5, y + dy * 0.25 + 0.012, z + dz * 0.7], [x + dx, y + dy, z + dz * 0.8]]), (u) => 0.0016 * (1 - 0.7 * u), { ...hair, color: hair.color.map((v) => v * 1.2) as unknown as Rgb }, BONE.head, { sides: 3, steps: 7, seed: i });
        const loop = through([[-0.108, 1.888, -0.022], [-0.152, 1.916, -0.01], [-0.158, 1.954, 0.0], [-0.126, 1.95, -0.004], [-0.106, 1.89, -0.02]]);
        cord(out, loop, 0.0034, metal('ironWorn', 1.2), BONE.head, { turns: 0, strands: 1, steps: 20, sides: 5 });
      }
    },
    tone: (p, n, c) => {
      const [x, y, z] = p;
      const wool_ = c[1] > c[0] * 1.12;
      if (wool_) {
        // What was turned under for years has never been out in the sun; and what is on top has never been out of it.
        const under = smooth(clamp((0.432 + 0.01 * noise3(x * 9, 0, z * 9) - y) / 0.016, 0, 1));
        const sun = clamp(0.5 * n[1] + 0.9 * (y - 1.12), -0.1, 0.34) * (1 - under);
        const [fade, deep] = [[0.29, 0.33, 0.27], [0.52, 0.68, 0.66]] as const;
        for (let i = 0; i < 3; i++) c[i] = ((c[i] as number) * (1 - Math.max(0, sun)) + (fade[i] as number) * Math.max(0, sun)) * (1 - under * (1 - (deep[i] as number)));
        const line = Math.exp(-(((y - 0.434) / 0.006) ** 2));
        for (let i = 0; i < 3; i++) c[i] = (c[i] as number) * (1 + 0.5 * line);
      }
      // Clay: up to both elbows, and down her front where she wipes it off, and a bit of it on her chin. There always is.
      const slip = [0.36, 0.31, 0.25] as const;
      const arm = smooth(clamp((Math.abs(x) - 0.365) / 0.05, 0, 1)) * (wool_ ? 0 : 1) * (y < 1.03 ? 1 : 0);
      const front = wool_ && z > 0.05 ? 0.55 * smooth(clamp(1 - Math.hypot((x + 0.05) / 0.17, (y - 1.02) / 0.2), 0, 1)) : 0;
      const chin = z > 0.09 && y < 1.44 && y > 1.36 && Math.abs(x) < 0.09 ? smooth(clamp(1.25 - Math.hypot((x + 0.03) / 0.03, (y - 1.412) / 0.02), 0, 1)) : 0;
      const dust = clamp(0.62 * arm * clamp(0.62 + 1.5 * noise3(x * 13, y * 9, z * 13), 0, 1) + front * clamp(0.4 + 1.9 * noise3(x * 15, y * 8, z * 15), 0, 1) + 0.85 * chin, 0, 1);
      for (let i = 0; i < 3; i++) c[i] = (c[i] as number) + ((slip[i] as number) - (c[i] as number)) * dust;
      const mud = clamp((0.44 - y + noise3(x * 7, y * 3, z * 7) * 0.2) / 0.4, 0, 1) ** 0.8 * 0.76;
      const earth = [0.072, 0.05, 0.034] as const;
      const pot = 1 + n[1] * 0.05 + noise3(x * 3.1 + 9, y * 2.3 + 2, z * 3.1) * 0.16;
      for (let i = 0; i < 3; i++) c[i] = ((c[i] as number) + ((earth[i] as number) - (c[i] as number)) * mud) * pot;
    },
  };
}
