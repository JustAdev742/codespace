// The crowd. They keep a ragged ring, push each other forward, get in each other's way, and believe things.

import { ANSEL, BRAM, DUNSTAN, HOB, MAUD, NAN, NOB, PERKIN, WILF } from './folk.ts';
import { aloud, courage, emit, fumble, jostle, knock, outOfIt, rout, say, scare, setState, standing } from './harm.ts';
import { hurt } from './hero.ts';
import { eyeOf } from './knots.ts';
import { glimpse } from './glimpse.ts';
import { ALONE, BACK_AGAIN, BEATEN, CHARGE_YELL, LAST_YELL, MISSED, SHIELD, SHIELD_OF, TAUNT, take } from './lines.ts';
import { bodies, mightOf, topple } from './powers.ts';
import { wayOf } from './road.ts';
import { clear, floorAt, keepIn, pushOut } from './solids.ts';
import { beside } from './valley.ts';
import type { AttackKind, Hero, Person, World } from './types.ts';
import { DEG, approach, clamp, flat, forward, lerp, offWay, turn, wrap, yawTo } from './vec.ts';

const STALK = 1.7;
const ADVANCE = 3.5;
const BACK_OFF = 2.7;
const SCRAMBLE = 4.4;
const FLEE = 5.7;
const RADIUS = 0.34;
/** How long it takes them all to take one step, before anything has started. */
export const TRAMP = 0.95;
/** How long somebody jumps for. */
export const JUMP = 0.42;
/** Who each of them gets behind when it comes to it. Bram is the biggest man there. Nan is not. */
const REFUGE: Partial<Record<number, number>> = { [BRAM]: NAN, [NOB]: HOB, [WILF]: DUNSTAN, [ANSEL]: MAUD, [PERKIN]: BRAM };

const BLOWS: Record<AttackKind, { wind: number; bite: number; after: number; range: number; reach: number }> = {
  thrust: { wind: 0.56, bite: 0.17, after: 0.72, range: 2.5, reach: 1.45 },
  sweep: { wind: 0.62, bite: 0.2, after: 0.78, range: 2, reach: 2.05 },
  charge: { wind: 0.72, bite: 1.05, after: 0.5, range: 6.4, reach: 0.95 },
};

const heroOf = (world: World, p: Person): Hero => world.heroes[p.target] ?? (world.heroes[0] as Hero);

export function nearestHero(world: World, p: Person): Hero {
  let best = world.heroes[0] as Hero;
  // There is no sport in somebody who is lying down, if there is one who isn't.
  const far = (h: Hero): number => flat(h.pos, p.pos) + (h.state === 'down' ? 60 : 0);
  for (const h of world.heroes) if (far(h) < far(best)) best = h;
  return best;
}

export function steer(p: Person, vx: number, vz: number, grip: number, dt: number): void {
  const dx = vx - p.vel.x;
  const dz = vz - p.vel.z;
  const d = Math.hypot(dx, dz);
  const n = d > grip * dt ? (grip * dt) / d : 1;
  p.vel.x += dx * n;
  p.vel.z += dz * n;
}

export function walkTo(world: World, p: Person, x: number, z: number, speed: number, dt: number): number {
  let dx = x - p.pos.x;
  let dz = z - p.pos.z;
  const d = Math.hypot(dx, dz);
  if (d < 0.05) {
    steer(p, 0, 0, 20, dt);
    return d;
  }
  dx /= d;
  dz /= d;
  // Lean round whatever is in the way.
  for (const s of world.solids) {
    if (s.low) continue;
    const ox = s.x - p.pos.x;
    const oz = s.z - p.pos.z;
    const size = Math.max(s.r, Math.hypot(s.hx, s.hz) * 0.8) + 0.7;
    const ahead = ox * dx + oz * dz;
    if (ahead < 0 || ahead > size + 2.2 || ahead > d) continue;
    const side = ox * -dz + oz * dx;
    if (Math.abs(side) < size) {
      const push = ((size - Math.abs(side)) / size) * (side > 0 ? -1 : 1) * 1.4;
      dx += -dz * push;
      dz += dx * push;
    }
  }
  const n = Math.hypot(dx, dz) || 1;
  const v = Math.min(speed, d * 4);
  steer(p, (dx / n) * v, (dz / n) * v, 16, dt);
  return d;
}

export const face = (p: Person, at: { x: number; z: number }, rate: number, dt: number): void => {
  p.yaw = turn(p.yaw, yawTo(p.pos, at), rate * dt);
};

