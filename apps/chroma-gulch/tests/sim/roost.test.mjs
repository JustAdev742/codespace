// The last day: the Roost, Don Gallo, and the Golden Egg's flight out of the valley.
// Every blow, telegraph and landing below is the real simulation, driven by a puppet's inputs.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { puppetGame, toTrail, P, step, until, events, input, act, dbg, place, standAtCrate, checkEggs, PHASE, EGG, DT } from '../helpers.mjs';
import * as Eggs from '../../src/sim/eggs.js';
import * as Birds from '../../src/sim/birds.js';
import * as Vehicles from '../../src/sim/vehicles.js';
import { BOSS, findBoss } from '../../src/sim/boss.js';
import { AMBUSH_R } from '../../src/sim/phases/boss.js';
import { WHISTLE_FUSE } from '../../src/sim/phases/raid.js';
import { FLIGHT_PLAN } from '../../src/sim/bots.js';
import { BTN, TEAM, CAUSE } from '../../src/shared/constants.js';
import { BASE_RULES, CLEAN_BONUS } from '../../src/shared/rules.js';
import { ROLE_DEFS } from '../../src/shared/roles.js';
import { PLANE } from '../../src/shared/physics/plane.js';
import { CHAR } from '../../src/shared/physics/character.js';
import { WORLD_HALF } from '../../src/shared/world.js';
import { angleDiff } from '../../src/shared/math.js';
import { BS } from '../../src/shared/birds.js';

const clamp = (x, a, b) => Math.max(a, Math.min(b, x));
const golden = (g) => { for (const e of g.eggs.values()) if (e.kind === 1) return e; return null; };
const guards = (g) => g.birds.filter((b) => b.kind !== 'boss');
const strip = (g) => g.world.airstrips.find((a) => a.id === 'roost');
const dist = (p, x, z) => Math.hypot(p.body.x - x, p.body.z - z);
/** The point `d` metres from Don Gallo along bearing `a` (0 = +z), and `side` metres to the right of that line. */
const off = (boss, a, d, side = 0) => ({ x: boss.x + Math.sin(a) * d + Math.cos(a) * side, z: boss.z + Math.cos(a) * d - Math.sin(a) * side });
/** One press of a button, aimed along `yaw`: a tick down, a tick up. */
function press(g, p, b, yaw) { input(p, { b, yaw }); step(g); input(p, { yaw }); step(g); }
/** Hold E until whatever is on offer is done. */
function hold(g, p, secs) { input(p, { b: BTN.INTERACT }); step(g, secs); input(p, {}); step(g, 2 * DT); }

/** The top of the mesa on the last evening: the posse at the hitching post, Don Gallo asleep. */
function roost(n = 5, opts = {}) {
  const g = toTrail(puppetGame(n, { noCuckoo: true, ...opts }));
  dbg(g, 'day', { n: 3 });
  dbg(g, 'skip');
  assert.deepEqual([g.phase, g.sub], [PHASE.BOSS, 'sneak']);
  return g;
}
/** Seeing stars: out of the fight, so the old rooster has nobody to go after but whoever the test puts up. */
function bench(...ps) { for (const p of ps) { p.dazed = 999; input(p, {}); } }
/** On their feet, whole, and standing at this spot. */
function field(g, p, at, yaw) { p.dazed = 0; p.hp = p.maxHp; p.invuln = 0; p.shield = 0; input(p, {}); place(g, p, at.x, at.z, yaw); }
function dismiss(g) { for (let i = g.birds.length - 1; i >= 0; i--) if (g.birds[i].kind !== 'boss') g.birds.splice(i, 1); g.projectiles.length = 0; }
/** Stand him in the middle of his ring, at rest, with every move of his own on a long leash. */
function centre(g, boss) {
  for (const k in boss.boss.cds) boss.boss.cds[k] = 999;
  boss.x = g.nest.x; boss.z = g.nest.z; boss.boss.act = 'idle'; boss.boss.t = 0; boss.boss.dur = 0; boss.boss.cd = 999; boss.invuln = 0; boss.armor = BOSS.HIDE; boss.alt = 0;
}
/**
 * Don Gallo awake and alone in the middle of his ring: the guard dismissed, every rider benched,
 * and nothing in his head but what the test tells him (`tell`). `frac` puts him at that share of
 * his health first, roar and all, which is how he gets to his second and third phase.
 */
function duel(n = 5, opts = {}, frac = 1) {
  const g = roost(n, opts);
  dbg(g, 'skip'); // the alarm
  const boss = findBoss(g);
  bench(...g.list());
  assert.ok(until(g, () => boss.boss.act === 'idle', 4), 'the roar ends');
  if (frac < 1) {
    dbg(g, 'bosshp', { f: frac });
    step(g);
    assert.ok(until(g, () => boss.boss.act === 'idle', 4));
  }
  dismiss(g);
  centre(g, boss);
  step(g);
  g.flush();
  return { g, boss };
}
/** His next move, his choice of victim permitting. */
function tell(g, boss, move) { assert.equal(dbg(g, 'act', { n: move }), true); }
/** Step until he starts `move`; returns the bossAct event that announced it. */
function begins(g, boss, move, secs = 1) {
  assert.ok(until(g, () => boss.boss.act === move, secs), `he starts his ${move} (he is in "${boss.boss.act}")`);
  return events(g, 'bossAct').filter((e) => e.k === move).pop();
}
const hurts = (g, p) => events(g, 'hurt').filter((e) => e.id === p.id);

/** The old rooster is down and the mesa is the posse's to cross: the getaway, a tick in. */
function getaway(n = 5, opts = {}) {
  const g = roost(n, opts);
  dbg(g, 'skip'); // woken
  dbg(g, 'skip'); // floored
  assert.equal(g.sub, 'down');
  assert.ok(until(g, () => g.phase === PHASE.GETAWAY, 7));
  return g;
}
/** Walk up to the Golden Egg where it lies and lift it. */
function lift(g, p) {
  const e = golden(g);
  field(g, p, { x: e.x + 1, z: e.z });
  step(g, 0.1);
  assert.equal(p.prompt && p.prompt[0], 'golden');
  hold(g, p, 0.4);
  assert.deepEqual(p.carry, [e.id]);
  return e;
}
/** ...carry it to the plane and strap it in. */
function load(g, p) {
  const s = g.plane.s;
  place(g, p, s.p[0] + 2.5, s.p[2] + 2.5);
  step(g, 0.1);
  assert.equal(p.prompt && p.prompt[0], 'load');
  hold(g, p, 0.9);
  assert.equal(golden(g).state, EGG.CARGO);
}
/** A steady pair of hands on the stick: down the strip, up, and out through Sundown Pass. Returns seconds flown. */
function flyOut(g, pilot, { maxSecs = 150, until: stop = () => g.phase !== PHASE.GETAWAY } = {}) {
  const s = g.plane.s, w = g.world, st = strip(g);
  let leg = 0;
  const n = Math.round(maxSecs / DT);
  for (let i = 0; i < n; i++) {
    if (stop()) return i * DT;
    let mx = 0, mz = 0;
    if (!s.air) {
      mx = -clamp(angleDiff(s.yaw, st.heading) * 2, -1, 1);
      if (s.speed > PLANE.V_ROTATE + 2) mz = -1;
    } else {
      let t = FLIGHT_PLAN[leg];
      if (Math.hypot(s.p[0] - t[0], s.p[2] - t[1]) < 70 && leg < FLIGHT_PLAN.length - 1) t = FLIGHT_PLAN[++leg];
      mx = -clamp(angleDiff(s.yaw, Math.atan2(t[0] - s.p[0], t[1] - s.p[2])) * 1.4, -1, 1);
      const sx = Math.sin(s.yaw), sz = Math.cos(s.yaw);
      const ahead = Math.max(w.heightAt(s.p[0], s.p[2]), w.heightAt(s.p[0] + sx * 80, s.p[2] + sz * 80), w.heightAt(s.p[0] + sx * 160, s.p[2] + sz * 160));
      const wantPitch = clamp((Math.max(115, ahead + 55) - s.p[1]) * 0.012, -0.2, 0.32);
      mz = -clamp((wantPitch - s.pitch) * 4, -1, 1);
    }
    input(pilot, { b: BTN.SPRINT, mx, mz });
    g.step();
  }
  return maxSecs;
}

