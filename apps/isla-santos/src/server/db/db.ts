import pg from 'pg';
import type { ServerConfig } from '../config';
import type { Log } from '../log';

/**
 * PostgreSQL access: one pg.Pool per process plus a transaction helper. Every money or
 * ownership mutation goes through Db.tx(), which runs the callback inside BEGIN/COMMIT on a
 * single connection and retries on serialization failures and deadlocks.
 *
 * BIGINT columns (ids, money) arrive as strings from pg; repositories convert money to
 * numbers with toMoney(), which refuses values outside the safe-integer range.
 */

export type Queryable = Pick<pg.PoolClient, 'query'>;
export type Tx = pg.PoolClient;

const RETRYABLE = new Set(['40001', '40P01']);

export class Db {
  readonly pool: pg.Pool;
  #closed = false;

  constructor(cfg: ServerConfig['db'], private readonly log: Log) {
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
      ...(cfg.schema ? { options: `-c search_path=${cfg.schema}` } : {}),
    });
    this.pool.on('error', (err) => this.log.error({ err }, '[db] idle client error'));
  }

  query<R extends pg.QueryResultRow = pg.QueryResultRow>(text: string, params?: unknown[]): Promise<pg.QueryResult<R>> {
    return this.pool.query<R>(text, params);
  }

  /** Run `fn` in a transaction; retried up to `retries` times on serialization failure/deadlock. */
  async tx<T>(fn: (tx: Tx) => Promise<T>, retries = 3): Promise<T> {
    for (let attempt = 0; ; attempt++) {
      const client = await this.pool.connect();
      try {
        await client.query('BEGIN');
        const result = await fn(client);
        await client.query('COMMIT');
        return result;
      } catch (err) {
        await client.query('ROLLBACK').catch(() => undefined);
        const code = (err as { code?: string }).code;
        if (code && RETRYABLE.has(code) && attempt < retries) {
          this.log.warn({ code, attempt }, '[db] retrying transaction');
          await new Promise((r) => setTimeout(r, 5 + Math.random() * 20 * (attempt + 1)));
          continue;
        }
        throw err;
      } finally {
        client.release();
      }
    }
  }

  async healthy(): Promise<boolean> {
    if (this.#closed) return false;
    try {
      await this.pool.query('SELECT 1');
      return true;
    } catch {
      return false;
    }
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

/** pg error code helper. */
export function pgCode(err: unknown): string | undefined {
  return (err as { code?: string } | null)?.code;
}
