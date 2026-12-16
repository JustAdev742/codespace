import type { MetricsTick } from './metrics';

/**
 * Shapes of GET /health and GET /metrics (built by App, documented in docs/BACKEND.md).
 *
 * /health status:
 *   ok        PostgreSQL and Redis reachable                                   (HTTP 200)
 *   degraded  PostgreSQL reachable, Redis down: rate limits, presence, invites,
 *             reconnect tokens and the session registry run process-local      (HTTP 200)
 *   down      PostgreSQL unreachable: logins and persistence fail              (HTTP 503)
 *   draining  shutting down: take this process out of rotation                 (HTTP 503)
 */

export type HealthStatus = 'ok' | 'degraded' | 'down' | 'draining';

export interface HealthReport {
  status: HealthStatus;
  serverId: string;
  protocol: number;
  uptimeS: number;
  sessions: number;
  players: number;
  db: { status: 'up' | 'down'; latencyMs: number | null };
  redis: {
    status: 'up' | 'down';
    latencyMs: number | null;
    /** shared = cluster-wide state in Redis; local-fallback = this process only. */
    mode: 'shared' | 'local-fallback';
    downForS: number | null;
    lastError: string | null;
  };
  /** Human-readable consequences of the current degradation (empty when ok). */
  degraded: string[];
}

export interface MetricsReport {
  serverId: string;
  at: string;
  state: string;
  sessions: { local: number; cluster: number | null; max: number };
  players: { local: number; cluster: number | null; capacityPerSession: number };
  servers: number | null;
  /** Tick duration over the last 60 s (windowMaxMs: slowest in that window; maxMs: since start). */
  tick: {
    hz: number; p50Ms: number; p95Ms: number; p99Ms: number; meanMs: number; windowMaxMs: number; maxMs: number; samples: number; ticks: number; late: number;
  };
  net: Pick<MetricsTick, 'bytesInPerSec' | 'bytesOutPerSec' | 'msgsInPerSec' | 'msgsOutPerSec' | 'bytesInTotal' | 'bytesOutTotal'> & {
    /** Open WebSocket connections (in a session or not). */
    connections: number;
    /** WebSocket upgrades refused: too many sockets from one IP, or the per-IP connect rate. */
    upgradesRefused: number;
    /** Connections cut because they stopped reading (send buffer above 2 MiB). */
    slowConsumersCut: number;
  };
  /** Real-time layer counters since start (the load test reads these). */
  game: Pick<
    MetricsTick,
    | 'snapshotMs' | 'snapshotsSent' | 'snapshotsSkipped' | 'movesAccepted' | 'movesRejected' | 'protocolErrors' | 'shotsAccepted' | 'shotsRejected'
    | 'rpcCalls' | 'rpcErrors' | 'chatMessages'
  >;
  http: { requests: number; status4xx: number; status5xx: number; inFlight: number };
  db: { status: 'up' | 'down'; latencyMs: number | null; pool: { total: number; idle: number; waiting: number; max: number }; txRetries: number };
  redis: { status: 'up' | 'down'; latencyMs: number | null; mode: 'shared' | 'local-fallback' };
  auth: Record<string, number>;
  rateLimit: Record<string, number>;
  process: {
    cpuPercent: number;
    rssMb: number;
    heapUsedMb: number;
    uptimeS: number;
    eventLoopDelayMs: { p50: number; p99: number; max: number };
    node: string;
  };
}
