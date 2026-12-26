// The uplands. A track comes up out of the river country to a notch in a ridge, where somebody is sitting; and
// goes through him, and past three houses, and round the head of a dip, and down to the drove road, where the
// boatmen's fire would be if there were a river. After that there is a wall with a gate in it, and sheep.
//
// The evening sun is straight behind anybody going up. This is only what there is and where it is. Who is in it,
// and what they do, is in `gap.ts` and `hem.ts`.

import { CRIES } from './cries.ts';
import { SUNSET } from './hill.ts';
import { fbm3, noise3 } from './noise.ts';
import { MOON, ROAD } from './place.ts';
import { placeOf, type Place, type Room } from './rooms.ts';
import type { CryId, Prop, Solid } from './types.ts';
import { remembered } from './underfoot.ts';
import { GATE, SQUARE, inTown, toTown, treadY } from './valley.ts';
import { bend, clamp, lerp, offWay, smooth, type Vec3 } from './vec.ts';

type P = { readonly x: number; readonly z: number };

/** The middle of the pass, and the way that everybody is going: straight away from where the sun goes down. */
const G0 = { x: -90, z: -12 };
const long = Math.hypot(SUNSET.x, SUNSET.z);
const ON = { x: -SUNSET.x / long, z: -SUNSET.z / long };
const RIGHT = { x: -ON.z, z: ON.x };
/** So far on from the middle of it, and so far to the right of anybody going through. */
export const gap = (s: number, q: number): { x: number; z: number } => ({ x: G0.x + ON.x * s + RIGHT.x * q, z: G0.z + ON.z * s + RIGHT.z * q });
export const inGap = (p: P): { s: number; q: number } => {
  const [dx, dz] = [p.x - G0.x, p.z - G0.z];
  return { s: dx * ON.x + dz * ON.z, q: dx * RIGHT.x + dz * RIGHT.z };
};
/** Nought is the way everybody is going. A quarter of a turn is to their right. */
export const gapYaw = (a = 0): number => Math.atan2(ON.x, ON.z) - a;
const through = (list: readonly (readonly [number, number])[]): P[] => list.map(([s, q]) => gap(s, q));

/** From the bottom of the hill to the drove road. */
export const TRACK: readonly P[] = bend(
  through([[-58, 3.6], [-50, 3], [-40, 0.8], [-30, -0.4], [-20, 0], [-10, 0], [0, 0], [10, 0.4], [20, 1.4], [30, 0.6], [38, -1.4], [47, -4], [54.4, -11], [56.4, -22], [51.6, -34], [43, -45], [34, -52.4], [25.3, -56]]),
  5,
);

// ---------------------------------------------------------------- the lie of it

