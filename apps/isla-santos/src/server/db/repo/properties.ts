import { GameError, ErrorCode } from '../../errors';
import { pgCode, pgConstraint, PgCode, toMoney, type Queryable, type Tx } from '../db';

/** Owned properties repository (instanced listings: each character owns a listing at most once). */

export interface OwnedProperty {
  id: string;
  characterId: string;
  propertyId: string;
  purchasePrice: number;
  purchasedAt: Date;
}

interface Row {
  id: string;
  character_id: string;
  property_id: string;
  purchase_price: string;
  purchased_at: Date;
}

function toProperty(r: Row): OwnedProperty {
  return { id: r.id, characterId: r.character_id, propertyId: r.property_id, purchasePrice: toMoney(r.purchase_price), purchasedAt: r.purchased_at };
}

export async function listProperties(q: Queryable, characterId: string): Promise<OwnedProperty[]> {
  const { rows } = await q.query<Row>('SELECT id, character_id, property_id, purchase_price, purchased_at FROM owned_properties WHERE character_id = $1 ORDER BY id', [characterId]);
  return rows.map(toProperty);
}

export async function insertProperty(tx: Tx, characterId: string, propertyId: string, price: number): Promise<OwnedProperty> {
  try {
    const { rows } = await tx.query<Row>(
      'INSERT INTO owned_properties (character_id, property_id, purchase_price) VALUES ($1, $2, $3) RETURNING id, character_id, property_id, purchase_price, purchased_at',
      [characterId, propertyId, price],
    );
    return toProperty(rows[0]!);
  } catch (err) {
    if (pgCode(err) === PgCode.UniqueViolation && pgConstraint(err) === 'owned_properties_character_property_key') {
      throw new GameError(ErrorCode.AlreadyOwned, 'property already owned');
    }
    throw err;
  }
}
