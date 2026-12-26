// What is left of somebody once she has finished being anybody, and what it is like to be born after her.

import { MeshBasicMaterial } from 'three';
import { describe, expect, test } from 'vitest';
import { pastFrom } from '../src/player/ahead.ts';
import { understood, type Kept } from '../src/game/keep.ts';
import { believers } from '../src/sim/belief.ts';
import { bonfire } from '../src/sim/bonfire.ts';
import { CRIES } from '../src/sim/cries.ts';
import { tieKnots } from '../src/sim/knots.ts';
import { taleOfTheFerry } from '../src/sim/legend.ts';
import { everyLine as everySpoken } from '../src/sim/lines.ts';
import { afterwards, since, tonight, unheardOf } from '../src/sim/nights.ts';
import { REMEMBERED, after, before, finished, goatOf, hers, longBefore, pastOf, statureOf, theirs, wears, worn, type Past } from '../src/sim/past.ts';
import { Boards } from '../src/render/nameboards.ts';
import { evening as thatEvening, downRoad } from '../src/sim/country.ts';
import { NAMEBOARD } from '../src/sim/valley.ts';
import { stood } from '../src/sim/hill.ts';
import { STOPS, storyBy, storyOf, tellerBy, tellerOf } from '../src/sim/souls.ts';
import { partOf, tell } from '../src/sim/tale.ts';
import type { SimEvent, World } from '../src/sim/types.ts';
import { BAREHEADED, HOODED, ITS_HER, KNOWN_ALL_ALONG, LENT, SINCE, everyAgainLine, outOfTheOldOne, retold } from '../src/sim/words/again.ts';
import { everyLineBack } from '../src/sim/words/back.ts';
import { everyCampLine } from '../src/sim/words/camp.ts';
import { everyLineByTheChair } from '../src/sim/words/chair.ts';
import { everyCityLine } from '../src/sim/words/city.ts';
import { everyFairLine } from '../src/sim/words/fair.ts';
import { everyGapLine } from '../src/sim/words/gap.ts';
import { everyHemLine } from '../src/sim/words/hem.ts';
import { changeLine, everyRoadLine } from '../src/sim/words/road.ts';
import { everyVisitLine } from '../src/sim/words/visit.ts';
import { CLAY, HUM, RHYMES } from '../src/sim/words/home.ts';
import { OATHS, homeSince, oath } from '../src/sim/words/since.ts';
import { NAMES } from '../src/sim/words/names.ts';
import { THINGS } from '../src/sim/tale.ts';
import { SONG, everyTownLine } from '../src/sim/words/town.ts';
import { atHome, evening, first } from './help/home.ts';
import { calm, run } from './help/play.ts';
import { wholeLife } from './help/whole.ts';

interface Heard { text: string; was?: string; where: string; w: World; lost: boolean }
const listen = (): { all: Heard[]; hears: (e: SimEvent, where: string, w: World) => void } => {
  const all: Heard[] = [];
  let lost = false;
  return {
    all,
    hears(e, where, w) {
      lost ||= w.first?.part === 'lost';
      if (e.type === 'say') all.push({ text: e.text, ...(e.was ? { was: e.was } : {}), where, w, lost });
    },
  };
};
const one = listen();
const life = wholeLife({ seed: 41, home: 9, wants: { stays: true, keeps: ['bull'] }, hears: one.hears });

