// The stealth raid: what a bird can see and hear, what fools it, and the four ways a raid ends.
// Every scene here is a real raid with the gang cleared out and one bird put where we want it.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { puppetGame, toRaid, P, step, until, events, input, place, act, dbg, PHASE, DT } from '../helpers.mjs';
import * as Players from '../../src/sim/players.js';
import * as Eggs from '../../src/sim/eggs.js';
import * as Birds from '../../src/sim/birds.js';
import { LEAVE_R } from '../../src/sim/phases/raid.js';
import { BTN, EGG, TEAM } from '../../src/shared/constants.js';
import { BS, BIRD_DEFS } from '../../src/shared/birds.js';
import { BASE_RULES, POLLS, applyModifiers } from '../../src/shared/rules.js';
import { PEBBLE_CD } from '../../src/sim/combat.js';
import { CAMO_HIDDEN, deltaE, shiftHue } from '../../src/shared/colors.js';
import { _judgement } from '../../src/sim/bots.js';
import { inNest, NEST_EDGE } from '../../src/shared/nests.js';

const ground = (g, x, z) => g.world.groundColorAt(x, z, [0, 0, 0]);
const open = (g, x, z) => {
  if (g.world.waterDepthAt(x, z) > 0) return false;
  const pos = g.world.resolveCircle({ x, z }, 0.6);
  return Math.hypot(pos.x - x, pos.z - z) < 0.01;
};
const far = (g, x, z, others, r) => others.every((p) => Math.hypot(p.body.x - x, p.body.z - z) > r);

/**
 * A raid with the gang gone, and two open spots `dist` apart with a clear line between them (or,
 * with `blocked`, a wall between them), both well away from where the rest of the posse stands.
 * Returns the game, the spots, and `bird(opts)` which posts a sentry on A looking at B.
 */
function scene({ dist = 10, blocked = false, margin = 0, n = 5, opts = {}, nestId } = {}) {
  const g = toRaid(puppetGame(n, { noCuckoo: true, ...opts }), nestId);
  Birds.clear(g);
  const nest = g.nest, w = g.world, posse = g.list();
  for (let r = 0; r < nest.r - 2; r += 3) for (let a = 0; a < 6.28; a += 0.35) {
    const ax = nest.x + Math.sin(a) * r, az = nest.z + Math.cos(a) * r;
    if (!open(g, ax, az) || !far(g, ax, az, posse, 40)) continue;
    for (let t = 0; t < 6.28; t += 0.3) {
      const bx = ax + Math.sin(t) * dist, bz = az + Math.cos(t) * dist;
      if (!open(g, bx, bz) || !far(g, bx, bz, posse, 20)) continue;
      if (w.sightBlocked(ax, az, bx, bz) !== blocked) continue;
      // with a margin, the whole patch around B has to be hidden, not just its middle
      let solid = true;
      for (let k = 0; k < 8 && solid; k++) solid = !margin || w.sightBlocked(ax, az, bx + Math.sin(k * 0.785) * margin, bz + Math.cos(k * 0.785) * margin);
      if (!solid) continue;
      // nothing that hides a chameleon by itself: reeds would muddy every test here
      let reeds = false;
      w.colliderHash.query(bx, bz, 0.1, (c) => { if (c.ghost) reeds = true; });
      if (reeds) continue;
      const A = { x: ax, z: az }, B = { x: bx, z: bz }, yaw = Math.atan2(bx - ax, bz - az);
      const bird = (o = {}) => {
        const b = Birds.addBird(g, o.kind || 'sentry', A.x, A.z, { yaw: o.yaw ?? yaw, arc: 0, sweep: 0, mode: 'post', gang: nest.gang, ...o });
        b.nest = nest;
        return b;
      };
      return { g, A, B, yaw, bird, nest };
    }
  }
  throw new Error(`no ${blocked ? 'blocked' : 'clear'} ${dist} m line in ${nest.id}`);
}
/** The real paint function, with the colour of the ground at (x, z). */
const paintFor = (g, p, x, z) => Players.applyPaint(g, p, ground(g, x, z));
const noticed = (g, id) => events(g, 'birdNotice').some((e) => e.id === id);

