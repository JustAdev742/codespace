// The campfire: the crate is counted where everyone can see, anyone may call a vote, and a
// would-you-rather bends tomorrow's rules. Nobody ever leaves the game.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { puppetGame, toTrail, toRaid, toShowdown, toCampfire, finishCampfire, P, step, until, events, input, act, dbg, place, standAtCrate, standOff, checkEggs, PHASE, EGG } from '../helpers.mjs';
import * as Eggs from '../../src/sim/eggs.js';
import * as Cuckoo from '../../src/sim/cuckoo.js';
import { MIN_POSSE } from '../../src/sim/phases/campfire.js';
import { BTN, TEAM, DAYS, MOUNT, CAUSE } from '../../src/shared/constants.js';
import { POLLS, BASE_RULES, HEAT, CLEAN_BONUS, pollById, applyModifiers } from '../../src/shared/rules.js';
import { buggyYaw } from '../../src/shared/physics/buggy.js';

/** A poll's side as the modifier the fire would have voted in. */
const mod = (id, side) => { const o = pollById(id)[side]; return { poll: id, side, label: o.label, detail: o.detail, effects: o.effects }; };
/** The morning of day `n` with these modifiers in force, as if last night's fire had chosen them. */
function morning(g, n, mods) { toTrail(g); g.modifiers = mods; dbg(g, 'day', { n }); return g; }
/** The Cuckoo, alone at the tailgate, trades one egg for a painted stone. */
function swapOne(g, ck) {
  for (const p of g.list()) if (p !== ck) standOff(g, p, 20 + g.order.indexOf(p.id) * 2);
  standAtCrate(g, ck);
  step(g, 0.2);
  input(ck, { b: BTN.SWAP }); step(g, Eggs.INSPECT_TIME + 0.2); input(ck, {}); step(g, 0.1);
}
/** Hands up: these riders vote yes, those vote no, and the fire counts. */
function castVotes(g, yes, no = []) {
  for (const id of yes) assert.equal(act(g, id, 'vote', { yes: 1 }), true);
  for (const id of no) assert.equal(act(g, id, 'vote', { yes: 0 }), true);
  assert.ok(until(g, () => g.sub === 'verdict', 30), 'the vote should resolve');
  return g.state.verdict;
}

// --- counting the crate --------------------------------------------------------------
test('the fire counts the crate: sound eggs, cracked eggs and painted stones - and the stones burn', () => {
  const g = toTrail(puppetGame(6, { forceCuckoo: 'p1' }));
  const ck = P(g, 1);
  swapOne(g, ck);
  const stone = Eggs.crateEggs(g).find((e) => e.fake);
  assert.ok(stone, 'the Cuckoo swapped one on the trail');
  // an honest look by somebody else, for the record of the day
  standOff(g, ck, 30); standAtCrate(g, P(g, 3)); step(g, 0.2);
  input(P(g, 3), { b: BTN.INTERACT }); step(g, Eggs.INSPECT_TIME + 0.2); input(P(g, 3), {});
  toRaid(g);
  dbg(g, 'bank', { n: 4 });
  Eggs.damageEgg(g, Eggs.crateEggs(g).find((e) => !e.fake), 1, CAUSE.JOLT);
  const before = g.crate.count;
  assert.equal(before, BASE_RULES.startEggs + 4);
  toCampfire(g, { banked: 0, stage: 'tally' });
  checkEggs(g);

  const t = g.state.tally;
  assert.equal(t.eggs.length, before, 'every egg in the crate is counted out, one by one');
  assert.deepEqual([t.good, t.cracked, t.fake], [before - 2, 1, 1]);
  assert.deepEqual(t.eggs.find((x) => x[0] === stone.id), [stone.id, 2], 'the painted stone is shown for what it is');
  assert.equal(t.eggs.filter((x) => x[1] === 1).length, 1);
  // the day's record sits beside it: who carried, who looked in the crate, who drove
  const rep = g.state.report;
  assert.equal(rep.start, BASE_RULES.startEggs, 'what the crate held at dawn');
  assert.equal(rep.haul, 4);
  assert.equal(rep.rows.length, 6);
  const row = (id) => rep.rows.find((r) => r[0] === id);
  assert.equal(row('p1')[7], 1, 'the swap is on the record as one look in the crate...');
  assert.equal(row('p3')[7], 1, '...exactly as an honest look is');
  assert.equal(row('p2')[7], 0);

  assert.ok(until(g, () => g.sub === 'talk', 60));
  assert.equal(g.eggs.has(stone.id), false, 'the stone goes on the fire');
  assert.equal(g.crate.count, before - 1);
  assert.equal(g.priv.fakesFound, 1);
  assert.ok(g.log.some((l) => l.kind === 'egg' && /1 fake egg found/.test(l.text)));
  checkEggs(g);
});