/** Picks somewhere to stand: near enough to jeer, with a gap either side, and preferably a good view. */
function pickSeat(world: World, p: Person, h: Hero): void {
  const high = h.pos.y > world.ground(h.pos.x, h.pos.z) + 1;
  const near = high ? 6.5 : 5.4;
  const far = high ? 10.5 : 9.6;
  let best: { x: number; z: number } | null = null;
  let bestScore = -Infinity;
  const from = yawTo(h.pos, p.pos);
  for (let i = 0; i < 9; i++) {
    const a = from + (i === 0 ? 0 : world.rng.range(-1.3, 1.3));
    const r = world.rng.range(near, far);
    const x = h.pos.x + Math.sin(a) * r;
    const z = h.pos.z + Math.cos(a) * r;
    if (!clear(world, x, z, world.ground(x, z), 0.5)) continue;
    let score = -0.16 * Math.hypot(x - p.pos.x, z - p.pos.z);
    for (const q of world.people) {
      if (q === p || outOfIt(q)) continue;
      const s = q.seat ?? q.pos;
      const d = Math.hypot(s.x - x, s.z - z);
      if (d < 2.1) score -= (2.1 - d) * 1.4;
    }
    const eye = { x, y: world.ground(x, z) + 1.58, z };
    for (const k of h.knots) if (glimpse(eye, k.pos, world).some((s) => s.prop === k.prop)) score += 0.7;
    if (score > bestScore) {
      bestScore = score;
      best = { x, z };
    }
  }
  p.seat = best;
  p.settle = world.rng.range(2.2, 4.6);
}

function pickAttack(world: World, p: Person, d: number): AttackKind {
  if (p.weapon === 'fork') return d > 4.6 && world.rng.chance(0.42) ? 'charge' : 'thrust';
  if (p.weapon === 'crook' || p.weapon === 'club') return d > 5.5 && world.rng.chance(0.25) ? 'charge' : 'sweep';
  return 'sweep';
}

const ATTACKING = new Set<Person['state']>(['approach', 'windup', 'attack']);

/** Decides who has been pushed forward this time. */
export function sendSomeone(world: World, dt: number): void {
  world.nextBlow -= dt;
  if (world.nextBlow > 0 || world.phase === 'last' || world.phase === 'word' || world.phase === 'after' || world.phase === 'over') return;
  const crowd = standing(world);
  const busy = crowd.filter((p) => ATTACKING.has(p.state)).length;
  const most = crowd.length >= 9 ? 3 : 2;
  if (busy >= most) {
    world.nextBlow = 0.25;
    return;
  }
  let best: Person | null = null;
  let bestScore = Infinity;
  for (const p of crowd) {
    if (p.state !== 'watch' || p.belief || p.errand || p.lost) continue;
    const h = nearestHero(world, p);
    if (h.state === 'down' || h.state === 'rise') continue;
    // Somebody with a perfect view of a knot she is standing on is too busy staring.
    if (transfixed(p, h)) continue;
    const d = flat(p.pos, h.pos);
    // Fair play: whoever the player can see goes first.
    const seen = Math.abs(wrap(yawTo(h.pos, p.pos) - h.view)) < 62 * DEG;
    const score = d * 0.5 + (seen ? 0 : 3.2) + (1.2 - p.nerve) * 2 + world.rng.range(0, 2.4);
    if (score < bestScore) {
      bestScore = score;
      best = p;
    }
  }
  if (!best) {
    world.nextBlow = 0.3;
    return;
  }
  const h = nearestHero(world, best);
  best.target = h.id;
  best.attack = pickAttack(world, best, flat(best.pos, h.pos));
  setState(best, 'approach', 3.6);
  world.nextBlow = world.rng.range(0.85, 1.5) * (crowd.length < 5 ? 1.25 : 1);
}

function swingAt(world: World, p: Person, h: Hero): boolean {
  const b = BLOWS[p.attack];
  const dx = h.pos.x - p.pos.x;
  const dz = h.pos.z - p.pos.z;
  const f = forward(p.aim);
  const ahead = dx * f.x + dz * f.z;
  const side = Math.abs(dx * -f.z + dz * f.x);
  if (Math.abs(h.pos.y - p.pos.y) > (p.attack === 'sweep' ? 0.9 : 1.05)) return false;
  if (p.attack === 'sweep') {
    const d = Math.hypot(dx, dz);
    if (d > b.reach || (d > 0.5 && Math.abs(wrap(Math.atan2(dx, dz) - p.aim)) > 68 * DEG)) return false;
  } else if (ahead < -0.25 || ahead > b.reach || side > 0.52) return false;

  if (h.cry?.id === 'arms' && h.cry.strength >= 3 && p.belief) return false;
  if (h.cry?.id === 'arms' && h.cry.strength >= 4) {
    // Somebody else's hand has already got hold of it.
    fumble(p);
    knock(p, -f.x, -f.z, 5, 'toss', 4.6);
    scare(world, p, 0.3, h);
    emit(world, { type: 'power', hero: h.id, cry: 'arms', act: 'catch' });
    return true;
  }
  return hurt(world, h, p, f.x, f.z);
}

