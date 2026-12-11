// In-memory rate limits. One server process owns all state (as it does for
// rooms), so counters here are exact. Memory is bounded: each limiter holds at
// most `maxKeys` entries and sweeps expired ones.

/** At most `limit` hits per `windowMs` per key (fixed window). */
export class WindowLimiter {
  private hits = new Map<string, { n: number; resetAt: number }>();

  constructor(
    readonly limit: number,
    readonly windowMs: number,
    private maxKeys = 50_000,
  ) {}

  /** Counts a hit. Returns 0 if it is allowed, otherwise the milliseconds until the window reopens. */
  take(key: string, now: number): number {
    const e = this.hits.get(key);
    if (!e || e.resetAt <= now) {
      if (this.hits.size >= this.maxKeys) this.sweep(now);
      if (this.hits.size >= this.maxKeys) return this.windowMs; // table full of live keys: refuse rather than grow
      this.hits.set(key, { n: 1, resetAt: now + this.windowMs });
      return 0;
    }
    if (e.n >= this.limit) return e.resetAt - now;
    e.n += 1;
    return 0;
  }

  sweep(now: number) {
    for (const [k, e] of this.hits) if (e.resetAt <= now) this.hits.delete(k);
  }
}

/**
 * Counts failures per key and locks the key out once it reaches `limit` inside
 * `windowMs`. A success clears the count. Keys are counted whether or not the
 * thing they name exists, so a lockout reveals nothing about which usernames do.
 */
export class FailureLock {
  private fails = new Map<string, { n: number; first: number; lockedUntil: number }>();

  constructor(
    readonly limit: number,
    readonly windowMs: number,
    readonly lockMs: number,
    private maxKeys = 50_000,
  ) {}

  /** Milliseconds left on a lockout, or 0. */
  locked(key: string, now: number): number {
    const e = this.fails.get(key);
    return e && e.lockedUntil > now ? e.lockedUntil - now : 0;
  }

  fail(key: string, now: number) {
    let e = this.fails.get(key);
    if (!e || (e.lockedUntil <= now && now - e.first > this.windowMs)) {
      if (this.fails.size >= this.maxKeys) this.sweep(now);
      if (this.fails.size >= this.maxKeys) return;
      e = { n: 0, first: now, lockedUntil: 0 };
      this.fails.set(key, e);
    }
    e.n += 1;
    if (e.n >= this.limit) {
      e.lockedUntil = now + this.lockMs;
      e.n = 0;
      e.first = now;
    }
  }

  clear(key: string) {
    this.fails.delete(key);
  }

  sweep(now: number) {
    for (const [k, e] of this.fails) if (e.lockedUntil <= now && now - e.first > this.windowMs) this.fails.delete(k);
  }
}
