/**
 * Test range layout: the boxes of the development level (see testRange.ts), with no rendering,
 * so automated tests can build the same colliders in a bare physics world.
 */
import type { Surface } from '../core/contracts';
import { interactionGroups, Layer, RAPIER, type PhysicsWorld } from '../physics/physics';

/** Pool footprint (x0, z0, x1, z1), floor and water heights. */
export const RANGE_POOL = { x0: 20, z0: -44, x1: 40, z1: -24, floor: -3.5, water: -0.25 } as const;

/** Where each fixture is, for tests and debug teleports (feet positions on the ground). */
export const RANGE_FIXTURES = {
  /** Stairs: 10 steps of 0.18 × 0.3 m from z −8, then a landing at 1.8 m to z −15. */
  stairs: { x: -10.5, zStart: -8, rise: 0.18, run: 0.3, steps: 10, landingZ: -15 },
  /** Ramps rising north from z −8: 20° (climbable) and 55° (too steep). */
  ramp20: { x: -2, zStart: -8, deg: 20, height: 2 },
  ramp55: { x: 4, zStart: -8, deg: 55, height: 3 },
  /** Kerb: a 0.15 m pavement from x 12 to 28, z −7 to −1. */
  kerb: { x0: 12, x1: 28, z0: -7, z1: -1, height: 0.15 },
  /** A 3 m wall along x −26..−14 at z −22 (faces −21.7 and −22.3). */
  wall: { x0: -26, x1: -14, z: -22, half: 0.3, height: 3 },
  /** A 4 m block, x −5..1, z −29..−23. */
  block: { x0: -5, x1: 1, z0: -29, z1: -23, height: 4 },
  /** Car park: a row of cars facing south (open ground to drive on), 4.2 m apart. */
  carPark: { z: 14, spacing: 4.2, heading: Math.PI },
  /**
   * Firing range west of the spawn: stand on the line (x −34, z −14..12) and shoot west. Target
   * rows 12, 25 and 50 m out, a backstop behind them, and cover on the line: two low barriers
   * (z −9 and 3) and a pillar (z 9).
   */
  firing: { lineX: -34, z0: -14, z1: 12, rows: [12, 25, 50], backstopX: -92, coverX: -36.5 },
} as const;

/** Half the ground's size: room to drive (the fog hides the edge). */
const HALF = 400;

export interface RangeBox {
  /** Centre and half extents (m); optional rotation about x (ramps). */
  c: [number, number, number];
  h: [number, number, number];
  rotX?: number;
  color?: number;
  surface?: Surface;
}

