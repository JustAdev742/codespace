import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_APPEARANCE } from '../../core/contracts';
import { isServiceError } from '../../../shared/services/api';
import { SAVE_VERSION, SP_STARTING_BALANCES } from '../../../shared/services/save';
import { MemoryKv } from '../save/idb';
import { AUTOSAVE_SLOT, SaveStore } from '../save/store';
import { LocalServices } from './local';

/**
 * Single-player services over the save store (in-memory key-value store in place of
 * IndexedDB): purchases change the save, autosave writes it, slots load and survive a
 * "reload" (a second LocalServices over the same store).
 */

let clock = 1_700_000_000_000;
const now = () => clock;

beforeEach(() => {
  vi.useFakeTimers();
});
afterEach(() => {
  vi.useRealTimers();
});

async function refused(p: Promise<unknown>): Promise<string> {
  try {
    await p;
  } catch (e) {
    if (isServiceError(e)) return e.code;
    throw e;
  }
  throw new Error('expected a refusal');
}

describe('LocalServices', () => {
  it('starts a new game in slot 1 with the starting balances and the starter car', async () => {
    const s = await LocalServices.open(new SaveStore(new MemoryKv()), now);
    expect(s.slot).toBe('slot1');
    expect(s.economy.balances()).toEqual(SP_STARTING_BALANCES);
    expect(s.garage.vehicles()).toHaveLength(1);
    expect(s.progression.view().level).toBe(1);
    expect(s.save.backend).toBe('local');
  });

  it('validates purchases like the server and autosaves them', async () => {
    const kv = new MemoryKv();
    const store = new SaveStore(kv);
    const s = await LocalServices.open(store, now);
    let changes = 0;
    s.economy.subscribe(() => changes++);
    // Banning Lock-up costs $26,000: more than the $15,000 a new game has
    expect(await refused(s.property.buy('property:banning_lockup'))).toBe('insufficient_funds');
    expect(s.economy.balances()).toEqual(SP_STARTING_BALANCES);
    const r = await s.economy.purchase({ kind: 'weapon', id: 'weapon:viper_9mm' });
    expect(r.price).toBeGreaterThan(0);
    expect(s.economy.balances().cash + s.economy.balances().bank).toBe(SP_STARTING_BALANCES.cash + SP_STARTING_BALANCES.bank - r.price);
    expect(changes).toBeGreaterThan(0);
    expect(s.inventory.hasWeapon('weapon:viper_9mm')).toBe(true);
    // the debounced autosave writes the autosave slot
    expect(await store.read(AUTOSAVE_SLOT)).toBeNull();
    await vi.advanceTimersByTimeAsync(2_000);
    const saved = await store.read(AUTOSAVE_SLOT);
    expect(saved?.save.version).toBe(SAVE_VERSION);
    expect(saved?.save.balances).toEqual(s.economy.balances());

    // "reload": a new instance continues from the slot played last
    const again = await LocalServices.open(store, now);
    expect(again.slot).toBe(AUTOSAVE_SLOT);
    expect(again.economy.balances()).toEqual(s.economy.balances());
    expect(again.inventory.hasWeapon('weapon:viper_9mm')).toBe(true);
  });

  it('keeps save slots: manual save, load, new character, delete', async () => {
    const store = new SaveStore(new MemoryKv());
    const s = await LocalServices.open(store, now);
    s.hooks = { capture: () => ({ position: { x: 61, y: 12, z: 140, heading: 1 }, health: 80, armor: 10, clock: { hours: 21.5, day: 3 } }) };
    await s.save.save('slot1');
    clock += 60_000;
    expect((await s.save.slots()).map((x) => x.slot)).toEqual(['slot1']);
    expect((await store.read('slot1'))?.save.world.position).toEqual({ x: 61, y: 12, z: 140, heading: 1 });
    expect((await store.read('slot1'))?.save.world.clock).toEqual({ hours: 21.5, day: 3 });

    // a second character goes to the next free slot and becomes the current game
    const c = await s.profile.create('Mara Quint', DEFAULT_APPEARANCE);
    expect(c.id).toBe('slot2');
    expect(s.slot).toBe('slot2');
    expect(s.profile.active()?.name).toBe('Mara Quint');
    expect((await s.profile.characters()).map((x) => x.name).sort()).toEqual(['Mara Quint', 'Player']);

    // the slot being played cannot be deleted; another one can
    expect(await refused(s.save.remove('slot2'))).toBe('invalid_state');
    await s.save.load('slot1');
    expect(s.slot).toBe('slot1');
    expect(s.profile.active()?.name).toBe('Player');
    await s.save.remove('slot2');
    expect((await s.save.slots()).map((x) => x.slot)).toEqual(['slot1']);
    expect(await refused(s.save.load('slot2'))).toBe('not_found');
  });

  it('falls back to the backup copy when a slot is corrupt', async () => {
    const kv = new MemoryKv();
    const store = new SaveStore(kv);
    const s = await LocalServices.open(store, now);
    await s.save.save('slot1');
    await s.economy.deposit(1_000);
    await s.save.save('slot1'); // the first write becomes slot1's backup
    await kv.put('slot:slot1', { version: SAVE_VERSION, garbage: true });
    const r = await store.read('slot1');
    expect(r?.fromBackup).toBe(true);
    expect(r?.save.balances).toEqual(SP_STARTING_BALANCES);
  });
});
