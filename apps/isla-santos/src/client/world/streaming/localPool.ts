/**
 * World cells built on the page's own thread, from the island the page already generated: no
 * worker, so no second copy of the island in memory.
 *
 * Phones use it. iOS closes a tab that holds much more than a gigabyte or so, and a world worker
 * is a whole second island: about 250 MB at peak in Chrome and 400 MB in Safari's engine,
 * measured on an iPhone profile (docs/PERFORMANCE.md). The cost is time on the page's thread:
 * a cell takes 20-90 ms to build, so jobs run one at a time, each a task of its own, and once
 * play starts they rest between jobs so building never takes more than about 40 % of the
 * thread; while the loading screen is up, or the player waits for the ground under them, jobs
 * run back to back. Cells, the far terrain and the overlay go first; far city chunks only when
 * no cell is waiting, so the ground under the player is never queued behind the skyline.
 *
 * Results are the same plain data a worker posts back (cell.worker.ts), so the streamer and
 * the far city cannot tell the difference.
 */
import type { WorldData } from '../../../shared/world/gen/world';
import { buildCell } from '../build/cellBuild';
import { buildFarChunk, type FarChunkData } from '../build/farCityBuild';
import { buildFarOverlay, buildFarTerrain, type FarTerrainData } from '../build/terrainBuild';
import type { CellPool } from './pool';
import type { CellResult } from './protocol';

interface Job {
  run: () => unknown;
  resolve: (v: unknown) => void;
  reject: (e: Error) => void;
}

/** How the next job is started: `run` after resting `restMs`. Tests pass one that runs at once. */
export type JobScheduler = (run: () => void, restMs: number) => void;

/** Blocks whose lots and buildings stay cached (as in the worker). */
export const LOCAL_BLOCK_CACHE = 600;

/** While playing, building may take this share of the page's thread at most. */
const PLAY_SHARE = 0.4;

/** How long to rest after a job of `jobMs`: none while loading, enough to keep the share in play. */
export function restAfter(jobMs: number, pace: 'boot' | 'play'): number {
  return pace === 'play' ? (jobMs * (1 - PLAY_SHARE)) / PLAY_SHARE : 0;
}

/**
 * Each job is a task of its own, after its rest: a frame that falls due during a job waits for
 * that one job at most, and one due during a rest is drawn at once.
 */
export const afterRest: JobScheduler = (run, restMs) => {
  setTimeout(run, Math.max(0, restMs));
};

export class LocalCellPool implements CellPool {
  readonly size = 0;
  readonly ready = Promise.resolve();
  readonly generateMs: number[] = [];
  /**
   * 'boot' builds job after job: the loading screen is up, or the player waits for the ground
   * under them (WorldSystem). 'play' rests between jobs, so the game keeps most of its frame
   * rate while cells stream in.
   */
  pace: 'boot' | 'play' = 'boot';
  /** Milliseconds the last job took and the jobs run so far (for diagnostics). */
  lastJobMs = 0;
  jobsRun = 0;
  readonly #world: WorldData;
  readonly #schedule: JobScheduler;
  readonly #cells: Job[] = [];
  readonly #far: Job[] = [];
  #scheduled = false;
  #disposed = false;
  /** No job starts before this time (performance.now()). */
  #restUntil = 0;

  constructor(world: WorldData, schedule: JobScheduler = afterRest) {
    this.#world = world;
    this.#schedule = schedule;
    // The page now builds every streamed block: keep as many as a worker would, no more.
    if (world.city) world.city.cacheLimit = Math.min(world.city.cacheLimit, LOCAL_BLOCK_CACHE);
  }

  /** One job may wait at a time; far city chunks never take the place of a cell. */
  freeSlots(): number {
    return this.#disposed || this.#cells.length > 0 ? 0 : 1;
  }

  get inFlight(): number {
    return this.#cells.length + this.#far.length;
  }

  buildCell(cx: number, cz: number, lod: number, physics: boolean): Promise<CellResult> {
    return this.#enqueue(this.#cells, () => buildCell(this.#world, cx, cz, lod, physics));
  }

  far(): Promise<{ result: FarTerrainData; ms: number }> {
    return this.#enqueue(this.#cells, () => timed(() => buildFarTerrain(this.#world)));
  }

  farCity(kx: number, kz: number): Promise<FarChunkData> {
    return this.#enqueue(this.#far, () => buildFarChunk(this.#world, kx, kz));
  }

  overlay(): Promise<{ result: Uint8Array; ms: number }> {
    return this.#enqueue(this.#cells, () => timed(() => buildFarOverlay(this.#world)));
  }

  dispose(): void {
    this.#disposed = true;
    const error = new Error('[world] cell pool disposed');
    for (const job of [...this.#cells.splice(0), ...this.#far.splice(0)]) job.reject(error);
  }

  #enqueue<T>(queue: Job[], run: () => T): Promise<T> {
    if (this.#disposed) return Promise.reject(new Error('[world] cell pool disposed'));
    return new Promise<T>((resolve, reject) => {
      queue.push({ run, resolve: resolve as (v: unknown) => void, reject });
      this.#next();
    });
  }

  #next(): void {
    if (this.#scheduled || this.#disposed || this.inFlight === 0) return;
    this.#scheduled = true;
    // The rest also holds for a job asked for after the last one ended (the streamer asks for
    // its next cell when the last one is answered, which is after it ended).
    this.#schedule(() => {
      this.#scheduled = false;
      this.#runOne();
    }, this.pace === 'play' ? Math.max(0, this.#restUntil - performance.now()) : 0);
  }

  #runOne(): void {
    if (this.#disposed) return;
    const job = this.#cells.shift() ?? this.#far.shift();
    if (!job) return;
    const t = performance.now();
    try {
      job.resolve(job.run());
    } catch (err) {
      job.reject(err instanceof Error ? err : new Error(String(err)));
    }
    const end = performance.now();
    this.lastJobMs = end - t;
    this.jobsRun++;
    // Resting (1 - share) / share of the job's own time keeps building near that share.
    this.#restUntil = end + restAfter(this.lastJobMs, this.pace);
    this.#next();
  }
}

function timed<T>(build: () => T): { result: T; ms: number } {
  const t = performance.now();
  const result = build();
  return { result, ms: performance.now() - t };
}
