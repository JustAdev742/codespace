import { afterAll, describe, expect, it } from 'vitest';
import type { ServerConfig } from '../config';
import { setBan } from '../db/repo/accounts';
import { recentAudit } from '../db/repo/audit';
import { silentLogger } from '../log';
import { RateLimiter } from '../redis/rateLimit';
import { openTestDb } from '../testing/testEnv';
import { uniqueName } from '../testing/fixtures';
import { AuthService, type RequestContext } from './authService';

/**
 * Auth flows against the real PostgreSQL. Rate limits use the process-local backend here
 * (no Redis link) so these tests do not depend on Redis; the Redis backend is covered in
 * redis.test.ts and through the HTTP server tests.
 */

const env = await openTestDb();
const FAST = { N: 2 ** 12, r: 8, p: 1, keyLen: 32, saltLen: 16 };

describe.skipIf(!env)('auth flows (PostgreSQL)', () => {
  afterAll(async () => env?.drop());
  let now = Date.now();
  let ipCounter = 0;
  /** A fresh client IP per test so the per-IP buckets do not interfere. */
  const ctx = (): RequestContext => ({ ip: `10.0.0.${++ipCounter}`, userAgent: 'vitest' });
  const service = (overrides: Partial<ServerConfig['rateLimits']> = {}) => {
    const cfg = { ...env!.cfg, rateLimits: { ...env!.cfg.rateLimits, ...overrides } };
    return new AuthService(env!.db, cfg, new RateLimiter(null, silentLogger(), () => now), silentLogger(), () => now, { scrypt: FAST });
  };

  it('registers, logs in, and answers wrong passwords and unknown users identically', async () => {
    const auth = service();
    const name = uniqueName('rosa');
    const reg = await auth.register(name, 'a decent passphrase', ctx());
    expect(reg.account).toMatchObject({ username: name, guest: false });
    expect((await auth.authenticate(reg.accessToken)).accountId).toBe(reg.account.id);

    const login = await auth.login(name.toUpperCase(), 'a decent passphrase', ctx()); // case-insensitive name
    expect(login.account.id).toBe(reg.account.id);
    const wrong = await auth.login(name, 'not the passphrase', ctx()).catch((e: unknown) => e);
    const unknown = await auth.login(uniqueName('nobody'), 'not the passphrase', ctx()).catch((e: unknown) => e);
    expect(wrong).toMatchObject({ code: 'invalid_credentials', message: 'wrong username or password' });
    expect(unknown).toMatchObject({ code: 'invalid_credentials', message: 'wrong username or password' });

    await expect(auth.register(name.toLowerCase(), 'another passphrase', ctx())).rejects.toMatchObject({ code: 'conflict' });
    await expect(auth.register('guest_sneaky', 'another passphrase', ctx())).rejects.toMatchObject({ code: 'bad_request' });
    await expect(auth.register('no spaces allowed', 'another passphrase', ctx())).rejects.toMatchObject({ code: 'bad_request' });
    await expect(auth.register(uniqueName(), 'short', ctx())).rejects.toMatchObject({ code: 'bad_request' });

    const failures = await recentAudit(env!.db, { accountId: reg.account.id, action: 'auth.login_failed' });
    expect(failures).toHaveLength(1);
    expect(JSON.stringify(await recentAudit(env!.db, { accountId: reg.account.id }))).not.toContain('passphrase');
  });

  it('rejects expired access tokens and expired refresh tokens', async () => {
    const auth = service();
    const r = await auth.register(uniqueName(), 'a decent passphrase', ctx());
    now += env!.cfg.auth.accessTtlS * 1000 + 1;
    await expect(auth.authenticate(r.accessToken)).rejects.toMatchObject({ code: 'token_expired' });
    const refreshed = await auth.refresh(r.refreshToken, ctx());
    expect((await auth.authenticate(refreshed.accessToken)).accountId).toBe(r.account.id);
    now += env!.cfg.auth.refreshTtlS * 1000 + 1;
    await expect(auth.refresh(refreshed.refreshToken, ctx())).rejects.toMatchObject({ code: 'unauthorized', message: /expired/ });
  });

  it('rotates refresh tokens; reusing a consumed one revokes the whole login session', async () => {
    const auth = service();
    const r = await auth.register(uniqueName(), 'a decent passphrase', ctx());
    const r2 = await auth.refresh(r.refreshToken, ctx());
    expect(r2.refreshToken).not.toBe(r.refreshToken);
    const r3 = await auth.refresh(r2.refreshToken, ctx());

    // an attacker replays the first (already used) token
    await expect(auth.refresh(r.refreshToken, ctx())).rejects.toMatchObject({ code: 'unauthorized', message: /already used/ });
    // ...which also kills the legitimate holder's latest tokens
    await expect(auth.refresh(r3.refreshToken, ctx())).rejects.toMatchObject({ code: 'unauthorized' });
    await expect(auth.authenticate(r3.accessToken)).rejects.toMatchObject({ code: 'unauthorized' });
    expect(await recentAudit(env!.db, { accountId: r.account.id, action: 'auth.refresh_reuse' })).toHaveLength(1);

    // a separate login session of the same account is unaffected
    const other = await auth.login(r.account.username, 'a decent passphrase', ctx());
    expect((await auth.authenticate(other.accessToken)).accountId).toBe(r.account.id);
  });

  it('serialises concurrent refreshes of one token: one wins, the replay revokes the session', async () => {
    const auth = service();
    const r = await auth.register(uniqueName(), 'a decent passphrase', ctx());
    const results = await Promise.allSettled([auth.refresh(r.refreshToken, ctx()), auth.refresh(r.refreshToken, ctx())]);
    expect(results.filter((x) => x.status === 'fulfilled')).toHaveLength(1);
    const winner = (results.find((x) => x.status === 'fulfilled') as PromiseFulfilledResult<Awaited<ReturnType<AuthService['refresh']>>>).value;
    await expect(auth.authenticate(winner.accessToken)).rejects.toMatchObject({ code: 'unauthorized' });
  });

  it('logout revokes the session immediately (refresh and access tokens); logoutAll ends every session', async () => {
    const auth = service();
    const name = uniqueName();
    const a = await auth.register(name, 'a decent passphrase', ctx());
    const b = await auth.login(name, 'a decent passphrase', ctx());
    expect(await auth.logout(a.refreshToken, ctx())).toBe(true);
    await expect(auth.refresh(a.refreshToken, ctx())).rejects.toMatchObject({ code: 'unauthorized' });
    await expect(auth.authenticate(a.accessToken)).rejects.toMatchObject({ code: 'unauthorized' });
    expect(await auth.logout(a.refreshToken, ctx())).toBe(false);
    // b is still logged in until logoutAll
    const principal = await auth.authenticate(b.accessToken);
    expect((await auth.sessions(principal)).length).toBe(1);
    expect(await auth.logoutAll(principal, ctx())).toBe(1);
    await expect(auth.authenticate(b.accessToken)).rejects.toMatchObject({ code: 'unauthorized' });
    await expect(auth.refresh(b.refreshToken, ctx())).rejects.toMatchObject({ code: 'unauthorized' });
  });

  it('bans block login, refresh and existing access tokens', async () => {
    const auth = service();
    const name = uniqueName();
    const r = await auth.register(name, 'a decent passphrase', ctx());
    await setBan(env!.db, r.account.id, new Date(now + 3_600_000), 'griefing');
    await expect(auth.login(name, 'a decent passphrase', ctx())).rejects.toMatchObject({ code: 'banned', detail: { reason: 'griefing' } });
    await expect(auth.refresh(r.refreshToken, ctx())).rejects.toMatchObject({ code: 'banned' });
    await expect(auth.authenticate(r.accessToken)).rejects.toMatchObject({ code: 'banned' });
    now += 3_600_001;
    expect((await auth.login(name, 'a decent passphrase', ctx())).account.id).toBe(r.account.id);
  });

  it('creates guests and upgrades them to full accounts', async () => {
    const auth = service();
    const g = await auth.guest(ctx());
    expect(g.account.guest).toBe(true);
    expect(g.account.username).toMatch(/^guest_[0-9a-f]{10}$/);
    // guests have no password
    await expect(auth.login(g.account.username, 'anything at all', ctx())).rejects.toMatchObject({ code: 'invalid_credentials' });
    const principal = await auth.authenticate(g.accessToken);
    const name = uniqueName('upg');
    const up = await auth.upgradeGuest(principal, name, 'a decent passphrase', ctx());
    expect(up.account).toEqual({ id: g.account.id, username: name, guest: false });
    expect((await auth.login(name, 'a decent passphrase', ctx())).account.id).toBe(g.account.id);
    await expect(auth.upgradeGuest(await auth.authenticate(up.accessToken), uniqueName(), 'a decent passphrase', ctx())).rejects.toMatchObject({ code: 'invalid_state' });
    // the upgrade rotated the refresh token: the guest's one is spent, the new one works
    const next = await auth.refresh(up.refreshToken, ctx());
    expect(next.account.username).toBe(name);
    await expect(auth.refresh(g.refreshToken, ctx())).rejects.toMatchObject({ code: 'unauthorized', message: /already used/ });
  });

  it('rate-limits auth per IP, logins per username and IP and per username overall, and guest creation per IP', async () => {
    const auth = service({
      authIp: { burst: 3, perMinute: 1 }, authAccount: { burst: 2, perMinute: 1 }, authAccountGlobal: { burst: 4, perMinute: 1 }, guestIp: { burst: 1, perMinute: 1 },
    });
    const code = (e: { code: string }) => e.code;
    const ip = ctx();
    const outcomes = [];
    for (let i = 0; i < 4; i++) outcomes.push(await auth.login(uniqueName(), 'whatever pass', ip).catch(code));
    expect(outcomes).toEqual(['invalid_credentials', 'invalid_credentials', 'invalid_credentials', 'rate_limited']);

    // guessing a player's password from one address runs into the (username, IP) bucket...
    const victim = uniqueName('victim');
    await auth.register(victim, 'the real passphrase', ctx());
    const attacker = ctx();
    const fromOne = [];
    for (let i = 0; i < 3; i++) fromOne.push(await auth.login(victim, 'guess number one', attacker).catch(code));
    expect(fromOne).toEqual(['invalid_credentials', 'invalid_credentials', 'rate_limited']);
    // ...which does not lock the player out of their own login from their address (review R1-03)
    expect((await auth.login(victim, 'the real passphrase', ctx())).account.username).toBe(victim);
    // guesses spread over many addresses are stopped by the per-username bucket (4 tokens:
    // the attacker's 2 accepted guesses and the player's login took 3)
    const spread = [];
    for (let i = 0; i < 3; i++) spread.push(await auth.login(victim, 'guess number two', ctx()).catch(code));
    expect(spread).toEqual(['invalid_credentials', 'rate_limited', 'rate_limited']);

    const gip = ctx();
    await auth.guest(gip);
    await expect(auth.guest(gip)).rejects.toMatchObject({ code: 'rate_limited', detail: { retryAfterMs: expect.any(Number) } });
  });
});
