import type { BucketSpec } from '../config';
import { GameError, ErrorCode } from '../errors';
import type { Log } from '../log';
import { LocalTtlMap } from './localTtl';
import { LuaScript, type RedisLink } from './redis';

/**
 * Token-bucket rate limiting shared by every server process.
 *
 * A bucket holds up to `burst` tokens and refills at `perMinute` tokens per minute; each
 * request takes one (or `cost`) token. The bucket lives in a Redis hash and is updated by one
 * Lua script, atomically, using Redis's own clock (TIME), so all processes see the same
 * bucket and clock skew between servers does not matter. Keys expire once a bucket would be
 * full again.
 *
 * Scopes in use: auth:ip, auth:user, guest:ip (HTTP auth API), connect:ip (WebSocket
 * connections), rpc:account (economy/RPC calls).
 *
 * While Redis is unavailable the same algorithm runs on a process-local map: limits then
 * apply per process (N processes => up to N x the configured rate), which is weaker but
 * never fails open entirely and never locks everyone out.
 */

const TOKEN_BUCKET = new LuaScript(`
local cap = tonumber(ARGV[1])
local per_ms = tonumber(ARGV[2])
local cost = tonumber(ARGV[3])
local t = redis.call('TIME')
local now = tonumber(t[1]) * 1000 + math.floor(tonumber(t[2]) / 1000)
local data = redis.call('HMGET', KEYS[1], 'tokens', 'ts')
local tokens = tonumber(data[1])
local ts = tonumber(data[2])
if tokens == nil or ts == nil then
  tokens = cap
  ts = now
end
if now > ts then
  tokens = math.min(cap, tokens + (now - ts) * per_ms)
  ts = now
end
local allowed = 0
local retry = 0
if tokens >= cost then
  tokens = tokens - cost
  allowed = 1
else
  retry = math.ceil((cost - tokens) / per_ms)
end
redis.call('HSET', KEYS[1], 'tokens', tostring(tokens), 'ts', tostring(ts))
redis.call('PEXPIRE', KEYS[1], math.ceil((cap - tokens) / per_ms) + 1000)
return {allowed, math.floor(tokens), retry}
`);

export interface RateDecision {
  allowed: boolean;
  /** Whole tokens left after this request. */
  remaining: number;
  /** When refused: milliseconds until enough tokens have refilled. */
  retryAfterMs: number;
  backend: 'redis' | 'local';
}

interface LocalBucket {
  tokens: number;
  ts: number;
}

export class RateLimiter {
  readonly #local: LocalTtlMap<LocalBucket>;
  /** Decisions by backend and outcome since start (for /metrics). */
  readonly counts = { redisAllowed: 0, redisLimited: 0, localAllowed: 0, localLimited: 0, redisErrors: 0 };

  constructor(
    private readonly link: RedisLink | null,
    private readonly log: Log,
    private readonly clock: () => number = Date.now,
  ) {
    this.#local = new LocalTtlMap<LocalBucket>(100_000, clock);
  }

  async take(scope: string, id: string, spec: BucketSpec, cost = 1): Promise<RateDecision> {
    const perMs = spec.perMinute / 60_000;
    if (this.link?.available) {
      try {
        const r = (await TOKEN_BUCKET.run(this.link.client, [this.link.key('rl', scope, id)], [spec.burst, perMs, cost])) as [number, number, number];
        const allowed = r[0] === 1;
        if (allowed) this.counts.redisAllowed++;
        else this.counts.redisLimited++;
        return { allowed, remaining: r[1], retryAfterMs: r[2], backend: 'redis' };
      } catch (err) {
        this.counts.redisErrors++;
        this.log.debug({ err }, '[ratelimit] redis failed, using local bucket');
      }
    }
    return this.#takeLocal(`${scope}:${id}`, spec, perMs, cost);
  }

  /** take() that throws rate_limited (with retryAfterMs) when refused. */
  async enforce(scope: string, id: string, spec: BucketSpec, cost = 1): Promise<RateDecision> {
    const d = await this.take(scope, id, spec, cost);
    if (!d.allowed) throw new GameError(ErrorCode.RateLimited, 'too many requests, slow down', { retryAfterMs: d.retryAfterMs, scope });
    return d;
  }

  #takeLocal(key: string, spec: BucketSpec, perMs: number, cost: number): RateDecision {
    const now = this.clock();
    const b = this.#local.get(key) ?? { tokens: spec.burst, ts: now };
    if (now > b.ts) {
      b.tokens = Math.min(spec.burst, b.tokens + (now - b.ts) * perMs);
      b.ts = now;
    }
    let allowed = false;
    let retryAfterMs = 0;
    if (b.tokens >= cost) {
      b.tokens -= cost;
      allowed = true;
    } else {
      retryAfterMs = Math.ceil((cost - b.tokens) / perMs);
    }
    this.#local.set(key, b, Math.ceil((spec.burst - b.tokens) / perMs) + 1000);
    if (allowed) this.counts.localAllowed++;
    else this.counts.localLimited++;
    return { allowed, remaining: Math.floor(b.tokens), retryAfterMs, backend: 'local' };
  }
}
