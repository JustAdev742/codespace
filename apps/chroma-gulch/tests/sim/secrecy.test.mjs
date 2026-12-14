// Hidden information. A client is never sent what its player is not meant to know: who the
// Cuckoo is, which eggs are fake, the Cuckoo's poll card, a camouflaged rider's position (to a
// turncoat). That is checked here the only way that means anything: by reading everything the
// server would send, to every player, tick by tick, across whole sessions.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { puppetGame, botGame, toRaid, toCampfire, finishCampfire, P, step, until, dbg, act, input, place, PHASE } from '../helpers.mjs';
import * as Players from '../../src/sim/players.js';
import * as Birds from '../../src/sim/birds.js';
import * as Eggs from '../../src/sim/eggs.js';
import { TELL_R } from '../../src/sim/snapshot.js';
import { TEAM, EGG, BTN } from '../../src/shared/constants.js';
import { packEgg, PF } from '../../src/shared/protocol.js';

const PAINT = 9, FLAGS = 7; // columns of a packed player
const addressed = (ev, id) => (ev._to !== undefined ? (Array.isArray(ev._to) ? ev._to.includes(id) : ev._to === id) : ev._not !== id);
const strip = (ev) => { const o = {}; for (const k in ev) if (k[0] !== '_') o[k] = ev[k]; return o; };
/**
 * Keys that only ever belong in the Cuckoo's own private block, or in the results at the very
 * end. (Everybody's own role card says "cuckoo": 0 or 1 about themselves; a 0 gives nothing away.)
 */
const IDENTITY = /"cuckoo":(?!0\b)|"(ck|cuckooId|card|swaps|skew|bonusSwaps)":/;

/**
 * Play a whole session with bots, building every player's snapshot exactly as the room does
 * (every third tick, then flush), and hold each one to the rules. Returns what was covered.
 */
