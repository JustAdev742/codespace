// EGGS ARE FRAGILE: the state machine, the damage rules, and the crate.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { puppetGame, toTrail, P, step, until, events, input, place, checkEggs, dbg, standAtCrate } from '../helpers.mjs';
import * as Eggs from '../../src/sim/eggs.js';
import { EGG, CAUSE, BTN, TEAM, DT } from '../../src/shared/constants.js';

const crateEgg = (g, i = 0) => Eggs.crateEggs(g)[i];
const groundAt = (g, p) => g.world.heightAt(p.body.x, p.body.z);
const CAUSES = new Set(Object.values(CAUSE));

test('a session starts with the stake in the crate, and the books balance', () => {
  const g = toTrail(puppetGame(5));
  assert.equal(g.crate.count, g.rules.startEggs);
  assert.equal(Eggs.crateEggs(g).length, g.rules.startEggs);
  for (const e of Eggs.crateEggs(g)) { assert.equal(e.state, EGG.CRATE); assert.equal(e.hp, 2); assert.equal(e.fake, false); }
  checkEggs(g);
});

test('pick up, hand over, deposit: an egg is always in exactly one place', () => {
  const g = toTrail(puppetGame(5));
  const a = P(g, 1), b = P(g, 3), e = crateEgg(g);
  assert.ok(Eggs.pickUp(g, a, e));
  assert.equal(e.state, EGG.CARRIED); assert.equal(e.holder, a.id); assert.deepEqual(a.carry, [e.id]); assert.equal(g.crate.count, 4);
  checkEggs(g);
  assert.ok(Eggs.handOff(g, a, b));
  assert.deepEqual(a.carry, []); assert.deepEqual(b.carry, [e.id]); assert.equal(e.holder, b.id);
  checkEggs(g);
  assert.ok(Eggs.deposit(g, b));
  assert.equal(e.state, EGG.CRATE); assert.equal(g.crate.count, 5); assert.deepEqual(b.carry, []);
  checkEggs(g);
  assert.equal(events(g, 'pickup').length, 1); assert.equal(events(g, 'handoff').length, 1); assert.equal(events(g, 'deposit').length, 1);
});

test('Tail carries two, everyone else one; nobody carries anything with the Golden Egg', () => {
  const g = toTrail(puppetGame(5));
  const tongue = P(g, 1), tail = P(g, 2);
  assert.equal(tongue.role, 'tongue'); assert.equal(tail.role, 'tail');
  assert.ok(Eggs.pickUp(g, tongue, crateEgg(g)));
  assert.equal(Eggs.pickUp(g, tongue, crateEgg(g)), false, 'a second egg should be refused');
  assert.ok(Eggs.pickUp(g, tail, crateEgg(g)));
  assert.ok(Eggs.pickUp(g, tail, crateEgg(g)));
  assert.equal(Eggs.pickUp(g, tail, crateEgg(g)), false);
  const gold = Eggs.createEgg(g, { kind: 1, x: 0, y: 0, z: 0 });
  assert.equal(gold.hp, 3);
  assert.equal(Eggs.pickUp(g, tail, gold), false, 'hands full');
  const eyes = P(g, 3);
  assert.ok(Eggs.pickUp(g, eyes, gold));
  assert.equal(Eggs.pickUp(g, eyes, crateEgg(g)), false, 'the Golden Egg takes both arms');
  assert.equal(Eggs.deposit(g, eyes), false, 'the Golden Egg never rides in the crate');
  checkEggs(g);
});

test('damage steps intact -> cracked -> smashed, and every step says why', () => {
  const g = toTrail(puppetGame(5));
  const e = crateEgg(g);
  assert.ok(Eggs.damageEgg(g, e, 1, CAUSE.JOLT, 'p1'));
  assert.equal(e.hp, 1); assert.equal(e.state, EGG.CRATE);
  const crack = events(g, 'eggCrack')[0];
  assert.equal(crack.id, e.id); assert.equal(crack.cause, CAUSE.JOLT); assert.equal(crack.by, 'p1');
  assert.ok(Eggs.damageEgg(g, e, 1, CAUSE.CRASH, 'p2'));
  assert.equal(e.hp, 0); assert.equal(e.state, EGG.SMASHED); assert.equal(g.crate.count, 4);
  assert.equal(events(g, 'eggSmash')[0].cause, CAUSE.CRASH);
  assert.equal(Eggs.damageEgg(g, e, 1, CAUSE.CRASH), false, 'a smashed egg cannot be hurt again');
  assert.equal(g.crate.cracksToday, 2);
  checkEggs(g);
});

