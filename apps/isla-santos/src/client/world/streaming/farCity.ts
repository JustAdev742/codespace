/**
 * FarCity — the main-thread half of the far city (build/farCityBuild.ts, materials/facadeFar.ts).
 *
 * The island's buildings are cut into 1024 m chunks. Each chunk is built once by a cell worker
 * (a few records per building, see farCityBuild.ts) the first time it comes within the far
 * distance of the camera, nearest first, and is kept from then on: the whole island is a few
 * megabytes. A chunk is drawn while it is within the far distance; inside it, the far material
 * leaves out every building whose streaming cell is drawing its own (the streamer's cell
 * mask), so nothing is ever drawn twice and nothing disappears when a cell streams in or out.
 *
 * Far jobs share the cell workers: at most two are in flight, and one starts only while a
 * worker has a free slot, so cell streaming keeps its priority. The next job starts as soon as
 * one finishes (not on the next frame), so loading does not depend on the frame rate.
 */
import * as THREE from 'three';
import type { Profiler } from '../../core/profiler';
import { FAR_CHUNK, FAR_CHUNKS, farChunkOrigin, type FarChunkData } from '../build/farCityBuild';
import { createFarBox, makeFarChunkMesh, makeFarExtraMesh, MASK_BUILDINGS, type FarBox } from '../materials/facadeFar';
import type { FarMask } from '../materials/groundMaterials';
import type { CellPool } from './pool';

/** The far distance (m) for a view distance: buildings stay visible this far. */
export function farCityDistance(viewDistance: number): number {
  return Math.min(12000, viewDistance * 5);
}

interface Chunk {
  kx: number;
  kz: number;
  x0: number;
  z0: number;
  state: 'none' | 'loading' | 'ready';
  mesh: THREE.Mesh | null;
  extras: Array<{ mesh: THREE.Mesh; texel: number }>;
  shown: boolean;
}

export interface FarCityStats {
  chunks: number;
  loaded: number;
  shown: number;
  /** Building parts held (all loaded chunks) and in the chunks shown now. */
  instances: number;
  instancesShown: number;
  buildings: number;
  /** Plain meshes of buildings that are not boxes. */
  extras: number;
  bytes: number;
  buildMsAvg: number;
  buildMsMax: number;
  inFlight: number;
}

/** Horizontal distance (m) from (x, z) to a chunk's square; 0 inside. */
export function chunkDistance(x: number, z: number, x0: number, z0: number): number {
  const dx = x < x0 ? x0 - x : x > x0 + FAR_CHUNK ? x - x0 - FAR_CHUNK : 0;
  const dz = z < z0 ? z0 - z : z > z0 + FAR_CHUNK ? z - z0 - FAR_CHUNK : 0;
  return Math.hypot(dx, dz);
}

/**
 * The chunk to load next: the nearest one within `reach` that is still missing (ties by index,
 * so the order is the same for the same inputs). −1 when there is none.
 */
export function nextFarChunk(x: number, z: number, reach: number, missing: (index: number) => boolean): number {
  let best = -1, bestD = Infinity;
  for (let kz = 0; kz < FAR_CHUNKS.nz; kz++) {
    for (let kx = 0; kx < FAR_CHUNKS.nx; kx++) {
      const index = kz * FAR_CHUNKS.nx + kx;
      if (!missing(index)) continue;
      const o = farChunkOrigin(kx, kz);
      const d = chunkDistance(x, z, o.x0, o.z0);
      if (d <= reach && d < bestD) {
        bestD = d;
        best = index;
      }
    }
  }
  return best;
}

export class FarCity {
  readonly root = new THREE.Group();
  readonly stats: FarCityStats = { chunks: FAR_CHUNKS.nx * FAR_CHUNKS.nz, loaded: 0, shown: 0, instances: 0, instancesShown: 0, buildings: 0, extras: 0, bytes: 0, buildMsAvg: 0, buildMsMax: 0, inFlight: 0 };
  /** Buildings are drawn out to this distance (m), times `scale`. */
  distance: number;
  /** Scales the distance (a safe start after a crash keeps the skyline nearer: main.ts). */
  scale = 1;
  /** Debug: hide the far city without unloading it. */
  enabled = true;
  /** Jobs in flight at most. */
  maxInFlight = 2;
  readonly #pool: CellPool;
  readonly #material: THREE.Material;
  readonly #plain: THREE.Material;
  readonly #mask: FarMask;
  readonly #profiler: Profiler | null;
  readonly #box: FarBox;
  readonly #chunks: Chunk[] = [];
  #disposed = false;
  /** Where the camera was at the last update (jobs that finish between frames plan from it). */
  #x = 0;
  #z = 0;
  #started = false;

