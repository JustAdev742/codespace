import { describe, expect, it } from 'vitest';
import { BALANCE, STOCKS, WEAPONS } from '../src/config/balance.ts';
import { DIRS, anchors } from '../src/sim/build.ts';
import type { Piece, Spot } from '../src/sim/build.ts';
import { BRIDGE, CUTS, DOME, PANEL, SLOPE, cutStyle, pieceSheets } from '../src/sim/pieceShapes.ts';
import type { Fighter } from '../src/sim/fighter.ts';
import type { Sim } from '../src/sim/sim.ts';
import { makeRig } from '../src/sim/aim.ts';
import { fighterRig } from '../src/sim/weapons.ts';
import { Button } from '../src/sim/types.ts';
import type { InputCommand, PieceKind, SimEvent } from '../src/sim/types.ts';
import { DT, fieldSim, fuzz, run, yardSim } from './helpers.ts';

const { level: H } = BALANCE.fold;

async function folder(x = 2, z = 2, yaw = 0): Promise<{ sim: Sim; f: Fighter }> {
  const sim = await fieldSim();
  const f = sim.spawn('Folder', { kind: 'player' }, x, 0, z, yaw);
  f.giveAll(0); f.infiniteReserve = true; f.infiniteSheets = true;
  run(sim, f, 30);
  return { sim, f };
}
const press = (piece: PieceKind, held = true) => (t: number): Partial<InputCommand> => ({ piece: t === 0 ? piece : -1, buttons: held || t === 0 ? Button.Place : 0 });
const of = <T extends SimEvent['type']>(ev: SimEvent[], type: T) => ev.filter((e): e is Extract<SimEvent, { type: T }> => e.type === type);
const put = (sim: Sim, s: Spot, stock: 0 | 1 | 2 = 0): Piece => {
  const p = sim.folds.put(s, stock, 0);
  if (typeof p === 'string') throw new Error(`could not fold ${JSON.stringify(s)}: ${p}`);
  return p;
};
const all = (sim: Sim): Piece[] => [...sim.folds.pieces.values()];

