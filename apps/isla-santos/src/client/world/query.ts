/**
 * WorldQueryToken implementation: synchronous queries over the main thread's WorldData plus the
 * streamed state (building roofs of loaded cells, collider readiness).
 *
 *   groundHeight   graded terrain (the same function the meshes and heightfields use)
 *   surfaceBelow   highest walkable surface at or below y + 0.5: bridge / viaduct decks, tunnel
 *                  floors, raised sidewalks (+CURB), roofs of buildings in streamed cells, ground
 *   waterLevel     water surface over (x, z) or null
 *   locationName   water body / "Pacific Ocean" over water; zone + district on land
 *   streetName     street under (x, z) within its corridor
 *   surfaceType    asphalt / concrete / grass / dirt / sand / water (footsteps, tyre grip)
 *   isReady        colliders exist for every cell within the radius
 */
import type { Surface, WorldQueryApi } from '../core/contracts';
import type { WorldData } from '../../shared/world/gen/world';
import { CURB } from './build/roadBuild';
import type { WorldStreamer } from './streaming/streamer';

export class WorldQuery implements WorldQueryApi {
  readonly #world: WorldData;
  readonly #streamer: WorldStreamer;

  constructor(world: WorldData, streamer: WorldStreamer) {
    this.#world = world;
    this.#streamer = streamer;
  }

  groundHeight(x: number, z: number): number {
    return this.#world.groundHeight(x, z);
  }

  surfaceBelow(x: number, y: number, z: number): number | null {
    const w = this.#world;
    let best = w.surfaceBelow(x, y, z);
    const g = w.groundHeight(x, z);
    if (best !== null && Math.abs(best - g) < 1e-3) {
      // Raised sidewalk at ground level.
      const p = w.nearestRoadPoint(x, z, 24);
      if (p) {
        const e = w.roads.edges[p.edge]!;
        if (e.structure === 'ground' && e.section.sidewalk > 0 && p.dist > e.halfWidth && p.dist <= e.corridorHalf && g + CURB <= y + 0.5) best = g + CURB;
      }
    }
    const roof = this.#streamer.boxTopBelow(x, y, z);
    if (roof !== null && (best === null || roof > best)) best = roof;
    return best;
  }

  waterLevel(x: number, z: number): number | null {
    return this.#world.waterLevel(x, z);
  }

  locationName(x: number, z: number): string {
    const w = this.#world;
    if (!w.geo.isLand(x, z)) return w.geo.locationName(x, z);
    return w.locationName(x, z);
  }

  streetName(x: number, z: number): string | null {
    return this.#world.streetName(x, z);
  }

  surfaceType(x: number, z: number): Surface {
    return this.#world.surfaceType(x, z);
  }

  isReady(x: number, z: number, radius: number): boolean {
    return this.#streamer.isReady(x, z, radius);
  }
}
