import { spawn } from 'node:child_process';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { DEFAULT_APPEARANCE } from '../../client/core/contracts';
import { App } from '../app';
import type { ServerConfig } from '../config';
import { silentLogger } from '../log';
import { openTestDb, openTestRedis } from '../testing/testEnv';

/**
 * The whole server shell over real HTTP: App on port 8791 (PostgreSQL + Redis), a second App
 * on 8792 whose Redis is unreachable (degraded mode), and the real entry point (main.ts)
 * spawned on 8793 and stopped with SIGTERM.
 */

const env = await openTestDb();
const redis = env ? await openTestRedis() : null;
const FAST = { N: 2 ** 12, r: 8, p: 1, keyLen: 32, saltLen: 16 };
const METRICS_TOKEN = 'metrics-token-for-tests-0123456789';
const APP_ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..', '..');

// shared by all three groups below: dropped only once every group is done
afterAll(async () => {
  await redis?.drop();
  await env?.drop();
});

interface Res<T = Record<string, unknown>> {
  status: number;
  headers: Headers;
  body: T;
}

function client(base: string) {
  return async <T = any>(method: string, path: string, opts: { body?: unknown; token?: string; headers?: Record<string, string>; raw?: string } = {}): Promise<Res<T>> => {
    const headers: Record<string, string> = { ...opts.headers };
    if (opts.token) headers.authorization = `Bearer ${opts.token}`;
    let body: string | undefined = opts.raw;
    if (opts.body !== undefined) {
      headers['content-type'] ??= 'application/json';
      body = JSON.stringify(opts.body);
    }
    const r = await fetch(base + path, { method, headers, body });
    const text = await r.text();
    return { status: r.status, headers: r.headers, body: (text ? JSON.parse(text) : null) as T };
  };
}

