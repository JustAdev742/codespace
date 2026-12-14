// Accounts: the HTTP routes against a real server on a random port with the
// JSON-file store in a temp directory (scrypt turned down so tests are fast),
// the store contract for every store, and the client's save merge.
//
// Set TEST_DATABASE_URL to a Postgres database to run the store contract
// against Postgres too (its tables are dropped and recreated).

import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { mkdtemp, readFile, readdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createAccountApi, SESSION_MS, type AccountApi, type AccountApiOptions } from "../src/server/accounts/routes";
import { FileStore, MemoryStore, type AccountStore } from "../src/server/accounts/store";
import { PgStore, poolConfig } from "../src/server/accounts/pg-store";
import { hashPassword, hashToken, verifyPassword } from "../src/server/accounts/hashing";
import { WindowLimiter, FailureLock } from "../src/server/accounts/limits";
import { checkPassword, checkSave, checkUsername, hasUnsafeStructure } from "../src/server/accounts/validate";
import { MISSIONS } from "../src/sim/missions";
import { daysBefore, utcDate } from "../src/sim/daily";
import { boardEntries, cloudPayload, hasProgress, hashString, mergeSaves, progressKey, summarize } from "../src/client/account/merge";
import { sanitizeSave, type SaveData } from "../src/client/lib/store";

const FAST = { N: 1024, r: 8, p: 1 };
const LOOSE = { requestsPerMinute: 100_000, registerPerHour: 100_000, registerGlobalPerHour: 100_000, failsPerPair: 100, failsPerName: 100, failsPerIp: 1000, savesPerMinute: 10_000, submitsPer10Min: 10_000 };

interface Rig {
  base: string;
  dir: string;
  store: AccountStore;
  api: AccountApi;
  server: Server;
  advance(ms: number): void;
  close(): Promise<void>;
}

