// Bot riders: the habits the rest of the game leans on. Whole sessions played by bots are in
// session.test.mjs; this file is about what one bot does in one place - above all the bot that
// draws the Cuckoo's card, which has to be a real saboteur without being an obvious one.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { botGame, toRaid, PHASE, DT } from '../helpers.mjs';
import * as Eggs from '../../src/sim/eggs.js';
import * as Players from '../../src/sim/players.js';
import { WITNESS_R } from '../../src/sim/cuckoo.js';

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
