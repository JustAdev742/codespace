// The showdown, and what each of the four chameleons brings to it and to the raid before it.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { puppetGame, toRaid, toShowdown, P, step, until, events, input, dbg, place, findLine, checkEggs, PHASE, EGG } from '../helpers.mjs';
import * as Eggs from '../../src/sim/eggs.js';
import * as Birds from '../../src/sim/birds.js';
import * as Players from '../../src/sim/players.js';
import { GRACE, hoardSatOn } from '../../src/sim/phases/showdown.js';
import { BTN, TEAM, CAUSE } from '../../src/shared/constants.js';
import { BASE_RULES, pollById, applyModifiers } from '../../src/shared/rules.js';
import { ROLE_DEFS, SUPER_PER_HIT, SUPER_PER_DMG } from '../../src/shared/roles.js';
import { BS } from '../../src/shared/birds.js';
import { PF } from '../../src/shared/protocol.js';

/** A showdown with the gang cleared off the field, so each test posts exactly the birds it needs. */
function arena(n = 5, opts = {}) {
  const g = toShowdown(puppetGame(n, { noCuckoo: true, ...opts }));
  Birds.clear(g);
  return g;
}
/** A bird of this nest's gang, awake and in the fight. */
function bird(g, x, z, kind = 'pecker') {
  const b = Birds.addBird(g, kind, x, z, { gang: g.nest.gang, mode: 'fight' });
  b.nest = g.nest; b.state = BS.CHASE;
  return b;
}
/** The same bird seeing stars: it stands where it is put and takes what it is given. */
function dummy(g, x, z, kind = 'pecker') { const b = bird(g, x, z, kind); b.stun = 999; return b; }
/** One press of a button, aimed along `yaw`: a tick down, a tick up, then `secs` more of letting go. */
function press(g, p, b, yaw, secs = 0) { input(p, { b, yaw }); step(g); input(p, { yaw }); step(g); if (secs > 0) step(g, secs); }
const clutch = (g, state) => [...g.eggs.values()].filter((e) => e.clutch && (state === undefined || e.state === state));
const dist = (a, x, z) => Math.hypot((a.body ? a.body.x : a.x) - x, (a.body ? a.body.z : a.z) - z);
const offLine = (A, yaw, d, side) => ({ x: A.x + Math.sin(yaw) * d + Math.cos(yaw) * side, z: A.z + Math.cos(yaw) * d - Math.sin(yaw) * side });
function looseAt(g, e, x, z) { Eggs.setState(g, e, EGG.LOOSE, { x, y: g.world.heightAt(x, z) + Eggs.EGG_R, z, rest: true }); return e; }

// --- what the fight is over -------------------------------------------------------------
test('spotted: the raid becomes a brawl over the clutch, with the stakes on the table', () => {
  assert.equal(Math.ceil(14 * BASE_RULES.holdShare), 10, 'ten eggs of a clutch of fourteen');
  assert.equal(BASE_RULES.holdTime, 15);
  assert.equal(BASE_RULES.showdownTime, 120);
  for (const n of [4, 6, 8]) {
    const g = toRaid(puppetGame(n, { noCuckoo: true }));
    const total = g.state.total;
    dbg(g, 'alarm');
    assert.equal(g.sub, 'busted', 'a beat to see who gave the game away');
    assert.ok(until(g, () => g.phase === PHASE.SHOWDOWN, 5));
    const st = g.state;
    assert.equal(st.total, total);
    assert.equal(st.target, Math.ceil(total * BASE_RULES.holdShare));
    assert.deepEqual([st.hold, st.limit, st.grace], [BASE_RULES.holdTime, BASE_RULES.showdownTime, GRACE]);
    assert.equal(st.p + st.b + st.f, total, 'every egg of the clutch is the posse\'s, the gang\'s or up for grabs');
    assert.ok(st.b >= 3 && st.f >= 3, 'the gang starts with its own nest; the outlying clutches are anybody\'s');
    assert.equal(st.how, 'seen');
    // the gang turns out in proportion to the posse
    const kinds = (k) => g.birds.filter((b) => b.kind === k).length;
    assert.equal(kinds('sitter'), 1);
    assert.equal(kinds('pecker') + kinds('spitter'), Math.min(12, Math.max(5, Math.round(n * 1.4))));
    assert.equal(kinds('runner'), Math.min(5, Math.max(2, Math.round(n * 0.6))));
    assert.equal(g.birds.find((b) => b.kind === 'sitter').maxHp, 200 + 70 * n, 'and the bird on the hoard is the tougher for it');
    checkEggs(g);
  }
});

test('hold the lion\'s share for fifteen seconds and the nest is yours - but not during the scramble', () => {
  const g = arena(5);
  const need = g.state.target;
  for (const e of clutch(g).filter((x) => x.state !== EGG.CRATE).slice(0, need)) Eggs.setState(g, e, EGG.CRATE);
  until(g, () => g.subT >= GRACE - 1, GRACE);
  assert.deepEqual([g.state.p >= need, g.state.hp], [true, 0], 'nothing counts until the scramble is over');
  step(g, 1 + 7);
  assert.ok(Math.abs(g.state.hp - 7 / BASE_RULES.holdTime) < 0.03, `the hold shows on the meter (${g.state.hp})`);
  assert.equal(g.sub, 'fight');
  assert.ok(until(g, () => g.sub === 'won', 9));
  assert.ok(Math.abs(g.subT) < 0.1 && Math.abs(g.phaseT - (GRACE + BASE_RULES.holdTime)) < 0.3);
  assert.deepEqual([g.state.winner, g.state.why], ['posse', 'hold']);
  assert.equal(events(g, 'showdownWon').length, 1);
  assert.ok(until(g, () => g.phase === PHASE.CAMPFIRE, 6));
  assert.deepEqual([g.state.report.outcome, g.state.report.haul, g.state.report.lost], ['won', need, 0]);
  checkEggs(g);
});

