import type { BusinessType, BusinessUpgradeId } from './catalogBusinesses';

/**
 * Plain-JSON shapes of persisted player state as the server returns it (HTTP API, RPC
 * results, idempotent replays). Times are milliseconds since the epoch, money is whole
 * dollars, ids are decimal strings. Shared so the client can type what it receives.
 */

export type VehicleStateDto = 'stored' | 'out' | 'destroyed' | 'impounded';

export interface VehicleDto {
  id: string;
  catalogueId: string;
  plate: string;
  tuning: Record<string, unknown>;
  /** 1 = pristine .. 0 = wrecked. */
  condition: number;
  state: VehicleStateDto;
  /** Owned property (garage) id, or null for street parking. */
  garagePropertyId: string | null;
  garageSlot: number;
  insured: boolean;
  purchasePrice: number;
  destroyedAtMs: number | null;
}

export interface PropertyDto {
  id: string;
  propertyId: string;
  purchasePrice: number;
  purchasedAtMs: number;
}

export interface BusinessDto {
  id: string;
  type: BusinessType;
  ownedPropertyId: string;
  supplies: number;
  stock: number;
  upgrades: BusinessUpgradeId[];
  /** Production has been computed up to this time. */
  lastProductionAtMs: number;
  totalEarned: number;
}

export interface BalancesDto {
  cash: number;
  bank: number;
}

export interface InventoryDto {
  weapons: string[];
  ammo: Record<string, number>;
  items: Record<string, number>;
}
