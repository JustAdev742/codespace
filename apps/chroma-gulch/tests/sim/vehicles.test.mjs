// The trail, and what the posse rides on it: the buggy, the horses and the plane.
// Everything here is driven, ridden or flown through the real physics by a puppet's inputs.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { puppetGame, toTrail, toRaid, P, step, until, events, input, act, place, openSpot, checkEggs, PHASE, EGG, DT } from '../helpers.mjs';
import * as Vehicles from '../../src/sim/vehicles.js';
import * as Eggs from '../../src/sim/eggs.js';
import * as Birds from '../../src/sim/birds.js';
import { BTN, TEAM, CAUSE, MOUNT, HAUL_LOCK } from '../../src/shared/constants.js';
import { BASE_RULES, pollById, applyModifiers } from '../../src/shared/rules.js';
import { BUGGY, buggyYaw } from '../../src/shared/physics/buggy.js';
import { HORSE, makeHorse } from '../../src/shared/physics/horse.js';
import { PLANE } from '../../src/shared/physics/plane.js';
import { WORLD_HALF } from '../../src/shared/world.js';
import { BS } from '../../src/shared/birds.js';

const trail = (n = 5, opts = {}) => toTrail(puppetGame(n, { noCuckoo: true, ...opts }));
const clamp = (x, a, b) => Math.max(a, Math.min(b, x));
const far = (a, b) => Math.hypot(a[0] - b[0], a[2] - b[2]);
/** Take the reins of the buggy. */
function drive(g, p) { assert.ok(Vehicles.mount(g, p, g.buggy, 0)); return g.buggy.s; }
/** Foot down until the buggy is doing `v`. */
function upTo(g, p, v) { input(p, { mz: 1 }); assert.ok(until(g, () => g.buggy.s.speed >= v, 20), `the buggy reaches ${v} m/s`); }
/** Metres and seconds the buggy takes to stop from 12 m/s with `inp` held, or null if it is still rolling after `max` s. */
function stopping(rules, inp, max = 20) {
  const g = trail();
  if (rules) g.rules = { ...g.rules, ...rules };
  const p = P(g, 1), s = drive(g, p);
  upTo(g, p, 12);
  const at = [...s.p], t0 = g.time;
  input(p, inp);
  if (!until(g, () => Math.abs(s.speed) < 0.5, max)) return null;
  return { m: far(s.p, at), s: g.time - t0, cracks: g.crate.cracksToday };
}
/** Tip the buggy onto its roof where it stands. */
function capsize(g) {
  const s = g.buggy.s, h = buggyYaw(s) / 2;
  s.q[0] = Math.sin(h); s.q[1] = 0; s.q[2] = Math.cos(h); s.q[3] = 0; // its heading, rolled half a turn
  s.p[1] += 1.2;
}
/** A spot on the lake shore with a clear run down into deep water: { x, z, yaw } facing the water. */
function slipway(g) {
  const w = g.world;
  let deep = null;
  for (let x = -600; x <= 600; x += 10) for (let z = -600; z <= 600; z += 10) { const d = w.waterDepthAt(x, z); if (!deep || d > deep.d) deep = { x, z, d }; }
  for (let a = 0; a < 6.28; a += 0.39) {
    let d = 0;
    while (d < 300 && w.waterDepthAt(deep.x + Math.sin(a) * d, deep.z + Math.cos(a) * d) > 0) d++;
    let clear = true;
    for (let k = 0; k <= 22 && clear; k += 2) clear = openSpot(g, deep.x + Math.sin(a) * (d + k), deep.z + Math.cos(a) * (d + k), 1.8) || k < 2;
    if (clear) return { x: deep.x + Math.sin(a) * (d + 22), z: deep.z + Math.cos(a) * (d + 22), yaw: a + Math.PI };
  }
  throw new Error('no slipway on this lake');
}
/** Fly the plane by the stick: hold the nose at `pitch` and the throttle at `thr` for `secs`, or until `stop`. */
function fly(g, p, { pitch, thr, secs, stop }) {
  const s = g.plane.s, n = Math.round(secs / DT);
  for (let i = 0; i < n; i++) {
    input(p, { mz: -clamp((pitch - s.pitch) * 6, -1, 1), b: s.thr < thr - 0.02 ? BTN.SPRINT : s.thr > thr + 0.02 ? BTN.SNEAK : 0 });
    g.step();
    if (stop && stop(s)) return true;
  }
  return false;
}
const height = (g) => g.plane.s.p[1] - PLANE.GEAR - Math.max(g.world.heightAt(g.plane.s.p[0], g.plane.s.p[2]), 0);
/** Off the town strip and back onto it: a hop a few metres up, then down at `descent` radians of nose. */
function hop(descent, { passengerEgg = true } = {}) {
  const g = trail();
  const pilot = P(g, 1), rider = P(g, 2), pl = g.plane, s = pl.s;
  assert.ok(Vehicles.mount(g, pilot, pl, 0));
  let egg = null;
  if (passengerEgg) {
    egg = Eggs.crateEggs(g)[0];
    Eggs.setState(g, egg, EGG.LOOSE, { x: rider.body.x, y: rider.body.y + 1, z: rider.body.z, rest: true });
    assert.ok(Eggs.pickUp(g, rider, egg));
    assert.ok(Vehicles.mount(g, rider, pl, 1), 'a passenger may bring an egg aboard');
  }
  input(pilot, { b: BTN.SPRINT });
  assert.ok(until(g, () => s.speed >= PLANE.V_ROTATE + 1, 30));
  fly(g, pilot, { pitch: 0.2, thr: 1, secs: 1.2 });
  const top = height(g);
  fly(g, pilot, { pitch: descent, thr: 0.3, secs: 30, stop: () => !s.air || pl.wrecked });
  input(pilot, {});
  return { g, pilot, rider, pl, s, egg, top };
}

