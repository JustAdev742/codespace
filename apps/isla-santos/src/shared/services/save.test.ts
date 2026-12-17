import { describe, expect, it } from 'vitest';
import { LEDGER_CAP, SAVE_VERSION, SaveError, loadSave, newSave, plateFor } from './save';
import { LocalEconomy } from './localEconomy';

describe('save format', () => {
  it('a new save validates and round-trips through JSON', () => {
    const s = newSave({ name: 'Rosa', nowMs: 1_000 });
    const back = loadSave(JSON.parse(JSON.stringify(s)));
    expect(back).toEqual(s);
    expect(back.version).toBe(SAVE_VERSION);
    expect(back.balances).toEqual({ cash: 2_500, bank: 12_500 });
    expect(back.vehicles).toHaveLength(1);
  });

  it('keeps the clock, and loads saves made before it was kept', () => {
    const s = newSave({ name: 'Rosa', nowMs: 1_000 });
    expect(s.world.clock).toBeUndefined();
    expect(loadSave(JSON.parse(JSON.stringify(s))).world.clock).toBeUndefined();
    s.world.clock = { hours: 19.25, day: 4 };
    expect(loadSave(JSON.parse(JSON.stringify(s))).world.clock).toEqual({ hours: 19.25, day: 4 });
    expect(() => loadSave({ ...s, world: { ...s.world, clock: { hours: 30, day: 4 } } })).toThrow(SaveError);
  });

  it('migrates a v1 document to the current version', () => {
    const v1 = { version: 1, name: 'Old Timer', cash: 900.7, bank: 4000, xp: 1200, vehicles: ['vehicle:halden_civica', 'vehicle:brisa_sereno'], position: [10, 2, -30], savedAtMs: 5_000, playTimeS: 600 };
    const s = loadSave(v1);
    expect(s.version).toBe(SAVE_VERSION);
    expect(s.character.name).toBe('Old Timer');
    expect(s.character.repXp).toBe(1200);
    expect(s.balances).toEqual({ cash: 900, bank: 4000 });
    expect(s.vehicles.map((v) => v.catalogueId)).toEqual(['vehicle:halden_civica', 'vehicle:brisa_sereno']);
    expect(new Set(s.vehicles.map((v) => v.id)).size).toBe(2);
    expect(s.nextId).toBeGreaterThan(Math.max(...s.vehicles.map((v) => Number(v.id))));
    expect(s.world.position).toEqual({ x: 10, y: 2, z: -30, heading: 0 });
    // the migrated save is a working save
    const eco = new LocalEconomy(s, () => 10_000);
    expect(eco.transfer('bank', 100)).toEqual({ cash: 1000, bank: 3900 });
  });

  it('refuses saves from a newer game and documents without a version', () => {
    expect(() => loadSave({ version: SAVE_VERSION + 1 })).toThrow(SaveError);
    try {
      loadSave({ version: SAVE_VERSION + 1 });
    } catch (e) {
      expect((e as SaveError).reason).toBe('too_new');
    }
    expect(() => loadSave({ name: 'x' })).toThrow(/version/);
    expect(() => loadSave(null)).toThrow(SaveError);
  });

  it('reports corrupt documents instead of loading them', () => {
    const s = newSave({ name: 'Rosa', nowMs: 1 }) as unknown as Record<string, unknown>;
    const bad = { ...s, balances: { cash: -5, bank: 0 } };
    expect(() => loadSave(bad)).toThrow(/corrupt|validate/);
  });

  it('plates are deterministic and distinct for nearby ids', () => {
    expect(plateFor(2)).toBe(plateFor(2));
    const plates = new Set(Array.from({ length: 200 }, (_, i) => plateFor(i + 2)));
    expect(plates.size).toBe(200);
  });

  it('keeps the ledger capped', () => {
    const s = newSave({ name: 'Rosa', nowMs: 1 });
    const eco = new LocalEconomy(s, () => 2);
    for (let i = 0; i < LEDGER_CAP; i++) eco.transfer(i % 2 ? 'bank' : 'cash', 1);
    expect(s.ledger.length).toBe(LEDGER_CAP);
    expect(loadSave(JSON.parse(JSON.stringify(s))).ledger.length).toBe(LEDGER_CAP);
  });
});
