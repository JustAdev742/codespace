import { expect, test } from 'vitest';
import { glimpse } from '../src/sim/glimpse.ts';
import { evening, type Country } from '../src/sim/country.ts';
import { openAt, released, toldInTown, won } from '../src/sim/later.ts';
import { taleOf, taleOfTheFerry, type Life } from '../src/sim/legend.ts';
import { STOPS, tellerOf, type SoulKey } from '../src/sim/souls.ts';
import { arrive, looks, missing, passOn, type Tale, type Teller } from '../src/sim/tale.ts';
import { arriveWith } from '../src/sim/town.ts';
import type { Hero, SimEvent, World } from '../src/sim/types.ts';
import { FILM, beatAt, reelFrom, reelOf, type Reel } from '../src/sim/unravel.ts';
import { flat } from '../src/sim/vec.ts';
import { onward, play } from './help/road.ts';

const TELLERS: readonly Teller[] = STOPS.filter((s) => s.habit).map(tellerOf);
const by = (key: SoulKey): Teller => TELLERS.find((t) => t.id === key) as Teller;
const heroOf = (w: World): Hero => w.heroes[0] as Hero;
const country = (w: World): Country => w.country as Country;
const type = <T extends SimEvent['type']>(e: SimEvent[], t: T): Extract<SimEvent, { type: T }>[] => e.filter((x) => x.type === t) as Extract<SimEvent, { type: T }>[];

/** Every story three of them could make of it, and every shorter one. */
function* chains(): Generator<Teller[]> {
  yield [];
  for (const a of TELLERS) {
    yield [a];
    for (const b of TELLERS) {
      yield [a, b];
      for (const c of TELLERS) yield [a, b, c];
    }
  }
}

test('it goes back the way it came, one mouth at a time, and never makes anything up', () => {
  expect(TELLERS).toHaveLength(6);
  const firsts: Tale[] = [taleOfTheFerry(), taleOf([{ thing: 'fire', size: 3 }]), taleOf([{ thing: 'giant', size: 2 }, { thing: 'arms', size: 1 }]), taleOf([{ thing: 'bull', size: 3 }, { thing: 'wings', size: 2 }, { thing: 'crows', size: 1 }])];
  let n = 0;
  for (const first of firsts)
    for (const who of chains()) {
      const tale = passOn(first, who);
      const r = reelFrom(tale, 0, 'Slubwater', null);
      // It begins as whatever they believe, and it ends as whatever somebody saw.
      let now = r.believed;
      expect(looks(now.details, now.gaps)).toBe(looks(tale.details, tale.gaps));
      expect(r.undoings.map((u) => u.telling.teller)).toEqual(who.map((t) => t.id).reverse());
      for (const u of r.undoings) {
        expect(u.was.details).toEqual(now.details);
        expect(u.was.gaps).toEqual(now.gaps);
        expect(u.line.length).toBeGreaterThan(3);
        expect(u.where).not.toBe('');
        now = u.is;
      }
      expect(now.details).toEqual(first.details);
      expect(now.gaps).toEqual([]);
      expect(r.first.details).toEqual(first.first);
      expect(r.sights.map((s) => s.truth)).toEqual(first.first.map((d) => d.truth));
      expect(r.sights.every((s) => s.really !== '')).toBe(true);
      expect(r.long).toBeLessThanOrEqual(15 + 1e-9);
      n++;
    }
  expect(n).toBe(4 * (1 + 6 + 36 + 216));
});

test('every part of it has its time', () => {
  const r = reelFrom(passOn(taleOfTheFerry(), [by('marrow'), by('tib'), by('comfit')]), 0, 'Slubwater', null);
  expect(r.long).toBeCloseTo(15, 6);
  expect(beatAt(r, 0)).toEqual({ n: 0, s: 0 });
  expect(beatAt(r, FILM.town - 0.01).n).toBe(0);
  for (let k = 0; k < 3; k++) {
    expect(beatAt(r, FILM.town + k * FILM.telling + 0.01).n).toBe(k + 1);
    expect(beatAt(r, FILM.town + (k + 1) * FILM.telling - 0.01).n).toBe(k + 1);
  }
  expect(beatAt(r, 60).n).toBe(4);
  expect(beatAt(r, FILM.town + 3 * FILM.telling + 1).s).toBeCloseTo(1, 6);
});

test('the goat, backwards', () => {
  const w = toldInTown(arriveWith(evening(3), passOn(taleOfTheFerry(), [by('marrow'), by('tib'), by('comfit')])));
  const r = reelOf(country(w).life[0] as Life) as Reel;
  expect(r.name).toBeTruthy();
  expect(looks(arrive({ ...taleOfTheFerry(), details: r.believed.details }, ''), missing({ ...taleOfTheFerry(), ...r.believed }))).toBe(looks(heroOf(w).said, []));
  expect(r.undoings.map((u) => [u.who, u.where, u.line])).toEqual([
    ['Mistress Comfit', 'at the tail of her cart', 'The river drew back for her. She’s always been good to it.'],
    ['Tib', 'by the jars', 'Nobody carried a bull. The horns were *hers*.'],
    ['Marrow', 'at the boatmen’s fire', 'Goat? It was the size of a bull.'],
  ]);
  expect(r.sights.map((s) => [s.really, s.who])).toEqual([
    ['There was a goat.', 'the ferrywoman'],
    ['There was a river.', 'the ferrywoman'],
  ]);
});

