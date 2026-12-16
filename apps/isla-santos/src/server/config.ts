import { randomBytes } from 'node:crypto';
import { existsSync } from 'node:fs';
import { hostname } from 'node:os';
import { z } from 'zod';

/**
 * Server configuration, read from the environment (and `.env`, see loadDotEnv) and validated
 * with zod at startup. Every variable is documented in .env.example. Invalid configuration
 * stops the process with a readable list of problems instead of failing later.
 *
 * Empty values (`KEY=` in .env) count as unset, so the defaults below apply to them.
 */

const bool = z
  .string()
  .transform((s) => s.trim().toLowerCase())
  .pipe(z.enum(['true', 'false', '1', '0', 'yes', 'no']))
  .transform((s) => s === 'true' || s === '1' || s === 'yes');

const int = (min: number, max: number) => z.coerce.number().int().min(min).max(max);

/** Lowercase SQL identifier (database, role or schema name). */
const sqlIdent = z.string().regex(/^[a-z_][a-z0-9_]{0,62}$/, 'expected a lowercase SQL identifier');

/** "<burst>/<refill per minute>" token bucket spec. */
const bucket = z
  .string()
  .regex(/^\d{1,6}\/\d{1,7}$/, 'expected "<burst>/<perMinute>"')
  .transform((s, ctx) => {
    const [burst, perMinute] = s.split('/').map(Number) as [number, number];
    if (burst < 1 || perMinute < 1) ctx.addIssue({ code: 'custom', message: 'burst and perMinute must be >= 1' });
    return { burst, perMinute };
  });
export interface BucketSpec {
  burst: number;
  perMinute: number;
}

const EnvSchema = z.object({
  NODE_ENV: z.enum(['development', 'production', 'test']).default('development'),
  LOG_LEVEL: z.enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent']).default('info'),
  SERVER_HOST: z.string().default('0.0.0.0'),
  SERVER_PORT: int(0, 65535).default(8787),
  SERVER_PUBLIC_URL: z.url().optional(),
  SERVER_ID: z.string().regex(/^[A-Za-z0-9_.-]{1,64}$/).optional(),
  CORS_ORIGINS: z.string().default('http://localhost:5173'),
  TRUST_PROXY: bool.prefault('false'),
  METRICS_TOKEN: z.string().min(16, 'METRICS_TOKEN must be at least 16 characters').optional(),
  SHUTDOWN_GRACE_MS: int(100, 120_000).default(10_000),

  DB_HOST: z.string().default('127.0.0.1'),
  DB_PORT: int(1, 65535).default(5432),
  DB_NAME: sqlIdent.default('isla_santos'),
  DB_NAME_TEST: sqlIdent.default('isla_santos_test'),
  DB_USER: z.string().default('isla_santos'),
  DB_PASSWORD: z.string().optional(),
  DATABASE_URL: z.string().optional(),
  DB_SCHEMA: sqlIdent.optional(),
  DB_POOL_MAX: int(1, 200).default(10),
  DB_MIGRATE_ON_START: bool.prefault('true'),

  REDIS_URL: z.string().default('redis://127.0.0.1:6379/0'),
  REDIS_KEY_PREFIX: z.string().regex(/^[A-Za-z0-9_:.-]{0,64}$/).default('isla:'),

  TOKEN_SECRET: z.string().min(32, 'TOKEN_SECRET must be at least 32 characters').optional(),
  TOKEN_SECRET_PREVIOUS: z.string().min(32, 'TOKEN_SECRET_PREVIOUS must be at least 32 characters').optional(),
  ACCESS_TOKEN_TTL_S: int(30, 86_400).default(900),
  REFRESH_TOKEN_TTL_S: int(300, 31_536_000).default(2_592_000),
  GUEST_ACCOUNTS: bool.prefault('true'),
  RECONNECT_GRACE_S: int(1, 600).default(60),
  INVITE_TTL_S: int(10, 86_400).default(600),

  TICK_HZ: int(1, 120).default(30),
  SNAPSHOT_HZ: int(1, 120).default(20),
  SESSION_CAPACITY: int(1, 128).default(32),
  MAX_SESSIONS: int(1, 10_000).default(8),
  MAX_CONNECTIONS_PER_IP: int(1, 1_000_000).default(16),
  INTEREST_NEAR_M: z.coerce.number().positive().default(250),
  INTEREST_FAR_M: z.coerce.number().positive().default(900),
  INTEREST_FAR_DIVISOR: int(1, 60).default(4),
  BLIP_INTERVAL_MS: int(100, 60_000).default(2000),
  RESPAWN_DELAY_MS: int(0, 120_000).default(6000),
  AUTOSAVE_S: int(5, 3600).default(30),
  WORLD_COLLISION: z.enum(['map', 'terrain']).default('map'),
  WORLD_SEED: int(0, 2_147_483_647).default(1337),

  STARTING_CASH: int(0, 1_000_000_000).default(2500),
  STARTING_BANK: int(0, 1_000_000_000).default(12500),

  RL_AUTH_IP: bucket.prefault('20/30'),
  RL_AUTH_ACCOUNT: bucket.prefault('8/10'),
  RL_AUTH_ACCOUNT_GLOBAL: bucket.prefault('30/20'),
  RL_GUEST_IP: bucket.prefault('5/3'),
  RL_CONNECT_IP: bucket.prefault('30/60'),
  RL_RPC_ACCOUNT: bucket.prefault('40/240'),
  RL_JOIN_ACCOUNT: bucket.prefault('12/30'),
  RL_SESSION_CREATE: bucket.prefault('6/6'),
  RL_JOIN_CODE: bucket.prefault('10/10'),
});

