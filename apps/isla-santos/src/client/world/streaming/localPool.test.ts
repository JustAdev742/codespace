import { beforeAll, describe, expect, it } from 'vitest';
import { islaSantosGeo, islaSantosSpec } from '../../../shared/world/mapData';
import { generateWorld, type WorldData } from '../../../shared/world/gen/world';
import { buildCell } from '../build/cellBuild';
import { buildFarChunk } from '../build/farCityBuild';
import { buildFarOverlay, buildFarTerrain } from '../build/terrainBuild';
import { LOCAL_BLOCK_CACHE, LocalCellPool, restAfter, type JobScheduler } from './localPool';
import { worldWorkers } from './pool';

/** Runs every job at once, as soon as it is asked for. */
const atOnce: JobScheduler = (run) => run();

/** Keeps the started jobs until the test runs them; remembers each rest asked for. */
function byHand(): { schedule: JobScheduler; step: () => void; rests: number[]; waiting: () => number } {
  const queue: (() => void)[] = [];
  const rests: number[] = [];
  return {
    schedule: (run, restMs) => {
      queue.push(run);
      rests.push(restMs);
    },
    step: () => queue.shift()?.(),
    rests,
    waiting: () => queue.length,
  };
}

/** A cell result without its timings (they differ from run to run). */
function stripped<T extends { timings?: unknown; ms?: unknown }>(r: T): Omit<T, 'timings' | 'ms'> {
  const { timings: _t, ms: _m, ...rest } = r;
  return rest;
}

describe('cells built on the page thread', () => {
  let page: WorldData;
  let worker: WorldData;

  beforeAll(() => {
    // The page's island and a worker's island: generated apart from the same seed, as in the game.
    page = generateWorld(islaSantosSpec(), islaSantosGeo(), 1);
    worker = generateWorld(islaSantosSpec(), islaSantosGeo(), 1);
    if (worker.city) worker.city.cacheLimit = 600;
  }, 120_000);

  it('builds exactly what a world worker builds', async () => {
    const pool = new LocalCellPool(page, atOnce);
    // The spawn cell with colliders, a neighbour at a coarser level and one further out.
    for (const [cx, cz, lod, physics] of [[0, -1, 0, true], [1, -1, 1, false], [0, -2, 2, false], [-1, -1, 0, true]] as const) {
      const local = await pool.buildCell(cx, cz, lod, physics);
      const remote = buildCell(worker, cx, cz, lod, physics);
      expect(stripped(local)).toEqual(stripped(remote));
    }
    expect(stripped(await pool.farCity(8, 8))).toEqual(stripped(buildFarChunk(worker, 8, 8)));
    expect((await pool.far()).result).toEqual(buildFarTerrain(worker));
    expect((await pool.overlay()).result).toEqual(buildFarOverlay(worker));
  }, 120_000);

  it('keeps no more blocks cached than a worker does', () => {
    new LocalCellPool(page, atOnce);
    expect(page.city!.cacheLimit).toBe(LOCAL_BLOCK_CACHE);
    expect(page.city!.cachedBlocks).toBeLessThanOrEqual(LOCAL_BLOCK_CACHE);
    // Built cells are forgotten, as in the worker: the page's cache does not grow with the city.
    expect(page.cachedCells).toBe(0);
  });

  it('runs one job per turn, cells before far city chunks', async () => {
    const hand = byHand();
    const pool = new LocalCellPool(page, hand.schedule);
    const order: string[] = [];
    expect(pool.freeSlots()).toBe(1);
    const far = pool.farCity(8, 8).then(() => order.push('far'));
    // A far city chunk waiting does not hold back a cell.
    expect(pool.freeSlots()).toBe(1);
    const cell = pool.buildCell(1, -1, 2, false).then(() => order.push('cell'));
    // A cell waiting does: the streamer asks again next frame, with the player where they are then.
    expect(pool.freeSlots()).toBe(0);
    expect(pool.inFlight).toBe(2);
    // One turn is asked for at a time, however many jobs wait.
    expect(hand.waiting()).toBe(1);
    hand.step();
    await cell;
    expect(order).toEqual(['cell']);
    expect(pool.freeSlots()).toBe(1);
    hand.step();
    await far;
    expect(order).toEqual(['cell', 'far']);
    expect(pool.inFlight).toBe(0);
    expect(hand.waiting()).toBe(0);
    expect(pool.jobsRun).toBe(2);
  });

  it('rests between jobs once play starts, so the game keeps its frame rate', async () => {
    expect(restAfter(30, 'boot')).toBe(0);
    // A 30 ms job rests 45 ms: building takes 40 % of the thread at most.
    expect(restAfter(30, 'play')).toBeCloseTo(45, 9);
    for (const pace of ['boot', 'play'] as const) {
      const hand = byHand();
      const pool = new LocalCellPool(page, hand.schedule);
      pool.pace = pace;
      // As the streamer does: the next cell is asked for when the last one is answered.
      const first = pool.buildCell(1, -1, 2, false).then(() => pool.buildCell(2, -1, 2, false));
      expect(hand.rests).toEqual([0]);
      hand.step();
      await Promise.resolve();
      await Promise.resolve();
      expect(hand.waiting()).toBe(1);
      const rest = hand.rests[1]!;
      const wanted = restAfter(pool.lastJobMs, pace);
      expect(rest).toBeLessThanOrEqual(wanted + 1e-6);
      expect(rest).toBeGreaterThanOrEqual(wanted - 5);
      if (pace === 'play') expect(rest).toBeGreaterThan(0);
      hand.step();
      await first;
      expect(pool.jobsRun).toBe(2);
    }
  });

  it('turns away and rejects jobs once disposed', async () => {
    const hand = byHand();
    const pool = new LocalCellPool(page, hand.schedule);
    const waiting = pool.buildCell(0, -1, 2, false);
    pool.dispose();
    await expect(waiting).rejects.toThrow(/disposed/);
    await expect(pool.farCity(8, 8)).rejects.toThrow(/disposed/);
    expect(pool.freeSlots()).toBe(0);
    // A turn that was already asked for runs nothing.
    hand.step();
    expect(pool.jobsRun).toBe(0);
  });
});

describe('world workers to start', () => {
  it('follows the quality profile: none on a phone, one per core but one elsewhere', () => {
    expect(worldWorkers(0, null, 6)).toBe(0);
    expect(worldWorkers(4, null, 8)).toBe(4);
    expect(worldWorkers(4, null, 3)).toBe(2);
    expect(worldWorkers(4, null, 1)).toBe(1);
    expect(worldWorkers(2, null, 4)).toBe(2);
  });

  it('takes ?workers=n over the profile, 0 included', () => {
    expect(worldWorkers(4, '0', 8)).toBe(0);
    expect(worldWorkers(0, '2', 8)).toBe(2);
    expect(worldWorkers(4, '99', 8)).toBe(8);
    expect(worldWorkers(4, '', 8)).toBe(4);
    expect(worldWorkers(4, 'many', 8)).toBe(4);
    expect(worldWorkers(4, '-3', 8)).toBe(0);
  });
});
