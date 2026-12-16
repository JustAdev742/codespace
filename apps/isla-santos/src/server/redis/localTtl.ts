/**
 * Process-local key/value map with per-entry expiry and a size cap: the fallback store the
 * Redis-backed services use while Redis is unavailable. Expired entries are dropped lazily
 * on access and by sweep(); when the cap is reached the oldest entries are evicted, so a
 * flood of distinct keys (e.g. rate-limit buckets for spoofed IPs) cannot exhaust memory.
 */
export class LocalTtlMap<V> {
  readonly #m = new Map<string, { v: V; exp: number }>();

  constructor(
    private readonly maxEntries = 100_000,
    private readonly clock: () => number = Date.now,
  ) {}

  get(key: string): V | undefined {
    const e = this.#m.get(key);
    if (!e) return undefined;
    if (e.exp <= this.clock()) {
      this.#m.delete(key);
      return undefined;
    }
    return e.v;
  }

  set(key: string, value: V, ttlMs: number): void {
    if (!this.#m.has(key) && this.#m.size >= this.maxEntries) {
      this.sweep();
      // still full: evict the oldest tenth (Map iterates in insertion order)
      if (this.#m.size >= this.maxEntries) {
        let n = Math.ceil(this.maxEntries / 10);
        for (const k of this.#m.keys()) {
          this.#m.delete(k);
          if (--n <= 0) break;
        }
      }
    }
    this.#m.delete(key);
    this.#m.set(key, { v: value, exp: this.clock() + ttlMs });
  }

  delete(key: string): boolean {
    return this.#m.delete(key);
  }

  /** Remove and return a value (atomic within the process). */
  take(key: string): V | undefined {
    const v = this.get(key);
    if (v !== undefined) this.#m.delete(key);
    return v;
  }

  values(): V[] {
    const now = this.clock();
    const out: V[] = [];
    for (const [k, e] of this.#m) {
      if (e.exp <= now) this.#m.delete(k);
      else out.push(e.v);
    }
    return out;
  }

  sweep(): number {
    const now = this.clock();
    let n = 0;
    for (const [k, e] of this.#m) {
      if (e.exp <= now) {
        this.#m.delete(k);
        n++;
      }
    }
    return n;
  }

  get size(): number {
    return this.#m.size;
  }
}
