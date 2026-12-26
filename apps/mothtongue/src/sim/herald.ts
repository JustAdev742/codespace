// The Herald: the truth, loudly. Bored, correct, and no use to anybody.

import { believers, doubt } from './belief.ts';
import { emit, outOfIt, say, setState, standing } from './harm.ts';
import { nearestHero } from './people.ts';
import { HERALD_ENTER, HERALD_LEAVES, HORN_HUNT, KICK_IT, PEDANT, PEDANT_REPLY, PYM, TRUTH, TRUTH_OF } from './lines.ts';
import { makePerson } from './bonfire.ts';
import { flat, forward, turn, wrap, yawTo } from './vec.ts';
import { clear } from './solids.ts';
import type { Hero, Person, World } from './types.ts';

const INHALE = 0.75;
const PROCLAIM = 3;

export function sendForHerald(world: World): void {
  if (world.t < world.heraldDue || world.people.some((p) => p.kind === 'herald')) return;
  if (world.phase !== 'fight' || standing(world).length < 2) return;
  world.heraldDue = Infinity;
  const p = makePerson(PYM, 'herald', world.gate.x, world.gate.z);
  setState(p, 'enter');
  world.people.push(p);
  emit(world, { type: 'herald', act: 'enter' });
  say(world, p.id, HERALD_ENTER[0] ?? null, 'shout');
}

function speakTruth(world: World, p: Person, h: Hero): void {
  const cry = h.cry;
  if (!cry) return;
  const first = TRUTH[0] as string;
  let line: string;
  if (!world.used.has(first)) line = first;
  else if (!world.used.has(TRUTH_OF[cry.id])) line = TRUTH_OF[cry.id];
  else line = TRUTH.find((l) => !world.used.has(l)) ?? first;
  world.used.add(line);
  say(world, p.id, line, 'shout');
  if (line === first) p.landed = true; // Somebody is going to correct him.
}

/** Has somebody kick over the light she is running for. He has seen a play before. */
function giveOrders(world: World, p: Person, h: Hero): void {
  if (p.hush > 0 || h.cry) return;
  for (const k of h.knots) {
    const q = world.props.find((r) => r.id === k.prop);
    if (!q?.on || !q.topples || q.shape === 'sky') continue;
    const d = flat(k.pos, h.pos);
    const heading = Math.hypot(h.vel.x, h.vel.z) > 2 && Math.abs(wrap(Math.atan2(h.vel.x, h.vel.z) - yawTo(h.pos, k.pos))) < 0.5;
    if (d < 3 || d > 11 || !heading) continue;
    const near = standing(world)
      .filter((r) => r.state === 'watch' && !r.belief && flat(r.pos, q) < 9)
      .sort((a, b) => flat(a.pos, q) - flat(b.pos, q))[0];
    if (!near) continue;
    near.errand = q.id;
    setState(near, 'errand');
    const line = KICK_IT.find((l) => !world.used.has(l)) ?? (KICK_IT[0] as string);
    world.used.add(line);
    say(world, p.id, line, 'shout');
    p.hush = 14;
    return;
  }
}

