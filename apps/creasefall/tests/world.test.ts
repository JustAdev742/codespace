import { describe, expect, it } from 'vitest';
import { BALANCE, DT, STOCKS } from '../src/config/balance.ts';
import type { Stock } from '../src/config/balance.ts';
import type { Piece } from '../src/sim/build.ts';
import { BURNING, BURNT, FRESH, charOf } from '../src/sim/fire.ts';
import type { Fighter } from '../src/sim/fighter.ts';
import type { Sim } from '../src/sim/sim.ts';
import { Button } from '../src/sim/types.ts';
import type { PieceKind } from '../src/sim/types.ts';
import { GROUND, YARD } from '../src/sim/yard.ts';
import { fieldSim, fuzz, run, yardSim } from './helpers.ts';

const PANEL = 0, SLOPE = 1, BRIDGE = 2;
const secs = (s: number): number => Math.round(s / DT);
const meadow = async (dry: (x: number, z: number) => boolean = () => true): Promise<{ sim: Sim; f: Fighter }> => {
  const sim = await fieldSim(undefined, 1, dry);
  const f = sim.spawn('You', { kind: 'player' }, 60, 0, 60, 0);
  f.gadgets = [{ id: 'fan', charge: 3 }, { id: 'blotter', charge: 2 }];
  f.giveAll(0);
  sim.weather.pin(0, 0);
  return { sim, f };
};
const put = (sim: Sim, kind: number, i: number, j: number, k: number, dir = 0, stock: Stock = 0): Piece => {
  const p = sim.folds.put({ kind: kind as PieceKind, i, j, k, dir }, stock, 0);
  if (typeof p === 'string') throw new Error(p);
  return p;
};
/** Pieces reach their full strength before the test begins. */
const settle = (sim: Sim, f: Fighter): void => { run(sim, f, secs(8)); };
const flood = (sim: Sim, level: number): void => { sim.ink.level = level; };
const reach = (sim: Sim, x: number, z: number, dx: number, dz: number): number => {
  let far = 0;
  for (let d = 0; d < 80; d += BALANCE.fire.cell) if (sim.fire.state[sim.fire.cellAt(x + dx * d, z + dz * d)] !== FRESH) far = d;
  return far;
};

describe('fire on dry grass', () => {
  it('runs further downwind than across, and further across than upwind', async () => {
    const { sim, f } = await meadow();
    sim.weather.pin(-Math.PI / 2, 4); // blows towards +X
    sim.fire.ignite({ x: 1, y: 0, z: 1 }, 3.4, f.id);
    run(sim, f, secs(12));
    const down = reach(sim, 1, 1, 1, 0), up = reach(sim, 1, 1, -1, 0), side = (reach(sim, 1, 1, 0, 1) + reach(sim, 1, 1, 0, -1)) / 2;
    expect(down).toBeGreaterThan(side * 1.4);
    expect(side).toBeGreaterThan(up);
    // Fast enough to matter, slow enough to outrun on foot.
    expect(down / 12).toBeGreaterThan(1.2);
    expect(down / 12).toBeLessThan(BALANCE.move.walk);
  });

  it('spreads evenly in still air, and stronger wind is faster', async () => {
    const at = async (speed: number): Promise<number[]> => {
      const { sim, f } = await meadow();
      sim.weather.pin(-Math.PI / 2, speed);
      sim.fire.ignite({ x: 1, y: 0, z: 1 }, 3.4, f.id);
      run(sim, f, secs(12));
      return [reach(sim, 1, 1, 1, 0), reach(sim, 1, 1, -1, 0)];
    };
    const [still, breeze, blow] = await Promise.all([at(0), at(2), at(5)]);
    expect(Math.abs(still![0]! - still![1]!)).toBeLessThanOrEqual(4);
    expect(breeze![0]!).toBeGreaterThan(still![0]!);
    expect(blow![0]!).toBeGreaterThan(breeze![0]!);
  });

  it('burns out, leaves ash that cannot burn again, and stops at bare ground', async () => {
    const { sim, f } = await meadow((x) => Math.abs(x) < 12);
    sim.fire.ignite({ x: 1, y: 0, z: 1 }, 3.4, f.id);
    run(sim, f, secs(BALANCE.fire.grassBurn + 1));
    const middle = sim.fire.cellAt(1, 1);
    expect(sim.fire.state[middle]).toBe(BURNT);
    sim.fire.ignite({ x: 1, y: 0, z: 1 }, 1.5, f.id);
    expect(sim.fire.state[middle]).toBe(BURNT);
    run(sim, f, secs(20));
    for (let z = -20; z < 20; z += 2) { expect(sim.fire.state[sim.fire.cellAt(13, z)]).toBe(FRESH); expect(sim.fire.state[sim.fire.cellAt(-13, z)]).toBe(FRESH); }
  });

  it('comes back after the time the yard gives it', async () => {
    const { sim, f } = await meadow((x, z) => Math.hypot(x, z) < 5);
    sim.fire.ignite({ x: 1, y: 0, z: 1 }, 3, f.id);
    run(sim, f, secs(30));
    expect(sim.fire.burning).toHaveLength(0);
    sim.fire.regrow(60);
    expect(sim.fire.state[sim.fire.cellAt(1, 1)]).toBe(BURNT);
    sim.fire.regrow(5);
    expect(sim.fire.state[sim.fire.cellAt(1, 1)]).toBe(FRESH);
  });
});

