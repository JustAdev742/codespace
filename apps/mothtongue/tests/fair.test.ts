import { describe, expect, it } from 'vitest';
import { marketDay } from '../src/player/ahead.ts';
import { CRIES } from '../src/sim/cries.ts';
import { Fairgoer, GOING } from '../src/player/fairgoer.ts';
import { RIVAL, hers, lead } from '../src/sim/fair.ts';
import { onStage } from '../src/sim/fairground.ts';
import { can } from '../src/sim/firsthand.ts';
import { knotAt } from '../src/sim/knots.ts';
import { taleOfTheFerry } from '../src/sim/legend.ts';
import { tellerOf, STOPS } from '../src/sim/souls.ts';
import { tell, type Tale } from '../src/sim/tale.ts';
import { idle, step } from '../src/sim/step.ts';
import type { CryId, SimEvent, World } from '../src/sim/types.ts';
import { inTown, toTown } from '../src/sim/valley.ts';

type Seen = SimEvent & { at: number };
/** The whole of a market day, from the last bend in the road, by somebody with a stick. */
function day(how: keyof typeof GOING, seed = 3, until: (w: World) => boolean = () => false, tales?: Tale[], watch?: (w: World) => void): { w: World; saw: Seen[] } {
  const w = marketDay(seed, tales);
  const p = new Fairgoer(GOING[how]);
  const saw: Seen[] = [];
  for (let i = 0; i < 60 * 330 && w.phase !== 'over' && !until(w); i++) {
    step(w, [p.play(w, w.heroes[0]!, 1 / 60)]);
    watch?.(w);
    for (const e of w.events) saw.push({ ...e, at: w.t });
    w.events.length = 0;
  }
  return { w, saw };
}
const TEN_THINGS = new Set(Object.values(CRIES).map((c) => c.shout));
/** One whole one of each sort. Whoever wants to know anything about them can look at the same ones. */
const whole = new Map<string, ReturnType<typeof wholeDay>>();
function wholeDay(how: keyof typeof GOING, seed: number): ReturnType<typeof day> & { least: number; off: number | null; light: [string, number][]; late: number } {
  const key = `${how}${seed}`;
  const old = whole.get(key);
  if (old) return old;
  let least = 9;
  let off: number | null = null;
  const light: [string, number][] = [];
  let late = 0;
  const got = day(how, seed, undefined, undefined, (q) => {
    const h = q.heroes[0]!;
    if (q.fair && light.at(-1)?.[0] !== q.fair.part) light.push([q.fair.part, q.country!.day]);
    if (q.fair && q.fair.part !== 'show') late = Math.max(late, h.knots.length);
    if (q.phase === 'stage') least = Math.min(least, h.stitches, q.rival?.stitches ?? 9);
    if (h.shed && off === null) {
      const f = q.country!.souls.find((s) => s.key === 'flint')!;
      off = Math.hypot(f.pos.x - h.pos.x, f.pos.z - h.pos.z);
    }
  });
  const all = { ...got, least, off, light, late };
  whole.set(key, all);
  return all;
}
const by = (...keys: string[]): Tale => STOPS.filter((s) => keys.includes(s.key)).reduce((t, s) => tell(t, tellerOf(s)), taleOfTheFerry(0));

describe('coming in to Low Carding', () => {
  it('makes her everything they have heard but the one thing, and there is only the one pair of that', () => {
    const { w, saw } = day('steady', 3, (q) => q.phase === 'stage', [by('marrow', 'tib', 'comfit')]);
    expect(w.fair?.crossed).toBe(true);
    expect(w.heroes[0]!.said.map((s) => s.part)).toEqual(['feet']);
    expect(w.fair?.head).toMatchObject({ part: 'head', thing: 'bull' });
    // Her shadow goes first, by a second.
    const [shade, become] = [saw.find((e) => e.type === 'shade'), saw.find((e) => e.type === 'become')];
    expect(become!.at - shade!.at).toBeCloseTo(1, 1);
    const lines = saw.filter((e) => e.type === 'say').map((e) => (e as { text: string }).text);
    expect(new Set(lines).size).toBe(lines.length);
  });

  it('gives her somebody to be mistaken for whoever she comes as', () => {
    const { w } = day('steady', 3, (q) => q.phase === 'stage', [{ ...taleOfTheFerry(0), details: [] }]);
    expect(w.fair?.head).toMatchObject({ part: 'head', thing: 'goat' });
    expect(w.heroes[0]!.said).toEqual([]);
  });
});

