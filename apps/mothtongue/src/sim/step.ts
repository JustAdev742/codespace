import { updateBelief } from './belief.ts';
import { emit, outOfIt, say, setState, standing } from './harm.ts';
import { stepHero } from './hero.ts';
import { sendForHerald, stepHerald } from './herald.ts';
import { updateKnots } from './knots.ts';
import { pointFor } from './friend.ts';
import { CORNERED, DEAD, DEAD_TRUTH, DOWN, LAST_WORD, RAISED, WHICH_BIT, account, take } from './lines.ts';
import { START } from './bonfire.ts';
import { carryToFire, stepCamp, stepField } from './camp.ts';
import { stepFirst, told } from './first.ts';
import { stepCost } from './days.ts';
import { overTheHill, shepherd } from './drove.ts';
import { stepFair, stepStage } from './fair.ts';
import { answering, stepFirsthand } from './firsthand.ts';
import { stepUpland } from './gap.ts';
import { stepLead } from './lead.ts';
import { nextOf } from './next.ts';
import { handle } from './load.ts';
import { carry, letFly, stepRoad } from './road.ts';
import { stepTown, moveSolids } from './town.ts';
import { GASP } from './words/road.ts';
import { TRAMP, beat, beginLast, chatter, elbowRoom, gather, sendSomeone, stepPerson } from './people.ts';
import { updateBlows, updateBurning } from './powers.ts';
import { DT, type Hero, type Intent, type Person, type World } from './types.ts';
import { pulling } from './unravel.ts';
import { approach, flat, turn, yawTo } from './vec.ts';

/** How slowly the world goes by while one person, alone, holds a pose. */
const HELD_BREATH = 0.22;
/** And how slowly while she is looking at something that has already happened. */
const LOOKING_BACK = 0.03;

export const idle = (view = 0): Intent => ({ mx: 0, my: 0, view, jump: false, dodge: false, strike: false, ring: false, glimpse: false });

