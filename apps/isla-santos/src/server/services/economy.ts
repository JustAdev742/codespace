import {
  BASE_GARAGE_SLOTS, INSURANCE_DEDUCTIBLE_RATE, PROPERTY_LIMITS, catalog,
  type BusinessDef, type BusinessUpgradeId,
} from '../../shared/services/catalog';
import type { BalancesDto, BusinessDto, InventoryDto, PropertyDto, VehicleDto } from '../../shared/services/dto';
import { priceMods, type VehicleMods } from '../../shared/services/catalogMods';
import { businessSaleValue, insuranceDeductible, insurancePremium, levelForXp, propertyResaleValue, repairPrice, saleXp, simulateBusiness } from '../../shared/services/rules';
import { GameError, ErrorCode } from '../errors';
import type { Db, Tx } from '../db/db';
import { audit } from '../db/repo/audit';
import { deleteBusiness, insertBusiness, listBusinesses, lockBusiness, lockBusinessOfProperty, updateBusiness, type Business } from '../db/repo/businesses';
import { addReputation, getCharacter } from '../db/repo/characters';
import { addAmmo, addItem, getInventory, insertWeapon } from '../db/repo/inventory';
import { getBalances, runLedgerOp, statement, type Balances, type LedgerBodyResult, type LedgerOutcome, type LedgerStatementLine, type PostingLine } from '../db/repo/ledger';
import { deleteProperty, insertProperty, listProperties, lockProperty, vehiclesInGarage, type OwnedProperty } from '../db/repo/properties';
import { insertVehicle, listVehicles, lockVehicle, occupiedSlots, repairVehicleRow, restoreDestroyedVehicle, setVehicleInsured, setVehicleTuning, type OwnedVehicle, type SlotRef } from '../db/repo/vehicles';
import type { Log } from '../log';

/**
 * The server-validated economy. Every operation that moves money or ownership:
 *
 * - takes the character id from the authenticated session (never from the client) and a
 *   client idempotency key (8-64 chars of [A-Za-z0-9_-]); the ledger key is namespaced as
 *   "<characterId>:<method>:<key>", so a retried request replays its stored result instead
 *   of charging twice, and the same key with different parameters is refused;
 * - resolves prices, level requirements and limits from the shared catalogue
 *   (src/shared/services) — a client never sends a price or an amount it is paid;
 * - runs in ONE SQL transaction holding the character's row lock (runLedgerOp): validation,
 *   asset changes and the balanced ledger posting commit together or not at all, and the
 *   database refuses any negative balance as a last line of defence.
 *
 * Payment source: 'cash', 'bank', or 'auto' (cash first, the rest from the bank).
 */

export type PaySource = 'cash' | 'bank' | 'auto';

/** Repair, insurance and sale-XP rules live in src/shared/services/rules.ts (shared with the single-player economy). */
export { REPAIR_MIN, REPAIR_RATE, SALE_XP_MAX, SALE_XP_PER_DOLLARS } from '../../shared/services/rules';
const PAY_SOURCES: readonly PaySource[] = ['cash', 'bank', 'auto'];

/** Client idempotency key format (the RPC envelope's `idem`). */
export const CLIENT_KEY_RE = /^[A-Za-z0-9_-]{8,64}$/;

export interface EconomyResult<T> {
  result: T;
  balances: BalancesDto;
  /** True if this was a retry and the stored result of the first request was returned. */
  replayed: boolean;
}

export function vehicleDto(v: OwnedVehicle): VehicleDto {
  return {
    id: v.id, catalogueId: v.catalogueId, plate: v.plate, tuning: v.tuning, condition: v.condition, state: v.state,
    garagePropertyId: v.garagePropertyId, garageSlot: v.garageSlot, insured: v.insured, purchasePrice: v.purchasePrice,
    destroyedAtMs: v.destroyedAt ? v.destroyedAt.getTime() : null,
  };
}

export function propertyDto(p: OwnedProperty): PropertyDto {
  return { id: p.id, propertyId: p.propertyId, purchasePrice: p.purchasePrice, purchasedAtMs: p.purchasedAt.getTime() };
}

export function businessDto(b: Business): BusinessDto {
  return {
    id: b.id, type: b.type, ownedPropertyId: b.ownedPropertyId, supplies: b.supplies, stock: b.stock, upgrades: b.upgrades,
    lastProductionAtMs: b.lastProductionAt.getTime(), totalEarned: b.totalEarned,
  };
}

