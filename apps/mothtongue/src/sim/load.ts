// Things that want carrying. There are only ever six of them: a clapper, a hen, some apples, a goat, a lamb, and
// somebody who doesn't want to get her feet wet.
// One button picks up and puts down whatever is nearest, and the other one throws it.

import { emit } from './harm.ts';
import type { First } from './first.ts';
import { BELL, COOP, TABLE, WEDGE, YARD_WALL, WALL_HIGH, depthAt, hillY, keepOnHill } from './hill.ts';
import { THERE } from './there.ts';
import { floorAt, pushOut } from './solids.ts';
import type { Hero, Intent, World } from './types.ts';
import { DEG, clamp, flat, forward, lerp, turn, wrap, yawTo, type Vec3 } from './vec.ts';

export type LoadId = 'tongue' | 'hen' | 'basket' | 'goat' | 'lamb' | 'ounce';
/** These go on her back. */
const ON_HER_BACK = new Set<LoadId | null>(['goat', 'ounce']);
/** And these don't get thrown, whatever she has pressed. */
const GENTLY = new Set<LoadId>(['goat', 'ounce', 'lamb']);

export interface Load {
  id: LoadId;
  pos: Vec3;
  vel: Vec3;
  yaw: number;
  /** Lying about, in somebody's arms, in the air, on its own feet, in the river, or where it was wanted. */
  mode: 'lies' | 'borne' | 'flies' | 'walks' | 'swims' | 'done';
  t: number;
  /** How far round it has gone since it left her hands. */
  spin: number;
}

/** What each of them does to somebody who has got hold of it. */
export const HEFT: Record<LoadId, { run: number; go: number; lift: number; out: number; up: number; heavy: number }> = {
  tongue: { run: 0.7, go: 0.42, lift: 0.62, out: 5.4, up: 4.7, heavy: 15 },
  hen: { run: 0.92, go: 0.9, lift: 0.3, out: 6.0, up: 5.6, heavy: 9 },
  basket: { run: 0.82, go: 0.7, lift: 0.42, out: 5.6, up: 4.2, heavy: 14 },
  goat: { run: 0.46, go: 0.3, lift: 0.8, out: 0, up: 0, heavy: 14 },
  lamb: { run: 0.88, go: 0.8, lift: 0.4, out: 0, up: 0, heavy: 14 },
  ounce: { run: 0.66, go: 0.4, lift: 0.7, out: 0, up: 0, heavy: 14 },
};
export const REACH = 1.5;
/** How high she can hold a lamb. */
export const HELD_UP = 1.62;
/** How near the bell is near enough to put something down under it. */
export const UNDER = 2.6;
const LOWER = 0.38;
const TOSS = 0.5;
/** When it leaves her hands. */
export const LETS_GO = 0.22;
/** A press is still remembered this long after it was made. */
const MEANT = 0.3;

/** Everything there is to pick up, wherever this is. */
const lying = (world: World): readonly Load[] => world.first?.loads ?? world.upland?.loads ?? [];
export const loadOf = (world: World, id: LoadId): Load | undefined => lying(world).find((l) => l.id === id);

/** How fast she can go with that, in water that deep. */
export function burden(h: Hero): { run: number; go: number } {
  const w = h.arms ? HEFT[h.arms] : null;
  // It is a good deal heavier for the first hundred yards.
  const new_ = h.unused > 0 ? lerp(1, 0.6, clamp(h.unused, 0, 1)) : 1;
  // Nobody ever taught her to swim either.
  const wet = lerp(1, ON_HER_BACK.has(h.arms) ? 0.55 : 0.42, clamp(h.deep / 1.1, 0, 1));
  return { run: (w?.run ?? 1) * wet * new_, go: (w?.go ?? 1) * lerp(1, 0.25, clamp(h.deep, 0, 1)) };
}

/** Whatever is nearest that could be picked up. */
export function within(world: World, h: Hero, reach = REACH): Load | null {
  let best: Load | null = null;
  let least = reach;
  for (const l of lying(world)) {
    if (l.mode === 'borne' || l.mode === 'flies' || l.mode === 'done' || (l.id === 'goat' && l.mode !== 'swims')) continue;
    if (Math.abs(l.pos.y - h.pos.y) > 1.7) continue;
    // In front of her is nearer than behind her.
    const d = flat(l.pos, h.pos) + 0.35 * Math.abs(wrap(yawTo(h.pos, l.pos) - h.yaw)) / Math.PI - (l.id === 'goat' ? 0.35 : l.id === 'ounce' ? 0.6 : 0);
    if (d < least) [best, least] = [l, d];
  }
  return best;
}

