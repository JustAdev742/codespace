import { randomBytes } from 'node:crypto';
import { Username } from '../../shared/net/protocol';
import type { ServerConfig } from '../config';
import { GameError, ErrorCode } from '../errors';
import type { Db, Tx } from '../db/db';
import {
  convertGuest, findAccountById, findAccountByUsername, insertAccount, isBanned, lockAccount, recordLogin, setPasswordHash, type Account,
} from '../db/repo/accounts';
import { audit } from '../db/repo/audit';
import {
  activeAuthSessions, createAuthSession, insertRefreshToken, lockRefreshToken, markRefreshTokenUsed, retireRefreshTokens, revokeAllAuthSessions,
  revokeAuthSession, touchAuthSession, type AuthSessionInfo,
} from '../db/repo/authSessions';
import type { Log } from '../log';
import type { RateLimiter } from '../redis/rateLimit';
import { burnVerification, hashPassword, needsRehash, passwordProblem, verifyPassword, type ScryptParams, DEFAULT_SCRYPT } from './password';
import { AccessTokens, hashRefreshToken, newRefreshToken, type AccessClaims } from './tokens';

/**
 * Authentication: registration, login, guest accounts, refresh-token rotation, logout and
 * access-token authentication.
 *
 * - A successful login creates a login session (auth_sessions row = refresh-token family)
 *   and returns a short-lived signed access token plus an opaque refresh token.
 * - Refreshing consumes the refresh token and returns a new pair in the same session.
 *   Presenting an already-used refresh token is treated as theft: the whole session is
 *   revoked (both the thief's and the owner's tokens stop working) and audited.
 * - Logout revokes the session; logoutAll revokes every session of the account. Because
 *   access tokens carry their session id, authenticate() rejects them as soon as the
 *   session is revoked or the account banned, without waiting for expiry.
 * - Rate limits (token buckets, shared through Redis): per client IP for every auth call,
 *   per (username, IP) and per username for password logins, and a stricter per-IP budget
 *   for guest creation. The tight login budget is keyed by username AND IP, so somebody
 *   hammering a player's name from elsewhere cannot lock that player out of their own
 *   login; the looser per-username budget (RL_AUTH_ACCOUNT_GLOBAL) still bounds guessing
 *   spread over many addresses.
 * - Unknown usernames cost the same scrypt time as wrong passwords, and both answer
 *   invalid_credentials, so responses do not reveal which usernames exist.
 */

export interface RequestContext {
  ip: string | null;
  userAgent: string | null;
}

export interface AuthResult {
  account: { id: string; username: string; guest: boolean };
  accessToken: string;
  accessExpiresAt: number;
  refreshToken: string;
  refreshExpiresAt: number;
}

/** Who an authenticated request comes from. */
export interface Principal {
  accountId: string;
  username: string;
  guest: boolean;
  authSessionId: string;
}

export interface AuthOptions {
  scrypt?: ScryptParams;
}

/** Usernames starting with this are reserved for guest accounts. */
export const GUEST_PREFIX = 'guest_';

export class AuthService {
  readonly tokens: AccessTokens;
  readonly #scrypt: ScryptParams;
  /** Counters since start (for /metrics). */
  readonly counts = { registrations: 0, guests: 0, logins: 0, loginFailures: 0, refreshes: 0, refreshReuse: 0, logouts: 0 };

  constructor(
    private readonly db: Db,
    private readonly cfg: ServerConfig,
    private readonly limiter: RateLimiter,
    private readonly log: Log,
    private readonly clock: () => number = Date.now,
    opts: AuthOptions = {},
  ) {
    this.tokens = new AccessTokens(cfg.auth.tokenSecret, cfg.auth.previousTokenSecret, cfg.auth.accessTtlS, clock);
    this.#scrypt = opts.scrypt ?? DEFAULT_SCRYPT;
  }

