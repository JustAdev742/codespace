// The Cuckoo: who gets the part, what it can do, when, and - above all - that nobody else can
// tell from anything the server sends.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { puppetGame, toTrail, toRaid, toShowdown, P, step, until, events, input, act, place, standAtCrate, standOff, checkEggs, PHASE } from '../helpers.mjs';
import * as Eggs from '../../src/sim/eggs.js';
import * as Cuckoo from '../../src/sim/cuckoo.js';
import * as Birds from '../../src/sim/birds.js';
import * as Players from '../../src/sim/players.js';
import { WHISTLE_FUSE } from '../../src/sim/phases/raid.js';
import { BTN, EGG, CAUSE, TEAM, CUCKOO_MIN_PLAYERS } from '../../src/shared/constants.js';
import { BS } from '../../src/shared/birds.js';
import { packEgg, PF } from '../../src/shared/protocol.js';

/** Day one on the trail, the Cuckoo (p1) alone behind the tailgate, everyone else well clear. */
function atTheCrate(make = toTrail, opts = {}) {
  const g = make(puppetGame(opts.n || 5, { forceCuckoo: 'p1', ...opts }));
  const ck = P(g, 1);
  for (const p of g.list()) if (p !== ck) standOff(g, p, 20 + g.order.indexOf(p.id) * 2);
  standAtCrate(g, ck);
  step(g, 0.2);
  return { g, ck };
}
const hold = (g, p, b, secs = Eggs.INSPECT_TIME + 0.2) => { input(p, { b }); step(g, secs); input(p, {}); step(g, 0.1); };
const fakes = (g) => Eggs.crateEggs(g).filter((e) => e.fake);

// --- casting ----------------------------------------------------------------------
test('four players ride without a Cuckoo; five to eight have exactly one', () => {
  assert.equal(CUCKOO_MIN_PLAYERS, 5);
  for (let n = 4; n <= 8; n++) {
    const seats = new Set();
    for (let seed = 1; seed <= 40; seed++) {
      const g = toTrail(puppetGame(n, { seed }));
      const cks = g.list().filter((p) => p.cuckoo);
      assert.equal(cks.length, n >= 5 ? 1 : 0, `${n} players, seed ${seed}`);
      if (n < 5) { assert.equal(g.priv.cuckooId, null); assert.equal(g.state.cuckooInPlay ?? 0, 0); continue; }
      assert.equal(g.priv.cuckooId, cks[0].id);
      assert.equal(cks[0].team, TEAM.POSSE, 'it rides with the posse');
      assert.ok(cks[0].skew === 1 || cks[0].skew === -1);
      assert.equal(cks[0].swaps, g.rules.cuckooSwaps, 'and has its sleight of hand for the day');
      seats.add(cks[0].id);
    }
    if (n >= 5) assert.ok(seats.size >= n - 1, `with ${n} players the part should go round the table (${seats.size} of ${n} seats got it in 40 deals)`);
  }
});

test('everybody is told whether there is a Cuckoo in the posse, and nobody who', () => {
  const g = puppetGame(6, { forceCuckoo: 'p4' });
  g.start();
  assert.equal(g.phase, PHASE.INTRO);
  assert.equal(g.state.cuckooInPlay, 1);
  for (const p of g.list()) {
    const you = g.sync(p.id).you;
    assert.equal(you.cuckoo, p.id === 'p4' ? 1 : 0);
    const text = JSON.stringify({ ...g.sync(p.id), you: null });
    assert.equal(text.includes('cuckooId'), false);
  }
  assert.equal(JSON.stringify(g.roster()).includes('cuckoo'), false, 'the roster carries no such field');
});

