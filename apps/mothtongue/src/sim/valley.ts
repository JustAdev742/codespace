// The valley under foot. Out at the field gate, down the road, along the causeway by the river, over the
// bridge, and in at Slubwater's one gate. Everything here is a place; nobody is in it yet.
//
// The town has a frame of its own. `v` runs back towards the bridge, which is also exactly where the sun
// comes up; `u` runs along the hill, away from the river. The gate is at the front, at v = 6.5, and the inn
// stands across the square from it, so that whoever comes in at sunrise has their shadow there before them.

import { FIELD, PLACE, ROAD, ground } from './place.ts';
import { WATER, landY, offRiver, riverHalf } from './lie.ts';
import type { Solid } from './types.ts';
import { remembered } from './underfoot.ts';
import { clamp, lerp, offWay, smooth, yawTo, type Vec3 } from './vec.ts';

// ---------------------------------------------------------------- the road

/** How many metres it is along the road to each of its joints. */
export const MILES: readonly number[] = ROAD.reduce<number[]>((sum, p, i) => {
  const q = ROAD[Math.max(0, i - 1)] as { x: number; z: number };
  sum.push((sum[i - 1] ?? 0) + Math.hypot(p.x - q.x, p.z - q.z));
  return sum;
}, []);
export const milesAt = (i: number): number => {
  const a = clamp(Math.floor(i), 0, MILES.length - 1);
  return lerp(MILES[a] as number, MILES[Math.min(MILES.length - 1, a + 1)] as number, clamp(i - a, 0, 1));
};

/** The road's own height at some of its joints. It keeps out of the water, which the land on both sides of it doesn't. */
const LEVEL: readonly (readonly [number, number])[] = [
  [0, 0.11], [3, -0.35], [6, -0.98], [9, -1.8], [12, -2.75], [15, -3.7], [18, -4.6], [21, -5.45], [24, -6.1], [27, -6.55], [30, -6.85], [36, -7.02], [43, -7.05],
  [53, -7.05], [55, -6.9], [57, -6.4], [59, -5.8], [60.6, -5.32], [61.5, -5.2], [70, -5.2], [71.5, -4.95], [73, -4.2], [75, -2.6], [78, 0.5],
];
export function levelAt(i: number): number {
  for (let k = 1; k < LEVEL.length; k++) {
    const [a, ya] = LEVEL[k - 1] as readonly [number, number];
    const [b, yb] = LEVEL[k] as readonly [number, number];
    if (i <= b) return lerp(ya, yb, clamp((i - a) / (b - a), 0, 1));
  }
  return (LEVEL.at(-1) as readonly [number, number])[1];
}

/** A place beside the road: so far along it, and so far to the river's side of it. */
export function beside(i: number, off = 0): { x: number; z: number; yaw: number } {
  const a = ROAD[clamp(Math.floor(i), 0, ROAD.length - 2)] as { x: number; z: number };
  const b = ROAD[clamp(Math.floor(i), 0, ROAD.length - 2) + 1] as { x: number; z: number };
  const t = i - clamp(Math.floor(i), 0, ROAD.length - 2);
  const yaw = yawTo(a, b);
  return { x: lerp(a.x, b.x, t) - Math.cos(yaw) * off, z: lerp(a.z, b.z, t) + Math.sin(yaw) * off, yaw };
}

/** Where the road goes over the river: the middle of it, how far it reaches each way, and the top of its back. */
export const BRIDGE = ((): { x: number; z: number; yaw: number; at: number; reach: number; top: number; half: number } => {
  let at = 0;
  ROAD.forEach((p, i) => {
    const q = ROAD[at] as { x: number; z: number };
    if (offRiver(p.x, p.z) < offRiver(q.x, q.z)) at = i;
  });
  const p = ROAD[at] as { x: number; z: number };
  return { x: p.x, z: p.z, yaw: yawTo(ROAD[at - 1] as { x: number; z: number }, ROAD[at + 1] as { x: number; z: number }), at, reach: 7.2, top: -5.72, half: 1.55 };
})();
/** A humped back, for as far as it goes. */
export const humpAt = (x: number, z: number): number => {
  const d = Math.hypot(x - BRIDGE.x, z - BRIDGE.z) / BRIDGE.reach;
  return d < 1 ? lerp(-7.05, BRIDGE.top, (1 - d * d) ** 1.25) : -99;
};

