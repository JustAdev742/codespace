// Whole sessions, first morning to last flight, played by the bots. Every tick of every session
// is checked: each egg in exactly one place, every phase change one the game allows, every
// snapshot fit to send. Then the things only a whole session can show: that the same seed plays
// out the same way, that a second session starts as clean as the first, and that a rider who is
// absent, idle or coming and going never stops the posse from finishing.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Game } from '../../src/sim/Game.js';
import { installBots } from '../../src/sim/bots.js';
import { checkEggs, dbg, act, step, until, input, place, puppetGame, toRaid, P, PHASE, EGG, DT } from '../helpers.mjs';
import { TEAM, DAYS, CUCKOO_MIN_PLAYERS, SNAP_EVERY, BTN } from '../../src/shared/constants.js';
import { BASE_RULES, CLEAN_BONUS } from '../../src/shared/rules.js';
import * as Eggs from '../../src/sim/eggs.js';

/** Every phase change the game is allowed to make. */
const NEXT = {
  [PHASE.LOBBY]: [PHASE.INTRO],
  [PHASE.INTRO]: [PHASE.TRAIL],
  [PHASE.TRAIL]: [PHASE.RAID, PHASE.BOSS],
  [PHASE.RAID]: [PHASE.SHOWDOWN, PHASE.CAMPFIRE],
  [PHASE.SHOWDOWN]: [PHASE.CAMPFIRE],
  [PHASE.CAMPFIRE]: [PHASE.TRAIL, PHASE.ENDING],
  [PHASE.BOSS]: [PHASE.GETAWAY, PHASE.ENDING],
  [PHASE.GETAWAY]: [PHASE.ENDING],
  [PHASE.ENDING]: [PHASE.LOBBY],
};
const ENDINGS = ['posse:golden-out', 'cuckoo:golden-broken', 'birds:golden-broken', 'cuckoo:crate-empty', 'birds:crate-empty', 'cuckoo:grounded', 'birds:grounded'];

/** No NaN and no Infinity anywhere in something about to be sent. */
function finite(v, path = 'snapshot') {
  if (typeof v === 'number') { if (!Number.isFinite(v)) throw new Error(`${path} is ${v}`); return; }
  if (v === null || typeof v !== 'object') return;
  if (Array.isArray(v)) { for (let i = 0; i < v.length; i++) finite(v[i], `${path}[${i}]`); return; }
  for (const k of Object.keys(v)) finite(v[k], `${path}.${k}`);
}

/**
 * Step a started game until the session ends (or `capMin` minutes of game time pass), doing what
 * a room does - a snapshot for every rider every third tick - and checking everything on the way.
 */
function play(g, { capMin = 60, each } = {}) {
  const seen = { phases: [[g.day, g.phase]], subs: new Set(), ticks: 0, stepMs: 0, maxStepMs: 0, snaps: 0, bytes: 0, maxBytes: 0, events: {}, trace: [] };
  let phase = g.phase, day = g.day;
  const cap = capMin * 60 / DT;
  while (g.phase !== PHASE.ENDING && seen.ticks < cap) {
    const t0 = performance.now();
    g.step();
    const ms = performance.now() - t0;
    seen.stepMs += ms; if (ms > seen.maxStepMs) seen.maxStepMs = ms;
    seen.ticks++;
    checkEggs(g);
    if (g.phase !== phase) {
      assert.ok(NEXT[phase].includes(g.phase), `the game went from ${phase} to ${g.phase} on day ${g.day}`);
      if (g.phase === PHASE.RAID) assert.ok(g.day < DAYS, 'an ordinary nest on the last day');
      if (g.phase === PHASE.BOSS || g.phase === PHASE.GETAWAY) assert.equal(g.day, DAYS, 'the Roost before the last day');
      if (phase === PHASE.CAMPFIRE && g.phase === PHASE.TRAIL) assert.equal(g.day, day + 1, 'a night at the fire is one day');
      else assert.equal(g.day, day, 'the day only turns at the fire');
      phase = g.phase; day = g.day;
      seen.phases.push([g.day, g.phase]);
    }
    seen.subs.add(`${g.phase}/${g.sub}`);
    if (g.tick % SNAP_EVERY === 0 || g.syncAll) {
      const weigh = g.order[seen.snaps % g.order.length]; // a different rider's snapshot is inspected each time
      for (const id of g.order) {
        const snap = g.snapshot(id);
        if (id !== weigh) continue;
        finite(snap);
        const n = JSON.stringify(snap).length;
        seen.bytes += n; if (n > seen.maxBytes) seen.maxBytes = n;
      }
      seen.snaps++;
      for (const e of g.events) seen.events[e.e] = (seen.events[e.e] || 0) + 1;
      g.flush();
    }
    if (seen.ticks % 600 === 0) {
      // a fingerprint of the world every ten seconds: where everybody is, and the state of every egg
      let s = `${g.phase}/${g.sub}|`;
      for (const p of g.list()) s += `${p.body.x.toFixed(3)},${p.body.z.toFixed(3)},${Math.round(p.hp)};`;
      for (const e of g.eggs.values()) s += `${e.id}:${e.state}:${e.hp};`;
      seen.trace.push(s + g.buggy.s.p.map((v) => v.toFixed(3)).join(',') + `|${g.birds.length}`);
    }
    if (each) each(g, seen);
  }
  return seen;
}
/** A game of `n`, every saddle a bot. */
function bots(n, seed, opts = {}) {
  const g = new Game({ seed, debug: false, fillBots: true, minPlayers: n, ...opts });
  installBots(g);
  return g;
}
/**
 * A game of `n` people (not bots) whose hands are moved for them: to the game they are humans in
 * every way - they hold seats, count for votes and for "is everybody ready" - but the bot brain
 * plays them, so a whole session can be run with the code paths that only people reach.
 */
