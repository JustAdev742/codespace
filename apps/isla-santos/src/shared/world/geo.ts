import { aabbContains, aabbOf, distanceToPolygonEdge, pointInPolygon, type Aabb2, type Polygon } from '../math/geom2d';
import type { DistrictSpec, MapSpec, WaterBodySpec, ZoneSpec } from './spec';

/**
 * Fast geographic queries over the map spec: land/water, district, zone, water body,
 * distance to coast. Pure and deterministic — used by world generation, AI, the map UI
 * and the server alike.
 */
export class IslandGeo {
  readonly spec: MapSpec;
  readonly coastBounds: Aabb2;
  readonly #water: Array<{ body: WaterBodySpec; box: Aabb2 }>;
  readonly #islands: Array<{ poly: Polygon; box: Aabb2 }>;
  readonly #zones: Array<{ zone: ZoneSpec; box: Aabb2 }>;
  readonly #districtById = new Map<string, DistrictSpec>();

  constructor(spec: MapSpec) {
    this.spec = spec;
    this.coastBounds = aabbOf(spec.coastline);
    this.#water = spec.waterBodies.map((body) => ({ body, box: aabbOf(body.polygon) }));
    this.#islands = spec.islands.map((i) => ({ poly: i.polygon, box: aabbOf(i.polygon) }));
    this.#zones = spec.zones.map((zone) => ({ zone, box: aabbOf(zone.polygon) }));
    for (const d of spec.districts) this.#districtById.set(d.id, d);
  }

  /** Inside the main coastline (ignores inland water). */
  insideCoast(x: number, z: number): boolean {
    return aabbContains(this.coastBounds, x, z) && pointInPolygon(x, z, this.spec.coastline);
  }

  /** The water body covering (x, z), if any (harbor, lakes, marina, lagoon...). Islands win over water. */
  waterBodyAt(x: number, z: number): WaterBodySpec | null {
    for (const isl of this.#islands) if (aabbContains(isl.box, x, z) && pointInPolygon(x, z, isl.poly)) return null;
    for (const w of this.#water) if (aabbContains(w.box, x, z) && pointInPolygon(x, z, w.body.polygon)) return w.body;
    return null;
  }

  /** Dry land: inside the coast (or on an island) and not under an inland water body. */
  isLand(x: number, z: number): boolean {
    for (const isl of this.#islands) if (aabbContains(isl.box, x, z) && pointInPolygon(x, z, isl.poly)) return true;
    if (!this.insideCoast(x, z)) return false;
    return this.waterBodyAt(x, z) === null;
  }

  /**
   * Distance (m) from (x, z) to the nearest shoreline of the sea or of a sea-level water body
   * (harbor, marina, lagoon). Positive on land, negative at sea. Inland lakes are excluded —
   * they have their own banks.
   */
  signedCoastDistance(x: number, z: number): number {
    let d = distanceToPolygonEdge(x, z, this.spec.coastline);
    for (const w of this.#water) {
      if (w.body.surface > 1) continue;
      d = Math.min(d, distanceToPolygonEdge(x, z, w.body.polygon));
    }
    for (const isl of this.#islands) d = Math.min(d, distanceToPolygonEdge(x, z, isl.poly));
    return this.isLand(x, z) ? d : -d;
  }

  /** Power-diagram district lookup (see DistrictSpec.seed/radius). Always returns a district. */
  districtAt(x: number, z: number): DistrictSpec {
    let best = this.spec.districts[0]!;
    let bestScore = Infinity;
    for (const d of this.spec.districts) {
      const dx = x - d.seed[0], dz = z - d.seed[1];
      const s = dx * dx + dz * dz - d.radius * d.radius;
      if (s < bestScore) {
        bestScore = s;
        best = d;
      }
    }
    return best;
  }

  district(id: string): DistrictSpec {
    const d = this.#districtById.get(id);
    if (!d) throw new Error(`Unknown district: ${id}`);
    return d;
  }

  /** All zones containing (x, z), most specific (smallest) first. */
  zonesAt(x: number, z: number): ZoneSpec[] {
    const hits: Array<{ zone: ZoneSpec; area: number }> = [];
    for (const { zone, box } of this.#zones) {
      if (aabbContains(box, x, z) && pointInPolygon(x, z, zone.polygon)) {
        hits.push({ zone, area: (box.maxX - box.minX) * (box.maxZ - box.minZ) });
      }
    }
    return hits.sort((a, b) => a.area - b.area).map((h) => h.zone);
  }

  zoneOfKindAt(x: number, z: number, kind: ZoneSpec['kind']): ZoneSpec | null {
    for (const { zone, box } of this.#zones) {
      if (zone.kind === kind && aabbContains(box, x, z) && pointInPolygon(x, z, zone.polygon)) return zone;
    }
    return null;
  }

  /** Human-readable location label for HUD/map ("Little Seoul", "Davios Park"). */
  locationName(x: number, z: number): string {
    const w = this.waterBodyAt(x, z);
    if (w) return w.name;
    if (!this.isLand(x, z)) return 'Pacific Ocean';
    const zone = this.zonesAt(x, z).find((zn) => zn.kind === 'park' || zn.kind === 'beach' || zn.kind === 'airport' || zn.kind === 'port');
    return zone ? zone.name : this.districtAt(x, z).name;
  }
}