// --- the swap ---------------------------------------------------------------------
test('alone at the crate, the Cuckoo trades one real egg for a painted stone', () => {
  const { g, ck } = atTheCrate();
  assert.equal(ck.prompt && ck.prompt[0], 'inspect', 'the swap is made from where the lid is lifted');
  assert.equal(ck.canSwap, true);
  const before = Eggs.crateEggs(g).map((e) => JSON.stringify(packEgg(e)));
  g.flush();
  input(ck, { b: BTN.SWAP });
  step(g, Eggs.INSPECT_TIME * 0.5);
  assert.equal(fakes(g).length, 0, 'half a hold is not a swap');
  assert.ok(ck.flags & PF.BUSY, 'it shows the same busy pose as a look in the crate');
  step(g, Eggs.INSPECT_TIME * 0.5 + 0.1);
  assert.equal(fakes(g).length, 1);
  assert.equal(ck.swaps, 0);
  assert.equal(ck.stats.swaps, 1);
  assert.equal(g.priv.swapsDone, 1);
  // nothing about the crate that anyone can see has changed
  assert.equal(g.crate.count, g.rules.startEggs);
  assert.deepEqual(Eggs.crateEggs(g).map((e) => JSON.stringify(packEgg(e))), before, 'the egg on the wire is the egg it was');
  assert.equal(g.eggDirty.size, 0, 'and no egg update is sent');
  checkEggs(g);
  // what was said, and to whom
  const pub = g.events.filter((e) => e._to === undefined && e._not === undefined).map((e) => e.e);
  assert.deepEqual(pub, ['inspect']);
  assert.equal(events(g, 'swapped')[0]._to, ck.id);
  assert.equal(events(g, 'crateInfo')[0]._to, ck.id);
  assert.deepEqual({ ...events(g, 'swapped')[0], _to: 0 }, { e: 'swapped', left: 0, fakes: 1, _to: 0 });
  // holding on does not do it twice, and neither does a second press with nothing left
  step(g, Eggs.INSPECT_TIME * 2);
  input(ck, {}); step(g, 0.1);
  hold(g, ck, BTN.SWAP);
  assert.equal(fakes(g).length, 1);
  assert.equal(events(g, 'inspect').length, 1);
});

test('the swap needs solitude: a witness, a passenger or a full pair of hands stops it', () => {
  // somebody within sight of the crate
  let { g, ck } = atTheCrate();
  standOff(g, P(g, 3), Cuckoo.WITNESS_R - 3);
  step(g, 0.1);
  assert.equal(ck.canSwap, false);
  hold(g, ck, BTN.SWAP);
  assert.equal(fakes(g).length, 0);
  assert.equal(events(g, 'inspect').length, 0, 'nothing happens at all: no pose, no event');
  // ...unless they are out cold
  P(g, 3).dazed = 30;
  hold(g, ck, BTN.SWAP);
  assert.equal(fakes(g).length, 1, 'a dazed chameleon sees nothing');

  // somebody sitting in the buggy
  ({ g, ck } = atTheCrate());
  g.buggy.seats[1] = 'p2';
  hold(g, ck, BTN.SWAP);
  assert.equal(fakes(g).length, 0);
  g.buggy.seats[1] = 0;

  // an egg in its arms: that hold stows the egg instead
  Eggs.pickUp(g, ck, Eggs.crateEggs(g)[0]);
  step(g, 0.1);
  hold(g, ck, BTN.SWAP);
  assert.equal(fakes(g).length, 0);
  Eggs.deposit(g, ck);

  // from the driver's side there is no lid to lift, so no cover for it either
  const s = g.buggy.s;
  place(g, ck, s.p[0] + 1.9, s.p[2]); step(g, 0.2);
  if (ck.prompt && ck.prompt[0] !== 'inspect') {
    hold(g, ck, BTN.SWAP);
    assert.equal(fakes(g).length, 0, `beside the buggy the prompt is "${ck.prompt[0]}", and a swap there would give it away`);
  }
});

