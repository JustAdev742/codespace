import { expect, test, type Page } from '@playwright/test';

/**
 * Missions end to end, on the island at the spawn on Saltillo Avenue: the first job (Paper
 * Trail) is offered by its marker and blip, starts when the player walks into the marker, puts
 * its stops on the map as the mission waypoint with a GPS line along the roads, says its lines
 * and objectives, counts down its time limit, and pays at the last stop through the economy
 * service. It then rests for its cooldown, and a second attempt fails when its time runs out.
 *
 * As in traffic.spec.ts, the game is frozen between calls (time scale 0) and advanced with the
 * `simulate` debug command, so mission time does not depend on the frame rate. Banners and
 * subtitles expire in real time, which software rendering can outrun, so every one that
 * appears is recorded in the page as it appears.
 */

interface MissionsState {
  running: { id: string; state: string; stop: number; elapsed: number; remaining: number } | null;
  offered: string[];
  markers: string[];
  cast: Array<{ name: string; x: number; y: number; z: number; heading: number }>;
  results: Array<{ id: string; result: 'passed' | 'failed'; elapsedS: number; reason?: string; cash?: number; bonus?: number; xp?: number; error?: string }>;
  jobs: Array<{ id: string; title: string; start: { x: number; z: number; label: string }; stops: Array<{ x: number; z: number; radius: number; label: string }> }>;
}
interface UiState {
  waypoint: { x: number; z: number; kind?: string } | null;
  blips: Array<{ id: string; icon: string; label?: string }>;
}
interface GpsState { target: { x: number; z: number } | null; points: number; length: number; plans: number; lastPlanMs: number }
interface PlayerState { position: { x: number; y: number; z: number }; mode: string; grounded: boolean; settling: boolean; loaded: boolean }

const SPAWN = { x: 156.2, z: -252.3 };
const JOB = 'mission:paper_trail';

const call = <T>(page: Page, name: string, ...args: unknown[]) =>
  page.evaluate(([n, a]) => window.__ISLA__.call(n as string, ...(a as unknown[])), [name, args] as const) as Promise<T>;
const simulate = (page: Page, seconds: number) => call<number>(page, 'simulate', seconds);
const missions = (page: Page) => call<MissionsState>(page, 'missions');
const ui = (page: Page) => call<UiState>(page, 'ui');
const gps = (page: Page) => call<GpsState>(page, 'gps');
const player = (page: Page) => call<PlayerState>(page, 'player');
/** Names of the job's people standing in the world. */
const castNames = async (page: Page) => (await missions(page)).cast.map((c) => c.name).sort();
/** Waits for someone of the cast to be built, then checks they stand on the walkable ground. */
async function expectStanding(page: Page, name: string): Promise<void> {
  await expect.poll(async () => { await simulate(page, 0.1); return castNames(page); }, { timeout: 180_000 }).toContain(name);
  const c = (await missions(page)).cast.find((x) => x.name === name)!;
  const ground = await call<number>(page, 'groundHeight', c.x, c.z);
  // On the pavement or the ground under it (a kerb is 0.15 m), not floating or buried.
  expect(Math.abs(c.y - ground), `${name} stands at ${c.y} over ground ${ground}`).toBeLessThan(0.4);
}
/** The first banner or subtitle seen so far whose "class|text" matches. */
const seen = (page: Page, re: RegExp) =>
  page.evaluate((src) => (window as unknown as { __hudSeen: string[] }).__hudSeen.find((t) => new RegExp(src).test(t)) ?? null, re.source);
const objective = (page: Page) => page.$eval('.hud-objective', (el) => el.textContent?.trim() ?? '').catch(() => '');
const timer = (page: Page) => page.$eval('.hud-timer', (el) => el.textContent?.trim() ?? '').catch(() => '');

/** Puts the player on the ground at (x, z) and lets the game run until they stand there. */
async function standAt(page: Page, x: number, z: number, heading: number): Promise<void> {
  await call(page, 'respawn', x, z, heading);
  await expect.poll(async () => {
    await simulate(page, 0.5);
    const p = await player(page);
    return p.grounded && !p.settling && Math.hypot(p.position.x - x, p.position.z - z) < 2;
  }, { timeout: 240_000 }).toBe(true);
}

