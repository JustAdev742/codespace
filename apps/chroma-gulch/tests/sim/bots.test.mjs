// Bot riders: the habits the rest of the game leans on. Whole sessions played by bots are in
// session.test.mjs; this file is about what one bot does in one place - above all the bot that
// draws the Cuckoo's card, which has to be a real saboteur without being an obvious one.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { botGame, puppetGame, toRaid, toCampfire, act, step, until, events, PHASE, DT } from '../helpers.mjs';
import * as Eggs from '../../src/sim/eggs.js';
import * as Players from '../../src/sim/players.js';
import * as Birds from '../../src/sim/birds.js';
import { WITNESS_R } from '../../src/sim/cuckoo.js';
import { _judgement } from '../../src/sim/bots.js';
import { BTN, EGG, TEAM } from '../../src/shared/constants.js';
import { BS } from '../../src/shared/birds.js';
import { angleDiff } from '../../src/shared/math.js';

const fromCrate = (g, p) => { const c = Eggs.cratePos(g); return Math.hypot(p.body.x - c[0], p.body.z - c[2]); };
const fakes = (g) => Eggs.crateEggs(g).filter((e) => e.fake).length;

/**
 * Day one, the posse just down from the buggy at a nest, every seat a bot. With `human`, one
 * more rider - steered by nobody - stands a few steps from the tailgate and stays there.
 */
function raidOfBots(seed, { n = 5, human = false } = {}) {
  const g = botGame(n, { seed, debug: true });
  if (human) { g.addPlayer({ id: 'h1', name: 'Hank', role: 'eyes' }); g.opts.forceCuckoo = 'bot2'; }
  toRaid(g);
  assert.equal(g.phase, PHASE.RAID);
  const ck = g.players.get(g.priv.cuckooId);
  assert.ok(ck && ck.bot, 'a bot drew the card');
  if (human) { const c = Eggs.cratePos(g); Players.placeAt(g, g.players.get('h1'), c[0] + 4, c[2] + 3); }
  return { g, ck };
}
/** Play the stealth raid for `secs`: who lifted the crate's lid and when, and what the Cuckoo did. */
function watch(g, ck, secs) {
  const seen = { looks: [], swapAt: -1, nearest: Infinity, left: false };
  for (let i = 0; i < secs / DT && g.phase === PHASE.RAID && g.sub === 'sneak'; i++) {
    g.step();
    // how long each rider stays put once the lid is down again
    for (const l of seen.looks) {
      const b = g.players.get(l.id).body;
      if (l.dwell < 0 && Math.hypot(b.x - l.x, b.z - l.z) > 0.25) l.dwell = g.subT - l.t;
    }
    for (const e of g.events) {
      if (e.e === 'inspect') { const b = g.players.get(e.id).body; seen.looks.push({ id: e.id, t: g.subT, x: b.x, z: b.z, dwell: -1 }); }
      if (e.e === 'swapped') {
        seen.swapAt = g.subT;
        for (const p of g.list()) if (p !== ck) seen.nearest = Math.min(seen.nearest, fromCrate(g, p));
      }
    }
    const done = seen.swapAt >= 0 || seen.looks.some((l) => l.id === ck.id);
    if (done && fromCrate(g, ck) > WITNESS_R) seen.left = true;
    g.flush();
  }
  return seen;
}

