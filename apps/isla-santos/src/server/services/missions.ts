import { MISSIONS, catalog, type MissionDef } from '../../shared/services/catalog';
import { missionPayout } from '../../shared/services/rules';
import { GameError, ErrorCode } from '../errors';
import type { Db } from '../db/db';
import { audit } from '../db/repo/audit';
import { addReputation, lockCharacter } from '../db/repo/characters';
import { runLedgerOp } from '../db/repo/ledger';
import {
  expireAttempts, finishAttempt, getActiveAttempt, insertAttempt, listProgress, lockAttempt, lockProgress, recordCompletion,
  setAttemptCheckpoints, type MissionAttempt, type MissionProgress,
} from '../db/repo/missions';
import type { Log } from '../log';

/**
 * Missions and heists, paid only by the server:
 *
 * - start: the server checks the level requirement, prerequisite missions (heist preps) and
 *   the payout cooldown, then records an attempt (one active attempt per character).
 * - observe: the game simulation calls this with the player's VALIDATED position (stage 2
 *   wires it to accepted movement); checkpoints are recorded in order when the player is
 *   within a checkpoint's radius. A client cannot report a checkpoint.
 * - complete: allowed only if every checkpoint was observed in order and the elapsed time
 *   (measured from server timestamps) is at least the mission's physically plausible
 *   minimum and within its limit. The payout comes from the definition (rules.ts
 *   missionPayout), is posted through the ledger with the key "mission:<attemptId>" (so it
 *   can be paid at most once), and XP, progress and the attempt row change in the same
 *   transaction.
 */

export interface StartResult {
  attemptId: string;
  missionId: string;
  startedAtMs: number;
  timeLimitS: number;
}

export interface CompleteResult {
  attemptId: string;
  missionId: string;
  elapsedS: number;
  cash: number;
  bonus: number;
  xp: number;
  repLevel: number;
  levelsGained: number;
}

export class MissionService {
  constructor(
    private readonly db: Db,
    private readonly log: Log,
    private readonly clock: () => number = Date.now,
  ) {}

  progress(characterId: string): Promise<MissionProgress[]> {
    return listProgress(this.db, characterId);
  }

  active(characterId: string): Promise<MissionAttempt | null> {
    return getActiveAttempt(this.db, characterId);
  }

  async start(characterId: string, missionId: string, sessionId: string | null): Promise<StartResult> {
    const def = catalog.mission(missionId);
    if (!def) throw new GameError(ErrorCode.NotFound, 'no such mission');
    const now = this.clock();
    return this.db.tx(async (tx) => {
      const c = await lockCharacter(tx, characterId);
      if (!c) throw new GameError(ErrorCode.NoCharacter, 'character not found');
      if (c.repLevel < def.minLevel) throw new GameError(ErrorCode.Forbidden, `requires reputation level ${def.minLevel}`);
      const progress = await lockProgress(tx, characterId, [def.id, ...def.requires]);
      for (const req of def.requires) {
        if (!progress.get(req)?.completions) throw new GameError(ErrorCode.Forbidden, `complete ${catalog.mission(req)?.name ?? req} first`);
      }
      const last = progress.get(def.id)?.lastCompletedAt;
      if (last && now < last.getTime() + def.cooldownS * 1000) {
        const retryAfterMs = last.getTime() + def.cooldownS * 1000 - now;
        throw new GameError(ErrorCode.InvalidState, 'mission is on cooldown', { retryAfterMs });
      }
      const attempt = await insertAttempt(tx, { characterId, missionId: def.id, sessionId, startedAt: new Date(now) });
      await audit(tx, { action: 'mission.start', characterId, sessionId, details: { missionId: def.id, attemptId: attempt.id } });
      return { attemptId: attempt.id, missionId: def.id, startedAtMs: attempt.startedAt.getTime(), timeLimitS: def.timeLimitS };
    });
  }

  /**
   * Record checkpoint progress from a server-validated position (x, z on the ground plane).
   * Returns the index of a newly reached checkpoint, or null.
   */
  async observe(characterId: string, x: number, z: number): Promise<number | null> {
    if (!Number.isFinite(x) || !Number.isFinite(z)) return null;
    const now = this.clock();
    return this.db.tx(async (tx) => {
      const active = await getActiveAttempt(tx, characterId);
      if (!active) return null;
      const attempt = await lockAttempt(tx, characterId, active.id);
      if (!attempt || attempt.status !== 'active') return null;
      const def = catalog.mission(attempt.missionId);
      if (!def) return null;
      const next = attempt.checkpoints.length;
      const cp = def.checkpoints[next];
      if (!cp) return null;
      if (Math.hypot(x - cp.position[0], z - cp.position[1]) > cp.radius) return null;
      await setAttemptCheckpoints(tx, attempt.id, [...attempt.checkpoints, { i: next, t: now - attempt.startedAt.getTime() }]);
      return next;
    });
  }

  /**
   * Record that the game simulation saw the player reach checkpoint `index` of the attempt
   * (from its validated position) at `atMs`. Only the next checkpoint in order is recorded.
   * Returns false if the attempt is not active or the index is not the next one.
   */
  async recordCheckpoint(characterId: string, attemptId: string, index: number, atMs: number): Promise<boolean> {
    assertAttemptId(attemptId);
    return this.db.tx(async (tx) => {
      const attempt = await lockAttempt(tx, characterId, attemptId);
      if (!attempt || attempt.status !== 'active') return false;
      const def = catalog.mission(attempt.missionId);
      if (!def || index !== attempt.checkpoints.length || index >= def.checkpoints.length) return false;
      const t = Math.max(0, Math.round(atMs - attempt.startedAt.getTime()));
      await setAttemptCheckpoints(tx, attempt.id, [...attempt.checkpoints, { i: index, t }]);
      return true;
    });
  }