test('an unpainted chameleon in a sentry\'s view is noticed, spotted, squawked at - and the raid becomes a showdown', () => {
  const { g, B, bird } = scene();
  const b = bird({ alarm: 2.2 }), p = P(g, 1);
  place(g, p, B.x, B.z);
  assert.ok(until(g, () => noticed(g, p.id), 2), 'the sentry should notice');
  assert.equal(b.state, BS.SUSPICIOUS);
  assert.ok(p.seen >= 0.35 && p.exposed, 'and the player is told they are being looked at');
  assert.ok(until(g, () => events(g, 'spotted').length > 0, 2), 'then it is sure');
  assert.equal(b.state, BS.ALERT);
  assert.equal(p.stats.spotted, 1);
  const t0 = g.time;
  assert.ok(until(g, () => g.sub === 'busted', 4), 'and its squawk raises the alarm');
  assert.ok(Math.abs(g.time - t0 - 2.2) < 0.2, `the squawk took ${(g.time - t0).toFixed(2)} s of a 2.2 s warning`);
  const alarm = events(g, 'alarm')[0];
  assert.equal(alarm.how, 'seen'); assert.equal(alarm.by, p.id); assert.equal(alarm.b, b.id);
  assert.deepEqual(g.state.alarm, { how: 'seen', by: p.id, bird: 'sentry' });
  assert.equal(p.day.spotted, 1, 'who blew it goes on the day\'s record');
  assert.ok(until(g, () => g.phase === PHASE.SHOWDOWN, 4));
  assert.equal(g.priv.cleanRaids || 0, 0);
  // "a bird is looking at you" is a fact about sneaking: it does not follow the rider into the fight
  step(g, 1);
  assert.deepEqual([p.seen, p.exposed, g.snapshot(p.id).me.ex], [0, false, 0], 'the look that started the showdown is still on the rider\'s screen a second into it');
});

test('the squawk is a warning, not a verdict: break line of sight in time and the raid goes on', () => {
  const { g, A, B, bird, yaw } = scene();
  const b = bird({ alarm: 2.2 }), p = P(g, 1);
  place(g, p, B.x, B.z);
  assert.ok(until(g, () => b.state === BS.ALERT, 3));
  step(g, 0.5);
  // duck round behind it, out of the cone
  place(g, p, A.x - Math.sin(yaw) * 9, A.z - Math.cos(yaw) * 9);
  if (!((x, z) => g.world.waterDepthAt(x, z) <= 0)(p.body.x, p.body.z)) return; // (never, in these nests)
  // an alert bird turns to face where it last saw them, so keep out of its eyes: paint up
  paintFor(g, p, p.body.x, p.body.z);
  assert.ok(until(g, () => events(g, 'lostTrack').length > 0, 6), 'it should lose them');
  assert.equal(g.sub, 'sneak');
  assert.equal(events(g, 'alarm').length, 0);
  assert.ok(b.boost > 0, 'but it is not easily fooled twice: it stays keen for a while');
  assert.equal(b.squawk, 0);
});

test('painted to match the ground and standing still, the same chameleon is invisible', () => {
  const { g, B, bird } = scene();
  const b = bird(), p = P(g, 1);
  place(g, p, B.x, B.z);
  paintFor(g, p, B.x, B.z);
  step(g, 20);
  assert.equal(events(g, 'birdNotice').length, 0);
  assert.equal(b.state, BS.IDLE);
  assert.equal(p.seen, 0);
  assert.equal(p.vis, 0);
  assert.equal(g.sub, 'sneak');
});

test('the line the read-out calls Hidden is the line the birds keep: a coat that good, held still, is never found', () => {
  const { g, B, bird } = scene();
  bird();
  const p = P(g, 1), c0 = ground(g, B.x, B.z);
  place(g, p, B.x, B.z);
  /** A coat that is a near miss on this ground: its match falls in [lo, hi). */
  const coat = (lo, hi) => {
    for (let want = 4; want < 16; want += 0.25) for (const sign of [1, -1]) {
      let c = c0, bd = 1e9;
      for (let l = 0.002; l < 0.4; l += 0.002) { const t = shiftHue(c0, 0, 1, sign * l), d = Math.abs(deltaE(t, c0) - want); if (d < bd) { bd = d; c = t; } }
      Players.applyPaint(g, p, c);
      const m = Players.camoAt(g, p, B.x, B.z);
      if (m >= lo && m < hi) return m;
    }
    throw new Error(`no coat matching ${lo}..${hi} on this ground`);
  };
  // not a perfect match - but over the line, and so nothing shows however long the bird stares
  const good = coat(CAMO_HIDDEN, 0.92);
  step(g, 25);
  assert.equal(p.vis, 0, `a ${good.toFixed(2)} match, held still, shows nothing`);
  assert.equal(p.seen, 0);
  assert.equal(events(g, 'birdNotice').length, 0);
  assert.ok(g.snapshot(p.id).me.cm >= CAMO_HIDDEN, 'and Hidden is what its wearer is told');
  // a shade short of the line there is something to see, and a bird that keeps looking makes it out
  const poor = coat(0.5, 0.72);
  step(g, 0.1);
  assert.ok(p.vis > 0.05 && p.vis < 0.5, `a ${poor.toFixed(2)} match shows a little (${p.vis.toFixed(2)})`);
  assert.ok(g.snapshot(p.id).me.cm < CAMO_HIDDEN, 'and its wearer is not told Hidden');
  assert.ok(until(g, () => noticed(g, p.id), 12), 'a coat short of the line is made out in the end');
});

