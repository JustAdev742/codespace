import { randomBytes } from 'node:crypto';
import { DEFAULT_APPEARANCE } from '../../client/core/contracts';
import { xpForLevel } from '../../shared/services/rules';
import type { Db } from '../db/db';
import { insertAccount } from '../db/repo/accounts';
import { addReputation } from '../db/repo/characters';
import { postTransaction } from '../db/repo/ledger';
import { silentLogger } from '../log';
import { CharacterService } from '../services/characters';

/** Test fixtures: accounts and characters with exact balances and levels. */

/** A syntactically valid scrypt hash that matches no password (fixtures never log in). */
export const DUMMY_PASSWORD_HASH = 'scrypt$32768$8$1$AAAAAAAAAAAAAAAAAAAAAA==$AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=';

export function uniqueName(prefix = 'u'): string {
  return `${prefix}_${randomBytes(5).toString('hex')}`.slice(0, 20);
}

export async function makeAccount(db: Db, username = uniqueName()): Promise<string> {
  return (await insertAccount(db, { username, passwordHash: DUMMY_PASSWORD_HASH, isGuest: false })).id;
}

export interface Fixture {
  accountId: string;
  characterId: string;
}

/**
 * A character with exactly `cash`/`bank` (no starting funds) at reputation `level`.
 * Its starter vehicle occupies the street-parking slot, like any new character's.
 */
export async function makeCharacter(db: Db, opts: { cash?: number; bank?: number; level?: number } = {}): Promise<Fixture> {
  const accountId = await makeAccount(db);
  const svc = new CharacterService(db, { startingCash: 0, startingBank: 0 }, silentLogger());
  const info = await svc.create(accountId, { name: 'Test Driver', appearance: DEFAULT_APPEARANCE });
  await grant(db, info.id, opts.cash ?? 0, opts.bank ?? 0);
  if (opts.level && opts.level > 1) {
    await db.tx((tx) => addReputation(tx, info.id, xpForLevel(opts.level!)));
  }
  return { accountId, characterId: info.id };
}

/** Mint money into a character's wallets through the ledger. */
export async function grant(db: Db, characterId: string, cash: number, bank: number): Promise<void> {
  if (cash <= 0 && bank <= 0) return;
  await db.tx((tx) =>
    postTransaction(tx, {
      key: `test_grant:${randomBytes(8).toString('hex')}`,
      characterId,
      reason: 'test.grant',
      lines: [
        ...(cash > 0 ? [{ characterId, kind: 'cash' as const, amount: cash }] : []),
        ...(bank > 0 ? [{ characterId, kind: 'bank' as const, amount: bank }] : []),
        { system: 'system:mint', amount: -(Math.max(0, cash) + Math.max(0, bank)) },
      ],
    }),
  );
}

/** A fresh client idempotency key. */
export function idem(): string {
  return randomBytes(12).toString('base64url');
}