test('a broken hold drains faster than it built, and has to be earned again', () => {
  const g = arena(5);
  const need = g.state.target;
  const mine = clutch(g).filter((x) => x.state !== EGG.CRATE).slice(0, need);
  for (const e of mine) Eggs.setState(g, e, EGG.CRATE);
  until(g, () => g.subT >= GRACE + 6, 30);
  const before = g.priv.fight.holdP;
  assert.ok(Math.abs(before - 6) < 0.1);
  const s = g.nest.hoard;
  looseAt(g, mine[0], s.x + 14, s.z); // one egg out of the crate: under the bar
  step(g, 2);
  assert.ok(Math.abs(g.priv.fight.holdP - (before - 2 * 1.5)) < 0.1, `drained to ${g.priv.fight.holdP.toFixed(2)}`);
  step(g, 3);
  assert.equal(g.state.hp, 0);
  Eggs.setState(g, mine[0], EGG.CRATE);
  step(g, 3);
  assert.ok(Math.abs(g.priv.fight.holdP - 3) < 0.1);
  assert.equal(g.sub, 'fight');
});

test('the gang wins the same way, and takes back half of what the posse lifted - never the stake', () => {
  const g = arena(5);
  const stake = g.crate.count;
  assert.equal(stake, BASE_RULES.startEggs);
  const all = clutch(g), need = g.state.target;
  assert.ok(all.length - need >= 4, 'room for the posse to have lifted a few');
  for (const e of all.slice(0, 3)) Eggs.setState(g, e, EGG.CRATE);
  const tail = P(g, 2);
  { const e = all[3]; Eggs.setState(g, e, EGG.LOOSE, { x: tail.body.x, y: tail.body.y + 1, z: tail.body.z, rest: true }); assert.ok(Eggs.pickUp(g, tail, e)); }
  for (const e of all.slice(4, 4 + need)) Eggs.setState(g, e, EGG.HOARD);
  step(g, GRACE + 5);
  assert.ok(g.state.hb > 0.25 && g.state.hp === 0, `the gang's hold builds (${g.state.hb})`);
  assert.ok(until(g, () => g.sub === 'lost', 12));
  assert.deepEqual([g.state.winner, g.state.why, g.state.lost], ['birds', 'hold', 2]);
  assert.equal(tail.carry.length, 0, 'run off the nest: everybody drops what they hold');
  assert.equal(events(g, 'fumble').filter((e) => e.cause === CAUSE.ROUT).length, 1);
  assert.equal(g.crate.count, stake + 1, 'three lifted, two taken back');
  assert.equal(Eggs.crateEggs(g).filter((e) => !e.clutch).length, stake, 'the eggs the posse rode in with are still there');
  assert.equal(Eggs.crateTally(g).cracked, 1, 'and the crate took a kicking on the way out');
  assert.ok(until(g, () => g.phase === PHASE.CAMPFIRE, 6));
  assert.deepEqual([g.state.report.outcome, g.state.report.lost], ['lost', 2]);
  assert.equal(g.crate.count, stake + 1);
  checkEggs(g);
});

test('when the clock runs out whoever holds more takes the nest, and a draw goes to the gang', () => {
  const run = (extra) => {
    const g = arena(5);
    g.rules = { ...g.rules, showdownTime: 20 };
    const theirs = g.state.b;
    for (const e of clutch(g, EGG.NEST).slice(0, theirs + extra)) Eggs.setState(g, e, EGG.CRATE);
    assert.ok(until(g, () => g.sub !== 'fight', 22));
    assert.ok(Math.abs(g.phaseT - 20) < 0.2);
    return [g.state.winner, g.state.why];
  };
  assert.deepEqual(run(0), ['birds', 'time']);
  assert.deepEqual(run(1), ['posse', 'time']);
});

test('smashed eggs lower the bar so a hold is always possible; smash them all and nobody wins but the gang', () => {
  const g = arena(5);
  const total = g.state.total, target = g.state.target;
  const field = clutch(g, EGG.NEST);
  const smash = total - target + 2; // two more than the bar can spare
  for (const e of field.slice(0, smash)) Eggs.damageEgg(g, e, 2, CAUSE.STOMP);
  step(g, 0.1);
  assert.equal(g.state.target, total - smash, 'the bar comes down to what is left');
  checkEggs(g);
  for (const e of clutch(g)) if (e.state !== EGG.SMASHED) { if (e.state === EGG.HOARD) looseAt(g, e, g.nest.hoard.x + 3, g.nest.hoard.z); Eggs.damageEgg(g, e, 2, CAUSE.STOMP); }
  step(g, 0.1);
  assert.deepEqual([g.sub, g.state.winner, g.state.why], ['lost', 'birds', 'smashed']);
});

