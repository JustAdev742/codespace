import { updateBelief } from './belief.ts';
import { emit, outOfIt, say, setState, standing } from './harm.ts';
import { stepHero } from './hero.ts';
import { sendForHerald, stepHerald } from './herald.ts';
import { updateKnots } from './knots.ts';
import { CORNERED, DEAD, DOWN, LAST_WORD, RAISED, TELLING, TELLING_PLAIN, WHICH_BIT, take } from './lines.ts';
import { beat, beginLast, chatter, elbowRoom, sendSomeone, stepPerson } from './people.ts';
import { updateBlows, updateBurning } from './powers.ts';
import { DT, type Hero, type Intent, type Person, type World } from './types.ts';
import { approach, flat } from './vec.ts';

/** How slowly the world goes by while one person, alone, holds a pose. */
const HELD_BREATH = 0.22;

export const idle = (view = 0): Intent => ({ mx: 0, my: 0, view, jump: false, dodge: false, strike: false, ring: false, glimpse: false });

function props(world: World, dt: number): void {
  const ringing = world.heroes.some((h) => h.state === 'ring');
  for (const p of world.props) {
    if (p.back <= 0) continue;
    p.back -= dt;
    // Crows are only something to be mistaken for while they are going up.
    if (!ringing) p.on = false;
    if (p.back <= 0) {
      p.back = 0;
      p.on = true;
      emit(world, { type: 'relight', prop: p.id });
    }
  }
  updateBurning(world);
}

function wind(world: World, dt: number): void {
  const w = world.wind;
  if (w.t > 0) {
    w.t = Math.max(0, w.t - dt);
    w.strength = Math.sin((1 - w.t / 1.3) * Math.PI);
    if (w.t === 0) w.strength = 0;
    return;
  }
  w.next -= dt;
  if (w.next > 0) return;
  const a = world.rng.range(-0.5, 0.5) + 2.4;
  w.x = Math.sin(a);
  w.z = Math.cos(a);
  w.t = 1.3;
  w.next = world.rng.range(3.2, 6);
  emit(world, { type: 'gust', x: w.x, z: w.z });
}

/** How long after he is let go the first of it reaches the next town. */
export const HEARD = 6.6;

const lastOne = (world: World): Person | undefined =>
  world.people.find((p) => p.state === 'beaten' || p.state === 'released' || p.state === 'cold');

function letGo(world: World, p: Person, spoken: boolean): void {
  setState(p, 'released');
  p.hush = 0;
  world.phase = 'after';
  world.phaseT = 0;
  world.ending = 'told';
  emit(world, { type: 'released', who: p.id, spoken });
  if (spoken) say(world, p.id, world.rng.pick(WHICH_BIT), 'talk');
}

/** The last man is on the ground. She can tell him to go, or see to it that he doesn't. */
function theWord(world: World, h: Hero, i: Intent, dt: number): void {
  const p = lastOne(world);
  if (!p || p.state !== 'beaten') return;
  if (h.state === 'speak') {
    if (h.st > 1.15) letGo(world, p, true);
    return;
  }
  const d = flat(h.pos, p.pos);
  const pressed = (k: 'strike' | 'ring'): boolean => i[k] && !h.held[k];
  world.still = Math.hypot(i.mx, i.my) > 0.2 || i.strike ? 0 : world.still + dt;
  // A last swing already on its way isn't a decision.
  if (world.phaseT < 0.9 || h.state !== 'move') return;

  if (d < 7 && (pressed('ring') || world.still > 2.8)) {
    h.state = 'speak';
    h.st = 0;
    h.vel.x = h.vel.z = 0;
    h.yaw = Math.atan2(p.pos.x - h.pos.x, p.pos.z - h.pos.z);
    emit(world, { type: 'say', who: -1 - h.id, text: LAST_WORD, how: 'hero' });
  } else if (pressed('strike') && d < 3.4) {
    if (p.hold === 0) {
      // She lifts it. He sees her lift it.
      p.hold = world.phaseT + 2.6;
      p.hush = 0;
      say(world, p.id, take(world, RAISED, p.id), 'talk');
      emit(world, { type: 'raise', hero: h.id });
    } else if (world.phaseT > p.hold - 2) {
      setState(p, 'cold');
      world.phase = 'after';
      world.phaseT = 0;
      world.ending = 'silent';
      emit(world, { type: 'hit', hero: h.id, who: p.id, heavy: true, x: p.pos.x, y: p.pos.y + 0.5, z: p.pos.z });
    }
  } else if (p.hold > 0 && world.phaseT > p.hold) {
    p.hold = 0;
  } else if (d > 9) {
    letGo(world, p, false);
  }
}

