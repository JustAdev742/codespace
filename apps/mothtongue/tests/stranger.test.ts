// Somebody who knows nothing but the thread and the labels, everywhere there is after the first evening: nobody gets
// stuck there either.

import { describe, expect, it } from 'vitest';
import { openIt } from '../src/player/ahead.ts';
import { Stranger } from '../src/player/stranger.ts';
import { howIs } from '../src/sim/back.ts';
import { setState } from '../src/sim/harm.ts';
import { pressed } from '../src/sim/linen.ts';
import { step } from '../src/sim/step.ts';
import type { SimEvent, World } from '../src/sim/types.ts';
import { flat } from '../src/sim/vec.ts';

type Over = (w: World, e: readonly SimEvent[]) => boolean;
const ends: Over = (_, e) => e.some((q) => q.type === 'end');
const goes: Over = (_, e) => e.some((q) => q.type === 'cost' && q.act === 'go' && q.part !== 'clay');

/** From wherever that address opens to wherever it is over, and how long that took them. */
function on(at: string | World, over: Over, most: number): { w: World; secs: number; shown: number } {
  const w = typeof at === 'string' ? (openIt(new URLSearchParams(at)) as World) : at;
  const who = new Stranger(w.seed, w.heroes[0]?.view);
  for (let i = 0; i < most * 60; i++) {
    step(w, [who.play(w)]);
    const all = [...w.events];
    w.events.length = 0;
    if (all.some((e) => e.type === 'cost' && e.act === 'go' && e.part === 'clay')) pressed(w, 11);
    if (over(w, all)) return { w, secs: i / 60, shown: who.legs.led };
  }
  const h = w.heroes[0]!;
  throw new Error(`${typeof at === 'string' ? at : 'That'} never ended: ${w.phase} ${w.fair?.part ?? w.cost?.part ?? ''}, ${h.state} at ${h.pos.x.toFixed(1)}, ${h.pos.z.toFixed(1)}, going to ${w.lead.what || 'nothing'}`);
}

describe('somebody who knows nothing but the thread and the labels', () => {
  it.each([
    ['along the road at dusk, in at the gate, and as far as the porridge', 'at=dusk', ends, 200, 3],
    ['through a fight, down the road to the fire, and up again in the morning', 'at=camp', ends, 420, 1],
    ['up to the giant, past him, and down to the fire on the other side', 'at=gap', (w) => w.phase === 'fire', 240, 3],
    ['in to market, on to the stage, and off it', 'at=fair', ends, 330, 2],
    ['in at the last gate, and out to the first of the witnesses', 'at=city', goes, 200, 1],
    ['up the last hill', 'at=linen', (w) => w.cost?.part === 'rises', 200, 1],
  ] as [string, string, Over, number, number][])('gets %s', (_, at, over, most, shown) => {
    const it = on(`${at}&seed=3`, over, most);
    expect(it.shown).toBeGreaterThanOrEqual(shown);
  }, 30_000);

  it('can knock whoever saw it into the thing itself, and they go back to where they were stood', () => {
    const w = openIt(new URLSearchParams('at=back&to=back&said=fire:3&seed=3')) as World;
    const v = w.cost!.visit!;
    const p = w.people.find((q) => q.id === v.who)!;
    // Until they are nowhere that they could possibly see her in front of it.
    p.pos = { ...v.at };
    setState(p, 'down', 0.5);
    const { w: after } = on(w, goes, 200);
    expect(flat(p.pos, v.seat)).toBeLessThan(0.6);
    expect(after.cost?.visit?.piece.off).toBe(true);
  });

  // To be held up, waded into, pulled, or stood in front of: there is something hanging on each of them that says so.
  it.each([
    ['load', 'to=head&said=bull:3'],
    ['wade', 'to=feet&said=river'],
    ['line', 'to=back&said=fire:3'],
    ['pull', 'to=feet&said=dance:3'],
  ] as const)('gets the truth out of a witness who saw it like that (%s)', (how, which) => {
    const at = `at=back&${which}&seed=3`;
    expect(howIs(openIt(new URLSearchParams(at))!.cost!.visit!)).toBe(how);
    const { w } = on(at, goes, 200);
    expect(w.cost?.visit?.piece.off).toBe(true);
  }, 30_000);
});
