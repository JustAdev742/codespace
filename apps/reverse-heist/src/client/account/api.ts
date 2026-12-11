// The account API as the browser sees it. The base URL is the match server's
// HTTP origin: VITE_HEIST_SERVER when the game is hosted apart from its server
// (the GitHub Pages build), otherwise the page's own origin (relative URLs,
// which Vite proxies to :8787 in development).

export function apiBase(): string {
  const env = import.meta.env.VITE_HEIST_SERVER as string | undefined;
  return env ? env.replace(/\/+$/, "") : "";
}

/** The server answered with an error, or could not be reached (status 0). */
export class ApiError extends Error {
  constructor(
    readonly status: number,
    message: string,
    readonly code: string,
    readonly body: Record<string, any> | null = null,
    /** seconds, from a 429 or 503 */
    readonly retryAfter: number | null = null,
  ) {
    super(message);
  }
  /** no connection, a timeout, or the server is starting up or busy: worth trying again later */
  get transient(): boolean {
    return this.status === 0 || this.status === 408 || this.status === 429 || this.status >= 500;
  }
}

const OFFLINE = "Could not reach the server. Your progress is safe on this device.";

interface Options {
  token?: string | null;
  body?: unknown;
  /** how long to wait; free hosting can take most of a minute to wake */
  timeoutMs?: number;
  signal?: AbortSignal;
}

async function request<T>(method: string, path: string, opts: Options = {}): Promise<T> {
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), opts.timeoutMs ?? 30_000);
  opts.signal?.addEventListener("abort", () => ctl.abort(), { once: true });
  const headers: Record<string, string> = { Accept: "application/json" };
  if (opts.body !== undefined) headers["Content-Type"] = "application/json";
  if (opts.token) headers.Authorization = `Bearer ${opts.token}`;
  let res: Response;
  try {
    res = await fetch(apiBase() + path, {
      method,
      headers,
      body: opts.body === undefined ? undefined : JSON.stringify(opts.body),
      signal: ctl.signal,
      cache: "no-store",
      credentials: "omit",
      mode: "cors",
    });
  } catch {
    throw new ApiError(0, OFFLINE, "offline");
  } finally {
    clearTimeout(timer);
  }
  let data: Record<string, any> | null = null;
  try {
    const parsed = await res.json();
    data = parsed && typeof parsed === "object" ? parsed : null;
  } catch {
    /* an error page from a proxy, or an empty body */
  }
  if (!res.ok) {
    const retry = Number(res.headers.get("retry-after"));
    const fallback = res.status >= 500 ? "The server had a problem. Try again in a moment." : "That did not work.";
    throw new ApiError(res.status, typeof data?.error === "string" ? data.error : fallback, typeof data?.code === "string" ? data.code : "http", data, Number.isFinite(retry) && retry > 0 ? retry : null);
  }
  if (!data) throw new ApiError(502, "The server sent a reply the game could not read.", "bad_reply");
  return data as T;
}

export interface AccountUser {
  username: string;
  createdAt: number;
}

export interface AuthReply {
  token: string;
  expiresAt: number;
  user: AccountUser;
}

export interface CloudSave {
  version: number;
  updatedAt: number;
  /** null when the account has no save yet, or when `unchanged` */
  save: unknown;
  unchanged?: boolean;
}

export interface BoardRow {
  rank: number;
  name: string;
  value: number;
  at: number;
}

export interface BoardReply {
  board: { id: string; title: string; unit: string };
  top: BoardRow[];
  me: { rank: number; name: string; value: number; total: number } | null;
}

// Signing in is interactive, so it may wait for a sleeping server.
const WAKE_MS = 80_000;

export const api = {
  register: (username: string, password: string) => request<AuthReply>("POST", "/api/account/register", { body: { username, password }, timeoutMs: WAKE_MS }),
  login: (username: string, password: string) => request<AuthReply>("POST", "/api/account/login", { body: { username, password }, timeoutMs: WAKE_MS }),
  logout: (token: string) => request<{ ok: true }>("POST", "/api/account/logout", { token, body: {}, timeoutMs: 8_000 }),
  me: (token: string) => request<{ user: AccountUser; expiresAt: number; save: { version: number; updatedAt: number } | null }>("GET", "/api/account/me", { token }),
  getSave: (token: string, since?: number) => request<CloudSave>("GET", `/api/account/save${since === undefined ? "" : `?since=${since}`}`, { token, timeoutMs: WAKE_MS }),
  putSave: (token: string, save: unknown, baseVersion: number) =>
    request<{ version: number; updatedAt: number }>("PUT", "/api/account/save", { token, body: { save, baseVersion }, timeoutMs: WAKE_MS }),
  deleteAccount: (token: string, password: string) => request<{ ok: true }>("POST", "/api/account/delete", { token, body: { password }, timeoutMs: WAKE_MS }),
  submitScores: (token: string, entries: { board: string; value: number }[]) =>
    request<{ saved: number; ignored: string[] }>("POST", "/api/leaderboard/submit", { token, body: { entries } }),
  board: (id: string, token: string | null, signal?: AbortSignal) => request<BoardReply>("GET", `/api/leaderboard/${encodeURIComponent(id)}`, { token, signal, timeoutMs: WAKE_MS }),
};
