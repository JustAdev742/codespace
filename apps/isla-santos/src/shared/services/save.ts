import { z } from 'zod';
import { DEFAULT_APPEARANCE, type CharacterAppearance } from '../../client/core/contracts';
import { AppearanceSchema } from '../net/protocol';
import type { LedgerLine } from './api';
import { STARTER_VEHICLE } from './catalogVehicles';
import type { BalancesDto, BusinessDto, InventoryDto, PropertyDto, VehicleDto } from './dto';

/**
 * Single-player save format (online team): one JSON document per save slot, persisted in
 * IndexedDB by src/client/net/save. The same DTO shapes as the server's, so UI code is the
 * same in both modes.
 *
 * Versioning: every document carries `version`. loadSave() runs the migrations in order from
 * the document's version to SAVE_VERSION, then validates the result with SaveSchema. A
 * document from a NEWER version is refused (never silently truncated), and a document that
 * fails validation is reported as corrupt so the caller can fall back to the slot's backup.
 *
 * History:
 *   v1  first local format: flat fields (name, cash, bank, xp, vehicles as catalogue ids,
 *       position as [x, y, z]); no properties, businesses, ledger or stats.
 *   v2  nested character/balances, full DTOs for vehicles, properties and businesses, a
 *       capped ledger, career stats, mission records and world state.
 */

export const SAVE_VERSION = 2;
/** Ledger lines kept in a save (oldest dropped first). */
export const LEDGER_CAP = 200;
/** Single-player starting money: the same as the server defaults (STARTING_CASH/BANK). */
export const SP_STARTING_BALANCES: Readonly<BalancesDto> = { cash: 2_500, bank: 12_500 };

export interface MissionRecord {
  completions: number;
  bestTimeS: number | null;
  lastCompletedAtMs: number | null;
}

export interface SaveWorldState {
  position: { x: number; y: number; z: number; heading: number } | null;
  health: number;
  armor: number;
  /** The game clock when saved (absent in saves made before it was kept). */
  clock?: { hours: number; day: number };
}

export interface SaveGame {
  version: typeof SAVE_VERSION;
  character: { id: string; name: string; appearance: CharacterAppearance; repXp: number; createdAtMs: number };
  balances: BalancesDto;
  /** Oldest first, at most LEDGER_CAP lines. */
  ledger: LedgerLine[];
  inventory: InventoryDto;
  vehicles: VehicleDto[];
  properties: PropertyDto[];
  businesses: BusinessDto[];
  stats: Record<string, number>;
  missions: Record<string, MissionRecord>;
  world: SaveWorldState;
  playTimeS: number;
  savedAtMs: number;
  /** Next local id for vehicles, properties and businesses. */
  nextId: number;
}

export class SaveError extends Error {
  constructor(
    readonly reason: 'corrupt' | 'too_new' | 'unknown_version',
    message: string,
  ) {
    super(message);
    this.name = 'SaveError';
  }
}

// --- schema (v2) -------------------------------------------------------------------------------

const Money = z.number().int().min(0).max(Number.MAX_SAFE_INTEGER);
const LocalId = z.string().regex(/^[0-9]{1,15}$/);
const Ms = z.number().min(0);

const VehicleSchema = z.object({
  id: LocalId,
  catalogueId: z.string().regex(/^vehicle:[a-z0-9_]{1,60}$/),
  plate: z.string().max(12),
  tuning: z.record(z.string(), z.unknown()),
  condition: z.number().min(0).max(1),
  state: z.enum(['stored', 'out', 'destroyed', 'impounded']),
  garagePropertyId: LocalId.nullable(),
  garageSlot: z.number().int().min(0).max(64),
  insured: z.boolean(),
  purchasePrice: Money,
  destroyedAtMs: Ms.nullable(),
});

const PropertySchema = z.object({ id: LocalId, propertyId: z.string().regex(/^property:[a-z0-9_]{1,60}$/), purchasePrice: Money, purchasedAtMs: Ms });

