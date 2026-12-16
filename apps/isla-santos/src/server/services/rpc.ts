import type { RpcRequest, RpcResult } from '../../shared/net/protocol';
import {
  RPC_METHODS, isRpcMethod,
  type CharacterState, type MoneyResult, type RpcMethod, type RpcParams, type SessionInfo, type VehicleDto,
} from '../../shared/net/rpc';
import { MISSIONS, catalog } from '../../shared/services/catalog';
import { xpForLevel } from '../../shared/services/rules';
import type { BucketSpec } from '../config';
import type { Db } from '../db/db';
import { getCharacter } from '../db/repo/characters';
import { consumeItem } from '../db/repo/inventory';
import { runIdempotent } from '../db/repo/rpcResults';
import { ErrorCode, GameError, isUnavailableError } from '../errors';
import type { Log } from '../log';
import type { ServerMetrics } from '../metrics';
import type { RateLimiter } from '../redis/rateLimit';
import type { Economy, EconomyResult } from './economy';
import type { MissionService } from './missions';

/**
 * Request/response RPC over the game socket (MsgType.Rpc -> MsgType.RpcResult).
 *
 * Every request is checked here before a handler runs: the method must exist in the shared
 * catalogue (src/shared/net/rpc.ts), its parameters must match the method's strict schema,
 * methods that move money or ownership must carry an idempotency key, and the account's RPC
 * token bucket (RL_RPC_ACCOUNT, cluster-wide through Redis) must allow it. Requests of one
 * character run strictly one after another in arrival order (serialize()), and so do the
 * game's own database writes for that character (mission checkpoints), so a "complete"
 * always sees the checkpoints reached before it.
 *
 * Idempotency: money/ownership methods go through the ledger (key "<character>:<method>:
 * <idem>"); item.use goes through rpc_results. A retry returns the first result with
 * replayed = true and changes nothing.
 *
 * Handlers that touch the live session (vehicles, health, respawn, invites) do it through
 * RpcPlayer, implemented by the game server for the calling connection.
 */

/** What the game server exposes about the calling player. */
export interface RpcPlayer {
  readonly accountId: string;
  readonly characterId: string;
  readonly name: string;
  /** Current session id, or null in the lobby. */
  readonly sessionId: string | null;
  vitals(): { health: number; armor: number };
  /** Throws unless the player is in a session and alive (checked before consuming an item). */
  assertAlive(): void;
  /** Apply a consumable's effect to the live player (no effect if it died meanwhile). */
  applyItem(effect: { health?: number; armor?: number }): { health: number; armor: number };
  retrieveVehicle(vehicleId: string): Promise<{ netId: string; vehicle: VehicleDto }>;
  storeVehicle(): Promise<{ vehicle: VehicleDto }>;
  /** Server-side condition (0..1) of the vehicle if it is out in the caller's session. */
  liveVehicleCondition(vehicleId: string): number | null;
  /** The vehicle was repaired: clear its live damage. */
  vehicleRepaired(vehicleId: string): void;
  enterVehicle(netId: number, seat: number | undefined): { netId: string; seat: number };
  exitVehicle(): void;
  respawn(): void;
  sessionInfo(): SessionInfo;
  invite(accountId: string): Promise<{ inviteId: string; expiresAtMs: number }>;
  invites(): Promise<Array<{ inviteId: string; fromAccountId: string; fromName: string; sessionId: string; expiresAtMs: number }>>;
  /** Mission bookkeeping for checkpoint detection. */
  missionStarted(attemptId: string, missionId: string, startedAtMs: number): void;
  missionEnded(attemptId: string): void;
  missionState(): CharacterState['activeMission'];
  /**
   * Write rounds fired so far to the database and reload weapons and ammunition into the live
   * player (before reading the inventory, and after a purchase changed it).
   */
  syncInventory(): Promise<void>;
}

export interface RpcDeps {
  db: Db;
  economy: Economy;
  missions: MissionService;
  limiter: RateLimiter;
  rpcBucket: BucketSpec;
  metrics: ServerMetrics;
  log: Log;
}

type Handler<M extends RpcMethod> = (d: RpcDeps, me: RpcPlayer, p: RpcParams<M>, idem: string) => Promise<unknown>;
type HandlerTable = { [M in RpcMethod]: Handler<M> };

function requireSession(me: RpcPlayer): string {
  if (!me.sessionId) throw new GameError(ErrorCode.NotInSession, 'join a session first');
  return me.sessionId;
}

function money<T>(r: EconomyResult<T>): MoneyResult<T> {
  return { result: r.result, balances: r.balances, replayed: r.replayed };
}

