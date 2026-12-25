// Marl's end of the foundry, seen from the stool across from hers: the wheel, what is behind her, and the wall
// with every name on it. The middle of the wheel is the middle of everything, and whoever is looking sits at +z.

import { hash, noise3 } from '../render/noise.ts';
import { mixTint } from '../render/palette.ts';
import { SLIP } from './hands.ts';
import { DARK, GREY, OAK, crate, faceOf, masonry, planks, quad, span, tinted } from './mason.ts';
import type { Skinned } from './mesh.ts';
import { bell } from './thrums.ts';
import { cobble, cord, board, pole, through, thrown } from './sweep.ts';
import { egg, rough, type Lump, type P3, type Skin } from './shape.ts';
import { lump } from './parts.ts';
import { glass, metal, rock, timber, wool } from './skins.ts';

type Thin = (into: Skinned, plain: boolean) => void;
const TAU = Math.PI * 2;

/** How high the top of the wheel is, and how far across. */
export const WHEEL = { y: 0.46, r: 0.385 } as const;
/** Where the lantern hangs, and where Marl sits. */
export const LANTERN = { x: -0.64, y: 1.2, z: -0.27 } as const;
export const STOOL = { x: 0.13, z: -1.12, seat: 0.43 } as const;
/** The rack: the middle of it, and which way it is facing. */
export const RACK = { x: 1.16, y: 1.12, z: -0.78, yaw: -0.72, wide: 0.86, high: 0.62 } as const;
/** One of the names, on its block: how wide, how high and how deep, and how far it is from one to the next. */
export const STAMP = { wide: 0.187, high: 0.0445, deep: 0.052, across: 0.203, down: 0.0555 } as const;

const wetClay: Skin = { color: SLIP, layer: 'clay', scale: 1.7, rough: 0.42, fuzz: 0.02 };
const ROPE: Skin = { color: mixTint('hay', 'oatDark', 0.6, 0.6), layer: 'straw', scale: 3, rough: 0.95, fuzz: 0.4 };

/** What it goes round on. It is only as round as it has been worn. */
export const claywheel: Thin = (into, plain) => {
  const { y, r } = WHEEL;
  thrown(into, [[0, y - 0.05], [r * 0.7, y - 0.052], [r, y - 0.045], [r + 0.006, y - 0.02], [r, y - 0.004], [r * 0.9, y], [r * 0.4, y + 0.001], [0, y + 0.001]], { ...timber('timber', 0.62), scale: 3.4 }, { sides: plain ? 14 : 44, fine: plain ? 1 : 2, seed: 3, wonky: 0.008, plain });
  thrown(into, [[0.05, 0.02], [0.052, 0.2], [0.05, y - 0.05]], OAK, { sides: 9, fine: 1, seed: 2, plain });
};
/** Slip, all round the edge of it, where it gets flung. */
export const slop = (): Lump[] =>
  Array.from({ length: 30 }, (_, i) => {
    const a = hash(i + 3) * TAU;
    const w = span(i + 80, 0.009, 0.03);
    const d = WHEEL.r * span(i + 40, 0.86, 0.97);
    return lump(rough(egg([Math.cos(a) * d, WHEEL.y + 0.001, Math.sin(a) * d], [w * 1.3, w * 0.36, w], [0, -a - 1.4, 0]), (x, y, z) => 0.003 * noise3(x * 60, y * 60, z * 60)), 0, wetClay, 0.01);
  });
/** What was left over, and what is going to be wanted. */
export const leftovers = (): Lump[] =>
  ([[0.74, -0.2, 0.075, 0.6], [0.64, -0.27, 0.052, 2], [0.69, -0.13, 0.03, 1], [-0.62, 0.2, 0.085, 3], [-0.73, 0.1, 0.05, 4.2], [-0.6, 0.06, 0.034, 5]] as const).map(([x, z, w, k]) =>
    lump(rough(egg([x, 0.43 + w * 0.5, z], [w, w * 0.62, w * 0.82], [0.1, k, 0.12]), (a, b, c) => w * 0.3 * noise3(a * 22 + k, b * 22, c * 22) - w * 0.16 * Math.max(0, noise3(a * 48, b * 48 + k, c * 48))), 0, wetClay, 0.008),
  );

