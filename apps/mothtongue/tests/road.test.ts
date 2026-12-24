import { describe, expect, test } from 'vitest';
import { soul, soulBy, type Country } from '../src/sim/country.ts';
import { REALLY } from '../src/sim/legend.ts';
import { HOME, STOPS, milesOf, tellerOf } from '../src/sim/souls.ts';
import { looks, passOn, type Saying, type Tale } from '../src/sim/tale.ts';
import type { CryId, Hero, SimEvent, World } from '../src/sim/types.ts';
import { flat, yawTo } from '../src/sim/vec.ts';
import { letGo, miles, onward, play, walk, won } from './help/road.ts';

const NIGHTS: readonly (readonly (readonly [CryId, number])[])[] = [
  [['fire', 7], ['wings', 4]],
  [['horns', 3], ['giant', 7]],
  [['arms', 6], ['crows', 2], ['fire', 4]],
  [['wings', 9]],
  [],
  [['giant', 1], ['horns', 6], ['arms', 3]],
];
const country = (w: World): Country => w.country as Country;
const known = (w: World): { said: Saying[]; gaps: Tale['gaps']; name: string | null } => country(w).life[0]?.known[0] as { said: Saying[]; gaps: Tale['gaps']; name: string | null };
const heroOf = (w: World): Hero => w.heroes[0] as Hero;

/** From the last word in the field until she has been turned into it. */
function journey(seed: number, hands: (w: World) => ReturnType<typeof onward> | null = onward): { w: World; events: SimEvent[] } {
  // Which of them are sitting up goes round in sixes too, so these mustn't.
  const w = won(seed, NIGHTS[(seed + Math.floor(seed / 6)) % NIGHTS.length] as (typeof NIGHTS)[number]);
  const events = letGo(w);
  events.push(...play(w, 90, () => (w.phase === 'road' ? hands(w) : w.phase === 'gate' || known(w) === undefined ? {} : null)));
  return { w, events };
}

/** The same night again without playing it again, for looking at another side of it. */
const nights = new Map<number, ReturnType<typeof journey>>();
const night = (seed: number): ReturnType<typeof journey> => {
  const was = nights.get(seed) ?? journey(seed);
  nights.set(seed, was);
  return was;
};

test('the same night, told by the same people, always makes the same body', () => {
  for (const seed of [1000, 1001, 1005]) {
    const [a, b] = [night(seed), journey(seed)];
    expect(looks(known(a.w).said, known(a.w).gaps)).toBe(looks(known(b.w).said, known(b.w).gaps));
    expect(known(a.w).name).toBe(known(b.w).name);
  }
});

test('nothing changes a story but the people who told it, and it can be told again from the record', () => {
  const bodies = new Set<string>();
  for (let seed = 1000; seed < 1012; seed++) {
    const { w } = night(seed);
    const t = country(w).tale as Tale;
    const by = t.tellings.map((n) => tellerOf(STOPS.find((s) => s.key === n.teller) as (typeof STOPS)[number]));
    expect(by.length).toBeGreaterThan(0);
    expect(by.length).toBeLessThanOrEqual(3);
    const again = passOn({ ...t, details: t.first, gaps: [], tellings: [] }, by);
    expect(looks(again.details, again.gaps)).toBe(looks(t.details, t.gaps));
    expect(again.tellings).toEqual(t.tellings);
    bodies.add(looks(known(w).said, known(w).gaps));
  }
  expect(bodies.size).toBeGreaterThan(7);
});

test('every Saying goes back to something that happened, somewhere, in front of somebody', () => {
  for (let seed = 1000; seed < 1012; seed++) {
    const { w } = night(seed);
    const { said } = known(w);
    expect(said.length).toBeGreaterThan(0);
    expect(heroOf(w).said.map((s) => s.thing).sort()).toEqual(said.map((s) => s.thing).sort());
    for (const s of said) {
      const { truth } = s;
      expect(truth.place).not.toBe('');
      expect(truth.witness).not.toBe('');
      if (s.lent) {
        // It happened to somebody else. It still happened.
        expect(STOPS.find((q) => q.key === s.lent)?.story?.some((l) => l.truth === truth)).toBe(true);
        continue;
      }
      expect(w.people.map((p) => p.name)).toContain(truth.witness);
      expect(REALLY).toHaveProperty(truth.prop);
      const deed = w.record.find((d) => d.prop === truth.prop && d.witnessName === truth.witness && d.at === truth.at);
      if (deed) expect({ x: truth.x, z: truth.z }).toEqual({ x: deed.heroPos.x, z: deed.heroPos.z });
      else expect(['back', 'asleep', 'up']).toContain(truth.prop);
    }
  }
});