function auditSession(n, seed, every = 3) {
  const g = botGame(n, { seed });
  const seen = { snaps: 0, priv: 0, far: 0, near: 0, fakesOnWire: 0, phases: new Set(), cuckooSnaps: 0, sync: 0 };
  g.start();
  let lastPhase = '';
  for (let i = 0; i < 45 * 3600 && !(g.phase === PHASE.ENDING && g.phaseT > 1); i++) {
    g.step();
    if (g.tick % every) continue;
    seen.phases.add(g.phase);
    const ck = g.priv.cuckooId ? g.players.get(g.priv.cuckooId) : null;
    const hidden = !!ck && ck.team === TEAM.POSSE; // still wearing the suit
    const over = g.phase === PHASE.ENDING;
    const pub = g.events.filter((e) => e._to === undefined && e._not === undefined);
    const priv = g.events.filter((e) => e._to !== undefined || e._not !== undefined);
    seen.priv += priv.length;
    const where = () => `(${g.phase}/${g.sub}, day ${g.day}, t=${g.time.toFixed(1)}, seed ${seed})`;

    for (const p of g.list()) {
      const snap = g.snapshot(p.id), text = JSON.stringify(snap);
      seen.snaps++;
      // the Cuckoo's private block goes to the Cuckoo and to nobody else
      assert.equal('ck' in snap.me, !!p.cuckoo, `me.ck for ${p.id} ${where()}`);
      if (p.cuckoo) seen.cuckooSnaps++;
      // routing fields never leave the server
      assert.ok(!text.includes('"_to"') && !text.includes('"_not"'), `routing fields in a snapshot ${where()}`);
      // public events for everyone; a private event only for whoever it is addressed to
      assert.deepEqual(snap.ev || [], [...pub, ...priv.filter((e) => addressed(e, p.id)).map(strip)], `events for ${p.id} ${where()}`);
      // nothing about who the Cuckoo is, until it is thrown out or the session is over
      if (!p.cuckoo && hidden && !over) assert.ok(!IDENTITY.test(text), `identity leaked to ${p.id}: ${(text.match(IDENTITY) || [])[0]} ${where()}`);
      // nothing about fakes outside the campfire's count, unless the posse voted for the crate check
      if (!p.cuckoo && g.phase !== PHASE.CAMPFIRE && !over && !g.rules.fakeCount) assert.ok(!/fake/i.test(text), `fakes mentioned to ${p.id} ${where()}`);
      // the session's result (which names the Cuckoo) exists only at the end
      if (!over) assert.ok(!text.includes('"result":{"winner"'), `a result before the end ${where()}`);
      // the tell: a wrong-shaded coat is only on the wire for somebody close enough to see it
      if (ck && ck !== p && hidden && ck.paint && ck.paintPlainInt !== ck.paintInt) {
        const row = snap.p[g.order.indexOf(ck.id)];
        if (Math.hypot(ck.body.x - p.body.x, ck.body.z - p.body.z) > TELL_R) { assert.equal(row[PAINT], ck.paintPlainInt, `the tell reached ${p.id} from afar ${where()}`); seen.far++; }
        else { assert.equal(row[PAINT], ck.paintInt, `the tell was withheld from ${p.id} up close ${where()}`); seen.near++; }
      }
    }
    // an egg on the wire is the same egg whether it is real or a painted stone
    for (const id of g.eggDirty) {
      const e = g.eggs.get(id);
      if (!e) continue;
      if (e.fake) seen.fakesOnWire++;
      assert.deepEqual(packEgg(e), packEgg({ ...e, fake: !e.fake }), 'a packed egg depends on whether it is fake');
    }
    // the full sync a (re)joining client gets, checked at every phase boundary
    if (g.phase !== lastPhase) {
      lastPhase = g.phase;
      // every fake in the game goes out in the egg table of a sync, as the egg it replaced
      for (const e of g.eggs.values()) {
        if (!e.fake) continue;
        seen.fakesOnWire++;
        assert.deepEqual(packEgg(e), packEgg({ ...e, fake: false }), `a fake packs differently from a real egg ${where()}`);
      }
      for (const p of g.list()) {
        const sync = g.sync(p.id);
        seen.sync++;
        assert.equal(sync.you.cuckoo, p.cuckoo ? 1 : 0, `sync.you.cuckoo for ${p.id} ${where()}`);
        if (!over) assert.equal(sync.result, null, `sync carries a result ${where()}`);
        const rest = JSON.stringify({ ...sync, you: null, rules: null });
        if (hidden && !over) assert.ok(!IDENTITY.test(rest), `identity in a sync for ${p.id} ${where()}`);
        if (!over) assert.ok(!/fake/i.test(JSON.stringify(sync.eggs)), `fakes in a sync's egg table ${where()}`);
      }
    }
    g.flush();
  }
  assert.equal(g.phase, PHASE.ENDING, `seed ${seed} never finished`);
  return { seen, g };
}

test('whole sessions, every snapshot to every player: no Cuckoo identity, no fakes, no private event goes astray', () => {
  let far = 0, near = 0, priv = 0, fakes = 0;
  for (const [n, seed] of [[6, 3], [5, 11], [8, 5]]) {
    const { seen, g } = auditSession(n, seed);
    assert.ok(seen.snaps > 20000, `only ${seen.snaps} snapshots were checked`);
    for (const ph of [PHASE.INTRO, PHASE.TRAIL, PHASE.RAID, PHASE.CAMPFIRE, PHASE.ENDING]) assert.ok(seen.phases.has(ph), `the session never passed through ${ph}`);
    assert.ok(seen.cuckooSnaps > 0, 'there was a Cuckoo to keep secret');
    assert.ok(g.result && g.result.cuckoo && g.result.cuckoo.id, 'and it is named in the results at the end');
    far += seen.far; near += seen.near; priv += seen.priv; fakes += seen.fakesOnWire;
  }
  // the audit has to have exercised the things it guards
  assert.ok(priv > 50, `only ${priv} private events crossed the wire`);
  assert.ok(far > 100, `the Cuckoo was painted and far from a viewer in only ${far} snapshots`);
  assert.ok(near > 0, 'and never painted next to anybody');
  assert.ok(fakes > 0, 'no fake egg ever crossed the wire: the Cuckoo never swapped, so nothing here was hiding one');
});

