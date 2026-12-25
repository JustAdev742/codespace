// Three houses at the back of a giant. Whether they are there tomorrow is a matter of arithmetic, and so far
// nobody has told them.

import { send, soul, stepSoul, type Country } from './country.ts';
import { glimpse } from './glimpse.ts';
import { emit, say } from './harm.ts';
import { eyeOf } from './knots.ts';
import { idOf, type HillKey, type Soul } from './souls.ts';
import { litBy, type Lit } from './talk.ts';
import type { ThingId } from './tale.ts';
import type { Eyes, Hero, World } from './types.ts';
import { FOLD, HEM, TRACK, gap, gapYaw, inGap } from './upland.ts';
import { approach, clamp, flat, lerp, turn, yawTo, type Vec3 } from './vec.ts';
import type { Upland } from './gap.ts';
import * as W from './words/hem.ts';

export interface Told {
  what: ThingId;
  /** Who it is about now. */
  who: HillKey;
  /** Whether it was shouted there, or given to them by whoever it had been about. */
  how: 'seen' | 'given';
}

export interface Hem {
  /** What has ever happened there. */
  stories: Told[];
  /** How bright it is, from nought to one; and what that is called. */
  glow: number;
  lit: Lit;
  /** How far out the linen has come. */
  edge: number;
  /** What they have each said, and whether anybody has been met. */
  spoke: Record<string, number>;
  met: boolean;
  quiet: number;
  later: { at: number; who: HillKey; text: string; how: 'shout' | 'talk' | 'mutter' }[];
  /** The old man: which way he is walking, how long he has stood at the end of it, and when he had wings. */
  bede: { way: 1 | -1; rest: number; s: number; up: number | null; woke: boolean };
  /** The two on the edge: how far along it they are. */
  walk: { i: number; way: 1 | -1; said: number; asked: number; next: number };
}

export const freshHem = (): Hem => ({
  stories: [],
  glow: 1,
  lit: 'lit',
  edge: 27,
  spoke: {},
  met: false,
  quiet: 0,
  later: [],
  bede: { way: 1, rest: 0, s: 38, up: null, woke: false },
  walk: { i: 60, way: 1, said: 0, asked: 0, next: 2 },
});
const upOf = (world: World): Upland => world.upland as Upland;
const nth = <T>(pool: readonly T[], n: number): T => pool[((n % pool.length) + pool.length) % pool.length] as T;

/** How long he has them for. It is as long as anybody does. */
export const ALOFT = 9;
/** How near somebody has to be to have anybody look up. */
const HEARD = 24;

/** Three people who would say so if they saw it. */
const LOOKING: readonly HillKey[] = ['rushen', 'colley', 'nettle'];
const eyesOf = (s: Soul): Eyes => ({ id: s.id, name: s.name, pos: s.pos, yaw: s.yaw });
/** Whoever would take him for something, from where they are. He is up on the wall, so there is only the one thing it could be. */
export function whoSeesHim(world: World): Soul | null {
  const b = soul(world, 'bede');
  const moon = world.props.filter((p) => p.shape === 'sky');
  let best: Soul | null = null;
  let most = 0;
  for (const key of LOOKING) {
    const s = soul(world, key);
    if (s.act === 'gone' || Math.abs(inGap(s.pos).s - HEM.green.s) > 14) continue;
    const seen = glimpse(eyeOf(eyesOf(s)), b.pos, { props: moon, solids: world.solids })[0];
    if (seen && seen.slack > most) [best, most] = [s, seen.slack];
  }
  return best;
}

function speak(world: World, who: HillKey, text: string, how: 'shout' | 'talk' | 'mutter' = 'talk'): void {
  say(world, idOf(who), text, how);
  upOf(world).hem.quiet = 1.3 + text.length * 0.045;
}

