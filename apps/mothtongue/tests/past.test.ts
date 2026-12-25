// What is left of somebody once she has finished being anybody, and what it is like to be born after her.

import { describe, expect, test } from 'vitest';
import { pastFrom } from '../src/player/ahead.ts';
import { understood, type Kept } from '../src/game/keep.ts';
import { bonfire } from '../src/sim/bonfire.ts';
import { afterwards, since, tonight, unheardOf } from '../src/sim/nights.ts';
import { REMEMBERED, after, before, finished, goatOf, hers, longBefore, pastOf, statureOf, theirs, wears, worn } from '../src/sim/past.ts';
import { stood } from '../src/sim/hill.ts';
import { CLAY, HUM, RHYMES } from '../src/sim/words/home.ts';
import { OATHS, homeSince, oath } from '../src/sim/words/since.ts';
import { NAMES } from '../src/sim/words/names.ts';
import { THINGS } from '../src/sim/tale.ts';
import { SONG } from '../src/sim/words/town.ts';
import { atHome, evening, first } from './help/home.ts';
import { wholeLife } from './help/whole.ts';

const life = wholeLife({ seed: 41, home: 9, wants: { stays: true, keeps: ['bull'] } });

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
