import { expect, test, type Page } from '@playwright/test';

/**
 * Sky, time of day and light end to end, on the island at low quality: the start options set
 * the clock, setTime moves the sun and the moon and everything derived from them, the picture
 * is brighter at noon than at midnight (pixels read from the canvas, which the `capture` start
 * option keeps readable), and the game keeps drawing frames while the clock runs 20 times
 * faster and passes midnight.
 *
 * SwiftShader is slow: waits are generous and nothing here measures frame rate.
 */

interface EnvState {
  time: number;
  clock: string;
  day: number;
  speed: number;
  hoursPerSecond: number;
  weather: string;
  sun: { elevation: number; azimuth: number; light: number[] };
  moon: { elevation: number; azimuth: number; phase: number; light: number[] };
  night: number;
  dark: number;
  stars: number;
  exposure: number;
  exposureTarget: number;
  keyLight: { isMoon: boolean; direction: number[]; color: number[]; intensity: number };
  ambient: { skyIrradiance: number[]; zenith: number[]; horizon: number[] };
  fog: { visibility: number; haze: number };
  cost: { keyframes: number; envRefreshes: number };
}
interface EngineState { frame: number; simTime: number; paused: boolean }

async function call<T>(page: Page, name: string, ...args: unknown[]): Promise<T> {
  return (await page.evaluate(([n, a]) => window.__ISLA__.call(n as string, ...(a as unknown[])), [name, args] as const)) as T;
}

/** Wait until the engine has drawn `count` more frames. */
async function frames(page: Page, count: number): Promise<void> {
  const start = (await call<EngineState>(page, 'engineState')).frame;
  await page.waitForFunction(([s, c]) => (window.__ISLA__.call('engineState') as { frame: number }).frame >= s + c, [start, count] as const, { timeout: 120_000, polling: 200 });
}

/** Mean brightness (0–255, Rec. 709 luma of the displayed values) of the whole picture and of its top third. */
async function brightness(page: Page): Promise<{ all: number; top: number }> {
  return await page.evaluate(() => {
    const game = document.getElementById('game-canvas') as HTMLCanvasElement;
    const w = 96, h = 54;
    const c = document.createElement('canvas');
    c.width = w;
    c.height = h;
    const g = c.getContext('2d')!;
    g.drawImage(game, 0, 0, w, h);
    const px = g.getImageData(0, 0, w, h).data;
    let all = 0, top = 0, nTop = 0;
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const i = (y * w + x) * 4;
        const l = 0.2126 * px[i]! + 0.7152 * px[i + 1]! + 0.0722 * px[i + 2]!;
        all += l;
        if (y < h / 3) {
          top += l;
          nTop++;
        }
      }
    }
    return { all: all / (w * h), top: top / nTop };
  });
}

