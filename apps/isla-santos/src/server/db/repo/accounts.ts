import { GameError, ErrorCode } from '../../errors';
import { pgCode, pgConstraint, PgCode, type Queryable, type Tx } from '../db';

/**
 * Accounts repository. Usernames are unique case-insensitively (unique index on
 * lower(username)); lookups go through lower() so they use that index. Password hashes never
 * leave this module except to the password verifier (AccountCredentials).
 */

export interface Account {
  id: string;
  username: string;
  isGuest: boolean;
  createdAt: Date;
  lastLoginAt: Date | null;
  bannedUntil: Date | null;
  banReason: string | null;
}

export interface AccountCredentials extends Account {
  passwordHash: string | null;
}

interface Row {
  id: string;
  username: string;
  is_guest: boolean;
  created_at: Date;
  last_login_at: Date | null;
  banned_until: Date | null;
  ban_reason: string | null;
  password_hash: string | null;
}

const COLS = 'id, username, is_guest, created_at, last_login_at, banned_until, ban_reason, password_hash';

function toAccount(r: Row): AccountCredentials {
  return {
    id: r.id,
    username: r.username,
    isGuest: r.is_guest,
    createdAt: r.created_at,
    lastLoginAt: r.last_login_at,
    bannedUntil: r.banned_until,
    banReason: r.ban_reason,
    passwordHash: r.password_hash,
  };
}

/** Strip the password hash before handing an account to anything else. */
export function publicAccount(a: AccountCredentials): Account {
  const { passwordHash: _omit, ...rest } = a;
  void _omit;
  return rest;
}

function isUsernameTaken(err: unknown): boolean {
  return pgCode(err) === PgCode.UniqueViolation && pgConstraint(err) === 'accounts_username_lower_key';
}

export async function insertAccount(q: Queryable, a: { username: string; passwordHash: string | null; isGuest: boolean }): Promise<Account> {
  try {
    const { rows } = await q.query<Row>(
      `INSERT INTO accounts (username, password_hash, is_guest) VALUES ($1, $2, $3) RETURNING ${COLS}`,
      [a.username, a.passwordHash, a.isGuest],
    );
    return publicAccount(toAccount(rows[0]!));
  } catch (err) {
    if (isUsernameTaken(err)) throw new GameError(ErrorCode.Conflict, 'username already taken');
    throw err;
  }
}

export async function findAccountByUsername(q: Queryable, username: string): Promise<AccountCredentials | null> {
  const { rows } = await q.query<Row>(`SELECT ${COLS} FROM accounts WHERE lower(username) = lower($1)`, [username]);
  return rows[0] ? toAccount(rows[0]) : null;
}

export async function findAccountById(q: Queryable, id: string): Promise<Account | null> {
  const { rows } = await q.query<Row>(`SELECT ${COLS} FROM accounts WHERE id = $1`, [id]);
  return rows[0] ? publicAccount(toAccount(rows[0])) : null;
}

/** Lock the account row (serialises character creation, upgrades, bans for one account). */
export async function lockAccount(tx: Tx, id: string): Promise<AccountCredentials | null> {
  const { rows } = await tx.query<Row>(`SELECT ${COLS} FROM accounts WHERE id = $1 FOR UPDATE`, [id]);
  return rows[0] ? toAccount(rows[0]) : null;
}

export async function recordLogin(q: Queryable, id: string): Promise<void> {
  await q.query('UPDATE accounts SET last_login_at = now() WHERE id = $1', [id]);
}

export async function setPasswordHash(q: Queryable, id: string, passwordHash: string): Promise<void> {
  await q.query('UPDATE accounts SET password_hash = $2, updated_at = now() WHERE id = $1', [id, passwordHash]);
}

/** Turn a guest into a regular account (new name and password). */
export async function convertGuest(tx: Tx, id: string, username: string, passwordHash: string): Promise<Account> {
  try {
    const { rows } = await tx.query<Row>(
      `UPDATE accounts SET username = $2, password_hash = $3, is_guest = false, updated_at = now()
        WHERE id = $1 AND is_guest RETURNING ${COLS}`,
      [id, username, passwordHash],
    );
    if (!rows[0]) throw new GameError(ErrorCode.InvalidState, 'not a guest account');
    return publicAccount(toAccount(rows[0]));
  } catch (err) {
    if (isUsernameTaken(err)) throw new GameError(ErrorCode.Conflict, 'username already taken');
    throw err;
  }
}

export async function setBan(q: Queryable, id: string, until: Date | null, reason: string | null): Promise<void> {
  await q.query('UPDATE accounts SET banned_until = $2, ban_reason = $3, updated_at = now() WHERE id = $1', [id, until, reason]);
}

export function isBanned(a: Pick<Account, 'bannedUntil'>, nowMs: number): boolean {
  return a.bannedUntil !== null && a.bannedUntil.getTime() > nowMs;
}

export async function usernamesByIds(q: Queryable, ids: readonly string[]): Promise<Map<string, string>> {
  if (ids.length === 0) return new Map();
  const { rows } = await q.query<{ id: string; username: string }>('SELECT id, username FROM accounts WHERE id = ANY($1::bigint[])', [ids]);
  return new Map(rows.map((r) => [r.id, r.username]));
}
