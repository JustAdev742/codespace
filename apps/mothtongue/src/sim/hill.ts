// Where she comes from: a village on top of a hill, an orchard behind it, a lane down the front of it, and a
// river across the bottom with a ferry on it. The evening sun is low over the far bank the whole time, and
// looks straight up the hill at everybody.

import { fbm3, noise3 } from './noise.ts';
import type { Solid } from './types.ts';
import { bend, clamp, forward, lerp, offWay, rightOf, smooth, yawTo, type Vec3 } from './vec.ts';

/** Towards the sun, on the flat. */
export const SUNSET = { x: -0.872, z: -0.49 } as const;
/** How high the top of the hill is, the ground beside the river, and the river. */
export const TOP = 9;
export const LOW = 0.95;
export const STREAM = 0;
/** The bottom of it, in the middle. */
export const DEEP = -1.9;

type P = { readonly x: number; readonly z: number };

/** From the foundry to the gate, through the middle of everybody. */
export const STREET: readonly P[] = bend([{ x: 25, z: -6 }, { x: 19.2, z: -3.7 }, { x: 13, z: -1.4 }, { x: 7, z: 0.6 }, { x: 0.5, z: 1.4 }, { x: -6, z: 2.2 }, { x: -12, z: 3.2 }, { x: -17, z: 4 }], 4);
/** And from the gate to the water. */
export const LANE: readonly P[] = bend([{ x: -17, z: 4 }, { x: -23, z: 5.4 }, { x: -30, z: 8.6 }, { x: -38, z: 12.2 }, { x: -46, z: 14 }, { x: -54, z: 13 }, { x: -62, z: 11.2 }], 5);
/** Up off the beach on the other side, and away. */
export const AWAY_WEST: readonly P[] = bend([{ x: -86, z: -1.6 }, { x: -92, z: -4.6 }, { x: -99, z: -9.4 }, { x: -108, z: -12.8 }, { x: -118, z: -18.4 }, { x: -130, z: -27 }], 4);

/** The gate, and which way it faces: out, and down the hill. */
export const GATE = { x: -17, z: 4, yaw: -Math.PI / 2 - 0.2, half: 1.3 } as const;
/** The bell, hanging in its frame with nothing in it. */
export const BELL = { x: -9.6, z: -1.4, yaw: 0.35, high: 2.05 } as const;

// ---------------------------------------------------------------- the lie of it

/** Nought on top of the hill, and one at the bottom of it. */
export function downhill(x: number, z: number): number {
  const a = Math.atan2(z, x - 3);
  const r = Math.hypot(x - 3, z * 1.06) * (1 + 0.05 * Math.sin(a * 3 + 1.2) + 0.03 * Math.sin(a * 5 - 0.6));
  return smooth((r - 20.5) / 43);
}

/** Middle of the river, which runs north. */
export const streamAt = (z: number): number => -74.5 + 2.6 * Math.sin(z * 0.045 + 0.5) + 1.1 * Math.sin(z * 0.11);
export const BANKS = 11;
/** How far east of the middle of it. */
export const offStream = (x: number, z: number): number => x - streamAt(z);

/** The one place on the far side where anybody could walk out of it. */
export const BEACH = { x: -84.6, z: 0.6 } as const;

export function hillY(x: number, z: number): number {
  const d = downhill(x, z);
  let y = lerp(TOP, LOW, d);
  // The orchard has a bank of its own, up behind the green, so that everybody can see how the apples are doing.
  y += 6.2 * Math.exp(-(((x + 1) / 21) ** 2) - ((z + 38) / 15.5) ** 2) * (1 - 0.7 * d);
  const lane = Math.min(offWay(STREET, x, z).d, offWay(LANE, x, z).d);
  const rough = fbm3(x * 0.07 + 5, 2, z * 0.07, 3);
  y += rough * (0.35 + 1.5 * d) * smooth((lane - 2.5) / 9) * smooth((x + 58) / 14);
  // Further off there are other hills, though none that anybody up here has been to.
  const out = Math.hypot(x + 40, z);
  if (out > 80) {
    const west = clamp((-x - 60) / out, 0, 1);
    const ridge = 0.5 + 0.5 * noise3(x * 0.011 + 3, 1, z * 0.011);
    y += smooth((out - 80) / 120) * (6 + 21 * ridge) * (1 - 0.86 * west);
  }
  // And the river has been going past the bottom of it for as long as there has been a bottom.
  const o = offStream(x, z);
  const bank = Math.abs(o) - BANKS;
  if (o < 0 && bank > 0) y = LOW * 0.75 + (y - LOW) + 0.05 * Math.min(bank, 24);
  // It shelves on the beach. Everywhere else it is as deep at the side as it is in the middle, or nearly.
  const shelf = o < 0 ? Math.exp(-(((z - BEACH.z) / 4.6) ** 2)) : 0;
  const steep = lerp(2.4, 7.6, shelf);
  const into = smooth((-bank + lerp(0.9, 1.2, shelf)) / steep);
  y = lerp(y, DEEP, into);
  return y;
}

