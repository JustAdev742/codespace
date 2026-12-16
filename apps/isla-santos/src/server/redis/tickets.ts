import { createHash, randomBytes } from 'node:crypto';
import type { Log } from '../log';
import { LocalTtlMap } from './localTtl';
import type { RedisLink } from './redis';

/**
 * One-time admission tickets for joining a session hosted by another server process.
 *
 * When server A decides that a player may join a session hosted on server B (matchmaking,
 * an invite, a join code, a friend's session), it reserves a seat in the registry, stores a
 * ticket and answers Redirect { url of B, sessionId, ticket }. The client connects to B and
 * sends Join { mode: 'session', sessionId, ticket }; B consumes the ticket (GETDEL: once
 * only, same account, same session, within TTL) and admits the player into the reserved
 * seat without repeating the permission check.
 *
 *   admit:<sha256(ticket)>  ->  JSON AdmissionGrant   (EX ttlS)
 *
 * Without Redis, tickets are process-local (a redirect to another process then fails and the
 * client falls back to matchmaking there).
 */

export interface AdmissionGrant {
  accountId: string;
  sessionId: string;
  /** Registry seat reservation to release once the player is in. */
  reservationId: string | null;
}

function digest(ticket: string): string {
  return createHash('sha256').update(ticket).digest('hex');
}

export class AdmissionTickets {
  readonly #local: LocalTtlMap<AdmissionGrant>;

  constructor(
    private readonly link: RedisLink | null,
    private readonly log: Log,
    readonly ttlS = 30,
  ) {
    this.#local = new LocalTtlMap<AdmissionGrant>(50_000);
  }

  async issue(grant: AdmissionGrant): Promise<string> {
    const ticket = randomBytes(24).toString('base64url');
    const key = digest(ticket);
    if (this.link?.available) {
      try {
        await this.link.client.set(this.link.key('admit', key), JSON.stringify(grant), 'EX', this.ttlS);
        return ticket;
      } catch (err) {
        this.log.debug({ err }, '[tickets] redis issue failed, ticket is local to this process');
      }
    }
    this.#local.set(key, grant, this.ttlS * 1000);
    return ticket;
  }

  /** The grant if the ticket is valid and was issued for this account and session. Single use. */
  async consume(ticket: string, accountId: string, sessionId: string): Promise<AdmissionGrant | null> {
    if (typeof ticket !== 'string' || !/^[A-Za-z0-9_-]{16,64}$/.test(ticket)) return null;
    const key = digest(ticket);
    let grant: AdmissionGrant | null = null;
    if (this.link?.available) {
      try {
        const raw = await this.link.client.getdel(this.link.key('admit', key));
        if (raw) grant = JSON.parse(raw) as AdmissionGrant;
      } catch (err) {
        this.log.debug({ err }, '[tickets] redis consume failed');
      }
    }
    grant ??= this.#local.take(key) ?? null;
    return grant && grant.accountId === accountId && grant.sessionId === sessionId ? grant : null;
  }
}
