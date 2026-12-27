import { describe, expect, test } from 'vitest';
import { bonfire } from '../src/sim/bonfire.ts';
import { believers, preview } from '../src/sim/belief.ts';
import { BELIEF_TIME, CRIES } from '../src/sim/cries.ts';
import { tieKnots } from '../src/sim/knots.ts';
import { Rng } from '../src/sim/rng.ts';
import { clear } from '../src/sim/solids.ts';
import { ground } from '../src/sim/bonfire.ts';
import { flat } from '../src/sim/vec.ts';
import type { Hero, SimEvent, World } from '../src/sim/types.ts';
import { calm, run } from './help/play.ts';

const of = <T extends SimEvent['type']>(list: SimEvent[], type: T): Extract<SimEvent, { type: T }>[] =>
  list.filter((e): e is Extract<SimEvent, { type: T }> => e.type === type);

/** Puts her on a knot, the way a player would leave her there. */
function onKnot(w: World, prop: string): void {
  const h = w.heroes[0]!;
  tieKnots(w, h, 0.16);
  tieKnots(w, h, 0.16);
  const k = h.knots.find((q) => q.prop === prop);
  if (!k) throw new Error(`no ${prop} knot`);
  h.pos = { ...k.pos };
}
const ring = (t: number): { ring: boolean } => ({ ring: t < 0.05 });

describe('the Cry', () => {
  test('one person sees it and shouts it, and the picture said so first', () => {
    const w = calm(bonfire(5));
    onKnot(w, 'bonfire');
    const promised = preview(w, w.heroes[0]!)!;
    const said = run(w, 1, ring);
    const [cry] = of(said, 'cry');
    expect(cry).toMatchObject({ cry: 'fire', shouter: promised.who.id });
    expect(of(said, 'say').some((s) => s.who === promised.who.id && s.text === CRIES.fire.shout)).toBe(true);
  });

  test('everybody else believes it because they heard it, about four a second', () => {
    const w = calm(bonfire(5));
    onKnot(w, 'bonfire');
    const said = run(w, 1, ring);
    const at = w.heroes[0]!.cry!.since;
    const more = run(w, 4);
    const caught = of([...said, ...more], 'believe');
    expect(caught[0]!.from).toBeNull();
    expect(caught.slice(1).every((b) => b.from !== null)).toBe(true);
    expect(w.heroes[0]!.cry!.peak).toBeGreaterThanOrEqual(10);
    // Eleven more people, a quarter of a second apart.
    expect(at).toBeGreaterThan(0);
    const untilTen = w.people.filter((p) => p.belief).map((p) => p.belief!.until - BELIEF_TIME - at).sort((a, b) => a - b);
    expect(untilTen[8]! / 8).toBeGreaterThan(0.2);
    expect(untilTen[8]! / 8).toBeLessThan(0.34);
  });

  test('each of them falls for it once, for about nine seconds', () => {
    const w = calm(bonfire(5));
    onKnot(w, 'bonfire');
    run(w, 1, ring);
    run(w, 3);
    const fooled = w.people.filter((p) => p.belief).map((p) => p.id);
    run(w, 9.5);
    expect(believers(w, w.heroes[0]!)).toEqual([]);
    expect(w.heroes[0]!.cry).toBeNull();
    // Nobody who has spent it will ever shout it, wherever she stands.
    const h = w.heroes[0]!;
    w.t += 10;
    for (const p of w.people) if (!fooled.includes(p.id)) p.state = 'gone';
    for (let i = 0; i < 40; i++) {
      tieKnots(w, h, 0.16);
      expect(h.knots.every((k) => k.cry !== 'fire')).toBe(true);
    }
  });

  test('ringing away from every knot gives nothing', () => {
    const r = new Rng(99);
    let rung = 0;
    for (let i = 1; i <= 150; i++) {
      const w = calm(bonfire(i));
      const h = w.heroes[0]!;
      run(w, r.range(0.2, 2));
      let tries = 0;
      do {
        h.pos.x = r.range(-14, 14);
        h.pos.z = r.range(-14, 14);
        h.pos.y = ground(h.pos.x, h.pos.z);
      } while (++tries < 60 && (!clear(w, h.pos.x, h.pos.z, h.pos.y, 0.45) || h.knots.some((k) => flat(k.pos, h.pos) < 2.3)));
      h.onKnot = null;
      const said = run(w, 1.2, ring);
      rung += of(said, 'clank').length;
      expect(of(said, 'cry')).toEqual([]);
      expect(of(said, 'fizzle').length).toBe(1);
    }
    expect(rung).toBe(150);
  });

  test('walking out of the pose breaks it', () => {
    const w = calm(bonfire(5));
    onKnot(w, 'bonfire');
    const said = run(w, 1.2, (t) => ({ ring: t < 0.05, mx: t > 0.3 ? 1 : 0 }));
    expect(of(said, 'cry')).toEqual([]);
    expect(of(said, 'fizzle')[0]?.broke).toBe(true);
  });

  test('alone, the world slows while she holds still; with a friend it does not', () => {
    for (const [heroes, slow] of [[1, true], [2, false]] as const) {
      const w = calm(bonfire(5, heroes));
      // Nobody with a friend is shown their own. It is the same field, though, and the same place to stand in it.
      const alone = calm(bonfire(5));
      onKnot(alone, 'bonfire');
      (w.heroes[0] as Hero).pos = { ...(alone.heroes[0] as Hero).pos };
      let least = 1;
      for (let i = 0; i < 40; i++) {
        run(w, 1 / 60, () => ({ ring: i < 3 }));
        least = Math.min(least, w.pace);
      }
      expect(least < 0.4).toBe(slow);
    }
  });
});

