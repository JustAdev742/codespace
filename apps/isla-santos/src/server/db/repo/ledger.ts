import { createHash } from 'node:crypto';
import { GameError, ErrorCode } from '../../errors';
import { pgCode, pgConstraint, PgCode, toMoney, type Db, type Queryable, type Tx } from '../db';

/**
 * Double-entry ledger repository. The SQL schema (migration 0002) enforces the invariants
 * (balanced transactions, no negative player balances, append-only, unique idempotency
 * keys); this module gives them a typed API at two levels:
 *
 *   postTransaction(tx, ...)   post a balanced money movement inside the CALLER's
 *                              transaction (the caller holds the locks it needs).
 *   runLedgerOp(db, op, body)  a complete economic operation in its own SQL transaction:
 *                              lock the character row and its wallets, replay the stored
 *                              result if the idempotency key was already used (refusing a
 *                              different request under the same key), run `body` (which
 *                              validates and creates/changes assets) and post the money.
 *
 * Money moves between wallets: a character's `cash` and `bank`, and the system wallets
 * `system:mint` (source of all money: starting funds, payouts, sales) and `system:vendor`
 * (sink: purchases, fees, deductibles).
 */

export type WalletKind = 'cash' | 'bank';
export type SystemWallet = 'system:mint' | 'system:vendor';

export interface PostingLine {
  /** A character wallet (characterId + kind)... */
  characterId?: string;
  kind?: WalletKind;
  /** ...or a system wallet. */
  system?: SystemWallet;
  /** Positive = credit (money in), negative = debit. Non-zero safe integer. */
  amount: number;
}

export interface Balances {
  cash: number;
  bank: number;
}

export interface LedgerOp {
  /** Globally unique idempotency key (the caller namespaces client keys by character and method). */
  key: string;
  characterId: string;
  /** e.g. purchase.vehicle, wallet.deposit, mission.payout */
  reason: string;
  /** The canonical request; a retry with the same key must carry the same request. */
  request?: unknown;
}

export interface LedgerOutcome<T> {
  result: T;
  /** True when the key had already been used and the stored result was returned. */
  replayed: boolean;
  transactionId: string;
  /** Balances after the operation (current balances for a replay). */
  balances: Balances;
}

export async function getBalances(q: Queryable, characterId: string): Promise<Balances> {
  const { rows } = await q.query<{ kind: WalletKind; balance: string }>("SELECT kind, balance FROM wallets WHERE character_id = $1 AND kind <> 'system'", [characterId]);
  const out: Balances = { cash: 0, bank: 0 };
  for (const r of rows) out[r.kind] = toMoney(r.balance);
  return out;
}

/** Lock the character's two wallets (in id order) and return their balances. */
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

interface StoredTransaction {
  id: string;
  characterId: string | null;
  reason: string;
  requestHash: string | null;
  result: unknown;
}

export async function findTransaction(q: Queryable, key: string): Promise<StoredTransaction | null> {
  const { rows } = await q.query<{ id: string; character_id: string | null; reason: string; request_hash: string | null; result: unknown }>(
    'SELECT id, character_id, reason, request_hash, result FROM ledger_transactions WHERE idempotency_key = $1',
    [key],
  );
  const r = rows[0];
  return r ? { id: r.id, characterId: r.character_id, reason: r.reason, requestHash: r.request_hash, result: r.result } : null;
}

/** SHA-256 (hex) of a JSON value with object keys sorted, so equal requests hash equally. */
export function requestHash(value: unknown): string {
  return createHash('sha256').update(canonicalJson(value)).digest('hex');
}

function canonicalJson(v: unknown): string {
  if (v === null || typeof v !== 'object') return JSON.stringify(v) ?? 'null';
  if (Array.isArray(v)) return `[${v.map(canonicalJson).join(',')}]`;
  const o = v as Record<string, unknown>;
  return `{${Object.keys(o)
    .filter((k) => o[k] !== undefined)
    .sort()
    .map((k) => `${JSON.stringify(k)}:${canonicalJson(o[k])}`)
    .join(',')}}`;
}

export interface PostParams {
  key: string;
  characterId: string | null;
  reason: string;
  requestHash?: string | null;
  metadata?: Record<string, unknown>;
  result?: unknown;
  lines: readonly PostingLine[];
}

/**
 * Insert a balanced transaction inside the caller's SQL transaction. The amounts must sum
 * to zero (checked here, and again by the database at COMMIT). Returns the transaction id.
 * An overdraft surfaces as a pg check_violation on wallets_balance_non_negative (see
 * asInsufficientFunds).
 */