describe.skipIf(!env || !redis)('HTTP API (PostgreSQL + Redis, port 8791)', () => {
  let app: App;
  const call = client('http://127.0.0.1:8791');
  let n = 0;
  const name = () => `http_${process.pid % 1000}_${++n}_${Math.floor(Math.random() * 1e6)}`.slice(0, 20);

  beforeAll(async () => {
    const cfg: ServerConfig = {
      ...env!.cfg,
      host: '127.0.0.1',
      port: 8791,
      redis: redis!.cfg.redis,
      corsOrigins: ['http://localhost:5173'],
      metricsToken: METRICS_TOKEN,
      // generous auth budget (every call here comes from 127.0.0.1); guests stay strict
      rateLimits: { ...env!.cfg.rateLimits, authIp: { burst: 500, perMinute: 500 }, guestIp: { burst: 2, perMinute: 1 } },
    };
    app = new App(cfg, silentLogger(), { scrypt: FAST, heartbeatMs: 200 });
    await app.start();
  });

  afterAll(async () => {
    await app?.stop('test');
  });

  it('reports health and metrics', async () => {
    const h = await call('GET', '/health');
    expect(h.status).toBe(200);
    expect(h.body).toMatchObject({ status: 'ok', sessions: 0, players: 0, db: { status: 'up' }, redis: { status: 'up', mode: 'shared' }, degraded: [] });

    expect((await call('GET', '/metrics')).status).toBe(401);
    expect((await call('GET', '/metrics', { token: 'wrong-token-wrong-token' })).status).toBe(401);
    await new Promise((r) => setTimeout(r, 300)); // a few ticks and one heartbeat
    const m = await call('GET', '/metrics', { token: METRICS_TOKEN });
    expect(m.status).toBe(200);
    expect(m.body).toMatchObject({ state: 'running', sessions: { local: 0, cluster: 0 }, players: { local: 0, cluster: 0 }, servers: 1, tick: { hz: 30 } });
    expect(m.body.tick.ticks).toBeGreaterThan(3);
    for (const k of ['p50Ms', 'p95Ms', 'p99Ms']) expect(m.body.tick[k]).toBeGreaterThanOrEqual(0);
    for (const k of ['bytesInPerSec', 'bytesOutPerSec']) expect(m.body.net[k]).toBe(0);
    expect(m.body.db.pool.max).toBe(env!.cfg.db.poolMax);
  });

  it('refuses /metrics in production when no METRICS_TOKEN is set (review R1-09)', async () => {
    const prod = new App({ ...app.cfg, env: 'production', port: 8794, metricsToken: null, serverId: 'http-prod-8794' }, silentLogger(), { scrypt: FAST, heartbeatMs: 200 });
    await prod.start();
    try {
      const r = await client('http://127.0.0.1:8794')('GET', '/metrics');
      expect(r.status).toBe(403);
      expect((await client('http://127.0.0.1:8794')('GET', '/health')).status).toBe(200);
    } finally {
      await prod.stop('test');
    }
  });

  it('runs the account and character flow', async () => {
    const username = name();
    const reg = await call('POST', '/auth/register', { body: { username, password: 'a decent passphrase' } });
    expect(reg.status).toBe(201);
    expect(reg.body.accessToken).toMatch(/^eyJ/);
    expect((await call('POST', '/auth/register', { body: { username: username.toUpperCase(), password: 'a decent passphrase' } })).body.error.code).toBe('conflict');
    const bad = await call('POST', '/auth/login', { body: { username, password: 'wrong passphrase' } });
    expect(bad.status).toBe(401);
    expect(bad.body.error).toEqual({ code: 'invalid_credentials', message: 'wrong username or password' });
    const login = await call('POST', '/auth/login', { body: { username, password: 'a decent passphrase' } });
    expect(login.status).toBe(200);
    const token = login.body.accessToken as string;

    expect((await call('GET', '/auth/me')).status).toBe(401);
    expect((await call('GET', '/auth/me', { token: 'not.a.token' })).status).toBe(401);
    expect((await call('GET', '/auth/me', { token })).body.account).toEqual({ id: reg.body.account.id, username, guest: false });
    const sessions = await call('GET', '/auth/sessions', { token });
    expect(sessions.body.sessions).toHaveLength(2);
    expect(sessions.body.sessions.filter((s: { current: boolean }) => s.current)).toHaveLength(1);

    const created = await call('POST', '/characters', { token, body: { name: 'Marisol Vega', appearance: DEFAULT_APPEARANCE } });
    expect(created.status).toBe(201);
    const ch = created.body.character;
    expect(ch).toMatchObject({ name: 'Marisol Vega', cash: env!.cfg.economy.startingCash, bank: env!.cfg.economy.startingBank, repLevel: 1 });
    expect((await call('POST', '/characters', { token, body: { name: 'x', appearance: DEFAULT_APPEARANCE } })).status).toBe(400);
    expect((await call('GET', '/characters', { token })).body.characters).toHaveLength(1);

    const full = await call('GET', `/characters/${ch.id}`, { token });
    expect(full.status).toBe(200);
    expect(full.body.vehicles).toHaveLength(1); // the starter car
    expect(full.body.inventory).toBeDefined();
    const st = await call('GET', `/characters/${ch.id}/statement`, { token });
    expect(st.body.lines.map((l: { reason: string }) => l.reason)).toEqual(['starting_funds', 'starting_funds']);

    // somebody else's character is invisible, malformed ids too
    const other = (await call('POST', '/auth/register', { body: { username: name(), password: 'a decent passphrase' } })).body.accessToken;
    expect((await call('GET', `/characters/${ch.id}`, { token: other })).status).toBe(404);
    expect((await call('GET', '/characters/abc', { token: other })).status).toBe(404);
    expect((await call('GET', '/characters/%E0%A4%A', { token: other })).status).toBe(400);
  });

  it('rotates refresh tokens, detects reuse and logs out', async () => {
    const reg = await call('POST', '/auth/register', { body: { username: name(), password: 'a decent passphrase' } });
    const r2 = await call('POST', '/auth/refresh', { body: { refreshToken: reg.body.refreshToken } });
    expect(r2.status).toBe(200);
    const reuse = await call('POST', '/auth/refresh', { body: { refreshToken: reg.body.refreshToken } });
    expect(reuse.status).toBe(401);
    expect((await call('GET', '/auth/me', { token: r2.body.accessToken })).status).toBe(401); // family revoked

    const login = await call('POST', '/auth/login', { body: { username: reg.body.account.username, password: 'a decent passphrase' } });
    expect((await call('POST', '/auth/logout', { body: { refreshToken: login.body.refreshToken } })).body).toEqual({ revoked: true });
    expect((await call('GET', '/auth/me', { token: login.body.accessToken })).status).toBe(401);
  });

  it('upgrades guests and rate-limits guest creation through Redis (429 + Retry-After)', async () => {
    const g = await call('POST', '/auth/guest');
    expect(g.status).toBe(201);
    const up = await call('POST', '/auth/upgrade', { token: g.body.accessToken, body: { username: name(), password: 'a decent passphrase' } });
    expect(up.status).toBe(200);
    expect(up.body.account.guest).toBe(false);
    expect((await call('POST', '/auth/guest')).status).toBe(201);
    const limited = await call('POST', '/auth/guest');
    expect(limited.status).toBe(429);
    expect(limited.body.error.code).toBe('rate_limited');
    expect(Number(limited.headers.get('retry-after'))).toBeGreaterThanOrEqual(1);
    const m = await call('GET', '/metrics', { token: METRICS_TOKEN });
    expect(m.body.rateLimit.redisLimited).toBeGreaterThanOrEqual(1);
    expect(m.body.rateLimit.localAllowed).toBe(0);
  });

  it('rejects bad bodies, unknown routes and foreign origins', async () => {
    const big = await call('POST', '/auth/login', { raw: JSON.stringify({ username: 'x'.repeat(20_000) }), headers: { 'content-type': 'application/json' } });
    expect(big.status).toBe(413);
    expect((await call('POST', '/auth/login', { raw: '{nope', headers: { 'content-type': 'application/json' } })).status).toBe(400);
    expect((await call('POST', '/auth/login', { raw: '[1,2]', headers: { 'content-type': 'application/json' } })).status).toBe(400);
    expect((await call('POST', '/auth/login', { raw: '{"username":"a"}', headers: { 'content-type': 'text/plain' } })).status).toBe(400);
    expect((await call('GET', '/nope')).status).toBe(404);
    const wrongMethod = await call('GET', '/auth/login');
    expect(wrongMethod.status).toBe(405);
    expect(wrongMethod.headers.get('allow')).toBe('POST');

    const pre = await fetch('http://127.0.0.1:8791/auth/login', { method: 'OPTIONS', headers: { origin: 'http://localhost:5173', 'access-control-request-method': 'POST' } });
    expect(pre.status).toBe(204);
    expect(pre.headers.get('access-control-allow-origin')).toBe('http://localhost:5173');
    const foreign = await fetch('http://127.0.0.1:8791/health', { headers: { origin: 'https://evil.example' } });
    expect(foreign.headers.get('access-control-allow-origin')).toBeNull();
  });

  it('handles friend requests, acceptance with online status, decline and removal', async () => {
    const reg = async () => (await call('POST', '/auth/register', { body: { username: name(), password: 'a decent passphrase' } })).body;
    const [a, b, c] = [await reg(), await reg(), await reg()];
    const req = (who: typeof a, username: string) => call('POST', '/friends/request', { token: who.accessToken, body: { username } });
    expect((await req(a, a.account.username)).status).toBe(400);
    expect((await req(a, 'nobody_here_42')).status).toBe(404);
    expect((await req(a, b.account.username)).body).toEqual({ status: 'requested', accountId: b.account.id });
    expect((await req(a, b.account.username)).status).toBe(409);
    expect((await call('GET', '/friends', { token: b.accessToken })).body.incoming.map((e: { accountId: string }) => e.accountId)).toEqual([a.account.id]);

    const respond = (who: typeof a, accountId: string, accept: boolean) => call('POST', '/friends/respond', { token: who.accessToken, body: { accountId, accept } });
    expect((await respond(b, a.account.id, true)).body).toEqual({ ok: true });
    await app.presence.set({ accountId: a.account.id, serverId: 'srv-test', sessionId: 's1', characterId: null, since: Date.now() });
    const bList = (await call('GET', '/friends', { token: b.accessToken })).body;
    expect(bList.friends).toEqual([expect.objectContaining({ accountId: a.account.id, username: a.account.username, online: true })]);
    expect(bList.incoming).toEqual([]);

    // a request towards someone who already asked you accepts theirs
    await req(c, a.account.username);
    expect((await req(a, c.account.username)).body.status).toBe('accepted');
    expect((await call('POST', '/friends/remove', { token: a.accessToken, body: { accountId: b.account.id } })).body).toEqual({ removed: true });
    const aList = (await call('GET', '/friends', { token: a.accessToken })).body;
    expect(aList.friends.map((f: { accountId: string; online: boolean }) => [f.accountId, f.online])).toEqual([[c.account.id, false]]);

    await req(b, a.account.username);
    expect((await respond(a, b.account.id, false)).body).toEqual({ ok: true });
    expect((await respond(a, b.account.id, true)).status).toBe(404);
    expect((await respond(a, 'x', true)).status).toBe(400);
  });

  it('reports draining as soon as shutdown begins', async () => {
    const stopping = app.stop('test drain');
    expect((await app.health()).status).toBe('draining');
    await stopping;
    expect(app.state).toBe('stopped');
    await expect(fetch('http://127.0.0.1:8791/health')).rejects.toThrow();
  });
});