test('with four players there is no Cuckoo block, card or tell anywhere on the wire', () => {
  const g = botGame(4, { seed: 2 });
  g.start();
  for (let i = 0; i < 45 * 3600 && g.phase !== PHASE.ENDING; i++) {
    g.step();
    if (g.tick % 6) continue;
    for (const p of g.list()) {
      const snap = g.snapshot(p.id);
      assert.equal('ck' in snap.me, false);
      assert.ok(!(snap.ev || []).some((e) => e.e === 'swapped' || e.e === 'card' || e.e === 'feint'));
    }
    g.flush();
  }
  assert.equal(g.phase, PHASE.ENDING);
  assert.equal(g.result.cuckoo, null, 'and the results name none');
});

test('the game log (who swapped, who whistled) stays on the server until the results', () => {
  const g = toRaid(puppetGame(5, { forceCuckoo: 'p1' }));
  act(g, 'p1', 'whistle');
  assert.ok(g.log.some((l) => l.kind === 'cuckoo'), 'the server keeps a record');
  for (const p of g.list()) {
    const text = JSON.stringify(g.snapshot(p.id)) + JSON.stringify(g.sync(p.id));
    assert.ok(!text.includes('whistled for the gang'), `${p.id} was sent the log`);
  }
});

// --- a rider thrown out of the posse sees the raid as a bird does --------------------------
/** Day two's raid with the Cuckoo (p1) unmasked the night before, the gang gone, and p2 on its own. */
function turncoatRaid() {
  const g = toCampfire(puppetGame(6, { forceCuckoo: 'p1' }));
  assert.ok(dbg(g, 'out', { id: 'p1' }));
  finishCampfire(g);
  toRaid(g);
  assert.equal(g.phase, PHASE.RAID);
  const bird = P(g, 1), p = P(g, 2);
  assert.equal(bird.team, TEAM.BIRD);
  Birds.clear(g);
  // somewhere open in the nest, 30 m from the turncoat
  const n = g.nest;
  let spot = null;
  for (let r = 6; r < n.r && !spot; r += 3) for (let a = 0; a < 6.28 && !spot; a += 0.3) {
    const x = n.x + Math.sin(a) * r, z = n.z + Math.cos(a) * r;
    const pos = g.world.resolveCircle({ x, z }, 0.6);
    if (Math.hypot(pos.x - x, pos.z - z) > 0.01 || g.world.waterDepthAt(x, z) > 0) continue;
    let reeds = false;
    g.world.colliderHash.query(x, z, 0.1, (c) => { if (c.ghost) reeds = true; });
    if (!reeds) spot = { x, z };
  }
  assert.ok(spot, 'an open spot in the nest');
  place(g, p, spot.x, spot.z);
  place(g, bird, spot.x + 30, spot.z);
  for (const q of g.list()) if (q !== p && q !== bird) place(g, q, n.staging.x, n.staging.z);
  return { g, bird, p, spot };
}
const rowFor = (g, viewer, p) => g.snapshot(viewer.id).p[g.order.indexOf(p.id)];
const paintOn = (g, p) => Players.applyPaint(g, p, g.world.groundColorAt(p.body.x, p.body.z, [0, 0, 0]));