function catchOthers(world: World, p: Person): void {
  const f = forward(p.aim);
  for (const q of world.people) {
    if (q === p || q.kind !== 'recruit' || outOfIt(q)) continue;
    const dx = q.pos.x - p.pos.x;
    const dz = q.pos.z - p.pos.z;
    const ahead = dx * f.x + dz * f.z;
    const side = Math.abs(dx * -f.z + dz * f.x);
    if (ahead > 0.2 && ahead < BLOWS[p.attack].reach * 0.9 && side < 0.42) jostle(world, q, p);
  }
}

function react(world: World, p: Person, pool: Parameters<typeof take>[1], chance: number, how: 'shout' | 'talk' | 'mutter'): void {
  if (p.hush <= 0 && world.rng.chance(chance)) say(world, p.id, take(world, pool, p.id), how);
}

/** Whoever is left comes and stands round her, on the side the town is, and leaves the other for whoever is looking. */
export function gather(world: World, h: Hero): void {
  const town = yawTo(h.pos, world.road[world.road.length - 14] ?? world.gate);
  const here = world.people
    .filter((p) => !outOfIt(p) && p.state !== 'gone' && (p.kind === 'recruit' || p.state !== 'silenced'))
    .map((p) => ({ p, a: wrap(yawTo(h.pos, p.pos) - town) }))
    .sort((a, b) => a.a - b.a);
  here.forEach(({ p }, i) => {
    p.belief = null;
    p.errand = null;
    p.target = h.id;
    if (p.state !== 'tossed' && p.state !== 'down' && p.state !== 'stagger') setState(p, 'watch');
    const a = town + 2.3 * (((i + 0.5) / here.length) * 2 - 1);
    const r = (here.length > 7 && i % 2 ? 3.3 : 2.15) + (p.id % 3) * 0.12;
    const at = { x: h.pos.x + Math.sin(a) * r, y: h.pos.y, z: h.pos.z + Math.cos(a) * r };
    pushOut(world, at, RADIUS + 0.1);
    keepIn(world, at, RADIUS + 0.1);
    p.seat = { x: at.x, z: at.z };
  });
  // The three you can see the faces of do the talking.
  world.mourners = here.filter(({ p }) => p.kind === 'recruit').map(({ p }, i, all) => ({ id: p.id, off: Math.abs((i + 0.5) / all.length - 0.5) })).sort((a, b) => a.off - b.off).slice(0, 3).map((x) => x.id);
}

/** She is standing in the one place where this person could see it. */
const transfixed = (p: Person, h: Hero): boolean => h.knots.some((k) => k.pinned && k.witness === p.id);

function watch(world: World, p: Person, dt: number): void {
  const h = nearestHero(world, p);
  p.target = h.id;
  const d = flat(p.pos, h.pos);
  face(p, h.pos, 7, dt);
  p.settle -= dt;
  const down = h.state === 'down';
  if (transfixed(p, h) && !down) {
    // The thread has pulled tight. They couldn't look away if they wanted to.
    p.seat = null;
    p.settle = 0.8;
    steer(p, 0, 0, 20, dt);
    return;
  }
  if (world.ending === 'dead') {
    if (p.seat && walkTo(world, p, p.seat.x, p.seat.z, 2.5, dt) < 0.12) steer(p, 0, 0, 20, dt);
    return;
  }
  if (down) {
    // Everybody comes for a look. Nobody comes too close.
    const f = yawTo(h.pos, p.pos);
    const r = 2.6 + (p.id % 3) * 0.75;
    walkTo(world, p, h.pos.x + Math.sin(f) * r, h.pos.z + Math.cos(f) * r, 2.4, dt);
    return;
  }
  if (p.lost && world.phase === 'fight') {
    setState(p, 'fetch');
    return;
  }
  if (d < 3.9 && h.state !== 'ring') {
    const a = yawTo(h.pos, p.pos);
    const v = BACK_OFF * clamp((4.4 - d) / 1.4, 0.3, 1);
    steer(p, Math.sin(a) * v, Math.cos(a) * v, 14, dt);
    p.seat = null;
    return;
  }
  if (world.phase === 'cornered') {
    // In they come: all of them, together, a step at a time.
    const beat = Math.max(0, Math.sin((world.phaseT / TRAMP) * Math.PI * 2));
    if (p.seat && !world.waiting && flat(p.pos, p.seat) > 0.12) walkTo(world, p, p.seat.x, p.seat.z, 4.4 * beat * beat, dt);
    else steer(p, 0, 0, 20, dt);
    p.settle = Math.max(p.settle, 1);
    return;
  }
  if (p.seat) {
    const left = walkTo(world, p, p.seat.x, p.seat.z, d > 11 ? ADVANCE : d > 9 ? 2.6 : STALK, dt);
    if (left < 0.3 || p.settle < -4) {
      p.seat = null;
      p.settle = world.rng.range(1.8, 4.5);
    }
    return;
  }
  steer(p, 0, 0, 14, dt);
  if (p.settle <= 0 && (d > 10 || d < 4.8 || world.rng.chance(0.3 * dt * 6))) pickSeat(world, p, h);
}