describe('fire on folded pieces', () => {
  it('card and vellum burn to nothing in their own time, foil does not burn at all', async () => {
    for (const stock of [0, 1, 2] as Stock[]) {
      const { sim, f } = await meadow(() => false);
      const p = put(sim, PANEL, 0, 0, 0, 0, stock);
      settle(sim, f);
      expect(sim.fire.lightPiece(p, f.id)).toBe(STOCKS[stock].burns);
      const events = run(sim, f, secs(20));
      const gone = events.findIndex((e) => e.type === 'pieceGone' && e.piece === p.id && e.why === 'burnt');
      expect(gone >= 0).toBe(STOCKS[stock].burns);
      if (!STOCKS[stock].burns) expect(p.hp).toBeCloseTo(STOCKS[stock].max, 6);
    }
  });

  it('takes the stated number of seconds, and vellum goes faster than card', async () => {
    const time = async (stock: Stock): Promise<number> => {
      const { sim, f } = await meadow(() => false);
      const p = put(sim, PANEL, 0, 0, 0, 0, stock);
      settle(sim, f);
      sim.fire.lightPiece(p, f.id);
      let n = 0;
      while (sim.folds.pieces.has(p.id) && n < 2000) { run(sim, f, 1); n++; }
      return n * DT;
    };
    const [card, vellum] = [await time(0), await time(2)];
    expect(card).toBeCloseTo(STOCKS[0].burn, 0);
    expect(vellum).toBeCloseTo(STOCKS[2].burn, 0);
    expect(vellum).toBeLessThan(card);
  });

  it('passes along a wall of card, faster downwind, and stops at foil', async () => {
    const row = async (wind: number, foilAt = 99): Promise<number> => {
      const { sim, f } = await meadow(() => false);
      sim.weather.pin(-Math.PI / 2, wind);
      const wall = Array.from({ length: 8 }, (_, i) => put(sim, PANEL, i, 0, 0, 0, i === foilAt ? 1 : 0));
      settle(sim, f);
      sim.fire.lightPiece(wall[0]!, f.id);
      const events = run(sim, f, secs(9));
      return new Set(events.flatMap((e) => (e.type === 'ignite' ? [e.piece] : []))).size;
    };
    const [still, blown, stopped] = [await row(0), await row(5), await row(5, 2)];
    expect(still).toBeGreaterThanOrEqual(2);
    expect(blown).toBeGreaterThan(still);
    // Only the two card pieces before the foil one.
    expect(stopped).toBe(2);
  });

  it('climbs faster than it comes down', async () => {
    const { sim, f } = await meadow(() => false);
    const stack = [0, 1, 2, 3, 4].map((j) => put(sim, PANEL, 0, j, 0));
    settle(sim, f);
    sim.fire.lightPiece(stack[2]!, f.id);
    run(sim, f, secs(3));
    expect(stack[3]!.litAt).toBeGreaterThan(0);
    expect(stack[1]!.litAt === -1 || stack[1]!.litAt > stack[3]!.litAt).toBe(true);
  });

  it('jumps from grass to a card wall and from the wall to grass behind it', async () => {
    const { sim, f } = await meadow((_x, z) => z > 0.5);
    const p = put(sim, PANEL, 0, 0, 0, 2); // stands at z = 4 between two meadows
    settle(sim, f);
    sim.fire.lightCell(sim.fire.cellAt(1, 7), f.id);
    run(sim, f, secs(7));
    expect(p.litAt).toBeGreaterThan(0);
    const { sim: s2, f: f2 } = await meadow();
    const q = put(s2, PANEL, 0, 0, 0, 2);
    settle(s2, f2);
    s2.fire.lightPiece(q, f2.id);
    run(s2, f2, secs(4));
    expect(s2.fire.burning.length).toBeGreaterThan(0);
  });

  it('a burnt leg brings down what stood on it', async () => {
    const { sim, f } = await meadow(() => false);
    const leg = put(sim, PANEL, 0, 0, 0), floor = put(sim, BRIDGE, 0, 1, 0, 0, 1), far = put(sim, BRIDGE, 1, 1, 0, 0, 1);
    settle(sim, f);
    sim.fire.lightPiece(leg, f.id);
    const events = run(sim, f, secs(STOCKS[0].burn + 2));
    const fell = events.flatMap((e) => (e.type === 'pieceGone' && e.why === 'fell' ? [e.piece] : []));
    expect(fell).toEqual([floor.id, far.id]);
  });

  it('a wax shot sets card alight, but not foil', async () => {
    for (const stock of [0, 1] as Stock[]) {
      const { sim, f } = await meadow(() => false);
      f.place(2, 0, 12, 0);
      const p = put(sim, PANEL, 0, 0, 0, 0, stock);
      settle(sim, f);
      const events = run(sim, f, 90, (t) => ({ slot: t === 0 ? 4 : -1, buttons: t > 45 && t < 50 ? Button.Fire : 0 }));
      expect(events.some((e) => e.type === 'explosion' && e.ignites)).toBe(true);
      expect(events.some((e) => e.type === 'ignite' && e.piece === p.id)).toBe(stock === 0);
    }
  });
});

