// Up the lane, the last time: who it is that asks, and what comes of it, and what there is left to hear afterwards.

import { expect, test } from 'vitest';
import { CitySounds } from '../src/audio/city.ts';
import type { Ears } from '../src/audio/ears.ts';
import { openIt } from '../src/player/ahead.ts';
import { Goer } from '../src/player/goer.ts';
import { since } from '../src/sim/first.ts';
import { HOUSES } from '../src/sim/hill.ts';
import { STONE, WAY_OUT, pressed } from '../src/sim/linen.ts';
import type { Reckoning, Wants } from '../src/sim/reckon.ts';
import { idle, step } from '../src/sim/step.ts';
import type { Intent, SimEvent, World } from '../src/sim/types.ts';
import { flat } from '../src/sim/vec.ts';
import { ASKS, HEARD, KNOWS, MARL } from '../src/sim/words/linen.ts';

const LIFE = 'said=bull:3:sweet,river,fire:3,giant:2&off=head,feet,back,shadow&seed=3&home=7&knows=3&stays=1';
const open = (q: string): World => openIt(new URLSearchParams(q)) as World;
const cost = (w: World): Reckoning => w.cost as Reckoning;
type Flat = { readonly x: number; readonly z: number };
/** How far somebody is from the nearest bit of a straight line. */
const fromLine = (p: Flat, a: Flat, b: Flat): number => {
  const [dx, dz] = [b.x - a.x, b.z - a.z];
  const k = Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.z - a.z) * dz) / (dx * dx + dz * dz)));
  return Math.hypot(p.x - a.x - dx * k, p.z - a.z - dz * k);
};

/** The whole of it, from the bottom of the lane, with somebody looking on. */
function up(wants: Wants, look: (w: World, events: readonly SimEvent[]) => void, two = false, dawdles = 0): World {
  const w = open(`at=linen&${LIFE}${two ? '&said2=king&two' : ''}`);
  const minds = w.heroes.map(() => new Goer(wants));
  let over = false;
  for (let i = 0; i < 60 * 300 && !over; i++) {
    const c = cost(w);
    // Anybody might stop to listen.
    const still = c.part === 'bell' && c.t < dawdles;
    step(w, w.heroes.map((h, k) => (still ? idle(h.view) : (minds[k] as Goer).play(w, h, 1 / 60))));
    const events = [...w.events];
    w.events.length = 0;
    look(w, events);
    for (const e of events) {
      if (e.type !== 'cost' || e.act !== 'go') continue;
      if (e.part === 'clay') pressed(w, 9 + (c.hands?.asking ?? 0));
      if (e.part === 'over') over = true;
    }
  }
  expect(over).toBe(true);
  return w;
}

test('whoever it is that asks has sat down to do it, however anybody came up the lane', () => {
  for (const [wants, two] of [[{ keeps: 'none' }, false], [{ keeps: 'all' }, false], [{ keeps: ['back'] }, true]] as const) {
    let asked = 0;
    up(wants as unknown as Wants, (w, events) => {
      for (const e of events) {
        if (e.type !== 'say' || e.text !== ASKS) continue;
        const s = w.first?.souls.find((q) => q.id === e.who);
        expect([s?.act, s?.to]).toEqual(['sit', null]);
        expect(flat(s!.pos, STONE)).toBeLessThan(1.5);
        asked++;
      }
    }, two);
    expect(asked).toBe(two ? 2 : 1);
  }
}, 60_000);

test('there is no house anywhere until somebody has said something about it; and if nobody knew, there isn’t one after that', () => {
  for (const keeps of ['none', 'all', ['back', 'head']] as const) {
    const seen = new Map<string, string>();
    const w = up({ keeps } as unknown as Wants, (w) => {
      const c = cost(w);
      if (c.part === 'lane' || c.part === 'asked' || !w.first) return;
      const t = c.part === 'bell' ? 1e6 : c.t;
      for (const h of c.hands?.houses ?? []) {
        const at = HOUSES[h.id];
        const cloth = since(w.first, at.x, at.z) > 0;
        // Cloth is what there is to begin with, and what there still is under anything that is only what people have heard.
        if (h.at === null || t < h.at || h.how === 'told') expect([h.id, h.how, cloth]).toEqual([h.id, h.how, true]);
        else if (t > h.at + 5) expect([h.id, h.how, cloth]).toEqual([h.id, h.how, false]);
        if (t === 1e6) seen.set(h.id, h.how ?? 'nobody');
      }
    });
    const how = [...seen.values()];
    expect(seen.size).toBe(7);
    if (keeps === 'none') expect(how).not.toContain('told');
    else if (keeps === 'all') expect(new Set(how)).toEqual(new Set(['told']));
    else expect([how.includes('told'), how.includes('known')]).toEqual([true, true]);
    // And nobody has stood themselves where whoever is watching has to go out again backwards.
    const there = [...w.heroes, ...(w.rival ? [w.rival] : []), ...(w.first?.souls.filter((s) => s.act !== 'gone') ?? [])];
    for (const [i, [b]] of WAY_OUT.entries()) {
      const a = WAY_OUT[i - 1]?.[0];
      if (a) for (const { pos } of there) expect(fromLine(pos, a, b)).toBeGreaterThan(1.2);
    }
  }
  // Nobody that had it from somebody else says the same thing as anybody who was told it.
  const [known, heard] = [Object.values(KNOWS), Object.values(HEARD)].map((l) => (l as readonly (readonly [string, string])[]).map((q) => q[1]));
  for (const t of known ?? []) expect(heard).not.toContain(t);
}, 60_000);

