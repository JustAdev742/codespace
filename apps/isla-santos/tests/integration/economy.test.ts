import { afterAll, describe, expect, it } from 'vitest';
import { addReputation } from '../../src/server/db/repo/characters';
import { grant } from '../../src/server/testing/fixtures';
import { idemKey, type GameClient } from '../../src/server/testing/gameClient';
import { catalog } from '../../src/shared/services/catalog';
import { xpForLevel } from '../../src/shared/services/rules';
import { sleep, startServer, type TestServer } from './harness';

/**
 * The server-validated economy over the socket (port 8797): purchases, insufficient funds,
 * idempotent retries, banking, garage repair/insurance, businesses with server-side
 * production, and a mission paid only from the server's own record of the player's validated
 * positions. The server clock can be moved forward (production over hours).
 */

let offset = 0;
const srv: TestServer | null = await startServer(8797, {}, {}, {}, () => Date.now() + offset);

type Money<T> = { result: T; balances: { cash: number; bank: number }; replayed: boolean };

describe.skipIf(!srv)('economy over the socket (port 8797)', () => {
  const s = srv!;
  afterAll(async () => {
    await s.stop();
  });

  async function inSession(o: { cash?: number; bank?: number; at?: [number, number, number] } = {}) {
    const p = await s.player(o);
    const j = await p.client.join({ mode: 'create', type: 'solo' });
    return { ...p, j };
  }

  it('buys a garage and a vehicle and charges the catalogue prices', async () => {
    const p = await inSession({ bank: 30_000 });
    const st0 = await p.client.call<{ balances: { cash: number; bank: number } }>('character.state');
    expect(st0.balances).toEqual({ cash: 2_500, bank: 42_500 });
    // the starter car fills the street-parking slot: a second car needs a garage
    const noSlot = await p.client.rpc('shop.buyVehicle', { vehicleId: 'vehicle:halden_civica' }, idemKey());
    expect(noSlot.ok ? null : noSlot.e.code).toBe('limit_reached');
    const lockup = await p.client.call<Money<{ property: { propertyId: string }; price: number }>>(
      'shop.buyProperty', { propertyId: 'property:banning_lockup' }, idemKey(),
    );
    expect(lockup.result.price).toBe(catalog.property('property:banning_lockup')!.price);
    // 'auto' pays from cash first, then the bank
    expect(lockup.balances).toEqual({ cash: 0, bank: 42_500 - (26_000 - 2_500) });
    const r = await p.client.call<Money<{ vehicle: { catalogueId: string; state: string; garagePropertyId: string | null }; price: number }>>(
      'shop.buyVehicle', { vehicleId: 'vehicle:halden_civica' }, idemKey(),
    );
    expect(r.result.price).toBe(catalog.vehicle('vehicle:halden_civica')!.price);
    expect(r.result.vehicle).toMatchObject({ catalogueId: 'vehicle:halden_civica', state: 'stored' });
    expect(r.result.vehicle.garagePropertyId).not.toBeNull();
    expect(r.balances).toEqual({ cash: 0, bank: 42_500 + 2_500 - 26_000 - 9_000 });
    expect(r.replayed).toBe(false);
    const garage = await p.client.call<{ vehicles: Array<{ catalogueId: string }> }>('garage.list');
    expect(garage.vehicles.map((v) => v.catalogueId).sort()).toEqual(['vehicle:halden_civica', 'vehicle:halden_civica_starter']);
    // persisted: the HTTP API (another path to the same database) agrees
    const http = await (await fetch(`${s.http}/characters/${p.characterId}`, { headers: { authorization: `Bearer ${p.token}` } })).json();
    expect(http.vehicles.length).toBe(2);
    expect(http.properties.length).toBe(1);
    p.client.close();
  });

  it('refuses purchases the character cannot afford and charges nothing', async () => {
    const p = await inSession();
    const r = await p.client.rpc('shop.buyProperty', { propertyId: 'property:strawberry_corner_flat' }, idemKey()); // 56,000 > 15,000
    expect(r.ok).toBe(false);
    expect(r.ok ? null : r.e.code).toBe('insufficient_funds');
    const cashOnly = await p.client.rpc('shop.buyWeapon', { weaponId: 'weapon:viper_9mm', pay: 'cash' }, idemKey()); // 1,200 <= 2,500 cash
    expect(cashOnly.ok).toBe(true);
    const tooMuchCash = await p.client.rpc('shop.buyItem', { itemId: 'item:heavy_vest', quantity: 1, pay: 'cash' }, idemKey()); // 1,500 > 1,300
    expect(tooMuchCash.ok ? null : tooMuchCash.e.code).toBe('insufficient_funds');
    const st = await p.client.call<{ balances: { cash: number; bank: number }; inventory: { items: Record<string, number> }; properties: unknown[] }>('character.state');
    expect(st.balances).toEqual({ cash: 1_300, bank: 12_500 });
    expect(st.inventory.items['item:heavy_vest']).toBeUndefined();
    expect(st.properties).toEqual([]);
    p.client.close();
  });

  it('never charges twice for a replayed idempotency key', async () => {
    const p = await inSession();
    const key = idemKey();
    const first = await p.client.call<Money<{ weaponId: string }>>('shop.buyWeapon', { weaponId: 'weapon:viper_9mm' }, key);
    const again = await p.client.call<Money<{ weaponId: string }>>('shop.buyWeapon', { weaponId: 'weapon:viper_9mm' }, key);
    expect(first.replayed).toBe(false);
    expect(again.replayed).toBe(true);
    expect(again.balances).toEqual(first.balances);
    expect(first.balances.bank + first.balances.cash).toBe(15_000 - 1_200);
    // five concurrent retries of one new purchase: one charge
    const k2 = idemKey();
    const burst = await Promise.all([1, 2, 3, 4, 5].map(() => p.client.call<Money<unknown>>('shop.buyAmmo', { ammoId: 'ammo:9mm', packs: 1 }, k2)));
    expect(burst.filter((b) => !b.replayed).length).toBe(1);
    const st = await p.client.call<{ balances: { cash: number; bank: number }; inventory: { ammo: Record<string, number> } }>('character.state');
    expect(st.balances.cash + st.balances.bank).toBe(15_000 - 1_200 - 120);
    expect(st.inventory.ammo['ammo:9mm']).toBe(48 + 48);
    // the same key for a different request is refused; money methods require a key
    const mismatch = await p.client.rpc('shop.buyAmmo', { ammoId: 'ammo:9mm', packs: 2 }, k2);
    expect(mismatch.ok ? null : mismatch.e.code).toBe('idempotency_mismatch');
    const noKey = await p.client.rpc('shop.buyAmmo', { ammoId: 'ammo:9mm', packs: 1 });
    expect(noKey.ok ? null : noKey.e.code).toBe('idempotency_required');
    // no amount or price is accepted from the client
    const injected = await p.client.rpc('shop.buyWeapon', { weaponId: 'weapon:warden_45', price: 1 } as never, idemKey());
    expect(injected.ok ? null : injected.e.code).toBe('bad_request');
    p.client.close();
  });

  it('moves money between cash and bank, and uses items server-side', async () => {
    const p = await inSession();
    const dep = await p.client.call<Money<unknown>>('wallet.deposit', { amount: 2_000 }, idemKey());
    expect(dep.balances).toEqual({ cash: 500, bank: 14_500 });
    const wd = await p.client.call<Money<unknown>>('wallet.withdraw', { amount: 4_500 }, idemKey());
    expect(wd.balances).toEqual({ cash: 5_000, bank: 10_000 });
    const over = await p.client.rpc('wallet.withdraw', { amount: 10_001 }, idemKey());
    expect(over.ok ? null : over.e.code).toBe('insufficient_funds');
    await p.client.call('shop.buyItem', { itemId: 'item:light_vest', quantity: 1 }, idemKey());
    const k = idemKey();
    const used = await p.client.call<{ armor: number; left: number; replayed: boolean }>('item.use', { itemId: 'item:light_vest' }, k);
    expect(used).toMatchObject({ armor: 50, left: 0, replayed: false });
    const replay = await p.client.call<{ replayed: boolean }>('item.use', { itemId: 'item:light_vest' }, k);
    expect(replay.replayed).toBe(true);
    const none = await p.client.rpc('item.use', { itemId: 'item:light_vest' }, idemKey());
    expect(none.ok ? null : none.e.code).toBe('invalid_state');
    const st = await p.client.call<{ armor: number }>('character.state');
    expect(st.armor).toBe(50);
    p.client.close();
  });

  it('repairs live damage, insures, and restores a destroyed vehicle through a claim', async () => {
    const p = await inSession({ at: [-2000, 30, 800] });
    const { vehicles } = await p.client.call<{ vehicles: Array<{ id: string }> }>('garage.list');
    const vid = vehicles[0]!.id;
    const out = await p.client.call<{ netId: string }>('garage.retrieve', { vehicleId: vid });
    const netId = Number(out.netId);
    // walk to the car (4 m to the right) and get in
    await sleep(60);
    const h = p.client.pos.heading;
    const vx = p.client.pos.x + Math.cos(h) * 4;
    const vz = p.client.pos.z + Math.sin(h) * 4;
    for (let i = 1; i <= 8; i++) {
      await sleep(60);
      p.client.sendMove({ x: p.client.pos.x + (vx - p.client.pos.x) / (9 - i), y: p.client.pos.y, z: p.client.pos.z + (vz - p.client.pos.z) / (9 - i) });
    }
    await p.client.call('vehicle.enter', { netId });
    // a crash: the driver's physics reports 40% damage (damage only ever goes up server-side)
    await drive(p.client, 1200, { damage: 0.4 });
    await sleep(150);
    const repair = await p.client.call<Money<{ price: number; vehicle: { condition: number } }>>('garage.repair', { vehicleId: vid }, idemKey());
    // 4,500 list price x 4% x 0.4 missing condition = 72
    expect(repair.result.price).toBe(Math.round(4_500 * 0.04 * (1 - Math.round((1 - 0.4) * 255) / 255)));
    expect(repair.result.vehicle.condition).toBe(1);
    await p.client.waitFor(() => p.client.vehicle(netId)!.damage === 0, 1000, 'repaired in snapshots');
    const again = await p.client.rpc('garage.repair', { vehicleId: vid }, idemKey());
    expect(again.ok ? null : again.e.code).toBe('invalid_state'); // nothing to repair
    // starter cars come insured; insuring twice is refused (premiums are tested on bought cars in economy.test.ts)
    const ins = await p.client.rpc('garage.insure', { vehicleId: vid }, idemKey());
    expect(ins.ok ? null : ins.e.code).toBe('invalid_state');
    // wrecked: reported damage reaches 100% -> destroyed by the server
    await drive(p.client, 600, { damage: 1 });
    await p.client.waitFor(() => p.client.eventsOf('vehicle.destroyed').length > 0, 2000, 'vehicle destroyed');
    await sleep(300);
    const g = await p.client.call<{ vehicles: Array<{ id: string; state: string }> }>('garage.list');
    expect(g.vehicles.find((v) => v.id === vid)!.state).toBe('destroyed');
    const claim = await p.client.call<Money<{ deductible: number; vehicle: { state: string; condition: number } }>>('garage.claim', { vehicleId: vid }, idemKey());
    expect(claim.result.vehicle).toMatchObject({ state: 'stored', condition: 1 });
    expect(claim.result.deductible).toBeGreaterThan(0);
    p.client.close();
  });

  it('runs a business: supplies, production simulated by the server over time, sale with XP', async () => {
    const p = await inSession();
    await grant(s.env.db, p.characterId, 0, 400_000);
    await s.env.db.tx((tx) => addReputation(tx, p.characterId, xpForLevel(6)));
    const bought = await p.client.call<Money<{ business: { id: string; type: string } | null }>>(
      'shop.buyProperty', { propertyId: 'property:la_mesa_bonded_warehouse' }, idemKey(),
    );
    const biz = bought.result.business!;
    expect(biz.type).toBe('cargo_warehouse');
    const sup = await p.client.call<Money<{ business: { supplies: number }; price: number }>>('business.buySupplies', { businessId: biz.id, units: 10 }, idemKey());
    expect(sup.result.price).toBe(10 * 900);
    expect(sup.result.business.supplies).toBe(10);
    // nothing to sell yet
    const early = await p.client.rpc('business.sell', { businessId: biz.id }, idemKey());
    expect(early.ok ? null : early.e.code).toBe('invalid_state');
    // two hours pass on the server: 4 crates/hour from 1 supply each
    offset += 2 * 3600_000;
    const list = await p.client.call<{ businesses: Array<{ id: string; stock: number; supplies: number }> }>('business.list');
    const b = list.businesses.find((x) => x.id === biz.id)!;
    expect(b.stock).toBe(8);
    expect(b.supplies).toBe(2);
    const before = await p.client.call<{ character: { repXp: number } }>('character.state');
    const sale = await p.client.call<Money<{ units: number; payout: number; xp: number }>>('business.sell', { businessId: biz.id }, idemKey());
    expect(sale.result.units).toBe(8);
    expect(sale.result.payout).toBe(8 * 2_100);
    expect(sale.result.xp).toBeGreaterThan(0);
    const after = await p.client.call<{ character: { repXp: number } }>('character.state');
    expect(after.character.repXp - before.character.repXp).toBe(sale.result.xp);
    p.client.close();
  });

  it('pays a mission only after the server saw every checkpoint reached, at the catalogue rate', { timeout: 120_000 }, async () => {
    const def = catalog.mission('mission:paper_trail')!;
    const [c0, c1] = def.checkpoints;
    // start 50 m short of the first checkpoint, in the starter car
    const p = await inSession({ at: [c0!.position[0] - 50, 40, c0!.position[1]] });
    const st0 = await p.client.call<{ balances: { cash: number }; character: { repXp: number } }>('character.state');
    const startedAt = Date.now();
    const started = await p.client.call<{ attemptId: string; missionId: string }>('mission.start', { missionId: def.id });
    expect(started.missionId).toBe(def.id);
    // asking to be paid without going anywhere is refused, and pays nothing
    const early = await p.client.rpc('mission.complete', { attemptId: started.attemptId });
    expect(early.ok ? null : early.e.code).toBe('invalid_state');
    const { vehicles } = await p.client.call<{ vehicles: Array<{ id: string }> }>('garage.list');
    const out = await p.client.call<{ netId: string }>('garage.retrieve', { vehicleId: vehicles[0]!.id });
    const h = p.client.pos.heading;
    const vx = p.client.pos.x + Math.cos(h) * 4;
    const vz = p.client.pos.z + Math.sin(h) * 4;
    for (let i = 1; i <= 8; i++) {
      await sleep(60);
      p.client.sendMove({ x: p.client.pos.x + (vx - p.client.pos.x) / (9 - i), y: p.client.pos.y, z: p.client.pos.z + (vz - p.client.pos.z) / (9 - i) });
    }
    await p.client.call('vehicle.enter', { netId: Number(out.netId) });
    // drive to checkpoint 1, then to checkpoint 2, within the compact's 50 m/s
    await driveTo(p.client, c0!.position[0], c0!.position[1], 45);
    await p.client.waitFor(() => p.client.eventsOf('mission.checkpoint').length === 1, 3000, 'checkpoint 1');
    await driveTo(p.client, c1!.position[0], c1!.position[1], 45);
    await p.client.waitFor(() => p.client.eventsOf('mission.checkpoint').length === 2, 3000, 'checkpoint 2');
    expect(p.client.rejections()).toEqual([]);
    // completing faster than distance / 60 m/s (+ stops) is implausible: wait it out if needed
    const wait = def.minDurationS * 1000 - (Date.now() - startedAt) + 500;
    if (wait > 0) await sleep(wait);
    const done = await p.client.rpc('mission.complete', { attemptId: started.attemptId });
    expect(done.ok ? null : done.e).toBeNull();
    const r = (done as { r: { cash: number; xp: number; missionId: string } }).r;
    expect(r.missionId).toBe(def.id);
    expect(r.xp).toBe(def.xp);
    expect(r.cash).toBeGreaterThanOrEqual(def.basePayout);
    const st1 = await p.client.call<{ balances: { cash: number }; character: { repXp: number } }>('character.state');
    expect(st1.balances.cash - st0.balances.cash).toBe(r.cash);
    expect(st1.character.repXp - st0.character.repXp).toBe(def.xp);
    // paid once: a second completion of the same attempt changes nothing
    const replay = await p.client.rpc('mission.complete', { attemptId: started.attemptId });
    const st2 = await p.client.call<{ balances: { cash: number } }>('character.state');
    expect(st2.balances.cash).toBe(st1.balances.cash);
    expect(replay.ok ? (replay.r as { cash: number }).cash : 0).toBe(replay.ok ? r.cash : 0);
    p.client.close();
  });
});