test('the wrong coat is as good as none', () => {
  const { g, B, bird, nest } = scene();
  bird();
  const p = P(g, 1);
  // a coat sampled from some other ground in this very nest
  let other = null;
  for (let r = 2; r < nest.r && !other; r += 3) for (let a = 0; a < 6.28; a += 0.4) {
    const x = nest.x + Math.sin(a) * r, z = nest.z + Math.cos(a) * r;
    if (!open(g, x, z)) continue;
    Players.applyPaint(g, p, ground(g, x, z));
    if (Players.camoAt(g, p, B.x, B.z) < 0.05) { other = { x, z }; break; }
  }
  assert.ok(other, 'the nest should have ground this coat is wrong for');
  place(g, p, B.x, B.z);
  assert.ok(until(g, () => g.sub === 'busted', 8));
  assert.equal(events(g, 'alarm')[0].by, p.id);
});

test('an egg in your arms undoes a perfect coat', () => {
  const { g, B, bird } = scene();
  bird();
  const p = P(g, 1);
  place(g, p, B.x, B.z);
  paintFor(g, p, B.x, B.z);
  step(g, 5);
  assert.equal(events(g, 'birdNotice').length, 0);
  assert.ok(Eggs.pickUp(g, p, [...g.eggs.values()].find((e) => e.state === EGG.NEST)));
  assert.ok(until(g, () => g.sub === 'busted', 8), 'the carrier is seen');
  assert.equal(events(g, 'alarm')[0].by, p.id);
});

test('cover blocks sight', () => {
  const { g, B, bird } = scene({ blocked: true, dist: 9 });
  const b = bird(), p = P(g, 1);
  place(g, p, B.x, B.z);
  step(g, 10);
  assert.equal(events(g, 'birdNotice').length, 0, 'an unpainted chameleon behind a rock is not seen');
  assert.equal(b.state, BS.IDLE);
  assert.equal(p.exposed, false);
});

test('a bird sees what is in front of it: behind its back you are safe until you touch it', () => {
  const { g, A, B, bird, yaw } = scene();
  const b = bird({ yaw: yaw + Math.PI }), p = P(g, 1);
  place(g, p, B.x, B.z);
  step(g, 10);
  assert.equal(events(g, 'birdNotice').length, 0, 'ten metres behind a sentry');
  assert.equal(b.state, BS.IDLE);
  // right on its tail feathers it feels you there
  place(g, p, A.x + Math.sin(yaw) * 1.25, A.z + Math.cos(yaw) * 1.25);
  assert.ok(until(g, () => noticed(g, p.id), 2));
});

test('sight has a range, and the noon-or-night poll moves it', () => {
  const noon = applyModifiers(BASE_RULES, [POLLS.find((q) => q.id === 'noon-or-night').a]);
  const night = applyModifiers(BASE_RULES, [POLLS.find((q) => q.id === 'noon-or-night').b]);
  assert.ok(night.sightMul < 1 && noon.sightMul > 1);
  const base = BIRD_DEFS.sentry.sight;
  // a spot that the night watch cannot see but the dusk watch can
  const dist = Math.round(base * (night.sightMul + 1) / 2);
  const run = (rules) => {
    const { g, B, bird } = scene({ dist });
    g.rules = { ...g.rules, sightMul: rules.sightMul };
    const b = bird(), p = P(g, 1);
    place(g, p, B.x, B.z);
    step(g, 6);
    assert.ok(Math.abs(b.sight - base * rules.sightMul) < 1e-6, 'the range a client draws is the range the bird uses');
    return noticed(g, p.id);
  };
  assert.equal(run(BASE_RULES), true, `at dusk a sentry sees ${dist} m`);
  assert.equal(run(night), false, 'at night it does not');
  assert.equal(run(noon), true);
});

