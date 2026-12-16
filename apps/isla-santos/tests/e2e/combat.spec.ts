import { expect, test, type Page } from '@playwright/test';

/**
 * On-foot combat in the running game, on the firing range of the test range
 * (src/client/gameplay/combat/range.ts): aiming, shots that hit what the crosshair is on,
 * body and head damage, a kill, reloading, steel plates, bullet holes, the scope, a punch,
 * an NPC that shoots back, going down and waking up.
 *
 * Software rendering is slow, so the test steps the engine itself (`advance`) instead of waiting
 * on the clock; it asserts behaviour, never frame rate.
 */

interface Vec { x: number; y: number; z: number }
interface CombatState {
  weapon: string;
  state: string;
  mag: number;
  reserve: number;
  aim: number;
  aiming: boolean;
  crosshair: string;
  health: number;
  alive: boolean;
  muzzle: Vec | null;
  under: { target: string | null; part: string | null; distance: number } & Vec;
  /** The crosshair ray: camera position and view direction. */
  view: Vec & { dx: number; dy: number; dz: number };
  stats: { shots: number; hits: number; headshots: number; kills: number; worldHits: number; punches: number };
  lastShot: { weapon: string; target: string | null; headshot: boolean; killed: boolean; hit: Vec | null; origin: Vec } | null;
  fx: { particles: number; holes: number; tracers: number };
}
interface Dummy { id: string; health: number; alive: boolean; down: boolean; hits: number; headshots: number; deaths: number; x: number; y: number; z: number; head: Vec | null; loaded: boolean }
interface RangeState {
  line: { x: number; z0: number; z1: number };
  plates: Array<{ id: string; hits: number; x: number; y: number; z: number; radius: number }>;
  dummies: Dummy[];
  sparring: { id: string; hot: boolean; shots: number; health: number };
}
interface PlayerState { position: Vec; mode: string; health: number; settling: boolean; loaded: boolean }

const call = <T>(page: Page, name: string, ...args: unknown[]) =>
  page.evaluate(([n, a]) => window.__ISLA__.call(n as string, ...(a as unknown[])), [name, args] as const) as Promise<T>;
const combat = (page: Page) => call<CombatState>(page, 'combat');
const range = (page: Page) => call<RangeState>(page, 'range');
const player = (page: Page) => call<PlayerState>(page, 'player');
const advance = (page: Page, frames: number, dt = 1 / 60) => call<number>(page, 'advance', frames, dt);
const WEST = (3 * Math.PI) / 2;

/** Distance from a point to the crosshair ray. */
function offRay(c: CombatState, p: Vec): number {
  const v = c.view;
  const t = (p.x - v.x) * v.dx + (p.y - v.y) * v.dy + (p.z - v.z) * v.dz;
  return Math.hypot(v.x + v.dx * t - p.x, v.y + v.dy * t - p.y, v.z + v.dz * t - p.z);
}

/**
 * Turn the view until the crosshair ray passes through `p` and is on `want` (a target id,
 * optionally a body part; null = the world).
 */
async function aimAt(page: Page, p: Vec, want: { target: string | null; part?: string }): Promise<CombatState> {
  let c = await combat(page);
  for (let i = 0; i < 60; i++) {
    await call(page, 'combatAimAt', p.x, p.y, p.z);
    await advance(page, 3);
    c = await combat(page);
    if (offRay(c, p) < 0.06 && c.under.target === want.target && (!want.part || c.under.part === want.part)) return c;
  }
  throw new Error(`crosshair never settled on ${JSON.stringify(want)} through ${JSON.stringify(p)}: ${offRay(c, p).toFixed(3)} m off, on ${JSON.stringify(c.under)}`);
}

/** Pull the trigger once and wait for the shot. */
async function shoot(page: Page): Promise<CombatState> {
  const before = (await combat(page)).stats.shots;
  await call(page, 'combatInput', { fire: true });
  for (let i = 0; i < 20; i++) {
    await advance(page, 3);
    const c = await combat(page);
    if (c.stats.shots > before) return c;
  }
  throw new Error('the weapon did not fire');
}

