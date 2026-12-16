import { expect, test, type CDPSession, type Locator, type Page } from '@playwright/test';

/**
 * The game played with fingers on an emulated phone: the on-screen stick, the camera drag and
 * the buttons, on foot and in a car, then the menus and the map. The second test holds the phone
 * upright, where the whole game is turned a quarter turn so it is played sideways.
 *
 * Real touch events are sent through the browser's debugging protocol (several fingers at
 * once); the engine is stepped with `advance`, as in the other specs, because software
 * rendering is slow.
 */

interface Vec { x: number; y: number; z: number }
interface PlayerState { position: Vec; velocity: Vec; mode: string; grounded: boolean; settling: boolean; loaded: boolean }
interface CameraState { position: Vec; pivot: Vec }
interface CarState { id: string; model: string; speed: number; position: Vec; heading: number; loaded: boolean }
interface CombatState { weapon: string; mag: number; stats: { shots: number; punches: number } }
interface UiReport { device: string; touch: boolean; turn: string; playerMode: string; screens: string[]; waypoint: { x: number; z: number } | null }
type Finger = [x: number, y: number, id?: number];

const call = <T>(page: Page, name: string, ...args: unknown[]) =>
  page.evaluate(([n, a]) => window.__ISLA__.call(n as string, ...(a as unknown[])), [name, args] as const) as Promise<T>;
const player = (page: Page) => call<PlayerState>(page, 'player');
const ui = (page: Page) => call<UiReport>(page, 'ui');
const advance = (page: Page, frames: number) => call<number>(page, 'advance', frames, 1 / 60);
const wrap = (a: number) => Math.atan2(Math.sin(a), Math.cos(a));
/** Which way the camera looks: 0 = north, clockwise (the world's heading convention). */
async function viewHeading(page: Page): Promise<number> {
  const c = await call<CameraState>(page, 'camera');
  return Math.atan2(c.pivot.x - c.position.x, -(c.pivot.z - c.position.z));
}

/** Fingers on the glass, in window pixels. An empty list lifts them all. */
async function fingers(cdp: CDPSession, type: 'touchStart' | 'touchMove' | 'touchEnd', points: Finger[]): Promise<void> {
  await cdp.send('Input.dispatchTouchEvent', { type, touchPoints: points.map(([x, y, id = 0]) => ({ x, y, id, radiusX: 8, radiusY: 8, force: 1 })) });
}
async function centre(el: Locator): Promise<[number, number]> {
  const box = (await el.boundingBox())!;
  return [box.x + box.width / 2, box.y + box.height / 2];
}
/** Press a button for a few frames of game time, then lift. */
async function tap(page: Page, cdp: CDPSession, el: Locator, frames = 3): Promise<void> {
  const [x, y] = await centre(el);
  await fingers(cdp, 'touchStart', [[x, y]]);
  await advance(page, frames);
  await fingers(cdp, 'touchEnd', []);
}

async function boot(page: Page): Promise<string[]> {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto('/?quality=low&world=range');
  await page.waitForFunction(() => window.__ISLA__?.ready === true || !!window.__ISLA__?.error, null, { timeout: 150_000 });
  expect(await page.evaluate(() => window.__ISLA__.error)).toBeNull();
  await expect.poll(async () => {
    const p = await player(page);
    const c = await call<CarState[]>(page, 'vehicles');
    return p.loaded && !p.settling && c.length >= 7 && c.every((v) => v.loaded);
  }, { timeout: 120_000 }).toBe(true);
  return errors;
}

