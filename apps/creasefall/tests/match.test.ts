import { beforeAll, describe, expect, it } from 'vitest';
import { BALANCE, DT, GADGETS, LOOT, SKILLS, WEAPONS } from '../src/config/balance.ts';
import { Flood, floodLength, leanAt, planFlood } from '../src/sim/flood.ts';
import { HILLS, LANDMARKS, placeAt } from '../src/sim/island/plan.ts';
import { buildIsland } from '../src/sim/island/island.ts';
import { MatchMode } from '../src/sim/matchMode.ts';
import type { MatchOptions } from '../src/sim/matchMode.ts';
import { initPhysics } from '../src/sim/physics.ts';
import { Sim } from '../src/sim/sim.ts';
import type { Fighter } from '../src/sim/fighter.ts';
import type { Level, SimEvent } from '../src/sim/types.ts';
import { Button } from '../src/sim/types.ts';
import { emptyCommand, fieldSim, run } from './helpers.ts';

let island: Level;
beforeAll(async () => { await initPhysics(); island = buildIsland(); });

const match = (o: Partial<MatchOptions> = {}, seed = 5): { sim: Sim; mode: MatchMode; you: Fighter } => {
  const mode = new MatchMode({ bots: 0, difficulty: 'even', ...o });
  const sim = new Sim(seed, island, mode);
  return { sim, mode, you: mode.player };
};
const secs = (s: number): number => Math.round(s / DT);

describe('the closing ink', () => {
  it('has six phases, tells each line at least 45 seconds ahead, and fills 10 to 12 minutes', () => {
    const { phases } = BALANCE.flood;
    expect(phases).toHaveLength(6);
    for (const p of phases) expect(p.hold).toBeGreaterThanOrEqual(45);
    expect(floodLength() / 60).toBeGreaterThanOrEqual(10);
    expect(floodLength() / 60).toBeLessThanOrEqual(12);
  });

  it.each(HILLS.map((h, n) => [h.name, n] as const))('leaves %s as the last dry land, with less of it after each phase', (_, n) => {
    const hill = HILLS[n]!, lines = planFlood(island, hill);
    let before = Infinity;
    for (const [i, line] of lines.entries()) {
      let dry = 0, elsewhere = 0, on = 0;
      for (let z = -520; z < 520; z += 10) for (let x = -520; x < 520; x += 10) {
        const d = Math.hypot(x - hill.x, z - hill.z);
        if (island.heightAt(x, z) <= line.base + leanAt(line.lean, d) || island.heightAt(x, z) <= 0.3) continue;
        dry++;
        if (d < hill.radius) on++; else elsewhere++;
      }
      expect(dry).toBeLessThan(before);
      before = dry;
      if (i > 0) { expect(line.base).toBeGreaterThanOrEqual(lines[i - 1]!.base); expect(line.lean).toBeGreaterThanOrEqual(lines[i - 1]!.lean); }
      expect(on).toBeGreaterThan(0);
      if (i >= 4) expect(elsewhere).toBe(0);
    }
  });

  it('keeps to its timetable, never falls, and announces every change', () => {
    const { sim, mode, you } = match({ hill: 3, watch: true });
    // Nobody left to win: only the clock runs.
    mode.over = true;
    const at: Array<[number, string]> = [];
    let last = -1, tick = 0;
    for (; tick < secs(floodLength() + 5); tick++) {
      mode.flood.step(sim);
      for (const e of sim.drain()) if (e.type === 'flood') at.push([tick * DT, e.stage]);
      expect(sim.ink.level).toBeGreaterThanOrEqual(last - 1e-9);
      last = sim.ink.level;
    }
    const plan: number[] = [0];
    for (const p of BALANCE.flood.phases) plan.push(plan.at(-1)! + p.hold, plan.at(-1)! + p.hold + p.rise);
    expect(at.map((a) => a[1])).toEqual(['calm', ...BALANCE.flood.phases.flatMap((_, i) => ['rise', i === 5 ? 'sink' : 'calm'])]);
    at.forEach(([t], i) => expect(Math.abs(t - plan[i]!)).toBeLessThan(0.2));
    expect(sim.ink.level).toBeGreaterThan(mode.flood.lines[5]!.base);
    expect(you.alive).toBe(false);
  });

  it('stands exactly where the map said it would', () => {
    const { sim, mode } = match({ hill: 1, watch: true });
    const f: Flood = mode.flood, probe = [[-300, 200], [100, -100], [338, -322]] as const, told = probe.map(([x, z]) => f.nextAt(x, z));
    for (let i = 0; i < secs(BALANCE.flood.phases[0].hold + BALANCE.flood.phases[0].rise) + 3; i++) f.step(sim);
    probe.forEach(([x, z], i) => expect(sim.ink.level + sim.ink.lift(x, z)).toBeCloseTo(told[i]!, 3));
    expect(f.phase).toBe(1);
  });
});

