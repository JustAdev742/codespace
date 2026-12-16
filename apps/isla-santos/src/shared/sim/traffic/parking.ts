/**
 * Kerb parking: where cars stand along urban streets.
 *
 * A street's cross-section has an outer shoulder (roadTypes.CrossSection.outerShoulder); on urban
 * streets with pavements that shoulder is the parking lane. This module lists the parking spaces
 * of an edge: a row of bays along the kerbside lane of each carriageway (both sides of a one-way
 * street that has a shoulder on each), clear of the junctions at either end and of sharp bends.
 *
 * Deterministic: the bays of an edge and the three random numbers each carries (who parks there,
 * in what, in which colour) depend only on the edge, the bay and the world seed, so a street
 * looks the same whenever the player returns. Whether a bay is taken at a given hour is the
 * caller's decision (`u` against the occupancy of the district: content/traffic.ts).
 *
 * Agreement with the street-furniture lane: poles, lamps and trees stand in the outer metre of
 * the pavement; the parking lane and the carriageway are kept clear for cars.
 *
 * Pure TypeScript: runs in Node.
 */
import { hash01 } from '../../math/rng';
import type { RoadEdge } from '../../world/gen/roadTypes';
import { samplePath, type LaneGraph, type PathSample } from '../nav/laneGraph';

export interface ParkingSlot {
  edge: number;
  /** Stable number of the bay on its edge. */
  index: number;
  /** Centre of the bay on the road surface (a car's body origin). */
  x: number;
  y: number;
  z: number;
  /** Heading of a car parked in it (0 = north, clockwise): with the traffic on that side. */
  heading: number;
  /** Rise per metre along the car (for its pitch on a hill). */
  slope: number;
  /** Seeded numbers in [0, 1): taken or free, which model, which paint. */
  u: number;
  um: number;
  up: number;
}

export const PARKING = {
  /** Length of a bay (m). */
  pitch: 6.3,
  /** Clear of the junction a lane comes out of / runs into (m along the lane). */
  clearStart: 8,
  clearEnd: 13,
  /** Clear of a dead end, where cars swing round. */
  clearDeadEnd: 24,
  /** Between the kerb and the side of the car. */
  kerbGap: 0.28,
  /** Narrowest shoulder that counts as a parking lane. */
  minShoulder: 1.9,
  /** No bays where the street turns by more than this over one bay (rad). */
  maxBend: 0.3,
} as const;

/** Does this street have a parking lane at its kerbs? */
export function hasKerbParking(e: RoadEdge): boolean {
  if (e.structure !== 'ground' || e.section.sidewalk <= 0) return false;
  if (e.cls !== 'local' && e.cls !== 'collector' && e.cls !== 'arterial') return false;
  return e.section.outerShoulder >= PARKING.minShoulder;
}

const S: PathSample = { x: 0, y: 0, z: 0, tx: 0, tz: 1, ty: 0, v: 0, seg: 0 };

/**
 * The parking bays of an edge, appended to `out`. `carWidth` is the widest car that parks.
 * Returns how many were added.
 */
export function parkingSlots(g: LaneGraph, edgeId: number, out: ParkingSlot[], carWidth = 1.9, seed = 1): number {
  const e = g.roads.edges[edgeId]!;
  if (!hasKerbParking(e)) return 0;
  const sec = e.section;
  let added = 0;
  const row = (lane: number, lateral: number, side: number) => {
    if (g.laneClosed[lane]) return;
    const path = g.path(lane);
    const startEnd = g.roads.nodes[g.laneStart[lane]!]!.edges.length === 1, endEnd = g.roads.nodes[g.laneEnd[lane]!]!.edges.length === 1;
    const s0 = startEnd ? PARKING.clearDeadEnd : PARKING.clearStart;
    const s1 = path.length - (endEnd ? PARKING.clearDeadEnd : PARKING.clearEnd);
    const half = PARKING.pitch / 2;
    let hint = 0;
    for (let k = 0; s0 + PARKING.pitch * (k + 1) <= s1; k++) {
      const index = side * 4096 + k;
      const s = s0 + PARKING.pitch * (k + 0.5) + (hash01(edgeId, index, 3, seed) - 0.5) * 0.7;
      // The street's direction at either end of the bay: no parking on a sharp bend.
      const a = samplePath(path, s - half, hint, S);
      const ax = a.tx, az = a.tz;
      const b = samplePath(path, s + half, a.seg, S);
      const bend = Math.abs(Math.atan2(ax * b.tz - az * b.tx, ax * b.tx + az * b.tz));
      const m = samplePath(path, s, a.seg, S);
      hint = a.seg;
      if (bend > PARKING.maxBend) continue;
      const lat = lateral + (hash01(edgeId, index, 4, seed) - 0.5) * 0.14;
      out.push({
        edge: edgeId, index,
        x: m.x - m.tz * lat, y: m.y, z: m.z + m.tx * lat,
        heading: Math.atan2(m.tx, -m.tz) + (hash01(edgeId, index, 5, seed) - 0.5) * 0.05,
        slope: m.ty,
        u: hash01(edgeId, index, 0, seed), um: hash01(edgeId, index, 1, seed), up: hash01(edgeId, index, 2, seed),
      });
      added++;
    }
  };
  // Right-hand kerb of each carriageway: beside its kerbside lane (index 0).
  const right = sec.laneWidth / 2 + sec.outerShoulder - PARKING.kerbGap - carWidth / 2;
  if (e.lanesF > 0) row(e.firstLane, right, 0);
  if (e.lanesB > 0) row(e.firstLane + e.lanesF, right, 1);
  // A one-way street with a shoulder on its left as well: cars park there too, facing the same way.
  if (e.oneWay && e.lanesF > 0 && sec.innerShoulder >= PARKING.minShoulder) {
    row(e.firstLane + e.lanesF - 1, -(sec.laneWidth / 2 + sec.innerShoulder - PARKING.kerbGap - carWidth / 2), 2);
  }
  return added;
}