describe('the show', () => {
  it('keeps every promise it makes, to either of them, and makes none for ringing it anywhere else', () => {
    let kept = 0;
    let all = 0;
    let want: Partial<Record<number, CryId>> = {};
    day('sharp', 3, (w) => (w.fair?.part ?? '') === 'won', undefined, (w) => {
      if (w.fair?.part !== 'show') return;
      for (const h of [...w.heroes, w.rival!]) {
        const c = w.events.find((e) => e.type === 'cry' && e.hero === h.id) as { cry: CryId } | undefined;
        if (c) {
          all++;
          if (c.cry === want[h.id]) kept++;
        }
        const k = knotAt(h);
        if (h.state !== 'ring') want = { ...want, [h.id]: k?.cry };
      }
    });
    expect(all).toBeGreaterThan(3);
    expect(kept).toBe(all);

    const w = marketDay(5);
    const p = new Fairgoer(GOING.shy);
    let rings = 0;
    for (let i = 0; i < 60 * 60 && w.fair?.part !== 'won'; i++) {
      const h = w.heroes[0]!;
      const out = p.play(w, h, 1 / 60);
      if (w.fair?.part === 'show' && h.state === 'move' && !knotAt(h) && !(h.onKnot && h.onKnot.ago < 1)) out.ring = !h.held.ring;
      step(w, [out]);
      if (w.events.some((e) => e.type === 'clank' && e.hero === 0)) rings++;
      expect(w.events.some((e) => e.type === 'cry' && e.hero === 0)).toBe(false);
      w.events.length = 0;
    }
    expect(rings).toBeGreaterThan(2);
  });

  it('takes most of a minute, and can be won and can be lost', () => {
    const lasts = ({ saw }: { saw: Seen[] }): number => saw.find((e) => e.type === 'duel' && e.act === 'won')!.at - saw.find((e) => e.type === 'duel' && e.act === 'show')!.at;
    const won = (q: World): boolean => q.fair?.part === 'won';
    for (const [how, seed] of [['steady', 3], ['steady', 1], ['sharp', 2]] as const) {
      const d = seed === 3 ? wholeDay(how, seed) : day(how, seed, won);
      expect(d.w.fair?.won, `${how} ${seed}`).toBe(0);
      if (seed !== 3) step(d.w, [idle(0)]);
      expect(lasts(d)).toBeGreaterThan(25);
      expect(lasts(d)).toBeLessThan(85);
    }
    // Somebody clumsy has more of a job of it, and doesn't always manage, and mostly does.
    expect([1, 2, 3, 4].filter((seed) => day('clumsy', seed, won).w.fair?.won === 0).length).toBeGreaterThanOrEqual(3);
    // Going up there and standing there isn't enough.
    expect(wholeDay('shy', 3).w.fair?.won).toBe(1);
  }, 20000);

  it('is only ever about who they believe: nobody is hurt, and nobody runs', () => {
    const { w, saw, least } = wholeDay('steady', 3);
    expect(least).toBe(5);
    expect(w.people.every((p) => !['flee', 'gone', 'down', 'tossed'].includes(p.state))).toBe(true);
    // Nobody comes all the way over at once.
    const moved = saw.filter((e) => e.type === 'duel' && e.act === 'sway') as { who?: number; n?: number }[];
    expect(moved.some((e) => e.n === 0)).toBe(true);
    expect(w.fair && lead(w.fair)).toBe(10);
  });

  it('loses them if she knocks somebody about for no reason', () => {
    const w = marketDay(3);
    const p = new Fairgoer(GOING.shy);
    let turned = 0;
    for (let i = 0; i < 60 * 46; i++) {
      const h = w.heroes[0]!;
      const out = p.play(w, h, 1 / 60);
      const r = w.rival;
      if (w.fair?.part === 'show' && r && onStage(h.pos)) {
        const a = Math.atan2(r.pos.x - h.pos.x, r.pos.z - h.pos.z) - h.view;
        const d = Math.hypot(r.pos.x - h.pos.x, r.pos.z - h.pos.z);
        if (d > 1.4) Object.assign(out, { mx: -Math.sin(a), my: Math.cos(a) });
        if (d < 1.9 && r.state !== 'ring') out.strike = !h.held.strike;
      }
      step(w, [out]);
      if (w.events.some((e) => e.type === 'say' && /can do \*that\*|only \*hits\*|\*hitting\*|\*nicer\*/.test(e.text))) turned++;
      w.events.length = 0;
    }
    expect(turned + (w.fair ? 10 - hers(w.fair) : 0)).toBeGreaterThan(0);
  });
});