/** How high it is, in all the places where it matters. In between, it does what felt does. */
const LIE: readonly (readonly [number, number, number])[] = [
  [-72, 6, -5.6], [-58, 3.6, -4.4], [-46, 2, -3.0], [-40, 0, -2.45], [-34, 0, -1.2], [-27, 0, 0.6], [-20, 0, 2.0], [-13, 0, 3.05], [-6, 0, 3.75], [0, 0, 4.0], [7, 0, 3.6], [14, 1, 2.6], [21, 1.4, 1.5], [29, 0.6, 0.35], [38, 0, -0.4],
  [46, -3, -0.9], [45, 9, 0.7], [34, 12, 1.6], [53, -8, -2.1], [56, -14, -3.0], [57, -23, -4.3], [52, -34, -5.6], [43, -45, -6.5], [33, -53, -6.85], [13, -57, -7.05], [3, -61, -7.05], [-5, -67, -6.6], [-14, -73, -5.3],
  [-46, -14, -5.0], [-44, 18, -2.2], [-60, -20, -7.5], [-60, 26, -3.0],
  // The dip, and what is left in the bottom of it.
  [33, -30, -13.6], [33, -21, -10.2], [27, -38, -11.2], [40, -26, -11.6], [24, -26, -9.6], [20, -40, -9.2],
  [36, -10, -2.4], [26, -11, -1.6], [9, -30, -1.5], [2, -44, -5.2], [-20, -34, -4.2],
  [66, -4, 0.4], [68, -22, -2.8], [64, -40, -5.6], [70, 14, 3.4], [22, 24, 5.4], [46, 26, 4.4],
];
const NEAR = 1 / (2 * 7.2 ** 2);
/** The shape of the moor, before anybody put a ridge on it. */
function felt(s: number, q: number): number {
  let sum = 0;
  let all = 0;
  for (const [a, b, y] of LIE) {
    const d2 = (s - a) ** 2 + (q - b) ** 2;
    const w = Math.exp(-d2 * NEAR) + 1e-3 / (1 + d2 * 0.05);
    sum += w * y;
    all += w;
  }
  return sum / all;
}
/** The same, to the nearest hair, for everybody who wants to know where their feet are: worked out once for every yard of it, and not until somebody asks. */
const [S0, Q0, LONG, BROAD] = [-84, -92, 172, 132] as const;
const YARDS = new Float64Array(LONG * BROAD).fill(NaN);
const yard = (i: number, j: number): number => {
  const k = j * LONG + i;
  const y = YARDS[k] as number;
  return Number.isNaN(y) ? (YARDS[k] = felt(S0 + i, Q0 + j)) : y;
};
function lieAt(s: number, q: number): number {
  const [a, b] = [s - S0, q - Q0];
  if (a < 0 || b < 0 || a >= LONG - 1 || b >= BROAD - 1) return felt(s, q);
  const [i, j] = [Math.floor(a), Math.floor(b)];
  return lerp(lerp(yard(i, j), yard(i + 1, j), a - i), lerp(yard(i, j + 1), yard(i + 1, j + 1), a - i), b - j);
}

/** How near anybody can get to the rock on either side. On the right there is a goat path, and there is room for it. */
export const NORTH = -6.6;
export const SOUTH = 10.4;
/** How much of a ridge there is, so far along. */
export const ridgeAt = (s: number): number => smooth((25 - Math.abs(s + 1)) / 15);

const HEIGHTS: readonly number[] = TRACK.map((p) => {
  const { s, q } = inGap(p);
  return lieAt(s, q);
});
/** How high the track is, so far along it. */
export function trackY(i: number): number {
  const k = clamp(Math.floor(i), 0, HEIGHTS.length - 2);
  return lerp(HEIGHTS[k] as number, HEIGHTS[k + 1] as number, clamp(i - k, 0, 1));
}

/** Where the fire is that they will all be sitting round later. The ground there is as it was, down to the last inch. */
const HEARTH = { x: -51.51, z: -53.06 };
/** The track goes through the water, where anybody can see the bottom. There is more of it on the right, because on the left it would have got out. */
export const FORD = { s: -39.6, half: 2.5, wide: 11, left: 6, level: -2.62 } as const;
/** How far it is to the edge of it, and less than nothing for anybody who is over it. */
function offTheEdge(s: number, q: number): number {
  const bank = s > FORD.s ? 2.1 : 0;
  const side = Math.abs(s - FORD.s) - FORD.half + 0.5 * Math.sin(q * 0.83 + bank) + 0.26 * Math.sin(q * 2.2 + bank * 2) + 0.1 * Math.sin(q * 5.3);
  const end = -q - FORD.left + 0.3 * Math.sin(s * 1.3) + 0.12 * Math.sin(s * 3.1);
  return side > 0 && end > 0 ? Math.hypot(side, end) : Math.max(side, end);
}

