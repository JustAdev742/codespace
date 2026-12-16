import { ErrorCode } from '../net/protocol';
import { ServiceError, type LedgerLine, type PaySource, type PayoutResult, type PurchaseResult } from './api';
import { BASE_GARAGE_SLOTS, INSURANCE_DEDUCTIBLE_RATE, PROPERTY_LIMITS, catalog, type BusinessDef, type BusinessUpgradeId } from './catalog';
import { MAX_ARMOR, MAX_HEALTH } from './catalogWeapons';
import { priceMods, type VehicleMods } from './catalogMods';
import type { BalancesDto, BusinessDto, PropertyDto, VehicleDto } from './dto';
import {
  businessSaleValue, insuranceDeductible, insurancePremium, levelForXp, missionPayout, propertyResaleValue, repairPrice, saleXp, simulateBusiness,
} from './rules';
import { LEDGER_CAP, plateFor, type SaveGame } from './save';

/**
 * Single-player economy rules engine (online team). The same rules as the server's Economy
 * (src/server/services/economy.ts), applied to a SaveGame instead of PostgreSQL: catalogue
 * prices, level requirements, per-kind property limits, garage slots, business production,
 * insurance, repairs, mission payouts. Errors carry the server's error codes, so UI code
 * handles both backends the same way.
 *
 * Every operation validates everything first and mutates the save only once it cannot fail
 * any more (all or nothing, like the server's transactions). Money only moves through
 * #post(), which refuses overdrafts and appends ledger lines.
 */

const fail = (code: string, msg: string, details?: Record<string, unknown>): never => {
  throw new ServiceError(code, msg, details);
};

export interface SlotRef {
  garagePropertyId: string | null;
  garageSlot: number;
}

export class LocalEconomy {
  constructor(
    readonly save: SaveGame,
    readonly now: () => number = Date.now,
  ) {}

  // --- reads ---------------------------------------------------------------------------------

  get level(): number {
    return levelForXp(this.save.character.repXp);
  }

  balances(): BalancesDto {
    return { ...this.save.balances };
  }

  vehicle(id: string): VehicleDto | undefined {
    return this.save.vehicles.find((v) => v.id === id);
  }

  /** Businesses with production advanced to now (persisted when the save is next written). */
  businesses(): BusinessDto[] {
    const now = this.now();
    for (const b of this.save.businesses) this.#advance(b, now);
    return this.save.businesses;
  }

  /** Street parking plus every owned garage. */
  garageCapacity(): number {
    let total = BASE_GARAGE_SLOTS;
    for (const p of this.save.properties) total += catalog.property(p.propertyId)?.garageSlots ?? 0;
    return total;
  }

  // --- wallet --------------------------------------------------------------------------------

  transfer(from: 'cash' | 'bank', amount: number): BalancesDto {
    this.#int(amount, 1, 1_000_000_000, 'amount');
    if (this.save.balances[from] < amount) fail(ErrorCode.InsufficientFunds, `not enough ${from}`);
    const to = from === 'cash' ? 'bank' : 'cash';
    this.#post([[from, -amount], [to, amount]], 'wallet.transfer');
    return this.balances();
  }

  // --- purchases -----------------------------------------------------------------------------

  buyVehicle(vehicleId: string, pay: PaySource = 'auto'): PurchaseResult {
    const listing = catalog.vehicle(vehicleId);
    if (!listing || !listing.shop) return fail(ErrorCode.NotFound, 'no such vehicle for sale');
    this.#requireLevel(listing.minLevel);
    const slot = this.freeSlot();
    const lines = this.#payment(listing.price, pay);
    const vehicle = this.#addVehicle(listing.id, slot, listing.price);
    this.#post(lines, 'purchase.vehicle');
    return { kind: 'vehicle', id: listing.id, price: listing.price, balances: this.balances(), replayed: false, vehicle: { ...vehicle } };
  }

