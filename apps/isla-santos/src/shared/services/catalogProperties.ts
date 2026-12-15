import type { BusinessType } from './catalogBusinesses';

/**
 * Purchasable properties, placed in real Isla Santos districts (data/world/isla-santos.map.json).
 * catalog.test.ts checks every position is on land inside its declared district, so the
 * catalogue follows the map when the map is recalibrated.
 *
 * Properties are instanced (like apartments in most online games): many players can own the
 * same listing; each character can own each listing once, within the per-kind limits below.
 */

export type PropertyId = `property:${string}`;
export type PropertyKind = 'apartment' | 'house' | 'garage' | 'nightclub' | 'warehouse' | 'workshop' | 'office' | 'facility';

export interface PropertyListing {
  id: PropertyId;
  name: string;
  kind: PropertyKind;
  districtId: string;
  /** Entrance on the ground plane [x, z] (m). */
  position: readonly [number, number];
  price: number;
  /** Vehicles this property can store. */
  garageSlots: number;
  /** Business that comes with the property, if any. */
  business: BusinessType | null;
  minLevel: number;
}

export const PROPERTIES: readonly PropertyListing[] = [
  // Apartments
  { id: 'property:meridian_residences_41f', name: 'Meridian Tower Residences, 41F', kind: 'apartment', districtId: 'downtown', position: [260, 40], price: 465_000, garageSlots: 10, business: null, minLevel: 8 },
  { id: 'property:plaza_lofts_7', name: 'Plaza Lofts, Unit 7', kind: 'apartment', districtId: 'downtown', position: [-330, 380], price: 182_000, garageSlots: 4, business: null, minLevel: 3 },
  { id: 'property:little_seoul_walkup_3b', name: 'Hanbit Walk-up, Unit 3B', kind: 'apartment', districtId: 'little_seoul', position: [-1640, 430], price: 78_000, garageSlots: 2, business: null, minLevel: 1 },
  { id: 'property:strawberry_corner_flat', name: 'Strawberry Corner Flat', kind: 'apartment', districtId: 'strawberry', position: [-260, 1580], price: 56_000, garageSlots: 2, business: null, minLevel: 1 },
  { id: 'property:del_perro_ocean_condo', name: 'Del Perro Ocean Condo', kind: 'apartment', districtId: 'del_perro_estates', position: [-4700, -650], price: 248_000, garageSlots: 6, business: null, minLevel: 5 },
  { id: 'property:vespucci_boardwalk_loft', name: 'Vespucci Boardwalk Loft', kind: 'apartment', districtId: 'vespucci_beach', position: [-5600, 650], price: 158_000, garageSlots: 4, business: null, minLevel: 3 },
  { id: 'property:eastwood_skyline_2204', name: 'Eastwood Skyline, Apt 2204', kind: 'apartment', districtId: 'eastwood_uptown', position: [2200, -760], price: 312_000, garageSlots: 6, business: null, minLevel: 6 },
  // Houses
  { id: 'property:vinewood_ridge_house', name: 'Ridge House, Vinewood Hills', kind: 'house', districtId: 'vinewood_hills', position: [520, -3250], price: 1_180_000, garageSlots: 10, business: null, minLevel: 12 },
  { id: 'property:richman_villa_solana', name: 'Villa Solana, Richman Estates', kind: 'house', districtId: 'richman_estates', position: [-2450, -3400], price: 2_450_000, garageSlots: 12, business: null, minLevel: 18 },
  { id: 'property:miramar_heights_terrace', name: 'Miramar Heights Terrace House', kind: 'house', districtId: 'miramar_heights', position: [-4250, -2700], price: 640_000, garageSlots: 6, business: null, minLevel: 8 },
  { id: 'property:cypress_bungalow', name: 'Cypress Heights Bungalow', kind: 'house', districtId: 'cypress_heights', position: [3700, 450], price: 186_000, garageSlots: 3, business: null, minLevel: 2 },
  { id: 'property:rancho_vista_starter_home', name: 'Rancho Vista Starter Home', kind: 'house', districtId: 'rancho_vista', position: [-1250, 3550], price: 96_000, garageSlots: 2, business: null, minLevel: 1 },
  { id: 'property:oceanview_beach_house', name: 'Oceanview Beach House', kind: 'house', districtId: 'oceanview_beach', position: [5600, 520], price: 890_000, garageSlots: 6, business: null, minLevel: 10 },
  { id: 'property:palomino_ranch', name: 'Palomino Valley Ranch', kind: 'house', districtId: 'palomino_valley', position: [3500, -5000], price: 1_350_000, garageSlots: 8, business: null, minLevel: 14 },
  // Garages
  { id: 'property:mission_row_garage', name: 'Mission Row 6-Car Garage', kind: 'garage', districtId: 'mission_row', position: [1250, 1450], price: 62_000, garageSlots: 6, business: null, minLevel: 2 },
  { id: 'property:banning_lockup', name: 'Banning Lock-up', kind: 'garage', districtId: 'banning', position: [650, 4250], price: 26_000, garageSlots: 2, business: null, minLevel: 1 },
  { id: 'property:la_mesa_garage', name: 'La Mesa 10-Car Garage', kind: 'garage', districtId: 'la_mesa_industrial', position: [2250, 2600], price: 128_000, garageSlots: 10, business: null, minLevel: 4 },
  { id: 'property:chamberlain_garage', name: 'Chamberlain Hills Garage', kind: 'garage', districtId: 'chamberlain_hills', position: [-1850, 2150], price: 44_000, garageSlots: 4, business: null, minLevel: 1 },
  // Businesses
  { id: 'property:lantern_room', name: 'The Lantern Room (nightclub)', kind: 'nightclub', districtId: 'pillbox_district', position: [300, -1250], price: 1_420_000, garageSlots: 5, business: 'nightclub', minLevel: 12 },
  { id: 'property:la_mesa_bonded_warehouse', name: 'La Mesa Bonded Warehouse', kind: 'warehouse', districtId: 'la_mesa_industrial', position: [2500, 3100], price: 265_000, garageSlots: 0, business: 'cargo_warehouse', minLevel: 6 },
  { id: 'property:terminal_island_depot', name: 'Terminal Island Freight Depot', kind: 'warehouse', districtId: 'terminal_island', position: [1550, 6150], price: 1_080_000, garageSlots: 0, business: 'cargo_warehouse', minLevel: 14 },
  { id: 'property:banning_body_paint', name: 'Banning Body & Paint (vehicle workshop)', kind: 'workshop', districtId: 'banning', position: [800, 4400], price: 780_000, garageSlots: 4, business: 'vehicle_workshop', minLevel: 9 },
  { id: 'property:rancho_print_works', name: 'Rancho Vista Print Works', kind: 'facility', districtId: 'rancho_vista', position: [-1400, 3700], price: 545_000, garageSlots: 0, business: 'counterfeit_press', minLevel: 8 },
  { id: 'property:marina_harbour_office', name: 'Marina Harbour Office', kind: 'office', districtId: 'marina_district', position: [4650, 3250], price: 990_000, garageSlots: 4, business: null, minLevel: 10 },
];

/** How many properties of each kind one character may own. */
export const PROPERTY_LIMITS: Record<PropertyKind, number> = {
  apartment: 3, house: 2, garage: 3, nightclub: 1, warehouse: 2, workshop: 1, office: 1, facility: 1,
};

/** Garage slots every character has without owning property (street parking for the starter car). */
export const BASE_GARAGE_SLOTS = 1;