test('an empty crate at the fire ends it: the Cuckoo wins, or the gangs do when there is no Cuckoo', () => {
  for (const n of [6, 4]) {
    const g = toRaid(puppetGame(n, n >= 5 ? { forceCuckoo: 'p2' } : {}));
    // every egg left in the crate is a painted stone: the fire burns them and there is nothing left
    for (const e of Eggs.crateEggs(g)) e.fake = true;
    toCampfire(g, { banked: 0, stage: 'tally' });
    assert.ok(until(g, () => g.phase === PHASE.ENDING, 60));
    assert.equal(g.crate.count, 0);
    assert.equal(g.result.reason, 'crate-empty');
    assert.equal(g.result.winner, n >= 5 ? 'cuckoo' : 'birds');
    assert.equal(g.result.eggs.fakesFound, BASE_RULES.startEggs);
    if (n >= 5) assert.deepEqual([g.result.cuckoo.id, g.result.cuckoo.out], ['p2', false], 'and only now is the Cuckoo named');
    else assert.equal(g.result.cuckoo, null);
    assert.equal(g.result.stars, 0);
  }
});

// --- throwing somebody out ------------------------------------------------------------
test('anyone riding with the posse may call a vote, once a night, on anybody but themselves', () => {
  const g = toCampfire(puppetGame(6, { forceCuckoo: 'p2' }));
  assert.equal(g.sub, 'talk');
  assert.equal(g.state.votesLeft, 1);
  assert.equal(act(g, 'p1', 'accuse', { target: 'p1' }), false, 'not yourself');
  assert.equal(act(g, 'p1', 'accuse', { target: 'nobody' }), false, 'not a stranger');
  assert.equal(act(g, 'p1', 'vote', { yes: 1 }), false, 'no hands before a vote is called');
  assert.equal(act(g, 'p1', 'accuse', { target: 'p3' }), true);
  assert.equal(g.sub, 'vote');
  assert.deepEqual(g.state.vote, { target: 'p3', by: 'p1', votes: { p1: 1 } }, 'the caller\'s hand is up');
  const ev = events(g, 'accuse')[0];
  assert.deepEqual([ev.by, ev.target, ev._to], ['p1', 'p3', undefined], 'and everybody sees who called it on whom');
  assert.equal(act(g, 'p4', 'accuse', { target: 'p5' }), false, 'one vote at a time');
  // hands go up in the open, and can come down again
  act(g, 'p4', 'vote', { yes: 1 });
  act(g, 'p4', 'vote', { yes: 0 });
  assert.equal(g.state.vote.votes.p4, 0);
  assert.equal(events(g, 'voteCast').filter((e) => e.id === 'p4' && e._to === undefined).length, 2);
  const v = castVotes(g, ['p5'], ['p2', 'p3', 'p6']);
  assert.deepEqual(v, { target: 'p3', out: 0, was: '', yes: 2, no: 4 });
  assert.equal(P(g, 3).team, TEAM.POSSE);
  assert.equal(g.state.votesLeft, 0);
  // one vote a night: the fire moves on to the poll
  assert.ok(until(g, () => g.sub === 'poll', 20));
  assert.equal(act(g, 'p4', 'accuse', { target: 'p5' }), false);
});