export function stepHerald(world: World, p: Person, dt: number): void {
  const h = nearestHero(world, p);
  const d = flat(p.pos, h.pos);
  const go = (yaw: number, v: number): void => {
    const f = forward(yaw);
    const n = Math.min(1, 9 * dt);
    p.vel.x += (f.x * v - p.vel.x) * n;
    p.vel.z += (f.z * v - p.vel.z) * n;
  };
  const look = (rate: number): void => {
    p.yaw = turn(p.yaw, yawTo(p.pos, h.pos), rate * dt);
  };
  const few = standing(world).length <= 1 || world.phase === 'last' || world.phase === 'word';
  if (few && !outOfIt(p) && p.state !== 'astonished') {
    setState(p, 'leave');
    p.hush = 0;
    emit(world, { type: 'herald', act: 'leave' });
    // Not a word. It has come down to the two of them, and somebody else is about to notice.
  }

  switch (p.state) {
    case 'enter':
    case 'stroll': {
      // He finds a place with a view and keeps his distance from everyone's elbows.
      look(5);
      const staring = h.state === 'ring' || h.knots.some((k) => k.pinned && k.witness === p.id);
      if (staring) go(p.yaw, 0);
      else if (d > 8.5) go(yawTo(p.pos, h.pos), p.state === 'enter' ? 2.6 : 2.3);
      else if (d < 5.2) go(yawTo(h.pos, p.pos), 2.2);
      else go(p.yaw, 0);
      if (p.state === 'enter' && d < 9) {
        setState(p, 'stroll', 0.6);
        if (p.hush <= 0) say(world, p.id, HERALD_ENTER[1] ?? null, 'talk');
      }
      if (!world.dull) giveOrders(world, p, h);
      if (p.st > p.hold && h.cry && h.cry.strength >= 2 && world.t - h.cry.since > 1.7) {
        setState(p, 'inhale', INHALE);
        emit(world, { type: 'herald', act: 'inhale' });
      }
      break;
    }
    case 'inhale':
      go(p.yaw, 0);
      look(6);
      if (!h.cry) setState(p, 'stroll', 0.5);
      else if (p.st >= p.hold) {
        setState(p, 'proclaim', PROCLAIM);
        p.settle = 0.1;
        emit(world, { type: 'herald', act: 'proclaim' });
        speakTruth(world, p, h);
      }
      break;
    case 'proclaim': {
      go(p.yaw, 0);
      look(4);
      // One at a time, from the front, they remember what a coat looks like.
      p.settle -= dt;
      if (p.settle <= 0 && h.cry) {
        const list = believers(world, h).sort((a, b) => flat(a.pos, p.pos) - flat(b.pos, p.pos));
        const n = list.length;
        const q = list[0];
        if (q) doubt(world, q, true);
        p.settle = Math.max(0.12, (PROCLAIM - p.st) / Math.max(1, n));
      }
      if (p.landed && p.st > 1.5) {
        p.landed = false;
        const near = standing(world)
          .filter((q) => !q.belief && q.hush <= 0)
          .sort((a, b) => flat(a.pos, p.pos) - flat(b.pos, p.pos))[0];
        if (near && !world.used.has(PEDANT)) {
          world.used.add(PEDANT);
          say(world, near.id, PEDANT, 'mutter');
          p.owes = PEDANT_REPLY;
        }
      }
      if (p.st >= p.hold || !h.cry) {
        setState(p, 'stroll', 2.5);
        if (p.owes) say(world, p.id, p.owes, 'shout');
        p.owes = null;
      }
      break;
    }
    case 'silenced': {
      const v = Math.hypot(p.vel.x, p.vel.z);
      const n = Math.max(0, v - 9 * dt) / (v || 1);
      p.vel.x *= n;
      p.vel.z *= n;
      if (p.st > 1.2) {
        // Bent double in the stubble, looking for it.
        const a = Math.sin(world.t * 0.9 + 2) * 2;
        go(yawTo(h.pos, p.pos) + a, 0.9);
        p.yaw = turn(p.yaw, yawTo(h.pos, p.pos) + a, 3 * dt);
        if (p.hush <= 0) {
          const line = HORN_HUNT.find((l) => !world.used.has(l));
          if (line) {
            world.used.add(line);
            say(world, p.id, line, 'mutter');
          }
        }
      }
      if (p.st >= p.hold) {
        if (p.knocks >= 3) {
          setState(p, 'leave');
          emit(world, { type: 'herald', act: 'leave' });
          say(world, p.id, world.rng.pick(HERALD_LEAVES), 'talk');
        } else {
          p.armed = true;
          setState(p, 'stroll', 0.8);
        }
      }
      break;
    }
    case 'astonished':
      go(p.yaw, 0);
      look(6);
      if (p.st > 1.2 && !h.cry) {
        setState(p, 'leave');
        emit(world, { type: 'herald', act: 'leave' });
        say(world, p.id, world.rng.pick(HERALD_LEAVES), 'talk');
      }
      break;
    case 'leave': {
      const g = world.gate;
      const past = Math.hypot(p.pos.x, p.pos.z) > world.radius - 1.4;
      const k = 1 + 30 / Math.hypot(g.x, g.z);
      let a = yawTo(p.pos, past ? { x: g.x * k, z: g.z * k } : g);
      const f = forward(a);
      if (!past && !clear(world, p.pos.x + f.x * 1.5, p.pos.z + f.z * 1.5, p.pos.y, 0.4)) a += 0.9;
      go(a, 2.9);
      p.yaw = turn(p.yaw, a, 5 * dt);
      if (Math.hypot(p.pos.x, p.pos.z) > world.radius + 15) setState(p, 'gone');
      break;
    }
    default:
      break;
  }
}