test('a turncoat is not sent a camouflaged rider: no position, no paint - until the rider gives itself away', () => {
  const { g, bird, p, spot } = turncoatRaid();
  // unpainted and in the open: plain to see
  step(g, 0.5);
  let row = rowFor(g, bird, p);
  assert.equal(row[FLAGS] & PF.UNSEEN, 0);
  assert.ok(Math.abs(row[1] - spot.x) < 0.1);

  // painted to the ground and still: gone from the turncoat's wire, and only from the turncoat's
  paintOn(g, p);
  step(g, 0.5);
  assert.ok(p.vis <= 0.2, `a still, well-painted rider should be hidden (vis ${p.vis})`);
  row = rowFor(g, bird, p);
  assert.ok(row[FLAGS] & PF.UNSEEN, 'flagged unseen');
  assert.deepEqual(row.slice(1, 7), [0, 0, 0, 0, 0, 0], 'with no position or velocity');
  assert.equal(row[PAINT], -1, 'and no coat colour to search the floor for');
  const mate = rowFor(g, P(g, 3), p);
  assert.equal(mate[FLAGS] & PF.UNSEEN, 0, 'the posse still sees its own');
  assert.ok(Math.abs(mate[1] - spot.x) < 0.1);
  assert.ok(Math.abs(g.snapshot(p.id).me.b[0] - spot.x) < 0.1, 'and the rider itself is told where it is');
});

test('...and is sent it again at arm\'s length, when it runs, and when it lifts an egg', () => {
  // at arm's length even a perfect coat is a lizard-shaped lump
  {
    const { g, bird, p, spot } = turncoatRaid();
    paintOn(g, p); step(g, 0.5);
    assert.ok(rowFor(g, bird, p)[FLAGS] & PF.UNSEEN);
    place(g, bird, spot.x + 3, spot.z);
    step(g, 0.1);
    assert.equal(rowFor(g, bird, p)[FLAGS] & PF.UNSEEN, 0, 'within four metres');
    place(g, bird, spot.x + 30, spot.z);
    step(g, 0.1);
    assert.ok(rowFor(g, bird, p)[FLAGS] & PF.UNSEEN, 'and hidden again once it backs off');
  }
  // creeping keeps the coat working; breaking into a run gives the game away
  {
    const { g, bird, p } = turncoatRaid();
    paintOn(g, p); step(g, 0.5);
    assert.ok(rowFor(g, bird, p)[FLAGS] & PF.UNSEEN);
    input(p, { mx: 1, b: BTN.SNEAK });
    step(g, 0.4);
    if (Players.camoFor(g, p) > 0.9) assert.ok(rowFor(g, bird, p)[FLAGS] & PF.UNSEEN, 'sneaking on the same ground stays hidden');
    input(p, { mx: 1, b: BTN.SPRINT });
    assert.ok(until(g, () => !(rowFor(g, bird, p)[FLAGS] & PF.UNSEEN), 2), 'a rider at a run is visible');
  }
  // an egg in the arms cannot be painted
  {
    const { g, bird, p } = turncoatRaid();
    paintOn(g, p); step(g, 0.5);
    assert.ok(rowFor(g, bird, p)[FLAGS] & PF.UNSEEN);
    const e = [...g.eggs.values()].find((x) => x.state === EGG.NEST);
    assert.ok(e, 'an egg in the nest');
    Eggs.setState(g, e, EGG.CARRIED, { holder: p.id });
    step(g, 0.1);
    assert.equal(rowFor(g, bird, p)[FLAGS] & PF.UNSEEN, 0, 'the egg shows');
  }
});

test('a Lone Ranger and the posse are never sent an "unseen" row: camouflage only blinds the gang', () => {
  const g = toCampfire(puppetGame(6, { forceCuckoo: 'p1' }));
  assert.ok(dbg(g, 'out', { id: 'p4' }));
  assert.equal(P(g, 4).team, TEAM.RANGER);
  finishCampfire(g);
  toRaid(g);
  Birds.clear(g);
  const p = P(g, 2);
  paintOn(g, p);
  step(g, 0.5);
  for (const v of g.list()) assert.equal(rowFor(g, v, p)[FLAGS] & PF.UNSEEN, 0, `${v.id} (${v.team})`);
});