  async register(username: unknown, password: unknown, ctx: RequestContext): Promise<AuthResult> {
    await this.#limitIp(ctx);
    const name = this.#validUsername(username);
    const problem = passwordProblem(password as string, name);
    if (problem) throw new GameError(ErrorCode.BadRequest, problem);
    const hash = await hashPassword(password as string, this.#scrypt);
    const result = await this.db.tx(async (tx) => {
      const account = await insertAccount(tx, { username: name, passwordHash: hash, isGuest: false });
      await audit(tx, { action: 'auth.register', accountId: account.id, ip: ctx.ip });
      return this.#startSession(tx, account, ctx);
    });
    this.counts.registrations++;
    this.log.info({ accountId: result.account.id }, '[auth] registered');
    return result;
  }

  async login(username: unknown, password: unknown, ctx: RequestContext): Promise<AuthResult> {
    await this.#limitIp(ctx);
    if (typeof username !== 'string' || typeof password !== 'string' || username.length > 64 || password.length > 1024) {
      throw new GameError(ErrorCode.BadRequest, 'username and password required');
    }
    const name = username.normalize('NFKC').toLowerCase();
    await this.limiter.enforce('auth:userip', `${name}|${ctx.ip ?? 'unknown'}`, this.cfg.rateLimits.authAccount);
    await this.limiter.enforce('auth:user', name, this.cfg.rateLimits.authAccountGlobal);
    const account = Username.safeParse(username).success ? await findAccountByUsername(this.db, username) : null;
    let ok = false;
    if (account?.passwordHash) ok = await verifyPassword(password, account.passwordHash);
    else await burnVerification(password); // same cost as a real check: timing reveals nothing
    if (!account || !ok) {
      this.counts.loginFailures++;
      if (account) await audit(this.db, { action: 'auth.login_failed', accountId: account.id, ip: ctx.ip });
      throw new GameError(ErrorCode.InvalidCredentials, 'wrong username or password');
    }
    if (isBanned(account, this.clock())) {
      await audit(this.db, { action: 'auth.banned_attempt', accountId: account.id, ip: ctx.ip });
      throw new GameError(ErrorCode.Banned, 'account suspended', { until: account.bannedUntil?.getTime() ?? null, reason: account.banReason });
    }
    if (needsRehash(account.passwordHash!, this.#scrypt)) {
      await setPasswordHash(this.db, account.id, await hashPassword(password, this.#scrypt));
    }
    const result = await this.db.tx(async (tx) => {
      await recordLogin(tx, account.id);
      await audit(tx, { action: 'auth.login', accountId: account.id, ip: ctx.ip });
      return this.#startSession(tx, account, ctx);
    });
    this.counts.logins++;
    return result;
  }

  /** Create a guest account (no password; keep the refresh token to come back). */
  async guest(ctx: RequestContext): Promise<AuthResult> {
    if (!this.cfg.auth.guestAccounts) throw new GameError(ErrorCode.Forbidden, 'guest accounts are disabled');
    await this.#limitIp(ctx);
    await this.limiter.enforce('guest:ip', ctx.ip ?? 'unknown', this.cfg.rateLimits.guestIp);
    for (let attempt = 0; ; attempt++) {
      const username = `${GUEST_PREFIX}${randomBytes(7).toString('hex').slice(0, 10)}`;
      try {
        const result = await this.db.tx(async (tx) => {
          const account = await insertAccount(tx, { username, passwordHash: null, isGuest: true });
          await audit(tx, { action: 'auth.guest', accountId: account.id, ip: ctx.ip });
          return this.#startSession(tx, account, ctx);
        });
        this.counts.guests++;
        return result;
      } catch (err) {
        if (!(err instanceof GameError && err.code === ErrorCode.Conflict) || attempt >= 3) throw err;
      }
    }
  }

  /** Exchange a refresh token for a new access + refresh token pair (rotation). */
  async refresh(refreshToken: unknown, ctx: RequestContext): Promise<AuthResult> {
    await this.#limitIp(ctx);
    const hash = hashRefreshToken(refreshToken);
    if (!hash) throw new GameError(ErrorCode.Unauthorized, 'invalid refresh token');
    const now = this.clock();
    const outcome = await this.db.tx(async (tx) => {
      const row = await lockRefreshToken(tx, hash);
      if (!row) return { kind: 'invalid' as const };
      if (row.sessionRevokedAt) return { kind: 'revoked' as const };
      if (row.usedAt) {
        // A consumed token came back: someone kept a copy. Kill the whole login session.
        await revokeAuthSession(tx, row.sessionId, 'refresh_reuse');
        await audit(tx, { action: 'auth.refresh_reuse', accountId: row.accountId, ip: ctx.ip, details: { authSession: row.sessionId } });
        return { kind: 'reuse' as const };
      }
      if (row.expiresAt.getTime() <= now) return { kind: 'expired' as const };
      const account = await findAccountById(tx, row.accountId);
      if (!account) return { kind: 'invalid' as const };
      if (isBanned(account, now)) return { kind: 'banned' as const };
      await markRefreshTokenUsed(tx, row.id);
      await touchAuthSession(tx, row.sessionId, ctx.ip);
      return { kind: 'ok' as const, result: await this.#issue(tx, account, row.sessionId) };
    });
    switch (outcome.kind) {
      case 'ok':
        this.counts.refreshes++;
        return outcome.result;
      case 'reuse':
        this.counts.refreshReuse++;
        this.log.warn({ ip: ctx.ip }, '[auth] refresh token reuse: login session revoked');
        throw new GameError(ErrorCode.Unauthorized, 'refresh token already used; please log in again');
      case 'expired':
        throw new GameError(ErrorCode.Unauthorized, 'refresh token expired; please log in again');
      case 'banned':
        throw new GameError(ErrorCode.Banned, 'account suspended');
      case 'revoked':
      case 'invalid':
        throw new GameError(ErrorCode.Unauthorized, 'invalid refresh token');
    }
  }

  /** Revoke the login session a refresh token belongs to (logout on this device). */
  async logout(refreshToken: unknown, ctx: RequestContext): Promise<boolean> {
    await this.#limitIp(ctx);
    const hash = hashRefreshToken(refreshToken);
    if (!hash) throw new GameError(ErrorCode.Unauthorized, 'invalid refresh token');
    const revoked = await this.db.tx(async (tx) => {
      const row = await lockRefreshToken(tx, hash);
      if (!row) return false;
      const ok = await revokeAuthSession(tx, row.sessionId, 'logout');
      if (ok) await audit(tx, { action: 'auth.logout', accountId: row.accountId, ip: ctx.ip });
      return ok;
    });
    if (revoked) this.counts.logouts++;
    return revoked;
  }

  /** Revoke every login session of the account (logout everywhere). */
  async logoutAll(principal: Principal, ctx: RequestContext): Promise<number> {
    return this.db.tx(async (tx) => {
      const n = await revokeAllAuthSessions(tx, principal.accountId, 'logout_all');
      await audit(tx, { action: 'auth.logout_all', accountId: principal.accountId, ip: ctx.ip, details: { sessions: n } });
      return n;
    });
  }

  /** Give a guest account a username and password; returns fresh tokens for the new name. */
  async upgradeGuest(principal: Principal, username: unknown, password: unknown, ctx: RequestContext): Promise<AuthResult> {
    await this.#limitIp(ctx);
    if (!principal.guest) throw new GameError(ErrorCode.InvalidState, 'not a guest account');
    const name = this.#validUsername(username);
    const problem = passwordProblem(password as string, name);
    if (problem) throw new GameError(ErrorCode.BadRequest, problem);
    const hash = await hashPassword(password as string, this.#scrypt);
    return this.db.tx(async (tx) => {
      const locked = await lockAccount(tx, principal.accountId);
      if (!locked?.isGuest) throw new GameError(ErrorCode.InvalidState, 'not a guest account');
      const account = await convertGuest(tx, principal.accountId, name, hash);
      await audit(tx, { action: 'auth.upgrade', accountId: account.id, ip: ctx.ip, details: { username: name } });
      // rotate like a refresh: the guest's refresh token is spent, the new pair replaces it
      await retireRefreshTokens(tx, principal.authSessionId);
      return this.#issue(tx, account, principal.authSessionId);
    });
  }

  /**
   * Full check of an access token for a request or a game connection: signature, expiry,
   * login session not revoked, account not banned. One indexed lookup.
   */
  async authenticate(accessToken: unknown): Promise<Principal> {
    const claims = this.tokens.verify(accessToken);
    const { rows } = await this.db.query<{ revoked_at: Date | null; banned_until: Date | null; username: string; is_guest: boolean }>(
      `SELECT s.revoked_at, a.banned_until, a.username, a.is_guest
         FROM auth_sessions s JOIN accounts a ON a.id = s.account_id
        WHERE s.id = $1 AND s.account_id = $2`,
      [claims.sid, claims.sub],
    );
    const r = rows[0];
    if (!r || r.revoked_at) throw new GameError(ErrorCode.Unauthorized, 'session ended; please log in again');
    if (r.banned_until && r.banned_until.getTime() > this.clock()) throw new GameError(ErrorCode.Banned, 'account suspended');
    return { accountId: claims.sub, username: r.username, guest: r.is_guest, authSessionId: claims.sid };
  }

  /** Signature and expiry only (no database): for hot paths that re-check periodically. */
  verifyAccessToken(accessToken: unknown): AccessClaims {
    return this.tokens.verify(accessToken);
  }

  sessions(principal: Principal): Promise<AuthSessionInfo[]> {
    return activeAuthSessions(this.db, principal.accountId);
  }

  async #startSession(tx: Tx, account: Account, ctx: RequestContext): Promise<AuthResult> {
    const sessionId = await createAuthSession(tx, { accountId: account.id, userAgent: ctx.userAgent, ip: ctx.ip });
    return this.#issue(tx, account, sessionId);
  }

  async #issue(tx: Tx, account: Account, authSessionId: string): Promise<AuthResult> {
    const refresh = newRefreshToken();
    const refreshExpiresAt = this.clock() + this.cfg.auth.refreshTtlS * 1000;
    await insertRefreshToken(tx, { sessionId: authSessionId, tokenHash: refresh.hash, expiresAt: new Date(refreshExpiresAt) });
    const access = this.tokens.sign({ accountId: account.id, username: account.username, guest: account.isGuest, authSessionId });
    return {
      account: { id: account.id, username: account.username, guest: account.isGuest },
      accessToken: access.token,
      accessExpiresAt: access.expiresAtMs,
      refreshToken: refresh.token,
      refreshExpiresAt,
    };
  }

  #validUsername(username: unknown): string {
    const r = Username.safeParse(username);
    if (!r.success) throw new GameError(ErrorCode.BadRequest, 'username must be 3-20 letters, digits or _');
    if (r.data.toLowerCase().startsWith(GUEST_PREFIX)) throw new GameError(ErrorCode.BadRequest, `usernames starting with "${GUEST_PREFIX}" are reserved`);
    return r.data;
  }

  async #limitIp(ctx: RequestContext): Promise<void> {
    await this.limiter.enforce('auth:ip', ctx.ip ?? 'unknown', this.cfg.rateLimits.authIp);
  }
}