const HANDLERS: HandlerTable = {
  'character.state': async (d, me) => {
    await me.syncInventory();
    const c = await getCharacter(d.db, me.characterId);
    if (!c) throw new GameError(ErrorCode.NoCharacter, 'character not found');
    const [balances, inventory, vehicles, properties, businesses] = [
      await d.economy.balances(me.characterId), await d.economy.inventory(me.characterId), await d.economy.vehicles(me.characterId),
      await d.economy.properties(me.characterId), await d.economy.businesses(me.characterId),
    ];
    const vit = me.sessionId ? me.vitals() : { health: c.health, armor: c.armor };
    const state: CharacterState = {
      character: { id: c.id, name: c.name, repXp: c.repXp, repLevel: c.repLevel, nextLevelXp: xpForLevel(c.repLevel + 1) },
      stats: c.stats ?? {},
      balances, inventory, vehicles, properties, businesses, health: vit.health, armor: vit.armor,
      activeMission: me.missionState(),
    };
    return state;
  },
  'wallet.deposit': async (d, me, p, idem) => money(await d.economy.transfer(me.characterId, idem, { from: 'cash', amount: p.amount })),
  'wallet.withdraw': async (d, me, p, idem) => money(await d.economy.transfer(me.characterId, idem, { from: 'bank', amount: p.amount })),
  'shop.buyVehicle': async (d, me, p, idem) => money(await d.economy.buyVehicle(me.characterId, idem, p)),
  'shop.buyProperty': async (d, me, p, idem) => money(await d.economy.buyProperty(me.characterId, idem, p)),
  'shop.sellProperty': async (d, me, p, idem) => money(await d.economy.sellProperty(me.characterId, idem, p)),
  'shop.buyWeapon': async (d, me, p, idem) => {
    const r = await d.economy.buyWeapon(me.characterId, idem, p);
    await me.syncInventory();
    return money(r);
  },
  'shop.buyAmmo': async (d, me, p, idem) => {
    await me.syncInventory(); // the per-type cap applies to the rounds actually left
    const r = await d.economy.buyAmmo(me.characterId, idem, p);
    await me.syncInventory();
    return money(r);
  },
  'shop.buyItem': async (d, me, p, idem) => money(await d.economy.buyItem(me.characterId, idem, p)),
  'item.use': async (d, me, p, idem) => {
    requireSession(me);
    me.assertAlive();
    const item = catalog.item(p.itemId);
    if (!item) throw new GameError(ErrorCode.NotFound, 'no such item');
    const out = await runIdempotent(d.db, { key: `${me.characterId}:item.use:${idem}`, characterId: me.characterId, method: 'item.use', request: { itemId: item.id } }, async (tx) => {
      const left = await consumeItem(tx, me.characterId, item.id, 1);
      if (left === null) throw new GameError(ErrorCode.InvalidState, `you have no ${item.name}`);
      const v = me.vitals();
      return { itemId: item.id, left, health: Math.min(100, v.health + (item.effect.health ?? 0)), armor: Math.min(100, v.armor + (item.effect.armor ?? 0)) };
    });
    if (!out.replayed) {
      const v = me.applyItem(item.effect);
      return { ...out.result, health: v.health, armor: v.armor, replayed: false };
    }
    return { ...out.result, replayed: true };
  },
  'garage.list': async (d, me) => ({ vehicles: await d.economy.vehicles(me.characterId) }),
  'garage.retrieve': async (_d, me, p) => {
    requireSession(me);
    return me.retrieveVehicle(p.vehicleId);
  },
  'garage.store': async (_d, me) => {
    requireSession(me);
    return me.storeVehicle();
  },
  'garage.repair': async (d, me, p, idem) => {
    const live = me.liveVehicleCondition(p.vehicleId);
    const r = await d.economy.repairVehicle(me.characterId, idem, p, live === null ? null : { condition: live });
    if (!r.replayed && live !== null) me.vehicleRepaired(p.vehicleId);
    return money(r);
  },
  'garage.insure': async (d, me, p, idem) => money(await d.economy.insureVehicle(me.characterId, idem, p)),
  'garage.claim': async (d, me, p, idem) => money(await d.economy.claimInsurance(me.characterId, idem, p)),
  'garage.customise': async (d, me, p, idem) => money(await d.economy.customiseVehicle(me.characterId, idem, p)),
  'vehicle.enter': async (_d, me, p) => {
    requireSession(me);
    return me.enterVehicle(p.netId, p.seat);
  },
  'vehicle.exit': async (_d, me) => {
    requireSession(me);
    me.exitVehicle();
    return {};
  },
  'mission.list': async (d, me) => {
    const progress = await d.missions.progress(me.characterId);
    const byId = new Map(progress.map((pr) => [pr.missionId, pr]));
    return {
      missions: MISSIONS.map((m) => {
        const pr = byId.get(m.id);
        return {
          id: m.id, name: m.name, kind: m.kind, summary: m.summary, minLevel: m.minLevel, requires: m.requires,
          basePayout: m.basePayout, xp: m.xp, parS: m.parS, timeLimitS: m.timeLimitS, cooldownS: m.cooldownS,
          checkpoints: m.checkpoints.map((c) => ({ label: c.label, position: [c.position[0], c.position[1]], radius: c.radius })),
          completions: pr?.completions ?? 0, bestTimeS: pr?.bestTimeS ?? null,
          lastCompletedAtMs: pr?.lastCompletedAt ? pr.lastCompletedAt.getTime() : null,
        };
      }),
      active: me.missionState(),
    };
  },
  'mission.start': async (d, me, p) => {
    const sessionId = requireSession(me);
    const r = await d.missions.start(me.characterId, p.missionId, sessionId);
    me.missionStarted(r.attemptId, r.missionId, r.startedAtMs);
    return r;
  },
  'mission.complete': async (d, me, p) => {
    const r = await d.missions.complete(me.characterId, p.attemptId);
    me.missionEnded(p.attemptId);
    return r;
  },
  'mission.abandon': async (d, me, p) => {
    await d.missions.abandon(me.characterId, p.attemptId);
    me.missionEnded(p.attemptId);
    return {};
  },
  'business.list': async (d, me) => ({ businesses: await d.economy.businesses(me.characterId) }),
  'business.buySupplies': async (d, me, p, idem) => money(await d.economy.buySupplies(me.characterId, idem, p)),
  'business.sell': async (d, me, p, idem) => money(await d.economy.sellStock(me.characterId, idem, p)),
  'business.upgrade': async (d, me, p, idem) => money(await d.economy.buyUpgrade(me.characterId, idem, p)),
  'session.info': async (_d, me) => {
    requireSession(me);
    return me.sessionInfo();
  },
  'session.invite': async (_d, me, p) => {
    requireSession(me);
    if (p.accountId === me.accountId) throw new GameError(ErrorCode.BadRequest, 'you cannot invite yourself');
    return me.invite(p.accountId);
  },
  'session.invites': async (_d, me) => ({ invites: await me.invites() }),
  'player.respawn': async (_d, me) => {
    requireSession(me);
    me.respawn();
    return {};
  },
};

