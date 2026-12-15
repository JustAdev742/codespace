import { randomBytes } from 'node:crypto';
import { existsSync } from 'node:fs';
import { hostname } from 'node:os';
import { z } from 'zod';

/**
 * Server configuration, read from the environment (and .env, see loadDotEnv) and validated
 * with zod at startup. Every variable is documented in .env.example. Invalid configuration
 * stops the process with a readable list of problems rather than failing later.
 */

const bool = z
  .string()
  .transform((s) => s.trim().toLowerCase())
  .pipe(z.enum(['true', 'false', '1', '0', 'yes', 'no']))
  .transform((s) => s === 'true' || s === '1' || s === 'yes');

const int = (min: number, max: number) => z.coerce.number().int().min(min).max(max);

/** "<burst>/<refill per minute>" token bucket spec. */
const bucket = z
  .string()
  .regex(/^\d+\/\d+$/, 'expected "<burst>/<perMinute>"')
  .transform((s) => {
    const [burst, perMinute] = s.split('/').map(Number) as [number, number];
    return { burst, perMinute };
  });
export type BucketSpec = { burst: number; perMinute: number };

const emptyToUndefined = (v: unknown) => (typeof v === 'string' && v.trim() === '' ? undefined : v);

const EnvSchema = z.object({
  NODE_ENV: z.enum(['development', 'production', 'test']).default('development'),
  LOG_LEVEL: z.enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent']).default('info'),
  SERVER_HOST: z.string().default('0.0.0.0'),
  SERVER_PORT: int(0, 65535).default(8787),
  SERVER_PUBLIC_URL: z.preprocess(emptyToUndefined, z.string().url().optional()),
  SERVER_ID: z.preprocess(emptyToUndefined, z.string().regex(/^[A-Za-z0-9_.-]{1,64}$/).optional()),
  CORS_ORIGINS: z.string().default('http://localhost:5173'),

  DB_HOST: z.string().default('127.0.0.1'),
  DB_PORT: int(1, 65535).default(5432),
  DB_NAME: z.string().default('isla_santos'),
  DB_NAME_TEST: z.string().default('isla_santos_test'),
  DB_USER: z.string().default('isla_santos'),
  DB_PASSWORD: z.preprocess(emptyToUndefined, z.string().optional()),
  DATABASE_URL: z.preprocess(emptyToUndefined, z.string().optional()),
  DB_POOL_MAX: int(1, 200).default(10),
  DB_MIGRATE_ON_START: z.preprocess(emptyToUndefined, bool.optional()).transform((v) => v ?? true),

  REDIS_URL: z.string().default('redis://127.0.0.1:6379/0'),
  REDIS_KEY_PREFIX: z.string().regex(/^[A-Za-z0-9_:.-]{0,64}$/).default('isla:'),

  TOKEN_SECRET: z.preprocess(emptyToUndefined, z.string().min(32, 'TOKEN_SECRET must be at least 32 characters').optional()),
  ACCESS_TOKEN_TTL_S: int(30, 86_400).default(900),
  REFRESH_TOKEN_TTL_S: int(300, 31_536_000).default(2_592_000),
  RECONNECT_GRACE_S: int(1, 600).default(60),

  TICK_HZ: int(1, 120).default(30),
  SNAPSHOT_HZ: int(1, 120).default(20),
  SESSION_CAPACITY: int(1, 128).default(32),
  MAX_SESSIONS: int(1, 10_000).default(64),
  INTEREST_NEAR_M: z.coerce.number().positive().default(250),
  INTEREST_FAR_M: z.coerce.number().positive().default(900),
  INTEREST_FAR_DIVISOR: int(1, 60).default(4),
  BLIP_INTERVAL_MS: int(100, 60_000).default(2000),

  STARTING_CASH: int(0, 1_000_000_000).default(2500),
  STARTING_BANK: int(0, 1_000_000_000).default(12500),

  RL_AUTH_IP: bucket.default('20/30'),
  RL_AUTH_ACCOUNT: bucket.default('8/10'),
  RL_CONNECT_IP: bucket.default('30/60'),
  RL_RPC_ACCOUNT: bucket.default('40/240'),
});

