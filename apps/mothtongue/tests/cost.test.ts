// What it all comes to: whatever has been said of somebody, and what there is to be done about it. Nobody in here is
// moved about by anything but the same few buttons as everybody else has got.

import { expect, test } from 'vitest';
import { Goer } from '../src/player/goer.ts';
import { openIt, pastFrom } from '../src/player/ahead.ts';
import { howOf, piecesOf, standing, tallOf, temperOf, whereOf, type Cost } from '../src/sim/cost.ts';
import { onward, soFar, tonight, unheardOf, type Nights } from '../src/sim/nights.ts';
import { lifeWith } from '../src/sim/later.ts';
import { pressed, whoKnowsHer } from '../src/sim/linen.ts';
import type { Wants } from '../src/sim/reckon.ts';
import { idOf } from '../src/sim/souls.ts';
import { idle, step } from '../src/sim/step.ts';
import { PARTS, THINGS, partOf } from '../src/sim/tale.ts';
import type { World } from '../src/sim/types.ts';
import { everyLineBack } from '../src/sim/words/back.ts';
import { everyLineByTheChair } from '../src/sim/words/chair.ts';
import { everyCityLine } from '../src/sim/words/city.ts';
import { SMALL, everyLineOnTheHill } from '../src/sim/words/linen.ts';
import { NAMES } from '../src/sim/words/names.ts';

interface Log {
  n: Nights;
  w: World;
  over: boolean;
  /** Everything anybody said, and whether that was before she was asked. */
  heard: { text: string; asked: boolean; scene: string }[];
  /** What was standing, every time that somebody went somewhere. */
  went: { to: string; standing: string[]; tall: number }[];
  /** Whoever said what it was, and which part that was. */
  owned: { part: string; who: number; before: string[]; after: string[] }[];
  /** How many times it was asked. */
  acts: string[];
}
const life = (said: string[], more: Partial<Nights> = {}): Nights => ({
  ...unheardOf(5), nights: 3, knows: 3, lives: said.map((s, i) => lifeWith(s, i)), home: 7,
  over: { giant: 'kinder', hem: 'lit', stories: [], tales: [], hers: true }, ...more,
});

function through(n: Nights, wants: Wants = {}, heroes = 1, puts: readonly number[] = [7, 12]): Log {
  let w = tonight(n, heroes);
  const out: Log = { n, w, over: false, heard: [], went: [], owned: [], acts: [] };
  const minds = w.heroes.map(() => new Goer(wants));
  let asked = false;
  for (let i = 0; i < 60 * 1200 && !out.over; i++) {
    const before = standing((w.cost as NonNullable<World['cost']>).kept).map((s) => s.thing);
    step(w, w.heroes.map((h, k) => (minds[k] as Goer).play(w, h, 1 / 60)));
    const c = w.cost as NonNullable<World['cost']>;
    const events = [...w.events];
    w.events.length = 0;
    for (const e of events) {
      if (e.type === 'say') out.heard.push({ text: e.text, asked, scene: c.scene });
      if (e.type !== 'cost') continue;
      out.acts.push(`${e.act}${e.part ? `:${e.part}` : ''}`);
      if (e.act === 'aloud') out.owned.push({ part: e.part as string, who: e.who as number, before, after: standing(c.kept).map((s) => s.thing) });
      if (e.act !== 'go') continue;
      if (e.part === 'clay') {
        asked = true;
        pressed(w, puts[(c.hands as NonNullable<typeof c.hands>).asking] as number);
        continue;
      }
      n = soFar(w, n);
      out.went.push({ to: e.part as string, standing: standing(n.cost as Cost).map((s) => s.thing), tall: tallOf(n.cost as Cost) });
      if (e.part === 'over') out.over = true;
      else w = onward(n, heroes, (PARTS as readonly string[]).includes(e.part as string) ? (e.part as string) : null);
      break;
    }
  }
  return Object.assign(out, { n, w });
}

/** Four things, from two different nights; and five. */
const ONE = 'bull:3:sweet,river,fire:3,giant:2';
const OTHER = 'honest:2:sour,grip:4,tail:3:sour,dance:2,wolf:4:sour';

test('two very different lives: two very different things standing in the square, and two different ways home', () => {
  const [a, b] = [through(life([ONE])), through(life([OTHER], { knows: 0 }), { stays: false, keeps: 'all' })];
  expect([a.over, b.over]).toEqual([true, true]);
  // What it is made of, how it carries on, and what it is made of it by.
  const of = (n: Nights): string[] => (n.cost as Cost).pieces.map((p) => `${p.said.thing} ${p.said.size} ${p.said.mood}`);
  expect(of(a.n).filter((q) => of(b.n).includes(q))).toEqual([]);
  expect([temperOf(a.n.cost as Cost), temperOf(b.n.cost as Cost)]).toEqual(['kind', 'cruel']);
  // Where they had to go, who they had to see, and what they had to do about it there.
  const saw = (l: Log): string[] => (l.n.cost as Cost).pieces.map((p) => `${whereOf(p.said.truth)} ${p.said.truth.witness} ${howOf(p.said.truth)}`);
  expect(new Set(saw(a)).size).toBeGreaterThan(2);
  expect(new Set(saw(b)).size).toBeGreaterThan(2);
  expect(saw(a)).not.toEqual(saw(b));
  expect(a.heard.filter((q) => q.scene === 'back' && b.heard.some((r) => r.text === q.text)).length).toBeLessThan(a.heard.filter((q) => q.scene === 'back').length * 0.4);
  // And there is a different village at the end of it.
  const up = (l: Log): string[] => (l.w.cost?.hands?.houses ?? []).map((h) => `${h.id} ${h.how}`);
  expect(up(a).every((h) => !h.endsWith('told'))).toBe(true);
  expect(up(b).every((h) => h.endsWith('told'))).toBe(true);
  expect([a.w.cost?.hands?.marl, b.w.cost?.hands?.marl]).toEqual(['known', 'told']);
}, 60_000);

