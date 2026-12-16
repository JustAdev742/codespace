import { createHash, randomBytes } from 'node:crypto';
import type { Log } from '../log';
import { LocalTtlMap } from './localTtl';
import type { RedisLink } from './redis';

/**
 * Short-lived reconnect tokens. The server hands one to a client in Welcome (mint()); when
 * that connection drops while the player is in a session, the server stores where the
 * player is held under the token (put()). The client presents the token in its next Hello
 * (with a valid access token for the same account) within RECONNECT_GRACE_S: the server it
 * reaches finds the grant and either resumes the player (it holds it) or redirects the client
 * to the server that does. A server that holds a player also resumes it by account alone,
 * so the token matters when a load balancer sends the reconnect to another process.
 *
 *   reconnect:<sha256(token)>  ->  JSON ReconnectGrant   (EX = grace period)
 *
 * Only the digest is used as the key, so someone able to read Redis cannot replay tokens.
 * consume() is GETDEL: a token works once. Tokens are 192-bit random base64url strings.
 */

export interface ReconnectGrant {
  accountId: string;
  characterId: string | null;
  sessionId: string;
  serverId: string;
  /** Session-local entity id the player had. */
  entityId: number;
}

function digest(token: string): string {
  return createHash('sha256').update(token).digest('hex');
}

export class ReconnectTokens {
  readonly #local: LocalTtlMap<ReconnectGrant>;

  constructor(
    private readonly link: RedisLink | null,
    private readonly log: Log,
    readonly ttlS = 60,
  ) {
    this.#local = new LocalTtlMap<ReconnectGrant>(100_000);
  }

  /** A fresh token with nothing stored yet (handed out in Welcome). */
  mint(): string {
    return randomBytes(24).toString('base64url');
  }

  /** Mint a token and store its grant at once. */
  async issue(grant: ReconnectGrant): Promise<string> {
    const token = this.mint();
    await this.put(token, grant);
    return token;
  }

  /** Store (or replace) the grant behind a minted token for the grace period. */
  async put(token: string, grant: ReconnectGrant): Promise<void> {
    const key = digest(token);
    if (this.link?.available) {
      try {
        // Redis is the single source of truth while it is up: no local copy, so a token
        // used on another server cannot be used again here.
        await this.link.client.set(this.link.key('reconnect', key), JSON.stringify(grant), 'EX', this.ttlS);
        return;
      } catch (err) {
        this.log.debug({ err }, '[reconnect] redis put failed, token is local to this process');
      }
    }
    this.#local.set(key, grant, this.ttlS * 1000);
  }

  /** The grant if the token is valid, unexpired, unused and belongs to `accountId`. */
  async consume(token: string, accountId: string): Promise<ReconnectGrant | null> {
    if (typeof token !== 'string' || !/^[A-Za-z0-9_-]{16,128}$/.test(token)) return null;
    const key = digest(token);
    let grant: ReconnectGrant | null = null;
    if (this.link?.available) {
      try {
        const raw = await this.link.client.getdel(this.link.key('reconnect', key));
        if (raw) grant = JSON.parse(raw) as ReconnectGrant;
      } catch (err) {
        this.log.debug({ err }, '[reconnect] redis consume failed');
      }
    }
    // tokens issued here during a Redis outage live only in this process
    grant ??= this.#local.take(key) ?? null;
    return grant && grant.accountId === accountId ? grant : null;
  }

  async revoke(token: string): Promise<void> {
    const key = digest(token);
    this.#local.delete(key);
    if (!this.link?.available) return;
    try {
      await this.link.client.del(this.link.key('reconnect', key));
    } catch {
      // expires on its own
    }
  }
}