export interface ServerConfig {
  env: 'development' | 'production' | 'test';
  logLevel: string;
  host: string;
  port: number;
  publicUrl: string | null;
  serverId: string;
  corsOrigins: string[];
  db: {
    connectionString: string | null;
    host: string;
    port: number;
    database: string;
    user: string;
    password: string | undefined;
    poolMax: number;
    migrateOnStart: boolean;
    /** Schema to use (search_path); tests use a throwaway schema. Null = default (public). */
    schema: string | null;
  };
  redis: { url: string; keyPrefix: string };
  auth: { tokenSecret: string; tokenSecretEphemeral: boolean; accessTtlS: number; refreshTtlS: number };
  game: {
    tickHz: number;
    snapshotHz: number;
    sessionCapacity: number;
    maxSessions: number;
    reconnectGraceS: number;
    interestNearM: number;
    interestFarM: number;
    interestFarDivisor: number;
    blipIntervalMs: number;
  };
  economy: { startingCash: number; startingBank: number };
  rateLimits: { authIp: BucketSpec; authAccount: BucketSpec; connectIp: BucketSpec; rpcAccount: BucketSpec };
}

export class ConfigError extends Error {
  constructor(readonly problems: string[]) {
    super(`Invalid server configuration:\n  - ${problems.join('\n  - ')}`);
    this.name = 'ConfigError';
  }
}

/** Load `.env` from the app root (if present). Real environment variables always win. */
export function loadDotEnv(path = '.env'): boolean {
  if (!existsSync(path)) return false;
  process.loadEnvFile(path);
  return true;
}

export function loadConfig(env: NodeJS.ProcessEnv = process.env): ServerConfig {
  const parsed = EnvSchema.safeParse(env);
  if (!parsed.success) {
    throw new ConfigError(parsed.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`));
  }
  const e = parsed.data;
  const problems: string[] = [];
  if (e.NODE_ENV === 'production') {
    if (!e.TOKEN_SECRET) problems.push('TOKEN_SECRET is required in production');
    if (!e.DB_PASSWORD && !e.DATABASE_URL) problems.push('DB_PASSWORD (or DATABASE_URL) is required in production');
    if (!e.SERVER_PUBLIC_URL) problems.push('SERVER_PUBLIC_URL is required in production (matchmaking redirects)');
  }
  if (e.SNAPSHOT_HZ > e.TICK_HZ) problems.push('SNAPSHOT_HZ cannot exceed TICK_HZ');
  if (e.INTEREST_FAR_M <= e.INTEREST_NEAR_M) problems.push('INTEREST_FAR_M must be greater than INTEREST_NEAR_M');
  if (problems.length) throw new ConfigError(problems);

  const serverId = e.SERVER_ID ?? `${hostname().replace(/[^A-Za-z0-9_.-]/g, '-').slice(0, 40)}-${process.pid}`;
  const tokenSecretEphemeral = !e.TOKEN_SECRET;
  return {
    env: e.NODE_ENV,
    logLevel: e.LOG_LEVEL,
    host: e.SERVER_HOST,
    port: e.SERVER_PORT,
    publicUrl: e.SERVER_PUBLIC_URL ?? null,
    serverId,
    corsOrigins: e.CORS_ORIGINS.split(',').map((s) => s.trim()).filter(Boolean),
    db: {
      connectionString: e.DATABASE_URL ?? null,
      host: e.DB_HOST,
      port: e.DB_PORT,
      database: e.NODE_ENV === 'test' ? e.DB_NAME_TEST : e.DB_NAME,
      user: e.DB_USER,
      password: e.DB_PASSWORD,
      poolMax: e.DB_POOL_MAX,
      migrateOnStart: e.DB_MIGRATE_ON_START,
      schema: null,
    },
    redis: { url: e.REDIS_URL, keyPrefix: e.REDIS_KEY_PREFIX },
    auth: {
      tokenSecret: e.TOKEN_SECRET ?? randomBytes(32).toString('hex'),
      tokenSecretEphemeral,
      accessTtlS: e.ACCESS_TOKEN_TTL_S,
      refreshTtlS: e.REFRESH_TOKEN_TTL_S,
    },
    game: {
      tickHz: e.TICK_HZ,
      snapshotHz: e.SNAPSHOT_HZ,
      sessionCapacity: e.SESSION_CAPACITY,
      maxSessions: e.MAX_SESSIONS,
      reconnectGraceS: e.RECONNECT_GRACE_S,
      interestNearM: e.INTEREST_NEAR_M,
      interestFarM: e.INTEREST_FAR_M,
      interestFarDivisor: e.INTEREST_FAR_DIVISOR,
      blipIntervalMs: e.BLIP_INTERVAL_MS,
    },
    economy: { startingCash: e.STARTING_CASH, startingBank: e.STARTING_BANK },
    rateLimits: { authIp: e.RL_AUTH_IP, authAccount: e.RL_AUTH_ACCOUNT, connectIp: e.RL_CONNECT_IP, rpcAccount: e.RL_RPC_ACCOUNT },
  };
}