test('each part of it comes off when whoever saw it says what it was, and never before that, and nothing else does', () => {
  for (const said of [ONE, OTHER, 'king:2,gold:3,wings:3,strides:2,crows:3']) {
    const l = through(life([said]));
    const pieces = (l.n.cost as Cost).pieces;
    expect(l.over, said).toBe(true);
    expect(l.owned.map((o) => o.part).sort()).toEqual(pieces.map((p) => p.said.part).sort());
    for (const o of l.owned) {
      const p = pieces.find((q) => q.said.part === o.part) as (typeof pieces)[number];
      // One thing each: that one, and by whoever it was that saw it.
      expect(o.before.filter((t) => !o.after.includes(t))).toEqual([p.said.thing]);
      expect(p.by).toBe(o.who);
      const s = l.w.country?.souls.concat(l.w.first?.souls ?? []).find((q) => q.id === o.who);
      if (o.who >= 100) expect(o.who).toBe(p.said.truth.witness === 'the ferrywoman' ? idOf('wherry') : o.who);
      void s;
    }
    // It is only ever as tall as what is still being said.
    const talls = l.went.filter((g) => g.to === 'road').map((g) => g.tall);
    expect([...talls].sort((x, y) => y - x)).toEqual(talls);
    expect(talls.at(-1)).toBe(1);
  }
}, 60_000);

test('nothing that she does to it makes any difference to it', () => {
  const w = openIt(new URLSearchParams(`at=city&said=${ONE}&part=free`)) as World;
  for (let i = 0; i < 60 * 40; i++) {
    const h = w.heroes[0]!;
    const by = i % 90 < 8;
    step(w, [{ ...idle(h.view), my: 1, view: Math.PI + 0.3, strike: by, ring: i % 200 < 5, dodge: i % 130 < 5, jump: i % 170 < 8 }]);
  }
  expect(standing((w.cost as NonNullable<World['cost']>).kept).length).toBe(4);
  expect(w.cost?.it?.tall).toBeGreaterThan(7);
});

test('three things is plenty; and so are two, and one, and none', () => {
  for (const said of ['bull:3:sweet,river,giant:2', 'fire:2,dead:1', 'rain:4:sour', '']) {
    const l = through(life(said ? [said] : []));
    expect(l.over, said).toBe(true);
    expect(l.owned.length).toBe(said.split(',').filter(Boolean).length);
    // Whatever there was, it is only her size when it asks.
    expect(l.heard.some((h) => h.text === '…Can I *stay*?')).toBe(true);
    expect(l.acts.filter((a) => a.startsWith('asks')).length).toBe(1);
    expect(l.w.cost?.hands?.houses.some((h) => h.how !== null)).toBe(true);
    expect(l.acts.at(-2)).toBe('rings');
  }
}, 60_000);

test('any of the thirty of them, whoever it was that saw it', () => {
  // In fives, one for each part of her, until there aren't any left.
  for (let k = 0; k < 6; k++) {
    const said = PARTS.map((p) => THINGS.filter((t) => partOf(t) === p)[k]).join(',');
    let n = life([said]);
    let w = tonight(n);
    n = soFar(w, n);
    for (const p of (n.cost as Cost).pieces) {
      w = onward(n, 1, p.said.part);
      const mind = new Goer();
      let off = false;
      for (let i = 0; i < 60 * 90 && !off; i++) {
        step(w, [mind.play(w, w.heroes[0]!, 1 / 60)]);
        off = w.events.some((e) => e.type === 'cost' && e.act === 'aloud' && e.part === p.said.part);
        w.events.length = 0;
      }
      expect(off, `${p.said.thing}, ${p.said.truth.prop}, ${p.said.truth.witness}`).toBe(true);
    }
  }
}, 60_000);

