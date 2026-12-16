import type { CharacterAppearance } from '../../client/core/contracts';
import type { BusinessDef, BusinessUpgradeId } from './catalogBusinesses';
import type { VehicleMods } from './catalogMods';
import type { PropertyListing } from './catalogProperties';
import type { BalancesDto, BusinessDto, InventoryDto, PropertyDto, VehicleDto } from './dto';

/**
 * Game service contracts (online team). Every gameplay and UI system talks to these
 * interfaces, never to a backend directly. Two implementations exist for each:
 *
 * - single-player (src/client/net/services/local.ts): the rules run in the browser on a
 *   save game persisted in IndexedDB (src/client/net/save), with save slots, autosave and a
 *   versioned save format (src/shared/services/save.ts);
 * - online (src/client/net/services/online.ts): every change is an RPC to the authoritative
 *   server, which validates it against the same catalogue and rules; the client only caches
 *   what the server answered.
 *
 * registerServices() (src/client/net/index.ts) provides one set as tokens
 * (src/client/net/services/tokens.ts) in every game mode, plus WalletToken for the HUD.
 *
 * Conventions: money is whole dollars; ids are strings (database ids online, local counters
 * in single-player); synchronous getters return the last known state (cheap, safe to call
 * every frame); async methods change state and reject with ServiceError on refusal.
 */

/** Where a payment comes from; 'auto' takes cash first and the rest from the bank. */
export type PaySource = 'cash' | 'bank' | 'auto';

/** Error codes are the server's (src/shared/net/protocol.ts ErrorCode) in both backends. */
export class ServiceError extends Error {
  constructor(
    readonly code: string,
    message: string,
    readonly details?: Record<string, unknown>,
  ) {
    super(message);
    this.name = 'ServiceError';
  }
}

export function isServiceError(e: unknown, code?: string): e is ServiceError {
  return e instanceof ServiceError && (code === undefined || e.code === code);
}

/** Change listener; returns an unsubscribe function. */
export type Unsubscribe = () => void;

// --- economy ---------------------------------------------------------------------------------

export interface LedgerLine {
  atMs: number;
  account: 'cash' | 'bank';
  /** Signed change in dollars. */
  amount: number;
  /** Ledger reason, e.g. 'purchase.vehicle', 'mission.payout', 'wallet.transfer'. */
  reason: string;
  /** Balance of `account` after the line, when known. */
  balanceAfter: number | null;
}

export type PurchaseRequest =
  | { kind: 'vehicle'; id: string; pay?: PaySource }
  | { kind: 'property'; id: string; pay?: PaySource }
  | { kind: 'weapon'; id: string; pay?: PaySource }
  | { kind: 'ammo'; id: string; packs: number; pay?: PaySource }
  | { kind: 'item'; id: string; quantity: number; pay?: PaySource };

export interface PurchaseResult {
  kind: PurchaseRequest['kind'];
  id: string;
  price: number;
  balances: BalancesDto;
  /** True when an online retry was answered with the first result (nothing charged twice). */
  replayed: boolean;
  vehicle?: VehicleDto;
  property?: PropertyDto;
  business?: BusinessDto | null;
  /** Ammunition or item count after the purchase. */
  quantity?: number;
}

/** A finished mission. Online the server measures the time itself from its own records. */
export interface MissionPayoutRequest {
  missionId: string;
  /** Online: the attempt id from mission.start (required). */
  attemptId?: string;
  /** Single-player: measured duration (s). Ignored online. */
  elapsedS?: number;
}

export interface PayoutResult {
  missionId: string;
  cash: number;
  bonus: number;
  xp: number;
  repLevel: number;
  levelsGained: number;
  balances: BalancesDto;
}

