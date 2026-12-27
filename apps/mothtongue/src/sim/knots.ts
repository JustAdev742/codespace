// Gold knots: the places where a misreading is possible.
//
// Each one is worked out backwards from a pair of eyes and a prop, then checked with the same
// Glimpse that will judge the hero standing on it.

import { CRIES } from './cries.ts';
import { EYE, FORGIVE, GIANT, TOO_NEAR, glimpse, inPool, shadowOnWall } from './glimpse.ts';
import { clear, over } from './solids.ts';
import { tieFrames } from './friend.ts';
import { PELL, herSights, looking } from './pell.ts';
import type { CryId, Eyes, Hero, Knot, Person, Phase, PoolProp, Prop, ShadeProp, Sight, SkyProp, StandingProp, World } from './types.ts';
import { clamp, flat, forward, rightOf, wrap, type Vec3 } from './vec.ts';

export const KNOT_R = 1.2;
export const KNOT_APART = 5;
/** On a stage there isn't the room. */
const apart = (world: World): number => (world.phase === 'stage' ? 1.7 : KNOT_APART);
/** Once a hero is this close, a knot stays where it is. */
export const KNOT_HOLDS = 2;
export const KNOTS_SHOWN = 4;
const REFRESH = 0.16;

export const eyeOf = (p: Pick<Eyes, 'pos' | 'high'>): Vec3 => ({ x: p.pos.x, y: p.pos.y + (p.high ?? EYE), z: p.pos.z });

const STARING = new Set(['watch', 'awed', 'recover', 'approach', 'believe', 'return', 'windup', 'errand', 'fetch']);
const HERALD_STARING = new Set(['enter', 'stroll', 'inhale', 'proclaim', 'silenced']);

/** Whether this person could be the one who sees it: on their feet, looking, and not already fooled by it. */
export function couldSee(p: Person, cry: CryId): boolean {
  if (p.spent.includes(cry)) return false;
  return p.kind === 'herald' ? HERALD_STARING.has(p.state) : STARING.has(p.state);
}

/** People who have not fallen for this yet and are still on the field. */
export function fresh(world: World, cry: CryId): number {
  let n = 0;
  for (const p of world.people) {
    if (p.kind === 'recruit' && p.state !== 'gone' && p.state !== 'flee' && !p.spent.includes(cry)) n++;
  }
  return n;
}

export interface Onlooker {
  who: Eyes;
  sight: Sight;
}

/**
 * Who would shout, and what, if the hero struck a pose at this spot right now. The nearest believer
 * who can see it; on a knot, the knot's own misreading comes first.
 */
export function whoWouldShout(world: World, hero: Hero, at: Vec3 = hero.pos): Onlooker | null {
  const on = knotAt(hero, at);
  let best: Onlooker | null = null;
  let bestRank = Infinity;
  for (const p of world.people) {
    const sights = glimpse(eyeOf(p), at, world);
    for (const s of sights) {
      // Nobody screams that she is on fire when she is already on fire, or to people who have all heard it.
      if (s.cry === hero.cry?.id || !couldSee(p, s.cry) || fresh(world, s.cry) === 0) continue;
      // The Herald's word is worth a crowd, so when he can see it, he is the one who does.
      const rank = s.dist + (on && s.prop !== on.prop ? 100 : 0) - (p.kind === 'herald' ? 50 : 0) - s.slack * 0.05;
      if (rank < bestRank) {
        bestRank = rank;
        best = { who: p, sight: s };
      }
    }
  }
  // And there is somebody on the wall. If it is her knot, it is her that says it.
  const up = looking(world);
  if (up)
    for (const s of herSights(world, up, hero, at)) {
      const rank = s.dist + (on && s.prop !== on.prop ? 100 : 0) - (on?.witness === PELL ? 50 : 0) - s.slack * 0.05;
      if (rank < bestRank) {
        bestRank = rank;
        best = { who: up, sight: s };
      }
    }
  return best;
}

export function knotAt(hero: Hero, at: Vec3 = hero.pos): Knot | null {
  let best: Knot | null = null;
  let near = KNOT_R;
  for (const k of hero.knots) {
    const d = flat(k.pos, at);
    if (d <= near && Math.abs(k.pos.y - at.y) < 0.8) {
      near = d;
      best = k;
    }
  }
  return best;
}

