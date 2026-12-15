import { GameError, ErrorCode } from '../../errors';
import { pgCode, toMoney, type Db, type Queryable, type Tx } from '../db';

/**
 * Double-entry ledger repository. The SQL schema (migration 0002) enforces the invariants;
 * this module gives them a typed API:
 *
 *   runLedgerOp(db, op, body)  one SQL transaction that locks the character, replays a prior
 *                              result for a reused idempotency key, runs `body` (which may
 *                              create assets) and posts the balanced money movement.
 *
 * Money moves between wallets: a character's `cash` and `bank`, and the system wallets
 * `system:mint` (source of all money: payouts, starting funds) and `system:vendor` (sink:
 * purchases, fees).
 */

export type WalletKind = 'cash' | 'bank';
export type SystemWallet = 'system:mint' | 'system:vendor';

export interface PostingLine {
  /** A character wallet... */
  characterId?: string;
  kind?: WalletKind;
  /** ...or a system wallet. */
  system?: SystemWallet;
  amount: number;
}

export interface LedgerOp {
  /** Globally unique idempotency key (callers namespace client keys by character and method). */
  key: string;
  characterId: string;
  /** e.g. purchase.vehicle, wallet.deposit, mission.payout */
  reason: string;
}

export interface LedgerOutcome<T> {
  result: T;
  /** True when the key had already been used and the stored result was returned. */
  replayed: boolean;
  transactionId: string | null;
}

export interface Balances {
  cash: number;
  bank: number;
}

export async function getBalances(q: Queryable, characterId: string): Promise<Balances> {
  const { rows } = await q.query<{ kind: WalletKind; balance: string }>('SELECT kind, balance FROM wallets WHERE character_id = $1', [characterId]);
  const out: Balances = { cash: 0, bank: 0 };
  for (const r of rows) out[r.kind] = toMoney(r.balance);
  return out;
}

/** Lock the character's wallets (consistent order) and return their balances. */
export async function lockWallets(tx: Tx, characterId: string): Promise<Balances> {
  const { rows } = await tx.query<{ kind: WalletKind; balance: string }>(
    'SELECT kind, balance FROM wallets WHERE character_id = $1 ORDER BY id FOR UPDATE',
    [characterId],
  );
  if (rows.length !== 2) throw new Error(`[ledger] character ${characterId} has ${rows.length} wallets`);
  const out: Balances = { cash: 0, bank: 0 };
  for (const r of rows) out[r.kind] = toMoney(r.balance);
  return out;
}

export async function createWallets(tx: Tx, characterId: string): Promise<void> {
  await tx.query("INSERT INTO wallets (character_id, kind) VALUES ($1, 'cash'), ($1, 'bank')", [characterId]);
}

export async function findTransaction(q: Queryable, key: string): Promise<{ id: string; characterId: string | null; reason: string; result: unknown } | null> {
  const { rows } = await q.query<{ id: string; character_id: string | null; reason: string; result: unknown }>(
    'SELECT id, character_id, reason, result FROM ledger_transactions WHERE idempotency_key = $1',
    [key],
  );
  const r = rows[0];
  return r ? { id: r.id, characterId: r.character_id, reason: r.reason, result: r.result } : null;
}

/** Insert a balanced transaction. Sum of amounts must be 0 (the database re-checks at commit). */
export async function postTransaction(
  tx: Tx,
  p: { key: string; characterId: string | null; reason: string; metadata?: Record<string, unknown>; result?: unknown; lines: PostingLine[] },
): Promise<string> {
  let sum = 0;
  for (const l of p.lines) {
    if (!Number.isSafeInteger(l.amount) || l.amount === 0) throw new Error(`[ledger] invalid amount ${l.amount}`);
    sum += l.amount;
  }
  if (sum !== 0 || p.lines.length < 2) throw new Error('[ledger] unbalanced posting');
  const { rows } = await tx.query<{ id: string }>(
    'INSERT INTO ledger_transactions (idempotency_key, character_id, reason, metadata, result) VALUES ($1, $2, $3, $4, $5) RETURNING id',
    [p.key, p.characterId, p.reason, JSON.stringify(p.metadata ?? {}), p.result === undefined ? null : JSON.stringify(p.result)],
  );
  const txId = rows[0]!.id;
  for (const l of p.lines) {
    if (l.system) {
      await tx.query('INSERT INTO ledger_entries (transaction_id, wallet_id, amount) SELECT $1, id, $2 FROM wallets WHERE code = $3', [txId, l.amount, l.system]);
    } else if (l.characterId && l.kind) {
      await tx.query('INSERT INTO ledger_entries (transaction_id, wallet_id, amount) SELECT $1, id, $2 FROM wallets WHERE character_id = $3 AND kind = $4', [txId, l.amount, l.characterId, l.kind]);
    } else throw new Error('[ledger] posting line needs a wallet');
  }
  return txId;
}

/**
 * Run an economic operation atomically and idempotently.
 *
 * 1. Lock the character row (serialises every money/ownership mutation of that character).
 * 2. If `op.key` was already used, return the stored result (same character and reason
 *    required) without doing anything else.
 * 3. Run `body`, which validates, creates/changes assets and returns the result plus the
 *    posting lines; post them as one ledger transaction storing the result.
 * A concurrent duplicate that loses the race hits the unique key, rolls back entirely and
 * replays the winner's result. An overdraft caught by the database CHECK becomes
 * insufficient_funds.
 */
export async function runLedgerOp<T>(
  db: Db,
  op: LedgerOp,
  body: (tx: Tx) => Promise<{ result: T; lines: PostingLine[]; metadata?: Record<string, unknown> }>,
): Promise<LedgerOutcome<T>> {
  try {
    return await db.tx(async (tx) => {
      const ch = await tx.query('SELECT id FROM characters WHERE id = $1 FOR UPDATE', [op.characterId]);
      if (ch.rowCount === 0) throw new GameError(ErrorCode.NoCharacter);
      const prior = await findTransaction(tx, op.key);
      if (prior) return replay<T>(prior, op);
      const { result, lines, metadata } = await body(tx);
      const transactionId = await postTransaction(tx, { key: op.key, characterId: op.characterId, reason: op.reason, metadata, result, lines });
      return { result, replayed: false, transactionId };
    });
  } catch (err) {
    const constraint = (err as { constraint?: string }).constraint;
    if (pgCode(err) === '23505' && constraint === 'ledger_transactions_idempotency_key') {
      const prior = await findTransaction(db, op.key);
      if (prior) return replay<T>(prior, op);
    }
    if (pgCode(err) === '23514' && constraint === 'wallets_balance_non_negative') {
      throw new GameError(ErrorCode.InsufficientFunds, 'not enough money');
    }
    throw err;
  }
}

function replay<T>(prior: { id: string; characterId: string | null; reason: string; result: unknown }, op: LedgerOp): LedgerOutcome<T> {
  if (prior.characterId !== op.characterId || prior.reason !== op.reason) {
    throw new GameError(ErrorCode.IdempotencyMismatch, 'idempotency key already used for a different operation');
  }
  return { result: prior.result as T, replayed: true, transactionId: prior.id };
}

/** Sum of every entry ever posted to a wallet (used for system wallets and audits). */
export async function walletEntrySum(q: Queryable, code: SystemWallet): Promise<number> {
  const { rows } = await q.query<{ s: string | null }>('SELECT sum(e.amount)::bigint AS s FROM ledger_entries e JOIN wallets w ON w.id = e.wallet_id WHERE w.code = $1', [code]);
  return toMoney(rows[0]?.s ?? 0);
}