test('a fake is a painted stone: it never cracks', () => {
  const g = toTrail(puppetGame(5));
  const e = crateEgg(g);
  e.fake = true;
  assert.equal(Eggs.damageEgg(g, e, 2, CAUSE.CRASH), false);
  assert.equal(e.hp, 2); assert.equal(e.state, EGG.CRATE);
});

test('the Golden Egg takes three knocks, with a breath between them', () => {
  const g = toTrail(puppetGame(5));
  const gold = Eggs.createEgg(g, { kind: 1, x: 0, y: 5, z: 0 });
  let broken = null;
  g.onGoldenBroken = (cause) => { broken = cause; };
  assert.ok(Eggs.damageEgg(g, gold, 1, CAUSE.HIT));
  assert.equal(gold.hp, 2);
  assert.equal(Eggs.damageEgg(g, gold, 1, CAUSE.HIT), false, 'guarded for a moment after a knock');
  gold.guard = 0;
  assert.ok(Eggs.damageEgg(g, gold, 1, CAUSE.FALL)); assert.equal(gold.hp, 1);
  gold.guard = 0;
  assert.ok(Eggs.damageEgg(g, gold, 1, CAUSE.DROP));
  assert.equal(gold.state, EGG.SMASHED); assert.equal(broken, CAUSE.DROP);
  // one catastrophic blow costs two knocks, never all three
  const g2 = toTrail(puppetGame(5));
  const gold2 = Eggs.createEgg(g2, { kind: 1 });
  Eggs.damageEgg(g2, gold2, 5, CAUSE.PLANE_CRASH);
  assert.equal(gold2.hp, 1);
});

test('a dropped egg cracks by how hard it lands; a set-down egg does not', () => {
  const g = toTrail(puppetGame(5));
  const p = P(g, 1);
  place(g, p, p.body.x + 12, p.body.z + 12);
  const y0 = groundAt(g, p);
  const drop = (h) => {
    const e = Eggs.createEgg(g, {});
    Eggs.setState(g, e, EGG.LOOSE, { x: p.body.x + 3 + h, y: g.world.heightAt(p.body.x + 3 + h, p.body.z) + Eggs.EGG_R + h, z: p.body.z });
    until(g, () => e.state !== EGG.LOOSE || e.rest, 6);
    return e;
  };
  assert.equal(drop(0.4).hp, 2, 'a short drop is safe');
  assert.equal(drop(2.2).hp, 1, 'a real drop cracks');
  assert.equal(drop(6).state, EGG.SMASHED, 'a long fall smashes');
  const cause = [...events(g, 'eggCrack'), ...events(g, 'eggSmash')].map((e) => e.cause);
  assert.deepEqual([...new Set(cause)], [CAUSE.DROP]);
  // carried, then set down gently
  const e = crateEgg(g);
  Eggs.pickUp(g, p, e);
  assert.ok(Eggs.setDown(g, p));
  assert.equal(e.state, EGG.LOOSE); assert.equal(e.rest, true); assert.equal(e.hp, 2);
  assert.ok(Math.abs(e.y - (g.world.heightAt(e.x, e.z) + Eggs.EGG_R)) < 0.01);
  assert.ok(y0 === y0);
  checkEggs(g);
});

