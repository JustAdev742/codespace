// The hero's own body. Under the legend: strong legs, good timing and a heavy piece of iron.

import { breatheOut, clank, preview, startCry } from './belief.ts';
import { HOLD, QUICKER, SWING } from './cries.ts';
import { SHOUTS, shoutAbout } from './friend.ts';
import { emit, knock, outOfIt, say, scare, setState, standing, strike } from './harm.ts';
import { KNOT_HOLDS, knotFor } from './knots.ts';
import { gait, has, much } from './legend.ts';
import { UP, take } from './lines.ts';
import { PELL, pellShouts } from './pell.ts';
import { cast, mightOf, scorch, shatter, throwBlow } from './powers.ts';
import { THERE } from './there.ts';
import { rungOnRoad, struckOnRoad } from './road.ts';
import { clear, floorAt, keepIn, ledge, over, pushOut } from './solids.ts';
import { burstInTown, elbow, inRiver, rungInTown, struckInTown, wetFeet } from './town.ts';
import type { CryId, Hero, HeroState, Intent, Person, Solid, World } from './types.ts';
import { surfaceAt } from './upland.ts';
import { ALONG, OUT } from './valley.ts';
import { DEG, approach, clamp, copy, flat, forward, lerp, rightOf, smooth, turn, wrap, yawTo, type Vec3 } from './vec.ts';

export const RUN = 5.5;
/** Full speed in a tenth of a second, and stopped in less. */
const ACCEL = RUN / 0.1;
const STOP = RUN / 0.085;
const TURN = 17;
const RISE = 15.5;
const FALL = 25;
const JUMP = 6.2;
const COYOTE = 0.11;
const REMEMBER = { jump: 0.13, dodge: 0.16, strike: 0.22, ring: 0.35 };
const RADIUS = 0.34;

const DODGE = { time: 0.4, speed: 12.5, safeFrom: 0.02, safeTo: 0.3 };
const SWINGS = [
  { time: 0.36, hit: 0.1, reach: 2.15, arc: 78 * DEG, heavy: false },
  { time: 0.36, hit: 0.1, reach: 2.15, arc: 78 * DEG, heavy: false },
  { time: 0.58, hit: 0.2, reach: 2.45, arc: 100 * DEG, heavy: true },
] as const;

/** Out past the gate, where nobody is going to shout anything for her. */
const abroad = (world: World): boolean => world.country?.open ?? false;
/** And before there was anybody to shout anything. */
const home = (world: World): boolean => world.first !== null;
/** How much she can do with what they say she has: what twelve people will shout, or what a town will swear to. */
const power = (h: Hero, thing: 'wings' | 'bull' | 'goat' | 'crows'): number => (h.cry ? mightOf(h) : clamp((has(h, thing)?.size ?? 0) * 0.25 + 0.1, 0, 1));
const isWinged = (h: Hero): boolean => h.cry?.id === 'wings' || has(h, 'wings') !== null;
const isHorned = (h: Hero): boolean => h.cry?.id === 'horns' || has(h, 'bull') !== null || has(h, 'goat') !== null;
const isCrows = (h: Hero): boolean => h.cry?.id === 'crows' || has(h, 'crows') !== null;

/** What a lie does to her legs, when it is a lie about her legs, or about what they have to carry. */
const LEGS: Partial<Record<CryId, { run: number; go: number; stop: number; up: number }>> = {
  iron: { run: 0.72, go: 0.45, stop: 1, up: 0.62 },
  ghost: { run: 1.08, go: 1, stop: 1, up: 1.06 },
  // There is nothing under her but water, wherever she puts her feet. It is quick, and it doesn't stop.
  water: { run: 1.22, go: 0.3, stop: 0.13, up: 1 },
  twin: { run: 0.84, go: 0.6, stop: 1, up: 0.55 },
};
const SOUND = { run: 1, go: 1, stop: 1, up: 1 };
const legsOf = (h: Hero): (typeof SOUND) => (h.cry && LEGS[h.cry.id]) || SOUND;
/** Somebody that size takes a lot of steps to get anywhere. */
const small = (h: Hero): number => 0.42 + 0.58 * h.size;
/** How far round to the left she goes with two of those. */
const VEERS = 30 * DEG;
/** Somebody has said something, enough people laughed, and it hasn't worn off. */
export const cursed = (world: World, h: Hero, id: NonNullable<Hero['curse']>['id']): boolean => h.curse?.id === id && world.t < h.curse.until;

const setHero = (h: Hero, s: HeroState): void => {
  h.state = s;
  h.st = 0;
};

function wish(h: Hero, i: Intent, t: number): { x: number; z: number; m: number } {
  const f = forward(i.view);
  const r = rightOf(i.view);
  let x = r.x * i.mx + f.x * i.my;
  let z = r.z * i.mx + f.z * i.my;
  const m = Math.hypot(x, z);
  if (m < 0.12) {
    // She has stopped. Her feet haven't.
    if (has(h, 'dance') && h.state === 'move' && h.grounded) return { x: Math.sin(t * 2.5), z: Math.cos(t * 2.5), m: 0.24 };
    return { x: 0, z: 0, m: 0 };
  }
  x /= m;
  z /= m;
  h.view = i.view;
  if (h.curse?.id === 'feet') {
    const [c, s] = [Math.cos(VEERS), Math.sin(VEERS)];
    [x, z] = [x * c + z * s, z * c - x * s];
  }
  // It is on back to front, and so is everything else.
  if (h.giddy > 0) [x, z] = [-x, -z];
  if (has(h, 'twin')) {
    // The other one has seen something.
    const u = (t * 0.19 + h.id * 0.4) % 2;
    const a = u % 1 > 0.8 ? (u > 1 ? 0.62 : -0.62) * Math.sin(((u % 1) - 0.8) * 5 * Math.PI) : 0;
    [x, z] = [x * Math.cos(a) + z * Math.sin(a), z * Math.cos(a) - x * Math.sin(a)];
  }
  return { x, z, m: Math.min(1, m) };
}

