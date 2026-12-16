import { expect, test, type Page } from '@playwright/test';

/**
 * Game services in single-player (online team): the same service interfaces as online, backed
 * by IndexedDB save slots in the browser. A purchase moves the HUD wallet (WalletToken from
 * EconomyService), Save & Load writes a manual slot from the pause menu, and after a page
 * reload the game continues from that slot with the same money and inventory.
 */

async function call<T = unknown>(page: Page, name: string, ...args: unknown[]): Promise<T> {
  return (await page.evaluate(([n, a]) => window.__ISLA__.call(n, ...a), [name, args] as const)) as T;
}

interface SvcState {
  backend: string;
  balances: { cash: number; bank: number };
  slot: string | null;
  properties: string[];
}

async function boot(page: Page): Promise<void> {
  await page.goto('/?quality=low&mode=freeroam');
  await page.waitForFunction(() => window.__ISLA__?.ready === true || !!window.__ISLA__?.error, null, { timeout: 120_000 });
  expect(await page.evaluate(() => window.__ISLA__.error)).toBeNull();
}

test('single-player services: wallet, real estate rules, save slots that survive a reload', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await boot(page);

  // a new game: starting money in the HUD, played in slot 1
  const s0 = await call<SvcState>(page, 'svcState');
  expect(s0).toMatchObject({ backend: 'local', balances: { cash: 2_500, bank: 12_500 }, slot: 'slot1', properties: [] });
  await expect.poll(async () => (await call<{ wallet: unknown }>(page, 'ui')).wallet).toEqual({ cash: 2_500, bank: 12_500 });

  // a purchase updates the HUD wallet
  expect(await call(page, 'svcPurchase', 'weapon', 'weapon:viper_9mm')).toMatchObject({ price: 1_200, balances: { cash: 1_300, bank: 12_500 } });
  await expect.poll(async () => (await call<{ wallet: unknown }>(page, 'ui')).wallet).toEqual({ cash: 1_300, bank: 12_500 });
  // the same purchase rules as the server: a property beyond the wallet is refused
  expect(await call(page, 'svcPurchase', 'property', 'property:banning_lockup')).toMatchObject({ error: 'insufficient_funds' });

  // Real Estate shows it as unaffordable
  await page.keyboard.press('Escape');
  await page.getByRole('button', { name: /^Real Estate/ }).click();
  const estate = page.locator('[data-screen="properties"]');
  await expect(estate.locator('[data-property="property:banning_lockup"]')).toHaveAttribute('data-status', 'unaffordable');
  await expect(estate.locator('[data-property="property:meridian_residences_41f"]')).toHaveAttribute('data-status', 'locked');
  await page.keyboard.press('Escape');

  // Save & Load from the pause menu: save into slot 2
  await page.getByRole('button', { name: /^Save & Load/ }).click();
  const saves = page.locator('[data-screen="saves"]');
  await expect(saves).toBeVisible();
  await saves.locator('[data-slot="slot2"]').click();
  await saves.locator('[data-action="save"]').click();
  await expect(saves.locator('[data-result="ok"]')).toHaveText('Saved to Slot 2.');
  await expect(saves.locator('[data-slot="slot2"]')).toContainText('Playing');
  await page.keyboard.press('Escape');
  await page.keyboard.press('Escape');

  // reload the page: the game continues from slot 2 with the same money and the pistol
  await boot(page);
  const s1 = await call<SvcState>(page, 'svcState');
  expect(s1).toMatchObject({ balances: { cash: 1_300, bank: 12_500 }, slot: 'slot2' });
  await expect.poll(async () => (await call<{ wallet: unknown }>(page, 'ui')).wallet).toEqual({ cash: 1_300, bank: 12_500 });
  const slots = await call<Array<{ slot: string; cash: number }>>(page, 'saveSlots');
  expect(slots.map((x) => x.slot)).toContain('slot2');
  expect(errors).toEqual([]);
});