describe('afterwards, with nobody looking', () => {
  it('gives her the pair of them if she won it, and a name, and none of it anywhere near the wool stall', () => {
    const { w, saw, off } = wholeDay('steady', 3);
    expect(w.fair?.won).toBe(0);
    expect(saw.find((e) => e.type === 'named')).toMatchObject({ hero: 0 });
    expect(off).toBeLessThan(8.01);
    expect(w.heroes[0]!.said).toEqual([]);
    expect(w.heroes[0]!.shed!.map((s) => s.part).sort()).toEqual(['feet', 'head']);
    expect(w.country!.life[0]!.known.at(-1)).toMatchObject({ town: 'Low Carding' });
    expect(saw.at(-1)).toMatchObject({ type: 'end', ending: 'told' });
    // They have shown each other how to do something.
    expect(can(w.heroes[0]!, 'poses')).toBe(true);
    const ends = saw.filter((e) => e.type === 'duel').map((e) => (e as { act: string }).act);
    expect(ends).toEqual(expect.arrayContaining(['aisle', 'show', 'won', 'after', 'talk', 'walk', 'letter', 'end']));
  });

  it('ends with somebody reading a letter whichever of them it was', () => {
    const { w, saw } = wholeDay('shy', 3);
    expect(w.fair?.won).toBe(1);
    expect(w.phase).toBe('over');
    expect(w.country!.life[0]!.known.at(-1)!.said.some((s) => s.part === 'head')).toBe(false);
    expect(saw.some((e) => e.type === 'become' && e.part === 'head')).toBe(false);
    expect(saw.some((e) => e.type === 'duel' && e.act === 'letter')).toBe(true);
    expect(toTown(w.heroes[0]!.pos.x, w.heroes[0]!.pos.z).v).toBeLessThan(6);
  });

  it('has not got a river in it, however like the other town it is', () => {
    const { w } = day('sharp', 3, (q) => q.fair?.part === 'after');
    const h = w.heroes[0]!;
    h.said = [];
    // Where the boats come in, in Slubwater. Here it is where they keep the wool.
    for (const [u, v] of [[-6.9, 0.8], [-5.2, -1.2], [-9.2, 1.6]] as const) {
      const p = inTown(u, v);
      Object.assign(h.pos, { x: p.x, y: w.ground(p.x, p.z), z: p.z });
      h.state = 'move';
      const seen: string[] = [];
      for (let i = 0; i < 90; i++) {
        step(w, [idle(h.view)]);
        seen.push(h.state, ...w.events.map((e) => e.type));
        w.events.length = 0;
      }
      expect(seen).not.toContain('climb');
      expect(seen).not.toContain('mishap');
    }
  });

  it('has the sun come up on it: grey at the gate, over the wall when somebody wins, and well up by the time it is only two people', () => {
    const { light, late } = wholeDay('steady', 3);
    const at = Object.fromEntries(light) as Record<string, number>;
    expect(at.road).toBeLessThan(0.7);
    expect(at.show).toBeLessThan(0.95);
    expect(at.won).toBeGreaterThan(0.8);
    expect(at.talk).toBeGreaterThan(2);
    expect(light.every(([, d], i) => i === 0 || d >= (light[i - 1] as [string, number])[1])).toBe(true);
    // And there is nowhere to stand once it is over. It has been settled.
    expect(late).toBe(0);
  });

  it('has nobody say anything twice', () => {
    for (const [how, seed] of [['steady', 3], ['clumsy', 1]] as const) {
      // What they shout is another matter. That is the same ten things, and always will be.
      const lines = wholeDay(how, seed).saw.flatMap((e) => (e.type === 'say' && !TEN_THINGS.has(e.text) && e.how !== 'sing' ? [e.text] : []));
      const twice = lines.filter((l, i) => lines.indexOf(l) !== i);
      expect(twice).toEqual([]);
    }
  });

  it('is the same every time', () => {
    const tell_ = (saw: Seen[]): string => JSON.stringify(saw.map((e) => [Math.round(e.at * 100), e.type, (e as { text?: string }).text ?? '']));
    expect(tell_(day('shy', 3).saw)).toBe(tell_(wholeDay('shy', 3).saw));
  }, 20000);

  it('has room for two of her, and two of them, and that is four', () => {
    const w = marketDay(3, undefined, 2);
    const [a, b] = [new Fairgoer(GOING.steady), new Fairgoer(GOING.shy)];
    for (let i = 0; i < 60 * 60 && w.fair?.part !== 'show'; i++) {
      step(w, [a.play(w, w.heroes[0]!, 1 / 60), b.play(w, w.heroes[1]!, 1 / 60)]);
      w.events.length = 0;
    }
    expect(w.fair?.part).toBe('show');
    // Neither of them can see their own, and each of them can see the other's; and Lark, who has nobody, can see theirs.
    for (let i = 0; i < 60; i++) step(w, [idle(w.heroes[0]!.view), idle(w.heroes[1]!.view)]);
    expect(w.heroes[0]!.knots).toEqual([]);
    expect(w.heroes[0]!.frames.length + w.heroes[1]!.frames.length).toBeGreaterThan(0);
    expect(w.rival?.id).toBe(RIVAL);
    expect(w.rival!.knots.length).toBeGreaterThan(0);
  });
});
