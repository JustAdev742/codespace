// Postgres implementation of the account store. Every query is parameterised
// (no value is ever concatenated into SQL; the only interpolated text is the
// fixed table names below). Tables are created on start if they are missing.

import type { Pool, PoolConfig } from "pg";
import type { AccountStore, BoardRow, PutResult, Session, StoredSave, User } from "./store";

const SCHEMA = [
  `CREATE TABLE IF NOT EXISTS heist_users (
     id text PRIMARY KEY,
     username text NOT NULL,
     username_key text NOT NULL UNIQUE,
     pass_hash text NOT NULL,
     created_at bigint NOT NULL
   )`,
  `CREATE TABLE IF NOT EXISTS heist_saves (
     user_id text PRIMARY KEY REFERENCES heist_users(id) ON DELETE CASCADE,
     data text NOT NULL,
     version integer NOT NULL,
     updated_at bigint NOT NULL
   )`,
  `CREATE TABLE IF NOT EXISTS heist_sessions (
     token_hash text PRIMARY KEY,
     user_id text NOT NULL REFERENCES heist_users(id) ON DELETE CASCADE,
     created_at bigint NOT NULL,
     expires_at bigint NOT NULL
   )`,
  `CREATE INDEX IF NOT EXISTS heist_sessions_user ON heist_sessions (user_id, created_at)`,
  `CREATE INDEX IF NOT EXISTS heist_sessions_expiry ON heist_sessions (expires_at)`,
  `CREATE TABLE IF NOT EXISTS heist_scores (
     board text NOT NULL,
     user_id text NOT NULL REFERENCES heist_users(id) ON DELETE CASCADE,
     value integer NOT NULL,
     achieved_at bigint NOT NULL,
     PRIMARY KEY (board, user_id)
   )`,
  `CREATE INDEX IF NOT EXISTS heist_scores_order ON heist_scores (board, value DESC, achieved_at ASC, user_id ASC)`,
];

/**
 * Connection settings from DATABASE_URL.
 *
 * TLS: Render's external database URLs need it and its internal ones (a bare
 * host name such as `dpg-abc123-a`) do not, so TLS is on unless the host is
 * local or has no dot. `DATABASE_SSL` overrides: `disable`, `require` (encrypted,
 * certificate not checked: Render signs with its own CA) or `verify`.
 */
export function poolConfig(url: string, sslMode: string | undefined): PoolConfig {
  const u = new URL(url);
  const wanted = (sslMode ?? u.searchParams.get("sslmode") ?? "").toLowerCase();
  for (const k of [...u.searchParams.keys()]) if (k.toLowerCase().startsWith("ssl")) u.searchParams.delete(k);
  const host = u.hostname;
  const local = host === "localhost" || host === "127.0.0.1" || host === "::1" || host === "[::1]" || !host.includes(".");
  let ssl: PoolConfig["ssl"];
  if (wanted === "disable") ssl = false;
  else if (wanted === "verify" || wanted === "verify-full") ssl = { rejectUnauthorized: true };
  else if (wanted === "require" || wanted === "prefer" || wanted === "no-verify" || !local) ssl = { rejectUnauthorized: false };
  else ssl = false;
  return { connectionString: u.toString(), ssl, max: 5, idleTimeoutMillis: 30_000, connectionTimeoutMillis: 10_000 };
}

const big = (v: unknown) => Number(v);

export class PgStore implements AccountStore {
  readonly kind = "postgres";
  private pool: Pool | null = null;

  /** `config` is a function so a malformed DATABASE_URL fails inside init(), where the API reports it and retries, instead of stopping the server */
  constructor(
    private config: () => PoolConfig,
    private onError: (message: string) => void = () => {},
  ) {}

  private get db(): Pool {
    if (!this.pool) throw new Error("database not connected");
    return this.pool;
  }

  async init() {
    const { default: pg } = await import("pg");
    const pool = new pg.Pool(this.config());
    // an idle client dropping must not take the process down
    pool.on("error", (e: Error) => this.onError(`idle database client failed: ${e.message}`));
    try {
      for (const sql of SCHEMA) await pool.query(sql);
    } catch (e) {
      await pool.end().catch(() => {});
      throw e;
    }
    this.pool = pool;
  }

  async close() {
    const p = this.pool;
    this.pool = null;
    await p?.end();
  }

  async createUser(u: User) {
    const r = await this.db.query(
      "INSERT INTO heist_users (id, username, username_key, pass_hash, created_at) VALUES ($1, $2, $3, $4, $5) ON CONFLICT (username_key) DO NOTHING RETURNING id",
      [u.id, u.username, u.key, u.passHash, u.createdAt],
    );
    return r.rowCount ? u : null;
  }