const known = remembered(lieOfIt);
export function uplandY(x: number, z: number): number {
  return known(x, z);
}
function lieOfIt(x: number, z: number): number {
  const { s, q } = inGap({ x, z });
  let y = lieAt(s, q);
  const w = offWay(TRACK, x, z);
  const r = ridgeAt(s);
  if (r > 0) {
    // To the left it goes up like a wall and comes down the other side to the drove road. To the right it only goes up.
    const left = -q + NORTH;
    const right = q - lerp(7.4, SOUTH, smooth((17.5 - Math.abs(s)) / 3));
    // The rock is in front of it, all the way up, or there would be grass coming out of the joints.
    y += r * (left > 0 ? 12 * smooth((left - 3.6) / 1.2) * (1 - smooth((left - 8) / 27)) : right > 0 ? 12.5 * smooth((right - 2.5) / 1.2) + 0.12 * Math.min(40, right) : 0);
  }
  // Level across, for as wide as a cart.
  y = lerp(trackY(w.i), y, smooth((w.d - 1.5) / 3.6));
  const off = Math.min(w.d, offWay(ROAD, x, z).d);
  y += fbm3(x * 0.085 + 2, 5, z * 0.085, 3) * 0.75 * smooth((off - 2.6) / 7);
  // Every stream there is up here comes down across the track, just there.
  const wet = offTheEdge(s, q);
  if (q < FORD.wide + 6) y = Math.min(y, lerp(FORD.level - 0.3, Math.max(y, FORD.level - 0.3), Math.max(smooth((wet + 0.5) / 1.6), smooth((q - FORD.wide) / 5))));
  // On the low side there is enough of a bank to keep it in, or there wouldn't be one.
  if (wet < 14) y = Math.max(y, lerp(FORD.level - 0.3, FORD.level + 0.16 - 0.26 * Math.max(0, wet - 2.2) - smooth((q - 14) / 6), smooth((wet + 0.5) / 1.1)));
  // Other people's hills. There are none in the west, or it would be dark by now.
  const out = Math.hypot(s - 8, q + 24);
  if (out > 78) {
    const west = clamp((-s - 20) / out, 0, 1);
    const peaks = 0.5 + 0.5 * noise3(x * 0.012 + 1, 6, z * 0.012);
    y = lerp(y, -6 + (7 + 25 * peaks) * (1 - 0.93 * smooth(west * 2)), smooth((out - 78) / 90));
  }
  // Low Carding has got a wall round it and is as flat as anybody could make it.
  const { u, v } = toTown(x, z);
  const square = Math.max(Math.abs(u) - 13.5, v - GATE.v - 1.4, -21 - v);
  if (square < 9) y = lerp(SQUARE, y, smooth(square / 9));
  const h = Math.hypot(x - HEARTH.x, z - HEARTH.z);
  return h < 8 ? lerp(treadY(x, z), y, smooth((h - 3.6) / 4)) : y;
}
/** Ground at a place in the pass, for putting things on. */
export const upAt = (s: number, q: number): Vec3 => {
  const p = gap(s, q);
  return { x: p.x, y: uplandY(p.x, p.z), z: p.z };
};
/** How deep it is there, if it is wet. */
export const wetAt = (x: number, z: number): number => {
  const { s, q } = inGap({ x, z });
  return Math.abs(s - FORD.s) < FORD.half + 1.4 && q > -FORD.left - 1.4 && q < FORD.wide + 3 ? Math.max(0, FORD.level - uplandY(x, z)) : 0;
};

/** The top of it, for anybody who isn't going to go through. */
export const surfaceAt = (x: number, z: number): number => (wetAt(x, z) > 0 ? FORD.level : -Infinity);

// ---------------------------------------------------------------- what is standing on it