export function props(world: World, dt: number): void {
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

export function wind(world: World, dt: number): void {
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

/** How long they leave her standing there before one of them has to do something, and how many steps they take first. */
const CORNERING = 6;
const STEPS = 3;
/** How long after he is let go the first of it reaches the next town. */
export const HEARD = 5.8;
/** How long the last of them sit up when there is nothing to sit up for. */
export const UNHEARD = 2.4;
/** How long it takes her to say the only thing she ever says. */
const SAYS = 1.45;
/** And how long he will sit there, waiting to see whether she is going to. */
const SITS = 14;
/** When he has got his breath enough to start telling it. */
export const TELLS = 1.9;
/** One of his lines, and one bar of the tune it goes to. */
export const LINE = 1.9;
/** By now he is well away, and whoever has watched him go before may turn from it with a press of anything. */
const WELL_AWAY = 4.2;
/** When there is a road to go down, she goes down it as soon as he is out at the gate. */
const SETS_OFF = 5.2;
const HAS_SEEN = 2.6;
/** How long somebody who has been knocked cold lies there before he starts talking in his sleep. */
const TALKS = 2.9;
/** When she goes down for the last time: what they say, when they go home with it, when it gets there, and when she thinks it is safe to sit up. */
export const WAKE = { first: 1.1, line: 1.6, home: 8.1, heard: 11, up: 11.9, end: 14.6 } as const;

const lastOne = (world: World): Person | undefined =>
  world.people.find((p) => p.state === 'beaten' || p.state === 'released' || p.state === 'cold');

/** Whoever it is has got something to say about her, and somewhere to go and say it. */
function hasIt(world: World, p: Person, h: Hero): void {
  if (world.country?.camp) carryToFire(world, p);
  else if (world.country) carry(world, p, h);
}

function letGo(world: World, h: Hero, p: Person, spoken: boolean): void {
  setState(p, 'released');
  p.hush = 0;
  world.phase = 'after';
  world.phaseT = 0;
  world.ending = 'told';
  emit(world, { type: 'released', who: p.id, spoken });
  hasIt(world, p, h);
  if (spoken) say(world, p.id, world.rng.pick(WHICH_BIT), 'talk');
}

/** The last man is on the ground. She can tell him to go, or see to it that he doesn't. */
function theWord(world: World, h: Hero, i: Intent, dt: number): void {
  const p = lastOne(world);
  if (!p || p.state !== 'beaten') return;
  if (h.state === 'speak') {
    if (h.st > SAYS) letGo(world, h, p, true);
    return;
  }
  const d = flat(h.pos, p.pos);
  const pressed = (k: 'strike' | 'ring'): boolean => i[k] && !h.held[k];
  // Whoever is nearest to him. The other one can do as they like.
  const mine = !world.heroes.some((q) => q !== h && (flat(q.pos, p.pos) < d || (flat(q.pos, p.pos) === d && q.id < h.id)));
  if (mine) world.still = Math.hypot(i.mx, i.my) > 0.2 || i.strike ? 0 : world.still + dt;
  // Nobody says a thing like that over their shoulder.
  if (h.state === 'move' && world.phaseT > 0.12 && Math.hypot(i.mx, i.my) < 0.2 && d < 9) h.yaw = h.aim = turn(h.yaw, yawTo(h.pos, p.pos), 8 * dt);
  // A last swing already on its way isn't a decision.
  if (world.phaseT < 0.9 || h.state !== 'move') return;

  if (d < 7 && (pressed('ring') || (mine && world.still > 2.8))) {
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
      hasIt(world, p, h);
      emit(world, { type: 'hit', hero: h.id, who: p.id, heavy: true, x: p.pos.x, y: p.pos.y + 0.5, z: p.pos.z });
    }
  } else if (p.hold > 0 && world.phaseT > p.hold) {
    p.hold = 0;
  } else if (mine && (d > 9 || (world.phaseT > SITS && p.hold === 0))) {
    // Too far off to say anything. Or she is still walking up and down, and he isn't going to sit there all night.
    letGo(world, h, p, false);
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
    if (world.phase === 'cornered') {
      const n = Math.floor(world.phaseT / TRAMP + 0.58);
      if (n > Math.floor(before / TRAMP + 0.58) && n <= STEPS) emit(world, { type: 'tramp', n });
      if (world.t > CORNERING || world.cries > 0 || standing(world).length < 6 || world.heroes.some((h, i) => Math.hypot(h.pos.x - START.x, h.pos.z - START.z - i * 1.6) > 2.6)) {
        world.phase = 'fight';
        world.phaseT = 0;
      }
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
  // With somebody to pull her up again, it isn't over until it is over for both of them.
  if (down && world.heroes.every((h) => h.state === 'down' && h.falls >= 3) && world.phase !== 'after' && world.phase !== 'over') {
    world.phase = 'after';
    world.phaseT = 0;
    world.ending = 'dead';
    gather(world, down);
    const first = world.people.find((p) => p.id === world.mourners[0]);
    if (first) hasIt(world, first, down);
  }

  if (world.phase === 'after') {
    const p = lastOne(world);
    // She turns to watch him go, or to look down a road with nobody on it.
    if (world.ending !== 'dead' && world.phaseT > (world.ending === 'told' ? 1.1 : 2.2)) {
      const last = p && world.ending === 'told' ? p.pos : world.gate;
      for (const h of world.heroes) if (h.state === 'move' && Math.hypot(h.vel.x, h.vel.z) < 0.4) h.yaw = turn(h.yaw, yawTo(h.pos, last), 1.7 * dt);
    }
    if (world.country) {
      if (p && world.ending === 'silent' && at(TALKS)) {
        // There is always somebody talking.
        say(world, p.id, GASP.unseen, 'mutter');
        if (!world.country.camp) letFly(world, { x: p.pos.x, y: p.pos.y + 0.35, z: p.pos.z });
      }
      if (world.ending !== 'dead' && at(SETS_OFF)) return setOut(world);
    }
    if (world.ending === 'told' && p && !world.country) {
      // Off down the road, telling it to the hedges.
      const lines = account(world, world.record.map((d) => d.cry).filter((c) => p.spent.includes(c)));
      lines.forEach((text, i) => {
        if (at(TELLS + i * LINE)) {
          say(world, p.id, text, 'shout');
          emit(world, { type: 'moth', who: p.id });
        }
      });
      if (at(HEARD)) emit(world, { type: 'heard' });
      if (at(Math.max(HEARD + 2.3, TELLS + 0.3 + lines.length * LINE))) finish(world);
    } else if (world.ending === 'silent') {
      if (world.country) return;
      if (at(UNHEARD)) emit(world, { type: 'unheard' });
      if (at(UNHEARD + 5)) finish(world);
    } else if (world.ending === 'dead') {
      const { mourners: m } = world;
      const pym = world.people.find((q) => q.kind === 'herald' && q.state === 'watch');
      // Whoever wanted to say something is the one who gets his way.
      const turn = m.length > 2 ? [0, 1, 2, 1, 2] : m.length > 1 ? [0, 1, 0, 1, 0] : [0, 0, 0, 0, 0];
      DEAD.forEach((l, i) => {
        const who = m[turn[i] as number];
        if (who === undefined || !at(WAKE.first + i * WAKE.line)) return;
        if (i === 3 && pym) say(world, pym.id, DEAD_TRUTH, 'talk');
        else say(world, who, typeof l === 'string' ? l : l[1], 'talk');
      });
      if (at(WAKE.home)) {
        emit(world, { type: 'home' });
        const town = world.gate;
        [...world.people]
          .filter((q) => !outOfIt(q) && q.state !== 'gone')
          .sort((a, b) => flat(a.pos, town) - flat(b.pos, town))
          .forEach((q, i) => setState(q, 'released', 0.1 + i * 0.11));
      }
      m.forEach((id, i) => {
        if (!at(WAKE.home + 0.1 + i * 0.7)) return;
        emit(world, { type: 'moth', who: id });
        const q = world.people.find((r) => r.id === id);
        if (i === 0 && q && world.country && !world.country.camp) letFly(world, { x: q.pos.x, y: q.pos.y + 1.55, z: q.pos.z });
      });
      if (at(WAKE.heard) && !world.country) emit(world, { type: 'heard' });
      if (at(WAKE.up))
        for (const h of world.heroes) {
          // They have all got their backs to her.
          h.state = 'rise';
          h.st = 0;
          h.stitches = 1;
          h.yaw = Math.atan2(world.gate.x - h.pos.x, world.gate.z - h.pos.z);
          emit(world, { type: 'rise', hero: h.id });
        }
      if (at(world.country ? WAKE.up + 2.1 : WAKE.end)) {
        if (world.country) setOut(world);
        else finish(world);
      }
    }
  }
}

/** She has seen enough. Whatever he is telling them gets there just the same. */
function turnAway(world: World, h: Hero, i: Intent): void {
  if (world.ending === 'dead' || world.phaseT < (world.country ? HAS_SEEN : WELL_AWAY)) return;
  const press = (['strike', 'ring', 'jump'] as const).some((k) => i[k] && !h.held[k]);
  if (world.country) {
    if (press || Math.hypot(i.mx, i.my) > 0.5) setOut(world);
    return;
  }
  if (!press) return;
  if (world.ending === 'told' && world.phaseT < HEARD) emit(world, { type: 'heard' });
  finish(world);
}

/** The gate is open. It has been open all night; she was only never on this side of it with nothing left to do. */
function setOut(world: World): void {
  world.phase = 'road';
  world.phaseT = 0;
  if (world.country) world.country.open = true;
  for (const h of world.heroes) {
    if (h.state !== 'rise') {
      h.state = h.grounded ? 'move' : 'air';
      h.st = 0;
    }
    h.dry = { ...h.pos };
  }
  emit(world, { type: 'road' });
}

function finish(world: World): void {
  world.phase = 'over';
  world.phaseT = 0;
  emit(world, { type: 'end', ending: world.ending ?? 'silent' });
}

/** One sixtieth of a second. The same inputs from the same start always give the same night. */
export function step(world: World, intents: readonly Intent[]): void {
  goOn(world, intents);
  if (!world.waiting) stepLead(world, nextOf(world), DT * world.pace, world.first !== null && !world.cost && told(world.first));
}
function goOn(world: World, intents: readonly Intent[]): void {
  world.clock++;
  // Alone, the world holds its breath with her. With a friend it doesn't: they are doing the framing.
  const alone = world.heroes.length === 1;
  const holding = world.heroes.some((h) => h.ring?.phase === 'hold');
  const want = alone && holding ? HELD_BREATH : world.heroes.some((h) => h.pull) ? LOOKING_BACK : world.phase === 'word' && world.phaseT < 0.25 ? 0.35 : 1;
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

  if (world.cost) {
    stepCost(world, intents, dt);
    return;
  }

  if (world.first) {
    wind(world, dt);
    world.phaseT += dt;
    world.heroes.forEach((h, n) => {
      const i = intents[n] ?? idle(h.view);
      stepHero(world, h, handle(world, h, i, dt), dt, DT);
      Object.assign(h.held, { jump: i.jump, dodge: i.dodge, strike: i.strike, ring: i.ring, glimpse: i.glimpse });
    });
    stepFirst(world, dt);
    return;
  }

  const camp = world.country?.camp ?? null;
  // Sitting down. Nothing she presses gets her up again; it only gets said to somebody.
  const seated = (act: () => void): void => {
    for (const h of world.heroes) stepHero(world, h, idle(h.view), dt, DT);
    act();
    world.heroes.forEach((h, n) => {
      const i = intents[n] ?? idle(h.view);
      h.view = i.view;
      Object.assign(h.held, { jump: i.jump, dodge: i.dodge, strike: i.strike, ring: i.ring, glimpse: i.glimpse });
    });
  };
  const given = world.heroes.map((h, n) => intents[n] ?? idle(h.view));
  if (world.phase === 'camp') {
    props(world, dt);
    wind(world, dt);
    world.phaseT += dt;
    seated(() => stepField(world, given, dt));
    return;
  }

  if (world.upland && (world.phase === 'pass' || world.phase === 'stage')) {
    props(world, dt);
    wind(world, dt);
    world.phaseT += dt;
    updateKnots(world, dt);
    world.heroes.forEach((h, n) => {
      const raw = given[n] as Intent;
      stepHero(world, h, handle(world, h, raw, dt), dt, DT);
      Object.assign(h.held, { jump: raw.jump, dodge: raw.dodge, strike: raw.strike, ring: raw.ring, glimpse: raw.glimpse });
      if (!alone) pointFor(world, h, raw.glimpse, dt);
    });
    if (world.phase === 'stage') stepStage(world, dt);
    else stepUpland(world, dt);
    elbowRoom(world);
    updateBlows(world, dt);
    updateBelief(world);
    return;
  }

  const abroad = world.country?.open ?? false;
  if (camp && (world.phase === 'fire' || camp.part === 'sleep')) {
    wind(world, dt);
    world.phaseT += dt;
    for (const p of world.people) {
      // Whoever was still running when she sat down has got where he was going by now.
      if (p.state === 'flee' || p.state === 'leave') setState(p, 'gone');
      stepPerson(world, p, dt);
    }
    seated(() => {
      stepRoad(world, dt);
      stepCamp(world, given, dt);
      if (world.upland) overTheHill(world, dt);
    });
    return;
  }
  if (!abroad) props(world, dt);
  wind(world, dt);
  if (!abroad) updateKnots(world, dt);
  const hands = world.heroes.map((h, n) => {
    const i = intents[n] ?? idle(h.view);
    if (world.phase === 'word') theWord(world, h, i, dt);
    else if (world.phase === 'after') turnAway(world, h, i);
    // Whatever puts the thread down does only that.
    const busy = answering(world, h, i) || pulling(world, h, i);
    const now = busy ? idle(i.view) : i;
    stepHero(world, h, now, dt, DT);
    if (!alone) pointFor(world, h, i.glimpse && !abroad, dt);
    if (busy) Object.assign(h.held, { jump: i.jump, dodge: i.dodge, strike: i.strike, ring: i.ring, glimpse: i.glimpse });
    return now;
  });
  if (abroad) {
    world.phaseT += dt;
    if (!world.fair) for (const p of world.people) {
      // He is still going home, whether or not there is anybody left in the field to see him do it.
      if (p.kind === 'herald' && p.state !== 'gone' && p.freeze <= 0) stepHerald(world, p, dt);
      stepPerson(world, p, dt);
    }
    elbowRoom(world);
    updateBlows(world, dt);
    stepRoad(world, dt);
    if (camp) stepCamp(world, given, dt);
    if (camp && world.upland) shepherd(world, dt);
    stepFirsthand(world, dt);
    if (world.upland) stepFair(world, hands, dt);
    else {
      stepTown(world, hands, dt);
      moveSolids(world);
    }
    return;
  }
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
  if (world.country && world.phase === 'after') stepRoad(world, dt);
  if (camp) stepCamp(world, given, dt);
}