test.describe('a phone held on its long edge', () => {
  test.use({ viewport: { width: 844, height: 390 }, hasTouch: true, isMobile: true, deviceScaleFactor: 1 });

  test('fingers walk, run, look, jump, arm, fire, drive and work the menus', async ({ page }) => {
    const errors = await boot(page);
    const cdp = await page.context().newCDPSession(page);

    // A phone gets the on-screen controls without being asked, and nothing to turn.
    await expect(page.locator('.touch-layer')).toBeVisible();
    await expect(page.locator('.ui-layer')).toHaveClass(/touch/);
    const report = await ui(page);
    expect([report.device, report.touch, report.turn, report.playerMode]).toEqual(['touch', true, 'none', 'onfoot']);
    await expect(page.locator('.lock-hint')).toHaveCount(0);

    // --- the stick: walk inside the ring, run past it, stop when the thumb lifts ---------------
    const start = await player(page);
    await fingers(cdp, 'touchStart', [[150, 280]]);
    await fingers(cdp, 'touchMove', [[150, 240]]);
    await expect(page.locator('.tc-stick')).toHaveClass(/held/);
    await advance(page, 60);
    const walked = await player(page);
    // The camera looks north at the spawn: up the screen is north (z falls).
    expect(start.position.z - walked.position.z).toBeGreaterThan(0.6);
    expect(Math.abs(walked.position.x - start.position.x)).toBeLessThan(0.4);
    await fingers(cdp, 'touchMove', [[150, 180]]);
    await expect(page.locator('.tc-stick')).toHaveClass(/run/);
    await advance(page, 60);
    const ran = await player(page);
    expect(walked.position.z - ran.position.z).toBeGreaterThan((start.position.z - walked.position.z) * 1.3);
    await fingers(cdp, 'touchEnd', []);
    await advance(page, 40);
    const stopping = await player(page);
    await advance(page, 30);
    const stopped = await player(page);
    expect(Math.hypot(stopped.position.x - stopping.position.x, stopped.position.z - stopping.position.z)).toBeLessThan(0.1);
    await expect(page.locator('.tc-stick')).not.toHaveClass(/held/);

    // --- the camera: a finger dragged to the right turns the view to the right ---------------
    const h0 = await viewHeading(page);
    await fingers(cdp, 'touchStart', [[500, 150]]);
    await fingers(cdp, 'touchMove', [[550, 150]]);
    await fingers(cdp, 'touchMove', [[600, 150]]);
    await advance(page, 2);
    await fingers(cdp, 'touchEnd', []);
    await advance(page, 2);
    expect(wrap((await viewHeading(page)) - h0)).toBeGreaterThan(0.3);

    // --- jump -----------------------------------------------------------------------------
    const [jx, jy] = await centre(page.locator('.tc-jump'));
    await fingers(cdp, 'touchStart', [[jx, jy]]);
    let airborne = false;
    for (let i = 0; i < 12 && !airborne; i++) {
      await advance(page, 2);
      airborne = !(await player(page)).grounded;
    }
    await fingers(cdp, 'touchEnd', []);
    expect(airborne).toBe(true);
    await advance(page, 90);
    expect((await player(page)).grounded).toBe(true);

    // --- weapons: tap for the next one until a firearm is in the hands, then hold fire ------
    let armed = await call<CombatState>(page, 'combat');
    expect(armed.weapon).toBe('weapon:fists');
    for (let taps = 0; taps < 4 && armed.mag === 0; taps++) {
      const before = armed.weapon;
      await tap(page, cdp, page.locator('.tc-weapon'));
      await expect.poll(async () => {
        await advance(page, 10);
        return (await call<CombatState>(page, 'combat')).weapon;
      }, { timeout: 60_000 }).not.toBe(before);
      await advance(page, 60);
      armed = await call<CombatState>(page, 'combat');
    }
    expect(armed.mag).toBeGreaterThan(0);
    const [fx, fy] = await centre(page.locator('.tc-main'));
    await fingers(cdp, 'touchStart', [[fx, fy]]);
    await advance(page, 30);
    await fingers(cdp, 'touchEnd', []);
    const fired = await call<CombatState>(page, 'combat');
    expect(fired.stats.shots).toBeGreaterThan(armed.stats.shots);
    expect(fired.mag).toBeLessThan(armed.mag);

    // --- a car: the door button gets in, the right thumb drives, the left thumb steers --------
    const car = (await call<CarState[]>(page, 'vehicles')).find((c) => c.model === 'brisa_sereno')!;
    await call(page, 'teleport', car.position.x + 1.6, 0, car.position.z - 0.3, Math.PI);
    await advance(page, 10);
    await tap(page, cdp, page.locator('.tc-door'));
    await expect.poll(async () => {
      await advance(page, 10);
      return (await player(page)).mode;
    }, { timeout: 60_000 }).toBe('vehicle');
    await expect(page.locator('.touch-layer')).toHaveAttribute('data-touch-mode', 'vehicle');
    await expect(page.locator('.ui-layer')).toHaveClass(/driving/);
    await expect(page.locator('.hud-speedo')).toBeVisible();

    const [gx, gy] = await centre(page.locator('.tc-main'));
    await fingers(cdp, 'touchStart', [[gx, gy, 1]]);
    await advance(page, 150);
    const driving = await player(page);
    expect(driving.position.z - car.position.z).toBeGreaterThan(8);
    expect(Math.hypot(driving.velocity.x, driving.velocity.z)).toBeGreaterThan(5);
    const headingOf = async () => (await call<CarState[]>(page, 'vehicles')).find((c) => c.id === car.id)!.heading;
    const straight = await headingOf();
    // A second finger: the stick, pushed to the right, turns the car to its right.
    await fingers(cdp, 'touchStart', [[gx, gy, 1], [150, 280, 2]]);
    await fingers(cdp, 'touchMove', [[gx, gy, 1], [215, 280, 2]]);
    await advance(page, 50);
    expect(wrap((await headingOf()) - straight)).toBeGreaterThan(0.12);
    await fingers(cdp, 'touchEnd', []);
    // The brake brings it to a stop (held past zero it would reverse).
    const [bx, by] = await centre(page.locator('.tc-brake'));
    await fingers(cdp, 'touchStart', [[bx, by]]);
    let slow = Infinity;
    for (let i = 0; i < 40 && slow > 0.6; i++) {
      await advance(page, 5);
      const p = await player(page);
      slow = Math.hypot(p.velocity.x, p.velocity.z);
    }
    await fingers(cdp, 'touchEnd', []);
    expect(slow).toBeLessThan(0.6);
    await advance(page, 20);
    await tap(page, cdp, page.locator('.tc-door'));
    await expect.poll(async () => {
      await advance(page, 10);
      return (await player(page)).mode;
    }, { timeout: 60_000 }).toBe('onfoot');
    await expect(page.locator('.touch-layer')).toHaveAttribute('data-touch-mode', 'onfoot');

    // --- pause and the menus, with fingers only ------------------------------------------------
    await tap(page, cdp, page.locator('.tc-pause'));
    await expect(page.locator('[data-screen="pause"]')).toBeVisible();
    expect((await call<{ paused: boolean }>(page, 'engineState')).paused).toBe(true);
    // No on-screen controls behind a menu.
    await expect(page.locator('.touch-layer')).toHaveCount(0);
    await page.getByRole('button', { name: /^Settings/ }).tap();
    await expect(page.locator('[data-screen="settings"]')).toBeVisible();
    await page.getByRole('tab', { name: 'Touch' }).tap();
    await expect(page.getByText('Look sensitivity')).toBeVisible();
    await page.getByRole('button', { name: 'Back', exact: true }).tap();
    await expect(page.locator('[data-screen="pause"]')).toBeVisible();
    await page.getByRole('button', { name: /^Controls/ }).tap();
    await expect(page.getByText('Touch screen', { exact: true })).toBeVisible();
    await page.getByRole('button', { name: 'Back', exact: true }).tap();
    await page.getByRole('button', { name: /^Resume/ }).tap();
    await expect(page.locator('[data-screen="pause"]')).toHaveCount(0);
    expect((await call<{ paused: boolean }>(page, 'engineState')).paused).toBe(false);
    await expect(page.locator('.touch-layer')).toBeVisible();

    // --- the map: tap for a waypoint, pinch to zoom, buttons to clear and to go back ----------
    await tap(page, cdp, page.locator('.tc-map'));
    await expect(page.locator('[data-screen="map"]')).toBeVisible();
    const [mx, my] = await centre(page.locator('[data-screen="map"] canvas'));
    const here = (await player(page)).position;
    const tapMap = async (x: number, y: number) => {
      await fingers(cdp, 'touchStart', [[x, y]]);
      await fingers(cdp, 'touchEnd', []);
    };
    // The map opens centred on the player: a tap 100 px to the east is 100 px of map east of them.
    await tapMap(mx + 100, my);
    await expect.poll(async () => (await ui(page)).waypoint).not.toBeNull();
    const far = (await ui(page)).waypoint!.x - here.x;
    expect(far).toBeGreaterThan(50);
    await page.getByRole('button', { name: 'Clear the waypoint' }).tap();
    await expect.poll(async () => (await ui(page)).waypoint).toBeNull();
    // Two fingers spread to twice as far apart about the centre: twice the zoom, and no waypoint.
    await fingers(cdp, 'touchStart', [[mx - 60, my, 1]]);
    await fingers(cdp, 'touchStart', [[mx - 60, my, 1], [mx + 60, my, 2]]);
    for (const spread of [80, 100, 120]) await fingers(cdp, 'touchMove', [[mx - spread, my, 1], [mx + spread, my, 2]]);
    await fingers(cdp, 'touchEnd', []);
    expect((await ui(page)).waypoint).toBeNull();
    await tapMap(mx + 100, my);
    await expect.poll(async () => (await ui(page)).waypoint).not.toBeNull();
    const near = (await ui(page)).waypoint!.x - here.x;
    expect(near / far).toBeGreaterThan(0.42);
    expect(near / far).toBeLessThan(0.58);
    await page.getByRole('button', { name: 'Zoom out' }).tap();
    await page.getByRole('button', { name: 'Back', exact: true }).tap();
    await expect(page.locator('[data-screen="map"]')).toHaveCount(0);

    // Prompts name the on-screen button, not a key.
    await call(page, 'hud', 'notify', 'Press [[enterVehicle]] to get in', { durationS: 30 });
    await expect(page.locator('.toast .key.icon svg')).toBeVisible();

    expect(errors).toEqual([]);
  });
});

