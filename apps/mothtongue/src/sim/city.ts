// Tenter: the gate, and the square on the other side of it, and what is stretched out to dry along the road. Everything
// is measured from the middle of the square, `u` across it and `v` towards the gate, as it is in the other two towns.

import { placeOf, type Place } from './rooms.ts';
import type { Post } from './souls.ts';
import type { Solid } from './types.ts';
import { uplandY } from './upland.ts';
import { SQUARE, inTown, toTown, townYaw } from './valley.ts';
import type { Vec3 } from './vec.ts';

/** Wide enough for two carts of cloth. */
export const ARCHWAY = { half: 1.7, high: 3.5, v: 6.5, deep: 0.85 } as const;
export const WALL = { half: 14.4, high: 5.0 } as const;
/** One each side of it, to be looked at. */
export const TOWERS = [{ u: -3.55, r: 1.5, high: 8.6 }, { u: 3.55, r: 1.5, high: 8.2 }] as const;
/** The clerk's desk, just inside, side on, so that everybody has to go round it; and how near to it anybody may stand. */
export const DESK = { u: -2.75, v: 4.2, hu: 0.36, hv: 0.62, high: 1.0 } as const;
export const AT_DESK = { u: -1.1, v: 4.25 } as const;
/** Where she stops, once she is in, and where it would generally happen. */
export const MARKS = [{ u: 0.1, v: 2.9 }, { u: 1.5, v: 3.3 }] as const;
/** Where it stands. The paving is worn. */
export const STANDS_AT = { u: 0, v: -11.6 } as const;
/** They have got as far as the boots. */
export const PLINTH = { u: -7.2, v: -3.6, h: 0.95, high: 1.15 } as const;
/** Anything of hers. It is all of it hers. */
export const STALLS = [{ u: 8.9, v: 1.3, turn: -Math.PI / 2 }, { u: 8.9, v: -3.1, turn: -Math.PI / 2 }] as const;
export const STALL = { half: 1.35, deep: 0.5, high: 0.92 } as const;
export const TROUGH = { u: -8.3, v: 9.2, hu: 0.95, hv: 0.36, high: 0.5 } as const;
/** The cloth hall, right across the end of it. */
export const HALL = { v: -18.4, half: 7.6, deep: 2.6, eave: 7.4 } as const;
/** Four floors, and each of them further out than the one below. The middle of its doorstep; which way it looks; and which of the three it is. */
export const HOUSES = [
  { u: -12.1, v: 2.4, turn: Math.PI / 2, k: 0 }, { u: -12.4, v: -2.95, turn: Math.PI / 2, k: 1 }, { u: -12.1, v: -8.2, turn: Math.PI / 2, k: 2 }, { u: -11.2, v: -13.6, turn: 0.98, k: 0 },
  { u: 12.4, v: 2.2, turn: -Math.PI / 2, k: 2 }, { u: 12.2, v: -3.7, turn: -Math.PI / 2, k: 0 }, { u: 12.5, v: -9.1, turn: -Math.PI / 2, k: 1 }, { u: 11.4, v: -14.2, turn: -0.98, k: 2 },
] as const;
/** The one with a light in it all night, and people on the step. Which of them it is; and the middle of the front of it. */
export const HERS = { k: 5, u: 12.2, v: -3.7 } as const;

/** What it is all named after: cloth, on a frame, on hooks, out along the road where there is some wind. */
export const FRAMES = [
  { u: -3.9, v: 11.2, turn: 0.42 }, { u: 3.3, v: 12.6, turn: -0.5 }, { u: -5.6, v: 16.6, turn: 0.62 }, { u: 1.5, v: 18.4, turn: -0.62 }, { u: -7.4, v: 22.4, turn: 0.7 },
] as const;
export const FRAME = { half: 1.05, foot: 0.62, top: 2.35 } as const;
/** Where it puts her down, a long way along from the gate; where it leans over from; and where whoever she talks to is. */
export const PUT_OUT = { u: -6.6, v: 10.4 } as const;
export const LEANS = { u: -7.2, v: 0.6 } as const;
export const OUT_THERE = { lark: { u: 1.9, v: 9.6, face: -2.4, seat: 0.4 }, tack: { u: -1.9, v: 13.6, face: 0.7 } } as const;

