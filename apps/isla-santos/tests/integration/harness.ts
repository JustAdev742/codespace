/**
 * Integration-test harness: a real server process-in-process (App: HTTP + WebSocket game
 * server + tick loop) on its own PostgreSQL schema and Redis key prefix, and helpers that sign
 * up guests over HTTP and connect headless GameClients over real WebSockets.
 *
 * Requires tools/dev-services.sh up; without PostgreSQL or Redis the suites skip with one
 * line on stderr (like the unit tests).
 */
import { App } from '../../src/server/app';
import type { ServerConfig } from '../../src/server/config';
import { saveCharacterState } from '../../src/server/db/repo/characters';
import type { GameServerOptions } from '../../src/server/game/gameServer';
import { silentLogger } from '../../src/server/log';
import { grant } from '../../src/server/testing/fixtures';
import { GameClient, createCharacter, guestLogin } from '../../src/server/testing/gameClient';
import { openTestDb, openTestRedis, type TestDb, type TestRedis } from '../../src/server/testing/testEnv';
import { WS_PATH } from '../../src/shared/net/protocol';

export interface TestPlayer {
  client: GameClient;
  token: string;
  accountId: string;
  username: string;
  characterId: string;
}

export interface TestServer {
  app: App;
  env: TestDb;
  http: string;
  ws: string;
  cfg: ServerConfig;
  /** Guest account + character; optionally money and a saved position (spawn point). */
  account(opts?: { cash?: number; bank?: number; at?: [number, number, number] }): Promise<Omit<TestPlayer, 'client'>>;
  /** account() + a connected client that said Hello. */
  player(opts?: { cash?: number; bank?: number; at?: [number, number, number] }): Promise<TestPlayer>;
  connect(): Promise<GameClient>;
  metrics(): Promise<any>;
  /** Make two accounts friends over the HTTP API. */
  befriend(a: { token: string; accountId: string }, b: { token: string; accountId: string; username: string }): Promise<void>;
  stop(): Promise<void>;
}

const FAST_SCRYPT = { N: 2 ** 12, r: 8, p: 1, keyLen: 32, saltLen: 16 };
const LIFTED = { burst: 100_000, perMinute: 1_000_000 };

/** Config overrides: rate limits are merged into the (lifted) test defaults, the rest replaces. */
export type ConfigOverrides = Partial<Omit<ServerConfig, 'rateLimits'>> & { rateLimits?: Partial<ServerConfig['rateLimits']> };

/**
 * Start a server on `port` (8791+, never the dev server's), or null when PostgreSQL/Redis are
 * not running. `game` overrides cfg.game (radii, grace...), `opts` the GameServer timers.
 */
export async function startServer(
  port: number,
  game: Partial<ServerConfig['game']> = {},
  opts: Omit<GameServerOptions, 'collision' | 'clock'> = {},
  extra: ConfigOverrides = {},
  clock?: () => number,
): Promise<TestServer | null> {
  const env = await openTestDb();
  if (!env) return null;
  const redis: TestRedis | null = await openTestRedis();
  if (!redis) {
    await env.drop();
    return null;
  }
  return serve(env, redis, port, game, opts, extra, clock, true);
}

export interface TestCluster {
  servers: TestServer[];
  stop(): Promise<void>;
}

/**
 * Several servers sharing ONE database schema and ONE Redis key prefix, like processes of a
 * cluster (each with its own server id and port), or null when PostgreSQL/Redis are down.
 */
export async function startCluster(
  ports: number[],
  game: Partial<ServerConfig['game']> = {},
  opts: Omit<GameServerOptions, 'collision' | 'clock'> = {},
): Promise<TestCluster | null> {
  const env = await openTestDb();
  if (!env) return null;
  const redis: TestRedis | null = await openTestRedis();
  if (!redis) {
    await env.drop();
    return null;
  }
  const servers: TestServer[] = [];
  for (const port of ports) servers.push(await serve(env, redis, port, game, opts, {}, undefined, false));
  return {
    servers,
    async stop() {
      for (const s of servers) await s.stop();
      await redis.drop();
      await env.drop();
    },
  };
}

