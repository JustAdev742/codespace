import { afterAll, describe, expect, it } from 'vitest';
import { DEFAULT_APPEARANCE } from '../../src/client/core/contracts';
import { addReputation } from '../../src/server/db/repo/characters';
import { idemKey } from '../../src/server/testing/gameClient';
import { MOD_LABOUR_FEE, modOption } from '../../src/shared/services/catalogMods';
import { propertyResaleValue, xpForLevel } from '../../src/shared/services/rules';
import { startServer, type TestServer } from './harness';

/**
 * Game-service endpoints added for the online client (port 8803): selling a property back,
 * cosmetic vehicle customisation, the public session browser (GET /sessions), appearance
 * changes, and career stats in character.state.
 */

const srv: TestServer | null = await startServer(8803);

type Money<T> = { result: T; balances: { cash: number; bank: number }; replayed: boolean };

describe.skipIf(!srv)('game services (port 8803)', () => {
  const s = srv!;
  afterAll(async () => {
    await s.stop();
  });

  const get = async (path: string, token: string) => {
    const r = await fetch(s.http + path, { headers: { authorization: `Bearer ${token}` } });
    return { status: r.status, body: (await r.json()) as any };
  };

  it('sells a property back for half its price, refusing while its garage holds a car', async () => {
    const p = await s.player({ bank: 100_000 });
    await p.client.join({ mode: 'create', type: 'solo' });
    const bought = await p.client.call<Money<{ property: { id: string } }>>('shop.buyProperty', { propertyId: 'property:banning_lockup' }, idemKey());
    const owned = bought.result.property.id;
    const car = await p.client.call<Money<{ vehicle: { id: string; garagePropertyId: string } }>>('shop.buyVehicle', { vehicleId: 'vehicle:halden_civica' }, idemKey());
    expect(car.result.vehicle.garagePropertyId).toBe(owned);
    const refused = await p.client.rpc('shop.sellProperty', { ownedPropertyId: owned }, idemKey());
    expect(refused.ok ? null : refused.e.code).toBe('invalid_state');
    // a property without vehicles in it sells; the refund comes back as cash, once
    const flat = await p.client.call<Money<{ property: { id: string } }>>('shop.buyProperty', { propertyId: 'property:chamberlain_garage' }, idemKey());
    const before = flat.balances;
    const key = idemKey();
    const sold = await p.client.call<Money<{ propertyId: string; refund: number }>>('shop.sellProperty', { ownedPropertyId: flat.result.property.id }, key);
    expect(sold.result).toEqual({ propertyId: 'property:chamberlain_garage', refund: propertyResaleValue(44_000) });
    expect(sold.balances).toEqual({ cash: before.cash + 22_000, bank: before.bank });
    const again = await p.client.call<Money<{ refund: number }>>('shop.sellProperty', { ownedPropertyId: flat.result.property.id }, key);
    expect(again.replayed).toBe(true);
    expect(again.balances).toEqual(sold.balances);
    const gone = await p.client.rpc('shop.sellProperty', { ownedPropertyId: flat.result.property.id }, idemKey());
    expect(gone.ok ? null : gone.e.code).toBe('not_found');
    p.client.close();
  });

  it('customises a vehicle with catalogue prices and level gates', async () => {
    const p = await s.player({ bank: 20_000 });
    await p.client.join({ mode: 'create', type: 'solo' });
    const st = await p.client.call<{ vehicles: Array<{ id: string }>; stats: Record<string, number> }>('character.state');
    expect(st.stats).toEqual({});
    const carId = st.vehicles[0]!.id;
    const r = await p.client.call<Money<{ vehicle: { tuning: Record<string, string> }; price: number }>>(
      'garage.customise', { vehicleId: carId, mods: { paint: 'paint:sunset_amber', tint: 'tint:light' } }, idemKey(),
    );
    const price = modOption('paint:sunset_amber')!.price + modOption('tint:light')!.price + MOD_LABOUR_FEE;
    expect(r.result.price).toBe(price);
    expect(r.result.vehicle.tuning).toMatchObject({ paint: 'paint:sunset_amber', tint: 'tint:light' });
    expect(r.balances.cash + r.balances.bank).toBe(2_500 + 32_500 - price);
    const same = await p.client.rpc('garage.customise', { vehicleId: carId, mods: { paint: 'paint:sunset_amber' } }, idemKey());
    expect(same.ok ? null : same.e.code).toBe('invalid_state');
    const locked = await p.client.rpc('garage.customise', { vehicleId: carId, mods: { paint: 'paint:midnight_chrome' } }, idemKey());
    expect(locked.ok ? null : locked.e.code).toBe('forbidden');
    await s.env.db.tx((tx) => addReputation(tx, p.characterId, xpForLevel(8)));
    const ok = await p.client.call<Money<{ price: number }>>('garage.customise', { vehicleId: carId, mods: { paint: 'paint:midnight_chrome' } }, idemKey());
    expect(ok.result.price).toBe(6_500 + MOD_LABOUR_FEE);
    const bad = await p.client.rpc('garage.customise', { vehicleId: carId, mods: { paint: 'wheels:split_5' } }, idemKey());
    expect(bad.ok ? null : bad.e.code).toBe('not_found');
    p.client.close();
  });

  it('lists public sessions with player counts, not private ones', async () => {
    const a = await s.player();
    const b = await s.player();
    const ja = await a.client.join({ mode: 'matchmake' });
    const jb = await b.client.join({ mode: 'matchmake' });
    expect(jb.sessionId).toBe(ja.sessionId);
    const c = await s.player();
    await c.client.join({ mode: 'create', type: 'private' });
    await new Promise((r) => setTimeout(r, 300));
    const list = await get('/sessions', a.token);
    expect(list.status).toBe(200);
    const pub = list.body.sessions.find((x: any) => x.sessionId === ja.sessionId);
    expect(pub).toMatchObject({ type: 'public', players: 2, full: false });
    expect(list.body.sessions.every((x: any) => x.type === 'public')).toBe(true);
    const anon = await fetch(`${s.http}/sessions`);
    expect(anon.status).toBe(401);
    for (const p of [a, b, c]) p.client.close();
  });

  it('changes the appearance of an own character only', async () => {
    const a = await s.account();
    const b = await s.account();
    const look = { ...DEFAULT_APPEARANCE, bodyType: 'feminine' as const, hairStyle: 7, outfit: { ...DEFAULT_APPEARANCE.outfit, topColor: '#ff9f43' } };
    const post = (token: string, id: string, appearance: unknown) =>
      fetch(`${s.http}/characters/${id}/appearance`, { method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` }, body: JSON.stringify({ appearance }) });
    const r = await post(a.token, a.characterId, look);
    expect(r.status).toBe(200);
    expect(((await r.json()) as any).character.appearance).toEqual(look);
    const list = await get('/characters', a.token);
    expect(list.body.characters[0].appearance).toEqual(look);
    expect((await post(b.token, a.characterId, look)).status).toBe(404);
    expect((await post(a.token, a.characterId, { ...look, hairStyle: 999 })).status).toBe(400);
  });
});