/** She has rung it. They look at her; and then they look at what is behind her. */
export function rungInHem(world: World, h: Hero): void {
  const hem = upOf(world).hem;
  const b = soul(world, 'bede');
  if (flat(h.pos, b.pos) > HEARD || Math.abs(inGap(h.pos).s - HEM.green.s) > 20) return;
  for (const key of LOOKING) {
    const s = soul(world, key);
    if (s.act === 'gone' || s.to) continue;
    s.eyes = { x: b.pos.x, y: b.pos.y + 1.4, z: b.pos.z };
    s.act = 'gape';
    s.st = 0;
  }
  const by = hem.bede.up === null ? whoSeesHim(world) : null;
  if (!by) {
    if (hem.bede.up === null && hem.quiet <= 0) speak(world, 'rushen', nth(W.ONLY_BEDE, hem.spoke['only'] ?? 0));
    hem.spoke['only'] = (hem.spoke['only'] ?? 0) + 1;
    return;
  }
  hem.bede.up = world.t;
  hem.stories.push({ what: 'wings', who: 'bede', how: 'seen' });
  hem.later = W.AND_THEN.map(([wait, who, text]) => ({ at: world.t + 0.5 + wait, who, text, how: who === 'bede' ? 'talk' : wait < 6 ? 'shout' : 'talk' }));
  say(world, by.id, W.BEDES_GOT, 'shout');
  emit(world, { type: 'hem', act: 'wings', n: by.id });
}

/** Up one way and down the other, asleep. */
function pace(world: World, dt: number): void {
  const hem = upOf(world).hem;
  const b = hem.bede;
  const s = soul(world, 'bede');
  const top = (world.solids.find((q) => q.id === 'foldfront')?.y1 ?? 1) as number;
  const up = b.up !== null && world.t - b.up < ALOFT ? Math.sin(Math.PI * clamp((world.t - b.up) / ALOFT, 0, 1)) : 0;
  const pace = b.up !== null && world.t - b.up < ALOFT ? 0 : 0.52;
  if (b.rest > 0) b.rest -= dt;
  else {
    b.s += b.way * pace * dt;
    if (b.s > FOLD.s1 - 0.7 || b.s < FOLD.s0 + 0.7) {
      b.s = clamp(b.s, FOLD.s0 + 0.7, FOLD.s1 - 0.7);
      b.way = b.way === 1 ? -1 : 1;
      b.rest = 1.6;
    }
  }
  const at = gap(b.s, FOLD.q);
  s.pos = { x: at.x, y: top + 0.55 * up, z: at.z };
  s.yaw = turn(s.yaw, gapYaw(b.way === 1 ? 0 : Math.PI), 2.4 * dt);
  s.act = b.up !== null && world.t - b.up < ALOFT + 1.5 ? 'gape' : 'walk';
  s.st += dt;
  s.hush = Math.max(0, s.hush - dt);
}

