import { GameError, ErrorCode } from '../../errors';
import { PgCode, pgCode, type Db, type Tx } from '../db';
import { requestHash } from './ledger';

/**
 * Idempotent execution of non-ledger game RPCs (rpc_results, migration 0005). The body runs
 * in one transaction with the character row locked; its result is stored under the key in
 * that transaction, so an effect and its record commit together. A retry with the same key
 * returns the stored result without running the body; the same key with different
 * parameters is idempotency_mismatch.
 */

export interface IdempotentOutcome<T> {
  result: T;
  replayed: boolean;
}

export async function runIdempotent<T>(
  db: Db,
  op: { key: string; characterId: string; method: string; request: unknown },
  body: (tx: Tx) => Promise<T>,
): Promise<IdempotentOutcome<T>> {
  const hash = requestHash({ method: op.method, request: op.request ?? null });
  const lookup = async (q: Pick<Db, 'query'> | Tx): Promise<IdempotentOutcome<T> | null> => {
    const { rows } = await q.query<{ character_id: string; method: string; request_hash: string; result: T }>(
      'SELECT character_id, method, request_hash, result FROM rpc_results WHERE idempotency_key = $1',
      [op.key],
    );
    const r = rows[0];
    if (!r) return null;
    if (r.character_id !== op.characterId || r.method !== op.method || r.request_hash !== hash) {
      throw new GameError(ErrorCode.IdempotencyMismatch, 'idempotency key already used for a different request');
    }
    return { result: r.result, replayed: true };
  };
  try {
    return await db.tx(async (tx) => {
      const ch = await tx.query('SELECT id FROM characters WHERE id = $1 FOR UPDATE', [op.characterId]);
      if (ch.rowCount === 0) throw new GameError(ErrorCode.NoCharacter, 'character not found');
      const prior = await lookup(tx);
      if (prior) return prior;
      const result = await body(tx);
      await tx.query(
        'INSERT INTO rpc_results (idempotency_key, character_id, method, request_hash, result) VALUES ($1, $2, $3, $4, $5)',
        [op.key, op.characterId, op.method, hash, JSON.stringify(result ?? null)],
      );
      return { result, replayed: false };
    });
  } catch (err) {
    if (pgCode(err) === PgCode.UniqueViolation) {
      const prior = await lookup(db);
      if (prior) return prior;
    }
    throw err;
  }
}

/** Housekeeping: forget results older than `before`. */
export async function purgeRpcResults(db: Db, before: Date): Promise<number> {
  const r = await db.query('DELETE FROM rpc_results WHERE created_at < $1', [before]);
  return r.rowCount ?? 0;
}
