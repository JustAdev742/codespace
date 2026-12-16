import { z } from 'zod';
import type { BalancesDto, BusinessDto, InventoryDto, PropertyDto, VehicleDto } from '../services/dto';
import { DbId, U32, type SessionType } from './protocol';

/**
 * Game RPC catalogue (protocol v2): every method a client may call over the socket with
 * MsgType.Rpc { id, m, idem?, p? }, its parameter schema and whether it needs an idempotency
 * key. The server validates `p` against these schemas (unknown keys are refused) and answers
 * MsgType.RpcResult { id, ok, r | e }. Shared so the client can type its calls and results.
 *
 * Rules the server applies to every method (src/server/services/rpc.ts):
 * - the character is the one bound to the connection, never a client-sent id;
 * - prices, payouts and limits come from the server catalogue (src/shared/services); no
 *   method accepts an amount the player is paid or a price;
 * - `idem: true` methods move money or ownership: a request without `idem` is refused
 *   (idempotency_required), a retry with the same key returns the first result without
 *   charging again, and the same key with different parameters is idempotency_mismatch.
 */

const Pay = z.enum(['cash', 'bank', 'auto']).optional();
const VehicleCat = z.string().regex(/^vehicle:[a-z0-9_]{1,60}$/);
const PropertyCat = z.string().regex(/^property:[a-z0-9_]{1,60}$/);
const WeaponCat = z.string().regex(/^weapon:[a-z0-9_]{1,40}$/);
const AmmoCat = z.string().regex(/^ammo:[a-z0-9_]{1,40}$/);
const ItemCat = z.string().regex(/^item:[a-z0-9_]{1,40}$/);
const MissionCat = z.string().regex(/^mission:[a-z0-9_]{1,60}$/);
const ModId = z.string().regex(/^[a-z]{1,12}:[a-z0-9_]{1,40}$/);
const Uuid = z.string().regex(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i);
const Empty = z.strictObject({});

export const RPC_METHODS = {
  /** Everything the HUD and menus need about the playing character. */
  'character.state': { params: Empty, idem: false },
  /** Move money between own cash and bank (an ATM / banking app). */
  'wallet.deposit': { params: z.strictObject({ amount: z.number().int().min(1).max(1_000_000_000) }), idem: true },
  'wallet.withdraw': { params: z.strictObject({ amount: z.number().int().min(1).max(1_000_000_000) }), idem: true },
  'shop.buyVehicle': { params: z.strictObject({ vehicleId: VehicleCat, pay: Pay }), idem: true },
  'shop.buyProperty': { params: z.strictObject({ propertyId: PropertyCat, pay: Pay }), idem: true },
  /** Sell an owned property back (PROPERTY_RESALE_RATE of what was paid, in cash). */
  'shop.sellProperty': { params: z.strictObject({ ownedPropertyId: DbId }), idem: true },
  'shop.buyWeapon': { params: z.strictObject({ weaponId: WeaponCat, pay: Pay }), idem: true },
  'shop.buyAmmo': { params: z.strictObject({ ammoId: AmmoCat, packs: z.number().int().min(1).max(100), pay: Pay }), idem: true },
  'shop.buyItem': { params: z.strictObject({ itemId: ItemCat, quantity: z.number().int().min(1).max(100), pay: Pay }), idem: true },
  /** Consume one item (snack, trauma kit, armor vest); the server applies its effect. */
  'item.use': { params: z.strictObject({ itemId: ItemCat }), idem: true },
  'garage.list': { params: Empty, idem: false },
  /** Bring a stored personal vehicle out next to the player (one out per character). */
  'garage.retrieve': { params: z.strictObject({ vehicleId: DbId }), idem: false },
  /** Send the player's personal vehicle back to its garage slot (keeps its condition). */
  'garage.store': { params: Empty, idem: false },
  'garage.repair': { params: z.strictObject({ vehicleId: DbId, pay: Pay }), idem: true },
  'garage.insure': { params: z.strictObject({ vehicleId: DbId, pay: Pay }), idem: true },
  /** Restore a destroyed, insured vehicle for the deductible. */
  'garage.claim': { params: z.strictObject({ vehicleId: DbId, pay: Pay }), idem: true },
  /** Fit cosmetic modifications (src/shared/services/catalogMods.ts): slot -> option id. */
  'garage.customise': {
    params: z.strictObject({
      vehicleId: DbId,
      mods: z.strictObject({ paint: ModId.optional(), wheels: ModId.optional(), tint: ModId.optional(), plate: ModId.optional() }),
      pay: Pay,
    }),
    idem: true,
  },
  /** Enter a session vehicle by net id; seat 0 = driver (personal vehicles: owner only). */
  'vehicle.enter': { params: z.strictObject({ netId: U32, seat: z.number().int().min(0).max(15).optional() }), idem: false },
  'vehicle.exit': { params: Empty, idem: false },
  'mission.list': { params: Empty, idem: false },
  'mission.start': { params: z.strictObject({ missionId: MissionCat }), idem: false },
  /** Ask to be paid: the server checks its own record of the attempt (no amounts here). */
  'mission.complete': { params: z.strictObject({ attemptId: Uuid }), idem: false },
  'mission.abandon': { params: z.strictObject({ attemptId: Uuid }), idem: false },
  'business.list': { params: Empty, idem: false },
  'business.buySupplies': { params: z.strictObject({ businessId: DbId, units: z.number().int().min(1).max(10_000), pay: Pay }), idem: true },
  'business.sell': { params: z.strictObject({ businessId: DbId }), idem: true },
  'business.upgrade': { params: z.strictObject({ businessId: DbId, upgradeId: z.enum(['equipment', 'staff', 'security']), pay: Pay }), idem: true },
  'session.info': { params: Empty, idem: false },
  /** Invite an account (friends only) to the caller's current session. */
  'session.invite': { params: z.strictObject({ accountId: DbId }), idem: false },
  'session.invites': { params: Empty, idem: false },
  /** Respawn now if dead and the minimum wait has passed (otherwise it happens automatically). */
  'player.respawn': { params: Empty, idem: false },
} as const;