test('a vote needs more hands for than against, and at least two for', () => {
  const run = (yes, no) => {
    const g = toCampfire(puppetGame(6, { forceCuckoo: 'p2' }));
    act(g, 'p1', 'accuse', { target: 'p3' });
    for (const id of yes) act(g, id, 'vote', { yes: 1 });
    for (const id of no) act(g, id, 'vote', { yes: 0 });
    const t0 = g.time;
    assert.ok(until(g, () => g.sub === 'verdict', BASE_RULES.voteTime + 2));
    return { v: g.state.verdict, secs: g.time - t0, g };
  };
  // the caller alone: nobody else lifts a hand, and the vote runs out its clock
  const lone = run([], []);
  assert.deepEqual([lone.v.out, lone.v.yes, lone.v.no], [0, 1, 0]);
  assert.ok(Math.abs(lone.secs - BASE_RULES.voteTime) < 0.5, 'an unanswered vote waits its full time');
  // a tie fails
  const tie = run(['p4', 'p5'], ['p2', 'p3', 'p6']);
  assert.deepEqual([tie.v.out, tie.v.yes, tie.v.no], [0, 3, 3]);
  assert.ok(tie.secs < 3, 'once every hand is counted there is nothing to wait for');
  // two for, none against carries it
  const two = run(['p4'], []);
  assert.deepEqual([two.v.out, two.v.yes, two.v.no], [1, 2, 0]);
  assert.equal(P(two.g, 3).team, TEAM.RANGER);
});

test('vote the Cuckoo out and it sheds the suit: it rides with the gang from then on, and is still in the game', () => {
  const g = toCampfire(puppetGame(6, { forceCuckoo: 'p2' }));
  const ck = P(g, 2);
  act(g, 'p1', 'accuse', { target: 'p2' });
  const v = castVotes(g, ['p3', 'p4', 'p5'], ['p2', 'p6']);
  assert.deepEqual(v, { target: 'p2', out: 1, was: 'cuckoo', yes: 4, no: 2 });
  assert.deepEqual(events(g, 'verdict')[0]._to, undefined, 'the whole fire learns what it was');
  assert.equal(ck.team, TEAM.BIRD);
  assert.equal(g.players.has('p2'), true, 'nobody leaves the game');
  assert.deepEqual([ck.swaps, ck.card, ck.canSwap], [0, null, false], 'its sleight of hand is gone with the suit');
  assert.equal(Cuckoo.hidden(g), null);
  assert.equal(Cuckoo.findCuckoo(g), ck);
  assert.equal(g.roster().find((r) => r.id === 'p2').team, TEAM.BIRD, 'the roster says where it stands now');
  assert.equal(g.posse().length, 5);

  // it has no say at this fire any more
  assert.ok(until(g, () => g.sub === 'poll', 20));
  assert.equal(act(g, 'p2', 'poll', { side: 'a' }), false);
  const res = finishCampfire(g, 'a');
  assert.equal(res.a, 5);
  assert.equal(events(g, 'card').length, 0, 'and no card to win');

  // next day it starts the raid among the birds, with a turncoat's tricks and none of the Cuckoo's
  assert.equal(g.day, 2);
  assert.equal(ck.swaps, 0, 'no new swap in the morning');
  toRaid(g);
  assert.ok(Math.hypot(ck.body.x - g.nest.hoard.x, ck.body.z - g.nest.hoard.z) < 6, 'it wakes up where the gang keeps its eggs');
  assert.equal(act(g, 'p2', 'whistle'), false);
  assert.equal(act(g, 'p2', 'leave', { on: true }), false, 'it is not one of the riders the posse waits for');
  assert.equal(g.snapshot('p2').me.b.length > 0, true, 'it still has a body to play');
  // and at the next fire it cannot accuse, vote or be accused
  toCampfire(g);
  assert.equal(act(g, 'p2', 'accuse', { target: 'p1' }), false);
  assert.equal(act(g, 'p1', 'accuse', { target: 'p2' }), false, 'there is nobody left to throw out twice');
});