const state = (h: Hero, s: Hero['state']): void => {
  h.state = s;
  h.st = 0;
  h.vel.x = h.vel.z = 0;
};

/** Where she would be aiming if she had thought about it. */
function meant(world: World, h: Hero, l: Load, asked: number): Vec3 | null {
  const f = world.first;
  if (!f) return null;
  const spots: { x: number; y: number; z: number; far: number; wide: number }[] = [];
  if (l.id === 'hen') spots.push({ x: COOP.x, y: hillY(COOP.x, COOP.z) + COOP.high, z: COOP.z, far: 6.2, wide: 75 });
  if (l.id === 'tongue') {
    if (f.wedge < 2) spots.push({ x: WEDGE.x, y: hillY(WEDGE.x, WEDGE.z) + 0.12, z: WEDGE.z, far: 5.2, wide: 65 });
    // Over the wall, and not on to it, wherever along it she happens to be.
    for (const w of YARD_WALL) {
      const z = clamp(h.pos.z, w.z - w.half + 0.4, w.z + w.half - 0.4);
      if (h.pos.x > w.x) spots.push({ x: w.x - 1.9, y: hillY(w.x - 1.9, z), z, far: 4.6, wide: 70 });
    }
  }
  let best: Vec3 | null = null;
  let least = Infinity;
  // If there is a label on it that says to throw something at it, then that is what it is going to be thrown at.
  const sign = f.tag?.does === 'throw' || f.tag?.does === 'strike' ? f.tag : null;
  for (const s of spots) {
    const d = flat(s, h.pos);
    const off = Math.abs(wrap(yawTo(h.pos, s) - asked));
    if (d > s.far || d < 0.5 || (off > s.wide * DEG && !(sign && flat(sign, s) < 2.6))) continue;
    if (d + off * 2 < least) [best, least] = [s, d + off * 2];
  }
  return best;
}

/** Out of her hands. */
function throwIt(world: World, h: Hero, l: Load): void {
  const heft = HEFT[l.id];
  const f = forward(h.yaw);
  const from = { x: h.pos.x + f.x * 0.55, y: h.pos.y + 1.25, z: h.pos.z + f.z * 0.55 };
  Object.assign(l.pos, from);
  l.mode = 'flies';
  l.t = l.spin = 0;
  l.yaw = h.yaw;
  h.arms = null;
  const to = h.throwAt;
  h.throwAt = null;
  if (to) {
    // However hard that is, it is just hard enough.
    const d = flat(from, to);
    const over = l.id === 'tongue' && to.x < (YARD_WALL[0]?.x ?? 0) && h.pos.x > to.x + 1.9 ? WALL_HIGH + 0.75 : 0.4;
    const high = Math.max(from.y, to.y) + over + 0.05 * d;
    const up = Math.sqrt(2 * heft.heavy * (high - from.y));
    const time = up / heft.heavy + Math.sqrt((2 * (high - to.y)) / heft.heavy);
    l.vel = { x: (to.x - from.x) / time, y: up, z: (to.z - from.z) / time };
  } else l.vel = { x: f.x * heft.out + h.vel.x * 0.4, y: heft.up, z: f.z * heft.out + h.vel.z * 0.4 };
  emit(world, { type: 'throw', hero: h.id, what: l.id });
}

/** Puts it down in front of her, or on whatever it was wanted on. */
function putDown(world: World, h: Hero, l: Load): void {
  const f = forward(h.yaw);
  h.arms = null;
  l.t = 0;
  l.vel = { x: 0, y: 0, z: 0 };
  l.yaw = h.yaw;
  if (l.id === 'basket' && flat(h.pos, TABLE) < 2.5) {
    l.pos = { x: TABLE.x + clamp(h.pos.x - TABLE.x, -0.9, 0.9), y: hillY(TABLE.x, TABLE.z) + TABLE.high, z: TABLE.z };
    l.mode = 'done';
  } else if (l.id === 'tongue' && world.first?.wedge === 2 && flat(h.pos, BELL) < UNDER) {
    // Under the bell is under the bell, whichever side of it she is stood.
    l.pos = { x: BELL.x + clamp(h.pos.x - BELL.x, -0.35, 0.35), y: hillY(BELL.x, BELL.z), z: BELL.z + clamp(h.pos.z - BELL.z, -0.35, 0.35) };
    l.mode = 'lies';
  } else {
    const at = { x: h.pos.x + f.x * 0.62, y: h.pos.y, z: h.pos.z + f.z * 0.62 };
    pushOut(world, at, 0.22, 0.4);
    at.y = floorAt(world, at.x, at.z, h.pos.y);
    l.pos = at;
    l.mode = l.id === 'hen' || l.id === 'goat' ? 'walks' : 'lies';
  }
  emit(world, { type: 'putdown', hero: h.id, what: l.id, x: l.pos.x, y: l.pos.y, z: l.pos.z });
}