/** Seconds a stride past the knot can still be taken back. */
export const KNOT_FORGIVES = 0.4;

/**
 * The knot a ring would use: the one underfoot, or the one she has only just run off the edge of. It
 * has to have been there long enough to be seen, so that nobody ever gets a Cry by accident.
 */
export function knotFor(hero: Hero): Knot | null {
  const under = knotAt(hero);
  const on = under && under.age > 0 ? under : null;
  if (on || !hero.onKnot || hero.onKnot.ago > KNOT_FORGIVES) return on;
  const last = hero.knots.find((k) => k.id === hero.onKnot?.id);
  return last && flat(last.pos, hero.pos) < KNOT_HOLDS + 0.2 && Math.abs(last.pos.y - hero.pos.y) < 0.8 ? last : null;
}

function standingSpots(world: World, eye: Vec3, p: StandingProp): Vec3[] {
  const dx = eye.x - p.x;
  const dz = eye.z - p.z;
  const d = Math.hypot(dx, dz);
  const out: Vec3[] = [];
  for (const share of [0.35, 0.15, 0.6, 0.85]) {
    const s = p.gap[0] + (p.gap[1] - p.gap[0]) * share;
    if (d - s < TOO_NEAR + 0.5) continue;
    const x = p.x + (dx / d) * s;
    const z = p.z + (dz / d) * s;
    out.push({ x, y: world.ground(x, z), z });
  }
  return out;
}

const alight = (world: World, id: string): boolean => world.burning.some((b) => b.prop === id);

function skySpots(world: World, eye: Vec3, p: SkyProp): Vec3[] {
  const f = forward(p.az);
  let best: Vec3 | null = null;
  let miss = FORGIVE;
  for (const s of world.solids) {
    // Nobody ties anything to hay that is on fire.
    if (!s.stand || s.y1 < eye.y - EYE + (world.upland ? 1 : 1.4) || alight(world, s.id)) continue;
    for (let t = 3.6; t < 22; t += 0.3) {
      const x = eye.x + f.x * t;
      const z = eye.z + f.z * t;
      if (!over(s, x, z, -0.35)) continue;
      const el = Math.atan2(s.y1 + 1.42 - eye.y, t);
      const m = Math.abs(el - p.el);
      if (m < miss) {
        miss = m;
        best = { x, y: s.y1, z };
      }
    }
  }
  return best ? [best] : [];
}

function shadeSpots(world: World, eye: Vec3, p: ShadeProp): Vec3[] {
  const n = forward(p.wall.yaw);
  const side = rightOf(p.wall.yaw);
  const lamp = (p.x - p.wall.x) * n.x + (p.z - p.wall.z) * n.z;
  let best: Vec3 | null = null;
  let miss = Infinity;
  for (const grow of [3.2, 2.7, 3.8, GIANT + 0.15]) {
    const out = lamp / grow;
    for (let a = -1.2; a <= 1.21; a += 0.2) {
      const x = p.x - n.x * out + side.x * a;
      const z = p.z - n.z * out + side.z * a;
      const spot = shadowOnWall(p, x, z);
      if (!spot || Math.abs(spot.along) > p.wall.half - 0.9) continue;
      const m =
        Math.abs(
          wrap(Math.atan2(spot.x - eye.x, spot.z - eye.z) - Math.atan2(x - eye.x, z - eye.z)),
        ) +
        Math.abs(grow - 3.2) * 0.01;
      if (m < miss) {
        miss = m;
        best = { x, y: world.ground(x, z), z };
      }
    }
  }
  return best ? [best] : [];
}