  buyWeapon(weaponId: string, pay: PaySource = 'auto'): PurchaseResult {
    const listing = catalog.weapon(weaponId);
    if (!listing) return fail(ErrorCode.NotFound, 'no such weapon');
    this.#requireLevel(listing.minLevel);
    const inv = this.save.inventory;
    if (inv.weapons.includes(listing.id)) fail(ErrorCode.AlreadyOwned, 'you already own this weapon');
    const lines = this.#payment(listing.price, pay);
    inv.weapons.push(listing.id);
    let quantity: number | undefined;
    if (listing.ammo && listing.includedRounds > 0) {
      const ammo = catalog.ammo(listing.ammo)!;
      quantity = Math.min(ammo.max, (inv.ammo[ammo.id] ?? 0) + listing.includedRounds);
      inv.ammo[ammo.id] = quantity;
    }
    this.#post(lines, 'purchase.weapon');
    return { kind: 'weapon', id: listing.id, price: listing.price, balances: this.balances(), replayed: false, quantity };
  }

  buyAmmo(ammoId: string, packs: number, pay: PaySource = 'auto'): PurchaseResult {
    const listing = catalog.ammo(ammoId);
    if (!listing) return fail(ErrorCode.NotFound, 'no such ammunition');
    this.#int(packs, 1, 100, 'packs');
    const have = this.save.inventory.ammo[listing.id] ?? 0;
    if (have >= listing.max) fail(ErrorCode.LimitReached, `you cannot carry more ${listing.name}`);
    const price = listing.packPrice * packs;
    const lines = this.#payment(price, pay);
    const quantity = Math.min(listing.max, have + listing.packSize * packs);
    this.save.inventory.ammo[listing.id] = quantity;
    this.#post(lines, 'purchase.ammo');
    return { kind: 'ammo', id: listing.id, price, balances: this.balances(), replayed: false, quantity };
  }

  buyItem(itemId: string, quantity: number, pay: PaySource = 'auto'): PurchaseResult {
    const listing = catalog.item(itemId);
    if (!listing) return fail(ErrorCode.NotFound, 'no such item');
    this.#int(quantity, 1, 100, 'quantity');
    const have = this.save.inventory.items[listing.id] ?? 0;
    if (have + quantity > listing.max) fail(ErrorCode.LimitReached, `you can carry at most ${listing.max} ${listing.name}`);
    const price = listing.price * quantity;
    const lines = this.#payment(price, pay);
    this.save.inventory.items[listing.id] = have + quantity;
    this.#post(lines, 'purchase.item');
    return { kind: 'item', id: listing.id, price, balances: this.balances(), replayed: false, quantity: have + quantity };
  }