// --- fighting -------------------------------------------------------------------------
test('landing a hit charges the super, a miss does not, and a full charge is announced to its owner alone', () => {
  for (const role of ['tongue', 'tail', 'eyes', 'scales']) {
    const g = arena(5, { roles: [role, 'tail', 'eyes', 'scales'] });
    const p = P(g, 1), a = ROLE_DEFS[role].attack;
    assert.equal(p.role, role);
    const { A, B, yaw } = findLine(g, { dist: role === 'eyes' ? 14 : a.range - 0.8, avoid: [] });
    place(g, p, A.x, A.z, yaw);
    press(g, p, BTN.ATTACK, yaw, a.cd + 0.6);
    assert.deepEqual(events(g, 'attack').map((e) => [e.id, e.k, e.n]), [[p.id, a.kind, 0]], `${role}: a swing at thin air`);
    assert.equal(p.superCharge, 0);
    press(g, p, BTN.SUPER, yaw, 0.1);
    assert.equal(events(g, 'super').length, 0, 'no charge, no super');

    const target = dummy(g, B.x, B.z, 'megaGull');
    const hp0 = target.hp;
    press(g, p, BTN.ATTACK, yaw, a.cd + 0.6);
    assert.equal(hp0 - target.hp, a.dmg, `${role}: one hit, the damage on the card`);
    assert.ok(Math.abs(p.superCharge - (SUPER_PER_HIT + a.dmg * SUPER_PER_DMG)) < 1e-9);
    const hurt = events(g, 'birdHurt')[0];
    assert.deepEqual([hurt.b, hurt.d, hurt.by], [target.id, a.dmg, p.id], 'and everyone sees who hit what for how much');
    let swings = 1;
    const again = () => { target.hp = target.maxHp; target.x = B.x; target.z = B.z; target.kvx = target.kvz = 0; };
    while (p.superCharge < 1 && swings < 20) { again(); press(g, p, BTN.ATTACK, yaw, a.cd + 0.6); swings++; }
    assert.ok(swings >= 6 && swings <= 10, `${role}: a super takes a real fight to earn (${swings} hits)`);
    assert.deepEqual(events(g, 'superReady').map((e) => e._to), [p.id]);
    press(g, p, BTN.SUPER, yaw, 0.1);
    assert.equal(events(g, 'super').length, 1);
    assert.equal(p.superCharge, 0, 'spent');
  }
});

test('a blow that does no damage charges nothing, whoever lands it', () => {
  for (const role of ['tongue', 'tail', 'eyes', 'scales']) {
    const g = arena(5, { roles: [role, 'tail', 'eyes', 'scales'] });
    const p = P(g, 1), a = ROLE_DEFS[role].attack;
    const { A, B, yaw } = findLine(g, { dist: role === 'eyes' ? 14 : a.range - 0.8, avoid: [] });
    place(g, p, A.x, A.z, yaw);
    const target = dummy(g, B.x, B.z, 'megaGull');
    target.invuln = 99; // as Don Gallo is while he winds up
    const hp0 = target.hp;
    for (let i = 0; i < 5; i++) press(g, p, BTN.ATTACK, yaw, a.cd + 0.6);
    assert.equal(target.hp, hp0);
    assert.equal(events(g, 'birdHurt').length, 0);
    assert.equal(p.superCharge, 0, `${role}: five blows that bounced off still filled the super to ${p.superCharge.toFixed(2)}`);
    if (a.kind !== 'shot') assert.ok(events(g, 'attack').every((e) => e.n === 0), `${role}: and they were reported as hits`);
  }
});

test('nobody fights with an egg in their arms', () => {
  const g = arena(5);
  const p = P(g, 1), a = ROLE_DEFS.tongue.attack;
  const { A, B, yaw } = findLine(g, { dist: 4, avoid: [] });
  place(g, p, A.x, A.z, yaw);
  const target = dummy(g, B.x, B.z);
  assert.ok(Eggs.pickUp(g, p, looseAt(g, clutch(g, EGG.NEST)[0], A.x, A.z)));
  press(g, p, BTN.ATTACK, yaw, a.cd + 0.2);
  assert.equal(events(g, 'attack').length, 0);
  assert.equal(target.hp, target.maxHp);
  assert.ok(Eggs.setDown(g, p), 'put it down first');
  press(g, p, BTN.ATTACK, yaw, 0.1);
  assert.equal(target.hp, target.maxHp - a.dmg);
});

test('the four are different jobs with comparable punch: reach is paid for in hide', () => {
  const dps = Object.values(ROLE_DEFS).map((d) => d.attack.dmg / d.attack.cd);
  assert.ok(Math.max(...dps) / Math.min(...dps) < 1.5, `damage per second within half again of each other (${dps.map((x) => x.toFixed(0))})`);
  const by = (f) => Object.entries(ROLE_DEFS).sort((x, y) => f(y[1]) - f(x[1])).map((x) => x[0]);
  assert.equal(by((d) => d.attack.range)[0], 'eyes');
  assert.equal(by((d) => d.hp)[3], 'eyes', 'the longest reach has the thinnest hide');
  assert.equal(by((d) => d.hp)[0], 'tail');
  assert.equal(by((d) => d.attack.range)[3], 'tail', 'and the toughest has to get closest');
  assert.deepEqual(Object.values(ROLE_DEFS).map((d) => d.carry), [1, 2, 1, 1]);
  for (const d of Object.values(ROLE_DEFS)) for (const k of ['raid', 'fight', 'super']) assert.ok(d[k].name && d[k].text.length > 12, `${d.name}: ${k} is explained`);
});

