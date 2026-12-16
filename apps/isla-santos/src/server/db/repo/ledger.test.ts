import { afterAll, describe, expect, it } from 'vitest';
import { openTestDb } from '../../testing/testEnv';
import { grant, makeCharacter } from '../../testing/fixtures';
import { pgCode } from '../db';
import { auditLedger, getBalances, isOverdraft, postTransaction, requestHash, runLedgerOp, systemWalletSum } from './ledger';
import { GameError } from '../../errors';

/**
 * The ledger's invariants are enforced by PostgreSQL itself. These tests go around the
 * application code on purpose (raw SQL, hand-built postings) to prove the database refuses
 * what the services are supposed to never do.
 */

const env = await openTestDb();

describe('requestHash', () => {
  it('ignores key order and undefined values', () => {
    expect(requestHash({ a: 1, b: { c: [1, 2], d: 'x' } })).toBe(requestHash({ b: { d: 'x', c: [1, 2] }, a: 1, e: undefined }));
    expect(requestHash({ a: 1 })).not.toBe(requestHash({ a: 2 }));
  });
});

describe.skipIf(!env)('ledger invariants (PostgreSQL)', () => {
  afterAll(async () => env?.drop());

  it('mints starting money and keeps the books balanced', async () => {
    const { db } = env!;
    const { characterId } = await makeCharacter(db, { cash: 700, bank: 300 });
    expect(await getBalances(db, characterId)).toEqual({ cash: 700, bank: 300 });
    const a = await auditLedger(db);
    expect(a.ok).toBe(true);
    expect(a.playerMoney + (await systemWalletSum(db, 'system:mint')) + (await systemWalletSum(db, 'system:vendor'))).toBe(0);
  });

  it('refuses an overdraft in SQL and rolls back everything in the transaction', async () => {
    const { db } = env!;
    const { characterId } = await makeCharacter(db, { cash: 100 });
    const err = await db
      .tx(async (tx) => {
        await tx.query("INSERT INTO inventory_items (character_id, item_id, quantity) VALUES ($1, 'item:guava_soda', 1)", [characterId]);
        await postTransaction(tx, {
          key: 'overdraft-test-1',
          characterId,
          reason: 'test.overdraft',
          lines: [
            { characterId, kind: 'cash', amount: -101 },
            { system: 'system:vendor', amount: 101 },
          ],
        });
      })
      .catch((e: unknown) => e);
    expect(isOverdraft(err)).toBe(true);
    expect(await getBalances(db, characterId)).toEqual({ cash: 100, bank: 0 });
    const items = await db.query('SELECT 1 FROM inventory_items WHERE character_id = $1', [characterId]);
    expect(items.rowCount).toBe(0);
    const txs = await db.query("SELECT 1 FROM ledger_transactions WHERE idempotency_key = 'overdraft-test-1'");
    expect(txs.rowCount).toBe(0);
  });

  it('refuses direct balance updates', async () => {
    const { db } = env!;
    const { characterId } = await makeCharacter(db, { cash: 5 });
    const err = await db.query("UPDATE wallets SET balance = 1000000 WHERE character_id = $1 AND kind = 'cash'", [characterId]).catch((e: unknown) => e);
    expect(pgCode(err)).toBe('42501');
    const err2 = await db.query("INSERT INTO wallets (character_id, kind, balance) VALUES (NULL, 'system', 50)").catch((e: unknown) => e);
    expect(pgCode(err2)).toBeDefined();
    expect(await getBalances(db, characterId)).toEqual({ cash: 5, bank: 0 });
  });

  it('refuses unbalanced transactions and transactions without entries at commit', async () => {
    const { db } = env!;
    const { characterId } = await makeCharacter(db);
    const unbalanced = await db
      .tx(async (tx) => {
        const { rows } = await tx.query<{ id: string }>("INSERT INTO ledger_transactions (idempotency_key, character_id, reason) VALUES ('unbalanced-1', $1, 'test.raw') RETURNING id", [characterId]);
        await tx.query("INSERT INTO ledger_entries (transaction_id, wallet_id, amount) SELECT $1, id, 500 FROM wallets WHERE character_id = $2 AND kind = 'cash'", [rows[0]!.id, characterId]);
      })
      .catch((e: unknown) => e);
    expect((unbalanced as Error).message).toMatch(/unbalanced/);
    const empty = await db.tx(async (tx) => {
      await tx.query("INSERT INTO ledger_transactions (idempotency_key, character_id, reason) VALUES ('no-entries-1', $1, 'test.raw')", [characterId]);
    }).catch((e: unknown) => e);
    expect((empty as Error).message).toMatch(/no entries/);
    expect(await getBalances(db, characterId)).toEqual({ cash: 0, bank: 0 });
  });

  it('is append-only (no UPDATE, DELETE or TRUNCATE)', async () => {
    const { db } = env!;
    const { characterId } = await makeCharacter(db, { cash: 10 });
    for (const sql of [
      'UPDATE ledger_entries SET amount = amount * 2',
      'DELETE FROM ledger_entries',
      'UPDATE ledger_transactions SET reason = \'tampered\'',
      'DELETE FROM ledger_transactions',
      'TRUNCATE ledger_entries, ledger_transactions CASCADE',
    ]) {
      const err = await db.query(sql).catch((e: unknown) => e);
      expect(pgCode(err), sql).toBe('42501');
    }
    expect(await getBalances(db, characterId)).toEqual({ cash: 10, bank: 0 });
  });

  it('replays an idempotent operation instead of charging twice, and refuses a different request under the same key', async () => {
    const { db } = env!;
    const { characterId } = await makeCharacter(db, { cash: 1000 });
    const op = { key: `${characterId}:test:retry-key-1`, characterId, reason: 'test.charge', request: { what: 'x' } };
    const body = async () => ({
      result: { charged: 250 },
      lines: [
        { characterId, kind: 'cash' as const, amount: -250 },
        { system: 'system:vendor' as const, amount: 250 },
      ],
    });
    const first = await runLedgerOp(db, op, body);
    const again = await runLedgerOp(db, op, body);
    expect(first.replayed).toBe(false);
    expect(again.replayed).toBe(true);
    expect(again.result).toEqual(first.result);
    expect(again.transactionId).toBe(first.transactionId);
    expect(await getBalances(db, characterId)).toEqual({ cash: 750, bank: 0 });

    await expect(runLedgerOp(db, { ...op, request: { what: 'y' } }, body)).rejects.toMatchObject({ code: 'idempotency_mismatch' });
    await expect(runLedgerOp(db, { ...op, reason: 'test.other' }, body)).rejects.toBeInstanceOf(GameError);
  });

  it('executes concurrent duplicates of one request exactly once', async () => {
    const { db } = env!;
    const { characterId } = await makeCharacter(db, { cash: 1000 });
    const op = { key: `${characterId}:test:dup-key-1`, characterId, reason: 'test.charge', request: { n: 1 } };
    const outcomes = await Promise.all(
      Array.from({ length: 8 }, () =>
        runLedgerOp(db, op, async () => ({
          result: { ok: true },
          lines: [
            { characterId, kind: 'cash' as const, amount: -100 },
            { system: 'system:vendor' as const, amount: 100 },
          ],
        })),
      ),
    );
    expect(outcomes.filter((o) => !o.replayed)).toHaveLength(1);
    expect(new Set(outcomes.map((o) => o.transactionId)).size).toBe(1);
    expect(await getBalances(db, characterId)).toEqual({ cash: 900, bank: 0 });
  });

  it('keeps every balance equal to the sum of its entries after concurrent activity', async () => {
    const { db } = env!;
    const { characterId } = await makeCharacter(db, { cash: 50 });
    await Promise.all(Array.from({ length: 10 }, (_, k) => grant(db, characterId, 10 + k, k)));
    const a = await auditLedger(db);
    expect(a.balanceMismatches).toEqual([]);
    expect(a.unbalancedTransactions).toEqual([]);
    expect(a.negativeBalances).toEqual([]);
    expect(a.ok).toBe(true);
  });
});
