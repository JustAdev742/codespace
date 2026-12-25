import { describe, expect, test } from 'vitest';
import { Wayfarer } from '../src/player/wayfarer.ts';
import { evening, type Country } from '../src/sim/country.ts';
import { taleOf, taleOfTheFerry } from '../src/sim/legend.ts';
import { openAt } from '../src/sim/later.ts';
import { STOPS, tellerOf, type SoulKey } from '../src/sim/souls.ts';
import { looks, tell, type ThingId } from '../src/sim/tale.ts';
import { SEAT, arriveWith } from '../src/sim/town.ts';
import type { Hero, Intent, SimEvent, World } from '../src/sim/types.ts';
import { DOCK, DOOR, PORT, inDock, inTown, toTown } from '../src/sim/valley.ts';
import { flat, yawTo } from '../src/sim/vec.ts';
import { changeLine } from '../src/sim/words/road.ts';
import { play, walk } from './help/road.ts';

const country = (w: World): Country => w.country as Country;
const heroOf = (w: World): Hero => w.heroes[0] as Hero;
const by = (key: SoulKey) => tellerOf(STOPS.find((s) => s.key === key) as (typeof STOPS)[number]);
const spoken = (e: SimEvent[]): string[] => e.filter((x) => x.type === 'say').map((x) => x.text);

const GATE = inTown(PORT.u, (PORT.v0 + PORT.v1) / 2);
const LANDING = inTown(DOCK.u0 + 2.4, DOCK.v0 + 0.62);
const STEP = inTown(DOOR.u - 0.9, DOOR.v);

/** In at the gate, and all the way through what happens there. */
function comeIn(w: World): SimEvent[] {
  const { events } = walk(w, inTown(0, 4), 12);
  events.push(...play(w, 25, () => (w.phase === 'gate' ? {} : null)));
  expect(w.phase).toBe('town');
  return events;
}
/** Down to the water, or out over it, and whatever it is she can do, done. */
function getTheBread(w: World, thing: ThingId): SimEvent[] {
  const t = country(w).town;
  const events: SimEvent[] = [];
  const over = thing === 'wings' || thing === 'strides';
  const to = walk(w, over ? inTown(-3.4, -3.4) : LANDING, 20);
  expect(to.there).toBe(true);
  events.push(...to.events);
  let n = 0;
  const hands = (h: Hero): Partial<Intent> => {
    n++;
    const out = { view: yawTo(h.pos, inTown(-12.6, 0.4)), my: 1 };
    if (over) return { ...out, jump: toTown(h.pos.x, h.pos.z).u < -7.4 };
    if (thing === 'river') return out;
    return { view: yawTo(h.pos, GATE), strike: n % 60 < 3, dodge: thing === 'crows' && n % 90 < 3, ring: ['king', 'honest', 'dance'].includes(thing) && n % 120 > 60 };
  };
  events.push(...play(w, 9, (h) => (t.port.how ? null : hands(h))));
  events.push(...play(w, 9, () => (t.fed === null ? {} : null)));
  return events;
}
/** Up to a small door, and at it, until it is settled one way or the other. */
function goHome(w: World, wading = false): SimEvent[] {
  const c = country(w);
  const { there, events } = walk(w, STEP, 24, 0.35, wading);
  expect(there).toBe(true);
  events.push(...play(w, 5, (h) => (c.town.door.how ? null : { view: yawTo(h.pos, inTown(DOOR.u + 1, DOOR.v)), my: 1 })));
  let n = 0;
  events.push(...play(w, 22, () => (c.town.porridge.mode === 'out' ? null : { strike: heroOf(w).state === 'wedged' && n++ % 40 < 4 })));
  events.push(...walk(w, SEAT, 14, 0.1).events);
  events.push(...play(w, 12, () => (w.phase === 'over' ? null : {})));
  return events;
}

test('the ferry, the goat, the children and the pedlar, exactly as written', () => {
  let t = taleOfTheFerry();
  // What the ferrywoman saw.
  expect(t.first.map((d) => [d.thing, d.part, d.size, d.mood])).toEqual([['goat', 'head', 2, 'plain'], ['river', 'feet', 1, 'plain']]);
  t = tell(t, by('marrow'));
  expect(changeLine(t.tellings[0] as never)).toBe('Goat? It was the size of a bull.');
  expect(t.details[0]).toMatchObject({ thing: 'goat', size: 3 });
  t = tell(t, by('tib'));
  expect(changeLine(t.tellings[1] as never)).toBe('Nobody carried a bull. The horns were *hers*.');
  expect(t.details[0]).toMatchObject({ thing: 'bull', part: 'head', size: 3 });
  t = tell(t, by('comfit'));
  expect(changeLine(t.tellings[2] as never)).toBe('The river drew back for her. She’s always been good to it.');
  expect(t.details[1]).toMatchObject({ thing: 'river', part: 'feet', size: 1, mood: 'sweet' });
  for (const d of t.details) expect(d.truth).toMatchObject({ deed: 'ferry', place: 'the ferry', witness: 'the ferrywoman' });

  // At the gate: huge horns, and rivers run shallow wherever she steps.
  const w = arriveWith(evening(1000), t);
  comeIn(w);
  expect(looks(heroOf(w).said, [])).toBe('head:bull3 feet:river1+');
  // She can lift a portcullis.
  expect(getTheBread(w, 'bull').some((e) => e.type === 'port' && e.how === 'bull')).toBe(true);
  // Every boat she goes near runs aground.
  expect(country(w).town.boat.aground).toBe(true);
  // And she can't get in at a cottage door.
  const door = goHome(w, true);
  expect(door.some((e) => e.type === 'door' && e.act === 'jam')).toBe(true);
  expect(country(w).town.door.how).toBe('bull');
});

