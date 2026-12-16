import { randomBytes } from 'node:crypto';
import { DEFAULT_APPEARANCE } from '../../client/core/contracts';
import { hashPassword } from '../auth/password';
import { loadConfig, loadDotEnv, ConfigError } from '../config';
import { GameError } from '../errors';
import { createLogger } from '../log';
import { CharacterService } from '../services/characters';
import { Economy } from '../services/economy';
import { Db } from './db';
import { migrate, migrationStatus } from './migrate';
import { insertAccount } from './repo/accounts';
import { auditLedger, postTransaction } from './repo/ledger';

/**
 * Database administration (dev and production):
 *
 *   npx tsx src/server/db/cli.ts migrate       apply pending migrations (idempotent)
 *   npx tsx src/server/db/cli.ts status        list migrations: applied / pending / modified
 *   npx tsx src/server/db/cli.ts verify        check the ledger invariants; exit 1 if broken
 *   npx tsx src/server/db/cli.ts seed-demo [n] n demo accounts with characters, a 100k demo grant
 *                                              (ledger reason demo.grant) and purchases made
 *                                              through the real services (refused in production)
 *
 * In the deploy image the same commands run as `node dist/server/db-cli.mjs <command>`.
 * Configuration comes from the environment and .env exactly like the server (DB_*, DB_SCHEMA).
 */

const USAGE = 'usage: db-cli <migrate | status | verify | seed-demo [count]>';

async function main(argv: string[]): Promise<number> {
  const [cmd, arg] = argv;
  if (!cmd || !['migrate', 'status', 'verify', 'seed-demo'].includes(cmd)) {
    console.error(USAGE);
    return 2;
  }
  loadDotEnv();
  let cfg;
  try {
    cfg = loadConfig();
  } catch (err) {
    if (err instanceof ConfigError) {
      console.error(err.message);
      return 2;
    }
    throw err;
  }
  const log = createLogger(process.env.LOG_LEVEL ?? 'info', { svc: 'isla-db-cli' });
  const db = new Db(cfg.db, log);
  const target = `${cfg.db.connectionString ? '(DATABASE_URL)' : `${cfg.db.host}:${cfg.db.port}/${cfg.db.database}`}${cfg.db.schema ? ` schema ${cfg.db.schema}` : ''}`;
  try {
    if ((await db.ping()) === null) {
      console.error(`PostgreSQL unreachable: ${target}`);
      return 1;
    }
    switch (cmd) {
      case 'migrate': {
        const r = await migrate(db, log);
        console.log(`${target}: applied ${r.applied.length} migration(s)${r.applied.length ? `: ${r.applied.join(', ')}` : ''}; ${r.alreadyApplied} already applied`);
        return 0;
      }
      case 'status': {
        const st = await migrationStatus(db);
        for (const m of st) console.log(`${String(m.version).padStart(4, '0')} ${m.name.padEnd(32)} ${m.state.padEnd(8)} ${m.appliedAt?.toISOString() ?? ''}`);
        return st.some((m) => m.state === 'modified') ? 1 : 0;
      }
      case 'verify': {
        const a = await auditLedger(db);
        console.log(JSON.stringify(a, null, 2));
        console.log(a.ok ? `${target}: ledger OK` : `${target}: LEDGER INCONSISTENT`);
        return a.ok ? 0 : 1;
      }
      case 'seed-demo': {
        if (cfg.env === 'production') {
          console.error('seed-demo refuses to run with NODE_ENV=production');
          return 2;
        }
        const n = Math.min(100, Math.max(1, Number(arg ?? 3) || 3));
        await seedDemo(db, cfg.economy, n, log);
        return 0;
      }
    }
    return 2;
  } finally {
    await db.close();
  }
}

/**
 * Demo accounts (password printed once), each with a character, a demo grant minted through
 * the ledger, a garage property, a car, a weapon and ammo, all bought through Economy.
 */
async function seedDemo(db: Db, economy: { startingCash: number; startingBank: number }, n: number, log: ReturnType<typeof createLogger>): Promise<void> {
  const password = `demo-${randomBytes(4).toString('hex')}`;
  const hash = await hashPassword(password);
  const characters = new CharacterService(db, economy, log);
  const eco = new Economy(db, log);
  const tag = randomBytes(3).toString('hex');
  for (let i = 1; i <= n; i++) {
    const username = `demo_${tag}_${i}`;
    const account = await insertAccount(db, { username, passwordHash: hash, isGuest: false });
    const ch = await characters.create(account.id, { name: `Demo Driver ${i}`, appearance: DEFAULT_APPEARANCE });
    await db.tx((tx) =>
      postTransaction(tx, {
        key: `demo_grant:${tag}:${i}`,
        characterId: ch.id,
        reason: 'demo.grant',
        lines: [{ characterId: ch.id, kind: 'bank', amount: 100_000 }, { system: 'system:mint', amount: -100_000 }],
      }),
    );
    await eco.buyProperty(ch.id, `seed-${tag}-${i}-p`, { propertyId: 'property:banning_lockup', pay: 'bank' });
    await eco.buyWeapon(ch.id, `seed-${tag}-${i}-w`, { weaponId: 'weapon:viper_9mm', pay: 'auto' });
    await eco.buyAmmo(ch.id, `seed-${tag}-${i}-a`, { ammoId: 'ammo:9mm', packs: 2, pay: 'auto' });
    const car = await eco.buyVehicle(ch.id, `seed-${tag}-${i}-v`, { vehicleId: 'vehicle:halden_civica', pay: 'bank' });
    console.log(`${username}  character ${ch.id}  cash ${car.balances.cash}  bank ${car.balances.bank}`);
  }
  console.log(`password for all ${n} demo accounts: ${password}`);
}

try {
  process.exitCode = await main(process.argv.slice(2));
} catch (err) {
  console.error(err instanceof GameError ? `failed: ${err.code}: ${err.message}` : err);
  process.exitCode = 1;
}
