import { afterAll, describe, expect, it } from 'vitest';
import { DEFAULT_APPEARANCE } from '../../client/core/contracts';
import { BUSINESSES, catalog } from '../../shared/services/catalog';
import { GameError } from '../errors';
import { auditLedger, getBalances } from '../db/repo/ledger';
import { listVehicles, markVehicleDestroyed, markVehicleOut, markVehicleStored } from '../db/repo/vehicles';
import { getInventory } from '../db/repo/inventory';
import { silentLogger } from '../log';
import { openTestDb } from '../testing/testEnv';
import { idem, makeAccount, makeCharacter } from '../testing/fixtures';
import { CharacterService } from './characters';
import { Economy, paymentLines } from './economy';

const env = await openTestDb();

describe('paymentLines', () => {
  it('pays cash first then bank in auto mode, and refuses what cannot be paid', () => {
    expect(paymentLines('1', { cash: 300, bank: 1000 }, 500, 'auto')).toEqual([
      { characterId: '1', kind: 'cash', amount: -300 },
      { characterId: '1', kind: 'bank', amount: -200 },
      { system: 'system:vendor', amount: 500 },
    ]);
    expect(() => paymentLines('1', { cash: 300, bank: 1000 }, 500, 'cash')).toThrow(GameError);
    expect(() => paymentLines('1', { cash: 300, bank: 100 }, 500, 'auto')).toThrow(/not enough money/);
  });
});