function people(n, seed, opts = {}) {
  const g = new Game({ seed, debug: true, fillBots: false, minPlayers: 4, ...opts });
  installBots(g);
  for (let i = 1; i <= n; i++) g.addPlayer({ id: `u${i}`, name: `U${i}` });
  return g;
}
const possess = (g) => { for (const p of g.list()) if (!p.bot) p.autopilot = true; };

/** What every finished session must be able to say for itself. */
function verdict(g, n, seen) {
  assert.equal(g.phase, PHASE.ENDING, `the session did not end within the cap (${(g.time / 60).toFixed(1)} min, ${g.phase}/${g.sub}, day ${g.day})`);
  assert.equal(g.botErr, undefined, g.botErr && g.botErr.stack);
  const r = g.result;
  assert.ok(r && ENDINGS.includes(`${r.winner}:${r.reason}`), `an ending the game knows: ${r && r.winner}:${r && r.reason}`);
  assert.ok(r.title && r.text, 'with words for the results screen');
  // nobody was ever removed, and the roles are what the player count says
  assert.equal(g.players.size, n);
  assert.deepEqual(r.players.map((p) => p.id), g.order);
  const cuckoos = g.list().filter((p) => p.cuckoo);
  assert.equal(cuckoos.length, n >= CUCKOO_MIN_PLAYERS ? 1 : 0);
  if (cuckoos.length) assert.deepEqual([r.cuckoo.id, r.cuckoo.out], [cuckoos[0].id, cuckoos[0].team === TEAM.BIRD]);
  else { assert.equal(r.cuckoo, null); assert.notEqual(r.winner, 'cuckoo', 'nobody wins as a Cuckoo that was never dealt'); }
  for (const p of g.list()) {
    assert.ok([TEAM.POSSE, TEAM.RANGER, TEAM.BIRD].includes(p.team));
    if (p.team === TEAM.BIRD) assert.ok(p.cuckoo, 'only a Cuckoo found out rides with the gang');
    if (p.team === TEAM.RANGER) assert.ok(!p.cuckoo, 'only a loyal rider is ever a Lone Ranger');
  }
  // the ending agrees with the eggs
  const golden = [...g.eggs.values()].find((e) => e.kind === 1);
  if (r.winner === 'posse') {
    assert.equal(g.day, DAYS);
    assert.ok(golden && golden.state === EGG.DELIVERED && golden.hp >= 1, 'the Golden Egg left the valley in one piece');
    assert.equal(r.eggs.golden, golden.hp);
    assert.ok(r.stars >= 1 && r.stars <= 3);
    assert.deepEqual(seen.phases.map((x) => x[1]).filter((x) => x === PHASE.BOSS || x === PHASE.GETAWAY), [PHASE.BOSS, PHASE.GETAWAY]);
  } else {
    assert.equal(r.stars, 0);
    if (r.reason === 'golden-broken') assert.ok(golden && golden.state === EGG.SMASHED);
    if (r.reason === 'crate-empty') assert.equal(g.crate.count, 0);
  }
  assert.equal(r.score, (r.winner === 'posse' ? 100 : 0) + r.eggs.good * 10 + r.eggs.cracked * 5 + [0, 10, 25, 50][r.eggs.golden] + r.cleanRaids * CLEAN_BONUS, 'the score is the sum of its parts');
  // the days it took are all there, in order
  const days = seen.phases.filter((x) => x[1] === PHASE.TRAIL).map((x) => x[0]);
  assert.deepEqual(days, Array.from({ length: g.day }, (_, i) => i + 1));
  for (let d = 1; d < g.day; d++) assert.ok(seen.phases.some((x) => x[0] === d && x[1] === PHASE.RAID) && seen.phases.some((x) => x[0] === d && x[1] === PHASE.CAMPFIRE), `day ${d} had its raid and its fire`);
  const mins = g.time / 60;
  assert.ok(mins > 6 && mins < 50, `a session is an evening, not a blink and not a night: ${mins.toFixed(1)} min`);
  return r;
}
/** What the wire and the clock cost, for the testing record. */
const cost = (seen) => `${(seen.stepMs / seen.ticks).toFixed(3)} ms a tick (worst ${seen.maxStepMs.toFixed(1)}), snapshots ${Math.round(seen.bytes / seen.snaps)} bytes (largest ${seen.maxBytes})`;