test('a tossed egg lands hard unless a friend catches it', () => {
  const g = toTrail(puppetGame(5));
  const thrower = P(g, 1), catcher = P(g, 3);
  place(g, thrower, -40, 380, 0); // facing +z
  place(g, catcher, -80, 380);
  const e = crateEgg(g);
  Eggs.pickUp(g, thrower, e);
  thrower.aimYaw = 0;
  assert.ok(Eggs.toss(g, thrower));
  assert.equal(e.state, EGG.LOOSE); assert.equal(e.rest, false);
  until(g, () => e.rest || e.state !== EGG.LOOSE, 5);
  assert.equal(e.hp, 1, 'an uncaught toss cracks the egg');
  // again, with somebody standing where it comes down
  const e2 = crateEgg(g);
  Eggs.pickUp(g, thrower, e2);
  place(g, thrower, -40, 380, 0);
  place(g, catcher, -40, 380 + 3.2, Math.PI);
  step(g, 0.6); // toss cooldown
  thrower.aimYaw = 0;
  assert.ok(Eggs.toss(g, thrower));
  until(g, () => e2.state === EGG.CARRIED || e2.rest, 5);
  assert.equal(e2.state, EGG.CARRIED); assert.equal(e2.holder, catcher.id); assert.equal(e2.hp, 2);
  assert.equal(events(g, 'catch').length, 1);
  // thrown at a stone pillar from three paces: it cracks on the stone, and that is the knock -
  // the ground under the pillar does not get a second go at it
  const e3 = crateEgg(g);
  const pillar = { x: 100, z: -383 }; // one of the Roost's ring
  place(g, thrower, pillar.x, pillar.z - 3.4, 0);
  place(g, catcher, -40, 380);
  step(g, 0.6);
  assert.ok(g.world.sightBlocked(thrower.body.x, thrower.body.z, pillar.x, pillar.z + 2), 'the pillar is where the map says');
  Eggs.pickUp(g, thrower, e3);
  thrower.aimYaw = 0;
  g.flush();
  assert.ok(Eggs.toss(g, thrower));
  input(thrower, { mz: -1 }); // and walks off, or it would bounce straight back into their arms
  until(g, () => e3.rest || e3.state !== EGG.LOOSE, 5);
  input(thrower, {});
  assert.deepEqual([e3.state, e3.hp], [EGG.LOOSE, 1], 'one throw, one knock');
  assert.equal(events(g, 'eggCrack').filter((x) => x.id === e3.id).length, 1);
  assert.ok(e3.z < pillar.z - 1.4, 'it came back off the stone');
  // dropped where you stand, the same egg takes no harm at all: a drop is not a throw
  const e4 = crateEgg(g);
  Eggs.pickUp(g, thrower, e4);
  Eggs.dropAll(g, thrower, CAUSE.HIT);
  until(g, () => e4.rest, 3);
  assert.deepEqual([e4.state, e4.hp], [EGG.LOOSE, 2]);
  checkEggs(g);
});

test('a carrier who lands hard cracks what they hold; fragile days lower the bar', () => {
  const g = toTrail(puppetGame(5));
  const p = P(g, 2); // tail: two eggs
  const a = crateEgg(g, 0), b = crateEgg(g, 1);
  Eggs.pickUp(g, p, a); Eggs.pickUp(g, p, b);
  Eggs.onCarrierLanding(g, p, Eggs.TUNE.CARRY_CRACK - 0.2);
  assert.equal(a.hp, 2); assert.equal(b.hp, 2);
  Eggs.onCarrierLanding(g, p, Eggs.TUNE.CARRY_CRACK + 0.2);
  assert.equal(a.hp, 1); assert.equal(b.hp, 1);
  assert.equal(events(g, 'eggCrack')[0].cause, CAUSE.FALL); assert.equal(events(g, 'eggCrack')[0].by, p.id);
  Eggs.onCarrierLanding(g, p, Eggs.TUNE.CARRY_SMASH + 1);
  assert.equal(a.state, EGG.SMASHED); assert.equal(b.state, EGG.SMASHED); assert.deepEqual(p.carry, []);
  // twice as fragile: the same gentle landing now cracks
  const g2 = toTrail(puppetGame(5));
  g2.rules = { ...g2.rules, fragility: 2 };
  const q = P(g2, 1), c = crateEgg(g2);
  Eggs.pickUp(g2, q, c);
  Eggs.onCarrierLanding(g2, q, Eggs.TUNE.CARRY_CRACK - 0.2);
  assert.equal(c.hp, 1);
});

test('a real fall with an egg in hand cracks it', () => {
  const g = toTrail(puppetGame(5));
  const p = P(g, 1), e = crateEgg(g);
  place(g, p, -30, 360);
  Eggs.pickUp(g, p, e);
  p.body.y += 9; p.body.ground = false; p.body.vy = 0;
  until(g, () => p.body.ground, 5);
  assert.ok(e.hp < 2, `a nine metre fall should hurt the egg (hp ${e.hp})`);
  const ev = [...events(g, 'eggCrack'), ...events(g, 'eggSmash')].find((x) => x.id === e.id);
  assert.equal(ev.cause, CAUSE.FALL);
});

