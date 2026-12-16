import { randomBytes } from 'node:crypto';
import { SESSION_TYPES, type SessionType } from '../../shared/net/protocol';
import type { Log } from '../log';
import { LocalTtlMap } from './localTtl';
import { LuaScript, type RedisLink } from './redis';

/**
 * Cluster-wide registry of game servers and their sessions, so matchmaking works across
 * several server processes.
 *
 *   server:<serverId>          HASH  url, sessions, players, maxSessions, startedAt, draining   (TTL)
 *   servers                    ZSET  serverId -> last heartbeat (ms)
 *   session:<sessionId>        HASH  serverId, url, type, capacity, players, code, owner, draining (TTL)
 *   session:<sessionId>:resv   ZSET  reservationId -> expiry (ms): seats promised to players
 *                                    who are on their way (matchmade, not yet joined)
 *   sessions:open              ZSET  sessionId -> players: public sessions (matchmaking index)
 *   sessioncode:<CODE>         STRING sessionId (private sessions joinable by code)        (TTL)
 *
 * Each server re-publishes its sessions every few seconds (heartbeat); entries of a process
 * that dies expire after `ttlS`. Matchmaking is one Lua script: it walks the open sessions
 * from fullest to emptiest (players stay together), skips expired/draining/full ones (a
 * session is full when players + live reservations >= capacity) and reserves a seat in the
 * first that fits, atomically, so two servers matchmaking at the same moment cannot overfill
 * a session. The joining server confirms the reservation when the player arrives; an unused
 * reservation lapses after `reservationTtlMs`.
 *
 * The scripts touch keys derived from the index (not declared in KEYS), so this needs a
 * single Redis instance, not Redis Cluster.
 *
 * Without Redis: the registry keeps this process's own sessions in memory and matchmakes
 * among them only.
 */

export interface SessionAd {
  sessionId: string;
  serverId: string;
  /** WebSocket URL of the hosting server process. */
  url: string;
  type: SessionType;
  capacity: number;
  players: number;
  /** Join code for private sessions. */
  code: string | null;
  ownerAccountId: string | null;
  draining: boolean;
}

export interface ServerAd {
  serverId: string;
  url: string;
  sessions: number;
  players: number;
  maxSessions: number;
  startedAt: number;
  draining: boolean;
}

export interface Reservation {
  session: SessionAd;
  reservationId: string;
}

const MATCHMAKE = new LuaScript(`
local ids = redis.call('ZREVRANGE', KEYS[1], 0, tonumber(ARGV[6]) - 1)
for _, id in ipairs(ids) do
  local hkey = ARGV[1] .. 'session:' .. id
  local h = redis.call('HMGET', hkey, 'capacity', 'players', 'serverId', 'draining')
  if not h[1] then
    redis.call('ZREM', KEYS[1], id)
  elseif h[4] ~= '1' and h[3] ~= ARGV[5] then
    local rkey = hkey .. ':resv'
    redis.call('ZREMRANGEBYSCORE', rkey, '-inf', ARGV[2])
    local reserved = redis.call('ZCARD', rkey)
    if tonumber(h[2]) + reserved < tonumber(h[1]) then
      redis.call('ZADD', rkey, tonumber(ARGV[2]) + tonumber(ARGV[3]), ARGV[4])
      redis.call('PEXPIRE', rkey, tonumber(ARGV[3]) + 1000)
      return id
    end
  end
end
return false
`);

/** Reserve a seat in one specific session (join by code / invite / friend) if it has room. */
const RESERVE_IN = new LuaScript(`
local h = redis.call('HMGET', KEYS[1], 'capacity', 'players', 'draining')
if not h[1] then return -1 end
if h[3] == '1' then return -2 end
redis.call('ZREMRANGEBYSCORE', KEYS[2], '-inf', ARGV[1])
if tonumber(h[2]) + redis.call('ZCARD', KEYS[2]) >= tonumber(h[1]) then return 0 end
redis.call('ZADD', KEYS[2], tonumber(ARGV[1]) + tonumber(ARGV[2]), ARGV[3])
redis.call('PEXPIRE', KEYS[2], tonumber(ARGV[2]) + 1000)
return 1
`);

function adToHash(ad: SessionAd): Record<string, string> {
  return {
    serverId: ad.serverId, url: ad.url, type: ad.type, capacity: String(ad.capacity), players: String(ad.players),
    code: ad.code ?? '', owner: ad.ownerAccountId ?? '', draining: ad.draining ? '1' : '0',
  };
}

function hashToAd(sessionId: string, h: Record<string, string>): SessionAd | null {
  if (!h.serverId || !(SESSION_TYPES as readonly string[]).includes(h.type ?? '')) return null;
  return {
    sessionId, serverId: h.serverId, url: h.url ?? '', type: h.type as SessionType, capacity: Number(h.capacity), players: Number(h.players),
    code: h.code || null, ownerAccountId: h.owner || null, draining: h.draining === '1',
  };
}