/** Drive in place-ish (slowly forward) for `ms`, reporting vehicle damage. */
async function drive(c: GameClient, ms: number, o: { damage: number }): Promise<void> {
  const end = performance.now() + ms;
  while (performance.now() < end) {
    await sleep(50);
    c.sendMove({ x: c.pos.x, y: c.pos.y, z: c.pos.z - 0.1, mode: 'vehicle', vehicle: { speed: 2, damage: o.damage } });
  }
}

/** Drive straight to (x, z), accelerating at 6 m/s^2 up to `top` m/s and braking near the end. */
async function driveTo(c: GameClient, x: number, z: number, top: number): Promise<void> {
  let speed = 0;
  let last = performance.now();
  for (;;) {
    await sleep(50);
    const now = performance.now();
    const dt = (now - last) / 1000;
    last = now;
    const dx = x - c.pos.x;
    const dz = z - c.pos.z;
    const dist = Math.hypot(dx, dz);
    if (dist < 2) return;
    const brake = Math.sqrt(2 * 6 * dist);
    speed = Math.min(top, speed + 6 * dt, brake);
    const step = Math.min(dist, speed * dt);
    const ux = dx / dist;
    const uz = dz / dist;
    const heading = Math.atan2(ux, -uz);
    c.sendMove({
      x: c.pos.x + ux * step, y: c.pos.y, z: c.pos.z + uz * step, heading, vx: ux * speed, vy: 0, vz: uz * speed,
      mode: 'vehicle', vehicle: { heading, speed, throttle: 0.8 },
    });
  }
}
