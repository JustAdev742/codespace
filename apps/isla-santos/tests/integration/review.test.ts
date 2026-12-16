import { connect as tcpConnect } from 'node:net';
import { afterAll, describe, expect, it } from 'vitest';
import { getVehicle, returnVehiclesOfSessions } from '../../src/server/db/repo/vehicles';
import { GameClient } from '../../src/server/testing/gameClient';
import { MsgType } from '../../src/shared/net/protocol';
import { sleep, startServer, type TestServer } from './harness';

/**
 * Regression tests for the round-1 online security review (docs/reviews/ROUND1_ONLINE_REVIEW.md),
 * over real WebSockets against real PostgreSQL and Redis:
 *
 *   port 8804  MAX_CONNECTIONS_PER_IP = 3                         (R1-02)
 *   port 8805  RL_SESSION_CREATE 2/1, RL_JOIN_CODE 3/1, RL_JOIN_ACCOUNT 4/1, autosave 1 s
 *                                                                 (R1-01, R1-04, R1-05, R1-08, R1-10)
 *   port 8806  MAX_SESSIONS = 4: at most 3 non-public sessions    (R1-01)
 *
 * Every client connects from 127.0.0.1, so per-IP limits are shared by all tests of a server.
 */

const capped: TestServer | null = await startServer(8804, { maxConnectionsPerIp: 3 });
const limited: TestServer | null = capped
  ? await startServer(8805, {}, { autosaveMs: 1_000 }, {
    rateLimits: { sessionCreate: { burst: 2, perMinute: 1 }, joinCode: { burst: 3, perMinute: 1 }, joinAccount: { burst: 4, perMinute: 1 } },
  })
  : null;
const small: TestServer | null = limited ? await startServer(8806, { maxSessions: 4 }) : null;

async function until(test: () => boolean | Promise<boolean>, timeoutMs: number, what: string): Promise<void> {
  const end = performance.now() + timeoutMs;
  while (!(await test())) {
    if (performance.now() > end) throw new Error(`timed out waiting for ${what}`);
    await sleep(100);
  }
}

const errorCode = (e: unknown): string | undefined => (e as { code?: string }).code;

/** A raw upgrade request without Sec-WebSocket-Key: ws aborts the handshake. Resolves the status line. */
function brokenUpgrade(port: number): Promise<string> {
  return new Promise((resolve, reject) => {
    let data = '';
    const sock = tcpConnect(port, '127.0.0.1', () => {
      sock.write('GET /ws HTTP/1.1\r\nHost: 127.0.0.1\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Version: 13\r\n\r\n');
    });
    sock.on('data', (d: Buffer) => (data += d.toString('latin1')));
    sock.on('close', () => resolve(data.split('\r\n')[0] ?? ''));
    sock.on('error', reject);
  });
}