/** Whichever of them that is hanging over. */
const nearestTo = (f: First, p: { x: number; z: number }): LoadId | null => {
  const can = f.loads.filter((l) => l.mode === 'lies' || l.mode === 'walks' || l.mode === 'swims').sort((a, b) => flat(a.pos, p) - flat(b.pos, p))[0];
  return can && flat(can.pos, p) < 1 ? can.id : null;
};
/** Over there, and then picks it up. Anybody who pushes her some other way has thought better of it. */
function fetching(world: World, f: First, h: Hero, i: Intent, out: Intent): void {
  const to = loadOf(world, f.fetch as LoadId);
  const push = Math.hypot(i.mx, i.my);
  const a = to ? wrap(yawTo(h.pos, to.pos) - i.view) : 0;
  const off = push > 0.3 ? Math.abs(wrap(Math.atan2(-i.mx, i.my) - a)) : 0;
  if (!to || h.arms || !f.free || !(to.mode === 'lies' || to.mode === 'walks' || to.mode === 'swims') || flat(h.pos, to.pos) > 7 || off > 60 * DEG || h.held.jump) {
    f.fetch = null;
    return;
  }
  if (push <= 0.3) Object.assign(out, { mx: -Math.sin(a), my: Math.cos(a) });
  if (within(world, h)?.id === to.id) f.meant.ring = MEANT;
}

/** Her hands, before anything else gets to hear what they have been asked to do. What comes back is what is left of it. */
export function handle(world: World, h: Hero, i: Intent, dt: number): Intent {
  const f = world.first as First | null;
  const up = world.upland;
  const pressed = (k: 'ring' | 'strike' | 'jump'): boolean => i[k] && !h.held[k];
  const out: Intent = { ...i };
  const w = f ? f.meant : (up?.meant[h.id] as { ring: number; strike: number });
  w.ring = pressed('ring') ? MEANT : Math.max(0, w.ring - dt);
  w.strike = pressed('strike') ? MEANT : Math.max(0, w.strike - dt);
  const still = (): Intent => ({ ...i, mx: 0, my: 0, jump: false, dodge: false, strike: false, ring: false });
  const l = h.arms ? (loadOf(world, h.arms) as Load) : null;

  if (h.state === 'lift') {
    if (h.st >= HEFT[(h.arms ?? 'tongue') as LoadId].lift) state(h, 'move');
    return still();
  }
  if (h.state === 'lower') {
    if (h.st >= LOWER * 0.6 && l) putDown(world, h, l);
    if (h.st >= LOWER) state(h, 'move');
    return still();
  }
  if (h.state === 'toss') {
    if (h.throwAt) h.yaw = turn(h.yaw, yawTo(h.pos, h.throwAt), 14 * dt);
    if (h.st >= LETS_GO && l) throwIt(world, h, l);
    if (h.st >= TOSS) state(h, 'move');
    return still();
  }
  if (h.state === 'tied' || h.state === 'utter' || h.state === 'look' || h.state === 'offer') return still();
  // She couldn't lift a spoon.
  const weak = h.curse?.id === 'spoon' || h.cry?.id === 'ghost' || h.size < 0.7;

  if (h.state === 'move' && h.grounded && (f?.free ?? true)) {
    // Once they have seen what it was, it stays where it is.
    const seen = world.cost?.visit ? !['telling', 'again'].includes(world.cost.visit.part) : false;
    if (w.ring > 0 && !l && !weak && !seen) {
      const near = within(world, h);
      // It says that there is something to be got hold of, and she can't reach it from here. She will go and get it.
      if (!near && f?.tag?.does === 'lift') f.fetch = nearestTo(f, f.tag);
      if (near) {
        if (f) f.fetch = null;
        w.ring = 0;
        h.arms = near.id;
        near.mode = 'borne';
        near.t = 0;
        h.yaw = yawTo(h.pos, near.pos);
        state(h, 'lift');
        emit(world, { type: 'heft', hero: h.id, what: near.id });
        return still();
      }
    } else if (w.ring > 0 && l?.id === 'lamb') {
      // It is the only thing she has got in her hands that makes a noise.
      w.ring = 0;
      THERE.held(world, h);
      return still();
    } else if (w.ring > 0 && l?.id === 'goat' && f?.part === 'overboard') {
      // He has been in there once already. He isn't getting down until he has been seen.
      w.ring = 0;
      emit(world, { type: 'clings', hero: h.id });
    } else if (w.ring > 0 && l && (!ON_HER_BACK.has(l.id) || h.deep < 0.2)) {
      w.ring = 0;
      state(h, 'lower');
      return still();
    }
    if (w.strike > 0 && l?.id === 'lamb') {
      w.strike = 0;
      state(h, 'lower');
      return still();
    }
    if (w.strike > 0 && l && !GENTLY.has(l.id)) {
      w.strike = 0;
      const [fx, rx] = [forward(i.view), Math.hypot(i.mx, i.my)];
      const asked = rx > 0.3 ? h.yaw : Math.atan2(fx.x, fx.z);
      h.throwAt = meant(world, h, l, asked) ?? meant(world, h, l, h.yaw);
      if (!h.throwAt) h.yaw = asked;
      state(h, 'toss');
      return still();
    }
  }
  if (f?.fetch) fetching(world, f, h, i, out);
  if (l) {
    if (pressed('jump') && f) f.asked = f.clock;
    out.jump = out.dodge = out.strike = out.ring = false;
  }
  // She has got nothing to swing or to ring until somebody ties it on her. And it isn't an answer.
  if (h.bare) out.strike = out.ring = false;
  if (f?.part === 'asked' && f.uttered === null) out.ring = false;
  return out;
}

