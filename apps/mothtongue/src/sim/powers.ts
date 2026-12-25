// What a hero can do while a lie about them is true, and what each one costs.

import { might } from './cries.ts';
import { believers } from './belief.ts';
import { emit, knock, outOfIt, scare } from './harm.ts';
import { over } from './solids.ts';
import { THERE } from './there.ts';
import type { Blow, Hero, Person, World } from './types.ts';
import { DEG, flat, forward, wrap, yawTo } from './vec.ts';

/** 0 for nobody, 1 for ten people who believe every word. */
export const mightOf = (h: Hero): number => (h.cry ? might(h.cry.strength) : 0);

/** Everybody a crowd could believe something about: whoever is being played, and whoever is only playing at it. */
export const bodies = (world: World): Hero[] => (world.rival ? [...world.heroes, world.rival] : world.heroes);
export const bodyBy = (world: World, id: number): Hero | undefined => (world.rival?.id === id ? world.rival : world.heroes[id]);

export function throwBlow(
  world: World,
  h: Hero,
  kind: Blow['kind'],
  o: { x?: number; z?: number; yaw?: number; spread?: number; reach: number; delay?: number; speed?: number; power: number; toss?: number },
): void {
  world.blows.push({
    id: ++world.ids,
    hero: h.id,
    kind,
    x: o.x ?? h.pos.x,
    y: h.pos.y,
    z: o.z ?? h.pos.z,
    yaw: o.yaw ?? h.yaw,
    spread: o.spread ?? Math.PI,
    reach: o.reach,
    t: 0,
    delay: o.delay ?? 0,
    speed: o.speed ?? 60,
    power: o.power,
    toss: o.toss ?? 0,
    hit: [],
    done: false,
  });
}

/** The believer a wild swing would most like to find. */
export function nearestBeliever(world: World, h: Hero, yaw: number, reach: number, spread: number): Person | null {
  let best: Person | null = null;
  let bestScore = Infinity;
  for (const p of believers(world, h)) {
    if (outOfIt(p) || p.state === 'tossed') continue;
    const d = flat(p.pos, h.pos);
    const off = Math.abs(wrap(yawTo(h.pos, p.pos) - yaw));
    if (d > reach || off > spread) continue;
    const score = d + off * 3;
    if (score < bestScore) {
      bestScore = score;
      best = p;
    }
  }
  return best;
}

/** Strike, while a Cry is true. Returns how long it takes. */
export function cast(world: World, h: Hero, yaw: number): number {
  const k = mightOf(h);
  const c = h.cry;
  if (!c) return 0;
  const act = (name: string): void => emit(world, { type: 'power', hero: h.id, cry: c.id, act: name });
  switch (c.id) {
    case 'fire':
      act('wave');
      throwBlow(world, h, 'wave', { yaw, spread: 48 * DEG, reach: 3.6 + 4.6 * k, delay: 0.12, speed: 16, power: 0.16 + 0.52 * k, toss: 1.2 });
      return 0.62;
    case 'wings':
      act('gust');
      throwBlow(world, h, 'gust', { yaw, spread: 44 * DEG, reach: 4 + 3.6 * k, delay: 0.14, speed: 20, power: 0.16 + 0.52 * k, toss: 3.4 });
      return 0.6;
    case 'horns':
      act('toss');
      throwBlow(world, h, 'stoop', { yaw, spread: 74 * DEG, reach: 2 + 0.8 * k, delay: 0.1, power: 0.32 + 0.7 * k, toss: 5.5 });
      return 0.5;
    case 'giant': {
      const p = nearestBeliever(world, h, yaw, 6 + 6 * k, 55 * DEG);
      const f = forward(yaw);
      const reach = 3.4 + 2 * k;
      const x = p ? p.pos.x + p.vel.x * 0.3 : h.pos.x + f.x * reach;
      const z = p ? p.pos.z + p.vel.z * 0.3 : h.pos.z + f.z * reach;
      act('slam');
      throwBlow(world, h, 'slam', { x, z, reach: 1.5 + 1.4 * k, delay: 0.44, power: 0.2 + 0.52 * k, toss: 5 });
      return 0.86;
    }
    case 'arms':
      act('flurry');
      for (let i = 0; i < 3; i++)
        throwBlow(world, h, 'flurry', { reach: 2.2 + 1.1 * k, delay: 0.08 + i * 0.15, power: 0.13 + 0.34 * k, toss: i === 2 ? 2.4 : 0.6 });
      return 0.56;
    case 'crows': {
      act('peck');
      const n = 1 + Math.round(1.6 * k);
      const near = believers(world, h)
        .filter((p) => !outOfIt(p) && flat(p.pos, h.pos) < 5 + 5 * k && Math.abs(wrap(yawTo(h.pos, p.pos) - yaw)) < 75 * DEG)
        .sort((a, b) => flat(a.pos, h.pos) - flat(b.pos, h.pos))
        .slice(0, n);
      for (const p of near)
        throwBlow(world, h, 'peck', { x: p.pos.x, z: p.pos.z, reach: 1.7, delay: 0.18 + flat(p.pos, h.pos) * 0.035, power: 0.14 + 0.44 * k, toss: 1 });
      return 0.6;
    }
    case 'iron':
      // One foot, put down.
      act('stamp');
      throwBlow(world, h, 'stamp', { reach: 1.8 + 1.4 * k, delay: 0.24, speed: 18, power: 0.3 + 0.62 * k, toss: 3 });
      return 0.84;
    case 'ghost':
      // She can't so much as brush against anybody. They can hear her, though.
      act('wail');
      throwBlow(world, h, 'wail', { yaw, spread: 56 * DEG, reach: 3.8 + 4.2 * k, delay: 0.16, speed: 13, power: 0.12 + 0.46 * k, toss: 0 });
      return 0.7;
    case 'water':
      // It goes out from under her heel, and takes the ground with it.
      act('ripple');
      throwBlow(world, h, 'ripple', { reach: 2.8 + 3.2 * k, delay: 0.1, speed: 8, power: 0.14 + 0.42 * k, toss: 2.1 });
      return 0.46;
    case 'twin':
      act('both');
      throwBlow(world, h, 'both', { yaw, spread: 74 * DEG, reach: 2.3 + 0.9 * k, delay: 0.1, power: 0.22 + 0.56 * k, toss: 2.3 });
      throwBlow(world, h, 'both', { yaw: yaw + Math.PI, spread: 74 * DEG, reach: 2.3 + 0.9 * k, delay: 0.17, power: 0.22 + 0.56 * k, toss: 2.3 });
      return 0.5;
  }
}