export class RpcRouter {
  readonly #chains = new Map<string, Promise<unknown>>();

  constructor(private readonly d: RpcDeps) {}

  /**
   * Run `fn` after every earlier piece of work queued for this character (RPCs and game
   * writes), in order. A failure does not block the queue.
   */
  serialize<T>(characterId: string, fn: () => Promise<T>): Promise<T> {
    const prev = this.#chains.get(characterId) ?? Promise.resolve();
    const run = prev.then(fn, fn);
    const tail = run.then(
      () => undefined,
      () => undefined,
    );
    this.#chains.set(characterId, tail);
    void tail.then(() => {
      if (this.#chains.get(characterId) === tail) this.#chains.delete(characterId);
    });
    return run;
  }

  /** Wait for everything queued for the character (before saving on leave). */
  idle(characterId: string): Promise<unknown> {
    return this.#chains.get(characterId) ?? Promise.resolve();
  }

  /** Validate and execute one request. Never throws: failures become { ok: false }. */
  async handle(me: RpcPlayer, req: RpcRequest): Promise<RpcResult> {
    const { metrics, log } = this.d;
    metrics.rpcCalls++;
    try {
      if (!isRpcMethod(req.m)) throw new GameError(ErrorCode.BadRequest, `unknown method ${req.m}`);
      const spec = RPC_METHODS[req.m];
      const parsed = spec.params.safeParse(req.p ?? {});
      if (!parsed.success) {
        const issue = parsed.error.issues[0];
        throw new GameError(ErrorCode.BadRequest, issue ? `${issue.path.map(String).join('.') || 'params'}: ${issue.message}` : 'invalid params');
      }
      if (spec.idem && !req.idem) throw new GameError(ErrorCode.IdempotencyRequired, `${req.m} needs an idempotency key (idem)`);
      await this.d.limiter.enforce('rpc', me.accountId, this.d.rpcBucket);
      const handler = HANDLERS[req.m] as Handler<RpcMethod>;
      const r = await this.serialize(me.characterId, () => handler(this.d, me, parsed.data as RpcParams<RpcMethod>, req.idem ?? ''));
      return { id: req.id, ok: true, r: r ?? null };
    } catch (err) {
      metrics.rpcErrors++;
      if (err instanceof GameError) {
        return { id: req.id, ok: false, e: { code: err.code, msg: err.message.slice(0, 300) } };
      }
      if (isUnavailableError(err)) {
        log.warn({ method: req.m, err: err instanceof Error ? err.message : String(err) }, '[rpc] backend unavailable');
        return { id: req.id, ok: false, e: { code: ErrorCode.Unavailable, msg: 'service temporarily unavailable' } };
      }
      log.error({ method: req.m, err }, '[rpc] handler failed');
      return { id: req.id, ok: false, e: { code: ErrorCode.Internal, msg: 'internal error' } };
    }
  }
}
