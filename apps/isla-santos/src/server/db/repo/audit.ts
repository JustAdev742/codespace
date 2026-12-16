import type { Queryable } from '../db';

/**
 * Audit log: security- and economy-relevant events, written in the same transaction as the
 * change they describe when there is one (so a rolled-back purchase leaves no audit row).
 * Never put passwords, tokens or other secrets in `details`.
 */

export type AuditAction =
  | 'auth.register'
  | 'auth.guest'
  | 'auth.login'
  | 'auth.login_failed'
  | 'auth.refresh_reuse'
  | 'auth.logout'
  | 'auth.logout_all'
  | 'auth.upgrade'
  | 'auth.banned_attempt'
  | 'character.create'
  | 'character.appearance'
  | 'economy.purchase'
  | 'economy.transfer'
  | 'economy.business'
  | 'economy.insurance'
  | 'economy.repair'
  | 'economy.sale'
  | 'economy.customise'
  | 'item.use'
  | 'session.kick'
  | 'game.violation'
  | 'mission.start'
  | 'mission.complete'
  | 'mission.reject'
  | 'friend.request'
  | 'friend.accept'
  | 'friend.remove';

export interface AuditEntry {
  action: AuditAction;
  accountId?: string | null;
  characterId?: string | null;
  sessionId?: string | null;
  ip?: string | null;
  details?: Record<string, unknown>;
}

export async function audit(q: Queryable, e: AuditEntry): Promise<void> {
  await q.query('INSERT INTO audit_log (action, account_id, character_id, session_id, ip, details) VALUES ($1, $2, $3, $4, $5, $6)', [
    e.action,
    e.accountId ?? null,
    e.characterId ?? null,
    e.sessionId ?? null,
    e.ip ?? null,
    JSON.stringify(e.details ?? {}),
  ]);
}

export interface AuditRow {
  id: string;
  at: Date;
  action: string;
  accountId: string | null;
  characterId: string | null;
  ip: string | null;
  details: Record<string, unknown>;
}

export async function recentAudit(q: Queryable, filter: { accountId?: string; action?: AuditAction }, limit = 100): Promise<AuditRow[]> {
  const { rows } = await q.query<{ id: string; at: Date; action: string; account_id: string | null; character_id: string | null; ip: string | null; details: Record<string, unknown> }>(
    `SELECT id, at, action, account_id, character_id, host(ip) AS ip, details FROM audit_log
      WHERE ($1::bigint IS NULL OR account_id = $1) AND ($2::text IS NULL OR action = $2)
      ORDER BY id DESC LIMIT $3`,
    [filter.accountId ?? null, filter.action ?? null, Math.min(Math.max(1, limit), 1000)],
  );
  return rows.map((r) => ({ id: r.id, at: r.at, action: r.action, accountId: r.account_id, characterId: r.character_id, ip: r.ip, details: r.details }));
}