/** Everything else that is in there, and most of it has been for years. */
export const clayroom: Thin = (into, plain) => {
  const soot: Skin = { ...rock('stoneDark', 0.62), rough: 0.95 };
  const back = faceOf(-3.4, -2.75, 2.6, -2.75);
  if (plain) {
    crate(into, -3.4, 2.6, -0.1, 2.9, -3.0, -2.8);
    crate(into, STOOL.x - 0.2, STOOL.x + 0.2, 0, STOOL.seat - 0.04, STOOL.z - 0.2, STOOL.z + 0.16);
    crate(into, 0.52, 0.86, 0.36, 0.43, -0.34, 0.62);
    crate(into, -0.86, -0.54, 0.36, 0.43, -0.5, 0.45);
    return;
  }
  // The floor is earth, and nobody has seen it for clay.
  const floor: Skin = { color: mixTint('earth', 'stoneDark', 0.4, 0.62), layer: 'earth', scale: 0.9, rough: 0.9, fuzz: 0.1 };
  for (let i = 0; i < 8; i++)
    for (let k = 0; k < 7; k++) {
      const [x, z] = [-3.4 + i * 0.75, -2.8 + k * 0.62];
      quad(into, [[x, 0, z + 0.62], [x + 0.75, 0, z + 0.62], [x + 0.75, 0, z], [x, 0, z]], [0, 1, 0], floor, { tone: 0.8 + 0.4 * noise3(x, 3, z), shade: 0.75 });
    }
  quad(into, [back.at(0, -0.1, -0.04), back.at(back.long, -0.1, -0.04), back.at(back.long, 2.9, -0.04), back.at(0, 2.9, -0.04)], back.n, soot, { shade: 0.5 });
  masonry(into, back, { s0: 0, s1: back.long, y0: -0.1, y1: 2.9, size: 1.45, seed: 77, skin: tinted(rock('stone', 0.7), 1, 0.05), green: -0.5 });

  // The furnace, with its door shut nearly all the way.
  const brick: Skin = { ...rock('rust', 0.72), color: mixTint('rust', 'stoneDark', 0.55, 0.72), layer: 'clay', scale: 1.6, rough: 0.95 };
  const fire: Skin = { ...rock('madderBright', 1.5), color: [2.6, 0.62, 0.075], layer: 'brush', scale: 5, rough: 1, glow: 1.5 };
  const f: P3 = [-1.62, 0, -2.05];
  thrown(into, [[0.86, -0.1], [0.92, 0.4], [0.88, 0.95], [0.7, 1.42], [0.42, 1.75], [0.3, 2.1], [0.27, 2.9]], brick, { seed: 9, sides: 26, wonky: 0.07, turn: ([x, y, z]) => [f[0] + x, y, f[2] + z * 0.86] });
  // Its mouth looks at whoever is on the stool.
  const [cx, cz] = [Math.sin(0.62), Math.cos(0.62)];
  // Yellow at the back of it, where it is as hot as it gets, and redder all the way out.
  const heat = (u: number, a: number): number => 0.16 + 1.05 * Math.max(0, u - 0.18) + 0.5 * noise3(Math.cos(a) * 3 * (1.2 - u), Math.sin(a) * 3 * (1.2 - u), 5);
  const plate = (r: number, out: number, s: Skin, seed: number, thick = 0.02): void =>
    thrown(into, [[r, -0.02], [r, thick * 0.6], [r * 0.95, thick], [r * 0.72, thick * 1.05], [r * 0.5, thick * 1.1], [r * 0.24, thick * 1.12], [0, thick * 1.15]], s, { seed, sides: 30, fine: 5, wonky: 0.03, tone: heat, turn: ([x, y, z]) => [f[0] + cx * (out + y) + cz * x, 0.72 - z, f[2] + cz * (out + y) - cx * x] });
  plate(0.235, 0.85, fire, 5);
  for (let i = 0; i < 19; i++) {
    const a = (i / 19) * TAU + 0.1;
    const [u, v] = [Math.cos(a) * 0.285, Math.sin(a) * 0.285];
    cobble(into, [f[0] + cx * 0.86 + cz * u, 0.72 + v, f[2] + cz * 0.86 - cx * u], [0.043, 0.056, 0.058], tinted(brick, span(i, 0.75, 1.25)), { turn: [0, 0.62, a - Math.PI / 2], seed: i, fine: true });
  }
  // Its door. It has never once shut, and what gets out round the edge of it is most of the light there is.
  const iron: Skin = { ...metal('iron', 0.95), scale: 3 };
  const hinge = 0.98;
  const [ax, az] = [cz * Math.cos(hinge) + cx * Math.sin(hinge), -cx * Math.cos(hinge) + cz * Math.sin(hinge)];
  const [nx, nz] = [cx * Math.cos(hinge) - cz * Math.sin(hinge), cz * Math.cos(hinge) + cx * Math.sin(hinge)];
  const at = (u: number, v: number, d: number): P3 => [f[0] + cx * 0.93 - cz * 0.27 + ax * (0.255 + u) + nx * d, 0.72 + v, f[2] + cz * 0.93 + cx * 0.27 + az * (0.255 + u) + nz * d];
  thrown(into, [[0, -0.018], [0.25, -0.018], [0.262, 0], [0.25, 0.016], [0.2, 0.02], [0.19, 0.012], [0, 0.012]], iron, { seed: 6, sides: 30, wonky: 0.02, turn: ([x, y, z]) => at(x, -z, y) });
  // Somebody has put holes in it, to see how it was getting on.
  for (const [u, v] of [[0, 0.1], [0.075, 0.045], [0.045, -0.055], [-0.045, -0.055], [-0.075, 0.045]] as const) thrown(into, [[0.017, 0.006], [0.015, 0.0165], [0, 0.017]], fire, { sides: 10, fine: 1, turn: ([x, y, z]) => at(u + x, v - z, y) });
  pole(into, through([at(0.17, 0.05, 0.02), at(0.18, 0.045, 0.06), at(0.18, -0.045, 0.06), at(0.17, -0.05, 0.02)]), () => 0.009, iron, 0, { sides: 6, steps: 8 });
  for (const v of [0.14, -0.14]) pole(into, through([at(-0.3, v, 0.012), at(-0.05, v * 1.1, 0.026)]), (k) => 0.016 - 0.006 * k, iron, 0, { sides: 5, steps: 4 });

  // A shelf of the ones that were nearly right, and what else gets put on a shelf.
  board(into, [-0.75, 1.62, -2.5], [2.4, 1.6, -2.5], [0, 0, 1], 0.42, 0.05, OAK, { seed: 21, steps: 7 });
  for (const x of [-0.5, 0.85, 2.1]) pole(into, through([[x, 1.58, -2.34], [x, 1.35, -2.62]]), () => 0.024, DARK, 0, { sides: 5, steps: 2 });
  for (const [x, k, s] of [[-0.45, 0.17, metal('ironWorn', 0.9)], [-0.02, 0.23, rock('oatDark', 0.6)], [0.52, 0.2, { ...metal('goldDeep', 0.9), rough: 0.42 }], [1.0, 0.27, rock('oatDark', 0.5)], [1.55, 0.16, metal('ironWorn', 0.7)], [1.95, 0.22, { ...metal('goldDeep', 0.7), rough: 0.5 }]] as const)
    bell(into, [x, 1.65, -2.48], k, s, Math.round(x * 9 + 20), 0, false, true);
  // Tongs, a ladle, and rope, on nails.
  for (const [x, l] of [[-0.55, 0.62], [-0.36, 0.7], [0.02, 0.5], [0.95, 0.66], [1.1, 0.58]] as const) {
    pole(into, through([[x, 1.38, -2.66], [x + 0.015, 1.38 - l * 0.6, -2.64], [x - 0.01, 1.38 - l, -2.62]]), (u) => 0.011 + 0.004 * u, metal('iron', 1.1), 0, { sides: 5, steps: 5, seed: x });
    if (l > 0.6) thrown(into, [[0, -0.05], [0.055, -0.03], [0.07, 0.01], [0.062, 0.012], [0.04, -0.015], [0, -0.03]], metal('iron', 1.2), { sides: 11, fine: 1, turn: ([a, b, c]) => [x + a, 1.36 - l + b, -2.6 + c] });
  }
  for (let i = 0; i < 4; i++) cord(into, (u) => [0.5 + 0.13 * Math.sin(u * TAU) + i * 0.012, 1.17 + 0.19 * Math.cos(u * TAU) - i * 0.01, -2.6 + i * 0.02], 0.016, ROPE, 0, { turns: 16, steps: 26, sides: 5 });

  // Hers. It has a cushion on it, which nobody mentions.
  const seat = STOOL.seat;
  thrown(into, [[0, seat - 0.075], [0.2, seat - 0.07], [0.215, seat - 0.05], [0.2, seat - 0.03], [0, seat - 0.028]], timber('timber', 0.8), { sides: 20, fine: 1, seed: 7, turn: ([x, y, z]) => [STOOL.x + x, y, STOOL.z + z] });
  thrown(into, [[0, seat - 0.03], [0.19, seat - 0.026], [0.2, seat - 0.008], [0.16, seat + 0.012], [0, seat + 0.014]], wool('madder', 0.55), { sides: 20, fine: 1, seed: 8, wonky: 0.06, turn: ([x, y, z]) => [STOOL.x + x, y, STOOL.z + z] });
  for (let i = 0; i < 3; i++) {
    const a = i * 2.1 + 0.5;
    pole(into, through([[STOOL.x + Math.cos(a) * 0.13, seat - 0.06, STOOL.z + Math.sin(a) * 0.13], [STOOL.x + Math.cos(a) * 0.2, -0.02, STOOL.z + Math.sin(a) * 0.2]]), () => 0.02, OAK, 0, { sides: 6, steps: 2 });
  }

  // A plank either side of the wheel, for whatever wants putting down.
  for (const [x, z0, z1, n] of [[0.69, -0.42, 0.72, 31], [-0.7, -0.58, 0.5, 32]] as const) {
    board(into, [x, 0.4, z0], [x + 0.02, 0.405, z1], [1, 0, 0], 0.3, 0.05, { ...GREY, scale: 3.4 }, { seed: n, steps: 5 });
    for (const z of [z0 + 0.14, z1 - 0.16]) board(into, [x, 0, z], [x, 0.39, z], [1, 0, 0], 0.24, 0.06, DARK, { seed: n + z, steps: 2 });
  }
  // Water, with a good deal of the bell in it already; a rib; a bit of old blanket; and what is left over.
  const by = 0.43;
  thrown(into, [[0, by], [0.07, by + 0.002], [0.112, by + 0.03], [0.124, by + 0.085], [0.128, by + 0.09], [0.118, by + 0.092], [0.106, by + 0.06], [0.1, by + 0.055]], { ...rock('rust', 0.62), layer: 'clay', scale: 2, rough: 0.5 }, { sides: 26, seed: 12, turn: ([x, y, z]) => [0.67 + x, y, 0.18 + z] });
  thrown(into, [[0.107, by + 0.064], [0.05, by + 0.066], [0, by + 0.066]], { ...glass('stoneDark', 0.7), color: [SLIP[0] * 0.62, SLIP[1] * 0.6, SLIP[2] * 0.58] }, { sides: 26, fine: 1, wonky: 0, turn: ([x, y, z]) => [0.67 + x, y, 0.18 + z] });
  board(into, [0.6, by + 0.008, -0.12], [0.73, by + 0.012, -0.03], [1, 0, -1], 0.05, 0.008, timber('raffiaPale', 0.62), { seed: 5, steps: 2 });
  // Her pot of ribs and sticks, for whatever thumbs won't do.
  thrown(into, [[0, by], [0.045, by + 0.002], [0.058, by + 0.03], [0.055, by + 0.085], [0.06, by + 0.115], [0.053, by + 0.116], [0.047, by + 0.08], [0, by + 0.07]], { ...rock('stonePale', 0.5), layer: 'clay', scale: 3, rough: 0.55 }, { sides: 20, seed: 14, turn: ([x, y, z]) => [-0.71 + x, y, -0.4 + z] });
  for (let i = 0; i < 6; i++) {
    const a = i * 1.05 + 0.3;
    pole(into, through([[-0.71 + Math.cos(a) * 0.02, by + 0.03, -0.4 + Math.sin(a) * 0.02], [-0.71 + Math.cos(a) * 0.062, by + span(i, 0.2, 0.27), -0.4 + Math.sin(a) * 0.062]]), (u) => 0.0045 + 0.003 * Math.sin(u * 3), i % 3 ? timber('raffiaPale', span(i, 0.5, 0.75)) : metal('ironWorn', 1), 0, { sides: 6, steps: 5, seed: i });
  }

  // What the names hang on: somebody's old barn door.
  const f0 = { x: Math.sin(RACK.yaw), z: Math.cos(RACK.yaw) };
  const by0 = { x: Math.cos(RACK.yaw), z: -Math.sin(RACK.yaw) };
  const wall = faceOf(RACK.x - by0.x * 1.0 - f0.x * 0.07, RACK.z - by0.z * 1.0 - f0.z * 0.07, RACK.x + by0.x * 1.2 - f0.x * 0.07, RACK.z + by0.z * 1.2 - f0.z * 0.07);
  quad(into, [wall.at(0, 0, -0.03), wall.at(wall.long, 0, -0.03), wall.at(wall.long, 2.4, -0.03), wall.at(0, 2.4, -0.03)], wall.n, soot, { shade: 0.4 });
  planks(into, wall, 0, wall.long, 0.02, (s) => 2.2 + 0.05 * Math.sin(s * 5), 9, { ...timber('timber', 0.55), scale: 2.8 }, { seed: 505, ledges: [0.35, 1.9] });
};

