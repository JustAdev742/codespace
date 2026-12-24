import { clamp01, lerp, smoothstep } from '../core/math.ts';
import { makeNoise2 } from '../core/rng.ts';
import { LevelBuilder, buildTerrain } from './builder.ts';
import type { Level, Surface } from './types.ts';

/** The Proof Yard: a practice islet with a range, a movement course, a two-floor house and a tall spindle. */

export const GROUND = 2;

export const YARD = {
  firingLine: -4,
  bell: { x: 3.4, z: -2.9 },
  stock: { x: -3.4, z: -2.9 },
  sparStand: { x: -19, z: 9 },
  sparPost: { x: -31, z: 5 },
  courseStart: { x: 24, z: 21 },
  spindle: { x: 0, z: 45, radius: 2.25, steps: 38, rise: 0.38, turn: (16.5 * Math.PI) / 180 },
  /** Course gates in order: x, height above the yard floor, z, heading. */
  gates: [
    { x: 24, h: 0, z: 18.5, yaw: 0 },
    { x: 24, h: 1.6, z: 0.2, yaw: 0 },
    { x: 24, h: 0, z: -16.6, yaw: -Math.PI / 2 },
    { x: 34.4, h: 3.8, z: -17, yaw: -Math.PI / 2 },
    { x: 47.2, h: 7, z: 5, yaw: Math.PI },
    { x: 38, h: 0, z: 27, yaw: Math.PI * 0.86 },
  ],
  /** The folding floor: whole squares of the folding grid, a tower on one leg, and a ring worth climbing to. */
  floor: { x0: -44, z0: -36, x1: -20, z1: -12 },
  ring: { x: -30, h: 14, z: -18 },
  climbStand: { x: -18.6, z: -14.4 },
  clearStand: { x: -18.6, z: -18.4 },
  /** Dry grass to set alight, a bare strip across it, and a card shed on the far side. */
  field: { x0: 20, z0: -58, x1: 44, z1: -32 },
  strip: { z0: -46, z1: -42 },
  matchStand: { x: 32, z: -28.4 },
  vaneStand: { x: 26.4, z: -28.4 },
  /** A jetty on card legs, and the bell that calls the tide in. */
  dock: { x0: -56, x1: -72, z0: -28, z1: -20 },
  tideStand: { x: -53.6, z: -17.6 },
  /** Ring targets: x, height, distance down the range. */
  discs: [
    [-7.5, 1.4, 11], [6.8, 2.1, 14], [0.4, 1.2, 19], [-10.5, 2.8, 24], [10.6, 1.3, 27],
    [-3.2, 3.2, 32], [5.4, 2.2, 36], [-8.4, 1.5, 41], [12, 3.4, 45], [1.6, 1.3, 50],
    [-12, 2.6, 54], [7.6, 1.8, 60], [-4.6, 3.6, 66], [3.2, 2.4, 73],
  ] as ReadonlyArray<readonly [number, number, number]>,
} as const;

const noise = makeNoise2(7411);
const fine = makeNoise2(99173);

const rect = (x: number, z: number, x0: number, z0: number, x1: number, z1: number, soft: number): number => {
  const dx = Math.max(x0 - x, 0, x - x1), dz = Math.max(z0 - z, 0, z - z1);
  return 1 - smoothstep(0, soft, Math.hypot(dx, dz));
};
const bump = (x: number, z: number, cx: number, cz: number, r: number): number => {
  const d = ((x - cx) ** 2 + (z - cz) ** 2) / (r * r);
  return Math.exp(-d * 1.6);
};

/** 1 on trodden, levelled paper and 0 in the grass. */
function levelled(x: number, z: number): number {
  return Math.max(
    1 - smoothstep(15, 21, Math.hypot(x, z - 8)),
    rect(x, z, -15, -92, 15, 0, 6),
    rect(x, z, 20, -24, 50, 30, 6),
    rect(x, z, -50, -8, -18, 22, 6),
    rect(x, z, -46, -38, -16, -8, 5),
    1 - smoothstep(5, 10, Math.hypot(x - YARD.spindle.x, z - YARD.spindle.z)),
    rect(x, z, -3, 8, 3, 45, 3),
    rect(x, z, -58, -27, -46, -19, 4),
    rect(x, z, 24, -30, 40, -24, 3),
  );
}

/** Level ground that is still meadow. */
const meadow = (x: number, z: number): number => rect(x, z, YARD.field.x0, YARD.field.z0, YARD.field.x1, YARD.field.z1, 7);