// --- the morning: where to ---------------------------------------------------------
test('the day opens with a choice of nest: the posse votes in the open and the majority rides', () => {
  const g = trail(6);
  assert.deepEqual([g.phase, g.sub], [PHASE.TRAIL, 'plan']);
  assert.deepEqual(g.state.options, ['magpie', 'vulture', 'heron'], 'every gang but the Roost, which waits for the last day');
  const ranger = P(g, 5), turncoat = P(g, 6);
  ranger.team = TEAM.RANGER; turncoat.team = TEAM.BIRD;
  assert.equal(act(g, 'p1', 'dest', { nest: 'roost' }), false, 'not on offer');
  assert.equal(act(g, 'p1', 'dest', { nest: 'nowhere' }), false);
  assert.equal(act(g, ranger.id, 'dest', { nest: 'heron' }), false, 'a Lone Ranger follows; it does not choose');
  assert.equal(act(g, turncoat.id, 'dest', { nest: 'heron' }), false);
  act(g, 'p1', 'dest', { nest: 'heron' });
  act(g, 'p1', 'dest', { nest: 'vulture' }); // a change of mind
  act(g, 'p2', 'dest', { nest: 'vulture' });
  act(g, 'p3', 'dest', { nest: 'magpie' });
  assert.deepEqual(events(g, 'destVote').map((e) => [e.id, e.nest, e._to]), [['p1', 'heron', undefined], ['p1', 'vulture', undefined], ['p2', 'vulture', undefined], ['p3', 'magpie', undefined]]);
  step(g, 5);
  assert.equal(g.sub, 'plan', 'it waits for the last rider');
  act(g, 'p4', 'dest', { nest: 'magpie' });
  assert.ok(until(g, () => g.sub === 'travel', 0.5), 'four of four riders have spoken: the Ranger and the turncoat are not waited for');
  assert.ok(['vulture', 'magpie'].includes(g.nest.id), 'two against two: one of the tied pair, by lot');
  assert.deepEqual(events(g, 'destination').map((e) => [e.nest, e.name]), [[g.nest.id, g.nest.name]]);
  // nobody votes: the trail does not wait for ever
  const idle = trail();
  assert.ok(until(idle, () => idle.sub === 'travel', BASE_RULES.planTime + 1));
  assert.ok(Math.abs(idle.phaseT - BASE_RULES.planTime) < 0.1);
  assert.ok(idle.state.options.includes(idle.nest.id));
});

test('the trail is calm: no birds, no blows, and the only clock is nightfall - which strands nobody', () => {
  const g = trail();
  for (const p of g.posse()) act(g, p.id, 'dest', { nest: 'heron' });
  until(g, () => g.sub === 'travel', 5);
  step(g, 90);
  assert.equal(g.birds.length, 0, 'the gangs keep to their nests');
  assert.equal(events(g, 'hurt').length + events(g, 'dazed').length + events(g, 'alarm').length, 0);
  assert.deepEqual([g.phase, g.sub], [PHASE.TRAIL, 'travel'], 'a minute and a half of standing about, and nothing has hurried anyone');
  assert.ok(BASE_RULES.trailCap >= 9 * 60 && BASE_RULES.trailWarn >= 6 * 60, 'nightfall is well past the six minutes a ride takes');
  // a posse that never gets there is brought in at dusk, eggs and all
  g.rules = { ...g.rules, trailWarn: 100, trailCap: 104 };
  const stake = g.crate.count;
  assert.ok(until(g, () => events(g, 'dusk').length > 0, 12), 'first a warning');
  assert.equal(events(g, 'nightfall').length, 0);
  assert.ok(until(g, () => events(g, 'nightfall').length > 0, 6));
  assert.ok(until(g, () => g.sub === 'gather', 2));
  assert.ok(far(g.buggy.s.p, [g.nest.staging.x, 0, g.nest.staging.z]) < 2, 'the buggy is at the nest');
  assert.equal(events(g, 'smoothRide').length, 0, 'but nobody is praised for the driving');
  assert.equal(g.crate.count, stake);
  assert.ok(until(g, () => g.phase === PHASE.RAID, BASE_RULES.gatherTime + 1));
  const st = g.nest.staging;
  for (const p of g.posse()) assert.ok(Math.hypot(p.body.x - st.x, p.body.z - st.z) < 10, 'and every straggler has been whistled in');
});

test('arriving: stop inside the ring with the crate intact and the whole posse starts the raid with a head start', () => {
  const run = (rough) => {
    const g = trail();
    for (const p of g.posse()) act(g, p.id, 'dest', { nest: 'magpie' });
    until(g, () => g.sub === 'travel', 5);
    const st = g.nest.staging;
    Vehicles.parkBuggy(g, st.x, st.z - 34, 0);
    for (const [i, p] of g.posse().entries()) place(g, p, st.x + 4 + i, st.z - 30);
    const d = P(g, 1), s = drive(g, d);
    assert.ok(Vehicles.mount(g, P(g, 2), g.buggy, 1));
    if (rough) Eggs.crackInCrate(g, 1, CAUSE.JOLT, 3);
    input(d, { mz: 1 });
    step(g, 0.5);
    assert.equal(events(g, 'arrived').length, 0);
    assert.equal(g.state.dist, Math.round(far(s.p, [st.x, 0, st.z])), 'the distance to run is on the HUD');
    assert.ok(until(g, () => far(s.p, [st.x, 0, st.z]) < 9, 20));
    step(g, 0.3);
    assert.equal(events(g, 'arrived').length, 0, 'rolling through is not arriving');
    input(d, { b: BTN.JUMP });
    assert.ok(until(g, () => g.sub === 'gather', 6));
    assert.deepEqual(events(g, 'arrived').map((e) => e.nest), ['magpie']);
    return g;
  };
  const smooth = run(false);
  assert.equal(events(smooth, 'smoothRide').length, 1);
  for (const p of smooth.posse()) assert.equal(p.superCharge, 0.2, 'not a crack all the way: every rider starts with a fifth of a super');
  const rough = run(true);
  assert.equal(events(rough, 'smoothRide').length, 0);
  for (const p of rough.posse()) assert.equal(p.superCharge, 0);
  // the raid starts once everyone is there: three on foot beside it, two still in their seats
  step(smooth, 1);
  assert.deepEqual([smooth.state.near, smooth.state.need], [5, 5]);
  assert.ok(until(smooth, () => smooth.phase === PHASE.RAID, 4), 'no waiting about once the posse is together');
  assert.ok(smooth.posse().every((p) => !p.mount), 'everyone steps down');
  assert.equal(smooth.buggyLocked, true);
  checkEggs(smooth);
});

