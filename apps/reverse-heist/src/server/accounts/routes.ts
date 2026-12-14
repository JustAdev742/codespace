// HTTP API for accounts, cloud saves and leaderboards. Plain node:http, no
// framework: `createAccountApi` returns a handler that main.ts calls for any
// path under /api/account/ or /api/leaderboard/.
//
// Security notes, in one place:
//  - passwords: scrypt + per-user salt (hashing.ts); never logged, never returned
//  - sessions: random bearer tokens, stored as SHA-256, 30-day expiry
//  - login answers the same for "no such user" and "wrong password", and spends
//    the same time on both; lockouts count names whether or not they exist
//  - bodies are size-capped while streaming, must be application/json, and are
//    parsed inside try/catch; saves are checked for depth, size and __proto__
//  - CORS only for ALLOWED_ORIGINS (any origin when none are configured)

import type { IncomingMessage, ServerResponse } from "node:http";
import { DEFAULT_SCRYPT, Busy, dummyHash, hashPassword, hashToken, newId, newToken, verifyPassword, type ScryptParams } from "./hashing";
import { FailureLock, WindowLimiter } from "./limits";
import type { AccountStore, StoredSave, User } from "./store";
import { MAX_SAVE_BYTES, boardById, boardList, checkPassword, checkSave, checkUsername, clampScore, isPlainObject } from "./validate";

export const SESSION_MS = 30 * 24 * 3600 * 1000;
const MAX_SESSIONS_PER_USER = 8;
const TOP_N = 20;
const MIN = 60_000;
const HOUR = 3_600_000;

export interface Limits {
  /** every request, per client address, per minute */
  requestsPerMinute: number;
  registerPerHour: number;
  registerGlobalPerHour: number;
  /** failed logins before a lockout: per name+address, per name, per address */
  failsPerPair: number;
  failsPerName: number;
  failsPerIp: number;
  lockMs: number;
  savesPerMinute: number;
  submitsPer10Min: number;
  maxAccounts: number;
}

export const DEFAULT_LIMITS: Limits = {
  requestsPerMinute: 240,
  registerPerHour: 10,
  registerGlobalPerHour: 400,
  failsPerPair: 5,
  failsPerName: 12,
  failsPerIp: 40,
  lockMs: 15 * MIN,
  savesPerMinute: 30,
  submitsPer10Min: 30,
  maxAccounts: 50_000,
};

export interface AccountApiOptions {
  store: AccountStore;
  /** ALLOWED_ORIGINS; empty allows any origin */
  origins?: string[];
  now?: () => number;
  /** how many proxies sit in front (X-Forwarded-For entries to trust); 0 uses the socket address */
  trustProxy?: number;
  scrypt?: ScryptParams;
  limits?: Partial<Limits>;
  log?: (...args: unknown[]) => void;
  /** milliseconds to wait before retrying a failed store start (default 15 s) */
  retryMs?: number;
}

export interface AccountApi {
  /** true for paths this API serves */
  owns(url: string | undefined): boolean;
  handle(req: IncomingMessage, res: ServerResponse): Promise<void>;
  /** opens the store; resolves once it is ready (it keeps retrying if the database is down) */
  start(): Promise<void>;
  close(): Promise<void>;
}

type Json = Record<string, unknown>;
interface Auth {
  user: User;
  tokenHash: string;
  expiresAt: number;
}

class HttpError extends Error {
  constructor(
    readonly status: number,
    message: string,
    readonly code: string,
    readonly extra?: Json,
    readonly headers?: Record<string, string>,
  ) {
    super(message);
  }
}

const RESERVED = new Set(["admin", "administrator", "moderator", "support", "staff", "system", "root", "official", "reverseheist", "reverse-heist"]);