// ---------------------------------------------------------------- what is standing on it

interface Building {
  id: string;
  x: number;
  z: number;
  yaw: number;
  /** Half as wide as it is, and half as deep. */
  hx: number;
  hz: number;
  high: number;
}
/** Everybody's houses, and which way each of them has got its back to the wind. */
export const HOUSES = {
  foundry: { x: 28.4, z: -10.2, yaw: -1.05, hx: 3.9, hz: 2.9, high: 5 },
  tholes: { x: 13.6, z: -9.4, yaw: 0.12, hx: 2.75, hz: 1.85, high: 4 },
  bakery: { x: 6.6, z: -8.7, yaw: -0.12, hx: 2.95, hz: 1.95, high: 4 },
  orrices: { x: -15.2, z: -7.8, yaw: 0.72, hx: 2.6, hz: 1.8, high: 4 },
  hens: { x: 13.4, z: 9.9, yaw: 3.0, hx: 2.7, hz: 1.8, high: 4 },
  swithins: { x: 1.6, z: 11.8, yaw: 3.22, hx: 2.85, hz: 1.85, high: 4 },
  empty: { x: -8.4, z: 12.6, yaw: 2.86, hx: 2.55, hz: 1.75, high: 4 },
} as const;
export type HouseId = keyof typeof HOUSES;

/** The wall across the end of the foundry yard, and what has got itself stuck in the gap in it. */
export const YARD_WALL = [{ x: 19.4, z: -8.7, half: 2.1 }, { x: 18.5, z: 0.0, half: 2.3 }] as const;
export const WALL_YAW = -Math.PI / 2 + 0.1;
export const WALL_HIGH = 0.98;
export const CART = { x: 19.0, z: -4.4, yaw: 0.16, hx: 0.82, hz: 1.7, high: 0.86 } as const;
/** Where the wheel has got to. */
export const WHEEL = { x: 16.2, z: -2.4 } as const;

export const COOP = { x: 8.9, z: 6.9, yaw: 2.86, hx: 0.95, hz: 0.72, eave: 1.18, high: 1.72 } as const;
/** Where the hen would rather be. */
export const PECKING = { x: 10.9, z: 2.6 } as const;
export const TABLE = { x: 0.8, z: -4.9, yaw: 0.05, hx: 1.55, hz: 0.42, high: 0.8 } as const;
/** What Batch stands on to say things. */
export const BARREL = { x: -3.1, z: -5.1, r: 0.37, high: 0.92 } as const;
export const BENCH = { x: -6.6, z: -4.6, yaw: 0.5, high: 0.44 } as const;
export const LADDER = { x: -0.6, z: -12.4, yaw: 0.4 } as const;
export const BASKET = { x: 1.5, z: -10.6 } as const;
/** Under the near leg of the frame, and not as far under it as it should be. */
export const WEDGE = { x: -8.0, z: -0.3 } as const;

/** Apple trees, in what were rows. The first one has a ladder up it. */
export const ORCHARD: readonly { x: number; z: number; size: number; yaw: number }[] = (() => {
  const out: { x: number; z: number; size: number; yaw: number }[] = [];
  for (let row = 0; row < 5; row++)
    for (let i = 0; i < 7; i++) {
      const k = row * 7 + i;
      const x = -17.4 + i * 5.1 + (row % 2) * 2.3 + noise3(k * 1.7, 3, 1) * 0.8;
      const z = -13.4 - row * 4.7 + noise3(k * 1.3, 9, 4) * 0.7;
      // Nobody planted one in the back of anybody's house.
      if (Object.values(HOUSES).some((h) => Math.hypot(h.x - x, h.z - z) < 4.9)) continue;
      out.push({ x, z, size: 0.92 + 0.22 * noise3(k * 2.1, 5, 7), yaw: k * 2.4 });
    }
  return out;
})();