describe('the start', () => {
  it('waits in the lamp, unseen and unhurt, until you jump', () => {
    const { sim, you } = match();
    run(sim, you, secs(2), () => ({}));
    expect(you.away).toBe(true);
    expect(sim.damage(you, 50, 0, 'band', you.pos, you.pos, false, 1)).toBe(0);
    const events = run(sim, you, 3, (t) => ({ buttons: t === 0 ? Button.Jump : 0 }));
    expect(events.some((e) => e.type === 'launch')).toBe(true);
    expect(you.motion).toBe('glide');
    expect(you.flight).toBe(true);
  });

  it('throws out whoever does not leave by themselves', () => {
    const { sim, you } = match();
    run(sim, you, secs(BALANCE.flight.latest) + 3);
    expect(you.away).toBe(false);
  });

  it('glides to every landmark, lands without a scratch and holds nothing yet', () => {
    for (const l of LANDMARKS) {
      const { sim, you } = match();
      run(sim, you, secs(0.6));
      you.yaw = Math.atan2(-l.x, -l.z);
      run(sim, you, 1, () => ({ buttons: Button.Jump }));
      let took = 0;
      for (; took < secs(40) && !you.grounded; took++) {
        const d = Math.hypot(l.x - you.pos.x, l.z - you.pos.z), h = you.pos.y - island.heightAt(l.x, l.z);
        const want = Math.atan2(-(l.x - you.pos.x), -(l.z - you.pos.z));
        run(sim, you, 1, () => ({ lookYaw: Math.atan2(Math.sin(want - you.yaw), Math.cos(want - you.yaw)) * 0.2, lookPitch: ((h * 5.2 > d + 12 ? -0.6 : 0) - you.pitch) * 0.2 }));
      }
      expect(you.grounded, l.id).toBe(true);
      expect(Math.hypot(you.pos.x - l.x, you.pos.z - l.z), l.id).toBeLessThan(l.radius + 25);
      expect(you.health).toBe(100);
      expect(took * DT).toBeLessThan(30);
      expect(you.weapon).toBeNull();
    }
  });
});