test('a sleeping bird sees nothing, but running feet wake it and sneaking feet do not', () => {
  const pass = (buttons) => {
    const { g, A, B, bird, yaw } = scene();
    const b = bird(), p = P(g, 1);
    b.state = BS.SLEEP;
    place(g, p, B.x, B.z);
    step(g, 4);
    assert.equal(events(g, 'birdNotice').length, 0, 'asleep, it does not see a chameleon in plain view');
    assert.equal(b.sight, 0);
    // cross in front of its beak, three metres out
    const sx = A.x + Math.sin(yaw) * 3, sz = A.z + Math.cos(yaw) * 3, tx = Math.cos(yaw), tz = -Math.sin(yaw);
    place(g, p, sx - tx * 5, sz - tz * 5);
    input(p, { b: buttons, mx: tx, mz: tz });
    step(g, 2.2);
    input(p, {});
    return { woke: b.state !== BS.SLEEP, heard: noticed(g, p.id) };
  };
  assert.deepEqual(pass(BTN.SPRINT), { woke: true, heard: true }, 'running past');
  assert.deepEqual(pass(BTN.SNEAK), { woke: false, heard: false }, 'sneaking past');
});

test('noise alone makes a bird look but never raises the alarm', () => {
  const { g, A, B, bird } = scene({ blocked: true, dist: 6, margin: 1.1 });
  const b = bird(), p = P(g, 1), w = g.world;
  assert.ok(BIRD_DEFS.sentry.hear > 6, 'the scene is inside earshot');
  // pace about behind the rock: heard through it, never seen
  place(g, p, B.x, B.z);
  let peak = 0, loud = 0;
  for (let i = 0; i < 600; i++) {
    const a = i * 0.05;
    input(p, { b: BTN.SPRINT, mx: Math.sin(a), mz: Math.cos(a) });
    step(g);
    // stay on the patch the rock hides (keeping the stride, so the feet stay loud)
    assert.ok(w.sightBlocked(A.x, A.z, p.body.x, p.body.z), 'the test left its hiding place');
    if (Math.hypot(p.body.x - B.x, p.body.z - B.z) > 0.7) { p.body.x = B.x; p.body.z = B.z; }
    if (p.noise >= 1) loud++;
    peak = Math.max(peak, b.meters.get(p.id) || 0);
  }
  assert.ok(loud > 300, `the pacing should be loud (${loud} of 600 ticks)`);
  assert.ok(noticed(g, p.id), 'the sentry hears it and looks');
  assert.ok(peak <= 0.6 + 1e-9, `hearing caps suspicion at 0.6 (peaked ${peak})`);
  assert.equal(events(g, 'spotted').length, 0);
  assert.equal(g.sub, 'sneak');
});

test('birds never notice the Cuckoo, egg and all', () => {
  const { g, B, bird } = scene({ opts: { noCuckoo: false, forceCuckoo: 'p1' } });
  const b = bird(), ck = P(g, 1), loyal = P(g, 2);
  assert.equal(ck.cuckoo, true);
  place(g, ck, B.x, B.z);
  assert.ok(Eggs.pickUp(g, ck, [...g.eggs.values()].find((e) => e.state === EGG.NEST)));
  step(g, 12);
  assert.equal(events(g, 'birdNotice').length, 0);
  assert.equal(b.meters.size, 0);
  assert.equal(ck.seen, 0);
  assert.equal(ck.vis, 1, 'it is plain to see - the gang simply knows its own');
  // a loyal chameleon in the very same spot is seen at once
  place(g, loyal, B.x + 0.8, B.z);
  assert.ok(until(g, () => g.sub === 'busted', 8));
  assert.equal(events(g, 'alarm')[0].by, loyal.id, 'and it is the loyal one the alarm names');
});