export interface EconomyService {
  readonly backend: 'local' | 'online';
  /** Last known balances (what the HUD shows). */
  balances(): BalancesDto;
  subscribe(fn: (b: BalancesDto) => void): Unsubscribe;
  refresh(): Promise<BalancesDto>;
  /** Most recent ledger lines, newest first. */
  history(limit?: number): Promise<LedgerLine[]>;
  /** Cash -> bank. */
  deposit(amount: number): Promise<BalancesDto>;
  /** Bank -> cash. */
  withdraw(amount: number): Promise<BalancesDto>;
  purchase(req: PurchaseRequest): Promise<PurchaseResult>;
  payout(req: MissionPayoutRequest): Promise<PayoutResult>;
}

// --- inventory -------------------------------------------------------------------------------

export interface ItemUseResult {
  itemId: string;
  /** Units left. */
  left: number;
  /** Vitals after the effect. */
  health: number;
  armor: number;
}

export interface InventoryService {
  inventory(): InventoryDto;
  subscribe(fn: (inv: InventoryDto) => void): Unsubscribe;
  refresh(): Promise<InventoryDto>;
  hasWeapon(weaponId: string): boolean;
  ammo(ammoId: string): number;
  count(itemId: string): number;
  /** Consume one item; `vitals` are the player's current ones (single-player). */
  use(itemId: string, vitals?: { health: number; armor: number }): Promise<ItemUseResult>;
}

// --- garage ----------------------------------------------------------------------------------

export interface GarageSpace {
  /** Owned property id, or null for the street parking every character has. */
  ownedPropertyId: string | null;
  name: string;
  slots: number;
  used: number;
}

export interface GarageCapacity {
  total: number;
  used: number;
  spaces: GarageSpace[];
}

export interface VehicleChange {
  vehicle: VehicleDto;
  /** Amount paid (0 when free). */
  price: number;
  balances: BalancesDto;
}

export interface GarageService {
  vehicles(): VehicleDto[];
  subscribe(fn: (v: VehicleDto[]) => void): Unsubscribe;
  refresh(): Promise<VehicleDto[]>;
  capacity(): GarageCapacity;
  /** Bring a stored vehicle out; online the server spawns it and returns its net id. */
  retrieve(vehicleId: string): Promise<{ vehicle: VehicleDto; netId: string | null }>;
  /** Send the vehicle that is out back to its slot (single-player: with its condition). */
  store(vehicleId?: string, condition?: number): Promise<VehicleDto>;
  /** Cosmetic modifications (src/shared/services/catalogMods.ts). */
  customise(vehicleId: string, mods: VehicleMods, pay?: PaySource): Promise<VehicleChange>;
  /** Price to repair now, or null when there is nothing to repair. */
  repairQuote(vehicleId: string): number | null;
  repair(vehicleId: string, pay?: PaySource): Promise<VehicleChange>;
  insure(vehicleId: string, pay?: PaySource): Promise<VehicleChange>;
  /** Restore a destroyed, insured vehicle for the deductible. */
  claim(vehicleId: string, pay?: PaySource): Promise<VehicleChange>;
}

// --- property --------------------------------------------------------------------------------

export type OfferStatus = 'owned' | 'available' | 'locked' | 'limit' | 'unaffordable';

export interface PropertyOffer {
  listing: PropertyListing;
  status: OfferStatus;
  /** The owned instance when status is 'owned'. */
  owned: PropertyDto | null;
  /** Why it cannot be bought (locked, limit, unaffordable). */
  reason: string | null;
}

export interface SpawnChoice {
  ownedPropertyId: string;
  propertyId: string;
  name: string;
  x: number;
  z: number;
}

export interface PropertyService {
  owned(): PropertyDto[];
  subscribe(fn: (p: PropertyDto[]) => void): Unsubscribe;
  refresh(): Promise<PropertyDto[]>;
  /** Every listing with what the character can do about it now. */
  offers(): PropertyOffer[];
  buy(propertyId: string, pay?: PaySource): Promise<PurchaseResult>;
  /** Sell an owned property back (PROPERTY_RESALE_RATE of the price, paid in cash). */
  sell(ownedPropertyId: string): Promise<{ propertyId: string; refund: number; balances: BalancesDto }>;
  /** Owned properties the player can spawn at. */
  spawnPoints(): SpawnChoice[];
  /** Vehicles the character can keep: street parking plus every owned garage. */
  garageCapacity(): number;
}