/** The first in the queue, how far apart they stand, and how many of them there are. */
export const QUEUE = { first: -9.6, apart: 2.05, many: 10 } as const;
export const placeIn = (n: number): { x: number; z: number } => gap(QUEUE.first - n * QUEUE.apart, 0.34 * Math.sin(n * 2.3 + 0.6));
/** Whoever is behind all of them, and has been the longest. She is on the wrong side of the water. */
export const STOOL = { s: -45.4, q: 2.9, high: 0.42 } as const;
/** Something with a load on it, that has been stood there long enough for people to climb on. */
export const DRAY = { s: -29.6, q: -8.6, hs: 2.25, hq: 1.1, high: 2.2, step: 1.08 } as const;
/** Where he used to live, before he was any trouble. There are antlers over the door, from before that. */
export const HUT = { s: -13.2, q: 4.6, hs: 1.15, hq: 1.05, high: 2.25 } as const;
export const LAMP = { s: -14.4, q: -1.75, high: 0.36 } as const;
/** The flat bit of the rock behind it, which is as good as a wall. */
export const FACE = { s: -14.4, q: -6.42, half: 4.9, top: 9 } as const;
export const OLD_GATE = { s: -19.4, q: 5.1, half: 1.0, high: 2.05 } as const;
/** Where the mist sits of an evening. */
export const HOLLOW = { s: -26.6, q: 6.6, r: 3.6 } as const;

/** Goats do it in four jumps. How far on, how far over, and how high each one is; it is no more than she can climb from any of them to the next. */
export const LEDGES: readonly { s0: number; s1: number; q0: number; q1: number; y: number }[] = [
  { s0: -17.0, s1: -13.4, q0: 6.7, q1: 9.0, y: 3.55 },
  { s0: -13.4, s1: -10.6, q0: 6.9, q1: 9.8, y: 4.6 },
  { s0: -10.6, s1: -6.2, q0: 6.8, q1: 10.0, y: 5.65 },
  { s0: -6.2, s1: 1.4, q0: 6.5, q1: 9.6, y: 6.7 },
  { s0: 1.4, s1: 5.0, q0: 6.7, q1: 9.8, y: 7.5 },
  { s0: 5.0, s1: 8.2, q0: 6.5, q1: 9.4, y: 6.45 },
  { s0: 8.2, s1: 11.0, q0: 6.3, q1: 9.0, y: 5.3 },
  { s0: 11.0, s1: 13.6, q0: 6.1, q1: 8.6, y: 4.1 },
];
/** The widest of them is behind his shoulder. Something has got itself stuck there. */
export const SHELF = LEDGES[3] as (typeof LEDGES)[number];
export const STUCK = { s: -4.6, q: 8.5 } as const;

/** Three houses, a well, and somewhere to put sheep. */
export const HEM = {
  green: { s: 39, q: 1.2 },
  houses: [
    { s: 34.6, q: 8.4, turn: -0.12, hx: 2.7, hz: 1.85, high: 3.6 },
    { s: 43.4, q: 8.0, turn: 0.2, hx: 2.5, hz: 1.8, high: 3.6 },
    { s: 51.2, q: 1.6, turn: 1.15, hx: 2.3, hz: 1.75, high: 3.4 },
  ],
  well: { s: 41.4, q: 3.1 },
  bench: { s: 38.0, q: 5.7 },
} as const;
/** The front of the fold is a wall that somebody can walk along the top of, and somebody does. */
/** The middle of its windows, for anybody looking up from a long way below. */
export const LIGHTS_UP = { s: 41.4, q: 7, up: 1.5 };
export const FOLD = { s0: 33.4, s1: 43.6, q: -6.2, back: -12.4, high: 1.75, thick: 0.42 } as const;
/** Where it has got to, and how near it can come. */
export const GONE = { ...gap(86, -20), far: 27, near: 66 } as const;

