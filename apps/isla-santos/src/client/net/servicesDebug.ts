import { registerDebug } from '../core/debug';
import { isServiceError, type PurchaseRequest } from '../../shared/services/api';
import type { GameServices } from './services/tokens';

/**
 * Debug/automation commands for the game services in every mode (window.__ISLA__):
 *
 *   svcState()                       balances, level, owned properties/vehicles, current save slot
 *   svcPurchase(kind, id, n?)        a purchase through EconomyService (vehicle | property | weapon
 *                                    | ammo | item; n = packs or quantity)
 *   svcDeposit(amount) / svcWithdraw(amount)
 *   saveSlots()                      the save slots (single-player: IndexedDB)
 *   saveNow(slot?)                   write the game now (default: the current slot)
 *   saveLoad(slot)                   load a slot
 *
 * Failures resolve to { error: code, message } (a refusal is a result, not an exception).
 */
export function registerServicesDebug(s: GameServices): void {
  const safe = <A extends unknown[], R>(fn: (...a: A) => Promise<R>) => async (...a: A): Promise<R | { error: string; message: string }> => {
    try {
      return await fn(...a);
    } catch (e) {
      if (isServiceError(e)) return { error: e.code, message: e.message };
      return { error: 'exception', message: e instanceof Error ? e.message : String(e) };
    }
  };
  registerDebug('svcState', () => ({
    backend: s.economy.backend,
    balances: { ...s.economy.balances() },
    level: s.progression.view().level,
    xp: s.progression.view().xp,
    properties: s.property.owned().map((p) => p.propertyId),
    vehicles: s.garage.vehicles().map((v) => ({ id: v.id, model: v.catalogueId, state: v.state })),
    slot: s.save.current(),
    lastSavedAtMs: s.save.lastSavedAtMs(),
  }));
  registerDebug('svcPurchase', safe(async (kind: PurchaseRequest['kind'], id: string, n?: number) => {
    const req = (kind === 'ammo' ? { kind, id, packs: n ?? 1 } : kind === 'item' ? { kind, id, quantity: n ?? 1 } : { kind, id }) as PurchaseRequest;
    const r = await s.economy.purchase(req);
    return { price: r.price, balances: { ...r.balances } };
  }));
  registerDebug('svcDeposit', safe(async (amount: number) => ({ ...(await s.economy.deposit(Number(amount))) })));
  registerDebug('svcWithdraw', safe(async (amount: number) => ({ ...(await s.economy.withdraw(Number(amount))) })));
  registerDebug('saveSlots', safe(async () => s.save.slots()));
  registerDebug('saveNow', safe(async (slot?: string) => s.save.save(slot)));
  registerDebug('saveLoad', safe(async (slot: string) => {
    await s.save.load(slot);
    return { slot: s.save.current(), balances: { ...s.economy.balances() } };
  }));
}