describe('folding a piece', () => {
  it('stands on the same tick as the press, in front of the fighter, and stops shots at once', async () => {
    const { sim, f } = await folder();
    const ev = run(sim, f, 1, press(PANEL));
    expect(of(ev, 'fold')).toHaveLength(1);
    const p = all(sim)[0]!;
    expect([p.kind, p.i, p.j, p.k, p.dir]).toEqual([PANEL, 0, 0, 0, 0]);
    const hit = sim.trace(f, { x: 2, y: 1.5, z: 2 }, { x: 0, y: 0, z: -1 }, 50);
    expect(hit.piece).toBe(p.id);
    expect(hit.t).toBeCloseTo(2 - BALANCE.fold.thickness / 2, 3);
  });

  it('puts the panel where the ghost showed it, in all four directions', async () => {
    for (let r = 0; r < 4; r++) {
      const { sim, f } = await folder(2, 2, (r * Math.PI) / 2);
      const ghost = sim.folds.target(f, PANEL)!;
      expect(ghost.ok).toBe(true);
      run(sim, f, 1, press(PANEL));
      const p = all(sim)[0]!, d = DIRS[r]!;
      expect(p.dir).toBe(ghost.dir);
      expect(p.x).toBeCloseTo(2 + d[0] * 2, 6); expect(p.z).toBeCloseTo(2 + d[1] * 2, 6);
    }
  });

  it('keeps folding while held: turning on the spot closes a box of four walls', async () => {
    const { sim, f } = await folder();
    const ev = run(sim, f, 60, (t) => ({ ...press(PANEL)(t), lookYaw: Math.PI * 2 / 50 }));
    expect(of(ev, 'fold')).toHaveLength(4);
    expect(new Set(all(sim).map((p) => p.dir)).size).toBe(4);
    // One press that finds nothing left to do says so once, not every tick.
    expect(of(ev, 'nofold')).toHaveLength(0);
  });

  it('runs up its own slopes: holding the key while sprinting climbs storey after storey', async () => {
    const { sim, f } = await folder(2, 3.5);
    run(sim, f, 150, (t) => ({ ...press(SLOPE)(t), moveY: 1, buttons: Button.Place | Button.Sprint }));
    expect(f.pos.y).toBeGreaterThan(H * 3);
    const slopes = all(sim).filter((p) => p.kind === SLOPE);
    expect(slopes.length).toBeGreaterThanOrEqual(4);
    slopes.forEach((p, n) => { expect(p.j).toBe(slopes[0]!.j + n); expect(p.k).toBe(slopes[0]!.k - n); });
  });

  it('bridges out over nothing while walking', async () => {
    const { sim, f } = await folder(2, 3.5);
    run(sim, f, 95, (t) => ({ ...press(SLOPE)(t), moveY: 1, buttons: Button.Place | Button.Sprint }));
    const high = f.pos.y;
    run(sim, f, 150, (t) => ({ ...press(BRIDGE)(t), moveY: 1 }));
    expect(f.pos.y).toBeGreaterThan(high - 0.5);
    expect(all(sim).filter((p) => p.kind === BRIDGE).length).toBeGreaterThanOrEqual(3);
  });

  it('catches a fall with a bridge under the feet', async () => {
    const { sim, f } = await folder();
    put(sim, { kind: PANEL, i: 0, j: 0, k: 0, dir: 0 }); put(sim, { kind: PANEL, i: 0, j: 1, k: 0, dir: 0 }); put(sim, { kind: PANEL, i: 0, j: 2, k: 0, dir: 0 });
    f.place(2, 9.4, 2, 0);
    run(sim, f, 10, press(BRIDGE));
    run(sim, f, 60);
    expect(f.pos.y).toBeGreaterThan(H * 1.9);
  });

  it('a dome closes around the fighter, even from the corner of the square', async () => {
    for (const [x, z] of [[2, 2], [0.4, 0.4], [3.6, 0.5], [3.7, 3.7]] as const) {
      const { sim, f } = await folder(x, z);
      run(sim, f, 1, press(DOME));
      expect(all(sim)).toHaveLength(1);
      expect(Math.hypot(f.pos.x - 2, f.pos.z - 2)).toBeLessThan(1.7);
      for (let a = 0; a < 16; a++) {
        const hit = sim.trace(f, { x: f.pos.x, y: 1.2, z: f.pos.z }, { x: Math.sin(a * 0.39), y: 0, z: Math.cos(a * 0.39) }, 30);
        expect(hit.piece).toBe(all(sim)[0]!.id);
      }
    }
  });

  it('steps a body out of a new wall on its own side, never through it', async () => {
    for (const z of [0.1, 0.25, 0.39]) {
      const { sim, f } = await folder(2, z);
      run(sim, f, 1, press(PANEL));
      expect(all(sim)).toHaveLength(1);
      expect(f.pos.z).toBeGreaterThan(0.3);
      expect(sim.physics.fits('stand', f.pos)).toBe(true);
    }
  });

  it('lifts a body onto a slope folded under it, and the view follows without a jump', async () => {
    const { sim, f } = await folder(2, 2.6);
    const eye = f.pos.y + f.eye + f.stepOffset;
    run(sim, f, 1, press(SLOPE));
    expect(all(sim)[0]!.k).toBe(0);
    expect(f.pos.y).toBeGreaterThan(0.7);
    expect(Math.abs(f.pos.y + f.eye + f.stepOffset - eye)).toBeLessThan(0.35);
    run(sim, f, 40);
    expect(Math.abs(f.stepOffset)).toBeLessThan(0.02);
  });

  it('refuses a spot that is taken, floating or buried, and says why', async () => {
    const { sim } = await folder();
    put(sim, { kind: PANEL, i: 5, j: 0, k: 5, dir: 0 });
    expect(sim.folds.put({ kind: PANEL, i: 5, j: 0, k: 5, dir: 0 }, 0, 0)).toBe('taken');
    // The same edge, named from the square on the other side.
    expect(sim.folds.put({ kind: PANEL, i: 5, j: 0, k: 4, dir: 2 }, 0, 0)).toBe('taken');
    expect(sim.folds.put({ kind: BRIDGE, i: 9, j: 2, k: 9, dir: 0 }, 0, 0)).toBe('floating');
    expect(sim.folds.put({ kind: PANEL, i: 9, j: -3, k: 9, dir: 0 }, 0, 0)).toBe('buried');
  });

  it('costs sheets of the chosen stock and stops when they run out', async () => {
    const { sim, f } = await folder();
    f.infiniteSheets = false; f.sheets = [25, 0, 0];
    const ev = run(sim, f, 60, (t) => ({ ...press(PANEL)(t), lookYaw: Math.PI * 2 / 50 }));
    expect(of(ev, 'fold')).toHaveLength(2);
    expect(f.sheets[0]).toBe(5);
    f.yaw = Math.PI; // towards a side that is still open
    expect(of(run(sim, f, 2, (t) => ({ buttons: t === 1 ? Button.Place : 0 })), 'nofold')[0]!.why).toBe('sheets');
  });
});

