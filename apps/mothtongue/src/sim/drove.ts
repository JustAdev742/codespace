// The bottom of the hill, on the far side of it. The drovers have always had a fire here on the night before the gate
// opens. You can see straight up to Hem from there, and how many windows there are lit in it.
//
// It is the same Fire as the boatmen's, with one thing more to do at it: whatever they are saying about her, she can
// put her thumb over her shoulder. It wasn't her. It was them.

import { THATS_HER, HOSTS } from './words/camp.ts';
import { takeSeats, type Before, type Camp } from './camp.ts';
import { lampAt, soul, stepSoul, type Country } from './country.ts';
import { can, meets } from './firsthand.ts';
import { RING, gatherRound, hearth, sitHim, upright, type Sitter } from './fire.ts';
import { emit, say, setState } from './harm.ts';
import { stepHem } from './hem.ts';
import { taleOfThePass } from './legend.ts';
import { makePell } from './pell.ts';
import { idOf, makeSoul, milesOf, type Stop } from './souls.ts';
import { fameOf, ledger } from './talk.ts';
import type { Solid, World } from './types.ts';
import { clamp, flat } from './vec.ts';
import type { Upland } from './gap.ts';
import { FEWER, MORE, OWNS } from './words/drove.ts';
import { FROM_THE_HIP } from './words/visit.ts';

/** Where it is: in the one place on that road you could see it from. */
export const DROVERS: readonly Stop[] = [{ key: 'yarrow', to: null, habit: 'forget', lamp: 'fire', at: 34.8, off: -4.3, light: [0.95, 0.55, 0.35], faces: 1.21 }];

/** Who has stopped there for the night. It is his fire, so he goes first, and loses the end of it; and then whoever is next to him. */
const DOWN_THERE: readonly (readonly Sitter[])[] = [
  ['yarrow', 'quill', 'fell', 'dag'],
  ['yarrow', 'fell', 'quill', 'mab'],
  ['yarrow', 'dag', 'mab', 'quill'],
  ['yarrow', 'mab', 'dag', 'fell'],
];
export const downThere = (world: World): readonly Sitter[] => DOWN_THERE[world.seed % DOWN_THERE.length] as readonly Sitter[];

const upOf = (world: World): Upland => world.upland as Upland;

/** How many of the five there is somebody sitting behind. */
export const windowsOf = (share: number): number => clamp(Math.round(5.6 * clamp((share - 0.7) / 2.6, 0, 1)), 0, 5);

/** They are there already, on any evening she comes over the top. */
export function lightIt(world: World, before: Before): void {
  const c = world.country as Country;
  c.stops = DROVERS;
  c.lamps = [{ stop: 0, kind: 'fire', pos: lampAt(0, DROVERS), lit: true, t: 99 }];
  world.pell = makePell(before.practice, before.knows);
  const who = downThere(world);
  c.souls.push(...who.map((k) => makeSoul(k, { x: 0, z: 0, yaw: 0, seat: 0 })));
  gatherRound(world, who.slice(0, 2), who.slice(2));
}

/** Nobody walks through a fire. */
export function solidsOfDrove(): Solid[] {
  const l = lampAt(0, DROVERS);
  return [{ id: 'drovefire', x: l.x, z: l.z, yaw: 0, hx: 0, hz: 0, r: 0.42, y0: l.y - 2, y1: l.y + 0.2, stand: false, blocks: false, breaks: false, low: false }];
}

/** She is on her way down to it. */
export function stepDrove(world: World, dt: number): void {
  const up = upOf(world);
  if (up.far < 0.74) return;
  const f = hearth(world);
  const h = world.heroes.reduce((a, b) => (flat(b.pos, f) < flat(a.pos, f) ? b : a));
  const d = flat(h.pos, f);
  for (const k of downThere(world)) {
    const s = soul(world, k);
    s.eyes = d < 9 ? { x: h.pos.x, y: h.pos.y + 1.2, z: h.pos.z } : null;
    stepSoul(world, s, dt);
  }
  const tup = soul(world, 'tup');
  if (!up.hailed.includes('tup')) {
    // He came down the short way. He always does.
    up.hailed.push('tup');
    sitHim(world, tup.id);
  }
  tup.eyes = d < 9 ? { x: h.pos.x, y: h.pos.y + 1.2, z: h.pos.z } : null;
  if (d < 11 && !up.hailed.includes('sit')) {
    up.hailed.push('sit');
    say(world, idOf('yarrow'), HOSTS['yarrow']?.sit as string, 'shout');
  }
  if (d < 6.5 && !up.hailed.includes('her')) {
    up.hailed.push('her');
    say(world, tup.id, THATS_HER, 'mutter');
  }
  if (d < 3.3) sitsDown(world);
}