function remember(h: Hero, i: Intent, real: number): void {
  for (const k of ['jump', 'dodge', 'strike', 'ring'] as const) {
    h.want[k] = i[k] && !h.held[k] ? REMEMBER[k] : Math.max(0, h.want[k] - real);
    h.held[k] = i[k];
  }
  h.held.glimpse = i.glimpse;
  h.view = i.view;
}

/** Someone worth hitting in roughly the direction asked for. */
function target(world: World, h: Hero, yaw: number): Person | null {
  let best: Person | null = null;
  let score = Infinity;
  for (const p of world.people) {
    if (outOfIt(p) && p.state !== 'beaten') continue;
    if (p.state === 'tossed') continue;
    const d = flat(p.pos, h.pos);
    const off = Math.abs(wrap(yawTo(h.pos, p.pos) - yaw));
    if (d > 3.3 || off > 80 * DEG || Math.abs(p.pos.y - h.pos.y) > 1.3) continue;
    const s = d + off * 1.4 + (p.state === 'down' ? 1.2 : 0);
    if (s < score) {
      score = s;
      best = p;
    }
  }
  return best;
}

function startStrike(world: World, h: Hero, w: { x: number; z: number; m: number }): void {
  h.want.strike = 0;
  const asked = w.m > 0 ? Math.atan2(w.x, w.z) : h.yaw;
  if (h.cry) {
    h.aim = asked;
    const near = target(world, h, asked);
    if (near) h.aim = yawTo(h.pos, near.pos);
    h.yaw = h.aim;
    h.castWait = cast(world, h, h.aim);
    setHero(h, 'cast');
    return;
  }
  const t = target(world, h, asked) ?? target(world, h, h.view);
  h.aim = t ? yawTo(h.pos, t.pos) : asked;
  h.yaw = h.aim;
  const reach = t ? clamp(flat(t.pos, h.pos) - 1.25, 0, 1.7) : w.m > 0 ? 0.7 : 0.35;
  const f = forward(h.aim);
  h.vel.x = (f.x * reach) / 0.1;
  h.vel.z = (f.z * reach) / 0.1;
  h.struck = [];
  h.touched = [];
  setHero(h, 'strike');
  emit(world, { type: 'swing', hero: h.id, combo: h.combo });
}

function startDodge(world: World, h: Hero, w: { x: number; z: number; m: number }): void {
  h.want.dodge = 0;
  const f = forward(h.yaw);
  h.aim = w.m > 0 ? Math.atan2(w.x, w.z) : Math.atan2(-f.x, -f.z);
  if (isHorned(h)) {
    if (w.m === 0) h.aim = h.yaw;
    h.yaw = h.aim;
    setHero(h, 'charge');
    h.struck = [];
    h.touched = [];
    emit(world, { type: 'power', hero: h.id, cry: 'horns', act: 'charge' });
    return;
  }
  if (isCrows(h)) {
    startBurst(world, h);
    return;
  }
  if (h.cry?.id === 'twin') {
    // One of them would have to let go.
    h.dodgeWait = 0.5;
    emit(world, { type: 'power', hero: h.id, cry: 'twin', act: 'stuck' });
    return;
  }
  if (w.m > 0) h.yaw = h.aim;
  setHero(h, 'dodge');
  h.did.rolled++;
  if (has(h, 'turnip')) h.giddy = 1.7;
  emit(world, { type: 'dodge', hero: h.id });
}

function startBurst(world: World, h: Hero): void {
  const k = power(h, 'crows');
  const f = forward(h.aim);
  h.yaw = h.aim;
  let far = 5 + 3.5 * k;
  while (far > 0.6 && !clear(world, h.pos.x + f.x * far, h.pos.z + f.z * far, h.pos.y, 0.45)) far -= 0.4;
  const to: Vec3 = { x: h.pos.x + f.x * far, y: 0, z: h.pos.z + f.z * far };
  to.y = floorAt(world, to.x, to.z, h.pos.y);
  h.climb = { from: copy(h.pos), to };
  h.struck = [];
  setHero(h, 'burst');
  emit(world, { type: 'power', hero: h.id, cry: 'crows', act: 'burst' });
  if (abroad(world)) burstInTown(world, h);
}