// --- Tongue -----------------------------------------------------------------------------
test('Tongue in a fight: a lash down a narrow line, and a yank that drags a bird out of position', () => {
  const g = arena(5);
  const p = P(g, 1), ab = ROLE_DEFS.tongue.ability, a = ROLE_DEFS.tongue.attack;
  const { A, B, yaw } = findLine(g, { dist: 11, avoid: [] });
  place(g, p, A.x, A.z, yaw);
  // the lash takes the first bird on the line and nothing beside it
  const near = offLine(A, yaw, 3, 0), behind = offLine(A, yaw, 5.5, 0), beside = offLine(A, yaw, 3, 2.2);
  const b1 = dummy(g, near.x, near.z), b2 = dummy(g, behind.x, behind.z), b3 = dummy(g, beside.x, beside.z);
  press(g, p, BTN.ATTACK, yaw, 0.1);
  assert.deepEqual([b1.hp, b2.hp, b3.hp], [b1.maxHp - a.dmg, b2.maxHp, b3.maxHp]);
  Birds.clear(g);

  // the yank
  press(g, p, BTN.ABILITY, yaw, 0.6);
  const nope = events(g, 'nope')[0];
  assert.deepEqual([nope._to, nope.why], [p.id, 'No bird in reach'], 'nothing to pull: only the Tongue is told');
  assert.ok(p.cd.ability <= 0, 'and a miss costs next to nothing');
  const far = bird(g, B.x, B.z);
  const charge = p.superCharge;
  press(g, p, BTN.ABILITY, yaw);
  const d = dist(far, A.x, A.z);
  assert.ok(d > 1.6 && d < 2.8, `hauled from 11 m to arm's length (${d.toFixed(1)} m)`);
  assert.ok(far.stun >= ab.stun - 0.1, 'and left reeling');
  assert.ok(Math.abs(p.cd.ability - ab.cd) < 0.1);
  assert.ok(Math.abs(p.superCharge - charge - SUPER_PER_HIT) < 1e-9, 'a yank counts as a hit');
  assert.deepEqual(events(g, 'tongue').map((e) => [e.id, e.b]), [[p.id, far.id]]);

  // too heavy to haul: the big gull gets a face full of tongue instead
  Birds.clear(g); p.cd.ability = 0;
  const gull = bird(g, B.x, B.z, 'megaGull');
  press(g, p, BTN.ABILITY, yaw);
  assert.ok(dist(gull, B.x, B.z) < 0.5, 'it stays where it is');
  assert.equal(gull.hp, gull.maxHp - 30);
  assert.ok(gull.slow > 1.5);
});

test('Tongue in a raid: an egg lifted from across the yard - in reach and in plain sight only', () => {
  const setup = (opts = {}) => {
    const g = toRaid(puppetGame(5, { noCuckoo: true }));
    Birds.clear(g);
    if (opts.rules) g.rules = { ...g.rules, ...opts.rules };
    dbg(g, 'bank', { n: 99 }); // clear the yard so there is exactly one egg to aim at
    const p = P(g, 1);
    const line = findLine(g, { dist: opts.dist ?? 12, blocked: !!opts.blocked, margin: opts.blocked ? 0.5 : 0, avoid: [] });
    place(g, p, line.A.x, line.A.z, line.yaw);
    const e = looseAt(g, clutch(g, EGG.CRATE)[0], line.B.x, line.B.z);
    step(g, 0.1);
    g.flush();
    input(p, { b: BTN.ABILITY, ax: line.B.x, az: line.B.z }); step(g); input(p, {});
    return { g, p, e, line };
  };
  assert.equal(BASE_RULES.tongueRange, 14);
  const ok = setup();
  assert.deepEqual(ok.p.carry, [ok.e.id], 'snatched from twelve metres without taking a step');
  assert.ok(dist(ok.p, ok.line.A.x, ok.line.A.z) < 0.2);
  assert.deepEqual(events(ok.g, 'tongue').map((e) => [e.id, e.egg]), [[ok.p.id, ok.e.id]]);
  assert.ok(Math.abs(ok.p.cd.ability - ROLE_DEFS.tongue.ability.cd) < 0.1);
  checkEggs(ok.g);
  // hands full now: a second egg in reach stays where it is
  const second = looseAt(ok.g, clutch(ok.g, EGG.CRATE)[0], ok.line.B.x, ok.line.B.z);
  step(ok.g, 0.1);
  ok.p.cd.ability = 0; ok.g.flush();
  input(ok.p, { b: BTN.ABILITY, ax: ok.line.B.x, az: ok.line.B.z }); step(ok.g); input(ok.p, {});
  assert.equal(second.state, EGG.LOOSE);
  assert.equal(events(ok.g, 'nope')[0].why, 'Hands full');

  const far = setup({ dist: 20 });
  assert.equal(far.e.state, EGG.LOOSE);
  assert.equal(events(far.g, 'nope')[0].why, 'No egg in reach');
  const poll = applyModifiers(BASE_RULES, [pollById('paint-or-tongue').b]);
  assert.equal(poll.tongueRange, 28);
  const reach = setup({ dist: 20, rules: { tongueRange: poll.tongueRange } });
  assert.deepEqual(reach.p.carry, [reach.e.id], 'with "twice the tongue" voted in, twenty metres is in reach');

  const wall = setup({ dist: 10, blocked: true });
  assert.equal(wall.e.state, EGG.LOOSE);
  assert.equal(events(wall.g, 'nope')[0].why, 'Something is in the way');
});

test('Tongue\'s super, Reel In: every loose egg nearby comes to hand - one in the arms, the rest at the feet', () => {
  const g = arena(5);
  const p = P(g, 1), R = ROLE_DEFS.tongue.superRadius;
  const { A, yaw } = findLine(g, { dist: 8, avoid: [] });
  place(g, p, A.x, A.z, yaw);
  const src = clutch(g, EGG.NEST);
  const nearEggs = [offLine(A, yaw, 6, 0), offLine(A, yaw, 4, 3), offLine(A, yaw, -5, -2)].map((s, i) => looseAt(g, src[i], s.x, s.z));
  const out = offLine(A, yaw, R + 5, 0);
  const farEgg = looseAt(g, src[3], out.x, out.z);
  p.superCharge = 1;
  press(g, p, BTN.SUPER, yaw);
  const ev = events(g, 'super')[0];
  assert.deepEqual([ev.k, ev.eggs.slice().sort()], ['reel', nearEggs.map((e) => e.id).sort()]);
  assert.equal(p.carry.length, 1);
  const piled = nearEggs.filter((e) => e.state === EGG.LOOSE);
  assert.equal(piled.length, 2);
  for (const e of piled) assert.ok(Math.hypot(e.x - A.x, e.z - A.z) < 1.2 && e.rest, 'set down gently within arm\'s reach');
  assert.deepEqual([farEgg.x, farEgg.z], [out.x, out.z], 'an egg out of range is not touched');
  assert.equal(p.day.carried, 1);
  checkEggs(g);
});