// --- the buggy ---------------------------------------------------------------------
test('the buggy drives like a buggy: it gathers speed, holds the road, steers and stops', () => {
  const g = trail();
  const p = P(g, 1), s = g.buggy.s, yaw0 = buggyYaw(s), at = [...s.p];
  assert.ok(Vehicles.mount(g, p, g.buggy, 0));
  assert.deepEqual(events(g, 'mount').map((e) => [e.id, e.v, e.seat]), [[p.id, g.buggy.id, 0]]);
  step(g, 1);
  assert.ok(Math.abs(s.speed) < 0.05 && far(s.p, at) < 0.05, 'it stands still until asked');
  input(p, { mz: 1 }); step(g, 2);
  assert.ok(s.speed > 7 && s.speed < 10, `two seconds of throttle: ${s.speed.toFixed(1)} m/s`);
  step(g, 6);
  assert.ok(s.speed > 12.5 && s.speed <= BUGGY.TOP_SPEED, `it tops out at ${s.speed.toFixed(1)} m/s`);
  assert.ok(s.up > 0.98 && s.contact === 15, 'four wheels on the road');
  assert.ok(Math.abs(buggyYaw(s) - yaw0) < 0.03, 'and it tracks straight');
  assert.ok(g.buggy.flags & Vehicles.VF.ENGINE);
  assert.ok(Math.abs(p.day.drove - far(s.p, at)) < 1.5, 'the metres are booked to whoever is at the reins');
  assert.equal(g.crate.lastDriver, p.id);
  assert.equal(g.crate.cracksToday, 0, 'flat out down the main street does not crack an egg');
  // the driver sits where the seat is
  const seat = Vehicles.vehiclePoint(g.buggy, BUGGY.SEATS[0]);
  assert.ok(Math.hypot(p.body.x - seat[0], p.body.z - seat[2]) < 0.4);
  // steering: a touch of left lock swings it left, gently at speed
  input(p, { mz: 1, mx: -1 }); step(g, 1);
  const turned = buggyYaw(s) - yaw0;
  assert.ok(turned > 0.15 && turned < 1.2, `a second of left lock turns it ${turned.toFixed(2)} rad to the left`);
  assert.ok(s.up > 0.9, 'without putting it on its side');
  // and it stops
  input(p, { b: BTN.JUMP });
  const from = [...s.p];
  assert.ok(until(g, () => Math.abs(s.speed) < 0.3, 6));
  assert.ok(far(s.p, from) < 14, `the brake stops it in ${far(s.p, from).toFixed(1)} m`);
  step(g, 2);
  const rest = [...s.p];
  step(g, 3);
  assert.ok(far(s.p, rest) < 0.05, 'and it stays where it is left');
});

test('driving takes both hands: an egg rides in a lap, never at the reins', () => {
  const g = trail();
  const p = P(g, 1), bug = g.buggy, s = bug.s, yaw = buggyYaw(s);
  const egg = Eggs.crateEggs(g)[0];
  Eggs.setState(g, egg, EGG.LOOSE, { x: p.body.x, y: p.body.y + 1, z: p.body.z, rest: true });
  assert.ok(Eggs.pickUp(g, p, egg));
  // beside the door, by the crate, E stows the egg; up by the front wheel it is a seat that is on offer
  place(g, p, s.p[0] + Math.cos(yaw) * 2, s.p[2] - Math.sin(yaw) * 2);
  step(g, 0.2);
  assert.equal(p.prompt[0], 'deposit');
  place(g, p, s.p[0] + Math.sin(yaw) * 2.6 + Math.cos(yaw) * 1.3, s.p[2] + Math.cos(yaw) * 2.6 - Math.sin(yaw) * 1.3);
  step(g, 0.2);
  assert.deepEqual([p.prompt[0], p.prompt[3]], ['mount', 'ride'], 'and the only seat on offer is a passenger\'s');
  assert.equal(Vehicles.mount(g, p, bug, 0), false);
  input(p, { b: BTN.INTERACT }); step(g, 0.4); input(p, {}); step(g, 0.1);
  assert.ok(p.mount && p.mount.seat !== 0);
  assert.deepEqual(p.carry, [egg.id], 'the egg comes aboard');
  // a friend drives; bailing out at speed costs the egg its bearer
  const d = P(g, 2);
  drive(g, d);
  upTo(g, d, 10);
  assert.equal(p.prompt[0], 'dismount');
  input(p, { b: BTN.INTERACT }); step(g, 0.4); input(p, {});
  assert.equal(p.mount, null);
  assert.ok(p.dazed > 0, 'jumping off at speed knocks the wind out of anyone');
  assert.notEqual(egg.state, EGG.CARRIED, 'and the egg goes flying');
  assert.equal(events(g, 'fumble').length, 1);
  checkEggs(g);
  // at a standstill, stepping down is just stepping down
  input(d, { b: BTN.JUMP }); until(g, () => Math.abs(s.speed) < 0.2, 6); input(d, {});
  step(g, 0.2);
  input(d, { b: BTN.INTERACT }); step(g, 0.4); input(d, {});
  assert.equal(d.mount, null);
  assert.equal(d.dazed, 0);
  assert.ok(Math.hypot(d.body.x - s.p[0], d.body.z - s.p[2]) < 3.2, 'beside the buggy');
});

test('the no-brakes poll: pedal and handbrake are dead, the engine still drags, and a stop takes far more road', () => {
  const day = applyModifiers(BASE_RULES, [pollById('brakes-or-map').a]);
  assert.deepEqual([day.buggyBrakes, day.planeMap], [false, true]);
  const other = applyModifiers(BASE_RULES, [pollById('brakes-or-map').b]);
  assert.deepEqual([other.buggyBrakes, other.planeMap], [true, false]);
  const braked = stopping(null, { b: BTN.JUMP });
  const pedal = stopping(null, { mz: -1 });
  assert.ok(braked.m < 11 && pedal.m < 11, `with brakes: ${braked.m.toFixed(1)} m on the handbrake, ${pedal.m.toFixed(1)} m on the pedal`);
  assert.equal(stopping({ buggyBrakes: false }, { b: BTN.JUMP }, 6), null, 'the handbrake does nothing at all');
  const engine = stopping({ buggyBrakes: false }, { mz: -1 });
  assert.ok(engine, 'leaning on reverse does bring it to a stop');
  assert.ok(engine.m > braked.m * 3 && engine.m < braked.m * 5, `in ${engine.m.toFixed(0)} m rather than ${braked.m.toFixed(0)}: room to plan for, not a wall`);
  assert.ok(engine.s < 8, 'a few seconds, not a minute');
  const coast = stopping({ buggyBrakes: false }, {}, 60);
  assert.ok(coast.m > engine.m * 4, 'and letting it roll takes the length of the valley floor');
  assert.equal(braked.cracks + engine.cracks + coast.cracks, 0, 'none of which is rough on the eggs: only hitting something is');
});