// --- the crate -------------------------------------------------------------------
test('crate damage takes straw first, then intact eggs, and never a fake', () => {
  const g = toTrail(puppetGame(5));
  g.crate.straw = 1;
  assert.equal(Eggs.crackInCrate(g, 1, CAUSE.JOLT), 0);
  assert.equal(g.crate.straw, 0); assert.equal(events(g, 'strawSaved').length, 1);
  assert.equal(Eggs.crackInCrate(g, 5, CAUSE.JOLT), 5);
  assert.deepEqual(Eggs.crateEggs(g).map((e) => e.hp), [1, 1, 1, 1, 1], 'five cracks spread over five eggs before any is lost');
  assert.equal(Eggs.crackInCrate(g, 1, CAUSE.CRASH), 1);
  assert.equal(g.crate.count, 4);
  const t = Eggs.crateTally(g);
  assert.deepEqual(t, { total: 4, intact: 0, cracked: 4, fake: 0 });
  // fakes are skipped: the only real egg left takes it
  const g2 = toTrail(puppetGame(5));
  const eggs = Eggs.crateEggs(g2);
  for (const e of eggs.slice(1)) e.fake = true;
  Eggs.crackInCrate(g2, 1, CAUSE.JOLT);
  assert.equal(eggs[0].hp, 1);
  assert.deepEqual(Eggs.crateTally(g2), { total: 5, intact: 0, cracked: 1, fake: 4 });
  checkEggs(g); checkEggs(g2);
});

test('the crate reports what cracked it, how hard, and who was driving', () => {
  const g = toTrail(puppetGame(5));
  const driver = P(g, 2);
  g.crate.lastDriver = driver.id;
  Eggs.crackInCrate(g, 2, CAUSE.CRASH, 6.4);
  const hit = events(g, 'crateHit')[0];
  assert.deepEqual({ n: hit.n, cause: hit.cause, mag: hit.mag, by: hit.by }, { n: 2, cause: CAUSE.CRASH, mag: 6.4, by: driver.id });
  assert.equal(driver.day.cracks, 2);
  assert.ok(g.log.some((l) => /cracked in the crate \(crash\) with P2 driving/.test(l.text)));
});

/** Run only the crate model against a hand-set ride. */
function ride(g, secs, set) {
  const s = g.buggy.s;
  const n = Math.round(secs / DT);
  for (let i = 0; i < n; i++) { s.hit = 0; s.gPeak = 0; s.up = 1; s.contact = true; s.speed = 0; set(s, i); Eggs.updateCrate(g, DT); }
}

test('a smooth ride costs nothing; sustained rough riding fills the gauge and cracks an egg', () => {
  const g = toTrail(puppetGame(5));
  ride(g, 20, (s) => { s.gPeak = 0.8; });
  assert.equal(g.crate.cracksToday, 0); assert.equal(g.crate.stress, 0);
  ride(g, 2, (s) => { s.gPeak = 3; });
  assert.ok(g.crate.stress > 0.2 && g.crate.stress < 1, `the gauge should be filling (${g.crate.stress})`);
  assert.equal(g.crate.cracksToday, 0, 'a short rough patch is forgiven');
  ride(g, 4, (s) => { s.gPeak = 3; });
  assert.equal(g.crate.cracksToday, 1);
  assert.equal(events(g, 'crateHit')[0].cause, CAUSE.JOLT);
  // easing off lets the gauge drain
  const before = g.crate.stress;
  ride(g, 5, (s) => { s.gPeak = 0.5; });
  assert.ok(g.crate.stress < before);
});

test('a padded crate and steady hands both buy time; fragile eggs cost it', () => {
  const timeToCrack = (setup) => {
    const g = toTrail(puppetGame(5));
    setup(g);
    let t = 0;
    while (g.crate.cracksToday === 0 && t < 60) { ride(g, 0.25, (s) => { s.gPeak = 3; }); t += 0.25; }
    return t;
  };
  const base = timeToCrack(() => {});
  const padded = timeToCrack((g) => { g.rules = { ...g.rules, cratePadding: 2 }; });
  const fragile = timeToCrack((g) => { g.rules = { ...g.rules, fragility: 2 }; });
  const steadied = timeToCrack((g) => { g.buggy.seats[2] = 'p3'; g.buggy.seats[3] = 'p4'; });
  const cuckooInBack = timeToCrack((g) => { g.buggy.seats[2] = 'p3'; P(g, 3).cuckoo = true; });
  assert.ok(padded > base * 1.7, `padding should about double the time (${base} -> ${padded})`);
  assert.ok(fragile < base * 0.6, `fragility should about halve it (${base} -> ${fragile})`);
  assert.ok(steadied > base * 1.4, `two riders steadying should help (${base} -> ${steadied})`);
  assert.ok(Math.abs(cuckooInBack - base) < 0.3, 'the Cuckoo only pretends to steady the crate');
});