/** Everything that has been let go of. Says what has just come down, and how hard. */
export function stepLoad(world: World, l: Load, dt: number): { hard: number } | null {
  l.t += dt;
  if (l.mode === 'borne') {
    const h = world.heroes.find((q) => q.arms === l.id);
    if (h) {
      const f = forward(h.yaw);
      Object.assign(l.pos, l.id === 'goat' ? { x: h.pos.x, y: h.pos.y + 1.42, z: h.pos.z } : h.state === 'offer' ? { x: h.pos.x, y: h.pos.y + HELD_UP, z: h.pos.z } : { x: h.pos.x + f.x * 0.42, y: h.pos.y + 1.0, z: h.pos.z + f.z * 0.42 });
      l.yaw = h.yaw;
    }
    return null;
  }
  if (l.mode !== 'flies') return null;
  const heavy = HEFT[l.id].heavy;
  l.vel.y -= heavy * dt;
  l.spin += dt * (l.id === 'tongue' ? 7.5 : 3);
  l.pos.x += l.vel.x * dt;
  l.pos.z += l.vel.z * dt;
  const wall = pushOut(world, l.pos, 0.16, 0.2);
  if (wall && l.vel.y < 3) {
    // Off whatever that was, and not as fast.
    l.vel.x *= -0.3;
    l.vel.z *= -0.3;
  }
  if (world.place) world.place.hold(l.pos, 0.6);
  else keepOnHill(l.pos, 0.6, world.first?.bounds ?? 'evening');
  const y = l.pos.y + l.vel.y * dt;
  const floor = floorAt(world, l.pos.x, l.pos.z, l.pos.y + (l.vel.y < 0 ? 0 : -9));
  if (y > floor || l.vel.y > 0) {
    l.pos.y = y;
    return null;
  }
  const hard = -l.vel.y;
  l.pos.y = floor;
  const up = floor > hillY(l.pos.x, l.pos.z) + 0.3 && depthAt(l.pos.x, l.pos.z) === 0;
  if (up && l.id !== 'hen') {
    // Nothing made of iron ever stopped on top of a wall.
    const s = Math.hypot(l.vel.x, l.vel.z) || 1;
    l.vel = { x: (l.vel.x / s) * 2.1, y: 1.9, z: (l.vel.z / s) * 2.1 };
    return { hard };
  }
  l.vel = { x: 0, y: 0, z: 0 };
  l.mode = l.id === 'hen' ? 'walks' : 'lies';
  l.t = 0;
  return { hard };
}