describe('what she can do about it, without a word', () => {
  test('somebody who doesn’t stop gets in at the gate before it does, and is nobody, and then isn’t', () => {
    let first = 0;
    for (let seed = 1000; seed < 1006; seed++) {
      const { w, events } = night(seed);
      const gate = events.find((e) => e.type === 'gate');
      if (gate?.type === 'gate' && !gate.known) first++;
      expect(known(w).name).not.toBeNull();
    }
    expect(first).toBeGreaterThan(3);
  });

  test('somebody who walks behind it and listens to all of it is expected', () => {
    let known = 0;
    for (let seed = 1000; seed < 1006; seed++) {
      const { events } = journey(seed, (w) => {
        const c = country(w);
        const where = c.speech ? milesOf(STOPS[c.speech.stop] as (typeof STOPS)[number]) : (c.moth?.miles ?? c.runner?.miles ?? 0);
        // A few steps behind whoever has it.
        return c.town.heard === null && miles(w) > where - 4 ? {} : onward(w);
      });
      const gate = events.find((e) => e.type === 'gate');
      if (gate?.type === 'gate' && gate.known) known++;
    }
    expect(known).toBe(6);
  });

  test('a clank in the ear makes them begin again, once', () => {
    const at = (ring: boolean): { heard: number; rung: number } => {
      const w = won(1000, NIGHTS[0] as (typeof NIGHTS)[number]);
      const first = country(w).lamps.findIndex((l) => l.lit);
      letGo(w);
      const events = play(w, 70, (h) => {
        const c = country(w);
        if (c.town.heard !== null) return null;
        const stop = STOPS[first] as (typeof STOPS)[number];
        const there = flat(h.pos, soul(w, stop.key).pos) < 6;
        if (!there) return onward(w);
        return ring && c.speech?.stop === first && c.speech.t > 0.4 && c.speech.t < 3 ? { ring: h.ringWait <= 0 } : {};
      });
      return { heard: country(w).town.heard as number, rung: events.filter((e) => e.type === 'rung').length };
    };
    const [quiet, loud] = [at(false), at(true)];
    expect(quiet.rung).toBe(0);
    expect(loud.rung).toBe(1);
    expect(loud.heard - quiet.heard).toBeGreaterThan(1.5);
  });

  test('whoever has no light when it goes by doesn’t get to tell it', () => {
    const w = won(1000, NIGHTS[0] as (typeof NIGHTS)[number]);
    letGo(w);
    // The children are the third of them, and it is only a few jars of glow-worms.
    const events = play(w, 70, (h) => {
      const c = country(w);
      if (c.town.heard !== null) return null;
      const jars = c.lamps[2] as Country['lamps'][number];
      if (!jars.lit) return {};
      if (flat(h.pos, jars.pos) > 1.7) return Math.abs(miles(w) - milesOf(STOPS[2] as (typeof STOPS)[number])) < 5 ? { my: 1, view: yawTo(h.pos, jars.pos) } : onward(w);
      return { view: yawTo(h.pos, jars.pos), my: 0.3, strike: h.state === 'move' && h.st > 0.2 };
    });
    expect(events.some((e) => e.type === 'lamp' && e.stop === 2 && !e.lit && e.hers)).toBe(true);
    const t = country(w).tale as Tale;
    expect(t.tellings.length).toBeGreaterThan(0);
    expect(t.tellings.map((n) => n.teller)).not.toContain('tib');
  });

  test('a moth can be knocked back up the road', () => {
    const w = won(1003, NIGHTS[3] as (typeof NIGHTS)[number]);
    letGo(w);
    let was = 0;
    let back = 0;
    play(w, 60, (h) => {
      const m = country(w).moth;
      if (m?.mode === 'reel') {
        back = Math.max(back, was - m.miles);
        return back > 8 ? null : {};
      }
      if (m) was = m.miles;
      // Wait for it a little way past the first of them, in the middle of the road.
      if (!m || flat(m.pos, h.pos) > 2.1) return miles(w) < 32 ? onward(w) : {};
      return { view: yawTo(h.pos, m.pos), my: 0.2, strike: h.state === 'move' };
    });
    expect(back).toBeGreaterThan(8);
  });

  test('if nobody is up, he brings it the whole way himself, just as he saw it', () => {
    const w = won(1001, NIGHTS[1] as (typeof NIGHTS)[number]);
    for (const l of country(w).lamps) l.lit = false;
    letGo(w);
    play(w, 60, () => (country(w).town.heard === null ? {} : null));
    const t = country(w).tale as Tale;
    expect(t.tellings).toEqual([]);
    expect(country(w).town.heard).not.toBeNull();
    expect(looks(t.details, t.gaps)).toBe(looks(t.first, []));
  });
});

test('nobody on the road says the same thing twice in a night', () => {
  for (let seed = 1000; seed < 1006; seed++) {
    const { events } = night(seed);
    const lines = events.filter((e) => e.type === 'say').map((e) => e.text);
    expect(lines.length).toBeGreaterThan(10);
    expect(lines.filter((l, i) => lines.indexOf(l) !== i)).toEqual([]);
  }
});

test('the road can be walked from the field to the square, and there is no way off it', () => {
  const w = won(1000, []);
  letGo(w);
  // Leaning on one side of it and then on the other.
  let t = 0;
  play(w, 60, () => {
    if (w.phase !== 'road') return null;
    const on = onward(w);
    const m = miles(w);
    return { ...on, view: (on.view as number) + (m > 4 && m < HOME - 6 ? 0.7 * Math.sign(Math.sin((t += 1 / 60) * 0.7)) : 0) };
  });
  expect(miles(w)).toBeGreaterThan(HOME - 1);
  expect(soulBy(w, 100)?.name).toBe('Gaffer Mump');
  expect(walk(w, heroOf(w).pos, 1).there).toBe(true);
});