test('roll it and everyone is thrown clear; a rider can heave it upright, and a wreck nobody rights rights itself', () => {
  const g = trail();
  const d = P(g, 1), mate = P(g, 2), helper = P(g, 3), ranger = P(g, 4), bug = g.buggy, s = bug.s;
  ranger.team = TEAM.RANGER;
  drive(g, d);
  assert.ok(Vehicles.mount(g, mate, bug, 1));
  step(g, 0.3);
  const stake = g.crate.count;
  capsize(g);
  step(g, 0.3);
  assert.ok(s.up < 0, 'wheels in the air');
  assert.ok(bug.flags & Vehicles.VF.OVERTURNED);
  assert.deepEqual(events(g, 'overturn').map((e) => e.by), [d.id], 'everybody is told who was driving');
  assert.deepEqual(bug.seats, [0, 0, 0, 0]);
  assert.ok(d.dazed > 0.5 && mate.dazed > 0.5 && !d.mount && !mate.mount, 'both riders are thrown out and see stars');
  const spill = events(g, 'spill')[0];
  assert.ok(spill.n >= 1 && spill.by === d.id, 'and eggs go over the side');
  assert.equal(g.crate.count, stake - spill.n);
  checkEggs(g);
  step(g, 3);
  // nobody can get in, but anyone in the posse can put a shoulder to it
  place(g, ranger, s.p[0] + 2.2, s.p[2] + 1.5);
  place(g, helper, s.p[0] - 2.2, s.p[2] + 1.5);
  step(g, 0.2);
  assert.equal(ranger.prompt, null, 'a Lone Ranger keeps its hands off the buggy');
  assert.equal(helper.prompt[0], 'flip');
  input(helper, { b: BTN.INTERACT });
  step(g, 1.5);
  assert.equal(events(g, 'flipped').length, 0, 'it is heavy: a short shove does nothing');
  assert.ok(until(g, () => events(g, 'flipped').length > 0, 2));
  input(helper, {});
  step(g, 1);
  assert.ok(s.up > 0.95 && !(bug.flags & Vehicles.VF.OVERTURNED), 'back on its wheels');
  assert.ok(Vehicles.mount(g, helper, bug, 0));
  input(helper, { mz: 1 }); step(g, 2);
  assert.ok(s.speed > 5 && s.up > 0.95, 'and fit to drive');
  checkEggs(g);
  // left alone, a wreck is righted in time: an abandoned buggy can never end a session
  const lone = trail();
  capsize(lone);
  const t0 = lone.time;
  assert.ok(until(lone, () => events(lone, 'flipped').length > 0, 20));
  assert.ok(lone.time - t0 > 12 && lone.time - t0 < 16, `after ${(lone.time - t0).toFixed(0)} s`);
});

test('drive it into the lake and it is winched out, riders and all, at the price of an egg', () => {
  const g = trail();
  const d = P(g, 1), mate = P(g, 2), bug = g.buggy, w = g.world;
  const slip = slipway(g);
  Vehicles.parkBuggy(g, slip.x, slip.z, slip.yaw);
  drive(g, d);
  assert.ok(Vehicles.mount(g, mate, bug, 1));
  const stake = g.crate.count;
  input(d, { mz: 1 });
  assert.ok(until(g, () => w.waterDepthAt(bug.s.p[0], bug.s.p[2]) > 1.3, 12), 'in it goes');
  assert.equal(events(g, 'rescued').length, 0, 'a splash is not a drowning: there are a few seconds to back out');
  assert.ok(until(g, () => events(g, 'rescued').length > 0, 8));
  const s = bug.s, ev = events(g, 'rescued')[0];
  assert.ok(Math.hypot(ev.x - s.p[0], ev.z - s.p[2]) < 1.5);
  assert.equal(w.waterDepthAt(s.p[0], s.p[2]), 0, 'set down on dry ground');
  assert.ok(s.up > 0.95);
  for (const p of [d, mate]) {
    assert.equal(p.mount, null);
    assert.ok(Math.hypot(p.body.x - s.p[0], p.body.z - s.p[2]) < 5, 'whoever went in with it comes out with it');
    assert.equal(w.waterDepthAt(p.body.x, p.body.z), 0);
  }
  assert.ok(events(g, 'crateHit').some((e) => e.cause === CAUSE.CRASH && e.n === 1 && e.by === d.id), 'being fished out costs one crack, and the driver wears it');
  assert.equal(g.crate.count, stake, 'cracked, not lost');
  checkEggs(g);
});

test('a moving buggy is no friend to an egg on the ground, or to anyone standing in the road', () => {
  const g = trail();
  const d = P(g, 1), walker = P(g, 3), s = drive(g, d), yaw = buggyYaw(s);
  const ahead = (m, side = 0) => [s.p[0] + Math.sin(yaw) * m + Math.cos(yaw) * side, s.p[2] + Math.cos(yaw) * m - Math.sin(yaw) * side];
  const egg = Eggs.crateEggs(g)[0];
  const [ex, ez] = ahead(18);
  Eggs.setState(g, egg, EGG.LOOSE, { x: ex, y: g.world.heightAt(ex, ez) + Eggs.EGG_R, z: ez, rest: true });
  const [wx, wz] = ahead(40, 0.3);
  place(g, walker, wx, wz);
  for (const o of [P(g, 2), P(g, 4), P(g, 5)]) place(g, o, s.p[0] - 20, s.p[2] + 12);
  input(d, { mz: 1 });
  assert.ok(until(g, () => egg.state === EGG.SMASHED, 6), 'run over');
  const smash = events(g, 'eggSmash')[0];
  assert.deepEqual([smash.cause, smash.by], [CAUSE.STOMP, d.id]);
  assert.ok(until(g, () => walker.dazed > 0, 6), 'at speed, a rider in the road is knocked flat');
  assert.ok(s.speed > 7);
  const side = Math.abs((walker.body.x - s.p[0]) * Math.cos(yaw) - (walker.body.z - s.p[2]) * Math.sin(yaw));
  assert.ok(side > 0.5 || far([walker.body.x, 0, walker.body.z], s.p) > 1.2, 'and shoved aside, not driven through');
  assert.equal(walker.team, TEAM.POSSE);
  checkEggs(g);
  // at a crawl it only nudges
  const slow = trail();
  const d2 = P(slow, 1), w2 = P(slow, 3), s2 = drive(slow, d2), y2 = buggyYaw(s2);
  place(slow, w2, s2.p[0] + Math.sin(y2) * 5 + Math.cos(y2) * 0.3, s2.p[2] + Math.cos(y2) * 5 - Math.sin(y2) * 0.3);
  const from = [w2.body.x, 0, w2.body.z];
  input(d2, { mz: 1 }); step(slow, 0.7); input(d2, {});
  assert.ok(s2.speed < 7 && s2.speed > 1.5);
  step(slow, 1.5);
  assert.equal(w2.dazed, 0);
  assert.ok(far([w2.body.x, 0, w2.body.z], from) > 0.3, 'pushed out of the way');
});

