/**
 * Business types (online team). A business turns supplies into stock over real time on the
 * server; the owner buys supplies, buys upgrades and sells stock. Production is computed
 * server-side from timestamps (src/shared/services/rules.ts simulateBusiness), so it advances
 * while the owner is offline and cannot be sped up by a client. All names are invented.
 */

export type BusinessType = 'nightclub' | 'cargo_warehouse' | 'vehicle_workshop' | 'counterfeit_press';
export type BusinessUpgradeId = 'equipment' | 'staff' | 'security';

export interface BusinessUpgrade {
  id: BusinessUpgradeId;
  name: string;
  price: number;
  /** Multiplier on units produced per hour. */
  rateMultiplier: number;
  /** Multiplier on the sale value of each unit. */
  valueMultiplier: number;
}

export interface BusinessDef {
  type: BusinessType;
  name: string;
  /** What one unit of stock is, for UI. */
  unitName: string;
  /** Price of one unit of supplies ($). */
  supplyUnitPrice: number;
  supplyCapacity: number;
  /** Supplies consumed per unit of stock produced. */
  suppliesPerUnit: number;
  /** Base production rate (stock units per hour). */
  unitsPerHour: number;
  stockCapacity: number;
  /** Base sale value of one stock unit ($). */
  unitValue: number;
  upgrades: readonly BusinessUpgrade[];
}

export const BUSINESSES: Record<BusinessType, BusinessDef> = {
  nightclub: {
    type: 'nightclub', name: 'Nightclub', unitName: 'night of takings', supplyUnitPrice: 300, supplyCapacity: 100,
    suppliesPerUnit: 5, unitsPerHour: 6, stockCapacity: 60, unitValue: 2_600,
    upgrades: [
      { id: 'equipment', name: 'Sound & Light Rig', price: 425_000, rateMultiplier: 1.5, valueMultiplier: 1 },
      { id: 'staff', name: 'Headline DJ Residency', price: 310_000, rateMultiplier: 1, valueMultiplier: 1.3 },
      { id: 'security', name: 'Door Security', price: 120_000, rateMultiplier: 1, valueMultiplier: 1.05 },
    ],
  },
  cargo_warehouse: {
    type: 'cargo_warehouse', name: 'Cargo Warehouse', unitName: 'crate', supplyUnitPrice: 900, supplyCapacity: 60,
    suppliesPerUnit: 1, unitsPerHour: 4, stockCapacity: 48, unitValue: 2_100,
    upgrades: [
      { id: 'equipment', name: 'Forklift Fleet', price: 185_000, rateMultiplier: 1.5, valueMultiplier: 1 },
      { id: 'staff', name: 'Customs Fixer', price: 240_000, rateMultiplier: 1, valueMultiplier: 1.25 },
      { id: 'security', name: 'Perimeter Cameras', price: 95_000, rateMultiplier: 1, valueMultiplier: 1.05 },
    ],
  },
  vehicle_workshop: {
    type: 'vehicle_workshop', name: 'Vehicle Workshop', unitName: 'rebuilt car', supplyUnitPrice: 1_500, supplyCapacity: 40,
    suppliesPerUnit: 4, unitsPerHour: 1.5, stockCapacity: 10, unitValue: 9_800,
    upgrades: [
      { id: 'equipment', name: 'Paint Booth & Lifts', price: 260_000, rateMultiplier: 1.6, valueMultiplier: 1 },
      { id: 'staff', name: 'Master Mechanics', price: 210_000, rateMultiplier: 1, valueMultiplier: 1.3 },
      { id: 'security', name: 'Reinforced Doors', price: 80_000, rateMultiplier: 1, valueMultiplier: 1.05 },
    ],
  },
  counterfeit_press: {
    type: 'counterfeit_press', name: 'Print Works', unitName: 'pallet of notes', supplyUnitPrice: 650, supplyCapacity: 80,
    suppliesPerUnit: 2, unitsPerHour: 5, stockCapacity: 40, unitValue: 1_900,
    upgrades: [
      { id: 'equipment', name: 'Offset Presses', price: 330_000, rateMultiplier: 1.5, valueMultiplier: 1 },
      { id: 'staff', name: 'Engraver', price: 220_000, rateMultiplier: 1, valueMultiplier: 1.3 },
      { id: 'security', name: 'Lookouts', price: 70_000, rateMultiplier: 1, valueMultiplier: 1.05 },
    ],
  },
};
