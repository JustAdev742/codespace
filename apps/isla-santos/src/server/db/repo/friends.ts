import { GameError, ErrorCode } from '../../errors';
import type { Queryable, Tx } from '../db';

/**
 * Friends (account level, shared by both characters). One row per pair (unique on
 * LEAST/GREATEST), pending until the addressee accepts. A request towards someone who
 * already asked you accepts theirs instead of creating a second row.
 */

export const MAX_FRIENDS = 200;
export const MAX_PENDING_OUTGOING = 50;

export interface FriendEntry {
  accountId: string;
  username: string;
  /** When the friendship was accepted, or the request was made for pending entries. */
  since: Date;
}

export interface FriendList {
  friends: FriendEntry[];
  incoming: FriendEntry[];
  outgoing: FriendEntry[];
}

export async function listFriends(q: Queryable, accountId: string): Promise<FriendList> {
  const { rows } = await q.query<{ other_id: string; username: string; status: 'pending' | 'accepted'; outgoing: boolean; created_at: Date; responded_at: Date | null }>(
    `SELECT CASE WHEN f.requester_id = $1 THEN f.addressee_id ELSE f.requester_id END AS other_id,
            a.username, f.status, f.requester_id = $1 AS outgoing, f.created_at, f.responded_at
       FROM friendships f
       JOIN accounts a ON a.id = CASE WHEN f.requester_id = $1 THEN f.addressee_id ELSE f.requester_id END
      WHERE f.requester_id = $1 OR f.addressee_id = $1
      ORDER BY a.username`,
    [accountId],
  );
  const out: FriendList = { friends: [], incoming: [], outgoing: [] };
  for (const r of rows) {
    const e = { accountId: r.other_id, username: r.username, since: r.responded_at ?? r.created_at };
    if (r.status === 'accepted') out.friends.push(e);
    else if (r.outgoing) out.outgoing.push(e);
    else out.incoming.push(e);
  }
  return out;
}

/** Accepted friends' account ids (presence lookups, friends-only sessions). */
export async function friendIds(q: Queryable, accountId: string): Promise<string[]> {
  const { rows } = await q.query<{ id: string }>(
    `SELECT CASE WHEN requester_id = $1 THEN addressee_id ELSE requester_id END AS id
       FROM friendships WHERE (requester_id = $1 OR addressee_id = $1) AND status = 'accepted'`,
    [accountId],
  );
  return rows.map((r) => r.id);
}

export async function areFriends(q: Queryable, a: string, b: string): Promise<boolean> {
  const { rowCount } = await q.query(
    `SELECT 1 FROM friendships WHERE status = 'accepted'
        AND LEAST(requester_id, addressee_id) = LEAST($1::bigint, $2::bigint)
        AND GREATEST(requester_id, addressee_id) = GREATEST($1::bigint, $2::bigint)`,
    [a, b],
  );
  return (rowCount ?? 0) > 0;
}

/**
 * Send a friend request (or accept the reverse one). Lock both accounts in id order first so
 * two people adding each other at the same moment end up with one accepted friendship.
 */
export async function requestFriend(tx: Tx, fromId: string, toId: string): Promise<'requested' | 'accepted'> {
  if (fromId === toId) throw new GameError(ErrorCode.BadRequest, 'cannot befriend yourself');
  const locked = await tx.query('SELECT id FROM accounts WHERE id = ANY($1::bigint[]) ORDER BY id FOR UPDATE', [[fromId, toId]]);
  if (locked.rowCount !== 2) throw new GameError(ErrorCode.NotFound, 'account not found');
  const { rows } = await tx.query<{ requester_id: string; status: 'pending' | 'accepted' }>(
    `SELECT requester_id, status FROM friendships
      WHERE LEAST(requester_id, addressee_id) = LEAST($1::bigint, $2::bigint)
        AND GREATEST(requester_id, addressee_id) = GREATEST($1::bigint, $2::bigint)`,
    [fromId, toId],
  );
  const existing = rows[0];
  if (existing?.status === 'accepted') throw new GameError(ErrorCode.Conflict, 'already friends');
  if (existing && existing.requester_id === fromId) throw new GameError(ErrorCode.Conflict, 'request already sent');
  const counts = await tx.query<{ friends: string; outgoing: string }>(
    `SELECT count(*) FILTER (WHERE status = 'accepted') AS friends,
            count(*) FILTER (WHERE status = 'pending' AND requester_id = $1) AS outgoing
       FROM friendships WHERE requester_id = $1 OR addressee_id = $1`,
    [fromId],
  );
  if (Number(counts.rows[0]!.friends) >= MAX_FRIENDS) throw new GameError(ErrorCode.LimitReached, 'friend list is full');
  if (existing) {
    // they asked first: accept their request
    await tx.query("UPDATE friendships SET status = 'accepted', responded_at = now() WHERE requester_id = $1 AND addressee_id = $2", [toId, fromId]);
    return 'accepted';
  }
  if (Number(counts.rows[0]!.outgoing) >= MAX_PENDING_OUTGOING) throw new GameError(ErrorCode.LimitReached, 'too many pending requests');
  await tx.query("INSERT INTO friendships (requester_id, addressee_id, status) VALUES ($1, $2, 'pending')", [fromId, toId]);
  return 'requested';
}

/**
 * Accept or decline a pending request from `requesterId`. Locks both accounts in id order
 * (the order requestFriend uses, so the two cannot deadlock) and enforces MAX_FRIENDS.
 */
export async function respondFriend(tx: Tx, accountId: string, requesterId: string, accept: boolean): Promise<void> {
  await tx.query('SELECT id FROM accounts WHERE id = ANY($1::bigint[]) ORDER BY id FOR UPDATE', [[accountId, requesterId]]);
  if (accept) {
    const { rows } = await tx.query<{ n: string }>(
      "SELECT count(*) AS n FROM friendships WHERE status = 'accepted' AND (requester_id = $1 OR addressee_id = $1)",
      [accountId],
    );
    if (Number(rows[0]!.n) >= MAX_FRIENDS) throw new GameError(ErrorCode.LimitReached, 'friend list is full');
  }
  const r = accept
    ? await tx.query("UPDATE friendships SET status = 'accepted', responded_at = now() WHERE requester_id = $1 AND addressee_id = $2 AND status = 'pending'", [requesterId, accountId])
    : await tx.query("DELETE FROM friendships WHERE requester_id = $1 AND addressee_id = $2 AND status = 'pending'", [requesterId, accountId]);
  if (r.rowCount === 0) throw new GameError(ErrorCode.NotFound, 'no pending request from that player');
}

/** Remove a friendship or cancel/decline a request in either direction. */
export async function removeFriend(q: Queryable, a: string, b: string): Promise<boolean> {
  const r = await q.query(
    `DELETE FROM friendships
      WHERE LEAST(requester_id, addressee_id) = LEAST($1::bigint, $2::bigint)
        AND GREATEST(requester_id, addressee_id) = GREATEST($1::bigint, $2::bigint)`,
    [a, b],
  );
  return (r.rowCount ?? 0) > 0;
}