const BusinessSchema = z.object({
  id: LocalId,
  type: z.enum(['nightclub', 'cargo_warehouse', 'vehicle_workshop', 'counterfeit_press']),
  ownedPropertyId: LocalId,
  supplies: z.number().int().min(0),
  stock: z.number().int().min(0),
  upgrades: z.array(z.enum(['equipment', 'staff', 'security'])).max(3),
  lastProductionAtMs: Ms,
  totalEarned: Money,
});

const LedgerSchema = z.object({
  atMs: Ms,
  account: z.enum(['cash', 'bank']),
  amount: z.number().int(),
  reason: z.string().max(64),
  balanceAfter: z.number().int().nullable(),
});

const Counts = z.record(z.string(), z.number().int().min(0));

export const SaveSchema = z.object({
  version: z.literal(SAVE_VERSION),
  character: z.object({ id: LocalId, name: z.string().min(1).max(24), appearance: AppearanceSchema, repXp: z.number().int().min(0), createdAtMs: Ms }),
  balances: z.object({ cash: Money, bank: Money }),
  ledger: z.array(LedgerSchema).max(LEDGER_CAP),
  inventory: z.object({ weapons: z.array(z.string().max(48)).max(64), ammo: Counts, items: Counts }),
  vehicles: z.array(VehicleSchema).max(256),
  properties: z.array(PropertySchema).max(64),
  businesses: z.array(BusinessSchema).max(64),
  stats: z.record(z.string(), z.number()),
  missions: z.record(z.string(), z.object({ completions: z.number().int().min(0), bestTimeS: z.number().min(0).nullable(), lastCompletedAtMs: Ms.nullable() })),
  world: z.object({
    position: z.object({ x: z.number(), y: z.number(), z: z.number(), heading: z.number() }).nullable(),
    health: z.number().min(0).max(100),
    armor: z.number().min(0).max(100),
    clock: z.object({ hours: z.number().min(0).max(24), day: z.number().int().min(1) }).optional(),
  }),
  playTimeS: z.number().min(0),
  savedAtMs: Ms,
  nextId: z.number().int().min(1),
});

// --- creation ----------------------------------------------------------------------------------

/** Deterministic plate from a vehicle id (no Math.random in persisted data). */
export function plateFor(id: number): string {
  const letters = 'ABCDEFGHJKLMNPRSTUVWXYZ';
  let h = (id * 2654435761) >>> 0;
  let s = '';
  for (let i = 0; i < 3; i++) {
    s += letters[h % letters.length];
    h = Math.floor(h / letters.length);
  }
  return `${s} ${String(1000 + (id * 7919) % 9000).padStart(4, '0')}`;
}

export function newSave(opts: { name: string; appearance?: CharacterAppearance; nowMs: number; balances?: BalancesDto }): SaveGame {
  const starter: VehicleDto = {
    id: '2', catalogueId: STARTER_VEHICLE, plate: plateFor(2), tuning: {}, condition: 1, state: 'stored',
    garagePropertyId: null, garageSlot: 0, insured: false, purchasePrice: 0, destroyedAtMs: null,
  };
  const balances = { ...(opts.balances ?? SP_STARTING_BALANCES) };
  return {
    version: SAVE_VERSION,
    character: { id: '1', name: opts.name, appearance: structuredClone(opts.appearance ?? DEFAULT_APPEARANCE), repXp: 0, createdAtMs: opts.nowMs },
    balances,
    ledger: [
      { atMs: opts.nowMs, account: 'cash', amount: balances.cash, reason: 'grant.starting', balanceAfter: balances.cash },
      { atMs: opts.nowMs, account: 'bank', amount: balances.bank, reason: 'grant.starting', balanceAfter: balances.bank },
    ],
    inventory: { weapons: [], ammo: {}, items: {} },
    vehicles: [starter],
    properties: [],
    businesses: [],
    stats: {},
    missions: {},
    world: { position: null, health: 100, armor: 0 },
    playTimeS: 0,
    savedAtMs: opts.nowMs,
    nextId: 3,
  };
}