/** What there is to stand on in there. It is a step up. */
export const BOARDS = SQUARE + 0.05;
/** Her front room, with a bucket in it, and eleven chairs, three of them upstairs. The square is out of the window. */
export const ROOM = { u0: 12.35, u1: 17.3, v0: -6.3, v1: -1.1, high: 2.55 } as const;
export const HEARTH = { u: 17.0, v: -3.7 } as const;
export const BUCKET = { u: 15.55, v: -4.55, high: 0.34 } as const;
export const STOOL = { u: 15.45, v: -2.75, high: 0.4 } as const;
export const CASEMENT = { v: -4.75, half: 0.66, sill: 0.92, top: 1.98 } as const;
export const HER_DOOR = { v: -2.15, half: 0.47, high: 1.92 } as const;
/** All round the walls, each with its own piece of rope. One of them is the one she gets up and goes to. */
export const CHAIRS = [
  { u: 13.0, v: -5.95, face: 0.1 }, { u: 13.85, v: -5.98, face: -0.05 }, { u: 14.7, v: -5.95, face: 0.04 }, { u: 16.85, v: -5.75, face: -0.7 },
  { u: 16.75, v: -1.65, face: -2.5 }, { u: 14.6, v: -1.42, face: Math.PI }, { u: 13.75, v: -1.45, face: Math.PI - 0.1 }, { u: 12.75, v: -3.4, face: Math.PI / 2 },
] as const;
export const LAST_CHAIR = 2;

const box = (id: string, u0: number, u1: number, v0: number, v1: number, high: number, more: Partial<Solid> = {}): Solid => ({
  id, ...inTown((u0 + u1) / 2, (v0 + v1) / 2), yaw: townYaw(0), hx: Math.abs(u1 - u0) / 2, hz: Math.abs(v1 - v0) / 2, r: 0,
  y0: SQUARE - 2, y1: SQUARE + high, stand: false, blocks: high > 1.6, breaks: false, low: false, ...more,
});
const round = (id: string, u: number, v: number, r: number, high: number): Solid => ({
  id, ...inTown(u, v), yaw: 0, hx: 0, hz: 0, r, y0: SQUARE - 2, y1: SQUARE + high, stand: false, blocks: high > 1.6, breaks: false, low: false,
});

export function solidsOfCity(frames: number = FRAMES.length): Solid[] {
  const { half, v, deep } = ARCHWAY;
  return [
    box('citywall0', -WALL.half, -half, v - deep, v + deep, WALL.high),
    box('citywall1', half, WALL.half, v - deep, v + deep, WALL.high),
    ...TOWERS.map((t, i) => round(`tower${i}`, t.u, v + 0.55, t.r, t.high)),
    box('desk', DESK.u - DESK.hu, DESK.u + DESK.hu, DESK.v - DESK.hv, DESK.v + DESK.hv, DESK.high),
    box('plinth', PLINTH.u - PLINTH.h, PLINTH.u + PLINTH.h, PLINTH.v - PLINTH.h, PLINTH.v + PLINTH.h, PLINTH.high, { stand: true }),
    ...STALLS.map((s, i) => box(`citystall${i}`, s.u - STALL.deep, s.u + STALL.deep, s.v - STALL.half, s.v + STALL.half, STALL.high)),
    box('citytrough', TROUGH.u - TROUGH.hu, TROUGH.u + TROUGH.hu, TROUGH.v - TROUGH.hv, TROUGH.v + TROUGH.hv, TROUGH.high, { stand: true }),
    ...FRAMES.slice(0, frames).map((f, i) => {
      const at = inTown(f.u, f.v);
      return { ...round(`frame${i}`, f.u, f.v, 0, 0), yaw: townYaw(f.turn), hx: FRAME.half + 0.1, hz: 0.12, y0: uplandY(at.x, at.z) - 1, y1: uplandY(at.x, at.z) + FRAME.top, blocks: false };
    }),
  ];
}

/** Whether anybody is in hers. */
export const inRoom = (x: number, z: number): boolean => {
  const { u, v } = toTown(x, z);
  return u > ROOM.u0 && u < ROOM.u1 && v > ROOM.v0 && v < ROOM.v1;
};

/** The road in, the arch, and as much of the square as there is room for anybody in. */
export const CITY: Place = placeOf([
  { way: [inTown(-7.6, 30), inTown(-5.2, 21.5), inTown(-2.6, 15.5), inTown(-0.4, 10.2)], r: 5.2 },
  { way: [inTown(-0.4, 10.2), inTown(0, 7.6)], r: 3.4 },
  { way: [inTown(-7.4, 11.2), inTown(-1, 11.4)], r: 2.6 },
  { way: [inTown(0, 8), inTown(0, 4)], r: ARCHWAY.half },
  { way: [inTown(-6.2, 0.4), inTown(5.8, 0.4)], r: 5.0 },
  { way: [inTown(-6.6, -5.4), inTown(6.6, -5.4)], r: 5.4 },
  { way: [inTown(-5.6, -11), inTown(5.6, -11)], r: 5.0 },
]);
/** And hers. */
export const INDOORS: Place = placeOf([{ way: [inTown(14.2, -3.7), inTown(15.4, -3.7)], r: 2.9 }]);

export type Spot = readonly [u: number, v: number, face: number, seat?: number];
export const postAt = ([u, v, face, seat = 0]: Spot): Post => ({ ...inTown(u, v), yaw: townYaw(face), seat });
export const cityAt = (u: number, v: number, up = 0): Vec3 => {
  const at = inTown(u, v);
  return { ...at, y: uplandY(at.x, at.z) + up };
};