/** 0 inland, 1 at the waterline, more beyond it. */
function shore(x: number, z: number): number {
  const wobble = noise(x / 19 + 40, z / 19) * 0.055 + noise(x / 7, z / 7 + 9) * 0.022;
  return Math.hypot(x / 67, (z + 19) / 86) + wobble;
}

export function yardHeight(x: number, z: number): number {
  let h = GROUND + noise(x / 15, z / 15) * 0.75 + noise(x / 6 + 70, z / 6) * 0.3;
  h += bump(x, z, -39, -58, 21) * 9;
  h += bump(x, z, 43, -62, 23) * 11;
  h += bump(x, z, 0, -103, 17) * 7.5;
  h += bump(x, z, -36, 42, 14) * 4;
  h += bump(x, z, 30, 47, 11) * 2.6;
  const flat = Math.max(levelled(x, z), meadow(x, z));
  h = lerp(h, GROUND, flat);
  const s = shore(x, z);
  h = lerp(h, -3.2, smoothstep(0.84, 1.03, s));
  // A tidal flat under the jetty: dry at low water, under ink at high.
  const tidal = rect(x, z, -67, -30, -54, -18, 5);
  if (tidal > 0) h = lerp(h, lerp(-1.5, lerp(0.3, GROUND, smoothstep(-59.5, -54, x)), smoothstep(-70, -65, x)), tidal);
  return h + fine(x / 2.1, z / 2.1) * lerp(0.06, 0.008, levelled(x, z));
}

export function yardSurface(x: number, z: number): Surface {
  if (yardHeight(x, z) < 0.55) return 'paper';
  return levelled(x, z) + noise(x / 3, z / 3) * 0.22 > 0.62 ? 'paper' : 'grass';
}

/** Grass gone to straw: the burn field, less the strip mown across it, and a few patches elsewhere. */
export function yardDry(x: number, z: number): boolean {
  if (yardSurface(x, z) !== 'grass' || yardHeight(x, z) < 0.9) return false;
  const f = YARD.field, s = YARD.strip;
  if (x > f.x0 && x < f.x1 && z > f.z0 && z < f.z1) return z < s.z0 || z > s.z1;
  if (meadow(x, z) > 0.05) return false;
  return noise(x / 12 + 210, z / 12 - 60) > 0.34;
}

const BOUNDS = { x0: -84, z0: -122, x1: 84, z1: 82 };

