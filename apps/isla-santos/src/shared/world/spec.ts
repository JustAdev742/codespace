import { z } from 'zod';

/**
 * Schema of the canonical Isla Santos geography (data/world/isla-santos.map.json).
 *
 * Coordinates are metres in world space: x = east, z = south (north is -z), y = up,
 * origin at the centre of Downtown. Every system that needs geography — terrain, roads,
 * buildings, AI, the in-game map, the server — derives it from this one file, so
 * re-fitting the world to the reference image is a data change, not a code change.
 */

const Vec2 = z.tuple([z.number(), z.number()]);
const Polygon = z.array(Vec2).min(3);

export const ARCHETYPES = [
  'cbd', 'premium_commercial', 'uptown', 'urban_mixed', 'urban_dense', 'civic_medical',
  'suburban', 'hillside_estates', 'luxury_estates', 'upscale_residential', 'beachfront',
  'industrial', 'port', 'airport', 'marina', 'wetlands', 'mountain', 'highlands', 'rural_valley', 'park_neighbourhood',
] as const;
export type Archetype = (typeof ARCHETYPES)[number];

export const ROAD_CLASSES = ['freeway', 'highway', 'arterial', 'collector', 'mountain', 'service'] as const;
export type RoadClass = (typeof ROAD_CLASSES)[number];

const StreetPattern = z.object({
  pattern: z.enum(['grid', 'organic', 'winding', 'rural', 'none']),
  /** Grid rotation in degrees, clockwise from north. */
  orientationDeg: z.number(),
  /** Typical block size [along x', along z'] in metres (street centre to street centre). */
  block: Vec2,
});

const District = z.object({
  id: z.string(),
  name: z.string(),
  /** Power-diagram site: a point belongs to the district minimising |p - seed|^2 - radius^2. */
  seed: Vec2,
  radius: z.number().positive(),
  archetype: z.enum(ARCHETYPES),
  /** 0 = poorest, 1 = richest. Drives property style, vehicles, pedestrians. */
  wealth: z.number().min(0).max(1),
  /** 0 = empty, 1 = densest. Drives building height/coverage, crowd and traffic density. */
  density: z.number().min(0).max(1),
  streets: StreetPattern,
  /** Art-direction brief: architecture, people, activity, sound. */
  character: z.string(),
  /** Spec sections of the design brief this district came from. */
  briefRef: z.string(),
});

const Zone = z.object({
  id: z.string(),
  name: z.string(),
  kind: z.enum(['park', 'beach', 'airport', 'port', 'wetlands', 'rail_yard', 'plaza', 'golf', 'campus', 'cemetery', 'dam']),
  polygon: Polygon,
  districtId: z.string().optional(),
  /** If set, the terrain is flattened to this elevation inside the zone. */
  flattenTo: z.number().optional(),
});

const WaterBody = z.object({
  id: z.string(),
  name: z.string(),
  kind: z.enum(['harbor', 'lake', 'reservoir', 'marina', 'lagoon', 'channel']),
  polygon: Polygon,
  /** Water surface elevation (m). Sea level is 0. */
  surface: z.number(),
  /** Depth below surface at the deepest point (m). */
  depth: z.number().positive(),
});

const Island = z.object({ id: z.string(), name: z.string(), polygon: Polygon });

/** [x, z, crestElevation, halfWidth] — the crest elevation is absolute (m above sea level). */
const RidgePoint = z.tuple([z.number(), z.number(), z.number(), z.number()]);

const Elevation = z.object({
  /** Soft base-elevation controls blended by Gaussian weights: [x, z, elevation, radius]. */
  controls: z.array(z.tuple([z.number(), z.number(), z.number(), z.number()])),
  ridges: z.array(z.object({ id: z.string(), name: z.string(), points: z.array(RidgePoint).min(2) })),
  peaks: z.array(z.object({ id: z.string(), name: z.string(), position: Vec2, elevation: z.number(), radius: z.number() })),
  /** Coastal profile: how far inland (m) the ground rises from sea level to the base elevation. */
  shoreRamp: z.object({ beach: z.number(), cliff: z.number(), default: z.number() }),
  /** Coast segments (by nearest-point lookup) that are cliffs rather than beaches. */
  cliffCoasts: z.array(z.object({ id: z.string(), polyline: z.array(Vec2).min(2) })),
});

