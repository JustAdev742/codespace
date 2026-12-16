import type { Log } from '../log';
import { LocalTtlMap } from './localTtl';
import { LuaScript, type RedisLink } from './redis';

/**
 * Presence: which server process and game session each online account is in.
 *
 *   <prefix>presence:<accountId>  ->  JSON Presence, expires after `ttlS`
 *
 * The hosting server refreshes the entry on a heartbeat (every ttl/3) while the player is
 * connected, so presence disappears by itself if that process dies. Friends lists read it
 * with one MGET; "join friend" uses it to find the friend's session. clear() only deletes
 * the entry if it still names the caller's server (a player who already moved to another
 * server keeps their new presence).
 */

export interface Presence {
  accountId: string;
  serverId: string;
  sessionId: string | null;
  characterId: string | null;
  /** ms since epoch when the player came online on this server. */
  since: number;
}

const CLEAR_IF_OWNER = new LuaScript(`
local raw = redis.call('GET', KEYS[1])
if not raw then return 0 end
local ok, p = pcall(cjson.decode, raw)
if ok and p.serverId == ARGV[1] then
  redis.call('DEL', KEYS[1])
  return 1
end
return 0
`);

export class PresenceStore {
  readonly #local: LocalTtlMap<Presence>;

  constructor(
    private readonly link: RedisLink | null,
    private readonly log: Log,
    readonly ttlS = 60,
  ) {
    this.#local = new LocalTtlMap<Presence>(200_000);
  }

  async set(p: Presence): Promise<void> {
    this.#local.set(p.accountId, p, this.ttlS * 1000);
    if (!this.link?.available) return;
    try {
      await this.link.client.set(this.link.key('presence', p.accountId), JSON.stringify(p), 'EX', this.ttlS);
    } catch (err) {
      this.log.debug({ err }, '[presence] redis set failed');
    }
  }

  async get(accountId: string): Promise<Presence | null> {
    return (await this.getMany([accountId])).get(accountId) ?? null;
  }

  /** Presence of each listed account that is online (missing = offline). */
  async getMany(accountIds: readonly string[]): Promise<Map<string, Presence>> {
    const out = new Map<string, Presence>();
    if (accountIds.length === 0) return out;
    if (this.link?.available) {
      try {
        const raws = await this.link.client.mget(...accountIds.map((id) => this.link!.key('presence', id)));
        raws.forEach((raw, k) => {
          if (raw) out.set(accountIds[k]!, JSON.parse(raw) as Presence);
        });
        return out;
      } catch (err) {
        this.log.debug({ err }, '[presence] redis mget failed, local view only');
      }
    }
    for (const id of accountIds) {
      const p = this.#local.get(id);
      if (p) out.set(id, p);
    }
    return out;
  }

  /** Remove the account's presence if this server still owns it. */
  async clear(accountId: string, serverId: string): Promise<boolean> {
    const local = this.#local.get(accountId);
    if (local?.serverId === serverId) this.#local.delete(accountId);
    if (!this.link?.available) return local?.serverId === serverId;
    try {
      return (await CLEAR_IF_OWNER.run(this.link.client, [this.link.key('presence', accountId)], [serverId])) === 1;
    } catch (err) {
      this.log.debug({ err }, '[presence] redis clear failed');
      return false;
    }
  }
}
