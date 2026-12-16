import { randomInt } from 'node:crypto';
import { GameError, ErrorCode } from '../../errors';
import { pgCode, pgConstraint, PgCode, toMoney, type Queryable, type Tx } from '../db';

/**
 * Owned (personal) vehicles: catalogue id, plate, tuning, condition, where it is kept
 * (garage property + slot, or street parking when garage is null), and its lifecycle:
 *
 *   stored --spawn--> out --return--> stored
 *                      |--destroyed--> destroyed --insurance claim--> stored
 *   (impounded is reserved for police mechanics)
 *
 * State changes are single guarded UPDATEs (`WHERE state = <expected>`), so a double
 * request or a race between two server processes cannot apply the same transition twice.
 */

export type VehicleState = 'stored' | 'out' | 'destroyed' | 'impounded';

export interface OwnedVehicle {
  id: string;
  characterId: string;
  catalogueId: string;
  plate: string;
  tuning: Record<string, unknown>;
  condition: number;
  state: VehicleState;
  /** owned_properties.id of the garage, or null for street parking. */
  garagePropertyId: string | null;
  garageSlot: number;
  insured: boolean;
  destroyedAt: Date | null;
  purchasePrice: number;
  outSessionId: string | null;
  createdAt: Date;
}

interface Row {
  id: string;
  character_id: string;
  catalogue_id: string;
  plate: string;
  tuning: Record<string, unknown>;
  condition: number;
  state: VehicleState;
  garage_property_id: string | null;
  garage_slot: number;
  insured: boolean;
  destroyed_at: Date | null;
  purchase_price: string;
  out_session_id: string | null;
  created_at: Date;
}

const COLS = 'id, character_id, catalogue_id, plate, tuning, condition, state, garage_property_id, garage_slot, insured, destroyed_at, purchase_price, out_session_id, created_at';

function toVehicle(r: Row): OwnedVehicle {
  return {
    id: r.id,
    characterId: r.character_id,
    catalogueId: r.catalogue_id,
    plate: r.plate,
    tuning: r.tuning,
    condition: r.condition,
    state: r.state,
    garagePropertyId: r.garage_property_id,
    garageSlot: r.garage_slot,
    insured: r.insured,
    destroyedAt: r.destroyed_at,
    purchasePrice: toMoney(r.purchase_price),
    outSessionId: r.out_session_id,
    createdAt: r.created_at,
  };
}

export async function listVehicles(q: Queryable, characterId: string): Promise<OwnedVehicle[]> {
  const { rows } = await q.query<Row>(`SELECT ${COLS} FROM owned_vehicles WHERE character_id = $1 ORDER BY id`, [characterId]);
  return rows.map(toVehicle);
}

export async function getVehicle(q: Queryable, characterId: string, vehicleId: string): Promise<OwnedVehicle | null> {
  const { rows } = await q.query<Row>(`SELECT ${COLS} FROM owned_vehicles WHERE id = $1 AND character_id = $2`, [vehicleId, characterId]);
  return rows[0] ? toVehicle(rows[0]) : null;
}

export async function lockVehicle(tx: Tx, characterId: string, vehicleId: string): Promise<OwnedVehicle | null> {
  const { rows } = await tx.query<Row>(`SELECT ${COLS} FROM owned_vehicles WHERE id = $1 AND character_id = $2 FOR UPDATE`, [vehicleId, characterId]);
  return rows[0] ? toVehicle(rows[0]) : null;
}

/** Plate alphabet without look-alikes (0/O, 1/I/L, Q). */
const PLATE_CHARS = 'ABCDEFGHJKMNPRSTUVWXYZ23456789';

export function randomPlate(): string {
  let s = '';
  for (let i = 0; i < 8; i++) s += PLATE_CHARS[randomInt(PLATE_CHARS.length)];
  return s;
}

export interface NewVehicle {
  characterId: string;
  catalogueId: string;
  garagePropertyId: string | null;
  garageSlot: number;
  purchasePrice: number;
  insured?: boolean;
  tuning?: Record<string, unknown>;
}