// --- Tail -------------------------------------------------------------------------------
test('Tail: a sweep that clears a space, a brace that turns blows, and the Slam', () => {
  const g = arena(5);
  const p = P(g, 2), def = ROLE_DEFS.tail, a = def.attack;
  assert.equal(p.role, 'tail');
  const { A, yaw } = findLine(g, { dist: 12, avoid: [] });
  place(g, p, A.x, A.z, yaw);
  // the sweep takes everything in a wide arc in front, and shoves it back
  const l = { x: A.x + Math.sin(yaw + 1) * 2.2, z: A.z + Math.cos(yaw + 1) * 2.2 }, r = { x: A.x + Math.sin(yaw - 1) * 2.2, z: A.z + Math.cos(yaw - 1) * 2.2 };
  const back = offLine(A, yaw, -2.5, 0);
  const bl = dummy(g, l.x, l.z), br = dummy(g, r.x, r.z), bb = dummy(g, back.x, back.z);
  press(g, p, BTN.ATTACK, yaw);
  assert.deepEqual([bl.hp, br.hp, bb.hp], [bl.maxHp - a.dmg, br.maxHp - a.dmg, bb.maxHp], 'both birds in front, not the one behind');
  assert.ok(Math.hypot(bl.kvx, bl.kvz) > 3, 'knocked back');
  Birds.clear(g);
  step(g, a.cd + 0.1);

  // braced: a wall, not a weapon
  input(p, { b: BTN.ABILITY | BTN.ATTACK, yaw, mz: 1 });
  const x0 = p.body.x, z0 = p.body.z;
  step(g, 1);
  assert.equal(p.brace, true);
  assert.ok(p.flags & PF.BRACE, 'and everybody can see it');
  assert.equal(events(g, 'attack').filter((e) => e.id === p.id).length, 1, 'no swinging while dug in');
  const crawl = Math.hypot(p.body.x - x0, p.body.z - z0);
  const took = Players.damagePlayer(g, p, 40, { bird: true });
  assert.ok(Math.abs(took - 40 * (1 - def.ability.reduce)) < 1e-9, `a 40 point blow lands as ${took}`);
  input(p, { yaw, mz: 1 }); const x1 = p.body.x, z1 = p.body.z; step(g, 1);
  assert.equal(p.brace, false);
  assert.ok(Math.hypot(p.body.x - x1, p.body.z - z1) > crawl * 1.6, 'braced, the Tail barely moves');
  input(p, { yaw }); step(g, 0.3);

  // the Slam
  const c = { x: p.body.x, z: p.body.z };
  const inR = [0, 2.1, 4.2].map((t) => dummy(g, c.x + Math.sin(t) * (def.superRadius - 2), c.z + Math.cos(t) * (def.superRadius - 2)));
  const outR = dummy(g, c.x + Math.sin(1) * (def.superRadius + 3), c.z + Math.cos(1) * (def.superRadius + 3));
  for (const b of inR) b.stun = 0;
  p.superCharge = 1;
  press(g, p, BTN.SUPER, yaw);
  const ev = events(g, 'super').find((e) => e.k === 'slam');
  assert.deepEqual([ev.id, ev.n, ev.r], [p.id, 3, def.superRadius]);
  for (const b of inR) { assert.equal(b.hp, b.maxHp - 42); assert.ok(b.stun >= 1.7, 'stunned'); assert.ok(Math.hypot(b.kvx, b.kvz) > 10, 'and sent flying'); }
  assert.equal(outR.hp, outR.maxHp);
});

test('Tail Slam in a raid is not quiet: the whole yard comes to look', () => {
  const g = toRaid(puppetGame(5, { noCuckoo: true }));
  const p = P(g, 2);
  const posted = g.birds.filter((b) => dist(b, p.body.x, p.body.z) < 30);
  const calm = g.birds.every((b) => !(b.boost > 0));
  assert.ok(calm);
  p.superCharge = 1;
  input(p, { b: BTN.SUPER }); step(g); input(p, {});
  assert.equal(events(g, 'super')[0].k, 'slam');
  const near = g.birds.filter((b) => dist(b, p.body.x, p.body.z) < 30);
  assert.ok(near.length === posted.length);
  assert.ok(near.every((b) => b.boost > 0), 'every bird within earshot is up and looking');
});

// --- Eyes -------------------------------------------------------------------------------
test('Eyes: a long shot that walls stop, a mark that makes every blow count for more', () => {
  const g = arena(5);
  const p = P(g, 3), def = ROLE_DEFS.eyes, a = def.attack;
  assert.equal(p.role, 'eyes');
  const { A, B, yaw } = findLine(g, { dist: 22, avoid: [] });
  place(g, p, A.x, A.z, yaw);
  const target = dummy(g, B.x, B.z, 'megaGull');
  press(g, p, BTN.ATTACK, yaw, 0.2);
  assert.equal(target.hp, target.maxHp, 'the pea is still in the air');
  assert.equal(events(g, 'shot').length, 1);
  step(g, 0.5);
  assert.equal(target.hp, target.maxHp - a.dmg, 'twenty-two metres: no other chameleon reaches a third of that');
  assert.equal(events(g, 'shotHit')[0].w, 'bird');
  // the mark
  press(g, p, BTN.ABILITY, yaw);
  assert.deepEqual(events(g, 'mark').map((e) => [e.id, e.b, e.t, e._to]), [[p.id, target.id, def.ability.time, undefined]], 'the whole posse sees the tag');
  assert.ok(target.marked > def.ability.time - 0.1);
  const hp = target.hp;
  assert.ok(Math.abs(Birds.damageBird(g, target, 20, { by: 'p2' }) - 20 * def.ability.bonus) < 1e-9, 'anyone\'s blow lands harder on a marked bird');
  assert.ok(Math.abs(hp - target.hp - 27) < 1e-9);
  step(g, def.ability.time + 0.2);
  assert.ok(target.marked <= 0, 'and the mark wears off');

  // a wall stops a shot
  const w = arena(5);
  const q = P(w, 3);
  const line = findLine(w, { dist: 12, blocked: true, margin: 0.6, avoid: [] });
  place(w, q, line.A.x, line.A.z, line.yaw);
  const hidden = dummy(w, line.B.x, line.B.z);
  press(w, q, BTN.ATTACK, line.yaw, 0.8);
  assert.equal(hidden.hp, hidden.maxHp);
  assert.equal(events(w, 'shotHit')[0].w, 'wall');
  assert.equal(q.superCharge, 0);
});