export type RpcMethod = keyof typeof RPC_METHODS;
export type RpcParams<M extends RpcMethod> = z.infer<(typeof RPC_METHODS)[M]['params']>;

export function isRpcMethod(m: string): m is RpcMethod {
  return Object.hasOwn(RPC_METHODS, m);
}

// --- result shapes (plain JSON) -------------------------------------------------------------

export interface MoneyResult<T> {
  result: T;
  balances: BalancesDto;
  /** True when this answered a retry of an already-applied request. */
  replayed: boolean;
}

export interface CharacterState {
  character: { id: string; name: string; repXp: number; repLevel: number; nextLevelXp: number };
  /** Career stats the server records (kills, deaths...). */
  stats: Record<string, number>;
  balances: BalancesDto;
  inventory: InventoryDto;
  vehicles: VehicleDto[];
  properties: PropertyDto[];
  businesses: BusinessDto[];
  health: number;
  armor: number;
  activeMission: { attemptId: string; missionId: string; checkpointsReached: number; startedAtMs: number } | null;
}

export interface SessionInfo {
  sessionId: string;
  type: SessionType;
  code: string | null;
  capacity: number;
  ownerAccountId: string | null;
  players: number;
}

/** Event kinds (MsgType.Event `k`) and their payloads `d`. Clients ignore unknown kinds. */
export const EventKind = {
  /** { inviteId, fromAccountId, fromName, sessionId, expiresAt } */
  Invite: 'invite',
  /** To everyone: { victim, killer: entity | null, weapon: string | null, cause } */
  Death: 'death',
  /** To the respawned player: { spawnId, name }; a Correction (reason respawn) carries the position. */
  Respawn: 'respawn',
  /** To the victim: { by: entity | null, amount, health, armor, cause } */
  Damage: 'damage',
  /** To the shooter: { target, amount, killed, headshot } */
  Hit: 'hit',
  /** To the player: { attemptId, index, total, label } */
  MissionCheckpoint: 'mission.checkpoint',
  /** To everyone: { netId } */
  VehicleDestroyed: 'vehicle.destroyed',
  /** To players within 300 m of the shooter: { by: entity, w: weapon id, o: [x,y,z], d: [x,y,z] } */
  Shot: 'shot',
  /** To everyone: { accountId, id } */
  SessionOwner: 'session.owner',
  /** To everyone: { reason } before the server closes the connection (code 1012). */
  Shutdown: 'server.shutdown',
} as const;
export type EventKindValue = (typeof EventKind)[keyof typeof EventKind];

/** Item shapes some results reuse. */
export type { BalancesDto, BusinessDto, InventoryDto, PropertyDto, VehicleDto };
