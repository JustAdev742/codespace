/**
 * Interest management: a uniform spatial grid over the world's ground plane.
 *
 * Each snapshot tick the session re-inserts every player (and vehicle) into a grid, then asks
 * it, per recipient, for the entities within INTEREST_FAR_M. The session then sorts them:
 *
 *   distance <= INTEREST_NEAR_M   replicated in every snapshot (full rate, 20 Hz)
 *   distance <= INTEREST_FAR_M    replicated every INTEREST_FAR_DIVISOR-th snapshot (5 Hz);
 *                                 in between, the entity's last sent state is repeated, which
 *                                 costs no bytes in the delta encoding
 *   further                       culled: removed from the client's view (the map still
 *                                 shows everyone through the 0.5 Hz Blips message)
 *
 * The grid is dense (cols x rows heads over the world bounds) with intrusive linked lists, so
 * insert and query allocate nothing. Only the cells touched since the last clear are reset.
 */

export interface GroundBounds {
  minX: number;
  maxX: number;
  minZ: number;
  maxZ: number;
}

export class InterestGrid {
  readonly cols: number;
  readonly rows: number;
  readonly #head: Int32Array;
  #next: Int32Array;
  #xs: Float64Array;
  #zs: Float64Array;
  readonly #touched: Int32Array;
  #touchedCount = 0;
  #count = 0;

  constructor(
    readonly bounds: GroundBounds,
    readonly cellSize: number,
    capacity = 64,
  ) {
    if (!(cellSize > 0)) throw new Error('[interest] cell size must be positive');
    this.cols = Math.max(1, Math.ceil((bounds.maxX - bounds.minX) / cellSize));
    this.rows = Math.max(1, Math.ceil((bounds.maxZ - bounds.minZ) / cellSize));
    this.#head = new Int32Array(this.cols * this.rows).fill(-1);
    this.#touched = new Int32Array(this.cols * this.rows);
    this.#next = new Int32Array(capacity);
    this.#xs = new Float64Array(capacity);
    this.#zs = new Float64Array(capacity);
  }

  /** Number of entries inserted since the last clear. */
  get count(): number {
    return this.#count;
  }

  clear(): void {
    for (let i = 0; i < this.#touchedCount; i++) this.#head[this.#touched[i]!] = -1;
    this.#touchedCount = 0;
    this.#count = 0;
  }

  /** Insert entry `slot` (a caller-defined dense index) at (x, z). Each slot at most once per clear. */
  insert(slot: number, x: number, z: number): void {
    if (slot >= this.#next.length) this.#grow(Math.max(slot + 1, this.#next.length * 2));
    const c = this.#cell(x, z);
    if (this.#head[c] === -1) this.#touched[this.#touchedCount++] = c;
    this.#next[slot] = this.#head[c]!;
    this.#head[c] = slot;
    this.#xs[slot] = x;
    this.#zs[slot] = z;
    this.#count++;
  }

  /**
   * Write into `out` the slots within `radius` of (x, z) (exact distance test) and return how
   * many were written. `out` must be large enough for every inserted entry.
   */
  query(x: number, z: number, radius: number, out: Int32Array): number {
    const b = this.bounds;
    const cs = this.cellSize;
    const cx0 = clampInt(Math.floor((x - radius - b.minX) / cs), 0, this.cols - 1);
    const cx1 = clampInt(Math.floor((x + radius - b.minX) / cs), 0, this.cols - 1);
    const cz0 = clampInt(Math.floor((z - radius - b.minZ) / cs), 0, this.rows - 1);
    const cz1 = clampInt(Math.floor((z + radius - b.minZ) / cs), 0, this.rows - 1);
    const r2 = radius * radius;
    let n = 0;
    for (let cz = cz0; cz <= cz1; cz++) {
      for (let cx = cx0; cx <= cx1; cx++) {
        for (let s = this.#head[cz * this.cols + cx]!; s !== -1; s = this.#next[s]!) {
          const dx = this.#xs[s]! - x;
          const dz = this.#zs[s]! - z;
          if (dx * dx + dz * dz <= r2) out[n++] = s;
        }
      }
    }
    return n;
  }

  #cell(x: number, z: number): number {
    const b = this.bounds;
    const cx = clampInt(Math.floor((x - b.minX) / this.cellSize), 0, this.cols - 1);
    const cz = clampInt(Math.floor((z - b.minZ) / this.cellSize), 0, this.rows - 1);
    return cz * this.cols + cx;
  }

  #grow(n: number): void {
    const next = new Int32Array(n);
    next.set(this.#next);
    this.#next = next;
    const xs = new Float64Array(n);
    xs.set(this.#xs);
    this.#xs = xs;
    const zs = new Float64Array(n);
    zs.set(this.#zs);
    this.#zs = zs;
  }
}

function clampInt(v: number, lo: number, hi: number): number {
  return v < lo ? lo : v > hi ? hi : v;
}

/** In-place ascending insertion sort of a[0..n) (n is small: the entities around one player). */
export function sortAscending(a: Int32Array, n: number): void {
  for (let i = 1; i < n; i++) {
    const v = a[i]!;
    let j = i - 1;
    while (j >= 0 && a[j]! > v) {
      a[j + 1] = a[j]!;
      j--;
    }
    a[j + 1] = v;
  }
}