test('vote out a loyal rider and they ride on alone: the Lone Ranger, out of the crate and out of the votes', () => {
  const g = toCampfire(puppetGame(6, { forceCuckoo: 'p2' }));
  const ranger = P(g, 4), ck = P(g, 2);
  act(g, 'p1', 'accuse', { target: 'p4' });
  const v = castVotes(g, ['p2', 'p3', 'p5'], ['p4']);
  assert.deepEqual(v, { target: 'p4', out: 1, was: 'loyal', yes: 4, no: 1 });
  assert.equal(ranger.team, TEAM.RANGER);
  assert.equal(g.players.has('p4'), true);
  assert.deepEqual([ck.team, ck.cuckoo], [TEAM.POSSE, true], 'and the Cuckoo is still sitting at the fire');
  assert.equal(Cuckoo.hidden(g), ck);
  assert.ok(until(g, () => g.sub === 'poll', 20));
  assert.equal(act(g, 'p4', 'poll', { side: 'b' }), false, 'no say in the poll');
  const res = finishCampfire(g, 'a');
  assert.deepEqual([res.a, res.b], [5, 0]);

  // the next morning: a horse, yes; the buggy and its crate, no
  assert.equal(g.phase, PHASE.TRAIL);
  assert.equal(ck.swaps, g.rules.cuckooSwaps + (ck.bonusSwaps || 0) + (events(g, 'card')[0].won ? 1 : 0), 'the Cuckoo has its swap for the day as if nothing happened');
  assert.equal(act(g, 'p4', 'dest', { nest: g.state.options[0] }), false, 'no say in where the posse rides');
  const s = g.buggy.s, yaw = buggyYaw(s);
  const beside = [s.p[0] + Math.cos(yaw) * 2.2, s.p[2] - Math.sin(yaw) * 2.2];
  place(g, ranger, beside[0], beside[1]); place(g, P(g, 5), beside[0] + 0.5, beside[1] + 0.5);
  step(g, 0.2);
  assert.equal(ranger.prompt, null, 'the buggy carries the crate: not for a Ranger');
  assert.equal(P(g, 5).prompt[0], 'mount', 'a rider of the posse is offered a seat on the same spot');
  const h = g.horses[0];
  place(g, ranger, h.s.p[0] + 1.3, h.s.p[2]);
  step(g, 0.2);
  assert.equal(ranger.prompt[0], 'mount');
  input(ranger, { b: BTN.INTERACT }); step(g, 0.5); input(ranger, {});
  assert.deepEqual([ranger.mount.kind, ranger.mount.id], [MOUNT.HORSE, h.id], 'the Lone Ranger follows on horseback');

  // at the nest the posse still waits for them, and at the next fire they have no vote
  toRaid(g);
  assert.equal(act(g, 'p4', 'whistle'), false);
  toCampfire(g);
  assert.equal(act(g, 'p4', 'accuse', { target: 'p2' }), false);
  act(g, 'p1', 'accuse', { target: 'p2' });
  assert.equal(act(g, 'p4', 'vote', { yes: 1 }), false);
  const v2 = castVotes(g, ['p3'], ['p2', 'p5', 'p6']);
  assert.equal(v2.yes + v2.no, 5, 'five hands at the fire, not six');
});

test('the posse is never voted down below three', () => {
  assert.equal(MIN_POSSE, 3);
  const g = toRaid(puppetGame(4));
  g.rules = { ...g.rules, votesPerCampfire: 3 };
  toCampfire(g);
  act(g, 'p1', 'accuse', { target: 'p2' });
  assert.equal(castVotes(g, ['p3', 'p4']).out, 1);
  assert.equal(g.posse().length, 3);
  assert.ok(until(g, () => g.sub === 'talk', 20), 'with votes left the talk picks up again');
  assert.equal(act(g, 'p1', 'accuse', { target: 'p3' }), false, 'one call per rider per night');
  g.flush();
  assert.equal(act(g, 'p3', 'accuse', { target: 'p4' }), false);
  const nope = events(g, 'nope')[0];
  assert.deepEqual([nope._to, /too thin/.test(nope.why)], ['p3', true], 'and the caller is told why');
  assert.equal(g.sub, 'talk');
});