function approachHero(world: World, p: Person, dt: number): void {
  const h = heroOf(world, p);
  const b = BLOWS[p.attack];
  const d = flat(p.pos, h.pos);
  face(p, h.pos, 9, dt);
  // The thread pulls tight halfway there, and they forget what they were running for.
  if (p.st > p.hold || h.state === 'down' || h.state === 'rise' || transfixed(p, h)) {
    setState(p, 'watch');
    return;
  }
  // Up on the wain she is out of reach, so they gather at the wheels and jab.
  const stop = p.attack === 'charge' ? b.range : b.range - 0.35;
  if (d <= b.range && (p.attack !== 'charge' || d > 3)) {
    setState(p, 'windup', b.wind * world.rng.range(0.94, 1.12));
    emit(world, { type: 'tell', who: p.id, attack: p.attack });
    react(world, p, world.phase === 'last' ? LAST_YELL : CHARGE_YELL, world.phase === 'last' ? 0.8 : 0.5, 'shout');
    return;
  }
  if (p.attack === 'charge' && d <= 3) p.attack = p.weapon === 'fork' ? 'thrust' : 'sweep';
  const a = yawTo(h.pos, p.pos);
  walkTo(world, p, h.pos.x + Math.sin(a) * stop * 0.9, h.pos.z + Math.cos(a) * stop * 0.9, ADVANCE + (world.phase === 'last' ? -0.6 : 0), dt);
}

function attack(world: World, p: Person, dt: number): void {
  const h = heroOf(world, p);
  const b = BLOWS[p.attack];
  const f = forward(p.aim);
  const speed = p.attack === 'thrust' ? 8.5 * (1 - p.st / b.bite) + 2 : p.attack === 'charge' ? 7.4 : 2.2;
  steer(p, f.x * speed, f.z * speed, 200, dt);
  p.yaw = p.aim;
  if (!p.landed) {
    if (p.attack !== 'sweep' || p.st > 0.06) {
      if (swingAt(world, p, h)) p.landed = true;
      else if (p.attack !== 'sweep') catchOthers(world, p);
    }
  }
  if (p.st < b.bite && !(p.landed && p.attack === 'charge')) return;
  if (p.landed) setState(p, 'recover', b.after * 0.8);
  else if (p.attack === 'charge') {
    // Nothing there to stop him but the ground.
    setState(p, 'down', 1.35);
    emit(world, { type: 'thump', who: p.id });
    react(world, p, MISSED, 0.4, 'talk');
  } else {
    setState(p, 'recover', b.after);
    react(world, p, MISSED, 0.16, 'talk');
  }
}

/** How long ago somebody started believing it. */
export const sinceBelief = (world: World, p: Person): number => (p.belief ? world.t - p.belief.since : Infinity);

/** Gets behind somebody, if this is one of those who would and there is anybody left to get behind. */
function cower(world: World, p: Person, h: Hero, dt: number): boolean {
  const first = REFUGE[p.id];
  if (first === undefined) return false;
  const fit = (q: Person | undefined): q is Person => q !== undefined && q !== p && q.kind === 'recruit' && q.behind !== p.id && (q.state === 'believe' || q.state === 'watch') && flat(q.pos, p.pos) < 7.5 && flat(q.pos, h.pos) > 2.6;
  let it = world.people.find((q) => q.id === p.behind);
  if (!fit(it)) {
    it = world.people.find((q) => q.id === first);
    if (!fit(it)) it = world.people.filter((q) => fit(q) && REFUGE[q.id] === undefined).sort((a, b) => flat(a.pos, p.pos) - flat(b.pos, p.pos))[0];
    if (!it) {
      p.behind = null;
      return false;
    }
    p.behind = it.id;
  }
  const d = flat(it.pos, h.pos) || 1;
  const x = it.pos.x + ((it.pos.x - h.pos.x) / d) * 0.78;
  const z = it.pos.z + ((it.pos.z - h.pos.z) / d) * 0.78;
  const left = walkTo(world, p, x, z, SCRAMBLE, dt);
  if (left < 0.6 && !p.landed) {
    p.landed = true;
    const shield = it;
    // Whoever it is has something to say about that.
    if (shield.hush <= 0) aloud(world, 1.1, () => say(world, shield.id, SHIELD_OF.find(([a, b, l]) => a === shield.id && b === p.id && (a !== BRAM || shield.behind === NAN) && !world.used.has(l) && world.used.add(l))?.[2] ?? take(world, SHIELD, shield.id), 'talk'));
  }
  return true;
}