describe('holding a sheet', () => {
  it('keeps the weapon down, and Aim takes it back without firing a held trigger', async () => {
    const { sim, f } = await folder();
    run(sim, f, 1, press(PANEL, false));
    expect(f.folding).toBe(PANEL);
    const placing = run(sim, f, 30, () => ({ buttons: Button.Fire, lookYaw: 0.06 }));
    expect(of(placing, 'shot')).toHaveLength(0);
    expect(of(placing, 'fold').length).toBeGreaterThan(0);
    const back = run(sim, f, 30, () => ({ buttons: Button.Fire | Button.Aim }));
    expect(f.folding).toBe(-1);
    expect(of(back, 'shot')).toHaveLength(0);
    run(sim, f, 1, () => ({ buttons: Button.Aim }));
    expect(of(run(sim, f, 3, () => ({ buttons: Button.Fire | Button.Aim })), 'shot').length).toBeGreaterThan(0);
  });

  it('goes on reloading behind a fresh wall', async () => {
    const { sim, f } = await folder();
    f.weapon!.mag = 3;
    run(sim, f, 2, (t) => ({ buttons: t === 1 ? Button.Reload : 0 }));
    expect(f.reloadLeft).toBeGreaterThan(0);
    run(sim, f, Math.ceil(WEAPONS.band.reload * 60) + 5, press(PANEL));
    expect(f.weapon!.mag).toBe(WEAPONS.band.magazine);
  });

  it('changes stock with its own key, or with Reload while folding', async () => {
    const { sim, f } = await folder();
    run(sim, f, 2, (t) => ({ buttons: t === 1 ? Button.Stock : 0 })); expect(f.stock).toBe(1);
    run(sim, f, 1, press(PANEL, false));
    run(sim, f, 2, (t) => ({ buttons: t === 1 ? Button.Reload : 0 })); expect(f.stock).toBe(2);
    expect(f.reloadLeft).toBe(0);
  });
});

