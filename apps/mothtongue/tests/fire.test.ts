// The Fire: what is done about a story while it is being told is what she is in the morning, for one player and for two.

import { describe, expect, test } from 'vitest';
import { Camper } from '../src/player/camper.ts';
import { FIRST_NIGHT, KNOWS_HER, campNight, type Before, type Camp } from '../src/sim/camp.ts';
import type { Country } from '../src/sim/country.ts';
import { PUSHES, ROTA, type Choice, type Fireside, type Reaction } from '../src/sim/fire.ts';
import { atTheFire } from '../src/sim/later.ts';
import { reelOf } from '../src/sim/unravel.ts';
import { STOPS } from '../src/sim/souls.ts';
import { step } from '../src/sim/step.ts';
import { arrive, missing, tell, unsay, type Habit, type Tale, type Teller } from '../src/sim/tale.ts';
import type { Hero, SimEvent, World } from '../src/sim/types.ts';

const REACTIONS: readonly Reaction[] = ['laugh', 'wince', 'pour', 'boots'];
const FIVE: readonly (Reaction | null)[] = [...REACTIONS, null];
const country = (w: World): Country => w.country as Country;
const camp = (w: World): Camp => country(w).camp as Camp;
const habitOf = (key: string): Habit => STOPS.find((s) => s.key === key)?.habit as Habit;

/** Sits there until they have finished with her. */
function sit(w: World, players: readonly Camper[], until: (w: World) => boolean = (q) => camp(q).slept, most = 260): SimEvent[] {
  const out: SimEvent[] = [];
  for (let i = 0; i < most * 60 && !until(w); i++) {
    step(w, players.map((p) => p.play(w)));
    out.push(...w.events);
    w.events.length = 0;
  }
  return out;
}
const look = (t: Tale): string => JSON.stringify([t.details.map((d) => [d.thing, d.part, d.size, d.mood, d.lent]), missing(t)]);
const CRIES = [['fire', 7], ['horns', 4]] as const;

/** What it should come to: the rule on the back of the box, applied by hand. */
function byHand(first: Tale, night: number, does: readonly (Reaction | null)[], pell: Teller['habit']): Tale {
  const [a, b] = ROTA[night % ROTA.length] as readonly [string, string];
  const tellers: Teller[] = [{ id: a, habit: habitOf(a), fire: true }, { id: b, habit: habitOf(b), fire: true }, { id: 'pell', habit: pell, fire: true }];
  return tellers.reduce((t, who, i) => tell(t, does[i] ? { id: who.id, habit: PUSHES[does[i] as Reaction], fire: true } : who), first);
}

