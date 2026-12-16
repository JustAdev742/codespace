/**
 * WorldData — the facade over everything generated from (map spec, seed). WIP: terrain + trunk.
 */
import type { IslandGeo } from '../geo';
import type { MapSpec } from '../spec';
import { LandMask } from './mask';
import { STRUCTURES, type RailLine, type RoadEdge, type RoadNode } from './roadTypes';
import { CLASS_PARAMS, carriagewayHalfWidth, corridorHalfWidth } from './roadTypes';
import { buildTrunk } from './trunk';
import { TerrainModel } from './terrain';

export interface WorldData {
  spec: MapSpec;
  geo: IslandGeo;
  seed: number;
  terrain: TerrainModel;
  mask: LandMask;
  roads: { nodes: RoadNode[]; edges: RoadEdge[]; rails: RailLine[] };
  timings: Record<string, number>;
  groundHeight(x: number, z: number): number;
  waterLevel(x: number, z: number): number | null;
  drawCity?(fn: (kind: string, poly: ReadonlyArray<readonly [number, number]>) => void, box: { x0: number; z0: number; x1: number; z1: number }): void;
}

export function generateWorld(spec: MapSpec, geo: IslandGeo, seed: number): WorldData {
  const timings: Record<string, number> = {};
  let t = performance.now();
  const terrain = TerrainModel.build(spec, geo, seed);
  timings.terrain = performance.now() - t;
  t = performance.now();
  const mask = new LandMask(spec);
  timings.mask = performance.now() - t;
  t = performance.now();
  const trunk = buildTrunk(spec, geo, terrain, mask);
  timings.trunk = performance.now() - t;
  const edges: RoadEdge[] = [];
  for (const L of trunk.lines) {
    // Split into runs of equal structure.
    let i0 = 0;
    for (let i = 1; i <= L.x.length; i++) {
      if (i < L.x.length && L.structure[i] === L.structure[i0]) continue;
      const i1 = Math.min(L.x.length - 1, i);
      const n = i1 - i0 + 1;
      if (n >= 2) {
        const pts = new Float64Array(n * 3);
        const cum = new Float64Array(n);
        for (let k = 0; k < n; k++) {
          pts[k * 3] = L.x[i0 + k]!;
          pts[k * 3 + 1] = L.y[i0 + k]!;
          pts[k * 3 + 2] = L.z[i0 + k]!;
          if (k > 0) cum[k] = cum[k - 1]! + Math.hypot(pts[k * 3]! - pts[k * 3 - 3]!, pts[k * 3 + 2]! - pts[k * 3 - 1]!);
        }
        const section = CLASS_PARAMS[L.cls].section;
        const layout = { lanesF: L.lanes, lanesB: L.oneWay ? 0 : L.lanes, oneWay: L.oneWay, section };
        edges.push({
          id: edges.length, a: -1, b: -1, cls: L.cls, name: L.name, ref: L.ref, roadId: L.id, trunk: true, district: '',
          structure: STRUCTURES[L.structure[i0]!]!, oneWay: L.oneWay, lanesF: layout.lanesF, lanesB: layout.lanesB, section,
          halfWidth: carriagewayHalfWidth(layout), corridorHalf: corridorHalfWidth(layout), speedKmh: L.speedKmh, pts, cum,
          length: cum[n - 1]!, firstLane: 0, maxGrade: 0,
        });
      }
      i0 = i1;
    }
  }
  return {
    spec, geo, seed, terrain, mask, roads: { nodes: [], edges, rails: [] }, timings,
    groundHeight: (x, z) => terrain.height(x, z),
    waterLevel: (x, z) => terrain.waterLevelAt(x, z),
  };
}