function startJump(world: World, h: Hero, w: { x: number; z: number; m: number }): void {
  h.want.jump = 0;
  h.coyote = 0;
  h.grounded = false;
  const winged = isWinged(h);
  if (winged) {
    const k = power(h, 'wings');
    h.vel.y = 7.4 + 4.2 * k;
    throwBlow(world, h, 'downbeat', { reach: 2.2 + 1.8 * k, speed: 16, power: 0.1 + 0.3 * k, toss: 2.2 });
    emit(world, { type: 'power', hero: h.id, cry: 'wings', act: 'leap' });
  } else {
    // Four good feet go up better than two.
    h.vel.y = JUMP * (1 + 0.16 * much(h, 'hooves') + 0.18 * much(h, 'tail')) * (has(h, 'iron') ? 0.7 : 1) * legsOf(h).up * (0.4 + 0.6 * h.size);
  }
  if (w.m > 0) {
    const speed = Math.max(Math.hypot(h.vel.x, h.vel.z), RUN * 0.9 * w.m);
    h.vel.x = w.x * speed;
    h.vel.z = w.z * speed;
  }
  setHero(h, 'air');
  emit(world, { type: 'jump', hero: h.id, big: winged });
}

function startRing(world: World, h: Hero): void {
  h.want.ring = 0;
  // One button. If there is something to be said about somebody, it is that.
  if (!world.cost && shoutAbout(world, h)) return;
  if (h.tongue || h.ringWait > 0) return;
  if (h.size < 0.7) {
    // It is taller than she is.
    h.ringWait = 0.5;
    emit(world, { type: 'giant', act: 'tink', x: h.pos.x, z: h.pos.z });
    return;
  }
  const k = knotFor(h);
  h.ring = { phase: 'swing', t: 0, knot: k?.id ?? null, to: k ? copy(k.pos) : null, from: copy(h.pos), drift: 0 };
  h.vel.x = h.vel.z = 0;
  setHero(h, 'ring');
}

function stepRing(world: World, h: Hero, w: { m: number }, real: number): void {
  const r = h.ring;
  if (!r) {
    setHero(h, 'move');
    return;
  }
  r.t += real;
  if (r.phase === 'swing') {
    // Her feet find the middle of the knot while the iron is coming down.
    if (r.to) {
      const k = smooth(r.t / SWING);
      h.pos.x = lerp(r.from.x, r.to.x, k);
      h.pos.z = lerp(r.from.z, r.to.z, k);
      h.pos.y = lerp(r.from.y, r.to.y, k);
    }
    if (r.t < SWING) return;
    if (abroad(world) || (home(world) && !world.cost) || !THERE.holds(world)) {
      // There is nobody out here to hold still for.
      h.ring = null;
      h.ringWait = 0.4;
      setHero(h, 'move');
      clank(world, h, false);
      if (world.cost) THERE.rung(world, h);
      if (home(world) || world.cost) return;
      rungOnRoad(world, h);
      rungInTown(world, h);
      return;
    }
    r.phase = 'hold';
    r.t = 0;
    const will = preview(world, h);
    if (will) h.yaw = h.aim = yawTo(h.pos, will.who.pos);
    clank(world, h, will !== null);
    THERE.rung(world, h);
    emit(world, { type: 'pose', hero: h.id, cry: will?.sight.cry ?? null });
    return;
  }
  // Hold still. A thumb still coming off the stick is forgiven; walking out of the pose is not.
  r.drift = w.m > 0.3 ? r.drift + real : Math.max(0, r.drift - real);
  const broke = r.drift > 0.2;
  if (r.t < (h.craft.includes('poses') ? QUICKER : HOLD) * (has(h, 'honest') || has(h, 'dance') ? 1.35 : 1) && !broke) return;
  const seen = broke || !r.to ? null : preview(world, h);
  h.ring = null;
  h.ringWait = 0.35;
  setHero(h, 'move');
  if (seen && THERE.posed(world, h, seen)) return;
  if (seen?.who.id === PELL) pellShouts(world, h, seen.who, seen.sight);
  else if (seen) startCry(world, h, seen);
  else emit(world, { type: 'fizzle', hero: h.id, broke });
  breatheOut(world, seen === null, h);
}

/** A blow lands on the hero. Returns false when it finds nothing there. */
export function hurt(world: World, h: Hero, by: Person | { id: number; freeze: number }, x: number, z: number): boolean {
  if (h.safe > 0 || h.state === 'down' || h.state === 'rise' || h.state === 'burst' || h.state === 'climb') return false;
  // Nobody can dive into something they are standing on.
  if (h.state === 'dodge' && h.cry?.id !== 'water' && h.st > DODGE.safeFrom && h.st < DODGE.safeTo) return false;
  if (h.state === 'ring' || world.phase === 'after' || world.phase === 'over') return false;
  if (h.cry?.id === 'ghost') {
    h.safe = 0.3;
    emit(world, { type: 'power', hero: h.id, cry: 'ghost', act: 'through' });
    return false;
  }
  if (h.cry?.id === 'iron') {
    h.safe = 0.3;
    by.freeze = 0.12;
    emit(world, { type: 'power', hero: h.id, cry: 'iron', act: 'clang' });
    if ('state' in by) knock(by, -x, -z, 2.6, 'stagger');
    return false;
  }
  h.stitches--;
  h.safe = 1;
  h.freeze = 0.09;
  by.freeze = 0.09;
  h.vel.x = x * 6.5;
  h.vel.z = z * 6.5;
  h.combo = 0;
  emit(world, { type: 'hurt', hero: h.id, who: by.id });
  if (h.stitches <= 0) {
    h.falls++;
    h.vel.y = 2.5;
    setHero(h, 'down');
    emit(world, { type: 'fall', hero: h.id });
  } else {
    setHero(h, 'stagger');
  }
  return true;
}