/**
 * Debit lines for paying `price` from the character's wallets into system:vendor. Fails
 * early with insufficient_funds (the database CHECK would also refuse the overdraft).
 */
export function paymentLines(characterId: string, b: Balances, price: number, pay: PaySource): PostingLine[] {
  if (!Number.isSafeInteger(price) || price <= 0) throw new Error(`[economy] invalid price ${price}`);
  let fromCash = 0;
  let fromBank = 0;
  if (pay === 'cash') fromCash = price;
  else if (pay === 'bank') fromBank = price;
  else {
    fromCash = Math.min(b.cash, price);
    fromBank = price - fromCash;
  }
  if (fromCash > b.cash || fromBank > b.bank) throw new GameError(ErrorCode.InsufficientFunds, 'not enough money', { price });
  const lines: PostingLine[] = [];
  if (fromCash > 0) lines.push({ characterId, kind: 'cash', amount: -fromCash });
  if (fromBank > 0) lines.push({ characterId, kind: 'bank', amount: -fromBank });
  lines.push({ system: 'system:vendor', amount: price });
  return lines;
}

function int(v: unknown, min: number, max: number, what: string): number {
  if (typeof v !== 'number' || !Number.isSafeInteger(v) || v < min || v > max) throw new GameError(ErrorCode.BadRequest, `${what} must be an integer ${min}..${max}`);
  return v;
}

function paySource(v: unknown): PaySource {
  if (v === undefined) return 'auto';
  if (typeof v === 'string' && (PAY_SOURCES as readonly string[]).includes(v)) return v as PaySource;
  throw new GameError(ErrorCode.BadRequest, 'pay must be cash, bank or auto');
}

export class Economy {
  constructor(
    private readonly db: Db,
    private readonly log: Log,
    private readonly clock: () => number = Date.now,
  ) {}

  // --- reads ------------------------------------------------------------------------------

  async balances(characterId: string): Promise<BalancesDto> {
    return getBalances(this.db, characterId);
  }

  async statement(characterId: string, limit = 50): Promise<LedgerStatementLine[]> {
    return statement(this.db, characterId, limit);
  }

  async inventory(characterId: string): Promise<InventoryDto> {
    const inv = await getInventory(this.db, characterId);
    return { weapons: inv.weapons.map((w) => w.id), ammo: inv.ammo, items: inv.items };
  }

  async vehicles(characterId: string): Promise<VehicleDto[]> {
    return (await listVehicles(this.db, characterId)).map(vehicleDto);
  }

  async properties(characterId: string): Promise<PropertyDto[]> {
    return (await listProperties(this.db, characterId)).map(propertyDto);
  }

  /** Businesses with production advanced to now (computed, not persisted). */
  async businesses(characterId: string): Promise<BusinessDto[]> {
    const now = this.clock();
    return (await listBusinesses(this.db, characterId)).map((b) => {
      const def = catalog.business(b.type);
      return businessDto(def ? { ...b, ...advance(def, b, now) } : b);
    });
  }

  // --- money between own wallets -----------------------------------------------------------

