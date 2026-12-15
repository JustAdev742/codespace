import { distanceToPolyline, type Vec2 } from '../../../shared/math/geom2d';
import type { MapSpec } from '../../../shared/world/spec';

interface Entry {
  label: string;
  points: readonly Vec2[];
  reach: number;
  minX: number;
  maxX: number;
  minZ: number;
  maxZ: number;
}

/**
 * Nearest named trunk road (freeways, highways, avenues from the map spec). The world
 * team's street graph can name local streets through WorldQueryApi.streetName; this is the
 * fallback and covers the trunk network everywhere on the island.
 */
export class StreetLocator {
  readonly #entries: Entry[];

  constructor(spec: MapSpec) {
    this.#entries = spec.roads.map((r) => {
      const reach = r.lanes * 3.6 + 10;
      let minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity;
      for (const [x, z] of r.points) {
        minX = Math.min(minX, x - reach); maxX = Math.max(maxX, x + reach);
        minZ = Math.min(minZ, z - reach); maxZ = Math.max(maxZ, z + reach);
      }
      const label = r.ref ? `${r.ref} · ${r.name.replace(/^Interstate \d+ — /, '')}` : r.name;
      return { label, points: r.points, reach, minX, maxX, minZ, maxZ };
    });
  }

  nearest(x: number, z: number): string {
    let best = '';
    let bestD = Infinity;
    for (const e of this.#entries) {
      if (x < e.minX || x > e.maxX || z < e.minZ || z > e.maxZ) continue;
      const d = distanceToPolyline(x, z, e.points);
      if (d <= e.reach && d < bestD) {
        bestD = d;
        best = e.label;
      }
    }
    return best;
  }
}
