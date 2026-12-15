// Who may hold the Golden Egg, and the stick: nothing on the mesa can be won by sitting on it.
//
// Found by trying it: a rider who lifted the Golden Egg and stood still won the last day when
// the clock ran out, and a rider at the stick of an empty plane could fly it into the rocks.
// These are the rules that closed that, each one tested against the cheap win it stops - and
// then the bots, who have to use them. The rules know who did what. They never know who anybody is.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { botGame, puppetGame, toTrail, standOff, P, step, until, events, input, act, dbg, place, checkEggs, PHASE, EGG, DT } from '../helpers.mjs';
import { golden, hold, bench, field, getaway, lift, load } from '../roost-rig.mjs';
import { Game } from '../../src/sim/Game.js';
import { installBots, STALL, SIT, LIE } from '../../src/sim/bots.js';
import * as Eggs from '../../src/sim/eggs.js';
import * as Vehicles from '../../src/sim/vehicles.js';
import * as Players from '../../src/sim/players.js';
import { GOLD_PEN } from '../../src/sim/phases/getaway.js';
import { BTN, TEAM, TAKEN_LOCK, GRIP_TIME } from '../../src/shared/constants.js';
import { PLANE } from '../../src/shared/physics/plane.js';
import { quatYaw } from '../../src/shared/math.js';

const WEST = -Math.PI / 2; // facing -x
/** Stand `p` a step to the east of `q`, facing them, on their feet. */
function beside(g, p, q, d = 1.4) { field(g, p, { x: q.body.x + d, z: q.body.z }, WEST); step(g, 0.1); }
/** A spot alongside the plane: `along` metres forward of its middle, `side` metres off to its right. */
function alongside(pl, along, side = 2.2) {
  const yaw = quatYaw(pl.s.q);
  return { x: pl.s.p[0] + Math.sin(yaw) * along + Math.cos(yaw) * side, z: pl.s.p[2] + Math.cos(yaw) * along - Math.sin(yaw) * side };
}
/** The getaway with every rider benched and the chase held off: these are about the egg and the plane. */
function quiet(n = 5, opts = {}) {
  const g = getaway(n, opts);
  bench(...g.list());
  g.priv.getaway.wave = 1e9;
  return g;
}

// --- the egg --------------------------------------------------------------------------