describe('loot', () => {
  it('fills every landmark, and the same way for the same seed', () => {
    const a = match({}, 11).sim.loot, b = match({}, 11).sim.loot, c = match({}, 12).sim.loot;
    expect([...a.items.values()]).toEqual([...b.items.values()]);
    expect([...a.items.values()]).not.toEqual([...c.items.values()]);
    for (const l of LANDMARKS) {
      const here = [...a.items.values()].filter((i) => placeAt(i.x, i.z) === l.id);
      expect(here.filter((i) => i.kind === 'weapon').length, l.id).toBeGreaterThanOrEqual(4);
      expect(a.envelopes.filter((e) => e.place === l.id).length, l.id).toBeGreaterThanOrEqual(2);
    }
  });

  it('picks up what you walk over, up to what you can carry', async () => {
    const sim = await fieldSim(), f = sim.spawn('A', { kind: 'player' }, 0, 0, 0, 0);
    f.slots = [null, null, null]; f.laminate = 0;
    sim.loot.put({ kind: 'weapon', weapon: 'band', rarity: 2, mag: 30 }, 0, 0, -2);
    sim.loot.put({ kind: 'refill', weapon: 'band', amount: LOOT.most.band + 50 }, 0, 0, -3);
    sim.loot.put({ kind: 'sleeve', amount: 2 }, 0, 0, -4);
    const events = run(sim, f, 90, () => ({ moveY: 1 }));
    expect(f.slots[0]).toMatchObject({ id: 'band', rarity: 2, mag: 30 });
    expect(f.refills.band).toBe(LOOT.most.band);
    expect(f.sleeves).toBe(2);
    expect(events.filter((e) => e.type === 'pickup')).toHaveLength(3);
    // The rest stays where it was.
    expect([...sim.loot.items.values()]).toMatchObject([{ kind: 'refill', amount: 50 }]);
  });

  it('never swaps a weapon by itself, and puts the old one down when you ask', async () => {
    const sim = await fieldSim(), f = sim.spawn('A', { kind: 'player' }, 0, 0, 0, 0);
    f.slots = [{ id: 'band', rarity: 0, mag: 7 }, { id: 'punch', rarity: 0, mag: 5 }, { id: 'wax', rarity: 0, mag: 3 }];
    sim.loot.put({ kind: 'weapon', weapon: 'stapler', rarity: 3, mag: 35 }, 0.6, 0, 0);
    run(sim, f, 30);
    expect(f.slots.map((s) => s!.id)).toEqual(['band', 'punch', 'wax']);
    run(sim, f, 2, (t) => ({ buttons: t === 0 ? Button.Interact : 0 }));
    expect(f.slots[0]).toMatchObject({ id: 'stapler', rarity: 3 });
    expect([...sim.loot.items.values()]).toMatchObject([{ weapon: 'band', mag: 7 }]);
  });

  it('gives better things from envelopes, once', () => {
    const { sim, mode, you } = match({ watch: true });
    const e = sim.loot.envelopes[0]!, before = sim.loot.items.size;
    sim.loot.open(e, you);
    const got = sim.loot.items.size - before;
    expect(got).toBeGreaterThanOrEqual(3);
    sim.loot.open(e, you);
    expect(sim.loot.items.size - before).toBe(got);
    let floor = 0, inside = 0, nf = 0, ne = 0;
    for (const i of sim.loot.items.values()) if (i.kind === 'weapon') { if (i.born < 0) { floor += i.rarity; nf++; } }
    for (const x of sim.loot.envelopes.slice(1)) sim.loot.open(x, you);
    for (const i of sim.loot.items.values()) if (i.kind === 'weapon' && i.born >= 0) { inside += i.rarity; ne++; }
    expect(inside / ne).toBeGreaterThan(floor / nf + 0.6);
    expect(mode.left).toBe(0);
  });

  it('spills everything a defeated fighter carried', () => {
    const { sim, mode } = match({ bots: 2 });
    const [, a, b] = mode.field as [Fighter, Fighter, Fighter];
    for (const f of [a, b]) { f.away = false; f.flight = false; }
    a.place(-262, island.heightAt(-262, -200), -200, 0);
    a.slots = [{ id: 'compass', rarity: 4, mag: 2 }, null, null]; a.refills.compass = 9; a.sheets = [40, 20, 0]; a.pastes = 1;
    sim.damage(a, 500, b.id, 'band', a.pos, a.pos, false, 10);
    const before = sim.loot.items.size, events = run(sim, mode.player, 1);
    expect(sim.loot.items.size - before).toBe(5);
    expect(events.find((e) => e.type === 'out')).toMatchObject({ fighter: a.id, by: b.id, cause: 'band', place: 3, left: 2 });
    expect(b.tally.defeats).toBe(1);
  });
});

