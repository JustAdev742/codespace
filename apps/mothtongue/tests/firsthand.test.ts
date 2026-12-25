// People who have met her: what comes off when she is near them, what they teach her, and the one thing only they can do.

import { expect, test } from 'vitest';
import { understood } from '../src/game/keep.ts';
import { downTheHill } from '../src/sim/later.ts';
import { marketDay, overTheTop, toMarket } from '../src/player/ahead.ts';
import { Wayfarer, type Manner } from '../src/player/wayfarer.ts';
import { evening } from '../src/sim/country.ts';
import { AGAIN, SLIDES, stillSaid } from '../src/sim/firsthand.ts';
import { taleOf, type Life } from '../src/sim/legend.ts';
import { afterwards, remember, sinceTheFerry, unheardOf } from '../src/sim/nights.ts';
import { idOf } from '../src/sim/souls.ts';
import { step } from '../src/sim/step.ts';
import { arrive } from '../src/sim/tale.ts';
import { arriveWith } from '../src/sim/town.ts';
import type { SimEvent, World } from '../src/sim/types.ts';
import { beatAt } from '../src/sim/unravel.ts';
import { still } from './help/play.ts';

type Things = Parameters<typeof taleOf>[0];
const TWO: Things = [{ thing: 'fire', size: 3 }, { thing: 'grip', size: 2 }];
const LOVAGE = idOf('lovage');
const life = (w: World): Life => w.country?.life[0] as Life;

/** The gate, on the second morning. Somebody in there has already given her breakfast once. */
function second(seed: number, said: Things = TWO, heroes = 1): World {
  const w = evening(seed, heroes);
  remember(w, { ...unheardOf(seed), lives: [sinceTheFerry()] });
  arriveWith(w, taleOf(said, 0));
  return w;
}

/** Until it is over, or for so long; and everything that happened, with when. */
function play(w: World, manners: readonly Manner[], seconds = 150, each?: (w: World) => void): [number, SimEvent][] {
  const all: [number, SimEvent][] = [];
  const hands = manners.map((m) => new Wayfarer(m));
  for (let i = 0; i < seconds * 60 && w.phase !== 'over'; i++) {
    step(w, w.heroes.map((h, n) => ({ ...still(h.view), ...(hands[n]?.play(w) ?? {}) })));
    for (const e of w.events) all.push([w.t, e]);
    each?.(w);
    w.events.length = 0;
  }
  return all;
}
const first = <T extends SimEvent['type']>(all: [number, SimEvent][], type: T): Extract<SimEvent, { type: T }> | undefined => all.find(([, e]) => e.type === type)?.[1] as never;
const when = (all: [number, SimEvent][], type: SimEvent['type']): number => all.find(([, e]) => e.type === type)?.[0] ?? Infinity;

test('it slides off on the way to somebody who has met her, and the door is the right size', () => {
  const w = second(3, [{ thing: 'king', size: 4 }, { thing: 'river', size: 1 }]);
  let far = 0;
  const all = play(w, ['listen'], 150, (now) => {
    const h = now.heroes[0]!;
    const l = now.country!.souls.find((s) => s.id === LOVAGE)!;
    if (now.events.some((e) => e.type === 'shed' && !e.on)) far = Math.hypot(h.pos.x - l.pos.x, h.pos.z - l.pos.z);
    // Whatever it says on the gate, nobody in there is anybody but themselves.
    if (h.state === 'sit') expect(h.said).toEqual([]);
  });
  expect(far).toBeGreaterThan(SLIDES - 0.6);
  expect(far).toBeLessThan(AGAIN);
  expect(when(all, 'named')).toBeLessThan(when(all, 'shed'));
  expect(all.some(([, e]) => e.type === 'door')).toBe(false);
  expect(all.some(([, e]) => e.type === 'learns' && e.craft === 'darned')).toBe(true);
  expect(w.phase).toBe('over');
  expect(life(w).craft).toContain('darned');
  // She only sat down with somebody. It is all still there, outside.
  expect(life(w).known.at(-1)?.said.map((s) => s.thing).sort()).toEqual(['king', 'river']);
});

