/**
 * City data model: lots, building plans and their collision boxes. Plain data (numbers,
 * strings, arrays) so plans can cross a worker boundary or the network unchanged.
 *
 * Conventions: x = east, z = south, y = up, metres. Polygons are [x, z] rings,
 * counter-clockwise in (x, z) (positive signed area).
 */
import type { Vec2 } from '../../math/geom2d';
import type { Archetype } from '../spec';

export type RoofType = 'flat' | 'gable' | 'hip' | 'sawtooth' | 'dome' | 'helipad' | 'spire' | 'curved' | 'pyramid' | 'none';

export type GroundFloorUse =
  | 'shop' | 'restaurant' | 'office_lobby' | 'residential' | 'hotel_lobby' | 'bank' | 'civic' | 'industrial' | 'transport'
  | 'garage' | 'none';

export type BuildingKind =
  | 'tower' | 'midrise' | 'lowrise' | 'house' | 'garage' | 'estate' | 'shed' | 'office' | 'barn' | 'farmhouse' | 'hangar'
  | 'container_stack' | 'crane' | 'landmark';

export type LotUse = 'building' | 'landmark' | 'open';

export interface Lot {
  /** `${block}:${index}` — stable for (spec, seed). */
  id: string;
  block: number;
  poly: Vec2[];
  /** Per side: fronting road edge id, or a negative code (CUT = −1, NO_ACCESS = −2). */
  tags: number[];
  /** Road edge the lot is addressed on (longest accessible side). */
  frontEdge: number;
  /** Length of that side (m). */
  frontage: number;
  /** Frontage frame: origin at the start of the frontage side, u along it, v = (−uz, ux) into the lot. */
  ox: number;
  oz: number;
  ux: number;
  uz: number;
  district: string;
  archetype: Archetype;
  wealth: number;
  density: number;
  area: number;
  use: LotUse;
}

export interface BuildingPart {
  /** Footprint (CCW in x, z). */
  footprint: Vec2[];
  /** Absolute bottom and top heights (m). */
  y0: number;
  y1: number;
  roof: RoofType;
}

/**
 * Oriented box collider. The box's local +x axis points along (cos angle, sin angle) in (x, z);
 * for a Three.js object that is rotation.y = −angle.
 */
export interface BoxCollider {
  cx: number;
  cy: number;
  cz: number;
  hx: number;
  hy: number;
  hz: number;
  angle: number;
}

export interface BuildingPlan {
  /** `${lot}:${k}` for lot buildings, the landmark id or `${special}:${k}` otherwise. */
  id: string;
  lot: string | null;
  /** Block id, −1 for landmarks and special sites. */
  block: number;
  district: string;
  kind: BuildingKind;
  /** Ground contact polygon (outline of the lowest part). */
  footprint: Vec2[];
  /** Lowest and highest graded ground height under the footprint (m): walls run from baseY, floors start at groundY. */
  baseY: number;
  groundY: number;
  /** Height of the highest part's top above groundY (m). */
  height: number;
  floors: number;
  /** Storey heights (m): the ground floor, then every floor above it. Floor lines sit at groundY + groundFloorH + k · floorH. */
  groundFloorH: number;
  floorH: number;
  /** Renderer style key (materials, window pattern), e.g. "glass_blue", "house_spanish". */
  styleId: string;
  roof: RoofType;
  landmarkId: string | null;
  /** Display name (landmarks: the POI's name from the map spec), null for ordinary buildings. */
  name: string | null;
  groundFloor: GroundFloorUse;
  parts: BuildingPart[];
  boxes: BoxCollider[];
  /** Estates: driveway centreline from the street to the house. */
  driveway: Vec2[] | null;
  /** Front door / gate on the street side. */
  entrance: Vec2;
}

/** A paved area that is not a road: airport runways, taxiways and aprons, port quays. */
export interface Pavement {
  id: string;
  kind: 'runway' | 'taxiway' | 'apron' | 'quay' | 'yard';
  poly: Vec2[];
  /** Surface height (m). */
  y: number;
}