const flatOff = (more: Partial<Solid>): Solid => ({ id: '', x: 0, z: 0, yaw: 0, hx: 0, hz: 0, r: 0, y0: -99, y1: 0, stand: false, blocks: false, breaks: false, low: false, ...more });
/** Square to the pass, from here to here, and as high as that, wherever the bottom of it is. */
export function block(id: string, s0: number, s1: number, q0: number, q1: number, y1: number, more: Partial<Solid> = {}): Solid {
  return flatOff({ id, ...gap((s0 + s1) / 2, (q0 + q1) / 2), yaw: gapYaw(), hx: Math.abs(q1 - q0) / 2, hz: Math.abs(s1 - s0) / 2, y1, ...more });
}
export function post(id: string, s: number, q: number, r: number, high: number, more: Partial<Solid> = {}): Solid {
  const p = upAt(s, q);
  return flatOff({ id, x: p.x, z: p.z, r, y0: p.y - 1, y1: p.y + high, ...more });
}
const house = (id: string, h: { s: number; q: number; turn: number; hx: number; hz: number; high: number }): Solid => {
  const p = upAt(h.s, h.q);
  // Its front looks at the road.
  return flatOff({ id, x: p.x, z: p.z, yaw: gapYaw(-Math.PI / 2 + h.turn), hx: h.hx, hz: h.hz, y0: p.y - 2, y1: p.y + h.high, blocks: true });
};

export function solidsOfUpland(): Solid[] {
  const g = (s: number, q: number): number => upAt(s, q).y;
  const f = FOLD;
  const wall = Math.max(g(f.s0, f.q), g(f.s1, f.q), g((f.s0 + f.s1) / 2, f.q)) + f.high;
  return [
    block('northcrag', -23, 13, NORTH - 6, NORTH, 15, { blocks: true }),
    block('southcrag', -18, 15, SOUTH - 0.4, SOUTH + 5, 16, { blocks: true }),
    ...LEDGES.map((l, i) => block(`ledge${i}`, l.s0, l.s1, l.q0, l.q1 + 1.2, l.y, { stand: true, blocks: true })),
    block('hut', HUT.s - HUT.hs, HUT.s + HUT.hs, HUT.q - HUT.hq, HUT.q + HUT.hq, g(HUT.s, HUT.q) + HUT.high, { blocks: true }),
    post('lantern', LAMP.s, LAMP.q, 0.24, 0.6),
    block('dray', DRAY.s - DRAY.hs, DRAY.s + DRAY.hs, DRAY.q - DRAY.hq, DRAY.q + DRAY.hq, g(DRAY.s, DRAY.q) + DRAY.high, { stand: true, blocks: true }),
    block('draytail', DRAY.s + DRAY.hs, DRAY.s + DRAY.hs + 0.8, DRAY.q - 0.6, DRAY.q + 0.6, g(DRAY.s, DRAY.q) + DRAY.step, { stand: true }),
    block('oldgate', OLD_GATE.s - OLD_GATE.half, OLD_GATE.s + OLD_GATE.half, OLD_GATE.q - 0.1, OLD_GATE.q + 0.1, g(OLD_GATE.s, OLD_GATE.q) + OLD_GATE.high),
    ...HEM.houses.map((h, i) => house(`hem${i}`, h)),
    post('hemwell', HEM.well.s, HEM.well.q, 0.7, 0.95),
    // She can get up on it as well. It is only that he does it in his sleep.
    block('foldfront', f.s0, f.s1, f.q - f.thick, f.q + f.thick, wall, { stand: true }),
    block('foldback', f.s0, f.s1, f.back - 0.3, f.back + 0.3, wall - 0.5),
    block('foldwest', f.s0 - 0.3, f.s0 + 0.3, f.back, f.q, wall - 0.35),
    block('foldeast', f.s1 - 0.3, f.s1 + 0.3, f.back, f.q, wall - 0.35),
    // Something to get up on to it by.
    block('stile', f.s0 + 2.4, f.s0 + 3.6, f.q + f.thick, f.q + f.thick + 0.8, wall - 0.85, { stand: true }),
  ];
}