// ---------------------------------------------------------------- the town

/** Out through the gate, and along the hill. */
export const OUT = { x: 0.635, z: 0.7725 };
export const ALONG = { x: 0.7725, z: -0.635 };
/** The ground of the square, two metres and a bit out of the wet. */
export const SQUARE = -5.2;
export const GATE = { u: 0, v: 6.5 } as const;
const HEART = { x: -67 - OUT.x * GATE.v, z: -83 - OUT.z * GATE.v };
/** Which way anybody faces who has just come in. */
export const INWARD = Math.atan2(-OUT.x, -OUT.z);

export const inTown = (u: number, v: number): { x: number; z: number } => ({ x: HEART.x + ALONG.x * u + OUT.x * v, z: HEART.z + ALONG.z * u + OUT.z * v });
export const toTown = (x: number, z: number): { u: number; v: number } => {
  const [dx, dz] = [x - HEART.x, z - HEART.z];
  return { u: dx * ALONG.x + dz * ALONG.z, v: dx * OUT.x + dz * OUT.z };
};
/** Turns a facing in the town's frame, where nought looks out at the gate and a quarter turn looks along the hill, into one in the world's. */
export const townYaw = (a: number): number => Math.atan2(OUT.x, OUT.z) + a;

/** The edge of the quay: how far towards the river the square goes at any `v`. */
export const quayAt = (v: number): number => lerp(-5.6, -10.4, clamp((GATE.v - v) / 13.5, 0, 1));
/** Where the boats come in: a square bite out of the quay, with a way down to the water and a gate to the river. */
export const DOCK = { u0: -9.6, u1: -3.9, v0: -2.2, v1: 2.4, floor: -7.45, landing: 1.35, bed: -8.9, slip: -9.3, kerb: -8.35 } as const;
/** The far side of the square, where the inn is. */
const BACK = -7.2;
const SIDE = 9.6;

/** The door of the cottage, with an old woman in it who has made too much porridge. */
export const DOOR = { u: 6.1, v: 0.4, wide: 0.84, high: 1.78 } as const;
/** What there is inside. */
export const ROOM = { u0: 6.3, u1: 9.9, v0: -1.6, v1: 2.0 } as const;
/** One stool, at the end of a table that has a place laid at it. */
export const STOOL = { u: 7.3, v: 1.2, high: 0.42 } as const;
/** The way into the inn yard, and the yard. */
export const YARD = { u0: 2.6, u1: 9.2, v0: -14.4, v1: -7.6, door: 4.6, wide: 2.5 } as const;

/** Is this in the town at all, and how high is the ground if it is? */
function townY(u: number, v: number): number | null {
  if (u < -22 || u > 13 || v < -15 || v > GATE.v + 0.6) return null;
  if (inDock(u, v)) {
    // The far end of the landing goes down into the water, for getting out of boats and into trouble.
    if (v < DOCK.v0 + DOCK.landing) return lerp(DOCK.floor, DOCK.bed, clamp((DOCK.slip - u) / 1.5, 0, 1));
    return DOCK.bed;
  }
  // Off the edge of the quay there is only river.
  return u > quayAt(v) - 0.4 ? SQUARE : v > BACK + 0.4 ? DOCK.bed + 0.15 : null;
}
export const inDock = (u: number, v: number): boolean => u > DOCK.u0 - 1.2 && u < DOCK.u1 && v > DOCK.v0 && v < DOCK.v1;
/** Six steps down to the landing, along the wall of it. */
export const STEPS = { u0: -6.4, u1: DOCK.u1, n: 7 } as const;

