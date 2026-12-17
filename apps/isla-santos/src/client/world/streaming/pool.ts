/**
 * What the streamer and the far city ask of whatever builds world cells: worker threads
 * (CellWorkerPool, each with its own copy of the island) or the page's own thread
 * (LocalCellPool, from the copy the page already holds).
 */
import type { FarChunkData } from '../build/farCityBuild';
import type { FarTerrainData } from '../build/terrainBuild';
import type { CellResult } from './protocol';

export interface CellPool {
  /** Threads building cells (0: the page's own). */
  readonly size: number;
  /** Resolves once every builder can take jobs; rejects if one fails to start. */
  readonly ready: Promise<void>;
  /** Milliseconds each worker took to generate the world (empty on the page's own thread). */
  readonly generateMs: number[];
  /** Jobs that can be started now without queueing behind others. */
  freeSlots(): number;
  /** Jobs asked for and not yet answered. */
  readonly inFlight: number;
  buildCell(cx: number, cz: number, lod: number, physics: boolean): Promise<CellResult>;
  far(): Promise<{ result: FarTerrainData; ms: number }>;
  /** The far city records of chunk (kx, kz). */
  farCity(kx: number, kz: number): Promise<FarChunkData>;
  overlay(): Promise<{ result: Uint8Array; ms: number }>;
  dispose(): void;
}

/**
 * World workers to start: `?workers=n` if given (0: none, cells are built on the page's thread),
 * else one per core but one, at most the quality profile's (0 on phones).
 */
export function worldWorkers(profile: number, asked: string | null, cores: number): number {
  if (asked !== null && asked.trim() !== '' && Number.isFinite(Number(asked))) return Math.max(0, Math.min(8, Math.floor(Number(asked))));
  return Math.max(0, Math.min(profile, Math.max(1, cores - 1)));
}
