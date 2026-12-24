// The very first thing anybody does. Nobody can be allowed to fail at it, and it has to be the name they meant.

import { describe, expect, it } from 'vitest';
import { Apprentice, type Way } from '../src/player/apprentice.ts';
import { NOTHING, RACKED, homeIndex, homeOf, lump, stepClay, type Clay, type ClayEvent } from '../src/sim/clay.ts';
import { NAMES } from '../src/sim/words/names.ts';

const DT = 1 / 60;

/** One bell, from wet clay to the end of it. */
function make(want: number, way: Way, most = 240): { c: Clay; secs: number; told: ClayEvent[] } {
  const c = lump();
  const hand = new Apprentice(want, way);
  const told: ClayEvent[] = [];
  let n = 0;
  for (; n < most * 60 && c.stage !== 'over'; n++) {
    stepClay(c, hand.play(c, DT), DT);
    told.push(...c.events.splice(0));
  }
  return { c, secs: n * DT, told };
}

describe('the clay', () => {
  it('ends up with the name that was picked in it, whichever of the forty that was', () => {
    expect(new Set(RACKED).size).toBe(40);
    expect([...RACKED].sort()).toEqual([...NAMES].sort());
    for (let i = 0; i < RACKED.length; i++) {
      const { c } = make(i, 'pointer');
      expect(c.stage).toBe('over');
      expect(homeOf(c)).toBe(RACKED[i]);
      expect(NAMES[homeIndex(c)]).toBe(RACKED[i]);
    }
  });

  it('can be done with nothing but keys, in about the time it takes to be told a story', () => {
    for (const want of [0, 9, 13, 22, 30, 39]) {
      const { c, secs } = make(want, 'keys');
      expect(c.stage).toBe('over');
      expect(homeOf(c)).toBe(RACKED[want]);
      expect(secs).toBeGreaterThan(20);
      expect(secs).toBeLessThan(75);
    }
  });

  it('gets itself smooth in the end, however badly it is done', () => {
    const c = lump();
    // Somebody who has found one place they like and is staying there.
    for (let n = 0; n < 90 * 60 && c.stage === 'work'; n++) stepClay(c, { ...NOTHING, at: 0.55 }, DT);
    expect(c.stage).not.toBe('work');
  });

  it('never chooses for anybody', () => {
    const c = lump();
    const hand = new Apprentice(3);
    for (let n = 0; n < 60 * 60 && c.stage !== 'choose'; n++) stepClay(c, hand.play(c, DT), DT);
    for (let n = 0; n < 120 * 60; n++) stepClay(c, NOTHING, DT);
    expect(c.stage).toBe('choose');
    expect(c.taken).toBeNull();
  });

  it('has somebody humming over it, one line at a time', () => {
    const { told } = make(5, 'pointer');
    expect(told.filter((e) => e.type === 'hum').length).toBeGreaterThan(1);
  });
});