/** The rack itself, without anything on it, standing at the origin and facing +z. */
export const clayrack: Thin = (into, plain) => {
  const { wide, high } = RACK;
  if (plain) return crate(into, -wide / 2, wide / 2, -high / 2, high / 2, -0.055, -0.03);
  const oak: Skin = { ...timber('timber', 0.85), scale: 3.2 };
  board(into, [-wide / 2 - 0.02, high / 2 + 0.012, 0], [wide / 2 + 0.02, high / 2 + 0.018, 0], [0, 0, 1], 0.09, 0.028, oak, { seed: 1, steps: 6 });
  board(into, [-wide / 2 - 0.02, -high / 2 - 0.014, 0], [wide / 2 + 0.02, -high / 2 - 0.01, 0], [0, 0, 1], 0.09, 0.026, oak, { seed: 2, steps: 6 });
  for (const m of [-1, 1]) board(into, [(m * wide) / 2, -high / 2 - 0.01, 0], [(m * wide) / 2 + m * 0.003, high / 2 + 0.01, 0], [0, 0, 1], 0.086, 0.026, oak, { seed: 4 + m, steps: 4 });
  // A lath under every row, and the dark behind them.
  for (let r = 0; r < 10; r++) {
    const y = STAMP.down * (4.5 - r) - STAMP.high / 2 - 0.0042;
    board(into, [-wide / 2 + 0.01, y, 0.004], [wide / 2 - 0.01, y + 0.001 * Math.sin(r * 3), 0.004], [0, 0, 1], 0.055, 0.0068, tinted(timber('timberPale', 0.6), span(r, 0.8, 1.15)), { seed: r + 9, steps: 4 });
  }
  quad(into, [[-wide / 2, -high / 2, -0.036], [wide / 2, -high / 2, -0.036], [wide / 2, high / 2, -0.036], [-wide / 2, high / 2, -0.036]], [0, 0, 1], { ...timber('bark', 0.42), way: [1, 0, 0] }, { shade: 0.45 });
};

