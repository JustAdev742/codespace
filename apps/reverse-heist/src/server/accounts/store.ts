// Storage for accounts, cloud saves, sessions and leaderboard rows, behind one
// interface with two implementations: a JSON-file store (local development,
// tests, small deployments with a disk) and Postgres (see pg-store.ts).
//
// Every method that can race (creating a name, replacing a save, keeping the
// best score) is atomic in both stores, so the HTTP layer needs no locking.

import { mkdir, readFile, rename, rm, writeFile, readdir } from "node:fs/promises";
import { join } from "node:path";

export interface User {
  id: string;
  username: string;
  /** lower-cased username: what uniqueness is decided on */
  key: string;
  passHash: string;
  createdAt: number;
}

export interface Session {
  tokenHash: string;
  userId: string;
  createdAt: number;
  expiresAt: number;
}

export interface StoredSave {
  /** the client's save, serialised */
  json: string;
  /** 1, 2, 3... counts accepted writes; 0 means "no save yet" */
  version: number;
  updatedAt: number;
}

export type PutResult = { ok: true; save: StoredSave } | { ok: false; current: StoredSave | null };

export interface BoardRow {
  rank: number;
  name: string;
  value: number;
  at: number;
}

export interface AccountStore {
  readonly kind: "file" | "postgres" | "memory";
  init(): Promise<void>;
  close(): Promise<void>;

  /** null when the (case-insensitive) name is taken */
  createUser(user: User): Promise<User | null>;
  userByKey(key: string): Promise<User | null>;
  userById(id: string): Promise<User | null>;
  /** removes the user, their sessions, save and leaderboard rows */
  deleteUser(id: string): Promise<void>;
  userCount(): Promise<number>;

  /** records the session and drops the user's oldest ones past `keep` */
  createSession(s: Session, keep: number): Promise<void>;
  /** the session if it exists and has not expired at `now` */
  session(tokenHash: string, now: number): Promise<Session | null>;
  deleteSession(tokenHash: string): Promise<void>;
  /** drops expired sessions; returns how many */
  purgeExpired(now: number): Promise<number>;

  getSave(userId: string): Promise<StoredSave | null>;
  /** writes only if the stored version is still `baseVersion` (0 = none yet) */
  putSave(userId: string, json: string, baseVersion: number, now: number): Promise<PutResult>;

  /** keeps the best value per board and user; true if this one is now the row */
  submitScore(board: string, userId: string, value: number, now: number): Promise<boolean>;
  top(board: string, limit: number): Promise<BoardRow[]>;
  rankOf(board: string, userId: string): Promise<{ rank: number; value: number; total: number } | null>;
}

/** The order of a board: higher value first, then whoever got there first, then id (so ranks are total). */
export function beats(a: { value: number; at: number; userId: string }, b: { value: number; at: number; userId: string }): boolean {
  if (a.value !== b.value) return a.value > b.value;
  if (a.at !== b.at) return a.at < b.at;
  return a.userId < b.userId;
}

// ------------------------------------------------------------------ memory + file

interface Row {
  value: number;
  at: number;
}

interface Index {
  v: 1;
  users: User[];
  sessions: Session[];
  /** board id → user id → row */
  scores: Record<string, Record<string, Row>>;
}

/** Everything in memory; the file store persists it. Also used on its own by tests that do not need a disk. */
export class MemoryStore implements AccountStore {
  readonly kind: "file" | "postgres" | "memory" = "memory";
  protected users = new Map<string, User>();
  protected byKey = new Map<string, string>();
  protected sessions = new Map<string, Session>();
  protected saves = new Map<string, StoredSave>();
  protected scores = new Map<string, Map<string, Row>>();
  /** sorted boards, rebuilt when a row changes */
  private sorted = new Map<string, { userId: string; value: number; at: number }[]>();

  async init() {}
  async close() {}

  /** hook for the file store: called after every mutation, awaited before the call returns */
  protected async changed(_what: "index" | { save: string }): Promise<void> {}

  async createUser(user: User) {
    if (this.byKey.has(user.key)) return null;
    this.users.set(user.id, user);
    this.byKey.set(user.key, user.id);
    await this.changed("index");
    return user;
  }
  async userByKey(key: string) {
    const id = this.byKey.get(key);
    return id ? (this.users.get(id) ?? null) : null;
  }
  async userById(id: string) {
    return this.users.get(id) ?? null;
  }
  async userCount() {
    return this.users.size;
  }
  async deleteUser(id: string) {
    const u = this.users.get(id);
    if (!u) return;
    this.users.delete(id);
    this.byKey.delete(u.key);
    for (const [h, s] of this.sessions) if (s.userId === id) this.sessions.delete(h);
    const had = this.saves.delete(id);
    for (const [board, rows] of this.scores) if (rows.delete(id)) this.sorted.delete(board);
    await this.changed("index");
    if (had) await this.changed({ save: id });
  }