/** Anywhere in the middle of the mist would do. With water it is the near bank of it, wherever they are looking from. */
function poolSpots(world: World, eye: Vec3, p: PoolProp): Vec3[] {
  const out: Vec3[] = [];
  const put = (x: number, z: number): void => void out.push({ x, y: world.ground(x, z), z });
  if (p.over) {
    const far = 0.42 * (p.r || Math.min(p.hx, p.hz));
    for (const [a, b] of [[0, 0], [1, 0], [-1, 0], [0, 1], [0, -1]] as const) put(p.x + a * far, p.z + b * far);
    return out;
  }
  const [f, r] = [forward(p.yaw), rightOf(p.yaw)];
  for (const share of [0, 0.3, -0.3, 0.6, -0.6]) {
    const at = { x: p.x + r.x * p.hx * share, z: p.z + r.z * p.hx * share };
    const d = Math.hypot(eye.x - at.x, eye.z - at.z) || 1;
    const [ux, uz] = [(eye.x - at.x) / d, (eye.z - at.z) / d];
    // Out of it, on the side they are on, and a step further.
    let t = 0;
    while (t < d && inPool(p, at.x + ux * t, at.z + uz * t) > 0) t += 0.15;
    if (Math.abs((at.x + ux * t - p.x) * f.x + (at.z + uz * t - p.z) * f.z) < p.hz * 0.9) continue;
    put(at.x + ux * (t + 0.55), at.z + uz * (t + 0.55));
  }
  return out;
}

/** Places a hero could stand to be mistaken for this prop by someone looking from `eye`. */
export function spotsFor(world: World, eye: Vec3, p: Prop): Vec3[] {
  switch (p.shape) {
    case 'standing':
      return standingSpots(world, eye, p);
    case 'sky':
      return skySpots(world, eye, p);
    case 'shade':
      return shadeSpots(world, eye, p);
    case 'pool':
      return poolSpots(world, eye, p);
    default:
      return [];
  }
}

/** When there is a crowd to be taken for something in front of. */
const CROWDED = new Set<Phase>(['cornered', 'fight', 'pass', 'stage']);
export const crowded = (world: World): boolean => CROWDED.has(world.phase) || world.cost?.scene === 'back';

const RING: readonly (readonly [number, number])[] = [0, 1, 2, 3, 4, 5].map((i) => {
  const a = (i / 6) * Math.PI * 2;
  return [Math.cos(a) * 0.85, Math.sin(a) * 0.85] as const;
});

/** How much sloppiness a spot forgives: the share of nearby footing from which it would still work. */
function sturdy(world: World, eye: Vec3, spot: Vec3, prop: string): number {
  let ok = 0;
  for (const [dx, dz] of RING) {
    if (glimpse(eye, { x: spot.x + dx, y: spot.y, z: spot.z + dz }, world, prop).length > 0) ok++;
  }
  return ok / RING.length;
}

interface Offer {
  prop: Prop;
  cry: CryId;
  pos: Vec3;
  witness: number;
  score: number;
}

/** The one place in the field that would do for whoever is on the wall, by whatever name she would give it. */
function herOffer(world: World, hero: Hero, taken: readonly Knot[]): Offer | null {
  const up = looking(world);
  if (!up) return null;
  const eye = eyeOf(up);
  let best: Offer | null = null;
  for (const prop of world.props) {
    if (!prop.on) continue;
    for (const pos of spotsFor(world, eye, prop)) {
      if (!clear(world, pos.x, pos.z, pos.y, 0.42)) continue;
      if (taken.some((k) => flat(k.pos, pos) < apart(world))) continue;
      const sight = herSights(world, up, hero, pos).find((s) => s.prop === prop.id);
      if (!sight) continue;
      const away = flat(hero.pos, pos);
      const score = 2.2 * sturdy(world, eye, pos, prop.id) + 0.12 * Math.min(sight.slack, 8) + prop.draw - (world.record.some((d) => d.cry === sight.cry) ? 1 : 0) - Math.max(0, away - 9) * 0.12 - (away < 3 ? 0.8 : 0);
      if (!best || score > best.score) best = { prop, cry: sight.cry, pos, witness: PELL, score };
    }
  }
  return best;
}