// --- whole sessions ------------------------------------------------------------------------
const played = new Map(); // `${n}:${seed}` -> trace, for the determinism test below
for (const [n, seed] of [[4, 1], [5, 2], [6, 3], [8, 4]]) {
  test(`${n} riders, seed ${seed}: three days from the first morning to an ending, and nothing out of place on the way`, (t) => {
    const g = bots(n, seed);
    assert.equal(g.start(), true);
    const seen = play(g);
    const r = verdict(g, n, seen);
    played.set(`${n}:${seed}`, { trace: seen.trace, result: `${r.winner}:${r.reason}:${r.score}`, ticks: seen.ticks });
    // every snapshot was fit to send, and small enough to send twenty times a second to eight people
    assert.ok(seen.bytes / seen.snaps < 3500 && seen.maxBytes < 9000, cost(seen));
    assert.ok(seen.stepMs / seen.ticks < 4, `a tick has 16.7 ms to spend: ${cost(seen)}`);
    assert.ok(seen.subs.has('trail/plan') && seen.subs.has('trail/travel') && seen.subs.has('raid/sneak') && seen.subs.has('campfire/poll'));
    t.diagnostic(`${(g.time / 60).toFixed(1)} min, ${r.winner}/${r.reason}, score ${r.score}; ${cost(seen)}`);
  });
}

test('the same seed plays out the same way, to the last decimal: every rider, every egg, every ten seconds', () => {
  const first = played.get('5:2') || (() => { const g = bots(5, 2); g.start(); const s = play(g); return { trace: s.trace, result: `${g.result.winner}:${g.result.reason}:${g.result.score}`, ticks: s.ticks }; })();
  // the second run builds no snapshots at all: looking at the world must not change it
  const g = bots(5, 2);
  g.start();
  const trace = [];
  let ticks = 0;
  while (g.phase !== PHASE.ENDING && ticks < 60 * 3600) {
    g.step(); ticks++;
    if (ticks % SNAP_EVERY === 0) g.flush();
    if (ticks % 600 === 0) {
      let s = `${g.phase}/${g.sub}|`;
      for (const p of g.list()) s += `${p.body.x.toFixed(3)},${p.body.z.toFixed(3)},${Math.round(p.hp)};`;
      for (const e of g.eggs.values()) s += `${e.id}:${e.state}:${e.hp};`;
      trace.push(s + g.buggy.s.p.map((v) => v.toFixed(3)).join(',') + `|${g.birds.length}`);
    }
  }
  assert.equal(ticks, first.ticks, 'to the tick');
  assert.equal(`${g.result.winner}:${g.result.reason}:${g.result.score}`, first.result);
  for (let i = 0; i < first.trace.length; i++) assert.equal(trace[i], first.trace[i], `the two runs part company ${i * 10} s in`);
  // and a different seed is a different evening
  const other = played.get('6:3');
  if (other) assert.notEqual(other.trace[30], first.trace[30]);
});

