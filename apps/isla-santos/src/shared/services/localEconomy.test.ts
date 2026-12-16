import { describe, expect, it } from 'vitest';
import { isServiceError } from './api';
import { BUSINESSES, catalog } from './catalog';
import { LocalEconomy } from './localEconomy';
import { propertyResaleValue, xpForLevel } from './rules';
import { newSave } from './save';

function economy(cash = 2_500, bank = 12_500, nowMs = 1_000_000) {
  let now = nowMs;
  const save = newSave({ name: 'Tester', nowMs: now, balances: { cash, bank } });
  const eco = new LocalEconomy(save, () => now);
  return { save, eco, advance: (ms: number) => (now += ms) };
}

function code(fn: () => unknown): string | null {
  try {
    fn();
    return null;
  } catch (e) {
    if (isServiceError(e)) return e.code;
    throw e;
  }
}

describe('LocalEconomy (single-player rules)', () => {
  it('buys a level-1 vehicle into a free slot, cash first then bank', () => {
    const { eco, save } = economy(2_500, 60_000);
    // the starter car holds the only street slot: no room without a garage
    expect(code(() => eco.buyVehicle('vehicle:halden_civica'))).toBe('limit_reached');
    eco.buyProperty('property:banning_lockup');
    expect(save.balances).toEqual({ cash: 0, bank: 62_500 - 26_000 });
    const r = eco.buyVehicle('vehicle:halden_civica');
    expect(r.price).toBe(9_000);
    expect(r.vehicle?.garagePropertyId).toBe(save.properties[0]!.id);
    expect(r.vehicle?.garageSlot).toBe(0);
    expect(save.balances).toEqual({ cash: 0, bank: 62_500 - 26_000 - 9_000 });
  });

  it('refuses purchases it cannot afford without changing anything', () => {
    const { eco, save } = economy();
    const before = JSON.stringify(save);
    expect(code(() => eco.buyProperty('property:banning_lockup'))).toBe('insufficient_funds');
    expect(JSON.stringify(save)).toBe(before);
  });

  it('enforces level requirements and per-kind limits', () => {
    const { eco, save } = economy(0, 10_000_000);
    expect(code(() => eco.buyVehicle('vehicle:brisa_sereno_lx'))).toBe('forbidden');
    save.character.repXp = xpForLevel(20);
    eco.buyProperty('property:banning_lockup');
    eco.buyProperty('property:chamberlain_garage');
    eco.buyProperty('property:mission_row_garage');
    expect(code(() => eco.buyProperty('property:la_mesa_garage'))).toBe('limit_reached');
    expect(code(() => eco.buyProperty('property:banning_lockup'))).toBe('already_owned');
  });

  it('pays from the chosen source only', () => {
    const { eco } = economy(100, 50_000);
    expect(code(() => eco.buyWeapon('weapon:viper_9mm', 'cash'))).toBe('insufficient_funds');
    const r = eco.buyWeapon('weapon:viper_9mm', 'bank');
    expect(r.balances).toEqual({ cash: 100, bank: 48_800 });
    expect(r.quantity).toBe(48);
    expect(code(() => eco.buyWeapon('weapon:viper_9mm'))).toBe('already_owned');
  });

  it('sells a property back for the resale rate, refusing while its garage is in use', () => {
    const { eco, save } = economy(0, 200_000);
    const bought = eco.buyProperty('property:banning_lockup');
    eco.buyVehicle('vehicle:halden_civica'); // goes into the lock-up
    const owned = bought.property!.id;
    expect(code(() => eco.sellProperty(owned))).toBe('invalid_state');
    save.vehicles = save.vehicles.filter((v) => v.garagePropertyId !== owned);
    const cashBefore = save.balances.cash;
    const r = eco.sellProperty(owned);
    expect(r.refund).toBe(propertyResaleValue(26_000));
    expect(save.balances.cash).toBe(cashBefore + 13_000);
    expect(save.properties).toHaveLength(0);
  });

  it('runs a business: supplies, production over time, upgrade, sale with XP', () => {
    const { eco, save, advance } = economy(0, 5_000_000);
    save.character.repXp = xpForLevel(12);
    const r = eco.buyProperty('property:lantern_room');
    const biz = r.business!;
    const def = BUSINESSES.nightclub;
    eco.buySupplies(biz.id, def.supplyCapacity);
    expect(code(() => eco.buySupplies(biz.id, 1))).toBe('limit_reached');
    expect(code(() => eco.sellStock(biz.id))).toBe('invalid_state');
    advance(3_600_000);
    const stock = eco.businesses().find((b) => b.id === biz.id)!.stock;
    expect(stock).toBeGreaterThan(0);
    const xpBefore = save.character.repXp;
    const sale = eco.sellStock(biz.id);
    expect(sale.units).toBe(stock);
    expect(sale.payout).toBe(sale.units * def.unitValue);
    expect(save.character.repXp - xpBefore).toBe(sale.xp);
    eco.buyUpgrade(biz.id, 'equipment');
    expect(code(() => eco.buyUpgrade(biz.id, 'equipment'))).toBe('already_owned');
  });

  it('repairs, insures and claims vehicles at catalogue-derived prices', () => {
    const { eco, save } = economy(0, 100_000);
    const car = save.vehicles[0]!;
    expect(eco.repairQuote(car.id)).toBeNull();
    eco.retrieveVehicle(car.id);
    eco.storeVehicle(car.id, 0.5);
    const quote = eco.repairQuote(car.id)!;
    expect(quote).toBe(Math.max(50, Math.round(catalog.vehicle(car.catalogueId)!.price * 0.04 * 0.5)));
    expect(eco.repairVehicle(car.id).price).toBe(quote);
    expect(code(() => eco.claimInsurance(car.id))).toBe('invalid_state');
    eco.insureVehicle(car.id);
    eco.destroyVehicle(car.id);
    expect(code(() => eco.retrieveVehicle(car.id))).toBe('invalid_state');
    const claim = eco.claimInsurance(car.id);
    expect(claim.vehicle.state).toBe('stored');
    expect(claim.price).toBe(250);
  });

  it('customises with cosmetic options only, charging only for changes', () => {
    const { eco, save } = economy(0, 50_000);
    const car = save.vehicles[0]!;
    const r = eco.customiseVehicle(car.id, { paint: 'paint:sunset_amber', wheels: 'wheels:split_5' });
    expect(r.price).toBe(900 + 1_100 + 100);
    expect(r.vehicle.tuning).toEqual({ paint: 'paint:sunset_amber', wheels: 'wheels:split_5' });
    expect(code(() => eco.customiseVehicle(car.id, { paint: 'paint:sunset_amber' }))).toBe('invalid_state');
    expect(code(() => eco.customiseVehicle(car.id, { paint: 'paint:midnight_chrome' }))).toBe('forbidden');
    expect(code(() => eco.customiseVehicle(car.id, { paint: 'wheels:split_5' }))).toBe('not_found');
  });

  it('pays missions from the catalogue and enforces time, order and cooldown', () => {
    const { eco, save, advance } = economy();
    const m = catalog.mission('mission:paper_trail')!;
    expect(code(() => eco.completeMission(m.id, m.timeLimitS + 1))).toBe('invalid_state');
    if (m.minDurationS > 0) expect(code(() => eco.completeMission(m.id, m.minDurationS - 1))).toBe('invalid_state');
    const r = eco.completeMission(m.id, m.parS);
    expect(r.cash).toBe(Math.round(m.basePayout * 1.25));
    expect(r.xp).toBe(m.xp);
    expect(save.character.repXp).toBe(m.xp);
    expect(code(() => eco.completeMission(m.id, m.parS))).toBe('invalid_state'); // cooldown
    advance(m.cooldownS * 1000);
    expect(eco.completeMission(m.id, m.timeLimitS).bonus).toBe(0);
    expect(save.missions[m.id]!.completions).toBe(2);
    save.character.repXp = xpForLevel(5);
    expect(code(() => eco.completeMission('mission:trust_job', 1000))).toBe('forbidden'); // needs the recon first
  });

  it('keeps balances consistent with the ledger', () => {
    const { eco, save } = economy(5_000, 100_000);
    eco.buyProperty('property:banning_lockup');
    eco.buyVehicle('vehicle:brisa_sereno');
    eco.transfer('bank', 1_000);
    eco.buyItem('item:trauma_kit', 2);
    const sum = { cash: 0, bank: 0 };
    for (const l of save.ledger) sum[l.account] += l.amount;
    expect(sum).toEqual(save.balances);
  });
});