/** Insert a vehicle with a fresh unique plate (retrying the rare plate collision). */
export async function insertVehicle(tx: Tx, v: NewVehicle): Promise<OwnedVehicle> {
  for (let attempt = 0; attempt < 8; attempt++) {
    try {
      const { rows } = await tx.query<Row>(
        `INSERT INTO owned_vehicles (character_id, catalogue_id, plate, garage_property_id, garage_slot, purchase_price, insured, tuning)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
         ON CONFLICT ON CONSTRAINT owned_vehicles_plate_key DO NOTHING
         RETURNING ${COLS}`,
        [v.characterId, v.catalogueId, randomPlate(), v.garagePropertyId, v.garageSlot, v.purchasePrice, v.insured ?? true, JSON.stringify(v.tuning ?? {})],
      );
      if (rows[0]) return toVehicle(rows[0]);
    } catch (err) {
      if (pgCode(err) === PgCode.UniqueViolation && pgConstraint(err) === 'owned_vehicles_slot_key') {
        throw new GameError(ErrorCode.LimitReached, 'garage slot already taken');
      }
      throw err;
    }
  }
  throw new Error('[vehicles] could not allocate a unique plate');
}

export interface SlotRef {
  garagePropertyId: string | null;
  garageSlot: number;
}

export async function occupiedSlots(q: Queryable, characterId: string): Promise<SlotRef[]> {
  const { rows } = await q.query<{ garage_property_id: string | null; garage_slot: number }>(
    'SELECT garage_property_id, garage_slot FROM owned_vehicles WHERE character_id = $1',
    [characterId],
  );
  return rows.map((r) => ({ garagePropertyId: r.garage_property_id, garageSlot: r.garage_slot }));
}

/** stored -> out (spawned in a game session). At most one vehicle per character is out. */
export async function markVehicleOut(q: Queryable, characterId: string, vehicleId: string, sessionId: string): Promise<OwnedVehicle> {
  try {
    const { rows } = await q.query<Row>(
      `UPDATE owned_vehicles SET state = 'out', out_session_id = $3, updated_at = now()
        WHERE id = $1 AND character_id = $2 AND state = 'stored' RETURNING ${COLS}`,
      [vehicleId, characterId, sessionId],
    );
    if (!rows[0]) throw new GameError(ErrorCode.InvalidState, 'vehicle is not in its garage');
    return toVehicle(rows[0]);
  } catch (err) {
    if (pgCode(err) === PgCode.UniqueViolation && pgConstraint(err) === 'owned_vehicles_one_out_idx') {
      throw new GameError(ErrorCode.LimitReached, 'another personal vehicle is already out');
    }
    throw err;
  }
}

/** out -> stored, keeping the condition it came back in (0..1). */
export async function markVehicleStored(q: Queryable, characterId: string, vehicleId: string, condition: number): Promise<OwnedVehicle> {
  const { rows } = await q.query<Row>(
    `UPDATE owned_vehicles SET state = 'stored', out_session_id = NULL, condition = $3, updated_at = now()
      WHERE id = $1 AND character_id = $2 AND state = 'out' RETURNING ${COLS}`,
    [vehicleId, characterId, clamp01(condition)],
  );
  if (!rows[0]) throw new GameError(ErrorCode.InvalidState, 'vehicle is not out');
  return toVehicle(rows[0]);
}

/**
 * Record the condition of a vehicle that is still out (autosave), so a crash of the hosting
 * process - after which housekeeping returns the car with returnVehiclesOfSessions - does not
 * hand it back in the condition it left the garage in. Returns false if it is not out.
 */
export async function saveOutVehicleCondition(q: Queryable, characterId: string, vehicleId: string, condition: number): Promise<boolean> {
  const r = await q.query(
    "UPDATE owned_vehicles SET condition = $3, updated_at = now() WHERE id = $1 AND character_id = $2 AND state = 'out'",
    [vehicleId, characterId, clamp01(condition)],
  );
  return (r.rowCount ?? 0) > 0;
}

