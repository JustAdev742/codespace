import { expect, test } from '@playwright/test';

test('every synthesised sound renders finite, audible output and the mixer runs', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto('/?quality=low');
  await page.waitForFunction(() => window.__ISLA__?.ready === true || !!window.__ISLA__?.error, null, { timeout: 90_000 });
  expect(await page.evaluate(() => window.__ISLA__.error)).toBeNull();

  const results = (await page.evaluate(() => window.__ISLA__.call('audioSelfTest'))) as Record<string, { peak: number; rms: number; finite: boolean }>;
  const names = Object.keys(results);
  expect(names.length).toBeGreaterThanOrEqual(30);
  const report = names.map((n) => `${n.padEnd(20)} peak ${results[n]!.peak.toFixed(3)} rms ${results[n]!.rms.toFixed(4)}`).join('\n');
  console.log(report);
  for (const n of names) {
    const r = results[n]!;
    expect(r.finite, n).toBe(true);
    expect(r.peak, `${n} is silent`).toBeGreaterThan(0.01);
    expect(r.peak, `${n} is far too hot`).toBeLessThan(2);
  }

  // Live context: autoplay is allowed in the test browser, so the graph is running.
  const state = (await page.evaluate(() => window.__ISLA__.call('audioState'))) as { context: string; layers: Record<string, number> };
  expect(state.context).toBe('running');
  expect(Object.keys(state.layers)).toEqual(expect.arrayContaining(['traffic', 'surf', 'wind', 'rain', 'insects']));

  // Spatial one-shots and ambient events play without errors.
  await page.evaluate(() => {
    window.__ISLA__.call('audioPlay', 'gunshot_pistol', 30, 2, 0);
    window.__ISLA__.call('audioPlay', 'explosion', 300, 2, 100);
    window.__ISLA__.call('audioAmbient', 'gullCall');
    window.__ISLA__.call('audioSpace', 'tunnel');
  });
  await page.waitForTimeout(500);
  const after = (await page.evaluate(() => window.__ISLA__.call('audioState'))) as { space: string; eventsFired: Record<string, number> };
  expect(after.space).toBe('tunnel');
  expect(after.eventsFired.gullCall).toBe(1);
  expect(errors).toEqual([]);
});