describe('mending', () => {
  const setup = async (): Promise<{ sim: Sim; f: Fighter }> => {
    const sim = await fieldSim(), f = sim.spawn('A', { kind: 'player' }, 0, 0, 0, 0);
    f.slots = [{ id: 'band', rarity: 0, mag: 30 }, null, null]; f.laminate = 0; f.health = 30; f.sleeves = 1; f.pastes = 1;
    return { sim, f };
  };

  it('puts on laminate with 4 and pastes tears with 5, each in its own time', async () => {
    const { sim, f } = await setup(), M = BALANCE.mend;
    run(sim, f, secs(M.sleeveTime) - 3, (t) => ({ slot: t === 0 ? 3 : -1 }));
    expect(f.laminate).toBe(0);
    run(sim, f, 8);
    expect(f.laminate).toBe(M.sleeve);
    expect(f.sleeves).toBe(0);
    run(sim, f, secs(M.pasteTime) + 5, (t) => ({ slot: t === 0 ? 4 : -1 }));
    expect(f.health).toBe(30 + M.paste);
    expect(f.pastes).toBe(0);
  });

  it('stops at once when you fire, and uses nothing up', async () => {
    const { sim, f } = await setup();
    run(sim, f, 20, (t) => ({ slot: t === 0 ? 3 : -1 }));
    expect(f.mending).toBe('sleeve');
    const events = run(sim, f, 20, (t) => ({ buttons: t < 10 ? Button.Fire : 0 }));
    expect(f.mending).toBeNull();
    expect(f.sleeves).toBe(1);
    expect(events.some((e) => e.type === 'shot')).toBe(true);
  });

  it('slows you down, and Reload does whatever is needed most', async () => {
    const { sim, f } = await setup();
    run(sim, f, 60, (t) => ({ moveY: 1, buttons: t === 0 ? Button.Reload : Button.Sprint }));
    expect(f.mending).toBe('paste');
    expect(Math.hypot(f.vel.x, f.vel.z)).toBeLessThan(BALANCE.move.walk * BALANCE.mend.moveScale + 0.1);
  });
});