// --- horses ------------------------------------------------------------------------
test('a horse walks, trots and gallops where it is pointed, and carries a rider but never an egg', () => {
  const g = trail();
  const p = P(g, 3), h = g.horses[0], s = h.s;
  assert.equal(g.horses.length, 4, 'a string of four at the town rail');
  place(g, p, s.p[0] + 1.6, s.p[2]);
  step(g, 0.2);
  assert.deepEqual([p.prompt[0], p.prompt[1]], ['mount', h.id]);
  input(p, { b: BTN.INTERACT }); step(g, 0.4); input(p, {}); step(g, 0.1);
  assert.deepEqual(p.mount, { kind: MOUNT.HORSE, id: h.id, seat: 0 });
  assert.ok(p.body.y > s.p[1] + 1, 'up in the saddle');
  const speeds = {};
  for (const [gait, b] of [['walk', BTN.SNEAK], ['trot', 0], ['gallop', BTN.SPRINT]]) { input(p, { mx: 1, b }); step(g, 4); speeds[gait] = s.speed; }
  assert.deepEqual(Object.values(speeds).map((v) => +v.toFixed(1)), [HORSE.WALK, HORSE.TROT, HORSE.GALLOP]);
  assert.ok(speeds.gallop > 12 && speeds.gallop < BUGGY.TOP_SPEED, 'a gallop keeps pace with the buggy; it does not leave it behind');
  assert.ok(Math.abs(Math.sin(s.yaw) - 1) < 0.05, 'heading where the rider pointed');
  // it turns in a circle, not on the spot, at a gallop
  input(p, { mx: -1, b: BTN.SPRINT }); step(g, 0.5);
  assert.ok(Math.abs(Math.sin(s.yaw) - 1) < 0.9 && s.speed > 3, 'half a second is not enough to come about');
  input(p, {}); step(g, 2);
  assert.equal(s.speed, 0, 'and it stands when the reins go slack');
  input(p, { b: BTN.INTERACT }); step(g, 0.4); input(p, {}); step(g, 0.1);
  assert.equal(p.mount, null);
  assert.equal(h.seats[0], 0);
  // no eggs in the saddle
  const egg = Eggs.crateEggs(g)[0];
  Eggs.setState(g, egg, EGG.LOOSE, { x: p.body.x, y: p.body.y + 1, z: p.body.z, rest: true });
  assert.ok(Eggs.pickUp(g, p, egg));
  step(g, 0.2);
  assert.notEqual(p.prompt && p.prompt[0], 'mount', 'hands full: the horse is not on offer');
  assert.equal(Vehicles.mount(g, p, h, 0), false);
});

test('hooves and eggs do not mix; a horse pulled up short by a wall throws its rider', () => {
  const g = trail();
  const p = P(g, 3), h = g.horses[0], s = h.s;
  assert.ok(Vehicles.mount(g, p, h, 0));
  const egg = Eggs.crateEggs(g)[0], safe = Eggs.crateEggs(g)[1];
  input(p, { mx: 1, b: BTN.SPRINT }); step(g, 3);
  const ex = s.p[0] + 14, ez = s.p[2];
  Eggs.setState(g, egg, EGG.LOOSE, { x: ex, y: g.world.heightAt(ex, ez) + Eggs.EGG_R, z: ez, rest: true });
  Eggs.setState(g, safe, EGG.LOOSE, { x: ex, y: g.world.heightAt(ex, ez + 3) + Eggs.EGG_R, z: ez + 3, rest: true });
  step(g, 2);
  assert.equal(egg.state, EGG.SMASHED);
  assert.deepEqual([events(g, 'eggSmash')[0].cause, events(g, 'eggSmash')[0].by], [CAUSE.STOMP, p.id], 'trampled, and the rider\'s name is on it');
  assert.equal(safe.hp, 2, 'three metres off the line is safe');
  checkEggs(g);
  // a wall at a gallop
  const w = g.world;
  let run = null;
  for (let x = -200; x < 100 && !run; x += 4) for (let z = 330; z < 470 && !run; z += 4) for (let a = 0; a < 6.28 && !run; a += 0.5) {
    if (!openSpot(g, x, z, 0.9) || w.sightBlocked(x, z, x + Math.sin(a) * 16, z + Math.cos(a) * 16)) continue;
    if (!w.sightBlocked(x + Math.sin(a) * 16, z + Math.cos(a) * 16, x + Math.sin(a) * 21, z + Math.cos(a) * 21)) continue;
    let open = true;
    for (let k = 1; k <= 8 && open; k++) open = openSpot(g, x + Math.sin(a) * k * 2, z + Math.cos(a) * k * 2, 0.9);
    if (open) run = { x, z, a };
  }
  assert.ok(run, 'a wall with a clear run-up somewhere in town');
  Vehicles.dismount(g, p, true);
  h.s = makeHorse(run.x, run.z, run.a, w);
  assert.ok(Vehicles.mount(g, p, h, 0));
  g.flush();
  input(p, { mx: Math.sin(run.a), mz: Math.cos(run.a), b: BTN.SPRINT });
  assert.ok(until(g, () => events(g, 'thrown').length > 0, 6));
  assert.deepEqual(events(g, 'thrown').map((e) => e.id), [p.id]);
  assert.equal(p.mount, null);
  assert.ok(p.dazed > 1, 'over its head and into the dirt');
  assert.equal(h.seats[0], 0);
});