test('an egg can be taken out of a rider\'s arms - slowly, in front of everybody - and then it stays out of them', () => {
  const g = quiet(5, { noCuckoo: false, forceCuckoo: 'p2' });
  const hog = P(g, 2), a = P(g, 1), b = P(g, 3), gold = golden(g);
  lift(g, hog); // and there it stands, going nowhere
  beside(g, a, hog);
  assert.deepEqual([a.prompt[0], a.prompt[3]], ['take', hog.name], 'anybody beside them is offered it');
  input(a, { b: BTN.INTERACT });
  step(g, Eggs.TAKE_TIME - 0.2);
  assert.deepEqual(hog.carry, [gold.id], 'not a snatch: it takes a second of standing at their elbow');
  step(g, 0.4);
  input(a, {}); step(g, 2 * DT);
  assert.deepEqual([a.carry, hog.carry], [[gold.id], []]);
  const ev = events(g, 'handoff').pop();
  assert.deepEqual([ev.from, ev.to, ev.egg, ev.taken, ev.gold, ev.lock], [hog.id, a.id, gold.id, 1, 1, TAKEN_LOCK], 'and everybody is told who took it from whom');
  assert.ok(g.log.some((l) => /P1 took the Golden Egg out of P2's arms/.test(l.text)));

  // the one it was taken from keeps their hands off it: not out of the arms that took it...
  beside(g, hog, a);
  assert.equal(hog.prompt[0], 'handsoff');
  assert.equal(hog.prompt[3], String(Math.ceil(Eggs.handsOff(g, hog, gold))), 'with the seconds left, counted down');
  hold(g, hog, Eggs.TAKE_TIME + 0.4);
  assert.deepEqual(a.carry, [gold.id], 'holding E gets them nowhere');
  assert.equal(Eggs.canCarry(g, hog, gold), false, '...and not off the ground or out of the air either');

  // whoever took it needs a moment to get a grip before it can be thrown
  g.flush();
  assert.equal(act(g, a.id, 'toss'), false, 'no snatch-and-throw');
  assert.deepEqual(events(g, 'nope').map((e) => [e._to, /only just got hold/.test(e.why)]), [[a.id, true]]);
  step(g, GRIP_TIME);
  field(g, b, { x: a.body.x + 4.5, z: a.body.z });
  input(a, { yaw: Math.PI / 2 }); step(g);
  assert.equal(act(g, a.id, 'toss'), true);
  assert.ok(until(g, () => gold.state === EGG.CARRIED, 2));
  assert.deepEqual([gold.holder, gold.hp], [b.id, 3], 'thrown to a friend, and caught');
  assert.equal(Eggs.handsOff(g, a, gold), 0, 'a throw that is caught costs the thrower nothing');

  // twenty seconds on they may try again - and the second time it is taken off them it is forty
  step(g, TAKEN_LOCK);
  beside(g, hog, b);
  assert.deepEqual([hog.prompt[0], hog.prompt[3]], ['take', b.name]);
  hold(g, hog, Eggs.TAKE_TIME + 0.2);
  assert.deepEqual(hog.carry, [gold.id]);
  assert.equal(events(g, 'handoff').pop().lock, TAKEN_LOCK, 'the same rule for the loyal rider it was taken from');
  assert.ok(Eggs.handsOff(g, b, gold) > TAKEN_LOCK - 1);
  beside(g, a, hog);
  hold(g, a, Eggs.TAKE_TIME + 0.2);
  assert.deepEqual(a.carry, [gold.id]);
  assert.equal(events(g, 'handoff').pop().lock, 2 * TAKEN_LOCK, 'twice as long each time');
  assert.ok(Eggs.handsOff(g, hog, gold) > 2 * TAKEN_LOCK - 1);
  assert.equal(gold.hp, 3, 'and through all of it, not a mark on the egg');
  checkEggs(g);
});

test('it is the same for any egg on any day: taken out of a rider\'s arms, that egg stays out of them - and no other egg does', () => {
  const g = toTrail(puppetGame(5, { noCuckoo: true }));
  const a = P(g, 1), b = P(g, 2);
  const [e1, e2] = Eggs.crateEggs(g);
  standOff(g, a, 14);
  Eggs.setState(g, e1, EGG.CARRIED, { holder: a.id });
  step(g, 0.1);
  beside(g, b, a);
  assert.deepEqual([b.prompt[0], b.prompt[3]], ['take', a.name]);
  hold(g, b, Eggs.TAKE_TIME + 0.2);
  assert.deepEqual([a.carry, b.carry], [[], [e1.id]]);
  const ev = events(g, 'handoff').pop();
  assert.deepEqual([ev.from, ev.to, ev.taken, ev.gold, ev.lock], [a.id, b.id, 1, 0, TAKEN_LOCK]);
  assert.equal(Eggs.canCarry(g, a, e1), false);
  assert.equal(Eggs.canCarry(g, a, e2), true, 'it is that egg they keep their hands off, not eggs');
  assert.equal(Eggs.handOff(g, b, a), false, 'not even handed back to them, yet');
  step(g, TAKEN_LOCK);
  assert.equal(Eggs.handOff(g, b, a), true);
  assert.deepEqual(a.carry, [e1.id]);
  checkEggs(g);
});

test('beside the plane, taking the Golden Egg comes before climbing aboard', () => {
  const g = quiet(5);
  const hog = P(g, 2), a = P(g, 1), pl = g.plane;
  lift(g, hog);
  const wing = alongside(pl, PLANE.SEATS[0][2], 2.4);
  place(g, hog, wing.x, wing.z);
  beside(g, a, hog, 1.2);
  assert.ok(Math.hypot(a.body.x - pl.s.p[0], a.body.z - pl.s.p[2]) < 5, 'both of them within reach of a seat');
  assert.deepEqual([a.prompt[0], a.prompt[3]], ['take', hog.name], 'or standing next to a wing would keep it for good');
  // an ordinary pair of empty hands there is offered the seat, as ever
  bench(hog); place(g, hog, wing.x + 30, wing.z);
  step(g, 0.1);
  assert.deepEqual([a.prompt[0], a.prompt[3]], ['mount', 'drive']);
});

test('throw the Golden Egg where nobody catches it and your hands come off it: twenty seconds, then forty', () => {
  const g = quiet(5);
  const p = P(g, 1), mate = P(g, 2), gold = golden(g);
  lift(g, p);
  const throwAway = (q) => {
    input(q, { yaw: Math.atan2(g.nest.x - q.body.x, g.nest.z - q.body.z) }); step(g);
    assert.equal(act(g, q.id, 'toss'), true);
    assert.ok(until(g, () => gold.rest, 4));
  };
  throwAway(p);
  assert.equal(gold.hp, 2);
  assert.deepEqual(events(g, 'butterfingers').map((e) => [e.id, e.t]), [[p.id, TAKEN_LOCK]]);
  // it lies at their feet and they may not touch it
  place(g, p, gold.x + 1, gold.z); step(g, 0.1);
  assert.equal(p.prompt[0], 'handsoff');
  hold(g, p, 0.6);
  assert.deepEqual([p.carry, gold.state], [[], EGG.LOOSE]);
  // anybody else may - and inside the grace between knocks a second throw costs the egg nothing, and the thrower the same
  field(g, mate, { x: gold.x - 1, z: gold.z }); step(g, 0.1);
  assert.equal(mate.prompt[0], 'golden');
  hold(g, mate, 0.4);
  assert.deepEqual(mate.carry, [gold.id]);
  throwAway(mate);
  assert.equal(gold.hp, 2, 'no second knock so soon');
  assert.deepEqual(events(g, 'butterfingers').map((e) => [e.id, e.t]), [[p.id, TAKEN_LOCK], [mate.id, TAKEN_LOCK]], 'but those hands are off it too');
  bench(mate);
  // twenty seconds on the first thrower may lift it again; throw it away again and it is forty
  step(g, TAKEN_LOCK);
  place(g, p, gold.x + 1, gold.z); step(g, 0.1);
  assert.equal(p.prompt[0], 'golden');
  hold(g, p, 0.4);
  assert.deepEqual(p.carry, [gold.id]);
  throwAway(p);
  assert.equal(gold.hp, 1);
  assert.deepEqual(events(g, 'butterfingers').pop(), { e: 'butterfingers', id: p.id, t: 2 * TAKEN_LOCK });
  assert.ok(Eggs.handsOff(g, p, gold) > 2 * TAKEN_LOCK - 1);
  assert.equal(g.phase, PHASE.GETAWAY, 'one rider cannot break it alone before the posse has had a minute to carry it off');
  checkEggs(g);
});

test('the Golden Egg stays on the mesa top: not over the rim in anybody\'s arms, not thrown over it, and never in the buggy', () => {
  const g = quiet(5);
  const p = P(g, 1), free = P(g, 2), mate = P(g, 3), gold = golden(g), m = g.world.mesa, w = g.world;
  for (let a = 0; a < 360; a += 5) {
    const x = m.x + Math.sin((a * Math.PI) / 180) * GOLD_PEN, z = m.z + Math.cos((a * Math.PI) / 180) * GOLD_PEN;
    assert.ok(w.heightAt(x, z) > m.top - 0.6, `the line is on the flat top all the way round (bearing ${a})`);
  }
  lift(g, p);
  const r0 = Math.hypot(p.body.x - m.x, p.body.z - m.z), ux = (p.body.x - m.x) / r0, uz = (p.body.z - m.z) / r0;
  const rOf = (b) => Math.hypot(b.x - m.x, b.z - m.z);
  // carried straight at the rim
  place(g, p, m.x + ux * (GOLD_PEN - 5), m.z + uz * (GOLD_PEN - 5));
  g.flush();
  input(p, { mx: ux, mz: uz });
  step(g, 8);
  assert.ok(Math.abs(rOf(p.body) - GOLD_PEN) < 0.1, `the carrier stops at the rim (${rOf(p.body).toFixed(1)} m out)`);
  assert.ok(w.heightAt(p.body.x, p.body.z) > m.top - 0.6);
  const told = events(g, 'nope').filter((e) => /rim/.test(e.why));
  assert.ok(told.length >= 1 && told.length <= 2 && told.every((e) => e._to === p.id), `and is told why, now and then (${told.length})`);
  // empty hands go where they like
  field(g, free, { x: m.x + ux * (GOLD_PEN - 5) + uz * 3, z: m.z + uz * (GOLD_PEN - 5) - ux * 3 });
  input(free, { mx: ux, mz: uz });
  step(g, 4);
  assert.ok(rOf(free.body) > GOLD_PEN + 4, 'the line is the egg\'s, not the posse\'s');
  bench(free);
  // thrown at the rim, from a few steps back
  place(g, p, m.x + ux * (GOLD_PEN - 4), m.z + uz * (GOLD_PEN - 4));
  input(p, { yaw: Math.atan2(ux, uz) }); step(g);
  assert.equal(act(g, p.id, 'toss'), true);
  assert.ok(until(g, () => gold.rest, 5));
  assert.ok(rOf(gold) <= GOLD_PEN + 0.01, `it comes down on the top (${rOf(gold).toFixed(1)} m out)`);
  assert.ok(w.heightAt(gold.x, gold.z) > m.top - 0.6 && Math.abs(gold.y - m.top) < 1);
  assert.deepEqual([gold.state, gold.hp], [EGG.LOOSE, 2], 'a throw nobody caught, and it cost what one always does');
  // never in the buggy: it is carried, or it is strapped into the plane
  field(g, mate, { x: gold.x - 1, z: gold.z }); step(g, 0.1);
  hold(g, mate, 0.4);
  assert.deepEqual(mate.carry, [gold.id]);
  const bs = g.buggy.s;
  place(g, mate, bs.p[0] + 2.3, bs.p[2]); step(g, 0.2);
  assert.notEqual(mate.prompt && mate.prompt[0], 'mount');
  for (let seat = 1; seat < g.buggy.seats.length; seat++) assert.equal(Vehicles.mount(g, mate, g.buggy, seat), false);
  field(g, free, { x: bs.p[0] - 2.3, z: bs.p[2] }); step(g, 0.2);
  assert.equal(free.prompt[0], 'mount', 'empty hands may ride');
  checkEggs(g);
});

// --- the plane ------------------------------------------------------------------------

test('strapped in with nobody at the stick: beside the cockpit E is the seat; at the tail it is the basket', () => {
  const g = quiet(5);
  const p = P(g, 1), q = P(g, 2), gold = golden(g), pl = g.plane;
  load(g, lift(g, p) && p);
  const cockpit = alongside(pl, PLANE.SEATS[0][2]), tail = alongside(pl, PLANE.CARGO[2]);
  // whoever strapped it in can climb straight in and fly it
  field(g, p, cockpit); step(g, 0.1);
  assert.deepEqual([p.prompt[0], p.prompt[1], p.prompt[3]], ['mount', pl.id, 'drive']);
  // the basket is in the tail: lifting it back out is done from there, and it is not quick
  field(g, p, tail); step(g, 0.1);
  assert.equal(p.prompt[0], 'unload');
  // with somebody at the stick the basket is shut
  field(g, q, cockpit); step(g, 0.1);
  hold(g, q, 0.3);
  assert.deepEqual(q.mount && [q.mount.id, q.mount.seat], [pl.id, 0]);
  step(g, 0.1);
  assert.deepEqual([p.prompt[0], p.prompt[3]], ['mount', 'ride'], 'at the tail it is a seat in the back now');
  assert.equal(Vehicles.dismount(g, q, true), true);
  bench(q); place(g, q, cockpit.x + 20, cockpit.z);
  step(g, 0.1);
  assert.equal(p.prompt[0], 'unload');
  input(p, { b: BTN.INTERACT }); step(g, 0.8);
  assert.equal(gold.state, EGG.CARGO, 'still strapped in');
  step(g, 0.5); input(p, {}); step(g, 2 * DT);
  assert.deepEqual([p.carry, gold.state, g.state.egg[5]], [[gold.id], EGG.CARRIED, 0]);
  assert.deepEqual(events(g, 'unloaded').map((e) => [e.id, e.egg]), [[p.id, gold.id]], 'and everybody is told who lifted it out');
  // in the arms again, anywhere alongside: it goes back in the basket
  place(g, p, cockpit.x, cockpit.z); step(g, 0.1);
  assert.equal(p.prompt[0], 'load');
  checkEggs(g);
});

// --- people and bots --------------------------------------------------------------------

/**
 * The mesa, the Golden Egg loose on it, and one person in a posse of bots. The person is `h1`
 * and does exactly what the test feeds in, tick by tick, through the same door a client's
 * input comes through. `cuckoo` names who drew the card (null: nobody).
 */
function mesa({ seed = 3, cuckoo = 'h1', n = 5, sus = null, thrownOut = null } = {}) {
  const g = new Game({ seed, debug: true, fillBots: true, minPlayers: n, ...(cuckoo ? { forceCuckoo: cuckoo } : { noCuckoo: true }) });
  installBots(g);
  g.addPlayer({ id: 'h1', name: 'Hog', role: 'tail' });
  const h = g.players.get('h1');
  h.connected = true;
  g.start();
  let seq = 1;
  const feed = (o = {}) => g.handleInput('h1', { s: seq++, mx: 0, mz: 0, yaw: null, b: 0, ax: 0, az: 0, ...o });
  feed();
  for (let i = 0; i < 900 && g.phase !== PHASE.TRAIL; i++) { act(g, 'h1', 'skipIntro'); feed(); g.step(); }
  // `thrownOut`: the Cuckoo was found at an earlier fire and rides with the birds (what the vote does to it)
  if (thrownOut) { const c = g.players.get(thrownOut); assert.ok(c.cuckoo); c.team = TEAM.BIRD; c.swaps = 0; c.card = null; c.canSwap = false; }
  dbg(g, 'day', { n: 3 }, 'h1'); dbg(g, 'skip', {}, 'h1');
  for (let i = 0; i < 60 * 40 && g.phase !== PHASE.GETAWAY; i++) {
    // `sus`: what the bots' ledgers hold after the last fire, written in before the mesa (bot id -> { rider id: score })
    if (sus) for (const id in sus) for (const who in sus[id]) g.players.get(id).ai.sus.set(who, sus[id][who]);
    if (g.phase === PHASE.BOSS && g.subT > 0.2) dbg(g, 'skip', {}, 'h1');
    feed(); g.step();
  }
  assert.equal(g.phase, PHASE.GETAWAY);
  assert.deepEqual(g.list().map((p) => p.id).sort(), [...['bot1', 'bot2', 'bot3', 'bot4'].slice(0, n - 1), 'h1']);
  const gold = golden(g), pl = g.plane;
  const seen = []; // every event of the run, with the second it happened
  let t = 0;
  /** Run until the day ends, `stop()` says so or `maxSecs` pass; `each()` feeds the person's input every tick. */
  const run = (each, { maxSecs = 240, stop = () => false } = {}) => {
    const t1 = t + maxSecs;
    while (g.phase === PHASE.GETAWAY && t < t1 && !stop()) {
      each();
      g.step(); t += DT;
      for (const ev of g.events) seen.push({ ...ev, t });
      g.flush();
    }
    assert.ok(!g.botErr, g.botErr ? g.botErr.stack : '');
    return t;
  };
  return { g, h, gold, pl, feed, run, seen, at: () => t, first: (pred) => seen.find(pred) };
}
const result = (g) => (g.result ? `${g.result.winner}/${g.result.reason}` : `still ${g.phase}`);

test('bots do not let the Golden Egg be sat on: held and going nowhere, it is taken and flown out', () => {
  const m = mesa();
  const { g, h, gold } = m;
  Players.placeAt(g, h, gold.x + 1, gold.z);
  // the person lifts it and stands still with it for the rest of the day
  m.run(() => m.feed(h.carry.length ? {} : { b: BTN.INTERACT }));
  const lifted = m.first((e) => e.e === 'pickup' && e.id === 'h1' || (e.e === 'handoff' && e.to === 'h1'));
  const taken = m.first((e) => e.e === 'handoff' && e.taken && e.from === 'h1');
  assert.ok(taken, 'somebody took it off them');
  assert.ok(taken.t < STALL + 9, `within a few seconds of ${STALL} of going nowhere (at ${taken.t.toFixed(1)} s)`);
  assert.ok(g.players.get(taken.to).bot);
  assert.equal(result(g), 'posse/golden-out');
  assert.equal(gold.hp, 3);
  assert.ok(m.at() < 150, `with time to spare (${m.at().toFixed(0)} s of ${g.rules.getawayTime})`);
  assert.ok(lifted === undefined || lifted.t < taken.t);
});

test('...stood over and never lifted, a bot lifts it; carried the wrong way, it is run down and taken', () => {
  {
    const m = mesa();
    const { g, h, gold } = m;
    Players.placeAt(g, h, gold.x + 0.8, gold.z);
    m.run(() => m.feed(), { stop: () => gold.state === EGG.CARRIED, maxSecs: 40 });
    assert.equal(gold.state, EGG.CARRIED);
    assert.ok(g.players.get(gold.holder).bot && m.at() < LIE + 9, `a person standing over it is waited for, for ${LIE} seconds (lifted at ${m.at().toFixed(1)} s)`);
    m.run(() => m.feed());
    assert.equal(result(g), 'posse/golden-out');
  }
  {
    const m = mesa();
    const { g, h, gold, pl } = m;
    Players.placeAt(g, h, gold.x + 1, gold.z);
    // off with it, directly away from the plane
    m.run(() => {
      if (!h.carry.length) return m.feed({ b: m.at() < 2 ? BTN.INTERACT : 0 });
      const dx = h.body.x - pl.s.p[0], dz = h.body.z - pl.s.p[2], l = Math.hypot(dx, dz) || 1;
      return m.feed({ mx: dx / l, mz: dz / l, yaw: Math.atan2(dx, dz) });
    });
    const taken = m.first((e) => e.e === 'handoff' && e.taken && e.from === 'h1');
    assert.ok(taken && taken.t < 25, `run down and taken (at ${taken ? taken.t.toFixed(1) : '-'} s)`);
    assert.equal(result(g), 'posse/golden-out');
    assert.equal(gold.hp, 3);
  }
});

test('...and the stick: a pilot who sits on a loaded plane is hauled out, and a third rider flies', () => {
  const m = mesa();
  const { g, h, gold, pl } = m;
  const cockpit = alongside(pl, PLANE.SEATS[0][2]);
  Players.placeAt(g, h, cockpit.x, cockpit.z);
  g.step();
  assert.equal(Vehicles.mount(g, h, pl, 0), true);
  m.run(() => m.feed()); // at the stick from the first second, and never touches a thing
  const loaded = m.first((e) => e.e === 'loaded'), hauled = m.first((e) => e.e === 'hauled');
  assert.ok(loaded && hauled && loaded.t < hauled.t, 'they have nothing on this pilot, so the egg goes in behind them...');
  assert.equal(hauled.id, 'h1');
  assert.ok(hauled.t - loaded.t > SIT - 1 && hauled.t - loaded.t < SIT + 12, `...and ${SIT} seconds of sitting on it later, out they come (${(hauled.t - loaded.t).toFixed(1)} s)`);
  const flier = m.first((e) => e.e === 'mount' && e.v === pl.id && e.seat === 0 && e.t > hauled.t);
  assert.ok(flier && flier.id !== 'h1' && flier.id !== hauled.by, 'the stick goes to neither of them');
  assert.equal(result(g), 'posse/golden-out');
  assert.equal(gold.hp, 3);
});

test('a rider who has thrown it away is not handed the stick - one they have nothing on is, and a Cuckoo then does what a Cuckoo does', () => {
  // thrown away in front of everybody, then into the pilot's seat as if nothing had happened
  {
    const m = mesa();
    const { g, h, gold, pl } = m;
    Players.placeAt(g, h, gold.x + 1, gold.z);
    let thrown = false;
    m.run(() => {
      if (h.mount) return m.feed(gold.state === EGG.CARGO ? { b: BTN.SPRINT, mz: pl.s.air ? 1 : 0 } : { b: BTN.JUMP });
      if (!thrown) {
        if (!h.carry.length) return m.feed({ b: BTN.INTERACT });
        thrown = true; act(g, 'h1', 'toss');
        return m.feed();
      }
      const c = alongside(pl, PLANE.SEATS[0][2]), d = Math.hypot(c.x - h.body.x, c.z - h.body.z);
      return m.feed(d > 1 ? { mx: (c.x - h.body.x) / d, mz: (c.z - h.body.z) / d, b: BTN.SPRINT } : { b: BTN.INTERACT });
    });
    const sat = m.first((e) => e.e === 'mount' && e.id === 'h1' && e.seat === 0);
    const hauled = m.first((e) => e.e === 'hauled' && e.id === 'h1'), loaded = m.first((e) => e.e === 'loaded');
    assert.ok(sat, 'the seat was theirs for the taking');
    assert.ok(hauled && loaded && hauled.t < loaded.t, 'out they come before the egg goes in');
    assert.equal(m.seen.some((e) => e.e === 'mount' && e.id === 'h1' && e.seat === 0 && e.t > hauled.t), false, 'and they do not get it back');
    assert.equal(result(g), 'posse/golden-out');
    assert.equal(gold.hp, 2, 'the one throw is all it cost');
  }
  // the Cuckoo that kept its cover: at the stick like anybody, handed the egg, and into the ground with it
  {
    const m = mesa();
    const { g, h, gold, pl } = m;
    const c = alongside(pl, PLANE.SEATS[0][2]);
    Players.placeAt(g, h, c.x, c.z);
    g.step();
    assert.equal(Vehicles.mount(g, h, pl, 0), true);
    m.run(() => {
      if (gold.state !== EGG.CARGO) return m.feed({ b: BTN.SPRINT }); // (the wheels are chocked: nothing happens)
      if (!pl.s.air) return m.feed({ b: BTN.SPRINT, mz: pl.s.speed > PLANE.V_ROTATE + 2 ? -1 : 0 });
      return m.feed({ b: BTN.SPRINT, mz: pl.s.p[1] - g.world.heightAt(pl.s.p[0], pl.s.p[2]) > 25 ? 1 : -0.4 });
    });
    const loaded = m.first((e) => e.e === 'loaded');
    assert.ok(loaded && !m.seen.some((e) => e.e === 'hauled'), 'nobody had a reason to stop it');
    assert.equal(m.seen.some((e) => e.e === 'takeoff' && e.t < loaded.t), false, 'it went nowhere until the egg was aboard');
    assert.equal(result(g), 'cuckoo/golden-broken', 'who flies is the last thing the posse has to get right');
    assert.equal(gold.state, EGG.SMASHED);
  }
});

test('the queue for the stick: a person beside the plane gets first call, then the nearest bot - and nobody leaves a loaded plane to chase birds', () => {
  // a person at the cockpit who does nothing
  {
    const m = mesa({ cuckoo: null });
    const { g, h, pl } = m;
    const c = alongside(pl, PLANE.SEATS[0][2]);
    Players.placeAt(g, h, c.x, c.z);
    let far = 0;
    const nearestBot = () => Math.min(...g.list().filter((p) => p.bot && p.dazed <= 0).map((p) => Math.hypot(p.body.x - pl.s.p[0], p.body.z - pl.s.p[2])));
    m.run(() => { if (m.first((e) => e.e === 'loaded') && !pl.seats[0] && m.at() > m.first((e) => e.e === 'loaded').t + 3) far = Math.max(far, nearestBot()); m.feed(); }, { stop: () => !!pl.seats[0] });
    const loaded = m.first((e) => e.e === 'loaded'), took = m.first((e) => e.e === 'mount' && e.v === pl.id && e.seat === 0);
    assert.ok(loaded && took && g.players.get(took.id).bot);
    const waited = took.t - loaded.t;
    assert.ok(waited > 13.5 && waited < 17, `fourteen seconds for the person to take it (waited ${waited.toFixed(1)} s)`);
    assert.ok(far < 12, `and all that while a bot stood by the plane (the nearest was never more than ${far.toFixed(1)} m off)`);
    m.run(() => m.feed());
    assert.equal(result(g), 'posse/golden-out');
  }
  // nobody but bots
  {
    const g = botGame(5, { seed: 3, debug: true, noCuckoo: true });
    g.start();
    dbg(g, 'skip'); dbg(g, 'day', { n: 3 }); dbg(g, 'skip');
    assert.ok(until(g, () => { if (g.phase === PHASE.BOSS && g.subT > 0.2) dbg(g, 'skip'); return g.phase === PHASE.GETAWAY; }, 40));
    const pl = g.plane;
    let loadedAt = -1, tookAt = -1, t = 0;
    while (g.phase === PHASE.GETAWAY && tookAt < 0 && t < 200) {
      g.step(); t += DT;
      if (loadedAt < 0 && events(g, 'loaded').length) loadedAt = t;
      if (loadedAt >= 0 && pl.seats[0]) tookAt = t;
      g.flush();
    }
    assert.ok(loadedAt > 0 && tookAt > 0 && tookAt - loadedAt < 1.5, `no waiting about when there is nobody to wait for (${(tookAt - loadedAt).toFixed(2)} s)`);
    assert.ok(!g.botErr);
  }
});

test('bots start the last day not trusting whoever most of them would have thrown out at the last fire', () => {
  const all = (score, bots = 4) => Object.fromEntries(['bot1', 'bot2', 'bot3', 'bot4'].slice(0, bots).map((id, i) => [id, { h1: Array.isArray(score) ? score[i] : score }]));
  const sitAtTheStick = (sus, opts = {}) => {
    const m = mesa({ cuckoo: null, sus, ...opts });
    const { g, h, pl } = m;
    const c = alongside(pl, PLANE.SEATS[0][2]);
    Players.placeAt(g, h, c.x, c.z);
    g.step();
    assert.equal(Vehicles.mount(g, h, pl, 0), true);
    m.run(() => m.feed(), { stop: () => !!m.first((e) => e.e === 'loaded'), maxSecs: 120 });
    return { hauled: m.first((e) => e.e === 'hauled'), loaded: m.first((e) => e.e === 'loaded') };
  };
  // every ledger has them past the mark it votes at: they do not get to fly it, whoever they are
  const out = sitAtTheStick(all(2.5));
  assert.ok(out.hauled && out.loaded && out.hauled.id === 'h1' && out.hauled.t < out.loaded.t, 'hauled out before the egg goes in');
  // half the posse is not most of it
  const half = sitAtTheStick(all([2.5, 2.5, 0.4, 0.4]));
  assert.ok(half.loaded && !half.hauled, 'the egg goes in behind them');
  // and a rider nobody has anything on
  const clean = sitAtTheStick(all(1.9));
  assert.ok(clean.loaded && !clean.hauled);
  // With nobody left to find, an old ledger is only a record of who has been clumsy: once the
  // Cuckoo has been thrown out, or in a posse too small to have had one, it costs nobody the stick.
  const found = sitAtTheStick(all(2.5), { cuckoo: 'bot4', thrownOut: 'bot4' });
  assert.ok(found.loaded && !found.hauled, 'the Cuckoo is out: the egg goes in behind a rider the ledgers were hard on');
  const four = sitAtTheStick(all(2.5, 3), { n: 4 });
  assert.ok(four.loaded && !four.hauled, 'four riders: there never was a Cuckoo');
});

test('a bot Cuckoo picks its ending: keep the mask on and queue for the stick, or show its hand and hang back', () => {
  const lastDay = (forStick, carries = false) => {
    const g = botGame(5, { seed: 3, debug: true, forceCuckoo: 'bot2' });
    g.start();
    dbg(g, 'skip'); dbg(g, 'day', { n: 3 }); dbg(g, 'skip');
    assert.ok(until(g, () => { if (g.phase === PHASE.BOSS && g.subT > 0.2) dbg(g, 'skip'); return g.phase === PHASE.GETAWAY; }, 40));
    const ck = g.players.get('bot2'), pl = g.plane, gold = golden(g);
    assert.ok(ck.cuckoo && ck.team === 'posse', 'still in the posse, mask on');
    assert.ok(until(g, () => ck.ai.goldOf === g.priv.getaway, 1), 'it has made its plan for the day');
    ck.ai.forStick = forStick; ck.ai.snatch = 0;
    if (carries) {
      // the Cuckoo is the one standing by the egg; the rest of the posse starts over by the plane
      for (const q of g.list()) if (q !== ck) Players.placeAt(g, q, pl.s.p[0] + 6, pl.s.p[2] + 6);
      Players.placeAt(g, ck, gold.x + 1, gold.z);
    }
    const seen = [];
    let t = 0, placed = !!carries;
    while (g.phase === PHASE.GETAWAY && t < 240) {
      // the moment the egg is strapped in, the Cuckoo is the bot standing nearest the cockpit
      if (!placed && gold.state === EGG.CARGO) { placed = true; const c = alongside(pl, PLANE.SEATS[0][2]); Players.placeAt(g, ck, c.x, c.z); ck.dazed = 0; }
      g.step(); t += DT;
      for (const ev of g.events) seen.push({ ...ev, t });
      g.flush();
    }
    assert.ok(!g.botErr, g.botErr ? g.botErr.stack : '');
    const loaded = seen.find((e) => e.e === 'loaded');
    const pilot = seen.find((e) => e.e === 'mount' && e.v === pl.id && e.seat === 0 && loaded && e.t >= loaded.t);
    return { g, seen, loaded, pilot, gold };
  };
  // the mask and the stick: no fumble on the way, first into the seat like any bot would be, and then the ground
  const covert = lastDay(true);
  assert.equal(covert.seen.some((e) => e.e === 'toss' && e.id === 'bot2'), false, 'it carried and fought like one of the posse');
  assert.equal(covert.pilot.id, 'bot2');
  assert.ok(covert.pilot.t - covert.loaded.t < 1.5, 'the nearest bot takes the stick, and that was the Cuckoo');
  assert.equal(result(covert.g), 'cuckoo/golden-broken');
  assert.deepEqual(covert.seen.filter((e) => e.e === 'planeCrash').map((e) => e.by), ['bot2']);
  // its hand shown: it hangs back from the stick, and somebody loyal flies
  const overt = lastDay(false);
  assert.notEqual(overt.pilot.id, 'bot2');
  assert.equal(result(overt.g), 'posse/golden-out');
  // and with the egg in its own arms: the one that wants the stick carries it to the plane like a friend...
  const friend = lastDay(true, true);
  const lifted = friend.seen.find((e) => e.e === 'pickup' && e.egg === friend.gold.id);
  assert.equal(lifted && lifted.id, 'bot2', 'the Cuckoo had it first');
  assert.equal(friend.seen.some((e) => e.e === 'toss' && e.id === 'bot2'), false, 'not one fumble');
  // ...and the one that does not drops it once, where nobody can catch it
  const butter = lastDay(false, true);
  const toss = butter.seen.find((e) => e.e === 'toss' && e.id === 'bot2');
  assert.ok(toss && (!butter.loaded || toss.t < butter.loaded.t), 'butterfingers, on the way');
  assert.equal(butter.seen.filter((e) => e.e === 'toss' && e.id === 'bot2').length, 1, 'once');
  assert.equal(result(butter.g), 'posse/golden-out', 'the posse picks it up and flies it out a knock the worse');
  assert.equal(butter.g.result.eggs.golden, 2);
});