test('a bot Cuckoo hangs back at the tailgate and swaps an egg once the others have gone in', () => {
  for (const seed of [1, 2, 3, 4, 5, 6]) {
    const { g, ck } = raidOfBots(seed);
    assert.equal(ck.swaps, 1); assert.equal(fakes(g), 0);
    const seen = watch(g, ck, 45);
    assert.ok(seen.swapAt > 0, `seed ${seed}: it never made its swap`);
    assert.ok(seen.swapAt < 30, `seed ${seed}: it took ${seen.swapAt.toFixed(0)} s over it`);
    assert.ok(seen.nearest >= WITNESS_R, `seed ${seed}: somebody stood ${seen.nearest.toFixed(1)} m off as it swapped`);
    assert.equal(ck.swaps, 0); assert.equal(ck.stats.swaps, 1); assert.equal(fakes(g), 1);
    // to anyone watching it was a look under the lid, and one look only
    const mine = seen.looks.filter((l) => l.id === ck.id);
    assert.equal(mine.length, 1, `seed ${seed}: the Cuckoo lifted the lid ${mine.length} times`);
    assert.ok(mine[0].dwell >= 0 && mine[0].dwell < 0.3, `seed ${seed}: it stood there ${mine[0].dwell.toFixed(2)} s after the lid was down`);
    assert.ok(seen.left, `seed ${seed}: and then it never went in after the others`);
  }
});

test('with somebody standing by the buggy it keeps its hands to itself: an honest look, and in', () => {
  for (const seed of [1, 2, 3, 4, 6]) {
    const { g, ck } = raidOfBots(seed, { human: true });
    assert.equal(ck.id, 'bot2');
    // long enough for it to stow an egg or two and find the rider still there
    const seen = watch(g, ck, 75);
    assert.equal(seen.swapAt, -1, `seed ${seed}: it swapped under a rider's nose`);
    assert.equal(ck.swaps, 1); assert.equal(fakes(g), 0);
    const mine = seen.looks.filter((l) => l.id === ck.id);
    assert.equal(mine.length, 1, `seed ${seed}: it looked in the crate ${mine.length} times`);
    assert.ok(mine[0].t > 12, `seed ${seed}: it did not wait for the rider to move off (looked at ${mine[0].t.toFixed(1)} s)`);
    assert.ok(seen.left, `seed ${seed}: it stood at the tailgate all raid`);
  }
});

test('loyal bots look under the lid as well, so a look in the crate proves nothing', () => {
  let loyal = 0, sly = 0, raids = 0;
  for (let seed = 1; seed <= 12; seed++) {
    const { g, ck } = raidOfBots(seed, { n: 6 });
    const seen = watch(g, ck, 20);
    const honest = seen.looks.filter((l) => l.id !== ck.id);
    loyal += honest.length; sly += seen.looks.length - honest.length;
    if (honest.length) raids++;
    // ...and walks off as promptly afterwards as the Cuckoo does after a swap (both: 0.1 s)
    for (const l of honest) assert.ok(l.dwell >= 0 && l.dwell < 0.3, `seed ${seed}: ${l.id} stood there ${l.dwell.toFixed(2)} s after its look`);
    assert.equal(g.list().filter((p) => p !== ck).reduce((n, p) => n + p.stats.swaps, 0), 0);
  }
  // measured: 14 honest looks in 12 raids (8 raids with at least one) against the Cuckoo's 9
  assert.ok(raids >= 6, `a loyal bot looked in the crate in only ${raids} of 12 raids`);
  assert.ok(loyal >= 10 && loyal <= 30, `${loyal} honest looks in 12 raids`);
  assert.ok(sly >= 6, `the Cuckoo went to the crate in only ${sly} of 12 raids`);
  assert.ok(loyal >= sly, `${loyal} honest looks are no cover for the Cuckoo's ${sly}`);
});

test('over a whole session its fakes turn up at the fire, and the posse has something to vote on', () => {
  const g = botGame(6, { seed: 3 });
  g.start();
  for (let i = 0; i < 45 * 3600 && !(g.phase === PHASE.ENDING && g.phaseT > 1); i++) { g.step(); g.flush(); }
  assert.equal(g.phase, PHASE.ENDING);
  assert.equal(g.botErr, undefined, g.botErr && g.botErr.stack);
  const r = g.result;
  assert.ok(r.cuckoo && r.cuckoo.swaps >= 2, `the Cuckoo made ${r.cuckoo && r.cuckoo.swaps} swaps all session`);
  assert.ok(r.eggs.fakesFound >= 1, 'no fake was ever found at a fire');
  assert.ok(g.log.some((l) => /fake eggs? found in the crate/.test(l.text)), 'and the log never mentions one');
  assert.ok(g.log.some((l) => /called a vote on/.test(l.text)), 'nobody called a vote all session');
});