describe('ink', () => {
  it('a soaked piece of any stock has half its strength', async () => {
    for (const stock of [0, 1, 2] as Stock[]) {
      const { sim, f } = await meadow(() => false);
      const p = put(sim, PANEL, 0, 0, 0, 0, stock);
      settle(sim, f);
      flood(sim, 0.5);
      run(sim, f, secs(STOCKS[stock].soak + 0.5));
      expect(p.wet).toBe(1);
      const at = { x: 0, y: 1, z: 0 }, half = STOCKS[stock].max / 2;
      sim.folds.damage(p.id, half - 1, f.id, 'band', at, at);
      expect(sim.folds.pieces.has(p.id)).toBe(true);
      sim.folds.damage(p.id, 1, f.id, 'band', at, at);
      expect(sim.folds.pieces.has(p.id)).toBe(false);
    }
  });

  it('gets its strength back once it has dried', async () => {
    const { sim, f } = await meadow(() => false);
    const p = put(sim, PANEL, 0, 0, 0);
    settle(sim, f);
    flood(sim, 0.5);
    run(sim, f, secs(4));
    flood(sim, -50);
    run(sim, f, secs(BALANCE.wet.dry / 2));
    expect(p.wet).toBeGreaterThan(0.3); expect(p.wet).toBeLessThan(0.7);
    run(sim, f, secs(BALANCE.wet.dry / 2 + 1));
    expect(p.wet).toBe(0);
    sim.folds.damage(p.id, STOCKS[0].max - 1, f.id, 'band', p, p);
    expect(sim.folds.pieces.has(p.id)).toBe(true);
  });

  it('wet card cannot be lit, and rising ink puts a burning wall out', async () => {
    const { sim, f } = await meadow(() => false);
    const p = put(sim, PANEL, 0, 0, 0);
    settle(sim, f);
    sim.fire.lightPiece(p, f.id);
    run(sim, f, secs(1));
    flood(sim, 0.5);
    const events = run(sim, f, secs(3));
    expect(events.some((e) => e.type === 'douse' && e.piece === p.id && e.wet)).toBe(true);
    expect(p.litAt).toBe(-1);
    const ash = charOf(p, sim.tick);
    expect(ash).toBeGreaterThan(0.1);
    expect(sim.fire.lightPiece(p, f.id)).toBe(false);
    run(sim, f, secs(3));
    expect(charOf(p, sim.tick)).toBe(ash);
  });

  it('climbs one storey into whatever stands on a soaked piece, and no further', async () => {
    const { sim, f } = await meadow(() => false);
    const [low, mid, top] = [0, 1, 2].map((j) => put(sim, PANEL, 0, j, 0));
    settle(sim, f);
    flood(sim, 0.6);
    run(sim, f, secs(10));
    expect(low!.wet).toBe(1);
    expect(mid!.wet).toBeCloseTo(BALANCE.wet.wicks, 2);
    expect(top!.wet).toBe(0);
    expect(sim.fire.lightPiece(mid!, f.id)).toBe(false);
    expect(sim.fire.lightPiece(top!, f.id)).toBe(true);
  });

  it('drowns a grass fire, and the grass stays too wet to burn for a while', async () => {
    const { sim, f } = await meadow();
    sim.fire.ignite({ x: 1, y: 0, z: 1 }, 3.4, f.id);
    run(sim, f, 30);
    expect(sim.fire.burning.length).toBeGreaterThan(4);
    flood(sim, 0.3);
    run(sim, f, 12);
    expect(sim.fire.burning).toHaveLength(0);
    flood(sim, -50);
    run(sim, f, secs(2));
    expect(sim.fire.lightCell(sim.fire.cellAt(21, 21), f.id)).toBe(false);
    run(sim, f, secs(BALANCE.wet.grassDry));
    expect(sim.fire.lightCell(sim.fire.cellAt(21, 21), f.id)).toBe(true);
  });
});

