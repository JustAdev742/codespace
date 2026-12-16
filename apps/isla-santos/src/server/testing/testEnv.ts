import { randomBytes } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseEnv } from 'node:util';
import pg from 'pg';
import { loadConfig, type ServerConfig } from '../config';
import { Db } from '../db/db';
import { migrate } from '../db/migrate';
import { silentLogger, type Log } from '../log';
import { RedisLink } from '../redis/redis';

/**
 * Test environment for server tests that need the real PostgreSQL / Redis
 * (tools/dev-services.sh up).
 *
 * - Configuration comes from the app's `.env` (read, not loaded into process.env) with
 *   NODE_ENV=test, so the TEST database (DB_NAME_TEST) is used, never the dev one.
 * - Every test file gets its own throwaway schema (search_path), migrated from scratch and
 *   dropped afterwards, so test files run in parallel without seeing each other's rows.
 * - Redis tests use logical database 15 and a random key prefix, deleted afterwards.
 * - When a service is unreachable the helpers return null and print ONE clear line; test
 *   files then skip (`describe.skipIf(!env)`) instead of failing.
 */

const APP_ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..', '..');

export function testConfig(overrides: Record<string, string> = {}): ServerConfig {
  const file = join(APP_ROOT, '.env');
  const fromFile = existsSync(file) ? parseEnv(readFileSync(file, 'utf8')) : {};
  return loadConfig({ ...fromFile, ...process.env, NODE_ENV: 'test', LOG_LEVEL: 'silent', ...overrides });
}

const warned = new Set<string>();
function skipNotice(service: string, reason: string): void {
  if (warned.has(service)) return;
  warned.add(service);
  // written to stderr directly: the test runner hides console output of passing/skipped files
  process.stderr.write(`[test] ${service} unavailable (${reason}): skipping its tests. Start it with: bash tools/dev-services.sh up\n`);
}

export interface TestDb {
  db: Db;
  cfg: ServerConfig;
  schema: string;
  log: Log;
  /** Close the pool and drop the schema. */
  drop(): Promise<void>;
}

/** Create an isolated, migrated schema in the test database, or null if PostgreSQL is down. */
export async function openTestDb(opts: { migrate?: boolean } = {}): Promise<TestDb | null> {
  const cfg = testConfig();
  const admin = new pg.Client(
    cfg.db.connectionString
      ? { connectionString: cfg.db.connectionString, connectionTimeoutMillis: 2000 }
      : { host: cfg.db.host, port: cfg.db.port, database: cfg.db.database, user: cfg.db.user, password: cfg.db.password, connectionTimeoutMillis: 2000 },
  );
  try {
    await admin.connect();
  } catch (err) {
    skipNotice('PostgreSQL', `${cfg.db.host}:${cfg.db.port}/${cfg.db.database}: ${(err as Error).message}`);
    await admin.end().catch(() => undefined);
    return null;
  }
  const schema = `t_${randomBytes(6).toString('hex')}`;
  await admin.query(`CREATE SCHEMA ${schema}`);
  await admin.end();
  const log = silentLogger();
  const dbCfg = { ...cfg.db, schema };
  const db = new Db(dbCfg, log);
  if (opts.migrate !== false) await migrate(db, log);
  return {
    db,
    cfg: { ...cfg, db: dbCfg },
    schema,
    log,
    async drop() {
      await db.close();
      const c = new pg.Client(
        cfg.db.connectionString
          ? { connectionString: cfg.db.connectionString }
          : { host: cfg.db.host, port: cfg.db.port, database: cfg.db.database, user: cfg.db.user, password: cfg.db.password },
      );
      await c.connect();
      await c.query(`DROP SCHEMA IF EXISTS ${schema} CASCADE`);
      await c.end();
    },
  };
}

/** Redis URL of the test logical database (15) on the configured server. */
export function testRedisUrl(cfg: ServerConfig): string {
  const u = new URL(cfg.redis.url);
  u.pathname = '/15';
  return u.toString();
}

export interface TestRedis {
  link: RedisLink;
  prefix: string;
  cfg: ServerConfig;
  /** Delete every key under the prefix and disconnect. */
  drop(): Promise<void>;
}

/** Connect to Redis (logical db 15, random key prefix), or null if Redis is down. */
export async function openTestRedis(): Promise<TestRedis | null> {
  const base = testConfig();
  const prefix = `test:${randomBytes(5).toString('hex')}:`;
  const cfg: ServerConfig = { ...base, redis: { url: testRedisUrl(base), keyPrefix: prefix } };
  const link = new RedisLink(cfg.redis, silentLogger());
  const ok = await link.connect(2000);
  if (!ok) {
    skipNotice('Redis', `${base.redis.url}: ${link.lastError ?? 'no answer'}`);
    await link.close();
    return null;
  }
  return {
    link,
    prefix,
    cfg,
    async drop() {
      await link.deleteByPrefix(prefix);
      await link.close();
    },
  };
}