test('bots take turns at the path search and come back to it: one plan a tick, and a plan is never kept for long', () => {
  const g = botGame(8, { seed: 3, debug: true });
  toRaid(g);
  const bots = g.list().filter((p) => p.bot);
  const last = new Map(), plans = new Map(bots.map((p) => [p.id, 0]));
  let most = 0, slowest = 0;
  for (let i = 0; i < 12 / DT && g.phase === PHASE.RAID && g.sub === 'sneak'; i++) {
    const t0 = performance.now();
    g.step();
    slowest = Math.max(slowest, performance.now() - t0);
    let fresh = 0;
    for (const p of bots) {
      const path = p.ai && p.ai.path;
      if (path && path !== last.get(p.id)) { fresh++; plans.set(p.id, plans.get(p.id) + 1); }
      last.set(p.id, path);
      // the timer that sends a bot back to the search has to be a number: it once was not, and no bot ever looked again
      if (p.ai && p.ai.path) assert.ok(Number.isFinite(p.ai.planT), `${p.id} will never plan again: its timer reads ${p.ai.planT}`);
    }
    most = Math.max(most, fresh);
    g.flush();
  }
  assert.equal(g.botErr, undefined, g.botErr && g.botErr.stack);
  assert.equal(most, 1, `${most} bots searched for a path in the same tick`);
  const sneaking = [...plans.values()].filter((n) => n > 0);
  assert.ok(sneaking.length >= 6, `only ${sneaking.length} of 8 bots set off across the nest`);
  assert.ok(sneaking.every((n) => n >= 3), `in twelve seconds a bot planned its way ${Math.min(...sneaking)} time(s): ${[...plans.values()].join(',')}`);
  // measured: 14 ms on the first tick of the raid, where eight plans in one tick were 25
  assert.ok(slowest < 40, `the slowest tick of the raid took ${slowest.toFixed(1)} ms`);
});

// --- sneaking ------------------------------------------------------------------------
// A bot carries an egg only across ground it judges no bird will look at before it is across.
// Everything it does in a nest rests on that judgement being true.
test('a bot reads the gang right: where it judges no bird will look for six seconds, none does', () => {
  const T = 6;
  let clear = 0, wrong = 0, watched = 0, looked = 0;
  for (const nest of puppetGame(5).world.nests) {
    if (nest.final) continue;
    const g = toRaid(puppetGame(5, { noCuckoo: true, seed: 5 }), nest.id);
    step(g, 9);
    for (let round = 0; round < 2; round++) {
      // the judgement, now, for a grid of spots across the nest floor...
      const pts = [];
      for (let x = nest.x - nest.r; x <= nest.x + nest.r; x += 4) for (let z = nest.z - nest.r; z <= nest.z + nest.r; z += 4) {
        if (Math.hypot(x - nest.x, z - nest.z) > nest.r - 1) continue;
        const pos = g.world.resolveCircle({ x, z }, 0.5);
        if (Math.hypot(pos.x - x, pos.z - z) > 0.01) continue;
        pts.push({ x, z, ok: _judgement.clearFor(g, [{ x, z, r: 0 }], T).ok, at: Infinity });
      }
      // ...and then what the birds really do: sight as Birds.perceive has it (range, cone, cover)
      for (let i = 0; i < T / DT; i++) {
        g.step(); g.flush();
        for (const b of g.birds) {
          if (b.state === BS.SLEEP) continue;
          const range = b.sightBase * g.rules.sightMul, half = b.fov / 2;
          for (const p of pts) {
            if (p.at < Infinity) continue;
            const dx = p.x - b.x, dz = p.z - b.z, d = Math.hypot(dx, dz);
            if (d >= range) continue;
            if (!(b.flying || d < 1.5 || Math.abs(angleDiff(b.head, Math.atan2(dx, dz))) < half)) continue;
            if (b.flying || !g.world.sightBlocked(b.x, b.z, p.x, p.z)) p.at = (i + 1) * DT;
          }
        }
      }
      for (const p of pts) {
        if (p.ok) { clear++; if (p.at < T) wrong++; } else { watched++; if (p.at < T) looked++; }
      }
    }
  }
  assert.ok(clear > 600, `only ${clear} spots were ever judged clear: a judgement that says no to everything is no use`);
  assert.ok(wrong <= clear * 0.005, `${wrong} of the ${clear} spots judged clear were looked at inside ${T} s`);
  assert.ok(looked >= watched * 0.6, `of ${watched} spots judged watched only ${looked} were looked at: too timid to get anything done`);
});

