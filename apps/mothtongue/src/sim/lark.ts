// Jessamy Lark, who was Third Sheep for eleven years, and has been her since Tuesday. They stand on the same marks, and
// are mistaken for the same things by the same people, by the same rules; all that is different is that nobody is
// playing them. They never know anything she couldn't: only where the knots are, and who is looking.


import { onStage, STAGE } from './fairground.ts';
import type { CryId, Hero, Intent, World } from './types.ts';
import { SQUARE, inTown, toTown } from './valley.ts';
import { clamp, flat, forward, wrap, yawTo } from './vec.ts';

export interface Lark {
  mode: 'strut' | 'go' | 'pose' | 'spoil' | 'back';
  t: number;
  to: { x: number; z: number } | null;
  /** What they are on their way to be. */
  as: CryId | null;
  knot: number | null;
  /** When they are next ready to do something about it. */
  next: number;
  /** When they could next bring themselves to get in the way. */
  spoil: number;
  /** So many of them since the curtain went up. */
  turns: number;
}
export const freshLark = (): Lark => ({ mode: 'strut', t: 0, to: null, as: null, knot: null, next: 0, spoil: 0, turns: 0 });

/** How long they need between one triumph and the next, when it is going well, and when it isn't. */
const REST = { ahead: 10.5, level: 8.6, behind: 6.6 } as const;
/** How near she has to be to something of theirs before they mind. */
const MINDS = 2.1;
const CROSSES = 5;

const stay = (): Intent => ({ mx: 0, my: 0, view: 0, jump: false, dodge: false, strike: false, ring: false, glimpse: false });
/** That way, at this much of a run. */
function towards(h: Hero, to: { x: number; z: number }, much = 1): Intent {
  const d = flat(h.pos, to);
  const i = stay();
  if (d < 0.05) return i;
  const k = much * Math.min(1, d / 0.5);
  i.mx = (-(to.x - h.pos.x) / d) * k;
  i.my = ((to.z - h.pos.z) / d) * k;
  return i;
}

/** Up and down in front of them all, and never with their back to them for long. */
function strut(world: World, l: Lark, h: Hero): Intent {
  if (!l.to || l.t > 3.4 || (flat(h.pos, l.to) < 0.3 && l.t > 1.9)) {
    const now = toTown(h.pos.x, h.pos.z).u;
    const u = clamp(now > 0 ? world.rng.range(-3.2, -0.6) : world.rng.range(0.6, 3.2), -3.4, 3.4);
    l.to = inTown(u, STAGE.v0 - world.rng.range(0.9, 1.9));
    l.t = 0;
  }
  return flat(h.pos, l.to) < 0.3 ? stay() : towards(h, l.to, 0.42);
}

/** What they do for the next sixtieth of a second. */
export function thinks(world: World, l: Lark, h: Hero, share: number, dt: number): Intent {
  l.t += dt;
  const foes = world.heroes.filter((q) => onStage(q.pos));
  const her = [...foes].sort((a, b) => flat(a.pos, h.pos) - flat(b.pos, h.pos))[0] ?? null;
  if (h.pos.y < SQUARE + STAGE.high - 0.4) {
    // Round to the steps, with as much dignity as there is time for.
    const { u, v } = toTown(h.pos.x, h.pos.z);
    l.mode = 'back';
    return Math.abs(u) > 0.7 && v < -7.4 ? towards(h, inTown(u * 0.4, -7.2)) : towards(h, inTown(0, v > -7.6 ? -8.2 : -10.2));
  }
  if (l.mode === 'back') Object.assign(l, { mode: 'strut', t: 0, to: null });
  if (h.state === 'ring') {
    l.mode = 'pose';
    return stay();
  }
  if (l.mode === 'pose') {
    // It was a success, or it wasn't.
    Object.assign(l, { mode: 'strut', t: 0, to: null, knot: null, next: world.t + (share >= 0.6 ? REST.ahead : share >= 0.4 ? REST.level : REST.behind) });
  }

  // She is about to have one of theirs.
  if (her && !her.cry && l.mode !== 'go' && world.t > l.spoil && flat(her.pos, h.pos) < CROSSES && her.knots.some((k) => flat(k.pos, her.pos) < MINDS) && Math.hypot(her.vel.x, her.vel.z) > 1.5) {
    Object.assign(l, { mode: 'spoil', t: 0, spoil: world.t + 13 });
  }
  if (l.mode === 'spoil') {
    if (!her || l.t > 1.5 || h.state === 'strike' || h.state === 'cast') {
      Object.assign(l, { mode: 'strut', t: 0, to: null });
      return stay();
    }
    const i = towards(h, her.pos);
    if (flat(her.pos, h.pos) < 1.9) i.strike = !h.held.strike;
    return i;
  }

  // Whatever they are just now, they will want everybody to have seen it.
  if (h.cry && her && h.state === 'move' && world.t - h.cry.since > 1.2 && l.turns % 2 === 1 && flat(her.pos, h.pos) < 4.2 && world.t > l.spoil) {
    l.spoil = world.t + 12;
    const i = towards(h, her.pos, 0.3);
    i.strike = !h.held.strike;
    return i;
  }
  if (l.mode === 'strut' && world.t > l.next && !h.cry && world.t > h.shy) {
    const free = h.knots.filter((k) => k.age > 0.3 && onStage(k.pos) && !foes.some((q) => flat(q.pos, k.pos) < 1.5));
    const best = free.sort((a, b) => flat(a.pos, h.pos) - flat(b.pos, h.pos) || a.id - b.id)[l.turns % Math.max(1, Math.min(2, free.length))];
    if (best) Object.assign(l, { mode: 'go', t: 0, to: { x: best.pos.x, z: best.pos.z }, knot: best.id, as: best.cry, turns: l.turns + 1 });
  }
  if (l.mode === 'go') {
    const k = h.knots.find((q) => q.id === l.knot) ?? h.knots.find((q) => q.cry === l.as);
    if (!k || l.t > 3.6) {
      Object.assign(l, { mode: 'strut', t: 0, to: null, next: world.t + 1.4 });
      return stay();
    }
    const i = towards(h, k.pos, 0.86);
    if (flat(k.pos, h.pos) < 0.7) i.ring = !h.held.ring;
    return i;
  }
  return strut(world, l, h);
}

/** Whether there is anybody they would be hitting if they hit out now. */
export const facing = (h: Hero, p: { x: number; z: number }, reach: number, arc: number): boolean =>
  flat(p, h.pos) < 0.6 || (flat(p, h.pos) < reach && Math.abs(wrap(yawTo(h.pos, p) - h.aim)) < arc);
export const ahead = (h: Hero, by: number): { x: number; z: number } => ({ x: h.pos.x + forward(h.yaw).x * by, z: h.pos.z + forward(h.yaw).z * by });