function offers(world: World, hero: Hero): Offer[] {
  const out: Offer[] = [];
  const crowd = Math.max(1, world.people.filter((p) => p.kind === 'recruit' && p.state !== 'gone' && p.state !== 'flee').length);
  // There is only one of them that somebody has paid to hear about. The others are only there to be wrong.
  const asked = world.cost?.scene === 'back' ? world.cost.visit?.thing : null;
  for (const prop of world.props) {
    if (!prop.on || prop.cry === hero.cry?.id) continue;
    const audience = fresh(world, prop.cry);
    if (audience === 0) continue;
    const doneBefore = world.record.some((d) => d.cry === prop.cry);
    let best: Offer | null = null;
    for (const p of world.people) {
      if (!couldSee(p, prop.cry)) continue;
      const eye = eyeOf(p);
      for (const pos of spotsFor(world, eye, prop)) {
        if (!clear(world, pos.x, pos.z, pos.y, 0.42)) continue;
        const sight = glimpse(eye, pos, world, prop.id)[0];
        if (!sight) continue;
        const away = flat(hero.pos, pos);
        if (world.upland && away > 26) continue;
        const held = hero.knots.some((k) => k.prop === prop.id && k.witness === p.id);
        const worth = (firm: number): number =>
          2.2 * firm +
          0.12 * Math.min(sight.slack, 8) +
          2 * (audience / crowd) +
          prop.draw -
          (doneBefore ? 0.8 : 0) -
          // Not the one next door, if there is a better one across the field. This is meant to be a run.
          // In a queue forty metres long it had better be the one next door.
          (world.upland ? 0.3 * Math.max(0, away - 4) : away < 6 ? 0.5 : 0) +
          (held ? 0.7 : 0) +
          (p.kind === 'herald' ? 1.4 : 0) -
          // Someone standing right on top of the spot makes it a poor place to pose.
          (p.state === 'watch' || p.state === 'awed' || p.kind === 'herald' ? 0 : 0.5);
        // Trying the ground all round it is a lot of looking. It isn't worth it for one that couldn't be the best if all of it was good.
        if (best && worth(1) <= best.score) continue;
        const score = worth(sturdy(world, eye, pos, prop.id));
        if (!best || score > best.score) best = { prop, cry: prop.cry, pos, witness: p.id, score };
      }
    }
    if (best) out.push(prop.id === asked ? { ...best, score: best.score + 20 } : best);
  }
  return out.sort((a, b) => b.score - a.score);
}

/**
 * Wherever a misreading is possible there is a knot, and that goes for wherever she happens to be
 * standing. If somebody can see something in this very spot, a knot ties itself under her feet.
 */
export function tieUnderfoot(world: World, hero: Hero): void {
  if (!hero.grounded || hero.knots.some((k) => k.pinned)) return;
  const seen = whoWouldShout(world, hero);
  if (!seen) return;
  hero.knots = hero.knots.filter((k) => k.prop !== seen.sight.prop && flat(k.pos, hero.pos) >= apart(world)).slice(0, KNOTS_SHOWN - 1);
  hero.knots.push({
    id: ++world.ids,
    prop: seen.sight.prop,
    cry: seen.sight.cry,
    part: seen.sight.part,
    pos: { ...hero.pos },
    witness: seen.who.id,
    score: 0,
    pinned: true,
    blind: 0,
    age: 0,
  });
}