/** The two of them, along the edge of it, wherever the edge is. */
function menders(world: World, dt: number): void {
  const up = upOf(world);
  const { walk } = up.hem;
  const [a, b] = [soul(world, 'hask'), soul(world, 'ivy')];
  if (a.act === 'gone') return;
  const h = world.heroes.reduce((p, q) => (flat(p.pos, a.pos) < flat(q.pos, a.pos) ? p : q));
  const near = flat(h.pos, a.pos);
  const stop = near < 3.6 && (walk.asked < W.WHERE_FROM.length || walk.asked === 0);
  const [lo, hi] = [58, 74];
  if (!stop) {
    walk.i += walk.way * dt * 0.62;
    if (walk.i > hi || walk.i < lo) {
      walk.i = clamp(walk.i, lo, hi);
      walk.way = walk.way === 1 ? -1 : 1;
    }
  }
  [a, b].forEach((s, n) => {
    const i = clamp(walk.i - walk.way * n * 0.75, 0, TRACK.length - 1.01);
    const [p, q] = [TRACK[Math.floor(i)] as { x: number; z: number }, TRACK[Math.floor(i) + 1] as { x: number; z: number }];
    const k = i - Math.floor(i);
    const l = Math.hypot(q.x - p.x, q.z - p.z) || 1;
    // On the side where there is nothing.
    const out = 3.1;
    const to = { x: lerp(p.x, q.x, k) + ((p.z - q.z) / l) * -out, z: lerp(p.z, q.z, k) + ((q.x - p.x) / l) * -out };
    const go = Math.min(1, 6 * dt);
    const moved = flat(s.pos, to);
    s.pos.x += (to.x - s.pos.x) * go;
    s.pos.z += (to.z - s.pos.z) * go;
    s.pos.y = world.ground(s.pos.x, s.pos.z);
    s.act = stop ? 'stand' : 'walk';
    s.st += dt;
    s.hush = Math.max(0, s.hush - dt);
    s.eyes = near < 9 ? { x: h.pos.x, y: h.pos.y + 1.45, z: h.pos.z } : null;
    if (stop) s.yaw = turn(s.yaw, yawTo(s.pos, h.pos), 5 * dt);
    else if (moved > 0.02) s.yaw = turn(s.yaw, Math.atan2(q.x - p.x, q.z - p.z) + (walk.way === 1 ? 0 : Math.PI), 4 * dt);
  });
  walk.next -= dt;
  if (walk.next > 0 || near > 26 || up.hem.quiet > 0) return;
  if (near < 4.6 && walk.said > 1) {
    const it = W.WHERE_FROM[walk.asked];
    if (it) {
      walk.asked++;
      speak(world, it[0], it[1]);
      walk.next = 2.2;
      return;
    }
  }
  const n = walk.said++;
  const round = n % (W.RECITED.length + W.MISSING.length);
  if (round === 0) speak(world, 'hask', W.RECITED[0] as string);
  else if (round <= W.MISSING.length) {
    const [who, text] = W.MISSING[round - 1] as readonly ['hask' | 'ivy', string];
    speak(world, who, text);
  } else speak(world, round % 2 ? 'ivy' : 'hask', W.RECITED[round - W.MISSING.length] as string);
  if (walk.asked >= W.WHERE_FROM.length && near < 5 && n % 4 === 3) speak(world, 'ivy', nth(W.MENDERS_AFTER, Math.floor(n / 4)));
  walk.next = round <= W.MISSING.length ? 2.6 : 1.7;
}

function chatter(world: World): void {
  const up = upOf(world);
  const { hem } = up;
  if (hem.quiet > 0 || up.scene) return;
  const [r, c] = [soul(world, 'rushen'), soul(world, 'colley')];
  const near = (s: Soul): number => Math.min(...world.heroes.map((h) => flat(h.pos, s.pos)));
  const first = W.FIRST[up.answer ?? 'alone'];
  const n = hem.spoke['first'] ?? 0;
  if (n < first.length) {
    if (Math.min(near(r), near(c)) > (n === 0 ? 9.5 : 15)) return;
    const [who, text] = first[n] as readonly [HillKey, string];
    hem.spoke['first'] = n + 1;
    speak(world, who, text, n === 0 ? 'shout' : 'talk');
    return;
  }
  // Somebody has got to say it, or nobody would ever think of it.
  const kid = soul(world, 'nettle');
  const girl = Math.abs(inGap(kid.pos).s - HEM.green.s) < 12 && kid.act !== 'gone';
  if (hem.bede.up === null && (hem.spoke['like'] ?? 0) < W.LOOKS_LIKE.length && whoSeesHim(world) && world.heroes.some((h) => flat(h.pos, r.pos) < 16)) {
    const i = hem.spoke['like'] ?? 0;
    hem.spoke['like'] = i + 1;
    speak(world, girl ? 'nettle' : i === 0 ? 'rushen' : 'colley', nth(W.LOOKS_LIKE, girl ? i : i % 2));
    hem.quiet += 6;
    return;
  }
  for (const key of ['rushen', 'colley', 'nettle'] as const) {
    const s = soul(world, key);
    if (s.act === 'gone' || s.hush > 0 || near(s) > 3.7 || (key === 'nettle' && !girl)) continue;
    const pool = (hem.lit === 'lit' ? W.LIT : W.PALE)[key];
    const k = `${key}:${hem.lit}`;
    const said = hem.spoke[k] ?? 0;
    if (said >= pool.length) continue;
    hem.spoke[k] = said + 1;
    const text = pool[said] as string;
    speak(world, key, text, 'talk');
    // It isn't that they have stopped. It is that there isn't any more of it.
    if (hem.lit !== 'lit' && /…$/.test(text)) s.act = 'lost';
    return;
  }
  const b = soul(world, 'bede');
  if (hem.bede.up === null && b.hush <= 0 && near(b) < 12) {
    const i = hem.spoke['bede'] ?? 0;
    hem.spoke['bede'] = i + 1;
    say(world, b.id, nth(W.COUNTING, i), 'mutter');
    b.hush = 5.4;
  }
}

