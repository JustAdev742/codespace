import type { AddressInfo } from 'node:net';
import { monitorEventLoopDelay, type IntervalHistogram } from 'node:perf_hooks';
import { PROTOCOL_VERSION, WS_PATH } from '../shared/net/protocol';
import { AuthService } from './auth/authService';
import type { ScryptParams } from './auth/password';
import type { ServerConfig } from './config';
import { Db } from './db/db';
import { migrate, migrationStatus } from './db/migrate';
import { purgeExpiredRefreshTokens } from './db/repo/authSessions';
import { purgeRpcResults } from './db/repo/rpcResults';
import { createCollisionProvider, type WorldCollisionProvider } from './game/collision';
import { GameServer, type GameServerOptions } from './game/gameServer';
import { TickLoop, type GameHost } from './game/loop';
import { registerRoutes } from './http/api';
import { HttpApi } from './http/http';
import type { Log } from './log';
import { ServerMetrics } from './metrics';
import { InviteStore } from './redis/invites';
import { PresenceStore } from './redis/presence';
import { RateLimiter } from './redis/rateLimit';
import { ReconnectTokens } from './redis/reconnect';
import { RedisLink } from './redis/redis';
import { SessionRegistry } from './redis/sessionRegistry';
import { AdmissionTickets } from './redis/tickets';
import { CharacterService } from './services/characters';
import { Economy } from './services/economy';
import { FriendService } from './services/friends';
import { MissionService } from './services/missions';
import type { HealthReport, MetricsReport } from './status';

/**
 * Composition root of one server process: builds the database pool, the Redis link and every
 * service on top of them, the HTTP API, the real-time GameServer (WebSocket on WS_PATH of the
 * same HTTP server) and the simulation loop that ticks it, and owns the process lifecycle.
 *
 * start(): wait for PostgreSQL (up to dbWaitMs), apply or verify migrations, connect Redis
 * (non-fatal: the server runs degraded without it), listen, start the tick loop and the
 * periodic jobs (server heartbeat for the cross-process registry every 5 s, housekeeping
 * every 60 s).
 *
 * stop(): graceful shutdown. /health turns to "draining" (503) at once, the server leaves
 * the registry so matchmaking stops sending players, the game host drains, in-flight HTTP
 * requests finish (idle keep-alive sockets are closed; stragglers are cut after
 * SHUTDOWN_GRACE_MS), then Redis and the PostgreSQL pool close. Idempotent.
 */

export type AppState = 'created' | 'starting' | 'running' | 'draining' | 'stopped';

export interface AppOptions {
  clock?: () => number;
  /** Password hashing cost (tests use a cheaper one). */
  scrypt?: ScryptParams;
  /**
   * Replace the game layer (tests of the HTTP shell). Default: the real-time GameServer on
   * WS_PATH of the same HTTP server.
   */
  host?: GameHost;
  /** Static world collision for movement validation (default: WORLD_COLLISION / WORLD_SEED). */
  collision?: WorldCollisionProvider;
  /** Tuning of the default GameServer (tests use short timers). */
  game?: Omit<GameServerOptions, 'collision' | 'clock'>;
  /** How long start() waits for PostgreSQL before giving up (ms). */
  dbWaitMs?: number;
  /** How long start() waits for Redis before continuing degraded (ms). */
  redisWaitMs?: number;
  /** Interval of the registry heartbeat (ms). */
  heartbeatMs?: number;
}

const HEALTH_CACHE_MS = 1_000;
/** rpc_results rows (idempotency of non-ledger RPCs such as item.use) are kept this long. */
const RPC_RESULT_RETENTION_MS = 24 * 3600 * 1000;
/** Sampling interval of the event-loop delay histogram; its samples include it, so it is subtracted. */
const ELD_RESOLUTION_MS = 10;

export class App {
  readonly db: Db;
  readonly redis: RedisLink;
  readonly limiter: RateLimiter;
  readonly presence: PresenceStore;
  readonly registry: SessionRegistry;
  readonly invites: InviteStore;
  readonly reconnect: ReconnectTokens;
  readonly tickets: AdmissionTickets;
  readonly auth: AuthService;
  readonly characters: CharacterService;
  readonly economy: Economy;
  readonly missions: MissionService;
  readonly friends: FriendService;
  readonly metrics: ServerMetrics;
  readonly http: HttpApi;
  readonly host: GameHost;
  /** The real-time game server (null when a custom host was given). */
  readonly game: GameServer | null;
  readonly loop: TickLoop;
  readonly startedAt: number;
  #state: AppState = 'created';
  #stopping: Promise<void> | null = null;
  #timers: NodeJS.Timeout[] = [];
  #eld: IntervalHistogram = monitorEventLoopDelay({ resolution: ELD_RESOLUTION_MS });
  #pings: { at: number; value: Promise<[number | null, number | null]> } | null = null;
  #address: AddressInfo | null = null;
  #beat: Promise<void> = Promise.resolve();
  readonly #clock: () => number;
  readonly #opts: AppOptions;

