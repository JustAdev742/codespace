// Somebody who has never seen it before, and hasn't been listening: nobody gets stuck.

import { describe, expect, it } from 'vitest';
import { Newcomer } from '../src/player/newcomer.ts';
import { soulAt } from '../src/sim/first.ts';
import { BELL, WEDGE, YARD_WALL } from '../src/sim/hill.ts';
import { Rng } from '../src/sim/rng.ts';
import { idle, step } from '../src/sim/step.ts';
import type { Hero, Intent, World } from '../src/sim/types.ts';
import { flat, v3, yawTo } from '../src/sim/vec.ts';
import { NAMES } from '../src/sim/words/names.ts';
import { atHome, evening, first, type Heard } from './help/home.ts';

const her = (w: World): Hero => w.heroes[0] as Hero;

/** The whole of it, by somebody who only knows what they are shown. */
function through(mind: Newcomer, most = 900, w = atHome(NAMES[7])): { w: World; t: number; heard: Heard[] } {
  const heard: Heard[] = [];
  let t = 0;
  while (t < most && first(w).part !== 'away') {
    step(w, [mind.play(w)]);
    for (const e of w.events) heard.push({ t, part: first(w).part, e });
    w.events.length = 0;
    t += 1 / 60;
  }
  return { w, t, heard };
}
const wait = (w: World, secs: number, i: (t: number) => Partial<Intent> = () => ({})): Heard[] => {
  const heard: Heard[] = [];
  for (let n = 0; n < secs * 60; n++) {
    step(w, [{ ...idle(her(w).view), ...i(n / 60) }]);
    for (const e of w.events) heard.push({ t: n / 60, part: first(w).part, e });
    w.events.length = 0;
  }
  return heard;
};

describe('somebody who has lost the thread', () => {
  it('gets from the yard to the far bank knowing nothing but the thread and the labels', () => {
    const mind = new Newcomer();
    const { w, t, heard } = through(mind);
    expect(first(w).part, w.lead.what).toBe('away');
    expect(t).toBeLessThan(420);
    expect(mind.led).toBeGreaterThan(10);
    // Somebody calls across to them about it, and nobody has to be told the same thing in the same words twice.
    const lines = heard.flatMap((h) => (h.e.type === 'say' ? [h.e.text] : []));
    const calls = Object.values(first(w).w.CALLS).flatMap((c) => c.map((l) => l[1]));
    expect(lines.filter((l) => calls.includes(l)).length).toBeGreaterThan(1);
    for (const c of calls) expect(lines.filter((l) => l === c).length, c).toBeLessThan(2);
    for (const h of heard) if (h.e.type === 'say' && !['yard', 'evening', 'gather', 'toast'].includes(h.part)) for (const n of NAMES) expect(h.e.text).not.toContain(n);
  });

  // Each of these has been stuck for good, somewhere: with it dropped in the yard, or over the wall from Marl, or in the river.
  it.each([2, 3, 9, 104, 211])('gets there however much they mess about on the way (%i)', (seed) => {
    const { w, t } = through(new Newcomer(new Rng(seed)));
    expect(first(w).part, `${w.lead.what} at ${JSON.stringify(her(w).pos)}`).toBe('away');
    expect(t).toBeLessThan(900);
  });

  it('is never shown to anybody who is getting on with it', () => {
    for (const manner of ['straight', 'helpful', 'slow'] as const) {
      const w = atHome();
      evening(w, manner);
      expect(w.lead.times, manner).toBe(0);
    }
  });
});