describe('alone', () => {
  test('every way of sitting there makes what it says it makes, and nothing else does', () => {
    // Each of the five things in each of the three places, next to each of the others.
    FIVE.forEach((a, n) =>
      FIVE.forEach((b, m) => {
        const c = FIVE[(n + m) % 5] as Reaction | null;
        const night = n % ROTA.length;
        const w = atTheFire(3, CRIES, { ...FIRST_NIGHT, night });
        const first = camp(w).tales[0] as Tale;
        sit(w, [new Camper(n, { does: [a, b, c] })]);
        expect(look(country(w).tales[0] as Tale)).toBe(look(byHand(first, night, [a, b, c], 'swap')));
      }),
    );
  }, 60_000);

  test('and there is a lot of difference between one way of sitting there and another', () => {
    const first = camp(atTheFire(3, CRIES)).tales[0] as Tale;
    for (const night of [0, 1, 2, 3, 4]) {
      const all = FIVE.flatMap((a) => FIVE.flatMap((b) => FIVE.map((c) => look(byHand(first, night, [a, b, c], 'swap')))));
      expect(new Set(all).size).toBeGreaterThanOrEqual(20);
    }
  });

  test('it is the reaction that does it, not who was telling it, and not how quickly', () => {
    for (const r of REACTIONS) {
      const did = [0, 1, 2, 3, 4].map((night) => {
        const w = atTheFire(5, CRIES, { ...FIRST_NIGHT, night });
        const all = sit(w, [new Camper(night, { does: [r, r, r] })]);
        return [look(country(w).tales[0] as Tale), all.filter((e) => e.type === 'mien').length].join();
      });
      expect(new Set(did).size).toBe(1);
    }
  });

  test('in the morning, that is who she is', () => {
    for (const [seed, does] of [[2, ['laugh', 'pour', 'boots']], [4, ['wince', 'laugh', 'laugh']], [7, [null, 'boots', null]]] as const) {
      const w = atTheFire(seed, CRIES, { ...FIRST_NIGHT, night: seed % 5 });
      const first = camp(w).tales[0] as Tale;
      const p = new Camper(seed, { does });
      sit(w, [p], (q) => q.phase === 'town', 400);
      const h = w.heroes[0] as Hero;
      const want = arrive(byHand(first, seed % 5, does, 'swap'), 'Slubwater');
      expect(new Set(h.said.map((s) => `${s.thing}${s.size}${s.mood}${s.part}`))).toEqual(new Set(want.map((s) => `${s.thing}${s.size}${s.mood}${s.part}`)));
      // And there is a record of it, with everybody's name on it, right back to who saw it.
      const reel = reelOf(country(w).life[0]);
      expect(reel?.undoings.map((u) => u.where)).toEqual(['at the boatmen’s fire', 'at the boatmen’s fire', 'at the boatmen’s fire']);
      expect(reel?.undoings[0]?.who).toBe('Pell');
      expect(reel?.sights.every((s) => s.really.length > 0 && s.who.length > 0)).toBe(true);
    }
  });

  test('once a night she can say that that isn’t how it went, and one of them comes off again', () => {
    for (const after of [1, 2, 3]) {
      const w = atTheFire(6, CRIES);
      const first = camp(w).tales[0] as Tale;
      const all = sit(w, [new Camper(1, { does: ['laugh', 'boots', 'pour'], swears: after })]);
      expect(all.filter((e) => e.type === 'sworn')).toHaveLength(1);
      const done = country(w).tales[0] as Tale;
      const tellers = ['laugh', 'boots', 'pour'] as const;
      let want = first;
      tellers.forEach((r, i) => {
        want = tell(want, { id: (['marrow', 'comfit', 'pell'] as const)[i] as string, habit: PUSHES[r], fire: true });
        if (i + 1 === after) want = unsay(want);
      });
      expect(look(done)).toBe(look(want));
      expect(done.tellings).toHaveLength(2);
      // Nobody has ever heard what she says. There is only the one thing that ever comes out.
      expect(all.some((e) => e.type === 'moth' && e.who === -1)).toBe(true);
    }
  });

  test('Pell makes it better until she knows her, and after that she makes it so', () => {
    /** How far a story is from what happened. */
    const off = (t: Tale): number =>
      t.gaps.length + t.details.reduce((sum, d) => {
        const was = t.first.find((f) => f.part === d.part);
        return sum + (d.lent || !was ? 6 : (was.thing === d.thing ? 0 : 3) + Math.max(0, d.size - was.size)) + (d.mood === 'plain' ? 0 : 1);
      }, 0);
    for (const knows of [0, 1, 2, 3, 5]) {
      const w = atTheFire(8, CRIES, { ...FIRST_NIGHT, night: knows, knows });
      sit(w, [new Camper(1, { does: ['laugh', 'laugh', null] })]);
      const t = country(w).tales[0] as Tale;
      const last = t.tellings.at(-1);
      expect(last?.teller).toBe('pell');
      expect(last?.habit).toBe(knows >= KNOWS_HER ? 'true' : 'swap');
      const before = { ...t, details: last?.before ?? [], gaps: t.tellings.at(-2)?.gaps ?? [] } as Tale;
      if (knows >= KNOWS_HER) expect(off(t)).toBeLessThan(off(before));
      else expect(off(t)).toBeGreaterThanOrEqual(off(before));
    }
  });

  test('somebody who has nobody left to say what he saw still ends up as something', () => {
    for (const end of ['silent', 'dead', 'told'] as const) {
      const w = atTheFire(4, end === 'told' ? [] : CRIES, FIRST_NIGHT, 1, end);
      const all = sit(w, [new Camper(1, { does: [] })]);
      const t = country(w).tales[0] as Tale;
      // Nobody saw her; or everybody saw her go down; or there is only what was behind her.
      expect(t.first.map((d) => d.thing)).toContain({ told: 'giant', silent: 'unseen', dead: 'dead' }[end]);
      expect(t.tellings).toHaveLength(3);
      expect(all.filter((e) => e.type === 'say').length).toBeGreaterThan(10);
    }
  });
});