/** out -> destroyed (it needs an insurance claim before it can be used again). */
export async function markVehicleDestroyed(q: Queryable, characterId: string, vehicleId: string): Promise<OwnedVehicle> {
  const { rows } = await q.query<Row>(
    `UPDATE owned_vehicles SET state = 'destroyed', out_session_id = NULL, condition = 0, destroyed_at = now(), updated_at = now()
      WHERE id = $1 AND character_id = $2 AND state = 'out' RETURNING ${COLS}`,
    [vehicleId, characterId],
  );
  if (!rows[0]) throw new GameError(ErrorCode.InvalidState, 'vehicle is not out');
  return toVehicle(rows[0]);
}

/** destroyed -> stored and repaired (inside the insurance-claim transaction). */
export async function restoreDestroyedVehicle(tx: Tx, vehicleId: string): Promise<OwnedVehicle> {
  const { rows } = await tx.query<Row>(
    `UPDATE owned_vehicles SET state = 'stored', condition = 1, destroyed_at = NULL, updated_at = now()
      WHERE id = $1 AND state = 'destroyed' RETURNING ${COLS}`,
    [vehicleId],
  );
  if (!rows[0]) throw new GameError(ErrorCode.InvalidState, 'vehicle is not destroyed');
  return toVehicle(rows[0]);
}

/** Repair to full condition (inside the repair's ledger transaction). */
export async function repairVehicleRow(tx: Tx, vehicleId: string): Promise<OwnedVehicle> {
  const { rows } = await tx.query<Row>(
    `UPDATE owned_vehicles SET condition = 1, updated_at = now() WHERE id = $1 AND state IN ('stored', 'out') RETURNING ${COLS}`,
    [vehicleId],
  );
  if (!rows[0]) throw new GameError(ErrorCode.InvalidState, 'vehicle cannot be repaired');
  return toVehicle(rows[0]);
}

/** Vehicles some game session has out, with the session ids (housekeeping of dead sessions). */
export async function outSessionIds(q: Queryable): Promise<string[]> {
  const { rows } = await q.query<{ out_session_id: string }>("SELECT DISTINCT out_session_id FROM owned_vehicles WHERE state = 'out' AND out_session_id IS NOT NULL");
  return rows.map((r) => r.out_session_id);
}

export async function setVehicleInsured(tx: Tx, vehicleId: string): Promise<void> {
  const r = await tx.query('UPDATE owned_vehicles SET insured = true, updated_at = now() WHERE id = $1 AND NOT insured', [vehicleId]);
  if (r.rowCount === 0) throw new GameError(ErrorCode.InvalidState, 'vehicle is already insured');
}

export async function setVehicleTuning(q: Queryable, characterId: string, vehicleId: string, tuning: Record<string, unknown>): Promise<void> {
  const r = await q.query('UPDATE owned_vehicles SET tuning = $3, updated_at = now() WHERE id = $1 AND character_id = $2', [vehicleId, characterId, JSON.stringify(tuning)]);
  if (r.rowCount === 0) throw new GameError(ErrorCode.NotFound, 'vehicle not found');
}

/**
 * Return every vehicle a game session had out to its garage (session ended or its server
 * process died). Returns how many were returned.
 */
export async function returnVehiclesOfSessions(q: Queryable, sessionIds: readonly string[]): Promise<number> {
  if (sessionIds.length === 0) return 0;
  const r = await q.query(
    `UPDATE owned_vehicles SET state = 'stored', out_session_id = NULL, updated_at = now()
      WHERE state = 'out' AND out_session_id = ANY($1::text[])`,
    [sessionIds],
  );
  return r.rowCount ?? 0;
}

function clamp01(v: number): number {
  return Number.isFinite(v) ? Math.min(1, Math.max(0, v)) : 0;
}