describe('what there is to be picked up', () => {
  it('has a label on it however often it has been dropped in the yard', () => {
    const w = atHome();
    wait(w, 4);
    for (let n = 0; n < 3; n++) {
      expect(first(w).tag?.does).toBe('lift');
      wait(w, 3, (t) => ({ ring: t < 0.05 }));
      expect(her(w).arms).toBe('tongue');
      wait(w, 1.5, (t) => ({ ring: t < 0.05 }));
      expect(her(w).arms).toBeNull();
    }
  });

  it('is fetched from a few steps off, by pressing what it says on the label', () => {
    const w = atHome();
    wait(w, 4);
    expect(flat(her(w).pos, (first(w).loads[0] as { pos: { x: number; z: number } }).pos)).toBeGreaterThan(2.4);
    wait(w, 3, (t) => ({ ring: t < 0.05 }));
    expect(her(w).arms).toBe('tongue');
  });

  it('goes under the bell, from whichever side of it she puts it down', () => {
    for (const a of [0.4, 2, 3.6, 5.2]) {
      const w = atHome();
      const f = first(w);
      Object.assign(f, { part: 'evening', wedge: 2 });
      const tongue = f.loads[0] as { mode: string; pos: { x: number; z: number } };
      const h = her(w);
      h.pos = v3(BELL.x + Math.sin(a) * 1.9, w.ground(BELL.x, BELL.z), BELL.z + Math.cos(a) * 1.9);
      h.yaw = h.view = yawTo(WEDGE, h.pos);
      h.arms = 'tongue';
      tongue.mode = 'borne';
      wait(w, 1.5, (t) => ({ ring: t < 0.05 }));
      expect(tongue.mode).toBe('lies');
      expect(flat(tongue.pos, BELL)).toBeLessThan(0.6);
    }
  });
});

describe('Marl', () => {
  it('gets to her wherever she is stood, ties it on, and gets back to the gate', () => {
    const wall = YARD_WALL[1];
    // Behind the wall; up on it; in the yard; behind the table; up against the coop; among the trees.
    for (const [x, z] of [[wall.x + 1.3, -0.9], [wall.x, 0.2], [26, -7], [0.8, -6.4], [9, 9.2], [-4, -17]] as const) {
      const w = atHome();
      const f = first(w);
      evening(w, 'helpful', 'marl');
      const h = her(w);
      h.pos = v3(x, x === wall.x ? w.ground(x, z) + 0.98 : w.ground(x, z), z);
      h.vel = v3();
      wait(w, 50);
      expect(h.bare, `${x}, ${z}: ${JSON.stringify(soulAt(f, 'marl').pos)}`).toBe(false);
      expect(f.gate, `${x}, ${z}: ${JSON.stringify(soulAt(f, 'marl').pos)}`).toBe(1);
    }
  });
});

describe('the river', () => {
  it('can be climbed out of, on to the boat, from any side of it there is water', () => {
    const w = atHome();
    evening(w, 'helpful', 'asked');
    const f = first(w);
    const h = her(w);
    for (const [x, z] of [[-3.2, 0.2], [-1.2, 1.8], [-1.2, -1.8], [1.6, 1.7], [1.9, -1.8], [0.3, 1.9]] as const) {
      h.pos = v3(f.ferry.x + x, w.ground(f.ferry.x + x, f.ferry.z + z), f.ferry.z + z);
      h.vel = v3();
      h.state = 'move';
      h.grounded = true;
      wait(w, 0.2);
      expect(h.pos.y).toBeLessThan(-1);
      for (let n = 0; n < 180 && h.pos.y < 0.4; n++) step(w, [{ ...idle(yawTo(h.pos, f.ferry)), my: 1 }]);
      expect(h.pos.y, `${x}, ${z}`).toBeGreaterThan(0.4);
      // Not before she has said where she is from.
      expect(f.part).toBe('asked');
    }
  });

  it('has a goat in it who won’t be put down until he has been seen', () => {
    const w = atHome();
    evening(w, 'helpful', 'overboard');
    const f = first(w);
    const h = her(w);
    wait(w, 6.5);
    const goat = f.loads[3] as { mode: string; pos: { x: number; z: number } };
    h.pos = v3(-82.6, w.ground(-82.6, 2), 2);
    h.arms = 'goat';
    goat.mode = 'borne';
    const heard = wait(w, 0.3, (t) => ({ ring: t > 0.05 && t < 0.1 }));
    expect(h.arms).toBe('goat');
    expect(heard.some((q) => q.e.type === 'clings') || f.part === 'ashore').toBe(true);
  });
});
