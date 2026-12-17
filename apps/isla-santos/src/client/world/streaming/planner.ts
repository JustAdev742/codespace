/**
 * StreamingPlanner — the pure bookkeeping behind world streaming (no DOM, no Three.js, no
 * workers), so every decision is unit-testable in Node.
 *
 * The world is cut into 256 m cells (CELL_SIZE, the same grid as WorldData.cell). Every cell has
 * two independent things that may be loaded:
 *
 *   visual LOD   0..LOD_COUNT-1 (0 = finest) or -1 (not drawn; the far terrain covers it)
 *   physics      static colliders (terrain heightfield, decks, buildings) — around the player
 *
 * Each update the planner computes, for every cell near a focus point, what it *wants*
 * (LOD from the distance to the camera, physics from the distance to the player/spawn), with
 * hysteresis so a camera hovering on a ring boundary does not make cells flip back and forth.
 * It then emits:
 *
 *   jobs   cells whose wanted state differs from what is shown, sorted by priority (missing
 *          cells and colliders before refinements, near before far, in front of the camera
 *          before behind it), at most `capacity` of them; a cell with a job in flight gets no
 *          second job until the first completes (complete() / fail())
 *   drops  cells (or their colliders) that are no longer wanted at all
 *
 * A cell keeps showing its old LOD until the new one is complete, so re-LOD never opens a hole.
 * Ties are broken by cell key, so the same inputs always give the same outputs.
 */

/** Streaming cell size (m) — must equal WorldData's CELL_SIZE. */
export const STREAM_CELL = 256;

/** Number of visual LOD levels for near cells; vertices per side are 2^(7-lod) + 1. */
export const LOD_COUNT = 4;

/** Grid vertices per side for a LOD (129, 65, 33, 17). */
export function lodResolution(lod: number): number {
  return (1 << (7 - lod)) + 1;
}

/** Packs integer cell coordinates into one number (same packing as WorldData). */
export function cellKey(cx: number, cz: number): number {
  return (cx + 32768) * 65536 + (cz + 32768);
}

export function keyCx(key: number): number {
  return Math.floor(key / 65536) - 32768;
}

export function keyCz(key: number): number {
  return (key % 65536) - 32768;
}

export interface StreamingConfig {
  /** Upper distance bound (m) of each LOD ring, ascending; the last one is the view distance. */
  lodDistances: number[];
  /** Cells within this distance (m) of a physics focus get static colliders. */
  physicsRadius: number;
  /** Hysteresis band (m) for LOD switches and unloading. */
  hysteresis: number;
  /** Inclusive cell index range that holds world (outside it there is only open sea). */
  minCx: number;
  maxCx: number;
  minCz: number;
  maxCz: number;
}

/** Build the LOD ring distances from a quality profile's viewDistance and lodBias. */
export function ringsFor(viewDistance: number, lodBias: number): number[] {
  const base = [220, 480, 900];
  const out: number[] = [];
  for (const b of base) {
    const d = b * lodBias;
    if (d >= viewDistance) break;
    out.push(d);
  }
  out.push(viewDistance);
  while (out.length > LOD_COUNT) out.splice(out.length - 2, 1);
  return out;
}

export interface Focus {
  x: number;
  z: number;
  /** Height of the eye above the ground (m) — a high camera sees fine LODs only close below it. */
  height: number;
  /** Drives visual LODs (the camera). */
  visual: boolean;
  /** Drives colliders (the player, the spawn point). */
  physics: boolean;
  /** Unit view direction on the ground plane (optional; cells in front load first). */
  dirX?: number;
  dirZ?: number;
}

export interface CellJob {
  key: number;
  cx: number;
  cz: number;
  /** Visual LOD to build, or -1 for none (physics only). */
  lod: number;
  physics: boolean;
  /** Lower is sooner. */
  priority: number;
}

export interface CellDrop {
  key: number;
  cx: number;
  cz: number;
  visual: boolean;
  physics: boolean;
}

export interface PlanResult {
  jobs: CellJob[];
  drops: CellDrop[];
  /** Cells wanted but not yet in their wanted state (jobs in flight + waiting). */
  pendingCount: number;
}

interface CellState {
  key: number;
  cx: number;
  cz: number;
  shownLod: number;
  physics: boolean;
  /** In-flight job, if any. */
  jobLod: number;
  jobPhysics: boolean;
  busy: boolean;
  /** Last update stamp that wanted this cell. */
  stamp: number;
  /** Failed jobs in a row, and how many more plans to wait before trying the cell again. */
  failures: number;
  cooldown: number;
}

/**
 * A cell whose job failed waits 8, 16, 32... plans before it is tried again, up to about half a
 * minute at 60 plans a second. Counting plans rather than time keeps the planner deterministic;
 * a failure caused by memory pressure gets another chance, a cell that always fails stops
 * flooding the workers and the console.
 */
const RETRY_FIRST = 8;
const RETRY_MAX = 2048;

/** Missing cells (nothing drawn) and missing colliders come before refinements of drawn cells. */
const REFINE_PENALTY = 400;
const PHYSICS_BONUS = 2000;