test('Eyes\' super, Quick Draw: time slows, up to five birds are marked, and one burst drops the lot', () => {
  const g = arena(5);
  const p = P(g, 3), def = ROLE_DEFS.eyes;
  const { A, yaw } = findLine(g, { dist: 16, avoid: [] });
  place(g, p, A.x, A.z, yaw);
  const spots = [[6, 0], [8, 3], [8, -3], [10, 1.5], [12, -1.5], [15, 0]].map(([d, s]) => offLine(A, yaw, d, s));
  const flock = spots.filter((s) => !g.world.sightBlocked(A.x, A.z, s.x, s.z)).map((s) => dummy(g, s.x, s.z));
  assert.equal(flock.length, 6, 'six birds in plain view');
  p.superCharge = 1;
  const t0 = g.time;
  press(g, p, BTN.SUPER, yaw);
  const ev = events(g, 'super')[0];
  assert.equal(ev.k, 'quick');
  assert.equal(ev.marks.length, def.superMarks, 'five marks, not six');
  assert.deepEqual(ev.marks, flock.slice(0, 5).map((b) => b.id), 'the nearest five');
  step(g, 0.5);
  assert.equal(g.timeScale, 0.35, 'the world slows for everyone');
  assert.ok(g.time - t0 < 0.5 * 0.4, 'half a second of the clock is a fifth of a second of the fight');
  assert.equal(events(g, 'quickShot').length, 0, 'the marks hang a beat before the burst');
  assert.ok(until(g, () => events(g, 'quickShot').length > 0, 2));
  assert.equal(events(g, 'quickShot')[0].n, 5);
  for (const b of flock.slice(0, 5)) assert.ok(b.maxHp - b.hp >= 95, 'each takes a shot that would floor most birds');
  assert.equal(flock[5].hp, flock[5].maxHp);
  step(g, 2);
  assert.equal(g.timeScale, 1, 'and time picks up again');
});

test('Quick Draw in a raid fires sleepy darts: birds drop where they stand and nobody raises the alarm', () => {
  const g = toRaid(puppetGame(5, { noCuckoo: true }));
  Birds.clear(g);
  const p = P(g, 3);
  const { A, B, yaw } = findLine(g, { dist: 12, avoid: [] });
  place(g, p, A.x, A.z, yaw);
  const sentry = Birds.addBird(g, 'sentry', B.x, B.z, { yaw: yaw + Math.PI * 0.5, arc: 0, sweep: 0, mode: 'post', gang: g.nest.gang });
  sentry.nest = g.nest;
  p.superCharge = 1;
  input(p, { b: BTN.SUPER }); step(g); input(p, {});
  assert.ok(until(g, () => events(g, 'quickShot').length > 0, 3));
  assert.ok(sentry.stun > 5, 'out cold for a good few seconds');
  assert.equal(sentry.hp, sentry.maxHp, 'and unharmed');
  step(g, 3);
  assert.equal(g.sub, 'sneak');
  assert.equal(events(g, 'alarm').length, 0);
});

// --- Scales -----------------------------------------------------------------------------
test('Scales in a raid: a friend across the yard repainted to match the ground they stand on', () => {
  const g = toRaid(puppetGame(5, { noCuckoo: true }));
  Birds.clear(g);
  const p = P(g, 4), mate = P(g, 1), ab = ROLE_DEFS.scales.ability;
  assert.equal(p.role, 'scales');
  const { A, B, yaw } = findLine(g, { dist: 20, avoid: [] });
  place(g, p, A.x, A.z, yaw); place(g, mate, B.x, B.z);
  step(g, 0.1);
  assert.equal(Players.camoFor(g, mate), 0, 'bare skin on painted ground');
  input(p, { b: BTN.ABILITY, ax: B.x, az: B.z }); step(g); input(p, {});
  assert.deepEqual(events(g, 'touchup').map((e) => [e.id, e.to]), [[p.id, mate.id]]);
  assert.ok(Players.camoFor(g, mate) > 0.9, `from twenty metres, a coat that matches where they are (${Players.camoFor(g, mate).toFixed(2)})`);
  assert.equal(events(g, 'painted').find((e) => e.id === mate.id).by, p.id);
  assert.ok(Math.abs(p.cd.ability - ab.cd) < 0.1);
  assert.ok(ab.range > 20);
  // not through a wall, and not at nobody
  const g2 = toRaid(puppetGame(5, { noCuckoo: true }));
  Birds.clear(g2);
  const q = P(g2, 4), m2 = P(g2, 1);
  const wall = findLine(g2, { dist: 10, blocked: true, margin: 0.6, avoid: [] });
  place(g2, q, wall.A.x, wall.A.z, wall.yaw); place(g2, m2, wall.B.x, wall.B.z);
  for (const o of g2.list()) if (o !== q && o !== m2) place(g2, o, g2.nest.staging.x, g2.nest.staging.z);
  step(g2, 0.1);
  input(q, { b: BTN.ABILITY, ax: wall.B.x, az: wall.B.z }); step(g2); input(q, {});
  assert.equal(m2.paint, null);
  assert.equal(events(g2, 'nope')[0].why, 'Something is in the way');
});