/** Goes back for what they dropped, now that there is nobody burning in the way. */
function fetch(world: World, p: Person, dt: number): void {
  const at = p.lost;
  if (!at) {
    setState(p, 'watch');
    return;
  }
  if (p.landed) {
    // Bending down for it.
    steer(p, 0, 0, 24, dt);
    if (p.st > 0.3) p.armed = true;
    if (p.st > 0.6) {
      p.lost = null;
      setState(p, 'watch');
    }
    return;
  }
  const left = walkTo(world, p, at.x, at.z, 3.4, dt);
  if (left > 0.6) face(p, at, 10, dt);
  if (left < 0.5 || p.st > 6) {
    p.landed = true;
    p.st = 0;
  }
}

/** Frightened out of their wits, and still not quite able to leave. */
function believe(world: World, p: Person, dt: number): void {
  const h = heroOf(world, p);
  if (!p.belief) {
    setState(p, 'watch');
    return;
  }
  const k = mightOf(h);
  const d = flat(p.pos, h.pos);
  face(p, h.pos, 8, dt);
  // Just looking at it costs something.
  scare(world, p, 0.012 * k * dt, h);
  if (p.state !== 'believe') return;
  if (sinceBelief(world, p) < JUMP) {
    steer(p, 0, 0, 7, dt);
    return;
  }
  if (d > 3.6 && cower(world, p, h, dt)) return;
  const safe = 4.6 + 2.6 * k;
  if (d > safe) {
    steer(p, 0, 0, 12, dt);
    return;
  }
  let a = yawTo(h.pos, p.pos);
  // Slide along the edge of the field rather than standing in it.
  const out = Math.hypot(p.pos.x, p.pos.z);
  if (out > world.radius - 2.2) {
    const rim = Math.atan2(p.pos.x, p.pos.z);
    const side = Math.sign(wrap(a - rim)) || (p.id % 2 ? 1 : -1);
    a = rim + side * 100 * DEG;
  }
  const v = d < 3.4 ? SCRAMBLE * (0.72 + 0.28 * k) : BACK_OFF;
  if (d < 3.4 && k > 0.4) p.yaw = turn(p.yaw, a, 10 * dt);
  steer(p, Math.sin(a) * v, Math.cos(a) * v, 15, dt);
  // Going backwards in the dark over stubble.
  if (Math.hypot(p.vel.x, p.vel.z) > 2 && world.rng.chance(0.1 * dt)) {
    setState(p, 'down', 0.9);
    emit(world, { type: 'thump', who: p.id });
  }
}

function flee(world: World, p: Person, dt: number): void {
  const d = Math.hypot(p.pos.x, p.pos.z);
  let a: number;
  if (d < world.radius - 1) {
    // Away from her, and out by the shortest way that isn't through her.
    const h = heroOf(world, p);
    const away = yawTo(h.pos, p.pos);
    const outward = d > 0.5 ? Math.atan2(p.pos.x, p.pos.z) : away;
    a = outward + wrap(away - outward) * 0.45;
  } else a = Math.atan2(p.pos.x, p.pos.z);
  walkTo(world, p, p.pos.x + Math.sin(a) * 5, p.pos.z + Math.cos(a) * 5, FLEE * (0.92 + (p.id % 5) * 0.03), dt);
  if (Math.hypot(p.vel.x, p.vel.z) > 0.5) p.yaw = turn(p.yaw, Math.atan2(p.vel.x, p.vel.z), 12 * dt);
  if (d > world.radius + 17) setState(p, 'gone');
}

function lastMan(world: World, p: Person, dt: number): void {
  const h = heroOf(world, p);
  if (p.lost) {
    // He would like it understood that he had only put it down.
    setState(p, 'fetch');
    return;
  }
  if (p.state === 'watch') {
    face(p, h.pos, 8, dt);
    const d = flat(p.pos, h.pos);
    if (world.faced < 0) {
      // He looks round for the others. It takes about as long as you would think.
      steer(p, 0, 0, 14, dt);
      if (world.phaseT < 0.5) return;
      world.faced = world.t;
      setState(p, 'watch', 4.4);
      say(world, p.id, take(world, ALONE, p.id), 'talk');
      return;
    }
    if (world.t - world.faced < 2.3 && d > 2.2) {
      steer(p, 0, 0, 12, dt);
      return;
    }
    const a = yawTo(h.pos, p.pos) + 0.35 * (p.id % 2 ? 1 : -1);
    if (d < 3.2) steer(p, Math.sin(a) * 1.9, Math.cos(a) * 1.9, 12, dt);
    else walkTo(world, p, h.pos.x + Math.sin(a) * 4, h.pos.z + Math.cos(a) * 4, 2.4, dt);
    if (p.st > p.hold && h.state !== 'down' && h.state !== 'rise' && h.state !== 'ring') {
      p.attack = pickAttack(world, p, d);
      setState(p, 'approach', 3);
    }
  }
}

