/**
 * Ledger throughput benchmark, in-process against the real PostgreSQL (test database, a
 * throwaway schema dropped afterwards):
 *
 *   npx tsx tests/load/ledger-bench.ts --characters 32 --ops 4000 --concurrency 16
 *
 * Phase "spread": `ops` wallet transfers (bank -> cash, 1 unit) spread over many characters,
 * `concurrency` in flight: each is a full ledger transaction (character row lock, wallet
 * locks, idempotency check, balanced entries, deferred balance checks).
 * Phase "hot": the same against ONE character, which serialises on its row lock: the
 * worst case for a single player spamming purchases.
 * Then the ledger audit must report no inconsistency.
 */
import { randomBytes } from 'node:crypto';
import { parseArgs } from 'node:util';
import { auditLedger } from '../../src/server/db/repo/ledger';
import { Economy } from '../../src/server/services/economy';
import { grant, makeCharacter } from '../../src/server/testing/fixtures';
import { openTestDb } from '../../src/server/testing/testEnv';

const { values: args } = parseArgs({
  options: {
    characters: { type: 'string', default: '32' },
    ops: { type: 'string', default: '4000' },
    concurrency: { type: 'string', default: '16' },
  },
});
const CHARACTERS = Number(args.characters);
const OPS = Number(args.ops);
const CONCURRENCY = Number(args.concurrency);

const env = await openTestDb();
if (!env) process.exit(1);
try {
  const eco = new Economy(env.db, env.log);
  const ids: string[] = [];
  for (let i = 0; i < CHARACTERS; i++) {
    const c = await makeCharacter(env.db, { bank: 10_000_000 });
    ids.push(c.characterId);
  }
  await grant(env.db, ids[0]!, 0, 1); // warm-up

  const run = async (pick: (i: number) => string) => {
    const lat = new Float64Array(OPS);
    let next = 0;
    const t0 = performance.now();
    await Promise.all(
      Array.from({ length: CONCURRENCY }, async () => {
        for (let i = next++; i < OPS; i = next++) {
          const s = performance.now();
          await eco.transfer(pick(i), `bench_${randomBytes(8).toString('hex')}`, { from: 'bank', amount: 1 });
          lat[i] = performance.now() - s;
        }
      }),
    );
    const wall = performance.now() - t0;
    lat.sort();
    const pct = (p: number) => Math.round(lat[Math.min(OPS - 1, Math.ceil((p / 100) * OPS) - 1)]! * 100) / 100;
    return { ops: OPS, wallMs: Math.round(wall), perSecond: Math.round(OPS / (wall / 1000)), p50Ms: pct(50), p95Ms: pct(95), p99Ms: pct(99), maxMs: pct(100) };
  };

  const spread = await run((i) => ids[i % ids.length]!);
  const hot = await run(() => ids[0]!);
  const audit = await auditLedger(env.db);
  console.log(
    JSON.stringify(
      {
        characters: CHARACTERS, concurrency: CONCURRENCY, poolMax: env.cfg.db.poolMax,
        spread, hot, txRetries: env.db.txRetries,
        audit: { ok: audit.ok, transactions: audit.transactions, wallets: audit.wallets },
      },
      null,
      2,
    ),
  );
  if (!audit.ok) process.exitCode = 1;
} finally {
  await env.drop();
}