describe('the Herald', () => {
  /** A second Cry, so that he is sent for. */
  function withHerald(seed: number): World {
    const w = calm(bonfire(seed));
    w.cries = 1;
    onKnot(w, 'bonfire');
    run(w, 1, ring);
    expect(w.heraldDue).toBeLessThan(Infinity);
    for (let i = 0; i < 40 && !w.people.some((p) => p.kind === 'herald' && p.state === 'stroll'); i++) run(w, 0.5);
    return w;
  }

  test('he comes after the second Cry and never before it', () => {
    const w = calm(bonfire(5));
    onKnot(w, 'bonfire');
    run(w, 1, ring);
    run(w, 14);
    expect(w.people.some((p) => p.kind === 'herald')).toBe(false);
    expect(withHerald(5).people.some((p) => p.kind === 'herald')).toBe(true);
  });

  test('the truth takes about three seconds, unless somebody stops him', () => {
    const hold = (w: World): void => {
      const h = w.heroes[0]!;
      h.cry = { id: 'horns', since: w.t - 5, shouter: 0, prop: 'thorn', strength: 9, peak: 9, next: Infinity, loud: null, lasts: 9 };
      w.people.filter((p) => p.kind === 'recruit').slice(0, 9).forEach((p) => {
        p.belief = { hero: 0, cry: 'horns', since: w.t, until: w.t + 60, from: null };
        p.state = 'believe';
      });
    };
    const w = withHerald(5);
    hold(w);
    let from = 0;
    for (let i = 0; i < 60 * 14 && w.heroes[0]!.cry; i++) {
      const said = run(w, 1 / 60);
      if (of(said, 'herald').some((e) => e.act === 'proclaim')) from = w.t;
    }
    expect(from).toBeGreaterThan(0);
    expect(w.heroes[0]!.cry).toBeNull();
    expect(w.t - from).toBeGreaterThan(2);
    expect(w.t - from).toBeLessThan(3.4);

    const v = withHerald(5);
    hold(v);
    const he = v.people.find((p) => p.kind === 'herald')!;
    for (let i = 0; i < 60 * 14 && he.state !== 'inhale'; i++) run(v, 1 / 60);
    const h = v.heroes[0]!;
    h.pos = { x: he.pos.x + 1, y: he.pos.y, z: he.pos.z };
    h.cry = null;
    run(v, 0.3, (t) => ({ strike: t < 0.05, view: Math.atan2(he.pos.x - h.pos.x, he.pos.z - h.pos.z) }));
    expect(he.state).toBe('silenced');
  });
});

