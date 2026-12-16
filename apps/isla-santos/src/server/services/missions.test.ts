import { afterAll, describe, expect, it } from 'vitest';
import { catalog } from '../../shared/services/catalog';
import { missionPayout } from '../../shared/services/rules';
import { getBalances } from '../db/repo/ledger';
import { getCharacter } from '../db/repo/characters';
import { listProgress } from '../db/repo/missions';
import { silentLogger } from '../log';
import { openTestDb } from '../testing/testEnv';
import { makeCharacter } from '../testing/fixtures';
import { MissionService } from './missions';

const env = await openTestDb();

describe.skipIf(!env)('missions (PostgreSQL)', () => {
  afterAll(async () => env?.drop());
  let now = Date.UTC(2026, 11, 16, 9, 0, 0);
  const svc = () => new MissionService(env!.db, silentLogger(), () => now);

  it('pays only for server-observed checkpoints in a plausible time, exactly once', async () => {
    const { db } = env!;
    const def = catalog.mission('mission:paper_trail')!;
    const { characterId } = await makeCharacter(db, { cash: 0 });
    const m = svc();
    const started = await m.start(characterId, def.id, 'session-1');
    await expect(m.start(characterId, def.id, 'session-1')).rejects.toMatchObject({ code: 'invalid_state' });

    // nothing observed yet
    await expect(m.complete(characterId, started.attemptId)).rejects.toMatchObject({ code: 'invalid_state' });
    // far from the first checkpoint: not counted; the second before the first: not counted
    expect(await m.observe(characterId, 5000, 5000)).toBeNull();
    const [cp0, cp1] = def.checkpoints;
    expect(await m.observe(characterId, cp1!.position[0], cp1!.position[1])).toBeNull();
    now += 20_000;
    expect(await m.observe(characterId, cp0!.position[0] + 5, cp0!.position[1] - 5)).toBe(0);
    now += 10_000;
    expect(await m.observe(characterId, cp1!.position[0], cp1!.position[1])).toBe(1);

    // 30 s is faster than physically possible for this route
    expect(def.minDurationS).toBeGreaterThan(30);
    await expect(m.complete(characterId, started.attemptId)).rejects.toThrow(/implausibly fast/);
    expect(await getBalances(db, characterId)).toEqual({ cash: 0, bank: 0 });

    now += (def.parS - 30) * 1000; // finish exactly at par time: full bonus
    const paid = await m.complete(characterId, started.attemptId);
    const expected = missionPayout(def, def.parS);
    expect(paid).toMatchObject({ cash: expected.cash, xp: def.xp, missionId: def.id });
    expect(await getBalances(db, characterId)).toEqual({ cash: expected.cash, bank: 0 });
    expect((await getCharacter(db, characterId))!.repXp).toBe(def.xp);

    // a retry returns the same result without paying again
    const again = await m.complete(characterId, started.attemptId);
    expect(again).toEqual(paid);
    expect(await getBalances(db, characterId)).toEqual({ cash: expected.cash, bank: 0 });
    const [progress] = await listProgress(db, characterId);
    expect(progress).toMatchObject({ missionId: def.id, completions: 1, totalEarned: expected.cash });

    // cooldown before the next paid run
    await expect(m.start(characterId, def.id, 'session-1')).rejects.toMatchObject({ code: 'invalid_state' });
    now += def.cooldownS * 1000;
    const second = await m.start(characterId, def.id, 'session-1');
    await m.abandon(characterId, second.attemptId);
    await expect(m.complete(characterId, second.attemptId)).rejects.toMatchObject({ code: 'invalid_state' });
  });

  it('enforces heist prerequisites, level requirements and attempt ownership', async () => {
    const { db } = env!;
    const m = svc();
    const low = await makeCharacter(db);
    await expect(m.start(low.characterId, 'mission:trust_recon', null)).rejects.toMatchObject({ code: 'forbidden' });
    const crew = await makeCharacter(db, { level: 6 });
    await expect(m.start(crew.characterId, 'mission:trust_job', null)).rejects.toThrow(/Recon first/);
    await expect(m.start(crew.characterId, 'mission:nope', null)).rejects.toMatchObject({ code: 'not_found' });
    const attempt = await m.start(crew.characterId, 'mission:trust_recon', null);
    // another character cannot complete or abandon it
    await expect(m.complete(low.characterId, attempt.attemptId)).rejects.toMatchObject({ code: 'not_found' });
    await expect(m.abandon(low.characterId, attempt.attemptId)).rejects.toMatchObject({ code: 'not_found' });
    await expect(m.complete(crew.characterId, 'not-a-uuid')).rejects.toMatchObject({ code: 'bad_request' });
  });
});