  /**
   * `material` is the far facade material (instanced boxes), `plain` the facade material itself
   * (the few buildings that are not boxes).
   */
  constructor(pool: CellPool, material: THREE.Material, plain: THREE.Material, mask: FarMask, distance: number, profiler: Profiler | null) {
    this.#pool = pool;
    this.#material = material;
    this.#plain = plain;
    this.#mask = mask;
    this.#profiler = profiler;
    this.distance = distance;
    this.#box = createFarBox();
    this.root.name = 'far-city';
    for (let kz = 0; kz < FAR_CHUNKS.nz; kz++) {
      for (let kx = 0; kx < FAR_CHUNKS.nx; kx++) {
        const o = farChunkOrigin(kx, kz);
        this.#chunks.push({ kx, kz, x0: o.x0, z0: o.z0, state: 'none', mesh: null, extras: [], shown: false });
      }
    }
  }

  /** Load what is missing around (x, z) and show what is in range. Call once per frame, after the streamer. */
  update(x: number, z: number): void {
    if (this.#disposed) return;
    const S = this.stats;
    this.#x = x;
    this.#z = z;
    this.#started = true;
    this.#pump();
    const data = this.#mask.texture.image.data as Uint8Array;
    let shown = 0, instances = 0;
    for (const c of this.#chunks) {
      if (c.state !== 'ready') continue;
      // 128 m of hysteresis: a chunk on the edge does not flicker as the camera moves.
      const d = chunkDistance(x, z, c.x0, c.z0);
      c.shown = this.enabled && d <= this.distance * this.scale + (c.shown ? 128 : 0);
      if (c.mesh) {
        c.mesh.visible = c.shown;
        if (c.shown) instances += (c.mesh.geometry as THREE.InstancedBufferGeometry).instanceCount;
      }
      for (const e of c.extras) e.mesh.visible = c.shown && data[e.texel]! < MASK_BUILDINGS;
      if (c.shown) shown++;
    }
    S.shown = shown;
    S.instancesShown = instances;
    const p = this.#profiler;
    if (p) {
      p.setCounter('world.farChunks', S.loaded);
      p.setCounter('world.farChunksShown', shown);
      p.setCounter('world.farParts', instances);
    }
  }

  /** Start jobs for the nearest missing chunks while there is room for them. */
  #pump(): void {
    if (this.#disposed || !this.#started) return;
    // Chunks are requested a little beyond the far distance so they are there before they show.
    while (this.stats.inFlight < this.maxInFlight && this.#pool.freeSlots() > 0) {
      const next = nextFarChunk(this.#x, this.#z, this.distance * this.scale + FAR_CHUNK / 2, (i) => this.#chunks[i]!.state === 'none');
      if (next < 0) break;
      this.#load(this.#chunks[next]!);
    }
  }

  /** True once every chunk within `radius` of (x, z) has been built. */
  isLoaded(x: number, z: number, radius: number): boolean {
    for (const c of this.#chunks) if (c.state !== 'ready' && chunkDistance(x, z, c.x0, c.z0) <= radius) return false;
    return true;
  }

  dispose(): void {
    this.#disposed = true;
    for (const c of this.#chunks) {
      if (c.mesh) c.mesh.geometry.dispose();
      for (const e of c.extras) e.mesh.geometry.dispose();
    }
    this.root.removeFromParent();
  }

  #load(c: Chunk): void {
    c.state = 'loading';
    this.stats.inFlight++;
    this.#pool
      .farCity(c.kx, c.kz)
      .then((d) => {
        this.stats.inFlight--;
        if (this.#disposed) return;
        this.#apply(c, d);
        this.#pump();
      })
      .catch((err: unknown) => {
        this.stats.inFlight--;
        // Leave the chunk marked as loading: a failing chunk is not asked for again every frame.
        console.error('[world] far city chunk failed', c.kx, c.kz, err);
      });
  }

  #apply(c: Chunk, d: FarChunkData): void {
    const S = this.stats;
    c.mesh = makeFarChunkMesh(d, this.#box, this.#material);
    if (c.mesh) {
      c.mesh.visible = false;
      this.root.add(c.mesh);
    }
    const m = this.#mask;
    for (const x of d.extras) {
      const mesh = makeFarExtraMesh(x.mesh, d.x0, d.z0, this.#plain);
      mesh.visible = false;
      this.root.add(mesh);
      c.extras.push({ mesh, texel: (x.cz - m.originCz) * m.width + (x.cx - m.originCx) });
    }
    c.state = 'ready';
    S.loaded++;
    S.instances += d.count;
    S.buildings += d.buildings;
    S.extras += d.extras.length;
    S.bytes += d.count * 64;
    S.buildMsAvg += (d.ms - S.buildMsAvg) / S.loaded;
    if (d.ms > S.buildMsMax) S.buildMsMax = d.ms;
  }
}