test('Scales in a fight: Mend heals and shields whoever is close, and Colour Bomb makes them vanish', () => {
  const g = arena(6);
  const p = P(g, 4), def = ROLE_DEFS.scales, ab = def.ability;
  const { A, yaw } = findLine(g, { dist: 14, avoid: [] });
  place(g, p, A.x, A.z, yaw);
  const close = P(g, 1), edge = P(g, 2), far = P(g, 3);
  const s1 = offLine(A, yaw, 3, 0), s2 = offLine(A, yaw, ab.radius - 1, 0), s3 = offLine(A, yaw, def.superRadius + 4, 0);
  place(g, close, s1.x, s1.z); place(g, edge, s2.x, s2.z); place(g, far, s3.x, s3.z);
  for (const o of [5, 6]) place(g, P(g, o), s3.x, s3.z);
  for (const o of [p, close, edge, far]) o.hp = o.maxHp * 0.4;
  press(g, p, BTN.ABILITY, yaw);
  const mend = events(g, 'mend')[0];
  assert.deepEqual([mend.id, mend.n], [p.id, 3], 'the Painter, and the two within reach');
  for (const o of [p, close, edge]) { assert.equal(o.hp, o.maxHp * 0.4 + ab.heal); assert.ok(o.shield > ab.shield - 1); }
  assert.deepEqual([far.hp, far.shield], [far.maxHp * 0.4, 0]);
  assert.equal(Players.damagePlayer(g, close, 20, { bird: true }), 0, 'the shield soaks the next blow');
  assert.equal(close.hp, close.maxHp * 0.4 + ab.heal);
  assert.ok(close.flags & PF.SHIELD || (step(g), close.flags & PF.SHIELD), 'and it shows');
  step(g, 9);
  assert.equal(close.shield, 0, 'a shield does not last');

  // the bomb
  const pecker = bird(g, s1.x + 1.5, s1.z);
  step(g, 0.3);
  p.superCharge = 1;
  press(g, p, BTN.SUPER, yaw);
  const bomb = events(g, 'super').find((e) => e.k === 'bomb');
  assert.deepEqual(bomb.ids.slice().sort(), [close.id, edge.id, p.id].sort());
  for (const o of [p, close, edge]) {
    assert.ok(o.hidden > def.superTime - 0.1 && o.paint, 'painted and gone');
    assert.equal(Players.camoFor(g, o), 1);
    assert.equal(Birds.validTarget(o), false, 'no bird can pick them out');
    assert.ok(o.flags & PF.HIDDEN || (step(g), o.flags & PF.HIDDEN));
  }
  assert.equal(far.hidden, 0);
  const mine = (e) => [p.id, close.id, edge.id].includes(e.id);
  for (const o of [far, P(g, 5), P(g, 6)]) o.dazed = 999; // leave the bird nobody else to go for
  g.flush();
  step(g, def.superTime - 1);
  assert.equal(events(g, 'hurt').filter(mine).length, 0, 'a bird an arm\'s length away cannot find any of them');
  assert.ok(pecker.hp > 0 && pecker.state !== BS.DOWN);
  step(g, 1.1);
  assert.ok(close.hidden <= 0, 'for seven seconds');
  assert.ok(until(g, () => events(g, 'hurt').some(mine), 10), 'and then it can');
});

// --- staying in the game ----------------------------------------------------------------
test('knocked flat is not knocked out: a dazed chameleon drops its eggs, sees stars, and gets back up', () => {
  const g = arena(5);
  const p = P(g, 2);
  const { A, yaw } = findLine(g, { dist: 6, avoid: [] });
  place(g, p, A.x, A.z, yaw);
  const eggs = clutch(g, EGG.NEST).slice(0, 2);
  for (const e of eggs) assert.ok(Eggs.pickUp(g, p, looseAt(g, e, A.x, A.z)));
  const took = Players.damagePlayer(g, p, p.maxHp + 50, { bird: true, by: 1 });
  assert.ok(took > 0);
  assert.equal(p.dazed, Players.DAZE_TIME);
  assert.equal(p.carry.length, 0);
  assert.ok(eggs.every((e) => e.state === EGG.LOOSE), 'the eggs spill where it fell');
  assert.deepEqual(events(g, 'dazed').map((e) => [e.id, e.t, e._to]), [[p.id, Players.DAZE_TIME, undefined]]);
  assert.equal(Players.damagePlayer(g, p, 50, { bird: true }), 0, 'nobody kicks a chameleon that is down');
  assert.equal(Birds.validTarget(p), false);
  input(p, { b: BTN.ATTACK, yaw, mz: 1 });
  const x0 = p.body.x;
  step(g, 2);
  assert.ok(p.flags & PF.DAZED);
  assert.equal(events(g, 'attack').length, 0);
  assert.ok(Math.abs(p.body.x - x0) < 0.05, 'it can neither fight nor walk');
  step(g, Players.DAZE_TIME - 2 + 0.1);
  assert.equal(p.dazed, 0);
  assert.ok(p.hp >= p.maxHp * 0.5, 'back on its feet with half its health');
  assert.ok(p.invuln > 1, 'and a moment\'s grace');
  assert.equal(Players.damagePlayer(g, p, 30, { bird: true }), 0);
  assert.equal(g.players.has(p.id), true);
  assert.equal(p.team, TEAM.POSSE);
  step(g, 0.2);
  assert.ok(events(g, 'attack').length > 0, 'and straight back into it');
  checkEggs(g);
});