test('if nobody has kept hold of who told it to whom, she can still be shown what it was', () => {
  // What it was, and where, and who saw it, goes about with every one of them.
  for (const said of ['unseen:3,king:3,strides', 'hooves:3,crows:2']) {
    const n = life([said]);
    const kept = piecesOf(n.lives);
    n.cost = { ...(tonight(n).cost as NonNullable<World['cost']>).kept, leg: 'road' };
    n.lives = [];
    for (const p of kept) {
      const w = onward(n, 1, p.said.part);
      const mind = new Goer();
      let done = false;
      for (let i = 0; i < 60 * 60 && !done; i++) {
        step(w, w.heroes.map((h) => mind.play(w, h, 1 / 60)));
        done = w.events.some((e) => e.type === 'cost' && e.act === 'aloud' && e.part === p.said.part);
        w.events.length = 0;
      }
      expect([p.said.thing, done]).toEqual([p.said.thing, true]);
    }
  }
});

test('two of them, asked one at a time, who don’t put the same thing', () => {
  const l = through(life([ONE, OTHER], { two: true }), { stays: true, keeps: ['head'] }, 2, [3, 31]);
  expect(l.over).toBe(true);
  expect(l.n.cost?.asked).toEqual([3, 31]);
  expect(l.w.cost?.hands?.names).toEqual([NAMES[3], NAMES[31]]);
  const best = l.w.cost?.hands?.best as string[];
  expect(new Set(best).size).toBe(2);
  // Both of them get said, and nobody says which.
  const said = l.heard.filter((h) => h.asked).map((h) => h.text);
  for (const n of [NAMES[3], NAMES[31]]) expect(said.some((t) => t.includes(n as string))).toBe(true);
}, 60_000);

test('nobody says what it was called, until she has put something, and then that is what they say', () => {
  for (const [home, put] of [[7, 9], [22, 22], [0, 1]] as const) {
    const l = through(life([ONE], { home }), { keeps: ['head', 'back'] }, 1, [put]);
    expect(l.over).toBe(true);
    for (const h of l.heard) for (const name of NAMES) {
      const by = h.text.includes(name);
      if (by) expect([h.asked, name]).toEqual([true, NAMES[put]]);
    }
    expect(l.heard.filter((h) => h.text.includes(NAMES[put] as string)).length).toBeGreaterThan(2);
  }
  // Nor is anywhere else called anything of the kind.
  for (const s of SMALL) expect(NAMES).not.toContain(s);
  for (const t of [...everyCityLine(), ...everyLineBack(), ...everyLineByTheChair(), ...everyLineOnTheHill()]) for (const name of NAMES) expect(t).not.toContain(name);
}, 60_000);

test('by the chair: four things, one at a time; and the one that comes back, until somebody gets the shutter', () => {
  const w = openIt(new URLSearchParams('at=chair&said=bull,river&stays=1')) as World;
  const c = w.cost as NonNullable<World['cost']>;
  const mind = new Goer();
  const on: number[] = [];
  let over = false;
  for (let i = 0; i < 60 * 400 && !over; i++) {
    step(w, [mind.play(w, w.heroes[0]!, 1 / 60)]);
    const n = c.company?.said.length ?? 0;
    if (on.at(-1) !== n) on.push(n);
    over = w.events.some((e) => e.type === 'cost' && e.act === 'go');
    w.events.length = 0;
  }
  expect(over).toBe(true);
  expect(on).toEqual([4, 3, 2, 3, 2, 1, 0]);
  expect(c.kept.leg).toBe('linen');
});

test('nobody in any of it says anything that anybody else has already said', () => {
  const all = [...everyCityLine(), ...everyLineBack(), ...everyLineByTheChair(), ...everyLineOnTheHill()];
  const twice = all.filter((t, i) => all.indexOf(t) !== i);
  expect([...new Set(twice)]).toEqual([]);
});

test('whoever knows her best is whoever has been herself with her', () => {
  const l = { ...lifeWith('bull,river'), firsthand: [idOf('lovage'), idOf('yarrow')] };
  expect(whoKnowsHer(l, 9)[0]).toBe('pell');
  expect(whoKnowsHer(l, 0).slice(0, 2)).toEqual(['yarrow', 'lovage']);
  expect(whoKnowsHer(undefined, 0)[0]).toBe('pell');
});

test('the same life always comes to the same thing', () => {
  const of = (): string => JSON.stringify(piecesOf([lifeWith(ONE), lifeWith(OTHER, 1)]));
  expect(of()).toBe(of());
});

test('a bit of whoever there was before her comes off like any other', () => {
  const her = lifeWith('bull:3,church:2:sour');
  const lent = { deed: 'henhouse', prop: 'her', place: 'the hill behind the Walking Church', x: 0, z: 0, at: 0, witness: 'Master Tunnock’s uncle' };
  for (const d of [...her.tales.flatMap((t) => [...t.first, ...t.details]), ...her.known.flatMap((k) => k.said)]) if (d.thing === 'church') d.truth = { ...lent };
  const l = through({ ...life([]), lives: [her], past: pastFrom('church:3,wolf') });
  expect(l.over).toBe(true);
  expect(l.owned.map((o) => o.part).sort()).toEqual(['back', 'head']);
  expect(l.heard.map((q) => q.text)).toContain('That was the *other* one. That was never *her* at all.');
  expect(l.heard.map((q) => q.text)).toContain('It’s a good story, that. It’s just not *hers*.');
}, 60_000);