function burnUp(world: World, prop: 'wain' | 'crows'): void {
  if (world.burning.some((b) => b.prop === prop)) return;
  world.burning.push({ prop, until: world.t + 6.5 });
  emit(world, { type: 'burn', prop });
}

/** Fire doesn't know whose hay it is. */
export function scorch(world: World, x: number, z: number, reach: number): void {
  const wain = world.solids.find((s) => s.id === 'wain');
  if (wain && over(wain, x, z, reach)) burnUp(world, 'wain');
  for (const s of world.solids) if (s.id.startsWith('stook') && over(s, x, z, reach)) burnUp(world, 'crows');
}

export function topple(world: World, id: string, who: number | null): void {
  const p = world.props.find((q) => q.id === id);
  if (!p?.on || !p.topples) return;
  p.on = false;
  emit(world, { type: 'topple', prop: id, who });
}

export function shatter(world: World, solid: string): void {
  const i = world.solids.findIndex((s) => s.id === solid && s.breaks);
  if (i < 0) return;
  world.solids.splice(i, 1);
  const p = world.props.find((q) => q.solid === solid);
  if (p) p.on = false;
  emit(world, { type: 'break', solid });
}

const inCone = (b: Blow, x: number, z: number): boolean =>
  b.spread >= Math.PI || Math.abs(wrap(Math.atan2(x - b.x, z - b.z) - b.yaw)) <= b.spread;

export function updateBlows(world: World, dt: number): void {
  for (const b of world.blows) {
    const before = b.t;
    b.t += dt;
    if (b.t < b.delay) continue;
    const h = bodyBy(world, b.hero);
    if (!h) continue;
    if (before < b.delay && b.kind === 'flurry') {
      b.x = h.pos.x;
      b.z = h.pos.z;
    }
    if (before < b.delay && b.kind === 'slam') {
      emit(world, { type: 'slam', hero: h.id, x: b.x, z: b.z, r: b.reach });
      // A big enough fist doesn't care about lanterns either.
      for (const p of world.props) if (p.topples && p.shape !== 'sky' && Math.hypot(p.x - b.x, p.z - b.z) < b.reach * 0.7) topple(world, p.id, null);
    }
    const front = Math.min(b.reach, (b.t - b.delay) * b.speed + 0.6);
    THERE.swung(world, h, b, front);
    for (const p of world.people) {
      // It is only there for people who believe in it.
      if (!p.belief || p.belief.hero !== b.hero || b.hit.includes(p.id) || outOfIt(p) || p.state === 'tossed') continue;
      const d = Math.hypot(p.pos.x - b.x, p.pos.z - b.z);
      if (d > front + 0.35 || (d > 0.7 && !inCone(b, p.pos.x, p.pos.z))) continue;
      b.hit.push(p.id);
      const away = d > 0.05 ? { x: (p.pos.x - b.x) / d, z: (p.pos.z - b.z) / d } : forward(b.yaw);
      const force = b.power * (1 - 0.35 * Math.min(1, d / b.reach));
      if (b.toss >= 4) knock(p, away.x, away.z, 2.4 + b.toss * 0.35, 'toss', b.toss);
      else if (b.toss >= 2) knock(p, away.x, away.z, 3 + b.toss, 'down');
      else if (b.toss > 0) knock(p, away.x, away.z, 2 + b.toss, 'stagger');
      p.freeze = 0.05;
      emit(world, { type: 'blow', blow: b.id, who: p.id });
      scare(world, p, force, h);
    }
    if (b.kind === 'wave') {
      const f = forward(b.yaw);
      scorch(world, b.x + f.x * front * 0.9, b.z + f.z * front * 0.9, 0.5);
    }
    if (b.kind === 'gust') {
      for (const p of world.props)
        if (p.topples && p.on && p.shape !== 'sky' && Math.hypot(p.x - b.x, p.z - b.z) < front && inCone(b, p.x, p.z)) topple(world, p.id, null);
    }
    if ((b.t - b.delay) * b.speed > b.reach + 0.6) b.done = true;
  }
  world.blows = world.blows.filter((b) => !b.done);
}

export function updateBurning(world: World): void {
  for (const b of world.burning) {
    if (world.t < b.until) continue;
    if (b.prop === 'wain') {
      const s = world.solids.find((q) => q.id === 'wain');
      if (s) s.y1 = world.ground(s.x, s.z) + 1.12;
    }
  }
  const crows = world.props.find((p) => p.id === 'crows');
  if (crows && world.burning.some((b) => b.prop === 'crows')) {
    crows.on = false;
    crows.back = 0;
  }
}
