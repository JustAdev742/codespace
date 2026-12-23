// The Cry: the lie that works right now.
//
// One person has to see it from the right angle. Everybody else believes it because they heard it,
// one after another, and each of them will only fall for a given thing once in a night.

import { BELIEF_JUMP, BELIEF_TIME, CRIES, EARSHOT, HOLD, SHY, TONGUE_CARRIES } from './cries.ts';
import { aloud, courage, emit, fumble, outOfIt, say, setState, standing } from './harm.ts';
import { ANSEL, JESSOP, WILF } from './folk.ts';
import { ASTONISHED, CATCH, DOUBT, FIZZLE, take } from './lines.ts';
import { eyeOf, knotFor, whoWouldShout, type Onlooker } from './knots.ts';
import type { Hero, Person, World } from './types.ts';
import { flat, yawTo } from './vec.ts';

/** How much of their courage comes back when they find out it was only a coat. */
const SHAME = 0.42;

const believes = (p: Person, h: Hero): boolean =>
  p.belief !== null && p.belief.hero === h.id && p.belief.cry === h.cry?.id;

export const believers = (world: World, h: Hero): Person[] => world.people.filter((p) => believes(p, h));

/** States someone drops what they are doing from when they start or stop believing. */
const INTERRUPTIBLE = new Set<Person['state']>(['watch', 'approach', 'windup', 'recover', 'awed', 'errand', 'fetch', 'return', 'believe']);
/** People who need both hands for being frightened with. */
const BUTTERFINGERS = new Set([ANSEL, JESSOP, WILF]);

export function convert(world: World, h: Hero, p: Person, from: Person | null): void {
  const cry = (h.cry as NonNullable<Hero['cry']>).id;
  p.belief = { hero: h.id, cry, until: world.t + BELIEF_TIME, from: from?.id ?? null };
  p.spent.push(cry);
  p.errand = null;
  p.target = h.id;
  if (INTERRUPTIBLE.has(p.state)) {
    setState(p, 'believe');
    // It makes them jump.
    const d = flat(p.pos, h.pos) || 1;
    p.vel.x = ((p.pos.x - h.pos.x) / d) * 3.4;
    p.vel.z = ((p.pos.z - h.pos.z) / d) * 3.4;
    if (BUTTERFINGERS.has(p.id)) fumble(p);
  }
  emit(world, { type: 'believe', who: p.id, from: from?.id ?? null, cry });
  if (from && p.hush <= 0) aloud(world, 0.72, () => say(world, p.id, take(world, CATCH[cry], p.id), 'shout'));
}

export function doubt(world: World, p: Person, told: boolean): void {
  if (!p.belief) return;
  const cry = p.belief.cry;
  p.belief = null;
  emit(world, { type: 'doubt', who: p.id, cry, told });
  if (p.state === 'believe') setState(p, 'watch');
  // Nobody is braver than somebody who has just been made to look a fool.
  if (p.kind === 'recruit' && !outOfIt(p) && world.phase === 'fight') p.nerve = Math.max(p.nerve, SHAME * p.bold * courage(standing(world).length));
  p.settle = Math.min(p.settle, 0.3);
  if (p.hush <= 0 && world.rng.chance(0.6)) aloud(world, 1, () => say(world, p.id, take(world, DOUBT, p.id), 'mutter'));
}

/** Somebody has seen it, and says so. */
export function startCry(world: World, h: Hero, seen: Onlooker): void {
  const { who, sight } = seen;
  const rule = CRIES[sight.cry];
  if (h.cry) endCry(world, h, false);
  h.cry = { id: sight.cry, since: world.t, shouter: who.id, prop: sight.prop, strength: 0, peak: 0, next: world.t + BELIEF_JUMP };
  world.cries++;
  world.record.push({
    at: world.t,
    hero: h.id,
    cry: sight.cry,
    part: sight.part,
    prop: sight.prop,
    witness: who.id,
    witnessName: who.name,
    heroPos: { ...h.pos },
    eye: eyeOf(who),
    believed: 1,
    routed: 0,
  });
  // Nobody describes a legend with a torn coat.
  h.stitches = Math.min(5, h.stitches + 2);
  emit(world, { type: 'cry', hero: h.id, cry: sight.cry, shouter: who.id, prop: sight.prop });
  who.yaw = yawTo(who.pos, h.pos);
  if (who.kind === 'herald') {
    // The one man paid to say it isn't so. Everybody within reach of that horn takes his word for it.
    setState(who, 'astonished');
    who.spent.push(sight.cry);
    h.cry.next = world.t + 0.1;
    emit(world, { type: 'herald', act: 'astonished' });
    say(world, who.id, ASTONISHED[sight.cry], 'shout');
  } else {
    convert(world, h, who, null);
    setState(who, 'shout', 0.75);
    say(world, who.id, rule.shout, 'shout');
  }
  if (sight.cry === 'arms') {
    // Ten hands, and not one of them can hold on to anything.
    h.tongue = { ...h.pos };
    emit(world, { type: 'drop', hero: h.id });
  }
  // Two in, somebody goes for the Herald.
  if (world.cries === 2) world.heraldDue = world.t + 6;
}

