import { expect, test } from '@playwright/test';

test('game boots, renders frames and exposes the debug API', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto('/?quality=low');
  await page.waitForFunction(() => window.__ISLA__?.ready === true || !!window.__ISLA__?.error, undefined, { timeout: 150_000 });
  expect(await page.evaluate(() => window.__ISLA__.error)).toBeNull();
  const before = (await page.evaluate(() => window.__ISLA__.call('engineState'))) as { frame: number };
  await page.waitForTimeout(1500);
  const after = (await page.evaluate(() => window.__ISLA__.call('engineState'))) as { frame: number };
  expect(after.frame).toBeGreaterThan(before.frame);
  expect(errors).toEqual([]);
});