/** How far in the earth she stands when she is poured, how high up the hole in the top of her is, and how wide the tub. */
export const PIT = { y: 0.515, cup: 1.006, r: 0.5 } as const;

/** Half a barrel, and a day's digging. */
export const claypit: Thin = (into, plain) => {
  const { y, r } = PIT;
  if (plain) return crate(into, -r * 0.8, r * 0.8, 0, y, -r * 0.8, r * 0.8);
  const n = 17;
  for (let i = 0; i < n; i++) {
    const a = (i / n) * TAU + 0.12;
    const [s, c] = [Math.sin(a), Math.cos(a)];
    const top = y + span(i + 7, -0.012, 0.03);
    board(into, [s * r * 0.96, 0, c * r * 0.96], [s * (r + 0.012), top, c * (r + 0.012)], [c, 0, -s], (TAU * (r + 0.014)) / n - 0.006, 0.034, { ...tinted(OAK, span(i, 0.62, 1.05)), scale: 3.2 }, { seed: i + 60, steps: 4 });
  }
  const iron: Skin = { ...metal('iron', 1.05), scale: 3 };
  for (const [h, k] of [[0.1, 1.0], [0.4, 1.024]] as const) pole(into, (u) => [Math.sin(u * TAU) * (r * k + 0.014), h + 0.004 * Math.sin(u * 9), Math.cos(u * TAU) * (r * k + 0.014)], () => 0.0125, iron, 0, { sides: 6, steps: 40 });
  // Trodden in, and still higher in some places than in others.
  const dug: Skin = { color: mixTint('earth', 'rust', 0.18, 0.66), layer: 'earth', scale: 1.5, rough: 0.95, fuzz: 0.1 };
  thrown(into, [[r * 0.95, y - 0.05], [r * 0.93, y - 0.026], [r * 0.82, y - 0.004], [0.36, y + 0.012], [0.3, y - 0.006], [0.22, y - 0.04]], dug, { sides: 40, fine: 3, seed: 14, wonky: 0.05 });
  for (let i = 0; i < 26; i++) {
    const a = hash(i + 90) * TAU;
    const d = span(i + 130, 0.345, 0.45);
    const w = span(i + 170, 0.009, 0.026);
    cobble(into, [Math.sin(a) * d, y + 0.002, Math.cos(a) * d], [w * 1.2, w * 0.75, w], tinted(dug, span(i + 11, 0.7, 1.3)), { turn: [span(i, -1, 1), a, 0], seed: i + 40, fine: true });
  }
  // What it goes in at.
  thrown(into, [[0.012, PIT.cup - 0.045], [0.03, PIT.cup - 0.032], [0.042, PIT.cup - 0.004], [0.049, PIT.cup + 0.008], [0.045, PIT.cup + 0.013], [0.036, PIT.cup + 0.004], [0.016, PIT.cup - 0.014], [0, PIT.cup - 0.016]], { ...wetClay, rough: 0.8, scale: 3 }, { sides: 20, fine: 2, seed: 5, wonky: 0.05 });
};