test('a loyal rider holding the same button does nothing at all', () => {
  const g = toTrail(puppetGame(5, { forceCuckoo: 'p1' }));
  const loyal = P(g, 2);
  for (const p of g.list()) if (p !== loyal) standOff(g, p, 22 + g.order.indexOf(p.id) * 2);
  standAtCrate(g, loyal); step(g, 0.2);
  g.flush();
  hold(g, loyal, BTN.SWAP);
  assert.equal(fakes(g).length, 0);
  assert.equal(g.events.length, 0);
  assert.equal(loyal.canSwap, false);
});

test('one swap a day, renewed each morning; a fake cannot be swapped again', () => {
  const { g, ck } = atTheCrate();
  hold(g, ck, BTN.SWAP);
  assert.equal(fakes(g).length, 1);
  assert.equal(ck.swaps, 0);
  hold(g, ck, BTN.SWAP);
  assert.equal(fakes(g).length, 1);
  // next morning
  Cuckoo.newDay(g);
  assert.equal(ck.swaps, g.rules.cuckooSwaps);
  hold(g, ck, BTN.SWAP);
  assert.equal(fakes(g).length, 2);
  // a poll card won at the fire is one more
  ck.bonusSwaps = 1; Cuckoo.newDay(g);
  assert.equal(ck.swaps, g.rules.cuckooSwaps + 1);
  assert.equal(ck.bonusSwaps, 0);
  // with nothing real left in the crate there is nothing to swap
  for (const e of Eggs.crateEggs(g)) e.fake = true;
  step(g, 0.1);
  assert.equal(ck.canSwap, false);
});

test('a fake never cracks, and the crate cracks around it', () => {
  const { g, ck } = atTheCrate();
  hold(g, ck, BTN.SWAP);
  const fake = fakes(g)[0];
  assert.equal(Eggs.damageEgg(g, fake, 1, CAUSE.JOLT), false);
  assert.equal(fake.hp, 2);
  Eggs.crackInCrate(g, 30, CAUSE.JOLT);
  assert.equal(fake.hp, 2, 'a painted stone comes through anything');
  assert.equal(fake.state, EGG.CRATE);
  assert.ok(Eggs.crateEggs(g).filter((e) => !e.fake).every((e) => e.hp < 2) || g.crate.count === 1);
  checkEggs(g);
});

/**
 * The property everything above is in aid of. Two sessions, identical to the last bit; in one
 * the Cuckoo honestly checks the crate, in the other it makes its swap. Every packet any other
 * player would be sent - each tick, through the act and after - must be the same, byte for byte.
 */
function differential(make, label) {
  const run = (button) => {
    const { g, ck } = atTheCrate(make, { n: 6 });
    const frames = [];
    const tick = () => {
      g.step();
      const f = {};
      for (const p of g.list()) if (p !== ck) f[p.id] = JSON.stringify(g.snapshot(p.id)) + JSON.stringify(g.sync(p.id));
      f.ck = JSON.stringify(g.snapshot(ck.id));
      frames.push(f);
      g.flush();
    };
    g.flush();
    for (let i = 0; i < 20; i++) tick();
    input(ck, { b: button });
    for (let i = 0; i < Math.round((Eggs.INSPECT_TIME + 0.4) * 60); i++) tick();
    input(ck, {});
    for (let i = 0; i < 300; i++) tick();
    return { g, ck, frames };
  };
  const honest = run(BTN.INTERACT), sly = run(BTN.SWAP);
  assert.equal(fakes(honest.g).length, 0);
  assert.equal(fakes(sly.g).length, 1, `${label}: the swap should have happened`);
  assert.equal(honest.frames.length, sly.frames.length);
  let busy = 0;
  for (let i = 0; i < honest.frames.length; i++) {
    for (const id of Object.keys(honest.frames[i])) {
      if (id === 'ck') continue;
      if (honest.frames[i][id] !== sly.frames[i][id]) {
        const a = honest.frames[i][id], b = sly.frames[i][id];
        let k = 0; while (k < a.length && a[k] === b[k]) k++;
        assert.fail(`${label}: tick ${i}, what ${id} is sent differs: honest "...${a.slice(Math.max(0, k - 60), k + 80)}" vs swap "...${b.slice(Math.max(0, k - 60), k + 80)}"`);
      }
    }
    if (honest.frames[i].p2.includes('"inspect"')) busy++;
  }
  assert.equal(busy, 1, `${label}: both sessions show one look in the crate`);
  // the Cuckoo's own packets are the only place the two worlds part
  assert.ok(honest.frames.some((f, i) => f.ck !== sly.frames[i].ck));
  assert.ok(sly.frames.some((f) => f.ck.includes('"swapped"')));
  // and the two games are still in step afterwards: the swap rolled no shared dice
  assert.equal(honest.g.rng.s, sly.g.rng.s, `${label}: the world's dice were disturbed`);
}
test('on the trail, no packet tells a swap from an honest look in the crate', () => differential(toTrail, 'trail'));
test('in a raid, no packet tells a swap from an honest look in the crate', () => differential((g) => { toRaid(g); Birds.clear(g); return g; }, 'raid'));