test('a pebble turns a sentry\'s head, for a while, and then it turns back', () => {
  const { g, A, B, bird, yaw } = scene();
  const b = bird(), thrower = P(g, 1), sneak = P(g, 2);
  // from behind the bird, lob one off to its side
  place(g, thrower, A.x - Math.sin(yaw) * 12, A.z - Math.cos(yaw) * 12);
  const side = { x: A.x + Math.cos(yaw) * 7, z: A.z - Math.sin(yaw) * 7 };
  input(thrower, { ax: side.x, az: side.z });
  act(g, thrower.id, 'pebble');
  assert.equal(events(g, 'pebble').length, 1);
  assert.equal(act(g, thrower.id, 'pebble'), false, 'one pebble at a time');
  assert.ok(thrower.cd.pebble > PEBBLE_CD - 0.1);
  assert.ok(until(g, () => b.state === BS.DISTRACTED, 1.5), 'the bird goes to look when it lands');
  assert.equal(events(g, 'distracted')[0].n, 1);
  step(g, 0.6);
  // somebody unpainted crosses where it was looking a moment ago
  place(g, sneak, B.x, B.z);
  step(g, 2.5);
  assert.equal(noticed(g, sneak.id), false, 'while its head is turned the way is clear');
  assert.ok(b.sight < BIRD_DEFS.sentry.sight, 'and a distracted bird does not see as far');
  // ...but only for a while
  assert.ok(until(g, () => noticed(g, sneak.id), 12), 'it turns back');
});

test('a tongue flicking an egg out from under a bird gives it a start', () => {
  const { g, A, B, bird, yaw } = scene({ dist: 9 });
  bird({ yaw: yaw + Math.PI }); // the sentry has its back to the thief
  const p = P(g, 1);
  assert.equal(p.role, 'tongue');
  // an egg at the bird's feet; the tongue takes it from nine metres off
  const e = [...g.eggs.values()].find((x) => x.state === EGG.NEST);
  e.x = A.x + Math.sin(yaw) * 1.2; e.z = A.z + Math.cos(yaw) * 1.2; e.y = g.world.heightAt(e.x, e.z) + 0.2;
  place(g, p, B.x, B.z, yaw + Math.PI);
  paintFor(g, p, B.x, B.z);
  step(g, 3);
  assert.equal(noticed(g, p.id), false, 'painted and still, behind its back: unseen');
  input(p, { ax: e.x, az: e.z, b: BTN.ABILITY });
  step(g, 0.05);
  input(p, { ax: e.x, az: e.z });
  assert.deepEqual(p.carry, [e.id], 'the tongue has the egg');
  assert.equal(events(g, 'tongue')[0].egg, e.id);
  assert.ok(until(g, () => noticed(g, p.id), 0.5), 'the bird beside the egg is startled, and looks where the tongue came from');
  // and what it finds there is a chameleon holding an egg in the open
  assert.ok(until(g, () => g.sub === 'busted', 8), 'so do it from behind something');
});

test('a gang guards its nest, not the road: past the edge of the painted floor nobody is looking', () => {
  // a sentry staring straight out across the rim, and an unpainted chameleon ten metres in front of it
  const g = toRaid(puppetGame(5, { noCuckoo: true }));
  Birds.clear(g);
  const nest = g.nest, p = P(g, 1);
  let spot = null;
  for (let a = 0; a < 6.28 && !spot; a += 0.2) {
    const sx = Math.sin(a), cz = Math.cos(a), rim = nest.zone.rimAt(sx, cz);
    const at = (r) => ({ x: nest.x + sx * r, z: nest.z + cz * r });
    const bird = at(rim - 9), inside = at(rim + NEST_EDGE - 1.5), outside = at(rim + NEST_EDGE + 1);
    if (![bird, inside, outside].every((q) => open(g, q.x, q.z)) || g.world.sightBlocked(bird.x, bird.z, outside.x, outside.z)) continue;
    if (!far(g, outside.x, outside.z, g.list().filter((q) => q !== p), 12)) continue;
    spot = { a, bird, inside, outside };
  }
  assert.ok(spot, 'no clear stretch of rim to try this on');
  const b = Birds.addBird(g, 'sentry', spot.bird.x, spot.bird.z, { yaw: spot.a, arc: 0, sweep: 0, mode: 'post', gang: nest.gang });
  b.nest = nest;
  assert.equal(inNest(nest, spot.outside.x, spot.outside.z), false);
  assert.equal(inNest(nest, spot.inside.x, spot.inside.z), true);
  place(g, p, spot.outside.x, spot.outside.z);
  step(g, 12);
  assert.equal(noticed(g, p.id), false, 'unpainted, in plain view, a stride past the line: not the gang\'s business');
  assert.equal(p.vis, 0);
  // ...even with one of their eggs in its arms: the walk home ends at the line, not at the buggy
  assert.ok(Eggs.pickUp(g, p, [...g.eggs.values()].find((e) => e.state === EGG.NEST)));
  step(g, 8);
  assert.equal(noticed(g, p.id), false, 'an egg carried past the line is away');
  assert.equal(g.sub, 'sneak');
  Eggs.setDown(g, p);
  // a stride inside the line it is an intruder like any other
  place(g, p, spot.inside.x, spot.inside.z);
  assert.ok(until(g, () => noticed(g, p.id), 6), 'inside the line the same chameleon is seen');

  // and so the posse is never caught just for standing at its own buggy - whatever the watch.
  // The giant gull sees 36 m and walks the outer beat: before this rule it found them there.
  const gull = POLLS.find((q) => q.id === 'gull-or-emus').a, noon = POLLS.find((q) => q.id === 'noon-or-night').a;
  for (const n of g.world.nests) {
    if (n.final) continue;
    const r = toRaid(puppetGame(5, { noCuckoo: true }), n.id);
    r.rules = applyModifiers(r.rules, [gull, noon]);
    Birds.spawnForNest(r, r.nest);
    step(r, 200);
    assert.equal(events(r, 'birdNotice').length, 0, `${n.id}: the posse was noticed standing where it climbed down`);
    assert.equal(r.sub, 'sneak');
  }
});

