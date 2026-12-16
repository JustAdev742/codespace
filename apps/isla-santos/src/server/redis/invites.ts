import { randomBytes } from 'node:crypto';
import { GameError, ErrorCode } from '../errors';
import type { Log } from '../log';
import { LocalTtlMap } from './localTtl';
import { LuaScript, type RedisLink } from './redis';

/**
 * Session invites with a time-to-live (INVITE_TTL_S, default 10 minutes).
 *
 *   invite:<inviteId>   HASH  from, fromName, to, sessionId, serverId, createdAt, expiresAt (TTL)
 *   invites:<accountId> ZSET  inviteId -> expiry (ms): the recipient's pending invites
 *
 * consume() is one Lua script: it checks the invite is addressed to the caller, deletes it
 * and removes it from the index, so an invite is used at most once. A recipient holds at
 * most MAX_PENDING invites; older ones expire on their own.
 */

export const MAX_PENDING_INVITES = 20;

export interface Invite {
  id: string;
  fromAccountId: string;
  fromName: string;
  toAccountId: string;
  sessionId: string;
  serverId: string;
  createdAt: number;
  expiresAt: number;
}

const CONSUME = new LuaScript(`
if redis.call('HGET', KEYS[1], 'to') ~= ARGV[1] then return false end
local all = redis.call('HGETALL', KEYS[1])
redis.call('DEL', KEYS[1])
redis.call('ZREM', KEYS[2], ARGV[2])
return all
`);

function fromHash(id: string, h: Record<string, string>): Invite | null {
  if (!h.to || !h.sessionId) return null;
  return {
    id, fromAccountId: h.from ?? '', fromName: h.fromName ?? '', toAccountId: h.to, sessionId: h.sessionId, serverId: h.serverId ?? '',
    createdAt: Number(h.createdAt), expiresAt: Number(h.expiresAt),
  };
}

function pairsToHash(pairs: string[]): Record<string, string> {
  const h: Record<string, string> = {};
  for (let i = 0; i + 1 < pairs.length; i += 2) h[pairs[i]!] = pairs[i + 1]!;
  return h;
}

export class InviteStore {
  readonly #local: LocalTtlMap<Invite>;

  constructor(
    private readonly link: RedisLink | null,
    private readonly log: Log,
    readonly ttlS = 600,
    private readonly clock: () => number = Date.now,
  ) {
    this.#local = new LocalTtlMap<Invite>(50_000, clock);
  }

  async create(i: Omit<Invite, 'id' | 'createdAt' | 'expiresAt'>): Promise<Invite> {
    const now = this.clock();
    const invite: Invite = { ...i, id: randomBytes(12).toString('base64url'), createdAt: now, expiresAt: now + this.ttlS * 1000 };
    const l = this.link;
    if (l?.available) {
      try {
        const idx = l.key('invites', i.toAccountId);
        await l.client.zremrangebyscore(idx, '-inf', now);
        if ((await l.client.zcard(idx)) >= MAX_PENDING_INVITES) throw new GameError(ErrorCode.LimitReached, 'that player has too many pending invites');
        const key = l.key('invite', invite.id);
        await l.client
          .multi()
          .hset(key, {
            from: invite.fromAccountId, fromName: invite.fromName, to: invite.toAccountId, sessionId: invite.sessionId, serverId: invite.serverId,
            createdAt: String(invite.createdAt), expiresAt: String(invite.expiresAt),
          })
          .expire(key, this.ttlS)
          .zadd(idx, invite.expiresAt, invite.id)
          .expire(idx, this.ttlS)
          .exec();
        return invite;
      } catch (err) {
        if (err instanceof GameError) throw err;
        this.log.debug({ err }, '[invites] redis create failed, keeping it locally');
      }
    }
    if (this.#local.values().filter((x) => x.toAccountId === i.toAccountId).length >= MAX_PENDING_INVITES) {
      throw new GameError(ErrorCode.LimitReached, 'that player has too many pending invites');
    }
    this.#local.set(invite.id, invite, this.ttlS * 1000);
    return invite;
  }

  /** Pending, unexpired invites addressed to `accountId`, oldest first. */
  async list(accountId: string): Promise<Invite[]> {
    const l = this.link;
    if (l?.available) {
      try {
        const idx = l.key('invites', accountId);
        await l.client.zremrangebyscore(idx, '-inf', this.clock());
        const ids = await l.client.zrange(idx, 0, -1);
        const out: Invite[] = [];
        for (const id of ids) {
          const inv = fromHash(id, await l.client.hgetall(l.key('invite', id)));
          if (inv) out.push(inv);
        }
        return out;
      } catch (err) {
        this.log.debug({ err }, '[invites] redis list failed');
      }
    }
    return this.#local
      .values()
      .filter((i) => i.toAccountId === accountId)
      .sort((a, b) => a.createdAt - b.createdAt);
  }

  /** Use an invite: returns it if it exists, is unexpired and addressed to `accountId`. */
  async consume(inviteId: string, accountId: string): Promise<Invite | null> {
    if (!/^[A-Za-z0-9_-]{8,64}$/.test(inviteId)) return null;
    const l = this.link;
    if (l?.available) {
      try {
        const r = (await CONSUME.run(l.client, [l.key('invite', inviteId), l.key('invites', accountId)], [accountId, inviteId])) as string[] | null;
        if (r) return fromHash(inviteId, pairsToHash(r));
      } catch (err) {
        this.log.debug({ err }, '[invites] redis consume failed');
      }
    }
    const local = this.#local.get(inviteId);
    if (!local || local.toAccountId !== accountId) return null;
    this.#local.delete(inviteId);
    return local;
  }
}