describe('strength', () => {
  it('grows from its first strength to its last over the fold time of its stock', async () => {
    const { sim, f } = await folder();
    const made = STOCKS.map((_, s) => put(sim, { kind: PANEL, i: 10 + s * 2, j: 0, k: 0, dir: 0 }, s as 0 | 1 | 2));
    made.forEach((p, s) => expect(p.hp).toBe(STOCKS[s]!.start));
    run(sim, f, 61); // one second
    expect(made[2]!.hp).toBeCloseTo(STOCKS[2].max, 0);
    expect(made[1]!.hp).toBeCloseTo(60 + (320 / 7) * 1.0, -1);
    run(sim, f, 60 * 7);
    made.forEach((p, s) => expect(p.hp).toBeCloseTo(STOCKS[s]!.max, 5));
  });

  it('ranks foil over card over vellum once folded, and card first when fresh', () => {
    const [card, foil, vellum] = STOCKS;
    expect(foil.max).toBeGreaterThan(card.max * 2); expect(card.max).toBeGreaterThan(vellum.max);
    expect(card.start).toBeGreaterThan(foil.start);
    expect(foil.burns).toBe(false); expect(card.burns && vellum.burns).toBe(true);
    expect(vellum.seeThrough).toBe(true);
  });

  it('falls to gunfire: a finished card wall takes seven Band Repeater hits', async () => {
    const { sim, f } = await folder();
    const p = put(sim, { kind: PANEL, i: 0, j: 0, k: -1, dir: 0 });
    run(sim, f, 120);
    const ev = run(sim, f, 90, () => ({ buttons: Button.Fire | Button.Aim }));
    const hits = of(ev, 'pieceHit').filter((e) => e.piece === p.id);
    expect(hits).toHaveLength(Math.ceil(STOCKS[0].max / 24));
    expect(hits[0]!.amount).toBe(24);
    expect(of(ev, 'pieceGone').map((e) => e.why)).toEqual(['broken']);
    expect(sim.folds.pieces.size).toBe(0);
    expect(sim.trace(f, { x: 2, y: 1.5, z: 2 }, { x: 0, y: 0, z: -1 }, 50).piece).toBe(-1);
  });

  it('a wall takes the shot meant for whoever stands behind it', async () => {
    const { sim, f } = await folder();
    const foe = sim.spawn('Foe', { kind: 'still' }, 2, 0, -8, Math.PI);
    put(sim, { kind: PANEL, i: 0, j: 0, k: -1, dir: 0 });
    run(sim, f, 30, () => ({ buttons: Button.Fire | Button.Aim }));
    expect(foe.laminate + foe.health).toBe(200);
  });

  it('a wax blast hits every piece in reach, hardest where it lands', async () => {
    const { sim } = await folder();
    const near = put(sim, { kind: PANEL, i: 5, j: 0, k: 5, dir: 0 }, 1), side = put(sim, { kind: PANEL, i: 6, j: 0, k: 5, dir: 0 }, 1), far = put(sim, { kind: PANEL, i: 12, j: 0, k: 5, dir: 0 }, 1);
    for (let n = 0; n < 60 * 8; n++) sim.step(new Map());
    sim.folds.blast({ x: near.x, y: 1.4, z: near.z + 0.08 }, 3.2, 0.3, 75, 0, 'wax', near.id);
    expect(STOCKS[1].max - near.hp).toBeCloseTo(75 * WEAPONS.wax.structure, 0);
    expect(side.hurt).toBeGreaterThan(20); expect(side.hurt).toBeLessThan(near.hurt);
    expect(far.hurt).toBe(0);
  });
});

