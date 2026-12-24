// The first half hour, up to the gate: played through by somebody with a stick and some buttons.

import { describe, expect, it } from 'vitest';
import type { Errands } from '../src/player/villager.ts';
import { Wayfarer } from '../src/player/wayfarer.ts';
import { duskRoad, type Country } from '../src/sim/country.ts';
import { glimpse } from '../src/sim/glimpse.ts';
import { taleOfTheFerry } from '../src/sim/legend.ts';
import { step } from '../src/sim/step.ts';
import { looks, type Telling } from '../src/sim/tale.ts';
import type { World } from '../src/sim/types.ts';
import { CLAY, afterIt, beforeIt } from '../src/sim/words/home.ts';
import { FAMILIES, NAMES } from '../src/sim/words/names.ts';
import { atHome, evening, first, type Heard } from './help/home.ts';

const words = (h: Heard[]): string[] => h.flatMap((q) => (q.e.type === 'say' ? [q.e.text] : []));
const mentions = (lines: readonly string[], name: string): number => lines.reduce((n, l) => n + l.split(name).length - 1, 0);
const before = new Set(['yard', 'evening', 'gather', 'toast']);

describe('the last evening', () => {
  const runs = (['straight', 'helpful', 'slow'] as Errands[]).map((manner, i) => {
    const name = NAMES[i * 13 + 2] as string;
    const w = atHome(name);
    return { manner, name, w, ...evening(w, manner) };
  });

  for (const r of runs) {
    it(`gets somebody who is ${r.manner} from the yard to the far bank`, () => {
      expect(first(r.w).part, r.mind.doing).toBe('away');
      expect(r.t).toBeLessThan(400);
    });

    it(`says where it is a dozen times to somebody who is ${r.manner}, and then not once`, () => {
      const clay = [CLAY.taken, CLAY.done].map((l) => l.replaceAll('{home}', r.name));
      const then = words(r.heard.filter((h) => before.has(h.part)));
      const after = words(r.heard.filter((h) => !before.has(h.part)));
      expect(mentions([...clay, ...then], r.name)).toBeGreaterThanOrEqual(12);
      expect(after.length).toBeGreaterThan(20);
      for (const n of NAMES) expect(mentions(after, n), n).toBe(0);
    });
  }

  it('never has two people talking at once', () => {
    for (const r of runs) {
      let floor = 0;
      for (const h of r.heard) {
        if (h.e.type !== 'say') continue;
        // Somebody may be cut off, but only by something that couldn't wait.
        if (h.t < floor - 0.3) expect(['It’s got *horns!*', 'Down the hill. Don’t stop for anybody.', 'Evening. You’ve cut it fine. We’re just off.'].includes(h.e.text) || h.part !== 'evening', `${h.t.toFixed(1)} ${h.e.text}`).toBe(true);
        floor = h.t + 0.9 + 0.03 * h.e.text.length;
      }
    }
  });

  it('stops everybody, one after another, and Marl last', () => {
    for (const r of runs) {
      const stops = r.heard.filter((h) => h.e.type === 'pause');
      expect(stops).toHaveLength(8);
      expect(stops.at(-1)?.e).toMatchObject({ who: 120 });
      stops.slice(1).forEach((s, i) => expect(s.t - (stops[i] as Heard).t).toBeGreaterThan(0.9));
      // And nobody says another word who has.
      for (const s of stops) for (const h of r.heard) if (h.e.type === 'say' && h.t > s.t) expect(h.e.who).not.toBe((s.e as { who: number }).who);
    }
  });

  it('has one witness, who sees it through the same eyes as everybody else ever will', () => {
    for (const r of runs) {
      const seen = r.heard.filter((h) => h.e.type === 'sight');
      expect(seen).toHaveLength(1);
      const deed = r.w.record[0] as World['record'][number];
      expect(deed).toMatchObject({ cry: 'horns', prop: 'goat', witnessName: 'the ferrywoman', believed: 1 });
      const prop = { ...(r.w.props[0] as World['props'][number]), on: true, x: deed.heroPos.x, z: deed.heroPos.z };
      expect(glimpse(deed.eye, deed.heroPos, { props: [prop as World['props'][number]], solids: r.w.solids })[0]).toMatchObject({ cry: 'horns', part: 'head' });
      // From close to, it is a goat.
      const near = { x: deed.heroPos.x + 6, y: deed.eye.y, z: deed.heroPos.z + 3.4 };
      expect(glimpse(near, deed.heroPos, { props: [prop as World['props'][number]], solids: r.w.solids })).toHaveLength(0);
      expect(first(r.w).tale).toEqual(taleOfTheFerry());
      expect((r.w.heroes[0] as { cry: unknown }).cry).toBeNull();
    }
  });
});

describe('the words', () => {
  it('has the name in what is said before, and nowhere in what is said after', () => {
    expect(beforeIt().filter((l) => l.includes('{home}')).length).toBeGreaterThan(20);
    for (const l of afterIt()) {
      expect(l).not.toContain('{home}');
      for (const n of NAMES) expect(l).not.toContain(n);
    }
  });
  it('has forty names, in families, with nobody next to their own brother', () => {
    expect(new Set(NAMES).size).toBe(40);
    const family = (n: string): number => FAMILIES.findIndex((f) => (f as readonly string[]).includes(n));
    NAMES.forEach((n, i) => {
      if (i % 10 < 9) expect(family(n)).not.toBe(family(NAMES[i + 1] as string));
      if (i < 30) expect(family(n)).not.toBe(family(NAMES[i + 10] as string));
    });
  });
});

describe('the road that evening', () => {
  it('turns a goat into what it says in the book, on the way past three fires', () => {
    for (const manner of ['listen', 'run'] as const) {
      const w = duskRoad(3);
      const mind = new Wayfarer(manner);
      const said: string[] = [];
      let t = 0;
      while (t < 200 && (w.country as Country).town.becoming === null && w.phase !== 'town') {
        step(w, [mind.play(w)]);
        for (const e of w.events) if (e.type === 'say') said.push(e.text);
        w.events.length = 0;
        t += 1 / 60;
      }
      const tale = (w.country as Country).tale as NonNullable<Country['tale']>;
      expect(tale.tellings.map((n: Telling) => [n.teller, n.habit])).toEqual([['marrow', 'grow'], ['tib', 'swap'], ['comfit', 'sweeten']]);
      expect(tale.details.map((d) => [d.thing, d.size, d.mood])).toEqual([['bull', 3, 'plain'], ['river', 1, 'sweet']]);
      expect(looks(tale.details, tale.gaps)).toBe('head:bull3 feet:river1+');
      for (const line of said) for (const n of NAMES) expect(line).not.toContain(n);
    }
  });
});
