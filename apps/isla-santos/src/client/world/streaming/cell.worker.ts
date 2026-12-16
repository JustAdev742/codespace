/**
 * World cell worker: generates the world once (deterministic for the seed, so every worker and
 * the main thread hold identical data), then builds cells, the far terrain, the far overlay and
 * far city chunks
 * on request. Results are transferred back without copying.
 *
 * The block-plan cache is bounded (CityPlan.cacheLimit) and each built cell is released from
 * WorldData's cell cache, so a long session does not grow the worker's heap.
 */
import { islaSantosGeo, islaSantosSpec } from '../../../shared/world/mapData';
import { generateWorld, type WorldData } from '../../../shared/world/gen/world';
import { buildCell, cellTransfers } from '../build/cellBuild';
import { buildFarChunk, farChunkTransfers } from '../build/farCityBuild';
import { buildFarOverlay, buildFarTerrain } from '../build/terrainBuild';
import type { WorkerRequest, WorkerResponse } from './protocol';

/** The worker global (typed minimally: the project compiles against the DOM lib). */
const scope = self as unknown as {
  postMessage(msg: WorkerResponse, transfer: Transferable[]): void;
  onmessage: ((ev: MessageEvent<WorkerRequest>) => void) | null;
};

let world: WorldData | null = null;

function post(msg: WorkerResponse, transfer: Transferable[] = []): void {
  scope.postMessage(msg, transfer);
}

scope.onmessage = (ev: MessageEvent<WorkerRequest>) => {
  const msg = ev.data;
  try {
    switch (msg.type) {
      case 'init': {
        const t = performance.now();
        world = generateWorld(islaSantosSpec(), islaSantosGeo(), msg.seed);
        if (world.city) world.city.cacheLimit = 600;
        post({ type: 'ready', ms: performance.now() - t, timings: world.timings });
        break;
      }
      case 'cell': {
        if (!world) throw new Error('world not initialised');
        const result = buildCell(world, msg.cx, msg.cz, msg.lod, msg.physics);
        post({ type: 'cell', id: msg.id, result }, cellTransfers(result));
        break;
      }
      case 'far': {
        if (!world) throw new Error('world not initialised');
        const t = performance.now();
        const result = buildFarTerrain(world);
        post({ type: 'far', id: msg.id, result, ms: performance.now() - t }, [
          result.position.buffer, result.normal.buffer, result.splatA.buffer, result.splatB.buffer, result.index.buffer,
        ] as ArrayBuffer[]);
        break;
      }
      case 'farCity': {
        if (!world) throw new Error('world not initialised');
        const result = buildFarChunk(world, msg.kx, msg.kz);
        post({ type: 'farCity', id: msg.id, result }, farChunkTransfers(result));
        break;
      }
      case 'overlay': {
        if (!world) throw new Error('world not initialised');
        const t = performance.now();
        const result = buildFarOverlay(world);
        post({ type: 'overlay', id: msg.id, result, ms: performance.now() - t }, [result.buffer as ArrayBuffer]);
        break;
      }
    }
  } catch (err) {
    const id = 'id' in msg ? msg.id : -1;
    post({ type: 'error', id, message: err instanceof Error ? `${err.message}\n${err.stack ?? ''}` : String(err) });
  }
};