describe('collapse', () => {
  /** A post of panels three storeys tall with a bridge hanging off the top. */
  const tower = (sim: Sim): Piece[] => [
    ...[0, 1, 2].map((j) => put(sim, { kind: PANEL, i: 3, j, k: 0, dir: 0 })),
    put(sim, { kind: BRIDGE, i: 3, j: 3, k: 0, dir: 0 }), put(sim, { kind: BRIDGE, i: 3, j: 3, k: 1, dir: 0 }),
  ];

  it('cutting the only support brings down everything above, from the cut upwards', async () => {
    const { sim, f } = await folder();
    const parts = tower(sim);
    sim.folds.damage(parts[0]!.id, 999, 0, 'band', { x: 0, y: 0, z: 0 }, { x: 0, y: 1, z: 0 });
    expect(sim.folds.pieces.size).toBe(4);
    sim.drain();
    const fell: Array<[number, number]> = [];
    for (let t = 0; t < 120; t++) for (const e of of(run(sim, f, 1), 'pieceGone')) fell.push([e.piece, t]);
    expect(fell.map((x) => x[0])).toEqual(parts.slice(1).map((p) => p.id));
    fell.forEach((x, n) => { if (n) expect(x[1]).toBeGreaterThan(fell[n - 1]![1]); });
    expect(fell.at(-1)![1] * DT).toBeLessThan(1);
    expect(sim.folds.pieces.size).toBe(0);
  });

  it('a second path to the ground keeps it standing', async () => {
    const { sim, f } = await folder();
    const parts = tower(sim);
    for (let j = 0; j < 3; j++) put(sim, { kind: PANEL, i: 3, j, k: 1, dir: 2 });
    sim.folds.damage(parts[0]!.id, 999, 0, 'band', { x: 0, y: 0, z: 0 }, { x: 0, y: 1, z: 0 });
    run(sim, f, 120);
    expect(sim.folds.pieces.size).toBe(7);
  });

  it('nothing new can be hung on a piece that is already coming down', async () => {
    const { sim } = await folder();
    const parts = tower(sim);
    sim.folds.damage(parts[0]!.id, 999, 0, 'band', { x: 0, y: 0, z: 0 }, { x: 0, y: 1, z: 0 });
    expect(sim.folds.put({ kind: BRIDGE, i: 4, j: 3, k: 0, dir: 0 }, 0, 0)).toBe('floating');
  });

  it('drops whoever stood on it', async () => {
    const { sim, f } = await folder();
    const parts = tower(sim);
    f.place(14, H * 3 + 0.1, 6, 0);
    run(sim, f, 30);
    expect(f.pos.y).toBeGreaterThan(H * 3);
    sim.folds.damage(parts[0]!.id, 999, 0, 'band', { x: 0, y: 0, z: 0 }, { x: 0, y: 1, z: 0 });
    run(sim, f, 150);
    expect(f.pos.y).toBeLessThan(0.2);
  });
});