// --- up the mesa ---------------------------------------------------------------------
test('the last morning has one road, and at the end of it Don Gallo is asleep beside the Golden Egg', () => {
  const g = toTrail(puppetGame(5, { noCuckoo: true }));
  dbg(g, 'day', { n: 3 });
  assert.deepEqual([g.day, g.phase, g.sub], [3, PHASE.TRAIL, 'plan']);
  assert.deepEqual([g.state.options, g.state.final], [['roost'], 1]);
  assert.equal(act(g, 'p1', 'dest', { nest: 'heron' }), false, 'the other gangs have had their day');
  assert.ok(until(g, () => g.sub === 'travel', 7.5), 'with nothing to decide, the morning does not hang about');
  assert.equal(g.nest.id, 'roost');
  const stake = g.crate.count;
  dbg(g, 'skip');
  assert.deepEqual([g.phase, g.sub], [PHASE.BOSS, 'sneak']);
  const boss = findBoss(g), gold = golden(g), nest = g.nest, w = g.world;
  assert.deepEqual([boss.boss.act, boss.state, boss.boss.phase], ['sleep', BS.SLEEP, 1]);
  assert.deepEqual([gold.state, gold.hp, gold.locked], [EGG.NEST, 3, true], 'whole, on its perch, and not for lifting');
  assert.ok(Math.hypot(gold.x - nest.hoard.x, gold.z - nest.hoard.z) < 0.1);
  assert.equal(Eggs.eggList(g, EGG.NEST).length, 1, 'there is one egg in this nest');
  assert.ok(Math.hypot(boss.x - gold.x, boss.z - gold.z) < AMBUSH_R, 'and he sleeps within a wing\'s reach of it');
  assert.deepEqual([g.state.boss, g.state.limit, g.state.how], [null, 100, ''], 'nothing to telegraph while he sleeps');
  assert.equal(guards(g).length, 8, 'six sentries and two on patrol');
  assert.ok(guards(g).every((b) => b.mode !== 'fight'));
  assert.equal(g.buggyLocked, true);
  assert.equal(g.crate.count, stake, 'the crate came up the mesa with them');
  // the plane waits at the top of Skyhook Strip, pointing down it
  const st = strip(g), s = g.plane.s;
  assert.ok(Math.hypot(s.p[0] - (st.ax + (st.bx - st.ax) * 0.07), s.p[2] - st.az) < 1);
  assert.ok(Math.abs(s.p[1] - PLANE.GEAR - w.mesa.top) < 0.5 && Math.abs(angleDiff(s.yaw, st.heading)) < 0.01);
  assert.ok(!g.plane.wrecked && !s.air);
  for (const h of g.horses) assert.ok(Math.hypot(h.s.p[0] - nest.staging.x, h.s.p[2] - nest.staging.z) < 25, 'the horses are at the hitching post');
  for (const p of g.posse()) assert.ok(dist(p, nest.staging.x, nest.staging.z) < 12);
  checkEggs(g);
});

test('creep to within nine metres of him unseen and the fight opens with him on the floor', () => {
  const g = roost(5);
  const p = P(g, 1), boss = findBoss(g), gold = golden(g);
  // the open side of him, away from the dais
  const a = Math.atan2(boss.x - gold.x, boss.z - gold.z);
  place(g, p, boss.x + Math.sin(a) * (AMBUSH_R + 0.6), boss.z + Math.cos(a) * (AMBUSH_R + 0.6));
  step(g);
  assert.equal(g.sub, 'sneak', 'a step too far off, and he sleeps on');
  place(g, p, boss.x + Math.sin(a) * (AMBUSH_R - 0.6), boss.z + Math.cos(a) * (AMBUSH_R - 0.6));
  step(g);
  assert.deepEqual([g.sub, g.state.how, g.state.by], ['fight', 'ambush', p.id]);
  assert.deepEqual(events(g, 'bossWake').map((e) => [e.ambush, e.by, e._to]), [[1, p.id, undefined]]);
  assert.ok(Math.abs(boss.hp / boss.maxHp - 0.9) < 1e-9, 'the first blow is free: a tenth of him');
  assert.deepEqual([boss.boss.act, boss.armor, boss.state], ['stagger', 2, BS.STUNNED]);
  assert.ok(Math.abs(boss.boss.dur - (BOSS.STAGGER + 1.5)) < 1e-9);
  assert.equal(guards(g).length, 1, 'most of his watch never gets there');
  assert.ok(guards(g).every((b) => b.mode === 'fight'));
  assert.equal(g.list().reduce((n, q) => n + q.day.spotted, 0), 0, 'and nobody is down as having given the game away');
  assert.ok(g.log.some((l) => /ambushed Don Gallo/.test(l.text)));
  assert.equal(g.state.boss[0], 'stagger', 'the telegraph is on the wire from the first tick');
  // on the floor he is wide open; on his feet his plumage turns most of a blow
  const lash = ROLE_DEFS.tongue.attack.dmg;
  dismiss(g);
  place(g, p, boss.x + Math.sin(a) * 5, boss.z + Math.cos(a) * 5);
  let hp = boss.hp;
  press(g, p, BTN.ATTACK, a + Math.PI);
  assert.ok(Math.abs(hp - boss.hp - lash * 2) < 1e-6, `a lash on a staggered rooster does double (${hp - boss.hp})`);
  assert.ok(p.superCharge > 0, 'and hitting him charges a super like hitting anything else');
  assert.ok(until(g, () => boss.boss.act !== 'stagger', 7));
  assert.ok(Math.abs(g.subT - (BOSS.STAGGER + 1.5)) < 0.1, `he is down ${BOSS.STAGGER + 1.5} s (${g.subT.toFixed(2)})`);
  assert.equal(boss.armor, BOSS.HIDE);
  p.cd.attack = 0; p.invuln = 99;
  place(g, p, boss.x + Math.sin(a) * 5, boss.z + Math.cos(a) * 5);
  hp = boss.hp;
  press(g, p, BTN.ATTACK, a + Math.PI);
  assert.ok(Math.abs(hp - boss.hp - lash * BOSS.HIDE) < 1e-6, `the same lash through his plumage (${hp - boss.hp})`);
  // and the egg does not move while he stands
  place(g, p, gold.x + 1, gold.z);
  step(g, 0.2);
  assert.notEqual(p.prompt && p.prompt[0], 'golden', 'nobody lifts it from under him');
  assert.deepEqual([gold.state, gold.locked], [EGG.NEST, true]);
});

test('get seen and he wakes with a roar, untouchable, and his guard closes round him', () => {
  for (const [n, kept] of [[4, 2], [5, 3], [6, 4], [8, 4]]) {
    const g = roost(n);
    const p = P(g, 2), boss = findBoss(g);
    // walk up to a sentry in plain view
    const sentry = guards(g).filter((b) => b.kind === 'sentry').sort((x, y) => Math.hypot(y.x - boss.x, y.z - boss.z) - Math.hypot(x.x - boss.x, x.z - boss.z))[0];
    place(g, p, sentry.x + Math.sin(sentry.head) * 4, sentry.z + Math.cos(sentry.head) * 4);
    assert.ok(dist(p, boss.x, boss.z) > AMBUSH_R + 2);
    assert.ok(until(g, () => g.sub === 'fight', 8), 'a chameleon with no paint on, four metres from a sentry');
    assert.deepEqual([g.state.how, g.state.by, p.day.spotted], ['alarm', p.id, 1], 'and everybody is told who it was');
    assert.deepEqual(events(g, 'bossWake').map((e) => [e.ambush, e.by]), [[0, p.id]]);
    assert.deepEqual([boss.boss.act, boss.hp, boss.armor], ['roar', boss.maxHp, BOSS.HIDE]);
    assert.ok(boss.invuln > BOSS.ROAR - 0.1);
    assert.equal(Birds.damageBird(g, boss, 500, { by: p.id }), 0, 'nothing lands while he bellows');
    assert.equal(guards(g).length, kept, `a posse of ${n} faces ${kept} of his watch`);
    assert.ok(guards(g).every((b) => b.mode === 'fight' && (b.kind === 'pecker' || b.kind === 'spitter')), 'the sentries drop their posts and come as fighters');
    assert.ok(g.log.some((l) => /woke with his guard/.test(l.text)));
    step(g, 0.5);
    assert.deepEqual([g.state.boss[0], g.state.boss[8]], ['roar', BOSS.ROAR]);
    assert.ok(until(g, () => events(g, 'bossSummon').length > 0, 2));
    assert.ok(Math.abs(g.subT - BOSS.ROAR) < 0.05);
    assert.deepEqual(events(g, 'bossSummon').map((e) => e.n), [2], 'and the roar is answered');
    assert.equal(guards(g).length, kept + 2);
    assert.equal(boss.boss.act, 'idle');
    checkEggs(g);
  }
  // nobody moves at all: he does not sleep for ever
  const g = roost(5);
  assert.ok(until(g, () => g.sub === 'fight', 101));
  assert.ok(Math.abs(g.phaseT - 100) < 0.1, `he wakes by himself after a hundred seconds (${g.phaseT.toFixed(1)})`);
  assert.deepEqual([g.state.how, g.state.by], ['alarm', 0]);
  assert.equal(g.list().reduce((n, q) => n + q.day.spotted, 0), 0);
});