test('a thief that reads the room knows which bird would see who took the egg', () => {
  // the judgement a bot Tongue makes before it lets fly (bots.js); the rule it reads is the one above
  const startles = (g, p, e) => _judgement.startles(g, p, e);
  const egg = (g, A, yaw, off) => {
    const e = [...g.eggs.values()].find((x) => x.state === EGG.NEST);
    e.x = A.x + Math.sin(yaw) * off; e.z = A.z + Math.cos(yaw) * off;
    return e;
  };
  {
    const { g, A, B, bird, yaw } = scene({ dist: 9 });
    const b = bird({ yaw: yaw + Math.PI }), p = P(g, 1);
    place(g, p, B.x, B.z);
    const e = egg(g, A, yaw, 1.2);
    assert.equal(startles(g, p, e), b, 'a bird at the egg, with a clear view of the thief nine metres off');
    b.state = BS.SLEEP;
    assert.equal(startles(g, p, e), null, 'a sleeping bird is not startled');
    b.state = BS.IDLE;
    e.x = A.x + Math.sin(yaw) * 8; e.z = A.z + Math.cos(yaw) * 8;
    assert.equal(startles(g, p, e), null, 'nor one eight metres from the egg');
  }
  {
    const { g, A, B, bird, yaw } = scene({ dist: 9, blocked: true, margin: 1 });
    bird({ yaw: yaw + Math.PI });
    const p = P(g, 1);
    place(g, p, B.x, B.z);
    // (the egg is beside the bird; whether a tongue could reach it past the wall is not this judgement's business)
    assert.equal(startles(g, p, egg(g, A, yaw + Math.PI, 1.2)), null, 'a bird that jumps and stares at a wall has seen nobody');
  }
});

