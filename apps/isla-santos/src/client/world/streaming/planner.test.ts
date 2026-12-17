import { describe, expect, it } from 'vitest';
import { cellKey, keyCx, keyCz, lodResolution, rectDistance, ringsFor, STREAM_CELL, StreamingPlanner, type Focus, type StreamingConfig } from './planner';

const config = (over: Partial<StreamingConfig> = {}): StreamingConfig => ({
  lodDistances: [220, 480, 900, 1400],
  physicsRadius: 300,
  hysteresis: 40,
  minCx: -32,
  maxCx: 31,
  minCz: -35,
  maxCz: 32,
  ...over,
});

const cam = (x: number, z: number, height = 2, extra: Partial<Focus> = {}): Focus => ({ x, z, height, visual: true, physics: false, ...extra });
const player = (x: number, z: number): Focus => ({ x, z, height: 2, visual: false, physics: true });

/** Run updates, completing every job immediately, until nothing is left to do. */
function settle(p: StreamingPlanner, foci: Focus[], capacity = 1000): number {
  let jobs = 0;
  for (let i = 0; i < 50; i++) {
    const r = p.update(foci, capacity);
    for (const j of r.jobs) p.complete(j.key, j.lod, j.physics);
    jobs += r.jobs.length;
    if (r.jobs.length === 0 && r.pendingCount === 0) break;
  }
  return jobs;
}