test('the Cuckoo can whistle him awake: once, on a fuse, and nobody is told who', () => {
  const g = roost(5, { noCuckoo: false, forceCuckoo: 'p1' });
  const ck = P(g, 1);
  assert.equal(act(g, 'p2', 'whistle'), false, 'an honest rider has no such whistle');
  assert.notEqual(act(g, ck.id, 'whistle'), false);
  assert.equal(act(g, ck.id, 'whistle'), false, 'one whistle a nest');
  const ev = events(g, 'whistle');
  assert.equal(ev.length, 1);
  assert.deepEqual([ev[0].t, ev[0]._to, ev[0].id], [WHISTLE_FUSE, undefined, undefined], 'everyone hears it; the packet does not say whose lips');
  assert.ok(Math.hypot(ev[0].x - ck.body.x, ev[0].z - ck.body.z) < 5 && ev[0].x % 6 === 0 && ev[0].z % 6 === 0, 'only roughly where from');
  assert.equal(g.sub, 'sneak');
  assert.ok(guards(g).some((b) => b.state !== BS.IDLE && b.state !== BS.PATROL), 'the watch pricks up at once');
  step(g, 1);
  assert.deepEqual([findBoss(g).state, findBoss(g).boss.act], [BS.SLEEP, 'sleep'], 'he sleeps on through the fuse: the racket is for the watch, and his waking is his own affair');
  assert.ok(until(g, () => g.sub === 'fight', WHISTLE_FUSE + 0.5));
  assert.ok(Math.abs(g.phaseT - WHISTLE_FUSE) < 0.1);
  assert.deepEqual([g.state.how, g.state.by], ['alarm', 0]);
  assert.equal(g.list().reduce((n, q) => n + q.day.spotted, 0), 0, 'nobody was seen: the tally sheet has no name to offer');
  assert.equal(g.priv.whistles, 1);
  assert.equal(findBoss(g).boss.act, 'roar');
});

test('he is as tough as the posse is big', () => {
  for (const n of [4, 5, 8]) {
    const g = roost(n);
    const boss = findBoss(g);
    assert.deepEqual([boss.maxHp, boss.hp], [BOSS.HP_PER_RIDER * n, BOSS.HP_PER_RIDER * n]);
  }
  // a Lone Ranger still fights him; a turncoat is on his side
  const g = toTrail(puppetGame(6, { noCuckoo: true }));
  P(g, 5).team = TEAM.RANGER; P(g, 6).team = TEAM.BIRD;
  dbg(g, 'day', { n: 3 }); dbg(g, 'skip');
  const boss = findBoss(g);
  assert.equal(boss.maxHp, BOSS.HP_PER_RIDER * 5);
  assert.ok(dist(P(g, 6), g.nest.hoard.x, g.nest.hoard.z) < 6, 'the turncoat starts the evening at the old rooster\'s side');
  // seen from the same four metres, a turncoat is no alarm at all
  const turncoat = P(g, 6), sentry = guards(g).find((b) => b.kind === 'sentry');
  place(g, turncoat, sentry.x + Math.sin(sentry.head) * 4, sentry.z + Math.cos(sentry.head) * 4);
  step(g, 6);
  assert.equal(g.sub, 'sneak');
});

// --- the fight -----------------------------------------------------------------------
test('three phases: at two thirds and at one third he shakes it off, bellows, and more of the gang answer', () => {
  const { g, boss } = duel(5);
  const p = P(g, 1);
  assert.deepEqual([boss.boss.phase, g.state.boss[5], g.state.boss[6]], [1, 1, 1]);
  // put him on the floor first: a new phase gets him straight back up
  field(g, p, off(boss, 0, 5));
  boss.hp = boss.maxHp * 0.66 + 30;
  boss.boss.act = 'stagger'; boss.boss.t = 0; boss.boss.dur = 30; boss.armor = 2;
  press(g, p, BTN.ATTACK, Math.PI); // 44 through an open guard: over the line
  assert.ok(boss.hp / boss.maxHp < 0.66);
  step(g);
  assert.deepEqual(events(g, 'bossPhase').map((e) => e.n), [2]);
  assert.deepEqual([boss.boss.act, boss.boss.phase, boss.armor], ['roar', 2, BOSS.HIDE], 'the stagger is over and his plumage is back');
  const hp = boss.hp;
  p.cd.attack = 0;
  press(g, p, BTN.ATTACK, Math.PI);
  assert.equal(boss.hp, hp, 'and for the length of the roar nothing touches him');
  bench(p);
  assert.ok(until(g, () => events(g, 'bossSummon').length > 0, 2.5));
  assert.deepEqual(events(g, 'bossSummon').map((e) => e.n), [3]);
  assert.deepEqual(guards(g).map((b) => b.kind).sort(), ['pecker', 'pecker', 'spitter'], 'the second wave brings a spitter');
  assert.equal(g.state.boss[5], 2);
  // the last third
  g.flush();
  dbg(g, 'bosshp', { f: 0.32 });
  step(g);
  assert.deepEqual(events(g, 'bossPhase').map((e) => e.n), [3]);
  assert.ok(until(g, () => events(g, 'bossSummon').length > 0, 2.5));
  assert.equal(guards(g).length, BOSS.MINION_CAP, 'the ring only holds so many: six of the gang at once');
  assert.deepEqual([boss.boss.phase, g.state.boss[5]], [3, 3]);
  assert.ok(Math.abs(g.state.boss[6] - 0.32) < 0.006);
  // each phase adds a move: none of these come out of a fresh rooster
  const fresh = duel(5);
  const q = P(fresh.g, 1);
  field(fresh.g, q, off(fresh.boss, 0.4, 14));
  for (const move of ['glare', 'storm', 'slam']) {
    tell(fresh.g, fresh.boss, move);
    step(fresh.g, 0.3);
    assert.notEqual(fresh.boss.boss.act, move, `no ${move} in the first phase`);
  }
});

test('the peck: a wedge in front of him, half a second of warning, and only those standing in it pay', () => {
  const { g, boss } = duel(6);
  const front = P(g, 1), wide = P(g, 3), behind = P(g, 4), edge = P(g, 5), heel = P(g, 6);
  field(g, front, off(boss, 0, 3.4));
  field(g, edge, off(boss, 0.5, 5.0)); // further off and to one side, but still inside the wedge
  field(g, wide, off(boss, 0.9, 4.4));
  field(g, behind, off(boss, Math.PI, 4.4));
  tell(g, boss, 'peck');
  const ev = begins(g, boss, 'peck');
  assert.equal(ev.d, BOSS.PECK.wind);
  assert.ok(Math.abs(angleDiff(ev.a, 0)) < 0.02, 'aimed at the nearest of them');
  assert.equal(events(g, 'hurt').length, 0, 'the wind-up is a warning, not a blow');
  step(g, BOSS.PECK.wind / 2);
  assert.deepEqual([g.state.boss[0], g.state.boss[8]], ['peck', BOSS.PECK.wind]);
  assert.ok(g.state.boss[1] > 0.3 && g.state.boss[1] < 0.8, `the wedge fills as it comes (${g.state.boss[1]})`);
  step(g, BOSS.PECK.wind / 2 + 0.05);
  assert.deepEqual(hurts(g, front).map((e) => e.d), [BOSS.PECK.dmg]);
  assert.deepEqual(hurts(g, edge).map((e) => e.d), [BOSS.PECK.dmg], 'one peck takes everyone in the wedge');
  assert.equal(hurts(g, wide).length + hurts(g, behind).length, 0, 'beside the wedge and behind him: untouched');
  assert.equal(front.hp, front.maxHp - BOSS.PECK.dmg);
  // right under his feet there is no safe side
  bench(edge, wide, behind);
  g.flush();
  field(g, front, off(boss, 0, 1.5));
  field(g, heel, off(boss, Math.PI, 1.7));
  boss.boss.cd = 0;
  begins(g, boss, 'peck', 2);
  step(g, BOSS.PECK.wind + 0.05);
  assert.deepEqual([hurts(g, front).length, hurts(g, heel).length], [1, 1], 'at his heels is as bad as at his beak');
  // seen coming, it can be walked out of
  bench(heel);
  g.flush();
  field(g, front, off(boss, 0, 3.4));
  boss.boss.cd = 0;
  begins(g, boss, 'peck', 2);
  input(front, { mz: 1, b: BTN.SPRINT });
  step(g, BOSS.PECK.wind + 0.1);
  assert.equal(hurts(g, front).length, 0, `out of reach before it lands (${dist(front, boss.x, boss.z).toFixed(1)} m)`);
});