describe('what she leaves behind', () => {
  test('a life that has been told to the end leaves the same one behind it every time', () => {
    expect(finished(life.so)).toBe(true);
    expect(after(life.so)).toEqual(after(structuredClone(life.so)));
    const p = pastOf(life.so);
    // Everything that was ever said of her is somewhere: either it is still hers, or it is somebody else's.
    expect(hers(p).length + theirs(p).length).toBe(life.so.cost!.pieces.length);
    for (const l of p.left) expect(l.truth.witness.length).toBeGreaterThan(0);
  });

  test('nothing comes after a life that is still going on, and nobody is remembered twice', () => {
    const half: typeof life.so = { ...life.so, cost: { ...life.so.cost!, leg: 'road' } };
    expect(after(half)).toEqual([]);
    const second = { ...unheardOf(9), past: after(life.so) };
    // It isn't until the second of them is finished that there are two of them.
    expect(after(second)).toHaveLength(1);
    expect(after({ ...second, cost: life.so.cost! })).toHaveLength(2);
    let all = after(life.so);
    for (let i = 0; i < 7; i++) all = after({ ...life.so, seed: i, past: all });
    expect(all).toHaveLength(REMEMBERED);
    expect(all.at(-1)!.seed).toBe(6);
  });

  test('they take it in turns to be somebody', () => {
    const one = after(life.so);
    expect([wears([]), wears(one), wears(after({ ...life.so, past: one }))]).toEqual([0, 1, 0]);
    expect(one[0]!.as).toBe(0);
    expect(after({ ...life.so, past: one })[1]!.as).toBe(1);
  });

  test('it is still there after it has been written down, and if it makes no sense then there was nobody', () => {
    const kept: Kept = { ...unheardOf(12), chapter: 'home', part: 'yard', home: 4, past: after(life.so) };
    const read = understood(JSON.parse(JSON.stringify(kept)));
    expect(read?.past).toEqual(kept.past);
    const [p] = kept.past!;
    for (const broken of [[{ ...p, as: 3 }], [{ ...p, left: [{ ...p!.left[0], thing: 'goose' }] }], 'her', [p, null]]) {
      const back = understood({ ...JSON.parse(JSON.stringify(kept)), past: broken });
      expect(back).not.toBeNull();
      expect(back!.past).toBeUndefined();
    }
  });

  test('how much of her there is to look at is how much of it she kept', () => {
    const [none, one, all] = pastFrom('bull:3>Hem,river>Button;bull:3:sweet!,river>Button;bull,river,fire:2,arms');
    expect([none, one, all].map((p) => statureOf(p!))).toEqual(['small', 'plain', 'great']);
    expect(worn(none!)).toEqual([]);
    expect([none, one, all].map((p) => goatOf(p!))).toEqual(['theirs', 'owned', 'sworn']);
    expect(goatOf(pastFrom('none')[0]!)).toBe('lost');
    expect([none!.name, one!.name]).toEqual([null, 'the Good Bull']);
  });

  test('she goes on having been, all the way through the next one', () => {
    const past = after(life.so);
    const w = tonight({ ...unheardOf(5), past });
    expect(before(w)).toEqual(past[0]);
    expect(afterwards(w, { ...unheardOf(5), past }, 6).past).toEqual(past);
    expect(since(bonfire(3), unheardOf(3)).past).toEqual([]);
  });
});

describe('the village, for having had her in it', () => {
  const again = (past: string, home = 'Harrowmere'): ReturnType<typeof evening> => evening(atHome(home, pastFrom(past)), 'helpful');

  test('the first time there is nothing about anybody', () => {
    const w = atHome();
    expect(w.past).toEqual([]);
    expect(w.solids.some((s) => s.id === 'stood')).toBe(false);
    expect(first(w).w.LANGUAGE).toBeNull();
    expect(first(w).w.SWITHIN).toEqual([]);
  });

  test('its name is heard a dozen times before it goes, and never after, whoever she was', () => {
    for (const [i, past] of ['bull:3:sweet!,river>Button', 'none', 'goat:2,river,fire:3,arms', 'dead:3,unseen:2,giant:4'].entries()) {
      const home = NAMES[(i * 11) % NAMES.length] as string;
      const { heard } = again(past, home);
      const said = heard.flatMap((q) => (q.e.type === 'say' ? [{ part: q.part, text: q.e.text }] : []));
      const lost = said.findIndex((q) => q.part === 'lost');
      expect(lost).toBeGreaterThan(0);
      const times = (list: readonly string[]): number => list.reduce((n, l) => n + l.split(home).length - 1, 0);
      expect(times([CLAY.taken, CLAY.done].map((l) => l.replaceAll('{home}', home)).concat(said.slice(0, lost).map((q) => q.text))), past).toBeGreaterThanOrEqual(12);
      // Nor any of the other thirty-nine, which would be worse.
      for (const n of NAMES) for (const q of said.slice(lost)) expect(q.text).not.toContain(n);
    }
  });

  test('they skip to her, and swear by her, and look up at her when it all stops', () => {
    const { heard } = again('bull:3:sweet!,river');
    const said = heard.flatMap((q) => (q.e.type === 'say' ? [q.e.text] : []));
    expect(said).toContain(SONG.bull[0]);
    // Once for a thumb, and once for a ferry.
    expect(said.filter((t) => t.includes(OATHS.bull[0]) || t.includes(OATHS.bull[1]))).toHaveLength(2);
    expect(said).toContain('Swithin! She can *hear* you!');
    expect(said).toContain('And where was *she* born?');
    expect(said).toContain('…*She’ll* know what to do.');
    expect(said).toContain('It’s got *horns!* It’s *her!*');
    expect(said.some((t) => t.includes('it was a *goat*'))).toBe(true);
  });

  test('every one of the thirty has a verse, an oath, and somebody up on a coop being it', () => {
    for (const t of THINGS) {
      const w = { past: pastFrom(t) };
      const h = homeSince(w);
      expect(h.RHYMES[1]).toEqual(SONG[t]);
      expect(oath(w)).not.toContain('sake');
      expect(new Set(h.HENS.help).size).toBe(2);
    }
  });

  test('they swear by whoever was longest ago, and sing about whoever was last', () => {
    const w = { past: pastFrom('goat;wings:3') };
    expect(longBefore(w)!.left[0]!.thing).toBe('goat');
    expect(oath(w)).toBe('*Horns!*');
    expect(homeSince(w).RHYMES[1]).toEqual(SONG.wings);
  });

  test('she is in nobody’s way', () => {
    for (const plinth of [true, false]) {
      const s = stood(plinth);
      for (const past of plinth ? ['bull,river,fire'] : ['none']) {
        const w = atHome('Harrowmere', pastFrom(past));
        expect(w.solids.filter((q) => q.id === 'stood')).toEqual([s]);
      }
    }
  });

  test('nothing in it is one of the lines that she hums, or that everybody skips to', () => {
    const w = homeSince({ past: pastFrom('none') });
    for (const pair of w.RHYMES.slice(1)) for (const l of pair) expect([...HUM, ...RHYMES.flat()]).not.toContain(l);
  });
});

