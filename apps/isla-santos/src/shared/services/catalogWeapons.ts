/**
 * Weapons, ammunition and consumable items (online team). Prices are server-authoritative;
 * damage, fire interval and range are the limits the server uses to validate shots. All
 * weapon names are invented for Isla Santos.
 */

export type WeaponId = `weapon:${string}`;
export type AmmoId = `ammo:${string}`;
export type ItemId = `item:${string}`;

export type WeaponCategory = 'melee' | 'pistol' | 'smg' | 'shotgun' | 'rifle' | 'sniper';

export interface WeaponListing {
  id: WeaponId;
  name: string;
  category: WeaponCategory;
  price: number;
  minLevel: number;
  /** Ammunition type, null for melee. */
  ammo: AmmoId | null;
  /** Rounds given with the purchase. */
  includedRounds: number;
  /** Damage per hit (health points; players have 100 health and up to 100 armor). */
  damage: number;
  headshotMultiplier: number;
  /** Minimum time between shots (ms). */
  fireIntervalMs: number;
  /** Pellets per shot (shotguns). */
  pellets: number;
  /** Maximum effective range (m); hits beyond are rejected. */
  range: number;
}

export const WEAPONS: readonly WeaponListing[] = [
  { id: 'weapon:sap', name: 'Leather Sap', category: 'melee', price: 150, minLevel: 1, ammo: null, includedRounds: 0, damage: 18, headshotMultiplier: 1, fireIntervalMs: 600, pellets: 1, range: 2.5 },
  { id: 'weapon:viper_9mm', name: 'Viper 9mm', category: 'pistol', price: 1_200, minLevel: 1, ammo: 'ammo:9mm', includedRounds: 48, damage: 22, headshotMultiplier: 2, fireIntervalMs: 160, pellets: 1, range: 60 },
  { id: 'weapon:warden_45', name: 'Warden .45', category: 'pistol', price: 3_400, minLevel: 4, ammo: 'ammo:45acp', includedRounds: 28, damage: 34, headshotMultiplier: 2, fireIntervalMs: 320, pellets: 1, range: 70 },
  { id: 'weapon:hornet_smg', name: 'Hornet SMG', category: 'smg', price: 8_900, minLevel: 6, ammo: 'ammo:9mm', includedRounds: 120, damage: 17, headshotMultiplier: 1.6, fireIntervalMs: 75, pellets: 1, range: 55 },
  { id: 'weapon:breaker_12', name: 'Breaker 12', category: 'shotgun', price: 6_500, minLevel: 5, ammo: 'ammo:12g', includedRounds: 24, damage: 11, headshotMultiplier: 1.3, fireIntervalMs: 850, pellets: 8, range: 25 },
  { id: 'weapon:tern_ar', name: 'Tern AR-7', category: 'rifle', price: 17_500, minLevel: 10, ammo: 'ammo:556', includedRounds: 150, damage: 26, headshotMultiplier: 2, fireIntervalMs: 110, pellets: 1, range: 160 },
  { id: 'weapon:longreach_308', name: 'Longreach .308', category: 'sniper', price: 42_000, minLevel: 16, ammo: 'ammo:308', includedRounds: 20, damage: 95, headshotMultiplier: 3, fireIntervalMs: 1400, pellets: 1, range: 600 },
];

export interface AmmoListing {
  id: AmmoId;
  name: string;
  packSize: number;
  packPrice: number;
  /** Most rounds a character can carry. */
  max: number;
}

export const AMMO: readonly AmmoListing[] = [
  { id: 'ammo:9mm', name: '9mm rounds', packSize: 48, packPrice: 120, max: 960 },
  { id: 'ammo:45acp', name: '.45 ACP rounds', packSize: 28, packPrice: 140, max: 560 },
  { id: 'ammo:12g', name: '12 gauge shells', packSize: 16, packPrice: 160, max: 240 },
  { id: 'ammo:556', name: '5.56 rounds', packSize: 60, packPrice: 300, max: 1200 },
  { id: 'ammo:308', name: '.308 rounds', packSize: 10, packPrice: 400, max: 120 },
];

export interface ItemListing {
  id: ItemId;
  name: string;
  price: number;
  /** Most units a character can carry. */
  max: number;
  /** Effect when used. */
  effect: { health?: number; armor?: number };
}

export const ITEMS: readonly ItemListing[] = [
  { id: 'item:plantain_chips', name: 'Plantain Chips', price: 15, max: 15, effect: { health: 15 } },
  { id: 'item:guava_soda', name: 'Guava Soda', price: 25, max: 10, effect: { health: 30 } },
  { id: 'item:trauma_kit', name: 'Trauma Kit', price: 350, max: 5, effect: { health: 100 } },
  { id: 'item:light_vest', name: 'Light Body Armor', price: 600, max: 5, effect: { armor: 50 } },
  { id: 'item:heavy_vest', name: 'Heavy Body Armor', price: 1_500, max: 3, effect: { armor: 100 } },
];

export const MAX_HEALTH = 100;
export const MAX_ARMOR = 100;