// --- the talk --------------------------------------------------------------------------
test('the talk lasts until every rider at the fire has said their piece, or the fire burns down', () => {
  const seat = (g) => { P(g, 1).bot = false; P(g, 2).bot = false; }; // two people at keyboards, three bots
  const g = toRaid(puppetGame(5, { noCuckoo: true }));
  seat(g);
  toCampfire(g);
  step(g, 14);
  assert.equal(g.sub, 'talk', 'bots do not hurry people along');
  assert.ok(g.state.talk < BASE_RULES.campTalkTime && g.state.talk > BASE_RULES.campTalkTime - 20, 'the clock is on show');
  assert.equal(act(g, 'p1', 'campReady'), true);
  step(g, 1);
  assert.deepEqual(g.state.ready, ['p1']);
  assert.equal(g.sub, 'talk');
  act(g, 'p1', 'campReady', { on: false });
  act(g, 'p2', 'campReady');
  step(g, 1);
  assert.deepEqual(g.state.ready, ['p2'], 'ready can be taken back');
  act(g, 'p1', 'campReady');
  step(g, 0.1);
  assert.equal(g.sub, 'poll');

  // nobody says anything: the fire burns down by itself
  const g2 = toRaid(puppetGame(5, { noCuckoo: true }));
  seat(g2);
  toCampfire(g2);
  const t0 = g2.time;
  assert.ok(until(g2, () => g2.sub === 'poll', BASE_RULES.campTalkTime + 5));
  assert.ok(Math.abs(g2.time - t0 - BASE_RULES.campTalkTime) < 1);

  // somebody who dropped off the line does not hold the fire up
  const g3 = toRaid(puppetGame(5, { noCuckoo: true }));
  seat(g3);
  toCampfire(g3);
  g3.setConnected('p2', false);
  act(g3, 'p1', 'campReady');
  assert.ok(until(g3, () => g3.sub === 'poll', 5));
});

// --- the would-you-rather --------------------------------------------------------------
test('the would-you-rather: both sides explained, votes public and changeable, majority rules', () => {
  const g = toCampfire(puppetGame(6, { noCuckoo: true }), { stage: 'poll' });
  const q = g.state.poll, def = pollById(q.id);
  assert.ok(def, 'the question is one of the game\'s polls');
  assert.deepEqual([q.q, q.a.label, q.b.label], [def.question, def.a.label, def.b.label]);
  assert.ok(q.a.detail.length > 10 && q.b.detail.length > 10, 'each side says what it will do');
  assert.equal(act(g, 'p1', 'poll', { side: 'c' }), false);
  assert.equal(act(g, 'p1', 'poll', { side: 'a' }), true);
  assert.equal(act(g, 'p1', 'poll', { side: 'b' }), true, 'a vote can be changed until the poll closes');
  assert.equal(g.state.pollVotes.p1, 'b');
  const seen = events(g, 'pollVote');
  assert.deepEqual(seen.map((e) => [e.id, e.side, e._to]), [['p1', 'a', undefined], ['p1', 'b', undefined]], 'every vote is public');
  for (const id of ['p2', 'p3', 'p4', 'p5']) act(g, id, 'poll', { side: 'a' });
  act(g, 'p6', 'poll', { side: 'b' });
  assert.ok(until(g, () => g.sub === 'result', 5), 'once everyone has voted it closes');
  assert.deepEqual(g.state.result, { id: q.id, side: 'a', label: def.a.label, detail: def.a.detail, a: 4, b: 2, tied: 0, by: 0 });
  assert.equal(events(g, 'pollResult')[0]._to, undefined);
  assert.deepEqual(g.modifiers, [mod(q.id, 'a')]);
});