test('a Lone Ranger keeps a horse and loses the buggy; a turncoat may borrow a horse and nothing else', () => {
  const g = trail(6);
  const ranger = P(g, 5), turncoat = P(g, 6), loyal = P(g, 1);
  ranger.team = TEAM.RANGER; turncoat.team = TEAM.BIRD;
  const s = g.buggy.s, yaw = buggyYaw(s), door = [s.p[0] + Math.cos(yaw) * 2, s.p[2] - Math.sin(yaw) * 2];
  const pl = g.plane.s;
  const prompts = (p) => {
    const out = {};
    place(g, p, door[0], door[1]); step(g, 0.2); out.buggy = p.prompt && p.prompt[0];
    place(g, p, g.horses[1].s.p[0] + 1.6, g.horses[1].s.p[2]); step(g, 0.2); out.horse = p.prompt && p.prompt[0];
    place(g, p, pl.p[0] + 2.4, pl.p[2] + 1); step(g, 0.2); out.plane = p.prompt && p.prompt[0];
    return out;
  };
  assert.deepEqual(prompts(loyal), { buggy: 'mount', horse: 'mount', plane: 'mount' });
  assert.deepEqual(prompts(ranger), { buggy: null, horse: 'mount', plane: 'mount' }, 'the crate rides on the buggy, so the Ranger does not');
  assert.deepEqual(prompts(turncoat), { buggy: null, horse: 'mount', plane: null });
  // and each can actually ride
  for (const p of [ranger, turncoat]) {
    const h = g.horses[p === ranger ? 1 : 2];
    place(g, p, h.s.p[0] + 1.6, h.s.p[2]); step(g, 0.2);
    input(p, { b: BTN.INTERACT }); step(g, 0.4); input(p, { mx: 1 }); step(g, 2);
    assert.ok(p.mount && h.s.speed > 5);
  }
});

// --- the plane ---------------------------------------------------------------------
test('the plane needs speed to fly: a short run, a pull on the stick, and a gentle touchdown costs nothing', () => {
  const g = trail();
  const pilot = P(g, 1), pl = g.plane, s = pl.s;
  place(g, pilot, s.p[0] + 2.4, s.p[2] + 1); step(g, 0.2);
  assert.deepEqual([pilot.prompt[0], pilot.prompt[3]], ['mount', 'drive']);
  input(pilot, { b: BTN.INTERACT }); step(g, 0.4); input(pilot, {}); step(g, 0.1);
  assert.deepEqual(pilot.mount, { kind: MOUNT.PLANE, id: pl.id, seat: 0 });
  const start = [...s.p];
  input(pilot, { mz: -1 }); step(g, 1.5);
  assert.ok(!s.air && s.speed === 0, 'hauling on the stick with the engine idling does nothing');
  input(pilot, { b: BTN.SPRINT, mz: -1 });
  step(g, 1);
  assert.ok(!s.air && s.speed > 1.5 && s.speed < PLANE.V_ROTATE, 'nor does it leap off the ground the moment the throttle opens');
  assert.ok(until(g, () => s.air, 8));
  assert.ok(s.speed >= PLANE.V_ROTATE);
  assert.ok(far(s.p, start) < 60, `airborne in ${far(s.p, start).toFixed(0)} m: a third of the town strip`);
  assert.deepEqual(events(g, 'takeoff').map((e) => e.by), [pilot.id]);
  step(g, 0.3);
  assert.equal(pilot.prompt, null, 'nobody steps out of a flying plane by accident');
  assert.ok(pl.flags & Vehicles.VF.AIRBORNE);
  fly(g, pilot, { pitch: 0.3, thr: 1, secs: 6 });
  assert.ok(height(g) > 40, `six seconds of climb: ${height(g).toFixed(0)} m up, high enough to read the valley`);
  assert.ok(Math.abs(pilot.body.y - s.p[1]) < 1.5, 'the pilot goes up with it');
  // a turn: bank left and the heading swings left
  const yaw0 = s.yaw;
  for (let i = 0; i < 120; i++) { input(pilot, { mx: -1, b: BTN.SPRINT }); g.step(); }
  assert.ok(s.bank > 0.5 && s.yaw - yaw0 > 0.4, 'it banks and comes round');

  // the hop: up, and down again on the strip at a few degrees of nose
  const h = hop(-0.14);
  assert.ok(h.top > 2 && h.top < 12);
  const td = events(h.g, 'touchdown')[0];
  assert.ok(td && td.hard === 0 && td.sink > 1 && td.sink < PLANE.SINK_HARD, `a firm, fair landing (${td.sink} m/s)`);
  assert.equal(h.pl.wrecked, false);
  assert.equal(h.egg.hp, 2, 'the egg in the passenger\'s lap never knew');
  assert.equal(events(h.g, 'eggCrack').length, 0);
  input(h.pilot, { b: BTN.JUMP | BTN.SNEAK });
  assert.ok(until(h.g, () => h.s.speed < 0.2, 10));
  const strip = h.g.world.airstrips.find((a) => a.id === 'town');
  assert.ok(h.s.p[0] > strip.ax && h.s.p[0] < strip.bx && Math.abs(h.s.p[2] - strip.az) < strip.width / 2, 'stopped on the strip it left from');
  step(h.g, 0.2);
  assert.equal(h.pilot.prompt[0], 'dismount');
  checkEggs(h.g);
});

test('put it down hard and everything aboard feels it; fly it into the ground and nothing fragile survives', () => {
  const hard = hop(-0.2);
  const td = events(hard.g, 'touchdown')[0];
  assert.ok(td.hard === 1 && td.sink > PLANE.SINK_HARD && td.sink < PLANE.SINK_CRASH, `a ${td.sink} m/s arrival`);
  assert.equal(hard.pl.wrecked, false, 'the plane takes it');
  assert.equal(hard.egg.hp, 1, 'the egg does not');
  assert.deepEqual(events(hard.g, 'eggCrack').map((e) => [e.id, e.cause, e.by]), [[hard.egg.id, CAUSE.LANDING, hard.pilot.id]], 'and the pilot\'s name goes on the crack');
  assert.ok(hard.g.log.some((l) => /P1 put the plane down hard/.test(l.text)));
  assert.ok(hard.rider.mount, 'nobody is thrown out');
  checkEggs(hard.g);

  const crash = hop(-0.38);
  const { g, pl, s, pilot, rider, egg } = crash;
  assert.equal(events(g, 'touchdown').length, 0);
  assert.deepEqual(events(g, 'planeCrash').map((e) => e.by), [pilot.id]);
  assert.ok(pl.wrecked && (pl.flags & Vehicles.VF.WRECKED));
  assert.equal(egg.state, EGG.SMASHED);
  assert.deepEqual([events(g, 'eggSmash')[0].cause, events(g, 'eggSmash')[0].by], [CAUSE.PLANE_CRASH, pilot.id]);
  for (const p of [pilot, rider]) { assert.equal(p.mount, null); assert.ok(p.dazed > 2, 'everyone aboard crawls out seeing stars'); assert.equal(p.team, TEAM.POSSE); }
  checkEggs(g);
  // a wreck is not a seat
  step(g, 4);
  place(g, pilot, s.p[0] + 2.4, s.p[2] + 1); step(g, 0.2);
  assert.equal(pilot.prompt, null);
  // but it is not the end of the plane either
  assert.ok(until(g, () => events(g, 'planeFixed').length > 0, 20));
  assert.ok(!pl.wrecked && !s.air && s.crash === 0);
  step(g, 0.2);
  assert.equal(pilot.prompt[0], 'mount', 'hauled back onto its wheels: nobody is ever stranded for good');
  assert.ok(Vehicles.mount(g, pilot, pl, 0));
  input(pilot, { b: BTN.SPRINT }); step(g, 2);
  assert.ok(s.speed > 5, 'and it runs');
});