const known = remembered(lieOfIt);
/** What feet find, anywhere anybody can go. */
export function treadY(x: number, z: number): number {
  return known(x, z);
}
function lieOfIt(x: number, z: number): number {
  if (Math.hypot(x, z) < FIELD) return ground(x, z);
  const w = offWay(ROAD, x, z);
  const { u, v } = toTown(x, z);
  const base = landY(x, z);
  const bed = w.i < 3 ? 1.6 : 2.3;
  const skirt = w.i < 6 ? 3 : 8.5;
  const road = Math.max(levelAt(w.i), w.d < BRIDGE.half + 0.7 ? humpAt(x, z) : -99);
  const y = lerp(road, base, smooth((w.d - bed) / skirt));
  // The lane out of the top of the square belongs to the road, and everything else to the square.
  if (v < BACK + 0.4 && u < -2.9) return w.d < 3 ? levelAt(w.i) : y;
  const town = townY(u, v);
  if (town !== null) {
    if (inDock(u, v) && v < DOCK.v0 + DOCK.landing && u > STEPS.u0) {
      const k = Math.ceil(((u - STEPS.u0) / (STEPS.u1 - STEPS.u0)) * STEPS.n) / STEPS.n;
      return lerp(DOCK.floor, SQUARE, clamp(k, 0, 1));
    }
    return town;
  }
  return y;
}

// ---------------------------------------------------------------- how far anybody can go

/** How wide the way is at each part of the road, to the hill's side and to the river's. */
const WIDE: readonly (readonly [number, number, number])[] = [
  [0, 1.05, 1.05], [2, 1.7, 1.7], [4, 4.5, 4], [9, 6, 5], [17, 5.4, 5.6], [22, 5, 5.6], [27, 5.4, 6], [31, 5.4, 4.2], [35, 6.6, 3.6], [38, 5.2, 3.2], [41, 3.6, 2.4], [42.7, 1.7, 1.55],
  [43.3, 1.45, 1.45], [52.6, 1.45, 1.45], [53.4, 1.9, 2.1], [56, 3.2, 3.6], [59, 2.6, 2.4], [60.6, 1.5, 1.5], [62, 1.5, 1.5],
];
export function wideAt(i: number, river: boolean): number {
  for (let k = 1; k < WIDE.length; k++) {
    const a = WIDE[k - 1] as readonly [number, number, number];
    const b = WIDE[k] as readonly [number, number, number];
    if (i <= b[0]) return lerp(a[river ? 2 : 1], b[river ? 2 : 1], clamp((i - a[0]) / (b[0] - a[0]), 0, 1));
  }
  return -9;
}
const box = (u: number, v: number, u0: number, u1: number, v0: number, v1: number): number => Math.min(u - u0, u1 - u, v - v0, v1 - v);

/** How many metres inside the edge of everything this is. Less than nothing, and it is outside. */
export function within(x: number, z: number, wading = false): number {
  let best = FIELD - Math.hypot(x, z);
  if (best > 1.6) return best;
  const w = offWay(ROAD, x, z);
  if (w.i < 62) {
    const y = beside(Math.min(w.i, 61.99));
    const river = (x - y.x) * -Math.cos(y.yaw) + (z - y.z) * Math.sin(y.yaw) > 0;
    best = Math.max(best, wideAt(w.i, river) - w.d);
  }
  const { u, v } = toTown(x, z);
  if (v < 9 && v > -19 && u > -24 && u < 14) {
    best = Math.max(
      best,
      // The square, as far as the edge of the quay.
      Math.min(box(u, v, -20, SIDE, BACK, GATE.v - 0.3), u - quayAt(v)),
      box(u, v, ROOM.u0 - 0.8, ROOM.u1, ROOM.v0, ROOM.v1),
      box(u, v, YARD.u0, YARD.u1, YARD.v0, BACK + 0.6),
      // The dock, wet end and all. What she does there is between her and the boatmen.
      box(u, v, PORT.u, DOCK.u1 + 0.5, DOCK.v0 - 0.4, DOCK.v1 + 0.4),
      // Up the lane as far as the post.
      v < BACK + 1 ? Math.min(2.1 - w.d, 77.2 - w.i) : -9,
    );
  }
  // Nobody can walk on a river, except.
  if (wading) best = Math.max(best, riverHalf(x) + (v < GATE.v - 0.6 && v > -12 && u > -14 && u < quayAt(v) + 0.6 ? 2.6 : 1.4) - offRiver(x, z));
  return best;
}

