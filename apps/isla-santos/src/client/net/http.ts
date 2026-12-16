import type { CharacterAppearance } from '../core/contracts';
import type { CharacterInfo, SessionType } from '../../shared/net/protocol';
import { ServiceError } from '../../shared/services/api';

/**
 * HTTP side of the online client: authentication (register, login, guest, refresh, logout),
 * characters, ledger statement, friends and the session browser. JSON in and out; error
 * bodies `{ error: { code, message } }` become ServiceError with the server's code.
 *
 * Tokens: a short-lived access token (JWT, ~15 min) and a rotating refresh token. They are
 * kept in localStorage (TokenStore) so a reload or a reconnect does not ask for the password
 * again; a refresh token is single-use (the server revokes the whole family on reuse), so
 * concurrent refreshes are coalesced into one request.
 */

export interface AccountInfo {
  id: string;
  username: string;
  guest: boolean;
}

export interface AuthTokens {
  account: AccountInfo;
  accessToken: string;
  accessExpiresAt: number;
  refreshToken: string;
  refreshExpiresAt: number;
}

export interface FriendEntry {
  accountId: string;
  username: string;
  since?: string | number | null;
  /** Connected to a game server (friends list only). */
  online?: boolean;
  /** In a game session, not just the online lobby (friends list only). */
  inSession?: boolean;
}

export interface FriendsList {
  friends: FriendEntry[];
  incoming: FriendEntry[];
  outgoing: FriendEntry[];
}

export interface PublicSession {
  sessionId: string;
  type: SessionType;
  players: number;
  capacity: number;
  serverId: string;
  full: boolean;
}

/** One ledger entry as GET /characters/:id/statement returns it (newest first). */
export interface StatementLine {
  transactionId: string;
  /** ISO time (JSON-serialised Date). */
  at: string;
  reason: string;
  wallet: 'cash' | 'bank';
  amount: number;
  balanceAfter: number;
}

const STORAGE_KEY = 'isla.auth.v1';
/** Refresh the access token when it has less than this left (ms). */
const REFRESH_MARGIN_MS = 60_000;

/** Persistent token storage (localStorage when available, memory otherwise). */
export class TokenStore {
  #mem: AuthTokens | null = null;

  constructor(private readonly key = STORAGE_KEY) {}

