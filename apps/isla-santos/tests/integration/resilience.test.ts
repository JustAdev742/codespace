import { afterAll, describe, expect, it } from 'vitest';
import { getCharacter } from '../../src/server/db/repo/characters';
import { GameClient } from '../../src/server/testing/gameClient';
import { MsgType } from '../../src/shared/net/protocol';
import { sleep, startServer, walk, type TestServer } from './harness';

/**
 * Disconnects, reconnects, persistence and hostile input over real WebSockets: a server with
 * the default 60 s reconnect grace (port 8798) and one with a 2 s grace that is also drained
 * at the end (port 8799).
 */

const srv: TestServer | null = await startServer(8798, { reconnectGraceS: 60 });
const short: TestServer | null = srv ? await startServer(8799, { reconnectGraceS: 2 }) : null;

describe.skipIf(!srv || !short)('disconnects, persistence and hostile input (ports 8798-8799)', () => {
  const s = srv!;
  const q = short!;
  afterAll(async () => {
    await s.stop();
    await q.stop().catch(() => undefined); // already drained by the last test
  });

  describe('reconnection', () => {
    it('resumes the same character in the same session after a dropped connection', async () => {
      const a = await s.player({ at: [600, 40, -600] });
      const b = await s.player({ at: [610, 40, -600] });
      const ja = await a.client.join({ mode: 'create', type: 'public' });
      await b.client.join({ mode: 'session', sessionId: ja.sessionId });
      await walk(a.client, { dx: 0, dz: 1 }, 5, 1000);
      const where = { ...a.client.pos };
      const token = a.client.welcome!.reconnect;
      a.client.drop(); // network loss: no close handshake
      await sleep(1500);
      // the others still see A, frozen where it was; nobody was told it left
      const frozen = b.client.player(ja.you)!;
      expect(Math.abs(frozen.position.z - where.z)).toBeLessThan(0.5);
      expect(Math.hypot(frozen.velocity.x, frozen.velocity.z)).toBe(0);
      expect(b.client.playersLeft).toEqual([]);
      // a new connection with the reconnect token: same session, same entity, same place
      const c = await s.connect();
      const w = await c.hello(a.token, { reconnect: token });
      expect(w.resuming).toBe(true);
      await c.waitFor(() => c.joined !== null, 3000, 'Joined (resumed)');
      expect(c.joined).toMatchObject({ sessionId: ja.sessionId, you: ja.you, resumed: true });
      expect(Math.abs(c.joined!.spawn.p[2] - where.z)).toBeLessThan(0.5);
      // and it plays on: moves are accepted, B sees it move again
      await walk(c, { dx: 0, dz: 1 }, 5, 800);
      expect(c.rejections()).toEqual([]);
      await sleep(200);
      expect(b.client.player(ja.you)!.position.z).toBeGreaterThan(where.z + 2);
      expect(b.client.playersLeft).toEqual([]);
      c.close();
      b.client.close();
    });

    it('resumes by account even without the token, but not with another character', async () => {
      const a = await s.player({ at: [700, 40, -600] });
      const ja = await a.client.join({ mode: 'create', type: 'public' });
      a.client.drop();
      await sleep(300);
      const c = await s.connect();
      const w = await c.hello(a.token);
      expect(w.resuming).toBe(true);
      await c.waitFor(() => c.joined !== null, 3000, 'Joined');
      expect(c.joined!.sessionId).toBe(ja.sessionId);
      c.close();
    });

    it('removes a held player after the grace period and saves where it was', async () => {
      const a = await q.player({ at: [800, 40, -600] });
      const b = await q.player({ at: [810, 40, -600] });
      const ja = await a.client.join({ mode: 'create', type: 'public' });
      await b.client.join({ mode: 'session', sessionId: ja.sessionId });
      await walk(a.client, { dx: 1, dz: 0 }, 4, 800);
      const where = { ...a.client.pos };
      a.client.drop();
      await b.client.waitFor(() => b.client.playersLeft.some((l) => l.id === ja.you), 6000, 'PlayerLeft after grace');
      expect(b.client.playersLeft.find((l) => l.id === ja.you)!.reason).toBe('disconnected');
      await sleep(300);
      const saved = await getCharacter(q.env.db, a.characterId);
      expect(Math.abs(saved!.position!.x - where.x)).toBeLessThan(0.5);
      // back later: a fresh join, at the saved position
      const c = await q.connect();
      const w = await c.hello(a.token);
      expect(w.resuming).toBe(false);
      const j = await c.join({ mode: 'session', sessionId: ja.sessionId });
      expect(j.resumed).toBe(false);
      expect(Math.abs(j.spawn.p[0] - where.x)).toBeLessThan(0.5);
      c.close();
      b.client.close();
    });
  });

  describe('hostile input', () => {
    it('rejects malformed messages without crashing and closes persistent offenders', async () => {
      const a = await s.player({ at: [900, 40, -600] });
      const b = await s.player({ at: [905, 40, -600] });
      const ja = await a.client.join({ mode: 'create', type: 'public' });
      await b.client.join({ mode: 'session', sessionId: ja.sessionId });
      const bad: Array<Uint8Array | string> = [
        new Uint8Array([200, 1, 2, 3]), // unknown type
        new Uint8Array([MsgType.Move, 1]), // truncated move
        new Uint8Array([MsgType.Move, 1, 1, 0, 0, 0, 0x7f, 0x7f, 0x7f]), // move with junk
        new Uint8Array([MsgType.Join, 0xc1]), // invalid msgpack byte
        new Uint8Array([MsgType.Join, 0x81, 0xa4, 0x6d, 0x6f, 0x64, 0x65, 0xa4, 0x6e, 0x6f, 0x70, 0x65]), // {mode:'nope'}
        new Uint8Array([MsgType.Chat, ...new Array(64).fill(0x91), 0x01]), // 64-deep nested arrays
        new Uint8Array([MsgType.Rpc, 0xdd, 0xff, 0xff, 0xff, 0xff]), // array32 claiming 4 billion items
        new Uint8Array([MsgType.Fire, 0x80]), // empty object for a strict schema
        new Uint8Array([]), // empty frame
      ];
      for (const m of bad) a.client.sendRaw(m);
      a.client.sendRaw('{"type":"hello"}', false); // text frame
      await a.client.waitFor(() => a.client.errors.length >= bad.length, 3000, 'errors');
      expect(a.client.errors.every((e) => e.code === 'bad_request' && !e.fatal)).toBe(true);
      expect(a.client.open).toBe(true);
      // still served: RPC and replication work for both
      expect((await a.client.call<{ type: string }>('session.info')).type).toBe('public');
      const n = b.client.snapshots;
      await sleep(300);
      expect(b.client.snapshots).toBeGreaterThan(n);
      // keep at it: 20 protocol errors and the connection is closed (1008)
      for (let i = 0; i < 25; i++) a.client.sendRaw(new Uint8Array([201]));
      expect(await a.client.closed).toBe(1008);
      b.client.close();
    });

    it('closes oversized frames (1009) and floods (4008) and keeps serving everyone else', async () => {
      const big = await s.player({ at: [1000, 40, -600] });
      const flood = await s.player({ at: [1005, 40, -600] });
      const ok = await s.player({ at: [1010, 40, -600] });
      const j = await ok.client.join({ mode: 'create', type: 'public' });
      await big.client.join({ mode: 'session', sessionId: j.sessionId });
      await flood.client.join({ mode: 'session', sessionId: j.sessionId });
      big.client.sendRaw(new Uint8Array(64 * 1024).fill(MsgType.Chat)); // 64 KiB > 8 KiB limit
      expect(await big.client.closed).toBe(1009);
      for (let i = 0; i < 600; i++) flood.client.send(MsgType.Ping, { t: i });
      expect(await flood.client.closed).toBe(4008);
      expect(flood.client.errors.at(-1)).toMatchObject({ code: 'rate_limited', fatal: true });
      // the bystander is fine
      const n = ok.client.snapshots;
      await sleep(300);
      expect(ok.client.snapshots).toBeGreaterThan(n);
      const h = await (await fetch(`${s.http}/health`)).json();
      expect(h.status).toBe('ok');
      const m = await s.metrics();
      expect(m.game.protocolErrors).toBeGreaterThan(0);
      ok.client.close();
    });

    it('refuses an unauthenticated upgrade flood from one address (429)', async () => {
      const limited = await startServer(8800, {}, {}, { rateLimits: { ...s.cfg.rateLimits, connectIp: { burst: 5, perMinute: 5 } } });
      try {
        const results = await Promise.allSettled(Array.from({ length: 8 }, () => GameClient.connect(limited!.ws)));
        const refused = results.filter((r) => r.status === 'rejected' && /429/.test(String(r.reason)));
        expect(refused.length).toBe(3);
        for (const r of results) if (r.status === 'fulfilled') r.value.close();
      } finally {
        await limited?.stop();
      }
    });
  });

  describe('shutdown', () => {
    it('drains: tells clients, saves every player and closes with 1012', async () => {
      const a = await q.player({ at: [1200, 40, -600] });
      await a.client.join({ mode: 'create', type: 'public' });
      await walk(a.client, { dx: -1, dz: 0 }, 5, 800);
      const where = { ...a.client.pos };
      await q.app.stop('test drain');
      expect(await a.client.closed).toBe(1012);
      expect(a.client.eventsOf('server.shutdown')).toEqual([{ reason: 'test drain' }]);
      const saved = await getCharacter(q.env.db, a.characterId);
      expect(Math.abs(saved!.position!.x - where.x)).toBeLessThan(0.5);
      expect(saved!.health).toBe(100);
    });
  });
});