describe('refolding', () => {
  /** A panel two metres ahead, and a view that points at a height on it. */
  async function facing(height: number, side = 0): Promise<{ sim: Sim; f: Fighter; p: Piece }> {
    const { sim, f } = await folder(2, 2);
    run(sim, f, 1, press(PANEL));
    run(sim, f, 1, () => ({ piece: -2 }));
    run(sim, f, 1);
    const p = all(sim)[0]!;
    // Point the view at the spot by trying angles, as a player would.
    let best = 9;
    let aim: [number, number] = [0, 0];
    for (let a = -30; a <= 30; a++) for (let b = -40; b <= 40; b++) {
      f.yaw = a / 40; f.pitch = b / 40;
      const { cam: o, forward: d } = fighterRig(sim, f, makeRig()), t = (p.z - o.z) / d.z;
      const e = Math.hypot(o.x + d.x * t - (p.x + side), o.y + d.y * t - height);
      if (e < best) { best = e; aim = [f.yaw, f.pitch]; }
    }
    f.yaw = aim[0]; f.pitch = aim[1];
    return { sim, f, p };
  }
  const refold = (t: number): Partial<InputCommand> => ({ buttons: t === 0 ? Button.Refold : 0 });

  it('cuts a door low, a window at eye height and a gap at the top, at once on your own piece', async () => {
    for (const [height, style] of [[0.5, 'door'], [1.6, 'window'], [2.95, 'gap']] as const) {
      const { sim, f, p } = await facing(height);
      const ev = run(sim, f, 1, refold);
      expect(of(ev, 'cut')).toHaveLength(1);
      expect(cutStyle(PANEL, p.cut)).toBe(style);
    }
  });

  it('a window lets shots through and the wall around it still stops them', async () => {
    const { sim, f, p } = await facing(1.6);
    run(sim, f, 1, refold);
    expect(p.cut).toBe(5);
    expect(sim.trace(f, { x: 2, y: 1.6, z: 2 }, { x: 0, y: 0, z: -1 }, 50).piece).toBe(-1);
    expect(sim.trace(f, { x: 2, y: 0.6, z: 2 }, { x: 0, y: 0, z: -1 }, 50).piece).toBe(p.id);
  });

  it('a door can be walked through and folded shut again', async () => {
    const { sim, f, p } = await facing(0.5);
    run(sim, f, 1, refold);
    f.yaw = 0; f.pitch = 0;
    run(sim, f, 60, () => ({ moveY: 1 }));
    expect(f.pos.z).toBeLessThan(-1);
    f.place(2, 0, 2, 0); run(sim, f, 10);
    f.pitch = -0.4; run(sim, f, 1, refold);
    expect(p.cut).toBe(0);
    f.pitch = 0; run(sim, f, 60, () => ({ moveY: 1 }));
    expect(f.pos.z).toBeGreaterThan(0.3);
  });

  it('a gap takes away the edge that held the next storey', async () => {
    const { sim, f, p } = await facing(2.95);
    const above = put(sim, { kind: PANEL, i: 0, j: 1, k: 0, dir: 0 });
    run(sim, f, 1, refold);
    expect(cutStyle(PANEL, p.cut)).toBe('gap');
    expect(above.fallAt).toBeGreaterThan(0);
    run(sim, f, 60);
    expect(sim.folds.pieces.size).toBe(1);
  });

  it('somebody else’s piece takes a held key', async () => {
    const { sim, f, p } = await facing(0.5);
    const other = sim.spawn('Other', { kind: 'still' }, 40, 0, 40, 0);
    (p as { owner: number }).owner = other.id;
    run(sim, f, 1, refold); expect(p.cut).toBe(0);
    run(sim, f, 5);
    run(sim, f, Math.round(BALANCE.fold.refoldOthers * 60) - 3, () => ({ buttons: Button.Refold })); expect(p.cut).toBe(0);
    run(sim, f, 8, () => ({ buttons: Button.Refold })); expect(p.cut).toBeGreaterThan(0);
  });

  it('every cut of every piece opens something and leaves something', async () => {
    for (const kind of [PANEL, SLOPE, BRIDGE, DOME] as const) {
      const area = (cut: number): number => pieceSheets(kind, cut).reduce((sum, s) => {
        let a = 0;
        for (let n = 1; n < s.length - 1; n++) {
          const [p, q, r] = [s[0]!, s[n]!, s[n + 1]!];
          const u = [q[0] - p[0], q[1] - p[1], q[2] - p[2]] as const, v = [r[0] - p[0], r[1] - p[1], r[2] - p[2]] as const;
          a += Math.hypot(u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]) / 2;
        }
        return sum + a;
      }, 0);
      for (let cut = 1; cut <= CUTS[kind]; cut++) {
        expect(area(cut)).toBeLessThan(area(0) - 0.8);
        expect(area(cut)).toBeGreaterThan(area(0) * 0.35);
        expect(['door', 'window', 'gap']).toContain(cutStyle(kind, cut));
        // A cut never adds support.
        const s = { kind, i: 0, j: 0, k: 0, dir: 0 }, whole = new Set(anchors(s, 0));
        for (const a of anchors(s, cut)) expect(whole.has(a)).toBe(true);
      }
    }
  });
});

describe('with everything going on', () => {
  it('two runs with the same seed and input match, pieces included', async () => {
    const play = async (): Promise<[string, number]> => {
      const { sim, player } = await yardSim(7);
      player.infiniteSheets = true;
      const cmds = fuzz(99, 1500);
      let most = 0;
      cmds.forEach((c, t) => {
        c.piece = t % 90 === 10 ? (((t / 90) | 0) % 4) : t % 90 === 70 ? -2 : -1;
        if (t % 90 > 10 && t % 90 < 50) c.buttons |= Button.Place;
        if (t % 40 === 0) c.buttons |= Button.Refold;
        sim.step(new Map([[player.id, c]]));
        most = Math.max(most, sim.folds.pieces.size);
      });
      return [sim.hash(), most];
    };
    const [a, b] = [await play(), await play()];
    expect(a[1]).toBeGreaterThan(15);
    expect(a[0]).toBe(b[0]);
  });
});
