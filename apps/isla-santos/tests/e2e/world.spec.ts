import { expect, test, type Page } from '@playwright/test';

/**
 * World streaming end to end: the spawn is preloaded at boot, cells and colliders stream in
 * around the (fly) camera after teleports, WorldQuery.isReady turns true, ground heights are
 * sane, and physics rays cast straight down land on the surface the queries report, also
 * exactly on cell borders (nothing can fall through between two cells).
 *
 * quality=low keeps the LOD rings small; SwiftShader is slow, so waits are generous and nothing
 * here measures frame rate.
 */

interface WorldInfo {
  cells: { visualByLod: number[]; visual: number; physics: number; inFlight: number; pending: number };
  colliders: number;
  buildMsByLod: Array<{ lod: number | string; count: number; avg: number; max: number }>;
}
interface RayLine { samples: number; misses: number; maxErr: number; meanErr: number; over: number }
interface Place { x: number; z: number; y: number; name: string }

async function call<T>(page: Page, name: string, ...args: unknown[]): Promise<T> {
  return (await page.evaluate(([n, a]) => window.__ISLA__.call(n as string, ...(a as unknown[])), [name, args] as const)) as T;
}

/** Rays along a segment must all hit, and land within `tol` m of surfaceBelow for most samples. */
async function expectSolid(page: Page, label: string, x0: number, z0: number, x1: number, z1: number, samples: number, tol = 0.35): Promise<RayLine> {
  const r = await call<RayLine>(page, 'worldRayLine', x0, z0, x1, z1, samples);
  console.log(`${label.padEnd(28)} rays ${r.samples} misses ${r.misses} max |Δ| ${r.maxErr.toFixed(3)} m mean ${r.meanErr.toFixed(3)} m over ${tol} m: ${r.over}`);
  expect(r.samples, label).toBe(samples);
  expect(r.misses, `${label}: rays that found no collider`).toBe(0);
  expect(r.over / r.samples, `${label}: share of rays off the queried surface by > ${tol} m`).toBeLessThan(0.05);
  return r;
}

test('world streams around the camera; colliders match the queries, also on cell borders', async ({ page }) => {
  test.setTimeout(600_000);
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto('/?quality=low');
  await page.waitForFunction(() => window.__ISLA__?.ready === true || !!window.__ISLA__?.error, undefined, { timeout: 240_000 });
  expect(await page.evaluate(() => window.__ISLA__.error)).toBeNull();

  // Boot preloads Plaza de los Santos: colliders and near cells exist before the first frame.
  expect(await call<boolean>(page, 'worldReady', 0, 0, 80)).toBe(true);
  const boot = await call<WorldInfo>(page, 'worldInfo');
  console.log('after boot', JSON.stringify(boot.cells), 'colliders', boot.colliders);
  expect(boot.cells.physics).toBeGreaterThanOrEqual(4);
  expect(boot.cells.visual).toBeGreaterThan(8);
  expect(boot.colliders).toBeGreaterThan(4);
  const plaza = await call<number>(page, 'groundHeight', 0, 0);
  expect(plaza).toBeGreaterThan(5);
  expect(plaza).toBeLessThan(200);

  // Four cells meet at the plaza (cell size 256 m, origin at a corner): probe both border lines.
  await expectSolid(page, 'border z = 0', -200, 0, 200, 0, 401);
  await expectSolid(page, 'border x = 0', 0, -200, 0, 200, 401);

  const places = ['vespucci_pier', 'isi_terminal', 'corona_dam_poi', 'container_terminal'];
  for (const id of places) {
    const t0 = Date.now();
    const p = await call<Place>(page, 'teleportTo', id, 70, 45);
    await page.waitForFunction(([x, z]) => window.__ISLA__.call('worldReady', x, z, 60) === true, [p.x, p.z] as const, { timeout: 150_000, polling: 250 });
    const settle = await call<{ settled: boolean; ms: number }>(page, 'worldSettle', 120_000);
    const info = await call<WorldInfo>(page, 'worldInfo');
    console.log(`${id.padEnd(20)} ready after ${Date.now() - t0} ms, settled ${settle.settled} (${settle.ms} ms) cells ${JSON.stringify(info.cells.visualByLod)} physics ${info.cells.physics}`);
    expect(info.cells.visualByLod[0], `${id}: near LOD cells`).toBeGreaterThan(0);
    const g = await call<number>(page, 'groundHeight', p.x, p.z);
    expect(Number.isFinite(g), id).toBe(true);
    expect(g, id).toBeGreaterThan(-80);
    expect(g, id).toBeLessThan(1400);
    expect((await call<string>(page, 'cameraPose') as unknown as { location: string }).location.length, id).toBeGreaterThan(0);
    // A cell border runs through every 256 m: probe a 120 m line across the place and the nearest border.
    await expectSolid(page, `${id} across`, p.x - 60, p.z, p.x + 60, p.z, 121);
    const bx = Math.round(p.x / 256) * 256;
    await expectSolid(page, `${id} border x = ${bx}`, bx, p.z - 50, bx, p.z + 50, 101);
  }
  expect(errors).toEqual([]);
});