/** Whatever she was in the middle of, up there, she isn't now. */
export function sitsDown(world: World): void {
  const c = world.country as Country;
  const up = upOf(world);
  const who = downThere(world);
  for (const p of world.people) setState(p, 'gone');
  for (const l of up.loads) l.mode = 'lies';
  for (const h of world.heroes) Object.assign(h, { cry: null, curse: null, second: null, ring: null, arms: null, size: 1, knots: [], frames: [], deep: 0, said: [] });
  c.tales = world.heroes.map((h) => taleOfThePass(world, h.id, up.answer ?? 'alone', up.by));
  c.tale = c.tales[0] ?? null;
  c.told = [0];
  up.windows = windowsOf(up.talk.hem);
  c.camp = {
    ...up.before,
    ...upright(),
    part: 'walk',
    t: 0,
    beats: [],
    n: 0,
    asking: false,
    coat: null,
    miles: milesOf(DROVERS[0] as Stop),
    seat: hearth(world).at(...RING.him),
    men: [],
    host: 'yarrow',
    hill: true,
    tellers: who.slice(0, 2),
    round: [...who],
    saw: idOf('tup'),
    tales: c.tales,
    fire: null,
    slept: false,
    said: 0,
    once: ['sit', 'her'],
  };
  takeSeats(world);
}

/**
 * What is said down here is said instead of something else. There is only so much of it to go round; and from this side
 * of the fire you can see who is going without.
 */
export function overTheHill(world: World, dt: number): void {
  const up = upOf(world);
  const c = (world.country as Country).camp;
  const f = c?.fire;
  if (f && (c.part === 'fire' || c.part === 'sleep')) {
    if (f.stage !== 'sit') up.fame = Math.max(...[...f.done, f.tale].map((t) => fameOf(t.details)));
    up.hem.stories = [...up.hem.stories.filter((s) => s.how === 'seen'), ...f.sent.map((d) => ({ what: d.thing, who: OWNS[d.thing], how: 'given' as const }))];
  }
  up.talk = ledger(up.answer, up.fame, up.hem.stories.length);
  if (f?.stage === 'rest' && f.linger === 0) {
    const n = windowsOf(up.talk.hem);
    if (n !== up.windows) {
      const text = n < up.windows ? FEWER[n] : MORE[n];
      f.linger = 3.1;
      f.lines.push({ at: f.t + 0.35, who: idOf(c?.host ?? 'yarrow'), text: text as string, how: 'talk' });
      emit(world, { type: 'hem', act: n < up.windows ? 'fewer' : 'more', n });
      up.windows = n;
      // They have all come out to see what everybody else has come out for.
      if (n >= 4)
        for (const [k, act] of [['rushen', 'tell'], ['nettle', 'cheer'], ['colley', 'cheer'], ['bede', 'tell']] as const) {
          const s = soul(world, k);
          if (s && s.act !== 'gone') s.act = act;
        }
    }
  }
  stepHem(world, dt);
}

/** First thing in the morning. He has been looking at what she has got on her back, and at how she carries it. */
export function shepherd(world: World, dt: number): void {
  const s = upOf(world).swing;
  const c = (world.country as Country).camp as Camp;
  if (c.part !== 'up' || (world.fair && world.fair.part !== 'road') || !c.round.includes('yarrow')) return;
  const y = soul(world, 'yarrow');
  const h = world.heroes.reduce((a, b) => (flat(b.pos, y.pos) < flat(a.pos, y.pos) ? b : a));
  if (y.act === 'sleep' && c.t > 1.3) Object.assign(y, { act: 'sit', st: 0 });
  if (y.act !== 'sleep') y.eyes = flat(h.pos, y.pos) < 10 ? h.pos : null;
  s.t += dt;
  const began = h.state === 'strike' && !s.on;
  s.on = h.state === 'strike';
  if (s.due !== null) {
    if (world.t < s.due) return;
    s.due = null;
    s.t = 0;
    y.hush = 0;
    say(world, y.id, FROM_THE_HIP[s.n - 1] as string, flat(h.pos, y.pos) > 5 ? 'shout' : 'talk');
    if (s.n === 3) meets(world, h, y, 'crook');
    return;
  }
  if (can(h, 'crook') || s.n > 2) return;
  if (s.n === 0) {
    // Before she has got as far as the road.
    if (c.t > 2.2 && y.hush <= 0 && flat(h.pos, y.pos) < 11) Object.assign(s, { n: 1, due: world.t });
  } else if (began && flat(h.pos, y.pos) < 15 && s.t > (s.n === 1 ? 0.4 : 2.6)) {
    // Once, to see what she does; and again, with that in mind.
    s.n++;
    s.due = world.t + 0.5;
  }
}