export class SessionRegistry {
  readonly #localSessions: LocalTtlMap<SessionAd>;
  readonly #localResv = new Map<string, Map<string, number>>();

  constructor(
    private readonly link: RedisLink | null,
    private readonly log: Log,
    readonly ttlS = 15,
    readonly reservationTtlMs = 20_000,
    private readonly clock: () => number = Date.now,
  ) {
    this.#localSessions = new LocalTtlMap<SessionAd>(10_000, clock);
  }

  /**
   * Whether a lookup that finds nothing means the session does not exist anywhere: true with
   * a reachable Redis, and in single-process mode (no Redis configured); false while a
   * configured Redis is down, when only this process's own sessions are known.
   */
  get authoritative(): boolean {
    return this.link === null || this.link.available;
  }

  /** Publish or refresh a session advertisement (call on change and on every heartbeat). */
  async publish(ad: SessionAd): Promise<void> {
    this.#localSessions.set(ad.sessionId, ad, this.ttlS * 1000);
    const l = this.link;
    if (!l?.available) return;
    try {
      const key = l.key('session', ad.sessionId);
      const m = l.client.multi().hset(key, adToHash(ad)).expire(key, this.ttlS);
      // the open index only lists public sessions with a free seat: MATCHMAKE walks it fullest
      // first and looks at a bounded number of candidates, so full sessions left in it would
      // crowd out the ones with room once there are more of them than candidates
      if (ad.type === 'public' && !ad.draining && ad.players < ad.capacity) m.zadd(l.key('sessions', 'open'), ad.players, ad.sessionId);
      else m.zrem(l.key('sessions', 'open'), ad.sessionId);
      if (ad.code) m.set(l.key('sessioncode', ad.code), ad.sessionId, 'EX', this.ttlS);
      await m.exec();
    } catch (err) {
      this.log.debug({ err }, '[sessions] publish failed');
    }
  }

  async remove(sessionId: string, code: string | null = null): Promise<void> {
    this.#localSessions.delete(sessionId);
    this.#localResv.delete(sessionId);
    const l = this.link;
    if (!l?.available) return;
    try {
      const m = l.client.multi().del(l.key('session', sessionId), l.key('session', sessionId, 'resv')).zrem(l.key('sessions', 'open'), sessionId);
      if (code) m.del(l.key('sessioncode', code));
      await m.exec();
    } catch (err) {
      this.log.debug({ err }, '[sessions] remove failed');
    }
  }

  async get(sessionId: string): Promise<SessionAd | null> {
    const l = this.link;
    if (l?.available) {
      try {
        return hashToAd(sessionId, await l.client.hgetall(l.key('session', sessionId)));
      } catch (err) {
        this.log.debug({ err }, '[sessions] get failed');
      }
    }
    return this.#localSessions.get(sessionId) ?? null;
  }

  async byCode(code: string): Promise<SessionAd | null> {
    const l = this.link;
    if (l?.available) {
      try {
        const id = await l.client.get(l.key('sessioncode', code));
        return id ? this.get(id) : null;
      } catch (err) {
        this.log.debug({ err }, '[sessions] byCode failed');
      }
    }
    return this.#localSessions.values().find((s) => s.code === code) ?? null;
  }

  /**
   * Public sessions that are not draining, fullest first (the session browser). Cluster-wide
   * with Redis, this process's own otherwise.
   */
  async openSessions(limit = 50): Promise<SessionAd[]> {
    const l = this.link;
    if (l?.available) {
      try {
        const ids = await l.client.zrevrange(l.key('sessions', 'open'), 0, Math.max(0, limit - 1));
        if (ids.length === 0) return [];
        const m = l.client.multi();
        for (const id of ids) m.hgetall(l.key('session', id));
        const rows = (await m.exec()) ?? [];
        const out: SessionAd[] = [];
        rows.forEach(([err, h], i) => {
          if (err || !h) return;
          const ad = hashToAd(ids[i]!, h as Record<string, string>);
          if (ad && ad.type === 'public' && !ad.draining) out.push(ad);
        });
        return out;
      } catch (err) {
        this.log.debug({ err }, '[sessions] openSessions failed, local only');
      }
    }
    return this.#localSessions
      .values()
      .filter((s) => s.type === 'public' && !s.draining)
      .sort((a, b) => b.players - a.players)
      .slice(0, limit);
  }