test('every patrol beat can be strolled: no leg runs into the furniture, and a bird stands about only at its posts', () => {
  const world = puppetGame(5).world;
  for (const nest of world.nests) nest.patrols.forEach((route, ri) => {
    // the first beat is also the giant gull's, a much wider bird
    const r = ri === 0 ? BIRD_DEFS.megaGull.radius : BIRD_DEFS.patrol.radius;
    assert.ok(!route[0].via, `${nest.id} beat ${ri} starts at a post`);
    assert.ok(route.filter((w) => !w.via).length >= 4, `${nest.id} beat ${ri} has its posts`);
    for (let i = 0; i < route.length; i++) {
      const a = route[i], b = route[(i + 1) % route.length], d = Math.hypot(b.x - a.x, b.z - a.z);
      for (let k = 0; k <= d; k += 0.25) {
        const x = a.x + (b.x - a.x) * (k / d), z = a.z + (b.z - a.z) * (k / d);
        const pos = world.resolveCircle({ x, z }, r);
        assert.ok(Math.hypot(pos.x - x, pos.z - z) < 0.02, `${nest.id} beat ${ri}, leg ${i}: something in the way at ${x.toFixed(1)}, ${z.toFixed(1)}`);
      }
    }
  });
  // and walked: two minutes of every gang's watch, and the giant gull's
  const gull = POLLS.find((q) => q.id === 'gull-or-emus').a;
  for (const nest of world.nests) for (const special of nest.final ? [] : [false, true]) {
    const g = toRaid(puppetGame(5, { noCuckoo: true }), nest.id);
    if (special) { g.rules = applyModifiers(g.rules, [gull]); Birds.spawnForNest(g, g.nest); }
    const crawl = new Map();
    let worst = 0;
    for (let i = 0; i < 120 / DT; i++) {
      g.step();
      for (const b of g.birds) {
        if (b.mode !== 'patrol' || b.state !== BS.PATROL) continue;
        if (b.pause > 0) {
          const n = b.route.length, post = b.route[(b.wp + n - 1) % n];
          assert.ok(!post.via && Math.hypot(post.x - b.x, post.z - b.z) < 1, `${nest.id}: a ${b.kind} stopped to look about at a bend in its beat`);
          continue;
        }
        const t = Math.hypot(b.vx, b.vz) < b.def.walk * 0.45 ? (crawl.get(b.id) || 0) + DT : 0;
        crawl.set(b.id, t);
        worst = Math.max(worst, t);
      }
      g.flush();
    }
    assert.equal(g.sub, 'sneak');
    assert.ok(worst < 0.6, `${nest.id}${special ? ' (giant gull)' : ''}: a patrol crawled for ${worst.toFixed(1)} s against something on its beat`);
  }
});

// --- the four ways out --------------------------------------------------------------
test('ride out quietly: the raid ends when every rider says ready from beside the buggy', () => {
  const g = toRaid(puppetGame(5, { noCuckoo: true }));
  Birds.clear(g);
  dbg(g, 'bank', { n: 3 });
  const posse = g.posse(), bp = g.buggy.s.p;
  for (const p of posse) place(g, p, bp[0] + 3, bp[2] + 3);
  const lag = posse[4];
  place(g, lag, bp[0] + LEAVE_R + 12, bp[2]);
  assert.equal(act(g, lag.id, 'leave', { on: true }), false, 'not from over there');
  assert.equal(events(g, 'nope').at(-1)._to, lag.id);
  for (const p of posse.slice(0, 4)) act(g, p.id, 'leave', { on: true });
  step(g, 1);
  assert.deepEqual(g.state.ready.slice().sort(), posse.slice(0, 4).map((p) => p.id).sort());
  assert.equal(g.state.need, 5);
  assert.equal(g.sub, 'sneak', 'four of five is not the posse');
  // one wanders off again: no longer ready
  place(g, posse[0], bp[0] + LEAVE_R + 12, bp[2]);
  step(g, 0.2);
  assert.equal(g.state.ready.includes(posse[0].id), false);
  place(g, posse[0], bp[0] + 3, bp[2] + 3); place(g, lag, bp[0] + 2, bp[2] - 3);
  act(g, posse[0].id, 'leave', { on: true }); act(g, lag.id, 'leave', { on: true });
  assert.ok(until(g, () => g.sub === 'leaving', 1));
  assert.equal(g.state.end, 'clean');
  assert.ok(until(g, () => g.phase === PHASE.CAMPFIRE, 5));
  assert.equal(g.priv.cleanRaids, 1, 'nobody the wiser');
  assert.equal(g.crate.count, g.rules.startEggs + 3);
});

test('take the whole clutch and the raid ends by itself, with a head start on supers', () => {
  const g = toRaid(puppetGame(5, { noCuckoo: true }));
  Birds.clear(g);
  const before = g.posse().map((p) => p.superCharge);
  dbg(g, 'bank', { n: g.state.total });
  assert.ok(until(g, () => g.sub === 'leaving', 1));
  assert.equal(g.state.end, 'sweep');
  g.posse().forEach((p, i) => assert.ok(p.superCharge >= before[i] + 0.25 - 1e-9, `${p.id} super ${p.superCharge}`));
  assert.ok(until(g, () => g.phase === PHASE.CAMPFIRE, 5));
});

test('when the watch comes back, anyone still deep in the nest walks into it', () => {
  const g = toRaid(puppetGame(5, { noCuckoo: true }));
  Birds.clear(g);
  g.rules = { ...g.rules, raidTime: 3 };
  const deep = P(g, 3);
  place(g, deep, g.nest.x, g.nest.z);
  assert.ok(until(g, () => g.sub === 'busted', 5));
  const a = events(g, 'alarm')[0];
  assert.equal(a.how, 'watch'); assert.equal(a.by, deep.id);
  assert.ok(until(g, () => g.phase === PHASE.SHOWDOWN, 5));
});