// --- one session after another ---------------------------------------------------------------
const flat = (k, v) => (v instanceof Set ? [...v] : v instanceof Map ? [...v] : typeof v === 'function' ? undefined : v);
/** Everything about a game that a new session should have made new. */
function slate(g) {
  const skip = new Set(['world', 'rng', 'slyRng', 'opts', 'players', 'eggs', 'vehicles', 'events', 'interactors', '_publicCache', 'botThink', 'eggDirty', // (both dice roll on)
    'tick', 'time', 'sdt', 'nextBirdId', 'nextProjId', 'seed', // clocks and counters run on, by design
    'botMap']); // the bots' map of the last nest: a cache, rebuilt when the nest changes
  const out = { game: {}, players: {}, eggs: [], vehicles: [] };
  for (const k of Object.keys(g)) if (!skip.has(k) && g[k] !== null && g[k] !== undefined && typeof g[k] !== 'function') out.game[k] = JSON.parse(JSON.stringify(g[k], flat));
  for (const p of g.list()) { const q = JSON.parse(JSON.stringify(p, flat)); delete q.skew; out.players[p.id] = q; } // which way the Cuckoo's paint is off is drawn afresh
  for (const e of g.eggs.values()) { const q = JSON.parse(JSON.stringify(e, flat)); delete q.born; out.eggs.push(q); }
  for (const v of g.vehicles) out.vehicles.push(JSON.parse(JSON.stringify({ id: v.id, kind: v.kind, s: v.s, seats: v.seats }, flat)));
  return out;
}
/** Into the first morning, with a few ticks for everything computed per tick to settle. */
const settle = (g) => { dbg(g, 'skip'); step(g, 5 * DT); g.flush(); return g; };

test('a second session starts as clean as the first: no paint, no bruise, no vote, no rule and no nest follows the posse into it', () => {
  const opts = { forceCuckoo: 'u2', endingTime: 1 };
  const fresh = people(6, 9, opts);
  fresh.start();
  const want = slate(settle(fresh));
  // a first session that leaves its mark on everything: a loyal rider thrown out, the Cuckoo found out,
  // rules voted in, eggs cracked, the boss fought
  const g = people(6, 9, opts);
  g.start();
  possess(g);
  const thrown = new Set();
  const seen = play(g, { each: (gm) => {
    if (gm.phase !== PHASE.CAMPFIRE || gm.sub !== 'talk' || thrown.has(gm.day)) return;
    thrown.add(gm.day);
    dbg(gm, 'out', { id: gm.day === 1 ? 'u3' : 'u2' });
  } });
  verdict(g, 6, seen);
  assert.deepEqual([g.players.get('u3').team, g.players.get('u2').team], [TEAM.RANGER, TEAM.BIRD], 'the first session really did throw two riders out');
  assert.ok(g.modifiers.length > 0 || g.usedPolls.length > 0);
  // the result is held on screen, then everybody who is still here is in the lobby
  assert.ok(until(g, () => g.phase === PHASE.LOBBY, 5));
  assert.deepEqual(g.list().map((p) => [p.id, p.team, p.cuckoo, p.ready]), [1, 2, 3, 4, 5, 6].map((i) => [`u${i}`, TEAM.POSSE, false, false]));
  assert.ok(g.result, 'the lobby still knows how the last ride ended');
  assert.equal(g.birds.length + g.projectiles.length, 0);
  for (const p of g.list()) p.autopilot = false;
  // again
  assert.equal(g.start(), true);
  assert.deepEqual([g.day, g.result, g.nest, g.visited, g.modifiers, g.usedPolls, g.log, g.crate.count, g.eggs.size], [1, null, null, [], [], [], [], BASE_RULES.startEggs, BASE_RULES.startEggs]);
  assert.deepEqual(slate(settle(g)), want, 'everything a new game has, a second session has - and nothing else');
  // and it is a session like any other
  possess(g);
  const again = play(g);
  verdict(g, 6, again);
});