  async complete(characterId: string, attemptId: string): Promise<CompleteResult> {
    assertAttemptId(attemptId);
    const now = this.clock();
    const active = await getActiveAttempt(this.db, characterId);
    const def = active && active.id === attemptId ? catalog.mission(active.missionId) : undefined;
    // A replay of an already-paid attempt is answered by the ledger below.
    const missionDef = def ?? (await this.#defOfFinished(characterId, attemptId));
    const outcome = await runLedgerOp(
      this.db,
      { key: `mission:${attemptId}`, characterId, reason: 'mission.payout', request: { attemptId } },
      async (tx) => {
        const attempt = await lockAttempt(tx, characterId, attemptId);
        if (!attempt) throw new GameError(ErrorCode.NotFound, 'mission attempt not found');
        if (attempt.status !== 'active') throw new GameError(ErrorCode.InvalidState, `mission attempt is ${attempt.status}`);
        const reason = this.#validate(missionDef, attempt, now);
        if (reason) throw new GameError(ErrorCode.InvalidState, reason);
        const elapsedS = (now - attempt.startedAt.getTime()) / 1000;
        const pay = missionPayout(missionDef, elapsedS);
        const rep = await addReputation(tx, characterId, pay.xp);
        await recordCompletion(tx, { characterId, missionId: missionDef.id, elapsedS, payout: pay.cash, at: new Date(now) });
        await audit(tx, { action: 'mission.complete', characterId, details: { missionId: missionDef.id, attemptId, elapsedS, cash: pay.cash, xp: pay.xp } });
        const result: CompleteResult = {
          attemptId, missionId: missionDef.id, elapsedS: Math.round(elapsedS * 10) / 10, cash: pay.cash, bonus: pay.bonus, xp: pay.xp,
          repLevel: rep.repLevel, levelsGained: rep.levelsGained,
        };
        return {
          result,
          lines: [
            { system: 'system:mint', amount: -pay.cash },
            { characterId, kind: 'cash', amount: pay.cash },
          ],
          metadata: { missionId: missionDef.id, attemptId },
          afterPost: (t, txId) => finishAttempt(t, attemptId, { status: 'completed', at: new Date(now), payout: pay.cash, xp: pay.xp, ledgerTxId: txId }),
        };
      },
    ).catch(async (err: unknown) => {
      if (err instanceof GameError && err.code === ErrorCode.InvalidState && active?.id === attemptId) {
        await audit(this.db, { action: 'mission.reject', characterId, details: { attemptId, reason: err.message } }).catch(() => undefined);
      }
      throw err;
    });
    if (!outcome.replayed) this.log.info({ characterId, missionId: missionDef.id, cash: outcome.result.cash }, '[missions] completed');
    return outcome.result;
  }

  async abandon(characterId: string, attemptId: string): Promise<void> {
    assertAttemptId(attemptId);
    await this.db.tx(async (tx) => {
      const attempt = await lockAttempt(tx, characterId, attemptId);
      if (!attempt) throw new GameError(ErrorCode.NotFound, 'mission attempt not found');
      await finishAttempt(tx, attemptId, { status: 'abandoned', at: new Date(this.clock()) });
    });
  }

  /** Housekeeping: expire attempts older than the longest mission time limit. */
  async expireStale(): Promise<number> {
    const longestS = MISSIONS.reduce((m, d) => Math.max(m, d.timeLimitS), 0);
    return expireAttempts(this.db, new Date(this.clock() - Math.max(longestS, 3600) * 1000));
  }

  /** Why the attempt cannot be paid, or null if it can. */
  #validate(def: MissionDef, a: MissionAttempt, now: number): string | null {
    const elapsedS = (now - a.startedAt.getTime()) / 1000;
    if (a.checkpoints.length !== def.checkpoints.length) return `reached ${a.checkpoints.length}/${def.checkpoints.length} checkpoints`;
    for (let k = 0; k < a.checkpoints.length; k++) {
      const c = a.checkpoints[k]!;
      if (c.i !== k || (k > 0 && c.t < a.checkpoints[k - 1]!.t)) return 'checkpoints out of order';
    }
    if (elapsedS < def.minDurationS) return `completed implausibly fast (${elapsedS.toFixed(1)} s < ${def.minDurationS} s)`;
    if (elapsedS > def.timeLimitS) return 'time limit exceeded';
    return null;
  }

  async #defOfFinished(characterId: string, attemptId: string): Promise<MissionDef> {
    const { rows } = await this.db.query<{ mission_id: string }>('SELECT mission_id FROM mission_attempts WHERE id = $1 AND character_id = $2', [attemptId, characterId]);
    const def = rows[0] ? catalog.mission(rows[0].mission_id) : undefined;
    if (!def) throw new GameError(ErrorCode.NotFound, 'mission attempt not found');
    return def;
  }
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function assertAttemptId(v: unknown): asserts v is string {
  if (typeof v !== 'string' || !UUID_RE.test(v)) throw new GameError(ErrorCode.BadRequest, 'attemptId must be a UUID');
}