  /**
   * Find the fullest public session with a free seat (cluster-wide) and reserve the seat.
   * `excludeServerId` skips sessions of one server (e.g. a draining caller).
   */
  async matchmake(opts: { excludeServerId?: string; candidates?: number } = {}): Promise<Reservation | null> {
    const reservationId = randomBytes(9).toString('base64url');
    const l = this.link;
    if (l?.available) {
      try {
        const now = this.clock();
        const id = (await MATCHMAKE.run(l.client, [l.key('sessions', 'open')], [
          l.prefix, now, this.reservationTtlMs, reservationId, opts.excludeServerId ?? '', opts.candidates ?? 50,
        ])) as string | null;
        if (!id) return null;
        const session = await this.get(id);
        return session ? { session, reservationId } : null;
      } catch (err) {
        this.log.debug({ err }, '[sessions] matchmake failed, local only');
      }
    }
    const open = this.#localSessions
      .values()
      .filter((s) => s.type === 'public' && !s.draining && s.serverId !== opts.excludeServerId)
      .sort((a, b) => b.players - a.players);
    for (const s of open) if (this.#reserveLocal(s, reservationId)) return { session: s, reservationId };
    return null;
  }

  /**
   * Reserve a seat in a specific session (joining by code, invite or a friend's presence).
   * Returns the session, or the reason it cannot be joined.
   */
  async reserve(sessionId: string): Promise<Reservation | 'not_found' | 'full' | 'draining'> {
    const reservationId = randomBytes(9).toString('base64url');
    const l = this.link;
    if (l?.available) {
      try {
        const r = (await RESERVE_IN.run(l.client, [l.key('session', sessionId), l.key('session', sessionId, 'resv')], [this.clock(), this.reservationTtlMs, reservationId])) as number;
        if (r === -1) return 'not_found';
        if (r === -2) return 'draining';
        if (r === 0) return 'full';
        const session = await this.get(sessionId);
        return session ? { session, reservationId } : 'not_found';
      } catch (err) {
        this.log.debug({ err }, '[sessions] reserve failed, local only');
      }
    }
    const s = this.#localSessions.get(sessionId);
    if (!s) return 'not_found';
    if (s.draining) return 'draining';
    return this.#reserveLocal(s, reservationId) ? { session: s, reservationId } : 'full';
  }

  /** The player arrived (or gave up): release the reserved seat. */
  async release(sessionId: string, reservationId: string): Promise<void> {
    this.#localResv.get(sessionId)?.delete(reservationId);
    const l = this.link;
    if (!l?.available) return;
    try {
      await l.client.zrem(l.key('session', sessionId, 'resv'), reservationId);
    } catch (err) {
      this.log.debug({ err }, '[sessions] release failed');
    }
  }

  async publishServer(ad: ServerAd): Promise<void> {
    const l = this.link;
    if (!l?.available) return;
    try {
      const key = l.key('server', ad.serverId);
      await l.client
        .multi()
        .hset(key, {
          url: ad.url, sessions: String(ad.sessions), players: String(ad.players), maxSessions: String(ad.maxSessions),
          startedAt: String(ad.startedAt), draining: ad.draining ? '1' : '0',
        })
        .expire(key, this.ttlS)
        .zadd(l.key('servers'), this.clock(), ad.serverId)
        .exec();
    } catch (err) {
      this.log.debug({ err }, '[sessions] publishServer failed');
    }
  }

  async removeServer(serverId: string): Promise<void> {
    const l = this.link;
    if (!l?.available) return;
    try {
      await l.client.multi().del(l.key('server', serverId)).zrem(l.key('servers'), serverId).exec();
    } catch (err) {
      this.log.debug({ err }, '[sessions] removeServer failed');
    }
  }

  /** Live servers (heartbeat within the TTL), pruning dead ones from the index. */
  async servers(): Promise<ServerAd[]> {
    const l = this.link;
    if (!l?.available) return [];
    const idx = l.key('servers');
    await l.client.zremrangebyscore(idx, '-inf', this.clock() - this.ttlS * 1000);
    const ids = await l.client.zrange(idx, 0, -1);
    const out: ServerAd[] = [];
    for (const id of ids) {
      const h = await l.client.hgetall(l.key('server', id));
      if (!h.url) continue;
      out.push({
        serverId: id, url: h.url, sessions: Number(h.sessions), players: Number(h.players), maxSessions: Number(h.maxSessions),
        startedAt: Number(h.startedAt), draining: h.draining === '1',
      });
    }
    return out;
  }

  /** Totals over live servers, or null when Redis is unavailable (no cluster view). */
  async clusterTotals(): Promise<{ servers: number; sessions: number; players: number } | null> {
    if (!this.link?.available) return null;
    try {
      const servers = await this.servers();
      return { servers: servers.length, sessions: servers.reduce((s, x) => s + x.sessions, 0), players: servers.reduce((s, x) => s + x.players, 0) };
    } catch {
      return null;
    }
  }

  #reserveLocal(s: SessionAd, reservationId: string): boolean {
    const now = this.clock();
    let resv = this.#localResv.get(s.sessionId);
    if (!resv) this.#localResv.set(s.sessionId, (resv = new Map()));
    for (const [id, exp] of resv) if (exp <= now) resv.delete(id);
    if (s.players + resv.size >= s.capacity) return false;
    resv.set(reservationId, now + this.reservationTtlMs);
    return true;
  }
}
