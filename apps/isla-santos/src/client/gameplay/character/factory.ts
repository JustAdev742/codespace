/**
 * Character factory: builds (in workers when available) and caches character geometry by
 * body shape and quality, so every character with the same shape shares one mesh and
 * recolouring is free.
 */
import type { CharacterAppearance } from '../../core/contracts';
import { shapeKey } from './body';
import { bodyGeometry, CharacterModel, type CharacterGeometry } from './model';
import { buildCharacterMeshes, type MeshRequest, type MeshResponse } from './meshWorker';
import { buildRig } from './rig';

export type CharacterQuality = 'hero' | 'standard' | 'low';

/** Surface Nets cell sizes (m). Hero = player and cutscenes; standard = nearby people; low = distance. */
export const QUALITY_CELLS: Record<CharacterQuality, { body: number; head: number | null }> = {
  hero: { body: 0.012, head: 0.0045 },
  standard: { body: 0.02, head: null },
  low: { body: 0.034, head: null },
};

interface Pending {
  resolve(r: MeshResponse): void;
  reject(e: Error): void;
}

class WorkerPool {
  readonly #workers: Worker[] = [];
  readonly #busy: number[] = [];
  readonly #pending = new Map<number, Pending>();
  #next = 1;

  constructor(size: number) {
    for (let i = 0; i < size; i++) {
      const w = new Worker(new URL('./meshWorker.ts', import.meta.url), { type: 'module', name: `character-mesh-${i}` });
      w.onmessage = (e: MessageEvent<MeshResponse>) => {
        this.#busy[i] = Math.max(0, this.#busy[i]! - 1);
        const p = this.#pending.get(e.data.id);
        if (!p) return;
        this.#pending.delete(e.data.id);
        if (e.data.error) p.reject(new Error(e.data.error));
        else p.resolve(e.data);
      };
      w.onerror = (e) => console.error('[character] mesh worker error', e.message);
      this.#workers.push(w);
      this.#busy.push(0);
    }
  }

  run(req: Omit<MeshRequest, 'id'>): Promise<MeshResponse> {
    const id = this.#next++;
    let best = 0;
    for (let i = 1; i < this.#workers.length; i++) if (this.#busy[i]! < this.#busy[best]!) best = i;
    this.#busy[best]!++;
    return new Promise((resolve, reject) => {
      this.#pending.set(id, { resolve, reject });
      this.#workers[best]!.postMessage({ ...req, id } satisfies MeshRequest);
    });
  }

  dispose(): void {
    for (const w of this.#workers) w.terminate();
    for (const p of this.#pending.values()) p.reject(new Error('worker pool disposed'));
    this.#pending.clear();
  }
}

export class CharacterFactory {
  readonly #cache = new Map<string, Promise<CharacterGeometry>>();
  #pool: WorkerPool | null = null;
  #poolFailed = false;
  /** Total milliseconds spent meshing (for the debug overlay and perf docs). */
  buildMs = 0;
  builds = 0;

  constructor(private readonly useWorkers = typeof Worker !== 'undefined') {}

  #workerPool(): WorkerPool | null {
    if (!this.useWorkers || this.#poolFailed) return null;
    if (!this.#pool) {
      try {
        const cores = (typeof navigator !== 'undefined' && navigator.hardwareConcurrency) || 2;
        this.#pool = new WorkerPool(Math.max(1, Math.min(2, cores - 1)));
      } catch (err) {
        console.warn('[character] workers unavailable, meshing on the main thread', err);
        this.#poolFailed = true;
        return null;
      }
    }
    return this.#pool;
  }

  geometry(a: CharacterAppearance, quality: CharacterQuality): Promise<CharacterGeometry> {
    const key = `${shapeKey(a)}|${quality}`;
    let g = this.#cache.get(key);
    if (!g) {
      g = this.#build(a, quality, key);
      this.#cache.set(key, g);
      g.catch(() => this.#cache.delete(key));
    }
    return g;
  }

  async #build(a: CharacterAppearance, quality: CharacterQuality, key: string): Promise<CharacterGeometry> {
    const cells = QUALITY_CELLS[quality];
    const t0 = performance.now();
    const pool = this.#workerPool();
    const meshes = pool ? await pool.run({ appearance: a, bodyCell: cells.body, headCell: cells.head }) : { id: 0, ...buildCharacterMeshes({ id: 0, appearance: a, bodyCell: cells.body, headCell: cells.head }) };
    this.buildMs += performance.now() - t0;
    this.builds++;
    const body = meshes.body!;
    const geo: CharacterGeometry = {
      rig: buildRig(a),
      body: bodyGeometry(body),
      head: meshes.head ? bodyGeometry(meshes.head) : null,
      eyes: body.eyes,
      refs: 0,
    };
    geo.body.name = `character-body:${key}`;
    return geo;
  }

  /** Build (or reuse) geometry and wrap it in a new model with this appearance's colours. */
  async create(a: CharacterAppearance, quality: CharacterQuality): Promise<CharacterModel> {
    const geo = await this.geometry(a, quality);
    const key = `${shapeKey(a)}|${quality}`;
    return new CharacterModel(geo, a, (g) => {
      g.refs--;
      if (g.refs <= 0) {
        // Keep the hero geometry alive (respawns, wardrobe previews); drop crowd shapes.
        if (quality === 'hero') return;
        g.body.dispose();
        g.head?.dispose();
        this.#cache.delete(key);
      }
    });
  }

  dispose(): void {
    this.#pool?.dispose();
    this.#pool = null;
  }
}