test('a hold that ended with nothing done wants the button up: a bot lets go, as a person has to', () => {
  // Two riders reaching for one egg in the same tick: the slower one's hold ends with nothing
  // done, and the game then ignores that button until it is released. A bot that kept it down
  // stood there, egg in hand, for the rest of the raid.
  const inp = { b: 0 };
  assert.equal(_judgement.use({ cand: { kind: 'pickup' }, hold: { done: false } }, inp, 'pickup'), true);
  assert.equal(inp.b & BTN.INTERACT, BTN.INTERACT, 'holding, as long as the hold is live');
  inp.b = 0;
  assert.equal(_judgement.use({ cand: { kind: 'pickup' }, hold: { done: true } }, inp, 'pickup'), true, 'still its business here');
  assert.equal(inp.b & BTN.INTERACT, 0, 'but the button comes up for a tick, and the next hold can begin');
  assert.equal(_judgement.use({ cand: { kind: 'deposit' }, hold: { done: false } }, inp, 'pickup'), false, 'and it never presses for something it did not mean');
  assert.equal(inp.b, 0);
});

test('a Tail bot takes two eggs in one go, and copes when somebody quicker has the second', () => {
  const g = botGame(5, { seed: 2, debug: true, noCuckoo: true });
  toRaid(g);
  Birds.clear(g); // nothing to hide from: this is about hands, not eyes
  const tail = g.list().find((p) => p.role === 'tail');
  const reaching = () => tail.carry.length === 1 && tail.hold.chain === 'pickup' && tail.hold.key.startsWith('egg') && tail.hold.t > 0.1;
  assert.ok(until(g, reaching, 150), 'the Tail bot never reached for a second egg');
  const egg = g.eggs.get(Number(tail.hold.key.slice(3)));
  assert.equal(egg.state, EGG.NEST);
  // (a third egg within reach, so that there is still something for the button to be held down on)
  const third = [...g.eggs.values()].find((e) => e.state === EGG.NEST && e !== egg && Math.hypot(e.x - tail.body.x, e.z - tail.body.z) > 6);
  third.x = tail.body.x + 0.5; third.z = tail.body.z + 0.5; third.y = g.world.heightAt(third.x, third.z) + 0.4;
  const quicker = g.list().find((p) => p !== tail && p.carry.length === 0 && p.role !== 'tail');
  assert.ok(Eggs.pickUp(g, quicker, egg), 'somebody quicker has it');
  let stuck = 0;
  for (let i = 0; i < 5 / DT; i++) { g.step(); if (tail.hold.done && (tail.inp.b & BTN.INTERACT)) stuck++; g.flush(); }
  assert.ok(stuck <= 2, `it stood holding the button on a finished hold for ${(stuck * DT).toFixed(1)} s`);
  assert.equal(g.botErr, undefined, g.botErr && g.botErr.stack);
  assert.ok(until(g, () => tail.day.banked >= 1, 120), 'and what it does have reaches the crate');
});