/** Works out this hero's knots again. Called a few times a second. */
export function tieKnots(world: World, hero: Hero, dt: number): void {
  // One person on their own has nobody to shout it to. That fight is only a fight. And a crowd that
  // has just been made to look silly takes a moment to be ready to do it again.
  const foolish = (!hero.cry || world.phase === 'stage') && world.t < hero.shy;
  // Nor once they have made up their minds.
  if (!crowded(world) || (world.fair && world.fair.part !== 'show')) {
    hero.knots = [];
    hero.frames = [];
    return;
  }
  if (world.heroes.length > 1 && hero !== world.rival && !world.cost) {
    // Nobody can see their own, when there is somebody else to see it for them.
    hero.knots = [];
    tieFrames(world, hero, dt);
    return;
  }
  const kept: Knot[] = [];
  const up = looking(world);
  for (const k of hero.knots) {
    k.age += dt;
    const close = flat(k.pos, hero.pos) <= KNOT_HOLDS && Math.abs(k.pos.y - hero.pos.y) < 2.4;
    const prop = world.props.find((p) => p.id === k.prop);
    if (!prop?.on || k.cry === hero.cry?.id || (fresh(world, k.cry) === 0 && k.witness !== PELL)) continue;
    if (!close && world.solids.some((s) => s.stand && alight(world, s.id) && over(s, k.pos.x, k.pos.z, 0) && k.pos.y > s.y0 + 0.5)) continue;

    // Does it still work, through its own witness's eyes or anybody else's?
    const works = (p: Person): boolean =>
      couldSee(p, k.cry) && glimpse(eyeOf(p), k.pos, world, k.prop).some((s) => s.slack > (close ? 0 : 1));
    const mine = world.people.find((p) => p.id === k.witness);
    if (k.witness === PELL) {
      // Hers is hers. If she can't see it any more, nobody else is going to do it for her.
      const s = up && herSights(world, up, hero, k.pos).find((q) => q.prop === k.prop);
      if (s) Object.assign(k, { cry: s.cry, part: s.part });
      k.blind = s ? 0 : k.blind + dt + (up ? 0 : 9);
    } else if (!mine || !works(mine)) {
      const other = world.people.filter(works).sort((a, b) => flat(a.pos, k.pos) - flat(b.pos, k.pos))[0];
      if (other) {
        k.witness = other.id;
        k.blind = 0;
      } else {
        k.blind += dt;
      }
    } else {
      k.blind = 0;
    }
    k.pinned = close;
    if (k.blind < (close ? 1.5 : 0.35)) kept.push(k);
  }

  const next: Knot[] = kept.filter((k) => k.pinned);
  if (foolish) {
    // One she has already reached is still a promise. On a stage they are still clapping the last one.
    hero.knots = world.phase === 'stage' && hero.cry ? [] : next;
    return;
  }
  // One of them is always for whoever is on the wall. She would be very disappointed otherwise.
  const hers = kept.find((k) => k.witness === PELL);
  const wants = hers ? null : herOffer(world, hero, next);
  if (hers && !next.includes(hers) && next.every((k) => flat(k.pos, hers.pos) >= apart(world))) next.push(hers);
  for (const o of [...(wants ? [wants] : []), ...offers(world, hero)]) {
    if (next.length >= KNOTS_SHOWN) break;
    const by = o.witness === PELL;
    if (next.some((k) => k.prop === o.prop.id && (k.witness === PELL) === by)) continue;
    const old = kept.find((k) => k.prop === o.prop.id && (k.witness === PELL) === by);
    // A knot that still works is left where it is. People have already started running for it.
    const pos = old ? old.pos : o.pos;
    if (next.some((k) => flat(k.pos, pos) < apart(world))) continue;
    if (old) {
      old.score = o.score;
      next.push(old);
    } else {
      next.push({
        id: ++world.ids,
        prop: o.prop.id,
        cry: o.cry,
        part: CRIES[o.cry].part,
        pos: o.pos,
        witness: o.witness,
        score: o.score,
        pinned: flat(o.pos, hero.pos) <= KNOT_HOLDS,
        blind: 0,
        age: 0,
      });
    }
  }
  hero.knots = next;
  if (Math.hypot(hero.vel.x, hero.vel.z) < 1.6 && hero.state === 'move') tieUnderfoot(world, hero);
}

export function updateKnots(world: World, dt: number): void {
  for (const h of world.heroes) {
    const on = knotAt(h);
    if (on) h.onKnot = { id: on.id, ago: 0 };
    else if (h.onKnot) h.onKnot.ago += dt;
  }
  world.nextKnots -= dt;
  if (world.nextKnots > 0) return;
  world.nextKnots += REFRESH;
  for (const h of world.heroes) tieKnots(world, h, REFRESH);
}

/** Somewhere to stand that would give this prop's line-up a pair of eyes. The crowd likes a good view. */
export function goodSeat(world: World, prop: Prop, knot: Vec3 | null, back: number): { x: number; z: number } | null {
  if (prop.shape === 'standing') {
    if (!knot) return null;
    const dx = knot.x - prop.x;
    const dz = knot.z - prop.z;
    const d = Math.hypot(dx, dz) || 1;
    return { x: knot.x + (dx / d) * back, z: knot.z + (dz / d) * back };
  }
  if (prop.shape === 'sky') {
    const top = world.solids.find((s) => s.stand && s.y1 - world.ground(s.x, s.z) >= 1.4);
    if (!top) return null;
    const at = knot ?? { x: top.x, y: top.y1, z: top.z };
    const f = forward(prop.az);
    const far = clamp((top.y1 + 1.42 - EYE) / Math.tan(prop.el), 6.5, 14);
    return { x: at.x - f.x * far, z: at.z - f.z * far };
  }
  if (prop.shape !== 'shade') return null;
  const n = forward(prop.wall.yaw);
  return { x: prop.x + n.x * (back - 1.5), z: prop.z + n.z * (back - 1.5) };
}
