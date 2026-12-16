import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { GameClient } from '../../src/server/testing/gameClient';
import { MsgType } from '../../src/shared/net/protocol';
import { PF, PLAYER_STRIDE, type EntityFrame } from '../../src/shared/net/snapshot';
import { sleep, startServer, walk, type TestServer } from './harness';

/**
 * Sessions over real WebSockets (server on port 8795): authentication on connect,
 * matchmaking, the five session types, replication between players, interest management and
 * chat limits.
 */

const NEAR = 60;
const FAR = 200;
const srv: TestServer | null = await startServer(
  8795,
  { interestNearM: NEAR, interestFarM: FAR, interestFarDivisor: 4, blipIntervalMs: 400, sessionCapacity: 16 },
  { helloTimeoutMs: 600 },
);

describe.skipIf(!srv)('game sessions (port 8795)', () => {
  const s = srv!;
  afterAll(async () => {
    await s.stop();
  });

  describe('authentication on connect', () => {
    it('refuses a bad token with 4001 and keeps serving', async () => {
      const c = await s.connect();
      c.send(MsgType.Hello, { v: 2, token: 'not-a-token' });
      expect(await c.closed).toBe(4001);
      expect(c.errors[0]).toMatchObject({ code: 'unauthorized', fatal: true });
      expect(c.welcome).toBeNull();
    });

    it('refuses an old protocol version with 4002', async () => {
      const a = await s.account();
      const c = await s.connect();
      c.send(MsgType.Hello, { v: 1, token: a.token });
      expect(await c.closed).toBe(4002);
      expect(c.errors[0]?.code).toBe('protocol_mismatch');
    });

    it('closes connections that never say Hello', async () => {
      const c = await s.connect();
      expect(await c.closed).toBe(4001);
    });

    it('rejects messages before Hello without closing', async () => {
      const a = await s.account();
      const c = await s.connect();
      c.send(MsgType.Join, { mode: 'matchmake' });
      await c.waitFor(() => c.errors.length > 0, 2000, 'error');
      expect(c.errors[0]).toMatchObject({ code: 'bad_request' });
      const w = await c.hello(a.token);
      expect(w).toMatchObject({ v: 2, accountId: a.accountId, resuming: false, tickHz: 30, snapshotHz: 20 });
      expect(w.character?.id).toBe(a.characterId);
      expect(w.reconnect.length).toBeGreaterThanOrEqual(16);
      c.close();
    });

    it('lets a second connection of the same account replace the first (4004)', async () => {
      const a = await s.account();
      const c1 = await s.connect();
      await c1.hello(a.token);
      const c2 = await s.connect();
      await c2.hello(a.token);
      expect(await c1.closed).toBe(4004);
      c2.close();
    });
  });

  describe('matchmaking', () => {
    it('puts concurrent players into the same public session', async () => {
      const ps = await Promise.all([1, 2, 3, 4].map(() => s.player()));
      const joined = await Promise.all(ps.map((p) => p.client.join({ mode: 'matchmake' })));
      const ids = new Set(joined.map((j) => j.sessionId));
      expect(ids.size).toBe(1);
      expect(joined[0]!.type).toBe('public');
      expect(new Set(joined.map((j) => j.you)).size).toBe(4);
      // the last one to arrive sees everyone; the others were told about later arrivals
      const last = joined.reduce((a, b) => (a.players.length > b.players.length ? a : b));
      expect(last.players.length).toBe(4);
      const first = ps[joined.findIndex((j) => j.players.length === 1)]!;
      await first.client.waitFor(() => first.client.playersJoined.length === 3, 2000, 'PlayerJoined x3');
      const info = await first.client.call('session.info');
      expect(info).toMatchObject({ type: 'public', players: 4, capacity: 16 });
      for (const p of ps) p.client.close();
    });
  });

  describe('replication', () => {
    it('streams each player to the other in snapshots', async () => {
      const a = await s.player({ at: [300, 40, 300] });
      const b = await s.player({ at: [310, 40, 300] });
      const ja = await a.client.join({ mode: 'create', type: 'public' });
      const jb = await b.client.join({ mode: 'session', sessionId: ja.sessionId });
      expect(jb.sessionId).toBe(ja.sessionId);
      expect(jb.spawn.p).toEqual([310, 40, 300]);
      await walk(a.client, { dx: 0, dz: -1 }, 5, 1500);
      const seen = () => b.client.player(ja.you);
      await b.client.waitFor(() => (seen()?.position.z ?? 1e9) < 300 - 5, 3000, 'A moving north in B snapshots');
      const pa = seen()!;
      expect(pa.position.x).toBeCloseTo(300, 0);
      expect(Math.abs(pa.position.z - a.client.pos.z)).toBeLessThan(1.5);
      expect(pa.mode).toBe('onfoot');
      expect(pa.health).toBe(100);
      // B's own entity is in its snapshots too (server truth for its own state)
      expect(b.client.visiblePlayers()).toEqual(expect.arrayContaining([ja.you, jb.you]));
      // snapshots arrive at about 20 Hz
      const n0 = b.client.snapshots;
      await sleep(1000);
      expect(b.client.snapshots - n0).toBeGreaterThanOrEqual(15);
      expect(b.client.snapshots - n0).toBeLessThanOrEqual(23);
      a.client.close();
      b.client.close();
    });

    it('sends near players at full rate, mid-range players at a reduced rate and culls far ones', async () => {
      const ox = 1000;
      const oz = 1000;
      const obs = await s.player({ at: [ox, 40, oz] });
      const near = await s.player({ at: [ox + 30, 40, oz] });
      const mid = await s.player({ at: [ox + 130, 40, oz] });
      const far = await s.player({ at: [ox + 450, 40, oz] });
      const j = await obs.client.join({ mode: 'create', type: 'public' });
      const jn = await near.client.join({ mode: 'session', sessionId: j.sessionId });
      const jm = await mid.client.join({ mode: 'session', sessionId: j.sessionId });
      const jf = await far.client.join({ mode: 'session', sessionId: j.sessionId });
      let nearUpdates = 0;
      let midUpdates = 0;
      let lastNear = NaN;
      let lastMid = NaN;
      let farSeen = 0;
      obs.client.onSnapshot = (f: EntityFrame) => {
        const zi = (id: number) => {
          const i = f.findPlayer(id);
          return i < 0 ? NaN : f.pState[i * PLAYER_STRIDE + PF.Z]!;
        };
        const zn = zi(jn.you);
        const zm = zi(jm.you);
        if (zn !== lastNear) nearUpdates++;
        if (zm !== lastMid) midUpdates++;
        lastNear = zn;
        lastMid = zm;
        if (f.findPlayer(jf.you) >= 0) farSeen++;
      };
      await Promise.all([
        walk(near.client, { dx: 0, dz: 1 }, 3, 2500),
        walk(mid.client, { dx: 0, dz: 1 }, 3, 2500),
        walk(far.client, { dx: 0, dz: 1 }, 3, 2500),
      ]);
      obs.client.onSnapshot = null;
      // 2.5 s of 20 Hz snapshots: the near player changes in nearly every frame, the mid-range
      // one in every 4th (INTEREST_FAR_DIVISOR), the far one is never sent
      expect(nearUpdates).toBeGreaterThan(35);
      expect(midUpdates).toBeGreaterThan(6);
      expect(midUpdates).toBeLessThan(nearUpdates / 2.5);
      expect(farSeen).toBe(0);
      // ... but it is on the map (blips: every member, 1 m precision)
      await obs.client.waitFor(() => obs.client.blips.some(([id]) => id === jf.you), 2000, 'far blip');
      const blip = obs.client.blips.find(([id]) => id === jf.you)!;
      expect(blip[1]).toBe(ox + 450);
      for (const p of [obs, near, mid, far]) p.client.close();
    });
  });

  describe('session types', () => {
    it('private sessions are joined with their code and never matchmade', async () => {
      const owner = await s.player();
      const guest = await s.player();
      const stranger = await s.player();
      const j = await owner.client.join({ mode: 'create', type: 'private', capacity: 4 });
      expect(j.type).toBe('private');
      expect(j.code).toMatch(/^[A-Z0-9]{6}$/);
      expect(j.capacity).toBe(4);
      const jg = await guest.client.join({ mode: 'code', code: j.code! });
      expect(jg.sessionId).toBe(j.sessionId);
      await expect(stranger.client.join({ mode: 'code', code: j.code === 'AAAAAA' ? 'BBBBBB' : 'AAAAAA' })).rejects.toThrow(/not_found/);
      await expect(stranger.client.join({ mode: 'session', sessionId: j.sessionId })).rejects.toThrow(/forbidden/);
      const jm = await stranger.client.join({ mode: 'matchmake' });
      expect(jm.sessionId).not.toBe(j.sessionId);
      for (const p of [owner, guest, stranger]) p.client.close();
    });

    it('friends-only sessions admit the owner\'s friends', async () => {
      const owner = await s.player();
      const friend = await s.player();
      const stranger = await s.player();
      await s.befriend(owner, friend);
      const j = await owner.client.join({ mode: 'create', type: 'friends' });
      const jf = await friend.client.join({ mode: 'friend', accountId: owner.accountId });
      expect(jf.sessionId).toBe(j.sessionId);
      await expect(stranger.client.join({ mode: 'friend', accountId: owner.accountId })).rejects.toThrow(/forbidden/);
      await expect(stranger.client.join({ mode: 'session', sessionId: j.sessionId })).rejects.toThrow(/forbidden/);
      for (const p of [owner, friend, stranger]) p.client.close();
    });

    it('invite-only sessions admit invited friends', async () => {
      const owner = await s.player();
      const friend = await s.player();
      const stranger = await s.player();
      await s.befriend(owner, friend);
      const j = await owner.client.join({ mode: 'create', type: 'invite' });
      await expect(friend.client.join({ mode: 'session', sessionId: j.sessionId })).rejects.toThrow(/forbidden/);
      const r = await owner.client.rpc('session.invite', { accountId: stranger.accountId });
      expect(r.ok ? null : r.e.code).toBe('forbidden');
      const inv = await owner.client.call<{ inviteId: string }>('session.invite', { accountId: friend.accountId });
      // the invitee is told at once (same server)
      await friend.client.waitFor(() => friend.client.eventsOf('invite').length > 0, 2000, 'invite event');
      expect(friend.client.eventsOf('invite')[0]).toMatchObject({ inviteId: inv.inviteId, fromAccountId: owner.accountId, sessionId: j.sessionId });
      const listed = await friend.client.call<{ invites: Array<{ inviteId: string }> }>('session.invites');
      expect(listed.invites.map((i) => i.inviteId)).toContain(inv.inviteId);
      const ji = await friend.client.join({ mode: 'invite', inviteId: inv.inviteId });
      expect(ji.sessionId).toBe(j.sessionId);
      // invites are single-use and personal
      await expect(stranger.client.join({ mode: 'invite', inviteId: inv.inviteId })).rejects.toThrow(/not_found/);
      for (const p of [owner, friend, stranger]) p.client.close();
    });

    it('solo sessions hold one player', async () => {
      const owner = await s.player();
      const other = await s.player();
      await s.befriend(owner, other);
      const j = await owner.client.join({ mode: 'create', type: 'solo' });
      expect(j.capacity).toBe(1);
      await expect(other.client.join({ mode: 'friend', accountId: owner.accountId })).rejects.toThrow(/forbidden|session_full/);
      const r = await owner.client.rpc('session.invite', { accountId: other.accountId });
      expect(r.ok ? null : r.e.code).toBe('invalid_state');
      owner.client.close();
      other.client.close();
    });

    it('leaving tells the others and switching sessions works', async () => {
      const a = await s.player();
      const b = await s.player();
      const ja = await a.client.join({ mode: 'create', type: 'public' });
      await b.client.join({ mode: 'session', sessionId: ja.sessionId });
      expect(await b.client.leave()).toBe('left');
      await a.client.waitFor(() => a.client.playersLeft.length > 0, 2000, 'PlayerLeft');
      expect(a.client.playersLeft[0]!.reason).toBe('left');
      const jb = await b.client.join({ mode: 'create', type: 'private' });
      expect(jb.sessionId).not.toBe(ja.sessionId);
      // joining another session while in one leaves the first
      const jb2 = await b.client.join({ mode: 'session', sessionId: ja.sessionId });
      expect(jb2.sessionId).toBe(ja.sessionId);
      a.client.close();
      b.client.close();
    });
  });

  describe('refused joins and presence', () => {
    it('a refused join keeps the player in the session they are in', async () => {
      const a = await s.player();
      const b = await s.player();
      const ja = await a.client.join({ mode: 'create', type: 'public' });
      const jb = await b.client.join({ mode: 'session', sessionId: ja.sessionId });
      const owner = await s.player();
      const priv = await owner.client.join({ mode: 'create', type: 'friends' });
      const lefts = b.client.lefts.length;
      await expect(b.client.join({ mode: 'code', code: 'ZZZZZ9' })).rejects.toThrow(/not_found/);
      await expect(b.client.join({ mode: 'session', sessionId: priv.sessionId })).rejects.toThrow(/forbidden/);
      await expect(b.client.join({ mode: 'session', sessionId: ja.sessionId })).rejects.toThrow(/invalid_state/);
      expect(b.client.lefts.length).toBe(lefts);
      const info = await b.client.call<{ sessionId: string; players: number }>('session.info');
      expect(info).toMatchObject({ sessionId: jb.sessionId, players: 2 });
      for (const p of [a, b, owner]) p.client.close();
    });

    it('friends see a signed-in friend online in the lobby, in a session, and offline after', async () => {
      const a = await s.player();
      const b = await s.player();
      await s.befriend(a, b);
      const status = async () => {
        const r = await fetch(`${s.http}/friends`, { headers: { authorization: `Bearer ${a.token}` } });
        const body = (await r.json()) as { friends: Array<{ accountId: string; online: boolean; inSession: boolean }> };
        const f = body.friends.find((x) => x.accountId === b.accountId);
        return f ? `${f.online ? 'online' : 'offline'}${f.inSession ? '+session' : ''}` : 'missing';
      };
      expect(await status()).toBe('online'); // connected, in no session
      await b.client.join({ mode: 'matchmake' });
      expect(await status()).toBe('online+session');
      expect(await b.client.leave()).toBe('left');
      expect(await status()).toBe('online'); // back in the lobby
      b.client.close();
      await b.client.closed;
      let last = '';
      for (let i = 0; i < 20 && last !== 'offline'; i++) {
        last = await status();
        if (last !== 'offline') await sleep(100);
      }
      expect(last).toBe('offline');
      a.client.close();
    });
  });

  describe('chat', () => {
    it('delivers messages, strips control characters and enforces length and rate limits', async () => {
      const a = await s.player();
      const b = await s.player();
      const ja = await a.client.join({ mode: 'create', type: 'private' });
      await b.client.join({ mode: 'code', code: ja.code! });
      a.client.chat('hello\u0007 ‮  world');
      await b.client.waitFor(() => b.client.chats.length === 1, 2000, 'chat');
      expect(b.client.chats[0]).toMatchObject({ from: ja.you, name: 'Test Runner', text: 'hello world' });
      // over the length limit: refused by the schema, never delivered
      const errs = a.client.errors.length;
      a.client.chat('x'.repeat(201));
      await a.client.waitFor(() => a.client.errors.length > errs, 2000, 'length error');
      expect(a.client.errors.at(-1)!.code).toBe('bad_request');
      // burst of 5, then 1 every 2 s: 4 more pass (one was spent above), the rest are refused
      for (let i = 0; i < 8; i++) a.client.chat(`spam ${i}`);
      await sleep(400);
      expect(b.client.chats.length).toBe(5);
      expect(a.client.errors.filter((e) => e.code === 'rate_limited').length).toBe(4);
      a.client.close();
      b.client.close();
    });
  });

  it('reports sessions, players and connections in /metrics and /health', async () => {
    const a = await s.player();
    await a.client.join({ mode: 'matchmake' });
    const m = await s.metrics();
    expect(m.sessions.local).toBeGreaterThanOrEqual(1);
    expect(m.players.local).toBeGreaterThanOrEqual(1);
    expect(m.net.connections).toBeGreaterThanOrEqual(1);
    expect(m.game.snapshotsSent).toBeGreaterThan(0);
    const h = await (await fetch(`${s.http}/health`)).json();
    expect(h.status).toBe('ok');
    a.client.close();
  });

  it('refuses upgrades from foreign origins and on other paths', async () => {
    await expect(GameClient.connect(s.ws, { origin: 'https://evil.example' })).rejects.toThrow(/403/);
    await expect(GameClient.connect(s.ws.replace('/ws', '/nope'))).rejects.toThrow(/404/);
    const ok = await GameClient.connect(s.ws, { origin: 'http://localhost:5173' });
    ok.close();
  });
});

beforeAll(() => {
  if (!srv) process.stderr.write('[integration] sessions: PostgreSQL/Redis not running, skipped\n');
});