/** Which way they haul it, and where along that it is when it starts. */
export const FERRY = { from: { x: -66.4, z: 11.0 }, to: { x: -83, z: 9.4 }, hx: 1.25, hz: 2.2, deck: 0.42 } as const;
export const FERRY_YAW = yawTo(FERRY.from, FERRY.to);
export const ferryAt = (f: number): { x: number; z: number } => ({ x: lerp(FERRY.from.x, FERRY.to.x, f), z: lerp(FERRY.from.z, FERRY.to.z, f) });
/** The end of the lane, on legs. */
export const JETTY = { x: -62.2, z: 11.35, yaw: FERRY_YAW, hx: 1.0, hz: 2.5, deck: 0.5 } as const;
export const JETTY_WEST = { x: -86.4, z: 9.1, yaw: FERRY_YAW, hx: 1.0, hz: 1.7, deck: 0.5 } as const;
/** What she was sitting on when somebody came down off the hill; and where she gets back to, afterwards. */
export const BOLLARD = { x: -62.6, z: 13.0 } as const;
export const HAULED_OUT = { x: -64.2, z: 11.2 } as const;

const boxed = (id: string, b: Omit<Building, 'id'>, more: Partial<Solid> = {}): Solid => {
  const y = hillY(b.x, b.z);
  return { id, x: b.x, z: b.z, yaw: b.yaw, hx: b.hx, hz: b.hz, r: 0, y0: y - 2, y1: y + b.high, stand: false, blocks: true, breaks: false, low: false, ...more };
};
const round = (id: string, x: number, z: number, r: number, high: number, more: Partial<Solid> = {}): Solid => {
  const y = hillY(x, z);
  return { id, x, z, yaw: 0, hx: 0, hz: 0, r, y0: y - 2, y1: y + high, stand: false, blocks: false, breaks: false, low: false, ...more };
};

export function solidsOfHill(): Solid[] {
  const out: Solid[] = [];
  for (const [id, h] of Object.entries(HOUSES)) out.push(boxed(id, h));
  YARD_WALL.forEach((w, i) => out.push(boxed(`yardwall${i}`, { x: w.x, z: w.z, yaw: WALL_YAW, hx: w.half, hz: 0.26, high: WALL_HIGH }, { stand: true, blocks: false })));
  out.push(boxed('cart', CART, { stand: true, blocks: false }));
  out.push(boxed('coop', { ...COOP, high: COOP.eave }, { stand: true, blocks: false }));
  out.push(boxed('table', TABLE, { blocks: false }));
  out.push(round('barrel', BARREL.x, BARREL.z, BARREL.r, BARREL.high, { stand: true }));
  out.push(boxed('bench', { ...BENCH, hx: 0.75, hz: 0.2, high: BENCH.high }, { stand: true, blocks: false }));
  // Four legs, and nothing between them but where the bell is going to swing.
  const [f, r] = [forward(BELL.yaw), rightOf(BELL.yaw)];
  for (const [a, b] of [[-1.35, -0.72], [1.35, -0.72], [-1.35, 0.72], [1.35, 0.72]] as const) out.push(round(`leg${a}${b}`, BELL.x + r.x * a + f.x * b, BELL.z + r.z * a + f.z * b, 0.13, 2.4));
  ORCHARD.forEach((t, i) => out.push(round(`apple${i}`, t.x, t.z, 0.2 * t.size, 2)));
  const g = rightOf(GATE.yaw);
  for (const m of [-1, 1]) out.push(round(`gatepost${m}`, GATE.x + g.x * GATE.half * m, GATE.z + g.z * GATE.half * m, 0.2, 2.9));
  out.push(round('bollard', BOLLARD.x, BOLLARD.z, 0.2, 0.55));
  return out;
}
/** Shut, until somebody has got a reason to open it. */
export const gateLeaf = (): Solid => boxed('gate', { x: GATE.x, z: GATE.z, yaw: GATE.yaw, hx: GATE.half, hz: 0.09, high: 1.25 }, { blocks: false });