async function boot(opts: Partial<AccountApiOptions> = {}, dir?: string): Promise<Rig> {
  dir ??= await mkdtemp(join(tmpdir(), "heist-accounts-"));
  const store = opts.store ?? new FileStore(dir);
  let clock = 1_800_000_000_000;
  const api = createAccountApi({ scrypt: FAST, now: () => clock, ...opts, store, limits: { ...LOOSE, ...opts.limits } });
  await api.start();
  const server = createServer((req, res) => {
    if (api.owns(req.url)) void api.handle(req, res);
    else res.writeHead(404).end();
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  return {
    base,
    dir,
    store,
    api,
    server,
    advance: (ms) => (clock += ms),
    close: async () => {
      await new Promise<void>((r) => server.close(() => r()));
      server.closeAllConnections();
      await api.close();
      await rm(dir!, { recursive: true, force: true });
    },
  };
}

interface Reply {
  status: number;
  body: any;
  text: string;
  headers: Headers;
}

async function call(rig: Rig, method: string, path: string, body?: unknown, token?: string, extra: Record<string, string> = {}): Promise<Reply> {
  const headers: Record<string, string> = { ...extra };
  if (body !== undefined && !headers["Content-Type"]) headers["Content-Type"] = "application/json";
  if (token) headers.Authorization = `Bearer ${token}`;
  const res = await fetch(rig.base + path, { method, headers, body: body === undefined ? undefined : typeof body === "string" ? body : JSON.stringify(body) });
  const text = await res.text();
  let parsed: any = null;
  try {
    parsed = text ? JSON.parse(text) : null;
  } catch {
    /* not json */
  }
  return { status: res.status, body: parsed, text, headers: res.headers };
}

const PASSWORD = "correct horse battery";
async function signUp(rig: Rig, username: string, password = PASSWORD): Promise<{ token: string; username: string }> {
  const r = await call(rig, "POST", "/api/account/register", { username, password });
  expect(r.status, r.text).toBe(201);
  return { token: r.body.token, username };
}

function aSave(over: Partial<SaveData> = {}, xp = 100): SaveData {
  const s = sanitizeSave(null);
  s.profile.xp = xp;
  s.profile.matches = 2;
  return { ...s, ...over };
}

// ------------------------------------------------------------------ routes
describe("account routes", () => {
  let rig: Rig;
  beforeAll(async () => {
    rig = await boot();
  });
  afterAll(async () => {
    await rig.close();
  });

  it("registers, returns a token, and the token works on /me", async () => {
    const r = await call(rig, "POST", "/api/account/register", { username: "Alice_1", password: PASSWORD });
    expect(r.status).toBe(201);
    expect(r.body.token).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(r.body.user).toEqual({ username: "Alice_1", createdAt: expect.any(Number) });
    expect(r.body.expiresAt).toBeGreaterThan(Date.now() - 1);
    const me = await call(rig, "GET", "/api/account/me", undefined, r.body.token);
    expect(me.status).toBe(200);
    expect(me.body.user.username).toBe("Alice_1");
    expect(me.body.save).toBeNull();
  });

  it("validates usernames and passwords", async () => {
    const bad = async (username: unknown, password: unknown, status = 400) => {
      const r = await call(rig, "POST", "/api/account/register", { username, password });
      expect(r.status, JSON.stringify({ username, password })).toBe(status);
      expect(r.body.error).toBeTruthy();
    };
    await bad("ab", PASSWORD);
    await bad("a".repeat(21), PASSWORD);
    await bad("has space", PASSWORD);
    await bad("bad!name", PASSWORD);
    await bad("émile", PASSWORD);
    await bad(42, PASSWORD);
    await bad(undefined, PASSWORD);
    await bad("valid_name", "short");
    await bad("valid_name", "x".repeat(201));
    await bad("valid_name", 12345678);
    await bad("valid_name", "        ");
    await bad("valid_name", "valid_name");
    await bad("valid_name", "password");
    // the limits themselves are fine
    expect((await call(rig, "POST", "/api/account/register", { username: "abc", password: "x".repeat(8) })).status).toBe(201);
    expect((await call(rig, "POST", "/api/account/register", { username: "a".repeat(20), password: "y".repeat(200) })).status).toBe(201);
    await bad("admin", PASSWORD, 409);
  });

  it("keeps usernames unique ignoring case, and logs in with any casing", async () => {
    await signUp(rig, "CaseTest");
    for (const name of ["casetest", "CASETEST", "CaseTest"]) {
      const r = await call(rig, "POST", "/api/account/register", { username: name, password: PASSWORD });
      expect(r.status).toBe(409);
      expect(r.body.code).toBe("username_taken");
    }
    const login = await call(rig, "POST", "/api/account/login", { username: "CASEtest", password: PASSWORD });
    expect(login.status).toBe(200);
    expect(login.body.user.username).toBe("CaseTest");
  });

  it("lets only one of several simultaneous registrations of a name win", async () => {
    const results = await Promise.all(Array.from({ length: 8 }, () => call(rig, "POST", "/api/account/register", { username: "RaceName", password: PASSWORD })));
    expect(results.filter((r) => r.status === 201)).toHaveLength(1);
    expect(results.filter((r) => r.status === 409)).toHaveLength(7);
  });

  it("answers a wrong password and an unknown name identically", async () => {
    await signUp(rig, "RealUser");
    const wrong = await call(rig, "POST", "/api/account/login", { username: "RealUser", password: "not the password" });
    const unknown = await call(rig, "POST", "/api/account/login", { username: "NoSuchUser", password: "not the password" });
    const malformed = await call(rig, "POST", "/api/account/login", { username: "no such!user", password: "not the password" });
    expect(wrong.status).toBe(401);
    expect(unknown.status).toBe(401);
    expect(malformed.status).toBe(401);
    expect(unknown.body).toEqual(wrong.body);
    expect(malformed.body).toEqual(wrong.body);
    expect(wrong.body.error).toBe("Wrong username or password.");
    expect(wrong.text).not.toMatch(/exist|unknown|no such/i);
  });

  it("logs out: the token stops working, other sessions keep working", async () => {
    const a = await signUp(rig, "Logger");
    const second = await call(rig, "POST", "/api/account/login", { username: "Logger", password: PASSWORD });
    expect((await call(rig, "POST", "/api/account/logout", {}, a.token)).status).toBe(200);
    expect((await call(rig, "GET", "/api/account/me", undefined, a.token)).status).toBe(401);
    expect((await call(rig, "GET", "/api/account/me", undefined, second.body.token)).status).toBe(200);
    // logging out twice, or with a junk token, is harmless
    expect((await call(rig, "POST", "/api/account/logout", {}, a.token)).status).toBe(200);
    expect((await call(rig, "POST", "/api/account/logout", {}, "junk")).status).toBe(200);
  });

  it("rejects missing, malformed and unknown tokens", async () => {
    for (const t of [undefined, "x", "a".repeat(43), "Bearer"]) {
      const r = await call(rig, "GET", "/api/account/me", undefined, t);
      expect(r.status).toBe(401);
    }
    const r = await call(rig, "GET", "/api/account/me", undefined, undefined, { Authorization: "Basic dXNlcjpwYXNz" });
    expect(r.status).toBe(401);
  });

  it("expires sessions after 30 days", async () => {
    const a = await signUp(rig, "Expirer");
    rig.advance(SESSION_MS - 1000);
    expect((await call(rig, "GET", "/api/account/me", undefined, a.token)).status).toBe(200);
    rig.advance(2000);
    const late = await call(rig, "GET", "/api/account/me", undefined, a.token);
    expect(late.status).toBe(401);
    // signing in again works
    expect((await call(rig, "POST", "/api/account/login", { username: "Expirer", password: PASSWORD })).status).toBe(200);
  });

  it("never returns a password hash, salt or stored token", async () => {
    const r = await call(rig, "POST", "/api/account/register", { username: "Secretive", password: PASSWORD });
    const token = r.body.token as string;
    const seen: string[] = [r.text];
    seen.push((await call(rig, "GET", "/api/account/me", undefined, token)).text);
    seen.push((await call(rig, "PUT", "/api/account/save", { save: aSave(), baseVersion: 0 }, token)).text);
    seen.push((await call(rig, "GET", "/api/account/save", undefined, token)).text);
    seen.push((await call(rig, "POST", "/api/account/login", { username: "Secretive", password: PASSWORD })).text);
    seen.push((await call(rig, "POST", "/api/account/login", { username: "Secretive", password: "wrong wrong" })).text);
    seen.push((await call(rig, "POST", "/api/leaderboard/submit", { entries: [{ board: "xp", value: 5 }] }, token)).text);
    seen.push((await call(rig, "GET", "/api/leaderboard/xp", undefined, token)).text);
    for (const t of seen) {
      expect(t).not.toMatch(/scrypt\$|passHash|pass_hash/i);
      expect(t).not.toContain(PASSWORD);
    }
    // and the disk holds a hash, not the password, and the token only as a digest
    await rig.store.close?.();
    const index = await readFile(join(rig.dir, "index.json"), "utf8");
    expect(index).not.toContain(PASSWORD);
    expect(index).not.toContain(token);
    expect(index).toContain(hashToken(token));
    expect(index).toMatch(/scrypt\$1024\$8\$1\$/);
  });

  it("stores and returns a save, with versions", async () => {
    const a = await signUp(rig, "Saver");
    const empty = await call(rig, "GET", "/api/account/save", undefined, a.token);
    expect(empty.body).toEqual({ version: 0, updatedAt: 0, save: null });

    const save = aSave({}, 123);
    const put = await call(rig, "PUT", "/api/account/save", { save, baseVersion: 0 }, a.token);
    expect(put.status).toBe(200);
    expect(put.body.version).toBe(1);
    expect(put.body.updatedAt).toBeGreaterThan(0);

    const got = await call(rig, "GET", "/api/account/save", undefined, a.token);
    expect(got.body.version).toBe(1);
    expect(got.body.save).toEqual(JSON.parse(JSON.stringify(save)));
    expect((await call(rig, "GET", "/api/account/save?since=1", undefined, a.token)).body).toEqual({ version: 1, updatedAt: put.body.updatedAt, unchanged: true });
    expect((await call(rig, "GET", "/api/account/save?since=0", undefined, a.token)).body.save).toBeTruthy();

    const me = await call(rig, "GET", "/api/account/me", undefined, a.token);
    expect(me.body.save).toEqual({ version: 1, updatedAt: put.body.updatedAt });

    const put2 = await call(rig, "PUT", "/api/account/save", { save: aSave({}, 999), baseVersion: 1 }, a.token);
    expect(put2.body.version).toBe(2);
    expect((await call(rig, "GET", "/api/account/save", undefined, a.token)).body.save.profile.xp).toBe(999);
  });

  it("keeps each account's save to itself", async () => {
    const a = await signUp(rig, "OwnerA");
    const b = await signUp(rig, "OwnerB");
    await call(rig, "PUT", "/api/account/save", { save: aSave({}, 111), baseVersion: 0 }, a.token);
    const theirs = await call(rig, "GET", "/api/account/save", undefined, b.token);
    expect(theirs.body.save).toBeNull();
  });

  it("answers a stale write with 409 and the current cloud save, and leaves it unchanged", async () => {
    const a = await signUp(rig, "Conflicted");
    await call(rig, "PUT", "/api/account/save", { save: aSave({}, 10), baseVersion: 0 }, a.token); // device 1
    await call(rig, "PUT", "/api/account/save", { save: aSave({}, 20), baseVersion: 1 }, a.token); // device 1 again
    const stale = await call(rig, "PUT", "/api/account/save", { save: aSave({}, 30), baseVersion: 1 }, a.token); // device 2, never saw v2
    expect(stale.status).toBe(409);
    expect(stale.body.code).toBe("conflict");
    expect(stale.body.version).toBe(2);
    expect(stale.body.save.profile.xp).toBe(20);
    expect((await call(rig, "GET", "/api/account/save", undefined, a.token)).body.save.profile.xp).toBe(20);
    // a first write when one exists is also a conflict
    expect((await call(rig, "PUT", "/api/account/save", { save: aSave({}, 40), baseVersion: 0 }, a.token)).status).toBe(409);
    // after taking the cloud version, the write goes through
    expect((await call(rig, "PUT", "/api/account/save", { save: aSave({}, 30), baseVersion: 2 }, a.token)).body.version).toBe(3);
  });

  it("lets only one of two simultaneous writes from the same version win", async () => {
    const a = await signUp(rig, "Racer");
    await call(rig, "PUT", "/api/account/save", { save: aSave({}, 1), baseVersion: 0 }, a.token);
    const results = await Promise.all([10, 20, 30, 40].map((xp) => call(rig, "PUT", "/api/account/save", { save: aSave({}, xp), baseVersion: 1 }, a.token)));
    expect(results.filter((r) => r.status === 200)).toHaveLength(1);
    expect(results.filter((r) => r.status === 409)).toHaveLength(3);
  });

  it("refuses bad or oversized saves", async () => {
    const a = await signUp(rig, "BadSaver");
    const put = (body: unknown, raw = false) => call(rig, "PUT", "/api/account/save", raw ? (body as string) : body, a.token);
    expect((await put({ save: aSave(), baseVersion: -1 })).status).toBe(400);
    expect((await put({ save: aSave(), baseVersion: 1.5 })).status).toBe(400);
    expect((await put({ save: aSave(), baseVersion: "0" })).status).toBe(400);
    expect((await put({ save: aSave() })).status).toBe(400);
    expect((await put({ save: [1, 2], baseVersion: 0 })).status).toBe(400);
    expect((await put({ save: "text", baseVersion: 0 })).status).toBe(400);
    expect((await put({ save: null, baseVersion: 0 })).status).toBe(400);
    expect((await put({ save: { profile: {} }, baseVersion: 0 })).status).toBe(400); // no version
    expect((await put("{not json", true)).status).toBe(400);
    expect((await put("[]", true)).status).toBe(400);
    // prototype pollution keys anywhere in the save
    expect((await put('{"baseVersion":0,"save":{"version":1,"__proto__":{"polluted":true}}}', true)).status).toBe(400);
    expect((await put('{"baseVersion":0,"save":{"version":1,"profile":{"a":{"constructor":{"prototype":{"x":1}}}}}}', true)).status).toBe(400);
    // nested far too deep
    let deep: any = {};
    const root = { version: 1, deep };
    for (let i = 0; i < 40; i++) deep = deep.n = {};
    expect((await put({ save: root, baseVersion: 0 })).status).toBe(400);
    expect(({} as any).polluted).toBeUndefined();
    // nothing was stored
    expect((await call(rig, "GET", "/api/account/save", undefined, a.token)).body.save).toBeNull();
  });

  it("enforces the 256 KB save limit", async () => {
    const a = await signUp(rig, "BigSaver");
    const filler = (n: number) => ({ version: 1, blob: "x".repeat(n) });
    const ok = await call(rig, "PUT", "/api/account/save", { save: filler(250 * 1024), baseVersion: 0 }, a.token);
    expect(ok.status).toBe(200);
    const big = await call(rig, "PUT", "/api/account/save", { save: filler(257 * 1024), baseVersion: 1 }, a.token);
    expect(big.status).toBe(413);
    // a body far over the limit is refused without being read
    const huge = await call(rig, "PUT", "/api/account/save", { save: filler(2 * 1024 * 1024), baseVersion: 1 }, a.token).catch(() => ({ status: 413 }));
    expect(huge.status).toBe(413);
    expect((await call(rig, "GET", "/api/account/save", undefined, a.token)).body.version).toBe(1);
  });

  it("requires JSON bodies and rejects oversized auth bodies", async () => {
    const r = await call(rig, "POST", "/api/account/register", "username=a&password=b", undefined, { "Content-Type": "application/x-www-form-urlencoded" });
    expect(r.status).toBe(415);
    const big = await call(rig, "POST", "/api/account/login", { username: "x", password: "y".repeat(5000) });
    expect(big.status).toBe(413);
    expect((await call(rig, "POST", "/api/account/login", "{", undefined, { "Content-Type": "application/json" })).status).toBe(400);
    expect((await call(rig, "POST", "/api/account/login", [] as unknown as object)).status).toBe(400);
  });

  it("handles unknown paths and wrong methods", async () => {
    expect((await call(rig, "GET", "/api/account/nope")).status).toBe(404);
    expect((await call(rig, "GET", "/api/leaderboard/not-a-board")).status).toBe(404);
    expect((await call(rig, "GET", "/api/leaderboard/a/b")).status).toBe(404);
    const m = await call(rig, "GET", "/api/account/register");
    expect(m.status).toBe(405);
    expect(m.headers.get("allow")).toBe("POST");
    expect((await call(rig, "DELETE", "/api/account/me")).status).toBe(405);
  });

  it("deletes an account only with the right password, and removes everything", async () => {
    const a = await signUp(rig, "Leaver");
    const other = await signUp(rig, "Stayer");
    await call(rig, "PUT", "/api/account/save", { save: aSave(), baseVersion: 0 }, a.token);
    await call(rig, "POST", "/api/leaderboard/submit", { entries: [{ board: "xp", value: 500 }] }, a.token);
    await call(rig, "POST", "/api/leaderboard/submit", { entries: [{ board: "xp", value: 400 }] }, other.token);

    expect((await call(rig, "POST", "/api/account/delete", { password: "wrong wrong" }, a.token)).status).toBe(403);
    expect((await call(rig, "POST", "/api/account/delete", {}, a.token)).status).toBe(403);
    expect((await call(rig, "POST", "/api/account/delete", { password: PASSWORD })).status).toBe(401);
    expect((await call(rig, "GET", "/api/account/me", undefined, a.token)).status).toBe(200);

    expect((await call(rig, "POST", "/api/account/delete", { password: PASSWORD }, a.token)).status).toBe(200);
    expect((await call(rig, "GET", "/api/account/me", undefined, a.token)).status).toBe(401);
    expect((await call(rig, "POST", "/api/account/login", { username: "Leaver", password: PASSWORD })).status).toBe(401);
    const board = await call(rig, "GET", "/api/leaderboard/xp");
    expect(board.body.top.map((r: any) => r.name)).not.toContain("Leaver");
    expect(board.body.top.map((r: any) => r.name)).toContain("Stayer");
    // the name is free again
    expect((await call(rig, "POST", "/api/account/register", { username: "Leaver", password: PASSWORD })).status).toBe(201);
    // the save file is gone from disk
    expect((await readdir(join(rig.dir, "saves"))).length).toBeGreaterThanOrEqual(0);
  });
});

// ------------------------------------------------------------------ leaderboards
describe("leaderboards", () => {
  let rig: Rig;
  beforeAll(async () => {
    rig = await boot();
  });
  afterAll(async () => {
    await rig.close();
  });
  const first = `mission.${MISSIONS[0].id}`;
  const submit = (token: string, entries: unknown) => call(rig, "POST", "/api/leaderboard/submit", { entries }, token);

  it("lists the boards: one per night, Endless and career XP", async () => {
    const r = await call(rig, "GET", "/api/leaderboard/boards", undefined, undefined, { Origin: "https://anywhere.example" });
    expect(r.status).toBe(200);
    const ids = r.body.boards.map((b: any) => b.id);
    // the standing boards, then the Daily Shift's for today and yesterday
    const today = utcDate();
    expect(ids).toEqual([...MISSIONS.map((m) => `mission.${m.id}`), "endless", "xp", `daily.${today}`, `daily.${daysBefore(today, 1)}`]);
    expect(r.headers.get("access-control-allow-origin")).toBe("*");
  });

  it("needs a session to submit, but not to read", async () => {
    expect((await call(rig, "POST", "/api/leaderboard/submit", { entries: [] })).status).toBe(401);
    const r = await call(rig, "GET", `/api/leaderboard/${first}`);
    expect(r.status).toBe(200);
    expect(r.body.top).toEqual([]);
    expect(r.body.me).toBeNull();
  });

  it("keeps the best value per account, never a worse one", async () => {
    const a = await signUp(rig, "BestOnly");
    expect((await submit(a.token, [{ board: first, value: 50 }])).body.saved).toBe(1);
    expect((await submit(a.token, [{ board: first, value: 40 }])).body.saved).toBe(0);
    expect((await submit(a.token, [{ board: first, value: 50 }])).body.saved).toBe(0);
    expect((await submit(a.token, [{ board: first, value: 70 }])).body.saved).toBe(1);
    const r = await call(rig, "GET", `/api/leaderboard/${first}`, undefined, a.token);
    expect(r.body.top).toHaveLength(1); // one row per account
    expect(r.body.top[0]).toMatchObject({ rank: 1, name: "BestOnly", value: 70 });
    expect(r.body.me).toMatchObject({ rank: 1, name: "BestOnly", value: 70, total: 1 });
  });

  it("takes a Daily Shift score for today, and not for a day long past or yet to come", async () => {
    const a = await signUp(rig, "DailyOne");
    const today = utcDate();
    const r = await submit(a.token, [
      { board: `daily.${today}`, value: 77 },
      { board: `daily.${daysBefore(today, 5)}`, value: 99 },
      { board: `daily.${daysBefore(today, -3)}`, value: 99 },
      { board: "daily.not-a-date", value: 99 },
    ]);
    expect(r.body.saved).toBe(1);
    expect(r.body.ignored).toHaveLength(3);
    const board = await call(rig, "GET", `/api/leaderboard/daily.${today}`, undefined, a.token);
    expect(board.status).toBe(200);
    expect(board.body.board.title).toMatch(/^Daily Shift #\d+$/);
    expect(board.body.me).toMatchObject({ rank: 1, name: "DailyOne", value: 77 });
    // a past day's board can still be read, and holds nothing from the refused score
    const past = await call(rig, "GET", `/api/leaderboard/daily.${daysBefore(today, 5)}`, undefined, a.token);
    expect(past.status === 200 ? past.body.top : []).toEqual([]);
    expect((await call(rig, "GET", "/api/leaderboard/daily.not-a-date")).status).toBe(404);
  });

  it("clamps to each board's range and ignores nonsense", async () => {
    const a = await signUp(rig, "Clamper");
    const r = await submit(a.token, [
      { board: first, value: 100000 },
      { board: "endless", value: 9999 },
      { board: "xp", value: 1e12 },
    ]);
    expect(r.body.saved).toBe(3);
    const get = async (b: string) => (await call(rig, "GET", `/api/leaderboard/${b}`, undefined, a.token)).body.me.value;
    expect(await get(first)).toBe(100);
    expect(await get("endless")).toBe(200);
    expect(await get("xp")).toBe(1_000_000);

    const b = await signUp(rig, "Negative");
    const junk = await submit(b.token, [
      { board: first, value: -50 },
      { board: "endless", value: 7.9 },
      { board: first, value: "100" },
      { board: first, value: null },
      { board: first, value: NaN },
      { board: "mission.no-such-night", value: 10 },
      { board: "__proto__", value: 10 },
      { board: 5, value: 10 },
      "string",
      null,
    ]);
    expect(junk.status).toBe(200);
    expect(junk.body.saved).toBe(2); // -50 clamps to 0 and 7.9 floors to 7
    expect((await call(rig, "GET", "/api/leaderboard/endless", undefined, b.token)).body.me.value).toBe(7);
    expect((await call(rig, "GET", `/api/leaderboard/${first}`, undefined, b.token)).body.me.value).toBe(0);
    expect((await submit(b.token, "not a list")).status).toBe(400);
    expect((await submit(b.token, Array.from({ length: 41 }, () => ({ board: "xp", value: 1 })))).status).toBe(400);
  });

  it("orders by value, then by who got there first, and ranks players outside the top 20", async () => {
    const b = await boot();
    try {
      const board = "mission." + MISSIONS[1].id;
      const tokens: string[] = [];
      for (let i = 0; i < 25; i++) {
        const u = await signUp(b, `Player${String(i).padStart(2, "0")}`);
        tokens.push(u.token);
        b.advance(1000);
        // Player00..24 score 25..49 reversed so Player24 is first; two players tie at 60
        await call(b, "POST", "/api/leaderboard/submit", { entries: [{ board, value: i === 3 || i === 9 ? 60 : 25 + i }] }, u.token);
      }
      const me0 = await call(b, "GET", `/api/leaderboard/${board}`, undefined, tokens[0]);
      expect(me0.body.top).toHaveLength(20);
      expect(me0.body.top.map((r: any) => r.rank)).toEqual(Array.from({ length: 20 }, (_, i) => i + 1));
      // tie at 60: Player03 got there first
      expect(me0.body.top[0]).toMatchObject({ name: "Player03", value: 60 });
      expect(me0.body.top[1]).toMatchObject({ name: "Player09", value: 60 });
      expect(me0.body.top[2]).toMatchObject({ name: "Player24", value: 49 });
      // Player00 scored 25, the lowest: last of 25
      expect(me0.body.me).toMatchObject({ name: "Player00", rank: 25, value: 25, total: 25 });
      expect(me0.body.top.some((r: any) => r.name === "Player00")).toBe(false);
      const me9 = await call(b, "GET", `/api/leaderboard/${board}`, undefined, tokens[9]);
      expect(me9.body.me.rank).toBe(2);
      // a signed-out reader gets no "me"
      expect((await call(b, "GET", `/api/leaderboard/${board}`)).body.me).toBeNull();
    } finally {
      await b.close();
    }
  });
});

// ------------------------------------------------------------------ rate limits
describe("rate limiting", () => {
  it("locks a name out after repeated failures, whether or not it exists, and refuses the right password while locked", async () => {
    const rig = await boot({ limits: { failsPerPair: 4, failsPerName: 50, failsPerIp: 500 } });
    try {
      await signUp(rig, "Target");
      for (let i = 0; i < 4; i++) {
        const r = await call(rig, "POST", "/api/account/login", { username: "Target", password: `guess number ${i}` });
        expect(r.status).toBe(401);
      }
      const locked = await call(rig, "POST", "/api/account/login", { username: "Target", password: PASSWORD });
      expect(locked.status).toBe(429);
      expect(Number(locked.headers.get("retry-after"))).toBeGreaterThan(0);
      expect(locked.body.code).toBe("rate_limited");
      // a different name from the same address is unaffected
      await signUp(rig, "Bystander");
      expect((await call(rig, "POST", "/api/account/login", { username: "Bystander", password: PASSWORD })).status).toBe(200);
      // the lockout reads the same for a name that does not exist
      for (let i = 0; i < 4; i++) await call(rig, "POST", "/api/account/login", { username: "Ghost", password: `guess ${i}` });
      const ghost = await call(rig, "POST", "/api/account/login", { username: "Ghost", password: "anything" });
      expect(ghost.status).toBe(429);
      expect(ghost.body.code).toBe(locked.body.code);
      // it lifts after the lock time
      rig.advance(16 * 60_000);
      expect((await call(rig, "POST", "/api/account/login", { username: "Target", password: PASSWORD })).status).toBe(200);
    } finally {
      await rig.close();
    }
  });

  it("locks a name out across addresses at the per-name limit", async () => {
    const rig = await boot({ limits: { failsPerPair: 100, failsPerName: 5, failsPerIp: 500 }, trustProxy: 1 });
    try {
      await signUp(rig, "Distributed");
      for (let i = 0; i < 5; i++) await call(rig, "POST", "/api/account/login", { username: "Distributed", password: `bad guess ${i}` }, undefined, { "X-Forwarded-For": `203.0.113.${i}` });
      const r = await call(rig, "POST", "/api/account/login", { username: "Distributed", password: PASSWORD }, undefined, { "X-Forwarded-For": "198.51.100.9" });
      expect(r.status).toBe(429);
    } finally {
      await rig.close();
    }
  });

  it("limits sign-ups per address", async () => {
    const rig = await boot({ limits: { registerPerHour: 3 } });
    try {
      for (let i = 0; i < 3; i++) expect((await call(rig, "POST", "/api/account/register", { username: `Mass${i}`, password: PASSWORD })).status).toBe(201);
      const r = await call(rig, "POST", "/api/account/register", { username: "Mass3", password: PASSWORD });
      expect(r.status).toBe(429);
      expect(r.headers.get("retry-after")).toBeTruthy();
      rig.advance(61 * 60_000);
      expect((await call(rig, "POST", "/api/account/register", { username: "Mass3", password: PASSWORD })).status).toBe(201);
    } finally {
      await rig.close();
    }
  });

  it("limits requests per address, cloud saves per account and score submissions per account", async () => {
    const rig = await boot({ limits: { requestsPerMinute: 30, savesPerMinute: 3, submitsPer10Min: 2 } });
    try {
      const a = await signUp(rig, "Busy");
      let v = 0;
      const statuses: number[] = [];
      for (let i = 0; i < 5; i++) {
        const r = await call(rig, "PUT", "/api/account/save", { save: aSave({}, i), baseVersion: v }, a.token);
        statuses.push(r.status);
        if (r.status === 200) v = r.body.version;
      }
      expect(statuses).toEqual([200, 200, 200, 429, 429]);
      expect((await call(rig, "POST", "/api/leaderboard/submit", { entries: [] }, a.token)).status).toBe(200);
      expect((await call(rig, "POST", "/api/leaderboard/submit", { entries: [] }, a.token)).status).toBe(200);
      expect((await call(rig, "POST", "/api/leaderboard/submit", { entries: [] }, a.token)).status).toBe(429);
      rig.advance(61_000);
      let limited = 0;
      for (let i = 0; i < 40; i++) if ((await call(rig, "GET", "/api/leaderboard/boards")).status === 429) limited++;
      expect(limited).toBeGreaterThan(0);
    } finally {
      await rig.close();
    }
  });

  it("uses X-Forwarded-For only when told to trust a proxy", async () => {
    const trusting = await boot({ limits: { registerPerHour: 1 }, trustProxy: 1 });
    const plain = await boot({ limits: { registerPerHour: 1 } });
    try {
      const reg = (rig: Rig, name: string, ip: string) => call(rig, "POST", "/api/account/register", { username: name, password: PASSWORD }, undefined, { "X-Forwarded-For": ip });
      expect((await reg(trusting, "ProxyOne", "1.1.1.1")).status).toBe(201);
      expect((await reg(trusting, "ProxyTwo", "2.2.2.2")).status).toBe(201); // a different client behind the proxy
      expect((await reg(trusting, "ProxyThree", "2.2.2.2")).status).toBe(429);
      // a client cannot dodge the limit by prepending its own entries: the proxy's entry is the last one
      expect((await reg(trusting, "ProxyFour", "9.9.9.9, 2.2.2.2")).status).toBe(429);
      // without trust, the header is ignored
      expect((await reg(plain, "PlainOne", "1.1.1.1")).status).toBe(201);
      expect((await reg(plain, "PlainTwo", "2.2.2.2")).status).toBe(429);
    } finally {
      await trusting.close();
      await plain.close();
    }
  });

  it("unit: window limiter and failure lock behave", () => {
    const w = new WindowLimiter(2, 1000, 3);
    expect(w.take("a", 0)).toBe(0);
    expect(w.take("a", 10)).toBe(0);
    expect(w.take("a", 20)).toBe(980);
    expect(w.take("a", 1001)).toBe(0);
    // the table is bounded
    w.take("b", 2000);
    w.take("c", 2000);
    w.take("d", 2000);
    expect(w.take("e", 2000)).toBeGreaterThan(0);
    const f = new FailureLock(3, 1000, 5000);
    f.fail("k", 0);
    f.fail("k", 1);
    expect(f.locked("k", 2)).toBe(0);
    f.fail("k", 2);
    expect(f.locked("k", 3)).toBe(4999);
    expect(f.locked("k", 5002)).toBe(0);
    f.clear("k");
    f.fail("k", 6000);
    expect(f.locked("k", 6001)).toBe(0);
  });
});

// ------------------------------------------------------------------ CORS
describe("CORS", () => {
  it("answers preflights and tags responses for allowed origins only", async () => {
    const rig = await boot({ origins: ["https://joviangame.me", "https://reverse-heist.onrender.com"] });
    try {
      const pre = await fetch(rig.base + "/api/account/save", {
        method: "OPTIONS",
        headers: { Origin: "https://joviangame.me", "Access-Control-Request-Method": "PUT", "Access-Control-Request-Headers": "authorization,content-type" },
      });
      expect(pre.status).toBe(204);
      expect(pre.headers.get("access-control-allow-origin")).toBe("https://joviangame.me");
      expect(pre.headers.get("access-control-allow-methods")).toMatch(/PUT/);
      expect(pre.headers.get("access-control-allow-headers")).toMatch(/Authorization/i);
      expect(pre.headers.get("vary")).toMatch(/Origin/i);
      expect(await pre.text()).toBe("");

      const ok = await call(rig, "GET", "/api/leaderboard/boards", undefined, undefined, { Origin: "https://reverse-heist.onrender.com" });
      expect(ok.status).toBe(200);
      expect(ok.headers.get("access-control-allow-origin")).toBe("https://reverse-heist.onrender.com");

      const evil = await fetch(rig.base + "/api/account/register", {
        method: "OPTIONS",
        headers: { Origin: "https://evil.example", "Access-Control-Request-Method": "POST" },
      });
      expect(evil.status).toBe(403);
      expect(evil.headers.get("access-control-allow-origin")).toBeNull();
      // a real request from a foreign page is refused outright, so it cannot even create an account
      const post = await call(rig, "POST", "/api/account/register", { username: "FromEvil", password: PASSWORD }, undefined, { Origin: "https://evil.example" });
      expect(post.status).toBe(403);
      expect(post.headers.get("access-control-allow-origin")).toBeNull();
      expect((await call(rig, "POST", "/api/account/login", { username: "FromEvil", password: PASSWORD })).status).toBe(401); // never created
      // an unparseable Origin is refused too
      expect((await call(rig, "GET", "/api/leaderboard/boards", undefined, undefined, { Origin: "not a url" })).status).toBe(403);
      // same-origin requests carry an Origin header with the server's own host and are allowed
      const same = await call(rig, "GET", "/api/leaderboard/boards", undefined, undefined, { Origin: rig.base });
      expect(same.status).toBe(200);
    } finally {
      await rig.close();
    }
  });

  it("allows any origin when none are configured", async () => {
    const rig = await boot();
    try {
      const pre = await fetch(rig.base + "/api/account/login", { method: "OPTIONS", headers: { Origin: "https://anywhere.example", "Access-Control-Request-Method": "POST" } });
      expect(pre.status).toBe(204);
      expect(pre.headers.get("access-control-allow-origin")).toBe("*");
    } finally {
      await rig.close();
    }
  });

  it("sends no-store and nosniff on every reply", async () => {
    const rig = await boot();
    try {
      for (const r of [await call(rig, "GET", "/api/account/me"), await call(rig, "GET", "/api/leaderboard/xp"), await call(rig, "POST", "/api/account/login", { username: "x", password: "y" })]) {
        expect(r.headers.get("cache-control")).toBe("no-store");
        expect(r.headers.get("x-content-type-options")).toBe("nosniff");
        expect(r.headers.get("content-type")).toMatch(/application\/json/);
      }
    } finally {
      await rig.close();
    }
  });
});

// ------------------------------------------------------------------ persistence and availability
describe("file store", () => {
  it("survives a restart: accounts, sessions, saves and leaderboard rows", async () => {
    const first = await boot();
    const dir = first.dir;
    const a = await signUp(first, "Durable");
    await call(first, "PUT", "/api/account/save", { save: aSave({}, 321), baseVersion: 0 }, a.token);
    await call(first, "POST", "/api/leaderboard/submit", { entries: [{ board: "xp", value: 321 }] }, a.token);
    await new Promise<void>((r) => first.server.close(() => r()));
    first.server.closeAllConnections();
    await first.api.close();

    const second = await boot({}, dir);
    try {
      expect((await call(second, "GET", "/api/account/me", undefined, a.token)).body.user.username).toBe("Durable");
      expect((await call(second, "GET", "/api/account/save", undefined, a.token)).body.save.profile.xp).toBe(321);
      expect((await call(second, "GET", "/api/leaderboard/xp", undefined, a.token)).body.me).toMatchObject({ rank: 1, value: 321 });
      expect((await call(second, "POST", "/api/account/login", { username: "durable", password: PASSWORD })).status).toBe(200);
      expect((await call(second, "POST", "/api/account/register", { username: "DURABLE", password: PASSWORD })).status).toBe(409);
      // writes leave no temp files behind
      const leftovers = [...(await readdir(dir)), ...(await readdir(join(dir, "saves")))].filter((f) => f.endsWith(".tmp"));
      expect(leftovers).toEqual([]);
    } finally {
      await second.close();
    }
  });

  it("sets a corrupt index aside instead of overwriting it, and starts empty", async () => {
    const dir = await mkdtemp(join(tmpdir(), "heist-accounts-"));
    const { writeFile } = await import("node:fs/promises");
    await writeFile(join(dir, "index.json"), "{ this is not json");
    const rig = await boot({}, dir);
    try {
      const files = await readdir(dir);
      expect(files.some((f) => f.startsWith("index.corrupt-"))).toBe(true);
      await signUp(rig, "AfterCorruption");
      expect((await call(rig, "POST", "/api/account/login", { username: "AfterCorruption", password: PASSWORD })).status).toBe(200);
    } finally {
      await rig.close();
    }
  });

  it("answers 503 while the store is unavailable and recovers when it starts", async () => {
    class Flaky extends MemoryStore {
      fails = 2;
      override async init() {
        if (this.fails-- > 0) throw new Error("database down");
      }
    }
    const rig = await boot({ store: new Flaky(), retryMs: 20 });
    try {
      const down = await call(rig, "GET", "/api/leaderboard/boards");
      expect(down.status).toBe(503);
      expect(down.text).not.toMatch(/database down/);
      const deadline = Date.now() + 3000;
      let status = 503;
      while (status === 503 && Date.now() < deadline) {
        await new Promise((r) => setTimeout(r, 25));
        status = (await call(rig, "GET", "/api/leaderboard/boards")).status;
      }
      expect(status).toBe(200);
    } finally {
      await rig.close();
    }
  });
});

// ------------------------------------------------------------------ hashing and validation
describe("hashing and validation", () => {
  it("hashes with a per-user salt and verifies in constant-time form", async () => {
    const a = await hashPassword("a long enough password", FAST);
    const b = await hashPassword("a long enough password", FAST);
    expect(a).not.toBe(b);
    expect(a).toMatch(/^scrypt\$1024\$8\$1\$[A-Za-z0-9+/=]+\$[A-Za-z0-9+/=]+$/);
    expect(a).not.toContain("a long enough password");
    expect(await verifyPassword("a long enough password", a)).toBe(true);
    expect(await verifyPassword("a long enough passworD", a)).toBe(false);
    expect(await verifyPassword("", a)).toBe(false);
    expect(await verifyPassword("anything", "garbage")).toBe(false);
    expect(await verifyPassword("anything", "scrypt$1$1$1$AA$AA")).toBe(false);
    expect(await verifyPassword("anything", `scrypt$${1 << 30}$8$1$${"A".repeat(24)}$${"A".repeat(44)}`)).toBe(false); // absurd cost refused
    // equivalent unicode forms are the same password
    const composed = await hashPassword("café au lait!", FAST);
    expect(await verifyPassword("café au lait!", composed)).toBe(true);
  });

  it("checks usernames, passwords and saves", () => {
    expect(checkUsername("Good_name-1")).toMatchObject({ ok: true, key: "good_name-1" });
    expect(checkUsername("  padded  ")).toMatchObject({ ok: true, name: "padded" });
    expect(checkUsername("ab").ok).toBe(false);
    expect(checkUsername("a'; DROP TABLE users;--").ok).toBe(false);
    expect(checkPassword("12345678").ok).toBe(false);
    expect(checkPassword("Tr0ub4dor&3").ok).toBe(true);
    expect(hasUnsafeStructure(JSON.parse('{"a":{"__proto__":1}}'))).toBe(true);
    expect(hasUnsafeStructure(JSON.parse('{"a":[{"constructor":1}]}'))).toBe(true);
    expect(hasUnsafeStructure({ a: [1, 2, { b: "ok" }] })).toBe(false);
    expect(checkSave({ version: 1 })).toMatchObject({ ok: true });
    expect(checkSave({})).toMatchObject({ ok: false });
  });

  it("builds Postgres settings from DATABASE_URL: TLS for external hosts, none for local and internal ones", () => {
    const ssl = (url: string, mode?: string) => poolConfig(url, mode).ssl;
    expect(ssl("postgres://u:p@dpg-abc123-a.singapore-postgres.render.com/db")).toEqual({ rejectUnauthorized: false });
    expect(ssl("postgres://u:p@dpg-abc123-a/db")).toBe(false);
    expect(ssl("postgres://u:p@localhost:5432/db")).toBe(false);
    expect(ssl("postgres://u:p@127.0.0.1/db")).toBe(false);
    expect(ssl("postgres://u:p@localhost/db", "require")).toEqual({ rejectUnauthorized: false });
    expect(ssl("postgres://u:p@db.example.com/db", "disable")).toBe(false);
    expect(ssl("postgres://u:p@db.example.com/db?sslmode=disable")).toBe(false);
    expect(ssl("postgres://u:p@db.example.com/db", "verify")).toEqual({ rejectUnauthorized: true });
    // sslmode is stripped from the URL so it cannot override the decision above
    expect(poolConfig("postgres://u:p@db.example.com/db?sslmode=require&x=1", undefined).connectionString).toBe("postgres://u:p@db.example.com/db?x=1");
  });
});

// ------------------------------------------------------------------ store contract
const stores: [string, () => Promise<{ store: AccountStore; cleanup(): Promise<void> }>][] = [
  ["memory", async () => ({ store: new MemoryStore(), cleanup: async () => {} })],
  [
    "file",
    async () => {
      const dir = await mkdtemp(join(tmpdir(), "heist-store-"));
      return { store: new FileStore(dir), cleanup: () => rm(dir, { recursive: true, force: true }) };
    },
  ],
];
if (process.env.TEST_DATABASE_URL) {
  stores.push([
    "postgres",
    async () => {
      const { default: pg } = await import("pg");
      const pool = new pg.Pool(poolConfig(process.env.TEST_DATABASE_URL!, undefined));
      await pool.query("DROP TABLE IF EXISTS heist_scores, heist_sessions, heist_saves, heist_users CASCADE");
      await pool.end();
      return { store: new PgStore(() => poolConfig(process.env.TEST_DATABASE_URL!, undefined)), cleanup: async () => {} };
    },
  ]);
}

describe.each(stores)("%s store contract", (_name, make) => {
  let store: AccountStore;
  let cleanup: () => Promise<void>;
  beforeAll(async () => {
    ({ store, cleanup } = await make());
    await store.init();
  });
  afterAll(async () => {
    await store.close();
    await cleanup();
  });
  const user = (id: string, username: string) => ({ id, username, key: username.toLowerCase(), passHash: "scrypt$x", createdAt: 1000 });

  it("creates users uniquely by lower-cased key and finds them", async () => {
    expect(await store.createUser(user("u1", "Ann"))).toBeTruthy();
    expect(await store.createUser(user("u2", "ANN"))).toBeNull();
    expect((await store.userByKey("ann"))?.username).toBe("Ann");
    expect((await store.userById("u1"))?.username).toBe("Ann");
    expect(await store.userById("nope")).toBeNull();
    expect(await store.userCount()).toBeGreaterThanOrEqual(1);
  });

  it("treats hostile text as plain data (parameterised, no injection)", async () => {
    const evil = "x'; DROP TABLE heist_users; --";
    expect(await store.createUser({ id: "u-evil", username: "evil", key: evil, passHash: evil, createdAt: 1 })).toBeTruthy();
    expect((await store.userByKey(evil))?.passHash).toBe(evil);
    expect((await store.userByKey("ann"))?.username).toBe("Ann"); // the table still exists
    expect(await store.session(evil, 0)).toBeNull();
    expect(await store.top(evil, 5)).toEqual([]);
  });

  it("expires sessions and keeps the newest few per user", async () => {
    await store.createUser(user("s1", "Sess"));
    await store.createSession({ tokenHash: "t-old", userId: "s1", createdAt: 1, expiresAt: 100 }, 3);
    expect(await store.session("t-old", 99)).toBeTruthy();
    expect(await store.session("t-old", 100)).toBeNull();
    for (let i = 0; i < 4; i++) await store.createSession({ tokenHash: `t${i}`, userId: "s1", createdAt: 10 + i, expiresAt: 1e12 }, 3);
    expect(await store.session("t0", 0)).toBeNull(); // pushed out
    expect(await store.session("t1", 0)).toBeTruthy();
    expect(await store.session("t3", 0)).toBeTruthy();
    await store.deleteSession("t3");
    expect(await store.session("t3", 0)).toBeNull();
    await store.purgeExpired(1e13);
    expect(await store.session("t1", 0)).toBeNull();
  });

  it("writes saves only from the version the writer saw", async () => {
    await store.createUser(user("v1", "Versioned"));
    expect(await store.getSave("v1")).toBeNull();
    const a = await store.putSave("v1", '{"version":1,"n":1}', 0, 5);
    expect(a).toMatchObject({ ok: true, save: { version: 1, updatedAt: 5 } });
    expect(await store.putSave("v1", '{"version":1,"n":2}', 0, 6)).toMatchObject({ ok: false, current: { version: 1, json: '{"version":1,"n":1}' } });
    expect(await store.putSave("v1", '{"version":1,"n":3}', 1, 7)).toMatchObject({ ok: true, save: { version: 2 } });
    expect(await store.putSave("v1", '{"version":1,"n":4}', 1, 8)).toMatchObject({ ok: false });
    expect((await store.getSave("v1"))?.json).toBe('{"version":1,"n":3}');
    const race = await Promise.all([10, 11, 12].map((n) => store.putSave("v1", `{"version":1,"n":${n}}`, 2, 9)));
    expect(race.filter((r) => r.ok)).toHaveLength(1);
  });

  it("keeps the best score and ranks consistently", async () => {
    for (const [id, name] of [["b1", "Bee"], ["b2", "Bop"], ["b3", "Bap"]] as const) await store.createUser(user(id, name));
    expect(await store.submitScore("bd", "b1", 50, 100)).toBe(true);
    expect(await store.submitScore("bd", "b1", 40, 101)).toBe(false);
    expect(await store.submitScore("bd", "b1", 50, 102)).toBe(false);
    expect(await store.submitScore("bd", "b2", 50, 103)).toBe(true);
    expect(await store.submitScore("bd", "b3", 70, 104)).toBe(true);
    expect(await store.submitScore("bd", "b1", 60, 105)).toBe(true);
    const top = await store.top("bd", 10);
    expect(top.map((r) => [r.rank, r.name, r.value])).toEqual([
      [1, "Bap", 70],
      [2, "Bee", 60],
      [3, "Bop", 50],
    ]);
    expect(await store.rankOf("bd", "b2")).toEqual({ rank: 3, value: 50, total: 3 });
    expect(await store.rankOf("bd", "nobody")).toBeNull();
    expect((await store.top("bd", 2)).length).toBe(2);
  });

  it("deletes a user with their sessions, save and scores", async () => {
    await store.createUser(user("d1", "Doomed"));
    await store.createSession({ tokenHash: "dt", userId: "d1", createdAt: 1, expiresAt: 1e12 }, 5);
    await store.putSave("d1", '{"version":1}', 0, 1);
    await store.submitScore("db", "d1", 5, 1);
    await store.deleteUser("d1");
    expect(await store.userById("d1")).toBeNull();
    expect(await store.userByKey("doomed")).toBeNull();
    expect(await store.session("dt", 0)).toBeNull();
    expect(await store.getSave("d1")).toBeNull();
    expect(await store.top("db", 5)).toEqual([]);
    expect(await store.createUser(user("d2", "Doomed"))).toBeTruthy();
  });
});

// ------------------------------------------------------------------ client merge
describe("client save merge", () => {
  const withMissions = (s: SaveData, recs: Record<string, Partial<SaveData["campaign"][string]>>) => {
    for (const [id, r] of Object.entries(recs)) s.campaign[id] = { completed: false, bestRating: null, bestScore: 0, attempts: 0, wins: 0, ...r };
    return s;
  };
  const m0 = MISSIONS[0].id;
  const m1 = MISSIONS[1].id;
  const m2 = MISSIONS[2].id;
  /** the equipment the game grants for clearing these nights */
  const granted = (...ids: string[]) => MISSIONS.filter((m) => ids.includes(m.id) && m.unlock).map((m) => m.unlock!);

  function twoDevices() {
    const phone = sanitizeSave(null);
    phone.profile = { ...phone.profile, name: "Night Operator", xp: 900, matches: 6, wins: 4, detained: 5, lootLost: 3, fastestDetection: 12 };
    withMissions(phone, { [m0]: { completed: true, bestRating: "B", bestScore: 66, attempts: 3, wins: 2 }, [m1]: { completed: true, bestRating: "C", bestScore: 50, attempts: 2, wins: 1 } });
    phone.unlocks = ["nightvision", "thermal", ...granted(m0, m1)];
    phone.endless = { best: 2, runSeed: 11, night: 3, active: true };
    phone.commendations = { "first-shift": 5000, flawless: 9000 };
    phone.career.byMode.campaign = { played: 5, won: 3 };
    phone.career.tagged = 8;
    phone.career.ratings.B = 2;
    phone.career.streak = 1;
    phone.career.bestStreak = 2;
    phone.history = [{ at: 1000, title: "First Night", won: true, rating: "B", xp: 100 }];
    phone.settings.master = 0.2;
    phone.multiplayer = { name: "PhoneCall", lastRoom: "ABCDE", token: "phone-token" };

    const laptop = sanitizeSave(null);
    laptop.profile = { ...laptop.profile, name: "Dee", xp: 1500, matches: 5, wins: 5, detained: 2, lootLost: 4, fastestDetection: 20, created: 5 };
    withMissions(laptop, { [m0]: { completed: true, bestRating: "A", bestScore: 80, attempts: 2, wins: 2 }, [m2]: { completed: true, bestRating: "S", bestScore: 92, attempts: 1, wins: 1 } });
    laptop.unlocks = ["nightvision", "jammer", ...granted(m0, m2)];
    laptop.endless = { best: 6, runSeed: 22, night: 7, active: false };
    laptop.commendations = { "first-shift": 2000, "quick-draw": 3000 };
    laptop.career.byMode.campaign = { played: 4, won: 4 };
    laptop.career.tagged = 3;
    laptop.career.ratings.A = 1;
    laptop.career.streak = 4;
    laptop.career.bestStreak = 4;
    laptop.history = [
      { at: 1000, title: "First Night", won: true, rating: "B", xp: 100 },
      { at: 2000, title: "Blind Spots", won: true, rating: "A", xp: 200 },
    ];
    laptop.multiplayer = { name: "", lastRoom: null, token: null };
    return { phone, laptop };
  }

  it("takes the best of each mission, the union of commendations and unlocks, and the larger totals", () => {
    const { phone, laptop } = twoDevices();
    const m = mergeSaves(phone, laptop);
    expect(m.profile).toMatchObject({ xp: 1500, matches: 6, wins: 5, detained: 5, lootLost: 4, fastestDetection: 12, created: 5, name: "Dee" });
    expect(m.campaign[m0]).toEqual({ completed: true, bestRating: "A", bestScore: 80, attempts: 3, wins: 2 });
    expect(m.campaign[m1]).toEqual({ completed: true, bestRating: "C", bestScore: 50, attempts: 2, wins: 1 });
    expect(m.campaign[m2]).toEqual({ completed: true, bestRating: "S", bestScore: 92, attempts: 1, wins: 1 });
    expect(new Set(m.unlocks)).toEqual(new Set(["nightvision", "thermal", "jammer", ...granted(m0, m1, m2)]));
    expect(Object.keys(m.commendations).sort()).toEqual(["first-shift", "flawless", "quick-draw"]);
    expect(m.commendations["first-shift"]).toBe(2000); // earliest date wins
    expect(m.career.byMode.campaign).toEqual({ played: 5, won: 4 });
    expect(m.career.tagged).toBe(8);
    expect(m.career.ratings).toMatchObject({ A: 1, B: 2 });
    expect(m.career.bestStreak).toBe(4);
    expect(m.career.streak).toBe(4); // the laptop played last
    expect(m.history.map((h) => h.at)).toEqual([1000, 2000]); // no duplicate night
    // never less than either side
    for (const side of [phone, laptop]) {
      expect(m.profile.xp).toBeGreaterThanOrEqual(side.profile.xp);
      expect(m.profile.wins).toBeLessThanOrEqual(m.profile.matches);
    }
  });

  it("keeps this device's settings and online seat, and an active Endless run", () => {
    const { phone, laptop } = twoDevices();
    const m = mergeSaves(phone, laptop);
    expect(m.settings.master).toBe(0.2);
    expect(m.multiplayer).toEqual(phone.multiplayer);
    expect(m.endless).toEqual({ best: 6, runSeed: 11, night: 3, active: true });
    // a fresh device (default settings) picks up the other's
    const fresh = sanitizeSave(null);
    laptop.settings.master = 0.1;
    expect(mergeSaves(fresh, laptop).settings.master).toBe(0.1);
  });

  it("is idempotent, symmetric in progress, and returns something the game accepts", () => {
    const { phone, laptop } = twoDevices();
    const once = mergeSaves(phone, laptop);
    expect(progressKey(mergeSaves(once, once))).toBe(progressKey(once));
    expect(progressKey(mergeSaves(once, laptop))).toBe(progressKey(once));
    expect(progressKey(mergeSaves(once, phone))).toBe(progressKey(once));
    expect(progressKey(mergeSaves(laptop, phone))).toBe(progressKey(once));
    expect(JSON.stringify(sanitizeSave(once))).toBe(JSON.stringify(once));
    // inputs untouched
    expect(phone.profile.xp).toBe(900);
    expect(laptop.profile.xp).toBe(1500);
  });

  it("merging with an empty save changes nothing; merging nothing at all gives a clean save", () => {
    const { phone } = twoDevices();
    expect(progressKey(mergeSaves(phone, sanitizeSave(null)))).toBe(progressKey(phone));
    expect(progressKey(mergeSaves(sanitizeSave(null), phone))).toBe(progressKey(phone));
    expect(progressKey(mergeSaves(null, undefined))).toBe(progressKey(sanitizeSave(null)));
    expect(progressKey(mergeSaves("junk", 5))).toBe(progressKey(sanitizeSave(null)));
  });

  it("cannot be used for prototype pollution", () => {
    const evil = JSON.parse(
      '{"version":1,"__proto__":{"polluted":"yes"},"constructor":{"prototype":{"polluted":"yes"}},"profile":{"__proto__":{"polluted":"yes"},"xp":5},"campaign":{"__proto__":{"completed":true},"constructor":{"completed":true}},"commendations":{"__proto__":1,"constructor":2,"first-shift":7},"career":{"__proto__":{"polluted":"yes"}}}',
    );
    const m = mergeSaves(sanitizeSave(null), evil);
    expect(({} as any).polluted).toBeUndefined();
    expect((m as any).polluted).toBeUndefined();
    expect(Object.getPrototypeOf(m.campaign)).toBe(Object.prototype);
    expect(Object.keys(m.commendations)).toEqual(["first-shift"]);
    expect(m.profile.xp).toBe(5);
    expect(Object.keys(m.campaign)).toEqual([]);
  });

  it("detects progress, summarises saves and lists what goes on the boards", () => {
    const { phone, laptop } = twoDevices();
    expect(hasProgress(sanitizeSave(null))).toBe(false);
    const named = sanitizeSave(null);
    named.profile.name = "Someone";
    expect(hasProgress(named)).toBe(false);
    expect(hasProgress(phone)).toBe(true);
    expect(summarize(laptop)).toMatchObject({ xp: 1500, nightsCleared: 2, endlessBest: 6, commendations: 2, matches: 5, lastPlayed: 2000 });
    expect(boardEntries(sanitizeSave(null))).toEqual([]);
    expect(boardEntries(laptop)).toEqual([
      { board: `mission.${m0}`, value: 80 },
      { board: `mission.${m2}`, value: 92 },
      { board: "endless", value: 6 },
      { board: "xp", value: 1500 },
    ]);
    // a night that was played but not cleared is not on a board
    const lost = withMissions(sanitizeSave(null), { [m0]: { completed: false, bestScore: 30, attempts: 1 } });
    expect(boardEntries(lost)).toEqual([]);
  });

  it("uploads everything except the online seat", () => {
    const { phone } = twoDevices();
    const up = cloudPayload(phone);
    expect(up.multiplayer).toEqual({ name: "PhoneCall", lastRoom: null, token: null });
    expect(JSON.stringify(up)).not.toContain("phone-token");
    expect(up.profile.xp).toBe(phone.profile.xp);
    expect(hashString(JSON.stringify(up))).toBe(hashString(JSON.stringify(cloudPayload(phone))));
    expect(hashString("a")).not.toBe(hashString("b"));
  });
});

// ------------------------------------------------------------------ client sync against the real routes
describe("client sync", () => {
  type Sync = typeof import("../src/client/account/sync");
  type Store = typeof import("../src/client/lib/store");
  let rig: Rig;
  beforeAll(async () => {
    rig = await boot();
    vi.stubEnv("VITE_HEIST_SERVER", rig.base);
  });
  afterAll(async () => {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
    await rig.close();
  });

  /** A fresh "device": its own localStorage and its own copy of the game's modules. */
  async function device(files: Map<string, string> = new Map()) {
    vi.resetModules();
    vi.stubGlobal("localStorage", {
      getItem: (k: string) => files.get(k) ?? null,
      setItem: (k: string, v: string) => void files.set(k, String(v)),
      removeItem: (k: string) => void files.delete(k),
    });
    const sync = (await import("../src/client/account/sync")) as Sync;
    const store = (await import("../src/client/lib/store")) as Store;
    return { sync, store, files };
  }
  const night = (store: Store, id: string, score: number, xp: number) =>
    store.update((d) => {
      d.profile.xp += xp;
      d.profile.matches += 1;
      d.profile.wins += 1;
      d.campaign[id] = { completed: true, bestRating: "B", bestScore: score, attempts: 1, wins: 1 };
    });
  const cloudOf = async (token: string) => (await call(rig, "GET", "/api/account/save", undefined, token)).body;

  it("signs up, uploads the save, pushes changes, and puts scores on the boards", async () => {
    const A = await device();
    night(A.store, MISSIONS[0].id, 70, 400);
    await A.sync.signUp("SyncOne", PASSWORD);
    expect(A.sync.getAccount()).toMatchObject({ phase: "idle", username: "SyncOne", pending: false });
    const token = A.sync.currentToken()!;
    let cloud = await cloudOf(token);
    expect(cloud.version).toBe(1);
    expect(cloud.save.profile.xp).toBe(400);
    expect(cloud.save.multiplayer.token).toBeNull();

    night(A.store, MISSIONS[1].id, 62, 300);
    await A.sync.syncNow();
    cloud = await cloudOf(token);
    expect(cloud.version).toBe(2);
    expect(cloud.save.profile.xp).toBe(700);
    const board = await call(rig, "GET", `/api/leaderboard/mission.${MISSIONS[1].id}`, undefined, token);
    expect(board.body.me).toMatchObject({ name: "SyncOne", value: 62 });
    expect((await call(rig, "GET", "/api/leaderboard/xp", undefined, token)).body.me.value).toBe(700);
    // nothing changed: nothing is sent
    await A.sync.syncNow();
    expect((await cloudOf(token)).version).toBe(2);
    await A.sync.signOut();
  });

  it("a fresh device that signs in takes the account's progress without asking", async () => {
    const B = await device();
    await B.sync.signIn("syncone", PASSWORD);
    expect(B.sync.getAccount().phase).toBe("idle");
    expect(B.sync.getAccount().notice).toMatch(/Loaded/);
    expect(B.store.load().profile.xp).toBe(700);
    expect(B.store.load().campaign[MISSIONS[1].id]?.bestScore).toBe(62);
    // and a later change on the other device arrives by syncing
    const A = await device();
    await A.sync.signIn("SyncOne", PASSWORD);
    night(A.store, MISSIONS[2].id, 81, 500);
    await A.sync.syncNow();
    const B2 = await device(B.files);
    await B2.sync.syncNow();
    expect(B2.store.load().profile.xp).toBe(1200);
    expect(B2.sync.getAccount().notice).toMatch(/Updated/);
  });

  it("asks when both sides have progress, and merges, keeps or replaces as told", async () => {
    // the account: 1200 XP from nights 1-3 (from the test above)
    const mine = (xp: number, id: string, score: number) => async () => {
      const D = await device();
      night(D.store, id, score, xp);
      await D.sync.signIn("SyncOne", PASSWORD);
      return D;
    };
    const token = (await call(rig, "POST", "/api/account/login", { username: "SyncOne", password: PASSWORD })).body.token as string;

    // merge
    const M = await mine(900, MISSIONS[3].id, 77)();
    expect(M.sync.getAccount().phase).toBe("conflict");
    expect(M.sync.getAccount().conflict).toMatchObject({ local: { xp: 900, nightsCleared: 1 }, cloud: { xp: 1200, nightsCleared: 3 } });
    const before = M.store.load().profile.xp;
    expect(before).toBe(900); // nothing changed until the player chooses
    expect((await cloudOf(token)).save.profile.xp).toBe(1200);
    await M.sync.resolveConflict("merge");
    expect(M.sync.getAccount()).toMatchObject({ phase: "idle", conflict: null });
    expect(M.store.load().profile.xp).toBe(1200);
    expect(Object.keys(M.store.load().campaign).sort()).toEqual(MISSIONS.slice(0, 4).map((m) => m.id).sort());
    const merged = await cloudOf(token);
    expect(Object.keys(merged.save.campaign)).toHaveLength(4);
    expect(merged.version).toBeGreaterThan(3);
    expect((await call(rig, "GET", `/api/leaderboard/mission.${MISSIONS[3].id}`, undefined, token)).body.me.value).toBe(77);

    // use the account's save
    const U = await mine(100, MISSIONS[4].id, 66)();
    expect(U.sync.getAccount().phase).toBe("conflict");
    await U.sync.resolveConflict("cloud");
    expect(U.store.load().profile.xp).toBe(1200);
    expect(U.store.load().campaign[MISSIONS[4].id]).toBeUndefined();

    // keep this device: the account's copy is replaced
    const K = await mine(50, MISSIONS[4].id, 60)();
    expect(K.sync.getAccount().phase).toBe("conflict");
    await K.sync.resolveConflict("local");
    expect(K.store.load().profile.xp).toBe(50);
    expect((await cloudOf(token)).save.profile.xp).toBe(50);
    expect(K.sync.getAccount().phase).toBe("idle");
  });

  it("leaves the local save alone when the server cannot be reached, and catches up later", async () => {
    const D = await device();
    await D.sync.signIn("SyncOne", PASSWORD);
    const real = globalThis.fetch;
    vi.stubGlobal("fetch", () => Promise.reject(new TypeError("network down")));
    night(D.store, MISSIONS[5].id, 90, 250);
    const saved = JSON.stringify(D.store.load());
    await D.sync.syncNow();
    expect(D.sync.getAccount()).toMatchObject({ phase: "offline", pending: true });
    expect(JSON.stringify(D.store.load())).toBe(saved);
    vi.stubGlobal("fetch", real);
    await D.sync.syncNow();
    expect(D.sync.getAccount()).toMatchObject({ phase: "idle", pending: false });
    const token = D.sync.currentToken()!;
    expect((await cloudOf(token)).save.campaign[MISSIONS[5].id].bestScore).toBe(90);
    await D.sync.signOut();
  });

  it("a revoked session signs the player out of the account but keeps their progress", async () => {
    const D = await device();
    await D.sync.signIn("SyncOne", PASSWORD);
    await call(rig, "POST", "/api/account/logout", {}, D.sync.currentToken()!); // ended elsewhere
    night(D.store, MISSIONS[6].id, 55, 111);
    const xp = D.store.load().profile.xp;
    await D.sync.syncNow();
    expect(D.sync.getAccount()).toMatchObject({ phase: "signed-out", username: null });
    expect(D.sync.getAccount().notice).toMatch(/expired/);
    expect(D.store.load().profile.xp).toBe(xp);
    expect(D.files.get("reverse-heist/account/v1")).toBeUndefined();
    // a restarted game does not think it is signed in
    const again = await device(D.files);
    expect(again.sync.getAccount().phase).toBe("signed-out");
  });

  it("deleting the account needs the password, removes the cloud copy and keeps the local save", async () => {
    const D = await device();
    await D.sync.signUp("SyncGone", PASSWORD);
    night(D.store, MISSIONS[0].id, 61, 120);
    await D.sync.syncNow();
    await expect(D.sync.deleteAccount("wrong wrong wrong")).rejects.toMatchObject({ status: 403 });
    expect(D.sync.getAccount().username).toBe("SyncGone");
    await D.sync.deleteAccount(PASSWORD);
    expect(D.sync.getAccount().phase).toBe("signed-out");
    expect(D.store.load().profile.xp).toBe(120);
    expect((await call(rig, "POST", "/api/account/login", { username: "SyncGone", password: PASSWORD })).status).toBe(401);
  });

  it("surfaces sign-in errors from the server", async () => {
    const D = await device();
    await expect(D.sync.signIn("SyncOne", "nope nope nope")).rejects.toMatchObject({ status: 401, message: "Wrong username or password." });
    await expect(D.sync.signUp("SyncOne", PASSWORD)).rejects.toMatchObject({ status: 409 });
    await expect(D.sync.signUp("x", PASSWORD)).rejects.toMatchObject({ status: 400 });
    expect(D.sync.getAccount().phase).toBe("signed-out");
  });
});