export type NodeEnv = 'development' | 'production' | 'test';

export interface ServerConfig {
  env: NodeEnv;
  logLevel: string;
  host: string;
  port: number;
  publicUrl: string | null;
  serverId: string;
  corsOrigins: string[];
  /** Take the client IP from X-Forwarded-For (only behind a trusted reverse proxy). */
  trustProxy: boolean;
  /** Bearer token required by GET /metrics; null = open (development). */
  metricsToken: string | null;
  shutdownGraceMs: number;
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
  auth: {
    tokenSecret: string;
    /** Still accepted for verification during a key rotation; never used to sign. */
    previousTokenSecret: string | null;
    tokenSecretEphemeral: boolean;
    accessTtlS: number;
    refreshTtlS: number;
    guestAccounts: boolean;
  };
  game: {
    tickHz: number;
    snapshotHz: number;
    sessionCapacity: number;
    maxSessions: number;
    /**
     * Simultaneous WebSocket connections one client IP may hold on this process (open or
     * still upgrading). Behind a reverse proxy this needs TRUST_PROXY, like the rate limits.
     */
    maxConnectionsPerIp: number;
    reconnectGraceS: number;
    inviteTtlS: number;
    interestNearM: number;
    interestFarM: number;
    interestFarDivisor: number;
    blipIntervalMs: number;
    /** Dead players respawn automatically after this long (ms). */
    respawnDelayMs: number;
    /** Position, vitals and rounds fired are saved at least this often (s). */
    autosaveS: number;
    /** Static collision the movement validator uses: map bounds + water, or the procedural terrain. */
    worldCollision: 'map' | 'terrain';
    /** Seed of the procedural terrain; must match the client's (WORLD_COLLISION=terrain). */
    worldSeed: number;
  };
  economy: { startingCash: number; startingBank: number };
  rateLimits: {
    authIp: BucketSpec;
    /** Password logins per (username, client IP): one IP cannot lock a player out elsewhere. */
    authAccount: BucketSpec;
    /** Password logins per username from all IPs together (bounds distributed guessing). */
    authAccountGlobal: BucketSpec;
    guestIp: BucketSpec;
    connectIp: BucketSpec;
    rpcAccount: BucketSpec;
    /** Every Join per account (each one is several database and Redis round trips). */
    joinAccount: BucketSpec;
    /** Join { mode: 'create' } per account (each one takes a session slot). */
    sessionCreate: BucketSpec;
    /** Join { mode: 'code' } per account and per IP (private codes cannot be enumerated). */
    joinCode: BucketSpec;
  };
}

export class ConfigError extends Error {
  constructor(readonly problems: string[]) {
    super(`Invalid server configuration:\n  - ${problems.join('\n  - ')}`);
    this.name = 'ConfigError';
  }
}

/** Load `.env` (if present) into process.env. Variables already set in the environment win. */
export function loadDotEnv(path = '.env'): boolean {
  if (!existsSync(path)) return false;
  process.loadEnvFile(path);
  return true;
}