test('what is sewn under it is what was said at the time, by the people who said it', () => {
  for (const seed of [2, 3, 4]) {
    const w = released(seed, [['fire', 7], ['horns', 4]]);
    const events = play(w, 75, () => (w.phase === 'gate' ? null : onward(w)));
    const said = type(events, 'say');
    const told = country(w).told.map((i) => STOPS[i]);
    const r = reelOf(country(w).life[0] as Life) as Reel;
    expect(r.undoings.length).toBe(told.length);
    expect(r.undoings.length).toBeGreaterThan(0);
    const spoken = r.undoings.map((u) => said.findIndex((s) => s.text === u.line));
    expect(spoken.every((i) => i >= 0)).toBe(true);
    // The first of them in here is the last of them out there.
    expect([...spoken].sort((a, b) => b - a)).toEqual(spoken);
    expect(r.sights.map((s) => s.shout)).toEqual(r.first.details.map((d) => (d.thing === 'fire' ? 'She’s on fire!' : 'Horns!')));
    // And every one of them really was there, seen from where they stood.
    for (const s of r.sights) {
      const d = w.record.find((q) => q.at === s.truth.at && q.prop === s.truth.prop);
      expect(d?.witnessName).toBe(s.who);
    }
  }
});

test('the shortcut nights are nights that could have happened', () => {
  for (let seed = 1; seed <= 6; seed++) {
    const cries = [['fire', 7], ['wings', 4], ['horns', 5], ['giant', 6], ['arms', 3], ['crows', 4]] as const;
    const field = evening(seed);
    for (const d of won(seed, cries).record) expect(glimpse(d.eye, d.heroPos, field).map((s) => s.prop)).toContain(d.prop);
  }
});

const inTheSquare = (): World => openAt(new URLSearchParams('at=town&cries=fire:7,wings:4&by=marrow,tib,comfit')) as World;

test('holding on to the thread plays all of it, and letting go puts it away', () => {
  const w = inTheSquare();
  expect(w.phase).toBe('town');
  const h = heroOf(w);
  const from = { ...h.pos };
  const t = w.t;
  const e = play(w, 20, () => ({ glimpse: true, my: 1 }));
  expect(type(e, 'pull').map((x) => x.on)).toEqual([true]);
  expect(type(e, 'unwind').map((x) => [x.n, x.of])).toEqual([[1, 4], [2, 4], [3, 4], [4, 4]]);
  // She stands there, and so does everybody else.
  expect(flat(h.pos, from)).toBeLessThan(0.05);
  expect(w.t - t).toBeLessThan(1);
  expect(type(e, 'say')).toEqual([]);
  // Somebody who goes on holding it can look at the end of it for as long as they like.
  expect(h.pull?.n).toBe(4);
  const after = play(w, 1, () => ({ glimpse: false }));
  expect(type(after, 'pull').map((x) => x.on)).toEqual([false]);
  expect(h.pull).toBeNull();
  play(w, 1, () => ({ my: 1 }));
  expect(flat(h.pos, from)).toBeGreaterThan(1);
});

test('letting go of it half way stops it there', () => {
  const w = inTheSquare();
  let n = 0;
  const e = play(w, 6, () => ({ glimpse: n++ < 200 }));
  expect(type(e, 'pull').map((x) => x.on)).toEqual([true, false]);
  expect(type(e, 'unwind')).toHaveLength(1);
});

test('a tug is enough to start it going by itself, and anything at all stops it, and does nothing else', () => {
  const run = inTheSquare();
  let n = 0;
  const whole = play(run, 18, () => ({ glimpse: n++ < 6 }));
  expect(type(whole, 'pull').map((x) => x.on)).toEqual([true, false]);
  expect(type(whole, 'unwind')).toHaveLength(4);

  for (const key of ['jump', 'strike', 'dodge', 'ring', 'glimpse'] as const) {
    const w = inTheSquare();
    let k = 0;
    const e = play(w, 5, () => {
      k++;
      return { glimpse: k < 6 || (key === 'glimpse' && k > 180 && k < 190), ...(key !== 'glimpse' ? { [key]: k > 180 && k < 190 } : {}) };
    });
    expect(type(e, 'pull').map((x) => x.on)).toEqual([true, false]);
    expect(heroOf(w).pull).toBeNull();
    // It was only putting the thread down.
    for (const not of ['jump', 'swing', 'dodge', 'clank'] as const) expect(e.some((x) => (x.type as string) === not)).toBe(false);
  }

  // Somebody who was running when they tugged at it hasn't asked for anything yet.
  const w = inTheSquare();
  let k = 0;
  const e = play(w, 6, () => {
    k++;
    return { glimpse: k > 30 && k < 36, my: k < 200 || k > 260 ? 1 : 0 };
  });
  expect(type(e, 'pull').map((x) => x.on)).toEqual([true, false]);
  const closed = e.findIndex((x) => x.type === 'pull' && !x.on);
  expect(closed).toBeGreaterThan(-1);
  expect(k).toBeGreaterThan(260);
});

test('there is nothing to pull until somebody has said something', () => {
  const w = released(3, [['fire', 7]]);
  let n = 0;
  const road = play(w, 8, () => ({ ...onward(w), glimpse: n++ % 40 < 20 }));
  expect(type(road, 'pull')).toEqual([]);
  expect(reelOf(country(w).life[0])).toBeNull();
});