export function rangeBoxes(): RangeBox[] {
  const P = RANGE_POOL;
  const out: RangeBox[] = [];
  // Ground in four slabs around the pool.
  const slab = (x0: number, z0: number, x1: number, z1: number) =>
    out.push({ c: [(x0 + x1) / 2, -0.5, (z0 + z1) / 2], h: [(x1 - x0) / 2, 0.5, (z1 - z0) / 2], color: 0x8f8a82 });
  slab(-HALF, -HALF, P.x0, HALF);
  slab(P.x1, -HALF, HALF, HALF);
  slab(P.x0, -HALF, P.x1, P.z0);
  slab(P.x0, P.z1, P.x1, HALF);
  // Pool floor, and a ramp out of the water at the south end.
  out.push({ c: [(P.x0 + P.x1) / 2, P.floor - 0.5, (P.z0 + P.z1) / 2], h: [(P.x1 - P.x0) / 2, 0.5, (P.z1 - P.z0) / 2], color: 0x4f7f8c, surface: 'tile' });
  {
    const len = 9, rise = -P.floor, ang = Math.atan2(rise, len), l = Math.hypot(len, rise) / 2;
    const cz = P.z1 - len / 2, cy = P.floor / 2;
    out.push({ c: [(P.x0 + P.x1) / 2, cy - 0.25 * Math.cos(ang), cz + 0.25 * Math.sin(ang)], h: [(P.x1 - P.x0) / 2, 0.25, l], rotX: -ang, color: 0x5d8c97, surface: 'tile' });
  }
  // Stairs up to a landing that starts where the last step ends.
  const S = RANGE_FIXTURES.stairs;
  for (let i = 0; i < S.steps; i++) {
    const top = S.rise * (i + 1);
    out.push({ c: [S.x, top / 2, S.zStart - S.run * i - S.run / 2], h: [1.5, top / 2, S.run / 2], color: 0xa39d93 });
  }
  {
    const top = S.rise * S.steps, z0 = S.zStart - S.run * S.steps;
    out.push({ c: [S.x, top / 2, (z0 + S.landingZ) / 2], h: [1.5, top / 2, (z0 - S.landingZ) / 2], color: 0xa39d93 });
  }
  // Walkable ramp (20°) and a ramp too steep to climb (55°).
  for (const r of [RANGE_FIXTURES.ramp20, RANGE_FIXTURES.ramp55]) {
    const a = (r.deg * Math.PI) / 180, len = r.height / Math.tan(a), l = Math.hypot(len, r.height) / 2;
    out.push({ c: [r.x, r.height / 2 - 0.25 * Math.cos(a), r.zStart - len / 2 - 0.25 * Math.sin(a)], h: [1.75, 0.25, l], rotX: a, color: r.deg > 45 ? 0x8d7b70 : 0x9c8f7d });
  }
  // Kerb and pavement.
  const K = RANGE_FIXTURES.kerb;
  out.push({ c: [(K.x0 + K.x1) / 2, K.height / 2, (K.z0 + K.z1) / 2], h: [(K.x1 - K.x0) / 2, K.height / 2, (K.z1 - K.z0) / 2], color: 0xb3ada4 });
  // Crates of 0.5, 1 and 2 m.
  out.push({ c: [12, 0.25, -14], h: [0.5, 0.25, 0.5], color: 0x9b6b43, surface: 'wood' });
  out.push({ c: [14.5, 0.5, -14], h: [0.5, 0.5, 0.5], color: 0x9b6b43, surface: 'wood' });
  out.push({ c: [17.5, 1, -14], h: [1, 1, 1], color: 0x8a5d39, surface: 'wood' });
  // Tall wall (camera collision), a 4 m block and a 2 m crate: obstacles taller than a jump.
  const W = RANGE_FIXTURES.wall, B = RANGE_FIXTURES.block;
  out.push({ c: [(W.x0 + W.x1) / 2, W.height / 2, W.z], h: [(W.x1 - W.x0) / 2, W.height / 2, W.half], color: 0xb8b0a5 });
  out.push({ c: [(B.x0 + B.x1) / 2, B.height / 2, (B.z0 + B.z1) / 2], h: [(B.x1 - B.x0) / 2, B.height / 2, (B.z1 - B.z0) / 2], color: 0x7d7a74 });
  out.push({ c: [-6.5, 1, -26], h: [1.5, 1, 1.5], color: 0x8a5d39, surface: 'wood' });
  // Firing range: earth backstop, two low barriers and a pillar on the line.
  const F = RANGE_FIXTURES.firing;
  out.push({ c: [F.backstopX - 1, 2.5, (F.z0 + F.z1) / 2], h: [1, 2.5, (F.z1 - F.z0) / 2 + 4], color: 0x6f5f4c, surface: 'dirt' });
  out.push({ c: [F.coverX, 0.525, -9], h: [0.25, 0.525, 1.2], color: 0xb0aaa0 });
  out.push({ c: [F.coverX, 0.525, 3], h: [0.25, 0.525, 1.2], color: 0xb0aaa0 });
  out.push({ c: [F.coverX, 1.2, 9], h: [0.3, 1.2, 0.5], color: 0xa39d93 });
  return out;
}

/** Rotation quaternion of a box (about x). */
export function boxRotation(b: RangeBox): { x: number; y: number; z: number; w: number } {
  const a = (b.rotX ?? 0) / 2;
  return { x: Math.sin(a), y: 0, z: 0, w: Math.cos(a) };
}

/** Create the range's static colliders in a physics world. */
export function addRangeColliders(physics: PhysicsWorld, boxes: readonly RangeBox[] = rangeBoxes()): void {
  const groups = interactionGroups(Layer.Static);
  for (const b of boxes) {
    const desc = RAPIER.ColliderDesc.cuboid(b.h[0], b.h[1], b.h[2])
      .setTranslation(b.c[0], b.c[1], b.c[2])
      .setRotation(boxRotation(b))
      .setCollisionGroups(groups);
    physics.world.createCollider(desc);
  }
}

export function inPool(x: number, z: number): boolean {
  const P = RANGE_POOL;
  return x > P.x0 && x < P.x1 && z > P.z0 && z < P.z1;
}
