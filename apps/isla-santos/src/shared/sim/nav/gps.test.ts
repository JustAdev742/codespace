/**
 * The GPS line on the real island (seed 1): from the spawn on Saltillo Ave to the first job's
 * two stops, a destination behind the player, and places the roads do not reach.
 */
import { beforeAll, describe, expect, it } from 'vitest';
import { islaSantosGeo, islaSantosSpec } from '../../world/mapData';
import { generateWorld, type WorldData } from '../../world/gen/world';
import { GpsPlanner, nearestOnLine, type GpsLine } from './gps';
import { LaneGraph } from './laneGraph';

let world: WorldData;
let gps: GpsPlanner;

beforeAll(() => {
  world = generateWorld(islaSantosSpec(), islaSantosGeo(), 1);
  gps = new GpsPlanner(new LaneGraph(world.roads));
}, 120_000);

const SPAWN = { x: 156.2, z: -252.3, heading: Math.PI / 2 };
const BANK_BAY = { x: -180, z: 313 };
const LAUNDROMAT = { x: 1327.6, z: 1493.8 };

/**
 * How far the line strays outside the road corridors (carriageway and sidewalks), m. Turns
 * cut the corners of a junction, so a point there may lie a few metres beyond the corridor of
 * the street nearest to it.
 */
function offRoads(line: GpsLine): number {
  let worst = 0;
  for (let i = 1; i < line.x.length - 1; i++) {
    const p = world.nearestRoadPoint(line.x[i]!, line.z[i]!, 60);
    expect(p, `point ${i} (${line.x[i]!.toFixed(0)}, ${line.z[i]!.toFixed(0)}) is near a road`).not.toBeNull();
    const e = world.roads.edges[p!.edge]!;
    worst = Math.max(worst, p!.dist - e.corridorHalf);
  }
  return worst;
}

function check(line: GpsLine | null, from: { x: number; z: number }, to: { x: number; z: number }): GpsLine {
  expect(line).not.toBeNull();
  const l = line!;
  expect(l.x.length).toBe(l.z.length);
  expect(l.x[0]).toBeCloseTo(from.x, 5);
  expect(l.z[0]).toBeCloseTo(from.z, 5);
  expect(l.x[l.x.length - 1]).toBeCloseTo(to.x, 5);
  expect(l.z[l.z.length - 1]).toBeCloseTo(to.z, 5);
  let length = 0;
  for (let i = 1; i < l.x.length; i++) {
    const d = Math.hypot(l.x[i]! - l.x[i - 1]!, l.z[i]! - l.z[i - 1]!);
    expect(d).toBeGreaterThan(0);
    // A jump would draw a line across the blocks (the two ends may join a lane from a pavement).
    if (i > 1 && i < l.x.length - 1) expect(d, `segment ${i}`).toBeLessThan(15);
    length += d;
  }
  expect(l.length).toBeCloseTo(length, 3);
  // Along the streets, not a tour of the island.
  const crow = Math.hypot(to.x - from.x, to.z - from.z);
  expect(l.length).toBeGreaterThan(crow);
  expect(l.length).toBeLessThan(crow * 2);
  expect(offRoads(l)).toBeLessThan(5);
  return l;
}

describe('GPS line', () => {
  it('runs from the spawn along the streets to the bank loading bay', () => {
    const t0 = performance.now();
    const line = gps.plan(SPAWN.x, SPAWN.z, BANK_BAY.x, BANK_BAY.z, SPAWN.heading, 45.3);
    const ms = performance.now() - t0;
    const l = check(line, SPAWN, BANK_BAY);
    console.log(`spawn → bank bay: ${l.x.length} points, ${l.length.toFixed(0)} m, ${ms.toFixed(1)} ms`);
  });

  it('runs from the bank across the city to the laundromat in Mission Row', () => {
    const line = gps.plan(BANK_BAY.x, BANK_BAY.z, LAUNDROMAT.x, LAUNDROMAT.z);
    const l = check(line, BANK_BAY, LAUNDROMAT);
    console.log(`bank bay → laundromat: ${l.x.length} points, ${l.length.toFixed(0)} m`);
  });

  it('comes round the block for a destination just behind the player', () => {
    // Facing east on Saltillo Ave; the destination is 40 m back down the same carriageway.
    const behind = { x: SPAWN.x - 40, z: SPAWN.z };
    const line = gps.plan(SPAWN.x, SPAWN.z, behind.x, behind.z, SPAWN.heading, 45.3);
    expect(line).not.toBeNull();
    const l = line!;
    expect(l.x[l.x.length - 1]).toBeCloseTo(behind.x, 5);
    // It sets off forwards (east) before it comes back.
    expect(l.x[Math.min(3, l.x.length - 1)]!).toBeGreaterThan(SPAWN.x);
    expect(l.length).toBeGreaterThan(80);
  });

  it('gives no line where the roads do not reach', () => {
    // Open sea west of the island.
    expect(gps.plan(SPAWN.x, SPAWN.z, -9000, 0, SPAWN.heading)).toBeNull();
    expect(gps.plan(-9000, 0, SPAWN.x, SPAWN.z)).toBeNull();
  });

  it('finds where the player is along the line', () => {
    const l = gps.plan(SPAWN.x, SPAWN.z, BANK_BAY.x, BANK_BAY.z, SPAWN.heading, 45.3)!;
    const k = Math.floor(l.x.length / 2);
    const mx = (l.x[k]! + l.x[k + 1]!) / 2, mz = (l.z[k]! + l.z[k + 1]!) / 2;
    const at = nearestOnLine(l, mx + 1, mz);
    expect(at.dist).toBeLessThan(1.5);
    expect(Math.abs(at.seg - k)).toBeLessThanOrEqual(1);
    expect(nearestOnLine(l, l.x[0]!, l.z[0]!).seg).toBe(0);
  });
});