function script(world: World, dt: number): void {
  const before = world.phaseT;
  world.phaseT += dt;
  const at = (t: number): boolean => before < t && world.phaseT >= t;

  if (world.phase === 'cornered' || (world.phase === 'fight' && world.t < 16)) {
    // They have a conversation about her as if she weren't there.
    CORNERED.forEach(([who, text], i) => {
      const t = 0.7 + i * 2.05;
      if (world.t - dt < t && world.t >= t && world.cries === 0) {
        const p = world.people.find((q) => q.id === who);
        if (p && !outOfIt(p) && ['watch', 'approach', 'recover', 'awed'].includes(p.state)) say(world, who, text, 'talk');
      }
    });
    if (world.phase === 'cornered' && (world.t > 4 || world.cries > 0)) {
      world.phase = 'fight';
      world.phaseT = 0;
    }
  }

  if (world.phase === 'fight') {
    const left = standing(world);
    if (left.length === 1 && !left[0]?.belief && !world.people.some((p) => p.state === 'return')) beginLast(world);
    else if (left.length === 1 && left[0]?.belief) left[0].belief.until = Math.min(left[0].belief.until, world.t + 0.5);
  }
  if (world.phase === 'last') {
    const p = standing(world)[0];
    if (p && p.nerve <= 0 && p.state !== 'tossed') beat(world, p);
  }

  const down = world.heroes.find((h) => h.state === 'down');
  if (down && down.falls < 3) {
    if (Math.abs(down.st - 0.7) < dt / 2 || Math.abs(down.st - 1.7) < dt / 2) {
      const near = standing(world)
        .filter((p) => p.hush <= 0)
        .sort((a, b) => flat(a.pos, down.pos) - flat(b.pos, down.pos))[0];
      if (near) say(world, near.id, take(world, DOWN, near.id), 'talk');
    }
  }
  if (down && down.falls >= 3 && world.phase !== 'after' && world.phase !== 'over') {
    world.phase = 'after';
    world.phaseT = 0;
    world.ending = 'dead';
  }

  if (world.phase === 'after') {
    const p = lastOne(world);
    if (world.ending === 'told' && p) {
      // Off down the road, telling it to the hedges.
      const lines = world.record.filter((d) => p.spent.includes(d.cry)).map((d) => TELLING[d.cry]);
      if (lines.length === 0) lines.push(TELLING_PLAIN);
      lines.forEach((text, i) => {
        if (at(1.6 + i * 1.9)) {
          say(world, p.id, text, 'shout');
          emit(world, { type: 'moth', who: p.id });
        }
      });
      if (at(HEARD)) emit(world, { type: 'heard' });
      if (at(Math.max(HEARD + 1.9, 2.4 + lines.length * 1.9))) finish(world);
    } else if (world.ending === 'silent') {
      if (at(4.6)) finish(world);
    } else if (world.ending === 'dead') {
      const crowd = standing(world);
      DEAD.forEach((l, i) => {
        const who = crowd[i % Math.max(1, Math.min(3, crowd.length))];
        if (who && at(1 + i * 1.9)) say(world, who.id, typeof l === 'string' ? l : l[1], 'talk');
      });
      if (at(1.6 + DEAD.length * 1.9)) finish(world);
    }
  }
}

function finish(world: World): void {
  world.phase = 'over';
  world.phaseT = 0;
  emit(world, { type: 'end', ending: world.ending ?? 'silent' });
}

/** One sixtieth of a second. The same inputs from the same start always give the same night. */
export function step(world: World, intents: readonly Intent[]): void {
  world.clock++;
  // Alone, the world holds its breath with her. With a friend it doesn't: they are doing the framing.
  const alone = world.heroes.length === 1;
  const holding = world.heroes.some((h) => h.ring?.phase === 'hold');
  const want = alone && holding ? HELD_BREATH : world.phase === 'word' && world.phaseT < 0.25 ? 0.35 : 1;
  world.pace = approach(world.pace, want, (want < world.pace ? 12 : 5) * DT);
  const dt = DT * world.pace;
  if (world.waiting) {
    // They shuffle, and look at her, and the night doesn't get any older.
    wind(world, dt);
    for (const h of world.heroes) stepHero(world, h, idle(h.view), dt, DT);
    for (const p of world.people) stepPerson(world, p, dt);
    elbowRoom(world);
    return;
  }
  world.t += dt;
  world.dull = Math.max(0, world.dull - dt);

  props(world, dt);
  wind(world, dt);
  updateKnots(world, dt);
  world.heroes.forEach((h, n) => {
    const i = intents[n] ?? idle(h.view);
    if (world.phase === 'word') theWord(world, h, i, dt);
    stepHero(world, h, i, dt, DT);
  });
  sendSomeone(world, dt);
  for (const p of world.people) {
    if (p.kind === 'herald' && p.state !== 'gone' && p.freeze <= 0) stepHerald(world, p, dt);
    stepPerson(world, p, dt);
  }
  elbowRoom(world);
  updateBlows(world, dt);
  updateBelief(world);
  sendForHerald(world);
  chatter(world, dt);
  script(world, dt);
}
