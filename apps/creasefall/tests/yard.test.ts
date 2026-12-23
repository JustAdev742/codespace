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

  it('the tower stands whole, comes down when its one leg goes, and folds itself back up', async () => {
    const { sim, player } = await yardSim();
    // The shed and the jetty are the yard's own as well. The tower alone stands in this row of squares.
    const own = () => [...sim.folds.pieces.values()].filter((p) => p.owner < 0 && p.k === -8);
    const whole = own().length;
    expect(whole).toBe(14);
    run(sim, player, 60);
    expect(own()).toHaveLength(whole);
    const legs = own().filter((p) => p.grounded);
    expect(legs).toHaveLength(1);
    sim.folds.damage(legs[0]!.id, 9999, player.id, 'band', legs[0]!, { x: 0, y: 0, z: 1 });
    const events = run(sim, player, 240);
    expect(own()).toHaveLength(0);
    expect(events.filter((e) => e.type === 'tower')).toEqual([{ type: 'tower', phase: 'cut' }]);
    const later = run(sim, player, Math.ceil(BALANCE.yard.towerRefold / DT));
    expect(later.filter((e) => e.type === 'tower')).toEqual([{ type: 'tower', phase: 'back' }]);
    expect(own()).toHaveLength(whole);
  });

  it('losing one upper piece mends that piece and leaves the rest alone', async () => {
    const { sim, player } = await yardSim();
    const before = [...sim.folds.pieces.values()], top = before.filter((p) => p.k === -8).at(-1)!;
    sim.folds.damage(top.id, 9999, player.id, 'band', top, { x: 0, y: 0, z: 1 });
    run(sim, player, Math.ceil(BALANCE.yard.towerRefold / DT) + 10);
    expect(sim.folds.pieces.size).toBe(before.length);
    expect(before.filter((p) => sim.folds.pieces.has(p.id))).toHaveLength(before.length - 1);
  });

  it('the high ring can be reached by running up your own slopes, and is timed', async () => {
    const { sim, mode, player } = await yardSim();
    player.place(YARD.climbStand.x + 1, GROUND + 0.05, YARD.climbStand.z, 0);
    const start = run(sim, player, 2, (i) => ({ buttons: i === 0 ? Button.Interact : 0 }));
    expect(start.some((e) => e.type === 'climb' && e.phase === 'start')).toBe(true);
    expect(mode.climb.running).toBe(true);
    const run_ = (YARD.ring.h / BALANCE.fold.level) * BALANCE.fold.cell;
    player.place(YARD.ring.x, GROUND + 0.05, YARD.ring.z + run_ + 1.5, 0);
    const events = run(sim, player, 60 * 12, (i) => ({ piece: i === 0 ? 1 : -1, buttons: Button.Place | Button.Sprint, moveY: 1 }));
    const end = events.find((e) => e.type === 'climb' && e.phase === 'end');
    expect(end?.type === 'climb' && end.time).toBeGreaterThan(1);
    expect(mode.climb.running).toBe(false);
  });

  it('never keeps more folded pieces than the yard allows, and drops the oldest first', async () => {
    const { sim, player } = await yardSim();
    const max = BALANCE.yard.maxPieces;
    let n = 0, first = -1;
    for (let j = 0; j < 3; j++) for (const dir of [0, 1]) for (let k = -21; k < -3; k++) for (let i = -3; i < 3; i++) {
      if (n >= max) break;
      const p = sim.folds.put({ kind: 0, i, j, k, dir }, 0, player.id);
      if (typeof p === 'string') continue;
      if (first < 0) first = p.id;
      n++;
    }
    expect(sim.folds.pieces.size).toBeGreaterThan(max);
    run(sim, player, 60);
    expect(sim.folds.pieces.size).toBeLessThanOrEqual(max);
    expect(sim.folds.pieces.has(first)).toBe(false);
  });

  it('a stung sparring partner folds a wall, and cuts a window in it if the wall blocks its own view', async () => {
    let blocked = 0;
    for (let seed = 1; seed <= 8; seed++) {
      const { sim, mode, player } = await yardSim(seed);
      const partner = mode.sparrer!, brain = partner.brain;
      if (brain.kind !== 'sparrer') throw new Error('not a sparring partner');
      brain.active = true;
      player.place(partner.pos.x + 9, GROUND + 0.05, partner.pos.z, Math.PI / 2);
      run(sim, player, 60);
      sim.damage(partner, 20, player.id, 'band', partner.pos, { x: 1, y: 0, z: 0 }, false, 9);
      const events = run(sim, player, 80);
      const wall = events.find((e) => e.type === 'fold' && e.fighter === partner.id);
      expect(wall?.type === 'fold' && wall.kind).toBe(0);
      const sees = brain.seen > 0;
      const later = run(sim, player, 100);
      if (!sees) { blocked++; expect(later.some((e) => e.type === 'cut' && e.fighter === partner.id)).toBe(true); }
      expect(partner.folding).toBe(-1);
    }
    expect(blocked).toBeGreaterThanOrEqual(4);
  });
});