  private toUser(row: Record<string, unknown> | undefined): User | null {
    return row ? { id: String(row.id), username: String(row.username), key: String(row.username_key), passHash: String(row.pass_hash), createdAt: big(row.created_at) } : null;
  }
  async userByKey(key: string) {
    return this.toUser((await this.db.query("SELECT * FROM heist_users WHERE username_key = $1", [key])).rows[0]);
  }
  async userById(id: string) {
    return this.toUser((await this.db.query("SELECT * FROM heist_users WHERE id = $1", [id])).rows[0]);
  }
  async userCount() {
    return big((await this.db.query("SELECT count(*) AS n FROM heist_users")).rows[0].n);
  }
  async deleteUser(id: string) {
    // sessions, the save and leaderboard rows go with the user (ON DELETE CASCADE)
    await this.db.query("DELETE FROM heist_users WHERE id = $1", [id]);
  }

  async createSession(s: Session, keep: number) {
    await this.db.query("INSERT INTO heist_sessions (token_hash, user_id, created_at, expires_at) VALUES ($1, $2, $3, $4)", [s.tokenHash, s.userId, s.createdAt, s.expiresAt]);
    await this.db.query(
      "DELETE FROM heist_sessions WHERE user_id = $1 AND token_hash IN (SELECT token_hash FROM heist_sessions WHERE user_id = $1 ORDER BY created_at DESC, token_hash OFFSET $2)",
      [s.userId, keep],
    );
  }
  async session(tokenHash: string, now: number) {
    const r = await this.db.query("SELECT * FROM heist_sessions WHERE token_hash = $1 AND expires_at > $2", [tokenHash, now]);
    const row = r.rows[0];
    return row ? { tokenHash: String(row.token_hash), userId: String(row.user_id), createdAt: big(row.created_at), expiresAt: big(row.expires_at) } : null;
  }
  async deleteSession(tokenHash: string) {
    await this.db.query("DELETE FROM heist_sessions WHERE token_hash = $1", [tokenHash]);
  }
  async purgeExpired(now: number) {
    return (await this.db.query("DELETE FROM heist_sessions WHERE expires_at <= $1", [now])).rowCount ?? 0;
  }

  private toSave(row: Record<string, unknown> | undefined): StoredSave | null {
    return row ? { json: String(row.data), version: Number(row.version), updatedAt: big(row.updated_at) } : null;
  }
  async getSave(userId: string) {
    return this.toSave((await this.db.query("SELECT data, version, updated_at FROM heist_saves WHERE user_id = $1", [userId])).rows[0]);
  }
  async putSave(userId: string, json: string, baseVersion: number, now: number): Promise<PutResult> {
    // one statement either way, so two devices racing cannot both win
    const r =
      baseVersion === 0
        ? await this.db.query("INSERT INTO heist_saves (user_id, data, version, updated_at) VALUES ($1, $2, 1, $3) ON CONFLICT (user_id) DO NOTHING RETURNING data, version, updated_at", [userId, json, now])
        : await this.db.query("UPDATE heist_saves SET data = $2, version = version + 1, updated_at = $3 WHERE user_id = $1 AND version = $4 RETURNING data, version, updated_at", [
            userId,
            json,
            now,
            baseVersion,
          ]);
    const save = this.toSave(r.rows[0]);
    return save ? { ok: true, save } : { ok: false, current: await this.getSave(userId) };
  }

  async submitScore(board: string, userId: string, value: number, now: number) {
    const r = await this.db.query(
      `INSERT INTO heist_scores (board, user_id, value, achieved_at) VALUES ($1, $2, $3, $4)
       ON CONFLICT (board, user_id) DO UPDATE SET value = EXCLUDED.value, achieved_at = EXCLUDED.achieved_at WHERE EXCLUDED.value > heist_scores.value
       RETURNING value`,
      [board, userId, value, now],
    );
    return (r.rowCount ?? 0) > 0;
  }
  async top(board: string, limit: number): Promise<BoardRow[]> {
    const r = await this.db.query(
      `SELECT u.username, s.value, s.achieved_at FROM heist_scores s JOIN heist_users u ON u.id = s.user_id
       WHERE s.board = $1 ORDER BY s.value DESC, s.achieved_at ASC, s.user_id ASC LIMIT $2`,
      [board, limit],
    );
    return r.rows.map((row, i) => ({ rank: i + 1, name: String(row.username), value: Number(row.value), at: big(row.achieved_at) }));
  }
  async rankOf(board: string, userId: string) {
    const mine = (await this.db.query("SELECT value, achieved_at FROM heist_scores WHERE board = $1 AND user_id = $2", [board, userId])).rows[0];
    if (!mine) return null;
    const r = await this.db.query(
      `SELECT (SELECT count(*) FROM heist_scores WHERE board = $1 AND (value > $2 OR (value = $2 AND (achieved_at < $3 OR (achieved_at = $3 AND user_id < $4))))) + 1 AS rank,
              (SELECT count(*) FROM heist_scores WHERE board = $1) AS total`,
      [board, mine.value, mine.achieved_at, userId],
    );
    return { rank: big(r.rows[0].rank), value: Number(mine.value), total: big(r.rows[0].total) };
  }
}
