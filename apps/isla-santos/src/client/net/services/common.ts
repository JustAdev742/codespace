import type {
  BusinessStatus, GarageCapacity, GarageSpace, LedgerLine, OfferStatus, ProgressionView, PropertyOffer, SpawnChoice, Unlock, Unsubscribe,
} from '../../../shared/services/api';
import {
  BASE_GARAGE_SLOTS, MISSIONS, PROPERTIES, PROPERTY_LIMITS, VEHICLES, WEAPONS, catalog,
} from '../../../shared/services/catalog';
import { MOD_OPTIONS } from '../../../shared/services/catalogMods';
import type { BalancesDto, BusinessDto, PropertyDto, VehicleDto } from '../../../shared/services/dto';
import { businessRate, businessSaleValue, levelForXp, repairPrice, simulateBusiness, xpForLevel } from '../../../shared/services/rules';

/**
 * Pieces both service backends share (online team): a tiny change emitter and the derived
 * views (property offers, progression, unlocks, garage spaces, business projections) that are
 * computed the same way from local saves and from server state, so UI code never cares which
 * backend it talks to. Online these views are display-only; the server re-checks everything.
 */

export class Emitter<T> {
  readonly #fns = new Set<(v: T) => void>();

  on(fn: (v: T) => void): Unsubscribe {
    this.#fns.add(fn);
    return () => this.#fns.delete(fn);
  }

  emit(v: T): void {
    for (const fn of [...this.#fns]) {
      try {
        fn(v);
      } catch (e) {
        console.error('[services] listener threw', e);
      }
    }
  }
}

export function progressionView(xp: number): ProgressionView {
  const level = levelForXp(xp);
  const levelXp = xpForLevel(level);
  const nextLevelXp = xpForLevel(level + 1);
  return { level, xp, levelXp, nextLevelXp, progress: nextLevelXp > levelXp ? (xp - levelXp) / (nextLevelXp - levelXp) : 1 };
}

/** Everything that unlocks at exactly `level`, from every catalogue. */
export function unlocksAt(level: number): Unlock[] {
  const out: Unlock[] = [];
  for (const v of VEHICLES) if (v.shop && v.minLevel === level) out.push({ kind: 'vehicle', id: v.id, name: `${v.brand} ${v.model}`, minLevel: v.minLevel });
  for (const w of WEAPONS) if (w.minLevel === level) out.push({ kind: 'weapon', id: w.id, name: w.name, minLevel: w.minLevel });
  for (const p of PROPERTIES) if (p.minLevel === level) out.push({ kind: 'property', id: p.id, name: p.name, minLevel: p.minLevel });
  for (const m of MISSIONS) if (m.minLevel === level) out.push({ kind: 'mission', id: m.id, name: m.name, minLevel: m.minLevel });
  for (const o of MOD_OPTIONS) if (o.minLevel === level && o.price > 0) out.push({ kind: 'mod', id: o.id, name: o.name, minLevel: o.minLevel });
  return out;
}

/** What the character can do about every property listing now (same checks as the server). */
export function propertyOffers(owned: readonly PropertyDto[], level: number, balances: BalancesDto): PropertyOffer[] {
  const funds = balances.cash + balances.bank;
  const byKind = new Map<string, number>();
  for (const p of owned) {
    const kind = catalog.property(p.propertyId)?.kind;
    if (kind) byKind.set(kind, (byKind.get(kind) ?? 0) + 1);
  }
  return PROPERTIES.map((listing) => {
    const mine = owned.find((p) => p.propertyId === listing.id) ?? null;
    let status: OfferStatus = 'available';
    let reason: string | null = null;
    if (mine) status = 'owned';
    else if (level < listing.minLevel) {
      status = 'locked';
      reason = `Requires reputation level ${listing.minLevel}`;
    } else if ((byKind.get(listing.kind) ?? 0) >= PROPERTY_LIMITS[listing.kind]) {
      status = 'limit';
      reason = `You own the most ${listing.kind} properties allowed (${PROPERTY_LIMITS[listing.kind]})`;
    } else if (funds < listing.price) {
      status = 'unaffordable';
      reason = `You need ${formatDollars(listing.price - funds)} more`;
    }
    return { listing, status, owned: mine, reason };
  });
}

export function spawnChoices(owned: readonly PropertyDto[]): SpawnChoice[] {
  const out: SpawnChoice[] = [];
  for (const p of owned) {
    const l = catalog.property(p.propertyId);
    if (!l || l.kind === 'garage' || l.kind === 'warehouse' || l.kind === 'facility') continue;
    out.push({ ownedPropertyId: p.id, propertyId: l.id, name: l.name, x: l.position[0], z: l.position[1] });
  }
  return out;
}

export function garageCapacity(vehicles: readonly VehicleDto[], properties: readonly PropertyDto[]): GarageCapacity {
  const spaces: GarageSpace[] = [{ ownedPropertyId: null, name: 'Street parking', slots: BASE_GARAGE_SLOTS, used: 0 }];
  for (const p of properties) {
    const l = catalog.property(p.propertyId);
    if (l && l.garageSlots > 0) spaces.push({ ownedPropertyId: p.id, name: l.name, slots: l.garageSlots, used: 0 });
  }
  for (const v of vehicles) {
    const s = spaces.find((sp) => sp.ownedPropertyId === v.garagePropertyId);
    if (s) s.used++;
  }
  let total = 0;
  let used = 0;
  for (const s of spaces) {
    total += s.slots;
    used += s.used;
  }
  return { total, used, spaces };
}

export function repairQuote(v: VehicleDto | undefined): number | null {
  if (!v || v.state === 'destroyed' || v.condition >= 0.999) return null;
  const listing = catalog.vehicle(v.catalogueId);
  return repairPrice(listing?.price ?? v.purchasePrice, v.condition);
}

/** A business with its production projected to `nowMs` by the shared rules. */
export function businessStatus(b: BusinessDto, nowMs: number): BusinessStatus | null {
  const def = catalog.business(b.type);
  if (!def) return null;
  const sim = simulateBusiness(def, { supplies: b.supplies, stock: b.stock, lastProductionMs: b.lastProductionAtMs, upgrades: b.upgrades }, nowMs);
  const property = PROPERTIES.find((p) => p.business === b.type) ?? null;
  return {
    ...b,
    name: property?.name ?? def.name,
    def,
    projected: { supplies: sim.supplies, stock: sim.stock, saleValue: businessSaleValue(def, sim.stock, b.upgrades), unitsPerHour: businessRate(def, b.upgrades) },
  };
}

/** Server statement lines (HTTP /characters/:id/statement) as ledger lines. */
export function ledgerFromStatement(lines: ReadonlyArray<{ at: string; reason: string; wallet: string; amount: number; balanceAfter: number }>): LedgerLine[] {
  return lines.map((l) => ({
    atMs: Date.parse(l.at),
    account: l.wallet === 'bank' ? 'bank' : 'cash',
    amount: l.amount,
    reason: l.reason,
    balanceAfter: l.balanceAfter,
  }));
}

export function formatDollars(n: number): string {
  return `$${Math.round(n).toLocaleString('en-US')}`;
}