/** Boards, wherever there are boards. */
export function boardsAt(x: number, z: number): number {
  let y = -99;
  for (const j of [JETTY, JETTY_WEST]) {
    const [f, r] = [forward(j.yaw), rightOf(j.yaw)];
    const [dx, dz] = [x - j.x, z - j.z];
    if (Math.abs(dx * r.x + dz * r.z) < j.hx && Math.abs(dx * f.x + dz * f.z) < j.hz) y = j.deck;
  }
  return y;
}

/** What feet find. In the river it is as far down as she can go with her chin out of it. */
export const AFLOAT = STREAM - 1.22;
export const footing = (x: number, z: number): number => Math.max(hillY(x, z), boardsAt(x, z), AFLOAT);
/** How deep it is here: nought on the bank. */
export const depthAt = (x: number, z: number): number => (boardsAt(x, z) > -9 ? 0 : clamp(STREAM - hillY(x, z), 0, -AFLOAT));

// ---------------------------------------------------------------- how far anybody can go

/** As far as anybody has any reason to be, and how much there is to spare: round the green, down the lane, in the river, up the beach. */
interface Room {
  way: readonly P[];
  r: number;
}
const VILLAGE: Room = { way: [{ x: 9, z: -1 }, { x: -7, z: 0.4 }], r: 12.6 };
const YARD: Room = { way: [{ x: 24.4, z: -5.8 }, { x: 25, z: -5.8 }], r: 5.4 };
const GAP: Room = { way: [{ x: 22, z: -4.6 }, { x: 14, z: -2 }], r: 2.6 };
const ROWS: Room = { way: [{ x: -11, z: -17 }, { x: 4, z: -17 }], r: 6 };
const OUT_AT_THE_GATE: Room = { way: LANE, r: 3.4 };
const BLANK: Room = { way: [{ x: 9, z: -1 }, { x: -30, z: 8 }, { x: -44, z: 10 }], r: 17 };
const BANKSIDE: Room = { way: [{ x: -60.5, z: 8 }, { x: -60.5, z: 15 }], r: 3.2 };
const WATERS: Room = { way: [{ x: -74.4, z: -6 }, { x: -73.6, z: 15 }], r: 11.6 };
const SHORE: Room = { way: [{ x: -83.6, z: 0.6 }, { x: -87.4, z: -1.0 }], r: 4.4 };
const WESTWARD: Room = { way: AWAY_WEST, r: 3.6 };

/** Before she leaves, afterwards, and once she has got wet. */
export type Bounds = 'evening' | 'blank' | 'river';
const ROOMS: Record<Bounds, readonly Room[]> = {
  evening: [VILLAGE, YARD, GAP, ROWS, { way: [{ x: -14, z: 3.4 }, { x: -18.4, z: 4.3 }], r: 3 }],
  blank: [BLANK, OUT_AT_THE_GATE, BANKSIDE, { way: [{ x: -58, z: 12 }, { x: -68, z: 11 }], r: 1.3 }],
  river: [WATERS, SHORE, WESTWARD],
};
const onWay = (way: readonly P[], x: number, z: number): { d: number; x: number; z: number } => {
  let best = { d: Infinity, x, z };
  for (let k = 0; k < way.length - 1; k++) {
    const [a, b] = [way[k] as P, way[k + 1] as P];
    const [lx, lz] = [b.x - a.x, b.z - a.z];
    const t = clamp(((x - a.x) * lx + (z - a.z) * lz) / (lx * lx + lz * lz || 1), 0, 1);
    const [px, pz] = [a.x + lx * t, a.z + lz * t];
    const d = Math.hypot(x - px, z - pz);
    if (d < best.d) best = { d, x: px, z: pz };
  }
  return best;
};
export function roomAt(x: number, z: number, where: Bounds): number {
  return Math.max(...ROOMS[where].map((r) => r.r - onWay(r.way, x, z).d));
}
/** Keeps somebody in. Returns whether they had to be. */
export function keepOnHill(pos: Vec3, radius: number, where: Bounds): boolean {
  let most = -Infinity;
  let to = { x: pos.x, z: pos.z, d: 0, r: 0 };
  for (const r of ROOMS[where]) {
    const o = onWay(r.way, pos.x, pos.z);
    if (r.r - o.d <= most) continue;
    most = r.r - o.d;
    to = { ...o, r: r.r };
  }
  if (most >= radius || to.d < 1e-6) return false;
  const k = (to.r - radius) / to.d;
  pos.x = to.x + (pos.x - to.x) * k;
  pos.z = to.z + (pos.z - to.z) * k;
  return true;
}