describe.skipIf(!env)('degraded mode: Redis unreachable (port 8792)', () => {
  let app: App;
  const call = client('http://127.0.0.1:8792');

  beforeAll(async () => {
    // nothing listens on 6390: every Redis-backed feature must fall back to process memory
    const cfg: ServerConfig = { ...env!.cfg, host: '127.0.0.1', port: 8792, redis: { url: 'redis://127.0.0.1:6390/15', keyPrefix: 'test:down:' } };
    app = new App(cfg, silentLogger(), { scrypt: FAST, redisWaitMs: 300 });
    await app.start();
  });

  afterAll(async () => {
    await app?.stop('test');
  });

  it('stays up, says so in /health, and keeps auth working with local rate limits', async () => {
    const h = await call('GET', '/health');
    expect(h.status).toBe(200);
    expect(h.body).toMatchObject({ status: 'degraded', db: { status: 'up' }, redis: { status: 'down', mode: 'local-fallback' } });
    expect(h.body.degraded.join(' ')).toMatch(/Redis unreachable/);
    const reg = await call('POST', '/auth/register', { body: { username: `down_${Math.floor(Math.random() * 1e9)}`, password: 'a decent passphrase' } });
    expect(reg.status).toBe(201);
    expect((await call('GET', '/auth/me', { token: reg.body.accessToken })).status).toBe(200);
    const m = await call('GET', '/metrics');
    expect(m.body.redis.mode).toBe('local-fallback');
    expect(m.body.sessions.cluster).toBeNull();
    expect(m.body.rateLimit.localAllowed).toBeGreaterThanOrEqual(2);
  });
});