/** One person, on their own, with nobody left to believe anything. */
export function beginLast(world: World): void {
  const p = standing(world)[0];
  if (!p) return;
  world.phase = 'last';
  world.phaseT = 0;
  // A fair fight, and long enough to be one.
  p.nerve = 0.74;
  p.errand = null;
  if (p.belief) p.belief.until = Math.min(p.belief.until, world.t + 0.8);
  if (['watch', 'believe', 'approach', 'windup', 'awed', 'errand', 'fetch', 'return'].includes(p.state)) setState(p, 'watch', 2.6);
  else p.hold = Math.max(p.hold, 0);
  p.hush = 0;
  world.faced = -1;
  emit(world, { type: 'last', who: p.id });
}

export function beat(world: World, p: Person): void {
  setState(p, 'beaten');
  p.armed = false;
  p.belief = null;
  p.hush = 0;
  world.phase = 'word';
  world.phaseT = 0;
  emit(world, { type: 'beaten', who: p.id });
  say(world, p.id, take(world, BEATEN, p.id), 'talk');
}

export function stepPerson(world: World, p: Person, dt: number): void {
  if (p.state === 'gone') return;
  p.hush = Math.max(0, p.hush - dt);
  if (p.freeze > 0) {
    p.freeze -= dt;
    return;
  }
  p.st += dt;
  const h = heroOf(world, p);
  // Nerves mend, given a quiet minute.
  if (!p.belief && p.kind === 'recruit' && world.phase !== 'last') p.nerve = Math.max(p.nerve, approach(p.nerve, p.bold * 0.85 * courage(standing(world).length), 0.005 * dt));

  switch (p.state) {
    case 'watch':
      if (p.belief) setState(p, 'believe');
      else if (world.phase === 'last') lastMan(world, p, dt);
      else watch(world, p, dt);
      break;
    case 'approach':
      approachHero(world, p, dt);
      break;
    case 'windup': {
      steer(p, 0, 0, 24, dt);
      if (p.st < p.hold * 0.72) face(p, h.pos, 8, dt);
      if (p.st >= p.hold) {
        p.aim = p.yaw;
        setState(p, 'attack');
        emit(world, { type: 'lunge', who: p.id, attack: p.attack });
      }
      break;
    }
    case 'attack':
      attack(world, p, dt);
      break;
    case 'recover':
      steer(p, 0, 0, 18, dt);
      if (p.st >= p.hold) setState(p, 'watch', world.rng.range(0.5, 1.1));
      break;
    case 'stagger':
      steer(p, 0, 0, 11, dt);
      if (p.st >= p.hold) {
        if (p.nerve <= 0 && world.phase !== 'last') rout(world, p, h);
        else setState(p, 'watch', world.phase === 'last' ? 0.7 : 0);
      }
      break;
    case 'down':
      steer(p, 0, 0, 9, dt);
      if (p.st >= p.hold) {
        if (p.nerve <= 0 && world.phase !== 'last') rout(world, p, h);
        else setState(p, 'watch', world.phase === 'last' ? 0.8 : 0);
      }
      break;
    case 'tossed': {
      p.vel.y -= 17 * dt;
      p.pos.y += p.vel.y * dt;
      const floor = world.ground(p.pos.x, p.pos.z);
      if (p.pos.y <= floor && p.vel.y < 0) {
        p.pos.y = floor;
        p.vel.y = 0;
        emit(world, { type: 'thump', who: p.id });
        if (p.nerve <= 0 && standing(world).length > 1) {
          setState(p, 'down', 0.35);
        } else setState(p, 'down', 1.1);
      }
      break;
    }
    case 'awed':
      steer(p, 0, 0, 40, dt);
      face(p, h.pos, 9, dt);
      if (p.st >= p.hold) setState(p, p.belief ? 'believe' : 'watch');
      break;
    case 'shout':
      steer(p, 0, 0, 30, dt);
      face(p, h.pos, 12, dt);
      if (p.st >= p.hold) setState(p, p.belief ? 'believe' : 'watch');
      break;
    case 'believe':
      believe(world, p, dt);
      break;
    case 'errand': {
      const q = world.props.find((r) => r.id === p.errand);
      if (!q?.on || q.shape === 'sky') {
        p.errand = null;
        setState(p, 'watch');
        break;
      }
      const left = walkTo(world, p, q.x, q.z, 5, dt);
      face(p, q, 9, dt);
      if (left < 1.05) {
        topple(world, q.id, p.id);
        p.errand = null;
        setState(p, 'recover', 0.5);
      } else if (p.st > 6) {
        p.errand = null;
        setState(p, 'watch');
      }
      break;
    }
    case 'fetch':
      fetch(world, p, dt);
      break;
    case 'return': {
      const left = walkTo(world, p, h.pos.x, h.pos.z, 3.4, dt);
      face(p, h.pos, 6, dt);
      if (left < 8) {
        setState(p, 'watch');
        say(world, p.id, take(world, BACK_AGAIN, p.id), 'talk');
      }
      break;
    }
    case 'flee':
      flee(world, p, dt);
      break;
    case 'beaten': {
      // Backwards, on the seat of his trousers.
      const d = flat(p.pos, h.pos);
      face(p, h.pos, 6, dt);
      const a = yawTo(h.pos, p.pos);
      const v = d < 2.6 ? 0.8 : 0;
      steer(p, Math.sin(a) * v, Math.cos(a) * v, 6, dt);
      break;
    }
    case 'puffed':
      // Bent double, with his hands on his knees.
      steer(p, 0, 0, 14, dt);
      if (p.st >= p.hold) {
        setState(p, 'released');
        p.st = 2;
      }
      break;
    case 'sat':
      steer(p, 0, 0, 14, dt);
      break;
    case 'released': {
      const way = world.country && p.st > 0.9 ? wayOf(world, p) : null;
      if (way) {
        walkTo(world, p, way.x, way.z, lerp(Math.min(3, way.pace), way.pace, clamp((p.st - 0.9) / 0.8, 0, 1)), dt);
        if (Math.hypot(p.vel.x, p.vel.z) > 0.5) p.yaw = turn(p.yaw, Math.atan2(p.vel.x, p.vel.z), 10 * dt);
        break;
      }
      // One of them runs. All of them together only walk, when they are ready, talking.
      const slow = world.ending === 'dead';
      // He has something to ask first.
      const from = slow ? p.hold : 0.9;
      if (p.st < from) {
        steer(p, 0, 0, 10, dt);
        break;
      }
      // Out by the gate, and down the road to town.
      const { road } = world;
      const past = Math.hypot(p.pos.x, p.pos.z) > world.radius - 1.2;
      const on = offWay(road, p.pos.x, p.pos.z);
      // They live up the hill. It isn't only one house.
      const home = world.country && past && on.i > 23 + (p.id % 5) * 2 ? downHill(on.i) : null;
      const to = home ?? road[past ? Math.min(road.length - 1, Math.floor(on.i) + 3) : 0] ?? world.gate;
      if (home && on.d > 11) setState(p, 'gone');
      const go = clamp((p.st - from) / 0.8, 0, 1);
      walkTo(world, p, to.x, to.z, slow ? lerp(0.6, (world.country ? 3.1 : 2.25) + 0.14 * (p.id % 4), go) : lerp(3, 6.8, go), dt);
      if (Math.hypot(p.vel.x, p.vel.z) > 0.5) p.yaw = turn(p.yaw, Math.atan2(p.vel.x, p.vel.z), 10 * dt);
      break;
    }
    case 'cold':
      steer(p, 0, 0, 12, dt);
      break;
    default:
      break;
  }

  const walking = ON_FOOT.has(p.state);
  if (p.round) {
    p.round.t -= dt;
    if (p.round.t <= 0 || !walking) p.round = null;
    else {
      const v = Math.max(2.6, Math.hypot(p.vel.x, p.vel.z));
      p.vel.x = Math.sin(p.round.a) * v;
      p.vel.z = Math.cos(p.round.a) * v;
    }
  }
  const from = { x: p.pos.x, z: p.pos.z };
  p.pos.x += p.vel.x * dt;
  p.pos.z += p.vel.z * dt;
  if (p.state !== 'flee' && p.state !== 'released') {
    if (p.kind === 'recruit' || p.state !== 'leave') keepIn(world, p.pos, RADIUS);
  }
  pushOut(world, p.pos, RADIUS);
  if (p.state !== 'tossed') p.pos.y = floorAt(world, p.pos.x, p.pos.z, Math.min(p.pos.y, world.ground(p.pos.x, p.pos.z) + 0.3));

  const meant = Math.hypot(p.vel.x, p.vel.z) * dt;
  const went = Math.hypot(p.pos.x - from.x, p.pos.z - from.z);
  p.stuck = walking && meant > 0.7 * dt && went < meant * 0.4 ? p.stuck + dt : Math.max(0, p.stuck - dt);
  if (p.stuck > 0.25 && !p.round) wayRound(world, p);
  p.stride += went;
  if (walking && p.stride > 0.8 + 0.1 * Math.min(6, went / dt)) {
    p.stride = 0;
    emit(world, { type: 'step', who: 'person', id: p.id });
  }
}