export function createAccountApi(opts: AccountApiOptions): AccountApi {
  const store = opts.store;
  const now = opts.now ?? Date.now;
  const origins = opts.origins ?? [];
  const trust = Math.max(0, opts.trustProxy ?? 0);
  const scryptParams = opts.scrypt ?? DEFAULT_SCRYPT;
  const L: Limits = { ...DEFAULT_LIMITS, ...opts.limits };
  const log = opts.log ?? (() => {});

  const perIp = new WindowLimiter(L.requestsPerMinute, MIN);
  const registerIp = new WindowLimiter(L.registerPerHour, HOUR);
  const registerAll = new WindowLimiter(L.registerGlobalPerHour, HOUR, 4);
  const failPair = new FailureLock(L.failsPerPair, 15 * MIN, L.lockMs);
  const failName = new FailureLock(L.failsPerName, 15 * MIN, L.lockMs);
  const failIp = new FailureLock(L.failsPerIp, 15 * MIN, L.lockMs);
  const saveLimit = new WindowLimiter(L.savesPerMinute, MIN);
  const submitLimit = new WindowLimiter(L.submitsPer10Min, 10 * MIN);

  let ready = false;
  let closed = false;
  let retry: NodeJS.Timeout | null = null;
  let sweeper: NodeJS.Timeout | null = null;

  async function start() {
    const attempt = async (): Promise<boolean> => {
      try {
        await store.init();
        ready = true;
        void dummyHash(scryptParams).catch(() => {});
        log(`accounts ready (${store.kind} store)`);
        return true;
      } catch (e) {
        log(`accounts store failed to start: ${(e as Error).message}`);
        return false;
      }
    };
    if (!(await attempt()) && !closed) {
      retry = setTimeout(function again() {
        void attempt().then((ok) => {
          if (!ok && !closed) {
            retry = setTimeout(again, opts.retryMs ?? 15_000);
            retry.unref();
          }
        });
      }, opts.retryMs ?? 15_000);
      retry.unref();
    }
    sweeper = setInterval(() => {
      const t = now();
      for (const l of [perIp, registerIp, saveLimit, submitLimit]) l.sweep(t);
      for (const l of [failPair, failName, failIp]) l.sweep(t);
      if (ready) store.purgeExpired(t).catch(() => {});
    }, 10 * MIN);
    sweeper.unref();
  }

  async function close() {
    closed = true;
    if (retry) clearTimeout(retry);
    if (sweeper) clearInterval(sweeper);
    if (ready) await store.close();
  }

  // ---------------------------------------------------------------- helpers
  let reportedXff = false;
  function clientIp(req: IncomingMessage): string {
    if (trust > 0) {
      const xff = req.headers["x-forwarded-for"];
      const list = (Array.isArray(xff) ? xff.join(",") : (xff ?? "")).split(",").map((s) => s.trim()).filter(Boolean);
      if (!reportedXff) {
        // once, and without any address: lets whoever runs the server check TRUST_PROXY against what their proxy really sends
        reportedXff = true;
        log(`accounts: X-Forwarded-For carries ${list.length} address${list.length === 1 ? "" : "es"}, trusting the last ${trust}`);
      }
      // proxies append: the entry `trust` places from the end is the one our own proxy saw
      const ip = list[list.length - trust];
      if (ip) return ip.slice(0, 64);
    }
    return req.socket.remoteAddress ?? "unknown";
  }

  /** the CORS headers for this request, or null if its origin is not allowed */
  function corsHeaders(req: IncomingMessage): Record<string, string> | null {
    const origin = req.headers.origin;
    if (!origin) return {};
    let sameHost = false;
    try {
      sameHost = new URL(origin).host === req.headers.host;
    } catch {
      return null;
    }
    if (!origins.length) return { "Access-Control-Allow-Origin": "*" };
    if (origins.includes(origin) || sameHost) return { "Access-Control-Allow-Origin": origin, Vary: "Origin" };
    return null;
  }

  const BASE_HEADERS = {
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "no-store",
    "X-Content-Type-Options": "nosniff",
    "Referrer-Policy": "no-referrer",
    "Content-Security-Policy": "default-src 'none'; frame-ancestors 'none'",
  };

  function send(res: ServerResponse, status: number, body: string | Json | null, headers: Record<string, string> = {}) {
    if (res.headersSent) return;
    if (body === null) {
      const { "Content-Type": _type, ...plain } = BASE_HEADERS;
      res.writeHead(status, { ...plain, ...headers }).end();
      return;
    }
    const text = typeof body === "string" ? body : JSON.stringify(body);
    res.writeHead(status, { ...BASE_HEADERS, ...headers, "Content-Length": Buffer.byteLength(text) });
    res.end(text);
  }

  function readBody(req: IncomingMessage, max: number): Promise<Json> {
    return new Promise((resolve, reject) => {
      const type = String(req.headers["content-type"] ?? "").toLowerCase();
      if (!type.startsWith("application/json")) return reject(new HttpError(415, "Send JSON (Content-Type: application/json).", "bad_type"));
      const declared = Number(req.headers["content-length"] ?? 0);
      if (declared > max) return reject(new HttpError(413, "That request is too large.", "too_large", undefined, { Connection: "close" }));
      const chunks: Buffer[] = [];
      let size = 0;
      let done = false;
      const finish = (fn: () => void) => {
        if (done) return;
        done = true;
        clearTimeout(timer);
        req.off("data", onData);
        fn();
      };
      const timer = setTimeout(() => finish(() => reject(new HttpError(408, "The request took too long.", "timeout", undefined, { Connection: "close" }))), 10_000);
      const onData = (c: Buffer) => {
        size += c.length;
        if (size > max) return finish(() => reject(new HttpError(413, "That request is too large.", "too_large", undefined, { Connection: "close" })));
        chunks.push(c);
      };
      req.on("data", onData);
      req.once("end", () =>
        finish(() => {
          let parsed: unknown;
          try {
            parsed = JSON.parse(Buffer.concat(chunks).toString("utf8"));
          } catch {
            return reject(new HttpError(400, "That request was not valid JSON.", "bad_json"));
          }
          if (!isPlainObject(parsed)) return reject(new HttpError(400, "The request body must be a JSON object.", "bad_json"));
          resolve(parsed);
        }),
      );
      req.once("error", () => finish(() => reject(new HttpError(400, "The request was interrupted.", "aborted"))));
      req.once("close", () => finish(() => reject(new HttpError(400, "The request was interrupted.", "aborted"))));
    });
  }

  async function authenticate(req: IncomingMessage): Promise<Auth | null> {
    const h = req.headers.authorization;
    if (typeof h !== "string") return null;
    const m = /^Bearer ([A-Za-z0-9_-]{20,100})$/.exec(h);
    if (!m) return null;
    const tokenHash = hashToken(m[1]);
    const s = await store.session(tokenHash, now());
    if (!s) return null;
    const user = await store.userById(s.userId);
    return user ? { user, tokenHash, expiresAt: s.expiresAt } : null;
  }
  async function requireAuth(req: IncomingMessage): Promise<Auth> {
    const a = await authenticate(req);
    if (!a) throw new HttpError(401, "You are not signed in.", "unauthorized");
    return a;
  }

  const publicUser = (u: User) => ({ username: u.username, createdAt: u.createdAt });

  const retryAfter = (ms: number) => ({ "Retry-After": String(Math.max(1, Math.ceil(ms / 1000))) });
  const tooMany = (ms: number, what = "Too many attempts.") =>
    new HttpError(429, `${what} Try again in ${ms >= 90_000 ? `${Math.ceil(ms / MIN)} minutes` : "a minute"}.`, "rate_limited", { retryAfter: Math.ceil(ms / 1000) }, retryAfter(ms));

  async function hashed<T>(job: () => Promise<T>): Promise<T> {
    try {
      return await job();
    } catch (e) {
      if (e instanceof Busy) throw new HttpError(503, "The server is busy. Try again in a moment.", "busy", undefined, { "Retry-After": "5" });
      throw e;
    }
  }

  async function startSession(user: User, res: ServerResponse, status: number) {
    const token = newToken();
    const t = now();
    const expiresAt = t + SESSION_MS;
    await store.createSession({ tokenHash: hashToken(token), userId: user.id, createdAt: t, expiresAt }, MAX_SESSIONS_PER_USER);
    send(res, status, { token, expiresAt, user: publicUser(user) });
  }

  const saveBody = (s: StoredSave, extra = "") => `{"version":${s.version},"updatedAt":${s.updatedAt},${extra}"save":${s.json}}`;

  // ---------------------------------------------------------------- routes
  async function register(req: IncomingMessage, res: ServerResponse, ip: string) {
    const wait = Math.max(registerIp.take(ip, now()), registerAll.take("all", now()));
    if (wait) throw tooMany(wait, "Too many new accounts from this connection.");
    const body = await readBody(req, 2048);
    const u = checkUsername(body.username);
    if (!u.ok) throw new HttpError(400, u.error, "bad_username");
    const p = checkPassword(body.password, u.name);
    if (!p.ok) throw new HttpError(400, p.error, "bad_password");
    if (RESERVED.has(u.key)) throw new HttpError(409, "That username is taken.", "username_taken");
    if ((await store.userCount()) >= L.maxAccounts) throw new HttpError(503, "New accounts are closed for now.", "closed");
    const passHash = await hashed(() => hashPassword(p.password, scryptParams));
    const user = await store.createUser({ id: newId(), username: u.name, key: u.key, passHash, createdAt: now() });
    if (!user) throw new HttpError(409, "That username is taken.", "username_taken");
    log("account created", user.id);
    await startSession(user, res, 201);
  }

  async function login(req: IncomingMessage, res: ServerResponse, ip: string) {
    const body = await readBody(req, 2048);
    const rawName = typeof body.username === "string" ? body.username.trim().toLowerCase().slice(0, 64) : "";
    const password = typeof body.password === "string" && body.password.length <= 400 ? body.password : null;
    if (!rawName || password === null) throw new HttpError(400, "Enter a username and password.", "bad_request");
    const t = now();
    const pairKey = `${ip}|${rawName}`;
    const locked = Math.max(failPair.locked(pairKey, t), failName.locked(rawName, t), failIp.locked(ip, t));
    if (locked) throw tooMany(locked, "Too many failed sign-ins.");

    const shape = checkUsername(rawName);
    const user = shape.ok ? await store.userByKey(shape.key) : null;
    // an unknown name verifies against a throwaway hash, so both cases take the same time
    const ok = await hashed(async () => {
      if (user) return verifyPassword(password, user.passHash);
      await verifyPassword(password, await dummyHash(scryptParams));
      return false;
    });
    if (!user || !ok) {
      failPair.fail(pairKey, t);
      failName.fail(rawName, t);
      failIp.fail(ip, t);
      throw new HttpError(401, "Wrong username or password.", "bad_credentials");
    }
    failPair.clear(pairKey);
    failName.clear(rawName);
    await startSession(user, res, 200);
  }

  async function logout(req: IncomingMessage, res: ServerResponse) {
    const a = await authenticate(req);
    if (a) await store.deleteSession(a.tokenHash);
    send(res, 200, { ok: true });
  }

  async function me(req: IncomingMessage, res: ServerResponse) {
    const a = await requireAuth(req);
    const s = await store.getSave(a.user.id);
    send(res, 200, { user: publicUser(a.user), expiresAt: a.expiresAt, save: s ? { version: s.version, updatedAt: s.updatedAt } : null });
  }

  async function getSave(req: IncomingMessage, res: ServerResponse, url: URL) {
    const a = await requireAuth(req);
    const s = await store.getSave(a.user.id);
    if (!s) return send(res, 200, { version: 0, updatedAt: 0, save: null });
    const since = Number(url.searchParams.get("since"));
    if (Number.isInteger(since) && since === s.version) return send(res, 200, { version: s.version, updatedAt: s.updatedAt, unchanged: true });
    send(res, 200, saveBody(s));
  }

  async function putSave(req: IncomingMessage, res: ServerResponse) {
    const a = await requireAuth(req);
    const wait = saveLimit.take(a.user.id, now());
    if (wait) throw tooMany(wait, "You are saving too often.");
    const body = await readBody(req, MAX_SAVE_BYTES + 4096);
    const base = body.baseVersion;
    if (typeof base !== "number" || !Number.isInteger(base) || base < 0) throw new HttpError(400, "baseVersion must be a whole number, 0 or more.", "bad_request");
    const checked = checkSave(body.save);
    if (!checked.ok) throw new HttpError(checked.status, checked.error, checked.status === 413 ? "too_large" : "bad_save");
    const r = await store.putSave(a.user.id, checked.json, base, now());
    if (r.ok) return send(res, 200, { version: r.save.version, updatedAt: r.save.updatedAt });
    const cur = r.current;
    const head = `"error":"The cloud save changed since you last synced.","code":"conflict",`;
    send(res, 409, cur ? saveBody(cur, head) : `{${head}"version":0,"updatedAt":0,"save":null}`);
  }

  async function deleteAccount(req: IncomingMessage, res: ServerResponse) {
    const a = await requireAuth(req);
    const body = await readBody(req, 2048);
    const key = `del|${a.user.id}`;
    const locked = failName.locked(key, now());
    if (locked) throw tooMany(locked, "Too many wrong passwords.");
    const password = typeof body.password === "string" && body.password.length <= 400 ? body.password : "";
    const ok = password.length > 0 && (await hashed(() => verifyPassword(password, a.user.passHash)));
    if (!ok) {
      failName.fail(key, now());
      throw new HttpError(403, "That password is not right.", "bad_credentials");
    }
    await store.deleteUser(a.user.id);
    log("account deleted", a.user.id);
    send(res, 200, { ok: true });
  }

  async function submit(req: IncomingMessage, res: ServerResponse) {
    const a = await requireAuth(req);
    const wait = submitLimit.take(a.user.id, now());
    if (wait) throw tooMany(wait, "You are submitting scores too often.");
    const body = await readBody(req, 8192);
    if (!Array.isArray(body.entries) || body.entries.length > 40) throw new HttpError(400, "entries must be a list of at most 40 scores.", "bad_request");
    let saved = 0;
    const ignored: string[] = [];
    const t = now();
    for (const e of body.entries) {
      const entry = isPlainObject(e) ? e : {};
      const board = boardById(entry.board);
      const value = board ? clampScore(board, entry.value) : null;
      if (!board || value === null || board.closed) {
        ignored.push(typeof entry.board === "string" ? entry.board.slice(0, 40) : "?");
        continue;
      }
      if (await store.submitScore(board.id, a.user.id, value, t)) saved += 1;
    }
    send(res, 200, { saved, ignored });
  }

  async function board(req: IncomingMessage, res: ServerResponse, id: string) {
    const info = boardById(id);
    if (!info) throw new HttpError(404, "There is no such leaderboard.", "not_found");
    const [top, auth] = await Promise.all([store.top(info.id, TOP_N), authenticate(req).catch(() => null)]);
    let meRow: { rank: number; name: string; value: number; total: number } | null = null;
    if (auth) {
      const r = await store.rankOf(info.id, auth.user.id);
      if (r) meRow = { rank: r.rank, name: auth.user.username, value: r.value, total: r.total };
    }
    send(res, 200, { board: { id: info.id, title: info.title, unit: info.unit }, top, me: meRow });
  }

  // ---------------------------------------------------------------- dispatch
  async function route(req: IncomingMessage, res: ServerResponse) {
    const method = req.method ?? "GET";
    let url: URL;
    try {
      url = new URL(req.url ?? "/", "http://x");
    } catch {
      throw new HttpError(400, "Bad request.", "bad_request");
    }
    const path = url.pathname.replace(/\/+$/, "");
    const ip = clientIp(req);
    if (Number(req.headers["content-length"] ?? 0) > MAX_SAVE_BYTES + 4096) throw new HttpError(413, "That request is too large.", "too_large", undefined, { Connection: "close" });
    const wait = perIp.take(ip, now());
    if (wait) throw tooMany(wait, "Too many requests.");
    if (!ready) throw new HttpError(503, "Accounts are unavailable right now. Your progress on this device is safe.", "unavailable", undefined, { "Retry-After": "15" });

    const only = (m: string) => {
      if (method !== m) throw new HttpError(405, "That method is not allowed here.", "method", undefined, { Allow: m });
    };
    switch (path) {
      case "/api/account/register":
        only("POST");
        return register(req, res, ip);
      case "/api/account/login":
        only("POST");
        return login(req, res, ip);
      case "/api/account/logout":
        only("POST");
        return logout(req, res);
      case "/api/account/me":
        only("GET");
        return me(req, res);
      case "/api/account/delete":
        only("POST");
        return deleteAccount(req, res);
      case "/api/account/save":
        if (method === "GET") return getSave(req, res, url);
        only("PUT");
        return putSave(req, res);
      case "/api/leaderboard/submit":
        only("POST");
        return submit(req, res);
      case "/api/leaderboard/boards":
        only("GET");
        return send(res, 200, { boards: boardList().map(({ id, title, unit }) => ({ id, title, unit })) }, { "Cache-Control": "public, max-age=300" });
    }
    if (path.startsWith("/api/leaderboard/") && !path.slice(17).includes("/")) {
      only("GET");
      let id = "";
      try {
        id = decodeURIComponent(path.slice(17));
      } catch {
        /* falls through to not found */
      }
      return board(req, res, id);
    }
    throw new HttpError(404, "Not found.", "not_found");
  }

  async function handle(req: IncomingMessage, res: ServerResponse) {
    try {
      const cors = corsHeaders(req);
      if (!cors) return send(res, 403, { error: "This origin is not allowed.", code: "origin" });
      for (const [k, v] of Object.entries(cors)) res.setHeader(k, v);
      if (req.method === "OPTIONS") {
        if (!req.headers.origin) return send(res, 204, null);
        return send(res, 204, null, {
          "Access-Control-Allow-Methods": "GET, POST, PUT, OPTIONS",
          "Access-Control-Allow-Headers": "Authorization, Content-Type",
          "Access-Control-Max-Age": "600",
        });
      }
      await route(req, res);
    } catch (e) {
      if (e instanceof HttpError) {
        send(res, e.status, { error: e.message, code: e.code, ...e.extra }, e.headers);
        if (e.headers?.Connection === "close") res.once("finish", () => req.destroy());
      } else {
        log("account request failed", req.method, (e as Error).message);
        send(res, 500, { error: "Something went wrong on the server. Try again in a moment.", code: "server" });
      }
    }
  }

  return {
    owns: (url) => !!url && (url.startsWith("/api/account/") || url.startsWith("/api/leaderboard/") || url === "/api/account" || url === "/api/leaderboard"),
    handle,
    start,
    close,
  };
}
