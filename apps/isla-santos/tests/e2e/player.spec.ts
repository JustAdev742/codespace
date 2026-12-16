import { expect, test, type Page } from '@playwright/test';

interface PlayerState {
  position: { x: number; y: number; z: number };
  velocity: { x: number; y: number; z: number };
  mode: string;
  grounded: boolean;
  settling: boolean;
  loaded: boolean;
}
interface CameraState {
  position: { x: number; y: number; z: number };
  pivot: { x: number; y: number; z: number };
  distance: number;
}

const call = <T>(page: Page, name: string, ...args: unknown[]) =>
  page.evaluate(([n, a]) => window.__ISLA__.call(n as string, ...(a as unknown[])), [name, args] as const) as Promise<T>;
const player = (page: Page) => call<PlayerState>(page, 'player');
/** Run fixed steps now (the real-time loop keeps running too; assertions leave room for it). */
const advance = (page: Page, frames: number) => call<number>(page, 'advance', frames, 1 / 60);

// Without the city (world lane not merged on this branch) the game boots into the test range,
// whose fixtures these positions refer to: src/client/gameplay/testRangeLayout.ts.
test('the player walks, climbs stairs, jumps and swims in the running game', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto('/?quality=low');
  await page.waitForFunction(() => window.__ISLA__?.ready === true || !!window.__ISLA__?.error, null, { timeout: 150_000 });
  expect(await page.evaluate(() => window.__ISLA__.error)).toBeNull();
  await expect.poll(async () => {
    const p = await player(page);
    return p.loaded && !p.settling;
  }, { timeout: 90_000 }).toBe(true);

  // W walks the way the camera looks (north at spawn); the camera follows from behind.
  const start = await player(page);
  await page.keyboard.down('KeyW');
  await advance(page, 60);
  await page.keyboard.up('KeyW');
  const walked = await player(page);
  expect(start.position.z - walked.position.z).toBeGreaterThan(2);
  expect(Math.abs(walked.position.x - start.position.x)).toBeLessThan(0.3);
  const cam = await call<CameraState>(page, 'camera');
  expect(cam.position.z).toBeGreaterThan(walked.position.z + 1.5);
  expect(cam.position.y).toBeGreaterThan(walked.position.y + 1);

  // Ten 18 cm stairs at a run, onto the 1.8 m landing, without leaving the ground.
  await call(page, 'teleport', -10.5, 0, -5, 0);
  await call(page, 'playerIntent', 0, -1, false, 110);
  await advance(page, 110);
  const top = await player(page);
  expect(top.position.y).toBeCloseTo(1.82, 1);
  expect(top.position.z).toBeLessThan(-11);
  expect(top.grounded).toBe(true);

  // A jump in place rises over half a metre and lands.
  await call(page, 'teleport', 0, 0, 6, 0);
  await advance(page, 5);
  await call(page, 'playerIntent', 0, 0, false, 1, true);
  await advance(page, 18);
  expect((await player(page)).position.y).toBeGreaterThan(0.5);
  await advance(page, 60);
  const landed = await player(page);
  expect(landed.position.y).toBeLessThan(0.05);
  expect(landed.grounded).toBe(true);

  // Down the ramp into the pool: swimming at the surface, the camera above the water.
  await call(page, 'teleport', 30, 0, -20, 0);
  await call(page, 'playerIntent', 0, -1, false, 260);
  await advance(page, 260);
  const swim = await player(page);
  expect(swim.mode).toBe('swimming');
  expect(swim.position.y).toBeCloseTo(-0.25 - 1.38, 1);
  await advance(page, 2);
  expect((await call<CameraState>(page, 'camera')).position.y).toBeGreaterThan(-0.25);

  expect(errors).toEqual([]);
});
