import type { Queryable, Tx } from '../db';

/**
 * Login sessions (refresh-token families) and their rotating refresh tokens.
 *
 * Only SHA-256 digests of refresh tokens are stored. A refresh locks the presented token's
 * row together with its session (FOR UPDATE), so two concurrent refreshes with the same
 * token are serialised: the first rotates, the second sees `used_at` and is treated as
 * token reuse.
 */

export type RevokeReason = 'logout' | 'logout_all' | 'refresh_reuse' | 'banned' | 'password_changed' | 'admin';

export async function createAuthSession(tx: Tx, s: { accountId: string; userAgent: string | null; ip: string | null }): Promise<string> {
  const { rows } = await tx.query<{ id: string }>(
    'INSERT INTO auth_sessions (account_id, user_agent, ip) VALUES ($1, $2, $3) RETURNING id',
    [s.accountId, s.userAgent?.slice(0, 256) ?? null, s.ip],
  );
  return rows[0]!.id;
}

export async function insertRefreshToken(tx: Tx, t: { sessionId: string; tokenHash: Buffer; expiresAt: Date }): Promise<void> {
  await tx.query('INSERT INTO refresh_tokens (session_id, token_hash, expires_at) VALUES ($1, $2, $3)', [t.sessionId, t.tokenHash, t.expiresAt]);
}

export interface LockedRefreshToken {
  id: string;
  sessionId: string;
  accountId: string;
  expiresAt: Date;
  usedAt: Date | null;
  sessionRevokedAt: Date | null;
}

export async function lockRefreshToken(tx: Tx, tokenHash: Buffer): Promise<LockedRefreshToken | null> {
  const { rows } = await tx.query<{ id: string; session_id: string; account_id: string; expires_at: Date; used_at: Date | null; revoked_at: Date | null }>(
    `SELECT t.id, t.session_id, s.account_id, t.expires_at, t.used_at, s.revoked_at
       FROM refresh_tokens t JOIN auth_sessions s ON s.id = t.session_id
      WHERE t.token_hash = $1
        FOR UPDATE OF t, s`,
    [tokenHash],
  );
  const r = rows[0];
  return r ? { id: r.id, sessionId: r.session_id, accountId: r.account_id, expiresAt: r.expires_at, usedAt: r.used_at, sessionRevokedAt: r.revoked_at } : null;
}

export async function markRefreshTokenUsed(tx: Tx, id: string): Promise<void> {
  await tx.query('UPDATE refresh_tokens SET used_at = now() WHERE id = $1', [id]);
}

/**
 * Mark every live refresh token of a login session as used (the session's credentials were
 * re-issued another way, e.g. a guest upgrade): presenting one of them later counts as reuse.
 */
export async function retireRefreshTokens(tx: Tx, sessionId: string): Promise<number> {
  const r = await tx.query('UPDATE refresh_tokens SET used_at = now() WHERE session_id = $1 AND used_at IS NULL', [sessionId]);
  return r.rowCount ?? 0;
}

export async function touchAuthSession(q: Queryable, sessionId: string, ip: string | null): Promise<void> {
  await q.query('UPDATE auth_sessions SET last_used_at = now(), ip = coalesce($2, ip) WHERE id = $1', [sessionId, ip]);
}

/** Revoke one login session. Returns false if it did not exist or was already revoked. */
export async function revokeAuthSession(q: Queryable, sessionId: string, reason: RevokeReason): Promise<boolean> {
  const r = await q.query('UPDATE auth_sessions SET revoked_at = now(), revoke_reason = $2 WHERE id = $1 AND revoked_at IS NULL', [sessionId, reason]);
  return (r.rowCount ?? 0) > 0;
}

/** Revoke every active login session of an account. Returns how many were revoked. */
export async function revokeAllAuthSessions(q: Queryable, accountId: string, reason: RevokeReason): Promise<number> {
  const r = await q.query('UPDATE auth_sessions SET revoked_at = now(), revoke_reason = $2 WHERE account_id = $1 AND revoked_at IS NULL', [accountId, reason]);
  return r.rowCount ?? 0;
}

export interface AuthSessionState {
  accountId: string;
  revokedAt: Date | null;
}

export async function authSessionState(q: Queryable, sessionId: string): Promise<AuthSessionState | null> {
  const { rows } = await q.query<{ account_id: string; revoked_at: Date | null }>('SELECT account_id, revoked_at FROM auth_sessions WHERE id = $1', [sessionId]);
  return rows[0] ? { accountId: rows[0].account_id, revokedAt: rows[0].revoked_at } : null;
}

export interface AuthSessionInfo {
  id: string;
  createdAt: Date;
  lastUsedAt: Date;
  userAgent: string | null;
  ip: string | null;
}

export async function activeAuthSessions(q: Queryable, accountId: string): Promise<AuthSessionInfo[]> {
  const { rows } = await q.query<{ id: string; created_at: Date; last_used_at: Date; user_agent: string | null; ip: string | null }>(
    'SELECT id, created_at, last_used_at, user_agent, host(ip) AS ip FROM auth_sessions WHERE account_id = $1 AND revoked_at IS NULL ORDER BY last_used_at DESC',
    [accountId],
  );
  return rows.map((r) => ({ id: r.id, createdAt: r.created_at, lastUsedAt: r.last_used_at, userAgent: r.user_agent, ip: r.ip }));
}

/** Housekeeping: delete refresh tokens that expired before `before`. Returns the count. */
export async function purgeExpiredRefreshTokens(q: Queryable, before: Date): Promise<number> {
  const r = await q.query('DELETE FROM refresh_tokens WHERE expires_at < $1', [before]);
  return r.rowCount ?? 0;
}