test('the bots the host invited ride a second session as well as the first; the ones that filled saddles go home', () => {
  // five invited bots: a posse big enough for a Cuckoo, and nobody but bots to carry anything over
  const g = new Game({ seed: 21, debug: true, fillBots: true, minPlayers: 4, endingTime: 1 });
  installBots(g);
  for (let i = 1; i <= 5; i++) g.addPlayer({ id: `bot${i}`, name: `B${i}`, bot: true });
  g.start();
  dbg(g, 'cuckoo', { id: 'bot2' });
  const thrown = new Set();
  const first = play(g, { each: (gm) => {
    // leave marks on the bots themselves: a loyal one thrown out, then the Cuckoo found out
    if (gm.phase !== PHASE.CAMPFIRE || gm.sub !== 'talk' || thrown.has(gm.day)) return;
    thrown.add(gm.day);
    dbg(gm, 'out', { id: gm.day === 1 ? 'bot3' : 'bot2' });
  } });
  verdict(g, 5, first);
  assert.deepEqual([g.players.get('bot3').team, g.players.get('bot2').team], [TEAM.RANGER, TEAM.BIRD], 'the first session threw two of them out');
  assert.ok(until(g, () => g.phase === PHASE.LOBBY, 5));
  assert.deepEqual(g.list().map((p) => [p.id, p.bot, p.team, p.cuckoo, p.ready]), [1, 2, 3, 4, 5].map((i) => [`bot${i}`, true, TEAM.POSSE, false, true]),
    'the same five are in the lobby, back in the posse, nobody the Cuckoo, all ready');
  assert.equal(g.start(), true);
  assert.deepEqual([g.day, g.players.size, g.list().filter((p) => p.cuckoo).length], [1, 5, 1], 'five riders again, so a Cuckoo again');
  for (const p of g.list()) assert.equal(p.ai, null, `${p.id} starts the second ride with the brain it ended the first with`);
  const again = play(g);
  verdict(g, 5, again);
  // and a posse of nothing but fill-ins leaves nobody behind
  const f = bots(4, 21, { endingTime: 1, debug: true });
  f.start();
  dbg(f, 'day', { n: 3 });
  for (let i = 0; i < 6 && f.phase !== PHASE.GETAWAY; i++) { dbg(f, 'skip'); step(f, 7); }
  assert.equal(f.phase, PHASE.GETAWAY);
  dbg(f, 'skip');
  assert.ok(until(f, () => f.phase === PHASE.LOBBY, 5));
  assert.equal(f.players.size, 0, 'the fill-ins went home');
});

test('"ride again": the result stays up until everyone who is still here has had enough of it', () => {
  const g = people(5, 4, { endingTime: 600 });
  g.addPlayer({ id: 'bot9', name: 'Dusty', bot: true }); // one the host invited
  g.addPlayer({ id: 'bot8', name: 'Hank', bot: true, fill: true }); // one that only filled a saddle
  g.start();
  dbg(g, 'day', { n: 3 });
  for (let i = 0; i < 6 && g.phase !== PHASE.GETAWAY; i++) { dbg(g, 'skip'); step(g, 7); }
  assert.equal(g.phase, PHASE.GETAWAY);
  dbg(g, 'skip');
  step(g, 0.1);
  assert.equal(g.phase, PHASE.ENDING);
  g.setConnected('u5', false);
  step(g, 30);
  assert.equal(g.phase, PHASE.ENDING, 'nobody is hurried off the results');
  for (const id of ['u1', 'u2', 'u3']) assert.equal(act(g, id, 'again'), true);
  assert.equal(g.phase, PHASE.ENDING, 'three of the four who are here have said so');
  assert.equal(act(g, 'u5', 'again'), true, 'the one who is away may say it too; it changes nothing');
  act(g, 'u4', 'again');
  assert.equal(g.phase, PHASE.LOBBY, 'the fourth says so: back to the lobby, without waiting for the bots or the empty chair');
  assert.deepEqual(g.list().map((p) => [p.id, p.ready]), [['u1', false], ['u2', false], ['u3', false], ['u4', false], ['bot9', true]],
    'the empty chair is cleared and the bot that filled a saddle has gone home; the one the host invited is still here, and ready');
  assert.equal(act(g, 'u1', 'again'), false, 'and in the lobby there is nothing to ride again from');
});

// --- riders who are not all there ------------------------------------------------------------
test('one rider who never touches a key does not hold the posse up: the bots take the wheel and the session ends', () => {
  const g = bots(5, 1);
  g.addPlayer({ id: 'afk', name: 'Afk' }); // connected, not a bot, and not on autopilot: simply not playing
  g.start();
  const marks = [];
  let was = '';
  const seen = play(g, { each: (gm) => { const k = `${gm.phase}/${gm.sub}`; if (k !== was) { was = k; marks.push([k, gm.time]); } } });
  verdict(g, 5, seen);
  assert.equal(seen.events.nightfall || 0, 0, 'no trail ran on until dark');
  const trails = marks.map(([k, t], i) => (k === 'trail/travel' ? (marks[i + 1][1] - t) / 60 : null)).filter((x) => x !== null);
  assert.equal(trails.length, 3);
  for (const m of trails) assert.ok(m < 6, `a trail the bots drove took ${m.toFixed(1)} min`);
  assert.ok(g.time / 60 < 36, `the session took ${(g.time / 60).toFixed(1)} min`);
  const afk = g.players.get('afk');
  assert.ok(afk.stats.drove === 0 && afk.team === TEAM.POSSE, 'and the idle rider was carried along, not thrown out by the game');
});

