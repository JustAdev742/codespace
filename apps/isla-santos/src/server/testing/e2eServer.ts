import { App } from '../app';
import type { ServerConfig } from '../config';
import { createLogger } from '../log';
import { openTestDb, openTestRedis } from './testEnv';

/**
 * Throwaway game server for browser end-to-end tests (tests/e2e/online.spec.ts) and for
 * trying multiplayer locally without touching the development database.
 *
 *   npx tsx src/server/testing/e2eServer.ts
 *
 * - PostgreSQL: a fresh schema in the TEST database (DB_NAME_TEST), migrated from scratch and
 *   dropped on exit; Redis: logical database 15 under a random key prefix, deleted on exit.
 *   Requires tools/dev-services.sh up.
 * - Environment: SERVER_PORT (default 8791), STARTING_CASH / STARTING_BANK (defaults 2500 /
 *   12500), LOG_LEVEL (default warn). Any origin may call the HTTP API and the per-IP auth and
 *   connect rate limits are lifted (many browser contexts sign up from one address).
 * - Prints `[e2e-server] ready <http url>` on stdout once it accepts connections; stops
 *   cleanly on SIGTERM / SIGINT (exit code 0) and exits 1 if the services are unreachable.
 */

const LIFTED = { burst: 100_000, perMinute: 1_000_000 };

function intEnv(name: string, fallback: number): number {
  const raw = process.env[name];
  if (raw === undefined || raw === '') return fallback;
  const n = Number(raw);
  if (!Number.isInteger(n) || n < 0) throw new Error(`${name} must be a non-negative integer (got "${raw}")`);
  return n;
}

async function main(): Promise<void> {
  const port = intEnv('SERVER_PORT', 8791);
  const env = await openTestDb();
  if (!env) {
    console.error('[e2e-server] PostgreSQL is not reachable: run bash tools/dev-services.sh up');
    process.exit(1);
  }
  const redis = await openTestRedis();
  if (!redis) {
    await env.drop();
    console.error('[e2e-server] Redis is not reachable: run bash tools/dev-services.sh up');
    process.exit(1);
  }
  const cfg: ServerConfig = {
    ...env.cfg,
    host: '127.0.0.1',
    port,
    serverId: `e2e-${port}`,
    publicUrl: null,
    redis: redis.cfg.redis,
    corsOrigins: ['*'],
    rateLimits: {
      ...env.cfg.rateLimits, authIp: LIFTED, guestIp: LIFTED, connectIp: LIFTED, authAccount: LIFTED, authAccountGlobal: LIFTED,
      sessionCreate: LIFTED, joinCode: LIFTED, joinAccount: LIFTED,
    },
    // every browser of the e2e suite connects from 127.0.0.1
    game: { ...env.cfg.game, maxConnectionsPerIp: 10_000 },
    economy: { startingCash: intEnv('STARTING_CASH', 2_500), startingBank: intEnv('STARTING_BANK', 12_500) },
  };
  const level = process.env.LOG_LEVEL || 'warn';
  const log = createLogger(level, { svc: 'isla-e2e-server', serverId: cfg.serverId });
  const app = new App(cfg, log);
  let stopping = false;
  const stop = async (reason: string): Promise<void> => {
    if (stopping) return;
    stopping = true;
    try {
      await app.stop(reason);
    } finally {
      await redis.drop().catch(() => undefined);
      await env.drop().catch(() => undefined);
      process.exit(0);
    }
  };
  process.on('SIGTERM', () => void stop('SIGTERM'));
  process.on('SIGINT', () => void stop('SIGINT'));
  try {
    await app.start();
  } catch (err) {
    console.error('[e2e-server] failed to start:', err);
    await redis.drop().catch(() => undefined);
    await env.drop().catch(() => undefined);
    process.exit(1);
  }
  console.log(`[e2e-server] ready http://127.0.0.1:${port} (schema ${env.schema}, redis prefix ${redis.prefix})`);
}

void main();
