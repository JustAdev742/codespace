import { expect, test, type Page } from '@playwright/test';

interface PlayerState {
  position: { x: number; y: number; z: number };
  velocity: { x: number; y: number; z: number };
  mode: string;
  settling: boolean;
  loaded: boolean;
  vehicle: { modelId: string; gear: number; rpm: number } | null;
}
interface CarState {
  id: string;
  model: string;
  driver: string | null;
  speed: number;
  position: { x: number; y: number; z: number };
  heading: number;
  loaded: boolean;
}
interface CameraState {
  position: { x: number; y: number; z: number };
  driving: boolean;
}

const call = <T>(page: Page, name: string, ...args: unknown[]) =>
  page.evaluate(([n, a]) => window.__ISLA__.call(n as string, ...(a as unknown[])), [name, args] as const) as Promise<T>;
const player = (page: Page) => call<PlayerState>(page, 'player');
const cars = (page: Page) => call<CarState[]>(page, 'vehicles');
const advance = (page: Page, frames: number) => call<number>(page, 'advance', frames, 1 / 60);

// Without the city (world lane not merged on this branch) the game boots into the test range,
// whose car park is a row of every catalogue car facing south: testRangeLayout.ts.
test('the player gets in a car, drives it, and gets out', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto('/?quality=low');
  await page.waitForFunction(() => window.__ISLA__?.ready === true || !!window.__ISLA__?.error, null, { timeout: 150_000 });
  expect(await page.evaluate(() => window.__ISLA__.error)).toBeNull();
  await expect.poll(async () => {
    const p = await player(page);
    const c = await cars(page);
    return p.loaded && !p.settling && c.length >= 7 && c.every((v) => v.loaded);
  }, { timeout: 120_000 }).toBe(true);

  // Every car is parked level, at rest, nose south.
  const parked = await cars(page);
  for (const c of parked) {
    expect(Math.abs(c.speed)).toBeLessThan(0.05);
    expect(Math.abs(Math.abs(c.heading) - Math.PI)).toBeLessThan(0.02);
  }
  const car = parked.find((c) => c.model === 'brisa_sereno')!;

  // Facing south the driver's door is on the east side. F there gets in.
  await call(page, 'teleport', car.position.x + 1.6, 0, car.position.z - 0.3, Math.PI);
  await advance(page, 10);
  await page.keyboard.press('KeyF');
  await expect.poll(async () => (await player(page)).mode, { timeout: 10_000 }).toBe('vehicle');
  const inside = await player(page);
  expect(inside.vehicle?.modelId).toBe('brisa_sereno');
  await expect(page.locator('body')).toContainText(/brisa sereno/i);

  // W drives it forward (south); the camera follows from behind and above.
  await page.keyboard.down('KeyW');
  await advance(page, 150);
  await page.keyboard.up('KeyW');
  const moving = await player(page);
  expect(moving.position.z - car.position.z).toBeGreaterThan(8);
  expect(Math.abs(moving.position.x - car.position.x)).toBeLessThan(1);
  expect(Math.hypot(moving.velocity.x, moving.velocity.z)).toBeGreaterThan(5);
  const cam = await call<CameraState>(page, 'camera');
  expect(cam.driving).toBe(true);
  expect(cam.position.z).toBeLessThan(moving.position.z - 3);
  expect(cam.position.y).toBeGreaterThan(moving.position.y + 1.5);
  await expect(page.locator('body')).toContainText(/km\/h/i);

  // F again: the car brakes to a stop and the player steps out by the door.
  await page.keyboard.press('KeyF');
  await expect.poll(async () => {
    await advance(page, 20);
    return (await player(page)).mode;
  }, { timeout: 30_000 }).toBe('onfoot');
  const out = await player(page);
  const left = (await cars(page)).find((c) => c.id === car.id)!;
  expect(left.driver).toBeNull();
  expect(Math.abs(left.speed)).toBeLessThan(1.3);
  expect(Math.hypot(out.position.x - left.position.x, out.position.z - left.position.z)).toBeLessThan(2.5);
  expect(Math.abs(out.position.y)).toBeLessThan(0.1);

  // On foot again: walking works and the camera follows the player, not the car.
  await advance(page, 30);
  expect((await call<CameraState>(page, 'camera')).driving).toBe(false);

  expect(errors).toEqual([]);
});