  async createSession(s: Session, keep: number) {
    this.sessions.set(s.tokenHash, s);
    const mine = [...this.sessions.values()].filter((x) => x.userId === s.userId).sort((a, b) => a.createdAt - b.createdAt);
    for (const old of mine.slice(0, Math.max(0, mine.length - keep))) this.sessions.delete(old.tokenHash);
    await this.changed("index");
  }
  async session(tokenHash: string, now: number) {
    const s = this.sessions.get(tokenHash);
    if (!s) return null;
    if (s.expiresAt <= now) return null;
    return s;
  }
  async deleteSession(tokenHash: string) {
    if (this.sessions.delete(tokenHash)) await this.changed("index");
  }
  async purgeExpired(now: number) {
    let n = 0;
    for (const [h, s] of this.sessions)
      if (s.expiresAt <= now) {
        this.sessions.delete(h);
        n++;
      }
    if (n) await this.changed("index");
    return n;
  }

  async getSave(userId: string) {
    return this.saves.get(userId) ?? null;
  }
  async putSave(userId: string, json: string, baseVersion: number, now: number): Promise<PutResult> {
    const cur = this.saves.get(userId) ?? null;
    if ((cur?.version ?? 0) !== baseVersion) return { ok: false, current: cur };
    const save: StoredSave = { json, version: baseVersion + 1, updatedAt: now };
    this.saves.set(userId, save);
    await this.changed({ save: userId });
    return { ok: true, save };
  }

  async submitScore(board: string, userId: string, value: number, now: number) {
    let rows = this.scores.get(board);
    if (!rows) this.scores.set(board, (rows = new Map()));
    const cur = rows.get(userId);
    if (cur && cur.value >= value) return false;
    rows.set(userId, { value, at: now });
    this.sorted.delete(board);
    await this.changed("index");
    return true;
  }
  private order(board: string) {
    let list = this.sorted.get(board);
    if (!list) {
      list = [...(this.scores.get(board) ?? [])].map(([userId, r]) => ({ userId, value: r.value, at: r.at }));
      list.sort((a, b) => (beats(a, b) ? -1 : 1));
      this.sorted.set(board, list);
    }
    return list;
  }
  async top(board: string, limit: number) {
    const out: BoardRow[] = [];
    const list = this.order(board);
    for (let i = 0; i < list.length && out.length < limit; i++) {
      const name = this.users.get(list[i].userId)?.username;
      if (name) out.push({ rank: i + 1, name, value: list[i].value, at: list[i].at });
    }
    return out;
  }
  async rankOf(board: string, userId: string) {
    const list = this.order(board);
    const i = list.findIndex((r) => r.userId === userId);
    return i < 0 ? null : { rank: i + 1, value: list[i].value, total: list.length };
  }

  // ------------------------------------------------------------ persistence helpers
  protected snapshot(): Index {
    const scores: Index["scores"] = {};
    for (const [board, rows] of this.scores) scores[board] = Object.fromEntries(rows);
    return { v: 1, users: [...this.users.values()], sessions: [...this.sessions.values()], scores };
  }
  protected restore(idx: Index) {
    for (const u of idx.users) {
      this.users.set(u.id, u);
      this.byKey.set(u.key, u.id);
    }
    for (const s of idx.sessions) this.sessions.set(s.tokenHash, s);
    for (const [board, rows] of Object.entries(idx.scores)) this.scores.set(board, new Map(Object.entries(rows)));
  }
}

/** ids become file names: only what newId() produces is accepted from disk */
const SAFE_ID = /^[A-Za-z0-9_-]{1,40}$/;
const isStr = (v: unknown): v is string => typeof v === "string";
const isNum = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v);