test('the charge: he tracks, commits and runs - into whoever stands still, past whoever steps aside', () => {
  const C = BOSS.CHARGE;
  // down the lane he guards - between two pillars, the way the posse came in - at somebody who does not move
  {
    const { g, boss } = duel(5);
    const p = P(g, 2), lane = 3 * Math.PI / 8;
    field(g, p, off(boss, lane, 13));
    tell(g, boss, 'charge');
    const ev = begins(g, boss, 'charge');
    assert.ok(Math.abs(ev.d - (C.wind + C.len / C.speed)) < 0.01);
    assert.ok(Math.abs(angleDiff(ev.a, lane)) < 0.02);
    const set = [boss.x, boss.z];
    step(g, C.wind - 0.1);
    assert.deepEqual([boss.x, boss.z], set, 'he paws the ground for a full second before he moves');
    assert.equal(hurts(g, p).length, 0);
    assert.ok(until(g, () => hurts(g, p).length > 0, 1), 'then he arrives');
    assert.deepEqual(hurts(g, p).map((e) => e.d), [C.dmg]);
    assert.ok(Math.hypot(p.body.vx, p.body.vz) > 5, 'and whoever he hits goes flying');
    assert.ok(until(g, () => boss.boss.act === 'idle', 2));
    assert.equal(events(g, 'bossCrash').length, 0);
    const run = Math.hypot(boss.x - g.nest.x, boss.z - g.nest.z);
    assert.ok(run > 24 && run < C.len + 1, `a run of ${run.toFixed(1)} m, straight through the gap`);
    assert.equal(hurts(g, p).length, 1, 'one charge, one blow');
  }
  // the same charge, sidestepped after he has committed
  {
    const { g, boss } = duel(5);
    const p = P(g, 1), lane = 3 * Math.PI / 8;
    field(g, p, off(boss, lane, 13));
    tell(g, boss, 'charge');
    begins(g, boss, 'charge');
    step(g, C.wind * 0.62); // he has stopped tracking
    const side = lane + Math.PI / 2;
    input(p, { mx: Math.sin(side), mz: Math.cos(side), b: BTN.SPRINT });
    assert.ok(until(g, () => boss.boss.act === 'idle', 3));
    assert.equal(hurts(g, p).length, 0, 'three paces to the side and he thunders past');
    assert.ok(Math.abs(angleDiff(Math.atan2(boss.x - g.nest.x, boss.z - g.nest.z), lane)) < 0.05, 'on the line he chose');
  }
  // step aside too early and he simply turns with you
  {
    const { g, boss } = duel(5);
    const p = P(g, 1), lane = 3 * Math.PI / 8;
    field(g, p, off(boss, lane, 13));
    tell(g, boss, 'charge');
    begins(g, boss, 'charge');
    const side = lane - Math.PI / 2;
    input(p, { mx: Math.sin(side), mz: Math.cos(side) });
    step(g, C.wind * 0.5);
    input(p, {});
    assert.ok(until(g, () => boss.boss.act === 'idle', 3));
    assert.equal(hurts(g, p).length, 1, 'the first half of the wind-up is him taking aim');
    assert.equal(events(g, 'bossCrash').length, 0);
  }
});

test('bait the charge into a stone pillar and he knocks himself silly: that is the opening', () => {
  const { g, boss } = duel(5);
  const p = P(g, 1), C = BOSS.CHARGE;
  // a pillar stands 19 m north of the middle of the ring; the bait stands beyond it, just off the line
  const pillar = { x: 100, z: -383 };
  assert.ok(g.world.sightBlocked(boss.x, boss.z, pillar.x, pillar.z + 3), 'there is a pillar there');
  field(g, p, { x: pillar.x + 4, z: pillar.z + 7 });
  assert.ok(!g.world.sightBlocked(boss.x, boss.z, p.body.x, p.body.z), 'he can see the bait');
  tell(g, boss, 'charge');
  begins(g, boss, 'charge');
  assert.ok(until(g, () => events(g, 'bossCrash').length > 0, C.wind + 1.2), 'head first into the stone');
  const crash = events(g, 'bossCrash')[0];
  assert.ok(Math.hypot(crash.x - pillar.x, crash.z - pillar.z) < 3.4);
  assert.deepEqual([boss.boss.act, boss.armor, boss.state], ['stagger', 2, BS.STUNNED]);
  assert.ok(Math.abs(boss.boss.dur - BOSS.STAGGER) < 1e-9);
  assert.equal(hurts(g, p).length, 0, 'he never reached the bait');
  step(g);
  assert.deepEqual([g.state.boss[0], g.state.boss[8]], ['stagger', BOSS.STAGGER]);
  // four seconds of double damage for whoever is quick
  place(g, p, boss.x, boss.z + 5);
  const hp = boss.hp;
  press(g, p, BTN.ATTACK, Math.PI);
  assert.ok(Math.abs(hp - boss.hp - ROLE_DEFS.tongue.attack.dmg * 2) < 1e-6);
  bench(p);
  assert.ok(until(g, () => boss.boss.act === 'idle', BOSS.STAGGER + 0.2));
  assert.equal(boss.armor, BOSS.HIDE, 'then he is up, and armoured again');
  // out of sight behind the pillar he has nothing to charge at
  const h = duel(5);
  const q = P(h.g, 1);
  field(h.g, q, { x: pillar.x, z: pillar.z + 6 });
  assert.ok(h.g.world.sightBlocked(h.boss.x, h.boss.z, q.body.x, q.body.z));
  tell(h.g, h.boss, 'charge');
  step(h.g, 1);
  assert.notEqual(h.boss.boss.act, 'charge', 'he comes round to look instead');
  assert.ok(Math.hypot(h.boss.x - h.g.nest.x, h.boss.z - h.g.nest.z) > 1);
});

test('the slam (last phase): he leaves the ground, untouchable, and comes down on a marked circle', () => {
  const { g, boss } = duel(6, {}, 0.3);
  assert.equal(boss.boss.phase, 3);
  const S = BOSS.SLAM;
  const mark = P(g, 2), near = P(g, 3), runner = P(g, 4), far = P(g, 5);
  const m = off(boss, 0.4, 14);
  field(g, mark, m); // the nearest to him: the one he goes for
  field(g, near, { x: m.x + 4, z: m.z + 3 });
  field(g, runner, { x: m.x - 2, z: m.z + 5 });
  field(g, far, { x: m.x + 2, z: m.z + 9.5 });
  tell(g, boss, 'slam');
  const ev = begins(g, boss, 'slam');
  assert.deepEqual([ev.d, Math.abs(ev.x - m.x) < 0.1, Math.abs(ev.z - m.z) < 0.1], [S.wind, true, true], 'the circle is drawn where his mark stands now');
  // the runner has a second and a quarter, and uses it
  const away = Math.atan2(runner.body.x - m.x, runner.body.z - m.z);
  input(runner, { mx: Math.sin(away), mz: Math.cos(away), b: BTN.SPRINT });
  step(g, S.wind / 2);
  assert.ok(boss.alt > 3, `he is in the air (${boss.alt.toFixed(1)} m up)`);
  assert.equal(Birds.damageBird(g, boss, 500, { by: mark.id }), 0, 'and out of reach');
  assert.ok(until(g, () => events(g, 'bossSlam').length > 0, S.wind));
  const slam = events(g, 'bossSlam')[0];
  assert.deepEqual([slam.r, Math.abs(slam.x - m.x) < 0.1, Math.abs(slam.z - m.z) < 0.1], [S.r, true, true]);
  assert.ok(Math.hypot(boss.x - m.x, boss.z - m.z) < 0.1 && boss.alt === 0);
  assert.deepEqual(hurts(g, mark).map((e) => e.d), [S.dmg]);
  assert.deepEqual(hurts(g, near).map((e) => e.d), [S.dmg], 'everyone inside the circle');
  assert.equal(hurts(g, far).length, 0, 'nobody outside it');
  assert.equal(hurts(g, runner).length, 0, `and it can be outrun (${dist(runner, m.x, m.z).toFixed(1)} m clear)`);
  assert.ok(Math.hypot(near.body.vx, near.body.vz) > 5, 'the landing throws them outward');
  assert.equal(boss.invuln, 0);
  // near the wall, the circle stays inside the ring
  bench(mark, near, runner, far);
  centre(g, boss);
  step(g); g.flush();
  const edge = P(g, 1);
  field(g, edge, off(boss, 0.4, 50));
  tell(g, boss, 'slam');
  const ev2 = begins(g, boss, 'slam');
  assert.ok(Math.abs(Math.hypot(ev2.x - g.nest.x, ev2.z - g.nest.z) - (g.state.arena[2] - 3)) < 0.2);
});

test('the feather storm (second phase on): three rings with gaps to stand in, and stone stops a feather', () => {
  const { g, boss } = duel(6, {}, 0.6);
  assert.equal(boss.boss.phase, 2);
  const S = BOSS.STORM;
  const onRay = P(g, 1), inGap = P(g, 2), covered = P(g, 3);
  const gap = Math.PI / S.per / 2; // rays every 15 degrees over the three rings: the gaps sit halfway between
  field(g, onRay, off(boss, Math.PI / 2 + 2 * Math.PI / S.per, 9));
  field(g, inGap, off(boss, Math.PI / 2 + gap, 9));
  field(g, covered, { x: 100, z: -383 + 3 }); // tucked in behind the north pillar
  assert.ok(g.world.sightBlocked(boss.x, boss.z, covered.body.x, covered.body.z));
  tell(g, boss, 'storm');
  const ev = begins(g, boss, 'storm');
  assert.ok(Math.abs(ev.d - (S.wind + S.rings * S.gap)) < 0.01);
  step(g, S.wind - 0.1);
  assert.equal(events(g, 'shot').length, 0, 'a beat of warning first');
  step(g, 0.15);
  assert.equal(events(g, 'shot').filter((e) => e.k === 'feather').length, S.per, 'the first ring');
  assert.ok(until(g, () => boss.boss.act === 'idle', 3));
  assert.equal(events(g, 'shot').filter((e) => e.k === 'feather').length, S.per * S.rings, 'three rings of twelve');
  step(g, 3);
  assert.equal(g.projectiles.length, 0, 'and every feather lands or dies');
  assert.deepEqual(hurts(g, onRay).map((e) => e.d), [S.dmg, S.dmg], 'on a ray: the first ring and the third');
  assert.equal(hurts(g, inGap).length, 0, 'in the gap: not a scratch');
  assert.equal(hurts(g, covered).length, 0, 'behind a pillar: not a scratch');
  assert.ok(events(g, 'shotHit').some((e) => e.w === 'wall'));
});