test('a tied poll goes to whoever carried the most eggs that day - hand-offs and catches count', () => {
  const g = toRaid(puppetGame(6, { noCuckoo: true }));
  const nestEggs = () => [...g.eggs.values()].filter((e) => e.state === EGG.NEST);
  const p1 = P(g, 1), p6 = P(g, 6);
  // p1 lifts three eggs and passes each to p6, who banks them; then p6 lifts one more
  for (let i = 0; i < 3; i++) {
    assert.ok(Eggs.pickUp(g, p1, nestEggs()[0]));
    assert.ok(Eggs.handOff(g, p1, p6));
    assert.ok(Eggs.deposit(g, p6));
  }
  assert.ok(Eggs.pickUp(g, p6, nestEggs()[0]));
  assert.ok(Eggs.deposit(g, p6));
  assert.deepEqual([p1.day.carried, p6.day.carried], [3, 4]);
  toCampfire(g, { banked: 0, stage: 'poll' });
  const row = (id) => g.state.report.rows.find((r) => r[0] === id);
  assert.deepEqual([row('p1')[1], row('p6')[1]], [3, 4], 'the fire shows who carried what');
  for (const id of ['p1', 'p2', 'p3']) act(g, id, 'poll', { side: 'a' });
  for (const id of ['p4', 'p5', 'p6']) act(g, id, 'poll', { side: 'b' });
  assert.ok(until(g, () => g.sub === 'result', 5));
  const r = g.state.result;
  assert.deepEqual([r.a, r.b, r.tied, r.by, r.side], [3, 3, 1, 'p6', 'b']);
});

test('a poll nobody answers still sets a rule, and a poll only half the fire answers counts those who did', () => {
  const g = toCampfire(puppetGame(5, { noCuckoo: true }), { stage: 'poll' });
  const t0 = g.time;
  assert.ok(until(g, () => g.sub === 'result', BASE_RULES.pollTime + 2));
  assert.ok(Math.abs(g.time - t0 - BASE_RULES.pollTime) < 0.5);
  const r = g.state.result;
  assert.ok(r.side === 'a' || r.side === 'b');
  assert.deepEqual([r.a, r.b, r.tied, r.by], [0, 0, 1, 0]);
  assert.equal(g.modifiers.length, 1);

  const g2 = toCampfire(puppetGame(5, { noCuckoo: true }), { stage: 'poll' });
  act(g2, 'p3', 'poll', { side: 'b' });
  assert.ok(until(g2, () => g2.sub === 'result', BASE_RULES.pollTime + 2));
  assert.deepEqual([g2.state.result.side, g2.state.result.a, g2.state.result.b], ['b', 0, 1]);
});

test('a poll\'s rule lasts exactly one day, and the same question is never asked twice', () => {
  const g = toCampfire(puppetGame(5, { noCuckoo: true }));
  const first = g.state.poll.id;
  assert.equal(g.state.last, 0);
  finishCampfire(g, 'a');
  assert.deepEqual([g.phase, g.day], [PHASE.TRAIL, 2]);
  assert.deepEqual(g.rules, applyModifiers(BASE_RULES, [pollById(first).a]), 'day two runs on the base rules plus last night\'s choice');
  assert.notDeepEqual(g.rules, BASE_RULES);
  assert.deepEqual(g.sync('p1').mods, [pollById(first).a.label], 'every client is told the rule of the day');
  assert.deepEqual(g.sync('p1').rules, g.rules);

  toCampfire(g);
  const second = g.state.poll.id;
  assert.notEqual(second, first);
  assert.equal(g.state.last, 1, 'the second fire knows tomorrow is the Roost');
  finishCampfire(g, 'b');
  assert.equal(g.day, DAYS);
  assert.deepEqual(g.modifiers.map((m) => [m.poll, m.side]), [[second, 'b']], 'yesterday\'s rule is gone');
  assert.deepEqual(g.rules, applyModifiers(BASE_RULES, [pollById(second).b]));
  assert.deepEqual(g.usedPolls, [first, second]);
  // the last morning: one way to ride
  assert.deepEqual([g.state.options, g.state.final], [['roost'], 1]);
});