  buyProperty(propertyId: string, pay: PaySource = 'auto'): PurchaseResult {
    const listing = catalog.property(propertyId);
    if (!listing) return fail(ErrorCode.NotFound, 'no such property');
    this.#requireLevel(listing.minLevel);
    if (this.save.properties.some((p) => p.propertyId === listing.id)) fail(ErrorCode.AlreadyOwned, 'you already own this property');
    const sameKind = this.save.properties.filter((p) => catalog.property(p.propertyId)?.kind === listing.kind).length;
    if (sameKind >= PROPERTY_LIMITS[listing.kind]) fail(ErrorCode.LimitReached, `you already own ${sameKind} ${listing.kind} properties`);
    const lines = this.#payment(listing.price, pay);
    const now = this.now();
    const property: PropertyDto = { id: this.#id(), propertyId: listing.id, purchasePrice: listing.price, purchasedAtMs: now };
    this.save.properties.push(property);
    let business: BusinessDto | null = null;
    if (listing.business) {
      business = { id: this.#id(), type: listing.business, ownedPropertyId: property.id, supplies: 0, stock: 0, upgrades: [], lastProductionAtMs: now, totalEarned: 0 };
      this.save.businesses.push(business);
    }
    this.#post(lines, 'purchase.property');
    return { kind: 'property', id: listing.id, price: listing.price, balances: this.balances(), replayed: false, property: { ...property }, business: business ? { ...business } : null };
  }

  /**
   * Sell a property back for PROPERTY_RESALE_RATE of its price (cash). Refused while vehicles
   * are kept in its garage or its business still holds stock (sell the stock first); unsold
   * supplies and upgrades go with the property.
   */
  sellProperty(ownedPropertyId: string): { propertyId: string; refund: number; balances: BalancesDto } {
    const i = this.save.properties.findIndex((p) => p.id === ownedPropertyId);
    if (i < 0) return fail(ErrorCode.NotFound, 'property not found');
    const owned = this.save.properties[i]!;
    if (this.save.vehicles.some((v) => v.garagePropertyId === owned.id)) fail(ErrorCode.InvalidState, 'move the vehicles out of its garage first');
    const biz = this.save.businesses.find((b) => b.ownedPropertyId === owned.id);
    if (biz) {
      this.#advance(biz, this.now());
      if (biz.stock > 0) fail(ErrorCode.InvalidState, 'sell the business stock first');
    }
    const refund = propertyResaleValue(owned.purchasePrice);
    this.save.properties.splice(i, 1);
    if (biz) this.save.businesses.splice(this.save.businesses.indexOf(biz), 1);
    if (refund > 0) this.#post([['cash', refund]], 'property.sale');
    return { propertyId: owned.propertyId, refund, balances: this.balances() };
  }

  // --- inventory -----------------------------------------------------------------------------

  useItem(itemId: string, vitals: { health: number; armor: number }): { itemId: string; left: number; health: number; armor: number } {
    const item = catalog.item(itemId);
    if (!item) return fail(ErrorCode.NotFound, 'no such item');
    const have = this.save.inventory.items[item.id] ?? 0;
    if (have <= 0) fail(ErrorCode.InvalidState, `you have no ${item.name}`);
    const left = have - 1;
    if (left > 0) this.save.inventory.items[item.id] = left;
    else delete this.save.inventory.items[item.id];
    const health = Math.min(MAX_HEALTH, vitals.health + (item.effect.health ?? 0));
    const armor = Math.min(MAX_ARMOR, vitals.armor + (item.effect.armor ?? 0));
    this.save.world.health = health;
    this.save.world.armor = armor;
    return { itemId: item.id, left, health, armor };
  }

  // --- garage --------------------------------------------------------------------------------

  /** First free garage slot: owned garages in purchase order, then street parking. */
  freeSlot(): SlotRef {
    const used = new Set(this.save.vehicles.map((v) => `${v.garagePropertyId ?? 'street'}:${v.garageSlot}`));
    for (const p of this.save.properties) {
      const slots = catalog.property(p.propertyId)?.garageSlots ?? 0;
      for (let i = 0; i < slots; i++) if (!used.has(`${p.id}:${i}`)) return { garagePropertyId: p.id, garageSlot: i };
    }
    for (let i = 0; i < BASE_GARAGE_SLOTS; i++) if (!used.has(`street:${i}`)) return { garagePropertyId: null, garageSlot: i };
    return fail(ErrorCode.LimitReached, 'no free garage slot: buy a property with a garage');
  }

  retrieveVehicle(vehicleId: string): VehicleDto {
    const v = this.#vehicle(vehicleId);
    if (v.state === 'destroyed') fail(ErrorCode.InvalidState, 'a destroyed vehicle needs an insurance claim');
    if (v.state === 'impounded') fail(ErrorCode.InvalidState, 'vehicle is impounded');
    // one personal vehicle out at a time, like online
    for (const o of this.save.vehicles) if (o !== v && o.state === 'out') o.state = 'stored';
    v.state = 'out';
    return { ...v };
  }

  storeVehicle(vehicleId: string | undefined, condition?: number): VehicleDto {
    const v = vehicleId ? this.#vehicle(vehicleId) : this.save.vehicles.find((o) => o.state === 'out');
    if (!v) return fail(ErrorCode.InvalidState, 'no vehicle out');
    if (v.state !== 'out') fail(ErrorCode.InvalidState, 'vehicle is not out');
    if (condition !== undefined) v.condition = Math.min(1, Math.max(0, condition));
    v.state = 'stored';
    return { ...v };
  }

  /** The vehicle was wrecked in the world (single-player gameplay reports it). */
  destroyVehicle(vehicleId: string): VehicleDto {
    const v = this.#vehicle(vehicleId);
    v.state = 'destroyed';
    v.condition = 0;
    v.destroyedAtMs = this.now();
    return { ...v };
  }

  repairVehicle(vehicleId: string, pay: PaySource = 'auto'): { vehicle: VehicleDto; price: number; balances: BalancesDto } {
    const v = this.#vehicle(vehicleId);
    const price = this.repairQuote(vehicleId);
    if (price === null) return fail(ErrorCode.InvalidState, v.state === 'destroyed' ? 'a destroyed vehicle needs an insurance claim' : 'nothing to repair');
    const lines = this.#payment(price, pay);
    v.condition = 1;
    this.#post(lines, 'vehicle.repair');
    return { vehicle: { ...v }, price, balances: this.balances() };
  }

  repairQuote(vehicleId: string): number | null {
    const v = this.vehicle(vehicleId);
    if (!v || v.state === 'destroyed' || v.condition >= 0.999) return null;
    return repairPrice(listPrice(v), v.condition);
  }

  insureVehicle(vehicleId: string, pay: PaySource = 'auto'): { vehicle: VehicleDto; price: number; balances: BalancesDto } {
    const v = this.#vehicle(vehicleId);
    if (v.state === 'destroyed') fail(ErrorCode.InvalidState, 'a destroyed vehicle cannot be insured');
    if (v.insured) fail(ErrorCode.AlreadyOwned, 'vehicle is already insured');
    const premium = insurancePremium(listPrice(v));
    const lines = this.#payment(premium, pay);
    v.insured = true;
    this.#post(lines, 'vehicle.insurance_premium');
    return { vehicle: { ...v }, price: premium, balances: this.balances() };
  }

  claimInsurance(vehicleId: string, pay: PaySource = 'auto'): { vehicle: VehicleDto; price: number; balances: BalancesDto } {
    const v = this.#vehicle(vehicleId);
    if (v.state !== 'destroyed') fail(ErrorCode.InvalidState, 'vehicle is not destroyed');
    if (!v.insured) fail(ErrorCode.InvalidState, 'vehicle is not insured');
    const deductible = insuranceDeductible(listPrice(v), INSURANCE_DEDUCTIBLE_RATE);
    const lines = this.#payment(deductible, pay);
    v.state = 'stored';
    v.condition = 1;
    v.destroyedAtMs = null;
    this.#post(lines, 'vehicle.insurance_claim');
    return { vehicle: { ...v }, price: deductible, balances: this.balances() };
  }

  customiseVehicle(vehicleId: string, mods: VehicleMods, pay: PaySource = 'auto'): { vehicle: VehicleDto; price: number; balances: BalancesDto } {
    const v = this.#vehicle(vehicleId);
    if (v.state === 'destroyed') fail(ErrorCode.InvalidState, 'a destroyed vehicle cannot be modified');
    const quote = priceMods(v.tuning, mods, this.level);
    if (!quote.ok) return fail(quote.error, quote.message);
    if (quote.changes.length === 0) fail(ErrorCode.InvalidState, 'those modifications are already fitted');
    const lines = quote.price > 0 ? this.#payment(quote.price, pay) : [];
    const tuning = { ...v.tuning };
    for (const o of quote.changes) tuning[o.slot] = o.id;
    v.tuning = tuning;
    if (lines.length) this.#post(lines, 'vehicle.customise');
    return { vehicle: { ...v }, price: quote.price, balances: this.balances() };
  }

  // --- businesses ----------------------------------------------------------------------------

  buySupplies(businessId: string, units: number, pay: PaySource = 'auto'): { business: BusinessDto; price: number; balances: BalancesDto } {
    this.#int(units, 1, 10_000, 'units');
    const { biz, def } = this.#business(businessId);
    if (biz.supplies + units > def.supplyCapacity) fail(ErrorCode.LimitReached, `supplies are capped at ${def.supplyCapacity}`);
    const price = units * def.supplyUnitPrice;
    const lines = this.#payment(price, pay);
    biz.supplies += units;
    this.#post(lines, 'business.supplies');
    return { business: { ...biz }, price, balances: this.balances() };
  }

  buyUpgrade(businessId: string, upgradeId: BusinessUpgradeId, pay: PaySource = 'auto'): { business: BusinessDto; price: number; balances: BalancesDto } {
    const { biz, def } = this.#business(businessId);
    const upgrade = def.upgrades.find((u) => u.id === upgradeId);
    if (!upgrade) return fail(ErrorCode.NotFound, 'no such upgrade');
    if (biz.upgrades.includes(upgrade.id)) fail(ErrorCode.AlreadyOwned, 'upgrade already installed');
    const lines = this.#payment(upgrade.price, pay);
    biz.upgrades = [...biz.upgrades, upgrade.id];
    this.#post(lines, 'business.upgrade');
    return { business: { ...biz }, price: upgrade.price, balances: this.balances() };
  }

  sellStock(businessId: string): { business: BusinessDto; units: number; payout: number; xp: number; repLevel: number; balances: BalancesDto } {
    const { biz, def } = this.#business(businessId);
    if (biz.stock <= 0) fail(ErrorCode.InvalidState, 'nothing to sell yet');
    const units = biz.stock;
    const payout = businessSaleValue(def, units, biz.upgrades);
    const xp = saleXp(payout);
    biz.stock = 0;
    biz.totalEarned += payout;
    this.#post([['cash', payout]], 'business.sale');
    this.addXp(xp);
    return { business: { ...biz }, units, payout, xp, repLevel: this.level, balances: this.balances() };
  }

  // --- missions ------------------------------------------------------------------------------

  /** Pay a finished mission from the catalogue (single-player: the caller measured the time). */
  completeMission(missionId: string, elapsedS: number): PayoutResult {
    const def = catalog.mission(missionId);
    if (!def) return fail(ErrorCode.NotFound, 'no such mission');
    this.#requireLevel(def.minLevel);
    if (!Number.isFinite(elapsedS) || elapsedS < 0) fail(ErrorCode.BadRequest, 'elapsedS must be a duration in seconds');
    if (elapsedS > def.timeLimitS) fail(ErrorCode.InvalidState, 'over the time limit');
    if (elapsedS < def.minDurationS) fail(ErrorCode.InvalidState, 'completed implausibly fast');
    for (const req of def.requires) if (!this.save.missions[req]?.completions) fail(ErrorCode.Forbidden, `requires ${catalog.mission(req)?.name ?? req} first`);
    const now = this.now();
    const rec = this.save.missions[def.id] ?? { completions: 0, bestTimeS: null, lastCompletedAtMs: null };
    if (rec.lastCompletedAtMs !== null && now - rec.lastCompletedAtMs < def.cooldownS * 1000) fail(ErrorCode.InvalidState, 'mission is cooling down');
    const pay = missionPayout(def, elapsedS);
    const before = this.level;
    this.#post([['cash', pay.cash]], 'mission.payout');
    this.addXp(pay.xp);
    this.save.missions[def.id] = {
      completions: rec.completions + 1,
      bestTimeS: rec.bestTimeS === null ? elapsedS : Math.min(rec.bestTimeS, elapsedS),
      lastCompletedAtMs: now,
    };
    this.save.stats.missionsCompleted = (this.save.stats.missionsCompleted ?? 0) + 1;
    return { missionId: def.id, cash: pay.cash, bonus: pay.bonus, xp: pay.xp, repLevel: this.level, levelsGained: this.level - before, balances: this.balances() };
  }

  addXp(xp: number): void {
    if (xp > 0) this.save.character.repXp += Math.floor(xp);
  }

  // --- internals -----------------------------------------------------------------------------

  #requireLevel(minLevel: number): void {
    if (this.level < minLevel) fail(ErrorCode.Forbidden, `requires reputation level ${minLevel}`, { minLevel });
  }

  #int(v: number, min: number, max: number, what: string): void {
    if (!Number.isSafeInteger(v) || v < min || v > max) fail(ErrorCode.BadRequest, `${what} must be an integer ${min}..${max}`);
  }