export function stepHem(world: World, dt: number): void {
  const up = upOf(world);
  const { hem } = up;
  const share = up.talk.hem;
  const was = hem.lit;
  hem.lit = litBy(share);
  // It takes a while for a place to notice that nobody has mentioned it.
  // Nobody has ever caught one going out, except from the bottom of the hill.
  if (world.phase === 'fire') hem.glow = approach(hem.glow, Math.min(1, (world.upland as Upland).windows / 5.6), dt * 0.55);
  else hem.glow = approach(hem.glow, clamp((share - 0.7) / 2.6, 0, 1), dt * 0.09);
  // As long as it is evening, it only gets as far as the end of the green.
  // Said round a fire, it is all much quicker.
  hem.edge = approach(hem.edge, lerp(42, 27, clamp((share - 1.2) / 2.3, 0, 1)), dt * (world.phase === 'fire' ? 3.4 : 0.8));
  if (hem.lit !== was) emit(world, { type: 'hem', act: hem.lit });
  hem.quiet = Math.max(0, hem.quiet - dt);
  for (const l of [...hem.later]) {
    if (world.t < l.at) continue;
    hem.later.splice(hem.later.indexOf(l), 1);
    speak(world, l.who, l.text, l.how);
  }
  pace(world, dt);
  for (const key of ['rushen', 'colley'] as const) {
    const s = soul(world, key);
    if (s.act === 'gape' && s.st > (hem.bede.up !== null && world.t - hem.bede.up < ALOFT ? ALOFT : 1.6)) {
      s.act = 'stand';
      s.st = 0;
    } else if (s.act === 'lost' && s.st > 3.4) {
      s.act = 'stand';
      s.st = 0;
    }
    if (s.act !== 'gape') {
      const h = world.heroes.reduce((p, q) => (flat(p.pos, s.pos) < flat(q.pos, s.pos) ? p : q));
      s.eyes = flat(h.pos, s.pos) < 10 ? { x: h.pos.x, y: h.pos.y + 1.45, z: h.pos.z } : null;
    }
    stepSoul(world, s, dt);
  }
  menders(world, dt);
  const by = hem.bede.up === null && world.heroes.some((h) => flat(h.pos, gap(HEM.green.s, HEM.green.q)) < 17) ? whoSeesHim(world) : null;
  const b = soul(world, 'bede');
  up.frames = [...up.frames.filter((f) => f.id !== 'bede'), ...(by ? [{ id: 'bede' as const, pos: { ...b.pos } as Vec3, witness: by.id, now: world.heroes.some((h) => flat(h.pos, b.pos) < HEARD) }] : [])];
  if (hem.later.length === 0) chatter(world);
  void (world.country as Country);
  void send;
}
