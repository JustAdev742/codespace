import { GameError, ErrorCode } from '../../errors';
import type { Queryable, Tx } from '../db';

/**
 * Inventory repository: owned weapons (one row per weapon type), ammunition and consumable
 * items (quantities). Quantity changes are single guarded UPDATE/UPSERT statements, so they
 * are safe under concurrency even without the character lock (a consume can never take a
 * count below zero, an add can never pass the carry limit).
 */

export interface Inventory {
  weapons: Array<{ id: string; attachments: Record<string, unknown>; acquiredAt: Date }>;
  ammo: Record<string, number>;
  items: Record<string, number>;
}

export async function getInventory(q: Queryable, characterId: string): Promise<Inventory> {
  // sequential on purpose: `q` may be a transaction (one connection, one query at a time)
  const w = await q.query<{ weapon_id: string; attachments: Record<string, unknown>; acquired_at: Date }>(
    'SELECT weapon_id, attachments, acquired_at FROM inventory_weapons WHERE character_id = $1 ORDER BY acquired_at, weapon_id',
    [characterId],
  );
  const a = await q.query<{ ammo_id: string; quantity: number }>('SELECT ammo_id, quantity FROM inventory_ammo WHERE character_id = $1 AND quantity > 0', [characterId]);
  const i = await q.query<{ item_id: string; quantity: number }>('SELECT item_id, quantity FROM inventory_items WHERE character_id = $1 AND quantity > 0', [characterId]);
  return {
    weapons: w.rows.map((r) => ({ id: r.weapon_id, attachments: r.attachments, acquiredAt: r.acquired_at })),
    ammo: Object.fromEntries(a.rows.map((r) => [r.ammo_id, r.quantity])),
    items: Object.fromEntries(i.rows.map((r) => [r.item_id, r.quantity])),
  };
}

export async function ownsWeapon(q: Queryable, characterId: string, weaponId: string): Promise<boolean> {
  const { rowCount } = await q.query('SELECT 1 FROM inventory_weapons WHERE character_id = $1 AND weapon_id = $2', [characterId, weaponId]);
  return (rowCount ?? 0) > 0;
}

/** Grant a weapon; already_owned if the character has it. */
export async function insertWeapon(tx: Tx, characterId: string, weaponId: string): Promise<void> {
  const r = await tx.query('INSERT INTO inventory_weapons (character_id, weapon_id) VALUES ($1, $2) ON CONFLICT DO NOTHING', [characterId, weaponId]);
  if (r.rowCount === 0) throw new GameError(ErrorCode.AlreadyOwned, 'weapon already owned');
}

/**
 * Add `n` rounds, refusing to exceed `max` (limit_reached). Returns the new quantity.
 */
export async function addAmmo(q: Queryable, characterId: string, ammoId: string, n: number, max: number): Promise<number> {
  return addQuantity(q, 'inventory_ammo', 'ammo_id', characterId, ammoId, n, max);
}

export async function addItem(q: Queryable, characterId: string, itemId: string, n: number, max: number): Promise<number> {
  return addQuantity(q, 'inventory_items', 'item_id', characterId, itemId, n, max);
}

/** Remove `n` rounds if available. Returns the new quantity, or null if there were not enough. */
export async function consumeAmmo(q: Queryable, characterId: string, ammoId: string, n: number): Promise<number | null> {
  return consumeQuantity(q, 'inventory_ammo', 'ammo_id', characterId, ammoId, n);
}

export async function consumeItem(q: Queryable, characterId: string, itemId: string, n: number): Promise<number | null> {
  return consumeQuantity(q, 'inventory_items', 'item_id', characterId, itemId, n);
}

/**
 * Charge rounds fired in a game session (flushed in batches, so the count may already be
 * lower after a purchase/refund race): never goes below zero. Returns the new quantity.
 */
export async function spendAmmo(q: Queryable, characterId: string, ammoId: string, n: number): Promise<number> {
  if (!Number.isSafeInteger(n) || n <= 0) return 0;
  const { rows } = await q.query<{ quantity: number }>(
    `UPDATE inventory_ammo SET quantity = GREATEST(0, quantity - $3), updated_at = now()
      WHERE character_id = $1 AND ammo_id = $2 RETURNING quantity`,
    [characterId, ammoId, n],
  );
  return rows[0]?.quantity ?? 0;
}

type QtyTable = 'inventory_ammo' | 'inventory_items';
type QtyCol = 'ammo_id' | 'item_id';

async function addQuantity(q: Queryable, table: QtyTable, col: QtyCol, characterId: string, id: string, n: number, max: number): Promise<number> {
  if (!Number.isSafeInteger(n) || n <= 0) throw new Error(`[inventory] invalid quantity ${n}`);
  if (n > max) throw new GameError(ErrorCode.LimitReached, 'cannot carry that many');
  const { rows } = await q.query<{ quantity: number }>(
    `INSERT INTO ${table} (character_id, ${col}, quantity) VALUES ($1, $2, $3)
     ON CONFLICT (character_id, ${col}) DO UPDATE SET quantity = ${table}.quantity + EXCLUDED.quantity, updated_at = now()
       WHERE ${table}.quantity + EXCLUDED.quantity <= $4
     RETURNING quantity`,
    [characterId, id, n, max],
  );
  if (!rows[0]) throw new GameError(ErrorCode.LimitReached, 'cannot carry that many');
  return rows[0].quantity;
}

async function consumeQuantity(q: Queryable, table: QtyTable, col: QtyCol, characterId: string, id: string, n: number): Promise<number | null> {
  if (!Number.isSafeInteger(n) || n <= 0) throw new Error(`[inventory] invalid quantity ${n}`);
  const { rows } = await q.query<{ quantity: number }>(
    `UPDATE ${table} SET quantity = quantity - $3, updated_at = now()
      WHERE character_id = $1 AND ${col} = $2 AND quantity >= $3 RETURNING quantity`,
    [characterId, id, n],
  );
  return rows[0] ? rows[0].quantity : null;
}
