import { afterAll, describe, expect, it } from 'vitest';
import { silentLogger } from '../log';
import { openTestRedis } from '../testing/testEnv';
import { InviteStore } from './invites';
import { PresenceStore } from './presence';
import { RateLimiter } from './rateLimit';
import { RedisLink } from './redis';
import { ReconnectTokens } from './reconnect';
import { SessionRegistry, type SessionAd } from './sessionRegistry';

/**
 * Redis-backed services against the real Redis (logical db 15, random prefix), plus their
 * process-local fallbacks with Redis unreachable.
 */

const env = await openTestRedis();
const log = silentLogger();

function ad(over: Partial<SessionAd> & { sessionId: string }): SessionAd {
  return { serverId: 'srv-a', url: 'ws://a/ws', type: 'public', capacity: 4, players: 0, code: null, ownerAccountId: null, draining: false, ...over };
}

afterAll(async () => env?.drop());

describe.skipIf(!env)('rate limiting (Redis)', () => {
  it('allows a burst, then refuses with a retry delay; buckets are per id and shared by processes', async () => {
    const a = new RateLimiter(env!.link, log);
    // a second "process" with its own connection to the same Redis
    const otherLink = new RedisLink(env!.cfg.redis, log);
    await otherLink.connect();
    const b = new RateLimiter(otherLink, log);
    const spec = { burst: 5, perMinute: 6 }; // one token every 10 s
    const results = [];
    for (let i = 0; i < 4; i++) results.push(await a.take('test', 'ip-1', spec));
    for (let i = 0; i < 3; i++) results.push(await b.take('test', 'ip-1', spec));
    expect(results.map((r) => r.allowed)).toEqual([true, true, true, true, true, false, false]);
    expect(results.every((r) => r.backend === 'redis')).toBe(true);
    const refused = results[5]!;
    expect(refused.retryAfterMs).toBeGreaterThan(8_000);
    expect(refused.retryAfterMs).toBeLessThanOrEqual(10_000);
    expect((await a.take('test', 'ip-2', spec)).allowed).toBe(true);
    await expect(a.enforce('test', 'ip-1', spec)).rejects.toMatchObject({ code: 'rate_limited' });
    await otherLink.close();
  });

  it('refills over time and is exact under concurrent requests', async () => {
    const rl = new RateLimiter(env!.link, log);
    const spec = { burst: 10, perMinute: 60_000 }; // 1 token per ms
    const burst = await Promise.all(Array.from({ length: 30 }, () => rl.take('test', 'conc', { burst: 10, perMinute: 1 })));
    expect(burst.filter((r) => r.allowed)).toHaveLength(10);
    for (let i = 0; i < 10; i++) await rl.take('test', 'refill', spec);
    await new Promise((r) => setTimeout(r, 30));
    expect((await rl.take('test', 'refill', spec)).allowed).toBe(true);
  });
});

describe('rate limiting fallback (no Redis)', () => {
  it('uses process-local buckets with the same algorithm', async () => {
    let now = 1_000_000;
    const deadLink = new RedisLink({ url: 'redis://127.0.0.1:1/0', keyPrefix: 'x:' }, log);
    const rl = new RateLimiter(deadLink, log, () => now);
    const spec = { burst: 3, perMinute: 60 }; // one per second
    const r = [];
    for (let i = 0; i < 4; i++) r.push(await rl.take('auth', '1.2.3.4', spec));
    expect(r.map((x) => [x.allowed, x.backend])).toEqual([
      [true, 'local'],
      [true, 'local'],
      [true, 'local'],
      [false, 'local'],
    ]);
    expect(r[3]!.retryAfterMs).toBe(1000);
    now += 1000;
    expect((await rl.take('auth', '1.2.3.4', spec)).allowed).toBe(true);
    await deadLink.close();
  });
});

describe.skipIf(!env)('presence (Redis)', () => {
  it('stores, reads in bulk and only clears an entry owned by the caller', async () => {
    const p = new PresenceStore(env!.link, log, 30);
    await p.set({ accountId: '11', serverId: 'srv-a', sessionId: 's1', characterId: '5', since: 1 });
    await p.set({ accountId: '12', serverId: 'srv-b', sessionId: null, characterId: null, since: 2 });
    const many = await p.getMany(['11', '12', '13']);
    expect([...many.keys()].sort()).toEqual(['11', '12']);
    expect(many.get('11')).toMatchObject({ serverId: 'srv-a', sessionId: 's1' });
    // another server cannot clear srv-a's entry (the player moved there)
    const other = new PresenceStore(env!.link, log, 30);
    expect(await other.clear('11', 'srv-b')).toBe(false);
    expect(await p.get('11')).not.toBeNull();
    expect(await other.clear('11', 'srv-a')).toBe(true);
    expect(await p.get('11')).toBeNull();
    expect(await env!.link.client.ttl(env!.link.key('presence', '12'))).toBeGreaterThan(25);
  });
});

