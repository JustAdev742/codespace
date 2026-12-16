import { execFileSync, spawn, type ChildProcess } from 'node:child_process';
import { mkdirSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, test, type Browser, type BrowserContext, type Page } from '@playwright/test';

/**
 * Online multiplayer, end to end (online team).
 *
 * Real services all the way: PostgreSQL 16 + Redis 7 (tools/dev-services.sh up), a real game
 * server process (src/server/testing/e2eServer.ts: throwaway schema in the TEST database,
 * port 8791, every new character starts with $2,500 cash and $40,000 in the bank) and two
 * separate browser contexts (separate storage, separate accounts) running the real client
 * against it.
 *
 *   1. Player A creates an account and a character through the Online hub UI.
 *   2. Player B signs up through the debug API and matchmakes into a public session.
 *   3. A finds B's session in the session browser and joins it; both see one remote player.
 *   4. Each walks; the other sees the remote position change smoothly and converge.
 *   5. Chat: B says something, A opens chat with T, answers, B receives it.
 *   6. A buys a property through the Real Estate screen: the wallet is updated from the
 *      server's answer and matches the server's database; a second purchase it cannot
 *      afford is refused by the server (insufficient_funds) and money does not move.
 *   7. B's socket drops like a network failure: the client reconnects, the server resumes the
 *      held character in the same session, and movement replicates again.
 *
 * Screenshots (hub, session browser, chat, both clients) go to $E2E_SHOTS
 * (default test-results/online-shots).
 */

const APP = fileURLToPath(new URL('../..', import.meta.url));
const SERVER_PORT = Number(process.env.E2E_SERVER_PORT ?? 8791);
const SERVER = `http://localhost:${SERVER_PORT}`;
const BASE = `http://localhost:${process.env.E2E_PORT ?? 5173}`;
const SHOTS = resolve(APP, process.env.E2E_SHOTS ?? 'test-results/online-shots');
const STARTING_CASH = 2_500;
const STARTING_BANK = 40_000;

interface RemoteView {
  id: number;
  name: string;
  x: number;
  y: number;
  z: number;
  mode: string;
  ageMs: number;
}

interface NetState {
  connection: string;
  sessionId: string | null;
  sessionType: string | null;
  you: number | null;
  remoteCount: number;
  players: RemoteView[];
  local: { x: number; y: number; z: number; heading: number; source: string } | null;
  wallet: { cash: number; bank: number };
  rttMs: number;
  stats: { reconnects: number; snapshots: number; movesSent: number; kbpsIn: number; kbpsOut: number; bytesIn: number; bytesOut: number; corrections: number; lastCorrection: string | null };
  chat: Array<{ from: string; text: string; system: boolean }>;
}

interface Client {
  ctx: BrowserContext;
  page: Page;
  errors: string[];
}

let server: ChildProcess | null = null;
let serverLog = '';
const clients: Client[] = [];

const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

async function healthy(): Promise<boolean> {
  try {
    const r = await fetch(`${SERVER}/health`, { signal: AbortSignal.timeout(1_000) });
    return r.ok;
  } catch {
    return false;
  }
}

async function call<T = unknown>(page: Page, name: string, ...args: unknown[]): Promise<T> {
  return (await page.evaluate(([n, a]) => window.__ISLA__.call(n, ...a), [name, args] as const)) as T;
}

const net = (page: Page) => call<NetState>(page, 'netState');

async function openClient(browser: Browser): Promise<Client> {
  const ctx = await browser.newContext({ baseURL: BASE, viewport: { width: 1280, height: 720 } });
  const page = await ctx.newPage();
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto(`/?quality=low&mode=online&server=${encodeURIComponent(SERVER)}`);
  await page.waitForFunction(() => window.__ISLA__?.ready === true || !!window.__ISLA__?.error, null, { timeout: 120_000 });
  expect(await page.evaluate(() => window.__ISLA__.error)).toBeNull();
  const client = { ctx, page, errors };
  clients.push(client);
  return client;
}