test('a job is offered, taken at its marker, guided by the GPS, paid at its last stop, and fails when time runs out', async ({ page }) => {
  test.setTimeout(1_200_000);
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
  await page.addInitScript(() => {
    const log: string[] = [];
    (window as unknown as { __hudSeen: string[] }).__hudSeen = log;
    const once = new Set<string>();
    new MutationObserver(() => {
      for (const el of document.querySelectorAll('.hud-banner, .hud-subtitle')) {
        const t = `${el.className}|${el.textContent?.trim() ?? ''}`;
        if (!once.has(t)) { once.add(t); log.push(t); }
      }
    }).observe(document, { subtree: true, childList: true, characterData: true });
  });
  await page.goto(`/?quality=low&notitle&spawn=${SPAWN.x},${SPAWN.z},1.571`);
  await page.waitForFunction(() => window.__ISLA__?.ready === true || !!window.__ISLA__?.error, undefined, { timeout: 240_000 });
  expect(await page.evaluate(() => window.__ISLA__.error)).toBeNull();
  await expect.poll(async () => { const p = await player(page); return p.loaded && p.grounded && !p.settling; }, { timeout: 180_000 }).toBe(true);
  await call(page, 'setTimeScale', 0);

  // --- offered: a marker on the street and a blip on the map ------------------------------------
  let m = await missions(page);
  expect(m.offered).toContain(JOB);
  expect(m.markers).toContain(`job:${JOB}`);
  expect((await ui(page)).blips.find((b) => b.id === `job:${JOB}`)?.icon).toBe('mission');
  const job = m.jobs.find((j) => j.id === JOB)!;
  expect(Math.hypot(job.start.x - SPAWN.x, job.start.z - SPAWN.z)).toBeLessThan(25);
  // Marisol waits by her marker, built from the people kit.
  await expectStanding(page, 'Marisol');
  expect(await castNames(page)).toEqual(['Marisol']);

  // --- taken by walking into the marker -----------------------------------------------------------
  await standAt(page, job.start.x - 6, job.start.z, Math.PI / 2);
  await call(page, 'playerIntent', 1, 0, false, 600);
  await expect.poll(async () => { await simulate(page, 0.25); return (await missions(page)).running?.id ?? null; }, { timeout: 240_000 }).toBe(JOB);
  await call(page, 'playerIntent', 0, 0, false, 1);
  await expect.poll(() => seen(page, /hud-banner\|Paper Trail/)).not.toBeNull();
  await expect.poll(() => seen(page, /hud-subtitle\|Marisol.*Pacific Trust/)).not.toBeNull();
  expect(await timer(page)).toMatch(/Time\s*(10:00|9:\d\d)/);
  m = await missions(page);
  expect(m.offered).toEqual([]);
  expect(m.markers).toEqual(['stop']);

  // --- the first stop is the mission waypoint, with a road line to it -----------------------------
  const bay = job.stops[0]!, drop = job.stops[1]!;
  const w0 = (await ui(page)).waypoint;
  expect(w0?.kind).toBe('mission');
  expect(Math.hypot(w0!.x - bay.x, w0!.z - bay.z)).toBeLessThan(1);
  const p0 = await player(page);
  const crow = Math.hypot(bay.x - p0.position.x, bay.z - p0.position.z);
  await expect.poll(async () => (await gps(page)).points, { timeout: 30_000 }).toBeGreaterThan(5);
  const line = await gps(page);
  console.log(`GPS to the bank bay: ${line.length} m in ${line.points} points for ${crow.toFixed(0)} m as the crow flies, planned in ${line.lastPlanMs} ms`);
  expect(line.length).toBeGreaterThan(crow * 0.95);
  expect(line.length).toBeLessThan(crow * 2.2);
  // The objective follows the brief.
  await simulate(page, 10);
  await expect.poll(() => objective(page)).toMatch(/Pacific Trust/);

  // --- the bank's loading bay: the ledger changes hands -----------------------------------------
  await standAt(page, bay.x, bay.z, 0);
  await expect.poll(async () => { await simulate(page, 0.25); return (await missions(page)).running?.stop; }, { timeout: 60_000 }).toBe(1);
  await expect.poll(() => seen(page, /hud-subtitle\|Teddy/)).not.toBeNull();
  // Teddy is at the bay; Marisol, far behind, has been let go of.
  await expectStanding(page, 'Teddy');
  expect(await castNames(page)).not.toContain('Marisol');
  const w1 = (await ui(page)).waypoint;
  expect(Math.hypot(w1!.x - drop.x, w1!.z - drop.z)).toBeLessThan(1);
  await simulate(page, 8);
  await expect.poll(() => objective(page)).toMatch(/Suds & Sons/);

  // --- the laundromat: passed and paid ---------------------------------------------------------------
  const before = await call<{ balances: { cash: number } }>(page, 'svcState');
  // The economy refuses a run quicker than a car could make it (catalogue minDurationS).
  const elapsed = (await missions(page)).running!.elapsed;
  if (elapsed < 40) await simulate(page, 40 - elapsed);
  await standAt(page, drop.x, drop.z, 0);
  await expect.poll(async () => { await simulate(page, 0.25); return (await missions(page)).results.length; }, { timeout: 120_000 }).toBe(1);
  await expect.poll(async () => (await missions(page)).results[0]?.cash ?? (await missions(page)).results[0]?.error ?? null, { timeout: 30_000 }).not.toBeNull();
  const r = (await missions(page)).results[0]!;
  console.log('result', JSON.stringify(r));
  expect(r.result).toBe('passed');
  expect(r.error).toBeUndefined();
  expect(r.cash).toBe(4_375); // $3,500 and the full 25% speed bonus: well inside the 200 s par
  expect(r.xp).toBe(450);
  const after = await call<{ balances: { cash: number } }>(page, 'svcState');
  expect(after.balances.cash - before.balances.cash).toBe(r.cash);
  await expect.poll(() => seen(page, /hud-banner\|Mission passed.*\$4,375/)).not.toBeNull();
  await expect.poll(() => seen(page, /hud-subtitle\|Ray/)).not.toBeNull();
  await expectStanding(page, 'Ray');
  expect(await castNames(page)).not.toContain('Teddy');
  await expect.poll(() => timer(page)).toBe('');
  expect((await ui(page)).waypoint).toBeNull();
  await expect.poll(async () => (await gps(page)).points).toBe(0);

  // --- cooldown, then a run that times out ----------------------------------------------------------
  expect((await missions(page)).offered).not.toContain(JOB);
  await simulate(page, 65);
  expect((await missions(page)).offered).toContain(JOB);
  await call(page, 'missionStart', 'paper_trail');
  await simulate(page, 605);
  m = await missions(page);
  expect(m.results[1]?.result).toBe('failed');
  expect(m.results[1]?.reason).toMatch(/Time/);
  await expect.poll(() => seen(page, /hud-banner\|Mission failed/)).not.toBeNull();

  expect(errors).toEqual([]);
});