describe('wind', () => {
  it('holds, warns, then swings round to the heading it announced', async () => {
    const { sim, player } = await yardSim(5);
    const events = run(sim, player, secs(BALANCE.wind.holdMax + BALANCE.wind.warn + BALANCE.wind.shiftSeconds + 1)).filter((e) => e.type === 'wind');
    expect(events.map((e) => e.phase)).toEqual(['warn', 'turn', 'settled']);
    expect(events[2]!.yaw).toBeCloseTo(events[0]!.yaw, 5);
  });

  it('gives the full warning, and turns by at least the smallest shift', async () => {
    const { sim, player } = await yardSim(8);
    const yaw = sim.weather.yaw;
    sim.weather.shift(sim.emit);
    let ticks = 0;
    while (!run(sim, player, 1).some((e) => e.type === 'wind' && e.phase === 'turn') && ticks < 2000) ticks++;
    expect(ticks * DT).toBeCloseTo(BALANCE.wind.warn, 1);
    run(sim, player, secs(BALANCE.wind.shiftSeconds + 0.1));
    const turned = Math.abs(Math.atan2(Math.sin(sim.weather.yaw - yaw), Math.cos(sim.weather.yaw - yaw)));
    expect(turned).toBeGreaterThan((BALANCE.wind.shiftMinDeg - 10) * (Math.PI / 180));
  });

  it('carries a plane: the same glide goes further with it than against it', async () => {
    const glide = async (yaw: number): Promise<number> => {
      const { sim, f } = await meadow(() => false);
      sim.weather.pin(yaw, 5);
      f.place(0, 40, 0, 0);
      run(sim, f, 120, (t) => ({ buttons: t === 2 ? Button.Jump : 0, moveY: 1 }));
      expect(f.motion).toBe('glide');
      return -f.pos.z;
    };
    const [tail, head] = [await glide(0), await glide(Math.PI)];
    expect(tail - head).toBeGreaterThan(8);
  });

  it('does not depend on how much is shot, so it can be known in advance', async () => {
    const a = await yardSim(3), b = await yardSim(3);
    run(a.sim, a.player, 600);
    run(b.sim, b.player, 600, () => ({ buttons: Button.Fire }));
    expect(a.sim.wind).toEqual(b.sim.wind);
  });
});