/** Keeps somebody in it. Returns true when they were stopped. */
export function holdIn(pos: Vec3, radius: number, wading = false): boolean {
  let stopped = false;
  for (let k = 0; k < 4; k++) {
    const d = within(pos.x, pos.z, wading);
    if (d >= radius - 1e-3) return stopped;
    stopped = true;
    const e = 0.08;
    let gx = within(pos.x + e, pos.z, wading) - within(pos.x - e, pos.z, wading);
    let gz = within(pos.x, pos.z + e, wading) - within(pos.x, pos.z - e, wading);
    const l = Math.hypot(gx, gz);
    if (l < 1e-6) return true;
    gx /= l;
    gz /= l;
    const by = Math.min(0.5, radius - d);
    pos.x += gx * by;
    pos.z += gz * by;
  }
  return stopped;
}

// ---------------------------------------------------------------- what is in the way

const solid = (id: string, p: { x: number; z: number }, s: Partial<Solid>): Solid => ({ id, x: p.x, z: p.z, yaw: 0, hx: 0, hz: 0, r: 0, y0: -20, y1: 20, stand: false, blocks: false, breaks: false, low: false, ...s });
/** Something square on to the town: from here to there, and so high above the square. */
const block = (id: string, u0: number, u1: number, v0: number, v1: number, y0: number, y1: number, more: Partial<Solid> = {}): Solid =>
  solid(id, inTown((u0 + u1) / 2, (v0 + v1) / 2), { yaw: townYaw(0), hx: Math.abs(u1 - u0) / 2, hz: Math.abs(v1 - v0) / 2, y0: SQUARE + y0, y1: SQUARE + y1, blocks: y1 > 1.6, ...more });

/** Half as wide as the way through the gate. */
export const ARCH = { half: 1.35, high: 3.1, deep: 0.75, wall: 3.0 } as const;
export const WELL = inTown(2.7, -2.6);
/** Somebody's washing: from the corner of the cottage to a post by the well. */
export const LINE = { a: inTown(6.0, -2.4), b: inTown(3.1, -5.6), high: 1.86 };
export const CROWMAN = inTown(7.7, 4.6);
export const STRAW_CART = inTown(4.4, 5.0);
export const SIGNPOST = beside(75.6, -1.55);
/** Where the river comes in, and what is meant to go up and down in it. */
export const PORT = { u: DOCK.u0 + 0.35, v0: DOCK.v0 + 0.1, v1: DOCK.v1, stuck: 1.3, rise: 1.22 } as const;
/** And who is on the wrong side of it, with everybody's breakfast. */
export const BOAT = inTown(-12.6, 0.9);