export function endCry(world: World, h: Hero, sudden: boolean): void {
  if (!h.cry) return;
  const id = h.cry.id;
  if (sudden) for (const p of believers(world, h)) doubt(world, p, true);
  emit(world, { type: 'cryEnd', hero: h.id, cry: id });
  h.cry = null;
  h.shy = world.t + SHY;
}

const CAN_HEAR = new Set<Person['state']>([
  'watch', 'approach', 'windup', 'attack', 'recover', 'stagger', 'down', 'awed', 'errand', 'fetch', 'return',
]);

export function updateBelief(world: World): void {
  for (const p of world.people) {
    if (p.belief && (world.t >= p.belief.until || outOfIt(p))) doubt(world, p, false);
  }
  for (const h of world.heroes) {
    const c = h.cry;
    if (!c) continue;
    // A giant is only as good as his lantern.
    if (c.id === 'giant' && !world.props.find((q) => q.id === c.prop)?.on) {
      endCry(world, h, true);
      continue;
    }
    if (world.t >= c.next && world.phase !== 'last') {
      const telling = believers(world, h);
      const trumpet = world.people.find((p) => p.state === 'astonished' && p.id === c.shouter);
      if (trumpet) telling.push(trumpet);
      let best: { from: Person; to: Person; d: number } | null = null;
      for (const to of world.people) {
        if (to.kind !== 'recruit' || to.belief?.cry === c.id || to.spent.includes(c.id) || !CAN_HEAR.has(to.state)) continue;
        for (const from of telling) {
          const d = flat(from.pos, to.pos);
          if (d <= (from === trumpet ? 26 : EARSHOT) && (!best || d < best.d)) best = { from, to, d };
        }
      }
      if (best) {
        convert(world, h, best.to, best.from);
        c.next = world.t + (trumpet ? 0.07 : BELIEF_JUMP);
      } else {
        c.next = world.t + 0.1;
      }
    }
    c.strength = believers(world, h).length;
    c.peak = Math.max(c.peak, c.strength);
    const deed = world.record.at(-1);
    if (deed && deed.hero === h.id && deed.cry === c.id) deed.believed = Math.max(deed.believed, c.peak);
    if (c.strength === 0 && !world.people.some((p) => p.state === 'astonished' && p.st < 0.6)) endCry(world, h, false);
  }
}

/**
 * The clank. Every head turns, and everyone who might believe something stops where they are. A crowd
 * that has just been rung at for nothing only looks round, unless there is really something to see.
 */
export function clank(world: World, h: Hero, something: boolean): void {
  let heard = 0;
  for (const p of world.people) {
    if (outOfIt(p) || flat(p.pos, h.pos) > TONGUE_CARRIES) continue;
    heard++;
    if (p.kind === 'herald') {
      if (p.state === 'inhale') setState(p, 'stroll', 0.9);
      continue;
    }
    if (world.dull > 0 && !something) continue;
    if (['watch', 'approach', 'windup', 'attack', 'recover', 'errand', 'fetch', 'return', 'believe'].includes(p.state)) {
      setState(p, 'awed', Infinity);
      p.vel.x = p.vel.z = 0;
    }
  }
  emit(world, { type: 'clank', hero: h.id, heard });
  // Crows never could stand it.
  for (const q of world.props) {
    if (q.cry === 'crows' && q.on && q.shape === 'standing' && flat(q, h.pos) < 12) {
      q.back = HOLD + 9;
      emit(world, { type: 'crows', prop: q.id });
    }
  }
}

/** The pose is over, one way or the other. Everyone breathes out. */
export function breatheOut(world: World, nothing: boolean, h: Hero): void {
  for (const p of world.people) {
    if (p.state !== 'awed') continue;
    p.hold = p.st + world.rng.range(0.15, 0.5);
    if (nothing) p.nerve = Math.min(p.bold, p.nerve + 0.03);
  }
  if (!nothing) return;
  world.dull = 3.5;
  const near = standing(world)
    .filter((p) => p.hush <= 0)
    .sort((a, b) => flat(a.pos, h.pos) - flat(b.pos, h.pos))
    .slice(0, 4);
  if (near.length > 0) {
    const p = world.rng.pick(near);
    say(world, p.id, take(world, FIZZLE, p.id), 'talk');
  }
}

/**
 * What would happen if she rang right now, for the stitched picture and for the ring itself. Judged
 * from the middle of the knot, because that is where ringing puts her feet. No knot, no Cry.
 */
export function preview(world: World, h: Hero): Onlooker | null {
  if (h.tongue) return null;
  const k = knotFor(h);
  return k ? whoWouldShout(world, h, k.pos) : null;
}