/** States in which somebody's feet are their own. */
/** Off the road, away from the river, and home. */
const downHill = (i: number): { x: number; z: number } => beside(i, -15);

const ON_FOOT = new Set<Person['state']>(['watch', 'approach', 'believe', 'awed', 'errand', 'fetch', 'return', 'flee', 'released', 'leave']);

/** Walked into a corner. Back out of it by whichever side is clear. */
function wayRound(world: World, p: Person): void {
  const a = Math.atan2(p.vel.x, p.vel.z);
  p.stuck = 0;
  for (const deg of [65, 100, 140])
    for (const s of p.id % 2 ? [1, -1] : [-1, 1]) {
      const b = a + s * deg * DEG;
      const far = [0.6, 1.2, 1.8].every((d) => clear(world, p.pos.x + Math.sin(b) * d, p.pos.z + Math.cos(b) * d, p.pos.y, RADIUS));
      if (!far) continue;
      p.round = { a: b, t: 0.6 };
      return;
    }
  p.round = { a: a + Math.PI, t: 0.5 };
}

/** Nobody stands inside anybody else. */
export function elbowRoom(world: World): void {
  const here = world.people.filter((p) => p.state !== 'gone' && p.state !== 'tossed' && p.state !== 'lent');
  for (let i = 0; i < here.length; i++) {
    const a = here[i] as Person;
    for (let j = i + 1; j < here.length; j++) {
      const b = here[j] as Person;
      const dx = b.pos.x - a.pos.x;
      const dz = b.pos.z - a.pos.z;
      const d = Math.hypot(dx, dz);
      const min = a.state === 'watch' && b.state === 'watch' ? 1.05 : 0.7;
      if (d >= min || d < 1e-4) continue;
      const push = (min - d) * 0.25;
      a.pos.x -= (dx / d) * push;
      a.pos.z -= (dz / d) * push;
      b.pos.x += (dx / d) * push;
      b.pos.z += (dz / d) * push;
    }
    for (const h of bodies(world)) {
      // And nobody bumps into a ghost.
      if (h.state === 'burst' || h.state === 'climb' || h.state === 'dodge' || h.cry?.id === 'ghost' || Math.abs(h.pos.y - a.pos.y) > 1.2) continue;
      const dx = a.pos.x - h.pos.x;
      const dz = a.pos.z - h.pos.z;
      const d = Math.hypot(dx, dz);
      if (d >= 0.72 || d < 1e-4) continue;
      const push = 0.72 - d;
      a.pos.x += (dx / d) * push * 0.75;
      a.pos.z += (dz / d) * push * 0.75;
      if (h.state !== 'ring') {
        h.pos.x -= (dx / d) * push * 0.25;
        h.pos.z -= (dz / d) * push * 0.25;
      }
    }
  }
  const [one, two] = world.heroes;
  if (one && two) apart(one, two);
}