test('the glare (second phase on): a searchlight that burns what it can see - so paint, or get behind stone', () => {
  const { g, boss } = duel(6, {}, 0.6);
  const G = BOSS.GLARE;
  const spot = off(boss, 0.4, 12);
  /** One whole glare at `p`, who does `during(p)` once the warning starts. Returns what it cost them. */
  function glare(p, at, during) {
    centre(g, boss); bench(...g.list());
    step(g); g.flush();
    field(g, p, at);
    tell(g, boss, 'glare');
    const ev = begins(g, boss, 'glare');
    assert.ok(Math.abs(ev.d - (G.wind + G.time)) < 0.01);
    const a0 = boss.boss.ang;
    if (during) during(p);
    step(g, G.wind - 0.1);
    assert.equal(hurts(g, p).length, 0, 'the warning costs nothing');
    assert.equal(boss.boss.ang, a0, 'and the beam does not move until it is over');
    assert.ok(until(g, () => boss.boss.act !== 'glare', G.time + 1));
    const r = { cost: p.maxHp - p.hp, dazed: p.dazed > 0, ticks: hurts(g, p), glared: p.glared || 0, swept: boss.boss.ang - a0 };
    return r;
  }
  // in the open with no paint on: it finds them, stops on them, and burns them down
  const bare = glare(P(g, 1), spot);
  assert.ok(bare.dazed, `a hundred health does not outlast six seconds of it (${bare.ticks.length} ticks)`);
  assert.ok(bare.ticks.every((e) => e.d === Math.round(G.dps * 0.25)), 'a quarter-second at a time');
  assert.ok(bare.glared > 0);
  // painted the colour of the floor and standing still: it sweeps over a patch of floor
  const painted = glare(P(g, 2), spot, (p) => input(p, { b: BTN.PAINT }));
  assert.ok(P(g, 2).paint, 'there is time to paint in the warning');
  assert.deepEqual([painted.cost, painted.dazed], [0, false]);
  assert.ok(painted.glared > 0, 'the beam did cross them: they are told so');
  // no paint, but a pillar between: it never sees them
  const hidden = glare(P(g, 3), { x: 100, z: -383 + 3 });
  assert.deepEqual([hidden.cost, hidden.glared], [0, 0]);
  // painted, with an egg in their arms: an egg cannot be painted
  const carrier = P(g, 4);
  const egg = Eggs.crateEggs(g)[0];
  const loaded = glare(carrier, spot, (p) => {
    Eggs.setState(g, egg, EGG.LOOSE, { x: p.body.x, y: p.body.y + 1, z: p.body.z, rest: true });
    assert.ok(Eggs.pickUp(g, p, egg));
    input(p, { b: BTN.PAINT });
  });
  assert.ok(carrier.paint && loaded.cost > 0, `paint does not hide what you are carrying (${loaded.cost})`);
  checkEggs(g);
});

test('like every bird in the valley, he never lays a feather on the Cuckoo', () => {
  const { g, boss } = duel(6, { noCuckoo: false, forceCuckoo: 'p1' }, 0.3);
  const ck = P(g, 1), mate = P(g, 2);
  assert.ok(ck.cuckoo && ck.team === TEAM.POSSE);
  // side by side in the wedge
  field(g, ck, off(boss, 0, 3.4, -0.6));
  field(g, mate, off(boss, 0, 3.6, 0.6));
  tell(g, boss, 'peck');
  begins(g, boss, 'peck');
  step(g, BOSS.PECK.wind + 0.05);
  assert.equal(hurts(g, mate).length, 1);
  assert.equal(hurts(g, ck).length, 0, 'the same peck, and one of the two is not hurt');
  assert.equal(ck.hp, ck.maxHp);
  assert.deepEqual(events(g, 'feint').map((e) => [e.b, e._to]), [[boss.id, ck.id]], 'only the Cuckoo is told it was pulled');
  // alone in the ring: charged, slammed, stared at - and not a mark on it
  bench(mate);
  for (const move of ['charge', 'slam', 'storm', 'glare']) {
    centre(g, boss); step(g); g.flush();
    field(g, ck, off(boss, 3 * Math.PI / 8, 13));
    tell(g, boss, move);
    begins(g, boss, move);
    assert.ok(until(g, () => boss.boss.act === 'idle', 9));
    assert.equal(hurts(g, ck).length, 0, `the ${move}`);
    assert.equal(ck.hp, ck.maxHp);
    if (move === 'charge' || move === 'slam') assert.ok(events(g, 'feint').length >= 1, `the ${move} was a feint, and it is told`);
  }
  assert.ok(events(g, 'hurt').every((e) => e.id !== ck.id));
  // and given the choice, he goes for somebody else
  centre(g, boss); step(g);
  field(g, ck, off(boss, 0, 6));
  field(g, mate, off(boss, 2, 12));
  boss.boss.cd = 0;
  step(g, 0.2);
  assert.equal(boss.boss.target, mate.id, 'the honest rider twice as far away');
});

test('drag the fight out and he loses his temper: faster, and a quarter harder', () => {
  const { g, boss } = duel(5);
  const p = P(g, 1);
  assert.equal(BASE_RULES.bossTime, 210);
  assert.equal(g.state.time, 210, 'the clock is on the HUD from the start');
  g.rules = { ...g.rules, bossTime: g.subT + 2 };
  step(g, 1.9);
  assert.equal(events(g, 'bossEnrage').length, 0);
  step(g, 0.3);
  assert.equal(events(g, 'bossEnrage').length, 1);
  step(g, 2);
  assert.equal(events(g, 'bossEnrage').length, 1, 'once');
  assert.deepEqual([boss.boss.enraged, g.state.boss[7]], [true, 1]);
  field(g, p, off(boss, 0, 3.4));
  tell(g, boss, 'peck');
  begins(g, boss, 'peck');
  step(g, BOSS.PECK.wind + 0.05);
  assert.equal(p.hp, p.maxHp - BOSS.PECK.dmg * 1.25);
  assert.ok(Math.abs(boss.boss.cd - BOSS.PECK.cd * 0.6) < 0.1, 'and he is back on his feet sooner');
});

test('floor him and the Golden Egg rolls free: six seconds to breathe, then the whole Roost is after it', () => {
  const g = roost(6);
  const turncoat = P(g, 6);
  turncoat.team = TEAM.BIRD;
  dbg(g, 'skip');
  const boss = findBoss(g), gold = golden(g), p = P(g, 1), nest = g.nest;
  assert.ok(until(g, () => boss.boss.act === 'idle', 4));
  bench(...g.list());
  centre(g, boss);
  // his guard, held off to one side of the ring
  const pack = guards(g).length;
  assert.ok(pack >= 4);
  guards(g).forEach((b, i) => { b.x = g.nest.x + 24; b.z = g.nest.z - 6 + i * 2.5; b.stun = 999; });
  Birds.spawnProjectile(g, { k: 'feather', x: boss.x, z: boss.z, vx: 1, vz: 0, bird: true, owner: boss.id, ttl: 9 });
  // the last blow is a lash like any other
  field(g, p, off(boss, 0, 5));
  p.invuln = 99;
  boss.hp = 5;
  for (const q of g.list()) q.superCharge = 0;
  g.flush();
  press(g, p, BTN.ATTACK, Math.PI);
  assert.deepEqual(events(g, 'bossDown').map((e) => [e.x, e.z, e.again]), [[Math.round(boss.x), Math.round(boss.z), undefined]]);
  assert.deepEqual([g.phase, g.sub, boss.boss.act, boss.state, boss.hp], [PHASE.BOSS, 'down', 'down', BS.DOWN, 0]);
  assert.deepEqual([g.state.boss[0], g.state.boss[6]], ['down', 0], 'whatever he was winding up, the telegraph is wiped');
  assert.deepEqual([gold.state, gold.locked, gold.rest, gold.hp], [EGG.LOOSE, false, true, 3], 'it rolls off its perch, gently');
  assert.ok(Math.abs(Math.hypot(gold.x - nest.hoard.x, gold.z - nest.hoard.z) - 2.6) < 0.05, 'toward the way in');
  assert.ok(guards(g).length === pack && guards(g).every((b) => b.state === BS.DOWN), 'the guard loses heart with him');
  assert.equal(g.projectiles.length, 0);
  for (const q of g.list()) if (q !== p) assert.equal(q.superCharge, q === turncoat ? 0 : 0.3, `${q.id}: a third of a super for every rider, and nothing for the turncoat`);
  assert.ok(p.superCharge > 0.3, 'on top of what the last blow earned');
  assert.ok(g.log.some((l) => /Don Gallo went down/.test(l.text)));
  assert.equal(Birds.damageBird(g, boss, 100, {}), 0, 'there is no kicking him while he is down');
  // it can be picked up at once
  place(g, p, gold.x + 1, gold.z);
  step(g, 0.1);
  assert.equal(p.prompt[0], 'golden');
  // the getaway
  const t0 = g.time;
  assert.ok(until(g, () => g.phase === PHASE.GETAWAY, 7));
  assert.ok(Math.abs(g.time - t0 - 6) < 0.3, `six seconds (${(g.time - t0).toFixed(1)})`);
  assert.equal(g.sub, 'run');
  assert.deepEqual(g.birds.map((b) => b.kind), ['boss'], 'what is left of the guard clears off; the old rooster lies where he fell');
  assert.equal(events(g, 'secondWind').length, 1);
  for (const q of g.posse()) assert.deepEqual([q.dazed, q.hp], [0, q.maxHp], 'the posse gets its second wind');
  const st = strip(g);
  assert.deepEqual([g.state.limit, g.state.strip, g.state.nap, g.state.map], [BASE_RULES.getawayTime, [st.ax, st.az, st.bx, st.bz], 30, 1]);
  assert.equal(g.buggyLocked, false);
  step(g, 0.1);
  assert.deepEqual(g.state.egg.slice(0, 1).concat(g.state.egg.slice(3)), [EGG.LOOSE, 3, 0, 0], 'and where the egg is, is on everybody\'s HUD');
  checkEggs(g);
});