describe.skipIf(!env)('economy (PostgreSQL)', () => {
  afterAll(async () => env?.drop());
  let now = Date.UTC(2026, 11, 16, 12, 0, 0);
  const economy = () => new Economy(env!.db, silentLogger(), () => now);

  it('creates characters with ledger-backed starting funds, a starter car and at most two slots', async () => {
    const { db } = env!;
    const svc = new CharacterService(db, { startingCash: 2500, startingBank: 12500 }, silentLogger());
    const accountId = await makeAccount(db);
    const created = await Promise.all([0, 1, 2].map((k) => svc.create(accountId, { name: `Rosa ${k}`, appearance: DEFAULT_APPEARANCE }).catch((e: unknown) => e)));
    const ok = created.filter((c) => !(c instanceof Error));
    expect(ok).toHaveLength(2);
    expect(created.find((c) => c instanceof GameError)).toMatchObject({ code: 'limit_reached' });
    const list = await svc.list(accountId);
    expect(list.map((c) => [c.cash, c.bank])).toEqual([
      [2500, 12500],
      [2500, 12500],
    ]);
    const cars = await listVehicles(db, list[0]!.id);
    expect(cars).toHaveLength(1);
    expect(cars[0]).toMatchObject({ catalogueId: 'vehicle:halden_civica_starter', state: 'stored', garagePropertyId: null, insured: true });
    await expect(svc.create(accountId, { name: '', appearance: DEFAULT_APPEARANCE })).rejects.toMatchObject({ code: 'bad_request' });
    await expect(svc.create(accountId, { name: 'Fine Name', appearance: { ...DEFAULT_APPEARANCE, height: 7 } })).rejects.toMatchObject({ code: 'bad_request' });
  });

  it('two concurrent purchases cannot spend the same money twice', async () => {
    const { db } = env!;
    const price = catalog.weapon('weapon:viper_9mm')!.price; // 1200
    const { characterId } = await makeCharacter(db, { cash: price + 500 });
    const eco = economy();
    const results = await Promise.allSettled([
      eco.buyWeapon(characterId, idem(), { weaponId: 'weapon:viper_9mm', pay: 'cash' }),
      eco.buyWeapon(characterId, idem(), { weaponId: 'weapon:viper_9mm', pay: 'cash' }),
    ]);
    expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
    const rejected = results.find((r) => r.status === 'rejected') as PromiseRejectedResult;
    expect(rejected.reason).toBeInstanceOf(GameError);
    expect(await getBalances(db, characterId)).toEqual({ cash: 500, bank: 0 });

    // different items, money for only one of them: exactly one succeeds
    const both = await makeCharacter(db, { cash: 1600 });
    const r2 = await Promise.allSettled([
      eco.buyWeapon(both.characterId, idem(), { weaponId: 'weapon:viper_9mm' }),
      eco.buyItem(both.characterId, idem(), { itemId: 'item:trauma_kit', quantity: 2 }), // 700
    ]);
    const okCount = r2.filter((r) => r.status === 'fulfilled').length;
    expect(okCount).toBe(1);
    const bal = await getBalances(db, both.characterId);
    expect([1600 - 1200, 1600 - 700]).toContain(bal.cash);
  });

  it('many concurrent purchases never overdraw: exactly floor(money / price) succeed', async () => {
    const { db } = env!;
    const pack = catalog.ammo('ammo:9mm')!; // 48 rounds for 120
    const { characterId } = await makeCharacter(db, { cash: 1000 });
    const eco = economy();
    const results = await Promise.allSettled(Array.from({ length: 20 }, () => eco.buyAmmo(characterId, idem(), { ammoId: pack.id, packs: 1 })));
    const ok = results.filter((r) => r.status === 'fulfilled').length;
    expect(ok).toBe(Math.floor(1000 / pack.packPrice)); // 8
    for (const r of results) if (r.status === 'rejected') expect((r.reason as GameError).code).toBe('insufficient_funds');
    expect(await getBalances(db, characterId)).toEqual({ cash: 1000 - ok * pack.packPrice, bank: 0 });
    expect((await getInventory(db, characterId)).ammo[pack.id]).toBe(ok * pack.packSize);
    expect((await auditLedger(db)).ok).toBe(true);
  });

  it('retrying a purchase with the same idempotency key charges once and returns the same result', async () => {
    const { db } = env!;
    const { characterId } = await makeCharacter(db, { cash: 100, bank: 50_000 });
    const eco = economy();
    await eco.buyProperty(characterId, idem(), { propertyId: 'property:banning_lockup' }); // 26k garage, 2 slots
    const key = idem();
    const [a, b, c] = await Promise.all([0, 1, 2].map(() => eco.buyVehicle(characterId, key, { vehicleId: 'vehicle:halden_civica' })));
    const fresh = [a!, b!, c!].filter((r) => !r.replayed);
    expect(fresh).toHaveLength(1);
    expect(a!.result).toEqual(b!.result);
    expect(b!.result).toEqual(c!.result);
    const again = await eco.buyVehicle(characterId, key, { vehicleId: 'vehicle:halden_civica' });
    expect(again.replayed).toBe(true);
    expect(again.result.vehicle.plate).toBe(a!.result.vehicle.plate);
    expect((await listVehicles(db, characterId)).filter((v) => v.catalogueId === 'vehicle:halden_civica')).toHaveLength(1);
    expect(await getBalances(db, characterId)).toEqual({ cash: 0, bank: 50_100 - 26_000 - 9_000 });
    await expect(eco.buyVehicle(characterId, key, { vehicleId: 'vehicle:atlas_courier' })).rejects.toMatchObject({ code: 'idempotency_mismatch' });
    await expect(eco.buyVehicle(characterId, 'short', { vehicleId: 'vehicle:halden_civica' })).rejects.toMatchObject({ code: 'idempotency_required' });
  });

  it('enforces catalogue rules: unknown ids, level, ownership, garage space and carry limits', async () => {
    const { db } = env!;
    const eco = economy();
    const { characterId } = await makeCharacter(db, { cash: 5_000_000 });
    await expect(eco.buyVehicle(characterId, idem(), { vehicleId: 'vehicle:does_not_exist' })).rejects.toMatchObject({ code: 'not_found' });
    await expect(eco.buyVehicle(characterId, idem(), { vehicleId: 'vehicle:halden_civica_starter' })).rejects.toMatchObject({ code: 'not_found' });
    await expect(eco.buyVehicle(characterId, idem(), { vehicleId: 'vehicle:corvalis_ignis' })).rejects.toMatchObject({ code: 'forbidden' });
    // the starter car already uses the only street slot
    await expect(eco.buyVehicle(characterId, idem(), { vehicleId: 'vehicle:halden_civica' })).rejects.toMatchObject({ code: 'limit_reached' });
    await eco.buyWeapon(characterId, idem(), { weaponId: 'weapon:viper_9mm' });
    await expect(eco.buyWeapon(characterId, idem(), { weaponId: 'weapon:viper_9mm' })).rejects.toMatchObject({ code: 'already_owned' });
    await expect(eco.buyItem(characterId, idem(), { itemId: 'item:heavy_vest', quantity: 4 })).rejects.toMatchObject({ code: 'limit_reached' });
    await expect(eco.buyItem(characterId, idem(), { itemId: 'item:heavy_vest', quantity: 1.5 })).rejects.toMatchObject({ code: 'bad_request' });
    await eco.buyProperty(characterId, idem(), { propertyId: 'property:banning_lockup' });
    await expect(eco.buyProperty(characterId, idem(), { propertyId: 'property:banning_lockup' })).rejects.toMatchObject({ code: 'already_owned' });
    // nothing above changed the money except the two successful purchases
    expect(await getBalances(db, characterId)).toEqual({ cash: 5_000_000 - 1_200 - 26_000, bank: 0 });
  });

  it('runs a business on server time: supplies, production while offline, upgrade, sale', async () => {
    const { db } = env!;
    const eco = economy();
    const { characterId } = await makeCharacter(db, { cash: 10_000, bank: 2_000_000, level: 20 });
    const bought = await eco.buyProperty(characterId, idem(), { propertyId: 'property:la_mesa_bonded_warehouse', pay: 'bank' });
    const biz = bought.result.business!;
    expect(biz).toMatchObject({ type: 'cargo_warehouse', supplies: 0, stock: 0 });
    const def = BUSINESSES.cargo_warehouse;

    await eco.buySupplies(characterId, idem(), { businessId: biz.id, units: 10 });
    await expect(eco.buySupplies(characterId, idem(), { businessId: biz.id, units: def.supplyCapacity })).rejects.toMatchObject({ code: 'limit_reached' });
    await expect(eco.sellStock(characterId, idem(), { businessId: biz.id })).rejects.toMatchObject({ code: 'invalid_state' });

    now += 2 * 3_600_000; // two hours offline: 4 units/h, limited by 10 supplies (1 per unit)
    const [listed] = await eco.businesses(characterId);
    expect(listed).toMatchObject({ stock: 8, supplies: 2 });
    const cashBefore = (await getBalances(db, characterId)).cash;
    const sale = await eco.sellStock(characterId, idem(), { businessId: biz.id });
    expect(sale.result.units).toBe(8);
    expect(sale.result.payout).toBe(8 * def.unitValue);
    expect(sale.balances.cash).toBe(cashBefore + 8 * def.unitValue);

    const up = await eco.buyUpgrade(characterId, idem(), { businessId: biz.id, upgradeId: 'staff', pay: 'bank' });
    expect(up.result.business.upgrades).toEqual(['staff']);
    await expect(eco.buyUpgrade(characterId, idem(), { businessId: biz.id, upgradeId: 'staff' })).rejects.toMatchObject({ code: 'already_owned' });
    await expect(eco.buyUpgrade(characterId, idem(), { businessId: biz.id, upgradeId: 'gold_plating' })).rejects.toMatchObject({ code: 'not_found' });
    // another character cannot touch this business
    const other = await makeCharacter(db, { cash: 10_000 });
    await expect(eco.sellStock(other.characterId, idem(), { businessId: biz.id })).rejects.toMatchObject({ code: 'not_found' });
    expect((await auditLedger(db)).ok).toBe(true);
  });

  it('insurance: a destroyed insured car comes back for the deductible', async () => {
    const { db } = env!;
    const eco = economy();
    const { characterId } = await makeCharacter(db, { cash: 1_000 });
    const [starter] = await listVehicles(db, characterId);
    await markVehicleOut(db, characterId, starter!.id, 'session-a');
    await expect(markVehicleOut(db, characterId, starter!.id, 'session-b')).rejects.toMatchObject({ code: 'invalid_state' });
    await markVehicleDestroyed(db, characterId, starter!.id);
    await expect(markVehicleStored(db, characterId, starter!.id, 1)).rejects.toMatchObject({ code: 'invalid_state' });
    const claim = await eco.claimInsurance(characterId, idem(), { vehicleId: starter!.id });
    expect(claim.result.deductible).toBe(250); // max(250, 5% of 4500)
    expect(claim.result.vehicle).toMatchObject({ state: 'stored', condition: 1, destroyedAtMs: null });
    expect(claim.balances.cash).toBe(750);
    await expect(eco.claimInsurance(characterId, idem(), { vehicleId: starter!.id })).rejects.toMatchObject({ code: 'invalid_state' });
  });

  it('moves money between cash and bank and refuses overdrafts', async () => {
    const { db } = env!;
    const eco = economy();
    const { characterId } = await makeCharacter(db, { cash: 300, bank: 0 });
    const r = await eco.transfer(characterId, idem(), { from: 'cash', amount: 200 });
    expect(r.balances).toEqual({ cash: 100, bank: 200 });
    await expect(eco.transfer(characterId, idem(), { from: 'cash', amount: 101 })).rejects.toMatchObject({ code: 'insufficient_funds' });
    await expect(eco.transfer(characterId, idem(), { from: 'cash', amount: -5 })).rejects.toMatchObject({ code: 'bad_request' });
    await expect(eco.transfer(characterId, idem(), { from: 'vault', amount: 5 })).rejects.toMatchObject({ code: 'bad_request' });
    const statement = await eco.statement(characterId);
    expect(statement[0]).toMatchObject({ reason: 'wallet.transfer' });
  });
});