describe('fighters in it', () => {
  it('flames hurt for a moment after leaving them, and the report names who lit them', async () => {
    const { sim, f } = await meadow((x, z) => Math.hypot(x - 1, z - 1) < 3);
    const foe = sim.spawn('Foe', { kind: 'still' }, 1, 0, 1, 0);
    foe.laminate = 0; foe.health = 12;
    sim.fire.ignite({ x: 1, y: 0, z: 1 }, 3.4, f.id);
    const events = run(sim, f, secs(4));
    const burns = events.flatMap((e) => (e.type === 'damage' && e.cause === 'fire' ? [e] : []));
    expect(burns.length).toBeGreaterThan(1);
    expect(burns.every((e) => e.source === f.id)).toBe(true);
    expect(foe.report).toMatchObject({ by: f.id, cause: 'fire' });
  });

  it('a slide or ink puts the flames out, and a wet body does not catch', async () => {
    const { sim, f } = await meadow(() => false);
    f.place(0, 0, 0, 0);
    run(sim, f, 40, () => ({ moveY: 1, buttons: Button.Sprint }));
    sim.light(f, f.id);
    const slid = run(sim, f, 40, () => ({ moveY: 1, buttons: Button.Sprint | Button.Crouch }));
    expect(slid.some((e) => e.type === 'alight' && !e.on && e.how === 'slide')).toBe(true);
    expect(f.alight).toBe(0);
    sim.light(f, f.id);
    flood(sim, 0.4);
    const sunk = run(sim, f, 20);
    expect(sunk.some((e) => e.type === 'alight' && !e.on && e.how === 'ink')).toBe(true);
    sim.light(f, f.id);
    expect(f.alight).toBe(0);
  });

  it('a burning floor sets whoever stands on it alight', async () => {
    const { sim, f } = await meadow(() => false);
    const p = put(sim, SLOPE, 0, 0, 0), top = put(sim, BRIDGE, 0, 1, -1);
    settle(sim, f);
    f.place(2, 3.3, -2, 0);
    run(sim, f, 30);
    expect(f.surface).toBe('card');
    sim.fire.lightPiece(p, f.id);
    run(sim, f, 30);
    expect(f.alight).toBe(0);
    sim.fire.lightPiece(top, f.id);
    run(sim, f, 30);
    expect(f.alight).toBeGreaterThan(0);
  });

  it('hot air over a fire lifts a plane that would have sunk', async () => {
    const drop = async (lit: boolean): Promise<number> => {
      const { sim, f } = await meadow();
      f.place(1, 11, 12, 0);
      if (lit) sim.fire.each(1, 0, 14, (i) => sim.fire.lightCell(i, 0));
      run(sim, f, 80, (t) => ({ buttons: t === 2 ? Button.Jump : 0 }));
      return f.pos.y;
    };
    expect(await drop(true)).toBeGreaterThan((await drop(false)) + 2.5);
  });
});