describe.skipIf(!env || !redis)('process entry point (main.ts on port 8793)', () => {
  it('starts, serves, and exits 0 on SIGTERM after draining', async () => {
    const child = spawn(process.execPath, ['--import', 'tsx', 'src/server/main.ts'], {
      cwd: APP_ROOT,
      env: {
        ...process.env,
        NODE_ENV: 'test',
        LOG_LEVEL: 'info',
        SERVER_HOST: '127.0.0.1',
        SERVER_PORT: '8793',
        DB_SCHEMA: env!.schema,
        REDIS_URL: redis!.cfg.redis.url,
        REDIS_KEY_PREFIX: `${redis!.prefix}main:`,
        SHUTDOWN_GRACE_MS: '2000',
      },
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    let out = '';
    child.stdout.on('data', (d: Buffer) => (out += d.toString()));
    child.stderr.on('data', (d: Buffer) => (out += d.toString()));
    const exited = new Promise<number | null>((resolve) => child.once('exit', (code) => resolve(code)));
    try {
      const deadline = Date.now() + 20_000;
      while (!out.includes('[server] ready')) {
        if (Date.now() > deadline || child.exitCode !== null) throw new Error(`server did not start:\n${out}`);
        await new Promise((r) => setTimeout(r, 50));
      }
      const h = await fetch('http://127.0.0.1:8793/health').then((r) => r.json());
      expect(h.status).toBe('ok');
      const t0 = performance.now();
      child.kill('SIGTERM');
      expect(await exited).toBe(0);
      expect(performance.now() - t0).toBeLessThan(5_000);
      const lines = out.split('\n').filter((l) => l.startsWith('{')).map((l) => JSON.parse(l) as { msg: string; reason?: string });
      expect(lines.map((l) => l.msg)).toEqual(expect.arrayContaining(['[server] starting', '[server] ready', '[server] draining', '[server] stopped']));
      expect(lines.find((l) => l.msg === '[server] stopped')?.reason).toBe('SIGTERM');
    } finally {
      if (child.exitCode === null) child.kill('SIGKILL');
    }
  });
});

describe.skipIf(!env)('PostgreSQL unreachable (port 8794)', () => {
  it('answers 503 unavailable for requests that need it and /health down', async () => {
    // a pool aimed at a closed port: every query fails with ECONNREFUSED
    const cfg: ServerConfig = { ...env!.cfg, host: '127.0.0.1', port: 8794, db: { ...env!.cfg.db, port: 1 }, redis: { url: 'redis://127.0.0.1:6390/15', keyPrefix: 'test:dbdown:' } };
    const app = new App(cfg, silentLogger(), { scrypt: FAST, dbWaitMs: 200, redisWaitMs: 100 });
    await expect(app.start()).rejects.toThrow(/PostgreSQL unreachable/);
    await app.http.listen(8794, '127.0.0.1'); // serve anyway to observe the API's behaviour
    try {
      const call = client('http://127.0.0.1:8794');
      const h = await call('GET', '/health');
      expect(h.status).toBe(503);
      expect(h.body).toMatchObject({ status: 'down', db: { status: 'down' } });
      const login = await call('POST', '/auth/login', { body: { username: 'someone', password: 'whatever pass' } });
      expect(login.status).toBe(503);
      expect(login.body.error.code).toBe('unavailable');
      expect(login.headers.get('retry-after')).toBe('5');
    } finally {
      await app.stop('test');
    }
  });
});