describe.skipIf(!env)('session registry and matchmaking (Redis)', () => {
  it('matchmakes into the fullest public session with room, across servers', async () => {
    const regA = new SessionRegistry(env!.link, log, 15);
    const otherLink = new RedisLink(env!.cfg.redis, log);
    await otherLink.connect();
    const regB = new SessionRegistry(otherLink, log, 15);
    await regA.publish(ad({ sessionId: 'pub-a1', players: 1 }));
    await regB.publish(ad({ sessionId: 'pub-b1', serverId: 'srv-b', url: 'ws://b/ws', players: 3 }));
    await regB.publish(ad({ sessionId: 'priv-b2', serverId: 'srv-b', type: 'private', players: 0, code: 'ABC123' }));

    // fullest with room first: pub-b1 (3/4) gets the one free seat...
    const first = await regA.matchmake();
    expect(first?.session).toMatchObject({ sessionId: 'pub-b1', serverId: 'srv-b', url: 'ws://b/ws' });
    // ...which is now reserved, so the next player goes to pub-a1
    const second = await regB.matchmake();
    expect(second?.session.sessionId).toBe('pub-a1');
    // private sessions are never matchmade, but are found by code
    expect((await regA.byCode('ABC123'))?.sessionId).toBe('priv-b2');

    // the player arrived on b: b re-publishes 4/4 and releases the reservation
    await regB.release('pub-b1', first!.reservationId);
    await regB.publish(ad({ sessionId: 'pub-b1', serverId: 'srv-b', url: 'ws://b/ws', players: 4 }));
    expect(await regA.reserve('pub-b1')).toBe('full');
    expect(await regA.reserve('nope')).toBe('not_found');

    // a draining session is skipped
    await regA.publish(ad({ sessionId: 'pub-a1', players: 1, draining: true }));
    expect(await regA.matchmake()).toBeNull();
    await otherLink.close();
  });

  it('finds a seat behind more full sessions than it scans (review R1-14)', async () => {
    const reg = new SessionRegistry(env!.link, log, 15);
    for (let i = 0; i < 60; i++) await reg.publish(ad({ sessionId: `full-${i}`, serverId: 'srv-full', capacity: 4, players: 4 }));
    await reg.publish(ad({ sessionId: 'roomy-1', serverId: 'srv-full', capacity: 4, players: 1 }));
    expect((await reg.matchmake({ candidates: 50 }))?.session.sessionId).toBe('roomy-1');
    // a full session that frees a seat is listed again on its next publish
    await reg.publish(ad({ sessionId: 'full-7', serverId: 'srv-full', capacity: 4, players: 3 }));
    expect((await reg.matchmake({ candidates: 50 }))?.session.sessionId).toBe('full-7');
    for (let i = 0; i < 60; i++) await reg.remove(`full-${i}`);
    await reg.remove('roomy-1');
  });

  it('cannot overfill a session when many servers matchmake at once', async () => {
    const reg = new SessionRegistry(env!.link, log, 15);
    await reg.publish(ad({ sessionId: 'race-1', capacity: 5, players: 2 }));
    const links = await Promise.all(
      Array.from({ length: 4 }, async () => {
        const l = new RedisLink(env!.cfg.redis, log);
        await l.connect();
        return l;
      }),
    );
    const results = await Promise.all(Array.from({ length: 12 }, (_, k) => new SessionRegistry(links[k % 4]!, log, 15).reserve('race-1')));
    expect(results.filter((r) => typeof r === 'object')).toHaveLength(3);
    expect(results.filter((r) => r === 'full')).toHaveLength(9);
    await Promise.all(links.map((l) => l.close()));
  });

  it('lists live servers and their totals, and forgets sessions of dead servers', async () => {
    let now = Date.now();
    const reg = new SessionRegistry(env!.link, log, 15, 20_000, () => now);
    await reg.publishServer({ serverId: 'srv-live', url: 'ws://live/ws', sessions: 2, players: 9, maxSessions: 64, startedAt: now, draining: false });
    const totals = await reg.clusterTotals();
    expect(totals).toMatchObject({ servers: 1, sessions: 2, players: 9 });
    now += 16_000; // heartbeat missed for longer than the TTL
    expect(await reg.servers()).toEqual([]);
    // an expired session hash is pruned from the open index by matchmaking
    await env!.link.client.zadd(env!.link.key('sessions', 'open'), 3, 'ghost');
    expect(await reg.matchmake()).toBeNull();
    expect(await env!.link.client.zscore(env!.link.key('sessions', 'open'), 'ghost')).toBeNull();
  });
});

describe.skipIf(!env)('invites and reconnect tokens (Redis)', () => {
  it('delivers an invite to its recipient once, before it expires', async () => {
    const inv = new InviteStore(env!.link, log, 2);
    const i = await inv.create({ fromAccountId: '1', fromName: 'Rosa', toAccountId: '2', sessionId: 'sess-1', serverId: 'srv-a' });
    expect((await inv.list('2')).map((x) => x.id)).toEqual([i.id]);
    expect(await inv.consume(i.id, '3')).toBeNull(); // not addressed to 3
    const used = await inv.consume(i.id, '2');
    expect(used).toMatchObject({ fromName: 'Rosa', sessionId: 'sess-1' });
    expect(await inv.consume(i.id, '2')).toBeNull(); // only once
    const late = await inv.create({ fromAccountId: '1', fromName: 'Rosa', toAccountId: '2', sessionId: 'sess-1', serverId: 'srv-a' });
    await new Promise((r) => setTimeout(r, 2100));
    expect(await inv.consume(late.id, '2')).toBeNull(); // expired
    expect(await inv.list('2')).toEqual([]);
  });

  it('reconnect tokens work once, for their account, on any server', async () => {
    const a = new ReconnectTokens(env!.link, log, 30);
    const b = new ReconnectTokens(env!.link, log, 30);
    const grant = { accountId: '7', characterId: '70', sessionId: 'sess-9', serverId: 'srv-a', entityId: 3 };
    const t = await a.issue(grant);
    expect(await b.consume(t, '8')).toBeNull();
    const t2 = await a.issue(grant);
    expect(await b.consume(t2, '7')).toEqual(grant);
    expect(await a.consume(t2, '7')).toBeNull();
    // the stored key is a digest, not the token itself
    const keys = await env!.link.client.keys(`${env!.prefix}reconnect:*`);
    expect(keys.some((k) => k.includes(t))).toBe(false);
  });
});