describe('fan and blotter', () => {
  it('the fan shoves whoever is in front, not whoever is behind or behind a wall', async () => {
    const { sim, f } = await meadow(() => false);
    f.place(2, 0, 6, 0);
    const front = sim.spawn('Front', { kind: 'still' }, 2, 0, 1.5, 0), back = sim.spawn('Back', { kind: 'still' }, 2, 0, 10, 0), hidden = sim.spawn('Hidden', { kind: 'still' }, 2, 0, -3, 0);
    put(sim, PANEL, 0, 0, 0, 0, 1);
    run(sim, f, 10);
    run(sim, f, 1, () => ({ buttons: Button.Gadget }));
    expect(-front.vel.z).toBeGreaterThan(5);
    expect(front.vel.y).toBeGreaterThan(1);
    expect(Math.hypot(back.vel.x, back.vel.z)).toBe(0);
    expect(Math.hypot(hidden.vel.x, hidden.vel.z)).toBe(0);
    expect(front.shovedBy).toBe(f.id);
  });

  it('aimed at the ground it throws you higher than a jump', async () => {
    const top = async (fan: boolean): Promise<number> => {
      const { sim, f } = await meadow(() => false);
      f.place(0, 0, 0, 0);
      run(sim, f, 10);
      f.pitch = -1.4;
      let y = 0;
      for (let t = 0; t < 60; t++) { run(sim, f, 1, () => ({ buttons: (t === 0 ? Button.Jump : 0) | (fan && t === 12 ? Button.Gadget : 0) })); y = Math.max(y, f.pos.y); }
      return y;
    };
    expect(await top(true)).toBeGreaterThan((await top(false)) + 1);
  });

  it('has three gusts and then has to refill', async () => {
    const { sim, f } = await meadow(() => false);
    const events = run(sim, f, secs(1.5), () => ({ buttons: Button.Gadget }));
    expect(events.filter((e) => e.type === 'gust')).toHaveLength(BALANCE.fan.charges);
    run(sim, f, secs(BALANCE.fan.refill));
    expect(run(sim, f, 1, () => ({ buttons: Button.Gadget })).some((e) => e.type === 'gust')).toBe(true);
  });

  it('blows out what is close and drives the fire on across a strip it could not cross', async () => {
    const cross = async (fan: boolean): Promise<{ over: boolean; near: number }> => {
      const { sim, f } = await meadow((_x, z) => z > 0 || z < -4);
      f.place(1, 0, 4.2, 0);
      run(sim, f, 5);
      for (const x of [-1, 1, 3]) sim.fire.lightCell(sim.fire.cellAt(x, 1), f.id);
      run(sim, f, 30);
      if (fan) run(sim, f, 1, () => ({ buttons: Button.Gadget }));
      const near = sim.fire.state[sim.fire.cellAt(1, 1)]!;
      run(sim, f, secs(4));
      let over = false;
      for (const i of sim.fire.burning) if (sim.fire.zOf(i) < -4) over = true;
      return { over, near };
    };
    expect(await cross(false)).toEqual({ over: false, near: BURNING });
    const blown = await cross(true);
    expect(blown.over).toBe(true);
    expect(blown.near).not.toBe(BURNING);
  });

  it('sends a wax shot back the way it came, and it is yours from then on', async () => {
    const { sim, f } = await meadow(() => false);
    f.place(0, 0, 0, 0);
    run(sim, f, 5);
    sim.projectiles.push({ id: 99, weapon: 'wax', owner: 7, pos: { x: 0, y: 1.4, z: -6 }, prevPos: { x: 0, y: 1.4, z: -6 }, start: { x: 0, y: 1, z: -30 }, vel: { x: 0, y: 1, z: 25 }, life: 3, damage: 75 });
    run(sim, f, 1, () => ({ buttons: Button.Gadget }));
    expect(sim.projectiles[0]!.vel.z).toBeLessThan(0);
    expect(sim.projectiles[0]!.owner).toBe(f.id);
  });

  it('the blotter dries what is near it, and keeps ink off whoever stands on it', async () => {
    const { sim, f } = await meadow(() => false);
    const near = put(sim, PANEL, 0, 0, 0), far = put(sim, PANEL, 6, 0, 0);
    settle(sim, f);
    f.place(2, 0, 2, 0);
    flood(sim, 0.4);
    run(sim, f, secs(4));
    expect(near.wet).toBe(1);
    expect(f.inInk).toBe(true);
    const before = f.health + f.laminate;
    const events = run(sim, f, 2, (t) => ({ buttons: t === 0 ? Button.GadgetNext : Button.Gadget }));
    expect(events.some((e) => e.type === 'blot')).toBe(true);
    run(sim, f, secs(3));
    expect(near.wet).toBe(0);
    expect(far.wet).toBe(1);
    expect(f.inInk).toBe(false);
    expect(before - (f.health + f.laminate)).toBeLessThanOrEqual(BALANCE.ink.damagePerSecond * BALANCE.ink.tickInterval);
    run(sim, f, secs(BALANCE.blotter.life));
    expect(f.inInk).toBe(true);
  });

  it('whoever fans you into the ink gets the credit', async () => {
    const { sim, f } = await meadow(() => false);
    const foe = sim.spawn('Foe', { kind: 'still' }, 0, 0, 0, 0);
    foe.laminate = 0; foe.health = 4;
    foe.shovedBy = f.id; foe.sinceShoved = 0;
    flood(sim, 0.5);
    f.place(0, 6, 40, 0);
    run(sim, f, secs(2));
    expect(foe.report).toMatchObject({ by: f.id, cause: 'ink' });
  });
});

