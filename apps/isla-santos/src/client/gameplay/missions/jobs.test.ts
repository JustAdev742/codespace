/**
 * The jobs on the real island (seed 1): every place a job uses can be walked and driven to.
 * It stands outside every building, near a street the GPS can route along, and each stop sits
 * on the catalogue checkpoint the server checks and the payout reads.
 */
import { beforeAll, describe, expect, it } from 'vitest';
import { catalog } from '../../../shared/services/catalog';
import { pointInPolygon } from '../../../shared/math/geom2d';
import { islaSantosGeo, islaSantosSpec } from '../../../shared/world/mapData';
import { generateWorld, type WorldData } from '../../../shared/world/gen/world';
import { GpsPlanner } from '../../../shared/sim/nav/gps';
import { LaneGraph } from '../../../shared/sim/nav/laneGraph';
import { JOBS } from './jobs';

let world: WorldData;
let gps: GpsPlanner;

beforeAll(() => {
  world = generateWorld(islaSantosSpec(), islaSantosGeo(), 1);
  gps = new GpsPlanner(new LaneGraph(world.roads));
}, 120_000);

/** The building whose footprint holds (x, z), if any. */
function insideBuilding(x: number, z: number): string | null {
  for (const b of world.city!.buildingsIn(x - 2, z - 2, x + 2, z + 2)) if (pointInPolygon(x, z, b.footprint)) return b.name ?? b.id;
  return null;
}

describe('jobs', () => {
  for (const job of JOBS) {
    it(`${job.title}: its places are outside buildings and on the streets' reach`, () => {
      const def = catalog.mission(job.id);
      expect(def, `${job.id} is in the catalogue`).toBeDefined();
      expect(job.stops.length).toBe(def!.checkpoints.length);
      job.stops.forEach((s, i) => {
        const cp = def!.checkpoints[i]!;
        expect([s.x, s.z]).toEqual([cp.position[0], cp.position[1]]);
        expect(s.radius).toBeLessThanOrEqual(cp.radius);
      });
      for (const p of [job.start, ...job.stops]) {
        expect(insideBuilding(p.x, p.z), `${p.label} (${p.x}, ${p.z}) is not inside a building`).toBeNull();
        const road = world.nearestRoadPoint(p.x, p.z, 30);
        expect(road, `${p.label} is within 30 m of a street`).not.toBeNull();
      }
      // The people stand outside, beside the place they belong to, with a kit that has their clothes.
      const people = [
        ...(job.giver ? [{ who: job.giver, near: job.start, label: job.start.label }] : []),
        ...job.stops.flatMap((s) => (s.who ? [{ who: s.who, near: s, label: s.label }] : [])),
      ];
      const names = new Set<string>();
      for (const { who, near, label } of people) {
        expect(names.has(who.name), `${who.name} appears once`).toBe(false);
        names.add(who.name);
        expect(insideBuilding(who.x, who.z), `${who.name} (${who.x}, ${who.z}) is not inside a building`).toBeNull();
        const d = Math.hypot(who.x - near.x, who.z - near.z);
        // Close enough to be seen at the marker, but not standing in it.
        expect(d, `${who.name} stands by ${label}`).toBeLessThan(6);
        expect(d, `${who.name} stands clear of the marker`).toBeGreaterThan(1.5);
        expect(Number.isFinite(who.heading)).toBe(true);
        expect(who.spec.wear.length).toBeGreaterThan(0);
      }
      // The GPS can lead the player from the job's start to each stop in turn.
      let from = job.start;
      for (const s of job.stops) {
        const line = gps.plan(from.x, from.z, s.x, s.z);
        expect(line, `a GPS line from ${'label' in from ? from.label : ''} to ${s.label}`).not.toBeNull();
        from = s;
      }
    });
  }
});
