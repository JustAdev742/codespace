// Low Carding on a market day: where the wall is, and the only gap in it, what has been put up at the far end of the
// square, and who is standing where. Everything is measured from the middle of the square, `u` across it and `v`
// towards the gate.

import { CRIES } from './cries.ts';
import type { HillKey, Post } from './souls.ts';
import type { CryId, Prop, Solid } from './types.ts';
import { GATE, SQUARE, inTown, toTown, townYaw } from './valley.ts';
import type { Vec3 } from './vec.ts';

/** They count sheep through it, one at a time, so it is one sheep wide. */
export const GAP = { half: 0.74, v: GATE.v } as const;
export const WALL = { half: 13.4, high: 2.35, deep: 0.36 } as const;
/** Planks on trestles. */
export const STAGE = { v0: -8.9, v1: -13.7, half: 4.7, high: 0.96 } as const;
/** She had them put in. */
export const STEPS = [
  { v0: -8.42, v1: -8.92, half: 0.95, high: 0.64 },
  { v0: -7.94, v1: -8.42, half: 0.95, high: 0.32 },
] as const;
/** A painted hillside, with a painted moon to go in front of it. */
export const BACKCLOTH = { v: -13.42, half: 4.35, top: 3.55 } as const;
/** The wool stall, down the side, and where the two in grey stand behind it. */
export const STALL = { u: -8.35, v: -2.2, hu: 0.45, hv: 1.35, high: 0.92 } as const;
export const BALES = [{ u: -6.55, v: -0.55 }, { u: -6.75, v: -3.95 }] as const;
/** Hurdles, with sheep in. */
export const PENS = { u0: 8.7, u1: 12.6, v0: -6.4, v1: 3.6, high: 1.05 } as const;
/** Whoever sits at the gap with a cord in her hand. */
export const STILE = { u: 1.75, v: 7.7 } as const;
/** Where she stops, once she is in. */
export const MARKS = [{ u: 0, v: 3.2 }, { u: 1.5, v: 3.7 }] as const;

/** Everything that is up there, `[u, v]`. */
export const RIG = {
  moon: [-3.3, -12.95],
  fire: [-1.2, -12.75],
  shears: [1.2, -12.85],
  antlers: [3.3, -12.95],
  footlight: [0, -9.16],
} as const;

/** The height of whatever has been built there, or nothing at all. */
export function boards(x: number, z: number): number {
  const { u, v } = toTown(x, z);
  if (Math.abs(u) <= STAGE.half && v <= STAGE.v0 && v >= STAGE.v1) return SQUARE + STAGE.high;
  for (const s of STEPS) if (Math.abs(u) <= s.half && v <= s.v0 && v > s.v1) return SQUARE + s.high;
  return -Infinity;
}
export const onStage = (p: Pick<Vec3, 'x' | 'z'>): boolean => {
  const { u, v } = toTown(p.x, p.z);
  return Math.abs(u) <= STAGE.half && v <= STAGE.v0 && v >= STAGE.v1;
};

const box = (id: string, u0: number, u1: number, v0: number, v1: number, high: number, more: Partial<Solid> = {}): Solid => ({
  id, ...inTown((u0 + u1) / 2, (v0 + v1) / 2), yaw: townYaw(0), hx: Math.abs(u1 - u0) / 2, hz: Math.abs(v1 - v0) / 2, r: 0,
  y0: SQUARE - 2, y1: SQUARE + high, stand: false, blocks: high > 1.6, breaks: false, low: false, ...more,
});
const round = (id: string, [u, v]: readonly [number, number], r: number, high: number, up = 0): Solid => ({
  id, ...inTown(u, v), yaw: 0, hx: 0, hz: 0, r, y0: SQUARE + up, y1: SQUARE + up + high, stand: false, blocks: false, breaks: false, low: false,
});

export function solidsOfFair(): Solid[] {
  const { half, high, deep } = WALL;
  const up = STAGE.high;
  return [
    box('fairwall0', -half, -GAP.half, GAP.v - deep, GAP.v + deep, high),
    box('fairwall1', GAP.half, half, GAP.v - deep, GAP.v + deep, high),
    round('stile', [STILE.u, STILE.v], 0.3, 0.5),
    box('stage', -STAGE.half, STAGE.half, STAGE.v1, STAGE.v0, up, { stand: true }),
    ...STEPS.map((s, i) => box(`stagestep${i}`, -s.half, s.half, s.v1, s.v0, s.high, { stand: true })),
    box('backcloth', -BACKCLOTH.half, BACKCLOTH.half, BACKCLOTH.v - 0.1, BACKCLOTH.v + 0.1, up + BACKCLOTH.top, { blocks: true, y0: SQUARE + up }),
    round('stagemoon', RIG.moon, 0.16, 2.2, up),
    round('stagefire', RIG.fire, 0.3, 1.1, up),
    box('stageshears', RIG.shears[0] - 0.8, RIG.shears[0] + 0.8, RIG.shears[1] - 0.14, RIG.shears[1] + 0.14, up + 1.6, { y0: SQUARE + up, blocks: false }),
    round('stagehorns', RIG.antlers, 0.18, 1.9, up),
    round('footlight', RIG.footlight, 0.17, 0.4, up),
    box('stall', STALL.u - STALL.hu, STALL.u + STALL.hu, STALL.v - STALL.hv, STALL.v + STALL.hv, STALL.high),
    ...BALES.map((b, i) => box(`stallbale${i}`, b.u - 0.4, b.u + 0.4, b.v - 0.5, b.v + 0.5, 0.48, { stand: true })),
    box('pens', PENS.u0, PENS.u1, PENS.v0, PENS.v1, PENS.high),
  ];
}

