// Somebody else: sitting down at a fire, and getting up from it again.

import { describe, expect, test } from 'vitest';
import { Seat } from '../src/input/seat.ts';
import { PLAIN } from '../src/input/keys.ts';
import { Camper, type Plans } from '../src/player/camper.ts';
import { Framed, Framer } from '../src/player/pair.ts';
import { SKILLS } from '../src/player/tester.ts';
import { evening } from '../src/sim/country.ts';
import { FIRST_NIGHT, campNight, type Camp } from '../src/sim/camp.ts';
import type { Country } from '../src/sim/country.ts';
import { joins, leaves, mayLeave, roomForOne } from '../src/sim/join.ts';
import { atTheFire, menHere, won } from '../src/sim/later.ts';
import { percept } from '../src/sim/percept.ts';
import { step } from '../src/sim/step.ts';
import type { Hero, SimEvent, World } from '../src/sim/types.ts';

const country = (w: World): Country => w.country as Country;
const camp = (w: World): Camp => country(w).camp as Camp;
const DOES: readonly [Plans, Plans] = [{ does: ['laugh', 'pour', 'laugh', 'boots'] }, { does: ['give', 'wince', 'boots', 'laugh'] }];

/** However many of them there are, and whatever there is to do. */
class Party {
  private readonly campers = [new Camper(1, DOES[0]), new Camper(2, DOES[1], 1)] as const;
  private readonly framed = new Framed(1, SKILLS.steady, 0);
  private readonly framer = new Framer(2, SKILLS.steady, 0);
  readonly events: SimEvent[] = [];

  /** Returns whether it ever came to that. */
  on(w: World, until: (w: World) => boolean, most = 420): boolean {
    for (let i = 0; i < most * 60; i++) {
      if (until(w)) return true;
      const fight = w.heroes.length > 1 && (w.phase === 'cornered' || w.phase === 'fight' || w.phase === 'last');
      step(w, w.heroes.map((h, n) => (fight ? [this.framed, this.framer][n]!.play(percept(w, h), 1 / 60) : this.campers[n]!.play(w))));
      for (const e of w.events) if (e.type === 'call' && e.hero === 1) this.framed.hear(e.way);
      this.events.push(...w.events);
      w.events.length = 0;
    }
    return until(w);
  }
}
const named = (w: World): boolean => w.phase === 'town' && w.heroes.every((h) => h.said.length > 0);

describe('a place by the fire', () => {
  test('there is one by any fire there is, and nowhere else', () => {
    const w = campNight(5);
    const p = new Party();
    expect(roomForOne(w)).toBe(true);
    const free = new Set<string>();
    const full = new Set<string>();
    p.on(w, (q) => {
      const c = camp(q);
      const f = c.part === 'fire' && c.fire && c.fire.stage !== 'off' && c.fire.stage !== 'out' ? 'awake' : c.part === 'fire' ? 'asleep' : c.part;
      (roomForOne(q) ? free : full).add(f);
      return q.phase === 'town';
    });
    expect([...free].sort()).toEqual(['awake', 'field']);
    expect([...full].sort()).toEqual(['asleep', 'fight', 'sleep', 'up', 'walk']);
    for (const other of [evening(3), won(3, [['fire', 7]])]) {
      expect(roomForOne(other)).toBe(false);
      expect(joins(other)).toBe(false);
      expect(other.heroes.length).toBe(1);
    }
    const two = menHere(3, { ...FIRST_NIGHT, two: true }, 2);
    expect(two.heroes.length).toBe(2);
    expect(joins(two)).toBe(false);
  }, 30_000);

  test('whoever sits down in the field is in the fight, and is somebody else in the morning', () => {
    for (const [seed, after] of [[5, 0.4], [9, 14]] as const) {
      const w = campNight(seed);
      const p = new Party();
      p.on(w, () => w.t > after);
      expect(joins(w)).toBe(true);
      expect(roomForOne(w)).toBe(false);
      expect(p.on(w, named)).toBe(true);
      // Each of them for something that somebody really saw.
      for (const h of w.heroes) {
        for (const s of h.said) expect(s.truth?.witness, `${seed}`).toBeTruthy();
        expect(country(w).life.find((l) => l.hero === h.id)?.known.length).toBe(1);
      }
      expect(country(w).tales.map((t) => t.who).sort()).toEqual([0, 1]);
    }
  }, 60_000);

  test('whoever sits down at the fire has missed the fight, and is talked about all the same', () => {
    for (const at of [1, 9, 20]) {
      const w = atTheFire(3, [['fire', 7], ['horns', 4]]);
      const p = new Party();
      p.on(w, () => w.phaseT > at);
      expect(joins(w), `${at}`).toBe(true);
      const [him, her] = [w.heroes[1] as Hero, w.heroes[0] as Hero];
      expect(Math.hypot(him.pos.x - her.pos.x, him.pos.z - her.pos.z)).toBeGreaterThan(0.6);
      expect(p.on(w, named)).toBe(true);
      const theirs = country(w).tales.find((t) => t.who === 1);
      expect(theirs?.tellings.length).toBeGreaterThan(0);
      expect(p.events.filter((e) => e.type === 'mien' && e.hero === 1).length).toBeGreaterThan(0);
    }
  }, 60_000);
});

