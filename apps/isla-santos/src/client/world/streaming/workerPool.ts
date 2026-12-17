/**
 * A small pool of cell workers. Each worker generates the world itself at start (in parallel
 * with the main thread and the other workers), then takes jobs; at most `perWorker` jobs are
 * in flight per worker so the next job is already queued while a result is being posted.
 */
import type { FarChunkData } from '../build/farCityBuild';
import type { FarTerrainData } from '../build/terrainBuild';
import type { CellPool } from './pool';
import type { CellResult, WorkerRequest, WorkerResponse } from './protocol';

interface Slot {
  worker: Worker;
  inFlight: number;
  ready: boolean;
  readyMs: number;
}

type Pending = { resolve: (v: unknown) => void; reject: (e: Error) => void; slot: Slot };

export class CellWorkerPool implements CellPool {
  readonly size: number;
  readonly perWorker = 2;
  readonly ready: Promise<void>;
  /** Milliseconds each worker took to generate the world (measured in the worker). */
  readonly generateMs: number[] = [];
  readonly #slots: Slot[] = [];
  readonly #pending = new Map<number, Pending>();
  #nextId = 1;
  #disposed = false;

  constructor(size: number, seed: number) {
    this.size = size;
    const readies: Promise<void>[] = [];
    for (let i = 0; i < size; i++) {
      const worker = new Worker(new URL('./cell.worker.ts', import.meta.url), { type: 'module', name: `world-cells-${i}` });
      const slot: Slot = { worker, inFlight: 0, ready: false, readyMs: 0 };
      this.#slots.push(slot);
      readies.push(
        new Promise<void>((resolve, reject) => {
          worker.onmessage = (ev: MessageEvent<WorkerResponse>) => {
            const m = ev.data;
            if (m.type === 'ready') {
              slot.ready = true;
              slot.readyMs = m.ms;
              this.generateMs.push(m.ms);
              resolve();
              return;
            }
            // The worker answers a failed `init` (it has no job id) with an error message rather
            // than throwing, so without this the loading screen would wait for it forever.
            if (m.type === 'error' && !slot.ready) {
              reject(new Error(`[world] cell worker failed to start: ${m.message}`));
              return;
            }
            this.#onMessage(slot, m);
          };
          worker.onerror = (ev) => {
            if (!slot.ready) reject(new Error(`[world] cell worker failed to start: ${ev.message}`));
            else console.error('[world] cell worker error', ev.message);
          };
        }),
      );
      const init: WorkerRequest = { type: 'init', seed };
      worker.postMessage(init);
    }
    this.ready = Promise.all(readies).then(() => undefined);
  }

  /** Jobs that can be started right now without queueing more than perWorker per worker. */
  freeSlots(): number {
    let n = 0;
    for (const s of this.#slots) if (s.ready) n += Math.max(0, this.perWorker - s.inFlight);
    return n;
  }

  get inFlight(): number {
    let n = 0;
    for (const s of this.#slots) n += s.inFlight;
    return n;
  }

  buildCell(cx: number, cz: number, lod: number, physics: boolean): Promise<CellResult> {
    return this.#send((id) => ({ type: 'cell', id, cx, cz, lod, physics })) as Promise<CellResult>;
  }

  far(): Promise<{ result: FarTerrainData; ms: number }> {
    return this.#send((id) => ({ type: 'far', id }), true) as Promise<{ result: FarTerrainData; ms: number }>;
  }

  /** The far city records of chunk (kx, kz). */
  farCity(kx: number, kz: number): Promise<FarChunkData> {
    return this.#send((id) => ({ type: 'farCity', id, kx, kz })) as Promise<FarChunkData>;
  }

  overlay(): Promise<{ result: Uint8Array; ms: number }> {
    return this.#send((id) => ({ type: 'overlay', id }), true) as Promise<{ result: Uint8Array; ms: number }>;
  }

  dispose(): void {
    this.#disposed = true;
    for (const s of this.#slots) s.worker.terminate();
    for (const p of this.#pending.values()) p.reject(new Error('[world] worker pool disposed'));
    this.#pending.clear();
  }

  #send(make: (id: number) => WorkerRequest, whole = false): Promise<unknown> {
    if (this.#disposed) return Promise.reject(new Error('[world] worker pool disposed'));
    let best: Slot | null = null;
    for (const s of this.#slots) if (s.ready && (!best || s.inFlight < best.inFlight)) best = s;
    if (!best) best = this.#slots[0]!;
    const slot = best;
    const id = this.#nextId++;
    slot.inFlight++;
    return new Promise((resolve, reject) => {
      this.#pending.set(id, { resolve: whole ? resolve : resolve, reject, slot });
      slot.worker.postMessage(make(id));
    });
  }

  #onMessage(slot: Slot, m: WorkerResponse): void {
    if (m.type === 'ready') return;
    const p = this.#pending.get(m.id);
    if (!p) return;
    this.#pending.delete(m.id);
    slot.inFlight = Math.max(0, slot.inFlight - 1);
    if (m.type === 'error') p.reject(new Error(m.message));
    else if (m.type === 'cell' || m.type === 'farCity') p.resolve(m.result);
    else p.resolve({ result: m.result, ms: m.ms });
  }
}