  load(): AuthTokens | null {
    if (this.#mem) return this.#mem;
    try {
      const raw = globalThis.localStorage?.getItem(this.key);
      if (!raw) return null;
      const t = JSON.parse(raw) as AuthTokens;
      if (typeof t?.accessToken !== 'string' || typeof t.refreshToken !== 'string' || !t.account?.id) return null;
      this.#mem = normalise(t);
      return this.#mem;
    } catch {
      return null;
    }
  }

  save(t: AuthTokens): void {
    this.#mem = normalise(t);
    try {
      globalThis.localStorage?.setItem(this.key, JSON.stringify(this.#mem));
    } catch {
      // private mode / quota: keep the in-memory copy
    }
  }

  clear(): void {
    this.#mem = null;
    try {
      globalThis.localStorage?.removeItem(this.key);
    } catch {
      // ignore
    }
  }
}

/** Expiry fields may arrive as ms numbers or ISO strings. */
function normalise(t: AuthTokens): AuthTokens {
  const ms = (v: unknown) => (typeof v === 'number' ? v : typeof v === 'string' ? Date.parse(v) : 0);
  return { ...t, accessExpiresAt: ms(t.accessExpiresAt), refreshExpiresAt: ms(t.refreshExpiresAt) };
}

export class HttpApi {
  #refreshing: Promise<AuthTokens> | null = null;

  constructor(
    readonly base: string,
    readonly tokens: TokenStore,
    private readonly fetchImpl: typeof fetch = (...a) => fetch(...a),
  ) {}

  get account(): AccountInfo | null {
    return this.tokens.load()?.account ?? null;
  }

  // --- auth ------------------------------------------------------------------------------------

  async register(username: string, password: string): Promise<AuthTokens> {
    return this.#store(await this.#request<AuthTokens>('POST', '/auth/register', { username, password }));
  }

  async login(username: string, password: string): Promise<AuthTokens> {
    return this.#store(await this.#request<AuthTokens>('POST', '/auth/login', { username, password }));
  }

  async guest(): Promise<AuthTokens> {
    return this.#store(await this.#request<AuthTokens>('POST', '/auth/guest', {}));
  }

  /** Turn the signed-in guest account into a named one (keeps its characters). */
  async upgrade(username: string, password: string): Promise<AuthTokens> {
    return this.#store(await this.#authed<AuthTokens>('POST', '/auth/upgrade', { username, password }));
  }

  async logout(): Promise<void> {
    const t = this.tokens.load();
    this.tokens.clear();
    if (t) await this.#request('POST', '/auth/logout', { refreshToken: t.refreshToken }).catch(() => undefined);
  }

  /** A valid access token, refreshed first when it is about to expire. Throws unauthorized. */
  async accessToken(): Promise<string> {
    const t = this.tokens.load();
    if (!t) throw new ServiceError('unauthorized', 'not signed in');
    if (t.accessExpiresAt - Date.now() > REFRESH_MARGIN_MS) return t.accessToken;
    return (await this.refresh()).accessToken;
  }

  /** Exchange the refresh token (single use) for new tokens; coalesces concurrent calls. */
  refresh(): Promise<AuthTokens> {
    if (this.#refreshing) return this.#refreshing;
    const t = this.tokens.load();
    if (!t) return Promise.reject(new ServiceError('unauthorized', 'not signed in'));
    this.#refreshing = this.#request<AuthTokens>('POST', '/auth/refresh', { refreshToken: t.refreshToken })
      .then((n) => this.#store(n))
      .catch((e: unknown) => {
        if (e instanceof ServiceError && (e.code === 'unauthorized' || e.code === 'token_expired')) this.tokens.clear();
        throw e;
      })
      .finally(() => {
        this.#refreshing = null;
      });
    return this.#refreshing;
  }

  // --- characters ------------------------------------------------------------------------------

  async characters(): Promise<CharacterInfo[]> {
    return (await this.#authed<{ characters: CharacterInfo[] }>('GET', '/characters')).characters;
  }

  async createCharacter(name: string, appearance: CharacterAppearance): Promise<CharacterInfo> {
    return (await this.#authed<{ character: CharacterInfo }>('POST', '/characters', { name, appearance })).character;
  }

  async setAppearance(characterId: string, appearance: CharacterAppearance): Promise<CharacterInfo> {
    return (await this.#authed<{ character: CharacterInfo }>('POST', `/characters/${encodeURIComponent(characterId)}/appearance`, { appearance })).character;
  }

  async statement(characterId: string, limit = 50): Promise<StatementLine[]> {
    return (await this.#authed<{ lines: StatementLine[] }>('GET', `/characters/${encodeURIComponent(characterId)}/statement?limit=${limit}`)).lines;
  }

  // --- social ----------------------------------------------------------------------------------

  friends(): Promise<FriendsList> {
    return this.#authed<FriendsList>('GET', '/friends');
  }

  friendRequest(username: string): Promise<{ status: 'requested' | 'accepted'; accountId: string }> {
    return this.#authed('POST', '/friends/request', { username });
  }

  friendRespond(accountId: string, accept: boolean): Promise<{ ok: boolean }> {
    return this.#authed('POST', '/friends/respond', { accountId, accept });
  }

  friendRemove(accountId: string): Promise<{ removed: boolean }> {
    return this.#authed('POST', '/friends/remove', { accountId });
  }

  async sessions(): Promise<PublicSession[]> {
    return (await this.#authed<{ sessions: PublicSession[] }>('GET', '/sessions')).sessions;
  }

  // --- plumbing --------------------------------------------------------------------------------

  #store(t: AuthTokens): AuthTokens {
    this.tokens.save(t);
    return this.tokens.load()!;
  }

  /** Authenticated request; one transparent refresh-and-retry on an expired token. */
  async #authed<T>(method: string, path: string, body?: unknown): Promise<T> {
    const token = await this.accessToken();
    try {
      return await this.#request<T>(method, path, body, token);
    } catch (e) {
      if (e instanceof ServiceError && (e.code === 'token_expired' || e.code === 'unauthorized') && this.tokens.load()) {
        const fresh = await this.refresh();
        return this.#request<T>(method, path, body, fresh.accessToken);
      }
      throw e;
    }
  }

  async #request<T>(method: string, path: string, body?: unknown, token?: string): Promise<T> {
    const headers: Record<string, string> = {};
    if (body !== undefined) headers['content-type'] = 'application/json';
    if (token) headers.authorization = `Bearer ${token}`;
    let res: Response;
    try {
      res = await this.fetchImpl(this.base + path, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
    } catch (e) {
      throw new ServiceError('unavailable', `cannot reach the game server (${e instanceof Error ? e.message : String(e)})`);
    }
    const text = await res.text();
    let json: unknown = null;
    try {
      json = text ? JSON.parse(text) : null;
    } catch {
      // non-JSON error page
    }
    if (!res.ok) {
      const err = (json as { error?: { code?: string; message?: string; msg?: string } } | null)?.error;
      throw new ServiceError(err?.code ?? (res.status === 401 ? 'unauthorized' : res.status === 429 ? 'rate_limited' : 'unavailable'), err?.message ?? err?.msg ?? `HTTP ${res.status}`);
    }
    return json as T;
  }
}