test('the hoard is sat on: nobody lifts an egg from under her until she is knocked down or drawn off', () => {
  const g = arena(5);
  const h = g.nest.hoard, p = P(g, 1);
  const sitter = bird(g, h.x + 0.4, h.z, 'sitter');
  sitter.stun = 0; sitter.mode = 'guard';
  for (const o of g.list()) if (o !== p) place(g, o, g.nest.staging.x, g.nest.staging.z);
  place(g, p, h.x - 2.2, h.z, Math.PI / 2);
  step(g, 0.2);
  assert.equal(hoardSatOn(g), true);
  assert.equal(g.state.sat, 1);
  assert.deepEqual([p.prompt[0], p.prompt[3]], ['locked', 'sat on']);
  input(p, { b: BTN.INTERACT }); step(g, 1.5); input(p, {});
  assert.equal(p.carry.length, 0);
  const inHoard = clutch(g, EGG.HOARD).length;
  assert.ok(inHoard > 0);
  // floor her
  sitter.invuln = 0;
  Birds.damageBird(g, sitter, sitter.maxHp + 1, { by: 'p2' });
  assert.equal(sitter.state, BS.DOWN);
  p.invuln = 99; // the test is about the hoard, not about what else is pecking at this chameleon
  place(g, p, h.x - 2.2, h.z, Math.PI / 2);
  step(g, 0.2);
  assert.equal(hoardSatOn(g), false);
  assert.equal(p.prompt[0], 'pickup');
  input(p, { b: BTN.INTERACT }); step(g, 0.8); input(p, {});
  assert.equal(p.carry.length, 1, 'now the eggs come out');
  assert.equal(clutch(g, EGG.HOARD).length, inHoard - 1);
  assert.equal(events(g, 'pickup').at(-1).from, EGG.HOARD);
  checkEggs(g);
  // she gets back up, and the hoard is shut again
  assert.ok(until(g, () => sitter.state !== BS.DOWN, Birds.DOWN_TIME + 1));
  assert.equal(sitter.hp, sitter.maxHp);
});

test('a Lone Ranger still fights beside the posse; birds fight back', () => {
  const g = arena(5);
  const r = P(g, 1);
  r.team = TEAM.RANGER;
  const { A, B, yaw } = findLine(g, { dist: 4, avoid: [] });
  place(g, r, A.x, A.z, yaw);
  const target = dummy(g, B.x, B.z);
  press(g, r, BTN.ATTACK, yaw, 0.1);
  assert.equal(target.hp, target.maxHp - ROLE_DEFS.tongue.attack.dmg);
  assert.ok(r.superCharge > 0);
  assert.equal(Birds.validTarget(r), true);
  assert.equal(Players.damagePlayer(g, r, 20, { bird: true }), 20);
  press(g, r, BTN.ABILITY, yaw, 0);
  assert.equal(events(g, 'tongue').length, 1, 'with every trick it had');
});

test('a turncoat fights for the gang: it pecks its old friends, squawks the fallen back up, and stashes eggs in the hoard', () => {
  const g = arena(6, { noCuckoo: false, forceCuckoo: 'p1' });
  const t = P(g, 1), victim = P(g, 2), h = g.nest.hoard;
  t.team = TEAM.BIRD; t.swaps = 0; // as the fire leaves a Cuckoo it has voted out
  const { A, B, yaw } = findLine(g, { dist: 1.8, avoid: [] });
  place(g, t, A.x, A.z, yaw); place(g, victim, B.x, B.z, yaw + Math.PI);
  for (const o of g.list()) if (o !== t && o !== victim) place(g, o, g.nest.staging.x, g.nest.staging.z);
  // birds are on its side now
  assert.equal(Birds.validTarget(t), false);
  assert.equal(Players.damagePlayer(g, t, 30, { bird: true }), 0);
  const hp = victim.hp;
  press(g, t, BTN.ATTACK, yaw, 0.1);
  assert.equal(victim.hp, hp - 14, 'a peck lands on a loyal rider');
  assert.equal(events(g, 'attack').at(-1).k, 'peck');
  // and the posse can hit back
  const thp = t.hp;
  press(g, victim, BTN.ATTACK, yaw + Math.PI, 0.1);
  assert.equal(t.hp, thp - ROLE_DEFS.tail.attack.dmg);
  assert.equal(Players.damagePlayer(g, t, 500, { posse: true, by: victim.id }) > 0, true);
  assert.equal(t.dazed, Players.TURNCOAT_DOWN, 'floored for as long as any bird');
  step(g, Players.TURNCOAT_DOWN + 0.2);
  assert.equal(t.dazed, 0);
  assert.equal(t.team, TEAM.BIRD, 'and back up on the same side');

  // squawk: fallen birds nearby get straight back up
  place(g, victim, g.nest.staging.x, g.nest.staging.z);
  const fallen = bird(g, A.x + 3, A.z);
  Birds.down(g, fallen);
  assert.equal(fallen.state, BS.DOWN);
  step(g, 0.1);
  press(g, t, BTN.ABILITY, yaw, 0.1);
  assert.equal(events(g, 'squawk').at(-1).n, 1);
  assert.notEqual(fallen.state, BS.DOWN);
  assert.equal(fallen.hp, fallen.maxHp);

  // an egg carried to the hoard is the gang's
  Birds.clear(g);
  const e = looseAt(g, clutch(g, EGG.NEST)[0], h.x - 2, h.z);
  place(g, t, h.x - 2, h.z + 0.6);
  step(g, 0.2);
  assert.equal(t.prompt[0], 'pickup');
  input(t, { b: BTN.INTERACT }); step(g, 0.5); input(t, {}); step(g, 0.2);
  assert.deepEqual(t.carry, [e.id]);
  const theirs = g.state.b;
  assert.equal(t.prompt[0], 'stash');
  input(t, { b: BTN.INTERACT }); step(g, 0.6); input(t, {}); step(g, 0.1);
  assert.equal(e.state, EGG.HOARD);
  assert.equal(g.state.b, theirs, 'an egg in a turncoat\'s arms already counted for the gang');
  assert.deepEqual(events(g, 'hoarded').at(-1).id, t.id);
  checkEggs(g);
});