describe('going home', () => {
  test('whenever it is, the other one gets to the end of the night', () => {
    const moments: Record<string, (w: World) => boolean> = {
      'on the log': (w) => w.t > 6,
      'in the fight': (w) => w.phase === 'fight' && w.phaseT > 9,
      'in the middle of a shout': (w) => (w.heroes[0] as Hero).cry !== null,
      'over the last of them': (w) => w.phase === 'word',
      'on the way to the fire': (w) => camp(w).part === 'walk',
      'while they talk about the one': (w) => camp(w).fire?.stage === 'wait' && camp(w).fire?.about === 0,
      'while they talk about the other': (w) => camp(w).fire?.stage === 'wait' && camp(w).fire?.about === 1,
      'asleep': (w) => camp(w).part === 'sleep',
      'on the bridge': (w) => camp(w).part === 'up' && w.phase === 'road',
      'at breakfast': (w) => w.phase === 'town',
    };
    for (const [when, at] of Object.entries(moments)) {
      const w = campNight(5, { ...FIRST_NIGHT, two: true }, 2);
      const p = new Party();
      expect(p.on(w, at), `never got as far as ${when}`).toBe(true);
      // Nobody walks off in the middle of a sentence.
      p.on(w, mayLeave, 30);
      expect(leaves(w), when).toBe(true);
      expect(w.heroes.length).toBe(1);
      expect(p.on(w, (q) => q.phase === 'over'), when).toBe(true);
      expect(w.ending, when).not.toBe('dead');
      expect((w.heroes[0] as Hero).said.length, when).toBeGreaterThan(0);
      expect(country(w).tales.every((t) => t.who === 0), when).toBe(true);
      expect(w.people.every((q) => q.belief === null || q.belief.hero === 0), when).toBe(true);
    }
  }, 120_000);
});

describe('one keyboard between two', () => {
  test('nothing that is his does anything of hers, but look about', () => {
    const his = new Set(Object.values(PLAIN.half).flat());
    for (const [act, codes] of Object.entries(PLAIN.keys)) if (!act.startsWith('look')) for (const c of codes) expect(his.has(c), `${act} ${c}`).toBe(false);
    // And no key of his is two things.
    expect(his.size).toBe(Object.values(PLAIN.half).flat().length);
  });

  test('and all of his do something', () => {
    const s = new Seat('half');
    const does = (code: string): string => {
      s.letGo();
      s.press(code);
      const i = s.intent(1);
      return Object.entries(i).filter(([k, v]) => k !== 'view' && v !== 0 && v !== false).map(([k, v]) => k + (typeof v === 'number' ? Math.sign(v) : '')).join();
    };
    expect(['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Slash', 'Period', 'Comma', 'KeyM', 'Enter'].map(does)).toEqual(['my1', 'my-1', 'mx-1', 'mx1', 'jump', 'strike', 'dodge', 'glimpse', 'ring']);
    expect(s.takes('KeyW')).toBe(false);
    // A key that was only tapped, however briefly, has still been pressed.
    s.letGo();
    s.press('Enter');
    s.lift('Enter');
    expect(s.intent(0).ring).toBe(true);
    s.spent();
    expect(s.intent(0).ring).toBe(false);
  });
});