  #vehicle(id: string): VehicleDto {
    return this.vehicle(id) ?? fail(ErrorCode.NotFound, 'vehicle not found');
  }

  #business(id: string): { biz: BusinessDto; def: BusinessDef } {
    const biz = this.save.businesses.find((b) => b.id === id) ?? fail(ErrorCode.NotFound, 'business not found');
    const def = catalog.business(biz.type) ?? fail(ErrorCode.Internal, `unknown business type ${biz.type}`);
    this.#advance(biz, this.now());
    return { biz, def };
  }

  #advance(biz: BusinessDto, now: number): void {
    const def = catalog.business(biz.type);
    if (!def) return;
    const s = simulateBusiness(def, { supplies: biz.supplies, stock: biz.stock, lastProductionMs: biz.lastProductionAtMs, upgrades: biz.upgrades }, now);
    biz.supplies = s.supplies;
    biz.stock = s.stock;
    biz.lastProductionAtMs = Math.floor(s.lastProductionMs);
  }

  #id(): string {
    return String(this.save.nextId++);
  }

  #addVehicle(catalogueId: string, slot: SlotRef, price: number): VehicleDto {
    const n = this.save.nextId++;
    const v: VehicleDto = {
      id: String(n), catalogueId, plate: plateFor(n), tuning: {}, condition: 1, state: 'stored',
      garagePropertyId: slot.garagePropertyId, garageSlot: slot.garageSlot, insured: false, purchasePrice: price, destroyedAtMs: null,
    };
    this.save.vehicles.push(v);
    return v;
  }

  /** Lines paying `price` ('auto': cash first). Throws insufficient_funds before anything changes. */
  #payment(price: number, pay: PaySource): Array<['cash' | 'bank', number]> {
    if (!Number.isSafeInteger(price) || price <= 0) fail(ErrorCode.Internal, `invalid price ${price}`);
    const b = this.save.balances;
    let fromCash = 0;
    let fromBank = 0;
    if (pay === 'cash') fromCash = price;
    else if (pay === 'bank') fromBank = price;
    else {
      fromCash = Math.min(b.cash, price);
      fromBank = price - fromCash;
    }
    if (fromCash > b.cash || fromBank > b.bank) fail(ErrorCode.InsufficientFunds, 'not enough money', { price });
    const lines: Array<['cash' | 'bank', number]> = [];
    if (fromCash > 0) lines.push(['cash', -fromCash]);
    if (fromBank > 0) lines.push(['bank', -fromBank]);
    return lines;
  }

  #post(lines: Array<['cash' | 'bank', number]>, reason: string): void {
    const b = this.save.balances;
    const next = { ...b };
    for (const [account, amount] of lines) next[account] += amount;
    if (next.cash < 0 || next.bank < 0) fail(ErrorCode.InsufficientFunds, 'not enough money');
    const at = this.now();
    const ledger = this.save.ledger;
    for (const [account, amount] of lines) {
      b[account] += amount;
      const line: LedgerLine = { atMs: at, account, amount, reason, balanceAfter: b[account] };
      ledger.push(line);
    }
    if (ledger.length > LEDGER_CAP) ledger.splice(0, ledger.length - LEDGER_CAP);
  }
}

/** Catalogue price of the vehicle (starter cars have purchase price 0 but a list price). */
function listPrice(v: VehicleDto): number {
  return catalog.vehicle(v.catalogueId)?.price ?? v.purchasePrice;
}
