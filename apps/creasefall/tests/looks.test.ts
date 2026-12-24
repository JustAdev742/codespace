import { beforeAll, describe, expect, it } from 'vitest';
import { DT } from '../src/config/balance.ts';
import { readRecords } from '../src/game/settings.ts';
import { Diary, KINDS, LOOKS, NEW_LIFE, PLAIN, collect, lookKey, nearest, owned, progress, readLife, readLook } from '../src/looks/looks.ts';
import type { Deeds, Life } from '../src/looks/looks.ts';
import { lookOf, outfitOf, worn } from '../src/render/fighterModel.ts';
import { buildIsland } from '../src/sim/island/island.ts';
import { LANDMARKS } from '../src/sim/island/plan.ts';
import { MatchMode } from '../src/sim/matchMode.ts';
import { initPhysics } from '../src/sim/physics.ts';
import { Sim } from '../src/sim/sim.ts';
import type { Level } from '../src/sim/types.ts';

const life = (o: Partial<Life> = {}): Life => ({ ...NEW_LIFE, places: [], ...o });
const deeds = (o: Partial<Deeds> = {}): Deeds => ({ life: life(), matches: 0, wins: 0, best: 0, defeats: 0, drill: 0, course: 0, climb: 0, ...o });
/** Somebody who has done everything there is to do, many times over. */
const ALL = deeds({ matches: 99, wins: 9, best: 1, defeats: 20, drill: 900, course: 20, climb: 12, life: { flights: 99, unfolded: 300, heads: 90, longest: 200, dealt: 90000, envelopes: 200, folded: 900, cuts: 90, ribbons: 90, springs: 90, glided: 90000, places: LANDMARKS.map((l) => l.id), rises: 6 } });

describe('looks', () => {
  it('start with one of each kind, and the rest is earned by a goal that can be reached', () => {
    for (const [kind] of KINDS) {
      const mine = LOOKS.filter((i) => i.kind === kind);
      expect(mine.filter((i) => !i.goal).map((i) => i.id), kind).toEqual([PLAIN[kind]]);
      expect(mine.length, kind).toBeGreaterThanOrEqual(4);
    }
    expect(new Set(LOOKS.map(lookKey)).size).toBe(LOOKS.length);
    expect(collect([], ALL)).toHaveLength(LOOKS.filter((i) => i.goal).length);
    expect(collect([], deeds())).toEqual([]);
  });

  it('are entered once and never taken away again', () => {
    const album: string[] = [], first = collect(album, deeds({ life: life({ unfolded: 1 }) }));
    expect(first.map(lookKey)).toEqual(['crest.leaves']);
    expect(collect(album, deeds({ life: life({ unfolded: 1 }) }))).toEqual([]);
    expect(collect(album, deeds())).toEqual([]);
    expect(owned(album, first[0]!)).toBe(true);
  });

  it('show how far along a goal is, and which are nearest to done', () => {
    const d = deeds({ matches: 4, life: life({ envelopes: 9, folded: 20 }) }), butter = LOOKS.find((i) => i.id === 'butter')!;
    expect(progress(butter, d)).toBe(9);
    expect(progress(butter, ALL)).toBe(10);
    expect(nearest([], d, 2).map((i) => i.id)).toEqual(['butter', 'plum']);
    expect(nearest(['paper.butter'], d, 1).map((i) => i.id)).toEqual(['plum']);
  });

  it('cannot be worn by editing the save to something unearned or unknown', () => {
    const look = { paper: 'foil', print: 'dots', crest: 'halo', plane: 7, trail: 'chalk' };
    expect(readLook(look, ['print.dots'])).toEqual({ ...PLAIN, print: 'dots' });
    expect(readLook(null, [])).toEqual(PLAIN);
    expect(readLife({ unfolded: -4, dealt: 'many', envelopes: 3, places: ['harbor', 'nowhere', 'harbor'] })).toEqual(life({ envelopes: 3, places: ['harbor'] }));
  });

  it('survive records saved before there were any', () => {
    const r = readRecords({ matches: 3, wins: 1, best: 1 });
    expect(r).toMatchObject({ matches: 3, wins: 1, look: PLAIN });
    expect(r.life).toEqual(life());
  });
});

describe('in a match', () => {
  let island: Level;
  beforeAll(async () => { await initPhysics(); island = buildIsland(); });
  const start = (): { sim: Sim; mode: MatchMode } => { const mode = new MatchMode({ bots: 9, difficulty: 'even' }), sim = new Sim(77, island, mode); return { sim, mode }; };

  it('only what you do to opponents counts, and only what you do yourself', () => {
    const { sim, mode } = start(), me = mode.player, l = life(), diary = new Diary(l), bots = mode.field.filter((f) => f !== me);
    for (const f of mode.field) { f.away = false; f.flight = false; }
    const at = { x: 0, y: 0, z: 0 }, dir = { x: 0, y: 0, z: 1 };
    sim.drain();
    sim.damage(bots[0]!, 30, me.id, 'band', at, dir, true, 12);
    sim.damage(bots[0]!, 900, me.id, 'compass', at, dir, false, 91);
    sim.damage(bots[1]!, 900, bots[2]!.id, 'band', at, dir, true, 120);
    sim.damage(me, 20, me.id, 'wax', at, dir, false, 2);
    for (const ev of sim.drain()) diary.handle(ev, sim, me);
    expect(l).toMatchObject({ unfolded: 1, heads: 1, longest: 91 });
    expect(l.dealt).toBeCloseTo(100, 0);
    sim.physics.dispose();
  });

  it('change nothing about the match, and give every bot a look that is always the same', () => {
    const run = (watch: boolean, paper: 'milk' | 'foil'): string => {
      const { sim, mode } = start(), diary = new Diary(life()), none = new Map();
      worn.look = { ...PLAIN, paper };
      for (let i = 0; i < 4 / DT; i++) { sim.step(none); const events = sim.drain(); if (watch) { for (const ev of events) diary.handle(ev, sim, mode.player); diary.tick(sim, mode); } }
      const h = sim.hash();
      sim.physics.dispose();
      return h;
    };
    expect(run(true, 'foil')).toBe(run(false, 'milk'));
    worn.look = PLAIN;
    const { sim, mode } = start(), all = sim.fighters, looks = mode.field.filter((f) => f !== mode.player).map((f) => lookOf(f, all));
    expect(looks).toEqual(mode.field.filter((f) => f !== mode.player).map((f) => lookOf(f, all)));
    // The plain white fighter is always you.
    for (const f of all) if (f !== mode.player) expect(outfitOf(f, all).main).not.toEqual(outfitOf(mode.player, all).main);
    sim.physics.dispose();
  });
});