test('riders dropping out and coming back all evening: the session still ends, with every egg accounted for', () => {
  const g = people(6, 5);
  g.start();
  possess(g);
  let flips = 0;
  const away = new Set();
  const seen = play(g, { each: (gm, s) => {
    if (s.ticks % 240 !== 0) return; // every four seconds somebody's connection changes its mind
    const id = `u${1 + ((s.ticks / 240) * 5) % 6}`;
    if (away.has(id)) { away.delete(id); gm.setConnected(id, true); gm.players.get(id).autopilot = true; } else if (away.size < 4) { away.add(id); gm.setConnected(id, false); }
    flips++;
    const p = gm.players.get(id);
    assert.equal(p.autopilot, true);
    assert.equal(p.connected, !away.has(id));
  } });
  verdict(g, 6, seen);
  assert.ok(flips > 150, `${flips} disconnections and returns`);
  // with everybody gone at the end, the result is not held for people who cannot see it
  for (const p of g.list()) g.setConnected(p.id, false);
  g.opts.endingTime = 600;
  assert.equal(act(g, 'u1', 'again'), true);
  assert.equal(g.phase, PHASE.LOBBY);
  assert.equal(g.players.size, 0, 'and an empty lobby is an empty lobby');
});

// --- two hands, one egg ----------------------------------------------------------------------
test('two riders reach for the same egg on the same tick: one has it, the other has nothing, and the books still balance', () => {
  const g = toRaid(puppetGame(5, { forceCuckoo: 'p5' }));
  g.birds.length = 0;
  // one egg left in the clutch, a rider either side of it
  const egg = [...g.eggs.values()].find((e) => e.state === EGG.NEST);
  for (const e of [...g.eggs.values()]) if (e.state === EGG.NEST && e !== egg) Eggs.removeEgg(g, e);
  const [x, , z] = Eggs.eggPos(g, egg);
  const a = P(g, 1), b = P(g, 3);
  place(g, a, x - 0.9, z, Math.PI / 2);
  place(g, b, x + 0.9, z, -Math.PI / 2);
  step(g, 0.2);
  assert.deepEqual([a.prompt.slice(0, 2), b.prompt.slice(0, 2)], [['pickup', egg.id], ['pickup', egg.id]], 'both are offered the same egg');
  input(a, { b: BTN.INTERACT }); input(b, { b: BTN.INTERACT });
  const before = g.events.length;
  assert.ok(until(g, () => egg.state !== EGG.NEST, 3));
  step(g, 0.6);
  checkEggs(g);
  assert.equal(egg.state, EGG.CARRIED);
  const holders = [a, b].filter((p) => p.carry.includes(egg.id));
  assert.equal(holders.length, 1, 'exactly one pair of hands');
  assert.equal(egg.holder, holders[0].id);
  assert.equal(g.events.slice(before).filter((e) => e.e === 'pickup').length, 1, 'and one pick-up was announced, not two');
  const other = holders[0] === a ? b : a;
  assert.equal(other.carry.length, 0);
  assert.equal(other.stats.carried, 0, 'the one who missed is not credited with a carry');
  assert.equal(Eggs.pickUp(g, other, egg), false, 'and an egg in somebody\'s hands cannot be picked up out of them, whatever asks');
  assert.deepEqual([egg.holder, other.carry.length], [holders[0].id, 0]);
  input(a, {}); input(b, {});
  step(g, 0.3);
  checkEggs(g);
  // and the same for an egg lying on the ground between them
  Eggs.setDown(g, holders[0]);
  step(g, 0.6);
  assert.equal(egg.state, EGG.LOOSE);
  place(g, a, egg.x - 0.8, egg.z, Math.PI / 2);
  place(g, b, egg.x + 0.8, egg.z, -Math.PI / 2);
  step(g, 0.2);
  assert.deepEqual([a.prompt.slice(0, 2), b.prompt.slice(0, 2)], [['pickup', egg.id], ['pickup', egg.id]]);
  const hp = egg.hp;
  input(a, { b: BTN.INTERACT }); input(b, { b: BTN.INTERACT });
  assert.ok(until(g, () => egg.state === EGG.CARRIED, 3));
  step(g, 0.2);
  checkEggs(g);
  assert.equal([a, b].filter((p) => p.carry.includes(egg.id)).length, 1);
  assert.equal(egg.hp, hp, 'being fought over does not crack it');
});