describe('with a friend', () => {
  const PLANS: readonly (readonly [readonly (Choice | null)[], readonly (Choice | null)[]])[] = [
    // The first does this about their own tale and to the other's; and so does the second.
    [['laugh', 'pour', 'give'], ['boots', 'wince', 'laugh']],
    [['boots', null, 'laugh'], ['give', 'laugh', 'pour']],
    [[null, 'wince', 'wince'], ['pour', 'boots', null]],
  ];
  test('the one who was there goes first, with five things to choose from, and then it goes round', () => {
    PLANS.forEach(([one, two], n) => {
      const before: Before = { ...FIRST_NIGHT, night: n, two: true };
      const w = atTheFire(9 + n, [['fire', 7], ['arms', 4]], before, 2);
      const [a, b] = camp(w).tales as [Tale, Tale];
      expect([a.who, b.who]).toEqual([0, 1]);
      // About the first of them: the other one tells it, then somebody who lives here, then Pell, with the first pulling faces.
      // And then the same again, the other way about. So the first has two goes at faces, and one at telling; and the second one at telling, and two at faces.
      sit(w, [new Camper(1, { does: one }), new Camper(2, { does: two }, 1)], undefined, 400);
      const keys = ROTA[n % ROTA.length] as readonly [string, string];
      const by = (t: Tale, id: string, own: Teller, did: Choice | null | undefined): Tale => tell(t, did ? { id, habit: PUSHES[did], fire: true, ...(did === 'give' && own.story ? { story: own.story } : {}) } : own);
      const friend = (t: Tale): Teller => ({ id: 'friend', habit: 'join', fire: true, story: t.first.map((d) => ({ thing: d.thing, size: d.size, truth: d.truth })) });
      const plain = (id: string): Teller => ({ id, habit: id === 'pell' ? 'swap' : habitOf(id), fire: true });
      let first = by(a, 'friend', friend(b), two[0]);
      first = by(first, keys[0], plain(keys[0]), one[0]);
      first = by(first, 'pell', plain('pell'), one[1]);
      let second = by(b, 'hood', { ...friend(a), id: 'hood' }, one[2]);
      second = by(second, keys[1], plain(keys[1]), two[1]);
      second = by(second, 'pell', plain('pell'), two[2]);
      expect((country(w).tales as Tale[]).map(look)).toEqual([look(first), look(second)]);
    });
  }, 60_000);

  test('and in the morning they are both of them somebody else', () => {
    const w = atTheFire(12, [['fire', 7], ['horns', 5], ['giant', 4]], { ...FIRST_NIGHT, two: true }, 2);
    sit(w, [new Camper(1, { does: ['laugh', 'pour', 'laugh'] }), new Camper(2, { does: ['give', 'boots', null] }, 1)], (q) => q.phase === 'town', 500);
    const tales = country(w).tales;
    for (const h of w.heroes) {
      const want = arrive(tales[h.id] as Tale, 'Slubwater');
      expect(want.length).toBeGreaterThan(0);
      expect(new Set(h.said.map((s) => `${s.thing}${s.size}${s.mood}`))).toEqual(new Set(want.map((s) => `${s.thing}${s.size}${s.mood}`)));
      expect(country(w).life[h.id]?.known.at(-1)?.name).toBeTruthy();
      expect(h.state).not.toBe('held');
    }
    expect(w.heroes[0]?.said).not.toEqual(w.heroes[1]?.said);
  });

  test('each of them can take back one thing', () => {
    const w = atTheFire(12, [['fire', 7], ['horns', 5]], { ...FIRST_NIGHT, two: true }, 2);
    const all = sit(w, [new Camper(1, { does: ['laugh', 'laugh', 'laugh'], swears: 2 }), new Camper(2, { does: ['laugh', 'laugh', 'laugh'], swears: 1 }, 1)], undefined, 400);
    expect(all.filter((e) => e.type === 'sworn').map((e) => e.type === 'sworn' && e.hero)).toEqual([0, 1]);
    expect(country(w).tales.map((t) => t.tellings.length)).toEqual([2, 2]);
  });
});

test('a whole night, from the end of a log to breakfast, by somebody holding a stick', () => {
  for (const [seed, night] of [[3, 0], [11, 1]] as const) {
    const w = campNight(seed, { night, practice: night * 2, knows: night, was: 'goat', two: false });
    const p = new Camper(seed, { does: ['laugh', 'laugh', 'wince', 'pour'], hurry: night > 0 }, 0, w.heroes[0]?.view);
    const said: string[] = [];
    let men = 0;
    for (let i = 0; i < 60 * 500 && w.phase !== 'over'; i++) {
      step(w, [p.play(w)]);
      for (const e of w.events) {
        if (e.type === 'say') said.push(e.text);
        if (e.type === 'men') {
          men = said.length;
          p.shown((w.heroes[0] as Hero).view);
        }
      }
      w.events.length = 0;
    }
    expect(w.phase).toBe('over');
    expect(country(w).town.fed).not.toBeNull();
    expect(men).toBeGreaterThan(1);
    expect((country(w).life[0]?.tales.at(-1) as Tale).tellings).toHaveLength(3);
    expect(w.pell?.knows).toBe(night + 1);
    const lines = said.slice(men).filter((t) => t.length > 14);
    // Nobody says anything twice, except for whatever they are all screaming.
    const twice = lines.filter((t, i) => lines.indexOf(t) !== i && !/on fire|wings|Horns|size of it|ten arms|all crows/.test(t));
    expect(twice).toEqual([]);
  }
}, 60_000);

test('nobody has to do anything at all', () => {
  const w = atTheFire(3, CRIES);
  sit(w, [new Camper(1, { does: [] })]);
  const f = camp(w).fire as Fireside;
  expect(f.stage).toBe('out');
  expect((country(w).tales[0] as Tale).tellings.map((t) => t.habit)).toEqual(['grow', 'sweeten', 'swap']);
});
