import { beforeAll, describe, expect, it } from 'vitest';
import { DEG } from '../src/core/math.ts';
import { loadRecords } from '../src/game/settings.ts';
import type { Records } from '../src/game/settings.ts';
import { buildIsland } from '../src/sim/island/island.ts';
import { MatchMode } from '../src/sim/matchMode.ts';
import { initPhysics } from '../src/sim/physics.ts';
import { Sim } from '../src/sim/sim.ts';
import type { Level } from '../src/sim/types.ts';
import { lastWords, minutes, ordinal, resultOf } from '../src/ui/result.ts';

beforeAll(async () => { await initPhysics(); level = buildIsland(); });
let level: Level;

/** A match with everybody on their feet: the player at the origin of a field, one opponent 20 m off at a bearing. */
function scene(bearing: number): { sim: Sim; match: MatchMode; by: MatchMode['player'] } {
  const match = new MatchMode({ bots: 2, difficulty: 'even', hill: 0 }), sim = new Sim(5, level, match), f = match.player, by = match.field[1]!;
  for (const x of match.field) { x.away = x.flight = false; x.motion = 'air'; }
  f.place(-150, level.heightAt(-150, 200), 200, 0);
  const a = bearing * DEG;
  by.place(-150 - Math.sin(a) * 20, f.pos.y, 200 - Math.cos(a) * 20, 0);
  return { sim, match, by };
}
const fresh = (): Records => loadRecords();
const finish = (sim: Sim, match: MatchMode): void => { for (let i = 0; i < 3; i++) sim.step(new Map([[match.player.id, match.player.command]])); };

describe('the result', () => {
  it('names who, with what and from which side', () => {
    for (const [bearing, side] of [[0, 'in front'], [90, 'your left'], [-90, 'your right'], [180, 'behind']] as const) {
      const { sim, match, by } = scene(bearing), f = match.player;
      by.health = 41; by.laminate = 7;
      sim.damage(f, 500, by.id, 'compass', { ...f.pos }, { x: 0, y: 0, z: 1 }, true, 20);
      const { who, facts } = lastWords(sim, f), said = Object.fromEntries(facts);
      expect(who).toBe(by.name);
      expect(said['With']).toBe('Compass, to the head');
      expect(said['From']).toBe(`${side}, 20 m away`);
      expect(said['They had left']).toBe('41 health, 7 laminate');
      // What happens to them afterwards does not rewrite it.
      sim.damage(by, 500, f.id, 'wax', { ...by.pos }, { x: 0, y: 0, z: 1 }, false, 20);
      expect(Object.fromEntries(lastWords(sim, f).facts)['They had left']).toBe('41 health, 7 laminate');
      expect(Object.fromEntries(lastWords(sim, by).facts)['They had left']).toBe('Nothing. They went down first');
      sim.physics.dispose();
    }
  });

  it('blames nobody else for a fall of your own', () => {
    const { sim, match } = scene(0), f = match.player;
    sim.damage(f, 500, f.id, 'fall', { ...f.pos }, { x: 0, y: -1, z: 0 }, false, 0);
    expect(lastWords(sim, f)).toEqual({ who: 'A long fall', facts: [] });
    sim.physics.dispose();
  });

  it('enters a loss and then a win into the records, and praises only what got better', () => {
    const records = fresh(), lost = scene(0);
    lost.sim.damage(lost.match.player, 500, lost.by.id, 'band', { ...lost.match.player.pos }, { x: 0, y: 0, z: 1 }, false, 20);
    finish(lost.sim, lost.match);
    const a = resultOf(lost.match, lost.sim, records);
    expect(a).toMatchObject({ won: false, place: 3, of: 3, bests: [] });
    expect(records).toMatchObject({ matches: 1, wins: 0, best: 3, defeats: 0 });
    lost.sim.physics.dispose();

    const won = scene(0), f = won.match.player;
    for (const b of won.match.field) if (b !== f) won.sim.damage(b, 500, f.id, 'band', { ...b.pos }, { x: 0, y: 0, z: 1 }, false, 20);
    finish(won.sim, won.match);
    const b = resultOf(won.match, won.sim, records);
    expect(b).toMatchObject({ won: true, place: 1, bests: ['Your best place yet', 'Most defeats yet'] });
    expect(records).toMatchObject({ matches: 2, wins: 1, best: 1, defeats: 2 });
    won.sim.physics.dispose();
  });

  it('writes places and times the way people say them', () => {
    expect([1, 2, 3, 4, 11, 12, 13, 21, 22, 100].map(ordinal)).toEqual(['1st', '2nd', '3rd', '4th', '11th', '12th', '13th', '21st', '22nd', '100th']);
    expect([0, 9.7, 61, 640].map(minutes)).toEqual(['0:00', '0:09', '1:01', '10:40']);
  });
});
