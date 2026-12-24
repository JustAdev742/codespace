// Somebody else to say it: a child on a wall, and whoever is holding the other controller.

import { describe, expect, test } from 'vitest';
import { Framed, Framer } from '../src/player/pair.ts';
import { SKILLS } from '../src/player/tester.ts';
import { FIRST_NIGHT } from '../src/sim/camp.ts';
import { eyesOf, wayTo } from '../src/sim/friend.ts';
import { glimpse } from '../src/sim/glimpse.ts';
import { KNOTS_SHOWN, eyeOf } from '../src/sim/knots.ts';
import { menHere } from '../src/sim/later.ts';
import { PELL, PELL_SEES, WRONG_FOR, calls, faith, late } from '../src/sim/pell.ts';
import { percept } from '../src/sim/percept.ts';
import { step } from '../src/sim/step.ts';
import { DT, type Hero, type Knot, type SimEvent, type World } from '../src/sim/types.ts';
import { flat, forward, rightOf } from '../src/sim/vec.ts';
import { WRONG } from '../src/sim/words/camp.ts';
import { still } from './help/play.ts';

const two = (seed: number): World => menHere(seed, { ...FIRST_NIGHT, night: 1, two: true }, 2);

describe('two of them', () => {
  test('a fight can be won by one of them framing the other, who never rings at all', () => {
    let [won, kept, asked, seconds] = [0, 0, 0, 0];
    for (const [seed, skill] of [[1, 'steady'], [2, 'steady'], [3, 'steady'], [21, 'clumsy'], [22, 'clumsy'], [30, 'clumsy'], [41, 'sharp'], [43, 'sharp']] as const) {
      const w = two(seed);
      const a = new Framed(seed, SKILLS[skill], (w.heroes[0] as Hero).view);
      const b = new Framer(seed + 99, SKILLS[skill], (w.heroes[1] as Hero).view);
      const all: SimEvent[] = [];
      for (let i = 0; i < 60 * 200 && w.phase !== 'after'; i++) {
        step(w, [a.play(percept(w, w.heroes[0] as Hero), DT), b.play(percept(w, w.heroes[1] as Hero), DT)]);
        for (const e of w.events) if (e.type === 'call' && e.hero === 1) a.hear(e.way);
        all.push(...w.events);
        // Neither of them can see their own.
        expect(w.heroes.every((h) => h.knots.length === 0)).toBe(true);
        w.events.length = 0;
      }
      expect(all.some((e) => e.type === 'clank' && e.hero === 0)).toBe(false);
      expect(all.filter((e) => e.type === 'cry').every((e) => e.type === 'cry' && e.hero === 0)).toBe(true);
      // It is somebody who is still here in the morning that the ending will want to ask.
      expect(w.record.every((d) => d.witness >= 0)).toBe(true);
      won += w.ending === 'told' ? 1 : 0;
      seconds += w.t;
      for (const p of b.promised)
        if (p.free) {
          asked++;
          kept += p.got === p.cry ? 1 : 0;
        }
    }
    expect(won).toBeGreaterThanOrEqual(7);
    expect(asked).toBeGreaterThan(12);
    expect(kept / asked).toBeGreaterThanOrEqual(0.95);
    expect(seconds / 8).toBeLessThan(110);
  }, 60_000);

  test('every knot she can see for the other one is one that would work', () => {
    for (const seed of [4, 9, 16]) {
      const w = two(seed);
      let most = 0;
      for (let i = 0; i < 60 * 8; i++) {
        step(w, w.heroes.map((h) => still(h.view)));
        w.events.length = 0;
        for (const me of w.heroes) {
          expect(me.frames.length).toBeLessThanOrEqual(KNOTS_SHOWN);
          most = Math.max(most, me.frames.length);
          if (i % 30 === 0) for (const k of me.frames) expect(glimpse(eyeOf(eyesOf(me)), k.pos, w).map((s) => s.prop)).toContain(k.prop);
        }
      }
      expect(most).toBeGreaterThanOrEqual(3);
    }
  });

  test('left is their left', () => {
    for (const view of [0, 1.1, -2.4]) {
      const you = { pos: { x: 3, y: 0, z: -2 }, view };
      const [f, r] = [forward(view), rightOf(view)];
      const at = (on: number, right: number): { x: number; y: number; z: number } => ({ x: 3 + f.x * on + r.x * right, y: 0, z: -2 + f.z * on + r.z * right });
      expect(wayTo(you, at(5, 0))).toBe('on');
      expect(wayTo(you, at(0.5, 5))).toBe('right');
      expect(wayTo(you, at(0.5, -5))).toBe('left');
      expect(wayTo(you, at(-5, 0.3))).toBe('back');
      expect(wayTo(you, at(0.3, 0.3))).toBe('there');
    }
  });

  test('whoever is down for good only needs somebody to come and stand there', () => {
    const w = two(5);
    const [a, b] = w.heroes as [Hero, Hero];
    a.falls = 3;
    a.state = 'down';
    a.st = 0;
    a.stitches = 0;
    b.pos = { ...a.pos, x: a.pos.x + 6 };
    const wait = (s: number): void => {
      for (let i = 0; i < s * 60; i++) {
        b.safe = 1;
        step(w, w.heroes.map((h) => still(h.view)));
        w.events.length = 0;
      }
    };
    wait(4);
    expect(a.state).toBe('down');
    expect(w.phase).not.toBe('after');
    b.pos = { ...a.pos, x: a.pos.x + 1.2 };
    wait(1.5);
    expect(a.state).not.toBe('down');
  });
});

