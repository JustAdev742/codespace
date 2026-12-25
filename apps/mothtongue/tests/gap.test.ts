import { describe, expect, it } from 'vitest';
import { Hiker, type Errand } from '../src/player/hiker.ts';
import { spotsFor } from '../src/sim/knots.ts';
import { HALF, HIM, LEAST, inHisHand, palmAt, theGap } from '../src/sim/gap.ts';
import { HELD_UP } from '../src/sim/load.ts';
import { glimpse } from '../src/sim/glimpse.ts';
import { eyeOf } from '../src/sim/knots.ts';
import { idle, step } from '../src/sim/step.ts';
import { PALE, OUT, ledger, litBy, type Answer } from '../src/sim/talk.ts';
import type { Saying } from '../src/sim/tale.ts';
import type { SimEvent, World } from '../src/sim/types.ts';
import { FOLD, SHELF, STUCK, gap, inGap, placeIn, uplandY } from '../src/sim/upland.ts';
import { RECITED } from '../src/sim/words/hem.ts';
import { NAMES } from '../src/sim/words/names.ts';

type Heard = { t: number; e: SimEvent };
/** Goes and does it, with a stick and some buttons. */
function walk(errands: Errand[], secs: number, said: readonly (readonly Saying[])[] = [], seed = 3): { w: World; heard: Heard[]; done: boolean } {
  const w = theGap(seed, 1, said);
  const p = new Hiker(errands);
  const heard: Heard[] = [];
  for (let i = 0; i < secs * 60 && !p.done; i++) {
    step(w, [p.play(w, w.heroes[0]!, 1 / 60)]);
    for (const e of w.events) heard.push({ t: w.t, e });
    w.events.length = 0;
  }
  return { w, heard, done: p.done };
}
const said = (heard: Heard[]): string[] => heard.flatMap(({ e }) => (e.type === 'say' ? [e.text] : []));
const fame = (n: number): Saying[] =>
  Array.from({ length: n }, (_, i) => ({ thing: (['bull', 'grip', 'fire', 'strides', 'giant'] as const)[i % 5]!, part: (['head', 'hands', 'back', 'feet', 'shadow'] as const)[i % 5]!, size: 1, mood: 'plain', lent: null, touched: false, truth: { deed: 'bonfire', prop: 'bonfire', place: 'a field', x: 0, z: 0, at: 0, witness: 'Ansel' }, town: 'Slubwater', tale: 'x' }) as unknown as Saying);

describe('five answers', () => {
  const ways: [Errand, Answer, RegExp, number][] = [
    ['fought', 'fought', /Nobody’s ever \*hit\* me/, 70],
    ['insulted', 'insulted', /Budge up/, 70],
    ['brother', 'brother', /I’VE GOT A \*BROTHER/, 70],
    ['kinder', 'kinder', /You’ve got nice hands/, 70],
    ['alone', 'alone', /She’s \*behind\* you/, 60],
    // The same answer, by way of what he said.
    ['under', 'alone', /She’s \*behind\* you/, 70],
  ];
  for (const [errand, answer, line, secs] of ways)
    it(`${errand}: from the bottom of the hill to the other side of him`, () => {
      const { w, heard, done } = walk([errand], secs);
      expect(done).toBe(true);
      expect(w.upland!.answer).toBe(answer);
      expect(w.upland!.settled).not.toBeNull();
      expect(said(heard).some((t) => line.test(t))).toBe(true);
      // Whatever became of him, it was only the one thing.
      expect(heard.filter(({ e }) => e.type === 'settled')).toHaveLength(1);
      // And nobody says any of it twice.
      const his = heard.flatMap(({ e }) => (e.type === 'say' && e.who === HIM ? [e.text] : []));
      expect(new Set(his).size).toBe(his.length);
    });

  it('is as big as however many of them are thinking about him', () => {
    const w = theGap(3);
    for (let i = 0; i < 120; i++) step(w, [idle(0)]);
    expect(w.upland!.grutch.k).toBeCloseTo(1, 1);
    // Eight of them have got something else on their minds.
    w.upland!.file.slice(0, 8).forEach((id) => {
      const p = w.people.find((q) => q.id === id)!;
      p.belief = { hero: 0, cry: 'fire', until: w.t + 9, since: w.t, from: p.id } as never;
    });
    const h = w.heroes[0]!;
    h.cry = { id: 'fire', strength: 8, since: w.t, shouter: 1, prop: 'x' } as never;
    for (let i = 0; i < 150; i++) step(w, [idle(0)]);
    // The other half of him is people who have never been here. That half is what she has to knock off him.
    expect(w.upland!.grutch.k).toBeLessThan(HALF + 0.1);
    for (let i = 0; i < 60 * 12; i++) step(w, [idle(0)]);
    expect(w.upland!.grutch.k).toBeGreaterThan(0.95);
  });

  it('cannot be hurt by one woman and a bell, while everybody is watching him', () => {
    const w = theGap(3);
    const h = w.heroes[0]!;
    const at = placeIn(-1);
    Object.assign(h.pos, { ...at, y: uplandY(at.x, at.z) });
    for (let i = 0; i < 60 * 40 && h.state !== 'down'; i++) step(w, [{ ...idle(h.view), my: 1, strike: i % 24 < 3 }]);
    expect(w.upland!.grutch.hits).toBe(0);
    expect(w.upland!.answer).toBeNull();
  });

  it('forgets, so that nothing anybody has shouted shuts a way for good', () => {
    const w = theGap(3);
    for (const p of w.people) p.spent = ['giant', 'horns', 'iron'];
    for (let i = 0; i < 60 * 26; i++) step(w, [idle(0)]);
    expect(w.people.every((p) => p.spent.length === 0)).toBe(true);
  });

  it('has something in the pass for each of the lies that can be told there', () => {
    const w = theGap(3);
    for (let i = 0; i < 90; i++) step(w, [idle(0)]);
    for (const p of w.props) {
      const seen = w.people.some((who) => spotsFor(w, eyeOf(who), p).some((s) => glimpse(eyeOf(who), s, w).some((g) => g.prop === p.id)));
      expect(seen, `${p.id} from somewhere in the queue`).toBe(true);
    }
  });

  it('only has the lamb in his hand from down there, and only if she holds it in the right place', () => {
    const w = theGap(3);
    w.upland!.grutch.palm = palmAt(1);
    const held = (s: number, q: number): number => inHisHand(w, { ...gap(s, q), y: SHELF.y + HELD_UP }).length;
    // Where she got herself stuck is no good at all. Three steps along is perfect.
    expect(held(STUCK.s, STUCK.q)).toBe(0);
    expect(held(-2.2, 7.1)).toBeGreaterThan(7);
  });

  it('says the thing about her legs, and then they are', () => {
    const w = theGap(3);
    const h = w.heroes[0]!;
    const at = placeIn(2);
    Object.assign(h.pos, { x: at.x + 1.6, y: uplandY(at.x + 1.6, at.z), z: at.z });
    const curses = new Set<string>();
    let least = 1;
    for (let i = 0; i < 60 * 60; i++) {
      step(w, [idle(h.view)]);
      h.stitches = 5;
      if (h.curse) curses.add(h.curse.id);
      least = Math.min(least, h.size);
      if (h.curse?.id === 'spoon') expect(h.tongue).not.toBeNull();
    }
    expect([...curses].sort()).toEqual(['feet', 'small', 'spoon']);
    expect(least).toBeLessThan(0.4);
    expect(LEAST).toBeLessThan(0.2);
  });
});

