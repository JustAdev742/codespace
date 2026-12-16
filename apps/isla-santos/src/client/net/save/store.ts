import type { SaveSlotInfo } from '../../../shared/services/api';
import { SaveError, loadSave, type SaveGame } from '../../../shared/services/save';
import { levelForXp } from '../../../shared/services/rules';
import type { KvStore } from './idb';

/**
 * Save slots on top of a KvStore (online team).
 *
 * Keys: `slot:<id>` holds the current document of a slot and `slot:<id>:bak` the one it
 * replaced, so a write interrupted half-way (tab closed, quota) or a document that fails
 * validation falls back to the previous good save instead of losing the game. `meta` records
 * the slot played last. Documents go through loadSave() on every read, which migrates older
 * versions and refuses newer ones (a downgrade never truncates a save).
 *
 * Slots: 'autosave' (written by the autosave timer and after purchases) and the manual
 * slots 'slot1'..'slot3'.
 */

export const AUTOSAVE_SLOT = 'autosave';
export const MANUAL_SLOTS = ['slot1', 'slot2', 'slot3'] as const;
const META = 'meta';

interface Meta {
  lastSlot: string | null;
}

export function slotLabel(slot: string): string {
  if (slot === AUTOSAVE_SLOT) return 'Autosave';
  const m = /^slot(\d+)$/.exec(slot);
  return m ? `Slot ${m[1]}` : slot;
}

export function slotInfo(slot: string, s: SaveGame): SaveSlotInfo {
  return {
    slot,
    label: slotLabel(slot),
    savedAtMs: s.savedAtMs,
    characterName: s.character.name,
    repLevel: levelForXp(s.character.repXp),
    cash: s.balances.cash,
    bank: s.balances.bank,
    playTimeS: s.playTimeS,
    auto: slot === AUTOSAVE_SLOT,
  };
}

export interface ReadResult {
  save: SaveGame;
  /** True when the slot was unreadable and its backup was used. */
  fromBackup: boolean;
}

export class SaveStore {
  constructor(readonly kv: KvStore) {}

  /** Read and migrate a slot; null when empty. Throws SaveError when neither copy loads. */
  async read(slot: string): Promise<ReadResult | null> {
    const raw = await this.kv.get<unknown>(`slot:${slot}`);
    if (raw === undefined) return null;
    try {
      return { save: loadSave(raw), fromBackup: false };
    } catch (e) {
      if (e instanceof SaveError && e.reason === 'too_new') throw e;
      const bak = await this.kv.get<unknown>(`slot:${slot}:bak`);
      if (bak === undefined) throw e;
      console.warn(`[save] ${slot} is unreadable, using its backup`, e);
      return { save: loadSave(bak), fromBackup: true };
    }
  }

  async write(slot: string, save: SaveGame): Promise<SaveSlotInfo> {
    const prev = await this.kv.get<unknown>(`slot:${slot}`);
    if (prev !== undefined) await this.kv.put(`slot:${slot}:bak`, prev);
    await this.kv.put(`slot:${slot}`, save);
    await this.kv.put(META, { lastSlot: slot } satisfies Meta);
    return slotInfo(slot, save);
  }

  async remove(slot: string): Promise<void> {
    await this.kv.delete(`slot:${slot}`);
    await this.kv.delete(`slot:${slot}:bak`);
    const meta = await this.kv.get<Meta>(META);
    if (meta?.lastSlot === slot) await this.kv.put(META, { lastSlot: null } satisfies Meta);
  }

  /** Every readable slot, newest first. Unreadable slots are skipped (and logged). */
  async list(): Promise<SaveSlotInfo[]> {
    const out: SaveSlotInfo[] = [];
    for (const key of await this.kv.keys()) {
      const m = /^slot:([a-z0-9_-]+)$/.exec(key);
      if (!m) continue;
      try {
        const r = await this.read(m[1]!);
        if (r) out.push(slotInfo(m[1]!, r.save));
      } catch (e) {
        console.warn(`[save] skipping unreadable slot ${m[1]}`, e);
      }
    }
    return out.sort((a, b) => b.savedAtMs - a.savedAtMs);
  }

  /** The slot to continue from: the one played last, else the newest. */
  async continueSlot(): Promise<string | null> {
    const meta = await this.kv.get<Meta>(META);
    if (meta?.lastSlot && (await this.kv.get(`slot:${meta.lastSlot}`)) !== undefined) return meta.lastSlot;
    return (await this.list())[0]?.slot ?? null;
  }
}