test.describe('a phone held upright', () => {
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true, deviceScaleFactor: 1 });

  test('the game is turned sideways, fingers still land where the player sees them, and it can be set upright', async ({ page }) => {
    const errors = await boot(page);
    const cdp = await page.context().newCDPSession(page);
    const view = () => page.evaluate(() => {
      const c = document.querySelector('#game canvas') as HTMLCanvasElement;
      return { w: c.clientWidth, h: c.clientHeight, sideways: document.getElementById('stage')!.classList.contains('sideways') };
    });
    /** A point on the turned stage as a point on the glass: the stage's top runs down the window's right edge. */
    const glass = (x: number, y: number): Finger => [390 - y, x];

    // Turned by default on a phone: the picture is drawn wide, on the phone's long edge.
    expect((await ui(page)).turn).toBe('sideways');
    expect(await view()).toEqual({ w: 844, h: 390, sideways: true });
    await expect(page.locator('.tc-turn')).toBeVisible();

    // The stick, in the lower left as the player sees it (the window's lower right... of its top half).
    const start = await player(page);
    await fingers(cdp, 'touchStart', [glass(150, 280)]);
    await fingers(cdp, 'touchMove', [glass(150, 240)]);
    await expect(page.locator('.tc-stick')).toHaveClass(/held/);
    await advance(page, 60);
    const walked = await player(page);
    expect(start.position.z - walked.position.z).toBeGreaterThan(0.6);
    expect(Math.abs(walked.position.x - start.position.x)).toBeLessThan(0.4);
    await fingers(cdp, 'touchEnd', []);
    await advance(page, 30);

    // A drag to the right as the player sees it (down the glass) turns the view to the right.
    const h0 = await viewHeading(page);
    await fingers(cdp, 'touchStart', [glass(500, 150)]);
    await fingers(cdp, 'touchMove', [glass(550, 150)]);
    await fingers(cdp, 'touchMove', [glass(600, 150)]);
    await advance(page, 2);
    await fingers(cdp, 'touchEnd', []);
    await advance(page, 2);
    expect(wrap((await viewHeading(page)) - h0)).toBeGreaterThan(0.3);

    // Buttons are found where they are drawn: jump leaves the ground.
    const [jx, jy] = await centre(page.locator('.tc-jump'));
    await fingers(cdp, 'touchStart', [[jx, jy]]);
    let airborne = false;
    for (let i = 0; i < 12 && !airborne; i++) {
      await advance(page, 2);
      airborne = !(await player(page)).grounded;
    }
    await fingers(cdp, 'touchEnd', []);
    expect(airborne).toBe(true);
    await advance(page, 90);

    // The menus turn with the game and still take taps.
    await tap(page, cdp, page.locator('.tc-pause'));
    await expect(page.locator('[data-screen="pause"]')).toBeVisible();
    await page.getByRole('button', { name: /^Resume/ }).tap();
    await expect(page.locator('[data-screen="pause"]')).toHaveCount(0);

    // The turn button sets the game upright; the picture is tall and the stick is in the window's lower left.
    await tap(page, cdp, page.locator('.tc-turn'));
    await expect.poll(async () => (await ui(page)).turn).toBe('upright');
    expect(await view()).toEqual({ w: 390, h: 844, sideways: false });
    const before = await player(page);
    await fingers(cdp, 'touchStart', [[80, 700]]);
    await fingers(cdp, 'touchMove', [[80, 660]]);
    await expect(page.locator('.tc-stick')).toHaveClass(/held/);
    await advance(page, 60);
    const after = await player(page);
    expect(Math.hypot(after.position.x - before.position.x, after.position.z - before.position.z)).toBeGreaterThan(0.6);
    await fingers(cdp, 'touchEnd', []);

    // And back again; the choice is the player's from then on.
    await tap(page, cdp, page.locator('.tc-turn'));
    await expect.poll(async () => (await ui(page)).turn).toBe('sideways');
    expect(await view()).toEqual({ w: 844, h: 390, sideways: true });
    expect(await page.evaluate(() => JSON.parse(localStorage.getItem('isla-santos.settings.v1') ?? '{}').sideways)).toBe('on');

    expect(errors).toEqual([]);
  });
});
