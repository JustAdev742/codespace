// Somebody else's head. Whoever was standing exactly behind her when it was said has to be the other half of it
// until it stops being true. Neither of them asked.

import { emit, knock, outOfIt, setState } from './harm.ts';
import { bodies } from './powers.ts';
import type { Hero, Person, StandingProp, World } from './types.ts';
import { flat, forward, turn } from './vec.ts';

/** How far behind her the other one is, back to back. */
const BEHIND = 0.42;

/** Whoever it is she could be standing in front of. It is whoever is nearest, and not going anywhere. */
const WHO = new WeakMap<World, number>();
const still = (p: Person): boolean => (p.state === 'watch' || p.state === 'awed') && Math.hypot(p.vel.x, p.vel.z) < 0.5;

export function whoIsBehind(world: World): void {
  const q = world.props.find((p): p is StandingProp => p.cry === 'twin' && p.shape === 'standing');
  if (!q) return;
  q.on = !bodies(world).some((h) => h.cry?.id === 'twin' || h.second !== null);
  if (!q.on) return;
  const near = (p: Person): number => Math.min(...world.heroes.map((h) => flat(h.pos, p.pos)));
  const held = world.people.find((p) => p.id === WHO.get(world));
  let who = held && still(held) ? held : undefined;
  for (const p of world.people) {
    if (!still(p) || outOfIt(p)) continue;
    // Not whoever is one nearer than that, every time she takes a step.
    if (!who || near(p) < near(who) - (who === held ? 2.6 : 0)) who = p;
  }
  if (!who) {
    q.on = false;
    return;
  }
  WHO.set(world, who.id);
  Object.assign(q, { x: who.pos.x, y: who.pos.y, z: who.pos.z });
}

export function joinOn(world: World, h: Hero, prop: string): void {
  const q = world.props.find((p) => p.id === prop);
  if (q?.shape !== 'standing') return;
  const who = world.people.filter((p) => !outOfIt(p) && p.id !== h.cry?.shouter).sort((a, b) => flat(a.pos, q) - flat(b.pos, q))[0];
  if (!who || flat(who.pos, q) > 1.6) return;
  h.second = who.id;
  who.belief = null;
  setState(who, 'lent');
}

export function letGoOf(world: World, h: Hero): void {
  if (h.second === null) return;
  const p = world.people.find((q) => q.id === h.second);
  h.second = null;
  if (!p || p.state !== 'lent') return;
  setState(p, 'watch');
  // He had been leaning on her.
  const f = forward(h.yaw);
  knock(p, -f.x, -f.z, 1.6, 'down');
  emit(world, { type: 'thump', who: p.id });
}

/** Wherever she goes, so does he, backwards. */
export function dragAlong(world: World, dt: number): void {
  for (const h of bodies(world)) {
    if (h.second === null) continue;
    const p = world.people.find((q) => q.id === h.second);
    if (!p) continue;
    const f = forward(h.yaw);
    const k = Math.min(1, 16 * dt);
    p.st += dt;
    p.pos.x += (h.pos.x - f.x * BEHIND - p.pos.x) * k;
    p.pos.z += (h.pos.z - f.z * BEHIND - p.pos.z) * k;
    p.pos.y = h.pos.y;
    p.vel.x = h.vel.x;
    p.vel.z = h.vel.z;
    p.yaw = turn(p.yaw, h.yaw + Math.PI, 20 * dt);
  }
}
