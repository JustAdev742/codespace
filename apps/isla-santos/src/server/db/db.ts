import pg from 'pg';
import type { ServerConfig } from '../config';
import type { Log } from '../log';

/**
 * PostgreSQL access: one pg.Pool per process plus a transaction helper.
 *
 * - `Queryable` is anything that runs a parameterised query: the Db itself (autocommit, one
 *   statement per call) or a `Tx`.
 * - `Tx` exists only inside `Db.tx()`: BEGIN/COMMIT on one pooled connection. Repository
 *   functions that take row locks (`SELECT ... FOR UPDATE`) or must be atomic with other
 *   writes require a Tx in their signature, so they cannot be called outside a transaction.
 *   Every money or ownership mutation goes through Db.tx(); serialization failures and
 *   deadlocks are retried with jitter.
 *
 * BIGINT columns (ids, money) arrive as strings from pg. Ids stay strings everywhere (they
 * travel as decimal strings in the protocol); money is converted with toMoney(), which
 * refuses values outside the safe-integer range.
 */

export interface Queryable {
  query<R extends pg.QueryResultRow = pg.QueryResultRow>(text: string, params?: readonly unknown[]): Promise<pg.QueryResult<R>>;
}

/** A query handle bound to an open transaction. */
export interface Tx extends Queryable {
  readonly inTransaction: true;
}

const RETRYABLE = new Set(['40001', '40P01']);

class TxHandle implements Tx {
  readonly inTransaction = true as const;
  constructor(private readonly client: pg.PoolClient) {}
  query<R extends pg.QueryResultRow = pg.QueryResultRow>(text: string, params?: readonly unknown[]): Promise<pg.QueryResult<R>> {
    return this.client.query<R>(text, params as unknown[] | undefined);
  }
}

export interface PoolStats {
  total: number;
  idle: number;
  waiting: number;
}

export class Db implements Queryable {
  readonly pool: pg.Pool;
  /** Transactions retried after a serialization failure or deadlock (since start). */
  txRetries = 0;
  #closed = false;

  constructor(
    cfg: ServerConfig['db'],
    private readonly log: Log,
  ) {
    const base: pg.PoolConfig = cfg.connectionString
      ? { connectionString: cfg.connectionString }
      : { host: cfg.host, port: cfg.port, database: cfg.database, user: cfg.user, password: cfg.password };
    this.pool = new pg.Pool({
      ...base,
      max: cfg.poolMax,
      application_name: 'isla-santos-server',
      connectionTimeoutMillis: 5_000,
      idleTimeoutMillis: 30_000,
      statement_timeout: 10_000,
      lock_timeout: 5_000,
      idle_in_transaction_session_timeout: 30_000,
      // The schema name is validated as a plain lowercase identifier by the config schema.
      ...(cfg.schema ? { options: `-c search_path=${cfg.schema}` } : {}),
    });
    this.pool.on('error', (err) => this.log.error({ err }, '[db] idle client error'));
  }

  query<R extends pg.QueryResultRow = pg.QueryResultRow>(text: string, params?: readonly unknown[]): Promise<pg.QueryResult<R>> {
    return this.pool.query<R>(text, params as unknown[] | undefined);
  }

  /**
   * Run `fn` in a READ COMMITTED transaction on one connection. Retried (up to `retries`
   * times) on serialization failure or deadlock, so `fn` must not have side effects outside
   * the database.
   */
  async tx<T>(fn: (tx: Tx) => Promise<T>, retries = 3): Promise<T> {
    for (let attempt = 0; ; attempt++) {
      const client = await this.pool.connect();
      let broken = false;
      try {
        await client.query('BEGIN');
        const result = await fn(new TxHandle(client));
        await client.query('COMMIT');
        return result;
      } catch (err) {
        await client.query('ROLLBACK').catch(() => {
          broken = true;
        });
        const code = pgCode(err);
        if (code && RETRYABLE.has(code) && attempt < retries) {
          this.txRetries++;
          this.log.warn({ code, attempt }, '[db] retrying transaction');
          await new Promise((r) => setTimeout(r, 5 + Math.random() * 20 * (attempt + 1)));
          continue;
        }
        throw err;
      } finally {
        // A connection whose ROLLBACK failed is in an unknown state: destroy it.
        client.release(broken);
      }
    }
  }

  /** Round-trip latency in ms, or null when the database cannot be reached. */
  async ping(): Promise<number | null> {
    if (this.#closed) return null;
    const t0 = performance.now();
    try {
      await this.pool.query('SELECT 1');
      return Math.round((performance.now() - t0) * 100) / 100;
    } catch {
      return null;
    }
  }

  poolStats(): PoolStats {
    return { total: this.pool.totalCount, idle: this.pool.idleCount, waiting: this.pool.waitingCount };
  }

  get closed(): boolean {
    return this.#closed;
  }

  async close(): Promise<void> {
    if (this.#closed) return;
    this.#closed = true;
    await this.pool.end();
  }
}

/** Money/count BIGINT (string from pg) to number; throws if not a safe integer. */
export function toMoney(v: string | number | null | undefined): number {
  if (v === null || v === undefined) return 0;
  const n = typeof v === 'number' ? v : Number(v);
  if (!Number.isSafeInteger(n)) throw new Error(`[db] BIGINT out of safe range: ${String(v)}`);
  return n;
}

/** PostgreSQL error code (SQLSTATE) of an error thrown by pg, if any. */
export function pgCode(err: unknown): string | undefined {
  return (err as { code?: string } | null)?.code;
}

/** Name of the constraint a pg error is about, if any. */
export function pgConstraint(err: unknown): string | undefined {
  return (err as { constraint?: string } | null)?.constraint;
}

/** SQLSTATE codes used by the repositories. */
export const PgCode = {
  UniqueViolation: '23505',
  CheckViolation: '23514',
  ForeignKeyViolation: '23503',
  LockNotAvailable: '55P03',
} as const;