/** Everything up there that anybody in front of it could mistake for part of her. It is what it is all there for. */
export function propsOfFair(): Prop[] {
  const y = SQUARE + STAGE.high;
  const at = ([u, v]: readonly [number, number]): Vec3 => ({ ...inTown(u, v), y });
  const base = (id: string, cry: CryId, draw = 0): Pick<Prop, 'id' | 'cry' | 'part' | 'on' | 'back' | 'draw' | 'topples'> => ({ id, cry, part: CRIES[cry].part, on: true, back: 0, draw, topples: false });
  return [
    { ...base('moon', 'wings', 0.3), shape: 'standing', solid: 'stagemoon', ...at(RIG.moon), half: 0.72, y0: 0.72, y1: 2.2, gap: [0.75, 3] },
    { ...base('brazier', 'fire', 0.3), shape: 'standing', solid: 'stagefire', ...at(RIG.fire), half: 0.36, y0: 0.7, y1: 1.95, gap: [0.75, 2.8] },
    { ...base('scythes', 'arms', 0.2), shape: 'standing', solid: 'stageshears', ...at(RIG.shears), half: 0.78, y0: 0.45, y1: 1.65, gap: [0.6, 2.8] },
    { ...base('antlers', 'horns', 0.2), shape: 'standing', solid: 'stagehorns', ...at(RIG.antlers), half: 0.62, y0: 1.9, y1: 2.75, gap: [0.6, 2.8] },
    {
      ...base('lantern', 'giant', 0.4), shape: 'shade', solid: 'footlight', ...at(RIG.footlight),
      wall: { ...inTown(0, BACKCLOTH.v + 0.12), yaw: townYaw(0), half: BACKCLOTH.half, top: BACKCLOTH.top },
    },
  ];
}

/** Where the ten of them have got to, by who they are. Nobody has ever got there before the man with the hat. */
export const SEATS: Readonly<Record<number, readonly [number, number]>> = {
  1: [-1.5, -5.4], 2: [-2.45, -3.8], 0: [1.6, -5.2], 3: [3.7, -4.9], 4: [2.6, -3.6],
  5: [-3.5, -5.0], 6: [-4.55, -3.5], 7: [-3.75, -2.3], 8: [1.6, -2.1], 9: [4.7, -3.2],
};
/** Out of the way, down either side, for as long as she is walking through the middle of them. */
export const AISLE = 1.25;
/** And where they get to when it is over, and there is something to eat. */
export const AFTER: Readonly<Record<number, readonly [number, number]>> = {
  1: [1.9, -6.6], 2: [3.0, -5.7], 0: [5.9, 1.9], 3: [6.9, -4.2], 4: [7.4, -2.6],
  5: [6.7, 0.4], 6: [4.4, 3.6], 7: [3.4, 3.9], 8: [7.2, -0.9], 9: [4.2, -6.4],
};

type Standing = readonly [u: number, v: number, face: number, seat?: number];
/** Everybody else. The face is towards the stage at half a turn, and towards the gate at none. */
export const STANDS: Partial<Record<HillKey, Standing>> = {
  tether: [STILE.u, STILE.v, 0.35, 0.46],
  flint: [-9.15, -2.75, Math.PI / 2],
  hale: [-9.1, -1.6, Math.PI / 2],
  quill: [-5.5, -7.1, 0.5],
  mab: [5.7, -4.6, -2.7],
  fell: [6.4, -2.5, -2.6],
  dag: [6.1, -0.6, -2.5],
  nettle: [-0.75, -6.7, Math.PI],
  rushen: [-3.5, 4.1, 2.8],
  colley: [-4.6, 3.6, 2.6],
  hask: [4.9, 4.3, -2.8],
  ivy: [5.7, 3.8, -2.6],
};
export const postAt = ([u, v, face, seat = 0]: Standing): Post => ({ ...inTown(u, v), yaw: townYaw(face), seat });
/** Lark, when it is over: on a bale, with nobody looking. */
export const SITS = BALES[0];