test('...but a posse already back at the buggy rides out at dawn', () => {
  const g = toRaid(puppetGame(5, { noCuckoo: true }));
  Birds.clear(g);
  g.rules = { ...g.rules, raidTime: 3 };
  const bp = g.buggy.s.p;
  for (const p of g.posse()) place(g, p, bp[0] + 3, bp[2] + 3);
  assert.ok(until(g, () => g.sub === 'leaving', 5));
  assert.equal(g.state.end, 'dawn');
  assert.ok(until(g, () => g.phase === PHASE.CAMPFIRE, 5));
});

test('the watch does not catch the Cuckoo: a lone Cuckoo left inside brings no alarm', () => {
  const g = toRaid(puppetGame(5, { forceCuckoo: 'p2' }));
  Birds.clear(g);
  g.rules = { ...g.rules, raidTime: 3 };
  const bp = g.buggy.s.p;
  for (const p of g.posse()) place(g, p, bp[0] + 3, bp[2] + 3);
  place(g, P(g, 2), g.nest.x, g.nest.z);
  assert.ok(until(g, () => g.sub !== 'sneak', 5));
  assert.equal(g.sub, 'leaving');
  assert.equal(events(g, 'alarm').length, 0);
});

test('every gang posts a watch that a careful posse can get past, and keeps its eggs in view', () => {
  for (const nest of puppetGame(5).world.nests) {
    if (nest.final) continue;
    const g = toRaid(puppetGame(5, { noCuckoo: true }), nest.id);
    assert.equal(g.nest.id, nest.id);
    const ai = Birds.GANG_AI[nest.gang];
    const kinds = g.birds.map((b) => b.kind);
    assert.equal(kinds.filter((k) => k === 'sitter').length, 1, `${nest.id}: one sitter on the hoard`);
    assert.equal(kinds.filter((k) => k === 'sentry').length, ai.sentries, `${nest.id}: sentries`);
    assert.equal(kinds.filter((k) => k === 'patrol').length, ai.patrols, `${nest.id}: patrols`);
    assert.equal(kinds.filter((k) => k === 'vultureEye').length, ai.eyes, `${nest.id}: spotters`);
    // nobody is seen just for arriving: the posse starts out of sight
    step(g, 5);
    assert.equal(events(g, 'birdNotice').length, 0, `${nest.id}: the posse is seen before it has moved`);
    assert.equal(g.sub, 'sneak');
    // and there are eggs away from the middle for a first, easy steal
    const eggs = [...g.eggs.values()].filter((e) => e.clutch);
    assert.equal(eggs.length, g.state.total);
    assert.ok(eggs.some((e) => !Eggs.inCentralClutch(g, e)), `${nest.id}: no outlying eggs`);
  }
});

test('the emu-or-gull poll changes who guards the nest', () => {
  const poll = POLLS.find((q) => q.id === 'gull-or-emus');
  const guard = (side) => {
    const g = toRaid(puppetGame(5, { noCuckoo: true }));
    g.rules = applyModifiers(g.rules, [poll[side]]);
    Birds.spawnForNest(g, g.nest);
    return g.birds.map((b) => b.kind);
  };
  const gull = guard('a'), emus = guard('b');
  assert.equal(gull.filter((k) => k === 'megaGull').length, 1);
  assert.equal(gull.filter((k) => k === 'patrol').length, 0);
  assert.equal(emus.filter((k) => k === 'miniEmu').length, 20);
  assert.ok(BIRD_DEFS.megaGull.sight > BIRD_DEFS.sentry.sight && BIRD_DEFS.megaGull.walk < BIRD_DEFS.patrol.walk, 'one big slow far-sighted bird');
  assert.ok(BIRD_DEFS.miniEmu.sight < BIRD_DEFS.patrol.sight && BIRD_DEFS.miniEmu.walk > BIRD_DEFS.patrol.walk, 'many small quick short-sighted ones');
});

test('a turncoat is not an intruder in its own nest', () => {
  const { g, B, bird } = scene();
  const b = bird(), p = P(g, 1);
  p.team = TEAM.BIRD;
  place(g, p, B.x, B.z);
  step(g, 8);
  assert.equal(events(g, 'birdNotice').length, 0);
  assert.equal(b.meters.size, 0);
});