describe('the last man', () => {
  function alone(seed: number): World {
    const w = calm(bonfire(seed));
    run(w, 5);
    w.people.forEach((p, i) => {
      if (i !== 4) p.state = 'gone';
    });
    run(w, 0.1);
    return w;
  }

  test('gives her nothing to be', () => {
    const w = alone(8);
    expect(w.phase).toBe('last');
    const h = w.heroes[0]!;
    for (let i = 0; i < 30; i++) {
      run(w, 0.3);
      expect(h.knots).toEqual([]);
      expect(h.cry).toBeNull();
    }
  });

  const beaten = (seed: number): World => {
    const w = alone(seed);
    const p = w.people[4]!;
    p.nerve = 0;
    run(w, 1);
    expect(p.state).toBe('beaten');
    const h = w.heroes[0]!;
    h.state = 'move';
    h.pos = { x: p.pos.x + 1.6, y: p.pos.y, z: p.pos.z };
    return w;
  };

  test('goes home and tells them, if she lets him', () => {
    const w = beaten(8);
    const said = run(w, 12, (t) => ({ ring: t > 0.2 && t < 0.25 }));
    expect(of(said, 'say').some((s) => s.text === 'Go on, then. Tell them.')).toBe(true);
    expect(of(said, 'released')).toHaveLength(1);
    expect(w.ending).toBe('told');
    expect(w.phase).toBe('over');
  });

  test('is let go by somebody who only stands there', () => {
    const w = beaten(8);
    run(w, 14);
    expect(w.ending).toBe('told');
  });

  test('doesn’t sit there all night, if she only walks up and down', () => {
    const w = beaten(8);
    run(w, 10, (t) => ({ mx: Math.floor(t) % 2 ? 0.8 : -0.8 }));
    expect(w.phase).toBe('word');
    run(w, 6, (t) => ({ mx: Math.floor(t) % 2 ? 0.8 : -0.8 }));
    expect(w.ending).toBe('told');
  });

  test('tells nobody, if she makes sure of it, and one press is not enough', () => {
    const w = beaten(8);
    const he = w.people[4]!;
    // A last swing that was already on its way isn't a decision.
    run(w, 0.5, (t) => ({ strike: t < 0.05 }));
    expect(he.hold).toBe(0);
    const lifted = run(w, 0.8, (t) => ({ strike: t > 0.2 && t < 0.25 }));
    expect(of(lifted, 'raise')).toHaveLength(1);
    expect(w.phase).toBe('word');
    run(w, 6, (t) => ({ strike: t > 0.4 && t < 0.45 }));
    expect(w.ending).toBe('silent');
  });
});

test('the same hands on the same night make the same story', () => {
  const night = (): string => {
    const w = bonfire(21);
    const r = new Rng(4);
    let plan = { mx: 0, my: 0, strike: false, dodge: false, ring: false, jump: false, view: 0 };
    const all: SimEvent[] = [];
    for (let i = 0; i < 160; i++) {
      plan = { mx: r.range(-1, 1), my: r.range(-1, 1), strike: r.chance(0.3), dodge: r.chance(0.2), ring: r.chance(0.2), jump: r.chance(0.1), view: r.range(-3, 3) };
      all.push(...run(w, 0.2, () => plan));
    }
    return JSON.stringify([all, w.record, w.people.map((p) => p.pos)]);
  };
  expect(night()).toBe(night());
});