export async function postTransaction(tx: Tx, p: PostParams): Promise<string> {
  let sum = 0;
  for (const l of p.lines) {
    if (!Number.isSafeInteger(l.amount) || l.amount === 0) throw new Error(`[ledger] invalid amount ${l.amount}`);
    if (!l.system === !(l.characterId && l.kind)) throw new Error('[ledger] a posting line needs exactly one wallet');
    sum += l.amount;
  }
  if (sum !== 0 || p.lines.length < 2) throw new Error('[ledger] unbalanced posting');
  const { rows } = await tx.query<{ id: string }>(
    `INSERT INTO ledger_transactions (idempotency_key, character_id, reason, request_hash, metadata, result)
     VALUES ($1, $2, $3, $4, $5, $6) RETURNING id`,
    [p.key, p.characterId, p.reason, p.requestHash ?? null, JSON.stringify(p.metadata ?? {}), p.result === undefined ? null : JSON.stringify(p.result)],
  );
  const txId = rows[0]!.id;
  const inserted = await tx.query(
    `INSERT INTO ledger_entries (transaction_id, wallet_id, amount)
     SELECT $1, w.id, l.amount
       FROM unnest($2::text[], $3::bigint[], $4::text[], $5::bigint[]) WITH ORDINALITY AS l(code, character_id, kind, amount, ord)
       JOIN wallets w ON (l.code IS NOT NULL AND w.code = l.code)
                      OR (l.code IS NULL AND w.character_id = l.character_id AND w.kind = l.kind)
      ORDER BY l.ord`,
    [
      txId,
      p.lines.map((l) => l.system ?? null),
      p.lines.map((l) => (l.system ? null : l.characterId!)),
      p.lines.map((l) => (l.system ? null : l.kind!)),
      p.lines.map((l) => l.amount),
    ],
  );
  if (inserted.rowCount !== p.lines.length) throw new Error(`[ledger] ${p.lines.length - (inserted.rowCount ?? 0)} posting line(s) reference a missing wallet`);
  return txId;
}

/** True if `err` is the database refusing a negative player balance. */
export function isOverdraft(err: unknown): boolean {
  return pgCode(err) === PgCode.CheckViolation && pgConstraint(err) === 'wallets_balance_non_negative';
}

export interface LedgerBodyResult<T> {
  result: T;
  lines: PostingLine[];
  metadata?: Record<string, unknown>;
  /** Runs in the same SQL transaction right after the posting (e.g. to store its id). */
  afterPost?: (tx: Tx, transactionId: string) => Promise<void>;
}

/**
 * Run an economic operation atomically and idempotently.
 *
 * 1. Lock the character row (serialises every money/ownership mutation of that character)
 *    and its wallets.
 * 2. If `op.key` was already used, return the stored result without doing anything else.
 *    The stored transaction must be for the same character, reason and request, otherwise
 *    idempotency_mismatch.
 * 3. Run `body` with the locked balances; it validates, creates/changes assets and returns
 *    the result plus the posting lines, which are posted as one ledger transaction storing
 *    the result.
 * A concurrent duplicate that loses the race hits the unique key, rolls back entirely and
 * replays the winner's result. An overdraft caught by the database CHECK becomes
 * insufficient_funds (and rolls back the assets the body created).
 */
export async function runLedgerOp<T>(
  db: Db,
  op: LedgerOp,
  body: (tx: Tx, balances: Balances) => Promise<LedgerBodyResult<T>>,
): Promise<LedgerOutcome<T>> {
  const hash = requestHash({ reason: op.reason, request: op.request ?? null });
  try {
    return await db.tx(async (tx) => {
      const ch = await tx.query('SELECT id FROM characters WHERE id = $1 FOR UPDATE', [op.characterId]);
      if (ch.rowCount === 0) throw new GameError(ErrorCode.NoCharacter, 'character not found');
      const before = await lockWallets(tx, op.characterId);
      const prior = await findTransaction(tx, op.key);
      if (prior) return replay<T>(prior, op, hash, before);
      const { result, lines, metadata, afterPost } = await body(tx, before);
      const transactionId = await postTransaction(tx, { key: op.key, characterId: op.characterId, reason: op.reason, requestHash: hash, metadata, result, lines });
      if (afterPost) await afterPost(tx, transactionId);
      const balances = await getBalances(tx, op.characterId);
      return { result, replayed: false, transactionId, balances };
    });
  } catch (err) {
    if (pgCode(err) === PgCode.UniqueViolation && pgConstraint(err) === 'ledger_transactions_idempotency_key') {
      const prior = await findTransaction(db, op.key);
      if (prior) return replay<T>(prior, op, hash, await getBalances(db, op.characterId));
    }
    if (isOverdraft(err)) throw new GameError(ErrorCode.InsufficientFunds, 'not enough money');
    throw err;
  }
}

function replay<T>(prior: StoredTransaction, op: LedgerOp, hash: string, balances: Balances): LedgerOutcome<T> {
  if (prior.characterId !== op.characterId || prior.reason !== op.reason || (prior.requestHash !== null && prior.requestHash !== hash)) {
    throw new GameError(ErrorCode.IdempotencyMismatch, 'idempotency key already used for a different request');
  }
  return { result: prior.result as T, replayed: true, transactionId: prior.id, balances };
}