test('the clock drives sun, moon, light and the picture; frames keep coming at 20x', async ({ page }) => {
  test.setTimeout(600_000);
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(`pageerror: ${e.message}`));
  page.on('console', (m) => {
    if (m.type() === 'error') errors.push(`console: ${m.text()}`);
  });
  await page.goto('/?quality=low&capture&notitle&time=12&timeSpeed=0');
  await page.waitForFunction(() => window.__ISLA__?.ready === true || !!window.__ISLA__?.error, undefined, { timeout: 240_000 });
  expect(await page.evaluate(() => window.__ISLA__.error)).toBeNull();
  await call(page, 'worldSettle', 120_000);

  // Start options: noon, clock stopped.
  await frames(page, 3);
  const noon = await call<EnvState>(page, 'environmentState');
  console.log('noon', JSON.stringify({ time: noon.time, sun: noon.sun, night: noon.night, exposure: noon.exposure, key: noon.keyLight.intensity }));
  expect(noon.time).toBeCloseTo(12, 6);
  expect(noon.speed).toBe(0);
  expect(noon.day).toBe(1);
  expect(noon.weather).toBe('clear');
  expect(noon.night).toBe(0);
  expect(noon.sun.elevation).toBeGreaterThan(60);
  expect(noon.keyLight.isMoon).toBe(false);
  expect(noon.keyLight.intensity).toBeGreaterThan(1);
  expect(noon.keyLight.direction[1]).toBeGreaterThan(0.8);
  expect(noon.stars).toBe(0);
  expect(noon.cost.keyframes).toBeGreaterThanOrEqual(2);
  expect(noon.cost.envRefreshes).toBeGreaterThanOrEqual(1);
  const noonPicture = await brightness(page);

  // Sunset: the sun is low in the west, its light weaker and redder, the horizon warm.
  await call(page, 'setTime', 19);
  await frames(page, 2);
  const dusk = await call<EnvState>(page, 'environmentState');
  expect(dusk.time).toBeCloseTo(19, 6);
  expect(dusk.sun.elevation).toBeGreaterThan(0);
  expect(dusk.sun.elevation).toBeLessThan(8);
  expect(dusk.sun.azimuth).toBeGreaterThan(260);
  expect(dusk.sun.azimuth).toBeLessThan(300);
  expect(dusk.sun.light[0]! / dusk.sun.light[2]!).toBeGreaterThan(2 * (noon.sun.light[0]! / noon.sun.light[2]!));
  expect(dusk.keyLight.intensity).toBeLessThan(noon.keyLight.intensity);
  expect(dusk.exposure).toBeGreaterThan(noon.exposure);

  // Half past midnight on day 1: night, a bright moon up, stars out, the eye adapted.
  await call(page, 'setTime', 0.5);
  await frames(page, 3);
  const night = await call<EnvState>(page, 'environmentState');
  console.log('night', JSON.stringify({ time: night.time, sun: night.sun.elevation, moon: night.moon, night: night.night, exposure: night.exposure, key: night.keyLight }));
  expect(night.time).toBeCloseTo(0.5, 6);
  expect(night.night).toBe(1);
  expect(night.sun.elevation).toBeLessThan(-30);
  expect(night.moon.elevation).toBeGreaterThan(20);
  expect(night.keyLight.isMoon).toBe(true);
  expect(night.keyLight.intensity).toBeGreaterThan(0);
  expect(night.keyLight.intensity).toBeLessThan(noon.keyLight.intensity / 5);
  expect(night.stars).toBeGreaterThan(0.2);
  expect(night.exposure).toBeGreaterThan(noon.exposure * 1.8);
  const nightPicture = await brightness(page);
  console.log('picture', JSON.stringify({ noon: noonPicture, night: nightPicture }));
  // Readable, not black; and clearly darker than noon, the sky most of all.
  expect(nightPicture.all).toBeGreaterThan(8);
  expect(noonPicture.all).toBeGreaterThan(nightPicture.all * 1.4);
  expect(noonPicture.all - nightPicture.all).toBeGreaterThan(25);
  expect(noonPicture.top).toBeGreaterThan(nightPicture.top * 1.4);

  // 20x: the clock runs, frames keep coming, midnight increments the day.
  await call(page, 'setTime', 23.97);
  expect(await call<number>(page, 'setTimeSpeed', 20)).toBe(20);
  const before = await call<EnvState>(page, 'environmentState');
  expect(before.hoursPerSecond).toBeCloseTo((24 / 2880) * 20, 9);
  const f0 = (await call<EngineState>(page, 'engineState')).frame;
  await page.waitForFunction(() => (window.__ISLA__.call('environmentState') as { day: number }).day === 2, undefined, { timeout: 240_000, polling: 250 });
  await frames(page, 5);
  const after = await call<EnvState>(page, 'environmentState');
  const f1 = (await call<EngineState>(page, 'engineState')).frame;
  console.log(`20x: ${f1 - f0} frames, clock ${before.clock} day ${before.day} → ${after.clock} day ${after.day}`);
  expect(f1 - f0).toBeGreaterThanOrEqual(5);
  expect(after.day).toBe(2);
  expect(after.time).toBeLessThan(2);
  // The moon has moved on with the day.
  expect(after.moon.phase).not.toBe(night.moon.phase);
  expect(await call<number>(page, 'setTimeSpeed', 1)).toBe(1);

  expect(errors, errors.join('\n')).toEqual([]);
});