describe('decoy, ribbon and the rest of the island', () => {
  it('sends out a copy that takes the shots, then tells its owner who fell for it', () => {
    const { sim, mode, you } = match({ bots: 1 });
    const foe = mode.field[1]!;
    for (const f of mode.field) { f.away = false; f.flight = false; }
    you.place(-262, island.heightAt(-262, -200) + 0.1, -200, 0); foe.place(-262, island.heightAt(-262, -160) + 0.1, -160, 0);
    foe.brain = { kind: 'still' };
    you.gadgets = [{ id: 'decoy', charge: 2 }];
    run(sim, you, 10);
    const events = run(sim, you, 2, (t) => ({ buttons: t === 0 ? Button.Gadget : 0 }));
    const out = events.find((e) => e.type === 'decoy');
    expect(out).toMatchObject({ phase: 'out', fighter: you.id });
    expect(you.gadgets[0]!.charge).toBeCloseTo(1, 6);
    const copy = sim.fighters[(out as { decoy: number }).decoy]!;
    expect(copy.here).toBe(true);
    expect(copy.name).toBe(you.name);
    run(sim, you, 60);
    expect(Math.hypot(copy.pos.x - you.pos.x, copy.pos.z - you.pos.z)).toBeGreaterThan(3);
    sim.damage(copy, 100, foe.id, 'band', copy.pos, copy.pos, false, 20);
    const after = run(sim, you, 1);
    expect(after.find((e) => e.type === 'decoy')).toMatchObject({ phase: 'gone', by: foe.id });
    expect(after.some((e) => e.type === 'out')).toBe(false);
    expect(mode.revealed.get(you.id)?.id).toBe(foe.id);
    expect(foe.tally.defeats).toBe(0);
    expect(copy.here).toBe(false);
  });

  it('pulls you up to a ledge with the ribbon, and costs nothing when it finds no hold', async () => {
    const sim = await fieldSim((b) => { b.box('crate', 0, 0, -18, 8, 9, 6); }), f = sim.spawn('A', { kind: 'player' }, 0, 0, 0, 0);
    f.gadgets = [{ id: 'ribbon', charge: 3 }];
    run(sim, f, 10);
    // At the sky: nothing.
    f.pitch = 0.9;
    const miss = run(sim, f, 3, (t) => ({ buttons: t === 0 ? Button.Gadget : 0 }));
    expect(miss.some((e) => e.type === 'nogadget')).toBe(true);
    expect(f.gadgets[0]!.charge).toBe(3);
    f.pitch = Math.atan2(8.4 - 1.6, 15);
    run(sim, f, 40);
    const events = run(sim, f, 150, (t) => ({ buttons: t === 0 ? Button.Gadget : t > 60 ? Button.Jump * (t % 2) : 0, moveY: t > 30 ? 1 : 0 }));
    expect(events.filter((e) => e.type === 'ribbon').map((e) => (e as { phase: string }).phase)).toEqual(['throw', 'hold', 'end']);
    expect(f.gadgets[0]!.charge).toBeLessThan(3);
    expect(f.pos.y).toBeGreaterThan(8.5);
  });

  it('springs off pleated roofs without a bruise', async () => {
    const sim = await fieldSim((b) => { b.box('pleat', 0, 0, 0, 10, 0.34, 10); }), f = sim.spawn('A', { kind: 'player' }, 0, 14, 0, 0);
    let top = 0;
    const events: SimEvent[] = [];
    for (let i = 0; i < 160; i++) { events.push(...run(sim, f, 1)); if (events.some((e) => e.type === 'spring')) top = Math.max(top, f.pos.y); }
    expect(events.some((e) => e.type === 'spring')).toBe(true);
    expect(top).toBeGreaterThan(3);
    expect(f.health).toBe(100);
  });

  it('charges half for folding inside Corrugate, and the full price outside', () => {
    const { mode, you } = match();
    you.place(282, 9, 268, 0);
    expect(mode.foldCost(you)).toBe(BALANCE.fold.cost * BALANCE.match.corrugateCost);
    you.place(-262, 9, -246, 0);
    expect(mode.foldCost(you)).toBe(BALANCE.fold.cost);
  });

  it('lets a deep flood carry you instead of drowning you on the bottom', () => {
    const { sim, you } = match();
    const x = -120, z = -330, h = island.heightAt(x, z);
    you.away = false; you.flight = false;
    you.place(x, h + 0.05, z, 0);
    run(sim, you, 20);
    sim.ink.level = h + 6;
    run(sim, you, secs(5));
    expect(you.pos.y).toBeGreaterThan(h + 6 - BALANCE.flood.float - 0.3);
    expect(you.health).toBeLessThan(100);
  });

  it('never leaves a fall unanswered: from any height the plane reaches the ground', () => {
    const { sim, you } = match();
    you.away = false; you.flight = false;
    you.place(-18, 120, -200, 0);
    you.motion = 'air';
    // Until it is down: after that a level flight may have ended in the sea, which has its own price.
    run(sim, you, 30);
    run(sim, you, 2, (t) => ({ buttons: t === 0 ? Button.Jump : 0 }));
    for (let t = 0; t < secs(75) && !you.grounded; t++) run(sim, you, 1);
    expect(you.grounded).toBe(true);
    expect(you.health).toBe(100);
  });
});