test('over many sessions: polls never repeat, and "an extra vote tomorrow" is never offered on the last night', () => {
  const asked = new Set();
  for (let seed = 1; seed <= 24; seed++) {
    const g = toCampfire(puppetGame(5, { noCuckoo: true, seed }), { stage: 'poll' });
    const a = g.state.poll.id;
    finishCampfire(g, seed % 2 ? 'a' : 'b');
    toCampfire(g, { stage: 'poll' });
    const b = g.state.poll.id;
    assert.notEqual(a, b, `seed ${seed}`);
    assert.notEqual(b, 'fakes-or-vote', `seed ${seed}: the eve of the last day`);
    asked.add(a); asked.add(b);
  }
  assert.equal(asked.size, POLLS.length, 'every poll comes up sooner or later');
});

test('an alarm today is a warier valley tomorrow; a raid nobody noticed is worth a bonus instead', () => {
  const loud = toShowdown(puppetGame(5, { noCuckoo: true }));
  dbg(loud, 'win');
  assert.ok(until(loud, () => loud.phase === PHASE.CAMPFIRE, 10));
  assert.equal(loud.state.report.heat, HEAT.warning, 'the fire is told word will travel');
  assert.match(HEAT.warning, /[Tt]omorrow/, 'and told in the right tense: the alarm was today, the wary gang is tomorrow');
  assert.equal(loud.state.report.clean, 0);
  assert.equal(loud.state.report.alarm.how, 'seen');
  const q = loud.state.poll.id;
  finishCampfire(loud, 'a');
  assert.deepEqual(loud.modifiers.map((m) => m.poll), [q, 'heat']);
  const want = applyModifiers(BASE_RULES, [pollById(q).a, HEAT]);
  assert.deepEqual(loud.rules, want);
  assert.ok(loud.rules.sightMul > applyModifiers(BASE_RULES, [pollById(q).a]).sightMul);
  // and the heat is gone the day after, if day two is quiet
  toCampfire(loud);
  assert.equal(loud.state.report.heat, '');
  finishCampfire(loud, 'a');
  assert.equal(loud.modifiers.some((m) => m.poll === 'heat'), false);

  const quiet = toCampfire(puppetGame(5, { noCuckoo: true }));
  assert.equal(quiet.state.report.clean, CLEAN_BONUS);
  assert.equal(quiet.state.report.alarm, null);
  assert.equal(quiet.priv.cleanRaids, 1);
  finishCampfire(quiet, 'a');
  assert.equal(quiet.modifiers.some((m) => m.poll === 'heat'), false);
});

// --- what each poll does, where it is not covered beside the system it bends ----------------
test('"count the fakes": the crate says how many stones it holds at dawn, at the nest and when a fight starts', () => {
  const g = morning(puppetGame(6, { forceCuckoo: 'p1' }), 2, [mod('fakes-or-vote', 'a')]);
  assert.equal(g.rules.fakeCount, true);
  const stops = () => events(g, 'fakeReport').map((e) => [e.stop, e.n, e._to]);
  assert.deepEqual(stops(), [['dawn', 0, undefined]], 'a public count at dawn');
  swapOne(g, P(g, 1));
  assert.equal(Cuckoo.fakesInCrate(g), 1);
  assert.equal(stops().length, 1, 'the swap itself announces nothing');
  toRaid(g);
  assert.deepEqual(stops()[1], ['nest', 1, undefined], 'so the posse knows a stone went in somewhere on the trail');
  assert.equal(g.state.fakes, 1);
  dbg(g, 'alarm');
  assert.ok(until(g, () => g.phase === PHASE.SHOWDOWN, 10));
  assert.deepEqual(stops()[2], ['fight', 1, undefined]);
  assert.ok(g.log.some((l) => /Crate check \(nest\): 1 fake inside/.test(l.text)));

  // without the rule the crate keeps its secret all day
  const plain = toTrail(puppetGame(6, { forceCuckoo: 'p1' }));
  swapOne(plain, P(plain, 1));
  toShowdown(plain);
  assert.equal(events(plain, 'fakeReport').length, 0);
  assert.equal(plain.state.fakes, undefined);
});

