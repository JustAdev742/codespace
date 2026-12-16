import { createHash } from 'node:crypto';
import { Redis } from 'ioredis';
import type { ServerConfig } from '../config';
import type { Log } from '../log';

/**
 * Redis connection for the shared, ephemeral cross-process state: presence, the session
 * registry used by matchmaking, invites, rate-limit buckets and reconnect tokens. Nothing
 * durable lives in Redis (it runs without persistence); losing it loses no player data.
 *
 * Degraded mode: commands fail fast while Redis is unreachable (no offline queue, 1 s
 * command timeout) and every Redis-backed service falls back to an in-process
 * implementation, so a single server keeps working (auth, play) with process-local
 * presence/matchmaking/limits. The link keeps reconnecting in the background; `available`
 * and `/health` report the state. Fallback state is not merged back when Redis returns.
 *
 * Keys are built with `key()` from the configured prefix (REDIS_KEY_PREFIX) so several
 * deployments or test runs can share one Redis.
 */

export class RedisLink {
  readonly client: Redis;
  readonly prefix: string;
  lastError: string | null = null;
  /** ms since epoch when the link last went down; null while up. */
  downSince: number | null = Date.now();
  #closing = false;
  #loggedDown = false;

  constructor(
    cfg: ServerConfig['redis'],
    private readonly log: Log,
  ) {
    this.prefix = cfg.keyPrefix;
    this.client = new Redis(cfg.url, {
      lazyConnect: true,
      enableOfflineQueue: false,
      maxRetriesPerRequest: 1,
      connectTimeout: 2_000,
      commandTimeout: 1_000,
      enableReadyCheck: true,
      // keep trying forever, backing off to one attempt every 5 s
      retryStrategy: (times) => (this.#closing ? null : Math.min(250 * times, 5_000)),
    });
    this.client.on('ready', () => {
      if (this.downSince !== null) {
        this.log.info({ downForMs: this.#loggedDown ? Date.now() - this.downSince : undefined }, '[redis] connected');
      }
      this.downSince = null;
      this.#loggedDown = false;
      this.lastError = null;
    });
    this.client.on('error', (err: Error) => {
      this.lastError = err.message;
    });
    this.client.on('close', () => {
      if (this.#closing) return;
      if (this.downSince === null) this.downSince = Date.now();
      if (!this.#loggedDown) {
        this.#loggedDown = true;
        this.log.warn({ err: this.lastError }, '[redis] unavailable: using process-local fallbacks until it returns');
      }
    });
  }

  /**
   * Start connecting. Resolves true once ready, false if not ready within `timeoutMs`
   * (the link keeps retrying in the background either way).
   */
  async connect(timeoutMs = 2_000): Promise<boolean> {
    if (this.client.status === 'ready') return true;
    if (this.client.status === 'wait') this.client.connect().catch(() => undefined);
    return new Promise<boolean>((resolve) => {
      const done = (ok: boolean) => {
        clearTimeout(timer);
        this.client.off('ready', onReady);
        resolve(ok);
      };
      const onReady = () => done(true);
      const timer = setTimeout(() => done(this.client.status === 'ready'), timeoutMs);
      this.client.on('ready', onReady);
    });
  }

  get available(): boolean {
    return this.client.status === 'ready';
  }

  /** Prefixed key from parts: key('presence', 42) -> "isla:presence:42". */
  key(...parts: Array<string | number>): string {
    return this.prefix + parts.join(':');
  }

  /** Round-trip latency in ms, or null when unavailable. */
  async ping(): Promise<number | null> {
    if (!this.available) return null;
    const t0 = performance.now();
    try {
      await this.client.ping();
      return Math.round((performance.now() - t0) * 100) / 100;
    } catch {
      return null;
    }
  }

  /** Delete every key starting with `prefix` (tests and admin cleanup). Returns the count. */
  async deleteByPrefix(prefix: string): Promise<number> {
    if (!/^[A-Za-z0-9_:.-]+$/.test(prefix)) throw new Error('[redis] refusing a prefix with glob characters');
    let cursor = '0';
    let n = 0;
    do {
      const [next, keys] = await this.client.scan(cursor, 'MATCH', `${prefix}*`, 'COUNT', 500);
      cursor = next;
      if (keys.length) n += await this.client.unlink(...keys);
    } while (cursor !== '0');
    return n;
  }

  async close(): Promise<void> {
    this.#closing = true;
    if (this.client.status === 'end') return;
    try {
      if (this.client.status === 'ready') await this.client.quit();
      else this.client.disconnect();
    } catch {
      this.client.disconnect();
    }
  }
}

/**
 * A Lua script run with EVALSHA, falling back to EVAL when the server does not have it
 * cached (first use, or after a Redis restart).
 */
export class LuaScript {
  readonly sha: string;

  constructor(readonly source: string) {
    this.sha = createHash('sha1').update(source).digest('hex');
  }

  async run(client: Redis, keys: readonly string[], args: ReadonlyArray<string | number>): Promise<unknown> {
    try {
      return await client.evalsha(this.sha, keys.length, ...keys, ...args);
    } catch (err) {
      if (!(err instanceof Error) || !err.message.startsWith('NOSCRIPT')) throw err;
      return client.eval(this.source, keys.length, ...keys, ...args);
    }
  }
}