const ON_THEIR_FEET = new Set<Hero['state']>(['move', 'air', 'strike', 'ring', 'stagger']);
/** Two of them, and only so much coat to go round. Whoever is standing still on purpose is left where they are. */
function apart(a: Hero, b: Hero): void {
  if (!ON_THEIR_FEET.has(a.state) || !ON_THEIR_FEET.has(b.state) || Math.abs(a.pos.y - b.pos.y) > 1.2) return;
  const d = flat(a.pos, b.pos);
  if (d >= ELBOWS) return;
  const way = d > 1e-3 ? yawTo(a.pos, b.pos) : a.yaw + Math.PI / 2;
  const push = Math.min(0.06, (ELBOWS - d) * 0.5);
  const [mine, theirs] = a.state === b.state || (a.state !== 'ring' && b.state !== 'ring') ? [0.5, 0.5] : a.state === 'ring' ? [0, 1] : [1, 0];
  a.pos.x -= Math.sin(way) * push * mine;
  a.pos.z -= Math.cos(way) * push * mine;
  b.pos.x += Math.sin(way) * push * theirs;
  b.pos.z += Math.cos(way) * push * theirs;
}
const ELBOWS = 0.74;

export function chatter(world: World, dt: number): void {
  world.nextTalk -= dt;
  if (world.nextTalk > 0 || world.phase !== 'fight') return;
  world.nextTalk = world.rng.range(2.6, 5);
  const quiet = standing(world).filter((p) => p.state === 'watch' && !p.belief && p.hush <= 0);
  if (quiet.length < 2 || world.heroes.some((h) => h.cry)) return;
  const p = world.rng.pick(quiet);
  say(world, p.id, take(world, TAUNT, p.id), 'talk');
}

export { eyeOf };