/** The server's own record of a character (GET /characters/:id with the page's token). */
async function serverCharacter(page: Page, characterId: string): Promise<{ cash: number; bank: number }> {
  const token = await page.evaluate(() => (JSON.parse(localStorage.getItem('isla.auth.v1') ?? '{}') as { accessToken?: string }).accessToken ?? '');
  const r = await fetch(`${SERVER}/characters/${characterId}`, { headers: { authorization: `Bearer ${token}` } });
  expect(r.ok).toBe(true);
  const body = (await r.json()) as { character: { cash: number; bank: number } };
  return { cash: body.character.cash, bank: body.character.bank };
}

/**
 * `walker` walks by (dx, dz); `observer` must see that remote player move through several
 * intermediate positions (interpolated, not teleported) and converge on where the walker is.
 */
async function walkAndWatch(walker: Page, observer: Page, dx: number, dz: number, how: 'netWalk' | 'netDrive' = 'netWalk', speed?: number): Promise<void> {
  const id = (await net(walker)).you;
  expect(id).not.toBeNull();
  const view = async () => (await net(observer)).players.find((p) => p.id === id) ?? null;
  const start = await view();
  expect(start, 'observer sees the walker before it moves').not.toBeNull();
  expect(await call(walker, how, dx, dz, speed)).toBe(true);
  const dist = Math.hypot(dx, dz);
  const seen = new Set<string>();
  await expect
    .poll(
      async () => {
        const v = await view();
        if (!v) return 0;
        seen.add(`${v.x.toFixed(1)},${v.z.toFixed(1)}`);
        return Math.hypot(v.x - start!.x, v.z - start!.z);
      },
      { timeout: 30_000, intervals: [150] },
    )
    .toBeGreaterThan(dist - 0.5);
  expect(seen.size, 'intermediate positions observed').toBeGreaterThan(2);
  const end = (await net(walker)).local!;
  await expect
    .poll(async () => {
      const v = await view();
      return v ? Math.hypot(v.x - end.x, v.z - end.z) : Infinity;
    })
    .toBeLessThan(0.5);
}

test.describe.configure({ mode: 'serial' });

test.beforeAll(async () => {
  test.setTimeout(240_000);
  // idempotent: starts PostgreSQL and Redis when they are not running, creates role + databases
  execFileSync('bash', ['tools/dev-services.sh', 'up'], { cwd: APP, stdio: 'pipe', timeout: 180_000 });
  if (await healthy()) throw new Error(`Something already listens on ${SERVER}; stop it so the test gets a fresh server`);
  server = spawn(join(APP, 'node_modules/.bin/tsx'), ['src/server/testing/e2eServer.ts'], {
    cwd: APP,
    env: { ...process.env, SERVER_PORT: String(SERVER_PORT), STARTING_CASH: String(STARTING_CASH), STARTING_BANK: String(STARTING_BANK), LOG_LEVEL: 'warn' },
    stdio: ['ignore', 'pipe', 'pipe'],
    detached: true,
  });
  server.stdout?.on('data', (d: Buffer) => (serverLog += d.toString()));
  server.stderr?.on('data', (d: Buffer) => (serverLog += d.toString()));
  for (let i = 0; i < 120 && !(await healthy()); i++) {
    if (server.exitCode !== null) break;
    await sleep(500);
  }
  if (!(await healthy())) throw new Error(`The game server did not start:\n${serverLog}`);
  mkdirSync(SHOTS, { recursive: true });
});

test.afterAll(async () => {
  for (const c of clients) await c.ctx.close().catch(() => undefined);
  const s = server;
  if (s?.pid && s.exitCode === null) {
    const exited = new Promise<void>((r) => s.once('exit', () => r()));
    try {
      process.kill(-s.pid, 'SIGTERM'); // the server drops its schema and Redis keys on SIGTERM
    } catch {
      // already gone
    }
    await Promise.race([exited, sleep(15_000)]);
  }
});