export function solidsOfTown(): Solid[] {
  const { half, deep, wall } = ARCH;
  const v = GATE.v;
  const d = DOCK;
  return [
    // The wall, and the gate in it.
    block('wallL', quayAt(v) - 0.5, -half, v - deep / 2, v + deep / 2, -3, wall),
    block('wallR', half, SIDE + 1.2, v - deep / 2, v + deep / 2, -3, wall),
    // Two leaves of oak, when they are shut.
    block('gates', -half, half, v - 0.12, v + 0.12, -3, wall),
    // The inn: the house, and the wall of the yard with a hole in it for carts.
    block('inn', -3.1, YARD.u0 - 0.1, -14.8, BACK, -1, 7.5),
    block('yardL', YARD.u0 - 0.1, YARD.door - YARD.wide / 2, BACK - 0.45, BACK, -1, 3.2),
    block('yardR', YARD.door + YARD.wide / 2, SIDE + 1, BACK - 0.45, BACK, -1, 3.2),
    // The cottage, with a gap for its door.
    block('cotA', ROOM.u0 - 0.35, ROOM.u0, ROOM.v0 - 0.4, DOOR.v - DOOR.wide / 2, -1, 2.35),
    block('cotB', ROOM.u0 - 0.35, ROOM.u0, DOOR.v + DOOR.wide / 2, ROOM.v1 + 0.4, -1, 2.35),
    block('cotN', ROOM.u0 - 0.35, ROOM.u1 + 0.3, ROOM.v0 - 0.4, ROOM.v0 - 0.02, -1, 2.35),
    block('cotS', ROOM.u0 - 0.35, ROOM.u1 + 0.3, ROOM.v1 + 0.02, ROOM.v1 + 0.4, -1, 2.35),
    // Her furniture: the chimney, the dresser, and a table with one place laid.
    block('hearthside', ROOM.u0 + 1.26, ROOM.u0 + 3.14, ROOM.v0, ROOM.v0 + 0.4, -1, 2.35),
    block('dresser', ROOM.u1 - 2.7, ROOM.u1 - 1, ROOM.v1 - 0.44, ROOM.v1, -1, 1.85, { blocks: false }),
    block('table', 7.62, 8.74, 0.86, 1.54, -1, 0.72, { blocks: false }),
    // The rail along the quay, on both sides of the dock.
    block('dockN', d.u0 - 0.6, STEPS.u1, d.v0 - 0.16, d.v0 + 0.02, -3, 0.95, { blocks: false }),
    block('dockS', d.u0 - 0.6, d.u1 + 0.1, d.v1, d.v1 + 0.2, -3, 0.95, { blocks: false }),
    block('dockE', d.u1 - 0.06, d.u1 + 0.14, d.v0 + d.landing, d.v1 + 0.1, -3, 0.95, { blocks: false }),
    // The two arms of it, for anybody who comes at them from the river.
    block('armN', d.u0 - 0.6, quayAt(d.v0) + 0.2, d.v0 - 0.52, d.v0 - 0.16, -4, -0.4, { blocks: false }),
    block('armS', d.u0 - 0.6, quayAt(d.v1) + 0.2, d.v1 + 0.2, d.v1 + 0.52, -4, -0.4, { blocks: false }),
    // Down on the landing, the edge of it, and the side of the steps. There is none at the wet end, where people get into boats.
    block('landing', d.kerb, STEPS.u0, d.v0 + d.landing - 0.04, d.v0 + d.landing + 0.12, -6, d.floor - SQUARE + 0.35, { blocks: false }),
    block('stair', STEPS.u0, STEPS.u1, d.v0 + d.landing - 0.04, d.v0 + d.landing + 0.12, -6, 0.2, { blocks: false }),
    // What is meant to go up. It has a log in it.
    block('port', PORT.u - 0.13, PORT.u + 0.13, PORT.v0, PORT.v1, WATER + PORT.stuck - SQUARE, 1.0, { blocks: false }),
    // The bread, on the wrong side of the gate; and the cottage door, for when it is shut.
    solid('breadboat', BOAT, { yaw: townYaw(Math.PI / 2), hx: 0.78, hz: 2.3, y0: WATER - 1, y1: WATER + 0.62, stand: true }),
    block('cotdoor', ROOM.u0 - 0.28, ROOM.u0 - 0.12, DOOR.v - DOOR.wide / 2, DOOR.v + DOOR.wide / 2, -1, -80),
    // The legs of the gatehouse stand out from the wall on both sides.
    ...[-1, 1].map((m) => block(`pier${m}`, m < 0 ? -2.5 : half, m < 0 ? -half : 2.5, v - 0.72, v + 0.72, -3, 5.2)),
    ...MOORINGS.map(([u, w], i) => solid(`mooring${i}`, inTown(u, w), { r: 0.13, y0: SQUARE - 1, y1: SQUARE + 0.72 })),
    ...CREELS.map(([u, w], i) => solid(`creel${i}`, inTown(u, w), { r: 0.26, y0: SQUARE - 1, y1: SQUARE + 0.34 })),
    ...BARRELS.map(([u, w], i) => solid(`barrel${i}`, inTown(u, w), { r: 0.35, y0: SQUARE - 1, y1: SQUARE + 0.88 })),
    solid('trestle', inTown(TRESTLE.u, TRESTLE.v), { yaw: townYaw(TRESTLE.yaw), hx: 0.62, hz: 1.55, y0: SQUARE - 1, y1: SQUARE + 1.05 }),
    solid('well', WELL, { r: 0.72, y0: SQUARE - 2, y1: SQUARE + 0.95 }),
    solid('linepost', LINE.b, { r: 0.07, y0: SQUARE, y1: SQUARE + 2.3 }),
    solid('crowman', CROWMAN, { r: 0.2, y0: SQUARE, y1: SQUARE + 2.3 }),
    solid('strawcart', STRAW_CART, { yaw: townYaw(0.5), hx: 0.62, hz: 1.0, y0: SQUARE, y1: SQUARE + 1.25 }),
    solid('signpost', SIGNPOST, { r: 0.12, y0: -9, y1: 4 }),
  ];
}