export class StreamingPlanner {
  config: StreamingConfig;
  readonly #cells = new Map<number, CellState>();
  #stamp = 0;

  constructor(config: StreamingConfig) {
    this.config = config;
  }

  /** Visual LOD shown for a cell (-1 if none). */
  shownLod(cx: number, cz: number): number {
    return this.#cells.get(cellKey(cx, cz))?.shownLod ?? -1;
  }

  hasPhysics(cx: number, cz: number): boolean {
    return this.#cells.get(cellKey(cx, cz))?.physics ?? false;
  }

  busy(cx: number, cz: number): boolean {
    return this.#cells.get(cellKey(cx, cz))?.busy ?? false;
  }

  /** Every tracked cell (loaded, partially loaded or with a job in flight). */
  *cells(): IterableIterator<{ key: number; cx: number; cz: number; shownLod: number; physics: boolean; busy: boolean }> {
    for (const c of this.#cells.values()) yield { key: c.key, cx: c.cx, cz: c.cz, shownLod: c.shownLod, physics: c.physics, busy: c.busy };
  }

  /** Counts of cells by shown LOD, cells with physics, and jobs in flight. */
  counts(): { byLod: number[]; physics: number; busy: number; tracked: number } {
    const byLod = new Array<number>(LOD_COUNT).fill(0);
    let physics = 0, busy = 0;
    for (const c of this.#cells.values()) {
      if (c.shownLod >= 0) byLod[c.shownLod]!++;
      if (c.physics) physics++;
      if (c.busy) busy++;
    }
    return { byLod, physics, busy, tracked: this.#cells.size };
  }

  /**
   * True when every world cell overlapping the circle has colliders. Cells outside the world
   * range hold nothing to collide with (open sea) and count as ready.
   */
  isReady(x: number, z: number, radius: number): boolean {
    const C = this.config;
    const cx0 = Math.max(C.minCx, Math.floor((x - radius) / STREAM_CELL));
    const cx1 = Math.min(C.maxCx, Math.floor((x + radius) / STREAM_CELL));
    const cz0 = Math.max(C.minCz, Math.floor((z - radius) / STREAM_CELL));
    const cz1 = Math.min(C.maxCz, Math.floor((z + radius) / STREAM_CELL));
    for (let cz = cz0; cz <= cz1; cz++) {
      for (let cx = cx0; cx <= cx1; cx++) {
        if (rectDistance(x, z, cx, cz) > radius) continue;
        if (!this.hasPhysics(cx, cz)) return false;
      }
    }
    return true;
  }

  /**
   * Wanted LOD for a cell at (3-D) distance d, given the LOD it shows now (hysteresis keeps the
   * current LOD inside its ring widened by `hysteresis`). -1 = beyond view distance.
   */
  lodFor(d: number, current: number): number {
    const D = this.config.lodDistances;
    const h = this.config.hysteresis;
    if (current >= 0 && current < D.length) {
      const lo = current === 0 ? -Infinity : D[current - 1]! - h;
      const hi = D[current]! + h;
      if (d >= lo && d <= hi) return current;
    }
    for (let i = 0; i < D.length; i++) if (d < D[i]!) return i;
    return -1;
  }

  /**
   * Plan one step. `capacity` is how many new jobs the caller can dispatch now (free worker
   * slots). Cells that were wanted last time and are no longer wanted are dropped.
   */
  update(foci: readonly Focus[], capacity: number): PlanResult {
    const C = this.config;
    const stamp = ++this.#stamp;
    const view = C.lodDistances[C.lodDistances.length - 1]! + C.hysteresis;
    const reach = Math.max(view, C.physicsRadius + C.hysteresis);
    const want = new Map<number, { lod: number; physics: boolean; priority: number; cx: number; cz: number }>();

    for (const f of foci) {
      const cx0 = Math.max(C.minCx, Math.floor((f.x - reach) / STREAM_CELL));
      const cx1 = Math.min(C.maxCx, Math.floor((f.x + reach) / STREAM_CELL));
      const cz0 = Math.max(C.minCz, Math.floor((f.z - reach) / STREAM_CELL));
      const cz1 = Math.min(C.maxCz, Math.floor((f.z + reach) / STREAM_CELL));
      for (let cz = cz0; cz <= cz1; cz++) {
        for (let cx = cx0; cx <= cx1; cx++) {
          const d2 = rectDistance(f.x, f.z, cx, cz);
          const key = cellKey(cx, cz);
          const state = this.#cells.get(key);
          let lod = -1;
          let physics = false;
          let priority = Infinity;
          if (f.visual) {
            const d3 = Math.hypot(d2, Math.max(0, f.height));
            lod = this.lodFor(d3, state?.shownLod ?? -1);
            if (lod >= 0) {
              // Cells ahead of the camera first: up to 35 % closer when straight ahead.
              let p = d3;
              if (f.dirX !== undefined && f.dirZ !== undefined && d2 > 1) {
                const mx = (cx + 0.5) * STREAM_CELL - f.x, mz = (cz + 0.5) * STREAM_CELL - f.z;
                const ml = Math.hypot(mx, mz) || 1;
                p *= 1 - 0.35 * Math.max(0, (mx * f.dirX + mz * f.dirZ) / ml);
              }
              if ((state?.shownLod ?? -1) >= 0) p += REFINE_PENALTY;
              priority = p;
            }
          }
          if (f.physics) {
            const keep = state?.physics ? C.physicsRadius + C.hysteresis : C.physicsRadius;
            if (d2 <= keep) {
              physics = true;
              if (!state?.physics) priority = Math.min(priority, d2 - PHYSICS_BONUS);
            }
          }
          if (lod < 0 && !physics) continue;
          const prev = want.get(key);
          if (!prev) want.set(key, { lod, physics, priority, cx, cz });
          else {
            // Several foci: the finest LOD and any physics win.
            if (lod >= 0 && (prev.lod < 0 || lod < prev.lod)) prev.lod = lod;
            prev.physics ||= physics;
            prev.priority = Math.min(prev.priority, priority);
          }
        }
      }
    }

    // Drops: tracked cells no longer wanted (fully or in part).
    const drops: CellDrop[] = [];
    for (const c of this.#cells.values()) {
      const w = want.get(c.key);
      const dropVisual = c.shownLod >= 0 && (!w || w.lod < 0);
      const dropPhysics = c.physics && (!w || !w.physics);
      if (dropVisual || dropPhysics) {
        drops.push({ key: c.key, cx: c.cx, cz: c.cz, visual: dropVisual, physics: dropPhysics });
        if (dropVisual) c.shownLod = -1;
        if (dropPhysics) c.physics = false;
      }
    }
    drops.sort((a, b) => a.key - b.key);

    // Jobs: wanted state differs from shown state and nothing is in flight for the cell.
    const candidates: CellJob[] = [];
    let pendingCount = 0;
    for (const [key, w] of want) {
      let c = this.#cells.get(key);
      if (!c) {
        c = { key, cx: w.cx, cz: w.cz, shownLod: -1, physics: false, jobLod: -1, jobPhysics: false, busy: false, stamp, failures: 0, cooldown: 0 };
        this.#cells.set(key, c);
      }
      c.stamp = stamp;
      const needVisual = w.lod >= 0 && w.lod !== c.shownLod;
      const needPhysics = w.physics && !c.physics;
      if (!needVisual && !needPhysics) continue;
      pendingCount++;
      if (c.busy) continue;
      if (c.cooldown > 0) {
        c.cooldown--;
        continue;
      }
      candidates.push({ key, cx: c.cx, cz: c.cz, lod: needVisual ? w.lod : -1, physics: needPhysics, priority: w.priority });
    }
    candidates.sort((a, b) => a.priority - b.priority || a.key - b.key);
    const jobs = candidates.slice(0, Math.max(0, capacity));
    for (const j of jobs) {
      const c = this.#cells.get(j.key)!;
      c.busy = true;
      c.jobLod = j.lod;
      c.jobPhysics = j.physics;
    }

    // Forget idle cells that hold nothing and are not wanted.
    for (const [key, c] of this.#cells) {
      if (c.stamp !== stamp && !c.busy && c.shownLod < 0 && !c.physics) this.#cells.delete(key);
    }
    return { jobs, drops, pendingCount };
  }

  /**
   * A job finished and its result was integrated. Returns which parts the caller should keep:
   * a result the planner no longer wants (the cell was dropped meanwhile) must be discarded.
   */
  complete(key: number, lod: number, physics: boolean): { visual: boolean; physics: boolean } {
    const c = this.#cells.get(key);
    if (!c) return { visual: false, physics: false };
    c.busy = false;
    c.failures = 0;
    const keep = { visual: lod >= 0 && c.stamp === this.#stamp, physics: physics && c.stamp === this.#stamp };
    if (keep.visual) c.shownLod = lod;
    if (keep.physics) c.physics = true;
    return keep;
  }

  /** A job failed or was cancelled: the cell is requested again after a growing wait. */
  fail(key: number): void {
    const c = this.#cells.get(key);
    if (!c) return;
    c.busy = false;
    c.failures++;
    c.cooldown = Math.min(RETRY_MAX, RETRY_FIRST << Math.min(c.failures - 1, 16));
  }

  /** Forget everything (quality change or world reload); the caller must drop its own resources. */
  reset(): void {
    this.#cells.clear();
  }
}

/** Horizontal distance (m) from (x, z) to the nearest point of cell (cx, cz); 0 inside. */
export function rectDistance(x: number, z: number, cx: number, cz: number): number {
  const x0 = cx * STREAM_CELL, z0 = cz * STREAM_CELL;
  const dx = x < x0 ? x0 - x : x > x0 + STREAM_CELL ? x - x0 - STREAM_CELL : 0;
  const dz = z < z0 ? z0 - z : z > z0 + STREAM_CELL ? z - z0 - STREAM_CELL : 0;
  return Math.hypot(dx, dz);
}