// --- the getaway ---------------------------------------------------------------------
test('the Golden Egg is a two-armed load: it rides in the plane, never in the crate, and never with another', () => {
  const g = getaway(5);
  const p = P(g, 2), mate = P(g, 3), gold = golden(g), pl = g.plane; // p is the Tail: two eggs as a rule
  bench(...g.list());
  field(g, p, { x: gold.x + 1, z: gold.z });
  step(g, 0.1);
  assert.deepEqual([p.prompt[0], p.prompt[1]], ['golden', gold.id]);
  hold(g, p, 0.4);
  assert.deepEqual([p.carry, gold.state, gold.holder], [[gold.id], EGG.CARRIED, p.id]);
  step(g, 0.1);
  assert.deepEqual(g.state.egg.slice(3), [3, p.id, 0], 'the HUD says who has it');
  // nothing else goes in the same arms, and it slows even the Mule to a trudge
  const spare = Eggs.crateEggs(g)[0];
  Eggs.setState(g, spare, EGG.LOOSE, { x: p.body.x + 0.8, y: p.body.y + 0.3, z: p.body.z, rest: true });
  step(g, 0.2);
  assert.notEqual(p.prompt && p.prompt[0], 'pickup');
  assert.equal(Eggs.canCarry(g, p, spare), false);
  input(p, { mz: 1, b: BTN.SPRINT });
  step(g, 1.5);
  assert.ok(Math.abs(Math.hypot(p.body.vx, p.body.vz) - CHAR.CARRY_HEAVY) < 0.2, `no running with it (${Math.hypot(p.body.vx, p.body.vz).toFixed(1)} m/s)`);
  input(p, {});
  // not in the crate
  standAtCrate(g, p);
  step(g, 0.2);
  assert.notEqual(p.prompt && p.prompt[0], 'deposit', 'the Golden Egg never rides in the crate');
  assert.equal(Eggs.deposit(g, p), false);
  // into the plane, and out again
  place(g, p, pl.s.p[0] + 2.5, pl.s.p[2] + 2.5);
  step(g, 0.1);
  assert.deepEqual([p.prompt[0], p.prompt[1]], ['load', pl.id]);
  hold(g, p, 0.9);
  assert.deepEqual([gold.state, p.carry.length], [EGG.CARGO, 0]);
  assert.deepEqual(events(g, 'loaded').map((e) => [e.id, e.egg]), [[p.id, gold.id]]);
  assert.ok(g.log.some((l) => /strapped the Golden Egg into the plane/.test(l.text)));
  step(g, 0.1);
  assert.deepEqual(g.state.egg.slice(3), [3, 0, 1], 'aboard');
  assert.equal(p.prompt[0], 'unload', 'empty hands at the plane: it can be lifted back out');
  // ...unless somebody is at the stick
  field(g, mate, { x: pl.s.p[0] - 2.5, z: pl.s.p[2] + 2.5 });
  assert.ok(Vehicles.mount(g, mate, pl, 0));
  step(g, 0.1);
  assert.equal(p.prompt[0], 'mount', 'with a pilot aboard the cargo stays where it is');
  Vehicles.dismount(g, mate, true);
  step(g, 0.1);
  hold(g, p, 1.2);
  assert.deepEqual([gold.state, p.carry], [EGG.CARRIED, [gold.id]]);
  assert.deepEqual(events(g, 'unloaded').map((e) => [e.id, e.egg]), [[p.id, gold.id]]);
  assert.equal(gold.hp, 3, 'and none of that cost it a knock');
  checkEggs(g);
});

test('three knocks and no more: a dropped throw costs one, with a breath between, and the third is the last', () => {
  const g = getaway(4);
  const p = P(g, 1), gold = golden(g);
  bench(...g.list());
  g.priv.getaway.wave = 1e9; // the chase held off: this one is about the egg
  lift(g, p);
  const yaw = Math.atan2(g.nest.x - p.body.x, g.nest.z - p.body.z);
  const throwIt = () => { input(p, { yaw }); step(g); assert.equal(act(g, p.id, 'toss'), true); assert.ok(until(g, () => gold.rest || gold.state !== EGG.LOOSE, 4)); };
  const fetch = () => { place(g, p, gold.x + 1, gold.z); step(g, 0.1); hold(g, p, 0.4); assert.deepEqual(p.carry, [gold.id]); };
  throwIt();
  assert.deepEqual([gold.hp, gold.state], [2, EGG.LOOSE]);
  assert.deepEqual(events(g, 'eggCrack').map((e) => [e.id, e.cause, e.by, e.gold]), [[gold.id, CAUSE.DROP, p.id, 1]], 'and everyone is told whose throw it was');
  // thrown again straight away: it has had its knock for now
  fetch(); throwIt();
  assert.equal(gold.hp, 2, 'five seconds of grace between knocks');
  step(g, 5);
  fetch(); throwIt();
  assert.equal(gold.hp, 1);
  step(g, 0.1);
  assert.equal(g.state.egg[3], 1, 'one knock left, and the HUD says so');
  assert.equal(g.phase, PHASE.GETAWAY);
  step(g, 5);
  fetch(); throwIt();
  assert.deepEqual([gold.hp, gold.state], [0, EGG.SMASHED]);
  assert.ok(g.log.some((l) => /The Golden Egg was smashed/.test(l.text)));
  step(g, 2 * DT);
  assert.equal(g.phase, PHASE.ENDING);
  assert.deepEqual([g.result.winner, g.result.reason, g.result.title], ['birds', 'golden-broken', 'SCRAMBLED'], 'four honest riders: nobody to blame but themselves');
  assert.deepEqual([g.result.cuckoo, g.result.stars, g.result.eggs.golden], [null, 0, 0]);
  assert.ok(g.result.score < 100, 'no winner\'s purse');
  checkEggs(g);
});

test('a throw that is caught costs nothing, and being knocked flat with it does not break it', () => {
  const g = getaway(5);
  const p = P(g, 1), mate = P(g, 3), gold = golden(g);
  bench(...g.list());
  lift(g, p);
  // thrown to a friend
  const yaw = Math.PI / 2;
  field(g, mate, { x: p.body.x + 4.5, z: p.body.z });
  input(p, { yaw }); step(g);
  assert.equal(act(g, p.id, 'toss'), true);
  assert.ok(until(g, () => gold.state === EGG.CARRIED, 2));
  assert.deepEqual([gold.holder, gold.hp], [mate.id, 3]);
  assert.deepEqual(events(g, 'catch').map((e) => [e.id, e.egg, e.from]), [[mate.id, gold.id, p.id]]);
  // the carrier goes down under a blow: it spills at their feet, whole
  mate.hp = 1;
  mate.invuln = 0;
  assert.ok(until(g, () => g.birds.length > 1, 8), 'the chase arrives');
  const bird = guards(g)[0];
  assert.ok(until(g, () => mate.dazed > 0, 20), 'and with nobody to keep it off, it gets the carrier');
  assert.ok(until(g, () => gold.rest, 3));
  assert.deepEqual([gold.state, gold.hp], [EGG.LOOSE, 3], 'a fumble on flat ground is not a fall');
  assert.ok(events(g, 'fumble').some((e) => e.id === mate.id && e.egg === gold.id));
  assert.ok(bird);
  checkEggs(g);
});