describe('everybody else, for having had her through', () => {
  test('there is nothing in it that is said instead of something nobody ever says', () => {
    const usual = new Set([...everySpoken(), ...everyRoadLine(), ...everyCampLine(), ...everyTownLine(), ...everyVisitLine(), ...everyGapLine(), ...everyHemLine(), ...everyFairLine(), ...everyCityLine(), ...everyLineBack(), ...everyLineByTheChair()]);
    for (const l of [...Object.keys(SINCE), ...Object.keys(BAREHEADED), ...Object.keys(HOODED)]) expect(usual, l).toContain(l);
    // And nothing that is said instead of it is said by anybody anyway.
    for (const l of everyAgainLine()) expect(usual, l).not.toContain(l);
  });

  test('the first time, nobody has heard of anybody', () => {
    const late = new Set(everyAgainLine());
    expect(one.all.length).toBeGreaterThan(300);
    expect(one.all.filter((q) => q.was || late.has(q.text) || q.text.endsWith(ITS_HER))).toEqual([]);
    for (const l of Object.keys(SINCE)) expect(retold({ past: [] }, l)).toBe(l);
  });

  test('the second time, everybody’s grandad was there; and the third, she has got her hood back on', () => {
    let past = after(life.so);
    for (const [seed, home, hood] of [[44, 21, false], [47, 33, true]] as const) {
      const heard = listen();
      const next = wholeLife({ seed, home, past, hears: heard.hears, skill: 'sharp' });
      expect(finished(next.so)).toBe(true);
      const told = heard.all.filter((q) => q.was);
      expect(told.length).toBeGreaterThanOrEqual(12);
      expect(new Set(told.map((q) => q.where)).size).toBeGreaterThanOrEqual(5);
      // The one without a hood gets asked where it is, and the one with one gets told that it used to be hair.
      const words = told.map((q) => q.text).join(' ');
      expect(words.includes('Where’s your *hood?*')).toBe(!hood);
      expect(words.includes('*She* never had a hood.')).toBe(hood);
      // Nobody says where she is from, nor anywhere else that it might have been, until somebody asks her.
      const since = heard.all.filter((q) => q.lost && !(q.w.cost?.scene === 'linen'));
      expect(since.length).toBeGreaterThan(200);
      for (const n of NAMES) expect(since.filter((q) => q.text.includes(n))).toEqual([]);
      past = after(next.so);
    }
    expect(past.map((p) => p.as)).toEqual([0, 1, 0]);
  });

  test('there is a board by the bridge once it has got a name, out of the way of anybody using it; and the inn has changed its own', () => {
    const inTheWay = (w: World): boolean => w.solids.some((s) => s.id === 'nameboard');
    const [never, once, thrice] = [null, 'bull:3:sweet!,river', 'king:3,wings:2;none;church:4'].map((g) => since(thatEvening(3), { ...unheardOf(3), ...(g ? { past: pastFrom(g) } : {}) }));
    expect([never, once, thrice].map((w) => inTheWay(w!))).toEqual([false, true, true]);
    // Being told twice doesn't put up two of them.
    expect(since(once!, { ...unheardOf(3), past: once!.past as Past[] }).solids.filter((s) => s.id === 'nameboard')).toHaveLength(1);
    // Nobody walking down the middle of the road, or fighting in the field, is anywhere near it.
    const from = (p: { x: number; z: number }): number => Math.hypot(p.x - NAMEBOARD.x, p.z - NAMEBOARD.z);
    expect(Math.min(...Array.from({ length: 220 }, (_, i) => from(downRoad(i / 2))))).toBeGreaterThan(2);
    const boards = new Boards(new MeshBasicMaterial());
    const up = (g: string | null): number[] => {
      boards.write(pastFrom(g));
      return [boards.inn, boards.sign, boards.bridge].map((o) => o.children.length);
    };
    expect([up(null), up('bull:3'), up('none'), up('bull:3;none'), up(null)]).toEqual([[1, 0, 0], [1, 1, 1], [1, 0, 1], [1, 0, 1], [1, 0, 0]]);
  });

  test('whoever borrows a bit, borrows hers; and it is always the same bit', () => {
    const lends = STOPS.find((s) => s.habit === 'join')!;
    const first = taleOfTheFerry();
    for (const grammar of ['church:4,bull:3', 'river:3,wolf:2', 'arms:3:sour>Hem,dead', 'twin:2,wings:3:sweet!']) {
      const since = { past: pastFrom(grammar) };
      const [a, b] = [tell(first, tellerBy(lends, since)), tell(first, tellerBy(lends, structuredClone(since)))];
      expect(a).toEqual(b);
      const theirs_ = hers(since.past[0]!).find((l) => !first.details.some((d) => d.part === partOf(l.thing)))!;
      const lent = a.details.find((d) => d.lent)!;
      expect(lent).toMatchObject({ thing: theirs_.thing, size: Math.min(2, theirs_.size), lent: lends.key, truth: { prop: 'her', witness: 'Master Tunnock’s uncle' } });
      expect(changeLine(a.tellings.at(-1)!)).toBe(LENT[lent.thing]);
    }
    // If there was nothing left of her, or nobody to have been left, he has still got an uncle.
    for (const past of [[], pastFrom('none'), pastFrom('church>Hem')]) {
      expect(tellerBy(lends, { past })).toEqual(tellerOf(lends));
      expect(storyBy('quill', { past })).toEqual(storyOf('quill'));
    }
  });

  test('there is something to be said about borrowing any of the thirty', () => {
    expect(new Set(THINGS.map((t) => LENT[t])).size).toBe(30);
    expect(new Set(THINGS.map(outOfTheOldOne)).size).toBe(30);
  });

  test('if it is something she was, they have been expecting it since they were six', () => {
    const cry = (past: string | null): { shout: string; deed: string | undefined; secs: number; lines: string[] } => {
      const w = calm(Object.assign(bonfire(5), { past: pastFrom(past) }));
      const h = w.heroes[0]!;
      tieKnots(w, h, 0.16);
      tieKnots(w, h, 0.16);
      h.pos = { ...h.knots.find((k) => k.prop === 'bonfire')!.pos };
      const all = run(w, 1, (t) => ({ ring: t < 0.05 }));
      for (let i = 0; i < 400 && believers(w, h).length < 9; i++) all.push(...run(w, 1 / 60));
      const says = all.flatMap((e) => (e.type === 'say' ? [e.text] : []));
      return { shout: says.find((t) => t.startsWith(CRIES.fire.shout)) ?? '', deed: w.record.at(-1)?.shout, secs: w.t - h.cry!.since, lines: says };
    };
    const [never, other, her] = [cry(null), cry('bull:3'), cry('fire:2')];
    expect([never.shout, other.shout, her.shout]).toEqual([CRIES.fire.shout, CRIES.fire.shout, CRIES.fire.shout + ITS_HER]);
    expect([never.deed, other.deed, her.deed]).toEqual([undefined, undefined, CRIES.fire.shout + ITS_HER]);
    expect(other.secs).toBe(never.secs);
    expect(her.secs).toBeLessThan(never.secs * 0.75);
    const known = new Set(KNOWN_ALL_ALONG.map((l) => (typeof l === 'string' ? l : l[1])));
    expect(her.lines.some((l) => known.has(l))).toBe(true);
    expect([...never.lines, ...other.lines].some((l) => known.has(l))).toBe(false);
  });
});
