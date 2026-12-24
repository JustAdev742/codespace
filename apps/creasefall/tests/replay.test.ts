import { describe, expect, it } from 'vitest';
import { BALANCE, DT } from '../src/config/balance.ts';
import { Tape } from '../src/replay/tape.ts';
import { MatchMode } from '../src/sim/matchMode.ts';
import { initPhysics } from '../src/sim/physics.ts';
import { Sim } from '../src/sim/sim.ts';
import type { InputCommand, SimEvent } from '../src/sim/types.ts';
import { buildIsland } from '../src/sim/island/island.ts';
import { emptyCommand, fuzz, yardSim } from './helpers.ts';

const command = (o: Partial<InputCommand>): InputCommand => ({ ...emptyCommand(), ...o });
const near = (a: number, b: number): void => expect(Math.abs(a - b)).toBeLessThan(1e-3);

describe('the tape of the last seconds', () => {
  it('shows everybody exactly where they were, tick by tick', async () => {
    const { sim, player } = await yardSim(3);
    const tape = new Tape(3), was = new Map<number, Array<[number, number, number, number, string, number]>>(), moves = fuzz(11, 400);
    for (const c of moves) {
      sim.step(new Map([[player.id, c]]));
      tape.record(sim, sim.drain());
      was.set(sim.tick, sim.fighters.map((f) => [f.pos.x, f.pos.y, f.pos.z, f.yaw, f.motion, f.weapon ? f.weapon.mag : -1]));
    }
    expect(tape.last).toBe(sim.tick);
    expect(tape.last - tape.first + 1).toBe(Math.ceil(3 / DT));
    const stage = tape.stage(sim);
    let ticks = 1;
    do {
      const rows = was.get(stage.tick)!, before = was.get(stage.tick - 1);
      expect(stage.sim.fighters).toHaveLength(rows.length);
      for (const [i, [x, y, z, yaw, motion, mag]] of rows.entries()) {
        const f = stage.sim.fighters[i]!;
        near(f.pos.x, x); near(f.pos.y, y); near(f.pos.z, z); near(f.yaw, yaw);
        expect(f.motion).toBe(motion);
        expect(f.weapon ? f.weapon.mag : -1).toBe(mag);
        // Between two ticks a body is drawn on the way from the last one.
        if (before && stage.tick > tape.first) near(f.prevPos.x, before[i]![0]);
      }
      ticks++;
    } while (stage.step());
    expect(ticks - 1).toBe(tape.last - tape.first + 1);
    sim.physics.dispose();
  });

  it('plays the same events again, and the hits add up to what was lost', async () => {
    const { sim, player } = await yardSim(5);
    const tape = new Tape(7), heard: SimEvent[] = [], from = sim.fighters.find((f) => f.brain.kind === 'still')!;
    for (let i = 0; i < 120; i++) {
      if (i === 30 || i === 50 || i === 60) sim.damage(player, 24, from.id, 'band', { ...player.pos }, { x: 0, y: 0, z: 1 }, i === 60, 12);
      sim.step(new Map([[player.id, command({ moveY: 1 })]]));
      const events = sim.drain();
      heard.push(...events);
      tape.record(sim, events);
    }
    const stage = tape.stage(sim), again: SimEvent[] = [...tape.frame(tape.first)!.events];
    for (let e = stage.step(); e; e = stage.step()) again.push(...e);
    expect(again).toEqual(heard);
    const hits = tape.hits(player.id);
    expect(hits).toHaveLength(3);
    expect(hits.every((h) => h.by === from.id && h.cause === 'band')).toBe(true);
    near(hits.reduce((n, h) => n + h.amount, 0), 200 - player.health - player.laminate);
    sim.physics.dispose();
  });

  it('has every folded piece as it stood then: not yet folded, whole, cut, and gone', async () => {
    const { sim, player } = await yardSim(8);
    const tape = new Tape(5), stood = new Map<number, string>();
    const picture = (s: Sim): string => [...s.folds.pieces.values()].sort((a, b) => a.id - b.id).map((p) => `${p.id}:${p.cut}:${p.hp > 0 ? 1 : 0}:${p.hitTick}:${p.litAt}`).join(' ');
    for (let i = 0; i < 260; i++) {
      const c = command({ piece: i === 5 ? 0 : -1, moveX: i > 60 && i < 120 ? 1 : 0, lookYaw: i > 130 && i < 200 ? 0.03 : 0, buttons: i > 12 ? 1 << 10 : 0 });
      sim.step(new Map([[player.id, c]]));
      const mine = [...sim.folds.pieces.values()].filter((p) => p.owner === player.id);
      if (i === 200) sim.folds.remove(mine[0]!, 'broken', player.id);
      if (i === 210) { mine[1]!.cut = 1; sim.folds.touch(mine[1]!); }
      tape.record(sim, sim.drain());
      stood.set(sim.tick, picture(sim));
    }
    expect(new Set(stood.values()).size).toBeGreaterThan(4);
    const stage = tape.stage(sim);
    do expect(picture(stage.sim)).toBe(stood.get(stage.tick)); while (stage.step());
    // The same after jumping about.
    for (const t of [tape.last - 3, tape.first + 40, tape.last - 60]) { stage.seek(t); expect(picture(stage.sim)).toBe(stood.get(t)); }
    // The real pieces were never touched.
    expect(picture(sim)).toBe(stood.get(sim.tick));
    sim.physics.dispose();
  });

  it('leaves the match exactly as it would have been without it', async () => {
    await initPhysics();
    const island = buildIsland();
    const play = (taped: boolean): string => {
      const mode = new MatchMode({ bots: 30, difficulty: 'even' }), sim = new Sim(77, island, mode), tape = new Tape(2), script = fuzz(4, 500);
      for (const [i, c] of script.entries()) {
        sim.step(new Map([[mode.player.id, c]]));
        const events = sim.drain();
        if (!taped) continue;
        tape.record(sim, events);
        if (i === 300) { const s = tape.stage(sim); for (let n = 0; n < 60; n++) s.step(); s.seek(tape.first); }
      }
      const d = sim.hash();
      sim.physics.dispose();
      return d;
    };
    expect(play(true)).toBe(play(false));
  });

  it('costs next to nothing with a hundred fighters', async () => {
    await initPhysics();
    const mode = new MatchMode({ bots: BALANCE.match.bots, difficulty: 'even' }), sim = new Sim(6, buildIsland(), mode), tape = new Tape();
    const spent: number[] = [];
    for (let i = 0; i < 600; i++) {
      sim.step(new Map([[mode.player.id, emptyCommand()]]));
      const events = sim.drain(), t = performance.now();
      tape.record(sim, events);
      spent.push(performance.now() - t);
    }
    spent.sort((a, b) => a - b);
    expect(spent[300]!).toBeLessThan(0.5);
    sim.physics.dispose();
  });
});