/** Everything in the pass that somebody in a queue could mistake her for. */
export function propsOfUpland(): Prop[] {
  const base = (id: string, cry: CryId, draw = 0): Pick<Prop, 'id' | 'cry' | 'part' | 'on' | 'back' | 'draw' | 'topples'> => ({ id, cry, part: CRIES[cry].part, on: true, back: 0, draw, topples: false });
  return [
    {
      ...base('lantern', 'giant', 0.5),
      shape: 'shade',
      solid: 'lantern',
      ...upAt(LAMP.s, LAMP.q),
      wall: { ...gap(FACE.s, FACE.q), yaw: gapYaw(Math.PI / 2), half: FACE.half, top: FACE.top },
    },
    { ...base('antlers', 'horns', 0.2), shape: 'standing', solid: 'hut', ...upAt(HUT.s, HUT.q - HUT.hq - 0.12), half: 0.75, y0: 2.08, y1: 3.0, gap: [0.55, 2.4] },
    { ...base('oldgate', 'iron', 0.3), shape: 'standing', solid: 'oldgate', ...upAt(OLD_GATE.s, OLD_GATE.q), half: OLD_GATE.half, y0: 0.1, y1: OLD_GATE.high, gap: [0.6, 3.2] },
    { ...base('mist', 'ghost', 0.1), shape: 'pool', solid: null, ...upAt(HOLLOW.s, HOLLOW.q), yaw: 0, hx: 0, hz: 0, r: HOLLOW.r, over: true },
    { ...base('ford', 'water', 0.1), shape: 'pool', solid: null, ...gap(FORD.s, (FORD.wide - FORD.left) / 2), y: FORD.level, yaw: gapYaw(), hx: (FORD.wide + FORD.left) / 2, hz: FORD.half, r: 0, over: false },
    // Whoever is standing nearest to her. It is never the same person for long.
    { ...base('somebody', 'twin', -1.1), shape: 'standing', solid: null, ...upAt(QUEUE.first, 0), half: 0.24, y0: 0.5, y1: 1.72, gap: [0.5, 1.9] },
    { ...base('moon', 'wings', 0.9), shape: 'sky', solid: null, az: MOON.az, el: MOON.el, size: MOON.size },
  ];
}

// ---------------------------------------------------------------- how far anybody can go

const DOWN_TO = 62;
const ROOMS: readonly Room[] = [
  { way: through([[-52, 3], [-40, 0.8], [-22, 0.2]]), r: 6.2 },
  { way: through([[-24, 0], [13, 0.4]]), r: 6.4 },
  { way: through([[-16.6, 8.2], [13, 7.6]]), r: 2.6 },
  { way: through([[HOLLOW.s, 3], [HOLLOW.s, HOLLOW.q]]), r: 4.2 },
  { way: through([[-34, -7], [-26, -7]]), r: 4.4 },
  { way: through([[13, 1], [30, 0.8]]), r: 5 },
  { way: through([[33, 0.4], [45, 0.2]]), r: 7.6 },
  { way: through([[37.6, -9.2], [39.4, -9.2]]), r: 4.4 },
  { way: through([[45, -2], [54.4, -11], [56.4, -22], [51.6, -34], [43, -45], [34, -52.4], [25.3, -56]]), r: 4.6 },
  // It is still there, in a way. Anybody can walk on it.
  { way: through([[54, -4], [66, -14], [66, -28]]), r: 8 },
  { way: ROAD.slice(27, DOWN_TO + 1), r: 3.4 },
  { way: [{ x: -47, z: -53.2 }, { x: -53.5, z: -55 }], r: 5.2 },
  // In at the gate, and as far as the walls.
  { way: [inTown(0, GATE.v + 2), inTown(0, GATE.v - 2)], r: 1.5 },
  { way: [inTown(-3.4, 0), inTown(3.4, 0)], r: 5.9 },
  { way: [inTown(-3.4, -9), inTown(3.4, -9)], r: 6.4 },
];
export const UPLAND: Place = placeOf(ROOMS);