test('a bot Tongue waits out a bird standing by its egg rather than whip the egg from under its beak', () => {
  // The rule: a bird within a few steps of an egg that a tongue takes is startled, and looks
  // straight at the thief - who is by then holding an egg no paint can hide.
  const g = botGame(5, { seed: 4, debug: true, noCuckoo: true });
  toRaid(g);
  Birds.clear(g);
  const tongue = g.list().find((p) => p.role === 'tongue');
  assert.ok(until(g, () => tongue.ai && tongue.ai.eggId > 0, 20), 'the Tongue bot picked no egg');
  const e = g.eggs.get(tongue.ai.eggId);
  // a sentry two steps from that egg, with its back to the way the thief comes in
  const away = Math.atan2(e.x - tongue.body.x, e.z - tongue.body.z);
  const b = Birds.addBird(g, 'sentry', e.x + Math.sin(away) * 2, e.z + Math.cos(away) * 2, { yaw: away, arc: 0, sweep: 0, mode: 'post', gang: g.nest.gang });
  b.nest = g.nest;
  let lifted = -1, birdGap = 0;
  for (let i = 0; i < 100 / DT && g.sub === 'sneak'; i++) {
    g.step();
    for (const ev of g.events) if (ev.e === 'tongue' && ev.id === tongue.id && lifted < 0) { lifted = g.subT; birdGap = Math.hypot(b.x - ev.x, b.z - ev.z); }
    g.flush();
  }
  assert.equal(g.botErr, undefined, g.botErr && g.botErr.stack);
  assert.equal(events(g, 'alarm').length, 0);
  assert.equal(g.sub, 'sneak', 'nobody was caught');
  assert.ok(lifted > 0, 'and the Tongue did get an egg in the end');
  assert.ok(birdGap > 4.5, `the egg it took was ${birdGap.toFixed(1)} m from the bird: near enough to startle it`);
});

test('with nobody left to find, bots throw nobody out: not in a posse of four, and not once the Cuckoo rides with the birds', () => {
  /** The first fire. Every bot's ledger is hard on bot1, and a person calls the vote. Returns the verdict. */
  const fire = (n, opts = {}, before = () => {}) => {
    const g = botGame(n, { seed: 4, debug: true, ...opts });
    g.addPlayer({ id: 'h1', name: 'Hank', role: 'eyes' });
    g.players.get('h1').connected = true;
    toCampfire(g, { stage: 'talk' });
    assert.equal(g.sub, 'talk');
    before(g);
    step(g, 0.1); // the bots have read tonight's report; now write over what they made of it
    for (const p of g.posse()) if (p.bot && p.id !== 'bot1') p.ai.sus.set('bot1', 3);
    assert.notEqual(act(g, 'h1', 'accuse', { target: 'bot1' }), false);
    assert.equal(g.sub, 'vote');
    assert.ok(until(g, () => g.sub !== 'vote', 60), 'the vote closed');
    assert.equal(g.botErr, undefined, g.botErr && g.botErr.stack);
    return { ...g.state.verdict, team: g.players.get('bot1').team };
  };
  // five riders and nobody found yet: the ledgers decide - and a loyal rider can be wronged by them
  const five = fire(5, { forceCuckoo: 'bot4' });
  assert.deepEqual([five.out, five.was, five.yes, five.no, five.team], [1, 'loyal', 4, 1, TEAM.RANGER]);
  // four riders: there is no Cuckoo and everybody knows it. Only the rider who called it votes yes
  const four = fire(4);
  assert.deepEqual([four.out, four.yes, four.no, four.team], [0, 1, 3, TEAM.POSSE]);
  // five riders, and the Cuckoo already thrown out: the same
  const found = fire(5, { forceCuckoo: 'bot4' }, (g) => { const c = g.players.get('bot4'); c.team = TEAM.BIRD; c.swaps = 0; c.card = null; c.canSwap = false; });
  assert.deepEqual([found.out, found.yes, found.no, found.team], [0, 1, 3, TEAM.POSSE]);
});