/** Where they put up a board with the name of the bridge on it, once it had got one. It looks at whoever is coming. */
export const NAMEBOARD = ((): { x: number; z: number; yaw: number } => {
  const p = beside(BRIDGE.at - 7.3, 2.75);
  return { ...p, yaw: p.yaw + Math.PI - 0.2 };
})();
export const nameboard = (): Solid => solid('nameboard', NAMEBOARD, { yaw: NAMEBOARD.yaw, hx: 0.72, hz: 0.09, y0: -12, y1: treadY(NAMEBOARD.x, NAMEBOARD.z) + 1.7 });

/** The parapets of the bridge, and whatever the people on the road are sitting on. */
export function solidsOfRoad(): Solid[] {
  const out: Solid[] = [];
  for (const side of [-1, 1])
    for (let k = -4; k <= 4; k++) {
      const p = beside(BRIDGE.at + k * 1.02, side * (BRIDGE.half + 0.14));
      out.push(solid(`parapet${side}${k}`, p, { yaw: p.yaw, hx: 0.14, hz: 0.86, y0: -12, y1: Math.max(-7.05, humpAt(p.x, p.z)) + 0.78 }));
    }
  return out;
}

/** Everywhere anybody stood in the field is still there. */
export const FIELD_GATE = PLACE.gate;

/** What has been left about on the quay, out of everybody's way: posts to tie a boat to, creels, barrels, and a boat somebody is painting. */
export const MOORINGS = [[-6.0, 4.5], [-9.15, -3.7], [-9.85, -6.5]] as const;
export const CREELS = [[-5.2, 3.25], [-4.75, 3.6]] as const;
export const BARRELS = [[-3.95, 5.72], [-4.72, 5.6]] as const;
export const TRESTLE = { u: -8.05, v: -5.5, yaw: 0.28 } as const;

/** Where there is something to sit on outside the cottage, and room on it for two. */
export const BENCH = { u: 5.62, v: 1.78, high: 0.42 } as const;
/** The other side of a door with everybody on it. */
export const SINGING = inTown(YARD.door, BACK - 0.2);
/** Is this over the water, or in it? */
export const wet = (x: number, z: number): boolean => treadY(x, z) < WATER - 0.3;