test('somebody who pulls the thread to the end can have the lie at the end of it cut off, for good', () => {
  const w = second(3);
  let looked = false;
  const all = play(w, ['snip'], 150, (now) => {
    const p = now.heroes[0]!.pull;
    if (p && beatAt(p.reel, p.t).n > p.reel.undoings.length) looked = true;
  });
  expect(looked).toBe(true);
  const cut = first(all, 'cut')!;
  expect(cut.thing).toBe('fire');
  expect(when(all, 'pull')).toBeLessThan(when(all, 'cut'));
  expect(life(w).cut).toHaveLength(1);
  expect(w.country!.snipped.length).toBe(1);
  // One a day. The other one is still on.
  const here = life(w).known.at(-1)!;
  expect(here.said.map((s) => s.thing)).toEqual(['grip']);
  expect(here.name).not.toMatch(/fire/i);
  // Nobody can bring it back by telling it again, and shutting the page doesn't either.
  const told = arrive(life(w).tales.at(-1)!, 'Low Carding');
  expect(told.map((s) => s.thing).sort()).toEqual(['fire', 'grip']);
  expect(stillSaid(life(w), told).map((s) => s.thing)).toEqual(['grip']);
  const kept = understood(JSON.parse(JSON.stringify({ ...afterwards(w, unheardOf(3), 4), chapter: 'night', part: 'away', home: 5 })));
  expect(kept?.lives[0]?.cut).toEqual(life(w).cut);
  expect(kept?.lives[0]?.firsthand).toContain(LOVAGE);
});

test('she can say no, or never look, and nothing is cut', () => {
  for (const manner of ['keep', 'listen'] as const) {
    const w = second(5);
    const all = play(w, [manner]);
    expect(w.phase).toBe('over');
    expect(first(all, 'cut')).toBeUndefined();
    expect(life(w).cut).toEqual([]);
    expect(life(w).known.at(-1)?.said).toHaveLength(2);
  }
});

test('nobody who has never met her can make it come off', () => {
  const w = evening(3);
  arriveWith(w, taleOf(TWO, 0));
  const all = play(w, ['listen']);
  expect(first(all, 'shed')).toBeUndefined();
  expect(w.phase).toBe('over');
  // And now somebody has.
  expect(life(w).firsthand).toContain(LOVAGE);
});

test('two of them, and only one has been here before: it is only hers that comes off', () => {
  const w = second(3, TWO, 2);
  const all = play(w, ['listen', 'listen'], 170);
  expect(w.phase).toBe('over');
  expect(all.some(([, e]) => e.type === 'shed' && e.hero === 0)).toBe(true);
  expect(all.some(([, e]) => e.type === 'shed' && e.hero === 1)).toBe(false);
  // By the end of breakfast there is nobody at that table who hasn't.
  for (const l of w.country!.life) expect(l.firsthand).toContain(LOVAGE);
});

test('a pie woman teaches her to climb, a shepherd to swing, and a player to stand still', () => {
  // With a pie woman on her shoulders, and then without.
  const up = overTheTop(3, ['insulted', 'fire'], 220, arrive(taleOf([{ thing: 'river' }], 0), 'Slubwater'), 1);
  const h = up.heroes[0]!;
  expect(h.craft).toContain('climbs');
  expect(life(up).firsthand).toContain(idOf('ounce'));
  // The next morning, before she has got as far as the road, somebody asks if she has ever been shown how to swing that.
  const said: string[] = [];
  const camp = up.country!.camp!;
  for (let i = 0; i < 200 * 60 && camp.part !== 'up'; i++) step(up, [{ ...still(h.view), jump: i % 40 < 4 }]);
  for (let i = 0; i < 16 * 60; i++) {
    up.events.length = 0;
    step(up, [{ ...still(h.view), strike: said.length > 0 && i % 90 < 5 }]);
    for (const e of up.events) if (e.type === 'say' && e.who === idOf('yarrow')) said.push(e.text);
  }
  expect(said.length).toBeGreaterThan(2);
  expect(h.craft).toContain('crook');
  expect(life(up).firsthand).toContain(idOf('yarrow'));
  // Win or lose, there is a talk about it afterwards, on a bale.
  const w = toMarket(marketDay(3, [downTheHill('fought', ['yarrow', 'fell'])]), 'end', 2, 'steady');
  expect(w.heroes[0]!.craft).toContain('poses');
  expect(w.country!.life[0]!.firsthand).toContain(idOf('lark'));
  // And what they had been telling each other about her got there before she did, and is written down.
  expect(w.country!.life[0]!.tales.at(-1)?.deed).toBe('pass');
});