test('crashes crack eggs outright, by how hard, once per impact', () => {
  for (const [hit, n] of [[2, 0], [3, 1], [6, 2], [10, 3]]) {
    const g = toTrail(puppetGame(5));
    ride(g, 0.1, (s, i) => { if (i === 0) s.hit = hit; });
    assert.equal(g.crate.cracksToday, n, `a ${hit} m/s impact`);
    if (n) assert.equal(events(g, 'crateHit')[0].cause, CAUSE.CRASH);
  }
  // one crash that rings on for several ticks is still one crash
  const g = toTrail(puppetGame(5));
  ride(g, 0.5, (s) => { s.hit = 3; });
  assert.equal(g.crate.cracksToday, 1);
  // bottoming out hard is a jolt
  const g2 = toTrail(puppetGame(5));
  ride(g2, 0.05, (s, i) => { if (i === 0) s.gPeak = 4; });
  assert.equal(g2.crate.cracksToday, 1);
  assert.equal(events(g2, 'crateHit')[0].cause, CAUSE.JOLT);
});

test('a buggy on its side spills eggs onto the ground', () => {
  const g = toTrail(puppetGame(5));
  ride(g, 0.05, (s) => { s.up = 0.1; });
  const spill = events(g, 'spill')[0];
  assert.ok(spill && spill.n >= 1 && spill.n <= 3);
  assert.equal(g.crate.count, 5 - spill.n);
  assert.equal(Eggs.eggList(g, EGG.LOOSE).length, spill.n);
  checkEggs(g);
});

test('every way an egg is ever hurt names a cause the game knows how to explain', () => {
  const g = toTrail(puppetGame(5));
  Eggs.crackInCrate(g, 3, CAUSE.JOLT);
  Eggs.damageEgg(g, crateEgg(g), 1, CAUSE.ROUT);
  for (const ev of [...events(g, 'eggCrack'), ...events(g, 'eggSmash'), ...events(g, 'crateHit')]) assert.ok(CAUSES.has(ev.cause), `unknown cause "${ev.cause}"`);
});

// --- hands on the crate -----------------------------------------------------------
test('hold E at the crate to stow an egg; without one, to lift the lid and count', () => {
  const g = toTrail(puppetGame(5));
  const p = P(g, 1), e = crateEgg(g);
  Eggs.pickUp(g, p, e);
  standAtCrate(g, p);
  step(g, 0.1);
  assert.equal(p.prompt && p.prompt[0], 'deposit');
  input(p, { b: BTN.INTERACT });
  until(g, () => e.state === EGG.CRATE, 2);
  assert.equal(e.state, EGG.CRATE); assert.equal(p.day.banked, 1);
  input(p, {}); step(g, 0.1);
  assert.equal(p.prompt && p.prompt[0], 'inspect');
  g.flush();
  input(p, { b: BTN.INTERACT });
  const t0 = g.time;
  until(g, () => events(g, 'inspect').length > 0, 3);
  assert.ok(Math.abs(g.time - t0 - Eggs.INSPECT_TIME) < 0.08, `a look takes ${Eggs.INSPECT_TIME}s (took ${(g.time - t0).toFixed(2)})`);
  const info = events(g, 'crateInfo')[0];
  assert.equal(info._to, p.id, 'the count is for whoever lifted the lid');
  assert.deepEqual({ total: info.total, cracked: info.cracked }, { total: 5, cracked: 0 });
  assert.ok(!('fake' in info) && !('fakes' in info), 'lifting the lid never shows fakes');
});