test('the Roost comes after it: a fresh pair every thirteen seconds, as many as the posse is big, and none once it is airborne', () => {
  for (const [n, cap] of [[4, 5], [5, 6], [8, 8]]) {
    const g = getaway(n);
    bench(...g.list());
    assert.equal(guards(g).length, 0);
    step(g, 5.5);
    assert.equal(guards(g).length, 0, 'a head start');
    step(g, 1);
    assert.equal(guards(g).length, 2);
    assert.deepEqual(events(g, 'pursuit').map((e) => [e.n, e.first]), [[2, 1]]);
    assert.ok(guards(g).every((b) => b.kind === 'pecker' && b.mode === 'fight' && Math.hypot(b.x - g.nest.x, b.z - g.nest.z) < 9), 'out of the nest');
    step(g, 13);
    assert.equal(guards(g).length, 4);
    step(g, 60);
    assert.equal(guards(g).length, cap, `a posse of ${n} is chased by ${cap}`);
    assert.deepEqual(events(g, 'pursuit').map((e) => e.n), cap === 5 ? [2, 2, 1] : new Array(cap / 2).fill(2));
    assert.deepEqual(events(g, 'pursuit').map((e) => e.first).slice(1).every((f) => f === 0), true, 'only the first wave is news');
    // flooring them buys a breather: it does not call up more
    const waves = events(g, 'pursuit').length;
    for (const b of guards(g)) Birds.down(g, b);
    step(g, 6);
    assert.ok(guards(g).every((b) => b.state === BS.DOWN));
    step(g, 20);
    assert.equal(guards(g).length, cap);
    assert.equal(events(g, 'pursuit').length, waves, 'and no wave is announced that nobody flew in');
    assert.ok(guards(g).every((b) => b.state !== BS.DOWN), 'the same birds, back on their feet');
  }
  // in the air there is nothing left to chase
  const g = getaway(5);
  const pilot = P(g, 1);
  load(g, lift(g, pilot) && pilot);
  bench(...g.list().filter((q) => q !== pilot));
  assert.ok(Vehicles.mount(g, pilot, g.plane, 0));
  flyOut(g, pilot, { until: () => g.plane.s.air && g.plane.s.p[1] > 90 });
  assert.ok(g.plane.s.air);
  const chasing = guards(g).length, waves = events(g, 'pursuit').length;
  const boss = findBoss(g);
  flyOut(g, pilot, { maxSecs: 3, until: () => false });
  assert.equal(guards(g).length, chasing);
  assert.equal(events(g, 'pursuit').length, waves, 'no new wave while the plane is up');
  assert.ok(boss.boss.act === 'down' || boss.vx === 0);
});

test('fly it out through Sundown Pass and the valley is behind you: the posse wins', () => {
  const g = getaway(5);
  const pilot = P(g, 1), gold = golden(g);
  const crate = g.crate.count;
  assert.ok(crate > 0);
  load(g, lift(g, pilot) && pilot);
  assert.ok(Vehicles.mount(g, pilot, g.plane, 0));
  const secs = flyOut(g, pilot);
  assert.equal(g.phase, PHASE.ENDING, `over the rim in ${secs.toFixed(0)} s`);
  assert.ok(secs < 90);
  const r = g.result;
  assert.deepEqual([r.winner, r.reason, r.title, r.day], ['posse', 'golden-out', 'THE GOLDEN EGG FLIES', 3]);
  assert.deepEqual([gold.state, gold.hp], [EGG.DELIVERED, 3]);
  assert.deepEqual(r.eggs, { good: crate, cracked: 0, fake: 0, fakesFound: 0, golden: 3, delivered: 0 });
  assert.equal(r.score, 100 + crate * 10 + 50, 'the win, every sound egg in the crate, and a Golden Egg without a mark on it');
  assert.equal(r.stars, r.score >= 290 ? 3 : r.score >= 210 ? 2 : 1);
  assert.equal(r.cuckoo, null);
  assert.equal(r.players.length, 5);
  assert.deepEqual(Object.keys(r.players[0]).sort(), ['banked', 'bot', 'carried', 'cuckoo', 'dazes', 'dropped', 'drove', 'hits', 'id', 'name', 'photos', 'role', 'spotted', 'team'].sort());
  assert.ok(r.players.find((q) => q.id === pilot.id).carried >= 1);
  assert.ok(g.log.some((l) => /flown out of the valley/.test(l.text)));
  assert.ok(!g.plane.wrecked);
  assert.deepEqual(g.state.result, r, 'the ending holds the result up for everyone');
  assert.equal(CLEAN_BONUS > 0, true);
  checkEggs(g);
});

test('it counts in a passenger\'s lap too - and a plane without it is turned back at the rim', () => {
  // in a lap
  {
    const g = getaway(5);
    const pilot = P(g, 1), rider = P(g, 2), gold = golden(g);
    lift(g, rider);
    bench(...g.list().filter((q) => q !== pilot && q !== rider));
    field(g, pilot, { x: g.plane.s.p[0] + 2.5, z: g.plane.s.p[2] - 2.5 });
    assert.ok(Vehicles.mount(g, pilot, g.plane, 0));
    place(g, rider, g.plane.s.p[0] + 2.5, g.plane.s.p[2] + 2.5);
    assert.equal(Vehicles.mount(g, rider, g.plane, 0 + 1), true, 'a passenger may bring it aboard in their arms');
    step(g, 0.1);
    assert.deepEqual(g.state.egg.slice(3), [3, rider.id, 1], 'aboard is aboard');
    flyOut(g, pilot);
    assert.deepEqual([g.phase, g.result.winner, g.result.reason], [PHASE.ENDING, 'posse', 'golden-out']);
    assert.deepEqual([gold.state, rider.carry.length], [EGG.DELIVERED, 0]);
    checkEggs(g);
  }
  // left behind on the mesa
  {
    const g = getaway(5);
    const pilot = P(g, 1), gold = golden(g), lim = WORLD_HALF - 14, s = g.plane.s;
    bench(...g.list().filter((q) => q !== pilot));
    field(g, pilot, { x: s.p[0] + 2.5, z: s.p[2] - 2.5 });
    assert.ok(Vehicles.mount(g, pilot, g.plane, 0));
    let outside = 0, turned = false;
    flyOut(g, pilot, { maxSecs: 60, until: () => { if (Math.abs(s.p[0]) > lim + 0.01) outside++; turned = turned || (s.p[0] < -500 && Math.sin(s.yaw) > 0.5); return turned || g.phase !== PHASE.GETAWAY; } });
    assert.ok(turned, 'the wind over the pass turned it round');
    input(pilot, { b: BTN.SPRINT });
    step(g, 1);
    assert.equal(g.phase, PHASE.GETAWAY, 'nobody wins by leaving without it');
    assert.equal(outside, 0, 'it never got past the rim');
    assert.ok(s.p[0] > -lim && s.air && !g.plane.wrecked, 'and it is flying back up the valley');
    assert.deepEqual([gold.state, gold.hp], [EGG.LOOSE, 3]);
  }
});

test('the Cuckoo\'s last chance: at the stick with the egg aboard, the ground is right there', () => {
  const g = getaway(6, { noCuckoo: false, forceCuckoo: 'p3' });
  const ck = P(g, 3), gold = golden(g);
  load(g, lift(g, ck) && ck);
  assert.ok(Vehicles.mount(g, ck, g.plane, 0));
  flyOut(g, ck, { until: () => g.plane.s.air && g.plane.s.p[1] > 100 });
  assert.equal(gold.hp, 3);
  // nose down
  input(ck, { mz: 1, b: BTN.SPRINT });
  assert.ok(until(g, () => g.plane.wrecked, 15));
  assert.deepEqual(events(g, 'planeCrash').map((e) => e.by), [ck.id], 'everybody knows who was flying');
  assert.deepEqual([gold.state, gold.hp], [EGG.SMASHED, 0], 'nothing fragile survives a crash');
  assert.deepEqual(events(g, 'eggSmash').map((e) => [e.id, e.cause, e.by]), [[gold.id, CAUSE.PLANE_CRASH, ck.id]]);
  step(g, 2 * DT);
  assert.equal(g.phase, PHASE.ENDING);
  const r = g.result;
  assert.deepEqual([r.winner, r.reason, r.title, r.stars], ['cuckoo', 'golden-broken', 'SCRAMBLED', 0]);
  assert.deepEqual([r.cuckoo.id, r.cuckoo.name, r.cuckoo.role, r.cuckoo.out], [ck.id, ck.name, ck.role, false], 'and only now is the Cuckoo named');
  assert.equal(r.players.filter((q) => q.cuckoo).length, 1);
  assert.ok(ck.dazed > 0, 'it walks away from the wreck, eventually');
  checkEggs(g);
});

