import { AMMO, ITEMS, WEAPONS, type AmmoId, type AmmoListing, type ItemId, type ItemListing, type WeaponId, type WeaponListing } from './catalogWeapons';
import { BUSINESSES, type BusinessDef, type BusinessType } from './catalogBusinesses';
import { MISSIONS, type MissionDef, type MissionId } from './catalogMissions';
import { PROPERTIES, type PropertyId, type PropertyListing } from './catalogProperties';
import { VEHICLES, VEHICLE_CLASSES, type VehicleClassLimits, type VehicleId, type VehicleListing } from './catalogVehicles';

/**
 * Catalogue index: typed lookups over every price/catalogue table. The server resolves every
 * purchase through these functions (never from client-sent prices); the client uses the same
 * data for shop UI. Ids are namespaced strings: vehicle:, weapon:, ammo:, item:, property:,
 * mission:. Lookups return undefined for unknown ids so callers reject them explicitly.
 */

export * from './catalogBusinesses';
export * from './catalogMissions';
export * from './catalogMovement';
export * from './catalogProperties';
export * from './catalogSpawns';
export * from './catalogVehicles';
export * from './catalogWeapons';

function index<T extends { id: string }>(rows: readonly T[]): ReadonlyMap<string, T> {
  const m = new Map<string, T>();
  for (const r of rows) {
    if (m.has(r.id)) throw new Error(`[catalog] duplicate id ${r.id}`);
    m.set(r.id, r);
  }
  return m;
}

const vehicles = index(VEHICLES);
const weapons = index(WEAPONS);
const ammo = index(AMMO);
const items = index(ITEMS);
const properties = index(PROPERTIES);
const missions = index(MISSIONS);

export const catalog = {
  vehicle: (id: string): VehicleListing | undefined => vehicles.get(id),
  vehicleLimits: (id: string): VehicleClassLimits | undefined => {
    const v = vehicles.get(id);
    return v ? VEHICLE_CLASSES[v.class] : undefined;
  },
  weapon: (id: string): WeaponListing | undefined => weapons.get(id),
  ammo: (id: string): AmmoListing | undefined => ammo.get(id),
  item: (id: string): ItemListing | undefined => items.get(id),
  property: (id: string): PropertyListing | undefined => properties.get(id),
  business: (type: string): BusinessDef | undefined => (type in BUSINESSES ? BUSINESSES[type as BusinessType] : undefined),
  mission: (id: string): MissionDef | undefined => missions.get(id),
} as const;

export type CatalogId = VehicleId | WeaponId | AmmoId | ItemId | PropertyId | MissionId;