// --- the whistle ------------------------------------------------------------------
test('the whistle: once a raid, it wakes the gang and the alarm follows', () => {
  const g = toRaid(puppetGame(5, { forceCuckoo: 'p1' }));
  const ck = P(g, 1), loyal = P(g, 2);
  assert.equal(act(g, loyal.id, 'whistle'), false, 'only the Cuckoo can');
  assert.equal(events(g, 'whistle').length, 0);
  const calm = g.birds.filter((b) => b.state === BS.IDLE || b.state === BS.PATROL).length;
  assert.ok(calm > 3);
  act(g, ck.id, 'whistle');
  const w = events(g, 'whistle')[0];
  assert.ok(w, 'everybody hears it');
  assert.equal(w._to, undefined);
  assert.equal('id' in w, false, 'but not who');
  assert.ok(Math.abs(w.x - ck.body.x) <= 3 && Math.abs(w.z - ck.body.z) <= 3, 'only roughly where from');
  assert.ok(w.x % 6 === 0 && w.z % 6 === 0);
  assert.ok(g.birds.every((b) => b.boost > 0), 'the whole gang wakes and comes looking');
  assert.equal(ck.whistleUsed, true);
  assert.equal(act(g, ck.id, 'whistle'), false, 'once per raid');
  assert.equal(events(g, 'whistle').length, 1);
  const t0 = g.time;
  assert.ok(until(g, () => g.sub === 'busted', WHISTLE_FUSE + 1));
  assert.ok(g.time - t0 >= WHISTLE_FUSE - 0.1 || events(g, 'alarm')[0].how === 'seen', 'the posse gets a few seconds to hear it coming');
  const alarm = events(g, 'alarm')[0];
  if (alarm.how === 'whistle') assert.equal(alarm.by, 0, 'the alarm names nobody');
  assert.ok(until(g, () => g.phase === PHASE.SHOWDOWN, 5));
  assert.equal(g.priv.whistles, 1);
});

test('the whistle comes back with the next raid, and a voted-out Cuckoo has none', () => {
  const g = toRaid(puppetGame(5, { forceCuckoo: 'p1' }));
  const ck = P(g, 1);
  act(g, ck.id, 'whistle');
  assert.equal(ck.whistleUsed, true);
  Cuckoo.newDay(g);
  assert.equal(ck.whistleUsed, false);
  const g2 = toRaid(puppetGame(5, { forceCuckoo: 'p1' }));
  P(g2, 1).team = TEAM.BIRD;
  assert.equal(act(g2, 'p1', 'whistle'), false);
});