async function serve(
  env: TestDb,
  redis: TestRedis,
  port: number,
  game: Partial<ServerConfig['game']>,
  opts: Omit<GameServerOptions, 'collision' | 'clock'>,
  extra: ConfigOverrides,
  clock: (() => number) | undefined,
  ownsServices: boolean,
): Promise<TestServer> {
  const { rateLimits: limits, ...rest } = extra;
  const cfg: ServerConfig = {
    ...env.cfg,
    host: '127.0.0.1',
    port,
    serverId: `it-${port}`,
    // each test server advertises its own address (not SERVER_PUBLIC_URL from .env)
    publicUrl: null,
    redis: redis.cfg.redis,
    corsOrigins: ['http://localhost:5173'],
    rateLimits: { ...env.cfg.rateLimits, authIp: LIFTED, guestIp: LIFTED, connectIp: LIFTED, sessionCreate: LIFTED, joinCode: LIFTED, joinAccount: LIFTED, ...limits },
    economy: { startingCash: 2_500, startingBank: 12_500 },
    ...rest,
    // tests create many short-lived sessions (empty ones linger 30 s): lift the per-process cap
    // every test client connects from 127.0.0.1
    game: { ...env.cfg.game, maxSessions: 64, maxConnectionsPerIp: 10_000, ...game },
  };
  const app = new App(cfg, silentLogger(), { scrypt: FAST_SCRYPT, heartbeatMs: 1_000, game: opts, clock });
  await app.start();
  const http = `http://127.0.0.1:${port}`;
  const ws = `ws://127.0.0.1:${port}${WS_PATH}`;
  const clients: GameClient[] = [];
  const server: TestServer = {
    app, env, http, ws, cfg,
    async account(o = {}) {
      const g = await guestLogin(http);
      const characterId = await createCharacter(http, g.token, 'Test Runner');
      if (o.cash || o.bank) await grant(env.db, characterId, o.cash ?? 0, o.bank ?? 0);
      if (o.at) await saveCharacterState(env.db, characterId, { position: { x: o.at[0], y: o.at[1], z: o.at[2], heading: 0 }, health: 100, armor: 0, sessionId: null });
      return { token: g.token, accountId: g.accountId, username: g.username, characterId };
    },
    async player(o = {}) {
      const a = await server.account(o);
      const client = await server.connect();
      await client.hello(a.token);
      return { ...a, client };
    },
    async connect() {
      const c = await GameClient.connect(ws);
      clients.push(c);
      return c;
    },
    async metrics() {
      const r = await fetch(`${http}/metrics`);
      return r.json();
    },
    async befriend(a, b) {
      const post = async (path: string, token: string, body: unknown) => {
        const r = await fetch(http + path, { method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` }, body: JSON.stringify(body) });
        if (!r.ok) throw new Error(`${path}: ${r.status} ${await r.text()}`);
      };
      await post('/friends/request', a.token, { username: b.username });
      await post('/friends/respond', b.token, { accountId: a.accountId, accept: true });
    },
    async stop() {
      for (const c of clients) c.drop();
      await app.stop('test');
      if (ownsServices) {
        await redis.drop();
        await env.drop();
      }
    },
  };
  return server;
}

export const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

/**
 * Walk `client` from its position toward (x, z) at `speed` m/s, sending a Move every
 * `intervalMs` (real time) for `durationMs`.
 */
export async function walk(
  client: GameClient,
  dir: { dx: number; dz: number },
  speed: number,
  durationMs: number,
  opts: { intervalMs?: number; mode?: 'onfoot' | 'vehicle'; vehicle?: boolean } = {},
): Promise<void> {
  const interval = opts.intervalMs ?? 50;
  const len = Math.hypot(dir.dx, dir.dz) || 1;
  const ux = dir.dx / len;
  const uz = dir.dz / len;
  const heading = Math.atan2(ux, -uz);
  const end = performance.now() + durationMs;
  let last = performance.now();
  while (performance.now() < end) {
    await sleep(interval);
    const now = performance.now();
    const dt = (now - last) / 1000;
    last = now;
    const p = client.pos;
    client.sendMove({
      x: p.x + ux * speed * dt, y: p.y, z: p.z + uz * speed * dt, heading, vx: ux * speed, vy: 0, vz: uz * speed,
      mode: opts.mode ?? 'onfoot', vehicle: opts.vehicle ? { heading, speed, throttle: 0.6 } : null,
    });
  }
}