// --- migrations --------------------------------------------------------------------------------

type Doc = Record<string, unknown>;

/** Migration from version `from` to `from + 1`. Pure: returns a new document. */
interface Migration {
  from: number;
  migrate(doc: Doc): Doc;
}

const num = (v: unknown, d = 0): number => (typeof v === 'number' && Number.isFinite(v) ? v : d);
const str = (v: unknown, d: string): string => (typeof v === 'string' && v.length > 0 ? v : d);

export const MIGRATIONS: readonly Migration[] = [
  {
    // v1 -> v2: nest identity and money, turn vehicle ids into vehicle records in street/no
    // slots (first one parked on the street, the rest stored as before), start a ledger with
    // the carried-over balances, add stats/missions/world.
    from: 1,
    migrate(doc) {
      const now = num(doc.savedAtMs, 0);
      const cash = Math.max(0, Math.floor(num(doc.cash)));
      const bank = Math.max(0, Math.floor(num(doc.bank)));
      const ids = Array.isArray(doc.vehicles) ? doc.vehicles.filter((v): v is string => typeof v === 'string') : [];
      let nextId = 2;
      const vehicles = ids.map((catalogueId, i) => {
        const id = nextId++;
        return {
          id: String(id), catalogueId, plate: plateFor(id), tuning: {}, condition: 1, state: 'stored',
          garagePropertyId: null, garageSlot: i, insured: false, purchasePrice: 0, destroyedAtMs: null,
        };
      });
      const pos = Array.isArray(doc.position) && doc.position.length === 3 && doc.position.every((v) => typeof v === 'number') ? (doc.position as number[]) : null;
      return {
        version: 2,
        character: { id: '1', name: str(doc.name, 'Player'), appearance: doc.appearance ?? structuredClone(DEFAULT_APPEARANCE), repXp: Math.max(0, Math.floor(num(doc.xp))), createdAtMs: now },
        balances: { cash, bank },
        ledger: [
          { atMs: now, account: 'cash', amount: cash, reason: 'migration.v1', balanceAfter: cash },
          { atMs: now, account: 'bank', amount: bank, reason: 'migration.v1', balanceAfter: bank },
        ],
        inventory: { weapons: [], ammo: {}, items: {} },
        vehicles,
        properties: [],
        businesses: [],
        stats: {},
        missions: {},
        world: { position: pos ? { x: pos[0], y: pos[1], z: pos[2], heading: 0 } : null, health: 100, armor: 0 },
        playTimeS: Math.max(0, num(doc.playTimeS)),
        savedAtMs: now,
        nextId,
      };
    },
  },
];

/**
 * Parse and upgrade a stored document to the current SaveGame. Throws SaveError when the
 * document is from a newer version of the game, has no known version, or is corrupt.
 */
export function loadSave(raw: unknown): SaveGame {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw new SaveError('corrupt', 'save is not an object');
  let doc = raw as Doc;
  const v0 = doc.version;
  if (typeof v0 !== 'number' || !Number.isInteger(v0) || v0 < 1) throw new SaveError('unknown_version', `save has no valid version (${String(v0)})`);
  let version: number = v0;
  if (version > SAVE_VERSION) throw new SaveError('too_new', `save version ${version} is newer than this game (${SAVE_VERSION})`);
  while (version < SAVE_VERSION) {
    const m = MIGRATIONS.find((x) => x.from === version);
    if (!m) throw new SaveError('unknown_version', `no migration from save version ${version}`);
    doc = m.migrate(doc);
    version = doc.version as number;
  }
  const r = SaveSchema.safeParse(doc);
  if (!r.success) {
    const i = r.error.issues[0];
    throw new SaveError('corrupt', `save does not validate: ${i ? `${i.path.join('.')}: ${i.message}` : 'invalid'}`);
  }
  return r.data as SaveGame;
}