// --- birds know their own -----------------------------------------------------------
test('in a showdown the birds never land a blow on the Cuckoo - and only the Cuckoo is told', () => {
  const g = toShowdown(puppetGame(6, { forceCuckoo: 'p1' }));
  assert.equal(g.phase, PHASE.SHOWDOWN);
  const ck = P(g, 1), hoard = g.nest.hoard;
  // everyone stands in the thick of it and does nothing
  const others = g.list().filter((p) => p !== ck);
  let hurtOthers = 0;
  for (let i = 0; i < 60 * 45 && g.phase === PHASE.SHOWDOWN; i++) {
    if (i % 120 === 0) { place(g, ck, hoard.x + 2, hoard.z + 2); others.forEach((p, k) => { if (p.dazed <= 0) place(g, p, hoard.x - 3 + k, hoard.z - 3); }); }
    g.step();
  }
  hurtOthers = events(g, 'hurt').filter((e) => e.id !== ck.id).length;
  assert.ok(hurtOthers > 5, `the loyal riders should have been pecked plenty (${hurtOthers})`);
  assert.equal(ck.hp, ck.maxHp, 'not a scratch on the Cuckoo');
  assert.equal(ck.stats.dazes, 0);
  assert.equal(events(g, 'hurt').filter((e) => e.id === ck.id).length, 0);
  const feints = events(g, 'feint');
  assert.ok(feints.length > 0, 'blows that would have landed are reported...');
  assert.ok(feints.every((e) => e._to === ck.id), '...to the Cuckoo alone, so it can act the part');
});

test('the act: a flinch looks exactly like a hit, a faint exactly like going down', () => {
  const g = toShowdown(puppetGame(6, { forceCuckoo: 'p1' }));
  const ck = P(g, 1), loyal = P(g, 2);
  Birds.clear(g);
  assert.equal(act(g, loyal.id, 'flinch'), false);
  assert.equal(act(g, loyal.id, 'faint'), false);
  g.flush();
  // a real hit on a loyal rider, and a flinch from the Cuckoo: same event, same fields
  Players.damagePlayer(g, loyal, 14, { bird: true });
  act(g, ck.id, 'flinch');
  const [real, fake] = events(g, 'hurt');
  assert.deepEqual(Object.keys(real).sort(), Object.keys(fake).sort());
  assert.equal(fake._to, undefined);
  assert.ok(fake.d >= 11 && fake.d <= 19);
  step(g, 0.05);
  const shown = (id) => g.snapshot(loyal.id).p.find((x) => x[0] === id);
  assert.ok(g.snapshot(ck.id).me.hp < ck.maxHp, 'its health bar dents');
  assert.equal(ck.hp, ck.maxHp, 'though nothing was lost');
  assert.equal(ck.day.hits, 1, 'and the night\'s tally counts it like any other hit');
  assert.equal(act(g, ck.id, 'flinch'), false, 'not twice in a breath');
  // public health, as other clients see it, is the dented figure for both of them
  assert.ok(shown(ck.id) && shown(loyal.id));
  // the faint
  g.flush();
  Eggs.pickUp(g, ck, [...g.eggs.values()].find((e) => e.state === EGG.NEST || e.state === EGG.HOARD));
  assert.notEqual(act(g, ck.id, 'faint'), false);
  assert.ok(ck.dazed > 3);
  assert.equal(events(g, 'dazed')[0].id, ck.id);
  assert.deepEqual(ck.carry, [], 'eggs spill, as they would');
  assert.equal(act(g, ck.id, 'faint'), false);
  step(g, 4);
  assert.equal(ck.dazed, 0);
  assert.equal(act(g, ck.id, 'faint'), false, 'and it cannot be milked: twelve seconds between swoons');
});

test('once found out, the Cuckoo is fair game for the posse and safe from nobody', () => {
  const g = toShowdown(puppetGame(6, { forceCuckoo: 'p1' }));
  const ck = P(g, 1);
  ck.team = TEAM.BIRD;
  assert.equal(Players.damagePlayer(g, ck, 20, { bird: true }), 0, 'birds still do not peck it');
  assert.ok(Players.damagePlayer(g, ck, 20, { posse: true }) > 0, 'the posse can');
  assert.equal(act(g, ck.id, 'flinch'), false, 'no more play-acting');
  assert.equal(Cuckoo.hidden(g), null);
  assert.equal(Cuckoo.findCuckoo(g), ck);
});
