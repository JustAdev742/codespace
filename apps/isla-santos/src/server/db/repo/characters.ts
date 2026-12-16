import type { CharacterAppearance } from '../../../client/core/contracts';
import { levelForXp, MAX_LEVEL } from '../../../shared/services/rules';
import { toMoney, type Queryable, type Tx } from '../db';

/**
 * Characters repository: identity (name, appearance), progression (reputation XP/level,
 * free-form numeric stats) and the persisted world state used to resume play (last
 * position, health, armor, last game session).
 *
 * Money is NOT here: it lives in wallets and only moves through the ledger.
 */

export const MAX_CHARACTERS_PER_ACCOUNT = 2;

export interface CharacterPosition {
  x: number;
  y: number;
  z: number;
  heading: number;
}

export interface Character {
  id: string;
  accountId: string;
  slot: number;
  name: string;
  appearance: CharacterAppearance;
  stats: Record<string, number>;
  repXp: number;
  repLevel: number;
  health: number;
  armor: number;
  /** Last saved position, or null if the character has never been in the world. */
  position: CharacterPosition | null;
  lastSessionId: string | null;
  createdAt: Date;
  lastPlayedAt: Date | null;
}

interface Row {
  id: string;
  account_id: string;
  slot: number;
  name: string;
  appearance: CharacterAppearance;
  stats: Record<string, number>;
  rep_xp: string;
  rep_level: number;
  health: number;
  armor: number;
  pos_x: number | null;
  pos_y: number | null;
  pos_z: number | null;
  heading: number | null;
  last_session_id: string | null;
  created_at: Date;
  last_played_at: Date | null;
}

const COLS = 'id, account_id, slot, name, appearance, stats, rep_xp, rep_level, health, armor, pos_x, pos_y, pos_z, heading, last_session_id, created_at, last_played_at';

function toCharacter(r: Row): Character {
  return {
    id: r.id,
    accountId: r.account_id,
    slot: r.slot,
    name: r.name,
    appearance: r.appearance,
    stats: r.stats,
    repXp: toMoney(r.rep_xp),
    repLevel: r.rep_level,
    health: r.health,
    armor: r.armor,
    position: r.pos_x === null ? null : { x: r.pos_x, y: r.pos_y!, z: r.pos_z!, heading: r.heading! },
    lastSessionId: r.last_session_id,
    createdAt: r.created_at,
    lastPlayedAt: r.last_played_at,
  };
}

export async function listCharacters(q: Queryable, accountId: string): Promise<Character[]> {
  const { rows } = await q.query<Row>(`SELECT ${COLS} FROM characters WHERE account_id = $1 ORDER BY slot`, [accountId]);
  return rows.map(toCharacter);
}

export async function getCharacter(q: Queryable, id: string): Promise<Character | null> {
  const { rows } = await q.query<Row>(`SELECT ${COLS} FROM characters WHERE id = $1`, [id]);
  return rows[0] ? toCharacter(rows[0]) : null;
}

/** The character if it belongs to `accountId`, else null (never reveals other accounts' characters). */
export async function getOwnedCharacter(q: Queryable, accountId: string, id: string): Promise<Character | null> {
  const { rows } = await q.query<Row>(`SELECT ${COLS} FROM characters WHERE id = $1 AND account_id = $2`, [id, accountId]);
  return rows[0] ? toCharacter(rows[0]) : null;
}

export async function lockCharacter(tx: Tx, id: string): Promise<Character | null> {
  const { rows } = await tx.query<Row>(`SELECT ${COLS} FROM characters WHERE id = $1 FOR UPDATE`, [id]);
  return rows[0] ? toCharacter(rows[0]) : null;
}

export async function insertCharacter(tx: Tx, c: { accountId: string; slot: number; name: string; appearance: CharacterAppearance }): Promise<Character> {
  const { rows } = await tx.query<Row>(
    `INSERT INTO characters (account_id, slot, name, appearance) VALUES ($1, $2, $3, $4) RETURNING ${COLS}`,
    [c.accountId, c.slot, c.name, JSON.stringify(c.appearance)],
  );
  return toCharacter(rows[0]!);
}

export interface CharacterStateSave {
  position: CharacterPosition;
  health: number;
  armor: number;
  sessionId: string | null;
}

/**
 * Persist where the character is and its condition (periodic autosave, disconnect, session
 * end). Values are clamped to the schema's ranges; non-finite positions are refused.
 */
export async function saveCharacterState(q: Queryable, id: string, s: CharacterStateSave): Promise<void> {
  const { x, y, z, heading } = s.position;
  if (![x, y, z, heading, s.health, s.armor].every(Number.isFinite)) throw new Error('[characters] non-finite state');
  await q.query(
    `UPDATE characters SET pos_x = $2, pos_y = $3, pos_z = $4, heading = $5, health = $6, armor = $7,
            last_session_id = $8, last_played_at = now(), updated_at = now()
      WHERE id = $1`,
    [id, x, y, z, heading, clamp(s.health, 0, 100), clamp(s.armor, 0, 100), s.sessionId],
  );
}

export async function updateAppearance(q: Queryable, id: string, appearance: CharacterAppearance): Promise<void> {
  await q.query('UPDATE characters SET appearance = $2, updated_at = now() WHERE id = $1', [id, JSON.stringify(appearance)]);
}

export async function setHealthArmor(q: Queryable, id: string, health: number, armor: number): Promise<void> {
  await q.query('UPDATE characters SET health = $2, armor = $3, updated_at = now() WHERE id = $1', [id, clamp(health, 0, 100), clamp(armor, 0, 100)]);
}

/**
 * Add reputation XP (inside the caller's transaction, after locking the character) and
 * recompute the level with the shared rules.
 */
export async function addReputation(tx: Tx, id: string, xp: number): Promise<{ repXp: number; repLevel: number; levelsGained: number }> {
  if (!Number.isSafeInteger(xp) || xp < 0) throw new Error(`[characters] invalid xp ${xp}`);
  const { rows } = await tx.query<{ rep_xp: string; rep_level: number }>('SELECT rep_xp, rep_level FROM characters WHERE id = $1', [id]);
  const before = rows[0];
  if (!before) throw new Error(`[characters] no character ${id}`);
  const repXp = toMoney(before.rep_xp) + xp;
  const repLevel = Math.min(MAX_LEVEL, levelForXp(repXp));
  await tx.query('UPDATE characters SET rep_xp = $2, rep_level = $3, updated_at = now() WHERE id = $1', [id, repXp, repLevel]);
  return { repXp, repLevel, levelsGained: repLevel - before.rep_level };
}

/**
 * Atomically add to numeric stats (kills, deaths, distance driven...). One statement, so
 * concurrent increments from different code paths do not lose updates.
 */
export async function incrementStats(q: Queryable, id: string, delta: Record<string, number>): Promise<void> {
  const keys = Object.keys(delta).filter((k) => /^[a-z][a-zA-Z0-9_]{0,39}$/.test(k) && Number.isFinite(delta[k]));
  if (keys.length === 0) return;
  await q.query(
    `UPDATE characters c SET stats = c.stats || (
        SELECT jsonb_object_agg(d.key, coalesce((c.stats ->> d.key)::numeric, 0) + d.value)
          FROM unnest($2::text[], $3::numeric[]) AS d(key, value)
      ), updated_at = now()
      WHERE c.id = $1`,
    [id, keys, keys.map((k) => delta[k])],
  );
}

function clamp(v: number, lo: number, hi: number): number {
  return Math.min(hi, Math.max(lo, v));
}