describe('the yard outdoors', () => {
  it('the tide comes in over the flat, soaks the legs of the jetty but not its deck, and goes out again', async () => {
    const { sim, mode, player } = await yardSim(2);
    const y = BALANCE.yard;
    player.place(YARD.tideStand.x + 1, 2.05, YARD.tideStand.z, 0);
    const legs = () => [...sim.folds.pieces.values()].filter((p) => p.j === -1), deck = () => [...sim.folds.pieces.values()].filter((p) => p.j === 0 && p.kind === BRIDGE && p.i < -14);
    run(sim, player, secs(5));
    expect(legs()).toHaveLength(4);
    expect(legs().every((p) => p.wet === 0)).toBe(true);
    run(sim, player, 1, () => ({ buttons: Button.Interact }));
    run(sim, player, secs(y.tideWarn + y.tideRise + 5));
    expect(mode.tide.phase).toBe('high');
    expect(sim.ink.level).toBeCloseTo(y.tideLevel, 5);
    expect(legs().every((p) => p.wet === 1)).toBe(true);
    expect(deck().every((p) => p.wet < 0.5)).toBe(true);
    run(sim, player, secs(y.tideHold + y.tideFall));
    expect(mode.tide.phase).toBe('low');
    expect(sim.ink.level).toBe(0);
  });

  it('a sparring partner on fire runs clear and slides it out', async () => {
    const { sim, mode, player } = await yardSim(3);
    const partner = mode.sparrer!;
    if (partner.brain.kind !== 'sparrer') throw new Error('not a sparring partner');
    partner.brain.active = true;
    player.place(partner.pos.x, GROUND + 0.05, partner.pos.z + 12, 0);
    run(sim, player, 10);
    sim.light(partner, player.id);
    const events = run(sim, player, secs(2));
    const out = events.findIndex((e) => e.type === 'alight' && e.fighter === partner.id && !e.on);
    expect(events[out]).toMatchObject({ how: 'slide' });
    // Quicker than letting it burn out.
    const left = run(sim, player, 30).filter((e) => e.type === 'damage' && e.cause === 'fire');
    expect(left).toHaveLength(0);
  });

  it('lighting the field burns it up to the bare strip and not beyond, and it grows back', async () => {
    const { sim, player } = await yardSim(2);
    sim.weather.pin(Math.PI, 0); // still air, so nothing is carried over
    player.place(YARD.matchStand.x, 2.05, YARD.matchStand.z + 1, 0);
    run(sim, player, 5);
    run(sim, player, 1, () => ({ buttons: Button.Interact }));
    expect(sim.fire.burning.length).toBeGreaterThan(3);
    let beyond = 0, most = 0;
    for (let s = 0; s < 40; s++) {
      run(sim, player, 60);
      most = Math.max(most, sim.fire.burning.length);
      for (const i of sim.fire.burning) if (sim.fire.zOf(i) < YARD.strip.z0) beyond++;
    }
    expect(most).toBeGreaterThan(15);
    expect(beyond).toBe(0);
    run(sim, player, secs(BALANCE.yard.regrow));
    expect(sim.fire.state[sim.fire.cellAt(32, YARD.field.z1 - 3)]).toBe(FRESH);
  });

  it('replays exactly from the same seed and commands with fire, tide and gadgets in play', async () => {
    const a = await yardSim(11), b = await yardSim(11);
    const cmds = fuzz(4, 900);
    const script = (t: number) => ({ ...cmds[t]!, buttons: cmds[t]!.buttons | (t % 50 < 3 ? Button.Gadget : 0) | (t % 170 === 0 ? Button.GadgetNext : 0) });
    for (const { sim, player, mode } of [a, b]) {
      player.place(32, 2.05, -36, 0);
      mode.interact(sim, player, 'match'); mode.interact(sim, player, 'tide'); mode.interact(sim, player, 'vane');
      run(sim, player, 900, script);
    }
    expect(a.sim.hash()).toBe(b.sim.hash());
  });
});