describe('Pell', () => {
  /** Stands in whichever knot is hers, and lets her get on with it. */
  function framed(seed: number, practice: number, knows: number): { cry: string; prop: string; shout: string; after: number; promised: string; long: number }[] {
    const w = menHere(seed, { ...FIRST_NIGHT, night: 1, practice, knows });
    const h = w.heroes[0] as Hero;
    const out: ReturnType<typeof framed> = [];
    let oh: { t: number; k: Knot } | null = null;
    for (let i = 0; i < 60 * 50 && out.length < 3; i++) {
      h.safe = 1;
      const k = h.knots.find((q) => q.witness === PELL);
      if (k && !oh && flat(k.pos, h.pos) > 0.1 && k.age > 0.2 && h.grounded && h.state === 'move') h.pos = { ...k.pos };
      step(w, [still(h.view)]);
      for (const e of w.events) {
        if (e.type === 'pell' && e.act === 'oh' && k) oh = { t: w.t, k };
        if (e.type === 'cry' && e.shouter === PELL) out.push({ cry: e.cry, prop: e.prop, shout: '', after: w.t - (oh?.t ?? 0), promised: oh?.k.cry ?? '', long: h.cry?.lasts ?? 0 });
        if (e.type === 'say' && e.who === PELL && out.length > 0 && !(out.at(-1) as { shout: string }).shout) (out.at(-1) as { shout: string }).shout = e.text;
        if (e.type === 'pell' && e.act === 'late') oh = null;
      }
      if (w.events.some((e) => e.type === 'cry')) oh = null;
      w.events.length = 0;
    }
    return out;
  }

  test('is a second late to begin with, and wrong; and then she isn’t', () => {
    const real = { bonfire: 'fire', brazier: 'fire', thorn: 'horns', lantern: 'giant', scythes: 'arms' } as Record<string, keyof typeof WRONG>;
    for (const seed of [3, 8]) {
      const all = framed(seed, 0, 0);
      expect(all).toHaveLength(3);
      all.forEach((s, n) => {
        const was = real[s.prop] as keyof typeof WRONG;
        // Whatever she calls it, it is what was on the picture.
        expect(s.cry).toBe(s.promised);
        expect(s.cry).toBe(n < WRONG_FOR ? WRONG[was].cry : was);
        if (n < WRONG_FOR) expect(s.shout).toBe(WRONG[was].shout);
        expect(Math.abs(s.after - late(n))).toBeLessThan(0.1);
      });
    }
    expect(late(0)).toBeCloseTo(1, 1);
    expect(late(12)).toBeLessThan(0.5);
    for (let n = 0; n < 12; n++) expect(late(n + 1)).toBeLessThan(late(n));
  });

  test('is believed for less time, the better she knows her', () => {
    const [stranger, friend] = [framed(6, 5, 0), framed(6, 5, 4)];
    expect(friend[0]?.long).toBeLessThan((stranger[0]?.long ?? 0) * 0.75);
    expect(faith(20)).toBeGreaterThan(4);
  });

  test('has one of the knots, whenever she has the breath for it, and it is one that works', () => {
    let [ready, hers] = [0, 0];
    for (const seed of [1, 2, 3, 5, 7]) {
      const w = menHere(seed, { ...FIRST_NIGHT, night: 2, practice: 4 });
      const h = w.heroes[0] as Hero;
      for (let i = 0; i < 60 * 9; i++) {
        h.safe = 1;
        step(w, [still(h.view)]);
        w.events.length = 0;
        const p = w.pell as NonNullable<World['pell']>;
        if (w.phase !== 'fight' || p.wait > 0) continue;
        ready++;
        const k = h.knots.find((q) => q.witness === PELL);
        if (!k) continue;
        hers++;
        const s = (w.country as NonNullable<World['country']>).souls.find((q) => q.key === 'pell') as { pos: { x: number; y: number; z: number } };
        if (i % 20 === 0) expect(glimpse({ x: s.pos.x, y: s.pos.y + PELL_SEES, z: s.pos.z }, k.pos, w).map((q) => calls(p, q.cry).cry)).toContain(k.cry);
        expect(h.knots.filter((q) => q.witness === PELL)).toHaveLength(1);
      }
    }
    expect(hers / ready).toBeGreaterThan(0.85);
  });
});
