import { DbId, Username } from '../../shared/net/protocol';
import type { Db } from '../db/db';
import { findAccountByUsername } from '../db/repo/accounts';
import { audit } from '../db/repo/audit';
import { listFriends, removeFriend, requestFriend, respondFriend, type FriendEntry } from '../db/repo/friends';
import { ErrorCode, GameError } from '../errors';
import type { Log } from '../log';
import type { PresenceStore } from '../redis/presence';

/**
 * Friends at account level: requests by username, accept/decline, removal, and the list with
 * online status from the presence store. Friendships gate friends-only sessions and invites
 * (real-time layer). Every change is audited.
 */

export interface FriendView extends FriendEntry {
  /** Connected to a game server right now (presence), false when unknown. */
  online: boolean;
  /** In a game session (joinable with "join friend" if its type allows), not just the lobby. */
  inSession: boolean;
}

export interface FriendListView {
  friends: FriendView[];
  incoming: FriendEntry[];
  outgoing: FriendEntry[];
}

export class FriendService {
  constructor(
    private readonly db: Db,
    private readonly presence: PresenceStore | null,
    private readonly log: Log,
  ) {}

  async list(accountId: string): Promise<FriendListView> {
    const l = await listFriends(this.db, accountId);
    const present = this.presence && l.friends.length ? await this.presence.getMany(l.friends.map((f) => f.accountId)) : new Map();
    return {
      ...l,
      friends: l.friends.map((f) => ({ ...f, online: present.has(f.accountId), inSession: !!present.get(f.accountId)?.sessionId })),
    };
  }

  /** Send a request to `username`; if they had already asked us, this accepts theirs. */
  async request(accountId: string, username: unknown, ip: string | null = null): Promise<{ status: 'requested' | 'accepted'; accountId: string }> {
    if (!Username.safeParse(username).success) throw new GameError(ErrorCode.BadRequest, 'username required');
    const other = await findAccountByUsername(this.db, username as string);
    if (!other) throw new GameError(ErrorCode.NotFound, 'no player with that name');
    const status = await this.db.tx(async (tx) => {
      const s = await requestFriend(tx, accountId, other.id);
      await audit(tx, { action: s === 'accepted' ? 'friend.accept' : 'friend.request', accountId, ip, details: { other: other.id } });
      return s;
    });
    return { status, accountId: other.id };
  }

  /** Accept or decline the pending request `requesterId` sent us. */
  async respond(accountId: string, requesterId: unknown, accept: unknown, ip: string | null = null): Promise<void> {
    const rid = DbId.safeParse(requesterId);
    if (!rid.success || typeof accept !== 'boolean') throw new GameError(ErrorCode.BadRequest, 'accountId and accept (boolean) required');
    await this.db.tx(async (tx) => {
      await respondFriend(tx, accountId, rid.data, accept);
      if (accept) await audit(tx, { action: 'friend.accept', accountId, ip, details: { other: rid.data } });
    });
  }

  /** Remove a friend, cancel our request or decline theirs. */
  async remove(accountId: string, otherId: unknown, ip: string | null = null): Promise<boolean> {
    const oid = DbId.safeParse(otherId);
    if (!oid.success) throw new GameError(ErrorCode.BadRequest, 'accountId required');
    return this.db.tx(async (tx) => {
      const removed = await removeFriend(tx, accountId, oid.data);
      if (removed) await audit(tx, { action: 'friend.remove', accountId, ip, details: { other: oid.data } });
      this.log.debug({ accountId, other: oid.data, removed }, '[friends] remove');
      return removed;
    });
  }
}
