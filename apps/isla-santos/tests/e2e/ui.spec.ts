import { expect, test } from '@playwright/test';

const state = (page: import('@playwright/test').Page) =>
  page.evaluate(() => ({ ui: window.__ISLA__.call('ui') as { screens: string[]; waypoint: unknown; toasts: string[] }, engine: window.__ISLA__.call('engineState') as { paused: boolean } }));

test('HUD, map and pause menu respond to the keyboard', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto('/?quality=low');
  await page.waitForFunction(() => window.__ISLA__?.ready === true || !!window.__ISLA__?.error, null, { timeout: 90_000 });
  expect(await page.evaluate(() => window.__ISLA__.error)).toBeNull();

  // Automation skips the title screen and starts in gameplay with the HUD up.
  await expect(page.locator('.hud-minimap canvas')).toBeVisible();
  expect((await state(page)).ui.screens).toEqual([]);

  // M opens the map; Esc goes back.
  await page.keyboard.press('KeyM');
  await expect(page.locator('[data-screen="map"]')).toBeVisible();
  expect((await state(page)).engine.paused).toBe(true);
  await page.keyboard.press('Escape');
  await expect(page.locator('[data-screen="map"]')).toHaveCount(0);

  // Esc opens the pause menu and pauses single-player; Resume unpauses.
  await page.keyboard.press('Escape');
  await expect(page.locator('[data-screen="pause"]')).toBeVisible();
  expect((await state(page)).engine.paused).toBe(true);
  await page.getByRole('button', { name: /^Resume/ }).click();
  await expect(page.locator('[data-screen="pause"]')).toHaveCount(0);
  expect((await state(page)).engine.paused).toBe(false);

  // Settings reached from pause, and Esc walks back through the stack.
  await page.keyboard.press('Escape');
  await page.getByRole('button', { name: /^Settings/ }).click();
  await expect(page.locator('[data-screen="settings"]')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.locator('[data-screen="pause"]')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.locator('[data-screen="pause"]')).toHaveCount(0);

  // The HUD API that gameplay uses: waypoint set from the map by clicking.
  await page.keyboard.press('KeyM');
  const canvas = page.locator('[data-screen="map"] canvas');
  const box = (await canvas.boundingBox())!;
  await page.mouse.click(box.x + box.width * 0.6, box.y + box.height * 0.4);
  expect((await state(page)).ui.waypoint).not.toBeNull();
  await page.mouse.click(box.x + box.width * 0.6, box.y + box.height * 0.4, { button: 'right' });
  expect((await state(page)).ui.waypoint).toBeNull();
  await page.keyboard.press('Escape');

  // Notifications render with key chips for the player's bindings.
  await page.evaluate(() => window.__ISLA__.call('hud', 'notify', 'Press [[interact]] to talk', { durationS: 30 }));
  await expect(page.locator('.toast .key', { hasText: 'E' })).toBeVisible();

  expect(errors).toEqual([]);
});
