import type { BusinessType, BusinessUpgradeId } from '../../../shared/services/catalogBusinesses';
import { toMoney, type Queryable, type Tx } from '../db';

/**
 * Businesses repository. A business belongs to the property it came with; production is a
 * pure function of timestamps (shared/services/rules.ts simulateBusiness) applied by the
 * economy service under the business row lock, so it advances while the owner is offline
 * and cannot be sped up by a client.
 */

export interface Business {
  id: string;
  characterId: string;
  type: BusinessType;
  ownedPropertyId: string;
  supplies: number;
  stock: number;
  upgrades: BusinessUpgradeId[];
  lastProductionAt: Date;
  totalEarned: number;
}

interface Row {
  id: string;
  character_id: string;
  business_type: BusinessType;
  owned_property_id: string;
  supplies: number;
  stock: number;
  upgrades: BusinessUpgradeId[];
  last_production_at: Date;
  total_earned: string;
}

const COLS = 'id, character_id, business_type, owned_property_id, supplies, stock, upgrades, last_production_at, total_earned';

function toBusiness(r: Row): Business {
  return {
    id: r.id,
    characterId: r.character_id,
    type: r.business_type,
    ownedPropertyId: r.owned_property_id,
    supplies: r.supplies,
    stock: r.stock,
    upgrades: r.upgrades,
    lastProductionAt: r.last_production_at,
    totalEarned: toMoney(r.total_earned),
  };
}

export async function listBusinesses(q: Queryable, characterId: string): Promise<Business[]> {
  const { rows } = await q.query<Row>(`SELECT ${COLS} FROM businesses WHERE character_id = $1 ORDER BY id`, [characterId]);
  return rows.map(toBusiness);
}

export async function lockBusiness(tx: Tx, characterId: string, businessId: string): Promise<Business | null> {
  const { rows } = await tx.query<Row>(`SELECT ${COLS} FROM businesses WHERE id = $1 AND character_id = $2 FOR UPDATE`, [businessId, characterId]);
  return rows[0] ? toBusiness(rows[0]) : null;
}

/** Lock the business that came with an owned property, if any. */
export async function lockBusinessOfProperty(tx: Tx, ownedPropertyId: string): Promise<Business | null> {
  const { rows } = await tx.query<Row>(`SELECT ${COLS} FROM businesses WHERE owned_property_id = $1 FOR UPDATE`, [ownedPropertyId]);
  return rows[0] ? toBusiness(rows[0]) : null;
}

export async function deleteBusiness(tx: Tx, businessId: string): Promise<void> {
  await tx.query('DELETE FROM businesses WHERE id = $1', [businessId]);
}

export async function insertBusiness(tx: Tx, b: { characterId: string; type: BusinessType; ownedPropertyId: string; at: Date }): Promise<Business> {
  const { rows } = await tx.query<Row>(
    `INSERT INTO businesses (character_id, business_type, owned_property_id, last_production_at) VALUES ($1, $2, $3, $4) RETURNING ${COLS}`,
    [b.characterId, b.type, b.ownedPropertyId, b.at],
  );
  return toBusiness(rows[0]!);
}

export interface BusinessUpdate {
  supplies: number;
  stock: number;
  lastProductionAt: Date;
  upgrades: readonly BusinessUpgradeId[];
  /** Added to total_earned (sales). */
  earned?: number;
}

export async function updateBusiness(tx: Tx, id: string, u: BusinessUpdate): Promise<Business> {
  const { rows } = await tx.query<Row>(
    `UPDATE businesses SET supplies = $2, stock = $3, last_production_at = $4, upgrades = $5,
            total_earned = total_earned + $6, updated_at = now()
      WHERE id = $1 RETURNING ${COLS}`,
    [id, u.supplies, u.stock, u.lastProductionAt, [...u.upgrades], u.earned ?? 0],
  );
  if (!rows[0]) throw new Error(`[businesses] no business ${id}`);
  return toBusiness(rows[0]);
}
