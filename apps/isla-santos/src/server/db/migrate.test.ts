import { cpSync, mkdtempSync, rmSync, writeFileSync, appendFileSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { Db } from './db';
import { loadMigrations, migrate, migrationStatus, MIGRATIONS_DIR } from './migrate';
import { openTestDb } from '../testing/testEnv';

/** Migration runner against the real PostgreSQL (skipped when it is not running). */

const env = await openTestDb({ migrate: false });

describe('migration files', () => {
  it('are numbered uniquely and in order', () => {
    const ms = loadMigrations();
    expect(ms.length).toBeGreaterThanOrEqual(4);
    expect(ms.map((m) => m.version)).toEqual([...ms.map((m) => m.version)].sort((a, b) => a - b));
    expect(new Set(ms.map((m) => m.version)).size).toBe(ms.length);
  });

  it('hash identically with CRLF line endings', () => {
    const dir = mkdtempSync(join(tmpdir(), 'mig-crlf-'));
    try {
      const first = loadMigrations()[0]!;
      writeFileSync(join(dir, `${first.name}.sql`), first.sql.replace(/\n/g, '\r\n'));
      expect(loadMigrations(dir)[0]!.checksum).toBe(first.checksum);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe.skipIf(!env)('migrate (PostgreSQL)', () => {
  afterAll(async () => env?.drop());

  it('applies every migration on an empty schema, then nothing the second time', async () => {
    const { db, log } = env!;
    const first = await migrate(db, log);
    expect(first.applied).toEqual(loadMigrations().map((m) => m.name));
    expect(first.alreadyApplied).toBe(0);

    const second = await migrate(db, log);
    expect(second.applied).toEqual([]);
    expect(second.alreadyApplied).toBe(loadMigrations().length);

    const status = await migrationStatus(db);
    expect(status.every((s) => s.state === 'applied')).toBe(true);
    const { rows } = await db.query<{ n: string }>('SELECT count(*) AS n FROM schema_migrations');
    expect(Number(rows[0]!.n)).toBe(loadMigrations().length);
  });

  it('serialises concurrent runners (one applies, the others find it done)', async () => {
    const { cfg, log } = env!;
    // a fresh schema so the migrations are pending again
    const { openTestDb: open } = await import('../testing/testEnv');
    const other = await open({ migrate: false });
    try {
      const pools = [0, 1, 2].map(() => new Db(other!.cfg.db, log));
      const results = await Promise.all(pools.map((p) => migrate(p, log)));
      const appliedCounts = results.map((r) => r.applied.length).sort();
      expect(appliedCounts).toEqual([0, 0, loadMigrations().length]);
      await Promise.all(pools.map((p) => p.close()));
    } finally {
      await other!.drop();
    }
    expect(cfg.db.schema).toBe(env!.schema);
  });

  it('refuses to run when an applied migration file was modified', async () => {
    const { db, log } = env!;
    const dir = mkdtempSync(join(tmpdir(), 'mig-mod-'));
    try {
      cpSync(MIGRATIONS_DIR, dir, { recursive: true });
      const target = join(dir, `${loadMigrations()[0]!.name}.sql`);
      appendFileSync(target, '\n-- edited after release\n');
      await expect(migrate(db, log, dir)).rejects.toThrow(/checksum mismatch/);
      const status = await migrationStatus(db, dir);
      expect(status[0]!.state).toBe('modified');
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('rolls back a failing migration completely and applies it once fixed', async () => {
    const { db, log } = env!;
    const dir = mkdtempSync(join(tmpdir(), 'mig-fail-'));
    try {
      cpSync(MIGRATIONS_DIR, dir, { recursive: true });
      const bad = join(dir, '9001_broken.sql');
      writeFileSync(bad, 'CREATE TABLE half_done (id INT);\nSELECT * FROM table_that_does_not_exist;\n');
      await expect(migrate(db, log, dir)).rejects.toThrow(/9001_broken failed/);
      const { rows } = await db.query<{ t: string | null }>("SELECT to_regclass('half_done')::text AS t");
      expect(rows[0]!.t).toBeNull();
      expect((await migrationStatus(db, dir)).find((s) => s.version === 9001)!.state).toBe('pending');

      writeFileSync(bad, readFileSync(bad, 'utf8').replace('SELECT * FROM table_that_does_not_exist;', ''));
      const fixed = await migrate(db, log, dir);
      expect(fixed.applied).toEqual(['9001_broken']);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
