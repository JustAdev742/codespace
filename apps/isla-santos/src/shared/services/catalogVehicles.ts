/**
 * Vehicle shop catalogue and per-class movement limits (online team).
 *
 * PLACEHOLDER CONTENT: vehicle models, handling and visuals come later from the World &
 * Gameplay team (src/shared/content). Entries here are referenced by string id
 * "vehicle:<contentId>"; when the content catalogue lands, each <contentId> must match a
 * content vehicle id and only the prices/classes below remain owned by the economy.
 * All brands and models are invented for Isla Santos.
 */

export type VehicleClass =
  | 'compact' | 'sedan' | 'suv' | 'muscle' | 'sports' | 'super' | 'motorcycle' | 'van' | 'truck' | 'offroad' | 'helicopter';

/**
 * Physical envelope a vehicle of the class can never exceed. Used by server-side movement
 * validation, with tolerances applied there. Speeds in m/s, accelerations in m/s^2.
 */
export interface VehicleClassLimits {
  maxSpeed: number;
  maxAccel: number;
  /** Fastest sustained climb (m/s), e.g. off a ramp; aircraft climb rate. */
  maxClimb: number;
  seats: number;
  air: boolean;
}

export const VEHICLE_CLASSES: Record<VehicleClass, VehicleClassLimits> = {
  compact: { maxSpeed: 50, maxAccel: 7, maxClimb: 15, seats: 4, air: false },
  sedan: { maxSpeed: 58, maxAccel: 8, maxClimb: 15, seats: 4, air: false },
  suv: { maxSpeed: 55, maxAccel: 7.5, maxClimb: 15, seats: 4, air: false },
  muscle: { maxSpeed: 68, maxAccel: 10, maxClimb: 18, seats: 2, air: false },
  sports: { maxSpeed: 78, maxAccel: 12, maxClimb: 18, seats: 2, air: false },
  super: { maxSpeed: 95, maxAccel: 15, maxClimb: 20, seats: 2, air: false },
  motorcycle: { maxSpeed: 80, maxAccel: 14, maxClimb: 20, seats: 2, air: false },
  van: { maxSpeed: 45, maxAccel: 5.5, maxClimb: 12, seats: 4, air: false },
  truck: { maxSpeed: 38, maxAccel: 4, maxClimb: 10, seats: 2, air: false },
  offroad: { maxSpeed: 55, maxAccel: 9, maxClimb: 20, seats: 4, air: false },
  helicopter: { maxSpeed: 75, maxAccel: 12, maxClimb: 20, seats: 4, air: true },
};

export type VehicleId = `vehicle:${string}`;

export interface VehicleListing {
  id: VehicleId;
  brand: string;
  model: string;
  class: VehicleClass;
  /** Purchase price ($). Placeholder until balancing with real handling data. */
  price: number;
  /** Reputation level required to buy. */
  minLevel: number;
  /** Not sold in shops (starter/reward vehicles). */
  shop: boolean;
}

export const VEHICLES: readonly VehicleListing[] = [
  { id: 'vehicle:halden_civica', brand: 'Halden', model: 'Civica', class: 'compact', price: 9_000, minLevel: 1, shop: true },
  { id: 'vehicle:brisa_sereno', brand: 'Brisa', model: 'Sereno', class: 'sedan', price: 24_000, minLevel: 1, shop: true },
  { id: 'vehicle:brisa_sereno_lx', brand: 'Brisa', model: 'Sereno LX', class: 'sedan', price: 41_500, minLevel: 3, shop: true },
  { id: 'vehicle:vantor_ridgeback', brand: 'Vantor', model: 'Ridgeback', class: 'suv', price: 58_000, minLevel: 2, shop: true },
  { id: 'vehicle:marlow_stallion_gt', brand: 'Marlow', model: 'Stallion GT', class: 'muscle', price: 87_000, minLevel: 4, shop: true },
  { id: 'vehicle:solano_vela', brand: 'Solano', model: 'Vela', class: 'sports', price: 165_000, minLevel: 6, shop: true },
  { id: 'vehicle:solano_vela_r', brand: 'Solano', model: 'Vela R', class: 'sports', price: 238_000, minLevel: 10, shop: true },
  { id: 'vehicle:corvalis_ignis', brand: 'Corvalis', model: 'Ignis', class: 'super', price: 1_450_000, minLevel: 15, shop: true },
  { id: 'vehicle:kade_r6', brand: 'Kade', model: 'R6', class: 'motorcycle', price: 31_000, minLevel: 2, shop: true },
  { id: 'vehicle:atlas_courier', brand: 'Atlas', model: 'Courier', class: 'van', price: 32_000, minLevel: 1, shop: true },
  { id: 'vehicle:atlas_hauler', brand: 'Atlas', model: 'Hauler', class: 'truck', price: 96_000, minLevel: 5, shop: true },
  { id: 'vehicle:terra_mesa_4x4', brand: 'Terra', model: 'Mesa 4x4', class: 'offroad', price: 72_000, minLevel: 3, shop: true },
  { id: 'vehicle:kestrel_hummingbird', brand: 'Kestrel Aero', model: 'Hummingbird', class: 'helicopter', price: 1_900_000, minLevel: 20, shop: true },
  // Starter vehicle every new character receives; also sold.
  { id: 'vehicle:halden_civica_starter', brand: 'Halden', model: 'Civica (used)', class: 'compact', price: 4_500, minLevel: 1, shop: false },
];

/** Vehicle a new character starts with. */
export const STARTER_VEHICLE: VehicleId = 'vehicle:halden_civica_starter';

/** Content id of the model to render (the part after "vehicle:"). */
export function vehicleContentId(id: VehicleId): string {
  return id.slice('vehicle:'.length);
}

/** Share of the purchase price charged as the deductible to restore a destroyed insured vehicle. */
export const INSURANCE_DEDUCTIBLE_RATE = 0.05;
/** One-off insurance premium as a share of the price (charged when insuring an uninsured vehicle). */
export const INSURANCE_PREMIUM_RATE = 0.08;