  constructor(
    readonly cfg: ServerConfig,
    readonly log: Log,
    opts: AppOptions = {},
  ) {
    this.#opts = opts;
    this.#clock = opts.clock ?? Date.now;
    this.startedAt = this.#clock();
    this.db = new Db(cfg.db, log.child({ mod: 'db' }));
    this.redis = new RedisLink(cfg.redis, log.child({ mod: 'redis' }));
    const rlog = log.child({ mod: 'redis' });
    this.limiter = new RateLimiter(this.redis, rlog, this.#clock);
    this.presence = new PresenceStore(this.redis, rlog);
    this.registry = new SessionRegistry(this.redis, rlog, 15, 20_000, this.#clock);
    this.invites = new InviteStore(this.redis, rlog, cfg.game.inviteTtlS, this.#clock);
    this.reconnect = new ReconnectTokens(this.redis, rlog, cfg.game.reconnectGraceS);
    this.tickets = new AdmissionTickets(this.redis, rlog);
    this.auth = new AuthService(this.db, cfg, this.limiter, log.child({ mod: 'auth' }), this.#clock, { scrypt: opts.scrypt });
    this.characters = new CharacterService(this.db, cfg.economy, log.child({ mod: 'characters' }));
    this.economy = new Economy(this.db, log.child({ mod: 'economy' }), this.#clock);
    this.missions = new MissionService(this.db, log.child({ mod: 'missions' }), this.#clock);
    this.friends = new FriendService(this.db, this.presence, log.child({ mod: 'friends' }));
    this.metrics = new ServerMetrics(cfg.game.tickHz);
    this.game = opts.host
      ? null
      : new GameServer(
          {
            cfg, log: log.child({ mod: 'game' }), db: this.db, metrics: this.metrics, auth: this.auth, characters: this.characters, economy: this.economy,
            missions: this.missions, limiter: this.limiter, presence: this.presence, registry: this.registry, invites: this.invites,
            reconnect: this.reconnect, tickets: this.tickets, publicUrl: () => this.publicUrl,
          },
          {
            ...opts.game,
            collision: opts.collision ?? createCollisionProvider(cfg.game.worldCollision, cfg.game.worldSeed),
            clock: this.#clock,
            respawnDelayMs: opts.game?.respawnDelayMs ?? cfg.game.respawnDelayMs,
            autosaveMs: opts.game?.autosaveMs ?? cfg.game.autosaveS * 1000,
          },
        );
    this.host = opts.host ?? this.game!;
    this.loop = new TickLoop(cfg.game.tickHz, this.host, this.metrics, log.child({ mod: 'loop' }));
    this.http = new HttpApi({ corsOrigins: cfg.corsOrigins, trustProxy: cfg.trustProxy, log: log.child({ mod: 'http' }) });
    this.game?.attach(this.http.server);
    registerRoutes(this.http, {
      cfg, auth: this.auth, characters: this.characters, economy: this.economy, missions: this.missions, friends: this.friends, limiter: this.limiter,
      registry: this.registry, health: () => this.health(), metrics: () => this.metricsReport(),
    });
  }

  get state(): AppState {
    return this.#state;
  }

  get address(): AddressInfo | null {
    return this.#address;
  }

  /** WebSocket URL other processes hand to players joining a session hosted here. */
  get publicUrl(): string {
    if (this.cfg.publicUrl) return this.cfg.publicUrl;
    const host = this.cfg.host === '0.0.0.0' || this.cfg.host === '::' ? '127.0.0.1' : this.cfg.host;
    return `ws://${host}:${this.#address?.port ?? this.cfg.port}${WS_PATH}`;
  }

  async start(): Promise<AddressInfo> {
    if (this.#state !== 'created') throw new Error(`[server] cannot start from state ${this.#state}`);
    this.#state = 'starting';
    const t0 = performance.now();
    await this.#waitForDb(this.#opts.dbWaitMs ?? 30_000);
    if (this.cfg.db.migrateOnStart) {
      await migrate(this.db, this.log.child({ mod: 'migrate' }));
    } else {
      const off = (await migrationStatus(this.db)).filter((m) => m.state !== 'applied');
      if (off.length) {
        throw new Error(`[server] database schema is not current (${off.map((m) => `${m.name}: ${m.state}`).join(', ')}); run the migrations`);
      }
    }
    const redisUp = await this.redis.connect(this.#opts.redisWaitMs ?? 2_000);
    if (!redisUp) {
      this.log.warn({ url: redactUrl(this.cfg.redis.url) }, '[server] Redis unreachable: starting degraded (process-local rate limits, presence, invites and registry)');
    }
    this.#address = await this.http.listen(this.cfg.port, this.cfg.host);
    this.#eld.enable();
    this.loop.start();
    this.metrics.sampleCpu();
    void this.#heartbeat();
    void this.housekeeping();
    this.#every(this.#opts.heartbeatMs ?? 5_000, () => this.#heartbeat());
    this.#every(60_000, () => this.housekeeping());
    this.#state = 'running';
    if (this.cfg.auth.tokenSecretEphemeral) {
      this.log.warn('[server] TOKEN_SECRET not set: using a random per-process key (tokens die with this process; never do this in production)');
    }
    if (this.cfg.env === 'production' && !this.cfg.metricsToken) this.log.warn('[server] METRICS_TOKEN not set: /metrics is refused (403) until it is');
    this.log.info(
      { port: this.#address.port, redis: redisUp ? 'up' : 'down', startupMs: Math.round(performance.now() - t0), tickHz: this.cfg.game.tickHz },
      '[server] ready',
    );
    return this.#address;
  }

  /** Graceful shutdown (see module comment). Safe to call more than once. */
  stop(reason = 'shutdown'): Promise<void> {
    this.#stopping ??= this.#stop(reason);
    return this.#stopping;
  }

  async #stop(reason: string): Promise<void> {
    const wasRunning = this.#state === 'running' || this.#state === 'starting';
    this.#state = 'draining';
    const t0 = performance.now();
    this.log.info({ reason }, '[server] draining');
    for (const t of this.#timers) clearInterval(t);
    this.#timers = [];
    if (wasRunning) {
      await this.#beat; // a heartbeat still in flight must not re-add us after the removal
      await this.registry.removeServer(this.cfg.serverId);
      try {
        await this.host.drain(reason);
      } catch (err) {
        this.log.error({ err }, '[server] game host drain failed');
      }
    }
    await this.http.close(this.cfg.shutdownGraceMs);
    this.loop.stop();
    this.#eld.disable();
    await this.redis.close();
    await this.db.close();
    this.#state = 'stopped';
    this.log.info({ reason, ms: Math.round(performance.now() - t0) }, '[server] stopped');
  }

  async health(): Promise<HealthReport> {
    const [dbMs, redisMs] = await this.#cachedPings();
    const draining = this.#state === 'draining' || this.#state === 'stopped';
    const degraded: string[] = [];
    if (dbMs === null) degraded.push('PostgreSQL unreachable: logins, characters and the economy are unavailable');
    if (redisMs === null) {
      degraded.push('Redis unreachable: rate limits, presence, invites and reconnect tokens are process-local; cross-server matchmaking is off');
    }
    const now = this.#clock();
    return {
      status: draining ? 'draining' : dbMs === null ? 'down' : redisMs === null ? 'degraded' : 'ok',
      serverId: this.cfg.serverId,
      protocol: PROTOCOL_VERSION,
      uptimeS: Math.round((now - this.startedAt) / 1000),
      sessions: this.host.sessionCount,
      players: this.host.playerCount,
      db: { status: dbMs === null ? 'down' : 'up', latencyMs: dbMs },
      redis: {
        status: redisMs === null ? 'down' : 'up',
        latencyMs: redisMs,
        mode: redisMs === null ? 'local-fallback' : 'shared',
        downForS: this.redis.downSince === null ? null : Math.round((Date.now() - this.redis.downSince) / 1000),
        lastError: redisMs === null ? this.redis.lastError : null,
      },
      degraded,
    };
  }

  async metricsReport(): Promise<MetricsReport> {
    const [dbMs, redisMs] = await this.#cachedPings();
    const m = this.metrics.snapshot();
    const cluster = await this.registry.clusterTotals();
    const ms = (ns: number) => Math.max(0, Math.round((ns / 1e6 - ELD_RESOLUTION_MS) * 100) / 100);
    return {
      serverId: this.cfg.serverId,
      at: new Date(this.#clock()).toISOString(),
      state: this.#state,
      sessions: { local: this.host.sessionCount, cluster: cluster?.sessions ?? null, max: this.cfg.game.maxSessions },
      players: { local: this.host.playerCount, cluster: cluster?.players ?? null, capacityPerSession: this.cfg.game.sessionCapacity },
      servers: cluster?.servers ?? null,
      tick: {
        hz: this.cfg.game.tickHz, p50Ms: m.tickMs.p50, p95Ms: m.tickMs.p95, p99Ms: m.tickMs.p99, meanMs: m.tickMs.mean,
        windowMaxMs: m.tickMs.windowMax, maxMs: m.tickMs.max,
        samples: m.tickMs.samples, ticks: m.ticks, late: m.lateTicks,
      },
      net: {
        bytesInPerSec: m.bytesInPerSec, bytesOutPerSec: m.bytesOutPerSec, msgsInPerSec: m.msgsInPerSec, msgsOutPerSec: m.msgsOutPerSec,
        bytesInTotal: m.bytesInTotal, bytesOutTotal: m.bytesOutTotal, connections: this.game?.connections.size ?? 0,
        upgradesRefused: m.upgradesRefused, slowConsumersCut: m.slowConsumersCut,
      },
      game: {
        snapshotMs: m.snapshotMs, snapshotsSent: m.snapshotsSent, snapshotsSkipped: m.snapshotsSkipped, movesAccepted: m.movesAccepted,
        movesRejected: m.movesRejected, protocolErrors: m.protocolErrors, shotsAccepted: m.shotsAccepted, shotsRejected: m.shotsRejected,
        rpcCalls: m.rpcCalls, rpcErrors: m.rpcErrors, chatMessages: m.chatMessages,
      },
      http: { ...this.http.counts },
      db: { status: dbMs === null ? 'down' : 'up', latencyMs: dbMs, pool: { ...this.db.poolStats(), max: this.cfg.db.poolMax }, txRetries: this.db.txRetries },
      redis: { status: redisMs === null ? 'down' : 'up', latencyMs: redisMs, mode: redisMs === null ? 'local-fallback' : 'shared' },
      auth: { ...this.auth.counts },
      rateLimit: { ...this.limiter.counts },
      process: {
        cpuPercent: m.cpuPercent, rssMb: m.memory.rssMb, heapUsedMb: m.memory.heapUsedMb, uptimeS: m.uptimeS,
        eventLoopDelayMs: { p50: ms(this.#eld.percentile(50)), p99: ms(this.#eld.percentile(99)), max: ms(this.#eld.max) },
        node: process.version,
      },
    };
  }

  /** DB and Redis round trips, shared by concurrent /health and /metrics calls for 1 s. */
  #cachedPings(): Promise<[number | null, number | null]> {
    const now = performance.now();
    if (!this.#pings || now - this.#pings.at > HEALTH_CACHE_MS) {
      this.#pings = { at: now, value: Promise.all([this.db.ping(), this.redis.ping()]) };
    }
    return this.#pings.value;
  }

  async #waitForDb(timeoutMs: number): Promise<void> {
    const deadline = performance.now() + timeoutMs;
    for (let attempt = 1; ; attempt++) {
      const ms = await this.db.ping();
      if (ms !== null) return;
      if (performance.now() > deadline) throw new Error(`[server] PostgreSQL unreachable after ${Math.round(timeoutMs / 1000)} s`);
      if (attempt === 1) this.log.warn('[server] waiting for PostgreSQL...');
      await new Promise((r) => setTimeout(r, Math.min(2_000, 250 * attempt)));
    }
  }

  #every(ms: number, fn: () => Promise<void>): void {
    const t = setInterval(() => void fn(), ms);
    t.unref();
    this.#timers.push(t);
  }

  /** Advertise this process in the cross-server registry (players, sessions, URL). */
  #heartbeat(): Promise<void> {
    this.metrics.sampleCpu();
    this.#beat = this.registry.publishServer({
      serverId: this.cfg.serverId, url: this.publicUrl, sessions: this.host.sessionCount, players: this.host.playerCount,
      maxSessions: this.cfg.game.maxSessions, startedAt: this.startedAt, draining: false,
    });
    return this.#beat;
  }

  /** Idempotent cleanup that any number of processes may run concurrently (every 60 s; tests call it directly). */
  async housekeeping(): Promise<void> {
    try {
      const purged = await purgeExpiredRefreshTokens(this.db, new Date(this.#clock()));
      const expired = await this.missions.expireStale();
      // idempotency records of non-ledger RPCs are for retries, not history (migration 0005)
      const rpcResults = await purgeRpcResults(this.db, new Date(this.#clock() - RPC_RESULT_RETENTION_MS));
      if (purged || expired || rpcResults) {
        this.log.info({ purgedRefreshTokens: purged, expiredMissionAttempts: expired, purgedRpcResults: rpcResults }, '[server] housekeeping');
      }
      this.#eld.reset();
    } catch (err) {
      this.log.warn({ err: err instanceof Error ? err.message : String(err) }, '[server] housekeeping failed');
    }
  }
}

/** Hide the password part of a connection URL for logs. */
export function redactUrl(url: string): string {
  try {
    const u = new URL(url);
    if (u.password) u.password = '***';
    return u.toString();
  } catch {
    return '[unparseable url]';
  }
}