/** How long the ladle is, from the middle of it to where she has got hold of it: with the near hand, and with the other. */
export const SHANK = { near: 0.6, far: 0.86 } as const;
/** With a lip on it, on the one side, so that there is never any argument about where it is going to go. */
export const clayladle: Thin = (into, plain) => {
  const iron: Skin = { ...metal('iron', 1.1), scale: 3.4 };
  const lip = ([x, y, z]: P3): P3 => [x + (x > 0 && y > -0.02 ? 0.02 * Math.max(0, x / 0.085) ** 3 * (1 - Math.min(1, Math.abs(z) / 0.05)) : 0), y - (x > 0.05 ? 0.004 : 0), z];
  thrown(into, [[0, -0.078], [0.046, -0.075], [0.07, -0.05], [0.084, -0.012], [0.09, 0.008], [0.085, 0.012], [0.077, 0.006], [0.07, -0.02], [0.05, -0.05], [0, -0.058]], iron, { sides: 26, fine: plain ? 1 : 3, seed: 21, wonky: 0.02, plain, turn: lip });
  pole(into, through([[0, -0.03, -0.075], [0, -0.012, -0.2], [0, 0, -0.45], [0, 0, -1.02]]), (u) => 0.0125 - 0.002 * u, iron, 0, { sides: 8, steps: 12, plain });
  if (plain) return;
  pole(into, (u) => [Math.sin(u * TAU) * 0.0895, -0.006, Math.cos(u * TAU) * 0.0895], () => 0.0052, iron, 0, { sides: 5, steps: 30 });
  // Rag, for the hands: it has been on fire more than once.
  for (const at of [SHANK.near, SHANK.far]) cord(into, (u) => [0, 0, -(at - 0.085) - u * 0.17], 0.0205, wool('oatDark', 0.5), 0, { turns: 5, steps: 14, sides: 8 });
  board(into, [-0.09, 0, -1.02], [0.09, 0, -1.02], [0, 0, 1], 0.03, 0.026, { ...OAK, scale: 3.4 }, { seed: 3, steps: 3 });
};

