import { describe, expect, it } from 'vitest';
import { BALANCE, DT } from '../src/config/balance.ts';
import { GROUND, YARD } from '../src/sim/yard.ts';
import { Button } from '../src/sim/types.ts';
import { run, yardSim } from './helpers.ts';

describe('proof yard', () => {
  it('a defeated target tells who, with what and from where, then refolds', async () => {
    const { sim, player } = await yardSim();
    const dummy = sim.fighters[1]!;
    sim.damage(dummy, 999, player.id, 'band', dummy.pos, { x: 0, y: 0, z: -1 }, true, 23);
    expect(dummy.alive).toBe(false);
    expect(dummy.report).toMatchObject({ by: player.id, cause: 'band', headshot: true });
    expect(dummy.report!.distance).toBeGreaterThan(10);
    run(sim, player, Math.ceil(BALANCE.yard.dummyRefold / DT) + 2);
    expect(dummy.alive).toBe(true);
    expect(dummy.health).toBe(100);
  });

  it('the ring drill starts at the bell, scores hits and ends on time', async () => {
    const { sim, mode, player } = await yardSim();
    player.place(YARD.bell.x, GROUND + 0.05, YARD.bell.z + 1.1, 0);
    const start = run(sim, player, 2, (i) => ({ buttons: i === 0 ? Button.Interact : 0 }));
    expect(start.some((e) => e.type === 'drill' && e.phase === 'start')).toBe(true);
    let scored = 0;
    let end;
    for (let i = 0; i < (BALANCE.yard.drillSeconds + 3) / DT && !end; i++) {
      const events = run(sim, player, 1);
      end = events.find((e) => e.type === 'drill' && e.phase === 'end');
      const up = sim.discs.find((d) => d.up);
      if (up && i % 50 === 0) { sim.hitDisc(up, { x: up.x, y: up.y, z: up.z }, player); scored++; }
    }
    expect(end?.type === 'drill' && end.hits).toBe(scored);
    expect(mode.drill.score).toBeGreaterThanOrEqual(scored * BALANCE.yard.drillBull);
    expect(sim.discs.every((d) => !d.up)).toBe(true);
  });

  it('the sparring partner needs line of sight and time to react', async () => {
    const { sim, mode, player } = await yardSim();
    const partner = mode.sparrer!;
    if (partner.brain.kind === 'sparrer') partner.brain.active = true;
    // Behind the house: no line of sight, no shots.
    player.place(-52, GROUND + 0.05, 9, 0);
    expect(run(sim, player, 300).some((e) => e.type === 'shot')).toBe(false);
    // In the open: shots, but not before the reaction time.
    player.place(-20, GROUND + 0.05, 5, Math.PI / 2);
    const early = run(sim, player, Math.floor(BALANCE.yard.sparrerReaction / DT) - 2);
    expect(early.some((e) => e.type === 'shot')).toBe(false);
    expect(run(sim, player, 240).some((e) => e.type === 'shot' && e.fighter === partner.id)).toBe(true);
  });

  it('ink hurts, and laminate halves it', async () => {
    const { sim, player } = await yardSim();
    player.place(0, -0.6, 66, 0);
    const events = run(sim, player, 61);
    const wet = events.flatMap((e) => (e.type === 'damage' && e.cause === 'ink' ? [e] : []));
    expect(wet.length).toBeGreaterThan(0);
    expect(wet[0]!.amount).toBe(Math.round(BALANCE.ink.damagePerSecond * BALANCE.ink.tickInterval * BALANCE.ink.laminateScale));
  });
});