/** Sum of every entry ever posted to a system wallet (mint is negative: money created). */
export async function systemWalletSum(q: Queryable, code: SystemWallet): Promise<number> {
  const { rows } = await q.query<{ s: string | null }>(
    'SELECT sum(e.amount)::bigint AS s FROM ledger_entries e JOIN wallets w ON w.id = e.wallet_id WHERE w.code = $1',
    [code],
  );
  return toMoney(rows[0]?.s ?? 0);
}

export interface LedgerStatementLine {
  transactionId: string;
  at: Date;
  reason: string;
  wallet: WalletKind;
  amount: number;
  balanceAfter: number;
  metadata: Record<string, unknown>;
}

/** Most recent money movements of a character, newest first. */
export async function statement(q: Queryable, characterId: string, limit = 50): Promise<LedgerStatementLine[]> {
  const { rows } = await q.query<{ tx_id: string; created_at: Date; reason: string; kind: WalletKind; amount: string; balance_after: string; metadata: Record<string, unknown> }>(
    `SELECT t.id AS tx_id, t.created_at, t.reason, w.kind, e.amount, e.balance_after, t.metadata
       FROM ledger_entries e
       JOIN wallets w ON w.id = e.wallet_id
       JOIN ledger_transactions t ON t.id = e.transaction_id
      WHERE w.character_id = $1
      ORDER BY e.id DESC
      LIMIT $2`,
    [characterId, Math.min(Math.max(1, limit), 500)],
  );
  return rows.map((r) => ({
    transactionId: r.tx_id,
    at: r.created_at,
    reason: r.reason,
    wallet: r.kind,
    amount: toMoney(r.amount),
    balanceAfter: toMoney(r.balance_after),
    metadata: r.metadata,
  }));
}

export interface LedgerAudit {
  wallets: number;
  transactions: number;
  /** Player wallets whose balance differs from the sum of their entries. */
  balanceMismatches: Array<{ walletId: string; balance: number; entrySum: number }>;
  /** Transactions whose entries do not sum to zero (or have fewer than two). */
  unbalancedTransactions: string[];
  negativeBalances: string[];
  /** Total money held by players; equals -(mint + vendor) when everything is consistent. */
  playerMoney: number;
  mint: number;
  vendor: number;
  ok: boolean;
}

/**
 * Full consistency audit of the ledger (used by `db verify`, after restores and in tests).
 * Reads everything: run it on a replica or off-peak for large databases.
 */
export async function auditLedger(q: Queryable): Promise<LedgerAudit> {
  const mismatches = await q.query<{ id: string; balance: string; s: string }>(
    `SELECT w.id, w.balance, coalesce(sum(e.amount), 0)::bigint AS s
       FROM wallets w LEFT JOIN ledger_entries e ON e.wallet_id = w.id
      WHERE w.kind <> 'system'
      GROUP BY w.id
     HAVING w.balance <> coalesce(sum(e.amount), 0)`,
  );
  const unbalanced = await q.query<{ id: string }>(
    `SELECT t.id FROM ledger_transactions t LEFT JOIN ledger_entries e ON e.transaction_id = t.id
      GROUP BY t.id HAVING coalesce(sum(e.amount), 0) <> 0 OR count(e.id) < 2`,
  );
  const negative = await q.query<{ id: string }>("SELECT id FROM wallets WHERE kind <> 'system' AND balance < 0");
  const totals = await q.query<{ wallets: string; transactions: string; player: string | null }>(
    `SELECT (SELECT count(*) FROM wallets) AS wallets,
            (SELECT count(*) FROM ledger_transactions) AS transactions,
            (SELECT sum(balance) FROM wallets WHERE kind <> 'system')::bigint AS player`,
  );
  const mint = await systemWalletSum(q, 'system:mint');
  const vendor = await systemWalletSum(q, 'system:vendor');
  const playerMoney = toMoney(totals.rows[0]!.player ?? 0);
  const audit: LedgerAudit = {
    wallets: Number(totals.rows[0]!.wallets),
    transactions: Number(totals.rows[0]!.transactions),
    balanceMismatches: mismatches.rows.map((r) => ({ walletId: r.id, balance: toMoney(r.balance), entrySum: toMoney(r.s) })),
    unbalancedTransactions: unbalanced.rows.map((r) => r.id),
    negativeBalances: negative.rows.map((r) => r.id),
    playerMoney,
    mint,
    vendor,
    ok: false,
  };
  audit.ok = audit.balanceMismatches.length === 0 && audit.unbalancedTransactions.length === 0 && audit.negativeBalances.length === 0 && playerMoney + mint + vendor === 0;
  return audit;
}