function getUp(world: World, h: Hero): void {
  setHero(h, 'rise');
  h.stitches = 3;
  h.safe = 1.8;
  emit(world, { type: 'rise', hero: h.id });
  const near = standing(world).filter((p) => flat(p.pos, h.pos) < 7);
  for (const p of near) {
    const d = flat(p.pos, h.pos) || 1;
    knock(p, (p.pos.x - h.pos.x) / d, (p.pos.z - h.pos.z) / d, 3, 'stagger');
    p.nerve = Math.max(0.15, p.nerve - 0.08);
  }
  if (near.length > 0) {
    const p = world.rng.pick(near);
    say(world, p.id, take(world, UP, p.id), 'shout');
  }
  // Word gets about that somebody got her. Two of the ones who ran come back for a look.
  if (world.phase !== 'last' && !world.upland) {
    const away = world.people.filter((p) => p.state === 'gone' && p.kind === 'recruit').slice(-2);
    for (const p of away) {
      p.pos.x = world.gate.x;
      p.pos.z = world.gate.z;
      p.pos.y = world.ground(p.pos.x, p.pos.z);
      p.armed = true;
      p.nerve = 0.55;
      setState(p, 'return');
    }
  }
}

function friction(h: Hero, amount: number, dt: number): void {
  const v = Math.hypot(h.vel.x, h.vel.z);
  if (v < 1e-4) return;
  const n = approach(v, 0, amount * dt) / v;
  h.vel.x *= n;
  h.vel.z *= n;
}

/** How long she has to mean it before she walks off the edge of a hay wain. */
const EDGE = 0.24;

/** Stops feet at the edge of something high until they have pushed at it for a moment. */
function mindTheEdge(world: World, h: Hero, from: { x: number; z: number }, dt: number): void {
  if (!h.grounded || h.state !== 'move') return;
  const drop = (x: number, z: number): boolean => floorAt(world, x, z, h.pos.y) < h.pos.y - 0.9;
  if (!drop(h.pos.x, h.pos.z)) {
    // Still leaning at it: whoever is slid back from an edge hasn't changed their mind about it.
    if (!drop(h.pos.x + h.vel.x * 0.04, h.pos.z + h.vel.z * 0.04)) h.edge = Math.max(0, h.edge - dt);
    return;
  }
  h.edge += dt;
  if (h.edge > EDGE) return;
  // Slide along it rather than sticking to it.
  if (!drop(h.pos.x, from.z)) h.pos.z = from.z;
  else if (!drop(from.x, h.pos.z)) h.pos.x = from.x;
  else {
    h.pos.x = from.x;
    h.pos.z = from.z;
  }
}

/** How long anybody walks at a bale of hay before it occurs to them to get up on it. */
const LEANT = 0.4;

/** Something low that she has been walking at for a while is something she would like to be on the other side of. */
function mindTheBale(world: World, h: Hero, from: { x: number; z: number }, wall: Solid | null, dt: number): void {
  const speed = Math.hypot(h.vel.x, h.vel.z);
  const stuck = wall !== null && h.state === 'move' && h.grounded && speed > 2 && Math.hypot(h.pos.x - from.x, h.pos.z - from.z) < speed * dt * 0.3;
  h.leant = stuck ? h.leant + dt : Math.max(0, h.leant - dt * 2);
  if (h.leant < LEANT) return;
  h.leant = 0;
  const up = ledge(world, h.pos, Math.atan2(h.vel.x, h.vel.z), 0.75, h.size);
  if (!up) return;
  h.climb = { from: copy(h.pos), to: up };
  setHero(h, 'climb');
  emit(world, { type: 'climb', hero: h.id });
}

/** As high as she can get out of a river by running at the side of it. */
const SCRAMBLE = 1.7;

/** Up something low, before she has thought about it. False, and it was too high, or there was somebody on it. */
function scramble(world: World, h: Hero, from: { x: number; z: number }, most: number): boolean {
  const speed = Math.hypot(h.vel.x, h.vel.z);
  if (h.state !== 'move' || !h.grounded || speed <= 1.5) return false;
  const to = { x: from.x + (h.vel.x / speed) * 1.05, y: 0, z: from.z + (h.vel.z / speed) * 1.05 };
  to.y = world.ground(to.x, to.z);
  const rise = to.y - h.pos.y;
  if (rise < 0.55 || rise > most || inRiver(world, to.x, to.z) || pushOut(world, { ...to }, RADIUS)) return false;
  h.pos.x = from.x;
  h.pos.z = from.z;
  h.climb = { from: copy(h.pos), to };
  setHero(h, 'climb');
  emit(world, { type: 'climb', hero: h.id });
  return true;
}

/** A bank too high to step up on to, which out here is only ground: the face of a quay, from the water. */
function mindTheBank(world: World, h: Hero, from: { x: number; z: number }): void {
  const high = (x: number, z: number): boolean => world.ground(x, z) > h.pos.y + 0.55;
  if (!high(h.pos.x, h.pos.z) || high(from.x, from.z)) return;
  if (scramble(world, h, from, SCRAMBLE)) return;
  for (const a of [ALONG, OUT]) {
    const d = (h.pos.x - from.x) * a.x + (h.pos.z - from.z) * a.z;
    const [x, z] = [from.x + a.x * d, from.z + a.z * d];
    if (high(x, z)) continue;
    h.pos.x = x;
    h.pos.z = z;
    return;
  }
  h.pos.x = from.x;
  h.pos.z = from.z;
}