const Road = z.object({
  id: z.string(),
  name: z.string(),
  /** Route shield, e.g. "I-1". */
  ref: z.string().optional(),
  class: z.enum(ROAD_CLASSES),
  /** Lanes per direction. */
  lanes: z.number().int().positive(),
  oneWay: z.boolean().optional(),
  /** Design speed in km/h — traffic AI cruise speed and the speed-limit signage. */
  speedKmh: z.number().positive(),
  points: z.array(Vec2).min(2),
  /** Index ranges [from, to] of points that are bridges/viaducts or tunnels. */
  bridges: z.array(z.tuple([z.number().int(), z.number().int()])).optional(),
  tunnels: z.array(z.tuple([z.number().int(), z.number().int()])).optional(),
});

const Railway = z.object({
  id: z.string(),
  name: z.string(),
  kind: z.enum(['freight', 'passenger', 'mixed']),
  tracks: z.number().int().positive(),
  points: z.array(Vec2).min(2),
  stations: z.array(z.object({ id: z.string(), name: z.string(), position: Vec2 })),
});

const Poi = z.object({
  id: z.string(),
  name: z.string(),
  kind: z.enum(['landmark', 'peak', 'civic', 'police', 'hospital', 'transport', 'leisure', 'industry', 'nature', 'commerce', 'heist_target']),
  position: Vec2,
  districtId: z.string(),
  description: z.string(),
});

export const MapSpecSchema = z.object({
  version: z.number().int(),
  name: z.string(),
  units: z.literal('metres'),
  axes: z.object({ x: z.literal('east'), y: z.literal('up'), z: z.literal('south') }),
  bounds: z.object({ minX: z.number(), maxX: z.number(), minZ: z.number(), maxZ: z.number() }),
  reference: z.object({
    image: z.string(),
    status: z.enum(['missing', 'provisional', 'calibrated']),
    /** Affine placement of the reference image in world space, once calibrated. */
    imageToWorld: z.object({ originX: z.number(), originZ: z.number(), metresPerPixel: z.number(), rotationDeg: z.number() }).nullable(),
    scaleBarKm: z.number(),
    notes: z.string(),
  }),
  coastline: Polygon,
  islands: z.array(Island),
  waterBodies: z.array(WaterBody),
  elevation: Elevation,
  districts: z.array(District),
  zones: z.array(Zone),
  roads: z.array(Road),
  railways: z.array(Railway),
  pois: z.array(Poi),
  verticalSlice: z.object({ districts: z.array(z.string()), bounds: z.object({ minX: z.number(), maxX: z.number(), minZ: z.number(), maxZ: z.number() }) }),
});

export type MapSpec = z.infer<typeof MapSpecSchema>;
export type DistrictSpec = MapSpec['districts'][number];
export type ZoneSpec = MapSpec['zones'][number];
export type WaterBodySpec = MapSpec['waterBodies'][number];
export type RoadSpec = MapSpec['roads'][number];
export type RailwaySpec = MapSpec['railways'][number];
export type PoiSpec = MapSpec['pois'][number];

/** Parse + cross-validate a raw spec. Throws with a readable message on any problem. */
export function parseMapSpec(raw: unknown): MapSpec {
  const spec = MapSpecSchema.parse(raw);
  const ids = new Set<string>();
  const dup = (id: string) => {
    if (ids.has(id)) throw new Error(`Duplicate id in map spec: ${id}`);
    ids.add(id);
  };
  for (const d of spec.districts) dup(d.id);
  for (const z of spec.zones) dup(z.id);
  for (const w of spec.waterBodies) dup(w.id);
  for (const r of spec.roads) dup(r.id);
  for (const r of spec.railways) dup(r.id);
  for (const p of spec.pois) dup(p.id);
  const districtIds = new Set(spec.districts.map((d) => d.id));
  for (const p of spec.pois) if (!districtIds.has(p.districtId)) throw new Error(`POI ${p.id} references unknown district ${p.districtId}`);
  for (const z of spec.zones) if (z.districtId && !districtIds.has(z.districtId)) throw new Error(`Zone ${z.id} references unknown district ${z.districtId}`);
  for (const id of spec.verticalSlice.districts) if (!districtIds.has(id)) throw new Error(`verticalSlice references unknown district ${id}`);
  return spec;
}