test('two players meet, chat, trade and reconnect in a public session', async ({ browser }) => {
  test.setTimeout(420_000);
  const stamp = Date.now().toString(36).slice(-6);
  const userA = `ana_${stamp}`;
  const userB = `ben_${stamp}`;
  const password = 'plaza-fountain-77';

  const a = await openClient(browser);
  const b = await openClient(browser);

  // 1. A: the Online hub opens at boot; create an account and a character through it.
  const hubA = a.page.locator('[data-screen="online"]');
  await expect(hubA).toBeVisible();
  await hubA.getByRole('button', { name: /^Create Account/ }).click();
  await hubA.locator('input[name="username"]').fill(userA);
  await hubA.locator('input[name="password"]').fill(password);
  await hubA.locator('input[name="confirm"]').fill(password);
  await hubA.locator('[data-action="submit"]').click();
  await hubA.locator('input[name="character-name"]').fill('Ana Reyes');
  await hubA.getByRole('button', { name: 'Create Character' }).click();
  await expect(hubA.locator('[data-action="quick-join"]')).toBeVisible();
  const stateA0 = await net(a.page);
  expect(stateA0.connection).toBe('online');
  expect(stateA0.wallet).toEqual({ cash: STARTING_CASH, bank: STARTING_BANK });
  await a.page.screenshot({ path: join(SHOTS, 'online-hub.png') });

  // 2. B: account + character + matchmaking through the automation API.
  expect(await call(b.page, 'onlineRegister', userB, password)).toMatchObject({ connection: 'online', needsCharacter: true });
  expect(await call(b.page, 'netCharacter', 'Ben Okafor')).toMatchObject({ name: 'Ben Okafor' });
  const joinedB = await call<{ sessionId: string; type: string; error?: string }>(b.page, 'quickJoin');
  expect(joinedB.error).toBeUndefined();
  expect(joinedB.type).toBe('public');

  // 3. A: B's public session is listed in the browser with one player; join it from there.
  const row = hubA.locator(`[data-list="sessions"] [data-session="${joinedB.sessionId}"]`);
  await expect(row).toBeVisible({ timeout: 20_000 });
  await expect(row).toContainText('1/');
  await a.page.screenshot({ path: join(SHOTS, 'online-session-browser.png') });
  await row.getByRole('button', { name: 'Join' }).click();
  await expect(hubA).toHaveCount(0);
  await expect.poll(async () => (await net(a.page)).sessionId).toBe(joinedB.sessionId);
  await expect.poll(async () => (await net(a.page)).remoteCount).toBe(1);
  await expect.poll(async () => (await net(b.page)).remoteCount).toBe(1);
  const youA = (await net(a.page)).you;
  const youB = (await net(b.page)).you;
  expect((await net(a.page)).players[0]!.id).toBe(youB);
  expect((await net(b.page)).players[0]!.id).toBe(youA);

  // 4. Movement replicates both ways.
  await walkAndWatch(b.page, a.page, 7, 2);
  await walkAndWatch(a.page, b.page, -3, -6);
  // each turns towards the other for the record shots
  expect(await call(a.page, 'netFace')).toBe(true);
  expect(await call(b.page, 'netFace')).toBe(true);
  await a.page.waitForTimeout(1_200);
  await a.page.screenshot({ path: join(SHOTS, 'online-two-clients-a.png') });
  await b.page.screenshot({ path: join(SHOTS, 'online-two-clients-b.png') });

  // Holding Tab shows the session's player list.
  await b.page.keyboard.down('Tab');
  const list = b.page.locator('[data-widget="players"]');
  await expect(list).toBeVisible();
  await expect(list).toContainText('Ana Reyes');
  await expect(list).toContainText('Ben Okafor');
  await b.page.screenshot({ path: join(SHOTS, 'online-player-list.png') });
  await b.page.keyboard.up('Tab');
  await expect(list).toHaveCount(0);

  // 5. Chat: B speaks, A opens chat with T and answers.
  expect(await call(b.page, 'netChat', 'Anyone up for a drive?')).toBe(true);
  await expect.poll(async () => (await net(a.page)).chat.map((l) => l.text)).toContain('Anyone up for a drive?');
  await a.page.keyboard.press('KeyT');
  const chat = a.page.locator('[data-screen="chat"]');
  await expect(chat).toBeVisible();
  await expect(chat.locator('input')).toBeFocused();
  await a.page.keyboard.type('Meet me at the fountain');
  await a.page.screenshot({ path: join(SHOTS, 'online-chat.png') });
  await a.page.keyboard.press('Enter');
  await expect(chat).toHaveCount(0);
  await expect.poll(async () => (await net(b.page)).chat.map((l) => `${l.from}: ${l.text}`)).toContain('Ana Reyes: Meet me at the fountain');
  await expect(b.page.locator('.ol-feed')).toContainText('Meet me at the fountain');

  // 6. A buys the Banning Lock-up ($26,000) through the Real Estate screen.
  const characterA = (await call<{ character: { id: string } | null }>(a.page, 'netState')).character!.id;
  await call(a.page, 'uiOpen', 'properties');
  const estate = a.page.locator('[data-screen="properties"]');
  await expect(estate).toBeVisible();
  await estate.locator('[data-property="property:banning_lockup"]').click();
  await expect(estate.locator('[data-price]')).toHaveAttribute('data-price', '26000');
  await estate.locator('[data-action="buy"]').click();
  await estate.locator('[data-action="confirm-buy"]').click();
  await expect(estate.locator('[data-result="ok"]')).toBeVisible();
  await a.page.screenshot({ path: join(SHOTS, 'online-property-purchase.png') });
  const afterBuy = (await net(a.page)).wallet;
  expect(afterBuy.cash + afterBuy.bank).toBe(STARTING_CASH + STARTING_BANK - 26_000);
  // the wallet shown by the client is the server's: same numbers in the database
  expect(await serverCharacter(a.page, characterA)).toEqual(afterBuy);
  // and the HUD reads it from WalletToken
  await expect.poll(async () => (await call<{ wallet: { cash: number; bank: number } | null }>(a.page, 'ui')).wallet).toEqual(afterBuy);
  await expect(estate.locator('[data-property="property:banning_lockup"]')).toHaveAttribute('data-status', 'owned');
  // Chamberlain Hills Garage ($44,000) is more than A has left: the screen marks it, and
  // asking the server anyway is refused without moving money.
  await expect(estate.locator('[data-property="property:chamberlain_garage"]')).toHaveAttribute('data-status', 'unaffordable');
  const refused = await call<{ error?: string }>(a.page, 'netBuyProperty', 'property:chamberlain_garage');
  expect(refused.error).toBe('insufficient_funds');
  expect((await net(a.page)).wallet).toEqual(afterBuy);
  expect(await serverCharacter(a.page, characterA)).toEqual(afterBuy);
  await a.page.keyboard.press('Escape');
  await expect(estate).toHaveCount(0);

  // 7. B's connection drops; the client reconnects and the server resumes the held character.
  const beforeDrop = await net(b.page);
  expect(await call(b.page, 'netDrop')).toBe(true);
  await expect(b.page.locator('[data-widget="reconnect"]')).toBeVisible();
  await b.page.screenshot({ path: join(SHOTS, 'online-reconnecting.png') }).catch(() => undefined);
  await expect
    .poll(async () => {
      const s = await net(b.page);
      return { connection: s.connection, sessionId: s.sessionId, you: s.you, reconnected: s.stats.reconnects >= 1 };
    }, { timeout: 30_000 })
    .toEqual({ connection: 'online', sessionId: beforeDrop.sessionId, you: beforeDrop.you, reconnected: true });
  await expect(b.page.locator('[data-widget="reconnect"]')).toHaveCount(0);
  await expect.poll(async () => (await net(b.page)).remoteCount).toBe(1);
  expect((await net(a.page)).remoteCount).toBe(1);
  await walkAndWatch(b.page, a.page, -6, 4);
  await walkAndWatch(a.page, b.page, 4, 4);

  // 9. Vehicles: A takes the starter car out of the garage (server-spawned, owner only) and
  // drives 30 m straight ahead; B sees A in a vehicle and the car moving, interpolated.
  const car = await call<{ netId?: string; model?: string; driving?: boolean; error?: string }>(a.page, 'netVehicle');
  expect(car.driving, JSON.stringify(car)).toBe(true);
  await expect.poll(async () => (await net(b.page)).players.find((p) => p.id === youA)?.mode ?? null).toBe('vehicle');
  const heading = (await net(a.page)).local!.heading;
  await walkAndWatch(a.page, b.page, Math.sin(heading) * 30, -Math.cos(heading) * 30, 'netDrive', 10);
  const driven = await net(a.page);
  expect(driven.stats.lastCorrection, 'the server accepted every driven move').toBe('seat');
  await a.page.screenshot({ path: join(SHOTS, 'online-vehicle-driver.png') });
  expect(await call(b.page, 'netFace', 0)).toBe(true);
  await b.page.waitForTimeout(1_200);
  await b.page.screenshot({ path: join(SHOTS, 'online-vehicle.png') });
  expect(await call(a.page, 'netExitVehicle')).toEqual({ exited: true });
  await expect.poll(async () => (await net(b.page)).players.find((p) => p.id === youA)?.mode ?? null).toBe('onfoot');

  const finalA = await net(a.page);
  const finalB = await net(b.page);
  test.info().annotations.push({
    type: 'net',
    description: `A rtt ${finalA.rttMs} ms, in ${finalA.stats.kbpsIn} kbit/s, out ${finalA.stats.kbpsOut} kbit/s; B rtt ${finalB.rttMs} ms, reconnects ${finalB.stats.reconnects}`,
  });
  expect(a.errors).toEqual([]);
  expect(b.errors).toEqual([]);
});