test('the valley rim turns a plane back: there is no flying out until the day the Golden Egg is aboard', () => {
  const g = trail();
  const pilot = P(g, 1), pl = g.plane, s = pl.s;
  assert.ok(Vehicles.mount(g, pilot, pl, 0));
  // high over the western pass, heading out
  s.air = true; s.p[0] = -560; s.p[2] = -10; s.p[1] = 170; s.yaw = -Math.PI / 2; s.speed = 30; s.thr = 1; s.pitch = 0;
  const lim = WORLD_HALF - 14;
  let outside = 0;
  for (let i = 0; i < 600; i++) { input(pilot, { b: BTN.SPRINT }); g.step(); if (Math.abs(s.p[0]) > lim + 0.01) outside++; }
  assert.equal(outside, 0, 'it never gets past the rim');
  assert.ok(!g.onPlaneOut, 'nothing is waiting for it out there today');
  assert.ok(s.p[0] > -lim + 60, `the wind over the pass turned it round (x = ${s.p[0].toFixed(0)})`);
  assert.ok(Math.sin(s.yaw) > 0.9, 'and it is flying back up the valley');
  assert.ok(s.air && !pl.wrecked);
  assert.equal(g.phase, PHASE.TRAIL);
});

// --- people and their vehicles -----------------------------------------------------
test('a driver nobody trusts can be hauled out of a stopped buggy - not a moving one, and not twice running', () => {
  const g = trail();
  const d = P(g, 1), mate = P(g, 2), ranger = P(g, 4), bug = g.buggy, s = bug.s, yaw = buggyYaw(s);
  ranger.team = TEAM.RANGER;
  drive(g, d);
  const beside = (p, m = 2.6) => place(g, p, s.p[0] + Math.cos(yaw) * m, s.p[2] - Math.sin(yaw) * m);
  beside(ranger); step(g, 0.1);
  assert.equal(act(g, ranger.id, 'haul'), false, 'the Ranger has no say over the buggy');
  beside(mate, 9); step(g, 0.1);
  assert.equal(act(g, mate.id, 'haul'), false, 'out of reach');
  beside(mate); step(g, 0.1);
  assert.equal(act(g, d.id, 'haul'), false, 'nobody hauls themselves out');
  assert.equal(act(g, mate.id, 'haul'), true);
  assert.deepEqual(events(g, 'hauled').map((e) => [e.id, e.by, e.v]), [[d.id, mate.id, bug.id]], 'in front of everybody');
  assert.equal(d.mount, null);
  assert.equal(d.dazed, 0, 'undignified, not painful');
  assert.ok(g.log.some((l) => /P2 hauled P1 out of the buggy/.test(l.text)));
  step(g, 1);
  beside(d); step(g, 0.2);
  assert.notEqual(d.prompt && d.prompt[0], 'mount', 'kept off it altogether for a moment');
  step(g, 4);
  assert.deepEqual([d.prompt[0], d.prompt[3]], ['mount', 'ride'], 'then a seat in the back is all there is: the reins are somebody else\'s for now');
  assert.equal(Vehicles.mount(g, d, bug, 0), false, `the driving seat is shut to them for ${HAUL_LOCK} seconds`);
  // somebody else takes the reins - the one who did the hauling, if they like - and the hauler needs a rest too
  const third = P(g, 3);
  drive(g, third);
  assert.equal(act(g, mate.id, 'haul'), false, 'not twice running');
  step(g, HAUL_LOCK - 5.1);
  assert.equal(act(g, mate.id, 'haul'), true, `${HAUL_LOCK} seconds on, the same hands can haul again`);
  assert.equal(Vehicles.mount(g, mate, bug, 0), true, 'and on the buggy, whoever hauled may drive');
  assert.equal(Vehicles.dismount(g, mate, true), true);
  beside(d); step(g, 0.2);
  assert.deepEqual([d.prompt[0], d.prompt[3]], ['mount', 'drive'], 'the first driver\'s time is up too');
  // not at speed
  drive(g, d);
  upTo(g, d, 6);
  place(g, P(g, 5), s.p[0] + Math.cos(buggyYaw(s)) * 2.6, s.p[2] - Math.sin(buggyYaw(s)) * 2.6);
  assert.equal(act(g, P(g, 5).id, 'haul'), false, 'nobody grabs the reins of a moving buggy');
  assert.equal(d.mount.seat, 0);
  // a pilot on the ground can be hauled out; one in the air cannot
  const g2 = trail();
  const pilot = P(g2, 1), other = P(g2, 2), ps = g2.plane.s;
  assert.ok(Vehicles.mount(g2, pilot, g2.plane, 0));
  place(g2, other, ps.p[0] + 2.6, ps.p[2]);
  ps.air = true; ps.speed = 0;
  assert.equal(act(g2, other.id, 'haul'), false);
  ps.air = false;
  assert.equal(act(g2, other.id, 'haul'), true);
  // and hauling a pilot out does not make anybody the pilot: the stick goes to a third rider
  assert.equal(Vehicles.mount(g2, other, g2.plane, 0), false, 'not the one who hauled');
  assert.equal(Vehicles.mount(g2, pilot, g2.plane, 0), false, 'not the one who was hauled');
  assert.equal(Vehicles.mount(g2, P(g2, 3), g2.plane, 0), true);
});

