import { describe, expect, it } from 'vitest';
import type { Plans } from '../src/player/camper.ts';
import type { Errand } from '../src/player/hiker.ts';
import { Rover } from '../src/player/rover.ts';
import { windowsOf } from '../src/sim/drove.ts';
import { theGap } from '../src/sim/gap.ts';
import { habitOf } from '../src/sim/souls.ts';
import { step } from '../src/sim/step.ts';
import { tell, unsay, type Tale, type Teller } from '../src/sim/tale.ts';
import type { SimEvent, World } from '../src/sim/types.ts';

/** From the bottom of the hill to somebody shaking her awake. */
function night(errand: Errand, does: Plans['does'], seed = 3, more: Partial<Plans> = {}): { w: World; heard: SimEvent[]; tale: Tale } {
  const w = theGap(seed);
  const p = new Rover(seed, [errand], { does, ...more });
  const heard: SimEvent[] = [];
  for (let i = 0; i < 200 * 60 && !(w.phase === 'road' && w.country?.camp?.part === 'up'); i++) {
    step(w, [p.play(w, w.heroes[0]!, 1 / 60)]);
    heard.push(...w.events);
    w.events.length = 0;
  }
  return { w, heard, tale: w.country!.tale! };
}
const lines = (heard: SimEvent[]): string[] => heard.flatMap((e) => (e.type === 'say' ? [e.text] : []));

describe('the fire at the bottom of the hill', () => {
  it('is what she did up there, as a drover would have it, and then what they all made of that', () => {
    for (const [errand, thing, size] of [['fought', 'grip', 3], ['insulted', 'church', 2], ['kinder', 'unseen', 1], ['alone', 'unseen', 2]] as const) {
      const { w, tale } = night(errand, []);
      expect(w.country!.camp!.part).toBe('up');
      expect(tale.first[0]).toMatchObject({ thing, size });
      expect(tale.first[0]!.truth).toMatchObject({ deed: 'pass', place: 'Carding Gap', witness: 'Tup' });
      expect(tale.tellings).toHaveLength(3);
      // Everybody did what you could see they were going to.
      const [host, next] = w.country!.camp!.tellers;
      expect(tale.tellings.map((t) => t.habit)).toEqual([habitOf(host!), habitOf(next!), 'swap']);
    }
  });

  it('she is whatever she did about it, in the morning, the same as at any other', () => {
    const { w, tale } = night('fought', ['laugh', 'pour', 'boots']);
    const by = (id: string, habit: Teller['habit']): Teller => ({ id, habit, fire: true });
    const [host, next] = w.country!.camp!.tellers as [string, string];
    const want = [by(host, 'grow'), by(next, 'sweeten'), by('pell', 'sour')].reduce(tell, { ...tale, details: tale.first, gaps: [], tellings: [] });
    expect(tale.details).toEqual(want.details);
    expect(tale.details[0]).toMatchObject({ thing: 'grip', size: 4 });
  });

  it('a place goes out because of how much there is to say about her, and is kept alight by one thing that isn’t', () => {
    const loud = night('fought', ['laugh', 'laugh', 'laugh']);
    expect(loud.w.upland!.hem.lit).toBe('out');
    // Somebody noticed.
    expect(loud.heard.some((e) => e.type === 'hem' && e.act === 'fewer')).toBe(true);
    const kind = night('fought', ['laugh', 'send', 'laugh']);
    expect(kind.w.upland!.hem.lit).toBe('lit');
    expect(kind.w.upland!.hem.stories).toMatchObject([{ what: 'grip', how: 'given' }]);
    expect(kind.heard.some((e) => e.type === 'hem' && e.act === 'more')).toBe(true);
    // And it cost her the thing itself.
    expect(kind.tale.details.some((d) => d.thing === 'grip')).toBe(false);
    expect(kind.tale.tellings[1]).toMatchObject({ did: 'gift', habit: 'gift' });
    expect(lines(kind.heard).some((t) => t.startsWith('It was Rushen had hold of it'))).toBe(true);
  });

  it('she can only give the once, and she can take that back like anything else', () => {
    const { w, tale } = night('alone', ['send', 'send', 'send']);
    expect(tale.tellings.filter((t) => t.did === 'gift')).toHaveLength(1);
    expect(w.upland!.hem.stories).toHaveLength(1);
    // There was only the one thing. So somebody was there, and nobody saw who.
    expect(tale.tellings[0]!.after).toMatchObject([{ thing: 'unseen', size: 1 }]);
    const back = night('fought', ['laugh', 'send'], 3, { swears: 2 });
    expect(back.w.upland!.hem.stories).toHaveLength(0);
    expect(back.tale.tellings.some((t) => t.did === 'gift')).toBe(false);
    expect(back.tale.tellings).toHaveLength(2);
  });

  it('a gift is undone the way anything is', () => {
    const { tale } = night('fought', ['send']);
    const upTo = { ...tale, tellings: tale.tellings.slice(0, 1), details: tale.tellings[0]!.after, gaps: tale.tellings[0]!.gaps };
    expect(unsay(upTo).details).toEqual(tale.first);
  });

  it('counts the same windows as anybody would', () => {
    expect([0.5, 1.33, 2.0, 2.57, 3.5, 6].map(windowsOf)).toEqual([0, 1, 3, 4, 5, 5]);
  });
});