// --- business --------------------------------------------------------------------------------

export interface BusinessStatus extends BusinessDto {
  name: string;
  def: BusinessDef;
  /** Production advanced to now with the shared rules (display only online). */
  projected: { supplies: number; stock: number; saleValue: number; unitsPerHour: number };
}

export interface BusinessService {
  list(): BusinessStatus[];
  subscribe(fn: (b: BusinessStatus[]) => void): Unsubscribe;
  refresh(): Promise<BusinessStatus[]>;
  status(businessId: string): BusinessStatus | null;
  buySupplies(businessId: string, units: number, pay?: PaySource): Promise<{ business: BusinessDto; price: number; balances: BalancesDto }>;
  upgrade(businessId: string, upgradeId: BusinessUpgradeId, pay?: PaySource): Promise<{ business: BusinessDto; price: number; balances: BalancesDto }>;
  sellStock(businessId: string): Promise<{ business: BusinessDto; units: number; payout: number; xp: number; repLevel: number; balances: BalancesDto }>;
}

// --- progression -----------------------------------------------------------------------------

export interface ProgressionView {
  level: number;
  xp: number;
  /** Total XP at the start of the current level and at the next one. */
  levelXp: number;
  nextLevelXp: number;
  /** 0..1 through the current level. */
  progress: number;
}

export interface Unlock {
  kind: 'vehicle' | 'weapon' | 'property' | 'mission' | 'mod';
  id: string;
  name: string;
  minLevel: number;
}

export interface ProgressionService {
  view(): ProgressionView;
  subscribe(fn: (v: ProgressionView) => void): Unsubscribe;
  refresh(): Promise<ProgressionView>;
  /** Everything unlocked at exactly `level` (default: the next level). */
  unlocksAt(level?: number): Unlock[];
  /** Numeric career stats (kills, deaths, missions...). */
  stats(): Record<string, number>;
  /** Count a stat (single-player; online the server records its own stats). */
  recordStat(key: string, delta?: number): void;
}

// --- profile ---------------------------------------------------------------------------------

export interface CharacterSummary {
  id: string;
  name: string;
  appearance: CharacterAppearance;
  repLevel: number;
  /** ms since epoch, or null if never played. */
  lastPlayedAtMs: number | null;
}

export interface ProfileService {
  /** The character being played, or null before one is chosen/created. */
  active(): CharacterSummary | null;
  subscribe(fn: (c: CharacterSummary | null) => void): Unsubscribe;
  characters(): Promise<CharacterSummary[]>;
  create(name: string, appearance: CharacterAppearance): Promise<CharacterSummary>;
  /** Play as another character (online: takes effect on the next connection). */
  select(characterId: string): Promise<CharacterSummary>;
  setAppearance(appearance: CharacterAppearance): Promise<CharacterSummary>;
}

// --- saves -----------------------------------------------------------------------------------

export interface SaveSlotInfo {
  slot: string;
  label: string;
  /** ms since epoch of the last write. */
  savedAtMs: number;
  characterName: string;
  repLevel: number;
  cash: number;
  bank: number;
  playTimeS: number;
  /** Written by the autosave rather than by the player. */
  auto: boolean;
}

export interface SaveService {
  readonly backend: 'local' | 'online';
  /** Slot currently loaded. */
  current(): string | null;
  slots(): Promise<SaveSlotInfo[]>;
  /** Write the current game (default: the current slot). Online: the server saves continuously. */
  save(slot?: string): Promise<SaveSlotInfo>;
  /** Load a slot (online: play the character with that id). */
  load(slot: string): Promise<void>;
  remove(slot: string): Promise<void>;
  /** Autosave interval in seconds; 0 disables it. */
  autosaveIntervalS: number;
  /** ms since epoch of the last successful save, or null. */
  lastSavedAtMs(): number | null;
}