/** The lantern over it all. The flame of it is somebody else's business. */
/** How far down in it the top of the candle is. */
export const WICK = 0.092;
export const claylamp: Thin = (into, plain) => {
  const iron = metal('iron', 1.15);
  if (plain) return;
  // What is left of one, and where the rest of it went.
  const tallow: Skin = { ...rock('oatPale', 0.92), layer: 'clay', scale: 2.4, rough: 0.42, fuzz: 0.1 };
  thrown(into, [[0.034, -0.1285], [0.03, -0.1245], [0.0195, -0.1215], [0.0175, -0.106], [0.0165, -0.1005], [0.011, -0.0985], [0, -0.1005]], tallow, { sides: 14, fine: 2, seed: 9, wonky: 0.06 });
  for (const [a, y] of [[0.6, -0.112], [2.4, -0.117], [4.3, -0.109]] as const) cobble(into, [Math.cos(a) * 0.0175, y, Math.sin(a) * 0.0175], [0.0042, 0.0095, 0.0042], tallow, { seed: a * 9, fine: true });
  pole(into, through([[0, -0.102, 0], [0.001, -0.09, 0.001]]), () => 0.0016, metal('iron', 0.5), 0, { sides: 4, steps: 2 });
  thrown(into, [[0, -0.16], [0.075, -0.158], [0.085, -0.146], [0.08, -0.132], [0.03, -0.128], [0, -0.128]], iron, { sides: 18, fine: 1, seed: 1 });
  thrown(into, [[0.092, 0.062], [0.082, 0.078], [0.045, 0.115], [0.022, 0.13], [0.018, 0.15], [0, 0.152]], iron, { sides: 18, fine: 1, seed: 2 });
  thrown(into, [[0, 0.06], [0.05, 0.062], [0.092, 0.062]], { ...iron, color: mixTint('goldDeep', 'iron', 0.4, 0.8) }, { sides: 18, fine: 1, seed: 3 });
  for (let i = 0; i < 4; i++) pole(into, through([[Math.cos(i * 1.571 + 0.5) * 0.076, -0.145, Math.sin(i * 1.571 + 0.5) * 0.076], [Math.cos(i * 1.571 + 0.5) * 0.08, 0.07, Math.sin(i * 1.571 + 0.5) * 0.08]]), () => 0.0048, iron, 0, { sides: 5, steps: 2 });
  cord(into, (u) => [0.05 * Math.sin(u * Math.PI) * 0.001, 0.15 + u * 0.95, 0], 0.0085, ROPE, 0, { turns: 26, steps: 18, sides: 5 });
};