/** Drop unset and blank values so schema defaults apply to `KEY=` lines. */
function withoutBlanks(env: NodeJS.ProcessEnv): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(env)) if (v !== undefined && v.trim() !== '') out[k] = v;
  return out;
}

export function loadConfig(env: NodeJS.ProcessEnv = process.env): ServerConfig {
  const parsed = EnvSchema.safeParse(withoutBlanks(env));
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
  if (e.TOKEN_SECRET && e.TOKEN_SECRET_PREVIOUS === e.TOKEN_SECRET) problems.push('TOKEN_SECRET_PREVIOUS must differ from TOKEN_SECRET');
  if (e.SNAPSHOT_HZ > e.TICK_HZ) problems.push('SNAPSHOT_HZ cannot exceed TICK_HZ');
  if (e.INTEREST_FAR_M <= e.INTEREST_NEAR_M) problems.push('INTEREST_FAR_M must be greater than INTEREST_NEAR_M');
  if (problems.length) throw new ConfigError(problems);

  const serverId = e.SERVER_ID ?? `${hostname().replace(/[^A-Za-z0-9_.-]/g, '-').slice(0, 40)}-${process.pid}`;
  return {
    env: e.NODE_ENV,
    logLevel: e.LOG_LEVEL,
    host: e.SERVER_HOST,
    port: e.SERVER_PORT,
    publicUrl: e.SERVER_PUBLIC_URL ?? null,
    serverId,
    corsOrigins: e.CORS_ORIGINS.split(',').map((s) => s.trim()).filter(Boolean),
    trustProxy: e.TRUST_PROXY,
    metricsToken: e.METRICS_TOKEN ?? null,
    shutdownGraceMs: e.SHUTDOWN_GRACE_MS,
    db: {
      connectionString: e.DATABASE_URL ?? null,
      host: e.DB_HOST,
      port: e.DB_PORT,
      database: e.NODE_ENV === 'test' ? e.DB_NAME_TEST : e.DB_NAME,
      user: e.DB_USER,
      password: e.DB_PASSWORD,
      poolMax: e.DB_POOL_MAX,
      migrateOnStart: e.DB_MIGRATE_ON_START,
      schema: e.DB_SCHEMA ?? null,
    },
    redis: { url: e.REDIS_URL, keyPrefix: e.REDIS_KEY_PREFIX },
    auth: {
      tokenSecret: e.TOKEN_SECRET ?? randomBytes(32).toString('hex'),
      previousTokenSecret: e.TOKEN_SECRET_PREVIOUS ?? null,
      tokenSecretEphemeral: !e.TOKEN_SECRET,
      accessTtlS: e.ACCESS_TOKEN_TTL_S,
      refreshTtlS: e.REFRESH_TOKEN_TTL_S,
      guestAccounts: e.GUEST_ACCOUNTS,
    },
    game: {
      tickHz: e.TICK_HZ,
      snapshotHz: e.SNAPSHOT_HZ,
      sessionCapacity: e.SESSION_CAPACITY,
      maxSessions: e.MAX_SESSIONS,
      maxConnectionsPerIp: e.MAX_CONNECTIONS_PER_IP,
      reconnectGraceS: e.RECONNECT_GRACE_S,
      inviteTtlS: e.INVITE_TTL_S,
      interestNearM: e.INTEREST_NEAR_M,
      interestFarM: e.INTEREST_FAR_M,
      interestFarDivisor: e.INTEREST_FAR_DIVISOR,
      blipIntervalMs: e.BLIP_INTERVAL_MS,
      respawnDelayMs: e.RESPAWN_DELAY_MS,
      autosaveS: e.AUTOSAVE_S,
      worldCollision: e.WORLD_COLLISION,
      worldSeed: e.WORLD_SEED,
    },
    economy: { startingCash: e.STARTING_CASH, startingBank: e.STARTING_BANK },
    rateLimits: {
      authIp: e.RL_AUTH_IP,
      authAccount: e.RL_AUTH_ACCOUNT,
      authAccountGlobal: e.RL_AUTH_ACCOUNT_GLOBAL,
      guestIp: e.RL_GUEST_IP,
      connectIp: e.RL_CONNECT_IP,
      rpcAccount: e.RL_RPC_ACCOUNT,
      joinAccount: e.RL_JOIN_ACCOUNT,
      sessionCreate: e.RL_SESSION_CREATE,
      joinCode: e.RL_JOIN_CODE,
    },
  };
}