describe.skipIf(!capped || !limited || !small)('security review regressions (ports 8804-8806)', () => {
  afterAll(async () => {
    await small?.stop();
    await limited?.stop();
    await capped?.stop();
  });

  describe('R1-02 simultaneous connections per IP', () => {
    it('admits exactly MAX_CONNECTIONS_PER_IP sockets from one address, even in a parallel burst', async () => {
      const s = capped!;
      const results = await Promise.allSettled(Array.from({ length: 7 }, () => GameClient.connect(s.ws)));
      const open = results.flatMap((r) => (r.status === 'fulfilled' ? [r.value] : []));
      const refused = results.filter((r) => r.status === 'rejected' && /HTTP 429/.test(String(r.reason)));
      expect(open.length).toBe(3);
      expect(refused.length).toBe(4);
      // the slot comes back when a socket closes
      open[0]!.close();
      await open[0]!.closed;
      let again: GameClient | null = null;
      await until(async () => {
        again = await GameClient.connect(s.ws).catch(() => null);
        return again !== null;
      }, 3_000, 'a freed slot');
      await expect(GameClient.connect(s.ws)).rejects.toThrow(/HTTP 429/);
      for (const c of [...open.slice(1), again!]) c.close();
      await Promise.all([...open.slice(1), again!].map((c) => c.closed));
      const m = await s.metrics();
      expect(m.net.upgradesRefused).toBeGreaterThanOrEqual(5);
    });

    it('releases the slot of an upgrade whose handshake ws aborts', async () => {
      const s = capped!;
      for (let i = 0; i < 5; i++) expect(await brokenUpgrade(s.cfg.port)).toMatch(/^HTTP\/1\.1 400/);
      // none of the five aborted handshakes still holds one of the three slots
      const cs = await Promise.all([1, 2, 3].map(() => GameClient.connect(s.ws)));
      for (const c of cs) c.close();
      await Promise.all(cs.map((c) => c.closed));
    });
  });

  describe('R1-01 session slots', () => {
    it('rate-limits session creation per account', async () => {
      const s = limited!;
      const p = await s.player();
      await p.client.join({ mode: 'create', type: 'private' });
      await p.client.join({ mode: 'create', type: 'solo' });
      const third = await p.client.join({ mode: 'create', type: 'friends' }).catch(errorCode);
      expect(third).toBe('rate_limited');
      // the refused create left the player where they were
      const info = await p.client.call<{ type: string }>('session.info');
      expect(info.type).toBe('solo');
      p.client.close();
    });

    it('rate-limits joins of any kind per account', async () => {
      const s = limited!;
      const p = await s.player();
      for (let i = 0; i < 4; i++) {
        const r = await p.client.join({ mode: 'matchmake' }).catch(errorCode);
        expect(typeof r === 'object' || r === 'invalid_state').toBe(true); // joined, or already in it
      }
      expect(await p.client.join({ mode: 'matchmake' }).catch(errorCode)).toBe('rate_limited');
      p.client.close();
    });

    it('closes an empty non-public session within seconds instead of 30 s', async () => {
      const s = limited!;
      const game = s.app.game!;
      const p = await s.player();
      const first = await p.client.join({ mode: 'create', type: 'private' });
      expect(game.sessions.has(first.sessionId)).toBe(true);
      await p.client.leave();
      await until(() => !game.sessions.has(first.sessionId), 9_000, 'the empty private session to close');
      // public sessions still linger for matchmaking
      const pub = await p.client.join({ mode: 'matchmake' });
      await p.client.leave();
      await sleep(7_000);
      expect(game.sessions.has(pub.sessionId)).toBe(true);
      p.client.close();
    }, 30_000);

    it('keeps a quarter of the session slots for public matchmaking', async () => {
      const s = small!;
      const game = s.app.game!;
      const solo = await Promise.all([1, 2, 3].map(() => s.player()));
      for (const p of solo) await p.client.join({ mode: 'create', type: 'solo' });
      const late = await s.player();
      expect(await late.client.join({ mode: 'create', type: 'private' }).catch(errorCode)).toBe('unavailable');
      expect(game.sessions.size).toBe(3);
      // the reserved slot is there for public play
      const pub = await late.client.join({ mode: 'matchmake' });
      expect(pub.type).toBe('public');
      expect(game.sessions.size).toBe(4);
      // once a solo player leaves, their slot frees up within seconds
      await solo[0]!.client.leave();
      await until(() => game.sessions.size === 3, 9_000, 'the solo session to close');
      const again = await s.player();
      expect((await again.client.join({ mode: 'create', type: 'private' })).type).toBe('private');
      for (const p of [...solo, late, again]) p.client.close();
    }, 30_000);
  });

  describe('R1-04 private session codes', () => {
    it('limits code joins per account and per IP, right or wrong', async () => {
      const s = limited!;
      const owner = await s.player();
      const room = await owner.client.join({ mode: 'create', type: 'private' });
      expect(room.code).toMatch(/^[A-Z0-9]{6}$/);
      const guest = await s.player();
      expect((await guest.client.join({ mode: 'code', code: room.code! })).sessionId).toBe(room.sessionId);
      const prober = await s.player();
      const wrong = room.code === 'AAAAAA' ? 'BBBBBB' : 'AAAAAA';
      expect(await prober.client.join({ mode: 'code', code: wrong }).catch(errorCode)).toBe('not_found');
      expect(await prober.client.join({ mode: 'code', code: wrong }).catch(errorCode)).toBe('not_found');
      // the address has used its 3 tries: even the right code is refused now, for anyone here
      expect(await prober.client.join({ mode: 'code', code: room.code! }).catch(errorCode)).toBe('rate_limited');
      for (const p of [owner, guest, prober]) p.client.close();
    });
  });

  describe('R1-08 housekeeping', () => {
    it('purges idempotency records of non-ledger RPCs after a day', async () => {
      const s = limited!;
      const a = await s.account();
      const hash = 'a'.repeat(64);
      await s.env.db.query(
        `INSERT INTO rpc_results (idempotency_key, character_id, method, request_hash, result, created_at)
         VALUES ($1, $2, 'item.use', $3, '{}', now() - interval '25 hours'), ($4, $2, 'item.use', $3, '{}', now() - interval '1 hour')`,
        [`${a.characterId}:item.use:old`, a.characterId, hash, `${a.characterId}:item.use:new`],
      );
      await s.app.housekeeping();
      const { rows } = await s.env.db.query<{ idempotency_key: string }>('SELECT idempotency_key FROM rpc_results WHERE character_id = $1', [a.characterId]);
      expect(rows.map((r) => r.idempotency_key)).toEqual([`${a.characterId}:item.use:new`]);
    });
  });

  describe('R1-10 vehicle condition while out', () => {
    it('autosaves the damage of a car that is out, so a server crash does not repair it', async () => {
      const s = limited!;
      const game = s.app.game!;
      const p = await s.player();
      const joined = await p.client.join({ mode: 'matchmake' });
      const { vehicles } = await p.client.call<{ vehicles: Array<{ id: string }> }>('garage.list');
      const vehicleId = vehicles[0]!.id;
      const out = await p.client.call<{ netId: string }>('garage.retrieve', { vehicleId });
      const v = game.sessions.get(joined.sessionId)!.vehicles.find((x) => x.netIdStr === out.netId)!;
      v.damage = 153; // the car took a beating: condition 0.4
      await until(async () => Math.abs((await getVehicle(s.env.db, p.characterId, vehicleId))!.condition - 0.4) < 0.01, 4_000, 'the autosaved condition');
      // the process dies here; another one's housekeeping returns the car from the dead session
      expect(await returnVehiclesOfSessions(s.env.db, [joined.sessionId])).toBe(1);
      const back = (await getVehicle(s.env.db, p.characterId, vehicleId))!;
      expect(back.state).toBe('stored');
      expect(back.condition).toBeCloseTo(0.4, 2);
      p.client.drop();
    });
  });

  describe('R1-05 vehicle retrieval racing a leave', () => {
    it('puts the car back in the garage when its owner leaves before it arrives', async () => {
      const s = limited!;
      const game = s.app.game!;
      const p = await s.player();
      const joined = await p.client.join({ mode: 'matchmake' });
      const session = game.sessions.get(joined.sessionId)!;
      const { vehicles } = await p.client.call<{ vehicles: Array<{ id: string }> }>('garage.list');
      const vehicleId = vehicles[0]!.id;

      // hold the "stored -> out" UPDATE until the player has left the session
      const db = s.app.db;
      const query = db.query.bind(db);
      let reached!: () => void;
      const atUpdate = new Promise<void>((r) => (reached = r));
      let release!: () => void;
      const gate = new Promise<void>((r) => (release = r));
      db.query = (async (text: string, params?: readonly unknown[]) => {
        if (text.includes("SET state = 'out'")) {
          reached();
          await gate;
        }
        return query(text, params);
      }) as typeof db.query;
      try {
        const retrieval = p.client.rpc('garage.retrieve', { vehicleId });
        await atUpdate;
        // Leave takes the player out of the session at once; its save (and the Left reply)
        // queue behind the retrieval, which runs per character in order
        p.client.send(MsgType.Leave, {});
        await until(() => !game.players.has(p.accountId), 3_000, 'the player to leave');
        release();
        const r = await retrieval;
        expect(r.ok).toBe(false);
        if (!r.ok) expect(r.e.code).toBe('not_in_session');
        await p.client.waitFor(() => p.client.lefts.length > 0, 5_000, 'Left');
      } finally {
        db.query = query;
        release();
      }
      // no car was left behind in the session, and the garage has it
      expect(session.vehicles.filter((v) => v.ownerCharacterId === p.characterId)).toHaveLength(0);
      expect((await getVehicle(s.env.db, p.characterId, vehicleId))!.state).toBe('stored');
      // so the next retrieval works at once
      await p.client.join({ mode: 'matchmake' });
      const out = await p.client.call<{ netId: string }>('garage.retrieve', { vehicleId });
      expect(Number(out.netId)).toBeGreaterThan(0);
      p.client.close();
    });
  });
});