describe('a whole match', () => {
  it('ends with one winner, everybody placed once, and the numbers adding up', () => {
    const { sim, mode } = match({ bots: 10, watch: true, difficulty: 'sharp' }, 3);
    const none = new Map(), outs: SimEvent[] = [];
    let over: SimEvent | undefined, tick = 0;
    for (; tick < secs(floodLength() + 180) && !over; tick++) { sim.step(none); for (const e of sim.drain()) { if (e.type === 'out') outs.push(e); if (e.type === 'over') over = e; } }
    expect(over).toBeDefined();
    expect(tick * DT / 60).toBeLessThan(14);
    expect(outs).toHaveLength(mode.winner >= 0 ? 9 : 10);
    if (mode.winner >= 0) expect(sim.fighters[mode.winner]!.tally.place).toBe(1);
    expect(mode.field.every((f) => f.tally.place >= 1 && f.tally.place <= 10)).toBe(true);
    const credited = mode.field.reduce((s, f) => s + f.tally.defeats, 0);
    expect(credited).toBe(mode.field.filter((f) => f.report && f.report.by !== f.id && f.report.by >= 0).length);
    // They looted, fought and mended rather than waiting for the ink to decide.
    expect(mode.field.filter((f) => f.tally.shots > 0).length).toBeGreaterThanOrEqual(5);
  }, 60000);

  it('plays out the same way twice from the same seed', () => {
    const a = match({ bots: 8, watch: true }, 21).sim, b = match({ bots: 8, watch: true }, 21).sim, none = new Map();
    for (let i = 0; i < secs(40); i++) { a.step(none); b.step(none); }
    expect(a.hash()).toBe(b.hash());
  }, 60000);

  it('goes to the player who is the last one left', () => {
    const { sim, mode, you } = match({ bots: 1 });
    run(sim, you, 1);
    for (const f of mode.field) f.away = false;
    sim.damage(mode.field[1]!, 500, you.id, 'compass', you.pos, you.pos, true, 40);
    const events = run(sim, you, 2);
    expect(events.find((e) => e.type === 'over')).toMatchObject({ winner: you.id });
    expect(you.tally).toMatchObject({ place: 1, defeats: 1 });
  });
});

it('lets those who go in the same instant share a place, and counts each of them once', () => {
  const { sim, mode, you } = match({ bots: 4 });
  run(sim, you, 1);
  const [, a, b, c, d] = mode.field as [Fighter, Fighter, Fighter, Fighter, Fighter];
  for (const f of mode.field) f.away = false;
  for (const f of [a, b, c]) sim.damage(f, 500, you.id, 'wax', f.pos, you.pos, false, 10);
  const outs = run(sim, you, secs(0.5)).filter((e) => e.type === 'out');
  expect(outs.map((e) => e.place)).toEqual([3, 3, 3]);
  expect(outs.map((e) => e.left)).toEqual([2, 2, 2]);
  expect(you.tally.defeats).toBe(3);
  sim.damage(you, 500, d.id, 'wax', you.pos, d.pos, false, 10);
  sim.damage(d, 500, you.id, 'wax', d.pos, you.pos, false, 10);
  const end = run(sim, you, 3);
  expect(end.filter((e) => e.type === 'out').map((e) => e.place)).toEqual([1, 1]);
  expect(end.find((e) => e.type === 'over')).toMatchObject({ winner: -1 });
});

it('keeps opponents within the promised limits at every difficulty', () => {
  for (const s of Object.values(SKILLS)) {
    expect(s.reaction[0]).toBeGreaterThanOrEqual(0.25);
    expect(s.reaction[1]).toBeLessThanOrEqual(0.6);
  }
  // Skill has nothing that could touch health or damage.
  expect(Object.keys(SKILLS.sharp).sort()).toEqual(['errorDeg', 'judgement', 'name', 'note', 'reaction', 'turn']);
  expect(GADGETS.decoy.charges).toBeGreaterThan(0);
  expect(WEAPONS.band.damage).toBe(24);
  expect(emptyCommand().buttons).toBe(0);
});