export function buildYard(): Level {
  const b = new LevelBuilder();
  const y = GROUND - 0.06;

  // ---- Range
  for (const x of [-9, 0, 9]) b.box('counter', x, y, YARD.firingLine, 5.4, 1.06, 0.8, { tint: x === 0 ? 1 : 0 });
  b.box('panel', 0, y, -95, 34, 7.5, 0.6, { tint: 1 });
  b.box('panel', -17.6, y, -93, 0.6, 5.2, 9, { tint: 2 });
  b.box('panel', 17.6, y, -93, 0.6, 5.2, 9, { tint: 2 });
  for (const [x, z, s, r] of [
    [-13.8, -17, 1.5, 0.3], [-14.4, -18.9, 1.1, 0.9], [13.5, -21, 1.6, -0.2], [14.6, -34, 1.2, 0.5],
    [-14.2, -47, 1.7, 0.15], [13.9, -57, 1.5, 0.7], [-13.3, -70, 1.3, 0.4], [14.2, -78, 1.8, -0.35],
  ] as const) b.box('crate', x, y, z, s, s, s, { ry: r, tint: Math.round(s * 10) % 3 });
  // Something to shoot round at mid range.
  b.box('card', -7.4, y, -36, 3.2, 1.5, 0.5, { ry: 0.12 });
  b.box('card', 6.6, y, -48, 3, 1.9, 0.5, { ry: -0.16, tint: 1 });

  // Stands for the drill bell and the paper stock.
  b.box('counter', YARD.bell.x, y, YARD.bell.z, 0.8, 0.98, 0.62, { tint: 2 });
  b.box('counter', YARD.stock.x, y, YARD.stock.z, 1.3, 0.9, 0.8, { tint: 2 });

  // ---- Folding floor
  b.box('counter', YARD.climbStand.x, y, YARD.climbStand.z, 0.8, 0.98, 0.62, { ry: Math.PI / 2, tint: 2 });
  b.box('counter', YARD.clearStand.x, y, YARD.clearStand.z, 0.8, 0.98, 0.62, { ry: Math.PI / 2, tint: 0 });
  b.cylinder('post', YARD.ring.x, y, YARD.ring.z - 3.2, 0.2, YARD.ring.h + 3.4, { tint: 1 });

  // ---- Burn field and jetty
  b.box('counter', YARD.matchStand.x, y, YARD.matchStand.z, 0.8, 0.98, 0.62, { tint: 0 });
  b.box('counter', YARD.vaneStand.x, y, YARD.vaneStand.z, 0.8, 0.98, 0.62, { tint: 1 });
  b.box('counter', YARD.tideStand.x, y, YARD.tideStand.z, 0.8, 0.98, 0.62, { ry: Math.PI / 2, tint: 2 });

  // ---- Movement course, running north then back south
  b.wedge('ruler', 24, y, 13.5, 3.8, 1.66, 5);
  b.box('stack', 24, y, 8.6, 3.8, 1.66, 4.8, { tint: 1 });
  b.box('stack', 24, y, 0.2, 3.8, 1.66, 5, { tint: 0 });
  b.wedge('ruler', 24, y, -4.9, 3.8, 1.66, 5.2, { ry: Math.PI });
  // Slide gap: 1.36 m of clearance under a folded beam.
  b.box('panel', 24, y + 1.42, -11.6, 5, 2.2, 3, { tint: 2 });
  b.box('card', 21.1, y, -11.6, 0.8, 3.62, 3);
  b.box('card', 26.9, y, -11.6, 0.8, 3.62, 3);
  b.box('panel', 18.6, y, -11.6, 4.2, 3, 0.4, { tint: 1 });
  b.box('panel', 28.6, y, -9.6, 2.6, 3, 0.4, { tint: 1 });
  // Two climbs.
  b.box('stack', 30.8, y, -17, 3.6, 2.06, 8.4, { tint: 2 });
  b.box('stack', 34.4, y, -17, 3.6, 3.86, 8.4, { tint: 0 });
  // Stepping stacks.
  b.box('stack', 39.2, y, -14.2, 2.5, 3.86, 2.5, { ry: 0.2, tint: 1 });
  b.box('stack', 43, y, -10.4, 2.4, 4.7, 2.4, { ry: -0.15, tint: 2 });
  b.box('stack', 41.2, y, -5.4, 2.4, 5.5, 2.4, { ry: 0.35, tint: 0 });
  b.box('stack', 44.9, y, -1.4, 2.4, 6.3, 2.4, { ry: 0.1, tint: 1 });
  b.box('stack', 47.2, y, 4.6, 4.4, 7.06, 4.4, { tint: 2 });
  // A long way up for anyone who fell.
  b.wedge('ruler', 34.4, y, -7.4, 2.6, 3.86, 11, {});

  // ---- Envelope House: two floors, for close quarters and camera checks
  const hx = -42, hz = 9, w = 13, d = 11, t = 0.28, h1 = 3.15;
  const x0 = hx - w / 2, x1 = hx + w / 2, z0 = hz - d / 2, z1 = hz + d / 2;
  const door = (from: number): { from: number; to: number; bottom: number; top: number } => ({ from, to: from + 1.7, bottom: 0, top: 2.5 });
  const window = (from: number, width = 1.9) => ({ from, to: from + width, bottom: 1.05, top: 2.3 });
  b.wall('envelope', x1, z0, x1, z1, y, h1, t, [door(4.6), window(1.2), window(7.9)], { tint: 0 });
  b.wall('envelope', x0, z0, x0, z1, y, h1, t, [window(2), window(7)], { tint: 0 });
  b.wall('envelope', x0, z0, x1, z0, y, h1, t, [window(1.6), door(8.6)], { tint: 1 });
  b.wall('envelope', x0, z1, x1, z1, y, h1, t, [door(2.2), window(7.6, 2.6)], { tint: 1 });
  b.wall('card', hx - 1.2, z0, hx - 1.2, z1, y, h1, t, [door(6.6)], { tint: 1 });
  // Upper floor with a stairwell along the west wall.
  const fy = y + h1;
  b.box('panel', hx + 1.1, fy, hz, w - 2.2, 0.24, d, { tint: 2 });
  b.box('panel', x0 + 1.1, fy, z0 + 1.7, 2.2, 0.24, 3.4, { tint: 2 });
  b.box('panel', x0 + 1.1, fy, z1 - 0.7, 2.2, 0.24, 1.4, { tint: 2 });
  b.wedge('ruler', x0 + 1.15, y, hz + 1.0, 1.8, h1 + 0.24, 6.2, {});
  const uy = fy + 0.24;
  b.wall('envelope', x1, z0, x1, z1, uy, 1.15, t, [{ from: 4.2, to: 6.6, bottom: 0, top: 1.15 }], { tint: 0 });
  b.wall('envelope', x0, z0, x0, z1, uy, 2.9, t, [window(3.4, 3.4)], { tint: 0 });
  b.wall('envelope', x0, z0, x1, z0, uy, 2.9, t, [window(2.2), window(7.8, 2.6)], { tint: 1 });
  b.wall('envelope', x0, z1, x1, z1, uy, 1.15, t, [], { tint: 1 });
  b.box('roof', hx - 2.6, uy + 2.9, hz - 2.6, 8.4, 0.22, 6.4, { tint: 0 });
  b.cylinder('post', hx + 1.4, uy, hz + 0.4, 0.24, 2.9);
  b.box('crate', hx + 4.6, uy, hz - 3.6, 1.1, 1.1, 1.1, { ry: 0.3, tint: 1 });
  b.box('counter', hx + 3.2, y, hz - 0.4, 2.2, 1, 0.8, { tint: 1 });

  // Courtyard cover in all three paper stocks.
  b.box('foil', -25.6, y, 1.6, 3.2, 1.5, 0.3, { ry: 0.25 });
  b.box('card', -24.4, y, 13.4, 3.4, 1.5, 0.4, { ry: -0.35 });
  b.box('vellum', -29.4, y, 11.6, 3.2, 2.3, 0.14, { ry: 1.35 });
  b.box('crate', -30, y, -3.2, 1.7, 1.7, 1.7, { ry: 0.4 });
  b.box('crate', -31.8, y, -2.8, 1.2, 1.2, 1.2, { ry: 0.1, tint: 1 });
  b.box('crate', -30.4, y + 1.7, -3.1, 1.0, 1.0, 1.0, { ry: 0.9, tint: 2 });
  b.box('stack', -26.4, y, 18.8, 2.6, 1.0, 2, { ry: 0.5, tint: 1 });
  b.box('counter', YARD.sparStand.x, y, YARD.sparStand.z, 0.8, 0.98, 0.62, { ry: Math.PI / 2, tint: 2 });

  // ---- The Spindle: receipts on a spike, climbed on foot, left by plane
  const s = YARD.spindle;
  b.cylinder('base', s.x, y, s.z, 5.4, 0.3);
  b.cylinder('post', s.x, y, s.z, 0.4, s.steps * s.rise + 5.4, { tint: 1 });
  for (let i = 0; i < s.steps; i++) {
    const a = Math.PI + i * s.turn;
    b.box('stack', s.x + Math.sin(a) * s.radius, y + 0.3 + i * s.rise, s.z + Math.cos(a) * s.radius, 1.75, s.rise + 0.02, 3.3,
      { ry: a, tint: i % 3 });
  }
  b.box('stack', s.x, y + 0.3 + s.steps * s.rise - 0.02, s.z - 1.9, 5.2, 0.42, 5.4, { tint: 1 });

  // ---- Plaza dressing you can stand on
  b.box('stack', -10.6, y, 14.4, 2.6, 0.62, 1.9, { ry: 0.6, tint: 2 });
  b.box('stack', -10.4, y + 0.62, 14.3, 2.1, 0.5, 1.6, { ry: 0.3, tint: 0 });
  b.box('crate', 11.4, y, 13.6, 1.5, 1.5, 1.5, { ry: 0.5 });
  b.box('crate', 12.6, y, 12.2, 1.1, 1.1, 1.1, { ry: 1.1, tint: 2 });
  b.box('crate', 11.6, y + 1.5, 13.5, 0.9, 0.9, 0.9, { ry: 0.2, tint: 1 });

  const terrain = buildTerrain(yardHeight, BOUNDS, 2.4, (i, j) => [
    noise(i * 1.7, j * 1.3) * 0.3, noise(i * 1.1 + 31, j * 1.9) * 0.3,
  ]);

  return {
    name: 'Practice yard',
    inkLevel: 0,
    foldBase: GROUND,
    terrain,
    pieces: b.pieces,
    spawn: { x: 3.3, y: GROUND + 0.1, z: 1.2, yaw: 0 },
    surfaceAt: yardSurface,
    heightAt: yardHeight,
    dryAt: yardDry,
    bounds: BOUNDS,
  };
}

/** How trodden the ground is, for colouring it. */
export const yardWear = (x: number, z: number): number => clamp01(levelled(x, z));