test('friends, invite-only, private and friends-only sessions', async ({ browser }) => {
  test.setTimeout(300_000);
  const stamp = Date.now().toString(36).slice(-6);
  const userC = `cleo_${stamp}`;
  const userD = `dev_${stamp}`;
  const password = 'harbour-lights-42';
  const c = await openClient(browser);
  const d = await openClient(browser);
  for (const [client, user, name] of [[c, userC, 'Cleo Marsh'], [d, userD, 'Dev Anand']] as const) {
    expect(await call(client.page, 'onlineRegister', user, password)).toMatchObject({ connection: 'online' });
    expect(await call(client.page, 'netCharacter', name)).toMatchObject({ name });
  }

  // Friends: C asks by username; D accepts in the hub's Friends tab.
  expect(await call(c.page, 'netFriend', userD)).toMatchObject({ status: 'requested' });
  const hubD = d.page.locator('[data-screen="online"]');
  await expect(hubD).toBeVisible();
  await hubD.getByRole('tab', { name: /Friends/ }).click();
  await expect(hubD.locator('.ol-row', { hasText: userC })).toBeVisible();
  await hubD.locator('.ol-row', { hasText: userC }).getByRole('button', { name: 'Accept' }).click();
  await expect(hubD.locator('.ol-row', { hasText: userC }).locator('.sub')).toHaveText('Online, in the menus');
  await d.page.screenshot({ path: join(SHOTS, 'online-friends.png') });
  const friendsC = await call<{ friends: Array<{ username: string }> }>(c.page, 'netFriends');
  expect(friendsC.friends.map((f) => f.username)).toContain(userD);

  // Invite-only: C creates one in the hub, invites D; D accepts from the Invites tab.
  const hubC = c.page.locator('[data-screen="online"]');
  await hubC.getByRole('button', { name: /^Create Session/ }).click();
  await hubC.getByRole('button', { name: 'Invite', exact: true }).click();
  await hubC.getByRole('button', { name: '8', exact: true }).click();
  await hubC.getByRole('button', { name: 'Create Invite Session' }).click();
  await expect(hubC).toHaveCount(0);
  const inviteSession = await net(c.page);
  expect(inviteSession.sessionType).toBe('invite');
  expect(await call(c.page, 'netInvite', userD)).toMatchObject({ invited: expect.any(String) });
  await expect(hubD.getByRole('tab', { name: /Invites/ }).locator('.ol-badge')).toHaveText('1');
  await hubD.getByRole('tab', { name: /Invites/ }).click();
  await expect(hubD.locator('.ol-row', { hasText: 'Cleo Marsh' })).toBeVisible();
  await d.page.screenshot({ path: join(SHOTS, 'online-invites.png') });
  await hubD.locator('.ol-row', { hasText: 'Cleo Marsh' }).getByRole('button', { name: 'Join' }).click();
  await expect(hubD).toHaveCount(0);
  await expect.poll(async () => (await net(d.page)).sessionId).toBe(inviteSession.sessionId);
  await expect.poll(async () => (await net(c.page)).remoteCount).toBe(1);

  // Private: C opens one with a code; D joins by typing the code in the hub.
  const priv = await call<{ sessionId: string; type: string; code: string | null }>(c.page, 'netCreate', 'private', 4);
  expect(priv.type).toBe('private');
  expect(priv.code).toMatch(/^[A-Z0-9]{6}$/);
  await call(d.page, 'uiOpen', 'online');
  await hubD.getByRole('button', { name: /^Join by Code/ }).click();
  await hubD.locator('input[name="code"]').fill(priv.code!);
  await hubD.getByRole('button', { name: 'Join', exact: true }).click();
  await expect(hubD).toHaveCount(0);
  await expect.poll(async () => (await net(d.page)).sessionId).toBe(priv.sessionId);
  // a wrong code is refused with a readable message
  await call(d.page, 'uiOpen', 'online');
  await hubD.getByRole('button', { name: /^Join by Code/ }).click();
  await hubD.locator('input[name="code"]').fill('ZZZZZZ');
  await hubD.getByRole('button', { name: 'Join', exact: true }).click();
  await expect(hubD.locator('.ol-error')).toBeVisible();
  expect((await net(d.page)).sessionId).toBe(priv.sessionId);
  await d.page.keyboard.press('Escape');

  // Friends-only: D starts one; C joins it from the Friends tab (Join next to D's name).
  const friendsOnly = await call<{ sessionId: string; type: string }>(d.page, 'netCreate', 'friends', 8);
  expect(friendsOnly.type).toBe('friends');
  await call(c.page, 'uiOpen', 'online');
  await hubC.getByRole('tab', { name: /Friends/ }).click();
  await expect(hubC.locator('.ol-row', { hasText: userD }).locator('.sub')).toHaveText('Playing in a session');
  await hubC.locator('.ol-row', { hasText: userD }).getByRole('button', { name: 'Join' }).click();
  await expect(hubC).toHaveCount(0);
  await expect.poll(async () => (await net(c.page)).sessionId).toBe(friendsOnly.sessionId);
  await expect.poll(async () => (await net(d.page)).remoteCount).toBe(1);

  // Leaving: C is out of any session, D is alone again.
  expect(await call(c.page, 'netLeave')).toEqual({ left: true });
  expect((await net(c.page)).sessionId).toBeNull();
  await expect.poll(async () => (await net(d.page)).remoteCount).toBe(0);
  expect(c.errors).toEqual([]);
  expect(d.errors).toEqual([]);
});