/** The side of a jetty, or a boat, for anybody who is in the water next to it. */
function mindTheSide(world: World, h: Hero, from: { x: number; z: number }): void {
  const high = (x: number, z: number): boolean => world.ground(x, z) > h.pos.y + 0.55;
  if (!high(h.pos.x, h.pos.z) || high(from.x, from.z)) return;
  if (!h.arms && scramble(world, h, from, SCRAMBLE + 0.1)) return;
  if (!high(h.pos.x, from.z)) h.pos.z = from.z;
  else if (!high(from.x, h.pos.z)) h.pos.x = from.x;
  else {
    h.pos.x = from.x;
    h.pos.z = from.z;
  }
}

/** Holding on to things, landing on things, bumping into things. */
function settle(world: World, h: Hero, dt: number): void {
  const from = { x: h.pos.x, z: h.pos.z };
  h.pos.x += h.vel.x * dt;
  h.pos.z += h.vel.z * dt;
  mindTheEdge(world, h, from, dt);
  const wall = pushOut(world, h.pos, RADIUS * h.size, 1.7 * h.size);
  mindTheBale(world, h, from, wall, dt);
  if (h.cry?.id !== 'ghost') elbow(world, h);
  // Over the river is somewhere she can only be if she can walk on it, or isn't coming down yet.
  const aloft = has(h, 'river') !== null || (!h.grounded && (isWinged(h) || has(h, 'strides') !== null));
  if (keepIn(world, h.pos, RADIUS, aloft)) friction(h, 30, dt);
  if (abroad(world)) mindTheBank(world, h, from);
  else if (home(world)) mindTheSide(world, h, from);
  // Water is as good as a floor, to somebody they have just seen standing on it.
  const floor = Math.max(floorAt(world, h.pos.x, h.pos.z, h.pos.y), h.cry?.id === 'water' && world.upland ? surfaceAt(h.pos.x, h.pos.z) : -Infinity);
  if (h.grounded) {
    if (floor < h.pos.y - 0.4) {
      h.grounded = false;
      h.coyote = COYOTE;
      h.vel.y = 0;
      if (h.state === 'move') setHero(h, 'air');
    } else {
      h.pos.y = floor;
      h.vel.y = 0;
    }
  } else {
    h.pos.y += h.vel.y * dt;
    if (h.pos.y <= floor && h.vel.y <= 0) {
      const speed = -h.vel.y;
      h.pos.y = floor;
      h.vel.y = 0;
      h.grounded = true;
      emit(world, { type: 'land', hero: h.id, speed });
      if (h.cry?.id === 'iron' && speed > 2) {
        const k = mightOf(h);
        throwBlow(world, h, 'stamp', { reach: 1.6 + 1.5 * k, speed: 18, power: 0.2 + 0.5 * k, toss: 3 });
        emit(world, { type: 'power', hero: h.id, cry: 'iron', act: 'stamp' });
      }
      if (h.state === 'air') {
        if (isWinged(h) && h.combo === 9) {
          const k = power(h, 'wings');
          throwBlow(world, h, 'stoop', { reach: 2 + 2 * k, power: 0.25 + 0.8 * k, toss: 4.6 });
          emit(world, { type: 'power', hero: h.id, cry: 'wings', act: 'stoop' });
        }
        h.combo = 0;
        setHero(h, 'move');
      }
    }
  }
  if (abroad(world)) {
    if (h.grounded && !inRiver(world, h.pos.x, h.pos.z)) h.dry = copy(h.pos);
    wetFeet(world, h, h.dry);
  }
  if (h.state === 'charge' && wall) {
    if (wall.breaks) shatter(world, wall.id);
    else if (h.st > 0.08) {
      h.vel.x *= -0.3;
      h.vel.z *= -0.3;
      setHero(h, 'stagger');
      emit(world, { type: 'thump', who: -1 });
    }
  }
}

function antlersCaught(world: World, h: Hero): boolean {
  return h.cry?.id === 'horns' && h.grounded && world.solids.some((s) => s.low && over(s, h.pos.x, h.pos.z));
}

