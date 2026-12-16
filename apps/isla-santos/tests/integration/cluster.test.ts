/**
 * Two game servers sharing PostgreSQL and Redis (ports 8801 and 8802), as two processes of a
 * cluster would: matchmaking on one server lands in a public session hosted by the other
 * (Redirect + one-time admission ticket), and a reconnect token presented to the wrong server
 * sends the player back to the server that holds its character.
 */
import { afterAll, describe, expect, it } from 'vitest';
import { GameClient } from '../../src/server/testing/gameClient';
import { sleep, startCluster } from './harness';

const cluster = await startCluster([8801, 8802], { reconnectGraceS: 60 });

describe.skipIf(!cluster)('two servers sharing Redis (ports 8801, 8802)', () => {
  const [A, B] = cluster!.servers as [NonNullable<typeof cluster>['servers'][number], NonNullable<typeof cluster>['servers'][number]];
  afterAll(async () => {
    await cluster!.stop();
  });

  /** Until A's session ad is in the shared registry (published right after the join). */
  async function published(sessionId: string): Promise<void> {
    for (let i = 0; i < 40; i++) {
      if (await B.app.registry.get(sessionId)) return;
      await sleep(50);
    }
    throw new Error('session ad never reached the registry');
  }

  it('matchmaking on B redirects into the session hosted by A; the ticket works once', async () => {
    const a = await A.player({ at: [300, 40, 300] });
    const ja = await a.client.join({ mode: 'matchmake' });
    expect(ja.type).toBe('public');
    await published(ja.sessionId);

    // B has no session of its own: it sends the player to A's session with a ticket
    const b = await B.player({ at: [310, 40, 300] });
    await expect(b.client.join({ mode: 'matchmake' })).rejects.toThrow(/redirected/);
    const r = b.client.redirect!;
    expect(r).toMatchObject({ url: A.ws, sessionId: ja.sessionId, reason: 'matchmake' });
    expect(r.ticket).toMatch(/^[A-Za-z0-9_-]{16,64}$/);
    expect(B.app.game!.sessions.size).toBe(0);
    b.client.close();

    // the client follows the redirect: same session as A's player, they see each other
    const b2 = await GameClient.connect(r.url);
    await b2.hello(b.token);
    const jb = await b2.join({ mode: 'session', sessionId: r.sessionId, ticket: r.ticket! });
    expect(jb.sessionId).toBe(ja.sessionId);
    await a.client.waitFor(() => a.client.playersJoined.some((p) => p.id === jb.you), 2000, 'PlayerJoined on A');
    await b2.waitFor(() => b2.player(ja.you) !== null, 2000, 'A in b2 snapshot');
    await a.client.waitFor(() => a.client.player(jb.you) !== null, 2000, 'b2 in A snapshot');

    // the ticket was single-use
    const c = await A.player();
    await expect(c.client.join({ mode: 'session', sessionId: r.sessionId, ticket: r.ticket! })).rejects.toThrow(/forbidden: invalid or expired admission ticket/);

    // both processes publish their load (heartbeat every second here): the totals add up
    let m = await B.metrics();
    for (let i = 0; i < 30 && m.players.cluster !== 2; i++) {
      await sleep(100);
      m = await B.metrics();
    }
    expect(m.servers).toBe(2);
    expect(m.sessions.cluster).toBe(1);
    expect(m.players.cluster).toBe(2);
    expect(m.players.local).toBe(0);
    b2.close();
    c.client.close();
    a.client.close();
  });

  it('a reconnect token presented to B sends the player back to A, which resumes it', async () => {
    const a = await A.player({ at: [-600, 40, 300] });
    const ja = await a.client.join({ mode: 'create', type: 'public' });
    const before = a.client.welcome!.reconnect;
    a.client.drop();
    // A holds the character for the grace period and stores the reconnect grant in Redis
    await sleep(300);
    expect(A.app.game!.players.has(a.accountId)).toBe(true);

    const viaB = await GameClient.connect(B.ws);
    const w = await viaB.hello(a.token, { reconnect: before });
    expect(w.resuming).toBe(false);
    await viaB.waitFor(() => viaB.redirect !== null, 2000, 'Redirect to the holding server');
    expect(viaB.redirect).toMatchObject({ url: A.ws, sessionId: ja.sessionId, ticket: null, reason: 'resume' });
    viaB.close();

    const back = await GameClient.connect(A.ws);
    const w2 = await back.hello(a.token);
    expect(w2.resuming).toBe(true);
    await back.waitFor(() => back.joined !== null, 2000, 'Joined (resumed)');
    expect(back.joined).toMatchObject({ sessionId: ja.sessionId, you: ja.you, resumed: true });
    expect(back.joined!.spawn.p[0]).toBeCloseTo(-600, 1);
    back.close();
  });
});
