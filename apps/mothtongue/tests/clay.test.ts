// The very first thing anybody does. Nobody can be allowed to fail at it, and it has to be the name they meant.

import { describe, expect, it } from 'vitest';
import { Apprentice, type Way } from '../src/player/apprentice.ts';
import { NOTHING, RACKED, blink, homeIndex, homeOf, lump, stepClay, type Clay, type ClayEvent, type Growing } from '../src/sim/clay.ts';
import { NAMES } from '../src/sim/words/names.ts';
import { growing, oath } from '../src/sim/words/since.ts';
import { pastFrom } from '../src/player/ahead.ts';

const DT = 1 / 60;

/** One bell, from wet clay to the end of it. */
function make(want: number, way: Way, most = 240, grows: Growing | null = null): { c: Clay; secs: number; told: ClayEvent[] } {
  const c = lump(grows);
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

  it('goes in however it is leant on: once and for long enough, or a lot of times and hardly at all', () => {
    for (const [on, off] of [[600, 0], [5, 25], [2, 70], [1, 12]] as const) {
      const c = lump();
      Object.assign(c, { stage: 'press', pick: 13, taken: 13 });
      let pushes = 0;
      let far = 0;
      for (let n = 0; n < 60 * 60 && c.stage === 'press'; n++) {
        const hold = n % (on + off) < on;
        if (hold && !c.held) pushes++;
        stepClay(c, { ...NOTHING, hold }, DT);
        // It never comes all the way out again.
        expect(c.lean).toBeGreaterThan(0.8 * far - 0.01);
        far = Math.max(far, c.lean);
      }
      expect(c.stage).toBe('done');
      expect(pushes).toBeLessThan(6);
    }
  });

  it('knows when nobody is doing anything about it', () => {
    const c = lump();
    for (let n = 0; n < 3 * 60; n++) stepClay(c, NOTHING, DT);
    expect(c.still).toBeGreaterThan(2.9);
    for (let n = 0; n < 60; n++) stepClay(c, { ...NOTHING, up: 1 }, DT);
    expect(c.still).toBeLessThan(0.3);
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

describe('growing up at it', () => {
  const lives = ['bull:3:sweet!,river', 'none', 'fire:3!;goat:2!'].map(pastFrom);

  it('only happens to somebody there has been one of before', () => {
    expect(growing({ past: [] })).toBeNull();
    const { c, told } = make(4, 'pointer');
    expect(c.age).toBe(2);
    expect(told.some((e) => e.type === 'slip' || (e.type === 'stage' && e.stage === 'look'))).toBe(false);
  });

  it('is two that aren’t bells, and then one that is, with whatever name it was meant to have', () => {
    for (const past of lives)
      for (const way of ['pointer', 'keys'] as const) {
        const { c, secs, told } = make(17, way, 240, growing({ past }));
        expect(c.stage).toBe('over');
        expect(c.age).toBe(2);
        expect(homeOf(c)).toBe(RACKED[17]);
        expect(told.filter((e) => e.type === 'stage' && e.stage === 'look')).toHaveLength(2);
        // A childhood isn’t long, and it isn’t the part anybody came for.
        expect(secs).toBeLessThan(make(17, way).secs + 32);
      }
  });

  it('is where anybody first hears that word', () => {
    for (const past of lives) {
      const { told } = make(3, 'pointer', 240, growing({ past }));
      const said = told.flatMap((e) => (e.type === 'say' ? [e.text] : []));
      expect(told.filter((e) => e.type === 'slip')).toHaveLength(1);
      expect(said.filter((l) => l.startsWith(oath({ past })))).toHaveLength(1);
      expect(new Set(said).size).toBe(said.length);
      expect(said.some((l) => l.includes('{'))).toBe(false);
    }
  });

  it('gets there on its own, for somebody who only wants to watch', () => {
    const c = lump(growing({ past: lives[0]! }));
    let shut = 0;
    let n = 0;
    for (; n < 60 * 60 && c.age < 2; n++) {
      stepClay(c, NOTHING, DT);
      shut = Math.max(shut, blink(c));
    }
    expect(c.age).toBe(2);
    expect(n * DT).toBeLessThan(45);
    // Nobody ever sees the clay change under her hands.
    expect(shut).toBeGreaterThan(0.99);
  });
});