test('a hard landing rattles it; a wreck is hauled upright; and time runs out on the ground, never in the air', () => {
  const g = getaway(5);
  const pilot = P(g, 1), gold = golden(g), pl = g.plane, s = pl.s;
  load(g, lift(g, pilot) && pilot);
  bench(...g.list().filter((q) => q !== pilot));
  assert.ok(Vehicles.mount(g, pilot, pl, 0));
  // up, and straight back down too steeply onto the strip
  input(pilot, { b: BTN.SPRINT });
  assert.ok(until(g, () => s.speed >= PLANE.V_ROTATE + 1, 30));
  for (let i = 0; i < 80; i++) { input(pilot, { mz: -clamp((0.2 - s.pitch) * 6, -1, 1), b: BTN.SPRINT }); g.step(); }
  assert.ok(s.air);
  for (let i = 0; i < 1800 && s.air; i++) { input(pilot, { mz: -clamp((-0.2 - s.pitch) * 6, -1, 1), b: BTN.SNEAK }); g.step(); }
  assert.ok(!s.air && !pl.wrecked);
  const down = events(g, 'touchdown').pop();
  assert.equal(down.hard, 1, `sink ${down.sink} m/s`);
  assert.equal(gold.hp, 2, 'a knock');
  assert.deepEqual(events(g, 'eggCrack').map((e) => [e.id, e.cause, e.by]), [[gold.id, CAUSE.LANDING, pilot.id]]);
  assert.equal(g.phase, PHASE.GETAWAY, 'it is not over');
  // the clock: on the ground it runs out...
  input(pilot, { b: BTN.JUMP });
  until(g, () => s.speed < 0.5, 20);
  g.rules = { ...g.rules, getawayTime: g.subT + 1 };
  step(g, 1.1);
  step(g, 2 * DT);
  assert.equal(g.phase, PHASE.ENDING);
  assert.deepEqual([g.result.winner, g.result.reason, g.result.title], ['birds', 'grounded', 'GROUNDED']);
  // ...but a plane in the air is given the time to make the rim
  const h = getaway(5);
  const flier = P(h, 1);
  load(h, lift(h, flier) && flier);
  assert.ok(Vehicles.mount(h, flier, h.plane, 0));
  flyOut(h, flier, { until: () => h.plane.s.air });
  h.rules = { ...h.rules, getawayTime: h.subT - 1 };
  flyOut(h, flier);
  assert.deepEqual([h.phase, h.result.winner, h.result.reason], [PHASE.ENDING, 'posse', 'golden-out']);
  // with a Cuckoo in the posse, a grounded posse is the Cuckoo's doing
  const c = getaway(5, { noCuckoo: false, forceCuckoo: 'p2' });
  dbg(c, 'timeout');
  step(c, 3 * DT);
  assert.deepEqual([c.result.winner, c.result.reason], ['cuckoo', 'grounded']);
});

test('he does not stay down: thirty seconds, then Don Gallo is up, furious, and on his last legs', () => {
  const g = getaway(5);
  const boss = findBoss(g), p = P(g, 1);
  bench(...g.list());
  step(g, 10.5);
  assert.equal(g.state.nap, 20, 'the HUD counts his nap down');
  assert.equal(boss.boss.act, 'down');
  assert.ok(until(g, () => events(g, 'bossUp').length > 0, 21));
  assert.ok(Math.abs(g.subT - 30) < 0.1);
  assert.deepEqual([boss.boss.act, boss.boss.phase, boss.boss.enraged], ['idle', 3, true]);
  assert.ok(Math.abs(boss.hp / boss.maxHp - 0.3) < 1e-9);
  assert.ok(g.log.some((l) => /got back up/.test(l.text)));
  step(g, 0.5);
  assert.ok(g.state.boss && g.state.boss[5] === 3 && g.state.boss[7] === 1, 'his telegraphs are back on the wire');
  // with the plane off the ground he only watches it go, and no half-finished warning is left painted on the mesa
  const s = g.plane.s, parked = structuredClone(s);
  s.p[1] += 40; s.air = true;
  step(g, 3 * DT);
  assert.equal(s.air, true);
  assert.equal(g.state.boss, null, 'nothing is telegraphed while the plane is in the air');
  Object.assign(s, parked);
  step(g, 3 * DT);
  assert.ok(g.state.boss && g.state.boss[5] === 3, 'and he takes it up again when it comes back down');
  // floor him again and he stays there a good while - but not for good
  dismiss(g);
  centre(g, boss);
  field(g, p, off(boss, 0, 5));
  p.invuln = 99;
  boss.hp = 5;
  g.flush();
  press(g, p, BTN.ATTACK, Math.PI);
  assert.deepEqual(events(g, 'bossDown').map((e) => e.again), [1]);
  assert.deepEqual([boss.boss.act, boss.armor], ['stagger', 2]);
  assert.ok(Math.abs(boss.boss.dur - 9) < 1e-9 && Math.abs(boss.hp / boss.maxHp - 0.12) < 1e-9);
  // beating on him while he is down does not announce it again
  p.cd.attack = 0; boss.hp = 5;
  press(g, p, BTN.ATTACK, Math.PI);
  assert.equal(events(g, 'bossDown').length, 1);
  assert.ok(Math.abs(boss.hp / boss.maxHp - 0.12) < 1e-9);
  bench(p);
  assert.ok(until(g, () => boss.boss.act === 'idle', 9.5));
  assert.equal(g.phase, PHASE.GETAWAY);
});

test('a turncoat at the Roost: one great reversal, a dash for the rocks, and a posse that can knock it flat', () => {
  const g = getaway(6, { noCuckoo: false, forceCuckoo: 'p6' });
  const tc = P(g, 6), p = P(g, 1), gold = golden(g), hoard = g.nest.hoard;
  tc.team = TEAM.BIRD; // found out at an earlier fire
  bench(...g.list().filter((q) => q !== tc));
  place(g, tc, gold.x + 1, gold.z);
  step(g, 0.1);
  assert.equal(tc.prompt[0], 'golden', 'in the scramble a turncoat can lay hands on it');
  hold(g, tc, 0.4);
  assert.deepEqual(tc.carry, [gold.id]);
  // back on the perch: once
  place(g, tc, hoard.x + 1.5, hoard.z);
  step(g, 0.1);
  assert.equal(tc.prompt[0], 'stash');
  hold(g, tc, 0.7);
  assert.deepEqual([gold.state, gold.locked, tc.carry.length], [EGG.NEST, true, 0]);
  assert.deepEqual(events(g, 'reperched').map((e) => e.id), [tc.id]);
  field(g, p, { x: gold.x + 1, z: gold.z + 0.5 });
  step(g, 0.2);
  assert.notEqual(p.prompt && p.prompt[0], 'golden', 'locked down: the posse has to wait');
  step(g, 8);
  assert.equal(gold.locked, false);
  assert.equal(p.prompt[0], 'golden', 'eight seconds bought, and no more');
  bench(p);
  place(g, tc, gold.x + 1, gold.z);
  step(g, 0.1);
  hold(g, tc, 0.7);
  assert.deepEqual(tc.carry, [gold.id]);
  place(g, tc, hoard.x + 1.5, hoard.z);
  step(g, 0.2);
  assert.notEqual(tc.prompt && tc.prompt[0], 'stash', 'the perch trick only works once');
  // it cannot fly it anywhere, or strap it in
  place(g, tc, g.plane.s.p[0] + 2.5, g.plane.s.p[2] + 2.5);
  step(g, 0.2);
  assert.ok(!tc.prompt || (tc.prompt[0] !== 'load' && tc.prompt[0] !== 'mount'), 'no plane for the gang');
  // the posse's answer: a lash across the back
  place(g, tc, g.nest.x, g.nest.z + 10);
  field(g, p, { x: g.nest.x, z: g.nest.z + 14 });
  step(g, 0.1);
  tc.hp = 10;
  g.flush();
  press(g, p, BTN.ATTACK, Math.PI);
  assert.ok(tc.dazed > 0, 'down like any other bird');
  assert.ok(until(g, () => gold.rest, 3));
  assert.deepEqual([gold.state, gold.hp], [EGG.LOOSE, 3]);
  // left alone with it, though, a Cuckoo does what a Cuckoo is for
  bench(p);
  tc.dazed = 0;
  for (let i = 0; i < 3; i++) {
    place(g, tc, gold.x + 1, gold.z); step(g, 0.1); hold(g, tc, 0.4);
    assert.deepEqual(tc.carry, [gold.id]);
    input(tc, { yaw: 0 }); step(g);
    assert.equal(act(g, tc.id, 'toss'), true);
    until(g, () => gold.rest || gold.state !== EGG.LOOSE, 4);
    if (gold.state === EGG.LOOSE) step(g, 5);
  }
  assert.equal(gold.state, EGG.SMASHED);
  step(g, 2 * DT);
  assert.deepEqual([g.phase, g.result.winner, g.result.reason], [PHASE.ENDING, 'cuckoo', 'golden-broken']);
  assert.equal(g.result.cuckoo.out, true, 'found out, thrown out - and it won anyway');
});

test('the ending holds the result up, then everyone is back in the lobby', () => {
  const g = getaway(5, { endingTime: 12 });
  dbg(g, 'skip'); // the egg aboard and over the rim
  step(g, 2 * DT);
  assert.equal(g.phase, PHASE.ENDING);
  assert.deepEqual([g.state.hold, g.state.result.winner], [12, 'posse']);
  const result = g.result;
  // nothing moves on the mesa while the credits roll
  const p = P(g, 1), at = [p.body.x, p.body.z];
  input(p, { mx: 1, b: BTN.SPRINT });
  step(g, 11);
  assert.deepEqual([p.body.x, p.body.z], at);
  assert.equal(g.phase, PHASE.ENDING);
  step(g, 1.2);
  assert.equal(g.phase, PHASE.LOBBY);
  assert.deepEqual([g.day, g.sub, g.birds.length, g.buggyLocked], [0, '', 0, false]);
  assert.equal(g.result, result, 'the last result is kept for the lobby to show');
  assert.equal(g.onPlaneOut, null);
  assert.equal(events(g, 'phase').pop().phase, PHASE.LOBBY);
});