describe('streaming planner', () => {
  it('packs and unpacks cell keys, including negative cells', () => {
    for (const [cx, cz] of [[0, 0], [-1, -1], [-32, 31], [17, -35]] as const) {
      const k = cellKey(cx, cz);
      expect(keyCx(k)).toBe(cx);
      expect(keyCz(k)).toBe(cz);
    }
    expect(lodResolution(0)).toBe(129);
    expect(lodResolution(3)).toBe(17);
  });

  it('builds LOD rings from view distance and LOD bias', () => {
    expect(ringsFor(1400, 1.3)).toEqual([286, 624, 1170, 1400]);
    expect(ringsFor(900, 1)).toEqual([220, 480, 900]);
    expect(ringsFor(600, 0.7)).toEqual([154, 336, 600]);
    const r = ringsFor(2200, 1.7);
    expect(r.length).toBe(4);
    expect(r[r.length - 1]).toBe(2200);
  });

  it('measures distance to the nearest point of a cell', () => {
    expect(rectDistance(10, 10, 0, 0)).toBe(0);
    expect(rectDistance(-10, 10, 0, 0)).toBe(10);
    expect(rectDistance(-3, -4, 0, 0)).toBe(5);
    expect(rectDistance(STREAM_CELL + 6, STREAM_CELL + 8, 0, 0)).toBe(10);
  });

  it('assigns LODs by ring around the camera and loads nearest cells first', () => {
    const p = new StreamingPlanner(config());
    const r = p.update([cam(128, 128)], 10_000);
    const byKey = new Map(r.jobs.map((j) => [j.key, j]));
    expect(byKey.get(cellKey(0, 0))!.lod).toBe(0);
    expect(byKey.get(cellKey(1, 0))!.lod).toBe(0); // 128 m away
    expect(byKey.get(cellKey(2, 0))!.lod).toBe(1); // 384 m away
    expect(byKey.get(cellKey(4, 0))!.lod).toBe(2); // 896 m away
    expect(byKey.get(cellKey(5, 0))!.lod).toBe(3); // 1152 m away
    expect(byKey.has(cellKey(7, 0))).toBe(false); // 1664 m: far terrain only
    // Sorted by priority: the cell under the camera first, then its neighbours.
    expect(r.jobs[0]!.key).toBe(cellKey(0, 0));
    for (let i = 1; i < r.jobs.length; i++) expect(r.jobs[i]!.priority).toBeGreaterThanOrEqual(r.jobs[i - 1]!.priority);
    // Every wanted cell lies within the view distance.
    for (const j of r.jobs) expect(rectDistance(128, 128, j.cx, j.cz)).toBeLessThan(1400);
  });

  it('a high camera sees fine LODs only close below it', () => {
    const p = new StreamingPlanner(config());
    const low = p.update([cam(128, 128, 2)], 10_000).jobs.filter((j) => j.lod === 0).length;
    const p2 = new StreamingPlanner(config());
    const high = p2.update([cam(128, 128, 400)], 10_000).jobs;
    expect(high.filter((j) => j.lod === 0).length).toBe(0);
    expect(low).toBeGreaterThan(4);
    const p3 = new StreamingPlanner(config());
    expect(p3.update([cam(128, 128, 5000)], 10_000).jobs.length).toBe(0);
  });

  it('respects capacity and never issues a second job for a busy cell', () => {
    const p = new StreamingPlanner(config());
    const r1 = p.update([cam(128, 128)], 3);
    expect(r1.jobs.length).toBe(3);
    const r2 = p.update([cam(128, 128)], 3);
    const first = new Set(r1.jobs.map((j) => j.key));
    for (const j of r2.jobs) expect(first.has(j.key)).toBe(false);
    expect(r2.pendingCount).toBeGreaterThan(r2.jobs.length);
  });

  it('keeps the old LOD visible until the refined one completes', () => {
    const p = new StreamingPlanner(config());
    settle(p, [cam(128, 128)]);
    // Cell (4, 0) is shown at LOD 2. Move the camera next to it.
    expect(p.shownLod(4, 0)).toBe(2);
    const r = p.update([cam(4 * 256 + 128, 128)], 10_000);
    const job = r.jobs.find((j) => j.key === cellKey(4, 0))!;
    expect(job.lod).toBe(0);
    expect(p.shownLod(4, 0)).toBe(2); // still the old mesh
    expect(r.drops.find((d) => d.key === cellKey(4, 0))).toBeUndefined();
    p.complete(job.key, job.lod, job.physics);
    expect(p.shownLod(4, 0)).toBe(0);
  });

  it('applies hysteresis at ring boundaries and when unloading', () => {
    const p = new StreamingPlanner(config());
    // Camera so that cell (2,0)'s nearest edge (x = 512) is 470 m away: LOD 1 (ring ends at 480).
    settle(p, [cam(42, 128)]);
    expect(p.shownLod(2, 0)).toBe(1);
    // 500 m away: beyond 480 but inside 480 + 40 → stays LOD 1, no job.
    const r1 = p.update([cam(12, 128)], 10_000);
    expect(r1.jobs.find((j) => j.key === cellKey(2, 0))).toBeUndefined();
    expect(p.shownLod(2, 0)).toBe(1);
    // 530 m: beyond the band → coarsens to LOD 2.
    const r2 = p.update([cam(-18, 128)], 10_000);
    expect(r2.jobs.find((j) => j.key === cellKey(2, 0))!.lod).toBe(2);
    // Unloading: a cell 1420 m away stays (band), 1460 m away is dropped.
    const q = new StreamingPlanner(config());
    settle(q, [cam(128, 128)]);
    const cx = 5; // nearest edge x = 1280
    expect(q.shownLod(cx, 0)).toBe(3); // 1152 m
    expect(q.update([cam(1280 - 1420, 128)], 10_000).drops.find((d) => d.key === cellKey(cx, 0))).toBeUndefined();
    const d = q.update([cam(1280 - 1460, 128)], 10_000).drops.find((x) => x.key === cellKey(cx, 0));
    expect(d).toBeDefined();
    expect(d!.visual).toBe(true);
    expect(q.shownLod(cx, 0)).toBe(-1);
  });

  it('streams colliders around the player even when the camera is far away', () => {
    const p = new StreamingPlanner(config());
    const foci = [cam(5000, 5000, 300), player(100, 100)];
    settle(p, foci);
    expect(p.hasPhysics(0, 0)).toBe(true);
    expect(p.isReady(100, 100, 150)).toBe(true);
    expect(p.isReady(100, 100, 600)).toBe(false);
    // The player's cells have physics but no visual LOD (the camera is far).
    expect(p.shownLod(0, 0)).toBe(-1);
    // Physics jobs come before visual jobs of similar distance.
    const q = new StreamingPlanner(config());
    const r = q.update([cam(100, 100), player(100, 100)], 10_000);
    expect(r.jobs[0]!.physics).toBe(true);
    // Moving the player away drops the colliders (beyond radius + hysteresis).
    const r2 = p.update([cam(5000, 5000, 300), player(3000, 100)], 10_000);
    expect(r2.drops.some((dr) => dr.key === cellKey(0, 0) && dr.physics)).toBe(true);
    expect(p.hasPhysics(0, 0)).toBe(false);
  });

  it('treats cells outside the world range as ready (open sea) and never requests them', () => {
    const p = new StreamingPlanner(config({ minCx: 0, maxCx: 3, minCz: 0, maxCz: 3 }));
    const r = p.update([cam(-2000, -2000), player(-2000, -2000)], 10_000);
    expect(r.jobs.length).toBe(0);
    expect(p.isReady(-2000, -2000, 200)).toBe(true);
  });

  it('discards results of jobs for cells dropped while the job was running', () => {
    const p = new StreamingPlanner(config());
    const r = p.update([cam(128, 128)], 1);
    const job = r.jobs[0]!;
    p.update([cam(20_000, 20_000)], 0); // camera leaves: cell no longer wanted
    const keep = p.complete(job.key, job.lod, job.physics);
    expect(keep.visual).toBe(false);
    expect(p.shownLod(job.cx, job.cz)).toBe(-1);
    p.update([cam(20_000, 20_000)], 0);
    expect(p.counts().tracked).toBe(0);
  });

  it('retries a failed job after a wait that doubles with each failure in a row', () => {
    const p = new StreamingPlanner(config());
    const j = p.update([cam(128, 128)], 1).jobs[0]!;
    expect(p.busy(j.cx, j.cz)).toBe(true);
    /** Plans until the planner hands out this cell again (other cells get the slot meanwhile). */
    const plansUntilRetry = (): number => {
      for (let n = 1; n <= 100; n++) {
        const jobs = p.update([cam(128, 128)], 1).jobs;
        const mine = jobs.find((x) => x.key === j.key);
        if (mine) return n;
        for (const o of jobs) p.complete(o.key, o.lod, o.physics);
      }
      return -1;
    };
    p.fail(j.key);
    expect(p.busy(j.cx, j.cz)).toBe(false);
    const first = plansUntilRetry();
    p.fail(j.key);
    const second = plansUntilRetry();
    expect(first).toBeGreaterThan(1);
    expect(second).toBe(2 * first - 1);
    // A success clears the count: the next failure waits the first, short time again.
    p.complete(j.key, 0, true);
    p.update([cam(20_000, 20_000)], 0);
    const k = p.update([cam(128, 128)], 1).jobs[0]!;
    expect(k.key).toBe(j.key);
  });

  it('is deterministic for the same inputs', () => {
    const run = () => {
      const p = new StreamingPlanner(config());
      const out: string[] = [];
      for (const f of [cam(128, 128), cam(700, -300, 30, { dirX: 1, dirZ: 0 }), cam(-1500, 900, 120)]) {
        const r = p.update([f, player(f.x, f.z)], 7);
        for (const j of r.jobs) {
          out.push(`${j.key}:${j.lod}:${j.physics}`);
          p.complete(j.key, j.lod, j.physics);
        }
        for (const d of r.drops) out.push(`drop ${d.key}`);
      }
      return out.join('|');
    };
    expect(run()).toBe(run());
  });

  it('prefers cells in front of the camera', () => {
    const p = new StreamingPlanner(config());
    const r = p.update([cam(128, 128, 2, { dirX: 1, dirZ: 0 })], 10_000);
    const ahead = r.jobs.find((j) => j.key === cellKey(3, 0))!;
    const behind = r.jobs.find((j) => j.key === cellKey(-3, 0))!;
    expect(ahead.priority).toBeLessThan(behind.priority);
  });
});
