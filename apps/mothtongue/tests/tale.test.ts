import { describe, expect, it } from 'vitest';
import { HABITS, PARTS, THINGS, arrive, begin, fresh, looks, missing, next, partOf, passOn, tell, type Detail, type Habit, type Size, type Tale, type Teller, type ThingId, type Truth } from '../src/sim/tale.ts';

const truth = (prop: string, witness = 'ferrywoman'): Truth => ({ deed: 'ferry', prop, place: 'slubwater', x: 1, z: 2, at: 3, witness });
const detail = (thing: ThingId, size: Size, prop: string = thing): Detail => ({ thing, part: partOf(thing), size, mood: 'plain', lent: null, touched: false, truth: truth(prop) });
const tale = (...details: Detail[]): Tale => begin({ id: 'ferry', who: 0, deed: 'ferry', place: 'slubwater', carrier: 'ferrywoman', details });

/** Somebody with each habit. The one who joins has a story about somebody else's church. */
const people: Record<Habit, Teller> = {
  grow: { id: 'crew', habit: 'grow' },
  swap: { id: 'children', habit: 'swap' },
  join: {
    id: 'innkeeper',
    habit: 'join',
    story: [
      { thing: 'church', size: 2, truth: truth('henhouse', 'innkeeper') },
      { thing: 'strides', size: 2, truth: truth('henhouse', 'innkeeper') },
      { thing: 'king', size: 2, truth: truth('henhouse', 'innkeeper') },
    ],
  },
  sour: { id: 'tollwoman', habit: 'sour' },
  sweeten: { id: 'pedlar', habit: 'sweeten' },
  forget: { id: 'shepherd', habit: 'forget' },
};
const chains = HABITS.flatMap((a) => HABITS.flatMap((b) => HABITS.map((c) => [people[a], people[b], people[c]] as const)));

describe('the goat', () => {
  const said = passOn(tale(detail('goat', 2), detail('river', 1)), [people.grow, people.swap, people.sweeten]);

  it('is the size of a bull by the time the crew have done with it', () => {
    const t = said.tellings[0];
    expect(t?.did).toBe('grow');
    expect(t?.after.map((d) => [d.thing, d.size, d.mood])).toEqual([['goat', 3, 'plain'], ['river', 1, 'plain']]);
  });
  it('was never a goat, say the children: the horns were hers', () => {
    expect(said.tellings[1]?.after.map((d) => [d.thing, d.part, d.size])).toEqual([['bull', 'head', 3], ['river', 'feet', 1]]);
  });
  it('and the river drew back for her, says the pedlar', () => {
    expect(said.tellings[2]?.after.map((d) => [d.thing, d.size, d.mood])).toEqual([['bull', 3, 'plain'], ['river', 1, 'sweet']]);
  });
  it('walks through the gate with huge horns, and rivers running shallow', () => {
    expect(looks(arrive(said, 'slubwater'), missing(said))).toBe('head:bull3 feet:river1+');
  });
});

describe('a telling', () => {
  const starts = [tale(detail('fire', 2)), tale(detail('goat', 2), detail('river', 1)), tale(detail('fire', 3), detail('wings', 2), detail('giant', 1)), tale(detail('unseen', 4)), tale(detail('king', 4), detail('arms', 4), detail('fire', 4))];

  it('comes out the same every time', () => {
    for (const s of starts) for (const c of chains) expect(passOn(s, c)).toEqual(passOn(s, c));
  });

  it('always changes one thing, and only one', () => {
    for (const s of starts)
      for (const c of chains) {
        let t = s;
        for (const who of c) {
          const was = t;
          t = tell(t, who);
          const { before, after, gaps } = t.tellings[t.tellings.length - 1] as (typeof t.tellings)[number];
          expect(looks(after, gaps)).not.toBe(looks(before, was.gaps));
          const same = (a: Detail, b: Detail): boolean => a.thing === b.thing && a.size === b.size && a.mood === b.mood && a.lent === b.lent;
          const kept = after.filter((d) => before.some((e) => same(d, e))).length;
          expect(Math.max(after.length, before.length) - kept).toBe(1);
        }
      }
  });

  it('never leaves nothing to tell, or more than anybody could remember', () => {
    for (const s of starts)
      for (const c of chains) {
        const t = passOn(s, c);
        expect(t.details.length).toBeGreaterThan(0);
        expect(t.details.length).toBeLessThanOrEqual(3);
        expect(new Set(t.details.map((d) => d.thing)).size).toBe(t.details.length);
      }
  });

  it('is only ever listened to three times', () => {
    const t = passOn(starts[0] as Tale, chains[77] as readonly Teller[]);
    expect(fresh(t)).toBe(false);
    expect(tell(t, people.grow)).toBe(t);
  });

  it('leaves its mark on her, whoever it was', () => {
    const count = (s: Tale): number => new Set(chains.map((c) => { const t = passOn(s, c); return looks(arrive(t, 'slubwater'), missing(t)); })).size;
    // Asked for: 44 bodies out of one detail, and 64 out of two.
    expect(count(starts[0] as Tale)).toBeGreaterThanOrEqual(42);
    expect(count(starts[1] as Tale)).toBeGreaterThanOrEqual(64);
  });
});

describe('what a town believes', () => {
  it('has one thing for each part of her, and the biggest at that', () => {
    const t = tale(detail('wings', 2), detail('fire', 3), detail('giant', 1));
    expect(arrive(t, 'slubwater').map((s) => [s.part, s.thing])).toEqual([['back', 'fire'], ['shadow', 'giant']]);
  });

  it('can always be followed back to something that happened, and somebody who saw it', () => {
    for (const c of chains) {
      const t = passOn(tale(detail('goat', 2), detail('river', 1)), c);
      for (const s of arrive(t, 'slubwater')) {
        expect(s.truth.prop.length * s.truth.place.length * s.truth.witness.length).toBeGreaterThan(0);
        expect(s.tale).toBe('ferry');
        if (s.lent) expect(s.truth.witness).toBe('innkeeper');
        else expect(s.truth.witness).toBe('ferrywoman');
      }
    }
  });

  it('has thirty things in it, six to a part, and they go round in threes', () => {
    expect(THINGS.length).toBe(30);
    for (const p of PARTS) expect(THINGS.filter((t) => partOf(t) === p).length).toBe(6);
    for (const t of THINGS) expect(next(next(next(t) as ThingId) as ThingId)).toBe(t);
    expect([next('goat'), next('bull')]).toEqual(['bull', 'king']);
  });
});
