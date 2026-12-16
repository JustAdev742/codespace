/**
 * Uniform-grid spatial index of 2-D line segments: the workhorse behind road crossing
 * detection, street deconfliction, nearestRoadPoint and terrain grading.
 *
 * Segments are stored in flat typed arrays (owner id + segment index + endpoints) and bucketed
 * into every grid cell their bounding box touches. Queries visit each segment once (a stamp
 * array de-duplicates segments spanning several cells) and allocate nothing.
 */

export interface NearestHit {
  /** Segment id (index into the grid's arrays). */
  seg: number;
  /** Squared distance to the query point. */
  d2: number;
  /** Parameter of the closest point on the segment (0..1). */
  t: number;
}

export class SegmentGrid {
  readonly cell: number;
  #ax: Float64Array;
  #az: Float64Array;
  #bx: Float64Array;
  #bz: Float64Array;
  #owner: Int32Array;
  #index: Int32Array;
  #n = 0;
  readonly #cells = new Map<number, number[]>();
  #stamp: Uint32Array;
  #query = 0;

  constructor(cell = 32, capacity = 1024) {
    this.cell = cell;
    this.#ax = new Float64Array(capacity);
    this.#az = new Float64Array(capacity);
    this.#bx = new Float64Array(capacity);
    this.#bz = new Float64Array(capacity);
    this.#owner = new Int32Array(capacity);
    this.#index = new Int32Array(capacity);
    this.#stamp = new Uint32Array(capacity);
  }

  get size(): number {
    return this.#n;
  }

  owner(seg: number): number {
    return this.#owner[seg]!;
  }

  index(seg: number): number {
    return this.#index[seg]!;
  }

  ax(seg: number): number {
    return this.#ax[seg]!;
  }

  az(seg: number): number {
    return this.#az[seg]!;
  }

  bx(seg: number): number {
    return this.#bx[seg]!;
  }

  bz(seg: number): number {
    return this.#bz[seg]!;
  }

  /** Add a segment; returns its id. */
  add(owner: number, index: number, ax: number, az: number, bx: number, bz: number): number {
    if (this.#n === this.#ax.length) this.#grow();
    const id = this.#n++;
    this.#ax[id] = ax;
    this.#az[id] = az;
    this.#bx[id] = bx;
    this.#bz[id] = bz;
    this.#owner[id] = owner;
    this.#index[id] = index;
    const c = this.cell;
    const x0 = Math.floor(Math.min(ax, bx) / c), x1 = Math.floor(Math.max(ax, bx) / c);
    const z0 = Math.floor(Math.min(az, bz) / c), z1 = Math.floor(Math.max(az, bz) / c);
    for (let iz = z0; iz <= z1; iz++) {
      for (let ix = x0; ix <= x1; ix++) {
        const k = key(ix, iz);
        let list = this.#cells.get(k);
        if (!list) {
          list = [];
          this.#cells.set(k, list);
        }
        list.push(id);
      }
    }
    return id;
  }

  /** Add every segment of a polyline given as separate x/z arrays or [x, z] pairs. */
  addPolyline(owner: number, pts: ReadonlyArray<readonly [number, number]>): void {
    for (let i = 0; i + 1 < pts.length; i++) this.add(owner, i, pts[i]![0], pts[i]![1], pts[i + 1]![0], pts[i + 1]![1]);
  }

  /** Visit every segment whose cells overlap the rectangle (each segment once per call). */
  query(minX: number, minZ: number, maxX: number, maxZ: number, visit: (seg: number) => void): void {
    const c = this.cell;
    const q = ++this.#query;
    if (q === 0xffffffff) {
      this.#stamp.fill(0);
      this.#query = 1;
    }
    const stamp = this.#stamp;
    const x0 = Math.floor(minX / c), x1 = Math.floor(maxX / c);
    const z0 = Math.floor(minZ / c), z1 = Math.floor(maxZ / c);
    for (let iz = z0; iz <= z1; iz++) {
      for (let ix = x0; ix <= x1; ix++) {
        const list = this.#cells.get(key(ix, iz));
        if (!list) continue;
        for (let k = 0; k < list.length; k++) {
          const s = list[k]!;
          if (stamp[s] === this.#query) continue;
          stamp[s] = this.#query;
          visit(s);
        }
      }
    }
  }

  /** Nearest segment within maxDist (optionally filtered), or null. */
  nearest(x: number, z: number, maxDist: number, accept?: (seg: number) => boolean): NearestHit | null {
    let best: NearestHit | null = null;
    let bestD2 = maxDist * maxDist;
    this.query(x - maxDist, z - maxDist, x + maxDist, z + maxDist, (s) => {
      if (accept && !accept(s)) return;
      const ax = this.#ax[s]!, az = this.#az[s]!;
      const dx = this.#bx[s]! - ax, dz = this.#bz[s]! - az;
      const l2 = dx * dx + dz * dz;
      let t = l2 > 0 ? ((x - ax) * dx + (z - az) * dz) / l2 : 0;
      t = t < 0 ? 0 : t > 1 ? 1 : t;
      const ex = ax + dx * t - x, ez = az + dz * t - z;
      const d2 = ex * ex + ez * ez;
      if (d2 <= bestD2) {
        bestD2 = d2;
        best = { seg: s, d2, t };
      }
    });
    return best;
  }

  #grow(): void {
    const n = this.#ax.length * 2;
    const g = <T extends Float64Array | Int32Array | Uint32Array>(a: T, make: (n: number) => T): T => {
      const b = make(n);
      b.set(a);
      return b;
    };
    this.#ax = g(this.#ax, (k) => new Float64Array(k));
    this.#az = g(this.#az, (k) => new Float64Array(k));
    this.#bx = g(this.#bx, (k) => new Float64Array(k));
    this.#bz = g(this.#bz, (k) => new Float64Array(k));
    this.#owner = g(this.#owner, (k) => new Int32Array(k));
    this.#index = g(this.#index, (k) => new Int32Array(k));
    this.#stamp = g(this.#stamp, (k) => new Uint32Array(k));
  }
}

function key(ix: number, iz: number): number {
  return (ix + 32768) * 65536 + (iz + 32768);
}

/**
 * Proper intersection of segments AB and CD. Returns [t, u] (parameters on AB and CD) or null.
 * Touching at endpoints counts (within `eps` in parameter space).
 */
export function segmentIntersection(
  ax: number, az: number, bx: number, bz: number,
  cx: number, cz: number, dx: number, dz: number,
  eps = 1e-9,
): [number, number] | null {
  const rx = bx - ax, rz = bz - az, sx = dx - cx, sz = dz - cz;
  const den = rx * sz - rz * sx;
  if (Math.abs(den) < 1e-12) return null;
  const qx = cx - ax, qz = cz - az;
  const t = (qx * sz - qz * sx) / den;
  const u = (qx * rz - qz * rx) / den;
  if (t < -eps || t > 1 + eps || u < -eps || u > 1 + eps) return null;
  return [t < 0 ? 0 : t > 1 ? 1 : t, u < 0 ? 0 : u > 1 ? 1 : u];
}