/** What happens to each of them at that door. */
const TROUBLE: Record<ThingId, string> = {
  goat: 'jam', bull: 'jam', king: 'jam', arms: 'jam', wings: 'jam', church: 'jam', giant: 'jam',
  grip: 'off', hot: 'weld', unseen: 'shut', strides: 'through', fire: 'douse', river: 'kettle', hooves: 'plates', crows: 'crows',
  twin: 'jam', honest: 'jam', tail: 'jam', green: 'leaf', gold: 'gilt', turnip: 'plates', pinch: 'plates', iron: 'floor', frost: 'kettle',
  ghost: 'through', dance: 'through', rain: 'shut', dead: 'shut', night: 'shut', wolf: 'shut',
};
describe('thirty Sayings, each with something it can do for a town and something it does to a doorway', () => {
  for (const thing of Object.keys(TROUBLE) as ThingId[])
    test(thing, () => {
      const w = arriveWith(evening(1000 + thing.length), taleOf([{ thing }]));
      const events = comeIn(w);
      expect(heroOf(w).said.map((s) => s.thing)).toEqual([thing]);
      // Her shadow is a second ahead of her.
      const at = (type: string): number => events.findIndex((e) => e.type === type);
      expect(at('shade')).toBeGreaterThan(-1);
      expect(at('shade')).toBeLessThan(at('become'));
      expect(at('named')).toBeGreaterThan(at('become'));
      const bread = getTheBread(w, thing);
      expect(bread.find((e) => e.type === 'port')).toMatchObject({ how: thing });
      expect(bread.some((e) => e.type === 'breakfast')).toBe(true);
      const door = goHome(w, thing === 'river');
      expect(door.some((e) => (e.type === 'door' && e.act === TROUBLE[thing]) || (e.type === 'mishap' && e.what === TROUBLE[thing]) || (e.type === 'snag' && e.how === TROUBLE[thing]))).toBe(true);
      // Whatever she is, it is the same porridge.
      expect(door.some((e) => e.type === 'sit')).toBe(true);
      expect(w.phase).toBe('over');
      const lines = [...spoken(events), ...spoken(bread), ...spoken(door)];
      expect(lines.length).toBeGreaterThan(12);
      expect(lines.filter((l, i) => lines.indexOf(l) !== i)).toEqual([]);
    });
});

test.each(['goat:4,river:2', 'crows:4,fire:2', 'bull:4,wings:3,strides:2', 'king:3,river:3,giant:3'])('with more than one thing the matter with her she still gets her breakfast: %s', (said) => {
  const w = openAt(new URLSearchParams(`at=town&said=${said}&seed=5`)) as World;
  const hands = new Wayfarer('listen');
  const from = w.t;
  const events = play(w, 60, () => (w.events.some((e) => e.type === 'end') || w.phase === 'over' ? null : hands.play(w)));
  expect(events.some((e) => e.type === 'port')).toBe(true);
  expect(events.some((e) => e.type === 'end')).toBe(true);
  expect(w.t - from).toBeLessThan(45);
});

test('nobody at all can go in at a cottage door, but she can’t do a thing about the bread', () => {
  const w = arriveWith(evening(1003), taleOf([{ thing: 'bull' }]));
  // It hasn't got here yet.
  country(w).town.heard = null;
  country(w).town.gates.asked = 9;
  country(w).tale = null;
  comeIn(w);
  expect(heroOf(w).said).toEqual([]);
  expect(walk(w, LANDING, 20).there).toBe(true);
  let n = 0;
  play(w, 4, (h) => ({ view: yawTo(h.pos, GATE), strike: n++ % 60 < 3 }));
  expect(country(w).town.port.how).toBeNull();
  expect(walk(w, STEP, 20).there).toBe(true);
  expect(walk(w, inTown(7.6, DOOR.v), 6).there).toBe(true);
  const { u } = toTown(heroOf(w).pos.x, heroOf(w).pos.z);
  expect(u).toBeGreaterThan(DOOR.u + 1);
});

test('nobody drowns, and nobody has to be fetched', () => {
  const w = arriveWith(evening(1004), taleOf([{ thing: 'goat' }]));
  comeIn(w);
  walk(w, LANDING, 20);
  // There is no kerb at the wet end, where people get into boats.
  const events = play(w, 3, (h) => ({ view: yawTo(h.pos, GATE), my: 1 }));
  expect(events.some((e) => e.type === 'mishap' && e.what === 'splash')).toBe(true);
  play(w, 1.5);
  const { u, v } = toTown(heroOf(w).pos.x, heroOf(w).pos.z);
  expect(inDock(u, v)).toBe(true);
  expect(walk(w, STEP, 24).there).toBe(true);
  expect(flat(heroOf(w).pos, STEP)).toBeLessThan(0.5);
});
