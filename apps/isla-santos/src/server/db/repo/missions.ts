import { GameError, ErrorCode } from '../../errors';
import { pgCode, pgConstraint, PgCode, toMoney, type Queryable, type Tx } from '../db';

/**
 * Mission and heist progress. Attempts are created by the server when a player starts a
 * mission; checkpoints are appended by the server from its own validated movement history
 * (never from a client claim). Completion and payout happen in the mission service inside
 * one transaction with the ledger posting.
 */

export type AttemptStatus = 'active' | 'completed' | 'failed' | 'abandoned' | 'expired';

export interface AttemptCheckpoint {
  /** Checkpoint index in the mission definition. */
  i: number;
  /** Milliseconds since the attempt started when the server observed it. */
  t: number;
}

export interface MissionAttempt {
  id: string;
  characterId: string;
  missionId: string;
  sessionId: string | null;
  status: AttemptStatus;
  checkpoints: AttemptCheckpoint[];
  startedAt: Date;
  finishedAt: Date | null;
  payout: number | null;
  xp: number | null;
}

interface AttemptRow {
  id: string;
  character_id: string;
  mission_id: string;
  session_id: string | null;
  status: AttemptStatus;
  checkpoints: AttemptCheckpoint[];
  started_at: Date;
  finished_at: Date | null;
  payout: string | null;
  xp: number | null;
}

const ACOLS = 'id, character_id, mission_id, session_id, status, checkpoints, started_at, finished_at, payout, xp';

function toAttempt(r: AttemptRow): MissionAttempt {
  return {
    id: r.id,
    characterId: r.character_id,
    missionId: r.mission_id,
    sessionId: r.session_id,
    status: r.status,
    checkpoints: r.checkpoints,
    startedAt: r.started_at,
    finishedAt: r.finished_at,
    payout: r.payout === null ? null : toMoney(r.payout),
    xp: r.xp,
  };
}

export interface MissionProgress {
  missionId: string;
  completions: number;
  bestTimeS: number | null;
  lastCompletedAt: Date | null;
  totalEarned: number;
}

interface ProgressRow {
  mission_id: string;
  completions: number;
  best_time_s: number | null;
  last_completed_at: Date | null;
  total_earned: string;
}

function toProgress(r: ProgressRow): MissionProgress {
  return { missionId: r.mission_id, completions: r.completions, bestTimeS: r.best_time_s, lastCompletedAt: r.last_completed_at, totalEarned: toMoney(r.total_earned) };
}

export async function listProgress(q: Queryable, characterId: string): Promise<MissionProgress[]> {
  const { rows } = await q.query<ProgressRow>(
    'SELECT mission_id, completions, best_time_s, last_completed_at, total_earned FROM mission_progress WHERE character_id = $1 ORDER BY mission_id',
    [characterId],
  );
  return rows.map(toProgress);
}

export async function insertAttempt(tx: Tx, a: { characterId: string; missionId: string; sessionId: string | null; startedAt: Date }): Promise<MissionAttempt> {
  try {
    const { rows } = await tx.query<AttemptRow>(
      `INSERT INTO mission_attempts (character_id, mission_id, session_id, started_at) VALUES ($1, $2, $3, $4) RETURNING ${ACOLS}`,
      [a.characterId, a.missionId, a.sessionId, a.startedAt],
    );
    return toAttempt(rows[0]!);
  } catch (err) {
    if (pgCode(err) === PgCode.UniqueViolation && pgConstraint(err) === 'mission_attempts_one_active_idx') {
      throw new GameError(ErrorCode.InvalidState, 'another mission is already active');
    }
    throw err;
  }
}

export async function getActiveAttempt(q: Queryable, characterId: string): Promise<MissionAttempt | null> {
  const { rows } = await q.query<AttemptRow>(`SELECT ${ACOLS} FROM mission_attempts WHERE character_id = $1 AND status = 'active'`, [characterId]);
  return rows[0] ? toAttempt(rows[0]) : null;
}

export async function lockAttempt(tx: Tx, characterId: string, attemptId: string): Promise<MissionAttempt | null> {
  const { rows } = await tx.query<AttemptRow>(`SELECT ${ACOLS} FROM mission_attempts WHERE id = $1 AND character_id = $2 FOR UPDATE`, [attemptId, characterId]);
  return rows[0] ? toAttempt(rows[0]) : null;
}

export async function setAttemptCheckpoints(q: Queryable, attemptId: string, checkpoints: readonly AttemptCheckpoint[]): Promise<void> {
  await q.query("UPDATE mission_attempts SET checkpoints = $2 WHERE id = $1 AND status = 'active'", [attemptId, JSON.stringify(checkpoints)]);
}

export async function finishAttempt(
  tx: Tx,
  attemptId: string,
  f: { status: Exclude<AttemptStatus, 'active'>; at: Date; payout?: number; xp?: number; ledgerTxId?: string },
): Promise<void> {
  const r = await tx.query(
    `UPDATE mission_attempts SET status = $2, finished_at = $3, payout = $4, xp = $5, ledger_tx_id = $6
      WHERE id = $1 AND status = 'active'`,
    [attemptId, f.status, f.at, f.payout ?? null, f.xp ?? null, f.ledgerTxId ?? null],
  );
  if (r.rowCount === 0) throw new GameError(ErrorCode.InvalidState, 'mission attempt is not active');
}

export async function lockProgress(tx: Tx, characterId: string, missionIds: readonly string[]): Promise<Map<string, MissionProgress>> {
  if (missionIds.length === 0) return new Map();
  const { rows } = await tx.query<ProgressRow>(
    'SELECT mission_id, completions, best_time_s, last_completed_at, total_earned FROM mission_progress WHERE character_id = $1 AND mission_id = ANY($2::text[]) FOR UPDATE',
    [characterId, missionIds],
  );
  return new Map(rows.map((r) => [r.mission_id, toProgress(r)]));
}

export async function recordCompletion(tx: Tx, c: { characterId: string; missionId: string; elapsedS: number; payout: number; at: Date }): Promise<void> {
  await tx.query(
    `INSERT INTO mission_progress (character_id, mission_id, completions, best_time_s, last_completed_at, total_earned)
     VALUES ($1, $2, 1, $3, $4, $5)
     ON CONFLICT (character_id, mission_id) DO UPDATE SET
       completions = mission_progress.completions + 1,
       best_time_s = LEAST(coalesce(mission_progress.best_time_s, EXCLUDED.best_time_s), EXCLUDED.best_time_s),
       last_completed_at = EXCLUDED.last_completed_at,
       total_earned = mission_progress.total_earned + EXCLUDED.total_earned`,
    [c.characterId, c.missionId, c.elapsedS, c.at, c.payout],
  );
}

/** Housekeeping: mark attempts active since before `before` as expired. Returns the count. */
export async function expireAttempts(q: Queryable, before: Date): Promise<number> {
  const r = await q.query("UPDATE mission_attempts SET status = 'expired', finished_at = now() WHERE status = 'active' AND started_at < $1", [before]);
  return r.rowCount ?? 0;
}