/** Reads an index file defensively: a record that does not look right is dropped, not trusted. */
function readIndex(raw: unknown): Index {
  const out: Index = { v: 1, users: [], sessions: [], scores: Object.create(null) };
  if (!raw || typeof raw !== "object") return out;
  const r = raw as Record<string, unknown>;
  const seen = new Set<string>();
  if (Array.isArray(r.users))
    for (const u of r.users) {
      if (!u || typeof u !== "object") continue;
      const { id, username, key, passHash, createdAt } = u as Record<string, unknown>;
      if (!isStr(id) || !SAFE_ID.test(id) || !isStr(username) || !isStr(key) || !isStr(passHash) || !isNum(createdAt)) continue;
      if (seen.has(key)) continue;
      seen.add(key);
      out.users.push({ id, username, key, passHash, createdAt });
    }
  const ids = new Set(out.users.map((u) => u.id));
  if (Array.isArray(r.sessions))
    for (const s of r.sessions) {
      if (!s || typeof s !== "object") continue;
      const { tokenHash, userId, createdAt, expiresAt } = s as Record<string, unknown>;
      if (isStr(tokenHash) && isStr(userId) && ids.has(userId) && isNum(createdAt) && isNum(expiresAt)) out.sessions.push({ tokenHash, userId, createdAt, expiresAt });
    }
  if (r.scores && typeof r.scores === "object")
    for (const [board, rows] of Object.entries(r.scores as Record<string, unknown>)) {
      if (!rows || typeof rows !== "object") continue;
      const clean: Record<string, Row> = Object.create(null);
      for (const [userId, row] of Object.entries(rows as Record<string, unknown>)) {
        const { value, at } = (row ?? {}) as Record<string, unknown>;
        if (ids.has(userId) && isNum(value) && isNum(at)) clean[userId] = { value, at };
      }
      out.scores[board] = clean;
    }
  return out;
}

/**
 * JSON files in a directory: `index.json` (users, sessions, leaderboard rows)
 * and one `saves/<user id>.json` per cloud save, so saving does not rewrite
 * everyone's data. Every write goes to a temporary file that is renamed over
 * the target, so a crash leaves the old file or the new one, never half of one.
 */
export class FileStore extends MemoryStore {
  override readonly kind = "file";
  private dirty = false;
  private flushing: Promise<void> | null = null;
  private pendingSaves = new Set<string>();

  constructor(private dir: string) {
    super();
  }

  private get indexPath() {
    return join(this.dir, "index.json");
  }
  private savePath(id: string) {
    return join(this.dir, "saves", `${id}.json`);
  }

  override async init() {
    await mkdir(join(this.dir, "saves"), { recursive: true });
    let text: string | null = null;
    try {
      text = await readFile(this.indexPath, "utf8");
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code !== "ENOENT") throw e;
    }
    if (text !== null) {
      try {
        this.restore(readIndex(JSON.parse(text)));
      } catch {
        // keep the unreadable file for a human instead of overwriting it on the next write
        await rename(this.indexPath, join(this.dir, `index.corrupt-${Date.now()}.json`));
      }
    }
    for (const u of this.users.values()) {
      try {
        const s = JSON.parse(await readFile(this.savePath(u.id), "utf8")) as Record<string, unknown>;
        if (isStr(s.json) && isNum(s.version) && isNum(s.updatedAt)) this.saves.set(u.id, { json: s.json, version: s.version, updatedAt: s.updatedAt });
      } catch {
        /* no save for this user */
      }
    }
    // saves of accounts that no longer exist (a delete that was interrupted)
    try {
      for (const f of await readdir(join(this.dir, "saves"))) {
        const id = f.replace(/\.json$/, "");
        if (f.endsWith(".json") && !this.users.has(id)) await rm(join(this.dir, "saves", f), { force: true });
      }
    } catch {
      /* directory unreadable: nothing to clean */
    }
  }

  override async close() {
    await this.flush();
  }

  protected override async changed(what: "index" | { save: string }) {
    if (what === "index") this.dirty = true;
    else this.pendingSaves.add(what.save);
    await this.flush();
  }

  /** Writes whatever changed. Callers that arrive while a write is running share its next pass; a failed pass rejects all of them. */
  async flush(): Promise<void> {
    while (this.dirty || this.pendingSaves.size || this.flushing) {
      this.flushing ??= this.drain().finally(() => {
        this.flushing = null;
      });
      await this.flushing;
    }
  }

  private async drain() {
    while (this.dirty || this.pendingSaves.size) {
      const index = this.dirty;
      const saves = [...this.pendingSaves];
      this.dirty = false;
      this.pendingSaves.clear();
      try {
        for (const id of saves) {
          const s = this.saves.get(id);
          if (s) await this.atomicWrite(this.savePath(id), JSON.stringify(s));
          else await rm(this.savePath(id), { force: true });
        }
        if (index) await this.atomicWrite(this.indexPath, JSON.stringify(this.snapshot()));
      } catch (e) {
        // put the work back so the next change retries it, and tell the callers waiting on this pass
        this.dirty ||= index;
        for (const id of saves) this.pendingSaves.add(id);
        throw e;
      }
    }
  }

  private async atomicWrite(path: string, text: string) {
    const tmp = `${path}.${process.pid}.tmp`;
    await writeFile(tmp, text, { mode: 0o600 });
    await rename(tmp, path);
  }
}