test('a key held too long does one kind of thing: it never runs on into putting the egg back down, or lifting the lid', () => {
  const g = toTrail(puppetGame(5));
  const p = P(g, 1), tail = P(g, 2);
  const [a, b, c] = Eggs.crateEggs(g);
  const drop = (e, q, dx = 0.5) => Eggs.setState(g, e, EGG.LOOSE, { x: q.body.x + dx, y: groundAt(g, q) + Eggs.EGG_R, z: q.body.z, rest: true });
  place(g, p, g.buggy.s.p[0] + 20, g.buggy.s.p[2] + 12);
  place(g, tail, g.buggy.s.p[0] + 20, g.buggy.s.p[2] + 24);
  drop(a, p); drop(b, tail); drop(c, tail, -0.5);
  step(g, 0.1);
  input(p, { b: BTN.INTERACT }); input(tail, { b: BTN.INTERACT });
  step(g, 3);
  assert.deepEqual(p.carry, [a.id], 'picked up, and still in hand three seconds later');
  assert.deepEqual([p.prompt[0], p.prompt[2]], ['setdown', 0], 'the next thing on offer waits for a fresh press');
  assert.deepEqual(tail.carry.slice().sort(), [b.id, c.id].sort(), 'the Tail\'s second egg comes up on the same hold');
  assert.equal(events(g, 'setdown').length, 0);
  input(p, {}); step(g, 0.1);
  input(p, { b: BTN.INTERACT }); step(g, 0.6);
  assert.deepEqual(p.carry, [], 'let go and press again, and down it goes');
  assert.equal(events(g, 'setdown').length, 1);
  // at the crate: both eggs go in on one hold, and the lid stays shut
  input(tail, {}); step(g, 0.1);
  standAtCrate(g, tail); step(g, 0.1);
  g.flush();
  input(tail, { b: BTN.INTERACT }); step(g, 4);
  assert.deepEqual([tail.carry.length, b.state, c.state], [0, EGG.CRATE, EGG.CRATE]);
  assert.equal(events(g, 'inspect').length, 0, 'stowing an egg is not snooping in the crate');
  assert.equal(tail.day.peeks, 0, 'and nothing goes on the tally sheet that the rider did not mean');
  assert.deepEqual([tail.prompt[0], tail.prompt[2]], ['inspect', 0]);
  checkEggs(g);
});

test('a Lone Ranger and a turncoat get no prompt at the crate', () => {
  const g = toTrail(puppetGame(5));
  const ranger = P(g, 1), bird = P(g, 3), loyal = P(g, 4);
  ranger.team = TEAM.RANGER; bird.team = TEAM.BIRD;
  standAtCrate(g, ranger, -0.8); standAtCrate(g, bird, 0.8); standAtCrate(g, loyal, 0);
  step(g, 0.2);
  assert.ok(Eggs.nearCrate(g, ranger) && Eggs.nearCrate(g, bird) && Eggs.nearCrate(g, loyal));
  assert.equal(ranger.prompt, null);
  assert.equal(bird.prompt, null);
  assert.equal(loyal.prompt[0], 'inspect');
  // ...even with an egg in hand: a ranger may only set it down or hand it over
  const e = crateEgg(g);
  Eggs.setState(g, e, EGG.CARRIED, { holder: ranger.id });
  step(g, 0.2);
  assert.notEqual(ranger.prompt && ranger.prompt[0], 'deposit');
  input(ranger, { b: BTN.INTERACT }); step(g, 1.5);
  assert.notEqual(e.state, EGG.CRATE);
  checkEggs(g);
});

test('beside the buggy E climbs aboard; behind the tailgate it opens the crate', () => {
  const g = toTrail(puppetGame(5));
  const p = P(g, 1);
  const s = g.buggy.s, c = Eggs.cratePos(g);
  standAtCrate(g, p); step(g, 0.1);
  assert.equal(p.prompt[0], 'inspect');
  // level with the driver's seat, a step out to the side
  const yaw = Math.atan2(2 * (s.q[1] * s.q[3] + s.q[0] * s.q[2]), 1 - 2 * (s.q[0] * s.q[0] + s.q[1] * s.q[1]));
  place(g, p, s.p[0] + Math.cos(yaw) * 2, s.p[2] - Math.sin(yaw) * 2); step(g, 0.1);
  assert.equal(p.prompt[0], 'mount');
  assert.ok(c);
});

test('leaving a nest: what is not in the crate stays with the gang', () => {
  const g = toTrail(puppetGame(5));
  dbg(g, 'skip'); // raid
  const clutch = [...g.eggs.values()].filter((e) => e.clutch);
  assert.equal(clutch.length, 14, 'the standard clutch for five');
  dbg(g, 'bank', { n: 3 });
  Eggs.pickUp(g, P(g, 1), clutch.find((e) => e.state === EGG.NEST)); // carried, far from the buggy: dropped and left
  place(g, P(g, 1), g.nest.x, g.nest.z);
  dbg(g, 'skip');
  until(g, () => g.phase === 'campfire', 10);
  assert.equal(g.crate.count, 5 + 3);
  assert.equal(g.eggs.size, 8, 'the rest of the clutch is gone from the world');
  assert.ok([...g.eggs.values()].every((e) => !e.clutch));
  checkEggs(g);
});