test('aim, shoot, reload, punch, take fire, go down and wake up on the firing range', async ({ page }) => {
  test.setTimeout(420_000);
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto('/?quality=low&world=range');
  await page.waitForFunction(() => window.__ISLA__?.ready === true || !!window.__ISLA__?.error, null, { timeout: 150_000 });
  expect(await page.evaluate(() => window.__ISLA__.error)).toBeNull();
  await expect.poll(async () => {
    const p = await player(page);
    return p.loaded && !p.settling && (await range(page)).dummies.every((d) => d.loaded);
  }, { timeout: 120_000 }).toBe(true);

  // On the line, facing the targets, pistol in hand.
  const r0 = await range(page);
  await call(page, 'teleport', r0.line.x + 0.8, 0, -1.5, WEST);
  await advance(page, 10);
  expect(await call(page, 'combatSelect', 'weapon:viper_9mm')).toBe(true);
  await call(page, 'combatInput', { aim: true });
  await advance(page, 40);
  const aimed = await combat(page);
  expect(aimed.aiming).toBe(true);
  expect(aimed.crosshair).toBe('cross');
  expect(aimed.mag).toBe(16);
  // The pistol is up at eye level and in front of the body, pointing down range.
  expect(aimed.muzzle).not.toBeNull();
  expect(aimed.muzzle!.y).toBeGreaterThan(1.45);
  expect(aimed.muzzle!.x).toBeLessThan(r0.line.x + 0.8 - 0.4);
  await expect(page.locator('.cb-cross')).toHaveClass(/cross/);
  await expect(page.locator('.cb-weapon .name')).toHaveText(/viper/i);
  await expect(page.locator('.cb-weapon .mag')).toHaveText('16');

  // A body shot on the first dummy: the bullet lands where the crosshair is.
  const d1 = r0.dummies[0]!;
  const onChest = await aimAt(page, { x: d1.x, y: 1.25, z: d1.z }, { target: d1.id, part: 'torso' });
  expect(onChest.under.distance).toBeGreaterThan(11);
  await expect(page.locator('.cb-cross')).toHaveClass(/hot/);
  const s1 = await shoot(page);
  expect(s1.mag).toBe(15);
  expect(s1.lastShot).toMatchObject({ weapon: 'weapon:viper_9mm', target: d1.id, headshot: false, killed: false });
  expect(s1.lastShot!.origin.y).toBeGreaterThan(1.4);
  expect(s1.stats).toMatchObject({ shots: 1, hits: 1, headshots: 0 });
  const body = (await range(page)).dummies[0]!;
  expect(body.hits).toBe(1);
  expect(body.health).toBeLessThan(100);
  expect(body.health).toBeGreaterThan(50);
  await expect(page.locator('.cb-weapon .mag')).toHaveText('15');
  await expect(page.locator('.cb-hit')).toHaveCount(1);

  // A headshot on the second dummy does more damage than the body shot.
  const d2 = (await range(page)).dummies[1]!;
  await aimAt(page, d2.head!, { target: d2.id, part: 'head' });
  const s2 = await shoot(page);
  expect(s2.lastShot).toMatchObject({ target: d2.id, headshot: true });
  expect(s2.stats.headshots).toBe(1);
  const head = (await range(page)).dummies[1]!;
  expect(head.headshots).toBe(1);
  expect(100 - head.health).toBeGreaterThan((100 - body.health) * 1.5);

  // Keep shooting the first dummy until it falls.
  let shots = 0;
  for (; shots < 10; shots++) {
    const d = (await range(page)).dummies[0]!;
    if (!d.alive) break;
    await aimAt(page, { x: d1.x, y: 1.25, z: d1.z }, { target: d1.id });
    await shoot(page);
  }
  const dead = (await range(page)).dummies[0]!;
  expect(dead.alive).toBe(false);
  expect(dead.down).toBe(true);
  expect(dead.deaths).toBe(1);
  const afterKill = await combat(page);
  expect(afterKill.stats.kills).toBe(1);
  expect(afterKill.lastShot!.killed).toBe(true);
  // A body on the ground is not a target any more: the crosshair goes through to the backstop.
  await advance(page, 30);
  const through = await aimAt(page, { x: d1.x, y: 1.25, z: d1.z }, { target: null });
  expect(through.under.target).toBeNull();

  // Reload: the magazine fills from the reserve.
  const beforeReload = await combat(page);
  const used = 16 - beforeReload.mag;
  expect(used).toBeGreaterThan(2);
  await call(page, 'combatInput', { reload: true });
  await advance(page, 4);
  expect((await combat(page)).state).toBe('reloading');
  await expect(page.locator('.cb-weapon .state')).toHaveText(/reloading/i);
  for (let i = 0; i < 40 && (await combat(page)).state !== 'idle'; i++) await advance(page, 10);
  const reloaded = await combat(page);
  expect(reloaded.mag).toBe(16);
  expect(reloaded.reserve).toBe(beforeReload.reserve - used);

  // A burst from the rifle rings a steel plate at 25 m.
  expect(await call(page, 'combatSelect', 'weapon:tern_ar')).toBe(true);
  await advance(page, 20);
  const plate = r0.plates[3]!;
  await aimAt(page, plate, { target: plate.id });
  await call(page, 'combatInput', { fire: true, frames: 18 });
  await advance(page, 30);
  const rifle = await combat(page);
  expect(rifle.mag).toBeLessThan(30);
  expect((await range(page)).plates[3]!.hits).toBeGreaterThan(0);

  // Shots on the backstop leave bullet holes.
  const wallShots = rifle.stats.worldHits;
  // (a line clear of every dummy and plate)
  await aimAt(page, { x: -92, y: 2.2, z: 10 }, { target: null });
  await shoot(page);
  await advance(page, 6);
  const holed = await combat(page);
  expect(holed.stats.worldHits).toBeGreaterThan(wallShots);
  expect(holed.fx.holes).toBeGreaterThan(0);
  expect(holed.lastShot!.hit!.x).toBeCloseTo(-92, 0);

  // The marksman rifle looks through its scope.
  expect(await call(page, 'combatSelect', 'weapon:longreach_308')).toBe(true);
  await advance(page, 40);
  expect((await combat(page)).crosshair).toBe('scope');
  await expect(page.locator('.cb-scope')).toBeVisible();
  const far = r0.plates[5]!;
  await aimAt(page, far, { target: far.id });
  await shoot(page);
  expect((await range(page)).plates[5]!.hits).toBe(1);

  // Fists: a punch lands on a dummy within reach.
  await call(page, 'combatInput', { aim: false });
  expect(await call(page, 'combatSelect', 'weapon:fists')).toBe(true);
  const d3 = r0.dummies[2]!;
  await call(page, 'teleport', d3.x + 1.0, 0, d3.z, WEST);
  await advance(page, 20);
  await call(page, 'combatInput', { fire: true });
  await advance(page, 40);
  const punched = (await range(page)).dummies[2]!;
  expect(punched.hits).toBe(1);
  expect(punched.health).toBeLessThan(100);
  expect((await combat(page)).stats.punches).toBe(1);
  await expect(page.locator('.cb-weapon')).toHaveCount(0);

  // The sparring partner returns fire: the player is hurt, and the HUD shows where from.
  const sp = r0.dummies[r0.dummies.length - 1]!;
  expect(sp.id).toBe(r0.sparring.id);
  await call(page, 'teleport', sp.x + 4, 0, sp.z, WEST);
  await advance(page, 10);
  expect(await call(page, 'rangeSpar', true)).toBe(true);
  for (let i = 0; i < 60 && (await combat(page)).health >= 100; i++) await advance(page, 6, 1 / 30);
  const hurt = await combat(page);
  expect(hurt.health).toBeLessThan(100);
  expect(hurt.alive).toBe(true);
  expect((await range(page)).sparring.shots).toBeGreaterThan(0);
  await expect(page.locator('.cb-hurt').first()).toBeAttached();

  // Nearly dead, the next hit puts the player down; they wake up at the range's spawn.
  await call(page, 'combatHurt', hurt.health - 5);
  for (let i = 0; i < 80 && (await combat(page)).alive; i++) await advance(page, 6, 1 / 30);
  const down = await combat(page);
  expect(down.alive).toBe(false);
  expect((await player(page)).mode).toBe('dead');
  await expect(page.locator('.cb-down .title')).toHaveText(/lights out/i);
  expect((await range(page)).sparring.hot).toBe(false);
  for (let i = 0; i < 40 && !(await combat(page)).alive; i++) await advance(page, 8, 0.1);
  await advance(page, 30);
  const back = await combat(page);
  expect(back.alive).toBe(true);
  expect(back.health).toBe(100);
  expect(back.weapon).toBe('weapon:fists');
  const p = await player(page);
  expect(Math.hypot(p.position.x, p.position.z)).toBeLessThan(1.5);
  expect(p.mode).toBe('onfoot');
  await expect(page.locator('.cb-down')).toHaveCount(0);

  expect(errors).toEqual([]);
});