test('the horn: a toot on the trail - and beside a nest, a blast that turns every head in earshot', () => {
  const g = trail();
  const d = P(g, 1), mate = P(g, 2);
  assert.equal(act(g, d.id, 'horn'), false, 'on the trail it is sounded from the driver\'s seat');
  drive(g, d);
  assert.ok(Vehicles.mount(g, mate, g.buggy, 1));
  assert.equal(act(g, mate.id, 'horn'), false, 'the passenger keeps their hands to themselves');
  assert.equal(act(g, d.id, 'horn'), true);
  assert.deepEqual(events(g, 'horn').map((e) => [e.id, e.nest, e._to]), [[d.id, 0, undefined]], 'heard by all, and no more than a noise out here');
  assert.equal(act(g, d.id, 'horn'), false, 'not a machine gun');
  step(g, 0.5);
  assert.equal(act(g, d.id, 'horn'), true);
  assert.equal(d.day.horns, 0);

  // beside a nest nobody is at the wheel, but anybody in the posse can lean in over the door
  const r = toRaid(puppetGame(5, { noCuckoo: true }));
  const p = P(r, 1), ranger = P(r, 4), s = r.buggy.s, yaw = buggyYaw(s);
  ranger.team = TEAM.RANGER;
  const door = (q, ahead = 0.6) => place(r, q, s.p[0] + Math.sin(yaw) * ahead + Math.cos(yaw) * 1.9, s.p[2] + Math.cos(yaw) * ahead - Math.sin(yaw) * 1.9);
  for (const o of r.list()) if (o !== p && o !== ranger) place(r, o, s.p[0] - Math.sin(yaw) * 14, s.p[2] - Math.cos(yaw) * 14);
  door(ranger); step(r, 0.2);
  assert.equal(ranger.prompt, null);
  place(r, ranger, s.p[0] - Math.sin(yaw) * 14, s.p[2] - Math.cos(yaw) * 14);
  door(p, -0.8); step(r, 0.2);
  assert.equal(p.prompt[0], 'inspect', 'back by the crate, E is still the lid');
  door(p); step(r, 0.2);
  assert.equal(p.prompt[0], 'horn');
  const inEarshot = r.birds.filter((b) => Math.hypot(b.x - s.p[0], b.z - s.p[2]) < 48);
  const outOfIt = r.birds.filter((b) => Math.hypot(b.x - s.p[0], b.z - s.p[2]) > 52);
  assert.ok(inEarshot.length >= 1 && outOfIt.length >= 1, 'some of the gang is in earshot of the buggy, and some is not');
  const before = new Map(r.birds.map((b) => [b.id, b.state]));
  input(p, { b: BTN.INTERACT }); step(r, 0.6);
  assert.equal(events(r, 'horn').length, 0, 'it takes a deliberate lean, not a brush of the hand');
  assert.ok(p.prompt[2] > 30, 'with the ring filling where everyone at the buggy can see the pose');
  step(r, 0.7); input(p, {});
  assert.deepEqual(events(r, 'horn').map((e) => [e.id, e.nest, e._to]), [[p.id, 1, undefined]], 'everybody is told who did it');
  for (const b of inEarshot) { assert.ok(b.boost > 5, 'every bird in earshot is wide awake'); assert.ok([BS.SUSPICIOUS, BS.INVESTIGATE].includes(b.state), 'and looking the buggy\'s way'); }
  for (const b of outOfIt) assert.equal(b.state, before.get(b.id), 'the far side of the nest heard nothing');
  assert.equal(r.sub, 'sneak', 'a noise is not an alarm');
  assert.equal(p.day.horns, 1);
  assert.ok(r.log.some((l) => /P1 sounded the horn at/.test(l.text)));
  step(r, 0.3);
  assert.notEqual(p.prompt && p.prompt[0], 'horn', 'once is plenty for a while');
  Birds.clear(r); // (they are on their way over, and would find the culprit standing by the door)
  step(r, Vehicles.HORN_REST);
  assert.equal(p.prompt[0], 'horn');
  // hands full: the door is no use, the crate is what an egg wants
  const egg = [...r.eggs.values()].find((e) => e.clutch && e.state === EGG.NEST);
  Eggs.setState(r, egg, EGG.LOOSE, { x: p.body.x, y: p.body.y + 1, z: p.body.z, rest: true });
  assert.ok(Eggs.pickUp(r, p, egg));
  step(r, 0.2);
  assert.notEqual(p.prompt && p.prompt[0], 'horn');
});

test('photograph a landmark for a handful of straw: once each, in frame, and never more than the crate can use', () => {
  const g = trail(6);
  const p = P(g, 1), mate = P(g, 2), turncoat = P(g, 6), w = g.world;
  turncoat.team = TEAM.BIRD;
  assert.ok(w.landmarks.length >= 6, 'a valley worth a roll of film');
  const lm = w.landmarks[0];
  const stand = (q, l, d) => { place(g, q, l.x + d, l.z); return Math.atan2(l.x - q.body.x, l.z - q.body.z); };
  let yaw = stand(p, lm, 120);
  assert.equal(act(g, p.id, 'photo', { id: lm.id, yaw }), false, 'too far to make anything out');
  yaw = stand(p, lm, 30);
  assert.equal(act(g, p.id, 'photo', { id: lm.id, yaw: yaw + 1.2 }), false, 'not in frame');
  assert.equal(act(g, p.id, 'photo', { id: 'nessie', yaw }), false);
  assert.equal(act(g, turncoat.id, 'photo', { id: lm.id, yaw: stand(turncoat, lm, 30) }), false);
  assert.equal(g.crate.straw, 0);
  assert.notEqual(act(g, p.id, 'photo', { id: lm.id, yaw }), false);
  const ev = events(g, 'photo')[0];
  assert.deepEqual([ev.id, ev.lm, ev.name, ev.straw, ev.gain], [p.id, lm.id, lm.name, 1, 1]);
  assert.equal(p.day.photos, 1);
  assert.equal(act(g, mate.id, 'photo', { id: lm.id, yaw: stand(mate, lm, 30) }), false, 'one print per landmark for the whole posse');
  // straw is padding: the next knock takes it instead of an egg
  Eggs.crackInCrate(g, 1, CAUSE.JOLT, 3);
  assert.deepEqual([g.crate.straw, g.crate.cracksToday, Eggs.crateTally(g).cracked], [0, 0, 0]);
  assert.equal(events(g, 'strawSaved').length, 1);
  // four handfuls is all the crate holds
  for (const l of w.landmarks.slice(1, 6)) assert.notEqual(act(g, mate.id, 'photo', { id: l.id, yaw: stand(mate, l, 30) }), false);
  assert.equal(g.crate.straw, 4);
  assert.deepEqual(events(g, 'photo').slice(-2).map((e) => e.gain), [1, 0], 'the fifth is a souvenir');
  assert.equal(mate.day.photos, 5);
});
