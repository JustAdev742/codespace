import { createHash } from 'node:crypto';
import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import type pg from 'pg';
import type { Db } from './db';
import type { Log } from '../log';

/**
 * Migration runner. Migrations are ordered SQL files in ./migrations named NNNN_name.sql.
 *
 * - Each pending file runs in its own transaction together with its row in
 *   schema_migrations (version, name, sha256 checksum), so a failing migration leaves no
 *   trace and the next start retries it.
 * - A session-level advisory lock serialises concurrent runners (several server processes
 *   starting at once); the loser waits, then finds everything applied.
 * - Applied migrations are immutable: an applied file whose checksum changed is an error.
 *   Add a new file instead. Line endings are normalised before hashing so a Windows
 *   checkout (CRLF) does not look modified.
 * - The pool's statement/lock timeouts are lifted for the migrating connection: a migration
 *   may legitimately take longer than an API query.
 *
 * The directory resolves next to this module, which also holds after bundling: the
 * production build copies the SQL files to dist/server/migrations (deploy/build-server.mjs).
 */

export const MIGRATIONS_DIR = join(dirname(fileURLToPath(import.meta.url)), 'migrations');
/** Advisory lock key shared by every runner of this project (arbitrary constant). */
const LOCK_KEY = 0x15a5a7;

export interface Migration {
  version: number;
  name: string;
  sql: string;
  checksum: string;
}

export function loadMigrations(dir = MIGRATIONS_DIR): Migration[] {
  const files = readdirSync(dir)
    .filter((f) => /^\d{4}_[a-z0-9_]+\.sql$/.test(f))
    .sort();
  const seen = new Set<number>();
  return files.map((file) => {
    const version = Number(file.slice(0, 4));
    if (seen.has(version)) throw new Error(`[migrate] duplicate migration version ${version}`);
    seen.add(version);
    const sql = readFileSync(join(dir, file), 'utf8').replace(/\r\n/g, '\n');
    return { version, name: file.replace(/\.sql$/, ''), sql, checksum: createHash('sha256').update(sql).digest('hex') };
  });
}

export interface MigrationResult {
  applied: string[];
  alreadyApplied: number;
}

const CREATE_TABLE = `CREATE TABLE IF NOT EXISTS schema_migrations (
  version     INT PRIMARY KEY,
  name        TEXT NOT NULL,
  checksum    TEXT NOT NULL,
  applied_at  TIMESTAMPTZ NOT NULL DEFAULT now()
)`;

async function appliedRows(client: pg.PoolClient): Promise<Map<number, { version: number; name: string; checksum: string }>> {
  const { rows } = await client.query<{ version: number; name: string; checksum: string }>(
    'SELECT version, name, checksum FROM schema_migrations ORDER BY version',
  );
  return new Map(rows.map((r) => [r.version, r]));
}

export async function migrate(db: Db, log: Log, dir = MIGRATIONS_DIR): Promise<MigrationResult> {
  const migrations = loadMigrations(dir);
  const client = await db.pool.connect();
  let locked = false;
  try {
    await client.query('SET statement_timeout = 0');
    await client.query('SET lock_timeout = 0');
    await client.query('SELECT pg_advisory_lock($1)', [LOCK_KEY]);
    locked = true;
    await client.query(CREATE_TABLE);
    const applied = await appliedRows(client);
    for (const m of migrations) {
      const prev = applied.get(m.version);
      if (prev && prev.checksum !== m.checksum) {
        throw new Error(`[migrate] ${m.name} was modified after being applied (checksum mismatch); add a new migration instead`);
      }
    }
    const result: MigrationResult = { applied: [], alreadyApplied: applied.size };
    for (const m of migrations) {
      if (applied.has(m.version)) continue;
      const t0 = performance.now();
      try {
        await client.query('BEGIN');
        await client.query(m.sql);
        await client.query('INSERT INTO schema_migrations (version, name, checksum) VALUES ($1, $2, $3)', [m.version, m.name, m.checksum]);
        await client.query('COMMIT');
      } catch (err) {
        await client.query('ROLLBACK').catch(() => undefined);
        throw new Error(`[migrate] ${m.name} failed: ${(err as Error).message}`, { cause: err });
      }
      result.applied.push(m.name);
      log.info({ migration: m.name, ms: Math.round(performance.now() - t0) }, '[migrate] applied');
    }
    return result;
  } finally {
    if (locked) await client.query('SELECT pg_advisory_unlock($1)', [LOCK_KEY]).catch(() => undefined);
    await client.query('RESET statement_timeout').catch(() => undefined);
    await client.query('RESET lock_timeout').catch(() => undefined);
    client.release();
  }
}

export interface MigrationStatus {
  version: number;
  name: string;
  state: 'applied' | 'pending' | 'modified';
  appliedAt: Date | null;
}

/** Applied/pending/modified state of every migration file (read-only). */
export async function migrationStatus(db: Db, dir = MIGRATIONS_DIR): Promise<MigrationStatus[]> {
  const migrations = loadMigrations(dir);
  const { rows: exists } = await db.query<{ t: string | null }>("SELECT to_regclass('schema_migrations')::text AS t");
  const applied = new Map<number, { checksum: string; applied_at: Date }>();
  if (exists[0]?.t) {
    const { rows } = await db.query<{ version: number; checksum: string; applied_at: Date }>('SELECT version, checksum, applied_at FROM schema_migrations');
    for (const r of rows) applied.set(r.version, r);
  }
  return migrations.map((m) => {
    const a = applied.get(m.version);
    return {
      version: m.version,
      name: m.name,
      state: !a ? 'pending' : a.checksum === m.checksum ? 'applied' : 'modified',
      appliedAt: a?.applied_at ?? null,
    };
  });
}