export function stepHero(world: World, h: Hero, i: Intent, dt: number, real: number): void {
  remember(h, i, real);
  const w = wish(h, i, world.t);
  if (h.freeze > 0) {
    h.freeze -= real;
    return;
  }
  h.st += h.state === 'ring' ? real : dt;
  h.safe = Math.max(0, h.safe - dt);
  h.ringWait = Math.max(0, h.ringWait - dt);
  h.dodgeWait = Math.max(0, h.dodgeWait - dt);
  h.giddy = Math.max(0, h.giddy - dt);
  h.coyote = Math.max(0, h.coyote - dt);

  const winged = isWinged(h);
  h.damp = Math.max(0, h.damp - dt);
  const busyWithWord = world.phase === 'word' || world.phase === 'after' || world.phase === 'over';

  switch (h.state) {
    case 'move': {
      const legs = gait(h);
      const lie = legsOf(h);
      const fast = RUN * w.m * legs.run * lie.run * small(h);
      const vx = w.x * fast;
      const vz = w.z * fast;
      const rate = (w.m > 0 ? ACCEL * legs.go * lie.go : STOP * legs.stop * lie.stop) * dt;
      const dx = vx - h.vel.x;
      const dz = vz - h.vel.z;
      const d = Math.hypot(dx, dz);
      const n = d > rate ? rate / d : 1;
      h.vel.x += dx * n;
      h.vel.z += dz * n;
      if (w.m > 0) h.yaw = turn(h.yaw, Math.atan2(w.x, w.z), TURN * dt);
      if (h.st > 0.45) h.combo = 0;

      if (antlersCaught(world, h) && Math.hypot(h.vel.x, h.vel.z) > 2) {
        setHero(h, 'snag');
        emit(world, { type: 'snag', hero: h.id, how: 'horns' });
        break;
      }
      if (h.want.ring > 0 && h.grounded && !busyWithWord) startRing(world, h);
      else if (h.want.dodge > 0 && h.dodgeWait <= 0) startDodge(world, h, w);
      else if (h.want.strike > 0 && !busyWithWord) startStrike(world, h, w);
      else if (h.want.jump > 0 && (h.grounded || h.coyote > 0)) {
        const up = w.m > 0 && !winged ? ledge(world, h.pos, Math.atan2(w.x, w.z), 0.75, (h.craft.includes('climbs') ? 1.6 : 1.15) * h.size) : null;
        if (up) {
          h.want.jump = 0;
          h.climb = { from: copy(h.pos), to: up };
          setHero(h, 'climb');
          emit(world, { type: 'climb', hero: h.id });
        } else startJump(world, h, w);
      }
      break;
    }

    case 'air': {
      const k = power(h, 'wings');
      const gliding = winged && h.held.jump && h.vel.y < 1.5 && h.combo !== 9;
      const top = gliding ? 6.5 + 2.5 * k : RUN * gait(h).run * small(h);
      const grip = (gliding ? 16 : 24) * dt;
      if (w.m > 0) {
        const dx = w.x * top * w.m - h.vel.x;
        const dz = w.z * top * w.m - h.vel.z;
        const d = Math.hypot(dx, dz);
        const n = d > grip ? grip / d : 1;
        h.vel.x += dx * n;
        h.vel.z += dz * n;
        h.yaw = turn(h.yaw, Math.atan2(w.x, w.z), 9 * dt);
      }
      const cut = h.vel.y > 0 && !h.held.jump && !winged ? 1.9 : 1;
      h.vel.y -= (h.vel.y > 0 ? RISE : winged ? 13 : FALL) * cut * (has(h, 'ghost') ? 0.5 : 1) * dt;
      if (gliding) h.vel.y = Math.max(h.vel.y, -(3.4 - 2.2 * k));
      if (h.want.ring > 0 && !h.tongue) {
        // Asked for it in mid-air: come down on the knot, and ring as she lands.
        const under = h.knots.find((q) => flat(q.pos, h.pos) < KNOT_HOLDS && q.pos.y < h.pos.y + 0.3);
        if (under) {
          h.want.ring = Math.max(h.want.ring, 0.12);
          h.vel.x = clamp((under.pos.x - h.pos.x) * 9, -7, 7);
          h.vel.z = clamp((under.pos.z - h.pos.z) * 9, -7, 7);
        }
      }
      if (h.want.jump > 0 && h.coyote > 0) startJump(world, h, w);
      else if (winged && h.want.strike > 0 && h.combo !== 9) {
        // Fold them and drop.
        h.want.strike = 0;
        h.combo = 9;
        const p = target(world, h, h.yaw);
        const f = forward(p ? yawTo(h.pos, p.pos) : h.yaw);
        h.vel.y = -15;
        h.vel.x = f.x * 9;
        h.vel.z = f.z * 9;
        emit(world, { type: 'power', hero: h.id, cry: 'wings', act: 'fold' });
      } else if (h.want.dodge > 0 && h.dodgeWait <= 0 && isCrows(h)) startDodge(world, h, w);
      else if (w.m > 0 && h.vel.y < 3.5) {
        const up = ledge(world, h.pos, Math.atan2(w.x, w.z), 0.55, 1.2 * h.size);
        if (up) {
          h.climb = { from: copy(h.pos), to: up };
          setHero(h, 'climb');
          emit(world, { type: 'climb', hero: h.id });
        }
      }
      break;
    }

    case 'climb':
    case 'burst': {
      const c = h.climb;
      const time = h.state === 'climb' ? 0.3 : 0.4;
      if (!c) {
        setHero(h, 'move');
        break;
      }
      const t = clamp(h.st / time, 0, 1);
      const s = smooth(t);
      const lift = h.state === 'climb' ? smooth(t * 1.7) : s;
      h.pos.x = lerp(c.from.x, c.to.x, h.state === 'climb' ? smooth(t * 1.5 - 0.5) : s);
      h.pos.z = lerp(c.from.z, c.to.z, h.state === 'climb' ? smooth(t * 1.5 - 0.5) : s);
      h.pos.y = lerp(c.from.y, c.to.y, lift);
      h.vel.x = h.vel.y = h.vel.z = 0;
      if (h.state === 'burst') {
        const k = mightOf(h);
        for (const p of world.people) {
          if (!p.belief || p.belief.hero !== h.id || outOfIt(p) || h.struck.includes(p.id)) continue;
          if (flat(p.pos, h.pos) > 1.35) continue;
          h.struck.push(p.id);
          knock(p, Math.sin(h.aim), Math.cos(h.aim), 4, 'down');
          scare(world, p, 0.16 + 0.46 * k, h);
        }
        const straw = world.solids.find((q) => (q.id === 'scarecrow' || q.id === 'crowman') && flat(q, h.pos) < 3.4);
        if (straw && t > 0.25) {
          // Whatever a scarecrow does to crows, it does to this.
          const a = yawTo(straw, h.pos);
          h.pos.x = straw.x + Math.sin(a) * 0.62;
          h.pos.z = straw.z + Math.cos(a) * 0.62;
          h.pos.y = world.ground(h.pos.x, h.pos.z);
          h.climb = null;
          h.grounded = true;
          setHero(h, 'pinned');
          emit(world, { type: 'snag', hero: h.id, how: 'crows' });
          break;
        }
      }
      if (t >= 1) {
        h.climb = null;
        h.grounded = true;
        h.dodgeWait = 0.12;
        setHero(h, 'move');
      }
      return;
    }

    case 'dodge': {
      const t = h.st / DODGE.time;
      const f = forward(h.aim);
      const v = DODGE.speed * (1 - smooth(t)) + 1.2;
      h.vel.x = f.x * v;
      h.vel.z = f.z * v;
      if (!h.grounded) h.vel.y -= FALL * dt;
      if (h.st >= DODGE.time) {
        h.dodgeWait = 0.1;
        setHero(h, h.grounded ? 'move' : 'air');
      } else if (h.want.strike > 0 && h.st > DODGE.time * 0.6) startStrike(world, h, w);
      break;
    }

    case 'strike': {
      const s = SWINGS[h.combo % 3] as (typeof SWINGS)[number];
      if (h.st > 0.11) friction(h, 60, dt);
      if (h.st >= s.hit && h.st < s.hit + 0.09) {
        let any = false;
        for (const p of world.people) {
          if (h.struck.includes(p.id) || p.state === 'gone' || p.state === 'flee' || p.state === 'tossed') continue;
          const d = flat(p.pos, h.pos);
          if (d > s.reach + (s.heavy && h.craft.includes('crook') ? 0.6 : 0) || Math.abs(p.pos.y - h.pos.y) > 1.4) continue;
          if (d > 0.6 && Math.abs(wrap(yawTo(h.pos, p.pos) - h.aim)) > s.arc) continue;
          h.struck.push(p.id);
          strike(world, h, p, s.heavy);
          any = true;
        }
        if (abroad(world)) {
          // Lamps, moths, and other people's property.
          any = struckOnRoad(world, h, s.reach, s.arc, h.touched) || any;
          any = struckInTown(world, h, s.reach, s.arc, h.touched) || any;
          if (any) h.struck.push(-1);
        }
        if (THERE.struck(world, h, s.reach, s.arc, h.touched)) {
          any = true;
          h.struck.push(-1);
        }
        if (!any && h.struck.length === 0 && h.st + dt >= s.hit + 0.09) emit(world, { type: 'whiff', hero: h.id });
      }
      if (h.st > s.hit + 0.05) {
        if (h.want.dodge > 0 && h.dodgeWait <= 0) {
          startDodge(world, h, w);
          break;
        }
        if (h.want.ring > 0) {
          startRing(world, h);
          break;
        }
      }
      if (h.st >= s.time * 0.74 && h.want.strike > 0) {
        h.combo = (h.combo + 1) % 3;
        startStrike(world, h, w);
      } else if (h.st >= s.time) {
        h.combo = (h.combo + 1) % 3;
        setHero(h, 'move');
      }
      break;
    }

    case 'cast': {
      friction(h, 40, dt);
      if (w.m > 0 && h.st > 0.2) {
        h.vel.x += w.x * 20 * dt;
        h.vel.z += w.z * 20 * dt;
      }
      if (h.st >= h.castWait) setHero(h, 'move');
      else if (h.want.dodge > 0 && h.st > 0.24) startDodge(world, h, w);
      break;
    }

    case 'charge': {
      const k = Math.max(power(h, 'bull'), power(h, 'goat'));
      if (abroad(world)) struckInTown(world, h, 1.5, 60 * DEG, h.touched);
      THERE.struck(world, h, 1.6, 60 * DEG, h.touched);
      if (w.m > 0) h.aim = turn(h.aim, Math.atan2(w.x, w.z), 2.6 * dt);
      h.yaw = h.aim;
      const f = forward(h.aim);
      const v = 7.5 + 3.5 * k;
      h.vel.x = f.x * v;
      h.vel.z = f.z * v;
      for (const p of world.people) {
        if (outOfIt(p) || h.struck.includes(p.id) || p.state === 'tossed') continue;
        const d = flat(p.pos, h.pos);
        if (d > 1.3 || (d > 0.5 && Math.abs(wrap(yawTo(h.pos, p.pos) - h.aim)) > 75 * DEG)) continue;
        h.struck.push(p.id);
        const side = Math.sign(wrap(yawTo(h.pos, p.pos) - h.aim)) || 1;
        const a = h.aim + side * 0.5;
        if (p.belief?.hero === h.id) {
          knock(p, Math.sin(a), Math.cos(a), 5, 'toss', 5.6);
          p.freeze = 0.05;
          h.freeze = 0.04;
          scare(world, p, 0.26 + 0.64 * k, h);
          emit(world, { type: 'blow', blow: 0, who: p.id });
        } else if (p.kind === 'recruit') knock(p, Math.sin(a), Math.cos(a), 3, 'stagger');
      }
      if (antlersCaught(world, h)) {
        setHero(h, 'snag');
        emit(world, { type: 'snag', hero: h.id, how: 'horns' });
        break;
      }
      if (h.st > 0.45 + 0.35 * k) {
        h.dodgeWait = 0.3;
        setHero(h, 'move');
      }
      break;
    }

    case 'snag':
    case 'pinned': {
      friction(h, 90, dt);
      if ((!h.cry && h.said.length === 0) || h.st > (h.state === 'snag' ? 0.95 : 1.4)) {
        if (h.state === 'snag' && h.cry) {
          // Work backwards out from under it.
          const s = world.solids.find((q) => q.low);
          if (s) {
            const a = yawTo(s, h.pos);
            h.pos.x = s.x + Math.sin(a) * (s.r + 0.3);
            h.pos.z = s.z + Math.cos(a) * (s.r + 0.3);
          }
        }
        setHero(h, 'move');
      }
      break;
    }

    case 'ring':
      stepRing(world, h, w, real);
      return;

    case 'stagger':
      friction(h, 18, dt);
      if (h.st > 0.36) setHero(h, h.grounded ? 'move' : 'air');
      break;

    case 'down':
      friction(h, 14, dt);
      if (h.falls >= 3 && world.heroes.length > 1 && world.phase !== 'word') {
        // It takes somebody else to get her up, by now. They only have to be there.
        const friend = world.heroes.find((q) => q !== h && q.state !== 'down');
        if (h.st < 1 || !friend || flat(friend.pos, h.pos) > 1.9) break;
        h.falls = 2;
        getUp(world, h);
        break;
      }
      if (h.st > 2.6 && world.phase !== 'after' && world.phase !== 'over') getUp(world, h);
      break;

    case 'rise':
      friction(h, 30, dt);
      // Alone at last, she takes her time about it.
      if (h.st > (world.ending === 'dead' ? 1.9 : 0.7)) setHero(h, 'move');
      break;

    case 'call':
      friction(h, 60, dt);
      if (h.st > SHOUTS) setHero(h, 'move');
      break;

    case 'speak':
      friction(h, 50, dt);
      if (h.st > 1.6) setHero(h, 'move');
      break;

    case 'held':
      // Somebody else is saying where she goes.
      if (world.phase !== 'gate') friction(h, home(world) || world.cost ? 6 : 90, dt);
      break;

    case 'wedged':
      h.vel.x = h.vel.z = 0;
      break;

    case 'lift':
    case 'lower':
    case 'toss':
    case 'tied':
    case 'utter':
    case 'look':
    case 'offer':
      friction(h, 60, dt);
      break;

    case 'sit':
      h.vel.x = h.vel.z = 0;
      // Whatever she wants to do next, she has to get up to do it.
      // And there are places where somebody would have something to say about it.
      if (h.st > 0.9 && !world.cost?.company && (w.m > 0.5 || h.want.jump > 0 || h.want.strike > 0)) setHero(h, 'move');
      break;
  }

  // Whatever she is in the middle of, the ground still wants her back.
  if (!h.grounded && h.state !== 'air' && h.state !== 'dodge') h.vel.y -= FALL * dt;

  // Every gust there is has something to say to a pair of wings.
  if (winged && world.wind.strength > 0 && h.state !== 'pinned') {
    const push = world.wind.strength * (h.grounded ? 9 : 17) * (0.35 + 0.65 * mightOf(h));
    h.pos.x += world.wind.x * push * dt * 0.5;
    h.pos.z += world.wind.z * push * dt * 0.5;
  }
  if (h.cry?.id === 'fire' && h.cry.strength >= 3) {
    const k = mightOf(h);
    scorch(world, h.pos.x, h.pos.z, 0.55);
    for (const p of world.people) {
      if (!p.belief || p.belief.hero !== h.id || outOfIt(p)) continue;
      const d = flat(p.pos, h.pos);
      if (d > 1.15 + 0.35 * k || d < 1e-3) continue;
      p.vel.x += ((p.pos.x - h.pos.x) / d) * 26 * dt;
      p.vel.z += ((p.pos.z - h.pos.z) / d) * 26 * dt;
      scare(world, p, 0.85 * k * dt, h);
    }
  }

  settle(world, h, dt);

  if (h.tongue && h.cry?.id !== 'arms' && !cursed(world, h, 'spoon') && h.grounded && flat(h.tongue, h.pos) < 1.15) {
    h.tongue = null;
    emit(world, { type: 'pickup', hero: h.id });
  }
  const v = Math.hypot(h.vel.x, h.vel.z);
  if (h.grounded && h.state === 'move' && v > 1) {
    h.moving += v * dt;
    if (h.moving > 1.45) {
      h.moving -= 1.45;
      emit(world, { type: 'step', who: 'hero', id: h.id });
    }
  } else if (v < 0.5) h.moving = 1.1;
}
