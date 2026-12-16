import type { IslandGeo } from '../../shared/world/geo';
import { TerrainModel } from '../../shared/world/gen/terrain';
import { islaSantosGeo, islaSantosSpec } from '../../shared/world/mapData';
import { WORLD_ALTITUDE } from '../../shared/services/catalogMovement';

/**
 * Static world collision as the authoritative server sees it.
 *
 * Movement validation (movement.ts) asks the provider three questions about every accepted
 * movement report: is the position inside the playable volume, is it below the ground (fell
 * or tunnelled through the map), and does the straight path from the last accepted position
 * pass through solid static geometry (walls, buildings, hills). Answers must be deterministic
 * and cheap (they run up to 20 times per second per player).
 *
 * PLUGGABLE: the World & Gameplay team's generator (src/shared/world/gen) will produce the
 * static colliders (graded roads, building footprints, bridges, tunnels). Implement this
 * interface on top of that data and pass it to the server:
 *
 *   new App(cfg, log, { collision: new MyWorldCollision(worldData) })
 *
 * Until then the server ships two providers:
 *   - MapCollision (default): map bounds, altitude limits and water from the canonical map
 *     spec. No ground or wall data, so it never reports under_world or collision.
 *   - TerrainCollision (WORLD_COLLISION=terrain): adds the natural terrain height from the
 *     shared TerrainModel (same seed as the client's terrain required: WORLD_SEED). It flags
 *     positions far below the terrain and paths that cut deep through hills. It does not
 *     know buildings or road cuts, so its tolerances are generous (UNDERGROUND_M).
 */

export interface WorldBounds {
  minX: number;
  maxX: number;
  minZ: number;
  maxZ: number;
  minY: number;
  maxY: number;
}

export interface WorldCollisionProvider {
  readonly name: string;
  /** Playable volume; anything outside is corrected back. */
  readonly bounds: Readonly<WorldBounds>;
  /** Walkable ground height (m) at (x, z), ignoring buildings; null when unknown. */
  groundHeight(x: number, z: number): number | null;
  /** Water surface elevation (m) at (x, z), or null over dry land. */
  waterLevel(x: number, z: number): number | null;
  /**
   * True if a body moving in a straight line from a to b would pass through static solid
   * geometry. Providers without wall data return false.
   */
  segmentBlocked(ax: number, ay: number, az: number, bx: number, by: number, bz: number): boolean;
}

/** How far below the known ground a body may be before it counts as under the world (m). */
export const UNDERGROUND_M = 12;

/** Map bounds, altitude limits and water from the map spec. */
export class MapCollision implements WorldCollisionProvider {
  readonly name: string = 'map';
  readonly bounds: Readonly<WorldBounds>;

  constructor(protected readonly geo: IslandGeo = islaSantosGeo()) {
    const b = geo.spec.bounds;
    this.bounds = { minX: b.minX, maxX: b.maxX, minZ: b.minZ, maxZ: b.maxZ, minY: WORLD_ALTITUDE.minY, maxY: WORLD_ALTITUDE.maxY };
  }

  groundHeight(_x: number, _z: number): number | null {
    return null;
  }

  waterLevel(x: number, z: number): number | null {
    const w = this.geo.waterBodyAt(x, z);
    if (w) return w.surface;
    return this.geo.isLand(x, z) ? null : 0;
  }

  segmentBlocked(_ax: number, _ay: number, _az: number, _bx: number, _by: number, _bz: number): boolean {
    return false;
  }
}

/** Distance between terrain samples along a tested path (m). */
const SEGMENT_STEP_M = 4;
/** A path dipping this far below the natural terrain cuts through a hill (m). */
const SEGMENT_CUT_M = 8;

/** MapCollision plus the natural terrain height of the shared TerrainModel. */
export class TerrainCollision extends MapCollision {
  override readonly name: string = 'terrain';

  constructor(
    readonly terrain: TerrainModel,
    geo: IslandGeo = terrain.geo,
  ) {
    super(geo);
  }

  /** Build the terrain (about 0.9 s and 70 MB in Node on the development container). */
  static build(seed: number): TerrainCollision {
    const geo = islaSantosGeo();
    return new TerrainCollision(TerrainModel.build(islaSantosSpec(), geo, seed), geo);
  }

  override groundHeight(x: number, z: number): number | null {
    return this.terrain.height(x, z);
  }

  override waterLevel(x: number, z: number): number | null {
    return this.terrain.waterLevelAt(x, z);
  }

  override segmentBlocked(ax: number, ay: number, az: number, bx: number, by: number, bz: number): boolean {
    const len = Math.hypot(bx - ax, bz - az);
    if (len < SEGMENT_STEP_M) return false;
    const n = Math.min(64, Math.floor(len / SEGMENT_STEP_M));
    for (let i = 1; i < n; i++) {
      const t = i / n;
      const x = ax + (bx - ax) * t;
      const z = az + (bz - az) * t;
      if (ay + (by - ay) * t < this.terrain.height(x, z) - SEGMENT_CUT_M) return true;
    }
    return false;
  }
}

export type CollisionKind = 'map' | 'terrain';

export function createCollisionProvider(kind: CollisionKind, seed: number): WorldCollisionProvider {
  return kind === 'terrain' ? TerrainCollision.build(seed) : new MapCollision();
}