  /** Move money between the character's own cash and bank (deposit / withdraw). */
  async transfer(characterId: string, key: string, p: { from: unknown; amount: unknown }): Promise<EconomyResult<{ from: 'cash' | 'bank'; amount: number }>> {
    if (p.from !== 'cash' && p.from !== 'bank') throw new GameError(ErrorCode.BadRequest, 'from must be cash or bank');
    const from = p.from;
    const to = from === 'cash' ? 'bank' : 'cash';
    const amount = int(p.amount, 1, 1_000_000_000, 'amount');
    return this.#op(characterId, 'transfer', key, 'wallet.transfer', { from, amount }, async (_tx, b) => {
      if (b[from] < amount) throw new GameError(ErrorCode.InsufficientFunds, `not enough ${from}`);
      return {
        result: { from, amount },
        lines: [
          { characterId, kind: from, amount: -amount },
          { characterId, kind: to, amount },
        ],
      };
    });
  }

  // --- purchases ---------------------------------------------------------------------------

  async buyVehicle(characterId: string, key: string, p: { vehicleId: unknown; pay?: unknown }): Promise<EconomyResult<{ vehicle: VehicleDto; price: number }>> {
    const listing = typeof p.vehicleId === 'string' ? catalog.vehicle(p.vehicleId) : undefined;
    if (!listing || !listing.shop) throw new GameError(ErrorCode.NotFound, 'no such vehicle for sale');
    const pay = paySource(p.pay);
    return this.#op(characterId, 'buyVehicle', key, 'purchase.vehicle', { vehicleId: listing.id, pay }, async (tx, b) => {
      await this.#requireLevel(tx, characterId, listing.minLevel);
      const slot = await this.#freeSlot(tx, characterId);
      const vehicle = await insertVehicle(tx, { characterId, catalogueId: listing.id, garagePropertyId: slot.garagePropertyId, garageSlot: slot.garageSlot, purchasePrice: listing.price });
      await audit(tx, { action: 'economy.purchase', characterId, details: { kind: 'vehicle', id: listing.id, price: listing.price, vehicleId: vehicle.id } });
      return { result: { vehicle: vehicleDto(vehicle), price: listing.price }, lines: paymentLines(characterId, b, listing.price, pay) };
    });
  }

  async buyWeapon(characterId: string, key: string, p: { weaponId: unknown; pay?: unknown }): Promise<EconomyResult<{ weaponId: string; price: number; ammo: number | null }>> {
    const listing = typeof p.weaponId === 'string' ? catalog.weapon(p.weaponId) : undefined;
    if (!listing) throw new GameError(ErrorCode.NotFound, 'no such weapon');
    const pay = paySource(p.pay);
    return this.#op(characterId, 'buyWeapon', key, 'purchase.weapon', { weaponId: listing.id, pay }, async (tx, b) => {
      await this.#requireLevel(tx, characterId, listing.minLevel);
      await insertWeapon(tx, characterId, listing.id);
      let ammo: number | null = null;
      if (listing.ammo && listing.includedRounds > 0) {
        const ammoDef = catalog.ammo(listing.ammo)!;
        const inv = await getInventory(tx, characterId);
        const room = ammoDef.max - (inv.ammo[ammoDef.id] ?? 0);
        const grant = Math.min(room, listing.includedRounds);
        ammo = grant > 0 ? await addAmmo(tx, characterId, ammoDef.id, grant, ammoDef.max) : inv.ammo[ammoDef.id] ?? 0;
      }
      await audit(tx, { action: 'economy.purchase', characterId, details: { kind: 'weapon', id: listing.id, price: listing.price } });
      return { result: { weaponId: listing.id, price: listing.price, ammo }, lines: paymentLines(characterId, b, listing.price, pay) };
    });
  }

  async buyAmmo(characterId: string, key: string, p: { ammoId: unknown; packs: unknown; pay?: unknown }): Promise<EconomyResult<{ ammoId: string; quantity: number; price: number }>> {
    const listing = typeof p.ammoId === 'string' ? catalog.ammo(p.ammoId) : undefined;
    if (!listing) throw new GameError(ErrorCode.NotFound, 'no such ammunition');
    const packs = int(p.packs, 1, 100, 'packs');
    const pay = paySource(p.pay);
    const price = listing.packPrice * packs;
    return this.#op(characterId, 'buyAmmo', key, 'purchase.ammo', { ammoId: listing.id, packs, pay }, async (tx, b) => {
      const quantity = await addAmmo(tx, characterId, listing.id, listing.packSize * packs, listing.max);
      return { result: { ammoId: listing.id, quantity, price }, lines: paymentLines(characterId, b, price, pay) };
    });
  }

  async buyItem(characterId: string, key: string, p: { itemId: unknown; quantity: unknown; pay?: unknown }): Promise<EconomyResult<{ itemId: string; quantity: number; price: number }>> {
    const listing = typeof p.itemId === 'string' ? catalog.item(p.itemId) : undefined;
    if (!listing) throw new GameError(ErrorCode.NotFound, 'no such item');
    const n = int(p.quantity, 1, 100, 'quantity');
    const pay = paySource(p.pay);
    const price = listing.price * n;
    return this.#op(characterId, 'buyItem', key, 'purchase.item', { itemId: listing.id, quantity: n, pay }, async (tx, b) => {
      const quantity = await addItem(tx, characterId, listing.id, n, listing.max);
      return { result: { itemId: listing.id, quantity, price }, lines: paymentLines(characterId, b, price, pay) };
    });
  }

  async buyProperty(characterId: string, key: string, p: { propertyId: unknown; pay?: unknown }): Promise<EconomyResult<{ property: PropertyDto; business: BusinessDto | null; price: number }>> {
    const listing = typeof p.propertyId === 'string' ? catalog.property(p.propertyId) : undefined;
    if (!listing) throw new GameError(ErrorCode.NotFound, 'no such property');
    const pay = paySource(p.pay);
    return this.#op(characterId, 'buyProperty', key, 'purchase.property', { propertyId: listing.id, pay }, async (tx, b) => {
      await this.#requireLevel(tx, characterId, listing.minLevel);
      const owned = await listProperties(tx, characterId);
      const sameKind = owned.filter((o) => catalog.property(o.propertyId)?.kind === listing.kind).length;
      if (sameKind >= PROPERTY_LIMITS[listing.kind]) throw new GameError(ErrorCode.LimitReached, `you already own ${sameKind} ${listing.kind} properties`);
      const property = await insertProperty(tx, characterId, listing.id, listing.price);
      const business = listing.business ? await insertBusiness(tx, { characterId, type: listing.business, ownedPropertyId: property.id, at: new Date(this.clock()) }) : null;
      await audit(tx, { action: 'economy.purchase', characterId, details: { kind: 'property', id: listing.id, price: listing.price } });
      return {
        result: { property: propertyDto(property), business: business ? businessDto(business) : null, price: listing.price },
        lines: paymentLines(characterId, b, listing.price, pay),
      };
    });
  }

  /**
   * Sell an owned property back for PROPERTY_RESALE_RATE of what was paid (cash, from
   * system:vendor). Refused while vehicles are kept in its garage or its business holds stock;
   * the business (supplies, upgrades) goes with the property.
   */
  async sellProperty(characterId: string, key: string, p: { ownedPropertyId: unknown }): Promise<EconomyResult<{ propertyId: string; refund: number }>> {
    const ownedPropertyId = id(p.ownedPropertyId, 'ownedPropertyId');
    return this.#op(characterId, 'sellProperty', key, 'property.sale', { ownedPropertyId }, async (tx) => {
      const owned = await lockProperty(tx, characterId, ownedPropertyId);
      if (!owned) throw new GameError(ErrorCode.NotFound, 'property not found');
      if ((await vehiclesInGarage(tx, owned.id)) > 0) throw new GameError(ErrorCode.InvalidState, 'move the vehicles out of its garage first');
      const biz = await lockBusinessOfProperty(tx, owned.id);
      if (biz) {
        const def = catalog.business(biz.type);
        const state = def ? advance(def, biz, this.clock()) : biz;
        if (state.stock > 0) throw new GameError(ErrorCode.InvalidState, 'sell the business stock first');
        await deleteBusiness(tx, biz.id);
      }
      await deleteProperty(tx, owned.id);
      const refund = propertyResaleValue(owned.purchasePrice);
      await audit(tx, { action: 'economy.sale', characterId, details: { kind: 'property', id: owned.propertyId, ownedPropertyId: owned.id, refund } });
      return {
        result: { propertyId: owned.propertyId, refund },
        lines: [{ system: 'system:vendor', amount: -refund }, { characterId, kind: 'cash', amount: refund }],
      };
    });
  }

  /**
   * Fit cosmetic modifications (src/shared/services/catalogMods.ts). Options already fitted
   * are skipped and free options cost nothing; the vehicle's tuning blob is updated in the
   * same transaction as the payment.
   */
  async customiseVehicle(characterId: string, key: string, p: { vehicleId: unknown; mods: unknown; pay?: unknown }): Promise<EconomyResult<{ vehicle: VehicleDto; price: number }>> {
    const vehicleId = id(p.vehicleId, 'vehicleId');
    const pay = paySource(p.pay);
    const mods = (p.mods && typeof p.mods === 'object' && !Array.isArray(p.mods) ? p.mods : {}) as VehicleMods;
    return this.#op(characterId, 'customiseVehicle', key, 'vehicle.customise', { vehicleId, mods, pay }, async (tx, b) => {
      const v = await lockVehicle(tx, characterId, vehicleId);
      if (!v) throw new GameError(ErrorCode.NotFound, 'vehicle not found');
      if (v.state === 'destroyed') throw new GameError(ErrorCode.InvalidState, 'a destroyed vehicle cannot be modified');
      const c = await getCharacter(tx, characterId);
      if (!c) throw new GameError(ErrorCode.NoCharacter, 'character not found');
      const quote = priceMods(v.tuning, mods, levelForXp(c.repXp));
      if (!quote.ok) throw new GameError(quote.error, quote.message);
      if (quote.changes.length === 0) throw new GameError(ErrorCode.InvalidState, 'those modifications are already fitted');
      const tuning: Record<string, unknown> = { ...v.tuning };
      for (const o of quote.changes) tuning[o.slot] = o.id;
      await setVehicleTuning(tx, characterId, v.id, tuning);
      await audit(tx, { action: 'economy.customise', characterId, details: { vehicleId, mods: quote.changes.map((o) => o.id), price: quote.price } });
      return {
        result: { vehicle: vehicleDto({ ...v, tuning }), price: quote.price },
        lines: paymentLines(characterId, b, quote.price, pay),
      };
    });
  }

  // --- businesses --------------------------------------------------------------------------

  async buySupplies(characterId: string, key: string, p: { businessId: unknown; units: unknown; pay?: unknown }): Promise<EconomyResult<{ business: BusinessDto; price: number }>> {
    const businessId = id(p.businessId, 'businessId');
    const units = int(p.units, 1, 10_000, 'units');
    const pay = paySource(p.pay);
    return this.#op(characterId, 'buySupplies', key, 'business.supplies', { businessId, units, pay }, async (tx, b) => {
      const { biz, def, state } = await this.#lockBusiness(tx, characterId, businessId);
      if (state.supplies + units > def.supplyCapacity) throw new GameError(ErrorCode.LimitReached, `supplies are capped at ${def.supplyCapacity}`);
      const price = units * def.supplyUnitPrice;
      const updated = await updateBusiness(tx, biz.id, { ...state, supplies: state.supplies + units });
      await audit(tx, { action: 'economy.business', characterId, details: { op: 'supplies', businessId, units, price } });
      return { result: { business: businessDto(updated), price }, lines: paymentLines(characterId, b, price, pay) };
    });
  }

  async buyUpgrade(characterId: string, key: string, p: { businessId: unknown; upgradeId: unknown; pay?: unknown }): Promise<EconomyResult<{ business: BusinessDto; price: number }>> {
    const businessId = id(p.businessId, 'businessId');
    const upgradeId = p.upgradeId;
    const pay = paySource(p.pay);
    return this.#op(characterId, 'buyUpgrade', key, 'business.upgrade', { businessId, upgradeId, pay }, async (tx, b) => {
      const { biz, def, state } = await this.#lockBusiness(tx, characterId, businessId);
      const upgrade = def.upgrades.find((u) => u.id === upgradeId);
      if (!upgrade) throw new GameError(ErrorCode.NotFound, 'no such upgrade');
      if (state.upgrades.includes(upgrade.id)) throw new GameError(ErrorCode.AlreadyOwned, 'upgrade already installed');
      // production so far is credited at the old rate before the upgrade applies
      const updated = await updateBusiness(tx, biz.id, { ...state, upgrades: [...state.upgrades, upgrade.id] });
      await audit(tx, { action: 'economy.business', characterId, details: { op: 'upgrade', businessId, upgrade: upgrade.id, price: upgrade.price } });
      return { result: { business: businessDto(updated), price: upgrade.price }, lines: paymentLines(characterId, b, upgrade.price, pay) };
    });
  }

  /**
   * Sell all produced stock; the proceeds are paid in cash from system:mint. Selling is a
   * verified activity (the stock was produced by the server's own simulation): it earns
   * reputation XP, one point per SALE_XP_PER_DOLLARS dollars, at most SALE_XP_MAX per sale.
   */
  async sellStock(characterId: string, key: string, p: { businessId: unknown }): Promise<EconomyResult<{ business: BusinessDto; units: number; payout: number; xp: number; repLevel: number }>> {
    const businessId = id(p.businessId, 'businessId');
    return this.#op(characterId, 'sellStock', key, 'business.sale', { businessId }, async (tx) => {
      const { biz, def, state } = await this.#lockBusiness(tx, characterId, businessId);
      if (state.stock <= 0) throw new GameError(ErrorCode.InvalidState, 'nothing to sell yet');
      const payout = businessSaleValue(def, state.stock, state.upgrades);
      const updated = await updateBusiness(tx, biz.id, { ...state, stock: 0, earned: payout });
      const xp = saleXp(payout);
      const rep = await addReputation(tx, characterId, xp);
      await audit(tx, { action: 'economy.business', characterId, details: { op: 'sale', businessId, units: state.stock, payout, xp } });
      return {
        result: { business: businessDto(updated), units: state.stock, payout, xp, repLevel: rep.repLevel },
        lines: [
          { system: 'system:mint', amount: -payout },
          { characterId, kind: 'cash', amount: payout },
        ],
      };
    });
  }

  // --- vehicle repair ----------------------------------------------------------------------

  /**
   * Repair a vehicle to full condition. The price is REPAIR_RATE of the list price per unit
   * of missing condition (at least REPAIR_MIN). The condition is the garage's record, or
   * `live.condition` when the vehicle is out in the caller's game session (the session's
   * server-side damage, never a client value); the caller resets the live damage on success.
   */
  async repairVehicle(
    characterId: string, key: string, p: { vehicleId: unknown; pay?: unknown }, live: { condition: number } | null = null,
  ): Promise<EconomyResult<{ vehicle: VehicleDto; price: number }>> {
    const vehicleId = id(p.vehicleId, 'vehicleId');
    const pay = paySource(p.pay);
    return this.#op(characterId, 'repairVehicle', key, 'vehicle.repair', { vehicleId, pay }, async (tx, b) => {
      const v = await lockVehicle(tx, characterId, vehicleId);
      if (!v) throw new GameError(ErrorCode.NotFound, 'vehicle not found');
      if (v.state === 'destroyed') throw new GameError(ErrorCode.InvalidState, 'a destroyed vehicle needs an insurance claim');
      if (v.state === 'out' && !live) throw new GameError(ErrorCode.InvalidState, 'vehicle is out in another session');
      const condition = v.state === 'out' && live ? live.condition : v.condition;
      if (condition >= 0.999) throw new GameError(ErrorCode.InvalidState, 'nothing to repair');
      const price = repairPrice(listPrice(v), condition);
      const repaired = await repairVehicleRow(tx, v.id);
      await audit(tx, { action: 'economy.repair', characterId, details: { vehicleId, condition: Math.round(condition * 1000) / 1000, price } });
      return { result: { vehicle: vehicleDto(repaired), price }, lines: paymentLines(characterId, b, price, pay) };
    });
  }

  // --- vehicle insurance -------------------------------------------------------------------

  /** Insure an uninsured vehicle (one-off premium). */
  async insureVehicle(characterId: string, key: string, p: { vehicleId: unknown; pay?: unknown }): Promise<EconomyResult<{ vehicle: VehicleDto; premium: number }>> {
    const vehicleId = id(p.vehicleId, 'vehicleId');
    const pay = paySource(p.pay);
    return this.#op(characterId, 'insureVehicle', key, 'vehicle.insurance_premium', { vehicleId, pay }, async (tx, b) => {
      const v = await lockVehicle(tx, characterId, vehicleId);
      if (!v) throw new GameError(ErrorCode.NotFound, 'vehicle not found');
      if (v.state === 'destroyed') throw new GameError(ErrorCode.InvalidState, 'a destroyed vehicle cannot be insured');
      const premium = insurancePremium(listPrice(v));
      await setVehicleInsured(tx, v.id);
      await audit(tx, { action: 'economy.insurance', characterId, details: { op: 'insure', vehicleId, premium } });
      return { result: { vehicle: vehicleDto({ ...v, insured: true }), premium }, lines: paymentLines(characterId, b, premium, pay) };
    });
  }

  /** Restore a destroyed, insured vehicle to its garage for the deductible. */
  async claimInsurance(characterId: string, key: string, p: { vehicleId: unknown; pay?: unknown }): Promise<EconomyResult<{ vehicle: VehicleDto; deductible: number }>> {
    const vehicleId = id(p.vehicleId, 'vehicleId');
    const pay = paySource(p.pay);
    return this.#op(characterId, 'claimInsurance', key, 'vehicle.insurance_claim', { vehicleId, pay }, async (tx, b) => {
      const v = await lockVehicle(tx, characterId, vehicleId);
      if (!v) throw new GameError(ErrorCode.NotFound, 'vehicle not found');
      if (v.state !== 'destroyed') throw new GameError(ErrorCode.InvalidState, 'vehicle is not destroyed');
      if (!v.insured) throw new GameError(ErrorCode.InvalidState, 'vehicle is not insured');
      const deductible = insuranceDeductible(listPrice(v), INSURANCE_DEDUCTIBLE_RATE);
      const restored = await restoreDestroyedVehicle(tx, v.id);
      await audit(tx, { action: 'economy.insurance', characterId, details: { op: 'claim', vehicleId, deductible } });
      return { result: { vehicle: vehicleDto(restored), deductible }, lines: paymentLines(characterId, b, deductible, pay) };
    });
  }

  // --- internals ---------------------------------------------------------------------------

  async #op<T>(
    characterId: string,
    method: string,
    clientKey: string,
    reason: string,
    request: Record<string, unknown>,
    body: (tx: Tx, b: Balances) => Promise<LedgerBodyResult<T>>,
  ): Promise<EconomyResult<T>> {
    if (typeof clientKey !== 'string' || !CLIENT_KEY_RE.test(clientKey)) {
      throw new GameError(ErrorCode.IdempotencyRequired, 'an idempotency key (8-64 chars of A-Z a-z 0-9 _ -) is required');
    }
    const t0 = performance.now();
    let out: LedgerOutcome<T>;
    try {
      out = await runLedgerOp(this.db, { key: `${characterId}:${method}:${clientKey}`, characterId, reason, request }, body);
    } catch (err) {
      if (err instanceof GameError) this.log.debug({ characterId, method, code: err.code }, '[economy] refused');
      throw err;
    }
    this.log.debug({ characterId, method, replayed: out.replayed, ms: Math.round(performance.now() - t0) }, '[economy] ok');
    return { result: out.result, balances: out.balances, replayed: out.replayed };
  }

  async #requireLevel(tx: Tx, characterId: string, minLevel: number): Promise<void> {
    const c = await getCharacter(tx, characterId);
    if (!c) throw new GameError(ErrorCode.NoCharacter, 'character not found');
    if (c.repLevel < minLevel) throw new GameError(ErrorCode.Forbidden, `requires reputation level ${minLevel}`, { minLevel });
  }

  /** First free garage slot: owned garages in purchase order, then street parking. */
  async #freeSlot(tx: Tx, characterId: string): Promise<SlotRef> {
    const props = await listProperties(tx, characterId);
    const taken = await occupiedSlots(tx, characterId);
    const used = new Set(taken.map((s) => `${s.garagePropertyId ?? 'street'}:${s.garageSlot}`));
    for (const p of props) {
      const slots = catalog.property(p.propertyId)?.garageSlots ?? 0;
      for (let i = 0; i < slots; i++) if (!used.has(`${p.id}:${i}`)) return { garagePropertyId: p.id, garageSlot: i };
    }
    for (let i = 0; i < BASE_GARAGE_SLOTS; i++) if (!used.has(`street:${i}`)) return { garagePropertyId: null, garageSlot: i };
    throw new GameError(ErrorCode.LimitReached, 'no free garage slot: buy a property with a garage');
  }

  /** Lock a business and advance its production to now (the caller persists the state). */
  async #lockBusiness(tx: Tx, characterId: string, businessId: string): Promise<{ biz: Business; def: BusinessDef; state: BusinessState }> {
    const biz = await lockBusiness(tx, characterId, businessId);
    if (!biz) throw new GameError(ErrorCode.NotFound, 'business not found');
    const def = catalog.business(biz.type);
    if (!def) throw new Error(`[economy] unknown business type ${biz.type}`);
    return { biz, def, state: advance(def, biz, this.clock()) };
  }
}

interface BusinessState {
  supplies: number;
  stock: number;
  lastProductionAt: Date;
  upgrades: BusinessUpgradeId[];
}

function advance(def: BusinessDef, b: Business, nowMs: number): BusinessState {
  const s = simulateBusiness(def, { supplies: b.supplies, stock: b.stock, lastProductionMs: b.lastProductionAt.getTime(), upgrades: b.upgrades }, nowMs);
  return { supplies: s.supplies, stock: s.stock, lastProductionAt: new Date(Math.floor(s.lastProductionMs)), upgrades: [...b.upgrades] };
}

/** Catalogue price of the vehicle (starter cars have purchase price 0 but a list price). */
function listPrice(v: OwnedVehicle): number {
  return catalog.vehicle(v.catalogueId)?.price ?? v.purchasePrice;
}

function id(v: unknown, what: string): string {
  if (typeof v !== 'string' || !/^[1-9][0-9]{0,18}$/.test(v)) throw new GameError(ErrorCode.BadRequest, `${what} must be an id`);
  return v;
}