test('"an extra vote": that night the fire may throw out two', () => {
  const g = morning(puppetGame(7, { forceCuckoo: 'p2' }), 2, [mod('fakes-or-vote', 'b')]);
  assert.equal(g.rules.votesPerCampfire, 2);
  toCampfire(g);
  assert.equal(g.state.votesLeft, 2);
  act(g, 'p1', 'accuse', { target: 'p3' });
  assert.equal(castVotes(g, ['p4', 'p5', 'p6'], ['p3']).out, 1);
  assert.ok(until(g, () => g.sub === 'talk', 20), 'back to the talk: there is a vote left');
  assert.equal(g.state.votesLeft, 1);
  assert.equal(act(g, 'p4', 'accuse', { target: 'p2' }), true);
  assert.equal(castVotes(g, ['p5', 'p6', 'p1'], ['p2']).was, 'cuckoo');
  assert.ok(until(g, () => g.sub === 'poll', 20), 'and then the poll');
  assert.deepEqual([P(g, 3).team, P(g, 2).team], [TEAM.RANGER, TEAM.BIRD]);
});

test('"twice the eggs" and "half the eggs" change the clutch at the next nest', () => {
  const clutch = (side) => {
    const g = side ? morning(puppetGame(5, { noCuckoo: true }), 2, [mod('many-or-padded', side)]) : toTrail(puppetGame(5, { noCuckoo: true }));
    toRaid(g, 'magpie');
    return { n: g.state.total, rules: g.rules, g };
  };
  const base = clutch(null), many = clutch('a'), few = clutch('b');
  assert.equal(many.n, base.n * 2);
  assert.equal(few.n, Math.ceil(base.n / 2));
  assert.deepEqual([many.rules.fragility, few.rules.cratePadding], [2, 2], 'and each comes with its catch');
  checkEggs(many.g); checkEggs(few.g);
  assert.equal(new Set([...many.g.eggs.values()].filter((e) => e.state === EGG.NEST).map((e) => e.spot)).size, many.n, 'two eggs never share a spot');
});

test('"a plane without a map" and "a buggy without brakes" reach every client as the rule of the day', () => {
  const g = morning(puppetGame(5, { noCuckoo: true }), 3, [mod('brakes-or-map', 'b')]);
  assert.equal(g.sync('p1').rules.planeMap, false);
  assert.equal(g.sync('p1').rules.buggyBrakes, true);
  const g2 = morning(puppetGame(5, { noCuckoo: true }), 2, [mod('brakes-or-map', 'a')]);
  assert.equal(g2.sync('p3').rules.buggyBrakes, false);
});

// --- the Cuckoo's card -------------------------------------------------------------------
test('the Cuckoo\'s card: a secret side to argue for, and an extra swap tomorrow if it wins', () => {
  for (const win of [true, false]) {
    const g = toCampfire(puppetGame(6, { forceCuckoo: 'p3' }));
    const ck = P(g, 3), card = ck.card;
    assert.ok(card && card.poll === g.state.poll.id && (card.want === 'a' || card.want === 'b'), 'it is dealt before the talk, so there is time to argue');
    for (const p of g.list()) {
      const me = g.snapshot(p.id).me;
      assert.equal(!!(me.ck && me.ck.card), p === ck, `${p.id}: only the Cuckoo's own packet carries the card`);
    }
    assert.equal(JSON.stringify(g.state).includes('want'), false);
    const other = card.want === 'a' ? 'b' : 'a';
    finishCampfire(g, win ? card.want : other);
    const ev = events(g, 'card');
    assert.deepEqual(ev.map((e) => [e._to, e.won]), [[ck.id, win ? 1 : 0]], 'the outcome is whispered to the Cuckoo alone');
    assert.deepEqual([g.phase, g.day], [PHASE.TRAIL, 2]);
    assert.equal(ck.swaps, BASE_RULES.cuckooSwaps + (win ? 1 : 0));
    assert.equal(ck.card, null);
    assert.equal(ck.bonusSwaps, 0, 'the bonus is spent on the day it is given');
  }
});