test('there is somebody up there humming; and it is or it isn’t her; and she stops, and then it is hung, and then it is rung', () => {
  for (const [keeps, how] of [['none', 'known'], ['all', 'told']] as const) {
    const acts: string[] = [];
    const says: string[] = [];
    up({ keeps }, (w, events) => {
      for (const e of events) {
        if (e.type === 'cost' && ['hums', 'stops', 'hangs', 'rings'].includes(e.act)) acts.push(e.act === 'hums' ? `hums ${e.part}` : e.act);
        if (e.type === 'say' && e.who === w.first?.souls.find((s) => s.key === 'marl')?.id) says.push(e.text);
      }
    }, false, 14);
    expect(acts).toEqual([`hums ${how}`, 'stops', 'hangs', 'rings']);
    expect(says).toEqual([...MARL[how]]);
  }
}, 60_000);

test('of everything there is to be heard in all of that, there is only the one bell; and there is nothing after it', () => {
  const calls: string[] = [];
  const quiet = new Proxy({ scene: 'city' } as Record<string, unknown>, { get: (t, k) => (k in t ? t[k as string] : () => undefined) });
  const ears = new Proxy({ band: quiet, playing: true } as Record<string, unknown>, {
    get: (t, k) => {
      if (k === 'now') return clock;
      if (k in t) return t[k as string];
      return (...a: unknown[]) => {
        calls.push(`${String(k)} ${String(a[0])}`);
        return k === 'spot' ? { gain: 1, pan: 0, low: 9000, d: 1 } : () => undefined;
      };
    },
  });
  let clock = 0;
  let after = 0;
  const heard = new CitySounds(ears as unknown as Ears);
  heard.again();
  up({ keeps: 'none' }, (w, events) => {
    clock += 1 / 60;
    for (const e of events) heard.event(w, e);
    if (!heard.rung) heard.update(w, 1);
    const bells = calls.filter((c) => c.startsWith('toll') || c.includes('bell'));
    expect(bells.length).toBe(cost(w).hands?.rang === null ? 0 : 1);
    if (cost(w).hands?.rang === null) after = calls.length;
  }, false, 9);
  expect(after).toBeGreaterThan(20);
  expect(calls.slice(after).filter((c) => !c.startsWith('spot'))).toEqual(['toll 0.3']);
}, 60_000);

test('nobody gets up off the stool they were given by the fire, whatever they make of anything', () => {
  const w = open('at=chair&said=bull:3:sweet,river&off=head,feet&seed=3&stays=1');
  const h = w.heroes[0]!;
  const mind = new Goer();
  for (let i = 0; i < 60 * 60 && !(cost(w).company && cost(w).part === 'talk'); i++) step(w, [mind.play(w, h, 1 / 60)]);
  expect([cost(w).part, h.state]).toEqual(['talk', 'sit']);
  const from = { ...h.pos };
  const found = new Set<string>();
  for (let i = 0; i < 60 * 30 && cost(w).part === 'talk'; i++) {
    // Every way there is of leaning, for as long as it takes and a bit; and every button there is as well.
    const way = [[0, 1], [0, -1], [-1, 0], [1, 0]][Math.floor(i / 90) % 4] as [number, number];
    const held = i % 90 < 66;
    const given: Intent = { ...idle(h.view), mx: held ? way[0] : 0, my: held ? way[1] : 0, jump: i % 41 === 7, strike: i % 53 === 9, dodge: i % 67 === 3 };
    step(w, [given]);
    if (cost(w).part !== 'talk') break;
    expect([h.state, flat(h.pos, from) < 0.01]).toEqual(['sit', true]);
    if (h.mien) found.add(h.mien.how);
  }
  expect(found.size).toBeGreaterThan(1);
});