describe('talk', () => {
  it('there is only so much of it', () => {
    for (const how of ['fought', 'insulted', 'brother', 'kinder', 'alone'] as const)
      for (const n of [0, 5, 12, 30]) {
        const l = ledger(how, n, 0);
        expect(l.others + l.him + l.hem + l.her).toBeCloseTo(12);
        expect(ledger(how, n + 4, 0).hem).toBeLessThan(l.hem);
        expect(ledger(how, n, 1).hem).toBeGreaterThan(l.hem);
      }
  });

  it('loses a hamlet that has nothing left to be known for but her', () => {
    expect(litBy(ledger('fought', 9, 0).hem)).toBe('out');
    expect(litBy(ledger('kinder', 5, 0).hem)).toBe('lit');
    expect(OUT).toBeLessThan(PALE);
  });

  it('and keeps it if somebody gives it something of its own', () => {
    const before = ledger('fought', 9, 0).hem;
    const after = ledger('fought', 9, 1).hem;
    expect(before).toBeLessThan(OUT);
    expect(after).toBeGreaterThan(PALE);
  });

  it('an old man on a wall will do', () => {
    const { w, heard, done } = walk(['fought', 'bede'], 130, [fame(8)]);
    expect(done).toBe(true);
    expect(said(heard)).toContain('Bede’s got *WINGS!*');
    expect(w.upland!.hem.stories).toEqual([{ what: 'wings', who: 'bede', how: 'seen' }]);
    // Whoever it was that said so could see him against the moon.
    const e = heard.find(({ e: q }) => q.type === 'hem' && q.act === 'wings')!;
    expect(e).toBeDefined();
    expect(w.upland!.talk.hem).toBeGreaterThan(PALE);
  });

  it('and ringing at him when there is nothing behind him is only a noise', () => {
    const w = theGap(3);
    const h = w.heroes[0]!;
    w.upland!.settled = 0;
    w.upland!.answer = 'alone';
    const at = { x: -52, z: 0 };
    Object.assign(h.pos, at);
    let rung = 0;
    const p = new Hiker(['alone', 'bede']);
    for (let i = 0; i < 60 * 90 && rung < 3; i++) {
      const hands = p.play(w, h, 1 / 60);
      // The same walk; but it rings just when it shouldn't.
      const there = inGap(h.pos).s > 34;
      // He has got to the end of his wall, and there is only dark behind that.
      const { bede } = w.upland!.hem;
      step(w, [{ ...hands, ring: there && bede.s > FOLD.s1 - 1.6 && i % 200 < 4 }]);
      rung += w.events.filter((e) => e.type === 'clank').length;
      w.events.length = 0;
    }
    expect(rung).toBeGreaterThan(1);
    expect(w.upland!.hem.stories).toHaveLength(0);
  });

  it('has none of the forty names in it', () => {
    for (const n of NAMES) expect(RECITED.some((r) => r.includes(n))).toBe(false);
  });
});
